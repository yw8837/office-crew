// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 노션으로 로그인(결정 0062): 가짜 로그인 서버(메모리)로 로그인 → 표 만들기 → 읽고 쓰기 → 토큰 바꾸기 → 끊기를 본다. 바깥 접속 0, AI 사용량 0
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestApp, addMockTeam, MOCK } from './helpers.js';
import { fakeLogin, HOST } from './fake-notion-login.js';
import { fakeNotion, hex, TOKEN, PAGE } from './fake-notion.js';
import { boot as deskBoot, DOING, DONE, FAILED, CANCEL } from './desk-boot.js';
import { NotionLogin, markdownOf } from '../server/notion-login.js';
import { toBlocks, SETTLE_MS } from '../server/mailbox.js';
import { defaultFetch } from '../server/benchmarks.js';

const OLD = () => new Date(Date.now() - 10 * 60_000).toISOString();
const old = () => ({ created: OLD(), edited: OLD() });
const HOUR = 3_600_000;
const apps = [];
after(async () => { for (const t of apps) { try { await t.close(); } catch { /* 윈도우 파일 잠금 */ } } });

// on: 로그인해서 표까지 만든 채로 준다
async function boot({ n = fakeLogin(), on = true, home = null } = {}) {
  const t = await startTestApp({ mailFetch: n.fn, home });
  apps.push(t);
  const m = t.app.mailbox;
  m.start();
  m.login.pause = async () => {}; // 뒤로 미룬 일을 기다리는 시간
  const box = async () => (await t.api('GET', '/api/mailbox')).json;
  const until = (pred, what) => t.waitFor(async () => { const v = await box(); return pred(v) && v; }, 15000, what);
  const begin = () => t.api('POST', '/api/mailbox/login');
  const back = async (href, init) => { const r = await fetch(href, init); return { status: r.status, text: await r.text(), headers: r.headers }; };
  const signIn = async (how) => { const r = await begin(); assert.equal(r.status, 200, r.text); return back(n.consent(r.json.url, how)); };
  const check = () => t.api('POST', '/api/mailbox/check');
  const file = () => JSON.parse(fs.readFileSync(path.join(t.app.dirs.home, 'mailbox', 'state.json'), 'utf8'));
  const x = { t, n, m, box, until, begin, back, signIn, check, file };
  if (on) {
    await addMockTeam(t.api);
    assert.equal((await signIn()).status, 200);
    await until((v) => v.connected, '연결');
    assert.equal((await t.api('PUT', '/api/mailbox', { agentId: MOCK.researcher, minutes: 5 })).status, 200);
  }
  return x;
}
const tools = (n) => n.calls.map((c) => c.name.replace('notion-', ''));

test('단추 하나로 연결: 허용하고 돌아오면 앱이 자기 페이지와 표를 만든다. 비밀값은 상태 파일에만', async () => {
  const x = await boot({ on: false }), { t, n } = x;
  assert.deepEqual((await x.box()).signin, { waiting: false, step: '', half: false, error: '' });
  const r = await x.begin();
  assert.deepEqual(Object.keys(r.json), ['url']);
  const q = new URL(r.json.url).searchParams;
  assert.equal(q.get('redirect_uri'), `${t.base}/notion/callback`);
  assert.equal(q.get('resource'), `${HOST}/mcp`);
  assert.equal(Buffer.from(q.get('state'), 'base64url').length, 32);
  assert.equal((await x.box()).signin.waiting, true);

  const done = await x.back(n.consent(r.json.url));
  assert.equal(done.status, 200);
  assert.match(done.text, /노션이 허용했어/);
  assert.doesNotMatch(done.text, /<script|\son\w+=|https?:/i, '스크립트도 바깥 주소도 없다');
  assert.match(done.headers.get('content-security-policy'), /^default-src 'none'; style-src 'sha256-[^']+'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'$/);
  assert.equal(done.headers.get('cache-control'), 'no-store');

  const v = await x.until((b) => b.connected, '연결');
  assert.deepEqual([v.login, v.out, v.space, v.signin.step], [true, false, '내 노션', '']);
  assert.deepEqual(tools(n), ['create-pages', 'create-database']);
  assert.equal([...n.pages.values()][0].title, '오피스 크루');
  assert.deepEqual(Object.fromEntries(Object.entries(n.box().cols).map(([k, c]) => [k, c.type])), { '할 일': 'TITLE', 상태: 'SELECT', 답: 'RICH_TEXT', '적은 때': 'CREATED_TIME', '고친 때': 'LAST_EDITED_TIME' });
  assert.equal(v.url, `https://www.notion.so/${n.box().id}`);
  assert.equal(v.home, `https://www.notion.so/${[...n.pages.keys()][0]}`);

  // 비밀값: 화면이 받는 모든 것(응답·이벤트·돌아온 창)에 없고, 내보내기에서 가린다
  const g = n.grants[0], secret = [g.access, g.refresh, g.client, q.get('state')];
  const seen = [done.text, JSON.stringify(v), JSON.stringify(t.events), (await t.api('GET', '/api/settings')).text].join('\n');
  for (const s of secret) assert.ok(!seen.includes(s), s.slice(0, 8));
  for (const s of secret.slice(0, 3)) assert.ok(!x.m.cleaner('s')(`글 ${s} 글`).includes(s), '내보내기에서 가린다');
  assert.equal(x.file().box.login.refresh, g.refresh);
  assert.equal(x.file().box.token, undefined);
  assert.equal((await x.begin()).status, 409, '이미 연결돼 있다');
});

test('새 줄을 가져와 일하고 답을 적는다: 아직 적는 줄은 미루고, 답의 표시는 글자 그대로 들어간다', async () => {
  const x = await boot(), { t, n } = x, d = n.box();
  const row = n.add(d, { '할 일': '카페 \\[강남\\] 찾기' }, '조용한 곳으로', old());
  const now = n.add(d, { '할 일': '적는 중' }, '반만');
  n.add(d, { '할 일': '끝난 일', 상태: '끝' }, '', old());
  assert.deepEqual((await x.check()).json, { taken: 1, early: 1 });
  let v = await x.box();
  assert.deepEqual(v.items.map((i) => [i.title, i.text, i.status]), [['카페 [강남] 찾기', '조용한 곳으로', 'new']]);
  assert.equal(row.v['상태'], '받음');
  // 보기는 하나만 만들고 그 보기로만 읽는다
  assert.equal(n.calls.filter((c) => c.name === 'notion-create-view').length, 1);
  assert.equal(n.calls.find((c) => c.name === 'notion-create-view').a.configure, 'FILTER "상태" IS EMPTY OR "상태" = "새 일"; SORT BY "적은 때" ASC');
  now.edited = OLD();
  assert.equal((await x.check()).json.taken, 1);
  assert.equal(n.calls.filter((c) => c.name === 'notion-create-view').length, 1);
  assert.ok(n.calls.filter((c) => c.name === 'notion-query-data-sources').every((c) => c.a.data.mode === 'view'));

  const id = v.items[0].id;
  assert.equal((await t.api('POST', `/api/mailbox/items/${id}/start`)).status, 200);
  v = await x.until((b) => b.items.find((i) => i.id === id).status === 'done' && row.v['상태'] === '끝', '답 쓰기');
  assert.match(row.md, /^조용한 곳으로\n## 오피스 크루의 답\n/);
  assert.ok(row.v['답'].length > 0);
  assert.equal(v.items.find((i) => i.id === id).unsent, false);
});

test('블록을 노션 글로: 바깥 글의 표시가 살아나지 않고, 인용은 한 블록으로 남는다', () => {
  assert.equal(markdownOf(toBlocks('## 제목\n\n본문 <mention-user url="x"/> [링크](https://a.b) *별*\n둘째 줄\n\n- 하나\n\n```js\na < b\n```\n\n> # 가짜 제목\n> 둘째', { quotes: true })),
    ['## 제목', '본문 \\<mention-user url="x"/\\> \\[링크\\](https://a.b) \\*별\\*<br>둘째 줄', '- 하나', '```\na < b\n```', '> # 가짜 제목<br>둘째'].join('\n'));
  assert.equal(markdownOf([{ type: 'divider', divider: {} }, ...toBlocks('### ▼ 여기 (0123abcd)')]), '---\n### ▼ 여기 (0123abcd)');
});

test('돌아오는 주소는 기다리던 로그인의 열쇠가 맞을 때 한 번만 받는다', async () => {
  const x = await boot({ on: false }), { t, n } = x;
  assert.equal((await x.back(`${t.base}/notion/callback?code=a&state=b&iss=${encodeURIComponent(HOST)}`)).status, 400, '기다리는 로그인이 없다');
  const url = (await x.begin()).json.url;
  for (const state of ['', 'x', 'A'.repeat(43)]) {
    const r = await x.back(n.consent(url, { state }));
    assert.equal(r.status, 400);
    assert.match(r.text, /기다리던 로그인이 아니야/);
  }
  assert.deepEqual((await x.box()).signin, { waiting: true, step: '', half: false, error: '' }, '남이 보낸 주소가 진짜 로그인을 끊지 못한다');
  const good = n.consent(url);
  assert.equal((await x.back(good, { method: 'HEAD' })).status, 405);
  assert.equal((await x.back(good, { method: 'POST' })).status, 405);
  assert.equal((await x.back(good, { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await x.back(good)).status, 200);
  await x.until((b) => b.connected, '연결');
  assert.equal((await x.back(good)).status, 400, '같은 주소는 다시 받지 않는다');
  assert.equal(n.grants.length, 1);
});

test('보낸 곳이 다르거나, 거절했거나, 시간이 지났으면 연결하지 않고 까닭을 말한다. 다시 하면 된다', async () => {
  const x = await boot({ on: false }), { n, m } = x;
  for (const [how, why] of [[{ iss: 'https://evil.example' }, /노션이 보낸 답인지 확인하지 못해서/], [{ iss: '' }, /노션이 보낸 답인지 확인하지 못해서/], [{ deny: true }, /허용하지 않아서/]]) {
    const r = await x.signIn(how);
    assert.equal(r.status, 400);
    assert.match(r.text, why);
    const v = await x.box();
    assert.match(v.signin.error, why);
    assert.deepEqual([v.connected, v.signin.waiting], [false, false]);
  }
  assert.equal(n.http.filter((h) => h.url.endsWith('/token')).length, 0, '코드를 보내지 않았다');
  assert.equal(n.clients.size, 1, '거절당한 뒤에는 앱을 또 등록하지 않는다');

  // 10분이 지났다: 돌아와도 받지 않고, 시계가 기다림을 거둔다
  const late = n.consent((await x.begin()).json.url);
  m.now = () => Date.now() + 11 * 60_000;
  assert.equal((await x.box()).signin.waiting, false);
  assert.match((await x.back(late)).text, /10분이 지나서/);
  m.now = () => Date.now();
  await x.begin();
  m.now = () => Date.now() + 11 * 60_000;
  m.tick();
  assert.match((await x.box()).signin.error, /10분이 지나서/);
  m.now = () => Date.now();
  assert.equal((await x.signIn()).status, 200);
  await x.until((b) => b.connected && !b.signin.error, '다시 해서 연결');
  assert.equal(n.clients.size, 2, '허용이 오지 않은 뒤에는 새로 등록한다');
});

test('그만두면 돌아와도 받지 않는다. 포트가 바뀌면 앱을 다시 등록한다', async () => {
  const x = await boot({ on: false }), { t, n, m } = x;
  const url = (await x.begin()).json.url;
  assert.equal((await t.api('DELETE', '/api/mailbox/login')).json.signin.waiting, false);
  assert.equal((await x.back(n.consent(url))).status, 400);
  const a = new URL(await m.signIn('http://127.0.0.1:4317/notion/callback')).searchParams, b = new URL(await m.signIn('http://127.0.0.1:4317/notion/callback')).searchParams;
  assert.equal(a.get('client_id'), b.get('client_id'));
  assert.notEqual(a.get('state'), b.get('state'));
  const c = new URL(await m.signIn('http://127.0.0.1:5001/notion/callback')).searchParams;
  assert.notEqual(b.get('client_id'), c.get('client_id'));
  assert.deepEqual(n.clients.get(c.get('client_id')), ['http://127.0.0.1:5001/notion/callback']);
});

test('노션의 로그인 정보가 이상하면 브라우저를 열지 않는다', async () => {
  const x = await boot({ on: false }), { n } = x;
  for (const meta of [{ issuer: 'https://evil.example' }, { authorization_endpoint: 'https://evil.example/a' }, { token_endpoint: 'http://mcp.notion.com/token' }, { code_challenge_methods_supported: ['plain'] }]) {
    n.meta = meta;
    const r = await x.begin();
    assert.equal(r.status, 502);
    assert.match(r.json.error, /로그인 정보를 확인하지 못했어/);
  }
  n.meta = { registration_endpoint: undefined };
  assert.match((await x.begin()).json.error, /등록하지 못했어/);
});

test('토큰은 끝나기 전에 한 번만 바꾸고, 새 짝을 파일에 적은 뒤에 쓴다', async () => {
  const x = await boot(), { n, m } = x, s = m.box().login, first = { ...s };
  m.now = () => Date.now() + n.ttl * 1000 - 60_000;
  let open;
  const gate = new Promise((ok) => { open = ok; });
  n.token = () => gate;
  const id = n.box().id, all = Promise.all([1, 2, 3].map(() => m.request('GET', `/databases/${id}`)));
  await x.t.waitFor(() => n.http.filter((h) => h.url.endsWith('/token')).length === 2, 15000, '바꾸기');
  open(null);
  await all;
  assert.equal(n.http.filter((h) => h.url.endsWith('/token')).length, 2, '셋이 한꺼번에 불러도 한 번만(첫 번째는 로그인)');
  assert.notEqual(s.access, first.access);
  assert.deepEqual([x.file().box.login.access, x.file().box.login.refresh], [n.grants[0].access, n.grants[0].refresh]);

  // 못 바꿔도 아직 쓸 수 있는 동안은 이어 쓴다. 답을 못 받은 바꾸기는 앞의 토큰으로 다시 된다
  m.now = () => Date.now() + 2 * n.ttl * 1000 - 120_000;
  n.token = () => new Error('끊김');
  await m.request('GET', `/databases/${id}`);
  m.now = () => Date.now() + 2 * n.ttl * 1000 + HOUR;
  await assert.rejects(m.request('GET', `/databases/${id}`), (e) => e.sure === true && !e.login);
  const held = n.grants[0].refresh;
  assert.equal(s.refresh, held);
  n.token = null;
  await m.request('GET', `/databases/${id}`);
  assert.notEqual(s.refresh, held);

  // 새 짝을 파일에 못 적으면 쓰지 않는다: 앞의 짝을 들고 있다가 다시 한다
  const now = { access: s.access, refresh: s.refresh }, keep = m.login.keep;
  m.now = () => Date.now() + 4 * n.ttl * 1000;
  m.login.keep = () => { throw new Error('디스크가 가득 찼어'); };
  await assert.rejects(m.request('GET', `/databases/${id}`), /가득/);
  assert.deepEqual({ access: s.access, refresh: s.refresh }, now);
  m.login.keep = keep;
  await m.request('GET', `/databases/${id}`);
});

test('401 이면 토큰을 한 번 바꿔 다시 하고, 새 토큰도 안 받으면 로그인이 풀린 것으로 본다', async () => {
  const x = await boot(), { n, m } = x, id = n.box().id;
  n.http401 = 1;
  await m.request('GET', `/databases/${id}`);
  assert.equal(n.http.filter((h) => h.url.endsWith('/token')).length, 2);
  n.http401 = 9;
  await assert.rejects(m.request('GET', `/databases/${id}`), /다시 로그인해줘/);
  assert.equal(n.http401, 7, '두 번만 불렀다');
  assert.equal((await x.box()).out, true);
});

test('로그인이 풀리면 되풀이하지 않고 다시 로그인하기를 기다린다. 같은 곳으로 로그인하면 표와 온 일이 그대로다', async () => {
  const x = await boot(), { n, m } = x, d = n.box();
  n.add(d, { '할 일': '첫 일' }, '글', old());
  assert.equal((await x.check()).json.taken, 1);
  n.grants[0].dead = true;
  assert.match((await x.check()).json.error, /다시 로그인해줘/);
  const calls = n.http.length;
  assert.equal((await x.check()).status, 502);
  assert.equal(n.http.length, calls, '더 부르지 않는다');
  let v = await x.box();
  assert.deepEqual([v.connected, v.out, v.items.length], [true, true, 1]);
  assert.deepEqual([x.file().box.login.access, x.file().box.login.refresh], ['', '']);

  // 다른 워크스페이스나 다른 사람이면 바꿔 끼우지 않고, 방금 받은 허용은 푼다
  for (const who of [{ user_id: 'user-1', workspace_id: 'space-2' }, { user_id: 'user-2', workspace_id: 'space-1' }]) {
    n.who = who;
    const r = await x.signIn();
    assert.equal(r.status, 400);
    assert.match(r.text, /다른 계정이나 워크스페이스/);
    await x.t.waitFor(() => n.revoked.includes(n.grants.at(-1).refresh), 15000, '풀기');
    assert.equal((await x.box()).out, true);
  }
  n.who = { user_id: 'user-1', workspace_id: 'space-1' };
  assert.equal((await x.signIn()).status, 200);
  v = await x.until((b) => !b.checking, '밀린 확인');
  assert.deepEqual([v.out, v.lastError, v.items.length], [false, '', 1]);
  assert.equal(n.dbs.length, 1, '표를 또 만들지 않는다');
  assert.equal(n.clients.size, 1, '포트가 그대로면 등록한 앱을 그대로 쓴다');
  n.add(d, { '할 일': '둘째 일' }, '글', old());
  assert.equal((await x.check()).json.taken, 1);
  assert.equal(m.box().source, d.source);
});

test('노션이 앱 번호를 잊었거나 다른 말로 거절해도 다시 로그인할 수 있다', async () => {
  const x = await boot(), { n, m } = x, no = (status, error) => () => new Response(JSON.stringify(error ? { error } : {}), { status });
  const asked = (u) => new URL(u).searchParams.get('client_id');
  const late = () => { m.box().login.until = Date.now() - 1; };
  // 앱 번호가 없어졌다: 다시 등록한다
  n.token = no(401, 'invalid_client');
  late();
  assert.match((await x.check()).json.error, /다시 로그인해줘/);
  assert.equal(m.box().login.client, '');
  n.token = null;
  const first = [...n.clients.keys()][0];
  n.clients.clear();
  assert.equal((await x.signIn()).status, 200);
  assert.notEqual([...n.clients.keys()][0], first);
  // 까닭을 적은 거절은 바로, 까닭이 없는 거절은 이어서 세 번이면 풀린 것으로 본다. 그동안의 안내는 표나 줄의 문제로 말하지 않는다
  await x.until((b) => !b.checking && !b.lastError, '밀린 확인');
  n.token = no(403);
  late();
  for (let i = 0; i < 2; i++) { const { error } = (await x.check()).json; assert.doesNotMatch(error, /칸 이름|다시 로그인/); }
  assert.match((await x.check()).json.error, /다시 로그인해줘/);
  n.token = null;
  // 허용이 오지 않은 채 끝난 앱 번호는 다시 쓰지 않는다
  const one = asked((await x.begin()).json.url);
  await x.t.api('DELETE', '/api/mailbox/login');
  const two = asked((await x.begin()).json.url);
  assert.notEqual(two, one);
  assert.equal((await x.signIn()).status, 200);
  n.token = no(400, 'unauthorized_client');
  await x.until((b) => !b.checking, '밀린 확인');
  late();
  assert.match((await x.check()).json.error, /다시 로그인해줘/);
  assert.equal((await x.box()).out, true);
});

test('기다리는 사이에 그만두거나 토큰으로 연결했으면, 늦게 온 허용을 쓰지 않고 돌려준다', async () => {
  // 토큰을 받는 사이에 그만두기
  const x = await boot({ on: false }), { n, t } = x;
  let open;
  const gate = new Promise((ok) => { open = ok; });
  const href = n.consent((await x.begin()).json.url);
  n.token = () => gate;
  const mid = x.back(href);
  await t.waitFor(() => n.http.some((h) => h.url.endsWith('/token')), 15000, '토큰 받기');
  assert.equal((await t.api('DELETE', '/api/mailbox/login')).status, 200);
  open(null);
  assert.equal((await mid).status, 400);
  await t.waitFor(() => n.revoked.includes(n.grants[0].refresh), 15000, '풀기');
  assert.deepEqual([(await x.box()).connected, n.dbs.length], [false, 0]);
  n.token = null;
  // 허용 화면의 주소를 받는 사이에 끊기나 토큰 연결(번호가 오른다)
  const { login } = x.m, real = login.open;
  login.open = async (...a) => { const u = await real.apply(login, a); x.m.epoch++; return u; };
  assert.equal((await x.begin()).status, 409);
  assert.equal((await x.box()).signin.waiting, false);
  login.open = real;
});

test('토큰으로 연결하는 사이에 돌아온 허용은 쓰지 않고 돌려준다', async () => {
  const x = await boot({ on: false }), { n, t, m } = x, real = m.fetchFn;
  const href = n.consent((await x.begin()).json.url);
  let open, asked = false;
  const gate = new Promise((ok) => { open = ok; });
  m.fetchFn = async (url, init) => {
    if (!String(url).startsWith('https://api.notion.com/')) return real(url, init);
    asked = true;
    await gate;
    return Response.json({ id: hex(1), data_sources: [{ id: hex(2) }] });
  };
  const link = t.api('POST', '/api/mailbox/connect', { token: TOKEN, page: PAGE });
  await t.waitFor(() => asked, 15000, '토큰 연결');
  assert.equal((await x.back(href)).status, 400);
  await t.waitFor(() => n.revoked.includes(n.grants[0].refresh), 15000, '풀기');
  open();
  assert.equal((await link).status, 200);
  const v = await x.box();
  assert.deepEqual([v.connected, !!v.login, v.signin.half, v.signin.step], [true, false, false, '']);
  assert.deepEqual([n.pages.size, n.dbs.length], [0, 0], '쓰지 않을 페이지와 표를 만들지 않는다');
});

test('다시 로그인할 때 노션이 누구인지 안 알려 주면, 전에 만든 표가 보이는지로 확인한다', async () => {
  const x = await boot(), { n, m } = x, d = n.box();
  const out = async () => { n.grants.at(-1).dead = true; await x.check(); assert.equal((await x.box()).out, true); };
  await out();
  n.who = {};
  d.trash = true;
  assert.equal((await x.signIn()).status, 400);
  assert.match((await x.box()).signin.error, /다른 계정이나 워크스페이스/);
  d.trash = false;
  assert.equal((await x.signIn()).status, 200);
  assert.deepEqual([m.box().login.user, m.box().login.space, m.box().login.name], ['user-1', 'space-1', '내 노션'], '전에 알던 값을 지우지 않는다');
});

test('처음에 누구인지 안 알려 줬다가 다음에 알려 주면 다른 계정으로 보지 않고, 전에 만든 표가 보이는지로 확인한다', async () => {
  const n = fakeLogin(), { who } = n;
  n.who = {};
  const x = await boot({ n }), d = n.box();
  n.grants[0].dead = true;
  await x.check();
  n.who = who;
  d.trash = true;
  assert.equal((await x.signIn()).status, 400, '표가 안 보이면 다른 곳이다');
  assert.match((await x.box()).signin.error, /다른 계정이나 워크스페이스/);
  d.trash = false;
  assert.equal((await x.signIn()).status, 200);
  assert.deepEqual([x.m.box().login.user, x.m.box().login.space], ['user-1', 'space-1'], '이제 안 값을 적어 둔다');
});

test('누구인지 모르는데 표도 확인하지 못했으면, 받은 허용을 돌려주고 다시 눌러 달라고 한다', async () => {
  const x = await boot(), { n } = x;
  n.grants[0].dead = true;
  await x.check();
  n.who = {};
  n.fail = (name) => (name === 'notion-fetch' ? new Response('', { status: 500 }) : null);
  assert.equal((await x.signIn()).status, 400);
  await x.t.waitFor(() => n.revoked.includes(n.grants.at(-1).refresh), 15000, '풀기');
  let v = await x.box();
  assert.equal(v.out, true);
  assert.match(v.signin.error, /다시 눌러줘.*500/);
  assert.doesNotMatch(v.signin.error, /다른 계정/);
  n.fail = null;
  assert.equal((await x.signIn()).status, 200);
  v = await x.box();
  assert.deepEqual([v.out, v.signin.error], [false, '']);
});

// 다시 로그인한 첫 허용이 표를 확인하는 데서 멈춰 있게 한다. go(답): 그 확인을 이어서 끝낸다
async function stuck() {
  const x = await boot(), { n, m } = x, real = m.fetchFn, { who } = n;
  n.grants[0].dead = true;
  await x.check();
  let go, asked = false;
  const gate = new Promise((ok) => { go = ok; });
  m.fetchFn = async (u, i) => { if (asked || !String(i?.body).includes('notion-fetch')) return real(u, i); asked = true; return (await gate) || real(u, i); };
  n.who = {};
  const one = x.signIn();
  await x.t.waitFor(() => asked, 15000, '표 확인');
  n.who = who;
  return { ...x, one, go };
}

test('다시 로그인을 두 번 겹쳐 해서 뒤의 것이 먼저 끝났으면, 늦게 끝난 앞의 허용은 조용히 돌려준다', async () => {
  for (const answer of [null, new Response('', { status: 500 })]) {
    const x = await stuck(), { n, m } = x;
    assert.equal((await x.signIn()).status, 200);
    x.go(answer);
    assert.equal((await x.one).status, 400);
    await x.t.waitFor(() => n.revoked.includes(n.grants[1].refresh), 15000, '앞의 허용 풀기');
    assert.equal(m.box().login.access, n.grants[2].access, '뒤의 로그인을 그대로 쓴다');
    assert.ok(!n.grants[2].dead);
    const v = await x.box();
    assert.deepEqual([v.out, v.signin.error], [false, '']);
  }
});

test('다시 로그인을 두 번 겹쳐 해서 앞의 것이 먼저 끝났으면, 뒤의 허용은 받지 않거나 돌려준다', async () => {
  // 뒤의 허용 화면이 떠 있을 뿐이다: 돌아와도 토큰을 받지 않는다
  const x = await stuck(), href = x.n.consent((await x.begin()).json.url);
  x.go(null);
  assert.equal((await x.one).status, 200);
  assert.equal((await x.box()).signin.waiting, false);
  assert.equal((await x.back(href)).status, 400);
  assert.equal(x.n.grants.length, 2);
  assert.equal(x.m.box().login.access, x.n.grants[1].access);
  // 뒤의 토큰을 받는 중이다: 받은 것을 푼다
  const y = await stuck(), next = y.n.consent((await y.begin()).json.url);
  let open, asked = false;
  const gate = new Promise((ok) => { open = ok; });
  y.n.token = () => { asked = true; return gate; };
  const two = y.back(next);
  await y.t.waitFor(() => asked, 15000, '토큰 받기');
  y.go(null);
  assert.equal((await y.one).status, 200);
  open(null);
  assert.equal((await two).status, 400);
  await y.t.waitFor(() => y.n.revoked.includes(y.n.grants[2].refresh), 15000, '뒤의 허용 풀기');
  assert.equal(y.m.box().login.access, y.n.grants[1].access);
});

test('다시 로그인을 겹쳐 해서 앞의 것이 성공했으면, 늦게 실패한 뒤의 것은 오류를 남기지 않는다', async () => {
  const x = await stuck(), { n, m } = x, next = n.consent((await x.begin()).json.url);
  let open, asked = false;
  const gate = new Promise((ok) => { open = ok; });
  n.token = () => { asked = true; return gate; };
  const two = x.back(next);
  await x.t.waitFor(() => asked, 15000, '토큰 받기');
  x.go(null);
  assert.equal((await x.one).status, 200);
  open(new Response('{}', { status: 400 }));
  const r = await two;
  assert.equal(r.status, 400);
  assert.match(r.text, /노션이 로그인을 마치지 못했어/, '그 창에는 까닭을 말한다');
  const v = await x.box();
  assert.deepEqual([v.out, v.signin.error, m.signError], [false, '', '']);
});

test('첫 로그인을 겹쳐 해도 허용은 하나만 남는다: 늦게 열리거나 늦게 돌아온 것은 받지 않거나 돌려준다', async () => {
  const lone = async (x) => {
    await x.until((b) => b.connected && !b.signin.step, '연결');
    assert.equal(x.m.box().login.access, x.n.grants[0].access, '앞의 로그인을 그대로 쓴다');
    assert.ok(!x.n.grants[0].dead);
    assert.equal(x.n.grants.length - x.n.revoked.length, 1, '노션에 남은 허용은 하나');
    assert.deepEqual([x.n.dbs.length, (await x.box()).signin.waiting], [1, false]);
  };
  // 뒤의 주소를 만드는 사이에 앞의 로그인이 끝났다: 허용 화면을 열지 않는다
  const x = await boot({ on: false }), { login } = x.m, real = login.open, href = x.n.consent((await x.begin()).json.url);
  let one;
  login.open = async (...a) => { one = await x.back(href); return real.apply(login, a); };
  assert.equal((await x.begin()).status, 409);
  assert.equal(one.status, 200);
  login.open = real;
  await lone(x);
  // 앞의 토큰을 받는 사이에 뒤의 허용 화면이 떴다: 돌아와도 토큰을 받지 않는다
  const y = await boot({ on: false }), first = y.n.consent((await y.begin()).json.url);
  let open, asked = false;
  const gate = new Promise((ok) => { open = ok; });
  y.n.token = () => { asked = true; return gate; };
  const mid = y.back(first);
  await y.t.waitFor(() => asked, 15000, '토큰 받기');
  y.m.step = ''; // 뒤의 창이 토큰을 받기 직전에 눌렀다
  const second = y.n.consent((await y.begin()).json.url);
  open(null);
  assert.equal((await mid).status, 200);
  y.n.token = null;
  assert.equal((await y.back(second)).status, 400);
  await lone(y);
});

test('앞의 로그인이 남긴 오류는 뒤의 로그인이 성공하면 지운다', async () => {
  const x = await stuck(), href = x.n.consent((await x.begin()).json.url);
  x.go(new Response('', { status: 500 }));
  assert.equal((await x.one).status, 400);
  assert.match((await x.box()).signin.error, /500/);
  assert.equal((await x.back(href)).status, 200);
  const v = await x.box();
  assert.deepEqual([v.out, v.signin.error], [false, '']);
});

test('보기를 만들다 끊겼으면, 다음 확인 때 만들어진 보기를 찾아 쓴다', async () => {
  const x = await boot(), { n } = x;
  n.add(n.box(), { '할 일': '일' }, '글', old());
  const fn = x.m.fetchFn;
  let cut = true;
  x.m.fetchFn = async (u, i) => { const r = await fn(u, i); if (cut && String(i?.body).includes('notion-create-view')) { cut = false; throw new Error('끊김'); } return r; };
  assert.equal((await x.check()).status, 502);
  assert.equal((await x.check()).json.taken, 1);
  assert.equal(n.calls.filter((c) => c.name === 'notion-create-view').length, 1);
});

test('토큰을 못 바꿔도 아직 쓸 수 있으면 이어 쓰고, 부를 때마다 또 묻지 않는다', async () => {
  const x = await boot(), { n, m } = x, id = n.box().id, tokens = () => n.http.filter((h) => h.url.endsWith('/token')).length, was = tokens();
  let at = Date.now() + n.ttl * 1000 - 200_000;
  m.now = () => at;
  n.token = () => new Response('{}', { status: 429, headers: { 'Retry-After': '90' } });
  for (let i = 0; i < 4; i++) await m.request('GET', `/databases/${id}`);
  assert.equal(tokens(), was + 1);
  at += 91_000;
  n.token = null;
  await m.request('GET', `/databases/${id}`);
  assert.equal(tokens(), was + 2);
});

test('로그인이 풀린 동안 나온 답은 횟수로 포기하지 않고, 다시 로그인하면 바로 보낸다', async () => {
  const x = await boot(), { t, n } = x, row = n.add(n.box(), { '할 일': '일' }, '글', old());
  await x.check();
  const { id } = (await x.box()).items[0];
  n.grants[0].dead = true;
  await t.api('POST', `/api/mailbox/items/${id}/start`);
  await x.until((b) => b.items[0].sendError, '보내기 실패');
  for (let i = 0; i < 25; i++) assert.equal((await x.check()).status, 502);
  assert.equal(row.md, '글');
  assert.equal((await x.signIn()).status, 200);
  await t.waitFor(() => row.v['상태'] === '끝', 15000, '밀린 답');
  assert.equal(row.md.match(/오피스 크루의 답/g).length, 1);
});

test('다시 로그인하려다 연결을 끊었으면, 늦게 온 허용으로 새로 연결하지 않는다', async () => {
  const x = await boot(), { t, n } = x;
  n.grants[0].dead = true;
  await x.check();
  const late = n.consent((await x.begin()).json.url);
  await t.api('DELETE', '/api/mailbox');
  assert.equal((await x.back(late)).status, 400);
  // 토큰을 받는 사이에 끊었다: 받은 허용도 푼다
  const y = await boot();
  y.n.grants[0].dead = true;
  await y.check();
  let open;
  const gate = new Promise((ok) => { open = ok; });
  const href = y.n.consent((await y.begin()).json.url), tokens = () => y.n.http.filter((h) => h.url.endsWith('/token')).length, was = tokens();
  y.n.token = () => gate;
  const mid = y.back(href);
  await y.t.waitFor(() => tokens() > was, 15000, '토큰 받기');
  await y.t.api('DELETE', '/api/mailbox');
  open(null);
  assert.equal((await mid).status, 400);
  await y.t.waitFor(() => y.n.revoked.includes(y.n.grants.at(-1).refresh), 15000, '풀기');
  const v = await y.box();
  assert.deepEqual([v.connected, v.signin.half, v.signin.step], [false, false, '']);
  assert.equal(y.n.dbs.length, 1);
});

test('요청 한도: 노션이 말한 만큼 쉬고, 그 사이에는 부르지 않는다', async () => {
  const x = await boot(), { n, m } = x, id = n.box().id;
  for (const fail of [() => ({ error: { code: 'rate_limited', retry_after_seconds: 40 } }), () => new Response('', { status: 429, headers: { 'Retry-After': '40' } })]) {
    n.fail = fail;
    await assert.rejects(m.request('GET', `/databases/${id}`), (e) => e.status === 429 && e.sure === true);
    n.fail = null;
    const before = n.http.length;
    await assert.rejects(m.request('GET', `/databases/${id}`), (e) => e.status === 429 && /쉬라고/.test(e.message));
    assert.equal(n.http.length, before);
    const at = m.quiet - Date.now();
    assert.ok(at > 30_000 && at <= 40_000, String(at));
    m.quiet = 0;
  }
});

test('답이 줄기(SSE)로 와도 읽고, 줄기가 닫히기를 기다리지 않는다', async () => {
  const n = fakeLogin();
  n.sse = true;
  const x = await boot({ n });
  n.add(n.box(), { '할 일': '줄기로 온 일' }, '긴 글 '.repeat(200), old());
  assert.equal((await x.check()).json.taken, 1);
  assert.equal((await x.box()).items[0].text.length, '긴 글 '.repeat(200).trim().length);
});

test('노션이 쓰기를 뒤로 미루면 끝날 때까지 물어보고, 끝을 못 보면 저절로 다시 보내지 않는다', async () => {
  const x = await boot(), { t, n } = x;
  const rows = ['되는 일', '끝을 못 보는 일', '거절된 일'].map((s) => n.add(n.box(), { '할 일': s }, '글', old()));
  assert.equal((await x.check()).json.taken, 3);
  const item = async (s) => (await x.box()).items.find((i) => i.title === s);
  const start = async (s) => { const i = await item(s); assert.equal((await t.api('POST', `/api/mailbox/items/${i.id}/start`)).status, 200); return i.id; };
  n.async = 3;
  await start('되는 일');
  await t.waitFor(() => rows[0].v['상태'] === '끝', 15000, '끝 표시');
  assert.match(rows[0].md, /오피스 크루의 답/);

  n.async = 100;
  await start('끝을 못 보는 일');
  await x.until((b) => b.items.find((i) => i.title === '끝을 못 보는 일').sendError, '보내기 실패');
  assert.match((await item('끝을 못 보는 일')).sendError, /끝났는지 확인하지 못했어/);
  n.async = 0;
  const count = () => n.calls.filter((c) => c.a.command === 'insert_content').length, was = count();
  await x.check();
  assert.equal(count(), was, '갔는지 모르는 답은 다시 보내지 않는다');

  // 뒤로 미룬 뒤에 거절했다: 적히지 않은 게 확실하니 다음 확인 때 다시 보낸다
  n.fail = (name, a) => { if (a.command !== 'insert_content') return null; n.tasks.set('bad', { left: 1, error: { code: 'validation_error' } }); return new Response(JSON.stringify({ jsonrpc: '2.0', id: x.m.login.n, result: { content: [{ type: 'text', text: '{"async_task":{"object":"async_task","id":"bad","status":"queued"}}' }] } }), { status: 200 }); };
  await start('거절된 일');
  await x.until((b) => b.items.find((i) => i.title === '거절된 일').sendError, '거절');
  n.fail = null;
  await x.check();
  await t.waitFor(() => rows[2].v['상태'] === '끝', 15000, '다시 보내기');
  assert.equal(rows[2].md.match(/오피스 크루의 답/g).length, 1);
});

test('답에 필요한 것이 없으면 짐작하지 않고 무엇이 없는지 말한다', async () => {
  const x = await boot(), { n, m } = x, d = n.box();
  const row = n.add(d, { '할 일': '일' }, '글', old());
  const no = async (why) => { const r = await x.check(); assert.equal(r.status, 502, r.text); assert.match(r.json.error, why); assert.equal((await x.box()).items.length, 0); };
  n.shape = ({ url, ...r }) => r;
  await no(/results\[\]\.url/);
  n.shape = (r) => ({ ...r, '고친 때': '2026-12-28' }); // 시각이 없는 날짜는 믿지 않고 페이지에서 읽는다
  n.page = ({ page_last_edited_at, ...p }) => p; // 거기에도 없으면 그 줄을 건너뛰고 말해 준다
  assert.deepEqual((await x.check()).json, { taken: 0, early: 0 });
  assert.match((await x.box()).lastError, /건너뛴 줄이 있어: 일\..*"page_last_edited_at"/);
  n.shape = (r) => ({ ...r, 상태: { odd: 1 } });
  await no(/"상태"/);
  n.shape = (r) => r;
  n.page = ({ text, ...p }) => p;
  assert.deepEqual((await x.check()).json, { taken: 0, early: 0 });
  assert.match((await x.box()).lastError, /"text"/);
  // 줄 하나의 본문만 이상하면 그 줄을 건너뛰고 말해 준다. 뒤의 줄은 그대로 가져온다
  n.page = (p) => (/반쪽/.test(p.text) ? { ...p, text: p.text.replace(/<\/content>/g, '') } : p);
  const half = n.add(d, { '할 일': '반쪽' }, '글', old());
  row.trash = true;
  const next = n.add(d, { '할 일': '뒤의 일' }, '글', old());
  assert.deepEqual((await x.check()).json, { taken: 1, early: 0 });
  assert.match((await x.box()).lastError, /건너뛴 줄이 있어: 반쪽.*"content"/);
  assert.deepEqual([(await x.box()).items.map((i) => i.title), next.v['상태']], [['뒤의 일'], '받음']);
  const read = n.calls.length;
  await x.check();
  assert.ok(!n.calls.slice(read).some((c) => c.name === 'notion-fetch' && c.a.id === half.id), '고치지 않았으면 바로 또 읽지 않는다');
  assert.match((await x.box()).lastError, /반쪽/);
  n.page = (p) => p;
  half.edited = new Date(Date.now() - 300_000).toISOString();
  assert.equal((await x.check()).json.taken, 1);
  assert.equal((await x.box()).lastError, '');
  row.trash = false;
  // 고친 때를 페이지에서 읽는 길도 "아직 적는 중"을 지킨다
  n.page = (p) => p;
  n.shape = ({ '고친 때': _, ...r }) => r;
  row.edited = new Date().toISOString();
  assert.deepEqual((await x.check()).json, { taken: 0, early: 1 });
  m.now = () => Date.now() + SETTLE_MS + 1000;
  assert.deepEqual((await x.check()).json, { taken: 1, early: 0 });
});

test('고친 때를 읽으려던 줄 하나를 못 가져와도 그 줄만 건너뛰고 말해 준다', async () => {
  const x = await boot(), { n } = x, d = n.box();
  const odd = n.add(d, { '할 일': '이상한 줄' }, '글', old());
  n.add(d, { '할 일': '멀쩡한 일' }, '글', old());
  n.shape = ({ '고친 때': at, ...r }, row) => (row === odd ? r : { ...r, '고친 때': at });
  let error = { code: 'object_not_found', message: 'x' };
  n.fail = (name, a) => (error && name === 'notion-fetch' && a.id === odd.id ? { error } : null);
  assert.deepEqual((await x.check()).json, { taken: 1, early: 0 });
  let v = await x.box();
  assert.deepEqual(v.items.map((i) => i.title), ['멀쩡한 일']);
  assert.match(v.lastError, /건너뛴 줄이 있어: 이상한 줄/);
  // 한 줄의 문제가 아니면(한도·서버 오류) 전처럼 멈춘다
  x.m.now = () => Date.now() + HOUR + 1000;
  error = { code: 'service_unavailable', message: 'x' };
  assert.equal((await x.check()).status, 502);
  // 다시 읽히면 가져온다
  error = null;
  assert.equal((await x.check()).json.taken, 1);
  v = await x.box();
  assert.deepEqual([v.items.length, v.lastError], [2, '']);
});

test('페이지에 고친 때가 없는 줄이 있어도 그 줄만 건너뛰고 뒤의 줄은 가져온다', async () => {
  const x = await boot(), { n } = x, d = n.box();
  const odd = n.add(d, { '할 일': '때 없는 줄' }, '글', old());
  n.add(d, { '할 일': '멀쩡한 일' }, '글', old());
  n.shape = ({ '고친 때': at, ...r }, row) => (row === odd ? r : { ...r, '고친 때': at });
  n.page = ({ page_last_edited_at: at, ...p }, row) => (row === odd ? p : { ...p, page_last_edited_at: at });
  assert.deepEqual((await x.check()).json, { taken: 1, early: 0 });
  const v = await x.box();
  assert.deepEqual(v.items.map((i) => i.title), ['멀쩡한 일']);
  assert.match(v.lastError, /건너뛴 줄이 있어: 때 없는 줄.*"page_last_edited_at"/);
});

test('고친 때를 못 읽은 줄은 본문이 읽혀도 가져오지 않는다. 다시 읽혔을 때 아직 적는 중이면 미룬다', async () => {
  const x = await boot(), { n, m } = x, row = n.add(n.box(), { '할 일': '적는 중' }, '반만');
  n.shape = ({ '고친 때': _, ...r }) => r;
  let once = true;
  n.fail = (name, a) => { if (!once || name !== 'notion-fetch' || a.id !== row.id) return null; once = false; return { error: { code: 'object_not_found', message: 'x' } }; };
  assert.deepEqual((await x.check()).json, { taken: 0, early: 0 });
  assert.equal(once, false);
  m.now = () => Date.now() + HOUR + 1000;
  row.edited = new Date(m.now()).toISOString();
  assert.deepEqual((await x.check()).json, { taken: 0, early: 1 });
});

test('고친 때를 못 읽은 줄은 저절로 하는 확인에서는 한 시간 안에 다시 부르지 않고, 칸이 바뀌면 바로 다시 본다', async () => {
  const x = await boot(), { n, m } = x, row = n.add(n.box(), { '할 일': '이상한 줄' }, '글', old());
  n.shape = ({ '고친 때': _, ...r }) => r;
  n.fail = (name, a) => (name === 'notion-fetch' && a.id === row.id ? { error: { code: 'object_not_found', message: 'x' } } : null);
  const auto = () => m.check({ auto: true });
  const reads = () => n.calls.filter((c) => c.name === 'notion-fetch' && c.a.id === row.id).length;
  await auto();
  await auto();
  assert.equal(reads(), 1);
  assert.match((await x.box()).lastError, /건너뛴 줄이 있어: 이상한 줄/, '부르지 않아도 계속 말해 준다');
  row.v['할 일'] = '고친 줄';
  await auto();
  assert.equal(reads(), 2);
  await auto();
  assert.equal(reads(), 2);
  m.now = () => Date.now() + HOUR + 1000;
  n.fail = null;
  assert.equal((await auto()).taken, 1);
});

test('사용자가 누른 지금 확인은 고친 때를 못 읽은 줄을 쉬지 않고 바로 다시 본다. 시계가 하는 확인은 쉰다', async () => {
  const x = await boot(), { n, m } = x, row = n.add(n.box(), { '할 일': '이상한 줄' }, '글', old());
  n.shape = ({ '고친 때': _, ...r }) => r;
  n.fail = (name, a) => (name === 'notion-fetch' && a.id === row.id ? { error: { code: 'object_not_found', message: 'x' } } : null);
  const reads = () => n.calls.filter((c) => c.name === 'notion-fetch' && c.a.id === row.id).length;
  assert.deepEqual((await x.check()).json, { taken: 0, early: 0 });
  n.fail = null;
  row.md = '고친 본문';
  m.now = () => Date.now() + 6 * 60_000; // 확인 간격이 지났다
  m.tick();
  assert.ok(m.checking, '시계가 확인을 시작했다');
  assert.deepEqual(await m.checking, { taken: 0, early: 0 });
  assert.equal(reads(), 1, '시계의 확인은 다시 부르지 않는다');
  assert.deepEqual((await x.check()).json, { taken: 1, early: 0 });
  const v = await x.box();
  assert.deepEqual([v.items[0].text, v.lastError], ['고친 본문', '']);
});

test('페이지 답이 너무 큰 줄이 있어도 그 줄만 건너뛰고 이름을 말해 준다. 뒤의 줄은 가져온다', async () => {
  const huge = 'x'.repeat(4 * 1024 * 1024 + 1);
  for (const dated of [true, false]) {
    const x = await boot(), { n } = x, d = n.box(), row = n.add(d, { '할 일': '아주 긴 줄' }, huge, old());
    n.add(d, { '할 일': '멀쩡한 일' }, '글', old());
    if (!dated) n.shape = ({ '고친 때': _, ...r }) => r;
    assert.deepEqual((await x.check()).json, { taken: 1, early: 0 }, `고친 때 칸 ${dated}`);
    const v = await x.box();
    assert.deepEqual(v.items.map((i) => i.title), ['멀쩡한 일']);
    assert.match(v.lastError, /건너뛴 줄이 있어: 아주 긴 줄.*노션의 답을 읽지 못했어/);
    n.write(row, {});
    Object.assign(row, { md: '줄인 글', edited: new Date(Date.now() - 3 * 60_000).toISOString() });
    assert.equal((await x.check()).json.taken, 1, '줄이면 다시 가져온다');
    assert.equal((await x.box()).lastError, '');
  }
  // 토큰으로 연결한 우체통도 같다
  const n = fakeNotion(), x = await boot({ n, on: false });
  assert.equal((await x.t.api('POST', '/api/mailbox/connect', { token: TOKEN, page: PAGE })).status, 200);
  n.add(n.dbs[0], { '할 일': { title: [{ text: { content: '아주 긴 줄' } }] } }).markdown = huge;
  n.add(n.dbs[0], { '할 일': { title: [{ text: { content: '멀쩡한 일' } }] } });
  x.m.now = () => Date.now() + 10 * 60_000;
  assert.deepEqual((await x.check()).json, { taken: 1, early: 0 });
  assert.match((await x.box()).lastError, /건너뛴 줄이 있어: 아주 긴 줄/);
});

test('상태 칸의 이름을 바꿨으면 모든 줄을 새 일로 읽지 않고 멈춘다. 앱이 쓰던 보기를 지웠으면 다시 만든다', async () => {
  const x = await boot(), { n } = x, d = n.box();
  n.add(d, { '할 일': '앞의 일', 상태: '끝' }, '글', old());
  n.add(d, { '할 일': '일' }, '글', old());
  await x.check();
  assert.equal((await x.box()).items.length, 1);
  const v = [...n.views].find(([, y]) => y.want)[0];
  d.renamed = { 상태: '진행' };
  n.add(d, { '할 일': '둘째' }, '글', old());
  x.m.now = () => Date.now() + 6 * 60_000; // 기억해 둔 칸 이름이 지난 뒤
  assert.match((await x.check()).json.error, /칸 이름을 바꿨다면/);
  assert.equal((await x.box()).items.length, 1);
  delete d.renamed;
  x.m.now = () => Date.now() + 2 * HOUR;
  n.views.delete(v);
  assert.match((await x.check()).json.error, /찾지 못했어/);
  assert.equal((await x.check()).json.taken, 1);
  n.views.delete([...n.views].find(([, y]) => y.want)[0]);
  await x.check();
  const made = n.calls.filter((c) => c.name === 'notion-create-view').length;
  assert.match((await x.check()).json.error, /조금 뒤에/);
  assert.equal(n.calls.filter((c) => c.name === 'notion-create-view').length, made, '보기를 쌓지 않는다');
});

test('앱이 만든 페이지·표와 그 표의 줄이 아니면 노션을 부르기 전에 거절한다', async () => {
  const x = await boot(), { n, m } = x, s = m.box().login;
  const mine = n.add(n.box(), { '할 일': '일' }, '글', old());
  await x.check();
  const before = n.calls.length, other = hex(7);
  for (const [method, p, body] of [['GET', `/pages/${other}`], ['GET', `/pages/${other}/markdown`], ['PATCH', `/pages/${other}`, { properties: {} }], ['PATCH', `/blocks/${other}/children`, { children: [] }], ['GET', `/databases/${other}`], ['POST', `/data_sources/${other}/query`, {}],
    ['POST', '/pages', { parent: { data_source_id: other }, properties: {}, children: [] }], ['POST', '/databases', { parent: { page_id: other }, title: [], initial_data_source: { properties: {} } }], ['GET', `/blocks/${other}`], ['DELETE', `/pages/${mine.id}`]]) {
    await assert.rejects(m.login.call(s, method, p, body), /건드리지 않았어/, `${method} ${p}`);
  }
  assert.equal(n.calls.length, before);
  // 줄을 다른 표로 옮겼으면 그 줄도 더는 우리 것이 아니다
  mine.db = { ...n.box(), source: hex(8) };
  const { db } = mine;
  const wrote = () => n.calls.filter((c) => c.name === 'notion-update-page').length, was = wrote(), md = mine.md;
  // 표 밖의 보통 페이지로 옮겨도(표 주소가 아예 없다) 같다. 읽기뿐 아니라 쓰기도 하지 않는다
  for (const outside of [false, true]) {
    n.page = (p) => (outside ? { ...p, text: p.text.replace(/<parent-data-source[^>]*>/, '') } : p);
    mine.db = outside ? db : { ...db, source: hex(8) };
    m.login.last = null;
    for (const [method, p, body] of [['GET', `/pages/${mine.id}`], ['GET', `/pages/${mine.id}/markdown`], ['PATCH', `/pages/${mine.id}`, { properties: { 상태: { select: { name: '끝' } } } }], ['PATCH', `/blocks/${mine.id}/children`, { children: [] }]]) await assert.rejects(m.login.call(s, method, p, body), /건드리지 않았어/, p);
  }
  assert.deepEqual([wrote(), mine.md], [was, md]);
});

test('표를 못 만들면 로그인은 그대로 두고 까닭을 말한다. 다시 누르면 브라우저 없이 이어서 만든다', async () => {
  const x = await boot({ on: false }), { t, n } = x;
  n.fail = (name) => (name === 'notion-create-database' ? { error: { code: 'service_unavailable' } } : null);
  assert.equal((await x.signIn()).status, 200);
  let v = await x.until((b) => b.signin.half && !b.signin.step && b.signin.error, '표 만들기 실패');
  assert.equal(v.connected, false);
  assert.equal((await x.begin()).status, 502);
  n.fail = null;
  assert.deepEqual((await x.begin()).json, { url: '' });
  v = await x.box();
  assert.deepEqual([v.connected, v.signin.half, v.signin.error], [true, false, '']);
  assert.equal(n.pages.size, 1, '페이지를 또 만들지 않는다');
  assert.equal(n.grants.length, 1);

  // 만들다 만 로그인을 그만두면 노션에도 풀어 달라고 한다
  const y = await boot({ on: false });
  y.n.fail = (name) => (name === 'notion-create-pages' ? new Response('', { status: 500 }) : null);
  await y.signIn();
  await y.until((b) => b.signin.error, '페이지 만들기 실패');
  assert.equal((await y.t.api('DELETE', '/api/mailbox/login')).json.signin.half, false);
  await y.t.waitFor(() => y.n.revoked.length === 1, 15000, '풀기');
  assert.equal(y.file().half, undefined);
  // 토큰으로 직접 연결하는 길은 그대로 있다(가짜 서버는 노션 API 를 모르니 부르는 곳만 본다)
  assert.equal((await t.api('POST', '/api/mailbox/connect', { token: TOKEN, page: PAGE })).status, 409);
});

test('표를 못 만든 로그인을 둔 채 토큰으로 연결하면 그 로그인을 한 번만 푼다. 연결하는 사이에 그만둬도 같다', async () => {
  for (const quit of [false, true]) {
    const x = await boot({ on: false }), { n, t, m } = x, real = m.fetchFn;
    n.fail = (name) => (name === 'notion-create-database' ? { error: { code: 'service_unavailable' } } : null);
    await x.signIn();
    await x.until((b) => b.signin.half && !b.signin.step && b.signin.error, '표 만들기 실패');
    let open, asked = false;
    const gate = new Promise((ok) => { open = ok; });
    m.fetchFn = async (url, init) => {
      if (!String(url).startsWith('https://api.notion.com/')) return real(url, init);
      asked = true;
      await gate;
      return Response.json({ id: hex(1), data_sources: [{ id: hex(2) }] });
    };
    const link = t.api('POST', '/api/mailbox/connect', { token: TOKEN, page: PAGE });
    await t.waitFor(() => asked, 15000, '토큰 연결');
    if (quit) assert.equal((await t.api('DELETE', '/api/mailbox/login')).json.signin.half, false);
    open();
    assert.equal((await link).status, 200);
    await t.waitFor(() => n.revoked.length > 0, 15000, '풀기');
    const v = await x.box();
    assert.deepEqual([v.connected, !!v.login, v.signin.half], [true, false, false]);
    assert.deepEqual(n.revoked, [n.grants[0].refresh], `그만두기 ${quit}`);
    assert.equal(x.file().half, undefined);
  }
});

test('끊으면 토큰을 지우고 노션에도 풀어 달라고 한다. 못 풀어도 앱에서는 지운다', async () => {
  const x = await boot(), { t, n } = x, refresh = n.grants[0].refresh;
  assert.equal((await t.api('DELETE', '/api/mailbox')).json.connected, false);
  await t.waitFor(() => n.revoked.includes(refresh), 15000, '풀기');
  const raw = JSON.stringify(x.file());
  for (const s of [refresh, n.grants[0].access, n.grants[0].client]) assert.ok(!raw.includes(s));
  assert.equal(n.dbs.length, 1, '노션의 표는 그대로');

  const y = await boot();
  y.n.fn = null;
  y.m.fetchFn = async () => { throw new Error('끊김'); };
  assert.equal((await y.t.api('DELETE', '/api/mailbox')).json.connected, false);
  assert.equal(y.file().box, null);

  // 토큰을 바꾸는 사이에 끊었다: 새로 받은 토큰도 남기지 않고 푼다
  const z = await boot();
  let open;
  const gate = new Promise((ok) => { open = ok; });
  z.m.now = () => Date.now() + z.n.ttl * 1000 + HOUR;
  z.n.token = () => gate;
  const late = z.m.request('GET', `/databases/${z.n.box().id}`);
  await z.t.waitFor(() => z.n.http.filter((h) => h.url.endsWith('/token')).length === 2, 15000, '바꾸기');
  await z.t.api('DELETE', '/api/mailbox');
  open(null);
  await assert.rejects(late, /다시 로그인해줘/);
  await z.t.waitFor(() => z.n.revoked.includes(z.n.grants[0].refresh), 15000, '새 토큰 풀기');
  assert.equal(z.file().box, null);
});

test('긴 답을 나눠 보내는 사이에 끊으면 남은 조각은 밖으로 나가지 않는다', async () => {
  const n = fakeLogin(), fn = n.fn, sent = [];
  let cut = null;
  n.fn = async (u, i) => { sent.push(String(u)); const r = await fn(u, i); if (cut && String(i?.body).includes('insert_content')) { const go = cut; cut = null; await go(); } return r; };
  const x = await boot({ n }), { t, m } = x;
  n.add(n.box(), { '할 일': '긴 답' }, '본문', old());
  assert.equal((await x.check()).status, 200);
  const it = m.d.items[0];
  Object.assign(it, { status: 'done', sent: 0, answer: Array.from({ length: 150 }, (_, k) => `문단 ${k}`).join('\n\n'), sendError: 'x' });
  let from = 0;
  cut = async () => { assert.equal((await t.api('DELETE', '/api/mailbox')).json.connected, false); from = sent.length; };
  await t.api('POST', `/api/mailbox/items/${it.id}/resend`);
  assert.equal(cut, null, '첫 조각은 갔다');
  await t.waitFor(() => n.revoked.length, 15000, '풀기');
  assert.deepEqual(sent.slice(from).filter((u) => !/revoke/.test(u)), [], '끊은 뒤에는 로그인을 푸는 요청만 나간다');
});

test('다시 켜도 로그인과 표가 이어진다', async () => {
  const x = await boot(), { n } = x;
  const row = n.add(n.box(), { '할 일': '일' }, '글', old());
  await x.check();
  const home = path.join(x.t.root, 'again');
  fs.cpSync(path.join(x.t.app.dirs.home, 'mailbox'), path.join(home, 'mailbox'), { recursive: true });
  const y = await boot({ n, on: false, home });
  const v = await y.box();
  assert.deepEqual([v.connected, v.login, v.items.length], [true, true, 1]);
  assert.equal((await y.t.api('POST', `/api/mailbox/items/${v.items[0].id}/skip`)).status, 200);
  await y.t.waitFor(() => row.v['상태'] === '건너뜀', 15000, '표시');
  assert.equal(n.grants.length, 1);
});

test('노션이 앱 번호를 잊은 뒤에 다시 켜도 연결과 온 일이 남고, 다시 로그인하면 이어진다', async () => {
  const x = await boot(), { n } = x;
  n.add(n.box(), { '할 일': '일' }, '글', old());
  await x.check();
  n.token = () => new Response(JSON.stringify({ error: 'invalid_client' }), { status: 401 });
  x.m.box().login.until = Date.now() - 1;
  await x.check();
  assert.equal(x.file().box.login.client, '');
  n.token = null;
  const home = path.join(x.t.root, 'again');
  fs.cpSync(path.join(x.t.app.dirs.home, 'mailbox'), path.join(home, 'mailbox'), { recursive: true });
  const y = await boot({ n, on: false, home });
  let v = await y.box();
  assert.deepEqual([v.connected, v.out, v.items.length], [true, true, 1]);
  assert.equal((await y.signIn()).status, 200);
  v = await y.box();
  assert.deepEqual([v.out, v.items.length, n.dbs.length], [false, 1, 1], '표를 또 만들지 않는다');
});

test('시험 실행에서는 로그인도 바깥에 닿지 않는다', async () => {
  const l = new NotionLogin({ fetchFn: defaultFetch, now: () => Date.now(), keep: () => true, rowOf: () => '' });
  await assert.rejects(l.open('http://127.0.0.1:1/notion/callback'), /연결하지 못했어/);
});

// ── 폰 비서(결정 0059)를 같은 로그인으로 ──
async function desk() {
  const n = fakeLogin(), x = await deskBoot({ n, first: false });
  await addMockTeam(x.t.api);
  x.quick();
  x.t.app.mailbox.login.pause = async () => {};
  const { url } = (await x.t.api('POST', '/api/mailbox/login')).json;
  assert.equal((await fetch(n.consent(url))).status, 200);
  await x.t.waitFor(() => x.t.app.mailbox.box(), 15000, '연결');
  return x;
}

test('비서에게 맡기기: 부탁함을 같은 페이지에 만들고, 답을 받으면 첫 답이 왔다고 표시한다', async () => {
  const x = await desk(), { t, n } = x;
  const view = async () => (await t.api('GET', '/api/mailbox')).json.desk;
  const a = await x.hire();
  assert.equal(n.desk().cols['비서'].type, 'RICH_TEXT');
  assert.deepEqual((await view()).heard, {});
  const id = await x.talk(a.id, '토요일 카페 찾아 줘');
  const r = await x.row();
  assert.deepEqual([r.v['할 일'], r.v['비서'], r.v['상태']], ['토요일 카페 찾아 줘', '피클', '부탁']);
  assert.match(r.md, /^## 부탁\n토요일 카페 찾아 줘\n---\n[\s\S]+\n### ▼ 답은 이 줄 아래에 적어 줘 \([0-9a-f]{8}\)$/);
  n.write(r, { 상태: DOING });
  await x.shows(id, '피클이 하는 중');
  assert.deepEqual((await view()).heard, {}, '읽기만 한 것은 답이 아니다');
  r.below = '연남동 세 곳을 찾았어.\n둘째 줄';
  n.write(r, { 상태: DONE });
  await x.ended(id);
  assert.equal(x.reply(id).text, '연남동 세 곳을 찾았어.\n둘째 줄');
  assert.deepEqual(Object.keys((await view()).heard), ['피클']);

  // 직접 적은 이름도 적힌다. 못 했다는 답도 답이다
  const b = await x.hire('내 비서');
  const id2 = await x.talk(b.id, '예약 알아봐 줘');
  const r2 = await x.row(1);
  assert.equal(r2.v['비서'], '내 비서');
  n.write(r2, { 상태: FAILED, 답: '전화만 받는대' });
  await x.ended(id2);
  assert.match(x.reply(id2).text, /전화만 받는대/);
  assert.deepEqual(Object.keys((await view()).heard).sort(), ['내 비서', '피클'].sort());
});

test('비서에게 맡기기: 중지하면 취소로 바꾸고, 갔는지 모르는 부탁은 표에서 찾고, 표를 지웠으면 새로 만든다', async () => {
  const x = await desk(), { t, n } = x, a = await x.hire();
  const id = await x.talk(a.id, '첫 부탁');
  const r = await x.row();
  await x.shows(id, '피클이 읽기를 기다리는 중');
  assert.equal((await t.api('POST', `/api/sessions/${id}/control`, { action: 'stop' })).status, 200);
  await t.waitFor(() => r.v['상태'] === CANCEL, 15000, '취소');

  // 줄은 만들어졌는데 답을 못 받았다: 또 적지 않고 줄 코드로 찾는다
  let once = true;
  const fn = n.fn;
  t.app.mailbox.fetchFn = async (url, init) => { const y = await fn(url, init); if (once && /"notion-create-pages"/.test(init?.body || '')) { once = false; throw new Error('끊김'); } return y; };
  const id2 = await x.talk(a.id, '둘째 부탁');
  const r2 = await x.row(1);
  await x.shows(id2, '피클이 읽기를 기다리는 중');
  assert.equal(n.asks().length, 2);
  n.write(r2, { 상태: DONE, 답: '했어' });
  await x.ended(id2);
  assert.equal(x.reply(id2).text, '했어');

  const lost = n.desk();
  lost.trash = true;
  const id3 = await x.talk(a.id, '셋째 부탁');
  const r3 = await x.row(2);
  assert.notEqual(r3.db, lost);
  assert.deepEqual((await t.api('GET', '/api/mailbox')).json.desk.heard, {}, '새 표에서는 아직 답이 없다');
  n.write(r3, { 상태: DONE, 답: '이것도 했어' });
  await x.ended(id3);
  assert.equal(x.reply(id3).text, '이것도 했어');
});

test('비서에게 맡기기: 로그인이 풀린 채 기다릴 시간이 지나도 끝내지 않고, 다시 로그인하면 그 사이의 답을 받는다', async () => {
  const x = await desk(), { t, n } = x, a = await x.hire();
  const id = await x.talk(a.id, '부탁');
  const r = await x.row();
  await x.shows(id, '피클이 읽기를 기다리는 중');
  n.grants[0].dead = true;
  await t.waitFor(() => /다시 로그인해줘/.test(x.desk.error), 15000, '로그인 풀림');
  n.write(r, { 상태: DONE, 답: '했어' });
  const m = t.app.mailbox, request = m.request.bind(m), sent = n.http.length;
  let looks = 0;
  x.desk.now = () => Date.now() + 2 * HOUR; // 기다릴 시간(60분)이 지났다
  m.request = (...a) => { looks++; return request(...a); };
  await t.waitFor(() => looks > 3, 15000, '시간이 지난 뒤에도 보기');
  assert.equal(n.http.length, sent, '노션은 부르지 않는다');
  assert.ok(t.app.orch.ctx.has(id), '아직 기다린다');
  const { url } = (await t.api('POST', '/api/mailbox/login')).json;
  assert.equal((await fetch(n.consent(url))).status, 200);
  await x.ended(id);
  assert.equal(x.reply(id).text, '했어');
});

test('비서에게 맡기기: 답 칸의 이름을 바꾸면 빈 답으로 끝내지 않고 이름을 되돌려 달라고 한다', async () => {
  const x = await desk(), { t, n } = x, a = await x.hire();
  const id = await x.talk(a.id, '부탁');
  const r = await x.row();
  await x.shows(id, '피클이 읽기를 기다리는 중');
  n.desk().renamed = { 답: '결과' };
  t.app.mailbox.now = () => Date.now() + 6 * 60_000;
  await t.waitFor(() => /칸 이름이 바뀌었어/.test(x.desk.error), 15000, '칸 이름');
  delete n.desk().renamed;
  n.write(r, { 상태: DONE, 답: '했어' });
  await x.ended(id);
  assert.equal(x.reply(id).text, '했어');
});
