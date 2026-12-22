// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 키보드·초점 판단(순수 함수). DOM 을 직접 만지지 않고 넘겨받은 값만 본다 → test/ui-static.test.js 가 가짜 객체로 시험한다

// app.css 의 덮는 사이드바·덮는 오른쪽 패널 폭과 같아야 한다(시험이 대조한다)
export const NARROW_SIDE = '(max-width: 860px)';
export const NARROW_RIGHT = '(max-width: 1180px)';
// 휴대폰처럼 손가락으로 누르는 화면: 창이 열려도 입력칸에 초점을 주지 않는다(화면 키보드가 바로 올라오지 않게)
export const COARSE = '(pointer: coarse)';

// Esc 한 번에 닫을 층. 순서: 우클릭 메뉴(contextmenu.js 가 먼저 받고 전파를 막는다) → 창(맨 위 창이 스스로 닫는다) →
// 덮는 오른쪽 패널 → 덮는 사이드바 → 상세 창 → 보던 세션으로 돌아가기(글을 쓰는 중이 아닐 때).
// 한글 조합 중이거나 다른 곳이 이미 처리한 Esc 는 건드리지 않는다
export function escTarget({ composing = false, handled = false, modal = false, right = false, side = false, inspector = false, back = false, typing = false } = {}) {
  if (composing || handled || modal) return null;
  if (right) return 'right';
  if (side) return 'side';
  if (inspector) return 'inspector';
  if (back && !typing) return 'back';
  return null;
}

// 창이 열릴 때 초점 둘 곳: 안쪽 내용이 이미 창 안에 초점을 줬으면 그대로(null), 손가락 화면이거나 조작 요소가 없으면 창 자체('self'),
// 아니면 본문의 첫 조작 요소
export function firstFocus({ inside = false, coarse = false, first = null } = {}) {
  if (inside) return null;
  if (coarse || !first) return 'self';
  return first;
}

// 창이 닫힐 때 초점을 돌려줄 곳: 창을 연 단추가 아직 화면에 있고, 초점이 사라졌거나 닫히는 창 안에 있을 때만 그 단추
export function restoreFocus({ from = null, body = null, connected = false, now = null, inside = false } = {}) {
  if (!from || from === body || !connected) return null;
  return !now || now === body || inside ? from : null;
}

// 창 안 Tab 순환. list: 창 안에서 초점 받을 것(순서대로), active: 지금 초점. 옮길 곳(브라우저 기본을 막는다) 또는 null(기본 그대로).
// 받을 것이 없으면 'self'(창 자체에 머문다)
export function trapTab(list = [], active = null, shift = false) {
  if (!list.length) return 'self';
  const i = list.indexOf(active);
  if (shift) return i <= 0 ? list[list.length - 1] : null;
  return i === -1 || i === list.length - 1 ? list[0] : null;
}

// 하나만 고르는 묶음(role="radiogroup")의 화살표 키 → 옮길 칸 번호. 해당 없는 키면 null
export function nextIndex(i, n, key) {
  if (!n) return null;
  if (key === 'ArrowRight' || key === 'ArrowDown') return (i + 1) % n;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (i - 1 + n) % n;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  return null;
}

// role="button" 인 카드·줄의 Enter·Space. 안에 든 다른 단추에서 올라온 키는 넘긴다
export const isActivate = (e) => e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ');
export const onActivate = (fn) => (e) => { if (isActivate(e)) { e.preventDefault(); fn(e); } };

// 사용량 표시를 눌러 펼치거나 접은 뒤 초점 둘 곳(처음 그릴 때는 옮기지 않는다)
export const dockFocus = (moved, open) => (!moved ? null : open ? 'close' : 'pill');
