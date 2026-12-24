// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 노션 우체통(결정 0058): 가짜 노션(메모리)과 가상 AI 로 연결 → 가져오기 → 시작 → 답 쓰기를 본다. 바깥 접속 0, AI 사용량 0
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestApp, addMockTeam, MOCK } from './helpers.js';
import { projectKey } from '../server/memory.js';
import { pageIdOf, toBlocks, answerOf, Mailbox, AUTO_DAY } from '../server/mailbox.js';

const PAGE = '0123456789abcdef0123456789abcdef';
const TOKEN = 'ntn_test_0123456789abcdefghijkl';
const hex = (n) => String(n).padStart(32, 'a');
const OLD = () => new Date(Date.now() - 10 * 60_000).toISOString();

// 메모리 노션: 앱이 쓰는 요청 다섯 가지만 안다. fail: (method, path, body) → { status, body, headers } | Error | null
function fakeNotion() {
  const n = { calls: [], rows: new Map(), fail: null, db: null };
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });
  n.add = (id, title, body = '', extra = {}) => { n.rows.set(id, { id, title, body, status: null, answer: '', blocks: [], edited: OLD(), created: OLD(), ...extra }); return n.rows.get(id); };
  n.fn = async (url, init) => {
    const u = new URL(url), p = u.pathname.replace('/v1', ''), b = init.body ? JSON.parse(init.body) : null;
    n.calls.push({ method: init.method, p, b, headers: init.headers, url });
    const f = n.fail?.(init.method, p, b);
    if (f instanceof Error) throw f;
    if (f) return json(f.status, f.body || { object: 'error', status: f.status, code: 'x', message: 'x' }, f.headers);
    if (init.headers.Authorization !== `Bearer ${TOKEN}`) return json(401, { object: 'error', code: 'unauthorized' });
    if (init.method === 'POST' && p === '/databases') { n.db = b; return json(200, { object: 'database', id: hex(1), url: `https://www.notion.so/${hex(1)}`, data_sources: [{ id: hex(2), name: 'x' }] }); }
    if (init.method === 'POST' && p === `/data_sources/${hex(2)}/query`) {
      const [empty, eq] = b.filter.or;
      const list = [...n.rows.values()].filter((r) => (empty.select.is_empty && !r.status) || r.status === eq.select.equals);
      const at = Number(b.start_cursor) || 0, end = at + b.page_size;
      return json(200, { object: 'list', has_more: list.length > end, next_cursor: list.length > end ? String(end) : null, results: list.slice(at, end).map((r) => ({ object: 'page', id: r.id, url: `https://www.notion.so/${r.id}`, created_time: r.created, last_edited_time: r.edited, in_trash: false, properties: { 할일: { type: 'title', title: r.title ? [{ plain_text: r.title }] : [] } } })) });
    }
    let m = /^\/pages\/([0-9a-f]+)\/markdown$/.exec(p);
    if (m && init.method === 'GET') return json(200, { object: 'page_markdown', id: m[1], markdown: n.rows.get(m[1]).body, truncated: false, unknown_block_ids: [] });
    m = /^\/pages\/([0-9a-f]+)$/.exec(p);
    if (m && init.method === 'PATCH') {
      const r = n.rows.get(m[1]);
      for (const v of Object.values(b.properties)) { if (v.select) r.status = v.select.name; if (v.rich_text) r.answer = v.rich_text[0].text.content; }
      return json(200, { object: 'page', id: r.id });
    }
    m = /^\/blocks\/([0-9a-f]+)\/children$/.exec(p);
    if (m && init.method === 'PATCH') { n.rows.get(m[1]).blocks.push(...b.children); return json(200, { object: 'list', results: [] }); }
    return json(404, { object: 'error', code: 'object_not_found' });
  };
  return n;
}

const apps = [];
async function boot() {
  const n = fakeNotion();
  const t = await startTestApp({ mailFetch: n.fn });
  apps.push(t);
  await addMockTeam(t.api);
  t.app.mailbox.start(); // 시험 앱은 예약 시계를 켜지 않는다: 우체통만 맡긴다
  t.app.mailbox.now = () => Date.now();
  const on = async (extra = {}) => {
    const r = await t.api('POST', '/api/mailbox/connect', { token: TOKEN, page: `https://www.notion.so/Mail-${PAGE}?pvs=4` });
    assert.equal(r.status, 200, r.text);
    const s = await t.api('PUT', '/api/mailbox', { teamId: null, agentId: MOCK.researcher, cwd: '', start: 'ask', minutes: 5, enabled: true, ...extra });
    assert.equal(s.status, 200, s.text);
    return s.json;
  };
  const box = async () => (await t.api('GET', '/api/mailbox')).json;
  const check = () => t.api('POST', '/api/mailbox/check');
  const until = (pred, what) => t.waitFor(async () => pred(await box()), 15000, what);
  return { t, n, on, box, check, until };
}
after(async () => { for (const t of apps) { try { await t.close(); } catch { /* 윈도우 파일 잠금 */ } } });

test('노션 링크에서 페이지 번호 뽑기: 제목이 붙은 주소·하이픈·겹쳐 연 페이지, 노션이 아니면 거절', () => {
  const dash = `${PAGE.slice(0, 8)}-${PAGE.slice(8, 12)}-${PAGE.slice(12, 16)}-${PAGE.slice(16, 20)}-${PAGE.slice(20)}`;
  for (const x of [`https://www.notion.so/ws/Cafe-face-${PAGE}?pvs=4`, `https://app.notion.com/p/${PAGE}`, `https://www.notion.so/${hex(9)}?v=${hex(8)}&p=${PAGE}`, PAGE, dash, ` https://x.notion.site/${dash}/ `]) assert.equal(pageIdOf(x), PAGE, x);
  for (const x of ['', 'https://example.test/' + PAGE, 'https://notion.so.example.test/' + PAGE, 'https://www.notion.so/그냥', 'file:///' + PAGE, '../pages/x']) assert.equal(pageIdOf(x), '', x);
});

test('답 글을 노션 블록으로: 제목·목록·코드만 살리고, 긴 글은 2000자 안으로 자른다', () => {
  const b = toBlocks('# 결과\n\n첫 **줄**\n둘째 줄\n\n- 하나\n2. 둘\n```js\nconst a = `1`;\n```\n끝');
  assert.deepEqual(b.map((x) => x.type), ['heading_2', 'paragraph', 'bulleted_list_item', 'bulleted_list_item', 'code', 'paragraph']);
  assert.equal(b[1].paragraph.rich_text[0].text.content, '첫 줄\n둘째 줄');
  assert.equal(b[4].code.rich_text[0].text.content, 'const a = `1`;');
  const long = toBlocks('가'.repeat(5000))[0].paragraph.rich_text;
  assert.ok(long.length === 3 && long.every((x) => x.text.content.length <= 2000));
  assert.deepEqual(toBlocks(''), []);
});

test('답 고르기: 마지막 단계의 끝난 답만, 여럿이면 이름을 붙인다', () => {
  const m = (agentId, stageIndex, text, status = 'done', runId = 'r') => ({ role: 'agent', agentId, stageIndex, text, status, runId });
  const s = { messages: [m('a', 0, '앞'), m('b', 1, '옛것'), m('b', 1, '새것'), m('c', 1, '오류', 'error'), m('z', 2, '다른 실행', 'done', 'q')] };
  assert.equal(answerOf(s, { id: 'r' }), '새것');
  s.messages.push(m('c', 1, '하나 더'));
  assert.equal(answerOf(s, { id: 'r' }, (id) => id.toUpperCase()), '## B\n\n새것\n\n## C\n\n하나 더');
  assert.equal(answerOf({ messages: [] }, { id: 'r' }), '');
});

test('연결 → 가져오기 → 읽고 시작 → 답이 노션 줄에 적힌다. 토큰은 화면 응답·설정에 안 나온다', async () => {
  const { t, n, on, box, check, until } = await boot();
  assert.equal((await box()).connected, false);
  const v = await on();
  assert.equal(v.connected, true);
  const c = n.calls[0];
  assert.deepEqual([c.method, c.p, c.b.parent.page_id, c.headers['Notion-Version'], new URL(c.url).origin], ['POST', '/databases', PAGE, '2026-12-01', 'https://api.notion.com']);
  assert.equal(Object.values(n.db.initial_data_source.properties).filter((x) => x.select)[0].select.options.length, 7);
  for (const p of ['/api/mailbox', '/api/bootstrap', '/api/settings']) assert.ok(!(await t.api('GET', p)).text.includes(TOKEN), `${p} 에 토큰 없음`);
  assert.ok(!JSON.stringify(t.events).includes(TOKEN), '이벤트에 토큰 없음');

  const row = n.add(hex(10), '대전 날씨 찾기', '내일 오후만\u200b 알려줘');
  const r = await check();
  assert.deepEqual(r.json, { taken: 1, early: 0 });
  const x = (await box()).items[0];
  assert.deepEqual([x.title, x.status, x.text], ['대전 날씨 찾기', 'new', '내일 오후만⟨U+200B⟩ 알려줘']);
  assert.equal(row.status, '받음');
  assert.equal(t.app.store.listSessions().length, 0, '누르기 전에는 아무 일도 시작하지 않는다');

  const st = await t.api('POST', `/api/mailbox/items/${x.id}/start`);
  assert.equal(st.status, 200, st.text);
  await until((m) => m.items[0].status === 'done' && !m.items[0].sendError && row.status === '끝', '답 쓰기');
  const s = t.app.store.getSession(st.json.sessionId);
  assert.ok(!s.agentOverride && !s.scheduleId, '읽고 시작한 일은 에이전트의 원래 권한');
  assert.ok(s.messages[0].text.startsWith('📮 대전 날씨 찾기\n\n'));
  assert.match(s.messages[0].text, /<<<mail-[0-9a-f]{8}\n대전 날씨 찾기\n\n내일 오후만/);
  assert.ok(row.answer.length > 0 && row.blocks.length >= 2);
  assert.equal(row.blocks[0].heading_2.rich_text[0].text.content, '오피스 크루의 답');
  assert.equal((await t.api('POST', `/api/mailbox/items/${x.id}/start`)).status, 409, '끝난 일은 다시 시작하지 않는다');

  // 사용자가 노션에서 상태를 비워도 같은 줄을 두 번 하지 않고 표시만 되돌린다
  row.status = null;
  assert.deepEqual((await check()).json, { taken: 0, early: 0 });
  assert.equal(row.status, '끝');
  assert.equal(row.blocks.filter((b) => b.type === 'heading_2' && b.heading_2.rich_text[0].text.content === '오피스 크루의 답').length, 1);
});

test('저절로 시작: 읽기 전용·커넥터 없이 하나씩, 하루 상한까지만, 프로젝트 기억에 안 넣는다', async () => {
  const { t, n, on, box, check, until } = await boot();
  t.app.store.settings.memory = true;
  const cwd = path.join(t.app.dirs.home, '..', `${path.basename(t.app.dirs.home)}-mail`);
  fs.mkdirSync(cwd);
  await on({ agentId: MOCK.builder, start: 'auto', cwd });
  n.add(hex(11), '첫 일'); n.add(hex(12), '둘째 일');
  await check();
  await until((m) => m.items.every((x) => x.status === 'done' && x.auto) && m.items.length === 2, '둘 다 끝남');
  const list = (await box()).items.map((x) => t.app.store.getSession(x.sessionId));
  for (const s of list) {
    assert.deepEqual([s.scheduleId, s.agentOverride], ['mailbox', { permission: 'plan', connectors: [] }]);
    assert.ok(!s.messages[0].remembered, '아무도 안 읽은 글은 기억에 넣지 않는다');
  }
  assert.ok(list[0].runs[0].startedAt >= list[1].runs[0].endedAt, '겹치지 않고 하나씩'); // items 는 새 것부터
  const fill = await t.api('POST', '/api/memory/backfill', { key: projectKey(cwd) });
  assert.equal(fill.status, 200, fill.text);
  await t.waitFor(() => !t.app.orch.backfillState().running, 5000, '지난 대화 넣기');
  assert.deepEqual([t.app.orch.backfillState().done, t.app.orch.backfillState().added], [2, 0], '지난 대화 넣기도 건너뛴다');
  fs.rmSync(cwd, { recursive: true, force: true });
  assert.equal((await box()).autoLeft, AUTO_DAY - 2);
  t.app.mailbox.d.auto.n = AUTO_DAY;
  n.add(hex(13), '상한 뒤');
  await check();
  assert.equal((await box()).items[0].status, 'new', '상한을 넘으면 기다린다');
});

test('적는 중인 줄은 미뤘다가 가져오고, 빈 줄은 무시하고, 제목이 없으면 본문 첫 줄을 쓴다', async () => {
  const { t, n, on, box, check } = await boot();
  await on();
  let now = Date.now();
  t.app.mailbox.now = () => now;
  const row = n.add(hex(20), '쓰는 중', '반만', { edited: new Date(now).toISOString() });
  n.add(hex(21), '', ''); n.add(hex(22), '', '제목 없는 일\n자세히');
  assert.deepEqual((await check()).json, { taken: 1, early: 1 });
  assert.equal((await box()).items[0].title, '제목 없는 일');
  now += 70_000;
  assert.deepEqual((await check()).json, { taken: 0, early: 1 }, '노션의 고친 때는 분 단위라 1분으로는 모자란다');
  row.body = '다 적음';
  now += 125_000;
  row.edited = new Date(now - 30_000).toISOString();
  assert.deepEqual((await check()).json, { taken: 0, early: 1 }, '그사이 또 고쳤으면 한 번 더 기다린다');
  now += 125_000;
  assert.deepEqual((await check()).json, { taken: 1, early: 0 });
  assert.equal((await box()).items[0].text, '다 적음');
  const blank = n.calls.filter((c) => c.p === `/pages/${hex(21)}/markdown`).length;
  assert.equal(blank, 1, '빈 줄은 고치기 전까지 다시 읽지 않는다');
});

test('답 쓰기 실패: 갔는지 모르면 저절로 다시 안 보내고 버튼을 주고, 안 간 게 확실하면 다음 확인 때 보낸다', async () => {
  const { t, n, on, box, check, until } = await boot();
  await on();
  const row = n.add(hex(30), '첫 일');
  await check();
  let mode = 'unknown', tries = 0;
  n.fail = (m, p) => { if (!/children$/.test(p) || !mode) return null; tries++; return mode === 'unknown' ? new TypeError('fetch failed') : { status: 429, headers: { 'retry-after': '5' } }; };
  const go = async () => { const x = (await box()).items[0]; await t.api('POST', `/api/mailbox/items/${x.id}/start`); await until((m) => !!m.items[0].sendError, '쓰기 실패'); return x.id; };
  const id = await go();
  assert.equal((await box()).items[0].unsent, true);
  await check();
  assert.equal(tries, 1, '갔는지 모르는 쓰기는 저절로 되풀이하지 않는다');
  mode = '';
  assert.equal((await t.api('POST', `/api/mailbox/items/${id}/resend`)).status, 200);
  assert.equal(row.status, '끝');

  const row2 = n.add(hex(31), '둘째 일');
  await check();
  mode = 'limit';
  await go();
  assert.equal((await check()).status, 429, '쉬라는 동안에는 부르지 않는다');
  mode = '';
  const base = Date.now() + 10_000;
  t.app.mailbox.now = () => base;
  await check();
  assert.equal(row2.status, '끝', '확실히 안 간 쓰기는 다음 확인 때 다시 보낸다');
});

test('멈춤·건너뛰기가 노션에 적히고, 토큰이 틀리면 까닭을 보여 준다', async () => {
  const { t, n, on, box, check, until } = await boot();
  const wrong = await t.api('POST', '/api/mailbox/connect', { token: `${TOKEN}x`, page: PAGE });
  assert.equal(wrong.status, 502);
  assert.match(wrong.json.error, /토큰/);
  assert.ok(!wrong.text.includes(TOKEN));
  for (const b of [{ token: '짧음', page: PAGE }, { token: TOKEN, page: 'https://example.test/' }, {}]) assert.equal((await t.api('POST', '/api/mailbox/connect', b)).status, 400);
  await on();
  assert.equal((await t.api('POST', '/api/mailbox/connect', { token: TOKEN, page: PAGE })).status, 409);
  for (const b of [{ teamId: 'team-nope' }, { agentId: 'nope' }, {}, { agentId: MOCK.researcher, cwd: 'relative' }, { agentId: MOCK.researcher, cwd: t.app.dirs.home }]) assert.equal((await t.api('PUT', '/api/mailbox', b)).status, 400, JSON.stringify(b));
  const a = n.add(hex(40), '건너뛸 일'), b = n.add(hex(41), '지울 일');
  await check();
  const [y, x] = (await box()).items;
  assert.equal((await t.api('POST', `/api/mailbox/items/${x.id}/skip`)).status, 200);
  await t.waitFor(() => a.status === '건너뜀', 5000, '건너뜀 표시');
  t.app.store.settings.mockSpeed = 50; // 지울 틈을 준다
  const st = await t.api('POST', `/api/mailbox/items/${y.id}/start`);
  await t.api('POST', `/api/sessions/${st.json.sessionId}/control`, { action: 'stop' });
  await until((m) => m.items[0].status === 'failed', '멈춤');
  await t.waitFor(() => b.status === '실패' && !!b.answer, 5000, '실패 표시');
  assert.equal((await box()).items[0].error, b.answer);
});

test('보내기 전에 비밀값·메일·홈 경로를 가리고, 다른 앱이 맡고 있으면 거절하고, 연결을 끊으면 토큰이 파일에서 사라진다', async () => {
  const { t, n, on, box } = await boot();
  await on();
  const base = path.resolve('/작업장-시험/기본'); // 홈 밖의 기본 폴더
  t.app.store.settings.defaultCwd = base;
  const mb = t.app.mailbox, row = n.add(hex(50), '답');
  t.app.store.settings.apiKeys = { ...t.app.store.settings.apiKeys, openai: 'plain-secret-value-1234' };
  const s = t.app.store.createSession({ title: 'x', teamId: null, agentId: MOCK.researcher });
  s.messages.push({ id: 'm1', role: 'agent', agentId: MOCK.researcher, runId: 'r1', stageIndex: 0, status: 'done', text: `키 plain-secret-value-1234 토큰 ${TOKEN} 메일 someone@example.test 경로 ${path.join(t.app.dirs.home, 'rooms')} 기본 ${path.join(base, 'a.txt')}` });
  t.app.store.saveSessionNow(s);
  mb.d.items.push({ id: 'mail-x', pageId: hex(50), title: '답', text: '', at: 1, status: 'running', sessionId: s.id, runId: 'r1' });
  t.app.bus.emit('run', { sessionId: s.id, run: { id: 'r1', status: 'done', endedAt: 1 } });
  await t.waitFor(() => row.status === '끝', 5000, '답 쓰기');
  const sent = JSON.stringify([row.answer, row.blocks]);
  for (const bad of ['plain-secret-value-1234', TOKEN, 'someone@example.test', t.app.dirs.home, JSON.stringify(t.app.dirs.home).slice(1, -1), '작업장-시험']) assert.ok(!sent.includes(bad), bad.slice(0, 12));

  mb.owner = false;
  for (const [m, p] of [['POST', '/api/mailbox/check'], ['DELETE', '/api/mailbox'], ['PUT', '/api/mailbox']]) assert.equal((await t.api(m, p, m === 'DELETE' ? undefined : {})).status, 409, p);
  mb.owner = true;
  assert.ok(fs.readFileSync(mb.file, 'utf8').includes(TOKEN));
  assert.equal((await t.api('DELETE', '/api/mailbox')).status, 200);
  assert.ok(!fs.readFileSync(mb.file, 'utf8').includes(TOKEN));
  assert.equal((await box()).connected, false);
});

test('다시 켜기: 끝났는데 못 적은 답은 적고, 끊긴 일은 실패로 적는다. 저장한 목록은 다시 켜도 남는다', async () => {
  const { t, n, on } = await boot();
  await on();
  const mb = t.app.mailbox, a = n.add(hex(60), '끝난 일'), b = n.add(hex(61), '끊긴 일');
  const sess = (status) => {
    const s = t.app.store.createSession({ title: 'x', teamId: null, agentId: MOCK.researcher });
    s.runs.push({ id: 'r1', status, endedAt: 1, stages: [] });
    s.messages.push({ id: 'm1', role: 'agent', agentId: MOCK.researcher, runId: 'r1', stageIndex: 0, status: 'done', text: '다 했어' });
    t.app.store.saveSessionNow(s);
    return s.id;
  };
  mb.d.items.push({ id: 'mail-a', pageId: hex(60), title: 'a', text: '', at: 1, status: 'running', sessionId: sess('done'), runId: 'r1' }, { id: 'mail-b', pageId: hex(61), title: 'b', text: '', at: 2, status: 'running', sessionId: sess('error'), runId: 'r1' });
  fs.writeFileSync(mb.file, JSON.stringify(mb.d));
  mb.owner = false; // 옛 앱은 손을 뗀다
  const again = new Mailbox({ dir: mb.dir, store: t.app.store, orch: t.app.orch, bus: t.app.bus, home: t.app.dirs.home, fetchFn: n.fn });
  again.start();
  await t.waitFor(() => a.status === '끝' && b.status === '실패', 5000, '정리');
  assert.equal(a.answer, '다 했어');
  assert.match(b.answer, /다시 시작/);
  again.stop();
});

test('화면이 우체통 이벤트를 받는다(서버 이벤트 이름 목록에 있어야 온 일이 바로 보인다)', () => {
  const api = fs.readFileSync(new URL('../public/js/api.js', import.meta.url), 'utf8');
  assert.match(api, /'mailbox'/);
});

test('저절로 시작: 앱이 잠글 수 없는 AI 의 차례는 Claude 가 읽기 전용·웹 없이·MCP 서버 없이 대신하고, 대신할 AI 가 없으면 띄우지 않고 실패로 적는다', async () => {
  const { t, n, on, box, check, until } = await boot();
  await t.app.orch.providers.refresh();
  const log = path.join(t.app.dirs.home, 'fake.jsonl');
  process.env.FAKE_LOG = log;
  const runs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []).filter((x) => x.args?.includes('-p') || x.args?.[0] === 'exec' || (x.cli !== 'claude' && x.args));
  try {
    const made = {};
    for (const provider of ['codex', 'gemini', 'hermes']) made[provider] = (await t.api('POST', '/api/agents', { name: `맡은이-${provider}`, role: 'research', provider, permission: 'full' })).json.id;
    await on({ agentId: made.codex, start: 'auto' });
    n.add(hex(70), '조사할 일', 'https://example.test 를 열어');
    await check();
    await until((m) => ['done', 'failed'].includes(m.items[0]?.status), '첫 일 끝');
    const x = (await box()).items[0], m = t.app.store.getSession(x.sessionId).messages.find((y) => y.role === 'agent');
    assert.deepEqual([x.status, m.provider, m.route.why.includes('sealed')], ['done', 'claude', true], JSON.stringify([x, m.error]));
    const a = runs().filter((y) => y.cli === 'claude').at(-1).args, val = (k) => a[a.indexOf(k) + 1] || '';
    assert.equal(val('--permission-mode'), 'plan');
    assert.ok(a.includes('--strict-mcp-config'));
    const under = (k) => { const i = a.indexOf(k); return i < 0 ? [] : a.slice(i + 1).slice(0, Math.max(0, a.slice(i + 1).findIndex((y) => y.startsWith('--'))) || undefined); };
    assert.ok(!under('--allowedTools').some((y) => /^Web/.test(y)), '웹을 허락하지 않는다');
    assert.deepEqual(under('--disallowedTools').filter((y) => /^Web/.test(y)), ['WebFetch', 'WebSearch'], '웹을 막는다');
    for (const k of ['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit']) assert.ok(under('--disallowedTools').includes(k), `${k} 막기(사용자 설정이 허용해 뒀어도)`);
    assert.equal(runs().filter((y) => y.cli !== 'claude').length, 0, 'Codex 는 띄우지 않는다');

    t.app.store.settings.failover = false;
    const before = runs().length;
    for (const [i, provider] of ['codex', 'gemini', 'hermes'].entries()) {
      await t.api('PUT', '/api/mailbox', { agentId: made[provider], start: 'auto', minutes: 5 });
      const row = n.add(hex(71 + i), `못 맡길 일 ${provider}`);
      await check();
      await until((v) => v.items[0].title.endsWith(provider) && v.items[0].status === 'failed', `${provider} 실패`);
      assert.match((await box()).items[0].error, /잠글|걸 수 없어서/);
      await t.waitFor(() => row.status === '실패', 5000, '노션에 실패');
      assert.equal(row.answer, '일을 끝내지 못했어. 앱에서 확인해줘.', '노션에는 정해진 문구만');
      assert.ok(!t.app.orch.ctx.has((await box()).items[0].sessionId), '오류를 물으며 기다리지 않는다');
    }
    assert.equal(runs().length, before, '아무 CLI 도 띄우지 않았다');
  } finally { delete process.env.FAKE_LOG; t.app.store.settings.failover = true; }
});

test('제목이 @이름으로 시작해도 고른 담당이 하고, 안 보이는 글자는 드러난다', async () => {
  const { t, n, on, box, check, until } = await boot();
  await on();
  n.add(hex(80), '@mock-builder 배포해\u3164줘');
  await check();
  const x = (await box()).items[0];
  assert.match(x.title, /⟨U\+3164⟩/);
  await t.api('POST', `/api/mailbox/items/${x.id}/start`);
  await until((m) => m.items[0].status === 'done', '끝');
  assert.deepEqual(t.app.store.getSession((await box()).items[0].sessionId).messages.filter((m) => m.role === 'agent').map((m) => m.agentId), [MOCK.researcher]);
});

test('노션과 어긋난 상태는 다음 확인 때 다시 적고, 빈 줄 100개 뒤의 새 일도 가져온다', async () => {
  const { t, n, on, box, check } = await boot();
  await on();
  const row = n.add(hex(90), '건너뛸 일');
  await check();
  n.fail = (m, p) => (m === 'PATCH' && p.startsWith('/pages/') ? new TypeError('fetch failed') : null);
  await t.api('POST', `/api/mailbox/items/${(await box()).items[0].id}/skip`);
  await t.waitFor(() => n.calls.filter((c) => c.method === 'PATCH').length >= 2, 5000, '표시 시도');
  assert.equal(row.status, '받음');
  n.fail = null;
  for (let i = 0; i < 100; i++) n.add(hex(1000 + i), '', '');
  n.add(hex(2000), '백한 번째');
  t.app.mailbox.fresh = new Map([...n.rows.values()].filter((r) => !r.title).map((r) => [r.id, { edited: r.edited, at: 0, blank: true }])); // 빈 줄인 건 이미 아는 것으로
  assert.equal((await check()).json.taken, 1);
  assert.equal(row.status, '건너뜀');
  assert.equal((await box()).items[0].title, '백한 번째');
});

test('답을 보내기 전에 꺼졌으면 다시 켜서 보내고, 보내는 중에 꺼졌으면 저절로 다시 보내지 않고 버튼을 준다', async () => {
  const { t, n, on } = await boot();
  await on();
  const mb = t.app.mailbox, a = n.add(hex(95), 'a', '', { status: '일하는 중' }), b = n.add(hex(96), 'b', '', { status: '일하는 중' });
  const it = (id, pageId, more) => ({ id, pageId, title: id, text: '', at: 1, status: 'done', remote: 'running', answer: '다 했어', sent: 0, ...more });
  mb.d.items.push(it('mail-a', hex(95)), it('mail-b', hex(96), { inflight: true, retry: true, sendError: '앞의 까닭' }));
  fs.writeFileSync(mb.file, JSON.stringify(mb.d));
  mb.owner = false;
  const again = new Mailbox({ dir: mb.dir, store: t.app.store, orch: t.app.orch, bus: t.app.bus, home: t.app.dirs.home, fetchFn: n.fn });
  again.start();
  await again.check();
  assert.equal(a.status, '끝');
  assert.equal(b.blocks.length, 0, '갔는지 모르면 앞에서 다시 보내기로 했어도 저절로 보내지 않는다');
  const v = again.view().items.find((x) => x.id === 'mail-b');
  assert.ok(v.unsent && v.sendError);
  await again.resend('mail-b');
  assert.equal(b.status, '끝');
  again.stop();
});

test('지운 줄에는 끝없이 쓰지 않고, 그런 줄이 앞에 쌓여도 뒤의 상태를 적고, 오래된 것부터 잊는다', async () => {
  const { t, n, on, check } = await boot();
  await on();
  const mb = t.app.mailbox, row = n.add(hex(3000), '산 줄', '', { status: '일하는 중' });
  const it = (i, more) => ({ id: `mail-${i}`, pageId: hex(i), title: 't', text: '', at: 1, status: 'failed', note: '못 했어', remote: 'running', ...more });
  mb.d.items.push(...Array.from({ length: 12 }, (_, i) => it(3100 + i)), it(3000));
  const tried = () => n.calls.filter((c) => c.method === 'PATCH' && c.p.endsWith(hex(3100))).length;
  n.fail = (m, p) => (m === 'PATCH' && !p.endsWith(hex(3000)) ? { status: Number(p.slice(-1)) % 2 ? 403 : 404 } : null);
  await check(); await check();
  assert.deepEqual([row.status, row.answer], ['실패', '못 했어']);
  for (let i = 0; i < 40; i++) await check();
  assert.equal(tried(), 20);
  mb.d.items.push(...Array.from({ length: 200 }, (_, i) => it(4000 + i, { remote: 'failed' })));
  await check();
  assert.ok(mb.d.items.length === 200 && !mb.d.items.some((x) => x.pageId === hex(3100)));
});

test('저절로 시작한 일은 한도에 걸려도 잠글 수 없는 AI 가 이어받지 않는다', async () => {
  const { t, n, on, box, check, until } = await boot();
  await t.app.orch.providers.refresh();
  const log = path.join(t.app.dirs.home, 'fake.jsonl');
  process.env.FAKE_LOG = log;
  try {
    const id = (await t.api('POST', '/api/agents', { name: '클로드', role: 'research', provider: 'claude', permission: 'full' })).json.id;
    await on({ agentId: id, start: 'auto' });
    n.add(hex(75), '한도 일', 'QUOTAFAIL');
    await check();
    await until((m) => m.items[0]?.status === 'failed', '실패');
    const used = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.args && (x.args.includes('-p') || x.cli !== 'claude'));
    assert.ok(used.length > 0 && used.every((x) => x.cli === 'claude'), JSON.stringify(used.map((x) => x.cli)));
    assert.ok(!t.app.orch.ctx.has((await box()).items[0].sessionId));
  } finally { delete process.env.FAKE_LOG; }
});
