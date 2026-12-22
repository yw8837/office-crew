// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 준비된 카드 미리 시작(결정 0037): 물결(단계표)은 그대로 두고, 지금 물결이 도는 동안 기다린 카드가 깨끗하게 끝났고 담당이 비어 있고 파일이 겹치지 않는
// 뒤 물결 카드를 코드가 조용히 먼저 시작한다. 결과 판정·질문은 그 카드의 물결 차례에. 가짜 CLI 만 쓴다(실제 AI 사용량 0)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../server/index.js';
import { bindLang } from '../server/i18n.js';
import { cardClean, aheadCards, outsideCard, AHEAD_MAX, waveStages, planWaves } from '../server/mission.js';
import { stageModel } from '../public/js/stage-model.js';
import { startTestApp, freePort, promptBody } from './helpers.js';

bindLang(() => 'ko'); // 순수 함수의 문구(한국어 원문)를 검사한다
let t = null;
const app = async () => (t ||= await startTestApp());
const opened = [];
after(async () => {
  for (const a of opened) { try { await a.close(); } catch { /* 이미 닫힘·윈도우 파일 잠금 무시 */ } }
  if (t) { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } }
});

const S = (id) => t.app.store.getSession(id);
const idle = (sid) => !t.app.orch.ctx.has(sid);
const ctl = (sid, action, extra = {}) => t.api('POST', `/api/sessions/${sid}/control`, { action, ...extra });
const mk = async (name, role) => (await t.api('POST', '/api/agents', { name, role, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual' })).json;
const shown = (c) => ({ goal: c.goal, criteria: c.criteria, outOfScope: c.outOfScope, userDecides: c.userDecides, ...(c.checks ? { checks: c.checks } : {}), ...(c.keep ? { keep: c.keep } : {}) });
const done = (sid, get = S, isIdle = idle) => t.waitFor(() => isIdle(sid) && !['active', 'waiting'].includes(get(sid).mission.status), 60000, '목표 끝').catch((e) => {
  const s = get(sid);
  const run = s.runs.at(-1);
  throw new Error(`${e.message}: ${JSON.stringify({ status: s.mission?.status, hold: run?.hold || null, stages: run?.stages.map((x) => `${x.mission || x.label}:${x.status}`), log: (s.mission?.log || []).slice(-5).map((x) => x.text) })}`);
});
// 가짜 CLI 기록(끝까지 쓴 줄만). 본문만 본다(새 대화 첫 프롬프트 맨 앞의 호출마다 달라지는 지시는 promptBody 로 뗀다)
const fakeLog = () => {
  let text = '';
  try { text = fs.readFileSync(process.env.FAKE_LOG, 'utf8'); } catch { return []; }
  return text.slice(0, text.lastIndexOf('\n') + 1).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
};
const mark = () => fakeLog().length;
// CLI 호출마다 인자와 받은 프롬프트 본문(프로세스 번호로 묶는다)
const calls = (from) => {
  const out = [];
  const by = new Map();
  for (const l of fakeLog().slice(from)) {
    if (l.cli !== 'claude' || l.pid === undefined) continue;
    if (l.args) { const c = { args: l.args, texts: [] }; out.push(c); by.set(l.pid, c); } else if (l.text !== undefined) by.get(l.pid)?.texts.push(promptBody(l.text));
  }
  return out;
};
const prompts = (from) => fakeLog().slice(from).filter((l) => l.cli === 'claude' && l.text !== undefined).map((l) => promptBody(l.text));
const cardPrompts = (from, id) => prompts(from).filter((p) => new RegExp(`^\\[일 카드 ${id}\\]$`, 'm').test(p) && !p.includes('[끝의 세 칸 다시 쓰기]'));
// 무작위 표식 밖에 그 줄이 나온 수(word: 표식 이름)
const outside = (p, line, word) => {
  let n = 0;
  for (let at = p.indexOf(line); at >= 0; at = p.indexOf(line, at + 1)) {
    const open = [...p.slice(0, at).matchAll(new RegExp(`--- ${word} ([0-9a-f]{8}) 시작 ---`, 'g'))].at(-1);
    const close = p.slice(at).match(new RegExp(`--- ${word} ([0-9a-f]{8}) 끝 ---`));
    if (!(open && close && open[1] === close[1] && !p.slice(open.index, at).includes(`--- ${word} ${open[1]} 끝 ---`))) n++;
  }
  return n;
};
// 요청 → 목표 카드 → 확인(일 카드로, 일하기 전 조사·회의는 끈다). signal: 목표 문장에 넣을 신호어(가짜 CLI 가 읽는다)
async function goal(teamId, signal, { h = null } = {}) {
  const api = h ? h.api : t.api;
  const get = h ? h.S : S;
  const s = (await api('POST', '/api/sessions', { teamId })).json;
  assert.equal((await api('PATCH', `/api/sessions/${s.id}`, { goalMode: true })).status, 200);
  await api('POST', `/api/sessions/${s.id}/messages`, { text: '정리해 줘' });
  await t.waitFor(() => get(s.id).mission?.status === 'draft' && (h ? h.idle(s.id) : idle(s.id)), 20000, '목표 카드');
  const c = get(s.id).messages.findLast((m) => m.role === 'proposal' && m.kind === 'goal');
  const review = { reviewerId: c.review.reviewerId, droppable: c.review.droppable, drop: c.review.droppable.map((d) => d.index) };
  const body = { missionId: get(s.id).mission.id, expected: shown(c), review, prep: { research: false, meeting: false }, work: 'cards', edited: { ...shown(c), goal: `${signal} 목표` } };
  const r = await api('POST', `/api/sessions/${s.id}/mission/confirm`, body);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return s.id;
}
// 조사(R, 진행자) → 빌드 둘(B1·B2) → 검수(V). 카드 명단은 R·B1·B2(검수 역할은 빠진다). PLANCHAIN 이면 k1=R, k2=B1, k3=B2(PLANCHAINSAME 이면 B1)
async function team4(tag) {
  const r = await mk(`${tag}조사`, '조사');
  const b1 = await mk(`${tag}빌드1`, '빌드');
  const b2 = await mk(`${tag}빌드2`, '빌드');
  const v = await mk(`${tag}검수`, '검수');
  const tm = (await t.api('POST', '/api/teams', { name: `${tag}팀`, stages: [{ label: '조사', agentIds: [r.id] }, { label: '빌드', agentIds: [b1.id, b2.id] }, { label: '검수', agentIds: [v.id] }] })).json;
  return { r, b1, b2, v, tm };
}
// 같은 데이터 폴더로 앱을 새로 만든다(끊김 흉내. mission-cards 와 같은 방식)
async function reopen() {
  const a = createApp({ home: path.join(t.root, 'home'), port: 0, detect: false });
  a.store.settings.lang = 'ko';
  a.store.settings.mockSpeed = 0.05;
  const port = await a.listen(await freePort());
  opened.push(a);
  const api = async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { 'Content-Type': 'application/json', 'X-Office-Token': a.token }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 비JSON */ }
    return { status: r.status, json };
  };
  return { app: a, api, S: (id) => a.store.getSession(id), idle: (id) => !a.orch.ctx.has(id), resume: (sid, missionId) => api('POST', `/api/sessions/${sid}/mission/resume`, { missionId }) };
}
// same(디스크의 세션, 메모리의 세션): 디스크에 그 상태가 닿을 때까지 기다린 뒤 끊는다
async function crash(h, sid, same) {
  const file = path.join(h.app.store.dirs.sessions, `${sid}.json`);
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  await t.waitFor(() => { const disk = read(file); return !!disk?.mission && same(disk, h.S(sid)); }, 5000, '디스크에 끊긴 자리');
  h.app.store.closed = true;
  const snap = read(file);
  h.app.store.close = () => {};
  await h.app.close();
  return { h2: await reopen(), snap };
}
const AHEAD_LOG = /^k3\(.+\): 기다린 카드가 다 끝나서 "일 2\/2" 차례 전에 미리 시작했어\.$/;
// 가짜 CLI 의 GATE:<카드>:<이름표>: 그 카드의 첫 답은 FAKE_LOG 옆 ".gate-<이름표>" 파일이 생길 때까지 끝나지 않는다. 시험이 원하는 때에 open 으로 푼다
// (고정 시간에 기대지 않고 "k2 가 도는 동안 k1 끝·k3 시작" 같은 순서를 정한다). 이름표는 목표마다 새로
let gates = 0;
const gate = () => `g${++gates}`;
const open = (tag) => fs.writeFileSync(`${process.env.FAKE_LOG}.gate-${tag}`, '');
// 그 카드의 결과가 ctx.cardDone 에 들어갔다: 같은 동기 구간에서 미리 시작 판단(#aheadPump → #aheadOpen·#aheadPick)도 이미 한 번 돌았다
const cardIn = (sid, id, h = null) => t.waitFor(() => (h ? h.app : t.app).orch.ctx.get(sid)?.cardDone?.has(id), 20000, `${id} 결과`);
const streaming = (s, ids) => ids.every((id) => s.messages.find((x) => x.card?.id === id)?.status === 'streaming');

const TAIL = '\n\n바꾼 파일: src/a.js\n다음 카드가 알아야 할 것: 메모\n남은 것: 없음';

test('1. 순수 함수: cardClean(오류·멈춤·건너뜀·상한·빈 글·막힘·꼬리)', () => {
  assert.equal(cardClean({ text: `일 했어.${TAIL}` }), true);
  assert.equal(cardClean({ text: '일 했어.' }), false, '끝의 세 칸이 없으면 깨끗하지 않다');
  assert.equal(cardClean({ text: '일 했어.\n\n바꾼 파일: a\n다음 카드가 알아야 할 것: b' }), false, '세 칸 목표에서 "남은 것"이 없으면 아니다');
  assert.equal(cardClean({ text: '일 했어.\n\n바꾼 파일: a\n다음 카드가 알아야 할 것: b' }, false), true, '옛 목표(두 칸)는 두 칸이면 된다');
  assert.equal(cardClean({ text: `일 했어.${TAIL}`, error: '오류' }), false);
  assert.equal(cardClean({ text: `일 했어.${TAIL}`, stopped: true }), false);
  assert.equal(cardClean({ text: `일 했어.${TAIL}`, skipped: true }), false);
  assert.equal(cardClean({ text: `일 했어.${TAIL}`, limited: true }), false);
  assert.equal(cardClean({ text: `일 했어.${TAIL}\n\n\`\`\`oc-blocked\n{"reason":"못 해"}\n\`\`\`` }), false, '막힘 블록으로 끝나면 아니다');
  assert.equal(cardClean({ text: '   ' }), false);
  assert.equal(cardClean(null), false);
  assert.deepEqual([outsideCard({ outside: true }), outsideCard({ ownerId: 'room:abc' }), outsideCard({ ownerId: 'a1' })], [true, true, false]);
  assert.equal(AHEAD_MAX, 4);
});

test('2. 순수 함수: aheadCards(기다림·담당·파일·혼자 도는 카드·넘김·진행자·상한·호출·시간당 수)', () => {
  // 사슬: k1(a, 조사) · k2(b, 만들기 src/k2.js) · k3(c, 만들기 src/k3.js, k1 을 기다림) → [k1, k2] → [k3]
  const C = (id, ownerId, extra = {}) => ({ id, ownerId, kind: 'research', needs: [], files: [], status: 'waiting', starts: 0, cap: 3, ...extra });
  const chain = () => [C('k1', 'a', { status: 'running', starts: 1 }), C('k2', 'b', { kind: 'build', files: ['src/k2.js'], status: 'running', starts: 1 }), C('k3', 'c', { kind: 'build', needs: ['k1'], files: ['src/k3.js'] })];
  const st = (cards) => waveStages(cards);
  let cards = chain();
  assert.deepEqual(planWaves(cards), [['k1', 'k2'], ['k3']]);
  const base = (cs, o = {}) => aheadCards(cs, st(cs), { cur: 0, running: ['k1', 'k2'], clean: [], lead: 'lead', busy: ['a', 'b'], ...o });
  assert.deepEqual(base(cards), [], 'k1 이 아직 안 끝났으면 시작하지 않는다');
  assert.deepEqual(base(cards, { running: ['k2'], clean: ['k1'], busy: ['b'] }), ['k3'], 'k1 이 깨끗하게 끝나면 k3 를 미리 시작한다');
  cards = chain(); cards[0].status = 'done';
  assert.deepEqual(base(cards, { running: ['k2'], busy: ['b'] }), ['k3'], '판정까지 끝난(done) 카드도 깨끗한 것으로 본다');
  // 담당이 바쁘다 · 담당의 앞 물결 카드가 안 끝났다(같은 담당) · 진행자 카드 · 밖에서 맡은 카드 · 구독 한도 상한
  assert.deepEqual(base(chain(), { running: ['k2'], clean: ['k1'], busy: ['b', 'c'] }), [], '담당이 다른 차례를 도는 중');
  cards = chain(); cards[2].ownerId = 'b';
  assert.deepEqual(aheadCards(cards, [{ mission: 'cards', cardIds: ['k1', 'k2'] }, { mission: 'cards', cardIds: ['k3'] }], { cur: 0, running: ['k2'], clean: ['k1'], busy: [] }), [], '같은 담당의 앞 물결 카드(k2)가 아직 안 끝났다');
  cards = chain(); cards[2].ownerId = 'lead';
  assert.deepEqual(base(cards, { running: ['k2'], clean: ['k1'], busy: ['b'] }), [], '진행자가 맡은 카드는 미리 시작하지 않는다');
  cards = chain(); cards[2].outside = true;
  assert.deepEqual(base(cards, { running: ['k2'], clean: ['k1'], busy: ['b'] }), [], '밖에서 맡은 카드');
  cards = chain(); cards[2].ownerId = 'room:x';
  assert.deepEqual(base(cards, { running: ['k2'], clean: ['k1'], busy: ['b'] }), [], '다른 방 사람이 맡은 카드');
  assert.deepEqual(base(chain(), { running: ['k2'], clean: ['k1'], busy: ['b'], over: ['c'] }), [], '담당의 AI 가 구독 한도 상한');
  // 카드 상태: 되풀이 상한으로 안 돌리기로 함 · 시작 상한 · 넘긴 카드 · 이미 도는 중
  cards = chain(); cards[2].limited = true;
  assert.deepEqual(base(cards, { running: ['k2'], clean: ['k1'], busy: ['b'] }), []);
  cards = chain(); cards[2].starts = 3;
  assert.deepEqual(base(cards, { running: ['k2'], clean: ['k1'], busy: ['b'] }), [], '시작 상한에 닿은 카드');
  cards = chain(); cards[2].raised = [{ from: 'x', to: 'c', at: 1, why: 'limit' }];
  assert.deepEqual(base(cards, { running: ['k2'], clean: ['k1'], busy: ['b'] }), [], '윗등급에게 넘긴 카드');
  cards = chain(); cards[2].status = 'running';
  assert.deepEqual(base(cards, { running: ['k2', 'k3'], clean: ['k1'], busy: ['b', 'c'] }), [], '이미 도는 카드');
  cards = chain(); cards[2].ahead = { msgId: 'm1', at: 1 };
  assert.deepEqual(base(cards, { running: ['k2'], clean: ['k1'], busy: ['b'] }), [], '끊겼다 이어서 기다림으로 돌아온, 이미 미리 끝낸 카드');
  // 파일: 도는 카드와 겹침 · 앞 물결의 끝나지 않은 카드와 겹침
  cards = chain(); cards[2].files = ['src'];
  assert.deepEqual(base(cards, { running: ['k2'], clean: ['k1'], busy: ['b'] }), [], '도는 k2(src/k2.js)와 겹친다');
  // 혼자 도는 카드: 후보가 혼자 돌면 안 되고, 그 사이에 끝나지 않은 혼자 도는 카드가 있어도 안 된다
  cards = chain(); cards[2].files = [];
  assert.deepEqual(base(cards, { running: ['k2'], clean: ['k1'], busy: ['b'] }), [], '파일을 안 적은 만들기 카드(혼자 돈다)');
  const solo = [C('k1', 'a', { kind: 'build', files: [], status: 'running', starts: 1 }), C('k2', 'c', { files: ['x.md'] })];
  assert.deepEqual(planWaves(solo), [['k1'], ['k2']]);
  assert.deepEqual(aheadCards(solo, st(solo), { cur: 0, running: ['k1'], busy: ['a'] }), [], '혼자 도는 카드가 도는 동안은 아무것도 미리 시작하지 않는다');
  // 지금 물결 뒤 카드만(지금 물결·앞 물결 카드는 대상이 아니다), 넘겨 미룬 단계(raised)도 대상이 아니다
  assert.deepEqual(aheadCards(chain(), st(chain()), { cur: 1, running: [], clean: ['k1', 'k2'] }), [], '지금 물결(k3 의 물결)이면 미리 시작이 아니다');
  cards = chain();
  assert.deepEqual(aheadCards(cards, [{ mission: 'cards', cardIds: ['k1', 'k2'] }, { mission: 'cards', cardIds: ['k3'], raised: true }], { cur: 0, running: ['k2'], clean: ['k1'], busy: ['b'] }), [], '미룬 단계의 카드');
  // 사슬 이어 가기: k3 가 미리 깨끗하게 끝나면 k3 를 기다린 k4 도(다른 담당)
  const four = [...chain(), C('k4', 'd', { kind: 'write', needs: ['k3'], files: ['docs/k4.md'] })];
  four[2].status = 'running';
  assert.deepEqual(planWaves(four), [['k1', 'k2'], ['k3'], ['k4']]);
  assert.deepEqual(aheadCards(four, st(four), { cur: 0, running: ['k2'], clean: ['k1', 'k3'], busy: ['b'] }), ['k4'], '앞 물결 카드가 미리 깨끗하게 끝났으면 그 뒤 카드도');
  assert.deepEqual(aheadCards(four, st(four), { cur: 0, running: ['k2', 'k3'], clean: ['k1'], busy: ['b', 'c'] }), [], 'k3 가 아직 돌면 k4 는 기다린다');
  // 수: 동시 상한(도는 카드 + 고른 카드 < max) · 호출 여유(고른 카드마다 2, 도는 카드마다 1) · 시간당 수
  const many = [C('k1', 'a', { status: 'running', starts: 1 }), ...['b', 'c', 'd', 'e', 'f'].map((o, k) => C(`k${k + 2}`, o, { needs: ['k1'], files: [`f${k}.md`] }))];
  const mst = st(many);
  assert.deepEqual(planWaves(many), [['k1'], ['k2', 'k3', 'k4', 'k5', 'k6']]);
  const pick = (o) => aheadCards(many, mst, { cur: 0, running: ['x1'], clean: ['k1'], ...o });
  assert.deepEqual(pick({}), ['k2', 'k3', 'k4'], '도는 카드 1 + 고른 카드 3 = 4(상한)');
  assert.deepEqual(pick({ max: 2 }), ['k2']);
  // 남은 호출 n: 한 장씩 "앞서 고른 수 + 도는 수(앞서 고른 수 포함) + 1 ≤ n"
  assert.deepEqual(pick({ calls: 1 }), [], '0 + 1 + 1 = 2 > 1');
  assert.deepEqual(pick({ calls: 2 }), ['k2'], '첫 장 0 + 1 + 1 = 2 ≤ 2, 둘째 1 + 2 + 1 = 4 > 2');
  assert.deepEqual(pick({ calls: 3 }), ['k2']);
  assert.deepEqual(pick({ calls: 4 }), ['k2', 'k3'], '둘째 1 + 2 + 1 = 4 ≤ 4, 셋째 2 + 3 + 1 = 6 > 4');
  assert.deepEqual(pick({ rate: 1 }), ['k2'], '이번 한 시간에 더 시작할 수 있는 카드 1장');
  assert.deepEqual(pick({ rate: 0 }), []);
});


test('3. PLANCHAIN + 묶인 k2: k1 이 깨끗하게 끝나면 k2 가 도는 동안 k3 를 미리 시작한다. 물결·이름·호출 수는 그대로, 판정은 k3 물결 차례에', async () => {
  await app();
  const { b2, tm } = await team4('사슬');
  const from = mark();
  const g = gate();
  const sid = await goal(tm.id, `PLANCHAIN GATE:k2:${g}`);
  // k2(풀어 줄 때까지 도는 중)가 도는 동안 k3 의 답이 생긴다. 그때 실행은 아직 첫 물결(일 1/2)이고 끊긴 자리도 첫 물결
  const seen = await t.waitFor(() => {
    const s = S(sid);
    const k3 = s.messages.find((x) => x.card?.id === 'k3');
    return streaming(s, ['k2']) && k3 && structuredClone({ run: s.runs.at(-1), mission: s.mission, k3 });
  }, 20000, 'k2 가 도는 동안 k3 시작');
  const run = seen.run;
  assert.deepEqual(run.stages.map((x) => [x.label, x.cardIds || null]), [['계획', null], ['일 1/2', ['k1', 'k2']], ['일 2/2', ['k3']], ['기준 판정', null]], '물결은 그대로');
  assert.equal(run.stageIndex, 1, '실행은 아직 첫 물결');
  assert.equal(seen.mission.at.stageIndex, 1, '끊긴 자리도 첫 물결');
  const c3 = seen.mission.cards.find((c) => c.id === 'k3');
  assert.equal(c3.status, 'running');
  assert.equal(c3.ahead.msgId, seen.k3.id, '카드에는 ahead 에 그 답 메시지만 적는다');
  assert.deepEqual([seen.k3.stageIndex, seen.k3.stageLabel, seen.k3.agentId], [2, '일 2/2', b2.id], 'k3 의 답은 자기 물결 단계에 붙는다');
  assert.ok(seen.mission.log.some((x) => AHEAD_LOG.test(x.text)), JSON.stringify(seen.mission.log.map((x) => x.text)));
  // 흐름 무대(서버가 만든 실제 실행·목표로): 미리 시작한 카드가 있는 뒤 물결 역은 일하는 중, 담당은 일을 쥔 사람으로, 진행 줄에 "미리 시작 1".
  // 미리 돈 답이 이미 끝났어도 그 카드는 물결 차례에 판정할 때까지 running 이라 같다. 첫 물결 역은 지금 단계 그대로
  const agents = t.app.store.all('agents').map((a) => ({ id: a.id, name: a.name }));
  const sm = stageModel({ run, mission: seen.mission, agents });
  const st2 = sm.stations.find((x) => x.i === 2);
  assert.deepEqual([st2.state, st2.cur, st2.note, st2.cards.map((c) => [c.id, !!c.ahead])], ['run', false, 'ahead', [['k3', true]]]);
  assert.ok(st2.people.find((p) => p.id === b2.id)?.held, 'k3 담당은 일을 쥔 사람');
  assert.ok(sm.progress.includes('미리 시작 1'), sm.progress);
  assert.deepEqual([sm.stations.find((x) => x.i === 1).cur, sm.stations.find((x) => x.i === 1).note], [true, null]);
  assert.equal(sm.stations.find((x) => x.i === 3).state, 'todo', '기준 판정 역은 할 일 그대로');
  open(g);
  await done(sid);
  const m = S(sid).mission;
  assert.equal(m.status, 'done');
  assert.ok(m.cards.every((c) => c.status === 'done' && !c.ahead), JSON.stringify(m.cards.map((c) => [c.id, c.status, c.ahead])));
  assert.deepEqual(S(sid).runs.at(-1).stages.map((x) => x.label), ['계획', '일 1/2', '일 2/2', '기준 판정']);
  // k3 는 한 번만 돈다(물결 차례에 다시 돌지 않는다). k3 프롬프트에는 k1 결과가 "앞 카드" 표식 안에, 기다리지 않은 k2 답은 없다
  const k3p = cardPrompts(from, 'k3');
  assert.equal(k3p.length, 1);
  const k1Text = S(sid).messages.find((x) => x.id === m.cards[0].msgId).text;
  assert.ok(/CARDANSWER-k1 p\d+/.test(k1Text));
  const tag = 'k1 꼬리 메모'; // 뒤 카드는 앞 카드의 끝 칸만 받는다(결정 0023 개정)
  assert.ok(k3p[0].includes(tag) && outside(k3p[0], tag, '앞 카드') === 0, 'k1 결과는 앞 카드 표식 안에');
  assert.ok(!k3p[0].includes('CARDANSWER-k2'));
  assert.equal(m.cards[2].msgId, seen.k3.id, '판정은 미리 시작한 그 답으로');
  assert.equal(m.cards[2].starts, 1, '시작 수는 한 번');
  // 검수 자료: 카드마다 답(이름표는 물결 단계·카드 번호)
  const rp = prompts(from).find((p) => p.includes('[기준 판정 — 1번째 검수]'));
  assert.ok(rp.includes('### 3. 일 2/2 · k3 — '), rp.slice(0, 400));
  // 호출 수는 미리 시작하지 않는 같은 모양(PLANCHAINSAME: k3 를 k2 담당이 맡아 미리 시작 안 됨)과 같다
  const same = await goal(tm.id, 'PLANCHAINSAME');
  await done(same);
  const ms = S(same).mission;
  assert.equal(ms.status, 'done');
  assert.ok(!ms.log.some((x) => x.text.includes('미리 시작')), '같은 담당이면 미리 시작하지 않는다');
  assert.equal(m.calls.used, ms.calls.used, '모든 단계가 끝까지 돌면 호출 수는 그대로');
});

test('4. 미리 시작하지 않는 때: 일시정지 요청 중, 기다린 카드가 오류로 끝남(CARDFAIL)', async () => {
  await app();
  const { tm } = await team4('안함');
  // 일시정지 요청: k1·k2 가 둘 다 도는 동안 일시정지를 누르면 k1 이 끝나도 k3 를 미리 시작하지 않는다
  const from = mark();
  const [g1, g2] = [gate(), gate()];
  const p = await goal(tm.id, `PLANCHAIN GATE:k1:${g1} GATE:k2:${g2}`);
  await t.waitFor(() => streaming(S(p), ['k1', 'k2']), 20000, 'k1·k2 도는 중');
  assert.equal((await ctl(p, 'pause')).json?.ok, true);
  open(g1);
  await cardIn(p, 'k1');
  assert.ok(!S(p).mission.log.some((x) => x.text.includes('미리 시작')), '일시정지 요청 중에는 미리 시작하지 않는다');
  open(g2);
  await t.waitFor(() => S(p).runs.at(-1).hold?.reason === 'pause', 30000, '일시정지 대기');
  assert.equal(cardPrompts(from, 'k3').length, 0);
  await ctl(p, 'resume');
  await done(p);
  assert.equal(S(p).mission.status, 'done');
  assert.equal(cardPrompts(from, 'k3').length, 1, 'k3 는 자기 물결 차례에 한 번');
  // 기다린 카드가 오류로 끝나면(깨끗하지 않음) 미리 시작하지 않는다
  const g3 = gate();
  const f = await goal(tm.id, `PLANCHAIN GATE:k2:${g3} CARDFAIL`);
  await cardIn(f, 'k1');
  assert.ok(!S(f).mission.log.some((x) => x.text.includes('미리 시작')));
  assert.equal(S(f).mission.cards[2].status, 'waiting');
  open(g3);
  await t.waitFor(() => S(f).runs.at(-1).hold?.reason === 'error', 30000, '오류 대기');
  assert.ok(!S(f).mission.log.some((x) => x.text.includes('미리 시작')));
  await ctl(f, 'stop');
  await done(f);
});

test('5. 끊겼다 이어서: 미리 시작해 끝낸 k3 의 답은 다시 돌지 않고 k3 차례에 그 답으로 판정한다', async () => {
  await app();
  const { tm } = await team4('이어');
  const h = await reopen();
  const g = gate();
  const sid = await goal(tm.id, `PLANCHAIN GATE:k2:${g}`, { h });
  await t.waitFor(() => {
    const s = h.S(sid);
    const k3 = s.mission.cards?.find((c) => c.id === 'k3');
    const msg = k3?.ahead?.msgId && s.messages.find((x) => x.id === k3.ahead.msgId);
    return msg?.status === 'done' && streaming(s, ['k2']);
  }, 20000, 'k3 끝, k2 도는 중');
  const { h2, snap } = await crash(h, sid, (disk) => {
    const k3d = disk.mission.cards?.find((c) => c.id === 'k3');
    return disk.messages.find((x) => x.id === k3d?.ahead?.msgId)?.status === 'done';
  });
  const k3s = snap.mission.cards.find((c) => c.id === 'k3');
  assert.ok(k3s.ahead?.msgId, '디스크의 카드에 ahead 가 남았다');
  assert.deepEqual([snap.mission.at.phase, snap.mission.at.stageIndex], ['work', 1], '끊긴 자리는 첫 물결');
  open(g); // 다시 도는 k2 는 바로 끝난다
  const n = mark();
  assert.equal((await h2.resume(sid, h2.S(sid).mission.id)).status, 200);
  await done(sid, h2.S, h2.idle);
  const m = h2.S(sid).mission;
  assert.equal(m.status, 'done');
  assert.ok(m.log.some((x) => x.text === '미리 시작해 끝낸 카드 k3의 답은 다시 돌지 않고 그 카드 차례에 그 답으로 판정해.'), JSON.stringify(m.log.slice(-8).map((x) => x.text)));
  assert.equal(cardPrompts(n, 'k3').length, 0, 'k3 는 다시 돌지 않는다');
  assert.equal(cardPrompts(n, 'k2').length, 1, '돌던 k2 만 다시');
  assert.equal(m.cards[2].msgId, k3s.ahead.msgId, '끊기기 전에 미리 끝낸 답으로 판정');
});

test('6. 실행이 그만으로 끝나면 미리 시작해 도는 카드도 멈춘다(도는 답이 남지 않는다)', async () => {
  await app();
  const { tm } = await team4('중지');
  const sid = await goal(tm.id, `PLANCHAIN GATE:k2:${gate()} GATE:k3:${gate()}`);
  await t.waitFor(() => streaming(S(sid), ['k2', 'k3']), 20000, 'k2·k3 도는 중');
  assert.ok(S(sid).mission.cards.find((c) => c.id === 'k3').ahead, 'k3 는 미리 시작한 카드');
  assert.equal(S(sid).runs.at(-1).stageIndex, 1);
  await ctl(sid, 'stop');
  await done(sid);
  const s = S(sid);
  assert.deepEqual(s.messages.filter((x) => x.card && x.status === 'streaming').map((x) => x.card.id), [], '도는 카드 답이 남지 않는다');
  assert.ok(idle(sid));
});

test('7. 미리 시작한 카드가 오류로 끝나면 그 카드 물결 차례에 오류로 묻는다(그 전엔 묻지 않는다)', async () => {
  await app();
  const { b2, tm } = await team4('오류');
  const from = mark();
  const g = gate();
  const sid = await goal(tm.id, `PLANCHAIN GATE:k2:${g} FAILBY:${b2.name}`);
  await cardIn(sid, 'k3');
  assert.equal(S(sid).messages.find((x) => x.card?.id === 'k3')?.status, 'error');
  assert.ok(streaming(S(sid), ['k2']));
  assert.ok(!S(sid).runs.at(-1).hold, '앞 물결이 도는 동안에는 묻지 않는다');
  open(g);
  const run = await t.waitFor(() => { const r = S(sid).runs.at(-1); return r?.hold?.reason === 'error' && structuredClone(r); }, 30000, '오류 대기');
  assert.equal(run.hold.stageIndex, 2, '오류 질문은 k3 의 물결(일 2/2) 차례에');
  assert.ok(run.hold.message.includes('가짜 실패'), run.hold.message);
  assert.ok(S(sid).mission.log.some((x) => AHEAD_LOG.test(x.text)), '미리 시작했다');
  assert.equal(cardPrompts(from, 'k3').length, 1, 'k3 는 미리 한 번 돌았고 물결 차례에 다시 돌지 않았다');
  assert.deepEqual(S(sid).mission.cards.slice(0, 2).map((c) => c.status), ['done', 'done'], '첫 물결은 판정까지 끝났다');
  await ctl(sid, 'stop');
  await done(sid);
});

test('8. 끊겼다 이어서: 미리 시작해 돌던 k3 는 새 대화와 [이어서]로 다시, 오류로 끝난 k3 는 그 차례에 오류로 묻는다', async () => {
  await app();
  const { b2, tm } = await team4('다시');
  // 돌던 중 끊김: k3 는 표시를 지우고 그 물결 차례에 새 대화로 다시(시작 수는 다시 센다)
  const h = await reopen();
  const [g2, g3] = [gate(), gate()];
  const sid = await goal(tm.id, `PLANCHAIN GATE:k2:${g2} GATE:k3:${g3}`, { h });
  await t.waitFor(() => streaming(h.S(sid), ['k2', 'k3']), 20000, 'k2·k3 도는 중');
  const { h2, snap } = await crash(h, sid, (disk) => !!disk.mission.cards?.find((c) => c.id === 'k3')?.ahead?.msgId);
  assert.equal(snap.mission.cards.find((c) => c.id === 'k3').starts, 1);
  open(g2);
  open(g3);
  const n = mark();
  assert.equal((await h2.resume(sid, h2.S(sid).mission.id)).status, 200);
  await done(sid, h2.S, h2.idle);
  const m = h2.S(sid).mission;
  assert.equal(m.status, 'done');
  assert.ok(m.log.some((x) => x.text === '미리 시작했다가 끝나지 못한 카드 k3는 새 대화로 다시 해.'), JSON.stringify(m.log.slice(-8).map((x) => x.text)));
  // 이어서 한 첫 물결에서 k1 의 끝낸 답은 그대로 쓰는 결과라 k3 는 k2 가 다시 도는 동안 다시 미리 시작할 수 있다(어느 쪽이든 한 번, 새 대화로)
  const k3c = calls(n).filter((c) => c.texts.some((p) => /^\[일 카드 k3\]$/m.test(p)));
  assert.equal(k3c.length, 1);
  assert.equal(k3c[0].args.includes('--resume'), false, '새 대화');
  assert.ok(k3c[0].texts[0].includes('[이어서]'), '첫 호출에 [이어서]');
  assert.equal(m.cards[2].starts, 2, '다시 한 시작도 센다');
  const k2c = calls(n).filter((c) => c.texts.some((p) => /^\[일 카드 k2\]$/m.test(p)));
  assert.ok(k2c.length === 1 && k2c[0].texts[0].includes('[이어서]'), '끊긴 물결의 k2 도 [이어서]');
  // 오류로 끝난 뒤 끊김: 그 답을 다시 돌지 않고 k3 의 물결 차례에 오류로 묻는다
  const h3 = await reopen();
  const g4 = gate();
  const s3 = await goal(tm.id, `PLANCHAIN GATE:k2:${g4} FAILBY:${b2.name}`, { h: h3 });
  await t.waitFor(() => { const s = h3.S(s3); const k3 = s.mission.cards?.find((c) => c.id === 'k3'); return s.messages.find((x) => x.id === k3?.ahead?.msgId)?.status === 'error' && streaming(s, ['k2']); }, 20000, 'k3 오류, k2 도는 중');
  const { h2: h4 } = await crash(h3, s3, (disk) => { const k3 = disk.mission.cards?.find((c) => c.id === 'k3'); return disk.messages.find((x) => x.id === k3?.ahead?.msgId)?.status === 'error'; });
  open(g4);
  const n4 = mark();
  assert.equal((await h4.resume(s3, h4.S(s3).mission.id)).status, 200);
  const run = await t.waitFor(() => { const r = h4.S(s3).runs.at(-1); return r?.hold?.reason === 'error' && structuredClone(r); }, 30000, '오류 대기');
  assert.equal(run.hold.stageIndex, 2);
  assert.ok(h4.S(s3).mission.log.some((x) => x.text === '미리 시작했다가 오류로 끝난 카드 k3는 그 카드 차례에 오류로 물어.'));
  assert.equal(cardPrompts(n4, 'k3').length, 0, 'k3 는 다시 돌지 않고 오류로 묻는다');
  await h4.api('POST', `/api/sessions/${s3}/control`, { action: 'stop' });
  await done(s3, h4.S, h4.idle);
});

test('9. 끊겼다 이어서: 미리 시작해 막힘 블록으로 끝난 k3 는 다시 돌지 않고, k3 물결 차례에 막힘 질문이 온다', async () => {
  await app();
  const { b2, tm } = await team4('막이');
  const h = await reopen();
  const g = gate();
  const sid = await goal(tm.id, `PLANCHAIN GATE:k2:${g} BLOCKBY:${b2.name}@k3`, { h });
  const ended = (s) => { const k3 = s.mission.cards?.find((c) => c.id === 'k3'); return s.messages.find((x) => x.id === k3?.ahead?.msgId); };
  await t.waitFor(() => ended(h.S(sid))?.status === 'done' && streaming(h.S(sid), ['k2']), 20000, 'k3 막힘으로 끝, k2 도는 중');
  assert.ok(ended(h.S(sid)).text.includes('oc-blocked'), '깨끗하지 않은 답(막힘 블록)');
  assert.ok(!h.S(sid).runs.at(-1).hold, '앞 물결이 도는 동안에는 묻지 않는다');
  const { h2, snap } = await crash(h, sid, (disk) => ended(disk)?.status === 'done');
  assert.deepEqual([snap.mission.at.stageIndex, snap.mission.at.wait], [1, null], '끊긴 자리는 첫 물결, 묻던 것 없음');
  open(g);
  const n = mark();
  assert.equal((await h2.resume(sid, h2.S(sid).mission.id)).status, 200);
  const run = await t.waitFor(() => { const r = h2.S(sid).runs.at(-1); return r?.hold?.reason === 'mission' && r.hold.kind === 'blocked' && structuredClone(r); }, 30000, '막힘 질문');
  assert.equal(run.hold.stageIndex, 2, '막힘 질문은 k3 의 물결(일 2/2) 차례에');
  assert.deepEqual(run.hold.blocked.map((b) => b.card), ['k3']);
  const m = h2.S(sid).mission;
  assert.ok(m.log.some((x) => x.text === '미리 시작해 끝낸 카드 k3의 답은 다시 돌지 않고 그 카드 차례에 그 답으로 판정해.'), JSON.stringify(m.log.slice(-8).map((x) => x.text)));
  assert.equal(cardPrompts(n, 'k3').length, 0, 'k3 는 다시 돌지 않는다');
  assert.equal(m.cards[2].msgId, snap.mission.cards[2].ahead.msgId, '끊기기 전의 그 답으로 판정');
  assert.equal(m.cards[2].status, 'blocked');
  await h2.api('POST', `/api/sessions/${sid}/control`, { action: 'stop' });
  await done(sid, h2.S, h2.idle);
});

test('10. 일시정지: 미리 시작해 도는 카드가 끝난 뒤에 일시정지 대기로 들어간다(일시정지인데 CLI 가 도는 일이 없다)', async () => {
  await app();
  const { tm } = await team4('쉼');
  const [g2, g3] = [gate(), gate()];
  const from = mark();
  const sid = await goal(tm.id, `PLANCHAIN GATE:k2:${g2} GATE:k3:${g3}`);
  await t.waitFor(() => streaming(S(sid), ['k2', 'k3']), 20000, 'k2·k3 도는 중');
  assert.equal((await ctl(sid, 'pause')).json?.ok, true);
  open(g2); // 첫 물결이 끝나 단계 경계에 온다
  await t.waitFor(() => S(sid).mission.log.some((x) => x.text === '미리 시작한 카드 k3가 끝나면 일시정지해.'), 20000, '일시정지 앞 기다림 줄');
  const s1 = S(sid);
  assert.ok(!s1.runs.at(-1).hold, '미리 시작한 k3 가 도는 동안은 아직 일시정지 대기가 아니다');
  assert.equal(s1.runs.at(-1).stageIndex, 2);
  assert.ok(streaming(s1, ['k3']));
  open(g3);
  const run = await t.waitFor(() => { const r = S(sid).runs.at(-1); return r?.hold?.reason === 'pause' && structuredClone(r); }, 20000, '일시정지 대기');
  assert.equal(run.hold.stageIndex, 2);
  assert.deepEqual(S(sid).messages.filter((x) => x.status === 'streaming').map((x) => x.card?.id || x.id), [], '일시정지 대기에서는 도는 답이 없다');
  await ctl(sid, 'resume');
  await done(sid);
  assert.equal(S(sid).mission.status, 'done');
  assert.equal(cardPrompts(from, 'k3').length, 1, 'k3 는 한 번만(일시정지 뒤 다시 돌지 않는다)');
});

test('11. 에이전트가 사용자에게 묻는 질문 창이 열려 있으면 새로 미리 시작하지 않는다', async () => {
  await app();
  const { b1, tm } = await team4('물음');
  const g = gate();
  const from = mark();
  const sid = await goal(tm.id, `PLANCHAIN GATE:k1:${g} ASKBY:${b1.name}@k2`);
  const ask = await t.waitFor(() => S(sid).runs.at(-1)?.asks?.[0], 20000, 'k2 의 질문 창');
  open(g);
  await cardIn(sid, 'k1');
  assert.ok(!S(sid).mission.log.some((x) => x.text.includes('미리 시작')), '질문 창이 열린 동안 k1 이 끝나도 미리 시작하지 않는다');
  assert.ok(!S(sid).messages.some((x) => x.card?.id === 'k3'));
  assert.equal((await ctl(sid, 'answer', { askId: ask.id, answers: [{ picked: [0] }] })).json?.ok, true);
  await done(sid);
  assert.equal(S(sid).mission.status, 'done');
  assert.ok(!S(sid).mission.log.some((x) => AHEAD_LOG.test(x.text)));
  assert.equal(cardPrompts(from, 'k3').length, 1, 'k3 는 자기 물결 차례에 한 번');
});

test('12. 아직 넣지 않은 추가 지시는 미리 시작한 카드 프롬프트에 넣고 "넣음"으로 적는다', async () => {
  await app();
  const { tm } = await team4('지시');
  const [g1, g2] = [gate(), gate()];
  const from = mark();
  const sid = await goal(tm.id, `PLANCHAIN GATE:k1:${g1} GATE:k2:${g2}`);
  await t.waitFor(() => streaming(S(sid), ['k1', 'k2']), 20000, 'k1·k2 도는 중');
  assert.equal((await t.api('POST', `/api/sessions/${sid}/messages`, { text: 'NOTEAHEAD 표는 빼 줘' })).status < 300, true);
  assert.deepEqual(S(sid).mission.notes.map((x) => [x.text, x.used]), [['NOTEAHEAD 표는 빼 줘', false]]);
  open(g1);
  await t.waitFor(() => S(sid).mission.log.some((x) => AHEAD_LOG.test(x.text) || x.text.startsWith('k3(')), 20000, 'k3 미리 시작');
  assert.ok(S(sid).mission.log.some((x) => /^k3\(.+\): 기다린 카드가 다 끝나서 "일 2\/2" 차례 전에 미리 시작했어 · 추가 지시 1개 넣음$/.test(x.text)), JSON.stringify(S(sid).mission.log.slice(-4).map((x) => x.text)));
  assert.deepEqual(S(sid).mission.notes.map((x) => x.used), [true], '넣은 지시는 "넣음"');
  const k3 = await t.waitFor(() => fakeLog().slice(from).find((l) => l.cli === 'claude' && /^\[일 카드 k3\]$/m.test(l.text || '')), 20000, 'k3 프롬프트');
  assert.ok(`${k3.text}\n${k3.tail || ''}`.includes('[사용자 추가 지시]\n- NOTEAHEAD 표는 빼 줘'), (k3.tail || k3.text).slice(-600));
  open(g2);
  await done(sid);
  assert.equal(S(sid).mission.status, 'done');
  assert.equal(cardPrompts(from, 'k3').length, 1);
});

test('13. 호출 상한에 여유가 없으면 미리 시작하지 않는다(남은 호출 1 이면 안 하고 2 면 한다)', async () => {
  await app();
  const { tm } = await team4('호출');
  const one = async (room) => {
    const [g1, g2] = [gate(), gate()];
    const from = mark();
    const sid = await goal(tm.id, `PLANCHAIN GATE:k1:${g1} GATE:k2:${g2}`);
    // 두 카드의 CLI 를 띄운 뒤에 읽는다(호출은 CLI 를 띄울 때 세고 그 뒤에 실행 손잡이를 등록한다. 메시지가 streaming 이 된 것만으로는 아직 안 셌을 수 있다)
    await t.waitFor(() => streaming(S(sid), ['k1', 'k2']) && t.app.orch.ctx.get(sid)?.handles?.size >= 2, 20000, 'k1·k2 도는 중');
    const m = S(sid).mission;
    m.calls.cap = m.calls.used + room; // 지금 남은 호출 = room(k1·k2 호출은 이미 셌다)
    open(g1);
    await cardIn(sid, 'k1');
    // 도는 카드 1(k2) + 1 = 2 ≤ 남은 호출이어야 첫 장을 시작한다(aheadCards 의 room)
    if (room >= 2) await t.waitFor(() => S(sid).mission.log.some((x) => AHEAD_LOG.test(x.text)), 20000, 'k3 미리 시작');
    // 미리 시작 판단이 끝난 뒤 상한을 되돌린다(조인 상한 그대로면 뒤 단계가 상한 질문에 걸린다)
    await t.waitFor(() => !t.app.orch.ctx.get(sid)?.aheadPumping, 20000, '미리 시작 판단 끝');
    m.calls.cap = m.calls.used + 30;
    open(g2);
    await done(sid);
    const early = S(sid).mission.log.some((x) => AHEAD_LOG.test(x.text)); // 끝난 뒤에 본다(미리 시작은 git 상태를 찍은 뒤에 시작해 판단보다 늦게 적힌다)
    assert.equal(S(sid).mission.status, 'done', JSON.stringify(S(sid).mission.log.slice(-4).map((x) => x.text)));
    assert.equal(cardPrompts(from, 'k3').length, 1);
    return early;
  };
  assert.equal(await one(1), false, '남은 호출 1: 미리 시작하지 않고 k3 는 자기 물결 차례에');
  assert.equal(await one(2), true, '남은 호출 2: 미리 시작');
});
