// 앱을 끌 때 CLI 프로세스 트리를 끝까지 끄고 나서 끝난다(윈도: taskkill 이 끝나길 기다린다).
// 기다리지 않고 앱 프로세스가 끝나면 Node 가 taskkill 과 직계 자식(cmd.exe)을 같이 끝내 그 아래 CLI(손자)가 남았다.
// 가짜 CLI 만 쓴다(HOLDRUN: 끌 때까지 머문다). 고정 sleep 없이 waitFor 로 기다린다
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from './helpers.js';
import fs from 'node:fs';
import { killTree, killsSettled, spawnCli, runQuick } from '../server/providers/util.js';

let t = null;
let closed = false; // 1번 시험이 앱을 직접 닫았으면 임시 폴더만 지운다
after(async () => {
  if (!t) return;
  try { if (closed) fs.rmSync(t.root, { recursive: true, force: true }); else await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ }
});

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

test('1. 앱을 끄면(close) 돌던 CLI 를 끄는 일이 끝난 뒤에 돌아온다: 윈도는 돌아온 때 이미 CLI 프로세스가 없다', async () => {
  t = await startTestApp();
  const a = (await t.api('POST', '/api/agents', { name: '머묾', role: '분석', provider: 'claude', model: 'opus' })).json;
  const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: a.id })).json;
  await t.api('POST', `/api/sessions/${s.id}/messages`, { text: 'HOLDRUN 해 줘' });
  // 가짜 CLI(node, 윈도에서는 cmd.exe 아래 손자)가 그 말을 받아 머무는 중
  const line = await t.waitFor(() => t.fakeLog().find((l) => l.cli === 'claude' && typeof l.text === 'string' && l.text.includes('HOLDRUN')), 20000, '가짜 CLI 가 말을 받음');
  assert.ok(alive(line.pid), '가짜 CLI 가 도는 중');
  await t.app.close();
  closed = true;
  if (process.platform === 'win32') assert.equal(alive(line.pid), false, 'close 가 taskkill 이 끝나길 기다렸다(돌아온 때 CLI 가 없다)');
  else await t.waitFor(() => !alive(line.pid), 10000, 'CLI 가 끝남'); // SIGTERM 은 보내기만 하고 끝나는 건 그 뒤라 기다린다
});

test('2. killTree 는 끄기가 끝나면 풀리는 Promise 를 돌려주고, killsSettled 는 돌던 끄기를 다 기다린다', async () => {
  const h = await startTestApp();
  try {
    const child = spawnCli('claude', ['--print'], { stdin: 'pipe' });
    // 윈도에서 child 는 cmd.exe 이고 가짜 CLI(node)는 그 아래 손자다. 가짜 CLI 가 남긴 첫 줄의 pid 가 손자
    const line = await h.waitFor(() => h.fakeLog().find((l) => l.cli === 'claude' && Array.isArray(l.args) && l.args.includes('--print')), 20000, '가짜 CLI 가 뜸');
    const p = killTree(child);
    assert.ok(p instanceof Promise);
    await killsSettled();
    await p;
    if (process.platform === 'win32') assert.equal(alive(line.pid), false, 'taskkill 이 끝난 때 손자까지 없다');
    else await h.waitFor(() => !alive(line.pid), 10000, 'CLI 가 끝남');
    assert.ok(killTree(null) instanceof Promise, 'pid 가 없어도 Promise');
  } finally { await h.close(); }
});

test('3. 빠른 실행(runQuick)이 시간 초과되면 시간 초과로 답하고, 윈도는 답한 때 그 CLI 가 이미 없다', async () => {
  const h = await startTestApp();
  try {
    const r = await runQuick('claude', ['--version'], 1500, { env: { FAKE_HOLD_MS: '60000' } });
    assert.deepEqual([r.ok, r.code], [false, -2], `시간 초과 결과(끄기로 끝난 것이 덮지 않음): ${JSON.stringify(r)}`);
    const line = h.fakeLog().find((l) => l.cli === 'claude' && Array.isArray(l.args) && l.args.includes('--version'));
    assert.ok(line, '가짜 CLI 가 떴다');
    if (process.platform === 'win32') assert.equal(alive(line.pid), false, '답한 때 CLI 가 없다');
    else await h.waitFor(() => !alive(line.pid), 10000, 'CLI 가 끝남');
  } finally { await h.close(); }
});
