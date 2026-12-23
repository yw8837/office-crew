// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 데스크톱 앱 빌드(결정 0055): 저장소의 앱 파일을 stage/ 에 모으고 electron-builder 로 설치 파일을 만든다.
// node build.mjs              지금 운영체제용 설치 파일(윈도우 setup.exe · 맥 dmg · 리눅스 AppImage·deb)을 ../dist/desktop 에
// node build.mjs --stage-only stage/ 만 만든다(npm start 로 창을 띄워 볼 때)
// 앱 코드(server·public·bin)는 고치지 않고 그대로 복사한다. 시험·문서 원본·개인 설정은 넣지 않는다
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const STAGE = path.join(HERE, 'stage');
const OUT = path.join(ROOT, 'dist', 'desktop');

// stage 에 들어가는 것(저장소 기준). 이 목록 밖은 넣지 않는다
export const STAGE_DIRS = ['bin', 'server', 'public'];
export const STAGE_FILES = ['LICENSE', 'COMMERCIAL-LICENSE.md', 'THIRD-PARTY-NOTICES.md', 'README.md', 'CHANGELOG.md'];

export function stage() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });
  // git 저장소면 추적하는 파일만 담는다(로컬에서 빌드해도 public/ 등에 둔 개인 파일·스크린샷이 설치 파일에 섞이지 않게). git 이 없으면 폴더째
  const tracked = trackedFiles(STAGE_DIRS);
  if (tracked) {
    const loose = untrackedFiles(STAGE_DIRS);
    if (loose.length) console.warn(`경고: git 에 아직 추가하지 않은 파일은 담지 않아(git add 하면 들어가): ${loose.join(', ')}`);
    for (const f of tracked) {
      fs.mkdirSync(path.dirname(path.join(STAGE, f)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, f), path.join(STAGE, f));
    }
  } else {
    for (const d of STAGE_DIRS) fs.cpSync(path.join(ROOT, d), path.join(STAGE, d), { recursive: true });
  }
  for (const f of STAGE_FILES) fs.copyFileSync(path.join(ROOT, f), path.join(STAGE, f));
  fs.copyFileSync(path.join(HERE, 'main.mjs'), path.join(STAGE, 'main.mjs'));
  fs.copyFileSync(path.join(HERE, 'build', 'icon.png'), path.join(STAGE, 'icon.png'));
  const appPkg = {
    name: 'office-crew', productName: 'Office Crew', version: pkg.version, description: pkg.description,
    author: { name: 'Office Crew contributors' }, homepage: pkg.homepage, license: pkg.license, type: 'module', main: 'main.mjs',
  };
  fs.writeFileSync(path.join(STAGE, 'package.json'), `${JSON.stringify(appPkg, null, 2)}\n`);
  return appPkg;
}

// git 이 추적하는(지금 작업 폴더에 있는) 파일 목록. git 이 없거나 저장소가 아니면 null
export function trackedFiles(dirs, cwd = ROOT) {
  try {
    const list = execFileSync('git', ['ls-files', '-z', '--', ...dirs], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean);
    return list.length ? list.filter((f) => fs.existsSync(path.join(cwd, f))) : null;
  } catch { return null; }
}

// git 이 추적하지 않는(무시 목록에도 없는) 새 파일. 로컬 빌드에서 빠지는 걸 알려 주려고
function untrackedFiles(dirs, cwd = ROOT) {
  try { return execFileSync('git', ['ls-files', '-z', '-o', '--exclude-standard', '--', ...dirs], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean); } catch { return []; }
}

export function builderConfig(electronVersion) {
  return {
    appId: 'com.officecrew.desktop',
    productName: 'Office Crew',
    electronVersion,
    directories: { app: 'stage', output: OUT, buildResources: 'build' },
    // 스크립트 그대로 둔다(asar 를 쓰면 방 참가 명령처럼 바깥에서 node 로 bin/office-crew.js 를 돌릴 수 없다)
    asar: false,
    npmRebuild: false,
    nodeGypRebuild: false,
    publish: null,
    artifactName: 'office-crew-${version}-${os}-${arch}.${ext}',
    win: { target: [{ target: 'nsis', arch: ['x64'] }], icon: 'build/icon.png' },
    // 설치 위치를 고를 수 있게(C 드라이브가 좁은 사람), 사용자 계정에만 깔아 관리자 권한을 묻지 않는다. 데이터 폴더(~/.office-crew)는 지우지 않는다
    nsis: {
      oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, createDesktopShortcut: true, createStartMenuShortcut: true,
      shortcutName: 'Office Crew', artifactName: 'office-crew-setup-${version}-x64.${ext}',
      // 설치 범위 선택 화면(모든 사용자 → 관리자 권한)을 건너뛰고 지금 사용자로 고정한다
      include: 'build/installer.nsh',
    },
    // 인증서가 없어서 맥은 임시 서명(ad-hoc, identity "-")만: 첫 실행 때 열기 확인이 뜬다. 임시 서명은 hardened runtime 을 끄라고 빌더 설명에 있다
    mac: { target: [{ target: 'dmg', arch: ['arm64', 'x64'] }], category: 'public.app-category.developer-tools', icon: 'build/icon.png', identity: '-', hardenedRuntime: false },
    linux: { target: [{ target: 'AppImage', arch: ['x64'] }, { target: 'deb', arch: ['x64'] }], category: 'Development', icon: 'build/icon.png', executableName: 'office-crew', maintainer: 'Office Crew contributors' },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const appPkg = stage();
  console.log(`stage/ 준비: office-crew ${appPkg.version}`);
  if (!process.argv.includes('--stage-only')) {
    const electronVersion = JSON.parse(fs.readFileSync(path.join(HERE, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
    const { build } = await import('electron-builder');
    const files = await build({ projectDir: HERE, config: builderConfig(electronVersion), publish: 'never' });
    console.log(files.map((f) => `  ${path.relative(ROOT, f)}`).join('\n'));
  }
}
