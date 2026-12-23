#!/usr/bin/env node
// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// "러너를 못 받은" 실행만 한 번 다시 돌릴지 판정한다(.github/workflows/rerun-unacquired.yml 이 부른다). 런타임 의존성 없이 Node 내장(fetch)만 쓴다.
// GitHub 의 호스트 러너가 모자라면 job 이 step 하나 없이 cancelled 로 끝나고("The job was not acquired by Runner"), 실행 전체는 failure 가 된다.
// 판정(decide): 다시 돌리는 건 아래가 모두 맞을 때뿐이다
//  - 실행의 첫 시도(run_attempt 1)이고 결론이 failure(cancelled 는 사람이 누른 취소일 수 있어 받지 않는다)
//  - 실행을 만든 저장소(head_repository)를 알 수 있음
//  - pull_request 실행이면 같은 저장소·브랜치에 더 새 실행이 없음(새 push 가 옛 실행을 대신한다). push 등은 커밋마다 따로라 보지 않는다(병합 커밋마다 결과를 남긴다)
//  - failure·cancelled 로 끝난 job 이 있고, 그 job 이 전부 러너를 못 받은 꼴: step 을 하나도 돌리지 않았고 러너가 없음(runner_id 0 또는 runner_name 빈 값)
//    진짜 테스트 실패(step 이 돈 job, 러너를 받은 job)가 하나라도 있으면 다시 돌리지 않는다
// 사용(워크플로 안): GITHUB_TOKEN·GH_TOKEN·GITHUB_REPOSITORY·RUN_ID 를 주고 node scripts/rerun-unacquired.js --rerun
//   판정이 '다시 돌림'이면 실행 정보를 새로 받아 한 번 더 판정하고(그 사이 같은 브랜치에 더 새 PR 실행이 생겼으면 안 돌린다), 그래도 맞으면 바로 gh run rerun <id> --failed 를 한 번 부른다
//   --rerun 없이 부르면 판정만 찍는다(로컬 확인용. GitHub 에 아무것도 쓰지 않는다)
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BAD = new Set(['failure', 'cancelled']);
// step 이 하나라도 실제로 돌았나(건너뜀은 돈 것으로 보지 않는다)
const ran = (job) => (job.steps || []).some((s) => s.status === 'in_progress' || (s.status === 'completed' && s.conclusion !== 'skipped'));
const noRunner = (job) => job.runner_id === 0 || job.runner_id == null || !String(job.runner_name ?? '').trim();
const unacquired = (job) => !ran(job) && noRunner(job);
// 로그에 찍는 job 이름: 줄바꿈·제어 문자를 빼서 "::명령::" 줄을 새로 만들 수 없게(워크플로 명령 주입 막기)
export const clean = (x) => String(x ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').slice(0, 200);
const names = (list) => list.map((j) => clean(j.name)).join(', ');

// run: 실행 하나(/actions/runs/{id}), jobs: 그 시도의 job 목록, runs: 같은 워크플로·브랜치·이벤트의 실행 목록(pull_request 일 때만 본다)
// → { rerun, reason, unacquired: [job 이름] }
export function decide({ run, jobs, runs = [] }) {
  const no = (reason) => ({ rerun: false, reason, unacquired: [] });
  if (!run) return no('실행 정보가 없음');
  if (run.run_attempt !== 1) return no(`두 번째 이후 시도(${clean(run.run_attempt)})라 다시 돌리지 않음`);
  if (run.conclusion !== 'failure') return no(`실행 결론이 ${clean(run.conclusion)} 라 다시 돌리지 않음(failure 만 다시 돌림)`);
  const repo = run.head_repository?.id;
  if (repo == null) return no('실행을 만든 저장소(head_repository)를 알 수 없어 다시 돌리지 않음');
  if (run.event === 'pull_request') {
    const newer = (runs || []).filter((x) => x.id > run.id && x.head_repository?.id != null && x.head_repository.id === repo);
    if (newer.length) return no(`같은 브랜치에 더 새 PR 실행(${clean(Math.max(...newer.map((x) => x.id)))})이 있어 다시 돌리지 않음`);
  }
  const bad = (jobs || []).filter((j) => BAD.has(j.conclusion));
  if (!bad.length) return no('failure·cancelled 로 끝난 job 이 없음');
  const real = bad.filter((j) => !unacquired(j));
  if (real.length) return no(`step 이 돌았거나 러너를 받은 뒤 끝난 job 이 있음(진짜 실패): ${names(real)}`);
  return { rerun: true, reason: `러너를 못 받은 job 만 있음: ${names(bad)}`, unacquired: bad.map((j) => clean(j.name)) };
}

async function api(p) {
  const r = await fetch(`https://api.github.com${p}`, { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
  if (!r.ok) throw new Error(`GitHub API ${r.status} ${p}`);
  return r.json();
}

// 판정 → (다시 돌릴 거면) 새로 받아 다시 판정 → 그래도 맞으면 rerun. load: () => { run, jobs, runs }, rerun: 실제로 다시 돌리는 함수(시험에서는 가짜)
// → { rerun(돌렸나), reason, checks(판정 횟수) }
export async function rerunIfStill({ load, rerun }) {
  const first = decide(await load());
  if (!first.rerun) return { rerun: false, reason: first.reason, checks: 1 };
  const again = decide(await load()); // gh run rerun 바로 앞에서 한 번 더: 그 사이 더 새 실행이 생겼거나 누가 이미 다시 돌렸으면 멈춘다
  if (!again.rerun) return { rerun: false, reason: `다시 확인했더니 바뀜: ${again.reason}`, checks: 2 };
  await rerun();
  return { rerun: true, reason: again.reason, checks: 2 };
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const id = Number(process.env.RUN_ID);
  const doIt = process.argv.includes('--rerun');
  if (!repo || !id || !process.env.GITHUB_TOKEN) throw new Error('GITHUB_REPOSITORY·RUN_ID·GITHUB_TOKEN 이 필요해');
  let seen = null;
  const load = async () => {
    const run = await api(`/repos/${repo}/actions/runs/${id}`);
    const jobs = [];
    for (let page = 1; page <= 10; page++) {
      const j = await api(`/repos/${repo}/actions/runs/${id}/attempts/${run.run_attempt}/jobs?per_page=100&page=${page}`);
      jobs.push(...j.jobs);
      if (jobs.length >= j.total_count || !j.jobs.length) break;
    }
    let runs = [];
    if (run.event === 'pull_request') { // 더 새 실행은 pull_request 일 때만 본다
      const q = new URLSearchParams({ branch: run.head_branch || '', event: run.event, per_page: '20' });
      runs = (await api(`/repos/${repo}/actions/workflows/${run.workflow_id}/runs?${q}`)).workflow_runs;
    }
    seen = run;
    return { run, jobs, runs };
  };
  const rerun = async () => {
    if (!doIt) { console.log('[rerun-unacquired] --rerun 이 없어 다시 돌리지는 않음(판정만)'); return; }
    execFileSync('gh', ['run', 'rerun', String(id), '--failed', '--repo', repo], { stdio: 'inherit' });
  };
  const d = await rerunIfStill({ load, rerun });
  console.log(`[rerun-unacquired] 실행 ${id} (시도 ${clean(seen?.run_attempt)}, ${clean(seen?.conclusion)}, 판정 ${d.checks}번): ${d.rerun ? (doIt ? '다시 돌림' : '다시 돌릴 대상') : '그대로 둠'} — ${d.reason}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`[rerun-unacquired] 판정 실패: ${clean(e.message)}`); process.exit(1); });
}
