// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 진짜 AI CLI 하나로 "스킬을 파일 경로로만 줘도 에이전트가 그 파일을 읽는가"를 확인하는 손 도구(사람이 돌린다). 결정 0023 개정(2026-12-14)의 스킬 경로 목록을 진짜 CLI 로 확인하는 자리.
// 테스트 목록(package.json)에는 넣지 않는다. npm test 는 진짜 CLI 를 띄우지 않는다.
//
// 사용: OFFICE_CREW_REAL_CHECK=1 node test/measure/skill-read-check.mjs <claude|codex|antigravity>
//   - OFFICE_CREW_REAL_CHECK=1 이 없으면 아무것도 띄우지 않고 끝난다.
//   - 이 PC 에 깔려 있고 로그인된 그 CLI 를 한 번 띄운다(질문 하나, 읽기 전용 권한). 사용량이 조금 든다.
//   - 데이터 폴더는 임시 폴더다(~/.office-crew 는 쓰지 않는다). 끝나면 지운다. CLI 의 로그인 파일은 앱도 이 스크립트도 읽지 않는다(CLI 가 알아서 쓴다).
//   - 임시 스킬(본문에 이번에만 만든 암호 낱말) 하나를 에이전트에 붙이고, 그 스킬은 본문 대신 이름·설명·경로 목록으로만 간다. 암호는 그 파일 안에만 있어서
//     답에 암호가 있으면 에이전트가 경로로 그 파일을 읽은 것이다.
//   - 안티그래비티(명령이 agy 인 ACP 항목)는 이 확인(2026-12-15) 뒤로 앱 기본값이 경로다(providers/acp.js 의 isAgyEntry). Gemini 등 다른 ACP 는 아직 본문이라,
//     이 스크립트가 이 프로세스 안에서만 경로로 바꿔 시험한다. 그 CLI 에서 암호가 나와도 기본값을 바꿀지는 사람이 정한다.
// 출력: 답에 암호가 들었는지, 그 파일을 가리킨 도구 호출이 있었는지, 사용량 숫자(입력·출력·캐시 읽기·캐시 쓰기·비용·걸린 시간). 암호가 나오면 종료 코드 0, 아니면 1(2 는 쓰는 법이 틀림).

if (process.env.OFFICE_CREW_REAL_CHECK !== '1') {
  console.error('진짜 CLI 를 띄우는 확인이라 OFFICE_CREW_REAL_CHECK=1 을 줘야 돌아. 아무것도 띄우지 않았어.');
  process.exit(2);
}
const provider = process.argv[2];
if (!['claude', 'codex', 'antigravity'].includes(provider)) {
  console.error('사용: OFFICE_CREW_REAL_CHECK=1 node test/measure/skill-read-check.mjs <claude|codex|antigravity>');
  process.exit(2);
}
if (process.env.OFFICE_CREW_FAKE_ONLY) {
  console.error('OFFICE_CREW_FAKE_ONLY 가 켜져 있어서 진짜 CLI 를 띄울 수 없어. 그 환경 변수를 빼고 다시 돌려.');
  process.exit(2);
}

const fs = await import('node:fs');
const os = await import('node:os');
const path = await import('node:path');
const crypto = await import('node:crypto');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-skillcheck-')); // 임시 데이터 폴더(진짜 데이터 폴더는 쓰지 않는다)
const home = path.join(root, 'home');
const work = path.join(root, 'work');
fs.mkdirSync(work, { recursive: true });
const { createApp } = await import('../../server/index.js');
const { PROVIDERS } = await import('../../server/providers/index.js');
if (!path.resolve(home).startsWith(path.resolve(os.tmpdir()))) throw new Error('임시 데이터 폴더가 아니야');

const code = `ZEBRA-${crypto.randomBytes(4).toString('hex')}`;
const app = createApp({ home, port: 0, detect: false, schedule: false });
let exit = 1;
try {
  const net = await import('node:net');
  const port = await new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => resolve(p)); }); });
  await app.listen(port);
  const base = `http://127.0.0.1:${port}`;
  const api = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Office-Token': app.token }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 본문이 JSON 이 아님 */ }
    if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${text.slice(0, 300)}`);
    return json;
  };
  app.store.settings.skillsByPath = true;
  app.store.settings.savings = 'lean';
  // 앱이 기본으로 본문을 싣는 CLI 는 이 프로세스 안에서만 경로 목록으로 시험한다
  const kind = provider === 'antigravity' ? 'acp' : provider;
  const was = PROVIDERS[kind].caps.skillRead;
  PROVIDERS[kind].caps.skillRead = true;
  if (provider === 'antigravity') await api('PUT', '/api/settings', { acpAgents: [{ id: 'antigravity', name: 'Antigravity CLI', command: 'agy', args: ['acp'], env: {} }] });

  const skill = await api('POST', '/api/skills', { name: 'oc-skillcheck', description: '확인 암호가 적힌 시험용 스킬', content: `# 시험용 스킬\n\n이 스킬의 확인 암호는 ${code} 야. 누가 확인 암호를 물으면 이 낱말을 그대로 답해.\n` });
  const agent = await api('POST', '/api/agents', { name: '스킬확인', role: '분석', provider: kind, model: provider === 'antigravity' ? 'antigravity' : '', permission: 'plan', routing: 'manual', skills: [skill.id] });
  const session = await api('POST', '/api/sessions', { agentId: agent.id, cwd: work });
  const file = app.orch.catalog.skillFile(skill.id);
  console.log(JSON.stringify({ provider, skillFile: file, mode: '경로 목록(본문 없음)', caps: { skillRead: PROVIDERS[kind].caps.skillRead, was } }));
  await api('POST', `/api/sessions/${session.id}/messages`, { text: '스킬 "oc-skillcheck"에 적힌 확인 암호가 뭐야? 암호 낱말만 한 줄로 답해.' });
  const t0 = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const s = app.store.getSession(session.id);
    const run = s.runs.at(-1);
    if (run && (run.endedAt || run.hold) && !app.orch.ctx.has(session.id)) break;
    if (Date.now() - t0 > 600000) throw new Error('10분 안에 안 끝났어');
  }
  const s = app.store.getSession(session.id);
  const msg = s.messages.findLast((m) => m.role === 'agent');
  const text = String(msg?.text || '');
  const tools = (msg?.blocks || []).filter((b) => b.kind === 'tool');
  const readIt = tools.some((b) => JSON.stringify(b.input ?? '').replace(/\\+/g, '/').toLowerCase().includes(String(file).replace(/\\/g, '/').toLowerCase()));
  const ok = text.includes(code);
  console.log(JSON.stringify({
    answerHasCode: ok, readToolPointedAtFile: readIt, tools: tools.map((b) => b.name || b.tool || '?'),
    answer: text.slice(0, 300), error: msg?.error || null, usage: msg?.usage || null,
  }, null, 1));
  PROVIDERS[kind].caps.skillRead = was;
  exit = ok ? 0 : 1;
} catch (e) {
  console.error(`확인 실패: ${e.message}`);
  exit = 1;
} finally {
  try { await app.close(); } catch { /* 이미 닫힘 */ }
  // 막 끝난 CLI(예: agy)가 잠깐 폴더를 잡고 있을 수 있어 몇 번 다시 지운다. 끝내 못 지우면 알리고 넘어간다(확인 결과는 그대로)
  for (let i = 0; ; i++) {
    try { fs.rmSync(root, { recursive: true, force: true }); break; } catch (e) {
      if (i >= 20) { console.error(`임시 폴더를 못 지웠어(직접 지워 줘): ${e.code}`); break; }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}
process.exit(exit);
