// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 일 카드 난이도 맞춤(결정 0052): 카드 난이도 읽기(levelOf), 난이도 사다리(levelStep), 노력 올리기(raiseEffort·resolveRoute 의 effortUp),
// 앱 수준에서 켜기·기록만·고정 에이전트, 판정 뒤 올리기(근거에 카드 파일 이름이 나올 때만, 걸린 기준이 확인 못 함뿐이면 안 올림). 가짜 CLI 만 쓴다(실제 AI 사용량 0)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bindLang } from '../server/i18n.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { levelOf, CARD_LEVELS, blameCards, levelTarget, levelTally, tallyOnce, BIG_LINES, BIG_BYTES } from '../server/mission.js';
import { fileSize, realRoot } from '../server/files.js';
import { levelStep, stepAt, raiseEffort, resolveRoute, LEVEL_MODES, PROFILES } from '../server/routing.js';
import { routeTip } from '../public/js/chat-tools.js';
import { startTestApp } from './helpers.js';

bindLang(() => 'ko');

test('1. levelOf: easy 인정, 다섯 가지 깎기 까닭, 이상한 값은 normal, hard·normal 은 그대로', () => {
  assert.deepEqual(CARD_LEVELS, ['easy', 'normal', 'hard']);
  const ok = { level: 'EASY', title: '버튼 글자 고치기', kind: 'build', files: ['src/button.js'], needs: ['k1'], done: '버튼 글자가 바뀐다', not: '' };
  assert.deepEqual(levelOf(ok), { asked: 'easy', level: 'easy', why: '' });
  assert.deepEqual(levelOf({ ...ok, files: [] }), { asked: 'easy', level: 'normal', why: 'files' });
  assert.deepEqual(levelOf({ ...ok, files: ['a.js', 'b.js', 'c.js'] }), { asked: 'easy', level: 'normal', why: 'files' });
  assert.deepEqual(levelOf({ ...ok, done: '  ' }), { asked: 'easy', level: 'normal', why: 'done' });
  assert.deepEqual(levelOf({ ...ok, needs: ['k1', 'k2'] }), { asked: 'easy', level: 'normal', why: 'needs' });
  assert.deepEqual(levelOf({ ...ok, kind: 'check' }), { asked: 'easy', level: 'normal', why: 'kind' });
  assert.deepEqual(levelOf({ ...ok, files: ['src/Auth.js'] }), { asked: 'easy', level: 'normal', why: 'sensitive' });
  assert.deepEqual(levelOf({ ...ok, not: '로그인 화면은 건드리지 마' }), { asked: 'easy', level: 'normal', why: 'sensitive' }, '건드리면 안 되는 것도 본다');
  assert.deepEqual(levelOf({ ...ok, files: ['package.json'] }), { asked: 'easy', level: 'normal', why: 'sensitive' });
  for (const f of ['yarn.lock', 'package-lock.json', 'src/oauth.js']) assert.equal(levelOf({ ...ok, files: [f] }).why, 'sensitive', f);
  for (const f of ['src/authorization.js', 'src/authorize.ts', 'pnpm-lock.yaml', 'bun.lockb', 'src/session.js', 'src/cookie.js', 'src/crypto.js', 'api_key.txt', '.github/workflows/ci.yml', '.npmrc']) assert.equal(levelOf({ ...ok, files: [f] }).why, 'sensitive', f);
  for (const f of ['docs/authors.md', 'src/authored.js']) assert.equal(levelOf({ ...ok, files: [f] }).level, 'easy', `${f}: author 낱말은 민감하지 않다`);
  for (const f of ['src/block.js', 'docs/author.md', 'src/clock.js']) assert.equal(levelOf({ ...ok, files: [f] }).level, 'easy', `${f}: 낱말 일부만 겹치는 건 민감하지 않다`);
  // 흔한 오탐만 콕 집어 뺀다(검사 뒤 고침): tokenizer·secretary·AuthorName·process.env
  for (const f of ['src/tokenizer.js', 'src/tokenize.ts', 'src/secretary.js', 'src/AuthorName.js']) assert.equal(levelOf({ ...ok, files: [f] }).level, 'easy', `${f}: 오탐으로 뺀다`);
  assert.equal(levelOf({ ...ok, title: 'process.env 값 출력 문구 고치기' }).level, 'easy', 'process.env 는 .env 파일이 아니다');
  // 그 밖에는 낱말 일부여도 민감(옛 규칙이 잡던 것을 놓치지 않는다): passwordless·cookiecutter 도 일부러 민감으로 둔다
  for (const f of ['.envrc', 'config/app.env', 'prod.env', 'docker/.env.production', 'CSRFToken.ts', 'JWTSecret.ts', 'JSESSIONID', 'HTTPSession.java', 'accesstoken.js', 'sessionid.js', 'passwordhash.js', 'newpassword.ts', 'secretkey.txt', 'apitoken.js', 'setcookie.js', 'secret123.txt', 'token2.js', 'docs/passwordless-ui.md', 'src/cookiecutter.js']) assert.equal(levelOf({ ...ok, files: [f] }).why, 'sensitive', f);
  for (const t of ['env_file=.env 줄 고치기', 'files: [.env] 넣기']) assert.equal(levelOf({ ...ok, title: t }).why, 'sensitive', t);
  // camelCase 로 띄워도 놓치지 않는다(logIn → log In, passWord → pass Word)
  for (const f of ['logIn.tsx', 'LogInForm.jsx', 'userLogIn.ts', 'passWord.js', 'userPassWord.ts', 'PassWordReset.tsx', 'tsConfig.json', 'TsConfig.ts', 'PayMent.ts']) assert.equal(levelOf({ ...ok, files: [f] }).why, 'sensitive', f);
  for (const f of ['src/catalog-index.js', 'src/blog-info.md', 'src/logInfo.ts', 'src/dialogInput.tsx', 'src/catalogIndex.ts', 'docs/blogIndex.md']) assert.equal(levelOf({ ...ok, files: [f] }).level, 'easy', `${f}: log in 이 아니다`);
  assert.equal(levelOf({ ...ok, title: 'Print the log in JSON format' }).level, 'easy', '산문의 "the log in JSON" 은 log in 이 아니다');
  for (const f of ['src/useLogin.ts', 'src/loginForm.tsx', 'src/log_in.py', 'LOGIN_URL.md', 'src/LogIn.tsx', 'src/log-in.js']) assert.equal(levelOf({ ...ok, files: [f] }).why, 'sensitive', f);
  // 대문자·이어 쓴 이름: 글자 일부(LOG_INFO·catalog-in-stock·dialog_in)는 아니고, 낱말로 선 login(logins·loginpage·LOG IN)은 민감
  for (const f of ['src/LOG_INFO.ts', 'src/LOG_INTERVAL.ts', 'docs/BLOG_INDEX.md', 'src/LOG_INPUT.ts', 'docs/catalog-in-stock.md', 'docs/changelog-in-progress.md', 'src/dialog_in.ts']) assert.equal(levelOf({ ...ok, files: [f] }).level, 'easy', `${f}: log in 이 아니다`);
  assert.equal(levelOf({ ...ok, title: 'Set LOG_INFO level' }).level, 'easy', 'LOG_INFO 는 log in 이 아니다');
  for (const f of ['src/logins.ts', 'src/Logins.tsx', 'public/loginpage.html', 'src/loginservice.js', 'src/loginhandler.js', 'src/relogin.js', 'src/autologin.ts', 'src/userlogin.py', 'USERLOGIN.md']) assert.equal(levelOf({ ...ok, files: [f] }).why, 'sensitive', f);
  assert.equal(levelOf({ ...ok, files: ['theme/bloginfo.php'] }).level, 'easy', 'bloginfo 는 log in 이 아니다');
  // 대문자로 이어 쓴 이름·대문자로 시작하는 앞말도 민감, 앞이 _·- 인 log_in·log-in(store_log_in_db) 은 아니다
  for (const f of ['src/LOGINPAGE.ts', 'src/LOGINFORM.tsx', 'src/RELOG_IN.ts', 'src/AUTOLOG-IN.md', 'src/Relogin.ts', 'src/Autologin.js', 'src/Userlogin.py']) assert.equal(levelOf({ ...ok, files: [f] }).why, 'sensitive', f);
  for (const f of ['tools/store_log_in_db.py', 'cvs/LOGINFO']) assert.equal(levelOf({ ...ok, files: [f] }).level, 'easy', `${f}: log in 이 아니다`);
  for (const title of ['Fix logins', 'LOG IN', 'Fix the Log-in page']) assert.equal(levelOf({ ...ok, title }).why, 'sensitive', title);
  // 옛 규칙도 놓친 키 파일·접근 키
  for (const f of ['privkey.txt', 'cert.pfx', 'keystore.jks', 'client.p12', 'access_key.txt', 'AWS_ACCESS_KEY_ID.md', 'accessKey.ts']) assert.equal(levelOf({ ...ok, files: [f] }).why, 'sensitive', f);
  // 옛 규칙도 놓친 키 파일·passwd·jwt
  for (const f of ['id_rsa', '~/.ssh/id_rsa', '/etc/passwd', 'jwt.js', 'certs/private.pem', 'server.key']) assert.equal(levelOf({ ...ok, files: [f] }).why, 'sensitive', f);
  assert.equal(levelOf({ ...ok, files: ['src/keyboard.js'] }).level, 'easy', '.key 는 확장자 자리만');
  // camelCase·snake_case·띄어 쓴 낱말은 그대로 민감. sign-in 도(결정 0052 에 적힌 낱말)
  for (const f of ['src/accessToken.js', 'src/refresh_token.py', 'src/sessionId.ts', 'src/jwt_secret.js', 'src/passwordHash.ts', 'src/apiKey.js', 'src/sign-in.tsx', 'src/signIn.tsx', 'src/signin.js', 'src/sign_in.py', '.env', 'config/.env.local', 'src/user-session.js', 'src/cookies.js', 'src/credentials.json']) assert.equal(levelOf({ ...ok, files: [f] }).why, 'sensitive', f);
  assert.equal(levelOf({ ...ok, files: ['src/signing.js'] }).level, 'easy', 'signing 은 sign-in 이 아니다');
  assert.equal(levelOf({ ...ok, title: '`.env` 예시 추가' }).why, 'sensitive', '글 안에서도 파일 이름 자리의 .env');
  // 그 낱말이 통째로 든 이름도 민감
  for (const f of ['lexer/token.js', 'src/session-list.css']) assert.equal(levelOf({ ...ok, files: [f] }).why, 'sensitive', f);
  // 한국어 낱말: 영어 쪽과 같은 뜻(토큰·세션·쿠키·암호·API 키·자격 증명)
  for (const t of ['토큰 갱신', '세션 정리', '쿠키 배너', '암호 바꾸기', 'API 키 넣기', 'API키 넣기', '자격 증명 저장', '자격증명 저장']) assert.equal(levelOf({ ...ok, title: t }).why, 'sensitive', t);
  assert.deepEqual(levelOf({ ...ok, level: 'trivial' }), { asked: 'normal', level: 'normal', why: '' });
  assert.deepEqual(levelOf({}), { asked: 'normal', level: 'normal', why: '' });
  assert.deepEqual(levelOf(null), { asked: 'normal', level: 'normal', why: '' });
  assert.deepEqual(levelOf({ ...ok, level: 'hard', files: [] }), { asked: 'hard', level: 'hard', why: '' });
});

test('2. levelStep: 프로필 셋 × 난이도 셋 × lift 0/1/2 표(없는 칸은 만들지 않고, 끝에서 top)', () => {
  const s = (profile, effortUp, top) => ({ profile, effortUp, top });
  const want = {
    economy: {
      easy: [s('economy', 0, false), s('balanced', 0, true), s('balanced', 0, true)],
      normal: [s('economy', 0, false), s('balanced', 0, true), s('balanced', 0, true)],
      hard: [s('economy', 1, false), s('balanced', 0, true), s('balanced', 0, true)],
    },
    balanced: {
      easy: [s('economy', 0, false), s('balanced', 0, false), s('best', 0, true)],
      normal: [s('balanced', 0, false), s('best', 0, true), s('best', 0, true)],
      hard: [s('balanced', 1, false), s('best', 0, true), s('best', 0, true)],
    },
    best: {
      easy: [s('balanced', 0, false), s('best', 0, true), s('best', 0, true)],
      normal: [s('best', 0, true), s('best', 0, true), s('best', 0, true)],
      hard: [s('best', 1, true), s('best', 1, true), s('best', 1, true)],
    },
  };
  for (const p of PROFILES) for (const lv of ['easy', 'normal', 'hard']) for (const lift of [0, 1, 2]) {
    assert.deepEqual(levelStep(p, lv, lift), want[p][lv][lift], `${p}/${lv}/lift ${lift}`);
  }
  assert.deepEqual(levelStep('???', 'normal'), s('balanced', 0, false), '모르는 프로필은 균형');
  assert.deepEqual(LEVEL_MODES, ['off', 'shadow', 'on']);
});

test('2-1. stepAt: 사다리 칸은 liftStep(같은 프로필일 때만), 아니면 올린 횟수 lift', () => {
  assert.equal(stepAt({}, 'economy'), 0);
  assert.equal(stepAt({ lift: 1 }, 'economy'), 1);
  assert.equal(stepAt({ lift: 1, liftStep: { at: 2, profile: 'economy' } }, 'economy'), 2, '한 칸 더 건너뛴 칸');
  assert.equal(stepAt({ lift: 1, liftStep: { at: 2, profile: 'economy' } }, 'best'), 1, '담당 프로필이 바뀌면 liftStep 은 무시');
  assert.equal(stepAt({ lift: 1, liftStep: 2 }, 'economy'), 1, '프로필 없는 값은 무시');
  assert.equal(stepAt({ lift: 1, liftStep: { at: -1, profile: 'economy' } }, 'economy'), 1, '이상한 값은 무시');
});

test('3. raiseEffort: 지원 목록 안·밖·가장 높음, 목록 없음. resolveRoute 의 effortUp 이 노력을 한 칸 올린다', () => {
  assert.equal(raiseEffort('high', ['low', 'medium', 'high', 'xhigh']), 'xhigh', '목록 안: 바로 위');
  assert.equal(raiseEffort('medium', ['low', 'xhigh']), 'xhigh', '목록 밖: 그 이상인 가장 가까운 값');
  assert.equal(raiseEffort('max', ['low', 'high']), 'high', '더 높은 값이 없으면 받는 가장 높은 값');
  assert.equal(raiseEffort('low', []), 'low', '목록이 없으면 그대로');
  assert.equal(raiseEffort('', ['low', 'high']), '', '보내지 않는 노력은 그대로');
  const ctx = { providers: [{ id: 'codex', loggedIn: true, efforts: ['low', 'medium', 'high', 'xhigh'] }], models: { codex: [{ id: 'gpt-x', label: 'GPT X', tier: 'top', efforts: ['low', 'medium', 'high', 'xhigh'] }] } };
  const agent = { role: '분석', routingProfile: 'balanced' };
  assert.equal(resolveRoute(agent, ctx).effort, 'high');
  assert.equal(resolveRoute(agent, { ...ctx, effortUp: 1 }).effort, 'xhigh');
  assert.equal(resolveRoute(agent, { ...ctx, effortUp: 0 }).effort, 'high');
});

test('4. routeTip: 난이도 이유 이름과 적용 난이도·기록만 줄', () => {
  const base = { asked: { provider: 'auto', model: '', effort: '' }, ran: { provider: 'claude', model: 'opus', effort: 'xhigh' } };
  const tf = { t: (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '') }; // 한국어 원문에 값만 끼운다
  const tip = (r) => routeTip(r, tf);
  const on = tip({ ...base, why: ['auto', 'level-easy'], level: { mode: 'on', level: 'easy' } });
  assert.ok(on.includes('쉬운 카드') && on.includes('난이도: 쉬움(적용)') && !on.includes('기록만'), on);
  const sh = tip({ ...base, why: ['auto'], level: { mode: 'shadow', level: 'easy', would: { model: 'sonnet', modelLabel: 'Sonnet', effort: 'low' } } });
  assert.ok(sh.includes('기록만: 켰으면 Sonnet · low') && sh.includes('난이도: 쉬움') && !sh.includes('(적용)'), `기록만은 적용했다고 하지 않는다: ${sh}`);
  assert.ok(tip({ ...base, why: ['auto', 'level-lift'] }).includes('판정 뒤 한 단계 올림'));
  // 켰을 때 고를 모델·노력이 지금 돈 것과 같으면 "켜도 같아"(검사 뒤 고침)
  const same = tip({ ...base, why: ['auto'], level: { mode: 'shadow', level: 'normal', would: { model: 'opus', modelLabel: 'Opus', effort: 'xhigh' } } });
  assert.ok(same.includes('기록만: 켜도 같아') && !same.includes('켰으면'), same);
  const effortOnly = tip({ ...base, why: ['auto'], level: { mode: 'shadow', level: 'hard', would: { model: 'opus', modelLabel: 'Opus', effort: 'max' } } });
  assert.ok(effortOnly.includes('기록만: 켰으면 Opus · max'), `노력만 달라도 "켰으면": ${effortOnly}`);
});

test('4-1. blameCards: 카드 id 낱말(k1 은 k10 아님), 확장자 있는 파일만(폴더·test 아님), 경계 있는 일치(app.js 는 app.json 아님), 같은 이름 두 카드는 전체 경로만. levelTarget: 넘긴 카드는 대상 아님', () => {
  const k = (id, ...files) => ({ id, files });
  const ids = (cards, text) => blameCards(cards, text).map((c) => c.id);
  assert.deepEqual(ids([k('k1'), k('k10')], 'k10 이 깨짐'), ['k10']);
  assert.deepEqual(ids([k('k1'), k('k10')], 'K1: 결과 없음'), ['k1'], '대소문자 무시');
  assert.deepEqual(ids([k('k1', 'test'), k('k2', 'docs/')], 'npm test 실패, docs/ 가 비었어'), [], '확장자 없는 폴더·이름은 파일로 보지 않는다');
  assert.deepEqual(ids([k('k1', 'src/app.js')], 'src/app.json 이 이상해'), []);
  assert.deepEqual(ids([k('k1', 'src/app.js')], 'myapp.js 실패'), [], '앞 경계');
  assert.deepEqual(ids([k('k1', 'src/app.js')], 'app.js-old 실패'), [], '뒤 경계');
  assert.deepEqual(ids([k('k1', 'src/app.js')], '(app.js:3) 실패'), ['k1']);
  assert.deepEqual(ids([k('k1', 'src/app.js')], '"src/app.js" 실패'), ['k1']);
  const two = [k('k1', 'src/a/index.js'), k('k2', 'src/b/index.js')];
  assert.deepEqual(ids(two, 'index.js 가 깨짐'), [], '같은 이름을 두 카드가 맡으면 이름만으로는 못 정한다');
  assert.deepEqual(ids(two, 'src\\b\\index.js:3 이 깨짐'), ['k2'], '전체 경로(역슬래시도)는 인정');
  assert.deepEqual(ids([k('k1', 'src/a/index.js'), k('k2', 'src/b/main.js')], 'lib/index.js 가 깨짐'), ['k1'], '혼자 맡은 이름은 이름만으로');
  assert.equal(levelTarget({ id: 'k1', raised: [{ from: 'a', to: 'b' }] }), null, '윗등급에게 넘긴 카드');
  assert.equal(levelTarget({ id: 'k1', raised: [] })?.id, 'k1');
  assert.equal(levelTarget(null), null);
});

test('4-2. levelOf 큰 파일(c.big): 다른 까닭을 다 채운 쉬운 카드만 big, 앞 까닭이 먼저. 보통·어려움은 그대로. 기준값은 500줄·40KB', () => {
  assert.equal(BIG_LINES, 500);
  assert.equal(BIG_BYTES, 40 * 1024);
  const ok = { level: 'easy', title: '버튼 글자 고치기', kind: 'build', files: ['src/button.js'], needs: [], done: '버튼 글자가 바뀐다', not: '' };
  assert.deepEqual(levelOf({ ...ok, big: true }), { asked: 'easy', level: 'normal', why: 'big' });
  assert.equal(levelOf({ ...ok, big: true, files: [] }).why, 'files', '앞 까닭이 먼저');
  assert.equal(levelOf({ ...ok, big: true, files: ['src/secret.js'] }).why, 'sensitive');
  assert.deepEqual(levelOf({ ...ok, level: 'normal', big: true }), { asked: 'normal', level: 'normal', why: '' });
  assert.equal(levelOf({ ...ok, big: false }).level, 'easy');
});

test('4-3. fileSize: 줄 수, 40KB 이상은 읽지 않고 크기만, 비밀 파일은 크기만, 없는 파일·..·절대 경로·폴더·밖을 가리키는 링크는 null', (tc) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'office-crew-size-'));
  try {
    const dir = path.join(base, 'work');
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'long.js'), 'x\n'.repeat(600));
    fs.writeFileSync(path.join(dir, 'src', 'tail.js'), 'a\nb'); // 끝 줄바꿈 없음
    fs.writeFileSync(path.join(dir, 'src', 'empty.js'), '');
    fs.writeFileSync(path.join(dir, 'big.json'), 'y'.repeat(BIG_BYTES + 10));
    fs.writeFileSync(path.join(dir, '.env'), 'K=1\n');
    const out = path.join(base, 'out');
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'far.js'), 'z\n'.repeat(700));
    const root = realRoot(dir);
    assert.deepEqual(fileSize(root, 'src/long.js'), { size: 1200, lines: 600 });
    assert.deepEqual(fileSize(root, 'src\\tail.js'), { size: 3, lines: 2 }, '역슬래시 경로도');
    assert.deepEqual(fileSize(root, 'src/empty.js'), { size: 0, lines: 0 });
    // 한 번에 다 안 오는 읽기(검사 뒤 고침): 끝까지 읽어 줄 수를 맞게 센다. 그사이 파일이 줄어 끝까지 못 읽으면 줄 수는 모름(null)
    const read0 = fs.readSync;
    try {
      fs.readSync = (fd, buf, off, len, pos) => read0(fd, buf, off, Math.min(len, 100), pos);
      assert.deepEqual(fileSize(root, 'src/long.js'), { size: 1200, lines: 600 }, '100바이트씩 와도 끝까지');
      let n = 0;
      fs.readSync = (fd, buf, off, len, pos) => (n++ ? 0 : read0(fd, buf, off, Math.min(len, 100), pos));
      assert.deepEqual(fileSize(root, 'src/long.js'), { size: 1200, lines: null }, '줄어서 못 읽으면 줄 수를 모른다');
    } finally { fs.readSync = read0; }
    assert.deepEqual(fileSize(root, 'big.json'), { size: BIG_BYTES + 10 }, '읽지 않고 크기만');
    assert.deepEqual(fileSize(root, '.env'), { size: 4 }, '비밀 파일은 읽지 않는다');
    assert.equal(fileSize(root, 'src/none.js'), null);
    assert.equal(fileSize(root, '../out/far.js'), null);
    assert.equal(fileSize(root, path.join(out, 'far.js')), null, '절대 경로');
    assert.equal(fileSize(root, 'src'), null, '폴더');
    assert.equal(fileSize(root, ''), null);
    assert.equal(fileSize(root, 'src/long.js', { guard: { blocked: () => true } }), null, '막은 곳(앱 데이터·CLI 폴더) 안이면 재지 않는다');
    assert.equal(fileSize(root, '.env', { guard: { blocked: () => true } }), null, '막은 곳의 비밀 파일도 크기조차 안 준다');
    let linked = 0;
    try { fs.symlinkSync(path.join(out, 'far.js'), path.join(dir, 'far.js'), 'file'); linked++; assert.equal(fileSize(root, 'far.js'), null, '밖을 가리키는 파일 링크'); } catch (e) { if (e.code !== 'EPERM' && e.code !== 'EACCES') throw e; }
    try { fs.symlinkSync(out, path.join(dir, 'jx'), 'junction'); linked++; assert.equal(fileSize(root, 'jx/far.js'), null, '밖을 가리키는 폴더 링크(정션)'); } catch (e) { if (e.code !== 'EPERM' && e.code !== 'EACCES') throw e; }
    if (!linked) tc.diagnostic('링크를 만들 수 없어 밖 링크 검사는 건너뜀');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('4-4. levelTally·tallyOnce: 그 모드로 거친 카드만 센다(깎은 까닭별·아래로 시작·걸림·올림). 목표마다 한 번만, 대상이 없는 모드는 빠진다', () => {
  const ok = { level: 'easy', title: '버튼', kind: 'build', files: ['src/b.js'], needs: [], done: '된다', not: '' };
  const cards = [
    { ...ok, id: 'k1', lvSeen: 'shadow', easyDown: 'shadow' },
    { ...ok, id: 'k2', lvSeen: 'shadow', big: true, lift: 1, liftUp: 'shadow' },
    { ...ok, id: 'k3', lvSeen: 'shadow', files: [] },
    { ...ok, id: 'k4', lvSeen: 'shadow', level: 'hard', lift: 2 },
    { ...ok, id: 'k5', lvSeen: 'shadow', lift: 1 },
    { ...ok, id: 'k6' }, // 자동 라우팅을 안 거친 카드
    { ...ok, id: 'k7', lvSeen: 'on', easyDown: 'on', lift: 1, liftUp: 'on' },
  ];
  assert.deepEqual(levelTally(cards, 'shadow'), { seen: 5, askedEasy: 4, easy: 2, down: { files: 1, done: 0, needs: 0, kind: 0, sensitive: 0, big: 1 }, lower: 1, blamed: 3, blamedEasy: 1, raised: 1 });
  assert.deepEqual(levelTally(cards, 'on'), { seen: 1, askedEasy: 1, easy: 1, down: { files: 0, done: 0, needs: 0, kind: 0, sensitive: 0, big: 0 }, lower: 1, blamed: 1, blamedEasy: 1, raised: 1 });
  assert.equal(levelTally(null, 'shadow').seen, 0);
  const m = { cards };
  assert.deepEqual(Object.keys(tallyOnce(m)), ['shadow', 'on']);
  assert.equal(m.lvTallied, true);
  assert.equal(tallyOnce(m), null, '두 번은 안 센다');
  assert.deepEqual(tallyOnce({ cards: [{ ...ok, id: 'k1' }] }), {}, '대상 카드가 없으면 빈 묶음');
  assert.equal(JSON.stringify(levelTally(cards, 'shadow')).includes('버튼'), false, '제목·경로는 넣지 않는다');
});

// ── 앱 수준(가짜 CLI) ──
let t = null;
before(async () => {
  t = await startTestApp();
  // 자동 라우팅을 보려고 Claude 를 로그인된 것으로 두고 모델 목록을 고정한다(실제 탐지는 안 한다)
  const reg = t.app.providers;
  reg.detected = { claude: { installed: true, loggedIn: true } };
  reg.modelCache = { claude: { at: Date.now(), version: '', list: [{ id: 'opus', label: 'Opus', tier: 'top' }, { id: 'sonnet', label: 'Sonnet', tier: 'balanced' }] } };
});
after(async () => { if (t) { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } } });

const S = (id) => t.app.store.getSession(id);
const idle = (sid) => !t.app.orch.ctx.has(sid);
const ctl = (sid, action, extra = {}) => t.api('POST', `/api/sessions/${sid}/control`, { action, ...extra });
const mk = async (name, role, extra = {}) => (await t.api('POST', '/api/agents', { name, role, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual', ...extra })).json;
const mkTeam = async (name, stages) => (await t.api('POST', '/api/teams', { name, stages })).json;
const shown = (c) => ({ goal: c.goal, criteria: c.criteria, outOfScope: c.outOfScope, userDecides: c.userDecides });
const done = (sid) => t.waitFor(() => idle(sid) && !['active', 'waiting'].includes(S(sid).mission.status), 60000, '목표 끝').catch((e) => {
  const s = S(sid);
  const run = s.runs.at(-1);
  throw new Error(`${e.message}: ${JSON.stringify({ status: s.mission?.status, hold: run?.hold || null, stages: run?.stages.map((x) => `${x.mission || x.label}:${x.status}`), log: (s.mission?.log || []).slice(-5).map((x) => x.text) })}`);
});
const waitHold = (sid, reason, kind) => t.waitFor(() => { const r = S(sid).runs.at(-1); return r?.hold?.reason === reason && r.hold.kind === kind && r; }, 30000, `${reason}/${kind} 대기`);
// 일 카드 팀: 조사(R, 진행자) → 빌드(B, 자동 라우팅·균형) → 검수(V). 카드 명단은 R·B(k1 은 R, k2 는 B)
async function team(tag, profile = 'balanced') {
  const r = await mk(`${tag}조사`, '조사');
  const b = await mk(`${tag}빌드`, '빌드', { routing: 'auto', routingProfile: profile });
  const v = await mk(`${tag}검수`, '검수');
  const tm = await mkTeam(`${tag}팀`, [{ label: '조사', agentIds: [r.id] }, { label: '빌드', agentIds: [b.id] }, { label: '검수', agentIds: [v.id] }]);
  return { r, b, v, tm };
}
// 카드 셋 팀(PLAN3): 조사(R) → 빌드 둘(B1·B2, 둘 다 자동 라우팅·균형) → 검수(V). k1 은 R, k2 는 B1(src/k2.js), k3 는 B2(src/k3.js)
async function team3(tag) {
  const r = await mk(`${tag}조사`, '조사');
  const b1 = await mk(`${tag}빌드1`, '빌드', { routing: 'auto', routingProfile: 'balanced' });
  const b2 = await mk(`${tag}빌드2`, '빌드', { routing: 'auto', routingProfile: 'balanced' });
  const v = await mk(`${tag}검수`, '검수');
  const tm = await mkTeam(`${tag}팀`, [{ label: '조사', agentIds: [r.id] }, { label: '빌드', agentIds: [b1.id, b2.id] }, { label: '검수', agentIds: [v.id] }]);
  return { r, b1, b2, v, tm };
}
// 요청 → 목표 카드 → 확인(일 카드로, 조사·회의 없이). signal: 목표 문장을 신호어가 든 것으로 고친다. seed(작업 폴더): 계획 전에 작업 폴더에 파일을 둔다
async function goal(teamId, signal, seed = null) {
  const s = (await t.api('POST', '/api/sessions', { teamId })).json;
  if (seed) seed(t.app.orch.cwdOf(S(s.id)));
  assert.equal((await t.api('PATCH', `/api/sessions/${s.id}`, { goalMode: true })).status, 200);
  await t.api('POST', `/api/sessions/${s.id}/messages`, { text: '정리해 줘' });
  await t.waitFor(() => S(s.id).mission?.status === 'draft' && idle(s.id), 20000, '목표 카드');
  const c = S(s.id).messages.findLast((m) => m.role === 'proposal' && m.kind === 'goal');
  const review = { reviewerId: c.review.reviewerId, droppable: c.review.droppable, drop: c.review.droppable.map((d) => d.index) };
  const prep = { research: false, meeting: false, lead: c.prep.lead.id, researchers: c.prep.research.who.map((w) => w.id), attendees: c.prep.meeting.who.map((w) => w.id) };
  const r = await t.api('POST', `/api/sessions/${s.id}/mission/confirm`, { missionId: S(s.id).mission.id, expected: shown(c), review, prep, work: 'cards', edited: { ...shown(c), goal: `${signal} 목표` } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return s.id;
}
const cardMsgs = (s, id) => s.messages.filter((m) => m.role === 'agent' && m.card?.id === id && !m.review);

const routeNote = (msg) => msg.blocks.find((x) => x.kind === 'notice' && x.text.startsWith('자동 라우팅 → '))?.text;
test('5. 기록만(기본): 실제 배정·알림은 끄기와 같고 route.level.would 만 남는다. 끄기는 route.level 도 요약도 없다. 고정 에이전트 카드는 route.level 없음', async () => {
  assert.equal(t.app.store.settings.levelRoute, 'shadow', '기본값은 기록만');
  const { tm } = await team('난도기록');
  const stats = () => structuredClone(t.app.store.usage.levelStats || {});
  const before = stats();
  // 같은 팀을 끄기로 먼저 한 번
  t.app.store.settings.levelRoute = 'off';
  let off;
  try {
    const sid0 = await goal(tm.id, 'PLANLEVEL');
    await done(sid0);
    off = cardMsgs(S(sid0), 'k2')[0];
    assert.equal(off.route.level, undefined, '끄기는 난도 기록 없음');
    assert.deepEqual(off.route.why, ['auto']);
    assert.ok(!S(sid0).mission.log.some((x) => x.kind === 'level'), '끄기는 요약 없음');
    assert.deepEqual(stats(), before, '끄기는 통계를 늘리지 않는다');
    assert.equal(S(sid0).mission.lvTallied, true);
  } finally { t.app.store.settings.levelRoute = 'shadow'; }
  const sid = await goal(tm.id, 'PLANLEVEL');
  await done(sid);
  const s = S(sid);
  const plan = s.messages.findLast((m) => m.role === 'proposal' && m.kind === 'plan');
  assert.deepEqual(plan.cards.map((c) => [c.id, c.level]), [['k1', 'normal'], ['k2', 'easy']], '계획 카드 메시지에도 난이도');
  assert.deepEqual(s.mission.cards.map((c) => [c.id, c.level]), [['k1', 'normal'], ['k2', 'easy']]);
  const k2 = cardMsgs(s, 'k2')[0];
  assert.deepEqual(k2.route.why, ['auto'], 'shadow 는 why 에 level-* 를 넣지 않는다');
  assert.equal(k2.route.level.mode, 'shadow');
  assert.equal(k2.route.level.level, 'easy');
  assert.equal(k2.route.level.profile, 'economy');
  assert.ok(k2.route.level.would?.model, JSON.stringify(k2.route.level));
  assert.notEqual(k2.route.level.would.model, k2.route.ran.model, '켰으면 다른 모델(한 단계 아래)이었다');
  assert.deepEqual(k2.route.ran, off.route.ran, '실제로 돈 AI 는 끄기와 같다');
  assert.ok(routeNote(off) && routeNote(k2) === routeNote(off), `알림도 끄기와 같다: ${routeNote(k2)} / ${routeNote(off)}`);
  assert.equal(cardMsgs(s, 'k1')[0].route.level, undefined, '고정 에이전트 카드는 난이도 기록 없음');
  const end = s.mission.log.find((x) => x.kind === 'level');
  assert.equal(end?.text, '난이도 맞춤(기록만): 쉬운 카드 1장이 켰다면 한 단계 아래로 시작했을 거야.', JSON.stringify(s.mission.log.map((x) => x.text)));
  // 통계(결정 0052): 목표 끝 줄과 같은 수가 기록만 몫에 더해진다(고정 에이전트 카드 k1 은 대상 아님)
  const now = stats();
  const d = (k) => (now.shadow?.[k] || 0) - (before.shadow?.[k] || 0);
  assert.equal(d('lower'), Number(/(\d+)장/.exec(end.text)[1]), '끝 줄의 장 수와 같다');
  assert.deepEqual([d('goals'), d('seen'), d('askedEasy'), d('easy'), d('blamed'), d('raised')], [1, 1, 1, 1, 0, 0]);
  assert.deepEqual(now.on, before.on, '켜기 몫은 그대로');
  assert.match(now.shadow.since, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(s.mission.lvTallied, true);
  assert.equal(tallyOnce(s.mission), null, '이미 센 목표는 다시 세지 않는다');
  const snap = (await t.api('GET', '/api/usage')).json;
  assert.deepEqual(snap.levelStats.shadow, now.shadow, '사용량 스냅숏에도 실린다');
  assert.ok(!JSON.stringify(now).includes('src/'), '경로는 저장하지 않는다');
});

test('5-1. 큰 파일: 작업 폴더의 600줄 파일을 맡는 쉬운 카드는 계획 카드·진행 카드에 big, 배정 기록 why 는 big 이고 보통으로 돈다. 끄기면 재지 않는다', async () => {
  const { tm } = await team('난도큰파일');
  const put600 = (cwd) => { fs.mkdirSync(path.join(cwd, 'src'), { recursive: true }); fs.writeFileSync(path.join(cwd, 'src', 'app.js'), 'line\n'.repeat(600)); };
  const bigOf = (mode) => Number(t.app.store.usage.levelStats?.[mode]?.down?.big) || 0;
  const big0 = bigOf('shadow');
  const sid = await goal(tm.id, 'PLANLEVEL', put600);
  await done(sid);
  const s = S(sid);
  assert.equal(bigOf('shadow'), big0 + 1, '기록만 통계에 큰 파일로 깎인 카드가 1장 더해진다');
  const plan = s.messages.findLast((m) => m.role === 'proposal' && m.kind === 'plan');
  const pk2 = plan.cards.find((c) => c.id === 'k2');
  assert.deepEqual([pk2.files, pk2.level, pk2.big], [['src/app.js'], 'easy', true], JSON.stringify(pk2));
  assert.equal(plan.cards.find((c) => c.id === 'k1').big, undefined, '쉬운 카드가 아니면 재지 않는다');
  assert.equal(s.mission.cards.find((c) => c.id === 'k2').big, true);
  const lv = cardMsgs(s, 'k2')[0].route.level;
  assert.deepEqual([lv.asked, lv.level, lv.why, lv.profile], ['easy', 'normal', 'big', 'balanced'], JSON.stringify(lv));
  assert.ok(!s.mission.log.some((x) => x.kind === 'level'), '아래로 시작한 카드가 없으면 요약 없음');
  // 끄기: 같은 파일이 있어도 재지 않는다
  t.app.store.settings.levelRoute = 'off';
  try {
    const sid2 = await goal(tm.id, 'PLANLEVEL', put600);
    await done(sid2);
    assert.equal(S(sid2).mission.cards.find((c) => c.id === 'k2').big, undefined);
  } finally { t.app.store.settings.levelRoute = 'shadow'; }
  // 켜기: 큰 파일 카드는 실제로도 아래로 내려가지 않는다(why 에 level-easy 없음), 켜기 통계에 big 이 더해진다
  t.app.store.settings.levelRoute = 'on';
  try {
    const on0 = bigOf('on');
    const sid3 = await goal(tm.id, 'PLANLEVEL', put600);
    await done(sid3);
    const s3 = S(sid3);
    assert.equal(s3.mission.cards.find((c) => c.id === 'k2').big, true);
    const r3 = cardMsgs(s3, 'k2')[0].route;
    assert.ok(!r3.why.includes('level-easy'), JSON.stringify(r3.why));
    assert.deepEqual([r3.level.mode, r3.level.level, r3.level.why], ['on', 'normal', 'big'], JSON.stringify(r3.level));
    assert.equal(bigOf('on'), on0 + 1, '켜기 통계에 큰 파일로 깎인 카드가 1장 더해진다');
  } finally { t.app.store.settings.levelRoute = 'shadow'; }
});

test('6. 켜기: 자동 라우팅 에이전트의 쉬운 카드가 한 단계 아래 프로필로 돌고 why 에 level-easy, 알림에 까닭', async () => {
  const { tm } = await team('난도켜기');
  // 같은 팀 모양으로 기록만일 때 원래 고른 모델과 켰으면 고를 모델을 먼저 본다
  const sid0 = await goal(tm.id, 'PLANLEVEL');
  await done(sid0);
  const shadow = cardMsgs(S(sid0), 'k2')[0].route;
  t.app.store.settings.levelRoute = 'on';
  try {
    const sid = await goal(tm.id, 'PLANLEVEL');
    await done(sid);
    const s = S(sid);
    const k2 = cardMsgs(s, 'k2')[0];
    assert.deepEqual(k2.route.why, ['auto', 'level-easy']);
    assert.equal(k2.route.level.mode, 'on');
    assert.equal(k2.route.level.level, 'easy');
    assert.equal(k2.route.level.profile, 'economy');
    assert.equal(k2.route.level.would, undefined);
    assert.equal(k2.route.ran.model, shadow.level.would.model, '기록만의 "켰으면" 모델로 실제로 돈다');
    assert.notEqual(k2.route.ran.model, shadow.ran.model);
    const note = k2.blocks.find((x) => x.kind === 'notice' && x.text.startsWith('자동 라우팅 → '));
    assert.ok(note?.text.endsWith(' (쉬운 카드라 한 단계 아래로 시작)'), JSON.stringify(note));
    assert.equal(cardMsgs(s, 'k1')[0].route.level, undefined, '고정 에이전트는 그대로');
    assert.ok(s.mission.log.some((x) => x.kind === 'level' && x.text === '난이도 맞춤: 쉬운 카드 1장을 한 단계 아래로 시작, 0장을 판정 뒤 올렸어.'), JSON.stringify(s.mission.log.map((x) => x.text)));
  } finally { t.app.store.settings.levelRoute = 'shadow'; }
});

test('7. 판정 뒤 올리기(기록만): 자동 라우팅 카드 둘 중 불합격 근거에 파일이 나온 카드만 lift 1, 다른 자동 카드는 0. 진행 기록은 "켰다면", 다음 차례 배정 기록에 lift', async () => {
  const { tm } = await team3('난도올림');
  const sid = await goal(tm.id, 'PLAN3 PLANLEVEL REVIEWFILEK2');
  await done(sid);
  const s = S(sid);
  assert.equal(s.mission.returns, 1, JSON.stringify(s.mission.log.map((x) => x.text)));
  const by = Object.fromEntries(s.mission.cards.map((c) => [c.id, c]));
  assert.deepEqual([by.k2.files, by.k3.files], [['src/k2.js'], ['src/k3.js']]);
  assert.equal(by.k2.lift, 1);
  assert.equal(by.k2.liftAt, 1);
  assert.equal(by.k2.liftUp, 'shadow');
  assert.equal(by.k3.lift || 0, 0, '근거에 안 나온 자동 라우팅 카드는 그대로');
  assert.equal(by.k1.lift || 0, 0);
  const logs = s.mission.log.map((x) => x.text);
  assert.ok(s.mission.log.some((x) => x.kind === 'return' && x.text === 'k2: 기록만: 켰다면 다음엔 한 단계 올렸을 거야(경제 → 균형)'), JSON.stringify(logs));
  assert.ok(!logs.some((x) => x.includes('다음엔 한 단계 올려(')), '기록만에서는 올렸다고 쓰지 않는다');
  const k2s = cardMsgs(s, 'k2');
  assert.equal(k2s.at(-1).route.level.lift, 1, '되돌림 차례는 올린 단계로 계산');
  assert.equal(k2s.at(-1).route.level.profile, 'balanced');
  assert.equal(cardMsgs(s, 'k3').at(-1).route.level.lift, 0);
});

test('7-1. 맨 위 단계(최고 프로필·보통 카드): 켜기에서 걸려도 칸이 안 올라 요약에 세지 않고 "이미 맨 위" 한 줄', async () => {
  const { tm } = await team('난도맨위', 'best');
  t.app.store.settings.levelRoute = 'on';
  try {
    const sid = await goal(tm.id, 'REVIEWFILE1');
    await done(sid);
    const m = S(sid).mission;
    const k2 = m.cards.find((c) => c.id === 'k2');
    assert.equal(k2.level, 'normal');
    assert.equal(k2.lift, 1);
    assert.equal(k2.liftUp, undefined, '칸은 그대로');
    assert.ok(m.log.some((x) => x.kind === 'return' && x.text === 'k2: 이미 맨 위 단계라 같은 단계로 다시 해'), JSON.stringify(m.log.map((x) => x.text)));
    assert.ok(!m.log.some((x) => x.kind === 'level'), '쉬운 카드도 실제로 오른 카드도 없으면 요약 없음');
  } finally { t.app.store.settings.levelRoute = 'shadow'; }
});

test('7-2. 같은 모델이라 한 칸 더 건너뛰어 맨 위를 돈 카드가 두 번째로 떨어지면: 이름상 칸이 아니라 실제로 돈 칸에서 "이미 맨 위" 한 줄', async () => {
  // 모델 하나·노력 하나뿐이라 어느 칸이든 같은 모델·노력 → 첫 올림(경제 → 균형)에서 균형이 경제와 같아 최고까지 한 칸 더 건너뛴다
  const reg = t.app.providers;
  const keep = reg.modelCache.claude;
  reg.modelCache.claude = { at: Date.now(), version: '', list: [{ id: 'opus', label: 'Opus', tier: 'top', efforts: ['high'] }] };
  t.app.store.settings.levelRoute = 'on';
  try {
    const { tm } = await team('난도건너뜀');
    const sid = await goal(tm.id, 'PLANLEVEL REVIEWFILE2');
    await waitHold(sid, 'mission', 'verdict'); // 2회차도 불합격(자동 되돌림 1번을 다 써서 묻는다)
    const k2a = S(sid).mission.cards.find((c) => c.id === 'k2');
    assert.deepEqual([k2a.level, k2a.lift, k2a.liftStep], ['easy', 1, { at: 2, profile: 'balanced' }], '첫 올림 뒤 실제로는 한 칸 더 건너뛴 칸(최고)을 돌았다. lift 는 올린 횟수');
    const lv1 = cardMsgs(S(sid), 'k2').at(-1).route.level;
    assert.deepEqual([lv1.lift, lv1.profile], [1, 'best'], JSON.stringify(lv1));
    assert.equal((await ctl(sid, 'more')).json.ok, true); // 한 번 더(두 번째 되돌림)
    await done(sid);
    const m = S(sid).mission;
    const logs = m.log.map((x) => x.text);
    assert.ok(logs.includes('k2: 판정에서 이 카드 탓으로 떨어져 다음엔 한 단계 올려(경제 → 균형)'), JSON.stringify(logs));
    assert.ok(logs.includes('k2: 이미 맨 위 단계라 같은 단계로 다시 해'), JSON.stringify(logs));
    assert.ok(!logs.some((x) => x.includes('균형 → 최고')), '이름상 칸(균형 → 최고)으로 적지 않는다');
    assert.equal(m.returns, 2);
    const k2b = m.cards.find((c) => c.id === 'k2');
    assert.equal(k2b.lift, 2, 'lift 는 올린 횟수(내보내기·배정 기록과 같은 뜻)');
    assert.deepEqual(k2b.liftStep, { at: 3, profile: 'balanced' }, '칸은 실제 칸(2)에서 하나 더(사다리 끝이라 고르는 칸은 그대로 최고)');
  } finally {
    reg.modelCache.claude = keep;
    t.app.store.settings.levelRoute = 'shadow';
  }
});

test('8. 판정 뒤 올리기: 걸린 기준이 확인 못 함뿐이면 아무 카드도 안 올리고 줄도 없다', async () => {
  const { tm } = await team('난도모름');
  const sid = await goal(tm.id, 'PLANLEVEL REVIEWUNK');
  await waitHold(sid, 'mission', 'verdict');
  assert.equal((await ctl(sid, 'more')).json.ok, true); // 한 번 더(되돌림)
  await t.waitFor(() => S(sid).mission.returns === 1, 30000, '되돌림');
  await waitHold(sid, 'mission', 'verdict');
  const m = S(sid).mission;
  assert.deepEqual(m.cards.map((c) => c.lift || 0), [0, 0]);
  assert.ok(!m.log.some((x) => /단계는 그대로 다시 해|한 단계 올려/.test(x.text)), JSON.stringify(m.log.map((x) => x.text)));
  await ctl(sid, 'stop');
  await t.waitFor(() => idle(sid), 30000, '멈춤');
});
