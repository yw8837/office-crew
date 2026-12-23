#!/usr/bin/env node
// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 속도 재기(npm run bench:speed). AI 를 부르지 않고 테스트 목록에도 없다. 손으로 돌린다.
// 세션 10·100·500개짜리 합성 데이터(test/measure/speed-data.js)를 임시 폴더에 만들고, 규모마다 잰다:
//  (가) 서버 프로세스 시작 → 첫 /api/bootstrap 응답까지와 그 크기(세션 목록 index.json 이 없을 때 한 번, 있을 때 여러 번의 중앙값)
//  (나) 브라우저(이 PC 의 Chrome·Edge 를 임시 프로필·headless 로 띄워 CDP 로): 탐색 시작 → 세션 목록이 그려짐 → 첫 세션이 그려짐,
//      정적 파일 수·크기(빈 캐시로 처음 열 때, 캐시가 있을 때 다시 열 때)
//  (다) 세션 전환: 가장 큰 세션을 처음 열기(서버가 파일에서 읽음)·다른 큰 세션·다시 돌아오기
//  (라) 스트리밍: 가상 AI 팀(mock)에 말을 보내 답이 흘러오는 동안의 서버 CPU 와 브라우저 메인 스레드 시간(큰 세션·작은 세션)
//  (마) 서버 메모리(RSS)와 브라우저 JS 힙
// 같은 PC 에서 다른 프로그램이 돌면 숫자가 크게 흔들린다: 규모마다 재기 전 2초와 재는 동안의 PC 전체 CPU 사용률도 남긴다
// 서버는 test/measure/speed-server.js 를 fork 로 띄운다(startTestApp: 가짜 CLI 만, 진짜 CLI 차단, 탐지 끔, 홈 폴더도 측정 폴더로 바꿔서 진짜 데이터를 읽지 않음).
// 사용: node test/measure/speed.js [--dir 폴더] [--sizes 10,100,500] [--runs 3] [--no-browser] [--out 결과.json] [--keep] [--label 이름]
//       node test/measure/speed.js --compare 전.json 후.json   (두 결과를 한 표로. 전1.json,전2.json 처럼 여럿이면 칸마다 가장 작은 값)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fork, spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { makeData } from './speed-data.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const flag = (n) => argv.includes(`--${n}`);

const median = (a) => { const v = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
const ms = (x) => (x == null ? '—' : `${Math.round(x)}`);
const kb = (x) => (x == null ? '—' : `${(x / 1024).toFixed(x < 10240 ? 1 : 0)}`);
const mb = (x) => (x == null ? '—' : `${(x / 1048576).toFixed(1)}`);
// PC 전체 CPU 사용률(모든 코어 합, %): 다른 프로그램이 바쁘면 숫자가 흔들리니 결과에 같이 남긴다
const cpuTimes = () => os.cpus().reduce((a, c) => { a.total += Object.values(c.times).reduce((x, y) => x + y, 0); a.idle += c.times.idle; return a; }, { total: 0, idle: 0 });
const busyPct = (a, b) => (b.total > a.total ? 100 * (1 - (b.idle - a.idle) / (b.total - a.total)) : null);

async function waitFor(cond, { timeout = 30000, interval = 20, what = '조건' } = {}) {
  const t0 = Date.now();
  for (;;) {
    let v;
    try { v = await cond(); } catch { v = null; }
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`${what} 대기 시간 초과(${timeout}ms)`);
    await new Promise((r) => setTimeout(r, interval));
  }
}

// ── 측정 서버 ──
async function startServer(home, fakeHome) {
  const t0 = performance.now();
  const child = fork(path.join(here, 'speed-server.js'), [], {
    env: { ...process.env, BENCH_HOME: home, HOME: fakeHome, USERPROFILE: fakeHome, OFFICE_CREW_HOME: home },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let err = '';
  child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
  const replies = new Map();
  let ready = null;
  child.on('message', (m) => { if (m?.type === 'ready') ready = m; else if (m?.id && replies.has(m.id)) { replies.get(m.id)(m); replies.delete(m.id); } });
  const exited = new Promise((r) => child.once('exit', r));
  await waitFor(() => ready || child.exitCode !== null, { timeout: 180000, interval: 2, what: '측정 서버 시작' });
  if (!ready) throw new Error(`측정 서버가 켜지지 못했어:\n${err}`);
  const tReady = performance.now();
  const base = `http://127.0.0.1:${ready.port}`;
  const get = async (p) => {
    const t = performance.now();
    const r = await fetch(base + p, { headers: { 'X-Office-Token': ready.token } });
    const buf = Buffer.from(await r.arrayBuffer());
    if (!r.ok) throw new Error(`${p} → ${r.status} ${buf.toString().slice(0, 200)}`);
    return { ms: performance.now() - t, bytes: buf.length, json: JSON.parse(buf.toString('utf8')) };
  };
  const post = async (p, body) => {
    const r = await fetch(base + p, { method: 'POST', headers: { 'X-Office-Token': ready.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${p} → ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.json();
  };
  const boot = await get('/api/bootstrap');
  const t1 = performance.now();
  let seq = 0;
  const ask = (type) => new Promise((resolve) => { const id = `q${++seq}`; replies.set(id, resolve); child.send({ type, id }); });
  return {
    child, base, token: ready.token, get, post, ask,
    startToReady: tReady - t0, startToBootstrap: t1 - t0, bootstrapMs: boot.ms, bootstrapBytes: boot.bytes, sessionsInBootstrap: boot.json.sessions.length,
    phases: ready.at, rssReady: ready.rss,
    async close() { child.send({ type: 'close' }); await Promise.race([exited, new Promise((r) => setTimeout(r, 20000))]); if (child.exitCode === null) child.kill(); },
  };
}

// ── 아주 작은 WebSocket 클라이언트(CDP 용, Node 내장 모듈만) ──
class Ws {
  constructor(sock, head) {
    this.sock = sock; this.buf = head?.length ? Buffer.from(head) : Buffer.alloc(0); this.parts = []; this.onmessage = null;
    sock.setNoDelay(true);
    sock.on('data', (d) => { this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d; this.#parse(); });
    sock.on('error', () => {});
  }
  static open(url) {
    return new Promise((resolve, reject) => {
      const u = new URL(url);
      const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64') } });
      req.once('upgrade', (res, sock, head) => resolve(new Ws(sock, head)));
      req.once('response', (res) => reject(new Error(`WebSocket 연결 실패(${res.statusCode})`)));
      req.once('error', reject);
      req.end();
    });
  }
  #parse() {
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; } else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      if (b.length < off + len) return;
      const op = b[0] & 0x0f, fin = b[0] & 0x80, data = b.subarray(off, off + len);
      this.buf = b.subarray(off + len);
      if (op === 8) { this.sock.end(); return; }
      if (op === 9) { this.#frame(10, Buffer.from(data)); continue; }
      if (op <= 2) { this.parts.push(Buffer.from(data)); if (fin) { const text = Buffer.concat(this.parts).toString('utf8'); this.parts = []; this.onmessage?.(text); } }
    }
  }
  #frame(op, body) {
    const n = body.length;
    const head = n < 126 ? Buffer.from([0x80 | op, 0x80 | n]) : n < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
    if (n >= 126 && n < 65536) { head[0] = 0x80 | op; head[1] = 0x80 | 126; head.writeUInt16BE(n, 2); }
    if (n >= 65536) { head[0] = 0x80 | op; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(n), 2); }
    const mask = crypto.randomBytes(4);
    const out = Buffer.from(body);
    for (let i = 0; i < out.length; i++) out[i] ^= mask[i & 3];
    this.sock.write(Buffer.concat([head, mask, out]));
  }
  send(text) { this.#frame(1, Buffer.from(text, 'utf8')); }
  close() { try { this.#frame(8, Buffer.alloc(0)); this.sock.end(); } catch { /* 이미 닫힘 */ } }
}

class Cdp {
  constructor(ws) {
    this.ws = ws; this.seq = 0; this.wait = new Map(); this.subs = new Set();
    ws.onmessage = (text) => {
      const m = JSON.parse(text);
      if (m.id && this.wait.has(m.id)) { const { resolve, reject } = this.wait.get(m.id); this.wait.delete(m.id); if (m.error) reject(new Error(`${m.error.message} ${m.error.data || ''}`)); else resolve(m.result); }
      else if (m.method) for (const fn of this.subs) fn(m);
    };
  }
  send(method, params = {}) { const id = ++this.seq; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((resolve, reject) => this.wait.set(id, { resolve, reject })); }
  once(method, timeout = 60000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.subs.delete(fn); reject(new Error(`${method} 기다림 시간 초과`)); }, timeout);
      const fn = (m) => { if (m.method === method) { clearTimeout(t); this.subs.delete(fn); resolve(m.params); } };
      this.subs.add(fn);
    });
  }
  // 페이지에서 식을 돌려 값을 받는다(Promise 면 기다린다)
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`페이지 오류: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
  }
  async metrics() { const { metrics } = await this.send('Performance.getMetrics'); return Object.fromEntries(metrics.map((x) => [x.name, x.value])); }
}

function findChrome() {
  if (process.env.BENCH_CHROME) return process.env.BENCH_CHROME;
  const c = process.platform === 'win32'
    ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean).flatMap((b) => [path.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(b, 'Microsoft', 'Edge', 'Application', 'msedge.exe')])
    : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
      : ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'].flatMap((b) => (process.env.PATH || '').split(':').map((d) => path.join(d, b)));
  return c.find((f) => fs.existsSync(f)) || null;
}

// extra: 더 붙일 브라우저 인자(scripts/ci-smoke.js 가 리눅스 CI 에서 쓴다)
async function openChrome(exe, profile, extra = []) {
  const proc = spawn(exe, [...extra, '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-sync', '--disable-component-update', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--window-size=1480,920', 'about:blank'], { stdio: 'ignore' });
  // 실행 파일이 없거나 띄우지 못하면 spawn 이 'error' 를 낸다: 받아 두고 기다림을 바로 실패로 끝낸다(받지 않으면 프로세스가 통째로 죽는다)
  let spawnErr = null;
  proc.once('error', (e) => { spawnErr = e; });
  // 띄운 프로세스가 바로 끝나 버려도(브라우저가 아닌 실행 파일 등) 시간 초과까지 기다리지 않는다
  const gone = () => proc.exitCode !== null || proc.signalCode !== null;
  const failed = () => (spawnErr ? { failed: spawnErr } : gone() ? { failed: new Error(`곧바로 끝남(코드 ${proc.exitCode ?? proc.signalCode})`) } : null);
  const portFile = path.join(profile, 'DevToolsActivePort');
  let lines;
  let list;
  let cdp;
  try {
    lines = await waitFor(() => failed() || (() => { try { const l = fs.readFileSync(portFile, 'utf8').split('\n'); return l[1] ? l : null; } catch { return null; } })(), { timeout: 30000, what: '브라우저 시작' });
    if (lines.failed) throw new Error(`브라우저를 띄우지 못했어(${exe}): ${lines.failed.message}`);
    const port = Number(lines[0]);
    list = await waitFor(async () => failed() || (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page'), { what: '브라우저 탭' });
    if (list.failed) throw new Error(`브라우저가 중간에 실패했어: ${list.failed.message}`);
    cdp = new Cdp(await Ws.open(list.webSocketDebuggerUrl));
  } catch (e) {
    // 시작을 기다리다 시간이 넘거나 띄우지 못하면 브라우저를 끄고 임시 프로필을 지운 뒤 알린다(남은 프로세스·폴더가 없게)
    if (!gone() && !spawnErr) proc.kill();
    if (!gone() && !spawnErr) await Promise.race([new Promise((r) => proc.once('exit', r)), new Promise((r) => setTimeout(r, 5000).unref())]);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 남으면 부른 쪽이 다시 지운다 */ }
    throw e;
  }
  const port = Number(lines[0]);
  const browserWs = `ws://127.0.0.1:${port}${lines[1].trim()}`;
  return {
    cdp,
    async close() {
      try { const b = await Ws.open(browserWs); b.send(JSON.stringify({ id: 1, method: 'Browser.close' })); } catch { /* 이미 닫힘 */ }
      await Promise.race([new Promise((r) => proc.once('exit', r)), new Promise((r) => setTimeout(r, 8000))]);
      if (proc.exitCode === null) proc.kill();
      cdp.ws.close();
    },
  };
}

// 페이지에 미리 넣는 표시: 세션 목록 항목(.side .sess)과 첫 세션의 대화(.chat .msg-wrap 또는 빈 세션 안내)가 DOM 에 처음 들어간 때
const PROBE = `(() => {
  const marks = {}; window.__bench = { marks };
  const mark = (k) => { if (!(k in marks)) marks[k] = performance.now(); };
  const obs = new MutationObserver(() => {
    if (!marks.list && document.querySelector('.side .sess')) mark('list');
    if (!marks.chat && document.querySelector('.chat .msg-wrap, .chat .empty')) mark('chat');
    if (marks.list && marks.chat) obs.disconnect();
  });
  obs.observe(document, { childList: true, subtree: true });
})();`;

// 탐색 시작부터의 시각(ms)과 받은 파일
const LOAD_INFO = `(() => {
  const nav = performance.getEntriesByType('navigation')[0] || {};
  const res = performance.getEntriesByType('resource');
  const files = res.filter((r) => !r.name.includes('/api/'));
  const boot = res.find((r) => r.name.includes('/api/bootstrap'));
  const sess = res.filter((r) => /\\/api\\/sessions\\/[\\w-]+$/.test(new URL(r.name).pathname));
  const sum = (a, k) => a.reduce((n, r) => n + (r[k] || 0), 0);
  return { marks: window.__bench?.marks || {}, dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, htmlTransfer: nav.transferSize || 0,
    files: files.length + 1, fileBytes: sum(files, 'encodedBodySize') + (nav.encodedBodySize || 0), fileTransfer: sum(files, 'transferSize') + (nav.transferSize || 0),
    bootStart: boot?.startTime, bootEnd: boot?.responseEnd, sessionEnd: sess[0]?.responseEnd };
})()`;

async function pageLoad(cdp, url) {
  const loaded = cdp.once('Page.loadEventFired');
  await cdp.send('Page.navigate', { url });
  await loaded;
  await waitFor(() => cdp.eval('(() => { const m = window.__bench?.marks || {}; return !!(m.list && m.chat); })()'), { timeout: 120000, what: '첫 화면' });
  // 늦게 받는 모듈(사무실 그림 등)까지 받을 때까지: 받은 파일 수가 0.3초 동안 그대로면
  let last = -1, same = 0;
  await waitFor(async () => { const n = await cdp.eval("performance.getEntriesByType('resource').length"); same = n === last ? same + 1 : 0; last = n; return same >= 6; }, { interval: 50, timeout: 30000, what: '파일 받기' });
  return cdp.eval(LOAD_INFO);
}

// 사이드바에서 그 세션을 눌러 그 세션의 마지막 메시지가 DOM 에 들어갈 때까지(dom)와 그 뒤 첫 그리기(paint)
const SWITCH = (title, lastId) => `(async () => {
  const el = [...document.querySelectorAll('.side .sess')].find((e) => e.querySelector('.t')?.textContent === ${JSON.stringify(title)});
  if (!el) throw new Error('사이드바에서 세션을 못 찾음');
  const ok = () => document.querySelector('.chat [data-mid="${lastId}"]');
  const t0 = performance.now();
  el.click();
  await new Promise((res, rej) => {
    if (ok()) return res();
    const o = new MutationObserver(() => { if (ok()) { o.disconnect(); res(); } });
    o.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => { o.disconnect(); rej(new Error('세션이 그려지지 않음')); }, 120000);
  });
  const dom = performance.now() - t0;
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  return { dom, paint: performance.now() - t0 };
})()`;

// 가상 AI 팀 세션에 말을 보내 실행이 끝날 때까지 서버 CPU·이벤트 수와 브라우저 메인 스레드 시간을 잰다
async function stream(srv, cdp, sid) {
  const m0 = cdp ? await cdp.metrics() : null;
  const u0 = await srv.ask('usage');
  const t0 = performance.now();
  await srv.post(`/api/sessions/${sid}/messages`, { text: '측정용 요청: 지금까지 한 일을 짧게 정리해 줘' });
  await waitFor(async () => (await srv.get('/api/live')).json[sid], { timeout: 30000, interval: 50, what: '실행 시작' }).catch(() => null);
  await waitFor(async () => !(await srv.get('/api/live')).json[sid], { timeout: 300000, interval: 200, what: '실행 끝' });
  const wall = performance.now() - t0;
  const u1 = await srv.ask('usage');
  const m1 = cdp ? await cdp.metrics() : null;
  const ev = (k) => (u1.events[k] || 0) - (u0.events[k] || 0);
  const cpu = (u1.cpu.user - u0.cpu.user + u1.cpu.system - u0.cpu.system) / 1000;
  const d = (k) => (m1 && m0 ? (m1[k] - m0[k]) * 1000 : null);
  const deltas = ev('delta');
  return {
    wallMs: wall, deltas, events: Object.values(u1.events).reduce((a, b) => a + b, 0) - Object.values(u0.events).reduce((a, b) => a + b, 0),
    serverCpuMs: cpu, serverCpuPct: (cpu / wall) * 100,
    browserTaskMs: d('TaskDuration'), browserScriptMs: d('ScriptDuration'), browserLayoutMs: d('LayoutDuration'), browserStyleMs: d('RecalcStyleDuration'),
    browserTaskPct: m1 ? (d('TaskDuration') / wall) * 100 : null, browserPerDeltaMs: m1 && deltas ? d('TaskDuration') / deltas : null, rss: u1.rss,
  };
}

async function measureSize(n, { root, runs, browser }) {
  const base = path.join(root, `n${n}`);
  const home = path.join(base, 'home');
  const fakeHome = path.join(base, 'fakehome');
  const out = { n };
  let t = performance.now();
  const info = await makeData({ home, fakeHome, n });
  out.data = { messages: info.messages, bytes: info.bytes, biggest: { messages: info.biggest.messages, bytes: info.biggest.bytes }, makeMs: performance.now() - t };
  console.log(`[${n}] 합성 데이터: 메시지 ${info.messages}개, ${mb(info.bytes)}MB, 가장 큰 세션 ${info.biggest.messages}개(${mb(info.biggest.bytes)}MB)`);
  // 측정 직전 2초 동안 PC 가 얼마나 바빴는지(이 측정이 아무것도 안 돌릴 때)
  const c0 = cpuTimes();
  await new Promise((r) => setTimeout(r, 2000));
  out.loadBefore = busyPct(c0, cpuTimes());
  const cAll = cpuTimes();

  // (가) 세션 목록 파일(index.json)이 없을 때: 세션 파일을 모두 한 번 읽는다
  let srv = await startServer(home, fakeHome);
  out.coldStart = { startToBootstrap: srv.startToBootstrap, startToReady: srv.startToReady, phases: srv.phases };
  await srv.close();
  // 있을 때(보통 켤 때)
  const warm = [];
  for (let i = 0; i < runs; i++) {
    srv = await startServer(home, fakeHome);
    warm.push({ startToBootstrap: srv.startToBootstrap, startToReady: srv.startToReady, bootstrapMs: srv.bootstrapMs, bootstrapBytes: srv.bootstrapBytes, phases: srv.phases, rss: srv.rssReady, count: srv.sessionsInBootstrap });
    if (i < runs - 1) await srv.close();
  }
  out.start = {
    startToBootstrap: median(warm.map((x) => x.startToBootstrap)), startToReady: median(warm.map((x) => x.startToReady)), bootstrapMs: median(warm.map((x) => x.bootstrapMs)),
    bootstrapBytes: warm[0].bootstrapBytes, moduleMs: median(warm.map((x) => x.phases.import - x.phases.start)), appMs: median(warm.map((x) => x.phases.listen - x.phases.import)),
    rssReady: median(warm.map((x) => x.rss)), sessionsListed: warm[0].count,
  };
  // 세션 본문 받기(서버만): 화면이 처음 여는 세션, 가장 큰 세션(처음 = 파일에서 읽기, 다시 = 메모리)
  const recent = await srv.get(`/api/sessions/${info.recent.id}`);
  const big1 = await srv.get(`/api/sessions/${info.biggest.id}`);
  const big2 = await srv.get(`/api/sessions/${info.biggest.id}`);
  out.sessionGet = { recentMs: recent.ms, recentBytes: recent.bytes, bigColdMs: big1.ms, bigWarmMs: big2.ms, bigBytes: big1.bytes };
  // 서버 캐시를 비우려고 다시 켠다(브라우저 측정이 가장 큰 세션을 처음 읽는 비용까지 보게)
  await srv.close();
  srv = await startServer(home, fakeHome);

  const exe = browser ? findChrome() : null;
  if (!browser) out.browser = { skipped: '--no-browser' };
  else if (!exe) out.browser = { skipped: 'Chrome·Edge 를 못 찾음(BENCH_CHROME 으로 경로를 줄 수 있어)' };
  else {
    const profile = fs.mkdtempSync(path.join(base, 'chrome-'));
    const ch = await openChrome(exe, profile);
    const { cdp } = ch;
    try {
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      await cdp.send('Performance.enable');
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE });
      const url = `${srv.base}/`;
      const first = await pageLoad(cdp, url);
      const again = [];
      for (let i = 0; i < runs; i++) again.push(await pageLoad(cdp, url));
      const pick = (a, k) => median(a.map((x) => (k === 'list' || k === 'chat' ? x.marks[k] : x[k])));
      out.browser = {
        exe: path.basename(exe),
        first: { list: first.marks.list, chat: first.marks.chat, dcl: first.dcl, bootStart: first.bootStart, bootEnd: first.bootEnd, files: first.files, fileBytes: first.fileBytes, fileTransfer: first.fileTransfer },
        again: { list: pick(again, 'list'), chat: pick(again, 'chat'), dcl: pick(again, 'dcl'), bootStart: pick(again, 'bootStart'), bootEnd: pick(again, 'bootEnd'), files: again[0].files, fileBytes: again[0].fileBytes, fileTransfer: pick(again, 'fileTransfer') },
      };
      // (다) 세션 전환
      const sw1 = await cdp.eval(SWITCH(info.biggest.title, info.biggest.lastId));
      const sw2 = info.second ? await cdp.eval(SWITCH(info.second.title, info.second.lastId)) : null;
      const sw3 = await cdp.eval(SWITCH(info.biggest.title, info.biggest.lastId));
      const heapBig = (await cdp.metrics()).JSHeapUsedSize;
      out.switch = { bigFirst: sw1, second: sw2, bigAgain: sw3, secondMessages: info.second?.messages ?? null };
      // (라) 스트리밍: 지금 열린 가장 큰 세션, 그다음 작은 세션(가장 최근 세션)
      out.streamBig = await stream(srv, cdp, info.biggest.id);
      await cdp.eval(SWITCH(info.recent.title, info.recent.lastId)).catch(() => null);
      out.streamSmall = await stream(srv, cdp, info.recent.id);
      out.streamSmall.messages = info.recent.messages;
      out.browserHeap = { big: heapBig, end: (await cdp.metrics()).JSHeapUsedSize };
    } finally {
      await ch.close();
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
  if (!out.streamBig) { out.streamBig = await stream(srv, null, info.biggest.id); out.streamSmall = await stream(srv, null, info.recent.id); }
  out.rss = { ready: out.start.rssReady, end: (await srv.ask('usage')).rss };
  await srv.close();
  out.busyDuring = busyPct(cAll, cpuTimes());
  return out;
}

// ── 표 ──
const ROWS = [
  ['데이터', '세션 수', (r) => r.n],
  ['데이터', '메시지 수', (r) => r.data.messages],
  ['데이터', '세션 파일 합계 MB', (r) => mb(r.data.bytes)],
  ['데이터', '가장 큰 세션: 메시지 수 / MB', (r) => `${r.data.biggest.messages} / ${mb(r.data.biggest.bytes)}`],
  ['(가) 서버', '시작→첫 bootstrap 응답 ms (index.json 있음, 중앙값)', (r) => ms(r.start.startToBootstrap)],
  ['(가) 서버', '〃 index.json 없음(첫 실행·목록 파일 잃음)', (r) => ms(r.coldStart.startToBootstrap)],
  ['(가) 서버', '　그중 서버 모듈 읽기 ms', (r) => ms(r.start.moduleMs)],
  ['(가) 서버', '　그중 데이터 읽기·포트 열기 ms', (r) => ms(r.start.appMs)],
  ['(가) 서버', '　bootstrap 응답 ms / KB', (r) => `${ms(r.start.bootstrapMs)} / ${kb(r.start.bootstrapBytes)}`],
  ['(가) 서버', '처음 여는 세션 GET ms / KB', (r) => `${ms(r.sessionGet.recentMs)} / ${kb(r.sessionGet.recentBytes)}`],
  ['(가) 서버', '가장 큰 세션 GET ms (파일에서 / 메모리에서) / MB', (r) => `${ms(r.sessionGet.bigColdMs)} / ${ms(r.sessionGet.bigWarmMs)} / ${mb(r.sessionGet.bigBytes)}`],
  ['(나) 브라우저', '빈 캐시: 목록 그려짐 ms / 첫 세션 그려짐 ms', (r) => (r.browser?.first ? `${ms(r.browser.first.list)} / ${ms(r.browser.first.chat)}` : r.browser?.skipped || '—')],
  ['(나) 브라우저', '빈 캐시: bootstrap 요청 시작 ms (모듈을 다 받은 때)', (r) => ms(r.browser?.first?.bootStart)],
  ['(나) 브라우저', '다시 열기(캐시 있음): 목록 / 첫 세션 ms (중앙값)', (r) => (r.browser?.again ? `${ms(r.browser.again.list)} / ${ms(r.browser.again.chat)}` : '—')],
  ['(나) 브라우저', '다시 열기: bootstrap 요청 시작 ms', (r) => ms(r.browser?.again?.bootStart)],
  ['(나) 브라우저', '정적 파일 수 / 크기 KB', (r) => (r.browser?.first ? `${r.browser.first.files} / ${kb(r.browser.first.fileBytes)}` : '—')],
  ['(나) 브라우저', '받은 바이트 KB (빈 캐시 / 다시 열기)', (r) => (r.browser?.first ? `${kb(r.browser.first.fileTransfer)} / ${kb(r.browser.again.fileTransfer)}` : '—')],
  ['(다) 전환', '가장 큰 세션 처음 열기 ms (DOM / 그리기)', (r) => (r.switch ? `${ms(r.switch.bigFirst.dom)} / ${ms(r.switch.bigFirst.paint)}` : '—')],
  ['(다) 전환', '둘째로 큰 세션 열기 ms (그리기)', (r) => (r.switch?.second ? `${ms(r.switch.second.paint)} (메시지 ${r.switch.secondMessages})` : '—')],
  ['(다) 전환', '가장 큰 세션으로 돌아오기 ms (그리기)', (r) => (r.switch ? ms(r.switch.bigAgain.paint) : '—')],
  ['(라) 스트리밍', '큰 세션: 델타 수 / 걸린 초', (r) => `${r.streamBig.deltas} / ${(r.streamBig.wallMs / 1000).toFixed(1)}`],
  ['(라) 스트리밍', '큰 세션: 서버 CPU ms (평균 %)', (r) => `${ms(r.streamBig.serverCpuMs)} (${r.streamBig.serverCpuPct.toFixed(1)}%)`],
  ['(라) 스트리밍', '큰 세션: 브라우저 메인 스레드 ms (%) / 델타당 ms', (r) => (r.streamBig.browserTaskMs == null ? '—' : `${ms(r.streamBig.browserTaskMs)} (${r.streamBig.browserTaskPct.toFixed(1)}%) / ${r.streamBig.browserPerDeltaMs.toFixed(1)}`)],
  ['(라) 스트리밍', '작은 세션: 서버 CPU ms (평균 %)', (r) => `${ms(r.streamSmall.serverCpuMs)} (${r.streamSmall.serverCpuPct.toFixed(1)}%)`],
  ['(라) 스트리밍', '작은 세션: 브라우저 메인 스레드 ms (%) / 델타당 ms', (r) => (r.streamSmall.browserTaskMs == null ? '—' : `${ms(r.streamSmall.browserTaskMs)} (${r.streamSmall.browserTaskPct.toFixed(1)}%) / ${r.streamSmall.browserPerDeltaMs.toFixed(1)}`)],
  ['(마) 메모리', '서버 RSS MB (켠 직후 / 측정 끝)', (r) => `${mb(r.rss.ready)} / ${mb(r.rss.end)}`],
  ['(마) 메모리', '브라우저 JS 힙 MB (큰 세션 연 뒤 / 끝)', (r) => (r.browserHeap ? `${mb(r.browserHeap.big)} / ${mb(r.browserHeap.end)}` : '—')],
  ['환경', 'PC 전체 CPU % (측정 직전 2초 / 측정 동안, 다른 프로그램 포함)', (r) => (r.loadBefore == null ? '—' : `${r.loadBefore.toFixed(1)} / ${r.busyDuring.toFixed(1)}`)],
];

function table(results) {
  const head = `| 항목 | ${results.sizes.map((r) => `세션 ${r.n}`).join(' | ')} |`;
  const sep = `| --- | ${results.sizes.map(() => '---').join(' | ')} |`;
  return [head, sep, ...ROWS.map(([g, name, f]) => `| ${g} · ${name} | ${results.sizes.map((r) => { try { return f(r); } catch { return '—'; } }).join(' | ')} |`)].join('\n');
}

// 전후 두 결과를 한 표로: 칸마다 "전 → 후"
function compare(a, b) {
  const sizes = a.sizes.map((r) => r.n).filter((n) => b.sizes.some((x) => x.n === n));
  const at = (res, n) => res.sizes.find((x) => x.n === n);
  const cell = (f, n) => { let x = '—', y = '—'; try { x = f(at(a, n)); } catch { /* 없음 */ } try { y = f(at(b, n)); } catch { /* 없음 */ } return x === y ? String(x) : `${x} → ${y}`; };
  return [`| 항목 | ${sizes.map((n) => `세션 ${n}`).join(' | ')} |`, `| --- | ${sizes.map(() => '---').join(' | ')} |`,
    ...ROWS.slice(1).map(([g, name, f]) => `| ${g} · ${name} | ${sizes.map((n) => cell(f, n)).join(' | ')} |`)].join('\n');
}

// 같은 코드로 여러 번 잰 결과를 하나로: 숫자는 칸마다 따로 가장 작은 값, 나머지는 첫 결과의 값
function best(list) {
  if (list.length === 1) return list[0];
  const merge = (xs) => {
    const v = xs.filter((x) => x !== undefined && x !== null);
    if (!v.length) return undefined;
    if (v.every((x) => typeof x === 'number')) return Math.min(...v);
    if (v.every((x) => typeof x === 'object' && !Array.isArray(x))) return Object.fromEntries([...new Set(v.flatMap(Object.keys))].map((k) => [k, merge(v.map((x) => x[k]))]));
    return v[0];
  };
  const ns = [...new Set(list.flatMap((r) => r.sizes.map((x) => x.n)))];
  return { label: list.map((r) => r.label).join(' + '), at: list.map((r) => r.at).join(', '), sizes: ns.map((n) => merge(list.map((r) => r.sizes.find((x) => x.n === n)))) };
}

function machine() {
  return { node: process.version, platform: `${process.platform} ${os.release()}`, arch: process.arch, cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model?.trim() || '', memGB: Math.round(os.totalmem() / 1073741824) };
}

async function main() {
  if (flag('compare')) {
    // 한쪽에 결과 파일을 쉼표로 여럿 주면 숫자마다 가장 작은 값을 쓴다(같은 PC 의 다른 프로그램이 끼어 느려진 회차를 덜 탄다. 양쪽에 똑같이)
    const [fa, fb] = argv.slice(argv.indexOf('--compare') + 1);
    const load = (list) => best(list.split(',').map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))));
    const a = load(fa), b = load(fb);
    console.log(`전: ${a.label || fa} (${a.at})\n후: ${b.label || fb} (${b.at})\n`);
    console.log(compare(a, b));
    return;
  }
  const sizes = String(opt('sizes', '10,100,500')).split(',').map(Number).filter((x) => x > 0);
  const runs = Math.max(1, Number(opt('runs', 3)));
  // 500 세션이면 측정 폴더에 약 0.5GB 를 쓴다. 시스템 드라이브가 좁으면 --dir 로 다른 드라이브를 준다
  const dir = path.resolve(opt('dir', os.tmpdir()));
  fs.mkdirSync(dir, { recursive: true });
  const root = fs.mkdtempSync(path.join(dir, 'office-crew-speed-'));
  const results = { at: new Date().toISOString(), label: opt('label', ''), machine: machine(), runs, sizes: [] };
  const out = opt('out', '');
  console.log(`측정 폴더: ${root}\n`);
  try {
    for (const n of sizes) {
      const r = await measureSize(n, { root, runs, browser: !flag('no-browser') });
      results.sizes.push(r);
      if (out) fs.writeFileSync(out, JSON.stringify(results, null, 2)); // 규모마다 써 둔다(중간에 멈춰도 앞 결과는 남게)
      if (!flag('keep')) fs.rmSync(path.join(root, `n${n}`), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); // 다음 규모 전에 지운다(디스크를 덜 쓰게)
    }
  } finally {
    if (!flag('keep')) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  if (out) fs.writeFileSync(out, JSON.stringify(results, null, 2));
  const m = results.machine;
  console.log(`\n${results.at} · Node ${m.node} · ${m.platform} · 논리 코어 ${m.cpus}개 · 메모리 ${m.memGB}GB\n`);
  console.log(table(results));
  if (out) console.log(`\n결과 JSON: ${out}`);
}

// 다른 스크립트가 서버·브라우저 도우미만 가져다 쓸 수 있게, 직접 돌릴 때만 main
export { startServer, openChrome, findChrome, pageLoad, PROBE, SWITCH, stream, waitFor };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
