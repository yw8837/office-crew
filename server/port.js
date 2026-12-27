// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 앱이 열 포트 고르기(결정 0055). 윈도우는 켤 때마다 포트 몇백 개를 미리 막아 두는데(Hyper-V·WSL 등), 거기에 기본 포트가 들어가면 듣기가 EACCES 로 실패한다.
// 그때만 정해 둔 다른 번호로 켠다. 전에는 포트를 못 여는 것이 "이미 켜져 있다"는 표시였는데 옮기면 그 표시가 없어지므로,
// 데이터 폴더마다 하나만 잡을 수 있는 잠금으로 한 폴더에 서버가 둘 뜨지 않게 하고, 켜진 포트는 .port 에 적어 둔다. 맥·리눅스는 예전 그대로다
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { HOST } from './config.js';

// 늘 같은 순서로 본다: 화면 설정(브라우저가 주소별로 기억한다)과 복사해 둔 방 참가 명령이 되도록 그대로 맞게. 막히는 범위는 붙어 있어서 멀리 띄웠다
export const SPARE_PORTS = [14317, 24317, 34317, 44317];
const WIN = process.platform === 'win32';
const noteFile = (home) => path.join(home, '.port');

// 이 데이터 폴더의 앱이 열 포트. 데이터 폴더를 읽어 서버를 만들기 전에 부른다.
// running: 거기서 이미 켜져 있다(창만 연다), stuck: 이미 켜져 있는데 답이 없다(켜지 않는다), moved: 기본 포트가 막혀서 옮겼다(0 이면 빈 번호를 받는다).
// chosen: 사용자가 고른 포트라 막혀 있어도 옮기지 않는다(듣기에서 이유를 알린다)
export async function choosePort({ home, port, chosen = false, win = WIN, hold = holdHome, open = tryPort, ask = probe, waitMs = 30_000 }) {
  if (!win) return { port };
  const until = Date.now() + waitMs;
  let told = false;
  while (!(await hold(home))) { // 다른 프로세스가 이 폴더로 켜져 있거나, 켜지거나 꺼지는 중이다
    // 적어 둔 포트, 켜려던 포트, 옮길 때 쓰는 번호를 한꺼번에 물어본다(기록을 못 썼어도 찾게)
    const at = [...new Set([noted(home), port, ...SPARE_PORTS])].filter(Boolean);
    const there = await Promise.all(at.map((p) => ask(p, 8000)));
    const i = there.findIndex((x) => sameToken(x, home));
    if (i >= 0) return { port: at[i], running: true };
    if (Date.now() > until) return { port, stuck: true };
    if (!told) console.log('같은 데이터 폴더의 오피스 크루가 켜지거나 꺼지는 중이라 잠깐 기다릴게.');
    told = true;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (chosen || (await open(port)) !== 'EACCES') return { port };
  for (const p of SPARE_PORTS) if (!(await open(p))) return { port: p, moved: true };
  return { port: 0, moved: true };
}

// 고른 포트로 켠다 → 켜진 포트. 옮길 번호를 고른 사이에 다른 데이터 폴더의 앱이 먼저 잡았으면 빈 번호로 켠다
export const listenOn = (app, { port, moved }) => app.listen(port).catch((e) => { if (moved && e.code === 'EADDRINUSE') return app.listen(0); throw e; });

// 켠 뒤에 부른다: 다음에 켠 쪽이 여기 적힌 포트의 창을 연다. 꺼진 뒤 남은 기록은 잠금이 풀려 있으니 쓰이지 않는다
export function rememberPort(home, port, win = WIN) {
  if (!win) return;
  try { fs.writeFileSync(noteFile(home), String(port), { mode: 0o600 }); } catch (e) { console.error('[포트] 기록하지 못했어', e?.message || e); }
}

function noted(home) {
  try {
    const p = Number(fs.readFileSync(noteFile(home), 'utf8').trim());
    return Number.isInteger(p) && p > 0 && p < 65536 ? p : 0;
  } catch { return 0; }
}

// 이 데이터 폴더를 이 프로세스가 끝날 때까지 잡는다 → 잡았나. 윈도우 이름 붙은 파이프는 한 프로세스만 만들 수 있고, 어떻게 끝나든 저절로 풀린다(파일 잠금처럼 남지 않는다).
// 파이프를 아예 못 만드는 환경이면 잠금 없이 켠다(그것 때문에 앱이 안 켜지면 안 된다)
export function holdHome(home) {
  try { fs.mkdirSync(home, { recursive: true }); } catch { /* 못 만들면 서버를 만들 때 알린다 */ }
  let dir = path.resolve(home);
  try { dir = fs.realpathSync.native(dir); } catch { /* 풀지 못하면 적힌 그대로 */ }
  const id = crypto.createHash('sha256').update(dir.toLowerCase()).digest('hex').slice(0, 32);
  return new Promise((done) => {
    const s = net.createServer((c) => c.destroy());
    s.once('error', (e) => { if (e.code !== 'EADDRINUSE') console.error('[포트] 데이터 폴더 잠금을 만들지 못했어', e.message); done(e.code !== 'EADDRINUSE'); });
    s.listen(`\\\\.\\pipe\\office-crew-${id}`, () => { s.unref(); done(true); });
  });
}

// 그 포트를 열 수 있나: 열리면 바로 놓고 '', 아니면 오류 코드
export function tryPort(p) {
  return new Promise((done) => {
    const s = net.createServer((c) => c.destroy());
    s.once('error', (e) => done(e.code || 'ERROR'));
    s.listen(p, HOST, () => s.close(() => done('')));
  });
}

// 그 포트에 뭐가 있는지: 'none'(아무도 안 받음), 'other'(오피스 크루가 아니거나 답이 늦은 것), 아니면 첫 화면에 실린 앱 토큰.
// 다른 프로그램일 수 있으니 주소 넘기기를 따라가지 않고 앞부분만 읽는다. 전용 agent 는 프록시 환경 변수를 보지 않는다
export function probe(p, ms = 3000) {
  return new Promise((done) => {
    const req = http.get({ host: HOST, port: p, agent: new http.Agent({ keepAlive: false }) }, (res) => {
      let text = '';
      if (res.statusCode !== 200) { end('other'); return; }
      res.setEncoding('utf8');
      res.on('data', (c) => {
        text += c;
        const token = text.match(/<meta name="office-token" content="([A-Za-z0-9_-]+)">/)?.[1];
        if (token || text.length > 65536) end(token || 'other');
      });
      res.on('end', () => end('other'));
    });
    const timer = setTimeout(() => end('other'), ms);
    function end(what) { clearTimeout(timer); done(what); req.destroy(); }
    req.on('error', () => end('none'));
  });
}

// 그 토큰이 이 데이터 폴더의 .token 과 같은지(토큰은 받기만 하고 어디에도 보내지 않는다)
export function sameToken(got, home) {
  try {
    const want = Buffer.from(fs.readFileSync(path.join(home, '.token'), 'utf8').trim());
    const have = Buffer.from(got);
    return want.length > 0 && want.length === have.length && crypto.timingSafeEqual(want, have);
  } catch { return false; }
}
