// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 프롬프트·방 과제에 넣는 바깥·에이전트 글(결정 0035·0038): JSON 문자열로 감싸 글 하나가 한 줄이 되게 한다(줄바꿈·따옴표는 이스케이프돼서
// 꼬리표 줄이나 끝 표식을 새 줄로 만들지 못한다). JSON.stringify 가 그대로 두는 줄 나눔 글자(U+2028·U+2029·U+0085·U+001C~001E)도 이스케이프한다
const BREAKS = /[\u2028\u2029\u0085\u001c-\u001e]/g;
const esc = (s) => s.replace(BREAKS, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
export const quote = (s) => esc(JSON.stringify(String(s ?? '')));
// 값 하나(객체)를 JSON 한 줄로(목표의 바깥 보고처럼 여러 칸을 한 줄에. 결정 0038)
export const jsonLine = (v) => esc(JSON.stringify(v));
// 밖으로 나가는 글(방 과제·방 답)을 글자 수 n 으로 자른다(끝에 …). 잘린 자리에 붙은 토큰 꼴 조각(영숫자와 _-+/=. 이 이어진 것)은 버린다(결정 0038):
// 비밀값·참가 코드가 잘림 경계에 걸리면 그 앞부분이 조각으로 남아 나가지 않게. 조각이 8자 이상이거나, 원래 글이 그 자리에서 같은 꼴 글자로 이어졌으면(값 한가운데서 잘림) 버린다
const TOKEN_TAIL = /[A-Za-z0-9_\-+/=.]+$/;
const TOKEN_CHAR = /^[A-Za-z0-9_\-+/=.]$/;
export function cutSafe(s, n) {
  const a = [...String(s ?? '')];
  if (a.length <= n) return a.join('');
  let head = a.slice(0, Math.max(0, n - 1)).join('');
  const m = head.match(TOKEN_TAIL);
  if (m && (m[0].length >= 8 || TOKEN_CHAR.test(a[n - 1] || ''))) head = head.slice(0, head.length - m[0].length);
  return `${head}…`;
}
// 저장할 때 이미 글자 수로 잘린 칸(결정 0038: 카드 글·끝 요약·검수 근거 등). 저장 한도(storedMax)까지 찬 칸은 잘린 것으로 보고 끝에 붙은 토큰 꼴 조각을 버린다.
// 잘린 자리 뒤 글자를 이제는 모르니 조각 길이와 상관없이 버린다(그 칸의 마지막 낱말이 빠질 수 있다). 버렸으면 끝에 …
export function dropCutTail(s, storedMax) {
  const a = [...String(s ?? '')];
  const x = a.join('');
  if (!(storedMax > 0) || a.length < storedMax) return x;
  const m = x.match(TOKEN_TAIL);
  return m ? `${x.slice(0, x.length - m[0].length)}…` : x;
}
