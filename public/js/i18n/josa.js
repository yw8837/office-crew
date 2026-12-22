// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 한국어 괄호 조사 고르기: '{name}이(가)'처럼 자리 뒤에 붙은 괄호 조사를, 그 자리에 실제로 들어갈 말의 끝소리로 골라 준다.
// 화면(t)과 서버(tr)가 같이 쓴다. 다른 언어 사전 문장에는 이런 꼴이 없어서 영향이 없다.
// 끝소리를 모르는 말(기호로 끝남, 빈 값)이면 원래 괄호 꼴을 그대로 둔다
const FORMS = {
  '이(가)': ['이', '가'],
  '을(를)': ['을', '를'],
  '은(는)': ['은', '는'],
  '과(와)': ['과', '와'],
  '와(과)': ['과', '와'],
  '(으)로': ['으로', '로'],
};
// 자리 뒤에 따옴표가 끼어 있어도 된다('"{name}"을(를)'). 자리와 조사 사이 빈칸 하나는 빼고 붙여 쓴다(조사는 띄어 쓰지 않는다)
const PAT = /\{(\w+)\}([)"'」』\]’”]*)( ?)(이\(가\)|을\(를\)|은\(는\)|과\(와\)|와\(과\)|\(으\)로)/g;
// 숫자를 한국어로 읽었을 때 끝소리: 받침 있음, ㄹ 받침
const DIGIT = { 0: [1, 0], 1: [1, 1], 2: [0, 0], 3: [1, 0], 4: [0, 0], 5: [0, 0], 6: [1, 0], 7: [1, 1], 8: [1, 1], 9: [0, 0] };
const TRAIL = /[\s)"'」』\]’”.…,!?:;]+$/u;
// 대문자 약어는 알파벳 이름으로 읽는다(엘·엠·엔·알만 받침): 'PR'→알, 'LLM'→엠, 'GPT'→티
const LETTER = { L: [1, 1], M: [1, 0], N: [1, 0], R: [1, 1] };
// 영어 소문자 끝: 확실한 것만 고른다. 모르는 끝(k·t·p 처럼 말마다 받침이 갈리는 것)은 null 이라 괄호 꼴이 남는다
const LATIN_NONE = 'aiouyszxrdh'; // 코덱스·제미나이·도커·안드로이드·배시처럼 받침 없이 읽히는 끝
const KNOWN = { claude: [0, 0], sonnet: [1, 0], copilot: [1, 0], grok: [1, 0] }; // 앱에 나오는 이름 가운데 위 규칙으로 못 고르는 것

// 말의 끝소리 → { has: 받침 있음, rieul: ㄹ 받침 } 또는 null(모름)
export function finalSound(word) {
  const raw = String(word ?? '');
  // 끝에 붙은 괄호 덧말은 빼고 앞말로 읽는다('개발팀(Codex)' → 개발팀). 덧말만 있으면 그대로 둔다
  const w = (raw.replace(/\s*\([^()]*\)[\s.…,!?:;]*$/u, '') || raw).replace(TRAIL, '');
  if (!w) return null;
  const ch = w[w.length - 1];
  const c = ch.charCodeAt(0);
  const out = (h, r) => ({ has: !!h, rieul: !!r });
  if (c >= 0xac00 && c <= 0xd7a3) { const j = (c - 0xac00) % 28; return out(j > 0, j === 8); }
  if (ch >= '0' && ch <= '9') return out(...DIGIT[ch]);
  if (ch >= 'A' && ch <= 'Z') return out(...(LETTER[ch] || [0, 0]));
  if (ch >= 'a' && ch <= 'z') {
    const last = (w.match(/[A-Za-z]+$/) || [''])[0].toLowerCase();
    if (KNOWN[last]) return out(...KNOWN[last]);
    if (last.endsWith('ng')) return out(1, 0);
    if (ch === 'l') return out(1, 1);
    if (ch === 'm' || ch === 'n') return out(1, 0);
    if (last.endsWith('le')) return out(1, 1); // 테이블·애플·구글
    if (LATIN_NONE.includes(ch)) return out(0, 0);
  }
  return null;
}

function pick(form, word) {
  const f = finalSound(word);
  if (!f) return null;
  const [withB, without] = FORMS[form];
  if (form === '(으)로') return f.has && !f.rieul ? withB : without;
  return f.has ? withB : without;
}

// 문장 틀의 괄호 조사를 vars 값으로 고른다(자리 채우기 전에 부른다)
export function fixJosa(s, vars) {
  if (!vars || !s.includes('(')) return s;
  return s.replace(PAT, (all, k, close, sp, form) => {
    // '{id}({name})이(가)' 처럼 자리가 괄호 안에 있으면 조사는 괄호 앞말을 따라야 해서 고르지 않는다
    if (!(k in vars) || close.includes(')')) return all;
    const j = pick(form, vars[k]);
    return j ? `{${k}}${close}${j}` : all; // 모르면 빈칸까지 그대로 둔다
  });
}

// 말 하나에 괄호 조사를 붙여 돌려준다(시험이 기대 문장을 만들 때): josaOf('빌더', '이(가)') → '빌더가'
export const josaOf = (word, form) => `${word}${pick(form, word) ?? form}`;
