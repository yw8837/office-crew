// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 앞부분 고정(결정 0023 개정 2026-12-11): 같은 에이전트를 다른 세션·다른 작업 폴더·다른 날·다른 요청으로 불러도
// 시스템 지시와 새 대화 첫 프롬프트의 고정 부분이 글자 그대로 같게 시작한다(AI 의 프롬프트 캐시는 앞에서부터 같은 글자만 다시 쓴다).
// 바뀌는 줄(시각·경로·세션 값·무작위 표식)이 고정 부분으로 새어 들어오면 실패한다.
// 역할 노트가 2,000자를 넘으면 요청마다 고르는 항목이 달라지고 그 자리는 스킬 앞이다(결정 0013): 그때는 하는 일 목록까지만 같다. 가짜 CLI, 실제 AI 사용량 0
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestApp } from './helpers.js';
import { PROVIDERS } from '../server/providers/index.js';

let t;
let skillId = '';
const sent = []; // 프로바이더에 넘긴 것 { provider, agent, resumed, system, prompt }
const keepRun = {};
const RealDate = globalThis.Date;
const SKILL_BODY = 'PX-SKILL-BODY 스킬 본문';
before(async () => {
  t = await startTestApp();
  const d = path.join(process.env.CLAUDE_CONFIG_DIR, 'skills', 'px-skill');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: px-skill\ndescription: 앞부분 시험용 스킬\n---\n\n# px-skill\n${SKILL_BODY}\n`);
  await t.api('GET', '/api/skills?rescan=1');
  skillId = (await t.api('GET', '/api/skills')).json.find((x) => x.id === 'ext:claude:px-skill')?.id || '';
  for (const id of ['claude', 'codex']) {
    const p = PROVIDERS[id];
    keepRun[id] = p.run;
    p.run = (opts, emit) => {
      sent.push({ provider: id, agent: opts.agent?.name, resumed: !!opts.resumeId, system: String(opts.system || ''), prompt: String(opts.prompt || '') });
      return keepRun[id].call(p, opts, emit);
    };
  }
});
after(async () => {
  globalThis.Date = RealDate;
  for (const [id, run] of Object.entries(keepRun)) PROVIDERS[id].run = run;
  try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ }
});

const S = (id) => t.app.store.getSession(id);
const idle = (sid) => !t.app.orch.ctx.has(sid);
// 하루와 몇 시간 뒤처럼 보이게(날짜·시각이 앞부분에 들어가면 두 호출이 달라진다). setTimeout 은 그대로라 기다림에는 영향이 없다
const shiftClock = (ms) => {
  globalThis.Date = ms ? class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + ms); }
    static now() { return RealDate.now() + ms; }
  } : RealDate;
};
const common = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };
// 새 세션(자기 작업 폴더)에 한 번 말하고, 그때 나간 첫 호출을 돌려준다
async function call(agentId, dirName, text) {
  const dir = path.join(t.root, dirName);
  fs.mkdirSync(dir, { recursive: true });
  const s = (await t.api('POST', '/api/sessions', { agentId, cwd: dir })).json;
  assert.equal(path.resolve(S(s.id).cwd), path.resolve(dir), '세션의 작업 폴더');
  const from = sent.length;
  const r = await t.api('POST', `/api/sessions/${s.id}/messages`, { text });
  assert.equal(r.status, 200, r.text);
  await t.waitFor(() => S(s.id).runs.at(-1)?.endedAt && idle(s.id), 30000, '실행 끝');
  const got = sent.slice(from);
  assert.equal(got.length, 1);
  assert.equal(got[0].resumed, false);
  return { ...got[0], sid: s.id, dir };
}
const RULES = '작업 폴더에 CLAUDE.md·AGENTS.md 같은 프로젝트 규칙 파일이 있으면 먼저 읽어.';
const REFS = '아래 "참고 ';

for (const provider of ['claude', 'codex']) {
  test(`${provider}: 두 세션·두 작업 폴더·다른 날·다른 요청에서 시스템 지시와 첫 프롬프트의 고정 부분이 같은 글자로 시작한다`, async () => {
    assert.ok(skillId, '시험용 스킬이 목록에 있다');
    const a = (await t.api('POST', '/api/agents', { name: `앞부분 ${provider}`, role: '검수', systemPrompt: 'PX-INSTRUCTIONS 에이전트 지시', provider, model: provider === 'claude' ? 'claude-sonnet-5-5' : 'gpt-6.1-sol', permission: 'plan', routing: 'manual', skills: [skillId] })).json;
    // 역할 노트: 하는 일, 2,000자를 넘어 요청마다 고르는 항목이 달라지는 사용자 항목, 무작위 표식이 붙는 참고 항목
    t.app.notes.setRole(a.id, [{ title: '꼼꼼히 확인', done: '표', check: '열어 본다' }]);
    const words = ['사과', '바나나', '포도', '수박', '딸기', '참외', '자두', '복숭아', '살구', '체리'];
    for (const w of words) t.app.notes.addItem(a.id, { text: `${w} ${w}를 다룰 때 지킬 것 ${'가나다라마바사 '.repeat(35)}`.slice(0, 290) });
    t.app.notes.addItem(a.id, { text: 'PX-REF 공식 문서부터 본다', source: { type: 'agent' } });
    t.app.notes.editItem(a.id, t.app.notes.get(a.id).items.find((x) => x.text.startsWith('PX-REF')).id, { status: 'confirmed' });

    const one = await call(a.id, `${provider}-가`, '사과 바나나 정리해 줘');
    let two;
    shiftClock(29 * 3600_000 + 17 * 60_000);
    try { two = await call(a.id, `다른/${provider}-나`, '복숭아 살구 체리 확인'); } finally { shiftClock(0); }

    // ── 시스템 지시 ──
    const same = common(one.system, two.system);
    const fixed = one.system.slice(0, same);
    for (const x of [`에이전트 "앞부분 ${provider}"`, 'PX-INSTRUCTIONS', '권한: 읽기 전용이야', '검수 규칙:', '## 이 역할이 하는 일', '- 꼼꼼히 확인']) assert.ok(fixed.includes(x), `고정 부분에 "${x}" 가 있다:\n${fixed.slice(-200)}`);
    assert.ok(one.system.trimEnd().endsWith(one.dir) && two.system.trimEnd().endsWith(two.dir), '작업 폴더는 맨 뒤');
    assert.ok(one.system.trimEnd().endsWith(`\n\n## 작업 폴더\n작업 폴더: ${one.dir}`), '스킬 본문과 제목 줄로 나뉜다');
    // 노트 묶음이 같으면 작업 폴더 줄만 다르다(노트를 짧게 줄인 뒤 다시)
    for (const it of t.app.notes.get(a.id).items.filter((x) => !x.text.startsWith('PX-REF') && !x.text.startsWith('사과'))) t.app.notes.editItem(a.id, it.id, { status: 'archived' });
    const three = await call(a.id, `${provider}-다`, '사과');
    const four = await call(a.id, `${provider}-라`, '전혀 다른 말');
    const cut = (x) => { const at = x.system.lastIndexOf('작업 폴더: '); assert.ok(at > 0); return x.system.slice(0, at); };
    assert.equal(cut(three), cut(four), '작업 폴더 줄 앞은 글자까지 같다');
    assert.ok(cut(three).includes('- 사과 사과를') && cut(three).includes(SKILL_BODY), '노트와 스킬 본문까지 고정 부분이다');
    for (const x of [one, two, three, four]) assert.ok(!cut(x).includes(x.sid) && !cut(x).includes(x.dir) && !/참고 [0-9a-f]{8}/.test(cut(x)), '세션 번호·경로·무작위 표식은 고정 부분에 없다');

    // ── 새 대화의 첫 프롬프트: 앞머리의 고정 줄(규칙 파일·묻기 안내)이 먼저, 무작위 표식이 붙는 참고 블록과 요청은 그 뒤 ──
    const p = common(one.prompt, two.prompt);
    assert.ok(one.prompt.startsWith(`${RULES}\n사용자에게 묻기:`), one.prompt.slice(0, 120));
    assert.ok(one.prompt.indexOf(REFS) > 0 && p >= one.prompt.indexOf(REFS) + REFS.length, `첫 프롬프트는 참고 블록의 표식 앞까지 같다(${p}자)`);
    for (const x of [one, two]) assert.ok(!x.prompt.slice(0, p).includes(x.sid) && !x.prompt.slice(0, p).includes(x.dir));
  });
}

test('codex: 표준 입력으로 나가는 글도 역할 지침 → 앞머리 → 요청 순서라 작업 폴더 줄 앞까지 같다', async () => {
  const a = (await t.api('POST', '/api/agents', { name: '앞부분 표준입력', role: '정리', systemPrompt: 'PX-STDIN 지시', provider: 'codex', model: 'gpt-6.1-sol', permission: 'edit', routing: 'manual', skills: [] })).json;
  const from = t.fakeLog().length;
  const one = await call(a.id, 'stdin-가', '하나');
  const two = await call(a.id, 'stdin-나', '둘');
  const texts = t.fakeLog().slice(from).filter((l) => l.cli === 'codex' && l.args[0] === 'exec').map((l) => l.prompt);
  assert.equal(texts.length, 2);
  const at = texts[0].indexOf('작업 폴더: ');
  assert.ok(texts[0].startsWith('<역할 지침>\n') && texts[0].slice(0, at).includes('PX-STDIN 지시') && common(texts[0], texts[1]) >= at, '작업 폴더 줄 앞까지 같다');
  assert.ok(texts[0].includes(one.dir) && texts[1].includes(two.dir));
});
