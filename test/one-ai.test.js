// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// AI 를 하나만 연결해도 기본 팀이 끝까지 도는지: 설치·로그인이 안 된 AI 의 에이전트는 연결된 AI 가 대신 맡는다. 가짜 CLI 만 쓴다
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { startTestApp } from './helpers.js';
import { ownProvider } from '../server/providers/codex.js';
import { layerAis } from '../public/js/layers.js';
import { clearResolveCache } from '../server/providers/util.js';
import { routeCandidates } from '../server/routing.js';
import { ROLE_AIS, aiGap } from '../public/js/role-presets.js';

let t, pv;
const bin = () => path.join(process.env.OFFICE_CREW_FAKE_BIN, 'bin');
// 가짜 CLI 를 치우거나 돌려놓고 다시 탐지한다(탐지 결과를 손으로 바꾸지 않는다)
const only = async (...on) => {
  for (const n of ['claude', 'codex']) for (const f of [n, `${n}.cmd`]) {
    const [at, off] = [path.join(bin(), f), path.join(bin(), `${f}.off`)];
    if (on.includes(n) && fs.existsSync(off)) fs.renameSync(off, at);
    if (!on.includes(n) && fs.existsSync(at)) fs.renameSync(at, off);
  }
  clearResolveCache();
  t.app.orch.awayAt = {};
  await pv.refresh('claude');
  await pv.refresh('codex');
};
before(async () => { t = await startTestApp(); pv = t.app.orch.providers; });
after(async () => { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } });
const S = (id) => t.app.store.getSession(id);
const runDefault = async () => {
  const sid = (await t.api('POST', '/api/sessions', {})).json.id;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: '회의 준비를 해 줘' });
  // 분석 단계 뒤의 승인을 눌러 끝까지 보낸다
  await t.waitFor(() => S(sid).runs.at(-1)?.hold?.reason || S(sid).runs.at(-1)?.endedAt, 30000, '승인 대기');
  const run = S(sid).runs.at(-1);
  if (!run.endedAt) { assert.equal(run.hold.reason, 'approve', JSON.stringify(run.hold)); await t.api('POST', `/api/sessions/${sid}/control`, { action: 'approve' }); }
  await t.waitFor(() => S(sid).runs.at(-1).endedAt && !t.app.orch.ctx.has(sid), 30000, '실행 끝');
  return S(sid).messages.filter((m) => m.role === 'agent');
};

for (const [one, other] of [['claude', 'codex'], ['codex', 'claude']]) {
  test(`${one} 만 연결: 기본 팀 네 단계가 모두 끝나고, 대신 맡은 까닭이 답에 남는다`, async () => {
    await only(one);
    assert.equal(!!pv.detected[other].loggedIn, false);
    const out = await runDefault();
    assert.deepEqual(out.map((m) => [m.agentId, m.status, m.provider]), ['researcher', 'organizer', 'analyst', 'builder'].map((id) => [id, 'done', one]));
    const moved = out.filter((m) => m.route.asked.provider === other);
    assert.ok(moved.length > 0);
    for (const m of moved) {
      assert.ok(m.route.why.includes('signed-out'));
      assert.match(JSON.stringify(m), /로그인돼 있지 않아서/);
    }
  });
}

test('둘 다 연결했으면 정한 AI 그대로, 이어받기를 끄면 대신 맡지 않는다', async () => {
  await only('claude', 'codex');
  const out = await runDefault();
  assert.deepEqual(out.map((m) => m.provider), ['claude', 'codex', 'claude', 'claude']);
  assert.ok(out.every((m) => !m.route.why.includes('signed-out')));
  await only('codex');
  await t.api('PUT', '/api/settings', { failover: false });
  try {
    const sid = (await t.api('POST', '/api/sessions', { agentId: 'researcher' })).json.id;
    await t.api('POST', `/api/sessions/${sid}/messages`, { text: '안녕' });
    const m = await t.waitFor(() => S(sid).messages.find((x) => x.role === 'agent' && x.status === 'error'), 20000, '오류');
    assert.equal(m.provider, 'claude');
    await t.api('POST', `/api/sessions/${sid}/control`, { action: 'stop' });
  } finally { await t.api('PUT', '/api/settings', { failover: true }); }
});

test('안 됐다고 나와 있어도 실행 직전에 다시 확인해서, 그사이 로그인했으면 정한 AI 가 맡는다', async () => {
  await only('claude', 'codex');
  pv.detected.claude = { installed: true, loggedIn: false, out: true }; // 로그인하기 전의 낡은 결과
  t.app.orch.awayAt = {};
  const sid = (await t.api('POST', '/api/sessions', { agentId: 'researcher' })).json.id;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: '안녕' });
  await t.waitFor(() => S(sid).runs.at(-1)?.endedAt && !t.app.orch.ctx.has(sid), 20000, '실행 끝');
  assert.equal(S(sid).messages.findLast((m) => m.role === 'agent').provider, 'claude');
});

test('화면의 안내: 대신 맡을 사람과 멈출 사람을 실행 규칙과 같은 후보로 가른다', () => {
  const role = { research: '조사', organize: '정리', analysis: '분석', build: '빌드', review: '검수', writing: '글쓰기', general: '아무거나' };
  for (const [k, ids] of Object.entries(ROLE_AIS)) assert.deepEqual(routeCandidates(role[k]), [...ids], k);
  const P = (on, checking = []) => ['claude', 'codex', 'gemini', 'openai', 'local'].map((id) => ({ id, base: id, loggedIn: on.includes(id), out: id !== 'local' && !on.includes(id) && !checking.includes(id), checking: checking.includes(id) }));
  const A = [{ id: 'r', role: '조사', provider: 'claude' }, { id: 'o', role: '정리', provider: 'codex' }, { id: 'b', role: '빌드', provider: 'claude' }, { id: 'x', role: '빌드', provider: 'claude', routing: 'auto' }, { id: 'l', role: '정리', provider: 'local' }];
  const gap = (...x) => { const g = aiGap(A, ...x); return [g.covered.map((a) => a.id).join(''), g.stuck.map((a) => a.id).join('')]; };
  assert.deepEqual(gap(P(['claude'])), ['o', 'l'], '내 PC 모델은 다른 AI 로 넘기지 않는다');
  assert.deepEqual(gap(P(['claude']), false), ['', 'ol'], '이어받기를 껐다');
  assert.deepEqual(gap(P(['gemini'])), ['r', 'obxl'], '제미나이는 조사만 대신 맡는다');
  assert.deepEqual(gap(P([], ['claude'])), ['', ''], '확인하는 중이면 아직 말하지 않는다');
  const layers = [{ id: 'L', name: '빌드 층', kinds: ['build'], picks: { gemini: { model: 'g', effort: '' } } }];
  assert.deepEqual(gap(P(['gemini']), true, (a) => layerAis(layers, a)), ['rb', 'ol'], '층 표에 적은 AI 도 맡을 수 있다');
  const own = P(['claude']).map((p) => (p.id === 'codex' ? { ...p, out: false, keyless: true } : p));
  assert.deepEqual(gap(own), ['', 'l'], '로그인 없이 도는 설정은 그대로 돈다');
  assert.deepEqual(gap(P(['claude']).map((p) => (p.id === 'codex' ? { ...p, out: false } : p))), ['', 'ol'], '못 쓰는지 모르면 넘긴다고 하지 않는다');
});

test('로그인 표시가 없어도 내 서버나 내 PC 로 돌게 한 에이전트는 다른 AI 로 넘기지 않는다', async () => {
  const srv = http.createServer((q, r) => { hits++; r.writeHead(200, { 'content-type': 'text/event-stream' }); r.end('data: {"choices":[{"delta":{"content":"내 서버 답"}}]}\n\ndata: [DONE]\n\n'); });
  let hits = 0;
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  try {
    await only('claude');
    t.app.store.settings.apiProfiles = [{ id: 'lm', name: 'LM', baseUrl: `http://127.0.0.1:${srv.address().port}/v1`, model: 'm' }];
    await pv.refresh('openai');
    assert.deepEqual([pv.detected.openai.loggedIn, !!pv.detected.openai.out, pv.detected.openai.keyless], [false, false, true]);
    const a = t.app.store.upsert('agents', { id: 'mine', name: '내서버', role: '정리', provider: 'openai', apiProfile: 'lm', model: 'm', skills: [] });
    const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
    await t.api('POST', `/api/sessions/${sid}/messages`, { text: '안녕' });
    const m = await t.waitFor(() => S(sid).messages.find((x) => x.role === 'agent' && x.status !== 'streaming'), 20000, '답');
    assert.equal(m.provider, 'openai');
    assert.ok(hits >= 1);
    // 전문가 고르기도 내 PC 주소의 프로필을 내 PC 모델로 본다: 클라우드 에이전트에게 넘기지 않는다
    await t.api('POST', `/api/sessions/${sid}/messages`, { text: '@알아서 자료를 조사해 줘' });
    await t.waitFor(() => S(sid).messages.filter((x) => x.role === 'agent' && x.status !== 'streaming').length === 2, 20000, '둘째 답');
    assert.deepEqual(S(sid).messages.filter((x) => x.role === 'agent').map((x) => x.agentId), ['mine', 'mine']);
  } finally { srv.close(); t.app.store.settings.apiProfiles = []; await pv.refresh('openai'); }
});

test('Codex 설정에 다른 제공자가 있으면 로그인이 없어도 못 쓰는 AI 로 보지 않는다', () => {
  const dir = fs.mkdtempSync(path.join(process.env.OFFICE_CREW_FAKE_BIN, 'cfg-'));
  const own = (s) => { fs.writeFileSync(path.join(dir, 'config.toml'), s); return ownProvider(dir); };
  assert.equal(ownProvider(path.join(dir, '없음')), false);
  assert.equal(own('model = "x"\n'), false);
  assert.equal(own('model_provider = "openai"\n'), false);
  assert.equal(own('model_provider = "corp"\n'), true);
  assert.equal(own("model_provider = 'ollama'\n"), true);
  assert.equal(own('profile = "work"\n'), true, '프로필은 어느 제공자인지 모른다');
  assert.equal(own('[profiles.work]\nmodel_provider = "corp"\n'), false, '안 쓰는 프로필');
});

test('로그인 확인에 답이 없으면(시간 초과 등) 모르는 것이라 정한 AI 그대로 간다', async () => {
  await only('claude', 'codex');
  pv.detected.claude = { installed: true, loggedIn: false }; // out 없음
  const sid = (await t.api('POST', '/api/sessions', { agentId: 'researcher' })).json.id;
  await t.api('POST', `/api/sessions/${sid}/messages`, { text: '안녕' });
  await t.waitFor(() => S(sid).runs.at(-1)?.endedAt && !t.app.orch.ctx.has(sid), 20000, '실행 끝');
  assert.equal(S(sid).messages.findLast((m) => m.role === 'agent').provider, 'claude');
  await only('claude', 'codex');
});

test('같은 단계의 두 에이전트는 확인 하나를 같이 기다린다', async () => {
  await only('claude', 'codex');
  pv.detected.claude = { installed: true, loggedIn: false, out: true };
  t.app.orch.awayAt = {};
  const real = pv.refresh; let n = 0;
  pv.refresh = function slow(...x) { n++; return new Promise((r) => { setTimeout(r, 300); }).then(() => real.apply(pv, x)); };
  try {
    for (const id of ['c1', 'c2']) t.app.store.upsert('agents', { id, name: id, role: '조사', provider: 'claude', model: 'sonnet', skills: [] });
    const team = t.app.store.upsert('teams', { id: 'pair', name: '둘', stages: [{ id: 's1', name: '함께', agentIds: ['c1', 'c2'] }] });
    const sid = (await t.api('POST', '/api/sessions', { teamId: team.id })).json.id;
    await t.api('POST', `/api/sessions/${sid}/messages`, { text: '안녕' });
    await t.waitFor(() => S(sid).runs.at(-1)?.endedAt && !t.app.orch.ctx.has(sid), 20000, '실행 끝');
    assert.deepEqual(S(sid).messages.filter((m) => m.role === 'agent').map((m) => m.provider), ['claude', 'claude']);
    assert.equal(n, 1);
  } finally { pv.refresh = real; }
});

test('자동값 고정: 모델 목록이 아직 없으면 빈 모델을 고정하지 않고 그대로 둔다', async () => {
  await only('codex');
  t.app.store.upsert('agents', { id: 'au', name: '자동', role: '빌드', provider: 'codex', routing: 'auto', skills: [] });
  const r = (await t.api('POST', '/api/routing/apply', { mode: 'fill', agentIds: ['au'] })).json;
  assert.deepEqual(r, { changed: [], skipped: ['au'] });
  assert.equal(t.app.store.get('agents', 'au').routing, 'auto');
});
