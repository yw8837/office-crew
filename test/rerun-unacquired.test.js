// 러너를 못 받은 실행만 한 번 다시 돌리는 판정(scripts/rerun-unacquired.js 의 decide). 네트워크·GitHub 없이 가짜 실행·job JSON 으로 본다.
// job 모양은 실제 "The job was not acquired by Runner" 실행의 /attempts/1/jobs 응답을 따랐다: 결론 cancelled, steps 빈 배열, runner_id 0. 실행 전체 결론은 failure
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../scripts/rerun-unacquired.js';

const STEPS = ['Set up job', 'Run actions/checkout@v4', 'Run actions/setup-node@v4', 'Run npm test', 'Complete job'];
const passed = (name) => ({ name, status: 'completed', conclusion: 'success', runner_id: 1, steps: STEPS.map((s) => ({ name: s, status: 'completed', conclusion: 'success' })) });
const unacquired = (name) => ({ name, status: 'completed', conclusion: 'cancelled', runner_id: 0, runner_name: '', steps: [] });
const failedTest = (name) => ({ name, status: 'completed', conclusion: 'failure', runner_id: 2,
  steps: STEPS.map((s) => ({ name: s, status: 'completed', conclusion: s === 'Run npm test' ? 'failure' : 'success' })) });
const run = (over = {}) => ({ id: 100, run_attempt: 1, conclusion: 'failure', ...over });
const matrix = () => [passed('test (windows-latest, 20)'), passed('test (ubuntu-latest, 22)'), unacquired('test (macos-latest, 20)'), unacquired('test (macos-latest, 22)')];

test('러너를 못 받은 job 만 있으면 다시 돌린다', () => {
  const d = decide({ run: run(), jobs: matrix(), newestId: 100 });
  assert.equal(d.rerun, true, d.reason);
  assert.deepEqual(d.unacquired, ['test (macos-latest, 20)', 'test (macos-latest, 22)']);
  // 실행 전체가 cancelled 로 끝난 경우도 같다
  assert.equal(decide({ run: run({ conclusion: 'cancelled' }), jobs: matrix(), newestId: 100 }).rerun, true);
});

test('step 이 돈 뒤 실패한 job(진짜 실패)이 하나라도 섞이면 다시 돌리지 않는다', () => {
  const d = decide({ run: run(), jobs: [...matrix(), failedTest('test (ubuntu-latest, 20)')], newestId: 100 });
  assert.equal(d.rerun, false);
  assert.match(d.reason, /\(진짜 실패\): test \(ubuntu-latest, 20\)/);
  // 첫 step 만 돌고 취소된 job 도 "돈 job" 이다
  const half = { ...unacquired('test (macos-latest, 20)'), steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, { name: 'Run npm test', status: 'completed', conclusion: 'cancelled' }] };
  assert.equal(decide({ run: run(), jobs: [half], newestId: 100 }).rerun, false);
});

test('두 번째 시도는 다시 돌리지 않는다(한 번만)', () => {
  const d = decide({ run: run({ run_attempt: 2 }), jobs: matrix(), newestId: 100 });
  assert.equal(d.rerun, false);
  assert.match(d.reason, /두 번째 이후 시도/);
});

test('그 밖에 다시 돌리지 않는 경우: 성공한 실행, 실패한 job 이 없음, 더 새 실행이 있음, 건너뛴 step 만 있는 job 은 안 돈 것으로 봄', () => {
  assert.equal(decide({ run: run({ conclusion: 'success' }), jobs: [passed('a')], newestId: 100 }).rerun, false);
  assert.equal(decide({ run: run(), jobs: [passed('a')], newestId: 100 }).rerun, false);
  const newer = decide({ run: run(), jobs: matrix(), newestId: 101 });
  assert.equal(newer.rerun, false);
  assert.match(newer.reason, /더 새 실행\(101\)/);
  assert.equal(decide({ run: null, jobs: [] }).rerun, false);
  const skippedOnly = { ...unacquired('s'), steps: [{ name: 'Run npm test', status: 'completed', conclusion: 'skipped' }] };
  assert.equal(decide({ run: run(), jobs: [skippedOnly], newestId: 100 }).rerun, true);
});
