// 세션 본문 검색(GET /api/search, server/search.js, public/js/body-search.js): 제목에 없는 낱말을 본문에서 찾고, 글자 그대로(대소문자 무시·정규식 아님) 찾으며,
// 상한(질의어 길이·낱말 수·세션 수·세션당 발췌·읽는 양)을 지키고, 메모리에서 내려간 세션도 파일에서 찾되 캐시에 올리지 않고, 발췌의 비밀을 가린다.
// 임시 데이터 폴더와 가짜 CLI 만 쓴다(실제 AI 사용량 0)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from './helpers.js';
import { newId } from '../server/store.js';
import { searchSessions, excerpt, SEARCH_LIMITS } from '../server/search.js';
import { searchQuery, needOf, latestGate, SEARCH_MAX } from '../public/js/body-search.js';

let t;
before(async () => { t = await startTestApp(); });
after(async () => { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } });

const find = (q, headers) => t.api('GET', `/api/search?q=${encodeURIComponent(q)}`, undefined, headers);
const found = async (q) => { const r = await find(q); assert.equal(r.status, 200, r.text); return r.json; };
const one = async (q, sid) => (await found(q)).sessions.find((x) => x.id === sid);
const textOf = (h) => `${h.pre ? '…' : ''}${h.parts.join('')}${h.post ? '…' : ''}`;
// 메시지를 저장소에 바로 넣은 세션(사용자 말·에이전트 답이 번갈아). 실제 실행 없이 본문만 만든다
let clock = 1_700_000_000_000;
let last = 0;
function mk(title, texts) {
  const s = t.app.store.createSession({ title });
  s.messages = texts.map((text, i) => ({ id: newId('m'), role: i % 2 ? 'agent' : 'user', ...(i % 2 ? { agentId: 'researcher' } : {}), text, createdAt: clock++, status: 'done', blocks: [], attachments: [] }));
  s.updatedAt = last = Math.max(Date.now(), last + 1); // 나중에 만든 세션이 늘 더 최근(같은 밀리초에 만들어도)
  t.app.store.saveSessionNow(s);
  return s;
}

test('1. 질의어 규칙과 발췌(순수 함수): 빈·짧은·긴·낱말 많은 질의어, 여러 낱말이면 60%(적어도 2개), 발췌는 맞은 곳 앞뒤를 잘라 표시', () => {
  assert.deepEqual(['', '   ', 'a', ' 값 '].map((q) => searchQuery(q).error), ['empty', 'empty', 'short', 'short']);
  assert.equal(searchQuery('x'.repeat(SEARCH_MAX)).words[0].length, SEARCH_MAX);
  assert.equal(searchQuery('x'.repeat(SEARCH_MAX + 1)).error, 'long');
  assert.equal(searchQuery('a b c d e f g h i').error, 'words');
  assert.deepEqual(searchQuery(' Foo  BAR foo '), { text: 'Foo  BAR foo', words: ['foo', 'bar'], need: 2 });
  assert.deepEqual([1, 2, 3, 4, 5, 8].map(needOf), [1, 2, 2, 3, 3, 5]);
  assert.deepEqual(excerpt('Hello WORLD and world', ['world']), { parts: ['Hello ', 'WORLD', ' and ', 'world', ''], pre: false, post: false });
  const long = excerpt(`${'a'.repeat(300)} needle ${'b'.repeat(300)}`, ['needle']);
  assert.ok(long.pre && long.post && long.parts[1] === 'needle');
  assert.equal(long.parts.join('').length, SEARCH_LIMITS.excerpt);
  assert.equal(excerpt('line1\n\n   line2 key', ['key']).parts.join(''), 'line1 line2 key', '공백·줄바꿈은 빈칸 하나로');
  // 소문자로 바꾸면 길어지는 글자(İ → i̇)가 앞에 있어도 원래 글의 자리로 자른다
  const tr = excerpt('İstanbul Kİ needle 끝', ['needle']);
  assert.deepEqual([tr.parts[1], tr.parts.join('')], ['needle', 'İstanbul Kİ needle 끝']);
  assert.deepEqual(excerpt('x a.*b y', ['a.*b']).parts, ['x ', 'a.*b', ' y']);
  const g = latestGate();
  const a = g.next(), b = g.next();
  assert.deepEqual([g.current(a), g.current(b)], [false, true], '늦게 온 옛 응답은 버린다');
});

test('2. 토큰 없이는 거절', async () => {
  for (const url of ['/api/search?q=hello', '/api/search?q=hello&token=wrong']) assert.equal((await fetch(t.base + url)).status, 401, url);
  assert.equal((await find('hello', { 'X-Office-Token': 'wrong' })).status, 401);
});

test('3. 빈·짧은 질의어와 긴 질의어·낱말이 많은 질의어는 400 과 이유', async () => {
  for (const [q, msg] of [['', '찾을 말을 넣어줘.'], ['   ', '찾을 말을 넣어줘.'], ['a', '본문 검색은 2글자 이상부터야.'], ['x'.repeat(SEARCH_MAX + 1), '본문 검색은 200자까지야.'], ['a b c d e f g h i', '본문 검색은 낱말 8개까지야.']]) {
    const r = await find(q);
    assert.deepEqual([r.status, r.json?.error], [400, msg], JSON.stringify(q.slice(0, 20)));
  }
  assert.equal((await t.api('GET', '/api/search')).status, 400, 'q 가 없으면 빈 질의어');
});

test('4. 본문에서 찾기: 제목에 없는 낱말을 에이전트 답(가짜 CLI)에서 찾고, 도구 입력·출력은 찾지 않는다', async () => {
  const a = (await t.api('POST', '/api/agents', { name: '검색 시험', role: '분석', provider: 'claude', model: 'opus', permission: 'plan' })).json;
  const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: a.id })).json;
  await t.api('POST', `/api/sessions/${s.id}/messages`, { text: '하늘 색은?' });
  await t.waitFor(() => t.events.find((e) => e.type === 'run' && e.data.sessionId === s.id && e.data.run.status === 'done' && e.data.run.endedAt), 20000, '실행 끝');
  const full = (await t.api('GET', `/api/sessions/${s.id}`)).json;
  const answer = full.messages.find((m) => m.role === 'agent');
  assert.match(answer.text, /안녕하세요/);
  assert.ok(answer.blocks.some((b) => b.kind === 'tool' && b.output === '검색 결과'), '가짜 CLI 의 도구 출력');
  const r = await found('안녕하세요');
  const hit = r.sessions.find((x) => x.id === s.id);
  assert.ok(hit && !hit.title.includes('안녕하세요'), `제목: ${hit?.title}`);
  assert.deepEqual([hit.count, hit.hits[0].id, hit.hits[0].role, hit.hits[0].agentId, hit.hits[0].parts[1]], [1, answer.id, 'agent', a.id, '안녕하세요']);
  assert.ok(hit.hits[0].at > 0);
  assert.equal((await one('하늘 색은', s.id))?.hits[0].role, 'user', '사용자 말도 찾는다');
  assert.equal(await one('검색 결과', s.id), undefined, '도구 출력은 찾지 않는다');
  assert.equal(await one('검색어', s.id), undefined, '도구 입력도 찾지 않는다');
});

test('5. 대소문자 구분 없이, 원래 글자 그대로 보여 준다', async () => {
  const s = mk('배포 이야기', ['Deploy the SERVER now', '알았어']);
  for (const q of ['server deploy', 'SERVER', 'dEpLoY']) assert.equal((await one(q, s.id))?.count, 1, q);
  assert.deepEqual((await one('server deploy', s.id)).hits[0].parts, ['', 'Deploy', ' the ', 'SERVER', ' now']);
});

test('6. 정규식 특수 글자는 글자로 찾는다(.*, (, [, 따옴표, 역슬래시)', async () => {
  const s = mk('특수 글자', ['literal a.*b here', 'axxb is regex bait', 'call(x) and arr[0]', 'say "quoted" at C:\\temp\\x']);
  const ids = s.messages.map((m) => m.id);
  for (const [q, want] of [['a.*b', [0]], ['.*', [0]], ['call(', [2]], ['arr[', [2]], ['(x)', [2]], ['"quoted"', [3]], ['temp\\x', [3]]]) {
    const hit = await one(q, s.id);
    assert.deepEqual(hit?.hits.map((h) => ids.indexOf(h.id)), want, q);
  }
  assert.equal((await find('[')).status, 400, '한 글자는 짧음');
  for (const q of ['((', '[[', '\\\\', '.*?+']) assert.equal((await find(q)).status, 200, `정규식이면 깨질 글자도 오류 없이: ${q}`);
});

test('7. 여러 낱말: 낱말 수의 60%(적어도 2개) 이상이 든 메시지만, 많이 맞은 것부터', async () => {
  const s = mk('낱말 셋', ['alphax betax gammax', 'alphax betax', 'alphax only', 'deltax']);
  const r = await found('alphax betax gammax');
  assert.deepEqual([r.words, r.need], [['alphax', 'betax', 'gammax'], 2]);
  const hit = r.sessions.find((x) => x.id === s.id);
  assert.deepEqual([hit.count, hit.hits.map((h) => h.words)], [2, [3, 2]]);
  assert.equal((await one('alphax deltax', s.id)), undefined, '낱말 둘이면 둘 다');
});

test('8. 상한: 돌려주는 세션 수·세션당 발췌 수·발췌 길이를 자르고, 맞은 수는 그대로 센다', async () => {
  for (let i = 0; i < SEARCH_LIMITS.sessions + 5; i++) mk(`물고기 ${i}`, [`zebrafish ${i}`, '응']);
  const many = mk('많이 맞음', ['zebrafish 1', 'zebrafish 2', 'zebrafish 3', 'zebrafish 4', `${'q'.repeat(500)} zebrafish ${'w'.repeat(500)}`]);
  const r = await found('zebrafish');
  assert.deepEqual([r.sessions.length, r.total], [SEARCH_LIMITS.sessions, SEARCH_LIMITS.sessions + 6]);
  assert.equal(r.sessions[0].id, many.id, '같은 낱말 수면 최근에 바뀐 세션부터');
  const hit = r.sessions[0];
  assert.deepEqual([hit.count, hit.hits.length, hit.more], [5, SEARCH_LIMITS.hits, 2]);
  const big = hit.hits.find((h) => h.pre);
  assert.ok(big && big.post && big.parts.join('').length <= SEARCH_LIMITS.excerpt, '긴 메시지는 앞뒤를 자른 발췌');
  assert.ok(hit.hits.every((h) => h.parts.join('').length <= SEARCH_LIMITS.excerpt));
  // 읽는 양·파일 크기·시간 상한(서버 함수에 작은 상한을 넣어 본다): 상한에 닿으면 찾은 데까지와 partial, 큰 파일은 건너뛴 수
  const store = t.app.store;
  const tight = await searchSessions({ store, q: 'zebrafish', limits: { ...SEARCH_LIMITS, readBytes: 3000 } });
  assert.ok(tight.partial && tight.scanned < tight.all, JSON.stringify({ scanned: tight.scanned, all: tight.all }));
  const small = await searchSessions({ store, q: 'zebrafish', limits: { ...SEARCH_LIMITS, fileBytes: 10 } });
  assert.ok(small.skipped > 0 && !small.partial, `건너뜀 ${small.skipped}`);
  const slow = await searchSessions({ store, q: 'zebrafish', limits: { ...SEARCH_LIMITS, ms: -1 } });
  assert.deepEqual([slow.partial, slow.scanned], [true, 0]);
  assert.equal(await searchSessions({ store, q: 'zebrafish', gone: () => true }), null, '요청한 쪽이 떠나면 멈춘다');
});

test('9. 메모리에서 내려간 세션도 파일에서 찾고, 검색 때문에 메모리에 올리지 않는다', async () => {
  const store = t.app.store;
  const target = mk('내려갈 세션', ['평범한 첫 말', 'kingfisherword 은 여기에만 있어', '"따옴표 낱말" 과 D:\\proj\\back\\slash']);
  for (let i = 0; i < 14; i++) mk(`채우기 ${i}`, ['아무 말', '아무 답']);
  assert.equal(store.sessions.has(target.id), false, '저장소 캐시에서 내려갔다');
  const hit = await one('KingfisherWord', target.id);
  assert.deepEqual([hit?.count, hit?.hits[0].id], [1, target.messages[1].id]);
  assert.equal((await one('"따옴표 낱말"', target.id))?.count, 1, '따옴표가 든 낱말(파일에서는 이스케이프된 모양)');
  assert.equal((await one('back\\slash', target.id))?.count, 1, '역슬래시가 든 낱말');
  assert.equal(store.sessions.has(target.id), false, '찾은 뒤에도 캐시에 올리지 않는다');
  // 메모리에 있는 세션은 저장 전의 글까지 본다(쓰는 중인 답)
  const live = mk('쓰는 중', ['시작']);
  store.sessions.get(live.id).messages.push({ id: newId('m'), role: 'agent', agentId: 'researcher', text: '아직 저장 안 된 pelicanword', createdAt: clock++, status: 'streaming', blocks: [] });
  assert.equal((await one('pelicanword', live.id))?.count, 1);
});

test('10. 발췌의 비밀: 설정의 API 키·알림 주소·앱 토큰은 설정 응답처럼(끝 4자리), 토큰 모양·메일·이름_TOKEN=값은 기억·내보내기처럼 가린다', async () => {
  const KEY = 'sk-ant-api03-TESTKEYabcdefghij1234567890WXYZ';
  const URL = 'https://ntfy.sh/office-secret-topic-7788';
  const put = await t.api('PUT', '/api/settings', { apiKeys: { anthropic: KEY }, phoneUrl: URL });
  assert.equal(put.status, 200, put.text);
  const GH = 'ghp_abcdefghijklmnop1234';
  const s = mk('비밀 섞인 세션', [
    `키는 ${KEY} 야 needleone`,
    `알림은 ${URL} needletwo`,
    `깃 토큰 ${GH} needlethree`,
    'MY_SERVICE_TOKEN=supersecretvalue99 needlefour',
    `메일은 someone@example.com needlefive`,
    `${'x'.repeat(10)} ${KEY}${'y'.repeat(20)} needlesix ${'z'.repeat(400)}`, // 발췌 창의 시작이 키 한가운데에 걸리는 자리
    `앱 토큰 ${t.app.token} needleseven`,
  ]);
  const leak = (text, secret) => { for (let i = 0; i + 6 <= secret.length; i++) if (text.includes(secret.slice(i, i + 6))) return secret.slice(i, i + 6); return null; };
  const ex = async (q) => textOf((await one(q, s.id)).hits[0]);
  const e1 = await ex('needleone');
  assert.ok(e1.includes(`••••••••${KEY.slice(-4)}`) && !leak(e1, KEY), e1);
  const e2 = await ex('needletwo');
  assert.ok(e2.includes('••••••••7788') && !leak(e2, URL), e2);
  const e3 = await ex('needlethree');
  assert.ok(e3.includes('•••') && !leak(e3, GH), e3);
  const e4 = await ex('needlefour');
  assert.ok(!e4.includes('supersecretvalue99') && e4.includes('MY_SERVICE_TOKEN='), e4);
  assert.ok(!(await ex('needlefive')).includes('someone@example.com'));
  const e6 = await ex('needlesix');
  assert.equal(leak(e6, KEY), null, e6);
  const e7 = await ex('needleseven');
  assert.ok(e7.includes(`••••••••${t.app.token.slice(-4)}`) && !leak(e7, t.app.token), e7);
  // 비밀 값의 한 조각으로 찾으면 그 메시지는 나오지만 발췌에는 가린 모양뿐이다
  const byKey = await one('TESTKEYabcdef', s.id);
  assert.ok(byKey?.count >= 2);
  for (const h of byKey.hits) assert.equal(leak(textOf(h), KEY), null, textOf(h));
});
