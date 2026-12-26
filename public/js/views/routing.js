// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 라우팅 보드: 모든 에이전트의 AI·모델·노력·권한을 한 표에서 드롭다운으로 정한다(기본은 자동, 필요할 때만 직접)
import { useEffect, useState } from 'preact/hooks';
import { html, Icon, Avatar, PERM_LABEL, EFFORT_LABEL, providerColor, PROVIDER_SHORT, Toggle, radioKeyDown, radioTab, fmtTok } from '../ui.js';
import { state, changed, toast } from '../state.js';
import { get, post, put, del } from '../api.js';
import { PageHead } from './manage.js';
import { t, tmap, locale } from '../i18n/index.js';
import { agentLayer, layerPick } from '../layers.js';

export const PROFILE_LABEL = tmap(() => ({ economy: [t('경제'), t('빠르고 저렴한 모델·낮은 노력')], balanced: [t('균형'), t('역할에 맞는 모델·적당한 노력 (추천)')], best: [t('최고'), t('최상 모델·높은 노력 (사용량 많음)')] }));
const TIER_LABEL = tmap(() => ({ top: t('최상'), balanced: t('균형'), fast: t('빠름'), local: t('로컬') }));

// 카탈로그(로그인된 AI 의 모델 목록)를 한 번 받아 여러 화면이 같이 쓴다
export async function loadCatalog(force = false) {
  if (state.catalog && !force) return state.catalog;
  state.catalog = await get(`/api/routing/catalog${force ? '?refresh=1' : ''}`);
  state.catalog.at = Date.now();
  changed();
  return state.catalog;
}

export function modelOptions(providerId, { showLegacy = false } = {}) {
  const list = state.catalog?.models?.[providerId] || state.catalog?.direct?.models?.[providerId] || [];
  return list.filter((m) => !m.hidden && (showLegacy || !m.legacy));
}

// 노력 단계 옆 표시: CLI 에서 내가 기본으로 쓰는 값, 모델(또는 Claude Code)이 추천하는 값
function modelOf(providerId, modelId) { return (state.catalog?.models?.[providerId] || []).find((x) => x.id === modelId); }
export function effortTag(providerId, modelId, ef) {
  const m = modelOf(providerId, modelId);
  if (!m) return '';
  if (m.defaultEffort === ef && m.mine) return ` (${t('내 기본')})`;
  if (m.recommendedEffort === ef) return ` (${providerId === 'claude' ? t('추천') : t('기본')})`;
  return '';
}
export function effortNote(providerId, modelId, ef) {
  const m = modelOf(providerId, modelId);
  if (m?.defaultEffort === ef && m.mine) return t('CLI 설정에서 쓰는 노력 단계야.');
  if (m?.recommendedEffort === ef) return providerId === 'claude' ? t('Claude Code가 추천하는 단계야.') : t('이 모델의 기본 단계야.');
  return '';
}

export function effortOptions(providerId, modelId) {
  const m = (state.catalog?.models?.[providerId] || []).find((x) => x.id === modelId);
  const p = state.providers.find((x) => x.id === providerId);
  return m?.efforts?.length ? m.efforts : (p?.efforts || []);
}

// 자동 에이전트들의 "지금 실행하면" 미리보기
export function useRoutePreview(items) {
  const [map, setMap] = useState({});
  // 층(결정 0046)도 열쇠에 넣는다: 에이전트의 층이나 층 표가 바뀌면 다시 묻는다
  const key = `${items.map((i) => `${i.key}:${i.role}:${i.profile}:${i.layer || ''}`).join('|')}#${JSON.stringify(state.settings.layers || null)}`;
  useEffect(() => {
    if (!items.length) { setMap({}); return; }
    let alive = true;
    post('/api/routing/preview', { items }).then((r) => { if (alive) setMap(Object.fromEntries(r.map((x) => [x.key, x.route]))); }).catch(() => {});
    return () => { alive = false; };
  }, [key, state.catalog?.at]);
  return map;
}

export function routeText(r) {
  if (!r) return t('쓸 수 있는 AI 없음 — 로그인 확인');
  const ly = r.layer && (state.settings.layers || []).find((l) => l.id === r.layer); // 층 표로 골랐으면(결정 0046) 층 이름도
  return `${PROVIDER_SHORT[r.provider] || r.provider} · ${r.modelLabel}${r.effort ? ` · ${EFFORT_LABEL[r.effort] || r.effort}` : ''}${ly ? ` · ${t('{name} 층', { name: ly.name })}` : ''}`;
}

async function saveAgent(a, patch) {
  try {
    await put(`/api/agents/${a.id}`, { ...a, ...patch });
  } catch (e) { toast(e.message, 'error'); }
}

export function RoutingPage() {
  const [loading, setLoading] = useState(!state.catalog);
  const [legacy, setLegacy] = useState(false);
  useEffect(() => { loadCatalog().catch((e) => toast(e.message, 'error')).finally(() => setLoading(false)); }, []);
  const agents = state.agents.filter((a) => a.provider !== 'mock' || a.routing === 'auto');
  const autos = agents.filter((a) => a.routing === 'auto');
  const preview = useRoutePreview(autos.map((a) => ({ key: a.id, role: a.role, profile: a.routingProfile || 'balanced', layer: a.layer || '' })));
  const ready = state.catalog?.providers || state.providers; // 가상 AI 는 서버가 주는 목록에 없다(결정 0021)

  const refresh = async () => {
    setLoading(true);
    try {
      state.providers = await get('/api/providers?refresh=1');
      await loadCatalog(true);
      toast(t('AI 상태와 모델 목록을 새로 읽었어'), 'ok');
    } catch (e) { toast(e.message, 'error'); }
    setLoading(false);
  };
  const applyAll = async (mode, profile) => {
    try {
      const r = await post('/api/routing/apply', { mode, profile });
      toast(mode === 'auto' ? t('{n}명을 자동 라우팅({profile})으로 바꿨어', { n: r.changed.length, profile: PROFILE_LABEL[profile][0] }) : t('{n}명에게 지금 자동값을 고정했어 — 이제 직접 고칠 수 있어', { n: r.changed.length }), 'ok');
      if (r.skipped?.length) toast(t('{n}명은 고를 모델이 아직 없어서 그대로 뒀어', { n: r.skipped.length }));
    } catch (e) { toast(e.message, 'error'); }
  };

  return html`<div class="page"><div class="page-inner" style="max-width:1240px">
    <${PageHead} title=${t('라우팅')} desc=${t('에이전트마다 어떤 AI·모델·노력으로 일할지 한 화면에서 정해. 기본은 자동이고, 필요할 때만 직접 바꿔.')}>
      <button class="btn" disabled=${loading} onClick=${refresh}>${loading ? html`<span class="spin"></span>` : html`<${Icon} name="refresh" />`} ${t('모델 목록 새로고침')}</button>
    </${PageHead}>

    <div class="row wrap" style="gap:6px;margin-bottom:14px">
      ${ready.map((p) => html`<span class=${`chip ${p.loggedIn ? 'ok' : ''}`} title=${p.note || p.account || ''} style="cursor:default">
        <span class="pdot-inline" style=${`background:${p.loggedIn ? providerColor(p.id) : 'var(--faint)'}`}></span>${p.label}
        ${p.loggedIn ? ` · ${t('모델 {n}', { n: (state.catalog?.models?.[p.id] || []).filter((m) => !m.hidden && !m.legacy).length })}` : ` · ${t('꺼짐')}`}
        ${p.updatedFrom ? html`<b style="color:var(--accent-2)"> · ${t('업데이트됨')} ${p.updatedFrom}→${p.version}</b>` : ''}
        ${resting()[p.id] && html`<b style="color:var(--warn)"> · ⏸ ${restLabel(resting()[p.id])}</b>`}
      </span>`)}
      ${state.catalog?.at && html`<span class="small muted">· ${t('마지막 확인 {time} (30분마다 자동)', { time: new Date(state.catalog.at).toLocaleTimeString(locale()) })}</span>`}
    </div>

    <div class="card" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <b>${t('한 번에:')}</b>
      ${Object.entries(PROFILE_LABEL).map(([k, [l, d]]) => html`<button class="btn sm" title=${d} onClick=${() => applyAll('auto', k)}><${Icon} name="spark" /> ${t('모두 자동')} · ${l}</button>`)}
      <span class="grow" style="flex:1"></span>
      <button class="btn sm" title=${t('지금 자동으로 골라지는 값을 직접 설정으로 고정(그 다음 원하는 칸만 고치기)')} onClick=${() => applyAll('fill', 'balanced')}><${Icon} name="pin" /> ${t('자동값을 직접 설정으로 고정')}</button>
      <label class="row small" style="gap:6px"><input type="checkbox" checked=${legacy} onChange=${(e) => setLegacy(e.target.checked)} /> ${t('구형·고정 모델도 보기')}</label>
    </div>

    <div class="list rtable">
      <div class="rrow rhead"><span>${t('에이전트')}</span><span>${t('방식')}</span><span>AI</span><span>${t('모델')}</span><span>${t('노력')}</span><span>${t('권한')}</span></div>
      ${agents.map((a) => html`<${RoutingRow} key=${a.id} a=${a} legacy=${legacy} preview=${preview[a.id]} />`)}
    </div>
    <div class="hint" style="margin:10px 0 18px">${t('자동: 실행할 때마다 로그인된 AI 중에서 역할(조사·정리·분석·빌드·검수·글쓰기)에 맞는 모델·노력을 골라. 검수는 빌드와 다른 AI로 교차 확인해. 각 AI가 업데이트되면 새 모델이 목록에 자동으로 나타나.')}</div>
    <${FailoverCard} />
    <${LevelRouteCard} />
    <${ModelScoresCard} />
    <${LimitCapCard} />
    <${TransientCard} />
    <${BudgetCard} />
  </div></div>`;
}

function RoutingRow({ a, legacy, preview }) {
  const auto = a.routing === 'auto';
  const models = modelOptions(a.provider, { showLegacy: legacy });
  const known = models.some((m) => m.id === a.model);
  const efforts = effortOptions(a.provider, a.model);
  const ready = [...(state.catalog?.providers || state.providers).filter((p) => p.loggedIn && !p.caps?.direct), ...(state.catalog?.direct?.providers || [])];
  const setProvider = (pid) => {
    const first = modelOptions(pid)[0];
    const ef = effortOptions(pid, first?.id);
    saveAgent(a, { provider: pid, model: first?.id || '', effort: ef.includes(a.effort) ? a.effort : (ef.includes('medium') ? 'medium' : ef[0] || '') });
  };
  const setModel = (mid) => {
    const ef = effortOptions(a.provider, mid);
    saveAgent(a, { model: mid, effort: ef.includes(a.effort) ? a.effort : (ef.includes('medium') ? 'medium' : ef[0] || '') });
  };
  return html`<div class="rrow">
    <span class="row" style="gap:8px;min-width:0"><${Avatar} agent=${a} size=${28} /><span style="min-width:0"><b class="ellipsis">${a.name}</b><div class="small muted">${a.role || t('역할 없음')}</div></span></span>
    <span><select class="select sm" value=${auto ? 'auto' : 'manual'} onChange=${(e) => saveAgent(a, e.target.value === 'auto' ? { routing: 'auto' } : { routing: 'manual', ...(preview?.model ? { provider: preview.provider, model: preview.model, effort: preview.effort } : {}) })}>
      <option value="auto">${t('자동')}</option><option value="manual">${t('직접')}</option></select></span>
    ${auto ? html`
      <span><select class="select sm" value=${a.routingProfile || 'balanced'} onChange=${(e) => saveAgent(a, { routingProfile: e.target.value })}>
        ${Object.entries(PROFILE_LABEL).map(([k, [l]]) => html`<option value=${k}>${l}</option>`)}</select></span>
      <span class="span2 small" style=${preview ? '' : 'color:var(--warn)'}>→ ${routeText(preview)}</span>`
    : html`
      <span><select class="select sm" value=${a.provider} onChange=${(e) => setProvider(e.target.value)}>
        ${!ready.some((p) => p.id === a.provider) && html`<option value=${a.provider}>${PROVIDER_SHORT[a.provider] || a.provider} (${t('꺼짐')})</option>`}
        ${ready.map((p) => html`<option value=${p.id}>${p.label}</option>`)}</select></span>
      <span><select class="select sm" value=${a.model} onChange=${(e) => setModel(e.target.value)}>
        ${!known && html`<option value=${a.model}>${a.model || t('(CLI 기본)')}</option>`}
        ${models.map((m) => html`<option value=${m.id} title=${[m.description, m.tier && TIER_LABEL[m.tier]].filter(Boolean).join(' · ')}>${m.label}${m.older ? ` (${t('이전 세대')})` : ''}</option>`)}</select></span>
      <span>${efforts.length ? html`<select class="select sm" value=${a.effort} onChange=${(e) => saveAgent(a, { effort: e.target.value })}>
        ${!efforts.includes(a.effort) && html`<option value=${a.effort}>${a.effort ? (EFFORT_LABEL[a.effort] || a.effort) : '-'}</option>`}
        ${efforts.map((ef) => html`<option value=${ef}>${EFFORT_LABEL[ef] || ef}</option>`)}</select>` : html`<span class="small muted">${t('없음')}</span>`}</span>`}
    <span><select class="select sm" value=${a.permission} onChange=${(e) => saveAgent(a, { permission: e.target.value })}>
      ${Object.entries(PERM_LABEL).map(([k, [l]]) => html`<option value=${k}>${l}</option>`)}</select></span>
  </div>`;
}

// 에이전트 편집기 안에 들어가는 라우팅 묶음(자동/직접 + 드롭다운)
export function RoutingFields({ a, set, setMany }) {
  const [legacy, setLegacy] = useState(false);
  const [custom, setCustom] = useState(false);
  useEffect(() => { loadCatalog().catch(() => {}); }, []);
  const auto = a.routing === 'auto';
  const preview = useRoutePreview(auto ? [{ key: 'x', role: a.role, profile: a.routingProfile || 'balanced', layer: a.layer || '' }] : [])?.x;
  const ready = [...(state.catalog?.providers || state.providers).filter((p) => !p.caps?.direct), ...state.providers.filter((p) => p.caps?.direct)]; // 폰 비서(결정 0059)는 직접 고를 때만
  const models = modelOptions(a.provider, { showLegacy: legacy });
  const efforts = effortOptions(a.provider, a.model);
  const pickProvider = (pid) => {
    const first = modelOptions(pid)[0];
    const ef = effortOptions(pid, first?.id);
    setMany({ provider: pid, model: first?.id || '', effort: ef.includes(a.effort) ? a.effort : (ef.includes('medium') ? 'medium' : ef[0] || '') });
    setCustom(false);
  };
  // 층(결정 0046): 층 표가 있을 때만. 층을 고르면 직접 설정은 그 층의 칸으로 모델·노력을 채우고(고친 뒤 저장 가능), 자동 라우팅은 실행 때 그 층의 칸을 먼저 쓴다.
  // "역할로 찾기"는 저장하지 않고 역할 종류를 맡는 층을 쓴다(아래에 지금 그 층을 보여 준다)
  const layers = state.settings.layers || [];
  const guess = layers.length ? agentLayer({ ...a, layer: '' }, layers) : null;
  const pickLayer = (id) => {
    const l = layers.find((x) => x.id === id);
    if (!l || auto) { set('layer', id); return; }
    const pid = layerPick(l, a.provider) ? a.provider : Object.keys(l.picks || {}).find((p) => layerPick(l, p) && ready.some((x) => x.id === p && x.loggedIn));
    const p = pid && layerPick(l, pid);
    if (!p) { set('layer', id); return; }
    const ef = effortOptions(pid, p.model);
    setMany({ layer: id, provider: pid, model: p.model, effort: p.effort && (!ef.length || ef.includes(p.effort)) ? p.effort : (ef.includes('medium') ? 'medium' : ef[0] || '') });
    setCustom(!modelOptions(pid, { showLegacy: true }).some((m) => m.id === p.model));
  };
  const layerOff = a.layer && !layers.some((l) => l.id === a.layer);
  return html`
    ${layers.length > 0 && html`<div class="field"><label for="agent-layer">${t('층')}</label>
      <select id="agent-layer" class="select" value=${a.layer || ''} onChange=${(e) => pickLayer(e.target.value)}>
        <option value="">${t('역할로 찾기')}</option>
        ${layers.map((l) => html`<option value=${l.id}>${l.name}${l.desc ? ` — ${l.desc}` : ''}</option>`)}
        ${layerOff && html`<option value=${a.layer}>${t('(지운 층)')}</option>`}
      </select>
      <div class="hint">${a.layer && !layerOff ? (auto ? t('실행할 때 이 층의 AI 칸을 먼저 써.') : t('이 층의 AI 칸으로 모델·노력을 채웠어. 바꿔도 돼.'))
        : guess ? t('지금은 "{name}" 층으로 봐(역할·모델로 추정).', { name: guess.layer.name }) : t('맞는 층이 없어서 지금까지처럼 골라.')}</div>
    </div>`}
    <div class="field"><label>${t('라우팅')}</label>
      <div class="seg">
        <button class=${auto ? 'on' : ''} onClick=${() => set('routing', 'auto')}>✨ ${t('자동 (추천)')}</button>
        <button class=${!auto ? 'on' : ''} onClick=${() => setMany({ routing: 'manual', ...(preview?.model ? { provider: preview.provider, model: preview.model, effort: preview.effort } : {}) })}>${t('직접 설정')}</button>
      </div>
    </div>
    ${auto ? html`
      <div class="field"><label>${t('자동 프로필')}</label>
        <div class="seg">${Object.entries(PROFILE_LABEL).map(([k, [l, d]]) => html`<button class=${(a.routingProfile || 'balanced') === k ? 'on' : ''} title=${d} onClick=${() => set('routingProfile', k)}>${l}</button>`)}</div>
        <div class="hint">${PROFILE_LABEL[a.routingProfile || 'balanced'][1]} · ${t('역할 "{role}" 기준', { role: a.role || t('일반') })}</div>
        <div class="infobox" style="margin-top:6px">${t('지금 실행하면 →')} <b>${routeText(preview)}</b><br /><span class="small muted">${t('실행할 때마다 그 순간 로그인된 AI로 다시 골라. 바꾸고 싶으면 "직접 설정"을 눌러(지금 값이 채워져).')}</span></div>
      </div>`
    : html`
      <div class="field"><label>AI</label>
        <div class="pick" role="radiogroup" aria-label="AI">${ready.map((p) => html`<button type="button" class=${`chip${a.provider === p.id ? ' on' : ''}`} role="radio" aria-checked=${a.provider === p.id ? 'true' : 'false'} tabindex=${radioTab(ready.map((x) => x.id), a.provider, p.id)} title=${p.sub} onClick=${() => pickProvider(p.id)} onKeyDown=${(e) => radioKeyDown(e, ready.map((x) => x.id), a.provider, pickProvider)}>
          <span class="pdot-inline" aria-hidden="true" style=${`background:${p.loggedIn ? providerColor(p.id) : 'var(--faint)'}`}></span>${p.label}${!p.installed ? ` (${t('미설치')})` : !p.loggedIn ? ` (${p.caps?.direct ? t('우체통 연결 필요') : t('로그인 필요')})` : ''}</button>`)}</div>
        ${ready.find((p) => p.id === a.provider)?.caps?.direct && html`<div class="hint">${t('비서에게는 요청, 단계 지시, 목표, 덧붙인 말, 앞에서 나온 결과가 가. 지난 대화와 이 에이전트의 지침·스킬·노트는 안 가.')} ${t('비서 앱의 준비는 저장한 뒤 더 보기 → 우체통에서 해.')}</div>`}
      </div>
      <div class="grid2">
        <div class="field"><label>${t('모델')}</label>
          ${custom ? html`<input class="input mono" value=${a.model} onInput=${(e) => set('model', e.target.value)} placeholder=${t('모델 이름(고급)')} />`
            : html`<select class="select" value=${a.model} onChange=${(e) => { const ef = effortOptions(a.provider, e.target.value); setMany({ model: e.target.value, effort: ef.includes(a.effort) ? a.effort : (ef.includes('medium') ? 'medium' : ef[0] || '') }); }}>
                ${state.providers.find((p) => p.id === a.provider)?.kind === 'cli' && html`<option value="">${t('기본 (CLI 설정을 따름)')}</option>`}
                ${a.model && !models.some((m) => m.id === a.model) && html`<option value=${a.model}>${a.model}</option>`}
                ${models.map((m) => html`<option value=${m.id} title=${[m.description, m.tier && TIER_LABEL[m.tier]].filter(Boolean).join(' · ')}>${m.label}${m.older ? ` (${t('이전 세대')})` : ''}</option>`)}
              </select>`}
          <div class="row small" style="gap:10px;margin-top:4px">
            <label class="row" style="gap:4px"><input type="checkbox" checked=${legacy} onChange=${(e) => setLegacy(e.target.checked)} /> ${t('구형·고정 모델')}</label>
            <a href="#" class="muted" onClick=${(e) => { e.preventDefault(); setCustom(!custom); }}>${custom ? t('목록에서 고르기') : t('고급: 직접 입력')}</a>
          </div>
        </div>
        <div class="field"><label>${t('노력(effort)')}</label>
          ${efforts.length ? html`<div class="seg" style="flex-wrap:wrap" role="group" aria-label=${t('노력(effort)')}>${efforts.map((ef) => html`<button class=${a.effort === ef ? 'on' : ''} aria-pressed=${a.effort === ef} title=${effortNote(a.provider, a.model, ef)} onClick=${() => set('effort', ef)}>${EFFORT_LABEL[ef] || ef}${effortTag(a.provider, a.model, ef)}</button>`)}</div>
              ${a.provider === 'claude' && a.effort === 'max' && html`<div class="hint" style="color:var(--warn)">⚠ ${t('최대는 사용량을 크게 써(Claude Code 기준 3.5배 이상). 정말 어려운 일에만 써.')}</div>`}`
            : html`<div class="hint">${t('이 모델은 노력 단계를 따로 고르지 않아.')}</div>`}
        </div>
      </div>`}`;
}

// 쉬는 AI 중 아직 시간이 남은 것만(시간이 지나면 새로고침 없이도 사라지게)
const resting = () => Object.fromEntries(Object.entries(state.cooldown || {}).filter(([, c]) => c.until > Date.now()));
const restLabel = (c) => {
  const time = new Date(c.until).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  if (c.budget) return t('오늘 예산을 다 써서 {time}까지 피하는 중', { time });
  return c.near ? t('사용률이 기준을 넘어 {time}까지 피하는 중', { time }) : t('{time}까지 쉬는 중', { time });
};

// 구독 한도 % 상한(결정 0026): 목표가 새 일을 시작하기 전에, 그 일을 돌 AI 의 한도 창 중 하나라도 이 % 이상이면 묻는다(기본 90%, 0 이면 끔)
function LimitCapCard() {
  const st = state.settings;
  const n = Number(st.limitCap);
  const cap = Number.isFinite(n) ? n : 90;
  const save = (b) => put('/api/settings', b).catch((e) => toast(e.message, 'error'));
  return html`<div class="card" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
    <div style="flex:1;min-width:240px"><b>📊 ${t('구독 한도 상한')}</b>
      <div class="hint">${t('목표가 새 일(조사·회의·계획·단계·카드·판정)을 시작하기 전에, 그 일을 돌 AI 의 한도 창 중 하나라도 이 % 이상이면 시작하지 않고 물어(계속 · 초기화 뒤 이어서 · 그만). 위의 "미리 피하는 기준"이 다른 AI 로 넘길 수 있으면 그게 먼저야. 사용률을 알려 주는 AI(지금은 Claude·Codex)만 보고, 목표가 아닌 보통 실행은 묻지 않아.')}</div></div>
    <label class="row small" style="gap:6px">${t('상한')}
      <select class="select sm" value=${String(cap)} onChange=${(e) => save({ limitCap: Number(e.target.value) })}>
        ${[...new Set([0, 70, 80, 90, 95, 100, cap])].sort((a, b) => a - b).map((x) => html`<option value=${String(x)}>${x === 0 ? t('꺼짐') : t('사용률 {n}% 이상', { n: x })}</option>`)}</select></label>
  </div>`;
}

// 일시 장애 1번 자동 다시(결정 0030, 기본 켬): 목표의 일 단계·카드가 네트워크·시간 초과·서버 과부하로 끝나면 묻기 전에 한 번만 다시
function TransientCard() {
  const on = state.settings.transientRetry !== false;
  const save = (b) => put('/api/settings', b).catch((e) => toast(e.message, 'error'));
  return html`<div class="card" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
    <${Toggle} checked=${on} onChange=${(v) => save({ transientRetry: v })} title=${t('일시 장애 한 번 자동 다시')} />
    <div style="flex:1;min-width:240px"><b>🔁 ${t('일시 장애 한 번 자동 다시')}</b>
      <div class="hint">${t('목표의 일 단계·카드가 네트워크 끊김·시간 초과·서버 오류(5xx)·과부하로 보이는 오류로 끝나면, 묻기 전에 그 사람만 한 번 자동으로 다시 돌려. 실패한 시도가 읽기만 하는 도구(파일 읽기·찾기, 웹 검색, 브라우저 화면 보기)만 썼고 그동안 작업 폴더가 든 git 저장소의 파일이 안 바뀌었다고 확인될 때만(명령·파일 편집·커넥터·브라우저 조작·모르는 도구를 썼거나 git 저장소가 아니면 하지 않아), 호출 상한·구독 한도 상한·카드 시작 상한 안에서만. 사용량 한도는 여기 말고 한도 대기로 가. 두 번째도 실패하면 지금처럼 물어.')}</div></div>
  </div>`;
}

// 하루 예산: 주간 한도를 하루 이틀에 다 쓰지 않게 하루 몫을 정한다(기본은 꺼짐)
function BudgetCard() {
  const st = state.settings;
  const on = st.dailyBudget === true;
  const pct = Number(st.dailyBudgetPercent) || 13;
  const save = (b) => put('/api/settings', b).catch((e) => toast(e.message, 'error'));
  // 자정이 지나 새 사용량이 아직 안 왔으면 어제 숫자를 오늘로 보여주지 않는다
  const spent = state.usage?.spentDay === new Date().toLocaleDateString('sv-SE') ? Object.entries(state.usage?.daySpent || {}) : [];
  return html`<div class="card" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
    <${Toggle} checked=${on} onChange=${(v) => save({ dailyBudget: v })} title=${t('하루 예산')} />
    <div style="flex:1;min-width:240px"><b>💰 ${t('하루 예산')}</b>
      <div class="hint">${t('주간 한도를 하루 이틀에 다 쓰지 않게 해. 오늘 쓰는 속도가 빠르면 노력을 낮추고, 하루 몫을 다 쓴 AI는 자정까지 다른 AI에게 맡겨. 맡을 AI가 없으면 낮은 노력으로 계속해. 주간 사용률을 아는 AI에만 적용돼.')} ${t('검수와 회의의 판정·결론은 낮추지 않아.')}</div></div>
    <label class="row small" style="gap:6px">${t('하루 몫')}
      <select class="select sm" value=${String(pct)} disabled=${!on} onChange=${(e) => save({ dailyBudgetPercent: Number(e.target.value) })}>
        ${[...new Set([10, 13, 15, 20, 25, pct])].sort((a, b) => a - b).map((n) => html`<option value=${String(n)}>${t('주간의 {n}%', { n })}</option>`)}</select></label>
    ${on && spent.length > 0 && html`<div class="row wrap" style="gap:6px;width:100%">
      ${spent.map(([id, n]) => html`<span class=${`chip${n >= pct ? ' warn' : ''}`}>${PROVIDER_SHORT[id] || id} · ${t('오늘 {n}% / {pct}%', { n, pct })}</span>`)}
    </div>`}
  </div>`;
}

// 난이도 맞춤 통계(결정 0052)의 깎은 까닭 이름(계획 카드 이름표의 툴팁과 같은 말)
const LEVEL_WHY_NAME = () => ({ files: t('파일이 0개거나 3개 이상'), done: t('완료 기준이 없어'), needs: t('앞 카드가 둘 이상'), kind: t('확인 카드라'), sensitive: t('민감한 곳이라'), big: t('큰 파일이라') });
// 모드별 누적 한 줄과 깎은 까닭별 수(작은 글씨). 센 숫자만(서버 usage.levelStats)
function LevelStats() {
  const all = state.usage?.levelStats || {};
  const n = (b, k) => Number(b?.[k]) || 0;
  const rows = ['shadow', 'on'].filter((m) => n(all[m], 'seen') > 0);
  if (!rows.length) return null;
  const W = LEVEL_WHY_NAME();
  const line = (m) => {
    const b = all[m];
    const words = { n: n(b, 'seen'), easy: n(b, 'easy'), asked: n(b, 'askedEasy'), lower: n(b, 'lower'), blamed: n(b, 'blamed'), blamedEasy: n(b, 'blamedEasy'), raised: n(b, 'raised'), since: String(b.since || '') };
    return m === 'shadow' ? t('기록만으로 본 카드 {n}장: 쉬움 인정 {easy}장(진행자 쉬움 {asked}장), 아래로 시작했을 {lower}장, 판정에서 탓으로 잡힌 카드 {blamed}장(그중 쉬운 카드 {blamedEasy}장), 올렸을 {raised}장 · {since}부터', words)
      : t('켜고 돈 카드 {n}장: 쉬움 인정 {easy}장(진행자 쉬움 {asked}장), 아래로 시작 {lower}장, 판정에서 탓으로 잡힌 카드 {blamed}장(그중 쉬운 카드 {blamedEasy}장), 판정 뒤 올림 {raised}장 · {since}부터', words);
  };
  const down = (m) => Object.entries(all[m]?.down || {}).filter(([, v]) => Number(v) > 0).map(([k, v]) => t('{why} {n}장', { why: W[k] || k, n: Number(v) })).join(' · ');
  return html`<div class="level-stats" style="margin-top:6px">${rows.map((m) => html`<div class="hint" data-mode=${m}>${line(m)}${down(m) ? html`<div class="muted" style="font-size:11px">${t('쉬움을 깎은 까닭: {list}', { list: down(m) })}</div>` : null}</div>`)}
    ${rows.includes('shadow') ? html`<div class="hint">⚠ ${t('기록만에서는 쉬운 카드를 실제로 싼 설정으로 돌리지 않아서, 싼 설정에서 통과할지는 이 숫자로 알 수 없어.')}</div>` : null}</div>`;
}

// 일 카드 난이도 맞춤(결정 0052): 끄기 / 기록만(기본) / 켜기. 자동 라우팅 에이전트의 일 카드에만
function LevelRouteCard() {
  const mode = ['off', 'shadow', 'on'].includes(state.settings.levelRoute) ? state.settings.levelRoute : 'shadow';
  const save = (v) => put('/api/settings', { levelRoute: v }).catch((e) => toast(e.message, 'error'));
  return html`<div class="card" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
    <div style="flex:1;min-width:240px"><b>🎚 ${t('일 카드 난이도 맞춤')}</b>
      <div class="hint" id="level-route-hint">${t('쉬운 카드는 한 단계 싼 설정으로 시작하고, 판정에서 그 카드 탓으로 떨어지면 한 단계 올려. 기록만은 실제로는 바꾸지 않고 무엇을 골랐을지만 남겨. 자동 라우팅 에이전트에만 적용돼.')}</div>
      <${LevelStats} /></div>
    <select class="select sm" value=${mode} aria-label=${t('일 카드 난이도 맞춤')} aria-describedby="level-route-hint" onChange=${(e) => save(e.target.value)}>
      <option value="off">${t('꺼짐')}</option><option value="shadow">${t('기록만')}</option><option value="on">${t('켜짐')}</option></select>
  </div>`;
}

// 자동 이어받기: 한도에 걸리면 같은 역할의 다른 AI가 지금까지 쓴 내용을 이어받는다
function FailoverCard() {
  const st = state.settings;
  const on = st.failover !== false;
  const rest = Object.entries(resting());
  const th = Number(st.failoverThreshold) || 95;
  const save = (b) => put('/api/settings', b).catch((e) => toast(e.message, 'error'));
  const release = (id) => del(`/api/cooldown/${id}`).then((d) => { state.cooldown = d; changed(); }).catch((e) => toast(e.message, 'error'));
  const waitMin = Number(st.waitForResetMin) || 0;
  // 범위를 넘거나 숫자가 아닌 값은 서버가 0~30 정수로 고쳐 저장한다. 저장된 값이 그대로면 다시 그려지지 않으니 입력칸에 직접 되돌려 놓는다
  const saveWait = (el) => put('/api/settings', { waitForResetMin: Number(el.value) })
    .then((r) => { el.value = String(Number(r?.waitForResetMin) || 0); })
    .catch((e) => { el.value = String(Number(state.settings.waitForResetMin) || 0); toast(e.message, 'error'); });
  return html`<div class="card" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
    <${Toggle} checked=${on} onChange=${(v) => save({ failover: v })} title=${t('자동 이어받기')} />
    <div style="flex:1;min-width:240px"><b>⚡ ${t('자동 이어받기')}</b>
      <div class="hint">${t('어떤 AI가 사용량 한도에 걸리거나 로그인돼 있지 않으면, 쓸 수 있는 다른 AI가 같은 역할을 맡아 끝내. 하던 일이 있으면 그 내용부터 이어 가.')}</div></div>
    <label class="row small" style="gap:6px">${t('미리 피하는 기준')}
      <select class="select sm" value=${String(st.failoverThreshold || 95)} disabled=${!on} onChange=${(e) => save({ failoverThreshold: Number(e.target.value) })}>
        ${[...new Set([80, 90, 95, 99, 100, th])].sort((a, b) => a - b).map((n) => html`<option value=${String(n)}>${n === 100 ? t('다 찼을 때만') : t('사용률 {n}% 이상', { n })}</option>`)}</select></label>
    <div style="width:100%">
      <label class="row small" style="gap:6px">${t('한도가 곧 풀리면 기다리기(분, 0이면 끔)')}
        <input class="input" type="number" min="0" max="30" step="1" style="width:80px" value=${waitMin} disabled=${!on} aria-describedby="wait-reset-hint" onChange=${(e) => saveWait(e.target)} /></label>
      <div class="hint" id="wait-reset-hint">${t('한도가 이 시간 안에 풀리면 다른 AI에게 넘기지 않고 기다렸다가 같은 AI로 이어 가.')}</div>
    </div>
    ${rest.length > 0 && html`<div class="row wrap" style="gap:6px;width:100%">
      ${rest.map(([id, c]) => html`<span class="chip warn" title=${c.near ? '' : c.reason || ''}>⏸ ${PROVIDER_SHORT[id] || id} · ${restLabel(c)}
        <button type="button" class="x" title=${t('지금 다시 쓰기(한도가 풀렸거나 요금제를 올렸을 때)')} aria-label=${t('지금 다시 쓰기(한도가 풀렸거나 요금제를 올렸을 때)')} onClick=${() => release(id)}>✕</button></span>`)}
    </div>`}
  </div>`;
}

// 공개 모델 점수·가격(결정 0053): 켜야만 받고(기본 꺼짐), 화면 표시·층 표 제안·기록만 비교에만 쓴다. 제안은 "층 표에 받아들이기"를 눌러야 저장된다
const SCORE_ERR = () => ({ net: t('연결 안 됨'), size: t('너무 큼'), format: t('형식 다름'), 'fake-only': t('시험 실행이라 받지 않음') });
const errText = (c) => (String(c).startsWith('http ') ? `HTTP ${String(c).slice(5)}` : SCORE_ERR()[c] || String(c));
const money = (v) => (v === null || v === undefined ? '?' : `$${v < 1 ? Number(v.toFixed(3)) : Number(v.toFixed(2))}`);
function ModelScoresCard() {
  const st = state.settings;
  const mode = ['off', 'key', 'daily'].includes(st.benchFetch) ? st.benchFetch : 'off';
  const use = st.benchUse === 'shadow' ? 'shadow' : 'show';
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const ev = state.modelScores;
  const load = () => get('/api/model-scores').then(setData).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, [mode, use, JSON.stringify(st.layers || null), ev?.lastTry, ev?.openrouter?.fetchedAt, ev?.arena?.fetchedAt, state.catalog?.at]);
  const save = (b) => put('/api/settings', b).catch((e) => toast(e.message, 'error'));
  const fetchNow = async () => {
    setBusy(true);
    try { const r = await post('/api/model-scores/refresh', {}); if (r.waited) toast(t('방금 받았어. 잠깐 뒤에 다시 눌러 줘.'), 'warn'); await load(); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const accept = async () => {
    const sug = data?.suggestion;
    if (!sug?.changes?.length || !confirm(t('층 표를 제안대로 바꿀까? 자동 라우팅이 바로 이 표를 써.'))) return;
    try { await put('/api/settings', { layers: sug.layers }); toast(t('층 표를 바꿨어.'), 'ok'); } catch (e) { toast(e.message, 'error'); }
  };
  const when = (ms) => new Date(ms).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const src = (x, name) => {
    if (!x) return null;
    if (x.error) return html`<div class="hint" style="color:var(--warn)" data-src=${name}>${name}: ${x.fetchedAt ? t('받지 못했어. 지난 자료({when})를 그대로 써.', { when: when(x.fetchedAt) }) : t('받지 못했어. 다음에 다시 해 볼게.')} (${errText(x.error)})</div>`;
    return x.fetchedAt ? html`<div class="hint" data-src=${name}>${name}: ${t('마지막으로 받은 때: {when}', { when: when(x.fetchedAt) })} · ${t('{n}개', { n: x.count })}${x.stale ? ` · ⚠ ${t('14일 넘은 자료라 제안에는 안 써.')}` : ''}</div>` : null;
  };
  const rows = data?.rows || [];
  const arenaCell = (a) => (a ? html`<span title=${a.name}>${a.rating}${a.rank ? ` (#${a.rank})` : ''}${a.effort ? ` · ${EFFORT_LABEL[a.effort] || a.effort}` : ''}</span>` : html`<span class="muted">${t('모름')}</span>`);
  const sug = data?.suggestion;
  const WHY = { 'tie-cheaper': t('점수가 통계상 비기고 더 싸'), better: t('점수가 더 높고 값은 같거나 싸') };
  const stats = data?.stats;
  const shown = mode !== 'off';
  return html`<div class="card model-scores" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
    <div style="flex:1;min-width:240px"><b>📈 ${t('공개 모델 점수·가격')}</b>
      <div class="hint" id="bench-hint">${t('켜면 OpenRouter 의 모델 목록·가격과 LMArena 순위표(허깅페이스)를 받아, 모델 옆 표시와 층 표 제안에만 써. 받기만 하고 보내는 건 없어(요청에 키·쿠키를 안 붙여). 다만 받을 때 이 PC 의 IP 주소와 시각은 상대에게 남아. 프롬프트에는 넣지 않고, 제안을 받아들이기 전까지는 자동 라우팅을 바꾸지 않아. 기본은 꺼짐.')}</div></div>
    <select class="select sm" value=${mode} aria-label=${t('공개 모델 점수·가격 받기')} aria-describedby="bench-hint" onChange=${(e) => save({ benchFetch: e.target.value })}>
      <option value="off">${t('끄기(받지 않음)')}</option><option value="key">${t('OpenRouter 키가 있을 때만')}</option><option value="daily">${t('하루 한 번 받기')}</option></select>
    ${shown && html`<div style="width:100%" class="bench-body">
      <div class="hint bench-source">${t('출처: 순위는 LMArena 순위표 데이터셋(CC BY 4.0, 허깅페이스), 가격·점수는 OpenRouter 모델 목록. OpenRouter 약관이 앱이 자동으로 받아 가는 걸 허락하는지는 분명하지 않아(결정 0053).')}</div>
      <div class="hint">${mode === 'key' ? t('키가 있을 때만: 바깥 접속을 늘리지 않고, OpenRouter 키로 이미 받는 모델 목록에서 가격·점수만 남겨. 순위표는 받지 않아.') : t('하루 한 번: 앱을 켤 때와 마지막 시도에서 24시간이 지났을 때 openrouter.ai 와 datasets-server.huggingface.co 에서 받아.')} ${t('가격은 API 값이야. 구독 한도가 같은 비율로 줄어든다는 근거는 없어.')}</div>
      ${src(data?.openrouter, 'OpenRouter')}${src(data?.arena, 'LMArena')}
      ${data && !data.openrouter?.fetchedAt && !data.arena?.fetchedAt && !data.openrouter?.error && !data.arena?.error && html`<div class="hint">${t('아직 받은 자료가 없어.')}</div>`}
      <div class="row wrap" style="gap:8px;margin-top:6px;align-items:center">
        ${mode === 'daily' && html`<button class="btn sm" disabled=${busy} onClick=${fetchNow}>${busy ? html`<span class="spin"></span>` : html`<${Icon} name="refresh" />`} ${t('지금 받기')}</button>`}
        <label class="row small" style="gap:6px">${t('라우팅과 견주기')}
          <select class="select sm" value=${use} aria-describedby="bench-use-hint" onChange=${(e) => save({ benchUse: e.target.value })}>
            <option value="show">${t('표시만')}</option><option value="shadow">${t('기록만 비교')}</option></select></label>
      </div>
      <div class="hint" id="bench-use-hint">${t('기록만 비교: 자동 라우팅은 그대로 두고, 제안을 받아들였다면 어떤 모델이었을지만 배정 기록에 남겨(층 표가 저장돼 있을 때만).')}</div>
      ${stats?.seen > 0 && html`<div class="hint bench-stats">${t('기록만 비교로 본 자동 배정 {n}번 중 제안대로였다면 다른 모델·노력이었을 {m}번 · {since}부터', { n: stats.seen, m: stats.differ || 0, since: stats.since || '' })}</div>`}
    </div>`}
    ${shown && rows.length > 0 && html`<div style="width:100%;overflow-x:auto"><table class="bench-table small" style="width:100%;border-collapse:collapse">
      <thead><tr><th style="text-align:left">AI</th><th style="text-align:left">${t('모델')}</th><th style="text-align:left">${t('맞춘 이름')}</th><th style="text-align:left">${t('100만 토큰당 입력/출력')}</th><th style="text-align:left">${t('같은 AI 안 값')}</th><th style="text-align:left">${t('순위표 전체')}</th><th style="text-align:left">${t('순위표 코딩')}</th><th style="text-align:left">${t('내 사용')}</th></tr></thead>
      <tbody>${rows.map((r) => html`<tr key=${`${r.provider}|${r.model}`}>
        <td>${PROVIDER_SHORT[r.provider] || r.provider}</td><td>${r.label}</td>
        <td class="mono">${[r.price?.id, r.arena?.overall?.name || r.arena?.coding?.name].filter(Boolean).join(' · ') || html`<span class="muted">${t('모름')}</span>`}</td>
        <td>${r.price ? `${money(r.price.prompt)} / ${money(r.price.completion)}` : html`<span class="muted">${t('모름')}</span>`}</td>
        <td>${r.price?.ratio == null ? html`<span class="muted">${t('모름')}</span>` : `×${r.price.ratio}`}</td>
        <td>${arenaCell(r.arena?.overall)}</td><td>${arenaCell(r.arena?.coding)}</td>
        <td>${r.mine ? `${t('{n}번 · 호출당 {k}', { n: r.mine.calls, k: fmtTok(r.mine.perCall) })}${r.mine.small ? ` ${t('(표본 적음)')}` : ''}` : html`<span class="muted">${t('기록 없음')}</span>`}</td>
      </tr>`)}</tbody></table>
      <div class="hint">${t('맞춘 이름: 이름을 정리해 정확히 같은 것만 짝지어(비슷한 이름은 짐작하지 않아). 순위표 점수 옆 노력은 순위표 이름의 괄호야. 내 사용: 이 앱이 그 모델로 돌린 호출 수와 호출당 사용량 토큰(사용량 화면과 같은 셈)이고, 이 기능을 넣은 뒤부터 세. 한도 % 로는 아직 바꾸지 못해.')}</div></div>`}
    ${shown && sug && html`<div style="width:100%" class="bench-suggest"><b>💡 ${t('가성비 제안')}</b>
      ${sug.from === 'suggested' && html`<div class="hint">${t('저장된 층 표가 없어서 제안 값 표에서 시작했어. 받아들이면 표가 저장돼.')}</div>`}
      ${sug.changes.length ? html`<ul class="small" style="margin:4px 0 6px 18px">${sug.changes.map((c) => { const w = { layer: c.layer, ai: PROVIDER_SHORT[c.provider] || c.provider, from: `${c.from.label} ${c.from.rating}`, to: `${c.to.label} ${c.to.rating}`, why: WHY[c.why] || c.why, r: c.ratio };
          return html`<li key=${`${c.layerId}|${c.provider}`}>${c.ratio == null ? t('{layer} 층 · {ai}: {from} → {to} ({why}, 지금 모델이 무료라 값 비율 없음)', w) : t('{layer} 층 · {ai}: {from} → {to} ({why}, 값 ×{r})', w)}</li>`; })}</ul>
        <button class="btn sm primary" onClick=${accept}>${t('층 표에 받아들이기')}</button>`
      : html`<div class="hint">${t('지금 자료로는 바꿀 제안이 없어.')}</div>`}
    </div>`}
  </div>`;
}
