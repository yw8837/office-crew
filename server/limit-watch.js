// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 계정 한도 다시 읽기(AI 호출 없음): Codex 기록 지켜보기, 안티그래비티 실행 뒤 다시 확인, 사용량 창의 "한도 지금 확인"
// - Codex: 1분마다 Codex 홈마다 최근 rollout 파일들의 수정 시각만 보고, 더 새 파일이 생겼을 때만 그 기록에서 한도를 읽는다.
//   앱 밖에서 쓴 Codex CLI·Codex 앱도 같은 <CODEX_HOME>/sessions 에 쓰니 그 사용도 잡힌다
// - 안티그래비티: 타이머 없이, 명령이 agy 인 ACP 실행이 끝난 뒤(여러 개가 같이 끝나도 한 번, 60초에 한 번까지)와 확인 단추로만 공식 `agy usage --json` 을 부른다
// - Claude 한도는 앱이 Claude 를 돌릴 때 오는 rate_limit_event 말고 허용된 읽을 곳이 없어 여기서 다루지 않는다
import fs from 'node:fs';
import { readCodexLimits, codexRolloutFiles, defaultCodexHome } from './providers/codex.js';
import { ACCOUNT_ID, accountProviderId, codexAccountHome } from './providers/index.js';
import { agyQuota } from './providers/acp.js';

// 최근 rollout 파일들 가운데 가장 늦은 수정 시각(ms). 폴더가 없거나 파일이 없으면 0
export function newestRolloutMtime(home) {
  let newest = 0;
  for (const f of codexRolloutFiles(home) || []) {
    try { newest = Math.max(newest, fs.statSync(f).mtimeMs); } catch { /* 그사이 지워진 파일 */ }
  }
  return newest;
}

export class LimitWatch {
  // every: Codex 기록 보는 간격, agyDelay: 안티그래비티 실행이 끝나고 다시 확인하기까지 기다리는 시간(같이 끝나는 실행을 묶는다),
  // agyGap: 안티그래비티 다시 확인 사이 최소 간격, refreshGap: 확인 단추(POST /api/usage/refresh)를 실제로 다시 돌리는 최소 간격.
  // onSet: 읽은 한도를 넣는 길(server/index.js 가 오케스트레이터의 applyLimits 를 단다: 쉬는 AI 목록·목표 카드 칩까지 바뀐다). 넣었으면 true.
  // 없으면 저장된 값보다 새 관측일 때만 사용량 추적기에 바로 넣는다
  constructor({ store, usage, dataHome, onSet = null, every = 60_000, agyDelay = 3_000, agyGap = 60_000, refreshGap = 15_000 }) {
    Object.assign(this, { store, usage, dataHome, every, agyDelay, agyGap, refreshGap });
    this.onSet = onSet || ((l) => {
      if (Number.isFinite(l.observedAt) && l.observedAt <= (store.usage.limits?.[l.provider]?.observedAt || 0)) return false;
      usage.setLimits(l);
      return true;
    });
    this.seen = new Map(); // Codex 홈 → 마지막으로 본 가장 늦은 수정 시각
    this.timer = null;
    this.agyTimer = null;
    this.agyFirstEnd = 0; // 아직 확인하지 않은 안티그래비티 실행 가운데 처음 끝난 시각
    this.agyBusy = null;
    this.lastAgy = 0;
    this.lastRefresh = 0;
  }

  // 지켜볼 Codex 홈: 기본 계정(CODEX_HOME 또는 ~/.codex)과 설정의 추가 계정마다 앱 데이터 폴더 아래 홈
  homes() {
    const out = [{ provider: 'codex', home: defaultCodexHome() }];
    for (const a of this.store.settings?.codexAccounts || []) {
      if (ACCOUNT_ID.test(a?.id || '')) out.push({ provider: accountProviderId(a.id), home: codexAccountHome(this.dataHome, a.id) });
    }
    return out;
  }

  // 한 번 보기. force: 수정 시각과 상관없이 읽는다(확인 단추). 저장된 값보다 새로 관측한 값만 들어간다(onSet 이 거른다: 앱 안 실행이 넣은 더 새 값을 옛 값으로 덮지 않는다). 넣은 수
  tickCodex({ force = false } = {}) {
    let n = 0;
    for (const { provider, home } of this.homes()) {
      try {
        const m = newestRolloutMtime(home);
        if (!m || (!force && m <= (this.seen.get(home) || 0))) continue;
        this.seen.set(home, m);
        const lim = readCodexLimits(null, home, provider);
        if (lim && this.onSet(lim) !== false) n++;
      } catch { /* 기록을 못 읽어도 다음에 다시 본다 */ }
    }
    return n;
  }

  // 안티그래비티 할당량 한 번 확인(동시에 부르면 하나를 같이 기다린다). 항목이 없으면 null, 있으면 상태(ok·login·old·apikey·unknown)
  checkAgy() {
    this.agyBusy ||= (async () => {
      this.lastAgy = Date.now();
      try {
        const r = await agyQuota(this.store.settings);
        if (r?.limits.length) for (const l of r.limits) this.onSet(l);
        return r ? r.state : null;
      } catch { return 'unknown'; } finally { this.agyBusy = null; }
    })();
    return this.agyBusy;
  }

  // 명령이 agy 인 ACP 실행이 끝났다: 마지막 종료에서 agyDelay 뒤 한 번(그사이 또 끝나면 다시 미뤄 묶되, 첫 종료에서 agyGap 넘게는 안 미룬다).
  // 마지막 확인에서 agyGap 이 안 지났으면 그때까지 미룬다
  agyRunEnded() {
    const now = Date.now();
    this.agyFirstEnd ||= now;
    clearTimeout(this.agyTimer);
    const fire = () => {
      const wait = this.lastAgy + this.agyGap - Date.now();
      if (wait > 0) { this.agyTimer = setTimeout(fire, wait); this.agyTimer.unref?.(); return; } // 그사이 확인 단추로 확인했다
      this.agyTimer = null;
      this.agyFirstEnd = 0;
      this.checkAgy().catch(() => {});
    };
    const due = Math.max(Math.min(now + this.agyDelay, this.agyFirstEnd + this.agyGap), this.lastAgy + this.agyGap);
    this.agyTimer = setTimeout(fire, Math.max(0, due - now));
    this.agyTimer.unref?.();
  }

  // 확인 단추: Codex 홈을 모두 바로 읽고, 안티그래비티 항목이 있으면 할당량을 확인한다. refreshGap 안에 다시 누르면 돌리지 않는다 → { ran, agy }
  async refresh() {
    if (Date.now() - this.lastRefresh < this.refreshGap) return { ran: false, agy: null };
    this.lastRefresh = Date.now();
    this.tickCodex({ force: true });
    return { ran: true, agy: await this.checkAgy() };
  }

  start(ms = this.every) {
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tickCodex(), ms);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    clearTimeout(this.agyTimer);
    this.timer = this.agyTimer = null;
    this.agyFirstEnd = 0;
  }
}
