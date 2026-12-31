// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 공개 모델 점수·가격(결정 0053): 이름 맞추기, 꺼짐이면 바깥 접속 0번, 켜면 하루 한 번, 실패해도 지난 자료 유지, 요청에 키·쿠키 없음,
// key 모드는 이미 하는 요청의 응답만 씀, 제안은 받아들이기 전엔 라우팅 그대로, 기록만 비교는 실제 배정을 안 바꿈, 받은 자료는 프롬프트에 없음.
// fetch 는 전부 가짜(바깥 인터넷 0), CLI 도 가짜(실제 AI 사용량 0)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getEventListeners } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindLang } from '../server/i18n.js';
import { matchKey, cleanOpenRouter, cleanArenaRows, priceIndex, arenaIndex, arenaPick, scoreLayers, ModelScores, DAY_MS, STALE_MS, OPENROUTER_MODELS, ARENA_FILTER, shortName, getJson, anySignal, defaultFetch } from '../server/benchmarks.js';
import { createApp } from '../server/index.js';
import openai from '../server/providers/openai.js';
import { startTestApp, freePort } from './helpers.js';

bindLang(() => 'ko');
const here = path.dirname(fileURLToPath(import.meta.url));

// ── 실제 응답 모양을 따른 고정 자료 ──
const usd = (perMillion) => String(perMillion / 1e6);
const OR = {
  data: [
    { id: 'anthropic/claude-opus-5.5', name: 'Anthropic: Claude Opus 5.5', context_length: 1000000, description: '긴 설명 글은 저장하지 않는다', pricing: { prompt: usd(4), completion: usd(20), overrides: [{ min_prompt_tokens: 200000, prompt: usd(8) }] }, benchmarks: { artificial_analysis: { intelligence_index: 71, coding_index: 66 }, design_arena: [{ arena: 'web', elo: 1300, rank: 3 }] } },
    { id: 'anthropic/claude-opus-5.5:batch', name: 'Batch', context_length: 1000000, pricing: { prompt: usd(2), completion: usd(10) } },
    { id: 'anthropic/claude-sonnet-5.5', name: 'Anthropic: Claude Sonnet 5.5', pricing: { prompt: usd(2), completion: usd(10) } },
    { id: 'anthropic/claude-haiku-5.5', name: 'Anthropic: Claude Haiku 5.5', pricing: { prompt: usd(0.1), completion: usd(0.5) } },
    { id: 'anthropic/claude-fable-5.2', name: 'Anthropic: Claude Fable 5.2', pricing: { prompt: usd(8), completion: usd(40) } },
    { id: 'openai/gpt-6.1-sol', name: 'OpenAI: GPT-6.1 Sol', pricing: { prompt: usd(2), completion: usd(10) } },
    { id: 'openai/gpt-5.6-luna', name: 'OpenAI: GPT-5.6 Luna', pricing: { prompt: usd(0.2), completion: usd(1.2) } },
    { id: 'openrouter/auto', name: 'Auto', pricing: { prompt: '-1', completion: '-1' } },
  ],
};
const row = (name, rating, half, rank) => ({ row: { model_name: name, organization: 'x', license: 'y', rating, rating_lower: rating - half, rating_upper: rating + half, variance: 1, vote_count: 9000, rank, category: 'overall', leaderboard_publish_date: '2026-12-17' } });
const ARENA_ROWS = [
  row('Claude Opus 5.5 (High)', 1504, 9, 7), row('Claude Sonnet 5.5 (xHigh)', 1473, 7, 51), row('Claude Haiku 5.5 (High)', 1422, 8, 139),
  row('Claude Fable 5.2 (Max)', 1507, 9, 6), row('GPT-6.1 Sol (Max)', 1482, 8, 30), row('GPT-5.6 Luna (xHigh)', 1453, 8, 85), row('Gemini 2.5 Pro', 1460, 6, 70),
];
// 한 쪽에 100행: 맨 앞 7행이 진짜 이름, 나머지는 채우기(전체 150행 → 2쪽)
const page = (offset) => ({ features: [], rows: (offset === 0 ? [...ARENA_ROWS, ...Array.from({ length: 93 }, (_, i) => row(`Filler ${i}`, 1000, 5, 300 + i))] : Array.from({ length: 50 }, (_, i) => row(`Filler B${i}`, 900, 5, 400 + i))), num_rows_total: 150 });
const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...headers } });

// 세는 가짜 fetch. fail(url, n, init): 그 호출을 바꾸려면 Response·Error·Promise 를 돌려준다
function fakeFetch(fail = () => null) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init });
    const f = fail(String(url), calls.length, init);
    if (f instanceof Error) throw f;
    if (f) return f;
    const u = new URL(url);
    if (u.href === OPENROUTER_MODELS) return json(OR);
    if (u.origin + u.pathname === ARENA_FILTER) return json(page(Number(u.searchParams.get('offset'))));
    return json({ error: 'unknown' }, 404);
  };
  return { fn, calls };
}

// 끝나지 않는 요청: 멈추라는 신호(signal)가 오면 그때 실패한다. aborted 에 센다
function hanging() {
  const seen = { aborted: 0 };
  const fail = (url, n, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => { seen.aborted++; rej(init.signal.reason); }, { once: true }));
  return { seen, fail };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'office-crew-bench-'));
const dirs = [];
after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
function unit(settings = {}, fail) {
  const dir = tmp();
  dirs.push(dir);
  const clock = { t: Date.UTC(2026, 11, 17, 9) };
  const f = fakeFetch(fail);
  const store = { settings: { ...settings }, usage: {} };
  const ms = new ModelScores({ store, dir, fetchFn: f.fn, now: () => clock.t });
  return { ms, store, clock, f, dir };
}

// Claude 별칭(실제 연결된 이름 resolved), Codex, 못 맞추는 Gemini
const CATALOG = {
  providers: [{ id: 'claude', loggedIn: true, kind: 'cli', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }, { id: 'codex', loggedIn: true, kind: 'cli' }, { id: 'gemini', loggedIn: true, kind: 'cli' }],
  models: {
    claude: ['opus', 'fable', 'sonnet', 'haiku'].map((a) => ({ id: a, label: a, resolved: { opus: 'claude-opus-5-5', fable: 'claude-fable-5-2', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' }[a], efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }))
      .concat([{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (고정)', legacy: true }]),
    codex: [{ id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', efforts: ['low', 'medium', 'high', 'xhigh'] }, { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna', efforts: ['low', 'medium', 'high'] }],
    gemini: [{ id: 'gemini-3-pro-preview', label: 'Gemini 3 Pro' }],
  },
  layers: null,
};
const LAYERS = [
  { id: 'ly-research', name: '조사', desc: '', kinds: ['research'], picks: { claude: { model: 'sonnet', effort: 'medium' }, codex: { model: 'gpt-5.6-luna', effort: 'medium' } } },
  { id: 'ly-adv', name: '코딩·고급', desc: '', kinds: ['build', 'review'], picks: { claude: { model: 'fable', effort: 'high' }, codex: { model: 'gpt-6.1-sol', effort: 'high' } } },
];

test('1. 이름 맞추기: 정규화해서 정확히 같은 것만, 괄호의 노력, `:` 변형은 버림, 못 맞추면 모름', () => {
  const k = (s) => matchKey(s);
  // 앱 쪽 이름과 OpenRouter id, 순위표 이름이 같은 key 로 모인다(7쌍)
  const pairs = [
    ['claude-opus-5-5', 'anthropic/claude-opus-5.5', 'Claude Opus 5.5 (High)', 'high'],
    ['claude-sonnet-5-5', 'anthropic/claude-sonnet-5.5', 'Claude Sonnet 5.5 (xHigh)', 'xhigh'],
    ['claude-haiku-5-5', 'anthropic/claude-haiku-5.5', 'Claude Haiku 5.5 (High)', 'high'],
    ['claude-fable-5-2', 'anthropic/claude-fable-5.2', 'Claude Fable 5.2 (Max)', 'max'],
    ['gpt-6.1-sol', 'openai/gpt-6.1-sol', 'GPT-6.1 Sol (Max)', 'max'],
    ['gpt-5.6-luna', 'openai/gpt-5.6-luna', 'GPT-5.6 Luna (xHigh)', 'xhigh'],
    ['claude-opus-5-5[1m]', 'anthropic/claude-opus-5.5', 'Claude Opus 5.5 (High)', 'high'],
  ];
  for (const [app, or, arena, effort] of pairs) {
    assert.equal(k(app).key, k(or).key, `${app} ↔ ${or}`);
    assert.equal(k(app).key, k(arena).key, `${app} ↔ ${arena}`);
    assert.equal(k(arena).effort, effort, arena);
    assert.equal(k(app).effort, '', '앱 이름에는 노력이 없다');
  }
  assert.equal(k('claude-opus-4-1-20250805').key, 'claude opus 4 1', '끝의 날짜는 뗀다');
  assert.equal(k('anthropic/claude-opus-5.5:batch'), null, '`:` 변형은 버린다');
  assert.equal(k('openai/gpt-6.1-sol:free'), null);
  assert.equal(k('Claude Opus 4 (thinking)').key, 'claude opus 4 (thinking)', '노력 낱말이 아닌 괄호는 이름에 남아 맞지 않는다');
  assert.notEqual(k('claude-opus-4').key, k('Claude Opus 4 (thinking)').key);
  // 못 맞추는 둘: 비슷해도 짐작하지 않는다
  assert.notEqual(k('gemini-3-pro-preview').key, k('Gemini 3 Pro').key);
  assert.notEqual(k('gpt-6.1-sol-mini').key, k('openai/gpt-6.1-sol').key);
  assert.equal(k(''), null);
  assert.equal(shortName('이름<script>alert(1)</script>'), '이름 script alert(1) /script', '이름은 허용한 글자만');
});

test('2. 정리: `:batch` 가 본 모델 값을 덮지 않고, 가격은 100만 토큰당, 긴 글은 버리고, 같은 key 의 다른 회사 id 는 모름', () => {
  const items = cleanOpenRouter(OR);
  assert.ok(!items.some((x) => x.id.includes(':')));
  const opus = items.find((x) => x.id === 'anthropic/claude-opus-5.5');
  assert.deepEqual([opus.prompt, opus.completion, opus.context], [4, 20, 1000000], '본 모델 값($4/$20), batch 의 반값이 아님');
  assert.equal(JSON.stringify(items).includes('긴 설명'), false, 'description 은 저장 안 함');
  assert.deepEqual(opus.bench.artificial_analysis, { intelligence_index: 71, coding_index: 66 });
  assert.equal(items.find((x) => x.id === 'openrouter/auto').prompt, null, '-1 은 모름');
  assert.equal(priceIndex(items).get('claude opus 5 5').id, 'anthropic/claude-opus-5.5');
  const dup = priceIndex([{ id: 'a/model-x', prompt: 1, completion: 1 }, { id: 'b/model-x', prompt: 2, completion: 2 }]);
  assert.equal(dup.get('model x'), null, '같은 key 에 다른 id 둘이면 짐작하지 않는다');
  assert.throws(() => cleanOpenRouter({ nope: 1 }), /format/);
  const rows = cleanArenaRows(page(0));
  assert.equal(rows.length, 100);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['date', 'lower', 'name', 'rank', 'rating', 'upper', 'votes']);
  const ix = arenaIndex({ overall: { items: rows } }).overall;
  assert.equal(arenaPick(ix.get('claude opus 5 5'), 'high').same, true);
  const other = arenaPick(ix.get('claude opus 5 5'), 'medium');
  assert.deepEqual([other.rating, other.effort, other.same], [1504, 'high', false], '같은 노력 행이 없으면 가장 높은 행을 쓰고 다르다고 표시');
});

test('3. 꺼짐(기본)이면 바깥 접속 0번: 앱 수준에서 시작·받기·단추·화면 읽기·key 훅을 다 불러도 가짜 fetch 호출 수 0', async () => {
  const f = fakeFetch();
  const t = await startTestApp({ scoresFetch: f.fn });
  try {
    assert.equal(t.app.store.settings.benchFetch, undefined, '설정이 없으면 꺼짐');
    const r = await t.api('POST', '/api/model-scores/refresh', {});
    assert.equal(r.status, 400);
    const g = await t.api('GET', '/api/model-scores');
    assert.equal(g.status, 200);
    assert.equal(g.json.mode, 'off');
    assert.equal(g.json.suggestion, null, '꺼져 있으면 제안 없음');
    t.app.scores.takeKeyed('https://openrouter.ai/api/v1', OR);
    assert.equal(fs.existsSync(path.join(t.app.dirs.home, 'benchmarks', 'openrouter.json')), false, '꺼져 있으면 key 응답도 남기지 않는다');
    assert.equal((await t.api('PUT', '/api/settings', { benchFetch: 'weird', benchUse: 'nope' })).json.benchFetch, undefined, '모르는 값은 무시');
    await t.app.scores.maybeRefresh();
    await t.app.scores.refresh();
    t.app.scores.start(); // 앱을 켤 때와 같은 길(시험 앱은 detect 가 꺼져 직접 부른다). stop() 은 닫힘이라 맨 끝에
    t.app.scores.stop();
    assert.equal(f.calls.length, 0, JSON.stringify(f.calls.map((c) => c.url)));
  } finally { await t.close(); }
});

test('4. 켜면 하루 한 번: 첫 확인에 받고(주소 두 곳뿐, 키·쿠키 없음), 24시간 안에는 다시 안 받고, 지나면 다시', async () => {
  const { ms, clock, f } = unit({ benchFetch: 'daily' });
  await ms.maybeRefresh();
  assert.equal(f.calls.length, 5, 'OpenRouter 1번 + 순위표 두 셋 × 2쪽');
  for (const c of f.calls) {
    const u = new URL(c.url);
    assert.ok(['openrouter.ai', 'datasets-server.huggingface.co'].includes(u.hostname), c.url);
    assert.equal(u.protocol, 'https:');
    const h = new Headers(c.init.headers);
    assert.equal(h.get('authorization'), null, '인증 헤더 없음');
    assert.equal(h.get('cookie'), null, '쿠키 없음');
    assert.equal(c.init.credentials, 'omit');
    assert.equal(c.init.redirect, 'error');
    assert.ok(c.init.signal, '시간 제한');
    assert.equal(c.init.body, undefined, '보내는 본문 없음');
  }
  assert.match(f.calls[1].url, /config=text_style_control/);
  assert.match(decodeURIComponent(f.calls[1].url), /"category"='overall'/);
  const v = ms.view();
  assert.deepEqual([v.openrouter.count, v.arena.count, v.openrouter.error, v.arena.error], [7, 300, '', '']);
  await ms.maybeRefresh();
  clock.t += 23 * 3600e3;
  await ms.maybeRefresh();
  assert.equal(f.calls.length, 5, '24시간 안에는 다시 안 받는다');
  clock.t += 2 * 3600e3;
  await ms.maybeRefresh();
  assert.equal(f.calls.length, 10, '24시간이 지나면 다시');
  // 단추: 15초 간격
  assert.deepEqual(await ms.refreshNow(), { ok: true });
  assert.deepEqual(await ms.refreshNow(), { ok: false, reason: 'gap' });
  assert.equal(f.calls.length, 15);
});

test('5. 실패하면 지난 자료 유지: 504 HTML·JSON 아님·크기 넘침·시간 초과, 순위표는 한 쪽만 실패해도 그 셋 전체를 지난 자료로', async () => {
  let mode = null;
  const { ms, clock, f, dir } = unit({ benchFetch: 'daily' }, (url) => {
    if (!mode) return null;
    if (mode === '504') return new Response('<html>504 Gateway Timeout</html>', { status: 504 });
    if (mode === 'html') return new Response('<html>not json</html>', { status: 200 });
    if (mode === 'big') return new Response('x'.repeat(10), { status: 200, headers: { 'content-length': String(50 * 1024 * 1024) } });
    if (mode === 'stream') return new Response(new ReadableStream({ start(c) { for (let i = 0; i < 40; i++) c.enqueue(new Uint8Array(100 * 1024)); c.close(); } }), { status: 200 });
    if (mode === 'timeout') return Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    if (mode === 'arena2' && /offset=100/.test(url)) return new Response('busy', { status: 503 });
    return null;
  });
  await ms.refresh();
  const before = JSON.parse(fs.readFileSync(path.join(dir, 'openrouter.json'), 'utf8'));
  const arenaBefore = JSON.parse(fs.readFileSync(path.join(dir, 'arena.json'), 'utf8'));
  for (const [m, code] of [['504', 'http 504'], ['html', 'format'], ['big', 'size'], ['stream', 'size'], ['timeout', 'net']]) {
    mode = m;
    clock.t += DAY_MS + 1;
    await ms.maybeRefresh();
    const v = ms.view();
    assert.equal(v.openrouter.error, code, m);
    assert.equal(v.openrouter.fetchedAt, before.fetchedAt, `${m}: 지난 자료의 받은 때 그대로`);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'openrouter.json'), 'utf8')), before, `${m}: 지난 자료 그대로`);
    assert.ok(v.arena.error, `${m}: 순위표도 오류 표시`);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'arena.json'), 'utf8')), arenaBefore, `${m}: 순위표 지난 자료 그대로`);
  }
  mode = 'arena2';
  clock.t += DAY_MS + 1;
  await ms.maybeRefresh();
  const a = JSON.parse(fs.readFileSync(path.join(dir, 'arena.json'), 'utf8'));
  assert.deepEqual(a.sets.overall, arenaBefore.sets.overall, '두 번째 쪽이 실패한 셋은 통째로 지난 자료');
  assert.equal(ms.view().arena.error, 'http 503');
  assert.equal(ms.view().openrouter.error, '', 'OpenRouter 는 따로 성공');
  assert.ok(f.calls.length > 0);
});

test('6. key 모드: openai.js 가 이미 하는 /models 요청의 응답만 남기고, 점수 모듈은 바깥에 안 나간다', async () => {
  const { ms, f, dir } = unit({ benchFetch: 'key' });
  await ms.maybeRefresh();
  await ms.refresh();
  assert.deepEqual(await ms.refreshNow(), { ok: false, reason: 'mode' });
  ms.takeKeyed('https://example.test/v1', OR);
  assert.equal(fs.existsSync(path.join(dir, 'openrouter.json')), false, 'OpenRouter 주소가 아니면 안 남긴다');
  // openai.js 의 모델 목록 읽기(키 있는 OpenRouter 프로필)를 가짜 전역 fetch 로: 요청은 원래 하던 한 번뿐
  const { setModelsHook } = await import('../server/providers/openai.js');
  const hook = (u, j) => ms.takeKeyed(u, j);
  setModelsHook(hook);
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => { seen.push({ url: String(url), auth: new Headers(init?.headers).get('authorization') }); return json(OR); };
  try {
    const list = await openai.models({ apiProfiles: [{ id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'sk-or-test-0000', model: '' }] }, {});
    assert.ok(list.length > 0);
  } finally { globalThis.fetch = realFetch; setModelsHook(null, hook); }
  assert.equal(seen.length, 1, '원래 하던 요청 하나');
  assert.equal(f.calls.length, 0, '점수 모듈 자신은 한 번도 안 부름');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'openrouter.json'), 'utf8'));
  assert.equal(saved.source, 'key');
  assert.equal(saved.items.length, 7);
  assert.equal(fs.readFileSync(path.join(dir, 'openrouter.json'), 'utf8').includes('sk-or-test'), false, '키는 남지 않는다');
});

test('7. 가성비 제안: 같은 AI 안에서만, 점수가 비기면 싼 것으로. 값이나 점수를 모르면 그 칸은 그대로', () => {
  const idx = { price: priceIndex(cleanOpenRouter(OR)), arena: arenaIndex({ overall: { items: ARENA_ROWS.map((r) => cleanArenaRows({ rows: [r] })[0]) }, coding: { items: ARENA_ROWS.map((r) => cleanArenaRows({ rows: [r] })[0]) } }) };
  const r = scoreLayers(LAYERS, CATALOG, idx);
  // 코딩·고급의 Claude: fable(1507 ±9, $48) → opus(1504 ±9, $24) 통계상 비김 + 반값
  const c = r.changes.find((x) => x.layerId === 'ly-adv' && x.provider === 'claude');
  assert.deepEqual([c.from.model, c.to.model, c.why, c.ratio], ['fable', 'opus', 'tie-cheaper', 0.5]);
  assert.deepEqual(r.layers.find((l) => l.id === 'ly-adv').picks.claude, { model: 'opus', effort: 'high' });
  // 조사의 Claude: sonnet(1473 ±7) → haiku(1422 ±8) 는 비기지 않아 그대로
  assert.equal(r.layers.find((l) => l.id === 'ly-research').picks.claude.model, 'sonnet');
  // Codex 의 sol(1482 ±8) → luna(1453 ±8) 도 비기지 않음
  assert.equal(r.layers.find((l) => l.id === 'ly-adv').picks.codex.model, 'gpt-6.1-sol');
  assert.ok(r.changes.every((x) => x.provider === 'claude'), '다른 AI 의 모델로는 안 바꾼다');
  assert.deepEqual(LAYERS[1].picks.claude, { model: 'fable', effort: 'high' }, '받은 표는 고치지 않는다');
  // 모르는 모델(Gemini)은 그대로
  const g = scoreLayers([{ id: 'g', name: 'g', kinds: [], picks: { gemini: { model: 'gemini-3-pro-preview', effort: '' } } }], CATALOG, idx);
  assert.deepEqual(g.changes, []);
});

test('8. 앱 수준: 제안은 받아들이기 전엔 라우팅 그대로, 받아들이면 바뀜. 기록만 비교는 실제 배정을 안 바꾸고 would 만 남김. 받은 자료는 프롬프트에 없음', async () => {
  const f = fakeFetch();
  const t = await startTestApp({ scoresFetch: f.fn });
  try {
    const reg = t.app.providers;
    reg.detected = { claude: { installed: true, loggedIn: true } };
    reg.modelCache = { claude: { at: Date.now(), version: '', list: CATALOG.models.claude } };
    const layers = [{ id: 'ly-adv', name: '코딩·고급', desc: '', kinds: ['build', 'review'], picks: { claude: { model: 'fable', effort: 'high' } } }];
    assert.equal((await t.api('PUT', '/api/settings', { layers })).status, 200);
    // 켜면 그때 한 번 받는다(24시간 안에 다시 켜도 안 받는다)
    await t.api('PUT', '/api/settings', { benchFetch: 'daily' });
    await t.waitFor(() => t.app.scores.view().arena.count > 0 && !t.app.scores.running, 10000, '받기');
    assert.equal(f.calls.length, 5);
    await t.api('PUT', '/api/settings', { benchFetch: 'off' });
    await t.api('PUT', '/api/settings', { benchFetch: 'daily' });
    assert.equal(f.calls.length, 5, '하루 안에 다시 켜도 안 받는다');
    const preview = async () => (await t.api('POST', '/api/routing/preview', { items: [{ key: 'b', role: '빌드', profile: 'balanced' }] })).json[0].route;
    assert.equal((await preview()).model, 'fable');
    const g = (await t.api('GET', '/api/model-scores')).json;
    const opusRow = g.rows.find((r) => r.provider === 'claude' && r.model === 'opus');
    assert.deepEqual([opusRow.price.id, opusRow.price.prompt, opusRow.price.completion, opusRow.price.ratio, opusRow.arena.overall.rating, opusRow.arena.overall.effort], ['anthropic/claude-opus-5.5', 4, 20, 0.5, 1504, 'high']);
    assert.equal(g.rows.some((r) => r.model === 'claude-opus-5-5'), false, '고정 버전(legacy)은 표에서 빠진다');
    assert.deepEqual(g.suggestion.changes.map((c) => [c.provider, c.from.model, c.to.model]), [['claude', 'fable', 'opus']]);
    assert.deepEqual(t.app.store.settings.layers[0].picks.claude.model, 'fable', '제안을 보기만 해서는 층 표가 안 바뀐다');
    assert.equal((await preview()).model, 'fable', '받아들이기 전엔 자동 라우팅 그대로');

    // 기록만 비교: 실제로 돈 모델은 fable, 기록엔 would=opus
    await t.api('PUT', '/api/settings', { benchUse: 'shadow' });
    const a = (await t.api('POST', '/api/agents', { name: '점수빌드', role: '빌드', provider: 'claude', model: '', permission: 'plan', routing: 'auto', routingProfile: 'balanced' })).json;
    const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
    await t.api('POST', `/api/sessions/${sid}/messages`, { text: '점수 시험 끝내 줘' });
    const msg = await t.waitFor(() => !t.app.orch.ctx.has(sid) && t.app.store.getSession(sid).messages.find((m) => m.role === 'agent' && m.route), 30000, '답');
    assert.equal(msg.route.ran.model, 'fable', '실제 배정은 그대로');
    assert.deepEqual(msg.route.bench, { would: { provider: 'claude', model: 'opus', effort: 'high' }, same: false });
    assert.deepEqual(msg.route.why, ['auto'], '이유 코드에 안 들어간다');
    await t.waitFor(() => t.app.store.usage.benchStats?.seen === 1, 5000, '기록만 비교 통계');
    assert.equal(t.app.store.usage.benchStats.differ, 1);
    // 모델별 내 사용(숫자만)
    await t.waitFor(() => t.app.store.usage.byModel?.['claude|fable']?.calls >= 1, 5000, '모델별 사용');
    const mine = (await t.api('GET', '/api/model-scores')).json.rows.find((r) => r.model === 'fable').mine;
    assert.ok(mine.calls >= 1 && mine.perCall > 0 && mine.small === true, JSON.stringify(mine));
    // 받은 자료는 프롬프트에 없다(가짜 CLI 가 받은 글·시스템 지시 전부)
    const sent = JSON.stringify(t.fakeLog().filter((l) => l.text || l.system || l.tail));
    for (const w of ['Anthropic: Claude Opus', 'Claude Opus 5.5 (High)', 'anthropic/claude', 'LMArena', 'OpenRouter', '1504', 'leaderboard', 'intelligence_index']) assert.equal(sent.includes(w), false, `프롬프트에 ${w}`);
    assert.ok(sent.includes('점수 시험 끝내 줘'), '사용자 글은 갔다');

    // 받아들이면(층 표 저장) 그때부터 바뀐다
    assert.equal((await t.api('PUT', '/api/settings', { layers: g.suggestion.layers })).status, 200);
    assert.equal((await preview()).model, 'opus');
    assert.equal(f.calls.length, 5, '이 시험 동안 바깥 접속은 처음 한 번뿐');
  } finally { await t.close(); }
});

test('9. 14일 넘은 자료는 표시만 하고 제안·기록만 비교에 안 쓴다', async () => {
  const { ms, clock, store } = unit({ benchFetch: 'daily', benchUse: 'shadow' });
  await ms.refresh();
  const cat = { ...CATALOG, layers: LAYERS };
  assert.ok(ms.suggest(cat, (s) => s).changes.length > 0);
  assert.ok(ms.shadowLayers(cat));
  clock.t += STALE_MS + 1;
  assert.equal(ms.view().openrouter.stale, true);
  assert.deepEqual(ms.suggest(cat, (s) => s).changes, []);
  assert.ok(ms.table(cat).find((r) => r.model === 'opus').price, '표시는 한다');
  store.settings.benchUse = 'show';
  clock.t -= STALE_MS + 1;
  assert.equal(ms.shadowLayers(cat), null, '표시만이면 기록만 비교 없음');
  assert.equal(ms.shadowLayers({ ...CATALOG, layers: null }), null);
});

test('10. 서버 코드에 박힌 바깥 주소는 정해진 곳뿐(새 바깥 접속은 benchmarks.js 의 두 주소)', () => {
  const root = path.join(here, '..', 'server');
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js')) files.push(p); } };
  walk(root);
  const allowed = {
    'benchmarks.js': ['openrouter.ai', 'datasets-server.huggingface.co'],
    'seed.js': ['api.openai.com', 'openrouter.ai', 'inference-api.nousresearch.com', 'api.x.ai', 'generativelanguage.googleapis.com'], // 사용자가 키를 넣어야 쓰이는 API 프로필 기본값
    'mailbox.js': ['api.notion.com', 'www.notion.so'], // 노션 우체통(결정 0058): 사용자가 토큰을 넣어 연결했을 때만 부른다. www.notion.so 는 화면의 링크일 뿐
    'notion-login.js': ['mcp.notion.com', 'www.notion.so'], // 노션으로 로그인(결정 0062): 사용자가 단추를 눌렀거나 그렇게 연결했을 때만 부른다. www.notion.so 는 보기를 가리키는 값일 뿐 부르지 않는다
    'notify.js': ['ntfy.sh'], // 오류 글의 예시(주소는 사용자가 넣는다)
    'mock.js': ['example.test'], 'browser.js': ['example.com'],
  };
  const found = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/https?:\/\/([a-zA-Z0-9.-]+)/g)) {
      const host = m[1];
      if (['127.0.0.1', 'localhost', 'x'].includes(host)) continue;
      if (!(allowed[path.basename(f)] || []).includes(host)) found.push(`${path.relative(root, f)}: ${host}`);
    }
  }
  assert.deepEqual(found, []);
});

test('11. 받는 도중 끄면(설정 PUT) 받던 요청을 멈추고, 남은 요청 0, 받은 자료 파일을 안 쓴다', async () => {
  const h = hanging();
  const f = fakeFetch(h.fail);
  const t = await startTestApp({ scoresFetch: f.fn });
  try {
    await t.api('PUT', '/api/settings', { benchFetch: 'daily' });
    await t.waitFor(() => f.calls.length === 1 && !!t.app.scores.running, 5000, '첫 요청'); // running 은 Promise 라 그대로 돌려주면 waitFor 가 기다린다
    const run = t.app.scores.running;
    await t.api('PUT', '/api/settings', { benchFetch: 'off' });
    assert.equal(await run, null, '끝까지 가지 않고 멈춤');
    assert.equal(h.seen.aborted, 1, '받던 요청이 멈췄다');
    assert.equal(f.calls.length, 1, '남은 요청 0');
    const dir = path.join(t.app.dirs.home, 'benchmarks');
    assert.equal(fs.existsSync(path.join(dir, 'openrouter.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'arena.json')), false);
  } finally { await t.close(); }
});

test('12. 순위표를 받는 도중 하루 한 번 받기가 꺼지면 다음 쪽을 요청하지 않고 순위표 파일을 안 쓴다', async () => {
  let store = null;
  const { ms, f, dir, store: st } = unit({ benchFetch: 'daily' }, (url) => {
    if (url.includes('offset=0') && url.includes('overall')) store.settings.benchFetch = 'key'; // 첫 쪽 응답이 오는 사이에 꺼짐
    return null;
  });
  store = st;
  assert.equal(await ms.refresh(), null);
  assert.equal(f.calls.length, 2, 'OpenRouter 1번 + 순위표 첫 쪽 1번, 그 뒤로는 없음');
  assert.equal(fs.existsSync(path.join(dir, 'arena.json')), false);
});

test('13. 앱을 닫으면 받던 요청을 멈추고, 닫은 뒤 늦게 온 응답으로 임시 폴더를 다시 만들지 않는다', async () => {
  let release = null;
  const f = fakeFetch(() => new Promise((res) => { release = () => res(json(OR)); })); // 멈추라는 신호를 무시하는 느린 응답
  const t = await startTestApp({ scoresFetch: f.fn });
  await t.api('PUT', '/api/settings', { benchFetch: 'daily' });
  await t.waitFor(() => f.calls.length === 1 && release, 5000, '첫 요청');
  const run = t.app.scores.running;
  const signal = f.calls[0].init.signal;
  const home = t.app.dirs.home;
  await t.close();
  assert.equal(signal.aborted, true, '닫을 때 멈춤 신호');
  release();
  assert.equal(await run, null);
  assert.equal(fs.existsSync(home), false, '닫은 뒤 데이터 폴더를 다시 만들지 않는다');
  assert.equal(f.calls.length, 1);
});

test('14. 가짜 CLI만 허용된 실행이면 createApp 의 기본 fetch 도 바깥에 나가지 않는다(startTestApp 밖에서 불러도)', async () => {
  const t = await startTestApp(); // OFFICE_CREW_FAKE_ONLY 를 켠다
  const home = tmp();
  dirs.push(home);
  const app = createApp({ home, port: 0, detect: false });
  try {
    await app.listen(await freePort());
    assert.throws(() => app.scores.fetchFn(OPENROUTER_MODELS), /OFFICE_CREW_FAKE_ONLY/);
    app.store.settings.benchFetch = 'daily';
    await app.scores.refresh();
    assert.equal(app.scores.view().openrouter.error, 'fake-only', '받기는 조용히 실패(막힌 까닭 코드)');
  } finally { await app.close(); await t.close(); }
});

test('15. 시간 초과 코드는 net, __proto__ 같은 키는 건너뜀, 지금 모델이 무료면 비율 없음, 받은 자료 읽기는 새로 쓸 때까지 메모리', async () => {
  // 본문을 읽다가 시간 초과(DOMException code 23)가 나도 저장되는 코드는 net
  const body = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(10)); c.error(new DOMException('timed out', 'TimeoutError')); } });
  await assert.rejects(getJson(async () => new Response(body, { status: 200 }), OPENROUTER_MODELS, { max: 1000, timeout: 1000 }), (e) => e.code === 'net');
  const items = cleanOpenRouter(JSON.parse('{"data":[{"id":"v/m","benchmarks":{"__proto__":{"a":1},"constructor":{"b":2},"prototype":3,"ok":4}}]}'));
  assert.deepEqual(Object.keys(items[0].bench), ['ok']);
  assert.equal(Object.getPrototypeOf(items[0].bench), Object.prototype);
  const idx = { price: priceIndex([{ id: 'v/m-a', prompt: 0, completion: 0 }, { id: 'v/m-b', prompt: 0, completion: 0 }]), arena: arenaIndex({ overall: { items: [{ name: 'm-a', rating: 1400, lower: 1395, upper: 1405 }, { name: 'm-b', rating: 1500, lower: 1495, upper: 1505 }] } }) };
  const r = scoreLayers([{ id: 'l', name: 'l', kinds: [], picks: { p: { model: 'm-a', effort: '' } } }], { models: { p: [{ id: 'm-a' }, { id: 'm-b' }] } }, idx);
  assert.deepEqual([r.changes[0].to.model, r.changes[0].why, r.changes[0].ratio], ['m-b', 'better', null]);
  const { ms } = unit({ benchFetch: 'daily' });
  await ms.refresh();
  const a = ms.openrouter();
  assert.equal(ms.openrouter(), a, '같은 자료면 파일을 다시 읽지 않는다');
  ms.takeKeyed('https://openrouter.ai/api/v1', OR);
  assert.notEqual(ms.openrouter(), a, '새로 쓰면 비운다');
  assert.equal(ms.openrouter().source, 'key');
});

test('16. 끄거나 멈춘 시도는 하루 한 번에 세지 않는다: 다시 켜면 24시간 안이어도 받고, 멈춘 뒤로는 파일을 안 쓴다', async () => {
  const h = hanging();
  let hang = true;
  const { ms, f, dir, store } = unit({ benchFetch: 'daily' }, (url, n, init) => (hang ? h.fail(url, n, init) : null));
  const run = ms.maybeRefresh();
  await Promise.resolve();
  const stateBefore = fs.readFileSync(path.join(dir, 'state.json'), 'utf8');
  store.settings.benchFetch = 'off';
  ms.cancel();
  assert.equal(await run, null);
  assert.equal(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'), stateBefore, '멈춘 뒤 state 도 안 씀');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['state.json'], '받은 자료 파일 없음');
  hang = false;
  store.settings.benchFetch = 'daily';
  await ms.maybeRefresh();
  assert.equal(f.calls.length, 6, '멈춘 1번 + 다시 켠 뒤 5번(24시간 안이어도)');
  assert.equal(ms.view().openrouter.count, 7);
  await ms.maybeRefresh();
  assert.equal(f.calls.length, 6, '끝까지 간 시도는 하루 한 번으로 센다');
});

test('17. stop() 뒤에는 refresh·maybeRefresh 가 새로 받지 않는다(바깥 접속 0, 파일 0)', async () => {
  const { ms, f, dir } = unit({ benchFetch: 'daily' });
  ms.stop();
  assert.equal(await ms.refresh(), null);
  assert.equal(await ms.maybeRefresh(), null);
  assert.equal(f.calls.length, 0);
  assert.equal(fs.existsSync(path.join(dir, 'state.json')), false);
});

test('18. OpenRouter 를 새로 쓴 뒤 순위표에서 멈추면 지난 OpenRouter 오류 줄이 지워져 있다', async () => {
  let step = 'or504';
  let store = null;
  const { ms, clock, dir, store: st } = unit({ benchFetch: 'daily' }, (url) => {
    if (step === 'or504' && url === OPENROUTER_MODELS) return new Response('busy', { status: 504 });
    if (step === 'stop' && url.includes('offset=0') && url.includes('overall')) store.settings.benchFetch = 'key';
    return null;
  });
  store = st;
  await ms.refresh();
  assert.equal(ms.view().openrouter.error, 'http 504');
  const arenaBefore = fs.readFileSync(path.join(dir, 'arena.json'), 'utf8');
  step = 'stop';
  clock.t += DAY_MS + 1;
  assert.equal(await ms.refresh(), null);
  store.settings.benchFetch = 'daily';
  const v = ms.view();
  assert.equal(v.openrouter.error, '', '지난 오류 줄이 남지 않는다');
  assert.equal(v.openrouter.fetchedAt, clock.t);
  assert.equal(fs.readFileSync(path.join(dir, 'arena.json'), 'utf8'), arenaBefore, '순위표는 지난 자료 그대로');
});

test('19. 멈춘 받기가 정리되기 전에 "지금 받기"를 누르면 ok 가 아니라 cancelled', async () => {
  const h = hanging();
  const { ms, f } = unit({ benchFetch: 'daily' }, h.fail);
  const run = ms.refresh();
  ms.cancel();
  assert.deepEqual(await ms.refreshNow(), { ok: false, reason: 'cancelled' });
  assert.equal(await run, null);
  assert.equal(f.calls.length, 1);
});

test('20. getJson 은 자기가 만든 코드만 그대로 두고, 그 밖의 오류 code(ECONNRESET 등)는 net', async () => {
  const body = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(10)); c.error(Object.assign(new Error('reset'), { code: 'ECONNRESET' })); } });
  await assert.rejects(getJson(async () => new Response(body, { status: 200 }), OPENROUTER_MODELS, { max: 1000, timeout: 1000 }), (e) => e.code === 'net');
  await assert.rejects(getJson(async () => { throw Object.assign(new Error('x'), { code: 'size' }); }, OPENROUTER_MODELS, { max: 1000, timeout: 1000 }), (e) => e.code === 'net', '바깥에서 온 size 는 net');
  const big = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(2000)); c.close(); } });
  await assert.rejects(getJson(async () => new Response(big, { status: 200 }), OPENROUTER_MODELS, { max: 1000, timeout: 1000 }), (e) => e.code === 'size');
});

test('21. fetchFn 없이 만든 ModelScores 도 OFFICE_CREW_FAKE_ONLY 면 바깥에 안 나가고(code fake-only), 부를 때마다 다시 본다', async () => {
  const realFetch = globalThis.fetch;
  const prev = process.env.OFFICE_CREW_FAKE_ONLY;
  const seen = [];
  globalThis.fetch = async (url) => { seen.push(String(url)); throw new Error('가짜 전역 fetch'); }; // 혹시 불려도 바깥에 안 나간다
  try {
    process.env.OFFICE_CREW_FAKE_ONLY = '1';
    const dir = tmp();
    dirs.push(dir);
    const ms = new ModelScores({ store: { settings: { benchFetch: 'daily' }, usage: {} }, dir });
    assert.equal(ms.fetchFn, defaultFetch);
    await ms.refresh();
    assert.deepEqual(seen, [], '전역 fetch 를 한 번도 안 부름');
    assert.deepEqual([ms.view().openrouter.error, ms.view().arena.error], ['fake-only', 'fake-only']);
    delete process.env.OFFICE_CREW_FAKE_ONLY; // 부를 때마다 보는지: 변수가 없으면 전역 fetch(여기선 가짜)로 간다
    await assert.rejects(defaultFetch(OPENROUTER_MODELS), /가짜 전역 fetch/);
    assert.deepEqual(seen, [OPENROUTER_MODELS]);
  } finally {
    globalThis.fetch = realFetch;
    if (prev === undefined) delete process.env.OFFICE_CREW_FAKE_ONLY; else process.env.OFFICE_CREW_FAKE_ONLY = prev;
  }
});

test('22. AbortSignal.any 가 없을 때의 대체 신호: 멈춤은 전해지고, 요청이 끝나면 붙인 리스너를 뗀다', async () => {
  const orig = AbortSignal.any;
  AbortSignal.any = undefined;
  try {
    const ctl = new AbortController();
    for (let i = 0; i < 15; i++) await getJson(async () => json({ ok: i }), OPENROUTER_MODELS, { max: 1000, timeout: 1000, signal: ctl.signal });
    assert.equal(getEventListeners(ctl.signal, 'abort').length, 0, '15번 받아도 리스너가 쌓이지 않는다');
    const h = hanging();
    const p = getJson((url, init) => h.fail(url, 1, init), OPENROUTER_MODELS, { max: 1000, timeout: 60000, signal: ctl.signal });
    assert.equal(getEventListeners(ctl.signal, 'abort').length, 1);
    ctl.abort();
    await assert.rejects(p, (e) => e.code === 'net');
    assert.equal(h.seen.aborted, 1);
    assert.equal(getEventListeners(ctl.signal, 'abort').length, 0);
    const s = anySignal([AbortSignal.abort('x'), new AbortController().signal]);
    assert.equal(s.signal.aborted, true, '이미 멈춘 신호는 바로');
  } finally { AbortSignal.any = orig; }
});

test('23. 멈춘 받기가 정리되기 전에 다시 켜면, 정리가 끝난 뒤 새로 받는다(멈춤을 늦게 처리하는 가짜 fetch)', async () => {
  let late = null; // 멈춤 신호를 받아 두고, 시험이 놓아 줄 때 실패한다
  const { ms, f, store } = unit({ benchFetch: 'daily' }, (url, n, init) => (n === 1 ? new Promise((_, rej) => init.signal.addEventListener('abort', () => { late = () => rej(init.signal.reason); }, { once: true })) : null));
  const run = ms.maybeRefresh();
  assert.equal(f.calls.length, 1);
  store.settings.benchFetch = 'off';
  ms.cancel();
  store.settings.benchFetch = 'daily';
  const again = ms.maybeRefresh(); // 아직 정리 중(running 이 남아 있음)
  assert.ok(ms.running, '정리 전');
  late();
  assert.equal(await run, null);
  assert.ok(await again, '정리된 뒤 한 번 더 보고 새로 받음');
  assert.equal(f.calls.length, 6, '멈춘 1번 + 새로 5번');
  assert.equal(ms.view().arena.count, 300);
});

test('24. 닫은 뒤 "지금 받기"는 closed', async () => {
  const { ms, f } = unit({ benchFetch: 'daily' });
  ms.stop();
  assert.deepEqual(await ms.refreshNow(), { ok: false, reason: 'closed' });
  assert.equal(f.calls.length, 0);
});

test('25. 앱 수준: 켜기 → 받는 중 → 끄기 → 정리 전에 다시 켜기면, 정리가 끝난 뒤 24시간 안이어도 다시 받는다', async () => {
  let late = null; // 멈춤 신호를 받아 두고, 시험이 놓아 줄 때 실패한다(정리 중에 다시 켜는 길을 지나게)
  const f = fakeFetch((url, n, init) => (n === 1 ? new Promise((_, rej) => init.signal.addEventListener('abort', () => { late = () => rej(init.signal.reason); }, { once: true })) : null));
  const t = await startTestApp({ scoresFetch: f.fn });
  try {
    await t.api('PUT', '/api/settings', { benchFetch: 'daily' });
    await t.waitFor(() => f.calls.length === 1, 5000, '첫 요청');
    await t.api('PUT', '/api/settings', { benchFetch: 'off' });
    assert.ok(late, '끄면 받던 요청에 멈춤 신호가 감');
    assert.ok(t.app.scores.running, '아직 정리 전');
    await t.api('PUT', '/api/settings', { benchFetch: 'daily' });
    assert.equal(f.calls.length, 1, '정리가 끝나기 전엔 새로 받지 않음');
    late();
    await t.waitFor(() => f.calls.length === 6 && !t.app.scores.running, 10000, '정리된 뒤 다시 받기');
    assert.ok(t.app.scores.view().arena.count > 0);
    assert.equal(t.app.scores.view().openrouter.error, '');
  } finally { await t.close(); }
});
