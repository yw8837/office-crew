// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// "2시간 20분 44초 작업 중" 표시의 판단과 글(DOM 없음, 결정 0061). 화면은 views/session.js 의 WorkClock 이 1초마다 다시 부른다

// 초까지: 5초 · 3분 12초 · 2시간 20분 44초
export function clockWords(t, ms) {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const [h, m, r] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  return h ? t('{h}시간 {m}분 {s}초', { h, m, s: r }) : m ? t('{m}분 {s}초', { m, s: r }) : t('{s}초', { s: r });
}

/**
 * 지금 보일 시계. 도는 실행이 없으면 null.
 * 계속 일하기(∞) 묶음이 살아 있으면 묶음을 시작한 때부터, 아니면 이 실행을 시작한 때부터 센다(기다린 시간도 들어간다).
 * @returns {{ kind: 'work'|'wait'|'pause'|'rest', keep: boolean, ms: number, left?: number, why?: string, n?: number, max?: number } | null}
 */
export function workClock({ run, chain = null, now = Date.now() }) {
  if (!run || run.endedAt || !['running', 'paused', 'waiting'].includes(run.status)) return null;
  // 이 묶음의 목표 실행일 때만 ∞ 로 센다(끊긴 묶음이 남아 있는 세션에서 보낸 다른 말은 그 실행만)
  const keep = !!chain?.persist && ['on', 'off'].includes(chain.status) && !!run.missionId && (chain.goals || []).some((g) => g.missionId === run.missionId);
  const from = keep ? Math.min(chain.startedAt || run.startedAt || now, run.startedAt || now) : run.startedAt || now;
  const base = { keep, ms: Math.max(0, now - from) };
  if (run.rest) return { ...base, kind: 'rest', left: Math.max(0, run.rest.until - now), why: run.rest.why || '', n: run.rest.n, max: run.rest.max };
  return { ...base, kind: run.status === 'waiting' ? 'wait' : run.status === 'paused' ? 'pause' : 'work' };
}
