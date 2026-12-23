// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 사용자의 Claude Code 에 연결된 외부 도구(MCP 서버)와 훅을 에이전트 실행에서 다루는 규칙(결정 0056).
// 외부 도구: 처음엔 에이전트에 붙인 커넥터만 켜고(--strict-mcp-config), 일에 꼭 필요하면 에이전트가 답 끝의 ```oc-tools 블록으로 청한다. 앱이 그 답에서만 켜서 같은 대화로 잇고, 답이 끝나면 다시 꺼진다.
// 요청에 서버 이름이 그대로 적혀 있으면 처음부터 켠다(한 번 더 부르지 않게).
// 훅: 꺼도 되는 훅(아래 QUIET)만 있고 플러그인이 없다고 확인된 때만 끈다(읽기 전용 실행도 같다. 읽기 전용에서도 허용 규칙이 있는 명령은 돈다). 확인하지 못하면 켜 둔다
import fs from 'node:fs';
import path from 'node:path';
import { tr } from './i18n.js';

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
export const toolsReply = () => tr('외부 도구를 켰어(이 답에서만). 도구 목록에서 필요한 것만 찾아 쓰고, 하던 일을 이어서 끝내. 필요한 도구가 없거나 거부되면 그렇다고 적고 할 수 있는 데까지 해.');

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
