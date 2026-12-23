// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 계정 한도 다시 읽기(server/limit-watch.js): Codex 기록 지켜보기, 확인 단추(POST /api/usage/refresh), 안티그래비티 실행 뒤 다시 확인.
// Codex 기록은 startTestApp 이 정한 임시 CODEX_HOME 에만 만든다(이 PC 의 ~/.codex 는 읽지 않는다). agy 는 가짜(test/fake-cli/fake-agy.js)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestApp, waitFor } from './helpers.js';
import { newestRolloutMtime } from '../server/limit-watch.js';
import { codexAccountHome } from '../server/providers/index.js';
import acp from '../server/providers/acp.js';

let t, work;
before(async () => {
  t = await startTestApp({ watchLimits: true }); // 이 기능을 보는 시험이라 1분 타이머를 켠다(다른 시험 앱은 끈다)
  // ACP 실행의 작업 폴더는 시험 폴더 밖에 따로 둔다(윈도에서 막 끝난 CLI 가 작업 폴더를 잡고 있으면 시험 폴더가 안 지워진다)
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'office-crew-limit-watch-'));
});
after(async () => {
  delete process.env.FAKE_AGY_MODE;
  await t?.close();
  // 막 끝난 가짜 ACP 프로세스가 잠깐 작업 폴더를 잡고 있을 수 있어 지워질 때까지 기다린다
  if (work) await waitFor(() => { try { fs.rmSync(work, { recursive: true, force: true }); return true; } catch { return false; } }, { what: '작업 폴더 지우기' });
});

const W = () => t.app.limitWatch;
const limits = () => t.app.store.usage.limits;
const sec = (ms) => Math.floor(ms / 1000);
// readCodexLimits 가 읽는 rollout 한 줄(token_count 이벤트의 rate_limits 모양)
const line = (at, five, week) => `${JSON.stringify({ timestamp: new Date(at).toISOString(), type: 'event_msg', payload: { type: 'token_count', rate_limits: {
  primary: { used_percent: five, window_minutes: 300, resets_at: sec(at) + 3600 },
  secondary: { used_percent: week, window_minutes: 10080, resets_at: sec(at) + 86400 },
} } })}\n`;
const rollout = (home, name = 'rollout-2026-12-14T10-00-00-aaaa.jsonl') => {
  const dir = path.join(home, 'sessions', '2026', '12', '14');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
};
// 파일에 줄을 덧붙이고 수정 시각을 확실히 뒤로 민다(파일 시스템의 시각 단위가 거칠어도 바뀐 걸로 보이게)
let bump = Date.now();
const append = (file, text) => {
  fs.appendFileSync(file, text);
  bump += 5000;
  fs.utimesSync(file, new Date(bump), new Date(bump));
};
const agyUsageCalls = () => t.fakeLog().filter((l) => l.cli === 'agy' && l.args[0] === 'usage').length;

test('Codex 홈은 시험 임시 폴더다(이 PC 의 ~/.codex 를 읽지 않는다)', () => {
  assert.ok(W().timer, 'watchLimits 로 켠 시험 앱은 타이머가 돈다');
  const home = W().homes()[0].home;
  assert.ok(path.resolve(home).startsWith(path.resolve(os.tmpdir())), home);
  assert.ok(path.resolve(home).startsWith(path.resolve(t.root)), home);
});

test('폴더가 없으면 아무것도 안 하고 오류도 없다', () => {
  assert.equal(newestRolloutMtime(path.join(t.root, 'no-such-codex-home')), 0);
  assert.equal(W().tickCodex(), 0);
  assert.equal(W().tickCodex({ force: true }), 0);
  assert.equal(limits().codex, undefined);
});

test('새 기록이 생기면 읽고, 그대로면 다시 읽지 않고, 더 새 줄이 붙으면 다시 읽는다. 바뀌면 usage 알림이 간다', async () => {
  const file = rollout(W().homes()[0].home);
  const t1 = Date.parse('2026-12-14T10:00:00Z');
  append(file, line(t1, 20, 40));
  const n = t.events.length;
  assert.equal(W().tickCodex(), 1);
  assert.equal(limits().codex.windows.five_hour.pct, 20);
  assert.equal(limits().codex.windows.seven_day.pct, 40);
  assert.equal(limits().codex.observedAt, t1);
  await waitFor(() => t.events.slice(n).some((e) => e.type === 'usage' && e.data.limits.codex?.windows.five_hour.pct === 20), { what: 'usage 알림' });

  assert.equal(W().tickCodex(), 0, '수정 시각이 그대로면 읽지 않는다');

  append(file, line(t1 + 60_000, 25, 41));
  assert.equal(W().tickCodex(), 1);
  assert.equal(limits().codex.windows.five_hour.pct, 25);
  assert.equal(limits().codex.observedAt, t1 + 60_000);
});

test('저장된 값보다 옛 관측이면 덮지 않는다(앱 안 실행이 넣은 더 새 값을 지킨다)', () => {
  const t1 = Date.parse('2026-12-14T10:00:00Z');
  t.app.usage.setLimits({ provider: 'codex', windows: { five_hour: { pct: 77, resetsAt: sec(t1) + 7200 } }, observedAt: t1 + 600_000 });
  const file = rollout(W().homes()[0].home);
  append(file, line(t1 + 120_000, 30, 42)); // 파일은 바뀌었지만 줄의 관측 시각은 저장된 값보다 옛것
  assert.equal(W().tickCodex(), 0);
  assert.equal(limits().codex.windows.five_hour.pct, 77);
  assert.equal(W().tickCodex({ force: true }), 0, '확인 단추로 억지로 읽어도 옛 값은 넣지 않는다');
  assert.equal(limits().codex.windows.five_hour.pct, 77);
});

test('추가 계정의 Codex 홈도 본다', () => {
  t.app.store.settings.codexAccounts = [{ id: 'acct1', name: '둘째' }];
  try {
    const home = codexAccountHome(t.app.dirs.home, 'acct1');
    assert.deepEqual(W().homes().map((h) => h.provider), ['codex', 'codex-acct1']);
    append(rollout(home, 'rollout-2026-12-14T11-00-00-bbbb.jsonl'), line(Date.parse('2026-12-14T11:00:00Z'), 5, 6));
    assert.equal(W().tickCodex(), 1);
    assert.equal(limits()['codex-acct1'].windows.five_hour.pct, 5);
  } finally { t.app.store.settings.codexAccounts = []; }
});

test('간격을 바꿔 끼운 타이머가 스스로 다시 읽는다', async () => {
  const file = rollout(W().homes()[0].home);
  W().start(20);
  try {
    append(file, line(Date.parse('2026-12-14T12:00:00Z'), 55, 60));
    await waitFor(() => limits().codex.windows.five_hour.pct === 55, { what: '타이머가 다시 읽음' });
  } finally { W().stop(); }
});

const AGY = { id: 'antigravity', name: 'Antigravity CLI', command: 'agy', args: 'acp' };
async function setAgents(list) {
  const n = t.events.length;
  const r = await t.api('PUT', '/api/settings', { acpAgents: list });
  assert.equal(r.status, 200, r.text);
  await waitFor(() => t.events.slice(n).some((e) => e.type === 'providers'), { what: 'ACP 다시 탐지' });
}

test('POST /api/usage/refresh: Codex 를 바로 다시 읽고 agy 를 한 번 부른 뒤 사용량을 준다. 15초 안에 다시 오면 돌리지 않는다', async () => {
  process.env.FAKE_AGY_MODE = 'ok';
  await setAgents([AGY]);
  t.app.usage.forget('antigravity');
  const file = rollout(W().homes()[0].home);
  append(file, line(Date.parse('2026-12-14T13:00:00Z'), 66, 70));
  const n = agyUsageCalls();

  const r = await t.api('POST', '/api/usage/refresh');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.ran, true);
  assert.equal(r.json.agy, 'ok');
  assert.equal(r.json.usage.limits.codex.windows.five_hour.pct, 66, '타이머를 기다리지 않고 Codex 기록을 읽었다');
  assert.ok(r.json.usage.limits.antigravity?.display, '안티그래비티 할당량');
  assert.equal(agyUsageCalls(), n + 1);

  const again = await t.api('POST', '/api/usage/refresh');
  assert.equal(again.status, 200);
  assert.equal(again.json.ran, false);
  assert.equal(again.json.agy, null);
  assert.ok(again.json.usage.limits.antigravity, '지금 값은 그대로 준다');
  assert.equal(agyUsageCalls(), n + 1, '15초 안에는 agy 를 다시 부르지 않는다');

  W().lastRefresh -= 15_000; // 15초가 지난 것으로
  process.env.FAKE_AGY_MODE = 'login';
  const third = await t.api('POST', '/api/usage/refresh');
  assert.equal(third.json.ran, true);
  assert.equal(third.json.agy, 'login', '확인 못 한 상태를 화면에 알린다');
  assert.equal(agyUsageCalls(), n + 2);

  const noToken = await fetch(`${t.base}/api/usage/refresh`, { method: 'POST' });
  assert.equal(noToken.status, 401, '다른 POST 와 같이 토큰이 있어야 한다');
});

test('안티그래비티 항목이 없으면 agy 를 부르지 않는다', async () => {
  await setAgents([{ id: 'fake', name: '가짜 ACP', command: 'fake-acp', args: '' }]);
  const n = agyUsageCalls();
  W().lastRefresh = 0;
  const r = await t.api('POST', '/api/usage/refresh');
  assert.equal(r.json.ran, true);
  assert.equal(r.json.agy, null);
  assert.equal(agyUsageCalls(), n);
});

test('agy ACP 실행이 끝나면 할당량을 한 번 다시 본다: 같이 끝난 실행은 한 번으로 묶고, 다음은 간격이 지난 뒤에', async () => {
  process.env.FAKE_AGY_MODE = 'ok';
  await setAgents([AGY]);
  const w = W();
  // 묶는 시간은 느린 PC 에서 세 실행이 끝나는 시각이 벌어져도 한 번으로 묶이게 넉넉히(마지막 종료에서 1.5초, 간격 3초)
  Object.assign(w, { agyDelay: 1500, agyGap: 3000, lastAgy: 0 });
  const run = () => acp.run({ agent: { model: 'antigravity', permission: 'read' }, prompt: 'hi', cwd: work, settings: t.app.store.settings }, () => {}).done;
  const n = agyUsageCalls();
  // 가짜 agy 는 ACP 를 흉내 내지 않아 바로 끝난다(오류로 끝나도 다시 확인 대상)
  await Promise.all([run(), run(), run()]);
  await waitFor(() => agyUsageCalls() === n + 1 && !w.agyTimer && !w.agyBusy, { what: '실행 뒤 다시 확인 한 번' });
  const first = w.lastAgy;
  assert.ok(first > 0);

  await run(); // 간격(3초) 안에 또 끝남 → 그 간격이 지난 뒤에 한 번
  assert.ok(w.agyTimer, '바로 부르지 않고 미뤄 둔다');
  assert.equal(agyUsageCalls(), n + 1);
  await waitFor(() => agyUsageCalls() === n + 2 && !w.agyBusy, { what: '간격 뒤 다시 확인' });
  assert.ok(w.lastAgy - first >= 3000, `간격을 지켰다 (${w.lastAgy - first}ms)`);

  // 명령이 agy 가 아닌 ACP 실행은 다시 확인을 걸지 않는다
  await setAgents([AGY, { id: 'fake', name: '가짜 ACP', command: 'fake-acp', args: '' }]);
  w.lastAgy = 0;
  await acp.run({ agent: { model: 'fake', permission: 'read' }, prompt: 'hi', cwd: work, settings: t.app.store.settings }, () => {}).done;
  assert.equal(w.agyTimer, null);
});

// 한 길(오케스트레이터 applyLimits): 한도 다시 읽기가 넣은 한도도 쉬는 AI 목록·알림을 바꾼다
test('기록에서 읽은 Codex 주간 97% 는 쉬는 AI 목록에 들어가고 cooldown 알림이 간다', async () => {
  // 앞 시험들이 넣은 고정 시각(2026-12-14 13:00Z 등)보다 새 관측이어야 들어간다. 초기화 시각은 이 관측에서 하루 뒤라 지금보다 늦다
  const now = Math.max(Date.now(), (limits().codex?.observedAt || 0) + 60_000);
  const file = rollout(W().homes()[0].home, 'rollout-2026-12-14T15-00-00-cccc.jsonl');
  const n = t.events.length;
  append(file, line(now, 10, 97)); // 주간 창 97%(기준 95% 이상), 초기화는 하루 뒤
  assert.equal(W().tickCodex(), 1);
  assert.equal(limits().codex.windows.seven_day.pct, 97);
  assert.ok(t.app.orch.restingList().codex?.near, '쉬는(피하는) AI 목록에 codex');
  await waitFor(() => t.events.slice(n).some((e) => e.type === 'cooldown' && e.data.codex?.near), { what: 'cooldown 알림' });
});

test('앱 안 Codex 실행이 알린 한도(case limits 와 같은 길)도 저장된 값보다 옛 관측이면 덮지 않는다', () => {
  const had = limits().codex;
  assert.equal(t.app.orch.applyLimits({ provider: 'codex', windows: { five_hour: { pct: 1 } }, observedAt: had.observedAt - 1000 }), false);
  assert.equal(t.app.orch.applyLimits({ provider: 'codex', windows: { five_hour: { pct: 1 } }, observedAt: had.observedAt }), false, '같은 관측도 다시 넣지 않는다');
  assert.equal(limits().codex.windows.seven_day.pct, 97);
  // 관측 시각이 없는 한도(Claude 의 rate_limit_event)는 늘 넣는다
  assert.equal(t.app.orch.applyLimits({ provider: 'claude', windows: { five_hour: { pct: 3 } } }), true);
  assert.equal(limits().claude.windows.five_hour.pct, 3);
});
