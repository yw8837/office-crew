// 작업 폴더 파일 보기(결정 0051): 세션의 작업 폴더 안만 읽기 전용으로 목록·미리보기·그림을 준다. 쓰기·지우기는 없다.
// 경로는 작업 폴더에서의 상대 경로만 받는다(절대 경로·드라이브·.. 조각·NUL·윈도우의 : 는 거절). 실제 경로(링크·정션을 푼 것)가 작업 폴더의 실제 경로 밖이면 거절한다.
// 비밀로 보이는 파일(.env 같은 것)은 목록에는 보이되 내용은 주지 않는다. .git·node_modules 는 목록에서 접힌 폴더로 표시만 한다(열면 보인다)
import fs from 'node:fs';
import path from 'node:path';
import { tr } from './i18n.js';

export const TEXT_MAX = 256 * 1024; // 글 미리보기는 앞 256KB 만
export const IMAGE_MAX = 8 * 1024 * 1024; // 그림은 8MB 까지만 보낸다
export const DIR_MAX = 500; // 한 폴더에서 보여 주는 항목 수(넘으면 개수만)
export const RECENT_MAX = 50; // 위에 보이는 최근 바꾼 파일 수
const FOLDED = new Set(['.git', 'node_modules']);
export const IMAGE_TYPES = Object.freeze({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' });
const MARKDOWN = new Set(['.md', '.markdown', '.mdx']);
const WIN = process.platform === 'win32';

// 비밀로 보이는 파일 이름: .env·.env.local(예시 파일 .env.example·.sample·.template 은 아님), 키·인증서, SSH 개인 키, 패키지 관리자·git 의 인증 파일, credentials·secrets 파일
const SECRET_NAMES = [
  /^\.env(?:\.(?!example$|sample$|template$|dist$)[^.]+)*$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ppk|asc|gpg)$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)$/i,
  /^\.(?:npmrc|yarnrc\.yml|pypirc|netrc|git-credentials|htpasswd|pgpass)$/i,
  /^(?:credentials|secrets?)(?:\.[a-z0-9]+)?$/i,
];
export const isSecretFile = (name) => SECRET_NAMES.some((re) => re.test(String(name || '')));

const fail = (status, msg) => Object.assign(new Error(msg), { status });
const same = (a, b) => (WIN ? a.toLowerCase() === b.toLowerCase() : a === b);
// child 가 root 안(같은 것 포함)인가. 둘 다 실제 경로
export function within(root, child) {
  if (same(root, child)) return true;
  const base = root.endsWith(path.sep) ? root : root + path.sep;
  return WIN ? child.toLowerCase().startsWith(base.toLowerCase()) : child.startsWith(base);
}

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
  try { const r = fs.realpathSync.native(root); return fs.statSync(r).isDirectory() ? r : null; } catch { return null; }
}

// 상대 경로 → { real, parts }. 실제 경로가 작업 폴더 밖이면 403, 없으면 404
export function resolveIn(rootReal, rel) {
  const parts = splitRel(rel);
  let real;
  try { real = fs.realpathSync.native(path.join(rootReal, ...parts)); } catch { throw fail(404, tr('그 파일이 없어.')); }
  if (!within(rootReal, real)) throw fail(403, tr('작업 폴더 밖은 볼 수 없어.'));
  return { real, parts };
}

// 폴더 목록: 폴더 먼저, 이름 순. 항목 { name, dir, size?, secret?, folded?, link?, outside? }
// link: 링크·정션, outside: 그 링크가 작업 폴더 밖을 가리킨다(열 수 없다)
export function listDir(rootReal, rel = '') {
  const { real, parts } = resolveIn(rootReal, rel);
  let st;
  try { st = fs.statSync(real); } catch { throw fail(404, tr('그 파일이 없어.')); }
  if (!st.isDirectory()) throw fail(400, tr('폴더가 아니야.'));
  let names;
  try { names = fs.readdirSync(real, { withFileTypes: true }); } catch { throw fail(403, tr('그 폴더를 읽을 수 없어.')); }
  const items = [];
  for (const d of names) {
    const full = path.join(real, d.name);
    const it = { name: d.name };
    let s = null;
    try {
      const l = fs.lstatSync(full);
      if (l.isSymbolicLink() || (WIN && d.isSymbolicLink())) {
        it.link = true;
        const to = fs.realpathSync.native(full);
        if (!within(rootReal, to)) it.outside = true;
        else s = fs.statSync(to);
      } else s = l;
    } catch { it.link = true; it.outside = true; } // 끊긴 링크·읽을 수 없는 항목은 열지 못하는 링크로
    it.dir = !!s?.isDirectory();
    if (s && !it.dir) it.size = s.size;
    if (it.dir && FOLDED.has(d.name)) it.folded = true;
    if (!it.dir && isSecretFile(d.name)) it.secret = true;
    items.push(it);
  }
  items.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name)));
  return { path: parts.join('/'), items: items.slice(0, DIR_MAX), more: Math.max(0, items.length - DIR_MAX) };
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
// 비밀 파일은 내용을 읽지 않는다. 그림은 내용 대신 kind 만(그림은 rawImage 로 따로 받는다). 글은 앞 TEXT_MAX 바이트(잘린 마지막 글자는 버린다)
export function preview(rootReal, rel) {
  const { real, parts } = resolveIn(rootReal, rel);
  let st;
  try { st = fs.statSync(real); } catch { throw fail(404, tr('그 파일이 없어.')); }
  if (st.isDirectory()) throw fail(400, tr('폴더는 미리 볼 수 없어.'));
  const name = parts.at(-1) || '';
  const base = { path: parts.join('/'), name, size: st.size };
  // 요청한 이름과 실제 파일 이름(링크·윈도우 짧은 이름·끝의 점을 푼 것) 둘 다 본다: 작업 폴더 안 링크 notes.txt → .env 도 비밀
  if (isSecretFile(name) || isSecretFile(path.basename(real))) return { ...base, kind: 'secret' };
  const ext = path.extname(name).toLowerCase();
  if (IMAGE_TYPES[ext]) return { ...base, kind: 'image', ...(st.size > IMAGE_MAX ? { tooBig: true } : {}) };
  if (!st.size) return { ...base, kind: 'empty' };
  const n = Math.min(st.size, TEXT_MAX);
  const buf = Buffer.alloc(n);
  let fd;
  try { fd = fs.openSync(real, 'r'); fs.readSync(fd, buf, 0, n, 0); } catch { throw fail(403, tr('그 파일을 읽을 수 없어.')); } finally { if (fd !== undefined) fs.closeSync(fd); }
  if (binary(buf)) return { ...base, kind: 'binary' };
  let text = new TextDecoder('utf-8').decode(buf);
  const truncated = st.size > TEXT_MAX;
  if (truncated) text = text.replace(/�+$/, ''); // 자른 자리에서 깨진 글자
  return { ...base, kind: MARKDOWN.has(ext) ? 'markdown' : 'text', text, ...(truncated ? { truncated: true } : {}) };
}

// 그림 파일: { file, mime }. 그림 확장자·비밀 아님·IMAGE_MAX 이하만
export function rawImage(rootReal, rel) {
  const { real, parts } = resolveIn(rootReal, rel);
  const name = parts.at(-1) || '';
  const mime = IMAGE_TYPES[path.extname(name).toLowerCase()];
  if (!mime || isSecretFile(name) || isSecretFile(path.basename(real))) throw fail(400, tr('그림 파일만 이렇게 볼 수 있어.'));
  let st;
  try { st = fs.statSync(real); } catch { throw fail(404, tr('그 파일이 없어.')); }
  if (!st.isFile()) throw fail(400, tr('그림 파일만 이렇게 볼 수 있어.'));
  if (st.size > IMAGE_MAX) throw fail(413, tr('그림이 너무 커서 미리 보지 않아.'));
  return { file: real, mime };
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

// API(127.0.0.1 전용 서버의 토큰·Host·Origin 검사는 다른 /api 처럼 위에서 한다). cwdOf: 세션 → 작업 폴더(만들지 않는다)
// GET /api/sessions/:id/files?path=         폴더 목록(맨 위면 최근 바꾼 파일도)
// GET /api/sessions/:id/files/preview?path=  미리보기
// GET /api/sessions/:id/files/raw?path=      그림 원본(그림만, 받은 MIME 을 믿지 않게 nosniff·sandbox)
export function filesRoute(route, { store, cwdOf }) {
  const rootOf = (sid) => {
    const s = store.getSession(sid);
    if (!s) throw fail(404, tr('세션 없음'));
    return { s, root: realRoot(cwdOf(s)) };
  };
  route('GET', '/api/sessions/([\\w-]+)/files', (req, url, [sid]) => {
    const { s, root } = rootOf(sid);
    if (!root) return { path: '', items: [], more: 0, missing: true };
    const rel = url.searchParams.get('path') || '';
    const out = listDir(root, rel);
    return out.path ? out : { ...out, recent: recentFiles(s, root) };
  });
  route('GET', '/api/sessions/([\\w-]+)/files/preview', (req, url, [sid]) => {
    const { root } = rootOf(sid);
    if (!root) throw fail(404, tr('작업 폴더가 아직 없어.'));
    return preview(root, url.searchParams.get('path') || '');
  });
  route('GET', '/api/sessions/([\\w-]+)/files/raw', (req, url, [sid], res) => {
    const { root } = rootOf(sid);
    if (!root) throw fail(404, tr('작업 폴더가 아직 없어.'));
    const f = rawImage(root, url.searchParams.get('path') || '');
    res.writeHead(200, { 'Content-Type': f.mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
    const st = fs.createReadStream(f.file);
    st.on('error', () => { try { res.destroy(); } catch { /* 이미 닫힘 */ } });
    st.pipe(res);
    return undefined;
  });
}
