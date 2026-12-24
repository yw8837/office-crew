// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 사용자의 Claude Code 에 연결된 외부 도구(MCP 서버)와 훅을 에이전트 실행에서 다루는 규칙(결정 0056).
// 외부 도구: 처음엔 에이전트에 붙인 커넥터만 켜고(--strict-mcp-config), 일에 꼭 필요하면 에이전트가 답 끝의 ```oc-tools 블록으로 청한다. 앱이 그 답에서만 켜서 같은 대화로 잇고, 답이 끝나면 다시 꺼진다.
// 요청에 서버 이름이 그대로 적혀 있으면 처음부터 켠다(한 번 더 부르지 않게).
// 훅: 꺼도 되는 훅(아래 QUIET)만 있고 플러그인이 없다고 확인된 때만 끈다(읽기 전용 실행도 같다. 읽기 전용에서도 허용 규칙이 있는 명령은 돈다). 확인하지 못하면 켜 둔다
import fs from 'node:fs';
import path from 'node:path';
import { tr } from './i18n.js';
import { showHidden } from '../public/js/hidden-chars.js'; // 보이지 않는 글자 드러내기(허락을 물을 때 보여 주는 내용)

const LAST = /(?:^|\n)```oc-tools[ \t]*\r?\n((?:(?!```)[\s\S])*)```\s*$/; // 글의 맨 끝에 있는 블록만(가운데의 예시 블록은 안 맞는다)
export const WHY_MAX = 200;

// 답 끝의 블록을 읽는다 → { why, text(블록을 뺀 글) } | null. 이유는 한 줄로 화면에만 보인다
export function parseTools(text) {
  const m = LAST.exec(String(text || ''));
  if (!m) return null;
  let why;
  try { const j = JSON.parse(m[1]); if (!j || typeof j !== 'object' || Array.isArray(j)) return null; why = typeof j.why === 'string' ? j.why : ''; } catch { return null; }
  return { why: why.replace(/[\s`]+/g, ' ').trim().slice(0, WHY_MAX), text: String(text).slice(0, m.index).trimEnd() };
}

export const toolsNote = () => `${tr('외부 도구: 지금은 이 에이전트에 붙인 커넥터만 켜져 있어. 사용자의 Claude Code 에 연결된 다른 외부 도구(메일·문서·디자인 같은 MCP 서버)가 이 일에 꼭 필요할 때만, 답 맨 끝에 아래 블록 하나를 쓰고 거기서 멈춰. 앱이 켜서 같은 대화로 이어 줘. 없어도 되면 청하지 마.')}\n\`\`\`oc-tools\n{"why":"…"}\n\`\`\``;
// ask: 이 실행이 사용자에게 허락을 물을 수 있는지. 물을 수 있으면 거절된 자리에서 멈추게 한다(못 했다는 긴 답을 썼다가 다시 쓰지 않게)
export const toolsReply = (ask = false) => [tr('외부 도구를 켰어(이 답에서만). 도구 목록에서 필요한 것만 찾아 쓰고, 하던 일을 이어서 끝내. 필요한 도구가 없거나 거부되면 그렇다고 적고 할 수 있는 데까지 해.'),
  ask ? tr('다만 허락이 필요하다며 거절된 도구가 이 일에 꼭 필요하면, 다른 길을 찾지 말고 그 도구 이름만 한 줄로 적고 멈춰. 앱이 사용자에게 물어서 이어 줘.') : ''].filter(Boolean).join(' ');

// ── 거절된 외부 도구를 쓰게 할지 사용자에게 묻기(결정 0056 개정) ──
// 앱이 띄운 Claude Code 는 허락을 물을 화면이 없어서, 허락이 필요한 도구는 자동으로 거절된다. 거절된 도구 이름을 결과에서 읽어 묻고, 허락한 그 도구만 그 답에서 쓰게 한다
export const PERMIT_MAX = 5; // 한 답에서 물을 수 있는 횟수
export const PERMIT_ONCE = 4; // 한 번에 묻는 도구 수
export const REFUSED = 'Permission for this tool use was denied'; // Claude Code 가 물을 데가 없어 거절한 도구 결과의 첫머리
const TOOL_NAME = /^mcp__[A-Za-z0-9_.-]*[A-Za-z0-9.-]__[A-Za-z0-9_.-]+$/; // 서버와 도구 이름이 다 있는 것만(서버 전체를 여는 이름·별표·괄호는 받지 않는다)
// list: 거절된 호출 [{ tool_name, tool_input }]. ownKeys: 앱이 쓸 도구를 직접 정한 커넥터(내장 브라우저)는 막은 것이 맞으니 묻지 않는다 → [{ name, inputs }]
export function deniedTools(list, ownKeys = []) {
  const out = new Map();
  for (const d of Array.isArray(list) ? list : []) {
    const name = String(d?.tool_name || '');
    if (name.length > 200 || !TOOL_NAME.test(name) || ownKeys.some((k) => name.startsWith(`mcp__${k}__`))) continue;
    if (!out.has(name)) out.set(name, { name, inputs: [] });
    out.get(name).inputs.push(d.tool_input);
  }
  return [...out.values()];
}
// mcp__context7__query-docs → context7 › query-docs(원래 이름도 카드에 같이 보인다)
export const toolLabel = (name) => { const [server, ...rest] = String(name).replace(/^mcp__/, '').split('__'); return `${server.replace(/^claude_ai_/, 'claude.ai ')} › ${rest.join('__')}`; };
// 보내려는 내용을 항목마다 한 줄로(안쪽 항목은 message.to, to[0] 처럼 길로 펼친다). 값은 JSON 글자 그대로라 줄바꿈으로 다른 항목인 척할 수 없고,
// 긴 값은 줄이되 얼마나 줄였는지 적고 짧은 값(받는 사람·파일 이름 등)을 앞에 둔다: 긴 본문에 밀려 칸 아래로 숨지 않게
const CALLS_MAX = 3;
const LEAVES_MAX = 60;
const mark = (c) => `⟨U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`;
// 안 보이는 글자(이체 선택자·채움 문자 등. 이모지 바로 뒤의 U+FE0F 는 둔다)와 제어 글자를 드러내고, 긴 빈칸은 길이로 적는다
export const unhide = (s) => showHidden(s).text.replace(/(?<!\p{Extended_Pictographic})\ufe0f|(?!\ufe0f)[\p{Default_Ignorable_Code_Point}\u2800\u007f-\u009f\u2028\u2029]/gu, mark);
const flat = (v) => {
  let s; try { s = JSON.stringify(v) ?? 'null'; } catch { s = '?'; }
  return unhide(s).replace(/\s{20,}/g, (x) => `⟨${tr('빈칸 {n}개', { n: x.length })}⟩`);
};
const clip = (s, max) => (s.length > max ? `${s.slice(0, max)}… (${tr('전체 {n}자 중 앞 {m}자', { n: s.length, m: max })})` : s);
function leaves(v, at, out) {
  const keys = v && typeof v === 'object' ? Object.keys(v) : [];
  if (!keys.length || at.split(/[.[]/).length > 12) { out.push([at, flat(v ?? null)]); return out; }
  for (const k of keys) leaves(v[k], Array.isArray(v) ? `${at}[${k}]` : `${at ? `${at}.` : ''}${/^[\w-]{1,60}$/.test(k) ? k : clip(flat(k), 100)}`, out);
  return out;
}
function inputText(v) {
  const all = leaves(v ?? {}, '', []);
  const list = [...all.filter(([, x]) => x.length <= 200), ...all.filter(([, x]) => x.length > 200)];
  const max = Math.max(200, Math.min(4000, Math.floor(8000 / all.length)));
  return [...list.slice(0, LEAVES_MAX).map(([k, x]) => `${k ? `${k}: ` : ''}${clip(x, max)}`), all.length > LEAVES_MAX ? tr('(보이지 않은 항목 {n}개 더)', { n: all.length - LEAVES_MAX }) : ''].filter(Boolean).join('\n');
}
function permitDetail({ inputs, before }) {
  const shown = inputs.slice(-CALLS_MAX);
  return [before ? `⚠ ${tr('이 도구는 앞에서 이미 썼거나, 허락한 호출이 오류로 끊겨 이미 나갔을 수 있어. 같은 내용이 두 번 나가지 않는지 확인해 줘.')}` : '', inputs.length > 1 ? `(${tr('{n}번 부르려고 했어. 마지막 {m}번을 보여 줘.', { n: inputs.length, m: shown.length })})` : '', ...shown.map((v, i) => (shown.length > 1 ? `#${inputs.length - shown.length + i + 1}\n${inputText(v)}` : inputText(v)))].filter(Boolean).join('\n');
}
export const permitAsk = (denied) => ({ permit: true, questions: denied.map((d) => ({
  header: toolLabel(d.name), question: tr('이 외부 도구를 쓰게 할까?'), multi: false, tool: d.name, detail: permitDetail(d),
  options: [
    { label: tr('이 답에서만 허락'), description: tr('이 답이 끝날 때까지 이 도구만 쓸 수 있고, 다른 내용으로 불러도 다시 묻지 않아.') },
    { label: tr('허락 안 함'), description: tr('이 도구는 쓰지 않고 답을 마무리해.') },
  ] })) });
export const permitRecord = (yes, no) => [yes.length ? tr('이 답에서만 허락한 외부 도구: {names}', { names: yes.map((d) => toolLabel(d.name)).join(', ') }) : '',
  no.length ? tr('허락하지 않은 외부 도구: {names}', { names: no.map((d) => toolLabel(d.name)).join(', ') }) : ''].filter(Boolean);
// more: 카드를 기다리는 동안 사용자가 보낸 추가 지시. 거절됐던 호출을 다시 하기 전에 먼저 읽게 같이 준다
export const permitReply = (yes, no, more = []) => [tr('[도구 허락]'),
  yes.length ? tr('사용자가 이 답에서만 다음 도구를 허락했어: {names}. 앞에서 계속 거절된다고 한 안내는 이 도구에는 더 이상 맞지 않아. 거절됐던 호출을 다시 하고, 하던 일을 이어서 끝내.', { names: yes.map((d) => d.name).join(', ') }) : '',
  no.length ? tr('다음 도구는 허락하지 않았어. 다시 부르지 마: {names}', { names: no.map((d) => d.name).join(', ') }) : '',
  yes.length ? '' : tr('그 도구 없이 할 수 있는 데까지 해서 맡은 일을 끝내고, 못 한 것은 못 했다고 적어.'),
  tr('정해진 형식의 블록이나 끝 칸으로 답을 맺어야 하면, 이어 쓰는 답의 맨 끝에 처음부터 다시 써.'),
  more.length ? `${tr('[추가 지시]')}\n${more.join('\n')}\n${tr('이 추가 지시가 거절됐던 호출의 내용과 다르면, 추가 지시대로 바꿔서 해.')}` : ''].filter(Boolean).join('\n');

// 요청 글에 연결된 서버 이름이 낱말로 적혀 있는지(3자 이상인 이름만. 대소문자 무시)
export function namesTool(text, names = []) {
  const hay = String(text || '').toLowerCase();
  return names.some((n) => {
    const k = String(n || '').toLowerCase().trim();
    if ([...k].length < 3) return false;
    const i = hay.indexOf(k);
    return i >= 0 && !/[a-z0-9]/.test(hay[i - 1] || '') && !/[a-z0-9]/.test(hay[i + k.length] || '');
  });
}

// 꺼도 되는 훅: 시작·끝·알림 때만 돌고 도구 쓰기나 보내는 글을 막지 못하는 것. 여기 없는 이름(막는 훅, 편집 뒤에 도는 훅, 앞으로 생길 훅)이 하나라도 있으면 모두 켜 둔다
const QUIET = new Set(['SessionStart', 'SessionEnd', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop', 'Notification', 'MessageDisplay', 'Interrupt', 'PostCompact']);
// 스킬 폴더에 든 플러그인(<설정 폴더>/skills/<이름>/.claude-plugin/plugin.json)은 설정에 적지 않아도 켜진다. 폴더를 못 읽으면 있다고 본다
function skillPlugins(dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { return e.code !== 'ENOENT'; }
  return names.some((n) => fs.existsSync(path.join(dir, n, '.claude-plugin', 'plugin.json')));
}
// 스킬·에이전트·명령 파일의 머리말(--- 사이)에 적은 훅이 있는지. 모두 끄는 설정이 이것까지 끄는지 확인하지 못해서, 있으면 켜 둔다. 못 읽으면 있다고 본다.
// 실행마다 보므로 파일의 고친 시각이 같으면 앞 결과를 쓴다
const headSeen = new Map();
function headHook(file) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return e.code !== 'ENOENT' && e.code !== 'ENOTDIR'; }
  if (!st.isFile()) return false;
  const c = headSeen.get(file);
  if (c && c.at === st.mtimeMs && c.size === st.size) return c.hit;
  let hit = true;
  try { hit = /^hooks\s*:/m.test(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(file, 'utf8'))?.[1] || ''); } catch { /* 모르면 있다고 본다 */ }
  headSeen.set(file, { at: st.mtimeMs, size: st.size, hit });
  return hit;
}
function headHooks(dir) {
  const list = (d, deep) => {
    let es;
    try { es = fs.readdirSync(path.join(dir, d), { withFileTypes: true, recursive: deep }); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    return es;
  };
  try {
    return list('skills', false).some((e) => headHook(path.join(dir, 'skills', e.name, 'SKILL.md')))
      || ['agents', 'commands'].some((d) => list(d, true).some((e) => e.name.endsWith('.md') && headHook(path.join(e.parentPath || e.path, e.name))));
  } catch { return true; }
}
// 이 실행에서 사용자의 훅을 꺼도 되는지. files: 이 실행이 읽는 Claude Code 설정 파일들(그 옆의 skills 폴더도 본다), claudeDir: 계정에서 받아 온 플러그인(plugins/synced)이 있는지도 본다
export function hooksOff(files, claudeDir = '', env = process.env) {
  if (!files || env.CLAUDE_CODE_PLUGIN_DIRS) return false;
  const dirs = [...new Set(files.map((f) => path.dirname(f)))];
  if (dirs.some((d) => skillPlugins(path.join(d, 'skills')))) return false;
  if (claudeDir) { try { if (fs.readdirSync(path.join(claudeDir, 'plugins', 'synced')).length) return false; } catch (e) { if (e.code !== 'ENOENT') return false; } }
  for (const f of files) {
    let j;
    try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') continue; return false; } // 못 읽은 설정에 무엇이 있는지 모른다
    if (Object.entries(j?.hooks || {}).some(([k, v]) => !QUIET.has(k) && (!Array.isArray(v) || v.length))) return false;
    if (Object.values(j?.enabledPlugins || {}).some(Boolean)) return false; // 플러그인의 훅은 여기서 알 수 없다
  }
  return !dirs.some(headHooks); // 파일을 많이 보는 확인이라 맨 뒤에 한다
}
// 설정이 있을 수 있는 폴더: 작업 폴더, 그 위의 저장소 맨 위, 따로 꺼낸 작업 폴더(worktree)면 원래 저장소의 맨 위까지
function projectDirs(cwd) {
  const out = [cwd];
  for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
    const git = path.join(d, '.git');
    let st = null;
    try { st = fs.statSync(git); } catch { /* 없으면 위로 */ }
    if (st) {
      out.push(d);
      if (st.isFile()) {
        const to = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(git, 'utf8'))?.[1]?.trim();
        const at = to ? path.resolve(d, to) : '';
        const i = at.replace(/\\/g, '/').lastIndexOf('/.git/worktrees/');
        if (i > 0) out.push(at.slice(0, i));
      }
      break;
    }
    if (path.dirname(d) === d) break;
  }
  return [...new Set(out)];
}
// 이 실행이 읽을 수 있는 설정 파일들. 읽기 전용 실행은 사용자 설정만 읽는다(--setting-sources user). 어디에 있는지 알 수 없으면 null(hooksOff 가 켜 둔다)
export function hookFiles(claudeDir, cwd, permission = '') {
  const own = [path.join(claudeDir, 'settings.json')];
  if (!cwd || permission === 'plan') return own;
  let dirs;
  try { dirs = projectDirs(cwd); } catch { return null; }
  return [...own, ...dirs.flatMap((d) => ['settings.json', 'settings.local.json'].map((n) => path.join(d, '.claude', n)))];
}
