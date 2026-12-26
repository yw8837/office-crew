// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 역할 틀(결정 0043): 역할마다 기본 권한·붙는 스킬·웹 검색·목표 모드에서 맡는 일 카드 종류·짧은 설명을 한 표에 둔다.
// 화면(에이전트 편집의 틀 채우기·"틀 적용", 계획 카드의 배정 경고)과 서버(새 에이전트의 조사 기본값, 조사 차례 웹 검색, 라우팅의 역할 종류)가 같은 모듈을 쓴다.
// DOM 이 없고, 글은 번역 함수(t: 화면, tr: 서버)를 받아서 만든다(키는 같은 사전 public/js/i18n)

// 역할 이름 → 역할 종류(라우팅·스킬 추천·목표 모드의 담당 고르기가 쓰는 넓은 판정. server/routing.js 와 화면의 skillpick.js 가 이 함수를 다시 내보낸다)
export function roleKind(role = '') {
  const r = String(role).toLowerCase();
  if (/조사|검색|리서치|research|search|调研|调查|検索|調査|リサーチ/.test(r)) return 'research';
  if (/정리|요약|organize|summar|整理|总结|要約/.test(r)) return 'organize';
  if (/검수|리뷰|테스트|검토|검증|감수|점검|review|test|qa|verif|audit|审查|审核|测试|验证|校对|審査|レビュー|テスト|検証|校正/.test(r)) return 'review';
  if (/빌드|구현|개발|코딩|build|implement|code|dev|构建|开发|実装|開発|ビルド/.test(r)) return 'build';
  if (/분석|계획|기획|설계|analy|plan|design|分析|计划|設計|計画|企画|企划|策划|规划/.test(r)) return 'analysis';
  if (/글|작성|번역|write|writ|translat|写作|翻译|執筆|翻訳/.test(r)) return 'writing';
  return 'general';
}

// 역할 종류마다 대신 맡을 수 있는 AI 계열(앞에서부터. server/routing.js 의 후보 순서와 같다)
export const ROLE_AIS = Object.freeze({
  research: ['claude', 'codex', 'gemini', 'openai', 'local'], organize: ['codex', 'claude', 'openai', 'local'], analysis: ['claude', 'codex', 'openai', 'local'],
  build: ['claude', 'codex', 'local'], review: ['codex', 'claude', 'local'], writing: ['claude', 'codex', 'openai', 'local'], general: ['claude', 'codex', 'openai', 'local'],
});
// 자기 AI 가 연결돼 있지 않은 에이전트를 둘로 가른다: covered(다른 AI 가 대신 맡는다) · stuck(그대로면 멈출 수 있다). 실행 때의 규칙(server/orchestrator.js 의 #route)과 같은 후보로 본다.
// providers: 화면이 받은 AI 목록(out: 못 쓴다고 확인됨, keyless: 로그인 없이도 돈다). 아직 확인 중인 AI 가 있으면 모른다고 보고 넣지 않는다. failover: 이어받기 설정(끄면 대신 맡지 않는다)
// more(agent): 층 표에 적혀 있어서 더 맡을 수 있는 AI 이름들
export function aiGap(agents, providers, failover = true, more = () => []) {
  const out = { covered: [], stuck: [] };
  const on = new Set(providers.filter((p) => p.loggedIn).flatMap((p) => [p.id, p.base || p.id]));
  const checking = providers.some((p) => p.checking);
  for (const a of agents) {
    const can = [...(ROLE_AIS[roleKind(a.role)] || ROLE_AIS.general), ...more(a)].some((id) => on.has(id));
    if (a.routing === 'auto') { if (!can && !checking) out.stuck.push(a); continue; }
    const p = providers.find((x) => x.id === a.provider);
    if (!p || p.checking || p.loggedIn || p.keyless || (checking && !can)) continue;
    (failover && can && p.out && !p.caps?.direct ? out.covered : out.stuck).push(a); // 폰 비서(결정 0059)의 일은 다른 AI 가 대신하지 않는다
  }
  return out;
}

// 새 에이전트의 권한 기본값("자동 판단")을 정하는 좁은 판정: 조사·리서치 낱말만 본다(검색·search 등은 빼고). 위 roleKind 의 넓은 판정은 라우팅·스킬 기본값·웹 검색용으로 그대로 쓴다
export const isResearchRole = (role = '') => /조사|리서치|research|调研|调查|調査|リサーチ/i.test(String(role));

// 에이전트 편집 화면의 역할 목록(datalist). 화면은 이 낱말을 화면 언어로 바꿔 보이고, 시험은 네 언어 모두 같은 틀이 나오는지 본다
export const ROLE_LIST = Object.freeze(['조사', '정리', '분석', '빌드', '검수', '기획', '디자인', '글쓰기', '마케팅', '개발']);

// 마케팅 낱말: roleKind 에 종류가 없어서(라우팅은 general 그대로) 틀을 고를 때만 본다
const MARKETING = /마케팅|마케터|홍보|광고|marketing|marketer|promot|advertis|营销|推广|广告|マーケ|広報|宣伝/i;

// 권한 단계(낮은 것부터). 틀 적용이 권한을 "올리는지" 이 순서로 본다
export const PERM_ORDER = ['plan', 'default', 'edit', 'auto', 'full'];
export const permRank = (p) => PERM_ORDER.indexOf(p);
// 파일을 고칠 수 있는 권한(결정 0029 의 브라우저 판정과 같은 묶음)과 파일을 고치는 일 카드 종류(server/mission.js 의 soloCard 와 같은 묶음)
export const EDIT_PERMS = ['edit', 'auto', 'full'];
export const FILE_CARDS = ['write', 'build'];

// 역할 틀 표. permission: 새 에이전트에 채우는 권한, skills: 'research' 면 이 PC 에 깔린 조사 스킬(server/catalog.js 의 researchSkills), web: 조사 차례 웹 검색을 받는 역할,
// cards: 목표 모드에서 맡는 일 카드 종류(research 조사·write 글·build 만들기·check 확인). 벗어난 배정은 계획 카드가 경고만 한다(막지 않음)
export const ROLE_PRESETS = Object.freeze({
  research: Object.freeze({ permission: 'auto', skills: 'research', web: true, cards: Object.freeze(['research', 'check']) }),
  analysis: Object.freeze({ permission: 'plan', skills: null, web: false, cards: Object.freeze(['research', 'check']) }),
  marketing: Object.freeze({ permission: 'edit', skills: null, web: false, cards: Object.freeze(['research', 'write']) }),
  writing: Object.freeze({ permission: 'edit', skills: null, web: false, cards: Object.freeze(['write', 'research']) }),
  organize: Object.freeze({ permission: 'edit', skills: null, web: false, cards: Object.freeze(['write', 'check']) }),
  build: Object.freeze({ permission: 'edit', skills: null, web: false, cards: Object.freeze(['build', 'write', 'check']) }),
  review: Object.freeze({ permission: 'default', skills: null, web: false, cards: Object.freeze(['check', 'research']) }),
});

// 틀을 고를 때만 쓰는 좁은 판정: roleKind 와 같은 순서·같은 한중일 낱말이지만, 영어 낱말은 낱말 머리에서만(devil·DevRel·Decoder 를 개발로 잡지 않게),
// 개발의 dev·code 는 낱말 전체(dev·developer·development·code·coder·coding)만, 영어 design 은 빼고(디자인 틀은 아직 없다. 기획 틀(읽기 전용)로 떨어지지 않게)
const PRESET_WORDS = [
  ['research', /조사|검색|리서치|调研|调查|検索|調査|リサーチ|\b(?:research|search)/i],
  ['organize', /정리|요약|整理|总结|要約|\b(?:organi[sz]|summar)/i],
  ['review', /검수|리뷰|테스트|검토|검증|감수|점검|审查|审核|测试|验证|校对|審査|レビュー|テスト|検証|校正|\b(?:review|test|qa\b|verif|audit)/i],
  ['build', /빌드|구현|개발|코딩|构建|开发|実装|開発|ビルド|\b(?:build|implement|cod(?:e|er|ers|ing)\b|dev(?:s|eloper|elopers|elopment|elop|elops)?\b)/i],
  ['analysis', /분석|계획|기획|설계|分析|计划|設計|計画|企画|企划|策划|规划|\b(?:analy|plan)/i],
  ['writing', /글|작성|번역|写作|翻译|執筆|翻訳|\b(?:writ|translat)/i],
];
const presetRoleKind = (role) => PRESET_WORDS.find(([, re]) => re.test(String(role)))?.[0] || 'general';

// 역할 이름 → 틀 종류(없으면 null: 아무 틀에도 안 맞는 역할). 마케팅 낱말은 조사·검수·개발 낱말이 없을 때만 마케팅
export function presetKind(role = '') {
  const k = presetRoleKind(role);
  if (['general', 'writing', 'organize', 'analysis'].includes(k) && MARKETING.test(String(role))) return 'marketing';
  return ROLE_PRESETS[k] ? k : null;
}

// 역할 이름 → 틀 { kind, permission, skills, web, cards } 또는 null.
// 조사 틀의 "자동 판단"은 좁은 판정(조사·리서치 낱말)일 때만: 검색 같은 넓은 낱말만 있으면 기본(지금까지의 새 에이전트 기본값과 같다)
export function rolePreset(role = '') {
  const kind = presetKind(role);
  if (!kind) return null;
  const p = ROLE_PRESETS[kind];
  return { kind, permission: kind === 'research' && !isResearchRole(role) ? 'default' : p.permission, skills: p.skills, web: p.web, cards: [...p.cards] };
}

// 조사 차례 웹 검색을 받는 역할인가(server/orchestrator.js 의 보통 실행 판정). 라우팅과 같은 넓은 판정(roleKind)으로 본다: 지금까지 웹 검색을 받던 역할이 그대로 받게
export const roleWeb = (role = '') => !!ROLE_PRESETS[roleKind(role)]?.web;
// 이 역할·권한의 웹 검색 범위(화면 표시용, server/orchestrator.js 의 webRun 과 같은 조건): 'setting' 설정에서 꺼짐 · 'off' 따로 켜지 않음 ·
// 'all' 보통 실행과 목표의 조사 차례(권한이 읽기 전용·기본) · 'goal' 목표의 조사 차례만(파일을 고칠 수 있는 권한의 보통 실행에는 켜지 않는다)
export function webScope(role, permission, settingOn = true) {
  if (settingOn === false) return 'setting';
  if (!roleWeb(role)) return 'off';
  return EDIT_PERMS.includes(permission) ? 'goal' : 'all';
}

// 일 카드 배정이 틀과 맞는가: '' 맞음 · 'role' 틀이 그 카드 종류를 맡지 않음 · 'perm' 파일을 고치는 카드인데 저장된 권한이 파일을 못 고침. 에이전트가 없으면 ''
export function cardFit(agent, kind) {
  if (!agent || !kind) return '';
  const p = rolePreset(agent.role);
  if (p && !p.cards.includes(kind)) return 'role';
  if (FILE_CARDS.includes(kind) && !EDIT_PERMS.includes(agent.permission)) return 'perm';
  return '';
}

// 계획 카드 한 장의 배정 경고(화면 views/mission.js): 지금 목표의 카드(now)만, 기다림·도는 중·막힘일 때만, 지금 담당(윗등급에게 넘겼으면 넘겨받은 사람)으로.
// 바깥 참가자가 맡은 카드·지난 목표의 카드·끝난 카드는 null. agentOf: id → 에이전트. → null | { why: 'role'|'perm', agent }
export function cardWarn(card, now, agentOf) {
  if (!now || now.outside || !['waiting', 'running', 'blocked'].includes(now.status)) return null;
  const agent = agentOf(now.ownerId ?? card?.ownerId);
  const why = cardFit(agent, now.kind || card?.kind);
  return why ? { why, agent } : null;
}

// 지금 에이전트에 틀을 적용하면 바뀌는 것. skillIds: 틀이 붙이는 스킬 id(조사 틀이면 서버가 준 목록).
// → { permission: null | { from, to, up(권한이 올라감) }, skills: [더할 id] }. 이미 켠 스킬은 그대로 두고 빼지 않는다
export function presetChanges(agent, preset, skillIds = []) {
  const have = new Set(agent?.skills || []);
  const skills = [...new Set((skillIds || []).map(String))].filter((id) => !have.has(id));
  const from = agent?.permission || 'default';
  const permission = preset && preset.permission !== from ? { from, to: preset.permission, up: permRank(preset.permission) > permRank(from) } : null;
  return { permission, skills };
}

// 틀 이름과 짧은 설명(화면과 서버가 같은 말)
export const presetName = (t, kind) => ({ research: t('조사'), analysis: t('기획'), marketing: t('마케팅'), writing: t('글쓰기'), organize: t('정리'), build: t('개발'), review: t('검수') }[kind] || '');
export const presetDesc = (t, kind) => ({
  research: t('웹·문서에서 출처 있는 사실을 모아. 조사 스킬(이 PC 에 있을 때)을 쓰고 파일을 고치는 카드는 맡지 않아. 웹 검색은 목표의 조사 차례에 켜지고, 보통 실행에는 권한이 읽기 전용·기본일 때만 켜져.'),
  analysis: t('계획·설계를 세우고 일을 나눠. 읽기 전용이라 파일을 고치지 않아.'),
  marketing: t('대상·메시지·홍보 글을 만들어. 글 파일을 쓰게 작업 폴더 안 편집을 허용해.'),
  writing: t('문서·글을 쓰고 다듬어. 작업 폴더 안 편집을 허용해.'),
  organize: t('결과를 모아 요약·정리 문서를 써. 작업 폴더 안 편집을 허용해.'),
  build: t('코드를 만들고 고쳐. 작업 폴더 안 편집을 허용해.'),
  review: t('결과를 확인하고 근거를 붙여 판정해. 파일을 고치지 않고 위험한 작업은 자동 거부해.'),
}[kind] || '');
// 일 카드 종류 이름(계획 카드의 종류 이름과 같은 말)
export const webScopeName = (t, k) => ({ setting: t('설정에서 꺼짐'), off: t('따로 켜지 않음'), all: t('보통 실행과 목표의 조사 차례에 켬'), goal: t('목표의 조사 차례에만 켬(이 권한은 파일을 고칠 수 있어서 보통 실행에는 켜지 않아)') }[k] || '');
export const cardKindName = (t, k) => ({ research: t('조사'), write: t('글'), build: t('만들기'), check: t('확인') }[k] || k);
