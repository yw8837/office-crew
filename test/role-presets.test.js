// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 역할 틀(결정 0043): 역할마다 기본 권한·붙는 스킬·웹 검색·목표 모드에서 맡는 일 카드 종류를 한 표(public/js/role-presets.js)에 두고 서버와 화면이 같이 쓴다.
// 새 에이전트는 화면에서 역할을 고를 때만 틀이 채워지고(서버 API 는 조사 틀만, 지금까지와 같다), 이미 있는 에이전트는 "틀 적용"을 눌렀을 때만 바뀐다.
// 카드 배정이 틀·권한과 어긋나면 계획 카드가 경고만 한다(가짜 CLI, 실제 AI 사용량 0)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { bindLang, tr } from '../server/i18n.js';
import { CARD_KINDS } from '../server/mission.js';
import { cleanTeamDraft } from '../server/teamdoc.js';
import * as routing from '../server/routing.js';
import en from '../public/js/i18n/en.js';
import zh from '../public/js/i18n/zh.js';
import ja from '../public/js/i18n/ja.js';
import { ROLE_PRESETS, ROLE_LIST, PERM_ORDER, roleKind, isResearchRole, presetKind, rolePreset, roleWeb, webScope, cardFit, cardWarn, presetChanges, presetName, presetDesc, permRank } from '../public/js/role-presets.js';
import { startTestApp } from './helpers.js';

bindLang(() => 'ko');
let t = null;
const app = async () => (t ||= await startTestApp());
after(async () => { if (t) { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } } });

test('틀 표: 요구한 역할(조사·기획·마케팅·글쓰기·개발·검수)이 다 있고 값이 알맞다', () => {
  for (const k of ['research', 'analysis', 'marketing', 'writing', 'build', 'review']) assert.ok(ROLE_PRESETS[k], k);
  for (const [k, p] of Object.entries(ROLE_PRESETS)) {
    assert.ok(PERM_ORDER.includes(p.permission), `${k} 권한`);
    assert.ok(p.cards.length > 0 && p.cards.every((c) => CARD_KINDS.includes(c)), `${k} 카드 종류는 서버의 카드 종류 안`);
    assert.ok(presetName(tr, k) && presetDesc(tr, k), `${k} 이름·설명`);
    assert.ok(Object.isFrozen(p) && Object.isFrozen(p.cards), `${k} 표는 바꿀 수 없다`);
  }
  // 조사 틀은 파일을 고치는 카드를 맡지 않고, 웹 검색은 조사 틀만
  assert.deepEqual(ROLE_PRESETS.research.cards.filter((c) => ['write', 'build'].includes(c)), []);
  assert.deepEqual(Object.entries(ROLE_PRESETS).filter(([, p]) => p.web).map(([k]) => k), ['research']);
  assert.equal(ROLE_PRESETS.research.skills, 'research');
});

test('역할 이름 → 틀: 네 언어, 마케팅은 조사·검수·개발 낱말이 없을 때만, 모르는 역할은 틀 없음', () => {
  const cases = [['조사', 'research'], ['Researcher', 'research'], ['调研', 'research'], ['기획', 'analysis'], ['Planner', 'analysis'], ['마케팅', 'marketing'], ['Marketing', 'marketing'],
    ['홍보 글쓰기', 'marketing'], ['营销', 'marketing'], ['マーケティング', 'marketing'], ['마케팅 기획', 'marketing'], ['광고 조사', 'research'], ['글쓰기', 'writing'], ['翻訳', 'writing'],
    ['개발', 'build'], ['Developer', 'build'], ['検証', 'review'], ['검수', 'review'], ['정리', 'organize'], ['아무거나', null], ['', null]];
  for (const [role, kind] of cases) assert.equal(presetKind(role), kind, role);
  // 라우팅의 역할 종류는 그대로(마케팅은 종류가 없어 general)
  assert.equal(roleKind('마케팅'), 'general');
});

test('조사 틀의 "자동 판단"은 좁은 판정만: 검색 같은 넓은 낱말만 있는 역할은 기본 권한(스킬·웹 검색은 넓은 판정 그대로)', () => {
  assert.equal(rolePreset('조사').permission, 'auto');
  assert.equal(rolePreset('Research').permission, 'auto');
  const search = rolePreset('검색');
  assert.equal(search.kind, 'research');
  assert.equal(search.permission, 'default');
  assert.equal(search.web, true);
  assert.equal(isResearchRole('검색'), false);
  assert.equal(roleWeb('검색'), true);
  assert.equal(roleWeb('개발'), false);
  assert.equal(roleWeb('아무거나'), false);
});

test('서버·화면이 같은 역할 판정을 쓴다(라우팅이 이 모듈을 다시 내보냄)', () => {
  assert.equal(routing.roleKind, roleKind);
  assert.equal(routing.isResearchRole, isResearchRole);
});

test('역할 목록의 모든 낱말은 네 언어(한·영·중·일)로 바꿔도 같은 틀이 나온다', () => {
  for (const word of ROLE_LIST) {
    const want = presetKind(word);
    for (const [lang, dict] of Object.entries({ en, zh, ja })) {
      assert.ok(dict[word], `${lang} 사전에 "${word}"`);
      assert.equal(presetKind(dict[word]), want, `${word} → ${lang} "${dict[word]}"`);
    }
  }
  // 목록이 틀 일곱 가운데 여섯을 덮고, 디자인은 아직 틀이 없다
  assert.deepEqual([...new Set(ROLE_LIST.map(presetKind))].sort(), [null, 'analysis', 'build', 'marketing', 'organize', 'research', 'review', 'writing'].sort());
  assert.equal(presetKind('디자인'), null);
});

test('기획 낱말: 일본어 企画·중국어 策划·规划·企划도 기획(라우팅도 같이), 영어 design 은 틀 없음(라우팅은 분석 그대로)', () => {
  for (const w of ['企画', '企画担当', '策划', '规划', '企划']) { assert.equal(presetKind(w), 'analysis', w); assert.equal(roleKind(w), 'analysis', w); }
  for (const w of ['Design', 'Designer', 'UI design']) { assert.equal(presetKind(w), null, w); assert.equal(roleKind(w), 'analysis', `${w}: 라우팅`); }
  assert.equal(rolePreset('Designer'), null, '읽기 전용 기획 틀로 떨어지지 않음');
});

test('틀 고르기의 영어 낱말은 낱말 머리에서만, 개발은 낱말 전체만', () => {
  for (const w of ['devil', 'DevRel', 'Decoder', 'encoder', 'pretest', 'replan']) assert.notEqual(presetKind(w), 'build', w);
  for (const [w, k] of [['dev', 'build'], ['Developer', 'build'], ['Web developer', 'build'], ['coder', 'build'], ['Coding', 'build'], ['Builder', 'build'],
    ['tester', 'review'], ['QA', 'review'], ['Code reviewer', 'review'], ['Planner', 'analysis'], ['Translator', 'writing'], ['Organizer', 'organize'], ['Researcher', 'research']]) assert.equal(presetKind(w), k, w);
});

test('웹 검색 범위: 조사 역할이고 권한이 읽기 전용·기본이면 보통 실행에도, 파일을 고칠 수 있는 권한(조사 틀의 자동 판단 포함)이면 목표 조사 차례만', () => {
  assert.equal(webScope('조사', 'auto'), 'goal', '조사 틀의 기본값은 보통 실행 웹 검색이 꺼짐');
  assert.equal(webScope('조사', 'edit'), 'goal');
  assert.equal(webScope('조사', 'plan'), 'all');
  assert.equal(webScope('검색', 'default'), 'all');
  assert.equal(webScope('개발', 'plan'), 'off');
  assert.equal(webScope('조사', 'plan', false), 'setting');
  assert.match(presetDesc(tr, 'research'), /보통 실행에는 권한이 읽기 전용·기본일 때만/);
});

test('카드 배정 대조: 틀이 맡지 않는 종류 → role, 파일을 고치는 카드인데 권한이 못 고침 → perm, 맞으면 빈 값', () => {
  assert.equal(cardFit({ role: '조사', permission: 'auto' }, 'build'), 'role');
  assert.equal(cardFit({ role: '조사', permission: 'auto' }, 'research'), '');
  assert.equal(cardFit({ role: '기획', permission: 'plan' }, 'write'), 'role');
  assert.equal(cardFit({ role: '개발', permission: 'plan' }, 'build'), 'perm');
  assert.equal(cardFit({ role: '개발', permission: 'default' }, 'write'), 'perm');
  assert.equal(cardFit({ role: '개발', permission: 'edit' }, 'build'), '');
  assert.equal(cardFit({ role: '아무거나', permission: 'default' }, 'build'), 'perm', '틀이 없어도 권한은 본다');
  assert.equal(cardFit({ role: '아무거나', permission: 'default' }, 'check'), '');
  assert.equal(cardFit(null, 'build'), '', '없는 에이전트는 경고 안 함');
});

test('계획 카드 경고: 지금 목표의 기다림·도는 중·막힘 카드만, 윗등급에게 넘긴 뒤엔 지금 담당으로, 바깥 카드는 안 봄', () => {
  const agents = { r: { id: 'r', name: '조사이', role: '조사', permission: 'auto' }, d: { id: 'd', name: '개발이', role: '개발', permission: 'edit' } };
  const of = (id) => agents[id] || null;
  const card = { id: 'k1', kind: 'build', ownerId: 'r' }; // 계획 때 사본: 조사 담당에게 만들기 카드
  assert.deepEqual(cardWarn(card, { ...card, status: 'waiting' }, of), { why: 'role', agent: agents.r });
  assert.equal(cardWarn(card, { ...card, status: 'running', ownerId: 'd', raised: [{ from: 'r', to: 'd' }] }, of), null, '넘겨받은 개발 담당은 맞음');
  assert.equal(cardWarn({ ...card, ownerId: 'd' }, { ...card, ownerId: 'r', status: 'blocked' }, of).agent, agents.r, '사본이 아니라 지금 담당');
  for (const st of ['done', 'skipped', 'hole']) assert.equal(cardWarn(card, { ...card, status: st }, of), null, `끝난 카드(${st})`);
  assert.equal(cardWarn(card, undefined, of), null, '지난 목표의 계획 카드(지금 목표에 없음)');
  assert.equal(cardWarn(card, { ...card, status: 'waiting', outside: { name: '밖' } }, of), null, '바깥 참가자');
  assert.equal(cardWarn(card, { ...card, status: 'waiting', ownerId: 'gone' }, of), null, '지운 에이전트');
});

test('문서로 짠 팀 초안: 틀이 파일 편집 허용인 역할에만 편집 권한을 제안', () => {
  const catalog = { providers: [{ id: 'claude', label: 'Claude', loggedIn: true, efforts: ['high'] }], models: { claude: [{ id: 'opus', label: 'Opus', tier: 'top', efforts: ['high'] }] } };
  const suggest = (role) => cleanTeamDraft({ name: '팀', agents: [{ name: 'a', role, provider: 'claude', model: 'opus' }], stages: [{ label: '작업', agents: ['a'] }] }, { catalog, agents: [] }).agents[0].suggest;
  for (const r of ['개발', '글쓰기', '마케팅', '정리']) assert.equal(suggest(r), 'edit', r);
  for (const r of ['조사', '기획', '검수', '디자인']) assert.equal(suggest(r), undefined, r);
});

test('틀 적용으로 바뀌는 것: 권한이 올라가는지, 더할 스킬만(이미 켠 스킬은 빼지 않음)', () => {
  const a = { role: '개발', permission: 'default', skills: ['x'] };
  const ch = presetChanges(a, rolePreset('개발'), []);
  assert.deepEqual(ch.permission, { from: 'default', to: 'edit', up: true });
  assert.deepEqual(ch.skills, []);
  const down = presetChanges({ role: '기획', permission: 'full', skills: [] }, rolePreset('기획'), []);
  assert.deepEqual(down.permission, { from: 'full', to: 'plan', up: false });
  const same = presetChanges({ role: '조사', permission: 'auto', skills: ['s1'] }, rolePreset('조사'), ['s1', 's2', 's2']);
  assert.equal(same.permission, null);
  assert.deepEqual(same.skills, ['s2']);
  assert.ok(permRank('auto') > permRank('edit') && permRank('edit') > permRank('default') && permRank('default') > permRank('plan'));
});

test('API 로 만들 때(화면 밖): 조사 틀만 권한을 채우고, 다른 틀의 높은 권한은 몰래 채우지 않는다', async () => {
  await app();
  const mk = async (role, extra = {}) => (await t.api('POST', '/api/agents', { name: `틀 ${role}`, role, provider: 'claude', routing: 'manual', ...extra })).json;
  assert.equal((await mk('조사')).permission, 'auto');
  assert.equal((await mk('검색')).permission, 'default', '넓은 낱말만이면 기본');
  assert.equal((await mk('개발')).permission, 'default', '개발 틀(파일 편집 허용)은 화면에서 보고 고를 때만');
  assert.equal((await mk('마케팅')).permission, 'default');
  assert.equal((await mk('조사', { permission: 'plan' })).permission, 'plan', '보낸 값은 그대로');
  // 이미 있는 에이전트의 역할을 바꿔도 권한은 그대로(틀 적용을 누르지 않으면 바뀌지 않는다)
  const a = await mk('기획', { permission: 'plan' });
  const r = await t.api('PUT', `/api/agents/${a.id}`, { ...a, role: '개발' });
  assert.equal(r.status, 200);
  assert.equal(r.json.permission, 'plan');
  // 스킬 기본값 라우트는 같은 표로(조사 틀만 조사 스킬 종류)
  assert.equal((await t.api('GET', '/api/skill-defaults?role=%EC%A1%B0%EC%82%AC')).json.kind, 'research');
  assert.equal((await t.api('GET', '/api/skill-defaults?role=%EA%B0%9C%EB%B0%9C')).json.kind, '');
});
