// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 앱이 열 포트 고르기(결정 0055): 윈도우가 기본 포트를 막아 두면 다른 번호로 켜고, 그래도 한 데이터 폴더에 서버가 둘 뜨지 않는다. AI 사용량 0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { HOST, ROOT } from '../server/config.js';
import { SPARE_PORTS, choosePort, holdHome, listenOn, probe, rememberPort, sameToken, tryPort } from '../server/port.js';
import { tempDir, waitFor } from './helpers.js';

const PORT = 4317;
const onlyWin = { skip: process.platform === 'win32' ? false : '데이터 폴더 잠금과 포트 옮기기는 윈도우에서만 한다' };
const home1 = (token = 'tok-1') => { const h = tempDir('office-crew-port-'); if (token) fs.writeFileSync(path.join(h, '.token'), token); return h; };
// 포트마다 여는 결과와 거기 있는 것을 정해 준다(적지 않은 포트는 열리고, 거기엔 아무도 없다). free: 이 데이터 폴더를 잡을 수 있나
const world = (codes = {}, there = {}, free = true) => {
  const w = { tried: [], asked: [], win: true, waitMs: 0, hold: async () => (typeof free === 'function' ? free() : free) };
  w.open = async (p) => { w.tried.push(p); return codes[p] || ''; };
  w.ask = async (p) => { w.asked.push(p); return there[p] || 'none'; };
  return w;
};
const listen = async (s) => { s.listen(0, HOST); await once(s, 'listening'); return s.address().port; };
const page = (token) => http.createServer((q, r) => r.end(`<meta name="office-token" content="${token}">`));

test('기본 포트가 열리거나 다른 프로그램이 쓰는 중이면 그대로 두고, 막혀 있으면 정해 둔 번호로 옮긴다', async () => {
  const home = home1();
  assert.deepEqual(await choosePort({ home, port: PORT, ...world() }), { port: PORT });
  assert.deepEqual(await choosePort({ home, port: PORT, ...world({ [PORT]: 'EADDRINUSE' }) }), { port: PORT });
  assert.deepEqual(await choosePort({ home, port: PORT, ...world({ [PORT]: 'EACCES' }) }), { port: SPARE_PORTS[0], moved: true });
  const all = Object.fromEntries([PORT, ...SPARE_PORTS].map((p) => [p, 'EACCES']));
  assert.deepEqual(await choosePort({ home, port: PORT, ...world({ ...all, [SPARE_PORTS[0]]: 'EADDRINUSE', [SPARE_PORTS[2]]: '' }) }), { port: SPARE_PORTS[2], moved: true }, '남이 쓰는 번호와 막힌 번호는 건너뛴다');
  assert.deepEqual(await choosePort({ home, port: PORT, ...world(all) }), { port: 0, moved: true }, '다 막혔으면 빈 번호를 받는다');
});

test('사용자가 고른 포트는 막혀 있어도, 기본 포트와 같은 번호여도 옮기지 않는다', async () => {
  for (const port of [5000, PORT]) assert.deepEqual(await choosePort({ home: home1(), port, chosen: true, ...world({ [port]: 'EACCES' }) }), { port });
});

test('이 데이터 폴더로 이미 켜져 있으면 또 켜지 않는다: 어느 포트든, 막 켜지는 중이든, 답이 없든', async () => {
  const home = home1(), b = SPARE_PORTS[1];
  rememberPort(home, b, true);
  const up = world({}, { [b]: 'tok-1' }, false);
  assert.deepEqual(await choosePort({ home, port: PORT, ...up }), { port: b, running: true }, '적어 둔 포트');
  assert.deepEqual(await choosePort({ home, port: 5000, chosen: true, ...up }), { port: b, running: true }, '--port 로 켜도');
  assert.deepEqual(up.tried, []);
  assert.deepEqual(await choosePort({ home: home1(), port: PORT, ...world({}, { [PORT]: 'tok-1' }, false) }), { port: PORT, running: true }, '기록이 없으면 켜려던 포트');
  assert.deepEqual(await choosePort({ home: home1(), port: PORT, ...world({}, { [b]: 'tok-1' }, false) }), { port: b, running: true }, '기록을 못 썼으면 옮길 때 쓰는 번호');
  // 켜지는 중이라 아직 답이 없으면 기다렸다가 그 창을 연다. 그 사이에 꺼지면 이쪽이 켠다
  const late = world({}, {}, false);
  let n = 0;
  late.ask = async (p) => (p === b && ++n > 2 ? 'tok-1' : 'none');
  assert.deepEqual(await choosePort({ home, port: PORT, ...late, waitMs: 20000 }), { port: b, running: true });
  let k = 0;
  assert.deepEqual(await choosePort({ home, port: PORT, ...world({}, {}, () => ++k > 2), waitMs: 20000 }), { port: PORT });
  // 답이 늦거나, 거기 다른 프로그램이나 다른 데이터 폴더의 오피스 크루가 있으면 붙지도 켜지도 않는다
  for (const other of ['none', 'other', 'tok-2']) {
    const w = world({ [PORT]: 'EACCES' }, { [b]: other, [PORT]: other }, false);
    assert.deepEqual(await choosePort({ home, port: PORT, ...w }), { port: PORT, stuck: true }, other);
    assert.deepEqual(w.tried, []);
  }
});

test('꺼진 뒤 남은 기록이나 망가진 기록은 켜는 데 영향이 없다', async () => {
  const home = home1();
  for (const bad of [String(SPARE_PORTS[1]), '', 'abc', '-1', '70000', '1.5']) {
    fs.writeFileSync(path.join(home, '.port'), bad);
    const w = world();
    assert.deepEqual(await choosePort({ home, port: PORT, ...w }), { port: PORT }, `기록 "${bad}"`);
    assert.deepEqual([w.tried, w.asked], [[PORT], []]);
  }
});

test('맥·리눅스는 예전 그대로다: 잠그거나 옮기지 않고, 포트를 적지도 않는다', async () => {
  const home = home1(), no = async () => assert.fail('부르면 안 돼');
  assert.deepEqual(await choosePort({ home, port: PORT, win: false, hold: no, open: no, ask: no }), { port: PORT });
  rememberPort(home, PORT, false);
  assert.deepEqual(fs.readdirSync(home), ['.token']);
});

test('포트를 열어 보고, 거기 있는 앱의 토큰을 읽어 이 데이터 폴더의 것인지 본다', async () => {
  const home = home1('tok-1'), s = page('tok-1');
  const p = await listen(s);
  try {
    assert.equal(await tryPort(p), 'EADDRINUSE');
    assert.equal(await probe(p), 'tok-1');
    assert.equal(sameToken('tok-1', home), true);
    for (const bad of ['tok-2', 'tok-11', '', 'other', 'none']) assert.equal(sameToken(bad, home), false);
    assert.equal(sameToken('', home1('')), false);
  } finally { s.close(); s.closeAllConnections(); }
  await once(s, 'close');
  assert.equal(await probe(p), 'none');
  assert.equal(await tryPort(p), '');
  assert.equal(await tryPort(p), '', '열어 본 포트는 바로 놓는다');
});

test('다른 프로그램이 있는 포트를 물어볼 때: 주소 넘기기를 따라가지 않고, 끝없는 답은 앞부분만 읽고, 답이 없으면 그만둔다', async () => {
  let visits = 0, sent = 0;
  const target = http.createServer((q, r) => { visits++; r.end('<meta name="office-token" content="tok-1">'); });
  const to = await listen(target);
  const s = http.createServer((q, r) => {
    if (mode === 'silent') return;
    if (mode === 'redirect') { r.writeHead(302, { Location: `http://${HOST}:${to}/` }); r.end(); return; }
    const chunk = 'x'.repeat(16384), more = () => { while (!r.destroyed && r.write(chunk)) sent += chunk.length; };
    r.on('drain', more);
    more();
  });
  let mode = 'redirect';
  const p = await listen(s);
  try {
    assert.equal(await probe(p), 'other');
    assert.equal(visits, 0);
    mode = 'endless';
    const t0 = Date.now();
    assert.equal(await probe(p, 20000), 'other');
    assert.ok(Date.now() - t0 < 15000, '시간이 다 되기 전에 그만 읽는다');
    assert.ok(sent < 64 * 1024 * 1024);
    mode = 'silent';
    assert.equal(await probe(p, 200), 'other');
  } finally { for (const x of [s, target]) { x.close(); x.closeAllConnections(); } }
});

// 진짜 실행기를 띄운다. 막힌 포트는 관리자 권한이 있어야 만들 수 있어서, 그 프로세스에서만 정해 둔 번호들의 듣기를 윈도우처럼 EACCES 로 실패시킨다
const launch = (home, args = [], env = {}) => {
  const block = path.join(home, '..', `${path.basename(home)}-block.mjs`);
  // 이 PC 에 진짜로 켜져 있는 앱에 말을 걸지 않게, 그 번호들에 물어보는 것도 아무도 없는 것으로 답한다
  fs.writeFileSync(block, `import http from 'node:http';
import net from 'node:net';
import { EventEmitter } from 'node:events';
const listen = net.Server.prototype.listen, get = http.get, shut = ${JSON.stringify([PORT, ...SPARE_PORTS])};
const refuse = (x, code) => { process.nextTick(() => x.emit('error', Object.assign(new Error(code), { code }))); return x; };
net.Server.prototype.listen = function (p, ...a) { return shut.includes(p) ? refuse(this, 'EACCES') : listen.call(this, p, ...a); };
http.get = (o, ...a) => (shut.includes(o.port) ? refuse(Object.assign(new EventEmitter(), { destroy() {} }), 'ECONNREFUSED') : get(o, ...a));
`);
  const c = spawn(process.execPath, ['--import', pathToFileURL(block).href, path.join(ROOT, 'bin', 'office-crew.js'), '--home', home, '--no-open', '--no-tray', ...args], { env: { ...process.env, OFFICE_CREW_FAKE_ONLY: home, OFFICE_CREW_PORT: '', PORT: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const x = { out: '', code: null, port: () => Number(x.out.match(/실행 중 → http:\/\/127\.0\.0\.1:(\d+)/)?.[1] || 0) };
  for (const s of [c.stdout, c.stderr]) s.on('data', (d) => { x.out += d; });
  c.on('exit', (v) => { x.code = v ?? 'killed'; });
  x.settled = () => waitFor(() => x.code !== null || x.port(), { timeout: 60000, what: '실행기가 켜지거나 끝나기' });
  x.kill = async () => { c.kill(); await waitFor(() => x.code !== null, { timeout: 15000, what: '실행기 끝' }); };
  return x;
};

test('실행기: 기본 포트가 막혀 있으면 옮겨서 켜고 그 포트를 적는다. 동시에 켜거나 다시 켜도 서버는 하나다', onlyWin, async () => {
  const home = home1('');
  const two = [launch(home), launch(home)];
  try {
    await Promise.all(two.map((x) => x.settled()));
    const up = two.filter((x) => x.code === null), out = two.map((x) => x.out).join('\n---\n');
    assert.equal(up.length, 1, out);
    const p = up[0].port(), other = two.find((x) => x !== up[0]);
    assert.equal(other.code, 0, out);
    assert.match(other.out, new RegExp(`포트 ${p}에서 이미 켜져 있어`));
    assert.match(up[0].out, new RegExp(`포트 ${PORT}번은 이 컴퓨터가 막아 둬서 ${p}번으로 켰어`));
    assert.equal(fs.readFileSync(path.join(home, '.port'), 'utf8'), String(p));
    assert.equal(sameToken(await probe(p), home), true);
    // --port 로 켜도 켜져 있는 쪽을 연다
    const third = launch(home, ['--port', '5000']);
    two.push(third);
    await third.settled();
    assert.equal(third.code, 0, third.out);
    // 강제로 끝나도 잠금이 남지 않는다
    await up[0].kill();
    const again = launch(home);
    two.push(again);
    await again.settled();
    assert.equal(again.code, null, again.out);
    assert.ok(again.port());
  } finally { for (const x of two) if (x.code === null) await x.kill(); }
});

test('실행기: 고른 포트가 막혀 있으면(--port 나 환경 변수) 까닭을 알리고 끝난다', onlyWin, async () => {
  for (const [args, env] of [[['--port', String(PORT)], {}], [[], { OFFICE_CREW_PORT: String(PORT) }]]) {
    const x = launch(home1(''), args, env);
    try {
      await x.settled();
      assert.equal(x.code, 1, x.out);
      assert.match(x.out, /--port/);
    } finally { if (x.code === null) await x.kill(); }
  }
});

test('옮길 번호를 고른 사이에 다른 앱이 먼저 잡았으면 빈 번호로 켜고, 옮긴 게 아니면 그대로 알린다', async () => {
  const app = (code) => { const got = []; return { got, listen: async (p) => { got.push(p); if (p) throw Object.assign(new Error(code), { code }); return 50123; } }; };
  const a = app('EADDRINUSE');
  assert.equal(await listenOn(a, { port: SPARE_PORTS[0], moved: true }), 50123);
  assert.deepEqual(a.got, [SPARE_PORTS[0], 0]);
  await assert.rejects(listenOn(app('EADDRINUSE'), { port: PORT }), { code: 'EADDRINUSE' });
  await assert.rejects(listenOn(app('EACCES'), { port: SPARE_PORTS[0], moved: true }), { code: 'EACCES' });
});

test('데이터 폴더 잠금: 같은 폴더는 어떻게 적어도 한 번만 잡히고, 다른 폴더는 따로 잡힌다. 잡혀 있으면 실행기는 폴더를 건드리지 않는다', onlyWin, async () => {
  const home = home1('tok-1'), s = page('tok-1');
  const p = await listen(s);
  try {
    assert.equal(await holdHome(home), true);
    for (const same of [home, home.toUpperCase(), path.join(home, 'x', '..'), `${home}\\`]) assert.equal(await holdHome(same), false, same);
    assert.equal(await holdHome(home1()), true);
    rememberPort(home, p);
    const x = launch(home);
    await x.settled();
    assert.equal(x.code, 0, x.out);
    assert.match(x.out, new RegExp(String(p)));
    assert.deepEqual(fs.readdirSync(home).sort(), ['.port', '.token']);
  } finally { s.close(); s.closeAllConnections(); }
});
