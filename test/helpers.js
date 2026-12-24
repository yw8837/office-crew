// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 테스트 공통: 임시 데이터 폴더 + 가짜 CLI를 PATH 맨 앞에 두고 앱을 띄운다
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/index.js';
import { clearResolveCache } from '../server/providers/util.js';
import net from 'node:net';

// fetch(undici)가 막는 포트(WHATWG "bad ports")를 피해서 빈 포트를 고른다(OS 가 우연히 그런 포트를 주면 테스트가 실패함)
const BAD_PORTS = new Set([1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
export async function freePort() {
  for (;;) {
    const port = await new Promise((resolve, reject) => {
      const s = net.createServer();
      s.once('error', reject);
      s.listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => resolve(p)); });
    });
    if (!BAD_PORTS.has(port)) return port;
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));

// 시험용 임시 폴더. 시험 프로세스가 끝날 때 한 번 더 지운다: 윈도우 파일 잠금으로 못 지웠거나, 앱을 닫은 뒤 늦은 저장이 다시 만든 폴더가 남지 않게
const RM = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };
const temps = new Set();
process.on('exit', () => { for (const d of temps) { try { fs.rmSync(d, RM); } catch { /* 아직 잠겨 있으면 남긴다 */ } } });
export function tempDir(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.add(d);
  return d;
}

export function installFakeClis(dir) {
  const map = { claude: 'fake-claude.js', codex: 'fake-codex.js', gemini: 'fake-gemini.js', 'fake-acp': 'fake-acp.js', agy: 'fake-agy.js' };
  for (const [name, script] of Object.entries(map)) {
    fs.copyFileSync(path.join(here, 'fake-cli', script), path.join(dir, script));
    if (process.platform === 'win32') fs.writeFileSync(path.join(dir, `${name}.cmd`), `@ECHO off\r\nnode "%~dp0\\${script}" %*\r\n`);
    else { fs.writeFileSync(path.join(dir, name), `#!/bin/sh\nexec node "$(dirname "$0")/${script}" "$@"\n`); fs.chmodSync(path.join(dir, name), 0o755); }
  }
  // 가짜 스크립트가 ESM 으로 읽히게
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  // 이 프로세스에선 이 폴더 밖의 CLI를 띄우지 못하게 한다(진짜 AI CLI 차단. server/providers/util.js 의 fakeOnlyError)
  process.env.OFFICE_CREW_FAKE_ONLY = '1';
  process.env.OFFICE_CREW_FAKE_BIN = dir;
}

// 조건이 참(truthy)이 될 때까지 기다린다. 시간이 넘으면 무엇을 기다렸는지와 마지막 상태를 담아 실패한다.
// 고정 시간 잠자기(await sleep(300) 등) 대신 이걸 쓴다(test/hygiene.test.js 의 잠자기 개수 기준값)
export async function waitFor(cond, { timeout = 15000, interval = 25, what = '조건' } = {}) {
  const t0 = Date.now();
  let last;
  for (;;) {
    try { last = await cond(); } catch (e) { last = e; } // 조건이 던진 오류도 마지막 상태로 남긴다
    if (last && !(last instanceof Error)) return last;
    if (Date.now() - t0 > timeout) {
      let shown;
      try { shown = last instanceof Error ? `${last.name}: ${last.message}` : JSON.stringify(last); } catch { shown = String(last); }
      throw new Error(`${what} 대기 시간 초과(${timeout}ms). 마지막 상태: ${String(shown).slice(0, 500)}`);
    }
    await new Promise((r) => setTimeout(r, interval));
  }
}

// 새 대화의 첫 프롬프트 맨 앞에는 호출마다 달라지는 지시가 붙는다(결정 0023: 그 실행만 읽기 전용인 차례의 권한 문장, 규칙 파일 읽기, 묻기 안내, 역할 노트의 참고 블록).
// 이어 가는 대화에는 그 대화가 못 받은 것(묻기 안내·규칙 파일 줄, 바뀐 역할 노트 블록, 아직 못 받은 노트 항목)만 같은 자리에 붙는다.
// 그 덩어리는 빈 줄 없이 이어지고 빈 줄 하나로 본문과 갈린다. 본문의 모양을 보는 테스트는 이걸로 덩어리를 떼고 본다(덩어리 자체는 test/prompt-assembly.test.js 가 본다).
// 덩어리가 붙으면 안 되는 호출(노트가 안 바뀐 이어 가는 호출 등)은 HEAD_STARTS 로 시작하지 않는지 직접 본다
export const HEAD_STARTS = ['권한: ', '이번 조사는 도구 없이', '작업 폴더에 CLAUDE.md', '사용자에게 묻기:', '브라우저: ', '아래 "참고 ', '역할 노트가 바뀌었어', '역할 노트에서 이번 일과'];
export function promptBody(p) {
  const s = String(p ?? '');
  if (!HEAD_STARTS.some((h) => s.startsWith(h))) return s;
  const at = s.indexOf('\n\n');
  return at < 0 ? s : s.slice(at + 2);
}

// 가상 AI(mock, 사용량 0) 에이전트 넷과 그 팀을 API로 만든다. 첫 실행 데이터에는 이제 가상 에이전트가 없어서(결정 0021) 필요한 테스트가 직접 만든다.
// 모양은 예전 데모 팀과 같다: 조사 → 정리·분석(둘이 병렬, 끝나면 승인 대기) → 빌드. id 는 고정이라 테스트가 이름 대신 id 로 가리킨다
export const MOCK = { team: 'team-mock', researcher: 'mock-researcher', organizer: 'mock-organizer', analyst: 'mock-analyst', builder: 'mock-builder' };
export async function addMockTeam(api) {
  const agent = async (id, name, role, effort, permission = 'plan') => {
    const r = await api('POST', '/api/agents', { id, name, role, provider: 'mock', model: 'mock-fast', effort, permission, routing: 'manual', skills: [], connectors: [] });
    if (r.status !== 200 || r.json?.id !== id) throw new Error(`가상 에이전트 ${id} 를 만들지 못했어: ${r.status} ${r.text}`);
  };
  await agent(MOCK.researcher, '가상 조사봇', '조사', 'medium');
  await agent(MOCK.organizer, '가상 정리봇', '정리', 'medium');
  await agent(MOCK.analyst, '가상 분석봇', '분석', 'high');
  await agent(MOCK.builder, '가상 빌드봇', '빌드', 'xhigh', 'edit');
  const r = await api('POST', '/api/teams', {
    id: MOCK.team, name: '가상 팀 (사용량 0)',
    stages: [
      { label: '조사', agentIds: [MOCK.researcher] },
      { label: '정리·분석', agentIds: [MOCK.organizer, MOCK.analyst], approve: true },
      { label: '빌드', agentIds: [MOCK.builder] },
    ],
  });
  if (r.status !== 200 || r.json?.id !== MOCK.team) throw new Error(`가상 팀을 만들지 못했어: ${r.status} ${r.text}`);
  return MOCK;
}

// browserEnv: 브라우저 방식(결정 0034)의 설치 찾기·띄우기·명령 찾기. 기본은 "설치된 크롬·엣지 없음, aside 없음, 띄우기 금지"라
// 시험이 이 PC 에 설치된 브라우저에 따라 달라지지 않는다(시험이 t.app.orch.browserEnv 를 바꿔 끼울 수 있다)
// home: 데이터 폴더를 직접 줄 때(속도 측정 test/measure/speed.js 가 미리 만든 합성 데이터). 주지 않으면 임시 폴더 안. 닫을 때 지우는 건 임시 폴더뿐이다
// record: false 면 이벤트를 events 에 복사해 두지 않는다(속도 측정이 그 복사 비용을 서버 CPU·메모리로 재지 않게)
// watchLimits: 한도 다시 읽기의 1분 타이머(Codex 기록 보기)를 켤지. 기본은 끈다(그 기능을 보는 시험만 켠다)
// savings·skillsByPath: 앱의 기본값은 절약·스킬 경로 목록이지만(2026-12-14), 기존 시험은 "지금까지대로"를 전제로 쓴 거라 시험 앱은 보통·스킬 본문으로 띄운다. 기본값 시험은 null 을 줘서 앱 기본값 그대로 띄운다
// scoresFetch: 공개 모델 점수 받기(결정 0053)가 쓰는 fetch. 기본은 부르면 실패하는 가짜(시험이 바깥 인터넷에 닿지 않게). 보는 시험은 세는 가짜를 준다
// 화면에서 fake-only 줄("시험 실행이라 받지 않음")을 보려면 server/benchmarks.js 의 defaultFetch 를 넘겨(이 가짜는 net 으로 보인다)
// mailFetch: 노션 우체통(결정 0058)이 쓰는 fetch. 기본은 같은 가짜(부르면 실패)
const noOutside = () => { throw new Error('시험에서 바깥 주소를 부르려 했어(scoresFetch 를 가짜로 바꿔 끼워 줘)'); };
export async function startTestApp({ browserEnv = {}, home = null, record = true, watchLimits = false, savings = 'normal', skillsByPath = false, scoresFetch = noOutside, mailFetch = noOutside } = {}) {
  const root = tempDir('office-crew-test-');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  installFakeClis(bin);
  // 가드가 허용하는 폴더를 이 테스트 전용 임시 폴더 전체로 넓힌다(테스트가 여기에 직접 만든 .cmd 같은 도우미 스크립트도 띄울 수 있게).
  // 진짜 CLI는 이 폴더에 있을 수 없으니 막는 힘은 같다
  process.env.OFFICE_CREW_FAKE_BIN = root;
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  process.env.FAKE_LOG = path.join(root, 'fake.log');
  clearResolveCache();
  // 실제 gemini·hermes 등 CLI 탐지는 하지 않는다(테스트 중 실제 명령 실행 0)
  // 개발 PC 의 실제 ~/.codex·~/.claude(한도·대화 기록)를 테스트가 읽지 않게 임시 폴더로(테스트가 직접 정한 임시 폴더는 그대로)
  for (const [k, d] of [['CODEX_HOME', 'codex-home'], ['CLAUDE_CONFIG_DIR', 'claude-home']]) {
    if (!process.env[k] || !path.resolve(process.env[k]).startsWith(path.resolve(os.tmpdir()))) process.env[k] = path.join(root, d);
  }
  // 첫 실행 기본 데이터는 OS 언어로 만들어지므로, 테스트(한국어 원문 검사)는 한국어로 고정한다
  process.env.LANG = 'ko_KR.UTF-8';
  const noLaunch = () => { throw new Error('시험에서 브라우저를 띄우려 했어(browserEnv.launch 를 바꿔 끼워 줘)'); };
  const app = createApp({ home: home || path.join(root, 'home'), port: 0, detect: false, watchLimits, scoresFetch, mailFetch, browserEnv: { find: () => null, launch: noLaunch, resolve: () => null, ...browserEnv } });
  const port = await app.listen(await freePort());
  app.store.settings.mockSpeed = 0.05;
  if (savings) app.store.settings.savings = savings;
  if (skillsByPath !== null) app.store.settings.skillsByPath = skillsByPath;
  // 테스트는 한국어 문구(원문)를 검사하므로 서버 언어를 한국어로 고정한다(OS 언어와 무관하게)
  app.store.settings.lang = 'ko';
  const events = [];
  // SSE 처럼 보낸 순간의 값을 복사해 둔다(같은 객체가 나중에 바뀌어도 기록은 그대로)
  if (record) app.bus.on((type, data) => events.push({ type, data: structuredClone(data), at: Date.now() }));
  const base = `http://127.0.0.1:${port}`;
  // 응답을 하나도 못 받고 연결이 끊긴 경우(fetch failed + 연결 오류 코드)에만 한 번 다시 보낸다.
  // CI 의 윈도우·Node 20 에서 한 번 이렇게 끊긴 적이 있다(원인 코드는 기록에 없었다). 다시도 실패하면 원인 코드를 오류에 붙인다
  const RETRY = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_CLOSED']);
  const why = (e) => e.cause?.code || e.cause?.message || '없음';
  const api = async (method, p, body, headers = {}) => {
    const init = {
      method, headers: { 'Content-Type': 'application/json', 'X-Office-Token': app.token, ...headers },
      body: body === undefined ? undefined : (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
    };
    let r;
    try { r = await fetch(base + p, init); } catch (e) {
      if (!RETRY.has(e.cause?.code)) throw new Error(`${e.message} (${method} ${p}, 원인: ${why(e)})`, { cause: e });
      process.stderr.write(`[시험 도우미] ${method} ${p} 연결이 끊겨(${e.cause.code}) 한 번 다시 보냄\n`);
      try { r = await fetch(base + p, init); } catch (e2) { throw new Error(`${e2.message} (${method} ${p}, 다시 보내도 실패, 원인: ${why(e2)})`, { cause: e2 }); }
    }
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 비JSON */ }
    return { status: r.status, json, text };
  };
  const waitFor = async (pred, ms = 15000, label = '조건') => {
    const t0 = Date.now();
    for (;;) {
      const v = await pred(); // 조건이 비동기여도 그 결과를 본다(Promise 자체는 늘 참이라 기다리지 않고 지나간다)
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`${label} 대기 시간 초과`);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const fakeLog = () => { try { return fs.readFileSync(process.env.FAKE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  return {
    app, port, base, api, events, waitFor, fakeLog, root,
    async close() { await app.close(); fs.rmSync(root, RM); },
  };
}
