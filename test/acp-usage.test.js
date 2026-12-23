// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 안티그래비티 로그인 확인·할당량: 공식 `agy usage --json` 을 탐지에서만 부르고(가짜 agy, test/fake-cli/fake-agy.js),
// 결과를 로그인 상태·설정 카드 알림·사용량 표시(한도 'antigravity'·'antigravity-cg', 'acp' 로는 넣지 않음)로 옮기는지 본다. 진짜 agy 는 띄우지 않는다
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestApp, waitFor } from './helpers.js';
import acp, { parseAgyUsage, agyLimits, parseAgyVersion, versionAtLeast, AGY_LOGIN_HINT, AGY_MANUAL_HINT } from '../server/providers/acp.js';
import en from '../public/js/i18n/en.js';
import zh from '../public/js/i18n/zh.js';
import ja from '../public/js/i18n/ja.js';

const sec = (iso) => Math.floor(Date.parse(iso) / 1000);
const okOut = (groups) => JSON.stringify({ conversation_id: '', status: 'SUCCESS', response: '', command: { name: 'usage', data: { groups } } });
const GROUPS = [
  { name: 'Gemini Models', buckets: [
    { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.992328941822052, reset_time: '2026-12-14T20:17:47Z' },
    { id: 'gemini-5h', window: 'five_hour', remaining_fraction: 1, reset_time: '2026-12-14T08:01:18Z' },
  ] },
  { name: 'Claude and GPT models', buckets: [
    { id: 'claude-gpt-weekly', window: 'weekly', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
    { id: 'claude-gpt-5h', window: 'five_hour', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
  ] },
];

test('parseAgyUsage: 성공·로그인 안 됨·옛 버전·API 키·알 수 없음·엉뚱한 출력', () => {
  const ok = parseAgyUsage({ code: 0, out: okOut(GROUPS), err: '' });
  assert.equal(ok.state, 'ok');
  assert.equal(ok.groups.length, 2);
  // 앞뒤에 다른 줄이 섞여도 JSON 을 찾는다
  assert.equal(parseAgyUsage({ code: 0, out: `note\n${okOut(GROUPS)}\n`, err: '' }).state, 'ok');
  // 종료 코드가 0 이 아니거나 status 가 SUCCESS 가 아니면 성공이 아니다
  assert.notEqual(parseAgyUsage({ code: 1, out: okOut(GROUPS), err: '' }).state, 'ok');
  assert.notEqual(parseAgyUsage({ code: 0, out: JSON.stringify({ status: 'ERROR', command: { data: { groups: [] } } }), err: '' }).state, 'ok');

  const login = parseAgyUsage({ code: 1, out: '', err: 'Error: not logged in. Run `agy` to sign in.\nmore' });
  assert.equal(login.state, 'login');
  assert.equal(login.detail, 'Error: not logged in. Run `agy` to sign in.', '첫 줄만');
  assert.equal(parseAgyUsage({ code: 0, out: JSON.stringify({ status: 'ERROR', response: 'Your session expired' }), err: '' }).state, 'login');
  assert.equal(parseAgyUsage({ code: 1, out: '', err: 'Error: unknown command "usage" for "agy"\nRun \'agy --help\' for usage.' }).state, 'old');
  assert.equal(parseAgyUsage({ code: 1, out: '', err: 'The usage command is not available when you sign in with a Gemini API key.' }).state, 'apikey');
  const garbage = parseAgyUsage({ code: 0, out: '%%% not json %%%', err: '' });
  assert.equal(garbage.state, 'unknown');
  assert.equal(garbage.detail, '%%% not json %%%');
  assert.equal(parseAgyUsage({ code: 0, out: '"SUCCESS"', err: '' }).state, 'unknown', 'JSON 이지만 객체가 아님');
  assert.equal(parseAgyUsage({}).state, 'unknown');

  // 알림에 넣는 첫 줄: 120자로 자르고 메일·경로·토큰처럼 보이는 덩어리는 가린다
  const mail = ['someone', 'example.com'].join('@');
  const masked = parseAgyUsage({ code: 1, out: '', err: `boom ${mail} /opt/x/y token ya29.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 end` }).detail;
  assert.ok(!masked.includes(mail) && !masked.includes('/opt/x') && !masked.includes('AbCdEf'), masked);
  assert.match(masked, /^boom … … token … end$/);
  // 드라이브 경로는 따옴표·': '·')'·줄 끝까지 통째로(경로 안 띄어쓰기도)
  const drive = parseAgyUsage({ code: 1, out: '', err: 'open C:\\tmp\\secret dir\\agy.exe: access denied' }).detail;
  assert.equal(drive, 'open …: access denied');
  assert.equal(parseAgyUsage({ code: 1, out: '', err: 'failed (\\\\server\\share\\some one\\x.json) again' }).detail, 'failed (…) again');
  assert.ok(parseAgyUsage({ code: 1, out: '', err: `x${' word'.repeat(60)}` }).detail.length <= 121);
});

// 지어낸 사용자(띄어쓰기 있는 이름)의 홈 폴더. 조각을 이어 만든다(저장소 위생 검사가 글자 그대로 쓴 사용자 폴더 경로를 막는다)
const FAKE_WIN_HOME = ['C:', 'Users', 'Jane Doe'].join('\\');
const FAKE_MAC_HOME = ['', 'Users', 'Jane Doe'].join('/');

test('parseAgyUsage: 네트워크·TLS·인증 파일 오류는 로그인 안 됨이 아니라 알 수 없음(사용 가능). 분명한 로그인 문구만 login', () => {
  const unknown = [
    'Error: Get "https://example.invalid/v1": tls: failed to verify certificate: x509: certificate signed by unknown authority (authentication handshake failed)',
    `Error: open ${FAKE_WIN_HOME}\\.gemini\\oauth_creds.json: access denied`,
    'Error: dial tcp: lookup example.invalid: no such host',
    'Error: context deadline exceeded (Client.Timeout exceeded while awaiting headers)',
    'Error: request timed out',
    'Error: read tcp 10.0.0.2:5000: ECONNRESET',
    'Error: getaddrinfo ENOTFOUND example.invalid',
    'Error: proxyconnect tcp: connection refused',
    'Error: network is unreachable — please sign in again later', // 네트워크 낱말이 먼저
    'Error: invalid credentials file',
    'Error: auth token refresh failed',
  ];
  for (const err of unknown) assert.equal(parseAgyUsage({ code: 1, out: '', err }).state, 'unknown', err);
  const login = [
    'Error: not logged in. Run `agy` to sign in.',
    'You are not signed in',
    'Login required',
    'sign-in is required'.replace('-', ' '),
    'Please log in with your Google account',
    'Please sign in first',
    'rpc error: code = Unauthenticated desc = request had invalid authentication credentials',
    'Your session has expired',
    'login expired',
  ];
  for (const err of login) assert.equal(parseAgyUsage({ code: 1, out: '', err }).state, 'login', err);
});

test('briefLine 가리기: 띄어쓰기가 든 사용자 이름·이 PC 의 홈 폴더가 조금도 남지 않는다', () => {
  const detail = (err) => parseAgyUsage({ code: 1, out: '', err }).detail;
  // 지어낸 이름(띄어쓰기 포함)
  const d1 = detail(`Error: open ${FAKE_WIN_HOME}\\.gemini\\oauth_creds.json: access denied`);
  assert.equal(d1, 'Error: open …: access denied');
  assert.ok(!/Jane|Doe/.test(d1), d1);
  assert.ok(!/Jane|Doe/.test(detail(`Error: open ${FAKE_MAC_HOME}/.gemini/oauth_creds.json: access denied`)));
  assert.ok(!/Jane|Doe/.test(detail('Error: open "/home/Jane Doe/.gemini/x.json"')));
  // 이 PC 의 홈 폴더로 만든 경로(역슬래시·슬래시 꼴, 대소문자 바꿈). 실제 이름은 단정하지 않고 결과에 안 남는지만 본다
  const home = os.homedir();
  const user = (() => { try { return os.userInfo().username; } catch { return ''; } })();
  const leaf = path.basename(home);
  for (const h of [home, home.replace(/\\/g, '/'), home.toUpperCase()]) {
    const d = detail(`Error: open ${h}${path.sep}.gemini${path.sep}oauth_creds.json: access denied`);
    if (leaf.length >= 3) assert.ok(!d.toLowerCase().includes(leaf.toLowerCase()), d);
    if (user.length >= 3) assert.ok(!d.toLowerCase().includes(user.toLowerCase()), d);
    assert.match(d, /access denied$/);
  }
  if (user.length >= 3) assert.ok(!detail(`Error: user ${user} has no profile`).includes(user), '사용자 이름만 나와도 가린다');
});

test('parseAgyVersion·versionAtLeast: 1.5.22 이상만', () => {
  assert.deepEqual(parseAgyVersion('agy version 1.5.24\n'), [1, 5, 24]);
  assert.deepEqual(parseAgyVersion('Antigravity CLI v2.0.1 (abc)'), [2, 0, 1]);
  assert.equal(parseAgyVersion('agy (dev build)'), null);
  assert.equal(parseAgyVersion(''), null);
  assert.equal(versionAtLeast([1, 5, 22]), true);
  assert.equal(versionAtLeast([1, 5, 21]), false);
  assert.equal(versionAtLeast([1, 4, 99]), false);
  assert.equal(versionAtLeast([1, 10, 0]), true);
  assert.equal(versionAtLeast([2, 0, 0]), true);
  assert.equal(versionAtLeast(null), false);
});

test('로그인 안내 원문 키는 세 언어 사전에 다 있다(탐지 결과에 원문으로 두고 보낼 때 번역한다)', () => {
  for (const k of [AGY_LOGIN_HINT, AGY_MANUAL_HINT]) for (const [lang, d] of Object.entries({ en, zh, ja })) assert.ok(typeof d[k] === 'string' && d[k].trim(), `${lang}: ${k}`);
});

test('agyLimits: Gemini 묶음 → antigravity, Claude·GPT 묶음은 쓴 적이 있을 때만 antigravity-cg. pct 는 쓴 %, resetsAt 은 초', () => {
  const lim = agyLimits(GROUPS, 123);
  assert.deepEqual(lim, [{ provider: 'antigravity', observedAt: 123, display: true, windows: {
    seven_day: { pct: 1, resetsAt: sec('2026-12-14T20:17:47Z') },
    five_hour: { pct: 0, resetsAt: sec('2026-12-14T08:01:18Z') },
  } }]);
  // 창 이름은 id 끝 또는 window 값으로(잘린 window 값·다른 id 도 받아 준다). 1970 초기화 시각은 resetsAt 없이
  const used = agyLimits([
    { name: 'Gemini Models', buckets: [{ id: 'a', window: 'weekly', remaining_fraction: 0.4, reset_time: '1970-01-01T00:00:00Z' }, { id: 'b', window: 'Five h', remaining_fraction: 0.1, reset_time: 'bad' }] },
    { name: 'Claude and GPT models', buckets: [{ id: 'x-weekly', remaining_fraction: 0.5, reset_time: '2026-12-18T00:00:00Z' }, { id: 'x-5h', window: '…', remaining_fraction: 0.25, reset_time: '1970-01-01T00:00:00Z' }] },
  ], 1);
  assert.deepEqual(used.map((l) => [l.provider, l.windows]), [
    ['antigravity', { seven_day: { pct: 60 }, five_hour: { pct: 90 } }],
    ['antigravity-cg', { seven_day: { pct: 50, resetsAt: sec('2026-12-18T00:00:00Z') }, five_hour: { pct: 75 } }],
  ]);
  assert.deepEqual(agyLimits(null), []);
  assert.deepEqual(agyLimits([{ name: 'Other', buckets: GROUPS[0].buckets }, { name: 'Gemini', buckets: [{ id: 'q', remaining_fraction: 'x' }] }]), [], '모르는 묶음·못 읽는 값은 뺀다');
});

let t;
before(async () => { t = await startTestApp(); });

test('시험 앱은 한도 다시 읽기 1분 타이머를 켜지 않는다(켜는 시험만 켠다)', () => {
  assert.equal(t.app.limitWatch.timer, null);
});
after(async () => { delete process.env.FAKE_AGY_MODE; await t?.close(); });

const AGY = { id: 'antigravity', name: 'Antigravity CLI', command: 'agy', args: 'acp' };
const FAKE = { id: 'fake', name: '가짜 ACP', command: 'fake-acp', args: '' };
const agyCalls = () => t.fakeLog().filter((l) => l.cli === 'agy');
// ACP 에이전트 목록을 바꾸고, 바뀐 목록으로 서버가 스스로 다시 탐지한 것(providers 알림)까지 기다린다(뒤늦은 탐지가 다음 확인을 덮지 않게)
async function setAgents(list) {
  const n = t.events.length;
  const r = await t.api('PUT', '/api/settings', { acpAgents: list });
  assert.equal(r.status, 200, r.text);
  await waitFor(() => t.events.slice(n).some((e) => e.type === 'providers'), { what: 'ACP 다시 탐지' });
}
const refresh = async () => { const r = await t.api('POST', '/api/providers/acp/refresh'); assert.equal(r.status, 200, r.text); return r.json; };
const limits = () => t.app.store.usage.limits;

test('로그인된 agy: 사용 가능, 로그인 단추, 한도는 antigravity 로만(Claude·GPT 는 안 써서 없음, acp 없음). 탐지 결과에 한도를 싣지 않는다', async () => {
  process.env.FAKE_AGY_MODE = 'ok';
  const from = agyCalls().length;
  await setAgents([AGY]);
  const p = await refresh();
  assert.equal(p.installed, true);
  assert.equal(p.loggedIn, true);
  assert.equal(p.note, '');
  assert.equal(p.account, 'Antigravity CLI');
  assert.equal(p.login?.command, 'agy');
  assert.match(p.login.hint, /Google 계정으로 로그인/);
  assert.ok(!('limits' in p) && !('dropLimits' in p), '한도는 화면에 보내는 탐지 결과에서 뺀다');
  const listed = (await t.api('GET', '/api/providers')).json.find((x) => x.id === 'acp');
  assert.ok(!('limits' in listed) && listed.login?.command === 'agy');
  const args = agyCalls().slice(from).map((l) => l.args);
  assert.deepEqual(args.filter((a) => a[0] !== '--version'), [['usage', '--json'], ['usage', '--json']], '설정 변경 때와 다시 확인 때 한 번씩, 모델을 부르는 명령은 없음');
  assert.deepEqual(args[0], ['--version'], 'usage 보다 버전을 먼저 본다');
  assert.equal(args.filter((a) => a[0] === '--version').length, 1, '같은 실행 파일의 버전은 기억해 두고 다시 묻지 않는다');
  const lim = limits();
  assert.deepEqual(lim.antigravity.windows, { seven_day: { pct: 1, resetsAt: sec('2026-12-14T20:17:47Z') }, five_hour: { pct: 0, resetsAt: sec('2026-12-14T08:01:18Z') } });
  assert.equal(lim.antigravity.display, true);
  assert.equal(lim['antigravity-cg'], undefined);
  assert.equal(lim.acp, undefined, "'acp' 로 넣으면 다른 ACP 에이전트까지 막는다");
  assert.equal(t.app.store.usage.dayBase.antigravity, undefined, '하루 예산 기록을 남기지 않는다');
  assert.ok(t.app.store.usage.limitHist.antigravity?.seven_day, '소진 예측용 기록은 남긴다');
  const snap = (await t.api('GET', '/api/bootstrap')).json.usage;
  assert.ok(snap.limits.antigravity, '화면 사용량에 보인다');
});

test('Claude·GPT 묶음을 쓴 적이 있으면 antigravity-cg 도 넣는다', async () => {
  process.env.FAKE_AGY_MODE = 'cg-used';
  await refresh();
  assert.deepEqual(limits()['antigravity-cg'].windows, { seven_day: { pct: 50, resetsAt: sec('2026-12-18T00:00:00Z') }, five_hour: { pct: 75, resetsAt: sec('2026-12-14T10:00:00Z') } });
  assert.equal(limits().acp, undefined);
});

test('화면 표시용 한도는 다 차도 쉬는 AI 목록에 넣지 않는다', () => {
  t.app.usage.setLimits({ provider: 'antigravity', windows: { five_hour: { pct: 100, resetsAt: Math.floor(Date.now() / 1000) + 3600 } }, observedAt: Date.now(), display: true });
  assert.equal(t.app.orch.restingList().antigravity, undefined);
});

test('로그인 안 됨·옛 버전·API 키·알 수 없는 출력: 설정 카드 알림과 사용 가능 여부', async () => {
  process.env.FAKE_AGY_MODE = 'login';
  let p = await refresh();
  assert.equal(p.installed, true);
  assert.equal(p.loggedIn, false, '안티그래비티뿐이고 로그인 안 됨');
  assert.equal(p.note, 'Antigravity CLI: 로그인 필요 — 로그인 단추를 눌러 터미널에서 로그인해 줘');
  assert.equal(p.login?.command, 'agy', '로그인 단추는 그대로');

  process.env.FAKE_AGY_MODE = 'unknown-cmd';
  p = await refresh();
  assert.equal(p.loggedIn, true);
  assert.match(p.note, /^Antigravity CLI: 이 버전은 할당량을 알려 주지 않아 — Antigravity CLI를 1\.5\.22 이상으로 업데이트해 줘$/);

  process.env.FAKE_AGY_MODE = 'apikey';
  p = await refresh();
  assert.equal(p.loggedIn, true);
  assert.match(p.note, /Gemini API 키로 로그인하면 할당량을 볼 수 없어/);

  process.env.FAKE_AGY_MODE = 'garbage';
  p = await refresh();
  assert.equal(p.loggedIn, true);
  assert.equal(p.note, 'Antigravity CLI: 로그인 상태를 확인하지 못했어 (%%% not json %%%)');

  // TLS 인증서 오류: 'authentication' 낱말이 있어도 로그인 안 됨이 아니다. 30분 자동 다시 확인도 그 결과로 로그아웃으로 바꾸지 않는다
  process.env.FAKE_AGY_MODE = 'tls';
  p = await refresh();
  assert.equal(p.loggedIn, true);
  assert.match(p.note, /^Antigravity CLI: 로그인 상태를 확인하지 못했어 \(/);
  await t.app.providers.refresh('acp', { timer: true });
  assert.equal(t.app.providers.detected.acp.loggedIn, true);

  // 다른 ACP 에이전트가 함께 있으면 안티그래비티가 로그인 안 돼도 ACP 는 사용 가능, 알림은 남는다
  process.env.FAKE_AGY_MODE = 'login';
  await setAgents([AGY, FAKE]);
  p = await refresh();
  assert.equal(p.loggedIn, true);
  assert.equal(p.account, '가짜 ACP');
  assert.match(p.note, /Antigravity CLI: 로그인 필요/);
});

test('30분 자동 다시 확인(timer)은 agy 를 부르지 않고 마지막 결과를 쓴다', async () => {
  const n = agyCalls().length;
  await t.app.providers.refresh('acp', { timer: true });
  assert.equal(agyCalls().length, n, 'agy usage 를 부르지 않았다');
  assert.match(t.app.providers.detected.acp.note, /로그인 필요/, '마지막 결과(로그인 안 됨)를 그대로');
  assert.equal(t.app.providers.detected.acp.limits, undefined);
});

test('로그인 경로: 안티그래비티를 추가했을 때만 ACP 에 로그인이 있고, 그 명령도 가짜 CLI 가드를 거친다', async () => {
  process.env.FAKE_AGY_MODE = 'ok';
  await setAgents([AGY]);
  await refresh();
  const r = await t.api('POST', '/api/providers/acp/login');
  assert.equal(r.status, 400);
  assert.match(r.json?.error || r.text, /가짜 CLI만 허용된 실행\(OFFICE_CREW_FAKE_ONLY\)이라 진짜 agy 명령을 띄우지 않았어/, '탐지가 준 로그인까지 갔고 터미널은 열지 않았다');

  await setAgents([FAKE]);
  const p = await refresh();
  assert.equal(p.login, undefined, '안티그래비티가 없으면 로그인 단추 없음');
  const r2 = await t.api('POST', '/api/providers/acp/login');
  assert.equal(r2.status, 400);
  assert.match(r2.json?.error || r2.text, /로그인 대신 설정에서 API 키를 넣어줘/);
  // 안티그래비티를 빼면 남은 할당량 표시를 지운다
  assert.equal(limits().antigravity, undefined);
  assert.equal(limits()['antigravity-cg'], undefined);
  assert.equal(t.app.store.usage.limitHist.antigravity, undefined);
});

test('가짜 CLI 가드: 시험 폴더 밖의 agy 는 탐지에서도 띄우지 않는다(사용 가능으로 두고 알림만)', async () => {
  // 시험 임시 폴더 밖에 agy 를 만든다. 실행되면 표시 파일을 남긴다
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-crew-outside-agy-'));
  const mark = path.join(dir, 'ran.txt');
  try {
    fs.writeFileSync(path.join(dir, 'run.js'), `require('fs').writeFileSync(${JSON.stringify(mark)}, 'ran');\n`);
    if (process.platform === 'win32') fs.writeFileSync(path.join(dir, 'agy.cmd'), '@ECHO off\r\nnode "%~dp0\\run.js" %*\r\n');
    else { fs.writeFileSync(path.join(dir, 'agy'), '#!/bin/sh\nexec node "$(dirname "$0")/run.js" "$@"\n'); fs.chmodSync(path.join(dir, 'agy'), 0o755); }
    await setAgents([{ ...AGY, command: path.join(dir, 'agy') }]);
    const p = await refresh();
    assert.equal(fs.existsSync(mark), false, '밖의 agy 는 실행되지 않았다');
    assert.equal(p.loggedIn, true);
    assert.match(p.note, /^Antigravity CLI: 로그인 상태를 확인하지 못했어 \(가짜 CLI만 허용된 실행/);
    assert.ok(!p.note.includes(dir), '알림에 이 PC 의 경로를 넣지 않는다');
    // 전체 경로로 적은 agy(PATH 의 agy 와 다름): 로그인 단추는 터미널을 열지 않고, 그 경로의 agy 를 직접 실행하라고만 안내한다
    assert.equal(p.login?.manual, true);
    assert.equal(p.login.command, undefined, '설정의 경로를 터미널 명령으로 넘기지 않는다');
    assert.match(p.login.hint, /전체 경로로 적은 Antigravity CLI/);
    const lr = await t.api('POST', '/api/providers/acp/login');
    assert.equal(lr.status, 200, lr.text);
    assert.equal(lr.json.manual, true);
    assert.equal(lr.json.ok, false);
    assert.match(lr.json.hint, /직접 실행해 로그인/);
    assert.ok(!JSON.stringify(lr.json).includes(dir));
  } finally {
    await setAgents([FAKE]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 버전이 옛것이거나 못 읽으면 usage 를 부르지 않는다(옛 agy 는 usage 를 프롬프트로 알아듣고 모델을 돌릴 수 있다)
test('agy --version 이 1.5.22 보다 옛것이면 usage 를 한 번도 부르지 않고 업데이트 안내, 못 읽으면 알 수 없음(사용 가능)', async () => {
  process.env.FAKE_AGY_MODE = 'ok';
  const usageCalls = () => agyCalls().filter((l) => l.args[0] === 'usage').length;
  const versionCalls = () => agyCalls().filter((l) => l.args[0] === '--version').length;
  try {
    for (const [ver, check] of [
      ['1.5.21', (p) => { assert.equal(p.loggedIn, true); assert.match(p.note, /이 버전은 할당량을 알려 주지 않아 — Antigravity CLI를 1\.5\.22 이상으로 업데이트해 줘/); }],
      ['1.4.12', (p) => assert.match(p.note, /업데이트해 줘/)],
      ['garbage', (p) => { assert.equal(p.loggedIn, true); assert.equal(p.note, 'Antigravity CLI: 로그인 상태를 확인하지 못했어 (버전을 확인하지 못해 할당량을 묻지 않았어)'); }],
      ['fail', (p) => { assert.equal(p.loggedIn, true); assert.match(p.note, /^Antigravity CLI: 로그인 상태를 확인하지 못했어 \(fake agy: version failed\)$/); }],
    ]) {
      const u = usageCalls(), v = versionCalls();
      await setAgents([{ ...AGY, env: { FAKE_AGY_VERSION: ver } }]);
      const p = await refresh();
      check(p);
      assert.equal(usageCalls(), u, `${ver}: usage 를 부르지 않았다`);
      assert.ok(versionCalls() > v, `${ver}: 버전은 물었다`);
      // 사용량 창의 확인 단추(같은 확인 함수)도 usage 를 부르지 않는다
      t.app.limitWatch.lastRefresh = 0;
      const r = await t.api('POST', '/api/usage/refresh');
      assert.equal(r.json.agy, ver.startsWith('1.') ? 'old' : 'unknown');
      assert.equal(usageCalls(), u, `${ver}: 확인 단추도 usage 를 부르지 않았다`);
    }
    // 1.5.22 는 부른다
    const u = usageCalls();
    await setAgents([{ ...AGY, env: { FAKE_AGY_VERSION: '1.5.22' } }]);
    assert.equal((await refresh()).note, '');
    assert.ok(usageCalls() > u);
  } finally { await setAgents([FAKE]); }
});

test('언어를 바꾸면 로그인 안내가 바로 그 언어로(탐지를 다시 하지 않아도)', async () => {
  process.env.FAKE_AGY_MODE = 'ok';
  await setAgents([AGY]);
  try {
    t.app.store.settings.lang = 'en';
    const p = (await t.api('GET', '/api/providers')).json.find((x) => x.id === 'acp');
    assert.equal(p.login.hint, en[AGY_LOGIN_HINT]);
    assert.equal(t.app.providers.detected.acp.login.hint, AGY_LOGIN_HINT, '탐지 결과에는 원문 키');
  } finally { t.app.store.settings.lang = 'ko'; await setAgents([FAKE]); }
});

test('앱 시작 탐지(background)는 느린 agy usage 를 기다리지 않고, 끝나면 한도와 알림을 providers 알림으로 보낸다', async () => {
  process.env.FAKE_AGY_MODE = 'ok';
  t.app.usage.forget('antigravity');
  // 자동 다시 탐지 없이 목록만 바꾼다(앞선 확인 결과가 없는 새 id)
  t.app.store.settings.acpAgents = [{ id: 'agy-start', name: 'Antigravity CLI', command: 'agy', args: 'acp', env: { FAKE_AGY_DELAY: '1500' } }];
  try {
    const n = t.events.length;
    const list = await t.app.providers.refresh('acp', { background: true });
    const first = list.find((x) => x.id === 'acp');
    assert.equal(first.loggedIn, true);
    assert.equal(first.note, 'Antigravity CLI: 로그인·할당량 확인 중…', '확인을 기다리지 않고 먼저 돌려줬다');
    assert.ok(!('later' in first));
    await waitFor(() => t.events.slice(n).some((e) => e.type === 'providers' && e.data.find((x) => x.id === 'acp')?.note === ''), { what: '뒤늦은 확인 뒤 providers 알림' });
    assert.ok(t.app.store.usage.limits.antigravity?.display, '할당량이 들어갔다');
    assert.equal(t.app.providers.detected.acp.note, '');
  } finally { await setAgents([FAKE]); }
});

test('acp.detect 직접: background 면 later 를 주고, 끝난 뒤 cached 탐지는 명령을 부르지 않고 한도를 넘긴다', async () => {
  process.env.FAKE_AGY_MODE = 'ok';
  const settings = { acpAgents: [{ id: 'agy-direct', name: 'A', command: 'agy', args: 'acp' }] };
  const d = await acp.detect(settings, { background: true });
  assert.ok(d.later);
  await d.later;
  const n = agyCalls().length;
  const c = await acp.detect(settings, { cached: true });
  assert.equal(agyCalls().length, n);
  assert.equal(c.limits[0]?.provider, 'antigravity');
});
