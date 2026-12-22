// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 앱을 끌 때 CLI 프로세스 트리를 끝까지 끄고 나서 끝난다(윈도: taskkill 이 끝나길, ACP: 그 프로세스가 끝나길 기다린다).
// 기다리지 않고 앱 프로세스가 끝나면 Node 가 taskkill 과 직계 자식을 같이 끝내 그 아래 CLI(손자)가 남았다.
// 시험의 가짜 claude 는 래퍼(.cmd)를 풀어 node 로 바로 뜬다(앱의 직계 자식). 손자 경로는 5번(HOLDKID: 가짜 CLI 가 자식을 하나 더 띄운다)이 본다.
// 가짜 CLI 만 쓴다(HOLDRUN·HOLDKID·ACPSLOW: 끌 때까지 머문다). 고정 sleep 없이 waitFor 로 기다린다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestApp } from './helpers.js';
import { killTree, killsSettled, spawnCli, runQuick } from '../server/providers/util.js';

// 시험 몸통이 앱을 직접 닫는다(close 를 부른 뒤 확인). 닫기 전에 실패해도 finally 에서 닫는다: 서버가 살아 남아 파일이 끝나지 않는 일이 없게
async function withApp(fn) {
  const t = await startTestApp();
  let closing = null;
  const close = () => (closing ||= t.app.close()); // 몇 번 불러도 한 번만 닫는다
  try { await fn(t, close); } finally {
    try { await close(); } catch { /* 이미 닫힘 */ }
    try { fs.rmSync(t.root, { recursive: true, force: true }); } catch { /* 윈도우 파일 잠금 무시 */ }
  }
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const win = process.platform === 'win32';

// claude 에이전트 직접 세션에 말을 보내고, 가짜 CLI 가 그 말을 받을 때까지 기다린다
async function holding(t, text) {
  const a = (await t.api('POST', '/api/agents', { name: '머묾', role: '분석', provider: 'claude', model: 'opus' })).json;
  const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: a.id })).json;
  await t.api('POST', `/api/sessions/${s.id}/messages`, { text });
  const line = await t.waitFor(() => t.fakeLog().find((l) => l.cli === 'claude' && typeof l.text === 'string' && l.text.includes(text.split(' ')[0])), 20000, '가짜 CLI 가 말을 받음');
  return { s, line };
}

test('1. 앱을 끄면(close) 돌던 CLI 를 끄는 일이 끝난 뒤에 돌아온다: 윈도는 돌아온 때 이미 CLI 프로세스가 없다', async () => {
  await withApp(async (t, close) => {
    const { line } = await holding(t, 'HOLDRUN 해 줘');
    // 가짜 CLI(node)는 앱의 직계 자식으로 떠서 그 말을 받아 머무는 중
    assert.ok(alive(line.pid), '가짜 CLI 가 도는 중');
    await close();
    if (win) assert.equal(alive(line.pid), false, 'close 가 taskkill 이 끝나길 기다렸다(돌아온 때 CLI 가 없다)');
    else await t.waitFor(() => !alive(line.pid), 10000, 'CLI 가 끝남'); // SIGTERM 은 보내기만 하고 끝나는 건 그 뒤라 기다린다
  });
});

test('2. killTree 는 끄기가 끝나면 풀리는 Promise 를 돌려주고, killsSettled 는 돌던 끄기를 다 기다린다', async () => {
  const h = await startTestApp();
  try {
    const child = spawnCli('claude', ['--print'], { stdin: 'pipe' });
    // 래퍼를 풀어 node 를 바로 띄우므로 child 가 곧 가짜 CLI 다(가짜 CLI 가 남긴 첫 줄의 pid 와 같다)
    const line = await h.waitFor(() => h.fakeLog().find((l) => l.cli === 'claude' && Array.isArray(l.args) && l.args.includes('--print')), 20000, '가짜 CLI 가 뜸');
    const p = killTree(child);
    assert.ok(p instanceof Promise);
    await killsSettled();
    await p;
    if (win) assert.equal(alive(line.pid), false, 'taskkill 이 끝난 때 CLI 가 없다');
    else await h.waitFor(() => !alive(line.pid), 10000, 'CLI 가 끝남');
    assert.ok(killTree(null) instanceof Promise, 'pid 가 없어도 Promise');
  } finally { await h.close(); }
});

test('3. 빠른 실행(runQuick)이 시간 초과되면 시간 초과로 답하고, 윈도는 답한 때 그 CLI 가 이미 없다', async () => {
  const h = await startTestApp();
  try {
    // 시간 초과는 5초: 1.5초로는 부하가 있을 때 가짜 CLI 가 떠서 첫 줄을 남기기 전에 시간 초과가 나 흔들렸다
    const r = await runQuick('claude', ['--version'], 5000, { env: { FAKE_HOLD_MS: '60000' } });
    assert.deepEqual([r.ok, r.code], [false, -2], `시간 초과 결과(끄기로 끝난 것이 덮지 않음): ${JSON.stringify(r)}`);
    const line = h.fakeLog().find((l) => l.cli === 'claude' && Array.isArray(l.args) && l.args.includes('--version'));
    assert.ok(line, '가짜 CLI 가 떴다');
    if (win) assert.equal(alive(line.pid), false, '답한 때 CLI 가 없다');
    else await h.waitFor(() => !alive(line.pid), 10000, 'CLI 가 끝남');
  } finally { await h.close(); }
});

test('4. ACP 에이전트가 도는 중(ACPSLOW)에 앱을 끄면, close 가 돌아온 때 그 ACP 프로세스가 없다(취소에 답해 실행이 끝나도 프로세스를 기다린다)', async () => {
  await withApp(async (t, close) => {
    const work = path.join(t.root, 'acp-work', 'proj');
    fs.mkdirSync(work, { recursive: true });
    await t.api('PUT', '/api/settings', { acpAgents: [{ id: 'fake', name: '가짜 ACP', command: 'fake-acp', args: '' }] });
    const a = (await t.api('POST', '/api/agents', { name: 'ACP', role: '조사', provider: 'acp', model: 'fake', permission: 'plan' })).json;
    const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: a.id, cwd: work })).json;
    await t.api('POST', `/api/sessions/${s.id}/messages`, { text: 'ACPSLOW 오래' });
    const slow = await t.waitFor(() => t.fakeLog().find((l) => l.cli === 'acp' && l.method === 'slow'), 20000, 'ACP 가 머무는 중');
    assert.ok(alive(slow.pid), 'ACP 프로세스가 도는 중');
    await close();
    assert.equal(alive(slow.pid), false, 'close 가 ACP 프로세스가 끝나길 기다렸다');
  });
});

test('5. 윈도: 가짜 CLI 가 띄운 자식(앱에서 보면 손자)도 close 가 돌아온 때 없다', { skip: !win && '손자까지 끄는 taskkill /T 는 윈도 경로(POSIX 는 SIGTERM 만 보낸다)' }, async () => {
  await withApp(async (t, close) => {
    const { line } = await holding(t, 'HOLDKID 해 줘');
    const kid = (await t.waitFor(() => t.fakeLog().find((l) => l.cli === 'claude' && l.pid === line.pid && l.kid), 20000, '손자가 뜸')).kid;
    assert.ok(alive(kid), '손자가 도는 중');
    await close();
    assert.deepEqual([alive(line.pid), alive(kid)], [false, false], 'close 가 돌아온 때 CLI 와 그 손자가 다 없다');
  });
});

test('6. 앱을 끄는 중에는 새 요청(503)도 새 실행도 받지 않는다: 끄기를 기다리는 사이 뜬 CLI 가 남지 않게', async () => {
  await withApp(async (t, close) => {
    const { s } = await holding(t, 'HOLDRUN 해 줘');
    // 끄기를 중간(settled)에서 붙잡아 둔다: 리눅스·맥은 CLI 끄기가 몇 ms 만에 끝나 붙잡지 않으면 요청이 닿기 전에 서버가 닫힌다(연결 거부).
    // 붙잡기는 finally 에서 꼭 푼다(못 풀면 withApp 의 닫기가 끝나지 않는다)
    let release = () => {};
    try {
      const gate = new Promise((r) => { release = r; });
      const settled = t.app.orch.settled.bind(t.app.orch);
      t.app.orch.settled = async () => { await gate; return settled(); };
      close(); // 기다리지 않는다: 끄기를 기다리는 동안 들어오는 요청을 본다
      const r = await t.api('POST', `/api/sessions/${s.id}/messages`, { text: 'LATEJOB 새 일' });
      assert.equal(r.status, 503, '끄는 중에는 API 가 503');
      const o = t.app.orch;
      const is503 = (e) => e.status === 503;
      // API 의 503 검사는 본문을 읽기 전이라, 그 뒤에 끄기가 시작돼도 오케스트레이터 입구에서 한 번 더 막는다
      assert.throws(() => o.send(s.id, { text: 'LATEJOB 새 일' }), is503, 'send');
      assert.throws(() => o.confirmMission(s.id, {}), is503, '목표 확인');
      assert.throws(() => o.resumeMission(s.id, {}), is503, '목표 이어서 하기');
      assert.throws(() => o.roomRun(s.id, { agentId: 'x', prompt: 'LATEJOB', label: 'LATEJOB' }), is503, '방·공부 한 번 실행');
    } finally { release(); }
    await close();
    assert.equal(t.fakeLog().some((l) => l.cli === 'claude' && typeof l.text === 'string' && l.text.includes('LATEJOB')), false, '새 CLI 가 뜨지 않았다');
  });
});

test('7. 끄는 중에 입구 검사가 없는 길(제안 카드의 보내기)로 와도 #start 가 새 실행을 띄우지 않는다', async () => {
  await withApp(async (t) => {
    const a = (await t.api('POST', '/api/agents', { name: '대답', role: '분석', provider: 'claude', model: 'opus' })).json;
    const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: a.id })).json;
    const sent = (await t.api('POST', `/api/sessions/${s.id}/messages`, { text: '안녕' })).json;
    const o = t.app.orch;
    await t.waitFor(() => !o.ctx.has(s.id), 20000, '첫 실행이 끝남');
    const before = t.fakeLog().length;
    o.closing = true; // 끄는 중(close 의 stopAll 이 켜는 표시). 저장소는 아직 열려 있게 이 표시만 켠다
    try {
      o.sendProposed(s.id, sent.messageId); // 같은 사용자 말을 다시 보내는 길: 입구에서 막지 않고 #start 까지 간다
      assert.equal(o.ctx.has(s.id), false, '#start 가 실행을 만들지 않았다');
    } finally { o.closing = false; }
    assert.equal(t.fakeLog().slice(before).some((l) => l.cli === 'claude'), false, '새 CLI 가 뜨지 않았다');
  });
});
