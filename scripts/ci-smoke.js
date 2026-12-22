#!/usr/bin/env node
// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// CI 화면 확인(.github/workflows/test.yml 의 checks 작업): 가짜 CLI 로 서버를 띄우고 헤드리스 Chrome·Edge 로 첫 화면을 열어
// 콘솔 오류·잡히지 않은 예외·실패한 요청이 0개인지 본다. AI 를 부르지 않는다.
// - 서버는 test/helpers.js 의 startTestApp 으로 띄운다: 임시 데이터 폴더, 가짜 CLI 만(OFFICE_CREW_FAKE_ONLY), CLI 탐지 끔. 진짜 AI CLI 는 뜨지 않는다
// - 브라우저는 test/measure/speed.js 의 findChrome·openChrome(임시 프로필, --headless=new, CDP 를 Node 내장 모듈로 직접)을 그대로 쓴다
// 사용: node scripts/ci-smoke.js   (브라우저 경로는 BENCH_CHROME 으로 줄 수 있다)
// 끝 코드: 0 = 통과, 1 = 화면 오류가 있음, 2 = 확인을 못 함(브라우저 없음·시작 실패·시간 초과)
// 한계: 첫 화면만 본다(메뉴·설정·대화 화면은 열지 않는다). 다 받은 뒤 LATE_MS 동안만 늦은 오류를 더 지켜본다
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestApp } from '../test/helpers.js';
import { findChrome, openChrome, waitFor } from '../test/measure/speed.js';

const LIMIT_MS = 120000; // 전체 상한(넘으면 어디서 멈췄는지 적고 정리한 뒤 끝 코드 2)
const LATE_MS = 2000; // 파일 받기가 멈춘 뒤에도 늦게 나는 오류(타이머·늦은 요청)를 더 지켜보는 시간
let step = '시작';
const say = (s) => console.log(`[ci-smoke] ${s}`);

// 정리: 브라우저·서버·임시 프로필. 시간 초과로 끝날 때도 부른다(두 번 불러도 한 번만 한다)
const held = { ch: null, t: null, profile: null };
let cleaning = null;
const cleanup = () => (cleaning ||= (async () => {
  if (held.ch) await held.ch.close().catch(() => {});
  if (held.t) await held.t.close().catch(() => {});
  if (held.profile) { try { fs.rmSync(held.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 남으면 둔다 */ } }
})());

const killer = setTimeout(async () => {
  console.error(`[ci-smoke] 실패: ${LIMIT_MS / 1000}초 안에 끝나지 않았어. 멈춘 단계: ${step}`);
  await Promise.race([cleanup(), new Promise((r) => setTimeout(r, 20000).unref())]);
  process.exit(2);
}, LIMIT_MS);
killer.unref();

async function main() {
  const exe = findChrome();
  if (!exe) {
    console.error('[ci-smoke] 실패: Chrome·Edge 를 못 찾았어. BENCH_CHROME 환경변수로 실행 파일 경로를 줘.');
    return 2;
  }
  step = '서버 시작(가짜 CLI)';
  const t = await startTestApp();
  held.t = t;
  say(`서버 ${t.base} (가짜 CLI 만: OFFICE_CREW_FAKE_ONLY=${process.env.OFFICE_CREW_FAKE_ONLY})`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'office-crew-smoke-'));
  held.profile = profile;
  // GitHub 의 리눅스 러너에서는 Chrome 샌드박스가 사용자 이름공간 제한에 걸릴 수 있어 CI 에서만 끈다(임시 프로필로 이 앱의 127.0.0.1 화면만 연다)
  const extra = process.platform === 'linux' && process.env.GITHUB_ACTIONS ? ['--no-sandbox'] : [];
  try {
    step = '브라우저 시작';
    const ch = await openChrome(exe, profile, extra);
    held.ch = ch;
    say(`브라우저 ${path.basename(exe)}${extra.length ? ` (${extra.join(' ')})` : ''}`);
    const { cdp } = ch;
    const problems = [];
    const where = (u, line) => (u ? ` (${u.replace(t.base, '')}${line != null ? `:${line + 1}` : ''})` : '');
    cdp.subs.add((m) => {
      if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) {
        const text = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
        const f = m.params.stackTrace?.callFrames?.[0];
        problems.push(`콘솔 오류: ${text}${where(f?.url, f?.lineNumber)}`);
      } else if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        problems.push(`잡히지 않은 예외: ${d.exception?.description || d.text}${where(d.url, d.lineNumber)}`);
      } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
        problems.push(`브라우저 기록 오류: ${m.params.entry.text}${where(m.params.entry.url)}`);
      } else if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) {
        problems.push(`요청 실패: ${m.params.response.status} ${m.params.response.url.replace(t.base, '')}`);
      } else if (m.method === 'Network.loadingFailed' && !m.params.canceled) {
        problems.push(`요청 실패: ${m.params.errorText} (${m.params.type || '?'})`);
      }
    });
    await Promise.all(['Runtime.enable', 'Log.enable', 'Network.enable', 'Page.enable'].map((x) => cdp.send(x)));

    step = '첫 화면 열기';
    const loaded = cdp.once('Page.loadEventFired', 30000);
    await cdp.send('Page.navigate', { url: `${t.base}/` });
    await loaded;
    step = '첫 화면 그리기(사이드바)';
    await waitFor(() => cdp.eval("!!document.querySelector('#app .side') && !document.querySelector('#app .boot')"), { timeout: 30000, what: '첫 화면(사이드바)' });
    // 늦게 받는 모듈(사무실 그림 등)까지: 받은 파일 수가 0.3초 동안 그대로면 끝
    step = '파일 받기가 멈출 때까지';
    let last = -1;
    let same = 0;
    await waitFor(async () => { const n = await cdp.eval("performance.getEntriesByType('resource').length"); same = n === last ? same + 1 : 0; last = n; return same >= 6; }, { interval: 50, timeout: 30000, what: '파일 받기' });
    step = `늦은 오류 지켜보기(${LATE_MS / 1000}초)`;
    await new Promise((r) => setTimeout(r, LATE_MS));
    const info = await cdp.eval("({ title: document.title, files: performance.getEntriesByType('resource').length, lang: document.documentElement.lang })");
    say(`첫 화면: 제목 "${info.title}", 언어 ${info.lang}, 받은 파일 ${info.files}개`);

    if (problems.length) {
      console.error(`[ci-smoke] 실패: 첫 화면에서 문제 ${problems.length}개`);
      for (const p of problems) console.error(`  - ${p}`);
      return 1;
    }
    say(`통과: 콘솔 오류 0, 예외 0, 실패한 요청 0 (다 받은 뒤 ${LATE_MS / 1000}초 더 지켜봄)`);
    return 0;
  } finally {
    const at = step; // 실패했을 때 알릴 단계는 정리 전 단계다
    step = '정리';
    await cleanup();
    step = at;
  }
}

main().then((code) => process.exit(code), (e) => {
  console.error(`[ci-smoke] 실패: 확인을 끝내지 못했어(단계: ${step}). ${e?.stack || e}`);
  process.exit(2);
});
