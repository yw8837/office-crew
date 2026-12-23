// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 작업 폴더 파일 보기(결정 0051): 세션의 작업 폴더 안만 읽기 전용으로. 경로 탈출(.., 절대 경로, 링크·정션)·다른 세션 폴더 거부,
// 큰 글 자르기, 비밀 파일 내용 숨김, 바이너리·그림 처리, 기존 보호(토큰·Origin), 쓰기 없음. 가짜 CLI 앱, 실제 AI 사용량 0
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestApp } from './helpers.js';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { TEXT_MAX, MD_MAX, isSecretFile, within } from '../server/files.js';

let t;
let A; // 세션 A 와 그 작업 폴더
let B; // 세션 B 와 그 작업 폴더
const SECRET = 'SECRET-VALUE-do-not-show-123';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
const q = (p) => encodeURIComponent(p);
const list = (sid, p = '') => t.api('GET', `/api/sessions/${sid}/files?path=${q(p)}`);
const look = (sid, p) => t.api('GET', `/api/sessions/${sid}/files/preview?path=${q(p)}`);
const raw = (sid, p) => fetch(`${t.base}/api/sessions/${sid}/files/raw?path=${q(p)}&token=${t.app.token}`);

before(async () => {
  t = await startTestApp();
  const mk = async (name) => {
    const dir = path.join(t.root, name);
    fs.mkdirSync(dir, { recursive: true });
    const r = await t.api('POST', '/api/sessions', { title: name, cwd: dir });
    assert.equal(r.status, 200, r.text);
    return { sid: r.json.id, dir };
  };
  A = await mk('work-a');
  B = await mk('work-b');
  const w = (rel, data) => { const f = path.join(A.dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  w('README.md', '# 제목\n\n**굵게** 본문\n');
  w('src/a.js', 'export const a = 1;\n');
  w('.env', `API_KEY=${SECRET}\n`);
  w('.env.example', 'API_KEY=\n');
  w('keys/server.pem', `-----BEGIN ${SECRET}-----\n`);
  w('bin.dat', Buffer.from([1, 2, 0, 3, 4, 0, 5]));
  w('pic.png', PNG);
  w('draw.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><script>alert(1)</script><rect width="4" height="4"/></svg>');
  w('.git/HEAD', 'ref: refs/heads/main\n');
  w('node_modules/x/index.js', 'module.exports = 1;\n');
  // 큰 글: 한글(3바이트)로 채워서 TEXT_MAX 자리에서 글자가 잘리게
  w('big.txt', '가'.repeat(Math.ceil(TEXT_MAX / 3) + 5000));
  fs.writeFileSync(path.join(B.dir, 'b-only.txt'), 'B 세션의 파일');
  fs.writeFileSync(path.join(t.root, 'outside.txt'), `outside ${SECRET}`);
  // 링크·정션: 작업 폴더 안에서 밖(다른 세션 폴더, 상위 폴더)을 가리킨다. 윈도우의 정션은 관리자 권한 없이 만들 수 있다
  fs.symlinkSync(B.dir, path.join(A.dir, 'to-b'), 'junction');
  fs.symlinkSync(t.root, path.join(A.dir, 'to-root'), 'junction');
  fs.symlinkSync(path.join(A.dir, 'src'), path.join(A.dir, 'src-link'), 'junction'); // 안을 가리키는 링크는 열린다
});
after(async () => { await t?.close(); });

test('1. 폴더 안 읽기: 목록(폴더 먼저, .git·node_modules 접힘, 비밀 표시, 링크 표시)과 마크다운·코드 미리보기', async () => {
  const r = await list(A.sid);
  assert.equal(r.status, 200, r.text);
  const by = Object.fromEntries(r.json.items.map((x) => [x.name, x]));
  assert.deepEqual(r.json.items.slice(0, 2).map((x) => x.dir), [true, true], '폴더 먼저');
  assert.equal(by['.git'].folded, true);
  assert.equal(by.node_modules.folded, true);
  assert.equal(by.src.folded, undefined);
  assert.equal(by['.env'].secret, true, '비밀 파일도 목록에는 보인다');
  assert.equal(by['.env.example'].secret, true, '예시 파일도 .env 이름이면 비밀로(안티그래비티 목록과 같은 규칙)');
  assert.equal(by['README.md'].size, fs.statSync(path.join(A.dir, 'README.md')).size);
  assert.deepEqual([by['to-b'].link, by['to-b'].outside], [true, true], '밖을 가리키는 링크');
  assert.deepEqual([by['src-link'].link, by['src-link'].outside, by['src-link'].dir], [true, undefined, true], '안을 가리키는 링크');
  const md = await look(A.sid, 'README.md');
  assert.deepEqual([md.status, md.json.kind, md.json.text], [200, 'markdown', '# 제목\n\n**굵게** 본문\n']);
  const js = await look(A.sid, 'src/a.js');
  assert.deepEqual([js.json.kind, js.json.text, js.json.path], ['text', 'export const a = 1;\n', 'src/a.js']);
  const sub = await list(A.sid, 'src');
  assert.deepEqual(sub.json.items.map((x) => x.name), ['a.js']);
  assert.equal(sub.json.recent, undefined, '최근 바꾼 파일은 맨 위 목록에만');
  assert.deepEqual((await list(A.sid, 'src-link')).json.items.map((x) => x.name), ['a.js'], '안을 가리키는 링크는 열 수 있다');
  assert.equal((await list(A.sid, 'node_modules/x')).json.items[0].name, 'index.js', '접힌 폴더도 열면 보인다');
  assert.equal((await look(A.sid, 'src\\a.js')).json.text, 'export const a = 1;\n', '역슬래시 구분도 같은 파일');
});

test('2. 경로 탈출 거부: .. 조각, 절대 경로(드라이브·루트·UNC), NUL', async () => {
  for (const p of ['..', '../outside.txt', 'src/../../outside.txt', '..\\outside.txt', path.join(t.root, 'outside.txt'), '/etc/passwd', 'C:\\Windows\\win.ini', '\\\\server\\share\\x', 'src/a.js\u0000.png']) {
    for (const r of [await look(A.sid, p), await list(A.sid, p)]) {
      assert.equal(r.status, 400, `${p}: ${r.status} ${r.text}`);
      assert.ok(!r.text.includes(SECRET), p);
    }
  }
  assert.equal((await raw(A.sid, path.join(A.dir, 'pic.png'))).status, 400, '그림 원본도 절대 경로는 안 된다');
});

test('3. 링크·정션 탈출 거부: 작업 폴더 안의 링크가 밖을 가리키면 목록·미리보기·그림 모두 403', async () => {
  for (const p of ['to-root', 'to-root/outside.txt', 'to-b', 'to-b/b-only.txt']) {
    const r = p.endsWith('.txt') ? await look(A.sid, p) : await list(A.sid, p);
    assert.equal(r.status, 403, `${p}: ${r.status} ${r.text}`);
    assert.ok(!r.text.includes(SECRET) && !r.text.includes('B 세션의 파일'), p);
  }
  fs.copyFileSync(path.join(A.dir, 'pic.png'), path.join(t.root, 'out.png'));
  assert.equal((await raw(A.sid, 'to-root/out.png')).status, 403);
});

test('4. 다른 세션 폴더 거부: A 세션으로는 B 의 파일을 못 읽고, B 세션으로는 읽힌다', async () => {
  const rel = path.relative(A.dir, path.join(B.dir, 'b-only.txt'));
  assert.ok(rel.startsWith('..'), rel);
  assert.equal((await look(A.sid, rel)).status, 400);
  assert.equal((await look(A.sid, path.join(B.dir, 'b-only.txt'))).status, 400);
  assert.equal((await look(A.sid, 'to-b/b-only.txt')).status, 403);
  assert.equal((await look(A.sid, 'b-only.txt')).status, 404, 'A 폴더에는 없다');
  const own = await look(B.sid, 'b-only.txt');
  assert.deepEqual([own.status, own.json.text], [200, 'B 세션의 파일']);
  assert.equal((await look('nope', 'a.txt')).status, 404, '없는 세션');
});

test('5. 큰 파일은 앞 TEXT_MAX 바이트만(잘린 글자 없이), 비밀 파일은 내용 없이, 바이너리는 미리보기 없음', async () => {
  const big = await look(A.sid, 'big.txt');
  assert.equal(big.json.truncated, true);
  assert.equal(big.json.size, fs.statSync(path.join(A.dir, 'big.txt')).size);
  const bytes = Buffer.byteLength(big.json.text, 'utf8');
  assert.ok(bytes <= TEXT_MAX && bytes > TEXT_MAX - 3, `${bytes}`);
  assert.ok(/^가+$/.test(big.json.text), '잘린 자리의 깨진 글자 없이 앞부분만');
  assert.equal((await look(A.sid, 'src/a.js')).json.truncated, undefined);
  for (const p of ['.env', 'keys/server.pem']) {
    const r = await look(A.sid, p);
    assert.deepEqual([r.status, r.json.kind, r.json.text], [200, 'secret', undefined], p);
    assert.ok(!r.text.includes(SECRET), `${p} 내용이 응답에 없다`);
  }
  const ex = await look(A.sid, '.env.example');
  assert.equal(ex.json.kind, 'secret');
  const bin = await look(A.sid, 'bin.dat');
  assert.deepEqual([bin.json.kind, bin.json.text], ['binary', undefined]);
  assert.equal((await raw(A.sid, '.env')).status, 400, '그림이 아닌 파일은 원본으로 안 준다');
  assert.equal((await raw(A.sid, 'bin.dat')).status, 400);
  assert.ok(isSecretFile('.env.local') && isSecretFile('id_rsa') && isSecretFile('.npmrc') && !isSecretFile('env.js') && !isSecretFile('id_rsa.pub'));
});

test('6. 그림: 미리보기는 kind image, 원본은 확장자의 MIME 과 nosniff·sandbox(svg 도 img 로만 쓰게)', async () => {
  assert.equal((await look(A.sid, 'pic.png')).json.kind, 'image');
  const png = await raw(A.sid, 'pic.png');
  assert.equal(png.status, 200);
  assert.equal(png.headers.get('content-type'), 'image/png');
  assert.equal(png.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(Buffer.from(await png.arrayBuffer()).equals(PNG));
  const svg = await raw(A.sid, 'draw.svg');
  assert.equal(svg.headers.get('content-type'), 'image/svg+xml');
  assert.match(svg.headers.get('content-security-policy') || '', /default-src 'none'.*sandbox/);
  await svg.arrayBuffer();
});

test('7. 최근 에이전트가 바꾼 파일: 가장 최근 완주 보고의 바뀐 파일, 지금 열 수 있는지 같이', async () => {
  assert.equal((await list(A.sid)).json.recent, null, '보고가 없으면 없음');
  const s = t.app.store.getSession(A.sid);
  s.messages.push({ id: 'm-old', role: 'proposal', kind: 'report', files: { list: ['README.md'], more: 0 }, createdAt: 1 });
  s.messages.push({ id: 'm-new', role: 'proposal', kind: 'report', files: { list: ['src/a.js', 'gone.txt', '../outside.txt'], more: 2 }, createdAt: 2 });
  const r = (await list(A.sid)).json.recent;
  assert.deepEqual(r, { at: 2, list: [{ path: 'src/a.js', open: true }, { path: 'gone.txt', open: false }, { path: '../outside.txt', open: false }], more: 2 });
});

test('8. 기존 보호 그대로(토큰·Origin), 쓰기·지우기 길은 없다', async () => {
  assert.equal((await fetch(`${t.base}/api/sessions/${A.sid}/files?path=`)).status, 401);
  assert.equal((await t.api('GET', `/api/sessions/${A.sid}/files/preview?path=README.md`, undefined, { 'X-Office-Token': 'x'.repeat(48) })).status, 401);
  assert.equal((await t.api('GET', `/api/sessions/${A.sid}/files?path=`, undefined, { Origin: 'http://evil.example' })).status, 403);
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) assert.equal((await t.api(m, `/api/sessions/${A.sid}/files?path=README.md`, {})).status, 404, m);
  assert.ok(fs.existsSync(path.join(A.dir, 'README.md')));
  // 작업 폴더가 아직 없으면 만들지 않고 빈 목록
  const gone = path.join(t.root, 'not-yet');
  fs.mkdirSync(gone);
  const r = await t.api('POST', '/api/sessions', { title: 'g', cwd: gone });
  fs.rmdirSync(gone);
  const l = await list(r.json.id);
  assert.deepEqual([l.status, l.json.missing, l.json.items], [200, true, []]);
  assert.equal(fs.existsSync(gone), false, '목록을 봐도 폴더를 만들지 않는다');
});

// 보안 검토에서 내용이 보였던 이름들: 모두 비밀(내용 없이)
const NAMES = ['.credentials.json', 'auth.json', 'oauth_creds.json', 'token.json', 'prod.env', '.envrc', '.env-local', '.token',
  'service-account-x.json', 'client_secret_1.json', 'terraform.tfstate', 'x.p8', '_netrc', 'id_rsa.old', 'id_ed25519_sk'];

test('9. 로그인 파일·토큰·키 이름과 .git/config, 비밀 폴더 안의 파일은 목록에 비밀로 표시되고 내용을 주지 않는다', async () => {
  fs.mkdirSync(path.join(A.dir, 'names'), { recursive: true });
  for (const n of NAMES) fs.writeFileSync(path.join(A.dir, 'names', n), SECRET);
  fs.writeFileSync(path.join(A.dir, '.git', 'config'), `[remote "origin"]\n\turl = https://user:${SECRET}@example.invalid/r.git\n`);
  fs.mkdirSync(path.join(A.dir, 'secrets'), { recursive: true });
  fs.writeFileSync(path.join(A.dir, 'secrets', 'plain.txt'), SECRET);
  const items = Object.fromEntries((await list(A.sid, 'names')).json.items.map((x) => [x.name, x]));
  for (const n of [...NAMES.map((x) => `names/${x}`), '.git/config', 'secrets/plain.txt']) {
    const r = await look(A.sid, n);
    assert.deepEqual([r.status, r.json.kind], [200, 'secret'], n);
    assert.ok(!r.text.includes(SECRET), `${n} 내용이 응답에 없다`);
    if (n.startsWith('names/')) assert.equal(items[n.slice(6)]?.secret, true, `${n} 목록 표시`);
  }
  assert.ok(!isSecretFile('id_ed25519_sk.pub') && !isSecretFile('package.json') && !isSecretFile('config'));
  // 흔한 이름 settings.json 은 평범한 폴더에선 보인다(앱·CLI 폴더 안의 것은 자리로 막는다: 10·11번)
  fs.mkdirSync(path.join(A.dir, '.vscode'), { recursive: true });
  fs.writeFileSync(path.join(A.dir, '.vscode', 'settings.json'), '{"editor.tabSize": 2}');
  assert.equal((await look(A.sid, '.vscode/settings.json')).json.text, '{"editor.tabSize": 2}');
});

test('10. 막은 곳: 작업 폴더가 앱 데이터 폴더를 품으면(기본 작업 폴더가 그 위) 탭 전체 403, CLI 설정 폴더는 403·비밀, 세션 작업 공간은 열린다', async () => {
  const st = t.app.store.settings;
  const old = st.defaultCwd;
  try {
    st.defaultCwd = t.root; // 앱 데이터 폴더(t.root/home)를 품는 폴더
    const r = await t.api('POST', '/api/sessions', { title: 'up' });
    const l = await list(r.json.id);
    assert.equal(l.status, 403, l.text);
    assert.equal((await look(r.json.id, 'home/.token')).status, 403);
  } finally { st.defaultCwd = old; }
  const ws = await t.api('POST', '/api/sessions', { title: 'ws' });
  const wdir = path.join(t.app.dirs.workspaces, ws.json.id);
  fs.mkdirSync(wdir, { recursive: true });
  fs.writeFileSync(path.join(wdir, 'note.txt'), 'hi');
  assert.equal((await look(ws.json.id, 'note.txt')).json.text, 'hi', '앱 데이터 폴더 안이라도 세션 작업 공간은 열린다');
  // CLI 설정 폴더(CLAUDE_CONFIG_DIR)가 작업 폴더 안에 있으면: 그 폴더 목록은 403, 안의 파일은 비밀
  const cfg = path.join(A.dir, 'cli-cfg');
  fs.mkdirSync(cfg, { recursive: true });
  fs.writeFileSync(path.join(cfg, 'history.txt'), SECRET);
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = cfg;
  try {
    assert.equal((await list(A.sid, 'cli-cfg')).status, 403);
    const v = await look(A.sid, 'cli-cfg/history.txt');
    assert.deepEqual([v.status, v.json.kind], [200, 'secret']);
    assert.ok(!v.text.includes(SECRET));
  } finally { process.env.CLAUDE_CONFIG_DIR = prev; }
  assert.equal((await look(A.sid, 'cli-cfg/history.txt')).json.kind, 'text', '설정 폴더가 아니면 보통 파일');
});

test('11. 홈에서 돌린 대화를 불러와도 작업 폴더가 홈이 되지 않고, 홈이 작업 폴더인 세션은 파일 탭 403(가짜 홈)', async () => {
  // 진짜 홈이 아닌 임시 폴더를 홈으로(이 시험 동안만), 앱 데이터 폴더도 그 홈 아래(.office-crew)
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-fakehome-'));
  const keep = Object.fromEntries(['USERPROFILE', 'HOME', 'CLAUDE_CONFIG_DIR'].map((k) => [k, process.env[k]]));
  let h;
  try {
    process.env.USERPROFILE = fake; process.env.HOME = fake;
    process.env.CLAUDE_CONFIG_DIR = path.join(fake, '.claude');
    assert.equal(os.homedir(), fake);
    const id = randomUUID();
    const proj = path.join(fake, '.claude', 'projects', 'fakehome');
    fs.mkdirSync(proj, { recursive: true });
    const at = new Date().toISOString();
    fs.writeFileSync(path.join(proj, `${id}.jsonl`), [
      { type: 'user', uuid: randomUUID(), sessionId: id, cwd: fake, timestamp: at, message: { role: 'user', content: 'hello' } },
      { type: 'assistant', uuid: randomUUID(), sessionId: id, cwd: fake, timestamp: at, message: { role: 'assistant', model: 'x', content: [{ type: 'text', text: 'hi' }] } },
    ].map((o) => JSON.stringify(o)).join('\n') + '\n');
    fs.writeFileSync(path.join(fake, '.claude', '.credentials.json'), `{"token":"${SECRET}"}`);
    h = await startTestApp({ home: path.join(fake, '.office-crew') });
    const r = await h.api('POST', '/api/import', { source: 'claude', id });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.cwdUnsafe, true);
    const s = h.app.store.getSession(r.json.sessionId);
    assert.notEqual(s.cwd, fake, '홈을 작업 폴더로 쓰지 않는다');
    assert.ok(s.messages.some((m) => m.role === 'system' && m.text.includes('원래 폴더가 홈')), '새 작업 폴더에서 이어 간다고 알린다');
    // 홈이 작업 폴더인 세션(예전에 불러온 것)도 파일 탭은 통째로 막는다
    s.cwd = fake;
    assert.ok(fs.existsSync(path.join(fake, '.office-crew', 'settings.json')), '앱 settings.json 이 있다');
    for (const u of ['files?path=', 'files/preview?path=.claude%2F.credentials.json', 'files/preview?path=.office-crew%2F.token', 'files/preview?path=.office-crew%2Fsettings.json', 'files/raw?path=x.png']) {
      const v = await h.api('GET', `/api/sessions/${s.id}/${u}`);
      assert.equal(v.status, 403, u);
      assert.ok(!v.text.includes(SECRET) && !v.text.includes(h.app.token), u);
    }
  } finally {
    await h?.close();
    for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(fake, { recursive: true, force: true });
  }
});

test('12. 큰 마크다운(MD_MAX 넘음)은 글로, 실제 경로 비교는 표기 그대로(대소문자 다른 폴더를 같게 보지 않는다)', async () => {
  fs.writeFileSync(path.join(A.dir, 'huge.md'), '['.repeat(MD_MAX + 10));
  fs.writeFileSync(path.join(A.dir, 'small.md'), '# 작다\n');
  assert.equal((await look(A.sid, 'huge.md')).json.kind, 'text');
  assert.equal((await look(A.sid, 'small.md')).json.kind, 'markdown');
  const r = path.join(path.parse(A.dir).root, 'Work');
  assert.equal(within(r, path.join(r, 'x')), true);
  assert.equal(within(r, path.join(path.parse(A.dir).root, 'work', 'x')), false);
  assert.equal(within(r, `${r}-b`), false);
});
