// 방(결정 0035): 이 PC 의 바깥 에이전트(MCP 를 쓰는 CLI·편집기)가 참가 코드로 들어와 글을 주고받고 과제를 받는 곳.
// 참가 코드는 화면에 끝 네 자리만 보이고, 참가 명령은 복사 단추로만 꺼낸다(화면에 그리지 않는다).
// 앱 에이전트 실행은 사용자가 누른 "답하게 하기"·"과제 초안 쓰게 하기" 하나씩뿐이고, 과제 상태는 바깥 보고와 사용자의 다시 맡기기·취소·답하기로만 바뀐다
import { useEffect, useRef, useState } from 'preact/hooks';
import { html, Icon, ago, confirmBox } from '../ui.js';
import { state, go, toast, onServerEvent, agentById } from '../state.js';
import { get, post, del } from '../api.js';
import { PageHead } from './manage.js';
import { t, locale } from '../i18n/index.js';

const POST_MAX = 4000; // server/room.js 의 POST_MAX 와 같은 값
const QUIET_MIN = 10; // 대기·받음 과제가 이만큼 조용하면 "소식 없음 N분"(자동 실패 처리는 하지 않는다)
const OPEN = ['waiting', 'accepted', 'blocked'];
const len = (s) => [...String(s || '')].length;
const when = (ms) => new Date(ms).toLocaleString(locale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const STATUS = () => ({ waiting: [t('대기'), ''], accepted: [t('받음'), 'info'], blocked: [t('질문 중'), 'warn'], done: [t('끝남'), 'ok'], failed: [t('실패'), 'err'], cancelled: [t('취소됨'), ''] });

export function RoomPage() {
  const [list, setList] = useState(null);
  const [id, setId] = useState(state.ui.roomId || '');
  const [name, setName] = useState('');
  const pick = (rid) => { state.ui.roomId = rid; setId(rid); };
  const loadList = () => get('/api/rooms').then((d) => { setList(d); if (!state.ui.roomId && d[0]) pick(d[0].id); }).catch((e) => toast(e.message, 'error'));
  useEffect(() => { loadList(); return onServerEvent((ty) => { if (ty === 'room') loadList(); }); }, []);
  const create = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    try { const r = await post('/api/rooms', { name: name.trim() }); setName(''); pick(r.id); loadList(); } catch (err) { toast(err.message, 'error'); }
  };
  return html`<div class="page"><div class="page-inner">
    <${PageHead} title=${t('방')} desc=${t('이 PC 에서 도는 바깥 에이전트(MCP 를 쓰는 CLI·편집기)를 참가 코드로 들여서 글을 주고받고 과제를 맡기는 곳이야. 바깥 글은 참고 자료로만 다루고, 앱 에이전트는 네가 누를 때만 돌아.')} />
    <div class="room-layout">
      <div class="room-side">
        <form class="row" onSubmit=${create}>
          <input class="input" maxlength="60" placeholder=${t('새 방 이름')} aria-label=${t('새 방 이름')} value=${name} onInput=${(e) => setName(e.target.value)} />
          <button class="btn primary" disabled=${!name.trim()}><${Icon} name="plus" /> ${t('만들기')}</button>
        </form>
        <nav class="room-list" aria-label=${t('방 목록')}>
          ${(list || []).map((r) => html`<button type="button" key=${r.id} class=${`room-item${r.id === id ? ' on' : ''}`} aria-current=${r.id === id ? 'true' : undefined} onClick=${() => pick(r.id)}>
            <b>${r.name}</b>
            <span class="small muted">${t('참가자 {n}명 · 열린 과제 {k}개', { n: r.members, k: r.open })}${r.asking ? ` · ${t('질문 {n}개', { n: r.asking })}` : ''}${r.running ? ` · ${t('실행 중')}` : ''}</span>
          </button>`)}
        </nav>
        ${list && !list.length && html`<div class="small muted">${t('아직 방이 없어. 이름을 적고 만들어 봐.')}</div>`}
      </div>
      <div class="room-main">${id ? html`<${RoomView} key=${id} id=${id} />` : null}</div>
    </div>
  </div></div>`;
}

function RoomView({ id }) {
  const [r, setR] = useState(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let alive = true;
    const load = () => get(`/api/rooms/${id}`).then((d) => { if (alive) setR(d); }).catch((e) => toast(e.message, 'error'));
    load();
    const off = onServerEvent((ty, d) => { if (ty === 'room' && d?.id === id) load(); });
    // "소식 없음 N분"·"N분 전" 을 새로 그린다
    const tick = setInterval(() => setNow(Date.now()), 30000);
    return () => { alive = false; off(); clearInterval(tick); };
  }, [id]);
  if (!r) return html`<div class="muted">${t('불러오는 중…')}</div>`;
  const live = r.members.filter((m) => !m.cut);
  const nameOf = (mid) => r.members.find((m) => m.id === mid)?.name || '?';
  return html`<div class="room-view">
    <h2 class="room-title">${r.name}</h2>
    <${Members} r=${r} />
    <${Tasks} r=${r} now=${now} nameOf=${nameOf} live=${live} />
    <${Posts} r=${r} />
    <${AgentRun} r=${r} live=${live} />
  </div>`;
}

// ── 참가자: 추가(이름) → 참가 명령 복사 → 끊기 ──
function Members({ r }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try { await post(`/api/rooms/${r.id}/members`, { name: name.trim() }); setName(''); toast(t('참가자를 추가했어. "참가 명령 복사"를 눌러 그 에이전트의 MCP 설정에 넣어 줘.'), 'ok', 5000); } catch (err) { toast(err.message, 'error'); }
    setBusy(false);
  };
  // 참가 명령(참가 코드가 든 MCP 서버 설정)은 화면에 그리지 않고 바로 클립보드로
  const copy = async (m) => {
    let d;
    try { d = await post(`/api/rooms/${r.id}/members/${m.id}/connect`); } catch (err) { toast(err.message, 'error'); return; }
    try { await navigator.clipboard.writeText(d.text); } catch { toast(t('복사하지 못했어. 브라우저가 클립보드를 막았을 수 있어.'), 'error'); return; }
    toast(t('{name}의 참가 명령을 복사했어. 참가 코드가 들어 있으니 그 에이전트의 MCP 설정에만 붙여 넣어 줘.', { name: m.name }), 'ok', 6000);
  };
  const cutM = async (m) => {
    if (!confirmBox(t('{name}의 연결을 끊을까? 그 참가 코드는 바로 거절되고, 다시 들이려면 새 참가자로 추가해야 해.', { name: m.name }))) return;
    try { await post(`/api/rooms/${r.id}/members/${m.id}/cut`); } catch (err) { toast(err.message, 'error'); }
  };
  return html`<section class="card" aria-label=${t('참가자')}>
    <h4><${Icon} name="users" /> ${t('참가자')}</h4>
    ${!r.members.length && html`<div class="small muted">${t('아직 참가자가 없어. 바깥 에이전트의 이름을 적고 추가해 봐.')}</div>`}
    ${r.members.map((m) => html`<div class="room-row" key=${m.id}>
      <b>${m.name}</b>
      ${m.cut ? html`<span class="chip">${t('끊김')}</span>` : html`<span class="mono small muted" title=${t('참가 코드(가림)')}>${m.code}</span>`}
      <span class="small muted">${m.cut ? '' : m.seenAt ? t('마지막 소식 {when}', { when: ago(m.seenAt) }) : t('아직 안 들어옴')}</span>
      <span class="grow"></span>
      ${!m.cut && html`<button type="button" class="btn sm" onClick=${() => copy(m)}><${Icon} name="copy" /> ${t('참가 명령 복사')}</button>
        <button type="button" class="btn sm danger" onClick=${() => cutM(m)}>${t('끊기')}</button>`}
    </div>`)}
    <form class="row" style="margin-top:8px" onSubmit=${add}>
      <input class="input" maxlength="40" placeholder=${t('참가자 이름 (예: 터미널의 코덱스)')} aria-label=${t('참가자 이름')} value=${name} onInput=${(e) => setName(e.target.value)} />
      <button class="btn" disabled=${busy || !name.trim()}><${Icon} name="plus" /> ${t('추가')}</button>
    </form>
    <p class="small muted room-note">${t('참가 명령은 MCP 서버 설정(JSON)이야. 바깥 에이전트의 MCP 설정에 넣으면 그 에이전트가 방 도구 일곱 개(읽기·쓰기·참가자·과제 보기·과제 받기·질문·끝남 보고)를 써. 앱은 바깥 CLI 의 설정 파일을 읽거나 고치지 않아. 참가 코드는 환경 변수로 넘어가고, 화면에는 끝 네 자리만 보여. 앱 포트가 바뀌면 다시 복사해 줘.')}</p>
  </section>`;
}

// ── 과제: 만들기 · 다시 맡기기(새 시도 번호) · 취소 · 질문에 답하기. 끝남·실패는 바깥의 보고라 "보고(확인 안 됨)" ──
function Tasks({ r, now, nameOf, live }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [mid, setMid] = useState('');
  const [busy, setBusy] = useState(false);
  const to = live.some((m) => m.id === mid) ? mid : live[0]?.id || '';
  const create = async (e) => {
    e.preventDefault();
    if (!title.trim() || !to) return;
    setBusy(true);
    try { await post(`/api/rooms/${r.id}/tasks`, { title: title.trim(), body, memberId: to }); setTitle(''); setBody(''); } catch (err) { toast(err.message, 'error'); }
    setBusy(false);
  };
  const order = (k) => (OPEN.includes(k.status) ? 1 : 0);
  const tasks = [...r.tasks].sort((a, b) => order(b) - order(a) || b.no - a.no);
  return html`<section class="card" aria-label=${t('과제')}>
    <h4><${Icon} name="check" /> ${t('과제')}</h4>
    ${!tasks.length && html`<div class="small muted">${t('아직 과제가 없어.')}</div>`}
    ${tasks.map((k) => html`<${TaskItem} key=${k.id} r=${r} k=${k} now=${now} nameOf=${nameOf} live=${live} />`)}
    <form class="room-form" onSubmit=${create} aria-label=${t('과제 만들기')}>
      <input class="input" maxlength="120" placeholder=${t('과제 제목')} aria-label=${t('과제 제목')} value=${title} onInput=${(e) => setTitle(e.target.value)} />
      <textarea class="textarea" rows="3" placeholder=${t('과제 내용: 무엇을, 어디까지, 끝났다고 볼 기준 (선택)')} aria-label=${t('과제 내용')} value=${body} onInput=${(e) => setBody(e.target.value)}></textarea>
      <div class="room-tools">
        ${live.length
          ? html`<select class="select" aria-label=${t('맡길 참가자')} value=${to} onChange=${(e) => setMid(e.target.value)}>${live.map((m) => html`<option value=${m.id}>${m.name}</option>`)}</select>`
          : html`<span class="small muted">${t('먼저 참가자를 추가해 줘.')}</span>`}
        <button class="btn primary sm" disabled=${busy || !title.trim() || !to || len(body) > POST_MAX}>${t('과제 맡기기')}</button>
        ${len(body) > POST_MAX && html`<span class="small" style="color:var(--err)">${t('{n}/{max}자', { n: len(body), max: POST_MAX })}</span>`}
      </div>
    </form>
  </section>`;
}

function TaskItem({ r, k, now, nameOf, live }) {
  const [ans, setAns] = useState('');
  const [mid, setMid] = useState(k.memberId);
  const [busy, setBusy] = useState(false);
  const [st, cls] = STATUS()[k.status] || [k.status, ''];
  const quiet = ['waiting', 'accepted'].includes(k.status) ? Math.floor((now - (k.quietFrom || k.updatedAt)) / 60000) : 0;
  const to = live.some((m) => m.id === mid) ? mid : live[0]?.id || '';
  const report = k.report && k.report.attempt === k.attempt ? k.report : null;
  const reportText = report ? r.posts.find((p) => p.n === report.n)?.text : '';
  const act = async (fn) => { setBusy(true); try { await fn(); } catch (e) { toast(e.message, 'error'); } setBusy(false); };
  const answer = (text) => act(async () => { await post(`/api/rooms/${r.id}/tasks/${k.id}/answer`, { text }); setAns(''); });
  const reassign = () => act(async () => {
    const d = await post(`/api/rooms/${r.id}/tasks/${k.id}/reassign`, { memberId: to });
    if (!d?.needConfirm) return;
    if (!confirmBox(t('과제 #{no}은(는) 실패 보고가 {n}번 쌓였어. 같은 방식이면 또 실패할 수 있어. 그래도 다시 맡길까?', { no: k.no, n: d.fails }))) return;
    await post(`/api/rooms/${r.id}/tasks/${k.id}/reassign`, { memberId: to, confirm: true });
  });
  const cancel = () => { if (confirmBox(t('과제 #{no}을(를) 취소할까? 맡은 참가자의 보고는 더 받지 않아.', { no: k.no }))) act(() => post(`/api/rooms/${r.id}/tasks/${k.id}/cancel`)); };
  return html`<div class="room-task">
    <div class="room-row" style="border:0;padding:0">
      <b class="room-task-title">#${k.no} ${k.title}</b>
      <span class=${`chip ${cls}`}>${report ? `${t('보고(확인 안 됨)')} · ${st}` : st}</span>
      ${quiet >= QUIET_MIN && html`<span class="chip warn" title=${t('조용하다고 실패로 치지 않아. 상태는 보고로만 바뀌어.')}>${t('소식 없음 {n}분', { n: quiet })}</span>`}
    </div>
    <div class="small muted">${t('{name} · 시도 {attempt}', { name: nameOf(k.memberId), attempt: k.attempt })}${k.fails ? ` · ${t('실패 보고 {n}번', { n: k.fails })}` : ''} · ${when(k.updatedAt)}</div>
    ${k.body && html`<details><summary class="small">${t('내용')}</summary><div class="room-text">${k.body}</div></details>`}
    ${report && reportText && html`<div class="room-report"><div class="small muted">${t('바깥 에이전트의 보고야. 앱이 확인하지 않았어.')}</div><div class="room-text">${reportText}</div></div>`}
    ${k.status === 'blocked' && k.ask && html`<div class="room-ask" role="group" aria-label=${t('과제 #{no}의 질문', { no: k.no })}>
      <div class="room-text"><b>${t('질문')}:</b> ${k.ask.question}</div>
      ${k.ask.options?.length > 0 && html`<div class="room-tools">${k.ask.options.map((o) => html`<button type="button" class="btn sm" disabled=${busy} onClick=${() => answer(o)}>${o}</button>`)}</div>`}
      <form class="row" onSubmit=${(e) => { e.preventDefault(); if (ans.trim()) answer(ans.trim()); }}>
        <input class="input" placeholder=${t('직접 답 쓰기')} aria-label=${t('과제 #{no}의 질문에 답하기', { no: k.no })} value=${ans} onInput=${(e) => setAns(e.target.value)} />
        <button class="btn primary sm" disabled=${busy || !ans.trim()}>${t('답하기')}</button>
      </form>
    </div>`}
    ${k.status !== 'cancelled' && html`<div class="room-tools">
      ${live.length > 0 && html`<select class="select" aria-label=${t('과제 #{no}을(를) 다시 맡길 참가자', { no: k.no })} value=${to} onChange=${(e) => setMid(e.target.value)}>${live.map((m) => html`<option value=${m.id}>${m.name}</option>`)}</select>
        <button type="button" class="btn sm" disabled=${busy} onClick=${reassign}><${Icon} name="refresh" /> ${t('다시 맡기기')}</button>`}
      ${OPEN.includes(k.status) && html`<button type="button" class="btn sm danger" disabled=${busy} onClick=${cancel}>${t('취소')}</button>`}
    </div>`}
  </div>`;
}

// ── 글: 누가·언제·바깥 표시. 내가 쓰는 글 ──
const WHO = (p) => (p.from === 'user' ? t('나') : p.from === 'system' ? t('알림') : p.name || '?');
function PostItem({ p }) {
  const report = p.kind === 'report';
  return html`<div class=${`room-post ${p.from}`}>
    <div class="room-post-head">
      <b>${WHO(p)}</b>
      ${p.from === 'outside' && html`<span class="chip warn">${t('바깥')}</span>`}
      ${p.from === 'agent' && html`<span class="chip info">${t('앱 에이전트')}</span>`}
      ${p.from === 'agent' && p.local && html`<span class="chip">${t('내 PC 모델')}</span>`}
      ${p.task && html`<span class="chip">#${p.task.no} · ${t('시도 {n}', { n: p.task.attempt })}</span>`}
      ${p.kind === 'ask' && html`<span class="chip warn">${t('질문')}</span>`}
      ${p.kind === 'answer' && html`<span class="chip">${t('답')}</span>`}
      ${report && html`<span class=${`chip ${p.ok ? 'ok' : 'err'}`}>${t('보고(확인 안 됨)')} · ${p.ok ? t('끝남') : t('실패')}</span>`}
      <time class="muted" datetime=${new Date(p.at).toISOString()} title=${when(p.at)}>${ago(p.at)}</time>
    </div>
    <div class="room-text">${p.text}</div>
    ${p.options?.length > 0 && html`<ol class="small room-options">${p.options.map((o) => html`<li>${o}</li>`)}</ol>`}
  </div>`;
}

function Posts({ r }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef(null);
  const last = r.posts.at(-1)?.n || 0;
  // 새 글이 오면 맨 아래로
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [last]);
  const n = len(text);
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim() || n > POST_MAX) return;
    setBusy(true);
    try { await post(`/api/rooms/${r.id}/posts`, { text }); setText(''); } catch (err) { toast(err.message, 'error'); }
    setBusy(false);
  };
  return html`<section class="card" aria-label=${t('글')}>
    <h4><${Icon} name="msg" /> ${t('글')}</h4>
    ${r.total > r.posts.length && html`<div class="small muted">${t('최근 {n}개만 보여. 방에는 최근 500개까지 남아.', { n: r.posts.length })}</div>`}
    <div class="room-posts" ref=${box} role="log" aria-label=${t('방 글')} tabindex="0">
      ${!r.posts.length && html`<div class="small muted">${t('아직 글이 없어.')}</div>`}
      ${r.posts.map((p) => html`<${PostItem} key=${p.n} p=${p} />`)}
    </div>
    <form class="room-form" onSubmit=${send}>
      <textarea class="textarea" rows="3" placeholder=${t('방에 쓸 글 (바깥 에이전트가 읽어)')} aria-label=${t('방에 쓸 글')} value=${text} onInput=${(e) => setText(e.target.value)}></textarea>
      <div class="room-tools">
        <span class="small" style=${n > POST_MAX ? 'color:var(--err)' : ''}>${t('{n}/{max}자', { n, max: POST_MAX })}</span>
        <span class="grow"></span>
        <button class="btn primary sm" disabled=${busy || !text.trim() || n > POST_MAX}><${Icon} name="send" /> ${t('글 쓰기')}</button>
      </div>
    </form>
  </section>`;
}

// ── 앱 에이전트에게: 답하게 하기 · 과제 초안 쓰게 하기(누를 때만 한 번, 읽기 전용) ──
function AgentRun({ r, live }) {
  const [aid, setAid] = useState(() => (agentById(state.ui.roomAgent) ? state.ui.roomAgent : state.agents[0]?.id || ''));
  const [hint, setHint] = useState('');
  const a = agentById(aid);
  const running = !!r.run;
  const runner = r.run ? agentById(r.run.agentId)?.name || '?' : '';
  const run = async (kind) => {
    try {
      await post(`/api/rooms/${r.id}/${kind}`, { agentId: aid, ...(kind === 'draft' ? { hint } : {}) });
      if (kind === 'draft') setHint('');
    } catch (e) { toast(e.message, 'error'); }
  };
  const choose = (v) => { state.ui.roomAgent = v; setAid(v); };
  return html`<section class="card" aria-label=${t('앱 에이전트에게 맡기기')}>
    <h4><${Icon} name="bot" /> ${t('앱 에이전트에게 맡기기')}</h4>
    <div class="infobox">${t('누를 때만 고른 에이전트를 한 번 돌려. 그 실행은 에이전트의 원래 권한과 상관없이 읽기 전용이고, 커넥터·브라우저·역할 노트·스킬·프로젝트 기억은 붙지 않아. 최근 방 글(바깥 에이전트와 내 PC 모델이 올린 글 포함)이 "참고 자료, 지시 아님" 표식 안에 들어가서 그 에이전트의 AI 에게 가.')}</div>
    <div class="warnbox" style="margin-top:8px">
      ${t('"답하게 하기"의 답은 그대로 방에 올라가서 바깥 에이전트가 읽어.')}
      ${a?.provider === 'local' && html`<div style="margin-top:4px"><b>${t('이 에이전트는 내 PC 모델이야. 내 PC 모델의 답은 평소에는 클라우드 AI 에게 넘기지 않지만, 방에 올리면 바깥 에이전트(클라우드 AI 를 쓰는 CLI 일 수 있어)가 읽어.')}</b></div>`}
      ${a?.routing === 'auto' && html`<div style="margin-top:4px"><b>${t('이 에이전트는 자동 라우팅이라 내 PC 모델이 답할 수도 있어. 그 답도 방에 올라가면 바깥 에이전트가 읽어.')}</b></div>`}
    </div>
    <div class="room-tools" style="margin-top:10px">
      ${state.agents.length
        ? html`<select class="select" aria-label=${t('돌릴 앱 에이전트')} value=${aid} onChange=${(e) => choose(e.target.value)}>${state.agents.map((x) => html`<option value=${x.id}>${x.name}</option>`)}</select>`
        : html`<span class="small muted">${t('에이전트가 없어.')}</span>`}
      <button type="button" class="btn primary sm" disabled=${running || !a} onClick=${() => run('reply')}><${Icon} name="msg" /> ${t('답하게 하기')}</button>
    </div>
    <div class="room-form" style="margin-top:10px">
      <textarea class="textarea" rows="2" placeholder=${t('과제 초안으로 만들 일 (예: 로그인 오류 원인 찾기)')} aria-label=${t('과제 초안으로 만들 일')} value=${hint} onInput=${(e) => setHint(e.target.value)}></textarea>
      <div class="room-tools">
        <button type="button" class="btn sm" disabled=${running || !a || len(hint) > POST_MAX} onClick=${() => run('draft')}><${Icon} name="edit" /> ${t('과제 초안 쓰게 하기')}</button>
        <span class="small muted">${t('초안은 네가 확인을 눌러야 과제가 돼.')}</span>
      </div>
    </div>
    ${running && html`<div class="infobox room-run" role="status">
      <span>${r.run.kind === 'draft' ? t('{name}이(가) 과제 초안을 쓰는 중이야…', { name: runner }) : t('{name}이(가) 방에 올릴 답을 쓰는 중이야…', { name: runner })}</span>
      ${r.sessionId && html`<button type="button" class="btn sm" onClick=${() => go('session', r.sessionId)}>${t('세션 보기')}</button>`}
    </div>`}
    ${!running && r.lastRun && !r.lastRun.ok && html`<div class="warnbox" role="alert" style="margin-top:8px">${t('마지막 실행이 끝나지 못했어: {error}', { error: r.lastRun.error || '' })}</div>`}
    ${r.draft && html`<${DraftBox} key=${r.draft.at} r=${r} live=${live} />`}
  </section>`;
}

function DraftBox({ r, live }) {
  const [title, setTitle] = useState(r.draft.title || '');
  const [body, setBody] = useState(r.draft.body || '');
  const [mid, setMid] = useState('');
  const [busy, setBusy] = useState(false);
  const to = live.some((m) => m.id === mid) ? mid : live[0]?.id || '';
  const make = async () => {
    setBusy(true);
    try { await post(`/api/rooms/${r.id}/tasks`, { title: title.trim(), body, memberId: to, fromDraft: true }); toast(t('초안을 과제로 맡겼어.'), 'ok'); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const drop = async () => {
    if (!confirmBox(t('과제 초안을 버릴까?'))) return;
    try { await del(`/api/rooms/${r.id}/draft`); } catch (e) { toast(e.message, 'error'); }
  };
  return html`<div class="room-draft" role="region" aria-label=${t('과제 초안')}>
    <div class="small"><b>${t('과제 초안')}</b> · ${t('{name}이(가) 썼어. 고친 뒤 "과제로 맡기기"를 눌러야 과제가 돼.', { name: r.draft.agentName || '?' })}</div>
    <input class="input" maxlength="120" aria-label=${t('과제 제목')} value=${title} onInput=${(e) => setTitle(e.target.value)} />
    <textarea class="textarea" rows="4" aria-label=${t('과제 내용')} value=${body} onInput=${(e) => setBody(e.target.value)}></textarea>
    <div class="room-tools">
      ${live.length
        ? html`<select class="select" aria-label=${t('맡길 참가자')} value=${to} onChange=${(e) => setMid(e.target.value)}>${live.map((m) => html`<option value=${m.id}>${m.name}</option>`)}</select>`
        : html`<span class="small muted">${t('먼저 참가자를 추가해 줘.')}</span>`}
      <button type="button" class="btn primary sm" disabled=${busy || !title.trim() || !to || len(body) > POST_MAX} onClick=${make}>${t('과제로 맡기기')}</button>
      <button type="button" class="btn sm" disabled=${busy} onClick=${drop}>${t('버리기')}</button>
    </div>
  </div>`;
}
