// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 진행자 답의 대화 이어 쓰기(결정 0031 개정 2026-12-11): 한 목표 안에서 카드 질문에 답하는 진행자 차례는 앞 답과 같은 CLI 대화를 이어 간다.
// 모델·노력·권한·지시·확정 목표 가운데 하나라도 다르거나, 앞 답이 깨끗하게 끝나지 않았으면 새 대화. 진행자의 세션 대화와 섞이지 않는다. 가짜 CLI, 실제 AI 사용량 0
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDERS } from '../server/providers/index.js';
import { bindLang } from '../server/i18n.js';
import { startTestApp } from './helpers.js';

bindLang(() => 'ko');
let t = null;
const keepRun = {};
const sent = [];
let hook = null; // (이 호출의 기록, 진행자 답 순번) => emit 을 바꿔 끼울 함수 | undefined
const LEAD = /^\[진행자에게 온 질문 — 카드 (k\d+)\]$/m;
const REPLY = /^\[진행자의 답 — 카드 k\d+/m;
const app = async () => {
  if (t) return t;
  t = await startTestApp();
  for (const provider of ['claude', 'codex']) {
    const p = PROVIDERS[provider];
    keepRun[provider] = p.run;
    p.run = (opts, emit) => {
      const prompt = String(opts.prompt || '');
      const rec = { provider, id: opts.agent?.id, model: opts.agent?.model, resumeId: opts.resumeId || null, prompt, lead: LEAD.test(prompt), reply: REPLY.test(prompt) };
      sent.push(rec);
      const n = sent.filter((x) => x.lead).length;
      const wrap = hook?.(rec, n);
      if (wrap?.done) return wrap; // CLI 를 안 띄우고 이 결과로 끝낸다
      return keepRun[provider].call(p, opts, wrap ? wrap(emit) : emit);
    };
  }
  return t;
};
after(async () => {
  for (const id of Object.keys(keepRun)) PROVIDERS[id].run = keepRun[id];
  if (t) { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } }
});

const S = (id) => t.app.store.getSession(id);
const idle = (sid) => !t.app.orch.ctx.has(sid);
const mk = async (name, role) => (await t.api('POST', '/api/agents', { name, role, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'edit', routing: 'manual', skills: [] })).json;
let seq = 0;
// 진행자 L(k1), 작업 P(k2, 바로 묻는다)·Q(k3, 늦게 묻는다), 검수 R. 목표를 끝까지 돌리고 질문 창은 첫 보기로 답한다
async function goal(signal, { morePass = false, onRun = null, auto = null } = {}) {
  await app();
  const tag = `대화${++seq}`;
  const l = await mk(`${tag}진행`, '분석'), p = await mk(`${tag}피`, '정리'), q = await mk(`${tag}큐`, '정리'), r = await mk(`${tag}검수`, '검수');
  const tm = (await t.api('POST', '/api/teams', { name: `${tag}팀`, stages: [{ label: '분석', agentIds: [l.id] }, { label: '작업', agentIds: [p.id, q.id] }, { label: '검수', agentIds: [r.id] }] })).json;
  const s = (await t.api('POST', '/api/sessions', { teamId: tm.id })).json;
  await t.api('PATCH', `/api/sessions/${s.id}`, { goalMode: true });
  await t.api('POST', `/api/sessions/${s.id}/messages`, { text: '정리해 줘' });
  await t.waitFor(() => S(s.id).mission?.status === 'draft' && idle(s.id), 20000, '목표 카드');
  const c = S(s.id).messages.findLast((m) => m.role === 'proposal' && m.kind === 'goal');
  const shown = { goal: c.goal, criteria: c.criteria, outOfScope: c.outOfScope, userDecides: c.userDecides };
  sent.length = 0;
  hook = onRun ? (rec, n) => onRun({ rec, n, sid: s.id, l }) : null;
  try {
    const text = `PLAN3 LEADQ${morePass ? 'MORE' : ''}:${p.name} LEADQ:${q.name} SLOWBY:${q.name} ${signal} 목표`;
    const ok = await t.api('POST', `/api/sessions/${s.id}/mission/confirm`, { missionId: S(s.id).mission.id, expected: shown, edited: { ...shown, goal: text },
      review: { reviewerId: c.review.reviewerId, droppable: c.review.droppable, drop: c.review.droppable.map((d) => d.index) }, prep: { research: false, meeting: false }, work: 'cards', ...(auto ? { auto } : {}) });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    for (;;) {
      const got = await t.waitFor(() => {
        for (const m of S(s.id).messages) for (const a of m.asks || []) if (a.status === 'open') return a;
        if (idle(s.id) && !['active', 'waiting'].includes(S(s.id).mission.status) && (!auto || S(s.id).autoChain?.status === 'ended')) return 'end';
        return S(s.id).runs.at(-1)?.hold?.reason === 'cap' ? 'cap' : null;
      }, 60000, '질문·끝');
      if (got === 'end') break;
      if (got === 'cap') { await t.api('POST', `/api/sessions/${s.id}/control`, { action: 'more' }); await t.waitFor(() => S(s.id).runs.at(-1)?.hold?.reason !== 'cap', 10000, '상한 넘김'); continue; }
      await t.api('POST', `/api/sessions/${s.id}/control`, { action: 'answer', askId: got.id, answers: [{ picked: [0] }] });
    }
  } finally { hook = null; }
  const m = S(s.id).mission;
  assert.equal(m.status, 'done', JSON.stringify(m.log.slice(-4).map((x) => x.text)));
  return { sid: s.id, m, l, leads: sent.filter((x) => x.lead), msgs: S(s.id).messages.filter((x) => x.prep?.kind === 'lead') };
}
const usageEvent = (total) => (emit) => (ev) => emit(ev?.type === 'usage' ? { ...ev, input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: 0, tree: { modelUsage: { x: { inputTokens: total, outputTokens: 5, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0 } }, totalCost: 0 } } : ev);

test('1. 같은 조건이면 둘째 답은 첫 답의 대화를 이어 간다. 사용량은 이번 몫만, 진행자의 세션 대화는 그대로, 목표가 끝나면 기록을 지운다', async () => {
  await app();
  t.app.providers.detected = { ...(t.app.providers.detected || {}), claude: { installed: true, loggedIn: true, version: '2.1.300' } };
  let saved = null; // 첫 답이 끝났을 때
  const g = await goal('', { onRun: ({ rec, n, sid, l }) => {
    if (rec.reply && !saved) saved = { chat: structuredClone(S(sid).mission.leadChat), own: structuredClone([S(sid).providerSessions[l.id], S(sid).usageBase?.[l.id], S(sid).convSent?.[l.id], S(sid).noteHashes?.[l.id]]) };
    return rec.lead ? usageEvent(n === 1 ? 1000 : 1600) : undefined;
  } });
  assert.equal(g.leads.length, 2);
  assert.deepEqual(g.leads.map((x) => x.id), [g.l.id, g.l.id]);
  assert.equal(g.leads[0].resumeId, null, '첫 답은 새 대화');
  assert.ok(saved.chat.id && g.leads[1].resumeId === saved.chat.id, '둘째 답은 첫 답의 대화');
  assert.ok(saved.own[0] && saved.own[0] !== saved.chat.id, '진행자의 세션 대화(자기 카드)와 다른 대화');
  const s = S(g.sid);
  assert.deepEqual([s.providerSessions[g.l.id], s.usageBase?.[g.l.id], s.convSent?.[g.l.id], s.noteHashes?.[g.l.id]], saved.own, '세션 대화의 기록은 그대로');
  assert.deepEqual(g.msgs.map((x) => [x.once, x.usage.input]), [[true, 1000], [true, 600]], '누적이 아니라 이번 몫');
  assert.equal(g.m.leadChat, undefined, '끝난 목표에는 남기지 않는다');
  assert.ok(g.leads[1].prompt.includes('[확정된 목표와 합격 기준') && /--- 질문 [0-9a-f]{8} 시작 ---/.test(g.leads[1].prompt), '이어 가는 대화에도 목표와 표식 안 질문');
  // 진행자의 다음 세션 차례는 세션 대화를 이어 간다
  sent.length = 0;
  await t.api('PATCH', `/api/sessions/${g.sid}`, { goalMode: false });
  await t.api('POST', `/api/sessions/${g.sid}/messages`, { text: `@${g.l.name} 이어서 해 줘` });
  await t.waitFor(() => sent.length && idle(g.sid), 20000, '다음 말');
  assert.deepEqual([sent[0].id, sent[0].resumeId], [g.l.id, saved.own[0]]);
});

// 참고 항목(에이전트가 적고 사용자가 확인)은 시스템 지시가 아니라 첫 프롬프트에 들어가서, 노트 해시로만 바뀐 줄 안다
function changeNote(sid, id) {
  t.app.notes.addItem(id, { text: 'LC-REF 문서부터 본다', source: { type: 'agent' } });
  t.app.notes.editItem(id, t.app.notes.get(id).items.find((x) => x.text.startsWith('LC-REF')).id, { status: 'confirmed' });
}
function changeGoal(sid) { const c = t.app.orch.ctx.get(sid); c.goalCard = { ...c.goalCard, goal: `${c.goalCard.goal} 바뀐 목표` }; }

test('2. 사이에 모델·노력·저장된 권한과 지시·역할 노트·확정 목표가 바뀌면 새 대화', async () => {
  await app();
  for (const change of [{ model: 'claude-opus-5-5' }, { effort: 'high' }, { permission: 'default', systemPrompt: '바뀐 지시' }, changeNote, changeGoal]) {
    let done = false;
    const g = await goal('', { onRun: ({ rec, sid, l }) => { if (rec.reply && !done) { done = true; if (typeof change === 'function') change(sid, l.id); else Object.assign(t.app.store.get('agents', l.id), change); } } });
    assert.ok(done);
    assert.deepEqual(g.leads.map((x) => x.resumeId), [null, null], String(change.name || JSON.stringify(change)));
  }
});

test('3. 이어 갈 수 없는 대화면 새 대화로 한 번 더, 세션 대화 번호는 그대로', async () => {
  let own = null;
  const g = await goal('', { onRun: ({ rec, sid, l }) => { if (rec.reply && own === null) { own = S(sid).providerSessions[l.id]; S(sid).mission.leadChat.id = 'dead-1'; } } });
  assert.deepEqual(g.leads.map((x) => x.resumeId), [null, 'dead-1', null]);
  assert.equal(S(g.sid).providerSessions[g.l.id], own);
  assert.ok(g.msgs.every((x) => x.status === 'done' && x.text.includes('LEADANSWER')));
});

test('4. 앞 답이 오류로 끝났으면 그 대화를 잇지 않는다', async () => {
  // P 가 두 번 묻는다(이어 쓰기에서 또): 답 1 → 답 2(오류) → Q 의 질문에 답 3
  let boom = false;
  const g = await goal('', { morePass: true, onRun: ({ rec, n }) => { if (rec.lead && n === 2 && !boom) { boom = true; throw new Error('가짜 실행 실패'); } } });
  assert.deepEqual(g.leads.map((x) => !!x.resumeId), [false, true, false], JSON.stringify(g.leads.map((x) => x.resumeId)));
});

test('5. 앞 차례에 진행자가 사용자에게 물어 받은 답은 이어 가는 차례에 알려 준다(그 대화는 모른다)', async () => {
  const g = await goal('LEADASK');
  assert.ok(g.leads[1].resumeId);
  assert.ok(!g.leads[0].prompt.includes('LEADASK 어느 쪽으로 할까?'));
  assert.ok(g.leads[1].prompt.includes('LEADASK 어느 쪽으로 할까?') && g.leads[1].prompt.includes('가 (추천)'), g.leads[1].prompt.slice(0, 1500));
});

test('6. 다른 AI 가 이어받아 끝낸 답의 대화는 남기지 않는다', async () => {
  await app();
  const st = t.app.store.settings;
  const reg = t.app.providers;
  const keep = { det: reg.detected, models: reg.modelCache, failover: st.failover, wait: st.waitForResetMin };
  reg.detected = { claude: { installed: true, loggedIn: true }, codex: { installed: true, loggedIn: true } };
  reg.modelCache = { codex: { at: Date.now(), version: '', list: [{ id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', tier: 'balanced', efforts: ['low', 'medium', 'high'] }] } };
  Object.assign(st, { failover: true, waitForResetMin: 0 });
  const rest = () => { t.app.orch.cooldown.map.clear(); t.app.store.usage.limits = {}; };
  let after = null; // 첫 진행자 답이 끝난 뒤의 기록
  let cut = false;
  try {
    const g = await goal('', { onRun: ({ rec, sid }) => {
      if (rec.reply && !after) after = structuredClone(S(sid).mission.leadChat);
      if (rec.provider === 'codex') rest(); // 이어받은 뒤의 차례는 다시 Claude 로
      if (!rec.lead || rec.provider !== 'claude' || cut) return undefined;
      cut = true;
      return { done: Promise.resolve({ error: 'Claude AI usage limit reached', text: '' }), stop() {}, steer: () => false };
    } });
    assert.deepEqual(g.leads.slice(0, 2).map((x) => x.provider), ['claude', 'codex'], '첫 답은 Codex 가 이어받았다');
    assert.equal(g.msgs[0].provider, 'codex');
    assert.ok(after && !after.id && !after.key, JSON.stringify(after));
  } finally {
    Object.assign(reg, { detected: keep.det, modelCache: keep.models });
    Object.assign(st, { failover: keep.failover, waitForResetMin: keep.wait });
    rest();
  }
});

test('7. 끊긴 목표를 버리면 진행자 답의 대화 기록도 지운다', async () => {
  const g = await goal('');
  const m = S(g.sid).mission;
  Object.assign(m, { status: 'cut', leadChat: { id: 'c-1', key: 'k', bases: {} } });
  const r = await t.api('POST', `/api/sessions/${g.sid}/mission/discard`, { missionId: m.id });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([m.status, 'leadChat' in m], ['cancelled', false]);
});

test('8. 스스로 이어 간 다음 목표(결정 0045)는 앞 목표의 진행자 대화를 잇지 않고 새로 시작한다', async () => {
  const g = await goal('', { auto: { on: true, goals: 1, calls: 100 } });
  const s = S(g.sid);
  assert.deepEqual([s.autoChain.n, g.m.chain?.n], [1, 1], '다음 목표 하나를 이어 갔다');
  const ids = [...new Set(g.msgs.map((x) => x.missionId))];
  assert.equal(ids.length, 2, '두 목표에서 진행자가 답했다');
  assert.deepEqual(g.leads.map((x) => !!x.resumeId), [false, true, false, true], JSON.stringify(g.leads.map((x) => x.resumeId)));
  assert.notEqual(g.leads[3].resumeId, g.leads[1].resumeId, '둘째 목표는 자기 대화를 잇는다');
  assert.equal(g.m.leadChat, undefined);
});
