// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// handoff 안의 파일을 링크를 따라가지 않고 쓰고 지운다(조사 노트·카드 결과·앞 단계 결과·대화 파일). Node.js 내장 모듈만 쓴다
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

// handoff 안에 파일 하나를 쓴다. 이 폴더들(stages/·research/…/cards/·대화 파일의 local/·cloud/ 등)은 CLI 에 열리고 Codex·Claude 에선 쓰기도 되니, 에이전트가 파일·폴더를 링크로 바꿔 둘 수 있다.
// - 폴더의 실제 위치(realpath)가 기준 폴더(root: 그 세션 폴더) 안이 아니면 쓰지 않는다. 기준 폴더도 부모 안의 진짜 폴더여야 한다(만들기 전에 이미 있는 가장 가까운 윗폴더도 본다)
// - 링크를 따라가지 않는다: 그 자리가 보통 파일·링크 하나(nlink 1)·크기가 같을 때만 읽어 같은지 본다(FIFO·장치 파일은 읽지 않아 서버가 멈추지 않는다)
// - 다르면 같은 폴더에 임시 파일을 새로(wx, 0o600) 쓰고 rename 으로 바꿔친다: 그 자리가 링크였으면 링크 자체가 바뀌고 가리키던 바깥 파일은 그대로다
// - rename 바로 앞에 폴더가 처음 본 그 폴더(같은 파일 번호, 실제 위치 그대로)인지 다시 본다: 확인 뒤 폴더가 바깥 정션으로 바뀌었으면 바꿔치지 않는다.
//   남은 틈은 이 마지막 확인과 rename 사이뿐이다(SECURITY.md)
// - 윈도에서만 rename 이 잠깐 막히면(다른 프로그램이 그 파일을 열어 둠: EPERM·EBUSY·EACCES) 짧게 몇 번 다시 한다(모두 합쳐 최대 150ms 서버가 멈춘다).
//   다시 할 때마다 바로 앞에 폴더를 다시 본다. 끝내 못 하면 임시 파일을 지운다(폴더가 그대로일 때만). 리눅스·맥은 rename 이 이렇게 막히지 않아 바로 실패로 둔다
// → true(같거나 썼음) / false(기준 폴더 밖·쓰는 사이 폴더가 바뀜). 쓰기 실패는 throw
// 연 파일이 바로 앞에 lstat 으로 본 그 파일(ls: 같은 파일 번호)일 때만 비교한다(O_NOFOLLOW 가 없는 윈도에서 그사이 링크로 바뀐 경우 대비)
const sameFile = (p, buf, ls) => {
  let fd;
  try {
    fd = fs.openSync(p, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
    const st = fs.fstatSync(fd, { bigint: true });
    if (st.ino !== ls.ino || st.dev !== ls.dev) return false;
    if (!st.isFile() || st.nlink !== 1n || st.size !== BigInt(buf.length)) return false;
    const got = Buffer.alloc(buf.length);
    let n = 0;
    for (let r = 1; n < got.length && r > 0; n += r) r = fs.readSync(fd, got, n, got.length - n, n);
    return n === got.length && got.equals(buf);
  } catch { return false; } finally { if (fd !== undefined) fs.closeSync(fd); }
};
// 진짜 폴더(링크 아님)의 파일 번호
export const dirId = (p) => { try { const s = fs.lstatSync(p, { bigint: true }); return s.isDirectory() && !s.isSymbolicLink() ? s : null; } catch { return null; } };
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RETRIES = process.platform === 'win32' ? 3 : 0;
// 기준 폴더(root) 자체도 링크·정션이 아니고 그 부모 안의 진짜 폴더여야 한다(세션 폴더를 바깥 정션으로 바꿔 두면 그 안이 다 바깥이 된다)
// → 맞으면 그 실제 위치(이 값을 기준으로 쓴다: 확인과 기준 위치 읽기 사이에 바뀌는 틈이 없게), 아니면 null
export const ownRoot = (root) => { try { if (!dirId(root)) return null; const r = fs.realpathSync(root); return r === path.join(fs.realpathSync(path.dirname(root)), path.basename(root)) ? r : null; } catch { return null; } };
export function safeWrite(root, dir, file, text) {
  fs.mkdirSync(root, { recursive: true });
  const base = ownRoot(root);
  if (!base) return false;
  const inside = (p) => { const r = fs.realpathSync(p); return r === base || r.startsWith(base + path.sep) ? r : null; };
  let up = dir;
  while (!fs.existsSync(up) && path.dirname(up) !== up) up = path.dirname(up);
  if (!inside(up)) return false;
  fs.mkdirSync(dir, { recursive: true });
  const real = inside(dir);
  const id = real && dirId(real);
  if (!id) return false;
  const to = path.join(real, path.basename(file));
  const buf = Buffer.from(text, 'utf8');
  let st = null;
  try { st = fs.lstatSync(to, { bigint: true }); } catch { /* 없음 */ }
  if (st?.isFile() && st.nlink === 1n && st.size === BigInt(buf.length) && sameFile(to, buf, st)) return true;
  const tmp = path.join(real, `.${path.basename(file)}.${randomBytes(6).toString('hex')}.tmp`);
  let done = false;
  try {
    fs.writeFileSync(tmp, buf, { flag: 'wx', mode: 0o600 });
    for (let i = 0; ; i++) {
      const now = dirId(real);
      if (!now || now.ino !== id.ino || now.dev !== id.dev || fs.realpathSync(real) !== real) return false;
      try { fs.renameSync(tmp, to); done = true; return true; } catch (e) { if (i >= RETRIES || !BUSY.has(e.code)) throw e; }
      pause(25 * (i + 1));
    }
  } finally {
    // 임시 파일은 폴더가 처음 본 그 폴더 그대로일 때만 지운다: 바꿔치기됐으면 그 경로는 바깥의 같은 이름을 가리키니 남겨 둔다.
    // 못 지운 임시 파일은 숨은 이름(.….tmp)으로 남는다
    if (!done) {
      try { const now = dirId(real); if (now && now.ino === id.ino && now.dev === id.dev && fs.realpathSync(real) === real) fs.rmSync(tmp, { force: true }); } catch { /* 남긴다 */ }
    }
  }
}

// dir 안의 name 을 지운다: lstat 으로 본 보통 파일이거나 링크 자체일 때만(링크를 따라가지 않는다. 폴더는 두고, 하드링크는 이 이름만 끊긴다).
// dir 의 실제 위치가 기준 폴더(root: 그 세션 폴더) 안일 때만, 지우기 바로 앞에 dir 이 처음 본 그 폴더(같은 파일 번호·실제 위치)인지 다시 본다.
// → true(지웠거나 없음) / false(지우지 않음). 던지지 않는다
export function safeRemove(root, dir, name) {
  try {
    if (!ownRoot(root)) return false;
    const base = fs.realpathSync(root);
    const real = fs.realpathSync(dir);
    if (real !== base && !real.startsWith(base + path.sep)) return false;
    const id = dirId(real);
    if (!id) return false;
    const p = path.join(real, path.basename(name));
    let st;
    try { st = fs.lstatSync(p); } catch { return true; }
    if (!st.isFile() && !st.isSymbolicLink()) return false;
    const now = dirId(real);
    if (!now || now.ino !== id.ino || now.dev !== id.dev || fs.realpathSync(real) !== real) return false;
    try { fs.unlinkSync(p); } catch (e) { if (!st.isSymbolicLink()) return false; fs.rmdirSync(p); } // 윈도 정션은 rmdir 로 링크만 지운다
    return true;
  } catch { return false; }
}
