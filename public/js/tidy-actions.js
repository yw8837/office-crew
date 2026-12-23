// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 세션 정리(결정 0049)의 메뉴 항목과 바꾸기: 사이드바의 더보기 메뉴와 우클릭 메뉴가 같은 항목을 쓴다. 바꾼 직후 몇 초간 "되돌리기" 토스트(초점은 그 단추로)
import { toast } from './state.js';
import { patch, del } from './api.js';
import { t, getLang } from './i18n/index.js';
import { tidyOf, snoozeUntil, SNOOZE_CHOICES } from './session-tidy.js';

const UNDO_MS = 6000;
const CHOICE = () => ({ '1h': t('1시간 뒤'), '3h': t('3시간 뒤'), tomorrow: t('내일 아침'), week: t('다음 주') });

// 깰 시각을 짧게(요일·시각)
export const whenText = (ms) => {
  try { return new Date(ms).toLocaleString(getLang(), { weekday: 'short', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return new Date(ms).toLocaleString(); }
};

const send = (id, state, until) => patch(`/api/sessions/${id}`, { tidy: state || null, ...(state === 'snoozed' ? { until } : {}) });

// 정리 상태 바꾸기. 성공하면 바꾸기 전 값으로 돌리는 "되돌리기" 토스트
export async function setTidy(s, state, until) {
  const prev = s.tidy && tidyOf(s) ? s.tidy : null;
  try { await send(s.id, state, until); } catch (e) { toast(e.message, 'error'); return false; }
  const title = s.title;
  const text = state === 'done' ? t("'{title}'을(를) 끝냄으로 옮겼어. 새 글이 오면 다시 위로 올라와.", { title })
    : state === 'snoozed' ? t("'{title}'을(를) {when}까지 미뤘어. 질문·확인·오류가 생기면 일찍 깨워.", { title, when: whenText(until) })
      : state === 'archived' ? t("'{title}'을(를) 보관했어. 지운 게 아니라 검색하면 찾을 수 있어.", { title })
        : t("'{title}'을(를) 목록으로 돌렸어.", { title });
  const undo = () => send(s.id, prev?.state || null, prev?.until).then(() => toast(t('되돌렸어.'), 'ok', 1500), (e) => toast(e.message, 'error'));
  const id = toast(text, 'ok', UNDO_MS, { label: t('되돌려 놓기'), run: undo });
  // 키보드로도 바로 되돌릴 수 있게 초점을 토스트의 단추로 옮긴다(초점이 있는 동안 토스트 시간은 멈춘다). 화면에 그려질 때까지 몇 번 기다린다
  let tries = 0;
  const focusUndo = () => {
    const b = document.querySelector(`[data-toast="${id}"] .toast-act`);
    if (b) b.focus({ preventScroll: true }); else if (++tries < 10) requestAnimationFrame(focusUndo);
  };
  if (typeof document !== 'undefined') requestAnimationFrame(focusUndo);
  return true;
}

// 메뉴 항목 [{ label, run } | { label, sub }]: 지금 상태에 맞는 것만. 미루기는 메뉴가 길어지지 않게 한 줄로 접고,
// 누르면 같은 메뉴 자리에 깰 때 고르기(sub)가 열린다(사이드바 더보기 메뉴·우클릭 메뉴 둘 다)
export function tidyItems(s) {
  const st = tidyOf(s);
  const snooze = { label: t('미루기…'), sub: SNOOZE_CHOICES.map((c) => ({ label: CHOICE()[c], run: () => setTidy(s, 'snoozed', snoozeUntil(c)) })) };
  if (st === 'archived') return [{ label: t('보관에서 꺼내기'), run: () => setTidy(s, null) }];
  const items = [];
  if (st === 'done' || st === 'snoozed') items.push({ label: st === 'done' ? t('다시 목록으로') : t('지금 깨우기'), run: () => setTidy(s, null) });
  if (st !== 'done') items.push({ label: t('끝냄으로 옮기기'), run: () => setTidy(s, 'done') });
  if (st !== 'snoozed') items.push(snooze);
  items.push({ label: t('보관하기'), run: () => setTidy(s, 'archived') });
  return items;
}

// 세션 이름 바꾸기·지우기: 사이드바 더보기 메뉴와 우클릭 메뉴가 같이 쓴다
export async function renameSession(s) {
  const v = prompt(t('세션 이름'), s.title);
  if (v && v.trim()) await patch(`/api/sessions/${s.id}`, { title: v.trim() }).catch((e) => toast(e.message, 'error'));
}
export async function removeSession(s) {
  if (!confirm(t("'{title}' 세션을 삭제할까? 대화 기록이 지워져.", { title: s.title }))) return;
  await del(`/api/sessions/${s.id}`).catch((e) => toast(e.message, 'error'));
}

// 우클릭 메뉴의 세션 줄 항목: 더보기 메뉴와 같은 차례(이름 바꾸기·고정·정리·삭제)
export function rowItems(s) {
  return [
    { label: t('이름 바꾸기'), run: () => renameSession(s) },
    { label: s.pinned ? t('고정 해제') : t('고정'), run: () => patch(`/api/sessions/${s.id}`, { pinned: !s.pinned }).catch((e) => toast(e.message, 'error')) },
    ...tidyItems(s),
    { label: t('삭제'), run: () => removeSession(s), danger: true },
  ];
}
