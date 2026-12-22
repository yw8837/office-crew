// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 프로젝트 기억 보기: 작업 폴더별로 쌓인 대화 원문을 찾아본다(AI 사용량 0). 지난 대화 넣기·낡음 표시·주제 메모(결정 0004 개정)
import { useEffect, useState } from 'preact/hooks';
import { html, Icon, fmtTok } from '../ui.js';
import { state, go, toast } from '../state.js';
import { api, get, put, post } from '../api.js';
import { PageHead } from './manage.js';
import { t, locale } from '../i18n/index.js';

// 글자 수 → 토큰 어림값. 모델·언어마다 달라서 정확하지 않다(한글·영문이 섞인 글에서 글자 둘에 토큰 하나쯤)
export const roughTokens = (chars) => Math.round((chars || 0) / 2);
// 주제 메모 제목·본문 글자 상한(server/memory.js 의 TOPIC_TITLE_MAX·TOPIC_BODY_MAX 와 같은 값)
const TOPIC_TITLE_MAX = 80;
const TOPIC_BODY_MAX = 2000;
const folderName = (p) => (p.cwd ? p.cwd.split(/[\\/]/).filter(Boolean).pop() : t('작업 폴더를 안 정한 세션'));
const when = (ms) => new Date(ms).toLocaleString(locale(), { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// 세션 상태 줄에 붙는 표시: 이 세션이 쓰는 기억에 쌓인 양
export function MemoryBadge({ s }) {
  const [m, setM] = useState(null);
  const on = state.settings.memory === true;
  const runs = s.runs?.length || 0;
  const ended = s.runs?.at(-1)?.endedAt || 0;
  useEffect(() => {
    if (!on) { setM(null); return undefined; }
    let alive = true;
    // 답이 끝난 뒤 저장되는 데 잠깐 걸려서 조금 늦게 읽는다
    const id = setTimeout(() => get(`/api/sessions/${s.id}/memory`).then((d) => { if (alive) setM(d); }).catch(() => {}), 600);
    return () => { alive = false; clearTimeout(id); };
  }, [s.id, on, runs, ended]);
  if (!on || !m) return null;
  return html`<button class="mem-badge" title=${t('이 세션의 작업 폴더에 쌓인 대화. 전부 원문 그대로 보관돼 있고, 실행마다 관련된 조각만 꺼내 넣어. 눌러서 찾아봐.')} onClick=${() => { state.ui.memoryKey = m.key; go('memory'); }}>
    🧠 ${t('쌓인 맥락 약 {n} 토큰(글자 수로 어림)', { n: fmtTok(roughTokens(m.chars)) })}${m.hidden > 0 ? ` · ${t('검색에서 뺀 보고 {n}개 포함', { n: m.hidden })}` : ''}
  </button>`;
}

// 반복 실패 줄(결정 0030): 이 기억 폴더의 failures.json. 목표의 일 단계에서 난 도구·단계 오류를 첫 줄로 센 것이고,
// 서로 다른 목표 둘 이상에서 난 줄은 다음 목표의 일 단계에 참고 자료로 들어간다. 한 줄씩 또는 전부(묻고) 지운다. 줄은 코드가 숫자·경로·시각을 지운 글이다
function FailList({ k }) {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!k) { setD(null); return undefined; }
    let alive = true;
    get(`/api/memory/failures?key=${encodeURIComponent(k)}`).then((r) => { if (alive) setD(r); }).catch(() => { if (alive) setD(null); });
    return () => { alive = false; };
  }, [k]);
  if (!k || !d) return null;
  const drop = async (item) => {
    if (item == null && !confirm(t('반복 실패 줄을 전부 지울까? 지운 줄은 되돌릴 수 없어.'))) return;
    setBusy(true);
    try { setD(await api('DELETE', '/api/memory/failures', { key: k, ...(item != null ? { item } : {}) })); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const items = [...(d.items || [])].sort((a, b) => (b.goals?.length || 0) - (a.goals?.length || 0) || (b.last || 0) - (a.last || 0));
  return html`<div class="card" style="margin-top:12px" role="region" aria-label=${t('반복 실패 줄')}>
    <div class="row" style="gap:8px"><b>🔁 ${t('반복 실패 줄')}</b><span class="small muted">${t('{n}줄', { n: items.length })}</span><span style="flex:1"></span>
      ${items.length > 0 && html`<button type="button" class="btn sm" disabled=${busy} onClick=${() => drop(null)}>${t('전부 지우기')}</button>`}</div>
    <div class="hint">${t('목표의 일 단계에서 난 도구·단계 오류의 첫 줄을 코드가 숫자·경로·시각을 지우고 센 거야. 서로 다른 목표 두 개 이상에서 난 줄은 다음 목표의 일 단계에 참고 자료로 들어가(5줄까지). 사용량 한도·일시 장애는 세지 않아.')}</div>
    ${d.bad && html`<div class="warnbox" role="alert">${t('반복 실패 줄 파일이 깨져서 failures.json.bad 로 옮기고 새로 시작했어.')}</div>`}
    ${d.unread && html`<div class="warnbox" role="alert">${t('반복 실패 줄 파일을 지금 읽지 못했어(다른 프로그램이 쥐고 있을 수 있어). 파일은 그대로 두었고, 이 화면을 다시 열면 다시 읽어.')}</div>`}
    ${!items.length && !d.unread && html`<div class="muted small" style="padding:6px 2px">${t('아직 센 실패가 없어.')}</div>`}
    ${items.length > 0 && html`<ul class="mem-fails" style="list-style:none;margin:6px 0 0;padding:0">
      ${items.map((x) => html`<li class="row" style="gap:8px;align-items:flex-start;padding:6px 0;border-top:1px solid var(--border)">
        <div style="flex:1;min-width:0;overflow-wrap:anywhere">
          <div class="small">${x.tool ? html`<b>${x.tool}</b>: ` : ''}${x.line}</div>
          <div class="small muted">${t('목표 {g}개에서 {n}번', { g: x.goals?.length || 0, n: x.n || 0 })}${(x.goals?.length || 0) >= 2 ? ` · ${t('다음 목표에 들어가')}` : ''}${x.local ? ` · ${t('내 PC 모델에게만')}` : ''} · ${when(x.last)}</div>
        </div>
        <button type="button" class="btn ghost sm" disabled=${busy} aria-label=${t('이 줄 지우기: {line}', { line: x.line })} onClick=${() => drop(x.key)}>${t('지우기')}</button>
      </li>`)}</ul>`}
  </div>`;
}

// 지난 대화 넣기(결정 0004 개정): 이 폴더에서 한 지난 세션들의 말과 답 중 아직 기억에 없는 것을 넣는다(AI 호출 없음, 서버가 세션을 하나씩 나눠 넣는다).
// 한 번에 한 폴더만 돈다. 도는 동안 진행 상태를 물어 와 보인다
function Backfill({ k, sessions, on, job, setJob, reload }) {
  const mine = job && job.key === k ? job : null;
  const other = !!job?.running && job.key !== k;
  useEffect(() => {
    if (!job?.running) return undefined;
    const id = setInterval(() => {
      get('/api/memory/backfill').then((d) => { setJob(d.backfill); if (!d.backfill?.running) reload(); }).catch(() => {});
    }, 700);
    return () => clearInterval(id);
  }, [job?.running]);
  const start = async () => {
    try { setJob(await post('/api/memory/backfill', { key: k })); } catch (e) { toast(e.message, 'error'); }
  };
  const pct = mine?.total ? Math.round((mine.done / mine.total) * 100) : 0;
  // 끝난 뒤 한 줄(사실대로): 새로 넣은 게 있었는지, 도는 세션을 건너뛰었는지. 읽어 주기는 이 줄과 멈춤·오류만(도는 동안 0.7초마다 바뀌는 수는 읽어 주지 않는다. 진행 막대의 값으로)
  const end = !mine || mine.running || mine.stopped || mine.error ? ''
    : mine.busy > 0 ? t('도는 세션 {n}개를 빼고 확인했어. 그 세션의 말은 실행이 끝날 때 원래대로 들어가.', { n: mine.busy })
      : mine.added > 0 ? t('다 넣었어. 다시 눌러도 이미 들어간 건 또 넣지 않아.')
        : t('새로 넣을 말이 없었어. 이 폴더의 대화는 이미 기억에 다 들어 있어.');
  return html`<div class="card" style="margin-top:12px" role="region" aria-label=${t('지난 대화 넣기')}>
    <div class="row" style="gap:8px;flex-wrap:wrap"><b>📥 ${t('지난 대화 넣기')}</b><span class="small muted">${t('이 폴더의 세션 {n}개', { n: sessions })}</span><span class="grow"></span>
      <button type="button" class="btn sm" disabled=${!on || !!mine?.running || other} onClick=${start}>${mine?.running ? t('넣는 중…') : t('지금까지의 대화도 넣기')}</button></div>
    <div class="hint">${t('기억을 켜기 전에 이 폴더에서 한 대화 중 아직 기억에 없는 사용자 말과 답을 넣어. AI를 쓰지 않고, 이미 들어간 건 다시 넣지 않아(다시 눌러도 두 번 안 들어가). 내 PC 모델과 나눈 말은 지금처럼 클라우드 AI에게 안 가게 표시해서 넣고, 평소에도 안 넣는 것(목표의 기준 판정·일하기 전 조사·회의의 답 등)은 빼.')}</div>
    ${!on && html`<div class="small muted">${t('프로젝트 기억을 켜야 넣을 수 있어.')}</div>`}
    ${other && html`<div class="small muted">${t('다른 폴더의 지난 대화를 넣는 중이야. 끝나면 누를 수 있어.')}</div>`}
    ${mine && html`<div style="margin-top:6px">
      ${mine.running && html`<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow=${pct} aria-label=${t('지난 대화 넣기 진행')}><i style=${`width:${pct}%`}></i></div>`}
      <div class="small" style="margin-top:4px">${t('세션 {done}/{total} 확인 · 새로 넣은 메시지 {added}개 · 이미 들어 있던 메시지 {had}개', mine)}</div>
      <div class="small" aria-live="polite">${end && `✅ ${end}`}</div>
      ${mine.busy > 0 && mine.running && html`<div class="small muted">${t('도는 중이라 건너뛴 세션 {n}개: 실행이 끝날 때 원래대로 들어가.', { n: mine.busy })}</div>`}
      ${mine.stopped && html`<div class="warnbox" role="alert">${t('기억이나 앱이 꺼져서 멈췄어. 다시 누르면 이어서 넣어.')}</div>`}
      ${mine.error && html`<div class="warnbox" role="alert">${mine.error}</div>`}
    </div>`}
  </div>`;
}

// 검색 결과·낡음 목록의 조각 하나: 출처, 원문, 낡음 표시·해제, 주제 메모에 붙이기(고르는 칸을 열고 닫는다)
function Hit({ h, n, k, topics, onStale, onTopics }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const mark = async () => {
    setBusy(true);
    try { await post('/api/memory/stale', { key: k, g: h.g, on: !h.stale }); onStale(h.g, !h.stale); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const attach = async () => {
    setBusy(true);
    try {
      const r = await post('/api/memory/topics/attach', { key: k, g: h.g, ...(to ? { topicId: to } : { title: title.trim() }) });
      onTopics(r);
      toast(t('주제 메모 "{title}"에 붙였어.', { title: r.item.title }));
      setOpen(false);
      setTitle('');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  return html`<div class=${`mem-hit${h.stale ? ' stale' : ''}`}>
    <div class="mem-src">
      <span class="chip">${t('기억 {n}', { n })}</span>
      ${h.stale && html`<span class="chip warn" title=${t('낡음으로 표시한 조각이야. 실행에 넣을 때는 빼.')}>${t('낡음')}</span>`}
      <span>${when(h.at)}</span>
      <span>·</span>
      <span>${h.role === 'user' ? t('사용자') : h.role === 'report' ? t('완주 보고') : (h.who || 'AI')}</span>
      <span>·</span>
      ${h.sessionExists
        ? html`<a href="#" onClick=${(e) => { e.preventDefault(); go('session', h.sessionId); }}>${h.sessionTitle || t('세션')}</a>`
        : html`<span class="muted" title=${t('세션은 지워졌지만 기억에는 남아 있어.')}>${h.sessionTitle || t('지워진 세션')}</span>`}
      ${h.parts > 1 && html`<span class="muted">(${h.part + 1}/${h.parts})</span>`}
    </div>
    <div class="mem-text">${h.text}</div>
    <div class="row mem-acts">
      <button type="button" class="btn ghost sm" disabled=${busy} onClick=${mark}>${h.stale ? t('낡음 해제') : t('낡음으로 표시')}</button>
      <button type="button" class="btn ghost sm" disabled=${busy} aria-expanded=${open} onClick=${() => setOpen(!open)}>📝 ${t('주제 메모에 붙이기')}</button>
    </div>
    ${open && html`<div class="row mem-attach">
      <select class="input" value=${to} onChange=${(e) => setTo(e.target.value)} aria-label=${t('붙일 주제 메모')}>
        <option value="">${t('새 주제 메모')}</option>
        ${(topics?.items || []).map((x) => html`<option value=${x.id}>${x.title}</option>`)}
      </select>
      ${!to && html`<input class="input" maxlength=${TOPIC_TITLE_MAX} placeholder=${t('새 주제 메모 제목(비우면 조각 첫 줄)')} value=${title} onInput=${(e) => setTitle(e.target.value)} aria-label=${t('새 주제 메모 제목')} />`}
      <button type="button" class="btn primary sm" disabled=${busy} onClick=${attach}>${t('붙이기')}</button>
    </div>`}
  </div>`;
}

// 주제 메모(결정 0004 개정): 이 폴더에 대해 사용자가 직접 쓰고 고치는 글. 실행에 넣을 때는 요청과 낱말이 겹치는 메모가 대화 조각보다 먼저 들어간다
function Topics({ k, topics, setTopics, failed, retry }) {
  const [edit, setEdit] = useState(null); // { id?, title, body, localOnly, localLock? }
  const [busy, setBusy] = useState(false);
  const items = [...(topics?.items || [])].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const save = async () => {
    setBusy(true);
    try {
      // 내 PC 모델과 나눈 조각을 붙인 메모(localLock)는 "내 PC 모델에게만"을 끌 수 없다(서버도 409 로 거절한다)
      const b = { key: k, title: edit.title, body: edit.body, localOnly: !!edit.localOnly || !!edit.localLock };
      setTopics(edit.id ? await put(`/api/memory/topics/${edit.id}`, b) : await post('/api/memory/topics', b));
      setEdit(null);
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const drop = async (x) => {
    if (!confirm(t('주제 메모 "{title}"을(를) 지울까? 지운 메모는 되돌릴 수 없어.', { title: x.title }))) return;
    setBusy(true);
    try { setTopics(await api('DELETE', `/api/memory/topics/${x.id}`, { key: k })); if (edit?.id === x.id) setEdit(null); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const ok = edit && edit.title.trim() && edit.body.trim() && edit.body.length <= TOPIC_BODY_MAX;
  return html`<div role="region" aria-label=${t('주제 메모')}>
    <div class="row" style="gap:8px;margin:12px 0 6px"><b>📝 ${t('주제 메모')}</b><span class="small muted">${t('{n}개', { n: items.length })}</span><span class="grow"></span>
      <button type="button" class="btn primary sm" disabled=${busy || !!edit || !topics || topics.unread} onClick=${() => setEdit({ title: '', body: '', localOnly: false })}>${t('새 주제 메모')}</button></div>
    <div class="hint">${t('이 폴더에 대해 직접 정리해 두는 메모야(본문 {max}자까지). 실행을 시작할 때 요청과 낱말이 겹치는 메모가 대화 조각보다 먼저 "주제 메모: 제목"으로 들어가고, 둘을 합쳐 설정의 "실행마다 넣는 기억의 최대 글자 수"를 넘지 않아. 대화 조각이 있으면 메모는 그 양의 75%까지만 써서 조각 자리를 남기고, 요청에 제목의 낱말(2개 이상)이 다 들어 있지 않은 메모는 합쳐서 절반까지만 써. 검색 결과의 조각을 붙여 만들 수도 있어(지시처럼 보이는 문장이 섞이면 붙이지 않아). 조각을 붙인 메모는 실행에 "대화 조각을 옮겨 담음"으로 들어가.', { max: TOPIC_BODY_MAX.toLocaleString(locale()) })}</div>
    ${failed && html`<div class="warnbox" role="alert">${t('주제 메모를 불러오지 못했어: {msg}', { msg: failed })} <button type="button" class="btn ghost sm" onClick=${retry}>${t('다시 불러오기')}</button></div>`}
    ${topics?.bad && html`<div class="warnbox" role="alert">${t('주제 메모 파일이 깨져서 topics.json.bad 로 옮기고 새로 시작했어.')}</div>`}
    ${topics?.part > 0 && html`<div class="warnbox" role="alert">${t('주제 메모 파일에 읽지 못한 항목 {n}개가 있어서(모양이 틀렸거나 상한을 넘음) 원래 파일을 topics.json.bad 로 복사해 두고 나머지만 읽었어. 메모를 저장하면 파일에는 읽은 것만 남아.', { n: topics.part })}</div>`}
    ${topics?.unread && html`<div class="warnbox" role="alert">${t('주제 메모 파일을 지금 읽지 못했어(다른 프로그램이 쥐고 있을 수 있어). 파일은 그대로 두었고, 이 화면을 다시 열면 다시 읽어.')}</div>`}
    ${edit && html`<div class="card mem-topic-edit">
      <div class="field"><label for="tp-title">${t('제목')}</label><input id="tp-title" class="input" maxlength=${TOPIC_TITLE_MAX} value=${edit.title} onInput=${(e) => setEdit({ ...edit, title: e.target.value })} /></div>
      <div class="field"><label for="tp-body">${t('본문')}</label><textarea id="tp-body" class="textarea" style="min-height:140px" maxlength=${TOPIC_BODY_MAX} aria-describedby="tp-count" value=${edit.body} onInput=${(e) => setEdit({ ...edit, body: e.target.value })}></textarea>
        <div class="small muted" id="tp-count">${t('{n}/{max}자', { n: edit.body.length.toLocaleString(locale()), max: TOPIC_BODY_MAX.toLocaleString(locale()) })}</div></div>
      <label class="row" style="gap:6px"><input type="checkbox" checked=${!!edit.localOnly || !!edit.localLock} disabled=${!!edit.localLock} aria-describedby="tp-local" onChange=${(e) => setEdit({ ...edit, localOnly: e.target.checked })} />${t('내 PC 모델에게만 주기')}</label>
      <div class="hint" id="tp-local">${edit.localLock
        ? t('내 PC 모델과 나눈 대화 조각을 붙인 메모라 끌 수 없어. 클라우드 AI에게도 줄 내용이면 새 주제 메모에 직접 써 줘.')
        : t('켜면 클라우드 AI에게는 이 메모를 넣지 않아. 내 PC 모델과 나눈 조각을 붙이면 저절로 켜져.')}</div>
      <div class="row" style="gap:8px;margin-top:8px"><button type="button" class="btn primary sm" disabled=${busy || !ok} onClick=${save}>${t('저장')}</button><button type="button" class="btn ghost sm" disabled=${busy} onClick=${() => setEdit(null)}>${t('취소')}</button></div>
    </div>`}
    ${topics && !items.length && !edit && !topics.unread && html`<div class="muted small" style="padding:6px 2px">${t('아직 주제 메모가 없어.')}</div>`}
    ${items.length > 0 && html`<div class="mem-results">${items.map((x) => html`<div class="mem-hit">
      <div class="row" style="gap:8px;flex-wrap:wrap"><b style="overflow-wrap:anywhere">${x.title}</b>${x.localOnly && html`<span class="chip">${t('내 PC 모델에게만')}</span>`}<span class="grow"></span><span class="small muted">${t('{date} 고침', { date: when(x.updatedAt) })}</span></div>
      <div class="mem-text mem-topic-body" tabindex="0" role="region" aria-label=${t('주제 메모 본문: {title}', { title: x.title })}>${x.body}</div>
      <div class="row mem-acts">
        <button type="button" class="btn ghost sm" disabled=${busy || !!edit} aria-label=${t('고치기: {title}', { title: x.title })} onClick=${() => setEdit({ id: x.id, title: x.title, body: x.body, localOnly: x.localOnly, localLock: !!x.localLock })}>${t('고치기')}</button>
        <button type="button" class="btn ghost sm" disabled=${busy} aria-label=${t('지우기: {title}', { title: x.title })} onClick=${() => drop(x)}>${t('지우기')}</button>
      </div>
    </div>`)}</div>`}
  </div>`;
}

export function MemoryPage() {
  const [data, setData] = useState(null);
  const [key, setKey] = useState(state.ui.memoryKey || '');
  const [tab, setTab] = useState('chunks');
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState(null);
  const [topics, setTopics] = useState(null);
  const [topicsErr, setTopicsErr] = useState('');
  const [topicsTry, setTopicsTry] = useState(0);
  const [staleOpen, setStaleOpen] = useState(false);
  const [staleRes, setStaleRes] = useState(null);
  const load = () => get('/api/memory').then((d) => {
    setData(d);
    setJob(d.backfill || null);
    setKey((k) => k || d.projects[0]?.key || d.folders?.[0]?.key || '');
  }).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, []);
  const projects = data?.projects || [];
  const folders = data?.folders || [];
  const extra = folders.filter((f) => !projects.some((p) => p.key === f.key)); // 세션은 있는데 아직 기억이 없는 폴더
  const cur = projects.find((p) => p.key === key);
  const folder = folders.find((f) => f.key === key);
  const known = !!(cur || folder);
  // 고른 폴더가 바뀌면 검색 결과·낡음 목록을 비우고 주제 메모를 다시 읽는다
  useEffect(() => { setRes(null); setStaleOpen(false); setStaleRes(null); }, [key]);
  // 주제 메모 읽기(폴더가 바뀌거나 "다시 불러오기"를 누를 때). 못 읽으면 까닭을 보이고 다시 불러올 수 있게 한다(조용히 빈 목록으로 두지 않는다)
  useEffect(() => {
    setTopics(null); setTopicsErr('');
    if (!key || !known) return undefined;
    let alive = true;
    get(`/api/memory/topics?key=${encodeURIComponent(key)}`).then((r) => { if (alive) setTopics(r); }).catch((e) => { if (alive) setTopicsErr(e.message || 'error'); });
    return () => { alive = false; };
  }, [key, known, topicsTry]);
  const search = async (e) => {
    e?.preventDefault();
    if (!key || !q.trim()) return;
    setBusy(true);
    try { setRes(await get(`/api/memory/search?key=${encodeURIComponent(key)}&q=${encodeURIComponent(q.trim())}`)); } catch (err) { toast(err.message, 'error'); }
    setBusy(false);
  };
  const turnOn = () => put('/api/settings', { memory: true }).then(load).catch((e) => toast(e.message, 'error'));
  const toggleStale = async () => {
    if (staleOpen) { setStaleOpen(false); return; }
    setStaleOpen(true);
    try { setStaleRes(await get(`/api/memory/stale?key=${encodeURIComponent(key)}`)); } catch (e) { toast(e.message, 'error'); }
  };
  // 낡음 표시가 바뀐 조각을 검색 결과와 낡음 목록에 바로 반영하고, 폴더의 수를 다시 읽는다
  const onStale = (g, on) => {
    const flip = (r) => (r ? { ...r, hits: r.hits.map((h) => (h.g === g ? { ...h, stale: on } : h)) } : r);
    setRes(flip);
    setStaleRes(flip);
    load();
  };
  const onTopics = (r) => { setTopics(r); setTopicsErr(''); load(); };
  const total = projects.reduce((n, p) => n + p.chars, 0);
  const hitProps = { k: key, topics, onStale, onTopics };
  // 탭(대화 조각·주제 메모): 고른 탭만 Tab 으로 닿고, 왼쪽·오른쪽·Home·End 화살표로 옮긴다(옮기면 그 탭에 초점)
  const TABS = ['chunks', 'topics'];
  const tabKey = (e) => {
    const i = TABS.indexOf(tab);
    const j = e.key === 'ArrowRight' ? (i + 1) % TABS.length : e.key === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    setTab(TABS[j]);
    document.getElementById(`mem-tab-${TABS[j]}`)?.focus();
  };
  const tabBtn = (id, label) => html`<button role="tab" id=${`mem-tab-${id}`} aria-controls=${`mem-panel-${id}`} aria-selected=${tab === id} tabindex=${tab === id ? 0 : -1} class=${tab === id ? 'on' : ''} onClick=${() => setTab(id)}>${label}</button>`;

  return html`<div class="page"><div class="page-inner">
    <${PageHead} title=${t('기억')} desc=${t('끝난 대화를 작업 폴더별로 원문 그대로 쌓아 둔 곳이야. 실행을 시작할 때 요청과 관련된 조각만 여기서 꺼내 에이전트에게 줘. 찾는 데 AI를 쓰지 않아.')} />
    ${data && !data.on && html`<div class="card"><div class="row"><span>${t('프로젝트 기억이 꺼져 있어. 켜면 그 뒤의 대화가 쌓이고, 그 전 대화는 이 화면의 "지금까지의 대화도 넣기"로 넣을 수 있어.')}</span><span class="grow"></span><button class="btn primary sm" onClick=${turnOn}>${t('켜기')}</button></div></div>`}
    ${data && !projects.length && !extra.length && html`<div class="muted" style="padding:20px 4px">${t('아직 쌓인 기억이 없어.')}</div>`}
    ${(projects.length > 0 || extra.length > 0) && html`
      ${projects.length > 0 && html`<div class="small muted" style="margin:4px 2px 10px">${t('전체 {c}자(토큰으로 어림하면 약 {n}) · 폴더 {k}개', { n: fmtTok(roughTokens(total)), c: total.toLocaleString(locale()), k: projects.length })} <span title=${t('토큰 수는 글자 수로 어림한 값이야(글자 둘에 토큰 하나쯤). 모델과 언어에 따라 달라.')}>ⓘ</span></div>`}
      <div class="mem-projects">
        ${projects.map((p) => html`<button class=${`mem-proj${p.key === key ? ' on' : ''}`} aria-pressed=${p.key === key} onClick=${() => setKey(p.key)} title=${p.cwd || ''}>
          <b>${folderName(p)}</b>
          <span class="small muted">${t('어림 약 {n} 토큰 · 조각 {k}개', { n: fmtTok(roughTokens(p.chars)), k: p.chunks.toLocaleString(locale()) })}${p.hidden > 0 ? ` · ${t('검색에서 뺀 보고 {n}개 포함', { n: p.hidden })}` : ''}${p.stale > 0 ? ` · ${t('낡음 {n}개', { n: p.stale })}` : ''}${p.topics > 0 ? ` · ${t('주제 메모 {n}개', { n: p.topics })}` : ''}</span>
        </button>`)}
        ${extra.map((f) => html`<button class=${`mem-proj${f.key === key ? ' on' : ''}`} aria-pressed=${f.key === key} onClick=${() => setKey(f.key)} title=${f.cwd || ''}>
          <b>${folderName(f)}</b>
          <span class="small muted">${t('아직 기억 없음 · 세션 {n}개', { n: f.sessions })}</span>
        </button>`)}
      </div>
      ${cur?.hiddenBad && html`<div class="warnbox" style="margin-top:10px" role="alert">${t('검색에서 뺀 보고 목록 파일이 깨져서 hidden.json.bad 로 옮기고 새로 시작했어. 전에 뺀 보고가 검색에 다시 나올 수 있어.')}</div>`}
      ${cur?.staleBad && html`<div class="warnbox" style="margin-top:10px" role="alert">${t('낡음 표시 파일이 깨져서 stale.json.bad 로 옮기고 새로 시작했어. 낡음으로 표시했던 조각이 실행에 다시 들어갈 수 있어.')}</div>`}
      <${FailList} k=${cur ? key : ''} />
      ${folder && html`<${Backfill} k=${key} sessions=${folder.sessions} on=${!!data?.on} job=${job} setJob=${setJob} reload=${load} />`}
      ${known && html`<div class="seg" role="tablist" aria-label=${t('기억 보기')} style="margin-top:14px" onKeyDown=${tabKey}>
        ${tabBtn('chunks', t('대화 조각'))}
        ${tabBtn('topics', html`${t('주제 메모')}${topics?.items?.length ? html` <span class="muted">${topics.items.length}</span>` : ''}`)}
      </div>`}
      ${known && tab === 'topics' && html`<div role="tabpanel" id="mem-panel-topics" aria-labelledby="mem-tab-topics">
        <${Topics} k=${key} topics=${topics} setTopics=${onTopics} failed=${topicsErr} retry=${() => setTopicsTry((n) => n + 1)} />
      </div>`}
      ${known && tab === 'chunks' && html`<div role="tabpanel" id="mem-panel-chunks" aria-labelledby="mem-tab-chunks">
        <form class="row" style="margin:14px 0 8px" onSubmit=${search}>
          <input class="input" style="flex:1" placeholder=${t('이 기억에서 찾을 말 (예: 결제 서버 포트)')} value=${q} onInput=${(e) => setQ(e.target.value)} aria-label=${t('기억 검색')} />
          <button class="btn primary" disabled=${busy || !q.trim() || !cur?.chunks}><${Icon} name="search" /> ${t('찾기')}</button>
        </form>
        <div class="hint">${t('낱말이 겹치는 내용만 찾을 수 있어. 다른 말로 물으면 못 찾을 수 있으니 핵심 낱말로 찾아봐. 바뀐 사실의 옛 조각은 "낡음으로 표시"하면 실행에 넣을 때 빠지고, 원문은 그대로 남아.')}</div>
        ${!cur?.chunks && html`<div class="muted small" style="padding:6px 2px">${t('이 폴더에는 아직 대화 조각이 없어.')}</div>`}
        ${cur?.stale > 0 && html`<button type="button" class="btn ghost sm" style="margin-top:6px" aria-expanded=${staleOpen} onClick=${toggleStale}>${t('낡음으로 표시한 조각 {n}개', { n: cur.stale })}</button>`}
        ${staleOpen && staleRes && html`<div class="mem-results" role="region" aria-label=${t('낡음으로 표시한 조각')}>
          ${staleRes.hits.map((h, i) => html`<${Hit} key=${`s${h.g}`} h=${h} n=${i + 1} ...${hitProps} />`)}
          ${staleRes.total > staleRes.hits.length && html`<div class="small muted">${t('최근 {n}개만 보여 줬어.', { n: staleRes.hits.length })}</div>`}
        </div>`}
        ${res && html`<div class="mem-results">
          ${!res.hits.length && html`<div class="muted" style="padding:14px 2px">${t('관련된 조각을 찾지 못했어.')}</div>`}
          ${res.hits.map((h, i) => html`<${Hit} key=${h.g} h=${h} n=${i + 1} ...${hitProps} />`)}
        </div>`}
      </div>`}`}
  </div></div>`;
}
