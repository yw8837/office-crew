// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 노션 우체통(결정 0058): 폰의 AI 비서나 내가 노션 표에 적은 할 일을 팀이 받아서 하고, 답을 그 줄에 적는다
import { useEffect, useState } from 'preact/hooks';
import { html, Icon, Toggle, ago } from '../ui.js';
import { state, toast, go, agentById, teamById } from '../state.js';
import { post, put, del } from '../api.js';
import { PageHead } from './manage.js';
import { t } from '../i18n/index.js';

const NOTION_NEW = 'https://app.notion.com/developers/connections';
const STATUS = () => ({ new: [t('시작 기다림'), 'info'], running: [t('일하는 중'), 'accent'], waiting: [t('내 확인 필요'), 'warn'], done: [t('끝'), 'ok'], failed: [t('실패'), 'err'], skipped: [t('건너뜀'), ''] });
const EVERY = [1, 5, 15, 60]; // server/mailbox.js 의 EVERY 와 같은 값
const fail = (e) => toast(e.message, 'error', 6000);
const outLink = (url, label) => html`<a href=${url} target="_blank" rel="noopener noreferrer">${label}</a>`;

export function MailboxPage() {
  const m = state.mailbox || { items: [] };
  return html`<div class="page"><div class="page-inner">
    <${PageHead} title=${t('노션 우체통')} desc=${t('폰의 AI 비서(피클 등)나 네가 노션 표에 할 일을 적으면, 이 PC 의 팀이 읽고 일한 뒤 답을 그 줄에 적어.')}>
      ${m.connected && html`<${CheckNow} busy=${m.checking} />`}
    </${PageHead}>
    ${!m.owner && html`<div class="card mail-warn">${t('같은 데이터 폴더를 쓰는 다른 오피스 크루가 우체통을 맡고 있어. 여기서는 보기만 돼.')}</div>`}
    ${m.connected ? html`<${Connected} m=${m} />` : html`<${Setup} />`}
  </div></div>`;
}

function CheckNow({ busy }) {
  const check = async () => {
    try {
      const r = await post('/api/mailbox/check');
      if (r.taken) toast(t('새 일 {n}개를 가져왔어.', { n: r.taken }), 'ok');
      else if (r.early) toast(t('방금 적힌 글이 {n}개 있어. 다 적을 때까지 기다렸다가 2분쯤 뒤에 가져올게.', { n: r.early }), 'info', 6000);
      else toast(t('새로 온 일이 없어.'), 'info');
    } catch (e) { fail(e); }
  };
  return html`<button class="btn" disabled=${busy} onClick=${check}><${Icon} name="refresh" /> ${busy ? t('확인 중…') : t('지금 확인')}</button>`;
}

// ── 처음 연결: 세 걸음 ──
function Setup() {
  const [token, setToken] = useState('');
  const [page, setPage] = useState('');
  const [busy, setBusy] = useState(false);
  const connect = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try { state.mailbox = await post('/api/mailbox/connect', { token, page }); toast(t('연결했어. 노션에 "오피스 크루 우체통" 표를 만들었어.'), 'ok', 6000); } catch (err) { fail(err); }
    setBusy(false);
  };
  return html`<form class="card" onSubmit=${connect}>
    <h4>${t('노션과 연결하기')}</h4>
    <ol class="mail-steps">
      <li><b>${t('노션 개발자 화면에서 새 연결을 만들어.')}</b> ${outLink(NOTION_NEW, t('개발자 화면 열기'))}
        <div class="hint">${t('API 토큰 방식으로 만들고, 콘텐츠 읽기·고치기·넣기를 켜. 만든 뒤 토큰을 복사해.')}</div></li>
      <li><b>${t('우체통을 둘 노션 페이지를 열고, 오른쪽 위 ••• → 연결 추가에서 방금 만든 연결을 넣어.')}</b>
        <div class="hint">${t('앱은 이 페이지와 그 아래만 볼 수 있어. 빈 페이지를 새로 하나 만드는 게 좋아.')}</div></li>
      <li><b>${t('토큰과 그 페이지의 링크를 붙여넣어.')}</b>
        <div class="grid2" style="margin-top:8px">
          <div class="field"><label for="mb-token">${t('노션 토큰')}</label><input id="mb-token" class="input mono" type="password" autocomplete="off" value=${token} onInput=${(e) => setToken(e.target.value)} placeholder="ntn_…" /></div>
          <div class="field"><label for="mb-page">${t('페이지 링크')}</label><input id="mb-page" class="input" value=${page} onInput=${(e) => setPage(e.target.value)} placeholder="https://www.notion.so/…" /></div>
        </div></li>
    </ol>
    <div class="hint">${t('토큰은 이 PC 의 데이터 폴더에만 저장하고 노션에만 보내. 팀의 답은 비밀값을 가린 뒤 네 노션에 적혀.')}</div>
    <div class="row" style="margin-top:12px"><button class="btn primary" disabled=${busy || !token.trim() || !page.trim() || !state.mailbox?.owner}>${busy ? t('연결하는 중…') : t('연결하기')}</button></div>
  </form>`;
}

function Connected({ m }) {
  const list = m.items || [];
  const say = t('노션의 "오피스 크루 우체통" 표에 새 줄로 적어 줘. 제목에는 할 일을 한 줄로, 본문에는 자세한 내용을 적고, 상태 칸은 비워 둬.');
  const copy = () => navigator.clipboard?.writeText(say).then(() => toast(t('복사했어'), 'ok'), () => toast(t('복사하지 못했어. 글을 직접 골라 복사해줘.'), 'error'));
  return html`
    ${m.lastError && html`<div class="card mail-warn" role="alert">⚠️ ${m.lastError}</div>`}
    <div class="card"><h4>${t('비서에게 이렇게 말해')}</h4>
      <div class="mail-say">${say}</div>
      <div class="row wrap" style="gap:8px;margin-top:8px">
        <button class="btn sm" onClick=${copy}><${Icon} name="copy" /> ${t('복사')}</button>
        <span class="small">${outLink(m.url, t('노션에서 표 열기'))}</span>
        <span class="small muted">${m.enabled ? t('{n}분마다 확인 · 마지막 확인 {when}', { n: m.minutes, when: ago(m.lastAt) }) : t('꺼져 있음')}</span>
      </div>
    </div>
    <section aria-label=${t('온 일')}>
      <h3 class="mail-h">${t('온 일')}</h3>
      ${!list.length && html`<div class="card muted">${t('아직 온 일이 없어. 비서에게 부탁하거나 노션 표에 직접 한 줄 적어 봐.')}</div>`}
      ${list.map((x) => html`<${Mail} key=${x.id} x=${x} owner=${m.owner} />`)}
    </section>
    <${Rules} key=${[m.teamId, m.agentId, m.cwd, m.start, m.minutes, m.enabled].join('|')} m=${m} />`;
}

function Mail({ x, owner }) {
  const [busy, setBusy] = useState(false);
  const [label, tone] = STATUS()[x.status === 'running' && x.waiting ? 'waiting' : x.status] || [x.status, ''];
  const act = async (what) => {
    if (busy) return;
    setBusy(true);
    try { const r = await post(`/api/mailbox/items/${x.id}/${what}`); if (r.sessionId) go('session', r.sessionId); } catch (e) { fail(e); }
    setBusy(false);
  };
  const open = x.sessionId && state.sessions.some((s) => s.id === x.sessionId);
  const canStart = ['new', 'failed'].includes(x.status);
  return html`<article class="card mail-item">
    <div class="row wrap" style="gap:8px"><b class="mail-title">${x.title}</b><span class=${`chip ${tone}`}>${label}</span>${x.auto && html`<span class="chip">${t('저절로 시작')}</span>`}<span class="small muted">${ago(x.at)}</span></div>
    ${x.text && html`<div class="mail-text">${x.text}</div>`}
    ${x.partial && html`<div class="small muted">${t('글이 길어서 앞부분만 가져왔어.')}</div>`}
    ${x.preview && html`<div class="small mail-answer">💬 ${x.preview}</div>`}
    ${x.error && html`<div class="small mail-err">${x.error}</div>`}
    ${x.sendError && html`<div class="small mail-err">${t('노션에 답을 적지 못했어')}: ${x.sendError}</div>`}
    <div class="row wrap" style="gap:6px">
      ${canStart && html`<button class="btn sm primary" disabled=${busy || !owner} onClick=${() => act('start')}><${Icon} name="play" /> ${x.status === 'failed' ? t('다시 시작') : t('읽었어, 시작')}</button>`}
      ${canStart && html`<button class="btn sm ghost" disabled=${busy || !owner} onClick=${() => act('skip')}>${t('건너뛰기')}</button>`}
      ${x.unsent && html`<button class="btn sm" disabled=${busy || !owner} onClick=${() => act('resend')}>${t('답 다시 보내기')}</button>`}
      ${open && html`<button class="btn sm" onClick=${() => go('session', x.sessionId)}>${t('세션 열기')}</button>`}
      <span class="small">${outLink(x.url, t('노션에서 보기'))}</span>
    </div>
  </article>`;
}

function Rules({ m }) {
  const [s, setS] = useState(() => ({ enabled: m.enabled, teamId: m.teamId, agentId: m.agentId, cwd: m.cwd, start: m.start, minutes: m.minutes }));
  const [ask, setAsk] = useState(false); // 연결 끊기를 한 번 더 묻는 중
  useEffect(() => { if (!ask) return undefined; const id = setTimeout(() => setAsk(false), 6000); return () => clearTimeout(id); }, [ask]);
  const set = (k, v) => setS((x) => ({ ...x, [k]: v }));
  const target = s.teamId ? `team:${s.teamId}` : s.agentId ? `agent:${s.agentId}` : '';
  const pick = (v) => { const [kind, id] = v.split(':'); setS((x) => ({ ...x, teamId: kind === 'team' ? id : null, agentId: kind === 'agent' ? id : null })); };
  const known = s.teamId ? teamById(s.teamId) : agentById(s.agentId);
  const save = async (next = s) => { try { state.mailbox = await put('/api/mailbox', next); toast(t('저장했어'), 'ok'); } catch (e) { fail(e); } };
  const cut = async () => { if (!ask) { setAsk(true); return; } try { state.mailbox = await del('/api/mailbox'); toast(t('연결을 끊었어. 노션의 표는 그대로 있어.'), 'ok'); } catch (e) { fail(e); } };
  return html`<div class="card"><h4>${t('우체통 설정')}</h4>
    <div class="grid2">
      <div class="field"><label for="mb-target">${t('맡길 팀·에이전트')}</label>
        <select id="mb-target" class="input" value=${target} onChange=${(e) => pick(e.target.value)}>
          ${!known && html`<option value=${target}>${t('골라줘')}</option>`}
          <optgroup label=${t('팀')}>${state.teams.map((x) => html`<option value=${`team:${x.id}`}>👥 ${x.name}</option>`)}</optgroup>
          <optgroup label=${t('에이전트 한 명')}>${state.agents.map((x) => html`<option value=${`agent:${x.id}`}>${x.emoji} ${x.name}</option>`)}</optgroup>
        </select></div>
      <div class="field"><label for="mb-min">${t('확인 간격')}</label>
        <select id="mb-min" class="input" value=${String(s.minutes)} onChange=${(e) => set('minutes', Number(e.target.value))}>${EVERY.map((n) => html`<option value=${String(n)}>${t('{n}분마다', { n })}</option>`)}</select>
        <div class="hint">${t('확인만 하는 데는 AI 사용량이 들지 않아. 앱이 켜져 있을 때만 확인해.')}</div></div>
    </div>
    <div class="field"><label>${t('일을 시작하는 방법')}</label>
      <div class="seg" role="group" aria-label=${t('일을 시작하는 방법')} style="align-self:flex-start">
        <button type="button" class=${s.start === 'ask' ? 'on' : ''} aria-pressed=${s.start === 'ask'} onClick=${() => set('start', 'ask')}>${t('내가 읽고 시작')}</button>
        <button type="button" class=${s.start === 'auto' ? 'on' : ''} aria-pressed=${s.start === 'auto'} onClick=${() => set('start', 'auto')}>${t('저절로 시작')}</button>
      </div>
      <div class="hint">${s.start === 'auto'
        ? t('오는 대로 하나씩 시작해. 읽기 전용이라 파일을 고치지 못하고, 커넥터·바깥 도구·웹 검색도 안 써. 앱이 그렇게 잠글 수 있는 Claude 와 도구 없는 AI(API·내 PC 모델)만 맡고, 다른 AI 의 차례는 그중에서 대신해. 하루 {n}개까지(오늘 {left}개 남음). 그래도 이 PC 의 파일을 읽어서 답에 적을 수는 있으니, 이 노션 표에 너 말고 다른 사람이 글을 쓸 수 있으면 켜지 마.', { n: m.autoDay, left: m.autoLeft })
        : t('온 글을 네가 읽고 시작을 눌러야 일해. 그때는 에이전트의 원래 권한으로 일해.')}</div></div>
    <div class="field"><label for="mb-cwd">${t('작업 폴더 (선택)')}</label><input id="mb-cwd" class="input" value=${s.cwd} onInput=${(e) => set('cwd', e.target.value)} placeholder=${state.settings.defaultCwd ? t('비우면 설정의 기본 폴더를 써. 이미 있는 폴더만 돼.') : t('비우면 세션마다 새 폴더')} /></div>
    <div class="field"><div class="row"><${Toggle} checked=${s.enabled} title=${t('우체통 확인하기')} onChange=${(v) => set('enabled', v)} /><b>${t('우체통 확인하기')}</b></div></div>
    <div class="row wrap" style="gap:8px"><button class="btn primary" disabled=${!m.owner} onClick=${() => save()}>${t('저장')}</button>
      <span style="flex:1"></span>
      <button class=${`btn${ask ? ' danger' : ' ghost'}`} disabled=${!m.owner} onClick=${cut}>${ask ? t('한 번 더 누르면 끊어') : t('연결 끊기')}</button></div>
    ${ask && html`<div class="hint">${t('앱에서 토큰과 온 일 목록을 지워. 노션의 표와 세션은 남아.')}</div>`}
  </div>`;
}
