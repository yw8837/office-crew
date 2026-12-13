// 요금 가드·한도 소진 예측·대화 맥락 %(결정 0050). 가짜 CLI 만 쓴다(실제 AI 사용량 0). 고정 sleep 없이 waitFor 로 기다린다
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { bindLang } from '../server/i18n.js';
import { guardCheck, clock, SOON_MS } from '../server/usage-guard.js';
import { noteWeekly } from '../server/budget.js';
import { autoStopText } from '../server/mission.js';
import { pushSample, forecast, pickForecast, contextWindow, contextPct, lastContext, CONTEXT_FULL } from '../public/js/usage-forecast.js';
import { startTestApp, promptBody } from './helpers.js';

bindLang(() => 'ko'); // 순수 함수의 문구(한국어 원문)를 검사한다
let t = null;
const app = async () => (t ||= await startTestApp());
after(async () => { if (t) { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } } });

const H = 3600e3;
const NOW = Date.UTC(2026, 11, 13, 3, 0, 0);
const sec = (ms) => Math.floor(ms / 1000);
const label = (p) => ({ claude: 'Claude', codex: 'GPT' }[p] || p);

test('1. 요금 가드 순수 함수: 5시간 창은 곧 초기화면 남은 걸 쓰고, 주간 창은 하루 몫을 넘으면 멈춤. 모르는 AI 는 막지 않고, 다 찬 AI 는 한도 대기에 맡김', () => {
  const settings = { limitCap: 90, dailyBudgetPercent: 13 };
  const far = sec(NOW + 3 * H);
  // 5시간 창 95%, 3시간 뒤 초기화 → 위험(어느 AI·몇 %·언제 초기화)
  let g = guardCheck({ providers: ['claude', 'codex'], limits: { claude: { windows: { five_hour: { pct: 95, resetsAt: far } }, observedAt: NOW } }, settings, now: NOW, label });
  assert.equal(g.stop, true);
  assert.deepEqual(g.rows.map((r) => [r.provider, r.state]), [['claude', 'risk'], ['codex', 'unknown']]);
  assert.equal(g.text, `Claude: 5시간 창 95% · ${clock(far * 1000)} 초기화 / GPT: 사용률 모름(막지 않음)`);
  // 같은 95% 라도 곧(30분 안) 초기화되면 남은 걸 써도 된다 → 안 멈춤
  const soon = sec(NOW + SOON_MS - 60e3);
  g = guardCheck({ providers: ['claude'], limits: { claude: { windows: { five_hour: { pct: 95, resetsAt: soon } }, observedAt: NOW } }, settings, now: NOW, label });
  assert.equal(g.stop, false);
  assert.match(g.text, /^Claude: 괜찮음\(가장 찬 창 95%\) · 5시간 창 95%지만 곧 초기화\(.+\)라 남은 걸 씀$/);
  // 이미 다 찬 창(100%)은 상한 질문(0026)처럼 한도 대기(0019)에 맡긴다: 그 AI 로 시작하면 호출 없이 초기화까지 기다린다
  g = guardCheck({ providers: ['claude'], limits: { claude: { windows: { five_hour: { pct: 100, resetsAt: far } }, observedAt: NOW, status: 'rejected' } }, settings, now: NOW, label });
  assert.equal(g.stop, false);
  assert.equal(g.text, `Claude: 괜찮음(가장 찬 창 100%) · 5시간 창 다 참(${clock(far * 1000)} 초기화): 한도 대기에 맡김`);
  // 주간 창은 곧 초기화여도 상한 이상이면 멈춤
  assert.equal(guardCheck({ providers: ['claude'], limits: { claude: { windows: { seven_day: { pct: 95, resetsAt: soon } }, observedAt: NOW } }, settings, now: NOW }).stop, true);
  // 주간 창 30%(상한 아래)인데 오늘 20%p 씀(하루 몫 13%p 넘음) → 멈춤
  const wk = { pct: 30, resetsAt: sec(NOW + 50 * H) };
  const base = { ...noteWeekly(null, { pct: 10, resetsAt: wk.resetsAt }, NOW), week: wk };
  g = guardCheck({ providers: ['claude'], limits: { claude: { windows: { seven_day: wk }, observedAt: NOW } }, dayBase: { claude: base }, settings, now: NOW, label });
  assert.equal(g.stop, true);
  assert.equal(g.text, `Claude: 주간 창 30% · 오늘 20%p 써서 하루 몫 13%p를 넘음 · ${clock(wk.resetsAt * 1000)} 초기화`);
  // 하루 몫 안(오늘 5%p) → 괜찮음
  assert.equal(guardCheck({ providers: ['claude'], limits: { claude: { windows: { seven_day: { ...wk, pct: 15 } }, observedAt: NOW } }, dayBase: { claude: { ...base, week: { ...wk, pct: 15 } } }, settings, now: NOW }).stop, false);
  // 사용자가 "지금 다시 쓰기"로 푼 뒤의 옛 기록은 보지 않는다, 지난 창은 모름, 내 PC 모델은 빼고, 상한 0(끔)이어도 가드는 90으로 본다
  assert.equal(guardCheck({ providers: ['claude'], limits: { claude: { windows: { five_hour: { pct: 95, resetsAt: far } }, observedAt: NOW, releasedAt: NOW } }, settings, now: NOW }).stop, false);
  g = guardCheck({ providers: ['claude', 'local'], limits: { claude: { windows: { five_hour: { pct: 99, resetsAt: sec(NOW - H) } }, observedAt: NOW - 2 * H } }, settings, now: NOW });
  assert.deepEqual([g.stop, g.rows.map((r) => [r.provider, r.state])], [false, [['claude', 'unknown']]]);
  assert.equal(guardCheck({ providers: ['claude'], limits: { claude: { windows: { five_hour: { pct: 91, resetsAt: far } }, observedAt: NOW } }, settings: { limitCap: 0 }, now: NOW }).stop, true);
  assert.equal(guardCheck({ providers: ['claude'], limits: { claude: { windows: { five_hour: { pct: 89, resetsAt: far } }, observedAt: NOW } }, settings, now: NOW }).stop, false);
  assert.equal(autoStopText('usage', { detail: 'Claude: 5시간 창 95%' }), '다음 목표를 시작하기 전에 본 구독 한도가 위험해서 멈췄어(요금 가드): Claude: 5시간 창 95%');
});

test('2. 한도 소진 예측: 기록이 모자라면 없음, 지금 속도로 초기화 전에 바닥남/여유, 새 창이면 다시 셈', () => {
  const r = sec(NOW + 2 * H);
  let h = pushSample([], { pct: 40, resetsAt: r }, NOW - 30 * 60e3);
  assert.equal(forecast(h, 'five_hour', NOW), null, '기록 하나');
  h = pushSample(h, { pct: 41, resetsAt: r }, NOW - 25 * 60e3);
  assert.equal(forecast(h, 'five_hour', NOW), null, '10분이 안 되는 구간');
  h = pushSample(h, { pct: 50, resetsAt: r }, NOW); // 30분에 10%p → 시간당 20%p, 2시간 뒤 90%
  let f = forecast(h, 'five_hour', NOW);
  assert.deepEqual([f.state, f.endPct, f.perHour, f.resetsAt], ['ok', 90, 20, r * 1000]);
  h = pushSample(h, { pct: 70, resetsAt: r }, NOW + 15 * 60e3); // 45분에 30%p → 시간당 40%p, 남은 30%p 는 45분 뒤
  f = forecast(h, 'five_hour', NOW + 15 * 60e3);
  assert.deepEqual([f.state, f.at], ['out', NOW + 60 * 60e3]);
  assert.equal(forecast(h, 'five_hour', NOW + 3 * H), null, '초기화 시각이 지났다');
  assert.equal(forecast(h, 'five_hour', NOW + 15 * 60e3 + 2 * H), null, '마지막 기록이 오래됐다');
  // 새 창(초기화 시각이 바뀜)이나 값이 내려가면 처음부터
  assert.equal(pushSample(h, { pct: 5, resetsAt: r + 5 * 3600 }, NOW + 20 * 60e3).length, 1);
  assert.equal(pushSample(h, { pct: 69, resetsAt: r }, NOW + 20 * 60e3).length, 1);
  assert.equal(pushSample(h, { pct: 70, resetsAt: r }, NOW + 15 * 60e3 + 10e3).length, h.length, '같은 값이 1분 안에 또 오면 늘지 않음');
  // 사용률이 그대로면 여유(속도 0). 주간 창은 하루 구간·최소 한 시간
  const w = [{ t: NOW - 5 * H, pct: 30, r: sec(NOW + 48 * H) }, { t: NOW, pct: 30, r: sec(NOW + 48 * H) }];
  assert.deepEqual([forecast(w, 'seven_day', NOW).state, forecast(w, 'seven_day', NOW).endPct], ['ok', 30]);
  assert.equal(forecast([{ ...w[0], t: NOW - 30 * 60e3 }, w[1]], 'seven_day', NOW), null);
  // AI 하나의 한 줄: 바닥나는 창이 먼저
  const p = pickForecast({ seven_day: w, five_hour: h }, NOW + 15 * 60e3);
  assert.deepEqual([p.key, p.state], ['five_hour', 'out']);
  assert.equal(pickForecast({}, NOW), null);
});

test('3. 맥락 %: 아는 모델만(모르는 모델은 null), CLI 가 알린 창이 먼저, 마지막 실행 기준, 새 대화로 바꾼 뒤에는 없음', () => {
  assert.equal(contextWindow('claude-haiku-4-5'), 2e5);
  assert.equal(contextWindow('claude-haiku-4-5-20251001'), 2e5, '날짜 꼬리');
  assert.equal(contextWindow('claude-opus-5-5'), 1e6);
  assert.equal(contextWindow('claude-sonnet-4-5[1m]'), 1e6);
  assert.equal(contextWindow('gpt-5.1-codex'), null, '모르는 모델은 추측하지 않는다');
  assert.equal(contextWindow('mystery', 300000), 300000, 'CLI 가 알린 값');
  assert.equal(contextWindow('claude-haiku-4-5', 1e6), 1e6, 'CLI 값이 표보다 먼저');
  assert.deepEqual([contextPct(170000, 2e5), contextPct(0, 2e5), contextPct(5000, null), contextPct(3e5, 2e5)], [85, null, null, 100]);
  const msgs = [
    { id: 'a', role: 'agent', agentId: 'x', model: 'claude-haiku-4-5', context: { tokens: 50000 } },
    { id: 'b', role: 'agent', agentId: 'x', model: 'claude-haiku-4-5', context: { tokens: 99000 }, review: { round: 1 } },
    { id: 'c', role: 'agent', agentId: 'y', model: 'gpt-x', context: { tokens: 9000 } },
    { id: 'd', role: 'agent', agentId: 'x', model: 'claude-haiku-4-5', context: { tokens: 170000 } },
  ];
  assert.deepEqual(lastContext(msgs, 'x'), { tokens: 170000, window: 2e5, pct: 85, model: 'claude-haiku-4-5', msgId: 'd' });
  assert.ok(lastContext(msgs, 'x').pct > CONTEXT_FULL);
  assert.equal(lastContext(msgs, 'y'), null, '창 크기를 모르는 모델');
  assert.equal(lastContext([...msgs, { id: 'e', role: 'agent', agentId: 'x', handoff: true, restart: true, text: '메모' }], 'x'), null, '새 대화로 바꿈');
});

// ── 앱으로 ──
const S = (id) => t.app.store.getSession(id);
const mk = async (name, role, extra = {}) => (await t.api('POST', '/api/agents', { name, role, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual', ...extra })).json;
const mkTeam = async (name, stages) => (await t.api('POST', '/api/teams', { name, stages })).json;
const shown = (c) => ({ goal: c.goal, criteria: c.criteria, outOfScope: c.outOfScope, userDecides: c.userDecides, ...(c.checks ? { checks: c.checks } : {}), ...(c.keep ? { keep: c.keep } : {}) });
const goalCards = (s) => s.messages.filter((m) => m.role === 'proposal' && m.kind === 'goal');
const idle = (sid) => !t.app.orch.ctx.has(sid);
async function team3(tag) {
  const r = await mk(`${tag}조사`, '조사');
  const b = await mk(`${tag}빌드`, '빌드');
  const v = await mk(`${tag}검수`, '검수');
  return mkTeam(`${tag}팀`, [{ label: '조사', agentIds: [r.id] }, { label: '빌드', agentIds: [b.id] }, { label: '검수', agentIds: [v.id] }]);
}
async function goal(teamId, signal, auto) {
  const s = (await t.api('POST', '/api/sessions', { teamId })).json;
  await t.api('PATCH', `/api/sessions/${s.id}`, { goalMode: true });
  await t.api('POST', `/api/sessions/${s.id}/messages`, { text: '정리해 줘' });
  await t.waitFor(() => S(s.id).mission?.status === 'draft' && idle(s.id), 20000, '목표 카드');
  const c = goalCards(S(s.id)).at(-1);
  const r = await t.api('POST', `/api/sessions/${s.id}/mission/confirm`, {
    missionId: S(s.id).mission.id, expected: shown(c), work: 'stages', edited: { ...shown(c), goal: `${signal} 목표` },
    review: { reviewerId: c.review.reviewerId, droppable: c.review.droppable, drop: c.review.droppable.map((d) => d.index) }, prep: { research: false, meeting: false }, auto,
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return s.id;
}
const chainEnded = (sid) => t.waitFor(() => S(sid).autoChain?.status === 'ended' && idle(sid), 90000, '묶음 끝');
// 구독 한도 % 상한(결정 0026)을 끄고 돈다: 92% 기록이 목표 도중의 상한 질문을 부르지 않게(가드는 상한이 꺼져 있어도 90%로 본다)
async function capOff(fn) {
  await t.api('PUT', '/api/settings', { limitCap: 0 });
  try { return await fn(); } finally { await t.api('PUT', '/api/settings', { limitCap: 90 }); t.app.orch.usage.forget('claude'); }
}

test('4. 스스로 이어 가기 + 요금 가드: 위험하면 다음 목표를 시작하지 않고 묶음 보고에 까닭(AI·%·초기화), 스위치를 끄면 지금처럼 이어 감', async () => {
  await app();
  const tm = await team3('가드');
  await capOff(async () => {
    // 첫 목표의 실행이 5시간 창 92%(3시간 뒤 초기화)를 알린다 → 못 채운 것이 있어도 다음 목표를 시작하지 않는다
    const sid = await goal(tm.id, 'GUARD92 REVIEWEXTRA', { on: true, goals: 3, calls: 100 });
    await chainEnded(sid);
    const s = S(sid);
    const ch = s.autoChain;
    assert.deepEqual([ch.n, ch.stop.why, goalCards(s).length], [0, 'usage', 1], '두 번째 목표 없음');
    const rep = s.messages.findLast((m) => m.kind === 'chain');
    const w = t.app.store.usage.limits.claude.windows.five_hour;
    assert.equal(w.pct, 92);
    assert.equal(rep.stop.text, `다음 목표를 시작하기 전에 본 구독 한도가 위험해서 멈췄어(요금 가드): Claude: 5시간 창 92% · ${clock(w.resetsAt * 1000)} 초기화`);
  });
  await capOff(async () => {
    // 같은 기록인데 요금 가드를 끄면 지금과 같다: 다음 목표를 시작하고 목표 수 상한에서 멈춘다
    const sid = await goal(tm.id, 'GUARD92 REVIEWEXTRA', { on: true, goals: 1, calls: 100, guard: false });
    assert.equal(S(sid).autoChain.guard, false);
    await chainEnded(sid);
    const ch = S(sid).autoChain;
    assert.deepEqual([ch.n, ch.stop.why], [1, 'goals']);
    assert.ok(!S(sid).mission.log.some((x) => x.text.startsWith('요금 가드: ')), '가드를 안 봤다');
  });
});

test('5. 사용률을 모르는 AI 는 막지 않고 "모름"으로 진행 기록에 적는다', async () => {
  await app();
  const tm = await team3('모름');
  t.app.orch.usage.forget('claude');
  const sid = await goal(tm.id, 'REVIEWEXTRA', { on: true, goals: 1, calls: 100 });
  await chainEnded(sid);
  const s = S(sid);
  assert.deepEqual([s.autoChain.n, s.autoChain.stop.why], [1, 'goals']);
  // 가짜 CLI 의 한도 기록은 이미 지난 창이라 "모름"
  assert.ok(s.mission.log.some((x) => x.kind === 'auto' && x.text === '요금 가드: Claude: 사용률 모름(막지 않음)'), JSON.stringify(s.mission.log.map((x) => x.text)));
  assert.equal(s.autoChain.guard, undefined, '기본 켜짐(따로 적지 않음)');
});

test('6. 맥락 %: 마지막 API 호출의 입력(캐시 포함) ÷ 창 크기, 80% 넘으면 같은 AI 로 요약해서 새 대화로 이어 감(인수인계 메모 흐름)', async () => {
  await app();
  const a = await mk('맥락', '조사', { model: 'claude-haiku-4-5' });
  const tm = await mkTeam('맥락팀', [{ label: '조사', agentIds: [a.id] }]);
  const sid = (await t.api('POST', '/api/sessions', { teamId: tm.id })).json.id;
  // 이어 가는 대화가 없으면 새 대화로 바꿀 게 없다(400)
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: '안녕' });
  await t.waitFor(() => idle(sid) && S(sid).messages.some((m) => m.role === 'agent' && m.status === 'done'), 20000, '첫 답');
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'CTXFULL 이어서 해 줘' });
  await t.waitFor(() => idle(sid) && S(sid).messages.filter((m) => m.role === 'agent' && m.status === 'done').length >= 2, 20000, '둘째 답');
  let s = S(sid);
  const last = s.messages.findLast((m) => m.role === 'agent');
  assert.deepEqual(last.context, { tokens: 170000 }, '결과의 usage(여러 호출 합)가 아니라 API 호출 하나의 입력');
  assert.equal(lastContext(s.messages, a.id).pct, 85);
  const done = (id) => t.events.find((e) => e.type === 'messageDone' && e.data.messageId === id)?.data;
  assert.deepEqual(done(last.id).context, { tokens: 170000 }, '화면이 실행 끝 이벤트로 맥락 값을 받는다');
  const oldSid = s.providerSessions[a.id];
  assert.ok(oldSid);
  // 같은 AI 가 메모를 쓰고(새 AI 호출 경로 없음: 인수인계 메모 요청 그대로), 끝나면 CLI 대화를 잊는다
  const from = t.fakeLog().length;
  const r = await t.api('POST', `/api/sessions/${sid}/handoff`, { agentId: a.id, restart: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await t.waitFor(() => idle(sid) && S(sid).messages.some((m) => m.handoff && m.status === 'done'), 20000, '메모');
  s = S(sid);
  const memo = s.messages.find((m) => m.handoff);
  assert.deepEqual([String(memo.agentId), memo.restart], [String(a.id), true]);
  assert.equal(s.providerSessions[a.id], undefined, '다음 차례는 새 대화');
  assert.equal(lastContext(s.messages, a.id), null);
  assert.equal(done(memo.id).restart, true, '화면이 새 대화로 바꾼 메모임을 받는다');
  const memoCall = t.fakeLog().slice(from).find((l) => l.cli === 'claude' && l.args);
  assert.equal(memoCall.args[memoCall.args.indexOf('--resume') + 1], oldSid, '메모는 원래 대화에서 쓴다');
  // 다음 말: --resume 없이 새 대화로, 맨 앞에 자기 메모를 받는다
  const from2 = t.fakeLog().length;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: '계속해 줘' });
  await t.waitFor(() => idle(sid) && S(sid).messages.filter((m) => m.role === 'agent' && m.status === 'done').length >= 4, 20000, '새 대화 답');
  const log2 = t.fakeLog().slice(from2);
  const call = log2.find((l) => l.cli === 'claude' && l.args);
  assert.ok(!call.args.includes('--resume'), '새 대화');
  const body = log2.filter((l) => l.cli === 'claude' && l.text !== undefined).map((l) => promptBody(l.text)).join('\n');
  assert.ok(body.includes('[인수인계 메모]'), '자기 메모를 받는다');
  // 보통 인수인계 메모(restart 아님)는 지금처럼 쓴 본인에게 주지 않는다
  const r2 = await t.api('POST', `/api/sessions/${sid}/handoff`, { agentId: a.id });
  assert.equal(r2.status, 200);
  await t.waitFor(() => idle(sid) && S(sid).messages.filter((m) => m.handoff && m.status === 'done').length === 2, 20000, '보통 메모');
  assert.ok(S(sid).providerSessions[a.id], '보통 메모는 대화를 그대로 둔다');
  // 이어 가는 대화가 없는 에이전트는 400
  const b = await mk('맥락2', '조사');
  const sid2 = (await t.api('POST', '/api/sessions', { teamId: (await mkTeam('맥락팀2', [{ label: '조사', agentIds: [b.id] }])).id })).json.id;
  S(sid2).messages.push({ id: 'mx', role: 'agent', agentId: b.id, text: '답', status: 'done', createdAt: Date.now() });
  const bad = await t.api('POST', `/api/sessions/${sid2}/handoff`, { agentId: b.id, restart: true });
  assert.equal(bad.status, 400);
});
