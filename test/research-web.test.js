// 조사 차례의 웹 검색(결정 0017 개정): 목표의 훑어보기·조사 차례, 회의 중 조사, 저장된 권한이 읽기 전용·기본인 조사 역할 에이전트의 보통 실행에만
// Codex 는 -c web_search="live"(읽기 전용 샌드박스는 그대로), Claude 는 --allowedTools WebSearch WebFetch 가 붙는다. 바깥 글을 읽는 실행(noWeb)·방 실행·일 단계·일 카드에는 붙지 않는다.
// 조사 노트 카드와 진행 기록은 오류 없이 끝난 웹 도구 호출이 0번인 답을 "이 AI는 이 실행에서 웹을 읽지 못했어"로 알린다(가짜 CLI, 실제 AI 사용량 0).
// Codex 의 기본 제공자가 사용자가 직접 정의한 것이면(탐지 때 codex doctor --json 으로 읽은 id) 그 제공자의 검색 주소 지원도 켠다. Lite 모델의 결과 없는 검색 완료는 실패로 센다
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bindLang } from '../server/i18n.js';
import { PROVIDERS } from '../server/providers/index.js';
import { makeCodex, customProviderId, liteModel } from '../server/providers/codex.js';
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
// 붙는 인자: Codex 의 실시간 웹 검색, Claude 의 웹 도구 허용
const codexWeb = (args) => args.includes('web_search="live"');
const claudeWeb = (args) => args.join(' ').includes('--allowedTools WebSearch WebFetch');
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
// 에이전트 하나와의 보통 대화 한 번 → 그 실행의 가짜 CLI 기록
async function plainRun(agentId, text = '찾아 줘') {
  const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId })).json;
  const from = mark();
  assert.equal((await t.api('POST', `/api/sessions/${s.id}/messages`, { text })).status, 200);
  await t.waitFor(() => S(s.id)?.runs.at(-1)?.endedAt && idle(s.id), 20000, '보통 실행 끝');
  return since(from).filter((l) => l.args);
}

test('1. 웹 도구 호출 세기(순수 함수): Claude·Gemini·Codex 의 웹 검색·가져오기만, 오류로 끝난 호출(거부)은 빼고, 하위 에이전트 것도 센다', () => {
  const tool = (name, status = 'done') => ({ kind: 'tool', name, status });
  assert.equal(webCalls([]), 0);
  assert.equal(webCalls([tool('Read'), tool('Bash'), tool('명령 실행'), { kind: 'text', name: 'WebSearch' }]), 0, '웹이 아닌 도구·도구가 아닌 블록');
  assert.equal(webCalls([tool('WebSearch'), tool('WebFetch'), tool('↳ WebFetch'), tool('google_web_search'), tool('web_fetch'), tool('웹 검색')]), 6);
  assert.equal(webCalls([tool('WebSearch', 'error'), tool('WebFetch', 'error')]), 0, '거부된 호출(오류)은 읽은 것이 아니다');
  assert.equal(webCalls([tool('WebSearch', 'running')]), 1, '끝나지 않은 호출도 시도한 것으로 센다');
  assert.deepEqual(WEB_SEEN, ['claude', 'codex', 'gemini'], '웹 도구 기록을 보내는 CLI 만 판단한다');
});

test('2. 제공자 인자: webSearch 면 Codex 는 읽기 전용 샌드박스 그대로 web_search="live"(명령 네트워크는 안 연다), Claude 는 WebSearch·WebFetch 허용. noWeb·strictRead 와 같이 오면 막기가 이긴다', async () => {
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
  assert.ok(codexWeb(on) && on[on.indexOf('web_search="live"') - 1] === '-c', on.join(' '));
  assert.ok(on.includes('sandbox_mode="read-only"') && !on.includes('--dangerously-bypass-approvals-and-sandbox'), '읽기 전용 샌드박스는 그대로');
  assert.ok(!on.includes('--search') && !on.some((a) => /network_access/.test(a)), '명령의 네트워크를 여는 설정은 없다');
  for (const extra of [{}, { webSearch: true, noWeb: true }, { webSearch: true, strictRead: true }]) assert.ok(!codexWeb(await codex(extra)), JSON.stringify(extra));
  const con = await claude({ webSearch: true });
  assert.ok(claudeWeb(con) && con[con.indexOf('--permission-mode') + 1] === 'plan', con.join(' '));
  assert.ok(!flagVals(con, '--disallowedTools').includes('WebSearch'));
  assert.ok(!claudeWeb(await claude({})), '없으면 지금 그대로');
  for (const extra of [{ webSearch: true, noWeb: true }, { webSearch: true, strictRead: true }]) {
    const a = await claude(extra);
    assert.ok(!claudeWeb(a) && flagVals(a, '--disallowedTools').includes('WebSearch') && flagVals(a, '--disallowedTools').includes('WebFetch'), `${JSON.stringify(extra)} ${a.join(' ')}`);
  }
});

test('3. 목표의 조사: 훑어보기·조사 차례에만 웹 검색이 붙고 조사 질문·일 단계·기준 판정·진행자 정리에는 안 붙는다. 웹 도구를 안 쓰거나 검색이 실패한 Codex 조사 답은 카드·진행 기록에 "웹을 읽지 못했어"', async () => {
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
    const card = S(sid).messages.find((m) => m.id === S(sid).mission.research.noteMsgId);
    assert.deepEqual(card.questions.map((q) => [q.id, !!q.noWebRead]), [['q1', false], ['q2', true], ['q3', false]]);
    assert.deepEqual(card.noWebRead, [{ id: 'q2', name: xr.name, ai: PROVIDERS.codex.label }]);
    assert.equal(card.missing, 0, '"확인 못 함" 수에는 넣지 않는다(답은 왔다)');
    const lines = S(sid).mission.log.filter((x) => x.text.startsWith('이 AI는 이 실행에서 웹을 읽지 못했어'));
    assert.deepEqual(lines.map((x) => x.text), [`이 AI는 이 실행에서 웹을 읽지 못했어(웹 검색·가져오기 0번): q2 ${xr.name}(${PROVIDERS.codex.label})`]);
    assert.equal(lines[0].msgId, card.id, '그 줄은 조사 노트 카드로 이어진다');
    // Codex 가 웹 검색을 한 번이라도 쓰면 표시하지 않는다
    from = mark();
    const sid2 = await goal(tm.id, 'CODEXWEB');
    await done(sid2);
    const card2 = S(sid2).messages.find((m) => m.id === S(sid2).mission.research.noteMsgId);
    assert.ok(card2.questions.every((q) => !q.noWebRead) && !card2.noWebRead, JSON.stringify(card2.questions));
    assert.ok(!S(sid2).mission.log.some((x) => x.text.startsWith('이 AI는 이 실행에서 웹을 읽지 못했어')));
    assert.ok(S(sid2).messages.some((m) => m.role === 'agent' && m.prep?.qid === 'q2' && webCalls(m.blocks) === 1), 'Codex 의 web_search 항목이 웹 도구 블록으로 남는다');
    // 모델 목록 캐시가 Lite 라고 한 모델의 검색이 결과 없이 끝나면(검색 주소를 지원하지 않는 제공자 등) 실패 블록이라 0번 → 표시한다. 실행 자체는 끝까지 간다
    const cacheFile = path.join(process.env.CODEX_HOME, 'models_cache.json');
    fs.mkdirSync(process.env.CODEX_HOME, { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify({ models: [{ slug: 'gpt-6.1-sol', use_responses_lite: true }] }));
    try {
      const sid3 = await goal(tm.id, 'CODEXWEBFAIL');
      await done(sid3);
      assert.equal(S(sid3).mission.status, 'done');
      const card3 = S(sid3).messages.find((m) => m.id === S(sid3).mission.research.noteMsgId);
      assert.deepEqual(card3.noWebRead, [{ id: 'q2', name: xr.name, ai: PROVIDERS.codex.label }]);
      const q2 = S(sid3).messages.find((m) => m.role === 'agent' && m.prep?.qid === 'q2');
      assert.ok(q2.blocks.some((b) => b.kind === 'tool' && b.name === '웹 검색' && b.status === 'error') && webCalls(q2.blocks) === 0, JSON.stringify(q2.blocks));
    } finally { fs.rmSync(cacheFile, { force: true }); }
  } finally { Object.assign(reg, keep); }
});

test('4. 보통 실행: 조사 역할이면서 저장된 권한이 읽기 전용·기본일 때만 붙는다(수정 허용·조사가 아닌 역할은 안 붙음). 방 실행에는 안 붙고 웹 도구를 막는다', async () => {
  await app();
  const xPlan = await mk('보통코덱스조사', '조사', { provider: 'codex', model: 'gpt-6.1-sol' });
  const xDefault = await mk('기본코덱스조사', '리서치', { provider: 'codex', model: 'gpt-6.1-sol', permission: 'default' });
  const xEdit = await mk('수정코덱스조사', '조사', { provider: 'codex', model: 'gpt-6.1-sol', permission: 'edit' });
  const xOther = await mk('보통코덱스분석', '분석', { provider: 'codex', model: 'gpt-6.1-sol' });
  const run = async (ag) => (await plainRun(ag.id)).find((l) => l.cli === 'codex').args;
  const p = await run(xPlan);
  assert.ok(codexWeb(p) && p.includes('sandbox_mode="read-only"'), p.join(' '));
  assert.ok(codexWeb(await run(xDefault)), '기본 권한도');
  assert.ok(!codexWeb(await run(xEdit)), '수정 허용이면 안 붙는다');
  assert.ok(!codexWeb(await run(xOther)), '조사 역할이 아니면 안 붙는다');
  const cr = await mk('보통클로드조사', '조사');
  const normal = (await plainRun(cr.id)).find((l) => l.cli === 'claude').args;
  assert.ok(claudeWeb(normal), normal.join(' '));
  // 방 실행(결정 0035): 같은 조사 에이전트라도 웹 도구 허용이 없고 막기만 있다
  const room = (await t.api('POST', '/api/rooms', { name: '웹 막기 방' })).json;
  const from = mark();
  const press = await t.api('POST', `/api/rooms/${room.id}/reply`, { agentId: cr.id });
  assert.equal(press.status, 200, press.text);
  await t.waitFor(() => { const v = t.app.rooms.view(room.id); return !v.run && v.lastRun; }, 20000, '방 실행 끝');
  const args = since(from).find((l) => l.cli === 'claude' && l.args).args;
  assert.ok(!claudeWeb(args) && flagVals(args, '--disallowedTools').includes('WebFetch') && flagVals(args, '--disallowedTools').includes('WebSearch'), args.join(' '));
});

test('5. 회의 중 조사(목표 밖 회의도): 조사 담당의 권한이 수정 허용이어도 조사 차례에는 붙고, 회의의 다른 차례와 그 사람의 단계 실행에는 안 붙는다', async () => {
  await app();
  const r = await mk('회의웹조사', '조사', { permission: 'edit' });
  const c1 = await mk('회의웹진행', '분석');
  const c2 = await mk('회의웹참석', '정리');
  const tm = await mkTeam('회의웹팀', [{ label: '조사', agentIds: [r.id] }, { label: '회의', agentIds: [c1.id, c2.id], meeting: { rounds: 2, chairId: c1.id } }]);
  const s = (await t.api('POST', '/api/sessions', { teamId: tm.id })).json;
  const from = mark();
  await t.api('POST', `/api/sessions/${s.id}/messages`, { text: 'CHECKME 회의해 줘' });
  await t.waitFor(() => idle(s.id) && S(s.id).runs.at(-1)?.endedAt, 30000, '보통 회의 끝');
  const P = claudeProcs(from);
  const check = P.filter((p) => p.text.includes('회의에서 나온 질문 하나를 도구로 찾아서 답해'));
  assert.ok(check.length >= 1 && check.every((p) => claudeWeb(p.args)), JSON.stringify(check.map((p) => p.args)));
  const rest = P.filter((p) => !check.includes(p));
  assert.ok(rest.some((p) => p.text.includes('[회의 — ')) && rest.some((p) => p.text.includes('"조사"를 네가 맡았어')));
  assert.ok(rest.every((p) => !claudeWeb(p.args)), JSON.stringify(rest.filter((p) => claudeWeb(p.args)).map((p) => p.text.slice(0, 40))));
});

test('6. Codex 기본 제공자: 탐지 때 배경에서 codex doctor --json --network-only 를 계정마다 한 번 읽는다. 직접 정의한 제공자면 조사 차례에만 그 제공자의 검색 주소 지원을 켜고, 내장·예약·이상한 id 거나 모르면 안 붙인다', async () => {
  await app();
  // 보고서 읽기(순수 함수): config.load 칸의 "model provider" 값만, TOML 키로 안전한 글자·64자 이하만, 내장·예약 id 는 뺀다
  const rep = (v) => JSON.stringify({ schemaVersion: 1, checks: { 'config.load': { id: 'config.load', status: 'ok', details: { 'model provider': v } } } }, null, 2);
  assert.equal(customProviderId(rep('my-gateway_2')), 'my-gateway_2');
  assert.equal(customProviderId(`경고 한 줄\n${rep('my-gateway')}\n`), 'my-gateway', 'JSON 앞뒤의 다른 글은 무시');
  for (const v of ['openai', 'amazon-bedrock', 'amazon-bedrock-runtime', 'gcp', 'ollama', 'lmstudio', 'ollama-chat', '<redacted>', 'a.b', 'a b', 'a"b', 'a]b', '', 'x'.repeat(65), ['a', 'b'], 7, null]) assert.equal(customProviderId(rep(v)), null, JSON.stringify(v));
  for (const out of ['', '시간 초과', '{', '{}', JSON.stringify({ checks: { 'config.load': { details: {} } } })]) assert.equal(customProviderId(out), null, out);
  // 계정(폴더)마다 따로: 가짜 codex 의 doctor 는 그 계정 폴더 config.toml 의 model_provider 줄을 낸다
  const cwd = fs.mkdtempSync(path.join(t.root, 'work-'));
  const settings = t.app.store.settings;
  const account = (id, provider) => {
    const home = fs.mkdtempSync(path.join(t.root, 'cx-'));
    if (provider) fs.writeFileSync(path.join(home, 'config.toml'), `model_provider = "${provider}"\n`);
    return makeCodex({ id, name: id, home });
  };
  const argsOf = async (p, extra) => {
    const from = mark();
    const r = await p.run({ agent: { permission: 'plan', model: 'gpt-6.1-sol' }, prompt: '조사', cwd, settings, ...extra }, () => {}).done;
    assert.ok(!r.error, r.error);
    return since(from).find((l) => l.cli === 'codex').args;
  };
  const standalone = (args) => args.filter((a) => a.includes('supports_standalone_web_search'));
  const custom = account('codex-gw', 'my-gateway');
  assert.equal(custom.providerRead, null, '탐지 전에는 띄우지 않는다');
  assert.deepEqual(standalone(await argsOf(custom, { webSearch: true })), [], '아직 모르면 web_search="live" 만');
  const from = mark();
  assert.equal((await custom.detect(settings)).installed, true);
  await custom.providerRead;
  await custom.detect(settings);
  await custom.providerRead;
  assert.deepEqual(since(from).filter((l) => l.cli === 'codex' && l.args[0] === 'doctor').map((l) => l.args), [['doctor', '--json', '--network-only']], '계정마다 한 번');
  const on = await argsOf(custom, { webSearch: true });
  assert.ok(codexWeb(on) && on.includes('sandbox_mode="read-only"'), on.join(' '));
  assert.deepEqual(standalone(on), ['model_providers.my-gateway.supports_standalone_web_search=true']);
  assert.equal(on[on.indexOf(standalone(on)[0]) - 1], '-c');
  for (const extra of [{}, { webSearch: true, noWeb: true }, { webSearch: true, strictRead: true }]) assert.deepEqual(standalone(await argsOf(custom, extra)), [], JSON.stringify(extra));
  // 내장 openai(설정 없음)·예약 id 계정은 안 붙이고, 다른 계정의 결과가 기본 계정에 섞이지 않는다
  for (const [id, provider] of [['codex-plain', null], ['codex-ollama', 'ollama']]) {
    const p = account(id, provider);
    await p.detect(settings);
    await p.providerRead;
    const a = await argsOf(p, { webSearch: true });
    assert.ok(codexWeb(a) && !standalone(a).length, `${id} ${a.join(' ')}`);
  }
  assert.deepEqual(standalone(await argsOf(PROVIDERS.codex, { webSearch: true })), []);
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
