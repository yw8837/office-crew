// 방 참가 프로그램의 MCP 처리(결정 0035): 앱 없이 handle 만 부른다(가짜 call). 옛 판(initialize)과 지금 판(요청마다 _meta)을 같은 처리기가 받는다. AI 사용량 0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roomMcp, TOOL_DEFS, TOOL_NAMES, MODERN, LEGACY } from '../server/room-mcp.js';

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
  assert.deepEqual(v.error.data, { supported: ['2026-07-28'], requested: '2099-01-01' });
  assert.equal((await req(6, 'server/discover', {})).error.code, -32602, 'discover 에 _meta 가 없다');
  assert.equal((await req(7, 'tools/list', { _meta: { [`${P}protocolVersion`]: MODERN[0] } })).error.code, -32602, '클라이언트 능력이 없다');
  assert.equal((await req(8, 'tools/call', { name: 'room_who', _meta: { [`${P}protocolVersion`]: 20260728, [`${P}clientCapabilities`]: {} } })).error.code, -32602, '판이 글이 아니다');
});
