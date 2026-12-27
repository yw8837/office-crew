// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 데스크톱 앱(결정 0055): 일렉트론 안에서 스크립트 CLI·방 참가 명령이 앱 exe 를 다시 띄우지 않는지, 창 보안 설정, 빌드 설정.
// 일렉트론은 띄우지 않는다(파일을 읽고 함수만 부른다). 진짜 AI CLI 도 돌지 않는다. AI 사용량 0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeRunner, nodeMajor, resolveCommand, clearResolveCache } from '../server/providers/util.js';
import { connectText } from '../server/room.js';
import { CODE_ENV } from '../server/room-mcp.js';
import { STAGE_DIRS, STAGE_FILES, builderConfig, trackedFiles } from '../desktop/build.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('스크립트 CLI 를 돌릴 node: 보통은 이 node, 일렉트론이면 PATH 의 node, 없으면 앱 exe 를 ELECTRON_RUN_AS_NODE=1 로', () => {
  assert.deepEqual(nodeRunner({ electron: false }), { file: process.execPath, env: {} });
  assert.deepEqual(nodeRunner({ electron: true, find: () => '/usr/local/bin/node' }), { file: '/usr/local/bin/node', env: {} });
  assert.deepEqual(nodeRunner({ electron: true, find: () => null }), { file: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } });
  // 시험은 일렉트론 밖이라 저장된 값은 이 node 그대로
  assert.deepEqual(nodeRunner(), { file: process.execPath, env: {} });
  // PATH 의 node 는 20 이상일 때만 쓴다(버전을 못 읽으면 0 → 앱 exe 로)
  assert.equal(nodeMajor('x', () => 'v22.11.0\n'), 22);
  assert.equal(nodeMajor('x', () => 'v18.20.4\n'), 18);
  assert.equal(nodeMajor('x', () => { throw new Error('ENOENT'); }), 0);
  assert.equal(nodeMajor(process.execPath), Number(process.versions.node.split('.')[0]));
});

test('윈도우 npm 래퍼(.cmd)는 nodeRunner 의 node 와 환경 변수로 풀린다(일렉트론 안에서 앱 exe 를 그냥 다시 띄우지 않게)', { skip: process.platform !== 'win32' && '윈도우 래퍼만' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-desk-'));
  try {
    fs.writeFileSync(path.join(dir, 'cli.js'), 'console.log(1)\n');
    fs.writeFileSync(path.join(dir, 'deskcli.cmd'), '@ECHO off\r\n"%~dp0\\node.exe" "%~dp0\\cli.js" %*\r\n');
    clearResolveCache();
    const r = resolveCommand(path.join(dir, 'deskcli'));
    assert.equal(r.file, nodeRunner().file);
    assert.deepEqual(r.prefixArgs, [path.join(dir, 'cli.js')]);
    assert.deepEqual(r.env, nodeRunner().env);
    assert.equal(r.shell, false);
  } finally {
    clearResolveCache();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('방 참가 명령: 앱 exe 를 node 로 돌릴 땐 ELECTRON_RUN_AS_NODE 가 세 형식 모두에 들어가고, 참가 코드는 여전히 환경 변수 칸에만', () => {
  const server = { command: 'C:\\Apps\\Office Crew\\Office Crew.exe', args: ['C:\\Apps\\Office Crew\\resources\\app\\bin\\office-crew.js', 'room', '--port', '4317'], env: { ELECTRON_RUN_AS_NODE: '1', [CODE_ENV]: 'abcd1234' } };
  const json = JSON.parse(connectText('json', 'office-crew-room', server, 'win32'));
  assert.deepEqual(json.mcpServers['office-crew-room'].env, { ELECTRON_RUN_AS_NODE: '1', [CODE_ENV]: 'abcd1234' });
  const claude = connectText('claude', 'office-crew-room', server, 'win32');
  assert.match(claude, /--env ELECTRON_RUN_AS_NODE=1 --env OFFICE_CREW_ROOM_CODE=abcd1234 --transport stdio office-crew-room -- "C:\\Apps\\Office Crew\\Office Crew.exe"/);
  const codex = connectText('codex', 'office-crew-room', server, 'win32');
  assert.match(codex, /\[mcp_servers\.office-crew-room\.env\]\nELECTRON_RUN_AS_NODE = "1"\nOFFICE_CREW_ROOM_CODE = "abcd1234"/);
  // 보통 실행(nodeEnv 없음)은 예전과 같다
  const plain = connectText('codex', 'k', { command: 'node', args: ['x.js'], env: { [CODE_ENV]: 'c' } }, 'linux');
  assert.doesNotMatch(plain, /ELECTRON_RUN_AS_NODE/);
});

test('데스크톱 창 보안: node 기능을 페이지에 열지 않고, 이 앱 주소 밖으로는 창 안에서 이동하지 않는다', () => {
  const src = read('desktop/main.mjs');
  for (const want of ['contextIsolation: true', 'sandbox: true', 'nodeIntegration: false', 'webSecurity: true', "'will-navigate'", "'will-redirect'", "'will-attach-webview'", 'setWindowOpenHandler', 'setPermissionRequestHandler', 'setPermissionCheckHandler', 'requestSingleInstanceLock']) {
    assert.ok(src.includes(want), `main.mjs 에 ${want} 가 있어야 해`);
  }
  for (const bad of ['nodeIntegration: true', 'contextIsolation: false', 'sandbox: false', 'webSecurity: false', 'allowRunningInsecureContent', 'enableRemoteModule', 'preload:']) {
    assert.ok(!src.includes(bad), `main.mjs 에 ${bad} 가 있으면 안 돼`);
  }
  // 바깥으로 넘기는 주소는 http(s)·mailto 만
  assert.match(src, /\['https:', 'http:', 'mailto:'\]\.includes\(x\.protocol\)/);
  // 이미 켜진 서버에 붙는 건 서버를 만들기 전에, 이 데이터 폴더의 .token 과 같은 토큰일 때만(글자 모양만 보고 붙지 않는다)
  assert.ok(src.indexOf('await choosePort(') < src.indexOf('await probe(port)'), '막힌 포트면 옮긴 번호부터 고른다');
  assert.ok(src.indexOf('await probe(port)') < src.indexOf('createApp({'), '포트 확인이 서버 생성보다 먼저');
  assert.match(src, /!sameToken\(found, home\)/);
  assert.match(read('server/port.js'), /timingSafeEqual/);
  assert.ok(!/isOfficeCrew/.test(src));
  // 윈도우 종료·로그아웃, 맥·리눅스 시스템 종료도 같은 종료 절차로
  assert.match(src, /'session-end', \(\) => quit\(\)/);
  assert.match(src, /powerMonitor\.on\('shutdown', \(ev\) => \{ ev\.preventDefault\(\); quit\(\); \}\)/);
  // 이미 끄는 중이어도 before-quit 을 막아 저장이 끝나기 전에 일렉트론이 먼저 끝내지 않게
  assert.match(src, /app\.on\('before-quit', \(ev\) => \{ ev\.preventDefault\(\); quit\(\); \}\)/);
  // 서버를 만들기 전 문구도 설정 언어로, 기록 파일은 한 번만 실행 잠금을 얻은 뒤에
  assert.ok(src.indexOf('bindLang(') < src.indexOf('await probe(port)'));
  assert.ok(src.indexOf('requestSingleInstanceLock') < src.indexOf('  logToFile(home); //'));
  // 기록 파일은 순환 객체에도 던지지 않는 util.format 으로, 스트림 오류는 삼킨다
  // 켜는 동안 안내 창: 서버 코드를 읽기 전에 띄우고, 본 창이 뜨면 없앤다. 스크립트는 끈다
  assert.match(src, /await openSplash\(tr\)\.catch\(/, '안내 창을 못 띄워도 앱은 켠다');
  assert.ok(src.indexOf('await openSplash(tr)') > 0 && src.indexOf('await openSplash(tr)') < src.indexOf("'server', 'index.js'"));
  assert.match(src, /win\.show\(\); if \(splash && !splash\.isDestroyed\(\)\) splash\.destroy\(\);/);
  assert.match(src, /sandbox: true, nodeIntegration: false, webSecurity: true, javascript: false/);
  assert.match(src, /util\.format\(\.\.\.a\)/);
  assert.match(src, /out\.on\('error'/);
});

test('런타임 의존성 0 유지: 저장소 package.json 은 의존성이 없고, 데스크톱 빌드 도구는 desktop/ 의 개발 의존성(고정 버전)에만', () => {
  const rootPkg = JSON.parse(read('package.json'));
  assert.equal(rootPkg.dependencies, undefined);
  assert.equal(rootPkg.devDependencies, undefined);
  const desk = JSON.parse(read('desktop/package.json'));
  assert.equal(desk.private, true);
  assert.equal(desk.dependencies, undefined);
  assert.deepEqual(Object.keys(desk.devDependencies).sort(), ['electron', 'electron-builder']);
  for (const v of Object.values(desk.devDependencies)) assert.match(v, /^\d+\.\d+\.\d+$/, '범위(^, ~) 없이 정확한 버전');
  assert.ok(fs.existsSync(path.join(root, 'desktop', 'package-lock.json')), '빌드 도구 버전은 잠금 파일로 고정');
  // 데스크톱 앱 버전은 저장소 버전을 그대로 쓴다(build.mjs 가 package.json 에서 읽는다)
  assert.match(read('server/config.js'), new RegExp(`VERSION = '${rootPkg.version.replace(/\./g, '\\.')}'`));
});

test('빌드 설정: 앱 파일만 담고(시험·문서 원본 제외), asar 없이, 설치 위치를 고를 수 있는 사용자 설치, 맥은 임시 서명', () => {
  assert.deepEqual(STAGE_DIRS, ['bin', 'server', 'public']);
  for (const f of STAGE_FILES) assert.ok(fs.existsSync(path.join(root, f)), `${f} 가 저장소에 있어야 해`);
  assert.ok(!STAGE_FILES.some((f) => /test|REQUIREMENTS|\.omc|\.local/i.test(f)));
  const c = builderConfig('1.0.0');
  assert.equal(c.asar, false);
  assert.equal(c.publish, null);
  assert.equal(c.npmRebuild, false);
  assert.deepEqual(c.win.target, [{ target: 'nsis', arch: ['x64'] }]);
  assert.equal(c.nsis.oneClick, false);
  assert.equal(c.nsis.perMachine, false);
  assert.equal(c.nsis.allowToChangeInstallationDirectory, true);
  // 설치 범위 선택(모든 사용자 → 관리자 권한)을 건너뛰고 지금 사용자로 고정
  assert.equal(c.nsis.include, 'build/installer.nsh');
  assert.match(read('desktop/build/installer.nsh'), /!macro customInstallMode\s+StrCpy \$isForceCurrentInstall "1"\s+!macroend/);
  assert.equal(c.mac.identity, '-');
  assert.equal(c.mac.hardenedRuntime, false);
  assert.ok(fs.existsSync(path.join(root, 'desktop', 'build', 'icon.png')));
  assert.match(read('.gitignore'), /^desktop\/stage\/$/m);
});

test('빌드는 git 이 추적하는 파일만 담는다(git 이 없으면 null → 폴더째)', () => {
  const list = trackedFiles(STAGE_DIRS);
  if (list) {
    assert.ok(list.includes('server/index.js') && list.includes('bin/office-crew.js'));
    assert.ok(list.every((f) => /^(bin|server|public)\//.test(f)));
  }
  assert.equal(trackedFiles(['bin'], os.tmpdir()), null);
});
