// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 경로·포트 등 전역 설정
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const VERSION = '1.6.1';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const HOST = '127.0.0.1';
const givenPort = process.env.OFFICE_CREW_PORT || process.env.PORT;
export const PORT_GIVEN = !!givenPort; // 사용자가 고른 포트(막혀 있어도 옮기지 않는다, server/port.js)
export const PORT = Number(givenPort || 4317);

export function homeDir() {
  return process.env.OFFICE_CREW_HOME || path.join(os.homedir(), '.office-crew');
}

export function dataDirs(home = homeDir()) {
  return {
    home,
    sessions: path.join(home, 'sessions'),
    uploads: path.join(home, 'uploads'),
    workspaces: path.join(home, 'workspaces'),
    skills: path.join(home, 'skills'),
    tmp: path.join(home, 'tmp'),
    handoff: path.join(home, 'handoff'), // 다른 AI에게 건네는 대화 전체 파일(세션별 폴더)
    browser: path.join(home, 'browser'), // 브라우저 MCP 의 출력 폴더(세션/에이전트별, 결정 0029)
    browserProfile: path.join(home, 'browser-profile'), // 진짜 브라우저 방식의 앱 전용 프로필(한 번에 한 실행만, 결정 0034)
  };
}

// 에이전트에게 맡기면 위험한 작업 폴더인지: 드라이브 맨 위, 홈 폴더 자체나 그 위, 앱 데이터 폴더(계정 로그인 폴더가 들어 있다) 안이나 그걸 품는 폴더.
// 앱이 세션마다 만드는 작업 폴더(workspaces)는 괜찮다
export function unsafeWorkdir(dir, appHome = homeDir()) {
  // 링크·짧은 이름을 풀어서 비교한다. 아직 없는 폴더는 있는 가장 가까운 상위 폴더까지 풀고 나머지를 붙인다
  const real = (p) => {
    try { return fs.realpathSync.native(p); } catch { /* 없는 폴더 */ }
    const up = path.dirname(p);
    return up === p ? p : path.join(real(up), path.basename(p));
  };
  const norm = (p) => {
    const r = real(path.resolve(p));
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  const within = (child, parent) => { const rel = path.relative(parent, child); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
  const d = norm(dir);
  const app = norm(appHome);
  if (d === path.parse(d).root) return true;
  if (within(norm(os.homedir()), d)) return true;
  if (within(d, norm(path.join(appHome, 'workspaces')))) return false;
  return within(d, app) || within(app, d);
}

export function ensureDirs(dirs) {
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
}
