// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 진짜 브라우저 실시간 보기(결정 0040): 설정 파일·포트 파일 읽기, 웹소켓 클라이언트, 화면 스트림(보는 동안만 붙기), 앱 라우트와 실행 연결.
// 진짜 브라우저·npx·AI CLI 는 띄우지 않는다. 브라우저 대신 이 시험이 띄우는 가짜 CDP 끝점(127.0.0.1 의 작은 웹소켓 서버)을 쓴다
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { LIVE_ARG, writeLiveConfig, readActivePort, wsConnect, BrowserLive, mayRunUnasked } from '../server/browser-live.js';
import { cleanBrowserSettings, BROWSER_KEY, BROWSER_PERMS } from '../server/browser.js';
import { startTestApp, waitFor } from './helpers.js';

const JPEG = (n) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, n & 0xff, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `office-crew-live-${name}-`));

// ── 가짜 CDP 끝점: 웹소켓 서버(서버 쪽 틀: 가리지 않고 보내고, 가린 것을 받는다) ──
function frame(op, data) {
  const len = data.length;
  const head = Buffer.alloc(len < 126 ? 2 : len < 65536 ? 4 : 10);
  head[0] = 0x80 | op;
  if (len < 126) head[1] = len;
  else if (len < 65536) { head[1] = 126; head.writeUInt16BE(len, 2); } else { head[1] = 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
  return Buffer.concat([head, data]);
}
function serverConn(socket, onText) {
  let buf = Buffer.alloc(0);
  const conn = new EventEmitter();
  conn.closed = false;
  conn.sendText = (s) => { if (!conn.closed) socket.write(frame(0x1, Buffer.from(s))); };
  conn.sendRaw = (b) => { if (!conn.closed) socket.write(b); };
  conn.close = () => { if (!conn.closed) { socket.write(frame(0x8, Buffer.alloc(0))); socket.end(); } };
  socket.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) return; len = buf.readUInt32BE(6); off = 10; }
      const masked = (buf[1] & 0x80) !== 0;
      conn.emit('masked', masked);
      const body = off + (masked ? 4 : 0);
      if (buf.length < body + len) return;
      const p = Buffer.from(buf.subarray(body, body + len));
      if (masked) for (let i = 0; i < p.length; i++) p[i] ^= buf[off + (i & 3)];
      const op = buf[0] & 0x0f;
      buf = buf.subarray(body + len);
      if (op === 0x8) { conn.closed = true; socket.end(); continue; }
      if (op === 0xa) { conn.emit('pong', p.toString()); continue; }
      if (op === 0x1) onText(p.toString(), conn);
    }
  });
  socket.on('close', () => { conn.closed = true; conn.emit('close'); });
  socket.on('error', () => {});
  return conn;
}
// 페이지 둘(빈 페이지와 열린 페이지)이 있는 브라우저 흉내. 화면 스트림을 시작하면 프레임을 보내고, 받았다는 답이 오면 다음 프레임
// failAttach: 붙기(attachToTarget)를 오류로 답할 페이지 id
function fakeCdp({ pages = [{ targetId: 'T1', type: 'page', url: 'about:blank' }, { targetId: 'T2', type: 'page', url: 'https://example.com/' }], failAttach = [] } = {}) {
  const st = { conns: [], heads: [], calls: [], acks: 0, sent: 0, open: 0, pages: pages.map((p) => ({ ...p })) };
  const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  server.on('upgrade', (req, socket) => {
    st.heads.push({ ...req.headers, url: req.url });
    const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    st.open++;
    const conn = serverConn(socket, (txt, c) => {
      const m = JSON.parse(txt);
      st.calls.push({ method: m.method, params: m.params, sessionId: m.sessionId || null });
      const reply = (result) => c.sendText(JSON.stringify({ id: m.id, result }));
      const push = (sessionId) => { if (c.closed) return; st.sent++; c.sendText(JSON.stringify({ method: 'Page.screencastFrame', sessionId, params: { data: JPEG(st.sent).toString('base64'), metadata: {}, sessionId: st.sent } })); };
      if (m.method === 'Target.getTargets') reply({ targetInfos: st.pages });
      else if (m.method === 'Target.attachToTarget' && failAttach.includes(m.params.targetId)) c.sendText(JSON.stringify({ id: m.id, error: { code: -32000, message: 'No target with given id found' } }));
      else if (m.method === 'Target.attachToTarget') reply({ sessionId: `S-${m.params.targetId}` });
      else if (m.method === 'Page.startScreencast') { reply({}); setImmediate(() => push(m.sessionId)); } else if (m.method === 'Page.screencastFrameAck') { st.acks++; reply({}); setImmediate(() => push(m.sessionId)); } else reply({});
    });
    conn.on('close', () => { st.open--; });
    st.conns.push(conn);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ st, server, port: server.address().port, close: () => new Promise((r) => { for (const c of st.conns) c.close(); server.close(() => r()); server.closeAllConnections?.(); }) })));
}
const writePort = (dir, port, id = 'abc-123') => fs.writeFileSync(path.join(dir, 'DevToolsActivePort'), `${port}\n/devtools/browser/${id}`);
// 앱이 브라우저에 보내도 되는 CDP 명령 여섯(결정 0040). 보낸 명령 집합이 이 안에 있어야 한다
const CDP_ALLOWED = new Set(['Target.setDiscoverTargets', 'Target.getTargets', 'Target.attachToTarget', 'Target.detachFromTarget', 'Page.startScreencast', 'Page.screencastFrameAck']);
const outsideAllowed = (st) => [...new Set(st.calls.map((c) => c.method))].filter((m) => !CDP_ALLOWED.has(m));

// multipart 스트림을 읽어 JPEG 프레임을 센다
function readStream(url) {
  const out = { status: 0, type: '', headers: {}, frames: [], ended: false, req: null };
  out.req = http.get(url, { agent: false }, (res) => {
    out.status = res.statusCode;
    out.headers = res.headers;
    out.type = res.headers['content-type'] || '';
    let acc = Buffer.alloc(0);
    res.on('data', (d) => {
      acc = Buffer.concat([acc, d]);
      for (;;) {
        const h = acc.indexOf('Content-Length: ');
        const e = h < 0 ? -1 : acc.indexOf('\r\n\r\n', h);
        if (e < 0) break;
        const len = Number(acc.subarray(h + 16, acc.indexOf('\r\n', h)).toString());
        if (acc.length < e + 4 + len) break;
        out.frames.push(Buffer.from(acc.subarray(e + 4, e + 4 + len)));
        acc = acc.subarray(e + 4 + len);
      }
    });
    res.on('end', () => { out.ended = true; });
    res.on('error', () => { out.ended = true; });
  });
  out.req.on('error', () => { out.ended = true; });
  return out;
}

// ── 순수 함수 ──
test('권한 판단(결정 0040 개정): 앱 권한 값 가운데 읽기 전용·파일 편집 허용만 포트를 붙일 수 있고, 자동 판단·전부 허용·기본·모르는 값은 안전 쪽', () => {
  const table = { plan: false, edit: false, auto: true, full: true, default: true };
  for (const [p, want] of Object.entries(table)) assert.equal(mayRunUnasked(p), want, p);
  // 공급자 CLI 의 이름(앱 값이 아님)·대소문자 다른 값·빈 값은 모르는 값이라 붙이지 않는다
  for (const p of ['acceptEdits', 'bypassPermissions', 'dangerously-skip-permissions', 'yolo', 'Edit', 'PLAN', '', undefined, null, 0]) assert.equal(mayRunUnasked(p), true, String(p));
  // 브라우저가 붙는 권한(결정 0029) 가운데 실시간 보기가 되는 것은 파일 편집 허용뿐
  assert.deepEqual(BROWSER_PERMS.filter((p) => !mayRunUnasked(p)), ['edit']);
});

test('설정 파일: 브라우저 인자 하나(--remote-debugging-port=0)만 담고, 앱 임시 폴더에 매번 새 이름으로', () => {
  const dir = tmp('cfg');
  try {
    const a = writeLiveConfig(dir);
    const b = writeLiveConfig(dir);
    assert.notEqual(a, b);
    assert.equal(path.dirname(a), dir);
    assert.deepEqual(JSON.parse(fs.readFileSync(a, 'utf8')), { browser: { launchOptions: { args: ['--remote-debugging-port=0'] } } });
    assert.equal(LIVE_ARG, '--remote-debugging-port=0', '포트는 브라우저가 고른다(앱이 미리 정하지 않는다)');
    assert.equal(writeLiveConfig(path.join(dir, 'x\0y')), null, '못 쓰면 null(실시간 보기 없이 간다)');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('포트 파일: 이 호출이 시작된 뒤 쓰인 보통 파일의 포트·브라우저 경로만 믿는다', () => {
  const dir = tmp('port');
  try {
    assert.equal(readActivePort(dir, 0), null, '없음');
    writePort(dir, 12345);
    assert.deepEqual(readActivePort(dir, Date.now()), { port: 12345, path: '/devtools/browser/abc-123' });
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(path.join(dir, 'DevToolsActivePort'), old, old);
    assert.equal(readActivePort(dir, Date.now()), null, '지난 호출이 남긴 파일(브라우저가 닫혀도 남는다)');
    for (const bad of ['0\n/devtools/browser/x', '70000\n/devtools/browser/x', 'abc\n/devtools/browser/x', '9222\n/devtools/page/x', '9222\n/devtools/browser/../x', '9222', `9222\n/devtools/browser/${'a'.repeat(600)}`]) {
      fs.writeFileSync(path.join(dir, 'DevToolsActivePort'), bad);
      assert.equal(readActivePort(dir, 0), null, JSON.stringify(bad.slice(0, 40)));
    }
    fs.rmSync(path.join(dir, 'DevToolsActivePort'));
    fs.mkdirSync(path.join(dir, 'DevToolsActivePort'));
    assert.equal(readActivePort(dir, 0), null, '폴더면 아니다');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 포트 파일이 링크일 때: 이 PC 에서 파일 링크를 만들 수 있는지 먼저 본다(윈도우는 개발자 모드나 관리자가 아니면 못 만든다). 못 만들면 그 경우만 건너뛰고 이유를 시험 이름에 적는다
const linkProbe = (() => {
  const d = tmp('probe');
  try { fs.writeFileSync(path.join(d, 'a'), 'x'); fs.symlinkSync(path.join(d, 'a'), path.join(d, 'b'), 'file'); return null; } catch (e) { return e.code || 'error'; } finally { fs.rmSync(d, { recursive: true, force: true }); }
})();
const linkName = '포트 파일이 링크(심볼릭 링크)면 가리키는 곳이 맞는 내용이어도 믿지 않는다';
test(linkProbe ? `${linkName} — 건너뜀: 이 PC 에서 파일 링크를 만들 수 없음(${linkProbe}, 윈도우 개발자 모드·관리자 아님)` : linkName, { skip: !!linkProbe }, () => {
  const dir = tmp('link');
  try {
    const real = path.join(dir, 'real-port');
    fs.writeFileSync(real, '12345\n/devtools/browser/abc-123');
    fs.symlinkSync(real, path.join(dir, 'DevToolsActivePort'), 'file');
    assert.equal(readActivePort(dir, 0), null);
    fs.rmSync(path.join(dir, 'DevToolsActivePort'));
    fs.copyFileSync(real, path.join(dir, 'DevToolsActivePort'));
    assert.deepEqual(readActivePort(dir, 0), { port: 12345, path: '/devtools/browser/abc-123' }, '대조: 보통 파일이면 읽는다');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 날것 웹소켓 서버: 손잡기와 그 뒤 보낼 것을 시험이 정한다
function rawServer(onUpgrade) {
  const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  const socks = new Set();
  server.on('upgrade', (req, socket) => { socks.add(socket); socket.on('error', () => {}); onUpgrade(req, socket); });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, close: () => new Promise((r) => { for (const s of socks) s.destroy(); server.close(() => r()); server.closeAllConnections?.(); }) })));
}
const acceptOf = (req) => crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
const ok101 = (req, socket, accept = acceptOf(req)) => socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
const head64 = (op, hi, lo) => { const b = Buffer.alloc(10); b[0] = op; b[1] = 127; b.writeUInt32BE(hi, 2); b.writeUInt32BE(lo, 6); return b; };

test('웹소켓 클라이언트가 거절하는 것: 16MB 넘는 길이, 64비트 길이의 위 단어가 0 아님, 모르는 종류, 조각 합계 16MB 초과, 틀린 Accept, 101 아닌 응답, 시간 초과', async () => {
  const MAX = 16 * 1024 * 1024;
  // 손잡기 뒤 보낼 날것(틀)마다: 연결이 닫히고 메시지는 하나도 안 넘어온다
  const cases = [
    ['16MB 넘는 길이', head64(0x81, 0, MAX + 1)],
    ['64비트 길이의 위 단어가 0 아님', Buffer.concat([head64(0x81, 1, 5), Buffer.from('hello')])],
    ['모르는 종류(0x3)', Buffer.from([0x83, 0])],
    ['모르는 종류(0xB)', Buffer.from([0x8b, 0])],
    ['조각 합계 16MB 초과', Buffer.concat([head64(0x01, 0, 9e6), Buffer.alloc(9e6, 0x61), head64(0x80, 0, 8e6), Buffer.alloc(8e6, 0x62)])],
  ];
  for (const [what, raw] of cases) {
    const srv = await rawServer((req, socket) => { ok101(req, socket); socket.write(raw); });
    try {
      const ws = await wsConnect({ port: srv.port, path: '/devtools/browser/x' });
      const got = [];
      ws.onmessage = (s) => got.push(s.length);
      if (!ws.ended) await new Promise((r) => { ws.onclose = r; });
      assert.equal(ws.closed, true, what);
      assert.deepEqual(got, [], `${what}: 넘어온 메시지 없음`);
    } finally { await srv.close(); }
  }
  // 대조: 16MB 딱 맞는 한 메시지는 받는다(나눠 와도)
  const okSrv = await rawServer((req, socket) => { ok101(req, socket); socket.write(Buffer.concat([head64(0x01, 0, MAX - 10), Buffer.alloc(MAX - 10, 0x61), Buffer.from([0x80, 10]), Buffer.alloc(10, 0x62)])); });
  try {
    const ws = await wsConnect({ port: okSrv.port, path: '/devtools/browser/x' });
    const got = [];
    ws.onmessage = (s) => got.push(s.length);
    await waitFor(() => got.length === 1, { what: '16MB 메시지', timeout: 30000 });
    assert.deepEqual(got, [MAX]);
    assert.equal(ws.closed, false);
    ws.close();
  } finally { await okSrv.close(); }
  // 손잡기 단계
  const bad = await rawServer((req, socket) => ok101(req, socket, 'AAAAAAAAAAAAAAAAAAAAAAAAAAA='));
  try { await assert.rejects(wsConnect({ port: bad.port, path: '/x' }), /bad accept/, '틀린 Sec-WebSocket-Accept'); } finally { await bad.close(); }
  const no = await rawServer((req, socket) => socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'));
  try { await assert.rejects(wsConnect({ port: no.port, path: '/x' }), /no upgrade \(403\)/, '101 아닌 응답'); } finally { await no.close(); }
  const mute = await rawServer(() => {}); // 손잡기에 답하지 않는다
  try { await assert.rejects(wsConnect({ port: mute.port, path: '/x', timeout: 150 }), /timeout/, '시간 초과'); } finally { await mute.close(); }
});

test('설정 검증: browserLive 는 false 일 때만 끔(기본 켬)', () => {
  assert.deepEqual(cleanBrowserSettings({ browserLive: false }), { browserLive: false });
  for (const v of [true, 'no', 0, null]) assert.deepEqual(cleanBrowserSettings({ browserLive: v }), { browserLive: true }, String(v));
  assert.deepEqual(cleanBrowserSettings({}), {});
});

test('웹소켓 클라이언트: 127.0.0.1 에만, Origin 머리글 없이, 가려서 보내고 긴 메시지·나눠 온 메시지·핑을 받는다', async () => {
  const f = await fakeCdp();
  try {
    await assert.rejects(wsConnect({ port: 0, path: '/x' }));
    await assert.rejects(wsConnect({ port: f.port, path: 'http://evil/x' }));
    const ws = await wsConnect({ port: f.port, path: '/devtools/browser/abc' });
    assert.equal(f.st.heads.length, 1);
    assert.equal(f.st.heads[0].origin, undefined, 'Origin 머리글을 보내지 않는다(크롬은 Origin 이 있는 연결을 막는다)');
    assert.equal(f.st.heads[0].host, `127.0.0.1:${f.port}`);
    const got = [];
    ws.onmessage = (s) => got.push(s);
    const conn = f.st.conns[0];
    let masked = null;
    conn.once('masked', (m) => { masked = m; });
    ws.send(JSON.stringify({ id: 1, method: 'Browser.getVersion' }));
    await waitFor(() => f.st.calls.length === 1, { what: '서버가 받음' });
    assert.equal(masked, true, '클라이언트 틀은 가린다');
    const big = 'x'.repeat(70000);
    conn.sendText(big); // 64비트 길이
    conn.sendText('y'.repeat(300)); // 16비트 길이
    conn.sendRaw(Buffer.concat([Buffer.from([0x01, 3]), Buffer.from('par'), Buffer.from([0x80, 2]), Buffer.from('ts')])); // 나눠 온 글
    const pong = new Promise((r) => conn.once('pong', r));
    conn.sendRaw(Buffer.concat([Buffer.from([0x89, 4]), Buffer.from('ping')]));
    assert.equal(await pong, 'ping');
    await waitFor(() => got.length === 4, { what: '네 메시지(호출의 답 + 셋)' });
    assert.deepEqual(JSON.parse(got[0]), { id: 1, result: {} });
    assert.deepEqual(got.slice(1).map((s) => s.length), [70000, 300, 5]);
    assert.equal(got[3], 'parts');
    const closed = new Promise((r) => { ws.onclose = r; });
    conn.close();
    await closed;
    assert.equal(ws.closed, true);
  } finally { await f.close(); }
});

test('BrowserLive: 포트를 붙이지 않은 진짜 브라우저 호출(block)은 상태·이벤트에 까닭만 싣고, 스트림·연결은 없고, 끝나면 지운다', async () => {
  const events = [];
  const connects = [];
  const live = new BrowserLive({ bus: { emit: (type, d) => events.push({ type, d }) }, connect: async (x) => { connects.push(x); throw new Error('붙으면 안 됨'); } });
  try {
    live.block({ key: 'm1', sid: 's1', agentId: 'a1', reason: 'unasked' });
    assert.deepEqual(live.status('s1'), { on: false, agentId: 'a1', reason: 'unasked' });
    assert.deepEqual(events.at(-1), { type: 'browserLive', d: { sessionId: 's1', on: false, agentId: 'a1', reason: 'unasked' } });
    assert.deepEqual(live.status('s2'), { on: false, agentId: null }, '다른 세션에는 없다');
    const res = { writeHead() { throw new Error('스트림 없음'); } };
    assert.equal(live.stream('s1', res), false, '원천이 아니라 스트림이 없다(라우트 404)');
    // 같은 세션에서 포트를 붙인 호출이 돌면 그것이 먼저
    live.begin({ key: 'm2', sid: 's1', agentId: 'a2', dir: tmp('blk') });
    assert.deepEqual(live.status('s1'), { on: true, agentId: 'a2' });
    live.end('m2');
    assert.deepEqual(live.status('s1'), { on: false, agentId: 'a1', reason: 'unasked' });
    live.end('m1');
    assert.deepEqual(live.status('s1'), { on: false, agentId: null });
    assert.deepEqual(events.at(-1), { type: 'browserLive', d: { sessionId: 's1', on: false, agentId: null } });
    assert.equal(live.blocked.size, 0);
    assert.deepEqual(connects, [], '보는 쪽이 없어 붙지도 않았다');
  } finally { live.closeAll(); }
});

test('BrowserLive: 보는 쪽이 생길 때만 붙고, 프레임을 흘리고, 다 닫히면 떨어지고, 호출이 끝나면 보는 쪽도 닫는다', async () => {
  const f = await fakeCdp();
  const dir = tmp('src');
  const events = [];
  const live = new BrowserLive({ bus: { emit: (type, d) => events.push({ type, d }) }, retryMs: 20, gapMs: 5 });
  const app = http.createServer((req, res) => { if (!live.stream('s1', res)) { res.writeHead(404); res.end(); } });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${app.address().port}/`;
  try {
    const none = readStream(url);
    await waitFor(() => none.status, { what: '원천 없는 응답' });
    assert.equal(none.status, 404, '원천이 없으면 스트림도 없다');
    live.begin({ key: 'm1', sid: 's1', agentId: 'a1', dir });
    assert.deepEqual(live.status('s1'), { on: true, agentId: 'a1' });
    assert.deepEqual(events.at(-1), { type: 'browserLive', d: { sessionId: 's1', on: true, agentId: 'a1' } });
    assert.equal(live.links.size, 0, '보는 쪽이 없으면 붙지 않는다');
    assert.equal(f.st.heads.length, 0);
    const v = readStream(url);
    await waitFor(() => v.status === 200, { what: '스트림 열림' });
    assert.match(v.type, /^multipart\/x-mixed-replace; boundary=/);
    assert.equal(f.st.heads.length, 0, '브라우저가 아직 포트 파일을 안 썼으면 붙지 않고 기다린다');
    writePort(dir, f.port);
    await waitFor(() => v.frames.length >= 3, { what: '프레임 셋' });
    for (const jpg of v.frames) assert.deepEqual([...jpg.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    assert.equal(f.st.heads[0].url, '/devtools/browser/abc-123');
    const att = f.st.calls.find((c) => c.method === 'Target.attachToTarget');
    assert.deepEqual(att.params, { targetId: 'T2', flatten: true }, '빈 페이지보다 열린 페이지');
    const sc = f.st.calls.find((c) => c.method === 'Page.startScreencast');
    assert.equal(sc.sessionId, 'S-T2');
    assert.equal(sc.params.format, 'jpeg');
    assert.ok(f.st.acks >= 2, '받았다는 답을 보낸다');
    assert.deepEqual(outsideAllowed(f.st), [], '보낸 명령은 허용 여섯 안');
    // 새 페이지가 생기면 그쪽으로
    f.st.conns[0].sendText(JSON.stringify({ method: 'Target.targetCreated', params: { targetInfo: { targetId: 'T3', type: 'page', url: 'about:blank' } } }));
    await waitFor(() => f.st.calls.some((c) => c.method === 'Page.startScreencast' && c.sessionId === 'S-T3'), { what: '새 페이지로' });
    assert.ok(f.st.calls.some((c) => c.method === 'Target.detachFromTarget' && c.params.sessionId === 'S-T2'), '보던 페이지에서 떨어진다');
    // 두 번째 보는 쪽은 마지막 프레임을 바로 받는다
    const v2 = readStream(url);
    await waitFor(() => v2.frames.length >= 1, { what: '둘째 보는 쪽' });
    // 보는 쪽이 다 닫히면 떨어진다
    v.req.destroy();
    v2.req.destroy();
    await waitFor(() => live.links.size === 0 && f.st.open === 0, { what: '떨어짐' });
    assert.deepEqual(live.status('s1'), { on: true, agentId: 'a1' }, '호출은 계속(원천은 남는다)');
    // 다시 보면 다시 붙는다
    const v3 = readStream(url);
    await waitFor(() => v3.frames.length >= 1 && f.st.heads.length === 2, { what: '다시 붙음' });
    // 호출이 끝나면 보는 쪽 응답이 끝나고 연결도 닫힌다
    live.end('m1');
    await waitFor(() => v3.ended && f.st.open === 0, { what: '끝' });
    assert.deepEqual(live.status('s1'), { on: false, agentId: null });
    assert.deepEqual(events.at(-1).d, { sessionId: 's1', on: false, agentId: null });
    assert.equal(live.links.size, 0);
    assert.equal(live.viewers.size, 0);
    assert.deepEqual(outsideAllowed(f.st), [], `보낸 명령 집합이 허용 여섯 안: ${[...new Set(f.st.calls.map((c) => c.method))].join(', ')}`);
  } finally { live.closeAll(); app.close(); app.closeAllConnections?.(); await f.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('BrowserLive: 새 페이지에 붙다 실패해도 보던 페이지 표시가 남지 않아, 그 페이지 주소가 바뀌면 다시 붙는다(화면이 멈춘 채로 남지 않는다)', async () => {
  const f = await fakeCdp({ failAttach: ['T3'] });
  const dir = tmp('fail');
  const live = new BrowserLive({ retryMs: 20, gapMs: 5 });
  const app = http.createServer((req, res) => { if (!live.stream('s1', res)) { res.writeHead(404); res.end(); } });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  try {
    writePort(dir, f.port);
    live.begin({ key: 'm1', sid: 's1', agentId: 'a1', dir });
    const v = readStream(`http://127.0.0.1:${app.address().port}/`);
    await waitFor(() => f.st.calls.some((c) => c.method === 'Page.startScreencast' && c.sessionId === 'S-T2'), { what: 'T2 에 붙음' });
    f.st.conns[0].sendText(JSON.stringify({ method: 'Target.targetCreated', params: { targetInfo: { targetId: 'T3', type: 'page', url: 'about:blank' } } }));
    await waitFor(() => f.st.calls.some((c) => c.method === 'Target.attachToTarget' && c.params.targetId === 'T3'), { what: 'T3 에 붙어 보기(실패)' });
    assert.ok(f.st.calls.some((c) => c.method === 'Target.detachFromTarget' && c.params.sessionId === 'S-T2'), 'T2 에서는 떨어졌다');
    const before = f.st.calls.filter((c) => c.method === 'Target.attachToTarget' && c.params.targetId === 'T2').length;
    f.st.conns[0].sendText(JSON.stringify({ method: 'Target.targetInfoChanged', params: { targetInfo: { targetId: 'T2', type: 'page', url: 'https://example.com/next' } } }));
    await waitFor(() => f.st.calls.filter((c) => c.method === 'Target.attachToTarget' && c.params.targetId === 'T2').length === before + 1, { what: 'T2 에 다시 붙음' });
    const n = v.frames.length;
    await waitFor(() => v.frames.length > n, { what: '다시 프레임' });
    assert.deepEqual(outsideAllowed(f.st), []);
    live.end('m1');
    await waitFor(() => v.ended, { what: '끝' });
  } finally { live.closeAll(); app.close(); app.closeAllConnections?.(); await f.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('BrowserLive: 붙어 있던 브라우저가 닫혔다 다시 뜨면(새 포트 파일) 다시 붙고, 그림이 아닌 프레임은 흘리지 않는다', async () => {
  const f1 = await fakeCdp();
  const f2 = await fakeCdp();
  const dir = tmp('re');
  const live = new BrowserLive({ retryMs: 20, gapMs: 5 });
  const app = http.createServer((req, res) => { if (!live.stream('s1', res)) { res.writeHead(404); res.end(); } });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  try {
    writePort(dir, f1.port);
    live.begin({ key: 'm1', sid: 's1', agentId: 'a1', dir });
    const v = readStream(`http://127.0.0.1:${app.address().port}/`);
    await waitFor(() => v.frames.length >= 1, { what: '첫 브라우저' });
    // 그림이 아닌 데이터
    const n = v.frames.length;
    f1.st.conns[0].sendText(JSON.stringify({ method: 'Page.screencastFrame', sessionId: 'S-T2', params: { data: Buffer.from('<svg/>').toString('base64'), sessionId: 999 } }));
    await waitFor(() => f1.st.calls.some((c) => c.method === 'Page.screencastFrameAck' && c.params.sessionId === 999), { what: '그래도 받았다는 답' });
    assert.ok(v.frames.every((x) => x[0] === 0xff && x[1] === 0xd8), `그림만 흘린다 (${v.frames.length - n})`);
    writePort(dir, f2.port, 'def-456');
    await f1.close();
    await waitFor(() => f2.st.heads.length === 1 && v.frames.length > n + 1, { what: '새 브라우저에 다시 붙음' });
    assert.equal(f2.st.heads[0].url, '/devtools/browser/def-456');
    assert.deepEqual([...outsideAllowed(f1.st), ...outsideAllowed(f2.st)], []);
    live.end('m1');
    await waitFor(() => v.ended, { what: '끝' });
  } finally { live.closeAll(); app.close(); app.closeAllConnections?.(); await f2.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// ── 앱으로 ──
let t;
before(async () => {
  t = await startTestApp({ browserEnv: { launch: () => { const c = new EventEmitter(); setImmediate(() => c.emit('spawn')); return c; } } });
  fs.mkdirSync(path.join(t.root, 'fake-browser'), { recursive: true });
  fs.writeFileSync(path.join(t.root, 'fake-browser', 'chrome.exe'), '');
  t.app.orch.browserLive.retryMs = 20;
  t.app.orch.browserLive.gapMs = 5;
});
after(async () => { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } });
const newSession = async () => (await t.api('POST', '/api/sessions', { teamId: null })).json;

test('라우트: 상태와 스트림은 토큰이 있어야, 세션이 있어야. 원천이 없거나 설정을 끄면 스트림 404, 끄면 보던 스트림도 닫는다. 프레임은 디스크에 쓰지 않는다', async () => {
  const f = await fakeCdp();
  const live = t.app.orch.browserLive;
  const s = await newSession();
  const dir = t.app.dirs.browserProfile;
  fs.mkdirSync(dir, { recursive: true });
  const filesBefore = new Set(walk(t.app.dirs.home));
  try {
    const noTok = await fetch(`${t.base}/api/browser-live/${s.id}/stream`);
    assert.equal(noTok.status, 401);
    assert.equal((await fetch(`${t.base}/api/browser-live/${s.id}`)).status, 401);
    assert.deepEqual((await t.api('GET', `/api/browser-live/${s.id}`)).json, { on: false, agentId: null, enabled: true });
    assert.equal((await t.api('GET', '/api/browser-live/s-none')).status, 404);
    assert.equal((await t.api('GET', `/api/browser-live/${s.id}/stream`)).status, 404, '원천 없음');
    writePort(dir, f.port);
    live.begin({ key: 'mX', sid: s.id, agentId: 'agent-x', dir });
    assert.deepEqual((await t.api('GET', `/api/browser-live/${s.id}`)).json, { on: true, agentId: 'agent-x', enabled: true });
    assert.ok(t.events.some((e) => e.type === 'browserLive' && e.data.sessionId === s.id && e.data.on === true));
    const streamUrl = `${t.base}/api/browser-live/${s.id}/stream?token=${encodeURIComponent(t.app.token)}`;
    const v = readStream(`${streamUrl}&n=1`);
    await waitFor(() => v.frames.length >= 2, { what: '앱 스트림 프레임' });
    // 스트림 응답 머리글: 그림만, 다른 형식으로 읽지 않게, 저장하지 않게
    assert.equal(v.headers['x-content-type-options'], 'nosniff');
    assert.equal(v.headers['cache-control'], 'no-store');
    assert.equal(v.headers['content-security-policy'], "default-src 'none'; sandbox");
    // 앱 전체 동시 스트림 상한(6): 일곱째는 429
    const more = Array.from({ length: 5 }, (_, i) => readStream(`${streamUrl}&n=${i + 2}`));
    await waitFor(() => more.every((x) => x.status === 200), { what: '여섯까지 열림' });
    const seventh = await t.api('GET', `/api/browser-live/${s.id}/stream`);
    assert.equal(seventh.status, 429, seventh.text);
    for (const x of more) x.req.destroy();
    await waitFor(() => [...live.viewers.values()].reduce((a, x) => a + x.size, 0) === 1, { what: '다섯 닫힘' });
    // 프레임은 메모리에만: 데이터 폴더에 새 JPEG 파일이 없다
    const jpgs = walk(t.app.dirs.home).filter((p) => !filesBefore.has(p)).filter((p) => { try { const b = fs.readFileSync(p); return b[0] === 0xff && b[1] === 0xd8; } catch { return false; } });
    assert.deepEqual(jpgs, []);
    // 같은 저장의 다른 값이 검증에 걸리면(400) 아무것도 바뀌지 않는다: 보던 화면도 그대로
    const rejected = await t.api('PUT', '/api/settings', { browserLive: false, phoneUrl: 'ftp://example.com/x' });
    assert.equal(rejected.status, 400, rejected.text);
    const k = v.frames.length;
    await waitFor(() => v.frames.length > k, { what: '거절된 저장 뒤에도 프레임' });
    assert.equal(v.ended, false, '검증에 걸린 저장은 보던 화면을 닫지 않는다');
    assert.notEqual(t.app.store.settings.browserLive, false);
    // 설정에서 끄면 보던 스트림을 닫고 새 스트림은 404
    assert.equal((await t.api('PUT', '/api/settings', { browserLive: false })).status, 200);
    await waitFor(() => v.ended && live.links.size === 0, { what: '끄면 닫힘' });
    assert.equal((await t.api('GET', `/api/browser-live/${s.id}/stream`)).status, 404);
    assert.equal((await t.api('GET', `/api/browser-live/${s.id}`)).json.enabled, false);
    assert.equal((await t.api('PUT', '/api/settings', { browserLive: true })).status, 200);
    live.end('mX');
    assert.deepEqual((await t.api('GET', `/api/browser-live/${s.id}`)).json, { on: false, agentId: null, enabled: true });
    assert.deepEqual(outsideAllowed(f.st), []);
  } finally { live.closeAll(); await f.close(); fs.rmSync(path.join(dir, 'DevToolsActivePort'), { force: true }); }
});

function walk(d) {
  const out = [];
  let list = [];
  try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else if (e.isFile()) out.push(p);
  }
  return out;
}

const mk = async (name, permission = 'edit') => (await t.api('POST', '/api/agents', { name, role: '조사', provider: 'claude', model: 'sonnet', permission, routing: 'manual', skills: [], connectors: [], browser: true })).json;
async function run(agent, text) {
  const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: agent.id })).json;
  const from = t.fakeLog().length;
  const evFrom = t.events.length;
  assert.equal((await t.api('POST', `/api/sessions/${s.id}/messages`, { text })).status, 200);
  await waitFor(() => t.app.store.getSession(s.id)?.runs.at(-1)?.endedAt, { timeout: 20000, what: '실행 끝' });
  const mcp = t.fakeLog().slice(from).find((l) => l.cli === 'claude' && l.mcp)?.mcp?.mcpServers || {};
  return { sid: s.id, srv: mcp[BROWSER_KEY], ev: t.events.slice(evFrom).filter((e) => e.type === 'browserLive' && e.data.sessionId === s.id).map((e) => e.data) };
}

test('실행: 진짜 브라우저 방식의 CLI 호출 동안만 원천이 있고(시작·끝 알림), 설정 파일은 답이 끝나면 지운다. 끄거나 빈 브라우저면 --config 도 원천도 없다', async () => {
  const env = t.app.orch.browserEnv;
  const keep = env.find;
  env.find = (ch) => (ch === 'auto' ? { channel: 'chrome', file: path.join(t.root, 'fake-browser', 'chrome.exe') } : null);
  try {
    const a = await mk('실시간봇');
    const r = await run(a, 'BROWSE 예시 페이지 열어 봐');
    const i = r.srv.args.indexOf('--config');
    assert.ok(i > 0, '진짜 브라우저 방식이면 --config');
    assert.deepEqual(r.ev, [{ sessionId: r.sid, on: true, agentId: a.id }, { sessionId: r.sid, on: false, agentId: null }]);
    assert.equal(fs.existsSync(r.srv.args[i + 1]), false, '답이 끝나면 설정 파일을 지운다');
    assert.equal(t.app.orch.browserLive.sources.size, 0);
    // 설정에서 끄면
    t.app.store.settings.browserLive = false;
    const off = await run(a, 'BROWSE 다시');
    assert.equal(off.srv.args.includes('--config'), false);
    assert.deepEqual(off.ev, []);
    delete t.app.store.settings.browserLive;
    // 빈 브라우저 방식(설치된 브라우저 없음)
    env.find = () => null;
    const iso = await run(a, 'BROWSE 빈 브라우저');
    assert.deepEqual(iso.srv.args.slice(2, 4), ['--isolated', '--headless']);
    assert.equal(iso.srv.args.includes('--config'), false);
    assert.deepEqual(iso.ev, []);
  } finally { env.find = keep; delete t.app.store.settings.browserLive; }
});

test('실행: 질문 창을 기다리는 동안 PUT /api/settings 로 끄면(설정 객체가 통째로 바뀐다) 답을 받아 이어 가는 호출에는 --config 도 원천도 없다', async () => {
  const env = t.app.orch.browserEnv;
  const keep = env.find;
  env.find = (ch) => (ch === 'auto' ? { channel: 'chrome', file: path.join(t.root, 'fake-browser', 'chrome.exe') } : null);
  try {
    const a = await mk('질문실시간봇');
    const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: a.id })).json;
    const from = t.fakeLog().length;
    const evFrom = t.events.length;
    assert.equal((await t.api('POST', `/api/sessions/${s.id}/messages`, { text: 'BROWSE ASKME 열어 봐' })).status, 200);
    const reply = () => t.app.store.getSession(s.id).messages.findLast((m) => m.role === 'agent');
    const ask = await waitFor(() => reply()?.asks?.find((x) => x.status === 'open'), { timeout: 15000, what: '질문' });
    const before = t.app.store.settings;
    assert.equal((await t.api('PUT', '/api/settings', { browserLive: false })).status, 200);
    assert.notEqual(t.app.store.settings, before, '설정을 저장하면 객체가 바뀐다(이 길을 시험한다)');
    const ok = await t.api('POST', `/api/sessions/${s.id}/control`, { action: 'answer', askId: ask.id, answers: [{ picked: [0] }, { picked: [0] }] });
    assert.equal(ok.json.ok, true, ok.text);
    await waitFor(() => t.app.store.getSession(s.id)?.runs.at(-1)?.endedAt, { timeout: 20000, what: '실행 끝' });
    assert.equal(reply().status, 'done', reply().error);
    const calls = t.fakeLog().slice(from).filter((l) => l.cli === 'claude' && l.mcp).map((l) => l.mcp.mcpServers[BROWSER_KEY].args);
    assert.equal(calls.length, 2, '처음 호출과 이어 가는 호출');
    assert.ok(calls[0].includes('--config'), '처음 호출은 켜져 있을 때 준비했다');
    assert.ok(calls[1].includes('--user-data-dir'), '이어 가는 호출도 진짜 브라우저');
    assert.equal(calls[1].includes('--config'), false, '끈 뒤 이어 가는 호출에는 디버깅 포트 설정 파일이 없다');
    const ev = t.events.slice(evFrom).filter((e) => e.type === 'browserLive' && e.data.sessionId === s.id).map((e) => e.data.on);
    assert.deepEqual(ev, [true, false], '원천은 처음 호출에만');
    assert.equal(t.app.orch.browserLive.sources.size, 0);
  } finally { env.find = keep; await t.api('PUT', '/api/settings', { browserLive: true }); }
});

const lastReply = (sid) => t.app.store.getSession(sid).messages.findLast((m) => m.role === 'agent');
const offNotes = (m) => m.blocks.filter((b) => b.kind === 'notice' && b.text.includes('실시간 보기를 껐어'));

test('실행(결정 0040 개정): 자동 판단·전부 허용 에이전트의 진짜 브라우저 호출에는 --config 가 없고, browserLive 이벤트와 답의 조용한 알림이 까닭을 싣는다. 편집에는 있고, 읽기 전용에는 브라우저 자체가 없다', async () => {
  const env = t.app.orch.browserEnv;
  const keep = env.find;
  env.find = (ch) => (ch === 'auto' ? { channel: 'chrome', file: path.join(t.root, 'fake-browser', 'chrome.exe') } : null);
  try {
    for (const perm of ['auto', 'full']) {
      const a = await mk(`무인봇-${perm}`, perm);
      const r = await run(a, 'BROWSE 예시 페이지 열어 봐');
      assert.ok(r.srv?.args.includes('--user-data-dir'), `${perm}: 진짜 브라우저 방식으로 붙었다`);
      assert.equal(r.srv.args.includes('--config'), false, `${perm}: 디버깅 포트 설정 파일이 없다`);
      assert.deepEqual(r.ev, [{ sessionId: r.sid, on: false, agentId: a.id, reason: 'unasked' }, { sessionId: r.sid, on: false, agentId: null }], `${perm}: 이벤트가 까닭을 싣고, 호출이 끝나면 지운다`);
      const m = lastReply(r.sid);
      assert.equal(m.status, 'done', m.error);
      assert.equal(m.liveOff, 'unasked', `${perm}: 답에 남는다(다시 열어도 탭이 까닭을 보인다)`);
      const n = offNotes(m);
      assert.equal(n.length, 1, `${perm}: 조용한 알림 한 줄`);
      assert.equal(n[0].quiet, true);
    }
    const e = await mk('편집실시간봇', 'edit');
    const re = await run(e, 'BROWSE 예시 페이지 열어 봐');
    assert.ok(re.srv.args.includes('--config'), '편집: 디버깅 포트 설정 파일이 있다');
    assert.deepEqual(re.ev, [{ sessionId: re.sid, on: true, agentId: e.id }, { sessionId: re.sid, on: false, agentId: null }]);
    assert.equal(lastReply(re.sid).liveOff, undefined);
    assert.equal(offNotes(lastReply(re.sid)).length, 0);
    const p = await mk('읽기실시간봇', 'plan');
    const rp = await run(p, 'BROWSE 예시 페이지 열어 봐');
    assert.equal(rp.srv, undefined, '읽기 전용: 브라우저 커넥터 자체가 없다(결정 0029). 그래서 --config 도 없다');
    assert.deepEqual(rp.ev, []);
    assert.equal(t.app.orch.browserLive.blocked.size, 0);
    assert.equal(t.app.orch.browserLive.sources.size, 0);
  } finally { env.find = keep; }
});

test('실행(결정 0040 개정): 질문 창을 기다리는 동안 권한을 바꾸면 이어 가는 호출에서 다시 판단한다. 편집→전부 허용이면 그 호출부터 --config 를 빼고 까닭을 싣는다. 전부 허용→편집이면 그 답은 시작한 권한으로 돌아서 계속 안 붙인다', async () => {
  const env = t.app.orch.browserEnv;
  const keep = env.find;
  env.find = (ch) => (ch === 'auto' ? { channel: 'chrome', file: path.join(t.root, 'fake-browser', 'chrome.exe') } : null);
  const askAndSwitch = async (from, to) => {
    const a = await mk(`권한바꿈봇-${from}`, from);
    const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: a.id })).json;
    const logFrom = t.fakeLog().length;
    const evFrom = t.events.length;
    assert.equal((await t.api('POST', `/api/sessions/${s.id}/messages`, { text: 'BROWSE ASKME 열어 봐' })).status, 200);
    const ask = await waitFor(() => lastReply(s.id)?.asks?.find((x) => x.status === 'open'), { timeout: 15000, what: '질문' });
    assert.equal((await t.api('PUT', `/api/agents/${a.id}`, { permission: to })).json.permission, to);
    const ok = await t.api('POST', `/api/sessions/${s.id}/control`, { action: 'answer', askId: ask.id, answers: [{ picked: [0] }, { picked: [0] }] });
    assert.equal(ok.json.ok, true, ok.text);
    await waitFor(() => t.app.store.getSession(s.id)?.runs.at(-1)?.endedAt, { timeout: 20000, what: '실행 끝' });
    const m = lastReply(s.id);
    assert.equal(m.status, 'done', m.error);
    const log = t.fakeLog().slice(logFrom).filter((l) => l.cli === 'claude');
    const calls = log.filter((l) => l.mcp).map((l) => l.mcp.mcpServers[BROWSER_KEY].args);
    const argv = log.filter((l) => l.args?.includes('--mcp-config')).map((l) => l.args);
    const ev = t.events.slice(evFrom).filter((x) => x.type === 'browserLive' && x.data.sessionId === s.id).map((x) => x.data);
    return { a, sid: s.id, m, calls, argv, ev };
  };
  try {
    const up = await askAndSwitch('edit', 'full');
    assert.equal(up.calls.length, 2, '처음 호출과 이어 가는 호출');
    assert.ok(up.calls[0].includes('--config'), '처음 호출은 편집 권한일 때 준비했다');
    assert.ok(up.calls[1].includes('--user-data-dir'), '이어 가는 호출도 진짜 브라우저');
    assert.equal(up.calls[1].includes('--config'), false, '권한을 올린 뒤 이어 가는 호출에는 디버깅 포트 설정 파일이 없다');
    assert.deepEqual(up.ev, [
      { sessionId: up.sid, on: true, agentId: up.a.id }, { sessionId: up.sid, on: false, agentId: null },
      { sessionId: up.sid, on: false, agentId: up.a.id, reason: 'unasked' }, { sessionId: up.sid, on: false, agentId: null },
    ]);
    assert.equal(offNotes(up.m).length, 1);
    // 한 답의 CLI 인자는 시작할 때 권한 그대로다(앱의 원래 동작). 포트만 안전 쪽으로 뺐다
    assert.equal(up.argv.length, 2);
    for (const v of up.argv) assert.equal(v[v.indexOf('--permission-mode') + 1], 'acceptEdits');
    const down = await askAndSwitch('full', 'edit');
    assert.equal(down.calls.length, 2);
    for (const c of down.calls) assert.equal(c.includes('--config'), false, '전부 허용으로 시작한 답의 호출에는 내려도 붙이지 않는다');
    for (const v of down.argv) assert.ok(v.includes('--dangerously-skip-permissions'), '그 답의 CLI 는 여전히 전부 허용으로 돈다');
    assert.deepEqual(down.ev.map((x) => x.reason || null), ['unasked', null, 'unasked', null]);
    assert.equal(offNotes(down.m).length, 1, '알림은 그 답에 한 번만');
    assert.equal(offNotes(down.m)[0].count ?? 1, 1);
    assert.equal(t.app.orch.browserLive.blocked.size, 0);
  } finally { env.find = keep; }
});
