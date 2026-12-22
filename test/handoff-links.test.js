// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// handoff 폴더의 파일을 다시 쓸 때 링크를 따라가지 않는다(검사 뒤 고침). 이 폴더들(stages/·research/…/cards/·_skills/·대화 파일의 local/·cloud/)은 CLI 에 열리고
// Codex·Claude 에선 쓰기도 되니, 에이전트가 파일·폴더를 바깥 링크로 바꿔 둘 수 있다. 앱이 다시 써도 바깥 파일은 그대로여야 한다. 실제 AI 사용량 0
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { bindLang } from '../server/i18n.js';
import { writeNote, writeCard, writeStage } from '../server/savings.js';
import { snapshotSkill } from '../server/skill-snapshot.js';
import { writeConversation } from '../server/handoff.js';

bindLang(() => 'ko');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-hlinks-'));
after(() => {
  // 복사본은 읽기 전용이라 지우기 전에 푼다
  const loosen = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) loosen(p); else if (e.isFile()) { try { fs.chmodSync(p, 0o644); } catch { /* 없음 */ } } } };
  try { loosen(tmp); } catch { /* 없음 */ }
  fs.rmSync(tmp, { recursive: true, force: true });
});
const posix = process.platform !== 'win32';
const qs = (answer) => [{ id: 'q1', text: '질문', name: '조사봇', status: 'done', answer }];
const need = (text) => ({ id: 'k1', title: '자료', text });
const outs = (text) => [{ name: '가', text }];
// 세 쓰기 함수: [이름, 쓰기(root, 글) → 결과]
const writers = [
  ['writeNote', (root, v) => writeNote(root, 's1', 'm1', qs(v), { work: true })],
  ['writeCard', (root, v) => writeCard(root, 's1', 'm1', need(v), { always: true })],
  ['writeStage', (root, v) => writeStage(root, 's1', 'run-a1', 0, '조사', outs(v))],
];
const fresh = (tag) => {
  const root = path.join(tmp, tag, 'handoff');
  const outside = path.join(tmp, tag, 'outside');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  return { root, outside };
};
// 파일 심볼릭 링크는 윈도에서 권한(개발자 모드·관리자)이 있어야 만들어진다. 못 만들면 그 확인만 건너뛴다
const trySymlink = (target, at, type) => { try { fs.symlinkSync(target, at, type); return true; } catch (e) { if (['EPERM', 'EACCES'].includes(e.code)) return false; throw e; } };

test('1. 파일을 바깥 파일 링크로 바꾼 뒤 다시 써도 바깥 파일은 그대로, 그 자리는 보통 파일이 된다', (t) => {
  for (const [label, write] of writers) {
    const { root, outside } = fresh(`sym-${label}`);
    const w = write(root, '첫 글');
    assert.ok(w, label);
    const victim = path.join(outside, 'victim.txt');
    fs.writeFileSync(victim, 'ORIG');
    fs.rmSync(w.file);
    // 못 만드는 환경이면 세 함수 모두 못 만든다: 통과가 아니라 건너뜀으로 남긴다
    if (!trySymlink(victim, w.file, 'file')) { t.skip('파일 심볼릭 링크를 못 만드는 환경(윈도 개발자 모드·관리자 아님)'); return; }
    const again = write(root, '둘째 글');
    assert.ok(again, `${label}: 다시 쓴다`);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', `${label}: 바깥 파일은 그대로`);
    assert.ok(!fs.lstatSync(w.file).isSymbolicLink() && fs.readFileSync(w.file, 'utf8').includes('둘째 글'), `${label}: 링크 자체가 새 파일로 바뀐다`);
  }
});

test('2. 하드링크: 바깥 파일의 하드링크로 바꿔도(내용이 같아도) 바깥 파일은 그대로, 링크는 끊긴다', () => {
  for (const [label, write] of writers) {
    const { root, outside } = fresh(`hard-${label}`);
    const w = write(root, '같은 글');
    const body = fs.readFileSync(w.file, 'utf8');
    const victim = path.join(outside, 'victim.txt');
    // 내용이 다른 바깥 파일
    fs.writeFileSync(victim, 'ORIG');
    fs.rmSync(w.file);
    fs.linkSync(victim, w.file);
    assert.ok(write(root, '같은 글'));
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', `${label}: 바깥 파일 내용은 그대로`);
    assert.equal(fs.statSync(w.file).nlink, 1, `${label}: 링크가 끊긴다`);
    assert.equal(fs.readFileSync(w.file, 'utf8'), body);
    // 내용·크기까지 같은 바깥 파일(같으면 넘기는 검사가 링크 둘 이상이면 넘기지 않는다)
    fs.writeFileSync(victim, body);
    fs.rmSync(w.file);
    fs.linkSync(victim, w.file);
    assert.ok(write(root, '같은 글'));
    assert.equal(fs.statSync(w.file).nlink, 1, `${label}: 같은 글이어도 링크는 끊는다`);
    assert.equal(fs.statSync(victim).nlink, 1);
  }
});

test('3. 폴더를 바깥 폴더 링크(윈도 정션)로 바꾸면 쓰지 않는다(null). 바깥에는 아무것도 안 생긴다', () => {
  for (const [label, write] of writers) {
    const { root, outside } = fresh(`dir-${label}`);
    const w = write(root, '첫 글');
    // 파일이 든 폴더 자체
    fs.rmSync(w.dir, { recursive: true, force: true });
    fs.symlinkSync(outside, w.dir, 'junction');
    assert.equal(write(root, '둘째 글'), null, `${label}: 파일 폴더가 링크면 쓰지 않는다`);
    assert.deepEqual(fs.readdirSync(outside), [], `${label}: 바깥 폴더는 비어 있다`);
    fs.rmSync(w.dir, { force: true, recursive: false });
    // 세션 폴더(가장 위)를 링크로: 그 아래 폴더를 바깥에 만들지도 않는다
    fs.rmSync(path.join(root, 's1'), { recursive: true, force: true });
    fs.symlinkSync(outside, path.join(root, 's1'), 'junction');
    assert.equal(write(root, '셋째 글'), null, `${label}: 윗폴더가 링크여도 쓰지 않는다`);
    assert.deepEqual(fs.readdirSync(outside), [], `${label}: 바깥에 폴더도 만들지 않는다`);
  }
});

test('4. 새로 쓴 파일은 주인만 읽고 쓴다(0o600)', { skip: posix ? false : '윈도는 파일 권한 비트가 없음' }, () => {
  for (const [label, write] of writers) {
    const { root } = fresh(`mode-${label}`);
    const w = write(root, '글');
    assert.equal(fs.statSync(w.file).mode & 0o777, 0o600, label);
  }
});

test('5. FIFO·/dev/zero 링크로 바꿔도 읽다가 서버가 멈추지 않고 보통 파일로 다시 쓴다', { skip: posix ? false : 'FIFO·/dev/zero 는 리눅스·맥에서만' }, () => {
  for (const [label, write] of writers) {
    const { root } = fresh(`fifo-${label}`);
    const w = write(root, '첫 글');
    fs.rmSync(w.file);
    const mk = spawnSync('mkfifo', [w.file]);
    assert.equal(mk.status, 0, 'mkfifo');
    assert.ok(write(root, '첫 글'), `${label}: FIFO 자리`);
    assert.ok(fs.lstatSync(w.file).isFile(), `${label}: FIFO 가 보통 파일로 바뀐다`);
    fs.rmSync(w.file);
    fs.symlinkSync('/dev/zero', w.file);
    assert.ok(write(root, '첫 글'), `${label}: /dev/zero 링크 자리`);
    assert.ok(fs.lstatSync(w.file).isFile() && fs.readFileSync(w.file, 'utf8').includes('첫 글'));
  }
});

test('6. 스킬 복사본: 지우기(sweep)가 폴더 목록을 읽은 뒤 하위 폴더가 바깥 정션으로 바뀌어도 바깥 파일을 지우지 않는다', () => {
  const root = path.join(tmp, 'snap-sweep');
  const src = path.join(root, 'src'), dest = path.join(root, '_skills', 'a'), outside = path.join(root, 'outside');
  fs.mkdirSync(src, { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(src, 'SKILL.md'), '본문');
  assert.equal(snapshotSkill(src, dest), true);
  const victim = path.join(outside, 'victim.md');
  fs.writeFileSync(victim, 'ORIG');
  // 에이전트가 만든 폴더(원본에 없음)
  fs.mkdirSync(path.join(dest, 'extra'));
  fs.writeFileSync(path.join(dest, 'extra', 'x.md'), 'x');
  // 지우기가 복사본 폴더 목록을 읽은 바로 뒤에 extra 를 바깥 정션으로 바꿔치기한다(복사본 폴더 목록 읽기는 링크 정리가 첫째, 지우기가 둘째)
  const orig = fs.readdirSync;
  let swapped = false;
  let calls = 0;
  fs.readdirSync = function (p, opts) {
    const r = orig.call(this, p, opts);
    if (!swapped && path.resolve(String(p)) === path.resolve(dest) && ++calls === 2) {
      swapped = true;
      fs.rmSync(path.join(dest, 'extra'), { recursive: true, force: true });
      fs.symlinkSync(outside, path.join(dest, 'extra'), 'junction');
    }
    return r;
  };
  try { assert.equal(snapshotSkill(src, dest), true); } finally { fs.readdirSync = orig; }
  assert.ok(swapped, '바꿔치기가 일어났다');
  assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', '바깥 파일은 지워지지 않는다');
  assert.equal(fs.existsSync(path.join(dest, 'extra')), false, '링크 자체는 지운다');
});

test('7. 스킬 복사본: 쓸 폴더를 확인한 뒤 그 파일 자리가 바깥 파일의 하드링크로 바뀌어도 바깥 파일에 쓰지 않는다', () => {
  const root = path.join(tmp, 'snap-write');
  const src = path.join(root, 'src'), dest = path.join(root, '_skills', 'a'), outside = path.join(root, 'outside');
  fs.mkdirSync(src, { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(src, 'SKILL.md'), '본문');
  const victim = path.join(outside, 'victim.md');
  fs.writeFileSync(victim, 'ORIG');
  const to = path.join(dest, 'SKILL.md');
  // 쓸 폴더의 실제 위치를 확인한 바로 뒤에 그 자리에 바깥 파일의 하드링크를 놓는다
  // 복사본 폴더의 실제 위치 확인은 첫째가 복사본 폴더 자체, 둘째가 SKILL.md 를 쓸 폴더
  const orig = fs.realpathSync;
  let swapped = false;
  let calls = 0;
  fs.realpathSync = function (p, ...rest) {
    const r = orig.call(this, p, ...rest);
    if (!swapped && path.resolve(String(p)) === path.resolve(dest) && ++calls === 2) { swapped = true; fs.linkSync(victim, to); }
    return r;
  };
  try { assert.equal(snapshotSkill(src, dest), true); } finally { fs.realpathSync = orig; }
  assert.ok(swapped, '바꿔치기가 일어났다');
  assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', '바깥 파일 내용은 그대로');
  fs.writeFileSync(victim, 'ORIG2'); // 읽기 전용이 됐으면 여기서 실패한다
  assert.equal(fs.readFileSync(to, 'utf8'), '본문');
  assert.equal(fs.statSync(to).nlink, 1);
});

// 스킬 복사본 하나를 만들어 둔다: SKILL.md 와 원본에도 있는 하위 폴더 ref/doc.md
const snapSetup = (tag) => {
  const root = path.join(tmp, tag);
  const src = path.join(root, 'src'), dest = path.join(root, '_skills', 'a'), outside = path.join(root, 'outside');
  fs.mkdirSync(path.join(src, 'ref'), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(src, 'SKILL.md'), '본문');
  fs.writeFileSync(path.join(src, 'ref', 'doc.md'), '참고');
  assert.equal(snapshotSkill(src, dest), true);
  return { src, dest, outside };
};
// 복사본 폴더 안의 폴더 하나를 바깥 정션으로 바꿔치기(안의 파일은 읽기 전용이라 풀고 지운다)
const swapToJunction = (dir, outside) => {
  for (const n of fs.readdirSync(dir)) { try { fs.chmodSync(path.join(dir, n), 0o644); } catch { /* 없음 */ } }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.symlinkSync(outside, dir, 'junction');
};
// fs 의 함수 하나를 잠깐 바꿔 끼운다: 원래 함수를 부른 뒤 hook(경로, 몇 번째)을 부른다
const wrapFs = (name, hook) => {
  const orig = fs[name];
  const seen = new Map();
  fs[name] = function (p, ...rest) {
    const r = orig.call(this, p, ...rest);
    const key = path.resolve(String(p));
    seen.set(key, (seen.get(key) || 0) + 1);
    hook(key, seen.get(key));
    return r;
  };
  return () => { fs[name] = orig; };
};

test('8. 스킬 복사본: 링크 정리가 폴더 목록을 읽은 뒤 하위 폴더가 바깥 정션으로 바뀌어도 그 정션을 따라가 바깥 링크를 지우지 않는다', () => {
  const { src, dest, outside } = snapSetup('snap-unlink');
  const target = path.join(path.dirname(outside), 'target');
  fs.mkdirSync(target);
  const userLink = path.join(outside, 'userlink');
  fs.symlinkSync(target, userLink, 'junction'); // 바깥에 있는 사용자의 링크
  fs.mkdirSync(path.join(dest, 'extra'));
  let swapped = false;
  // 첫 목록 읽기(링크 정리) 바로 뒤에 extra 를 바깥 정션으로
  const undo = wrapFs('readdirSync', (p, n) => {
    if (!swapped && p === path.resolve(dest) && n === 1) { swapped = true; fs.rmdirSync(path.join(dest, 'extra')); fs.symlinkSync(outside, path.join(dest, 'extra'), 'junction'); }
  });
  try { assert.equal(snapshotSkill(src, dest), true); } finally { undo(); }
  assert.ok(swapped, '바꿔치기가 일어났다');
  assert.ok(fs.lstatSync(userLink).isSymbolicLink(), '바깥 링크는 그대로');
  assert.equal(fs.existsSync(path.join(dest, 'extra')), false, '정션 자체는 지운다');
});

test('9. 스킬 복사본: 원본에도 있는 하위 폴더가 지우기 도중 바깥 정션으로 바뀌어도 바깥 파일을 지우지 않는다', async (t) => {
  await t.test('들어가기 전 확인(실제 위치) 바로 뒤에 바뀜', () => {
    const { src, dest, outside } = snapSetup('snap-sweep-within');
    const ref = path.join(dest, 'ref');
    fs.writeFileSync(path.join(ref, 'extra.md'), '에이전트가 만든 파일');
    const victim = path.join(outside, 'extra.md');
    fs.writeFileSync(victim, 'ORIG');
    let swapped = false;
    // ref 의 실제 위치 확인: 첫째는 링크 정리, 둘째는 지우기(ref/doc.md 는 같아서 다시 쓰지 않는다)
    const undo = wrapFs('realpathSync', (p, n) => { if (!swapped && p === path.resolve(ref) && n === 2) { swapped = true; swapToJunction(ref, outside); } });
    let r;
    try { r = snapshotSkill(src, dest); } finally { undo(); }
    assert.ok(swapped, '바꿔치기가 일어났다');
    assert.equal(r, false, '맞추는 사이 바뀌면 복사를 그만둔다(본문으로)');
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', '바깥 파일은 그대로');
    // 다음 실행은 정션을 지우고 다시 맞춘다
    assert.equal(snapshotSkill(src, dest), true);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG');
    assert.equal(fs.readFileSync(path.join(ref, 'doc.md'), 'utf8'), '참고');
    assert.equal(fs.existsSync(path.join(ref, 'extra.md')), false);
  });
  await t.test('지울 항목을 본(lstat) 바로 뒤에 바뀜', () => {
    const { src, dest, outside } = snapSetup('snap-sweep-lstat');
    const ref = path.join(dest, 'ref');
    const extra = path.join(ref, 'extra.md');
    fs.writeFileSync(extra, '에이전트가 만든 파일');
    const victim = path.join(outside, 'extra.md');
    fs.writeFileSync(victim, 'ORIG');
    let swapped = false;
    // extra.md 를 보는 것은 쓰기 단계에선 없고 지우기 단계가 처음(복사할 파일이 아니라서)
    const undo = wrapFs('lstatSync', (p) => { if (!swapped && p === path.resolve(extra)) { swapped = true; swapToJunction(ref, outside); } });
    let r;
    try { r = snapshotSkill(src, dest); } finally { undo(); }
    assert.ok(swapped, '바꿔치기가 일어났다');
    assert.equal(r, false);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', '바깥 파일은 그대로');
  });
  await t.test('쓰기 단계: 고쳐진 파일을 본(lstat) 바로 뒤에 바뀜(옛 파일을 제자리에서 지우지 않는다)', () => {
    const { src, dest, outside } = snapSetup('snap-write-lstat');
    const ref = path.join(dest, 'ref');
    const to = path.join(ref, 'doc.md');
    fs.chmodSync(to, 0o644);
    fs.writeFileSync(to, '에이전트가 고친 글'); // 원본과 달라 다시 써야 하는 파일
    const victim = path.join(outside, 'doc.md');
    fs.writeFileSync(victim, 'ORIG');
    let swapped = false;
    const undo = wrapFs('lstatSync', (p) => { if (!swapped && p === path.resolve(to)) { swapped = true; swapToJunction(ref, outside); } });
    let r;
    try { r = snapshotSkill(src, dest); } finally { undo(); }
    assert.ok(swapped, '바꿔치기가 일어났다');
    assert.equal(r, false);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', '바깥 파일은 지워지지도 바뀌지도 않는다');
  });
  await t.test('쓰기 단계: 임시 파일을 다 쓴 뒤(rename 앞) 바뀜(바깥의 같은 이름 자리에서 rename 도, 권한 바꾸기·지우기도 하지 않는다)', () => {
    const { src, dest, outside } = snapSetup('snap-write-rename');
    fs.writeFileSync(path.join(src, 'ref', 'doc.md'), '참고 v2');
    const ref = path.join(dest, 'ref');
    const victim = path.join(outside, 'doc.md');
    fs.writeFileSync(victim, 'ORIG');
    // 바깥의 임시 이름 자리에는 읽기 전용 피해 파일의 하드링크를 둔다(지우거나 권한을 바꾸면 피해 파일에 닿는다)
    const ro = path.join(path.dirname(outside), 'readonly.txt');
    fs.writeFileSync(ro, 'RO');
    fs.chmodSync(ro, 0o444);
    const roMode = fs.statSync(ro).mode & 0o777;
    let tmpName = null;
    // 임시 파일을 닫은 바로 뒤(임시 파일이 ref 에 생긴 첫 순간)에 바꿔치기
    const undo = wrapFs('closeSync', () => {
      const n = !tmpName && fs.existsSync(ref) && fs.readdirSync(ref).find((x) => x.endsWith('.tmp'));
      if (n) { tmpName = n; swapToJunction(ref, outside); fs.linkSync(ro, path.join(outside, n)); }
    });
    let r;
    try { r = snapshotSkill(src, dest); } finally { undo(); }
    assert.ok(tmpName, '바꿔치기가 일어났다');
    assert.equal(r, false);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', '바깥 파일은 그대로');
    assert.deepEqual(fs.readdirSync(outside).sort(), ['doc.md', tmpName].sort(), '바깥의 임시 이름 자리는 지우지 않고 남긴다');
    assert.equal(fs.statSync(ro).mode & 0o777, roMode, '바깥 하드링크의 권한은 그대로');
    assert.equal(fs.statSync(ro).nlink, 2);
    fs.chmodSync(ro, 0o644);
  });
});

test('10. 스킬 복사본: 같은지 보려고 읽을 파일이 FIFO 로 바뀌어도 멈추지 않고 보통 파일로 다시 쓴다', { skip: posix ? false : 'FIFO 는 리눅스·맥에서만' }, () => {
  const { src, dest } = snapSetup('snap-fifo');
  const to = path.join(dest, 'SKILL.md');
  let swapped = false;
  // 종류(lstat: 보통 파일)를 본 바로 뒤에 FIFO 로
  const undo = wrapFs('lstatSync', (p) => {
    if (!swapped && p === path.resolve(to)) { swapped = true; fs.rmSync(to, { force: true }); assert.equal(spawnSync('mkfifo', [to]).status, 0, 'mkfifo'); }
  });
  try { assert.equal(snapshotSkill(src, dest), true); } finally { undo(); }
  assert.ok(swapped);
  assert.ok(fs.lstatSync(to).isFile());
  assert.equal(fs.readFileSync(to, 'utf8'), '본문');
});

test('11. 임시 파일을 쓴 뒤 폴더가 바깥 정션으로 바뀌면 바꿔치지 않는다(null). 바깥 파일은 그대로, 바깥의 임시 이름 자리도 건드리지 않는다', () => {
  for (const [label, write] of writers) {
    const { root, outside } = fresh(`late-${label}`);
    const w = write(root, '첫 글');
    const victim = path.join(outside, path.basename(w.file));
    fs.writeFileSync(victim, 'ORIG');
    let swapped = false;
    // 임시 파일을 다 쓴 바로 뒤(rename 앞)에 그 임시 파일을 바깥 폴더에 베끼고 파일 폴더를 바깥 정션으로(그러면 rename 이 바깥에서 일어난다).
    // 코드는 임시 파일을 폴더의 실제 위치에 쓴다(맥의 임시 폴더 /var 는 /private/var 의 링크라 두 경로를 다 본다)
    const dirs = new Set([path.resolve(w.dir), fs.realpathSync(w.dir)]);
    const undo = wrapFs('writeFileSync', (p) => {
      if (!swapped && dirs.has(path.dirname(p)) && p.endsWith('.tmp')) {
        swapped = true;
        fs.copyFileSync(p, path.join(outside, path.basename(p)));
        fs.rmSync(w.dir, { recursive: true, force: true });
        fs.symlinkSync(outside, w.dir, 'junction');
      }
    });
    let again;
    try { again = write(root, '둘째 글'); } finally { undo(); }
    assert.ok(swapped, `${label}: 바꿔치기가 일어났다`);
    assert.equal(again, null, `${label}: 쓰지 않는다`);
    // 폴더가 바뀌었으면 임시 파일 경로가 바깥을 가리키니 지우지 않는다(바깥에 베낀 것이 그대로 남는다)
    assert.deepEqual(fs.readdirSync(outside).filter((n) => !n.endsWith('.tmp')), [path.basename(w.file)], `${label}: 바깥엔 원래 파일`);
    assert.equal(fs.readdirSync(outside).filter((n) => n.endsWith('.tmp')).length, 1, `${label}: 바깥의 임시 이름 자리는 지우지 않는다`);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', `${label}: 바깥 파일은 그대로`);
  }
});

test('12. rename 이 잠깐 막히면(EBUSY) 윈도에서만 다시 하고, 끝내 막히면 임시 파일을 남기지 않는다', () => {
  const win = process.platform === 'win32';
  for (const [label, write] of writers) {
    const { root } = fresh(`busy-${label}`);
    const w = write(root, '첫 글');
    const orig = fs.renameSync;
    let fails = 2;
    let calls = 0;
    fs.renameSync = function (...a) { calls++; if (fails-- > 0) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return orig.apply(this, a); };
    let r;
    try { r = write(root, '둘째 글'); } finally { fs.renameSync = orig; }
    if (win) {
      assert.ok(r, `${label}: 두 번 막혀도 쓴다`);
      assert.equal(calls, 3, `${label}: 세 번째에 됐다`);
      assert.ok(fs.readFileSync(w.file, 'utf8').includes('둘째 글'));
    } else {
      assert.equal(r, null, `${label}: 리눅스·맥은 다시 하지 않는다(서버를 멈추지 않게)`);
      assert.equal(calls, 1);
    }
    fs.renameSync = function () { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
    let r2;
    try { r2 = write(root, '셋째 글'); } finally { fs.renameSync = orig; }
    assert.equal(r2, null, `${label}: 끝내 막히면 못 쓴다`);
    assert.deepEqual(fs.readdirSync(w.dir).filter((n) => n.endsWith('.tmp')), [], `${label}: 임시 파일이 남지 않는다`);
    assert.ok(!fs.readFileSync(w.file, 'utf8').includes('셋째 글'), `${label}: 원래 파일은 그대로`);
  }
});

test('13. 스킬 복사본: 휴지 폴더를 못 비워도 복사는 성공하고, 남은 것은 다음 실행이 처음에 치운다', () => {
  const { src, dest } = snapSetup('snap-trash');
  const trash = path.join(path.dirname(dest), '.trash');
  fs.writeFileSync(path.join(dest, 'junk.txt'), '에이전트가 만든 파일');
  // 잠긴 폴더(리눅스·맥에선 0o555, 윈도에선 효과 없음): 휴지 폴더에서 지우기 전에 주인 쓰기 권한을 준다
  fs.mkdirSync(path.join(dest, 'locked'));
  fs.writeFileSync(path.join(dest, 'locked', 'x.md'), 'x');
  fs.chmodSync(path.join(dest, 'locked'), 0o555);
  const orig = fs.rmSync;
  // 휴지 폴더 안 파일 지우기가 이번 실행 동안 계속 실패한다
  fs.rmSync = function (p, ...rest) { if (String(p).includes('.trash') && fs.existsSync(p) && !fs.lstatSync(p).isDirectory()) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return orig.call(this, p, ...rest); };
  let r;
  try { r = snapshotSkill(src, dest); } finally { fs.rmSync = orig; }
  assert.equal(r, true, '휴지 폴더를 못 비워도 복사본은 맞다');
  assert.ok(fs.readdirSync(trash).length >= 1, '못 지운 것이 남는다');
  assert.equal(snapshotSkill(src, dest), true);
  assert.deepEqual(fs.readdirSync(trash), [], '다음 실행이 남은 것을 치운다');
  assert.deepEqual(fs.readdirSync(dest).sort(), ['SKILL.md', 'ref']);
});

test('14. 스킬 복사본: 원본 폴더 이름의 대소문자만 바꾸면(윈도·맥) 이번엔 복사본을 쓰지 않고 다음 실행이 원본 이름으로 다시 만든다', { skip: ['win32', 'darwin'].includes(process.platform) ? false : '대소문자를 가리는 파일 시스템' }, () => {
  const { src, dest } = snapSetup('snap-case');
  fs.renameSync(path.join(dest, 'ref'), path.join(dest, 'REF'));
  assert.equal(snapshotSkill(src, dest), false, '원본 파일이 없어지는 실행은 복사본을 쓰지 않는다');
  assert.equal(snapshotSkill(src, dest), true);
  assert.deepEqual(fs.readdirSync(dest).sort(), ['SKILL.md', 'ref']);
  assert.equal(fs.readFileSync(path.join(dest, 'ref', 'doc.md'), 'utf8'), '참고');
});

test('15. rename 이 막혀 다시 하기 전에 폴더가 바깥 정션으로 바뀌면 다시 하지 않는다(null). 바깥 파일은 그대로', { skip: process.platform === 'win32' ? false : '다시 하기는 윈도에서만' }, () => {
  for (const [label, write] of writers) {
    const { root, outside } = fresh(`busy-swap-${label}`);
    const w = write(root, '첫 글');
    const victim = path.join(outside, path.basename(w.file));
    fs.writeFileSync(victim, 'ORIG');
    const orig = fs.renameSync;
    let n = 0;
    // 첫 rename 이 막힌 사이 임시 파일을 바깥에 베끼고 파일 폴더를 바깥 정션으로
    fs.renameSync = function (a, b) {
      if (n++ === 0) {
        fs.copyFileSync(a, path.join(outside, path.basename(a)));
        fs.rmSync(w.dir, { recursive: true, force: true });
        fs.symlinkSync(outside, w.dir, 'junction');
        throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      }
      return orig.call(this, a, b);
    };
    let r;
    try { r = write(root, '둘째 글'); } finally { fs.renameSync = orig; }
    assert.equal(r, null, `${label}: 쓰지 않는다`);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', `${label}: 바깥 파일은 그대로`);
    // 폴더가 바뀌었으면 임시 파일 경로가 바깥을 가리키니 지우지 않는다(바깥에 베낀 것이 그대로 남는다)
    assert.deepEqual(fs.readdirSync(outside).filter((n) => !n.endsWith('.tmp')), [path.basename(w.file)], `${label}: 바깥엔 원래 파일`);
    assert.equal(fs.readdirSync(outside).filter((n) => n.endsWith('.tmp')).length, 1, `${label}: 바깥의 임시 이름 자리는 지우지 않는다`);
  }
});

test('16. 스킬 복사본: 바깥 읽기 전용 파일의 하드링크를 휴지 폴더에서 못 지워도 바깥 파일의 권한은 그대로', () => {
  const { src, dest, outside } = snapSetup('snap-hardlink-busy');
  const victim = path.join(outside, 'victim.txt');
  fs.writeFileSync(victim, 'VICTIM');
  fs.chmodSync(victim, 0o444);
  const before = fs.statSync(victim).mode & 0o777;
  fs.linkSync(victim, path.join(dest, 'extra.txt')); // 에이전트가 만든 하드링크(원본에 없음)
  const orig = fs.rmSync;
  let n = 0;
  // 휴지 폴더의 첫 지우기가 막힌다(다른 프로그램이 열어 둠)
  fs.rmSync = function (p, ...rest) { if (String(p).includes('.trash') && n++ === 0) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return orig.call(this, p, ...rest); };
  let r;
  try { r = snapshotSkill(src, dest); } finally { fs.rmSync = orig; }
  assert.equal(r, true);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'VICTIM');
  assert.equal(fs.statSync(victim).mode & 0o777, before, '바깥 파일의 권한(윈도는 읽기 전용 속성)은 그대로');
  assert.equal(snapshotSkill(src, dest), true, '다음 실행도 복사본은 맞다');
  // 윈도의 Node.js 22 미만은 읽기 전용 하드링크를 지우면 바깥 파일의 읽기 전용 속성까지 풀려서, 지우지 않고 휴지 폴더에 둔다
  const oldWinRm = process.platform === 'win32' && Number(process.versions.node.split('.')[0]) < 22;
  assert.equal(fs.statSync(victim).nlink, oldWinRm ? 2 : 1, oldWinRm ? '휴지 폴더에 남겨 둔다' : '다음 실행이 남은 링크를 치운다');
  assert.equal(fs.statSync(victim).mode & 0o777, before);
  fs.chmodSync(victim, 0o644);
});

test('17. 스킬 복사본: 휴지 폴더를 비우다 그 안 폴더가 바깥 정션으로 바뀌어도 들어가지 않는다(바깥 파일은 그대로)', () => {
  const { src, dest, outside } = snapSetup('snap-empty-swap');
  const victim = path.join(outside, 'victim.txt');
  fs.writeFileSync(victim, 'VICTIM');
  fs.mkdirSync(path.join(dest, 'junk', 'y'), { recursive: true });
  fs.writeFileSync(path.join(dest, 'junk', 'y', 'f'), 'x');
  let swapped = false;
  const lst = fs.lstatSync; // 훅 안에서는 감싸기 전 함수로 본다(다시 훅으로 들어가지 않게)
  // 휴지 폴더 안의 y 를 폴더로 본(lstat) 바로 뒤에 바깥 정션으로
  const undo = wrapFs('lstatSync', (p) => {
    if (!swapped && p.includes('.trash') && path.basename(p) === 'y' && lst(p).isDirectory()) {
      swapped = true;
      fs.rmSync(p, { recursive: true, force: true });
      fs.symlinkSync(outside, p, 'junction');
    }
  });
  let r;
  try { r = snapshotSkill(src, dest); } finally { undo(); }
  assert.ok(swapped, '바꿔치기가 일어났다');
  assert.equal(r, true);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'VICTIM', '바깥 파일은 그대로');
});

test('18. 대화 파일(conversation*.md): 링크·하드링크·폴더 정션·쓰는 사이 폴더 바꿔치기에도 바깥 파일에 쓰지 않는다', async (t) => {
  // 대화 파일은 쓸 때마다 울타리 표식이 바뀐다: 같은 대화면 다시 쓰지 않고(stamp), 다르면 새로 쓴다
  const talk = (v) => [{ who: '사용자', text: v }];
  const conv = (root, v) => writeConversation(root, 's1', talk(v));
  await t.test('파일을 바깥 파일 링크로', (tt) => {
    const { root, outside } = fresh('conv-sym');
    const w = conv(root, '첫 글');
    const victim = path.join(outside, 'victim.txt');
    fs.writeFileSync(victim, 'ORIG');
    fs.rmSync(w.files[0]);
    if (!trySymlink(victim, w.files[0], 'file')) { tt.skip('파일 심볼릭 링크를 못 만드는 환경(윈도 개발자 모드·관리자 아님)'); return; }
    assert.ok(conv(root, '첫 글'), '같은 대화여도 링크면 다시 쓴다');
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG');
    assert.ok(!fs.lstatSync(w.files[0]).isSymbolicLink());
  });
  await t.test('파일을 바깥 파일의 하드링크로(같은 대화·다른 대화)', () => {
    const { root, outside } = fresh('conv-hard');
    const w = conv(root, '첫 글');
    const victim = path.join(outside, 'victim.txt');
    for (const v of ['첫 글', '둘째 글']) {
      fs.writeFileSync(victim, 'ORIG');
      fs.rmSync(w.files[0]);
      fs.linkSync(victim, w.files[0]);
      assert.ok(conv(root, v), v);
      assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', `${v}: 바깥 파일은 그대로`);
      assert.equal(fs.statSync(w.files[0]).nlink, 1, `${v}: 링크가 끊긴다`);
      assert.ok(fs.readFileSync(w.files[0], 'utf8').includes(v));
      fs.rmSync(victim);
    }
  });
  await t.test('파일 폴더를 바깥 정션으로(같은 대화·다른 대화) → 쓰지 않는다(null)', () => {
    const { root, outside } = fresh('conv-dir');
    for (const v of ['첫 글', '둘째 글']) {
      const w = conv(root, '첫 글');
      fs.rmSync(w.dir, { recursive: true, force: true });
      fs.symlinkSync(outside, w.dir, 'junction');
      assert.equal(conv(root, v), null, `${v}: 폴더가 링크면 파일을 주지 않는다`);
      assert.deepEqual(fs.readdirSync(outside), [], `${v}: 바깥 폴더는 비어 있다`);
      fs.rmSync(w.dir, { force: true, recursive: false });
    }
  });
  await t.test('같은 대화인데 파일 폴더가 바깥 정션이고 거기 conversation.md 사본이 있음 → 건너뛰지 않고 null(바깥 폴더를 열지 않는다)', () => {
    const { root, outside } = fresh('conv-dir-copy');
    const w = conv(root, '첫 글');
    const copy = fs.readFileSync(w.files[0]);
    fs.rmSync(w.dir, { recursive: true, force: true });
    fs.writeFileSync(path.join(outside, 'conversation.md'), copy); // 보통 파일·링크 하나·지난번과 같은 대화
    fs.symlinkSync(outside, w.dir, 'junction');
    assert.equal(conv(root, '첫 글'), null, '같은 대화여도 폴더가 정션이면 파일을 주지 않는다');
    assert.deepEqual(fs.readdirSync(outside), ['conversation.md']);
    assert.ok(fs.readFileSync(path.join(outside, 'conversation.md')).equals(copy), '바깥 사본은 그대로');
  });
  await t.test('임시 파일을 쓴 뒤 폴더가 바깥 정션으로 바뀜 → 쓰지 않는다(null)', () => {
    const { root, outside } = fresh('conv-late');
    const w = conv(root, '첫 글');
    const victim = path.join(outside, path.basename(w.files[0]));
    fs.writeFileSync(victim, 'ORIG');
    const dirs = new Set([path.resolve(w.dir), fs.realpathSync(w.dir)]);
    let swapped = false;
    // 새로 쓰는 그 순간(임시 파일이든 그 자리든) 폴더를 바깥 정션으로
    const undo = wrapFs('writeFileSync', (p) => {
      if (!swapped && dirs.has(path.dirname(p))) { swapped = true; fs.rmSync(w.dir, { recursive: true, force: true }); fs.symlinkSync(outside, w.dir, 'junction'); }
    });
    let r;
    try { r = conv(root, '둘째 글'); } finally { undo(); }
    assert.ok(swapped, '바꿔치기가 일어났다');
    assert.equal(r, null);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', '바깥 파일은 그대로');
  });
  // 회귀 시험: 고치기 전 코드에서도 통과한다(Node 의 rmSync 가 링크·정션을 따라가지 않아서). 지우기를 바꿔도 그대로인지 본다
  await t.test('지난번에 나눠 썼던 파일 자리가 링크·정션이면 링크 자체만 지운다(회귀 시험)', () => {
    const { root, outside } = fresh('conv-old');
    const w = conv(root, '첫 글');
    const victim = path.join(outside, 'victim.txt');
    fs.writeFileSync(victim, 'ORIG');
    fs.mkdirSync(path.join(outside, 'sub'));
    fs.writeFileSync(path.join(outside, 'sub', 'keep.txt'), 'KEEP');
    fs.linkSync(victim, path.join(w.dir, 'conversation-2.md'));
    fs.symlinkSync(path.join(outside, 'sub'), path.join(w.dir, 'conversation-3.md'), 'junction');
    assert.ok(conv(root, '둘째 글'));
    assert.deepEqual(fs.readdirSync(w.dir).filter((n) => n.startsWith('conversation')), ['conversation.md'], '지난 파일 자리는 치운다');
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG');
    assert.equal(fs.readFileSync(path.join(outside, 'sub', 'keep.txt'), 'utf8'), 'KEEP', '정션을 따라가 지우지 않는다');
  });
});

test('19. 대화 파일의 표지(cloud.stamp): 바깥 파일의 하드링크·링크·FIFO 로 바꿔도 따라가지 않는다', async (t) => {
  const conv = (root, v) => writeConversation(root, 's1', [{ who: '사용자', text: v }]);
  const stampOf = (root) => path.join(root, 's1', 'cloud.stamp');
  await t.test('하드링크', () => {
    const { root, outside } = fresh('stamp-hard');
    assert.ok(conv(root, '첫 글'));
    const victim = path.join(outside, 'victim.txt');
    fs.writeFileSync(victim, 'ORIG');
    fs.rmSync(stampOf(root));
    fs.linkSync(victim, stampOf(root));
    assert.ok(conv(root, '둘째 글'));
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', '바깥 파일은 그대로');
    assert.equal(fs.statSync(stampOf(root)).nlink, 1, '링크가 끊긴다');
    assert.match(fs.readFileSync(stampOf(root), 'utf8'), /^v3:/);
  });
  await t.test('파일 링크', (tt) => {
    const { root, outside } = fresh('stamp-sym');
    assert.ok(conv(root, '첫 글'));
    const victim = path.join(outside, 'victim.txt');
    fs.writeFileSync(victim, 'ORIG');
    fs.rmSync(stampOf(root));
    if (!trySymlink(victim, stampOf(root), 'file')) { tt.skip('파일 심볼릭 링크를 못 만드는 환경(윈도 개발자 모드·관리자 아님)'); return; }
    assert.ok(conv(root, '둘째 글'));
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIG', '바깥 파일은 그대로');
    assert.ok(!fs.lstatSync(stampOf(root)).isSymbolicLink(), '링크 자체가 새 파일로 바뀐다');
  });
  await t.test('FIFO', { skip: posix ? false : 'FIFO 는 리눅스·맥에서만' }, () => {
    const { root } = fresh('stamp-fifo');
    assert.ok(conv(root, '첫 글'));
    fs.rmSync(stampOf(root));
    assert.equal(spawnSync('mkfifo', [stampOf(root)]).status, 0, 'mkfifo');
    assert.ok(conv(root, '첫 글'), '멈추지 않고 다시 쓴다');
    assert.ok(fs.lstatSync(stampOf(root)).isFile());
  });
});

test('20. 다른 세션 폴더로 건 정션도 따라가지 않는다(쓰기 기준은 그 세션 폴더)', () => {
  const { root } = fresh('cross-session');
  const talk = (v) => [{ who: '사용자', text: v }];
  // s2 의 파일들
  const st2 = writeStage(root, 's2', 'run-a1', 0, '조사', outs('남의 글'));
  const no2 = writeNote(root, 's2', 'm1', qs('남의 답'), { work: true });
  const cv2 = writeConversation(root, 's2', talk('남의 대화'));
  const before = [st2.file, no2.file, cv2.files[0]].map((f) => fs.readFileSync(f, 'utf8'));
  // s1 의 stages·research·cloud 폴더를 s2 쪽 정션으로
  fs.mkdirSync(path.join(root, 's1'), { recursive: true });
  for (const n of ['stages', 'research', 'cloud']) fs.symlinkSync(path.join(root, 's2', n), path.join(root, 's1', n), 'junction');
  assert.equal(writeStage(root, 's1', 'run-a1', 0, '조사', outs('내 글')), null, 'writeStage');
  assert.equal(writeNote(root, 's1', 'm1', qs('내 답'), { work: true }), null, 'writeNote');
  assert.equal(writeConversation(root, 's1', talk('내 대화')), null, 'writeConversation');
  assert.deepEqual([st2.file, no2.file, cv2.files[0]].map((f) => fs.readFileSync(f, 'utf8')), before, '다른 세션의 파일은 그대로');
});

test('21. 세션 폴더 자체를 바깥 정션으로 바꾸고 표지·대화 사본을 두어도 "같으면 안 씀" 길로 바깥 폴더를 주지 않는다', () => {
  const { root, outside } = fresh('session-junction');
  const talk = (v) => [{ who: '사용자', text: v }];
  const w = writeConversation(root, 's1', talk('첫 글'));
  const s1 = path.dirname(w.dir);
  // s1 내용(표지·cloud/conversation.md)을 바깥으로 그대로 옮기고 s1 을 바깥 정션으로
  fs.cpSync(s1, outside, { recursive: true });
  fs.rmSync(s1, { recursive: true, force: true });
  fs.symlinkSync(outside, s1, 'junction');
  const before = fs.readdirSync(outside).sort();
  assert.equal(writeConversation(root, 's1', talk('첫 글')), null, '같은 대화여도 세션 폴더가 정션이면 파일을 주지 않는다');
  assert.equal(writeConversation(root, 's1', talk('둘째 글')), null, '다른 대화도 쓰지 않는다');
  assert.deepEqual(fs.readdirSync(outside).sort(), before, '바깥 폴더에 새로 생긴 것이 없다');
});
