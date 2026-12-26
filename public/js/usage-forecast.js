// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 한도 소진 예측과 대화 맥락 %(결정 0050). 서버(server/usage.js)와 화면이 같이 쓰는 순수 함수다.
// 근거는 앱이 이미 받은 값뿐: CLI 스트림의 한도 이벤트에서 본 사용률 변화, CLI 가 알린 호출별 입력 토큰과 맥락 창 크기.
// 모르는 것은 지어내지 않는다(기록이 모자라면 예측 없음, 창 크기를 모르는 모델은 % 없음)

const H = 3600e3;
const MIN = 60e3;
export const HIST_MAX = 48; // 창 하나에 남기는 사용률 기록 수(이 창의 첫 기록은 늘 남긴다: 주간 창의 평균 속도 기준)
// 구독 한도를 앱이 모르거나 없는 AI(내 PC 모델·폰 비서·가상 AI): 예측 줄과 서버의 요금 가드가 같이 뺀다
export const NO_LIMITS = new Set(['local', 'assistant', 'mock']);
// 지금 속도를 재는 방법. 5시간 창 등: 최근 한 시간의 기울기(구간이 10분 이상일 때만).
// 주간 창: 바쁜 한 시간의 기울기로 며칠을 그으면 쉽게 "바닥남"이 뜨니, 이 창에서 처음 본 기록부터의 평균 속도(밤·쉬는 시간 포함)를 쓰고 6시간 이상 지켜봤을 때만 낸다
const LOOK = (key) => (key === 'seven_day' ? { back: 24 * H, span: 6 * H, whole: true } : { back: H, span: 10 * MIN, whole: false });

// 사용률 기록 하나 더하기: hist 는 [{ t(ms), pct, r(초기화 시각 초, 모르면 0) }]. 초기화 시각이 한 시간 넘게 바뀌었거나(새 창) 값이 내려갔으면 새로 센다.
// 마지막 기록보다 옛 시각이면 버린다(늦게 온 이벤트). 같은 값이 이어지면 그 값의 첫 기록은 두고 끝 기록만 시각을 고친다(평탄한 구간의 시작을 남긴다)
export function pushSample(hist, w, now = Date.now()) {
  if (!w || typeof w.pct !== 'number' || !Number.isFinite(w.pct)) return hist || [];
  const r = Number(w.resetsAt) || 0;
  let list = Array.isArray(hist) ? hist.slice() : [];
  const last = list.at(-1);
  if (last && now < last.t) return hist;
  if (last && ((r && last.r && Math.abs(r - last.r) > 3600) || w.pct < last.pct)) list = [];
  const prev = list.at(-1);
  const before = list.at(-2);
  if (prev && prev.pct === w.pct && before && before.pct === w.pct) list[list.length - 1] = { ...prev, t: now };
  else list.push({ t: now, pct: w.pct, r });
  return list.length > HIST_MAX ? [list[0], ...list.slice(-(HIST_MAX - 1))] : list;
}

// 창 하나의 예측. → null(기록이 모자람·초기화 시각을 모름·지난 창·오래된 기록) | { key, state: 'out'|'ok', at(바닥나는 시각 ms, out 일 때), resetsAt(ms), endPct(초기화 때 예상 %, ok 일 때), perHour }
export function forecast(hist, key, now = Date.now()) {
  const list = Array.isArray(hist) ? hist : [];
  const last = list.at(-1);
  if (!last || !last.r || last.r * 1000 <= now) return null;
  const { back, span, whole } = LOOK(key);
  if (now - last.t > back) return null; // 지금 속도라고 할 수 없다
  const recent = whole ? list : list.filter((x) => x.t >= last.t - back);
  const first = recent[0];
  if (recent.length < 2 || last.t - first.t < span) return null;
  const rate = (last.pct - first.pct) / (last.t - first.t); // %/ms
  const resetsAt = last.r * 1000;
  const perHour = Math.round(rate * H * 10) / 10;
  if (!(rate > 0)) return { key, state: 'ok', resetsAt, endPct: last.pct, perHour: 0 };
  const end = last.pct + rate * (resetsAt - last.t);
  if (end >= 100) return { key, state: 'out', at: last.pct >= 100 ? last.t : Math.round(last.t + (100 - last.pct) / rate), resetsAt, perHour };
  return { key, state: 'ok', resetsAt, endPct: Math.round(end), perHour };
}

// AI 하나의 한 줄: 바닥나는 창이 있으면 가장 먼저 바닥나는 것, 없으면 초기화 때 가장 많이 찰 창. 예측할 창이 없으면 null
export function pickForecast(byWindow, now = Date.now()) {
  const all = Object.entries(byWindow || {}).map(([k, h]) => forecast(h, k, now)).filter(Boolean);
  if (!all.length) return null;
  const out = all.filter((x) => x.state === 'out').sort((a, b) => a.at - b.at);
  return out[0] || all.sort((a, b) => b.endPct - a.endPct)[0];
}

// ── 대화 맥락 % ──
// 맥락 창 크기를 아는 모델(공개 모델 목록 기준). CLI 가 결과에 창 크기를 알려 주면 그 값이 먼저다. 없는 모델은 % 를 보이지 않는다(추측 금지)
export const CONTEXT_WINDOWS = {
  'claude-fable-5-2': 1e6, 'claude-fable-5-1': 1e6, 'claude-fable-5': 1e6,
  'claude-opus-5-6': 1e6, 'claude-opus-5-5': 1e6, 'claude-opus-5': 1e6, 'claude-opus-4-8': 1e6, 'claude-opus-4-7': 1e6, 'claude-opus-4-6': 1e6,
  'claude-sonnet-5-6': 1e6, 'claude-sonnet-5-5': 1e6, 'claude-sonnet-5': 1e6, 'claude-sonnet-4-6': 1e6,
  'claude-haiku-5-5': 1e6, 'claude-haiku-4-5': 2e5,
};
// 모델 이름 → 창 크기(토큰). reported: CLI 가 알린 값. 날짜 꼬리(-20251001)는 떼고, [1m] 꼬리는 100만으로 본다. 모르면 null
export function contextWindow(model, reported = null) {
  if (Number.isFinite(reported) && reported > 0) return reported;
  const m = String(model || '').trim().toLowerCase();
  if (!m) return null;
  if (/\[1m\]$/.test(m)) return 1e6;
  return CONTEXT_WINDOWS[m.replace(/-\d{8}$/, '')] || null;
}
// 쓴 %(정수, 100 넘으면 100). 토큰이나 창을 모르면 null
export function contextPct(tokens, window) {
  if (!(tokens > 0) || !(window > 0)) return null;
  return Math.min(100, Math.round((tokens / window) * 100));
}
export const CONTEXT_FULL = 80; // 이 % 를 넘으면 "요약해서 새 대화로 이어 가기"를 보인다

// 세션에서 에이전트 하나의 마지막 실행 맥락: 그 에이전트의 CLI 대화에 남는 답(한 번 실행·기준 판정·목표 카드 초안·카드 전용 대화는 빼고) 가운데 끝난 마지막 것.
// 그 답에 맥락 값이 없으면(다른 AI 가 이어받아 답했거나 맥락을 알려 주지 않는 AI) 옛 % 를 보이지 않는다.
// "새 대화로" 메모를 썼으면(restart) 대화가 새로 시작하니 null. → null | { tokens, window, pct, model, msgId }
export function lastContext(messages, agentId) {
  const mine = (messages || []).filter((m) => m?.role === 'agent' && String(m.agentId) === String(agentId) && !m.once && !m.review && !m.goalDraft && !m.cardConv && m.status !== 'running');
  const last = mine.at(-1);
  if (!last || last.restart || !(last.context?.tokens > 0)) return null;
  const window = contextWindow(last.model, last.context.window);
  const pct = contextPct(last.context.tokens, window);
  return pct === null ? null : { tokens: last.context.tokens, window, pct, model: last.model || '', msgId: last.id };
}
