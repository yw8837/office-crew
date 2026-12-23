// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 합격 기준 도중에 바꾸기(결정 0014 개정 2026-12-09): 도는 목표의 기준을 더하기·고치기·빼기. 지금 차례는 그대로 끝내고 다음 차례 경계부터 새 기준을 쓴다.
// 다음 차례 프롬프트에 바뀐 것을 표식 안에 알리고, 기준 판정(교차 검수 포함)과 완주 보고가 새 기준을 쓴다. 가짜 CLI 만 쓴다(실제 AI 사용량 0)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../server/index.js';
import { bindLang } from '../server/i18n.js';
import { critView, cleanCritList, critIds, critDiff, applyCritEdit, critChangePrompt, critMerge, critWords, REMOVED_MAX, CRIT_COUNT } from '../server/mission.js';
import { buildReport, reportText } from '../server/report.js';
import { startTestApp, promptBody, freePort } from './helpers.js';

bindLang(() => 'ko'); // 순수 함수의 문구(한국어 원문)를 검사한다
let t = null;
// 교차 검수의 둘째 검수자를 고를 수 있게 CLI 를 로그인된 것으로 둔다(cross-review 시험과 같다)
const login = () => { t.app.providers.detected = { ...(t.app.providers.detected || {}), claude: { installed: true, loggedIn: true }, codex: { installed: true, loggedIn: true } }; };
const app = async () => { if (!t) { t = await startTestApp(); login(); } return t; };
after(async () => { if (t) { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } } });

const S = (id) => t.app.store.getSession(id);
const idle = (sid) => !t.app.orch.ctx.has(sid);
const ctl = (sid, action, extra = {}) => t.api('POST', `/api/sessions/${sid}/control`, { action, ...extra });
const mk = async (name, role) => (await t.api('POST', '/api/agents', { name, role, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual' })).json;
const mkTeam = async (name, stages) => (await t.api('POST', '/api/teams', { name, stages })).json;
const shown = (c) => ({ goal: c.goal, criteria: c.criteria, outOfScope: c.outOfScope, userDecides: c.userDecides });
const prompts = (from) => t.fakeLog().slice(from).filter((l) => l.cli === 'claude' && l.text !== undefined).map((l) => promptBody(l.text));
const mark = () => t.fakeLog().length;
const reviews = (from) => prompts(from).filter((p) => p.includes('[기준 판정 — '));
const waitEnd = (sid) => t.waitFor(() => idle(sid) && !['active', 'waiting'].includes(S(sid).mission.status), 60000, '목표 끝');
const waitAsk = (sid, round) => t.waitFor(() => S(sid).runs.at(-1)?.hold?.reason === 'mission' && S(sid).mission.round === round, 30000, `${round}회차 뒤 묻기`);
// 화면이 하는 것처럼: 지금 보이는 목록(base)과 새 목록을 보낸다
const view = (sid) => critView(S(sid).mission);
const edit = (sid, base, criteria, extra = {}) => t.api('POST', `/api/sessions/${sid}/mission/criteria`, { missionId: S(sid).mission.id, base, criteria, ...extra });
const report = (sid) => S(sid).messages.findLast((x) => x.role === 'proposal' && x.kind === 'report');
// 무작위 표식(기준 xxxxxxxx 시작/끝) 밖에 그 글이 나온 수
const outside = (p, line) => {
  let n = 0;
  for (let at = p.indexOf(line); at >= 0; at = p.indexOf(line, at + 1)) {
    const open = [...p.slice(0, at).matchAll(/--- 기준 ([0-9a-f]{8}) 시작 ---/g)].at(-1);
    const close = p.slice(at).match(/--- 기준 ([0-9a-f]{8}) 끝 ---/);
    if (!(open && close && open[1] === close[1] && !p.slice(open.index, at).includes(`--- 기준 ${open[1]} 끝 ---`))) n++;
  }
  return n;
};
let gates = 0;
const gate = () => `ce${++gates}`;
const open = (tag) => fs.writeFileSync(`${process.env.FAKE_LOG}.gate-${tag}`, '');
// 요청 → 목표 카드 → (목표 문장을 신호어가 든 것으로 고쳐서) 확인. extra: 확인 본문에 더할 것(work·prep·cross)
async function goal(teamId, signal, extra = () => ({})) {
  const s = (await t.api('POST', '/api/sessions', { teamId })).json;
  assert.equal((await t.api('PATCH', `/api/sessions/${s.id}`, { goalMode: true })).status, 200);
  await t.api('POST', `/api/sessions/${s.id}/messages`, { text: '정리해 줘' });
  await t.waitFor(() => S(s.id).mission?.status === 'draft' && idle(s.id), 20000, '목표 카드');
  const c = S(s.id).messages.findLast((m) => m.role === 'proposal' && m.kind === 'goal');
  const review = { reviewerId: c.review.reviewerId, droppable: c.review.droppable, drop: c.review.droppable.map((d) => d.index) };
  const r = await t.api('POST', `/api/sessions/${s.id}/mission/confirm`, { missionId: S(s.id).mission.id, expected: shown(c), review, edited: { ...shown(c), goal: `${signal} 목표` }, ...extra(c) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return s.id;
}

test('1. 순수 함수: 다듬기·번호·차이·반영(통과한 기준을 고치면 다시 판정, 뺀 기준은 removed)·알림 프롬프트·보고', () => {
  // 다듬기: 아는 id 만, 같은 id 두 번이면 두 번째는 새 기준, 빈 글은 뺀다, 글자 수는 목표 카드와 같다
  assert.equal(cleanCritList(null), null);
  assert.equal(cleanCritList({ text: 'x' }), null);
  const clean = cleanCritList([{ id: 'c1', text: ' 첫 줄\n둘째 줄 ', check: 'npm test' }, { id: 'c1', text: '같은 id' }, { id: 'c9', text: '모르는 id' }, { text: '   ' }, '글만', { id: 'c2', text: 'x'.repeat(400), check: 'y'.repeat(300) }], new Set(['c1', 'c2']));
  assert.deepEqual(clean.map((c) => c.id), ['c1', '', '', '', 'c2']);
  assert.deepEqual([clean[0].text, clean[0].check, clean[3].text], ['첫 줄 둘째 줄', 'npm test', '글만']);
  assert.deepEqual([clean[4].text.length, clean[4].check.length], [300, 200]);
  // 번호: 지금 기준·대기 목록·뺀 기준의 가장 큰 번호 다음(뺀 기준 번호는 다시 쓰지 않는다)
  const base = { criteria: [{ id: 'c1' }, { id: 'c2' }], removed: [{ id: 'c5' }] };
  assert.deepEqual(critIds(base, [{ id: 'c1', text: 'a' }, { id: '', text: 'b' }, { id: '', text: 'c' }]).map((c) => c.id), ['c1', 'c6', 'c7']);
  // 반영
  const m = {
    criteria: [
      { id: 'c1', text: '그대로', status: 'pass', evidence: 'e1', check: 'h1' },
      { id: 'c2', text: '고칠 것', status: 'pass', evidence: 'e2', one: true },
      { id: 'c3', text: '뺄 것', status: 'fail', evidence: 'e3' },
    ],
    repeatFail: ['c3', 'c1', 'c2'],
  };
  assert.equal(applyCritEdit(m), null, '대기가 없으면 아무것도 안 한다');
  const list = [{ id: 'c1', text: '그대로', check: 'h1' }, { id: 'c2', text: '고친 것 <b>', check: '' }, { id: 'c4', text: '더한 것', check: '새 확인' }];
  const d0 = critDiff(m.criteria, list);
  assert.deepEqual([d0.added.map((c) => c.id), d0.edited.map((c) => c.id), d0.removed.map((c) => c.id), d0.same], [['c4'], ['c2'], ['c3'], false]);
  assert.equal(critWords(d0), '더함 c4 · 고침 c2 · 뺌 c3');
  assert.deepEqual(critDiff(m.criteria, [...m.criteria].reverse().map((c) => ({ id: c.id, text: c.text, check: c.check || '' }))), { added: [], edited: [], removed: [], same: true, order: true });
  m.critEdit = { list, at: 1, extra: 2 };
  assert.deepEqual(critView(m).map((c) => c.id), ['c1', 'c2', 'c4'], '대기가 있으면 화면은 대기 목록을 본다');
  const keep = m.criteria[0];
  const d = applyCritEdit(m, 1234);
  assert.ok(!('critEdit' in m));
  assert.equal(m.criteria[0], keep, '그대로인 기준은 판정·근거 그대로');
  assert.deepEqual(m.criteria[1], { id: 'c2', text: '고친 것 <b>', status: 'open', evidence: '', changed: 'edited' }, '통과한 기준을 고치면 다시 판정 대상');
  assert.deepEqual(m.criteria[2], { id: 'c4', text: '더한 것', status: 'open', evidence: '', check: '새 확인', changed: 'added' });
  assert.deepEqual(m.removed, [{ id: 'c3', text: '뺄 것', status: 'fail', at: 1234 }]);
  assert.deepEqual(m.repeatFail, ['c1'], '고치거나 뺀 기준은 연속 불합격에서 빠진다');
  assert.deepEqual(critView(m).map((c) => c.id), ['c1', 'c2', 'c4']);
  // 알림 프롬프트: 머리·설명·표식 안의 바뀐 줄(< > 는 전각)
  const p = critChangePrompt(d, 'abcd1234');
  assert.ok(p.startsWith('[합격 기준이 바뀜 — 사용자가 바꿈]\n'), p);
  assert.ok(p.includes('--- 기준 abcd1234 시작 ---\n- 더함 c4: 더한 것\n  확인 방법: 새 확인\n- 고침 c2: 고친 것 ＜b＞\n- 뺌 c3: 뺄 것\n--- 기준 abcd1234 끝 ---'), p);
  assert.ok(p.includes('고친 기준과 더한 기준은 다시 판정받고, 뺀 기준은 더 채우지 않아도 돼.'));
  // 알림 합치기: 같은 기준은 뒤 것만
  const a1 = { added: [{ id: 'c4', text: 'x' }], edited: [{ id: 'c2', text: 'y' }], removed: [] };
  const a2 = { added: [], edited: [{ id: 'c4', text: 'x2' }], removed: [{ id: 'c2', text: 'y' }] };
  assert.deepEqual(critMerge(a1, a2), { added: [], edited: [{ id: 'c4', text: 'x2' }], removed: [{ id: 'c2', text: 'y' }] });
  assert.equal(critMerge(null, a2), a2);
  // 뺀 기준 기록은 REMOVED_MAX 개까지(오래된 것부터 버린다)
  const many = { criteria: [{ id: 'c1', text: 'k', status: 'open', evidence: '' }], removed: Array.from({ length: REMOVED_MAX }, (_, k) => ({ id: `c${k + 100}`, text: 'old', status: 'open', at: 0 })) };
  many.critEdit = { list: [{ id: 'c200', text: '새', check: '' }] };
  applyCritEdit(many);
  assert.equal(many.removed.length, REMOVED_MAX);
  assert.equal(many.removed.at(-1).id, 'c1');
  // 보고: 뺀 기준은 "사용자가 뺌"으로, 바꾼 기준은 changed 칸
  const r = buildReport({ m: { id: 'g1', goal: '목표', status: 'accepted', criteria: m.criteria, removed: m.removed, calls: { used: 3, cap: 40 }, log: [] }, messages: [], runs: [], now: 10 });
  assert.deepEqual(r.removed, [{ id: 'c3', text: '뺄 것' }]);
  assert.deepEqual(r.criteria.map((c) => c.changed || ''), ['', 'edited', 'added']);
  assert.ok(reportText(r).includes('- c3 사용자가 뺌: 뺄 것'), reportText(r));
  assert.ok(/^- c2 [^:\n]+ \(사용자가 고침\): 고친 것 <b>$/m.test(reportText(r)) && /^- c4 [^:\n]+ \(사용자가 더함\): 더한 것$/m.test(reportText(r)), reportText(r));
  assert.ok(!('removed' in buildReport({ m: { id: 'g2', goal: '목표', status: 'done', criteria: [], calls: { used: 1, cap: 40 }, log: [] }, messages: [], runs: [], now: 10 })), '뺀 기준이 없으면 칸도 없다');
});

test('2. 단계표: 판정 뒤 묻는 동안 통과한 기준을 고치고 더하면 "한 번 더"의 되돌림 프롬프트에 알림, 다음 검수는 새 기준. 다시 묻는 동안 뺀 기준은 보고에 "사용자가 뺌"', async () => {
  await app();
  const a = await mk('바꿈정리', '정리');
  const b = await mk('바꿈분석', '분석');
  const tm = await mkTeam('바꿈팀', [{ label: '정리', agentIds: [a.id] }, { label: '분석', agentIds: [b.id] }]);
  const from = mark();
  const sid = await goal(tm.id, 'REVIEWFAIL2');
  await waitAsk(sid, 2);
  assert.deepEqual(S(sid).mission.criteria.map((c) => [c.id, c.status]), [['c1', 'fail'], ['c2', 'pass']]);
  // 잘못된 요청: 다른 목표·보던 목록이 다름·빈 목록·너무 많음·배열 아님
  const base = view(sid);
  assert.equal((await edit(sid, base, [{ id: 'c1', text: 'x' }], { missionId: 'nope' })).status, 409);
  const stale = await edit(sid, [{ id: 'c1', text: '옛 글', check: '' }], [{ id: 'c1', text: 'x' }]);
  assert.deepEqual([stale.status, stale.json.criteria], [409, base], '보던 목록이 다르면 지금 목록을 같이 준다');
  assert.equal((await edit(sid, base, [{ text: '  ' }])).status, 400);
  assert.equal((await edit(sid, base, Array.from({ length: CRIT_COUNT + 1 }, (_, k) => ({ text: `기준 ${k}` })))).status, 400);
  assert.equal((await edit(sid, base, 'x')).status, 400);
  const same = await edit(sid, base, base);
  assert.deepEqual([same.status, same.json.same, S(sid).mission.critEdit], [200, true, undefined], '바뀐 게 없으면 대기도 없다');
  // 통과한 c2 를 고치고 c3 을 더한다 → 대기만, 지금 기준과 묻는 창은 그대로
  const r = await edit(sid, base, [base[0], { id: 'c2', text: '고친 기준 2' }, { text: '더한 기준 3', check: '더한 확인' }]);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.pending, r.json.criteria.map((c) => c.id), r.json.extra], [true, ['c1', 'c2', 'c3'], 2], '되돌릴 단계 1명 + 판정 1번');
  let m = S(sid).mission;
  assert.deepEqual(m.criteria.map((c) => [c.id, c.status]), [['c1', 'fail'], ['c2', 'pass']], '반영은 다음 차례 경계에서');
  assert.deepEqual(m.critEdit.list.map((c) => c.id), ['c1', 'c2', 'c3']);
  assert.equal(m.log.at(-1).kind, 'criteria');
  assert.equal(m.log.at(-1).by, 'user');
  assert.ok(m.log.at(-1).text.includes('더함 c3 · 고침 c2') && m.log.at(-1).text.includes('다음 차례부터'), m.log.at(-1).text);
  // 지금 기준으로 되돌리면 대기도 지운다 → 다시 바꾼다
  const back = await edit(sid, view(sid), base);
  assert.deepEqual([back.json.pending, S(sid).mission.critEdit], [false, undefined]);
  assert.ok(S(sid).mission.log.at(-1).text.includes('되돌렸어'));
  assert.equal((await edit(sid, base, [base[0], { id: 'c2', text: '고친 기준 2' }, { text: '더한 기준 3', check: '더한 확인' }])).json.pending, true);
  // 끝 상태가 정해진 정리 중(m.at.phase sum)에는 못 바꾼다
  const at = S(sid).mission.at;
  S(sid).mission.at = { ...at, phase: 'sum' };
  assert.equal((await edit(sid, view(sid), view(sid).slice(0, 1))).status, 409);
  S(sid).mission.at = at;
  // 한 번 더 → 되돌림 프롬프트에 알림(표식 안), 3회차 검수는 새 기준으로(c2 는 다시 판정받아 통과, c3 도 판정)
  const fromMore = mark();
  assert.equal((await ctl(sid, 'more')).json.ok, true);
  await waitAsk(sid, 3);
  m = S(sid).mission;
  assert.deepEqual(m.criteria.map((c) => [c.id, c.status, c.changed || '']), [['c1', 'fail', ''], ['c2', 'pass', 'edited'], ['c3', 'pass', 'added']]);
  assert.ok(m.log.some((x) => x.kind === 'criteria' && !x.by && x.text.startsWith('바꾼 합격 기준을 이 차례부터 써(더함 c3 · 고침 c2)')), JSON.stringify(m.log.map((x) => x.text)));
  const told = prompts(fromMore).filter((p) => p.includes('[합격 기준이 바뀜 — 사용자가 바꿈]'));
  assert.equal(told.length, 1, '바뀐 뒤 첫 단계에만 알린다');
  assert.ok(told[0].includes('- 더함 c3: 더한 기준 3') && told[0].includes('- 고침 c2: 고친 기준 2'), told[0]);
  assert.equal(outside(told[0], '- 더함 c3:'), 0, '바뀐 줄은 표식 안에');
  assert.ok(told[0].includes('[확정된 목표와 합격 기준'), '확정 블록도 새 기준');
  assert.ok(told[0].includes('- 더함 c3: 더한 기준 3\n  확인 방법: 더한 확인'), '확인 방법도 표식 안에');
  assert.ok(!('critNotice' in S(sid).mission), '알림은 처음 넣을 때 목표에서 지운다');
  const rv = reviews(from);
  assert.equal(rv.length, 3);
  assert.ok(!rv[1].includes('고친 기준 2') && !rv[1].includes('더한 기준 3'), '대기 중이던 2회차 검수는 옛 기준');
  assert.ok(/^- c2: 고친 기준 2$/m.test(rv[2]) && /^- c3: 더한 기준 3$/m.test(rv[2]), rv[2]);
  // 다시 묻는 동안 걸린 c1 을 빼고 받아들이기 → 받아들이기 전에 반영, 보고에 "사용자가 뺌"
  const drop = await edit(sid, view(sid), view(sid).slice(1));
  assert.deepEqual([drop.json.pending, drop.json.extra], [true, 0], '빼기만 하면 다시 판정할 것이 없어 호출 어림 0');
  assert.equal((await ctl(sid, 'accept')).json.ok, true);
  await waitEnd(sid);
  m = S(sid).mission;
  assert.deepEqual(m.criteria.map((c) => [c.id, c.status]), [['c2', 'pass'], ['c3', 'pass']]);
  assert.deepEqual(m.removed.map((c) => [c.id, c.text, c.status]), [['c1', '가짜 기준 1', 'fail']]);
  assert.ok(m.log.some((x) => x.kind === 'criteria' && /^바꾼 합격 기준을 이 차례부터 써\(뺌 c1\)\. 남은 호출 \d+\/\d+번\.$/.test(x.text)), '빼기만 하면 다시 판정 문장이 없다');
  const rep = report(sid);
  assert.deepEqual(rep.removed, [{ id: 'c1', text: '가짜 기준 1' }]);
  assert.ok(reportText(rep).includes('- c1 사용자가 뺌: 가짜 기준 1'), reportText(rep));
  assert.equal(reviews(from).length, 3, '빼기만 한 기준은 다시 판정하지 않는다');
  // 끝난 목표는 못 바꾼다
  const ended = await edit(sid, view(sid), view(sid).slice(0, 1));
  assert.equal(ended.status, 409);
});

test('3. 판정 차례 동안 더한 기준: 판정이 끝난 뒤 반영되고, 다른 기준이 다 통과해도 판정 전인 기준이 있으면 저절로 한 번 되돌린다', async () => {
  await app();
  const a = await mk('판중정리', '정리');
  const b = await mk('판중분석', '분석');
  const tm = await mkTeam('판중팀', [{ label: '정리', agentIds: [a.id] }, { label: '분석', agentIds: [b.id] }]);
  const g = gate();
  const from = mark();
  const sid = await goal(tm.id, `GATEREVIEW:${g}`);
  await t.waitFor(() => reviews(from).length === 1, 30000, '1회차 검수 시작');
  const base = view(sid);
  assert.equal((await edit(sid, base, [...base, { text: '판정 중에 더한 기준' }])).json.pending, true);
  open(g);
  await waitEnd(sid);
  const m = S(sid).mission;
  assert.equal(m.status, 'done');
  assert.deepEqual(m.criteria.map((c) => [c.id, c.status, c.changed || '']), [['c1', 'pass', ''], ['c2', 'pass', ''], ['c3', 'pass', 'added']]);
  assert.equal(m.returns, 1);
  assert.ok(m.log.some((x) => x.kind === 'return' && x.text === '되돌림 1번째: "분석" 단계가 사용자가 바꾼 기준 1개를 채우게 다시 해.'), JSON.stringify(m.log.map((x) => x.text)));
  const rv = reviews(from);
  assert.equal(rv.length, 2);
  assert.ok(!rv[0].includes('판정 중에 더한 기준') && /^- c3: 판정 중에 더한 기준$/m.test(rv[1]));
  const told = prompts(from).filter((p) => p.includes('[합격 기준이 바뀜 — 사용자가 바꿈]'));
  assert.equal(told.length, 1);
  assert.ok(told[0].includes('- 더함 c3: 판정 중에 더한 기준'));
});

test('4. 일 카드 + 교차 검수: k2 가 도는 동안 바꾸면 k2 는 옛 기준 그대로, 다음 물결(k3)부터 새 기준. 두 검수자 모두 새 기준으로 판정하고 보고에 "사용자가 뺌"', async () => {
  await app();
  const r = await mk('카바조사', '조사');
  const b1 = await mk('카바빌드1', '빌드');
  const b2 = await mk('카바빌드2', '빌드');
  const v1 = await mk('카바검증', '검수');
  const v2 = await mk('카바레드', '검수');
  const tm = await mkTeam('카바팀', [{ label: '조사', agentIds: [r.id] }, { label: '빌드', agentIds: [b1.id, b2.id] }, { label: '검수', agentIds: [v1.id, v2.id] }]);
  const g = gate();
  const from = mark();
  const sid = await goal(tm.id, `PLANCHAINSAME GATE:k2:${g}`, (c) => {
    assert.ok(c.cross?.secondId, '둘째 검수자 후보가 있다');
    return { prep: { research: false, meeting: false }, work: 'cards', cross: { on: true, secondId: c.cross.secondId } };
  });
  // k1 이 끝나고 k2 가 도는 중에 c2 를 빼고 c3 을 더한다
  await t.waitFor(() => t.app.orch.ctx.get(sid)?.cardDone?.has('k1') && S(sid).messages.find((x) => x.card?.id === 'k2')?.status === 'streaming', 30000, 'k2 도는 중');
  const base = view(sid);
  assert.deepEqual(base.map((c) => c.id), ['c1', 'c2']);
  const res = await edit(sid, base, [base[0], { text: '카드 중에 더한 기준', check: 'npm test' }]);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.extra, 3, '되돌릴 단계 1명 + 교차 검수 판정 2번');
  assert.deepEqual(S(sid).mission.criteria.map((c) => c.id), ['c1', 'c2'], 'k2 차례 동안은 옛 기준');
  open(g);
  await waitEnd(sid);
  const m = S(sid).mission;
  assert.equal(m.status, 'done');
  assert.deepEqual(m.criteria.map((c) => [c.id, c.status, c.changed || '']), [['c1', 'pass', ''], ['c3', 'pass', 'added']]);
  assert.deepEqual(m.removed.map((c) => c.id), ['c2']);
  const all = prompts(from);
  const k2 = all.filter((p) => /^\[일 카드 k2\]$/m.test(p));
  const k3 = all.filter((p) => /^\[일 카드 k3\]$/m.test(p));
  assert.ok(k2.length >= 1 && k2.every((p) => !p.includes('카드 중에 더한 기준')), '도는 중이던 k2 는 옛 기준 그대로');
  assert.equal(k3.length, 1);
  assert.ok(k3[0].includes('[합격 기준이 바뀜 — 사용자가 바꿈]') && k3[0].includes('- 더함 c3: 카드 중에 더한 기준') && k3[0].includes('- 뺌 c2: 가짜 기준 2'), k3[0]);
  assert.equal(outside(k3[0], '가짜 기준 2'), 0, '뺀 기준 글은 알림 표식 안에만(확정 블록에는 없다)');
  assert.ok(k3[0].includes('카드 중에 더한 기준'), '확정 블록도 새 기준');
  // 교차 검수: 두 검수자의 프롬프트 모두 새 기준(c3)이고 뺀 기준이 없다
  const rv = reviews(from);
  assert.equal(rv.length, 2);
  for (const p of rv) {
    assert.ok(/^- c3: 카드 중에 더한 기준$/m.test(p), p.slice(0, 600));
    assert.ok(!p.includes('가짜 기준 2'));
  }
  assert.ok(rv.some((p) => p.includes('레드팀 검수자')), '둘째는 레드팀');
  const rep = report(sid);
  assert.deepEqual(rep.removed, [{ id: 'c2', text: '가짜 기준 2' }]);
  assert.ok(reportText(rep).includes('- c2 사용자가 뺌: 가짜 기준 2'));
});

test('5. 같은 단계를 두 번 되돌려도 알림은 처음 한 번만. 묻는 동안 바꾸고 그만을 고르면 반영하지 않는다', async () => {
  await app();
  const a = await mk('두번정리', '정리');
  const b = await mk('두번분석', '분석');
  const tm = await mkTeam('두번바꿈팀', [{ label: '정리', agentIds: [a.id] }, { label: '분석', agentIds: [b.id] }]);
  const sid = await goal(tm.id, 'REVIEWFAIL2');
  await waitAsk(sid, 2);
  assert.equal((await edit(sid, view(sid), [...view(sid), { text: '두 번 기준 3' }])).json.pending, true);
  const from = mark();
  assert.equal((await ctl(sid, 'more')).json.ok, true);
  await waitAsk(sid, 3);
  const mid = mark();
  assert.equal((await ctl(sid, 'more')).json.ok, true);
  await waitAsk(sid, 4);
  const told = (f) => prompts(f).filter((p) => p.includes('[합격 기준이 바뀜 — 사용자가 바꿈]')).length;
  assert.equal(told(from), 1, '첫 되돌림에만');
  assert.equal(told(mid), 0, '같은 단계를 다시 돌 때는 안 넣는다');
  assert.ok(prompts(mid).some((p) => p.includes('두 번 기준 3')), '확정 블록에는 새 기준이 그대로');
  // 묻는 동안 c3 을 빼고 그만 → 반영하지 않고 한 줄 남긴다
  assert.equal((await edit(sid, view(sid), view(sid).slice(0, 2))).json.pending, true);
  assert.equal((await ctl(sid, 'stop')).json.ok, true);
  await waitEnd(sid);
  const m = S(sid).mission;
  assert.equal(m.status, 'stopped');
  assert.deepEqual(m.criteria.map((c) => c.id), ['c1', 'c2', 'c3']);
  assert.ok(!m.removed && !m.critEdit && !m.critNotice);
  assert.ok(m.log.some((x) => x.text === '다음 차례가 오기 전에 목표가 끝나서 바꾼 기준은 반영하지 못했어(뺌 c3).'), JSON.stringify(m.log.slice(-4).map((x) => x.text)));
});

// 같은 데이터 폴더로 앱을 따로 띄운다(끊김 흉내. goal-report 시험과 같은 방식)
async function openApp(home) {
  const a = createApp({ home, port: 0, detect: false });
  a.store.settings.lang = 'ko';
  a.store.settings.mockSpeed = 0.05;
  const port = await a.listen(await freePort());
  const api = async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { 'Content-Type': 'application/json', 'X-Office-Token': a.token }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 비JSON */ }
    return { status: r.status, json };
  };
  const g = (id) => a.store.getSession(id);
  return { app: a, api, S: g, idle: (id) => !a.orch.ctx.has(id), ctl: (sid, action) => api('POST', `/api/sessions/${sid}/control`, { action }), edit: (sid, base, criteria) => api('POST', `/api/sessions/${sid}/mission/criteria`, { missionId: g(sid).mission.id, base, criteria }) };
}
// same(디스크의 목표): 디스크에 그 상태가 닿을 때까지 기다린 뒤 끊고 같은 폴더로 다시 띄운다
async function crash(h, sid, home, same) {
  const file = path.join(h.app.store.dirs.sessions, `${sid}.json`);
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  await t.waitFor(() => { const m = read()?.mission; return !!m && same(m); }, 10000, '디스크에 끊긴 자리');
  h.app.store.closed = true;
  h.app.store.close = () => {};
  await h.app.close();
  const h2 = await openApp(home);
  await t.waitFor(() => h2.S(sid)?.mission?.status === 'cut', 10000, '끊긴 목표');
  return h2;
}
async function goalOn(h, teamId, signal) {
  const s = (await h.api('POST', '/api/sessions', { teamId })).json;
  await h.api('PATCH', `/api/sessions/${s.id}`, { goalMode: true });
  await h.api('POST', `/api/sessions/${s.id}/messages`, { text: '정리해 줘' });
  await t.waitFor(() => h.S(s.id).mission?.status === 'draft' && h.idle(s.id), 20000, '목표 카드');
  const c = h.S(s.id).messages.findLast((m) => m.role === 'proposal' && m.kind === 'goal');
  const review = { reviewerId: c.review.reviewerId, droppable: c.review.droppable, drop: c.review.droppable.map((d) => d.index) };
  const r = await h.api('POST', `/api/sessions/${s.id}/mission/confirm`, { missionId: h.S(s.id).mission.id, expected: shown(c), review, edited: { ...shown(c), goal: `${signal} 목표` } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return s.id;
}

test('6. 앱을 다시 켜도: 아직 전하지 않은 알림은 목표에 남아 이어서 할 때 넣고, 끊긴 되돌림 중에 바꾼 기준은 걸린 기준 목록을 만들기 전에 반영한다', async () => {
  await app();
  const home = path.join(t.root, 'home-crit');
  let h = await openApp(home);
  const hs = [h];
  try {
    const ag = async (name, role) => (await h.api('POST', '/api/agents', { name, role, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual' })).json;
    const a = await ag('이어정리', '정리');
    const b = await ag('이어분석', '분석');
    const tm = (await h.api('POST', '/api/teams', { name: '이어팀', stages: [{ label: '정리', agentIds: [a.id] }, { label: '분석', agentIds: [b.id] }] })).json;
    const ask = (hh, sid, round) => t.waitFor(() => hh.S(sid).runs.at(-1)?.hold?.reason === 'mission' && hh.S(sid).mission.round === round, 30000, `${round}회차 뒤 묻기`);
    const paused = (hh, sid) => t.waitFor(() => hh.S(sid).runs.at(-1)?.hold?.reason === 'pause', 30000, '일시정지 대기');
    const told = (f) => prompts(f).filter((p) => p.includes('[합격 기준이 바뀜 — 사용자가 바꿈]'));
    // A. 묻는 동안 바꾸고 일시정지 + 한 번 더 → 반영(알림은 목표에 적힘) 뒤 되돌림 단계 앞에서 멈춤 → 끊김 → 이어서: 알림이 그 단계에 들어간다
    const sa = await goalOn(h, tm.id, 'REVIEWFAIL2');
    await ask(h, sa, 2);
    const base = critView(h.S(sa).mission);
    assert.equal((await h.edit(sa, base, [...base, { text: '이어서 더한 기준' }])).json.pending, true);
    assert.equal((await h.ctl(sa, 'pause')).json.ok, true);
    assert.equal((await h.ctl(sa, 'more')).json.ok, true);
    await paused(h, sa);
    assert.ok(h.S(sa).mission.critNotice?.d?.added?.length === 1, '알림은 목표에 적혀 있다');
    h = await crash(h, sa, home, (m) => !!m.critNotice && m.at?.back === true);
    hs.push(h);
    assert.deepEqual(h.S(sa).mission.critNotice.d.added.map((c) => c.id), ['c3'], '다시 켠 뒤에도 남아 있다');
    let from = mark();
    assert.equal((await h.api('POST', `/api/sessions/${sa}/mission/resume`, { missionId: h.S(sa).mission.id })).status, 200);
    await ask(h, sa, 3);
    const ta = told(from);
    assert.equal(ta.length, 1);
    assert.ok(ta[0].includes('- 더함 c3: 이어서 더한 기준'));
    assert.ok(!('critNotice' in h.S(sa).mission));
    assert.equal((await h.ctl(sa, 'stop')).json.ok, true);
    await t.waitFor(() => h.idle(sa) && h.S(sa).mission.status === 'stopped', 30000, 'A 멈춤');
    // B. 일시정지 + 한 번 더 → 되돌림 단계 앞에서 멈춤 → 끊김 → 끊긴 목표에서 걸린 c1 을 빼고 c3 을 더함 → 이어서: 걸린 기준 목록에 c1 이 없다
    const sb = await goalOn(h, tm.id, 'REVIEWFAIL2');
    await ask(h, sb, 2);
    assert.equal((await h.ctl(sb, 'pause')).json.ok, true);
    assert.equal((await h.ctl(sb, 'more')).json.ok, true);
    await paused(h, sb);
    h = await crash(h, sb, home, (m) => m.at?.back === true);
    hs.push(h);
    const bb = critView(h.S(sb).mission);
    const r = await h.edit(sb, bb, [bb[1], { text: '끊긴 뒤 더한 기준' }]);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual([r.json.pending, r.json.extra], [true, 2], '끊긴 목표는 마지막 일 실행의 단계표로 셈(되돌릴 단계 1명 + 판정 1번)');
    assert.ok(h.S(sb).mission.log.at(-1).text.includes('이어서 하면 첫 차례부터'));
    from = mark();
    assert.equal((await h.api('POST', `/api/sessions/${sb}/mission/resume`, { missionId: h.S(sb).mission.id })).status, 200);
    await t.waitFor(() => h.idle(sb) && !['active', 'waiting'].includes(h.S(sb).mission.status), 60000, 'B 끝');
    const mb = h.S(sb).mission;
    assert.equal(mb.status, 'done', JSON.stringify(mb.log.slice(-5).map((x) => x.text)));
    assert.deepEqual(mb.criteria.map((c) => [c.id, c.status]), [['c2', 'pass'], ['c3', 'pass']]);
    const tb = told(from);
    assert.equal(tb.length, 1);
    assert.ok(tb[0].includes('- 뺌 c1: 가짜 기준 1') && tb[0].includes('- 더함 c3: 끊긴 뒤 더한 기준'));
    // 걸린 기준 목록(되돌림 자료)은 반영 뒤에 만든다: 걸린 c1 을 뺐으니 그 블록이 없다(지난 대화의 판정 답은 대화 표식 안에 그대로 있다)
    assert.ok(!tb[0].includes('[지난 검수에서 걸린 것 — 참고 자료]'), tb[0]);
    assert.ok(/^c2\. 가짜 기준 2\nc3\. 끊긴 뒤 더한 기준$/m.test(tb[0]), '확정 블록은 순서 번호 대신 기준 id');
    // 같은 흐름에서 바꾸지 않았다면 되돌림 자료가 있다(위 확인이 빈 확인이 아니라는 대조): A 의 첫 되돌림 프롬프트
    assert.ok(ta[0].includes('[지난 검수에서 걸린 것 — 참고 자료]'));
  } finally {
    for (const x of hs) { try { await x.app.close(); } catch { /* 이미 닫힘·윈도우 파일 잠금 무시 */ } }
  }
});
