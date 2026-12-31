// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// JSON 파일 저장소: 컬렉션은 파일 1개, 세션은 세션마다 파일 1개
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { seedData, defaultSettings } from './seed.js';
import { tr } from './i18n.js';
import { cutMission } from './mission.js';

export function newId(prefix = 'id') {
  return `${prefix}-${crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, '').slice(0, 8).toLowerCase()}`;
}

const COLLECTIONS = ['agents', 'teams', 'connectors', 'skills', 'skins', 'plugins', 'schedules', 'tasks'];
// 예전 첫 실행 데이터에 있던 데모 팀과 데모 에이전트(결정 0021에서 없앴다. 이미 깔린 데이터는 #dropDemo 가 정리한다)
export const DEMO_TEAM_ID = 'team-demo';
export const DEMO_AGENT_IDS = ['demo-researcher', 'demo-organizer', 'demo-analyst', 'demo-builder'];
const MAX_CACHE = Number(process.env.OFFICE_CREW_SESSION_CACHE || 12); // 메모리에 올려둘 세션 본문 수

// mode: 새로 쓰는 파일의 권한(예: 방 파일 0o600, 결정 0035). 안 주면 지금처럼 기본값
export function writeAtomic(file, text, { mode } = {}) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, mode ? { mode } : undefined);
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; } catch (e) {
      // 윈도우에서 백신·인덱서가 파일을 잡고 있으면 잠깐 실패할 수 있다
      if (i >= 5) { fs.copyFileSync(tmp, file); fs.rmSync(tmp, { force: true }); return; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
    }
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

// 사람이 볼 일(사이드바 "기다리는 일"): 마지막 실행이 승인·결정을 기다리거나, 일시정지했거나,
// 오류로 끝났거나, 끝나서 결과 확인이 남았으면 그 종류와 기다리기 시작한 시각. 사용자가 중지한 실행은 뺀다
export function attentionOf(run) {
  if (!run) return null;
  const at = (t) => ({ runId: run.id, since: t || run.startedAt });
  // 목표의 판정 뒤 묻기(mission)와 호출 상한(cap)은 따로 보여 준다(결정 0015). 한도 대기(quota)도(결정 0019), 구독 한도 상한(limitcap)도(결정 0026), 두 갈래(fork)도(결정 0031)
  // 계획 보고 시작(roles)도(결정 0047)
  if (run.status === 'waiting' && run.hold?.kind === 'roles') return { kind: 'roles', ...at(run.hold.at) };
  // 한도 대기에서 자동 이어 가기를 골랐으면(hold.autoAt) auto 표시: 사람이 답하지 않아도 이어 간다(창 제목 "답 필요"·미룸 깨우기에서 뺀다, 결정 0049)
  if (run.status === 'waiting') return { kind: { approve: 'approve', mission: 'verdict', cap: 'cap', quota: 'quota', limitcap: 'limitcap', fork: 'fork' }[run.hold?.reason] || 'decide', ...at(run.hold?.at), ...(run.hold?.reason === 'quota' && run.hold.autoAt ? { auto: true } : {}) };
  if (run.status === 'running' && run.asks?.length) return { kind: 'ask', ...at(run.asks[0].at) };
  if (run.status === 'paused') return { kind: 'paused', ...at(run.hold?.at) };
  if (run.status === 'error' && run.endedAt) return { kind: 'failed', ...at(run.endedAt) };
  if (run.status === 'done' && run.endedAt) return { kind: 'done', ...at(run.endedAt) };
  return null;
}

// 세션 정리(결정 0049): 끝냄(done)·미룸(snoozed)·보관(archived). 값이 없으면 보통 세션(옛 데이터 포함). 지우기와 다르다(기록은 그대로 남는다)
export const TIDY_STATES = ['done', 'snoozed', 'archived'];
export const SNOOZE_MAX = 30 * 86400000; // 미루기는 30일 안쪽까지
// 사용자가 답해야 하는 기다림(질문·승인·판정·결정·상한·한도 대기 등). 자동 이어 가기를 고른 한도 대기는 답할 게 없다
const ANSWER_KINDS = new Set(['ask', 'approve', 'verdict', 'roles', 'cap', 'quota', 'limitcap', 'fork', 'decide']);
export const needsUser = (a) => !!a && ANSWER_KINDS.has(a.kind) && !a.auto;
const WAKE_MIN_MS = 1000; // 미룸 깨우기 회차 사이 최소 간격(첫 회차는 바로. 깨우지 못한 세션 때문에 쉬지 않고 돌지 않게)
const WAKE_MAX_MS = 60000; // 한 번에 최대 60초만 기다리고 다시 본다(PC 잠듦·시계 바뀜 대비)

// PATCH 로 온 값 검사: null·'' 이면 보통으로(null), 아니면 { state, at, until? }. 잘못된 값은 status 400 오류
export function cleanTidy(state, until, now = Date.now()) {
  if (state === null || state === '' || state === 'normal') return null;
  if (!TIDY_STATES.includes(state)) throw Object.assign(new Error(tr('정리 상태는 done·snoozed·archived 가운데 하나여야 해.')), { status: 400 });
  if (state !== 'snoozed') return { state, at: now };
  const u = Number(until);
  if (!Number.isFinite(u) || u <= now || u > now + SNOOZE_MAX) throw Object.assign(new Error(tr('미룰 때는 지금부터 30일 안의 깨울 시각이 있어야 해.')), { status: 400 });
  return { state, at: now, until: Math.round(u) };
}

// 정리한 뒤 새 일이 생겼으면 보통으로 돌린다(돌렸으면 true). 끝냄: 그 뒤에 만든 에이전트 답 글이 실제로 옴(글이 있거나 끝남·오류로 닫힘. 막 시작한 빈 글은 아직 아니다)
// 이나 새 기다림(사용자가 건 일시정지는 빼고). 사용자 말·추가 지시·시스템 글·카드는 세지 않는다.
// 미룸: 깨울 시각이 지났거나, 그 뒤에 답이 필요한 기다림이나 오류로 끝남이 생김. 보관은 사용자가 꺼낼 때까지 그대로
export function wakeTidy(s, now = Date.now()) {
  const td = s?.tidy;
  if (!td) return false;
  if (!TIDY_STATES.includes(td.state)) { delete s.tidy; return true; }
  if (td.state === 'archived') return false;
  const at = Number(td.at) || 0;
  const a = attentionOf(s.runs?.[s.runs.length - 1]);
  let wake = false;
  const answered = (m) => m.role === 'agent' && (m.createdAt || 0) > at && (String(m.text || '').trim() !== '' || m.status === 'done' || m.status === 'error');
  if (td.state === 'done') wake = (s.messages || []).some(answered) || (!!a && a.kind !== 'paused' && a.since > at);
  else wake = !(Number(td.until) > now) || (!!a && (needsUser(a) || a.kind === 'failed') && a.since > at);
  if (wake) delete s.tidy;
  return wake;
}

export class Store {
  constructor(dirs) {
    this.dirs = dirs;
    this.cols = {};
    this.settings = {};
    this.usage = {};
    this.sessions = new Map(); // 본문 캐시(최근 사용 순, 최대 MAX_CACHE개 + 실행 중인 것)
    this.meta = new Map(); // 전체 세션 목록 정보(가벼움)
    this.pinned = new Set(); // 실행 중이라 캐시에서 내리면 안 되는 세션
    this.timers = new Map();
    this.sizes = new Map(); // 세션 id → 지난번에 쓴 파일 글자 수(스트리밍 중 저장 간격, streamDelay)
    this.indexTimer = null;
    this.onDelete = []; // 세션을 지운 뒤 부를 함수(세션 id). 브라우저 화면 폴더·기록 지우기(결정 0029)
    this.onWake = []; // 미룬 세션이 시각이 돼서 깼을 때 부를 함수(세션 요약). 화면에 알린다(결정 0049)
    this.wakeTimer = null;
    this.wakeLast = 0; // 마지막 깨우기 회차 시각
    this.wakeStuck = new Set(); // 깨우려 했지만 파일이 깨졌거나 저장이 실패한 세션(다음 깨우기 계산에서 뺀다. 저장에 성공하면 다시 넣는다)
  }

  init() {
    const first = !fs.existsSync(path.join(this.dirs.home, 'agents.json'));
    const seed = seedData();
    for (const c of COLLECTIONS) this.cols[c] = readJson(this.#file(c), first ? (seed[c] || []) : []);
    const saved = readJson(this.#file('settings'), {});
    this.settings = { ...defaultSettings(), ...saved };
    // 2026-12-14: 가벼운 모드는 절약과 따로 켜는 설정(leanLight)이 됐다. 절약을 직접 켜 둔 사용자는 그때 가벼운 모드도 같이 받고 있었으니 한 번만 켜 둔다(옛 'normal' 설정은 그대로 둔다.
    // 2026-12-22(결정 0026 개정): 절약이 모두의 기본이다. 1.3.1 전의 데이터 폴더(savingsDefault 표시가 없음)는 처음 켤 때 한 번 lean 으로 옮긴다. 옛 설정에서는 "바꾼 적 없는 normal" 과 "고른 normal" 을
    // 가를 수 없어 둘 다 옮긴다. 그 뒤에 사용자가 고른 값은 다시 건드리지 않는다. 옮길 때 가벼운 모드(leanLight)는 켜지 않는다
    if (!('savingsDefault' in saved) && (fs.existsSync(this.#file('settings')) || !first)) {
      if (saved.savings !== 'lean') { this.settings.savings = 'lean'; this.settings.leanLight = saved.leanLight === true; }
      this.settings.savingsDefault = 1;
      try { this.saveSettings(); } catch { /* 설정 파일에 못 쓰면(읽기 전용) 이번 실행에만 적용하고 앱은 켠다 */ }
    }
    // 2026-12-28(결정 0060): 기본 그림이 마을에서 작업실로 바뀌었다. 옛 데이터 폴더는 처음 켤 때 한 번만 옮긴다("바꾼 적 없는 마을"과 "고른 마을"을 가를 수 없어 둘 다).
    // 다른 스킨을 고른 사람은 그대로 두고, 그 뒤에 마을을 다시 고르면 다시 건드리지 않는다
    if (!('skinDefault' in saved) && (fs.existsSync(this.#file('settings')) || !first)) {
      if (!saved.skin || saved.skin === 'village') this.settings.skin = 'workshop';
      this.settings.skinDefault = 1;
      try { this.saveSettings(); } catch { /* 못 쓰면 이번 실행에만 적용한다 */ }
    }
    if (saved.savings === 'lean' && !('leanLight' in saved)) { this.settings.leanLight = true; if (fs.existsSync(this.#file('settings'))) this.saveSettings(); }
    this.usage = readJson(this.#file('usage'), { byProvider: {}, byDay: {}, limits: {} });
    // 세션 본문은 필요할 때만 읽는다(메모리 절약). 목록은 index.json + 새 파일만 한 번 읽어 맞춘다
    this.meta = new Map(Object.entries(readJson(this.#indexFile(), {})));
    const files = new Set(fs.readdirSync(this.dirs.sessions).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => f.slice(0, -5)));
    for (const id of [...this.meta.keys()]) if (!files.has(id)) this.meta.delete(id);
    for (const id of files) {
      if (this.meta.has(id)) continue;
      const s = readJson(path.join(this.dirs.sessions, `${id}.json`), null);
      if (s?.id) this.meta.set(s.id, this.#metaOf(s));
    }
    // 재시작 직후엔 실행 중인 게 없다(기다리던 실행도 중지로 바뀌니 "기다리는 일"에서 뺀다)
    this.stale = [...this.meta].filter(([, m]) => m.running).map(([id]) => id); // 실행 중에 꺼진 세션(오케스트레이터가 한 번 정리한다)
    for (const m of this.meta.values()) {
      m.running = false;
      if (['approve', 'decide', 'paused', 'ask'].includes(m.attention?.kind)) m.attention = null;
    }
    this.#saveIndexSoon();
    this.#scheduleWake(); // 꺼져 있는 동안 깰 시각이 지난 미룸도 켜자마자 깨운다(결정 0049)
    if (first) {
      for (const c of COLLECTIONS) this.#saveCol(c);
      this.saveSettings();
    }
    this.#migrate();
    return this;
  }

  // 예전 형식 데이터를 새 형식으로(안전하게 여러 번 실행돼도 같은 결과)
  #migrate() {
    let dirty = false;
    for (const a of this.cols.agents) {
      // 없앤 옛 `antigravity` 프로바이더 id 를 쓰던 에이전트는 자동 라우팅으로 바꾼다(지금의 안티그래비티 CLI 는 ACP 프리셋이라 이 id 를 쓰지 않는다. 결정 0033)
      if (a.provider === 'antigravity') { a.provider = 'claude'; a.model = ''; a.routing = 'auto'; a.routingProfile ||= 'balanced'; dirty = true; }
      if (!a.routing) { a.routing = 'manual'; dirty = true; }
    }
    if (dirty) this.#saveCol('agents');
    // 옛 시드의 기본 팀 설명(옛 안티그래비티 에이전트를 소개)은 한 번만 시드 문구로 바꾼다. 안티그래비티 CLI 를 다시 지원하니(결정 0033)
    // 그 뒤 사용자가 쓴 '안티그래비티' 설명은 건드리지 않는다(antigravityNoteFixed: 이 정리를 한 번 했다는 내부 표시)
    if (!this.settings.antigravityNoteFixed) {
      const team = this.get('teams', 'team-default');
      if (team && /안티그래비티/.test(team.description || '')) {
        team.description = seedData().teams.find((x) => x.id === 'team-default').description;
        this.#saveCol('teams');
      }
      this.settings.antigravityNoteFixed = true;
      this.saveSettings();
    }
    this.#dropDemo();
  }

  // 없앤 데모 팀과 데모 에이전트(결정 0021). 한 번만 돈다: 끝나면 설정에 demoDropped 표시를 남기고, 그 뒤에는 API 로 같은 id 를 다시 만들었거나
  // 백업에서 되살린 것을 지우지 않는다(droppedDemo: 이번에 켤 때 돌았는지. index.js 가 역할 노트 이름 바꾸기를 이때만 한다).
  // 데모 에이전트는 아직 가상 AI(mock)로 직접 설정된 것만 지우고(진짜 AI로 바꿨거나 자동 라우팅으로 돌린 건 남긴다), 다른 팀의 단계에서도 뺀다.
  // 데모 팀은 단계에 든 에이전트가 전부 데모 에이전트이고 그들이 이번에 지워지거나 이미 없을 때만 지운다. 사용자가 진짜 에이전트를 넣었거나
  // 남긴 데모 에이전트가 들어 있으면 팀은 남기고 다른 팀처럼 지운 에이전트만 뺀다(이름은 사용자 데이터라 그대로 둔다).
  // 단계 정리는 에이전트 삭제(DELETE /api/agents/:id)와 같다: 비게 된 단계는 빠지고, 단계가 하나도 안 남은 팀도 지우지 않는다.
  // 역할 노트는 앱이 켜질 때 index.js 가 이름을 바꿔 둔다(에이전트 삭제와 같게). 데모 팀으로 하던 세션은 기록으로 그대로 둔다
  #dropDemo() {
    if (this.settings.demoDropped) return;
    this.droppedDemo = true;
    const gone = new Set(DEMO_AGENT_IDS.filter((id) => { const a = this.get('agents', id); return a && a.provider === 'mock' && a.routing !== 'auto'; }));
    if (gone.size) {
      this.cols.agents = this.cols.agents.filter((a) => !gone.has(a.id));
      this.#saveCol('agents');
    }
    let teamsDirty = false;
    const demoTeam = this.get('teams', DEMO_TEAM_ID);
    const onlyDemo = (demoTeam?.stages || []).flatMap((s) => s.agentIds || []).every((id) => DEMO_AGENT_IDS.includes(id) && !this.get('agents', id));
    if (demoTeam && onlyDemo) { this.cols.teams = this.cols.teams.filter((t) => t.id !== DEMO_TEAM_ID); teamsDirty = true; }
    if (gone.size) {
      this.cols.teams = this.cols.teams.map((t) => {
        const stages = (t.stages || []).map((s) => ({ ...s, agentIds: (s.agentIds || []).filter((x) => !gone.has(x)) })).filter((s) => s.agentIds.length);
        if (stages.length === (t.stages || []).length && stages.every((s, i) => s.agentIds.length === (t.stages[i].agentIds || []).length)) return t;
        teamsDirty = true;
        return { ...t, stages, updatedAt: Date.now() };
      });
    }
    if (teamsDirty) this.#saveCol('teams');
    // 기본 팀·기본 에이전트가 지운 것을 가리키면 기본 팀(없으면 남은 첫 팀)과 그 팀의 첫 에이전트(없으면 남은 첫 에이전트)로
    if (this.settings.defaultTeamId === DEMO_TEAM_ID && !this.get('teams', DEMO_TEAM_ID)) {
      this.settings.defaultTeamId = (this.get('teams', 'team-default') || this.cols.teams[0])?.id || null;
    }
    if (DEMO_AGENT_IDS.includes(this.settings.defaultAgentId) && !this.get('agents', this.settings.defaultAgentId)) {
      const t = this.get('teams', this.settings.defaultTeamId);
      const first = (t?.stages || []).flatMap((s) => s.agentIds || []).find((id) => this.get('agents', id));
      this.settings.defaultAgentId = first || this.cols.agents[0]?.id || '';
    }
    this.settings.demoDropped = true;
    this.saveSettings();
  }

  #file(name) { return path.join(this.dirs.home, `${name}.json`); }
  #saveCol(c) { writeAtomic(this.#file(c), JSON.stringify(this.cols[c], null, 2)); }

  all(c) { return this.cols[c]; }
  get(c, id) { return this.cols[c].find((x) => x.id === id) || null; }

  upsert(c, obj, prefix = c.slice(0, -1)) {
    const list = this.cols[c];
    const now = Date.now();
    if (!obj.id) obj.id = newId(prefix);
    const i = list.findIndex((x) => x.id === obj.id);
    if (i >= 0) list[i] = { ...list[i], ...obj, updatedAt: now };
    else list.push({ createdAt: now, ...obj, updatedAt: now });
    this.#saveCol(c);
    return list[i >= 0 ? i : list.length - 1];
  }

  remove(c, id) {
    const before = this.cols[c].length;
    this.cols[c] = this.cols[c].filter((x) => x.id !== id);
    if (this.cols[c].length !== before) this.#saveCol(c);
    return before !== this.cols[c].length;
  }

  saveSettings() { if (!this.closed) writeAtomic(this.#file('settings'), JSON.stringify(this.settings, null, 2)); }
  saveUsage() {
    if (this.closed) return;
    try { writeAtomic(this.#file('usage'), JSON.stringify(this.usage, null, 2)); } catch (e) { console.error('[사용량 저장 실패]', e.message); }
  }

  // ── 세션 ──
  #indexFile() { return path.join(this.dirs.sessions, 'index.json'); }
  #saveIndexSoon() {
    clearTimeout(this.indexTimer);
    this.indexTimer = setTimeout(() => {
      if (this.closed) return;
      try { writeAtomic(this.#indexFile(), JSON.stringify(Object.fromEntries(this.meta))); } catch (e) { console.error('[목록 저장 실패]', e.message); }
    }, 300);
    this.indexTimer.unref?.();
  }

  // 디스크에서 읽은 세션의 "실행 중" 흔적은 이전 실행이 끊긴 것이므로 정리
  #fixStale(s) {
    // cut: 끊긴 실행·대기열에 있던 말이라는 표시. 오케스트레이터가 기억에 넣을 때 보고 지운다
    // 그 실행에서 돌던 단계(도는 중·승인 대기)도 멈춘 단계로(단계 띠에 도는 표시가 남지 않게)
    for (const r of s.runs || []) {
      if (!['running', 'paused', 'waiting'].includes(r.status)) continue;
      r.status = 'stopped'; r.endedAt ||= Date.now(); r.hold = null; r.cut = true;
      for (const st of r.stages || []) if (st.status === 'running' || st.status === 'review') st.status = 'stopped';
    }
    for (const m of s.messages || []) if (m.status === 'streaming' || m.status === 'queued') { if (m.status === 'queued') m.cut = true; m.status = 'stopped'; }
    // 완주 보고(결정 0025)의 바뀐 파일을 git 에 묻는 중에 앱이 꺼졌으면 카드에 "물어보는 중"이 남지 않게 못 채운 것으로
    for (const m of s.messages || []) if (m.kind === 'report' && m.filesState === 'pending') m.filesState = 'none';
    cutMission(s); // 도는 중이던 목표는 끊김으로(저절로 다시 시작하지 않는다. 결정 0014)
    return s;
  }

  // 실행 중에 꺼진 세션 id 를 한 번만 내준다
  takeStale() { const ids = this.stale || []; this.stale = []; return ids; }

  #evict() {
    for (const [id] of this.sessions) {
      if (this.sessions.size <= MAX_CACHE) break;
      if (this.pinned.has(id) || this.timers.has(id)) continue;
      this.sessions.delete(id);
    }
  }

  pin(id) { this.pinned.add(id); }
  unpin(id) { this.pinned.delete(id); this.#evict(); }
  hasSession(id) { return this.meta.has(id); }
  // 세션 파일이 디스크에 있는가: 같은 데이터 폴더를 쓰는 다른 앱이 지웠으면 기억에는 남아 있다
  sessionSaved(id) { return /^[\w-]+$/.test(String(id)) && fs.existsSync(path.join(this.dirs.sessions, `${id}.json`)); }

  #metaOf(s) {
    const last = s.messages.findLast((m) => m.text); // 글이 없는 것(영입 제안·목표 카드)은 건너뛴다
    // 진행자 답 끝의 목표 카드 블록(```oc-goal 부터), 검수 답 끝의 판정 블록(```oc-review 부터), 조사 질문 블록(```oc-research 부터)은 미리보기에 넣지 않는다
    // (화면에서는 카드·기준표·질문 목록으로 보인다. 결정 0014·0015·0017). 일 카드의 계획 블록(oc-cards)과 막힘 블록(oc-blocked)도(결정 0018)
    const text = String(last?.text || '');
    const at = [text.indexOf('```oc-goal'), text.indexOf('```oc-review'), text.indexOf('```oc-research'), text.indexOf('```oc-cards'), text.indexOf('```oc-blocked')].filter((i) => i >= 0);
    const cut = at.length ? Math.min(...at) : -1;
    // 정리한 세션(결정 0049)은 "기다리는 일"·피드·창 제목 수에서 빠지게 기다림 표시를 싣지 않는다(새 일이 생기면 wakeTidy 가 먼저 풀어 준다).
    // 다만 보관 세션이 답을 기다리면(질문·승인 등) 실행이 조용히 멈춰 있지 않게 그 기다림은 싣는다(화면이 "보관됨" 표시를 달아 올린다)
    const td = s.tidy && TIDY_STATES.includes(s.tidy.state) && !(s.tidy.state === 'snoozed' && !(s.tidy.until > Date.now())) ? s.tidy : null;
    const att = attentionOf(s.runs[s.runs.length - 1]);
    return {
      id: s.id, title: s.title, teamId: s.teamId, agentId: s.agentId, cwd: s.cwd,
      pinned: !!s.pinned, createdAt: s.createdAt, updatedAt: s.updatedAt,
      messageCount: s.messages.length,
      preview: (cut >= 0 ? text.slice(0, cut).trimEnd() : text).slice(0, 80),
      previewRole: last?.role || '', // 미리보기가 누구 말인지(세션 피드가 "내 말"을 답과 구분한다)
      running: s.runs.some((r) => ['running', 'paused', 'waiting'].includes(r.status)),
      attention: !td || (td.state === 'archived' && needsUser(att)) ? att : null,
      tidy: td ? { state: td.state, at: td.at, ...(td.until ? { until: td.until } : {}) } : null,
    };
  }

  // 정리 상태 바꾸기(PATCH 가 cleanTidy 로 검사한 값. null 이면 보통으로). 저장하고 미룸 깨우기 시각을 다시 잡는다
  setTidy(s, tidy) {
    if (tidy) s.tidy = tidy; else delete s.tidy;
    this.saveSessionNow(s);
    this.#scheduleWake();
  }

  // 가장 이른 미룸 깨울 시각에 한 번 깨어 그 세션들을 보통으로 돌리고(저장·목록 맨 위로) onWake 로 알린다
  #scheduleWake() {
    clearTimeout(this.wakeTimer);
    this.wakeTimer = null;
    if (this.closed) return;
    let next = Infinity;
    for (const m of this.meta.values()) if (m.tidy?.state === 'snoozed' && !this.wakeStuck.has(m.id)) next = Math.min(next, Number(m.tidy.until) || 0);
    if (next === Infinity) return;
    this.wakeTimer = setTimeout(() => {
      this.wakeLast = Date.now();
      for (const m of [...this.meta.values()]) {
        if (m.tidy?.state !== 'snoozed' || m.tidy.until > Date.now() || this.wakeStuck.has(m.id)) continue;
        const s = this.getSession(m.id);
        if (s) this.saveSessionNow(s);
        // 파일이 깨져 못 읽었거나 저장이 실패해 여전히 미룸이면 다음 계산에서 뺀다(저장에 성공하면 saveSessionNow 가 다시 넣는다)
        if (!s || this.meta.get(m.id)?.tidy?.state === 'snoozed') { this.wakeStuck.add(m.id); continue; }
        for (const fn of this.onWake) { try { fn(this.meta.get(s.id)); } catch { /* 화면 알림 실패는 넘긴다 */ } }
      }
      this.#scheduleWake();
    }, Math.min(Math.max(0, next - Date.now(), this.wakeLast + WAKE_MIN_MS - Date.now()), WAKE_MAX_MS));
    this.wakeTimer.unref?.();
  }

  sessionMeta(s) {
    if (wakeTidy(s) && this.meta.has(s.id)) this.saveSession(s, 100); // 새 글·기다림으로 깬 세션은 저장한다(목록 맨 위로)
    const m = this.#metaOf(s);
    if (this.meta.has(s.id) || this.sessions.has(s.id)) { this.meta.set(s.id, m); this.#saveIndexSoon(); }
    return m;
  }

  listSessions() {
    return [...this.meta.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getSession(id) {
    const hit = this.sessions.get(id);
    if (hit) { this.sessions.delete(id); this.sessions.set(id, hit); return hit; } // 최근 사용으로 갱신
    if (!this.meta.has(id) || !/^[\w-]+$/.test(id)) return null;
    const s = readJson(path.join(this.dirs.sessions, `${id}.json`), null);
    if (!s?.id) return null;
    this.sessions.set(id, this.#fixStale(s));
    this.#evict();
    return s;
  }

  createSession(data = {}) {
    const now = Date.now();
    const s = {
      id: newId('s'), title: data.title || tr('새 세션'), teamId: data.teamId ?? null, agentId: data.agentId ?? null,
      cwd: data.cwd || '', pinned: false, createdAt: now, updatedAt: now,
      providerSessions: {}, messages: [], runs: [],
    };
    this.sessions.set(s.id, s);
    this.meta.set(s.id, this.#metaOf(s));
    this.saveSessionNow(s);
    this.#evict();
    return s;
  }

  // 출력이 계속 들어와도 늦어도 delay 안에는 저장되게: 이미 더 이른 저장이 예약돼 있으면 그대로 둔다
  saveSession(s, delay = 400) {
    s.updatedAt = Date.now();
    if (this.closed) return;
    const due = Date.now() + delay;
    const cur = this.timers.get(s.id);
    if (cur && cur.due <= due) return;
    if (cur) clearTimeout(cur.t);
    this.timers.set(s.id, { due, t: setTimeout(() => this.saveSessionNow(s), delay) });
  }

  // CLI 출력이 들어오는 동안의 저장 간격(결정 0041): 저장할 때마다 세션 전체를 JSON 으로 만들어 다시 쓰므로, 큰 세션은 지난번에 쓴 JSON 글자 수 4,096자 당 1ms 로 늘린다
  // (글자 수 기준: 약 330만 자까지는 base 그대로, 1,500만 자면 약 3.7초, 최대 4초. 한글이 많으면 파일 바이트는 글자 수보다 크다). 끝·멈춤·승인 같은 다른 저장은 그대로 빠르고, 끌 때는 flush 가 바로 쓴다
  streamDelay(id, base = 800) { return Math.max(base, Math.min(4000, Math.round((this.sizes.get(id) || 0) / 4096))); }

  saveSessionNow(s) {
    const cur = this.timers.get(s.id);
    if (cur) clearTimeout(cur.t);
    this.timers.delete(s.id);
    if (this.closed || !this.meta.has(s.id)) return;
    if (wakeTidy(s)) s.updatedAt = Date.now(); // 정리했던 세션에 새 일이 생겼으면 보통으로(결정 0049)
    try {
      const text = JSON.stringify(s);
      writeAtomic(path.join(this.dirs.sessions, `${s.id}.json`), text);
      this.sizes.set(s.id, text.length);
      const before = this.meta.get(s.id)?.tidy;
      this.meta.set(s.id, this.#metaOf(s));
      this.#saveIndexSoon();
      // 정리 상태가 바뀌었거나(목록 파일에 없던 미룸 포함) 깨우지 못하던 세션이 저장됐으면 깨우기 시각을 다시 잡는다(결정 0049)
      const after = this.meta.get(s.id).tidy;
      if (this.wakeStuck.delete(s.id) || before?.state !== after?.state || before?.until !== after?.until) this.#scheduleWake();
    } catch (e) {
      // 백신 등이 파일을 잡고 있어도 서버는 계속 돌고, 잠시 뒤 다시 저장한다
      console.error('[저장 실패, 2초 뒤 재시도]', e.message);
      this.timers.set(s.id, { due: Date.now() + 2000, t: setTimeout(() => this.saveSessionNow(s), 2000) });
    }
  }

  deleteSession(id) {
    clearTimeout(this.timers.get(id)?.t);
    this.timers.delete(id);
    this.sessions.delete(id);
    this.meta.delete(id);
    this.pinned.delete(id);
    this.sizes.delete(id);
    fs.rmSync(path.join(this.dirs.sessions, `${id}.json`), { force: true });
    // 건네려고 만든 대화 파일도 같이. 에이전트가 읽는 중이라 못 지워도 세션 삭제는 끝낸다
    try { if (this.dirs.handoff && /^[\w-]+$/.test(String(id))) fs.rmSync(path.join(this.dirs.handoff, id), { recursive: true, force: true }); } catch { /* 못 지운 폴더는 남는다(저장 공간 보고의 handoff 크기에 잡힌다) */ }
    // 지운 뒤 할 일(브라우저 화면 폴더와 기록 등). 하나가 실패해도 세션 삭제는 끝낸다
    for (const fn of this.onDelete) { try { fn(id); } catch { /* 남는다 */ } }
    this.#saveIndexSoon();
  }

  flush() {
    for (const id of [...this.timers.keys()]) {
      const s = this.sessions.get(id);
      if (s) this.saveSessionNow(s);
    }
  }

  // 종료: 남은 저장을 끝내고 이후 쓰기는 막는다
  close() {
    this.flush();
    this.saveUsage();
    clearTimeout(this.indexTimer);
    clearTimeout(this.wakeTimer);
    try { writeAtomic(this.#indexFile(), JSON.stringify(Object.fromEntries(this.meta))); } catch { /* 종료 중 */ }
    this.closed = true;
  }
}
