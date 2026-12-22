#!/usr/bin/env node
// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 응답 속도와 오케스트레이션 자체 벤치(npm run bench:latency). AI 를 부르지 않는다(가짜 CLI). 테스트 목록에는 없다.
// 앱이 더하는 시간만 잰다: 보내기→CLI 띄우기, CLI 의 첫 글→화면 이벤트, 앞 단계 끝→다음 단계 CLI 띄우기, 같은 단계 여러 명이 함께 뜨는지, 답이 다 온 뒤 끝났다고 표시할 때까지.
// 가짜 CLI 는 결과를 낸 뒤 --exit 밀리초(기본 1500, 한 PC 의 진짜 Claude Code 가 꺼지는 데 걸린 시간) 있다가 꺼진다.
// 사용: node test/measure/latency.js [--runs 5] [--exit 1500] [--out 결과.json]
import fs from 'node:fs';
import { startTestApp } from '../helpers.js';
import claude from '../../server/providers/claude.js';

const opt = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const RUNS = Number(opt('runs', 5));
process.env.FAKE_EXIT_MS = opt('exit', '1500');
const med = (l) => { const s = [...l].sort((a, b) => a - b); return Math.round(s[Math.floor(s.length / 2)] ?? NaN); };
const t = await startTestApp({ savings: 'lean', skillsByPath: true });
const calls = [];
const real = claude.run;
claude.run = function (opts, emit) {
  const c = { who: opts.agent.name, start: performance.now(), first: 0, end: 0 };
  calls.push(c);
  const h = real.call(this, opts, (ev) => { if (ev.type === 'text' && !c.first) c.first = performance.now(); emit(ev); });
  h.done.then(() => { c.end = performance.now(); }, () => {});
  return h;
};
const seen = []; // 화면으로 나간 첫 글 조각
t.app.bus.on((type, d) => { if (type === 'delta') seen.push({ at: performance.now(), sid: d.sessionId }); });
const mk = async (name, role) => (await t.api('POST', '/api/agents', { name, role, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual' })).json.id;
const S = (id) => t.app.store.getSession(id);
async function go(sid, text) {
  const n = S(sid).runs.length; const from = calls.length; const e0 = seen.length; const t0 = performance.now();
  await t.api('POST', `/api/sessions/${sid}/messages`, { text });
  await t.waitFor(() => S(sid).runs.length > n && S(sid).runs.at(-1).endedAt && !t.app.orch.ctx.has(sid), 60000, '실행 끝');
  return { t0, end: performance.now(), calls: calls.slice(from), first: seen.slice(e0).find((x) => x.sid === sid)?.at, ok: S(sid).runs.at(-1).status === 'done' };
}
const rows = { '보내기 → CLI 띄우기': [], 'CLI 첫 글 → 화면 이벤트': [], '답 하나 끝까지(가짜 CLI)': [], '이어서 보낸 말 → CLI 띄우기': [], '앞 단계 끝 → 다음 단계 띄우기': [], '3단계 팀 끝까지': [], '같은 단계 3명이 뜨는 차이': [] };
let good = 0; let total = 0;
try {
  const [a, b, c] = [await mk('하나', '조사'), await mk('둘', '정리'), await mk('셋', '분석')];
  const chain = (await t.api('POST', '/api/teams', { name: '차례', stages: [a, b, c].map((id, i) => ({ label: `단계${i}`, agentIds: [id] })) })).json.id;
  const wide = (await t.api('POST', '/api/teams', { name: '함께', stages: [{ label: '한꺼번에', agentIds: [a, b, c] }] })).json.id;
  for (let i = 0; i < RUNS; i++) {
    const one = (await t.api('POST', '/api/sessions', { agentId: a })).json.id;
    let r = await go(one, '안녕');
    total++; good += r.ok && r.calls.length === 1;
    rows['보내기 → CLI 띄우기'].push(r.calls[0].start - r.t0);
    rows['CLI 첫 글 → 화면 이벤트'].push(r.first - r.calls[0].first);
    rows['답 하나 끝까지(가짜 CLI)'].push(r.end - r.t0);
    r = await go(one, '이어서');
    total++; good += r.ok && r.calls.length === 1;
    rows['이어서 보낸 말 → CLI 띄우기'].push(r.calls[0].start - r.t0);
    r = await go((await t.api('POST', '/api/sessions', { teamId: chain })).json.id, '차례대로');
    total++; good += r.ok && r.calls.map((x) => x.who).join() === '하나,둘,셋';
    rows['앞 단계 끝 → 다음 단계 띄우기'].push(r.calls[1].start - r.calls[0].end, r.calls[2].start - r.calls[1].end);
    rows['3단계 팀 끝까지'].push(r.end - r.t0);
    r = await go((await t.api('POST', '/api/sessions', { teamId: wide })).json.id, '한꺼번에');
    total++; good += r.ok && r.calls.length === 3;
    rows['같은 단계 3명이 뜨는 차이'].push(Math.max(...r.calls.map((x) => x.start)) - Math.min(...r.calls.map((x) => x.start)));
  }
  console.log(`가짜 CLI 가 결과 뒤 꺼지는 데 ${process.env.FAKE_EXIT_MS}ms, ${RUNS}번씩, 값은 가운데값(ms)`);
  for (const [k, l] of Object.entries(rows)) console.log(`| ${k} | ${med(l)} | 가장 느림 ${Math.round(Math.max(...l))} |`);
  console.log(`오케스트레이션: ${good}/${total} 번이 맞는 순서·인원으로 끝남`);
  if (opt('out')) fs.writeFileSync(opt('out'), JSON.stringify({ exit: process.env.FAKE_EXIT_MS, runs: RUNS, good, total, rows: Object.fromEntries(Object.entries(rows).map(([k, l]) => [k, { median: med(l), max: Math.round(Math.max(...l)) }])) }, null, 2));
  if (good !== total) process.exitCode = 1;
} finally { await t.close().catch(() => {}); }
process.exit();
