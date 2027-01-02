// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 관리 화면: 에이전트(라우팅: 모델·노력·권한), 팀 배치(파이프라인), 커넥터(MCP), 스킬, 플러그인
import { useEffect, useRef, useState } from 'preact/hooks';
import { html, Icon, Modal, Toggle, Avatar, ProviderChip, PERM_LABEL, EFFORT_LABEL, PROVIDER_SHORT, providerColor, officeMod, agentModelText, imageFileToDataURL, radioKeyDown, radioTab } from '../ui.js';
import { onActivate } from '../a11y.js';
import { state, changed, toast, agentById, providerById } from '../state.js';
import { get, post, put, del } from '../api.js';
import { RoutingFields } from './routing.js';
import { SkillPicker, SOURCE_LABEL, skillDesc } from './skillpick.js';
import { t, locale } from '../i18n/index.js';
import { RoleNotes, DraftChip } from './rolenotes.js';
import { BrowserSwitch } from './browser.js';
import { rolePreset, presetChanges, presetName, presetDesc, cardKindName, permRank, webScope, webScopeName, ROLE_LIST } from '../role-presets.js';
import { agentLayer } from '../layers.js';
import { LayersCard } from './layers.js';
import { isOut, setOut } from '../village-out.js';

// 층 칩(결정 0046): 고른 층은 그대로, 고르지 않았으면 역할·모델로 추정한 층(추정 표시)
function LayerChip({ a }) {
  const x = agentLayer(a, state.settings.layers);
  return x ? html`<span class="chip" title=${x.guess ? t('층을 고르지 않아서 역할·모델로 추정했어') : ''}>${t('{name} 층', { name: x.layer.name })}${x.guess ? ` (${t('추정')})` : ''}</span>` : '';
}

const SKIN_TONES = ['#f6d5bd', '#f2c9a6', '#e3b38f', '#d9a77f', '#c98f68', '#a8714f', '#7a4e33'];
const HAIR = ['#1d1d24', '#3a2a1e', '#5a3825', '#8a5a3b', '#b04a2f', '#d8b26a', '#9aa3ad', '#e9e4dc', '#4f46e5', '#db2777'];
const OUTFIT = ['#3b82f6', '#10a37f', '#d97757', '#8b5cf6', '#f97316', '#0ea5e9', '#22c55e', '#ef4444', '#334155', '#eab308', '#ec4899', '#64748b'];
const STYLES = () => [['short', t('짧은 머리')], ['bob', t('단발')], ['long', t('긴 머리')], ['spiky', t('삐죽 머리')], ['ponytail', t('포니테일')]];
const ACCS = () => [['none', t('없음')], ['glasses', t('안경')], ['headset', t('헤드셋')]];
const KINDS = () => [['person', t('사람')], ['creature', t('크리처')], ['image', t('내 그림')]];
const SPECIES = () => [['puff', t('뭉게 머리')], ['ears', t('긴 귀')], ['horn', t('작은 뿔')]];
const EMOJIS = ['🤖', '🔎', '🗂️', '🧠', '🛠️', '✍️', '🎨', '📊', '🧪', '🛡️', '📣', '🧭', '🔁'];

// 이 AI 들에서는 "자동 판단"이 전부 허용과 같다: ACP 에이전트는 권한 요청을 전부 수락하고(server/providers/acp.js 의 allowed), Gemini CLI 는 yolo 로 돈다(server/providers/gemini.js 의 approval)
const AUTO_ALLOWS_ALL = ['acp', 'gemini'];

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function PageHead({ title, desc, children }) {
  return html`<div class="page-head"><div><h1>${title}</h1>${desc && html`<p>${desc}</p>`}</div><span class="grow"></span>${children}</div>`;
}

// ── 에이전트 ──
export function AgentsPage() {
  // 세션 화면 등 다른 곳에서 여는 편집 창(state.ui.editAgent)은 앱 뼈대(main.js)가 어느 화면에서든 띄운다
  const [edit, setEdit] = useState(null);
  const groups = {};
  for (const a of state.agents) (groups[a.provider] ||= []).push(a);
  return html`<div class="page"><div class="page-inner">
    <${PageHead} title=${t('에이전트')} desc=${t("AI마다 모델·노력(effort)·권한·스킬·커넥터를 따로 정해 '직원'을 만들어. 팀 배치에서 순서대로 일을 넘겨받아.")}>
      <button class="btn primary" onClick=${() => setEdit({})}><${Icon} name="plus" /> ${t('새 에이전트')}</button>
    </${PageHead}>
    <div class="cards">
      ${state.agents.map((a) => html`<div class="gcard" role="button" tabindex="0" onClick=${() => setEdit(a)} onKeyDown=${onActivate(() => setEdit(a))}>
        <div class="hd"><${Avatar} agent=${a} size=${44} /><div style="min-width:0"><div class="nm">${a.emoji} ${a.name} <${DraftChip} agent=${a} /></div><div class="small muted">${a.role || t('역할 없음')}</div></div></div>
        <div class="tags">${a.routing === 'auto' ? html`<span class="chip accent">${agentModelText(a)}</span>` : html`<${ProviderChip} id=${a.provider} /><span class="chip mono">${a.model || t('기본 모델')}</span>${a.effort && html`<span class="chip accent">${EFFORT_LABEL[a.effort] || a.effort}</span>`}`}<span class="chip">${PERM_LABEL[a.permission]?.[0] || a.permission}</span><${LayerChip} a=${a} /></div>
        <div class="desc">${a.systemPrompt || ''}</div>
        ${(a.skills?.length || a.connectors?.length) ? html`<div class="small muted">${t('스킬 {s} · 커넥터 {c}', { s: a.skills?.length || 0, c: a.connectors?.length || 0 })}</div>` : ''}
      </div>`)}
      <div class="gcard add" role="button" tabindex="0" onClick=${() => setEdit({})} onKeyDown=${onActivate(() => setEdit({}))}><${Icon} name="plus" size=${22} />${t('새 에이전트')}</div>
    </div>
    ${edit && html`<${AgentEditor} agent=${edit} onClose=${() => setEdit(null)} />`}
  </div></div>`;
}

// 아바타 색 견본: 하나만 고르는 단추 묶음(화살표로 옆 색을 고른다). 칸 이름은 "색 n", 색 코드는 마우스를 올리면
function Swatches({ label, colors, value, onPick }) {
  return html`<div class="swatches" role="radiogroup" aria-label=${label}>${colors.map((c, i) => html`<button type="button" class=${`sw${value === c ? ' on' : ''}`} style=${`background:${c}`} role="radio" aria-checked=${value === c ? 'true' : 'false'} aria-label=${t('색 {n}', { n: i + 1 })} title=${c} tabindex=${radioTab(colors, value, c)} onClick=${() => onPick(c)} onKeyDown=${(e) => radioKeyDown(e, colors, value, onPick)}></button>`)}</div>`;
}

export function AgentEditor({ agent, onClose, focusNotes = false }) {
  const isNew = !agent.id;
  const [a, setA] = useState(() => ({
    name: '', role: '', emoji: '🤖', provider: 'claude', model: 'opus', effort: 'high', routing: 'auto', routingProfile: 'balanced', permission: 'default', systemPrompt: '', skills: [], connectors: [], light: false, apiProfile: '',
    avatar: { skin: SKIN_TONES[1], hair: HAIR[0], hairStyle: 'short', outfit: OUTFIT[Math.floor(Math.random() * OUTFIT.length)], accessory: 'none' },
    ...structuredClone(agent),
  }));
  const prov = providerById(a.provider);
  const set = (k, v) => setA((x) => ({ ...x, [k]: v }));
  const setAv = (k, v) => setA((x) => ({ ...x, avatar: { ...x.avatar, [k]: v } }));
  const setMany = (patch) => setA((x) => ({ ...x, ...patch }));

  // 새 에이전트: 역할을 고르면 역할 틀(결정 0043)이 권한을 채우고, 조사 틀이면 조사 스킬도 기본으로 켠다. 사용자가 스킬·권한을 직접 고른 뒤에는 그것은 건드리지 않는다
  const [auto, setAuto] = useState([]); // 기본으로 켜 준 스킬 id
  const [touched, setTouched] = useState(false);
  const [permTouched, setPermTouched] = useState(false);
  const [autoPerm, setAutoPerm] = useState(false); // 역할 틀이 권한을 기본이 아닌 값으로 바꿔 줬는가(역할이 바뀌면 그 틀의 값이나 기본으로 되돌린다)
  const setPerm = (v) => { setPermTouched(true); setAutoPerm(false); set('permission', v); };
  const preset = rolePreset(a.role);
  useEffect(() => {
    if (!isNew || (touched && permTouched)) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      get(`/api/skill-defaults?role=${encodeURIComponent(a.role || '')}&provider=${encodeURIComponent(a.provider || '')}`).then((d) => {
        if (!live) return;
        if (!touched) {
          const want = d.skills || [];
          setA((x) => ({ ...x, skills: [...x.skills.filter((id) => !auto.includes(id)), ...want.filter((id) => !x.skills.includes(id) || auto.includes(id))] }));
          setAuto(want);
        }
        if (!permTouched) {
          // 권한은 역할 틀의 값(조사 틀의 "자동 판단"은 좁은 판정, 조사·리서치 낱말만). 틀이 없는 역할은 기본
          const want = rolePreset(a.role)?.permission || 'default';
          set('permission', want);
          setAutoPerm(want !== 'default');
        }
      }).catch(() => {});
    }, 350); // 역할을 치는 동안 매 글자마다 묻지 않게
    return () => { live = false; clearTimeout(timer); };
  }, [a.role, a.provider, touched, permTouched]);

  // 자동 라우팅이면 이 역할에 고를 수 있는 AI 계열을 받아 둔다(자동 판단이 전부 허용과 같아지는 AI 가 후보에 있으면 경고한다)
  const [route, setRoute] = useState([]);
  useEffect(() => {
    if (a.routing !== 'auto') return undefined;
    let live = true;
    const timer = setTimeout(() => {
      get(`/api/skill-defaults?role=${encodeURIComponent(a.role || '')}`).then((d) => { if (live) setRoute(d.route || []); }).catch(() => {});
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [a.role, a.routing]);
  // 그 권한이면 "자동 판단"이 전부 허용과 같아지는 AI(자동 라우팅이면 후보 중에서). 틀이 권한을 올릴 때 묻는 창에도 같은 줄을 붙인다
  const allowAllFor = (perm) => (perm !== 'auto' ? [] : a.routing === 'auto' ? route.filter((id) => AUTO_ALLOWS_ALL.includes(id)) : AUTO_ALLOWS_ALL.includes(a.provider) ? [a.provider] : []);
  const allowAll = allowAllFor(a.permission);
  const allowAllNames = allowAll.map((id) => providerById(id)?.label || id).join(' · ');
  const allowAllLine = (perm) => { const ids = allowAllFor(perm); return ids.length ? `\n${t('그리고 {ai} 에서는 자동 판단이 전부 허용과 같아(명령 실행·파일 수정을 묻지 않고 허락해).', { ai: ids.map((id) => providerById(id)?.label || id).join(' · ') })}` : ''; };

  // 새 대화마다 보내는 고정 글(결정 0026): 서버가 지금 고친 값으로 센 시스템 지시 글자 수와 스킬 본문 몫(화면은 스킬 본문을 받지 않는다)
  const [fixed, setFixed] = useState(null);
  const skillKey = (a.skills || []).join(',');
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      post('/api/agents/fixed-text', { id: a.id, name: a.name, role: a.role, systemPrompt: a.systemPrompt, skills: a.skills, skillPins: a.skillPins || [], provider: a.provider, permission: a.permission, model: a.model, skillsInline: a.skillsInline === true })
        .then((r) => { if (live) setFixed(r); }).catch(() => {});
    }, 400); // 지시를 치는 동안 매 글자마다 묻지 않게
    return () => { live = false; clearTimeout(timer); };
  }, [a.name, a.role, a.systemPrompt, a.provider, a.permission, a.model, a.skillsInline, skillKey, (a.skillPins || []).join(',')]);
  const num = (n) => Number(n || 0).toLocaleString(locale());

  // 역할 노트에서 저장 안 한 것(RoleNotes 가 알려 준다): 고쳐 둔 하는 일 목록, 더하기 칸·고치던 항목의 글
  const notesLeft = useRef({ tasks: null, text: false });
  const DROP_NOTES = () => t('역할 노트에 저장하지 않은 글이 있어. 버리고 닫을까?');
  // 취소·Esc·바깥 클릭·닫기 단추: 저장 안 한 노트 글이 있으면 버릴지 묻는다
  const close = () => {
    const u = notesLeft.current;
    if ((u.tasks || u.text) && !confirm(DROP_NOTES())) return;
    onClose();
  };
  // 저장하고 닫기 전에: 고쳐 둔 하는 일은 같이 저장하고(실패하면 닫지 않는다), 저장하지 않은 항목 글은 버릴지 묻는다
  const flushNotes = async () => {
    const u = notesLeft.current;
    if (u.text && !confirm(DROP_NOTES())) return false;
    if (isNew || !u.tasks) return true;
    try { await put(`/api/agents/${a.id}/notes/role`, { tasks: u.tasks }); return true; } catch (e) { toast(t('역할 노트의 하는 일을 저장하지 못했어: {msg}', { msg: e.message }), 'error'); return false; }
  };
  // 역할 틀이 새 에이전트의 권한을 기본보다 올렸으면 만들기 전에 무엇이 올라가는지 보이고 묻는다(사용자가 권한을 직접 골랐으면 묻지 않는다)
  const raisedByPreset = isNew && autoPerm && !permTouched && permRank(a.permission) > permRank('default');
  const okRaise = () => !raisedByPreset || confirm(t('역할 틀이 권한을 "{from}"에서 "{to}"(으)로 올렸어: {desc}. 이대로 만들까?', { from: PERM_LABEL.default[0], to: PERM_LABEL[a.permission]?.[0] || a.permission, desc: PERM_LABEL[a.permission]?.[1] || '' }) + allowAllLine(a.permission));
  // 이미 있는 에이전트: "틀 적용"을 눌렀을 때만 편집 칸을 틀 값으로 바꾼다(저장해야 반영). 권한이 올라가면 무엇이 올라가는지 보이고 묻는다. 이미 켠 스킬은 빼지 않는다
  const applyPreset = async () => {
    const p = rolePreset(a.role);
    if (!p) return;
    let skills = [];
    if (p.skills === 'research') {
      try { skills = (await get(`/api/skill-defaults?role=${encodeURIComponent(a.role || '')}&provider=${encodeURIComponent(a.provider || '')}`)).skills || []; } catch (e) { toast(e.message, 'error'); return; }
    }
    const ch = presetChanges(a, p, skills);
    if (!ch.permission && !ch.skills.length) { toast(t('이미 역할 틀과 같아.'), 'ok'); return; }
    if (ch.permission?.up && !confirm(t('역할 틀을 적용하면 권한이 "{from}"에서 "{to}"(으)로 올라가: {desc}. 적용할까?', { from: PERM_LABEL[ch.permission.from]?.[0] || ch.permission.from, to: PERM_LABEL[ch.permission.to]?.[0] || ch.permission.to, desc: PERM_LABEL[ch.permission.to]?.[1] || '' }) + allowAllLine(ch.permission.to))) return;
    if (ch.permission) { setPermTouched(true); setAutoPerm(false); }
    if (ch.skills.length) setTouched(true);
    setA((x) => ({ ...x, permission: ch.permission ? ch.permission.to : x.permission, skills: [...(x.skills || []), ...ch.skills.filter((id) => !(x.skills || []).includes(id))] }));
    // 더한 스킬은 이름으로 알린다(같은 이름의 스킬이 여러 출처에 있어도 이 id 의 것)
    const names = ch.skills.map((id) => state.skills.find((k) => k.id === id)?.name || id);
    toast(names.length ? t('역할 틀을 적용했어. 더한 스킬: {names}. 저장해야 반영돼.', { names: names.join(', ') }) : t('역할 틀을 적용했어. 저장해야 반영돼.'), 'ok');
  };
  const save = async () => {
    if (!okRaise()) return;
    if (!await flushNotes()) return;
    try {
      if (isNew) await post('/api/agents', a); else await put(`/api/agents/${a.id}`, a);
      toast(isNew ? t('에이전트를 만들었어') : t('저장했어'), 'ok');
      onClose();
    } catch (e) { toast(e.message, 'error'); }
  };
  // 위쪽 "역할 노트로" 단추: 맨 아래의 역할 노트 부분으로 옮기고 그 제목에 초점을 둔다
  const toNotes = () => {
    const el = document.getElementById(`rn-h-${agent.id}`);
    el?.scrollIntoView?.({ block: 'start' });
    el?.focus({ preventScroll: true });
  };
  const remove = async () => {
    if (!confirm(t("'{name}' 에이전트를 삭제할까? 팀 배치에서도 빠져.", { name: a.name }))) return;
    try { await del(`/api/agents/${a.id}`); toast(t('삭제했어'), 'ok'); onClose(); } catch (e) { toast(e.message, 'error'); }
  };
  const tryIt = async () => {
    if (!okRaise()) return;
    if (!await flushNotes()) return;
    try {
      let id = a.id;
      if (isNew) id = (await post('/api/agents', a)).id; else await put(`/api/agents/${a.id}`, a);
      const s = await post('/api/sessions', { teamId: null, agentId: id, title: t('{name} 테스트', { name: a.name }) });
      onClose();
      state.route = { view: 'session', id: s.id };
      (await import('../state.js')).go('session', s.id);
    } catch (e) { toast(e.message, 'error'); }
  };
  const avatarSvg = officeMod.m?.renderAvatarSVG;
  const profiles = state.settings.apiProfiles || [];
  const kind = ['creature', 'image'].includes(a.avatar.kind) ? a.avatar.kind : 'person';
  const pickImage = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const { image, pixel } = await imageFileToDataURL(f);
      setA((x) => ({ ...x, avatar: { ...x.avatar, kind: 'image', image, pixel } }));
    } catch (er) { toast(er.message, 'error'); }
  };

  return html`<${Modal} title=${isNew ? t('새 에이전트') : t('에이전트 편집 — {name}', { name: agent.name })} onClose=${close} size="wide" foot=${html`
    ${!isNew && html`<button class="btn danger" onClick=${remove}><${Icon} name="trash" /> ${t('삭제')}</button>`}
    <span class="grow" style="flex:1"></span>
    <button class="btn" onClick=${tryIt} title=${t('저장하고 이 에이전트와 새 세션 열기')}><${Icon} name="msg" /> ${t('저장 후 대화해보기')}</button>
    <button class="btn" onClick=${close}>${t('취소')}</button>
    <button class="btn primary" disabled=${!a.name.trim()} onClick=${save}>${isNew ? t('만들기') : t('저장')}</button>`}>
    ${!isNew && html`<div class="row" style="gap:8px;margin-bottom:10px;align-items:flex-start">
      <div class="small muted grow">${t('에이전트는 모든 세션이 같이 써. 여기서 바꾸면 이 에이전트를 쓰는 다른 세션에도 적용돼.')}</div>
      <button type="button" class="btn sm" style="flex:none" onClick=${toNotes}>📒 ${t('역할 노트로')}</button>
    </div>`}
    <div class="agent-edit-grid">
      <div>
        <div class="grid3">
          <div class="field"><label>${t('이름')}</label><input class="input" value=${a.name} onInput=${(e) => set('name', e.target.value)} placeholder=${t('예: 빌더')} /></div>
          <div class="field"><label>${t('역할')}</label><input class="input" value=${a.role} onInput=${(e) => set('role', e.target.value)} placeholder=${t('예: 조사 / 정리 / 분석 / 빌드')} list="roles" />
            <datalist id="roles">${ROLE_LIST.map((r) => html`<option value=${t(r)} />`)}</datalist></div>
          <div class="field"><label>${t('이모지')}</label><select class="select" value=${a.emoji} onChange=${(e) => set('emoji', e.target.value)}>${[...new Set([a.emoji, ...EMOJIS].filter(Boolean))].map((x) => html`<option value=${x}>${x}</option>`)}</select></div>
        </div>
        ${preset && html`<div class="field role-preset" role="group" aria-label=${t('역할 틀')}><label>${t('역할 틀')}: ${presetName(t, preset.kind)}</label>
          <div class="small">${presetDesc(t, preset.kind)}</div>
          <div class="hint">${t('틀의 권한: {perm} · 붙는 스킬: {skills} · 웹 검색: {web} · 목표 모드에서 맡는 카드: {cards}', {
            perm: PERM_LABEL[preset.permission]?.[0] || preset.permission,
            skills: preset.skills === 'research' ? t('조사 스킬(이 PC 에 있을 때)') : t('없음'),
            web: webScopeName(t, webScope(a.role, a.permission, state.settings.researchWeb !== false)), // 지금 고른 권한으로 본 실제 범위
            cards: preset.cards.map((k) => cardKindName(t, k)).join(' · '),
          })}</div>
          ${isNew ? html`<div class="hint">${t('역할을 고르면 틀이 권한을 채워. 저장 전에 바꿀 수 있어.')}</div>
            ${raisedByPreset && html`<div class="warnbox" role="note" style="margin-top:4px">⚠ ${t('틀이 권한을 "{from}"에서 "{to}"(으)로 올렸어: {desc}. 만들 때 한 번 더 물어볼게.', { from: PERM_LABEL.default[0], to: PERM_LABEL[a.permission]?.[0] || a.permission, desc: PERM_LABEL[a.permission]?.[1] || '' })}</div>`}`
          : html`<div class="row" style="gap:8px;align-items:center;margin-top:4px"><button type="button" class="btn sm" onClick=${applyPreset}>${t('틀 적용')}</button>
            <span class="hint" style="margin:0">${t('누를 때만 권한·스킬을 틀 값으로 바꿔(이미 켠 스킬은 그대로). 권한이 올라가면 먼저 물어. 저장해야 반영돼.')}</span></div>`}
        </div>`}
        <${RoutingFields} a=${a} set=${set} setMany=${setMany} />
        <div class="field"><label for="agent-tier">${t('등급 (사다리)')}</label>
          <select id="agent-tier" class="select" value=${a.tier ?? ''} onChange=${(e) => set('tier', e.target.value ? Number(e.target.value) : '')}>
            <option value="">${t('없음')}</option>${[1, 2, 3, 4].map((n) => html`<option value=${n}>${t('{n}등급', { n })}</option>`)}
          </select>
          <div class="hint">${t('팀 전체의 난이도 등급이야(1 단순 잡무 ~ 4 가장 어려운 일). 같은 등급에 여러 AI 가 있어도 돼. 사다리 팀에서 막힌 일 카드를 바로 윗 등급에게 넘길지 물을 때 써.')}</div></div>
        ${a.routing !== 'auto' && a.provider === 'openai' && html`<div class="field"><label>${t('API 프로필')}</label>
          <select class="select" value=${a.apiProfile} onChange=${(e) => { const p = profiles.find((x) => x.id === e.target.value); setA((x) => ({ ...x, apiProfile: e.target.value, model: p?.model || x.model })); }}>
            <option value="">${t('(키가 있는 첫 프로필)')}</option>
            ${profiles.map((p) => html`<option value=${p.id}>${p.name}${p.apiKey ? ' ✓' : ''}</option>`)}
          </select><div class="hint">${t('키는 설정 → API 키에서 넣어. OpenRouter로 Hermes·Grok 등 수백 개 모델을 쓸 수 있어.')}</div></div>`}
        ${prov?.caps?.permissions !== false && html`<div class="field"><label>${t('권한')}</label>
          <div class="pick" role="radiogroup" aria-label=${t('권한')}>${Object.entries(PERM_LABEL).map(([k, [l, d]], _i, all) => html`<button type="button" class=${`chip${a.permission === k ? ' on' : ''}`} role="radio" aria-checked=${a.permission === k ? 'true' : 'false'} tabindex=${radioTab(all.map((x) => x[0]), a.permission, k)} title=${d} onClick=${() => setPerm(k)} onKeyDown=${(e) => radioKeyDown(e, all.map((x) => x[0]), a.permission, setPerm)}>${l}</button>`)}</div>
          <div class="hint">${PERM_LABEL[a.permission]?.[1]}</div>
          ${isNew && autoPerm && a.permission === 'auto' && html`<div class="hint">${t('조사 역할이라 권한을 "자동 판단"으로 바꿨어(조사 스킬은 명령을 돌려야 동작해). 저장 전에 바꿀 수 있어. 목표 모드의 조사 차례는 이 권한과 상관없이 그 실행만 읽기 전용으로 돌아.')}</div>`}
          ${webScope(a.role, a.permission, state.settings.researchWeb !== false) === 'all' && (a.routing === 'auto' || a.provider === 'claude' || /^codex(-|$)/.test(a.provider || ''))
            && html`<div class="hint">🌐${t('웹 검색 켜짐: 조사 역할이고 권한이 읽기 전용·기본이라, Claude·Codex 로 도는 보통 실행에서 웹 검색·웹 가져오기를 묻지 않고 써(설정 → 조사 차례 웹 검색).')}</div>`}
          ${a.permission === 'full' && html`<div class="warnbox" style="margin-top:6px">⚠ ${t('전부 허용은 에이전트가 승인 없이 명령을 실행하고 파일을 바꿔. 믿을 수 있는 작업 폴더에서만 써.')}</div>`}
          ${allowAll.length > 0 && html`<div class="warnbox" role="note" style="margin-top:6px">⚠ ${a.routing === 'auto'
            ? t('자동 라우팅 후보에 {ai} 가 있어. 그 AI 가 맡으면 자동 판단은 전부 허용과 같아(도구 요청을 묻지 않고 모두 허락해서 명령 실행·파일 수정이 승인 없이 돼). 믿을 수 있는 작업 폴더에서만 써.', { ai: allowAllNames })
            : t('{ai} 에서는 자동 판단이 전부 허용과 같아(도구 요청을 묻지 않고 모두 허락해서 명령 실행·파일 수정이 승인 없이 돼). 믿을 수 있는 작업 폴더에서만 써.', { ai: allowAllNames })}</div>`}
          ${a.routing !== 'auto' && a.provider === 'acp' && a.model === 'antigravity' && html`<div class="hint">${t('안티그래비티 CLI: 읽기 전용·기본 = 파일 읽기만(폴더 목록은 앱이 붙여 줘), 파일 편집 허용 = 실행 안 함, 자동 판단·전부 허용 = 작업 폴더 밖 파일도 묻지 않고 써.')}</div>`}
          ${a.routing !== 'auto' && a.provider === 'acp' && a.model === 'antigravity' && a.permission === 'edit' && html`<div class="hint">⚠ ${t('안티그래비티 CLI 는 이 권한으로는 실행하지 않아(작업 폴더 밖 파일을 묻지 않고 쓸 수 있어서). 저장은 되지만 실행하면 오류로 끝나.')}</div>`}
        </div>`}
        <div class="field"><label>${t('역할 지침 (시스템 프롬프트)')}</label>
          <textarea class="textarea" style="min-height:110px" value=${a.systemPrompt} onInput=${(e) => set('systemPrompt', e.target.value)} placeholder=${t('이 에이전트가 늘 지킬 규칙·말투·산출물 형식')}></textarea></div>
        <div class="field"><label>${t('스킬 (항상 적용)')} ${a.skills.length > 0 && html`<span class="chip accent">${t('{n}개 선택', { n: a.skills.length })}</span>`}</label>
          <${SkillPicker} agent=${a} onChange=${(ids) => { setTouched(true); set('skills', ids); }} />
          ${isNew && !touched && auto.length > 0 && html`<div class="hint">${['plan', 'default'].includes(a.permission) ? t('조사 역할이라 조사 스킬 {n}개를 기본으로 켰어. 이 스킬은 명령을 실행해야 동작해서, 권한이 "읽기 전용"이나 "기본"이면 쓰지 못해.', { n: auto.length }) : t('조사 역할이라 조사 스킬 {n}개를 기본으로 켰어. 이 스킬은 명령을 실행해야 동작해.', { n: auto.length })}</div>`}
          ${fixed && html`<div class="hint fixed-text" title=${(fixed.skillList || []).map((x) => `${x.name}: ${num(x.chars)}`).join(' · ')}>${t('새 대화마다 보내는 고정 글: {n}자(그중 스킬 {s}자: 본문을 싣는 스킬은 본문, 경로로 주는 스킬은 이름·설명·경로 목록). 이름·역할·지시·역할 노트·스킬을 센 글자 수이지 토큰이 아니야.', { n: num(fixed.chars), s: num(fixed.skills) })}</div>`}
          ${fixed?.heavy && html`<div class="warnbox" role="note" style="margin-top:4px">${t('스킬 {n}자가 새 대화마다 들어가. 자주 안 쓰는 스킬은 빼 두면 덜 보내.', { n: num(fixed.skills) })}</div>`}
          ${fixed?.pick && html`<div class="hint">${t('경로로 주는 스킬이 {n}개라 시스템 지시에는 목록 파일 한 줄만 들어가. 새 대화의 앞머리에는 이번 일 후보(핀 {p}개 + 낱말이 겹치는 스킬 최대 4개)가 최대 {h}자 더 들어가고, 앞머리는 캐시가 안 돼.', { n: fixed.pick.count, p: fixed.pick.pins, h: num(fixed.pick.headMax) })}</div>`}
          ${fixed?.pick /* 서버가 경로로 주는 스킬 수로 정한다(server/skill-pick.js 의 SKILL_TOP, 결정 0054) */ && html`<div class="field" style="margin-top:8px"><label>${t('늘 싣기')}</label>
            <div class="pick" role="group" aria-label=${t('늘 싣기')}>${a.skills.map((id) => { const on = (a.skillPins || []).includes(id); return html`<button type="button" class=${`chip${on ? ' on' : ''}`} aria-pressed=${on ? 'true' : 'false'} onClick=${() => set('skillPins', on ? (a.skillPins || []).filter((x) => x !== id) : [...(a.skillPins || []), id])}>📌 ${state.skills.find((k) => k.id === id)?.name || id}</button>`; })}</div>
            <div class="hint">${t('경로로 주는 스킬이 6개를 넘으면 일마다 요청·카드와 낱말이 겹치는 스킬 4개만 프롬프트 앞머리에 싣고, 나머지는 목록 파일 경로로 줘(겹치는 게 없으면 목록 파일 줄만). 여기서 고른 스킬은 늘 실어.')}</div></div>`}
        </div>
        ${prov?.caps?.connectors && html`<div class="field"><label>${t('커넥터 (MCP 서버)')}</label>
          <div class="pick" role="group" aria-label=${t('커넥터 (MCP 서버)')}>${state.connectors.map((c) => html`<button type="button" class=${`chip${a.connectors.includes(c.id) ? ' on' : ''}`} aria-pressed=${a.connectors.includes(c.id) ? 'true' : 'false'} onClick=${() => set('connectors', a.connectors.includes(c.id) ? a.connectors.filter((x) => x !== c.id) : [...a.connectors, c.id])}><span aria-hidden="true">🔌</span> ${c.name}</button>`)}</div>
          <div class="hint">${state.connectors.length ? t('CLI에 이미 등록된 커넥터는 자동으로 같이 쓰여.') : t('앱 커넥터가 없어 — 커넥터 메뉴에서 추가해. (CLI에 이미 등록된 커넥터는 자동 사용)')}</div></div>`}
        ${['claude', 'codex'].includes(prov?.base || a.provider) && html`<div class="field"><div class="row"><${Toggle} checked=${a.light} title=${t('가벼운 모드')} onChange=${(v) => set('light', v)} /><div><b>${t('가벼운 모드')}</b><div class="hint">${a.provider === 'claude' ? t('CLI의 개인 설정·플러그인·훅·CLAUDE.md를 끄고 실행(--safe-mode). 빠르고 토큰을 덜 써.') : t('로그인·모델 설정은 그대로 두고 플러그인·앱·브라우저·컴퓨터 사용·이미지 생성 등 무거운 기능과 내 Codex 스킬 목록을 빼고 실행. 매번 붙는 설명이 줄어 토큰을 크게 아껴. 이 에이전트에 붙인 스킬은 그대로 써. 스킬 목록은 Codex 0.172.0 이상에서만 빠져.')}</div></div></div></div>`}
        ${(fixed ? fixed.canPath : prov?.caps?.skillRead) && a.skills.length > 0 && html`<div class="field"><div class="row"><${Toggle} checked=${a.skillsInline === true} title=${t('스킬 본문을 그대로 싣기')} onChange=${(v) => set('skillsInline', v)} /><div><b>${t('스킬 본문을 그대로 싣기')}</b><div class="hint">${t('보통은 스킬 이름·설명·파일 경로만 보내고 에이전트가 필요할 때 그 파일을 읽어. 이 에이전트가 파일을 못 읽거나 스킬을 놓치면 켜서 본문을 그대로 실어.')}</div></div></div></div>`}
        <${BrowserSwitch} a=${a} set=${set} />
      </div>
      <div>
        <div class="field"><label>${t('미리보기')}</label>
          <div class="preview-av" dangerouslySetInnerHTML=${{ __html: avatarSvg ? avatarSvg(a.avatar, { size: 96, color: providerColor(a.provider), id: a.id || a.name }) : `<span style="font-size:44px">${escapeHtml(a.emoji)}</span>` }}></div></div>
        ${!isNew && html`<div class="field"><div class="row"><${Toggle} checked=${isOut(agent.id)} title=${t('마을 밖에 두기')} describedBy=${`vo-hint-${agent.id}`} onChange=${(v) => setOut(agent.id, v)} /><div><b aria-hidden="true">${t('마을 밖에 두기')}</b><div class="hint" id=${`vo-hint-${agent.id}`}>${t('쉬는 동안 마을 그림에 안 보이고, 일을 시작하면 문으로 들어와. 누르면 바로 저장돼.')}</div></div></div></div>`}
        <div class="field"><label>${t('모습')}</label>
          <div class="seg">${KINDS().map(([k, l]) => html`<button class=${kind === k ? 'on' : ''} onClick=${() => setA((x) => ({ ...x, avatar: { ...x.avatar, kind: k, ...(k === 'creature' && !x.avatar.species ? { species: 'puff' } : {}) } }))}>${l}</button>`)}</div></div>
        ${kind === 'person' && html`
          <div class="field"><label>${t('피부')}</label><${Swatches} label=${t('피부')} colors=${SKIN_TONES} value=${a.avatar.skin} onPick=${(c) => setAv('skin', c)} /></div>
          <div class="field"><label>${t('머리 색')}</label><${Swatches} label=${t('머리 색')} colors=${HAIR} value=${a.avatar.hair} onPick=${(c) => setAv('hair', c)} /></div>
          <div class="field"><label>${t('머리 모양')}</label><select class="select" value=${a.avatar.hairStyle} onChange=${(e) => setAv('hairStyle', e.target.value)}>${STYLES().map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select></div>`}
        ${kind !== 'image' && html`<div class="field"><label>${kind === 'creature' ? t('몸 색') : t('옷 색')}</label><${Swatches} label=${kind === 'creature' ? t('몸 색') : t('옷 색')} colors=${OUTFIT} value=${a.avatar.outfit} onPick=${(c) => setAv('outfit', c)} /></div>`}
        ${kind === 'person' && html`<div class="field"><label>${t('소품')}</label><select class="select" value=${a.avatar.accessory} onChange=${(e) => setAv('accessory', e.target.value)}>${ACCS().map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select></div>`}
        ${kind === 'creature' && html`<div class="field"><label>${t('생김새')}</label><select class="select" value=${a.avatar.species || 'puff'} onChange=${(e) => setAv('species', e.target.value)}>${SPECIES().map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select></div>`}
        ${kind === 'image' && html`<div class="field"><label>${t('내 그림')}</label>
          <div class="row" style="flex-wrap:wrap;gap:6px">
            <label class="btn sm"><${Icon} name="image" /> ${a.avatar.image ? t('다른 그림') : t('그림 올리기')}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" style="display:none" onChange=${pickImage} /></label>
            ${a.avatar.image && html`<button class="btn sm" onClick=${() => setA((x) => ({ ...x, avatar: { ...x.avatar, image: undefined, pixel: undefined } }))}>${t('지우기')}</button>`}
          </div>
          <div class="hint">${t('투명 배경 PNG를 추천해. 긴 변 256px로 줄여 이 PC에만 저장돼. 작은 도트 그림은 선명하게 확대돼.')}</div></div>`}
      </div>
    </div>
    ${isNew ? html`<div class="section">📒 ${t('역할 노트')}</div><div class="small muted">${t('저장한 뒤에 쓸 수 있어.')}</div>` : html`<${RoleNotes} agentId=${agent.id} focus=${focusNotes} onUnsaved=${(u) => { notesLeft.current = u; }} />`}
  </${Modal}>`;
}

// ── 팀 배치 ──
// 단계 이름은 화면 언어로, 역할(두 번째 값)은 기본 에이전트의 역할과 맞추는 키라 그대로 둔다
const TEMPLATES = () => [
  { name: t('조사→정리→분석→빌드'), stages: [[t('조사'), '조사'], [t('정리'), '정리'], [t('분석'), '분석', true], [t('빌드'), '빌드']] },
  { name: t('기획→구현→검수'), stages: [[t('기획'), '분석'], [t('구현'), '빌드', true], [t('검수'), '분석']] },
  { name: t('설계자/작성자 (aider식)'), stages: [[t('설계'), '분석'], [t('작성'), '빌드']] },
  { name: t('병렬 조사 → 종합'), stages: [[t('병렬 조사'), '조사*'], [t('종합'), '정리']] },
];

export function TeamsPage() {
  const [edit, setEdit] = useState(null);
  const newTeam = () => setEdit({ name: '', description: '', stages: [{ label: t('{n}단계', { n: 1 }), agentIds: [], instruction: '', approve: false }] });
  return html`<div class="page"><div class="page-inner">
    <${PageHead} title=${t('팀 배치')} desc=${t('단계마다 에이전트를 배치해. 한 단계에 여러 명이면 병렬로 일하고, 승인 체크한 단계 뒤엔 사람 확인을 기다려.')}>
      <button class="btn primary" onClick=${() => setEdit({ name: '', description: '', stages: [{ label: t('{n}단계', { n: 1 }), agentIds: [], instruction: '', approve: false }] })}><${Icon} name="plus" /> ${t('새 팀')}</button>
    </${PageHead}>
    <div class="cards">
      ${state.teams.map((tm) => html`<div class="gcard" role="button" tabindex="0" onClick=${() => setEdit(tm)} onKeyDown=${onActivate(() => setEdit(tm))}>
        <div class="nm">👥 ${tm.name}</div>
        <div class="desc">${tm.description}</div>
        <div class="row wrap" style="gap:4px">${tm.stages.map((st, i) => html`${i > 0 && html`<span class="stage-arrow">→</span>`}<span class="stage">${st.label}${st.meeting ? ` · ${t('회의')}` : ''}${st.approve ? ' ✋' : ''}</span>`)}</div>
        <div class="row" style="gap:-6px">${[...new Set(tm.stages.flatMap((s) => s.agentIds))].map((id) => agentById(id)).filter(Boolean).map((a) => html`<span title=${`${a.name} · ${agentModelText(a)}`}><${Avatar} agent=${a} size=${28} /></span>`)}</div>
        ${layerCount(tm)}
      </div>`)}
      <div class="gcard add" role="button" tabindex="0" onClick=${newTeam} onKeyDown=${onActivate(newTeam)}><${Icon} name="plus" size=${22} />${t('새 팀')}</div>
    </div>
    <div class="section">📐 ${t('빠른 템플릿')}</div>
    <div class="row wrap">${TEMPLATES().map((tp) => html`<button class="btn" onClick=${() => setEdit(fromTemplate(tp))}>${tp.name}</button>`)}</div>
    <${LayersCard} />
    ${edit && html`<${TeamEditor} team=${edit} onClose=${() => setEdit(null)} />`}
  </div></div>`;
}

// 팀 카드의 층별 인원(결정 0046): 층 표가 있을 때만. 층을 모르는 사람은 "층 없음"
function layerCount(tm) {
  if (!state.settings.layers?.length) return '';
  const n = {};
  for (const a of [...new Set(tm.stages.flatMap((s) => s.agentIds))].map((id) => agentById(id)).filter(Boolean)) {
    const k = agentLayer(a, state.settings.layers)?.layer.name || t('층 없음');
    n[k] = (n[k] || 0) + 1;
  }
  return Object.keys(n).length ? html`<div class="row wrap small" style="gap:4px">${Object.entries(n).map(([k, v]) => html`<span class="chip">${k} ${v}</span>`)}</div>` : '';
}

function fromTemplate(tp) {
  const byRole = (r) => state.agents.filter((a) => a.provider !== 'mock' && a.role === r.replace('*', ''));
  return {
    name: tp.name, description: t('템플릿으로 만든 팀'),
    stages: tp.stages.map(([label, role, approve]) => ({ label, agentIds: role.endsWith('*') ? byRole(role).map((a) => a.id).slice(0, 3) : byRole(role).slice(0, 1).map((a) => a.id), instruction: '', approve: !!approve })),
  };
}

function TeamEditor({ team, onClose }) {
  const isNew = !team.id;
  const [tm, setT] = useState(() => structuredClone(team));
  const setStage = (i, k, v) => setT((x) => ({ ...x, stages: x.stages.map((s, j) => (j === i ? { ...s, [k]: v } : s)) }));
  const move = (i, d) => setT((x) => { const st = [...x.stages]; const [m] = st.splice(i, 1); st.splice(i + d, 0, m); return { ...x, stages: st }; });
  const save = async () => {
    try {
      if (isNew) await post('/api/teams', tm); else await put(`/api/teams/${tm.id}`, tm);
      toast(t('저장했어'), 'ok');
      onClose();
    } catch (e) { toast(e.message, 'error'); }
  };
  const remove = async () => {
    if (!confirm(t("'{name}' 팀을 삭제할까?", { name: tm.name }))) return;
    try { await del(`/api/teams/${tm.id}`); onClose(); } catch (e) { toast(e.message, 'error'); }
  };
  const start = async () => {
    try {
      let id = tm.id;
      if (isNew) id = (await post('/api/teams', tm)).id; else await put(`/api/teams/${tm.id}`, tm);
      const s = await post('/api/sessions', { teamId: id, title: t('{name} 작업', { name: tm.name }) });
      onClose();
      (await import('../state.js')).go('session', s.id);
    } catch (e) { toast(e.message, 'error'); }
  };
  return html`<${Modal} title=${isNew ? t('새 팀 배치') : t('팀 편집 — {name}', { name: team.name })} onClose=${onClose} size="wide" foot=${html`
    ${!isNew && html`<button class="btn danger" onClick=${remove}><${Icon} name="trash" /> ${t('삭제')}</button>`}
    <span style="flex:1"></span>
    <button class="btn" onClick=${start}><${Icon} name="play" /> ${t('저장하고 이 팀으로 새 세션')}</button>
    <button class="btn" onClick=${onClose}>${t('취소')}</button>
    <button class="btn primary" onClick=${save}>${t('저장')}</button>`}>
    <div class="grid2">
      <div class="field"><label>${t('팀 이름')}</label><input class="input" value=${tm.name} onInput=${(e) => setT({ ...tm, name: e.target.value })} placeholder=${t('예: 신제품 TF')} /></div>
      <div class="field"><label>${t('설명')}</label><input class="input" value=${tm.description} onInput=${(e) => setT({ ...tm, description: e.target.value })} /></div>
    </div>
    <div class="field">
      <div class="row"><${Toggle} checked=${!!tm.ladder} title=${t('사다리 팀')} onChange=${(v) => setT({ ...tm, ladder: v, escalateAfter: tm.escalateAfter || 2 })} />
        <div><b>${t('사다리 팀')}</b><div class="hint">${t('목표의 일 카드가 막히면 등급이 더 높은 팀원에게 넘길지 물어(에이전트 편집의 "등급"). 저절로 올리지 않아.')}</div></div></div>
      ${tm.ladder && html`<label class="small" style="display:flex;align-items:center;gap:6px;margin-top:6px">${t('몇 번 실패하면 묻나')}
        <select class="select" style="width:auto" value=${tm.escalateAfter || 2} onChange=${(e) => setT({ ...tm, escalateAfter: Number(e.target.value) })}>${[1, 2, 3, 4, 5].map((n) => html`<option value=${n}>${t('{n}번', { n })}</option>`)}</select></label>`}
    </div>
    <div class="field">
      <label for=${`fork-${tm.id || 'new'}`}>${t('목표 모드에서 회의가 두 안으로 갈리면')}</label>
      <select id=${`fork-${tm.id || 'new'}`} class="select" style="width:auto" value=${tm.fork || 'ask'} onChange=${(e) => setT({ ...tm, fork: e.target.value === 'ask' ? undefined : e.target.value })}>
        <option value="ask">${t('묻고 요약 받기')}</option><option value="auto">${t('바로 요약 받기')}</option><option value="off">${t('두 갈래 안 함')}</option></select>
      <div class="hint">${t('정체로 끝났거나 결론에 남은 이견이 있고, 진행자·반대편을 뺀 참석자의 입장이 정확히 두 안이면 안마다 한 장 요약을 받아 네가 고르게 해(요약 한 번에 호출 1번씩, 참석자 넷 이상인 회의만). 목표 카드에서 목표마다 바꿀 수 있어.')}</div>
    </div>
    <div class="field">
      <div class="row"><${Toggle} checked=${!!tm.crossReview} title=${t('교차 검수 기본값')} onChange=${(v) => setT({ ...tm, crossReview: v })} />
        <div><b>${t('교차 검수 기본값')}</b><div class="hint">${t('켜 두면 목표 카드의 "교차 검수" 스위치가 켜진 채로 떠(목표마다 끌 수 있어). 둘째 검수자가 레드팀으로 따로 판정하고, 검수마다 호출이 1번 더 들어.')}</div></div></div>
    </div>
    <div class="pipeline-editor">
      ${tm.stages.map((st, i) => html`<div class="stage-row">
        <div class="stage-num">${i + 1}</div>
        <div>
          <div class="grid2 stage-fields">
            <div class="field" style="margin-bottom:8px"><label>${t('단계 이름')}</label><input class="input" value=${st.label} onInput=${(e) => setStage(i, 'label', e.target.value)} /></div>
            <div class="field" style="margin-bottom:8px"><label>${t('담당 에이전트')} ${st.agentIds.length > 1 ? html`<span class="chip accent">${st.meeting ? t('회의 {n}명', { n: st.agentIds.length }) : t('병렬 {n}명', { n: st.agentIds.length })}</span>` : ''}</label>
              <div class="pick" role="group" aria-label=${t('담당 에이전트')}>${state.agents.map((a) => html`<button type="button" class=${`chip${st.agentIds.includes(a.id) ? ' on' : ''}`} aria-pressed=${st.agentIds.includes(a.id) ? 'true' : 'false'} aria-label=${`${a.name} · ${PROVIDER_SHORT[a.provider] || a.provider}`} title=${`${a.role} · ${agentModelText(a)}`} onClick=${() => setStage(i, 'agentIds', st.agentIds.includes(a.id) ? st.agentIds.filter((x) => x !== a.id) : [...st.agentIds, a.id])}><span aria-hidden="true">${a.emoji}</span> ${a.name}<span class="muted" aria-hidden="true">·${({ claude: 'C', codex: 'G', gemini: 'Gm', hermes: 'H', openai: 'API', mock: t('데모') })[a.provider] || ''}</span></button>`)}</div>
            </div>
          </div>
          <div class="field" style="margin-bottom:6px"><label>${t('이 단계 지시 (선택)')}</label><input class="input" value=${st.instruction} onInput=${(e) => setStage(i, 'instruction', e.target.value)} placeholder=${t('예: 출처 링크를 꼭 붙여')} /></div>
          <div class="row"><${Toggle} checked=${st.approve} title=${t('이 단계가 끝나면 내 승인을 기다리기 (수정 요청 가능)')} onChange=${(v) => setStage(i, 'approve', v)} /><span class="small">${t('이 단계가 끝나면 내 승인을 기다리기 (수정 요청 가능)')}</span></div>
          ${st.agentIds.length > 1 && html`<div class="row" style="margin-top:6px"><${Toggle} checked=${!!st.meeting} title=${t('회의로 진행하기 (각자 의견 → 차례로 답하기 → 진행자가 결론)')} onChange=${(v) => setStage(i, 'meeting', v ? { rounds: 2, chairId: st.agentIds[0], tokenCap: 1000000 } : null)} /><span class="small">${t('회의로 진행하기 (각자 의견 → 차례로 답하기 → 진행자가 결론)')}</span></div>`}
          ${st.agentIds.length > 1 && st.meeting && html`<div class="meet-opts">
            <label>${t('바퀴 수')}<select class="select" value=${st.meeting.rounds || 2} onChange=${(e) => setStage(i, 'meeting', { ...st.meeting, rounds: Number(e.target.value) })}>${[1, 2, 3].map((n) => html`<option value=${n}>${t('{r}바퀴', { r: n })}</option>`)}</select></label>
            <label>${t('진행자')}<select class="select" value=${st.agentIds.includes(st.meeting.chairId) ? st.meeting.chairId : st.agentIds[0]} onChange=${(e) => setStage(i, 'meeting', { ...st.meeting, chairId: e.target.value, opposeId: st.meeting.opposeId === e.target.value ? null : st.meeting.opposeId })}>${st.agentIds.map((id) => html`<option value=${id}>${state.agents.find((a) => a.id === id)?.name || id}</option>`)}</select></label>
            ${(() => {
              // 반대편: 자동(빈 값) 또는 진행자를 뺀 참석자. 진행자를 바꿔서 같아지면 자동으로 돌아간다
              const chair = st.agentIds.includes(st.meeting.chairId) ? st.meeting.chairId : st.agentIds[0];
              const others = st.agentIds.filter((id) => id !== chair);
              return html`<label>${t('반대편')}<select class="select" value=${others.includes(st.meeting.opposeId) ? st.meeting.opposeId : ''} onChange=${(e) => setStage(i, 'meeting', { ...st.meeting, opposeId: e.target.value || null })}><option value="">${t('자동')}</option>${others.map((id) => html`<option value=${id}>${state.agents.find((a) => a.id === id)?.name || id}</option>`)}</select></label>`;
            })()}
            <label title=${t('새 입력 + 캐시 쓰기 + 출력 + 캐시 읽기÷10. 회의 사용량 상한과 같은 셈이고, 요금표와 똑같지는 않아.')}>${t('사용량 상한 (토큰, 0이면 없음)')}<input class="input" type="number" min="0" step="100000" value=${st.meeting.tokenCap ?? 1000000} onInput=${(e) => setStage(i, 'meeting', { ...st.meeting, tokenCap: Math.max(0, Number(e.target.value) || 0) })} /></label>
            ${(() => {
              // 정체 감지(결정 0028)는 3바퀴이고 진행자·반대편 말고 차례로 말하는 사람이 둘 이상(참석자 4명 이상)일 때만 일한다. 아니면 스위치를 흐리게 하고 못 누르게 한다(값은 그대로 둔다)
              const works = Number(st.meeting.rounds || 2) === 3 && st.agentIds.length >= 4;
              return html`<div class="row" style=${`grid-column:1 / -1${works ? '' : ';opacity:.55'}`}><${Toggle} checked=${st.meeting.stall !== false} disabled=${!works} title=${t('입장이 앞 바퀴와 그대로면 판정 없이 결론으로 (정체 감지)')} onChange=${(v) => setStage(i, 'meeting', { ...st.meeting, stall: v ? undefined : false })} /><span class="small">${t('입장이 앞 바퀴와 그대로면 판정 없이 결론으로 (정체 감지)')}</span></div>
            <div class="small muted">${t('3바퀴이고 차례로 말하는 사람(진행자·반대편 빼고)이 둘 이상일 때만 일해.')}</div>`;
            })()}
            <div class="small muted">${t('첫 바퀴는 서로의 글을 보지 않고 각자 써. 그다음 바퀴부터는 한 명씩 차례로 앞사람 말에 답해. 바퀴가 끝날 때마다 진행자가 합의인지 보고, 합의면 남은 바퀴를 건너뛰고 결론을 내. 한 명은 반대편에 서서 약점을 찾아.')}</div>
            <div class="small muted">${t('상한은 새로 읽고 쓴 토큰에, 앞 대화를 다시 읽은 토큰의 10분의 1을 더해서 세. 대화가 긴 세션에서는 한 바퀴에 수십만 토큰이 들 수 있어.')}</div>
          </div>`}
        </div>
        <div style="display:flex;flex-direction:column;gap:2px">
          <button class="icon-btn" title=${t('위로')} aria-label=${t('위로')} disabled=${i === 0} onClick=${() => move(i, -1)}>▲</button>
          <button class="icon-btn" title=${t('아래로')} aria-label=${t('아래로')} disabled=${i === tm.stages.length - 1} onClick=${() => move(i, 1)}>▼</button>
          <button class="icon-btn" title=${t('단계 삭제')} aria-label=${t('단계 삭제')} onClick=${() => setT({ ...tm, stages: tm.stages.filter((_, j) => j !== i) })}><${Icon} name="trash" /></button>
        </div>
      </div>`)}
      <button class="btn" onClick=${() => setT({ ...tm, stages: [...tm.stages, { label: t('{n}단계', { n: tm.stages.length + 1 }), agentIds: [], instruction: '', approve: false }] })}><${Icon} name="plus" /> ${t('단계 추가')}</button>
    </div>
  </${Modal}>`;
}

// ── 커넥터(MCP) ──
const MCP_PRESETS = () => [
  { name: t('파일 시스템'), type: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', t('C:/작업폴더')] },
  { name: t('웹 가져오기(Fetch)'), type: 'stdio', command: 'uvx', args: ['mcp-server-fetch'] },
  { name: t('Playwright 브라우저'), type: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'] },
  { name: t('GitHub (원격)'), type: 'http', url: 'https://api.githubcopilot.com/mcp/' },
  { name: t('Context7 문서'), type: 'http', url: 'https://mcp.context7.com/mcp' },
];

export function ConnectorsPage() {
  const [edit, setEdit] = useState(null);
  const [existing, setExisting] = useState(null);
  useEffect(() => { get('/api/connectors/existing').then(setExisting).catch(() => setExisting([])); }, []);
  const toggle = async (c, v) => { try { await put(`/api/connectors/${c.id}`, { ...c, enabled: v }); } catch (e) { toast(e.message, 'error'); } };
  return html`<div class="page"><div class="page-inner">
    <${PageHead} title=${t('커넥터')} desc=${t('MCP 서버를 등록해 두면 에이전트별로 켜서 쓸 수 있어 (Claude·Codex에 실행할 때마다 주입).')}>
      <button class="btn primary" onClick=${() => setEdit({ type: 'stdio', args: [], env: {}, headers: {} })}><${Icon} name="plus" /> ${t('커넥터 추가')}</button>
    </${PageHead}>
    <div class="warnbox" style="margin-bottom:14px">${t('MCP 서버는 내 PC에서 명령을 실행할 수 있어. 출처를 믿을 수 있는 것만 추가해.')}</div>
    <div class="list">
      ${state.connectors.map((c) => html`<div class="li-row">
        <span style="font-size:20px">🔌</span>
        <div class="grow"><div class="t">${c.name} <span class="chip mono">${c.key}</span> <span class="chip">${c.type}</span></div><div class="d mono ellipsis">${c.type === 'http' ? c.url : [c.command, ...(c.args || [])].join(' ')}</div>
          <div class="d">${t('사용 에이전트: {names}', { names: state.agents.filter((a) => a.connectors?.includes(c.id)).map((a) => a.name).join(', ') || t('없음') })}</div></div>
        <${Toggle} checked=${c.enabled !== false} onChange=${(v) => toggle(c, v)} title=${t('켜기/끄기')} />
        <button class="btn sm" onClick=${() => setEdit(c)}>${t('편집')}</button>
      </div>`)}
      ${!state.connectors.length && html`<div class="li-row muted">${t('아직 앱 커넥터가 없어. 아래 프리셋으로 시작해봐.')}</div>`}
    </div>
    <div class="section">⚡ ${t('프리셋')}</div>
    <div class="row wrap">${MCP_PRESETS().map((p) => html`<button class="btn" onClick=${() => setEdit({ ...p, env: {}, headers: {} })}>${p.name}</button>`)}</div>
    <div class="section">📦 ${t('각 CLI에 이미 등록된 커넥터')} <span class="small muted">${t('(자동으로 같이 쓰임 · 읽기 전용)')}</span></div>
    <div class="list">
      ${existing === null ? html`<div class="li-row muted">${t('불러오는 중…')}</div>` : existing.length ? existing.map((c) => html`<div class="li-row"><${ProviderChip} id=${c.source} /><div class="grow"><div class="t">${c.name}</div><div class="d mono ellipsis">${c.target}</div></div><span class="chip">${c.type}</span></div>`) : html`<div class="li-row muted">${t('찾은 게 없어.')}</div>`}
    </div>
    ${edit && html`<${ConnectorEditor} c=${edit} onClose=${() => setEdit(null)} />`}
  </div></div>`;
}

function kvText(o) { return Object.entries(o || {}).map(([k, v]) => `${k}=${v}`).join('\n'); }
function parseKv(txt) { const o = {}; for (const l of txt.split('\n')) { const i = l.indexOf('='); if (i > 0) o[l.slice(0, i).trim()] = l.slice(i + 1).trim(); } return o; }

function ConnectorEditor({ c, onClose }) {
  const isNew = !c.id;
  const [x, setX] = useState(() => ({ ...c, argsText: (c.args || []).join(' '), envText: kvText(c.env), headersText: kvText(c.headers) }));
  const save = async () => {
    const body = { ...x, args: x.argsText.split(/\s+/).filter(Boolean), env: parseKv(x.envText), headers: parseKv(x.headersText) };
    try { if (isNew) await post('/api/connectors', body); else await put(`/api/connectors/${x.id}`, body); toast(t('저장했어'), 'ok'); onClose(); } catch (e) { toast(e.message, 'error'); }
  };
  const remove = async () => { if (!confirm(t('이 커넥터를 삭제할까?'))) return; try { await del(`/api/connectors/${x.id}`); onClose(); } catch (e) { toast(e.message, 'error'); } };
  return html`<${Modal} title=${isNew ? t('커넥터 추가') : t('커넥터 편집')} onClose=${onClose} foot=${html`${!isNew && html`<button class="btn danger" onClick=${remove}>${t('삭제')}</button>`}<span style="flex:1"></span><button class="btn" onClick=${onClose}>${t('취소')}</button><button class="btn primary" disabled=${!x.name} onClick=${save}>${t('저장')}</button>`}>
    <div class="grid2">
      <div class="field"><label>${t('이름')}</label><input class="input" value=${x.name || ''} onInput=${(e) => setX({ ...x, name: e.target.value })} /></div>
      <div class="field"><label>${t('방식')}</label><div class="seg"><button class=${x.type === 'stdio' ? 'on' : ''} onClick=${() => setX({ ...x, type: 'stdio' })}>${t('로컬 명령(stdio)')}</button><button class=${x.type === 'http' ? 'on' : ''} onClick=${() => setX({ ...x, type: 'http' })}>${t('원격(HTTP)')}</button></div></div>
    </div>
    ${x.type === 'stdio' ? html`
      <div class="field"><label>${t('명령')}</label><input class="input mono" value=${x.command || ''} onInput=${(e) => setX({ ...x, command: e.target.value })} placeholder="npx" /></div>
      <div class="field"><label>${t('인자 (공백으로 구분)')}</label><input class="input mono" value=${x.argsText} onInput=${(e) => setX({ ...x, argsText: e.target.value })} /></div>
      <div class="field"><label>${t('환경 변수 (줄마다 이름=값)')}</label><textarea class="textarea mono" value=${x.envText} onInput=${(e) => setX({ ...x, envText: e.target.value })}></textarea></div>`
    : html`
      <div class="field"><label>URL</label><input class="input mono" value=${x.url || ''} onInput=${(e) => setX({ ...x, url: e.target.value })} placeholder="https://…/mcp" /></div>
      <div class="field"><label>${t('헤더 (줄마다 이름=값)')}</label><textarea class="textarea mono" value=${x.headersText} onInput=${(e) => setX({ ...x, headersText: e.target.value })} placeholder="Authorization=Bearer …"></textarea></div>`}
  </${Modal}>`;
}

// ── 스킬 ──
export function SkillsPage() {
  const [edit, setEdit] = useState(null);
  const [view, setView] = useState(null);
  const [q, setQ] = useState('');
  const rescan = async () => { try { state.skills = await get('/api/skills?rescan=1'); changed(); toast(t('다시 찾았어'), 'ok'); } catch (e) { toast(e.message, 'error'); } };
  const open = async (k) => { try { const full = await get(`/api/skills/${encodeURIComponent(k.id)}`); if (k.readOnly) setView(full); else setEdit(full); } catch (e) { toast(e.message, 'error'); } };
  const [src, setSrc] = useState('');
  const list = state.skills.filter((k) => (!src || k.source === src) && (!q || `${k.name} ${k.description} ${k.descKo || ''}`.toLowerCase().includes(q.toLowerCase())));
  const groups = [['app', t('앱 스킬')], ['plugin', t('플러그인 스킬')], ['claude', t('Claude Code 스킬')], ['codex', t('Codex 스킬')], ['agents', t('공용(.agents) 스킬')], ['gemini', t('Gemini 스킬')]];
  const counts = {};
  for (const k of state.skills) counts[k.source] = (counts[k.source] || 0) + 1;
  return html`<div class="page"><div class="page-inner">
    <${PageHead} title=${t('스킬')} desc=${t('자주 쓰는 지침 묶음. 입력창에서 /이름 으로 실행하거나, 에이전트에 붙여 항상 적용해.')}>
      <button class="btn" onClick=${rescan}><${Icon} name="refresh" /> ${t('다시 찾기')}</button>
      <button class="btn primary" onClick=${() => setEdit({ name: '', description: '', content: '' })}><${Icon} name="plus" /> ${t('새 스킬')}</button>
    </${PageHead}>
    <input class="input" style="margin-bottom:8px" placeholder=${t('스킬 검색')} aria-label=${t('스킬 검색')} value=${q} onInput=${(e) => setQ(e.target.value)} />
    <div class="seg" role="group" aria-label=${t('출처')} style="margin-bottom:12px;flex-wrap:wrap">
      <button class=${!src ? 'on' : ''} aria-pressed=${!src} onClick=${() => setSrc('')}>${t('전체')} <span class="muted">${state.skills.length}</span></button>
      ${groups.filter(([g]) => counts[g]).map(([g]) => html`<button class=${src === g ? 'on' : ''} aria-pressed=${src === g} onClick=${() => setSrc(g)}>${SOURCE_LABEL()[g] || g} <span class="muted">${counts[g]}</span></button>`)}
    </div>
    <${SkillKoCard} />
    ${groups.map(([src, label]) => {
      const items = list.filter((k) => k.source === src);
      if (!items.length) return null;
      return html`<div class="section">${label} <span class="chip">${items.length}</span></div>
        <div class="list">${items.slice(0, 200).map((k) => html`<div class="li-row" style="cursor:pointer" role="button" tabindex="0" onClick=${() => open(k)} onKeyDown=${onActivate(() => open(k))}>
          <span aria-hidden="true">✨</span><div class="grow"><div class="t">/${k.name}</div><div class="d ellipsis" title=${k.description}>${skillDesc(k)}</div></div>${k.readOnly ? html`<span class="chip">${t('읽기 전용')}</span>` : html`<span class="chip accent">${t('편집')}</span>`}
        </div>`)}</div>`;
    })}
    ${!list.length && html`<div class="empty">${t('스킬이 없어.')}</div>`}
    ${edit && html`<${SkillEditor} k=${edit} onClose=${() => setEdit(null)} />`}
    ${view && html`<${Modal} title=${`/${view.name}`} onClose=${() => setView(null)} size="wide" foot=${html`
      <button class="btn" onClick=${async () => { try { await post('/api/skills', { name: view.name, description: view.description, content: view.content }); toast(t('앱 스킬로 복사했어(편집 가능)'), 'ok'); setView(null); } catch (e) { toast(e.message, 'error'); } }}><${Icon} name="copy" /> ${t('앱 스킬로 복사')}</button>
      <button class="btn primary" onClick=${() => setView(null)}>${t('닫기')}</button>`}>
      <div class="small muted" style="margin-bottom:8px">${view.path}</div>${view.descKo && html`<p>${view.descKo}</p>`}<p class=${view.descKo ? 'small muted' : ''}>${view.description}</p><pre class="raw">${view.content}</pre>
    </${Modal}>`}
  </div></div>`;
}

// 아직 한글 설명이 없는 스킬을 고른 에이전트(네 AI)에게 번역시키는 카드. 없으면 안 보인다
function SkillKoCard() {
  const [info, setInfo] = useState(null);
  const [agentId, setAgentId] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { get('/api/skill-ko').then(setInfo).catch(() => {}); }, [state.skills]);
  if (!info?.missing) return null;
  const agents = state.agents.filter((a) => a.provider !== 'mock');
  const pick = agentId || agents[0]?.id || '';
  const run = async () => {
    if (!pick || !confirm(t('한글 설명이 없는 스킬 {n}개 중 최대 {batch}개를 고른 에이전트가 번역해. 그 AI의 사용량을 써. 시작할까?', { n: info.missing, batch: info.batch }))) return;
    setBusy(true);
    try {
      const r = await post('/api/skill-ko/translate', { agentId: pick });
      if (r.started) { toast(t('번역을 시작했어. 끝나면 목록에 한글 설명이 붙어.'), 'ok'); (await import('../state.js')).go('session', r.sessionId); }
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return html`<div class="card row wrap" style="gap:10px;margin-bottom:12px;align-items:center">
    <span style="flex:1;min-width:220px">🌐 <b>${t('한글 설명이 없는 스킬 {n}개', { n: info.missing })}</b><div class="hint">${t('새로 깐 스킬은 영어 설명 그대로야. 고른 에이전트가 번역하고, 결과는 이 PC에만 저장돼.')}</div></span>
    <select class="select sm" aria-label=${t('번역할 에이전트')} value=${pick} onChange=${(e) => setAgentId(e.target.value)}>${agents.map((a) => html`<option value=${a.id}>${a.emoji} ${a.name}</option>`)}</select>
    <button class="btn primary sm" disabled=${busy || !pick} onClick=${run}>${t('한글 설명 만들기')}</button>
  </div>`;
}

function SkillEditor({ k, onClose }) {
  const isNew = !k.id;
  const [x, setX] = useState(() => ({ ...k }));
  const save = async () => { try { if (isNew) await post('/api/skills', x); else await put(`/api/skills/${x.id}`, x); toast(t('저장했어'), 'ok'); onClose(); } catch (e) { toast(e.message, 'error'); } };
  const remove = async () => { if (!confirm(t('이 스킬을 삭제할까?'))) return; try { await del(`/api/skills/${x.id}`); onClose(); } catch (e) { toast(e.message, 'error'); } };
  return html`<${Modal} title=${isNew ? t('새 스킬') : t('스킬 편집 — /{name}', { name: k.name })} onClose=${onClose} size="wide" foot=${html`${!isNew && html`<button class="btn danger" onClick=${remove}>${t('삭제')}</button>`}<span style="flex:1"></span><button class="btn" onClick=${onClose}>${t('취소')}</button><button class="btn primary" disabled=${!x.name?.trim()} onClick=${save}>${t('저장')}</button>`}>
    <div class="grid2">
      <div class="field"><label>${t('이름 (/뒤에 쓰는 이름)')}</label><input class="input" value=${x.name} onInput=${(e) => setX({ ...x, name: e.target.value.replace(/\s+/g, '-') })} placeholder=${t('예: 3줄요약')} /></div>
      <div class="field"><label>${t('설명')}</label><input class="input" value=${x.description} onInput=${(e) => setX({ ...x, description: e.target.value })} /></div>
    </div>
    <div class="field"><label>${t('지침 내용 (마크다운)')}</label><textarea class="textarea mono" style="min-height:300px" value=${x.content} onInput=${(e) => setX({ ...x, content: e.target.value })} placeholder=${t('이 스킬이 실행될 때 에이전트가 따를 단계·규칙·출력 형식')}></textarea></div>
  </${Modal}>`;
}

// ── 플러그인 ──
export function PluginsPage() {
  const [native, setNative] = useState(null);
  const [exp, setExp] = useState(null);
  const importFile = async (file) => {
    try {
      const json = JSON.parse(await file.text());
      // 설치 전에 무엇이 들어오는지 보여주고 위험 항목은 따로 경고
      const full = (json.agents || []).filter((x) => x.permission === 'full').map((x) => x.name);
      const cmds = (json.connectors || []).filter((x) => x.type !== 'http').map((x) => `${x.name}: ${[x.command, ...(x.args || [])].join(' ')}`);
      const summary = [
        t("'{name}'을(를) 설치할까?", { name: json.name || t('플러그인') }),
        t('에이전트 {a} · 팀 {t} · 스킬 {s} · 커넥터 {c} · 스킨 {k}', { a: json.agents?.length || 0, t: json.teams?.length || 0, s: json.skills?.length || 0, c: json.connectors?.length || 0, k: json.skins?.length || 0 }),
        full.length ? `\n⚠ ${t("'전부 허용' 권한 에이전트: {names}", { names: full.join(', ') })}` : '',
        cmds.length ? `\n⚠ ${t('내 PC에서 실행될 명령(커넥터):')}\n${cmds.join('\n')}` : '',
      ].filter(Boolean).join('\n');
      if (!confirm(summary)) return;
      const p = await post('/api/plugins/import', json);
      toast(t("'{name}' 설치 완료", { name: p.name }), 'ok');
    } catch (e) { toast(e.message, 'error'); }
  };
  const loadNative = async () => { setNative('loading'); try { setNative(await get('/api/plugins/native')); } catch (e) { setNative([]); toast(e.message, 'error'); } };
  return html`<div class="page"><div class="page-inner">
    <${PageHead} title=${t('플러그인')} desc=${t('에이전트·팀·스킬·커넥터·스킨을 하나의 파일(.json)로 묶어 공유하고 설치해.')}>
      <label class="btn"><${Icon} name="upload" /> ${t('플러그인 설치(.json)')}<input type="file" accept=".json,application/json" hidden onChange=${(e) => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ''; }} /></label>
      <button class="btn primary" onClick=${() => setExp({ name: '', description: '', agentIds: [], teamIds: [], skillIds: [], connectorIds: [], skinIds: [] })}><${Icon} name="download" /> ${t('내보내기')}</button>
    </${PageHead}>
    <div class="list">
      ${state.plugins.map((p) => html`<div class="li-row"><span style="font-size:20px">🧩</span><div class="grow"><div class="t">${p.name}</div><div class="d">${p.description} · ${t('에이전트 {a} · 팀 {t} · 스킬 {s} · 커넥터 {c}', { a: p.items?.agents?.length || 0, t: p.items?.teams?.length || 0, s: p.items?.skills?.length || 0, c: p.items?.connectors?.length || 0 })}</div></div>
        <button class="btn sm danger" onClick=${async () => { if (confirm(t("'{name}'과(와) 함께 설치된 항목을 모두 지울까?", { name: p.name }))) { try { await del(`/api/plugins/${p.id}`); toast(t('제거했어'), 'ok'); } catch (e) { toast(e.message, 'error'); } } }}>${t('제거')}</button></div>`)}
      ${!state.plugins.length && html`<div class="li-row muted">${t('설치된 플러그인이 없어. 다른 사람이 내보낸 .json 파일을 설치하거나, 내 팀을 내보내 공유해봐.')}</div>`}
    </div>
    <div class="section">🧰 ${t('각 CLI의 플러그인')} <span class="small muted">${t('(Claude Code·Codex에 설치된 것 — 실행 때 그대로 쓰임)')}</span> <button class="btn sm" onClick=${loadNative}>${t('불러오기')}</button></div>
    ${native === 'loading' && html`<div class="muted">${t('불러오는 중…')}</div>`}
    ${Array.isArray(native) && native.map((n) => html`<div class="card"><h4><${ProviderChip} id=${n.cli} /> ${n.ok ? '' : html`<span class="chip warn">${t('명령 실패')}</span>`}</h4><pre class="raw">${n.text || t('(없음)')}</pre></div>`)}
    ${exp && html`<${ExportModal} e=${exp} onClose=${() => setExp(null)} />`}
  </div></div>`;
}

function ExportModal({ e, onClose }) {
  const [x, setX] = useState(e);
  const togg = (k, id) => setX({ ...x, [k]: x[k].includes(id) ? x[k].filter((y) => y !== id) : [...x[k], id] });
  const go = async () => {
    try {
      const bundle = await post('/api/plugins/export', x);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${(x.name || 'office-crew-plugin').replace(/[\\/:*?"<>|]+/g, '_')}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast(t('파일로 내보냈어 (API 키는 안 들어가)'), 'ok');
      onClose();
    } catch (err) { toast(err.message, 'error'); }
  };
  const Sec = (label, k, items) => html`<div class="field"><label>${label}</label><div class="pick" role="group" aria-label=${label}>${items.map((it) => html`<button type="button" class=${`chip${x[k].includes(it.id) ? ' on' : ''}`} aria-pressed=${x[k].includes(it.id) ? 'true' : 'false'} onClick=${() => togg(k, it.id)}>${it.name}</button>`)}</div></div>`;
  return html`<${Modal} title=${t('플러그인으로 내보내기')} onClose=${onClose} size="wide" foot=${html`<button class="btn" onClick=${onClose}>${t('취소')}</button><button class="btn primary" onClick=${go}><${Icon} name="download" /> ${t('.json 저장')}</button>`}>
    <div class="grid2">
      <div class="field"><label>${t('이름')}</label><input class="input" value=${x.name} onInput=${(ev) => setX({ ...x, name: ev.target.value })} placeholder=${t('예: 우리 팀 리서치 세트')} /></div>
      <div class="field"><label>${t('설명')}</label><input class="input" value=${x.description} onInput=${(ev) => setX({ ...x, description: ev.target.value })} /></div>
    </div>
    ${Sec(t('팀 (팀에 속한 에이전트는 자동 포함)'), 'teamIds', state.teams)}
    ${Sec(t('에이전트'), 'agentIds', state.agents)}
    ${Sec(t('스킬'), 'skillIds', state.skills.filter((k) => !k.readOnly).concat(state.skills.filter((k) => k.readOnly).slice(0, 40)))}
    ${Sec(t('커넥터'), 'connectorIds', state.connectors)}
    ${state.skins.length > 0 && Sec(t('사무실 스킨'), 'skinIds', state.skins)}
  </${Modal}>`;
}
