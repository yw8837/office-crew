// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 마을 밖에 둔 주민(결정 0048)의 갈 곳 판단. DOM 없음(시험: test/village-out.test.js)
// 밖에 둔 주민은 쉬는 동안(쉼·꺼짐·일 끝나고 쉬러 감) 마을에 없고, 일을 시작하거나 확인을 기다리거나 오류면 문으로 들어온다.

/** 쉬다가 나가기까지 기다리는 시간(상태가 짧게 깜빡일 때 들락날락하지 않게) */
export const OUT_DELAY_MS = 3000;

/** 마을 밖에 있어야 하는가: { out, state, relax, meeting, errand, helpers } → 'out' | 'in' */
export function villagePlace({ out, state, relax, meeting, errand, helpers } = {}) {
  if (!out || meeting || errand || helpers) return 'in'; // 회의에 불리거나 회의 중 조사를 맡거나 도우미(서브에이전트)가 있으면 들어온다
  if (state === 'idle' || state === 'offline' || (state === 'done' && relax)) return 'out';
  return 'in';
}

/** 집 칸: 주민마다 원래 순서의 칸을 그대로 쓰고, 밖 주민 칸만 비운다(-1, 그 칸은 나무). 한 명을 밖에 둬도 다른 사람 집은 옮겨지지 않는다. [{ out }] → [칸 번호 | -1] */
export function houseIndexes(list) {
  return (Array.isArray(list) ? list : []).map((a, i) => (a && a.out ? -1 : i));
}

/** "마을 안에 두기"를 누른 뒤 초점 둘 곳: 지운 줄 번호와 남은 줄 수 → 다음 줄 번호 | 'toggle'(펼침 단추) | 'office'(그림) */
export function focusAfterKeep(index, left) {
  if (!left) return 'office';
  return index < left ? index : 'toggle';
}
