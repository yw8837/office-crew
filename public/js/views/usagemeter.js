// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 한도 소진 예측 줄과 대화 맥락 %(결정 0050). 계산은 public/js/usage-forecast.js 의 순수 함수(서버와 같은 함수)
import { html, ProviderChip } from '../ui.js';
import { state, toast } from '../state.js';
import { post } from '../api.js';
import { t, locale } from '../i18n/index.js';
import { pickForecast, lastContext, CONTEXT_FULL, NO_LIMITS } from '../usage-forecast.js';

const winName = (key) => ({ five_hour: t('5시간 창'), seven_day: t('주간 창') }[key] || key);
const when = (ms) => new Date(ms).toLocaleString(locale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// AI마다 한 줄: "지금 속도면 초기화 전에 바닥남/여유". 앱이 본 사용률 변화가 모자라면(기록 2개 미만·짧음·오래됨) 그 AI 는 안 보인다
export function ForecastLines({ hist = state.usage?.limitHist, now = Date.now() }) {
  const rows = Object.entries(hist || {}).filter(([p]) => !NO_LIMITS.has(p)).map(([p, h]) => [p, pickForecast(h, now)]).filter(([, f]) => f);
  if (!rows.length) return null;
  return html`<div class="forecast" role="list" aria-label=${t('한도 소진 예측')}>
    ${rows.map(([p, f]) => html`<div class=${`stat small forecast-row${f.state === 'out' ? ' warn' : ''}`} role="listitem" title=${t('앱이 본 사용률 변화로 셈: 시간당 약 {n}%p', { n: f.perHour })}>
      <span><${ProviderChip} id=${p} /></span>
      <span>${f.state === 'out'
        ? t('지금 속도면 {win} 초기화({reset}) 전에 바닥남 · 약 {at}', { win: winName(f.key), reset: when(f.resetsAt), at: when(f.at) })
        : t('지금 속도면 {win} 초기화({reset})까지 여유 · 예상 {pct}%', { win: winName(f.key), reset: when(f.resetsAt), pct: f.endPct })}</span>
    </div>`)}
  </div>`;
}

// 요약해서 새 대화로 이어 가기: 같은 AI 가 인수인계 메모를 쓰고(AI 1번), 끝나면 그 AI 의 CLI 대화를 새로 시작해 메모를 받는다(결정 0008 의 넘기기 흐름)
async function restart(sid, agentId) {
  if (!window.confirm(t('이 에이전트에게 지금까지 한 일을 요약하게 하고, 다음부터는 그 요약으로 새 대화를 시작할까? AI를 한 번 부르니까 사용량이 들어.'))) return;
  try { await post(`/api/sessions/${sid}/handoff`, { agentId, restart: true }); } catch (e) { toast(e.message, 'error'); }
}

// 에이전트 카드의 맥락 %: 마지막 실행의 입력 토큰(캐시 포함) ÷ 그 모델의 맥락 창. 창 크기를 모르는 모델이면 안 보인다
export function CtxMeter({ s, agent }) {
  const c = lastContext(s?.messages, agent?.id);
  if (!c) return null;
  const full = c.pct > CONTEXT_FULL;
  // 이어 가는 대화가 없으면 서버가 까닭과 함께 거절한다(화면의 대화 번호는 실행 중에 갱신되지 않아 여기서 보지 않는다). 메모를 쓰는 중이면 단추를 감춘다
  const canRestart = full && !(s.messages || []).some((m) => m.handoff && String(m.agentId) === String(agent.id) && m.status === 'running');
  return html`<div class=${`sub ctx-meter${full ? ' warn' : ''}`} title=${t('마지막 실행의 입력 {n}토큰 / 맥락 창 {w}토큰 ({model})', { n: c.tokens.toLocaleString(), w: c.window.toLocaleString(), model: c.model || '?' })}>
    ${t('맥락 {pct}%', { pct: c.pct })}
    ${canRestart && html` <button type="button" class="btn sm" onClick=${(e) => { e.stopPropagation(); restart(s.id, agent.id); }}>${t('요약해서 새 대화로 이어 가기')}</button>`}
  </div>`;
}
