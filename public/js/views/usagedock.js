// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 사용량 표시(오른쪽 아래 고정): 어느 화면에서든 계정 한도와 오늘 쓴 토큰을 본다. 누르면 펼쳐진다.
// 오늘 토큰은 실행 중 계속 오르고, 한도 %는 마지막으로 받은 값이다(GPT 는 Codex 기록이 바뀌면 1분 안에, Antigravity 는 실행 뒤와 확인 단추로, Claude 는 앱에서 Claude 가 돌 때만)
import { useState, useRef, useEffect } from 'preact/hooks';
import { html, Icon, ProviderChip, fmtTok, fmtCost } from '../ui.js';
import { state, go, changed, toast } from '../state.js';
import { post } from '../api.js';
import { Limits, usageTip, howUpdated } from './session.js';
import { weighted, livePeak } from '../usage-numbers.js';
import { t } from '../i18n/index.js';
import { dockFocus } from '../a11y.js';
import { ForecastLines } from './usagemeter.js'; // 한도 소진 예측(결정 0050)

const SHORT = { claude: 'Claude', codex: 'GPT', gemini: 'Gemini', hermes: 'Hermes', openai: 'API', local: 'local', acp: 'ACP', antigravity: 'Antigravity', 'antigravity-cg': 'Antigravity (Claude·GPT)' };
const shortName = (id) => SHORT[id] || (String(id).startsWith('codex-') ? 'GPT+' : id);
const level = (pct) => (pct >= 90 ? ' high' : pct >= 60 ? ' mid' : '');
// 확인 단추를 눌렀을 때 안티그래비티 할당량을 못 읽은 이유(서버의 상태 이름 → 알림)
const AGY_MSG = {
  login: () => t('Antigravity 로그인이 필요해. 설정의 ACP 카드에서 로그인을 눌러 줘.'),
  old: () => t('Antigravity CLI를 1.5.22 이상으로 업데이트해야 할당량을 볼 수 있어.'),
  apikey: () => t('Gemini API 키로 로그인하면 Antigravity 할당량을 볼 수 없어.'),
  unknown: () => t('Antigravity 할당량을 확인하지 못했어. 설정의 ACP 카드에서 다시 확인을 눌러 봐.'),
};
export function UsageDock() {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('ui.dock') === '1'; } catch { return false; } });
  const box = useRef(null);
  const moved = useRef(false);
  const [checking, setChecking] = useState(false);
  // 한도 지금 확인: Codex 기록을 다시 읽고 안티그래비티 할당량을 확인한다(서버가 15초에 한 번까지만 실제로 돌린다)
  const checkNow = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const r = await post('/api/usage/refresh');
      if (r?.usage) { state.usage = r.usage; changed(); }
      if (r && r.ran === false) toast(t('방금 확인했어. 잠시 뒤에 다시 눌러 줘.'), 'info');
      else if (r?.agy && r.agy !== 'ok') toast(AGY_MSG[r.agy]?.() || AGY_MSG.unknown(), 'warn', 7000);
    } catch (e) { toast(e.message, 'error'); } finally { setChecking(false); }
  };
  const toggle = (v) => { moved.current = true; setOpen(v); try { localStorage.setItem('ui.dock', v ? '1' : '0'); } catch { /* 저장소가 막혀도 이번 화면에선 동작 */ } };
  // 눌러서 펼치거나 접으면 단추가 바뀌어 초점이 사라지니, 펼치면 접기 단추로·접으면 알약으로 옮긴다(처음 그릴 때는 옮기지 않음)
  useEffect(() => {
    const where = dockFocus(moved.current, open);
    moved.current = false;
    if (where === 'close') box.current?.querySelector('.ud-close')?.focus();
    else if (where === 'pill') box.current?.focus();
  }, [open]);
  const lim = state.usage?.limits || {};
  const today = Object.fromEntries(Object.entries(state.usage?.today || {}).filter(([p]) => p !== 'mock')); // 가상 AI(mock)는 화면에 보이지 않는다(결정 0021)
  // 오늘 토큰은 환산(결정 0026: 새 입력 + 캐시 쓰기 + 출력 + 캐시 읽기÷10). 나눈 값은 도움말에
  const sum = Object.values(today).reduce((a, v) => { for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) a[k] += v[k] || 0; return a; }, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  const total = weighted(sum);
  // AI마다 가장 많이 찬 한도 창 하나만 알약에 보인다. 이미 지난 창은 빼고, 그 AI 의 창이 전부 지났으면 "—"(빨강·노랑 없이)
  const now = Date.now();
  const peaks = Object.entries(lim)
    .map(([p, v]) => [p, livePeak(v, now), Object.values(v.windows || {}).some((w) => typeof w?.pct === 'number')])
    .filter(([, pct, any]) => pct !== null || any);

  if (!open) {
    return html`<button class="usage-dock pill" ref=${box} onClick=${() => toggle(true)} title=${t('사용량 펼치기')} aria-label=${t('사용량 펼치기')}>
      <${Icon} name="chart" />
      ${peaks.map(([p, pct]) => html`<span class=${`ud-p${pct === null ? ' passed' : level(pct)}`}><i></i>${shortName(p)} <b>${pct === null ? '—' : `${pct}%`}</b></span>`)}
      <span class="ud-today" title=${usageTip(sum)}>${t('오늘 사용량 {n}', { n: fmtTok(total) })}</span>
    </button>`;
  }
  return html`<div class="usage-dock open" role="region" aria-label=${t('사용량')} ref=${box}>
    <div class="ud-head">
      <b><${Icon} name="chart" /> ${t('사용량')}</b>
      <span class="grow"></span>
      <button class="btn sm ghost" onClick=${() => go('usage')}>${t('자세히 보기')}</button>
      <button class="icon-btn ud-close" title=${t('사용량 접기')} aria-label=${t('사용량 접기')} onClick=${() => toggle(false)}><${Icon} name="x" /></button>
    </div>
    <div class="ud-body">
      <div class="ud-sec ud-lim">${t('계정 한도')}
        <button type="button" class="icon-btn ud-check" disabled=${checking} aria-busy=${checking ? 'true' : 'false'} title=${t('한도 지금 확인')} aria-label=${t('한도 지금 확인')} onClick=${checkNow}>${checking ? html`<span class="spin"></span>` : html`<${Icon} name="refresh" />`}</button>
      </div>
      <${Limits} lim=${lim} />
      ${howUpdated(lim) && html`<div class="small muted ud-how">${howUpdated(lim)}</div>`}
      <${ForecastLines} />
      <div class="ud-sec">${t('오늘 (모든 세션)')}</div>
      ${Object.entries(today).map(([p, v]) => html`<div class="stat" title=${usageTip(v)}><span><${ProviderChip} id=${p} /></span><span>${t('사용량 {n} 토큰', { n: fmtTok(weighted(v)) })} ${fmtCost(v.cost)} · ${t('{n}회', { n: v.calls })}</span></div>`)}
      ${!Object.keys(today).length && html`<div class="muted small">${t('오늘 기록 없음')}</div>`}
    </div>
  </div>`;
}
