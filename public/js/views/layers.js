// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 층 표 편집(결정 0046): 팀 배치 화면 맨 아래 카드. 층마다 이름·하는 일 한 줄·맡는 역할 종류·AI 별 모델과 노력.
// 저장된 표가 없으면 서버의 제안 값(조사 / 정리·작업 / 코딩·고급)을 채워 보여 주기만 하고, 사용자가 저장해야 쓰인다(자동 라우팅을 몰래 바꾸지 않는다).
// 모델 목록에 없는 모델은 "목록에 없음"으로 보여 주기만 하고 막지 않는다(자동 라우팅은 그 칸을 건너뛴다)
import { useEffect, useState } from 'preact/hooks';
import { html, Icon, EFFORT_LABEL, PROVIDER_SHORT } from '../ui.js';
import { state, toast } from '../state.js';
import { get, put } from '../api.js';
import { t } from '../i18n/index.js';
import { LAYER_KINDS, LAYER_MAX, kindName } from '../layers.js';
import { loadCatalog, modelOptions, effortOptions } from './routing.js';

const newLayer = () => ({ id: `ly-${Math.random().toString(36).slice(2, 10)}`, name: '', desc: '', kinds: [], picks: {} });
const same = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

export function LayersCard() {
  const saved = state.settings.layers || null;
  const [rows, setRows] = useState(() => (saved ? structuredClone(saved) : null));
  const [suggested, setSuggested] = useState(false); // 지금 보이는 표가 저장 안 한 제안 값인가
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadCatalog().catch(() => {}); }, []);
  // 저장된 표가 없으면 제안 값을 받아 채운다(저장하지 않는다)
  const suggest = async () => {
    try { const r = await get('/api/layers/suggest'); setRows(r.layers || []); setSuggested(true); } catch (e) { toast(e.message, 'error'); }
  };
  useEffect(() => { if (!saved && !rows) suggest(); }, []);
  const ready = (state.catalog?.providers || state.providers).filter((p) => p.loggedIn && !p.caps?.direct);
  if (!rows) return html`<div class="section">🧱 ${t('층')}</div><div class="small muted">${t('불러오는 중…')}</div>`;

  const dirty = !same(rows, saved);
  const edit = (i, patch) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= rows.length) return; const next = [...rows]; [next[i], next[j]] = [next[j], next[i]]; setRows(next); };
  const toggleKind = (i, k) => edit(i, { kinds: rows[i].kinds.includes(k) ? rows[i].kinds.filter((x) => x !== k) : [...rows[i].kinds, k] });
  const setPick = (i, pid, patch) => {
    const cur = rows[i].picks?.[pid] || { model: '', effort: '' };
    edit(i, { picks: { ...rows[i].picks, [pid]: { ...cur, ...patch } } });
  };
  const save = async () => {
    if (busy) return;
    if (rows.some((r) => !r.name.trim())) { toast(t('층마다 이름이 있어야 해.'), 'error'); return; }
    setBusy(true);
    try {
      const s = await put('/api/settings', { layers: rows });
      setRows(s.layers ? structuredClone(s.layers) : []);
      setSuggested(false);
      toast(t('층 표를 저장했어.'), 'ok');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const clear = async () => {
    if (busy || !confirm(t('층 표를 지울까? 자동 라우팅은 지금까지처럼 모델 이름으로 골라. 에이전트에 고른 층은 남지만 쓰이지 않아.'))) return;
    setBusy(true);
    try { await put('/api/settings', { layers: null }); setRows(null); await suggest(); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  // 같은 역할 종류를 둘 이상의 층이 맡으면 위 층을 쓴다
  const owner = {};
  rows.forEach((r, i) => r.kinds.forEach((k) => { if (owner[k] === undefined) owner[k] = i; }));
  const missing = LAYER_KINDS.filter((k) => owner[k] === undefined);
  return html`<div class="section">🧱 ${t('층')}</div>
    <div class="card layers-card" role="group" aria-label=${t('층 표')}>
      <div class="small muted">${t('일의 층마다 맡는 역할 종류와 AI별 모델·노력을 정해. 자동 라우팅과 새 에이전트·팀 편성 제안이 이 표를 먼저 봐. 위가 가벼운 층이야(경제 프로필은 한 층 위, 최고는 한 층 아래를 써). 층 수는 정해져 있지 않아.')}</div>
      ${suggested && html`<div class="notice" role="status">${t('저장된 표가 없어서 제안 값을 채웠어. 고쳐서 저장해야 쓰여.')}</div>`}
      ${rows.map((r, i) => html`<div class="layer-row" role="group" key=${r.id} aria-label=${t('{n}번째 층', { n: i + 1 })}>
        <div class="row" style="gap:6px;align-items:center">
          <span class="chip" aria-hidden="true">${i + 1}</span>
          <input class="input" style="max-width:180px" value=${r.name} maxlength="30" aria-label=${t('층 이름')} placeholder=${t('층 이름')} onInput=${(e) => edit(i, { name: e.target.value })} />
          <input class="input grow" value=${r.desc} maxlength="120" aria-label=${t('하는 일 한 줄')} placeholder=${t('하는 일 한 줄')} onInput=${(e) => edit(i, { desc: e.target.value })} />
          <button class="btn ghost sm" disabled=${i === 0} aria-label=${t('{name} 위로', { name: r.name || i + 1 })} onClick=${() => move(i, -1)}>▲</button>
          <button class="btn ghost sm" disabled=${i === rows.length - 1} aria-label=${t('{name} 아래로', { name: r.name || i + 1 })} onClick=${() => move(i, 1)}>▼</button>
          <button class="btn ghost sm" aria-label=${t('{name} 빼기', { name: r.name || i + 1 })} onClick=${() => setRows(rows.filter((_, k) => k !== i))}><${Icon} name="x" /></button>
        </div>
        <div class="row wrap small pick" style="gap:4px;margin-top:4px" role="group" aria-label=${t('맡는 역할')}>
          <span class="muted">${t('맡는 역할')}</span>
          ${LAYER_KINDS.map((k) => html`<button type="button" class=${`chip${r.kinds.includes(k) ? ' on' : ''}`} aria-pressed=${r.kinds.includes(k) ? 'true' : 'false'}
            title=${r.kinds.includes(k) && owner[k] !== i ? t('위 층이 이미 맡아서 이 층은 안 써.') : ''} onClick=${() => toggleKind(i, k)}>${kindName(t, k)}${r.kinds.includes(k) && owner[k] !== i ? ' ⚠' : ''}</button>`)}
        </div>
        <div class="layer-picks">
          ${[...new Set([...ready.map((p) => p.id), ...Object.keys(r.picks || {})])].map((pid) => {
            const p = r.picks?.[pid] || { model: '', effort: '' };
            const list = modelOptions(pid, { showLegacy: true });
            const efforts = effortOptions(pid, p.model);
            const off = p.model && state.catalog && !list.some((m) => m.id === p.model);
            const name = state.providers.find((x) => x.id === pid)?.label || PROVIDER_SHORT[pid] || pid;
            return html`<div class="row" style="gap:6px;align-items:center;margin-top:4px">
              <span class="small" style="min-width:90px">${name}</span>
              <input class="input mono" style="max-width:220px" list=${`layer-models-${pid}`} value=${p.model} maxlength="120" aria-label=${t('{ai} 모델', { ai: name })} placeholder=${t('비우면 이 AI는 안 써')} onInput=${(e) => setPick(i, pid, { model: e.target.value })} />
              <datalist id=${`layer-models-${pid}`}>${list.map((m) => html`<option value=${m.id}>${m.label}</option>`)}</datalist>
              <select class="select" style="max-width:130px" value=${p.effort} aria-label=${t('{ai} 노력', { ai: name })} onChange=${(e) => setPick(i, pid, { effort: e.target.value })}>
                <option value="">${t('역할 기본')}</option>
                ${[...new Set([...efforts, ...(p.effort ? [p.effort] : [])])].map((ef) => html`<option value=${ef}>${EFFORT_LABEL[ef] || ef}</option>`)}
              </select>
              ${off && html`<span class="chip warn" title=${t('지금 모델 목록에 없어. 저장은 되지만 자동 라우팅은 이 칸을 건너뛰어.')}>${t('목록에 없음')}</span>`}
            </div>`;
          })}
        </div>
      </div>`)}
      ${missing.length > 0 && rows.length > 0 && html`<div class="small muted">${t('어느 층도 맡지 않은 역할: {kinds}. 이 역할은 지금까지처럼 모델 이름으로 골라.', { kinds: missing.map((k) => kindName(t, k)).join(', ') })}</div>`}
      <div class="hire-acts">
        <button class="btn sm" disabled=${busy || rows.length >= LAYER_MAX} onClick=${() => setRows([...rows, newLayer()])}><${Icon} name="plus" /> ${t('층 더하기')}</button>
        <span class="grow"></span>
        ${!suggested && html`<button class="btn ghost sm" disabled=${busy} onClick=${suggest}>${t('제안 값으로 채우기')}</button>`}
        ${saved && html`<button class="btn ghost sm" disabled=${busy} onClick=${clear}>${t('표 지우기')}</button>`}
        <button class="btn primary sm" disabled=${busy || (!dirty && !suggested) || !rows.length} onClick=${save}>${t('저장')}</button>
      </div>
    </div>`;
}
