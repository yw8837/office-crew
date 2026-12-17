#!/usr/bin/env node
// "러너를 못 받은" 실행만 한 번 다시 돌릴지 판정한다(.github/workflows/rerun-unacquired.yml 이 부른다). 런타임 의존성 없이 Node 내장(fetch)만 쓴다.
// GitHub 의 호스트 러너가 모자라면 job 이 step 하나 없이 cancelled 로 끝나고("The job was not acquired by Runner"), 실행 전체는 failure 가 된다.
// 판정(decide): 다시 돌리는 건 아래가 모두 맞을 때뿐이다
//  - 실행의 첫 시도(run_attempt 1)이고 결론이 failure 또는 cancelled
//  - 같은 워크플로·같은 브랜치·같은 이벤트에 더 새 실행이 없음(동시 실행 취소로 밀려난 옛 실행을 되살리지 않게)
//  - failure·cancelled 로 끝난 job 이 있고, 그 job 이 전부 step 을 하나도 돌리지 않음(진짜 테스트 실패가 하나라도 있으면 다시 돌리지 않는다)
// 사용(워크플로 안): GITHUB_TOKEN·GITHUB_REPOSITORY·RUN_ID 를 주고 node scripts/rerun-unacquired.js → GITHUB_OUTPUT 에 rerun=true|false
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BAD = new Set(['failure', 'cancelled']);
// step 이 하나라도 실제로 돌았나(건너뜀은 돈 것으로 보지 않는다)
const ran = (job) => (job.steps || []).some((s) => s.status === 'in_progress' || (s.status === 'completed' && s.conclusion !== 'skipped'));

// run: 실행 하나(/actions/runs/{id}), jobs: 그 시도의 job 목록, newestId: 같은 워크플로·브랜치·이벤트·저장소의 가장 새 실행 id(모르면 null)
// → { rerun, reason, unacquired: [job 이름] }
export function decide({ run, jobs, newestId = null }) {
  const no = (reason) => ({ rerun: false, reason, unacquired: [] });
  if (!run) return no('실행 정보가 없음');
  if (run.run_attempt !== 1) return no(`두 번째 이후 시도(${run.run_attempt})라 다시 돌리지 않음`);
  if (!BAD.has(run.conclusion)) return no(`실행 결론이 ${run.conclusion} 라 다시 돌리지 않음`);
  if (newestId != null && newestId !== run.id) return no(`더 새 실행(${newestId})이 있어 다시 돌리지 않음`);
  const bad = (jobs || []).filter((j) => BAD.has(j.conclusion));
  if (!bad.length) return no('failure·cancelled 로 끝난 job 이 없음');
  const real = bad.filter(ran);
  if (real.length) return no(`step 이 돈 뒤 실패한 job 이 있음(진짜 실패): ${real.map((j) => j.name).join(', ')}`);
  return { rerun: true, reason: `러너를 못 받은 job 만 있음: ${bad.map((j) => j.name).join(', ')}`, unacquired: bad.map((j) => j.name) };
}

async function api(p) {
  const r = await fetch(`https://api.github.com${p}`, { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
  if (!r.ok) throw new Error(`GitHub API ${r.status} ${p}`);
  return r.json();
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const id = Number(process.env.RUN_ID);
  if (!repo || !id || !process.env.GITHUB_TOKEN) throw new Error('GITHUB_REPOSITORY·RUN_ID·GITHUB_TOKEN 이 필요해');
  const run = await api(`/repos/${repo}/actions/runs/${id}`);
  const jobs = [];
  for (let page = 1; page <= 10; page++) {
    const j = await api(`/repos/${repo}/actions/runs/${id}/attempts/${run.run_attempt}/jobs?per_page=100&page=${page}`);
    jobs.push(...j.jobs);
    if (jobs.length >= j.total_count || !j.jobs.length) break;
  }
  const q = new URLSearchParams({ branch: run.head_branch || '', event: run.event || '', per_page: '20' });
  const list = await api(`/repos/${repo}/actions/workflows/${run.workflow_id}/runs?${q}`);
  const same = list.workflow_runs.filter((x) => x.head_repository?.id === run.head_repository?.id);
  const newestId = same.length ? Math.max(...same.map((x) => x.id)) : null;
  const d = decide({ run, jobs, newestId });
  console.log(`[rerun-unacquired] 실행 ${id} (시도 ${run.run_attempt}, ${run.conclusion}): ${d.rerun ? '다시 돌림' : '그대로 둠'} — ${d.reason}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `rerun=${d.rerun}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`[rerun-unacquired] 판정 실패: ${e.message}`); process.exit(1); });
}
