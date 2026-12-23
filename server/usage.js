// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 사용량 집계(토큰·비용)와 계정 한도(5시간·주간 %) 관리
import { readCodexLimits } from './providers/codex.js';
import { noteWeekly, dayBudget } from './budget.js';
import { weighted } from '../public/js/usage-numbers.js'; // 화면의 환산과 같은 함수(결정 0026)
import { pushSample } from '../public/js/usage-forecast.js'; // 한도 소진 예측의 사용률 기록(결정 0050)

const day = (t = Date.now()) => new Date(t).toLocaleDateString('sv-SE'); // YYYY-MM-DD(로컬)
const blank = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, calls: 0 });

// ── Claude 사용량 정산(결정 0012) ──
// 결과의 usage 는 그 차례의 주 에이전트 몫만, modelUsage·total_cost_usd 는 하위 에이전트까지 든 값이다.
// 대화를 이어 가면(resume) modelUsage·total_cost_usd 는 그 대화 전체의 누적이라, 같은 대화의 직전 누적(baseline)을 빼서 이번 몫을 구한다
const TOKENS = ['input', 'output', 'cacheRead', 'cacheWrite'];
const FIELDS = [['input', 'inputTokens'], ['output', 'outputTokens'], ['cacheRead', 'cacheReadInputTokens'], ['cacheWrite', 'cacheCreationInputTokens'], ['cost', 'costUSD']];
const amount = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
export const tokenSum = (u) => TOKENS.reduce((n, k) => n + (u[k] || 0), 0);

// 이어 간 대화의 누적을 되살려 내기 시작한 Claude Code 버전. 그 전 버전은 이어 가도 0부터 센다
export const CUMULATIVE_FROM = '2.1.277';
const semver = (v) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?![\w.])/.exec(String(v ?? '').trim());
  return m ? m.slice(1).map(Number) : null;
};
// 버전 a 가 b 이상이면 true, 아니면 false. 둘 중 하나라도 읽을 수 없으면 null
export function versionAtLeast(a, b) {
  const x = semver(a), y = semver(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return true;
}

// modelUsage(모델 이름 → 토큰·비용)의 모든 모델 합 { input, output, cacheRead, cacheWrite, cost }. 없거나 값이 이상하면 null(빈 칸·null 칸은 0)
export function treeTotals(modelUsage) {
  if (!modelUsage || typeof modelUsage !== 'object' || Array.isArray(modelUsage)) return null;
  const models = Object.values(modelUsage);
  if (!models.length) return null;
  const sum = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  for (const m of models) {
    if (!m || typeof m !== 'object') return null;
    for (const [k, f] of FIELDS) {
      if (m[f] === undefined || m[f] === null) continue;
      const v = amount(m[f]);
      if (v === null) return null;
      sum[k] += v;
    }
  }
  return sum;
}

// 이번 호출 몫. usage: 이번 결과의 주 에이전트 몫, modelUsage·totalCost: 결과 그대로, baseline: 직전 누적(없으면 null),
// resumed: 앞 대화를 이어 간 결과인지(같은 프로세스의 다음 결과 포함), sameCall: baseline 이 같은 CLI 프로세스의 앞 결과인지,
// cliVersion: CLI 버전 문자열(모르면 null). 모르는 것은 실제보다 많이 세지 않고(덜 세고) partial 로 표시한다.
// → { input, output, cacheRead, cacheWrite, cost, cumulative(이 결과의 누적, 모르면 null), partial, sub(주 에이전트 밖에서 쓴 것으로 보이는 토큰, 네 값 1:1 합),
//     subW(같은 몫의 환산. 화면의 숫자와 같은 단위, 결정 0026) }
export function settleClaude({ usage = {}, modelUsage = null, totalCost = null, baseline = null, resumed = false, sameCall = false, cliVersion = null } = {}) {
  const main = Object.fromEntries(TOKENS.map((k) => [k, amount(usage?.[k]) ?? 0]));
  const cum = treeTotals(modelUsage);
  const costNow = amount(totalCost) ?? cum?.cost ?? null; // 비용 누적
  // 결과가 앞 사용량까지 든 누적인가: 한 프로세스 안의 결과끼리는 버전과 상관없이 누적이고(스트림 입력),
  // 프로세스를 새로 띄워 이어 갈 때는 2.1.277부터 누적(정상 종료 때 저장한 값을 되살린다), 그 전 버전은 0부터. 모르면 null
  const carries = sameCall ? true : versionAtLeast(cliVersion, CUMULATIVE_FROM);
  const base = carries !== false && baseline && amount(baseline.cost) !== null && TOKENS.every((k) => amount(baseline[k]) !== null) ? baseline : null;
  const mixed = resumed && carries !== false; // 앞 사용량이 섞였을 수 있다(옛 버전은 이어 가도 0부터라 섞이지 않는다)
  // 비용: 누적 − 직전 누적. 음수면 0 + partial. 직전 누적이 없으면 앞 사용량이 섞였을 수 있을 때 0 + partial, 아니면 받은 값 그대로
  const costPart = () => {
    if (costNow === null) return [0, false];
    if (base) return costNow >= base.cost ? [costNow - base.cost, false] : [0, true];
    return mixed ? [0, true] : [costNow, false];
  };
  const done = (tok, [cost, costPartial], partial) => {
    const out = Object.fromEntries(TOKENS.map((k) => [k, Math.max(amount(tok[k]) ?? 0, main[k])])); // 항목마다 주 에이전트 몫보다 작아지지 않는다
    const cumulative = cum ? { ...Object.fromEntries(TOKENS.map((k) => [k, cum[k]])), cost: costNow ?? 0 } : null;
    return { ...out, cost, cumulative, partial: partial || costPartial, sub: Math.max(0, tokenSum(out) - tokenSum(main)), subW: Math.max(0, weighted(out) - weighted(main)) };
  };
  const ownOrMain = () => (cum && tokenSum(cum) >= tokenSum(main) ? cum : main); // 받은 값이 이번 호출 몫(주 에이전트 몫보다 작으면 주 에이전트 몫)
  // modelUsage 가 없으면 하위 에이전트 몫이 들었는지 모른다
  if (!cum) return done(main, costPart(), true);
  if (!base) {
    // 이어 간 대화인데 직전 누적이 없으면 앞 사용량이 섞였을 수 있다: 주 에이전트 몫만 세고, 비용은 알 수 없어 더하지 않는다
    if (mixed) return done(main, [0, true], true);
    return done(ownOrMain(), costPart(), false); // 새 대화의 첫 결과, 또는 옛 버전의 호출 몫
  }
  const delta = Object.fromEntries(TOKENS.map((k) => [k, cum[k] - base[k]]));
  if (tokenSum(delta) >= tokenSum(main)) return done(delta, costPart(), false);
  // 누적이 줄었거나 이번 주 에이전트 몫만큼도 안 늘었다(앱이 끄거나 죽어서 저장되지 않은 결과가 직전 누적에 있었다 등):
  // 누적 전체를 이번 몫으로 쓰지 않고 주 에이전트 몫만 센다. 버전을 모르고 이어 가지 않은 호출이면 받은 값이 이번 호출 몫이다
  if (mixed || carries === true) return done(main, costPart(), true);
  return done(ownOrMain(), [costNow ?? 0, false], false);
}

// ── Codex 사용량 정산 ──
// codex exec 의 turn.completed usage 는 그 대화(thread) 전체의 누적이다(Codex CLI 0.172.0 에서 같은 대화를 두 번 이어 가 보고 확인, 2026-12-08).
// 같은 대화의 직전 누적(baseline)을 빼서 이번 몫을 구한다. 값은 { input(캐시 안 된 입력), output, cacheRead, cacheWrite, reasoning }.
// baseline: 직전 누적(없으면 null, 그 누적을 낸 Codex 판 version 이 붙어 있을 수 있다), resumed: 앞 대화를 이어 간 결과인지(같은 프로세스의 다음 결과 포함),
// version: 지금 탐지된 Codex 판(모르면 null).
// → { input, output, cacheRead, cacheWrite, reasoning, cost: 0, cumulative(이 결과의 누적. 다음 이어하기의 직전 누적), partial, resumeUnknown }
const CODEX_TOKENS = ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning'];
export function settleCodex({ usage = {}, baseline = null, resumed = false, version = null } = {}) {
  const now = Object.fromEntries(CODEX_TOKENS.map((k) => [k, amount(usage?.[k]) ?? 0]));
  // 직전 누적을 남긴 Codex 판과 지금 판이 다르면(업데이트 등) 누적을 내는 방식이 바뀌었을 수 있다(누적인 것은 0.172.0 에서만 확인):
  // 그 첫 이어하기는 빼지 않고 아래의 "모름"으로 센다. 한쪽만 판을 모르면(판 없이 남긴 직전 누적 포함) 다른 판으로 보고, 둘 다 모르면 같은 판으로 본다(판을 늘 못 읽는 PC 에서 이어하기마다 0 이 되지 않게)
  const sameVersion = !!baseline && String(baseline.version || '') === String(version || '');
  const base = baseline && sameVersion && CODEX_TOKENS.every((k) => amount(baseline[k]) !== null) ? baseline : null;
  if (base) {
    // 누적은 어느 값도 줄지 않는다. 하나라도 직전 누적보다 작으면 누적이 아니다(누적을 내지 않는 판의 CLI, 압축된 대화 등):
    // 빼지 않고 받은 값을 이번 몫으로 쓰고, 이번 값을 새 직전 누적으로 남긴다(다음 결과는 여기서부터 늘어난 만큼만 센다)
    if (CODEX_TOKENS.some((k) => now[k] < base[k])) return { ...now, cost: 0, cumulative: now, partial: false };
    return { ...Object.fromEntries(CODEX_TOKENS.map((k) => [k, now[k] - base[k]])), cost: 0, cumulative: now, partial: false };
  }
  // 이어 간 대화인데 직전 누적을 모르거나(고치기 전에 만든 세션의 첫 이어하기 등) 그 누적을 낸 판이 다르면 앞 사용량이 섞여 이번 몫을 알 수 없다:
  // Claude 와 같이 실제보다 많이 세지 않게 더하지 않고 partial 로 표시한다(resumeUnknown: 화면이 Claude 의 "하위 에이전트" 설명과 가른다). 누적은 다음 이어하기에 쓴다
  if (resumed) return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 0, cumulative: now, partial: true, resumeUnknown: true };
  return { ...now, cost: 0, cumulative: now, partial: false }; // 새 대화의 첫 결과는 받은 값이 이번 몫
}

export class Usage {
  constructor(store, bus) {
    this.store = store;
    this.bus = bus;
    this.timer = null;
    const u = store.usage;
    u.byProvider ||= {};
    u.byDay ||= {};
    u.byAgent ||= {};
    u.limits ||= {};
    u.dayBase ||= {}; // 하루 예산: AI별 오늘 처음 본 주간 사용률
    u.limitHist ||= {}; // 한도 소진 예측(결정 0050): AI별·창별 앱이 본 사용률 변화
    u.levelStats ||= {}; // 일 카드 난이도 맞춤 통계(결정 0052): 모드별 누적(옛 데이터는 0부터)
    u.byModel ||= {}; // 모델별 호출 수·토큰·환산(결정 0053): '프로바이더|모델' 열쇠, 숫자만(옛 데이터는 0부터)
  }

  init() {
    const lim = readCodexLimits();
    if (lim) this.setLimits(lim, false);
  }

  // model: 그 호출을 돈 모델 이름(에이전트 설정값. 비면 CLI 기본). 모델별 묶음(byModel)에도 더한다(결정 0053)
  record(providerId, agentId, ev, model = '') {
    const u = this.store.usage;
    const today = day();
    u.byDay[today] ||= {};
    for (const bucket of [
      (u.byProvider[providerId] ||= blank()),
      (u.byDay[today][providerId] ||= blank()),
      (u.byAgent[agentId] ||= blank()),
    ]) {
      bucket.input += ev.input || 0;
      bucket.output += ev.output || 0;
      bucket.cacheRead += ev.cacheRead || 0;
      bucket.cacheWrite += ev.cacheWrite || 0;
      bucket.cost += ev.cost || 0;
      bucket.calls += 1;
    }
    const mk = `${providerId}|${String(model || '').slice(0, 120)}`;
    if (u.byModel[mk] || Object.keys(u.byModel).length < 300) {
      const b = (u.byModel[mk] ||= { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, w: 0 });
      for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) b[k] += ev[k] || 0;
      b.w += weighted(ev); // 화면의 환산과 같은 값(결정 0026)
      b.calls += 1;
    }
    // 오래된 날짜는 60일만 보관
    const days = Object.keys(u.byDay).sort();
    while (days.length > 60) delete u.byDay[days.shift()];
    this.#changed();
  }

  // 일 카드 난이도 맞춤 통계(결정 0052): 목표 하나의 센 숫자(levelTally)를 모드(shadow·on)별로 더한다. since: 처음 센 날, goals: 더한 목표 수.
  // 숫자만 둔다(카드 제목·경로·어림 토큰 없음)
  levelAdd(mode, tally) {
    if (!['shadow', 'on'].includes(mode) || !tally || typeof tally !== 'object') return;
    const all = (this.store.usage.levelStats ||= {});
    const b = (all[mode] ||= { since: day(), goals: 0, down: {} });
    b.down ||= {};
    b.goals = (Number(b.goals) || 0) + 1;
    for (const [k, v] of Object.entries(tally)) {
      if (k === 'down' && v && typeof v === 'object') { for (const [w, n] of Object.entries(v)) b.down[w] = (Number(b.down[w]) || 0) + (Number(n) || 0); }
      else if (typeof v === 'number' && Number.isFinite(v)) b[k] = (Number(b[k]) || 0) + v;
    }
    this.#changed();
  }

  // 공개 모델 점수 기록만 비교(결정 0053): 자동 배정 한 번마다 제안 표였다면 다른 모델·노력이었을지(same 이 거짓) 센다. 숫자만
  benchAdd(same) {
    const b = (this.store.usage.benchStats ||= { since: day(), seen: 0, differ: 0 });
    b.seen = (Number(b.seen) || 0) + 1;
    if (!same) b.differ = (Number(b.differ) || 0) + 1;
    this.#changed();
  }

  // display: 화면 표시용 한도(안티그래비티 할당량). 에이전트의 프로바이더 id 가 아니라 이어받기·요금 가드·쉬는 AI 목록에 쓰이지 않고, 하루 예산 기록(dayBase)도 남기지 않는다
  setLimits({ provider, windows, plan, status, observedAt, display = false }, announce = true) {
    if (!provider || !windows || !Object.keys(windows).length) return;
    this.store.usage.limits[provider] = { windows, plan: plan || '', status: status || '', observedAt: observedAt || Date.now(), ...(display ? { display: true } : {}) };
    const hist = (this.store.usage.limitHist[provider] ||= {});
    for (const [k, w] of Object.entries(windows)) if (typeof w?.pct === 'number') hist[k] = pushSample(hist[k], w, observedAt || Date.now());
    // 주간 창이 빠진 이벤트(5시간 창만 온 경우)가 와도 예산이 풀리지 않게 마지막 주간 값을 따로 둔다
    if (!display) this.noteDay(provider, windows.seven_day);
    if (announce) this.#changed();
    else this.store.saveUsage();
  }

  // 하루 예산의 오늘 기준점(처음 본 주간 사용률)을 잡는다. 저장된 것보다 새롭지 않은 관측이라 한도는 그대로 둘 때도
  // 날이 바뀐 뒤 처음 읽은 거면 기준점은 잡아야 해서 따로 둔다(orchestrator.applyLimits)
  noteDay(provider, week) {
    if (!provider || typeof week?.pct !== 'number') return false;
    const base = noteWeekly(this.store.usage.dayBase[provider], week);
    this.store.usage.dayBase[provider] = { ...base, week: { pct: week.pct, resetsAt: week.resetsAt || 0 } };
    return true;
  }

  // 사용자가 "지금 다시 쓰기"를 누르면 지금까지의 한도 기록으로는 피하지 않는다(새 기록이 오면 다시 따름)
  release(provider) {
    const l = this.store.usage.limits?.[provider];
    if (!l) return;
    l.releasedAt = Date.now();
    // 하루 예산으로 피하는 중이었을 때만 오늘은 더 막지 않는다(5시간 한도를 푼 걸로 예산까지 꺼지지 않게)
    if (this.budget(provider)?.over) this.store.usage.dayBase[provider].releasedDay = day();
    this.#changed();
  }

  forget(provider) {
    delete this.store.usage.limits[provider];
    delete this.store.usage.dayBase[provider];
    delete this.store.usage.limitHist[provider];
    this.#changed();
  }

  // 하루 예산 속도(꺼져 있거나 주간 기록이 없으면 null)
  budget(provider) {
    const st = this.store.settings;
    if (!st.dailyBudget) return null;
    const base = this.store.usage.dayBase[provider];
    return dayBudget(base, base?.week, Number(st.dailyBudgetPercent) || 13);
  }

  overBudget() {
    return new Set(Object.keys(this.store.usage.dayBase).filter((p) => this.budget(p)?.over));
  }

  snapshot() {
    const u = this.store.usage;
    // 오늘 쓴 %포인트: 설정을 바꿔도 화면이 바로 계산할 수 있게 항상 보낸다
    const spent = {};
    for (const [p, base] of Object.entries(u.dayBase)) {
      const b = dayBudget(base, base.week, 100);
      if (b) spent[p] = b.spent;
    }
    return { byProvider: u.byProvider, byAgent: u.byAgent, today: u.byDay[day()] || {}, limits: u.limits, daySpent: spent, spentDay: day(), limitHist: u.limitHist, levelStats: u.levelStats, benchStats: u.benchStats || null };
  }

  close() { clearTimeout(this.timer); }

  #changed() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.store.saveUsage();
      this.bus.emit('usage', this.snapshot());
    }, 250);
  }
}
