// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 보이지 않는 글자 드러내기(결정 0038): 바깥 에이전트의 보고를 모델 프롬프트와 화면에 넣기 전에 쓴다(서버와 화면이 같은 함수).
// 폭 없는 글자(U+200B~200D·U+2060~2064·U+FEFF·U+180E), 양방향 제어(U+200E·200F·U+061C·U+202A~202E·U+2066~2069), 태그 문자(U+E0000~E007F),
// 소프트 하이픈(U+00AD)을 ⟨U+XXXX⟩ 로 바꾼다. 사람이 못 보는 글자로 숨긴 말이 그대로 모델에게 가거나 화면에서 안 보이는 일이 없게.
// 이모지를 잇는 글자(U+200D)도 드러내서 그런 이모지는 나뉘어 보인다. → { text, n(바꾼 글자 수) }
const HIDDEN = /[­؜᠎​-‏‪-‮⁠-⁤⁦-⁩﻿\u{e0000}-\u{e007f}]/gu;
export function showHidden(s) {
  let n = 0;
  const text = String(s ?? '').replace(HIDDEN, (c) => { n++; return `⟨U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`; });
  return { text, n };
}
