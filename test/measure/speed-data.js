// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 속도 측정용 합성 데이터(npm run bench:speed 가 쓴다. AI 호출 없음, 테스트 목록 밖).
// 데이터 폴더에 에이전트·팀·세션(메시지 수십~수천 개 섞어서)·칸반 카드·역할 노트·프로젝트 기억을 만들고,
// 가짜 홈 폴더에 스킬(SKILL.md)을 만든다. 같은 seed 면 같은 데이터가 나온다
import fs from 'node:fs';
import path from 'node:path';
import { seedData } from '../../server/seed.js';
import { NoteStore } from '../../server/notes.js';
import { MemoryStore } from '../../server/memory.js';

// 스트리밍을 재는 가상 AI(mock) 팀: 조사 → 정리 → 분석 → 빌드, 승인 없음. 가장 큰 세션들과 가장 최근 세션이 이 팀 세션이다
export const BENCH_TEAM = 'team-bench-mock';
const MOCK_ROLES = ['조사', '정리', '분석', '빌드'];

// mulberry32: 같은 seed 면 같은 수열
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KO = [
  '요청한 범위를 먼저 확인하고 바뀌는 파일을 정리했어.', '이 부분은 아직 확인하지 못해서 추정으로 남겨 둘게.', '테스트를 돌려 보니 두 개가 실패했고 원인은 경로 처리였어.',
  '설정 화면에서 값을 바꾸면 다음 실행부터 적용돼.', '앞 단계 결과를 표로 묶고 겹치는 항목은 하나로 합쳤어.', '자료 세 건이 같은 방향을 가리키지만 하나는 표본이 작아.',
  '작업 폴더에 결과 파일을 만들고 내용을 다시 읽어 확인했어.', '오류 메시지의 첫 줄만 보면 권한 문제처럼 보이지만 실제로는 파일 잠금이었어.',
  '마감은 이번 주 금요일이고, 범위는 첫 화면과 저장까지야.', '다음 카드가 알아야 할 것은 설정 파일의 키 이름이 바뀌었다는 점이야.',
];
const EN = [
  'The parser now keeps the original order of entries.', 'I could not reproduce the timeout locally, so this stays a guess.', 'Two call sites still pass the old option name.',
  'The cache is invalidated when the version string changes.', 'This keeps the request body under the size limit.', 'Running the focused test file passes in under a second.',
];
const HEADS = ['정리', '찾은 것', '바꾼 것', '남은 것', '확인 방법', 'Summary', 'Findings', 'Next steps'];
const TOOLS = ['Read', 'Bash', 'Edit', 'Grep', 'Glob', 'WebSearch', 'Write'];
const CODE = ['const items = list.filter((x) => x.ok).map((x) => x.id);', 'export function parse(text) { return text.split(/\\r?\\n/).map((l) => l.trim()); }',
  'if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });', 'for (const [k, v] of Object.entries(map)) out.push(`${k}=${v}`);', 'await waitFor(() => done, { timeout: 3000 });'];

const pick = (r, a) => a[Math.floor(r() * a.length)];
const between = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
const sentences = (r, n) => Array.from({ length: n }, () => (r() < 0.75 ? pick(r, KO) : pick(r, EN))).join(' ');

function agentText(r) {
  const out = [`## ${pick(r, HEADS)}`, ''];
  const paras = between(r, 1, 7);
  for (let i = 0; i < paras; i++) {
    out.push(sentences(r, between(r, 2, 6)), '');
    if (r() < 0.35) { for (let k = between(r, 2, 5); k > 0; k--) out.push(`- ${pick(r, KO)}`); out.push(''); }
    if (r() < 0.2) { out.push('```js'); for (let k = between(r, 2, 8); k > 0; k--) out.push(pick(r, CODE)); out.push('```', ''); }
    if (r() < 0.08) out.push('| 항목 | 상태 | 비고 |', '| --- | --- | --- |', ...Array.from({ length: between(r, 2, 6) }, () => `| ${pick(r, HEADS)} | ${r() < 0.5 ? '확인함' : '확인 못 함'} | ${pick(r, EN)} |`), '');
  }
  return out.join('\n').trim();
}

function toolBlock(r, id) {
  const name = pick(r, TOOLS);
  const input = name === 'Bash' ? { command: `npm test -- ${pick(r, ['a', 'b', 'c'])}.test.js` } : name === 'Grep' ? { pattern: 'saveSession', path: 'server' }
    : name === 'WebSearch' ? { query: pick(r, EN) } : { file_path: `src/${pick(r, ['app', 'store', 'view', 'util'])}/${between(r, 1, 40)}.js` };
  const lines = between(r, 3, 60);
  const output = Array.from({ length: lines }, (_, i) => `${String(i + 1).padStart(4)}  ${r() < 0.5 ? pick(r, CODE) : pick(r, EN)}`).join('\n').slice(0, 4000);
  return { id, kind: 'tool', name, input, status: 'done', output };
}

// 세션 하나의 메시지 수: 대부분 수십 개, 넷 중 하나는 수백 개, 스물다섯 중 하나는 천~삼천 개
export function messageCount(i, r) {
  if (i % 25 === 3) return between(r, 1200, 3000);
  if (i % 4 === 1) return between(r, 150, 500);
  return between(r, 20, 100);
}

function makeSession(i, r, { agents, teams, now }) {
  // 가장 큰 세션들과 가장 최근 세션은 가상 AI 팀 세션이다(측정이 메시지를 보내 스트리밍을 일으킨다)
  const people = teams.filter((x) => x.id !== BENCH_TEAM);
  const team = i % 25 === 3 || i === 0 ? teams.find((x) => x.id === BENCH_TEAM) : i % 5 === 1 || i % 5 === 2 ? people[i % people.length] : null;
  const solo = agents.filter((a) => a.provider !== 'mock');
  const agentId = team ? null : solo[i % solo.length].id;
  const target = messageCount(i, r);
  const id = `s-b${String(i).padStart(6, '0')}`;
  const updatedAt = now - i * 3_600_000 - between(r, 0, 600_000);
  let at = updatedAt - target * 40_000;
  const s = { id, title: `${pick(r, ['결제 화면', '검색 개선', '문서 정리', '배포 점검', '로그 분석', '시장 조사', '버그 수정'])} ${i + 1}`, teamId: team?.id || null, agentId, cwd: '', pinned: i === 7 || i === 40, createdAt: at, updatedAt, providerSessions: {}, messages: [], runs: [] };
  let n = 0;
  while (s.messages.length < target) {
    const u = { id: `m-${id.slice(2)}u${n}`, role: 'user', text: sentences(r, between(r, 1, 4)), mention: null, createdAt: at, status: 'done', attachments: [] };
    s.messages.push(u);
    const stages = team ? team.stages.slice(0, between(r, 1, team.stages.length)) : [{ label: '대화', agentIds: [agentId] }];
    const run = { id: `run-${id.slice(2)}r${n}`, teamId: team?.id || null, status: 'done', stageIndex: stages.length - 1, hold: null, userMessageId: u.id,
      stages: stages.map((st) => ({ label: st.label, agentIds: st.agentIds, instruction: '', approve: false, meeting: null, status: 'done' })), startedAt: at, endedAt: at + 30_000, pauseRequested: false };
    s.runs.push(run);
    stages.forEach((st, si) => {
      for (const [ai, aid] of st.agentIds.entries()) {
        if (s.messages.length >= target) return;
        const ag = agents.find((a) => a.id === aid) || agents[0];
        at += 9_000;
        const blocks = [];
        if (r() < 0.3) blocks.push({ id: `th${n}${si}`, kind: 'thinking', text: sentences(r, between(r, 1, 3)) });
        for (let k = r() < 0.6 ? between(r, 1, 8) : 0; k > 0; k--) blocks.push(toolBlock(r, `t${n}${si}${k}`));
        const input = between(r, 2000, 60000);
        s.messages.push({ id: `m-${id.slice(2)}a${n}_${si}_${ai}`, role: 'agent', agentId: aid, runId: run.id, stageIndex: si, stageLabel: st.label, text: agentText(r), blocks, status: 'done',
          provider: ag.provider === 'mock' ? 'claude' : ag.provider, model: ag.model || 'sonnet', effort: ag.effort || 'medium',
          usage: { input, output: between(r, 200, 4000), cacheRead: input * 3, cacheWrite: between(r, 0, 4000), cost: 0, durationMs: between(r, 4000, 90000) }, createdAt: at });
      }
    });
    at += 20_000;
    n++;
  }
  s.messages.length = target;
  return s;
}

// home: 앱 데이터 폴더, fakeHome: 측정 서버가 홈 폴더로 쓰는 곳(스킬 목록), n: 세션 수
export async function makeData({ home, fakeHome, n, seed = 1 }) {
  const r = rng(seed * 7919 + n);
  const now = Date.now();
  fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
  const seed0 = seedData();
  const agents = [
    ...seed0.agents,
    ...['기획', '디자인', '검수', '운영'].map((role, k) => ({ id: `bench-agent-${k}`, name: `${role} 담당`, role, emoji: '🤖', provider: ['claude', 'codex', 'gemini', 'claude'][k], model: '', effort: 'medium',
      permission: 'plan', light: false, routing: 'manual', systemPrompt: `${role} 담당이야.`, skills: [], connectors: [], avatar: seed0.agents[k % seed0.agents.length].avatar })),
    ...MOCK_ROLES.map((role, k) => ({ id: `bench-mock-${k}`, name: `가상 ${role}`, role, emoji: '🧪', provider: 'mock', model: 'mock-fast', effort: 'medium', permission: 'plan', light: false,
      routing: 'manual', systemPrompt: '', skills: [], connectors: [], avatar: seed0.agents[k % seed0.agents.length].avatar })),
  ].map((a) => ({ routing: 'manual', routingProfile: 'balanced', createdAt: now, updatedAt: now, ...a }));
  const teams = [...seed0.teams, { id: 'team-bench', name: '측정 팀', description: '조사 → 검수', stages: [
    { id: 'st-b1', label: '조사', agentIds: ['bench-agent-0', 'bench-agent-1'], instruction: '', approve: false }, { id: 'st-b2', label: '검수', agentIds: ['bench-agent-2'], instruction: '', approve: false }] },
  { id: BENCH_TEAM, name: '가상 팀(측정)', description: '조사 → 정리 → 분석 → 빌드', stages: MOCK_ROLES.map((label, k) => ({ id: `st-m${k}`, label, agentIds: [`bench-mock-${k}`], instruction: '', approve: false })) }];
  const write = (name, v) => fs.writeFileSync(path.join(home, `${name}.json`), JSON.stringify(v, null, 2));
  write('agents', agents);
  write('teams', teams);
  for (const c of ['connectors', 'skills', 'skins', 'plugins', 'schedules']) write(c, []);
  // 첫 화면(정책 안내)·이전 처리는 끝난 데이터처럼. 프로젝트 기억은 켠다(켠 사용자의 실행 끝 비용까지 재려고)
  write('settings', { lang: 'ko', defaultTeamId: 'team-default', defaultAgentId: 'researcher', demoDropped: true, antigravityNoteFixed: true, policySeen: true, memory: true });
  let bytes = 0, messages = 0;
  const sessions = [];
  for (let i = 0; i < n; i++) {
    const s = makeSession(i, r, { agents, teams, now });
    const text = JSON.stringify(s);
    fs.writeFileSync(path.join(home, 'sessions', `${s.id}.json`), text);
    bytes += Buffer.byteLength(text);
    messages += s.messages.length;
    const info = { id: s.id, title: s.title, messages: s.messages.length, bytes: Buffer.byteLength(text), teamId: s.teamId, lastId: s.messages.at(-1).id };
    sessions.push(info);
  }
  const recent = sessions[0]; // 가장 최근 세션(화면이 처음 여는 세션)
  // 칸반 카드: 세션 수의 5분의 1(10~80장), 셋 중 하나는 맡긴 세션이 있다
  const tasks = Array.from({ length: Math.max(10, Math.min(80, Math.round(n / 5))) }, (_, k) => ({
    id: `task-b${k}`, title: `${pick(r, HEADS)} 카드 ${k + 1}`, detail: sentences(r, between(r, 1, 5)), teamId: k % 2 ? 'team-default' : null, agentId: k % 2 ? null : 'researcher', cwd: '',
    sessionId: k % 3 === 0 ? sessions[k % sessions.length].id : null, closedAt: k % 7 === 0 ? now - k * 1000 : null, createdAt: now - k * 60_000,
  }));
  write('tasks', tasks);
  // 역할 노트: 에이전트마다 하는 일 셋, 확정 항목 여섯, 초안 둘
  const notes = new NoteStore(path.join(home, 'notes'));
  for (const a of agents) {
    notes.setRole(a.id, [{ title: '요청 범위 확인', done: '범위가 적혀 있다', check: '첫 줄 확인' }, { title: '결과 정리', done: '표가 있다', check: '표 확인' }, { title: '남은 것 적기', done: '목록이 있다', check: '' }]);
    for (let k = 0; k < 6; k++) notes.addItem(a.id, { kind: pick(r, ['method', 'pitfall', 'criterion', 'tool']), text: pick(r, KO), source: { type: 'user', ref: '' } });
    for (let k = 0; k < 2; k++) notes.addItem(a.id, { kind: 'method', text: pick(r, KO), source: { type: 'agent', ref: 'src/app.js' } });
  }
  // 프로젝트 기억: 세션 수 × 8 조각(최대 4,000)
  const mem = new MemoryStore(path.join(home, 'memory'));
  const pm = await mem.of('');
  for (let k = 0, want = Math.min(4000, n * 8); k < want; k++) await pm.add(agentText(r), { sessionId: sessions[k % sessions.length].id, messageId: `m-mem${k}`, role: k % 2 ? 'agent' : 'user', provider: 'claude', at: now - k * 1000, title: '기억' });
  await mem.close();
  // 스킬: 가짜 홈의 ~/.agents/skills 에 60개(앱이 켤 때 머리말을 읽는다)
  for (let k = 0; k < 60; k++) {
    const dir = path.join(fakeHome, '.agents', 'skills', `bench-skill-${k}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: bench-skill-${k}\ndescription: ${sentences(r, 4)}\n---\n\n# skill ${k}\n\n${agentText(r)}\n`);
  }
  const bySize = [...sessions].sort((a, b) => b.messages - a.messages);
  return { sessions: n, messages, bytes, biggest: bySize[0], second: bySize[1] || null, recent };
}
