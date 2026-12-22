// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 세션 피드(public/js/feed.js): 모든 세션의 끝남·질문·막힘을 한 목록으로. 가짜 세션 값으로 순서·고정·빠지는 것을 보고,
// 서버가 주는 세션 목록 값(attention·preview·previewRole·updatedAt)만으로 되는지 가짜 CLI 로 한 번 돌려 본다(실제 AI 사용량 0)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { feedList } from '../public/js/feed.js';
import { startTestApp } from './helpers.js';

const S = (id, over = {}) => ({ id, title: `세션 ${id}`, updatedAt: 0, preview: '', previewRole: '', attention: null, ...over });
const at = (kind, since) => ({ kind, runId: `r-${since}`, since });
const ids = (rows) => rows.map((r) => r.id);

test('1. 지금 도는 세션은 위에 고정(나를 기다리는 것 먼저, 그다음 일하는 중, 각각 최근 것부터), 그 아래는 끝남·오류로 멈춤을 최근 것부터', () => {
  const sessions = [
    S('done-old', { attention: at('done', 100), preview: '옛 결과', previewRole: 'agent' }),
    S('fail', { attention: at('failed', 300), preview: '고쳐 줘', previewRole: 'user' }),
    S('done-new', { attention: at('done', 500) }),
    S('work-a', { updatedAt: 200 }),
    S('work-b', { updatedAt: 400 }),
    S('ask-old', { attention: at('approve', 50), updatedAt: 900 }),
    S('ask-new', { attention: at('ask', 600) }),
    S('stuck', { attention: at('decide', 550) }), // 오류로 서서 어떻게 할지 묻는 실행
    S('never'), // 한 번도 안 돈 세션
    S('stopped', { updatedAt: 999 }), // 사용자가 멈춘 실행(서버가 기다림 표시를 남기지 않는다)
  ];
  const { pinned, recent } = feedList({ sessions, active: new Set(['work-a', 'work-b', 'ask-old', 'ask-new', 'stuck']) });
  assert.deepEqual(ids(pinned), ['ask-new', 'stuck', 'ask-old', 'work-b', 'work-a']);
  // 기다림은 기다리기 시작한 때로 정렬하고 그 시각을 보인다. 일하는 중은 세션 목록 값이 마지막으로 바뀐 때(실행 시작·기다림·재개 등, 답을 쓰는 동안은 안 바뀐다)로
  // 정렬만 하고 시각은 보이지 않는다(시작한 때가 아니라서 "2시간 전"처럼 틀리게 보인다)
  assert.deepEqual(pinned.map((r) => [r.kind, r.detail, r.at, r.when]), [['ask', 'ask', 600, 600], ['blocked', 'decide', 550, 550], ['ask', 'approve', 50, 50], ['working', '', 400, 0], ['working', '', 200, 0]]);
  assert.deepEqual(recent.map((r) => [r.id, r.kind, r.at, r.when]), [['done-new', 'done', 500, 500], ['fail', 'failed', 300, 300], ['done-old', 'done', 100, 100]]);
  const fail = recent.find((r) => r.id === 'fail');
  assert.deepEqual([fail.title, fail.preview, fail.mine], ['세션 fail', '고쳐 줘', true], '미리보기가 내 말이면 표시한다');
  assert.equal(recent.find((r) => r.id === 'done-old').mine, false);
  // 앱이 읽는 블록(질문·카드)은 미리보기에서 뺀다
  const blk = feedList({ sessions: [S('q', { attention: at('ask', 1), preview: '먼저 확인할게.\n\n```oc-ask\n{"questions":[' }), S('b', { attention: at('done', 2), preview: '```oc-cards\n[' })] });
  assert.deepEqual([blk.pinned[0].preview, blk.recent[0].preview], ['먼저 확인할게.', '']);
  // 서버가 80자에서 자르다 블록 시작이 끊겨 끝에 남은 백틱 조각은 뗀다. 글 속 인라인 코드의 닫는 백틱은 그대로
  const frag = (preview) => feedList({ sessions: [S('f', { attention: at('done', 1), preview })] }).recent[0].preview;
  assert.deepEqual(['결과를 정리했어.\n\n```o', '결과를 정리했어.\n\n```oc', '결과를 정리했어.\n\n``', '결과를 정리했어. `', '`npm test` 로 돌렸어 `npm test`'].map(frag),
    ['결과를 정리했어.', '결과를 정리했어.', '결과를 정리했어.', '결과를 정리했어.', '`npm test` 로 돌렸어 `npm test`']);
});

test('2. 나를 기다리는 종류는 위에 고정(active 에 아직 없어도): 답·승인·판정·호출 상한·두 갈래는 질문, 사용량 한도·구독 한도 상한은 한도 대기, 오류 결정은 막힘, 일시정지는 따로. 도는 세션에 남은 지난 결과는 일하는 중', () => {
  const want = { ask: 'ask', approve: 'ask', verdict: 'ask', cap: 'ask', fork: 'ask', quota: 'quota', limitcap: 'quota', decide: 'blocked', paused: 'paused' };
  for (const [kind, shown] of Object.entries(want)) {
    const { pinned, recent } = feedList({ sessions: [S('x', { attention: at(kind, 7) })], active: [] });
    assert.deepEqual([pinned.map((r) => [r.kind, r.detail, r.at]), recent.length], [[[shown, kind, 7]], 0], kind);
  }
  // 종류는 제 키로만 찾는다(객체의 물려받은 이름은 기다림이 아니다)
  for (const kind of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) assert.deepEqual(feedList({ sessions: [S('z', { attention: at(kind, 7) })] }), { pinned: [], recent: [] }, kind);
  const { pinned, recent } = feedList({ sessions: [S('y', { attention: at('done', 3), updatedAt: 9 })], active: ['y'] });
  assert.deepEqual([pinned.map((r) => [r.kind, r.at]), recent.length], [[['working', 9]], 0]);
});

test('3. 빈 목록과 이상한 값', () => {
  assert.deepEqual(feedList(), { pinned: [], recent: [] });
  assert.deepEqual(feedList({ sessions: null, active: null }), { pinned: [], recent: [] });
  assert.deepEqual(feedList({ sessions: [null, {}, S('z', { attention: 'done' })] }), { pinned: [], recent: [] });
});

let t = null;
after(async () => { if (t) { try { await t.close(); } catch { /* 윈도우 파일 잠금 무시 */ } } });

test('4. (서버 모양) 세션 목록 값만으로 된다: 끝남·막힘·질문·일하는 중이 제자리에 오고, 안 돈 세션은 빠진다', async () => {
  t = await startTestApp();
  const a = (await t.api('POST', '/api/agents', { name: '피드도우미', role: '도우미', provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual' })).json;
  const boot = async () => (await t.api('GET', '/api/bootstrap')).json;
  const kindOf = async (sid) => (await boot()).sessions.find((s) => s.id === sid)?.attention?.kind;
  const start = async (text) => {
    const sid = (await t.api('POST', '/api/sessions', { agentId: a.id })).json.id;
    if (text) await t.api('POST', `/api/sessions/${sid}/messages`, { text });
    return sid;
  };
  const done = await start('피드 끝내 줘');
  await t.waitFor(async () => (await kindOf(done)) === 'done', 30000, '끝남');
  // 오류가 나면 실행은 끝나지 않고 어떻게 할지 묻는다(서버 kind 'decide'). 피드에서는 위에 고정된 "막힘"(오류로 끝난 실행의 "오류로 멈춤"과 다르다)
  const failed = await start('FAILME 피드 막혀 줘');
  await t.waitFor(async () => (await kindOf(failed)) === 'decide', 30000, '막힘');
  const asking = await start('ASKME 피드 물어봐 줘');
  await t.waitFor(async () => (await kindOf(asking)) === 'ask', 30000, '질문');
  const working = await start('SUBAGENTS SUBHOLD 피드 오래 일해 줘');
  await t.waitFor(async () => (await boot()).active.includes(working), 30000, '일하는 중');
  const idle = await start('');
  const b = await boot();
  const { pinned, recent } = feedList({ sessions: b.sessions, active: b.active });
  assert.deepEqual(pinned.map((r) => [r.id, r.kind]), [[asking, 'ask'], [failed, 'blocked'], [working, 'working']]);
  assert.equal(pinned.find((r) => r.id === working).when, 0, '일하는 중 줄은 시각을 보이지 않는다');
  assert.deepEqual(recent.map((r) => [r.id, r.kind]), [[done, 'done']]);
  assert.ok(![...pinned, ...recent].some((r) => r.id === idle), '안 돈 세션은 빠진다');
  const d = recent.find((r) => r.id === done);
  assert.deepEqual([/안녕하세요/.test(d.preview), d.mine, d.at > 0], [true, false, true], '끝난 세션의 미리보기는 에이전트 답');
  // 붙잡아 둔 실행을 끝낸다
  fs.writeFileSync(`${process.env.FAKE_LOG}.subgo1`, '');
  fs.writeFileSync(`${process.env.FAKE_LOG}.subgo2`, '');
  await t.waitFor(async () => !(await boot()).active.includes(working), 30000, '일 끝');
});
