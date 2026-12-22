// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 스킬 폴더의 복사본(2026-12-15): 스킬을 경로로 줄 때 원본 폴더를 CLI 에 열지 않는다(--add-dir 는 읽기만이 아니라 쓰기도 열어서,
// Claude 의 파일 편집 허용 권한은 그 폴더의 수정·삭제·이동을 묻지 않고 허락한다). 대신 데이터 폴더(handoff/_skills/<스킬>)에 복사본을 두고 그 SKILL.md 를 가리킨다.
// - 비밀 이름 규칙(secret-name.js)에 맞는 파일·폴더, 심볼릭 링크, .git 은 복사하지 않는다(스킬 폴더 자체가 링크인 것은 사용자가 건 것이라 따라간다)
// - 크기·개수 상한을 넘으면 복사하지 않는다(호출한 쪽이 본문을 싣는다)
// - 실행마다 원본과 맞춘다: 달라진 파일은 다시 쓰고, 원본에 없는 파일(에이전트가 복사본에 만든 것)은 지운다. 에이전트가 복사본을 고쳐도 원본에는 닿지 않고 다음 실행에 되돌아온다
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { isSecretFile, SECRET_DIR } from './secret-name.js';

export const SKILL_SNAP_MAX = 2 * 1024 * 1024; // 스킬 하나의 복사 상한(바이트)
const MAX_FILES = 200;
const MAX_DEPTH = 6;

// 원본 폴더의 복사할 파일 목록 { rel(/ 구분), abs, size }. 상한을 넘거나 SKILL.md 가 복사 대상이 아니면 null
function collect(srcDir) {
  const files = [];
  let total = 0;
  let ok = true;
  const walk = (dir, rel, depth) => {
    if (!ok) return;
    if (depth > MAX_DEPTH) { ok = false; return; }
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { ok = false; return; }
    for (const e of ents) {
      if (e.isSymbolicLink()) continue; // 링크는 복사하지 않는다(어디를 가리키는지 모른다)
      const r = rel ? `${rel}/${e.name}` : e.name;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== '.git' && !SECRET_DIR.test(e.name)) walk(abs, r, depth + 1); continue; }
      if (!e.isFile() || isSecretFile(e.name)) continue;
      let size;
      try { size = fs.statSync(abs).size; } catch { continue; }
      total += size;
      if (files.length >= MAX_FILES || total > SKILL_SNAP_MAX) { ok = false; return; }
      files.push({ rel: r, abs, size });
    }
  };
  walk(srcDir, '', 0);
  return ok && files.some((f) => f.rel === 'SKILL.md') ? files : null;
}

// 복사본 폴더 이름: 스킬 id 를 알아볼 수 있게 + 해시(다른 id 가 같은 이름으로 접히지 않게)
export const snapName = (id) => `${String(id).replace(/[^\w-]+/g, '_').slice(0, 40)}-${createHash('sha256').update(String(id)).digest('hex').slice(0, 8)}`;

// 링크·정션은 링크 자체만 지운다(가리키는 곳을 따라가거나 재귀로 지우지 않는다. 윈도의 폴더 링크·정션은 rmdir 로 지운다)
function dropLink(p) {
  try { fs.unlinkSync(p); } catch { try { fs.rmdirSync(p); } catch { /* 이미 없음 */ } }
}

// 진짜 폴더(링크 아님)의 파일 번호. 아니면 null
function dirId(p) {
  try { const s = fs.lstatSync(p, { bigint: true }); return s.isDirectory() && !s.isSymbolicLink() ? s : null; } catch { return null; }
}
// 그 폴더가 처음 본 그 폴더 그대로인가(사이에 링크·정션이나 다른 폴더로 바뀌지 않았나). 폴더 아래 경로로 무언가 하기 바로 앞에 다시 본다
const sameDir = (p, id) => { const s = dirId(p); return !!s && s.ino === id.ino && s.dev === id.dev; };
const moved = () => new Error('skill copy folder changed while syncing');

// 보통 파일이 want 와 같으면 읽기 전용으로 두고 true. 연 파일(fd) 기준으로 보고 바꾼다:
// 확인 뒤 그 자리가 FIFO·장치로 바뀌어도 멈추지 않게 O_NONBLOCK, 링크면 열지 않게 O_NOFOLLOW(윈도에는 둘 다 없다. 윈도에는 FIFO 도 없다).
// 연 파일이 바로 앞에 lstat 으로 본 그 파일(ls: 같은 파일 번호)인지도 본다: 그사이 링크나 윗폴더 정션으로 바뀌어 다른 파일이 열렸으면 손대지 않는다(O_NOFOLLOW 가 없는 윈도 대비)
function sameAs(p, want, ls) {
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
  let fd;
  try { fd = fs.openSync(p, O_RDONLY | O_NOFOLLOW | O_NONBLOCK); } catch { return false; }
  try {
    const st = fs.fstatSync(fd, { bigint: true });
    if (st.ino !== ls.ino || st.dev !== ls.dev) return false;
    if (!st.isFile() || st.nlink !== 1n || st.size !== BigInt(want.length)) return false;
    const buf = Buffer.alloc(want.length);
    let got = 0;
    while (got < buf.length) { const n = fs.readSync(fd, buf, got, buf.length - got, got); if (!n) return false; got += n; }
    if (!buf.equals(want)) return false;
    fs.fchmodSync(fd, 0o444);
    return true;
  } catch { return false; } finally { fs.closeSync(fd); }
}

// 휴지 폴더(CLI 에 열지 않는 곳)로 옮긴 것을 지운다: 링크는 링크만, 폴더는 진짜 폴더일 때만 들어간다.
// 던지지 않는다: 못 지운 것(권한·잠김)은 남겨 두고 다음 실행이 처음에 다시 치운다.
// 파일은 권한을 바꾸지 않는다(바깥 파일의 하드링크면 그 속성은 바깥 파일과 같이 쓴다). 윈도의 읽기 전용 파일도 지우기는 된다(Node.js 22 미만은 아래 예외)
// 폴더는 리눅스·맥에서 주인 쓰기 권한을 준다(에이전트가 0o555 로 막아 둔 폴더): 링크를 따라가지 않게 열어(O_NOFOLLOW) 방금 본 그 폴더일 때만 연 것 기준으로.
// 목록을 읽은 뒤에도 처음 본 그 폴더(같은 파일 번호)인지 다시 보고, 아니면 들어가지 않는다(그사이 바깥 정션으로 바뀌었으면 링크만 지운다)
const OLD_WIN_RM = process.platform === 'win32' && Number(process.versions.node.split('.')[0]) < 22;
function empty(p) {
  let st;
  try { st = fs.lstatSync(p, { bigint: true }); } catch { return; }
  if (st.isSymbolicLink()) return dropLink(p);
  if (!st.isDirectory()) {
    // 윈도의 Node.js 22 미만은 읽기 전용 파일을 지울 때 읽기 전용 속성을 먼저 푼다. 하드링크면 그 속성은 바깥 파일과 같이 쓰니,
    // 읽기 전용이고 링크가 둘 이상인 파일은 지우지 않고 휴지 폴더에 둔다(CLI 에 열지 않는 곳. 바깥 파일의 권한을 바꾸지 않는 쪽을 고른다)
    if (OLD_WIN_RM && !(st.mode & 0o200n) && st.nlink > 1n) return;
    try { fs.rmSync(p, { force: true }); } catch { /* 다음 실행에 */ }
    return;
  }
  if (process.platform !== 'win32') {
    const { O_RDONLY, O_DIRECTORY = 0, O_NOFOLLOW = 0 } = fs.constants;
    try {
      const fd = fs.openSync(p, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
      try { const f = fs.fstatSync(fd, { bigint: true }); if (f.isDirectory() && f.ino === st.ino && f.dev === st.dev) fs.fchmodSync(fd, 0o700); } finally { fs.closeSync(fd); }
    } catch { /* 그대로 해 본다 */ }
  }
  let names = [];
  try { names = fs.readdirSync(p); } catch { /* 없음 */ }
  // 항목마다 들어가기 바로 앞에 이 폴더가 처음 본 그 폴더인지 다시 본다(아니면 멈추고, 링크로 바뀌었으면 링크만 지운다)
  const gone = () => { let s2 = null; try { s2 = fs.lstatSync(p); } catch { /* 없음 */ } if (s2?.isSymbolicLink()) dropLink(p); };
  for (const n of names) { if (!sameDir(p, st)) return gone(); empty(path.join(p, n)); }
  if (!sameDir(p, st)) return gone();
  // 윈도: 에이전트가 읽기 전용 속성을 붙인 폴더는 Node.js 20 이 지우지 못하니 속성을 먼저 푼다(방금 같은 폴더인지 본 진짜 폴더만. 폴더 속성뿐이라 바깥 파일 내용·권한과는 상관없다)
  if (process.platform === 'win32' && !(st.mode & 0o200n)) { try { fs.chmodSync(p, 0o700); } catch { /* 그대로 해 본다 */ } }
  try { fs.rmdirSync(p); } catch { /* 지우는 사이 바뀜 */ }
}

// srcDir 의 스킬 폴더를 destDir 에 맞춰 복사한다. dry: 복사할 수 있는지만 본다(쓰지 않는다. 편집 화면의 글자 수 계산).
// → true(복사본이 원본과 같다) / false(못 복사: 상한을 넘음·비밀 이름뿐·읽기 실패·쓰기 실패·맞추는 사이 복사본 폴더가 바뀜. 본문을 싣는다)
export function snapshotSkill(srcDir, destDir, { dry = false } = {}) {
  const files = collect(srcDir);
  if (!files) return false;
  if (dry) return true;
  let bin = null;
  try {
    // 복사본 폴더가 링크나 파일이면 지우고 다시 만든다(에이전트가 바꿨을 수 있다)
    let st = null;
    try { st = fs.lstatSync(destDir); } catch { /* 없음 */ }
    if (st && !st.isDirectory()) { if (st.isSymbolicLink()) dropLink(destDir); else fs.rmSync(destDir, { force: true }); }
    fs.mkdirSync(destDir, { recursive: true });
    // 복사본 폴더의 실제 위치는 그 부모(_skills)에서 구한다: 복사본 폴더 자체가 정션으로 바뀌어도 바깥을 기준으로 삼지 않게
    const top = fs.realpathSync(path.dirname(destDir));
    const root = path.join(top, path.basename(destDir));
    const rootId = dirId(destDir);
    if (!rootId || fs.realpathSync(destDir) !== root) return false;
    const within = (p) => { try { return fs.realpathSync(p).startsWith(root + path.sep); } catch { return false; } };
    // 휴지 폴더: 지울 것은 먼저 여기로 옮긴다(rename 은 링크를 따라가지 않고 그 항목 자체를 옮긴다). _skills/.trash 는 CLI 에 열지 않는다
    const trash = path.join(top, '.trash');
    const tst = (() => { try { return fs.lstatSync(trash); } catch { return null; } })();
    if (tst && !(tst.isDirectory() && !tst.isSymbolicLink())) { if (tst.isSymbolicLink()) dropLink(trash); else fs.rmSync(trash, { force: true }); }
    fs.mkdirSync(trash, { recursive: true });
    if (fs.realpathSync(trash) !== trash) return false;
    // 앞 실행이 못 지우고 남긴 것부터 치운다. 이 함수는 동기라 한 앱(프로세스) 안의 다른 실행과는 겹치지 않는다.
    // 같은 데이터 폴더를 쓰는 앱이 둘 떠 있으면 다른 앱이 이 실행의 휴지 폴더를 치울 수 있고, 그러면 이 실행은 확인(sameDir)에서 멈춰 본문으로 간다
    try { for (const n of fs.readdirSync(trash)) empty(path.join(trash, n)); } catch { /* 다음 실행에 */ }
    bin = path.join(trash, randomBytes(6).toString('hex'));
    fs.mkdirSync(bin);
    const binId = dirId(bin);
    // dir 아래 항목 p 를 휴지 폴더로 옮긴다. 옮기기 바로 앞에 dir 가 처음 본 폴더 그대로인지 다시 본다
    // 리눅스·맥은 폴더를 다른 부모로 옮길 때 그 폴더 자체의 쓰기 권한이 필요하다('..' 를 고친다). 에이전트가 0o555 로 막아 둔 폴더면
    // 링크를 따라가지 않게 열어(O_NOFOLLOW) 방금 lstat 으로 본 그 폴더(같은 파일 번호)일 때만 연 것 기준으로 주인 쓰기 권한을 주고 한 번 더 옮긴다
    const toBin = (dir, id, p, s = null) => {
      if (!sameDir(dir, id) || !sameDir(bin, binId)) throw moved();
      const dest = path.join(bin, randomBytes(6).toString('hex'));
      try { fs.renameSync(p, dest); return; } catch (e) {
        if (!(s?.isDirectory() && (e.code === 'EACCES' || e.code === 'EPERM') && process.platform !== 'win32')) throw e;
      }
      const { O_RDONLY, O_DIRECTORY = 0, O_NOFOLLOW = 0 } = fs.constants;
      const fd = fs.openSync(p, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
      try {
        const st = fs.fstatSync(fd, { bigint: true });
        if (!st.isDirectory() || st.ino !== s.ino || st.dev !== s.dev) throw moved();
        fs.fchmodSync(fd, 0o700);
      } finally { fs.closeSync(fd); }
      if (!sameDir(dir, id) || !sameDir(bin, binId)) throw moved();
      fs.renameSync(p, dest);
    };
    // 쓰기 전에 복사본 안의 링크·정션부터 지운다: 에이전트가 하위 폴더를 바깥으로 가는 정션으로 바꿔 두면 아래 쓰기가 그걸 따라가 handoff 밖에 쓰게 된다.
    // readdir 때 본 종류를 믿지 않고 항목마다 lstat 으로 다시 본다. 링크면 링크만 지우고, 폴더는 실제 위치가 복사본 안일 때만 들어간다
    const unlink = (dir, id) => {
      const names = fs.readdirSync(dir);
      if (!sameDir(dir, id)) throw moved();
      for (const n of names) {
        const p = path.join(dir, n);
        let s;
        try { s = fs.lstatSync(p, { bigint: true }); } catch { continue; }
        if (s.isSymbolicLink()) { if (!sameDir(dir, id)) throw moved(); dropLink(p); }
        else if (s.isDirectory()) { if (!within(p)) throw moved(); unlink(p, s); }
      }
    };
    unlink(destDir, rootId);
    const keep = new Set();
    const keepDirs = new Set();
    for (const f of files) {
      const to = path.join(destDir, ...f.rel.split('/'));
      const dir = path.dirname(to);
      keep.add(path.normalize(to));
      for (let d = dir; d.length > destDir.length; d = path.dirname(d)) keepDirs.add(path.normalize(d));
      const want = fs.readFileSync(f.abs);
      // 쓸 폴더: 이미 있는 가장 가까운 윗폴더가 복사본 안일 때만 만든다. 만든 뒤 진짜 폴더이고 실제 위치가 복사본 안인지 보고,
      // 그 파일 번호(pid)를 이 파일을 다루는 내내 기준으로 삼는다(아래 경로 작업마다 바로 앞에 다시 본다)
      let up = dir;
      while (!fs.existsSync(up) && up !== destDir && path.dirname(up) !== up) up = path.dirname(up);
      if (up !== destDir && !within(up)) return false;
      fs.mkdirSync(dir, { recursive: true });
      const pid = dirId(dir);
      const real = pid && fs.realpathSync(dir);
      if (!pid || (real !== root && !real.startsWith(root + path.sep))) return false;
      let ls = null;
      try { ls = fs.lstatSync(to, { bigint: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      // 복사본은 읽기 전용으로 둔다(윈도는 읽기 전용 속성): 에이전트의 편집 도구가 고치려 해도 실패하게
      if (ls?.isFile() && sameAs(to, want, ls)) continue;
      // 그 자리에 덮어쓰거나 제자리에서 지우지 않고 휴지 폴더로 옮긴다: 바깥 파일의 하드링크였으면 링크만 끊기고(같은 내용이어도 링크가 둘 이상이면 끊는다),
      // 확인 뒤 윗폴더가 바깥 정션으로 바뀌었으면 옮기기 전 확인(sameDir)에서 멈춘다
      if (ls) toBin(dir, pid, to);
      // 같은 폴더에 임시 파일을 새로(wx) 쓰고, rename 바로 앞에 폴더가 그대로인지(파일 번호·실제 위치) 다시 본 뒤 바꿔친다(링크면 링크 자체가 바뀐다)
      const tmp = path.join(real, `.${path.basename(to)}.${randomBytes(6).toString('hex')}.tmp`);
      let fd;
      try {
        fd = fs.openSync(tmp, 'wx', 0o600);
        fs.writeSync(fd, want);
        fs.fchmodSync(fd, 0o444);
        fs.closeSync(fd);
        fd = undefined;
        if (!sameDir(dir, pid) || fs.realpathSync(dir) !== real) throw moved();
        fs.renameSync(tmp, path.join(real, path.basename(to)));
      } catch (e) {
        if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* 없음 */ } }
        // 임시 파일은 폴더가 처음 본 그 폴더 그대로일 때만 지운다(권한은 바꾸지 않는다): 바꿔치기됐으면 그 경로는 바깥을 가리켜
        // 같은 이름의 바깥 파일(하드링크일 수도 있다)을 건드리게 되니 남겨 둔다
        try { if (sameDir(dir, pid) && fs.realpathSync(dir) === real) fs.rmSync(tmp, { force: true }); } catch { /* 없음 */ }
        throw e;
      }
    }
    // 원본에 없는 것(에이전트가 만든 파일·폴더·링크)은 그 자리에서 지우지 않고 휴지 폴더로 옮긴 뒤 거기서 지운다:
    // 확인과 지우기 사이에 하위 폴더가 바깥 정션으로 바뀌어도 바깥 파일을 지우지 않게. 들어가는 폴더는 원본에도 있는 폴더뿐이고,
    // 옮기기 바로 앞마다 그 폴더가 처음 본 폴더 그대로인지 다시 본다(남은 틈: 그 확인과 rename 사이. SECURITY.md)
    let ok = true;
    // 윈도·맥은 보통 대소문자를 가리지 않는다: 원본 폴더·파일 이름의 대소문자만 바꾼 것(ref → REF)은 같은 자리라 위 쓰기 단계가 그대로 지나간다.
    // 그런 항목은 휴지 폴더로 옮기고 이번 실행은 복사본을 쓰지 않는다(ok=false, 다음 실행이 원본 이름으로 다시 만든다)
    const fold = process.platform === 'win32' || process.platform === 'darwin';
    const low = fold ? new Set([...keep, ...keepDirs].map((k) => k.toLowerCase())) : null;
    const sweep = (dir, id) => {
      const names = fs.readdirSync(dir);
      if (!sameDir(dir, id)) throw moved();
      for (const n of names) {
        const p = path.join(dir, n);
        const key = path.normalize(p);
        let s;
        try { s = fs.lstatSync(p, { bigint: true }); } catch { continue; }
        if (s.isDirectory() && !s.isSymbolicLink() && keepDirs.has(key)) {
          if (!within(p)) throw moved();
          sweep(p, s);
        } else if (!(s.isFile() && keep.has(key))) {
          if (keep.has(key) || keepDirs.has(key) || low?.has(key.toLowerCase())) ok = false; // 원본 파일·폴더 자리가 다른 것으로 바뀜
          toBin(dir, id, p, s);
        }
      }
    };
    sweep(destDir, rootId);
    return ok;
  } catch { return false; } finally { if (bin) { try { empty(bin); } catch { /* 다음 실행이 처음에 치운다 */ } } }
}
