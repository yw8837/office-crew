// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 작업 장면(결정 0060): 장면에 넘길 것(순수 함수), 기본 스킨 옮기기, 보안 머리말. 그림에는 실제 기록에 있는 것만 나와야 한다
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sceneView, sceneKind, toolKind, toolTarget, firstLine, activity, meetingTalk, actOf } from '../public/js/scene-view.js';
import { stageModel } from '../public/js/stage-model.js';
import { SKINS, resolveSkin } from '../public/js/office/skins.js';
import { Store } from '../server/store.js';
import { toolCategory } from '../server/providers/util.js';
import { startTestApp, tempDir } from './helpers.js';
import { dataDirs, ensureDirs } from '../server/config.js';

const dirsOf = (home) => { const d = dataDirs(home); ensureDirs(d); return d; };
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const agents = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: `이름${id}` }));
const stage = (label, agentIds, status, more = {}) => ({ label, agentIds, status, ...more });
const tool = (id, name, input, status = 'done', more = {}) => ({ id, kind: 'tool', name, input, status, ...more });
const msg = (id, agentId, stageIndex, blocks = [], more = {}) => ({ id, role: 'agent', agentId, runId: 'r', stageIndex, status: 'done', text: '', blocks, ...more });
const user = { id: 'u0', role: 'user', text: '가입 화면 고쳐 줘' };
const view = (run, { live = {}, messages = [user], mission = null, roleOf, ...more } = {}) => sceneView(stageModel({ run, live, mission, agents, ...more }), { messages, run, roleOf });
const running = (stages, at, more = {}) => ({ id: 'r', status: 'running', stageIndex: at, userMessageId: 'u0', stages, ...more });

test('사람의 일은 실제 상태대로만 그린다', () => {
  assert.equal(actOf({ st: null }), 'idle');
  assert.equal(actOf({ st: 'tool', tool: 'edit' }), 'write');
  assert.equal(actOf({ st: 'tool', tool: 'search' }), 'search');
  assert.equal(actOf({ st: 'tool', tool: 'other' }), 'tool', '모르는 도구를 명령 실행이나 글쓰기로 보이지 않는다');
  assert.equal(actOf({ st: 'meet', speaker: true }), 'talk');
  assert.equal(actOf({ st: 'meet' }), 'listen');
  assert.equal(actOf({ st: 'lead' }), 'hold', '진행자를 기다리는 건 내 차례가 아니다');
  assert.equal(actOf({ st: 'limit' }), 'paused');
  assert.equal(actOf({ st: '모르는 값' }), 'idle');
});

test('도구 종류는 서버가 사람 상태를 정하는 판정과 어긋나지 않는다', () => {
  const same = { searching: 'search', reading: 'read', running: 'run' };
  for (const name of ['WebSearch', 'WebFetch', 'mcp__x__y', 'Read', 'Grep', 'Glob', 'Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'TodoWrite', '검색', '명령 실행']) {
    const s = toolCategory(name);
    if (same[s]) assert.equal(toolKind(name), same[s], name);
    else assert.ok(['edit', 'other'].includes(toolKind(name)), name);
  }
  assert.equal(toolKind('Edit'), 'edit');
  assert.equal(toolKind('TodoWrite'), 'other', '할 일 목록 쓰기는 파일 고치기가 아니다');
});

test('무엇을 하는지: 파일은 이름만, 검색어와 명령은 첫 줄만, 없으면 빈 글', () => {
  assert.equal(toolTarget({ file_path: 'C:\\work\\secret-folder\\src\\signup.js' }), 'signup.js', '폴더 경로는 화면에 내지 않는다');
  assert.equal(toolTarget({ file_path: '/home/me/app/' }), 'app');
  assert.equal(toolTarget({ query: '가입 단추\n두 번 눌림' }), '가입 단추');
  assert.equal(toolTarget({ command: 'npm test   --  signup' }), 'npm test -- signup');
  assert.equal(toolTarget('그냥 글'), '그냥 글');
  assert.equal(toolTarget({ other: 1 }), '');
  assert.equal(toolTarget(null), '');
  assert.equal([...toolTarget({ query: '가'.repeat(100) })].length, 44);
});

test('말풍선에 담을 첫 줄: 코드 묶음과 머리 기호는 빼고, 숫자로 시작하는 말은 지키고, 쓰다 만 코드 묶음도 뺀다', () => {
  assert.equal(firstLine('## 의견\n오류 문구부터 보이게 하자.'), '오류 문구부터 보이게 하자.', '제목 줄은 말이 아니다');
  assert.equal(firstLine('## 의견'), '의견', '제목밖에 없으면 제목이라도');
  assert.equal(firstLine('```oc-asks\n{"a":1}\n```\n- **단추**도 같이 막자'), '단추도 같이 막자');
  assert.equal(firstLine('3개 파일만 고치면 돼'), '3개 파일만 고치면 돼');
  assert.equal(firstLine('1. 먼저 오류 문구'), '먼저 오류 문구');
  assert.equal(firstLine('좋아\n```js\nconst a ='), '좋아');
  assert.equal(firstLine('```js\nconst a ='), '');
  assert.equal(firstLine(''), '');
});

test('한 일은 이 실행·이 단계의 기록에서만 모으고, 하위 에이전트의 도구는 뺀다', () => {
  const run = running([stage('조사', ['a'], 'done'), stage('만들기', ['b'], 'running')], 1);
  const messages = [
    msg('old', 'b', 1, [tool('x', 'Edit', { file_path: 'old.js' })], { runId: '지난 실행' }),
    user,
    msg('other', 'b', 1, [tool('y', 'Edit', { file_path: 'other-run.js' })], { runId: '다른 실행' }),
    msg('m1', 'a', 0, [tool('t1', 'Read', { file_path: 'a.js' })]),
    msg('m2', 'b', 1, [tool('t2', 'Edit', { file_path: 'b.js' }), tool('t3', 'Bash', { command: 'npm test' }, 'running'), tool('t4', 'Read', { file_path: 'sub.js' }, 'done', { sub: true })]),
  ];
  const by = activity(messages, run, 1);
  assert.deepEqual(Object.keys(by), ['b']);
  assert.deepEqual(by.b.map((x) => [x.kind, x.target, x.status]), [['edit', 'b.js', 'done'], ['run', 'npm test', 'running']]);
  assert.deepEqual(activity(messages, null, 1), {}, '실행이 없으면 아무것도 없다');
  assert.ok(!JSON.stringify(by).includes('other-run.js'), '시작 글 뒤에 낀 다른 실행의 기록도 뺀다');
});

test('조사 장면: 지금 찾는 것과 다 본 자료가 기록 그대로 나온다. 기록이 없으면 비어 있다', () => {
  const run = running([stage('조사', ['a'], 'running'), stage('만들기', ['b'], 'pending')], 0);
  const messages = [user, msg('m1', 'a', 0, [tool('t1', 'Read', { file_path: 'signup.html' }), tool('t2', 'Grep', { pattern: 'onSubmit' }), tool('t3', 'WebSearch', { query: '두 번 눌림 막기' }, 'running')], { status: 'streaming' })];
  const v = view(run, { live: { a: { state: 'searching', tool: 'WebSearch' } }, messages });
  assert.equal(v.kind, 'research');
  assert.deepEqual(v.steps.map((s) => [s.label, s.state, s.on]), [['조사', 'run', true], ['만들기', 'todo', false]]);
  assert.equal(v.people[0].act, 'search');
  assert.equal(v.desks[0].now.target, '두 번 눌림 막기');
  assert.deepEqual(v.found.map((x) => x.target), ['signup.html', 'onSubmit']);
  assert.equal(v.foundN, 2);
  const empty = view(run, { live: { a: { state: 'thinking' } } });
  assert.deepEqual([empty.desks[0].items.length, empty.desks[0].now, empty.found.length], [0, null, 0], '꾸며 낸 검색어나 쪽지가 없다');
});

test('만들기 장면: 사람마다 방금 한 일 세 개. 명령을 돌리는 중인 사람만 터미널 모양', () => {
  const run = running([stage('만들기', ['a', 'b'], 'running')], 0);
  const messages = [user,
    msg('m1', 'a', 0, [tool('1', 'Read', { file_path: 'a.js' }), tool('2', 'Edit', { file_path: 'a.js' }), tool('3', 'Edit', { file_path: 'b.js' }), tool('4', 'Write', { file_path: 'c.js' }, 'running')]),
    msg('m2', 'b', 0, [tool('5', 'Bash', { command: 'npm test' }, 'running')])];
  const v = view(run, { live: { a: { state: 'tool', tool: 'Write' }, b: { state: 'running', tool: 'Bash' } }, messages });
  assert.equal(v.kind, 'build');
  assert.deepEqual(v.desks[0].items.map((x) => x.target), ['a.js', 'b.js', 'c.js']);
  assert.deepEqual(v.desks.map((d) => d.term), [false, true]);
  assert.deepEqual(v.people.map((p) => p.act), ['write', 'run']);
});

test('장면 종류: 회의·검수·일 카드는 단계 종류로, 그 밖은 단계 이름과 맡은 사람의 역할로', () => {
  assert.equal(sceneKind({ label: '아무 이름', isMeeting: true, people: [] }), 'meet');
  assert.equal(sceneKind({ label: '판정', mission: 'review', people: [] }), 'review');
  assert.equal(sceneKind({ label: '일', mission: 'cards', people: [] }), 'build');
  assert.equal(sceneKind({ label: 'Research', people: [] }), 'research');
  assert.equal(sceneKind({ label: '1단계', people: [{ id: 'a' }, { id: 'b' }] }, (id) => ({ a: '코드 리뷰', b: '검수' }[id])), 'review');
  assert.equal(sceneKind({ label: '1단계', people: [{ id: 'a' }] }, () => '번역'), 'work');
  assert.equal(sceneKind(null), 'rest');
});

test('회의 장면: 방금 끝난 말 하나와 지금 쓰는 사람의 점 세 개. 결론이 나면 결론만', () => {
  const meetNow = { phase: 'turn', round: 1, rounds: 2, speakerId: 'c' };
  const run = running([stage('회의', ['a', 'b', 'c'], 'running', { meeting: { chairId: 'a' }, meetingNow: meetNow })], 0);
  const mt = { phase: 'turn', round: 1, rounds: 2 };
  const messages = [user, msg('m1', 'a', 0, [], { meeting: mt, text: '무엇부터 고칠까?' }), msg('m2', 'b', 0, [], { meeting: mt, text: '오류 문구부터 보이게 하자' }), msg('m3', 'c', 0, [], { meeting: mt, text: '단추', status: 'streaming' })];
  const v = view(run, { live: { c: { state: 'typing' } }, messages });
  assert.equal(v.kind, 'meet');
  assert.deepEqual(v.bubbles.map((b) => [b.agentId, b.text, b.live]), [['c', '', true], ['b', '오류 문구부터 보이게 하자', false]], '쓰는 중인 글 조각은 띄우지 않는다');
  assert.equal(v.people.find((p) => p.id === 'c').act, 'talk');
  assert.equal(v.conclusion, '');
  assert.deepEqual(meetingTalk(messages, run, 0).map((x) => x.agentId), ['a', 'b', 'c']);
  const end = view(running([stage('회의', ['a', 'b', 'c'], 'running', { meeting: { chairId: 'a' }, meetingNow: { phase: 'conclude', round: 2, rounds: 2, speakerId: 'a' } })], 0),
    { messages: [...messages.slice(0, 3), msg('m9', 'a', 0, [], { meeting: { phase: 'conclude', round: 2, rounds: 2 }, text: '**결론**: 오류 문구 먼저' })] });
  assert.equal(end.conclusion, '결론: 오류 문구 먼저');
  assert.deepEqual(end.bubbles, [], '결론이 난 뒤에는 앞사람 말풍선을 같이 띄우지 않는다');
});

test('확인 장면: 기준과 판정이 그대로 나오고, 모두 통과해야 도장이 찍힌다', () => {
  const crit = (id, status) => ({ id, text: `기준 ${id}`, status });
  const mission = (cs) => ({ id: 'ms', status: 'active', goal: '목표', criteria: cs, cards: [] });
  const stages = [stage('만들기', ['a'], 'done'), stage('검수', ['b'], 'running', { mission: 'review' })];
  const checking = view(running(stages, 1, { missionId: 'ms' }), { mission: mission([crit('C1', 'open'), crit('C2', 'open')]) });
  assert.equal(checking.kind, 'review');
  assert.deepEqual([checking.checking, checking.stamp, checking.crits.map((c) => c.verdict)], [true, null, ['check', 'check']]);
  const wait = (cs) => view({ id: 'r', status: 'waiting', stageIndex: 1, missionId: 'ms', userMessageId: 'u0', hold: { reason: 'approve', stageIndex: 1 }, stages: [stages[0], { ...stages[1], status: 'done' }] }, { mission: mission(cs) });
  assert.equal(wait([crit('C1', 'pass'), crit('C2', 'fail')]).stamp, null, '하나라도 걸리면 도장을 찍지 않는다');
  assert.equal(wait([crit('C1', 'pass'), crit('C2', 'pass')]).stamp, 'pass');
  const asked = view({ id: 'r', status: 'waiting', stageIndex: 1, missionId: 'ms', userMessageId: 'u0', hold: { reason: 'approve', stageIndex: 1 }, stages: [stages[0], { ...stages[1], status: 'review' }] }, { mission: mission([crit('C1', 'pass'), crit('C2', 'pass')]) });
  assert.deepEqual([asked.steps.find((x) => x.on).state, asked.stamp], ['wait', 'pass'], '판정을 마치고 승인을 기다릴 때도 도장이 보인다');
  const many = view(running(stages, 1, { missionId: 'ms' }), { mission: mission(Array.from({ length: 8 }, (_, i) => crit(`C${i}`, 'open'))) });
  assert.deepEqual([many.crits.length, many.critMore], [5, 3]);
});

test('내 차례·오류는 띠로 한 번 더 보이고, 쉬는 중과 끝난 뒤에는 팀이 한 줄로 선다', () => {
  const err = view({ id: 'r', status: 'waiting', stageIndex: 0, userMessageId: 'u0', hold: { reason: 'error', stageIndex: 0, message: 'x' }, stages: [stage('만들기', ['a'], 'error')] }, { live: { a: { state: 'error' } } });
  assert.equal(err.banner.cls, 'err');
  assert.equal(err.people[0].act, 'error');
  const idle = sceneView(stageModel({ run: null, live: {}, agents, team: { id: 't', name: '팀', stages: [{ id: 's1', label: '조사', agentIds: ['a'] }, { id: 's2', label: '만들기', agentIds: ['a', 'b'] }] } }));
  assert.equal(idle.kind, 'rest');
  assert.deepEqual(idle.people.map((p) => [p.id, p.act]), [['a', 'idle'], ['b', 'idle']], '같은 사람은 한 번만');
  assert.equal(idle.stamp, null);
  const done = view({ id: 'r', status: 'done', endedAt: 1, stageIndex: 0, userMessageId: 'u0', stages: [stage('만들기', ['a'], 'done')] }, { request: '가입 화면 고쳐 줘' });
  assert.deepEqual([done.kind, done.stamp, done.stampText, done.people[0].act], ['rest', 'pass', '끝', 'done'], '검수 없이 끝난 일의 도장은 "끝"이다');
  const stopped = view({ id: 'r', status: 'stopped', endedAt: 1, stageIndex: 0, userMessageId: 'u0', stages: [stage('만들기', ['a'], 'stopped')] }, { request: '가입 화면 고쳐 줘' });
  assert.deepEqual([stopped.stamp, stopped.people[0].act], [null, 'idle'], '중지된 일에는 도장도 환호도 없다');
});

test('단계가 바뀌면 장면을 새로 짜고, 같은 단계 안에서는 그대로 둔다', () => {
  const stages = [stage('조사', ['a'], 'running'), stage('만들기', ['b'], 'pending')];
  const k1 = view(running(stages, 0), { live: { a: { state: 'thinking' } } }).key;
  const k2 = view(running(stages, 0), { live: { a: { state: 'typing' } } }).key;
  const k3 = view(running([{ ...stages[0], status: 'done' }, { ...stages[1], status: 'running' }], 1)).key;
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  assert.notEqual(k1, view({ ...running(stages, 0), id: 'r2' }).key, '다음 실행은 새 장면이다');
});

const eight = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map((id) => ({ id, name: `이름${id}` }));

test('찾는 말이 폴더보다 먼저고, 열쇠 꼴·주소의 물음표 뒤·명령 속 절대 경로의 폴더는 카드에 내지 않는다', () => {
  assert.equal(toolTarget({ pattern: 'onSubmit', path: 'D:/work/client' }), 'onSubmit', 'Grep 에 폴더를 같이 줘도 찾는 말이 나온다');
  assert.equal(toolTarget({ path: 'src/app' }), 'app');
  assert.equal(toolTarget({ command: 'cat /srv/client/notes.md' }), 'cat notes.md');
  assert.equal(toolTarget({ command: 'cd D:\\work\\proj && npm test' }), 'cd proj && npm test');
  assert.equal(toolTarget({ command: 'git diff origin/main -- src/a.js' }), 'git diff origin/main -- src/a.js', '상대 경로와 가지 이름은 그대로 둔다');
  assert.equal(toolTarget({ url: 'https://example.com/a/b?token=abc#x' }), 'https://example.com/a/b');
  assert.doesNotMatch(toolTarget({ command: 'curl -H "Authorization: Bearer sk-live-abc123456789" https://api.example.com/v1' }, 200), /sk-live|abc123456789/);
  assert.doesNotMatch(toolTarget({ command: 'API_KEY=abcd1234 node run.js' }), /abcd1234/);
  assert.doesNotMatch(toolTarget({ command: `node x.js ${'a1B2'.repeat(10)}` }), /a1B2a1B2/, '길고 뜻 모를 글자열은 가린다');
  assert.ok([...toolTarget({ command: '가 '.repeat(50000) })].length <= 44, '아주 긴 입력도 앞만 보고 자른다');
});

test('다시 연 회의의 옛 결론은 지금 결론이 아니고, 끊긴 말은 한 말이 아니고, 쓰는 사람은 모두 점으로 보인다', () => {
  const mt = { phase: 'turn', round: 1, rounds: 1 };
  const meet = (ids, now) => running([stage('회의', ids, 'running', { meeting: { chairId: ids[0] }, meetingNow: now })], 0);
  const run = meet(['a', 'b', 'c'], { ...mt, speakerId: 'c' });
  const old = [msg('m1', 'b', 0, [], { meeting: mt, text: '옛 의견' }), msg('m2', 'a', 0, [], { meeting: { ...mt, phase: 'conclude' }, text: '옛 결론' })];
  const again = view(run, { messages: [user, ...old, msg('m3', 'b', 0, [], { meeting: mt, text: '새 의견' }), msg('m4', 'c', 0, [], { meeting: mt, text: '쓰는', status: 'streaming' })] });
  assert.equal(again.conclusion, '', '뒤에 말이 더 있으면 옛 결론을 띄우지 않는다');
  assert.deepEqual(again.bubbles.map((b) => [b.agentId, b.text]), [['c', ''], ['b', '새 의견']]);
  const cut = view(run, { messages: [user, msg('m1', 'b', 0, [], { meeting: mt, text: '끝까지 한 말' }), msg('m2', 'c', 0, [], { meeting: mt, text: '끊긴 조', status: 'error' })] });
  assert.deepEqual(cut.bubbles.map((b) => b.text), ['끝까지 한 말'], '오류로 끊긴 조각은 말풍선에 넣지 않는다');
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const all = view(meet(ids, { phase: 'opinion', round: 1, rounds: 1 }), { agents: eight, messages: [user, ...ids.map((id) => msg(`o${id}`, id, 0, [], { meeting: { ...mt, phase: 'opinion' }, text: '', status: 'streaming' }))] });
  assert.deepEqual(all.bubbles.map((b) => [b.agentId, b.live]), ids.map((id) => [id, true]), '여섯이 같이 쓰면 여섯 모두');
});

test('자리 수: 회의는 여덟, 확인은 셋, 그 밖은 넷까지 보이고 나머지는 이름과 함께 센다', () => {
  const nine = eight.map((a) => a.id);
  const meet = view(running([stage('회의', nine, 'running', { meeting: { chairId: 'a' }, meetingNow: { phase: 'opinion', round: 1, rounds: 1 } })], 0), { agents: eight });
  assert.deepEqual([meet.people.length, meet.more, meet.moreNames.length], [8, 1, 1]);
  const crit = [{ id: 'C1', text: '기준', status: 'open' }];
  const review = view(running([stage('검수', nine.slice(0, 4), 'running', { mission: 'review' })], 0, { missionId: 'ms' }), { agents: eight, mission: { id: 'ms', status: 'active', goal: '목표', criteria: crit, cards: [] } });
  assert.deepEqual([review.kind, review.people.length, review.more], ['review', 3, 1]);
  const build = view(running([stage('만들기', nine.slice(0, 6), 'running')], 0), { agents: eight });
  assert.deepEqual([build.people.length, build.more, build.desks.length], [4, 2, 4]);
});

test('끊김·한도·일시정지는 숨기지 않고, 조사하러 간 사람은 자리를 비운 것으로 나온다', () => {
  const stages = [stage('만들기', ['a'], 'running')];
  assert.equal(view(running(stages, 0), { conn: 'lost' }).banner.cls, 'off');
  const quota = view({ id: 'r', status: 'waiting', stageIndex: 0, userMessageId: 'u0', hold: { reason: 'mission', kind: 'quota', stageIndex: 0, autoAt: Date.now() + 60000, who: [{ agentId: 'a', name: '이름a' }] }, stages }, { live: { a: { state: 'paused' } } });
  assert.ok(['lim', 'me'].includes(quota.banner.cls), '한도로 멈춘 일에는 띠가 있다');
  const paused = view({ ...running(stages, 0), status: 'paused' });
  assert.deepEqual([paused.title, paused.banner.cls], ['일시정지됨', 'me'], '일시정지인데 "만드는 중"이라고 하지 않는다');
  const away = view(running([stage('회의', ['a', 'b'], 'running', { meeting: { chairId: 'a' }, meetingNow: { phase: 'research', round: 1, rounds: 1, speakerId: 'b' } })], 0));
  assert.equal(away.people.find((p) => p.id === 'b').away, true);
});

test('본 자료는 같은 것을 한 번만 세고, 무언가를 만들거나 바꾸는 도구는 세지 않는다', () => {
  const run = running([stage('조사', ['a'], 'running')], 0);
  const messages = [user, msg('m1', 'a', 0, [tool('1', 'Read', { file_path: 'a.js' }), tool('2', 'Read', { file_path: 'a.js' }), tool('3', 'mcp__github__create_issue', { path: 'issue' }), tool('4', 'mcp__docs__search', { query: '결제' }), tool('5', 'Read', { file_path: 'a.js' })])];
  const v = view(run, { messages });
  assert.deepEqual([v.found.map((x) => x.target), v.foundN], [['결제', 'a.js'], 2]);
  const found = (...list) => view(run, { messages: [user, msg('m1', 'a', 0, list.map(([name, input], i) => tool(String(i), name, input)))] }).foundN;
  assert.equal(found(['Read', { file_path: '/w/a/index.js' }], ['Read', { file_path: '/w/b/index.js' }], ['Read', { file_path: '/w/a/index.js' }]), 2, '이름만 같은 다른 파일은 따로 센다');
  assert.equal(found(['mcp__linear__save_issue', { description: '버그' }], ['mcp__supabase__execute_sql', { query: 'DELETE FROM a' }], ['mcp__gmail__reply', { query: 'x' }], ['mcp__n__notion-create-pages', { query: 'y' }], ['mcp__n__get_or_create_page', { query: 'z' }], ['mcp__n__find_and_replace', { query: 'w' }], ['mcp__n__search_replace', { query: 'w' }]), 0, '바꾸는 MCP 도구는 본 자료가 아니다');
  assert.equal(found(['mcp__postgres__query', { query: 'select 1' }], ['mcp__github__get_pull_request_comments', { query: 'pr' }], ['mcp__n__notion-search', { query: '회의록' }], ['mcp__x__getDesignSettings', { url: 'https://example.com/b' }]), 4, '이름 뒤쪽에 comment·set 이 있어도 읽는 도구다');
});

test('일 카드 단계는 카드 종류로 장면을 고르고, 단계 이름은 만들기 낱말을 먼저 본다. 되돌려서 고치는 회의 단계는 만들기다', () => {
  const cards = (...kinds) => ({ label: '일', mission: 'cards', cards: kinds.map((kind, i) => ({ id: `k${i}`, kind })), people: [] });
  assert.equal(sceneKind(cards('research', 'research')), 'research');
  assert.equal(sceneKind(cards('check')), 'review');
  assert.equal(sceneKind(cards('research', 'build')), 'build');
  assert.equal(sceneKind({ label: '검색 화면 만들기', people: [] }), 'build');
  assert.equal(sceneKind({ label: 'Build search page', people: [] }), 'build');
  assert.equal(sceneKind({ label: '검색', people: [] }), 'research');
  assert.equal(sceneKind({ label: '회의', mission: 'meeting', ret: { n: 1, of: 2 }, meeting: null, people: [] }), 'build');
  assert.equal(sceneKind({ label: '회의', mission: 'meeting', ret: { n: 1, of: 2 }, meeting: { label: '차례 1/2' }, people: [] }), 'meet');
  const mission = { id: 'ms', status: 'active', goal: '목표', criteria: [], cards: [{ id: 'k1', title: '자료 찾기', kind: 'research', ownerId: 'a', status: 'running' }] };
  const v = view(running([stage('일', ['a'], 'running', { mission: 'cards', cardIds: ['k1'] })], 0, { missionId: 'ms' }), { mission });
  assert.equal(v.kind, 'research', '목표 모드의 조사 카드도 조사 장면이다');
});

test('계속 일하기로 쉬는 동안은 쉬는 모습이고, 단계가 많은 일이 끝나도 앞 단계 사람이 빠지지 않는다', () => {
  const crit = [{ id: 'C1', text: '기준', status: 'pass' }];
  const rest = view(running([stage('검수', ['a'], 'done', { mission: 'review' })], 0, { missionId: 'ms', rest: { until: Date.now() + 60000 } }), { mission: { id: 'ms', status: 'active', goal: '목표', criteria: crit, cards: [] } });
  assert.deepEqual([rest.kind, rest.stamp], ['rest', null], '쉬는 동안 앞 목표의 통과 도장을 남기지 않는다');
  const ids = eight.slice(0, 8).map((a) => a.id);
  const done = view({ id: 'r', status: 'done', endedAt: 1, stageIndex: 7, userMessageId: 'u0', stages: ids.map((id, i) => stage(`단계 ${i + 1}`, [id], 'done')) }, { agents: eight, request: '긴 일' });
  assert.equal(done.people.length + done.more, 8);
});

test('기본 스킨: 새 폴더는 작업실, 옛 마을은 한 번만 옮기고, 다른 스킨과 다시 고른 마을은 그대로', () => {
  assert.equal(SKINS[0].id, 'workshop');
  assert.equal(resolveSkin('workshop').id, 'village', '옛 렌더러가 받으면 마을로 그린다');
  const open = (settings) => {
    const home = tempDir('oc-skin-');
    if (settings) { fs.writeFileSync(path.join(home, 'agents.json'), '[]'); fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify(settings)); }
    return { home, skin: new Store(dirsOf(home)).init().settings.skin };
  };
  assert.equal(open(null).skin, 'workshop');
  assert.equal(open({ skin: 'night' }).skin, 'night');
  const old = open({ skin: 'village' });
  assert.equal(old.skin, 'workshop');
  const f = path.join(old.home, 'settings.json');
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), skin: 'village' }));
  assert.equal(new Store(dirsOf(old.home)).init().settings.skin, 'village');
});

test('장면은 화면 기능만으로 그린다: 따로 만든 실행 파일이 없고, 보안 머리말은 eval 도 wasm 도 열지 않는다', async () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'engine')), false);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
  assert.deepEqual(['public', 'server', 'bin'].flatMap((d) => walk(path.join(ROOT, d))).filter((f) => /\.wasm$/i.test(f)), []);
  const app = await startTestApp();
  after(() => app.close().catch(() => {}));
  const csp = (await fetch(`${app.base}/`)).headers.get('content-security-policy');
  assert.doesNotMatch(csp, /unsafe-eval/);
  for (const f of ['js/scene-view.js', 'js/views/scenes.js']) assert.equal((await fetch(`${app.base}/${f}`)).status, 200, f);
});

test('열쇠·비밀번호는 이름 앞에 다른 말이 붙어도, 값만 뒤에 와도, 주소 안에 있어도 카드에 내지 않는다', () => {
  const cmd = (command) => toolTarget({ command }, 400);
  for (const c of ['OPENAI_API_KEY=hidden77 node run.js', 'DB_PASSWORD=hidden77 npm start', 'export GITHUB_TOKEN=hidden77', 'set CLIENT_SECRET=hidden77', '$env:NOTION_TOKEN="hidden77 x"; node a.js', 'STRIPE_KEY=hidden77 node a.js',
    'mysql -u root --password hidden77', 'mysql -uroot -phidden77 shop', 'curl -u kim:hidden77 https://api.example.com', 'psql postgres://kim:hidden77@localhost:5432/app', 'git clone https://kim:hidden77@github.com/a/b.git',
    'curl -H "X-Api-Key: hidden77" https://example.com', 'curl -H "Authorization: Basic hidden77" https://example.com', 'curl -d \'{"password":"hidden77"}\' https://example.com', 'curl -d "{\\"token\\":\\"hidden77\\"}" https://example.com', 'node a.js --api-key=hidden77', 'PASSWORD=true-hidden77 npm start', 'setx OPENAI_API_KEY "hidden77"', 'aws configure set aws_secret_access_key hidden77', 'npm config set //registry.example.com/:_authToken hidden77', 'curl -ukim:hidden77 https://example.com',
    'curl -sSu kim:hidden77 https://example.com', 'curl -fsSLukim:hidden77 https://example.com', 'curl -H "a: b;c" -sSu "kim:hidden77 hidden77" https://example.com', 'curl -d "user=a&pass=hidden77" https://example.com', 'setx DB_PASS hidden77', 'git config set http.password hidden77',
    'DB_PASS_PROD=hidden77 npm start', 'db_pass=1234hidden77 node a', 'setx PASS hidden77', 'npm config set smtp.pass hidden77', 'git config set credential.helper hidden77', 'node a.js --smtp_pass hidden77', 'keytool -storepass hidden77',
    'sshpass -P assword -p hidden77 ssh a@b', 'curl.exe -ukim:hidden77 https://example.com', 'curl -ua:hidden77 --next -uc:hidden77 https://example.com', 'curl -d a=1&b=2 -su kim:hidden77', 'curl -u \\"kim:hidden77\\" https://example.com', 'curl --proxy-user kim:hidden77 https://example.com',
    'curl --user kim:77hidden77 https://example.com', 'AUTHORIZATION=Custom a;hidden77', 'sshpass -f a -p hidden77 ssh x', 'pass=12,hidden77 x', 'AUTHORIZATION=Custom hidden77', 'printf "GET / HTTP/1.1\\nAuthorization: Custom a&hidden77"', 'podman login -p hidden77',
    'curl -H Authorization:hidden77 https://example.com', 'AUTHORIZATION="Digest a, hidden77" npm test', 'AUTHORIZATION=hidden77 npm test', 'sshpass -v -p hidden77 ssh a@b',
    'curl -su kim:hidden77 https://example.com', 'curl --user=kim:hidden77 https://example.com', 'docker login -u kim -p hidden77', 'redis-cli -a hidden77 ping', 'gh secret set TOKEN --body hidden77', 'node a.js --pass hidden77', 'curl -d \'{"pass":"hidden77"}\' https://example.com',
    'curl -H "Authorization: Digest a, b=hidden77" https://example.com', 'curl -H "Authorization: ApiKey hidden77" https://example.com', 'echo gsk_abcdefhidden77', 'bash -lc \'API_TOKEN=hidden77 npm test\'']) {
    assert.doesNotMatch(cmd(c), /hidden77/, c);
    assert.match(cmd(c), /••••/, c);
  }
  assert.equal(cmd('AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE aws s3 ls'), 'AWS_ACCESS_KEY_ID=•••• aws s3 ls');
  assert.equal(cmd('echo AKIAIOSFODNN7EXAMPLE'), 'echo ••••');
  assert.doesNotMatch(toolTarget({ pattern: 'sk-proj-abc123def456' }, 200), /abc123/, '찾는 말에서도 열쇠 꼴은 가린다');
  assert.doesNotMatch(cmd(`curl -H "X-Id: ${'3f2a9c1d4b'.repeat(4)}" https://git.example.com/a`), /3f2a9c1d4b3f/, 'git 명령이 아니면 40자리도 가린다');
  assert.doesNotMatch(toolTarget({ url: 'https://hooks.slack.com/services/T0/B0/abc123' }, 200), /abc123/);
});

test('긴 이름·커밋 번호·보통 낱말은 가리지 않고, 찾는 말의 주소는 줄이지 않는다', () => {
  const same = (key, list) => { for (const v of list) assert.equal(toolTarget({ [key]: v }, 400), v); };
  same('command', ['npm run auth:test', 'git log --author=kim -5', 'git show 3f2a9c1d4b5e6f708192a3b4c5d6e7f8091a2b3c', 'node --test test/user-can-sign-up-with-a-valid-email.test.js', 'npx playwright test tests/checkout_flow_with_discount_code.spec.ts',
    'grep -rn "token: string" src', 'echo Basic usage guide', 'node a.js --max-tokens 100', 'docker run -u 1000:1000 app', 'sed -n \'s/foo/bar/p\' a.txt']);
  same('pattern', ['/api/users/list', 'getUserAuthenticationTokenFromRequest', 'test_user_can_login_with_valid_password', 'token:\\s*string', '\\btoken\\s*=\\s*(\\w+)', 'src/**/*.ts']);
  assert.equal(toolTarget({ pattern: 'C:/work/client/**/*.js' }), '*.js', '찾는 말이어도 내 폴더는 뺀다');
});

test('빈칸이 든 경로·파일 주소·겹친 빗금도 끝 이름만, 셸로 감싼 명령은 안쪽을 보인다', () => {
  const cmd = (command) => toolTarget({ command }, 400);
  assert.equal(cmd('type "C:\\Hong Gildong\\project\\a.js"'), 'type "a.js"');
  assert.equal(cmd('cat D:\\\\work\\\\me\\\\a.js'), 'cat a.js');
  for (const c of ['/', '\\', '/a']) { const at = Date.now(); cmd(`echo "${c.repeat(1900 / c.length)}`); assert.ok(Date.now() - at < 300, `닫지 않은 따옴표 뒤에 빗금이 이어져도 느려지지 않는다(${c})`); }
  assert.equal(cmd('start file:///D:/work/me/a.html'), 'start a.html');
  for (const c of ['"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "npm test"', 'powershell -NoProfile -ExecutionPolicy Bypass -Command npm test', 'bash -lc \'npm test\'', '/bin/zsh -lc "npm test"', 'cmd /d /c npm test', 'bash -lc \'\nnpm test\nls\'']) assert.equal(cmd(c), 'npm test', c);
});

test('단계 이름에 낱말이 둘이면: 한국어·일본어는 뒤의 말, 중국어는 끝의 말, 영어는 앞뒤의 확인 말이 정한다', () => {
  const kind = (label) => sceneKind({ label, people: [] });
  for (const l of ['구현 검토', '코드 수정 검수', '수정 확인', 'Build review', 'Review fixes', 'Code review round 2', '開発レビュー', '实现审查', '검토 2차']) assert.equal(kind(l), 'review', l);
  for (const l of ['개발 조사', '开发调研', '開発調査', 'Research build tools']) assert.equal(kind(l), 'research', l);
  for (const l of ['검토 의견 수정', '检索页面制作', '制作搜索页面', '検索画面を作成', 'Fix review comments', 'Latest fixtures build']) assert.equal(kind(l), 'build', l);
});

test('지난 바퀴의 통과로 도장을 찍지 않는다: 판정을 못 마친 대기, 판정 앞에서 멈춤, 지키기로 한 것을 어김', () => {
  const crit = ['c1', 'c2'].map((id) => ({ id, text: `기준${id}`, status: 'pass' }));
  const mission = { id: 'ms', status: 'waiting', goal: '목표', criteria: crit, cards: [], returns: 1 };
  const at = (status, more, mis = mission) => {
    const v = view({ id: 'r', status: 'waiting', stageIndex: 1, missionId: 'ms', userMessageId: 'u0', stages: [stage('만들기', ['a'], 'done'), stage('판정', ['b'], status, { mission: 'review' })], ...more }, { mission: mis });
    return [v.stamp, v.crits.map((c) => c.verdict).join()];
  };
  const hold = (reason, more) => ({ hold: { reason, stageIndex: 1, who: [], items: [], ...more } });
  assert.deepEqual(at('error', hold('quota')), [null, 'open,open'], '검수자가 한도에 걸림');
  assert.deepEqual(at('running', hold('mission', { kind: 'split' })), [null, 'open,open'], '두 검수자의 판정이 엇갈림');
  assert.deepEqual(at('pending', hold('cap', { used: 9, cap: 9 })), [null, 'open,open'], '판정 앞 호출 상한');
  assert.deepEqual(at('pending', { status: 'paused', ...hold('pause') }), [null, 'open,open'], '판정 앞 일시정지');
  assert.deepEqual(at('done', hold('mission', { kind: 'verdict', left: [] }), { ...mission, keepBroken: ['공개 API'] }), [null, 'pass,pass'], '지키기로 한 것을 어김');
  assert.deepEqual(at('done', hold('mission', { kind: 'notes', notes: 1 })), ['pass', 'pass,pass'], '판정이 끝나고 추가 지시만 묻는 중');
});

test('가리기는 비밀값이 아닌 평범한 명령을 건드리지 않는다', () => {
  const sha = '3f2a9c1d4b5e6f708192a3b4c5d6e7f8091a2b3c';
  const plain = ['csc -out:app.exe a.cs', 'dotnet publish -runtime:win-x64', 'echo pass=3 fail=1', 'PASS_COUNT=3 npm test', 'sshpass -e ssh -p 22 host', 'git config set credential.helper store', 'docker run -u 1000:1000 node:20',
    `sudo git show ${sha}`, `GIT_PAGER=cat git show ${sha}`, `npm test && git show ${sha}`];
  for (const command of plain) assert.equal(toolTarget({ command }, 400), command);
  assert.equal(toolTarget({ command: 'AUTHORIZATION=none npm test && npm run build' }, 400), 'AUTHORIZATION=•••• && npm run build');
  assert.ok(!toolTarget({ command: 'curl --user kim:4821 https://example.com' }, 400).includes('4821'), 'curl 의 숫자 비밀번호');
  for (const c of [`git config --global github.token ${sha}`, `sudo git config x.y ${sha}`, `X=${sha} git push`, `X="${sha}" git push`, `time git pull; echo ${sha}`, `curl -H "x-key: ${sha}" https://api.example.com/repos/a/b/commits/main`]) assert.ok(!toolTarget({ command: c }, 400).includes(sha), c);
});
