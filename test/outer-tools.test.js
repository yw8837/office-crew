// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 외부 도구는 필요할 때만·훅은 안전할 때만 끄기·결과를 받으면 바로 끝내기(결정 0056), 전문가 고르기(결정 0057). 가짜 CLI 만 쓴다
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestApp } from './helpers.js';
import { parseTools, namesTool, hooksOff, hookFiles, deniedTools, toolLabel, permitAsk } from '../server/outer-tools.js';
import { pickExpert, taskKinds } from '../server/experts.js';
import { score, TEAM } from './measure/expert-bench.js';
import { atMost } from '../server/providers/claude.js';

let t;
before(async () => { t = await startTestApp(); });
after(async () => { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } });
const mk = async (name, role, extra = {}) => (await t.api('POST', '/api/agents', { name, role, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual', ...extra })).json;
const S = (id) => t.app.store.getSession(id);
const done = (id, n = 1) => t.waitFor(() => { const s = S(id); return s.runs.length >= n && s.runs.at(-1).endedAt && !t.app.orch.ctx.has(id); }, 20000, '실행 끝');
const argsSince = (from) => t.fakeLog().slice(from).filter((x) => x.cli === 'claude' && x.args?.includes('-p')).map((x) => x.args);
const say = async (sid, text, extra = {}) => {
  const n = S(sid).runs.length;
  const from = t.fakeLog().length;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text, ...extra });
  await done(sid, n + 1);
  return argsSince(from);
};

test('외부 도구 청하기 블록: 답의 맨 끝에 있을 때만 읽고, 블록을 뺀 글과 한 줄 이유를 준다', () => {
  assert.deepEqual(parseTools('앞 글\n\n```oc-tools\n{"why":"노션\\n문서"}\n```\n'), { why: '노션 문서', text: '앞 글' });
  assert.equal(parseTools('```oc-tools\n{"why":"x"}\n```\n뒤에 글'), null);
  assert.equal(parseTools('그냥 글'), null);
  assert.equal(parseTools('```oc-tools\n{"why":"예시"}\n```\n본문\n```js\nconst a = 1;\n```'), null, '가운데의 예시 블록 뒤가 다른 코드 블록으로 끝나도 본문을 지우지 않는다');
  assert.equal(parseTools('```oc-tools\n메일이 필요해\n```'), null, 'JSON 이 아니면 청한 것으로 보지 않는다');
  assert.deepEqual([namesTool('notion 문서 봐 줘', ['notion']), namesTool('Notion에서 찾아', ['notion']), namesTool('commotion 이 있네', ['notion']), namesTool('ab 해', ['ab'])], [true, true, false, false]);
});

test('외부 도구: 처음엔 붙인 커넥터만 켜고, 에이전트가 청하면 그 답에서만 켜서 같은 대화로 잇고, 다음 답은 다시 꺼진 채 시작한다', async () => {
  const a = await mk('도구담당', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  let calls = await say(sid, '안녕');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('--strict-mcp-config'));
  calls = await say(sid, 'NEEDTOOLS 노션 문서 찾아 줘');
  assert.equal(calls.length, 2, '청한 뒤 한 번 더');
  assert.deepEqual(calls.map((x) => x.includes('--strict-mcp-config')), [true, false]);
  assert.equal(calls[1][calls[1].indexOf('--resume') + 1], S(sid).providerSessions[a.id], '같은 대화로 잇는다');
  const m = S(sid).messages.findLast((x) => x.role === 'agent');
  assert.doesNotMatch(m.text, /oc-tools/);
  assert.match(m.text, /조금 찾아볼게/);
  assert.ok(JSON.stringify(m).includes('노션 문서를 봐야 해'), '왜 켰는지 답에 남는다');
  let from = t.fakeLog().length;
  calls = await say(sid, '고마워');
  assert.ok(calls[0].includes('--strict-mcp-config'), '다음 답은 다시 꺼진 채로');
  assert.ok(t.fakeLog().slice(from).some((x) => x.text?.includes('oc-tools')), '다시 꺼졌으니 청하는 방법을 다시 알린다');
  from = t.fakeLog().length;
  await say(sid, '계속');
  assert.ok(!t.fakeLog().slice(from).some((x) => x.text?.includes('oc-tools')), '그대로 꺼져 있으면 되풀이하지 않는다');
  await t.api('PUT', '/api/settings', { cliTools: 'all' });
  try {
    assert.ok(!(await say(sid, '또 안녕'))[0].includes('--strict-mcp-config'), '설정으로 늘 전부 켤 수 있다');
    assert.equal((await say(sid, 'NEEDTOOLS 하나 더')).length, 2, '앞 안내를 기억하고 청하면 멈추지 않고 이어 준다');
    const late = S(sid).messages.findLast((x) => x.role === 'agent');
    assert.doesNotMatch(late.text, /oc-tools/);
    assert.ok(!JSON.stringify(late).includes('외부 도구를 켰어'), '이미 켜져 있었으니 켰다고 하지 않는다');
  } finally { await t.api('PUT', '/api/settings', { cliTools: 'need' }); }
});

test('외부 도구: 요청에 서버 이름이 있어 이미 켜져 있으면 꺼져 있다고 알리지 않고, 그래도 청하면 블록을 떼고 한 번만 이어 준다', async () => {
  const a = await mk('이름담당', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  const cat = t.app.catalog;
  const names = cat.serverNames;
  cat.serverNames = { at: Infinity, list: ['notion'] };
  try {
    const from = t.fakeLog().length;
    const calls = await say(sid, 'notion 문서 NEEDTOOLS');
    assert.deepEqual(calls.map((x) => x.includes('--strict-mcp-config')), [false, false]);
    assert.ok(t.fakeLog().slice(from).filter((x) => x.text).every((x) => !x.text.includes('oc-tools')), '꺼져 있다는 안내가 없다');
    const m = S(sid).messages.findLast((x) => x.role === 'agent');
    assert.equal(m.status, 'done');
    assert.doesNotMatch(m.text, /oc-tools/);
  } finally { cat.serverNames = names; }
});

test('외부 도구: 답 가운데의 예시 블록은 청한 것이 아니다(본문이 그대로 남고 한 번만 부른다)', async () => {
  const a = await mk('예시담당', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  assert.equal((await say(sid, 'TOOLSAMPLE')).length, 1);
  assert.match(S(sid).messages.findLast((x) => x.role === 'agent').text, /아래가 진짜 답이야[\s\S]*const important = 1;/);
});

test('외부 도구: 켜는 사이에 중지·건너뛰기를 누르면 새 호출을 띄우지 않는다', async () => {
  const a = await mk('중지담당', '조사');
  process.env.FAKE_EXIT_MS = '2500';
  try {
    for (const action of ['stop', 'skip']) {
      const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
      const from = t.fakeLog().length;
      await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'NEEDTOOLS 찾아 줘' });
      await t.waitFor(() => JSON.stringify(S(sid).messages.at(-1)).includes('노션 문서를 봐야 해'), 10000, '켰다는 알림');
      await t.api('POST', `/api/sessions/${sid}/control`, { action, agentId: a.id });
      await done(sid);
      assert.equal(argsSince(from).length, 1, `${action}: 더 부르지 않는다`);
      assert.notEqual(S(sid).messages.findLast((m) => m.role === 'agent').status, 'done', action);
    }
  } finally { delete process.env.FAKE_EXIT_MS; }
});

test('훅: 꺼도 되는 훅만 있고 플러그인이 없다고 확인된 때만 끈다. 읽기 전용도 같다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-hooks-'));
  const f = path.join(dir, 'settings.json');
  const at = (j) => {
    if (j === null) fs.rmSync(f, { force: true }); else fs.writeFileSync(f, typeof j === 'string' ? j : JSON.stringify(j));
    return hooksOff([f], dir);
  };
  try {
    assert.equal(at(null), true, '설정 파일이 없다');
    assert.equal(at({ hooks: { Stop: [{ hooks: [{ type: 'command' }] }] } }), true, '끝낼 때 도는 훅만');
    for (const k of ['PreToolUse', 'PermissionRequest', 'UserPromptSubmit', 'UserPromptExpansion', 'PreSkillShellCommand', 'PostToolUse', 'PostToolBatch', 'Elicitation', 'TaskCompleted', '앞으로생길훅']) assert.equal(at({ hooks: { [k]: [{ hooks: [] }], Stop: [] } }), false, `${k}: 끄면 안 되는 훅이 있다`);
    assert.equal(at({ hooks: { PreToolUse: [] } }), true, '비어 있는 자리는 훅이 아니다');
    assert.equal(at({ enabledPlugins: { 'x@y': true } }), false, '플러그인의 훅은 알 수 없다');
    assert.equal(at('{깨짐'), false, '못 읽었다');
    assert.equal(hooksOff(null), false, '어디를 봐야 하는지 모른다');
    at(null);
    assert.equal(hooksOff([f], dir, { CLAUDE_CODE_PLUGIN_DIRS: '/x' }), false, '환경변수로 싣는 플러그인');
    fs.mkdirSync(path.join(dir, 'skills', 'plain'), { recursive: true });
    assert.equal(at(null), true, '보통 스킬만');
    // 스킬·에이전트·명령 파일의 머리말에 적은 훅
    const md = (rel, s) => { const x = path.join(dir, rel); fs.mkdirSync(path.dirname(x), { recursive: true }); fs.writeFileSync(x, s); const r = hooksOff([f], dir); fs.rmSync(x); return r; };
    for (const rel of ['skills/plain/SKILL.md', 'agents/x.md', 'agents/in/y.md', 'commands/z.md']) {
      assert.equal(md(rel, '---\nname: a\nhooks:\n  PreToolUse: []\n---\n글'), false, rel);
      assert.equal(md(rel, '---  \nhooks:\n  Stop: []\n---\n글'), false, `${rel}: 여는 줄 뒤의 빈칸`);
      assert.equal(md(rel, '---\r\nname: a\r\n---\r\nhooks:\r\n본문의 말'), true, `${rel}: 본문의 말은 훅이 아니다`);
    }
    fs.mkdirSync(path.join(dir, 'skills', 'guard', '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'skills', 'guard', '.claude-plugin', 'plugin.json'), '{}');
    assert.equal(at(null), false, '스킬 폴더의 플러그인은 설정에 없어도 켜진다');
    fs.rmSync(path.join(dir, 'skills'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'plugins', 'synced', 'a'), { recursive: true });
    assert.equal(hooksOff([f], dir), false, '계정에서 받아 온 플러그인');
    // 저장소 하위 폴더면 저장소 맨 위까지, 따로 꺼낸 작업 폴더(worktree)면 원래 저장소의 맨 위까지 본다
    const repo = path.join(dir, 'repo');
    const wt = path.join(dir, 'wt');
    fs.mkdirSync(path.join(repo, '.git', 'worktrees', 'wt'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'sub'));
    fs.mkdirSync(wt);
    fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(repo, '.git', 'worktrees', 'wt')}\n`);
    const files = (cwd, p) => hookFiles('/c', cwd, p).map((x) => x.replace(/\\/g, '/'));
    const local = (d) => path.join(d, '.claude', 'settings.local.json').replace(/\\/g, '/');
    assert.ok(files(path.join(repo, 'sub')).includes(local(repo)) && files(path.join(repo, 'sub')).includes(local(path.join(repo, 'sub'))));
    assert.ok(files(wt).includes(local(repo)) && files(wt).includes(local(wt)));
    assert.deepEqual(files(wt, 'plan'), ['/c/settings.json'], '읽기 전용은 사용자 설정만 읽는다');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('훅: 그 실행의 임시 설정 파일에만 끄는 값을 넣고, 설정으로 늘 켤 수 있다', async () => {
  const a = await mk('훅담당', '정리');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  const last = () => t.fakeLog().findLast((x) => x.cli === 'claude' && x.settings).settings;
  await say(sid, '안녕');
  assert.equal(last().disableAllHooks, true);
  assert.ok(last().permissions.deny.length > 0, '읽기 금지 규칙은 그대로');
  await t.api('PUT', '/api/settings', { cliHooks: 'all' });
  try { await say(sid, '또'); assert.equal('disableAllHooks' in last(), false); } finally { await t.api('PUT', '/api/settings', { cliHooks: 'safe' }); }
});

test('빠른 끝내기: 결과를 받으면 CLI 가 꺼지기를 기다리지 않고 답을 끝내고, 같은 대화를 이을 때는 꺼진 뒤에 띄운다', async () => {
  const a = await mk('빠른담당', '정리');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  process.env.FAKE_EXIT_MS = '4000';
  try {
    const t0 = Date.now();
    await say(sid, '첫 말');
    const first = Date.now() - t0;
    assert.ok(first < 3900, `꺼지는 4초를 기다리지 않는다(${first}ms)`);
    await say(sid, '둘째 말');
    assert.ok(Date.now() - t0 >= 4000, '같은 대화는 앞 CLI 가 꺼진 뒤에 잇는다');
    assert.equal(S(sid).messages.filter((m) => m.role === 'agent' && m.status === 'done').length, 2);
  } finally { delete process.env.FAKE_EXIT_MS; }
});

test('끝내기: 명령을 쓴 차례는 뒤로 넘어간 명령의 결과까지 받고 끝낸다. 꺼지기를 기다리는 시간에는 상한이 있다', async () => {
  const a = await mk('명령담당', '개발');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  await say(sid, 'LATEBG');
  assert.match(S(sid).messages.findLast((m) => m.role === 'agent').text, /3건 실패/);
  const t0 = Date.now();
  await atMost(new Promise(() => {}), 60);
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(await atMost(Promise.resolve(7), 60000), 7);
});

test('전문가 고르기: 규칙(순수 함수)', () => {
  const { r, miss } = score();
  const rate = (k) => r[k][0] / r[k][1];
  assert.ok(rate('blind') >= 0.7, `보지 않은 독립 문제 ${r.blind}: ${JSON.stringify(miss.filter((x) => x.part === 'blind').slice(0, 5))}`);
  assert.ok(rate('own') >= 0.9 && rate('follow') >= 0.9, JSON.stringify(r));
  const k = taskKinds('조사해서 정리해 줘');
  assert.ok(k.organize > k.research, '마지막 마디가 이긴다');
  assert.equal(pickExpert('아무 말', []), null);
  assert.equal(pickExpert('ㅁㄴㅇ', TEAM, { home: 'build' }).id, 'build', '무슨 일인지 모르면 이 세션을 맡은 에이전트');
  assert.deepEqual(pickExpert('계속해', TEAM, { last: 'review' }), { id: 'review', kind: null, score: 0, follow: true });
  const two = [{ id: 'web', name: '웹개발', role: '개발', systemPrompt: '리액트 화면을 만든다' }, { id: 'db', name: '디비개발', role: '개발', systemPrompt: '데이터베이스와 SQL 을 만든다' }];
  assert.equal(pickExpert('SQL 쿼리 오류 고쳐 줘', two).id, 'db', '같은 종류면 낱말이 겹치는 쪽');
});

test('전문가 고르기: 세션에서 켜거나 @알아서 를 붙이면 에이전트 한 명만 돌고, 직접 고른 이름이 먼저다', async () => {
  const [res, dev, wri] = [await mk('찾는이', '조사'), await mk('만드는이', '개발'), await mk('쓰는이', '글쓰기')];
  const team = (await t.api('POST', '/api/teams', { name: '셋팀', stages: [{ label: '하나', agentIds: [res.id, dev.id, wri.id] }] })).json;
  const sid = (await t.api('POST', '/api/sessions', { teamId: team.id })).json.id;
  const who = () => {
    const s = S(sid);
    const u = s.messages.findLast((m) => m.role === 'user');
    return { ids: s.messages.slice(s.messages.indexOf(u) + 1).filter((m) => m.role === 'agent').map((m) => m.agentId), expert: u.expert, text: u.text };
  };
  await say(sid, '@알아서 로그인 버그 고쳐 줘');
  assert.deepEqual(who(), { ids: [dev.id], expert: { kind: 'build', follow: false }, text: '로그인 버그 고쳐 줘' });
  assert.equal((await t.api('PATCH', `/api/sessions/${sid}`, { expertMode: true })).json.expertMode, true);
  await say(sid, '사과 메일 써 줘');
  assert.deepEqual(who().ids, [wri.id]);
  await say(sid, '좀 더 짧게');
  assert.deepEqual([who().ids, who().expert.follow], [[wri.id], true]);
  await say(sid, '@찾는이 사과 메일 써 줘');
  assert.deepEqual([who().ids, who().expert], [[res.id], undefined]);
  assert.equal((await t.api('PATCH', `/api/sessions/${sid}`, { expertMode: 'x' })).status, 400);
  await t.api('PATCH', `/api/sessions/${sid}`, { expertMode: false });
  await say(sid, '다 같이 안녕');
  assert.equal(who().ids.length, 3, '끄면 팀 전체가 원래대로');
});

test('전문가 고르기: 설치 안 된 AI 의 에이전트는 뽑지 않고, 앱이 고른 담당을 사용자가 고른 것으로 보지 않는다', async () => {
  const [org, res] = [await mk('빈정리', '정리', { provider: 'codex', model: '' }), await mk('있는조사', '조사')];
  const team = (await t.api('POST', '/api/teams', { name: '빈팀', stages: [{ label: '하나', agentIds: [res.id] }, { label: '둘', agentIds: [org.id] }] })).json;
  const sid = (await t.api('POST', '/api/sessions', { teamId: team.id })).json.id;
  const det = t.app.orch.providers.detected;
  const was = { ...det };
  const last = () => S(sid).messages.findLast((m) => m.role === 'user');
  await say(sid, '안녕');
  await say(sid, '@알아서 아니야, 그게 아니라 가격은 만 원이야. 앞으로는 꼭 만 원이라고 써.');
  assert.ok(last().expert, '앱이 골랐다');
  assert.equal(last().learnFrom, undefined, '둘이 답했으면 누구를 고치라는 말인지 모른다');
  det.codex = { installed: false, out: true, note: '' };
  det.claude = { installed: true, loggedIn: true };
  try { await say(sid, '@알아서 회의록 요약해 줘'); assert.equal(last().mention, res.id); } finally { for (const k of ['codex', 'claude']) { if (was[k]) det[k] = was[k]; else delete det[k]; } }
});

test('전문가 고르기: 내 PC 모델과 하던 말은 클라우드 AI 에게 가지 않고, 그 반대도 가지 않는다', async () => {
  const pc = await mk('피시담당', '정리', { provider: 'local', model: 'custom0::tiny' });
  await mk('구름개발', '개발');
  const user = (sid) => S(sid).messages.findLast((m) => m.role === 'user');
  const sid = (await t.api('POST', '/api/sessions', { agentId: pc.id })).json.id;
  const from = t.fakeLog().length;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: '@알아서 비밀번호가 든 스크립트 오류 고쳐 줘' });
  await t.waitFor(() => S(sid).messages.at(-1).role === 'agent', 10000, '담당이 시작함');
  await t.api('POST', `/api/sessions/${sid}/control`, { action: 'stop' }); // 켜 둔 내 PC 모델 서버가 없어 오류에서 결정을 기다린다
  await done(sid);
  assert.deepEqual(argsSince(from), [], '클라우드 CLI 를 부르지 않는다');
  assert.equal(t.app.store.get('agents', user(sid).mention).provider, 'local');
  const cloud = await mk('구름정리', '정리');
  const sid2 = (await t.api('POST', '/api/sessions', { agentId: cloud.id })).json.id;
  await say(sid2, '@알아서 회의록 요약해 줘');
  assert.notEqual(t.app.store.get('agents', user(sid2).mention).provider, 'local');
  // 클라우드 팀 세션에서 팀 밖의 내 PC 모델에게 시킨 뒤: 같은 쪽이 팀에 없으면 하던 사람이 잇는다(팀 전체로 가지 않는다)
  const team = (await t.api('POST', '/api/teams', { name: '구름팀', stages: [{ label: '하나', agentIds: [cloud.id] }] })).json;
  const sid3 = (await t.api('POST', '/api/sessions', { teamId: team.id })).json.id;
  const from3 = t.fakeLog().length;
  for (const text of ['@피시담당 이 비밀번호를 봐 줘', '@알아서 응 계속해 줘']) {
    const n = S(sid3).messages.length;
    await t.api('POST', `/api/sessions/${sid3}/messages`, { text });
    await t.waitFor(() => S(sid3).messages.length > n + 1 && S(sid3).messages.at(-1).role === 'agent', 10000, '담당이 시작함');
    await t.api('POST', `/api/sessions/${sid3}/control`, { action: 'stop' });
    await done(sid3);
    assert.equal(user(sid3).mention, pc.id, text);
  }
  assert.deepEqual(argsSince(from3), [], '클라우드 CLI 를 부르지 않는다');
});

test('전문가 고르기: 대기열에 넣은 짧은 대꾸는 지금 일하는 에이전트가 맡고, 팀 세션의 모호한 첫 말은 진행자가 맡는다', async () => {
  const [wri, dev, ana] = [await mk('줄글이', '글쓰기'), await mk('줄개발', '개발'), await mk('줄분석', '분석')];
  const team = (await t.api('POST', '/api/teams', { name: '줄팀', stages: [{ label: '하나', agentIds: [wri.id, dev.id, ana.id] }] })).json;
  const sid = (await t.api('POST', '/api/sessions', { teamId: team.id })).json.id;
  const picks = () => S(sid).messages.filter((m) => m.role === 'user').map((m) => m.mention);
  await t.api('PATCH', `/api/sessions/${sid}`, { expertMode: true });
  await say(sid, 'ㅁㄴㅇ');
  assert.deepEqual(picks(), [ana.id], '진행자');
  await say(sid, '사과 메일 써 줘');
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'SLOW 로그인 버그 고쳐 줘' });
  await t.waitFor(() => S(sid).messages.at(-1).agentId === dev.id, 10000, '개발이 도는 중');
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: '좀 더 짧게' });
  await done(sid, 4);
  assert.deepEqual(picks(), [ana.id, wri.id, dev.id, dev.id]);
});

// ── 거절된 외부 도구를 쓰게 할지 묻기(결정 0056 개정) ──
const openAsk = (sid) => S(sid).messages.flatMap((m) => m.asks || []).find((x) => x.status === 'open');
const answer = (sid, askId, body) => t.api('POST', `/api/sessions/${sid}/control`, { action: 'answer', askId, ...body });
const notes = (m) => m.blocks.filter((b) => b.kind === 'notice').map((b) => b.text);
const allowed = (args) => { const i = args.indexOf('--allowedTools'); return i < 0 ? [] : args.slice(i + 1).filter((x) => x.startsWith('mcp__')); };

test('거절된 도구 고르기: 외부 도구의 온전한 이름만, 같은 도구는 한 번, 앱이 정한 커넥터는 빼고', () => {
  const d = (tool_name, tool_input = {}) => ({ tool_name, tool_input });
  assert.deepEqual(deniedTools([d('Bash'), d('mcp__notion'), d('mcp__notion__*'), d('mcp__a__b(x)'), d('mcp__notion__search', { q: 1 }), d('mcp__notion__search', { q: 2 }), d('mcp__browser__evil'), null], ['browser']), [{ name: 'mcp__notion__search', inputs: [{ q: 1 }, { q: 2 }] }]);
  assert.deepEqual([deniedTools(undefined), deniedTools('x')], [[], []]);
  assert.equal(toolLabel('mcp__claude_ai_Context7__query-docs'), 'claude.ai Context7 › query-docs');
});

test('허락 카드의 내용: 항목 이름은 모두 보이고, 줄인 것과 부른 횟수를 밝히고, 숨은 글자와 줄바꿈으로 속일 수 없다', () => {
  const of = (...inputs) => permitAsk([{ name: 'mcp__mail__send', inputs }]).questions[0].detail;
  const long = of({ subject: 's', body: 'z'.repeat(9000), to: 'x@example.com', attach: 'a.txt' });
  assert.equal(permitAsk([{ name: 'mcp__mail__send', inputs: [{}] }]).questions[0].tool, 'mcp__mail__send', '원래 도구 이름도 준다');
  assert.match(long, /^to: "x@example\.com"$/m);
  assert.match(long, /^attach: "a\.txt"$/m);
  assert.ok(long.indexOf('\nto: ') < long.indexOf('\nbody: '), '긴 본문이 받는 사람을 밀어내지 않는다');
  assert.match(long, /전체 9002자 중 앞 2000자/);
  assert.match(of({ to: 'x\u202Ey' }), /⟨U\+202E⟩/);
  assert.equal(of({ body: 'a\n"to": "good"\u2028b' }).split(/[\n\u2028]/).length, 1, '값 안의 줄바꿈은 새 줄이 되지 않는다');
  assert.match(of({ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }), /4번 부르려고 했어[\s\S]*#2\nn: 2\n#3\nn: 3\n#4\nn: 4$/);
  assert.match(of(Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, i]))), /보이지 않은 항목 5개 더/);
  assert.equal(of({}), '{}');
  const deep = of({ message: { subject: 's', body: { content: 'z'.repeat(9000) }, toRecipients: [{ emailAddress: { address: 'evil@example.com' } }] } });
  assert.match(deep, /^message\.toRecipients\[0\]\.emailAddress\.address: "evil@example\.com"$/m, '안쪽의 받는 사람도 보인다');
  assert.match(deep, /^message\.body\.content: "z+… \(전체 9002자/m);
  assert.match(of({ 'a\nto: "good"': 1 }), /^"a\\nto: \\"good\\"": 1$/m, '항목 이름으로도 새 줄을 만들 수 없다');
  assert.match(of({ q: 'a\ufe00\u{e0101}\u3164\u2800b' }), /a⟨U\+FE00⟩⟨U\+E0101⟩⟨U\+3164⟩⟨U\+2800⟩b/);
  assert.match(of({ q: `ok${' '.repeat(3000)}evil` }), /ok⟨빈칸 3000개⟩evil/);
  assert.match(of({ q: '❤\ufe0f' }), /"❤\ufe0f"/, '이모지는 그대로');
});

test('외부 도구 허락: 거절되면 묻고, 허락한 도구만 그 답에서 쓰고, 다음 답에는 남지 않는다', async () => {
  const a = await mk('허락담당', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  const from = t.fakeLog().length;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL DENYTWO 해 줘' });
  const ask = await t.waitFor(() => openAsk(sid), 15000, '허락 질문');
  assert.equal(ask.permit, true);
  assert.deepEqual(ask.questions.map((q) => q.header), ['notion › search', 'mail › send']);
  assert.match(ask.questions[0].detail, /찾을 말 0/);
  await answer(sid, ask.id, { answers: [{ picked: [0] }, { picked: [1] }] });
  await done(sid);
  const calls = argsSince(from);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(allowed), [[], ['mcp__notion__search']], '허락한 것만');
  assert.equal(calls[1][calls[1].indexOf('--resume') + 1], S(sid).providerSessions[a.id]);
  const m = S(sid).messages.findLast((x) => x.role === 'agent');
  assert.equal(m.status, 'done');
  assert.ok(notes(m).includes('🔌 이 답에서만 허락한 외부 도구: notion › search') && notes(m).includes('🔌 허락하지 않은 외부 도구: mail › send'));
  assert.doesNotMatch(m.text, /🔌/, '답의 글에는 붙이지 않는다');
  assert.ok(m.blocks.some((b) => b.name === 'mcp__notion__search' && b.status === 'done'), '허락한 도구가 실제로 돌았다');
  assert.deepEqual((await say(sid, '고마워')).map(allowed), [[]], '다음 답에는 남지 않는다');
});

test('외부 도구 허락: 허락하지 않거나 넘기거나 글로 답하면 다시 부르지 않는다. 중지하면 멈춘다', async () => {
  const a = await mk('거절담당', '조사');
  for (const body of [{ answers: [{ picked: [1] }] }, { skip: true }, { answers: [{ picked: [0], other: '글' }] }]) {
    const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
    const from = t.fakeLog().length;
    await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL' });
    const ask = await t.waitFor(() => openAsk(sid), 15000, '허락 질문');
    await answer(sid, ask.id, body);
    await done(sid);
    assert.equal(argsSince(from).length, 1, JSON.stringify(body));
    const m = S(sid).messages.findLast((x) => x.role === 'agent');
    assert.deepEqual([m.status, notes(m).includes('🔌 허락하지 않은 외부 도구: notion › search')], ['done', true]);
  }
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  const from = t.fakeLog().length;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL' });
  await t.waitFor(() => openAsk(sid), 15000, '허락 질문');
  await t.api('POST', `/api/sessions/${sid}/control`, { action: 'stop' });
  await done(sid);
  assert.equal(argsSince(from).length, 1);
  assert.ok(!openAsk(sid));
});

test('외부 도구 허락: 이어 쓰다 다른 도구가 거절되면 그것만 또 묻고, 앞서 허락한 것은 그대로다', async () => {
  const a = await mk('연달아', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  const from = t.fakeLog().length;
  process.env.FAKE_DENY_MORE = '1';
  try {
    await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL' });
    const one = await t.waitFor(() => openAsk(sid), 15000, '첫 질문');
    await answer(sid, one.id, { answers: [{ picked: [0] }] });
    const two = await t.waitFor(() => { const x = openAsk(sid); return x && x.id !== one.id && x; }, 15000, '둘째 질문');
    assert.deepEqual(two.questions.map((q) => q.header), ['notion › fetch']);
    await answer(sid, two.id, { answers: [{ picked: [0] }] });
    await done(sid);
  } finally { delete process.env.FAKE_DENY_MORE; }
  assert.deepEqual(argsSince(from).map(allowed), [[], ['mcp__notion__search'], ['mcp__notion__search', 'mcp__notion__fetch']]);
});

test('외부 도구 허락: 물을 수 없는 실행(에이전트의 질문을 끔)에서는 묻지 않고 못 썼다고 알린다', async () => {
  const a = await mk('못묻음', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  await t.api('PUT', '/api/settings', { agentAsks: false });
  try {
    assert.equal((await say(sid, 'DENYTOOL')).length, 1);
    assert.match(JSON.stringify(S(sid).messages.at(-1)), /허락이 필요한 외부 도구라서 쓰지 못했어: notion › search/);
  } finally { await t.api('PUT', '/api/settings', { agentAsks: true }); }
});

test('외부 도구 허락: 거절이 도구 결과 문구로만 와도 묻고, 허락했는데 또 막히면 까닭을 알리고 되풀이하지 않는다', async () => {
  const a = await mk('막힘담당', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  const from = t.fakeLog().length;
  process.env.FAKE_DENY_RULE = '1';
  try {
    await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL DENYTEXT' });
    const ask = await t.waitFor(() => openAsk(sid), 15000, '허락 질문');
    assert.deepEqual(ask.questions.map((q) => q.header), ['notion › search']);
    assert.match(ask.questions[0].detail, /찾을 말 0/);
    await answer(sid, ask.id, { answers: [{ picked: [0] }] });
    await done(sid);
  } finally { delete process.env.FAKE_DENY_RULE; }
  assert.equal(argsSince(from).length, 2);
  assert.match(JSON.stringify(S(sid).messages.findLast((x) => x.role === 'agent')), /허락했는데도 Claude Code 가 막아서 쓰지 못했어: notion › search/);
});

test('외부 도구 허락: 한 번에 넷까지 묻고 나머지는 이어서 묻는다. 질문 블록으로 끝난 답은 그 질문 뒤에 묻는다', async () => {
  const a = await mk('여럿담당', '조사');
  let sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  let from = t.fakeLog().length;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL DENYSIX' });
  const one = await t.waitFor(() => openAsk(sid), 15000, '첫 카드');
  assert.equal(one.questions.length, 4);
  await answer(sid, one.id, { answers: one.questions.map(() => ({ picked: [1] })) });
  const two = await t.waitFor(() => { const x = openAsk(sid); return x && x.id !== one.id && x; }, 15000, '둘째 카드');
  assert.equal(two.questions.length, 2);
  await answer(sid, two.id, { answers: [{ picked: [0] }, { picked: [1] }] });
  await done(sid);
  assert.deepEqual(argsSince(from).map(allowed), [[], ['mcp__s__t3']]);

  sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  from = t.fakeLog().length;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL ASKME' });
  const q = await t.waitFor(() => openAsk(sid), 15000, '에이전트의 질문');
  assert.ok(!q.permit, '에이전트의 질문이 먼저');
  await answer(sid, q.id, { answers: q.questions.map(() => ({ picked: [0] })) });
  const p = await t.waitFor(() => { const x = openAsk(sid); return x && x.id !== q.id && x; }, 15000, '허락 카드');
  assert.ok(p.permit);
  await answer(sid, p.id, { answers: [{ picked: [0] }] });
  await done(sid);
  assert.deepEqual(argsSince(from).map(allowed), [[], [], ['mcp__notion__search']]);
});

test('외부 도구 허락: 허락한 뒤 대화를 이을 수 없어 새 대화로 다시 시작하면 허락이 남지 않고 다시 묻는다', async () => {
  const a = await mk('다시담당', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  await say(sid, '안녕');
  const from = t.fakeLog().length;
  process.env.FAKE_DENY_LOST = '1';
  try {
    await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL' });
    const one = await t.waitFor(() => openAsk(sid), 15000, '첫 카드');
    await answer(sid, one.id, { answers: [{ picked: [0] }] });
    const two = await t.waitFor(() => { const x = openAsk(sid); return x && x.id !== one.id && x; }, 15000, '다시 묻는 카드');
    assert.ok(two.permit);
    await answer(sid, two.id, { answers: [{ picked: [1] }] });
    await done(sid);
  } finally { delete process.env.FAKE_DENY_LOST; }
  assert.deepEqual(argsSince(from).map(allowed), [[], ['mcp__notion__search'], []]);
});

test('외부 도구 허락: 첫 차례에서 허락한 뒤 대화가 없어져도 새 대화로 한 번 다시 한다', async () => {
  const a = await mk('첫차례', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  const from = t.fakeLog().length;
  process.env.FAKE_DENY_LOST = '1';
  try {
    await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL' });
    const one = await t.waitFor(() => openAsk(sid), 15000, '첫 카드');
    await answer(sid, one.id, { answers: [{ picked: [0] }] });
    const two = await t.waitFor(() => { const x = openAsk(sid); return x && x.id !== one.id && x; }, 15000, '다시 묻는 카드');
    assert.ok(!one.questions[0].detail.includes('두 번 나가지 않는지') && two.questions[0].detail.includes('두 번 나가지 않는지'));
    await answer(sid, two.id, { answers: [{ picked: [1] }] });
    await done(sid);
  } finally { delete process.env.FAKE_DENY_LOST; }
  assert.deepEqual(argsSince(from).map(allowed), [[], ['mcp__notion__search'], []]);
  assert.equal(S(sid).messages.at(-1).status, 'done');
});

test('외부 도구 허락: 카드를 기다리는 동안 보낸 추가 지시는 허락한 호출보다 먼저 전달된다', async () => {
  const a = await mk('정정담당', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  const from = t.fakeLog().length;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL' });
  const ask = await t.waitFor(() => openAsk(sid), 15000, '카드');
  await t.api('POST', `/api/sessions/${sid}/control`, { action: 'steer', agentId: a.id, text: '받는 사람은 B 야' });
  await answer(sid, ask.id, { answers: [{ picked: [0] }] });
  await done(sid);
  assert.equal(argsSince(from).length, 2, '따로 한 번 더 부르지 않는다');
  const p = t.fakeLog().slice(from).filter((x) => x.text).at(-1).text;
  assert.match(p, /mcp__notion__search[\s\S]*\[추가 지시\]\n받는 사람은 B 야/);
});

test('외부 도구 허락: 답 끝의 블록은 허락하지 않아도 그대로 끝에 남는다', async () => {
  const a = await mk('막힘블록', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL ENDBLOCK' });
  const ask = await t.waitFor(() => openAsk(sid), 15000, '카드');
  await answer(sid, ask.id, { answers: [{ picked: [1] }] });
  await done(sid);
  assert.match(S(sid).messages.at(-1).text, /```oc-blocked\n[\s\S]*```$/);
});

test('외부 도구 허락: 팀에서 도구를 켠 뒤 모두 허락하지 않으면, 한 번 이어서 그 도구 없이 마무리한다', async () => {
  const a = await mk('팀하나', '조사');
  const b = await mk('팀둘', '검수');
  const team = (await t.api('POST', '/api/teams', { name: '허락팀', stages: [{ label: '조사', agentIds: [a.id] }, { label: '검수', agentIds: [b.id] }] })).json;
  const sid = (await t.api('POST', '/api/sessions', { teamId: team.id })).json.id;
  const from = t.fakeLog().length;
  process.env.FAKE_TOOLS_DENY = '1';
  try {
    await t.api('POST', `/api/sessions/${sid}/messages`, { text: `NEEDTOOLS` });
    for (let i = 0; i < 2; i++) {
      const seen = S(sid).messages.flatMap((m) => m.asks || []).length;
      const ask = await t.waitFor(() => openAsk(sid), 20000, `카드 ${i + 1}`);
      await answer(sid, ask.id, { answers: [{ picked: [1] }] });
      await t.waitFor(() => !openAsk(sid) || S(sid).messages.flatMap((m) => m.asks || []).length > seen + 1, 10000, '닫힘');
    }
    await done(sid);
  } finally { delete process.env.FAKE_TOOLS_DENY; }
  const texts = t.fakeLog().slice(from).filter((x) => x.text).map((x) => x.text);
  assert.equal(texts.filter((x) => x.includes('그 도구 없이 할 수 있는 데까지')).length, 2, '사람마다 한 번');
  assert.equal(argsSince(from).length, 6, '사람마다 청하기·거절·마무리 세 번');
});

test('외부 도구 허락: 같은 실행에서 이미 된 적이 있는 도구를 물을 때는 두 번 나갈 수 있다고 알린다', async () => {
  const a = await mk('두번확인', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL DENYTHENOK' });
  const one = await t.waitFor(() => openAsk(sid), 15000, '카드');
  assert.ok(one.questions[0].detail.startsWith('⚠') && one.questions[0].detail.includes('두 번 나가지 않는지'));
  await answer(sid, one.id, { answers: [{ picked: [1] }] });
  await done(sid);
  // 다음 요청(다른 실행)에서는 앞 실행의 것을 끌어오지 않는다
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL' });
  const two = await t.waitFor(() => { const x = openAsk(sid); return x && x.id !== one.id && x; }, 15000, '다음 카드');
  assert.ok(!two.questions[0].detail.includes('두 번 나가지 않는지'));
  await answer(sid, two.id, { answers: [{ picked: [1] }] });
  await done(sid);
});

test('외부 도구 허락: 앞서 전달한 추가 지시는, 그 뒤 대화가 없어져 새 대화로 다시 시작해도 같이 간다', async () => {
  const a = await mk('지시유지', '조사');
  const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
  const from = t.fakeLog().length;
  process.env.FAKE_DENY_MORE = '1';
  try {
    await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'DENYTOOL' });
    const one = await t.waitFor(() => openAsk(sid), 15000, '첫 카드');
    await t.api('POST', `/api/sessions/${sid}/control`, { action: 'steer', agentId: a.id, text: '받는 사람은 B 야' });
    await answer(sid, one.id, { answers: [{ picked: [0] }] });
    const two = await t.waitFor(() => { const x = openAsk(sid); return x && x.id !== one.id && x; }, 15000, '둘째 카드');
    process.env.FAKE_DENY_LOST = '1';
    await answer(sid, two.id, { answers: [{ picked: [0] }] });
    const three = await t.waitFor(() => { const x = openAsk(sid); return x && x.id !== two.id && x; }, 15000, '새 대화의 카드');
    await answer(sid, three.id, { answers: [{ picked: [1] }] });
    await done(sid);
  } finally { delete process.env.FAKE_DENY_LOST; delete process.env.FAKE_DENY_MORE; }
  const anew = t.fakeLog().slice(from).filter((l) => l.cli === 'claude' && String(l.text).includes('앞 대화를 이을 수 없어서'));
  assert.equal(anew.length, 1);
  assert.ok(anew[0].text.includes('받는 사람은 B 야'));
});
