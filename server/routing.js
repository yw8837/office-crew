// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 자동 라우팅: 역할 + 프로필(경제·균형·최고)에 맞춰, 지금 쓸 수 있는 AI 중에서 모델·노력을 고른다
// 모델 등급(tier): fast(빠르고 저렴) · balanced(일반) · top(최상) · local(내 PC)

export const PROFILES = ['economy', 'balanced', 'best'];
export const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
// 일 카드 난이도 맞춤(결정 0052): off(끔) · shadow(기록만, 기본) · on(켬)
export const LEVEL_MODES = ['off', 'shadow', 'on'];

// 난이도 사다리(결정 0052): 프로필 P 의 앞뒤 한 칸(P-1, P, P+1 중 PROFILES 에 있는 것만. 없는 칸은 만들지 않는다).
// 시작: easy → P-1(없으면 P), normal → P, hard → P 에 노력 한 칸 위(effortUp 1). 판정 뒤 올리기(lift) n 번이면 시작 칸에서 n 칸 위
// (hard 는 첫 번째에 P+1 로 가면서 effortUp 0). P+1(사다리 끝)보다 위로는 안 가고, 끝이면 top. → { profile, effortUp, top }
export function levelStep(profile, level, lift = 0) {
  const p = PROFILES.indexOf(PROFILES.includes(profile) ? profile : 'balanced');
  const at = (i) => PROFILES[i];
  const steps = level === 'easy' ? [p - 1, p, p + 1].filter((i) => at(i)).map((i) => ({ profile: at(i), effortUp: 0 }))
    : level === 'hard' ? [{ profile: at(p), effortUp: 1 }, ...(at(p + 1) ? [{ profile: at(p + 1), effortUp: 0 }] : [])]
      : [p, p + 1].filter((i) => at(i)).map((i) => ({ profile: at(i), effortUp: 0 }));
  const k = Math.min(Math.max(0, Math.floor(Number(lift) || 0)), steps.length - 1);
  return { ...steps[k], top: k === steps.length - 1 };
}
// 일 카드가 사다리에서 있는 칸(결정 0052): #levelRoute 가 적은 liftStep(그 칸을 정한 프로필이 지금 담당 프로필과 같을 때만), 아니면 판정 뒤 올린 횟수 lift
export function stepAt(card, profile) {
  const ls = card.liftStep;
  const at = ls && typeof ls === 'object' && ls.profile === profile ? Math.floor(Number(ls.at)) : NaN;
  return Number.isFinite(at) && at >= 0 ? at : Math.max(0, Math.floor(Number(card.lift) || 0));
}

// 노력을 EFFORT_ORDER 에서 n 칸 올리고, 그 모델이 받는 단계(supported) 중 그 이상인 가장 가까운 값(없으면 받는 가장 높은 값).
// 받는 단계 목록이 없거나 지금 노력이 단계 이름이 아니면 그대로(보내지 않는 노력은 보내지 않는다)
export function raiseEffort(effort, supported, n = 1) {
  const i = EFFORT_ORDER.indexOf(effort);
  const known = (supported || []).filter((e) => EFFORT_ORDER.includes(e)).sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b));
  if (i < 0 || !(n > 0) || !known.length) return effort;
  return known.find((e) => EFFORT_ORDER.indexOf(e) >= i + n) || known.at(-1);
}

// 같은 AI 판단 기준: CLI 는 한 회사 AI라 프로바이더가 같으면 같은 AI(모델이 달라도).
// API 키 모델·ACP·로컬은 한 프로바이더에 여러 회사 모델이 섞이니 프로필·에이전트·모델까지 같아야 같은 AI
const MIXED = new Set(['openai', 'acp', 'local']);
// Codex 추가 계정(codex-xxxx)은 같은 Codex(같은 회사 AI)로 본다
export const baseProvider = (id = '') => (/^codex-[a-z0-9]+$/.test(String(id)) ? 'codex' : String(id || ''));
export function aiKey(a = {}) {
  return MIXED.has(a.provider) ? `${a.provider}:${a.apiProfile || ''}:${a.model || ''}` : baseProvider(a.provider);
}

// 역할 이름 → 역할 종류(넓은 판정)와 새 에이전트 권한 기본값의 좁은 판정은 화면과 같이 쓰는 역할 틀 모듈에 있다(결정 0043)
import { tr } from './i18n.js';
import { roleKind, isResearchRole } from '../public/js/role-presets.js';
import { layerFor, layerShift, layerPick, layersOf } from '../public/js/layers.js';
export { roleKind, isResearchRole };

// 역할별 후보: [프로바이더, 등급, 프로필별 노력]. 앞에서부터, 로그인된 것 중 첫 번째를 쓴다. AI 순서는 public/js/role-presets.js 의 ROLE_AIS 와 같다(test/one-ai.test.js 가 본다)
const E = (economy, balanced, best) => ({ economy, balanced, best });
const CANDIDATES = {
  research: [['claude', 'balanced', E('low', 'medium', 'high')], ['codex', 'balanced', E('low', 'medium', 'high')], ['gemini', 'balanced', E('low', 'medium', 'high')], ['openai', 'balanced', E('low', 'medium', 'high')], ['local', 'local', E('low', 'medium', 'high')]],
  organize: [['codex', 'balanced', E('low', 'low', 'medium')], ['claude', 'balanced', E('low', 'low', 'medium')], ['openai', 'balanced', E('low', 'low', 'medium')], ['local', 'local', E('low', 'low', 'medium')]],
  analysis: [['claude', 'top', E('low', 'high', 'xhigh')], ['codex', 'top', E('low', 'high', 'xhigh')], ['openai', 'top', E('low', 'high', 'high')], ['local', 'local', E('low', 'high', 'high')]],
  // 사용자 기준 예시(분석=오푸스 하이, 빌드=오푸스 X하이)에 맞춘 균형값
  build: [['claude', 'top', E('low', 'xhigh', 'max')], ['codex', 'top', E('low', 'xhigh', 'max')], ['local', 'local', E('low', 'medium', 'high')]],
  review: [['codex', 'top', E('low', 'medium', 'high')], ['claude', 'top', E('low', 'medium', 'high')], ['local', 'local', E('low', 'medium', 'high')]],
  writing: [['claude', 'balanced', E('low', 'medium', 'high')], ['codex', 'balanced', E('low', 'medium', 'high')], ['openai', 'balanced', E('low', 'medium', 'high')], ['local', 'local', E('low', 'medium', 'high')]],
  general: [['claude', 'balanced', E('low', 'medium', 'high')], ['codex', 'balanced', E('low', 'medium', 'high')], ['openai', 'balanced', E('low', 'medium', 'high')], ['local', 'local', E('low', 'medium', 'high')]],
};

// 자동 라우팅이 이 역할에 고를 수 있는 AI 계열(앞에서부터). 편집 화면이 "자동 판단이 전부 허용과 같아지는 AI 가 후보에 있는지" 알리는 데 쓴다
export const routeCandidates = (role = '') => [...new Set((CANDIDATES[roleKind(role)] || CANDIDATES.general).map((c) => c[0]))];

// 경제 프로필은 등급을 한 단계 낮추고, 최고 프로필은 한 단계 올린다
function wantedTier(tier, profile) {
  if (tier === 'local') return 'local';
  if (profile === 'economy') return tier === 'top' ? 'balanced' : 'fast';
  if (profile === 'best') return 'top';
  return tier;
}

// 원하는 노력이 모델에서 안 되면 가장 가까운 지원 단계로
export function clampEffort(want, supported) {
  if (!supported?.length) return '';
  if (supported.includes(want)) return want;
  const wi = EFFORT_ORDER.indexOf(want);
  return [...supported].sort((a, b) => Math.abs(EFFORT_ORDER.indexOf(a) - wi) - Math.abs(EFFORT_ORDER.indexOf(b) - wi))[0];
}

// 프로바이더마다 "자기 계열" 모델을 먼저 고른다(여러 회사 모델을 파는 경로에서 그 회사 모델 우선)
const NATIVE = { gemini: /gemini/i, codex: /gpt|codex|\bo\d/i, claude: /./ };
const nativeOf = (id) => NATIVE[baseProvider(id)];

// 모델 목록에서 등급에 맞는 모델 고르기(자기 계열 우선 → 없으면 가까운 등급)
export function pickModel(models, tier, providerId = '') {
  const usable = (models || []).filter((m) => !m.hidden && !m.legacy && !m.older && m.id);
  const order = { fast: ['fast', 'balanced', 'top'], balanced: ['balanced', 'top', 'fast'], top: ['top', 'balanced', 'fast'], local: ['local', 'balanced', 'top', 'fast'] }[tier] || ['balanced'];
  const native = nativeOf(providerId);
  const pools = native ? [usable.filter((m) => native.test(m.id)), usable] : [usable];
  for (const pool of pools) {
    for (const t of order) {
      const m = pool.find((x) => (x.tier || 'balanced') === t);
      if (m) return m;
    }
  }
  return usable[0] || null;
}

// 층 표(결정 0046)로 고르기: 에이전트의 층(저장된 층 → 역할 종류를 맡는 층)을 프로필로 한 층 옮기고, 그 층의 AI 칸 중 로그인됐고 모델이 지금 목록에 있는 첫 칸.
// AI 순서는 역할별 후보 순서 다음에 층에만 있는 AI. allow 가 거짓인 AI 는 건너뛴다(피할 AI 는 부르는 쪽이 따로 한 번 더 본다). 쓸 칸이 없으면 null(부르는 쪽이 지금까지의 추정으로 고른다).
// 목록에 없는 모델 칸은 건너뛴다(오타나 낡은 이름으로 실행이 실패하지 않게. 층 화면은 "목록에 없음"으로 보여 주기만 한다)
function layerRoute(agent, ctx, { profile, kind, ordered, ready, allow }) {
  const layers = layersOf(ctx.layers);
  const base = layers ? layerFor(layers, agent) : null;
  if (!base) return null;
  const layer = layerShift(layers, base, profile);
  const known = ordered.map((c) => c[0]);
  const extra = Object.keys(layer.picks || {}).filter((pid) => !known.includes(pid)).map((pid) => [pid]);
  const seen = new Set();
  for (const [pid, , efforts] of [...ordered, ...extra]) {
    if (seen.has(pid) || !ready.has(pid) || !allow([pid])) continue;
    seen.add(pid);
    const pick = layerPick(layer, pid);
    const m = pick && (ctx.models?.[pid] || []).find((x) => x.id === pick.model && !x.hidden);
    if (!m) continue;
    const prov = (ctx.providers || []).find((p) => p.id === pid);
    const supported = m.efforts?.length ? m.efforts : (prov?.efforts || []);
    // 칸에 노력을 비웠으면 역할 후보의 프로필 노력(층에만 있는 AI 는 medium)
    const want = pick.effort || efforts?.[profile] || 'medium';
    const effort = clampEffort(want, supported); // 그 모델이 받는 세기 목록이 없으면 보내지 않는다('')
    return { provider: pid, model: m.id, modelLabel: m.label || m.id, effort, layer: layer.id, reason: `${kind}·${profile} → ${layer.name} → ${pid}/${m.label || m.id}` };
  }
  return null;
}

/**
 * 자동 라우팅 계산
 * @param agent { role, routingProfile, layer? }
 * @param ctx { providers: [{id, loggedIn, efforts}], models: { [providerId]: [{id,label,tier,efforts,hidden,legacy}] }, avoid?: providerId | providerId[], layers?: 층 표(결정 0046),
 *   effortUp?: 고른 뒤 노력을 몇 칸 올릴지(일 카드 난이도의 어려운 카드, 결정 0052) }
 * @returns { provider, model, modelLabel, effort, reason, layer? } | null
 */
export function resolveRoute(agent, ctx) {
  const r = pickRoute(agent, ctx);
  const up = Number(ctx.effortUp) || 0;
  if (!r || up <= 0) return r;
  const m = (ctx.models?.[r.provider] || []).find((x) => x.id === r.model);
  const prov = (ctx.providers || []).find((p) => p.id === r.provider);
  return { ...r, effort: raiseEffort(r.effort, m?.efforts?.length ? m.efforts : (prov?.efforts || []), up) };
}

function pickRoute(agent, ctx) {
  const profile = PROFILES.includes(agent.routingProfile) ? agent.routingProfile : 'balanced';
  const kind = roleKind(agent.role);
  const ready = new Set((ctx.providers || []).filter((p) => p.loggedIn).map((p) => p.id));
  // Codex 자리 바로 뒤에 추가 계정을 같은 등급·노력으로 끼운다(기본 계정이 쉬면 다음 계정이 맡게)
  const accounts = (ctx.providers || []).map((p) => p.id).filter((id) => baseProvider(id) === 'codex' && id !== 'codex');
  const list = (CANDIDATES[kind] || CANDIDATES.general).flatMap((c) => (c[0] === 'codex' ? [c, ...accounts.map((id) => [id, c[1], c[2]])] : [c]));
  // 검수는 가능하면 빌드와 다른 AI로(교차 검증). 피할 AI는 뒤로 미루기만 한다(다른 AI가 없으면 그중에서라도)
  // 피할 AI 는 계열로 본다(Codex 추가 계정을 피하면 기본 Codex 도, 그 반대도 피한다)
  const avoid = new Set([].concat(ctx.avoid || []).map(baseProvider));
  const avoided = (c) => avoid.has(baseProvider(c[0]));
  const ordered = avoid.size ? [...list.filter((c) => !avoided(c)), ...list.filter(avoided)] : list;
  // 층 표가 있으면 먼저 본다. 맞는 층·칸이 없을 때만 아래의 등급 추정(모델 이름으로 정한 fast·balanced·top)으로 고른다.
  // 피할 AI 가 있으면(검수) 피하지 않는 AI 를 먼저: 층 칸 → 추정, 그래도 없을 때만 피할 AI 의 층 칸 → 추정(같은 AI 로 교차 검수하지 않게)
  const byLayer = (allow) => layerRoute(agent, ctx, { profile, kind, ordered, ready, allow });
  const byGuess = (allow) => {
    for (const [pid, tier, efforts] of ordered) {
      if (!ready.has(pid) || !allow([pid])) continue;
      const m = pickModel(ctx.models?.[pid], wantedTier(tier, profile), pid);
      if (!m) continue;
      const prov = (ctx.providers || []).find((p) => p.id === pid);
      const supported = m.efforts?.length ? m.efforts : (prov?.efforts || []);
      return {
        provider: pid, model: m.id, modelLabel: m.label || m.id,
        effort: clampEffort(efforts[profile], supported),
        reason: `${kind}·${profile} → ${pid}/${m.label || m.id}`,
      };
    }
    // 로그인만 하고 아직 한 번도 안 돌린 Codex 는 모델 목록이 없다(옛 이름만 남는다). 다른 AI 도 없으면 모델을 정하지 않고 맡긴다: Codex 가 자기 기본 모델을 쓴다
    for (const [pid, , efforts] of ordered) {
      if (baseProvider(pid) !== 'codex' || !ready.has(pid) || !allow([pid])) continue;
      return { provider: pid, model: '', modelLabel: tr('기본 모델'), effort: clampEffort(efforts[profile], ['low', 'medium', 'high']), reason: `${kind}·${profile} → ${pid}` };
    }
    return null;
  };
  if (!avoid.size) return byLayer(() => true) || byGuess(() => true);
  const fine = (c) => !avoided(c);
  return byLayer(fine) || byGuess(fine) || byLayer(avoided) || byGuess(avoided);
}
