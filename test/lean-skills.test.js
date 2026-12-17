// 스킬을 필요한 것만(결정 0054). 가짜 CLI·가짜 스킬 폴더, 실제 AI 사용량 0
// 1) 낱말 겹침 점수(BM25): 한국어·영어, 점수 0 이면 전부, 핀은 늘, 6개 이하면 고르지 않음
// 2) 붙은 스킬 6개 이하: 시스템 지시의 스킬 목록이 지금과 같은 꼴(앞머리 후보 없음)
// 3) 6개 초과: 시스템 지시는 목록 파일 한 줄(질의가 달라도 같은 글), 앞머리에 후보, 이어 가는 대화엔 새로 오른 후보만, 조사 역할의 기본 스킬은 늘
// 4) 설정 cliSkillTrim: 켜면 Claude 의 --settings 파일에 skillOverrides(붙인 것 on, 나머지 name-only), 끄면 키가 없다. 사용자 스킬 폴더는 쓰지 않는다
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { bindLang } from '../server/i18n.js';
import { PROVIDERS } from '../server/providers/index.js';
import { snapName } from '../server/skill-snapshot.js';
import { tokens, bm25, pickSkills, SKILL_TOP, SKILL_PICK } from '../server/skill-pick.js';
import { startTestApp } from './helpers.js';

bindLang(() => 'ko');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-leanskills-'));
const ENV = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'];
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
let t;
before(async () => {
  for (const k of ENV) saved[k] = process.env[k];
  process.env.CLAUDE_CONFIG_DIR = path.join(root, 'claude');
  process.env.CODEX_HOME = path.join(root, 'codex');
  for (const [name, desc] of Object.entries(SKILLS)) {
    const d = path.join(process.env.CLAUDE_CONFIG_DIR, 'skills', name);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n본문`);
  }
  PROVIDERS.claude.run = (opts, emit) => {
    runs.push({ resumeId: opts.resumeId || null, prompt: String(opts.prompt || ''), system: String(opts.system || ''), dirs: [...(opts.addDirs || [])] });
    return keep.call(PROVIDERS.claude, opts, emit);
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
async function talk(agent, texts) {
  const from = runs.length;
  const s = (await t.api('POST', '/api/sessions', { teamId: null, agentId: agent.id })).json;
  for (const [n, text] of texts.entries()) {
    await t.api('POST', `/api/sessions/${s.id}/messages`, { text });
    await t.waitFor(() => { const r = t.app.store.getSession(s.id).runs; return r.length === n + 1 && r.at(-1).endedAt; }, 15000, `${n + 1}번째 실행 종료`);
  }
  return runs.slice(from);
}
const pickPart = (p) => { const at = p.indexOf(PICKHEAD); return at < 0 ? '' : p.slice(at).split('\n\n')[0]; };

test('1. 낱말 겹침 점수: 한국어·영어가 맞는 스킬을 위로, 점수 0 이면 전부, 핀은 늘, 6개 이하면 고르지 않는다', () => {
  assert.deepEqual(tokens('PDF로 합쳐 줘'), ['pdf', '로', '합쳐', '줘']);
  assert.ok(tokens('Deploy the site').every((w) => w !== 'the'), '흔한 영어 낱말은 뺀다');
  const docs = Object.entries(SKILLS).map(([id, text]) => ({ id, text: `${id} ${text}` }));
  const sc = bm25('회의록 정리해 줘', docs);
  assert.equal(docs[sc.indexOf(Math.max(...sc))].id, 'meeting-notes');
  const en = bm25('deploy the site to staging', docs);
  assert.equal(docs[en.indexOf(Math.max(...en))].id, 'deploy-site');
  const list = Object.entries(SKILLS).map(([name, description]) => ({ id: name, name, description }));
  assert.equal(pickSkills(list.slice(0, SKILL_TOP), '회의록', []), null, `${SKILL_TOP}개 이하면 고르지 않는다`);
  const p = pickSkills(list, '회의록 정리해 줘', ['weather']);
  assert.ok(!p.all && p.ids.includes('meeting-notes') && p.ids.includes('weather') && p.ids.length <= SKILL_PICK + 1, JSON.stringify(p));
  assert.deepEqual(pickSkills(list, 'zzqq', ['weather']), { ids: list.map((x) => x.id), all: true }, '핀 밖 점수가 다 0 이면 전부');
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
  // 점수가 다 0 이면 전부인데, 이 대화가 아직 못 받은 것만
  const p3 = pickPart(c3.prompt);
  assert.ok(c3.resumeId && ['pdf-tools', 'spreadsheet', 'translate-doc', 'image-resize', 'git-helper'].every((n) => p3.includes(line(n))) && !p3.includes(line('deploy-site')) && !p3.includes('그 밖에 붙은 스킬'), p3);
  // 같은 에이전트의 시스템 지시는 질의가 달라도 같은 글(캐시, 결정 0023)
  const [d1] = await talk(a, ['이미지 크기 줄여 줘']);
  assert.equal(d1.system.replace(/작업 폴더: .*$/m, ''), c1.system.replace(/작업 폴더: .*$/m, ''));
  assert.ok(pickPart(d1.prompt).includes(line('image-resize')));
});

test('3b. 조사 역할이면 조사 기본 스킬은 점수와 상관없이 늘 후보', async () => {
  const a = await make({ role: '조사', skills: ids(...Object.keys(SKILLS)) });
  const [r] = await talk(a, ['회의록 정리해 줘']);
  const p = pickPart(r.prompt);
  assert.ok(p.includes(line('agent-reach')) && p.includes(line('meeting-notes')), p);
});

test('4. CLI 스킬 목록 줄이기: 켜면 --settings 파일에 skillOverrides(붙인 것 on, 나머지 name-only), 끄면 없다. 사용자 스킬 폴더는 그대로', async () => {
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
    const want = Object.fromEntries(Object.keys(SKILLS).map((n) => [n, n === 'pdf-tools' ? 'on' : 'name-only']));
    assert.deepEqual(on.skillOverrides, want);
    assert.ok(on.permissions?.deny?.length, '로그인 파일 거부 규칙은 그대로');
  } finally { await t.api('PUT', '/api/settings', { cliSkillTrim: false }); }
  assert.equal(t.app.store.settings.cliSkillTrim, false);
  assert.deepEqual(snap(), before0, '사용자 Claude 설정 폴더는 읽기만');
});
