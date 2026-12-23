// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 오피스 크루 데스크톱 앱(결정 0055): 소스 실행과 같은 서버를 이 프로세스 안에서 켜고, 일렉트론 창 하나로 보여 준다.
// 빌드할 때 build.mjs 가 이 파일을 stage/ 에 server·public·bin 과 나란히 복사한다(그래서 ./server 를 바로 부른다).
// 창은 이 앱의 주소(127.0.0.1:포트)만 연다. 바깥 주소는 기본 브라우저로 넘기고, 창 안에서는 node 기능을 쓰지 않는다(sandbox·contextIsolation).
import { app, BrowserWindow, Tray, Menu, shell, nativeImage, dialog, session, Notification, powerMonitor } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ICON = path.join(HERE, 'icon.png');
const LOG_MAX = 1024 * 1024; // 기록 파일이 이보다 크면 새로 시작한다(실행기 .vbs 와 같은 1MB)
const PERMS = ['clipboard-sanitized-write', 'notifications', 'fullscreen']; // 창 안 페이지에 허락하는 권한(이 앱 주소일 때만)

// --home 폴더 / --port 번호: 소스 실행기(bin/office-crew.js)와 같은 뜻. 서버 설정은 불러올 때 환경 변수를 읽으니 그 전에 넣는다
const argv = process.argv.slice(1);
const opt = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; };
if (opt('home')) process.env.OFFICE_CREW_HOME = path.resolve(opt('home'));
if (opt('port')) process.env.OFFICE_CREW_PORT = opt('port');

// 맥·리눅스에서 독·메뉴로 켜면 PATH 가 짧아서(/usr/bin 정도) 사용자가 깐 CLI(claude·codex 등)를 못 찾는다.
// 로그인 셸에 PATH 를 한 번 물어 앞에 붙인다(5초 안에 못 받으면 그대로 둔다). 윈도우는 시작 메뉴로 켜도 사용자 PATH 를 받는다
function addLoginShellPath() {
  if (process.platform === 'win32') return;
  try {
    const sh = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
    const out = execFileSync(sh, ['-ilc', 'printf "\\n__OFFICE_CREW_PATH__%s\\n" "$PATH"'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    const got = out.match(/__OFFICE_CREW_PATH__(.*)/)?.[1];
    if (got) process.env.PATH = [...new Set([...got.split(':'), ...(process.env.PATH || '').split(':')])].filter(Boolean).join(':');
  } catch { /* 셸이 없거나 느리면 지금 PATH 로 */ }
}

// 콘솔 창이 없는 앱이라 출력은 데이터 폴더의 desktop.log 에 남긴다(문제 생겼을 때 볼 곳)
function logToFile(home) {
  try {
    fs.mkdirSync(home, { recursive: true });
    const file = path.join(home, 'desktop.log');
    try { if (fs.statSync(file).size > LOG_MAX) fs.rmSync(file); } catch { /* 없으면 새로 */ }
    const out = fs.createWriteStream(file, { flags: 'a', mode: 0o600 });
    let broken = false;
    out.on('error', () => { broken = true; }); // 디스크가 차거나 권한이 없으면 기록만 멈춘다(예외로 앱을 죽이지 않게)
    for (const k of ['log', 'warn', 'error']) {
      const orig = console[k].bind(console);
      // util.format 은 순환 객체·BigInt 에서도 던지지 않는다. 기록이 실패해도 원래 console 호출은 그대로 끝나게
      console[k] = (...a) => { orig(...a); if (broken) return; try { out.write(`${new Date().toISOString()} ${util.format(...a)}\n`); } catch { broken = true; } };
    }
  } catch { /* 기록을 못 해도 앱은 돈다 */ }
}

addLoginShellPath();
const { homeDir, PORT, VERSION } = await import(pathToFileURL(path.join(HERE, 'server', 'config.js')).href);
const home = homeDir();
const port = PORT;
// 창의 브라우저 프로필(캐시·쿠키)도 데이터 폴더 안에 둔다. 한 데이터 폴더엔 앱 하나만 켜진다(한 번만 실행 잠금이 이 폴더 기준)
app.setPath('userData', path.join(home, 'desktop-window'));
if (process.platform === 'win32') app.setAppUserModelId('com.officecrew.desktop');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  logToFile(home); // 잠금을 얻은 뒤에만(두 번째 실행이 켜져 있는 앱의 기록 파일을 지우지 않게)
  run().catch((e) => {
    console.error('[데스크톱] 시작 실패', e?.stack || e);
    dialog.showErrorBox('Office Crew', String(e?.message || e));
    app.exit(1);
  });
}

async function run() {
  // 예상 못 한 예외가 나도 돌던 작업까지 같이 죽지 않게: 소스 실행기와 같이 기록만 남긴다
  process.on('uncaughtException', (e) => console.error('[예외]', e?.stack || e));
  process.on('unhandledRejection', (e) => console.error('[처리 안 된 Promise]', e?.stack || e));

  const { tr, bindLang } = await import(pathToFileURL(path.join(HERE, 'server', 'i18n.js')).href);
  // 서버를 만들기 전(포트 확인·맥 옮기기 질문·붙은 창)에도 설정 언어로 쓴다. 설정이 없으면 운영체제 언어. 서버를 만들면 서버가 다시 묶는다
  bindLang(() => settingsLang(home) || app.getLocale());
  // 시작하는 사이에 한 번 더 켜면(두 번 누름) 그 요청이 와도 오류가 나지 않게 먼저 듣는다(창은 시작 끝에 어차피 연다)
  let show = () => {};
  app.on('second-instance', () => show());
  await app.whenReady();
  if (moveToApplications(tr)) return; // 옮겼으면 옮긴 곳에서 다시 켜진다
  // 설치 뒤 첫 실행은 디스크에서 처음 읽느라 오래 걸린다(한 PC 실측: SSD 약 10초, USB 외장 디스크 1분 넘게). 그동안 아무것도 안 보이면 안 켜진 줄 아니 작은 안내 창부터 띄운다
  const splash = await openSplash(tr).catch((e) => { console.error('[데스크톱] 안내 창', e?.message || e); return null; }); // 못 띄워도 앱은 켠다
  const { createApp } = await import(pathToFileURL(path.join(HERE, 'server', 'index.js')).href);

  let win = null;
  let tray = null;
  let quitting = false;
  let hinted = false;
  let server = null;
  let base;
  const fail = (msg) => {
    console.error('[데스크톱] 시작 실패:', msg);
    dialog.showErrorBox(tr('오피스 크루'), tr('오피스 크루를 시작하지 못했어: {msg}', { msg }));
    app.exit(1);
  };
  const busy = () => fail(tr('포트 {port}를 다른 프로그램이 쓰고 있어.', { port }));
  // 서버를 만들기 전에 포트부터 본다. 같은 데이터 폴더의 오피스 크루(소스 실행 등)가 이미 돌면 그 서버에 창만 붙이고, 이 앱을 꺼도 그 서버는 그대로 둔다.
  // 같은 데이터 폴더인지는 첫 화면의 앱 토큰을 이 폴더의 .token 과 맞춰 본다(글자 모양만 보면 다른 프로그램이 흉내 낼 수 있다). 서버를 만들지 않으니 옛 상태를 덮어쓰지도 않는다
  const found = await probe(port);
  if (found === 'none') {
    server = createApp({ home, port, onQuit: () => quit() });
    try {
      base = `http://127.0.0.1:${await server.listen(port)}/`;
    } catch (e) {
      if (e.code === 'EADDRINUSE') busy(); else fail(e.message);
      return;
    }
  } else if (found === 'other') {
    busy();
    return;
  } else if (!sameToken(found, home)) {
    fail(tr('다른 데이터 폴더의 오피스 크루가 포트 {port}를 쓰고 있어. --port 로 다른 포트를 골라.', { port }));
    return;
  } else {
    base = `http://127.0.0.1:${port}/`;
  }
  const origin = new URL(base).origin;
  const sameOrigin = (u) => { try { return new URL(u).origin === origin; } catch { return false; } };
  const openOutside = (u) => { try { const x = new URL(u); if (['https:', 'http:', 'mailto:'].includes(x.protocol)) shell.openExternal(x.href); } catch { /* 이상한 주소는 무시 */ } };
  console.log(`[데스크톱] 오피스 크루 ${VERSION} → ${base}`);

  const webPreferences = { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false };
  // 창 안의 페이지는 이 앱 주소만: 다른 곳으로 가려 하면 막고 기본 브라우저로 연다. 새 창도 같은 주소일 때만 같은 설정으로
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-navigate', (ev, u) => { if (!sameOrigin(u)) { ev.preventDefault(); openOutside(u); } });
    wc.on('will-redirect', (ev, u) => { if (!sameOrigin(u)) { ev.preventDefault(); openOutside(u); } });
    wc.on('will-attach-webview', (ev) => ev.preventDefault());
    wc.setWindowOpenHandler(({ url: u }) => {
      if (sameOrigin(u)) return { action: 'allow', overrideBrowserWindowOptions: { icon: ICON, autoHideMenuBar: true, webPreferences } };
      openOutside(u);
      return { action: 'deny' };
    });
  });
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => cb(PERMS.includes(perm) && sameOrigin(details?.requestingUrl || wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((wc, perm, reqOrigin) => PERMS.includes(perm) && sameOrigin(reqOrigin || wc?.getURL() || ''));

  // 메뉴: 맥은 운영체제 기본 메뉴(복사·붙여넣기·끝내기가 여기 있다), 윈도우·리눅스는 메뉴 줄 없이 단축키만(새로 고침 F5·Ctrl+R, 확대 Ctrl +/-/0)
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]));
  } else {
    Menu.setApplicationMenu(null);
  }

  show = () => {
    if (quitting) return;
    if (!win || win.isDestroyed()) {
      win = new BrowserWindow({ width: 1480, height: 920, minWidth: 900, minHeight: 600, show: false, title: tr('오피스 크루'), icon: ICON, backgroundColor: '#ffffff', autoHideMenuBar: true, webPreferences });
      win.once('ready-to-show', () => { win.show(); if (splash && !splash.isDestroyed()) splash.destroy(); });
      if (process.platform !== 'darwin') win.webContents.on('before-input-event', (ev, i) => keys(ev, i, win));
      win.on('close', (ev) => {
        if (quitting) return;
        // 창을 닫아도 돌던 일은 계속한다: 트레이(윈도우·리눅스)나 독(맥)으로 다시 연다. 트레이를 못 띄웠으면 그냥 끝낸다
        if (tray || process.platform === 'darwin') {
          ev.preventDefault();
          win.hide();
          // 처음 닫을 때 한 번만 알린다(윈도우는 트레이 풍선, 리눅스는 데스크톱 알림: 트레이 아이콘이 안 보이는 데스크톱도 있어서)
          if (tray && !hinted) {
            hinted = true;
            const text = tr('창을 닫아도 오피스 크루는 알림 영역에서 계속 돌아. 끄려면 아이콘을 오른쪽 클릭해 "오피스 크루 끄기"를 골라.');
            if (process.platform === 'win32') tray.displayBalloon({ iconType: 'info', title: tr('오피스 크루'), content: text });
            else if (Notification.isSupported()) new Notification({ title: tr('오피스 크루'), body: text, icon: ICON }).show();
          }
        } else {
          quit();
        }
      });
      // 윈도우를 끄거나 로그아웃할 때는 before-quit 이 안 온다: 같은 종료 절차를 부른다(저장은 close() 의 앞부분에서 바로 된다)
      win.on('session-end', () => quit());
      win.loadURL(base);
      return;
    }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };

  function keys(ev, i, w) {
    if (i.type !== 'keyDown') return;
    const mod = i.control || i.meta;
    if (i.key === 'F5' || (mod && i.key.toLowerCase() === 'r')) { ev.preventDefault(); w.webContents.reload(); return; }
    if (mod && (i.key === '=' || i.key === '+')) { ev.preventDefault(); w.webContents.setZoomLevel(w.webContents.getZoomLevel() + 0.5); return; }
    if (mod && i.key === '-') { ev.preventDefault(); w.webContents.setZoomLevel(w.webContents.getZoomLevel() - 0.5); return; }
    if (mod && i.key === '0') { ev.preventDefault(); w.webContents.setZoomLevel(0); }
  }

  async function quit() {
    if (quitting) return;
    quitting = true;
    try { tray?.destroy(); } catch { /* 이미 없음 */ }
    tray = null;
    for (const w of BrowserWindow.getAllWindows()) w.hide();
    // 돌던 CLI 를 끄고 세션·기억을 저장한다(소스 실행기의 종료와 같다). 다른 서버에 붙은 창이면 그 서버는 건드리지 않는다
    await server?.close().catch((e) => console.error('[데스크톱] 끄기 중 오류', e?.message || e));
    app.exit(0);
  }

  // 트레이: 윈도우·리눅스만(맥은 독). 못 띄워도 앱은 돈다(그땐 창을 닫으면 끝난다)
  if (process.platform !== 'darwin') {
    try {
      // 16px 하나만 주면 고배율 화면에서 흐리다: 1배·2배 그림을 같이 준다
      const src = nativeImage.createFromPath(ICON);
      const img = src.resize({ width: 16, height: 16, quality: 'best' });
      img.addRepresentation({ scaleFactor: 2, buffer: src.resize({ width: 32, height: 32, quality: 'best' }).toPNG() });
      tray = new Tray(img);
      tray.setToolTip(tr('오피스 크루'));
      tray.setContextMenu(Menu.buildFromTemplate([{ label: tr('열기'), click: () => show() }, { type: 'separator' }, { label: server ? tr('오피스 크루 끄기') : tr('이 창만 끄기(서버는 그대로)'), click: () => quit() }]));
      tray.on('click', () => show());
    } catch (e) {
      console.error('[트레이]', e?.message || e);
      tray = null;
    }
  }

  app.on('activate', () => show()); // 맥: 독 아이콘을 누르면 다시 연다
  powerMonitor.on('shutdown', (ev) => { ev.preventDefault(); quit(); }); // 맥·리눅스 시스템 종료: 저장이 끝날 때까지 미뤄 달라고 하고 같은 종료 절차로
  app.on('window-all-closed', () => { /* 창이 다 닫혀도 서버는 돈다(끄기는 트레이·메뉴·앱 화면에서) */ });
  // 맥 Cmd+Q·로그아웃도 같은 종료 절차로. 이미 끄는 중이어도 막는다(저장이 끝나기 전에 일렉트론이 먼저 끝내지 않게). 마지막 app.exit 은 여기를 거치지 않는다
  app.on('before-quit', (ev) => { ev.preventDefault(); quit(); });
  show();
  // 붙은 창이면: 그 서버가 꺼지면(설정 → 끄기, 터미널 Ctrl+C) 빈 창만 남지 않게 이 앱도 끝낸다(5초마다, 세 번 연속 응답이 없을 때)
  if (!server) {
    let misses = 0;
    setInterval(async () => { misses = (await probe(port)) === 'none' ? misses + 1 : 0; if (misses >= 3) quit(); }, 5000).unref();
  }
}

// 켜는 동안 보이는 작은 안내 창. 글과 그림만 있는 고정 화면이라 스크립트를 끈다. 다 그려질 때까지(길어야 1.5초) 기다렸다가 돌려준다:
// 뒤이어 서버 코드를 읽는 동안 이 프로세스가 바빠서, 먼저 그려 두지 않으면 빈 창만 보인다
async function openSplash(tr) {
  const s = new BrowserWindow({
    width: 340, height: 200, frame: false, resizable: false, maximizable: false, fullscreenable: false, center: true, show: false, title: tr('오피스 크루'), icon: ICON,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, javascript: false },
  });
  const logo = nativeImage.createFromPath(ICON).resize({ width: 112, height: 112, quality: 'best' }).toDataURL();
  const html = `<!doctype html><meta charset="utf-8"><title>${tr('오피스 크루')}</title><style>:root{color-scheme:light dark}body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;font:14px system-ui,sans-serif;background:Canvas;color:CanvasText;border:1px solid GrayText;box-sizing:border-box;text-align:center}b{font-size:17px}</style><img src="${logo}" width="56" height="56" alt=""><b>${tr('오피스 크루')}</b><span role="status">${tr('켜는 중이야. 설치하고 처음 켤 때는 조금 걸려.')}</span>`;
  await new Promise((done) => {
    s.once('ready-to-show', () => { if (!s.isDestroyed()) s.show(); setTimeout(done, 50); });
    setTimeout(done, 1500);
    s.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(done);
  });
  return s;
}

// 그 포트에 뭐가 있는지: 'none'(아무도 안 받음), 'other'(오피스 크루가 아닌 것), 아니면 첫 화면에 실린 앱 토큰
async function probe(p) {
  let r;
  try { r = await fetch(`http://127.0.0.1:${p}/`, { signal: AbortSignal.timeout(3000) }); } catch (e) { return e?.name === 'TimeoutError' ? 'other' : 'none'; }
  try { return (r.ok && (await r.text()).match(/<meta name="office-token" content="([A-Za-z0-9_-]+)">/)?.[1]) || 'other'; } catch { return 'other'; }
}

// 설정 화면에서 고른 언어(settings.json 의 lang 하나만 읽는다). 없으면 ''
function settingsLang(dir) {
  try { return String(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))?.lang || ''); } catch { return ''; }
}

// 그 토큰이 이 데이터 폴더의 .token 과 같은지(토큰은 받기만 하고 어디에도 보내지 않는다)
function sameToken(got, dir) {
  try {
    const want = Buffer.from(fs.readFileSync(path.join(dir, '.token'), 'utf8').trim());
    const have = Buffer.from(got);
    return want.length > 0 && want.length === have.length && crypto.timingSafeEqual(want, have);
  } catch { return false; }
}

// 맥: 다운로드 폴더나 디스크 이미지에서 바로 켜면 켤 때마다 앱 위치가 바뀌어(App Translocation) 바깥 에이전트에 등록한 방 참가 명령이 다음에 안 맞는다.
// 응용 프로그램 폴더 밖이면 한 번 묻고, 옮기기를 고르면 옮긴 뒤 거기서 다시 켠다
function moveToApplications(tr) {
  if (process.platform !== 'darwin' || !app.isPackaged || app.isInApplicationsFolder()) return false;
  const r = dialog.showMessageBoxSync({
    type: 'question', buttons: [tr('응용 프로그램 폴더로 옮기기'), tr('그대로 두기')], defaultId: 0, cancelId: 1,
    message: tr('오피스 크루를 응용 프로그램 폴더로 옮길까?'),
    detail: tr('다운로드 폴더나 디스크 이미지에서 바로 켜면 켤 때마다 앱 위치가 바뀌어서, 바깥 에이전트에 등록한 방 참가 명령이 다음에 안 맞을 수 있어.'),
  });
  if (r !== 0) return false;
  try { return app.moveToApplicationsFolder(); } catch (e) { console.error('[데스크톱] 옮기기 실패', e?.message || e); return false; }
}
