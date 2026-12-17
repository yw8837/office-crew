// handoff 폴더의 파일을 다시 쓸 때 링크를 따라가지 않는다(검사 뒤 고침). 이 폴더들(stages/·research/…/cards/·_skills/)은 CLI 에 열리고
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
    if (!trySymlink(victim, w.file, 'file')) { t.diagnostic(`${label}: 파일 링크를 못 만드는 환경이라 건너뜀`); continue; }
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
