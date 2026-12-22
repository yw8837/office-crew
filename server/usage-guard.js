// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 요금 가드(결정 0050): 스스로 이어 가기(결정 0045)가 다음 목표를 시작하기 전에, 그 목표에 쓸 팀의 AI마다 구독 한도를 본다.
// 근거는 앱이 이미 받은 값뿐(CLI 스트림의 한도 이벤트, 하루 몫 dayBudget, 구독 한도 % 상한 0026). AI 호출 없음.
// - 5시간 창(그 밖의 짧은 창도): 상한 이상이면 위험. 다만 곧(SOON) 초기화되면 남은 걸 써도 되니 막지 않는다
// - 이미 다 찬 창(100% 이상·거절 기록, 안 풀림): 멈춘다. 곧(SOON) 초기화되면 계속, 초기화 시각을 모르면 멈춘다.
//   한도 대기(0019)에 맡기지 않는 까닭: 기본(waitForResetMin 0)이면 그 AI 로 그대로 시작해 일 단계에서 사람을 기다리며 멈춘다(한도에 잘릴 목표를 시작하는 셈)
// - 주간 창: 상한 이상이면 위험. 오늘 하루 몫을 넘었어도 위험(초기화가 가까워도 주간은 아낀다).
//   하루 몫: 하루 예산 설정(dailyBudget)이 켜져 있으면 그 %p, 꺼져 있으면 오늘 시작 때 남은 % ÷ 초기화까지 남은 날 수(하루 미만이면 1일)
// - 사용률 기록이 없는 AI는 막지 않고 "모름"으로 적는다. 사용자가 "지금 다시 쓰기"로 푼 뒤의 옛 기록은 보지 않는다
import { tr } from './i18n.js';
import { dayBudget } from './budget.js';
import { windowPassed } from '../public/js/usage-numbers.js';
import { NO_LIMITS } from '../public/js/usage-forecast.js';

export const SOON_MS = 30 * 60e3;
export const GUARD_CAP = 90; // % 상한(limitCap)이 꺼져 있을 때 가드가 보는 %
const DAY = 24 * 3600e3;

// 주간 창의 하루 몫(%p). 하루 예산 설정이 켜져 있으면 그 값, 꺼져 있으면 오늘 시작 때 남은 양을 초기화까지 남은 날로 나눈 값(하루 미만이면 1일, 소수 한 자리)
export function dayShare(settings = {}, base = null, now = Date.now()) {
  if (settings.dailyBudget) return Number(settings.dailyBudgetPercent) || 13;
  const resets = (base?.week?.resetsAt || base?.resetsAt || 0) * 1000;
  if (!base || !(resets > now)) return null;
  const left = Math.max(0, 100 - (Number(base.pct) || 0));
  const days = Math.max(1, (resets - now) / DAY);
  return Math.max(0.1, Math.round((left / days) * 10) / 10);
}

const pad = (n) => String(n).padStart(2, '0');
export const clock = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

// providers: 다음 목표에 쓸 AI 들. limits·dayBase: store.usage 의 값. settings: limitCap(0이면 90으로 본다)·dailyBudget·dailyBudgetPercent.
// → { stop, rows: [{ provider, state: 'risk'|'ok'|'unknown', hits: [{ key, pct, resetsAt(초), kind: 'cap'|'full'|'day', spent?, allowance? }], soon: [{ key, pct, resetsAt }] }], text }
export function guardCheck({ providers = [], limits = {}, dayBase = {}, settings = {}, now = Date.now(), label = (p) => p } = {}) {
  const cap = Number(settings.limitCap) > 0 ? Number(settings.limitCap) : GUARD_CAP;
  const rows = [];
  for (const p of [...new Set(providers.filter(Boolean).map(String))]) {
    if (NO_LIMITS.has(p)) continue;
    const l = limits?.[p];
    const released = !!l?.releasedAt && l.releasedAt >= (l.observedAt || 0);
    // 거절 기록(status rejected)의 사용률 없는 창은 다 찬 것으로 본다(초기화 시각이 있고 안 지났을 때만, 한도 대기와 같은 기준)
    const rejected = l?.status === 'rejected';
    const live = Object.entries(l?.windows || {})
      .map(([key, w]) => [key, w && typeof w.pct !== 'number' && rejected && w.resetsAt * 1000 > now ? { ...w, pct: 100 } : w])
      .filter(([, w]) => w && typeof w.pct === 'number' && Number.isFinite(w.pct) && !windowPassed(w, l.observedAt, now));
    if (!live.length) { rows.push({ provider: p, state: 'unknown', hits: [], soon: [] }); continue; }
    const hits = [];
    const soon = [];
    if (!released) {
      for (const [key, w] of live) {
        if (w.pct < cap) continue;
        const left = w.resetsAt ? w.resetsAt * 1000 - now : Infinity;
        const full = w.pct >= 100;
        if ((full || key !== 'seven_day') && left <= SOON_MS) soon.push({ key, pct: w.pct, resetsAt: w.resetsAt || 0 });
        else hits.push({ key, pct: w.pct, resetsAt: w.resetsAt || 0, kind: full ? 'full' : 'cap' });
      }
    }
    // 하루 몫: 주간 기록이 있을 때만(풀어 준 날은 dayBudget 이 over 를 끈다)
    const base = dayBase?.[p];
    const share = base?.week ? dayShare(settings, base, now) : null;
    const b = share ? dayBudget(base, base.week, share, now) : null;
    if (b?.over && !hits.some((h) => h.key === 'seven_day')) hits.push({ key: 'seven_day', pct: base.week.pct, resetsAt: base.week.resetsAt || 0, kind: 'day', spent: b.spent, allowance: b.allowance, auto: !settings.dailyBudget });
    rows.push({ provider: p, state: hits.length ? 'risk' : 'ok', hits, soon, peak: Math.max(...live.map(([, w]) => w.pct)) });
  }
  const stop = rows.some((r) => r.state === 'risk');
  return { stop, rows, text: guardText(rows, label) };
}

const winWord = (key) => ({ five_hour: tr('5시간 창'), seven_day: tr('주간 창') }[key] || key);
const resetWord = (sec) => (sec ? tr('{time} 초기화', { time: clock(sec * 1000) }) : tr('초기화 시각 모름'));
// 묶음 보고·진행 기록에 남기는 한 줄(위험한 AI 먼저, 그다음 모름. 괜찮은 AI 는 가장 찬 % 만)
export function guardText(rows, label = (p) => p) {
  const one = (r) => {
    const name = label(r.provider);
    if (r.state === 'unknown') return tr('{ai}: 사용률 모름(막지 않음)', { ai: name });
    if (r.state === 'risk') return r.hits.map((h) => (h.kind === 'day'
      ? tr(h.auto ? '{ai}: {win} {pct}% · 오늘 {spent}%p 써서 하루 몫 {allow}%p(남은 양 ÷ 남은 날)를 넘음 · {reset}' : '{ai}: {win} {pct}% · 오늘 {spent}%p 써서 하루 몫 {allow}%p를 넘음 · {reset}', { ai: name, win: winWord(h.key), pct: h.pct, spent: Math.round(h.spent * 10) / 10, allow: h.allowance, reset: resetWord(h.resetsAt) })
      : h.kind === 'full' ? tr('{ai}: {win} 다 참 · {reset}', { ai: name, win: winWord(h.key), reset: resetWord(h.resetsAt) })
        : tr('{ai}: {win} {pct}% · {reset}', { ai: name, win: winWord(h.key), pct: h.pct, reset: resetWord(h.resetsAt) }))).join('; ');
    const s = r.soon.length ? ` · ${r.soon.map((x) => tr('{win} {pct}%지만 곧 초기화({time})라 남은 걸 씀', { win: winWord(x.key), pct: x.pct, time: clock(x.resetsAt * 1000) })).join(', ')}` : '';
    return `${tr('{ai}: 괜찮음(가장 찬 창 {pct}%)', { ai: name, pct: r.peak })}${s}`;
  };
  const order = { risk: 0, unknown: 1, ok: 2 };
  return [...rows].sort((a, b) => order[a.state] - order[b.state]).map(one).join(' / ');
}
