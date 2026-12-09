// 목표 측정 스크립트(scripts/bench-goals.js: npm run bench:meeting · bench:models)가 가짜 CLI 로 끝까지 돌고 표(마크다운·JSON)를 내는지.
// 진짜 CLI 는 띄우지 않는다: --real 은 --yes 없이 어림만 찍고 멈추는지만 보고, 그 자식 프로세스에도 OFFICE_CREW_FAKE_ONLY 를 켜 둔다
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { conditions, goalEstimate, totalEstimate, estimateText, summarize, markdown } from '../scripts/bench-goals.js';
import { TASKS, seedTask } from '../scripts/bench-tasks.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'scripts', 'bench-goals.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'office-crew-bench-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

const run = (args, env = {}) => new Promise((resolve) => {
  execFile(process.execPath, [script, ...args], { cwd: root, timeout: 240000, env: { ...process.env, ...env }, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
    resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout, stderr });
  });
});
const leftovers = (dir) => fs.readdirSync(dir).filter((f) => f.startsWith('office-crew-bench-'));

test('1. 조건과 호출 어림: 회의 있음이 더 들고, 모델 조합은 넷, 총 어림은 조건마다의 합 + 가린 판정', () => {
  const meet = conditions('meeting', { model: 'm' });
  assert.deepEqual(meet.map((c) => [c.key, c.meeting]), [['meeting-off', false], ['meeting-on', true]]);
  const off = goalEstimate(meet[0]);
  const on = goalEstimate(meet[1]);
  assert.ok(on.min > off.min && on.max > off.max, JSON.stringify({ off, on }));
  const models = conditions('models', { big: 'B', small: 'S', fixed: 'F' });
  assert.deepEqual(models.map((c) => `${c.models.plan}/${c.models.build}/${c.models.research}/${c.models.review}`), ['B/B/F/F', 'B/S/F/F', 'S/B/F/F', 'S/S/F/F']);
  const est = totalEstimate(meet, 3, 2, true);
  assert.equal(est.goals, 12);
  assert.equal(est.judge, 12);
  assert.equal(est.max, (off.max + on.max) * 3 * 2 + 12);
  assert.equal(est.min, (off.min + on.min) * 3 * 2 + 12);
  const text = estimateText(est, 3, 2);
  assert.match(text, new RegExp(`과제 3개 × 되풀이 2번 × 목표당 호출 ${on.min}~${on.max}번`));
  assert.match(text, new RegExp(`총 호출 어림: ${est.min}~${est.max}번 \\(과제 3개 × 조건 2개 × 되풀이 2번 \\+ 가린 판정\\)`));
});

test('2. 과제의 자동 확인은 파일만 읽고, 처음 넣은 파일 그대로면 고쳐야 하는 기준은 통과하지 않는다', () => {
  for (const task of TASKS) {
    const dir = seedTask(task, path.join(tmp, `seed-${task.id}`));
    const got = task.auto(dir);
    assert.equal(got.length, task.card.criteria.length, task.id);
    assert.ok(got.some((x) => !x), `${task.id}: 아무것도 안 했는데 다 통과`);
  }
  // 맞게 고친 폴더는 모두 통과
  const typos = TASKS.find((x) => x.id === 'typos');
  const d1 = seedTask(typos, path.join(tmp, 'ok-typos'));
  const f = path.join(d1, 'notes.md');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('recieve', 'receive').replace('seperate', 'separate').replace('occured', 'occurred'));
  assert.deepEqual(typos.auto(d1), [true, true, true]);
  const config = TASKS.find((x) => x.id === 'config');
  const d2 = seedTask(config, path.join(tmp, 'ok-config'));
  fs.writeFileSync(path.join(d2, 'config.json'), JSON.stringify({ port: 8080, debug: false, timeout: 30 }));
  assert.deepEqual(config.auto(d2), [true, true, true]);
  const summary = TASKS.find((x) => x.id === 'summary');
  const d3 = seedTask(summary, path.join(tmp, 'ok-summary'));
  fs.writeFileSync(path.join(d3, 'summary.md'), '- 120 seedlings\n- 45 bags\n- 7 weekends\n');
  assert.deepEqual(summary.auto(d3), [true, true, true]);
});

test('3. --real 은 --yes 없이 총 호출 어림만 찍고 아무것도 띄우지 않고 멈춘다(종료 코드 2, 임시 폴더도 안 만듦)', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'real-'));
  const r = await run(['meeting', '--real', '--tasks', 'typos,config', '--repeat', '2', '--dir', dir], { OFFICE_CREW_FAKE_ONLY: '1' });
  assert.equal(r.code, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /진짜 CLI로 돌릴 거야/);
  assert.match(r.stdout, /총 호출 어림: \d+~\d+번 \(과제 2개 × 조건 2개 × 되풀이 2번\)/);
  assert.match(r.stdout, /--yes 를 붙여/);
  assert.deepEqual(leftovers(dir), []);
  // 모르는 측정·과제는 띄우기 전에 거절
  assert.equal((await run(['speed'])).code, 1);
  assert.equal((await run(['meeting', '--tasks', 'nope'])).code, 1);
});

test('4. 회의 비교: 가짜 CLI 로 두 조건이 끝까지 돌고, 회의 있음만 회의 결론이 있고 호출이 더 들며, 가린 판정·표·JSON 이 나온다', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'meet-'));
  const out = path.join(tmp, 'meet.json');
  const md = path.join(tmp, 'meet.md');
  const r = await run(['meeting', '--tasks', 'typos', '--blind', '--model', 'sonnet', '--out', out, '--md', md, '--dir', dir]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const res = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(res.real, false);
  assert.equal(res.runs.length, 2);
  const [off, on] = ['meeting-off', 'meeting-on'].map((k) => res.runs.find((x) => x.condition === k));
  for (const x of [off, on]) {
    assert.equal(x.error, null, x.error);
    assert.equal(x.status, 'done');
    assert.deepEqual(x.criteria, { total: 3, pass: 3, fail: 0, unknown: 0 });
    assert.ok(x.calls >= 1 && x.calls <= x.estimate.max, JSON.stringify(x));
    assert.ok(x.tokens.weighted > 0 && x.ms > 0);
    assert.deepEqual(x.ran.plan, ['claude/sonnet']);
    assert.equal(x.auto.total, 3);
    // 가린 판정: 무작위 이름, 기준 셋을 판정 블록으로 읽음
    assert.match(x.blind.code, /^[0-9a-f]{8}$/);
    assert.equal(x.blind.error, null);
    assert.equal(x.blind.total, 3);
    assert.equal(x.dir, undefined); // 임시 경로는 결과에 남기지 않는다
  }
  assert.notEqual(off.blind.code, on.blind.code);
  assert.equal(off.meetings, 0);
  assert.equal(on.meetings, 1);
  assert.ok(on.calls > off.calls, `${on.calls} > ${off.calls}`);
  assert.equal(res.summary.length, 2);
  const text = fs.readFileSync(md, 'utf8');
  assert.match(text, /^# 목표 측정: 준비 회의 있음\/없음/);
  assert.match(text, /가짜 CLI\(형식 확인용, 효과 아님\)/);
  assert.match(text, /\| 준비 회의 없음 \| 1 \| 3\/3 \| 3\/3 \|/);
  assert.match(text, /\| 준비 회의 있음 \| 1 \| 3\/3 \| 3\/3 \|/);
  assert.ok(r.stdout.includes(text.trim().split('\n')[0]));
  assert.deepEqual(leftovers(dir), []); // 임시 데이터·작업 폴더는 지운다
});

test('5. 모델 조합: 네 조건이 끝까지 돌고, 역할마다 실제로 돈 모델이 조건과 같다', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'models-'));
  const out = path.join(tmp, 'models.json');
  const r = await run(['models', '--tasks', 'summary', '--big', 'opus', '--small', 'haiku', '--fixed', 'sonnet', '--out', out, '--dir', dir]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const res = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(res.runs.length, 4);
  for (const x of res.runs) {
    const c = res.conditions.find((y) => y.key === x.condition);
    assert.equal(x.status, 'done', JSON.stringify(x));
    assert.deepEqual(x.ran.plan, [`claude/${c.models.plan}`]);
    assert.deepEqual(x.ran.build, [`claude/${c.models.build}`]);
    assert.deepEqual(x.ran.review, ['claude/sonnet']);
    assert.equal(x.meetings, 0);
    assert.equal(x.blind, undefined);
  }
  assert.match(r.stdout, /\| 기획 작은·실행 큰 \| 1 \| 3\/3 \| — \|/);
  assert.deepEqual(leftovers(dir), []);
});

test('6. 표 만들기(순수 함수): 오류로 끝난 목표와 대기 답이 표에 그대로 보인다', () => {
  const conds = conditions('meeting', {});
  const base = { criteria: { total: 3, pass: 1, fail: 1, unknown: 1 }, calls: 4, estimate: { min: 6, max: 8 }, tokens: { input: 1, output: 2, cacheRead: 10, cacheWrite: 3, weighted: 7 }, ms: 1500, findings: { fails: 1, extras: 1, keepBroken: 0, total: 2 }, auto: { pass: 0, total: 3 }, meetings: 0, ran: {} };
  const runs = [
    { ...base, task: 'typos', condition: 'meeting-off', label: conds[0].label, status: 'accepted', error: null, holds: [{ reason: 'mission', kind: 'verdict', answer: 'accept' }] },
    { ...base, task: 'typos', condition: 'meeting-on', label: conds[1].label, status: 'active', error: '목표 끝 대기 시간 초과(120초)', holds: [{ reason: 'cap', kind: null, answer: 'stop', refused: true }] },
  ];
  const summary = summarize(runs, conds);
  assert.deepEqual(summary.map((x) => x.statuses), [{ accepted: 1 }, { error: 1 }]);
  assert.equal(summary[0].tokens.plain, 16);
  const text = markdown({ kind: 'meeting', at: 'T', real: true, provider: 'claude', tasks: ['typos'], repeat: 1, blind: false, estimate: { min: 1, max: 2 }, runs, summary });
  assert.match(text, /진짜 CLI · 프로바이더 claude/);
  assert.match(text, /mission\/verdict→accept/);
  assert.match(text, /cap→stop\(거절됨, 그만\)/);
  assert.match(text, /error: 목표 끝 대기 시간 초과\(120초\)/);
});
