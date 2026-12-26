// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 층 표(결정 0046): 일의 층(예: 조사 / 정리·작업 / 코딩·고급)마다 하는 일 한 줄, 맡는 역할 종류(역할 틀 0043 의 kind), AI(프로바이더)별 모델·노력을 한 장에 둔다.
// 설정 JSON 의 settings.layers 에 저장한다(사용자가 저장하기 전에는 없다: 그때는 자동 라우팅·등급 추정이 지금까지처럼 모델 이름으로 추정한다).
// 층 수는 고정하지 않는다(사용자가 더하고 빼고 순서를 바꾼다). 위가 가벼운 층, 아래가 무거운 층이다(경제·최고 프로필이 한 층씩 옮겨 가고, 사다리 등급을 어림할 때 이 순서를 쓴다).
// DOM 이 없고 화면과 서버가 같이 쓴다. 글은 번역 함수(t: 화면, tr: 서버)를 받아서 만든다(키는 같은 사전 public/js/i18n)
import { roleKind, presetKind, presetName } from './role-presets.js';

export const LAYER_MAX = 20; // 저장하는 층 수의 상한(화면 한 장에 들어가고 제안 프롬프트가 너무 길어지지 않게. 층 수를 정하는 값이 아니다)
export const PICKS_MAX = 30; // 층 하나의 AI 칸 수 상한
// 맡는 역할 종류: 역할 틀(결정 0043)의 종류 + 그 밖(general: 틀이 없는 역할)
export const LAYER_KINDS = Object.freeze(['research', 'analysis', 'marketing', 'writing', 'organize', 'build', 'review', 'general']);
const NAME_MAX = 30;
const DESC_MAX = 120;
const MODEL_MAX = 120;
const EFFORT_MAX = 20;
const ID = /^[\w-]{1,40}$/;

// 한 줄로 펴고(제어 문자 → 공백) max(UTF-16 단위)까지, 반쪽 글자는 남기지 않는다
// eslint-disable-next-line no-control-regex
const line = (v, max) => {
  const s = (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
  const cut = s.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
};
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const randomId = () => `ly-${Math.random().toString(36).slice(2, 10)}`;

// Codex 추가 계정(codex-xxxx)은 Codex 칸을 쓴다(server/routing.js 의 baseProvider 와 같은 규칙)
const baseOf = (id = '') => (/^codex-[a-z0-9]+$/.test(String(id)) ? 'codex' : String(id || ''));

// 저장할 모양으로 다듬기(서버 PUT /api/settings 가 쓴다). 화면이 보낸 것을 그대로 믿지 않는다.
// → [{ id, name, desc, kinds: [종류], picks: { [프로바이더 id]: { model, effort } } }]. 모델·노력이 둘 다 빈 칸은 뺀다. 이름이 빈 층은 그대로 두고 부르는 쪽이 거절한다
export function cleanLayers(raw, makeId = randomId) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).filter(isObj).slice(0, LAYER_MAX).map((x) => {
    let id = typeof x.id === 'string' && ID.test(x.id) ? x.id : makeId();
    while (seen.has(id)) id = makeId();
    seen.add(id);
    const kinds = [...new Set((Array.isArray(x.kinds) ? x.kinds : []).filter((k) => LAYER_KINDS.includes(k)))];
    const picks = {};
    for (const [pid, p] of Object.entries(isObj(x.picks) ? x.picks : {}).slice(0, PICKS_MAX)) {
      if (!ID.test(pid) || !isObj(p)) continue;
      const model = line(p.model, MODEL_MAX);
      const effort = line(p.effort, EFFORT_MAX);
      if (model || effort) picks[pid] = { model, effort };
    }
    return { id, name: line(x.name, NAME_MAX), desc: line(x.desc, DESC_MAX), kinds, picks };
  });
}

// 저장된 층 표(없거나 비었으면 null: 지금까지의 추정을 쓴다)
export const layersOf = (v) => (Array.isArray(v) && v.length ? v : null);

// 에이전트가 쓰는 층: 저장된 층 id 가 있으면 그 층, 없으면(또는 그 층을 지웠으면) 역할 종류(틀 종류, 없으면 넓은 판정)를 맡는 첫 층. 없으면 null
export function layerFor(layers, agent = {}) {
  const list = layersOf(layers);
  if (!list) return null;
  if (agent?.layer) {
    const hit = list.find((l) => l.id === agent.layer);
    if (hit) return hit;
  }
  const kind = presetKind(agent?.role) || roleKind(agent?.role);
  return list.find((l) => (l.kinds || []).includes(kind)) || null;
}

// 프로필로 층 옮기기: 경제는 한 층 가볍게(위로), 최고는 한 층 무겁게(아래로), 균형은 그대로. 끝이면 그대로
export function layerShift(layers, layer, profile = 'balanced') {
  const list = layersOf(layers);
  if (!list || !layer) return layer || null;
  const i = list.findIndex((l) => l.id === layer.id);
  if (i < 0) return layer;
  const j = profile === 'economy' ? Math.max(0, i - 1) : profile === 'best' ? Math.min(list.length - 1, i + 1) : i;
  return list[j];
}

// 층의 그 AI 칸(모델이 있을 때만). Codex 추가 계정은 Codex 칸
export function layerPick(layer, provider) {
  const p = layer?.picks?.[provider] || layer?.picks?.[baseOf(provider)];
  return p && p.model ? p : null;
}

// 층 표가 이 에이전트의 차례에 쓸 수 있는 AI 이름들(없으면 빈 배열). 역할별 기본 후보에 없는 AI 도 층에 적어 두면 맡을 수 있다
export function layerAis(layers, agent) {
  const l = layerShift(layers, layerFor(layers, agent), agent?.routingProfile || 'balanced');
  return Object.keys(l?.picks || {}).filter((pid) => layerPick(l, pid));
}

// 층 순서 → 사다리 등급 1~4(결정 0024·0027): 맨 위(가장 가벼운) 층 1, 맨 아래 4, 사이는 고르게. 층이 하나면 2
export function layerTier(layers, layerId) {
  const list = layersOf(layers);
  const i = list ? list.findIndex((l) => l.id === layerId) : -1;
  if (i < 0) return null;
  return list.length <= 1 ? 2 : 1 + Math.round((i * 3) / (list.length - 1));
}

// 화면 표시용: 에이전트의 층. 저장된 층이면 { layer, guess: false }, 저장된 층이 없으면 추정({ guess: true }):
// 직접 설정은 그 AI·모델이 층 칸과 같은 층, 자동 라우팅은 역할로 고르는 층(실행 때 라우팅이 쓰는 층). 못 찾으면 null
export function agentLayer(agent, layers) {
  const list = layersOf(layers);
  if (!list || !agent) return null;
  const own = agent.layer && list.find((l) => l.id === agent.layer);
  if (own) return { layer: own, guess: false };
  if (agent.routing === 'auto') { const l = layerFor(list, { role: agent.role }); return l ? { layer: l, guess: true } : null; }
  const l = list.find((x) => { const p = layerPick(x, agent.provider); return !!p && p.model === agent.model; });
  return l ? { layer: l, guess: true } : null;
}

// 맡는 역할 종류의 이름(역할 틀 이름과 같은 말)
export const kindName = (t, k) => (k === 'general' ? t('그 밖') : presetName(t, k) || k);

// 노력: 그 모델이 받는 값 중 가장 가까운 값(server/routing.js 의 clampEffort 와 같은 순서)
const ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
function near(want, supported) {
  if (!supported?.length) return want;
  if (supported.includes(want)) return want;
  const w = ORDER.indexOf(want);
  return [...supported].sort((a, b) => Math.abs(ORDER.indexOf(a) - w) - Math.abs(ORDER.indexOf(b) - w))[0];
}
// 받아 둔 모델 목록(카탈로그)이 지금 CLI 들과 어긋나는지: 목록을 받을 때의 CLI 버전과 지금 버전이 하나라도 다르면 true. 받아 둔 목록이 없으면 false(여는 화면이 새로 받는다)
export function catalogStale(catalog, providers) {
  if (!catalog) return false;
  // 폰 비서(caps.direct, 결정 0059)는 목록이 따로 있다: 연결됐는지만 견준다
  const direct = (list) => (list || []).filter((p) => p.caps?.direct && p.loggedIn).length;
  const vers = (list) => (list || []).filter((p) => !p.caps?.direct).map((p) => `${p.id}@${p.version || ''}`).sort().join();
  return vers(catalog.providers) !== vers(providers) || direct(catalog.direct?.providers) !== direct(providers);
}
// 모델 목록에서 이름에 그 낱말이 든 모델(숨은 모델은 빼고, 구형·이전 세대는 뒤로). 없으면 null
const word = (w) => new RegExp(`(?:^|[^a-z])${w}(?:[^a-z]|$)`, 'i');
function findModel(list, w) {
  const ok = (list || []).filter((m) => m?.id && !m.hidden);
  const re = word(w);
  return ok.find((m) => !m.legacy && !m.older && re.test(m.id)) || ok.find((m) => re.test(m.id)) || null;
}

// 처음 여는 사람에게 보여 줄 제안 값(저장하지 않는다): 조사 / 정리·작업 / 코딩·고급 세 층.
// Claude 는 CLI 별칭(sonnet·opus·fable)을, Codex 는 지금 모델 목록에서 이름에 luna·sol·astra 가 든 모델을 고른다(없으면 빈칸. 실제 모델 id 를 짐작해 적지 않는다).
// 노력은 그 모델이 받는 값 중 가장 가까운 값. 사용자가 고쳐서 저장해야 쓰인다
export function suggestLayers(catalog, t) {
  const models = catalog?.models || {};
  const claude = (alias, effort) => {
    const m = (models.claude || []).find((x) => x?.id === alias);
    return { model: alias, effort: near(effort, m?.efforts) };
  };
  const codex = (w, effort) => {
    const m = findModel(models.codex, w);
    return m ? { model: m.id, effort: near(effort, m.efforts) } : null;
  };
  const picks = (c, x) => ({ claude: c, ...(x ? { codex: x } : {}) });
  return [
    { id: 'ly-research', name: t('조사'), desc: t('자료를 찾고 출처 있는 사실을 모아'), kinds: ['research'], picks: picks(claude('sonnet', 'medium'), codex('luna', 'medium')) },
    { id: 'ly-work', name: t('정리·작업'), desc: t('모은 것을 정리하고 계획·글·문서를 써'), kinds: ['organize', 'writing', 'analysis', 'marketing', 'general'], picks: picks(claude('opus', 'medium'), codex('sol', 'medium')) },
    { id: 'ly-advanced', name: t('코딩·고급'), desc: t('코드를 만들고 고치고, 어려운 일과 검수를 맡아'), kinds: ['build', 'review'], picks: picks(claude('fable', 'high'), codex('astra', 'high')) },
  ];
}
