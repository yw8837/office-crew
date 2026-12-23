// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 전문가 고르기(결정 0057): 요청 하나를 가장 알맞은 에이전트 한 명에게만 보낸다. AI 를 부르지 않고 코드가 고른다(토큰 0, 1밀리초 안팎).
// 점수 = 요청에서 읽은 일의 종류가 그 에이전트의 역할 종류와 맞는지 + 요청 낱말이 에이전트 이름·역할·지침·스킬과 겹치는 정도(BM25).
// 일의 종류는 낱말 규칙으로 읽고, 한국어·일본어는 마지막 마디(…해서 "정리해 줘")를 더 무겁게 본다. 새 일로 보이지 않으면(짧은 대꾸 등) 앞에서 답한 에이전트가 이어서 맡는다
import { roleKind, presetKind } from '../public/js/role-presets.js';
import { bm25 } from './skill-pick.js';

// [종류, 무게, 낱말]. 무게 3: 그 일을 시키는 말, 2: 그 일의 결과물·대상, 1: 약한 낌새
const WORDS = [
  ['build', 3, /고쳐|고치|수정해|버그|에러|오류(?!가 있는지|는 없)|구현|개발해|코딩|리팩터|빌드|추가해 ?줘|잡아 ?줘|배포해 ?줘|빠르게 바꿔|돌아가게|되게 (?:해|만)|자동으로 .*(?:하게|되게|오는|보내)|\b(?:fix|implement|refactor|debug|code up|add (?:a|an|support|the))\b|直して|実装|修正して|バグ|修复|实现|报错|开发/i],
  ['build', 3, /(?:앱|웹|봇|게임|프로그램|스크립트|쿼리|사이트|홈페이지|페이지|매크로|플러그인|함수|크롤러|계산기|타이머|도구|툴)\S* ?(?:\S+ ){0,3}(?:만들|짜 ?줘|짜줘|필요|하나)|\b(?:write|make|build|create|need)\b[^.]{0,40}\b(?:script|function|app|bot|game|program|page|website|tool|query|macro|extension|cli)\b|(?:プログラム|スクリプト|アプリ|ツール|ボット|サイト|ゲーム)[^。]{0,8}(?:作|書)|(?:写|做|开发)(?:一个|个)?[^。]{0,12}(?:程序|脚本|网页|小程序|工具|机器人|游戏)/i],
  ['build', 2, /api|sql|스크립트|함수|코드|컴포넌트|버튼|쿼리|엑셀 수식|\b(?:script|function|component|crash|endpoint|pagination|bug|regex)\b|コード|代码|脚本/i],
  ['review', 3, /검토|검수|리뷰|점검|검산|검증|대조|짚어|살펴봐|봐 ?(?:줘|주세요|줄래)$|(?:는지|한지|은지|을지|없나|있나|있는 ?거|있는 ?데|데 있는지) ?(?:좀 |한번 |다시 )?(?:봐|확인|체크|비평|골라|찾아)|확인해 ?줘|괜찮은지|해도 되는지|비평|오역|오탈자|\b(?:review|audit|verify|proofread|double-check|critique|spot (?:any|the)|check (?:whether|if|that|this|the|my|for)|anything (?:wrong|missing)|look over)\b|レビュー|チェックして|確認して|検証|审查|检查|核对|看看有没有/i],
  ['review', 1, /구멍|허점|빠진|취약|제출 전|내기 전|안 맞는|걸리는/],
  ['research', 3, /조사해|찾아 ?줘|찾아봐|알아봐|검색|알려 ?(?:줘|주세요)|뭐가 있(?:어|나|는지)|얼마(?:야|인지|예요|임|나)|언제(?:야|부터|까지)|\b(?:find|look up|search|research|what(?:'s| is) the|how much|which .* are there)\b|調べて|検索|教えて|查一下|查查|搜索|调研|查找/i],
  ['research', 2, /경쟁사|논문|최신|요즘|출처|시세|환율|공시|통계|이미 있는지|자료로|\b(?:alternatives|latest|current|statistics)\b|競合|最新/i],
  ['organize', 3, /요약|정리(?!왕)|정돈|추려|묶(?:어|고)|합쳐|간추|목록으로|표로|줄여 ?(?:줘|주세요)|핵심만|줄로 |끼리|나눠 ?줘|분류|뽑아 ?(?:줘|서)|\b(?:summari[sz]e|organi[sz]e|merge|condense|tidy|bullets?|sort|group|dedupe|duplicates|categori[sz]e|tl;?dr)\b|要約|まとめて|整理|分類|总结|归纳|分类/i],
  ['analysis', 3, /분석|설계|판단|평가해|우선순위|장단점|일정을 짜|계획|따져|왜 |원인|고민|할지|갈지|들지|살지|어떻게 해야|뭐부터|뭘 먼저|순서|어디가 낫|뭐가 낫|나을까|나을지|괜찮을까|맞을까|정해 ?줘|\b(?:analy[sz]e|plan|design|estimate|prioriti[sz]e|evaluate|why|decide|should (?:i|we)|causes?|trade-?offs?|what order|pros and cons)\b|分析|設計|計画|優先順位|考えて|べきか|规划|计划|该不该|应该|哪个(?:更|比较)/i],
  ['writing', 3, /번역|옮겨|써 ?(?:줘|주세요|줄래)|작성|다듬|초안|문안|윤문|축사|건배사|(?:문장|말투|글)\S* .*(?:바꿔|고쳐|부드럽|자연스럽)|뭐라고 (?:하지|할까|쓰지|보내)|부드럽게|\b(?:translate|rewrite|write|draft|word this|phrase|polish|tone)\b|翻訳|書いて|言い回し|翻译|撰写|写一|润色|改写/i],
  ['writing', 2, /메일|편지|문자|블로그|자기소개서|자소서|이력서|보도자료|축하|위로|인사말|\b(?:email|letter|essay|speech|toast|caption|cover letter)\b|メール|手紙|挨拶|邮件|信件/i],
  ['marketing', 4, /마케팅|광고|홍보|카피|캠페인|썸네일|구독|알릴 |상세 ?페이지|타깃|타겟|인플루언서|협찬|이벤트|프로모션|사람 모으|손님|오게 하|먹힐|팔 때|팔리게|바이럴|팔로워|\b(?:ad copy|ads?|marketing|campaign|promot\w*|slogan|tagline|influencers?|audience|followers|sign-?ups for|launch (?:post|campaign))\b|広告|宣伝|集客|キャンペーン|フォロワー|营销|推广|广告|吸引|宣传|引流/i],
];
// 새 일이 아니라 하던 일에 대한 대꾸로 볼 짧은 말
const FOLLOW = /^(?:응|어|네|예|아니|그래|좋아|고마워|계속|다시|ok|okay|yes|no|thanks|go ahead|continue|はい|いいえ|继续|好的)(?=$|[\s,.!~]|해)/i;

// 요청 글 → { 종류: 점수 }
export function taskKinds(text) {
  const all = String(text || '').trim();
  const parts = all.split(/(?<=[가-힣](?:서|고|며|면서|다음|뒤에))\s+|[,，、。;；\n]+|\s+(?:and|then)\s+/i).filter(Boolean);
  const last = parts.at(-1) || '';
  const out = {};
  for (const [kind, w, re] of WORDS) {
    if (re.test(last)) out[kind] = (out[kind] || 0) + w;
    else if (re.test(all)) out[kind] = (out[kind] || 0) + w * 0.4;
  }
  return out;
}

const kindOf = (a) => presetKind(a.role) || roleKind(a.role);
// 같은 종류의 에이전트가 없을 때 그 일을 할 만한 가까운 종류
const NEAR = { marketing: ['writing', 'analysis'], writing: ['organize', 'marketing'], organize: ['writing', 'analysis'], analysis: ['research', 'review'], review: ['analysis', 'build'], research: ['analysis', 'organize'], build: [] };

/**
 * @param text 요청
 * @param agents 후보 [{ id, name, role, systemPrompt, skillText }] (쓸 수 있는 에이전트만, 앞에 있는 것이 먼저)
 * @param ctx { last: 앞에서 답한 에이전트 id, home: 이 세션을 맡은 에이전트 id }
 * @returns { id, kind, score, follow } | null(후보 없음)
 */
export function pickExpert(text, agents, { last = null, home = null } = {}) {
  if (!agents?.length) return null;
  const has = (id) => agents.find((a) => String(a.id) === String(id));
  const stay = has(last) || has(home) || null;
  const kinds = taskKinds(text);
  const top = Object.entries(kinds).sort((a, b) => b[1] - a[1])[0];
  const strong = top && top[1] >= 2;
  if (stay && (!strong || (FOLLOW.test(String(text).trim()) && [...String(text).trim()].length <= 20))) return { id: stay.id, kind: null, score: 0, follow: true };
  const lex = bm25(text, agents.map((a) => ({ id: a.id, text: [a.name, a.role, a.systemPrompt, a.skillText].filter(Boolean).join(' ') })));
  const max = Math.max(...lex, 1e-9);
  let best = null;
  agents.forEach((a, i) => {
    const k = kindOf(a);
    let score = (kinds[k] || 0) + (lex[i] / max) * 1.5; // 낱말 겹침은 종류가 비슷할 때 가른다
    for (const [want, w] of Object.entries(kinds)) if ((NEAR[want] || []).includes(k)) score = Math.max(score, w * 0.5 + (lex[i] / max) * 1.5);
    if (!best || score > best.score + 1e-9) best = { id: a.id, kind: top ? top[0] : null, score, follow: false };
  });
  return best;
}
