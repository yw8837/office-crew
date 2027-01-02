// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 절약 프로필의 가벼운 모드(결정 0026 개정 2026-11-28): 절약 프로필이면 한 번만 도는 읽기 전용 글쓰기 차례(두 갈래 요약·진행자 답·작은 회의)만
// CLI 의 가벼운 모드(Claude --safe-mode, Codex --disable <기능>)로 돌린다. 문서로 팀 짜기 초안·조사·훑어보기·조사 질문·계획·기준 판정·회의 차례·일 단계·일 카드·보통 채팅은 그대로.
// 가짜 CLI, 실제 AI 사용량 0
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { leanLight, LIGHT_KINDS } from '../server/savings.js';
import { LIGHT_OFF } from '../server/providers/codex.js';
import { startTestApp } from './helpers.js';

let t = null;
const app = async () => {
  if (t) return t;
  t = await startTestApp();
  const reg = t.app.providers;
  // 팀 초안은 로그인된 AI 로만 쓴다(결정 0024). 이어받기 시험용 모델 목록도 고정한다
  reg.detected = { claude: { installed: true, loggedIn: true, version: '2.1.358' }, codex: { installed: true, loggedIn: true } };
  reg.modelCache = {
    claude: { at: Date.now(), version: '', list: [{ id: 'sonnet', label: 'Sonnet', tier: 'balanced' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', tier: 'balanced' }] },
    codex: { at: Date.now(), version: '', list: [{ id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', tier: 'balanced', efforts: ['low', 'medium', 'high'] }] },
    gemini: { at: Date.now(), version: '', list: [{ id: 'gemini-x', label: 'Gemini X', tier: 'balanced' }] },
  };
  return t;
};
after(async () => { if (t) { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } } });

const S = (id) => t.app.store.getSession(id);
const idle = (sid) => !t.app.orch.ctx.has(sid);
const SAFE = '--safe-mode';
// 가벼운 모드는 절약과 따로 켜는 설정(leanLight, 2026-12-14)이다: 절약 + 가벼운 모드를 함께 켜고 끈다
const lean = async (on) => assert.equal((await t.api('PUT', '/api/settings', { savings: on ? 'lean' : 'normal', leanLight: !!on })).status, 200);
const mk = async (name, role = '분석', extra = {}) => (await t.api('POST', '/api/agents', { name, role, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'edit', routing: 'manual', skills: [], connectors: [], ...extra })).json;
const mkTeam = async (name, stages, extra = {}) => (await t.api('POST', '/api/teams', { name, stages, ...extra })).json;
const shown = (c) => ({ goal: c.goal, criteria: c.criteria, outOfScope: c.outOfScope, userDecides: c.userDecides });
const ctl = (sid, body) => t.api('POST', `/api/sessions/${sid}/control`, body);
// 끝까지 쓴 줄만 읽는다(다른 CLI 가 쓰는 중인 줄 때문에 통째로 비지 않게)
const fakeLog = () => {
  let text = '';
  try { text = fs.readFileSync(process.env.FAKE_LOG, 'utf8'); } catch { return []; }
  return text.slice(0, text.lastIndexOf('\n') + 1).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
};
const mark = () => fakeLog().length;
// CLI 를 한 번 띄운 것마다 { cli, args, text, system }(뜬 순서). 가짜 Claude 는 줄마다 프로세스 번호를 적으니 인자 줄과 시스템 지시·첫 프롬프트를 짝짓는다. Codex·Gemini 는 한 줄에 다 있다
const calls = (from) => {
  const out = [];
  const by = new Map();
  for (const l of fakeLog().slice(from)) {
    if (l.cli === 'claude' && l.pid !== undefined) {
      if (l.args) { const c = { cli: 'claude', args: l.args, text: null, system: '' }; out.push(c); by.set(l.pid, c); } else if (typeof l.system === 'string' && by.get(l.pid)) by.get(l.pid).system = l.system;
      else if (typeof l.text === 'string' && by.get(l.pid) && by.get(l.pid).text === null) by.get(l.pid).text = l.text;
    } else if ((l.cli === 'codex' || l.cli === 'gemini') && l.args) out.push({ cli: l.cli, args: l.args, text: String(l.prompt || ''), system: '' });
  }
  return out;
};
const safe = (c) => c.args.filter((a) => a === SAFE).length;
const denies = (c) => { const i = c.args.indexOf('--disallowedTools'); return i < 0 ? [] : c.args.slice(i + 1); };
const offs = (c) => c.args.filter((a, i) => c.args[i - 1] === '--disable');
// 가벼운 모드로 돌리는 차례의 머리말
const LIGHT_HEADS = [/^\[두 갈래 — 안 [A-Z] 한 장 요약\]$/m, /^\[진행자에게 온 질문 — 카드 k\d+\]$/m, /^\[작은 회의 — (?:의견|결론)\]$/m];
const isLight = (c) => LIGHT_HEADS.some((re) => re.test(c.text || ''));
// 문서로 팀 짜기 초안의 머리말(가벼운 모드에서 뺐다)
const TEAM_HEAD = /^\[팀 초안 (?:쓰기|다시 쓰기)\]$/m;
const goalDone = (sid) => t.waitFor(() => idle(sid) && !['active', 'waiting'].includes(S(sid).mission.status), 60000, '목표 끝').catch((e) => {
  const s = S(sid);
  throw new Error(`${e.message}: ${JSON.stringify({ status: s.mission?.status, hold: s.runs.at(-1)?.hold || null, log: (s.mission?.log || []).slice(-5).map((x) => x.text) })}`);
});
const ended = (sid) => t.waitFor(() => idle(sid) && S(sid).runs.at(-1)?.endedAt, 30000, '실행 끝');

// 요청 → 목표 카드 → 확인(신호어를 넣은 목표로 고쳐서)
async function goal(teamId, request, { signal = '', prep = { research: false, meeting: false }, work = 'stages', fork } = {}) {
  const s = (await t.api('POST', '/api/sessions', { teamId })).json;
  assert.equal((await t.api('PATCH', `/api/sessions/${s.id}`, { goalMode: true })).status, 200);
  await t.api('POST', `/api/sessions/${s.id}/messages`, { text: request });
  await t.waitFor(() => S(s.id).mission?.status === 'draft' && idle(s.id), 20000, '목표 카드');
  const c = S(s.id).messages.findLast((m) => m.role === 'proposal' && m.kind === 'goal');
  const review = { reviewerId: c.review.reviewerId, droppable: c.review.droppable, drop: c.review.droppable.map((d) => d.index) };
  const pb = prep === null ? {} : prep.research || prep.meeting ? { prep: { research: !!prep.research, meeting: !!prep.meeting, lead: c.prep.lead.id, researchers: c.prep.research.who.map((w) => w.id), attendees: c.prep.meeting.who.map((w) => w.id) } } : { prep };
  const body = { missionId: S(s.id).mission.id, expected: shown(c), review, ...pb, work, ...(fork !== undefined ? { fork } : {}), ...(signal ? { edited: { ...shown(c), goal: `${signal} 목표` } } : {}) };
  const r = await t.api('POST', `/api/sessions/${s.id}/mission/confirm`, body);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return s.id;
}

// 문서로 팀 짜기(결정 0024): writer 가 진행자인 팀의 세션에 글 문서를 붙여 "팀 세팅해줘"
let docN = 0;
async function teamDraft(writer, extra = '') {
  const team = await mkTeam(`문서팀${++docN}`, [{ label: '분석', agentIds: [writer.id] }]);
  const s = (await t.api('POST', '/api/sessions', { teamId: team.id })).json;
  const doc = `| 일 | AI | 모델 |\n|---|---|---|\n| 개발 | Claude | Sonnet |\nTEAMDOC ${extra}\n`;
  const up = (await t.api('POST', '/api/uploads', Buffer.from(doc, 'utf8'), { 'Content-Type': 'text/markdown', 'X-File-Name': encodeURIComponent('team.md') })).json;
  const from = mark();
  const r = await t.api('POST', `/api/sessions/${s.id}/messages`, { text: '이 문서대로 팀 세팅해줘', attachments: [up.id] });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.teamDoc, true, '팀 초안 실행으로 갔다');
  await ended(s.id);
  const msg = S(s.id).messages.find((m) => m.role === 'agent' && m.prep?.kind === 'team');
  return { sid: s.id, cs: calls(from), msg };
}

test('1. 순수 함수: 절약 프로필 + 글만 쓰는 한 번 실행(두 갈래 요약·진행자 답·작은 회의) + 읽기 전용 + 가벼운 모드를 아는 AI + 커넥터 없음일 때만', () => {
  const claude = { caps: { tools: true } };
  const codex2 = { base: 'codex', caps: { tools: true } };
  const ag = { provider: 'claude', permission: 'plan', readOnlyRun: 'talk', light: false };
  const on = { savings: 'lean', leanLight: true };
  const one = (o) => leanLight({ settings: on, once: { prep: { kind: 'fork' } }, agent: ag, prov: claude, connectors: [], ...o });
  assert.deepEqual([...LIGHT_KINDS], ['fork', 'lead', 'meet']);
  for (const kind of LIGHT_KINDS) assert.equal(one({ once: { prep: { kind } } }), true, kind);
  // 빼는 한 번 실행: 문서로 팀 짜기 초안(읽기 금지가 가벼운 모드에서 지켜지는지 확인 전), 도구로 바깥·작업 폴더를 읽는 차례(훑어보기·조사 질문·조사·계획·기준 판정),
  // 회의 차례(목표 회의·긴 세션 회의), 한 번 실행이 아닌 것
  for (const once of [{ prep: { kind: 'team' } }, { prep: { kind: 'scan' } }, { prep: { kind: 'questions' } }, { prep: { kind: 'research' } }, { prep: { kind: 'plan' } }, { prep: { kind: 'meeting' } },
    { phase: 'review', round: 1 }, { phase: 'review', round: 1, readOnly: true, role: 'red' }, { meeting: true, notes: true }, { meeting: true, notes: true, fresh: true }, null, undefined]) {
    assert.equal(one({ once }), false, JSON.stringify(once));
  }
  // 보통 프로필(기본)에는 어디에도
  for (const settings of [{ savings: 'normal' }, { savings: 'normal', leanLight: true }, {}, undefined, null]) assert.equal(one({ settings }), false, JSON.stringify(settings));
  // 절약이어도 가벼운 모드를 따로 켜지 않았으면(기본) 쓰지 않는다: 가벼운 모드가 빼는 전역 CLAUDE.md·플러그인·훅은 에이전트가 다시 읽어 올 길이 없다(2026-12-14)
  for (const settings of [{ savings: 'lean' }, { savings: 'lean', leanLight: false }]) assert.equal(one({ settings }), false, JSON.stringify(settings));
  // 그 실행이 읽기 전용이 아니면
  for (const permission of ['edit', 'auto', 'full', 'default']) assert.equal(one({ agent: { ...ag, permission } }), false, permission);
  // 에이전트가 원래 가벼운 모드면 앱이 켠 것이 아니다(그대로 간다)
  assert.equal(one({ agent: { ...ag, light: true } }), false);
  // 가벼운 모드를 아는 AI 만: Claude·Codex(추가 ChatGPT 계정 포함)
  assert.equal(one({ agent: { ...ag, provider: 'codex' }, prov: { caps: {} } }), true);
  assert.equal(one({ agent: { ...ag, provider: 'codex-ab1' }, prov: codex2 }), true);
  for (const provider of ['gemini', 'openai', 'local', 'hermes', 'mock', 'acp-x']) assert.equal(one({ agent: { ...ag, provider }, prov: { caps: { tools: true } } }), false, provider);
  assert.equal(one({ agent: null }), false);
  // 커넥터가 붙은 실행은 뺀다(Claude 의 --safe-mode 는 MCP 서버를 싣지 않는다고 Claude Code 문서에 있다)
  assert.equal(one({ connectors: [{ key: 'x' }] }), false);
  assert.equal(one({ connectors: undefined }), true);
});

test('2. 팀 초안(Claude·Codex): 절약이어도 가벼운 모드가 아니다(앱의 읽기 금지가 가벼운 모드에서 지켜지는지 확인 전). 절약이어도 보통 채팅에는 없다', async () => {
  await app();
  const w = await mk('문서쓰기', '분석', { permission: 'edit' });
  const cw = await mk('코덱스문서', '분석', { provider: 'codex', model: 'gpt-6.1-sol' });
  await lean(true);
  try {
    const r1 = await teamDraft(w);
    const drafts = r1.cs.filter((c) => c.cli === 'claude' && TEAM_HEAD.test(c.text || ''));
    assert.ok(drafts.length >= 1, '팀 초안 호출');
    for (const c of drafts) assert.equal(safe(c), 0, c.args.join(' '));
    assert.equal(r1.msg.route?.light, undefined, '배정 기록에 lean 표시 없음');
    assert.equal(r1.msg.route?.ran?.provider, 'claude');
    const r2 = await teamDraft(cw);
    const cx = r2.cs.filter((c) => c.cli === 'codex');
    assert.ok(cx.length >= 1, 'Codex 가 초안을 썼다');
    assert.ok(cx.every((c) => offs(c).length === 0), cx.map((c) => c.args.join(' ')).join('\n'));
    assert.equal(r2.msg.route?.light, undefined);
    // 절약이어도 보통 채팅(이어 가는 대화)에는 안 붙는다. 저장 권한이 읽기 전용이어도
    const ro = await mk('읽기채팅', '분석', { permission: 'plan' });
    const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: ro.id })).json;
    for (const text of ['안녕', '한 번 더']) {
      const from = mark();
      await t.api('POST', `/api/sessions/${s.id}/messages`, { text });
      await t.waitFor(() => idle(s.id) && S(s.id).runs.at(-1)?.endedAt && S(s.id).messages.at(-1).role === 'agent', 20000, '채팅 끝');
      const cs = calls(from).filter((c) => c.cli === 'claude');
      assert.ok(cs.length >= 1);
      assert.ok(cs.every((c) => safe(c) === 0), '보통 채팅');
    }
    assert.equal(S(s.id).messages.filter((m) => m.role === 'agent').at(-1).route?.light, undefined);
  } finally { await lean(false); }
});

test('3. 팀 초안을 쓰는 에이전트가 원래 가벼운 모드면 그대로: 절약이어도 --safe-mode 는 한 번이고 배정 기록에 lean 표시가 없다. 보통 프로필에서도 지금처럼 붙는다', async () => {
  await app();
  const w = await mk('원래가벼움', '분석', { light: true });
  await lean(true);
  let r1;
  try { r1 = await teamDraft(w); } finally { await lean(false); }
  const d1 = r1.cs.filter((c) => c.cli === 'claude');
  assert.ok(d1.length >= 1);
  assert.ok(d1.every((c) => !denies(c).includes('Agent') && denies(c).includes('ListAgents')), '사용자가 켠 가벼운 에이전트에는 하위 에이전트를 남긴다');
  assert.ok(d1.every((c) => safe(c) === 1), d1.map((c) => c.args.join(' ')).join('\n'));
  assert.equal(r1.msg.route?.light, undefined, '앱이 켠 게 아니다');
  const r2 = await teamDraft(w);
  assert.ok(r2.cs.filter((c) => c.cli === 'claude').every((c) => safe(c) === 1), '보통 프로필의 원래 가벼운 모드(회귀)');
});

test('4. 진행자 답·작은 회의(일 카드): 절약이면 그 차례만 --safe-mode. 목표 잡기·계획·일 카드·진행자 답을 받은 카드의 이어 쓰기·기준 판정은 없다. 실행 기록 내보내기에 보인다. 보통 프로필이면 어디에도 없다', async () => {
  await app();
  const run = async (tag) => {
    const l = await mk(`${tag}진행`, '분석'), p = await mk(`${tag}피`, '정리'), q = await mk(`${tag}큐`, '정리'), w = await mk(`${tag}더블`, '정리'), r = await mk(`${tag}검수`, '검수');
    const tm = await mkTeam(`${tag}팀`, [{ label: '분석', agentIds: [l.id] }, { label: '작업', agentIds: [p.id, q.id, w.id] }, { label: '검수', agentIds: [r.id] }]);
    const from = mark();
    const sid = await goal(tm.id, '정리해 줘', { signal: `LEADQ:${p.name} LEADMEET`, work: 'cards' });
    const ask = await t.waitFor(() => { for (const m of S(sid).messages) for (const a of m.asks || []) if (a.status === 'open') return a; return null; }, 30000, '작은 회의 질문');
    await ctl(sid, { action: 'answer', askId: ask.id, answers: [{ picked: [0] }] });
    await goalDone(sid);
    return { sid, cs: calls(from) };
  };
  await lean(true);
  let a;
  try { a = await run('가볍'); } finally { await lean(false); }
  const cs = a.cs.filter((c) => c.cli === 'claude');
  const light = cs.filter(isLight);
  const heads = (re) => cs.filter((c) => re.test(c.text || ''));
  assert.equal(heads(LIGHT_HEADS[1]).length, 1, '진행자 답 1번');
  assert.equal(heads(LIGHT_HEADS[2]).length, 3, '작은 회의 의견 둘 + 결론 하나');
  for (const c of light) {
    assert.equal(safe(c), 1, c.text.slice(0, 80));
    assert.ok(['Workflow', 'Agent'].every((x) => denies(c).includes(x)), '앱이 켠 가벼운 실행은 하위 에이전트도 뺀다(결정 0063)');
    assert.ok(!c.args.includes('--resume'), '새 대화');
  }
  // 나머지(목표 잡기·계획·일 카드·이어 쓰기·기준 판정)에는 없다. 그런 차례가 실제로 돌았는지도 본다
  const rest = cs.filter((c) => !isLight(c));
  assert.ok(rest.filter((c) => c.cli === 'claude').every((c) => !denies(c).includes('Agent')), '보통 차례에는 하위 에이전트가 있다');
  assert.ok(rest.every((c) => safe(c) === 0), rest.filter((c) => safe(c)).map((c) => (c.text || '').slice(0, 60)).join('\n'));
  for (const re of [/^\[목표 잡기\]/m, /^\[일 계획\]$/m, /^\[일 카드 k\d+\]$/m, /^\[진행자의 답 — 카드 k\d+/m, /\[기준 판정 — 1번째 검수\]/]) assert.ok(heads(re).length >= 1, `${re} 차례가 돌았다`);
  // 실행 기록 내보내기(결정 0030): 그 답의 배정 기록에 light
  const s = S(a.sid);
  const ex = await t.api('GET', `/api/sessions/${a.sid}/mission/${s.mission.id}/export`);
  assert.equal(ex.status, 200, ex.text);
  const lightIds = new Set(s.messages.filter((m) => ['lead', 'meet'].includes(m.prep?.kind)).map((m) => m.id));
  assert.equal(lightIds.size, 4, '진행자 답 1 + 작은 회의 3');
  const mine = ex.json.calls.filter((x) => lightIds.has(x.msgId));
  assert.equal(mine.length, 4);
  assert.ok(mine.every((x) => x.route?.light === 'lean'), JSON.stringify(mine.map((x) => [x.kind, x.route])));
  assert.ok(mine.some((x) => x.kind === 'lead') && mine.some((x) => x.kind === 'meeting'), '진행자 답(lead)과 작은 회의(meeting)');
  assert.ok(ex.json.calls.filter((x) => !lightIds.has(x.msgId)).every((x) => !x.route?.light), '다른 호출에는 없다');
  // 보통 프로필: 어디에도 없다
  const b = await run('보통');
  const cb = b.cs.filter((c) => c.cli === 'claude');
  assert.ok(cb.filter(isLight).length >= 4, '같은 차례가 돌았다');
  assert.ok(cb.every((c) => safe(c) === 0), '보통 프로필');
  assert.ok(S(b.sid).messages.every((m) => !m.route?.light));
});

test('5. 두 갈래 요약: 절약이면 요약만 --safe-mode(커넥터가 붙은 사람의 요약은 뺀다). 회의 차례(의견·차례·판정·결론)·빌드 단계·기준 판정은 없다. 보통이면 없다', async () => {
  await app();
  const con = (await t.api('POST', '/api/connectors', { name: 'Notes', type: 'stdio', command: 'npx', args: 'x' })).json;
  const run = async (tag) => {
    const a = await mk(`${tag}진행`, '분석'), o = await mk(`${tag}반대`, '정리'), x = await mk(`${tag}엑스`, '정리'), y = await mk(`${tag}와이`, '정리', { connectors: [con.id] }), bb = await mk(`${tag}빌드`, '빌드');
    const tm = await mkTeam(`${tag}팀`, [{ label: '회의', agentIds: [a.id, o.id, x.id, y.id], meeting: { rounds: 2, chairId: a.id, opposeId: o.id } }, { label: '빌드', agentIds: [bb.id] }]);
    const from = mark();
    const sid = await goal(tm.id, `STANCEB:${y.name} 정해 줘`, { signal: 'CONCLUDEFMT', fork: 'auto' });
    await t.waitFor(() => { const h = S(sid).runs.at(-1)?.hold; return h?.reason === 'fork' && h.step === 'pick' ? h : null; }, 30000, '두 갈래 고르기');
    const card = S(sid).messages.findLast((m) => m.role === 'proposal' && m.kind === 'fork');
    await ctl(sid, { action: 'fork', pick: 'team', msgId: card.id });
    await goalDone(sid);
    return { sid, cs: calls(from).filter((c) => c.cli === 'claude'), x, y };
  };
  await lean(true);
  let r;
  try { r = await run('갈래'); } finally { await lean(false); }
  const sums = r.cs.filter((c) => LIGHT_HEADS[0].test(c.text || ''));
  assert.equal(sums.length, 2, '안마다 한 장 요약');
  const sumMsgs = S(r.sid).messages.filter((m) => m.prep?.kind === 'fork');
  const byAgent = Object.fromEntries(sumMsgs.map((m) => [m.agentId, m.route?.light || null]));
  assert.deepEqual(byAgent, { [r.x.id]: 'lean', [r.y.id]: null }, '커넥터가 없는 사람만');
  assert.deepEqual(sums.map(safe).sort(), [0, 1], '커넥터가 붙은 요약은 --safe-mode 없이');
  const rest = r.cs.filter((c) => !LIGHT_HEADS[0].test(c.text || ''));
  assert.ok(rest.every((c) => safe(c) === 0), rest.filter((c) => safe(c)).map((c) => (c.text || '').slice(0, 60)).join('\n'));
  for (const re of [/\[회의 — 의견 내기/, /\[회의 — 결론 내기\]/, /"빌드"를 네가 맡았어/, /\[기준 판정 — 1번째 검수\]/]) assert.ok(r.cs.some((c) => re.test(c.text || '')), `${re} 차례가 돌았다`);
  const b = await run('갈래보통');
  assert.equal(b.cs.filter((c) => LIGHT_HEADS[0].test(c.text || '')).length, 2);
  assert.ok(b.cs.every((c) => safe(c) === 0), '보통 프로필');
});

test('6. 일하기 전 조사·회의: 절약이어도 훑어보기·조사 질문·조사·준비 회의 차례·일 단계·기준 판정에는 --safe-mode 가 없다(도구로 읽는 차례와 회의 차례는 뺀다)', async () => {
  await app();
  const r = await mk('준비조사', '조사', { permission: 'plan' }), a = await mk('준비분석', '분석', { permission: 'plan' }), b = await mk('준비빌드', '빌드', { permission: 'plan' });
  const tm = await mkTeam('준비팀', [{ label: '조사', agentIds: [r.id] }, { label: '분석', agentIds: [a.id] }, { label: '빌드', agentIds: [b.id] }]);
  await lean(true);
  let cs;
  try {
    const from = mark();
    const sid = await goal(tm.id, '정리해 줘', { prep: { research: true, meeting: true } });
    await goalDone(sid);
    assert.equal(S(sid).mission.status, 'done');
    cs = calls(from).filter((c) => c.cli === 'claude');
  } finally { await lean(false); }
  for (const re of [/^\[조사 전 훑어보기\]$/m, /^\[조사 질문 뽑기\]$/m, /^\[조사 — 질문 \d+\/\d+\]$/m, /\[회의 안건\]/, /\[기준 판정 — 1번째 검수\]/]) assert.ok(cs.some((c) => re.test(c.text || '')), `${re} 차례가 돌았다`);
  assert.ok(cs.length >= 8);
  assert.ok(cs.every((c) => safe(c) === 0), cs.filter((c) => safe(c)).map((c) => (c.text || '').slice(0, 60)).join('\n'));
});

test('7. 이어받기·원래 가벼운 모드(작은 회의): 절약이면 Codex 참석자의 의견이 한도에 걸려 Claude 가 이어받아도 가벼운 모드(배정 기록 lean 그대로), 가벼운 모드를 모르는 AI(Gemini)가 이어받으면 그 호출엔 없고 lean 표시도 지운다. 원래 가벼운 모드인 참석자는 --safe-mode 한 번에 lean 표시 없음', async () => {
  await app();
  const reg = t.app.providers;
  const keep = reg.detected;
  const was = { failover: t.app.store.settings.failover, waitForResetMin: t.app.store.settings.waitForResetMin };
  const reset = () => { t.app.orch.cooldown.map.clear(); t.app.store.usage.limits = {}; };
  const all = () => ({ claude: { installed: true, loggedIn: true }, codex: { installed: true, loggedIn: true }, gemini: { installed: true, loggedIn: true } });
  t.app.store.settings.failover = true;
  t.app.store.settings.waitForResetMin = 0;
  // 진행자 l·카드 담당 p 는 Claude(일 카드는 명단 앞 둘 l·p 가 맡는다). 작은 회의 참석자(명단에서 진행자·담당을 뺀 앞 둘): q(Claude, 원래 가벼운 모드)·w(Codex).
  // w 는 조사 역할이라 이어받기 후보가 Claude → Gemini 차례(Codex 는 한도로 빠진다). CODEXQUOTA 는 Codex 호출만 한도 오류로 끝낸다(이 목표에서 Codex 는 w 의 의견뿐)
  const run = async (tag, beforeMeet = () => {}) => {
    const l = await mk(`${tag}진행`, '분석'), p = await mk(`${tag}피`, '정리'), q = await mk(`${tag}큐`, '정리', { light: true });
    const w = await mk(`${tag}더블`, '조사', { provider: 'codex', model: 'gpt-6.1-sol' }), r = await mk(`${tag}검수`, '검수');
    const tm = await mkTeam(`${tag}팀`, [{ label: '분석', agentIds: [l.id] }, { label: '작업', agentIds: [p.id, q.id, w.id] }, { label: '검수', agentIds: [r.id] }]);
    const from = mark();
    const sid = await goal(tm.id, '정리해 줘', { signal: `LEADQ:${p.name} LEADMEET CODEXQUOTA`, work: 'cards' });
    const ask = await t.waitFor(() => { for (const m of S(sid).messages) for (const a of m.asks || []) if (a.status === 'open') return a; return null; }, 30000, '작은 회의 질문');
    beforeMeet(); // 작은 회의는 사용자가 허락한 뒤에 열린다: 그 전에 바꾼 로그인 상태는 이어받기 고르기만 본다(손으로 고른 에이전트의 실행은 로그인 상태를 보지 않는다)
    await ctl(sid, { action: 'answer', askId: ask.id, answers: [{ picked: [0] }] });
    await goalDone(sid);
    const opinion = (id) => S(sid).messages.find((m) => m.role === 'agent' && m.agentId === id && m.prep?.kind === 'meet');
    return { cs: calls(from), q, w, opinion };
  };
  await lean(true);
  try {
    reset();
    reg.detected = all();
    const a = await run('넘김');
    const wm = a.opinion(a.w.id);
    assert.ok(wm, 'w 의 의견 답');
    const cx = a.cs.filter((c) => c.cli === 'codex');
    assert.equal(cx.length, 1, 'Codex 는 w 의 의견 한 번');
    assert.deepEqual(offs(cx[0]), LIGHT_OFF, cx[0].args.join(' '));
    assert.equal(wm.provider, 'claude');
    assert.equal(wm.route.ran.provider, 'claude');
    assert.ok(wm.route.why.includes('takeover'));
    assert.equal(wm.route.light, 'lean', '이어받은 Claude 도 가벼운 모드');
    const took = a.cs.filter((c) => c.cli === 'claude' && /\[이어받기\]/.test(c.text || '') && LIGHT_HEADS[2].test(c.text || ''));
    assert.equal(took.length, 1, '이어받은 Claude 호출');
    assert.equal(safe(took[0]), 1, took[0].args.join(' '));
    // 원래 가벼운 모드인 q: --safe-mode 는 한 번(앱이 더 붙이지 않는다), 배정 기록에 lean 표시 없음
    const qm = a.opinion(a.q.id);
    assert.ok(qm && qm.provider === 'claude');
    assert.equal(qm.route?.light, undefined, '앱이 켠 게 아니다');
    const qc = a.cs.filter((c) => c.cli === 'claude' && c.system.includes(`"${a.q.name}"`));
    assert.ok(qc.length >= 1, 'q 의 호출');
    assert.ok(qc.every((c) => safe(c) === 1), qc.map((c) => c.args.join(' ')).join('\n'));
    // 가벼운 모드를 모르는 AI 가 이어받으면: Claude 를 이어받기 후보에서 빼서(로그인 안 됨) Gemini 로
    reset();
    reg.detected = all();
    const b = await run('제미', () => { reg.detected = { ...all(), claude: { installed: true, loggedIn: false } }; });
    const gw = b.opinion(b.w.id);
    assert.ok(gw, 'w 의 의견 답');
    const cx2 = b.cs.filter((c) => c.cli === 'codex');
    assert.equal(cx2.length, 1);
    assert.deepEqual(offs(cx2[0]), LIGHT_OFF);
    const gm = b.cs.filter((c) => c.cli === 'gemini');
    assert.ok(gm.length >= 1, `Gemini 가 이어받았다: ${JSON.stringify({ p: gw.provider, n: gw.blocks.filter((x) => x.kind === 'notice').map((x) => x.text) })}`);
    assert.ok(gm.every((c) => !c.args.includes(SAFE) && offs(c).length === 0));
    assert.equal(gw.provider, 'gemini');
    assert.ok(gw.route.why.includes('takeover'));
    assert.equal(gw.route.light, undefined, '이어받은 AI 는 가벼운 모드가 아니다');
  } finally {
    await lean(false);
    reg.detected = keep;
    Object.assign(t.app.store.settings, was);
    reset();
  }
});
