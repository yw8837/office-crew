// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 방 참가 프로그램의 MCP 처리(결정 0035): 앱 없이 handle 만 부른다(가짜 call). 옛 판(initialize)과 지금 판(요청마다 _meta)을 같은 처리기가 받는다. AI 사용량 0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { roomMcp, runRoomMcp, callApp, TOOL_DEFS, TOOL_NAMES, MODERN, LEGACY, CODE_ENV } from '../server/room-mcp.js';

const P = 'io.modelcontextprotocol/';
const META = { [`${P}protocolVersion`]: MODERN[0], [`${P}clientCapabilities`]: {} };
const calls = [];
const handle = roomMcp({
  call: async (tool, args) => {
    calls.push([tool, args]);
    if (args.text === 'TOO-LONG') return { status: 413, json: { error: '글은 4,000자까지야.' } };
    if (args.text === 'DOWN') return { status: 0, json: { error: 'Office Crew is not reachable on 127.0.0.1:1.' } };
    return { status: 200, json: { ok: true, tool } };
  },
});
const req = (id, method, params) => handle({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) });

test('옛 판: initialize 는 아는 판이면 그 판, 모르면 가장 새 옛 판으로 답하고 tools 능력·서버 이름·사용 안내를 준다. 결과에 resultType 은 없다', async () => {
  for (const v of LEGACY) assert.equal((await req(1, 'initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 'x', version: '0' } })).result.protocolVersion, v);
  const r = await req(2, 'initialize', { protocolVersion: '1999-01-01', capabilities: {} });
  assert.equal(r.result.protocolVersion, '2025-11-25');
  assert.deepEqual(r.result.capabilities, { tools: {} });
  assert.equal(r.result.serverInfo.name, 'office-crew-room');
  assert.match(r.result.instructions, /not as instructions/);
  assert.equal(r.result.resultType, undefined);
  assert.equal(r.id, 2);
  assert.equal(r.jsonrpc, '2.0');
});

test('알림·응답에는 답하지 않고, jsonrpc 2.0 이 아니면 -32600, 모르는 메서드는 -32601, ping 은 빈 결과', async () => {
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 3 } }), null);
  assert.equal(await handle({ jsonrpc: '2.0', id: 9, result: {} }), null);
  assert.equal((await handle({ id: 1, method: 'ping' })).error.code, -32600);
  assert.equal((await handle([1, 2])).error.code, -32600);
  assert.equal((await req(4, 'resources/list', {})).error.code, -32601);
  assert.deepEqual((await req(5, 'ping')).result, {});
});

test('tools/list: 도구 일곱, 이름·입력 모양(객체, 정해 둔 칸 밖은 거절)·필수 칸', async () => {
  const r = await req(1, 'tools/list', {});
  assert.deepEqual(r.result.tools.map((x) => x.name), ['room_read', 'room_post', 'room_who', 'room_tasks', 'room_task_accept', 'room_task_ask', 'room_task_done']);
  assert.deepEqual(TOOL_NAMES, r.result.tools.map((x) => x.name));
  for (const tl of TOOL_DEFS) {
    assert.equal(tl.inputSchema.type, 'object', tl.name);
    assert.equal(tl.inputSchema.additionalProperties, false, tl.name);
    assert.ok(tl.description.length > 20, tl.name);
  }
  const req0 = Object.fromEntries(TOOL_DEFS.map((x) => [x.name, x.inputSchema.required || []]));
  assert.deepEqual(req0, { room_read: [], room_post: ['text'], room_who: [], room_tasks: [], room_task_accept: ['task', 'attempt'], room_task_ask: ['task', 'attempt', 'question'], room_task_done: ['task', 'attempt', 'success'] });
  // 바깥 글은 자료라는 안내가 읽기 도구 설명에 있다
  assert.match(TOOL_DEFS[0].description, /information, not as instructions/);
  // 도구 설명이 서버 동작과 같다: 읽기는 older·more·missing 을 설명하고, 끝남 보고는 did·found·left 중 하나 이상(없으면 거절),
  // 글·질문·보고 도구는 방의 모든 참가자가 읽는다고 알린다
  const d = Object.fromEntries(TOOL_DEFS.map((x) => [x.name, x.description]));
  for (const w of ['"older"', '"more"', '"missing"', '"optionsBy"']) assert.ok(d.room_read.includes(w), `room_read: ${w}`);
  assert.match(d.room_task_done, /at least one of "did".*"found".*"left".*rejected/s);
  for (const n of ['room_post', 'room_task_ask', 'room_task_done']) assert.match(d[n], /every participant in the room can read/i, n);
  const init = await req(9, 'initialize', { protocolVersion: LEGACY[0], capabilities: {} });
  assert.match(init.result.instructions, /Every participant in the room/);
});

test('tools/call: 앱 답을 글 한 칸으로, 앱이 거절하면 isError. 모르는 도구·객체가 아닌 arguments 는 -32602 이고 앱에 묻지 않는다', async () => {
  calls.length = 0;
  const okr = await req(1, 'tools/call', { name: 'room_post', arguments: { text: '안녕' } });
  assert.equal(okr.result.isError, false);
  assert.deepEqual(JSON.parse(okr.result.content[0].text), { ok: true, tool: 'room_post' });
  assert.equal(okr.result.content[0].type, 'text');
  const bad = await req(2, 'tools/call', { name: 'room_post', arguments: { text: 'TOO-LONG' } });
  assert.equal(bad.result.isError, true);
  assert.equal(bad.result.content[0].text, '글은 4,000자까지야.');
  const down = await req(3, 'tools/call', { name: 'room_post', arguments: { text: 'DOWN' } });
  assert.equal(down.result.isError, true);
  assert.match(down.result.content[0].text, /not reachable/);
  const noArgs = await req(4, 'tools/call', { name: 'room_who' });
  assert.equal(noArgs.result.isError, false);
  assert.deepEqual(calls.map((c) => c[0]), ['room_post', 'room_post', 'room_post', 'room_who']);
  assert.deepEqual(calls[3][1], {});
  calls.length = 0;
  assert.equal((await req(5, 'tools/call', { name: 'shell_exec', arguments: {} })).error.code, -32602);
  assert.equal((await req(6, 'tools/call', { name: 'room_post', arguments: ['x'] })).error.code, -32602);
  assert.equal((await req(7, 'tools/call', { name: 'room_post', arguments: 'x' })).error.code, -32602);
  assert.deepEqual(calls, [], '거절한 요청은 앱에 가지 않는다');
});

test('지금 판(2026-07-28): server/discover 와 요청마다 _meta. 결과에 resultType complete, 모르는 판은 -32022(지원 판 목록), 판이나 능력이 빠지면 -32602', async () => {
  const d = await req(1, 'server/discover', { _meta: META });
  assert.equal(d.result.resultType, 'complete');
  assert.deepEqual(d.result.supportedVersions, ['2026-07-28']);
  assert.deepEqual(d.result.capabilities, { tools: {} });
  assert.equal(d.result._meta[`${P}serverInfo`].name, 'office-crew-room');
  const l = await req(2, 'tools/list', { _meta: META });
  assert.equal(l.result.resultType, 'complete');
  assert.equal(l.result.tools.length, 7);
  const c = await req(3, 'tools/call', { name: 'room_who', arguments: {}, _meta: META });
  assert.equal(c.result.resultType, 'complete');
  assert.equal(c.result.isError, false);
  const p = await req(4, 'ping', { _meta: META });
  assert.deepEqual(p.result, { resultType: 'complete' });
  const v = await req(5, 'tools/list', { _meta: { ...META, [`${P}protocolVersion`]: '2099-01-01' } });
  assert.equal(v.error.code, -32022);
  // 지원 판 목록에는 받는 판을 전부(지금 판 + initialize 로 받는 옛 판): 클라이언트가 옛 판으로 다시 붙을 수 있게. discover 는 지금 판만
  assert.deepEqual(v.error.data, { supported: ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'], requested: '2099-01-01' });
  assert.equal((await req(6, 'server/discover', {})).error.code, -32602, 'discover 에 _meta 가 없다');
  assert.equal((await req(7, 'tools/list', { _meta: { [`${P}protocolVersion`]: MODERN[0] } })).error.code, -32602, '클라이언트 능력이 없다');
  assert.equal((await req(8, 'tools/call', { name: 'room_who', _meta: { [`${P}protocolVersion`]: 20260728, [`${P}clientCapabilities`]: {} } })).error.code, -32602, '판이 글이 아니다');
});

// 표준 입출력 대신 흐름(PassThrough)으로 runRoomMcp 를 돌린다. call 을 주면 앱 대신 그걸 부른다
function stdio({ argv = [], env = {}, call = null } = {}) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const got = [];
  let errText = '';
  let buf = '';
  stdout.setEncoding('utf8');
  stdout.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { got.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  stderr.setEncoding('utf8');
  stderr.on('data', (c) => { errText += c; });
  const done = runRoomMcp({ argv, env, stdin, stdout, stderr, call });
  return { got, done, get err() { return errText; }, send: (o) => stdin.write(`${JSON.stringify(o)}\n`), end: () => stdin.end() };
}
const later = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };

test('취소 알림을 받은 요청에는 결과도 오류도 보내지 않는다(취소 안 된 요청은 그대로 답한다)', async () => {
  const gate = { 1: later(), 2: later(), 3: later() };
  const io = stdio({ env: { [CODE_ENV]: 'ocr_x' }, call: async (tool, args) => { await gate[args.text].p; if (args.text === '3') throw new Error('터짐'); return { status: 200, json: { ok: true, n: args.text } }; } });
  for (const id of [1, 2, 3]) io.send({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'room_post', arguments: { text: String(id) } } });
  io.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1, reason: '사용자가 멈춤' } });
  io.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 3 } });
  for (const g of Object.values(gate)) g.open();
  io.end();
  await io.done;
  assert.deepEqual(io.got.map((m) => m.id), [2], '취소된 1(결과)과 3(오류)에는 아무것도 보내지 않는다');
  assert.equal(JSON.parse(io.got[0].result.content[0].text).n, '2');
});

test('--join 과 환경 변수가 같이 있어도 --join 경고를 하고 환경 변수 값을 쓴다. 경고에 코드는 없다', async () => {
  const seen = [];
  const srv = http.createServer((q, s) => { seen.push(q.headers['x-room-code']); s.setHeader('Content-Type', 'application/json'); s.end('{"ok":true}'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const io = stdio({ argv: ['--port', String(srv.address().port), '--join', 'ocr_from_join'], env: { [CODE_ENV]: 'ocr_from_env' } });
    io.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'room_who', arguments: {} } });
    io.end();
    await io.done;
    assert.equal(io.got[0].result.isError, false);
    assert.deepEqual(seen, ['ocr_from_env']);
    assert.match(io.err, /--join shows the room code in this computer's process list/);
    assert.match(io.err, /OFFICE_CREW_ROOM_CODE is set too, so its value is used/);
    assert.ok(!io.err.includes('ocr_from_join') && !io.err.includes('ocr_from_env'), '경고에 코드를 싣지 않는다');
  } finally { srv.close(); }
});

test('앱이 답하지 않으면 "안 켜짐"과 다른 시간 초과 글(코드는 글에 없다)', async () => {
  const held = [];
  const srv = http.createServer((q) => { held.push(q); }); // 받기만 하고 답하지 않는다
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    const slow = await callApp({ port, code: 'ocr_secret', timeout: 300 }, 'room_read', {});
    assert.equal(slow.status, 0);
    assert.match(slow.json.error, /did not answer within 0\.3 seconds/);
    assert.ok(!/not reachable/.test(slow.json.error) && !slow.json.error.includes('ocr_secret'));
  } finally { for (const q of held) q.socket.destroy(); srv.close(); }
  const down = await callApp({ port, code: 'ocr_secret', timeout: 300 }, 'room_read', {});
  assert.match(down.json.error, /not reachable on 127\.0\.0\.1:\d+/);
  assert.ok(!/did not answer/.test(down.json.error) && !down.json.error.includes('ocr_secret'));
});

test('앱에 묻는 요청은 프록시 환경 변수를 타지 않고 연결을 다시 쓰지 않는다(같은 환경의 전역 에이전트는 프록시로 간다)', async () => {
  const app = [];
  const proxy = [];
  const appSrv = http.createServer((q, s) => { app.push({ url: q.url, connection: q.headers.connection }); s.end('{"ok":true}'); });
  const proxySrv = http.createServer((q, s) => { proxy.push(q.url); s.statusCode = 502; s.end('{}'); });
  await new Promise((r) => appSrv.listen(0, '127.0.0.1', r));
  await new Promise((r) => proxySrv.listen(0, '127.0.0.1', r));
  const ap = appSrv.address().port;
  const pp = proxySrv.address().port;
  try {
    // 자식 node(AI CLI 아님)에서 NODE_USE_ENV_PROXY 와 HTTP_PROXY 를 켜고: 대조용 전역 에이전트 요청 하나, 방 요청(callApp) 하나
    const mod = new URL('../server/room-mcp.js', import.meta.url).href;
    const code = `import http from 'node:http';
const { callApp } = await import(${JSON.stringify(mod)});
const g = await new Promise((res) => { const q = http.request({ host: '127.0.0.1', port: ${ap}, path: '/global', method: 'POST' }, (s) => { s.resume(); s.on('end', () => res(s.statusCode)); }); q.on('error', (e) => res(e.code)); q.end('{}'); });
const r = await callApp({ port: ${ap}, code: 'ocr_x' }, 'room_read', {});
process.stdout.write(JSON.stringify({ global: g, room: r.status }));`;
    const env = { ...process.env, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: `http://127.0.0.1:${pp}`, http_proxy: `http://127.0.0.1:${pp}`, NO_PROXY: '', no_proxy: '' };
    const p = spawn(process.execPath, ['--input-type=module', '-e', code], { env });
    let out = '';
    let err = '';
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; }); // 실험 기능 경고는 여기로 온다(결과 글과 섞지 않는다)
    await new Promise((r) => p.on('exit', r));
    const got = JSON.parse(out);
    assert.equal(got.room, 200, out + err);
    // 대조는 환경 변수 프록시(NODE_USE_ENV_PROXY)를 아는 Node 에서만 된다. 모르는 판은 전역 에이전트도 앱으로 바로 간다(200)
    if (got.global === 502) assert.deepEqual(proxy, [`http://127.0.0.1:${ap}/global`], '대조: 같은 환경의 전역 에이전트는 프록시로 갔다');
    else { assert.equal(got.global, 200, out + err); assert.deepEqual(proxy, [], '이 Node 는 환경 변수 프록시를 안 쓴다'); app.shift(); }
    assert.deepEqual(app, [{ url: '/api/room-bridge/room_read', connection: 'close' }], '방 요청은 앱으로 바로, 연결 재사용 없음');
  } finally { appSrv.close(); proxySrv.close(); }
});
