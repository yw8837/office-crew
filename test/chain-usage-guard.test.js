// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 요금 가드·한도 소진 예측·대화 맥락 %(결정 0050). 가짜 CLI 만 쓴다(실제 AI 사용량 0). 고정 sleep 없이 waitFor 로 기다린다
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { bindLang } from '../server/i18n.js';
import { guardCheck, clock, SOON_MS, dayShare } from '../server/usage-guard.js';
import { noteWeekly } from '../server/budget.js';
import { autoStopText } from '../server/mission.js';
import { pushSample, forecast, pickForecast, contextWindow, contextPct, lastContext, CONTEXT_FULL, HIST_MAX } from '../public/js/usage-forecast.js';
import { startTestApp, promptBody } from './helpers.js';

bindLang(() => 'ko'); // 순수 함수의 문구(한국어 원문)를 검사한다
let t = null;
const app = async () => (t ||= await startTestApp());
after(async () => { if (t) { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } } });

const H = 3600e3;
const NOW = Date.UTC(2026, 11, 13, 3, 0, 0);
const sec = (ms) => Math.floor(ms / 1000);
const label = (p) => ({ claude: 'Claude', codex: 'GPT' }[p] || p);

test('1. 요금 가드 순수 함수: 5시간 창은 곧 초기화면 남은 걸 쓰고, 다 찬 창은 멈추고(곧 초기화면 계속), 주간 창은 하루 몫을 넘으면 멈춤. 모르는 AI 는 막지 않음', () => {
  const settings = { limitCap: 90, dailyBudget: true, dailyBudgetPercent: 13 };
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
  // 이미 다 찬 창(100%): 멈춘다(한도 대기에 맡기면 그 AI 로 시작해 일 단계에서 사람을 기다리며 멈춘다). 곧(30분 안) 초기화되면 계속, 초기화 시각을 모르면 멈춤
  g = guardCheck({ providers: ['claude'], limits: { claude: { windows: { five_hour: { pct: 100, resetsAt: far } }, observedAt: NOW, status: 'rejected' } }, settings, now: NOW, label });
  assert.equal(g.stop, true);
  assert.equal(g.text, `Claude: 5시간 창 다 참 · ${clock(far * 1000)} 초기화`);
  g = guardCheck({ providers: ['claude'], limits: { claude: { windows: { five_hour: { pct: 100, resetsAt: soon } }, observedAt: NOW, status: 'rejected' } }, settings, now: NOW, label });
  assert.equal(g.stop, false);
  assert.match(g.text, /^Claude: 괜찮음\(가장 찬 창 100%\) · 5시간 창 100%지만 곧 초기화/);
  g = guardCheck({ providers: ['claude'], limits: { claude: { windows: { five_hour: { pct: 100 } }, observedAt: NOW } }, settings, now: NOW, label });
  assert.deepEqual([g.stop, g.text], [true, 'Claude: 5시간 창 다 참 · 초기화 시각 모름']);
  // 사용률 없는 거절 기록의 창(초기화 시각 있음)도 다 찬 것으로 본다. 주간 창도 다 찼고 곧 초기화면 계속
  assert.equal(guardCheck({ providers: ['claude'], limits: { claude: { windows: { five_hour: { resetsAt: far } }, observedAt: NOW, status: 'rejected' } }, settings, now: NOW }).stop, true);
  assert.equal(guardCheck({ providers: ['claude'], limits: { claude: { windows: { seven_day: { pct: 100, resetsAt: soon } }, observedAt: NOW } }, settings, now: NOW }).stop, false);
  // 주간 창은 곧 초기화여도 상한 이상이면 멈춤
  assert.equal(guardCheck({ providers: ['claude'], limits: { claude: { windows: { seven_day: { pct: 95, resetsAt: soon } }, observedAt: NOW } }, settings, now: NOW }).stop, true);
  // 주간 창 30%(상한 아래)인데 오늘 20%p 씀(하루 예산 설정이 켜져 있어 하루 몫 13%p, 넘음) → 멈춤
  const wk = { pct: 30, resetsAt: sec(NOW + 50 * H) };
  const base = { ...noteWeekly(null, { pct: 10, resetsAt: wk.resetsAt }, NOW), week: wk };
  g = guardCheck({ providers: ['claude'], limits: { claude: { windows: { seven_day: wk }, observedAt: NOW } }, dayBase: { claude: base }, settings, now: NOW, label });
  assert.equal(g.stop, true);
  assert.equal(g.text, `Claude: 주간 창 30% · 오늘 20%p 써서 하루 몫 13%p를 넘음 · ${clock(wk.resetsAt * 1000)} 초기화`);
  // 하루 몫 안(오늘 5%p) → 괜찮음
  assert.equal(guardCheck({ providers: ['claude'], limits: { claude: { windows: { seven_day: { ...wk, pct: 15 } }, observedAt: NOW } }, dayBase: { claude: { ...base, week: { ...wk, pct: 15 } } }, settings, now: NOW }).stop, false);
  // 하루 예산이 꺼져 있으면 하루 몫 = 오늘 시작 때 남은 % ÷ 초기화까지 남은 날 수(하루 미만이면 1일)
  const off = { limitCap: 90, dailyBudget: false, dailyBudgetPercent: 13 };
  assert.equal(dayShare(off, base, NOW), 43.2, '90% ÷ 50시간(2.08일)');
  assert.equal(guardCheck({ providers: ['claude'], limits: { claude: { windows: { seven_day: wk }, observedAt: NOW } }, dayBase: { claude: base }, settings: off, now: NOW }).stop, false, '20%p < 43.2%p');
  const wk6 = { pct: 30, resetsAt: sec(NOW + 6 * 24 * H) };
  const base6 = { ...noteWeekly(null, { pct: 10, resetsAt: wk6.resetsAt }, NOW), week: wk6 };
  assert.equal(dayShare(off, base6, NOW), 15, '90% ÷ 6일');
  g = guardCheck({ providers: ['claude'], limits: { claude: { windows: { seven_day: wk6 }, observedAt: NOW } }, dayBase: { claude: base6 }, settings: off, now: NOW, label });
  assert.deepEqual([g.stop, g.text], [true, `Claude: 주간 창 30% · 오늘 20%p 써서 하루 몫 15%p(남은 양 ÷ 남은 날)를 넘음 · ${clock(wk6.resetsAt * 1000)} 초기화`]);
  const base12 = { ...noteWeekly(null, { pct: 50, resetsAt: sec(NOW + 12 * H) }, NOW), week: { pct: 60, resetsAt: sec(NOW + 12 * H) } };
  assert.equal(dayShare(off, base12, NOW), 50, '하루 미만이면 1일로');
  assert.equal(dayShare({ dailyBudget: true, dailyBudgetPercent: 20 }, base12, NOW), 20, '하루 예산이 켜져 있으면 그 값');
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
  // 늦게 온 옛 시각 기록은 버린다(그대로 두면 마지막 기록이 옛것이 돼 예측이 사라진다)
  const late = pushSample(h, { pct: 70, resetsAt: r }, NOW - 3 * H);
  assert.equal(late, h);
  assert.equal(forecast(late, 'five_hour', NOW + 15 * 60e3).state, 'out');
  // 같은 값이 이어지면 그 값의 첫 기록은 두고 끝 기록만 고친다(평탄한 구간의 시작이 밀리지 않게)
  let flat = [];
  for (let i = 0; i < 30; i++) flat = pushSample(flat, { pct: 20, resetsAt: sec(NOW + 3 * H) }, NOW - 30 * 59e3 + i * 59e3);
  assert.deepEqual(flat.map((x) => x.t), [NOW - 30 * 59e3, NOW - 59e3]);
  // 기록이 많아도 이 창의 첫 기록은 남는다(주간 창 평균 속도의 기준)
  let many = [];
  for (let i = 0; i < HIST_MAX + 10; i++) many = pushSample(many, { pct: i, resetsAt: sec(NOW + 100 * H) }, NOW - 60 * H + i * 60e3);
  assert.deepEqual([many.length, many[0].pct, many.at(-1).pct], [HIST_MAX, 0, HIST_MAX + 9]);
  // 사용률이 그대로면 여유(속도 0). 주간 창은 이 창에서 처음 본 기록부터의 평균 속도, 6시간 이상 지켜봤을 때만
  const w = [{ t: NOW - 7 * H, pct: 30, r: sec(NOW + 48 * H) }, { t: NOW, pct: 30, r: sec(NOW + 48 * H) }];
  assert.deepEqual([forecast(w, 'seven_day', NOW).state, forecast(w, 'seven_day', NOW).endPct], ['ok', 30]);
  assert.equal(forecast([{ ...w[0], t: NOW - 5 * H }, w[1]], 'seven_day', NOW), null, '6시간이 안 됨');
  // 바쁜 한 시간에 3%p(초기화 5일 뒤): 그 기울기로 며칠을 그어 "바닥남"을 내지 않는다
  const r5 = sec(NOW + 5 * 24 * H);
  let busy = [];
  for (let i = 0; i <= 6; i++) busy = pushSample(busy, { pct: 30 + i * 0.5, resetsAt: r5 }, NOW - H + i * 10 * 60e3);
  assert.equal(forecast(busy, 'seven_day', NOW), null, '한 시간뿐');
  // 같은 바쁜 한 시간이라도 앞서 9시간 조용했으면 평균(10시간에 3%p, 시간당 0.3%p)으로 → 5일(120시간) 뒤 33 + 36 = 69%, 여유
  busy = pushSample([], { pct: 30, resetsAt: r5 }, NOW - 10 * H);
  busy = pushSample(busy, { pct: 30, resetsAt: r5 }, NOW - H);
  for (let i = 1; i <= 6; i++) busy = pushSample(busy, { pct: 30 + i * 0.5, resetsAt: r5 }, NOW - H + i * 10 * 60e3);
  f = forecast(busy, 'seven_day', NOW);
  assert.deepEqual([f.state, f.endPct, f.perHour], ['ok', 69, 0.3]);
  // AI 하나의 한 줄: 바닥나는 창이 먼저
  const p = pickForecast({ seven_day: w, five_hour: h }, NOW + 15 * 60e3);
  assert.deepEqual([p.key, p.state], ['five_hour', 'out']);
  assert.equal(pickForecast({}, NOW), null);
});

test('3. 맥락 %: 아는 모델만(모르는 모델은 null), CLI 가 알린 창이 먼저, 마지막 실행 기준, 새 대화로 바꾼 뒤에는 없음', () => {
  assert.equal(contextWindow('claude-haiku-4-5'), 2e5);
  assert.equal(contextWindow('claude-haiku-4-5-20251001'), 2e5, '날짜 꼬리');
  assert.equal(contextWindow('claude-opus-5-5'), 1e6);
  assert.equal(contextWindow('claude-opus-5-6'), 1e6);
  assert.equal(contextWindow('claude-sonnet-5-6'), 1e6);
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
  // 카드 전용 대화의 답(이 에이전트의 세션 대화가 아님)·도는 중인 답은 보지 않는다
  assert.equal(lastContext([...msgs, { id: 'e', role: 'agent', agentId: 'x', model: 'claude-haiku-4-5', context: { tokens: 10000 }, cardConv: true }], 'x').msgId, 'd');
  assert.equal(lastContext([...msgs, { id: 'e', role: 'agent', agentId: 'x', status: 'running' }], 'x').msgId, 'd');
  // 마지막 답을 다른 AI 가 했으면(맥락 값 없음) 옛 Claude % 를 보이지 않는다
  assert.equal(lastContext([...msgs, { id: 'e', role: 'agent', agentId: 'x', model: 'gpt-x', provider: 'codex', status: 'done' }], 'x'), null);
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

test('7. 다 찬 창(5시간 창 100%, 한 시간 뒤 초기화)이면 멈춘다. 멈출 상황이면 진행자의 다음 목표 찾기(1호출)도 부르지 않는다', async () => {
  await app();
  const tm = await team3('다참');
  const FIND = /^\[다음 목표 찾기\]$/m;
  const finds = (from) => t.fakeLog().slice(from).filter((l) => l.cli === 'claude' && l.text !== undefined && FIND.test(promptBody(l.text))).length;
  t.app.store.settings.failover = false; // 한도에 걸린 판정을 다른 AI 로 넘기지 않게(사람이 받아들임으로 끝낸다)
  try {
    const from = t.fakeLog().length;
    // 가짜 판정이 한도 오류와 5시간 창 100%(한 시간 뒤 초기화)를 알린다 → 판정 한도 대기에서 받아들임 → 못 채운 것이 없으니 원래는 찾기를 부를 자리
    const sid = await goal(tm.id, 'REVIEWQUOTA', { on: true, goals: 3, calls: 100 });
    await t.waitFor(() => S(sid).runs.at(-1)?.hold?.reason === 'quota', 60000, '한도 대기');
    const r = await t.api('POST', `/api/sessions/${sid}/control`, { action: 'accept', runId: S(sid).runs.at(-1).id });
    assert.equal(r.json.ok, true);
    await chainEnded(sid);
    const s = S(sid);
    const w = t.app.store.usage.limits.claude.windows.five_hour;
    assert.deepEqual([s.mission.status, s.autoChain.n, s.autoChain.stop.why, finds(from)], ['accepted', 0, 'usage', 0]);
    assert.equal(s.mission.autoFind.status, 'usage');
    assert.equal(s.messages.findLast((m) => m.kind === 'chain').stop.text, `다음 목표를 시작하기 전에 본 구독 한도가 위험해서 멈췄어(요금 가드): Claude: 5시간 창 다 참 · ${clock(w.resetsAt * 1000)} 초기화`);
  } finally { t.app.store.settings.failover = true; t.app.orch.usage.forget('claude'); }
});
