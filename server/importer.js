// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 세션 불러오기: Claude Code·Codex CLI가 남긴 대화 기록(jsonl)을 찾아 목록을 만들고, 대화를 앱 메시지 형태로 읽는다.
// 원래 기록 파일은 읽기만 한다(쓰기·이동·삭제 없음). 런타임 의존성 없음(node 기본 모듈만).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { isSecretName } from './secret-name.js';

const HEAD = 64 * 1024; // 목록용: 파일 앞부분만 읽는다
const TAIL = 64 * 1024; // 목록용: 파일 뒷부분만 읽는다
// 앞·뒤 64KB에서 제목(첫 사용자 글)이나 미리보기를 못 찾은 파일만 여기까지 더 읽는다.
// Codex 기록은 앞부분이 지침(약 260KB)으로 차 있어서 필요. 0 으로 두면 64KB만 읽는다.
const EXTEND = 512 * 1024;
const FIRST_LINE_MAX = 1024 * 1024; // 첫 줄(메타)이 64KB보다 길면 여기까지 더 읽는다
const MAX_LINE = 64 * 1024 * 1024; // 이보다 긴 줄은 건너뜀(메모리 보호)
const BIG_LINE = 256 * 1024; // 이보다 긴 줄은 base64 덩어리(이미지)를 먼저 걷어내고 해석
const PEEK = 320; // 줄 종류 판별용으로 보는 앞부분 길이
const OUT_MAX = 2000; // 화면: 도구 출력 최대 글자(더 긴 것은 '전체 보기'로 불러온 대화 원문 파일에서 읽는다)
const IN_MAX = 2000; // 화면: 도구 입력 값 하나당 최대 글자
const TEXT_MAX = 200_000; // 메시지 글 최대 글자(화면 표시용. 실제 맥락은 CLI 이어하기로 유지됨)
const BLOCKS_MAX = 500; // 메시지 하나에 담는 도구 블록 최대 수(넘으면 오래된 것부터 뺌)
// 다른 AI 에게 넘기는 대화 전체 파일과 화면의 '전체 보기'에 싣는 도구 입력·출력(결정 0008 개정 2026-12-08).
// 한 건의 입력·출력은 각각 상한까지. 읽을 때의 합계는 본 대화(도구 입력·출력·생각)가 IO_TOTAL, 하위 에이전트 기록(글·도구·생각)이 따로 SUB_IO_TOTAL:
// 넘으면 시각이 가장 오래된 것부터 뺀다(하위 에이전트 기록이 본 대화의 최근 도구 입력·출력을 밀어내지 않게 몫을 나눈다)
export const TOOL_IN_FULL = 4000;
export const TOOL_OUT_FULL = 8000;
export const IO_TOTAL = 4_000_000;
export const SUB_IO_TOTAL = 1_000_000;
const THINK_MAX = 8000; // 생각 글 한 덩어리
export const SUB_MSGS = 200; // 하위 에이전트 기록 하나에 싣는 메시지 수(첫 메시지 + 마지막 것들)
const SUB_TEXT = 4000; // 하위 에이전트 메시지 글 최대
const SUBS_MAX = 50; // 메시지 하나에 붙이는 하위 에이전트 기록 수
const SUB_FILES = 200; // 한 세션에서 읽는 하위 에이전트 기록 파일 수
const OLD_SUB_SCAN = 500; // 옛 형식(<프로젝트>/agent-*.jsonl) 하위 에이전트 기록을 찾을 때 앞부분을 열어 보는 파일 수
// 기록 안의 이미지 데이터: 하나·합계·개수 상한(넘으면 자리표시 글만 남긴다)
export const IMAGE_MAX = 5 * 1024 * 1024;
export const IMAGES_TOTAL = 50 * 1024 * 1024;
const IMAGES_COUNT = 300;
const PREVIEW_MAX = 120;
const TITLE_MAX = 100;
const CONCURRENCY = 16;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/; // 경로 문자(. / \ : %)가 없는 세션 id만 받는다
const UUID_IN_NAME = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl(?:\.zst)?$/i;
const HAS_ZSTD = typeof zlib.createZstdDecompress === 'function'; // .zst 압축 기록은 Node 22.15+ 에서만 읽는다

const CLAUDE_TOP = new Set(['summary', 'custom-title', 'ai-title', 'last-prompt', 'user', 'assistant']);
const CODEX_SKIP_ITEM = new Set(['reasoning', 'agent_message', 'additional_tools', 'compaction', 'ghost_snapshot']);
const CODEX_LEGACY_ITEM = new Set(['message', 'function_call', 'function_call_output', 'custom_tool_call', 'custom_tool_call_output', 'local_shell_call', 'local_shell_call_output', 'web_search_call', 'reasoning']);

const fail = (status, message) => Object.assign(new Error(message), { status });
const claudeRoot = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
const codexRoot = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

function safeIsDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

// 문자열이 JSON 모양이면 풀어서, 아니면 그대로
function parseMaybe(v) {
  if (typeof v !== 'string' || !/^\s*[[{]/.test(v)) return v;
  try { return JSON.parse(v); } catch { return v; }
}

// 도구 입력이 크면(파일 통째 쓰기 등) 값마다 잘라서 세션 파일이 부풀지 않게. st.cut: 실제로 자른 값이 있었는지(화면의 "전체 보기")
function clipInput(v, st = {}) {
  const c = (s) => { if (s.length > IN_MAX) st.cut = true; return clip(s, IN_MAX); };
  if (v == null || typeof v !== 'object') return typeof v === 'string' ? c(v) : v;
  const s = JSON.stringify(v) ?? '';
  if (s.length <= IN_MAX) return v;
  if (Array.isArray(v)) return c(s);
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (typeof x === 'string') out[k] = c(x);
    else { const j = JSON.stringify(x) ?? ''; out[k] = j.length > IN_MAX ? c(j) : x; }
  }
  return out;
}

// 글을 n 자까지 자르고 잘린 글자 수를 같이 돌려준다
const cutTo = (s, n) => (s.length > n ? { s: s.slice(0, n), omitted: s.length - n } : { s, omitted: 0 });

// 글에 박힌 base64 data URL(그림 데이터)은 걷어낸다: 그림은 이미지 항목에서만 저장하고, 글(도구 출력 등)에는 수 MB 의 데이터가 들어가지 않게
const DATA_URL = /data:[\w/+.-]+;base64,[A-Za-z0-9+/=\s]{16,}/g;
const noData = (s) => (s.includes(';base64,') ? s.replace(DATA_URL, 'data:,') : s);

// 넘기는 파일용 도구 입력: 객체는 "이름: 값" 한 줄씩(값이 길면 값마다 먼저 자른다), 전체도 max 까지.
// 이름이 비밀값처럼 보이는 키(token·apiKey·password 등, 설정 화면과 같은 판별)의 값은 가린다
export function fullInput(v, max) {
  let omitted = 0;
  const val = (x) => {
    let s = noData(typeof x === 'string' ? x : (JSON.stringify(x) ?? ''));
    if (s.length > max) { omitted += s.length - max; s = s.slice(0, max); }
    return s;
  };
  let s = v == null ? '' : typeof v !== 'object' || Array.isArray(v) ? val(v)
    : Object.entries(v).map(([k, x]) => `${k}: ${isSecretName(k) && x !== '' && x != null ? '•••' : val(x)}`).join('\n');
  if (s.length > max) { omitted += s.length - max; s = s.slice(0, max); }
  return { s, omitted };
}

// 합계 상한 장부: 올린 것을 시각(at) 순서로 보고, 합계가 max 를 넘으면 시각이 가장 오래된 것부터 drop 으로 비운다(마지막 하나는 남긴다).
// 하위 에이전트 기록처럼 시간 순서와 다르게 늦게 읽는 것도 시각으로 줄 세운다(힙). refund: 버린 메시지의 몫을 돌려받는다
class Ledger {
  constructor(max) { this.max = max; this.total = 0; this.live = 0; this.heap = []; this.seq = 0; }
  #less(a, b) { return a.at < b.at || (a.at === b.at && a.seq < b.seq); }
  #up(i) { const h = this.heap; while (i > 0) { const p = (i - 1) >> 1; if (!this.#less(h[i], h[p])) break; [h[i], h[p]] = [h[p], h[i]]; i = p; } }
  #down(i) {
    const h = this.heap;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < h.length && this.#less(h[l], h[m])) m = l;
      if (r < h.length && this.#less(h[r], h[m])) m = r;
      if (m === i) return;
      [h[i], h[m]] = [h[m], h[i]];
      i = m;
    }
  }
  #pop() { const h = this.heap; const top = h[0]; const last = h.pop(); if (h.length) { h[0] = last; this.#down(0); } return top; }
  add(size, at, drop) {
    if (!(size > 0)) return null;
    const e = { size, at: Number(at) || 0, seq: ++this.seq, drop, dead: false };
    this.heap.push(e);
    this.#up(this.heap.length - 1);
    this.total += size;
    this.live++;
    while (this.total > this.max && this.live > 1 && this.heap.length) {
      const x = this.#pop();
      if (x.dead) continue;
      x.dead = true;
      this.total -= x.size;
      this.live--;
      x.drop();
    }
    return e;
  }
  refund(e) {
    if (!e || e.dead) return;
    e.dead = true;
    this.total -= e.size;
    this.live--;
  }
}

// 여러 형식의 내용 블록 → 글. 이미지 같은 바이너리는 표시만 남긴다
function blockText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    return c.map((x) => {
      if (typeof x === 'string') return x;
      if (['text', 'input_text', 'output_text'].includes(x?.type)) return x.text ?? '';
      if (x?.type === 'image' || x?.type === 'input_image') return '[이미지]';
      return `[${x?.type || '첨부'}]`;
    }).join('\n');
  }
  if (c && typeof c === 'object') return typeof c.content === 'string' ? c.content : JSON.stringify(c);
  return c == null ? '' : String(c);
}

// ── 대화 조립기: 사용자 글 1개 = 메시지 1개, 다음 사용자 글 전까지의 AI 글·도구 = AI 메시지 1개 ──
// 메시지마다 화면용 도구 입력·출력(input·output, 2000자)과 넘기는 파일용(fi·fo, 넉넉한 상한, ic·oc 는 잘린 글자 수)을 같이 든다.
// 하위 에이전트 기록 조립기(sub)는 화면용 입력·출력을 만들지 않는다(화면은 펼칠 때 원문 파일의 행을 읽는다).
// pos: 그 도구·생각·하위 에이전트 기록이 나온 때까지 쌓인 글 길이(파일에 글과 도구를 시간 순서로 섞어 적는다)
class Builder {
  // opt: think(생각 글을 싣는다), io(합계 상한 장부 Ledger. 하위 에이전트 조립기끼리 같이 쓴다), img(이미지 상한·저장 상태), sub(하위 에이전트 기록 조립기)
  constructor(max, provider, keepOlder = false, opt = {}) {
    this.max = max;
    this.older = keepOlder ? [] : null; // max 를 넘어 화면에서 빠진 메시지(다른 AI에게 건넬 대화 전체용)
    this.provider = provider;
    this.list = [];
    this.total = 0;
    this.users = 0;
    this.cur = null;
    this.tools = new Map();
    this.model = '';
    this.firstUser = '';
    this.firstAt = 0;
    this.seq = 0;
    this.think = !!opt.think;
    this.io = opt.io || new Ledger(opt.sub ? SUB_IO_TOTAL : IO_TOTAL);
    this.img = opt.img || null;
    this.sub = !!opt.sub;
    this.skipped = 0; // 하위 에이전트 기록: 첫 메시지와 마지막 것들 사이에서 뺀 메시지 수
    this.ent = new WeakMap(); // 메시지·도구·생각 → 장부에 올린 항목들(뺄 때 몫을 돌려받는다)
    this.textMax = opt.sub ? SUB_TEXT : TEXT_MAX;
  }

  // 합계 상한 장부에 올린다(obj 의 몫으로 기억해 둔다). 넘으면 시각이 가장 오래된 것부터 비운다
  spend(obj, size, at, drop) {
    const e = this.io.add(size, at, drop);
    if (!e) return;
    const list = this.ent.get(obj);
    if (list) list.push(e); else this.ent.set(obj, [e]);
  }

  // 버리는 메시지의 몫을 장부에서 돌려받는다(버릴 것에 예산을 쓰지 않게)
  #refund(m) {
    for (const o of [m, ...(m.blocks || []), ...(m.think || [])]) for (const e of this.ent.get(o) || []) this.io.refund(e);
    for (const b of m.blocks || []) if (this.tools.get(b.id) === b) this.tools.delete(b.id);
  }

  #push(m) {
    this.list.push(m);
    this.total++;
    if (!this.firstAt && m.createdAt) this.firstAt = m.createdAt;
    // 하위 에이전트 기록은 첫 메시지와 마지막 SUB_MSGS-1 개만 남긴다: 읽는 동안 가운데 것을 바로 빼고 그 몫을 돌려받는다
    if (this.sub && this.list.length > SUB_MSGS) {
      const d = this.list.splice(1, 1)[0];
      this.#refund(d);
      this.skipped++;
      return;
    }
    if (this.list.length > this.max) { // 마지막 max개만 유지
      const d = this.list.shift();
      if (this.older) {
        for (const b of d.blocks) { b.input = undefined; b.output = ''; } // 화면에 안 싣는 메시지는 넘기는 파일용(fi·fo)만 남긴다
        this.older.push(d);
      } else this.#refund(d);
    }
  }

  user(text, at, attachments = []) {
    this.cur = null;
    this.tools.clear();
    this.users++;
    if (!this.firstUser) this.firstUser = text;
    const m = { role: 'user', text: clip(noData(text), this.textMax), createdAt: at, status: 'done', attachments, blocks: [] };
    this.#push(m);
    if (this.sub) this.spend(m, m.text.length, at, () => { m.text = ''; m.gone = true; });
  }

  #agent(at) {
    if (!this.cur) {
      this.cur = { role: 'agent', text: '', createdAt: at, status: 'done', attachments: [], blocks: [], provider: this.provider, model: this.model };
      this.#push(this.cur);
    }
    return this.cur;
  }

  text(t, at) {
    const m = this.#agent(at);
    if (m.text.length >= this.textMax) return;
    const was = m.text.length;
    const s = noData(String(t ?? ''));
    m.text = clip(m.text ? `${m.text}\n\n${s}` : s, this.textMax);
    if (this.sub) this.spend(m, m.text.length - was, at, () => { m.text = ''; m.gone = true; });
  }

  tool(id, name, input, at, status = 'done') {
    const m = this.#agent(at);
    const f = fullInput(input, TOOL_IN_FULL);
    const blk = { id: typeof id === 'string' && id ? id : `blk-${++this.seq}`, kind: 'tool', name: String(name || '도구'), status, fi: f.s, ic: f.omitted, fo: '', oc: 0, pos: m.text.length, at };
    if (!this.sub) { // 화면용 입력(값마다 2,000자). 실제로 자른 값이 있으면 "전체 보기"를 단다
      const cut = {};
      blk.input = clipInput(input, cut);
      blk.output = '';
      if (cut.cut) blk.cutIn = true;
    }
    m.blocks.push(blk);
    if (m.blocks.length > BLOCKS_MAX) {
      const d = m.blocks.shift();
      for (const e of this.ent.get(d) || []) this.io.refund(e);
      m.toolsOmitted = (m.toolsOmitted || 0) + 1;
    }
    if (id) this.tools.set(id, blk);
    this.spend(blk, blk.fi.length, at, () => { blk.ic += blk.fi.length; blk.fi = ''; blk.gone = true; });
  }

  // 결과를 받을 도구가 이 메시지에 있는지(없는 도구의 결과 그림은 저장하지 않는다)
  has(id) { return this.tools.has(id); }

  // 이 조립기가 장부에 올린 몫을 모두 돌려받는다(붙일 자리가 없어 버리는 하위 에이전트 기록)
  release() { for (const m of this.list) this.#refund(m); }

  result(id, out, isError, images = []) {
    const blk = this.tools.get(id);
    if (!blk) return;
    const s = noData(String(out ?? ''));
    if (!this.sub) { blk.output = clip(s, OUT_MAX); if (s.length > OUT_MAX) blk.cutOut = true; }
    const f = cutTo(s, TOOL_OUT_FULL);
    blk.fo = f.s;
    blk.oc = f.omitted;
    if (images.length) blk.images = images;
    if (isError) blk.status = 'error';
    this.tools.delete(id);
    this.spend(blk, blk.fo.length, blk.at, () => { blk.oc += blk.fo.length; blk.fo = ''; blk.gone = true; });
  }

  // 원본 기록에 평문으로 있는 생각 글(켰을 때만). 서명·암호화된 생각 데이터는 부르는 쪽이 넘기지 않는다
  thinking(t, at) {
    if (!this.think) return;
    const s = noData(String(t ?? '').trim());
    if (!s) return;
    const m = this.#agent(at);
    const f = cutTo(s, THINK_MAX);
    const th = { x: f.s, more: f.omitted, pos: m.text.length };
    (m.think ||= []).push(th);
    this.spend(th, th.x.length, at, () => { th.more += th.x.length; th.x = ''; th.gone = true; });
  }

  // 하위 에이전트 기록(rec.b: 그 기록의 조립기)을 지금 AI 메시지에 붙인다(본 기록 안에 섞여 나온 서브에이전트 줄)
  addSub(rec, at) {
    const m = this.#agent(at);
    if ((m.subs ||= []).length >= SUBS_MAX) return false;
    rec.pos = m.text.length;
    m.subs.push(rec);
    return true;
  }

  // 따로 있는 하위 에이전트 기록 파일(finishSub 로 이미 줄인 것): 그 기록이 시작된 시각 직전의 AI 메시지(없으면 첫 AI 메시지) 끝에 붙인다
  attachSub(rec) {
    let first = null;
    let best = null;
    for (const m of this.older ? [...this.older, ...this.list] : this.list) {
      if (m.role !== 'agent') continue;
      first ||= m;
      if (!rec.at || !m.createdAt || m.createdAt <= rec.at) best = m;
    }
    const m = best || first;
    if (!m || (m.subs ||= []).length >= SUBS_MAX) return false;
    // 그 기록이 시작되기 전에 부른 마지막 도구 바로 뒤(대개 그 서브에이전트를 띄운 도구), 그런 도구가 없으면 글 끝
    const call = rec.at ? m.blocks.filter((x) => x.at && x.at <= rec.at).at(-1) : null;
    rec.pos = call ? call.pos : m.text.length;
    m.subs.push(rec);
    return true;
  }

  // 기록 안의 base64 이미지: 상한 안이면 데이터를 풀어 둔 자리표시({ pending, mime })를, 아니면 null(부르는 쪽은 "[이미지]" 글만 남긴다).
  // 파일로 저장하는 것은 다 읽은 뒤 실제로 남은 메시지·도구에 붙은 것만(saveImages): 버려진 도구·메시지의 그림이 업로드 폴더에 남지 않게
  image(mime, data) {
    const st = this.img;
    if (!st || typeof data !== 'string' || !data) return null;
    const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
    const bytes = Math.floor((data.length * 3) / 4) - pad;
    if (bytes > IMAGE_MAX) { st.skip.size++; return null; }
    if (st.count >= IMAGES_COUNT) { st.skip.count++; return null; }
    if (st.bytes + bytes > IMAGES_TOTAL) { st.skip.total++; return null; }
    const buf = Buffer.from(data, 'base64');
    if (!buf.length) { st.skip.kind++; return null; }
    st.bytes += buf.length;
    st.count++;
    return { pending: buf, mime: String(mime || '').toLowerCase() };
  }
}

// 다 읽은 뒤 남은 메시지·도구에 붙은 그림만 파일로 저장한다(형식이 안 맞으면 빼고 skip.kind 로 센다)
function saveImages(msgs, st) {
  const save = (a) => {
    if (!a?.pending) return a;
    let meta = null;
    try { meta = st.save(a.pending, a.mime); } catch { meta = null; }
    if (!meta) { st.skip.kind++; return null; }
    if (meta.reused) { st.reused++; const { reused, ...rest } = meta; return rest; }
    st.saved++;
    return meta;
  };
  for (const m of msgs) {
    if (m.attachments?.length) m.attachments = m.attachments.map(save).filter(Boolean);
    for (const b of m.blocks || []) if (b.images?.length) b.images = b.images.map(save).filter(Boolean);
  }
}

// 하위 에이전트 기록 → 메시지 목록(조립기가 읽는 동안 이미 첫 메시지와 마지막 것들만 남겼다, 빠진 수는 skipped)
function finishSub(rec) {
  const b = rec.b;
  return {
    label: String(rec.label || '').slice(0, 80), at: rec.at || b.firstAt || 0, pos: rec.pos || 0, skipped: b.skipped,
    messages: b.list.map((m) => ({ role: m.role, text: m.text, createdAt: m.createdAt, blocks: m.blocks, ...(m.think ? { think: m.think } : {}), ...(m.gone ? { gone: true } : {}) })),
  };
}

/**
 * 불러온 메시지 → 세션에 싣는 화면용 메시지. 넘기는 파일용 필드(fi·fo 등)는 빼고, 화면에서 실제로 잘렸고 원문 파일에 더 긴 것이 남은 도구 블록에 more,
 * 합계 상한으로 원문을 뺀 도구 블록에 gone. 생각 글은 접힌 생각 블록 하나로(상한으로 뺀 것이 있으면 gone),
 * 하위 에이전트 기록은 요약({label, n, at})만(펼치면 불러온 대화 원문 파일에서 읽는다)
 */
export function forScreen(m) {
  const { think, subs, older, ...rest } = m;
  const blocks = (m.blocks || []).map(({ fi, fo, ic, oc, pos, gone, at, cutIn, cutOut, ...b }) => ({
    ...b, ...((cutIn || cutOut) && !gone ? { more: true } : {}), ...(gone ? { gone: true } : {}),
  }));
  if (think?.length) {
    const text = think.map((x) => x.x).filter(Boolean).join('\n\n');
    const gone = think.some((x) => x.gone);
    if (text || gone) blocks.unshift({ id: 'thinking', kind: 'thinking', text: clip(text, THINK_MAX), status: 'done', ...(gone ? { gone: true } : {}) });
  }
  return { ...rest, blocks, ...(subs?.length ? { subs: subs.map((r) => ({ label: r.label, n: r.messages.length + (r.skipped || 0), at: r.at })) } : {}) };
}

// Codex 옛 버전은 같은 대화를 event_msg 로도 적어서, response_item 쪽에 사용자 글이 있으면 그걸 쓴다
const pick = (b, fb) => (b.users > 0 || !fb.total ? b : fb);

function newState() {
  return { cwd: '', cwds: new Set(), lastAt: 0, model: '', meta: null, summary: '', customTitle: '', aiTitle: '', lastPrompt: '' };
}

// ── Claude Code 기록 ──
// 자동 삽입(명령 출력·시스템 알림·작업 알림 등)은 빈 글로 만들어 대화에서 뺀다
function claudeUserText(t) {
  let s = String(t ?? '');
  const cmd = /<command-name>([\s\S]*?)<\/command-name>/.exec(s);
  if (cmd) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(s)?.[1]?.trim();
    return `${cmd[1].trim()}${args ? ` ${args}` : ''}`;
  }
  const bash = /^\s*<bash-input>([\s\S]*?)<\/bash-input>/.exec(s);
  if (bash) return `! ${bash[1].trim()}`;
  s = s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  if (!s) return '';
  if (/^<(local-command-stdout|local-command-stderr|local-command-caveat|task-notification|bash-stdout|bash-stderr|user-prompt-submit-hook|command-message)\b/.test(s)) return '';
  if (/^\[Request interrupted by user/.test(s)) return '';
  return s;
}

// Claude 이미지 블록({type:'image', source:{type:'base64', media_type, data}}): 저장했으면 첨부 정보
const claudeImage = (x, b) => (x?.source?.type === 'base64' ? b.image(x.source.media_type, x.source.data) : null);

// 도구 결과 내용 → { 글, 저장할 이미지들 }. 결과를 받을 도구가 없으면(id 를 모름) 그림은 풀지 않는다
function claudeResult(content, b, id) {
  const images = [];
  if (Array.isArray(content) && b.has(id)) for (const x of content) if (x?.type === 'image') { const a = claudeImage(x, b); if (a) images.push(a); }
  return { text: blockText(content), images };
}

function claudeUser(o, b, at) {
  if (o.isMeta || o.isCompactSummary || o.isVisibleInTranscriptOnly) return;
  const c = o.message?.content;
  const parts = [];
  const atts = [];
  if (typeof c === 'string') parts.push(claudeUserText(c));
  else if (Array.isArray(c)) {
    for (const x of c) {
      if (!x || typeof x !== 'object') continue;
      if (x.type === 'tool_result') { const r = claudeResult(x.content, b, x.tool_use_id); b.result(x.tool_use_id, r.text, !!x.is_error, r.images); }
      else if (x.type === 'text') parts.push(claudeUserText(x.text));
      else if (x.type === 'image') { parts.push('[이미지]'); const a = claudeImage(x, b); if (a) atts.push(a); }
      else if (x.type === 'document') parts.push('[문서]');
    }
  }
  const text = parts.filter(Boolean).join('\n');
  if (text) b.user(text, at, atts);
}

function claudeAssistant(o, b, st, at) {
  const msg = o.message || {};
  if (msg.model && msg.model !== '<synthetic>') st.model = b.model = msg.model;
  const c = msg.content;
  if (typeof c === 'string') { if (c.trim()) b.text(c, at); return; }
  if (!Array.isArray(c)) return;
  for (const x of c) {
    if (!x || typeof x !== 'object') continue;
    if (x.type === 'text') { if (x.text?.trim() && x.text.trim() !== '(no content)') b.text(x.text, at); }
    else if (x.type === 'tool_use' || x.type === 'server_tool_use') b.tool(x.id, x.name, x.input, at);
    else if (typeof x.type === 'string' && x.type.endsWith('_tool_result')) { const r = claudeResult(x.content, b, x.tool_use_id); b.result(x.tool_use_id, r.text, false, r.images); }
    // 생각(thinking)은 평문 글(thinking)만, 켰을 때만 싣는다. 서명(signature)과 가려진 생각(redacted_thinking)의 데이터는 싣지 않는다
    else if (x.type === 'thinking' && typeof x.thinking === 'string') b.thinking(x.thinking, at);
  }
}

const isToolResultLine = (o) => Array.isArray(o.message?.content) && o.message.content.some((x) => x?.type === 'tool_result');

// opt.subs: 본 기록 안의 서브에이전트 줄(isSidechain)을 하위 에이전트 기록으로 묶어 그때의 AI 메시지에 붙인다(끄면 뺀다)
// opt.inSub: 하위 에이전트 기록 파일 자체를 읽는 중(그 안의 줄은 모두 그 기록의 대화다)
// opt.subIo: 하위 에이전트 기록이 같이 쓰는 합계 장부(본 대화의 장부와 따로)
function claudeHandler(st, b, opt = {}) {
  const side = opt.subs ? new Map() : null;
  const sidechain = (o) => {
    const key = String(o.agentId || '');
    const at = Date.parse(o.timestamp) || st.lastAt;
    let cur = side.get(key);
    if (!cur || (o.type === 'user' && o.parentUuid == null && !isToolResultLine(o))) {
      cur = { label: key, at, b: new Builder(Infinity, 'claude', false, { think: b.think, io: opt.subIo, sub: true }) };
      side.set(key, cur);
      if (!b.addSub(cur, at)) cur.b = new Builder(Infinity, 'claude', false, { sub: true }); // 붙일 자리가 없으면 버린다
    }
    if (o.type === 'user') claudeUser(o, cur.b, at);
    else claudeAssistant(o, cur.b, { model: '' }, at);
  };
  return (o) => {
    if (!o || typeof o !== 'object') return;
    if (o.isSidechain && !opt.inSub) { // 서브에이전트 줄: 본 대화에는 섞지 않는다
      if (side && (o.type === 'user' || o.type === 'assistant')) sidechain(o);
      return;
    }
    const at = Date.parse(o.timestamp) || 0;
    if (at) st.lastAt = at;
    if (typeof o.cwd === 'string' && o.cwd) {
      if (!st.cwd) st.cwd = o.cwd;
      if (st.cwds.size < 20) st.cwds.add(o.cwd);
    }
    const when = at || st.lastAt;
    switch (o.type) {
      case 'summary': if (o.summary) st.summary = String(o.summary); break;
      case 'custom-title': if (o.customTitle) st.customTitle = String(o.customTitle); break;
      case 'ai-title': if (o.aiTitle) st.aiTitle = String(o.aiTitle); break;
      case 'last-prompt': if (o.lastPrompt) st.lastPrompt = String(o.lastPrompt); break;
      case 'user': claudeUser(o, b, when); break;
      case 'assistant': claudeAssistant(o, b, st, when); break;
      default: break;
    }
  };
}

// claude --resume 은 같은 폴더에서만 찾으므로, 프로젝트 폴더 이름(경로의 영숫자 외 문자를 '-'로 바꾼 것)과 맞는 cwd 를 고른다
function claudeCwd(st, dirName) {
  for (const c of st.cwds) if (c.replace(/[^a-zA-Z0-9]/g, '-') === dirName) return c;
  return st.cwd || '';
}

// ── Codex CLI 기록 ──
const stripRole = (t) => t.replace(/^\s*<역할 지침>[\s\S]*?<\/역할 지침>\s*/, ''); // 이 앱이 붙인 역할 지침

// 옛 형식(종류 표시 없음)에서 자동 삽입 글 판별: AGENTS.md 지침, 태그 하나로 통째로 감싼 덩어리(<environment_context> 등)
function codexAuto(t) {
  const s = t.trim();
  if (!s) return true;
  if (/^# AGENTS\.md instructions/i.test(s)) return true;
  if (/^<\/?image\b[^>]*>$/.test(s)) return true;
  const m = /^<([A-Za-z_][\w-]*)[^>]*>/.exec(s);
  return !!m && s.endsWith(`</${m[1]}>`);
}

// Codex 이미지 항목(input_image): image_url 이 data:<형식>;base64,<데이터> 이면 저장
function codexImage(c, b) {
  const u = typeof c?.image_url === 'string' ? c.image_url : typeof c?.image_url?.url === 'string' ? c.image_url.url : '';
  const m = /^data:([\w/+.-]+);base64,/.exec(u);
  return m ? b.image(m[1], u.slice(m[0].length)) : null;
}

function codexUserText(p, b) {
  const content = Array.isArray(p.content) ? p.content : [];
  // 새 형식은 항목마다 종류(user.text / agents_md.instructions / environments.environment_context …)가 붙어 있다
  const kinds = p.internal_chat_message_metadata_passthrough?.content_item_kinds;
  const useKinds = Array.isArray(kinds) && kinds.length === content.length;
  const parts = [];
  const atts = [];
  content.forEach((c, i) => {
    if (!c || typeof c !== 'object') return;
    if (useKinds && !String(kinds[i]).startsWith('user.')) return;
    if (c.type === 'input_image' || c.type === 'image') { parts.push('[이미지]'); const a = codexImage(c, b); if (a) atts.push(a); return; }
    if (typeof c.text !== 'string') return;
    const t = stripRole(c.text);
    if (useKinds ? (!t.trim() || /^\s*<\/?image\b[^>]*>\s*$/.test(t)) : codexAuto(t)) return;
    parts.push(t.trim());
  });
  return { text: parts.join('\n'), atts };
}

// 도구 출력: 문자열(옛 형식은 {"output","metadata":{"exit_code"}} JSON), 배열(input_text/input_image), 객체.
// b 가 null 이면(결과를 받을 도구가 없음) 그림은 풀지 않는다
function codexOutput(out, b) {
  if (typeof out === 'string') {
    const j = parseMaybe(out);
    if (j && typeof j === 'object' && !Array.isArray(j) && typeof j.output === 'string') {
      const code = j.metadata?.exit_code;
      return { text: j.output, error: typeof code === 'number' && code !== 0, images: [] };
    }
    return { text: out, error: false, images: [] };
  }
  const list = Array.isArray(out) ? out : Array.isArray(out?.content) ? out.content : [];
  const images = b ? list.filter((c) => c?.type === 'input_image').map((c) => codexImage(c, b)).filter(Boolean) : [];
  if (out && typeof out === 'object' && !Array.isArray(out)) return { text: blockText(out.content ?? out), error: out.success === false, images };
  return { text: blockText(out), error: false, images };
}

function codexItem(p, b, at) {
  const t = p.type;
  if (t === 'message') {
    if (p.role === 'user') {
      const u = codexUserText(p, b);
      if (u.text) b.user(u.text, at, u.atts);
    } else if (p.role === 'assistant') {
      for (const c of p.content || []) if (typeof c?.text === 'string' && c.text.trim()) b.text(c.text, at);
    }
    return; // developer/system 지침은 대화가 아님
  }
  // 생각(reasoning): 요약(summary)·본문(content)의 평문 글만, 켰을 때만. 암호화된 데이터(encrypted_content)는 싣지 않는다
  if (t === 'reasoning') {
    if (b.think) for (const c of [...(Array.isArray(p.summary) ? p.summary : []), ...(Array.isArray(p.content) ? p.content : [])]) if (typeof c?.text === 'string') b.thinking(c.text, at);
    return;
  }
  if (typeof t !== 'string' || CODEX_SKIP_ITEM.has(t)) return;
  if (t.endsWith('_call_output')) {
    const id = p.call_id || p.id;
    const r = codexOutput(p.output, b.has(id) ? b : null);
    b.result(id, r.text, r.error, r.images);
    return;
  }
  if (t.endsWith('_call')) {
    let name = p.name;
    let input = p.arguments ?? p.input ?? p.action;
    if (t === 'web_search_call') { name = '웹 검색'; input = p.action || {}; }
    else if (t === 'local_shell_call') { name = '명령 실행'; input = p.action?.command ? { command: [].concat(p.action.command).join(' ') } : p.action; }
    else if (p.namespace) name = `${p.namespace}.${p.name}`;
    b.tool(p.call_id || p.id, name || t, parseMaybe(input), at, p.status === 'failed' ? 'error' : 'done');
  }
}

function codexHandler(st, b, fb) {
  return (o) => {
    if (!o || typeof o !== 'object') return;
    let kind = o.type;
    let p = o.payload;
    if (!p && !kind && o.id && o.timestamp) { kind = 'session_meta'; p = o; } // 아주 옛 형식 첫 줄
    else if (!p && CODEX_LEGACY_ITEM.has(kind)) { kind = 'response_item'; p = o; } // 감싸지 않은 옛 형식 항목
    if (!p || typeof p !== 'object') return;
    const at = Date.parse(o.timestamp) || 0;
    if (at) st.lastAt = at;
    const when = at || st.lastAt;
    switch (kind) {
      case 'session_meta':
        if (!st.meta) { st.meta = p; if (p.cwd) st.cwd = String(p.cwd); }
        break;
      case 'turn_context':
        if (p.model) st.model = b.model = fb.model = String(p.model);
        if (!st.cwd && p.cwd) st.cwd = String(p.cwd);
        break;
      case 'response_item': codexItem(p, b, when); break;
      case 'event_msg':
        if (p.type === 'user_message') {
          const t = stripRole(String(p.message ?? ''));
          const imgs = (p.images?.length || 0) + (p.local_images?.length || 0);
          const text = [codexAuto(t) ? '' : t.trim(), ...Array(imgs).fill('[이미지]')].filter(Boolean).join('\n');
          if (text) fb.user(text, when);
        } else if (p.type === 'agent_message' && typeof p.message === 'string' && p.message.trim()) fb.text(p.message, when);
        else if (p.type === 'agent_reasoning' && typeof p.text === 'string') fb.thinking(p.text, when);
        break;
      default: break;
    }
  };
}

// 서브에이전트(검토자 포함) 스레드는 사용자가 직접 한 대화가 아니라서 목록에서 뺀다
function isCodexSub(meta) {
  if (!meta) return false;
  const src = meta.source;
  if (src && typeof src === 'object' && 'subagent' in src) return true;
  return meta.thread_source === 'subagent' || meta.thread_source === 'guardian_review';
}

// 서브에이전트 스레드의 부모 스레드 id 와 이름표(불러올 때 부모 세션의 하위 에이전트 기록으로 붙인다)
function codexSubInfo(meta) {
  const sub = meta?.source?.subagent;
  const parent = meta?.parent_thread_id || sub?.parent_thread_id || (meta?.session_id && meta.session_id !== meta.id ? meta.session_id : '');
  const label = meta?.agent_nickname || meta?.agent_role || (typeof sub === 'string' ? sub : Object.values(sub || {}).find((v) => typeof v === 'string')) || meta?.thread_source || '';
  return { parent: String(parent || ''), label: oneLine(label).slice(0, 80) };
}

// ── 줄 판별·해석 ──
// 앞부분만 보고 필요 없는 줄(토큰 집계·추론·스냅샷 등)은 JSON 해석 없이 건너뛴다. think: 생각(reasoning) 줄도 읽는다
function wanted(source, head, think = false) {
  if (source === 'claude') {
    const m = /^\{"type":"([\w-]+)"/.exec(head);
    return m ? CLAUDE_TOP.has(m[1]) : true;
  }
  const t = /"type":"([\w-]+)"/.exec(head)?.[1];
  if (!t) return true;
  if (t === 'session_meta' || t === 'turn_context') return true;
  if (t === 'response_item') {
    const pt = /"payload":\{"type":"([\w-]+)"/.exec(head)?.[1];
    if (!pt) return true;
    if (pt === 'reasoning') return think;
    if (CODEX_SKIP_ITEM.has(pt)) return false;
    return !(pt === 'message' && /"role":"(developer|system)"/.test(head));
  }
  if (t === 'event_msg') return new RegExp(`"payload":\\{"type":"(user_message|agent_message${think ? '|agent_reasoning' : ''})"`).test(head);
  if (t === 'reasoning') return think;
  return CODEX_LEGACY_ITEM.has(t);
}

// keepData: 긴 줄의 base64 이미지 데이터를 걷어내지 않는다(이미지를 저장할 때)
function parseText(s, keepData = false) {
  if (s.length > BIG_LINE && !keepData) {
    s = s.replace(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+/g, 'data:,').replace(/"data":"[A-Za-z0-9+/=]{256,}"/g, '"data":""');
  }
  try { return JSON.parse(s); } catch { return null; } // 깨진 줄은 무시
}

function handlerFor(source, st, b, fb, opt = {}) {
  return source === 'claude' ? claudeHandler(st, b, opt) : codexHandler(st, b, fb);
}

function feedLines(source, st, lines) {
  const b = new Builder(Infinity, source);
  const fb = new Builder(Infinity, source);
  const h = handlerFor(source, st, b, fb);
  for (const l of lines) {
    if (!l || l.length < 2 || !wanted(source, l.slice(0, PEEK))) continue;
    const o = parseText(l);
    if (o) h(o);
  }
  return pick(b, fb);
}

function splitLines(buf, dropFirst, dropLast) {
  const lines = buf.toString('utf8').split('\n');
  if (dropFirst) lines.shift(); // 중간부터 읽어서 잘린 첫 줄
  if (dropLast) lines.pop(); // 64KB 경계에서 잘린 마지막 줄
  return lines;
}

// ── 파일 읽기 ──
// 목록용: 앞 64KB + 뒤 64KB 만 읽는다(작은 파일은 통째로)
async function readSlices(file, size, headLen, tailLen) {
  const fh = await fsp.open(file, 'r');
  try {
    const read = async (len, pos) => {
      const buf = Buffer.alloc(len);
      const { bytesRead } = await fh.read(buf, 0, len, pos);
      return buf.subarray(0, bytesRead);
    };
    if (size <= headLen + tailLen) return { head: await read(size, 0), tail: null, whole: true };
    let head = await read(headLen, 0);
    if (head.indexOf(10) < 0) head = await read(Math.min(size, FIRST_LINE_MAX), 0); // 첫 줄이 아주 긴 경우
    if (head.length >= size) return { head, tail: null, whole: true };
    const from = Math.max(size - tailLen, head.length);
    return { head, tail: from < size ? await read(size - from, from) : null, whole: false };
  } finally {
    await fh.close();
  }
}

// 압축본은 앞부분만(뒷부분은 전체를 풀어야 해서 목록에선 안 읽음), 일반 파일은 앞+뒤
async function readForList(file, size, headLen, tailLen) {
  if (!file.endsWith('.zst')) return readSlices(file, size, headLen, tailLen);
  const r = await readZstHead(file, headLen);
  return { head: r.buf, tail: null, whole: r.complete };
}

// .zst 압축 기록: 앞부분만 풀고 멈춘다(뒷부분은 전체를 풀어야 해서 목록에선 안 읽음)
function readZstHead(file, limit) {
  return new Promise((resolve) => {
    const chunks = [];
    let n = 0;
    let done = false;
    const src = fs.createReadStream(file);
    const z = zlib.createZstdDecompress();
    const finish = (complete) => {
      if (done) return;
      done = true;
      src.destroy();
      z.destroy();
      resolve({ buf: Buffer.concat(chunks), complete });
    };
    z.on('data', (c) => {
      if (done) return;
      chunks.push(c);
      n += c.length;
      if (n >= limit) finish(false);
    });
    z.on('end', () => finish(true));
    z.on('error', () => finish(false));
    src.on('error', () => finish(false));
    src.pipe(z);
  });
}

// 전체 읽기용: 줄 단위 스트림(큰 파일·압축 파일 OK). 너무 긴 줄은 버린다
async function eachLine(file, onLine) {
  const src = fs.createReadStream(file, { highWaterMark: 1 << 20 });
  let stream = src;
  if (file.endsWith('.zst')) {
    const z = zlib.createZstdDecompress();
    src.on('error', (e) => z.destroy(e));
    stream = src.pipe(z);
  }
  let parts = [];
  let partLen = 0;
  let skipping = false;
  try {
    for await (const chunk of stream) {
      let start = 0;
      let nl;
      while ((nl = chunk.indexOf(10, start)) >= 0) {
        if (!skipping) onLine(partLen ? Buffer.concat([...parts, chunk.subarray(start, nl)]) : chunk.subarray(start, nl));
        parts = [];
        partLen = 0;
        skipping = false;
        start = nl + 1;
      }
      if (start < chunk.length && !skipping) {
        partLen += chunk.length - start;
        if (partLen > MAX_LINE) { parts = []; partLen = 0; skipping = true; } else parts.push(chunk.subarray(start));
      }
    }
  } finally {
    src.destroy();
  }
  if (partLen && !skipping) onLine(Buffer.concat(parts));
}

// ── 파일 찾기 ──
async function listClaudeFiles() {
  const root = claudeRoot();
  let dirs;
  try { dirs = await fsp.readdir(root, { withFileTypes: true }); } catch { return []; }
  const out = [];
  await Promise.all(dirs.filter((d) => d.isDirectory()).map(async (d) => {
    let names;
    try { names = await fsp.readdir(path.join(root, d.name), { withFileTypes: true }); } catch { return; }
    // 프로젝트 폴더 바로 아래 <세션id>.jsonl 만. 서브에이전트 기록(<세션id>/subagents/agent-*.jsonl, agent-*.jsonl)은 제외
    for (const f of names) {
      if (!f.isFile() || !f.name.endsWith('.jsonl') || f.name.startsWith('agent-')) continue;
      if (!SAFE_ID.test(f.name.slice(0, -6))) continue;
      out.push({ source: 'claude', file: path.join(root, d.name, f.name), dirName: d.name, archived: false });
    }
  }));
  return out;
}

async function walkCodex(dir, depth, archived, out) {
  let ents;
  try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  await Promise.all(ents.map(async (e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth > 0) await walkCodex(p, depth - 1, archived, out); return; }
    if (!e.isFile() || !/^rollout-.*\.jsonl(\.zst)?$/.test(e.name)) return;
    if (e.name.endsWith('.zst') && !HAS_ZSTD) return;
    out.push({ source: 'codex', file: p, archived });
  }));
}

async function listCodexFiles() {
  const root = codexRoot();
  const out = [];
  await Promise.all([
    walkCodex(path.join(root, 'sessions'), 4, false, out), // sessions/YYYY/MM/DD/rollout-*.jsonl
    walkCodex(path.join(root, 'archived_sessions'), 4, true, out),
  ]);
  return out;
}

// Codex 스레드 이름(앱에서 붙인 제목): session_index.jsonl 의 {id, thread_name, updated_at}
let indexCache = null;
async function codexIndex() {
  const file = path.join(codexRoot(), 'session_index.jsonl');
  let s;
  try { s = await fsp.stat(file); } catch { return new Map(); }
  if (indexCache && indexCache.file === file && indexCache.mtimeMs === s.mtimeMs && indexCache.size === s.size) return indexCache.map;
  const map = new Map();
  try {
    for (const l of (await fsp.readFile(file, 'utf8')).split('\n')) {
      if (!l.trim()) continue;
      try {
        const o = JSON.parse(l);
        if (!o?.id) continue;
        const prev = map.get(String(o.id));
        map.set(String(o.id), { name: oneLine(o.thread_name) || prev?.name || '', updatedAt: Date.parse(o.updated_at) || prev?.updatedAt || 0 });
      } catch { /* 깨진 줄 무시 */ }
    }
  } catch { /* 못 읽으면 이름 없이 */ }
  indexCache = { file, mtimeMs: s.mtimeMs, size: s.size, map };
  return map;
}

// ── 목록 ──
function analyze(source, r) {
  const st = newState();
  const hb = feedLines(source, st, splitLines(r.head, false, !r.whole));
  const tb = r.tail ? feedLines(source, st, splitLines(r.tail, true, false)) : null;
  const msgs = tb ? [...hb.list, ...tb.list] : hb.list;
  let preview = '';
  for (let i = msgs.length - 1; i >= 0 && !preview; i--) preview = oneLine(msgs[i].text);
  if (!preview) preview = oneLine(st.lastPrompt);
  return {
    st, preview, firstUser: hb.firstUser || tb?.firstUser || '', headUser: !!hb.firstUser,
    count: hb.total + (tb ? tb.total : 0), whole: r.whole,
    lastAt: r.tail || r.whole ? st.lastAt : 0, // 끝부분을 못 읽었으면(압축본) 마지막 시각을 모름
  };
}

async function summarize(job, stat) {
  const { file, source } = job;
  // 서브에이전트 스레드는 목록에 넣지 않고, 부모 세션을 불러올 때 하위 에이전트 기록으로 쓰도록 표시만 남긴다
  const subOf = (st) => (source === 'codex' && isCodexSub(st.meta) ? { sub: true, source, file, ...codexSubInfo(st.meta) } : null);
  let a = analyze(source, await readForList(file, stat.size, HEAD, TAIL));
  if (subOf(a.st)) return subOf(a.st);
  // 1차(앞·뒤 64KB)에서 첫 사용자 글이나 미리보기를 못 찾았으면 그 부분만 더 넓게 한 번 더 읽는다
  if (!a.whole && EXTEND > HEAD && (!a.headUser || !a.preview)) {
    a = analyze(source, await readForList(file, stat.size, a.headUser ? HEAD : EXTEND, a.preview ? TAIL : EXTEND));
    if (subOf(a.st)) return subOf(a.st);
  }
  const { st, preview, firstUser, count, whole, lastAt } = a;
  const id = source === 'claude' ? path.basename(file, '.jsonl') : String(st.meta?.id || UUID_IN_NAME.exec(path.basename(file))?.[1] || '');
  if (!SAFE_ID.test(id)) return null;
  if (whole && count === 0) return null; // 대화가 하나도 없는 빈 기록
  const title = source === 'claude' ? (st.customTitle || st.aiTitle || st.summary || firstUser || st.lastPrompt) : firstUser;
  return {
    source, id, file, dirName: job.dirName || '', archived: !!job.archived,
    title: oneLine(title).slice(0, TITLE_MAX),
    cwd: source === 'claude' ? claudeCwd(st, job.dirName) : st.cwd,
    lastAt, mtimeMs: stat.mtimeMs, sizeBytes: stat.size,
    messageCount: count, messageCountApprox: !whole, // 앞뒤만 읽었으면 '최소 이만큼'
    preview: preview.slice(0, PREVIEW_MAX),
  };
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

const cache = new Map(); // 파일 경로 → { mtimeMs, size, entry|null } (수정 시각·크기가 같으면 다시 안 읽음)

async function scanAll() {
  const [claudeJobs, codexJobs, idx] = await Promise.all([listClaudeFiles(), listCodexFiles(), codexIndex()]);
  const jobs = [...claudeJobs, ...codexJobs];
  const seen = new Set(jobs.map((j) => j.file));
  const found = [];
  await pool(jobs, CONCURRENCY, async (job) => {
    let s;
    try { s = await fsp.stat(job.file); } catch { return; }
    const c = cache.get(job.file);
    let entry = c && c.mtimeMs === s.mtimeMs && c.size === s.size ? c.entry : undefined;
    if (entry === undefined) {
      try { entry = await summarize(job, s); } catch { entry = null; }
      cache.set(job.file, { mtimeMs: s.mtimeMs, size: s.size, entry });
    }
    if (entry && !entry.sub) found.push(entry);
  });
  for (const k of cache.keys()) if (!seen.has(k)) cache.delete(k); // 사라진 파일 정리
  // 같은 세션이 두 군데 있으면(보관함·압축본) 보관 안 된 것 → 최신 것 순으로 하나만
  const best = new Map();
  for (const e of found) {
    const ix = e.source === 'codex' ? idx.get(e.id) : null;
    e.displayTitle = ix?.name || e.title || '(제목 없음)';
    e.updatedAt = e.lastAt || ix?.updatedAt || Math.round(e.mtimeMs);
    const k = `${e.source}:${e.id}`;
    const prev = best.get(k);
    if (!prev || (prev.archived && !e.archived) || (prev.archived === e.archived && e.updatedAt > prev.updatedAt)) best.set(k, e);
  }
  return [...best.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * 불러올 수 있는 세션 목록(최신순).
 * @returns {Promise<Array<{source:'claude'|'codex', id, title, cwd, cwdExists, updatedAt, messageCount, messageCountApprox, preview, sizeBytes, archived}>>}
 */
export async function listImportable({ query = '', limit = 300 } = {}) {
  const all = await scanAll();
  const words = String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length
    ? all.filter((e) => { const hay = `${e.displayTitle}\n${e.cwd}\n${e.preview}\n${e.id}`.toLowerCase(); return words.every((w) => hay.includes(w)); })
    : all;
  const n = Math.max(1, Math.min(Math.floor(Number(limit)) || 300, 5000));
  const dirOk = new Map();
  const exists = (p) => { if (!p) return false; if (!dirOk.has(p)) dirOk.set(p, safeIsDir(p)); return dirOk.get(p); };
  return hits.slice(0, n).map((e) => ({
    source: e.source, id: e.id, title: e.displayTitle, cwd: e.cwd, cwdExists: exists(e.cwd),
    updatedAt: e.updatedAt, messageCount: e.messageCount, messageCountApprox: e.messageCountApprox,
    preview: e.preview, sizeBytes: e.sizeBytes, archived: e.archived,
  }));
}

// Claude 하위 에이전트 기록 파일: <프로젝트>/<세션id>/subagents/agent-*.jsonl, 옛 형식은 <프로젝트>/agent-*.jsonl 중 앞부분에 이 세션 id 가 있는 것
// <세션id>/subagents 가 링크여도 실제 위치가 그 프로젝트 기록 폴더 안일 때만 읽는다. 옛 형식은 앞부분을 열어 보는 파일 수에 상한(OLD_SUB_SCAN)
async function claudeSubFiles(entry, id) {
  const base = path.join(claudeRoot(), entry.dirName);
  const out = [];
  let opened = 0;
  const inside = async (dir) => {
    try {
      const [real, root] = await Promise.all([fsp.realpath(dir), fsp.realpath(base)]);
      return real === root || real.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
    } catch { return false; }
  };
  const mentions = async (file) => {
    if (++opened > OLD_SUB_SCAN) return false;
    try {
      const fh = await fsp.open(file, 'r');
      try {
        const buf = Buffer.alloc(16 * 1024);
        const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
        return buf.subarray(0, bytesRead).toString('utf8').includes(`"sessionId":"${id}"`);
      } finally { await fh.close(); }
    } catch { return false; }
  };
  const add = async (dir, check) => {
    if (!(await inside(dir))) return;
    let names;
    try { names = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const f of names.sort((x, y) => x.name.localeCompare(y.name))) {
      if (out.length >= SUB_FILES || (check && opened >= OLD_SUB_SCAN)) return;
      if (!f.isFile() || !/^agent-[\w-]{1,120}\.jsonl$/.test(f.name)) continue;
      const file = path.join(dir, f.name);
      if (check && !(await mentions(file))) continue;
      out.push({ file, label: f.name.slice(6, -6) });
    }
  };
  await add(path.join(base, id, 'subagents'), false);
  await add(base, true);
  return out;
}

// Codex 서브에이전트 스레드 중 부모가 이 세션인 것(목록을 만들 때 표시해 둔 것)
const codexSubFiles = (id) => [...cache.values()].map((c) => c.entry).filter((e) => e?.sub && e.parent === id).slice(0, SUB_FILES);

// 하위 에이전트 기록 파일 하나 → { rec: 줄인 기록 { label, at, skipped, messages }, release: 그 몫을 장부에서 돌려받기 } (못 읽거나 대화가 없으면 null).
// 읽는 동안 첫 메시지와 마지막 것들만 남기고(조립기가 가운데 것을 바로 빼고 몫을 돌려받는다) 다 읽으면 바로 finishSub 로 줄인다
async function readSub(source, file, label, { think, io }) {
  const st = newState();
  const b = new Builder(Infinity, source, false, { think, io, sub: true });
  const fb = new Builder(Infinity, source, false, { think, io, sub: true }); // 옛 Codex 이벤트 쪽(같은 대화를 또 적은 것): 쓰지 않는 쪽의 몫은 다 읽은 뒤 돌려받는다
  const h = handlerFor(source, st, b, fb, { inSub: true });
  try {
    await eachLine(file, (buf) => {
      if (!wanted(source, buf.toString('latin1', 0, Math.min(buf.length, PEEK)), think)) return;
      const o = parseText(buf.toString('utf8'));
      if (o) h(o);
    });
  } catch { return null; }
  const out = pick(b, fb);
  (out === b ? fb : b).release();
  return out.list.length ? { rec: finishSub({ label, at: out.firstAt, b: out }), release: () => out.release() } : null;
}

/**
 * 세션 대화 전체를 스트림으로 읽어 마지막 maxMessages개 메시지를 돌려준다.
 * id 는 세션 id만 받는다(경로 아님). 목록에 있는 기록만 찾는다.
 * keepOlder: 화면에 안 싣는 앞부분 메시지도 older 로 돌려준다(넘기는 파일용 도구 입력·출력 포함)
 * thinking: 원본에 평문으로 있는 생각 글을 싣는다. subagents: 서브에이전트 기록을 그때의 AI 메시지에 하위 에이전트 기록(subs)으로 붙인다
 * saveImage(buf, mime) → 첨부 정보|null: 기록 안의 이미지 데이터를 저장한다(상한은 IMAGE_MAX·IMAGES_TOTAL·IMAGES_COUNT).
 *   같은 그림을 이미 저장했으면 { ...그 첨부 정보, reused: true } 를 돌려줘도 된다
 * entries: scanImportable() 로 미리 훑은 목록(일괄 불러오기가 한 번만 훑게). 없으면 여기서 훑는다
 */
export async function readTranscript(source, id, { maxMessages = 400, keepOlder = false, thinking = false, subagents = false, saveImage = null, entries = null } = {}) {
  if (source !== 'claude' && source !== 'codex') throw fail(400, '알 수 없는 기록 종류야. (claude 또는 codex)');
  if (typeof id !== 'string' || !SAFE_ID.test(id)) throw fail(400, '세션 id 형식이 올바르지 않아.');
  const entry = (entries || await scanAll()).find((e) => e.source === source && e.id === id);
  if (!entry) throw fail(404, '그 세션 기록을 찾을 수 없어.');
  const max = Math.max(1, Math.floor(Number(maxMessages)) || 400);
  const st = newState();
  const io = new Ledger(IO_TOTAL); // 본 대화의 합계 장부
  const subIo = new Ledger(SUB_IO_TOTAL); // 하위 에이전트 기록의 합계 장부(따로 떼어서 본 대화를 밀어내지 않게)
  const img = typeof saveImage === 'function' ? { save: saveImage, bytes: 0, count: 0, saved: 0, reused: 0, skip: { size: 0, total: 0, count: 0, kind: 0 } } : null;
  const b = new Builder(max, source, keepOlder, { think: thinking, io, img });
  const fb = new Builder(max, source, keepOlder, { think: thinking }); // 옛 Codex 이벤트 쪽(같은 대화를 또 적은 것이라 합계 장부는 따로)
  const h = handlerFor(source, st, b, fb, { subs: subagents, subIo });
  try {
    await eachLine(entry.file, (buf) => {
      if (!wanted(source, buf.toString('latin1', 0, Math.min(buf.length, PEEK)), thinking)) return;
      const o = parseText(buf.toString('utf8'), !!img);
      if (o) h(o);
    });
  } catch (e) {
    throw fail(500, `기록 파일을 읽지 못했어: ${e.message}`);
  }
  const out = pick(b, fb);
  const all = () => [...(out.older || []), ...out.list];
  if (subagents) {
    // 본 기록 안에 섞여 나온 서브에이전트 줄로 만든 기록도 줄인다(따로 있는 기록 파일은 readSub 이 이미 줄였다)
    for (const m of all()) if (m.subs) m.subs = m.subs.map((r) => (r.b ? finishSub(r) : r));
    const files = source === 'claude' ? await claudeSubFiles(entry, id) : codexSubFiles(id);
    for (const f of files) {
      const r = await readSub(source, f.file, f.label, { think: thinking, io: subIo });
      if (r && !out.attachSub(r.rec)) r.release(); // 붙일 자리가 없으면 버리고 그 몫을 돌려받는다
    }
  }
  if (img) saveImages(all(), img);
  // 전체를 읽었으니 목록 캐시도 정확한 값으로 고친다
  entry.messageCount = out.total;
  entry.messageCountApprox = false;
  const cwd = source === 'claude' ? claudeCwd(st, entry.dirName) : (st.cwd || entry.cwd);
  // 앞뒤만 읽은 목록보다 전체를 읽은 지금 제목이 더 정확하다(Codex는 스레드 이름이 있으면 그게 우선)
  const named = source === 'codex' ? (await codexIndex()).get(id)?.name : '';
  const raw = source === 'claude' ? (st.customTitle || st.aiTitle || st.summary || out.firstUser || st.lastPrompt) : out.firstUser;
  const t = oneLine(raw).slice(0, TITLE_MAX);
  if (t) entry.title = t;
  const title = named || t || entry.displayTitle;
  entry.displayTitle = title;
  return {
    source, id, cwd, cwdExists: !!cwd && safeIsDir(cwd), title: title || '(제목 없음)',
    model: st.model || out.model || '', messages: out.list, older: out.older || [],
    truncated: out.total > out.list.length, total: out.total,
    firstAsk: oneLine(out.firstUser).slice(0, 300), lastAt: st.lastAt || entry.updatedAt || 0, // 같은 프로젝트의 다른 불러온 세션 요약 목록에 쓴다
    // 그림: 저장한 수, 전에 저장한 같은 그림을 다시 쓴 수, 이유별로 저장하지 않은 수(하나 크기·합계 크기·개수·형식)
    images: img ? { saved: img.saved, reused: img.reused, skipped: { ...img.skip } } : null,
  };
}

// 불러올 수 있는 기록 목록을 한 번 훑는다(일괄 불러오기가 readTranscript 의 entries 로 넘겨 기록마다 다시 훑지 않게)
export const scanImportable = () => scanAll();
