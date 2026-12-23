// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 목표 카드의 숫자(결정 0019): 호출 어림을 고른 값으로 더하기, 앱이 이미 받은 구독 한도 기록에서 보일 창 고르기.
// 화면 코드와 떨어져 있어 서버(server/mission.js 의 estimateCalls)와 테스트가 같은 함수를 부른다(서버와 화면 값이 어긋나지 않게)

import { weighted, usageBreakdown, windowPassed } from './usage-numbers.js';

// 서버가 카드에 실어 준 어림 조각(estimateParts)을 사용자가 고른 값으로 더한다. 예측이 아니라 대략치다.
// est: { spent(목표 잡기에 이미 쓴 호출), cap, research: { can, min, max }, meeting: { can, min, max }, review(기준 판정 0|1), cross(교차 검수의 둘째 검수 0|1, 결정 0032), returns(자동 되돌림 최대 횟수),
//        cards: null | { min, max, last }, stages: [{ index, min, max, review(검수 단계), drop(기준 판정으로 대신해 빠질 수 있는 단계), last(되돌림 때 드는 호출) }] }
// pick: { work: 'cards'|'stages', research, meeting, kept: 사용자가 "남기기"를 고른 팀 단계 번호, fork?: 두 갈래 'ask'|'auto'|'off'(결정 0031), cross: 교차 검수를 켬(결정 0032) }
// 되돌림 한 번 = 마지막 일 단계(남은 단계 중 검수 단계가 아닌 마지막, 없으면 남은 마지막. 서버의 reviewPlan 과 같은 규칙) + 기준 판정(교차 검수면 + 둘째 검수).
// 두 갈래: 갈릴 수 있는 회의(est.fork: { calls, prep, stages })마다 최대에만 calls(갈리지 않으면 안 든다). fork 가 없거나 'off' 면 더하지 않는다
// → { min, max, returns, cap, spent, sum(어림에 든 진행자 정리 0|1. 이 칸이 없는 저장된 어림은 이 값을 세기 전 버전의 것) }
export function sumEstimate(est, { work = 'stages', research = false, meeting = false, kept = [], fork = '', cross = false } = {}) {
  const e = est && typeof est === 'object' ? est : {};
  const n = (v) => (Number.isFinite(v) ? v : 0);
  let min = n(e.spent);
  let max = n(e.spent);
  if (research && e.research?.can) { min += n(e.research.min); max += n(e.research.max); }
  if (meeting && e.meeting?.can) { min += n(e.meeting.min); max += n(e.meeting.max); }
  let last = 0;
  if (work === 'cards' && e.cards) {
    min += n(e.cards.min);
    max += n(e.cards.max);
    last = n(e.cards.last);
  } else {
    const keep = new Set((Array.isArray(kept) ? kept : []).map(Number));
    const left = (Array.isArray(e.stages) ? e.stages : []).filter((s) => !s.drop || keep.has(Number(s.index)));
    for (const s of left) { min += n(s.min); max += n(s.max); }
    const back = left.filter((s) => !s.review).at(-1) || left.at(-1);
    last = back ? n(back.last) : 0;
  }
  const review = n(e.review) + (cross ? n(e.cross) : 0);
  const returns = n(e.returns);
  min += review;
  max += review + returns * (last + review);
  // 끝난 뒤 진행자 정리 1번(결정 0025 개정). 이 값이 없는 옛 어림 조각은 더하지 않는다
  min += n(e.sum);
  max += n(e.sum);
  if (fork && fork !== 'off' && e.fork) max += n(e.fork.calls) * ((meeting && e.meeting?.can && e.fork.prep ? 1 : 0) + (work === 'cards' && e.cards ? 0 : n(e.fork.stages)));
  return { min, max, returns, cap: n(e.cap), spent: n(e.spent), sum: n(e.sum) };
}

// 그 목표에서 일할 프로바이더들의 한도 기록 가운데 아직 유효한 창만(초기화 시각이 미래이거나 없고, 사용률이 숫자). 새로 읽지 않고 받은 기록만 본다.
// limits: { [provider]: { windows: { [창 이름]: { pct, resetsAt(초) } }, observedAt(ms) } }, providers: 보일 프로바이더 순서.
// → [{ provider, windows: [{ key, pct, resetsAt }], observedAt, ago(관측 뒤 지난 분, 모르면 null) }] (보일 창이 없는 프로바이더는 빠진다)
const ORDER = ['five_hour', 'seven_day'];
export function limitRows(limits, providers, now = Date.now()) {
  const out = [];
  for (const p of [...new Set(providers || [])]) {
    const l = limits?.[p];
    if (!l || typeof l !== 'object') continue;
    const windows = Object.entries(l.windows || {})
      .filter(([, w]) => w && typeof w.pct === 'number' && Number.isFinite(w.pct) && (!w.resetsAt || w.resetsAt * 1000 > now))
      .map(([key, w]) => ({ key, pct: w.pct, resetsAt: w.resetsAt || 0 }))
      .sort((a, b) => (ORDER.indexOf(a.key) < 0 ? 9 : ORDER.indexOf(a.key)) - (ORDER.indexOf(b.key) < 0 ? 9 : ORDER.indexOf(b.key)));
    if (!windows.length) continue;
    const at = Number(l.observedAt) || 0;
    out.push({ provider: p, windows, observedAt: at, ago: at ? Math.max(0, Math.floor((now - at) / 60000)) : null });
  }
  return out;
}

// 목표 화면의 "호출 n / 상한" 옆에 보일 AI(결정 0026 개정 2026-12-11): 팀원이 직접 정한 AI(자동 라우팅은 어디로 갈지 몰라서 뺀다)와 이 목표에서 실제로 답한 AI. 가상 AI(mock)는 뺀다(결정 0021)
export function goalAis(mission, team, agents, messages) {
  const ids = new Set((team?.stages || []).flatMap((x) => x.agentIds || []).map(String));
  const out = (agents || []).filter((a) => ids.has(String(a.id)) && a.routing !== 'auto').map((a) => a.provider);
  for (const x of messages || []) if (x?.role === 'agent' && (x.missionId || x.card?.missionId) === mission?.id) out.push(x.provider);
  return [...new Set(out)].filter((p) => p && p !== 'mock');
}

// 그 AI 들의 지금 사용률: limitRows 에서 초기화 시각을 모르고 받은 지 오래된 창(windowPassed)까지 뺀다. 아는 값이 없는 AI 는 windows 가 빈 줄, 모두 모르면 줄이 없다
export function rateRows(limits, providers, now = Date.now()) {
  const known = new Map(limitRows(limits, providers, now).map((r) => [r.provider, r]));
  const rows = [...new Set(providers || [])].map((p) => {
    const r = known.get(p);
    return { provider: p, windows: (r?.windows || []).filter((w) => !windowPassed(w, r.observedAt, now)), ago: r ? r.ago : null };
  });
  return rows.some((r) => r.windows.length) ? rows : [];
}

// 이 세션에서 마지막으로 끝난 목표(완주 보고가 있는 목표)의 호출당 평균 환산 토큰: 그 목표의 답에 적힌 사용량의 환산 합 ÷ 보고에 적힌 호출 수.
// 사용량을 알려 주지 않은 답은 0 으로 들어간다. 끝난 목표·호출·사용량이 없으면 null → { missionId, avg }
export function goalAverage(messages, runs) {
  const r = (messages || []).findLast((x) => x?.kind === 'report' && x.missionId);
  if (!(r?.calls?.used > 0)) return null;
  const runIds = (runs || []).filter((x) => x.missionId === r.missionId).map((x) => x.id);
  const sum = weighted(usageBreakdown(messages, { missionId: r.missionId, runIds }).total);
  return sum > 0 ? { missionId: r.missionId, avg: Math.round(sum / r.calls.used) } : null;
}

// 한도 기록이 몇 분 전 것인지를 보일 단위로(결정 0019): 60분 미만은 분, 24시간 미만은 시간, 그 넘어는 일(오래된 기록). 모르면 null
// → { n, unit: 'min'|'hour'|'day', old }
export function recordAge(min) {
  if (!Number.isFinite(min) || min < 0) return null;
  if (min < 60) return { n: Math.floor(min), unit: 'min', old: false };
  if (min < 1440) return { n: Math.floor(min / 60), unit: 'hour', old: false };
  return { n: Math.floor(min / 1440), unit: 'day', old: true };
}
