// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 전역 상태 + 서버 이벤트 반영. 변경은 requestAnimationFrame 으로 묶어서 한 번만 다시 그린다
import { useEffect, useReducer } from 'preact/hooks';
import { get, connectEvents } from './api.js';
import { t, setLang, getLang } from './i18n/index.js';
import { setAccountNames } from './ui.js';
import { catalogStale } from './layers.js';

export const state = {
  ready: false, error: null, connected: false,
  version: '', home: '',
  agents: [], teams: [], sessions: [], settings: {}, providers: [], usage: {}, skills: [], connectors: [], plugins: [], skins: [], schedules: [], watch: [], tasks: [], mailbox: null,
  active: new Set(),
  noteDrafts: {}, // 에이전트 id → 역할 노트의 받지 않은 초안 수(bootstrap 과 notes 이벤트)
  sessionData: {}, // id → 전체 세션
  live: {}, // sessionId → agentId → 상태
  browserLive: {}, // sessionId → { on, agentId, reason }: 지금 볼 수 있는 진짜 브라우저 실시간 화면(결정 0040). reason: 진짜 브라우저 호출인데 포트를 안 붙인 까닭('unasked')
  route: { view: 'session', id: null },
  ui: { right: localStorage.getItem('ui.right') !== '0', inspector: null, toasts: [], modal: null, search: '' },
};

const subs = new Set();
const evSubs = new Set();
let timer = null;
let due = 0;
let version = 0;
// requestAnimationFrame 은 창이 가려지면 멈추므로 타이머로 묶는다(백그라운드에서도 갱신).
// ms: 이만큼까지 모았다가 한 번에 그린다. 보통은 16(약 60fps), 흐르는 답의 글 조각은 DELTA_MS(읽는 데 차이가 없고 그리는 일은 줄어든다). 더 급한 변경이 오면 앞당긴다
const DELTA_MS = 100;
export function changed(ms = 16) {
  version++;
  const at = Date.now() + ms;
  if (timer && due <= at) return;
  clearTimeout(timer);
  due = at;
  timer = setTimeout(() => { timer = null; for (const fn of subs) fn(); }, ms);
}
// Preact 밖에서 상태 변경을 지켜볼 때(열린 메뉴를 사이드바가 닫히면 같이 닫기 등)
export function watch(fn) { subs.add(fn); return () => subs.delete(fn); }
export function useStore() {
  const [, force] = useReducer((x) => x + 1, 0);
  const seen = version;
  useEffect(() => {
    subs.add(force);
    // 구독 전에 바뀐 게 있으면(부팅 경쟁) 바로 다시 그린다
    if (version !== seen) force();
    return () => subs.delete(force);
  }, []);
  return state;
}
// 사무실 등 비-Preact 구독자: 서버 이벤트 원본을 그대로 받는다
export function onServerEvent(fn) { evSubs.add(fn); return () => evSubs.delete(fn); }

// action: { label, run } 이면 토스트에 단추 하나(세션 정리의 되돌리기, 결정 0049)
// 토스트: ms 뒤에 사라진다. 단추(action)가 있는 토스트는 마우스를 올리거나 초점이 들어온 동안 시간을 멈춘다(holdToast, 결정 0049). 돌려주는 값은 토스트 id
const toastTimers = new Map(); // id → { left, at, h, holds }
export function toast(text, kind = 'info', ms = 3200, action = null) {
  const id = Math.random().toString(36).slice(2);
  state.ui.toasts = [...state.ui.toasts, { id, text, kind, ...(action ? { action } : {}) }];
  changed();
  toastTimers.set(id, { left: ms, at: Date.now(), h: setTimeout(() => dropToast(id), ms), holds: new Set() });
  return id;
}
export function dropToast(id) {
  const tm = toastTimers.get(id);
  if (tm) clearTimeout(tm.h);
  toastTimers.delete(id);
  state.ui.toasts = state.ui.toasts.filter((t) => t.id !== id);
  changed();
}
// why: 'hover'·'focus'. 하나라도 걸려 있으면 멈추고, 다 풀리면 남은 시간(적어도 1.5초)만큼 다시 센다
export function holdToast(id, why, on) {
  const tm = toastTimers.get(id);
  if (!tm) return;
  if (on) tm.holds.add(why); else tm.holds.delete(why);
  if (tm.holds.size && tm.h) { clearTimeout(tm.h); tm.h = null; tm.left -= Date.now() - tm.at; }
  else if (!tm.holds.size && !tm.h) { tm.at = Date.now(); tm.left = Math.max(1500, tm.left); tm.h = setTimeout(() => dropToast(id), tm.left); }
}

export function go(view, id = null) {
  state.route = { view, id };
  if (view === 'session' && id) {
    state.currentId = id;
    localStorage.setItem('ui.session', id);
    loadSession(id);
  }
  changed();
}

// 불러오는 동안 그 세션 이벤트가 오면(응답이 이미 옛날 값일 수 있음) 한 번 더 불러온다
const loading = new Map();
// 화면 언어: 설정값 → 브라우저 언어 → 영어
export function uiLang() {
  const l = (state.settings.lang || navigator.language || 'en').toLowerCase();
  return l.startsWith('ko') ? 'ko' : l.startsWith('zh') ? 'zh' : l.startsWith('ja') ? 'ja' : 'en';
}

// 브라우저 메모리 절약: 본 세션 본문은 최근 8개만 들고 있는다(지금 보는 것·실행 중인 것은 유지)
const CLIENT_CACHE = 8;
function trimCache() {
  const ids = Object.keys(state.sessionData);
  for (const id of ids) {
    if (Object.keys(state.sessionData).length <= CLIENT_CACHE) break;
    if (id === state.route.id || state.active.has(id)) continue;
    delete state.sessionData[id];
  }
}

export async function loadSession(id, force = false) {
  if (!id || (state.sessionData[id] && !force)) return state.sessionData[id];
  const mark = { dirty: false };
  loading.set(id, mark);
  try {
    let s = null;
    for (let i = 0; i < 3; i++) {
      mark.dirty = false;
      s = await get(`/api/sessions/${id}`);
      if (!mark.dirty) break;
    }
    for (const m of s.messages) m._v = 1;
    delete state.sessionData[id];
    state.sessionData[id] = s;
    trimCache();
    state.live[id] = { ...(state.live[id] || {}), ...(s.live || {}) };
    changed();
    return s;
  } catch (e) {
    toast(e.message, 'error');
    return null;
  } finally {
    loading.delete(id);
  }
}

// 서버와 다시 연결되면 목록·실행 중 표시·보던 세션을 전부 새로 받는다(서버 재시작·이벤트 유실 대비)
async function resync() {
  try {
    const b = await get('/api/bootstrap');
    Object.assign(state, {
      agents: b.agents, teams: b.teams, sessions: b.sessions, settings: b.settings, providers: b.providers,
      usage: b.usage, skills: b.skills, connectors: b.connectors, plugins: b.plugins, skins: b.skins, schedules: b.schedules || [], tasks: b.tasks || [], mailbox: b.mailbox || null, active: new Set(b.active || []), cooldown: b.cooldown || {},
      noteDrafts: noteDraftsOf(b.agents),
    });
    applyLang();
    setProviders(b.providers);
    const keep = state.route.id;
    for (const k of Object.keys(state.sessionData)) if (k !== keep) delete state.sessionData[k];
    if (keep && state.sessions.some((x) => x.id === keep)) await loadSession(keep, true);
    changed();
  } catch { /* 다음 재연결 때 다시 */ }
}

// bootstrap 의 에이전트마다 실린 역할 노트 초안 수. 'agents' 이벤트의 목록에는 없어서 따로 들고 있는다
function noteDraftsOf(agents) { return Object.fromEntries((agents || []).map((a) => [a.id, a.noteDrafts || 0])); }

export const agentById = (id) => state.agents.find((a) => a.id === id);
// 화면에 보일 이름: 에이전트 이름. 방의 바깥 카드 담당(room:<참가자 id>, 결정 0038)은 불러온 세션의 목표 카드에 적힌 참가자 이름(못 찾으면 "바깥 참가자"). 날 id 를 보이지 않는다
export const nameById = (id) => {
  const a = agentById(id);
  if (a) return a.name;
  if (!String(id ?? '').startsWith('room:')) return id;
  for (const s of Object.values(state.sessionData || {})) {
    const c = (s?.mission?.cards || []).find((x) => x.ownerId === String(id) && x.outside?.name);
    if (c) return c.outside.name;
  }
  return t('바깥 참가자');
};
export const teamById = (id) => state.teams.find((t) => t.id === id);
export const providerById = (id) => state.providers.find((p) => p.id === id);
export const currentSession = () => state.sessionData[state.route.id] || null;
export const latestRun = (s) => (s?.runs?.length ? s.runs[s.runs.length - 1] : null);

function findMsg(sid, mid) {
  return state.sessionData[sid]?.messages.find((m) => m.id === mid);
}

function upsert(list, item) {
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) list[i] = { ...list[i], ...item };
  else list.unshift(item);
}

function handle(type, d) {
  if (d?.sessionId && loading.has(d.sessionId)) loading.get(d.sessionId).dirty = true;
  switch (type) {
    case 'session':
      upsert(state.sessions, d);
      state.sessions.sort((a, b) => b.updatedAt - a.updatedAt);
      if (state.sessionData[d.id]) Object.assign(state.sessionData[d.id], { title: d.title, teamId: d.teamId, agentId: d.agentId, cwd: d.cwd, pinned: d.pinned });
      break;
    case 'sessionDeleted':
      state.sessions = state.sessions.filter((s) => s.id !== d.id);
      delete state.sessionData[d.id];
      if (state.route.id === d.id) state.route = { view: 'session', id: state.sessions[0]?.id || null };
      break;
    case 'message': {
      const s = state.sessionData[d.sessionId];
      if (!s) break;
      const i = s.messages.findIndex((m) => m.id === d.message.id);
      const m = { ...d.message, _v: (s.messages[i]?._v || 0) + 1 };
      if (i >= 0) s.messages[i] = m; else s.messages.push(m);
      break;
    }
    case 'delta': {
      const m = findMsg(d.sessionId, d.messageId);
      if (m) { m.text += d.text; m._v++; }
      break;
    }
    case 'block': {
      const m = findMsg(d.sessionId, d.messageId);
      if (!m) break;
      const i = m.blocks.findIndex((b) => b.id === d.block.id);
      if (i >= 0) m.blocks[i] = d.block; else m.blocks.push(d.block);
      m._v++;
      break;
    }
    case 'messageDone': {
      const m = findMsg(d.sessionId, d.messageId);
      if (m) { m.status = d.status; m.error = d.error; m.usage = d.usage; if (typeof d.text === 'string') m.text = d.text; if (d.context) m.context = d.context; if (d.restart) m.restart = true; m._v++; } // context·restart: 맥락 %(결정 0050)
      break;
    }
    case 'messageUsage': { const m = findMsg(d.sessionId, d.messageId); if (m) { m.usage = d.usage; m._v++; } break; }
    case 'messageMeta': { const m = findMsg(d.sessionId, d.messageId); if (m) { m.model = d.model; if (d.provider) Object.assign(m, { provider: d.provider, effort: d.effort, failover: true }); if (d.route) m.route = d.route; m._v++; } break; }
    case 'cooldown': state.cooldown = d; break;
    case 'agentState':
      (state.live[d.sessionId] ||= {})[d.agentId] = d;
      break;
    case 'run': {
      const s = state.sessionData[d.sessionId];
      if (s) {
        const i = s.runs.findIndex((r) => r.id === d.run.id);
        if (i >= 0) s.runs[i] = d.run; else s.runs.push(d.run);
      }
      if (['running', 'paused', 'waiting'].includes(d.run.status) && !d.run.endedAt) state.active.add(d.sessionId);
      else state.active.delete(d.sessionId);
      if (d.run.status === 'waiting' && d.sessionId !== state.route.id) toast({ approve: t('다른 세션에서 승인이 필요해'), mission: d.run.hold?.kind === 'roles' ? t('다른 세션에서 계획이 나왔어. 담당을 보고 시작을 눌러 줘') : t('다른 세션에서 목표 판정을 보고 답해 줘'), cap: t('다른 세션에서 목표가 호출 상한에 닿았어'), quota: t('다른 세션에서 목표가 사용량 한도에 걸려 멈췄어'), limitcap: t('다른 세션에서 목표가 구독 한도 상한에 닿아 시작하기 전에 물어봤어'), fork: t('다른 세션에서 목표의 회의가 두 안으로 갈려서 골라 달래') }[d.run.hold?.reason] || t('다른 세션에서 결정이 필요해'), 'warn');
      notifyRun(d.sessionId, d.run);
      notifyAsk(d.sessionId, d.run);
      break;
    }
    case 'usage': state.usage = d; break;
    case 'modelScores': state.modelScores = d; break; // 공개 모델 점수 받기가 끝났거나 모드가 바뀌었다(결정 0053). 라우팅 화면의 카드가 다시 읽는다
    case 'providers': setProviders(d); break;
    case 'agents': state.agents = d; break;
    case 'notes': state.noteDrafts = { ...state.noteDrafts, [d.agentId]: d.drafts || 0 }; break;
    // 목표 모드와 목표(결정 0014): 세션 요약 이벤트에는 실리지 않아서 따로 온다
    case 'mission': { const s = state.sessionData[d.sessionId]; if (s) { s.goalMode = !!d.goalMode; s.mission = d.mission || null; s.capAsk = d.capAsk || []; s.autoChain = d.autoChain || null; s.persistent = !!d.persistent; } break; } // capAsk: 목표 카드의 "상한 넘음" 칩(서버가 센 값, 결정 0026)
    case 'teams': state.teams = d; break;
    case 'skills': state.skills = d; break;
    case 'connectors': state.connectors = d; break;
    case 'plugins': state.plugins = d; break;
    case 'skins': state.skins = d; break;
    case 'schedules': state.schedules = d; break;
    case 'mailbox': {
      const had = new Set((state.mailbox?.items || []).map((x) => x.id));
      const fresh = d.connected && d.start === 'ask' ? d.items.filter((x) => x.status === 'new' && !had.has(x.id)) : [];
      if (state.mailbox?.connected && fresh.length && state.route.view !== 'mailbox') toast(t('노션 우체통에 새 일이 {n}개 왔어: {title}', { n: fresh.length, title: fresh[0].title }), 'info', 6000);
      state.mailbox = d;
      break;
    }
    case 'watch': state.watch = d; break;
    case 'browserLive': state.browserLive = { ...state.browserLive, [d.sessionId]: { on: !!d.on, agentId: d.agentId || null, reason: d.reason || null } }; break;
    case 'tasks': state.tasks = d; break;
    case 'skillKo': toast(d.saved ? t('스킬 설명 {n}개를 한글로 저장했어. 남은 것 {left}개.', { n: d.saved, left: d.missing }) : d.failed ? t('스킬 설명 번역이 끝나지 못했어. 세션을 확인해줘.') : t('번역 결과를 읽지 못했어. 세션의 답을 확인해줘.'), d.saved ? 'ok' : 'error'); break;
    case 'settings': state.settings = d; applyTheme(); applyLang(); break;
    case 'sessionsReset': resync(); break;
    default: break;
  }
}

// 데스크톱 알림: 창이 뒤에 있을 때만, 같은 실행의 같은 상태는 한 번만 띄운다
export async function askNotifyPermission() {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  return (await Notification.requestPermission()) === 'granted';
}

const notified = new Set();
// 에이전트가 질문했을 때: 질문마다 한 번만 알린다(실행 상태는 자주 다시 오니까)
function notifyAsk(sessionId, run) {
  const a = run.asks?.[0];
  if (!a || notified.has(a.id)) return;
  notified.add(a.id);
  if (sessionId !== state.route.id) toast(t('다른 세션에서 에이전트가 질문했어'), 'warn');
  if (!state.settings.desktopNotify || document.hasFocus()) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const n = new Notification(t('에이전트가 질문했어'), { body: state.sessions.find((s) => s.id === sessionId)?.title || t('오피스 크루'), tag: `crew-${sessionId}` });
  n.onclick = () => { window.focus(); go('session', sessionId); n.close(); };
}
function notifyRun(sessionId, run) {
  const title = {
    waiting: { approve: t('승인이 필요해'), mission: run.hold?.kind === 'roles' ? t('계획이 나왔어. 담당을 보고 시작을 눌러 줘') : t('목표 판정을 보고 답해 줘'), cap: t('목표가 호출 상한에 닿았어'), quota: t('목표가 사용량 한도에 걸려 멈췄어'), limitcap: t('목표가 구독 한도 상한에 닿아 시작하기 전에 물어봤어'), fork: t('목표의 회의가 두 안으로 갈려서 골라 달래') }[run.hold?.reason] || t('결정이 필요해'),
    done: t('작업이 끝났어'),
    error: t('작업이 실패했어'),
  }[run.status];
  if (!title || !state.settings.desktopNotify || document.hasFocus()) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const key = `${run.id}:${run.status}:${run.hold?.at ?? ''}`; // 같은 단계를 고친 뒤 다시 기다릴 때도 새로 알린다
  if (notified.has(key)) return;
  notified.add(key);
  const n = new Notification(title, { body: state.sessions.find((s) => s.id === sessionId)?.title || t('오피스 크루'), tag: `crew-${sessionId}` });
  n.onclick = () => { window.focus(); go('session', sessionId); n.close(); };
}

// 화면 언어 적용: 설정값(비면 브라우저 언어). 바뀌면 모델 목록(서버가 라벨을 번역)도 다시 받는다
export function applyLang() {
  const prev = getLang();
  setLang(state.settings.lang || navigator.language);
  document.title = t('오피스 크루');
  if (prev !== getLang()) reloadCatalog();
}
// AI 상태(탐지 결과)를 바꾸는 곳은 모두 이걸 쓴다: CLI 가 바뀌면(업데이트·설치) 그 CLI 의 모델 목록도 달라지니 받아 둔 목록을 다시 받는다
export function setProviders(list) {
  state.providers = list; setAccountNames(list);
  if (catalogStale(state.catalog, list)) reloadCatalog();
}
// 받아 둔 모델 목록이 있을 때만 다시 받는다(없으면 여는 화면이 받는다)
function reloadCatalog() {
  if (!state.catalog) return;
  get('/api/routing/catalog').then((c) => { state.catalog = { ...c, at: Date.now() }; changed(); }).catch(() => {});
}

export function applyTheme() {
  const t = state.settings.theme || 'system';
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#17171a' : '#f6f5f2');
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);

let connectedOnce = false;
let bootAt = 0;
export async function boot() {
  try {
    const b = await get('/api/bootstrap');
    bootAt = Date.now();
    Object.assign(state, {
      version: b.version, home: b.home, agents: b.agents, teams: b.teams, sessions: b.sessions, settings: b.settings,
      providers: b.providers, usage: b.usage, skills: b.skills, connectors: b.connectors, plugins: b.plugins, skins: b.skins, schedules: b.schedules || [], tasks: b.tasks || [], mailbox: b.mailbox || null,
      active: new Set(b.active || []), cooldown: b.cooldown || {}, noteDrafts: noteDraftsOf(b.agents),
    });
    setAccountNames(state.providers);
    applyTheme();
    applyLang();
    connectEvents((type, d) => {
      handle(type, d);
      for (const fn of evSubs) { try { fn(type, d); } catch (e) { console.error(e); } }
      changed(type === 'delta' ? DELTA_MS : 16);
    }, (ok) => {
      const was = state.connected;
      state.connected = ok;
      // 재연결되면 전체를 다시 받아 빠진 이벤트를 메운다.
      // 처음 연결은 방금 받은 것과 같으므로 다시 받지 않는다(같은 걸 두 번 받아 켤 때 느려졌다). 연결이 3초 넘게 걸렸으면 그 사이를 메우려고 받는다
      const first = !connectedOnce;
      connectedOnce = connectedOnce || ok;
      if (ok && !was && state.ready && (!first || Date.now() - bootAt > 3000)) resync();
      changed();
    });
    const last = localStorage.getItem('ui.session');
    const first = state.sessions.find((s) => s.id === last) || state.sessions[0];
    state.ready = true;
    if (first) go('session', first.id); else changed();
  } catch (e) {
    state.error = e.message;
    changed();
  }
}
