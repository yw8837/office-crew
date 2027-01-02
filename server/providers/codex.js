// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// OpenAI Codex CLI 어댑터: codex exec --json (ChatGPT 구독 로그인). 한도는 로컬 rollout 기록에서 읽는다
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnCli, onLines, parseJsonLine, killTree, makeHandle, runQuick, guessTier, authEnv, browserEnvUnset } from './util.js';
import { tr } from '../i18n.js';

// 기본 계정은 ~/.codex(또는 CODEX_HOME). 추가 계정은 앱 데이터 폴더 아래 계정마다 따로 둔 폴더를 CODEX_HOME 으로 넘긴다
export const defaultCodexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

const FALLBACK_MODELS = [
  { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
  { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra' },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' },
];

export const LIGHT_OFF = ['plugins', 'apps', 'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser', 'image_generation', 'multi_agent', 'goals', 'skill_search', 'tool_suggest', 'remote_plugin'];
// 앱이 붙인 내장 브라우저 커넥터(crew-browser·crew-aside, 결정 0029·0034)와 겹치는 Codex 자체 브라우저·컴퓨터 사용 기능(LIGHT_OFF 가운데 그 넷만. 플러그인·앱·이미지 생성 등은 건드리지 않는다).
// 진짜 Codex 가 우리 도구 대신 자체 도구(cua_repl 등)를 먼저 집은 것을 봤다(2026-11-28, 2번 중 2번). Codex 0.172.0 의 도움말에 --disable <FEATURE>(= -c features.<이름>=false)가 있고
// 기능 목록에 넷 다 있다(읽기 명령으로 확인). 끈 뒤 그 도구가 실제로 빠지는지, 옛 Codex 가 모르는 이름에 오류를 내는지는 진짜 실행으로 확인 못 했다(결정 0029 개정)
export const BROWSER_OFF = ['browser_use', 'browser_use_external', 'computer_use', 'in_app_browser'];
// 방 서버 끄기(결정 0035, run 의 설명): 소스로 확인한 Codex 판(이보다 옛 판·판을 모르면 넘기지 않는다)과, 끈 항목에 넣는 자리 표시 명령(띄우지 않으니 없는 이름이어도 된다)
export const ROOM_OFF_FROM = '0.172.0';
// 스킬 목록(결정 0054·0026 개정 2027-01-02): Codex 는 사용자 스킬 폴더의 이름·설명·경로를 새 대화마다 싣는다. LIGHT_OFF 의 기능을 다 꺼도 남는다.
// 0.172.0 의 `codex debug prompt-input`(AI 호출 없이 보낼 글만 보여 준다)으로 둘 다 확인했다: include_instructions=false 는 목록을 통째로 빼고, omit_skill_descriptions 는 이름·경로만 남긴다.
// 뒤엣것은 Codex 가 "개발 중"으로 표시한 기능이라 켜면 나오는 안내를 끄고, --enable 대신 -c 로 준다(나중 판에서 이름이 없어지면 --enable 은 오류로 끝나고 -c 는 무시된다, 0.172.0 에서 없는 이름으로 확인). 옛 판은 확인 못 해서 이 판 이상일 때만 넘긴다(opts.trimOk, 오케스트레이터가 판을 본다)
export const TRIM_FROM = '0.172.0';
const SKILLS_NONE = ['-c', 'skills.include_instructions=false'];
// 답할 사람이 없는 질문 도구(결정 0063, exec 에는 답할 화면이 없고 앱에는 질문 블록이 따로 있다)와, 가벼운 모드에 남아 있던 협업 도구.
// 0.172.0 소스: 모델 목록이 정한 협업 판이 기능 값(--disable multi_agent)보다 먼저이고 agents.enabled=false 는 그보다 먼저다. 사용자가 켠 multi_agent_v2 는 다시 그보다 먼저라 같이 끈다. 가짜 API 서버로 떠서 확인: 가벼운 모드 57,377 → 42,068자, 보통 113,847 → 110,874자
const NO_ASK = ['-c', 'tools.experimental_request_user_input.enabled=false'];
const NO_TEAM = ['-c', 'agents.enabled=false', '-c', 'features.multi_agent_v2=false'];
const SKILLS_NAMES = ['-c', 'features.omit_skill_descriptions=true', '-c', 'suppress_unstable_features_warning=true'];
export const ROOM_OFF_COMMAND = 'office-crew-room-off';

function sandbox(p) {
  if (p === 'full') return null;
  return p === 'edit' || p === 'auto' ? 'workspace-write' : 'read-only';
}

// 최근 날짜 폴더부터 rollout 파일 경로를 12개쯤 모은다(그 날 폴더는 다 담는다). 폴더가 없거나 못 읽으면 null.
// 한도 다시 읽기(server/limit-watch.js)가 1분마다 바뀌었는지 볼 때도 쓴다(폴더 몇 개 목록만 읽고 파일 내용은 안 읽는다)
export function codexRolloutFiles(home = defaultCodexHome()) {
  const base = path.join(home, 'sessions');
  const files = [];
  try {
    const years = fs.readdirSync(base).filter((x) => /^\d{4}$/.test(x)).sort().reverse();
    outer: for (const y of years) {
      for (const m of fs.readdirSync(path.join(base, y)).sort().reverse()) {
        for (const d of fs.readdirSync(path.join(base, y, m)).sort().reverse()) {
          const dir = path.join(base, y, m, d);
          for (const f of fs.readdirSync(dir)) if (f.startsWith('rollout-')) files.push(path.join(dir, f));
          if (files.length >= 12) break outer;
        }
      }
    }
  } catch { return null; }
  return files;
}

// 최신 rollout 파일들에서 rate_limits 를 찾는다(최근 날짜 폴더부터)
export function readCodexLimits(threadId, home = defaultCodexHome(), provider = 'codex') {
  const files = codexRolloutFiles(home);
  if (!files) return null;
  const target = threadId ? files.find((f) => f.includes(threadId)) : null;
  const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
  const ordered = target ? [target] : files.map((f) => [f, mtime(f)]).sort((a, b) => b[1] - a[1]).map((x) => x[0]).slice(0, 4);
  for (const f of ordered) {
    let text;
    try {
      const st = fs.statSync(f);
      const fd = fs.openSync(f, 'r');
      const len = Math.min(st.size, 2_000_000);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, st.size - len);
      fs.closeSync(fd);
      text = buf.toString('utf8');
    } catch { continue; }
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"rate_limits"')) continue;
      const ev = parseJsonLine(lines[i]);
      const rl = ev?.payload?.rate_limits;
      if (!rl) continue;
      const windows = {};
      for (const k of ['primary', 'secondary']) {
        const w = rl[k];
        if (w) windows[w.window_minutes >= 10000 ? 'seven_day' : w.window_minutes <= 300 ? 'five_hour' : k] = { pct: Math.round(w.used_percent), resetsAt: w.resets_at, windowMinutes: w.window_minutes };
      }
      return { provider, windows, plan: rl.plan_type || '', observedAt: Date.parse(ev.timestamp) || Date.now() };
    }
  }
  return null;
}

function tomlStr(s) { return JSON.stringify(String(s)); }

// 조사 차례의 웹 검색(결정 0017 개정)에 쓰는 기본 제공자 확인. Codex 0.172.0 소스 기준: 요즘 모델(Responses Lite)에는 서버 쪽 검색 도구가 안 실리고 확장 검색 도구(web.run)가 실리는데,
// 그 도구는 내장 openai 가 아닌 제공자(config.toml 에 사용자가 직접 정의한 것)에선 supports_standalone_web_search 가 켜져 있어야 붙는다(기본 꺼짐).
// 설정 파일은 읽지 않고 `codex doctor --json` 의 config.load 칸 "model provider" 값으로 안다. 내장·예약 id 는 덮어쓰면 Codex 가 설정 읽기를 거부하고(예약 id 검사),
// 설정에 없는 id 를 덮어쓰면 이름 없는 제공자가 생겨 역시 거부한다. 그래서 TOML 키로 안전한 글자만 받고 내장 id 는 뺀다.
// 돌려주는 값: 보고서를 못 읽었으면(출력이 보고서가 아님·그 칸 없음·시간 초과로 잘림) null = 다음 탐지에서 다시 읽는다.
// 읽었으면 { id }. 내장·예약 id 이거나 키로 못 쓰는 값(Codex 가 가린 <redacted> 등)이면 id 는 null = 덮어쓰기를 안 붙이고 다시 읽지도 않는다
const BUILTIN_PROVIDERS = new Set(['openai', 'amazon-bedrock', 'amazon-bedrock-runtime', 'gcp', 'ollama', 'lmstudio', 'ollama-chat']);
export function doctorProvider(doctorOut) {
  const s = String(doctorOut || '');
  let rep = null;
  try { rep = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); } catch { return null; }
  const v = rep?.checks?.['config.load']?.details?.['model provider'];
  if (typeof v !== 'string') return null;
  return { id: /^[A-Za-z0-9_-]{1,64}$/.test(v) && !BUILTIN_PROVIDERS.has(v) ? v : null };
}

// config.toml 이 OpenAI 말고 다른 제공자를 기본으로 정했는지. 프로필을 쓰면 어느 제공자인지 여기서 알 수 없어서 정한 것으로 본다. 파일이 없으면 거짓, 못 읽으면 참
export function ownProvider(home) {
  let cfg;
  try { cfg = fs.readFileSync(path.join(home, 'config.toml'), 'utf8'); } catch (e) { return e.code !== 'ENOENT'; }
  const top = cfg.split(/^\s*\[/m)[0];
  const id = top.match(/^\s*model_provider\s*=\s*["']([^"']*)["']/m)?.[1];
  return (!!id && id !== 'openai') || /^\s*profile\s*=/m.test(top);
}

// models_cache.json(models() 가 읽는 Codex 의 모델 목록 캐시)이 그 모델을 Responses Lite 라고 했는지. 모델을 안 정했거나 목록에 없으면 false(모름)
export function liteModel(model, home = defaultCodexHome()) {
  if (!model) return false;
  try {
    const own = path.join(home, 'models_cache.json');
    const cache = JSON.parse(fs.readFileSync(fs.existsSync(own) ? own : path.join(defaultCodexHome(), 'models_cache.json'), 'utf8'));
    return (cache.models || []).some((m) => (m.slug || m.id) === model && m.use_responses_lite === true);
  } catch { return false; }
}

// GPT-6.1-Sol → GPT-6.1 Sol (Codex 앱의 모델 고르기와 같은 표기)
export function codexName(name = '') { return String(name).replace(/^(GPT-[\d.]+)-(?=[A-Za-z])/, '$1 '); }

// 계정 하나 = Codex 프로바이더 하나(id 는 기본 'codex', 추가 계정은 'codex-<계정id>'). 한도·쉬는 시간·라우팅이 계정마다 따로 간다
export function makeCodex({ id = 'codex', name = '', home = null } = {}) {
  const codexHome = () => home || defaultCodexHome();
  const homeEnv = home ? { CODEX_HOME: home } : {};
  // 이 계정의 기본 제공자 id(doctorProvider 가 준 id, 모르면 null)와 그걸 읽는 배경 작업(탐지 때. 읽기에 실패하면 다음 탐지에서 다시)
  let customProvider = null;
  let providerRead = null;
  return {
  id, base: 'codex', account: name, home, label: name ? `ChatGPT · Codex (${name})` : 'ChatGPT · Codex',
  get sub() { return name ? tr('Codex CLI · 추가 ChatGPT 계정') : tr('Codex CLI · ChatGPT 구독 로그인'); }, kind: 'cli', color: '#10a37f',
  // 모델마다 실제 단계는 models_cache.json 에서 읽고, 이건 목록이 없을 때 쓰는 기본값(Codex 캐시와 같은 단계)
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  // browser: 내장 브라우저 커넥터의 위험 도구를 막을 수 있다. mcpCwd: MCP 서버의 작업 폴더를 정할 수 있다(mcp_servers.<키>.cwd, 결정 0029)
  caps: { images: true, steer: false, resume: true, tools: true, connectors: true, permissions: true, browser: true, mcpCwd: true, skillRead: true },
  login: { command: 'codex login', env: home ? homeEnv : null, get hint() { return name ? tr('브라우저가 열리면 "{name}"으로 쓸 ChatGPT 계정으로 로그인해줘(다른 계정이면 먼저 로그아웃).', { name }) : tr('브라우저가 열리면 ChatGPT 계정으로 로그인해줘.'); } },

  async detect(settings) {
    const auth = authEnv(settings, 'codex');
    const v = await runQuick('codex', ['--version']);
    if (v.code === -1) return { installed: false, out: true, note: tr('Codex CLI 미설치') };
    if (auth.mode === 'apikey' && name) return { installed: true, version: v.out.trim().split(/\s+/).pop(), loggedIn: false, out: true, authMode: 'apikey', account: '', note: tr('추가 계정은 구독 로그인에서만 써. API 키 모드는 기본 Codex 에서 써줘.') };
    // 기본 제공자 id 읽기(결정 0017 개정): 계정마다, 배경에서(탐지는 안 기다린다), 45초 상한. 읽으면 앱을 다시 켤 때까지 그 값을 쓰고,
    // 못 읽으면(실행 실패·시간 초과·보고서 아님) 모르는 채로 두고 다음 탐지(30분마다·새로고침)에서 다시 읽는다.
    // --network-only 는 설정 읽기·네트워크 환경·제공자 HTTP·웹소켓 핸드셰이크만 본다(모델 요청 없음). 보고서는 Codex 가 가린 JSON 이고 그중 제공자 id 하나만 메모리에 둔다.
    // 작업 폴더는 계정 폴더(CODEX_HOME)로 둔다: Codex 는 작업 폴더에서 저장소 뿌리까지 올라가며 .codex/config.toml(프로젝트 설정)을 읽는데,
    // 앱 서버가 뜬 폴더의 프로젝트 설정이 끼지 않게 한다(Codex 는 CODEX_HOME 과 같은 .codex 는 건너뛴다, 0.172.0 소스)
    if (!providerRead) {
      const ch = codexHome();
      providerRead = runQuick('codex', ['doctor', '--json', '--network-only'], 45000, { env: { ...auth.env, ...homeEnv }, unset: auth.unset, cwd: fs.existsSync(ch) ? ch : undefined })
        .then((r) => {
          const got = doctorProvider(r.out);
          if (got) customProvider = got.id; else providerRead = null;
        }, () => { providerRead = null; });
    }
    if (auth.mode === 'apikey') return { installed: true, version: v.out.trim().split(/\s+/).pop(), loggedIn: auth.hasKey, out: !auth.hasKey, authMode: 'apikey', account: tr('API 키 · 사용한 만큼 과금'), note: auth.hasKey ? '' : tr('API 키를 입력해줘 (설정 → API 키)') };
    const s = await runQuick('codex', ['login', 'status'], 15000, { env: homeEnv, unset: auth.unset });
    const txt = `${s.out}\n${s.err}`;
    const loggedIn = /logged in/i.test(txt) && !/not logged in/i.test(txt);
    // keyless: Codex 설정에 다른 제공자(사내 서버, 내 PC 의 Ollama 등)를 정해 두면 ChatGPT 로그인 없이도 돈다. 그러면 못 쓰는 AI 로 보지 않는다
    const keyless = !loggedIn && (!!customProvider || ownProvider(codexHome()));
    return { installed: true, version: v.out.trim().split(/\s+/).pop(), loggedIn, out: !loggedIn && !keyless && /not logged in/i.test(txt), ...(keyless ? { keyless } : {}), authMode: 'login', account: loggedIn ? txt.trim().split('\n').pop() : '', note: loggedIn ? '' : tr('로그인 필요') };
  },
  // 탐지가 띄운 기본 제공자 읽기(끝나면 풀리는 약속, 아직 안 띄웠거나 읽기에 실패했으면 null). 시험이 기다릴 때 쓴다
  get providerRead() { return providerRead; },

  // Codex 가 스스로 갱신하는 models_cache.json 을 매번 읽어서, 새 모델·지원 노력 단계가 바로 반영된다
  async models() {
    const out = [];
    let configured = '';
    let configuredEffort = '';
    try {
      const cfg = fs.readFileSync(path.join(codexHome(), 'config.toml'), 'utf8');
      configured = cfg.match(/^model\s*=\s*"([^"]+)"/m)?.[1] || '';
      configuredEffort = cfg.match(/^model_reasoning_effort\s*=\s*"([^"]+)"/m)?.[1] || '';
    } catch { /* 설정 없음 */ }
    try {
      // 추가 계정이 아직 한 번도 안 돌아 목록 캐시가 없으면 기본 계정의 목록을 쓴다
      const own = path.join(codexHome(), 'models_cache.json');
      const cache = JSON.parse(fs.readFileSync(fs.existsSync(own) ? own : path.join(defaultCodexHome(), 'models_cache.json'), 'utf8'));
      const list = [...(cache.models || [])].sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
      for (const m of list) {
        const id = m.slug || m.id;
        if (!id || out.some((x) => x.id === id)) continue;
        const desc = m.description || '';
        out.push({
          id, label: `${codexName(m.display_name || id)}${id === configured ? ` (${tr('내 기본')})` : ''}`, description: desc,
          tier: guessTier(`${id} ${desc}`), efforts: (m.supported_reasoning_levels || []).map((x) => x.effort),
          defaultEffort: id === configured && configuredEffort ? configuredEffort : (m.default_reasoning_level || ''),
          recommendedEffort: m.default_reasoning_level || '', mine: id === configured,
          hidden: m.visibility === 'hide' && id !== configured,
          // 이전 세대는 Codex 처럼 목록엔 보이지만, 자동 라우팅은 고르지 않는다
          older: /older|previous/i.test(desc) && id !== configured,
        });
      }
    } catch { /* 캐시 없음 */ }
    if (configured && !out.some((x) => x.id === configured)) out.unshift({ id: configured, label: `${codexName(configured)} (${tr('내 기본')})`, tier: guessTier(configured), mine: true, defaultEffort: configuredEffort });
    for (const m of FALLBACK_MODELS) if (!out.some((x) => x.id === m.id)) out.push({ ...m, tier: guessTier(m.id), legacy: true });
    return out;
  },

  run(opts, emit) {
    const { agent, prompt, system, images = [], cwd, resumeId, connectors = [], extraDirs = [] } = opts;
    const args = resumeId ? ['exec', 'resume', resumeId] : ['exec'];
    args.push('--json', '--skip-git-repo-check');
    // 건네받은 대화 전체 파일 폴더를 읽을 수 있게 연다(새 대화를 시작할 때만. 이어 가는 대화는 이미 맥락이 있다)
    if (!resumeId) for (const d of extraDirs) args.push('--add-dir', d);
    if (agent.model) args.push('-m', agent.model);
    if (agent.effort) args.push('-c', `model_reasoning_effort=${tomlStr(agent.effort)}`);
    const sb = sandbox(agent.permission);
    if (sb) args.push('-c', `sandbox_mode=${tomlStr(sb)}`);
    else args.push('--dangerously-bypass-approvals-and-sandbox');
    // 읽기 전용 에이전트는 훅을 돌리지 않는다(읽기만 시켰는데 그 저장소의 명령이 도는 걸 막는다. 사용자 훅도 함께 꺼진다).
    // --disable 은 이름을 모르는 옛 Codex 에서 실패할 수 있어 설정 값으로 넘긴다
    if (sb === 'read-only') args.push('-c', 'features.hooks=false');
    // 조사 차례(결정 0017 개정, opts.webSearch): 웹 검색을 실시간으로 켠다. 문서(설정 참조·CLI 참조·웹 검색, 2026-12-08 확인): 최상위 web_search 의 기본은 "cached"(OpenAI 가 둔 색인),
    // "live" 는 실시간 검색이다(최상위 --search 는 exec 로 넘어가지 않아 설정 값으로 넘긴다). Codex 0.172.0 소스: Lite 모델은 서버 쪽 검색 도구 대신 확장 검색 도구(web.run)를 쓰고,
    // 그 도구는 Codex 프로세스가 제공자의 검색 주소를 부른다. 어느 쪽이든 샌드박스(명령 실행)의 네트워크와 따로다: 읽기 전용 샌드박스는 그대로, 명령의 네트워크는 열지 않는다.
    // 기본 제공자가 사용자가 직접 정의한 것이면(탐지 때 읽은 id) 그 제공자의 검색 주소 지원도 켠다. 바깥 글을 읽는 실행(noWeb·strictRead)에는 둘 다 붙이지 않는다
    // 조사 차례의 웹 값은 사용자 config.toml 의 web_search 값을 그 실행에서만 덮어쓴다(설정 "조사 차례 웹 검색" 으로 끌 수 있다).
    // 바깥 글을 읽는 실행(noWeb·strictRead)은 반대로 "disabled" 로 덮어써 사용자 설정이 켜 둔 검색도 끈다(0.172.0 소스: disabled 면 서버 쪽 검색 도구와 web.run 둘 다 안 실린다)
    if (opts.noWeb || opts.strictRead) args.push('-c', `web_search=${tomlStr('disabled')}`);
    else if (opts.webSearch) {
      args.push('-c', `web_search=${tomlStr('live')}`);
      if (customProvider) args.push('-c', `model_providers.${customProvider}.supports_standalone_web_search=true`);
    }
    // 가벼운 모드: 설정(로그인·모델 경로)은 유지하고, 매 실행마다 큰 설명을 붙이는 무거운 기능만 끈다
    // (--ignore-user-config 는 사용자 전용 model_provider 까지 빠져 모델 오류가 나는 것을 실측으로 확인)
    // 내장 브라우저 커넥터(builtin 'browser': Playwright 두 방식·Aside, 결정 0034)가 붙으면 겹치는 자체 브라우저·컴퓨터 사용 기능도 끈다. 사용자 커넥터만이면 안 끈다. 가벼운 모드와 겹치면 한 번씩만
    const off = new Set([...(agent.light ? LIGHT_OFF : []), ...(connectors.some((c) => c?.builtin === 'browser') ? BROWSER_OFF : [])]);
    for (const f of off) args.push('--disable', f);
    if (opts.trimOk === true) args.push(...NO_ASK, ...(agent.light ? [...NO_TEAM, ...SKILLS_NONE] : opts.skillNames ? SKILLS_NAMES : []));
    for (const c of connectors) {
      const key = `mcp_servers.${c.key}`;
      if (c.type === 'http') args.push('-c', `${key}.url=${tomlStr(c.url)}`);
      else {
        args.push('-c', `${key}.command=${tomlStr(c.command)}`);
        args.push('-c', `${key}.args=${JSON.stringify(c.args || [])}`);
        if (c.env && Object.keys(c.env).length) {
          const table = Object.entries(c.env).map(([k, v]) => `${JSON.stringify(k)}=${tomlStr(v)}`).join(',');
          args.push('-c', `${key}.env={${table}}`);
        }
      }
      // 앱이 붙인 내장 커넥터(결정 0029): 서버의 작업 폴더(출력 폴더), 허용 목록·차단 목록, 승인 묻기 없이(exec 는 승인 질문을 받을 수 없어 취소된다)
      if (c.type !== 'http' && c.cwd) args.push('-c', `${key}.cwd=${tomlStr(c.cwd)}`);
      if (c.tools) {
        args.push('-c', `${key}.enabled_tools=${JSON.stringify(c.tools.allow || [])}`);
        args.push('-c', `${key}.disabled_tools=${JSON.stringify(c.tools.deny || [])}`);
        args.push('-c', `${key}.default_tools_approval_mode="approve"`);
      }
    }
    // 방(결정 0035): 사용자가 방 참가 항목을 Codex 설정(사용자 범위나 작업 폴더의 .codex/config.toml)에 넣었으면 앱이 띄운 이 실행에도 방 도구가 붙어서, 지금 있는 방의 서버 이름마다 끈다.
    // Codex 0.172.0 소스로 확인(진짜 CLI 로는 아직): enabled=false 인 서버는 띄우지 않는다(config/src/mcp_types.rs). -c 는 사용자·프로젝트 설정 위에 표끼리 합쳐진 뒤(config/src/merge.rs)
    // 한꺼번에 읽혀서, 설정에 그 이름이 있으면 command 만 바뀌고 꺼지며 없으면 꺼진 항목이 하나 생긴다. 설정에 없는 이름에 enabled 만 주면 command·url 이 없어 "invalid transport" 로
    // 설정 전체를 못 읽으니 자리 표시 command 를 같이 준다. 이름 하나에 -c 하나(명령줄 길이). roomOff: 오케스트레이터가 탐지한 판이 ROOM_OFF_FROM 이상일 때만
    if (opts.roomOff) for (const k of opts.roomServers || []) args.push('-c', `mcp_servers.${k}={command=${tomlStr(ROOM_OFF_COMMAND)},enabled=false}`);
    for (const img of images) args.push('-i', img);
    args.push('-'); // 프롬프트는 stdin 으로(명령줄 길이 제한·특수문자 회피)

    const h = makeHandle();
    const auth = authEnv(opts.settings, 'codex');
    // 하루 예산: 한도는 실행이 끝나야 읽히니, 시작 전 값을 먼저 읽어 이번 실행 사용량도 오늘 쓴 양에 들어가게 한다
    if (opts.settings?.dailyBudget) {
      const lim = readCodexLimits(null, codexHome(), id);
      if (lim) emit({ type: 'limits', ...lim });
    }
    const child = spawnCli('codex', args, { cwd, env: { ...auth.env, ...homeEnv }, unset: [...auth.unset, ...browserEnvUnset(connectors)] });
    // 이어하기(resume)면 이전 턴에 이미 지침을 줬으므로 다시 붙이지 않는다(토큰 절약).
    // 그 뒤에 역할 노트가 바뀌었으면 오케스트레이터가 바뀐 노트 블록만 프롬프트 앞에 붙여 준다(지침 전체를 다시 보내지 않는다. 결정 0013·0023)
    const fullPrompt = system && !resumeId ? `<${tr('역할 지침')}>\n${system}\n</${tr('역할 지침')}>\n\n${prompt}` : prompt;
    child.stdin.end(fullPrompt);

    let text = '', threadId = resumeId || null, errorMsg = null, stderr = '', stopped = false, lite;
    const emitted = new Map();

    const item = (it, phase) => {
      if (!it) return;
      const id = it.id;
      switch (it.type) {
        case 'agent_message': {
          const t = it.text || '';
          const prev = emitted.get(id) ?? -1;
          if (prev === -1 && text && !text.endsWith('\n')) { text += '\n\n'; emit({ type: 'text', text: '\n\n' }); }
          const from = Math.max(prev, 0);
          if (t.length > from) { const d = t.slice(from); text += d; emit({ type: 'text', text: d }); }
          emitted.set(id, t.length);
          break;
        }
        case 'reasoning':
          if (phase === 'item.completed' && it.text) emit({ type: 'thinking', text: `${it.text}\n` });
          break;
        case 'command_execution':
          emit({ type: 'tool', id, name: tr('명령 실행'), input: { command: it.command }, status: it.status === 'failed' ? 'error' : phase === 'item.completed' ? 'done' : 'running', output: (it.aggregated_output || '').slice(-4000) });
          break;
        case 'file_change':
          emit({ type: 'tool', id, name: tr('파일 편집'), input: { changes: (it.changes || []).map((c) => `${c.kind || ''} ${c.path}`) }, status: phase === 'item.completed' ? (it.status === 'failed' ? 'error' : 'done') : 'running' });
          break;
        case 'mcp_tool_call':
          emit({ type: 'tool', id, name: `mcp:${it.server}.${it.tool}`, input: it.arguments, status: it.status === 'failed' ? 'error' : phase === 'item.completed' ? 'done' : 'running', output: it.result ? JSON.stringify(it.result).slice(0, 4000) : (it.error?.message || '') });
          break;
        case 'web_search': {
          // 확장 검색 도구(Lite 모델)는 성공하면 결과 목록(results)을 싣고, 검색 주소 호출이 실패하면 결과 없이 끝난다(실행은 계속되고 모델은 오류 글을 받는다).
          // 서버 쪽 검색 도구는 성공해도 results 가 없어서, 모델 목록 캐시가 Lite 라고 한 모델에서만 결과 없는 완료를 오류로 본다(결정 0017 개정의 "웹 못 읽음" 판단)
          const failed = phase === 'item.completed' && !Array.isArray(it.results) && (lite ??= liteModel(agent.model, codexHome()));
          // web: 화면 언어와 무관한 웹 호출 표시(오케스트레이터가 메시지의 웹 호출 수를 세는 데 쓴다)
          emit({ type: 'tool', id, name: tr('웹 검색'), input: { query: it.query }, status: failed ? 'error' : phase === 'item.completed' ? 'done' : 'running', web: true });
          break;
        }
        case 'todo_list':
          emit({ type: 'tool', id, name: tr('계획(todo)'), input: { items: (it.items || []).map((x) => `${x.completed ? '✓' : '·'} ${x.text}`) }, status: phase === 'item.completed' ? 'done' : 'running' });
          break;
        case 'error':
          if (phase === 'item.completed') emit({ type: 'notice', text: it.message, quiet: /skipping MCP|metadata|shortened|hook/i.test(it.message || '') });
          break;
        default: break;
      }
    };

    onLines(child.stdout, (line) => {
      const ev = parseJsonLine(line);
      if (!ev) return;
      switch (ev.type) {
        case 'thread.started': threadId = ev.thread_id; emit({ type: 'session', id: ev.thread_id }); break;
        case 'item.started': case 'item.updated': case 'item.completed': item(ev.item, ev.type); break;
        case 'turn.completed': {
          // usage 는 그 대화(thread) 전체의 누적이다: 이어 간 실행이면 앞 차례들까지 든 값(Codex CLI 0.172.0 실측, 2026-12-08).
          // thread: true 로 알리면 앱이 같은 대화의 직전 누적을 빼서 이번 몫을 센다(server/usage.js 의 settleCodex)
          const u = ev.usage || {};
          emit({ type: 'usage', input: Math.max(0, (u.input_tokens || 0) - (u.cached_input_tokens || 0)), output: (u.output_tokens || 0), cacheRead: u.cached_input_tokens || 0, cacheWrite: u.cache_write_input_tokens || 0, cost: 0, reasoning: u.reasoning_output_tokens || 0, thread: true });
          break;
        }
        case 'turn.failed': errorMsg = ev.error?.message || tr('턴 실패'); break;
        case 'error': errorMsg = ev.message || tr('오류'); break;
        default: break;
      }
    });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.on('error', (e) => { errorMsg = e.message; });
    child.on('close', (code) => {
      try {
        const lim = readCodexLimits(threadId, codexHome(), id);
        if (lim) emit({ type: 'limits', ...lim });
      } catch { /* 한도 기록을 못 읽어도 결과는 돌려준다 */ }
      const tail = stderr.split('\n').filter((l) => l.trim() && !/Reading additional input|rmcp::|WARN/.test(l)).slice(-3).join(' ');
      const err = stopped ? null : (errorMsg || (code !== 0 ? (tail || tr('종료 코드 {code}', { code })) : null));
      // errorFrom: 오류를 error·turn.failed 이벤트가 아니라 stderr 끝줄에서 만들었다(로그인 판정을 CLI 고유 문구로 좁힌다, failover.js 의 isLoginError)
      h.resolve({ text, providerSessionId: threadId, error: err, stopped, ...(err && !errorMsg && tail ? { errorFrom: 'stderr' } : {}) });
    });
    return { done: h.done, stop: () => { stopped = true; return killTree(child); } };
  },
  };
}

export default makeCodex();
