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

// 쓸 수 있는 복사본 폴더인가(옛 복사본이 링크·파일로 바뀌어 있지 않은지)
function clearPath(p) {
  let st = null;
  try { st = fs.lstatSync(p); } catch { return; }
  if (st.isSymbolicLink()) dropLink(p);
  else fs.rmSync(p, { recursive: true, force: true });
  return st;
}

// srcDir 의 스킬 폴더를 destDir 에 맞춰 복사한다. dry: 복사할 수 있는지만 본다(쓰지 않는다. 편집 화면의 글자 수 계산).
// → true(복사본이 원본과 같다) / false(못 복사: 상한을 넘음·비밀 이름뿐·읽기 실패·쓰기 실패. 본문을 싣는다)
export function snapshotSkill(srcDir, destDir, { dry = false } = {}) {
  const files = collect(srcDir);
  if (!files) return false;
  if (dry) return true;
  try {
    // 복사본 폴더가 링크나 파일이면 지우고 다시 만든다(에이전트가 바꿨을 수 있다)
    let st = null;
    try { st = fs.lstatSync(destDir); } catch { /* 없음 */ }
    if (st && !st.isDirectory()) clearPath(destDir);
    fs.mkdirSync(destDir, { recursive: true });
    // 쓰기 전에 복사본 안의 링크·정션부터 지운다: 에이전트가 하위 폴더를 바깥으로 가는 정션으로 바꿔 두면 아래 쓰기가 그걸 따라가 handoff 밖에 쓰게 된다
    const unlink = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isSymbolicLink()) dropLink(p);
        else if (e.isDirectory()) unlink(p);
      }
    };
    unlink(destDir);
    // 복사본 폴더의 실제 위치는 그 부모(_skills)에서 구한다: 정리 뒤에 복사본 폴더 자체가 정션으로 바뀌어도 바깥을 기준으로 삼지 않게
    const root = path.join(fs.realpathSync(path.dirname(destDir)), path.basename(destDir));
    if (fs.realpathSync(destDir) !== root) return false;
    const keep = new Set();
    for (const f of files) {
      const to = path.join(destDir, ...f.rel.split('/'));
      keep.add(path.normalize(to));
      const want = fs.readFileSync(f.abs);
      let have = null;
      let links = 1;
      try { const ls = fs.lstatSync(to); if (ls.isFile()) { links = ls.nlink; have = fs.readFileSync(to); } else clearPath(to); } catch { /* 없음 */ }
      // 복사본은 읽기 전용으로 둔다(윈도는 읽기 전용 속성): 에이전트의 편집 도구가 고치려 해도 실패하게. 다시 쓸 때만 잠깐 푼다
      if (have && links === 1 && have.equals(want)) { fs.chmodSync(to, 0o444); continue; }
      // 그 자리에 덮어쓰지 않고 지운 뒤 새로 쓴다: 에이전트가 바깥 파일의 하드링크로 바꿔 뒀으면 링크만 끊기고 바깥 파일은 그대로다(같은 내용이어도 링크가 둘 이상이면 끊는다)
      if (have) fs.rmSync(to, { force: true });
      fs.mkdirSync(path.dirname(to), { recursive: true });
      // 지운 뒤 다시 바꿔치기한 경우까지: 쓸 폴더의 실제 위치가 복사본 폴더 안이 아니면 복사를 그만두고 본문으로 간다
      const real = fs.realpathSync(path.dirname(to));
      if (real !== root && !real.startsWith(root + path.sep)) return false;
      // 확인과 쓰기 사이에 그 자리가 링크로 바뀌어도 따라가지 않게: 같은 폴더에 임시 파일을 새로(wx) 쓰고 rename 으로 바꿔친다(링크면 링크 자체가 바뀐다)
      const tmp = path.join(real, `.${path.basename(to)}.${randomBytes(6).toString('hex')}.tmp`);
      try {
        fs.writeFileSync(tmp, want, { flag: 'wx', mode: 0o600 });
        fs.chmodSync(tmp, 0o444);
        fs.renameSync(tmp, path.join(real, path.basename(to)));
      } catch (e) { try { fs.chmodSync(tmp, 0o644); fs.rmSync(tmp, { force: true }); } catch { /* 없음 */ } throw e; }
    }
    // 원본에 없는 것(에이전트가 만든 파일·폴더·링크)을 지운다. readdir 뒤에 하위 폴더가 바깥 링크로 바뀔 수 있어 항목마다 lstat 으로 다시 보고,
    // 링크·정션은 링크만 지우고(따라가지 않는다), 폴더는 실제 위치가 복사본 폴더 안일 때만 들어간다. 빈 폴더는 rmdir(재귀로 지우지 않는다)
    const within = (p) => { try { return fs.realpathSync(p).startsWith(root + path.sep); } catch { return false; } };
    const sweep = (dir) => {
      for (const n of fs.readdirSync(dir)) {
        const p = path.join(dir, n);
        let st;
        try { st = fs.lstatSync(p); } catch { continue; }
        if (st.isSymbolicLink()) dropLink(p);
        else if (st.isDirectory()) {
          if (!within(p)) { dropLink(p); continue; }
          sweep(p);
          try { if (!fs.readdirSync(p).length) fs.rmdirSync(p); } catch { /* 지우는 사이 바뀜 */ }
        } else if (!keep.has(path.normalize(p))) fs.rmSync(p, { force: true });
      }
    };
    sweep(destDir);
    return true;
  } catch { return false; }
}
