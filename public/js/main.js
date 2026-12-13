// 앱 뼈대: 사이드바(세션·메뉴) + 메인 화면 라우팅 + 오른쪽 패널 + 토스트 + 단축키
import { render, Component } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { html, Icon, ago } from './ui.js';
import { state, useStore, boot, go, changed, toast, dropToast, holdToast, currentSession, agentById } from './state.js';
import { post, patch, put, del } from './api.js';
import { SessionView, RightPanel } from './views/session.js';
import { AgentsPage, AgentEditor, TeamsPage, ConnectorsPage, SkillsPage, PluginsPage } from './views/manage.js';
import { UsageDock } from './views/usagedock.js';
import { SettingsPage, UsagePage, PolicyNotice } from './views/settings.js';
import { RoutingPage } from './views/routing.js';
import { SchedulesPage } from './views/schedules.js';
import { WatchPage } from './views/watch.js';
import { BoardPage } from './views/board.js';
import { FeedPage } from './views/feed.js';
import { MemoryPage } from './views/memory.js';
import { BodySearch } from './views/search.js'; // 사이드바 검색의 "본문에서 찾은 것"(세션 본문 검색)
import { RoomPage } from './views/room.js';
import { HelpPage } from './views/help.js';
import { ImportModal } from './views/import.js';
import { t, setLang, getLang } from './i18n/index.js';
import { installContextMenu } from './contextmenu.js';
import { NARROW_SIDE, NARROW_RIGHT, escTarget, onActivate } from './a11y.js';
import { closeRightPanel } from './views/session.js';
import { sidebarGroups, waitingQueue, nextWaiting, needCount, needsAnswer, windowTitle, tidyOf, isNextKey, typingTarget } from './session-tidy.js';
import { tidyItems, whenText } from './tidy-actions.js';

// 사이드바가 본문을 덮는 폭(app.css 와 같은 값)
const narrow = () => matchMedia(NARROW_SIDE).matches;

const NAV = () => [
  ['feed', 'menu', t('세션 피드')], ['agents', 'bot', t('에이전트')], ['board', 'board', t('칸반 보드')], ['routing', 'spark', t('라우팅')], ['teams', 'users', t('팀 배치')], ['schedules', 'clock', t('예약 작업')], ['watch', 'eye', t('세션 구경')], ['rooms', 'msg', t('방')], ['memory', 'book', t('기억')], ['connectors', 'plug', t('커넥터')], ['skills', 'file', t('스킬')],
  ['plugins', 'puzzle', t('플러그인')], ['usage', 'chart', t('사용량')], ['settings', 'gear', t('설정')],
];

export async function newSession(extra = {}) {
  try {
    const s = await post('/api/sessions', extra);
    state.sessions = [{ ...s, messageCount: 0, preview: '' }, ...state.sessions.filter((x) => x.id !== s.id)];
    go('session', s.id);
    if (narrow()) state.ui.side = false;
  } catch (e) { toast(e.message, 'error'); }
}

// 마지막으로 보던 세션(설정·라우팅 같은 다른 화면에 가 있어도 기억한다). 지워졌으면 없음
const lastSession = () => state.sessions.find((x) => x.id === state.currentId) || null;

const openImport = () => { state.ui.importOpen = true; changed(); };
const closeImport = () => { state.ui.importOpen = false; changed(); };

// ── 기다리는 일: 승인·결정 대기, 오류로 멈춤, 일시정지, 끝난 지 하루 안 된 결과(열어 보면 확인한 걸로 친다) ──
const ATTN = () => ({ ask: ['🙋', t('답 필요')], approve: ['✋', t('승인 필요')], verdict: ['🎯', t('목표 판정 확인')], roles: ['👥', t('계획·담당 확인')], cap: ['🔢', t('호출 상한')], quota: ['⏳', t('한도 대기')], limitcap: ['📊', t('구독 한도 상한')], fork: ['🔀', t('두 갈래 고르기')], decide: ['⚠️', t('결정 필요')], failed: ['🛑', t('오류로 멈춤')], paused: ['⏸️', t('일시정지됨')], done: ['✅', t('결과 확인')] });
const seenRuns = (() => { try { return new Set(JSON.parse(localStorage.getItem('ui.seen') || '[]')); } catch { return new Set(); } })();
function markSeen(a) {
  if (!a || !['done', 'failed'].includes(a.kind) || seenRuns.has(a.runId)) return;
  seenRuns.add(a.runId);
  try { localStorage.setItem('ui.seen', JSON.stringify([...seenRuns].slice(-300))); } catch { /* 저장소가 막혀도 이번 화면에선 숨긴다 */ }
}
// 순서·거르기는 session-tidy.js(정리한 세션은 빠진다, 결정 0049)
const attentionList = (sessions) => waitingQueue({ sessions, seen: seenRuns, currentId: state.route.id });

// 차례 흐름(결정 0049): "기다리는 일"에서 연 세션(state.ui.queue)에 더 답할 게 없으면 다음 기다리는 일로. 없으면 null
function queueNext() {
  const cur = state.route.view === 'session' && state.ui.queue === state.route.id ? state.sessions.find((x) => x.id === state.route.id) : null;
  if (!cur || needsAnswer(cur)) return null;
  return nextWaiting({ sessions: state.sessions, seen: seenRuns, currentId: cur.id });
}
function goNext() {
  const n = queueNext();
  if (!n) return;
  markSeen(n.attention);
  state.ui.queue = n.id;
  go('session', n.id);
}

function AttentionItem({ s }) {
  const [icon, label] = ATTN()[s.attention.kind] || ['•', ''];
  const open = () => { markSeen(s.attention); state.ui.queue = s.id; go('session', s.id); if (narrow()) { state.ui.side = false; changed(); } };
  return html`<div class="sess attn" data-sid=${s.id} role="button" tabindex="0" onClick=${open} onKeyDown=${onActivate(open)} title=${s.preview}>
    <span class="attn-ic" aria-hidden="true">${icon}</span>
    <span class="t">${s.title}${tidyOf(s) === 'archived' ? html` <span class="chip">${t('보관됨')}</span>` : ''}<small>${label}</small></span>
    <span class="small muted">${ago(s.attention.since)}</span>
  </div>`;
}

function SessionItem({ s }) {
  const [menu, setMenu] = useState(false);
  const on = state.route.view === 'session' && state.route.id === s.id;
  const running = state.active.has(s.id);
  const rename = async () => {
    const v = prompt(t('세션 이름'), s.title);
    if (v && v.trim()) await patch(`/api/sessions/${s.id}`, { title: v.trim() }).catch((e) => toast(e.message, 'error'));
  };
  const remove = async () => {
    if (!confirm(t("'{title}' 세션을 삭제할까? 대화 기록이 지워져.", { title: s.title }))) return;
    await del(`/api/sessions/${s.id}`).catch((e) => toast(e.message, 'error'));
  };
  const open = () => { go('session', s.id); if (narrow()) { state.ui.side = false; changed(); } };
  // 더보기 메뉴: 항목은 단추. Esc 는 메뉴만 닫고 더보기 단추로 초점을 돌린다(사이드바까지 닫지 않게 전파를 막는다)
  const menuKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(false); e.currentTarget.parentElement?.querySelector('.more')?.focus(); } };
  const tidy = tidyOf(s);
  return html`<div class=${`sess${on ? ' on' : ''}`} data-sid=${s.id} role="button" tabindex="0" aria-current=${on ? 'page' : undefined} onClick=${open} onKeyDown=${onActivate(open)} title=${s.preview}>
    ${running ? html`<span class="dot" title=${t('작업 중')}></span>` : tidy === 'archived' ? html`<span aria-hidden="true">🗄️</span>` : s.pinned ? '📌' : ''}
    <span class="t">${s.title}${tidy === 'archived' ? html` <span class="chip">${t('보관됨')}</span>` : ''}</span>
    <span class="small muted">${tidy === 'snoozed' ? html`<span title=${t('미룸: {when}에 깨워', { when: whenText(s.tidy.until) })}>⏰ ${whenText(s.tidy.until)}</span>` : ago(s.updatedAt)}</span>
    <button class="icon-btn more" style="width:24px;height:24px" title=${t('더보기')} aria-label=${t('더보기')} aria-haspopup="menu" aria-expanded=${menu ? 'true' : 'false'} onClick=${(e) => { e.stopPropagation(); setMenu(!menu); }}><${Icon} name="more" /></button>
    ${menu && html`<div class="popup" role="menu" style="top:100%;bottom:auto;left:auto;right:0;width:190px" onMouseLeave=${() => setMenu(false)} onClick=${(e) => e.stopPropagation()} onKeyDown=${menuKey}>
      <button type="button" class="it" role="menuitem" onClick=${() => { setMenu(false); rename(); }}><${Icon} name="edit" /> ${t('이름 바꾸기')}</button>
      <button type="button" class="it" role="menuitem" onClick=${() => { setMenu(false); patch(`/api/sessions/${s.id}`, { pinned: !s.pinned }); }}><${Icon} name="pin" /> ${s.pinned ? t('고정 해제') : t('고정')}</button>
      ${tidyItems(s).map((it) => html`<button type="button" class="it" role="menuitem" onClick=${() => { setMenu(false); it.run(); }}>${it.label}</button>`)}
      <button type="button" class="it" role="menuitem" style="color:var(--err)" onClick=${() => { setMenu(false); remove(); }}><${Icon} name="trash" /> ${t('삭제')}</button>
    </div>`}
  </div>`;
}

// 목록 한 줄: 세션 값(바뀌면 새 객체로 온다)·지금 보는 세션인지·도는 중인지·시각 글·언어가 그대로면 다시 그리지 않는다.
// 세션이 많으면 스트리밍 델타마다 목록 전체를 다시 그리던 비용이 컸다(결정 0041). 줄 안의 더보기 메뉴는 제 상태로 다시 그린다
class SessionRow extends Component {
  shouldComponentUpdate(np) { const p = this.props; return np.s !== p.s || np.on !== p.on || np.running !== p.running || np.when !== p.when || np.lang !== p.lang; }
  render({ s }) { return html`<${SessionItem} s=${s} />`; }
}
const sessionRow = (s) => html`<${SessionRow} key=${s.id} s=${s} on=${state.route.view === 'session' && state.route.id === s.id} running=${state.active.has(s.id)} when=${ago(s.updatedAt)} lang=${getLang()} />`;

function Sidebar() {
  const q = state.ui.search.toLowerCase();
  // 정리(결정 0049): 보통 세션은 답이 필요한 것 → 일하는 중 → 최근 순. 끝냄·미룸은 아래 접힌 구역, 보관은 검색에서만
  const { pinned, rest, done, snoozed, archived, archivedCount } = sidebarGroups({ sessions: state.sessions, active: state.active, seen: seenRuns, q });
  const list = [...pinned, ...rest, ...done, ...snoozed, ...archived];
  const fold = (key, label, rows) => {
    if (!rows.length) return '';
    const openNow = !!q.trim() || !!state.ui[key];
    return html`<button type="button" class="side-label side-fold" aria-expanded=${openNow ? 'true' : 'false'} onClick=${() => { state.ui[key] = !state.ui[key]; changed(); }}><span aria-hidden="true">${openNow ? '▾' : '▸'}</span> ${label} <span class="muted">${rows.length}</span></button>${openNow && rows.map(sessionRow)}`;
  };
  const okCount = state.providers.filter((p) => p.loggedIn && p.kind === 'cli').length;
  const waiting = q ? [] : attentionList(state.sessions);
  // 지금 보고 있는 세션의 결과·오류는 본 걸로 친다
  useEffect(() => { markSeen(state.sessions.find((s) => s.id === state.route.id)?.attention); });
  return html`<aside class="side">
    <div class="side-head"><div class="logo"><img src="/icon.svg" alt="" />${t('오피스 크루')}</div></div>
    <div class="side-actions">
      <button class="btn primary side-new" onClick=${() => newSession()}><${Icon} name="plus" /> ${t('새 세션')} <span class="kbd" style="color:inherit;margin-left:auto">Ctrl+Shift+O</span></button>
      <button class="btn" title=${t('Claude Code·Codex에서 하던 세션 불러오기')} aria-label=${t('Claude Code·Codex에서 하던 세션 불러오기')} onClick=${openImport}><${Icon} name="download" /></button>
    </div>
    <div class="side-search"><input placeholder=${t('세션 검색')} value=${state.ui.search} onInput=${(e) => { state.ui.search = e.target.value; changed(); }} aria-label=${t('세션 검색')} /></div>
    <div class="side-list">
      ${waiting.length > 0 && html`<div class="side-label attn-label">${t('기다리는 일')} <span class="attn-n">${waiting.length}</span></div>${waiting.map((s) => html`<${AttentionItem} key=${`attn-${s.id}`} s=${s} />`)}`}
      ${pinned.length > 0 && html`<div class="side-label">${t('고정됨')}</div>${pinned.map(sessionRow)}`}
      <div class="side-label">${t('최근')}</div>
      ${rest.map(sessionRow)}
      ${fold('foldDone', t('끝냄'), done)}
      ${fold('foldSnoozed', t('미룸'), snoozed)}
      ${archived.length > 0 && html`<div class="side-label">${t('보관됨')}</div>${archived.map(sessionRow)}`}
      ${!list.length && html`<div class="small muted" style="padding:8px">${q ? t('제목·미리보기에서 찾은 게 없어.') : archivedCount ? t('보관된 세션 {n}개는 여기 안 보여. 세션 검색으로 찾을 수 있어.', { n: archivedCount }) : t('세션이 없어. 새 세션을 만들어봐.')}</div>`}
      ${q.trim() && html`<${BodySearch} q=${state.ui.search} />`}
    </div>
    <div class="side-nav">
      ${NAV().map(([v, icon, label]) => html`<button class=${`nav${state.route.view === v ? ' on' : ''}`} onClick=${() => { go(v); if (narrow()) { state.ui.side = false; changed(); } }}><${Icon} name=${icon} />${label}</button>`)}
    </div>
    <div class="side-foot">
      ${state.providers.map((p) => { const tip = `${p.label}: ${p.checking ? t('확인 중') : p.loggedIn ? t('사용 가능') : p.installed ? t('로그인 필요') : t('미설치')}${p.account ? ` · ${p.account}` : ''}`; return html`<button type="button" class=${`pdot${p.loggedIn ? ' ok' : p.installed ? ' warn' : ''}`} title=${tip} aria-label=${tip} onClick=${() => { state.ui.settingsTab = 'accounts'; go('settings'); }}><i></i>${{ claude: 'Claude', codex: 'GPT', gemini: 'Gemini', hermes: 'Hermes', openai: 'API', acp: 'ACP' }[p.id] || (p.base === 'codex' ? `GPT·${p.accountName}` : p.id)}</button>`; })}
      <span class="small" style="width:100%">${t('{n}개 CLI 사용 가능', { n: okCount })}</span>
      <button type="button" class=${`side-help${state.route.view === 'help' ? ' on' : ''}`} onClick=${() => { go('help'); if (narrow()) { state.ui.side = false; changed(); } }}>❓ ${t('도움말')}</button>
    </div>
  </aside>`;
}

function Home() {
  // 시작 단추는 팀을 정하지 않는다: 서버가 설정의 새 세션 기본 팀으로 만든다. 그 팀이 없으면(팀 없이로 두었거나 지운 팀) 기본 에이전트 한 명이라 "새 세션"
  const tm = state.teams.find((x) => x.id === state.settings.defaultTeamId);
  return html`<div class="page"><div class="page-inner"><div class="empty">
    <div style="font-size:52px">🏢</div>
    <h2>${t('오피스 크루에 온 걸 환영해')}</h2>
    <p>${t('Claude·ChatGPT(Codex)·Gemini·Hermes·로컬 모델을 한 사무실에 모아 팀으로 일 시켜봐.')}</p>
    <div class="row" style="justify-content:center;margin-top:16px;flex-wrap:wrap">
      <button class="btn primary" title=${tm ? tm.name : undefined} onClick=${() => newSession()}>${tm ? html`👥 ${t('기본 팀으로 시작')}` : html`<${Icon} name="plus" /> ${t('새 세션')}`}</button>
      <button class="btn" onClick=${openImport}>⬇️ ${t('하던 세션 불러오기')}</button>
      <button class="btn" onClick=${() => go('settings')}>🔑 ${t('AI 계정 확인')}</button>
    </div>
    ${!state.settings.policySeen && html`<div style="max-width:640px;margin:24px auto 0;text-align:left"><${PolicyNotice} onOk=${() => put('/api/settings', { policySeen: true }).catch((e) => toast(e.message, 'error'))} /></div>`}
  </div></div></div>`;
}

function App() {
  useStore();
  useEffect(() => {
    const k = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'O' || e.key === 'o')) { e.preventDefault(); newSession(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === '.') { e.preventDefault(); state.ui.right = !state.ui.right; changed(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === '/') { e.preventDefault(); state.ui.side = !state.ui.side; changed(); }
      // 다음 기다리는 일(결정 0049): 글을 쓰는 중이거나 창·메뉴가 떠 있으면 그쪽 키로 둔다
      else if (isNextKey(e, { typing: typingTarget(document.activeElement), modal: !!document.querySelector('.backdrop, .ctx-menu, [role=dialog], [role=menu]') }) && !e.defaultPrevented && queueNext()) { e.preventDefault(); goNext(); }
      // Esc 는 한 번에 한 층만 닫는다(순서는 a11y.js 의 escTarget): 창은 창이 스스로, 그다음 덮는 오른쪽 패널 → 덮는 사이드바 → 상세 창 → 다른 화면에서 보던 세션으로
      else if (e.key === 'Escape') {
        const what = escTarget({
          composing: e.isComposing, handled: e.defaultPrevented, modal: !!document.querySelector('.backdrop'),
          right: state.route.view === 'session' && !!currentSession() && !!state.ui.right && matchMedia(NARROW_RIGHT).matches,
          side: state.ui.side !== false && narrow(), inspector: !!state.ui.inspector,
          back: state.route.view !== 'session' && !!lastSession(), typing: /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || ''),
        });
        if (what === 'right') { e.preventDefault(); closeRightPanel(); }
        else if (what === 'side') {
          // 초점이 사이드바 안에 있었으면 윗줄의 사이드바 단추로(없으면 초점을 뺀다: 숨은 사이드바에 남지 않게)
          e.preventDefault();
          const inSide = document.activeElement?.closest?.('.side');
          state.ui.side = false; changed();
          if (inSide) { const b = document.querySelector('.main .top .side-toggle'); if (b) b.focus(); else document.activeElement?.blur?.(); }
        } else if (what === 'inspector') { e.preventDefault(); state.ui.inspector = null; changed(); }
        else if (what === 'back') { e.preventDefault(); go('session', lastSession().id); }
      }
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);

  // 창 제목에 답이 필요한 세션 수(결정 0049). 없으면 앱 이름 그대로
  useEffect(() => { if (state.ready) document.title = windowTitle(needCount(state.sessions), t); });

  if (state.error) return html`<div class="boot"><div style="text-align:center"><h2>${t('서버에 연결할 수 없어')}</h2><p class="muted">${state.error}</p><button class="btn" onClick=${() => location.reload()}>${t('다시 시도')}</button></div></div>`;
  if (!state.ready) return html`<div class="boot">${t('오피스 크루 준비 중…')}</div>`;

  const s = currentSession();
  const v = state.route.view;
  const back = v !== 'session' ? lastSession() : null;
  const sideOpen = state.ui.side !== false;
  const next = queueNext();
  const left = next ? waitingQueue({ sessions: state.sessions, seen: seenRuns, currentId: state.route.id }).length : 0;
  let main;
  if (v === 'session') main = s ? html`<${SessionView} s=${s} />` : (state.route.id ? html`<div class="boot">${t('불러오는 중…')}</div>` : html`<${Home} />`);
  else if (v === 'agents') main = html`<${AgentsPage} />`;
  else if (v === 'routing') main = html`<${RoutingPage} />`;
  else if (v === 'teams') main = html`<${TeamsPage} />`;
  else if (v === 'schedules') main = html`<${SchedulesPage} />`;
  else if (v === 'watch') main = html`<${WatchPage} />`;
  else if (v === 'board') main = html`<${BoardPage} />`;
  else if (v === 'feed') main = html`<${FeedPage} />`;
  else if (v === 'memory') main = html`<${MemoryPage} />`;
  else if (v === 'rooms') main = html`<${RoomPage} />`;
  else if (v === 'connectors') main = html`<${ConnectorsPage} />`;
  else if (v === 'skills') main = html`<${SkillsPage} />`;
  else if (v === 'plugins') main = html`<${PluginsPage} />`;
  else if (v === 'usage') main = html`<${UsagePage} />`;
  else if (v === 'settings') main = html`<${SettingsPage} />`;
  else if (v === 'help') main = html`<${HelpPage} newSession=${newSession} />`;

  return html`<div class=${`app${sideOpen ? ' side-open' : ' no-side'}`}>
    <${Sidebar} />
    <div class="side-scrim" onClick=${() => { state.ui.side = false; changed(); }}></div>
    <main class="main">
      ${(v !== 'session' || !s) && html`<div class="top" style="min-height:48px"><button class="icon-btn side-toggle" title=${t('사이드바')} aria-label=${t('사이드바')} aria-expanded=${sideOpen ? 'true' : 'false'} onClick=${() => { state.ui.side = !sideOpen; changed(); }}><${Icon} name="sidebar" /></button>${back && html`<button class="btn sm back-to-session" title=${t('보던 세션으로 돌아가기 (Esc)')} onClick=${() => go('session', back.id)}>← ${t('세션으로 돌아가기')}<span class="bts-title">${back.title}</span><span class="kbd">Esc</span></button>`}</div>`}
      <div role="status">${next && html`<div class="queue-next"><span class="small">${t('기다리는 일이 {n}개 남았어.', { n: left })}</span><button type="button" class="btn sm primary" title=${t('다음 기다리는 일 (Alt+N)')} onClick=${goNext}>${t('다음')}: <span class="qn-title">${next.title}</span> <span class="kbd">Alt+N</span></button></div>`}</div>
      ${main}
    </main>
    ${v === 'session' && s && state.ui.right && html`<${RightPanel} s=${s} />`}
    ${state.ui.importOpen && html`<${ImportModal} onClose=${closeImport} onImported=${(id, n) => { closeImport(); go('session', id); toast(n > 1 ? t('세션 {n}개를 불러왔어. 각각 따로 이어 갈 수 있어.', { n }) : t('불러왔어. 이어서 말하면 같은 대화로 계속돼.'), 'ok'); }} />`}
    ${state.ui.editAgent && agentById(state.ui.editAgent) && html`<${AgentEditor} key=${state.ui.editAgent} agent=${agentById(state.ui.editAgent)} focusNotes=${!!state.ui.editAgentNotes} onClose=${() => { state.ui.editAgent = null; state.ui.editAgentNotes = false; changed(); }} />`}
    ${v !== 'usage' && html`<${UsageDock} />`}
    ${!state.connected && html`<div class="conn-lost">${t('서버 연결 끊김 — 다시 연결 중…')}</div>`}
    <div class="toasts" role="status">${state.ui.toasts.map((x) => (x.action
      ? html`<div class=${`toast ${x.kind} has-act`} key=${x.id} data-toast=${x.id} onMouseEnter=${() => holdToast(x.id, 'hover', true)} onMouseLeave=${() => holdToast(x.id, 'hover', false)} onFocusIn=${() => holdToast(x.id, 'focus', true)} onFocusOut=${() => holdToast(x.id, 'focus', false)}>${x.text}<button type="button" class="toast-act" onClick=${() => { dropToast(x.id); x.action.run(); }}>${x.action.label}</button></div>`
      : html`<div class=${`toast ${x.kind}`} key=${x.id}>${x.text}</div>`))}</div>
  </div>`;
}

if (narrow()) state.ui.side = false;
setLang(navigator.language); // 설정을 받기 전(부팅·연결 오류 화면)엔 브라우저 언어
render(html`<${App} />`, document.getElementById('app'));
installContextMenu();
boot();

// Ctrl+휠로 화면 전체가 커졌다 작아지는 것을 막는다(마을은 휠만으로 확대·축소한다). Ctrl +/-/0 은 그대로 둔다
addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
