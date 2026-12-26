// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 앱 뼈대: 사이드바(세션·메뉴) + 메인 화면 라우팅 + 오른쪽 패널 + 토스트 + 단축키
import { render, Component } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { html, Icon, ago, PROVIDER_SHORT } from './ui.js';
import { state, useStore, watch, boot, go, changed, toast, dropToast, holdToast, currentSession, agentById } from './state.js';
import { post, patch, put } from './api.js';
import { SessionView, RightPanel } from './views/session.js';
import { AgentsPage, AgentEditor, TeamsPage, ConnectorsPage, SkillsPage, PluginsPage } from './views/manage.js';
import { UsageDock } from './views/usagedock.js';
import { SettingsPage, UsagePage, PolicyNotice } from './views/settings.js';
import { RoutingPage } from './views/routing.js';
import { SchedulesPage } from './views/schedules.js';
import { MailboxPage } from './views/mailbox.js';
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
import { startBeat } from './beat.js'; // 작은 진행 표시의 느린 박자
import { NARROW_SIDE, NARROW_RIGHT, escTarget, onActivate } from './a11y.js';
import { closeRightPanel, setRight, AiGap } from './views/session.js';
import { aiGap } from './role-presets.js';
import { layerAis } from './layers.js';
import { sidebarGroups, waitingQueue, nextWaiting, needCount, needsAnswer, windowTitle, tidyOf, isNextKey, typingTarget } from './session-tidy.js';
import { tidyItems, whenText, renameSession, removeSession } from './tidy-actions.js';

// 사이드바가 본문을 덮는 폭(app.css 와 같은 값)
const narrow = () => matchMedia(NARROW_SIDE).matches;

const NAV = () => [
  ['feed', 'menu', t('세션 피드')], ['board', 'board', t('칸반 보드')], ['agents', 'bot', t('에이전트')], ['teams', 'users', t('팀 배치')], ['settings', 'gear', t('설정')],
];
// 가끔 쓰는 화면은 "더 보기"에 접어 둔다(세션 목록이 쓸 자리를 넓힌다). 그 가운데 하나를 보고 있으면 저절로 펼친다
const NAV_MORE = () => [
  ['routing', 'spark', t('라우팅')], ['schedules', 'clock', t('예약 작업')], ['mailbox', 'mail', t('우체통')], ['watch', 'eye', t('세션 구경')], ['rooms', 'msg', t('방')], ['memory', 'book', t('기억')], ['connectors', 'plug', t('커넥터')], ['skills', 'file', t('스킬')],
  ['plugins', 'puzzle', t('플러그인')], ['usage', 'chart', t('사용량')],
];

// 첫 화면에서 적은 말로 바로 시작한다. 보내다 막히면 적은 말을 새 세션의 입력칸에 남긴다. → 세션을 만들었는지
async function startWith(text) {
  state.ui.homeText = '';
  const s = await newSession();
  if (!s) { state.ui.homeText = text; changed(); return false; }
  try { await post(`/api/sessions/${s.id}/messages`, { text }); } catch (e) { state.ui.draft = text; changed(); toast(e.message, 'error'); }
  return true;
}

export async function newSession(extra = {}) {
  try {
    const s = await post('/api/sessions', extra);
    state.sessions = [{ ...s, messageCount: 0, preview: '' }, ...state.sessions.filter((x) => x.id !== s.id)];
    if (state.ui.homeText?.trim()) { state.ui.draft = state.ui.homeText; state.ui.homeText = ''; } // 첫 화면에 적던 글은 새 세션의 입력칸으로
    go('session', s.id);
    if (narrow()) state.ui.side = false;
    return s;
  } catch (e) { toast(e.message, 'error'); return null; }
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

// 세션 줄의 더보기 메뉴 자리: 세션 목록 칸(스크롤)에 잘리지 않게 화면 기준(fixed)으로 띄운다.
// 단추 아래 자리가 모자라면 단추 위로 연다. 그래도 넘치면 메뉴 안에서 스크롤(.popup 의 max-height)
const MENU_W = 190;
function menuPlace(btn) {
  const r = btn.getBoundingClientRect();
  const right = Math.max(4, innerWidth - r.right);
  const below = innerHeight - r.bottom - 8, above = r.top - 8;
  const v = below >= 260 || below >= above ? `top:${Math.round(r.bottom + 4)}px;bottom:auto;max-height:${Math.max(48, Math.round(below))}px` : `bottom:${Math.round(innerHeight - r.top + 4)}px;top:auto;max-height:${Math.max(48, Math.round(above))}px`;
  return `position:fixed;${v};left:auto;right:${Math.round(right)}px;width:${MENU_W}px`;
}

function SessionItem({ s }) {
  const [menu, setMenuRaw] = useState(false);
  const [sub, setSub] = useState(null); // 미루기… 를 누르면 메뉴 자리에 깰 때 고르기를 띄운다
  const setMenu = (v) => { setMenuRaw(v); if (!v) setSub(null); };
  const pop = useRef(null);
  // 화면 기준(fixed) 메뉴라 제 줄을 따라가지 않는다: 바깥을 누르거나, 목록·창이 움직이거나, 사이드바가 닫히거나, 화면이 바뀌면 닫는다
  useEffect(() => {
    if (!menu) return;
    const route = state.route;
    const off = (e) => { if (!pop.current?.contains(e.target) && !e.target?.closest?.(`[data-sid="${s.id}"] .more`)) setMenu(false); };
    // 스크롤은 이 줄을 품은 칸(세션 목록·문서)이 움직일 때만 닫는다: 답이 흘러드는 대화 칸의 자동 스크롤로는 닫히지 않게
    const row = () => pop.current?.parentElement;
    const away = (e) => { const r = row(); if (!pop.current?.contains(e.target) && (e.target === document || !r || e.target.contains?.(r))) setMenu(false); };
    const shut = () => setMenu(false);
    // 목록이 다시 정렬돼 이 줄이 움직이면(다른 세션이 실행을 시작하는 등) 메뉴가 엉뚱한 줄 옆에 남지 않게 닫는다.
    // 다시 그린 뒤에 재야 해서 한 박자 미룬다(뒤에 있는 탭에선 requestAnimationFrame 이 돌지 않아 setTimeout)
    const btnTop = () => row()?.querySelector('.more')?.getBoundingClientRect().top;
    const top0 = btnTop();
    let raf = 0;
    const moved = () => { clearTimeout(raf); raf = setTimeout(() => { const now = btnTop(); if (now === undefined || Math.abs(now - top0) > 1) setMenu(false); }, 0); };
    addEventListener('pointerdown', off, true); addEventListener('scroll', away, true); addEventListener('resize', shut);
    const unwatch = watch(() => { if (state.ui.side === false || state.route !== route) setMenu(false); else moved(); });
    return () => { clearTimeout(raf); removeEventListener('pointerdown', off, true); removeEventListener('scroll', away, true); removeEventListener('resize', shut); unwatch(); };
  }, [menu]);
  const on = state.route.view === 'session' && state.route.id === s.id;
  const running = state.active.has(s.id);
  const rename = () => renameSession(s);
  const remove = () => removeSession(s);
  const open = () => { go('session', s.id); if (narrow()) { state.ui.side = false; changed(); } };
  // 더보기 메뉴: 항목은 단추. Esc 는 메뉴만 닫고 더보기 단추로 초점을 돌린다(사이드바까지 닫지 않게 전파를 막는다)
  // 고르기 화면에서 Esc 는 한 단계 뒤로(미루기… 에 초점)
  const back = (m) => { setSub(null); setTimeout(() => (m?.querySelector('[data-sub]') || m?.querySelector('button'))?.focus(), 0); };
  // 방향키·Home·End 로 항목 사이를 옮긴다(우클릭 메뉴와 같게)
  const menuKey = (e) => {
    const m = e.currentTarget;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (sub) { back(m); return; } setMenu(false); m.parentElement?.querySelector('.more')?.focus(); return; }
    const items = [...m.querySelectorAll('button')], i = items.indexOf(document.activeElement);
    const to = { ArrowDown: (i + 1) % items.length, ArrowUp: (i - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); e.stopPropagation(); items[to]?.focus(); }
  };
  // Tab 으로 메뉴 밖에 나가면 닫는다(화면 위에 떠 있는 메뉴가 초점 간 다음 줄을 가리지 않게)
  const menuOut = (e) => { const to = e.relatedTarget; if (to && !e.currentTarget.contains(to) && !to.closest?.(`[data-sid="${s.id}"] .more`)) setMenu(false); };
  const tidy = tidyOf(s);
  return html`<div class=${`sess${on ? ' on' : ''}`} data-sid=${s.id} role="button" tabindex="0" aria-current=${on ? 'page' : undefined} onClick=${open} onKeyDown=${onActivate(open)} title=${s.preview}>
    ${running ? html`<span class="dot" title=${t('작업 중')}></span>` : tidy === 'archived' ? html`<span aria-hidden="true">🗄️</span>` : s.pinned ? '📌' : ''}
    <span class="t">${s.title}${tidy === 'archived' ? html` <span class="chip">${t('보관됨')}</span>` : ''}</span>
    <span class="small muted">${tidy === 'snoozed' ? html`<span title=${t('미룸: {when}에 깨워', { when: whenText(s.tidy.until) })}>⏰ ${whenText(s.tidy.until)}</span>` : ago(s.updatedAt)}</span>
    <button class="icon-btn more" style="width:24px;height:24px" title=${t('더보기')} aria-label=${t('더보기')} aria-haspopup="menu" aria-expanded=${menu ? 'true' : 'false'} onClick=${(e) => { e.stopPropagation(); const b = e.currentTarget; setMenu(menu ? false : menuPlace(b)); if (!menu) setTimeout(() => b.parentElement?.querySelector('.popup button')?.focus(), 0); }}><${Icon} name="more" /></button>
    ${menu && html`<div class="popup" role="menu" ref=${pop} aria-label=${sub ? t('미루기…') : t('더보기')} style=${menu} onMouseLeave=${(e) => { const had = e.currentTarget.contains(document.activeElement), b = e.currentTarget.parentElement?.querySelector('.more'); setMenu(false); if (had) b?.focus(); }} onClick=${(e) => e.stopPropagation()} onKeyDown=${menuKey} onFocusOut=${menuOut}>
      ${sub ? html`<button type="button" class="it" role="menuitem" onClick=${(e) => back(e.currentTarget.parentElement)}><span aria-hidden="true">←</span> ${t('뒤로')}</button>
      ${sub.map((it) => html`<button type="button" class="it" role="menuitem" onClick=${() => { setMenu(false); it.run(); }}>${it.label}</button>`)}` : html`
      <button type="button" class="it" role="menuitem" onClick=${() => { setMenu(false); rename(); }}><${Icon} name="edit" /> ${t('이름 바꾸기')}</button>
      <button type="button" class="it" role="menuitem" onClick=${() => { setMenu(false); patch(`/api/sessions/${s.id}`, { pinned: !s.pinned }).catch((e) => toast(e.message, 'error')); }}><${Icon} name="pin" /> ${s.pinned ? t('고정 해제') : t('고정')}</button>
      ${tidyItems(s).map((it) => it.sub
        ? html`<button type="button" class="it" role="menuitem" data-sub="1" onClick=${(e) => { const m = e.currentTarget.parentElement; setSub(it.sub); setTimeout(() => m?.querySelector('button')?.focus(), 0); }}>${it.label}</button>`
        : html`<button type="button" class="it" role="menuitem" onClick=${() => { setMenu(false); it.run(); }}>${it.label}</button>`)}
      <button type="button" class="it" role="menuitem" style="color:var(--err)" onClick=${() => { setMenu(false); remove(); }}><${Icon} name="trash" /> ${t('삭제')}</button>`}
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
  const navItem = ([v, icon, label]) => html`<button class=${`nav${state.route.view === v ? ' on' : ''}`} onClick=${() => { go(v); if (narrow()) { state.ui.side = false; changed(); } }}><${Icon} name=${icon} />${label}${v === 'mailbox' && mails > 0 ? html` <span class="attn-n" title=${t('시작을 기다리는 일')}>${mails}</span>` : ''}</button>`;
  // 노션 우체통에서 내가 읽고 시작하기를 기다리는 일(저절로 시작이면 세지 않는다)
  const mails = state.mailbox?.start === 'ask' ? (state.mailbox.items || []).filter((x) => x.status === 'new').length : 0;
  // 접어 두어도 보고 있는 화면의 항목은 남긴다(어디에 있는지 보이게)
  const moreOpen = state.ui.navMore ?? localStorage.getItem('ui.navMore') === '1';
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
      ${NAV().map(navItem)}
      <button type="button" class="nav nav-more" aria-expanded=${moreOpen ? 'true' : 'false'} onClick=${() => { state.ui.navMore = !moreOpen; localStorage.setItem('ui.navMore', state.ui.navMore ? '1' : '0'); changed(); }}><span class="nav-tri" aria-hidden="true">${moreOpen ? '▾' : '▸'}</span>${t('더 보기')}</button>
      ${NAV_MORE().filter(([v]) => moreOpen || v === state.route.view || (v === 'mailbox' && mails > 0)).map(navItem)}
    </div>
    <div class="side-foot">
      ${state.providers.filter((p) => !p.caps?.direct || state.agents.some((a) => a.provider === p.id && a.routing !== 'auto')).map((p) => { const tip = `${p.label}: ${p.checking ? t('확인 중') : p.loggedIn ? t('사용 가능') : p.caps?.direct ? t('우체통 연결 필요') : p.installed ? t('로그인 필요') : t('미설치')}${p.account ? ` · ${p.account}` : ''}`; return html`<button type="button" class=${`pdot${p.loggedIn ? ' ok' : p.installed ? ' warn' : ''}`} title=${tip} aria-label=${tip} onClick=${() => { state.ui.settingsTab = 'accounts'; go('settings'); }}><i></i>${PROVIDER_SHORT[p.id] || p.id}</button>`; })}
      <span class="small" style="width:100%">${t('{n}개 CLI 사용 가능', { n: okCount })}</span>
      <button type="button" class=${`side-help${state.route.view === 'help' ? ' on' : ''}`} onClick=${() => { go('help'); if (narrow()) { state.ui.side = false; changed(); } }}>❓ ${t('도움말')}</button>
    </div>
  </aside>`;
}

function Home() {
  // 시작 단추는 팀을 정하지 않는다: 서버가 설정의 새 세션 기본 팀으로 만든다. 그 팀이 없으면(팀 없이로 두었거나 지운 팀) 기본 에이전트 한 명이라 "새 세션"
  const tm = state.teams.find((x) => x.id === state.settings.defaultTeamId);
  const text = state.ui.homeText || ''; // 다른 화면에 갔다 와도 적던 글이 남게 화면 밖에 둔다
  const setText = (v) => { state.ui.homeText = v; changed(); };
  const [busy, setBusy] = useState(false);
  const ready = state.providers.filter((p) => p.loggedIn && !p.caps?.direct); // 폰 비서만으로는 일을 시작할 수 없다(결정 0059)
  const none = !ready.length && state.providers.length > 0 && !state.providers.some((p) => p.checking);
  const crew = tm ? tm.stages.flatMap((x) => x.agentIds) : [state.settings.defaultAgentId];
  const gap = aiGap([...new Set(crew)].map(agentById).filter(Boolean), state.providers, state.settings.failover !== false, (a) => layerAis(state.settings.layers, a));
  const send = async () => { const v = (state.ui.homeText || '').trim(); if (!v || busy) return; setBusy(true); if (!(await startWith(v))) setBusy(false); };
  const accounts = () => { state.ui.settingsTab = 'accounts'; go('settings'); };
  return html`<div class="page"><div class="page-inner"><div class="empty home">
    <h2>${t('무슨 일을 맡길까?')}</h2>
    ${none
      ? html`<div class="warnbox home-none"><span>${t('아직 쓸 수 있는 AI가 없어. Claude Code나 Codex 중 하나만 연결하면 바로 시작할 수 있어.')}</span><button class="btn sm primary" onClick=${accounts}>${t('AI 연결하기')}</button></div>`
      : html`<p>${tm ? `${tm.name}: ${tm.stages.map((x) => x.label).join(' → ')}` : t('기본 에이전트가 맡아.')}</p><${AiGap} gap=${gap} />`}
    <div class="composer">
      <textarea rows="3" autofocus value=${text} aria-label=${t('무슨 일을 맡길까?')} placeholder=${t('예: 이 폴더의 README를 읽고 고칠 점을 표로 정리해줘')} onInput=${(e) => setText(e.target.value)}
        onKeyDown=${(e) => { if (e.key === 'Enter' && !e.isComposing && (state.settings.sendOnEnter !== false ? !e.shiftKey : e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }}></textarea>
      <div class="composer-bar">
        <span class="small muted">${ready.map((p) => p.label).join(' · ')}</span><span class="grow"></span>
        <span class="kbd hide-sm">${state.settings.sendOnEnter !== false ? t('Enter 보내기 · Shift+Enter 줄바꿈') : t('Ctrl+Enter 보내기')}</span>
        <button class="send" title=${t('보내기')} aria-label=${t('보내기')} disabled=${!text.trim() || busy} onClick=${send}><${Icon} name="send" /></button>
      </div>
    </div>
    <div class="row home-more">
      <button class="btn" onClick=${() => newSession()}>${t('팀이나 작업 폴더부터 고르기')}</button>
      <button class="btn" onClick=${openImport}>${t('하던 세션 불러오기')}</button>
      ${!none && html`<button class="btn" onClick=${accounts}>${t('AI 계정 확인')}</button>`}
    </div>
    ${!state.settings.policySeen && html`<div style="max-width:640px;margin:24px auto 0;text-align:left"><${PolicyNotice} onOk=${() => put('/api/settings', { policySeen: true }).catch((e) => toast(e.message, 'error'))} /></div>`}
  </div></div></div>`;
}

function App() {
  useStore();
  useEffect(() => {
    const k = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'O' || e.key === 'o')) { e.preventDefault(); newSession(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === '.') { e.preventDefault(); setRight(!state.ui.right); }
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
  else if (v === 'mailbox') main = html`<${MailboxPage} />`;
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
// 좁은 창에서는 오른쪽 패널이 대화를 덮는다: 닫은 채 시작하고, 창이 좁아지면 닫고 넓어지면 저장된 선택으로 돌린다
const overlay = matchMedia(NARROW_RIGHT);
const fitPanel = () => { state.ui.right = !overlay.matches && localStorage.getItem('ui.right') !== '0'; };
fitPanel();
overlay.addEventListener('change', () => { fitPanel(); changed(); });
setLang(navigator.language); // 설정을 받기 전(부팅·연결 오류 화면)엔 브라우저 언어
render(html`<${App} />`, document.getElementById('app'));
installContextMenu();
boot();
startBeat();

// Ctrl+휠로 화면 전체가 커졌다 작아지는 것을 막는다(마을은 휠만으로 확대·축소한다). Ctrl +/-/0 은 그대로 둔다
addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
