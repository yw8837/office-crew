// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 세션 본문 검색: 모든 세션의 사용자 말·에이전트 답의 글(text)에서 질의어를 글자 그대로(대소문자 무시) 찾아 세션별로 묶는다.
// - 찾는 곳은 채팅의 "대화에서 찾기"(public/js/chat-tools.js 의 findInMessages)와 같다: role 이 user·agent 인 메시지의 text, 인수인계 요청 말은 뺀다.
//   도구 블록(입력·출력)·생각 블록·첨부 내용·앱 알림·카드는 찾지 않는다
// - 색인 파일을 만들지 않는다(데이터 형식 그대로). 메모리에 올라 있는 세션은 그 본문을, 내려간 세션은 파일을 읽어 보고 버린다(저장소 캐시에 올리지 않는다)
// - 비동기로 한 파일씩 읽어(읽는 사이에 다른 요청이 돈다) 읽는 양·시간·파일 크기에 상한을 둔다. 상한에 닿으면 거기까지 찾은 것과 partial 을 준다
// - 발췌는 받은 가리기 함수(clean)를 거친 글에서 자른다(비밀이 자르는 자리에 걸려 반쪽만 남지 않게 메시지 글 전체를 먼저 가린다).
//   가리기는 돌려줄 세션(정렬해서 자른 뒤)의 보여 줄 메시지에만 한다
import fs from 'node:fs';
import path from 'node:path';
import { searchQuery } from '../public/js/body-search.js';

const fsp = fs.promises;
export const SEARCH_LIMITS = {
  sessions: 20, // 돌려주는 세션 수
  hits: 3, // 세션마다 돌려주는 발췌 수
  excerpt: 160, // 발췌 길이(글자, 앞뒤 … 는 빼고)
  marks: 20, // 발췌 하나에 표시하는 맞은 곳 수
  readBytes: 64 * 1024 * 1024, // 한 번 검색에 읽는 파일 크기 합
  fileBytes: 16 * 1024 * 1024, // 이보다 큰 세션 파일은 읽지 않고 건너뛴다(skipped)
  ms: 5000, // 한 번 검색에 쓰는 시간(세션 사이에서 잰다: 세션 하나를 보는 동안은 재지 않는다)
};

// 소문자로 바꾸면 길이가 달라지는 글자(İ 등)가 있어 원래 글의 자리로 되돌리는 표를 같이 만든다(대부분은 길이가 같아 표 없이)
function lowered(s) {
  const lower = s.toLowerCase();
  if (lower.length === s.length) return { lower, pos: (i) => i };
  let out = '';
  const map = [];
  let i = 0;
  for (const ch of s) {
    const l = ch.toLowerCase();
    out += l;
    for (let k = 0; k < l.length; k++) map.push(i);
    i += ch.length;
  }
  map.push(s.length);
  return { lower: out, pos: (j) => map[Math.min(j, map.length - 1)] };
}

// 소문자 글에 든 낱말 수
const wordsIn = (lower, words) => words.reduce((n, w) => n + (lower.includes(w) ? 1 : 0), 0);

// 반쪽 글자(서로게이트 쌍)를 자르지 않게 자리를 맞춘다
const lowSur = (s, i) => { const c = s.charCodeAt(i); return c >= 0xdc00 && c <= 0xdfff; };

// 맞은 곳 앞뒤 발췌 → { parts: [보통 글, 맞은 글, 보통 글, …](번호가 홀수인 칸이 맞은 글), pre(앞을 잘랐는지), post(뒤를 잘랐는지) }.
// 처음 맞은 낱말 앞에 발췌 길이의 1/3 쯤을 두고, 공백·줄바꿈은 빈칸 하나로. 낱말을 못 찾으면(가린 비밀 안에서만 맞았으면) 글 앞부분
export function excerpt(text, words, size = SEARCH_LIMITS.excerpt, marks = SEARCH_LIMITS.marks) {
  const s = String(text ?? '');
  const { lower, pos } = lowered(s);
  let first = -1;
  for (const w of words) { const i = lower.indexOf(w); if (i >= 0 && (first < 0 || i < first)) first = i; }
  const at = first < 0 ? 0 : pos(first);
  let start = Math.max(0, Math.min(at - Math.floor(size / 3), s.length - size));
  if (start > 0 && lowSur(s, start)) start--;
  let end = Math.min(s.length, start + size);
  if (end < s.length && lowSur(s, end)) end--;
  const piece = s.slice(start, end).replace(/\s+/g, ' ');
  const pl = lowered(piece);
  const parts = [];
  let i = 0, n = 0;
  while (n < marks) {
    let hit = -1, len = 0;
    for (const w of words) {
      const k = pl.lower.indexOf(w, i);
      if (k >= 0 && (hit < 0 || k < hit || (k === hit && w.length > len))) { hit = k; len = w.length; }
    }
    if (hit < 0) break;
    const a = pl.pos(hit), b = pl.pos(hit + len);
    parts.push(piece.slice(pl.pos(i), a), piece.slice(a, b));
    i = hit + len;
    n++;
  }
  parts.push(piece.slice(pl.pos(i)));
  return { parts, pre: start > 0, post: end < s.length };
}

// 세션 하나 → 맞은 메시지 수, 가장 많이 맞은 낱말 수, 보여 줄 메시지(맞은 낱말이 많은 것 → 최근 것 순으로 limits.hits 개). 없으면 null.
// 발췌는 아직 만들지 않는다(가리기는 비싸서, 돌려줄 세션을 고른 뒤에 그 세션 것만 만든다: makeHits)
export function searchSession(s, query, { limits = SEARCH_LIMITS } = {}) {
  const found = [];
  for (const m of Array.isArray(s?.messages) ? s.messages : []) {
    if ((m?.role !== 'user' && m?.role !== 'agent') || m.handoffAsk || typeof m.text !== 'string' || !m.text) continue;
    const n = wordsIn(m.text.toLowerCase(), query.words);
    if (n >= query.need) found.push({ m, n });
  }
  if (!found.length) return null;
  found.sort((a, b) => b.n - a.n || (Number(b.m.createdAt) || 0) - (Number(a.m.createdAt) || 0));
  return {
    count: found.length,
    best: found[0].n,
    top: found.slice(0, limits.hits).map(({ m, n }) => ({ id: m.id, role: m.role, agentId: m.agentId || null, at: Number(m.createdAt) || 0, words: n, text: m.text })),
  };
}

// 고른 메시지 → 발췌(가리기 clean 을 거친 글에서 자른다)
const makeHits = (top, query, clean, limits) => top.map(({ text, ...h }) => ({ ...h, ...excerpt(clean(text), query.words, limits.excerpt, limits.marks) }));

// 내려간 세션 파일 하나 읽기 → { raw } | { big: true }(fileBytes 초과) | { over: true }(읽는 양 상한) | null(없음·못 읽음)
async function readSessionFile(file, left, limits) {
  let fh;
  try { fh = await fsp.open(file, 'r'); } catch { return null; }
  try {
    const { size } = await fh.stat();
    if (size > limits.fileBytes) return { big: true };
    if (size > left) return { over: true };
    return { raw: await fh.readFile('utf8'), size };
  } catch { return null; } finally { await fh.close().catch(() => {}); }
}

/**
 * 모든 세션에서 찾기. store: Store(목록·메모리의 세션·세션 폴더), q: 질의어, clean: 발췌에 거는 가리기,
 * gone: 요청한 쪽이 떠났는지(참이면 멈추고 null), limits: 상한(시험이 줄여 쓴다).
 * 시간 상한(limits.ms)은 세션 사이에서만 잰다(세션 하나를 보는 동안은 재지 않아서 그만큼 넘을 수 있다).
 * → { q, words, need, sessions: [{ id, title, updatedAt, count, hits, more }], total(맞은 세션 수), scanned(본 세션 수: 건너뛰거나 못 읽은 것도 센다),
 *     all(전체 세션 수), partial(상한에 닿아 최근 세션 scanned 개까지만 봄), skipped(너무 크거나 못 읽어 건너뛴 세션 수), ms } 또는 { error } (질의어 규칙 위반)
 */
export async function searchSessions({ store, q, clean = (x) => x, gone = () => false, limits = SEARCH_LIMITS }) {
  const query = searchQuery(q);
  if (query.error) return { error: query.error };
  const t0 = Date.now();
  const metas = store.listSessions(); // 최근에 바뀐 세션부터
  // 파일을 풀기 전에 거르는 데 쓴다: JSON 글 안에서 낱말이 보일 모양(따옴표·역슬래시·줄바꿈은 이스케이프된 채로)
  const inJson = query.words.map((w) => JSON.stringify(w).slice(1, -1).toLowerCase());
  let out = [];
  let scanned = 0, read = 0, skipped = 0, partial = false;
  for (const meta of metas) {
    if (gone()) return null;
    if (Date.now() - t0 > limits.ms) { partial = true; break; }
    let s = store.sessions.get(meta.id) || null; // 메모리에 있으면 그것(쓰는 중인 답까지 최신). 가장 최근 사용 순서는 건드리지 않는다
    if (!s) {
      const r = /^[\w-]+$/.test(meta.id) ? await readSessionFile(path.join(store.dirs.sessions, `${meta.id}.json`), limits.readBytes - read, limits) : null;
      if (r?.over) { partial = true; break; }
      scanned++;
      if (!r || r.big) { if (r?.big || store.hasSession(meta.id)) skipped++; continue; } // 너무 크거나 못 읽은 세션(그사이 지워진 세션은 세지 않는다)
      read += r.size;
      const rawLower = r.raw.toLowerCase();
      if (inJson.reduce((n, w) => n + (rawLower.includes(w) ? 1 : 0), 0) < query.need) continue; // 이 파일 어디에도 없다: 풀지 않고 버린다
      try { s = JSON.parse(r.raw); } catch { skipped++; continue; }
    } else scanned++;
    const hit = searchSession(s, query, { limits });
    if (hit) out.push({ id: meta.id, title: meta.title, updatedAt: meta.updatedAt, ...hit });
  }
  if (gone()) return null;
  out = out.filter((x) => store.hasSession(x.id)); // 찾는 사이에 지워진 세션은 뺀다
  out.sort((a, b) => b.best - a.best || (b.updatedAt || 0) - (a.updatedAt || 0));
  return {
    q: query.text, words: query.words, need: query.need,
    // 발췌(가리기 포함)는 돌려줄 세션의 보여 줄 메시지에만 만든다
    sessions: out.slice(0, limits.sessions).map(({ best, top, ...x }) => ({ ...x, hits: makeHits(top, query, clean, limits), more: x.count - top.length })),
    total: out.length, scanned, all: metas.length, partial, skipped, ms: Date.now() - t0,
  };
}
