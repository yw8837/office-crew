#!/usr/bin/env node
// 목표 측정(npm run bench:meeting · npm run bench:models). 테스트 목록 밖, 손으로 돌린다.
//  meeting: 같은 과제를 목표 모드로 "준비 회의 없음"과 "준비 회의 있음"(결정 0017)으로 돌려 결과·사용량을 비교한다
//  models : 기획(진행자) 모델과 실행(개발) 모델을 큰/작은 모델로 바꾼 네 조합으로 같은 과제를 돌린다
// 기본은 가짜 CLI(test/fake-cli, 사용량 0, test/helpers.js 의 startTestApp: 진짜 CLI 차단)로 돌아서 형식과 집계만 확인한다. 가짜 결과는 회의·모델의 효과가 아니다.
// --real 이면 이 PC 에 설치·로그인된 진짜 CLI 를 쓴다. 시작 전에 "과제 수 × 조건 수 × 되풀이 × 목표당 호출 어림 = 총 호출"을 찍고, --yes 가 없으면 아무것도 띄우지 않고 멈춘다.
// 어느 쪽이든 데이터 폴더와 작업 폴더는 새로 만든 임시 폴더만 쓴다(사용자 데이터 폴더·포트 4317 은 건드리지 않는다).
// 과제마다 목표 카드는 scripts/bench-tasks.js 의 값으로 고쳐서 확정한다(조건마다 같은 기준으로 비교하려고). 결과는 조건별 기준 통과 수, 호출 수, 토큰, 걸린 시간, 검수 지적 수를
// 마크다운 표와 JSON 으로. --blind 면 끝난 작업 폴더를 무작위 이름으로 옮겨 순서를 섞고, 조건을 모르는 판정자가 한 번씩 판정한다(판정자 프롬프트에는 폴더와 기준만).
// 사용: node scripts/bench-goals.js meeting|models [--tasks typos,config,summary] [--repeat 1] [--blind] [--real] [--yes]
//         [--provider claude] [--model sonnet] [--big opus] [--small haiku] [--fixed sonnet] [--judge-model sonnet]
//         [--out 결과.json] [--md 결과.md] [--dir 임시폴더의 부모] [--keep] [--timeout-min 분] [--label 이름]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { estimateCalls, reviewPrompt, parseReview } from '../server/mission.js';
import { weighted } from '../public/js/usage-numbers.js';
import { TASKS, seedTask } from './bench-tasks.js';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const flag = (n) => argv.includes(`--${n}`);
const KINDS = ['meeting', 'models'];

// ── 조건 ──
// 팀은 늘 넷: 기획(진행자, analysis 역할), 조사, 개발(파일을 고친다), 검수(기준 판정). 준비 회의 참석자는 기획·조사 둘이다(결정 0017: 진행자 + 개발·검수가 아닌 팀원)
const ROLES = [
  { key: 'plan', role: '기획', label: '기획' },
  { key: 'research', role: '조사', label: '조사' },
  { key: 'build', role: '개발', label: '개발', permission: 'edit' },
  { key: 'review', role: '검수', label: '검수' },
];
export function conditions(kind, { model = 'sonnet', big = 'opus', small = 'haiku', fixed = 'sonnet' } = {}) {
  if (kind === 'meeting') {
    const all = { plan: model, research: model, build: model, review: model };
    return [
      { key: 'meeting-off', label: '준비 회의 없음', meeting: false, models: all },
      { key: 'meeting-on', label: '준비 회의 있음', meeting: true, models: all },
    ];
  }
  const size = { big, small };
  const word = { big: '큰', small: '작은' };
  return ['big', 'small'].flatMap((p) => ['big', 'small'].map((e) => ({
    key: `plan-${p}-build-${e}`, label: `기획 ${word[p]}·실행 ${word[e]}`, meeting: false,
    models: { plan: size[p], research: fixed, build: size[e], review: fixed },
  })));
}

// 앱을 띄우기 전의 호출 어림(서버가 목표 카드에 싣는 것과 같은 estimateCalls). 목표 잡기 1번은 이미 쓴 호출(spent)로 넣는다
export function goalEstimate(cond) {
  const agents = ROLES.map((r) => ({ id: r.key, name: r.label, role: r.role }));
  const team = { stages: ROLES.map((r) => ({ label: r.label, agentIds: [r.key] })) };
  const e = estimateCalls(team, agents, { work: 'stages', prep: { research: false, meeting: !!cond.meeting }, keep: [], lead: 'plan', spent: 1 });
  return { min: e.min, max: e.max };
}

// 총 호출 어림: 조건마다 과제 수 × 되풀이 × 목표당 호출 어림, 가린 판정은 목표마다 1번
export function totalEstimate(conds, taskCount, repeat, blind) {
  const rows = conds.map((c) => { const e = goalEstimate(c); return { key: c.key, label: c.label, per: e, goals: taskCount * repeat, min: e.min * taskCount * repeat, max: e.max * taskCount * repeat }; });
  const goals = taskCount * repeat * conds.length;
  const judge = blind ? goals : 0;
  return { rows, goals, judge, min: rows.reduce((n, r) => n + r.min, 0) + judge, max: rows.reduce((n, r) => n + r.max, 0) + judge };
}
export function estimateText(est, taskCount, repeat) {
  return [
    ...est.rows.map((r) => `- ${r.label}: 과제 ${taskCount}개 × 되풀이 ${repeat}번 × 목표당 호출 ${r.per.min}~${r.per.max}번 = ${r.min}~${r.max}번`),
    est.judge ? `- 가린 판정: 목표 ${est.goals}개 × 1번 = ${est.judge}번` : '',
    `총 호출 어림: ${est.min}~${est.max}번 (과제 ${taskCount}개 × 조건 ${est.rows.length}개 × 되풀이 ${repeat}번${est.judge ? ' + 가린 판정' : ''}). 블록 다시 요청·오류 다시 하기·이어받기는 어림에 없어서 더 들 수 있어.`,
  ].filter(Boolean).join('\n');
}

// ── 앱 ──
async function openApp(real, root) {
  const { freePort } = await import('../test/helpers.js');
  if (!real) {
    // 가짜 CLI 만: startTestApp 이 OFFICE_CREW_FAKE_ONLY 를 켜서 시험 폴더 밖의 CLI 는 띄우지 못한다
    const { startTestApp } = await import('../test/helpers.js');
    const t = await startTestApp();
    return { app: t.app, api: t.api, close: () => t.close() };
  }
  const { createApp } = await import('../server/index.js');
  const app = createApp({ home: path.join(root, 'home'), port: 0, detect: false });
  const port = await app.listen(await freePort());
  const base = `http://127.0.0.1:${port}`;
  const api = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Office-Token': app.token }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 비JSON */ }
    return { status: r.status, json, text };
  };
  return { app, api, close: () => app.close() };
}

async function waitFor(cond, { timeout, interval = 100, what }) {
  const t0 = Date.now();
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`${what} 대기 시간 초과(${Math.round(timeout / 1000)}초)`);
    await new Promise((r) => setTimeout(r, interval));
  }
}

const must = (r, what) => { if (r.status !== 200) throw new Error(`${what}: ${r.status} ${r.text?.slice(0, 300)}`); return r.json; };

// 조건 하나의 팀을 만든다(이름은 조건 이름을 싣지 않는다: 일하는 에이전트가 어느 조건인지 모르게)
async function makeTeam(h, cond, provider, n) {
  const ids = {};
  for (const r of ROLES) {
    const a = must(await h.api('POST', '/api/agents', { name: `${r.label} ${n}`, role: r.role, provider, model: cond.models[r.key], permission: r.permission || 'plan', routing: 'manual', skills: [], connectors: [] }), '에이전트 만들기');
    ids[r.key] = a.id;
  }
  const team = must(await h.api('POST', '/api/teams', { name: `팀 ${n}`, stages: ROLES.map((r) => ({ label: r.label, agentIds: [ids[r.key]] })) }), '팀 만들기');
  return { teamId: team.id, ids };
}

// 대기 처리: 판정 뒤 묻기(남은 기준·안 쓴 추가 지시)는 받아들이기, 두 갈래는 팀이 정해, 나머지(호출 상한·한도·오류·막힘 등)는 그만. 무엇을 골랐는지 기록에 남긴다
function holdAction(hold) {
  if (hold.reason === 'mission' && (hold.kind === 'verdict' || hold.kind === 'notes')) return { action: 'accept' };
  if (hold.reason === 'fork') return { action: 'fork', pick: 'team' };
  return { action: 'stop' };
}

// 목표 하나: 요청 → 목표 카드 → 과제의 카드로 고쳐 확인 → 끝까지. 대기는 holdAction 으로 답한다
async function runGoal(h, { task, cond, team, dir, timeout }) {
  const S = (id) => h.app.store.getSession(id);
  const idle = (id) => !h.app.orch.ctx.has(id);
  const out = { task: task.id, condition: cond.key, holds: [], error: null };
  const s = must(await h.api('POST', '/api/sessions', { teamId: team.teamId, cwd: dir }), '세션 만들기');
  out.sessionId = s.id;
  must(await h.api('PATCH', `/api/sessions/${s.id}`, { goalMode: true }), '목표 모드 켜기');
  const t0 = Date.now();
  try {
    must(await h.api('POST', `/api/sessions/${s.id}/messages`, { text: task.request }), '요청 보내기');
    await waitFor(() => idle(s.id) && ['draft', 'cancelled', 'stopped'].includes(S(s.id).mission?.status), { timeout, what: '목표 카드' });
    const m0 = S(s.id).mission;
    if (m0.status !== 'draft') throw new Error(`목표 카드가 나오지 않았어(${m0.status})`);
    const c = S(s.id).messages.findLast((x) => x.role === 'proposal' && x.kind === 'goal');
    if (cond.meeting && !c.prep.meeting.can) throw new Error('이 팀으로는 준비 회의를 열 수 없어');
    const shown = { goal: c.goal, criteria: c.criteria, outOfScope: c.outOfScope, userDecides: c.userDecides, ...(c.checks ? { checks: c.checks } : {}), ...(c.keep ? { keep: c.keep } : {}) };
    const body = {
      missionId: m0.id, expected: shown, edited: task.card, work: 'stages',
      review: { reviewerId: c.review.reviewerId, droppable: c.review.droppable, drop: c.review.droppable.map((d) => d.index) },
      prep: { research: false, meeting: !!cond.meeting, lead: c.prep.lead.id, researchers: c.prep.research.who.map((w) => w.id), attendees: c.prep.meeting.who.map((w) => w.id) },
    };
    must(await h.api('POST', `/api/sessions/${s.id}/mission/confirm`, body), '목표 확인');
    const end = t0 + timeout;
    for (;;) {
      const left = Math.max(1000, end - Date.now());
      await waitFor(() => { const x = S(s.id); return (idle(s.id) && !['active', 'waiting'].includes(x.mission?.status)) || x.runs.at(-1)?.hold; }, { timeout: left, what: '목표 끝' });
      const run = S(s.id).runs.at(-1);
      const hold = run?.hold;
      if (!hold || idle(s.id)) break;
      const d = holdAction(hold);
      out.holds.push({ reason: hold.reason, kind: hold.kind || null, answer: d.pick ? `${d.action}:${d.pick}` : d.action });
      const r = await h.api('POST', `/api/sessions/${s.id}/control`, { ...d, runId: run.id });
      if (r.status !== 200 || r.json?.ok === false) {
        out.holds.at(-1).refused = true;
        await h.api('POST', `/api/sessions/${s.id}/control`, { action: 'stop', runId: run.id });
      }
      await waitFor(() => S(s.id).runs.at(-1)?.hold?.at !== hold.at || idle(s.id), { timeout: 30000, what: '대기 답 반영' });
    }
  } catch (e) {
    out.error = String(e.message || e);
    if (!idle(s.id)) { await h.api('POST', `/api/sessions/${s.id}/control`, { action: 'stop' }); await waitFor(() => idle(s.id), { timeout: 30000, what: '멈춤' }).catch(() => null); }
  }
  out.ms = Date.now() - t0;
  // 완주 보고는 목표가 끝난 뒤 작업 폴더에서 git 으로 바뀐 파일을 채운다(filesState 'pending'). 그게 끝나야 작업 폴더를 옮기거나 지울 수 있다
  await waitFor(() => !S(s.id).messages.some((x) => x.role === 'proposal' && x.kind === 'report' && x.filesState === 'pending'), { timeout: 30000, what: '완주 보고의 바뀐 파일' }).catch(() => null);
  return Object.assign(out, measure(S(s.id), task, dir, team.ids));
}

// 끝난 세션에서 숫자를 모은다(AI 호출 없음). ids: 역할 키 → 에이전트 id(역할마다 실제로 돈 모델을 남겨 조건대로 돌았는지 볼 수 있게)
export function measure(s, task, dir, ids = {}) {
  const m = s.mission || {};
  const criteria = { total: 0, pass: 0, fail: 0, unknown: 0 };
  for (const c of m.criteria || []) { criteria.total++; criteria[['pass', 'fail'].includes(c.status) ? c.status : 'unknown']++; }
  const answers = (s.messages || []).filter((x) => x.role === 'agent');
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, weighted: 0 };
  for (const a of answers) {
    const u = a.usage;
    if (!u) continue;
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) tokens[k] += Number(u[k]) || 0;
    tokens.weighted += weighted(u);
  }
  tokens.weighted = Math.round(tokens.weighted);
  const findings = { fails: 0, extras: 0, keepBroken: 0 };
  for (const a of answers) {
    const r = a.review;
    if (!r || !Array.isArray(r.results)) continue;
    findings.fails += r.results.filter((x) => x.verdict === 'fail').length;
    findings.extras += Array.isArray(r.extras) ? r.extras.length : 0;
    findings.keepBroken += Array.isArray(r.keepBroken) ? r.keepBroken.length : 0;
  }
  findings.total = findings.fails + findings.extras + findings.keepBroken;
  const auto = task.auto(dir);
  // 역할마다 실제로 돈 AI·모델(배정 기록 route.ran, 결정 0022). 이어받기 등으로 다른 모델이 돌았으면 여기서 보인다
  const ran = {};
  for (const [key, id] of Object.entries(ids)) {
    const seen = answers.filter((a) => a.agentId === id && a.route?.ran).map((a) => `${a.route.ran.provider}/${a.route.ran.model || '?'}`);
    ran[key] = [...new Set(seen)];
  }
  return {
    status: m.status || 'none', criteria, calls: m.calls?.used ?? 0, estimate: m.estimate ? { min: m.estimate.min, max: m.estimate.max } : null,
    answers: answers.length, tokens, findings, auto: { pass: auto.filter(Boolean).length, total: auto.length },
    meetings: (m.meetings || []).length, ran,
  };
}

// 가린 판정: 작업 폴더를 무작위 이름으로 옮기고 순서를 섞어, 조건을 모르는 판정자(읽기 전용, 혼자 쓰는 세션)가 폴더와 기준만 보고 판정한다
async function blindJudge(h, runs, { root, provider, model, timeout }) {
  const S = (id) => h.app.store.getSession(id);
  const idle = (id) => !h.app.orch.ctx.has(id);
  const judge = must(await h.api('POST', '/api/agents', { name: '판정자', role: '검수', provider, model, permission: 'plan', routing: 'manual', skills: [], connectors: [] }), '판정자 만들기');
  const order = runs.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = randomInt(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
  const used = new Set();
  for (const i of order) {
    const run = runs[i];
    const task = TASKS.find((x) => x.id === run.task);
    let code;
    do code = randomBytes(4).toString('hex'); while (used.has(code));
    used.add(code);
    const anon = path.join(root, 'blind', code);
    fs.cpSync(run.dir, anon, { recursive: true });
    const criteria = task.card.criteria.map((text, k) => ({ id: `c${k + 1}`, text, check: task.card.checks?.[k] || '' }));
    const nonce = randomBytes(8).toString('hex');
    const prompt = reviewPrompt({ goal: task.card.goal, criteria, outOfScope: task.card.outOfScope, cwd: anon, readOnly: true, nonce });
    const s = must(await h.api('POST', '/api/sessions', { agentId: judge.id, cwd: anon }), '판정 세션 만들기');
    run.blind = { code, pass: 0, total: criteria.length, error: null };
    try {
      must(await h.api('POST', `/api/sessions/${s.id}/messages`, { text: prompt }), '판정 요청');
      await waitFor(() => idle(s.id) && S(s.id).messages.some((x) => x.role === 'agent' && x.status !== 'streaming'), { timeout, what: '가린 판정' });
      const ans = S(s.id).messages.findLast((x) => x.role === 'agent');
      const got = parseReview(ans?.text || '', { nonce, ids: criteria.map((c) => c.id) });
      if (got.error) run.blind.error = `판정 블록을 못 읽음(${got.error})`;
      else run.blind.pass = got.results.filter((x) => x.verdict === 'pass').length;
    } catch (e) {
      run.blind.error = String(e.message || e);
      if (!idle(s.id)) await h.api('POST', `/api/sessions/${s.id}/control`, { action: 'stop' });
    }
  }
}

// ── 표 ──
const sec = (ms) => (ms / 1000).toFixed(1);
export function summarize(runs, conds) {
  return conds.map((c) => {
    const rs = runs.filter((r) => r.condition === c.key);
    const sum = (f) => rs.reduce((n, r) => n + (f(r) || 0), 0);
    const statuses = {};
    for (const r of rs) { const k = r.error ? 'error' : r.status; statuses[k] = (statuses[k] || 0) + 1; }
    const blind = rs.some((r) => r.blind);
    return {
      key: c.key, label: c.label, goals: rs.length,
      criteria: { pass: sum((r) => r.criteria.pass), total: sum((r) => r.criteria.total) },
      blind: blind ? { pass: sum((r) => r.blind?.pass), total: sum((r) => r.blind?.total), errors: rs.filter((r) => r.blind?.error).length } : null,
      auto: { pass: sum((r) => r.auto.pass), total: sum((r) => r.auto.total) },
      calls: sum((r) => r.calls), estimateMax: sum((r) => r.estimate?.max),
      tokens: { weighted: sum((r) => r.tokens.weighted), plain: sum((r) => r.tokens.input + r.tokens.output + r.tokens.cacheRead + r.tokens.cacheWrite) },
      ms: sum((r) => r.ms), findings: sum((r) => r.findings.total), statuses,
    };
  });
}
export function markdown(result) {
  const head = [
    `# 목표 측정: ${result.kind === 'meeting' ? '준비 회의 있음/없음' : '기획·실행 모델 조합'}`,
    '',
    `- ${result.at} · ${result.real ? '진짜 CLI' : '가짜 CLI(형식 확인용, 효과 아님)'} · 프로바이더 ${result.provider} · 과제 ${result.tasks.join(', ')} · 되풀이 ${result.repeat}번${result.blind ? ' · 가린 판정 켬' : ''}`,
    `- 호출 어림(시작 전): ${result.estimate.min}~${result.estimate.max}번`,
    '',
  ];
  const sum = [
    '| 조건 | 목표 수 | 기준 통과(앱 검수) | 가린 판정 통과 | 자동 확인 통과 | 호출 수(실제 / 어림 최대) | 토큰 환산 | 토큰 1:1 합 | 걸린 시간(초) | 검수 지적 | 끝 상태 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...result.summary.map((x) => `| ${x.label} | ${x.goals} | ${x.criteria.pass}/${x.criteria.total} | ${x.blind ? `${x.blind.pass}/${x.blind.total}${x.blind.errors ? ` (못 읽음 ${x.blind.errors})` : ''}` : '—'} | ${x.auto.pass}/${x.auto.total} | ${x.calls} / ${x.estimateMax} | ${x.tokens.weighted} | ${x.tokens.plain} | ${sec(x.ms)} | ${x.findings} | ${Object.entries(x.statuses).map(([k, n]) => `${k} ${n}`).join(', ')} |`),
  ];
  const each = [
    '',
    '| 과제 | 조건 | 끝 상태 | 기준 통과 | 가린 판정 | 자동 확인 | 호출 | 토큰 환산 | 초 | 검수 지적(불합격·남은 일·지킬 것 어김) | 회의 결론 | 실제 모델(기획 / 실행) | 대기와 고른 답 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...result.runs.map((r) => `| ${r.task} | ${r.label} | ${r.error ? `error: ${r.error.replace(/\|/g, '/').slice(0, 80)}` : r.status} | ${r.criteria.pass}/${r.criteria.total} | ${r.blind ? (r.blind.error ? r.blind.error : `${r.blind.pass}/${r.blind.total}`) : '—'} | ${r.auto.pass}/${r.auto.total} | ${r.calls} | ${r.tokens.weighted} | ${sec(r.ms)} | ${r.findings.total} (${r.findings.fails}·${r.findings.extras}·${r.findings.keepBroken}) | ${r.meetings} | ${(r.ran?.plan || []).join('+') || '—'} / ${(r.ran?.build || []).join('+') || '—'} | ${r.holds.map((x) => `${x.reason}${x.kind ? `/${x.kind}` : ''}→${x.answer}${x.refused ? '(거절됨, 그만)' : ''}`).join(', ') || '없음'} |`),
  ];
  const notes = [
    '',
    '- 기준 통과(앱 검수): 목표 안의 기준 판정 단계가 마지막에 남긴 판정. 가린 판정: 조건을 모르는 판정자가 무작위 이름의 폴더 사본만 보고 한 판정. 자동 확인: 코드가 파일만 읽어 본 것(에이전트가 만든 코드는 실행하지 않음).',
    '- 토큰 환산 = 새 입력 + 캐시 쓰기 + 출력 + 캐시 읽기÷10(앱 화면과 같은 식). 가린 판정의 호출·토큰은 표의 조건 숫자에 넣지 않았어.',
    '- 대기는 판정 뒤 묻기면 받아들이기, 두 갈래면 팀이 정해, 그 밖은 그만으로 답했어.',
  ];
  return [...head, ...sum, ...each, ...notes].join('\n');
}

function machine() {
  return { node: process.version, platform: `${process.platform} ${os.release()}`, cpus: os.cpus().length };
}

async function main() {
  const kind = argv[0];
  if (!KINDS.includes(kind)) {
    console.error('사용: node scripts/bench-goals.js meeting|models [--tasks typos,config,summary] [--repeat 1] [--blind] [--real] [--yes] [--out 결과.json] [--md 결과.md]');
    process.exitCode = 1;
    return;
  }
  const real = flag('real');
  const provider = opt('provider', 'claude');
  const want = String(opt('tasks', TASKS.map((x) => x.id).join(','))).split(',').map((x) => x.trim()).filter(Boolean);
  const tasks = want.map((id) => TASKS.find((x) => x.id === id));
  if (!tasks.length || tasks.some((x) => !x)) {
    console.error(`모르는 과제야. 있는 과제: ${TASKS.map((x) => x.id).join(', ')}`);
    process.exitCode = 1;
    return;
  }
  const repeat = Math.max(1, Math.min(20, Number(opt('repeat', 1)) || 1));
  const blind = flag('blind');
  const conds = conditions(kind, { model: opt('model', 'sonnet'), big: opt('big', 'opus'), small: opt('small', 'haiku'), fixed: opt('fixed', 'sonnet') });
  const est = totalEstimate(conds, tasks.length, repeat, blind);
  console.log(`${real ? '진짜 CLI' : '가짜 CLI(사용량 0)'}로 돌릴 거야: ${kind === 'meeting' ? '준비 회의 있음/없음' : '기획·실행 모델 조합'}\n${estimateText(est, tasks.length, repeat)}\n`);
  if (real && !flag('yes')) {
    console.log('진짜 CLI 를 쓰면 위 호출만큼 사용량이 들어. 돌리려면 같은 명령에 --yes 를 붙여 다시 실행해. 아무것도 띄우지 않고 멈출게.');
    process.exitCode = 2;
    return;
  }
  const timeout = Number(opt('timeout-min', real ? 30 : 2)) * 60000;
  const dir = path.resolve(opt('dir', os.tmpdir()));
  fs.mkdirSync(dir, { recursive: true });
  const root = fs.mkdtempSync(path.join(dir, 'office-crew-bench-'));
  const h = await openApp(real, root);
  const result = { at: new Date().toISOString(), label: opt('label', ''), kind, real, provider, machine: machine(), tasks: tasks.map((x) => x.id), repeat, blind, conditions: conds, estimate: { min: est.min, max: est.max, judge: est.judge }, runs: [] };
  try {
    // 대체 AI 로 넘기는 자동 이어받기는 끈다(조건의 모델이 바뀌면 비교가 안 된다). 임시 데이터 폴더의 설정만 바뀐다
    h.app.store.settings.failover = false;
    let n = 0;
    const teams = [];
    for (const c of conds) teams.push(await makeTeam(h, c, provider, ++n));
    for (let rep = 1; rep <= repeat; rep++) {
      for (const task of tasks) {
        for (const [i, cond] of conds.entries()) {
          // 작업 폴더 이름에도 조건을 싣지 않는다
          const work = seedTask(task, path.join(root, 'work', `w-${randomBytes(4).toString('hex')}`));
          console.log(`[${task.id} · ${cond.label} · ${rep}] 시작`);
          const r = await runGoal(h, { task, cond, team: teams[i], dir: work, timeout });
          r.label = cond.label;
          r.repeat = rep;
          r.dir = work;
          result.runs.push(r);
          console.log(`[${task.id} · ${cond.label} · ${rep}] ${r.error ? `오류: ${r.error}` : r.status} · 기준 ${r.criteria.pass}/${r.criteria.total} · 호출 ${r.calls} · ${sec(r.ms)}초`);
        }
      }
    }
    if (blind) await blindJudge(h, result.runs, { root, provider, model: opt('judge-model', opt('fixed', 'sonnet')), timeout });
  } finally {
    await h.close().catch(() => null);
    for (const r of result.runs) delete r.dir; // 임시 폴더 경로는 결과에 남기지 않는다
    // 윈도우는 막 끝난 CLI 프로세스가 작업 폴더를 잠깐 쥐고 있을 수 있어 몇 초 동안 다시 지운다. 그래도 안 되면 결과는 내고 남은 폴더를 알린다
    if (!flag('keep')) {
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 250 }); } catch (e) { console.error(`임시 폴더를 다 지우지 못했어(${e.code || e.message}): ${root}`); }
    } else console.log(`임시 폴더를 남겼어: ${root}`);
  }
  result.summary = summarize(result.runs, conds);
  const md = markdown(result);
  const out = opt('out', '');
  const mdOut = opt('md', '');
  if (out) fs.writeFileSync(out, JSON.stringify(result, null, 2));
  if (mdOut) fs.writeFileSync(mdOut, `${md}\n`);
  console.log(`\n${md}`);
  if (out) console.log(`\n결과 JSON: ${out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(() => process.exit(process.exitCode ?? 0), (e) => { console.error(e); process.exit(1); });
}
