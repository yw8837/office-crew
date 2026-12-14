// 안티그래비티 로그인 확인·할당량: 공식 `agy usage --json` 을 탐지에서만 부르고(가짜 agy, test/fake-cli/fake-agy.js),
// 결과를 로그인 상태·설정 카드 알림·사용량 표시(한도 'antigravity'·'antigravity-cg', 'acp' 로는 넣지 않음)로 옮기는지 본다. 진짜 agy 는 띄우지 않는다
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestApp, waitFor } from './helpers.js';
import { parseAgyUsage, agyLimits } from '../server/providers/acp.js';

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
  const masked = parseAgyUsage({ code: 1, out: '', err: `boom ${mail} C:\\tmp\\secret\\agy.exe /opt/x/y token ya29.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789 end` }).detail;
  assert.ok(!masked.includes(mail) && !masked.includes('secret') && !masked.includes('/opt/x') && !masked.includes('AbCdEf'), masked);
  assert.match(masked, /^boom … … … token … end$/);
  assert.ok(parseAgyUsage({ code: 1, out: '', err: `x${' word'.repeat(60)}` }).detail.length <= 121);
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
  assert.deepEqual(agyCalls().slice(from).map((l) => l.args), [['usage', '--json'], ['usage', '--json']], '설정 변경 때와 다시 확인 때 한 번씩, 모델을 부르는 명령은 없음');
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
  assert.match(p.note, /^Antigravity CLI: 이 버전은 할당량을 알려 주지 않아/);

  process.env.FAKE_AGY_MODE = 'apikey';
  p = await refresh();
  assert.equal(p.loggedIn, true);
  assert.match(p.note, /Gemini API 키로 로그인하면 할당량을 볼 수 없어/);

  process.env.FAKE_AGY_MODE = 'garbage';
  p = await refresh();
  assert.equal(p.loggedIn, true);
  assert.equal(p.note, 'Antigravity CLI: 로그인 상태를 확인하지 못했어 (%%% not json %%%)');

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
  } finally {
    await setAgents([FAKE]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
