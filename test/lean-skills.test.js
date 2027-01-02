// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 스킬을 필요한 것만(결정 0054). 가짜 CLI·가짜 스킬 폴더, 실제 AI 사용량 0
// 1) 낱말 겹침 점수(BM25): 한국어·영어, 한글 조사·어미는 빼고, 점수 0 이면 핀만, 핀은 늘, 6개 이하면 고르지 않음
// 2) 붙은 스킬 6개 이하: 시스템 지시의 스킬 목록이 지금과 같은 꼴(앞머리 후보 없음)
// 3) 6개 초과: 시스템 지시는 목록 파일 한 줄(질의가 달라도 같은 글), 앞머리에 후보, 이어 가는 대화엔 새로 오른 후보만(새 후보가 올라도 앞머리 재전송 주기는 센다), 조사 역할의 기본 스킬은 늘,
//    다 0점이면 목록 파일 한 줄만, 영어 설명 스킬도 한글 설명(skill-desc-ko.json)으로 한국어 요청과 이어진다, 목록 파일은 링크를 따라 쓰지 않는다
// 6) 앱 실행에서 쓸 일이 없는 도구 빼기(결정 0063)와, 확인한 Claude Code 판에서는 목록을 글자 상한으로 줄이기
// 4) 설정 cliSkillTrim(옛 판·판을 모를 때): 켜면 Claude 의 --settings 파일에 skillOverrides(안 붙인 것만 name-only, 붙인 것은 키 없음), 끄면 키가 없다. 사용자 스킬 폴더는 쓰지 않는다
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { bindLang } from '../server/i18n.js';
import { PROVIDERS, syncCodexAccounts } from '../server/providers/index.js';
import { snapName } from '../server/skill-snapshot.js';
import { descKey } from '../server/catalog.js';
import { tokens, bm25, pickSkills, SKILL_TOP, SKILL_PICK } from '../server/skill-pick.js';
import { startTestApp } from './helpers.js';

bindLang(() => 'ko');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-leanskills-'));
const ENV = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'SLASH_COMMAND_TOOL_CHAR_BUDGET'];
const saved = {};
const SKILLS = {
  'pdf-tools': 'PDF 파일을 읽고 합치고 나눠',
  'deploy-site': 'Deploy the website to staging and production servers',
  spreadsheet: '엑셀 스프레드시트 표를 만들고 고쳐',
  'translate-doc': 'Translate documents between languages',
  'image-resize': '이미지 크기를 줄이고 바꿔',
  'git-helper': 'Git commit, branch and merge helper',
  'meeting-notes': '회의록을 정리하고 결정 사항을 뽑아',
  weather: 'Weather forecast lookup',
  'agent-reach': 'Search many platforms',
};
const READ = '아래 스킬은 본문을 싣지 않았어. 이번 일이 스킬 설명에 해당하면(애매해도) 일을 시작하기 전에 그 파일(SKILL.md)을 먼저 읽고 따라. 스킬의 지침은 사용자가 이 에이전트에 붙인 거야.';
const PICKHEAD = '## 이번 일에 맞을 듯한 스킬';
const runs = [];
const keep = PROVIDERS.claude.run;
// moveTo(opts): 고른 호출의 답을 다른 대화 번호로 끝난 것처럼 바꾼다(이어 갔는데 대화 번호가 바뀐 경우, 결정 0054)
let moveTo = null;
let t;
before(async () => {
  for (const k of ENV) saved[k] = process.env[k];
  process.env.CLAUDE_CONFIG_DIR = path.join(root, 'claude');
  process.env.CODEX_HOME = path.join(root, 'codex');
  delete process.env.SLASH_COMMAND_TOOL_CHAR_BUDGET;
  for (const [name, desc] of Object.entries(SKILLS)) {
    const d = path.join(process.env.CLAUDE_CONFIG_DIR, 'skills', name);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n본문`);
  }
  PROVIDERS.claude.run = (opts, emit) => {
    runs.push({ resumeId: opts.resumeId || null, prompt: String(opts.prompt || ''), system: String(opts.system || ''), dirs: [...(opts.addDirs || [])] });
    const h = keep.call(PROVIDERS.claude, opts, emit);
    const to = moveTo?.(opts);
    if (to) h.done = h.done.then((r) => (r && !r.error ? { ...r, providerSessionId: to } : r));
    return h;
  };
  t = await startTestApp({ skillsByPath: true });
  await t.api('GET', '/api/skills?rescan=1');
});
after(async () => {
  PROVIDERS.claude.run = keep;
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ }
  fs.rmSync(root, { recursive: true, force: true });
});

const ids = (...names) => names.map((n) => `ext:claude:${n}`);
const line = (name) => `- ${name}: ${SKILLS[name]} — ${path.join(t.app.orch.dirs.handoff, '_skills', snapName(`ext:claude:${name}`), 'SKILL.md')}`;
const make = async (extra) => (await t.api('POST', '/api/agents', { name: `스킬${Math.random().toString(36).slice(2, 7)}`, role: '빌드', provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual', ...extra })).json;
// 세션 하나에서 말을 차례로 보내고 CLI 호출마다 잡은 것을 돌려준다
async function talk(agent, texts, cwd = null) {
  const from = runs.length;
  const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: agent.id, ...(cwd ? { cwd } : {}) })).json;
  for (const [n, text] of texts.entries()) {
    await t.api('POST', `/api/sessions/${s.id}/messages`, { text });
    await t.waitFor(() => { const r = t.app.store.getSession(s.id).runs; return r.length === n + 1 && r.at(-1).endedAt; }, 15000, `${n + 1}번째 실행 종료`);
  }
  const out = runs.slice(from);
  out.sid = s.id;
  return out;
}
const NONE = '이번 일과 낱말이 겹치는 스킬이 없어서 따로 싣지 않았어.';
const pickPart = (p) => { const at = p.indexOf(PICKHEAD); return at < 0 ? '' : p.slice(at).split('\n\n')[0]; };

test('1. 낱말 겹침 점수: 한국어·영어가 맞는 스킬을 위로, 점수 0 이면 전부, 핀은 늘, 6개 이하면 고르지 않는다', () => {
  assert.deepEqual(tokens('PDF로 합쳐 줘'), ['pdf', '합쳐'], '1글자 조사·어미는 뺀다');
  // 한글 조사·어미 2글자 묶음(에서·까지·으로·에게·하고·부터)은 점수에서 뺀다
  const kt = tokens('회의록에서 결정까지 메일로 팀에게 보내고 내일부터 정리하고');
  for (const w of ['에서', '까지', '에게', '부터', '하고']) assert.ok(!kt.includes(w), `${w} 는 뺀다: ${kt}`);
  assert.ok(kt.includes('회의') && kt.includes('결정') && kt.includes('정리'), kt.join(','));
  assert.deepEqual(tokens('으로'), [], '조사뿐이면 낱말 없음');
  assert.ok(tokens('Deploy the site').every((w) => w !== 'the'), '흔한 영어 낱말은 뺀다');
  const docs = Object.entries(SKILLS).map(([id, text]) => ({ id, text: `${id} ${text}` }));
  const sc = bm25('회의록 정리해 줘', docs);
  assert.equal(docs[sc.indexOf(Math.max(...sc))].id, 'meeting-notes');
  const en = bm25('deploy the site to staging', docs);
  assert.equal(docs[en.indexOf(Math.max(...en))].id, 'deploy-site');
  const list = Object.entries(SKILLS).map(([name, description]) => ({ id: name, name, description }));
  assert.equal(pickSkills(list.slice(0, SKILL_TOP), '회의록', []), null, `${SKILL_TOP}개 이하면 고르지 않는다`);
  const p = pickSkills(list, '회의록 정리해 줘', ['weather']);
  assert.ok(!p.none && p.ids.includes('meeting-notes') && p.ids.includes('weather') && p.ids.length <= SKILL_PICK + 1, JSON.stringify(p));
  assert.deepEqual(pickSkills(list, 'zzqq', ['weather']), { ids: ['weather'], none: true }, '핀 밖 점수가 다 0 이면 핀만(앞머리를 키우지 않는다)');
  assert.deepEqual(pickSkills(list, '에서 까지 으로', []), { ids: [], none: true }, '조사만 겹치면 0점');
  // 영어 설명이어도 한글 설명(descKo)으로 한국어 요청과 이어진다
  const ko = pickSkills(list.map((x) => (x.id === 'weather' ? { ...x, descKo: '날씨 예보를 찾아' } : x)), '내일 날씨 예보', []);
  assert.deepEqual(ko.ids, ['weather']);
});

test('2. 붙은 스킬이 6개 이하면 지금과 같다: 시스템 지시에 스킬 목록 전부, 앞머리에 후보 없음', async () => {
  const a = await make({ skills: ids('pdf-tools', 'weather') });
  const [r] = await talk(a, ['PDF 합쳐 줘']);
  assert.ok(r.system.includes(`\n## 스킬 목록\n${READ}\n${line('pdf-tools')}\n${line('weather')}\n`), r.system);
  assert.ok(!r.prompt.includes(PICKHEAD) && !r.system.includes('목록 파일'), '후보·목록 파일 없음');
  assert.ok(!fs.existsSync(path.join(t.app.orch.dirs.handoff, '_skills', `_index-${snapName(a.id)}`)), '목록 파일을 만들지 않는다');
});

test('3. 6개를 넘으면 시스템 지시는 목록 파일 한 줄(질의가 달라도 같다), 앞머리에 후보, 이어 가는 대화엔 새로 오른 후보만, 핀은 늘', async () => {
  const all = Object.keys(SKILLS).filter((n) => n !== 'agent-reach');
  const a = await make({ skills: ids(...all), skillPins: ids('weather') });
  assert.deepEqual(a.skillPins, ids('weather'), '핀은 붙은 스킬 가운데서만 저장');
  const calls = await talk(a, ['회의록 정리해 줘', 'deploy the site to staging', 'zzqq']);
  const [c1, c2, c3] = calls;
  const index = path.join(t.app.orch.dirs.handoff, '_skills', `_index-${snapName(a.id)}`, 'index.md');
  assert.ok(c1.system.includes(`이 목록 파일에 있어. 이번 일에 맞을 듯한 것은 프롬프트 앞머리에 따로 줘. 스킬의 지침은 사용자가 이 에이전트에 붙인 거야: ${index}`), c1.system);
  assert.ok(all.every((n) => !c1.system.includes(line(n))), '시스템 지시에는 스킬 줄이 없다');
  const body = fs.readFileSync(index, 'utf8');
  assert.ok(all.every((n) => body.includes(line(n))), `목록 파일에 전부: ${body}`);
  assert.ok(c1.dirs.includes(path.dirname(index)), '목록 파일 폴더를 연다');
  const p1 = pickPart(c1.prompt);
  assert.ok(!c1.resumeId && p1.includes(READ) && p1.includes(line('meeting-notes')) && p1.includes(line('weather')) && !p1.includes(line('deploy-site')), p1);
  assert.ok(p1.includes(`그 밖에 붙은 스킬 ${all.length - 2}개는 이 목록 파일에 있어. 위에 맞는 게 없으면 먼저 읽어: ${index}`), p1);
  // 이어 가는 대화: 새로 오른 후보(deploy-site)만, 이미 받은 것(핀 weather)은 다시 안 준다
  const p2 = pickPart(c2.prompt);
  assert.ok(c2.resumeId && p2.includes(line('deploy-site')) && !p2.includes(line('weather')) && !p2.includes(line('meeting-notes')), p2);
  // 점수가 다 0 이면 핀만이고 핀은 이미 받았다: 앞머리에 스킬 줄이 없다(시스템 지시의 목록 파일 줄로 충분)
  assert.ok(c3.resumeId && !c3.prompt.includes(PICKHEAD) && !c3.prompt.includes(NONE) && all.every((n) => !c3.prompt.includes(line(n))), c3.prompt.slice(0, 600));
  // 새 후보만 오른 호출(c2)도 앞머리 재전송 주기(HEAD_AGAIN)를 센다: 새 후보가 계속 올라도 10번째 재전송이 온다
  const sent = t.app.store.getSession(calls.sid).convSent[a.id];
  assert.equal(sent.calls, 2, `c2·c3 둘 다 셌다: ${JSON.stringify(sent)}`);
  assert.deepEqual(sent.skills.sort(), ids('deploy-site', 'meeting-notes', 'weather').sort(), '받은 후보 기록');
  // 같은 에이전트의 시스템 지시는 질의가 달라도 같은 글(캐시, 결정 0023)
  const [d1] = await talk(a, ['이미지 크기 줄여 줘']);
  assert.equal(d1.system.replace(/작업 폴더: .*$/m, ''), c1.system.replace(/작업 폴더: .*$/m, ''));
  assert.ok(pickPart(d1.prompt).includes(line('image-resize')));
});

test('3a. 새 대화인데 다 0점이면 앞머리엔 목록 파일 한 줄만(후보 전부를 싣지 않는다)', async () => {
  const all = Object.keys(SKILLS).filter((n) => n !== 'agent-reach');
  const a = await make({ skills: ids(...all) });
  const [r] = await talk(a, ['zzqq']);
  const index = path.join(t.app.orch.dirs.handoff, '_skills', `_index-${snapName(a.id)}`, 'index.md');
  assert.ok(!r.resumeId && !r.prompt.includes(PICKHEAD) && all.every((n) => !r.prompt.includes(line(n))), r.prompt.slice(0, 600));
  assert.ok(r.prompt.includes(`${NONE} 붙은 스킬 ${all.length}개 가운데 맞는 게 있을 수 있으니 일을 시작하기 전에 목록 파일을 먼저 읽어: ${index}`), r.prompt.slice(0, 600));
});

test('3c. 영어 설명 스킬도 한글 설명(skill-desc-ko.json)으로 한국어 요청과 이어진다', async () => {
  const ko = path.join(t.app.orch.dirs.home, 'skill-desc-ko.json');
  const cat = t.app.orch.catalog;
  fs.writeFileSync(ko, JSON.stringify({ [descKey(SKILLS.weather)]: '내일 날씨 예보를 찾아 줘', [descKey(SKILLS['git-helper'])]: '깃 커밋·브랜치·병합 도우미' }));
  cat.koCache = null;
  try {
    assert.equal(cat.skillContent('ext:claude:weather').descKo, '내일 날씨 예보를 찾아 줘', '스킬 내용에도 한글 설명이 붙는다');
    const all = Object.keys(SKILLS).filter((n) => n !== 'agent-reach');
    const a = await make({ skills: ids(...all) });
    const [r] = await talk(a, ['다음 주 날씨 예보 알려 줘']);
    const p = pickPart(r.prompt);
    assert.ok(p.includes(line('weather')) && !p.includes(line('git-helper')), p || r.prompt.slice(0, 600));
  } finally { fs.rmSync(ko, { force: true }); cat.koCache = null; }
});

test('3d. 목록 파일은 링크를 따라 쓰지 않는다: index.md 가 폴더·바깥 파일 링크로 바뀌어도 바깥은 그대로, 같은 에이전트 두 세션이 같이 써도 된다', async () => {
  const all = Object.keys(SKILLS).filter((n) => n !== 'agent-reach');
  const a = await make({ skills: ids(...all) });
  await talk(a, ['회의록 정리해 줘']);
  const index = path.join(t.app.orch.dirs.handoff, '_skills', `_index-${snapName(a.id)}`, 'index.md');
  const want = fs.readFileSync(index, 'utf8');
  assert.ok(!(fs.statSync(index).mode & 0o200), '읽기 전용');
  // index.md 를 하위 파일이 든 폴더로 바꿔 둬도 지우고 다시 쓴다
  fs.rmSync(index, { force: true });
  fs.mkdirSync(path.join(index, 'deep'), { recursive: true });
  fs.writeFileSync(path.join(index, 'deep', 'x.txt'), 'x');
  await talk(a, ['회의록 정리해 줘']);
  assert.ok(fs.lstatSync(index).isFile() && fs.readFileSync(index, 'utf8') === want, '폴더를 지우고 파일로');
  // 바깥 파일을 가리키는 링크로 바꿔 둬도 바깥 파일은 그대로(링크를 만들 수 없는 PC 면 하드링크로)
  const outside = path.join(root, 'outside.txt');
  fs.writeFileSync(outside, 'keep');
  fs.rmSync(index, { force: true });
  try { fs.symlinkSync(outside, index, 'file'); } catch { fs.linkSync(outside, index); }
  await talk(a, ['회의록 정리해 줘']);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep', '바깥 파일은 그대로');
  assert.ok(!fs.lstatSync(index).isSymbolicLink() && fs.lstatSync(index).nlink === 1 && fs.readFileSync(index, 'utf8') === want);
  // 같은 에이전트의 세션 둘이 같이 돌아도 둘 다 목록 파일 줄을 받는다(EEXIST·바꿔치기로 실패하지 않는다)
  const [x, y] = await Promise.all([talk(a, ['회의록 정리해 줘']), talk(a, ['회의록 정리해 줘'])]);
  for (const r of [x[0], y[0]]) assert.ok(r.system.includes(index) && !r.system.includes(line('weather')), '둘 다 목록 파일 줄');
  assert.equal(fs.readFileSync(index, 'utf8'), want);
  assert.deepEqual(fs.readdirSync(path.dirname(index)), ['index.md'], '임시 파일이 남지 않는다');
});

test('3e. 이어 갔는데 다른 대화 번호로 끝나면, 새 대화는 그 호출에서 실제로 받은 앞머리 줄·스킬 후보만 받은 것으로 적어 다음 호출이 나머지를 다시 받는다(결정 0054)', async () => {
  const RULES_LINE = '작업 폴더에 CLAUDE.md·AGENTS.md 같은 프로젝트 규칙 파일이 있으면 먼저 읽어.';
  const all = Object.keys(SKILLS).filter((n) => n !== 'agent-reach');
  const a = await make({ skills: ids(...all), skillPins: ids('weather') });
  let moved = null;
  // 두 번째 호출(이어 가며 받을 앞머리·후보가 없는 호출)만 새 번호로 끝난 것처럼
  moveTo = (opts) => (!moved && opts.resumeId && String(opts.prompt).includes('두번째') ? (moved = `claude-sess-moved-${Date.now()}`) : null);
  try {
    const [c1, c2, c3] = await talk(a, ['회의록 정리해 줘', '회의록 정리해 줘 두번째', '회의록 정리해 줘 세번째']);
    assert.ok(!c1.resumeId && c1.prompt.includes(RULES_LINE) && pickPart(c1.prompt).includes(line('meeting-notes')), '첫 호출은 전부');
    assert.ok(moved && c2.resumeId && !c2.prompt.includes(RULES_LINE) && !c2.prompt.includes(PICKHEAD), '두 번째는 받은 것을 빼고 보냈다');
    assert.equal(c3.resumeId, moved, '세 번째는 바뀐 번호를 이어 간다');
    assert.ok(c3.prompt.includes(RULES_LINE), `바뀐 대화는 규칙 파일 줄을 못 받았으니 다시: ${c3.prompt.slice(0, 300)}`);
    const p3 = pickPart(c3.prompt);
    assert.ok(p3.includes(line('meeting-notes')) && p3.includes(line('weather')), `바뀐 대화는 후보·핀을 못 받았으니 다시: ${p3}`);
  } finally { moveTo = null; }
});

test('3f. 이어 갔는데 다른 대화 번호로 끝나면, 그 호출이 역할 노트를 보내지 않았으니 새 대화의 다음 호출이 노트 블록을 다시 받는다(결정 0054)', async () => {
  const a = await make({ skills: ids('pdf-tools') });
  t.app.notes.addItem(a.id, { text: 'NOTE-RULE 노트 규칙' });
  let moved = null;
  moveTo = (opts) => (!moved && opts.resumeId && String(opts.prompt).includes('두번째') ? (moved = `claude-sess-moved-n-${Date.now()}`) : null);
  try {
    const out = await talk(a, ['노트 첫번째', '노트 두번째', '노트 세번째', '노트 네번째']);
    const [c1, c2, c3, c4] = out;
    assert.ok(!c1.resumeId && c1.system.includes('- NOTE-RULE 노트 규칙'), '첫 호출은 시스템 지시에 노트');
    assert.ok(moved && c2.resumeId && !c2.prompt.includes('<역할 노트>') && !c2.prompt.includes('NOTE-RULE'), '두 번째는 노트를 다시 안 보냈다');
    assert.equal(c3.resumeId, moved, '세 번째는 바뀐 번호를 이어 간다');
    assert.ok(c3.prompt.includes('<역할 노트>') && c3.prompt.includes('- NOTE-RULE 노트 규칙'), `바뀐 대화는 노트를 못 받았으니 노트 블록을 다시: ${c3.prompt.slice(0, 300)}`);
    const sent = t.app.store.getSession(out.sid);
    assert.deepEqual(sent.convSent[a.id].items, t.app.notes.get(a.id).items.map((x) => x.id), '받은 항목 기록');
    assert.ok(sent.noteHashes[a.id], '노트 블록을 받은 뒤엔 해시를 다시 적는다');
    assert.ok(c4.resumeId === moved && !c4.prompt.includes('<역할 노트>'), '받은 뒤로는 다시 안 보낸다');
  } finally { moveTo = null; }
});

test('3b. 조사 역할이면 조사 기본 스킬은 점수와 상관없이 늘 후보', async () => {
  const a = await make({ role: '조사', skills: ids(...Object.keys(SKILLS)) });
  const [r] = await talk(a, ['회의록 정리해 줘']);
  const p = pickPart(r.prompt);
  assert.ok(p.includes(line('agent-reach')) && p.includes(line('meeting-notes')), p);
});

test('4. CLI 스킬 목록 줄이기: 켜면 --settings 파일에 skillOverrides(안 붙인 것만 name-only, 붙인 것은 키 없음), 끄면 없다. 사용자 스킬 폴더는 그대로', async () => {
  const snap = () => { const out = {}; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[p] = crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex'); } }; walk(process.env.CLAUDE_CONFIG_DIR); return out; };
  const before0 = snap();
  const lastSettings = () => t.fakeLog().filter((l) => l.cli === 'claude' && l.settings).at(-1).settings;
  const a = await make({ skills: ids('pdf-tools') });
  assert.notEqual(t.app.store.settings.cliSkillTrim, true, '기본은 꺼짐');
  await talk(a, ['꺼짐']);
  const off = lastSettings();
  assert.ok(!('skillOverrides' in off) && off.permissions?.deny?.length, `꺼짐이면 키 자체가 없다: ${JSON.stringify(off).slice(0, 200)}`);
  assert.equal((await t.api('PUT', '/api/settings', { cliSkillTrim: true })).status, 200);
  try {
    assert.equal(t.app.store.settings.cliSkillTrim, true);
    await talk(a, ['켜짐']);
    const on = lastSettings();
    const want = Object.fromEntries(Object.keys(SKILLS).filter((n) => n !== 'pdf-tools').map((n) => [n, 'name-only']));
    assert.deepEqual(on.skillOverrides, want, '붙인 스킬은 키를 쓰지 않는다(사용자의 off 를 덮지 않게)');
    assert.ok(on.permissions?.deny?.length, '로그인 파일 거부 규칙은 그대로');
  } finally { await t.api('PUT', '/api/settings', { cliSkillTrim: false }); }
  assert.equal(t.app.store.settings.cliSkillTrim, false);
  assert.deepEqual(snap(), before0, '사용자 Claude 설정 폴더는 읽기만');
});

test('5. Codex 의 스킬 목록: 줄이기를 켜면 이름만(features.omit_skill_descriptions), 가벼운 모드면 목록을 통째로 뺀다. 확인한 판(0.172.0) 이상일 때만', async () => {
  const det = t.app.providers.detected;
  const keep = det.codex;
  let last = null;
  const run = async (agent, version, sid = null) => {
    det.codex = { ...(keep || {}), installed: true, loggedIn: true, version };
    const s = sid ? { id: sid } : (await t.api('POST', '/api/sessions', { agentId: agent.id })).json;
    const from = t.fakeLog().length;
    const n = t.app.store.getSession(s.id)?.runs?.length || 0;
    assert.equal((await t.api('POST', `/api/sessions/${s.id}/messages`, { text: '안녕' })).status, 200);
    await t.waitFor(() => { const r = t.app.store.getSession(s.id)?.runs || []; return r.length > n && r.at(-1).endedAt; }, 20000, 'Codex 실행 끝');
    const call = t.fakeLog().slice(from).find((l) => l.cli === 'codex' && l.args);
    const { args } = call;
    last = { sid: s.id, call };
    return {
      names: args.some((x, i) => x === 'features.omit_skill_descriptions=true' && args[i - 1] === '-c'),
      quiet: args.some((x, i) => x === 'suppress_unstable_features_warning=true' && args[i - 1] === '-c'),
      none: args.filter((x, i) => x === 'skills.include_instructions=false' && args[i - 1] === '-c').length,
      ask: args.filter((x, i) => x === 'tools.experimental_request_user_input.enabled=false' && args[i - 1] === '-c').length,
      team: args.filter((x, i) => ['agents.enabled=false', 'features.multi_agent_v2=false'].includes(x) && args[i - 1] === '-c').length,
    };
  };
  const plain = { names: false, quiet: false, none: 0, ask: 0, team: 0 }; // 옛 판이나 판을 모를 때: 아무것도 안 넘긴다
  const known = { ...plain, ask: 1 }; // 확인한 판: 답할 사람이 없는 질문 도구는 늘 뺀다(결정 0063)
  const light = { ...known, none: 1, team: 2 }; // 가벼운 모드: 스킬 목록과 협업 도구까지
  const a = await make({ provider: 'codex', model: 'gpt-6.1-sol', skills: ids('pdf-tools') });
  const l = await make({ provider: 'codex', model: 'gpt-6.1-sol', light: true, skills: ids('pdf-tools') });
  try {
    assert.deepEqual(await run(a, '0.172.0'), known, '둘 다 꺼짐이면 질문 도구만');
    assert.deepEqual(await run(l, '0.172.0'), light, '가벼운 모드');
    assert.ok(last.call.prompt.includes('## 스킬: pdf-tools\n'), '앱에서 붙인 스킬은 가벼운 모드에도 간다(읽기 전용 Codex 는 본문으로)');
    assert.deepEqual(await run(l, '0.172.0', last.sid), light, '이어 가는 대화도 같은 인자');
    assert.ok(last.call.args.includes('resume'), '이어 간 호출');
    for (const v of ['0.171.9', null]) assert.deepEqual(await run(l, v), plain, `가벼운 모드, 판 ${v}: 넘기지 않는다`);
    assert.equal((await t.api('PUT', '/api/settings', { cliSkillTrim: true })).status, 200);
    assert.deepEqual(await run(a, '0.173.1'), { ...known, names: true, quiet: true }, '줄이기: 이름은 남는다');
    assert.deepEqual(await run(l, '0.172.0'), light, '가벼운 모드가 이긴다(목록이 없으니 설명도 없다)');
    // ChatGPT 계정을 더한 Codex(codex-<이름>)도 같은 실행 파일이라 기본 Codex 의 판으로 본다
    t.app.store.settings.codexAccounts = [{ id: 'acct1', name: '둘째' }];
    syncCodexAccounts(t.app.store.settings.codexAccounts, t.app.dirs.home);
    det['codex-acct1'] = { installed: true, loggedIn: true };
    const second = await make({ provider: 'codex-acct1', model: 'gpt-6.1-sol', light: true });
    assert.equal(second.provider, 'codex-acct1');
    assert.deepEqual(await run(second, '0.172.0'), light, '추가 계정도 같은 인자');
    assert.deepEqual(await run(second, '0.171.9'), plain, '추가 계정, 옛 판');
    for (const v of ['0.171.9', null]) assert.deepEqual(await run(a, v), plain, `줄이기, 판 ${v}: 넘기지 않는다`);
  } finally {
    det.codex = keep;
    delete det['codex-acct1'];
    t.app.store.settings.codexAccounts = [];
    syncCodexAccounts([], t.app.dirs.home);
    await t.api('PUT', '/api/settings', { cliSkillTrim: false });
  }
});

test('6. Claude 에서 쓸 일이 없는 도구 빼기(결정 0063): 확인한 판(2.1.358) 이상이면 모든 실행이 같은 순서로, 줄이기를 켜면 목록을 글자 상한으로. 옛 판·모르는 판은 전과 같다', async () => {
  const det = t.app.providers.detected;
  const keepDet = det.claude;
  const UNUSED = ['ScheduleWakeup', 'ListAgents', 'ReportFindings'];
  const prefs = path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json');
  const run = async (agent, version, texts = ['안녕'], cwd = null) => {
    det.claude = { ...(keepDet || {}), installed: true, loggedIn: true, version };
    const from = t.fakeLog().length;
    await talk(agent, texts, cwd);
    const log = t.fakeLog().slice(from).filter((l) => l.cli === 'claude');
    const at = (args) => { const i = args.indexOf('--disallowedTools'); return i < 0 ? [] : args.slice(i + 1, args.findIndex((x, n) => n > i && x.startsWith('--')) >>> 0); };
    return { deny: log.filter((l) => l.args?.includes('-p')).map((l) => at(l.args)), budget: log.filter((l) => l.args?.includes('-p')).map((l) => l.budget), names: log.filter((l) => l.settings).map((l) => 'skillOverrides' in l.settings) };
  };
  const a = await make({ skills: ids('pdf-tools') });
  const light = await make({ light: true });
  try {
    for (const v of ['2.1.357', '', undefined]) assert.deepEqual(await run(a, v), { deny: [[]], budget: [''], names: [false] }, `판 ${v}: 그대로`);
    assert.deepEqual(await run(a, '2.1.358', ['하나', '둘']), { deny: [UNUSED, UNUSED], budget: ['', ''], names: [false, false] }, '새 대화와 이어 가는 대화가 같은 목록');
    assert.deepEqual((await run(light, '2.2.0')).deny, [UNUSED], '사용자가 켠 가벼운 에이전트에는 하위 에이전트(Agent)를 남긴다');
    assert.equal((await t.api('PUT', '/api/settings', { cliSkillTrim: true })).status, 200);
    assert.deepEqual(await run(a, '2.1.358'), { deny: [[...UNUSED, 'Workflow']], budget: ['8000'], names: [true] }, '줄이기: 글자 상한 + 묶음 실행 도구. 스킬 폴더의 목록이 상한보다 작으면 이름만도 같이(상한만으로는 안 줄 수 있다)');
    assert.ok(t.app.catalog.claudeSkillChars() < 8000);
    assert.deepEqual(await run(a, '2.1.357'), { deny: [[]], budget: [''], names: [true] }, '옛 판은 전처럼 이름만');
    // 사용자가 목록 크기를 직접 정해 뒀으면 덮지 않는다(설정 파일의 두 자리와 환경 변수)
    for (const own of [{ skillListingBudgetFraction: 0.002 }, { env: { SLASH_COMMAND_TOOL_CHAR_BUDGET: '5000' } }]) {
      fs.writeFileSync(prefs, JSON.stringify(own));
      assert.deepEqual(await run(a, '2.1.358'), { deny: [UNUSED], budget: [''], names: [true] }, JSON.stringify(own));
    }
    fs.writeFileSync(prefs, '{ 깨진 설정');
    assert.deepEqual(await run(a, '2.1.358'), { deny: [UNUSED], budget: [''], names: [true] }, '설정을 못 읽으면 상한을 걸지 않는다');
    fs.rmSync(prefs, { force: true });
    // 작업 폴더의 프로젝트 설정: 그 설정을 읽는 실행(편집 권한)에서만 본다. 읽기 전용은 프로젝트 설정을 안 읽는다
    const work = path.join(root, 'work');
    fs.mkdirSync(path.join(work, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(work, '.claude', 'settings.local.json'), JSON.stringify({ skillListingBudgetFraction: 0.002 }));
    const editor = await make({ permission: 'edit', skills: ids('pdf-tools') });
    assert.deepEqual(await run(editor, '2.1.358', ['안녕'], work), { deny: [UNUSED], budget: [''], names: [true] }, '프로젝트 설정의 목록 크기');
    assert.deepEqual((await run(a, '2.1.358', ['안녕'], work)).budget, ['8000'], '읽기 전용 실행');
    // 스킬이 많으면 글자 상한만: 자주 쓰는 스킬의 설명은 남는다
    const many = path.join(process.env.CLAUDE_CONFIG_DIR, 'skills');
    for (let i = 0; i < 40; i++) { fs.mkdirSync(path.join(many, `many-${i}`)); fs.writeFileSync(path.join(many, `many-${i}`, 'SKILL.md'), `---\nname: many-${i}\ndescription: ${'긴 설명 '.repeat(60)}\n---\n\n본문`); }
    try {
      await t.api('GET', '/api/skills?rescan=1');
      assert.ok(t.app.catalog.claudeSkillChars() > 8000);
      assert.deepEqual(await run(a, '2.1.358'), { deny: [[...UNUSED, 'Workflow']], budget: ['8000'], names: [false] }, '스킬이 많을 때');
    } finally {
      for (let i = 0; i < 40; i++) fs.rmSync(path.join(many, `many-${i}`), { recursive: true, force: true });
      await t.api('GET', '/api/skills?rescan=1');
    }
    // 다른 이유로 막는 도구(커넥터·바깥 글·저절로 시작한 일)는 새 목록 뒤에 그대로 붙는다
    const from = t.fakeLog().length;
    const tmpDir = path.join(root, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const r = await PROVIDERS.claude.run({ agent: { permission: 'plan', model: 'sonnet' }, prompt: '안녕', cwd: root, tmpDir, settings: t.app.store.settings, trimOk: true, noSub: true, noWeb: true, shut: true, connectors: [{ key: 'notes', tools: { allow: [], deny: ['wipe'], denyArgs: [{ tool: 'save', arg: 'filename' }] } }] }, () => {}).done;
    assert.ok(!r.error, r.error);
    const { args } = t.fakeLog().slice(from).find((l) => l.cli === 'claude' && l.args);
    for (const x of [...UNUSED, 'Workflow', 'Agent', 'mcp__notes__wipe', 'mcp__notes__save(filename:*)', 'WebFetch', 'WebSearch', 'Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit']) assert.ok(args.indexOf(x) > args.indexOf('--disallowedTools'), x);
    process.env.SLASH_COMMAND_TOOL_CHAR_BUDGET = '4000';
    assert.deepEqual(await run(a, '2.1.358'), { deny: [UNUSED], budget: ['4000'], names: [true] }, '환경 변수');
  } finally {
    delete process.env.SLASH_COMMAND_TOOL_CHAR_BUDGET;
    fs.rmSync(prefs, { force: true });
    det.claude = keepDet;
    await t.api('PUT', '/api/settings', { cliSkillTrim: false });
  }
});
