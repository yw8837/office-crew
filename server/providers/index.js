// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 프로바이더 목록과 탐지 결과 캐시
import claude, { observedModels, setObserveHook } from './claude.js';
import codex, { makeCodex } from './codex.js';
import path from 'node:path';
import gemini from './gemini.js';
import hermes from './hermes.js';
import openai from './openai.js';
import local from './local.js';
import acp from './acp.js';
import mock from './mock.js';
import assistant from './assistant.js';
import { tr } from '../i18n.js';
import { versionAtLeast } from '../usage.js';

export const PROVIDERS = { claude, codex, gemini, hermes, openai, local, acp, assistant, mock };
// 화면에 보이지 않는 프로바이더: 가상 AI(mock)는 테스트용으로만 남는다(결정 0021). 저장·실행은 되지만 화면에 주는 목록(list·catalog)에는 없다
export const HIDDEN_PROVIDERS = new Set(['mock']);

// 추가 계정 id 규칙(폴더 이름·프로바이더 id 에 들어가므로 영문·숫자만)
export const ACCOUNT_ID = /^[a-z0-9]{4,16}$/;
export const accountProviderId = (accId) => `codex-${accId}`;
export const codexAccountHome = (dataHome, accId) => path.join(dataHome, 'accounts', `codex-${accId}`);

// 설정의 codexAccounts 와 PROVIDERS 를 맞춘다(없어진 계정은 뺀다). 기본 프로바이더 뒤, 다른 AI 앞에 오게 순서를 다시 짠다
export function syncCodexAccounts(accounts = [], dataHome) {
  const want = new Map();
  for (const a of accounts) if (ACCOUNT_ID.test(a?.id || '')) want.set(accountProviderId(a.id), a);
  const rest = Object.entries(PROVIDERS).filter(([id]) => !id.startsWith('codex-'));
  for (const k of Object.keys(PROVIDERS)) delete PROVIDERS[k];
  for (const [id, p] of rest) {
    PROVIDERS[id] = p;
    if (id === 'codex') for (const [pid, a] of want) PROVIDERS[pid] = makeCodex({ id: pid, name: String(a.name || a.id).slice(0, 30), home: codexAccountHome(dataHome, a.id) });
  }
  return [...want.keys()];
}

export function providerInfo(p, detected) {
  // 로그인 안내는 보낼 때 그때 언어로 번역한다(탐지가 정한 로그인(ACP 의 agy)은 원문 키로 두어 언어를 바꾸면 바로 바뀌게)
  const login = detected?.login || p.login;
  return {
    id: p.id, label: p.label, sub: p.sub, kind: p.kind, color: p.color, base: p.base || p.id, accountName: p.account || '',
    efforts: p.efforts, caps: p.caps, ...(detected || {}), login: login && { ...login, hint: tr(login.hint) },
    // 추가 계정 이름(탐지 결과의 account = 로그인 표시와 섞이지 않게 따로)
    ...(p.account ? { accountName: p.account } : {}),
  };
}

const MODEL_TTL = 10 * 60 * 1000;

export class ProviderRegistry {
  constructor(store) {
    this.store = store;
    this.detected = {};
    this.at = 0;
    this.pending = null;
    this.modelCache = {}; // id → { at, version, list }
    this.timer = null;
    this.desk = null; // 폰 비서에게 맡기는 곳(결정 0059, server/index.js 가 넣는다)
    syncCodexAccounts(store.settings?.codexAccounts || [], store.dirs?.home || '');
    // Claude 별칭이 실제로 연결된 모델(예: opus → claude-opus-5-5)을 재시작해도 기억한다
    Object.assign(observedModels, store.settings?.claudeSeen || {});
    setObserveHook((alias, model, cli) => {
      if (!/^[a-z]+$/.test(alias) || !/^[\w.[\]-]{1,80}$/.test(model)) return;
      // 어느 CLI 버전에서 확인했는지도 같이(CLI 를 올리면 옛 기억을 다시 본다). 탐지는 30분에 한 번이라 그 실행이 알려 준 버전이 먼저다
      const on = [cli, this.detected.claude?.version].find((v) => /^\d+\.\d+\.\d+[\w.+-]{0,40}$/.test(v || '')) || '';
      // 탐지보다 먼저 CLI 가 올라간 걸 알았으면(더 새 버전일 때만: 올리기 전에 켜진 실행이 옛 버전을 알려 줘도 내리지 않는다) 그 버전으로 맞추고 화면에도 알린다(다음 탐지까지 옛 모델 목록을 보이지 않게)
      const d = this.detected.claude;
      const moved = !!d?.version && on !== d.version && versionAtLeast(on, d.version) === true;
      if (moved) { this.detected.claude = { ...d, version: on, updatedFrom: d.version }; delete this.modelCache.claude; }
      if (moved) queueMicrotask(() => this.onChange?.(this.list())); // 아래에서 기억까지 적은 뒤에
      if (store.settings.claudeSeen?.[alias] === model && (store.settings.claudeSeenOn?.[alias] || '') === on) return;
      store.settings.claudeSeen = { ...(store.settings.claudeSeen || {}), [alias]: model };
      store.settings.claudeSeenOn = { ...(store.settings.claudeSeenOn || {}), [alias]: on };
      try { store.saveSettings(); } catch { /* 저장 실패해도 이번 실행엔 반영됨 */ }
      delete this.modelCache.claude;
    });
  }

  list() { return Object.values(PROVIDERS).filter((p) => !HIDDEN_PROVIDERS.has(p.id)).map((p) => providerInfo(p, this.detected[p.id] || { checking: true })); }

  get(id) { return PROVIDERS[id] || null; }

  // timer: 30분 자동 다시 확인이면 true(탐지가 따로 부르는 명령을 줄일 수 있게 넘긴다. 안티그래비티 할당량은 이때 묻지 않는다)
  // background: 앱 시작 탐지. 오래 걸리는 확인(안티그래비티 할당량)은 기다리지 않고, 탐지가 later 로 알려 주면 끝난 뒤
  // 그 결과로(cached) 그 프로바이더만 다시 탐지해 onChange 로 알린다
  async refresh(only, { timer = false, cached = false, background = false } = {}) {
    if (this.pending && !only) return this.pending;
    const ids = only ? [only] : Object.keys(PROVIDERS);
    const job = Promise.all(ids.map(async (id) => {
      const before = this.detected[id]?.version;
      try {
        const d = await PROVIDERS[id].detect(this.store.settings, { timer, cached, background, desk: this.desk });
        if (d?.later) {
          const later = d.later;
          delete d.later;
          later.then(() => this.refresh(id, { cached: true })).then((list) => this.onChange?.(list)).catch(() => {});
        }
        // 탐지가 알려 준 한도(안티그래비티 할당량)는 사용량 추적기로 넘기고 화면에 보내는 탐지 결과에서는 뺀다
        if (d && (d.limits || d.dropLimits)) {
          const { limits = [], dropLimits = [] } = d;
          delete d.limits; delete d.dropLimits;
          try { this.onLimits?.(limits, dropLimits); } catch { /* 한도 저장이 실패해도 탐지 결과는 쓴다 */ }
        }
        this.detected[id] = d;
      } catch (e) { this.detected[id] = { installed: false, note: tr('탐지 실패: {msg}', { msg: e.message }) }; }
      // CLI 가 업데이트되면(버전 변경) 모델 목록을 바로 다시 읽게 캐시를 비운다
      const after = this.detected[id]?.version;
      if (before && after && before !== after) { this.detected[id].updatedFrom = before; delete this.modelCache[id]; }
    })).then(() => { this.at = Date.now(); return this.list(); });
    if (!only) this.pending = job.finally(() => { this.pending = null; });
    return job;
  }

  async models(id, { force = false, query = {} } = {}) {
    const p = PROVIDERS[id];
    if (!p) return [];
    if (p.caps.direct) return p.models(this.store.settings, { desk: this.desk }); // 이름 몇 개라 캐시하지 않는다(표를 만들면 그때 이름으로 바뀐다)
    const c = this.modelCache[id];
    const version = this.detected[id]?.version || '';
    if (!force && !query.profile && c && Date.now() - c.at < MODEL_TTL && c.version === version) return c.list;
    let list = [];
    try { list = await p.models(this.store.settings, { ...query, version }); } catch { list = c?.list || []; }
    if (!query.profile) this.modelCache[id] = { at: Date.now(), version, list };
    return list;
  }

  // 자동 라우팅에 쓰는 전체 카탈로그(로그인된 프로바이더만. 숨긴 프로바이더는 list 에서 이미 빠진다)
  async catalog({ force = false } = {}) {
    const providers = this.list().filter((p) => !p.caps.direct); // 폰 비서(결정 0059)는 사용자가 직접 고를 때만
    const ready = providers.filter((p) => p.loggedIn);
    const models = {};
    await Promise.all(ready.map(async (p) => { models[p.id] = await this.models(p.id, { force }); }));
    // 층 표(결정 0046): 자동 라우팅(resolveRoute)과 팀 초안 정리가 카탈로그와 같이 받아 먼저 본다. 저장하지 않았으면 null
    return { providers, models, layers: Array.isArray(this.store.settings?.layers) && this.store.settings.layers.length ? this.store.settings.layers : null };
  }

  // 사용자가 직접 고를 때만 쓰는 AI(폰 비서, 결정 0059). 자동으로 고르는 곳에는 주지 않고 화면의 고르기에만 준다
  async direct() {
    const providers = this.list().filter((p) => p.caps.direct && p.loggedIn);
    const models = {};
    for (const p of providers) models[p.id] = await this.models(p.id);
    return { providers, models };
  }

  // 30분마다 설치·로그인·버전을 다시 확인(업데이트 자동 반영)
  startAutoRefresh(onChange, ms = 30 * 60 * 1000) {
    clearInterval(this.timer);
    this.timer = setInterval(() => { this.refresh(undefined, { timer: true }).then(onChange).catch(() => {}); }, ms);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); }
}
