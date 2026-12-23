// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 세션 정리(결정 0049): 끝냄·미루기·보관의 저장·검사·깨우기, 기다리는 일에서 빼기, 옛 데이터, 폰 알림 스위치와 기다림 한 줄.
// 서버는 가짜 CLI·가상 모델로만(실제 AI 사용량 0), 화면 판단은 DOM 없는 순수 함수로 본다
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { startTestApp, addMockTeam, MOCK, freePort, waitFor } from './helpers.js';
import { Store, cleanTidy, wakeTidy, attentionOf } from '../server/store.js';
import { waitLine } from '../server/notify.js';
import { tidyOf, sidebarGroups, waitingQueue, nextWaiting, needCount, needsAnswer, windowTitle, snoozeUntil, isNextKey, typingTarget, rankOf } from '../public/js/session-tidy.js';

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
  await t.waitFor(() => file(id).tidy === undefined, 5000, '푼 것도 저장된다');
  assert.ok(sessionEventAfter(from, id, (d) => d.tidy === null && d.attention?.kind === 'done'), '화면에도 알린다');
  assert.ok(meta(id).updatedAt >= before.updatedAt);
});

test('끝냄: 실행 중간(빈 에이전트 글이 막 생긴 때)에는 안 풀리고, 답 글이 실제로 오면 풀린다', async () => {
  const id = await create({ teamId: null, agentId: mockAgent.id });
  await say(id, '처음 일');
  await ended(id, 1);
  await tidy(id, { tidy: 'done' });
  const doneAt = meta(id).tidy.at;
  // 세션 요약이 나갈 때마다 그 순간의 정리 상태와 정리 뒤 에이전트 글 상태를 같이 적는다(나중에 바뀌는 글 객체가 아니라 그때 값)
  // 세션의 모든 이벤트(메시지 생성·실행·세션 요약)마다 살아 있는 세션 값의 정리 상태와 정리 뒤 에이전트 글 상태를 그 순간 값으로 적는다
  const seen = [];
  const off = t.app.bus.on((type, d) => {
    if ((d?.sessionId || d?.id) !== id) return;
    const s = sess(id);
    const a = s.messages.filter((m) => m.role === 'agent' && m.createdAt > doneAt).map((m) => ({ status: m.status, len: String(m.text || '').trim().length }));
    seen.push({ type, tidy: s.tidy?.state || null, a });
  });
  try {
    await say(id, '두 번째 일');
    await t.waitFor(() => seen.some((x) => x.a.some((m) => m.status === 'streaming' && m.len === 0)), 10000, '빈 에이전트 글이 막 생긴 순간');
    await ended(id, 2);
    await t.waitFor(() => meta(id).tidy === null, 5000, '끝냄 풀림');
  } finally { off(); }
  const early = seen.filter((x) => x.tidy === null && !x.a.some((m) => m.len > 0 || m.status !== 'streaming'));
  assert.deepEqual(early, [], '답 글이 오기 전에 풀린 순간이 없다');
  assert.ok(seen.some((x) => x.tidy === 'done' && x.a.some((m) => m.status === 'streaming' && m.len === 0)), '빈 글이 있던 순간엔 끝냄 그대로');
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

test('보관: 답이 필요한 기다림(승인 대기)은 보관해도 기다리는 일·창 제목 수에 남고 보관은 안 풀리며, 끝난 결과는 빠진다', async () => {
  const id = await create({ teamId: MOCK.team });
  await say(id, '시장 조사해줘');
  await t.waitFor(() => meta(id).attention?.kind === 'approve', 20000, '승인 대기');
  await tidy(id, { tidy: 'archived' });
  const m = await listed(id);
  assert.equal(m.tidy.state, 'archived');
  assert.equal(m.attention?.kind, 'approve', '실행이 조용히 멈춰 있지 않게 답이 필요한 기다림은 싣는다');
  assert.deepEqual(waitingQueue({ sessions: [m] }).map((x) => x.id), [id], '기다리는 일에 남는다(화면이 보관됨 표시를 단다)');
  assert.equal(needCount([m]), 1, '창 제목 수에도 센다');
  const holdAt = lastRun(id).hold.at;
  await t.api('POST', `/api/sessions/${id}/control`, { action: 'reject', text: '다시' });
  await t.waitFor(() => lastRun(id).hold?.reason === 'approve' && lastRun(id).hold.at !== holdAt, 20000, '다시 승인 대기');
  assert.equal(meta(id).tidy.state, 'archived', '보관은 사용자가 꺼낼 때까지');
  assert.equal(meta(id).attention?.kind, 'approve');
  await t.api('POST', `/api/sessions/${id}/control`, { action: 'stop' });
  await ended(id);
  assert.equal(meta(id).tidy.state, 'archived');
  assert.equal(meta(id).attention, null, '답할 게 없는 끝남은 보관 세션에서 안 싣는다');
  assert.equal(needCount([await listed(id)]), 0);
  await tidy(id, { tidy: null });
  assert.equal(meta(id).tidy, null);
});

test('보관: 꺼내면 승인 대기가 그대로 보통 세션의 기다리는 일로 돌아온다', async () => {
  const id = await create({ teamId: MOCK.team });
  await say(id, '시장 조사해줘');
  await t.waitFor(() => meta(id).attention?.kind === 'approve', 20000, '승인 대기');
  await tidy(id, { tidy: 'archived' });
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
  s = base({ state: 'done', at }, { messages: [{ role: 'agent', createdAt: 1500, status: 'streaming', text: '' }] });
  assert.equal(wakeTidy(s, 2000), false, '막 시작한 빈 에이전트 글은 아직 답이 아니다');
  s = base({ state: 'done', at }, { messages: [{ role: 'agent', createdAt: 1500, status: 'streaming', text: '답 쓰는 중' }] });
  assert.equal(wakeTidy(s, 2000), true, '글이 오기 시작함');
  assert.equal(s.tidy, undefined);
  s = base({ state: 'done', at }, { messages: [{ role: 'agent', createdAt: 1500, status: 'done', text: '' }] });
  assert.equal(wakeTidy(s, 2000), true, '빈 글이라도 끝났으면 답으로 친다');
  for (const m of [{ role: 'user', createdAt: 1500, text: '추가 지시', missionNote: true }, { role: 'proposal', kind: 'hire', createdAt: 1500, status: 'open', text: '' }, { role: 'system', createdAt: 1500, status: 'done', text: '회의를 끝냈어' }]) {
    s = base({ state: 'done', at }, { messages: [m] });
    assert.equal(wakeTidy(s, 2000), false, `사용자 행동으로 생긴 글은 안 센다: ${m.role}`);
  }
  s = base({ state: 'done', at }, { runs: [{ id: 'r', status: 'paused', startedAt: 500, hold: { at: 1600 } }] });
  assert.equal(wakeTidy(s, 2000), false, '사용자가 건 일시정지는 안 센다');
  s = base({ state: 'done', at }, { runs: [{ id: 'r', status: 'error', startedAt: 500, endedAt: 1200 }] });
  assert.equal(wakeTidy(s, 2000), true, '오류로 끝남');
  const snooze = { state: 'snoozed', at, until: 5000 };
  s = base({ ...snooze }, { messages: [{ role: 'agent', createdAt: 1500, status: 'done', text: '답' }], runs: [{ id: 'r', status: 'done', startedAt: 500, endedAt: 1600 }] });
  assert.equal(wakeTidy(s, 2000), false, '정상 끝남·답 글은 미룸을 안 깨운다');
  s = base({ ...snooze }, { runs: [{ id: 'r', status: 'waiting', startedAt: 500, hold: { reason: 'approve', at: 1600 } }] });
  assert.equal(wakeTidy(s, 2000), true, '사용자 확인');
  s = base({ ...snooze }, { runs: [{ id: 'r', status: 'waiting', startedAt: 500, hold: { reason: 'approve', at: 900 } }] });
  assert.equal(wakeTidy(s, 2000), false, '미루기 전부터 있던 기다림은 미룬 것');
  s = base({ ...snooze }, { runs: [{ id: 'r', status: 'waiting', startedAt: 500, hold: { reason: 'quota', at: 1600, autoAt: 9000 } }] });
  assert.equal(wakeTidy(s, 2000), false, '자동 이어 가기를 고른 한도 대기는 답할 게 없어 안 깨운다');
  s = base({ ...snooze }, { runs: [{ id: 'r', status: 'waiting', startedAt: 500, hold: { reason: 'quota', at: 1600 } }] });
  assert.equal(wakeTidy(s, 2000), true, '자동 이어 가기가 없는 한도 대기는 깨운다');
  s = base({ ...snooze });
  assert.equal(wakeTidy(s, 5000), true, '깰 시각');
  s = base({ state: 'archived', at }, { messages: [{ role: 'agent', createdAt: 1500, status: 'done', text: '답' }], runs: [{ id: 'r', status: 'error', startedAt: 500, endedAt: 1600 }] });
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
  // 같은 세션에서 2분 안에 또 물으면 폰은 다시 울리지 않는다(보낸 걸로 치고 넘긴다)
  const calls = [];
  const orig = t.app.phone.send;
  t.app.phone.send = (msg) => { calls.push(msg); return orig.call(t.app.phone, msg); };
  try {
    await say(id, 'ASKME 하나 더');
    await t.waitFor(() => (lastRun(id).asks || []).some((a) => t.app.phone.sent.has(`ask:${a.id}`)), 15000, '두 번째 질문을 알림이 봄');
    assert.equal(calls.filter((c) => c.status === 'ask').length, 0, '2분 안의 두 번째 질문은 보내지 않는다');
    const ask2 = sess(id).messages.findLast((m) => m.role === 'agent').asks[0];
    await t.api('POST', `/api/sessions/${id}/control`, { action: 'answer', askId: ask2.id, skip: true });
    await ended(id, 2);
  } finally { t.app.phone.send = orig; }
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
  assert.equal(waitLine({ status: 'running', asks: [{ id: 'q', agentId: 'a1' }, { id: 'q2', agentId: 'b2' }, { id: 'q3', agentId: 'b2' }] }, store, { id: 'q', agentId: 'a1' }), '가의 질문 1개', '그 에이전트 질문만 센다');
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
  assert.deepEqual(queue.map((s) => s.id), ['a', 'zeta', 'd'], '끝냄(e)은 빠지고, 답을 기다리는 보관 세션(zeta)은 남는다');
  assert.deepEqual(waitingQueue({ sessions, seen: ['ra'], now }).map((s) => s.id), ['zeta', 'd']);
  const doneArch = S('y', { tidy: { state: 'archived', at: 1 }, attention: { kind: 'failed', runId: 'ry', since: 30 } });
  assert.equal(waitingQueue({ sessions: [doneArch], now }).length, 0, '답할 게 없는 보관 세션은 빠진다');
  assert.equal(nextWaiting({ sessions, currentId: 'a', now }).id, 'zeta', '지금 세션 다음 것');
  assert.equal(nextWaiting({ sessions: [sessions[2]], currentId: 'a', now }), null);

  assert.equal(needCount(sessions, now), 2, '답 필요는 a 와 보관한 승인 대기 zeta(오류로 끝남은 안 센다)');
  const auto = S('q', { attention: { kind: 'quota', runId: 'rq', since: 30, auto: true } });
  assert.equal(needsAnswer(auto), false, '자동 이어 가기를 고른 한도 대기는 답 필요가 아니다');
  assert.equal(needCount([auto, S('q2', { attention: { kind: 'quota', runId: 'rq2', since: 30 } })], now), 1);
  assert.equal(g.archivedCount, 1, '검색 안 할 때도 보관 수는 센다(빈 목록 안내)');
  assert.equal(sidebarGroups({ sessions: [sessions[8]], now }).archivedCount, 1);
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
  const late = new Date(snoozeUntil('tomorrow', new Date(2026, 11, 17, 2, 10).getTime()));
  assert.deepEqual([late.getDate(), late.getHours()], [17, 9], '새벽 2시의 "내일 아침"은 그날 9시');
  const five = new Date(snoozeUntil('tomorrow', new Date(2026, 11, 17, 5, 0).getTime()));
  assert.equal(five.getDate(), 18, '5시부터는 다음 날');
  const wk = new Date(snoozeUntil('week', wed));
  assert.deepEqual([wk.getDay(), wk.getDate(), wk.getHours()], [1, 21, 9], '다음 월요일 9시');
  const mon = new Date(2026, 11, 21, 8, 0).getTime();
  assert.equal(new Date(snoozeUntil('week', mon)).getDate(), 28, '월요일이면 일주일 뒤');
  assert.equal(snoozeUntil('nope', wed), null);
  assert.equal(isNextKey({ altKey: true, key: 'n', code: 'KeyN' }), true);
  assert.equal(isNextKey({ altKey: true, key: 'ㅜ', code: 'KeyN' }), true, '한글 자판에서도 자리로');
  for (const e of [{ altKey: true, ctrlKey: true, code: 'KeyN' }, { altKey: true, shiftKey: true, code: 'KeyN' }, { altKey: true, code: 'KeyN', isComposing: true }, { altKey: true, code: 'KeyN', repeat: true }, { key: 'n', code: 'KeyN' }, { altKey: true, code: 'KeyM', key: 'm' }, { altKey: true, code: 'KeyN', key: 'Dead' }]) {
    assert.equal(isNextKey(e), false, JSON.stringify(e));
  }
  const alt = { altKey: true, key: 'n', code: 'KeyN' };
  assert.equal(isNextKey(alt, { typing: true }), false, '글을 쓰는 중이면 그쪽 키');
  assert.equal(isNextKey(alt, { modal: true }), false, '창·메뉴가 떠 있으면 그쪽 키');
  assert.equal(isNextKey(alt, { typing: false, modal: false }), true);
  for (const el of [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { tagName: 'DIV', isContentEditable: true }]) assert.equal(typingTarget(el), true, JSON.stringify(el));
  for (const el of [null, { tagName: 'BUTTON' }, { tagName: 'BODY' }, { tagName: 'DIV', isContentEditable: false }]) assert.equal(typingTarget(el), false, JSON.stringify(el));
});

// 임시 폴더의 저장소(앱과 따로): 세션 파일과 목록 파일을 직접 써서 재시작·깨진 파일을 만든다
const tmpStore = (files, index) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-crew-tidy-wake-'));
  const sessions = path.join(home, 'sessions');
  fs.mkdirSync(sessions);
  for (const [id, text] of Object.entries(files)) fs.writeFileSync(path.join(sessions, `${id}.json`), typeof text === 'string' ? text : JSON.stringify(text));
  if (index) fs.writeFileSync(path.join(sessions, 'index.json'), JSON.stringify(index));
  return { home, sessions, store: new Store({ home, sessions }) };
};
const raw = (id, tidyV) => ({ id, title: id, teamId: null, agentId: null, cwd: '', pinned: false, createdAt: 1, updatedAt: 2, providerSessions: {}, messages: [], runs: [], ...(tidyV ? { tidy: tidyV } : {}) });
const until = (st, ok, what) => waitFor(ok, { timeout: 5000, interval: 5, what });

test('미룸 깨우기: 재시작 때 지난 미룸은 바로 깨우고, 목록에 없던 미룸도 저장되면 깨울 시각을 잡는다', async () => {
  const past = Date.now() - 1000;
  const a = tmpStore({ 's-r1': raw('s-r1', { state: 'snoozed', at: 1, until: past }) }, { 's-r1': { id: 's-r1', title: 'x', updatedAt: 2, attention: null, tidy: { state: 'snoozed', at: 1, until: past } } });
  const woke = [];
  a.store.onWake.push((m) => woke.push(m.id));
  a.store.init();
  try {
    await until(a.store, () => woke.includes('s-r1'), '재시작 깨우기');
    assert.equal(a.store.listSessions()[0].tidy, null);
    assert.equal(JSON.parse(fs.readFileSync(path.join(a.sessions, 's-r1.json'), 'utf8')).tidy, undefined, '깬 것도 저장');
  } finally { a.store.close?.(); }

  // 세션 파일에만 미룸이 있고 목록 파일엔 없다(목록 저장 전에 꺼짐): 처음엔 모르지만, 그 세션이 저장되면 깨울 시각을 다시 잡는다
  const b = tmpStore({ 's-r2': raw('s-r2', { state: 'snoozed', at: 1, until: Date.now() + 60 * 60000 }) }, { 's-r2': { id: 's-r2', title: 'x', updatedAt: 2, attention: null } });
  b.store.init();
  try {
    assert.equal(b.store.wakeTimer, null, '목록엔 미룸이 없어 아직 타이머가 없다');
    const s = b.store.getSession('s-r2');
    s.tidy.until = Date.now() + 300;
    b.store.saveSessionNow(s);
    assert.ok(b.store.wakeTimer, '저장으로 미룸을 알게 되면 타이머를 잡는다');
    await until(b.store, () => b.store.listSessions()[0].tidy === null, '저장 뒤 깨우기');
  } finally { b.store.close?.(); }
});

test('미룸 깨우기: 깨진 세션 파일·저장 실패는 다음 계산에서 빼서 타이머가 쉬지 않고 돌지 않고, 기다림은 한 번에 최대 60초', async () => {
  const past = Date.now() - 1000;
  const c = tmpStore({ 's-bad': '{ 깨진 파일', 's-ok': raw('s-ok') }, { 's-bad': { id: 's-bad', title: 'x', updatedAt: 2, attention: null, tidy: { state: 'snoozed', at: 1, until: past } }, 's-ok': { id: 's-ok', title: 'y', updatedAt: 2, attention: null } });
  let reads = 0;
  const get = c.store.getSession.bind(c.store);
  c.store.getSession = (id) => { reads++; return get(id); };
  c.store.init();
  try {
    await until(c.store, () => c.store.wakeStuck.has('s-bad'), '깨우지 못한 세션 표시');
    assert.equal(c.store.wakeTimer, null, '깨울 수 있는 세션이 없으면 타이머를 다시 잡지 않는다');
    assert.equal(reads, 1, '깨진 파일은 한 번만 읽어 본다');
    assert.ok(c.store.wakeLast > 0);
    // 다른 세션이 미뤄지면 그 세션만 보고 타이머를 잡는다(최대 60초씩 끊어서)
    const ok = get('s-ok');
    c.store.setTidy(ok, { state: 'snoozed', at: Date.now(), until: Date.now() + 3 * 3600000 });
    assert.ok(c.store.wakeTimer, '다른 미룸은 그대로 잡는다');
    assert.ok(c.store.wakeTimer._idleTimeout <= 60000, `한 번에 60초까지만 기다린다(지금 ${c.store.wakeTimer._idleTimeout}ms)`);
  } finally { c.store.close?.(); }

  // 저장이 실패해 깬 상태가 남지 않는 경우도 같다
  const d = tmpStore({ 's-nosave': raw('s-nosave', { state: 'snoozed', at: 1, until: past }) }, { 's-nosave': { id: 's-nosave', title: 'x', updatedAt: 2, attention: null, tidy: { state: 'snoozed', at: 1, until: past } } });
  let saves = 0;
  d.store.saveSessionNow = () => { saves++; }; // 저장 실패 흉내(메타가 안 바뀐다)
  d.store.init();
  try {
    await until(d.store, () => d.store.wakeStuck.has('s-nosave'), '저장 실패 표시');
    assert.equal(d.store.wakeTimer, null);
    assert.equal(saves, 1, '저장 실패한 세션을 계속 다시 저장하지 않는다');
  } finally { d.store.close?.(); }
});
