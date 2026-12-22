// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// CLI 실행 공통 도구: 셸 없이 실제 실행 파일을 찾아 띄우고, 줄 단위로 읽고, 프로세스 트리를 끈다
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { tr } from '../i18n.js';
import { trackChild } from './procs.js';

const isWin = process.platform === 'win32';
const cache = new Map();

// 이름 → { file, prefixArgs, shell } (못 찾으면 null)
export function resolveCommand(name) {
  if (cache.has(name)) return cache.get(name);
  const found = /[\\/]/.test(name) ? resolvePath(name) : (isWin ? resolveWin(name) : resolvePosix(name));
  if (found) cache.set(name, found); // 못 찾은 건 저장하지 않는다(나중에 설치하면 바로 잡히게)
  return found;
}

// 경로로 준 명령(절대·상대)
function resolvePath(p) {
  const f = path.resolve(p);
  if (!isWin) {
    try { fs.accessSync(f, fs.constants.X_OK); return { file: f, prefixArgs: [], shell: false }; } catch { return null; }
  }
  const cands = path.extname(f) ? [f] : ['.exe', '.cmd', '.bat'].map((e) => f + e);
  for (const c of cands) {
    if (!fs.existsSync(c)) continue;
    const ext = path.extname(c).toLowerCase();
    if (ext === '.exe' || ext === '.com') return { file: c, prefixArgs: [], shell: false };
    if (ext === '.cmd' || ext === '.bat') return winWrapper(c, path.dirname(c));
  }
  return null;
}
export function clearResolveCache() { cache.clear(); runner = null; }

// .js 스크립트로 된 CLI(npm 래퍼)를 돌릴 node. 보통은 이 앱을 돌리는 node(process.execPath).
// 데스크톱 배포판(일렉트론, 결정 0055)에서는 process.execPath 가 앱 exe 자신이라 그대로 띄우면 앱이 하나 더 켜진다.
// 그래서 PATH 의 node 를 먼저 쓰고(사용자 CLI 의 네이티브 모듈은 그 node 에 맞춰 깔려 있다), 없으면 앱 exe 를 ELECTRON_RUN_AS_NODE=1 로 node 처럼 돌린다.
// → { file, env }. opts 는 테스트용({ electron, find }): 주면 저장하지 않는다
let runner = null;
export function nodeRunner(opts) {
  if (!opts && runner) return runner;
  const electron = opts?.electron ?? !!process.versions.electron;
  let r = { file: process.execPath, env: {} };
  if (electron) {
    const n = (opts?.find ?? findNodeOnPath)();
    r = n ? { file: n, env: {} } : { file: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } };
  }
  if (!opts) runner = r;
  return r;
}
// 첫 번째 node 만 본다(셸이 고르는 것과 같게). 20 보다 낮으면 이 앱의 스크립트(방 참가 명령 등)가 안 돌아서 쓰지 않는다.
// 일렉트론 안에서만 부른다(시험은 일렉트론 밖이라 여기를 지나지 않는다)
function findNodeOnPath() {
  for (const d of pathDirs()) {
    const f = path.join(d, isWin ? 'node.exe' : 'node');
    try { fs.accessSync(f, isWin ? fs.constants.F_OK : fs.constants.X_OK); if (!fs.statSync(f).isFile()) continue; } catch { continue; }
    return nodeMajor(f) >= 20 ? f : null;
  }
  return null;
}
export function nodeMajor(file, run = execFileSync) {
  try { return Number(/^v(\d+)\./.exec(String(run(file, ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true }).trim()))?.[1]) || 0; } catch { return 0; }
}

function pathDirs() {
  return (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
}

function resolvePosix(name) {
  for (const d of pathDirs()) {
    const f = path.join(d, name);
    try { fs.accessSync(f, fs.constants.X_OK); return { file: f, prefixArgs: [], shell: false }; } catch { /* 다음 */ }
  }
  return null;
}

function resolveWin(name) {
  const exts = ['.exe', '.cmd', '.bat'];
  for (const d of pathDirs()) {
    for (const ext of exts) {
      const f = path.join(d, name + ext);
      if (!fs.existsSync(f)) continue;
      if (ext === '.exe') return { file: f, prefixArgs: [], shell: false };
      return winWrapper(f, d);
    }
  }
  return null;
}

// npm 래퍼(.cmd)를 열어 실제 대상(js 스크립트 또는 exe)을 찾는다 → 셸을 안 거쳐서 인자 주입 위험이 없다
// (래퍼 앞부분의 "%dp0%\node.exe" 같은 조건부 경로는 없을 수 있으니 실제로 있는 대상만 고른다)
function winWrapper(f, d) {
  try {
    const txt = fs.readFileSync(f, 'utf8');
    const found = [...txt.matchAll(/"%~?dp0%?\\([^"]+?\.(exe|js|cjs|mjs))"/gi)]
      .map((m) => ({ target: path.join(d, m[1]), ext: m[2].toLowerCase() }))
      .filter((x) => !/\\node\.exe$/i.test(x.target) && fs.existsSync(x.target));
    const script = found.find((x) => x.ext !== 'exe');
    const exe = found.find((x) => x.ext === 'exe');
    if (script) { const n = nodeRunner(); return { file: n.file, prefixArgs: [script.target], shell: false, env: n.env }; }
    if (exe) return { file: exe.target, prefixArgs: [], shell: false };
  } catch { /* 읽기 실패 시 아래로 */ }
  return { file: f, prefixArgs: [], shell: true };
}

// 셸을 써야만 할 때 인자 하나를 안전하게 만든다(허용 문자 외에는 거부)
function safeShellArg(a) {
  if (!/^[\w.:=/\\@,+-]*$/.test(a)) throw new Error(tr('셸 실행에 안전하지 않은 인자: {arg}', { arg: a.slice(0, 40) }));
  return a;
}

// 테스트 안전장치: OFFICE_CREW_FAKE_ONLY 가 켜져 있으면 가짜 CLI 폴더 밖의 실행 파일은 띄우지 않는다.
// 값이 1·true 면 OFFICE_CREW_FAKE_BIN 폴더, 그 밖의 값이면 그 값 자체를 폴더로 본다(폴더를 모르면 전부 막는다).
// 변수가 없으면(사용자 실행) null 이라 아무것도 하지 않는다
export function fakeOnlyDir() {
  const v = process.env.OFFICE_CREW_FAKE_ONLY;
  if (!v || v === '0') return null;
  return /^(1|true)$/i.test(v) ? (process.env.OFFICE_CREW_FAKE_BIN || '') : v;
}

const realOf = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
function insideDir(file, dir) {
  if (!dir || !file) return false;
  const rel = path.relative(realOf(dir), realOf(file));
  return !!rel && rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel);
}

// 막아야 하면 오류를, 아니면 null 을 준다. r 은 resolveCommand 결과(.cmd 래퍼를 node + 스크립트로 푼 경우엔 그 스크립트를 본다)
export function fakeOnlyError(name, r) {
  const dir = fakeOnlyDir();
  if (dir === null) return null;
  if (r && (insideDir(r.file, dir) || (r.prefixArgs.length && r.file === nodeRunner().file && insideDir(r.prefixArgs[0], dir)))) return null;
  const err = new Error(tr('가짜 CLI만 허용된 실행(OFFICE_CREW_FAKE_ONLY)이라 진짜 {name} 명령을 띄우지 않았어.', { name }));
  err.code = 'EFAKEONLY';
  return err;
}

export function spawnCli(name, args, { cwd, env, unset = [], stdin = 'pipe' } = {}) {
  const r = resolveCommand(name);
  if (!r) {
    const err = new Error(tr('{name} 명령을 찾을 수 없어. 설치했는지 확인해줘.', { name }));
    err.code = 'ENOENT';
    throw err;
  }
  const blocked = fakeOnlyError(name, r);
  if (blocked) throw blocked;
  const finalArgs = [...r.prefixArgs, ...args];
  const opts = {
    // 뺄 변수와 새로 넣을 변수의 기존 값(대소문자 다른 것 포함)을 먼저 지우고 넣는다
    // r.env: 데스크톱 배포판이 앱 exe 를 node 로 돌릴 때의 ELECTRON_RUN_AS_NODE(nodeRunner)
    cwd, env: { ...withoutKeys({ ...process.env }, [...unset, ...Object.keys(env || {}), ...Object.keys(r.env || {})]), ...env, ...(r.env || {}), PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', FORCE_COLOR: '0', NO_COLOR: '1' },
    stdio: [stdin, 'pipe', 'pipe'], windowsHide: true, shell: r.shell,
    // 리눅스·맥: 프로세스 그룹으로 띄워서 중지할 때 손자 프로세스(MCP 서버 등)까지 한 번에 끈다
    detached: !isWin,
  };
  // 셸로 실행할 땐 실행 파일 경로를 항상 따옴표로 감싼다(공백·& ·괄호·^ 가 든 경로).
  // 따옴표 안에서도 해석되는 " 와 %(환경변수 펼침)가 든 경로는 거부한다
  if (r.shell && /["%]/.test(r.file)) throw new Error(tr('셸 실행에 안전하지 않은 인자: {arg}', { arg: r.file.slice(0, 40) }));
  const child = spawn(r.shell ? `"${r.file}"` : r.file, r.shell ? finalArgs.map(safeShellArg) : finalArgs, opts);
  trackChild(child, name);
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  // CLI 가 먼저 끝난 뒤 stdin 에 쓰면 EPIPE/EOF 오류가 난다 → 처리 안 하면 서버 전체가 죽음
  child.stdin?.on('error', () => {});
  child.stdout.on('error', () => {});
  child.stderr.on('error', () => {});
  return child;
}

// 표준출력을 줄 단위로 넘겨준다
export function onLines(stream, fn) {
  let buf = '';
  stream.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line.trim()) fn(line);
    }
  });
  stream.on('end', () => { if (buf.trim()) fn(buf.trim()); buf = ''; });
}

export function parseJsonLine(line) {
  try { return JSON.parse(line); } catch { return null; }
}

// 아직 끝나지 않은 윈도 taskkill(각각 KILL_CAP_MS 상한이 있는 Promise). 앱을 끌 때 killsSettled 로 다 기다린다:
// 기다리지 않고 프로세스를 끝내면 Node 가 taskkill 과 직계 자식을 같이 끝내 손자 프로세스가 남는다
const pendingKills = new Set();
export const KILL_CAP_MS = 15000;
// 실행을 끝난 것으로 치기 전에 끄기를 기다리는 짧은 상한(시간 초과·강제 종료 뒤 다시 시도가 옛 CLI 가 살아 있는 채로 새 CLI 를 띄우지 않게)
export const KILL_WAIT_MS = 5000;
// cap ms 안에 p 가 끝나길 기다린다(끝나지 않아도 cap 뒤에 풀린다)
export const settleWithin = (p, cap) => new Promise((resolve) => {
  const t = setTimeout(resolve, cap); // unref 하지 않는다: 앱을 끄며 기다리는 동안 Node 가 먼저 끝나지 않게
  Promise.resolve(p).then(() => { clearTimeout(t); resolve(); }, () => { clearTimeout(t); resolve(); });
});

// 프로세스 트리를 끈다. 돌려주는 Promise 는 끄기 명령이 끝나면(윈도: taskkill 이 끝나거나 못 떴거나 KILL_CAP_MS 가 지나면) 풀린다.
// 평소의 중지는 이것을 기다리지 않는다(부하가 크면 taskkill 이 프로세스마다 약 1초씩 걸려, 기다리면 그동안 요청이 막혔다)
export function killTree(child) {
  if (!child?.pid) return Promise.resolve();
  try {
    // 부모 CLI 가 이미 끝났어도 남은 하위 프로세스가 있을 수 있어 트리 전체를 끈다
    if (isWin) {
      const alive = () => child.exitCode === null && child.signalCode === null;
      const taskkill = () => new Promise((resolve) => {
        const k = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        k.on('exit', (code) => resolve(code));
        k.on('error', () => resolve(-1)); // 못 띄움
      });
      // taskkill 이 실패했거나 못 떴는데 직계 자식이 아직 살아 있으면 taskkill 을 한 번 더 돌리고, 그래도 살아 있으면 직계 자식만이라도 끈다
      // (부하가 크면 드물게 taskkill 이 아무 출력 없이 코드 1로 끝나고 프로세스는 그대로 남았다: 20개 병렬 시험의 끄기 240번 중 3번.
      //  child.kill 은 직계 프로세스만 끈다. 그 아래 손자는 남을 수 있다)
      const p = settleWithin((async () => {
        if ((await taskkill()) === 0 || !alive()) return;
        if ((await taskkill()) === 0 || !alive()) return;
        try { child.kill(); } catch { /* 이미 종료 */ }
      })(), KILL_CAP_MS);
      pendingKills.add(p);
      p.then(() => pendingKills.delete(p));
      return p;
    }
    try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
  } catch { /* 이미 종료 */ }
  return Promise.resolve();
}
// 지금 돌고 있는 끄기(taskkill)가 다 끝날 때까지 기다린다(각각 KILL_CAP_MS 상한). 앱을 끌 때 부른다
export function killsSettled() {
  return Promise.allSettled([...pendingKills]);
}

export function stripAnsi(s) {
  // eslint-disable-next-line no-control-regex
  return String(s).replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\u001b\][^\u0007]*\u0007/g, '');
}

export function runQuick(name, args, timeoutMs = 15000, { env, unset, cwd } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = spawnCli(name, args, { stdin: 'ignore', env, unset, cwd }); } catch (e) { resolve({ ok: false, out: '', err: e.message, code: -1 }); return; }
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    // 시간 초과: 끄기가 끝나길(짧은 상한) 기다린 뒤에 돌려준다(윈도: taskkill 이 끝난 뒤라 부른 쪽이 곧바로 다시 띄워도 옛 프로세스와 겹치지 않는다.
    //  POSIX 는 SIGTERM 을 보내기만 하고 곧바로 돌려주므로 겹칠 수 있다)
    // (그사이 끄기로 생기는 close 는 시간 초과 결과를 덮지 않는다)
    let timedOut = false;
    const t = setTimeout(() => { timedOut = true; settleWithin(killTree(child), KILL_WAIT_MS).then(() => resolve({ ok: false, out, err: err || tr('시간 초과'), code: -2 })); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(t); if (!timedOut) resolve({ ok: false, out, err: e.message, code: -1 }); });
    child.on('close', (code) => { clearTimeout(t); if (!timedOut) resolve({ ok: code === 0, out: stripAnsi(out), err: stripAnsi(err), code }); });
  });
}

export function mimeOf(file) {
  const ext = path.extname(file).toLowerCase();
  return { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }[ext] || 'application/octet-stream';
}

// 실행 핸들 기본형: done 프로미스와 stop
export function makeHandle() {
  let resolve, reject;
  const done = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { done, resolve, reject };
}

// 모델 이름·설명으로 등급 추정: fast(빠름·저렴) / top(최상) / balanced(그 외)
export function guessTier(text = '') {
  const s = String(text).toLowerCase();
  if (/frontier|most demanding|opus|fable|argon|ultra|\bpro\b|-pro|405b|max\b|astra/.test(s)) return 'top';
  if (/fast|affordable|flash|lite|mini|haiku|luna|nano|small|8b|7b|3b/.test(s)) return 'fast';
  return 'balanced';
}

// 도구 이름 → 사무실 상태(애니메이션) 분류
export function toolCategory(name = '') {
  const n = name.toLowerCase();
  if (/search|web|fetch|browse|browser|url|http|mcp|검색|웹|搜索|网页|検索|ウェブ/.test(n)) return 'searching';
  if (/read|view|grep|glob|\bls\b|list|find|open_file|\bcat\b|notebookread|읽기|열기|자료|读取|查看|资料|読み|閲覧|資料/.test(n)) return 'reading';
  if (/bash|shell|command|exec|\brun\b|run_|powershell|terminal|\bgit\b|npm|명령|실행|터미널|命令|运行|执行|终端|コマンド|実行|ターミナル/.test(n)) return 'running';
  return 'tool';
}

// 앱이 내장 브라우저 커넥터(결정 0029·0034)를 붙이는 실행에서 CLI 환경에서 뺄 변수: 이 PC 의 PLAYWRIGHT_MCP_* 가 CLI 를 거쳐 Playwright MCP 서버로 넘어가
// 앱이 정한 인자에 없는 옵션(시작 스크립트·남의 브라우저에 붙기·실행 파일 경로·추가 능력 등)을 더하지 않게. CLI 가 MCP 서버에 넘기는 환경은 앱이 정하지 못해서 이것뿐이다
export function browserEnvUnset(connectors = []) {
  if (!connectors.some((c) => c?.builtin === 'browser')) return [];
  return Object.keys(process.env).filter((k) => /^PLAYWRIGHT_MCP_/i.test(k));
}

// 윈도우는 환경변수 이름의 대소문자를 구분하지 않으므로 대소문자 무시하고 지운다
function withoutKeys(env, keys) {
  if (!keys.length) return env;
  const drop = new Set(keys.map((k) => k.toUpperCase()));
  for (const k of Object.keys(env)) if (drop.has(k.toUpperCase())) delete env[k];
  return env;
}

// 공식 인증 방식: 'login'(구독 로그인, 기본) 또는 'apikey'(사용한 만큼 API 과금)
// -p·exec 모드에선 환경변수 키가 구독보다 항상 우선이라(공식 문서), 구독 모드에선 그 변수를 빼서 뜻밖의 API 과금을 막는다
const AUTH_ENV = { claude: 'ANTHROPIC_API_KEY', codex: 'CODEX_API_KEY' };
const AUTH_KEY = { claude: 'anthropic', codex: 'openai' };
// 구독 모드에서 빼는 변수: 키 변수 + Claude 의 게이트웨이 토큰(이것도 구독보다 우선한다)
const LOGIN_UNSET = { claude: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'], codex: ['CODEX_API_KEY'] };
export function authEnv(settings, provider) {
  const name = AUTH_ENV[provider];
  const mode = settings?.authMode?.[provider] === 'apikey' ? 'apikey' : 'login';
  if (!name) return { mode, env: {}, unset: [], hasKey: false };
  if (mode === 'login') return { mode, env: {}, unset: LOGIN_UNSET[provider], hasKey: false };
  // 앱에 키를 넣었으면 그 키로(Claude 는 게이트웨이 토큰이 키보다 우선하므로 뺀다)
  const stored = String(settings?.apiKeys?.[AUTH_KEY[provider]] || '').trim();
  if (stored) return { mode, env: { [name]: stored }, unset: provider === 'claude' ? ['ANTHROPIC_AUTH_TOKEN'] : [], hasKey: true };
  // 앱에 키가 없으면 PC 환경변수(키·게이트웨이 토큰)를 손대지 않고 그대로 쓴다
  const envKey = process.env[name] || (provider === 'claude' ? process.env.ANTHROPIC_AUTH_TOKEN : process.env.OPENAI_API_KEY) || '';
  if (provider === 'codex' && !process.env[name] && envKey) return { mode, env: { [name]: envKey }, unset: [], hasKey: true };
  return { mode, env: {}, unset: [], hasKey: !!envKey };
}
