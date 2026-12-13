// 세션 정리(결정 0049): 끝냄·미루기·보관의 저장·검사·깨우기, 기다리는 일에서 빼기, 옛 데이터, 폰 알림 스위치와 기다림 한 줄.
// 서버는 가짜 CLI·가상 모델로만(실제 AI 사용량 0), 화면 판단은 DOM 없는 순수 함수로 본다
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { startTestApp, addMockTeam, MOCK, freePort } from './helpers.js';
import { Store, cleanTidy, wakeTidy } from '../server/store.js';
import { waitLine } from '../server/notify.js';
import { tidyOf, sidebarGroups, waitingQueue, nextWaiting, needCount, windowTitle, snoozeUntil, isNextKey, rankOf } from '../public/js/session-tidy.js';

let t, mockAgent, askAgent, server, base;
let got = [];
before(async () => {
  t = await startTestApp();
  await addMockTeam(t.api);
  mockAgent = (await t.api('POST', '/api/agents', { name: '정리담당', role: '조사', provider: 'mock', permission: 'plan', routing: 'manual' })).json;
  askAgent = (await t.api('POST', '/api/agents', { name: '묻는담당', role: '정리', provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual' })).json;
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { got.push(JSON.parse(body || '{}')); res.end('ok'); });
  });
  const port = await freePort();
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  base = `http://127.0.0.1:${port}`;
});
after(async () => { server.close(); server.closeAllConnections?.(); try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } });
beforeEach(() => { got = []; Object.assign(t.app.store.settings, { phoneNotify: false, phoneSkipDone: false, phoneUrl: '' }); });

const sess = (id) => t.app.store.getSession(id);
const meta = (id) => t.app.store.listSessions().find((m) => m.id === id);
const listed = async (id) => (await t.api('GET', '/api/bootstrap')).json.sessions.find((s) => s.id === id);
const create = async (body) => (await t.api('POST', '/api/sessions', body)).json.id;
const say = (id, text) => t.api('POST', `/api/sessions/${id}/messages`, { text });
const tidy = (id, body) => t.api('PATCH', `/api/sessions/${id}`, body);
const lastRun = (id) => sess(id).runs.at(-1);
const ended = (id, n = 1) => t.waitFor(() => sess(id).runs.length >= n && lastRun(id)?.endedAt, 20000, '실행 끝');
// from 번째 뒤에 나간 세션 요약 이벤트 가운데 조건에 맞는 것(세션을 만들 때 나간 요약 등 앞의 것은 안 본다)
const sessionEventAfter = (from, id, ok) => t.events.slice(from).some((e) => e.type === 'session' && e.data.id === id && ok(e.data));
const file = (id) => JSON.parse(fs.readFileSync(path.join(t.app.store.dirs.sessions, `${id}.json`), 'utf8'));

test('저장·검사: 잘못된 값은 아무것도 안 바꾸고 400, 맞는 값은 세션 파일에 작은 값으로 남고 null 이면 지운다', async () => {
  const id = await create({ teamId: null, agentId: mockAgent.id, title: '검사' });
  for (const body of [{ tidy: 'gone' }, { tidy: 'snoozed' }, { tidy: 'snoozed', until: Date.now() - 1000 }, { tidy: 'snoozed', until: Date.now() + 40 * 86400000 }, { tidy: 'snoozed', until: 'later' }]) {
    const r = await tidy(id, { ...body, title: '바뀌면 안 됨' });
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  assert.equal(sess(id).title, '검사', '400 이면 함께 온 다른 값도 안 바뀐다');
  assert.equal(file(id).tidy, undefined);
  const r = await tidy(id, { tidy: 'done' });
  assert.equal(r.status, 200);
  assert.equal(r.json.tidy.state, 'done');
  assert.equal(file(id).tidy.state, 'done');
  assert.ok(file(id).tidy.at > 0);
  const until = Date.now() + 3600000;
  assert.deepEqual((await tidy(id, { tidy: 'snoozed', until })).json.tidy, { state: 'snoozed', at: file(id).tidy.at, until });
  assert.equal((await tidy(id, { tidy: null })).json.tidy, null);
  assert.equal(file(id).tidy, undefined, '보통으로 돌리면 값이 사라진다(옛 데이터와 같은 모양)');
  // 보관은 지우기가 아니다: 파일과 본문이 그대로
  await tidy(id, { tidy: 'archived' });
  assert.equal((await t.api('GET', `/api/sessions/${id}`)).status, 200);
  assert.equal((await listed(id)).tidy.state, 'archived', '목록 값에는 남는다(검색에서 찾는다)');
});

test('끝냄: 사용자 말만으로는 그대로, 에이전트의 새 글이 오면 보통으로 돌아오고 목록 맨 위로', async () => {
  const id = await create({ teamId: null, agentId: mockAgent.id });
  await say(id, '처음 일');
  await ended(id, 1);
  await tidy(id, { tidy: 'done' });
  const from = t.events.length;
  const before = meta(id);
  assert.equal(before.tidy.state, 'done');
  assert.equal(before.attention, null, '끝낸 세션의 결과 확인은 기다리는 일에서 빠진다');
  // 다시 저장돼도(새 글 없이) 그대로
  t.app.store.saveSessionNow(sess(id));
  assert.equal(meta(id).tidy.state, 'done');
  await say(id, '두 번째 일');
  await ended(id, 2);
  await t.waitFor(() => meta(id).tidy === null, 5000, '끝냄 풀림');
  assert.equal(meta(id).attention.kind, 'done', '새 결과가 기다리는 일로 다시 뜬다');
  assert.equal(file(id).tidy, undefined, '푼 것도 저장된다');
  assert.ok(sessionEventAfter(from, id, (d) => d.tidy === null && d.attention?.kind === 'done'), '화면에도 알린다');
  assert.ok(meta(id).updatedAt >= before.updatedAt);
});

test('미루기: 정상으로 끝난 답으로는 안 깨고, 질문(선택창)이 생기면 일찍 깬다', async () => {
  const quiet = await create({ teamId: null, agentId: mockAgent.id });
  await tidy(quiet, { tidy: 'snoozed', until: Date.now() + 3600000 });
  await say(quiet, '조용한 일');
  await ended(quiet);
  assert.equal(meta(quiet).tidy.state, 'snoozed', '결과 확인은 깨우지 않는다');
  assert.equal(meta(quiet).attention, null);

  const id = await create({ teamId: null, agentId: askAgent.id });
  await tidy(id, { tidy: 'snoozed', until: Date.now() + 3600000 });
  const from = t.events.length;
  await say(id, 'ASKME 보고서 써 줘');
  await t.waitFor(() => meta(id).tidy === null && meta(id).attention?.kind === 'ask', 15000, '질문에 깸');
  assert.ok(sessionEventAfter(from, id, (d) => d.tidy === null && d.attention?.kind === 'ask'));
  const ask = sess(id).messages.findLast((m) => m.role === 'agent').asks[0];
  await t.api('POST', `/api/sessions/${id}/control`, { action: 'answer', askId: ask.id, skip: true });
  await ended(id);
});

test('미루기: 깰 시각이 되면 서버가 깨워 저장하고 화면에 알린다', async () => {
  const id = await create({ teamId: null, agentId: mockAgent.id });
  const r = await tidy(id, { tidy: 'snoozed', until: Date.now() + 400 });
  const from = t.events.length;
  assert.equal(r.json.tidy.state, 'snoozed');
  assert.equal(meta(id).tidy.state, 'snoozed');
  await t.waitFor(() => sessionEventAfter(from, id, (d) => d.tidy === null), 5000, '시각에 깸');
  assert.equal(meta(id).tidy, null);
  assert.equal(file(id).tidy, undefined);
});

test('보관: 기다리는 일(승인 대기)에서 빠지고 새 기다림에도 안 깨며, 꺼내면 다시 뜬다', async () => {
  const id = await create({ teamId: MOCK.team });
  await say(id, '시장 조사해줘');
  await t.waitFor(() => meta(id).attention?.kind === 'approve', 20000, '승인 대기');
  await tidy(id, { tidy: 'archived' });
  const m = await listed(id);
  assert.equal(m.tidy.state, 'archived');
  assert.equal(m.attention, null, '서버 목록 값에서 기다림이 빠진다');
  assert.equal(waitingQueue({ sessions: [m] }).length, 0);
  const holdAt = lastRun(id).hold.at;
  await t.api('POST', `/api/sessions/${id}/control`, { action: 'reject', text: '다시' });
  await t.waitFor(() => lastRun(id).hold?.reason === 'approve' && lastRun(id).hold.at !== holdAt, 20000, '다시 승인 대기');
  assert.equal(meta(id).tidy.state, 'archived', '보관은 사용자가 꺼낼 때까지');
  assert.equal(meta(id).attention, null);
  await tidy(id, { tidy: null });
  assert.equal(meta(id).attention.kind, 'approve', '꺼내면 기다리는 일로 돌아온다');
  await t.api('POST', `/api/sessions/${id}/control`, { action: 'stop' });
  await ended(id);
});

test('옛 데이터: 정리 값이 없는 세션 파일·목록은 전부 보통으로 읽힌다', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-crew-tidy-old-'));
  const sessions = path.join(home, 'sessions');
  fs.mkdirSync(sessions);
  const old = { id: 's-oldone01', title: '옛 세션', teamId: null, agentId: null, cwd: '', pinned: false, createdAt: 1, updatedAt: 2, providerSessions: {}, messages: [{ id: 'm1', role: 'agent', text: '옛 답', createdAt: 2 }], runs: [{ id: 'r1', status: 'done', startedAt: 1, endedAt: 2 }] };
  fs.writeFileSync(path.join(sessions, `${old.id}.json`), JSON.stringify(old));
  const fromIndex = { id: 's-oldtwo02', title: '목록만', pinned: false, updatedAt: 3, attention: null };
  fs.writeFileSync(path.join(sessions, `${fromIndex.id}.json`), JSON.stringify({ ...old, id: fromIndex.id }));
  fs.writeFileSync(path.join(sessions, 'index.json'), JSON.stringify({ [fromIndex.id]: fromIndex }));
  const store = new Store({ home, sessions }).init();
  try {
    const list = store.listSessions();
    assert.equal(list.find((m) => m.id === old.id).tidy, null, '파일에서 만든 목록 값');
    assert.equal(list.find((m) => m.id === old.id).attention.kind, 'done', '기다림은 그대로');
    assert.equal(list.find((m) => m.id === fromIndex.id).tidy, undefined, '옛 목록 파일의 값은 그대로 읽는다');
    for (const m of list) assert.equal(tidyOf(m), '', `${m.id} 는 보통`);
    const s = store.getSession(old.id);
    assert.equal(wakeTidy(s), false);
    assert.equal(s.tidy, undefined);
  } finally { store.close(); fs.rmSync(home, { recursive: true, force: true }); }
});

test('깨우기 판단(순수): 끝냄은 사용자 말이 아닌 새 글·새 기다림에, 미룸은 시각·답이 필요한 기다림·오류에', () => {
  const at = 1000;
  const base = (tidyV, extra = {}) => ({ id: 's', messages: [{ role: 'user', createdAt: 900 }], runs: [], tidy: tidyV, ...extra });
  let s = base({ state: 'done', at }, { messages: [{ role: 'user', createdAt: 1500 }] });
  assert.equal(wakeTidy(s, 2000), false, '사용자 말만');
  s = base({ state: 'done', at }, { messages: [{ role: 'agent', createdAt: 1500 }] });
  assert.equal(wakeTidy(s, 2000), true);
  assert.equal(s.tidy, undefined);
  s = base({ state: 'done', at }, { runs: [{ id: 'r', status: 'error', startedAt: 500, endedAt: 1200 }] });
  assert.equal(wakeTidy(s, 2000), true, '오류로 끝남');
  const snooze = { state: 'snoozed', at, until: 5000 };
  s = base({ ...snooze }, { messages: [{ role: 'agent', createdAt: 1500 }], runs: [{ id: 'r', status: 'done', startedAt: 500, endedAt: 1600 }] });
  assert.equal(wakeTidy(s, 2000), false, '정상 끝남·답 글은 미룸을 안 깨운다');
  s = base({ ...snooze }, { runs: [{ id: 'r', status: 'waiting', startedAt: 500, hold: { reason: 'approve', at: 1600 } }] });
  assert.equal(wakeTidy(s, 2000), true, '사용자 확인');
  s = base({ ...snooze }, { runs: [{ id: 'r', status: 'waiting', startedAt: 500, hold: { reason: 'approve', at: 900 } }] });
  assert.equal(wakeTidy(s, 2000), false, '미루기 전부터 있던 기다림은 미룬 것');
  s = base({ ...snooze });
  assert.equal(wakeTidy(s, 5000), true, '깰 시각');
  s = base({ state: 'archived', at }, { messages: [{ role: 'agent', createdAt: 1500 }], runs: [{ id: 'r', status: 'error', startedAt: 500, endedAt: 1600 }] });
  assert.equal(wakeTidy(s, 2000), false, '보관은 안 깬다');
  assert.equal(cleanTidy(null), null);
  assert.equal(cleanTidy('normal'), null);
  assert.deepEqual(cleanTidy('archived', undefined, 7), { state: 'archived', at: 7 });
  assert.throws(() => cleanTidy('snoozed', 5, 10), (e) => e.status === 400);
});

test('폰 알림: 스위치를 켜면 정상 끝남만 안 보내고, 질문·승인 대기는 무엇을 기다리는지 한 줄과 함께 보낸다(대화 글은 안 나간다)', async () => {
  assert.equal(t.app.store.settings.phoneSkipDone, false, '기본은 지금처럼 끝남도 알림');
  const put = await t.api('PUT', '/api/settings', { phoneSkipDone: 'yes' });
  assert.equal(put.json.phoneSkipDone, false, 'true 만 켠다');
  assert.equal((await t.api('PUT', '/api/settings', { phoneSkipDone: true, phoneNotify: true, phoneType: 'webhook', phoneUrl: `${base}/hook-secret-xyz` })).json.phoneSkipDone, true);
  assert.ok(!JSON.stringify((await t.api('GET', '/api/bootstrap')).json.settings).includes('hook-secret-xyz'), '주소는 여전히 가린다');

  // 정상 끝남: 알림 기록(sent)에도 없다
  const done = await create({ teamId: null, agentId: mockAgent.id });
  await say(done, '끝나는 일');
  await t.waitFor(() => t.events.some((e) => e.type === 'run' && e.data.sessionId === done && e.data.run.status === 'done'), 15000, '끝남 이벤트');
  const runId = lastRun(done).id;
  assert.ok(![...t.app.phone.sent].some((k) => k.startsWith(`${runId}:done`)), '끝남은 보내지 않는다');

  // 질문: 에이전트 이름과 질문 수, 질문 글은 안 나간다
  const id = await create({ teamId: null, agentId: askAgent.id });
  await say(id, 'ASKME 비밀 계획 정리해 줘');
  await t.waitFor(() => got.some((g) => g.title === '에이전트가 질문했어'), 15000, '질문 알림');
  const q = got.find((g) => g.title === '에이전트가 질문했어');
  assert.equal(q.status, 'ask');
  assert.equal(q.message, '묻는담당\n묻는담당의 질문 1개');
  assert.doesNotMatch(JSON.stringify(q), /어디까지|비밀 계획/);
  const ask = sess(id).messages.findLast((m) => m.role === 'agent').asks[0];
  await t.api('POST', `/api/sessions/${id}/control`, { action: 'answer', askId: ask.id, skip: true });
  await ended(id);
  assert.equal(got.filter((g) => g.title === '에이전트가 질문했어').length, 1, '같은 질문은 한 번');
  assert.ok(!got.some((g) => g.title === '작업이 끝났어'));

  // 승인 대기: 팀 이름과 단계 이름
  const team = await create({ teamId: MOCK.team });
  await say(team, '승인 알림 시험');
  await t.waitFor(() => got.some((g) => g.title === '승인이 필요해'), 20000, '승인 알림');
  assert.equal(got.find((g) => g.title === '승인이 필요해').message, '가상 팀 (사용량 0)\n정리·분석 단계를 시작해도 될지');
  await t.api('POST', `/api/sessions/${team}/control`, { action: 'stop' });
  await ended(team);
});

test('기다림 한 줄(순수): 숫자와 이름만, 모르면 빈 줄', () => {
  const store = { get: (c, id) => (id === 'a1' ? { name: '가' } : null) };
  assert.equal(waitLine({ status: 'running', asks: [{ id: 'q', agentId: 'a1' }, { id: 'q2', agentId: 'a1' }] }, store, { id: 'q2', agentId: 'a1' }), '가의 질문 2개');
  assert.equal(waitLine({ status: 'waiting', hold: { reason: 'cap', used: 30, cap: 30 } }, store), '호출 30/30회');
  assert.equal(waitLine({ status: 'waiting', hold: { reason: 'error', stageIndex: 0, message: '경로 C:/비밀' }, stages: [{ label: '빌드' }] }, store), '빌드 단계 오류 뒤에 어떻게 할지');
  assert.equal(waitLine({ status: 'waiting', hold: { reason: 'mission', kind: 'blocked', blocked: [1, 2] } }, store), '막힌 일 카드 2개');
  assert.equal(waitLine({ status: 'waiting', hold: { reason: 'fork' } }, store), '');
  assert.equal(waitLine({ status: 'done' }, store), '');
});

test('화면 판단(순수): 묶음·순서(답 필요 → 일하는 중 → 최근), 보관은 검색에서만, 기다리는 일·창 제목·다음', () => {
  const now = 100000;
  const S = (id, o = {}) => ({ id, title: id, preview: '', pinned: false, updatedAt: 0, attention: null, tidy: null, ...o });
  const sessions = [
    S('c', { updatedAt: 10 }),
    S('b', { updatedAt: 9 }),
    S('a', { updatedAt: 5, attention: { kind: 'ask', runId: 'ra', since: 50 } }),
    S('g', { updatedAt: 8, tidy: { state: 'snoozed', at: 1, until: now - 1 } }),
    S('d', { pinned: true, updatedAt: 1, attention: { kind: 'failed', runId: 'rd', since: 40 } }),
    S('d2', { pinned: true, updatedAt: 7 }),
    S('e', { updatedAt: 20, tidy: { state: 'done', at: 1 }, attention: { kind: 'done', runId: 're', since: now - 10 } }),
    S('f', { updatedAt: 30, tidy: { state: 'snoozed', at: 1, until: now + 1000 } }),
    S('zeta', { updatedAt: 40, tidy: { state: 'archived', at: 1 }, attention: { kind: 'approve', runId: 'rz', since: 30 } }),
  ];
  const g = sidebarGroups({ sessions, active: new Set(['b']), seen: [], q: '', now });
  assert.deepEqual(g.rest.map((s) => s.id), ['a', 'b', 'c', 'g'], '답 필요 → 일하는 중 → 최근, 시각 지난 미룸은 보통');
  assert.deepEqual(g.pinned.map((s) => s.id), ['d', 'd2'], '안 본 오류는 위로');
  assert.deepEqual(sidebarGroups({ sessions, active: ['b'], seen: ['rd'], now }).pinned.map((s) => s.id), ['d2', 'd'], '본 오류는 보통 순서');
  assert.deepEqual([g.done.map((s) => s.id), g.snoozed.map((s) => s.id), g.archived.length], [['e'], ['f'], 0]);
  const found = sidebarGroups({ sessions, q: 'ZET', now });
  assert.deepEqual([found.archived.map((s) => s.id), found.rest.length], [['zeta'], 0], '보관은 검색에서만');
  assert.equal(rankOf(S('x'), new Set(['x'])), 1);

  const queue = waitingQueue({ sessions, seen: [], currentId: null, now });
  assert.deepEqual(queue.map((s) => s.id), ['a', 'd'], '정리한 세션(e·zeta)은 기다리는 일에서 빠진다');
  assert.deepEqual(waitingQueue({ sessions, seen: ['ra'], now }).map((s) => s.id), ['d']);
  assert.equal(nextWaiting({ sessions, currentId: 'a', now }).id, 'd', '지금 세션 다음 것');
  assert.equal(nextWaiting({ sessions: [sessions[2]], currentId: 'a', now }), null);

  assert.equal(needCount(sessions, now), 1, '답 필요는 a 하나(보관한 승인 대기·오류로 끝남은 안 센다)');
  const tt = (s, v) => s.replace('{n}', v?.n);
  assert.equal(windowTitle(1, tt), '(답 필요 1) 오피스 크루');
  assert.equal(windowTitle(0, tt), '오피스 크루');
});

test('미루기 보기의 깰 시각과 다음 단축키(순수)', () => {
  const wed = new Date(2026, 11, 16, 15, 30).getTime(); // 수요일 오후
  assert.equal(snoozeUntil('1h', wed), wed + 3600000);
  assert.equal(snoozeUntil('3h', wed), wed + 3 * 3600000);
  const tm = new Date(snoozeUntil('tomorrow', wed));
  assert.deepEqual([tm.getDate(), tm.getHours(), tm.getMinutes()], [17, 9, 0]);
  const wk = new Date(snoozeUntil('week', wed));
  assert.deepEqual([wk.getDay(), wk.getDate(), wk.getHours()], [1, 21, 9], '다음 월요일 9시');
  const mon = new Date(2026, 11, 21, 8, 0).getTime();
  assert.equal(new Date(snoozeUntil('week', mon)).getDate(), 28, '월요일이면 일주일 뒤');
  assert.equal(snoozeUntil('nope', wed), null);
  assert.equal(isNextKey({ altKey: true, key: 'n', code: 'KeyN' }), true);
  assert.equal(isNextKey({ altKey: true, key: 'ㅜ', code: 'KeyN' }), true, '한글 자판에서도 자리로');
  for (const e of [{ altKey: true, ctrlKey: true, code: 'KeyN' }, { altKey: true, shiftKey: true, code: 'KeyN' }, { altKey: true, code: 'KeyN', isComposing: true }, { altKey: true, code: 'KeyN', repeat: true }, { key: 'n', code: 'KeyN' }, { altKey: true, code: 'KeyM', key: 'm' }]) {
    assert.equal(isNextKey(e), false, JSON.stringify(e));
  }
});
