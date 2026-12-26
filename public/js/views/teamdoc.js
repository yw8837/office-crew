// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 팀 제안 카드(결정 0024): 붙인 문서를 AI 가 읽고 쓴 팀 초안. 만들기를 눌러야 에이전트와 팀이 생긴다.
// 에이전트가 쓴 글(팀·에이전트 이름, 역할, 문서의 표현, 언제 쓰나, 옮기지 못한 것)은 글자로만 그린다(htm 이 이스케이프한다).
// 권한은 사용자가 고른다(전원 한 번에 + 에이전트별, 기본은 default). 서버는 화면이 보낸 초안을 믿지 않고 권한 선택·팀 바꾸기 여부·본 판(rev)만 받는다
import { useEffect, useState } from 'preact/hooks';
import { html, Icon, PERM_LABEL, EFFORT_LABEL } from '../ui.js';
import { state, toast, teamById, go } from '../state.js';
import { post } from '../api.js';
import { t } from '../i18n/index.js';
import { rolePreset, permRank } from '../role-presets.js';
import { loadCatalog } from './routing.js';

const PERMS = ['plan', 'default', 'edit', 'auto', 'full'];
const PROFILE = () => ({ economy: t('경제'), balanced: t('균형'), best: t('최고') });
const WARN = () => ({
  provider: t('문서의 AI를 지금 쓸 수 없어서 자동 라우팅으로 바꿨어'),
  model: t('목록에 없는 모델이라 등급이 가까운 모델로 바꿨어'),
  effort: t('그 모델이 받는 세기로 바꿨어'),
  suspect: t('지시처럼 보이는 글이 있어. 이름·역할을 확인해 줘'),
});
// 가장 넓은 두 권한(전부 허용·자동 판단)을 고르면 에이전트 편집 화면과 같은 경고 상자를 띄운다
const WIDE = () => ({
  full: t('전부 허용은 에이전트가 승인 없이 명령을 실행하고 파일을 바꿔. 믿을 수 있는 작업 폴더에서만 써.'),
  auto: t('자동 판단은 CLI가 스스로 허용 여부를 정해서 승인 없이 명령을 실행하거나 파일을 바꿀 수 있어. 믿을 수 있는 작업 폴더에서만 써.'),
});
const wideBox = (p) => WIDE()[p] && html`<div class="warnbox" style="margin-top:6px">⚠ ${WIDE()[p]}</div>`;
// 층 칩(결정 0046): 층 표에 있는 층만(지운 층은 안 보인다)
const layerChip = (id) => { const l = id && (state.settings.layers || []).find((x) => x.id === id); return l ? html` <span class="chip">${t('{name} 층', { name: l.name })}</span>` : ''; };
const providerName = (id) => state.providers.find((p) => p.id === id)?.label || id;
// AI · 모델 · 세기(자동 라우팅이면 프로필)
const aiText = (a) => (a.routing === 'auto' ? `✨ ${t('자동 라우팅')} · ${PROFILE()[a.routingProfile] || a.routingProfile}`
  : [providerName(a.provider), a.modelLabel || a.model || t('기본 모델'), a.effort ? EFFORT_LABEL[a.effort] || a.effort : ''].filter(Boolean).join(' · '));

function PermSelect({ value, label, onChange }) {
  return html`<select class="select team-perm" aria-label=${label} value=${value} onChange=${(e) => onChange(e.target.value)}>
    ${PERMS.map((p) => html`<option value=${p}>${PERM_LABEL[p][0]}</option>`)}
  </select>`;
}

export function TeamCard({ m }) {
  const sid = state.route.id;
  const [all, setAll] = useState('default');
  const [each, setEach] = useState({}); // 에이전트 번호 → 고른 권한(고르지 않았으면 전원 값)
  const [sw, setSw] = useState(true);
  const [busy, setBusy] = useState(false);
  const d = m.draft || { name: '', agents: [], stages: [] };
  const act = async (action, body = {}) => {
    if (busy) return;
    setBusy(true);
    try { await post(`/api/sessions/${sid}/proposals/${m.id}`, { action, ...body }); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  if (m.status === 'done') {
    const tm = teamById(m.teamId);
    return html`<div class="msg proposal"><div class="hire done" role="status">
      <b>✓ ${t('"{team}" 팀과 에이전트 {n}명을 만들었어', { team: tm?.name || d.name, n: (m.agentIds || []).length })}</b>
      <span class="small muted">${m.switched ? t('이 세션은 이제 이 팀으로 일해.') : t('이 세션의 팀은 그대로야. 맨 위에서 이 팀으로 바꿀 수 있어.')}${m.goalModeOff ? ` ${m.goalModeOff}` : ''}</span>
      <button class="btn sm" onClick=${() => go('teams')}><${Icon} name="users" /> ${t('팀 배치에서 보기')}</button>
    </div></div>`;
  }
  if (m.status !== 'open') return html`<div class="msg system"><span role="status">${m.status === 'sent' ? t('팀 제안 대신 그 말을 그대로 보냈어.') : t('팀 제안을 그만뒀어.')}</span></div>`;
  const permOf = (i) => each[i] || all;
  const cols = [t('이름'), t('역할'), t('AI · 모델 · 세기'), t('문서의 표현'), t('권한')];
  return html`<div class="msg proposal"><div class="hire team-card" role="group" aria-label=${t('팀 제안')}>
    <div class="hire-head"><b>👥 ${t('팀 제안')}: ${d.name}</b><span class="chip">${t('에이전트 {n}명', { n: d.agents.length })}</span>
      <span class="small muted">${t('AI가 문서를 읽고 쓴 초안이야. 만들기를 눌러야 생겨.')}</span></div>
    ${m.cut && html`<div class="warnbox" role="note">${t('문서가 길어서 앞부분만 읽었어.')}</div>`}
    ${(m.renamed || []).map((r) => html`<div class="warnbox" role="note">⚠ ${r.kind === 'team'
      ? t('팀 이름에 지시처럼 보이는 글이 있어서 "{name}"(으)로 바꿨어. 원래 표현: {text}', { name: d.name, text: r.text })
      : t('{n}번째 단계 이름에 지시처럼 보이는 글이 있어서 "{name}"(으)로 바꿨어. 원래 표현: {text}', { n: r.n, name: d.stages[r.n - 1]?.label || '', text: r.text })}</div>`)}
    <div class="team-table-wrap"><table class="team-table">
      <thead><tr>${cols.map((c) => html`<th scope="col">${c}</th>`)}</tr></thead>
      <tbody>${d.agents.map((a, i) => html`<tr key=${`a${i}`}>
        <td data-label=${cols[0]}><b>${a.name}</b> <span class="chip" title=${t('등급: 1 = 가장 싸고 단순한 일, 4 = 가장 비싸고 어려운 일')}>T${a.tier}</span>${layerChip(a.layer)}${a.when && html`<div class="small muted">${a.when}</div>`}</td>
        <td data-label=${cols[1]}>${a.role || '—'}</td>
        <td data-label=${cols[2]}>${aiText(a)}</td>
        <td data-label=${cols[3]} class="small">${a.said || '—'}</td>
        <td data-label=${cols[4]}><${PermSelect} value=${permOf(i)} label=${t('{name}의 권한', { name: a.name })} onChange=${(v) => setEach({ ...each, [i]: v })} />
          ${a.suggest === 'edit' && permOf(i) !== 'edit' && html`<div class="small muted">${t('파일을 고치는 역할이면 "파일 편집 허용"이 필요할 수 있어')}</div>`}
          ${each[i] && wideBox(each[i])}</td>
      </tr>${a.warn?.length ? html`<tr key=${`w${i}`} class="team-warn"><td colspan="5">⚠ ${a.warn.map((w) => WARN()[w] || w).join(' · ')}</td></tr>` : ''}`)}</tbody>
    </table></div>
    <div class="small"><b>${t('단계')}</b> ${d.stages.map((st, k) => `${k + 1}. ${st.label} (${st.agents.join(' · ')})`).join(' → ')}</div>
    <div class="small muted">${t('같은 단계의 에이전트는 메시지마다 같이 돌아.')}</div>
    ${m.notes && html`<div class="small"><b>${t('옮기지 못한 것')}</b> ${m.notes}</div>`}
    <div class="team-opts">
      <label class="hire-check team-all"><span>${t('전원 권한')}</span><${PermSelect} value=${all} label=${t('전원 권한')} onChange=${(v) => { setAll(v); setEach({}); }} /></label>
      <label class="hire-check"><input type="checkbox" checked=${sw} onChange=${(e) => setSw(e.target.checked)} /> <span>${t('이 세션을 이 팀으로 바꾸기')}</span></label>
    </div>
    ${wideBox(all)}
    <div class="hire-acts">
      <button class="btn primary sm" disabled=${busy} onClick=${() => act('accept', { rev: m.rev || 0, permission: all, permissions: each, switchTeam: sw })}><${Icon} name="plus" /> ${t('만들기')}</button>
      <button class="btn sm" disabled=${busy} onClick=${() => act('dismiss')}>${t('그만')}</button>
      <span class="grow"></span>
      <button class="btn ghost sm" disabled=${busy} title=${t('팀을 짜 달라는 말이 아니었으면, 이 말과 문서를 그대로 에이전트에게 보내')} onClick=${() => act('send')}>${t('그냥 보내기')}</button>
    </div>
  </div></div>`;
}

// ── 목표 보고 팀 편성 제안 카드(결정 0046) ──
// 늘릴 사람(초안 agents)과 이 팀에서 뺄 사람(drop)을 줄마다 고른다. 늘릴 사람은 이름·역할·층·AI·모델·세기를 고친 뒤 만들 수 있다(사용자 결정이라 서버가 그대로 쓰되 다듬는다).
// 만들기를 눌러야 에이전트가 생기고 이 세션의 팀에 들어간다. 빼기는 에이전트를 지우지 않고 이 팀에서만 뺀다.
// 서버가 초안을 다시 정리해 판(rev)이 바뀌면 고르던 값을 새 초안으로 다시 잡는다(옛 줄 값을 보내지 않게)
export function GoalTeamCard({ m }) {
  return html`<${GoalTeamBody} key=${`${m.id}:${m.rev || 0}`} m=${m} />`;
}
// 새 사람 권한의 처음 값: 역할 틀의 권한과 기본 중 낮은 것(결정 0043 과 같게 틀이 권한을 올려 주지 않는다)
const startPerm = (role) => { const p = rolePreset(role)?.permission || 'default'; return permRank(p) < permRank('default') ? p : 'default'; };
const rowOf = (a) => ({ name: a.name, role: a.role || '', layer: a.layer || '', provider: a.routing === 'auto' ? 'auto' : a.provider, model: a.model || '', effort: a.effort || '' });
function GoalTeamBody({ m }) {
  const sid = state.route.id;
  const d = m.draft || { name: '', agents: [], stages: [] };
  const layers = state.settings.layers || [];
  const [add, setAdd] = useState(() => d.agents.map(() => true));
  const [drop, setDrop] = useState(() => (m.drop || []).map(() => false));
  const [rows, setRows] = useState(() => d.agents.map(rowOf));
  useEffect(() => { if (m.status === 'open') loadCatalog().catch(() => {}); }, []); // "목록에 없음" 칩이 볼 모델 목록(세션 화면은 따로 안 불러온다)
  const [perm, setPerm] = useState({}); // 사람 번호 → 고른 권한(고르지 않았으면 그 역할의 처음 값)
  const [busy, setBusy] = useState(false);
  const tm = teamById(m.teamId);
  const act = async (action, body = {}) => {
    if (busy) return;
    setBusy(true);
    try { await post(`/api/sessions/${sid}/proposals/${m.id}`, { action, ...body }); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const callLine = m.calls ? t('이 제안에 호출 {n}번 썼어.', { n: m.calls }) : '';
  if (m.status === 'done') {
    return html`<div class="msg proposal"><div class="hire done" role="status">
      <b>✓ ${t('"{team}" 팀에 {a}명을 넣고 {b}명을 뺐어', { team: tm?.name || '', a: (m.agentIds || []).length, b: (m.dropped || []).length })}</b>
      <span class="small muted">${t('뺀 에이전트는 지우지 않았어. 팀 배치에서 다시 넣을 수 있어.')} ${callLine}</span>
      <button class="btn sm" onClick=${() => go('teams')}><${Icon} name="users" /> ${t('팀 배치에서 보기')}</button>
    </div></div>`;
  }
  if (m.status !== 'open') return html`<div class="msg system"><span role="status">${t('팀 편성 제안을 그만뒀어.')}</span></div>`;
  const ready = state.providers.filter((p) => p.loggedIn && !p.caps?.direct);
  const set = (i, patch) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  // 층을 고르면 그 층의 AI 칸으로 모델·세기를 채운다(지금 AI 칸이 없으면 그 층의 첫 칸 AI 로)
  const pickLayer = (i, id) => {
    const l = layers.find((x) => x.id === id);
    const r = rows[i];
    const pid = r.provider !== 'auto' && l?.picks?.[r.provider]?.model ? r.provider : Object.keys(l?.picks || {}).find((p) => l.picks[p].model && ready.some((x) => x.id === p));
    const p = pid && l.picks[pid];
    set(i, p ? { layer: id, provider: pid, model: p.model, effort: p.effort || '' } : { layer: id });
  };
  // 목록을 아직 못 받았거나 그 AI 의 목록이 비었으면 모르는 것이라 칩을 띄우지 않는다
  const known = (r) => { const list = state.catalog?.models?.[r.provider] || []; return r.provider === 'auto' || !r.model || !list.length || list.some((x) => x.id === r.model); };
  const picked = add.some(Boolean) || drop.some(Boolean);
  const chosen = add.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  // 고친 칸만 보낸다(고치지 않은 칸은 서버가 지금 초안의 값을 쓴다)
  const edits = Object.fromEntries(chosen.map((i) => { const base = rowOf(d.agents[i]); return [i, Object.fromEntries(Object.entries(rows[i]).filter(([f, v]) => v !== base[f]))]; })
    .filter(([, ed]) => Object.keys(ed).length));
  const permOf = (i) => perm[i] || startPerm(rows[i].role);
  const permissions = Object.fromEntries(chosen.map((i) => [i, permOf(i)]));
  // 처음 값보다 올린 사람이 있으면 한 번 더 묻는다(에이전트 편집 화면에서 역할 틀이 권한을 올릴 때와 같게)
  const apply = () => {
    const up = chosen.filter((i) => permRank(permOf(i)) > permRank(startPerm(rows[i].role)));
    if (up.length && !confirm(t('새 사람의 권한을 역할에 맞는 처음 값보다 올렸어. 이대로 반영할까?\n{list}', { list: up.map((i) => `${rows[i].name}: "${PERM_LABEL[startPerm(rows[i].role)][0]}" → "${PERM_LABEL[permOf(i)][0]}"`).join('\n') }))) return;
    act('accept', { rev: m.rev || 0, add: chosen, drop: (m.drop || []).filter((_, i) => drop[i]).map((x) => x.id), edits, permissions });
  };
  const cols = [t('만들기'), t('이름'), t('역할'), t('층'), t('AI · 모델 · 세기'), t('권한')];
  return html`<div class="msg proposal"><div class="hire team-card goal-team" role="group" aria-label=${t('팀 편성 제안')}>
    <div class="hire-head"><b>👥 ${t('팀 편성 제안')}: ${tm?.name || ''}</b>
      <span class="chip">${t('늘리기 {a} · 줄이기 {b}', { a: d.agents.length, b: (m.drop || []).length })}</span>
      <span class="small muted">${t('AI가 목표 글과 지금 팀을 보고 쓴 초안이야. 고른 것만, 만들기를 눌러야 바뀌어.')} ${callLine}</span></div>
    ${(m.renamed || []).map((r) => html`<div class="warnbox" role="note">⚠ ${t('{n}번째 단계 이름에 지시처럼 보이는 글이 있어서 "{name}"(으)로 바꿨어. 원래 표현: {text}', { n: r.n, name: d.stages[r.n - 1]?.label || '', text: r.text })}</div>`)}
    ${d.agents.length > 0 && html`<div class="small"><b>${t('늘릴 사람')}</b></div>
    <div class="team-table-wrap"><table class="team-table">
      <thead><tr>${cols.map((c) => html`<th scope="col">${c}</th>`)}</tr></thead>
      <tbody>${d.agents.map((a, i) => { const r = rows[i]; return html`<tr key=${`a${i}`}>
        <td data-label=${cols[0]}><input type="checkbox" checked=${add[i]} disabled=${busy} aria-label=${t('{name} 만들기', { name: r.name || a.name })} onChange=${(e) => setAdd(add.map((v, k) => (k === i ? e.target.checked : v)))} /></td>
        <td data-label=${cols[1]}><input class="input" value=${r.name} maxlength="40" disabled=${busy || !add[i]} aria-label=${t('이름')} onInput=${(e) => set(i, { name: e.target.value })} />
          ${a.when && html`<div class="small muted">${a.when}</div>`}</td>
        <td data-label=${cols[2]}><input class="input" value=${r.role} maxlength="80" disabled=${busy || !add[i]} aria-label=${t('역할')} onInput=${(e) => set(i, { role: e.target.value })} /></td>
        <td data-label=${cols[3]}><select class="select" value=${r.layer} disabled=${busy || !add[i]} aria-label=${t('층')} onChange=${(e) => pickLayer(i, e.target.value)}>
          <option value="">${t('층 없음')}</option>${layers.map((l) => html`<option value=${l.id}>${l.name}</option>`)}</select></td>
        <td data-label=${cols[4]}>
          <select class="select" value=${r.provider} disabled=${busy || !add[i]} aria-label="AI" onChange=${(e) => set(i, e.target.value === 'auto' ? { provider: 'auto', model: '', effort: '' } : { provider: e.target.value, model: '', effort: '' })}>
            <option value="auto">✨ ${t('자동 라우팅')}</option>${ready.map((p) => html`<option value=${p.id}>${p.label}</option>`)}
            ${r.provider !== 'auto' && !ready.some((p) => p.id === r.provider) && html`<option value=${r.provider}>${providerName(r.provider)}</option>`}</select>
          ${r.provider !== 'auto' && html`<input class="input" value=${r.model} maxlength="120" disabled=${busy || !add[i]} aria-label=${t('모델')} placeholder=${t('기본 모델')} onInput=${(e) => set(i, { model: e.target.value })} />
            <input class="input" value=${r.effort} maxlength="20" disabled=${busy || !add[i]} aria-label=${t('세기')} placeholder=${t('세기')} onInput=${(e) => set(i, { effort: e.target.value })} />
            ${!known(r) && html`<span class="chip warn">${t('목록에 없음')}</span>`}`}
          <div class="small muted">${t('제안')}: ${aiText(a)}</div></td>
        <td data-label=${cols[5]}><${PermSelect} value=${permOf(i)} label=${t('{name}의 권한', { name: r.name || a.name })} onChange=${(v) => setPerm({ ...perm, [i]: v })} />
          ${add[i] && wideBox(permOf(i))}</td>
      </tr>${a.warn?.length ? html`<tr key=${`w${i}`} class="team-warn"><td colspan="6">⚠ ${a.warn.map((w) => WARN()[w] || w).join(' · ')}</td></tr>` : ''}`; })}</tbody>
    </table></div>
    <div class="small"><b>${t('들어갈 단계')}</b> ${d.stages.map((st) => `${st.label} (${st.agents.join(' · ')})`).join(' · ')}</div>
    <div class="small muted">${t('지금 팀에 같은 이름의 단계가 있으면 거기, 없으면 팀 끝에 새 단계로 넣어.')}</div>
    <div class="small muted">${t('권한의 처음 값은 역할에 맞춰 정했어(기본보다 높이지 않아). 올리면 반영할 때 한 번 더 물어.')}</div>`}
    ${(m.drop || []).length > 0 && html`<div class="small"><b>${t('이 팀에서 뺄 사람')}</b> <span class="muted">${t('에이전트는 지우지 않아.')}</span></div>
    ${(m.drop || []).map((x, i) => html`<label class="goal-keep small" key=${`d${i}`}>
      <input type="checkbox" checked=${drop[i]} disabled=${busy} onChange=${(e) => setDrop(drop.map((v, k) => (k === i ? e.target.checked : v)))} />
      <span><b>${x.name}</b> — ${x.why || '—'}${x.suspect ? html` <span class="chip warn">⚠ ${WARN().suspect}</span>` : ''}</span></label>`)}`}
    ${m.notes && html`<div class="small"><b>${t('제안하지 못한 것')}</b> ${m.notes}</div>`}
    <div class="hire-acts">
      <button class="btn primary sm" disabled=${busy || !picked} onClick=${apply}><${Icon} name="plus" /> ${t('고른 것 반영')}</button>
      <button class="btn sm" disabled=${busy} onClick=${() => act('dismiss')}>${t('그만')}</button>
    </div>
  </div></div>`;
}
