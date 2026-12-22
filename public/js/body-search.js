// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 세션 본문 검색(사이드바 검색의 "본문에서 찾은 것")의 질의어 규칙과 상한. DOM 없음: 서버(server/search.js)와 화면(views/search.js)이 같이 쓴다.
// 글자 그대로 찾는다(정규식 아님, 대소문자 무시). 여러 낱말이면 프로젝트 기억 검색(server/memory.js)의 "낱말 수의 대부분" 규칙처럼
// 낱말마다 따로 찾아, 낱말 수의 60%(올림, 적어도 2개. 낱말이 하나면 그 하나) 이상이 든 메시지만 맞은 것으로 본다
export const SEARCH_MIN = 2; // 질의어 최소 글자 수(앞뒤 공백을 뺀 글자)
export const SEARCH_MAX = 200; // 질의어 최대 글자 수
export const SEARCH_WORDS = 8; // 낱말 수 상한
export const SEARCH_DELAY = 300; // 화면: 치기를 멈춘 뒤 이만큼(ms) 기다렸다가 서버에 묻는다

// 낱말 n개 중 맞아야 하는 수
export const needOf = (n) => (n <= 1 ? n : Math.min(n, Math.max(2, Math.ceil(n * 0.6))));

// 질의어 → { text, words(소문자, 겹침 없음), need } 또는 { error: 'empty'|'short'|'long'|'words' }
export function searchQuery(q) {
  const text = String(q ?? '').trim();
  const n = [...text].length;
  if (!n) return { error: 'empty' };
  if (n < SEARCH_MIN) return { error: 'short' };
  if (n > SEARCH_MAX) return { error: 'long' };
  const words = [...new Set(text.toLowerCase().split(/\s+/).filter(Boolean))];
  if (words.length > SEARCH_WORDS) return { error: 'words' };
  return { text, words, need: needOf(words.length) };
}

// 늦게 온 옛 응답이 새 결과를 덮지 않게: 요청마다 next() 로 번호를 받고, 응답이 오면 current(번호) 가 참일 때만 쓴다
export function latestGate() {
  let n = 0;
  return { next: () => ++n, current: (k) => k === n };
}
