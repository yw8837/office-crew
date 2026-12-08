// 실시간 보기(결정 0040): 진짜 브라우저 방식(결정 0034)에서 Playwright MCP 가 띄우는 브라우저에 원격 디버깅 포트를 하나 더 열게 하고(--config 의 launchOptions.args),
// 앱이 그 포트에 DevTools 프로토콜(CDP)로 따로 붙어 화면 스트림(Page.startScreencast)을 받아 세션 오른쪽 패널의 "브라우저" 탭에 흘려 보낸다.
// 포트는 브라우저가 고른다(--remote-debugging-port=0, 127.0.0.1). 앱은 그 브라우저가 앱 전용 프로필 폴더에 쓰는 DevToolsActivePort 파일로 포트를 안다(화면·로그·프롬프트에 내지 않는다).
// 보는 사람(열린 스트림 응답)이 있을 때만 붙고, 없으면 끊는다. 프레임은 메모리에 마지막 한 장만 두고 디스크에 쓰지 않는다. 런타임 의존성 없이 node:http 로 웹소켓을 직접 다룬다(Node 20 에는 전역 WebSocket 이 없다)
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { tr } from './i18n.js';

// Playwright MCP 의 설정 파일에 넣는 브라우저 인자 하나. 0 이면 브라우저가 빈 포트를 고르고 사용자 데이터 폴더의 DevToolsActivePort 에 적는다.
// Chrome 136 부터 이 스위치는 기본 데이터 폴더에서는 듣지 않는다(앱 전용 프로필은 기본 폴더가 아니다)
export const LIVE_ARG = '--remote-debugging-port=0';
const ACTIVE_PORT = 'DevToolsActivePort';
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'; // 웹소켓 손잡기의 정해진 값(RFC 6455)
const MSG_MAX = 16 * 1024 * 1024; // 받는 메시지 하나의 상한(넘으면 끊는다)
const FRAME_MAX = 8 * 1024 * 1024; // 프레임 그림 하나의 상한
const CALL_MS = 10000;
const VIEWERS_MAX = 6; // 앱 전체에서 동시에 여는 스트림 수
const BOUNDARY = 'ocliveframe';

// 이번 CLI 호출의 Playwright MCP 설정 파일(앱 임시 폴더, 호출을 준비할 때 쓰고 그 답이 끝나면 지운다). 브라우저 인자 하나만 담는다. → 경로 또는 null
export function writeLiveConfig(tmpDir) {
  try {
    fs.mkdirSync(tmpDir, { recursive: true });
    const f = path.join(tmpDir, `browser-live-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`);
    fs.writeFileSync(f, JSON.stringify({ browser: { launchOptions: { args: [LIVE_ARG] } } }), { mode: 0o600, flag: 'wx' });
    return f;
  } catch { return null; }
}

// 브라우저가 프로필 폴더에 적은 포트(첫 줄)와 브라우저 끝점 경로(둘째 줄). 이 호출이 시작된 뒤(since) 쓰인 보통 파일만 믿는다. → { port, path } 또는 null
export function readActivePort(dir, since = 0) {
  const f = path.join(String(dir || ''), ACTIVE_PORT);
  let st;
  try { st = fs.lstatSync(f); } catch { return null; }
  if (!st.isFile() || st.size > 512 || st.mtimeMs < since - 2000) return null;
  let txt;
  try { txt = fs.readFileSync(f, 'utf8'); } catch { return null; }
  const [p = '', w = ''] = txt.split(/\r?\n/).map((x) => x.trim());
  const port = Number(p);
  if (!/^\d{1,5}$/.test(p) || port < 1 || port > 65535 || !/^\/devtools\/browser\/[\w-]{1,80}$/.test(w)) return null;
  return { port, path: w };
}

// ── 최소 웹소켓 클라이언트(RFC 6455): 127.0.0.1 에만, Origin 머리글 없이, 글 메시지만 주고받는다 ──
class WsConn {
  constructor(socket, head) {
    this.socket = socket;
    this.buf = head?.length ? Buffer.from(head) : Buffer.alloc(0);
    this.parts = [];
    this.size = 0;
    this.closed = false;
    this.ended = false;
    this.onmessage = null;
    this.onclose = null;
    socket.setNoDelay?.(true);
    socket.on('data', (d) => this.#data(d));
    socket.on('close', () => this.#end());
    socket.on('error', () => this.#end());
    if (this.buf.length) setImmediate(() => this.#data(Buffer.alloc(0)));
  }

  #data(d) {
    if (this.ended) return;
    if (d.length) this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; } else if (len === 127) {
        if (this.buf.length < 10) return;
        if (this.buf.readUInt32BE(2) !== 0) { this.close(); return; }
        len = this.buf.readUInt32BE(6);
        off = 10;
      }
      if (len > MSG_MAX) { this.close(); return; }
      const masked = (b1 & 0x80) !== 0; // 서버는 가리지 않지만, 가려 와도 푼다
      const body = off + (masked ? 4 : 0);
      if (this.buf.length < body + len) return;
      const payload = Buffer.from(this.buf.subarray(body, body + len));
      if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= this.buf[off + (i & 3)];
      this.buf = this.buf.subarray(body + len);
      const op = b0 & 0x0f;
      const fin = (b0 & 0x80) !== 0;
      if (op === 0x8) { this.close(); return; }
      if (op === 0x9) { this.#send(0xa, payload); continue; }
      if (op === 0xa) continue;
      if (op > 0x2) { this.close(); return; } // 모르는 종류
      if (op !== 0x0) { this.parts = []; this.size = 0; }
      this.parts.push(payload);
      this.size += payload.length;
      if (this.size > MSG_MAX) { this.close(); return; }
      if (fin) {
        const text = Buffer.concat(this.parts).toString('utf8');
        this.parts = [];
        this.size = 0;
        try { this.onmessage?.(text); } catch { /* 받는 쪽 오류는 연결을 끊지 않는다 */ }
      }
    }
  }

  #send(op, data) {
    if (this.closed) return;
    const len = data.length;
    const head = Buffer.alloc(len < 126 ? 2 : len < 65536 ? 4 : 10);
    head[0] = 0x80 | op;
    if (len < 126) head[1] = 0x80 | len;
    else if (len < 65536) { head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); } else { head[1] = 0x80 | 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
    const mask = crypto.randomBytes(4);
    const body = Buffer.from(data);
    for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3];
    try { this.socket.write(Buffer.concat([head, mask, body])); } catch { this.#end(); }
  }

  send(text) { this.#send(0x1, Buffer.from(String(text), 'utf8')); }

  close() {
    if (this.closed) return;
    this.#send(0x8, Buffer.alloc(0));
    this.closed = true;
    try { this.socket.end(); } catch { /* 이미 닫힘 */ }
    const t = setTimeout(() => { try { this.socket.destroy(); } catch { /* 이미 닫힘 */ } }, 500);
    t.unref?.();
    this.#end();
  }

  #end() {
    if (this.ended) return;
    this.ended = true;
    this.closed = true;
    try { this.onclose?.(); } catch { /* 무시 */ }
  }
}

// 127.0.0.1:<port><path> 로 웹소켓 손잡기. 프록시·연결 재사용 없이(agent: false), Origin 머리글 없이 → WsConn
export function wsConnect({ port, path: p, timeout = 5000 }) {
  return new Promise((resolve, reject) => {
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^\/[\w/.-]*$/.test(String(p))) { reject(new Error('bad endpoint')); return; }
    const key = crypto.randomBytes(16).toString('base64');
    const req = http.request({
      host: '127.0.0.1', port, path: p, method: 'GET', agent: false, timeout,
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key },
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
    req.on('response', (res) => { res.resume(); reject(new Error(`no upgrade (${res.statusCode})`)); });
    req.on('upgrade', (res, socket, head) => {
      const want = crypto.createHash('sha1').update(key + GUID).digest('base64');
      if (res.headers['sec-websocket-accept'] !== want) { socket.destroy(); reject(new Error('bad accept')); return; }
      socket.setTimeout(0);
      resolve(new WsConn(socket, head));
    });
    req.end();
  });
}

// CDP 호출·사건 나누기
class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.n = 0;
    this.wait = new Map();
    this.onevent = null;
    this.onclose = null;
    ws.onmessage = (txt) => {
      let m;
      try { m = JSON.parse(txt); } catch { return; }
      if (m && m.id !== undefined && this.wait.has(m.id)) {
        const w = this.wait.get(m.id);
        this.wait.delete(m.id);
        clearTimeout(w.t);
        if (m.error) w.reject(new Error('cdp error')); else w.resolve(m.result || {});
      } else if (m && typeof m.method === 'string') this.onevent?.(m.method, m.params || {}, typeof m.sessionId === 'string' ? m.sessionId : null);
    };
    ws.onclose = () => {
      for (const w of this.wait.values()) { clearTimeout(w.t); w.reject(new Error('closed')); }
      this.wait.clear();
      this.onclose?.();
    };
  }

  get closed() { return this.ws.closed; }

  call(method, params = {}, sessionId = null) {
    return new Promise((resolve, reject) => {
      if (this.ws.closed) { reject(new Error('closed')); return; }
      const id = ++this.n;
      const t = setTimeout(() => { this.wait.delete(id); reject(new Error('timeout')); }, CALL_MS);
      t.unref?.();
      this.wait.set(id, { resolve, reject, t });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  close() { this.ws.close(); }
}

// 세션마다 실시간 화면을 대 준다. 원천(source): 진짜 브라우저 방식의 CLI 호출 하나(begin~end). 보는 쪽(viewer): 열린 스트림 응답 하나.
// 원천이 있고 보는 쪽이 하나라도 있을 때만 그 브라우저에 붙는다(link). 보는 쪽이 다 닫히거나 원천이 끝나면 끊는다
export class BrowserLive {
  constructor({ bus = null, connect = wsConnect, retryMs = 700, gapMs = 150 } = {}) {
    this.bus = bus;
    this.connect = connect; // 시험이 바꿔 끼운다(가짜 CDP 끝점)
    this.retryMs = retryMs; // 브라우저가 아직 안 떴거나 끊겼을 때 다시 볼 간격
    this.gapMs = gapMs; // 프레임 사이 최소 간격(받았다는 답을 늦춰 브라우저가 다음 프레임을 늦게 보내게 한다)
    this.sources = new Map(); // 열쇠(답 id) → { key, sid, agentId, dir, since }
    this.viewers = new Map(); // 세션 → Set<{ res, busy }>
    this.links = new Map(); // 세션 → 붙은 상태
  }

  // CLI 호출 하나가 시작될 때와 끝날 때(orchestrator 의 callCli). dir: 그 호출의 브라우저가 쓰는 프로필 폴더
  begin({ key, sid, agentId, dir }) {
    this.sources.set(String(key), { key: String(key), sid: String(sid), agentId: String(agentId), dir: String(dir), since: Date.now() });
    this.#refresh(String(sid));
  }

  end(key) {
    const src = this.sources.get(String(key));
    if (!src) return;
    this.sources.delete(String(key));
    this.#refresh(src.sid);
  }

  // 그 세션에서 가장 늦게 시작한 원천(한 세션에서 둘이 동시에 돌면 나중 것을 보여 준다)
  #current(sid) {
    let cur = null;
    for (const x of this.sources.values()) if (x.sid === sid && (!cur || x.since >= cur.since)) cur = x;
    return cur;
  }

  status(sid) {
    const c = this.#current(String(sid));
    return c ? { on: true, agentId: c.agentId } : { on: false, agentId: null };
  }

  #refresh(sid) {
    const cur = this.#current(sid);
    const link = this.links.get(sid);
    if (link && link.key !== cur?.key) this.#unlink(sid);
    if (!cur) this.#endViewers(sid);
    this.bus?.emit('browserLive', { sessionId: sid, ...this.status(sid) });
    if (cur && this.viewers.get(sid)?.size) this.#link(sid);
  }

  #endViewers(sid) {
    for (const v of [...(this.viewers.get(sid) || [])]) { try { v.res.end(); } catch { /* 이미 닫힘 */ } }
  }

  // 보는 쪽을 다 닫는다(설정에서 실시간 보기를 껐을 때). 원천은 그대로 둔다
  dropViewers() { for (const sid of [...this.viewers.keys()]) this.#endViewers(sid); }

  closeAll() {
    for (const sid of [...this.links.keys()]) this.#unlink(sid);
    for (const sid of [...this.viewers.keys()]) this.#endViewers(sid);
    this.sources.clear();
  }

  // GET 스트림 응답(multipart/x-mixed-replace 의 JPEG). 원천이 없으면 false(라우트가 404). 연결이 닫히면 보는 쪽에서 뺀다
  stream(sid, res) {
    sid = String(sid);
    if (!this.#current(sid)) return false;
    let total = 0;
    for (const set of this.viewers.values()) total += set.size;
    if (total >= VIEWERS_MAX) throw Object.assign(new Error(tr('실시간 화면을 동시에 보는 곳이 너무 많아. 다른 창의 브라우저 탭을 닫고 다시 해 줘.')), { status: 429 });
    res.writeHead(200, {
      'Content-Type': `multipart/x-mixed-replace; boundary=${BOUNDARY}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    res.write(`--${BOUNDARY}\r\n`);
    const set = this.viewers.get(sid) || new Set();
    this.viewers.set(sid, set);
    const v = { res, busy: false };
    set.add(v);
    res.on('close', () => {
      set.delete(v);
      if (!set.size && this.viewers.get(sid) === set) { this.viewers.delete(sid); this.#unlink(sid); }
    });
    const link = this.links.get(sid);
    if (link?.frame) this.#write(v, link.frame);
    this.#link(sid);
    return true;
  }

  // 프레임 하나: 앞 경계선 뒤에 그림, 그 뒤에 다음 경계선(받는 쪽이 그 프레임이 끝난 줄 바로 안다). 느린 쪽은 밀린 것을 쌓지 않고 건너뛴다
  #write(v, jpg) {
    if (v.busy || v.res.writableEnded) return;
    const ok = v.res.write(Buffer.concat([Buffer.from(`Content-Type: image/jpeg\r\nContent-Length: ${jpg.length}\r\n\r\n`), jpg, Buffer.from(`\r\n--${BOUNDARY}\r\n`)]));
    if (!ok) { v.busy = true; v.res.once('drain', () => { v.busy = false; }); }
  }

  #link(sid) {
    if (this.links.has(sid)) return;
    const cur = this.#current(sid);
    if (!cur || !this.viewers.get(sid)?.size) return;
    const link = { key: cur.key, dir: cur.dir, since: cur.since, stop: false, cdp: null, timer: null, session: null, target: null, urls: new Map(), frame: null, lastAt: 0, chain: Promise.resolve() };
    this.links.set(sid, link);
    this.#try(sid, link);
  }

  #later(sid, link) {
    if (link.stop) return;
    clearTimeout(link.timer);
    link.timer = setTimeout(() => this.#try(sid, link), this.retryMs);
    link.timer.unref?.();
  }

  // 붙어 보기: 이 호출이 시작된 뒤 쓰인 포트 파일 → 웹소켓 → 페이지 찾기·화면 스트림. 아직 브라우저가 안 떴으면(첫 도구 호출 때 뜬다) 조금 뒤 다시
  async #try(sid, link) {
    if (link.stop || link.cdp) return;
    const ep = readActivePort(link.dir, link.since);
    if (!ep) { this.#later(sid, link); return; }
    let cdp = null;
    try {
      cdp = new Cdp(await this.connect(ep));
      if (link.stop) { cdp.close(); return; }
      link.cdp = cdp;
      cdp.onclose = () => {
        if (link.cdp !== cdp) return;
        Object.assign(link, { cdp: null, session: null, target: null });
        link.urls.clear();
        this.#later(sid, link); // 브라우저가 닫혔다 다시 뜨면(같은 호출 안에서 도구가 브라우저를 닫음) 새 포트 파일로 다시 붙는다
      };
      cdp.onevent = (method, p, session) => this.#event(sid, link, cdp, method, p, session);
      await cdp.call('Target.setDiscoverTargets', { discover: true });
      const { targetInfos = [] } = await cdp.call('Target.getTargets');
      const pages = targetInfos.filter((x) => x?.type === 'page' && typeof x.targetId === 'string');
      for (const x of pages) link.urls.set(x.targetId, String(x.url || ''));
      const pick = pages.filter((x) => x.url && x.url !== 'about:blank').at(-1) || pages.at(-1);
      if (pick) this.#attach(link, cdp, pick.targetId);
    } catch {
      if (link.cdp === cdp) link.cdp = null;
      try { cdp?.close(); } catch { /* 이미 닫힘 */ }
      this.#later(sid, link);
    }
  }

  // 따라갈 페이지: 새로 생긴 페이지, 주소가 바뀐 페이지(에이전트가 지금 쓰는 쪽으로 본다), 보던 페이지가 닫히면 남은 것 가운데 마지막
  #event(sid, link, cdp, method, p, session) {
    if (link.stop || link.cdp !== cdp) return;
    const info = p.targetInfo;
    if (method === 'Page.screencastFrame') { if (session && session === link.session) this.#frame(sid, link, cdp, p, session); return; }
    if ((method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') && info?.type === 'page' && typeof info.targetId === 'string') {
      const before = link.urls.get(info.targetId);
      link.urls.set(info.targetId, String(info.url || ''));
      if (info.targetId !== link.target && (method === 'Target.targetCreated' || before !== String(info.url || ''))) this.#attach(link, cdp, info.targetId);
      return;
    }
    const gone = method === 'Target.targetDestroyed' ? p.targetId : method === 'Target.detachedFromTarget' && p.sessionId === link.session ? link.target : null;
    if (gone) {
      link.urls.delete(gone);
      if (gone === link.target) {
        Object.assign(link, { target: null, session: null });
        const next = [...link.urls.keys()].at(-1);
        if (next) this.#attach(link, cdp, next);
      }
    }
  }

  // 한 번에 하나씩(차례로): 보던 페이지에서 떨어지고 새 페이지에 붙어 화면 스트림 시작
  #attach(link, cdp, targetId) {
    link.chain = link.chain.then(async () => {
      if (link.stop || link.cdp !== cdp || targetId === link.target || !link.urls.has(targetId)) return;
      if (link.session) { const old = link.session; link.session = null; cdp.call('Target.detachFromTarget', { sessionId: old }).catch(() => {}); }
      const { sessionId } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
      if (link.stop || link.cdp !== cdp) return;
      Object.assign(link, { session: sessionId, target: targetId });
      await cdp.call('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: 1280, maxHeight: 1280, everyNthFrame: 1 }, sessionId);
    }).catch(() => {});
  }

  #frame(sid, link, cdp, p, session) {
    const buf = typeof p.data === 'string' && p.data.length < FRAME_MAX * 1.4 ? Buffer.from(p.data, 'base64') : null;
    if (buf && buf.length >= 3 && buf.length <= FRAME_MAX && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      link.frame = buf; // 메모리에 마지막 한 장만
      for (const v of this.viewers.get(sid) || []) this.#write(v, buf);
    }
    const ack = () => { if (link.cdp === cdp && !link.stop) cdp.call('Page.screencastFrameAck', { sessionId: p.sessionId }, session).catch(() => {}); };
    const wait = Math.max(0, this.gapMs - (Date.now() - link.lastAt));
    link.lastAt = Date.now() + wait;
    if (!wait) { ack(); return; }
    const t = setTimeout(ack, wait);
    t.unref?.();
  }

  #unlink(sid) {
    const link = this.links.get(sid);
    if (!link) return;
    this.links.delete(sid);
    link.stop = true;
    clearTimeout(link.timer);
    link.frame = null;
    try { link.cdp?.close(); } catch { /* 이미 닫힘 */ }
    link.cdp = null;
  }

  // 시험·점검용: 지금 붙어 있는 세션 수
  get linked() { return [...this.links.values()].filter((l) => l.cdp).length; }
}
