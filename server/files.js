// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 작업 폴더 파일 보기(결정 0051): 세션의 작업 폴더 안만 읽기 전용으로 목록·미리보기·그림을 준다. 쓰기·지우기는 없다.
// 경로는 작업 폴더에서의 상대 경로만 받는다(절대 경로·드라이브·.. 조각·NUL·윈도우의 : 는 거절). 실제 경로(링크·정션을 푼 것)가 작업 폴더의 실제 경로 밖이면 거절한다.
// 작업 폴더 자체가 맡기기 위험한 폴더(unsafeWorkdir: 드라이브 맨 위, 홈, 앱 데이터 폴더와 그걸 품는 폴더)면 탭 전체를 거절한다.
// 비밀로 보이는 파일(secret-name.js 의 규칙, .git/config, 비밀 폴더 안의 파일, 앱 데이터 폴더·CLI 설정 폴더 안의 파일)은 목록에는 보이되 내용은 주지 않는다.
// .git·node_modules 는 목록에서 접힌 폴더로 표시만 한다(열면 보인다)
import fs from 'node:fs';
import path from 'node:path';
import { tr } from './i18n.js';
import { unsafeWorkdir } from './config.js';
import { isSecretFile, SECRET_DIR, cliHomes } from './secret-name.js';
import { BIG_BYTES } from '../public/js/card-level.js'; // 큰 파일 기준(결정 0052)

export { isSecretFile };
export const TEXT_MAX = 256 * 1024; // 글 미리보기는 앞 256KB 만
export const MD_MAX = 64 * 1024; // 이보다 큰 마크다운은 그리지 않고 글 그대로(채팅용 그리기가 큰 글에서 느릴 수 있다)
export const IMAGE_MAX = 8 * 1024 * 1024; // 그림은 8MB 까지만 보낸다
export const DIR_MAX = 500; // 한 폴더에서 보여 주는 항목 수(넘으면 개수만)
export const DIR_SCAN = 5000; // 한 폴더에서 읽는 항목 수 상한(넘으면 "이상")
export const DIR_MS = 2000; // 한 폴더를 읽는 시간 상한(밀리초)
export const RECENT_MAX = 50; // 위에 보이는 최근 바꾼 파일 수
const FOLDED = new Set(['.git', 'node_modules']);
export const IMAGE_TYPES = Object.freeze({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' });
const MARKDOWN = new Set(['.md', '.markdown', '.mdx']);
const WIN = process.platform === 'win32';

const fail = (status, msg) => Object.assign(new Error(msg), { status });
const OUTSIDE = () => fail(403, tr('작업 폴더 밖은 볼 수 없어.'));
const MISSING = () => fail(404, tr('그 파일이 없어.'));
// child 가 root 안(같은 것 포함)인가. 둘 다 OS 가 돌려준 실제 경로라 표기(대소문자)를 그대로 비교한다(대소문자를 가리는 폴더에서 다른 폴더를 같게 보지 않게)
export function within(root, child) {
  if (root === child) return true;
  const base = root.endsWith(path.sep) ? root : root + path.sep;
  return child.startsWith(base);
}
const realOr = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };

// 상대 경로 조각으로 자르기. 거절: NUL, 절대 경로(/, \, C:, \\서버), .. 조각, 윈도우에서 : 가 든 조각(대체 데이터 스트림)
export function splitRel(rel) {
  const s = String(rel ?? '');
  if (s.includes('\0')) throw fail(400, tr('그 경로는 열 수 없어.'));
  if (/^[\\/]/.test(s) || /^[a-zA-Z]:/.test(s) || path.isAbsolute(s)) throw fail(400, tr('작업 폴더 안의 상대 경로만 돼.'));
  const parts = s.split(/[\\/]+/).filter((p) => p && p !== '.');
  if (parts.some((p) => p === '..' || (WIN && p.includes(':')))) throw fail(400, tr('작업 폴더 밖은 볼 수 없어.'));
  return parts;
}

// 작업 폴더의 실제 경로(없으면 null)
export function realRoot(root) {
  const r = realOr(root);
  try { return r && fs.statSync(r).isDirectory() ? r : null; } catch { return null; }
}

// 막은 곳(실제 경로): 앱 데이터 폴더(세션 작업 공간 workspaces 는 빼고)와 CLI 설정 폴더. 없는 폴더는 빼고 실제 경로로
export function guardOf({ appHome = '', home } = {}) {
  const app = appHome ? realOr(appHome) : null;
  const ws = appHome ? realOr(path.join(appHome, 'workspaces')) : null;
  const cli = cliHomes(home).map(realOr).filter(Boolean);
  return { blocked: (real) => (!!app && within(app, real) && !(ws && within(ws, real))) || cli.some((c) => within(c, real)) };
}

// 상대 경로 → { real, parts }. 실제 경로가 작업 폴더 밖이면 403, 없으면 404
export function resolveIn(rootReal, rel) {
  const parts = splitRel(rel);
  const real = realOr(path.join(rootReal, ...parts));
  if (!real) throw MISSING();
  if (!within(rootReal, real)) throw OUTSIDE();
  return { real, parts };
}

// 그 파일의 내용을 비밀로 볼까: 요청한 이름·실제 이름(링크·짧은 이름·끝의 점을 푼 것)이 비밀 규칙, .git 안의 config, 비밀 폴더 안, 막은 곳 안
const secretPath = (parts, reals, guard) => {
  const names = [parts.at(-1) || '', ...reals.map((r) => path.basename(r))];
  if (names.some(isSecretFile)) return true;
  if (parts.at(-1)?.toLowerCase() === 'config' && parts.at(-2)?.toLowerCase() === '.git') return true;
  if (parts.slice(0, -1).some((p) => SECRET_DIR.test(p))) return true;
  return reals.some((r) => guard.blocked(r));
};

// 파일을 먼저 열고(fd) 대조한다: 연 파일의 실제 정보(fstat)와 다시 푼 실제 경로의 정보(stat)가 같은 파일(dev·ino)이고, 다시 푼 경로도 작업 폴더 안일 때만 읽는다.
// 실제 경로를 본 뒤 여는 사이에 폴더가 밖을 가리키는 정션으로 바뀌어도 밖 파일을 읽지 않는다. ino 를 주지 않는 파일 시스템(0)이면 거절. → { fd, st, real, again, parts }
function openIn(rootReal, rel) {
  const { real, parts } = resolveIn(rootReal, rel);
  let fd;
  // O_NONBLOCK: 그 사이 FIFO 로 바뀌어도 여는 데서 멈추지 않는다(리눅스·맥. 윈도우엔 없어 0). 보통 파일 읽기엔 영향 없다. 보통 파일인지는 여기서 보지 않고 부르는 쪽이 돌려준 st(fstat)로 본다
  try { fd = fs.openSync(real, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0)); } catch { throw fail(403, tr('그 파일을 읽을 수 없어.')); }
  try {
    const st = fs.fstatSync(fd, { bigint: true });
    const again = realOr(path.join(rootReal, ...parts));
    if (!again) throw MISSING();
    if (!within(rootReal, again)) throw OUTSIDE();
    let st2;
    try { st2 = fs.statSync(again, { bigint: true }); } catch { throw MISSING(); }
    if (!st.ino || st.ino !== st2.ino || st.dev !== st2.dev) throw fail(409, tr('파일이 읽는 사이 바뀌었어. 다시 눌러 줘.'));
    return { fd, st, real, again, parts };
  } catch (e) { fs.closeSync(fd); throw e; }
}

// 폴더 목록: 폴더 먼저, 이름 순. 항목 { name, dir, size?, secret?, folded?, link?, outside? }
// link: 링크·정션, outside: 그 링크가 작업 폴더 밖(또는 막은 곳)을 가리킨다(열 수 없다). 막은 곳 안의 폴더는 403.
// 비동기로 읽고 DIR_SCAN 개·DIR_MS 밀리초까지만(넘으면 over: 개수는 "이상"). 읽은 뒤 실제 경로를 다시 봐서 바뀌었으면 버린다
// (바뀌었다가 되돌아오면 모른다: 이름만 보이는 목록이라 내용 읽기처럼 파일 정보 대조는 하지 않는다)
export async function listDir(rootReal, rel = '', { guard = guardOf(), scan = DIR_SCAN, ms = DIR_MS } = {}) {
  const { real, parts } = resolveIn(rootReal, rel);
  let st;
  try { st = await fs.promises.stat(real); } catch { throw MISSING(); }
  if (!st.isDirectory()) throw fail(400, tr('폴더가 아니야.'));
  if (guard.blocked(real)) throw fail(403, tr('앱 데이터 폴더와 AI CLI 설정 폴더는 볼 수 없어.'));
  const until = Date.now() + ms;
  const late = () => Date.now() >= until;
  const ents = [];
  let over = false;
  try {
    for await (const d of await fs.promises.opendir(real)) {
      if (ents.length >= scan || late()) { over = true; break; }
      ents.push(d);
    }
  } catch { throw fail(403, tr('그 폴더를 읽을 수 없어.')); }
  if (realOr(path.join(rootReal, ...parts)) !== real) throw fail(409, tr('파일이 읽는 사이 바뀌었어. 다시 눌러 줘.'));
  const secretDir = parts.some((p) => SECRET_DIR.test(p));
  const items = [];
  let left = 0;
  for (const d of ents) {
    if (late()) { over = true; left++; continue; }
    const full = path.join(real, d.name);
    const it = { name: d.name };
    let s = null;
    try {
      const l = await fs.promises.lstat(full);
      if (l.isSymbolicLink()) {
        it.link = true;
        const to = await fs.promises.realpath(full);
        if (!within(rootReal, to) || guard.blocked(to)) it.outside = true;
        else s = await fs.promises.stat(to);
      } else s = l;
    } catch { it.link = true; it.outside = true; } // 끊긴 링크·읽을 수 없는 항목은 열지 못하는 링크로
    it.dir = !!s?.isDirectory();
    if (s && !it.dir) it.size = s.size;
    if (it.dir && FOLDED.has(d.name)) it.folded = true;
    if (!it.dir && s && (secretDir || isSecretFile(d.name) || (d.name.toLowerCase() === 'config' && parts.at(-1)?.toLowerCase() === '.git') || guard.blocked(full))) it.secret = true;
    items.push(it);
  }
  items.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name)));
  return { path: parts.join('/'), items: items.slice(0, DIR_MAX), more: Math.max(0, items.length - DIR_MAX) + left, ...(over ? { over: true } : {}) };
}

// 글이 아닌가: 앞부분에 NUL 이 있거나, UTF-8 로 못 읽는 글자가 많다
function binary(buf) {
  const head = buf.subarray(0, 8000);
  if (head.includes(0)) return true;
  const txt = new TextDecoder('utf-8').decode(head);
  const bad = (txt.match(/�/g) || []).length;
  return bad > 8 && bad / Math.max(1, txt.length) > 0.02;
}

// 미리보기: { path, name, size, kind: 'markdown'|'text'|'image'|'binary'|'secret'|'empty', text?, truncated?, tooBig? }
// 비밀 파일은 내용을 읽지 않는다. 그림은 내용 대신 kind 만(그림은 rawImage 로 따로 받는다). 글은 앞 TEXT_MAX 바이트(잘린 마지막 글자는 버린다).
// MD_MAX 를 넘는 마크다운은 글(text)로 준다
export function preview(rootReal, rel, { guard = guardOf() } = {}) {
  const { fd, st, real, again, parts } = openIn(rootReal, rel);
  try {
    if (st.isDirectory()) throw fail(400, tr('폴더는 미리 볼 수 없어.'));
    const size = Number(st.size);
    const name = parts.at(-1) || '';
    const base = { path: parts.join('/'), name, size };
    if (secretPath(parts, [real, again], guard)) return { ...base, kind: 'secret' };
    const ext = path.extname(name).toLowerCase();
    if (IMAGE_TYPES[ext]) return { ...base, kind: 'image', ...(size > IMAGE_MAX ? { tooBig: true } : {}) };
    if (!size) return { ...base, kind: 'empty' };
    const n = Math.min(size, TEXT_MAX);
    const buf = Buffer.alloc(n);
    let got = 0;
    try { got = fs.readSync(fd, buf, 0, n, 0); } catch { throw fail(403, tr('그 파일을 읽을 수 없어.')); }
    const data = buf.subarray(0, got);
    if (binary(data)) return { ...base, kind: 'binary' };
    let text = new TextDecoder('utf-8').decode(data);
    const truncated = size > TEXT_MAX;
    if (truncated) text = text.replace(/�+$/, ''); // 자른 자리에서 깨진 글자
    return { ...base, kind: MARKDOWN.has(ext) && size <= MD_MAX ? 'markdown' : 'text', text, ...(truncated ? { truncated: true } : {}) };
  } finally { fs.closeSync(fd); }
}

// 파일 크기 신호(결정 0052, 일 카드 난이도): 작업 폴더 안 파일 하나의 { size, lines } 또는 모르면 null(없음·밖·폴더·링크가 밖·오류). 읽는 사이 파일이 줄었으면 lines 는 null.
// 내용은 보여 주지 않고 줄 수만 센다. 먼저 stat 으로 보통 파일인지 본 뒤에만 연다(FIFO·장치 파일을 열다 서버가 멈추지 않게).
// 막은 곳(앱 데이터·CLI 설정 폴더) 안이면 재지도 않고 null. readMax 바이트 이상이거나 비밀로 보이는 파일(preview 와 같은 규칙)은 열지 않고 stat 크기만
export function fileSize(rootReal, rel, { guard = guardOf(), readMax = BIG_BYTES } = {}) {
  try {
    const { real, parts } = resolveIn(rootReal, rel);
    if (guard.blocked(real)) return null;
    const st0 = fs.statSync(real);
    if (!st0.isFile()) return null;
    if (st0.size >= readMax || secretPath(parts, [real], guard)) return { size: Number(st0.size) };
    const { fd, st, real: r1, again } = openIn(rootReal, rel);
    try {
      if (!st.isFile() || guard.blocked(r1) || guard.blocked(again)) return null;
      const size = Number(st.size);
      if (size >= readMax || secretPath(parts, [r1, again], guard)) return { size };
      const buf = Buffer.alloc(size);
      // 한 번에 다 안 올 수 있어 끝까지 읽는다. 그사이 파일이 줄어 size 만큼 못 읽었으면 줄 수는 모른다(null)
      let got = 0;
      for (let r = 1; got < size && r > 0; got += r) r = fs.readSync(fd, buf, got, size - got, got);
      if (got < size) return { size, lines: null };
      let lines = 0;
      for (let i = 0; i < got; i++) if (buf[i] === 10) lines++;
      if (got && buf[got - 1] !== 10) lines++; // 끝에 줄바꿈이 없는 마지막 줄
      return { size, lines };
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}

// 그림 파일: { fd, size, mime }(연 fd 를 넘긴다. 받는 쪽이 닫는다). 그림 확장자·비밀 아님·IMAGE_MAX 이하만
export function rawImage(rootReal, rel, { guard = guardOf() } = {}) {
  const parts = splitRel(rel);
  const mime = IMAGE_TYPES[path.extname(parts.at(-1) || '').toLowerCase()];
  if (!mime) throw fail(400, tr('그림 파일만 이렇게 볼 수 있어.'));
  const { fd, st, real, again } = openIn(rootReal, rel);
  try {
    if (!st.isFile() || secretPath(parts, [real, again], guard)) throw fail(400, tr('그림 파일만 이렇게 볼 수 있어.'));
    if (st.size > BigInt(IMAGE_MAX)) throw fail(413, tr('그림이 너무 커서 미리 보지 않아.'));
    return { fd, size: Number(st.size), mime };
  } catch (e) { fs.closeSync(fd); throw e; }
}

// 최근 에이전트가 바꾼 파일: 세션의 가장 최근 완주 보고(결정 0025)가 git 에 물어 적어 둔 바뀐 파일. 작업 폴더 안에서 지금 열 수 있는지(open)를 같이.
// git 의 경로는 저장소 맨 위 기준이라, 작업 폴더가 저장소의 하위 폴더면 맞지 않을 수 있다(그때는 open false)
export function recentFiles(s, rootReal) {
  const rep = [...(s?.messages || [])].reverse().find((m) => m.kind === 'report' && Array.isArray(m.files?.list));
  if (!rep) return null;
  const list = rep.files.list.slice(0, RECENT_MAX).map((p) => {
    let open = false;
    try { const { real } = resolveIn(rootReal, p); open = fs.statSync(real).isFile(); } catch { /* 지금은 없거나 밖 */ }
    return { path: String(p), open };
  });
  return { at: rep.createdAt || 0, list, more: (rep.files.more || 0) + Math.max(0, rep.files.list.length - RECENT_MAX) };
}

// API(127.0.0.1 전용 서버의 토큰·Host·Origin 검사는 다른 /api 처럼 위에서 한다). cwdOf: 세션 → 작업 폴더(만들지 않는다), appHome: 앱 데이터 폴더
// GET /api/sessions/:id/files?path=         폴더 목록(맨 위면 최근 바꾼 파일도)
// GET /api/sessions/:id/files/preview?path=  미리보기
// GET /api/sessions/:id/files/raw?path=      그림 원본(그림만, 받은 MIME 을 믿지 않게 nosniff·sandbox)
export function filesRoute(route, { store, cwdOf, appHome }) {
  const rootOf = (sid) => {
    const s = store.getSession(sid);
    if (!s) throw fail(404, tr('세션 없음'));
    const cwd = cwdOf(s);
    const root = realRoot(cwd);
    if (root && unsafeWorkdir(root, appHome)) throw fail(403, tr('이 세션의 작업 폴더는 홈·드라이브 맨 위·앱 데이터 폴더라서 파일 보기를 열지 않아. 프로젝트 폴더로 바꾸면 볼 수 있어.'));
    return { s, root, guard: guardOf({ appHome }) };
  };
  route('GET', '/api/sessions/([\\w-]+)/files', async (req, url, [sid]) => {
    const { s, root, guard } = rootOf(sid);
    if (!root) return { path: '', items: [], more: 0, missing: true };
    const out = await listDir(root, url.searchParams.get('path') || '', { guard });
    return out.path ? out : { ...out, recent: recentFiles(s, root) };
  });
  route('GET', '/api/sessions/([\\w-]+)/files/preview', (req, url, [sid]) => {
    const { root, guard } = rootOf(sid);
    if (!root) throw fail(404, tr('작업 폴더가 아직 없어.'));
    return preview(root, url.searchParams.get('path') || '', { guard });
  });
  route('GET', '/api/sessions/([\\w-]+)/files/raw', (req, url, [sid], res) => {
    const { root, guard } = rootOf(sid);
    if (!root) throw fail(404, tr('작업 폴더가 아직 없어.'));
    const f = rawImage(root, url.searchParams.get('path') || '', { guard });
    res.writeHead(200, { 'Content-Type': f.mime, 'Content-Length': String(f.size), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
    // 연 fd 로 읽는다(경로를 다시 열지 않는다). 그사이 파일이 커져도 IMAGE_MAX 까지만
    if (!f.size) { fs.closeSync(f.fd); res.end(); return undefined; }
    const st = fs.createReadStream(null, { fd: f.fd, start: 0, end: Math.min(f.size, IMAGE_MAX) - 1, autoClose: true });
    st.on('error', () => { try { res.destroy(); } catch { /* 이미 닫힘 */ } });
    st.pipe(res);
    return undefined;
  });
}
