// ACP 표준 에이전트: 가짜 ACP 에이전트로 초기화·세션·스트리밍·도구·파일 읽기 범위·권한·취소를 검증(실제 AI 사용량 0)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { startTestApp } from './helpers.js';
import { allowedPath } from '../server/providers/acp.js';

let t, work;
before(async () => {
  t = await startTestApp();
  work = path.join(t.root, 'acp-work', 'proj');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'note.txt'), '노트 내용 123');
  fs.writeFileSync(path.join(t.root, 'acp-work', 'outside-secret.txt'), '비밀');
});
after(async () => { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } });

const run = async (permission, text, model = 'fake') => {
  const a = (await t.api('POST', '/api/agents', { name: `ACP-${permission}`, role: '조사', provider: 'acp', model, permission })).json;
  const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: a.id, cwd: work })).json;
  await t.api('POST', `/api/sessions/${s.id}/messages`, { text });
  return { a, sid: s.id };
};
const waitEnd = (sid) => t.waitFor(() => t.app.store.getSession(sid).runs.at(-1)?.endedAt, 10000, '실행 종료');
const acpLog = () => t.fakeLog().filter((l) => l.cli === 'acp');

test('ACP 에이전트 설정: 검증·정리 후 저장되고 탐지된다', async () => {
  const r = await t.api('PUT', '/api/settings', { acpAgents: [
    { id: 'fake', name: '가짜 ACP', command: 'fake-acp', args: '' },
    { name: 'Bad One', command: 'x\nrm -rf /' },
    { name: '인자 문자열', command: 'gemini', args: '--acp  --debug' },
  ] });
  assert.equal(r.status, 200);
  const list = r.json.acpAgents;
  assert.equal(list.length, 2, '줄바꿈 들어간 명령은 버림');
  assert.deepEqual(list[1].args, ['--acp', '--debug']);
  await t.waitFor(() => t.app.providers.detected.acp?.installed !== undefined, 5000, 'ACP 탐지');
  assert.equal(t.app.providers.detected.acp.installed, true);
  const models = await t.app.providers.models('acp', { force: true });
  assert.ok(models.some((m) => m.id === 'fake' && m.label === '가짜 ACP'));
});

test('읽기 전용: 글·생각·도구 결과가 흐르고, 작업 폴더 밖 읽기와 수정 권한은 거부된다', async () => {
  const { sid } = await run('plan', 'ACP로 조사해줘');
  await waitEnd(sid);
  const m = t.app.store.getSession(sid).messages.filter((x) => x.role === 'agent').at(-1);
  assert.equal(m.status, 'done', m.error);
  assert.equal(m.text, 'ACP 답: 완료');
  assert.ok(m.blocks.some((b) => b.kind === 'thinking' && /생각 중/.test(b.text)));
  const tool = m.blocks.find((b) => b.kind === 'tool' && b.name === '파일 읽기');
  assert.equal(tool.status, 'done');
  assert.match(tool.output, /노트 내용 123/, '작업 폴더 안 파일은 읽힘');
  assert.equal(m.usage.input, 12);
  const log = acpLog();
  assert.equal(log.find((l) => l.method === 'outside-read').error, true, '작업 폴더 밖은 거부');
  assert.deepEqual(log.filter((l) => l.method === 'permission').at(-1).outcome, { outcome: 'selected', optionId: 'r1' }, '읽기 전용이면 수정 거부');
  const init = log.find((l) => l.method === 'initialize').params;
  assert.equal(init.protocolVersion, 1);
  assert.equal(init.clientCapabilities.fs.writeTextFile, false);
  assert.equal(log.filter((l) => l.method === 'session/new').at(-1).cwd, work);
  // 지침을 따로 못 받는 에이전트는 프롬프트 앞에 붙인다
  assert.match(log.filter((l) => l.method === 'session/prompt').at(-1).text, /역할 지침/);
});

test('파일 편집 허용이면 수정 권한을 허락한다 + 지침 지원 에이전트에는 systemPrompt 로 보낸다', async () => {
  process.env.FAKE_ACP_SYS = '1';
  try {
    const { sid } = await run('edit', '고쳐줘');
    await waitEnd(sid);
    const log = acpLog();
    assert.deepEqual(log.filter((l) => l.method === 'permission').at(-1).outcome, { outcome: 'selected', optionId: 'a1' });
    assert.equal(log.filter((l) => l.method === 'session/new').at(-1).systemPrompt.mode, 'append');
    assert.doesNotMatch(log.filter((l) => l.method === 'session/prompt').at(-1).text, /역할 지침/);
  } finally { delete process.env.FAKE_ACP_SYS; }
});

test('중지하면 표준 session/cancel 을 보내고 멈춘다', async () => {
  const seen = acpLog().filter((l) => l.method === 'permission').length;
  const { sid } = await run('plan', 'ACPSLOW 오래 걸리는 일');
  await t.waitFor(() => acpLog().filter((l) => l.method === 'permission').length > seen, 8000, '진행 중');
  await new Promise((r) => setTimeout(r, 200));
  await t.api('POST', `/api/sessions/${sid}/control`, { action: 'stop' });
  await waitEnd(sid);
  const m = t.app.store.getSession(sid).messages.filter((x) => x.role === 'agent').at(-1);
  assert.equal(m.status, 'stopped');
  assert.ok(acpLog().some((l) => l.method === 'session/cancel'));
});

test('설정에 없는 ACP 에이전트면 알아듣게 오류', async () => {
  await t.api('PUT', '/api/settings', { acpAgents: [] });
  const { sid } = await run('plan', '아무거나');
  await t.waitFor(() => t.app.store.getSession(sid).runs.at(-1)?.endedAt || t.app.store.getSession(sid).runs.at(-1)?.hold, 8000, '종료');
  const m = t.app.store.getSession(sid).messages.filter((x) => x.role === 'agent').at(-1);
  assert.equal(m.status, 'error');
  assert.match(m.error, /ACP 에이전트/);
});

test('ACP 경로: 짧은 이름 표시(~)가 없으면 글자로 작업 폴더 밖인 로컬 경로는 파일 시스템을 건드리기 전에 거절한다', () => {
  // 기준 폴더는 실제 경로(긴 이름)로 만든다: CI 윈도우 임시 폴더(RUNNER~1)엔 '~'가 있어 시험 조건이 달라진다
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'oc-acp-'));
  const outsideRoot = path.resolve('/oc-outside-check');
  const seen = [];
  const real = fs.realpathSync.native, lstat = fs.lstatSync;
  fs.realpathSync.native = (p, ...rest) => { seen.push(String(p)); return real(p, ...rest); };
  fs.lstatSync = (p, ...rest) => { seen.push(String(p)); return lstat(p, ...rest); };
  try {
    assert.equal(allowedPath(path.join(outsideRoot, 'secret.txt'), [base]), null);
    assert.deepEqual(seen.filter((x) => x.startsWith(outsideRoot)), [], '밖 경로로는 파일 시스템 호출이 없어야 해');
    assert.equal(allowedPath(path.join(base, 'a.txt'), [base]), path.join(real(base), 'a.txt'), '안쪽 경로는 그대로 허용');
  } finally {
    fs.realpathSync.native = real;
    fs.lstatSync = lstat;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('ACP 프리셋: 공식 CLI 가 직접 ACP 를 지원하는 것만 넣고, 안티그래비티 CLI 는 agy acp 로만 붙인다(결정 0033)', async () => {
  const presets = (await t.api('GET', '/api/acp/presets')).json;
  assert.ok(presets.length >= 6);
  assert.deepEqual(presets.filter((p) => p.id === 'antigravity').map((p) => [p.command, ...p.args]), [['agy', 'acp']]);
  assert.ok(presets.every((p) => p.command !== 'npx'), '공식 CLI 가 직접 ACP 를 지원하는 것만');
});

// ── 권한 표·모드 맞추기·경로 검사(가짜 ACP 의 환경변수로 흉내) ──
const useFake = () => t.api('PUT', '/api/settings', { acpAgents: [{ id: 'fake', name: '가짜 ACP', command: 'fake-acp', args: '' }] });
const withEnv = async (vars, fn) => {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return await fn(); } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
// 실행 하나를 끝까지(오류로 결정 대기에 들어가도) 기다리고, 마지막 답과 그 실행 동안의 가짜 ACP 기록을 준다
const runOnce = (permission, text, env = {}, model = 'fake') => withEnv(env, async () => {
  const from = acpLog().length;
  const { sid } = await run(permission, text, model);
  await t.waitFor(() => { const r = t.app.store.getSession(sid).runs.at(-1); return r?.endedAt || r?.hold; }, 10000, '실행 종료');
  return { m: t.app.store.getSession(sid).messages.filter((x) => x.role === 'agent').at(-1), log: acpLog().slice(from) };
});
const answersOf = (m) => Object.fromEntries((String(m.text).split('[답] ')[1] || '').trim().split(/\s+/).filter(Boolean).map((x) => x.split('=')));
const notices = (m) => m.blocks.filter((b) => b.kind === 'notice').map((b) => b.text);
const MODES = (cur, ids = ['default', 'accept-edits', 'auto', 'plan']) => JSON.stringify({ currentModeId: cur, availableModes: ids.map((id) => ({ id, name: id })) });

test('권한 단계별 허락·거부 표: 경로가 없는 요청은 kind 로만 답한다(plan·edit·auto)', async () => {
  await useFake();
  const kinds = ['execute', 'delete', 'other', 'none', 'switch_mode', 'edit', 'move', 'read'];
  const row = (allow) => Object.fromEntries(kinds.map((k) => [k, allow.includes(k) ? 'a1' : 'r1']));
  const want = { plan: row(['read']), edit: row(['edit', 'move', 'read']), auto: row(kinds) };
  for (const [perm, table] of Object.entries(want)) {
    const { m } = await runOnce(perm, '권한 표', { FAKE_ACP_KINDS: kinds.join(',') });
    assert.equal(m.status, 'done', `${perm}: ${m.error}`);
    assert.deepEqual(answersOf(m), table, `${perm} 권한의 표`);
  }
});

test('파일 변경 요청의 경로(locations): 파일 편집 허용은 전부 작업 폴더 안일 때만 허락, 읽기 전용은 전부 거부, auto 는 전부 허락', async () => {
  await useFake();
  const labels = ['in', 'out', 'mixed', 'slash', 'url-in', 'url-out', 'rel', 'dotdot', 'none', 'move-in', 'move-out', 'delete-in'];
  const row = (allow) => Object.fromEntries(labels.map((k) => [k, allow.includes(k) ? 'a1' : 'r1']));
  const want = {
    // 정방향 슬래시 윈도우 경로·앞에 '/'가 붙은 꼴·file:// 주소도 풀어서 본다. 경로가 없으면(none) kind 로만. 삭제는 편집 권한으로도 거부
    edit: row(['in', 'slash', 'url-in', 'none', 'move-in']),
    plan: row([]),
    auto: row(labels),
  };
  for (const [perm, table] of Object.entries(want)) {
    const { m } = await runOnce(perm, 'ACPLOCS 고쳐');
    assert.equal(m.status, 'done', `${perm}: ${m.error}`);
    assert.deepEqual(answersOf(m), table, `${perm} 권한의 표`);
    if (perm === 'edit') assert.ok(notices(m).some((x) => /작업 폴더 밖 경로라 거부/.test(x)), '밖 경로라 거부했다고 알린다');
  }
});

test('모드 맞추기: 읽기 전용이면 plan 으로 바꾸고, 바뀌었다는 알림으로는 멈추지 않는다', async () => {
  await useFake();
  for (const perm of ['plan', 'default']) {
    const { m, log } = await runOnce(perm, '모드', { FAKE_ACP_MODES: MODES('default') });
    assert.equal(m.status, 'done', `${perm}: ${m.error}`);
    assert.deepEqual(log.filter((l) => l.method === 'session/set_mode').map((l) => [l.sessionId, l.modeId]), [['acp-sess-1', 'plan']], perm);
    assert.equal(log.find((l) => l.method === 'session/prompt').mode, 'plan', '프롬프트 전에 바뀐다');
    assert.ok(!log.some((l) => l.method === 'session/cancel'), '우리가 바꾼 plan 알림은 취소 사유가 아니다');
  }
  // 이미 plan 이면 보내지 않는다
  const same = await runOnce('plan', '모드', { FAKE_ACP_MODES: MODES('plan') });
  assert.equal(same.m.status, 'done', same.m.error);
  assert.ok(!same.log.some((l) => l.method === 'session/set_mode'));
});

test('모드 맞추기: 묻지 않는 모드로 시작하면 파일 편집 허용은 default 로 바꾸고, auto 권한과 모드를 안 알려 주는 에이전트는 그대로 둔다', async () => {
  await useFake();
  for (const cur of ['auto', 'accept-edits']) {
    const { m, log } = await runOnce('edit', '모드', { FAKE_ACP_MODES: MODES(cur) });
    assert.equal(m.status, 'done', `${cur}: ${m.error}`);
    assert.deepEqual(log.filter((l) => l.method === 'session/set_mode').map((l) => l.modeId), ['default'], cur);
    assert.equal(log.find((l) => l.method === 'session/prompt').mode, 'default');
  }
  for (const [perm, env] of [['auto', { FAKE_ACP_MODES: MODES('auto') }], ['edit', { FAKE_ACP_MODES: MODES('default') }], ['edit', {}]]) {
    const { m, log } = await runOnce(perm, '모드', env);
    assert.equal(m.status, 'done', `${perm}: ${m.error}`);
    assert.ok(!log.some((l) => l.method === 'session/set_mode'), `${perm} ${JSON.stringify(env)}: 모드를 바꾸지 않는다`);
  }
});

test('모드 맞추기: 바꿀 모드가 없거나 바꾸기에 실패하면 실행하지 않고 오류', async () => {
  await useFake();
  const cases = [
    ['edit', { FAKE_ACP_MODES: MODES('auto', ['auto', 'plan']) }, /묻지 않고 실행하는 모드\(auto\)로 시작했는데/],
    ['plan', { FAKE_ACP_MODES: MODES('yolo', ['yolo']) }, /묻지 않고 실행하는 모드\(yolo\)로 시작했는데/],
    ['plan', { FAKE_ACP_MODES: MODES('default'), FAKE_ACP_SETMODE_FAIL: '1' }, /plan 모드로 바꾸지 못해서 실행하지 않았어/],
    ['edit', { FAKE_ACP_MODES: MODES('accept-edits'), FAKE_ACP_SETMODE_FAIL: '1' }, /default 모드로 바꾸지 못해서 실행하지 않았어/],
  ];
  for (const [perm, env, re] of cases) {
    const { m, log } = await runOnce(perm, '모드', env);
    assert.equal(m.status, 'error', `${perm} ${JSON.stringify(env)}`);
    assert.match(m.error, re);
    assert.ok(!log.some((l) => l.method === 'session/prompt'), '프롬프트를 보내지 않는다');
  }
});

test('실행 중에 묻지 않는 모드로 바뀌면 취소하고 오류로 끝낸다(auto 권한은 계속)', async () => {
  await useFake();
  const from = acpLog().length;
  const bad = await runOnce('edit', '모드', { FAKE_ACP_SWITCH: 'auto' });
  assert.equal(bad.m.status, 'error');
  assert.match(bad.m.error, /실행 중에 묻지 않고 실행하는 모드\(auto\)로 바뀌어서 멈췄어/);
  await t.waitFor(() => acpLog().slice(from).some((l) => l.method === 'session/cancel'), 5000, '표준 취소');
  const ok = await runOnce('auto', '모드', { FAKE_ACP_SWITCH: 'auto' });
  assert.equal(ok.m.status, 'done', ok.m.error);
});

test('안티그래비티는 "파일 편집 허용" 권한으로는 실행하지 않는다(작업 폴더 밖을 묻지 않고 쓰는 CLI, 결정 0033)', async () => {
  await t.api('PUT', '/api/settings', { acpAgents: [{ id: 'antigravity', name: 'Antigravity CLI', command: 'fake-acp', args: '' }] });
  try {
    const { m, log } = await runOnce('edit', '안녕', {}, 'antigravity');
    assert.equal(m.status, 'error');
    assert.match(m.error, /파일 편집 허용/);
    assert.equal(log.length, 0, 'CLI 를 띄우지 않는다');
    for (const perm of ['plan', 'auto']) {
      const r = await runOnce(perm, '안녕', {}, 'antigravity');
      assert.equal(r.m.status, 'done', `${perm}: ${r.m.error}`);
    }
  } finally { await useFake(); }
});
