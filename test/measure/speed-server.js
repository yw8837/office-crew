// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 속도 측정용 서버(test/measure/speed.js 가 fork 로 띄운다. 혼자 돌리지 않는다).
// 부모가 홈 폴더(HOME·USERPROFILE)를 측정 폴더로 바꿔 띄워서 사용자의 진짜 홈·데이터 폴더를 읽지 않는다.
// startTestApp(임시 폴더의 가짜 CLI, 진짜 CLI 차단, 탐지 끔)으로 BENCH_HOME 의 합성 데이터를 열고, IPC 로 포트·토큰·시간·CPU·메모리를 알린다
import { performance } from 'node:perf_hooks';

const atStart = performance.now(); // 프로세스 시작부터 이 모듈이 돌기 시작할 때까지(ms)
const { startTestApp } = await import('../helpers.js');
const atImport = performance.now(); // 서버 모듈을 다 읽은 때
const t = await startTestApp({ home: process.env.BENCH_HOME, record: false });
const atListen = performance.now(); // 데이터를 읽고 포트를 연 때
t.app.store.settings.mockSpeed = Number(process.env.BENCH_MOCK_SPEED || 1); // startTestApp 은 시험용으로 20배 빠르게 둔다. 측정은 보통 속도로
const events = {}; // 화면으로 보낸 이벤트 종류별 수(스트리밍 동안 델타가 몇 번 갔는지)
t.app.bus.on((type) => { events[type] = (events[type] || 0) + 1; });
const usage = () => ({ cpu: process.cpuUsage(), rss: process.memoryUsage().rss, heap: process.memoryUsage().heapUsed, events: { ...events } });
process.send({ type: 'ready', port: t.port, token: t.app.token, at: { start: atStart, import: atImport, listen: atListen }, ...usage() });
process.on('message', async (m) => {
  if (m?.type === 'usage') process.send({ type: 'usage', id: m.id, ...usage() });
  if (m?.type === 'close') {
    await t.close(); // 세션 목록(index.json)을 쓰고 임시 폴더(가짜 CLI)를 지운다. 데이터 폴더는 남는다
    process.send({ type: 'closed' }, () => process.exit(0));
  }
});
