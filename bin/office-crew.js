#!/usr/bin/env node
// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 오피스 크루 실행기: 서버를 켜고 앱 창(Edge/Chrome --app)을 연다
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PORT, PORT_GIVEN, homeDir, VERSION } from '../server/config.js';

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

// 방 참가(결정 0035): `office-crew room --port <포트>` 는 서버를 켜지 않고 바깥 에이전트의 MCP 서버로 표준 입출력에서 돈다.
// 표준 출력에는 MCP 메시지만 나가야 해서 서버 모듈을 불러오기 전에 갈라지고, 도움말·시작 글도 찍지 않는다
if (argv[0] === 'room') {
  const { runRoomMcp } = await import('../server/room-mcp.js');
  await runRoomMcp({ argv: argv.slice(1) });
  process.exit(0);
}

if (flag('help') || flag('h')) {
  console.log(`오피스 크루 ${VERSION}
사용법: office-crew [--port 4317] [--home 폴더] [--no-open] [--browser] [--no-tray]
  --port     서버 포트(기본 ${PORT})
  --home     데이터 폴더(기본 ~/.office-crew)
  --no-open  창을 열지 않음
  --browser  앱 창 대신 기본 브라우저 탭으로 열기
  --no-tray  윈도우 알림 영역(트레이) 아이콘을 띄우지 않음
       office-crew room [--port 4317]
  방 참가 프로그램(MCP 서버). 바깥 에이전트가 띄우고, 참가 코드는 환경 변수 OFFICE_CREW_ROOM_CODE 로 받는다(앱의 방 화면에서 참가 명령을 복사)`);
  process.exit(0);
}

const { createApp } = await import('../server/index.js');
const { tr } = await import('../server/i18n.js');
const { startTray } = await import('./tray.js');
const { choosePort, listenOn, rememberPort } = await import('../server/port.js');

const asked = Number(opt('port', PORT));
const home = opt('home', homeDir());

function findAppBrowser() {
  if (process.platform === 'win32') {
    const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
    const cands = [];
    for (const b of pf) {
      cands.push(path.join(b, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
      cands.push(path.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
    return cands.find((f) => fs.existsSync(f)) || null;
  }
  if (process.platform === 'darwin') {
    const c = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'];
    return c.find((f) => fs.existsSync(f)) || null;
  }
  for (const b of ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge']) {
    for (const d of (process.env.PATH || '').split(':')) if (fs.existsSync(path.join(d, b))) return path.join(d, b);
  }
  return null;
}

function openWindow(url) {
  const app = !flag('browser') && findAppBrowser();
  if (app) {
    spawn(app, [`--app=${url}`, '--window-size=1480,920', '--new-window'], { detached: true, stdio: 'ignore' }).unref();
    return;
  }
  const cmd = process.platform === 'win32' ? ['cmd.exe', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd[0], cmd[1], { detached: true, stdio: 'ignore' }).unref();
}

// 예상 못 한 예외가 나도 실행 중인 다른 작업까지 같이 죽지 않게: 기록만 남기고 계속 돈다
process.on('uncaughtException', (e) => console.error('[예외]', e?.stack || e));
process.on('unhandledRejection', (e) => console.error('[처리 안 된 Promise]', e?.stack || e));

// 윈도우가 기본 포트를 막아 뒀으면 다른 번호로 켠다. 이 데이터 폴더로 이미 켜져 있으면 폴더를 읽기 전에 그 창만 열고 끝낸다
const { port, moved, running, stuck } = await choosePort({ home, port: asked, chosen: PORT_GIVEN || !!opt('port') });
if (stuck) {
  console.error('시작 실패:', tr('이 데이터 폴더의 오피스 크루가 이미 켜져 있는데 답이 없어. 알림 영역의 아이콘으로 열어 보고, 안 되면 작업 관리자에서 끄고 다시 켜 줘.'));
  process.exit(1);
}
if (running) {
  console.log(`오피스 크루가 포트 ${port}에서 이미 켜져 있어 → 그 창을 열게.`);
  if (!flag('no-open')) openWindow(`http://127.0.0.1:${port}/`);
  process.exit(0);
}
const app = createApp({ home, port, onQuit: () => shutdown() });
let tray = null;
try {
  const p = await listenOn(app, { port, moved });
  rememberPort(home, p);
  if (moved) console.log(`포트 ${asked}번은 이 컴퓨터가 막아 둬서 ${p}번으로 켰어.`);
  const url = `http://127.0.0.1:${p}/`;
  console.log(`\n  🏢 오피스 크루 ${VERSION} 실행 중 → ${url}\n  데이터 폴더: ${home}\n  끄려면 이 창에서 Ctrl+C(또는 앱 설정 → 정보 → 오피스 크루 끄기, 윈도우는 트레이 아이콘 → 오피스 크루 끄기)\n`);
  if (!flag('no-open')) openWindow(url);
  // 윈도우: 앱 창을 닫아도 서버는 돈다. 트레이 아이콘으로 다시 열고(클릭·열기) 끈다(끄기). 아이콘을 못 띄워도 앱은 그대로 돈다
  if (!flag('no-tray')) {
    tray = startTray({
      labels: { tip: tr('오피스 크루'), open: tr('열기'), quit: tr('오피스 크루 끄기') },
      onOpen: () => { if (!closingAt) openWindow(url); },
      onQuit: () => shutdown(),
      onError: (e) => console.error('[트레이]', e?.message || e),
    });
  }
} catch (e) {
  if (e.code === 'EADDRINUSE') {
    console.log(`포트 ${port}가 이미 쓰이고 있어 → 이미 켜진 오피스 크루 창을 열게.`);
    if (!flag('no-open')) openWindow(`http://127.0.0.1:${port}/`);
    process.exit(0);
  }
  console.error('시작 실패:', e.code === 'EACCES' ? tr('포트 {port}번은 이 컴퓨터가 막아 둬서 쓸 수 없어. --port 로 다른 포트를 골라.', { port }) : e.message);
  process.exit(1);
}

let closingAt = 0; // 첫 종료 신호를 받은 시각
const shutdown = async () => {
  if (closingAt) {
    // npm start 아래(리눅스·맥)에서는 npm 이 같은 Ctrl+C 를 자식에게 한 번 더 보낸다: 첫 신호 뒤 1초 안의 신호는 같은 것으로 보고 무시한다
    if (Date.now() - closingAt < 1000) return;
    // 두 번째 Ctrl+C 등: CLI 끄기는 기다리지 않고 끝낸다(끄던 CLI 가 남을 수 있다). 세션·기억 저장만은 짧게(최대 2초) 기다린다
    console.log('\n바로 끝낼게. 끄던 CLI 가 남아 있을 수 있어.');
    await Promise.race([app.saved(), new Promise((r) => setTimeout(r, 2000))]);
    process.exit(130); // 일부러 끈 것(Ctrl+C 로 끝난 프로그램의 관례 코드). 실행 .cmd 는 이 코드면 멈춰 기다리지 않는다
  }
  closingAt = Date.now();
  console.log('\n종료 중… 돌던 CLI 를 끄는 중이야(최대 약 15초, ACP 에이전트는 약 17.5초). 바로 끝내려면 Ctrl+C 를 한 번 더 눌러.');
  // 트레이 아이콘부터 치운다: 실행기가 먼저 끝나면 PowerShell 이 같이 죽어 아이콘이 알림 영역에 남는다(최대 약 1.5초 기다림)
  await tray?.close().catch(() => {});
  await app.close().catch(() => {});
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// 윈도우는 콘솔 창을 닫으면 SIGHUP 을 보내고 약 10초 뒤 강제로 끝낸다(Node 공식 문서 process 의 신호 이벤트). 그 안에 남은 저장을 쓴다. SIGBREAK 는 Ctrl+Break
process.on('SIGHUP', shutdown);
process.on('SIGBREAK', shutdown);
