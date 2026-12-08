// 로그인 만료·미로그인 오류에 다시 로그인하는 길을 붙이고, 그 AI 의 계정 상태를 다시 탐지한다(가짜 CLI, 실제 AI 사용량 0)
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from './helpers.js';
import { isLoginError } from '../server/failover.js';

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
  assert.match(m.error, /^Claude 로그인이 만료됐거나 로그인돼 있지 않아\. 터미널에서 `claude auth login` 을 한 뒤 다시 보내 줘\.\n원래 오류: Not logged in · Please run \/login \(session expired\)$/);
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
  assert.match(m.error, /^Codex 로그인이 만료됐거나 로그인돼 있지 않아\. 터미널에서 `codex login` 을 한 뒤 다시 보내 줘\.\n원래 오류: Your access token could not be refreshed/);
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
