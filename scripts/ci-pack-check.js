#!/usr/bin/env node
// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// CI 묶음 확인(.github/workflows/test.yml 의 checks 작업): `npm pack --dry-run --json` 이 고른 파일 목록을 본다. 아무것도 만들거나 올리지 않는다.
// - 들어가면 안 되는 것: package.json 의 files 에 없는 경로, 테스트·스크립트·CI 설정·에이전트 안내·결정 기록·개인 문서(docs/REQUIREMENTS.md) 같은 것
// - 꼭 들어가야 하는 것: 아래 MUST(files 와 따로 고정한 목록. files 에서 항목이 빠져도 잡는다), files 에 적은 파일, bin 이 가리키는 파일,
//   MUST·files 에 적은 폴더 안의 git 이 추적하는 파일 전부(예: 내장 Preact·htm)
// 사용: node scripts/ci-pack-check.js   끝 코드: 0 = 통과, 1 = 목록이 틀림, 2 = 확인을 못 함
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const say = (s) => console.log(`[ci-pack-check] ${s}`);
const nfc = (p) => p.replace(/\\/g, '/').normalize('NFC');

let packed;
try {
  const out = execSync('npm pack --dry-run --json', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  const j = JSON.parse(out);
  packed = (Array.isArray(j) ? j[0] : j).files.map((f) => nfc(f.path));
} catch (e) {
  console.error(`[ci-pack-check] 실패: npm pack --dry-run --json 을 읽지 못했어. ${e.stderr || e.message}`);
  process.exit(2);
}
const set = new Set(packed);

// files 항목 하나 → 그 경로가 맞는지 보는 함수(폴더는 그 아래 전부, * 는 / 를 넘지 않음)
const entries = (pkg.files || []).map(nfc).filter((e) => !e.startsWith('!')); // ! 로 시작하는 빼기 항목은 npm 이 처리한다
const isDir = (e) => { try { return fs.statSync(path.join(root, e)).isDirectory(); } catch { return false; } };
const matcher = (e) => {
  if (e.includes('*')) { const re = new RegExp(`^${e.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`); return (p) => re.test(p); }
  if (isDir(e)) return (p) => p.startsWith(`${e}/`);
  return (p) => p === e;
};
const allowed = [...entries.map(matcher), (p) => p === 'package.json'];

// 앱이 돌려면 꼭 있어야 하는 것: package.json 의 files 와 따로 고정한다(files 에서 public 같은 항목을 실수로 빼도 여기서 잡힌다). 끝이 / 면 폴더(그 아래 git 이 추적하는 파일 전부)
const MUST = ['bin/', 'server/', 'public/', 'package.json', 'docs/DESIGN.md', 'README.md', 'README.ko.md', 'README.ja.md', 'README.zh-CN.md',
  'LICENSE', 'COMMERCIAL-LICENSE.md', 'THIRD-PARTY-NOTICES.md', 'CHANGELOG.md', 'CODE_OF_CONDUCT.md', 'CONTRIBUTING.md', 'SECURITY.md',
  '오피스크루 실행.cmd', '오피스크루 실행 (창 없이).vbs']; // 윈도에서 두 번 눌러 여는 실행 파일(README 가 안내한다)

// 들어가면 안 되는 것(이유와 함께). files 밖의 경로는 아래 "files 에 없음" 으로도 잡히지만, 흔한 실수는 이유를 따로 적는다
const FORBIDDEN = [
  [/^test\//, '테스트(가짜 CLI 포함)'],
  [/^scripts\//, '개발용 스크립트'],
  [/^\.github\//, 'CI·저장소 설정'],
  [/^docs\/REQUIREMENTS\.md$/, '개인 문서(저장소에도 올리지 않는 파일)'],
  [/^docs\/(?!DESIGN\.md$)/, 'docs 는 DESIGN.md 만 넣는다'],
  [/(^|\/)(AGENTS|CLAUDE)\.md$/, '에이전트 안내 파일'],
  [/(^|\/)\.om[c]\//, '작업 도구의 상태 폴더'],
  [/(^|\/)node_modules\//, '의존성 폴더(런타임 의존성 0)'],
  [/(^|\/)(\.env[^/]*|\.token|settings\.json)$/, '비밀이 들 수 있는 파일'],
  [/\.(log|tgz)$/, '기록·묶음 파일'],
  [/^dist\//, 'npm run pack 결과 폴더'],
];

const problems = [];
for (const p of packed) {
  const bad = FORBIDDEN.find(([re]) => re.test(p));
  if (bad) problems.push(`들어가면 안 됨: ${p} — ${bad[1]}`);
  else if (!allowed.some((ok) => ok(p))) problems.push(`package.json 의 files 에 없는데 들어감: ${p}`);
}

// 꼭 들어가야 하는 것
const need = new Set();
for (const e of entries) {
  if (e.includes('*')) {
    const m = matcher(e);
    const dir = path.posix.dirname(e) === '.' ? '' : path.posix.dirname(e);
    const hits = fs.readdirSync(path.join(root, dir)).map((n) => (dir ? `${dir}/${n}` : n)).map(nfc).filter((p) => m(p));
    if (!hits.length) problems.push(`files 의 ${e} 에 맞는 파일이 저장소에 없음`);
    hits.forEach((p) => need.add(p));
  } else if (!isDir(e)) need.add(e);
}
for (const b of Object.values(typeof pkg.bin === 'string' ? { x: pkg.bin } : pkg.bin || {})) need.add(nfc(b));
let tracked = [];
try {
  tracked = execSync('git ls-files -z', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean).map(nfc);
} catch (e) {
  console.error(`[ci-pack-check] 실패: git ls-files 를 읽지 못했어. ${e.stderr || e.message}`);
  process.exit(2);
}
for (const e of entries.filter((x) => !x.includes('*') && isDir(x))) {
  const under = tracked.filter((p) => p.startsWith(`${e}/`));
  if (!under.length) problems.push(`files 의 폴더 ${e}/ 에 git 이 추적하는 파일이 없음`);
  under.forEach((p) => need.add(p));
}
for (const m of MUST) {
  if (!m.endsWith('/')) { need.add(nfc(m)); continue; }
  const under = tracked.filter((p) => p.startsWith(m));
  if (!under.length) problems.push(`꼭 들어가야 할 폴더 ${m} 에 git 이 추적하는 파일이 없음`);
  under.forEach((p) => need.add(p));
}
for (const p of need) if (!set.has(p)) problems.push(`빠짐: ${p}`);

say(`묶음 파일 ${packed.length}개, 꼭 들어가야 할 파일 ${need.size}개 확인`);
if (problems.length) {
  console.error(`[ci-pack-check] 실패: 문제 ${problems.length}개 (package.json 의 files 나 .npmignore 를 확인해)`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
say('통과: 들어가면 안 되는 파일 0, 빠진 파일 0');
