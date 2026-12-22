// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 러너를 못 받은 실행만 한 번 다시 돌리는 판정(scripts/rerun-unacquired.js 의 decide). 네트워크·GitHub 없이 가짜 실행·job JSON 으로 본다.
// job 모양은 실제 "The job was not acquired by Runner" 실행의 /attempts/1/jobs 응답을 따랐다: 결론 cancelled, steps 빈 배열, runner_id 0, runner_name 빈 값. 실행 전체 결론은 failure
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, rerunIfStill } from '../scripts/rerun-unacquired.js';

const STEPS = ['Set up job', 'Run actions/checkout@v4', 'Run actions/setup-node@v4', 'Run npm test', 'Complete job'];
const passed = (name) => ({ name, status: 'completed', conclusion: 'success', runner_id: 1, runner_name: 'GitHub Actions 1', steps: STEPS.map((s) => ({ name: s, status: 'completed', conclusion: 'success' })) });
const unacquired = (name) => ({ name, status: 'completed', conclusion: 'cancelled', runner_id: 0, runner_name: '', steps: [] });
const failedTest = (name) => ({ name, status: 'completed', conclusion: 'failure', runner_id: 2, runner_name: 'GitHub Actions 2',
  steps: STEPS.map((s) => ({ name: s, status: 'completed', conclusion: s === 'Run npm test' ? 'failure' : 'success' })) });
const REPO = { id: 7 };
const run = (over = {}) => ({ id: 100, run_attempt: 1, conclusion: 'failure', event: 'push', head_repository: REPO, ...over });
const matrix = () => [passed('test (windows-latest, 20)'), passed('test (ubuntu-latest, 22)'), unacquired('test (macos-latest, 20)'), unacquired('test (macos-latest, 22)')];

test('러너를 못 받은 job 만 있으면 다시 돌린다', () => {
  const d = decide({ run: run(), jobs: matrix() });
  assert.equal(d.rerun, true, d.reason);
  assert.deepEqual(d.unacquired, ['test (macos-latest, 20)', 'test (macos-latest, 22)']);
  // main push 는 커밋마다 따로라, 더 새 main 실행이 있어도 이 커밋의 결과를 남기려고 다시 돌린다
  assert.equal(decide({ run: run(), jobs: matrix(), runs: [{ id: 101, head_repository: REPO }] }).rerun, true);
});

test('step 이 돈 뒤 실패한 job(진짜 실패)이 하나라도 섞이면 다시 돌리지 않는다', () => {
  const d = decide({ run: run(), jobs: [...matrix(), failedTest('test (ubuntu-latest, 20)')] });
  assert.equal(d.rerun, false);
  assert.match(d.reason, /\(진짜 실패\): test \(ubuntu-latest, 20\)/);
  // 첫 step 만 돌고 취소된 job 도 "돈 job" 이다
  const half = { ...unacquired('test (macos-latest, 20)'), runner_id: 3, runner_name: 'GitHub Actions 3', steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, { name: 'Run npm test', status: 'completed', conclusion: 'cancelled' }] };
  assert.equal(decide({ run: run(), jobs: [half] }).rerun, false);
  // step 은 없어도 러너를 받은 job(runner_id·runner_name 있음)은 러너를 못 받은 꼴이 아니다
  assert.equal(decide({ run: run(), jobs: [{ ...unacquired('x'), runner_id: 9, runner_name: 'GitHub Actions 9' }] }).rerun, false);
  // runner_id 가 0 이 아니어도 runner_name 이 비어 있으면 러너가 없는 것으로 본다
  assert.equal(decide({ run: run(), jobs: [{ ...unacquired('x'), runner_id: 5, runner_name: '' }] }).rerun, true);
});

test('두 번째 시도는 다시 돌리지 않는다(한 번만)', () => {
  const d = decide({ run: run({ run_attempt: 2 }), jobs: matrix() });
  assert.equal(d.rerun, false);
  assert.match(d.reason, /두 번째 이후 시도/);
});

test('실행 결론이 cancelled 면 다시 돌리지 않는다(사람이 누른 취소일 수 있다)', () => {
  const d = decide({ run: run({ conclusion: 'cancelled' }), jobs: matrix() });
  assert.equal(d.rerun, false);
  assert.match(d.reason, /cancelled 라 다시 돌리지 않음/);
});

test('pull_request 는 같은 저장소의 더 새 실행이 있으면 다시 돌리지 않고, head_repository 가 없으면 안 돌린다', () => {
  const pr = run({ event: 'pull_request' });
  const newer = decide({ run: pr, jobs: matrix(), runs: [{ id: 100, head_repository: REPO }, { id: 101, head_repository: REPO }] });
  assert.equal(newer.rerun, false);
  assert.match(newer.reason, /더 새 PR 실행\(101\)/);
  // 다른 저장소(포크)의 같은 이름 브랜치 실행이나 저장소를 모르는 실행은 세지 않는다
  assert.equal(decide({ run: pr, jobs: matrix(), runs: [{ id: 101, head_repository: { id: 8 } }, { id: 102, head_repository: null }] }).rerun, true);
  assert.equal(decide({ run: run({ head_repository: null }), jobs: matrix() }).rerun, false);
  assert.match(decide({ run: run({ head_repository: null }), jobs: matrix() }).reason, /head_repository/);
});

test('job 이름의 줄바꿈은 사유 문자열에서 빠진다(워크플로 명령 주입 막기)', () => {
  const evil = 'macos\r\n::error::가짜\n::set-output name=rerun::true';
  for (const jobs of [[unacquired(evil)], [failedTest(evil)]]) {
    const d = decide({ run: run(), jobs });
    assert.doesNotMatch(d.reason, /[\r\n]/);
    for (const n of d.unacquired) assert.doesNotMatch(n, /[\r\n]/);
  }
});

test('그 밖에 다시 돌리지 않는 경우: 성공한 실행, 실패한 job 이 없음, 실행 정보 없음. 건너뛴 step 만 있는 job 은 안 돈 것으로 봄', () => {
  assert.equal(decide({ run: run({ conclusion: 'success' }), jobs: [passed('a')] }).rerun, false);
  assert.equal(decide({ run: run(), jobs: [passed('a')] }).rerun, false);
  assert.equal(decide({ run: null, jobs: [] }).rerun, false);
  const skippedOnly = { ...unacquired('s'), steps: [{ name: 'Run npm test', status: 'completed', conclusion: 'skipped' }] };
  assert.equal(decide({ run: run(), jobs: [skippedOnly] }).rerun, true);
});

test('gh run rerun 바로 앞에서 다시 판정한다: 그 사이 같은 브랜치에 더 새 PR 실행이 생기면 안 돌리고, 그대로면 한 번만 돌린다', async () => {
  const pr = run({ event: 'pull_request' });
  // 첫 판정 때는 더 새 실행이 없고, 다시 받아 보니 생겼다
  const snaps = [{ run: pr, jobs: matrix(), runs: [{ id: 100, head_repository: REPO }] }, { run: pr, jobs: matrix(), runs: [{ id: 100, head_repository: REPO }, { id: 105, head_repository: REPO }] }];
  let loads = 0;
  let reruns = 0;
  const d = await rerunIfStill({ load: async () => snaps[loads++], rerun: async () => { reruns++; } });
  assert.equal(d.rerun, false);
  assert.equal(d.checks, 2);
  assert.equal(reruns, 0);
  assert.match(d.reason, /다시 확인했더니 바뀜: 같은 브랜치에 더 새 PR 실행\(105\)/);
  // 그 사이 누가 먼저 다시 돌려 시도가 2가 됐어도 안 돌린다
  loads = 0;
  const twice = [{ run: pr, jobs: matrix(), runs: [] }, { run: { ...pr, run_attempt: 2 }, jobs: matrix(), runs: [] }];
  assert.equal((await rerunIfStill({ load: async () => twice[loads++], rerun: async () => { reruns++; } })).rerun, false);
  assert.equal(reruns, 0);
  // 두 번 다 그대로면 딱 한 번 돌린다
  loads = 0;
  const d2 = await rerunIfStill({ load: async () => { loads++; return { run: pr, jobs: matrix(), runs: [] }; }, rerun: async () => { reruns++; } });
  assert.equal(d2.rerun, true);
  assert.equal(loads, 2);
  assert.equal(reruns, 1);
  // 첫 판정에서 안 돌리면 다시 받지도 않는다
  loads = 0;
  const d3 = await rerunIfStill({ load: async () => { loads++; return { run: run({ conclusion: 'cancelled' }), jobs: matrix() }; }, rerun: async () => { reruns++; } });
  assert.equal(d3.rerun, false);
  assert.equal(loads, 1);
  assert.equal(reruns, 1);
});
