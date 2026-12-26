// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 폰 비서에게 맡긴 목표를 앱이 꺼진 뒤 이어서 하기(결정 0059): 같은 일을 두 번 맡기지 않기, 받은 답은 검수까지 가기,
// 사용자가 적은 말을 잃거나 또 보내지 않기. 가짜 노션(메모리)만 쓴다. 고정 sleep 없이 waitFor 로 기다린다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './helpers.js';
import { boot, DOING, DONE, FAILED, CANCEL } from './desk-boot.js';

const HOUR = 61 * 60_000;
const put = (r, answer, status = DONE) => Object.assign(r.v, { 답: answer, 상태: status });
const sent = (r) => r.blocks.map((b) => (b[b.type].rich_text || []).map((x) => x.text.content).join('')).join('\n');
const ctl = (t, id, b) => t.api('POST', `/api/sessions/${id}/control`, b);

// 조사 → 비서 예약 → 검수 목표를 시작해 비서에게 첫 부탁이 가고, 추가 지시(창가 자리로)까지 넣는다
// first 가 비면 첫 부탁이 열린 채로 돌려준다. more: 예약 뒤에 더 넣을 단계, mate: 예약 단계에 같이 넣을 비서, signal: 목표에 붙일 가짜 CLI 신호어
async function goal(home, first = '첫 답: 예약 번호 777', more = () => [], mate = '', signal = '') {
  const one = await boot({ home }), { t, n, hire, sess, row } = one;
  const a = await hire(), b = mate ? await hire(mate) : null;
  const mk = async (name, role) => (await t.api('POST', '/api/agents', { name, role, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual' })).json;
  const lead = await mk('진행', '조사'), check = await mk('검수', '검수');
  const team = (await t.api('POST', '/api/teams', { name: '목표', stages: [{ label: '조사', agentIds: [lead.id] }, { label: '예약', agentIds: [a, b].filter(Boolean).map((x) => x.id) }, ...more(a), { label: '검수', agentIds: [check.id] }] })).json;
  const { id } = (await t.api('POST', '/api/sessions', { teamId: team.id })).json;
  await t.api('PATCH', `/api/sessions/${id}`, { goalMode: true });
  await t.api('POST', `/api/sessions/${id}/messages`, { text: '정리해 줘' });
  await t.waitFor(() => sess(id).mission?.status === 'draft' && !t.app.orch.ctx.has(id), 20000, '목표 카드');
  const c = sess(id).messages.find((m) => m.role === 'proposal' && m.kind === 'goal');
  const expected = { goal: c.goal, criteria: c.criteria, outOfScope: c.outOfScope, userDecides: c.userDecides, ...(c.checks ? { checks: c.checks } : {}), ...(c.keep ? { keep: c.keep } : {}) };
  const r = await t.api('POST', `/api/sessions/${id}/mission/confirm`, { missionId: sess(id).mission.id, expected, work: 'stages', ...(signal ? { edited: { ...expected, goal: `${signal} 목표` } } : {}),
    review: { reviewerId: c.review.reviewerId, droppable: c.review.droppable, drop: c.review.droppable.map((d) => d.index) }, prep: { research: false, meeting: false } });
  assert.equal(r.status, 200, r.text);
  if (b) await row(1);
  const r1 = b ? n.asks().find((x) => x.v['비서'] === '피클') : await row();
  await t.waitFor(() => t.app.orch.ctx.get(id)?.handles.has(a.id), 15000);
  await ctl(t, id, { action: 'steer', agentId: a.id, text: '창가 자리로' });
  if (first) put(r1, first);
  return { ...one, a, b, id, r2: first ? await row(1) : r1 };
}
const resume = async (two, id) => { const re = await two.t.api('POST', `/api/sessions/${id}/mission/resume`, { missionId: two.sess(id).mission.id }); assert.equal(re.status, 200, re.text); };
const reopen = async (n, home, id) => { const two = await boot({ n, home, first: false }); two.quick(); two.from = two.t.fakeLog().length; await resume(two, id); return two; };
const saved = (x, r) => x.t.waitFor(() => x.desk.d.rows.some((q) => q.pageId === r.id), 15000, '적힌 부탁');
const home1 = () => path.join(tempDir('office-crew-desk-'), 'home');
const holding = (x, id) => x.t.waitFor(() => x.t.app.orch.ctx.get(id)?.run.status === 'waiting', 15000, '결정 기다림');
const checked = (two, from, re) => two.t.waitFor(() => two.t.fakeLog().slice(from).find((l) => l.cli === 'claude' && re.test(l.text || '')), 30000, '검수');

test('목표에서 둘째 부탁이 실패한 뒤 앱을 다시 켜고 이어서 해도, 첫 답과 추가 지시를 잃지 않는다', async () => {
  const home = path.join(tempDir('office-crew-desk-'), 'home');
  const { t, n, a, id, r2 } = await goal(home);
  put(r2, '창가가 없대', FAILED);
  await t.waitFor(() => t.app.orch.ctx.get(id)?.run.status === 'waiting', 15000, '결정 기다림');
  await t.close();
  const two = await boot({ n, home, first: false });
  two.quick();
  await resume(two, id);
  await two.t.waitFor(() => two.t.app.orch.ctx.get(id)?.run.status === 'waiting', 15000, '다시 묻기');
  const from = two.t.fakeLog().length;
  await ctl(two.t, id, { action: 'retry' });
  const r3 = await two.row(2);
  assert.ok(sent(r3).includes('777') && sent(r3).includes('창가 자리로'), sent(r3));
  put(r3, '둘째 답: 됐어');
  const got = await checked(two, from, /둘째 답: 됐어/);
  assert.match(got.text, /777/);
  assert.equal(two.reply(id, a.id).text, '첫 답: 예약 번호 777\n\n둘째 답: 됐어');
  await ctl(two.t, id, { action: 'stop' });
});

test('목표에서 둘째 부탁을 기다리다 앱을 끄고 이어서 하면, 그 부탁의 답을 쓰고 또 맡기지 않는다', async () => {
  for (const late of [false, true]) { // 둘째 답이 이어서 한 뒤에 오는 때, 이어서 하기 전에 이미 들어온 때
    const home = path.join(tempDir('office-crew-desk-'), 'home');
    const { t, n, a, id, r2 } = await goal(home);
    await t.waitFor(() => t.app.mailbox.desk.d.rows.some((x) => x.pageId === r2.id), 15000, '둘째 부탁');
    await t.close();
    const two = await boot({ n, home, first: false });
    two.quick();
    if (late) { put(r2, '둘째 답: 창가로 바꿨어'); await two.t.waitFor(() => /창가로 바꿨어/.test(two.reply(id, a.id).text), 15000, '늦은 답'); }
    const from = two.t.fakeLog().length;
    await resume(two, id);
    if (!late) { await two.t.waitFor(() => two.desk.waits.size === 1, 15000, '이어서 기다림'); put(r2, '둘째 답: 창가로 바꿨어'); }
    assert.match((await checked(two, from, /창가로 바꿨어/)).text, /777/);
    assert.equal(n.asks().length, 2, '또 맡기지 않는다');
    const m = two.reply(id, a.id);
    assert.deepEqual([m.text, ...['deskGood', 'deskTold', 'deskNext', 'deskFix', 'deskBase', 'deskRound'].filter((k) => k in m)], ['첫 답: 예약 번호 777\n\n둘째 답: 창가로 바꿨어']);
    await ctl(two.t, id, { action: 'stop' });
  }
});

test('답을 기다리는 동안 적은 지시와 앱을 껐다 켜서 고친 기준은, 열린 부탁의 답을 받은 뒤에 그 답과 함께 간다', async () => {
  const home = path.join(tempDir('office-crew-desk-'), 'home');
  const { t, n, id, r2: r1 } = await goal(home, '');
  await t.waitFor(() => t.app.mailbox.desk.d.rows.some((x) => x.pageId === r1.id), 15000, '첫 부탁');
  await t.close();
  const two = await boot({ n, home, first: false });
  two.quick();
  const m = two.sess(id).mission, view = m.criteria.map((c) => ({ id: c.id, text: c.text, check: String(c.check ?? '') }));
  const ed = await two.t.api('POST', `/api/sessions/${id}/mission/criteria`, { missionId: m.id, base: view, criteria: view.map((c, k) => (k ? c : { ...c, text: '금연석이어야 한다' })) });
  assert.equal(ed.status, 200, ed.text);
  const from = two.t.fakeLog().length;
  await resume(two, id);
  await two.t.waitFor(() => two.desk.waits.size === 1, 15000, '이어서 기다림');
  assert.equal(n.asks().length, 1, '열린 부탁을 두고 또 맡기지 않는다');
  put(r1, '첫 답: 예약 번호 777');
  const r2 = await two.row(1);
  for (const re of [/창가 자리로/, /금연석이어야/, /예약 번호 777/]) assert.match(sent(r2), re);
  put(r2, '둘째 답: 창가 금연석');
  assert.match((await checked(two, from, /창가 금연석/)).text, /777/);
  assert.equal(n.asks().length, 2);
  await ctl(two.t, id, { action: 'stop' });
});

test('"다시"에 적은 글과 추가 지시는 답을 받으면 끝난 것이다: 그 뒤의 부탁이나 앱을 껐다 켠 뒤에 또 가지 않는다', async () => {
  const home = path.join(tempDir('office-crew-desk-'), 'home');
  const { t, n, a, id, r2: r1, row } = await goal(home, '');
  put(r1, '첫 답: 예약 번호 777');
  put(await row(1), '자리가 없대', FAILED);
  await holding({ t }, id);
  await ctl(t, id, { action: 'retry', text: '하나 더 잡아 줘' });
  const r3 = await row(2);
  for (const re of [/하나 더 잡아 줘/, /창가 자리로/]) assert.match(sent(r3), re);
  await t.waitFor(() => t.app.orch.ctx.get(id)?.handles.has(a.id), 15000);
  await ctl(t, id, { action: 'steer', agentId: a.id, text: '주차도 물어봐 줘' });
  put(r3, '창가로 하나 더 잡았어 888');
  const r4 = await row(3);
  const over = (r) => { assert.match(sent(r), /주차도 물어봐 줘/); assert.match(sent(r), /888/); assert.doesNotMatch(sent(r), /하나 더 잡아 줘|창가 자리로/); };
  over(r4);
  put(r4, '전화를 안 받아', FAILED);
  await holding({ t }, id);
  await t.close();
  const two = await reopen(n, home, id);
  await holding(two, id);
  await ctl(two.t, id, { action: 'retry' });
  over(await two.row(4));
  await ctl(two.t, id, { action: 'stop' });
});

test('둘째 부탁이 실패해서 건너뛰어도, 앞에서 받은 답은 검수까지 간다. 앱을 껐다 켠 뒤에 건너뛰어도 같다', async () => {
  for (const off of ['', '건너뛰기 전에', '다음 단계에서']) {
    const home = path.join(tempDir('office-crew-desk-'), 'home');
    const one = await goal(home, undefined, (a) => (off === '다음 단계에서' ? [{ label: '확인', agentIds: [a.id], instruction: '예약이 됐는지 확인해' }] : [])), { t, n, id, r2 } = one;
    put(r2, '창가는 없대', FAILED);
    await holding(one, id);
    let x = one, from = 0;
    if (off === '건너뛰기 전에') { await t.close(); x = await reopen(n, home, id); from = x.from; await holding(x, id); }
    await ctl(x.t, id, { action: 'skip' });
    if (off === '다음 단계에서') {
      const r3 = await one.row(2);
      await t.waitFor(() => one.desk.d.rows.some((q) => q.pageId === r3.id), 15000, '다음 단계의 부탁');
      await t.close();
      x = await reopen(n, home, id);
      from = x.from;
      await x.t.waitFor(() => x.desk.waits.size === 1, 15000, '이어서 기다림');
      put(r3, '확인했어 999');
    }
    await x.t.waitFor(() => !x.t.app.orch.ctx.has(id), 30000, '끝');
    assert.ok(x.t.fakeLog().slice(from).some((l) => l.cli === 'claude' && /예약 번호 777/.test(l.text || '')), `검수가 받은 글 ${off}`);
  }
});

test('같은 비서가 다음 단계의 부탁을 기다리다 앱이 꺼져도, 건너뛴 앞 단계와 상관없이 그 부탁을 이어서 기다린다', async () => {
  const home = path.join(tempDir('office-crew-desk-'), 'home');
  const { t, n, id, r2: r1, row } = await goal(home, '', (a) => [{ label: '확인', agentIds: [a.id], instruction: '예약이 됐는지 확인해' }]);
  put(r1, '자리가 없대', FAILED);
  await holding({ t }, id);
  await ctl(t, id, { action: 'skip' });
  const r2 = await row(1);
  await t.waitFor(() => t.app.mailbox.desk.d.rows.some((x) => x.pageId === r2.id), 15000, '다음 단계의 부탁');
  await t.close();
  const two = await reopen(n, home, id);
  await two.t.waitFor(() => two.desk.waits.size === 1, 15000, '이어서 기다림');
  put(r2, '확인했어 999');
  await checked(two, two.from, /확인했어 999/);
  assert.equal(n.asks().length, 2);
  await ctl(two.t, id, { action: 'stop' });
});

test('앱이 꺼진 사이 둘째 답이 왔으면, 이어서 할 때 받은 답을 모두 보여 주며 그동안 넣은 추가 지시를 비서에게 전한다', async () => {
  const home = path.join(tempDir('office-crew-desk-'), 'home');
  const { t, n, a, id, r2 } = await goal(home);
  await t.waitFor(() => t.app.mailbox.desk.d.rows.some((x) => x.pageId === r2.id), 15000, '둘째 부탁');
  assert.equal((await t.api('POST', `/api/sessions/${id}/messages`, { text: '방은 조용한 곳으로' })).status < 300, true);
  await t.close();
  const two = await boot({ n, home, first: false });
  two.quick();
  put(r2, '둘째 답: 창가로 바꿨어');
  await two.t.waitFor(() => /창가로 바꿨어/.test(two.reply(id, a.id).text), 15000, '늦은 답');
  const from = two.t.fakeLog().length;
  await resume(two, id);
  const r3 = await two.row(2);
  for (const re of [/방은 조용한 곳으로/, /예약 번호 777/, /창가로 바꿨어/, /되풀이하지 말고/]) assert.match(sent(r3), re);
  put(r3, '셋째 답: 조용한 방');
  const got = (await checked(two, from, /조용한 방/)).text;
  for (const re of [/777/, /창가로 바꿨어/]) assert.match(got, re);
  await ctl(two.t, id, { action: 'stop' });
});

test('"다시"에 적은 글로 부탁하고 기다리다 앱을 끄고 이어서 해도, 그 글이 빠진 부탁을 또 보내지 않는다', async () => {
  for (const first of ['', '첫 답: 예약 번호 777']) { // 앞 시도에서 답을 하나도 못 받은 때, 받은 답이 있는 때
    const home = path.join(tempDir('office-crew-desk-'), 'home');
    const { t, n, a, id, r2, row, desk } = await goal(home, first);
    await t.waitFor(() => desk.d.rows.some((x) => x.pageId === r2.id), 15000, '부탁');
    put(r2, '자리가 없대', FAILED);
    await holding({ t }, id);
    await ctl(t, id, { action: 'retry', text: '창가 말고 조용한 자리로' });
    const k = first ? 2 : 1, r3 = await row(k); // 다시 맡긴 부탁
    await t.waitFor(() => desk.d.rows.some((x) => x.pageId === r3.id), 15000, '다시 부탁');
    await t.close();
    const two = await boot({ n, home, first: false });
    two.quick();
    const from = two.t.fakeLog().length;
    await resume(two, id);
    await two.t.waitFor(() => two.desk.waits.size === 1, 15000, '이어서 기다림');
    put(r3, '조용한 자리 888');
    assert.match((await checked(two, from, /조용한 자리 888/)).text, first ? /777/ : /888/);
    assert.equal(n.asks().length, k + 1, '또 맡기지 않는다');
    assert.equal(two.reply(id, a.id).deskFix, undefined);
    await ctl(two.t, id, { action: 'stop' });
  }
});

test('끊긴 목표를 두고 같은 비서와 다른 말을 나눠도, 이미 받은 예약을 또 맡기지 않는다. 두 번 끊겨도 받은 답이 모두 검수까지 간다', async () => {
  const home = home1();
  const { t, n, a, id, r2: r1 } = await goal(home, '');
  await saved({ t, desk: t.app.mailbox.desk }, r1);
  await t.close();
  put(r1, '예약했어 777');
  let x = await boot({ n, home, first: false });
  x.quick();
  await x.t.waitFor(() => /777/.test(x.reply(id, a.id).text), 15000, '늦은 답');
  assert.equal((await x.t.api('POST', `/api/sessions/${id}/messages`, { text: '@피클 고마워, 주차도 돼?' })).status, 200);
  put(await x.row(1), '응, 주차 돼 555');
  await x.t.waitFor(() => !x.t.app.orch.ctx.has(id) && /555/.test(x.reply(id, a.id).text), 15000, '나눈 말의 답');
  await resume(x, id);
  const r3 = await x.row(2);
  for (const re of [/창가 자리로/, /예약했어 777/]) assert.match(sent(r3), re);
  assert.doesNotMatch(sent(r3), /555/, '다른 말의 답을 이 일의 앞 답으로 싣지 않는다');
  await saved(x, r3);
  await x.t.close();
  x = await reopen(n, home, id);
  await x.t.waitFor(() => x.desk.waits.size === 1, 15000, '이어서 기다림');
  put(r3, '창가로 바꿨어 888');
  assert.match((await checked(x, x.from, /888/)).text, /777/);
  assert.equal(n.asks().length, 3);
  await ctl(x.t, id, { action: 'stop' });
});

test('비서 둘 가운데 하나가 못 한다고 했거나 건너뛰었으면, 이어서 할 때 그 비서를 저절로 다시 부르지 않는다', async () => {
  for (const skip of [false, true]) {
    const home = home1();
    const one = await goal(home, '', undefined, 'muse'), { t, n, a, id, r2: p } = one;
    const m = n.asks().find((r) => r !== p);
    await saved(one, m);
    if (skip) await ctl(t, id, { action: 'skip', agentId: a.id }); else put(p, '자리가 없대', FAILED);
    await t.waitFor(() => !t.app.orch.ctx.get(id).handles.has(a.id), 15000, '피클 끝');
    await t.close();
    const x = await reopen(n, home, id);
    await x.t.waitFor(() => x.desk.waits.size === 1, 15000, '이어서 기다림');
    put(m, '뮤즈의 답 222');
    if (!skip) {
      await holding(x, id);
      assert.equal(n.asks().length, 2, '못 한 비서는 나머지가 끝난 뒤에 묻는다');
      await ctl(x.t, id, { action: 'retry', text: '조용한 자리로' });
      const r3 = await x.row(2);
      assert.equal(r3.v['비서'], '피클');
      for (const re of [/조용한 자리로/, /창가 자리로/]) assert.match(sent(r3), re);
      put(r3, '피클의 답 111');
    }
    const got = (await checked(x, x.from, /뮤즈의 답 222/)).text;
    if (!skip) assert.match(got, /피클의 답 111/);
    assert.equal(n.asks().length, skip ? 2 : 3);
    await ctl(x.t, id, { action: 'stop' });
  }
});

test('답을 대화에 적고 부탁함의 줄을 지우기 바로 전에 꺼졌으면, 다시 켤 때 그 줄을 치우고 답을 또 넣지 않는다', async () => {
  const home = home1();
  const one = await goal(home), { t, n, a, id, r2 } = one;
  await saved(one, r2);
  await t.waitFor(() => one.desk.d.rows.length === 1, 15000, '첫 줄을 지움');
  const { file } = one.desk;
  await t.close();
  const d = JSON.parse(fs.readFileSync(file, 'utf8')), first = n.asks()[0], open = n.add(first.db, {});
  Object.assign(open.v, { ...first.v, 답: '', 상태: DOING });
  d.rows.unshift({ ...d.rows[0], id: 'ask-done', pageId: first.id, told: true, put: true }, { ...d.rows[0], id: 'ask-undo', pageId: open.id, told: true, put: true, cancel: true });
  fs.writeFileSync(file, JSON.stringify(d));
  const two = await boot({ n, home, first: false });
  assert.deepEqual(two.desk.d.rows.map((r) => r.id), ['ask-undo', d.rows[2].id], '취소를 아직 못 적은 줄은 남긴다');
  put(r2, '창가로 바꿨어 888');
  two.quick();
  await two.t.waitFor(() => !two.desk.d.rows.length, 15000, '늦은 답');
  assert.equal(two.reply(id, a.id).text, '첫 답: 예약 번호 777\n\n창가로 바꿨어 888');
  assert.equal(open.v['상태'], CANCEL, '남긴 줄은 취소를 마저 적는다');
});

test('답이나 못 한 까닭을 받은 줄이 부탁함 파일에 적힐 때는, 그 글이 이미 대화 파일에 있다', async () => {
  for (const state of [DONE, FAILED]) {
    const home = home1();
    const { t, desk, hire, talk, row, ended } = await boot({ home });
    const a = await hire(), id = await talk(a.id, '예약해 줘'), r = await row();
    const disk = [];
    t.app.bus.on((type) => {
      if (type === 'messageDone' && state === FAILED) desk.setMinutes(30); // 줄을 지우기 전에 다른 일로 파일을 적는다
      if (type !== 'mailbox' || !JSON.parse(fs.readFileSync(desk.file, 'utf8')).rows.some((x) => x.put && !x.cancel)) return;
      disk.push(JSON.parse(fs.readFileSync(path.join(home, 'sessions', `${id}.json`), 'utf8')).messages.findLast((m) => m.role === 'agent')?.text || '');
    });
    await t.waitFor(() => t.app.orch.ctx.get(id)?.handles.has(a.id), 15000);
    if (state === DONE) await ctl(t, id, { action: 'steer', agentId: a.id, text: '창가로' }); // 답을 받자마자 둘째 부탁을 적는다
    put(r, '자리는 777', state);
    if (state === DONE) { put(await row(1), '창가 888'); }
    await ended(id);
    assert.ok(disk.length, `${state}: 그 순간을 봤다`);
    for (const text of disk) assert.match(text, /777/, state);
  }
});

test('못 한 까닭을 대화에 적고 부탁함의 줄을 지우기 전에 꺼져도, 다시 켤 때 그 까닭을 두 번 적지 않는다', async () => {
  const home = home1(), copy = home1();
  const one = await boot({ home }), { t, n, hire, talk, row } = one;
  const a = await hire(), id = await talk(a.id, '예약해 줘'), r = await row();
  await saved(one, r);
  let taken = false;
  t.app.bus.on((type) => { if (type === 'messageDone' && !taken) { taken = true; fs.cpSync(home, copy, { recursive: true }); } }); // 그 순간의 데이터 폴더
  put(r, '전화를 안 받아', FAILED);
  await t.waitFor(() => taken, 15000, '못 한 까닭');
  await t.close();
  const two = await boot({ n, home: copy, first: false });
  assert.equal(two.desk.d.rows.length, 1, '줄은 아직 남아 있다');
  two.quick();
  await two.t.waitFor(() => !two.desk.d.rows.length, 15000, '줄을 치움');
  const m = two.reply(id, a.id);
  assert.equal(m.text, '전화를 안 받아');
  assert.equal(m.status, 'error');
});

test('이어 하기가 호출 상한을 묻는 사이에 또 꺼져도, 받은 답을 쓰고 못 한 비서를 저절로 다시 부르지 않는다', async () => {
  for (const mate of ['', 'muse']) { // 비서 하나: 늦은 답이 들어와 있다. 비서 둘: 피클은 못 한다고 했고 뮤즈의 부탁이 열려 있다
    const home = home1();
    const one = await goal(home, mate ? '' : undefined, undefined, mate), { t, n, a, id, sess } = one;
    const open = mate ? n.asks().find((r) => r !== one.r2) : one.r2;
    await saved(one, open);
    if (mate) { put(one.r2, '자리가 없대', FAILED); await t.waitFor(() => !t.app.orch.ctx.get(id).handles.has(a.id), 15000, '피클 끝'); }
    const m = sess(id).mission;
    m.calls.cap = m.calls.used;
    t.app.store.saveSessionNow(sess(id));
    await t.close();
    if (!mate) put(open, '창가로 바꿨어 888');
    let x = await boot({ n, home, first: false });
    x.quick();
    if (!mate) await x.t.waitFor(() => !x.desk.d.rows.length, 15000, '늦은 답');
    for (const last of [false, true]) {
      await resume(x, id);
      await holding(x, id);
      assert.match(JSON.stringify(x.t.app.orch.ctx.get(id).run.hold), /cap/, '호출 상한을 묻는다');
      if (last) break;
      await x.t.close();
      x = await boot({ n, home, first: false });
      x.quick();
    }
    const from = x.t.fakeLog().length;
    await ctl(x.t, id, { action: 'more' });
    if (mate) {
      await x.t.waitFor(() => x.desk.waits.size === 1, 15000, '이어서 기다림');
      put(open, '뮤즈의 답 222');
      await x.t.waitFor(() => x.t.app.orch.ctx.get(id)?.run.hold?.reason === 'error', 15000, '못 한 비서를 묻는다');
    } else assert.match((await checked(x, from, /888/)).text, /777/);
    assert.equal(n.asks().length, 2);
    await ctl(x.t, id, { action: 'stop' });
  }
});

test('막 취소하는 줄을 기다리는 사이에 또 꺼져도, 그 비서를 건너뛴 것으로 보지 않고 적어 둔 지시를 다시 보낸다', async () => {
  const home = home1();
  const one = await goal(home, '', undefined, 'muse'), { t, n, id, r2: p } = one;
  const m = n.asks().find((r) => r !== p);
  await saved(one, m);
  await saved(one, p);
  await t.close();
  const x = await boot({ n, home, first: false });
  x.desk.now = () => Date.now() + HOUR;
  let go, hit = false;
  const wall = new Promise((ok) => { go = ok; }), fn = n.fn;
  x.t.app.mailbox.fetchFn = async (url, init) => { if (init.method === 'PATCH' && new URL(url).pathname === `/v1/pages/${p.id}`) { hit = true; await wall; } return fn(url, init); };
  x.quick();
  await x.t.waitFor(() => hit, 15000, '붙잡은 취소');
  await resume(x, id);
  await x.t.waitFor(() => x.sess(id).messages.filter((q) => q.role === 'agent' && q.agentId === one.a.id).length === 2, 15000, '빈 답');
  const off = x.t.close();
  go();
  await off;
  const y = await reopen(n, home, id);
  const again = await y.t.waitFor(() => n.asks().slice(2).find((r) => r.v['비서'] === '피클'), 15000, '피클에게 다시');
  assert.match(sent(again), /창가 자리로/);
  await ctl(y.t, id, { action: 'stop' });
});

test('건너뛰기를 누르고 취소를 적는 사이에 꺼져도, 이어 하기가 건너뛴 비서에게 다시 맡기지 않는다', async () => {
  const home = home1();
  const one = await goal(home, '', undefined, 'muse'), { t, n, a, id, r2: p } = one;
  const m = n.asks().find((r) => r !== p);
  await saved(one, m);
  await saved(one, p);
  let go, hit = false;
  const wall = new Promise((ok) => { go = ok; });
  t.app.mailbox.fetchFn = async (url, init) => { if (new URL(url).pathname.includes(p.id)) { hit = true; await wall; } return n.fn(url, init); };
  await ctl(t, id, { action: 'skip', agentId: a.id });
  await t.waitFor(() => hit, 15000, '취소를 적는 중');
  const off = t.close();
  go();
  await off;
  const two = await reopen(n, home, id);
  put(m, '뮤즈의 답 222');
  await checked(two, two.from, /222/);
  assert.equal(n.asks().length, 2);
  await ctl(two.t, id, { action: 'stop' });
});

test('"다시"에 글을 적고 앞 줄의 취소를 기다리는 사이에 꺼져도, 적은 글과 추가 지시를 이어서 보낸다', async () => {
  for (const late of [false, true]) { // late: 취소를 못 적은 줄에 비서가 답을 적어 뒀다
    const home = home1();
    const one = await goal(home, ''), { t, n, a, id, r2: p } = one;
    await saved(one, p);
    let go, hang = false, hit = false;
    const wall = new Promise((ok) => { go = ok; });
    t.app.mailbox.fetchFn = async (url, init) => {
      if (init.method === 'PATCH' && new URL(url).pathname.includes(p.id)) { if (hang) { hit = true; await wall; } throw new TypeError('fetch failed'); }
      return n.fn(url, init);
    };
    one.desk.now = () => Date.now() + HOUR;
    await holding(one, id);
    hang = true;
    await t.waitFor(() => hit, 15000, '취소를 다시 적는 중');
    await ctl(t, id, { action: 'retry', text: '조용한 자리로' });
    await t.waitFor(() => one.sess(id).messages.filter((m) => m.role === 'agent' && m.agentId === a.id).length === 2, 15000, '새 답 자리');
    const off = t.close();
    go();
    await off;
    if (late) put(p, '늦은 답 888');
    const two = await reopen(n, home, id);
    const r = await two.row(1);
    assert.match(sent(r), /조용한 자리로/);
    assert.match(sent(r), /창가 자리로/);
    if (late) assert.match(sent(r), /888/);
    put(r, '새 답 999');
    const got = await checked(two, two.from, /999/);
    if (late) assert.match(got.text, /888/);
    assert.equal(n.asks().length, 2);
    await ctl(two.t, id, { action: 'stop' });
  }
});

// 노션에 그 줄의 취소를 적는 요청을 실패시키다가(hang 이면 붙잡아 두고), go() 하면 놓는다
const stuck = (x, p) => {
  const st = { hang: false, hit: false }, wall = new Promise((ok) => { st.go = ok; });
  x.t.app.mailbox.fetchFn = async (url, init) => {
    if (init.method === 'PATCH' && new URL(url).pathname.includes(p.id)) { if (st.hang) { st.hit = true; await wall; } throw new TypeError('fetch failed'); }
    return x.n.fn(url, init);
  };
  return st;
};
// 마감이 지나 실패한 부탁에 "다시"와 글을 적고, 앞 줄의 취소를 기다리는 사이에 앱을 끈다(새 답은 부탁을 적기 전에 끊긴다)
const cutRetry = async (one, p) => {
  const { t, id, a } = one, w = stuck(one, p), count = () => one.sess(id).messages.filter((m) => m.role === 'agent' && m.agentId === a.id).length;
  one.desk.now = () => Date.now() + HOUR;
  await holding(one, id);
  w.hang = true;
  await t.waitFor(() => w.hit, 15000, '취소를 다시 적는 중');
  const k = count();
  await ctl(t, id, { action: 'retry', text: '조용한 자리로' });
  await t.waitFor(() => count() === k + 1, 15000, '새 답 자리');
  const off = t.close();
  w.go();
  await off;
};
const toClaude = async (x, a) => { const r = await x.t.api('PUT', `/api/agents/${a.id}`, { ...a, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual' }); assert.equal(r.status, 200, r.text); };

test('추가 지시를 실어 보낸 부탁의 답이 늦게 오면, 그 뒤에 "다시"로 적어 둔 부탁에 같은 지시를 또 싣지 않는다', async () => {
  const home = home1();
  const one = await goal(home), { n, a, id, r2 } = one; // 둘째 부탁이 "창가 자리로"를 이미 실어 갔다
  await saved(one, r2);
  assert.match(sent(r2), /창가 자리로/);
  await cutRetry(one, r2);
  put(r2, '창가로 바꿨어 888');
  const two = await boot({ n, home, first: false });
  two.quick();
  await two.t.waitFor(() => two.sess(id).messages.some((m) => m.agentId === a.id && /888/.test(m.text || '')), 15000, '늦은 답');
  await resume(two, id);
  const r3 = await two.row(2);
  assert.match(sent(r3), /조용한 자리로/);
  assert.match(sent(r3), /888/, '받은 답은 같이 보낸다');
  assert.doesNotMatch(sent(r3), /창가 자리로/);
  await ctl(two.t, id, { action: 'stop' });
});

test('"다시"에 적은 글로 부탁하기 전에 꺼지고 담당을 다른 AI 로 바꾸면, 적은 글과 추가 지시를 그 AI 가 받는다. 같은 비서로 이어서 하다 또 꺼졌어도', async () => {
  for (const twice of [false, true]) {
    const home = home1();
    const one = await goal(home, ''), { n, a, id, r2: p } = one;
    await saved(one, p);
    await cutRetry(one, p);
    if (twice) {
      const mid = await boot({ n, home, first: false }), w = stuck(mid, p), mine = () => mid.sess(id).messages.filter((m) => m.role === 'agent' && m.agentId === a.id);
      w.hang = true;
      mid.desk.now = () => Date.now() + HOUR;
      mid.quick();
      await mid.t.waitFor(() => w.hit, 15000, '앞 부탁의 취소를 다시 적는 중');
      const k = mine().length;
      await resume(mid, id);
      await mid.t.waitFor(() => mine().length === k + 1, 15000, '이어서 한 답 자리');
      // 갑자기 꺼진 것처럼: 이때의 데이터 폴더를 떠 두었다가 되돌려 놓는다(차례대로 끄면 그 사이에 글이 적힌다)
      mid.t.app.store.saveSessionNow(mid.sess(id));
      const x = structuredClone(mine().at(-1)), cut = home1();
      fs.cpSync(home, cut, { recursive: true });
      const off = mid.t.close();
      w.go();
      await off;
      fs.cpSync(cut, home, { recursive: true });
      assert.deepEqual([x.deskFix, x.deskTold, x.deskBase], [undefined, undefined, undefined], '아무것도 못 적은 빈 답');
    }
    const two = await boot({ n, home, first: false });
    await toClaude(two, a);
    const from = two.t.fakeLog().length;
    await resume(two, id);
    for (const re of [/조용한 자리로/, /창가 자리로/]) await checked(two, from, re); // 다른 AI 는 추가 지시를 하나씩 이어서 받는다
    assert.equal(n.asks().length, 1);
    if (two.t.app.orch.ctx.has(id)) await ctl(two.t, id, { action: 'stop' });
  }
});

// 부탁을 기다리는 중에 "건너뛰기"를 누르고, 그 줄의 취소를 적는 사이에 앱을 끈다
const cutSkip = async (one, p) => {
  const { t, n, a, id } = one;
  await saved(one, p);
  await t.waitFor(() => t.app.orch.ctx.get(id)?.handles.has(a.id), 15000, '기다림');
  let go, hit = false;
  const wall = new Promise((ok) => { go = ok; });
  t.app.mailbox.fetchFn = async (url, init) => { if (new URL(url).pathname.includes(p.id)) { hit = true; await wall; } return n.fn(url, init); };
  await ctl(t, id, { action: 'skip', agentId: a.id });
  await t.waitFor(() => hit, 15000, '취소를 적는 중');
  const off = t.close();
  go();
  await off;
};

test('건너뛴 부탁에 실었던 추가 지시는, 앱을 다시 켠 뒤 검수에서 되돌아와도 새 부탁에 싣지 않는다', async () => {
  const home = home1();
  const one = await goal(home, '', undefined, '', 'REVIEWFAIL'), { n, id, r2: p } = one;
  await saved(one, p);
  put(p, '자리가 없대', FAILED);
  await holding(one, id);
  await ctl(one.t, id, { action: 'retry' });
  const p2 = await one.row(1);
  assert.match(sent(p2), /창가 자리로/);
  await cutSkip(one, p2);
  const two = await boot({ n, home, first: false });
  two.quick();
  await resume(two, id);
  const p3 = await two.row(2);
  assert.match(sent(p3), /가짜 불합격 사유/);
  assert.doesNotMatch(sent(p3), /창가 자리로/);
  await ctl(two.t, id, { action: 'stop' });
});

test('건너뛴 비서의 "다시" 글은 뒤 단계로 넘어가지 않고, 진행 기록에 그 비서가 다시 시작한다고 적지 않는다', async () => {
  for (const swap of [false, true]) { // swap: 끊긴 뒤에 담당을 다른 AI 로 바꿨다
    const home = home1();
    const one = await goal(home, '', (a) => [{ label: '확인', agentIds: [a.id], instruction: '예약이 됐는지 확인해' }]), { t, n, a, id, r2: p } = one;
    await saved(one, p);
    put(p, '자리가 없대', FAILED);
    await holding(one, id);
    await ctl(t, id, { action: 'retry', text: '조용한 자리로' });
    await cutSkip(one, await one.row(1));
    const two = await boot({ n, home, first: false });
    two.quick();
    if (swap) await toClaude(two, a);
    const from = two.t.fakeLog().length;
    await resume(two, id);
    if (swap) {
      await checked(two, from, /예약이 됐는지 확인해/);
      await two.t.waitFor(() => !two.t.app.orch.ctx.has(id) || two.t.app.orch.ctx.get(id).run.status === 'waiting', 30000, '실행 끝');
      const got = two.t.fakeLog().slice(from).filter((l) => l.cli === 'claude' && /조용한 자리로|창가 자리로/.test(l.text || ''));
      assert.deepEqual(got.map((l) => l.text), [], '건너뛴 부탁에 실었던 글');
    } else assert.doesNotMatch(sent(await two.row(2)), /조용한 자리로/);
    assert.doesNotMatch(JSON.stringify(two.sess(id).mission.log), /끊긴 단계 담당/);
    if (two.t.app.orch.ctx.has(id)) await ctl(two.t, id, { action: 'stop' });
  }
});

test('늦게 온 답이 이미 불합격이면, "한 번 더"는 그 답을 또 쓰지 않고 새로 부탁한다', async () => {
  const home = home1();
  const one = await goal(home, '답 1', undefined, '', 'REVIEWFAIL2 SLOW'), { t, n, a, id } = one;
  put(one.r2, '답 2');
  const last = await one.row(2);
  await saved(one, last);
  await t.waitFor(() => t.app.orch.ctx.get(id)?.handles.has(a.id), 15000);
  n.fail = (method, p) => (p.includes(last.id) ? { status: 500 } : null);
  const from = one.sess(id).messages.length;
  await ctl(t, id, { action: 'skip', agentId: a.id });
  await t.waitFor(() => one.sess(id).messages.slice(from).some((m) => m.review && m.status === 'streaming'), 15000, '검수 중');
  await t.close();
  n.fail = null;
  put(last, '늦은 답 999');
  const two = await boot({ n, home, first: false });
  two.quick();
  await two.t.waitFor(() => /999/.test(two.reply(id, a.id).text), 15000, '늦은 답');
  await resume(two, id);
  await two.t.waitFor(() => two.t.app.orch.ctx.get(id)?.run.hold?.reason === 'mission', 20000, '판정 뒤 물음');
  await ctl(two.t, id, { action: 'more' });
  assert.match(sent(await two.row(3)), /늦은 답 999/);
  await ctl(two.t, id, { action: 'stop' });
});

test('부탁이 열린 채 담당 비서를 바꾸면 이어 하기를 막고, 거둔 뒤에는 앞 비서의 답을 참고로 붙여 새 비서에게 맡긴다', async () => {
  const home = home1();
  const one = await goal(home), { t, n, a, id, r2 } = one;
  await saved(one, r2);
  await t.close();
  const x = await boot({ n, home, first: false });
  x.quick();
  const to = await x.t.api('PUT', `/api/agents/${a.id}`, { ...a, model: 'muse' });
  assert.equal(to.status, 200, to.text);
  const no = await x.t.api('POST', `/api/sessions/${id}/mission/resume`, { missionId: x.sess(id).mission.id });
  assert.equal(no.status, 409);
  assert.match(no.json.error, /피클에게 맡긴 부탁이 아직 노션에 열려 있는데/);
  assert.equal((await x.t.api('POST', `/api/mailbox/asks/${x.desk.d.rows.find((r) => r.pageId === r2.id).id}/cancel`)).status, 200);
  assert.equal(r2.v['상태'], CANCEL);
  const from = x.t.fakeLog().length;
  await resume(x, id);
  const r3 = await x.row(2);
  assert.equal(r3.v['비서'], '뮤즈');
  for (const re of [/창가 자리로/, /예약 — 피클/, /예약 번호 777/, /되풀이하지 말고/]) assert.match(sent(r3), re);
  assert.doesNotMatch(sent(r3), /네가 앞에서 낸 답/);
  put(r3, '창가로 바꿨어 888');
  assert.match((await checked(x, from, /888/)).text, /777/);
  await ctl(x.t, id, { action: 'stop' });
});

test('화면 언어만 바뀐 것은 바뀐 것이 아니다: 열린 부탁의 답을 받으면 또 맡기지 않는다', async () => {
  const home = home1();
  const one = await goal(home), { t, n, id, r2 } = one;
  await saved(one, r2);
  await t.close();
  const x = await boot({ n, home, first: false });
  x.quick();
  assert.equal((await x.t.api('PUT', '/api/settings', { lang: 'en' })).status, 200);
  const from = x.t.fakeLog().length;
  await resume(x, id);
  await x.t.waitFor(() => x.desk.waits.size === 1, 15000, '이어서 기다림');
  put(r2, '창가로 바꿨어 888');
  assert.match((await checked(x, from, /888/)).text, /777/);
  assert.equal(n.asks().length, 2);
  await ctl(x.t, id, { action: 'stop' });
});

test('마감이 지난 줄을 앱이 읽거나 취소하는 사이에 이어서 해도, 새로 기다리는 줄을 끊거나 막 끝낸 일을 또 맡기지 않는다', async () => {
  for (const nth of [1, 2]) { // 1: 마감을 보려고 읽는 중, 2: 취소를 적기 전에 다시 읽는 중
    const home = home1();
    const one = await goal(home), { t, n, id, r2 } = one;
    await saved(one, r2);
    await t.close();
    const x = await boot({ n, home, first: false });
    x.desk.now = () => Date.now() + HOUR;
    let k = 0, go, hit = false;
    const wall = new Promise((ok) => { go = ok; }), fn = n.fn;
    x.t.app.mailbox.fetchFn = async (url, init) => {
      if (init.method === 'GET' && new URL(url).pathname === `/v1/pages/${r2.id}` && ++k === nth) { const res = await fn(url, init); hit = true; await wall; return nth === 1 ? res : fn(url, init); }
      return fn(url, init);
    };
    const from = x.t.fakeLog().length;
    x.quick();
    await x.t.waitFor(() => hit, 15000, '붙잡은 읽기');
    await resume(x, id);
    if (nth === 1) await x.t.waitFor(() => x.desk.waits.size === 1, 15000, '이어서 기다림');
    else put(r2, '창가로 바꿨어 888');
    go();
    if (nth === 1) { await x.t.waitFor(() => k > 1, 15000, '다음 읽기'); assert.notEqual(r2.v['상태'], CANCEL); put(r2, '창가로 바꿨어 888'); }
    assert.match((await checked(x, from, /888/)).text, /777/);
    assert.equal(n.asks().length, 2, `${nth}번째 읽기`);
    await ctl(x.t, id, { action: 'stop' });
  }
});

test('답을 받으면 세션에 먼저 적고 나서 부탁함의 줄을 지운다. 그 사이에 꺼졌다 켜져도 같은 답을 두 번 넣지 않는다', async () => {
  const home = home1();
  const one = await goal(home, ''), { t, n, a, id, r2: r1 } = one;
  await saved(one, r1);
  const key = one.desk.d.rows[0].id, file = path.join(home, 'sessions', `${id}.json`), seen = [];
  t.app.bus.on((type) => { if (type === 'mailbox' && !seen.length && !one.desk.d.rows.some((r) => r.id === key)) seen.push(fs.readFileSync(file, 'utf8').includes('예약 번호 777')); });
  put(r1, '예약 번호 777');
  await one.row(1);
  await t.waitFor(() => seen.length, 15000, '줄을 지움');
  assert.deepEqual(seen, [true]);
  const m = one.reply(id, a.id);
  assert.equal(m.deskFrom, key);
  assert.equal(t.app.orch.takeLate({ sessionId: id, msgId: m.id, name: '피클', row: key, text: '예약 번호 777' }), true);
  assert.equal(one.reply(id, a.id).text, '예약 번호 777');
  assert.equal(n.asks().length, 2);
  await ctl(t, id, { action: 'stop' });
});
