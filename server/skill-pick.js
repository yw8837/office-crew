// 붙은 스킬이 많을 때 "이번 일에 맞을 듯한 스킬"만 앞머리에(결정 0054). 의존성 없는 낱말 겹침 점수(BM25).
// 문서 = 스킬 이름 + 설명 + 한글 설명(descKo), 질의 = 사용자 요청 + 목표 한 줄 + 이번 카드 제목·끝 기준.
// 낱말 나누기: 라틴 글자·숫자는 소문자 낱말(흔한 영어 낱말은 뺀다), 한·중·일 글자는 2글자 묶음(띄어쓰기 없는 합성어와 조사 붙은 낱말을 잇는다)
export const SKILL_TOP = 6; // 붙은 스킬이 이 수 이하면 지금처럼 전부 싣는다(바꿈 없음)
export const SKILL_PICK = 4; // 넘을 때 앞머리에 싣는 점수 상위 수(핀은 따로 늘 싣는다)
// 조사 역할 에이전트에 기본으로 켜는 스킬 이름(이 PC에 설치돼 있을 때만 적용, catalog.js). 조사 역할이면 이 스킬은 늘 후보
export const RESEARCH_SKILLS = ['agent-reach', 'insane-search'];
export const isResearchSkill = (id) => RESEARCH_SKILLS.some((n) => String(id).endsWith(`:${n}`));

const STOP = new Set(['a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'if', 'in', 'into', 'is', 'it', 'its', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'use', 'used', 'uses', 'using', 'when', 'with', 'you', 'your']);
const CJK = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

export function tokens(text) {
  const out = [];
  for (const run of String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) {
    // 한 덩어리 안에서 한·중·일 글자 줄과 그 밖 글자 줄을 나눈다(예: "pdf로" → "pdf" + "로")
    for (const part of run.match(/[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|[^\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu) || []) {
      if (CJK.test(part)) {
        const g = [...part];
        if (g.length === 1) out.push(part);
        for (let i = 0; i + 1 < g.length; i++) out.push(g[i] + g[i + 1]);
      } else if (part.length > 1 && !STOP.has(part)) out.push(part);
    }
  }
  return out;
}

// docs: [{ id, text }] → 같은 순서의 점수(질의 낱말이 하나도 안 겹치면 0)
export function bm25(query, docs, { k1 = 1.2, b = 0.75 } = {}) {
  const q = [...new Set(tokens(query))];
  const ds = docs.map((d) => tokens(d.text));
  const n = ds.length;
  const avg = ds.reduce((a, d) => a + d.length, 0) / (n || 1) || 1;
  const df = new Map();
  for (const d of ds) for (const w of new Set(d)) df.set(w, (df.get(w) || 0) + 1);
  return ds.map((d) => {
    const tf = new Map();
    for (const w of d) tf.set(w, (tf.get(w) || 0) + 1);
    let s = 0;
    for (const w of q) {
      const f = tf.get(w);
      if (!f) continue;
      const idf = Math.log(1 + (n - df.get(w) + 0.5) / (df.get(w) + 0.5));
      s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.length / avg));
    }
    return s;
  });
}

// skills: [{ id, name, description, descKo }] (붙은 순서), pins: 늘 싣는 id → { ids: 앞머리에 실을 id(붙은 순서), all: 전부 싣는가 }.
// SKILL_TOP 이하면 null(지금처럼 시스템 지시에 전부). 넘으면 핀 + 점수 상위 SKILL_PICK 개(0점은 빼고). 핀 밖 최고 점수가 0 이면 전부(놓치지 않게)
export function pickSkills(skills, query, pins = []) {
  if (skills.length <= SKILL_TOP) return null;
  const pinned = new Set(pins.filter((id) => skills.some((s) => s.id === id)));
  const rest = skills.filter((s) => !pinned.has(s.id));
  const scores = bm25(query, rest.map((s) => ({ id: s.id, text: [s.name, s.description, s.descKo].filter(Boolean).join(' ') })));
  if (!rest.length || Math.max(...scores) <= 0) return { ids: skills.map((s) => s.id), all: true };
  const top = new Set(rest.map((s, i) => ({ id: s.id, sc: scores[i], i })).filter((x) => x.sc > 0).sort((x, y) => y.sc - x.sc || x.i - y.i).slice(0, SKILL_PICK).map((x) => x.id));
  return { ids: skills.filter((s) => pinned.has(s.id) || top.has(s.id)).map((s) => s.id), all: false };
}
