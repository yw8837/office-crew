// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 조사 차례의 웹 검색(결정 0017 개정): 목표의 훑어보기·조사 차례, 회의 중 조사(저장된 권한이 읽기 전용·기본일 때), 저장된 권한이 읽기 전용·기본인 조사 역할 에이전트의 보통 실행에만
// Codex 는 -c web_search="live"(읽기 전용 샌드박스는 그대로), Claude 는 --allowedTools WebSearch WebFetch 와 루프백 주소의 WebFetch 거부가 붙는다.
// 바깥 글을 읽는 실행(noWeb)·방 실행에는 Codex 에 web_search="disabled" 를 붙이고, 일 단계·일 카드·쓰기 권한 실행·인수인계 메모에는 아무것도 붙이지 않는다. 설정 "조사 차례 웹 검색"을 끄면 어디에도 안 붙는다.
// 조사 노트 카드와 진행 기록은 성공으로 끝난 웹 도구 호출이 0번인 답을 "이 AI는 이 실행에서 웹을 읽지 못했어"로 알리고, 거부·실패 수를 같이 적는다(가짜 CLI, 실제 AI 사용량 0).
// Codex 의 기본 제공자가 사용자가 직접 정의한 것이면(탐지 때 계정 폴더에서 codex doctor --json 으로 읽은 id, 못 읽으면 다음 탐지에서 다시) 그 제공자의 검색 주소 지원도 켠다.
// Lite 모델의 결과 없는 검색 완료는 실패로 센다
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bindLang } from '../server/i18n.js';
import { PROVIDERS } from '../server/providers/index.js';
import { makeCodex, doctorProvider, liteModel } from '../server/providers/codex.js';
import { webCalls, WEB_SEEN } from '../server/mission.js';
import { startTestApp } from './helpers.js';

bindLang(() => 'ko');
let t = null;
const app = async () => (t ||= await startTestApp());
after(async () => { if (t) { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } } });

const S = (id) => t.app.store.getSession(id);
const idle = (sid) => !t.app.orch.ctx.has(sid);
const mk = async (name, role, extra = {}) => (await t.api('POST', '/api/agents', { name, role, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual', skills: [], connectors: [], ...extra })).json;
const mkTeam = async (name, stages) => (await t.api('POST', '/api/teams', { name, stages })).json;
const shown = (c) => ({ goal: c.goal, criteria: c.criteria, outOfScope: c.outOfScope, userDecides: c.userDecides });
const mark = () => t.fakeLog().length;
const since = (from) => t.fakeLog().slice(from);
// 붙는 인자: Codex 의 실시간 웹 검색·웹 검색 끄기, Claude 의 웹 도구 허용과 루프백 주소 거부
const codexWeb = (args) => args.includes('web_search="live"');
const codexOff = (args) => args.includes('web_search="disabled"');
const claudeWeb = (args) => args.join(' ').includes('--allowedTools WebSearch WebFetch');
const LOOPBACK = ['WebFetch(domain:127.0.0.1)', 'WebFetch(domain:localhost)', 'WebFetch(domain:[::1])'];
const flagVals = (args, flag) => { const i = args.indexOf(flag); const out = []; for (let j = i + 1; i >= 0 && j < args.length && !String(args[j]).startsWith('--'); j++) out.push(args[j]); return out; };
// 가짜 Claude 는 프로세스마다 시작 줄(args)과 받은 글(text)을 따로 적는다: 프로세스 번호로 묶어 [{ args, text }]
const claudeProcs = (from) => {
  const out = [];
  const by = new Map();
  for (const l of since(from)) {
    if (l.cli !== 'claude' || l.pid === undefined) continue;
    if (l.args) { const c = { args: l.args, text: '' }; out.push(c); by.set(l.pid, c); } else if (l.text !== undefined && by.has(l.pid) && !by.get(l.pid).text) by.get(l.pid).text = l.text;
  }
  return out;
};
const done = (sid) => t.waitFor(() => idle(sid) && !['active', 'waiting'].includes(S(sid).mission.status), 60000, '목표 끝');
const real = (p) => { const r = fs.realpathSync.native(p); return process.platform === 'win32' ? r.toLowerCase() : r; };

// 요청 → 카드 → 확인(조사만 켜고 회의는 끔). signal: 목표 문장 앞에 붙이는 신호어
async function goal(teamId, signal = '') {
  const s = (await t.api('POST', '/api/sessions', { teamId })).json;
  assert.equal((await t.api('PATCH', `/api/sessions/${s.id}`, { goalMode: true })).status, 200);
  await t.api('POST', `/api/sessions/${s.id}/messages`, { text: '정리해 줘' });
  await t.waitFor(() => S(s.id).mission?.status === 'draft' && idle(s.id), 20000, '목표 카드');
  const c = S(s.id).messages.findLast((m) => m.role === 'proposal' && m.kind === 'goal');
  const review = { reviewerId: c.review.reviewerId, droppable: c.review.droppable, drop: c.review.droppable.map((d) => d.index) };
  const prep = { research: true, meeting: false, lead: c.prep.lead.id, researchers: c.prep.research.who.map((w) => w.id), attendees: c.prep.meeting.who.map((w) => w.id) };
  const r = await t.api('POST', `/api/sessions/${s.id}/mission/confirm`, { missionId: S(s.id).mission.id, expected: shown(c), review, prep, ...(signal ? { edited: { ...shown(c), goal: `${signal} 목표` } } : {}) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return s.id;
}
// 세션에 말 한 번 → 그 실행의 가짜 CLI 기록(시작 줄만)
async function say(sid, text) {
  const n = S(sid).runs.length;
  const from = mark();
  assert.equal((await t.api('POST', `/api/sessions/${sid}/messages`, { text })).status, 200);
  await t.waitFor(() => S(sid).runs.length > n && S(sid).runs.at(-1)?.endedAt && idle(sid), 20000, '보통 실행 끝');
  return since(from).filter((l) => l.args);
}
// 에이전트 하나와의 보통 대화 한 번 → 그 실행의 가짜 CLI 기록
async function plainRun(agentId, text = '찾아 줘') {
  const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId })).json;
  return say(s.id, text);
}

test('1. 웹 도구 호출 세기(순수 함수): 제공자가 붙인 언어 무관 표시(web)나 CLI 가 준 원래 이름으로, 성공(done)으로 끝난 호출만 센다(거부·실패·안 끝남·중지는 빼고, 하위 에이전트 것도)', () => {
  const tool = (name, status = 'done', web) => ({ kind: 'tool', name, status, ...(web ? { web: true } : {}) });
  assert.equal(webCalls([]), 0);
  assert.equal(webCalls([tool('Read'), tool('Bash'), tool('명령 실행'), { kind: 'text', name: 'WebSearch' }]), 0, '웹이 아닌 도구·도구가 아닌 블록');
  assert.equal(webCalls([tool('WebSearch'), tool('WebFetch'), tool('↳ WebFetch'), tool('google_web_search'), tool('web_fetch')]), 5, 'CLI 가 준 원래 이름(표시가 생기기 전 블록)');
  assert.equal(webCalls([tool('Web search', 'done', true), tool('网页搜索', 'done', true), tool('웹 검색', 'done', true)]), 3, '번역된 이름이 무엇이든 표시로 센다');
  assert.equal(webCalls([tool('웹 검색'), tool('Web search')]), 0, '번역된 이름만으로는 세지 않는다(화면 언어에 기대지 않는다)');
  assert.equal(webCalls([tool('WebSearch', 'error'), tool('Web search', 'error', true)]), 0, '거부·실패(오류)는 읽은 것이 아니다');
  assert.equal(webCalls([tool('WebSearch', 'running'), tool('Web search', 'running', true), tool('WebFetch', 'stopped', true)]), 0, '안 끝난·중지된 호출도 읽은 것이 아니다');
  assert.deepEqual(WEB_SEEN, ['claude', 'codex', 'gemini'], '웹 도구 기록을 보내는 CLI 만 판단한다');
});

test('2. 제공자 인자: webSearch 면 Codex 는 읽기 전용 샌드박스 그대로 web_search="live"(명령 네트워크는 안 연다), Claude 는 WebSearch·WebFetch 허용과 루프백 주소 WebFetch 거부. noWeb·strictRead 면 Codex 는 web_search="disabled", Claude 는 웹 도구 거부(막기가 이긴다)', async () => {
  await app();
  const cwd = fs.mkdtempSync(path.join(t.root, 'work-'));
  const settings = t.app.store.settings;
  const codex = async (extra) => {
    const from = mark();
    const r = await PROVIDERS.codex.run({ agent: { permission: 'plan', model: 'gpt-6.1-sol' }, prompt: '조사', cwd, settings, ...extra }, () => {}).done;
    assert.ok(!r.error, r.error);
    return since(from).find((l) => l.cli === 'codex').args;
  };
  const claude = async (extra) => {
    const from = mark();
    const r = await PROVIDERS.claude.run({ agent: { permission: 'plan', model: 'sonnet' }, prompt: '조사', cwd, settings, tmpDir: t.app.dirs.tmp, ...extra }, () => {}).done;
    assert.ok(!r.error, r.error);
    return since(from).find((l) => l.cli === 'claude' && l.args).args;
  };
  const on = await codex({ webSearch: true });
  assert.ok(codexWeb(on) && !codexOff(on) && on[on.indexOf('web_search="live"') - 1] === '-c', on.join(' '));
  assert.ok(on.includes('sandbox_mode="read-only"') && !on.includes('--dangerously-bypass-approvals-and-sandbox'), '읽기 전용 샌드박스는 그대로');
  assert.ok(!on.includes('--search') && !on.some((a) => /network_access/.test(a)), '명령의 네트워크를 여는 설정은 없다');
  const plain = await codex({});
  assert.ok(!codexWeb(plain) && !codexOff(plain), `없으면 사용자 설정 그대로 ${plain.join(' ')}`);
  for (const extra of [{ webSearch: true, noWeb: true }, { webSearch: true, strictRead: true }, { noWeb: true }, { strictRead: true }]) {
    const a = await codex(extra);
    assert.ok(!codexWeb(a) && codexOff(a) && a[a.indexOf('web_search="disabled"') - 1] === '-c', `${JSON.stringify(extra)} ${a.join(' ')}`);
  }
  const con = await claude({ webSearch: true });
  assert.ok(claudeWeb(con) && con[con.indexOf('--permission-mode') + 1] === 'plan', con.join(' '));
  assert.ok(!flagVals(con, '--disallowedTools').includes('WebSearch') && !flagVals(con, '--disallowedTools').includes('WebFetch'));
  assert.deepEqual(flagVals(con, '--disallowedTools').filter((x) => x.startsWith('WebFetch(')), LOOPBACK, '이 컴퓨터 자신(루프백)의 웹 가져오기는 거부');
  const cplain = await claude({});
  assert.ok(!claudeWeb(cplain) && !cplain.some((x) => x.startsWith('WebFetch(')), '없으면 지금 그대로');
  for (const extra of [{ webSearch: true, noWeb: true }, { webSearch: true, strictRead: true }]) {
    const a = await claude(extra);
    assert.ok(!claudeWeb(a) && flagVals(a, '--disallowedTools').includes('WebSearch') && flagVals(a, '--disallowedTools').includes('WebFetch'), `${JSON.stringify(extra)} ${a.join(' ')}`);
    assert.ok(!a.some((x) => x.startsWith('WebFetch(')), '웹 도구를 통째로 막으면 루프백 규칙은 필요 없다');
  }
});

test('3. 목표의 조사: 훑어보기·조사 차례에만 웹 검색이 붙는다. 웹 도구를 안 쓰거나 검색이 실패·거부된 조사 답은 카드·진행 기록에 "웹을 읽지 못했어"와 거부·실패 수. 블록이 잘려도 메시지의 웹 호출 수로 판단한다', async () => {
  await app();
  const reg = t.app.providers;
  const keep = { detected: reg.detected, modelCache: reg.modelCache };
  reg.detected = { ...(reg.detected || {}), claude: { installed: true, loggedIn: true }, codex: { installed: true, loggedIn: true } };
  reg.modelCache = { ...(reg.modelCache || {}), claude: { at: Date.now(), version: '', list: [{ id: 'opus', label: 'Opus', tier: 'top' }, { id: 'sonnet', label: 'Sonnet', tier: 'balanced' }] }, codex: { at: Date.now(), version: '', list: [{ id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', tier: 'balanced', efforts: ['low', 'medium', 'high'] }] } };
  try {
    // 팀 순서상 첫 팀원(웹클로드조사)이 검수자·훑어보기 담당. 질문 q1·q3 은 웹클로드조사, q2 는 웹코덱스조사
    const cr = await mk('웹클로드조사', '조사');
    const xr = await mk('웹코덱스조사', '조사', { provider: 'codex', model: 'gpt-6.1-sol' });
    const a = await mk('웹분석', '분석');
    const b = await mk('웹빌드', '빌드', { provider: 'codex', model: 'gpt-6.1-sol' });
    const tm = await mkTeam('웹팀', [{ label: '조사', agentIds: [cr.id, xr.id] }, { label: '분석', agentIds: [a.id] }, { label: '빌드', agentIds: [b.id] }]);
    const cl = PROVIDERS.claude.label;
    const cx = PROVIDERS.codex.label;
    const noteOf = (sid) => S(sid).messages.find((m) => m.id === S(sid).mission.research.noteMsgId);
    const webLines = (sid) => S(sid).mission.log.filter((x) => x.text.startsWith('이 AI는 이 실행에서 웹을 읽지 못했어'));
    let from = mark();
    const sid = await goal(tm.id);
    await done(sid);
    assert.equal(S(sid).mission.status, 'done');
    const L = since(from);
    const codexOf = (re) => L.filter((l) => l.cli === 'codex' && re.test(l.prompt || ''));
    const xq = codexOf(/^\[조사 — 질문 2\/3\]$/m);
    assert.equal(xq.length, 1);
    assert.ok(codexWeb(xq[0].args) && xq[0].args.includes('sandbox_mode="read-only"'), xq[0].args.join(' '));
    const xWork = codexOf(/"조사"를 네가 맡았어/);
    const bWork = codexOf(/"빌드"를 네가 맡았어/);
    assert.ok(xWork.length === 1 && bWork.length === 1 && !codexWeb(xWork[0].args) && !codexWeb(bWork[0].args), '일 단계(자기 권한 실행)에는 안 붙는다: 조사 역할·읽기 전용이어도');
    const P = claudeProcs(from);
    const research = P.filter((p) => /^\[조사 (전 훑어보기|— 질문 [13]\/3)\]$/m.test(p.text));
    assert.equal(research.length, 3, '훑어보기 1 + 조사 2');
    assert.ok(research.every((p) => claudeWeb(p.args) && p.args[p.args.indexOf('--permission-mode') + 1] === 'plan'), JSON.stringify(research.map((p) => p.args)));
    const others = P.filter((p) => !research.includes(p));
    assert.ok(others.some((p) => /^\[조사 질문 뽑기\]$/m.test(p.text)) && others.some((p) => p.text.includes('[기준 판정 — ')) && others.some((p) => /^\[완주 정리\]$/m.test(p.text)) && others.some((p) => p.text.includes('"조사"를 네가 맡았어')));
    assert.ok(others.every((p) => !claudeWeb(p.args)), JSON.stringify(others.filter((p) => claudeWeb(p.args)).map((p) => p.text.slice(0, 40))));
    // 조사 노트: 가짜 Codex 는 웹 검색을 안 쓰고(q2), 가짜 Claude 는 첫 차례에 WebSearch 를 쓴다(훑어보기·q1·q3)
    const card = noteOf(sid);
    assert.deepEqual(card.questions.map((q) => [q.id, !!q.noWebRead]), [['q1', false], ['q2', true], ['q3', false]]);
    assert.deepEqual(card.noWebRead, [{ id: 'q2', name: xr.name, ai: cx, errors: 0 }]);
    assert.equal(card.missing, 0, '"확인 못 함" 수에는 넣지 않는다(답은 왔다)');
    const lines = webLines(sid);
    assert.deepEqual(lines.map((x) => x.text), [`이 AI는 이 실행에서 웹을 읽지 못했어(성공한 웹 검색·가져오기 0번): q2 ${xr.name}(${cx})`]);
    assert.equal(lines[0].msgId, card.id, '그 줄은 조사 노트 카드로 이어진다');
    // Codex 가 웹 검색을 한 번이라도 성공하면 표시하지 않는다. 그 뒤 도구 블록이 300개를 넘어 웹 검색 블록이 잘려도(CODEXMANY) 메시지에 따로 센 수로 판단한다
    const sid2 = await goal(tm.id, 'CODEXWEB CODEXMANY');
    await done(sid2);
    const card2 = noteOf(sid2);
    assert.ok(card2.questions.every((q) => !q.noWebRead) && !card2.noWebRead, JSON.stringify(card2.questions));
    assert.equal(webLines(sid2).length, 0);
    const q2m = S(sid2).messages.find((m) => m.role === 'agent' && m.prep?.qid === 'q2');
    assert.deepEqual(q2m.web, { done: 1, error: 0 }, '메시지에 따로 센 웹 호출 수');
    assert.ok(q2m.blocks.length <= 300 && !q2m.blocks.some((x) => x.web) && webCalls(q2m.blocks) === 0, `앞쪽 블록(웹 검색)은 잘렸다: ${q2m.blocks.length}`);
    // 모델 목록 캐시가 Lite 라고 한 모델의 검색이 결과 없이 끝나면(검색 주소를 지원하지 않는 제공자 등) 실패라 0번 → 표시하고, 실패 1번을 적는다. 실행 자체는 끝까지 간다
    const cacheFile = path.join(process.env.CODEX_HOME, 'models_cache.json');
    fs.mkdirSync(process.env.CODEX_HOME, { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify({ models: [{ slug: 'gpt-6.1-sol', use_responses_lite: true }] }));
    try {
      const sid3 = await goal(tm.id, 'CODEXWEBFAIL');
      await done(sid3);
      assert.equal(S(sid3).mission.status, 'done');
      assert.deepEqual(noteOf(sid3).noWebRead, [{ id: 'q2', name: xr.name, ai: cx, errors: 1 }]);
      const q2 = S(sid3).messages.find((m) => m.role === 'agent' && m.prep?.qid === 'q2');
      assert.ok(q2.blocks.some((x) => x.kind === 'tool' && x.name === '웹 검색' && x.web && x.status === 'error') && webCalls(q2.blocks) === 0, JSON.stringify(q2.blocks));
      assert.deepEqual(q2.web, { done: 0, error: 1 });
      assert.deepEqual(webLines(sid3).map((x) => x.text), [`이 AI는 이 실행에서 웹을 읽지 못했어(성공한 웹 검색·가져오기 0번): q2 ${xr.name}(${cx} · 거부·실패 1번)`]);
    } finally { fs.rmSync(cacheFile, { force: true }); }
    // Claude 의 웹 검색이 거부되면(WEBDENY: 오류 결과) 훑어보기·q1·q3 도 "웹 못 읽음"이고 거부·실패 1번씩. q2(Codex, 웹 안 씀)는 0번
    const sid4 = await goal(tm.id, 'WEBDENY');
    await done(sid4);
    assert.deepEqual(noteOf(sid4).noWebRead, [{ id: 'scan', name: cr.name, ai: cl, errors: 1 }, { id: 'q1', name: cr.name, ai: cl, errors: 1 }, { id: 'q2', name: xr.name, ai: cx, errors: 0 }, { id: 'q3', name: cr.name, ai: cl, errors: 1 }]);
    assert.deepEqual(noteOf(sid4).questions.map((q) => !!q.noWebRead), [true, true, true]);
    assert.deepEqual(webLines(sid4).map((x) => x.text), [`이 AI는 이 실행에서 웹을 읽지 못했어(성공한 웹 검색·가져오기 0번): 훑어보기 ${cr.name}(${cl} · 거부·실패 1번), q1 ${cr.name}(${cl} · 거부·실패 1번), q2 ${xr.name}(${cx}), q3 ${cr.name}(${cl} · 거부·실패 1번)`]);
  } finally { Object.assign(reg, keep); }
});

test('4. 보통 실행: 조사 역할이면서 저장된 권한이 읽기 전용·기본일 때만 붙고(시스템 지시는 그대로, 웹으로도 찾으라는 줄은 앞머리에), 이어 가는 대화(exec resume)에도 붙는다. 수정 허용·조사가 아닌 역할·인수인계 메모·방 실행에는 안 붙고, 설정을 끄면 어디에도 안 붙는다', async () => {
  await app();
  const xPlan = await mk('보통코덱스조사', '조사', { provider: 'codex', model: 'gpt-6.1-sol' });
  const xDefault = await mk('기본코덱스조사', '리서치', { provider: 'codex', model: 'gpt-6.1-sol', permission: 'default' });
  const xEdit = await mk('수정코덱스조사', '조사', { provider: 'codex', model: 'gpt-6.1-sol', permission: 'edit' });
  const xOther = await mk('보통코덱스분석', '분석', { provider: 'codex', model: 'gpt-6.1-sol' });
  const run = async (ag) => (await plainRun(ag.id)).find((l) => l.cli === 'codex');
  // 웹 줄은 호출마다 달라지는 지시라 앞머리에 붙고(결정 0023), 시스템 지시의 읽기 전용 문장은 그대로다(같은 에이전트의 지시가 호출마다 같게)
  const WEB_LINE = '권한: 이번 실행에서는 웹 검색·웹 가져오기를 쓸 수 있어. 지시에 적힌 권한 문장보다 이 줄이 우선이야.';
  const OLD_NOTE = '받은 자료와 네 지식으로 답해';
  const p = await run(xPlan);
  assert.ok(codexWeb(p.args) && p.args.includes('sandbox_mode="read-only"'), p.args.join(' '));
  assert.ok(p.prompt.includes(WEB_LINE) && p.prompt.includes(OLD_NOTE), '웹이 켜진 실행: 앞머리의 웹 줄, 시스템 지시의 권한 문장은 그대로');
  assert.ok(codexWeb((await run(xDefault)).args), '기본 권한도');
  assert.ok(!codexWeb((await run(xEdit)).args), '수정 허용이면 안 붙는다');
  const other = await run(xOther);
  assert.ok(!codexWeb(other.args) && other.prompt.includes(OLD_NOTE) && !other.prompt.includes(WEB_LINE), '조사 역할이 아니면 인자도 웹 줄도 없다');
  const cr = await mk('보통클로드조사', '조사');
  const normal = (await plainRun(cr.id)).find((l) => l.cli === 'claude').args;
  assert.ok(claudeWeb(normal), normal.join(' '));
  // 같은 세션의 두 번째 말(exec resume)에도 같은 인자
  const s1 = (await t.api('POST', '/api/sessions', { teamId: null, agentId: xPlan.id })).json;
  const codexSay = async (sid, text) => (await say(sid, text)).find((l) => l.cli === 'codex');
  const resumed = (l) => l.args[0] === 'exec' && l.args[1] === 'resume';
  const f1 = await codexSay(s1.id, '찾아 줘');
  const f2 = await codexSay(s1.id, '더 찾아 줘');
  const [first, second] = [f1.args, f2.args];
  assert.ok(codexWeb(first) && first[1] !== 'resume' && f1.prompt.includes(WEB_LINE), first.join(' '));
  assert.ok(resumed(f2) && codexWeb(second) && second.includes('sandbox_mode="read-only"'), second.join(' '));
  assert.ok(!f2.prompt.includes(WEB_LINE), '그 줄을 받은 대화에는 다시 붙이지 않는다');
  // 웹 줄을 못 받은 채 이어 가는 대화(설정을 꺼 둔 동안 시작)는 다시 켜졌을 때 한 번 받고, 꺼진 호출을 거치면 그 기록을 지워 다시 켜질 때 또 받는다
  const s2 = (await t.api('POST', '/api/sessions', { teamId: null, agentId: xPlan.id })).json;
  const turn = async (on, text) => {
    assert.equal((await t.api('PUT', '/api/settings', { researchWeb: on })).status, 200);
    try { return await codexSay(s2.id, text); } finally { await t.api('PUT', '/api/settings', { researchWeb: true }); }
  };
  const w = [await turn(false, '하나'), await turn(true, '둘'), await turn(true, '셋'), await turn(false, '넷'), await turn(true, '다섯')];
  assert.deepEqual(w.map((l) => [resumed(l), codexWeb(l.args), l.prompt.includes(WEB_LINE)]),
    [[false, false, false], [true, true, true], [true, true, false], [true, false, false], [true, true, true]]);
  // 인수인계 메모(정해진 요청)를 쓰는 실행에는 안 붙는다
  const n = S(s1.id).runs.length;
  let from = mark();
  const h = await t.api('POST', `/api/sessions/${s1.id}/handoff`, { agentId: xPlan.id });
  assert.equal(h.status, 200, h.text);
  await t.waitFor(() => S(s1.id).runs.length > n && S(s1.id).runs.at(-1)?.endedAt && idle(s1.id), 20000, '인수인계 메모 끝');
  const memo = since(from).filter((l) => l.cli === 'codex' && l.args);
  assert.ok(memo.length === 1 && !codexWeb(memo[0].args), JSON.stringify(memo.map((l) => l.args)));
  assert.ok(S(s1.id).messages.some((m) => m.role === 'agent' && m.handoff), '메모가 남았다');
  // 방 실행(결정 0035): 같은 조사 에이전트라도 웹 도구 허용이 없고 막기만 있다
  const room = (await t.api('POST', '/api/rooms', { name: '웹 막기 방' })).json;
  from = mark();
  const press = await t.api('POST', `/api/rooms/${room.id}/reply`, { agentId: cr.id });
  assert.equal(press.status, 200, press.text);
  await t.waitFor(() => { const v = t.app.rooms.view(room.id); return !v.run && v.lastRun; }, 20000, '방 실행 끝');
  const args = since(from).find((l) => l.cli === 'claude' && l.args).args;
  assert.ok(!claudeWeb(args) && flagVals(args, '--disallowedTools').includes('WebFetch') && flagVals(args, '--disallowedTools').includes('WebSearch'), args.join(' '));
  // 설정 "조사 차례 웹 검색"을 끄면 조사 역할·읽기 전용이어도 인자도 웹 줄도 없다
  assert.equal(t.app.store.settings.researchWeb, true, '기본은 켬');
  assert.equal((await t.api('PUT', '/api/settings', { researchWeb: false })).status, 200);
  try {
    assert.equal(t.app.store.settings.researchWeb, false);
    const q = await run(xPlan);
    assert.ok(!codexWeb(q.args) && !codexOff(q.args) && q.prompt.includes(OLD_NOTE) && !q.prompt.includes(WEB_LINE), q.args.join(' '));
    const c = (await plainRun(cr.id)).find((l) => l.cli === 'claude').args;
    assert.ok(!claudeWeb(c) && !c.some((x) => x.startsWith('WebFetch(')), c.join(' '));
  } finally { await t.api('PUT', '/api/settings', { researchWeb: true }); }
  assert.equal(t.app.store.settings.researchWeb, true);
});

test('5. 회의 중 조사(목표 밖 회의): 조사 담당의 저장된 권한대로 도니까 수정 허용이면 안 붙고, 읽기 전용이면 붙는다. 회의의 다른 차례(진행·참석)에는 안 붙는다', async () => {
  await app();
  const r = await mk('회의웹조사', '조사', { permission: 'edit' });
  const c1 = await mk('회의웹진행', '분석');
  const c2 = await mk('회의웹참석', '정리');
  const tm = await mkTeam('회의웹팀', [{ label: '조사', agentIds: [r.id] }, { label: '회의', agentIds: [c1.id, c2.id], meeting: { rounds: 2, chairId: c1.id } }]);
  const meeting = async () => {
    const s = (await t.api('POST', '/api/sessions', { teamId: tm.id })).json;
    const from = mark();
    await t.api('POST', `/api/sessions/${s.id}/messages`, { text: 'CHECKME 회의해 줘' });
    await t.waitFor(() => idle(s.id) && S(s.id).runs.at(-1)?.endedAt, 30000, '보통 회의 끝');
    const P = claudeProcs(from);
    const check = P.filter((p) => p.text.includes('회의에서 나온 질문 하나를 도구로 찾아서 답해'));
    const rest = P.filter((p) => !check.includes(p));
    assert.ok(check.length >= 1 && rest.some((p) => p.text.includes('[회의 — ')) && rest.some((p) => p.text.includes('"조사"를 네가 맡았어')));
    return { check, rest };
  };
  const edit = await meeting();
  assert.ok(edit.check.every((p) => !claudeWeb(p.args) && p.args[p.args.indexOf('--permission-mode') + 1] !== 'plan'), `수정 허용으로 도는 조사 차례 ${JSON.stringify(edit.check.map((p) => p.args))}`);
  assert.ok(edit.rest.every((p) => !claudeWeb(p.args)));
  assert.equal((await t.api('PUT', `/api/agents/${r.id}`, { ...r, permission: 'plan' })).status, 200);
  const plan = await meeting();
  assert.ok(plan.check.every((p) => claudeWeb(p.args)), JSON.stringify(plan.check.map((p) => p.args)));
  // 그 사람의 팀 단계 실행은 목표 밖 보통 실행이라 보통 실행 규칙대로(조사 역할·읽기 전용이면 붙는다). 진행·참석의 회의 차례에는 안 붙는다
  const stage = plan.rest.filter((p) => p.text.includes('"조사"를 네가 맡았어'));
  assert.ok(stage.length >= 1 && stage.every((p) => claudeWeb(p.args)));
  assert.ok(plan.rest.filter((p) => !stage.includes(p)).every((p) => !claudeWeb(p.args)), JSON.stringify(plan.rest.filter((p) => !stage.includes(p) && claudeWeb(p.args)).map((p) => p.text.slice(0, 40))));
});

test('6. Codex 기본 제공자: 탐지 때 배경에서 계정 폴더를 작업 폴더로 codex doctor --json --network-only 를 읽는다. 읽으면 다시 안 읽고, 못 읽으면 다음 탐지에서 다시. 직접 정의한 제공자면 조사 차례에만(이어 가는 대화 포함) 그 제공자의 검색 주소 지원을 켠다', async () => {
  await app();
  // 보고서 읽기(순수 함수): config.load 칸의 "model provider" 값. 못 읽으면 null(다시 읽기), 읽었으면 { id }(TOML 키로 안전한 글자·64자 이하만, 내장·예약 id 는 null)
  const rep = (v) => JSON.stringify({ schemaVersion: 1, checks: { 'config.load': { id: 'config.load', status: 'ok', details: { 'model provider': v } } } }, null, 2);
  assert.deepEqual(doctorProvider(rep('my-gateway_2')), { id: 'my-gateway_2' });
  assert.deepEqual(doctorProvider(`경고 한 줄\n${rep('my-gateway')}\n`), { id: 'my-gateway' }, 'JSON 앞뒤의 다른 글은 무시');
  for (const v of ['openai', 'amazon-bedrock', 'amazon-bedrock-runtime', 'gcp', 'ollama', 'lmstudio', 'ollama-chat', '<redacted>', 'a.b', 'a b', 'a"b', 'a]b', '', 'x'.repeat(65)]) assert.deepEqual(doctorProvider(rep(v)), { id: null }, `읽었지만 덮어쓸 수 없는 값 ${JSON.stringify(v)}`);
  for (const v of [['a', 'b'], 7, null]) assert.equal(doctorProvider(rep(v)), null, `값이 글이 아니면 못 읽은 것 ${JSON.stringify(v)}`);
  for (const out of ['', '시간 초과', '{', '{}', JSON.stringify({ checks: { 'config.load': { details: {} } } })]) assert.equal(doctorProvider(out), null, out);
  // 계정(폴더)마다 따로: 가짜 codex 의 doctor 는 그 계정 폴더 config.toml 의 model_provider 줄을 낸다
  const cwd = fs.mkdtempSync(path.join(t.root, 'work-'));
  const settings = t.app.store.settings;
  const account = (id, provider) => {
    const home = fs.mkdtempSync(path.join(t.root, 'cx-'));
    if (provider) fs.writeFileSync(path.join(home, 'config.toml'), `model_provider = "${provider}"\n`);
    return { p: makeCodex({ id, name: id, home }), home };
  };
  const argsOf = async (p, extra) => {
    const from = mark();
    const r = await p.run({ agent: { permission: 'plan', model: 'gpt-6.1-sol' }, prompt: '조사', cwd, settings, ...extra }, () => {}).done;
    assert.ok(!r.error, r.error);
    return since(from).find((l) => l.cli === 'codex').args;
  };
  const standalone = (args) => args.filter((a) => a.includes('supports_standalone_web_search'));
  const doctors = (from) => since(from).filter((l) => l.cli === 'codex' && l.args[0] === 'doctor');
  const { p: custom, home: customHome } = account('codex-gw', 'my-gateway');
  assert.equal(custom.providerRead, null, '탐지 전에는 띄우지 않는다');
  assert.deepEqual(standalone(await argsOf(custom, { webSearch: true })), [], '아직 모르면 web_search="live" 만');
  let from = mark();
  assert.equal((await custom.detect(settings)).installed, true);
  await custom.providerRead;
  await custom.detect(settings);
  await custom.providerRead;
  assert.deepEqual(doctors(from).map((l) => l.args), [['doctor', '--json', '--network-only']], '읽었으면 계정마다 한 번');
  assert.equal(real(doctors(from)[0].cwd), real(customHome), '작업 폴더는 그 계정 폴더(앱 서버 폴더의 프로젝트 설정이 끼지 않게)');
  const on = await argsOf(custom, { webSearch: true });
  assert.ok(codexWeb(on) && on.includes('sandbox_mode="read-only"'), on.join(' '));
  assert.deepEqual(standalone(on), ['model_providers.my-gateway.supports_standalone_web_search=true']);
  assert.equal(on[on.indexOf(standalone(on)[0]) - 1], '-c');
  const resumed = await argsOf(custom, { webSearch: true, resumeId: 'codex-thread-old' });
  assert.ok(resumed.slice(0, 3).join(' ') === 'exec resume codex-thread-old' && codexWeb(resumed) && standalone(resumed).length === 1, `이어 가는 대화에도 ${resumed.join(' ')}`);
  for (const extra of [{}, { webSearch: true, noWeb: true }, { webSearch: true, strictRead: true }]) assert.deepEqual(standalone(await argsOf(custom, extra)), [], JSON.stringify(extra));
  // 내장 openai(설정 없음)·예약 id 계정은 안 붙이고, 다른 계정의 결과가 기본 계정에 섞이지 않는다
  for (const [id, provider] of [['codex-plain', null], ['codex-ollama', 'ollama']]) {
    const { p } = account(id, provider);
    await p.detect(settings);
    await p.providerRead;
    const a = await argsOf(p, { webSearch: true });
    assert.ok(codexWeb(a) && !standalone(a).length, `${id} ${a.join(' ')}`);
  }
  assert.deepEqual(standalone(await argsOf(PROVIDERS.codex, { webSearch: true })), []);
  // doctor 가 보고서를 못 내면(설정 읽기 실패 흉내 DOCTORFAIL) 모르는 채로 두고, 다음 탐지에서 다시 읽는다. 읽은 뒤에는 다시 안 읽는다
  const { p: flaky, home: flakyHome } = account('codex-flaky', null);
  fs.writeFileSync(path.join(flakyHome, 'config.toml'), '# DOCTORFAIL\nmodel_provider = "flaky-gw"\n');
  from = mark();
  await flaky.detect(settings);
  await flaky.providerRead;
  assert.equal(flaky.providerRead, null, '못 읽었으면 다음 탐지에서 다시');
  assert.deepEqual(standalone(await argsOf(flaky, { webSearch: true })), [], '모르는 동안은 안 붙인다');
  fs.writeFileSync(path.join(flakyHome, 'config.toml'), 'model_provider = "flaky-gw"\n');
  await flaky.detect(settings);
  await flaky.providerRead;
  await flaky.detect(settings);
  await flaky.providerRead;
  assert.equal(doctors(from).length, 2, '실패 1번 + 다시 읽기 1번(읽은 뒤 세 번째 탐지는 안 읽는다)');
  assert.deepEqual(standalone(await argsOf(flaky, { webSearch: true })), ['model_providers.flaky-gw.supports_standalone_web_search=true']);
});

test('7. Codex 웹 검색 완료 판정: 결과 목록이 있으면 읽은 것, 결과 없이 끝나면 모델 목록 캐시가 Lite 라고 한 모델에서만 실패(서버 쪽 검색은 성공해도 결과가 없다). 모르면 예전처럼 읽은 것', async () => {
  await app();
  const cwd = fs.mkdtempSync(path.join(t.root, 'work-'));
  const settings = t.app.store.settings;
  const web = async (prompt, model) => {
    const ev = [];
    const r = await PROVIDERS.codex.run({ agent: { permission: 'plan', model }, prompt, cwd, settings, webSearch: true }, (e) => ev.push(e)).done;
    assert.ok(!r.error, r.error);
    return ev.filter((e) => e.type === 'tool' && e.name === '웹 검색').map((e) => e.status);
  };
  const cacheFile = path.join(process.env.CODEX_HOME, 'models_cache.json');
  fs.mkdirSync(process.env.CODEX_HOME, { recursive: true });
  fs.rmSync(cacheFile, { force: true });
  assert.deepEqual(await web('CODEXWEBFAIL', 'gpt-6.1-sol'), ['running', 'done'], '캐시가 없으면 모름');
  fs.writeFileSync(cacheFile, JSON.stringify({ models: [{ slug: 'gpt-6.1-sol', use_responses_lite: true }, { slug: 'gpt-5.5', use_responses_lite: false }, { slug: 'gpt-old' }] }));
  try {
    assert.deepEqual([liteModel('gpt-6.1-sol'), liteModel('gpt-5.5'), liteModel('gpt-old'), liteModel('없는-모델'), liteModel('')], [true, false, false, false, false]);
    assert.deepEqual(await web('CODEXWEBFAIL', 'gpt-6.1-sol'), ['running', 'error'], 'Lite 모델의 결과 없는 완료 = 실패');
    assert.deepEqual(await web('CODEXWEB', 'gpt-6.1-sol'), ['running', 'done'], '결과 목록이 있으면 읽은 것');
    assert.deepEqual(await web('CODEXWEBFAIL', 'gpt-5.5'), ['running', 'done'], 'Lite 가 아닌 모델(서버 쪽 검색)은 결과가 없어도 읽은 것');
    assert.deepEqual(await web('CODEXWEBFAIL', ''), ['running', 'done'], '모델을 안 정하면 모름');
  } finally { fs.rmSync(cacheFile, { force: true }); }
});

test('8. 영어 화면에서 돈 실행: 도구 이름은 번역돼도(Web search) 제공자가 붙인 표시(web)와 메시지의 웹 호출 수(msg.web)가 남아, 한국어 화면에서 다시 세도 같다', async () => {
  await app();
  const x = await mk('영어코덱스조사', '조사', { provider: 'codex', model: 'gpt-6.1-sol' });
  const settings = t.app.store.settings;
  const was = settings.lang;
  let sid;
  settings.lang = 'en';
  try {
    sid = (await t.api('POST', '/api/sessions', { teamId: null, agentId: x.id })).json.id;
    const args = (await say(sid, 'CODEXWEB find it')).find((l) => l.cli === 'codex').args;
    assert.ok(codexWeb(args), args.join(' '));
  } finally { settings.lang = was; }
  const m = S(sid).messages.findLast((y) => y.role === 'agent');
  const b = m.blocks.find((y) => y.web);
  assert.ok(b && b.name === 'Web search' && b.status === 'done', JSON.stringify(m.blocks));
  assert.deepEqual(m.web, { done: 1, error: 0 });
  assert.equal(webCalls(m.blocks), 1, '한국어 화면에서 세도 1번(번역된 이름이 아니라 표시로 센다)');
});
