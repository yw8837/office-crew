// 세션 정리(결정 0049)의 메뉴 항목과 바꾸기: 사이드바의 더보기 메뉴와 우클릭 메뉴가 같은 항목을 쓴다. 바꾼 직후 몇 초간 "되돌리기" 토스트(초점은 그 단추로)
import { toast } from './state.js';
import { patch } from './api.js';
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

// 메뉴 항목 [{ label, run }]: 지금 상태에 맞는 것만
export function tidyItems(s) {
  const st = tidyOf(s);
  const snooze = SNOOZE_CHOICES.map((c) => ({ label: t('미루기: {when}', { when: CHOICE()[c] }), run: () => setTidy(s, 'snoozed', snoozeUntil(c)) }));
  if (st === 'archived') return [{ label: t('보관에서 꺼내기'), run: () => setTidy(s, null) }];
  const items = [];
  if (st === 'done' || st === 'snoozed') items.push({ label: st === 'done' ? t('다시 목록으로') : t('지금 깨우기'), run: () => setTidy(s, null) });
  if (st !== 'done') items.push({ label: t('끝냄으로 옮기기'), run: () => setTidy(s, 'done') });
  if (st !== 'snoozed') items.push(...snooze);
  items.push({ label: t('보관하기'), run: () => setTidy(s, 'archived') });
  return items;
}
