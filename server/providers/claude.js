// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// Claude Code CLI 어댑터: claude -p 스트림 JSON 양방향(작업 중 지시 추가 가능)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnCli, onLines, parseJsonLine, killTree, makeHandle, mimeOf, runQuick, authEnv, browserEnvUnset } from './util.js';
import { TurnFeeder } from './feeder.js';
import { tr } from '../i18n.js';
import { versionAtLeast } from '../usage.js';
import { hooksOff, hookFiles, REFUSED } from '../outer-tools.js';
import { LOGIN_FILES, APP_SECRET_FILES } from '../secret-name.js';

// 별칭(opus·sonnet·haiku·fable)은 Claude Code가 항상 최신 모델로 연결해 줘서 업데이트가 자동 반영된다.
// 화면에는 Claude Code 모델 고르기처럼 "Opus 5.6" 식 버전을 보여 준다. 버전은 ① 실제 실행에서 확인한 모델(설정에 기억)
// ② Claude Code 가 서버에서 받아 둔 추가 모델 목록 ③ 이 앱이 아는 최신 버전 순으로 정한다
const ALIASES = [
  { id: 'opus', label: 'Opus', tier: 'top' },
  { id: 'fable', label: 'Fable', tier: 'top', premium: true },
  { id: 'sonnet', label: 'Sonnet', tier: 'balanced' },
  { id: 'haiku', label: 'Haiku', tier: 'fast' },
];
const KNOWN = { opus: 'claude-opus-5-6', fable: 'claude-fable-5-2', sonnet: 'claude-sonnet-5-6', haiku: 'claude-haiku-5-5' };
// Opus·Sonnet 5.6 은 Claude Code 2.1.354 부터(그 CLI 의 변경 기록, 2026-12-22 확인). 그 전 버전에서는 별칭이 5.5 로 이어진다
const NEED_5_6 = '2.1.354';
const KNOWN_BEFORE = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5' };
// 이 CLI 버전이 5.6 전이면 그 별칭이 이어지던 모델, 아니면 undefined
const beforeFor = (alias, version) => (versionAtLeast(version, NEED_5_6) === false ? KNOWN_BEFORE[alias] : undefined);
// 실행에서 확인한 기억(seen)을 지금 CLI 버전에서도 믿을지. on: 그 기억을 적은 CLI 버전(없으면 '').
// 별칭이 가리키는 모델이 바뀐 버전을 사이에 두고 CLI 가 올라가거나 내려갔을 때만, 지금 아는 모델과 어긋나는 쪽을 버린다.
// 같은 쪽이면(예: 2.1.354 → 2.1.355) 관리자가 5.6 을 안 켜 5.5 로 도는 경우도 있으니 기억을 그대로 믿는다
function trustSeen(alias, seen, version, on) {
  if (!seen || !version) return !!seen;
  const before = beforeFor(alias, version);
  if (on && beforeFor(alias, on) === before) return true;
  return before ? !newerModel(seen, before) : !newerModel(KNOWN[alias], seen);
}
const FIXED = [
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', tier: 'top', legacy: true, need: NEED_5_6 },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', tier: 'balanced', legacy: true, need: NEED_5_6 },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', tier: 'top', legacy: true },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', tier: 'balanced', legacy: true },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', tier: 'fast', legacy: true },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', tier: 'top', legacy: true },
  { id: 'claude-fable-5-1', label: 'Claude Fable 5.1', tier: 'top', legacy: true },
];
export const observedModels = {}; // 별칭 → 실제 모델 이름(최근 실행 기준). 앱이 설정에 기억해 두고 켤 때 다시 채운다
let onObserve = null;
export function setObserveHook(fn) { onObserve = fn; }

// claude-opus-5-5 → Opus 5.5, claude-fable-5-1[1m] → Fable 5.1 (1M)
export function claudeModelName(id = '') {
  const m = String(id).match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/i);
  if (!m) return String(id);
  return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}${m[4] ? ' (1M)' : ''}`;
}

// 같은 계열에서 a 가 b 보다 새 버전인지(claude-opus-5-6 > claude-opus-5-5). 이름을 못 읽으면 false
function newerModel(a, b) {
  const v = (id) => String(id).match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/i);
  const x = v(a), y = v(b);
  if (!x || !y || x[1] !== y[1]) return false;
  return Number(x[2]) - Number(y[2]) > 0 || (x[2] === y[2] && Number(x[3] || 0) > Number(y[3] || 0));
}

// 웹 검색·가져오기 도구 이벤트에 붙이는 화면 언어와 무관한 표시(오케스트레이터가 메시지의 웹 호출 수를 센다, 결정 0017 개정)
const webMark = (name) => (name === 'WebSearch' || name === 'WebFetch' ? { web: true } : {});

const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
// Claude Code 설정에서 모델 관련 값만 읽는다(계정 정보는 쓰지 않음)
function claudePrefs() {
  const s = readJson(path.join(claudeDir(), 'settings.json')) || {};
  const main = readJson(process.env.CLAUDE_CONFIG_DIR ? path.join(claudeDir(), '.claude.json') : path.join(os.homedir(), '.claude.json')) || {};
  const extra = Array.isArray(main.additionalModelOptionsCache) ? main.additionalModelOptionsCache : [];
  return { model: typeof s.model === 'string' ? s.model : '', effort: typeof s.effortLevel === 'string' ? s.effortLevel : '', perModel: s.modelSettings || {}, extra };
}

function permArgs(p) {
  switch (p) {
    case 'plan': return ['--permission-mode', 'plan', '--permission-prompts', 'none'];
    case 'edit': return ['--permission-mode', 'acceptEdits', '--permission-prompts', 'none'];
    case 'auto': return ['--permission-mode', 'auto', '--permission-prompts', 'none'];
    case 'full': return ['--dangerously-skip-permissions'];
    default: return ['--permission-mode', 'default', '--permission-prompts', 'none'];
  }
}

// 절대 경로 → Claude Code 권한 규칙의 절대 경로 표기(//c/Users/…)
const ruleRoot = (p) => `//${path.resolve(p).replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => d.toLowerCase()).replace(/^\/+/, '')}`;

// 에이전트가 로그인 파일과 앱 비밀(API 키가 든 설정·접속 토큰), 진짜 브라우저 방식의 앱 전용 프로필(로그인 쿠키·토큰, 결정 0034),
// 방 폴더(참가 코드의 해시·바깥 글, 결정 0035)를 읽지 못하게 한다(이 실행에만 더하는 설정, 기존 설정은 그대로).
// Read 계열 도구만 막는다. 명령 실행까지 허락한 에이전트의 셸은 막지 못한다
// skillOverrides(결정 0054, 설정 cliSkillTrim 을 켰을 때만 오케스트레이터가 준다): Claude Code 가 스스로 싣는 사용자 스킬 목록에서 이 에이전트에 안 붙인 스킬은 이름만("name-only").
// 문서(스킬·설정, 2026-12-17 확인): 값은 "on"·"name-only"·"user-invocable-only"·"off", 키는 스킬 이름, 없는 스킬은 "on", --settings 는 사용자·프로젝트·로컬 설정보다 위이고 관리자 설정보다 아래,
// 마켓플레이스 플러그인 스킬에는 안 먹는다. 사용자 설정 파일과 겹칠 때 객체를 키마다 합치는지는 문서에 없어 확인 못 했다(사용자 파일은 읽지도 쓰지도 않는다)
function crewSettings(appHome, skillOverrides = null, noHooks = false) {
  const app = ruleRoot(appHome);
  const paths = [...LOGIN_FILES.map((f) => `//**/${f}`), ...APP_SECRET_FILES.map((f) => `${app}/${f}`)]; // 목록은 secret-name.js 한곳(파일 보기와 같이 쓴다)
  if (process.env.CODEX_HOME) paths.push(`${ruleRoot(process.env.CODEX_HOME)}/auth.json`);
  return JSON.stringify({ permissions: { deny: paths.map((p) => `Read(${p})`) }, ...(skillOverrides && Object.keys(skillOverrides).length ? { skillOverrides } : {}), ...(noHooks ? { disableAllHooks: true } : {}) });
}

// 앱이 띄우는 실행에서 쓸 일이 없는 Claude Code 도구(결정 0063): 스스로 다시 깨우기(/loop 용), 띄운 하위 에이전트와 다른 세션의 목록(말 걸기용), 코드 리뷰 결과 표시. 하위 에이전트(Agent)와 묶음 실행(Workflow)은 남긴다.
// 2.1.358 을 이 PC 안의 가짜 API 서버로 떠서 확인했다: 셋을 거부하면 첫 글이 103,005 → 93,935자이고 하위 에이전트(Explore)는 그대로 돈다. 더 옛 판은 확인 못 해서 이 판 이상일 때만(opts.trimOk, 오케스트레이터가 판을 본다)
export const TRIM_FROM = '2.1.358';
export const UNUSED_TOOLS = ['ScheduleWakeup', 'ListAgents', 'ReportFindings'];
// 스킬 목록 줄이기(설정 cliSkillTrim)를 켰을 때의 목록 상한(글자). Claude Code 문서: 이름은 늘 남고 덜 부른 스킬의 설명부터 빠진다. 플러그인 스킬도 같이 줄어든다
export const SKILL_LIST_CHARS = 8000;
// 사용자가 목록 크기를 직접 정해 뒀으면(환경 변수, 이 실행이 읽는 사용자·프로젝트 설정) 그 값을 덮지 않는다. 있는 설정을 못 읽으면 정해 둔 것으로 본다
function ownSkillBudget(cwd, permission) {
  if (process.env.SLASH_COMMAND_TOOL_CHAR_BUDGET) return true;
  const files = hookFiles(claudeDir(), cwd, permission); // 이 실행이 읽는 설정 파일(훅을 볼 때와 같은 목록)
  if (!files) return true;
  return files.some((f) => {
    const s = readJson(f);
    if (!s) return fs.existsSync(f);
    return s.skillListingBudgetFraction !== undefined || s.env?.SLASH_COMMAND_TOOL_CHAR_BUDGET !== undefined;
  });
}

function resultText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
  return '';
}

function encode(text, images) {
  const content = [{ type: 'text', text }];
  for (const p of images) {
    try { content.push({ type: 'image', source: { type: 'base64', media_type: mimeOf(p), data: fs.readFileSync(p).toString('base64') } }); } catch { /* 없는 파일은 건너뜀 */ }
  }
  return { type: 'user', message: { role: 'user', content } };
}

// 결과는 냈지만 아직 꺼지는 중인 CLI(대화 id → 꺼지면 풀리는 Promise). 대화 기록을 다 쓰기 전에 같은 대화를 잇지 않게
const exiting = new Map();
const EXIT_MAX_MS = 15000;
// p 가 끝나거나 ms 가 지나면 풀린다
export const atMost = (p, ms) => { let k; return Promise.race([p, new Promise((r) => { k = setTimeout(r, ms); })]).finally(() => clearTimeout(k)); };
// 부르면 그 자리에서 끝나는 도구(뒤에서 계속 도는 일이 없다). 여기 없는 도구를 쓴 차례는 CLI 가 다 꺼진 뒤에 끝낸다
const QUICK_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'TodoWrite', 'ToolSearch']);

export default {
  id: 'claude',
  // 손자 프로세스가 출력을 쥐고 있으면 닫힘이 안 올 수 있어 상한을 둔다
  settled: (id) => { const p = exiting.get(id); return p ? atMost(p, EXIT_MAX_MS + 3000) : null; }, label: 'Claude', get sub() { return tr('Claude Code CLI · 구독 로그인'); }, kind: 'cli', color: '#d97757',
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  caps: { images: true, steer: true, resume: true, tools: true, connectors: true, permissions: true, browser: true, skillRead: true, sealed: true }, // sealed: 앱이 읽기 전용·웹 막기·사용자 MCP 서버 빼기를 다 걸 수 있다(결정 0058). browser: 내장 브라우저 커넥터의 위험 도구를 막을 수 있다(결정 0029)
  login: { command: 'claude', get hint() { return tr('열린 터미널에서 /login 을 입력해 로그인해줘.'); } },

  // out: 못 쓴다고 확인된 때만 참(미설치, 키 없음, 로그인 안 됨이라고 답함). 시간 초과나 읽지 못한 답은 모르는 것이라 넣지 않는다(다른 AI 로 넘기는 기준, 결정 0022)
  async detect(settings) {
    const auth = authEnv(settings, 'claude');
    const v = await runQuick('claude', ['--version']);
    if (v.code === -1) return { installed: false, out: true, note: tr('Claude Code CLI 미설치 (npm i -g @anthropic-ai/claude-code)') };
    const version = v.out.trim().split(/\s+/)[0] || '';
    if (auth.mode === 'apikey') return { installed: true, version, loggedIn: auth.hasKey, out: !auth.hasKey, authMode: 'apikey', account: tr('API 키 · 사용한 만큼 과금'), note: auth.hasKey ? '' : tr('API 키를 입력해줘 (설정 → API 키)') };
    const a = await runQuick('claude', ['auth', 'status'], 15000, { unset: auth.unset });
    let info = {};
    try { info = JSON.parse(a.out); } catch { /* 형식이 다르면 비움 */ }
    return {
      installed: true, version, loggedIn: !!info.loggedIn, out: info.loggedIn === false, authMode: 'login',
      account: info.email ? `${info.email} · ${info.subscriptionType || info.authMethod || ''}` : '',
      note: info.loggedIn ? '' : tr('로그인 필요'),
    };
  },

  // version: 지금 깔린 Claude Code 버전(탐지 결과). 모르면 최신으로 본다
  async models(settings, { version = '' } = {}) {
    const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
    const prefs = claudePrefs();
    const base = (id) => String(id || '').replace(/\[1m\]$/i, '');
    const aliases = ALIASES.map((m) => {
      // 서버가 준 추가 목록(예: claude-fable-5-1[1m])에 같은 계열이 있으면 그 버전
      const fromCli = prefs.extra.map((x) => String(x?.value || '')).find((v) => v.startsWith(`claude-${m.id}-`));
      const before = beforeFor(m.id, version);
      const seen = trustSeen(m.id, observedModels[m.id], version, settings?.claudeSeenOn?.[m.id]) ? observedModels[m.id] : '';
      const resolved = seen || fromCli || before || KNOWN[m.id];
      const source = seen ? tr('실행에서 확인') : fromCli ? tr('Claude Code 목록') : before ? tr('이 Claude Code 버전의 최신') : tr('앱이 아는 최신');
      const mine = prefs.model === m.id || base(prefs.model) === base(resolved);
      // 네 화면(Claude Code)에선 기본 모델에 전체 노력 설정(effortLevel)이 쓰여서 그 값을 기본으로 본다
      const myEffort = mine ? (prefs.effort || prefs.perModel?.[base(resolved)]?.effortLevel || '') : '';
      return {
        ...m, efforts, resolved, label: `${claudeModelName(base(resolved))}${mine ? ` (${tr('내 기본')})` : ''}`,
        description: tr('{name} 최신 버전으로 항상 연결돼({source}: {id})', { name: m.label, source, id: resolved }),
        defaultEffort: myEffort, recommendedEffort: 'medium', mine,
      };
    });
    return [...aliases, ...FIXED.map(({ need, ...m }) => {
      const pin = need && versionAtLeast(version, need) === false ? tr('버전 고정, Claude Code {v} 이상 필요', { v: need }) : tr('버전 고정');
      // Claude Code 기본 모델을 버전까지 적어 두었고 그 버전으로 이어지는 별칭이 없으면 여기에 내 기본 표시를 붙인다
      const mine = !aliases.some((a) => a.mine) && base(prefs.model) === m.id;
      return { ...m, efforts, label: `${claudeModelName(m.id)} (${pin}${mine ? `, ${tr('내 기본')}` : ''})`, ...(mine ? { mine, defaultEffort: prefs.effort || prefs.perModel?.[m.id]?.effortLevel || '' } : {}) };
    })];
  },

  run(opts, emit) {
    const { agent, prompt, system, images = [], cwd, resumeId, mcpConfigPath, addDirs = [], tmpDir } = opts;
    const args = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose',
      '--include-partial-messages', '--replay-user-messages'];
    if (agent.model) args.push('--model', agent.model);
    if (agent.effort) args.push('--effort', agent.effort);
    args.push(...permArgs(agent.permission));
    // 읽기 전용 에이전트는 작업 폴더의 설정을 읽지 않는다. claude -p 는 폴더 신뢰를 묻지 않아서,
    // 받아 온 저장소를 읽기만 시켜도 그 저장소 설정의 훅이 돌 수 있다
    if (agent.permission === 'plan') args.push('--setting-sources', 'user');
    // 스킬 목록 줄이기를 켰고(skillOverrides 가 온다) 확인한 판이면 글자 상한으로 줄인다. 아니면 전처럼 안 붙인 스킬은 이름만.
    // 스킬 폴더의 목록이 원래 상한보다 작으면(fewSkills) 상한만으로는 안 줄어서 이름만도 같이 쓴다
    const capSkills = !!opts.skillOverrides && opts.trimOk === true && !ownSkillBudget(cwd, agent.permission);
    const settingsFile = path.join(tmpDir, `settings-${crypto.randomUUID()}.json`);
    fs.writeFileSync(settingsFile, crewSettings(path.dirname(tmpDir), capSkills && !opts.fewSkills ? null : opts.skillOverrides, opts.settings?.cliHooks !== 'all' && hooksOff(hookFiles(claudeDir(), cwd, agent.permission), claudeDir())));
    args.push('--settings', settingsFile); // JSON 을 명령줄에 직접 넣지 않으려고 파일로 넘긴다
    let sysFile = null;
    if (system) {
      sysFile = path.join(tmpDir, `sys-${crypto.randomUUID()}.md`);
      fs.writeFileSync(sysFile, system);
      args.push('--append-system-prompt-file', sysFile);
    }
    if (resumeId) args.push('--resume', resumeId, ...(opts.forkSession ? ['--fork-session'] : []));
    if (mcpConfigPath) args.push('--mcp-config', mcpConfigPath);
    // 공부하기(결정 0044, opts.strictMode): 웹 글을 읽는 실행이라 사용자가 CLI 설정(.mcp.json·~/.claude.json·플러그인)에 넣은 MCP 서버를 싣지 않는다.
    // 문서(CLI 참조, 2026-12-10 확인): --strict-mcp-config 는 그런 설정의 서버를 건너뛰고 --mcp-config 로 준 것만 싣는다(관리자 managed-mcp.json 은 따로)
    // outerTools false(결정 0056): 에이전트에 붙인 커넥터만 켠다. 사용자의 MCP 서버를 다 켜면 실행마다 몇 초와 2만 토큰쯤이 더 든다(한 PC 실측)
    if (opts.strictMode || opts.outerTools === false) args.push('--strict-mcp-config');
    // 앱이 붙인 내장 커넥터(결정 0029): 고른 도구만 도구 이름마다 묻지 않고 쓰게 하고(앱은 권한 질문을 받지 못한다), 위험 도구는 Claude 의 도구 목록에서 빼고,
    // 파일을 쓰는 인자(filename)를 준 호출은 거부한다(인자 규칙은 설정 파일에선 건너뛰어서 --disallowedTools 로만 준다). 전부 허용(건너뛰기)에서는 허용 목록이 아무것도 줄이지 않아 차단 목록만 남는다
    // 쓸 일이 없는 도구(결정 0063). 에이전트마다 목록이 다르면 도구 설명 캐시를 나눠 쓰지 못해서 늘 같은 순서로 맨 앞에 둔다.
    // 앱이 켠 가벼운 실행(noSub: 표식 안의 글만 읽고 글로 답한다)은 하위 에이전트와 묶음 실행도 뺀다. 사용자가 켠 가벼운 에이전트에는 남긴다
    const deny = opts.trimOk === true ? [...UNUSED_TOOLS, ...(opts.noSub || capSkills ? ['Workflow'] : []), ...(opts.noSub ? ['Agent'] : [])] : [];
    for (const c of opts.connectors || []) {
      if (!c.tools) continue;
      if (c.tools.allow?.length) args.push('--allowedTools', ...c.tools.allow.map((n) => `mcp__${c.key}__${n}`));
      deny.push(...(c.tools.deny || []).map((n) => `mcp__${c.key}__${n}`), ...(c.tools.denyArgs || []).map(({ tool, arg }) => `mcp__${c.key}__${tool}(${arg}:*)`));
    }
    // 방(결정 0035): 사용자가 참가 명령을 Claude Code 의 사용자 범위에 넣었으면 앱이 띄운 이 실행에도 방 도구가 붙을 수 있어서, 지금 있는 방마다
    // 그 서버의 도구를 통째로 뺀다(문서: 이름만 쓴 거부 규칙은 도구를 목록에서 빼고, mcp__<서버> 는 그 서버의 모든 도구에 맞는다).
    // 방의 한 번 실행과 바깥 보고를 읽는 기준 판정(결정 0039, opts.noWeb)은 웹 가져오기·웹 검색도 뺀다(바깥 글을 읽는 실행이라 밖으로 보내는 길을 줄인다)
    deny.push(...(opts.roomServers || []).map((k) => `mcp__${k}`), ...(opts.strictRead || opts.noWeb ? ['WebFetch', 'WebSearch'] : []));
    // 저절로 시작한 우체통 일(결정 0058, opts.shut): 읽기 전용이어도 사용자 설정이 미리 허용한 명령(예: Bash(curl:*))은 돌 수 있어서, 명령과 쓰기 도구를 통째로 거부한다(거부가 허용보다 먼저)
    if (opts.shut) deny.push('Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit');
    // 조사 차례(결정 0017 개정, opts.webSearch): 웹 검색·웹 가져오기를 묻지 않고 쓰게 허용 규칙으로 준다. 문서(권한·권한 모드·CLI 참조, 2026-12-08 확인): 둘 다 승인이 필요한 도구이고,
    // plan 모드에서는 허용 규칙이 없으면 auto 모드 분류기로 가거나(쓸 수 있을 때) 승인 질문으로 가는데 --permission-prompts none 은 그 질문을 거부한다. 이름만 쓴 허용 규칙은 그 도구의 모든 호출을 허락한다.
    // 위 noWeb·strictRead(거부)와는 같이 붙지 않는다
    // 웹을 연 실행의 웹 가져오기는 이 컴퓨터 자신(앱 서버 등)을 부르지 않게 루프백 주소를 거부 규칙으로 막는다(내장 브라우저 커넥터의 자기 주소 차단과 같은 취지).
    // 문서(권한·도구 참조·오류, 2026-12-09 확인): WebFetch(domain:<호스트>) 는 주소의 호스트 이름에 맞고(대소문자 무시), 거부는 어느 단계에서든 허용보다 이긴다.
    // WebFetch 는 점이 없는 호스트(localhost 등)를 요청 전에 거절한다(v2.1.268 부터). IP 주소·[::1] 표기가 이 규칙에 맞는지는 문서에 없어 확인 못 했고,
    // 다른 루프백 표기(127.0.0.2 등)나 루프백으로 풀리는 이름은 못 막는다
    if (opts.webSearch && !opts.noWeb && !opts.strictRead) {
      args.push('--allowedTools', 'WebSearch', 'WebFetch');
      deny.push('WebFetch(domain:127.0.0.1)', 'WebFetch(domain:localhost)', 'WebFetch(domain:[::1])');
    }
    // 사용자가 이 답에서만 허락한 외부 도구(결정 0056 개정). 위의 거부 규칙과 사용자의 거부 규칙이 늘 이긴다
    if (opts.allowTools?.length) args.push('--allowedTools', ...opts.allowTools);
    if (deny.length) args.push('--disallowedTools', ...deny);
    for (const d of addDirs) args.push('--add-dir', d);
    if (agent.light) args.push('--safe-mode');

    const h = makeHandle();
    const auth = authEnv(opts.settings, 'claude');
    const child = spawnCli('claude', args, { cwd, env: { ...auth.env, OFFICE_CREW_AGENT: '1', ...(capSkills ? { SLASH_COMMAND_TOOL_CHAR_BUDGET: String(SKILL_LIST_CHARS) } : {}) }, unset: [...auth.unset, ...browserEnvUnset(opts.connectors)] });
    const feeder = new TurnFeeder(child, encode);
    const tools = new Map();
    let text = '', sessionId = resumeId || null, errorMsg = null, stderr = '', stopped = false, started = false, compacted = false;
    let bg = false; // 결과 뒤에도 더 나올 수 있는 도구를 썼는지(QUICK_TOOLS 밖의 도구 전부: 명령은 오래 걸리면 저절로 뒤로 넘어가고, CLI 는 그 끝을 기다렸다가 한 번 더 답한다)
    let over = false; // 결과를 받고 이 차례를 이미 끝냈는지(그 뒤 출력은 버린다)
    // 허락이 없어 거절된 외부 도구 호출(결정 0056 개정: 앱이 사용자에게 묻는다). 도구 결과의 거절 문구(Claude Code 2.1.354 의 진짜 기록에서 확인)와
    // 결과의 permission_denials(공식 문서) 가운데 어느 쪽으로 와도 읽는다
    const calls = new Map(); // 외부 도구 호출 id → { tool_name, tool_input }
    const refused = new Map();
    const noteCall = (b) => { if (String(b.name).startsWith('mcp__')) calls.set(b.id, { tool_name: b.name, tool_input: b.input }); };
    const noteRefusal = (b) => { if (b.is_error && calls.has(b.tool_use_id) && resultText(b.content).startsWith(REFUSED)) refused.set(b.tool_use_id, calls.get(b.tool_use_id)); };
    const deniedOut = () => (refused.size ? { denied: [...refused.values()] } : {});
    let mainModel = ''; // 대화 맥락 %(결정 0050): 결과의 모델별 사용량에서 주 모델의 맥락 창 크기를 찾는다

    onLines(child.stdout, (line) => {
      const ev = parseJsonLine(line);
      if (!ev || over) return;
      if (ev.parent_tool_use_id) {
        bg = true;
        // 서브에이전트 활동은 도구 블록으로만 보여준다. parent: 그 서브에이전트를 띄운 주 에이전트의 도구 호출(Task·Agent) id. 화면이 지금 도는 서브에이전트 수를 센다
        const content = ev.message?.content;
        const parent = String(ev.parent_tool_use_id);
        if (ev.type === 'assistant' && Array.isArray(content)) {
          for (const b of content) if (b.type === 'tool_use') { tools.set(b.id, b.name); noteCall(b); emit({ type: 'tool', id: b.id, name: `↳ ${b.name}`, input: b.input, status: 'running', sub: true, parent, ...webMark(b.name) }); }
        } else if (ev.type === 'user' && Array.isArray(content)) {
          for (const b of content) if (b.type === 'tool_result') noteRefusal(b);
          for (const b of content) if (b.type === 'tool_result') emit({ type: 'tool', id: b.tool_use_id, name: `↳ ${tools.get(b.tool_use_id) || 'tool'}`, status: b.is_error ? 'error' : 'done', output: resultText(b.content).slice(0, 4000), sub: true, parent, ...webMark(tools.get(b.tool_use_id)) });
        }
        return;
      }
      switch (ev.type) {
        case 'system':
          if (ev.subtype === 'init') {
            sessionId = ev.session_id;
            emit({ type: 'session', id: ev.session_id });
            emit({ type: 'meta', model: ev.model });
            mainModel = typeof ev.model === 'string' ? ev.model : '';
            if (agent.model && ev.model && agent.model !== ev.model) {
              observedModels[agent.model] = ev.model;
              onObserve?.(agent.model, ev.model, typeof ev.claude_code_version === 'string' ? ev.claude_code_version : ''); // 이 실행의 CLI 버전(없으면 앱이 탐지한 버전을 쓴다)
            }
          } else if (ev.subtype === 'compact_boundary') compacted = true; // 대화가 압축됐다: 앱이 앞서 보낸 블록 기록이 더는 맞지 않는다(Claude 만 이 이벤트를 낸다)
          else if (ev.subtype === 'api_retry') emit({ type: 'notice', text: tr('API 재시도 중… ({n}/{max})', { n: ev.attempt ?? '', max: ev.max_retries ?? '' }) });
          break;
        case 'stream_event': {
          const e = ev.event;
          if (e?.type === 'content_block_delta') {
            if (e.delta?.type === 'text_delta') { text += e.delta.text; emit({ type: 'text', text: e.delta.text }); }
            else if (e.delta?.type === 'thinking_delta') emit({ type: 'thinking', text: e.delta.thinking });
          } else if (e?.type === 'message_start' && started && text && !text.endsWith('\n')) {
            text += '\n\n'; emit({ type: 'text', text: '\n\n' });
          } else if (e?.type === 'message_start') started = true;
          break;
        }
        case 'assistant': {
          // 대화 맥락 %(결정 0050): 주 에이전트의 API 호출 하나가 본 입력(새 입력 + 캐시 읽기 + 캐시 쓰기). 결과의 usage 는 여러 호출의 합이라 쓰지 않는다
          const cu = ev.message?.usage;
          if (cu) { const n = (cu.input_tokens || 0) + (cu.cache_read_input_tokens || 0) + (cu.cache_creation_input_tokens || 0); if (n > 0) emit({ type: 'context', tokens: n }); }
          for (const b of ev.message?.content || []) {
            if (b.type === 'tool_use' && !QUICK_TOOLS.has(b.name)) bg = true;
            if (b.type === 'tool_use') noteCall(b);
            if (b.type === 'tool_use' && !tools.has(b.id)) { tools.set(b.id, b.name); emit({ type: 'tool', id: b.id, name: b.name, input: b.input, status: 'running', ...webMark(b.name) }); }
          }
          break;
        }
        case 'user': {
          const content = ev.message?.content;
          const isToolResult = Array.isArray(content) && content.some((b) => b.type === 'tool_result');
          if (isToolResult) {
            for (const b of content) if (b.type === 'tool_result') noteRefusal(b);
            for (const b of content) if (b.type === 'tool_result') emit({ type: 'tool', id: b.tool_use_id, name: tools.get(b.tool_use_id), status: b.is_error ? 'error' : 'done', output: resultText(b.content).slice(0, 4000), ...webMark(tools.get(b.tool_use_id)) });
          } else feeder.ack(); // --replay-user-messages: 보낸 메시지가 소비됨
          break;
        }
        case 'rate_limit_event': {
          const info = ev.rate_limit_info || {};
          const windows = {};
          for (const [k, v] of Object.entries(info.unifiedWindows || {})) windows[k] = { pct: Math.round((v.utilization ?? 0) * 100), resetsAt: v.resetsAt };
          if (!Object.keys(windows).length && info.rateLimitType) windows[info.rateLimitType] = { pct: null, resetsAt: info.resetsAt };
          emit({ type: 'limits', provider: 'claude', windows, status: info.status });
          break;
        }
        case 'result': {
          for (const d of Array.isArray(ev.permission_denials) ? ev.permission_denials : []) if (d?.tool_name) refused.set(d.tool_use_id || `${d.tool_name}#${refused.size}`, d);
          const u = ev.usage || {};
          // usage 는 주 에이전트 몫만이라 하위 에이전트까지 든 modelUsage 와 비용 누적도 그대로 싣는다. 이번 몫 계산은 오케스트레이터가 한다(결정 0012)
          emit({ type: 'usage', input: u.input_tokens || 0, output: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cost: ev.total_cost_usd || 0,
            tree: { modelUsage: ev.modelUsage ?? null, totalCost: ev.total_cost_usd ?? null } });
          const cw = mainModel && ev.modelUsage?.[mainModel]?.contextWindow; // CLI 가 알린 주 모델의 맥락 창 크기(있을 때만)
          if (Number.isFinite(cw) && cw > 0) emit({ type: 'context', window: cw });
          if (ev.is_error || (ev.subtype && ev.subtype !== 'success')) errorMsg = (typeof ev.result === 'string' && ev.result) || ev.subtype || tr('실행 오류');
          else errorMsg = null;
          feeder.result();
          // 결과를 받았고 더 보낼 말도 없으면 CLI 가 다 꺼지기를 기다리지 않고 이 차례를 끝낸다(끄는 데 1~2초, 결정 0056). 커넥터나 외부 도구를 켠 실행(브라우저 프로필 등을 놓아야 한다),
          // 명령·하위 에이전트를 쓴 실행, 도중에 추가 지시를 받은 실행, 오류는 지금처럼 다 꺼진 뒤에. 같은 대화를 이을 때는 꺼지기를 기다린다(settled)
          if (feeder.closed && feeder.sent === 1 && !stopped && !errorMsg && !bg && !mcpConfigPath && (opts.strictMode || opts.outerTools === false)) {
            over = true;
            const gone = new Promise((r) => { child.once('close', r); });
            if (sessionId) { exiting.set(sessionId, gone); gone.then(() => { if (exiting.get(sessionId) === gone) exiting.delete(sessionId); }); }
            const late = setTimeout(() => killTree(child), EXIT_MAX_MS);
            late.unref?.();
            gone.then(() => clearTimeout(late));
            h.resolve({ text, providerSessionId: sessionId, error: null, stopped: false, ...deniedOut(), ...(compacted ? { compacted: true } : {}) });
          }
          break;
        }
        default: break;
      }
    });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.on('error', (e) => { errorMsg = e.message; });
    child.on('close', (code) => {
      feeder.close();
      if (sysFile) fs.rmSync(sysFile, { force: true });
      fs.rmSync(settingsFile, { force: true });
      const err = stopped ? null : (errorMsg || (code !== 0 ? (stderr.trim().split('\n').slice(-3).join(' ') || tr('종료 코드 {code}', { code })) : null));
      // errorFrom: 오류를 결과 이벤트가 아니라 stderr 끝줄에서 만들었다(로그인 판정을 CLI 고유 문구로 좁힌다, failover.js 의 isLoginError)
      h.resolve({ text, providerSessionId: sessionId, error: err, stopped, ...deniedOut(), ...(compacted ? { compacted: true } : {}), ...(err && !errorMsg && stderr.trim() ? { errorFrom: 'stderr' } : {}) });
    });

    // 이어 간 대화는 첫 요청 때 기록한 시스템 지시를 압축 전까지 그대로 쓴다(Claude Code CLI 문서 "System prompt flags in resumed conversations").
    // 그래서 위의 지시 파일은 이어 간 대화에 닿지 않는다. 바뀐 역할 노트처럼 그 대화가 못 받은 것은 오케스트레이터가 프롬프트 앞에 붙여 준다(결정 0013 개정, 0023)
    feeder.send(prompt, images);
    return {
      done: h.done,
      steer: (t) => feeder.send(t),
      stop: () => { stopped = true; feeder.close(); return killTree(child); }, // 끄기가 끝나면 풀리는 Promise(앱을 끌 때·강제 종료 때 기다린다)
    };
  },
};
