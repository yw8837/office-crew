// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 공용 UI 부품: 아이콘, 모달, 토글, 아바타, 숫자 포맷, 라벨
import { h } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import htm from 'htm';
import { changed } from './state.js';
import { t, tmap, locale } from './i18n/index.js';
import { firstFocus, restoreFocus, trapTab, nextIndex, COARSE } from './a11y.js';

export const html = htm.bind(h);

// 사무실 모듈(아바타 그리기 포함)은 늦게 불러와도 앱이 뜨게 한다
export const officeMod = { m: null };
import('./office/index.js').then((m) => { officeMod.m = m; changed(); }).catch((e) => console.warn('사무실 모듈 로드 실패', e));

const P = {
  plus: 'M12 5v14M5 12h14',
  search: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM20 20l-4-4',
  book: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4zM5 17a3 3 0 0 1 3-3h11M9 8h6',
  send: 'M5 12h13M13 6l6 6-6 6',
  stop: 'M7 7h10v10H7z',
  clip: 'M20 11.5 12.4 19a5 5 0 0 1-7.1-7.1l8-8a3.4 3.4 0 0 1 4.8 4.8l-8 8a1.7 1.7 0 0 1-2.4-2.4l7.3-7.3',
  at: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zm0 0v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1',
  slash: 'M15 4 9 20',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 12 0v1M16 3.5a4 4 0 0 1 0 7.5M22 21v-1a6 6 0 0 0-4-5.6',
  bot: 'M12 8V4M8 4h8M5 8h14v11H5zM9 13h.01M15 13h.01M9 17h6',
  plug: 'M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  puzzle: 'M9 3h6v3a2 2 0 1 0 4 0V6h2v6h-3a2 2 0 1 0 0 4h3v5h-6v-3a2 2 0 1 0-4 0v3H3v-6h3a2 2 0 1 0 0-4H3V6h6z',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  building: 'M4 21V5l8-3 8 3v16M9 21v-4h6v4M8 8h.01M12 8h.01M16 8h.01M8 12h.01M12 12h.01M16 12h.01M2 21h20',
  panel: 'M4 4h16v16H4zM15 4v16',
  sidebar: 'M4 4h16v16H4zM9 4v16',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  play: 'M7 5l12 7-12 7z',
  pause: 'M8 5v14M16 5v14',
  skip: 'M5 5l10 7-10 7zM19 5v14',
  check: 'M5 12l5 5L20 7',
  x: 'M6 6l12 12M18 6 6 18',
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  refresh: 'M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
  file: 'M6 3h8l5 5v13H6zM14 3v5h5',
  split: 'M4 4h16v16H4zM4 11h16',
  msg: 'M4 5h16v11H8l-4 4z',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  login: 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01',
  hand: 'M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8a8 8 0 0 0 16 0v-3a2 2 0 0 0-4 0',
  pin: 'M12 17v5M9 3h6l-1 7 4 3H6l4-3z',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  mail: 'M3 6h18v12H3zM3 7l9 7 9-7',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 7v5l3 2',
  board: 'M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z',
};

export function Icon({ name, size }) {
  return html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style=${size ? `width:${size}px;height:${size}px` : ''} aria-hidden="true"><path d=${P[name] || P.info} /></svg>`;
}

// 창 안에서 초점을 받을 수 있는 것(숨은 것·꺼진 것 빼고)
const FOCUSABLE = 'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

const focusables = (root) => [...(root?.querySelectorAll(FOCUSABLE) || [])].filter((x) => x.getClientRects().length > 0);
// 겹친 창 중 맨 위(문서 순서로 마지막에 그려진) 창인지
const isTopModal = (el) => { const all = document.querySelectorAll('.modal'); return all[all.length - 1] === el; };

export function Modal({ title, onClose, children, foot, size = '' }) {
  const box = useRef(null);
  // 창을 연 단추는 처음 그릴 때 기억한다(안쪽 내용이 제 칸으로 초점을 먼저 옮길 수 있어서 효과 안에서는 늦다)
  const opener = useRef(undefined);
  if (opener.current === undefined) opener.current = document.activeElement;
  // 키는 맨 위 창만 받는다: Esc 는 그 창 하나만 닫고(한글 조합 중·이미 처리된 Esc 는 넘긴다), Tab·Shift+Tab 은 창 안에서 돈다
  useEffect(() => {
    const k = (e) => {
      const el = box.current;
      if (!el || !isTopModal(el)) return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented || e.isComposing) return;
        e.preventDefault();
        onClose?.();
      } else if (e.key === 'Tab') {
        const to = trapTab(focusables(el), document.activeElement, e.shiftKey);
        if (to) { e.preventDefault(); (to === 'self' ? el : to).focus(); }
      }
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onClose]);
  // 열리면 초점을 창 안으로(본문의 첫 조작 요소, 없거나 손가락 화면이면 창 자체). 안쪽 내용이 이미 제 칸에 초점을 줬으면 그대로 둔다.
  // 첫 요소가 초점을 못 받으면(조용히 실패) 창 자체로. 닫히면 창을 연 단추로 되돌린다(그 단추가 아직 화면에 있고, 초점이 다른 데로 가 있지 않을 때만)
  useEffect(() => {
    const from = opener.current;
    const el = box.current;
    if (el) {
      const to = firstFocus({ inside: el.contains(document.activeElement), coarse: matchMedia(COARSE).matches, first: focusables(el.querySelector('.modal-body'))[0] || null });
      if (to && to !== 'self') to.focus();
      if (to === 'self' || (to && document.activeElement !== to)) el.focus();
    }
    return () => restoreFocus({ from, body: document.body, connected: !!from?.isConnected, now: document.activeElement, inside: !!el?.contains(document.activeElement) })?.focus();
  }, []);
  return html`<div class="backdrop" onMouseDown=${(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
    <div class=${`modal ${size}`} role="dialog" aria-modal="true" aria-label=${title} tabindex="-1" ref=${box}>
      <div class="modal-head"><h3>${title}</h3><button class="icon-btn" title=${t('닫기')} aria-label=${t('닫기')} onClick=${onClose}><${Icon} name="x" /></button></div>
      <div class="modal-body">${children}</div>
      ${foot && html`<div class="modal-foot">${foot}</div>`}
    </div>
  </div>`;
}

// describedBy: 스위치를 설명하는 글(못 켜는 이유 등)의 id
export function Toggle({ checked, onChange, title, disabled = false, describedBy }) {
  return html`<label class="switch" title=${title}><input type="checkbox" aria-label=${title} aria-describedby=${describedBy || undefined} checked=${!!checked} disabled=${disabled} onChange=${(e) => onChange(e.target.checked)} /><span></span></label>`;
}

// 하나만 고르는 칩 묶음(role="radiogroup" 안의 role="radio" 단추)의 화살표·Home·End: 옆 칸을 고르고 초점도 옮긴다.
// values: 칸마다의 값(그린 순서), current: 지금 값. 고른 칸만 Tab 이 닿게 각 칸의 tabindex 는 radioTab 으로
export function radioKeyDown(e, values, current, pick) {
  const i = Math.max(0, values.indexOf(current));
  const j = nextIndex(i, values.length, e.key);
  if (j === null) return;
  e.preventDefault();
  pick(values[j]);
  e.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll('[role="radio"]')[j]?.focus();
}
export const radioTab = (values, current, v) => (v === current || (!values.includes(current) && v === values[0]) ? 0 : -1);

// 그림 아바타는 data URL 을 한 번만 blob URL 로 바꿔 둔다 → 메시지마다 큰 문자열을 다시 만들거나 DOM 에 복사하지 않음
const blobUrls = new Map();
function imageUrl(dataUrl) {
  let u = blobUrls.get(dataUrl);
  if (u) return u;
  try {
    const [head, b64] = dataUrl.split(',');
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    u = URL.createObjectURL(new Blob([bytes], { type: head.slice(5, head.indexOf(';')) }));
  } catch { u = dataUrl; }
  if (blobUrls.size > 64) { for (const [k, v] of blobUrls) { if (v.startsWith('blob:')) URL.revokeObjectURL(v); blobUrls.delete(k); break; } }
  blobUrls.set(dataUrl, u);
  return u;
}

export function Avatar({ agent, size = 34 }) {
  const fn = officeMod.m?.renderAvatarSVG;
  if (agent && officeMod.m?.avatarKind?.(agent.avatar) === 'image') {
    const px = agent.avatar.pixel ? ';image-rendering:pixelated' : '';
    return html`<div class="avatar" style=${`width:${size}px;height:${size}px`}><img src=${imageUrl(agent.avatar.image)} alt="" style=${`width:100%;height:100%;object-fit:contain${px}`} /></div>`;
  }
  if (agent && fn) {
    let svg = '';
    try { svg = fn(agent.avatar || {}, { size, color: providerColor(agent.provider), id: agent.id }); } catch { svg = ''; }
    if (svg) return html`<div class="avatar" style=${`width:${size}px;height:${size}px`} dangerouslySetInnerHTML=${{ __html: svg }}></div>`;
  }
  return html`<div class="avatar" style=${`width:${size}px;height:${size}px;background:${agent?.avatar?.outfit || 'var(--panel-3)'}22`}><span class="em">${agent?.emoji || '🤖'}</span></div>`;
}

export const PROVIDER_COLORS = { claude: '#d97757', codex: '#10a37f', gemini: '#8e75ff', hermes: '#7c3aed', openai: '#0ea5e9', local: '#65a30d', acp: '#14b8a6', assistant: '#db2777', mock: '#64748b',
  // 안티그래비티 할당량(화면 표시용 한도 이름. 에이전트의 프로바이더 id 가 아니다)
  antigravity: '#4285f4', 'antigravity-cg': '#4285f4' };
// Codex 추가 계정(codex-xxxx)은 기본 Codex 색·이름 + 계정 이름
const ACCOUNT_NAMES = {};
export function setAccountNames(providers = []) {
  for (const k of Object.keys(ACCOUNT_NAMES)) delete ACCOUNT_NAMES[k];
  for (const p of providers) if (p.base && p.base !== p.id && p.accountName) ACCOUNT_NAMES[p.id] = p.accountName;
}
export const providerColor = (id = '') => PROVIDER_COLORS[id] || PROVIDER_COLORS[String(id).replace(/^codex-[a-z0-9]+$/, 'codex')] || '#888';
export const PROVIDER_SHORT = tmap(() => ({ claude: 'Claude', codex: 'GPT·Codex', gemini: 'Gemini', hermes: 'Hermes', openai: 'API', local: t('로컬'), acp: 'ACP', assistant: t('폰 비서'), mock: t('데모'), antigravity: 'Antigravity', 'antigravity-cg': 'Antigravity (Claude·GPT)',
  ...Object.fromEntries(Object.entries(ACCOUNT_NAMES).map(([id, name]) => [id, `GPT·${name}`])) }));

// title: 마우스를 올리면 보일 글(없으면 안 단다)
export function ProviderChip({ id, title = '' }) {
  return html`<span class="chip" title=${title || undefined} style=${`background:${providerColor(id)}1f;color:${providerColor(id)}`}><span class="pdot-inline" style=${`background:${providerColor(id)}`}></span>${PROVIDER_SHORT[id] || id}</span>`;
}

export const STATE_LABEL = tmap(() => ({
  idle: t('대기'), thinking: t('생각 중'), typing: t('작성 중'), tool: t('도구 사용'), searching: t('검색 중'), reading: t('자료 읽는 중'),
  running: t('실행 중'), waiting: t('응답 대기'), error: t('오류'), done: t('완료'), paused: t('멈춤'), offline: t('자리 비움'),
}));
export const PERM_LABEL = tmap(() => ({
  plan: [t('읽기 전용'), t('계획·분석만, 파일 수정·명령 실행 안 함')],
  default: [t('기본'), t('위험한 작업은 자동 거부')],
  edit: [t('파일 편집 허용'), t('작업 폴더 안 편집 허용')],
  auto: [t('자동 판단'), t('CLI가 알아서 허용 여부 판단')],
  full: [t('전부 허용 ⚠'), t('모든 명령·편집 무승인 실행 (신뢰하는 작업만)')],
}));
export const EFFORT_LABEL = tmap(() => ({ none: t('없음'), minimal: t('최소'), low: t('낮음'), medium: t('중간'), high: t('높음'), xhigh: t('엑스트라'), max: t('최대'), ultra: t('울트라') }));

export function fmtTok(n = 0) {
  if (!n) return '0';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(Math.round(n));
}
export const fmtCost = (c = 0) => (c >= 0.01 ? `$${c.toFixed(2)}` : c > 0 ? `$${c.toFixed(4)}` : '');
export function fmtDur(ms = 0) {
  if (ms < 1000) return `${ms}ms`;
  const s = Math.round(ms / 1000);
  return s < 60 ? t('{s}초', { s }) : t('{m}분 {s}초', { m: Math.floor(s / 60), s: s % 60 });
}
const dayFmt = new Map(); // 언어별 "월 일" 형식기: toLocaleDateString 은 부를 때마다 형식기를 새로 만들어, 세션 목록이 길면 그리기마다 느렸다
export function ago(ts) {
  if (!Number.isFinite(ts)) return ''; // Intl 형식기는 잘못된 날짜에 예외를 던진다
  const d = (Date.now() - ts) / 1000;
  if (d < 60) return t('방금');
  if (d < 3600) return t('{n}분 전', { n: Math.floor(d / 60) });
  if (d < 86400) return t('{n}시간 전', { n: Math.floor(d / 3600) });
  const loc = locale();
  if (!dayFmt.has(loc)) dayFmt.set(loc, new Intl.DateTimeFormat(loc, { month: 'short', day: 'numeric' }));
  return dayFmt.get(loc).format(new Date(ts));
}
export function until(epochSec) {
  if (!epochSec) return '';
  const d = epochSec * 1000 - Date.now();
  if (d <= 0) return t('초기화됨');
  const hrs = Math.floor(d / 3600000);
  if (hrs >= 24) return t('{d}일 {h}시간 뒤 초기화', { d: Math.floor(hrs / 24), h: hrs % 24 });
  if (hrs >= 1) return t('{h}시간 {m}분 뒤 초기화', { h: hrs, m: Math.floor((d % 3600000) / 60000) });
  return t('{m}분 뒤 초기화', { m: Math.max(1, Math.floor(d / 60000)) });
}
// 에이전트의 모델 표시: 직접 설정이면 "모델 · 노력", 자동이면 "✨ 자동·프로필"(세션에서 실제로 고른 모델이 있으면 그걸)
const PROFILE_SHORT = tmap(() => ({ economy: t('경제'), balanced: t('균형'), best: t('최고') }));
export function agentModelText(a, s = null) {
  if (!a) return '';
  if (a.routing === 'auto') {
    const last = s?.messages ? [...s.messages].reverse().find((m) => m.agentId === a.id && m.model) : null;
    return last ? `✨ ${last.model}${last.effort ? ` · ${EFFORT_LABEL[last.effort] || last.effort}` : ''}` : `✨ ${t('자동')}·${PROFILE_SHORT[a.routingProfile] || t('균형')}`;
  }
  return [a.model || t('기본 모델'), EFFORT_LABEL[a.effort] || a.effort].filter(Boolean).join(' · ');
}

export const usageTotal = (u = {}) => (u.input || 0) + (u.output || 0) + (u.cacheRead || 0) + (u.cacheWrite || 0);

export function confirmBox(text) { return window.confirm(text); }

/**
 * 사용자가 고른 그림 파일 → 작은 PNG data URL(긴 변 max px). 투명 배경 유지.
 * 긴 변이 128px 이하면 도트 그림으로 보고 pixel=true(화면에서 흐리지 않게 확대)
 */
export async function imageFileToDataURL(file, max = 256) {
  if (!file || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error(t('PNG·JPG·WEBP·GIF 그림만 올릴 수 있어.'));
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error(t('그림을 읽지 못했어.')));
      i.src = url;
    });
    const w = img.naturalWidth, hgt = img.naturalHeight;
    if (!w || !hgt) throw new Error(t('그림을 읽지 못했어.'));
    const k = Math.min(1, max / Math.max(w, hgt));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(hgt * k));
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = k < 1;
    g.drawImage(img, 0, 0, c.width, c.height);
    return { image: c.toDataURL('image/png'), pixel: Math.max(w, hgt) <= 128 };
  } finally {
    URL.revokeObjectURL(url);
  }
}
