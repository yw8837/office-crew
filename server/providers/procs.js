// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 앱이 비정상으로 꺼져도(강제 종료·전원) 띄워 둔 CLI가 남아 사용량을 쓰지 않게, 실행 중인 CLI를 파일에 적어 두고 다음 시작 때 정리한다.
// 파일은 앱 프로세스마다 하나(<pid>.json). 다른 앱이 아직 살아 있으면 그 파일은 건드리지 않는다.
// 정리할 때 프로세스 정보를 못 읽은 기록은 주인 PID 가 이름에 없는 파일(unread-<무작위>.json)로 옮겨 시작할 때마다 다시 본다
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const isWin = process.platform === 'win32';
const SAME_START_MS = 15000; // 적어 둔 시작 시각과 이만큼 다르면 PID 만 재사용된 다른 프로그램으로 본다
// 못 읽어 남긴 기록. 주인 PID 가 이름에 없어서 그 번호를 다른 프로그램(또는 새 앱)이 받아도 건너뛰거나 덮어쓰지 않고, "다른 앱"으로 세지도 않는다
const UNREAD = /^unread-[\w-]+\.json$/;

let dir = null;
const live = new Map();

function save() {
  if (!dir) return;
  const file = path.join(dir, `${process.pid}.json`);
  try {
    if (live.size) fs.writeFileSync(file, JSON.stringify([...live.values()]));
    else fs.rmSync(file, { force: true });
  } catch { /* 기록 실패가 실행을 막지는 않는다 */ }
}

export function initProcTracker(d) {
  dir = d;
  fs.mkdirSync(d, { recursive: true });
}

export function trackChild(child, name) {
  if (!dir || !child?.pid) return;
  const { pid } = child;
  live.set(pid, { pid, name: String(name), at: Date.now() });
  save();
  child.once('exit', () => { live.delete(pid); save(); });
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// CLI 를 돌리고 있는 다른 앱이 살아 있는지(이 데이터 폴더를 함께 쓰는 경우). 못 읽어 남긴 기록(unread-*.json)은 주인이 없어서 세지 않는다
export function otherAppRunning(d) {
  try {
    return fs.readdirSync(d).some((f) => /^\d+\.json$/.test(f) && Number(f.slice(0, -5)) !== process.pid && isAlive(Number(f.slice(0, -5))));
  } catch { return false; }
}

// PID 마다 { startedAt(ms), cmd }(도는 중의 시작 시각과 명령줄) | null(그런 프로세스가 없음) | undefined(못 읽음: 시간 초과·조회 실패)를 담은 Map.
// 윈도우는 PowerShell 한 번으로 다 묻는다([wmisearcher]: Get-CimInstance 보다 빨랐다). 맥·리눅스는 예전처럼 PID 마다 ps
export function procInfos(pids, { timeout = isWin ? 15000 : 5000 } = {}) {
  const out = new Map();
  const ns = [];
  for (const pid of pids) {
    const n = Number(pid);
    if (!Number.isInteger(n) || n <= 0) out.set(n, null);
    else if (!ns.includes(n)) ns.push(n);
  }
  if (!ns.length) return out;
  if (isWin) {
    const date = "[Management.ManagementDateTimeConverter]::ToDateTime($_.CreationDate).ToUniversalTime().ToString('o')";
    const script = `$ErrorActionPreference='Stop'; ([wmisearcher]'SELECT ProcessId,CreationDate,CommandLine FROM Win32_Process WHERE ${ns.map((n) => `ProcessId=${n}`).join(' OR ')}').Get() | ForEach-Object { if ($_.CreationDate) { "$($_.ProcessId)\`t$(${date})\`t$($_.CommandLine -replace '[\\r\\n]+', ' ')" } }`;
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout });
    if (r.error || r.status !== 0) return out; // 시간 초과·PowerShell 실패: 물은 PID 는 모두 못 읽음(undefined)
    for (const n of ns) out.set(n, null); // 질의는 됐다: 답에 없는 PID 는 끝난 것
    for (const line of String(r.stdout || '').split(/\r?\n/)) {
      const [pid, when, ...cmd] = line.split('\t');
      const startedAt = Date.parse(when);
      if (out.has(Number(pid)) && !Number.isNaN(startedAt)) out.set(Number(pid), { startedAt, cmd: cmd.join('\t') });
    }
    return out;
  }
  for (const n of ns) {
    const r = spawnSync('ps', ['-o', 'lstart=,args=', '-p', String(n)], { encoding: 'utf8', timeout });
    if (r.error) continue; // 시간 초과·ps 실행 실패: 못 읽음(undefined)
    const line = String(r.stdout || '').trim();
    const startedAt = Date.parse(line.slice(0, 24));
    out.set(n, !line || Number.isNaN(startedAt) ? null : { startedAt, cmd: line.slice(24) });
  }
  return out;
}

// PID 하나: { startedAt, cmd } | null(없음) | undefined(못 읽음)
export function procInfo(pid) {
  return procInfos([pid]).get(Number(pid));
}

function killPid(pid) {
  try {
    if (isWin) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 15000 });
    else { try { process.kill(-pid, 'SIGTERM'); } catch { process.kill(pid, 'SIGTERM'); } }
  } catch { /* 이미 끝남 */ }
}

// 죽은 앱이 남긴 기록(<pid>.json)과 지난 시작이 못 읽어 남긴 기록(unread-*.json, 주인과 상관없이 매번 본다)을 보고, 아직 도는 CLI를 끈다.
// 시작 시각과 이름이 둘 다 맞을 때만 끈다(PID 재사용으로 남의 프로그램을 끄지 않게). 끈 개수를 돌려준다.
// 살아 있는데 프로세스 정보를 못 읽은 것(시간 초과·조회 실패)은 끄지 않고 unread-*.json 에 모아 다음 시작 때 다시 본다. 조회에서 없던 것은 끝난 것으로 버린다.
// info(pid): 시험용. procInfo 와 같은 값을 돌려준다(없으면 살아 있는 기록 전부를 procInfos 한 번으로 묻는다)
export function reapLeftovers(d, { info = null, kill = killPid } = {}) {
  let files = [];
  try {
    files = fs.readdirSync(d).filter((f) => UNREAD.test(f) || (/^\d+\.json$/.test(f) && Number(f.slice(0, -5)) !== process.pid && !isAlive(Number(f.slice(0, -5)))));
  } catch { return 0; }
  const recs = new Map(); // 같은 CLI 가 두 파일에 있으면(동시에 시작한 두 앱이 같은 기록을 각자 옮겼을 때) 한 번만 본다
  for (const f of files) {
    let list = [];
    try { list = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch { /* 깨진 기록은 지운다 */ }
    for (const p of Array.isArray(list) ? list : []) if (Number.isInteger(p?.pid) && isAlive(p.pid)) recs.set(`${p.pid}:${p.at}`, p);
  }
  let look = info;
  if (!look) { const m = procInfos([...recs.values()].map((p) => p.pid)); look = (pid) => m.get(pid); }
  let killed = 0;
  const unread = [];
  for (const p of recs.values()) {
    const cur = look(p.pid);
    if (cur === undefined) { unread.push(p); continue; }
    if (!cur || Math.abs(cur.startedAt - p.at) > SAME_START_MS) continue;
    if (!String(cur.cmd).toLowerCase().includes(String(p.name).toLowerCase())) continue;
    kill(p.pid);
    killed++;
  }
  // 못 읽은 것을 새 파일에 먼저 적고(임시 파일에 다 쓴 뒤 이름을 바꿔 다른 앱이 반쯤 쓴 파일을 읽지 않게) 그다음 읽은 파일을 지운다.
  // 동시에 시작한 다른 앱과 겹쳐도 기록은 늘 어느 한 파일에 남는다(같은 기록이 두 파일에 생기면 다음 시작에 합친다)
  if (unread.length) {
    const file = path.join(d, `unread-${randomUUID()}.json`);
    try {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(unread));
      fs.renameSync(`${file}.tmp`, file);
    } catch { return killed; } // 못 남기면 읽은 파일을 그대로 둔다(다음 시작에 다시 본다. 앱 시작은 막지 않는다)
  }
  for (const f of files) fs.rmSync(path.join(d, f), { force: true });
  return killed;
}
