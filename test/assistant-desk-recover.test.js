// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 폰 비서에게 맡기기(결정 0059)의 어긋난 때: 마감 무렵의 연결 끊김, 늦은 취소, 지운 표, 권한 오류, 앱 끄기, 둘째 앱, 다시 하기.
// 가짜 노션(메모리)만 쓴다. 고정 sleep 없이 waitFor 로 기다린다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir, MOCK } from './helpers.js';
import { TOKEN, PAGE } from './fake-notion.js';
import { boot, DOING, DONE, FAILED, CANCEL } from './desk-boot.js';

const HOUR = 61 * 60_000;
const wait = '피클이 읽기를 기다리는 중';
const put = (r, answer, status = DONE) => Object.assign(r.v, { 답: answer, 상태: status });
const text = (r) => r.blocks.map((b) => (b[b.type].rich_text || []).map((x) => x.text.content).join('')).join('\n');
const says = (sess, id, re) => sess(id).messages.some((m) => m.role === 'system' && re.test(m.text));
const stop = (t, id) => t.api('POST', `/api/sessions/${id}/control`, { action: 'stop' });
const gate = () => { let open; const p = new Promise((ok) => { open = ok; }); return { p, open }; };
// 노션 요청 하나를 붙잡아 둔다: hit 가 풀리면 요청이 와 있는 것, open() 하면 원래 답이 간다
const hold = (n, match) => {
  const hit = gate(), go = gate(), fn = n.fn;
  let on = true;
  n.gate = async (url, init) => { if (on && match(init.method, new URL(url).pathname.replace('/v1', ''))) { on = false; hit.open(); await go.p; } return fn(url, init); };
  return { hit: hit.p, open: go.open };
};

test('마감이 지나도 노션을 한 번 제대로 읽기 전에는 끝내지 않는다: 끊긴 사이에 적힌 답을 받는다', async () => {
  const { t, n, desk, hire, talk, row, ended, shows, reply } = await boot();
  const a = await hire();
  let skip = 0;
  desk.now = () => Date.now() + skip;
  const id = await talk(a.id, '하나');
  const r = await row();
  await shows(id, wait);
  for (const bad of [{ status: 502 }, { status: 429 }, new Error('끊김')]) {
    n.fail = (method) => (method === 'GET' ? bad : null);
    skip = HOUR;
    const from = n.calls.length;
    await t.waitFor(() => { t.app.mailbox.quiet = 0; return n.calls.length > from + 3; }, 15000, '마감 뒤에도 계속 본다'); // quiet: 429 뒤에 쉬는 시간을 건너뛴다
    assert.equal(t.app.orch.ctx.has(id), true, '실행을 끝내지 않는다');
    assert.ok(desk.view().error && reply(id).blocks.some((b) => b.output), '까닭은 보인다');
  }
  put(r, '늦지 않은 답');
  n.fail = null;
  const m = await ended(id);
  assert.deepEqual([m.status, m.text, r.v['상태']], ['done', '늦지 않은 답', DONE]);
  assert.equal(desk.view().error, '');
});

test('늦은 취소: 적기 직전에 다시 읽어서 끝난 줄은 덮어쓰지 않고, 적힌 답을 대화에 넣는다. 취소가 끝나면 경고도 지운다', async () => {
  const { t, n, desk, hire, talk, row, ended, shows, reply, sess } = await boot();
  const a = await hire();
  let id = await talk(a.id, '하나');
  let r = await row();
  await shows(id, wait);
  n.fail = (method) => (method === 'GET' ? { status: 502 } : null);
  await stop(t, id);
  await ended(id);
  put(r, '이미 했어');
  n.fail = null;
  await t.waitFor(() => reply(id).text === '이미 했어', 15000, '늦은 답');
  assert.equal(r.v['상태'], DONE, '끝난 줄을 취소로 덮지 않는다');
  assert.ok(says(sess, id, /뒤늦게 보내서 원래 답 자리에 넣었어/));

  id = await talk(a.id, '둘');
  r = await row(1);
  await shows(id, wait);
  n.fail = () => ({ status: 502 });
  await t.waitFor(() => desk.view().error, 15000, '경고');
  await stop(t, id);
  await ended(id);
  n.fail = null;
  await t.waitFor(() => r.v['상태'] === CANCEL && !desk.d.rows.length, 15000, '취소');
  assert.equal(desk.view().error, '', '경고가 남지 않는다');
});

test('갔는지 모르는 부탁: 비서가 그 사이에 집어 갔어도 찾고, 못 찾으면 확실하지 않다고 말한다. 찾기를 노션이 거절하면 마감에 끝난다', async () => {
  const home = path.join(tempDir('office-crew-desk-'), 'home');
  const one = await boot({ home });
  const { t, n, desk, hire, talk, row, ended, shows } = one;
  const a = await hire();
  n.after = (r) => { n.after = null; r.v['상태'] = DOING; throw new Error('끊김'); };
  let id = await talk(a.id, '하나');
  put(await row(), '찾았어');
  assert.equal((await ended(id)).text, '찾았어');
  assert.equal(n.asks().length, 1);

  // 같은 제목의 앞 줄이 있어도 줄 코드로 가린다
  n.after = (r) => { n.after = null; r.v['상태'] = DOING; n.add(n.desk(), { '할 일': { title: [{ text: { content: '하나' } }] }, 비서: { select: { name: '피클' } }, 상태: { select: { name: DONE } }, 답: { rich_text: [{ text: { content: '남의 답' } }] } }); throw new Error('끊김'); };
  id = await talk(a.id, '하나');
  const r = await row(1);
  await shows(id, '피클이 하는 중');
  put(r, '내 답');
  assert.equal((await ended(id)).text, '내 답');

  // 적는 사이에 앱이 꺼졌고, 다시 켠 뒤 찾기가 계속 오류다
  const h = hold(n, (method, p) => method === 'POST' && p === '/pages');
  t.app.mailbox.fetchFn = n.gate;
  id = await talk(a.id, '셋');
  await h.hit;
  await t.close(); // 붙잡은 요청은 놓아 주지 않는다(노션에 가지 않았다)
  const two = await boot({ n, home, first: false });
  n.fail = (method, p) => (p.endsWith('/query') ? { status: 502 } : null);
  let skip = 0;
  two.desk.now = () => Date.now() + skip;
  two.quick();
  await two.t.waitFor(() => two.desk.view().error, 15000, '까닭');
  assert.equal(two.desk.d.rows.length, 1);
  skip = HOUR;
  const from = n.calls.length;
  await two.t.waitFor(() => n.calls.length > from + 3, 15000, '연결 문제면 마감 뒤에도 계속 본다');
  assert.equal(two.desk.d.rows.length, 1);
  n.fail = (method, p) => (p.endsWith('/query') ? { status: 403 } : null);
  await two.t.waitFor(() => !two.desk.d.rows.length, 15000, '권한 문제면 마감에 끝난다');
  assert.match(two.reply(id).error, /적혔는지 확실하지 않아.*부탁함을 먼저 확인/);
});

test('표를 지웠을 때(404 와 400 둘 다): 새 표는 하나만 만들고, 만들지 못하면 앞 표와 기다리던 줄이 그대로다. 표가 멀쩡한 400 은 칸 이름 문제로 알린다', async () => {
  const { t, n, desk, hire, talk, row, ended, shows } = await boot();
  const a = await hire(), b = await hire('muse');
  const first = await talk(a.id, '앞에서 맡긴 일');
  const r0 = await row();
  await shows(first, wait);
  let k = 1;
  for (const code of [404, 400]) {
    n.trash = code;
    n.desk().trash = true;
    const was = desk.d.table.id, dbs = n.dbs.length;
    n.fail = (method, p) => (method === 'POST' && p === '/databases' ? { status: 502 } : null);
    await ended(await talk(a.id, `못 만듦 ${code}`));
    assert.equal(desk.d.table.id, was, '만들지 못하면 바꿔 끼우지 않는다');
    assert.ok(desk.view().open.some((x) => x.title === '앞에서 맡긴 일'), '기다리던 줄이 목록에 남는다');
    n.fail = null;
    const ids = [await talk(a.id, `가 ${code}`), await talk(b.id, `나 ${code}`)];
    for (const [i, id] of ids.entries()) { const r = await t.waitFor(() => n.asks().find((x) => x.v['할 일'] === `${'가나'[i]} ${code}`), 15000, '새 줄'); k += 1; put(r, '됐어'); assert.equal((await ended(id)).text, '됐어'); }
    assert.equal(n.dbs.length, dbs + 1, '새 표는 하나만');
  }
  put(r0, '앞 표의 답');
  assert.equal((await ended(first)).text, '앞 표의 답', '표를 새로 만들어도 앞 줄을 읽는다');
  assert.equal(n.asks().length, k);

  const dbs = n.dbs.length;
  n.fail = (method, p) => (method === 'POST' && p === '/pages' ? { status: 400 } : null);
  assert.match((await ended(await talk(a.id, '칸'))).error, /칸 이름을 바꿨다면 되돌려줘/);
  assert.equal(n.dbs.length, dbs);
});

test('노션에 적는 중에 멈추면 바로 끝나고, 뒤늦게 적힌 줄은 취소로 바꾼다. 다른 부탁을 보던 확인 차례가 그 줄을 버리지 않는다', async () => {
  const { t, n, desk, hire, talk, row, ended, shows, reply } = await boot();
  const a = await hire();
  const other = await talk(a.id, '다른 일');
  const r0 = await row();
  await shows(other, wait);
  const h = hold(n, (method, p) => method === 'POST' && p === '/pages');
  t.app.mailbox.fetchFn = n.gate;
  const id = await talk(a.id, '멈출 일');
  await h.hit;
  await stop(t, id);
  assert.equal((await ended(id)).status, 'stopped');
  const from = n.calls.length;
  await t.waitFor(() => n.calls.slice(from).filter((c) => c.p === `/pages/${r0.id}`).length > 3, 15000, '다른 부탁을 보는 차례가 여러 번 돈다');
  assert.deepEqual([reply(id).status, reply(id).error || ''], ['stopped', ''], '멈춘 답이 오류로 바뀌지 않는다');
  h.open();
  const r = await row(1);
  await t.waitFor(() => r.v['상태'] === CANCEL && desk.d.rows.length === 1, 15000, '늦게 적힌 줄 거두기');
  put(r0, '다른 답');
  assert.equal((await ended(other)).text, '다른 답');
});

test('취소를 노션이 거듭 거절하면 그만두고 직접 취소해 달라고 남긴다. 연결 끊김은 횟수에 세지 않는다', async () => {
  const { t, n, desk, hire, talk, row, ended, shows, sess } = await boot();
  const a = await hire();
  const id = await talk(a.id, '하나');
  await row();
  await shows(id, wait);
  n.fail = (method) => (method === 'PATCH' ? { status: 500 } : null);
  await stop(t, id);
  await ended(id);
  const from = n.calls.length;
  await t.waitFor(() => n.calls.slice(from).filter((c) => c.method === 'PATCH').length > 25, 20000, '계속 다시 적는다');
  assert.equal(desk.d.rows.length, 1, '연결 문제로는 그만두지 않는다');
  n.fail = (method) => (method === 'PATCH' ? { status: 403 } : null);
  await t.waitFor(() => says(sess, id, /노션에서 직접 취소해줘/), 20000, '그만두고 알린다');
  assert.equal(desk.d.rows.length, 0);
});

test('권한 오류(401·403)는 까닭을 보이며 마감까지 본다: 되돌리면 이어지고, 안 풀리면 직접 취소해 달라고 말한다', async () => {
  const { t, n, desk, hire, talk, row, ended, shows } = await boot();
  const a = await hire();
  let skip = 0;
  desk.now = () => Date.now() + skip;
  let id = await talk(a.id, '하나');
  const r = await row();
  await shows(id, wait);
  n.fail = (method, p) => (p.startsWith('/pages') ? { status: 403 } : null);
  await t.waitFor(() => desk.view().error, 15000, '까닭');
  const from = n.calls.length;
  await t.waitFor(() => n.calls.length > from + 3, 15000, '계속 본다');
  assert.equal(t.app.orch.ctx.has(id), true);
  put(r, '권한을 되돌렸어');
  n.fail = null;
  assert.equal((await ended(id)).text, '권한을 되돌렸어');
  id = await talk(a.id, '둘');
  await row(1);
  await shows(id, wait);
  n.fail = (method, p) => (p.startsWith('/pages') ? { status: 401 } : null);
  skip = HOUR;
  const m = await ended(id);
  assert.match(m.error, /노션에 부탁이 남아 있어\. 노션에서 직접 취소해줘/);
});

test('앱을 끄는 중에 읽은 답은 버리지도 적지도 않는다: 다시 켜면 받는다', async () => {
  const home = path.join(tempDir('office-crew-desk-'), 'home');
  const { t, n, desk, hire, talk, row, shows } = await boot({ home });
  const a = await hire();
  const id = await talk(a.id, '하나');
  const r = await row();
  await shows(id, wait);
  put(r, '끄는 사이의 답');
  const h = hold(n, (method, p) => method === 'GET' && p.endsWith('/markdown'));
  t.app.mailbox.fetchFn = n.gate;
  await h.hit;
  desk.stop();
  h.open();
  await t.waitFor(() => !desk.turning, 15000, '확인 차례 끝');
  assert.deepEqual([desk.d.rows.length, desk.d.rows[0].got], [1, undefined]);
  await t.close();
  const two = await boot({ n, home, first: false });
  two.quick();
  await two.t.waitFor(() => two.reply(id).text === '끄는 사이의 답', 15000, '다시 켜서 받기');
});

test('우체통을 맡지 않은 앱은 desk.json 을 쓰지 않고, 맡은 앱이 지워진 세션의 줄을 거둔다', async () => {
  const home = path.join(tempDir('office-crew-desk-'), 'home');
  const { t, n, desk, hire, talk, row, shows } = await boot({ home });
  const a = await hire();
  const id = await talk(a.id, '하나');
  const r = await row();
  await shows(id, wait);
  await t.close();
  const two = await boot({ n, home, first: false });
  const file = path.join(home, 'mailbox', 'desk.json');
  const was = fs.readFileSync(file, 'utf8');
  two.t.app.mailbox.owner = false;
  await two.t.api('DELETE', `/api/sessions/${id}`);
  await two.t.waitFor(() => !two.sess(id), 15000, '세션 지움');
  assert.equal(fs.readFileSync(file, 'utf8'), was, '둘째 앱은 적지 않는다');
  assert.equal(r.v['상태'], '부탁');
  two.t.app.mailbox.owner = true; // 맡은 앱이 볼 차례
  two.quick();
  await two.t.waitFor(() => r.v['상태'] === CANCEL && !two.desk.d.rows.length, 15000, '지워진 세션의 줄 거두기');
  assert.ok(desk);
});

test('화면에서 취소·연결 끊기: 이미 적힌 답이 있으면 버리지 않고 넣고, 취소를 못 적으면 그렇다고 말한다', async () => {
  const { t, n, desk, hire, talk, row, ended, shows } = await boot();
  const a = await hire();
  let id = await talk(a.id, '하나');
  let r = await row();
  await shows(id, wait);
  desk.pollMs = 60_000;
  await t.waitFor(() => !desk.turning, 15000);
  put(r, '취소 전에 끝낸 답');
  await t.api('POST', `/api/mailbox/asks/${desk.view().open[0].id}/cancel`);
  let m = await ended(id);
  assert.deepEqual([m.status, m.text, r.v['상태']], ['done', '취소 전에 끝낸 답', DONE]);

  desk.pollMs = 15;
  const ids = [await talk(a.id, '둘')];
  r = await row(1);
  await shows(ids[0], wait);
  ids.push(await talk(a.id, '셋'));
  const r3 = await row(2);
  await shows(ids[1], wait);
  desk.pollMs = 60_000;
  await t.waitFor(() => !desk.turning, 15000);
  put(r, '끊기 전에 끝낸 답');
  n.fail = (method, p) => (p === `/pages/${r3.id}` ? { status: 403 } : null);
  await t.api('DELETE', '/api/mailbox');
  m = await ended(ids[0]);
  assert.deepEqual([m.status, m.text], ['done', '끊기 전에 끝낸 답']);
  assert.match((await ended(ids[1])).error, /우체통 연결을 끊어서.*노션에 부탁이 남아 있어/);
  // 다시 연결하면 표가 없고, 남은 비서로 표만 다시 만든다
  n.fail = null;
  await t.api('POST', '/api/mailbox/connect', { token: TOKEN, page: PAGE });
  assert.equal((await t.api('GET', '/api/mailbox')).json.desk.made, false);
  const again = (await t.api('POST', '/api/mailbox/assistants', { model: a.model })).json;
  assert.deepEqual([again.agent.id, again.made, desk.view().made], [a.id, false, true]);
});

test('마감 처리 중에 사용자가 멈추면 멈춘 것으로 끝나고 오류를 덧붙이지 않는다', async () => {
  const { t, n, desk, hire, talk, row, ended, shows, sess } = await boot();
  const a = await hire();
  let skip = 0;
  desk.now = () => Date.now() + skip;
  const id = await talk(a.id, '하나');
  const r = await row();
  await shows(id, wait);
  const h = hold(n, (method) => method === 'PATCH');
  t.app.mailbox.fetchFn = n.gate;
  skip = HOUR;
  await h.hit;
  const s = stop(t, id);
  await t.waitFor(() => desk.d.rows[0]?.told, 15000, '멈춤 받음');
  h.open();
  await s;
  const m = await ended(id);
  await t.waitFor(() => !desk.d.rows.length && !desk.turning, 15000, '거둠');
  assert.deepEqual([m.status, r.v['상태']], ['stopped', CANCEL]);
  assert.ok(!sess(id).messages.some((x) => x.role === 'system' && x.text.includes('받지 못했어')));
});

test('꺼진 사이에 비서가 시작만 하고 마감이 지났으면 "읽지 않았다"가 아니라 "못 끝냈다"고 말한다', async () => {
  const home = path.join(tempDir('office-crew-desk-'), 'home');
  const one = await boot({ home });
  const a = await one.hire();
  const id = await one.talk(a.id, '하나');
  const r = await one.row();
  await one.shows(id, wait);
  await one.t.close();
  r.v['상태'] = DOING;
  const two = await boot({ n: one.n, home, first: false });
  two.desk.now = () => Date.now() + HOUR;
  two.quick();
  await two.t.waitFor(() => /읽기는 했는데 60분 안에 끝내지 못했어/.test(two.reply(id).error || ''), 15000, '까닭');
  assert.equal(r.v['상태'], CANCEL);
});

test('못 읽는 까닭은 부탁마다 따로다: 다른 줄을 읽었다고 지워지지 않는다', async () => {
  const { t, n, desk, hire, talk, row, shows, reply, ended } = await boot();
  const a = await hire();
  const one = await talk(a.id, '하나'), r1 = await row();
  await shows(one, wait);
  const two = await talk(a.id, '둘'), r2 = await row(1);
  await shows(two, wait);
  n.fail = (method, p) => (p === `/pages/${r1.id}` ? { status: 403 } : null);
  const why = (id) => reply(id).blocks.find((b) => b.kind === 'tool').output;
  await t.waitFor(() => why(one), 15000, '첫째의 까닭');
  const from = n.calls.length;
  const seen = new Set();
  await t.waitFor(() => { seen.add(desk.view().error); return n.calls.slice(from).filter((c) => c.p === `/pages/${r2.id}`).length > 3; }, 15000, '둘째를 여러 번 읽는다');
  assert.ok(!seen.has('') && !why(two), '첫째의 까닭만 계속 보인다');
  n.fail = null;
  await t.waitFor(() => /다시 읽었어/.test(why(one)), 15000, '다시 읽음');
  assert.equal(desk.view().error, '');
  put(r1, '가'); put(r2, '나');
  assert.deepEqual([(await ended(one)).text, (await ended(two)).text], ['가', '나']);
});

test('추가 지시를 보낸 둘째 부탁이 실패하면: 다시 할 때 그 지시가 다시 가고, 첫 답은 다음 단계까지 남는다', async () => {
  const { t, hire, talk, row, ended, shows, reply } = await boot();
  const a = await hire();
  const team = (await t.api('POST', '/api/teams', { name: '이어 하기', stages: [{ label: '예약', agentIds: [a.id] }, { label: '정리', agentIds: [MOCK.organizer] }] })).json;
  const id = await talk(null, '식당 예약', { teamId: team.id });
  const r = await row();
  await shows(id, wait);
  await t.api('POST', `/api/sessions/${id}/control`, { action: 'steer', text: '창가 자리로' });
  put(r, '첫 답: 예약했어');
  put(await row(1), '창가가 없대', FAILED);
  await ended(id);
  assert.equal(t.app.orch.ctx.get(id).run.status, 'waiting');
  await t.api('POST', `/api/sessions/${id}/control`, { action: 'retry' });
  const r3 = await row(2), sent = text(r3);
  assert.ok(sent.includes('창가 자리로') && sent.includes('첫 답: 예약했어'), sent);
  assert.match(sent, /이미 해 둔 예약·결제·메일은 되풀이하지 말고/);
  put(r3, '둘째 답: 창가로 바꿨어');
  await t.waitFor(() => !t.app.orch.ctx.has(id), 15000, '끝');
  const m = reply(id, a.id);
  assert.deepEqual([m.status, m.text], ['done', '첫 답: 예약했어\n\n둘째 답: 창가로 바꿨어']);
});

test('오류 "다시": 이미 끝낸 비서의 답은 남기고 못 한 비서만 다시 부탁한다', async () => {
  const { t, n, hire, talk, row, ended, reply, sess } = await boot();
  const a = await hire(), b = await hire('muse');
  const team = (await t.api('POST', '/api/teams', { name: '둘이서', stages: [{ label: '예약', agentIds: [a.id, b.id] }, { label: '정리', agentIds: [MOCK.organizer] }] })).json;
  const id = await talk(null, '알아봐 줘', { teamId: team.id });
  await row(1);
  const of = (name, k = 0) => n.asks().filter((x) => x.v['비서'] === name)[k];
  put(of('피클'), '피클이 예약했어');
  put(of('뮤즈'), '몰라', FAILED);
  await t.waitFor(() => t.app.orch.ctx.get(id)?.run.status === 'waiting', 15000, '결정 기다림');
  await t.api('POST', `/api/sessions/${id}/control`, { action: 'retry', text: '전화로 물어봐' });
  const again = await t.waitFor(() => of('뮤즈', 1), 15000, '뮤즈만 다시');
  assert.ok(text(again).includes('전화로 물어봐'));
  put(again, '이제 됐어');
  await t.waitFor(() => !t.app.orch.ctx.has(id), 15000, '끝');
  assert.equal(n.asks().length, 3, '끝낸 비서에게 또 부탁하지 않는다');
  assert.equal(sess(id).messages.filter((m) => m.agentId === a.id).length, 1);
  assert.deepEqual([reply(id).agentId, reply(id).status, sess(id).runs[0].stages[0].status], [MOCK.organizer, 'done', 'done']);
  await ended(id);
});

test('목표의 일 단계에서도 오류 "다시"는 못 한 비서만 다시 부탁하고, 끝낸 답은 검수까지 간다', async () => {
  const { t, n, hire, sess } = await boot();
  const a = await hire(), b = await hire('muse');
  const mk = async (name, role) => (await t.api('POST', '/api/agents', { name, role, provider: 'claude', model: 'claude-sonnet-5-5', permission: 'plan', routing: 'manual' })).json;
  const lead = await mk('진행', '조사'), check = await mk('검수', '검수');
  const team = (await t.api('POST', '/api/teams', { name: '목표 둘이서', stages: [{ label: '조사', agentIds: [lead.id] }, { label: '예약', agentIds: [a.id, b.id] }, { label: '검수', agentIds: [check.id] }] })).json;
  const { id } = (await t.api('POST', '/api/sessions', { teamId: team.id })).json;
  await t.api('PATCH', `/api/sessions/${id}`, { goalMode: true });
  await t.api('POST', `/api/sessions/${id}/messages`, { text: '정리해 줘' });
  await t.waitFor(() => sess(id).mission?.status === 'draft' && !t.app.orch.ctx.has(id), 20000, '목표 카드');
  const c = sess(id).messages.find((m) => m.role === 'proposal' && m.kind === 'goal');
  const now = { goal: c.goal, criteria: c.criteria, outOfScope: c.outOfScope, userDecides: c.userDecides, ...(c.checks ? { checks: c.checks } : {}), ...(c.keep ? { keep: c.keep } : {}) };
  const r = await t.api('POST', `/api/sessions/${id}/mission/confirm`, { missionId: sess(id).mission.id, expected: now, work: 'stages',
    review: { reviewerId: c.review.reviewerId, droppable: c.review.droppable, drop: c.review.droppable.map((d) => d.index) }, prep: { research: false, meeting: false } });
  assert.equal(r.status, 200, r.text);
  await t.waitFor(() => n.asks().length === 2, 30000, '두 비서의 부탁');
  const of = (name, k = 0) => n.asks().filter((x) => x.v['비서'] === name)[k];
  put(of('피클'), '피클이 예약했어');
  put(of('뮤즈'), '몰라', FAILED);
  await t.waitFor(() => t.app.orch.ctx.get(id)?.run.status === 'waiting', 15000, '결정 기다림');
  const from = t.fakeLog().length;
  await t.api('POST', `/api/sessions/${id}/control`, { action: 'retry' });
  put(await t.waitFor(() => of('뮤즈', 1), 15000, '뮤즈만 다시'), '이제 됐어');
  await t.waitFor(() => t.fakeLog().slice(from).some((l) => l.cli === 'claude' && /피클이 예약했어/.test(l.text || '') && /이제 됐어/.test(l.text || '')), 30000, '검수에 두 답이 다 간다');
  assert.equal(n.asks().length, 3, '끝낸 비서에게 또 부탁하지 않는다');
  await t.waitFor(() => !t.app.orch.ctx.has(id) || t.app.orch.ctx.get(id).run.status === 'waiting', 30000, '판정 끝');
});

test('예약 실행에서 비서가 못 하면 결정을 기다리지 않고 까닭을 남기고 끝낸다: 다음 회차가 막히지 않는다', async () => {
  const { t, hire, row, sess } = await boot();
  const a = await hire();
  const c = (await t.api('POST', '/api/schedules', { name: '비서 예약', prompt: '날씨 알려 줘', days: [0, 1, 2, 3, 4, 5, 6], time: '03:00', agentId: a.id, teamId: null })).json;
  try {
    for (const k of [0, 1]) {
      const r = (await t.api('POST', `/api/schedules/${c.id}/run`)).json;
      assert.equal(r.status, 'started', JSON.stringify(r));
      put(await row(k), '권한이 없어', FAILED);
      await t.waitFor(() => !t.app.orch.ctx.size, 15000, '실행 끝');
      assert.ok(says(sess, r.sessionId, /비서의 답을 받지 못해서 예약 실행을 끝냈어: .*못 했다고/));
    }
  } finally { await t.api('DELETE', `/api/schedules/${c.id}`); }
});

test('원래 답 자리가 없으면 넣었다고 말하지 않고, 받은 답으로 기억하지도 않는다', async () => {
  const { t, hire, talk, row, ended, sess, reply } = await boot();
  const a = await hire();
  const id = await talk(a.id, '하나');
  put(await row(), '됐어');
  await ended(id);
  const late = (msgId) => t.app.orch.takeLate({ sessionId: id, msgId, name: '피클', text: '늦은 답' });
  assert.equal(late('없는 자리'), true);
  assert.match(sess(id).messages.at(-1).text, /넣지 못했어.*노션의 부탁함에서 봐줘/);
  assert.equal(late(reply(id).id), true);
  assert.match(sess(id).messages.at(-1).text, /원래 답 자리에 넣었어/);
  assert.equal(t.app.orch.takeLate({ sessionId: 'sess-none', msgId: 'x', name: '피클', text: '늦은 답' }), false);
});
