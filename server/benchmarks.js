// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 공개 모델 점수·가격(결정 0053). 사용자가 켰을 때만 쓴다(설정 benchFetch, 기본 off):
//   off   — 아무것도 받지 않고 받아 둔 자료도 쓰지 않는다
//   key   — 바깥 접속을 늘리지 않는다. OpenRouter 키로 이미 부르는 /models 응답(server/providers/openai.js)에서 가격·점수만 남긴다
//   daily — 하루 한 번(앱을 켤 때·마지막 시도에서 24시간 지남) 두 공개 주소에서 받는다: OpenRouter 모델 목록, LMArena 순위표(허깅페이스 datasets-server JSON)
// 요청에는 Authorization·쿠키를 붙이지 않고(credentials 'omit', 사용자 키를 쓰는 openai.js 의 headers() 를 쓰지 않는다), 시간 제한과 크기 상한이 있다.
// 실패하면 지난 자료를 그대로 두고 화면에 한 줄만 보인다. 받은 자료는 숫자와 짧은 이름만 남겨 데이터 폴더의 benchmarks/ 에 둔다.
// 받은 자료는 화면 표시·층 표 제안·기록만 비교에만 쓰고 프롬프트에는 넣지 않는다. 자동 라우팅(resolveRoute)은 이 모듈이 바꾸지 않는다
import fs from 'node:fs';
import path from 'node:path';
import { writeAtomic } from './store.js';
import { EFFORT_ORDER } from './routing.js';
import { suggestLayers } from '../public/js/layers.js';
import { fakeOnlyDir } from './providers/util.js';
import { tr } from './i18n.js';

export const BENCH_MODES = ['off', 'key', 'daily'];
export const BENCH_USES = ['show', 'shadow'];
export const OPENROUTER_MODELS = 'https://openrouter.ai/api/v1/models';
export const ARENA_FILTER = 'https://datasets-server.huggingface.co/filter';
const ARENA_DATASET = 'lmarena-ai/leaderboard-dataset';
// 순위표 하위 셋: 사람 선호 투표(글 형식 보정) 전체와 코딩 범주. 빌드·검수 층은 coding, 나머지는 overall 을 본다
export const ARENA_SETS = [
  { key: 'overall', config: 'text_style_control', category: 'overall' },
  { key: 'coding', config: 'text_style_control', category: 'coding' },
];
export const DAY_MS = 24 * 60 * 60 * 1000;
export const STALE_MS = 14 * DAY_MS; // 이보다 오래된 자료는 표시만 하고 제안·기록만 비교에 쓰지 않는다
export const MANUAL_GAP_MS = 15000; // "지금 받기" 단추 간격
const CHECK_MS = 60 * 60 * 1000; // 켜 둔 앱이 24시간이 지났는지 보는 간격(바깥 접속은 24시간에 한 번)
const OR_TIMEOUT = 10000;
const OR_MAX = 3 * 1024 * 1024; // 실측 약 0.95MB
const ARENA_TIMEOUT = 20000;
const ARENA_MAX = 512 * 1024; // 한 쪽(100행) 실측 약 35KB
const ARENA_PAGE = 100;
const ARENA_PAGES = 6;
const NAME_MAX = 80;
const SMALL_SAMPLE = 20; // 내 사용 호출이 이보다 적으면 화면이 "표본 적음"을 붙인다

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// 이름: 글자·숫자와 ` ._()/:-` 만, 공백 하나로, 80자까지(받은 글을 그대로 두지 않는다)
export function shortName(v, max = NAME_MAX) {
  if (typeof v !== 'string') return '';
  return v.replace(/[^\p{L}\p{N} ._()/:-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
// 토큰당 USD 문자열 → 100만 토큰당 USD. 음수(-1 = 고정 가격 없음)·숫자 아님은 null
function perMillion(v) {
  const n = typeof v === 'string' && v.trim() ? Number(v) : num(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1e6 * 10000) / 10000;
}
// 점수 묶음(benchmarks): 숫자와 짧은 낱말만, 깊이 3·칸 30개까지
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function numbersOnly(v, depth = 0) {
  if (num(v) !== null) return v;
  if (typeof v === 'string') return v.length <= 40 && /^[\p{L}\p{N} ._-]+$/u.test(v) ? v : null;
  if (depth >= 3 || !v || typeof v !== 'object') return null;
  if (Array.isArray(v)) { const a = v.slice(0, 20).map((x) => numbersOnly(x, depth + 1)).filter((x) => x !== null); return a.length ? a : null; }
  const o = {};
  for (const [k, x] of Object.entries(v).slice(0, 30)) {
    if (!/^[\w-]{1,40}$/.test(k) || BAD_KEYS.has(k)) continue; // __proto__ 같은 이름은 건너뛴다(객체 모양을 바꾸지 않게)
    const c = numbersOnly(x, depth + 1);
    if (c !== null) o[k] = c;
  }
  return Object.keys(o).length ? o : null;
}

// 이름 맞추기: 소문자 → 끝의 (노력) 떼기(EFFORT_ORDER 낱말일 때만, 아니면 이름에 남겨 맞지 않게) → [1m] 떼기 →
// `:` 가 든 이름(OpenRouter 의 :batch·:free 변형)은 버림 → `회사/` 앞머리 제거 → 끝의 -2026xxxx 날짜 제거 → [._ -] 를 공백 하나로.
// → { key, effort } 또는 null. 비슷한 이름 짐작은 하지 않는다(정확히 같은 key 만 짝)
export function matchKey(name) {
  let s = String(name ?? '').trim().toLowerCase();
  if (!s) return null;
  let effort = '';
  const m = /\s*\(([^()]*)\)\s*$/.exec(s);
  if (m) {
    const e = m[1].replace(/[\s_-]+/g, '');
    if (EFFORT_ORDER.includes(e)) { effort = e; s = s.slice(0, m.index); }
  }
  s = s.replace(/\[1m\]$/, '');
  if (s.includes(':')) return null;
  s = s.slice(s.lastIndexOf('/') + 1).replace(/[-_. ]20\d{6}$/, '').replace(/[._\s-]+/g, ' ').trim();
  return s ? { key: s, effort } : null;
}

// OpenRouter /models 응답 → [{ id, name, context, prompt, completion(100만 토큰당 USD), bench }]. `:` 변형은 뺀다
export function cleanOpenRouter(j) {
  const list = Array.isArray(j?.data) ? j.data : null;
  if (!list) throw Object.assign(new Error('format'), { code: 'format' });
  const out = [];
  for (const m of list.slice(0, 3000)) {
    const id = typeof m?.id === 'string' ? m.id : '';
    if (!id || id.includes(':') || !/^[\w.\-/]{1,120}$/.test(id)) continue;
    out.push({ id, name: shortName(m.name), context: num(m.context_length), prompt: perMillion(m.pricing?.prompt), completion: perMillion(m.pricing?.completion), bench: numbersOnly(m.benchmarks) });
  }
  return out;
}

// datasets-server /filter 응답의 행 → [{ name, rating, lower, upper, rank, votes, date }] (이름·점수가 없는 행은 뺀다)
export function cleanArenaRows(j) {
  const rows = Array.isArray(j?.rows) ? j.rows : null;
  if (!rows) throw Object.assign(new Error('format'), { code: 'format' });
  const out = [];
  for (const x of rows.slice(0, ARENA_PAGE)) {
    const r = x?.row || {};
    const name = shortName(r.model_name);
    const rating = num(r.rating);
    if (!name || rating === null) continue;
    out.push({ name, rating, lower: num(r.rating_lower), upper: num(r.rating_upper), rank: num(r.rank), votes: num(r.vote_count), date: shortName(String(r.leaderboard_publish_date ?? ''), 20) });
  }
  return out;
}

// 이 모듈이 만든 오류(code 가 net·http N·size·format·fake-only). 그 밖의 오류는 받는 쪽에서 net 으로 바꾼다
const OWN = Symbol('benchmarks');
const fail = (code, msg = code) => Object.assign(new Error(msg), { code, [OWN]: true });

// 기본 fetch: 가짜 CLI만 허용된 실행(OFFICE_CREW_FAKE_ONLY)이면 부를 때마다 막는다(시험이 fetchFn 을 안 넘겨도 바깥에 나가지 않게)
export function defaultFetch(...a) {
  if (fakeOnlyDir() !== null) throw fail('fake-only', tr('가짜 CLI만 허용된 실행(OFFICE_CREW_FAKE_ONLY)이라 바깥 주소를 부르지 않았어.'));
  return fetch(...a);
}

// AbortSignal.any 는 Node 20.3 부터 있다. 그 앞 버전(package.json 은 >=20)에서는 둘 중 먼저 멈춘 쪽을 따르는 신호를 직접 만들고,
// 요청이 끝나면 done() 으로 붙인 리스너를 뗀다(받기 한 번에 요청이 여러 번이라 멈춤 신호에 리스너가 쌓이지 않게)
export function anySignal(list) {
  if (typeof AbortSignal.any === 'function') return { signal: AbortSignal.any(list), done: () => {} };
  const c = new AbortController();
  const offs = [];
  for (const s of list) {
    if (s.aborted) { c.abort(s.reason); break; }
    const on = () => c.abort(s.reason);
    s.addEventListener('abort', on, { once: true });
    offs.push(() => s.removeEventListener('abort', on));
  }
  return { signal: c.signal, done: () => { for (const off of offs) off(); } };
}

// 받기: 인증 헤더·쿠키 없이, 다른 곳으로 넘기면 실패, 시간 제한, 크기 상한(Content-Length 와 실제로 받은 양 둘 다). 실패는 code 가 붙은 오류.
// signal: 끄거나 앱을 닫으면 받던 요청을 멈춘다(시간 제한과 묶는다)
export async function getJson(fetchFn, url, { max, timeout, signal = null }) {
  const sig = signal ? anySignal([signal, AbortSignal.timeout(timeout)]) : { signal: AbortSignal.timeout(timeout), done: () => {} };
  try { return await fetchBody(fetchFn, url, max, sig.signal); } finally { sig.done(); }
}
async function fetchBody(fetchFn, url, max, signal) {
  let r;
  try {
    r = await fetchFn(url, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'omit', redirect: 'error', signal });
  } catch (e) { throw e?.[OWN] ? e : fail('net'); } // fake-only 는 그대로, 그 밖은 net
  if (!r?.ok) throw fail(`http ${Number(r?.status) || 0}`);
  if (Number(r.headers?.get?.('content-length')) > max) throw fail('size');
  let text;
  if (r.body && typeof r.body[Symbol.asyncIterator] === 'function') {
    const parts = [];
    let n = 0;
    try {
      for await (const c of r.body) {
        n += c.byteLength;
        if (n > max) throw fail('size');
        parts.push(Buffer.from(c));
      }
    } catch (e) { throw e?.[OWN] ? e : fail('net'); } // 이 함수가 만든 size 만 그대로, 시간 초과(DOMException code 23)·ECONNRESET 같은 것은 net
    text = Buffer.concat(parts).toString('utf8');
  } else {
    text = await r.text();
    if (Buffer.byteLength(text) > max) throw fail('size');
  }
  try { return JSON.parse(text); } catch { throw fail('format'); }
}

export function arenaUrl(set, offset) {
  const q = new URLSearchParams({ dataset: ARENA_DATASET, config: set.config, split: 'latest', where: `"category"='${set.category}'`, offset: String(offset), length: String(ARENA_PAGE) });
  return `${ARENA_FILTER}?${q}`;
}

// ── 자료 맞추기(순수 함수, 시험이 바로 부른다) ──
// 가격 색인: key → 항목. 회사 앞머리를 떼서 같은 key 가 둘 이상 나오면(다른 id) 모름(null)으로 둔다
export function priceIndex(items = []) {
  const idx = new Map();
  for (const it of items) {
    const k = matchKey(it.id);
    if (!k || k.effort) continue;
    if (!idx.has(k.key)) idx.set(k.key, it);
    else if (idx.get(k.key)?.id !== it.id) idx.set(k.key, null);
  }
  return idx;
}
// 순위표 색인: 범주 → key → [{ effort, rating, lower, upper, rank, votes, name }]
export function arenaIndex(sets = {}) {
  const out = {};
  for (const [cat, s] of Object.entries(sets)) {
    const idx = new Map();
    for (const r of s?.items || []) {
      const k = matchKey(r.name);
      if (!k) continue;
      if (!idx.has(k.key)) idx.set(k.key, []);
      idx.get(k.key).push({ ...r, effort: k.effort });
    }
    out[cat] = idx;
  }
  return out;
}
// 그 노력과 같은 괄호의 행이 있으면 그 행(same: true), 없으면 점수가 가장 높은 행(same: false, 화면이 "{노력} 기준"을 붙인다)
export function arenaPick(rows, effort = '') {
  if (!rows?.length) return null;
  const hit = effort && rows.find((r) => r.effort === effort);
  if (hit) return { ...hit, same: true };
  const best = [...rows].sort((a, b) => b.rating - a.rating)[0];
  return { ...best, same: !effort && !best.effort };
}
// 카탈로그 모델 → 맞출 이름(Claude 별칭은 실제로 연결된 모델 이름 resolved)
export const modelName = (m) => String(m?.resolved || m?.id || '').replace(/\[1m\]$/i, '');
const blend = (p) => (p && p.prompt !== null && p.completion !== null ? p.prompt + p.completion : null); // 입력 + 출력 100만 토큰당 값

// 모델 하나의 자료: { key, price: 항목|null, arena: { 범주: 행[] } }
export function scoreOf(m, idx) {
  const k = matchKey(modelName(m));
  if (!k) return { key: '', price: null, arena: {} };
  const arena = {};
  for (const [cat, ix] of Object.entries(idx.arena || {})) arena[cat] = ix.get(k.key) || [];
  return { key: k.key, price: idx.price?.get(k.key) || null, arena };
}

const near = (want, supported) => {
  if (!want || !supported?.length || supported.includes(want)) return want;
  const w = EFFORT_ORDER.indexOf(want);
  return [...supported].sort((a, b) => Math.abs(EFFORT_ORDER.indexOf(a) - w) - Math.abs(EFFORT_ORDER.indexOf(b) - w))[0];
};
// 층이 보는 순위표 범주: 빌드·검수를 맡는 층은 coding, 나머지는 overall
export const layerCategory = (layer) => ((layer?.kinds || []).some((k) => k === 'build' || k === 'review') ? 'coding' : 'overall');

// 가성비 제안(저장하지 않는다): 층 표의 칸마다, 같은 AI(프로바이더) 안에서만, 지금 모델 목록에 있는 모델 중
//  ① 값이 더 싸고 점수가 통계상 비기거나 높은 것(싼 쪽 rating_upper ≥ 지금 rating_lower) ② 값이 같거나 싸고 점수가 확실히 높은 것(싼 쪽 rating_lower > 지금 rating_upper)
// 가운데 가장 싼 것(같으면 점수 높은 것)으로 바꾼 표. 지금 모델의 값이나 점수를 모르면 그 칸은 그대로(모름). 노력은 그대로 두되 새 모델이 받는 값 중 가장 가까운 값.
// → { layers, changes: [{ layerId, layer, provider, from, to, why, ratio }] }
export function scoreLayers(layers, catalog, idx) {
  const out = structuredClone(layers || []);
  const changes = [];
  for (const L of out) {
    const cat = layerCategory(L);
    for (const [pid, pick] of Object.entries(L.picks || {})) {
      if (!pick?.model) continue;
      const list = (catalog?.models?.[pid] || []).filter((m) => m?.id && !m.hidden && !m.legacy);
      const facts = (m) => {
        const s = scoreOf(m, idx);
        const a = arenaPick(s.arena[cat], pick.effort || '');
        const p = blend(s.price);
        return a && p !== null && a.lower !== null && a.upper !== null ? { m, a, p } : null;
      };
      const curM = list.find((m) => m.id === pick.model);
      const cur = curM && facts(curM);
      if (!cur) continue;
      const better = list.filter((m) => m.id !== cur.m.id).map(facts).filter(Boolean)
        .map((c) => ({ ...c, why: c.p < cur.p && c.a.upper >= cur.a.lower ? 'tie-cheaper' : c.p <= cur.p && c.a.lower > cur.a.upper ? 'better' : '' }))
        .filter((c) => c.why)
        .sort((a, b) => a.p - b.p || b.a.rating - a.a.rating)[0];
      if (!better) continue;
      const effort = pick.effort ? near(pick.effort, better.m.efforts) : '';
      L.picks[pid] = { model: better.m.id, effort };
      const side = (x) => ({ model: x.m.id, label: x.m.label || x.m.id, rating: x.a.rating, rank: x.a.rank, price: x.p });
      changes.push({ layerId: L.id, layer: L.name, provider: pid, from: side(cur), to: side(better), why: better.why, ratio: cur.p > 0 ? Math.round((better.p / cur.p) * 100) / 100 : null }); // 지금 모델이 무료면 비율 없음
    }
  }
  return { layers: out, changes };
}

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

export class ModelScores {
  // fetchFn: 시험이 가짜를 끼운다(바깥 접속 0). now: 시험이 시계를 바꾼다. onChange(view): 받기가 끝나면 화면에 알린다
  constructor({ store, dir, usage = null, fetchFn = defaultFetch, now = () => Date.now(), onChange = () => {} }) {
    Object.assign(this, { store, dir, usage, fetchFn, now, onChange });
    this.running = null;
    this.ctl = null; // 받는 중인 요청을 멈추는 손잡이(stop·cancel)
    this.timer = null;
    this.manualAt = 0;
    this.cache = new Map(); // 받은 자료 파일(openrouter·arena)을 읽은 값. 새로 쓸 때 비운다
    this.idx = new Map(); // 쓰는 자료의 fetchedAt 들 → 색인. 새로 쓸 때 비운다
    this.cancelledAt = null; // 멈춘 시도의 lastTry(메모리만). 그 시도는 하루 한 번 셈에 넣지 않는다
    this.closed = false; // stop() 뒤에는 새로 받지 않는다
  }

  mode() { const m = this.store.settings?.benchFetch; return BENCH_MODES.includes(m) ? m : 'off'; }
  use() { const u = this.store.settings?.benchUse; return BENCH_USES.includes(u) ? u : 'show'; }
  #file(n) { return path.join(this.dir, `${n}.json`); }
  #write(n, v) { fs.mkdirSync(this.dir, { recursive: true }); writeAtomic(this.#file(n), JSON.stringify(v)); this.cache.delete(n); this.idx.clear(); }
  #cached(n) { if (!this.cache.has(n)) this.cache.set(n, readJson(this.#file(n))); return this.cache.get(n); }
  state() { return readJson(this.#file('state')) || { lastTry: 0, errors: {} }; }
  openrouter() { return this.#cached('openrouter'); }
  arena() { return this.#cached('arena'); }

  // 앱을 켤 때 한 번, 그 뒤 한 시간마다 "24시간 지났나"만 본다(시험 앱은 켜지 않는다: createApp 의 detect)
  start() {
    clearInterval(this.timer);
    this.maybeRefresh().catch(() => {});
    this.timer = setInterval(() => { this.maybeRefresh().catch(() => {}); }, CHECK_MS);
    this.timer.unref?.();
  }
  stop() { clearInterval(this.timer); this.timer = null; this.closed = true; this.cancel(); }
  // 받는 중이면 멈춘다(남은 요청을 보내지 않고 파일도 쓰지 않는다). 끌 때(설정 PUT)와 앱을 닫을 때
  cancel() { this.ctl?.abort(); }

  // daily 이고 마지막 시도에서 24시간이 지났을 때만 받는다(실패한 시도도 하루에 한 번으로 센다. 끄거나 닫아서 멈춘 시도는 세지 않는다)
  async maybeRefresh() {
    if (this.closed) return null;
    if (this.mode() !== 'daily') return this.running || null;
    if (this.running) {
      const v = await this.running;
      if (v || this.closed || this.mode() !== 'daily') return v; // 멈춘 받기가 정리됐으면(null) 아래에서 한 번 더 본다(정리 중에 다시 켠 경우)
    }
    const last = Number(this.state().lastTry) || 0;
    if (last !== this.cancelledAt && this.now() - last < DAY_MS) return null;
    return this.refresh();
  }

  // "지금 받기" 단추: daily 일 때만, 15초 간격
  async refreshNow() {
    if (this.closed) return { ok: false, reason: 'closed' };
    if (this.mode() !== 'daily') return { ok: false, reason: 'mode' };
    if (this.running) return (await this.running) ? { ok: true } : { ok: false, reason: 'cancelled' }; // 멈춘 받기가 아직 정리 중이면 새로 받지 않는다
    if (this.now() - this.manualAt < MANUAL_GAP_MS) return { ok: false, reason: 'gap' };
    this.manualAt = this.now();
    await this.refresh();
    return { ok: true };
  }

  refresh() {
    if (this.closed || this.mode() !== 'daily') return Promise.resolve(null); // 꺼져 있으면(off·key) 바깥 접속 0
    if (this.running) return this.running;
    const ctl = new AbortController();
    this.ctl = ctl;
    this.running = this.#refresh(ctl.signal).finally(() => { this.running = null; if (this.ctl === ctl) this.ctl = null; });
    return this.running;
  }

  // 멈췄거나(signal) 하루 한 번 받기가 꺼졌으면 남은 요청을 보내지 않고 아무 파일도 더 쓰지 않는다
  async #refresh(signal) {
    const gone = () => signal.aborted || this.mode() !== 'daily';
    const at = this.now();
    const quit = () => { this.cancelledAt = at; return null; }; // 멈춘 뒤로는 파일을 쓰지 않는다
    this.cancelledAt = null; // 새 시도가 시작되면 지난 멈춤 표시는 지운다(같은 시각의 시도를 멈춘 것으로 보지 않게)
    const st = this.state();
    st.lastTry = at;
    st.errors ||= {};
    this.#write('state', st); // 중간에 앱이 꺼져도 하루 한 번 셈이 맞게 먼저 적는다
    let fresh = null;
    try {
      fresh = cleanOpenRouter(await getJson(this.fetchFn, OPENROUTER_MODELS, { max: OR_MAX, timeout: OR_TIMEOUT, signal }));
      st.errors.openrouter = '';
    } catch (e) { st.errors.openrouter = String(e.code || 'net'); } // 지난 자료는 그대로 둔다
    if (gone()) return quit();
    if (fresh) { this.#write('openrouter', { fetchedAt: at, source: 'daily', items: fresh }); this.#write('state', st); } // 지난 OpenRouter 오류 줄도 같이 지운다
    const old = this.arena() || { sets: {} };
    const sets = { ...(old.sets || {}) };
    const errs = [];
    for (const set of ARENA_SETS) {
      try {
        const items = [];
        for (let page = 0, total = Infinity; page < ARENA_PAGES && page * ARENA_PAGE < total; page++) {
          if (gone()) return quit();
          const j = await getJson(this.fetchFn, arenaUrl(set, page * ARENA_PAGE), { max: ARENA_MAX, timeout: ARENA_TIMEOUT, signal });
          items.push(...cleanArenaRows(j));
          total = num(j?.num_rows_total) ?? 0;
        }
        sets[set.key] = { fetchedAt: at, items }; // 한 쪽이라도 실패하면 그 셋은 지난 자료 그대로(부분 갱신 없음)
      } catch (e) { if (gone()) return quit(); errs.push(String(e.code || 'net')); }
    }
    if (gone()) return quit();
    if (errs.length < ARENA_SETS.length) this.#write('arena', { fetchedAt: at, sets });
    st.errors.arena = errs[0] || '';
    this.#write('state', st);
    this.onChange(this.view());
    return this.view();
  }

  // key 모드: OpenRouter 키로 이미 받은 /models 응답에서 정리해 둔다(새 접속 없음). off 면 아무것도 안 남긴다
  takeKeyed(baseUrl, json) {
    if (this.mode() === 'off') return;
    let host = '';
    try { host = new URL(String(baseUrl)).hostname; } catch { return; }
    if (host !== 'openrouter.ai') return;
    try {
      const items = cleanOpenRouter(json);
      this.#write('openrouter', { fetchedAt: this.now(), source: 'key', items });
      this.onChange(this.view());
    } catch { /* 형식이 다르면 지난 자료 그대로 */ }
  }

  // 쓸 자료(off 면 없음). fresh: 14일 안의 자료만
  #data({ fresh = false } = {}) {
    if (this.mode() === 'off') return null;
    const ok = (t) => !fresh || this.now() - (Number(t) || 0) <= STALE_MS;
    const or = this.openrouter();
    const ar = this.arena();
    const sets = Object.fromEntries(Object.entries(ar?.sets || {}).filter(([, s]) => ok(s?.fetchedAt)));
    const orOk = !!or && ok(or.fetchedAt);
    // 색인은 쓰는 자료의 fetchedAt 이 같으면 다시 만들지 않는다(자동 배정마다 부른다)
    const key = JSON.stringify([orOk ? [or.source, or.fetchedAt] : 0, Object.entries(sets).map(([k, s]) => [k, s?.fetchedAt])]);
    if (!this.idx.has(key)) this.idx.set(key, { price: priceIndex(orOk ? or.items : []), arena: arenaIndex(sets) });
    return this.idx.get(key);
  }

  // 화면 머리: 모드·마지막으로 받은 때·오류(코드만)·오래됨
  view() {
    const st = this.state();
    const or = this.openrouter();
    const ar = this.arena();
    const stale = (t) => !!t && this.now() - t > STALE_MS;
    return {
      mode: this.mode(), use: this.use(), lastTry: Number(st.lastTry) || 0,
      openrouter: or ? { fetchedAt: or.fetchedAt, source: or.source, count: (or.items || []).length, stale: stale(or.fetchedAt), error: st.errors?.openrouter || '' } : { fetchedAt: 0, count: 0, error: st.errors?.openrouter || '' },
      arena: ar ? { fetchedAt: ar.fetchedAt, count: Object.values(ar.sets || {}).reduce((n, s) => n + (s.items || []).length, 0), stale: stale(ar.fetchedAt), error: st.errors?.arena || '' } : { fetchedAt: 0, count: 0, error: st.errors?.arena || '' },
    };
  }

  // 모델별 표: 로그인된 AI 의 모델(CLI 는 전부, API·로컬·ACP 는 에이전트·층 표가 쓰는 모델만). 자료가 없으면 price·arena 가 null(화면은 "모름").
  // mine: 이 앱이 그 모델로 돌린 호출 수와 호출당 환산 토큰(사용량 기록 byModel, 바깥 자료 아님)
  table(catalog, used = new Set()) {
    const idx = this.#data() || { price: new Map(), arena: {} };
    const byModel = this.store.usage?.byModel || {};
    const rows = [];
    for (const p of catalog?.providers || []) {
      if (!p.loggedIn) continue;
      const list = (catalog.models?.[p.id] || []).filter((m) => m?.id && !m.hidden && !m.legacy && (p.kind === 'cli' || used.has(`${p.id}|${m.id}`))).slice(0, 40);
      const priced = list.map((m) => ({ m, s: scoreOf(m, idx) }));
      const top = Math.max(0, ...priced.map((x) => blend(x.s.price) || 0));
      for (const { m, s } of priced) {
        const b = blend(s.price);
        const u = byModel[`${p.id}|${m.id}`];
        const calls = Number(u?.calls) || 0;
        rows.push({
          provider: p.id, model: m.id, label: m.label || m.id, name: modelName(m),
          price: s.price ? { id: s.price.id, prompt: s.price.prompt, completion: s.price.completion, context: s.price.context, ratio: b !== null && top > 0 ? Math.round((b / top) * 100) / 100 : null } : null,
          arena: Object.fromEntries(Object.entries(s.arena).map(([cat, rs]) => { const a = arenaPick(rs); return [cat, a ? { name: a.name, rating: a.rating, lower: a.lower, upper: a.upper, rank: a.rank, effort: a.effort } : null]; })),
          mine: calls ? { calls, perCall: Math.round((Number(u.w) || 0) / calls), small: calls < SMALL_SAMPLE } : null,
        });
      }
    }
    return rows;
  }

  // 층 표 제안: 저장된 표가 있으면 그 표, 없으면 제안 값 표(suggestLayers)에서 시작. 자료가 없거나 꺼져 있으면 null
  suggest(catalog, t) {
    const idx = this.#data({ fresh: true });
    if (!idx) return null;
    const saved = Array.isArray(catalog?.layers) && catalog.layers.length ? catalog.layers : null;
    const base = saved || suggestLayers(catalog, t);
    return { from: saved ? 'saved' : 'suggested', ...scoreLayers(base, catalog, idx) };
  }

  // 기록만 비교에 쓸 표: 설정이 shadow 이고, 꺼져 있지 않고, 층 표가 저장돼 있을 때만(없으면 null: 기록하지 않는다)
  shadowLayers(catalog) {
    if (this.use() !== 'shadow' || !Array.isArray(catalog?.layers) || !catalog.layers.length) return null;
    const idx = this.#data({ fresh: true });
    if (!idx) return null;
    return scoreLayers(catalog.layers, catalog, idx).layers;
  }
}
