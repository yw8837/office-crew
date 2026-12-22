// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 로그인 만료·미로그인 오류에 다시 로그인하는 길을 붙이고, 그 AI 의 계정 상태를 다시 탐지한다(가짜 CLI, 실제 AI 사용량 0)
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from './helpers.js';
import { isLoginError, isTransientError } from '../server/failover.js';

let t;
before(async () => { t = await startTestApp(); });
after(async () => { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } });
beforeEach(() => {
  const reg = t.app.providers;
  reg.detected = { ...reg.detected, claude: { installed: true, loggedIn: true }, codex: { installed: true, loggedIn: true } };
  reg.modelCache = {
    claude: { at: Date.now(), version: '', list: [{ id: 'opus', label: 'Opus', tier: 'top' }] },
    codex: { at: Date.now(), version: '', list: [{ id: 'gpt-6-astra', label: 'GPT-6 Astra', tier: 'top' }] },
  };
  t.app.store.settings.authMode = { claude: 'login', codex: 'login' };
  t.app.orch.detect = false;
  t.app.orch.loginChecks?.clear();
});

const newChat = async (agent) => {
  const a = (await t.api('POST', '/api/agents', { role: '분석', routing: 'manual', ...agent })).json;
  const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: a.id })).json;
  return { a, sid: s.id };
};
const say = async (sid, text) => {
  const n = t.app.store.getSession(sid).runs.length;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text });
  await t.waitFor(() => { const s = t.app.store.getSession(sid); return s.runs.length > n && (s.runs.at(-1).endedAt || s.runs.at(-1).hold); }, 10000, '실행 종료');
  return t.app.store.getSession(sid).messages.filter((m) => m.role === 'agent').at(-1);
};
const runs = (cli, pick = (l) => l.args && !['auth', 'login', '--version'].includes(l.args[0])) => t.fakeLog().filter((l) => l.cli === cli && pick(l)).length;
const checks = (cli, first) => t.fakeLog().filter((l) => l.cli === cli && l.args?.[0] === first).length;

test('isLoginError: 문서에 나온 로그인 오류는 잡고, 한도·일시 장애·이어하기 실패·평범한 401 글자는 잡지 않는다', () => {
  for (const e of [
    'Login expired · Please run /login', 'Login reached its time limit · Please run /login', 'Not logged in · Please run /login',
    'Failed to authenticate: token rejected', 'Authentication required · Sign in again to continue', 'Invalid API key · Please run /login',
    'OAuth token revoked', 'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired."}}',
    'API Error: 401 Invalid authentication credentials', 'Claude login not accepted · Run /login, then try again', 'Could not resolve authentication method',
    'Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.', 'Error: 401 Unauthorized',
  ]) assert.equal(isLoginError(e), true, e);
  for (const e of [
    '', 'Claude AI usage limit reached', "You've hit your usage limit. Upgrade to Pro or try again later.", 'Usage limit reached. Try again in 2 hours.',
    'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', 'No conversation found with session ID: abc', 'Session limit reached',
    '가짜 실패', '메모는 401자까지만', 'Claude AI usage limit reached · please log in again',
  ]) assert.equal(isLoginError(e), false, e);
});

test('stderr 끝줄에서 온 오류는 CLI 가 직접 찍는 로그인 문구에만 걸고, 커넥터가 찍은 401·토큰 만료 줄은 로그인 만료로 보지 않는다(일시 장애 판정도 같은 표시로)', () => {
  for (const e of ['Login expired · Please run /login', 'Not logged in · Please run /login',
    'Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.']) assert.equal(isLoginError(e, { stderr: true }), true, e);
  for (const e of ['[mcp:fake-connector] 401 Unauthorized: token has expired 가짜 stderr 실패', 'Error: 401 Unauthorized', 'OAuth token has expired',
    'Failed to authenticate: token rejected', 'Claude AI usage limit reached · please run /login']) assert.equal(isLoginError(e, { stderr: true }), false, e);
  // 같은 글이 CLI 의 결과 이벤트에서 왔으면 지금처럼 로그인 만료로 본다
  assert.equal(isLoginError('[mcp:fake-connector] 401 Unauthorized: token has expired'), true);
  const net = '[mcp:fake-connector] 401 Unauthorized: token has expired Error: read ECONNRESET';
  assert.equal(isTransientError(net, { stderr: true }), true, 'stderr 에서 왔으면 일시 장애');
  assert.equal(isTransientError(net), false, '결과 이벤트에서 왔으면 로그인 만료라 일시 장애가 아니다');
  assert.equal(isTransientError('Not logged in · Please run /login ECONNRESET', { stderr: true }), false, 'CLI 의 로그인 문구가 있으면 일시 장애가 아니다');
});

test('Claude: 커넥터가 stderr 에 401·토큰 만료를 찍고 CLI 는 이어 갈 대화를 못 찾아 죽으면, 로그인 안내 없이 지금처럼 새 대화로 다시 돌리고 계정 상태도 다시 탐지하지 않는다', async () => {
  t.app.orch.detect = true;
  const { a, sid } = await newChat({ name: 'stderr401', provider: 'claude', model: 'opus' });
  await say(sid, '첫 질문');
  const id1 = t.app.store.getSession(sid).providerSessions[a.id];
  assert.ok(id1);
  const before = runs('claude');
  const auth = checks('claude', 'auth');
  const m = await say(sid, 'STDERRAUTH 두 번째');
  assert.equal(m.status, 'done', m.error);
  assert.equal(runs('claude'), before + 2, '이어 가기 실패 뒤 새 대화로 한 번 더');
  assert.notEqual(t.app.store.getSession(sid).providerSessions[a.id], id1, '새 대화 id');
  assert.equal(checks('claude', 'auth'), auth, '계정 상태를 다시 탐지하지 않는다');
  assert.equal(t.app.providers.detected.claude.loggedIn, true);
});

test('Codex: 커넥터가 stderr 에 401·토큰 만료를 찍고 다른 까닭으로 죽으면 원문 그대로(로그인 안내·다시 탐지 없음)', async () => {
  t.app.orch.detect = true;
  const { sid } = await newChat({ name: 'stderr코덱스', provider: 'codex', model: 'gpt-6-astra' });
  // 가짜 codex 의 login status 는 기록을 남기지 않아서, 다시 탐지했는지는 탐지 함수를 불렀는지로 본다
  const reg = t.app.providers;
  const refresh = reg.refresh;
  const asked = [];
  reg.refresh = (...a) => { asked.push(a[0]); return refresh.apply(reg, a); };
  try {
    const m = await say(sid, 'CODEXSTDERR');
    assert.equal(m.status, 'error');
    assert.equal(m.error, '[mcp:fake-connector] 401 Unauthorized: token has expired Error: 가짜 codex stderr 실패');
    assert.equal(m.errorFrom, 'stderr');
    // 같은 앱에서 진짜 로그인 만료(오류 이벤트)는 지금처럼 다시 탐지한다(탐지 함수를 바꿔 끼운 게 동작하는지 같이 본다)
    const m2 = await say((await newChat({ name: 'stderr코덱스2', provider: 'codex', model: 'gpt-6-astra' })).sid, 'CODEXLOGIN');
    assert.match(m2.error, /codex login/);
    assert.deepEqual(asked, ['codex'], 'stderr 오류로는 다시 탐지하지 않고, 로그인 만료 오류로만');
  } finally { reg.refresh = refresh; }
});

test('Claude: 로그인 만료 오류면 원문 앞에 `claude auth login` 안내를 붙이고, 대화 id 를 버리지 않고, 계정 상태를 다시 탐지한다(30초 안에는 한 번만)', async () => {
  t.app.orch.detect = true;
  const { a, sid } = await newChat({ name: '로그인만료', provider: 'claude', model: 'opus' });
  await say(sid, '첫 질문');
  const id1 = t.app.store.getSession(sid).providerSessions[a.id];
  assert.ok(id1);
  const before = runs('claude');
  // "session" 이 든 문구여도 이어하기 실패로 보고 새 대화로 다시 돌리지 않는다
  const m = await say(sid, 'LOGINEXPIRED LOGINSESSION 두 번째');
  assert.equal(m.status, 'error');
  assert.match(m.error, /^Claude 로그인이 만료됐거나 로그인돼 있지 않아\. 설정 → AI 계정·로그인에서 Claude 줄의 로그인을 눌러 다시 로그인한 뒤 다시 보내 줘\(터미널에서 직접 하려면 `claude auth login`\)\.\n원래 오류: Not logged in · Please run \/login \(session expired\)$/);
  assert.equal(runs('claude'), before + 1, 'Claude 실행 1번뿐(새 대화로 다시 돌리지 않음)');
  assert.equal(t.app.store.getSession(sid).providerSessions[a.id], id1, '원래 대화 id 유지');
  await t.waitFor(() => t.app.providers.detected.claude?.loggedIn === false, 10000, '다시 탐지해 로그아웃으로');
  await t.waitFor(() => t.events.some((e) => e.type === 'providers' && e.data.find?.((p) => p.id === 'claude')?.loggedIn === false), 5000, '화면에 알림');
  assert.equal(checks('claude', 'auth'), 1);
  // 30초 안에 또 나면 안내는 붙지만 탐지는 다시 하지 않는다(오류 뒤에는 실행이 사용자 선택을 기다리므로 새 세션에서)
  t.app.providers.detected.claude = { installed: true, loggedIn: true };
  const m2 = await say((await newChat({ name: '로그인만료2', provider: 'claude', model: 'opus' })).sid, 'LOGINEXPIRED 세 번째');
  assert.match(m2.error, /claude auth login[\s\S]*원래 오류: Login expired · Please run \/login$/);
  assert.equal(checks('claude', 'auth'), 1, '30초 안에는 다시 탐지하지 않음');
});

test('API 키 방식·탐지를 끈 앱: 안내는 API 키 방식에선 붙이지 않고, 탐지를 끈 앱(시험)은 다시 탐지하지 않는다', async () => {
  const { sid } = await newChat({ name: '키방식', provider: 'claude', model: 'opus' });
  t.app.store.settings.authMode = { claude: 'apikey', codex: 'login' };
  const m = await say(sid, 'LOGINEXPIRED');
  assert.equal(m.error, 'Login expired · Please run /login', 'API 키 방식이면 원문 그대로');
  t.app.store.settings.authMode = { claude: 'login', codex: 'login' };
  const auth = checks('claude', 'auth');
  const m2 = await say((await newChat({ name: '키방식2', provider: 'claude', model: 'opus' })).sid, 'LOGINEXPIRED 다시');
  assert.match(m2.error, /claude auth login/);
  assert.equal(checks('claude', 'auth'), auth, 'detect:false 면 탐지 안 함');
  assert.equal(t.app.providers.detected.claude.loggedIn, true);
});

test('Codex: 기본 계정은 `codex login` 안내, 추가 계정은 설정의 그 계정 줄 로그인 안내. 그 계정만 다시 탐지한다', async () => {
  t.app.orch.detect = true;
  const { sid } = await newChat({ name: '코덱스', provider: 'codex', model: 'gpt-6-astra' });
  const m = await say(sid, 'CODEXLOGIN');
  assert.equal(m.status, 'error');
  assert.match(m.error, /^Codex 로그인이 만료됐거나 로그인돼 있지 않아\. 설정 → AI 계정·로그인에서 Codex 줄의 로그인을 눌러 다시 로그인한 뒤 다시 보내 줘\(터미널에서 직접 하려면 `codex login`\)\.\n원래 오류: Your access token could not be refreshed/);
  await t.waitFor(() => t.app.providers.detected.codex?.loggedIn === false, 10000, '기본 Codex 다시 탐지');

  const acc = await t.api('POST', '/api/accounts/codex', { name: '회사', copyConfig: false });
  assert.equal(acc.status, 200, JSON.stringify(acc.json));
  const pid = acc.json.providerId;
  t.app.providers.detected[pid] = { installed: true, loggedIn: true };
  t.app.providers.detected.codex = { installed: true, loggedIn: true };
  const { sid: sid2 } = await newChat({ name: '코덱스회사', provider: pid, model: 'gpt-6-astra' });
  const m2 = await say(sid2, 'CODEXLOGIN 추가 계정');
  assert.match(m2.error, /^Codex 계정 "회사"의 로그인이 만료됐거나 로그인돼 있지 않아\. 설정 → AI 계정·로그인에서 그 계정 줄의 로그인을 누른 뒤 다시 보내 줘\.\n원래 오류: /);
  await t.waitFor(() => t.app.providers.detected[pid]?.loggedIn === false, 10000, '추가 계정 다시 탐지');
  assert.equal(t.app.providers.detected.codex.loggedIn, true, '기본 계정은 건드리지 않음');
});
