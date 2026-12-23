// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 방(결정 0035): 이 PC 의 바깥 에이전트(MCP 를 쓰는 CLI·편집기)가 참가 코드로 들어와 글을 주고받고 과제를 받는 곳.
// 참가 코드는 화면에 끝 네 자리만 보이고, 참가 명령은 복사 단추로만 꺼낸다(화면에 그리지 않는다. 클립보드가 막혔을 때만 그 한 번 선택 상자로 보여 준다).
// 앱 에이전트 실행은 사용자가 누른 "답하게 하기"·"과제 초안 쓰게 하기" 하나씩뿐이고, 과제 상태는 바깥 보고와 사용자의 다시 맡기기·취소·답하기로만 바뀐다
import { useEffect, useRef, useState } from 'preact/hooks';
import { html, Icon, ago, confirmBox, Modal } from '../ui.js';
import { state, go, toast, onServerEvent, agentById } from '../state.js';
import { get, post, del } from '../api.js';
import { PageHead } from './manage.js';
import { t, locale } from '../i18n/index.js';

const POST_MAX = 4000; // server/room.js 의 POST_MAX 와 같은 값
const QUIET_MIN = 10; // 대기·받음 과제가 이만큼 조용하면 "소식 없음 N분"(자동 실패 처리는 하지 않는다)
const OPEN = ['waiting', 'accepted', 'blocked'];
const len = (s) => [...String(s || '')].length;
const when = (ms) => new Date(ms).toLocaleString(locale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const STATUS = () => ({ waiting: [t('받기 전'), ''], accepted: [t('받음'), 'info'], blocked: [t('질문 중'), 'warn'], done: [t('끝남'), 'ok'], failed: [t('실패함'), 'err'], cancelled: [t('취소됨'), ''] });

export function RoomPage() {
  const [list, setList] = useState(null);
  const [id, setId] = useState(state.ui.roomId || '');
  const [name, setName] = useState('');
  const pick = (rid) => { state.ui.roomId = rid; setId(rid); };
  const loadList = () => get('/api/rooms').then((d) => { setList(d); if (!state.ui.roomId && d[0]) pick(d[0].id); }).catch((e) => toast(e.message, 'error'));
  // hello: 서버 이벤트가 다시 이어졌다(끊긴 사이의 방 이벤트를 놓쳤을 수 있어 다시 읽는다)
  useEffect(() => { loadList(); return onServerEvent((ty) => { if (ty === 'room' || ty === 'hello') loadList(); }); }, []);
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
    const off = onServerEvent((ty, d) => { if ((ty === 'room' && d?.id === id) || ty === 'hello') load(); });
    // "소식 없음 N분"·"N분 전" 을 새로 그린다
    const tick = setInterval(() => setNow(Date.now()), 30000);
    return () => { alive = false; off(); clearInterval(tick); };
  }, [id]);
  if (!r) return html`<div class="muted">${t('불러오는 중…')}</div>`;
  const live = r.members.filter((m) => !m.cut);
  const nameOf = (mid) => r.members.find((m) => m.id === mid)?.name || '?';
  const gone = new Set(r.members.filter((m) => m.cut).map((m) => m.id)); // 끊긴 참가자
  return html`<div class="room-view">
    <h2 class="room-title">${r.name}</h2>
    <${Members} r=${r} />
    <${Tasks} r=${r} now=${now} nameOf=${nameOf} live=${live} gone=${gone} />
    <${Posts} r=${r} />
    <${AgentRun} r=${r} live=${live} />
  </div>`;
}

// ── 참가자: 추가(이름) → 참가 명령 복사 → 끊기 ──
function Members({ r }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(null); // 클립보드가 막혀서 한 번 보여 줄 참가 명령 { name, text }
  const [cutting, setCutting] = useState(null); // 끊기 확인 창의 참가자
  const add = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try { await post(`/api/rooms/${r.id}/members`, { name: name.trim() }); setName(''); toast(t('참가자를 추가했어. "참가 명령 복사"를 눌러 그 에이전트의 MCP 설정에 넣어 줘.'), 'ok', 5000); } catch (err) { toast(err.message, 'error'); }
    setBusy(false);
  };
  // 참가 명령(참가 코드가 든 MCP 서버 설정)은 화면에 그리지 않고 바로 클립보드로. 누를 때마다 서버가 새 코드를 만든다(먼저 복사한 코드는 막힌다).
  // 클립보드 쓰기는 누른 그 순간(사용자 동작 안)에 부르고 내용은 서버 답이 오면 채운다(ClipboardItem 에 Promise). 그게 없으면 답을 받은 뒤 writeText.
  // 둘 다 막히면 그 명령을 한 번만 선택 상자로 보여 준다(닫으면 사라지고 다시 안 보인다)
  // format: json(MCP 서버 설정) · claude(Claude Code 의 claude mcp add 명령) · codex(Codex config.toml 항목). 형식은 결정 0035 개정(2026-12-08) 참고
  const copy = async (m, format = 'json') => {
    const req = post(`/api/rooms/${r.id}/members/${m.id}/connect`, { format });
    const wrote = typeof ClipboardItem === 'function' && navigator.clipboard?.write
      ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': req.then((d) => new Blob([d.text], { type: 'text/plain' })) })]).then(() => true, () => false)
      : null;
    let d;
    try { d = await req; } catch (err) { toast(err.message, 'error'); return; }
    const ok = wrote ? await wrote : await (navigator.clipboard?.writeText(d.text).then(() => true, () => false) ?? false);
    if (!ok) { setShown({ name: m.name, text: d.text, format }); return; }
    const v = { name: m.name, key: d.oldKey || d.key }; // 옛 항목을 뺄 때 쓰는 이름은 먼저 복사한 설정의 이름(참가자를 붙이기 전에 복사했으면 예전 이름)
    toast(format === 'claude' ? (d.replaced
      ? t('{name}의 Claude Code 용 명령을 새 코드로 복사했어. 먼저 복사한 코드는 이제 막혀. 그 폴더에서 `claude mcp remove {key}` 로 옛 항목을 뺀 뒤 붙여 넣어 실행해 줘.', v)
      : t('{name}의 Claude Code 용 명령을 복사했어. 그 에이전트가 일할 폴더에서 터미널(Windows 는 명령 프롬프트)에 붙여 넣어 실행해 줘.', v))
      : format === 'codex' ? (d.replaced
        ? t('{name}의 Codex 용 설정을 새 코드로 복사했어. 먼저 복사한 코드는 이제 막혀. 그 폴더의 .codex/config.toml 에 있는 옛 항목을 이걸로 바꿔 줘.', v)
        : t('{name}의 Codex 용 설정을 복사했어. 그 에이전트가 일할 폴더의 .codex/config.toml 에 붙여 넣고, 그 파일은 커밋하지 마.', v))
        : d.replaced
          ? t('{name}의 참가 명령을 새 코드로 복사했어. 먼저 복사한 설정의 코드는 이제 막혀. 그 에이전트의 MCP 설정을 바꿔 줘.', v)
          : t('{name}의 참가 명령을 복사했어. 참가 코드가 들어 있으니 그 에이전트가 일하는 폴더에만 걸리는 MCP 설정(커밋되지 않는 곳)에 붙여 넣어 줘.', v), 'ok', 7000);
  };
  const doCut = async () => {
    const m = cutting;
    setCutting(null);
    try { await post(`/api/rooms/${r.id}/members/${m.id}/cut`); } catch (err) { toast(err.message, 'error'); }
  };
  const openOf = (m) => r.tasks.filter((k) => k.memberId === m.id && OPEN.includes(k.status)).length;
  return html`<section class="card" aria-label=${t('참가자')}>
    <h4><${Icon} name="users" /> ${t('참가자')}</h4>
    ${!r.members.length && html`<div class="small muted">${t('아직 참가자가 없어. 바깥 에이전트의 이름을 적고 추가해 봐.')}</div>`}
    ${r.members.map((m) => html`<div class="room-row" key=${m.id}>
      <b>${m.name}</b>
      ${m.cut ? html`<span class="chip">${t('끊김')}</span>` : m.code ? html`<span class="mono small muted" title=${t('참가 코드(가림)')}>${m.code}</span>` : ''}
      <span class="small muted">${m.cut ? '' : !m.code ? t('참가 명령을 아직 안 복사함') : m.seenAt ? t('마지막 소식 {when}', { when: ago(m.seenAt) }) : t('아직 안 들어옴')}</span>
      <span class="grow"></span>
      ${!m.cut && html`<button type="button" class="btn sm" title=${t('누를 때마다 새 참가 코드를 만들어. 먼저 복사한 설정의 코드는 그때 막혀.')} onClick=${() => copy(m)}><${Icon} name="copy" /> ${t('참가 명령 복사')}</button>
        <button type="button" class="btn sm" title=${t('claude mcp add 명령(로컬 범위)을 복사해. 누를 때마다 새 참가 코드를 만들어.')} onClick=${() => copy(m, 'claude')}><${Icon} name="copy" /> ${t('Claude Code 용 명령 복사')}</button>
        <button type="button" class="btn sm" title=${t('Codex config.toml 의 MCP 서버 항목을 복사해. 누를 때마다 새 참가 코드를 만들어.')} onClick=${() => copy(m, 'codex')}><${Icon} name="copy" /> ${t('Codex 용 설정 복사')}</button>
        <button type="button" class="btn sm danger" onClick=${() => setCutting(m)}>${t('끊기')}</button>`}
    </div>`)}
    <form class="row" style="margin-top:8px" onSubmit=${add}>
      <input class="input" maxlength="40" placeholder=${t('참가자 이름 (예: 터미널의 코덱스)')} aria-label=${t('참가자 이름')} value=${name} onInput=${(e) => setName(e.target.value)} />
      <button class="btn" disabled=${busy || !name.trim()}><${Icon} name="plus" /> ${t('추가')}</button>
    </form>
    <p class="small muted room-note">${t('참가 명령은 MCP 서버 설정(JSON)이야. 바깥 에이전트가 일하는 폴더에만 걸리는 MCP 설정에 넣어 줘(프로젝트에 커밋되는 설정 파일에는 넣지 마). 그러면 그 에이전트가 방 도구 일곱 개(읽기·쓰기·참가자·과제 보기·과제 받기·질문·끝남 보고)를 써. 앱도 쓰는 CLI(Claude Code·Codex)의 사용자 범위에 넣으면 앱이 띄우는 그 CLI 에도 이 방 도구가 붙을 수 있어서 폴더 범위를 권해(앱은 Claude 실행과 0.172.0 이상의 Codex 실행에서 막아). 방의 글·질문·보고는 방의 모든 참가자가 읽어. 앱은 바깥 CLI 의 설정 파일을 읽거나 고치지 않아. 참가 코드는 환경 변수로 넘어가고, 앱은 코드의 해시와 끝 네 자리만 저장해. 누를 때마다 새 코드를 만들고 먼저 복사한 코드는 막히니, 다시 복사했으면 그 설정도 바꿔 줘. 앱 포트가 바뀌어도 다시 복사해 줘.')}</p>
    <details class="small room-note"><summary>${t('CLI 별로 넣는 법')}</summary>
      <ul>
        <li>${t('Claude Code: "Claude Code 용 명령 복사"를 누르고, 그 에이전트가 일할 폴더에서 터미널(Windows 는 명령 프롬프트)에 붙여 넣어 실행해. 로컬 범위(--scope local)라 그 폴더에서만, 너에게만 붙고 커밋되는 .mcp.json 이 아니라 ~/.claude.json 에 저장돼. 명령에 참가 코드가 들어 있어서 셸 기록에 남을 수 있어. Windows PowerShell 이 `--` 를 그대로 넘기는지는 확인 못 해서 명령 프롬프트를 권해.')}</li>
        <li>${t('Codex: "Codex 용 설정 복사"를 누르고, 그 에이전트가 일할 폴더의 .codex/config.toml 에 붙여 넣어(Codex 는 신뢰한 프로젝트에서만 이 파일을 읽어). 참가 코드가 들어 있으니 그 파일은 커밋하지 말고 .gitignore 에 넣어 줘. 앱이 그 폴더에서 Codex 를 돌릴 때 탐지한 Codex 가 0.172.0 이상이면 방 서버를 끄고 돌려(Codex 소스로 확인했고 실제 실행으로는 아직 확인 못 했어). 판을 모르거나 그보다 옛 판이면 못 꺼서 그 Codex 에도 방 도구가 붙으니, 앱이 Codex 로 일할 폴더에는 넣지 않는 게 안전해.')}</li>
        <li>${t('그 밖의 MCP 클라이언트: "참가 명령 복사"(JSON)를 그 프로그램의 MCP 설정 형식에 맞춰 넣어 줘. 다른 CLI 의 명령 형식은 확인 못 해서 따로 만들지 않았어.')}</li>
      </ul>
    </details>
    <p class="small muted room-note">${t('클라우드에서만 도는 AI 서비스는 방에 들어올 수 없어. 방에는 이 PC 에서 MCP 클라이언트로 도는 에이전트만 들어와(참가 도구가 이 PC 의 앱에 붙어서 동작해). 그런 AI 는 설정 → API 키·로컬 모델의 "API 키 모델 (OpenAI 호환)"(에이전트 편집에서 "API 프로필"로 고른다)이나 "ACP 에이전트"로 붙여 앱 안의 에이전트로 써 줘.')}</p>
    ${shown && html`<${ShownCommand} shown=${shown} onClose=${() => setShown(null)} />`}
    ${cutting && html`<${Modal} title=${t('{name}의 연결 끊기', { name: cutting.name })} onClose=${() => setCutting(null)} foot=${html`
      <button type="button" class="btn" onClick=${() => setCutting(null)}>${t('취소')}</button>
      <button type="button" class="btn danger" onClick=${doCut}>${t('끊기')}</button>`}>
      <p>${t('{name}의 연결을 끊을까? 그 참가 코드는 바로 거절되고, 다시 들이려면 새 참가자로 추가해야 해.', { name: cutting.name })}</p>
      ${openOf(cutting) > 0 && html`<p class="small muted">${t('맡은 열린 과제 {n}개는 그대로 남아. 끊은 뒤 다른 참가자에게 다시 맡기거나 취소해 줘.', { n: openOf(cutting) })}</p>`}
    </${Modal}>`}
  </section>`;
}

// 클립보드가 막혔을 때 한 번만 보이는 참가 명령(선택된 채로). 닫으면 화면에서 사라진다. "다시 복사해 보기"는 누른 동작 안에서 바로 클립보드에 쓴다
function ShownCommand({ shown, onClose }) {
  const box = useRef(null);
  useEffect(() => { const el = box.current; if (el) { el.focus(); el.select(); } }, []);
  const again = () => (navigator.clipboard ? navigator.clipboard.writeText(shown.text) : Promise.reject(new Error('no clipboard')))
    .then(() => { toast(t('복사했어'), 'ok', 1500); onClose(); }, () => toast(t('이번에도 막혔어. 상자의 글을 직접 복사해 줘.'), 'error'));
  return html`<${Modal} title=${t('{name}의 참가 명령', { name: shown.name })} onClose=${onClose} foot=${html`
    <button type="button" class="btn" onClick=${again}><${Icon} name="copy" /> ${t('다시 복사해 보기')}</button>
    <button type="button" class="btn primary" onClick=${onClose}>${t('닫기')}</button>`}>
    <div class="warnbox">${shown.format === 'claude' ? t('브라우저가 클립보드를 막아서 여기에 한 번만 보여 줘. 전부 선택돼 있으니 Ctrl+C(맥은 ⌘+C)로 복사해. 참가 코드가 든 명령이야. 그 에이전트가 일할 폴더에서 터미널에 붙여 넣어 실행해 줘. 창을 닫으면 다시 안 보여.')
      : shown.format === 'codex' ? t('브라우저가 클립보드를 막아서 여기에 한 번만 보여 줘. 전부 선택돼 있으니 Ctrl+C(맥은 ⌘+C)로 복사해. 참가 코드가 든 설정이야. 그 에이전트가 일할 폴더의 .codex/config.toml 에 붙여 넣고 커밋하지 마. 창을 닫으면 다시 안 보여.')
        : t('브라우저가 클립보드를 막아서 여기에 한 번만 보여 줘. 전부 선택돼 있으니 Ctrl+C(맥은 ⌘+C)로 복사해. 참가 코드가 들어 있으니 그 에이전트가 일하는 폴더에만 걸리는 MCP 설정(커밋되지 않는 곳)에 붙여 넣어 줘. 창을 닫으면 다시 안 보여.')}</div>
    <textarea ref=${box} class="textarea mono room-cmd" readonly rows="8" aria-label=${t('참가 명령(참가 코드 포함)')} onFocus=${(e) => e.currentTarget.select()} value=${shown.text}></textarea>
  </${Modal}>`;
}

// ── 과제: 만들기 · 다시 맡기기(새 시도 번호) · 취소 · 질문에 답하기. 끝남·실패는 바깥의 보고라 "보고(확인 안 됨)" ──
function Tasks({ r, now, nameOf, live, gone }) {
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
    ${tasks.map((k) => html`<${TaskItem} key=${k.id} r=${r} k=${k} now=${now} nameOf=${nameOf} live=${live} gone=${gone.has(k.memberId)} />`)}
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

// gone: 맡은 참가자가 끊겼다(열린 과제에 "담당 끊김", 질문에는 답 대신 다시 맡기기를 권한다)
function TaskItem({ r, k, now, nameOf, live, gone }) {
  const [ans, setAns] = useState('');
  const [mid, setMid] = useState(k.memberId);
  const [busy, setBusy] = useState(false);
  const [st, cls] = STATUS()[k.status] || [k.status, ''];
  const open = OPEN.includes(k.status);
  const quiet = !gone && ['waiting', 'accepted'].includes(k.status) ? Math.floor((now - (k.quietFrom || k.updatedAt)) / 60000) : 0;
  const to = live.some((m) => m.id === mid) ? mid : live[0]?.id || '';
  const report = k.report && k.report.attempt === k.attempt ? k.report : null;
  // 보고 본문은 과제에 남는다(방 글이 보관 밖으로 밀려나도). 본문이 없는 앞 판의 과제만 글에서 찾는다
  const reportText = report ? report.text || r.posts.find((p) => p.n === report.n)?.text || '' : '';
  const said = k.lastAnswer && k.lastAnswer.attempt === k.attempt ? k.lastAnswer : null; // 이번 시도에 내가 한 마지막 답
  const act = async (fn) => { setBusy(true); try { await fn(); } catch (e) { toast(e.message, 'error'); } setBusy(false); };
  // body: { text } 직접 쓴 답, { choice } 바깥 에이전트가 단 보기의 번호(1부터)
  const answer = (body) => act(async () => { await post(`/api/rooms/${r.id}/tasks/${k.id}/answer`, body); setAns(''); });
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
      ${gone && open && html`<span class="chip warn" title=${t('맡은 참가자를 끊었어. 다른 참가자에게 다시 맡기거나 취소해 줘.')}>${t('담당 끊김')}</span>`}
      ${quiet >= QUIET_MIN && html`<span class="chip warn" title=${t('조용하다고 실패로 치지 않아. 상태는 보고로만 바뀌어.')}>${t('소식 없음 {n}분', { n: quiet })}</span>`}
      ${k.origin?.kind === 'goal' && html`<span class="chip" title=${t('목표 실행이 이 과제를 보고로 기다려. 끝남·실패 보고와 질문은 그 목표 카드에도 보여.')}>${t('목표 카드 {id}', { id: k.origin.cardId })}</span>`}
    </div>
    <div class="small muted">${t('{name} · 시도 {attempt}', { name: nameOf(k.memberId), attempt: k.attempt })}${k.fails ? ` · ${t('실패 보고 {n}번', { n: k.fails })}` : ''} · ${when(k.updatedAt)}</div>
    ${k.body && html`<details><summary class="small">${t('내용')}</summary><div class="room-text">${k.body}</div></details>`}
    ${report && reportText && html`<div class="room-report"><div class="small muted">${t('바깥 에이전트의 보고야. 앱이 확인하지 않았어.')}</div><div class="room-text">${reportText}</div></div>`}
    ${said && html`<div class="room-report"><div class="small muted">${said.choice ? t('내 답(시도 {attempt}, 보기 {n}번)', { attempt: said.attempt, n: said.choice }) : t('내 답(시도 {attempt})', { attempt: said.attempt })}</div><div class="room-text">${said.text}</div></div>`}
    ${k.status === 'blocked' && k.ask && html`<div class="room-ask" role="group" aria-label=${t('과제 #{no}의 질문', { no: k.no })}>
      <div class="room-text"><b>${t('질문')}:</b> ${k.ask.question}</div>
      ${gone ? html`<div class="small">${t('맡은 참가자를 끊어서 답해도 받을 사람이 없어. 아래에서 다른 참가자에게 다시 맡기거나 취소해 줘.')}</div>` : html`
        ${k.ask.options?.length > 0 && html`<div class="room-tools">${k.ask.options.map((o, i) => html`<button type="button" class="btn sm" disabled=${busy} onClick=${() => answer({ choice: i + 1 })}>${i + 1}. ${o}</button>`)}</div>`}
        <form class="row" onSubmit=${(e) => { e.preventDefault(); if (ans.trim()) answer({ text: ans.trim() }); }}>
          <input class="input" placeholder=${t('직접 답 쓰기')} aria-label=${t('과제 #{no}의 질문에 답하기', { no: k.no })} value=${ans} onInput=${(e) => setAns(e.target.value)} />
          <button class="btn primary sm" disabled=${busy || !ans.trim()}>${t('답하기')}</button>
        </form>
        <div class="small muted">${t('답은 방 글로 남아서 방의 모든 참가자가 읽어.')}</div>`}
    </div>`}
    ${k.status !== 'cancelled' && html`<div class="room-tools">
      ${live.length > 0 && html`<select class="select" aria-label=${t('과제 #{no}을(를) 다시 맡길 참가자', { no: k.no })} value=${to} onChange=${(e) => setMid(e.target.value)}>${live.map((m) => html`<option value=${m.id}>${m.name}</option>`)}</select>
        <button type="button" class="btn sm" disabled=${busy} onClick=${reassign}><${Icon} name="refresh" /> ${t('다시 맡기기')}</button>`}
      ${open && html`<button type="button" class="btn sm danger" disabled=${busy} onClick=${cancel}>${t('취소')}</button>`}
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
      ${p.kind === 'answer' && html`<span class="chip">${p.choice ? t('답 · 보기 {n}번 고름', { n: p.choice }) : t('답 · 직접 씀')}</span>`}
      ${report && html`<span class=${`chip ${p.ok ? 'ok' : 'err'}`}>${t('보고(확인 안 됨)')} · ${p.ok ? t('끝남') : t('실패함')}</span>`}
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
    ${r.total > r.posts.length && html`<div class="small muted">${t('최근 {n}개만 보여. 방에는 최근 글이 500~600개 남아(과제의 보고와 답은 과제에 따로 남아).', { n: r.posts.length })}</div>`}
    <div class="room-posts" ref=${box} role="log" aria-label=${t('방 글')} tabindex="0">
      ${!r.posts.length && html`<div class="small muted">${t('아직 글이 없어.')}</div>`}
      ${r.posts.map((p) => html`<${PostItem} key=${p.n} p=${p} />`)}
    </div>
    <form class="room-form" onSubmit=${send}>
      <textarea class="textarea" rows="3" placeholder=${t('방에 쓸 글 (방의 모든 참가자가 읽어)')} aria-label=${t('방에 쓸 글')} value=${text} onInput=${(e) => setText(e.target.value)}></textarea>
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
  const [pick, setPick] = useState(() => state.ui.roomAgent || '');
  const [hint, setHint] = useState('');
  const aid = agentById(pick) ? pick : state.agents[0]?.id || ''; // 고른 에이전트가 지워졌으면 첫 에이전트(선택 상자와 실제로 돌릴 에이전트가 같게)
  const a = agentById(aid);
  const running = !!r.run;
  const runner = r.run ? agentById(r.run.agentId)?.name || '?' : '';
  const run = async (kind) => {
    try {
      await post(`/api/rooms/${r.id}/${kind}`, { agentId: aid, ...(kind === 'draft' ? { hint } : {}) });
      if (kind === 'draft') setHint('');
    } catch (e) { toast(e.message, 'error'); }
  };
  const choose = (v) => { state.ui.roomAgent = v; setPick(v); };
  return html`<section class="card" aria-label=${t('앱 에이전트에게 맡기기')}>
    <h4><${Icon} name="bot" /> ${t('앱 에이전트에게 맡기기')}</h4>
    <div class="infobox">${t('누를 때만 고른 에이전트를 한 번 돌려. 그 실행은 에이전트의 원래 권한과 상관없이 읽기 전용 설정으로 돌리고, 그 설정을 못 거는 AI 는 돌리지 않아. 앱이 붙이는 커넥터·브라우저 스위치·역할 노트·스킬·프로젝트 기억은 넣지 않아. Claude·Codex 는 가벼운 모드로 돌려서 네 CLI 설정·플러그인이 덜 붙지만, 네가 CLI 에 직접 붙인 MCP 가 다 꺼지는지는 확인하지 못했어. 읽기 전용이어도 AI 가 이 PC 의 파일을 읽을 수 있고, 그 내용이 답에 실릴 수 있어. 최근 방 글(바깥 에이전트와 내 PC 모델이 올린 글 포함)이 "참고 자료, 지시 아님" 표식 안에 들어가서 그 에이전트의 AI 에게 가.')}</div>
    <div class="warnbox" style="margin-top:8px">
      ${t('"답하게 하기"의 답은 그대로 방에 올라가서 방의 모든 참가자가 읽어. 답에 지금 쓰는 참가 코드나 앱 토큰·설정의 비밀값이 들어 있으면 올리지 않아.')}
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
    <div class="small muted">${t('방 글(바깥 에이전트가 쓴 글 포함)을 읽고 쓴 초안이야. 바깥 글의 요구가 섞였을 수 있으니 읽어 보고 고친 뒤 맡겨 줘.')}</div>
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
