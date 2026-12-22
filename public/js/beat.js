// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 느린 박자(1초에 4번): 일하는 동안 계속 보이는 작은 표시(빙글이·도는 세션 점·흐르는 답의 커서·내 차례 고리)를 CSS 무한 애니메이션 대신 이 박자로 바꾼다.
// 무한 애니메이션은 7px 짜리 점 하나라도 브라우저가 화면 주사율(초당 60번 이상)로 계속 그리게 만든다. 터미널의 진행 표시처럼 끊어서 바꾸면 그 비용이 거의 없어진다.
// html 의 data-beat 가 0~3 을 돌고, 모양은 CSS(app.css·stage.css 의 [data-beat])가 정한다. 그런 표시가 없거나 창이 가려졌거나 움직임 줄이기면 아무것도 하지 않는다
export const BEAT_MS = 250;
export const BEAT_FOR = '.spin, .sess .dot, .msg.streaming, .stg-bd.pulse';

// 한 박자: 바꿨으면 true
export function beat(doc, reduced = false) {
  const root = doc.documentElement;
  if (reduced) { delete root.dataset.beat; return false; } // 도중에 켜도 표시가 흐려진 채 굳지 않게 처음 모양으로
  if (doc.hidden || !doc.querySelector(BEAT_FOR)) return false;
  root.dataset.beat = String(((Number(root.dataset.beat) || 0) + 1) % 4);
  return true;
}

export function startBeat() {
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  return setInterval(() => beat(document, mq.matches), BEAT_MS);
}
