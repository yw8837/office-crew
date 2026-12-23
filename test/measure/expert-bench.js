#!/usr/bin/env node
// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 전문가 고르기 채점(AI 호출 0): node test/measure/expert-bench.js
import { pickExpert } from '../../server/experts.js';
import { CASES, FOLLOW } from './expert-cases.js';
import { BLIND } from './expert-blind.js';
export const TEAM = [['조사', 'research'], ['정리', 'organize'], ['분석', 'analysis'], ['빌드', 'build'], ['검수', 'review'], ['글쓰기', 'writing'], ['마케팅', 'marketing']].map(([role, id]) => ({ id, name: `${role}담당`, role, systemPrompt: '' }));
export function score() {
  const miss = []; const r = { own: [0, 0], blindSeen: [0, 0], blind: [0, 0], follow: [0, 0] }; // blind 만 규칙을 다듬을 때 보지 않은 문제다
  [...CASES.map((c) => [...c, 'own']), ...BLIND.map((c, i) => [...c, i % 2 ? 'blind' : 'blindSeen'])].forEach(([q, want, part]) => { const got = pickExpert(q, TEAM)?.id; r[part][1]++; if (got === want) r[part][0]++; else miss.push({ part, q, want, got }); });
  for (const q of FOLLOW) { r.follow[1]++; if (pickExpert(q, TEAM, { last: 'writing' })?.id === 'writing') r.follow[0]++; else miss.push({ part: 'follow', q }); }
  return { r, miss };
}
if (process.argv[1]?.endsWith('expert-bench.js')) {
  const { r, miss } = score(); const t0 = performance.now(); for (let i = 0; i < 1000; i++) pickExpert(CASES[i % CASES.length][0], TEAM); const ms = (performance.now() - t0) / 1000;
  for (const [k, [a, n]] of Object.entries(r)) console.log(`${k}: ${a}/${n} (${Math.round(a / n * 100)}%)`);
  console.log(`한 번 고르는 데 ${ms.toFixed(3)}ms, 토큰 0`);
  for (const m of miss.filter((x) => process.argv.includes('--all') || x.part !== 'blind')) console.log(`  틀림[${m.part}] ${m.q} → ${m.got} (기대 ${m.want})`);
}
