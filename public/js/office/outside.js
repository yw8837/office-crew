// 마을 밖에 둔 주민(결정 0048)의 갈 곳 판단. DOM 없음(시험: test/village-out.test.js)
// 밖에 둔 주민은 쉬는 동안(쉼·꺼짐·일 끝나고 쉬러 감) 마을에 없고, 일을 시작하거나 확인을 기다리거나 오류면 문으로 들어온다.

/** 쉬다가 나가기까지 기다리는 시간(상태가 짧게 깜빡일 때 들락날락하지 않게) */
export const OUT_DELAY_MS = 3000;

/** 마을 밖에 있어야 하는가: { out, state, relax, meeting, errand } → 'out' | 'in' */
export function villagePlace({ out, state, relax, meeting, errand } = {}) {
  if (!out || meeting || errand) return 'in'; // 회의에 불리거나 회의 중 조사를 맡으면 들어온다
  if (state === 'idle' || state === 'offline' || (state === 'done' && relax)) return 'out';
  return 'in';
}

/** 집 주인: 마을 안 주민에게만 차례로 집 번호를 준다. [{ out }] → [집 번호 | -1] */
export function houseIndexes(list) {
  let n = 0;
  return (Array.isArray(list) ? list : []).map((a) => (a && a.out ? -1 : n++));
}
