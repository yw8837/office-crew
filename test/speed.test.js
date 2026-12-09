// 속도 고친 것(결정 0041)을 지키는 시험(AI 사용량 0). 숫자 측정은 test/measure/speed.js(npm run bench:speed)
// - 화면 파일 캐시: 앱 셸이 버전 태그 붙은 주소(/v/<태그>/...)로 파일을 받게 하고, 그 주소는 오래 캐시한다. 태그 없는 주소는 ETag 로 다시 확인한다
// - 스트리밍 중 저장 간격: 큰 세션만 늘어나고, 다른 저장과 끄기는 그대로 빠르다
// - 화면: 세션 목록 줄은 바뀐 줄만 다시 그리고, 도는 세션 점은 크기·투명도만 애니메이션한다
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestApp } from './helpers.js';
import { assetTag, moduleGraph } from '../server/index.js';
import { Store } from '../server/store.js';
import { dataDirs, ensureDirs } from '../server/config.js';

let t;
before(async () => { t = await startTestApp(); });
after(async () => { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } });

const tagOf = (html) => html.match(/src="\/v\/([0-9a-f]+)\/js\/main\.js"/)?.[1];

test('앱 셸: 스크립트·스타일·import map 이 같은 태그 붙은 주소를 쓴다', async () => {
  const r = await fetch(`${t.base}/`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-cache'); // 셸(토큰이 든 글)은 늘 새로
  const html = await r.text();
  assert.match(html, /office-token/);
  const tag = tagOf(html);
  assert.ok(tag, '태그 붙은 main.js 주소');
  for (const f of ['css/app.css', 'css/office.css', 'css/stage.css', 'css/browser.css']) assert.ok(html.includes(`href="/v/${tag}/${f}"`), f);
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(map.imports, { preact: `/v/${tag}/vendor/preact.mjs`, 'preact/hooks': `/v/${tag}/vendor/preact-hooks.mjs`, htm: `/v/${tag}/vendor/htm.mjs` });
  assert.ok(!/(?:href|src)="\/(?:css|js|vendor)\//.test(html), '태그 없는 화면 파일 주소가 남지 않는다');
  // 첫 스크립트가 정적으로 가져오는 모듈은 modulepreload 로 미리 알린다(동적 import() 로 늦게 받는 사무실 모듈은 빼고)
  const pre = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]);
  for (const f of ['js/main.js', 'js/state.js', 'js/views/session.js', 'js/i18n/en.js', 'vendor/preact.mjs', 'vendor/preact-hooks.mjs', 'vendor/htm.mjs']) assert.ok(pre.includes(`/v/${tag}/${f}`), f);
  assert.ok(!pre.some((h) => h.includes('/office/index.js')), '동적으로 받는 모듈은 미리 알리지 않는다');
  assert.equal(new Set(pre).size, pre.length, '겹치지 않는다');
  for (const h of pre) { const r = await fetch(`${t.base}${h}`); assert.equal(r.status, 200, h); await r.arrayBuffer(); }
  // 다시 받아도 파일이 그대로면 태그도 그대로
  assert.equal(tagOf(await (await fetch(`${t.base}/`)).text()), tag);
});

test('태그 붙은 주소: 같은 파일을 오래 캐시하라고 주고, 지난 태그는 다시 확인하게 준다', async () => {
  const tag = tagOf(await (await fetch(`${t.base}/`)).text());
  const plain = await fetch(`${t.base}/js/main.js`);
  const body = await plain.text();
  // 토큰이 든 앱 셸은 태그 주소로 불러도 오래 캐시하지 않는다
  const shell = await fetch(`${t.base}/v/${tag}/index.html`);
  assert.equal(shell.headers.get('cache-control'), 'no-cache');
  await shell.arrayBuffer();
  const v = await fetch(`${t.base}/v/${tag}/js/main.js`);
  assert.equal(v.status, 200);
  assert.equal(v.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.match(v.headers.get('content-type'), /javascript/);
  assert.equal(await v.text(), body);
  // 화면이 들고 있던 태그가 지금 것과 다르면(그 사이 파일이 바뀜) 지금 파일을 주되 오래 캐시하지 않는다
  const old = await fetch(`${t.base}/v/000000000000/js/main.js`);
  assert.equal(old.status, 200);
  assert.equal(old.headers.get('cache-control'), 'no-cache');
  assert.equal(await old.text(), body);
  // public 밖으로는 못 나간다
  for (const p of [`/v/${tag}/..%2f..%2fpackage.json`, `/v/${tag}/..%5c..%5cpackage.json`, `/v/${tag}/js/..%2f..%2f..%2fpackage.json`]) {
    const r = await fetch(`${t.base}${p}`);
    assert.equal(r.status, 403, p);
    await r.arrayBuffer();
  }
});

test('태그 없는 주소: ETag 로 다시 확인하고, 바뀌지 않았으면 304', async () => {
  const r = await fetch(`${t.base}/vendor/preact.mjs`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  const etag = r.headers.get('etag');
  assert.ok(etag, 'ETag');
  await r.arrayBuffer();
  const again = await fetch(`${t.base}/vendor/preact.mjs`, { headers: { 'If-None-Match': etag } });
  assert.equal(again.status, 304);
  assert.equal((await again.arrayBuffer()).byteLength, 0);
  const other = await fetch(`${t.base}/vendor/preact.mjs`, { headers: { 'If-None-Match': 'W/"0-0"' } });
  assert.equal(other.status, 200);
  assert.ok((await other.arrayBuffer()).byteLength > 0);
});

test('태그: 파일 크기·수정 시각이 바뀌거나 파일이 늘면 바뀐다(내용은 보지 않는다)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-tag-'));
  try {
    fs.mkdirSync(path.join(dir, 'js'));
    fs.writeFileSync(path.join(dir, 'js', 'a.js'), 'export const a = 1;\n');
    const t1 = assetTag(dir);
    assert.match(t1, /^[0-9a-f]{12}$/);
    assert.equal(assetTag(dir), t1);
    fs.writeFileSync(path.join(dir, 'js', 'a.js'), 'export const a = 22;\n');
    const t2 = assetTag(dir);
    assert.notEqual(t2, t1);
    const when = new Date(Date.now() - 60000);
    fs.utimesSync(path.join(dir, 'js', 'a.js'), when, when);
    const t3 = assetTag(dir);
    assert.notEqual(t3, t2);
    fs.writeFileSync(path.join(dir, 'b.css'), '');
    assert.notEqual(assetTag(dir), t3);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('모듈 목록: 비동기로 읽고(새로 켠 서버의 첫 셸 응답을 막지 않게), 첫 스크립트부터 정적 import 만 순서대로 따라간다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-graph-'));
  try {
    fs.mkdirSync(path.join(dir, 'js'));
    fs.mkdirSync(path.join(dir, 'vendor'));
    fs.writeFileSync(path.join(dir, 'js', 'main.js'), "import { a } from './a.js';\nimport { h } from 'lib';\nimport './side.js';\nconst later = () => import('./lazy.js');\n");
    fs.writeFileSync(path.join(dir, 'js', 'a.js'), "export { b } from './b.js';\nexport const a = 1;\n");
    fs.writeFileSync(path.join(dir, 'js', 'b.js'), "import { a } from './a.js';\nexport const b = 2;\n");
    for (const f of ['js/side.js', 'js/lazy.js', 'vendor/lib.mjs']) fs.writeFileSync(path.join(dir, f), '');
    const shell = '<script type="importmap">{ "imports": { "lib": "/vendor/lib.mjs" } }</script><script type="module" src="/js/main.js"></script>';
    const p = moduleGraph(dir, shell);
    assert.ok(p instanceof Promise, '동기로 읽지 않는다');
    assert.deepEqual(await p, ['js/main.js', 'js/a.js', 'js/b.js', 'vendor/lib.mjs', 'js/side.js']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('스트리밍 중 저장: 큰 세션만 간격이 늘고(최대 4초), 더 이른 저장과 끄기(flush)는 그대로 바로 쓴다', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-save-'));
  const dirs = dataDirs(home);
  ensureDirs(dirs);
  const st = new Store(dirs).init();
  try {
    const s = st.createSession({ title: '큰 세션' });
    assert.equal(st.streamDelay(s.id), 800, '작은 세션은 그대로');
    s.messages.push({ id: 'm1', role: 'agent', text: 'x'.repeat(8 * 1024 * 1024), blocks: [] });
    st.saveSessionNow(s);
    const d = st.streamDelay(s.id);
    assert.ok(d > 1500 && d <= 4000, `8MB 세션의 간격 ${d}`);
    st.sizes.set(s.id, 64 * 1024 * 1024);
    assert.equal(st.streamDelay(s.id), 4000, '아무리 커도 4초');
    st.saveSession(s, st.streamDelay(s.id));
    assert.ok(st.timers.get(s.id).due - Date.now() > 3000, '늦게 예약');
    st.saveSession(s, 50);
    assert.ok(st.timers.get(s.id).due - Date.now() <= 50, '더 이른 저장(끝·멈춤 등)은 그대로 앞당긴다');
    s.messages[0].text = '바뀐 글';
    st.saveSession(s, st.streamDelay(s.id));
    st.flush();
    assert.equal(st.timers.size, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dirs.sessions, `${s.id}.json`), 'utf8')).messages[0].text, '바뀐 글', '끌 때 남은 저장을 바로 쓴다');
    st.deleteSession(s.id);
    assert.equal(st.sizes.has(s.id), false);
  } finally { st.close(); fs.rmSync(home, { recursive: true, force: true }); }
});

test('화면: 세션 목록 줄은 값이 그대로면 다시 그리지 않고, 도는 세션 점은 그림자 대신 크기·투명도를 바꾼다', () => {
  const read = (rel) => fs.readFileSync(new URL(`../public/${rel}`, import.meta.url), 'utf8');
  const main = read('js/main.js');
  const scu = main.match(/class SessionRow extends Component \{\s*shouldComponentUpdate\(np\) \{([^\n]*)\}/)?.[1] || '';
  for (const k of ['s', 'on', 'running', 'when', 'lang']) assert.ok(scu.includes(`np.${k} !== p.${k}`), `목록 줄이 ${k} 바뀜을 본다`);
  assert.ok(main.includes('${pinned.map(sessionRow)}') && main.includes('${rest.map(sessionRow)}'), '고정·최근 목록 둘 다 SessionRow 로');
  assert.ok(!/<\$\{SessionItem\} key=/.test(main), 'SessionItem 을 목록에서 바로 그리지 않는다');
  const css = read('css/app.css');
  const pulse = css.match(/@keyframes pulse \{([^\n]*)\}/)?.[1] || '';
  assert.ok(pulse && !/box-shadow/.test(pulse) && /transform/.test(pulse) && /opacity/.test(pulse), `pulse: ${pulse}`);
  assert.match(css, /\.sess \.dot::after \{[^}]*animation: pulse/);
});
