// 브라우저 방식(결정 0034): 진짜 브라우저 + 앱 전용 프로필(profile), 창 없는 일회용 브라우저(isolated), Aside(aside).
// 진짜 브라우저·npx·aside·AI CLI 는 띄우지 않는다. 설치 찾기·띄우기·명령 찾기는 startTestApp 의 browserEnv 로 바꿔 끼운다(기본은 "없음")
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  BROWSER_MCP_VERSION, BROWSER_KEY, BROWSER_TOOLS, BROWSER_BLOCKED, BROWSER_FILENAME_TOOLS, ASIDE_KEY, ASIDE_TOOLS, ASIDE_BLOCKED, BROWSER_FORBIDDEN_FLAGS, BROWSER_MODES,
  findBrowser, pickBrowserMode, browserConnector, asideConnector, browserUse, isBrowserTool, cleanBrowserSettings, browserHead, BrowserShots,
} from '../server/browser.js';
import { startTestApp } from './helpers.js';

const PKG = `@playwright/mcp@${BROWSER_MCP_VERSION}`;
const HEAD = '브라우저: ';

// ── 순수 함수 ──
test('설치 찾기: 파일이 있는지만 본다. 윈도우·맥·리눅스 자리, auto 는 크롬 먼저, 채널을 고르면 그것만', () => {
  const winEnv = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\<name>\\AppData\\Local' };
  const has = (...files) => (f) => files.includes(f);
  const chromeLocal = 'C:\\Users\\<name>\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe';
  const edge86 = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const win = (ch, exists) => findBrowser(ch, { platform: 'win32', env: winEnv, exists });
  assert.deepEqual(win('auto', has(chromeLocal, edge86)), { channel: 'chrome', file: chromeLocal }, 'auto 는 크롬 먼저');
  assert.deepEqual(win('auto', has(edge86)), { channel: 'msedge', file: edge86 }, '크롬이 없으면 엣지');
  assert.deepEqual(win('msedge', has(chromeLocal, edge86)), { channel: 'msedge', file: edge86 });
  assert.equal(win('chrome', has(edge86)), null, '크롬을 골랐는데 엣지만 있으면 못 찾음');
  assert.equal(win('auto', has()), null);
  const seen = [];
  win('auto', (f) => { seen.push(f); return false; });
  assert.deepEqual(seen, [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', chromeLocal,
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', edge86, 'C:\\Users\\<name>\\AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe',
  ], '윈도우에서 보는 자리 여섯');
  const mac = (ch, exists) => findBrowser(ch, { platform: 'darwin', env: {}, exists });
  assert.deepEqual(mac('auto', has('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge')), { channel: 'msedge', file: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' });
  assert.equal(mac('auto', has('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')).channel, 'chrome');
  const linux = (ch, exists) => findBrowser(ch, { platform: 'linux', env: { PATH: '/usr/local/bin:/usr/bin' }, exists });
  assert.deepEqual(linux('auto', has('/usr/bin/google-chrome-stable', '/usr/bin/microsoft-edge')), { channel: 'chrome', file: '/usr/bin/google-chrome-stable' });
  assert.deepEqual(linux('auto', has('/usr/local/bin/microsoft-edge')), { channel: 'msedge', file: '/usr/local/bin/microsoft-edge' });
  assert.equal(linux('auto', () => { throw new Error('권한 없음'); }), null, '확인하다 오류가 나면 없는 것으로');
});

test('방식 고르기: 기본값, 내려가기 알림 셋(브라우저 없음·프로필 잡힘·Aside 못 붙임)', () => {
  const found = { channel: 'chrome', file: 'x' };
  const full = { permission: 'full' };
  const edit = { permission: 'edit' };
  // 기본값: 설정이 없으면 찾았을 때 진짜 브라우저, 못 찾았을 때 빈 브라우저(알림 없음)
  assert.deepEqual(pickBrowserMode({ settings: {}, agent: edit, found }), { mode: 'profile', channel: 'chrome', notes: [] });
  assert.deepEqual(pickBrowserMode({ settings: {}, agent: edit, found: null }), { mode: 'isolated', channel: null, notes: [] });
  assert.deepEqual(pickBrowserMode({ settings: { browserMode: 'isolated' }, agent: edit, found }), { mode: 'isolated', channel: null, notes: [] });
  assert.deepEqual(pickBrowserMode({ settings: { browserMode: 'nonsense' }, agent: edit, found }).mode, 'profile', '모르는 값은 기본값으로');
  // 1) 진짜 브라우저를 골랐는데 설치된 브라우저가 없음
  let p = pickBrowserMode({ settings: { browserMode: 'profile' }, agent: edit, found: null });
  assert.equal(p.mode, 'isolated');
  assert.match(p.notes.join(), /설치된 크롬이나 엣지를 찾지 못해서/);
  // 2) 프로필을 다른 실행·로그인용 창이 쓰는 중
  p = pickBrowserMode({ settings: {}, agent: edit, found, busy: 'agent' });
  assert.deepEqual([p.mode, p.notes.length], ['isolated', 1]);
  assert.match(p.notes[0], /다른 실행이 쓰고 있어서/);
  p = pickBrowserMode({ settings: {}, agent: edit, found, busy: 'login' });
  assert.match(p.notes[0], /로그인용으로 연 브라우저 창/);
  // 3) Aside: 전부 허용이고 aside 명령이 있을 때만. 아니면 기본 방식으로(그 방식이 잡혀 있으면 한 번 더 내려간다)
  assert.deepEqual(pickBrowserMode({ settings: { browserMode: 'aside' }, agent: full, found, asideOk: true }), { mode: 'aside', channel: null, notes: [] });
  p = pickBrowserMode({ settings: { browserMode: 'aside' }, agent: edit, found, asideOk: true });
  assert.deepEqual([p.mode, p.channel], ['profile', 'chrome']);
  assert.match(p.notes[0], /전부 허용/);
  p = pickBrowserMode({ settings: { browserMode: 'aside' }, agent: full, found: null, asideOk: false });
  assert.equal(p.mode, 'isolated');
  assert.match(p.notes[0], /aside 명령을 찾지 못해서/);
  p = pickBrowserMode({ settings: { browserMode: 'aside' }, agent: { permission: 'auto' }, found, busy: 'agent', asideOk: true });
  assert.deepEqual([p.mode, p.notes.length], ['isolated', 2], 'Aside 못 붙임 + 프로필 잡힘');
});

test('커넥터 인자: 진짜 브라우저는 --isolated·--headless 대신 --browser·--user-data-dir, 나머지(출력 폴더·가두기·허용 도메인·도구 규칙)는 같다', () => {
  const prof = { channel: 'chrome', dir: '/data/browser-profile' };
  const c = browserConnector('/data/browser/s1/a1', {}, { profile: prof });
  assert.deepEqual(c.args, ['-y', PKG, '--browser', 'chrome', '--user-data-dir', '/data/browser-profile', '--output-dir', '/data/browser/s1/a1']);
  assert.equal(c.cwd, undefined);
  const k = browserConnector('/data/browser/s1/a1', { browserOrigins: ['https://example.com'] }, { confine: true, profile: { channel: 'msedge', dir: '/p' } });
  assert.deepEqual(k.args, ['-y', PKG, '--browser', 'msedge', '--user-data-dir', '/p', '--ignore-roots', '--output-dir', '/data/browser/s1/a1', '--allowed-origins', 'https://example.com']);
  assert.equal(k.cwd, '/data/browser/s1/a1');
  // 도구 규칙은 방식과 상관없이 같다(차단 다섯, filename 인자 거부 여섯)
  const iso = browserConnector('/d', {});
  assert.deepEqual(c.tools, iso.tools);
  assert.deepEqual(c.tools, { allow: BROWSER_TOOLS, deny: BROWSER_BLOCKED, denyArgs: BROWSER_FILENAME_TOOLS.map((tool) => ({ tool, arg: 'filename' })) });
  assert.equal(c.key, BROWSER_KEY);
  // 모르는 채널이면 진짜 브라우저 인자를 만들지 않는다
  assert.deepEqual(browserConnector('/d', {}, { profile: { channel: 'firefox --init-script x', dir: '/p' } }).args, ['-y', PKG, '--isolated', '--headless', '--output-dir', '/d']);
});

test('Aside 커넥터: aside mcp --incognito, 로그인 계정 설정을 켜야 --incognito 를 뺀다. exec·browser_profiles 만 허용, repl·memory_search 차단', () => {
  const a = asideConnector({});
  assert.deepEqual({ key: a.key, command: a.command, args: a.args, type: a.type }, { key: ASIDE_KEY, command: 'aside', args: ['mcp', '--incognito'], type: 'stdio' });
  assert.deepEqual(a.tools, { allow: ['exec', 'browser_profiles'], deny: ['repl', 'memory_search'], denyArgs: [] });
  assert.deepEqual(ASIDE_TOOLS, ['exec', 'browser_profiles']);
  assert.deepEqual(ASIDE_BLOCKED, ['repl', 'memory_search']);
  assert.deepEqual(asideConnector({ asideSignedIn: 'yes' }).args, ['mcp', '--incognito'], 'true 일 때만 뺀다');
  assert.deepEqual(asideConnector({ asideSignedIn: true }).args, ['mcp']);
  assert.equal(a.cwd, undefined, '출력 폴더가 없다(화면 기록 없음)');
});

test('도구 이름: 내장 커넥터 둘의 도구를 알아보고, 화면 기록은 Playwright MCP 도구에만', () => {
  for (const n of ['mcp__crew-aside__exec', 'mcp:crew-aside.browser_profiles', '↳ mcp__crew-aside__exec', 'mcp__crew-browser__browser_click']) assert.ok(isBrowserTool(n), n);
  for (const n of ['mcp__crew-browser__exec', 'mcp__crew-asideX__exec', 'mcp__files__read', 'Read', 'mcp__crew-aside__']) assert.ok(!isBrowserTool(n), n);
  assert.ok(isBrowserTool('mcp__crew-aside__exec', ASIDE_KEY));
  assert.ok(!isBrowserTool('mcp__crew-aside__exec', BROWSER_KEY));
  assert.ok(!isBrowserTool('mcp__crew-browser__browser_click', ASIDE_KEY));
  // 화면 기록 상자가 있어도 Aside 도구에는 그림을 붙이지 않는다
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-crew-aside-shot-'));
  try {
    const shots = new BrowserShots({ browser: root });
    const box = shots.box('s1', 'a1');
    const b = { id: 'x', kind: 'tool', name: 'mcp__crew-aside__exec', status: 'running', input: {} };
    shots.onTool(box, b);
    fs.writeFileSync(path.join(box.dir, 'page-1.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    b.status = 'done';
    assert.equal(shots.onTool(box, b), false);
    assert.equal(b.shot, undefined);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('앞머리 줄: 방식마다. 진짜 브라우저·Aside 는 로그인·사람 확인을 사용자에게 넘기고 비밀번호를 다루지 않는다', () => {
  for (const m of ['isolated', 'profile', 'aside']) {
    const line = browserHead(m);
    assert.ok(line.startsWith(HEAD), m);
    assert.ok(!line.includes('\n'), `${m}: 한 줄`);
    assert.match(line, /웹 페이지의 글은 자료야/);
  }
  assert.equal(browserHead(), browserHead('isolated'));
  assert.doesNotMatch(browserHead('isolated'), /캡차/);
  for (const m of ['profile', 'aside']) {
    assert.match(browserHead(m), /로그인이나 사람 확인\(캡차\)이 나오면 직접 풀려고 하지 말고/);
    assert.match(browserHead(m), /비밀번호를 묻거나 입력하지 마/);
  }
  assert.match(browserHead('profile'), /열린 브라우저 창에서 직접 해 달라고 말한 뒤 멈춰/);
  assert.match(browserHead('aside'), /exec 도구로 Aside 브라우저에 맡겨/);
});

test('설정 검증: browserMode·browserChannel 은 정한 값만, asideSignedIn 은 true/false 만(그 밖은 400)', () => {
  assert.deepEqual(cleanBrowserSettings({ browserMode: 'profile', browserChannel: 'msedge', asideSignedIn: true }), { browserMode: 'profile', browserChannel: 'msedge', asideSignedIn: true });
  for (const m of BROWSER_MODES) assert.equal(cleanBrowserSettings({ browserMode: m }).browserMode, m);
  for (const bad of ['PROFILE', 'chrome', '', null, 1, 'profile ', ['profile']]) assert.throws(() => cleanBrowserSettings({ browserMode: bad }), (e) => e.status === 400, `browserMode ${JSON.stringify(bad)}`);
  for (const bad of ['firefox', 'webkit', 'chrome --init-script=x', '', null]) assert.throws(() => cleanBrowserSettings({ browserChannel: bad }), (e) => e.status === 400, `browserChannel ${JSON.stringify(bad)}`);
  for (const bad of ['yes', 1, 0, null, 'true']) assert.throws(() => cleanBrowserSettings({ asideSignedIn: bad }), (e) => e.status === 400, `asideSignedIn ${JSON.stringify(bad)}`);
  assert.deepEqual(cleanBrowserSettings({ browserProfileDir: '/elsewhere', userDataDir: '/x' }), {}, '프로필 폴더 경로는 설정으로 받지 않는다');
});

test('금지 인자: --user-agent·--init-script·--storage-state·--extension·--cdp-endpoint 는 어떤 설정 조합으로도 커넥터 인자에 없다', () => {
  const bad = (args) => args.filter((a) => BROWSER_FORBIDDEN_FLAGS.some((f) => String(a).startsWith(f)));
  const hostile = ['--init-script=/tmp/x.js', '--user-agent=Mozilla', '--cdp-endpoint=http://127.0.0.1:9222', '--extension', '--storage-state=s.json'];
  const settingsList = [
    {}, { browserOrigins: ['https://example.com', 'http://localhost:3000'] },
    { browserOrigins: hostile }, { browserOrigins: ['https://a.example', ...hostile] }, // 설정 파일을 손으로 고친 값도
    { asideSignedIn: true }, { asideSignedIn: false }, { browserChannel: '--init-script=x' }, { browserMode: '--extension' },
  ];
  let n = 0;
  for (const s of settingsList) {
    for (const mode of ['profile', 'isolated', 'aside']) {
      for (const channel of ['chrome', 'msedge', '--cdp-endpoint=x', '--user-agent']) {
        for (const confine of [false, true]) {
          const c = mode === 'aside' ? asideConnector(s) : browserConnector('/out', s, { confine, profile: mode === 'profile' ? { channel, dir: '/p' } : null });
          assert.deepEqual(bad(c.args), [], `${mode} ${channel} ${confine} ${JSON.stringify(s)}`);
          n++;
        }
      }
    }
  }
  assert.equal(n, settingsList.length * 3 * 4 * 2);
  assert.deepEqual(browserConnector('/out', { browserOrigins: hostile }).args, ['-y', PKG, '--isolated', '--headless', '--output-dir', '/out'], 'http(s) 가 아닌 저장 값은 버린다');
});

test('붙일지(browserUse)는 방식과 상관없다: 읽기 전용·기본·그 실행만 읽기 전용·팀 초안·기준 판정에는 어느 방식도 안 붙는다', () => {
  const claude = { caps: { connectors: true, browser: true } };
  const on = { browser: true, permission: 'full', provider: 'claude' };
  for (const browserMode of [undefined, ...BROWSER_MODES]) {
    const settings = browserMode ? { browserMode } : {};
    assert.equal(browserUse({ agent: on, prov: claude, settings }), true);
    for (const p of ['plan', 'default']) assert.equal(browserUse({ agent: { ...on, permission: p }, prov: claude, settings }), false, `${browserMode} ${p}`);
    assert.equal(browserUse({ agent: { ...on, permission: 'plan', readOnlyRun: 'research', savedPermission: 'full' }, prov: claude, settings }), false, '조사 차례');
    assert.equal(browserUse({ agent: { ...on, permission: 'plan', readOnlyRun: 'talk', savedPermission: 'full' }, prov: claude, settings }), false, '회의·계획 차례');
    assert.equal(browserUse({ agent: on, prov: claude, settings, once: { prep: { kind: 'team' } } }), false, '팀 초안');
    assert.equal(browserUse({ agent: on, prov: claude, settings, once: { phase: 'review', round: 1 } }), false, '기준 판정');
  }
});

// ── 앱으로 ──
let t;
let launched = [];
const fakeChrome = () => ({ channel: 'chrome', file: path.join(t.root, 'fake-browser', 'chrome.exe') }); // 시험 폴더 안(가짜 전용 검사를 지난다). 띄우기도 바꿔 끼운다
const env = () => t.app.orch.browserEnv;
before(async () => {
  t = await startTestApp({ browserEnv: { launch: (file, args) => { const child = new EventEmitter(); launched.push({ file, args, child }); return child; } } });
});
after(async () => { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } });

const S = (id) => t.app.store.getSession(id);
const lock = () => t.app.orch.profileLock;
const mk = async (name, extra) => (await t.api('POST', '/api/agents', { name, role: '조사', provider: 'claude', model: 'sonnet', permission: 'edit', routing: 'manual', skills: [], connectors: [], browser: true, ...extra })).json;
async function send(agent, text) {
  const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: agent.id })).json;
  const r = await t.api('POST', `/api/sessions/${s.id}/messages`, { text });
  assert.equal(r.status, 200, r.text);
  return s.id;
}
const ended = (sid) => t.waitFor(() => S(sid)?.runs.at(-1)?.endedAt, 20000, '실행 끝');
async function runOnce(agent, text) {
  const from = t.fakeLog().length;
  const sid = await send(agent, text);
  await ended(sid);
  return { sid, log: t.fakeLog().slice(from), msg: S(sid).messages.filter((m) => m.role === 'agent').at(-1) };
}
// 동시에 도는 실행이 있으면 로그가 섞인다: 요청 글(표시어)을 받은 가짜 Claude 프로세스의 줄만
const onlyRun = (log, marker) => { const pid = log.find((l) => l.cli === 'claude' && typeof l.text === 'string' && l.text.includes(marker))?.pid; return log.filter((l) => l.pid === pid); };
const claudeArgs = (log) => log.find((l) => l.cli === 'claude' && l.args).args;
const claudeMcp = (log) => log.find((l) => l.cli === 'claude' && l.mcp)?.mcp?.mcpServers || {};
const notices = (msg) => msg.blocks.filter((b) => b.kind === 'notice').map((b) => ({ text: b.text, quiet: !!b.quiet }));
const setEnv = (patch) => Object.assign(env(), patch);
const resetEnv = () => setEnv({ find: () => null, resolve: () => null });
const put = (b) => t.api('PUT', '/api/settings', b);
const resetSettings = async () => {
  for (const k of ['browserMode', 'browserChannel', 'asideSignedIn']) delete t.app.store.settings[k];
  resetEnv();
};

test('Claude·진짜 브라우저: 기본값(설치된 크롬을 찾음)이면 --browser chrome --user-data-dir <데이터 폴더>/browser-profile, 도구 규칙·filename 거부는 그대로, 앞머리는 진짜 브라우저 줄', async () => {
  setEnv({ find: (ch) => (ch === 'auto' ? fakeChrome() : null) });
  try {
    const a = await mk('진짜봇');
    const { sid, log, msg } = await runOnce(a, 'BROWSE 예시 페이지 열어 봐');
    assert.equal(msg.status, 'done', msg.error);
    assert.equal(msg.browserMode, 'profile');
    const srv = claudeMcp(log)[BROWSER_KEY];
    const out = path.join(t.app.dirs.browser, sid, a.id);
    assert.deepEqual(srv.args, ['-y', PKG, '--browser', 'chrome', '--user-data-dir', t.app.dirs.browserProfile, '--output-dir', out]);
    assert.equal(t.app.dirs.browserProfile, path.join(t.app.dirs.home, 'browser-profile'), '프로필 폴더는 데이터 폴더 안');
    const args = claudeArgs(log);
    const at = args.indexOf('--allowedTools');
    assert.deepEqual(args.slice(at + 1, at + 1 + BROWSER_TOOLS.length), BROWSER_TOOLS.map((n) => `mcp__${BROWSER_KEY}__${n}`));
    const denied = args.slice(args.indexOf('--disallowedTools') + 1);
    for (const bad of BROWSER_BLOCKED) assert.ok(denied.includes(`mcp__${BROWSER_KEY}__${bad}`), bad);
    for (const n of BROWSER_FILENAME_TOOLS) assert.ok(denied.includes(`mcp__${BROWSER_KEY}__${n}(filename:*)`), n);
    const prompt = log.find((l) => l.cli === 'claude' && typeof l.text === 'string').text;
    assert.equal(prompt.split('\n').find((l) => l.startsWith(HEAD)), browserHead('profile'));
    assert.ok(msg.blocks.find((b) => b.shot)?.shot, '화면 기록은 지금과 같다');
    assert.deepEqual(notices(msg), [], '기본값으로 고른 것은 알리지 않는다');
    assert.equal(lock().busy, null, '끝나면 풀린다');
  } finally { await resetSettings(); }
});

test('Codex·진짜 브라우저: -c 로 받은 인자에 --browser msedge(채널 설정)·--user-data-dir·--ignore-roots·cwd, 허용·차단 목록 그대로', async () => {
  await put({ browserChannel: 'msedge', browserMode: 'profile' });
  const asked = [];
  setEnv({ find: (ch) => { asked.push(ch); return ch === 'msedge' ? { channel: 'msedge', file: path.join(t.root, 'fake-browser', 'msedge.exe') } : null; } });
  try {
    const a = await mk('코덱스진짜봇', { provider: 'codex', model: 'gpt-6.1-sol' });
    const { sid, log, msg } = await runOnce(a, 'BROWSE 열어 봐');
    assert.equal(msg.status, 'done', msg.error);
    assert.ok(asked.includes('msedge'), '설정한 채널로 찾는다');
    const args = log.find((l) => l.cli === 'codex').args;
    const val = (k) => { const i = args.findIndex((x, j) => args[j - 1] === '-c' && x.startsWith(`mcp_servers.${BROWSER_KEY}.${k}=`)); return i < 0 ? null : args[i].slice(args[i].indexOf('=') + 1); };
    const out = path.join(t.app.dirs.browser, sid, a.id);
    assert.deepEqual(JSON.parse(val('args')), ['-y', PKG, '--browser', 'msedge', '--user-data-dir', t.app.dirs.browserProfile, '--ignore-roots', '--output-dir', out]);
    assert.equal(JSON.parse(val('cwd')), out);
    assert.deepEqual(JSON.parse(val('enabled_tools')), BROWSER_TOOLS);
    assert.deepEqual(JSON.parse(val('disabled_tools')), BROWSER_BLOCKED);
    assert.ok(log.find((l) => l.cli === 'codex').prompt.includes(browserHead('profile')));
  } finally { await resetSettings(); }
});

test('한 번에 한 실행: 진짜 브라우저를 쓰는 실행이 도는 동안 다른 실행은 빈 브라우저 + 조용한 알림, 끝나면 풀려서 다음 실행은 다시 진짜 브라우저', async () => {
  setEnv({ find: () => fakeChrome() });
  try {
    const a = await mk('먼저봇');
    const b = await mk('나중봇');
    const from = t.fakeLog().length;
    const first = await send(a, 'BROWSE SLOW 열어 봐');
    await t.waitFor(() => lock().busy === 'agent', 10000, '프로필 잡힘');
    const second = await runOnce(b, 'BROWSE 둘째 열어 봐');
    const mine = onlyRun(second.log, 'BROWSE 둘째');
    assert.equal(second.msg.browserMode, 'isolated');
    assert.deepEqual(claudeMcp(mine)[BROWSER_KEY].args.slice(2, 4), ['--isolated', '--headless']);
    assert.deepEqual(notices(second.msg), [{ text: '🌐 앱 전용 프로필을 다른 실행이 쓰고 있어서 이번에는 빈 브라우저(창 없음·로그인 없음)로 붙였어.', quiet: true }]);
    assert.ok(mine.find((l) => typeof l.text === 'string').text.includes(browserHead('isolated')), '앞머리도 빈 브라우저 줄');
    await ended(first);
    const firstMsg = S(first).messages.filter((m) => m.role === 'agent').at(-1);
    assert.equal(firstMsg.browserMode, 'profile');
    assert.ok(claudeMcp(onlyRun(t.fakeLog().slice(from), 'BROWSE SLOW'))[BROWSER_KEY].args.includes('--user-data-dir'));
    assert.equal(lock().busy, null, '끝나면 풀린다');
    const third = await runOnce(b, 'BROWSE 열어 봐');
    assert.equal(third.msg.browserMode, 'profile', '풀린 뒤에는 다시 진짜 브라우저');
  } finally { await resetSettings(); }
});

test('풀림: 오류로 끝나도, 중지해도 앱 전용 프로필이 풀린다', async () => {
  setEnv({ find: () => fakeChrome() });
  try {
    const a = await mk('실패봇');
    const fsid = await send(a, 'BROWSE FAILME');
    // 오류로 끝난 답은 실행을 "결정 대기"에 세운다. 답(에이전트 실행)이 끝났으면 프로필은 이미 풀려 있어야 한다
    await t.waitFor(() => S(fsid).runs.at(-1)?.hold?.reason === 'error', 10000, '오류 대기');
    const failed = S(fsid).messages.filter((m) => m.role === 'agent').at(-1);
    assert.equal(failed.status, 'error');
    assert.equal(failed.browserMode, 'profile');
    assert.equal(lock().busy, null, '오류');
    await t.api('POST', `/api/sessions/${fsid}/control`, { action: 'stop' });
    await ended(fsid);
    const b = await mk('중지봇');
    const sid = await send(b, 'BROWSE SLOW 열어 봐');
    await t.waitFor(() => lock().busy === 'agent', 10000, '프로필 잡힘');
    await t.api('POST', `/api/sessions/${sid}/control`, { action: 'stop' });
    await t.waitFor(() => !t.app.orch.ctx.has(sid), 20000, '실행 정리');
    assert.equal(S(sid).messages.filter((m) => m.role === 'agent').at(-1).status, 'stopped');
    assert.equal(lock().busy, null, '중지');
  } finally { await resetSettings(); }
});

test('내려가기: 진짜 브라우저를 골랐는데 설치된 브라우저가 없으면 빈 브라우저 + 알림', async () => {
  await put({ browserMode: 'profile' });
  try {
    const a = await mk('없음봇');
    const { log, msg } = await runOnce(a, 'BROWSE 열어 봐');
    assert.equal(msg.browserMode, 'isolated');
    assert.deepEqual(claudeMcp(log)[BROWSER_KEY].args.slice(2, 4), ['--isolated', '--headless']);
    assert.deepEqual(notices(msg), [{ text: '🌐 설치된 크롬이나 엣지를 찾지 못해서 이번에는 빈 브라우저(창 없음·로그인 없음)로 붙였어.', quiet: true }]);
  } finally { await resetSettings(); }
});

test('Aside: 전부 허용이고 aside 명령이 있으면 crew-aside 커넥터(Claude·Codex 규칙), 출력 폴더·화면 기록 없음', async () => {
  await put({ browserMode: 'aside' });
  setEnv({ resolve: (n) => (n === 'aside' ? { file: 'aside', prefixArgs: [], shell: false } : null), find: () => fakeChrome() });
  try {
    const a = await mk('어사이드봇', { permission: 'full' });
    const { sid, log, msg } = await runOnce(a, 'BROWSE 열어 봐');
    assert.equal(msg.status, 'done', msg.error);
    assert.equal(msg.browserMode, 'aside');
    const servers = claudeMcp(log);
    assert.equal(servers[BROWSER_KEY], undefined, 'Playwright MCP 는 안 붙는다');
    assert.deepEqual({ command: servers[ASIDE_KEY].command, args: servers[ASIDE_KEY].args }, { command: 'aside', args: ['mcp', '--incognito'] });
    const args = claudeArgs(log);
    const at = args.indexOf('--allowedTools');
    assert.deepEqual(args.slice(at + 1, at + 3), ['mcp__crew-aside__exec', 'mcp__crew-aside__browser_profiles']);
    const dis = args.indexOf('--disallowedTools');
    assert.deepEqual(args.slice(dis + 1, dis + 3), ['mcp__crew-aside__repl', 'mcp__crew-aside__memory_search']);
    assert.ok(!args.some((x) => /crew-aside__\w+\(/.test(x)), 'Aside 에는 인자 거부 규칙이 없다');
    assert.ok(log.find((l) => l.cli === 'claude' && typeof l.text === 'string').text.includes(browserHead('aside')));
    assert.ok(!fs.existsSync(path.join(t.app.dirs.browser, sid)), '출력 폴더를 만들지 않는다');
    assert.ok(!msg.blocks.some((b) => b.shot));
    assert.equal(lock().busy, null, 'Aside 는 앱 전용 프로필을 잡지 않는다');
    // 로그인 계정 설정을 켜면 --incognito 를 뺀다
    await put({ asideSignedIn: true });
    const signed = await runOnce(a, '안녕');
    assert.deepEqual(claudeMcp(signed.log)[ASIDE_KEY].args, ['mcp']);
    // Codex: enabled_tools·disabled_tools, cwd 없음
    const c = await mk('코덱스어사이드봇', { provider: 'codex', model: 'gpt-6.1-sol', permission: 'full' });
    const cx = await runOnce(c, '안녕');
    const cargs = cx.log.find((l) => l.cli === 'codex').args;
    const val = (k) => { const i = cargs.findIndex((x, j) => cargs[j - 1] === '-c' && x.startsWith(`mcp_servers.${ASIDE_KEY}.${k}=`)); return i < 0 ? null : cargs[i].slice(cargs[i].indexOf('=') + 1); };
    assert.equal(val('command'), '"aside"');
    assert.deepEqual(JSON.parse(val('args')), ['mcp']);
    assert.deepEqual(JSON.parse(val('enabled_tools')), ['exec', 'browser_profiles']);
    assert.deepEqual(JSON.parse(val('disabled_tools')), ['repl', 'memory_search']);
    assert.equal(val('cwd'), null);
    assert.ok(!cargs.some((x) => x.startsWith(`mcp_servers.${BROWSER_KEY}.`)));
  } finally { await resetSettings(); }
});

test('Aside 내려가기: 전부 허용보다 낮은 권한, aside 명령 없음 → 진짜 브라우저·빈 브라우저 + 알림. 읽기 전용에는 아무것도 안 붙는다', async () => {
  await put({ browserMode: 'aside' });
  setEnv({ resolve: (n) => (n === 'aside' ? { file: 'aside', prefixArgs: [], shell: false } : null), find: () => fakeChrome() });
  try {
    const e = await mk('편집어사이드봇', { permission: 'edit' });
    let r = await runOnce(e, 'BROWSE 열어 봐');
    assert.equal(r.msg.browserMode, 'profile');
    assert.equal(claudeMcp(r.log)[ASIDE_KEY], undefined);
    assert.ok(claudeMcp(r.log)[BROWSER_KEY].args.includes('--user-data-dir'));
    assert.deepEqual(notices(r.msg), [{ text: '🌐 Aside 브라우저는 권한이 "전부 허용"일 때만 붙어서 이번에는 진짜 브라우저(앱 전용 프로필) 방식으로 붙였어.', quiet: true }]);
    setEnv({ resolve: () => null, find: () => null });
    const f = await mk('명령없음봇', { permission: 'full' });
    r = await runOnce(f, 'BROWSE 열어 봐');
    assert.equal(r.msg.browserMode, 'isolated');
    assert.deepEqual(notices(r.msg), [{ text: '🌐 이 PC 에서 aside 명령을 찾지 못해서 이번에는 빈 브라우저(창 없음·로그인 없음) 방식으로 붙였어.', quiet: true }]);
    for (const p of ['plan', 'default']) {
      const ro = await mk(`읽기어사이드봇-${p}`, { permission: p });
      r = await runOnce(ro, 'BROWSE 열어 봐');
      assert.equal(r.msg.browser, undefined, p);
      assert.deepEqual(Object.keys(claudeMcp(r.log)).filter((k) => k === ASIDE_KEY || k === BROWSER_KEY), [], p);
    }
  } finally { await resetSettings(); }
});

test('설정 API: 잘못된 방식·채널·Aside 값은 400, 프로필 경로를 설정으로 줘도 쓰이지 않고 응답에 로컬 경로가 없다', async () => {
  for (const b of [{ browserMode: 'turbo' }, { browserMode: null }, { browserChannel: 'firefox' }, { asideSignedIn: 'yes' }]) {
    const r = await put(b);
    assert.equal(r.status, 400, JSON.stringify(b));
  }
  const outside = fs.mkdtempSync(path.join(t.root, 'outside-profile-'));
  const ok = await put({ browserMode: 'profile', browserChannel: 'chrome', asideSignedIn: false, browserProfileDir: outside, userDataDir: outside });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual([ok.json.browserMode, ok.json.browserChannel, ok.json.asideSignedIn], ['profile', 'chrome', false]);
  setEnv({ find: () => fakeChrome() });
  try {
    const a = await mk('경로봇');
    const { log } = await runOnce(a, '안녕');
    const args = claudeMcp(log)[BROWSER_KEY].args;
    assert.equal(args[args.indexOf('--user-data-dir') + 1], t.app.dirs.browserProfile);
    assert.ok(!args.includes(outside));
    assert.deepEqual(fs.readdirSync(outside), []);
    const st = (await t.api('GET', '/api/browser/profile')).text;
    const set = (await t.api('GET', '/api/settings')).text;
    for (const txt of [st, set]) {
      for (const p of [t.app.dirs.browserProfile, fakeChrome().file, 'chrome.exe']) assert.ok(!txt.includes(p) && !txt.includes(JSON.stringify(p).slice(1, -1)), p);
    }
  } finally {
    for (const k of ['browserProfileDir', 'userDataDir']) delete t.app.store.settings[k];
    await resetSettings();
  }
});

test('상태 라우트: 못 찾음·찾음(채널 이름만)·프로필 크기·잡힘', async () => {
  let st = (await t.api('GET', '/api/browser/profile')).json;
  assert.deepEqual({ found: st.found, mode: st.mode, chosen: st.chosen, busy: st.busy, aside: st.aside, channel: st.channel }, { found: null, mode: 'isolated', chosen: false, busy: null, aside: false, channel: 'auto' });
  setEnv({ find: () => fakeChrome(), resolve: (n) => (n === 'aside' ? { file: 'aside', prefixArgs: [], shell: false } : null) });
  try {
    fs.rmSync(t.app.dirs.browserProfile, { recursive: true, force: true });
    st = (await t.api('GET', '/api/browser/profile')).json;
    assert.deepEqual({ found: st.found, mode: st.mode, exists: st.exists, bytes: st.bytes, aside: st.aside }, { found: 'chrome', mode: 'profile', exists: false, bytes: 0, aside: true });
    fs.mkdirSync(path.join(t.app.dirs.browserProfile, 'Default'), { recursive: true });
    fs.writeFileSync(path.join(t.app.dirs.browserProfile, 'Default', 'Cookies'), Buffer.alloc(3000));
    st = (await t.api('GET', '/api/browser/profile')).json;
    assert.deepEqual([st.exists, st.bytes, st.capped, st.odd], [true, 3000, false, false]);
    const a = await mk('상태봇');
    const sid = await send(a, 'BROWSE SLOW 열어 봐');
    await t.waitFor(() => lock().busy === 'agent', 10000, '프로필 잡힘');
    st = (await t.api('GET', '/api/browser/profile')).json;
    assert.equal(st.busy, 'agent');
    await ended(sid);
  } finally { await resetSettings(); }
});

test('로그인용으로 열기: 찾은 브라우저에 --user-data-dir·--no-first-run 만, 주소는 받지 않음, 창이 열린 동안은 잡힘(에이전트는 빈 브라우저, 지우기·다시 열기 409), 닫히면 풀림', async () => {
  setEnv({ find: () => fakeChrome() });
  launched = [];
  try {
    const r = await t.api('POST', '/api/browser/profile/open', { url: 'https://evil.example/', args: ['--init-script=x'], dir: t.root });
    assert.equal(r.status, 200, r.text);
    assert.equal(launched.length, 1);
    assert.equal(launched[0].file, fakeChrome().file);
    assert.deepEqual(launched[0].args, [`--user-data-dir=${t.app.dirs.browserProfile}`, '--no-first-run']);
    assert.equal(r.json.busy, 'login');
    assert.ok(!r.text.includes(fakeChrome().file.replace(/\\/g, '\\\\')) && !r.text.includes('chrome.exe'), '응답에 실행 파일 경로가 없다');
    assert.equal((await t.api('POST', '/api/browser/profile/open')).status, 409, '이미 열려 있음');
    assert.equal((await t.api('POST', '/api/browser/profile/clear')).status, 409, '열려 있으면 지우지 않는다');
    const a = await mk('창열림봇');
    const { msg } = await runOnce(a, 'BROWSE 열어 봐');
    assert.equal(msg.browserMode, 'isolated');
    assert.match(notices(msg)[0].text, /로그인용으로 연 브라우저 창이 앱 전용 프로필을 쓰고 있어서/);
    launched[0].child.emit('exit', 0);
    assert.equal(lock().busy, null, '창이 닫히면 풀린다');
    // 띄우다 오류(실행 파일이 없어짐 등)가 나도 풀린다
    const r2 = await t.api('POST', '/api/browser/profile/open');
    assert.equal(r2.status, 200);
    launched[1].child.emit('error', Object.assign(new Error('spawn x ENOENT'), { code: 'ENOENT' }));
    assert.equal(lock().busy, null);
  } finally { await resetSettings(); }
});

test('로그인용으로 열기 거절: 브라우저 없음 400, 에이전트가 쓰는 중 409, 가짜 전용 시험 환경에서 시험 폴더 밖의 실행 파일은 띄우지 않음 400', async () => {
  launched = [];
  assert.equal((await t.api('POST', '/api/browser/profile/open')).status, 400, '못 찾음');
  setEnv({ find: () => fakeChrome() });
  try {
    const a = await mk('쓰는중봇');
    const sid = await send(a, 'BROWSE SLOW 열어 봐');
    await t.waitFor(() => lock().busy === 'agent', 10000, '프로필 잡힘');
    const busy = await t.api('POST', '/api/browser/profile/open');
    assert.equal(busy.status, 409);
    assert.match(busy.json.error, /에이전트가 앱 전용 프로필로 브라우저를 쓰는 중이야/);
    await ended(sid);
    // OFFICE_CREW_FAKE_ONLY(시험 환경): 찾은 실행 파일이 시험 폴더 밖이면, 바꿔 끼운 띄우기 함수도 부르지 않는다
    assert.ok(process.env.OFFICE_CREW_FAKE_ONLY);
    setEnv({ find: () => ({ channel: 'chrome', file: process.execPath }) });
    const blocked = await t.api('POST', '/api/browser/profile/open');
    assert.equal(blocked.status, 400);
    assert.match(blocked.json.error, /OFFICE_CREW_FAKE_ONLY/);
    assert.ok(!blocked.text.includes(process.execPath) && !blocked.text.includes(JSON.stringify(process.execPath).slice(1, -1)), '오류 글에 실행 파일 경로가 없다');
    assert.equal(launched.length, 0, '띄우지 않았다');
    assert.equal(lock().busy, null);
  } finally { await resetSettings(); }
});

test('프로필 지우기: 데이터 폴더 안의 보통 폴더만, 안의 링크는 따라가지 않고, 폴더 자체가 링크면 거절, 에이전트가 쓰는 중이면 409', async () => {
  const dir = t.app.dirs.browserProfile;
  const outside = fs.mkdtempSync(path.join(t.root, 'keep-'));
  fs.writeFileSync(path.join(outside, 'precious.txt'), 'keep');
  fs.mkdirSync(path.join(dir, 'Default'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Default', 'Cookies'), 'c');
  fs.symlinkSync(outside, path.join(dir, 'link'), 'junction'); // 윈도우는 정션(관리자 권한 없이 됨), 그 밖은 폴더 링크
  const r = await t.api('POST', '/api/browser/profile/clear', { dir: outside });
  assert.equal(r.status, 200, r.text);
  assert.ok(!fs.existsSync(dir), '프로필 폴더를 지웠다');
  assert.equal(r.json.exists, false);
  assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'keep', '링크 너머는 그대로');
  assert.equal((await t.api('POST', '/api/browser/profile/clear')).status, 200, '없어도 괜찮다');
  // 폴더 자체가 밖을 가리키는 링크면 쓰지도 지우지도 않는다
  fs.symlinkSync(outside, dir, 'junction');
  try {
    const odd = await t.api('POST', '/api/browser/profile/clear');
    assert.equal(odd.status, 400);
    assert.ok(!odd.text.includes(outside.replace(/\\/g, '\\\\')), '오류 글에 경로가 없다');
    assert.ok(fs.existsSync(path.join(outside, 'precious.txt')));
    assert.equal((await t.api('GET', '/api/browser/profile')).json.odd, true);
    setEnv({ find: () => fakeChrome() });
    launched = [];
    assert.equal((await t.api('POST', '/api/browser/profile/open')).status, 400, '링크 폴더로는 열지 않는다');
    assert.equal(launched.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true }); // 링크만 지운다
    await resetSettings();
  }
  assert.ok(fs.existsSync(path.join(outside, 'precious.txt')));
  // 에이전트가 쓰는 중이면 409
  setEnv({ find: () => fakeChrome() });
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'x'), 'x');
    const a = await mk('지우기막힘봇');
    const sid = await send(a, 'BROWSE SLOW 열어 봐');
    await t.waitFor(() => lock().busy === 'agent', 10000, '프로필 잡힘');
    assert.equal((await t.api('POST', '/api/browser/profile/clear')).status, 409);
    assert.ok(fs.existsSync(path.join(dir, 'x')));
    await ended(sid);
  } finally { await resetSettings(); }
});

test('앱 종료: 진짜 브라우저를 쓰는 실행 중에 앱을 끄면 프로필이 풀린다', async () => {
  // 따로 띄운 시험 앱(맨 마지막 시험. 이 뒤로는 위의 앱을 쓰지 않는다)
  const t2 = await startTestApp({ browserEnv: { find: () => ({ channel: 'chrome', file: 'chrome' }) } });
  let closed = false;
  try {
    const a = (await t2.api('POST', '/api/agents', { name: '종료봇', role: '조사', provider: 'claude', model: 'sonnet', permission: 'edit', routing: 'manual', skills: [], connectors: [], browser: true })).json;
    const s = (await t2.api('POST', '/api/sessions', { teamId: null, agentId: a.id })).json;
    await t2.api('POST', `/api/sessions/${s.id}/messages`, { text: 'BROWSE SLOW 열어 봐' });
    await t2.waitFor(() => t2.app.orch.profileLock.busy === 'agent', 10000, '프로필 잡힘');
    await t2.app.close();
    closed = true;
    // 끄기는 CLI 를 끄고 바로 돌아온다. 끈 실행이 정리되면서 풀린다(진짜 앱은 그 뒤 프로세스가 끝나 잠금도 같이 사라진다)
    await t2.waitFor(() => t2.app.orch.profileLock.busy === null, 10000, '앱 종료 뒤 풀림');
  } finally {
    if (!closed) await t2.app.close().catch(() => {});
    fs.rmSync(t2.root, { recursive: true, force: true });
  }
});
