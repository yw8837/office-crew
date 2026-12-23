// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 마을 밖에 두기(결정 0048): 갈 곳 판단(순수 함수), 그림의 실제 동작(가짜 DOM 위에서 createOffice), 서버 설정 저장·검증·정리, 화면 연결.
// 가짜 CLI 만 쓴다(AI 호출 0). 고정 시간 잠자기 없음: 그림 시험은 가짜 타이머·프레임으로 시간을 보낸다
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { villagePlace, houseIndexes, focusAfterKeep, OUT_DELAY_MS } from '../public/js/office/outside.js';
import { installFakeDom } from './fake-dom.js';
import { startTestApp } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const opened = [];
const dirs = [];
after(async () => {
  for (const a of opened) { try { await a.close(); } catch { /* 이미 닫힘·윈도우 파일 잠금 무시 */ } }
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 윈도우 파일 잠금 무시 */ } }
});

// ── 순수 함수 ──
test('갈 곳: 밖에 둔 주민은 쉼·꺼짐·쉬는 끝이면 밖, 일하거나 기다리거나 오류·회의·도우미가 있으면 안', () => {
  for (const state of ['idle', 'offline']) assert.equal(villagePlace({ out: true, state }), 'out', state);
  assert.equal(villagePlace({ out: true, state: 'done', relax: true }), 'out', '일 끝나고 쉬러 가면 나간다');
  assert.equal(villagePlace({ out: true, state: 'done', relax: false }), 'in', '끝난 직후 기지개 동안은 자리에 있다');
  for (const state of ['thinking', 'typing', 'tool', 'searching', 'reading', 'running', 'waiting', 'error', 'paused']) {
    assert.equal(villagePlace({ out: true, state }), 'in', state);
  }
  assert.equal(villagePlace({ out: true, state: 'idle', meeting: true }), 'in', '회의에 불리면 들어온다');
  assert.equal(villagePlace({ out: true, state: 'idle', errand: 'search' }), 'in', '회의 중 조사를 맡아도 들어온다');
  assert.equal(villagePlace({ out: true, state: 'idle', helpers: 1 }), 'in', '도우미가 있으면 들어온다');
  for (const state of ['idle', 'offline', 'thinking']) assert.equal(villagePlace({ out: false, state }), 'in', state);
  assert.equal(villagePlace(), 'in');
  assert.ok(OUT_DELAY_MS >= 1000 && OUT_DELAY_MS <= 10000, '나가기는 몇 초 늦춘다(짧게 깜빡일 때 들락날락하지 않게)');
});

test('집 칸은 주민 순서 그대로, 밖 주민 칸만 빈다 / "마을 안에 두기" 뒤 초점은 다음 줄 → 펼침 단추 → 그림', () => {
  assert.deepEqual(houseIndexes([{ id: 'a' }, { id: 'b', out: true }, { id: 'c' }, { id: 'd', out: true }]), [0, -1, 2, -1]);
  assert.deepEqual(houseIndexes([{ id: 'a' }, { id: 'b' }]), [0, 1], '기본은 모두 마을 안');
  assert.deepEqual(houseIndexes(null), []);
  assert.equal(focusAfterKeep(0, 2), 0, '첫 줄을 빼면 다음 줄(이제 0번)');
  assert.equal(focusAfterKeep(1, 2), 1);
  assert.equal(focusAfterKeep(2, 2), 'toggle', '마지막 줄을 빼면 펼침 단추');
  assert.equal(focusAfterKeep(0, 0), 'office', '목록이 비면 그림');
});

// ── 그림의 실제 동작(가짜 DOM) ──
// 각 시험이 그림을 새로 만들고 끝나면 치운다. still: 움직임 줄이기(걷지 않고 바로 옮긴다)
async function village(t, { still = true, agents } = {}) {
  const dom = installFakeDom();
  const { createOffice } = await import('../public/js/office/office.js');
  const box = dom.container();
  const outs = [];
  const o = createOffice(box, { skin: 'village', lang: 'ko', reducedMotion: still, quality: still ? 'static' : 'full', onOutside: (ids) => outs.push(ids) });
  t.after(() => { o.destroy(); dom.restore(); });
  o.setAgents(agents || [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', out: true }]);
  await dom.flush();
  const snap = (id) => o.getSnapshot().find((c) => c.id === id);
  const where = (id) => { const c = snap(id); return c ? `${c.at}${c.out ? ':out' : ''}` : 'none'; };
  // 걷는 동안 프레임을 돌린다(최대 n 프레임)
  const walk = async (id, n = 600) => { for (let k = 0; k < n && snap(id).moving; k += 20) await dom.frames(20); };
  const bubbles = () => box.findAll((e) => /\boc-bub show\b/.test(e.className)).map((e) => `${e.className.split(' ').at(-1)}|${e.textContent}`);
  return { dom, o, box, outs, snap, where, walk, bubbles };
}

test('그림: 밖 주민은 처음부터 숨고, 일하면 들어오고, 쉬면 몇 초 뒤 문에서 사라지며, 지금 밖 목록을 알린다', async (t) => {
  const v = await village(t);
  assert.equal(v.where('b'), 'door:out', '쉬는 밖 주민은 처음부터 마을에 없다');
  assert.equal(v.where('a'), 'house', '마을 안 주민은 자기 집');
  assert.deepEqual(v.outs.at(-1), ['b'], '지금 밖에 있는 주민을 알린다');
  v.o.setState('b', { state: 'thinking' });
  assert.equal(v.where('b'), 'desk', '일을 시작하면 자리로');
  assert.deepEqual(v.outs.at(-1), [], '들어오면 밖 목록에서 빠진다');
  v.o.setState('b', { state: 'idle' });
  await v.dom.tick(OUT_DELAY_MS - 100);
  assert.equal(v.where('b'), 'desk', '쉬어도 바로 나가지 않는다');
  await v.dom.tick(200);
  assert.equal(v.where('b'), 'door:out', '몇 초 뒤 문까지 가서 사라진다');
  assert.deepEqual(v.outs.at(-1), ['b']);
  // 그림을 열 때 이미 끝난 밖 주민은 들어왔다 나가지 않는다
  v.o.setAgents([{ id: 'a', name: 'A' }, { id: 'b', name: 'B', out: true }, { id: 'c', name: 'C', out: true }]);
  v.o.setState('c', { state: 'done' });
  assert.equal(v.where('c'), 'door:out');
  // 켜고 끄면 장면을 다시 만든다: 끄면 자기 집으로
  v.o.setAgents([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C', out: true }]);
  assert.equal(v.where('b'), 'house');
  assert.deepEqual(v.outs.at(-1), ['c']);
});

test('그림: 나가다가 다시 일이 생기면 돌아서고, 나갈 때 짧은 말풍선을 띄우고, 문에 닿으면 사라진다(걷는 모드)', async (t) => {
  const v = await village(t, { still: false });
  v.o.setState('b', { state: 'thinking' });
  assert.equal(v.where('b'), 'walking', '문에서 나타나 걸어 들어온다');
  await v.walk('b');
  assert.equal(v.where('b'), 'desk');
  v.o.setState('b', { state: 'idle' });
  await v.dom.tick(OUT_DELAY_MS);
  assert.equal(v.where('b'), 'walking', '문 쪽으로 걷기 시작');
  assert.ok(v.bubbles().some((b) => b.includes('👋') && b.includes('퇴근')), `나갈 때 👋 말풍선: ${v.bubbles()}`);
  await v.dom.frames(4);
  v.o.setState('b', { state: 'reading' }); // 다시 일이 생겼다
  await v.walk('b');
  assert.equal(v.where('b'), 'shelf', '돌아서서 일하러 간다(도서관)');
  v.o.setState('b', { state: 'idle' });
  await v.dom.tick(OUT_DELAY_MS);
  await v.walk('b');
  assert.equal(v.where('b'), 'door:out', '문에 닿으면 사라진다');
});

test('그림: 밖 주민을 목록에서 빼면 걸어 둔 나가기 타이머도 치운다', async (t) => {
  const v = await village(t);
  v.o.setState('b', { state: 'thinking' });
  v.o.setState('b', { state: 'idle' });
  assert.equal(v.dom.pending(OUT_DELAY_MS), 1, '쉬면 나가기 타이머가 걸린다');
  v.o.setAgents([{ id: 'a', name: 'A' }]);
  assert.equal(v.dom.pending(OUT_DELAY_MS), 0, '주민이 빠지면 타이머도 없어진다');
});

test('그림: 서류는 밖 주민에게는 그 사람 책상으로, 밖 주민이 넘길 때는 그 사람 책상에서 날아간다', async (t) => {
  const v = await village(t);
  v.o.setState('a', { state: 'typing' });
  assert.equal(await v.o.handoff('a', 'b', '자료'), true);
  const visit = v.snap('a');
  assert.equal(visit.at, 'visit');
  v.o.setState('b', { state: 'thinking' }); // 들어와 자기 책상에 앉으면 그 자리와 비교
  const chair = v.snap('b');
  assert.ok(Math.hypot(visit.pos.x - chair.pos.x, visit.pos.y - chair.pos.y) < 2, `받는 밖 주민의 책상 옆으로 간다: ${JSON.stringify([visit.pos, chair.pos])}`);
  // 넘겨주는 쪽이 밖이면 걷지 않는다(안 보이는 채로 걸어가지 않게)
  v.o.setState('b', { state: 'idle' });
  await v.dom.tick(OUT_DELAY_MS + 200);
  assert.equal(v.where('b'), 'door:out');
  assert.equal(await v.o.handoff('b', 'a', '자료'), true);
  assert.equal(v.where('b'), 'door:out', '밖 주민은 그대로 밖');
  assert.ok(v.bubbles().some((b) => b.includes('📥')), `받는 사람에게 받음 표시: ${v.bubbles()}`);
});

test('그림: 밖 주민에게 도우미가 생기면 같이 들어오고, 도우미가 나가면 다시 나간다', async (t) => {
  const v = await village(t);
  assert.equal(v.where('b'), 'door:out');
  const hid = v.o.spawnHelper('b', { label: '도우미' });
  assert.ok(hid);
  assert.equal(v.where('b'), 'desk', '도우미만 보이지 않게 부모도 들어온다');
  v.o.dismissHelper(hid);
  await v.dom.tick(OUT_DELAY_MS + 1000);
  assert.equal(v.snap(hid), undefined, '도우미는 퇴근');
  assert.equal(v.where('b'), 'door:out', '쉬는 부모는 다시 나간다');
});

test('그림: 한 명을 밖에 둬도 다른 사람 집 칸은 그대로이고 밖 주민 칸만 나무가 된다', async (t) => {
  const v = await village(t, { agents: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', out: true }, { id: 'c', name: 'C' }] });
  const houses = () => v.box.findAll((e) => e.getAttribute('data-house') != null).map((e) => e.getAttribute('data-house')).sort(); // 그리는 순서는 깊이 순
  assert.deepEqual(houses(), ['0', '2'], 'c 는 원래 칸(2번)에 산다');
  v.o.setAgents([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }]);
  assert.deepEqual(houses(), ['0', '1', '2']);
});

// ── 서버 ──
test('서버: 설정 villageOut 은 있는 에이전트 id 만 겹치지 않게 저장하고, 에이전트를 지우면 빼고, 다시 켜도 남는다', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-crew-vo-'));
  dirs.push(home);
  const h = await startTestApp({ home });
  opened.push(h);
  const boot = (await h.api('GET', '/api/bootstrap')).json;
  assert.deepEqual(boot.settings.villageOut ?? [], [], '기본은 모두 마을 안');
  const a = (await h.api('POST', '/api/agents', { name: '밖주민', role: '정리', provider: 'claude', model: 'opus' })).json;
  const b = (await h.api('POST', '/api/agents', { name: '안주민', role: '정리', provider: 'claude', model: 'opus' })).json;
  assert.ok(a.id && b.id);

  // 모르는 id·겹친 id·문자열 아닌 값은 버린다
  let r = await h.api('PUT', '/api/settings', { villageOut: [a.id, a.id, 'no-such-agent', 42, null, { x: 1 }] });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.villageOut, [a.id]);
  r = await h.api('PUT', '/api/settings', { villageOut: 'oops' });
  assert.deepEqual(r.json.villageOut, [], '목록이 아니면 빈 목록');

  // 한 명씩 더하고 빼기: 동시에 두 번 바꿔도 둘 다 남는다(목록 전체를 보내던 방식은 하나가 사라졌다)
  const [r1, r2] = await Promise.all([h.api('POST', '/api/village-out', { id: a.id, out: true }), h.api('POST', '/api/village-out', { id: b.id, out: true })]);
  assert.equal(r1.status, 200, r1.text); assert.equal(r2.status, 200, r2.text);
  assert.deepEqual([...h.app.store.settings.villageOut].sort(), [a.id, b.id].sort());
  r = await h.api('POST', '/api/village-out', { id: a.id, out: true });
  assert.equal(h.app.store.settings.villageOut.filter((x) => x === a.id).length, 1, '겹치지 않는다');
  assert.equal((await h.api('POST', '/api/village-out', { id: 'no-such-agent', out: true })).status, 404);
  r = await h.api('PUT', '/api/settings', { stallMinutes: 5 });
  assert.deepEqual([...r.json.villageOut].sort(), [a.id, b.id].sort(), '다른 설정만 보내면 그대로');

  // 에이전트를 지우면 목록에서 빠지고 화면에 settings 이벤트가 간다
  const before = h.events.length;
  r = await h.api('DELETE', `/api/agents/${b.id}`);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(h.app.store.settings.villageOut, [a.id]);
  const ev = h.events.slice(before).filter((e) => e.type === 'settings').at(-1);
  assert.ok(ev, 'settings 이벤트');
  assert.deepEqual(ev.data.villageOut, [a.id]);

  // 손으로 고쳐 목록이 아니게 된 값: 지우기가 오류 나거나 부분 문자열로 맞지 않고, 더하기는 새 목록으로 시작한다
  const c = (await h.api('POST', '/api/agents', { name: '셋째', role: '정리', provider: 'claude', model: 'opus' })).json;
  h.app.store.settings.villageOut = `${c.id}-and-more`;
  assert.equal((await h.api('DELETE', `/api/agents/${c.id}`)).status, 200);
  assert.equal(h.app.store.settings.villageOut, `${c.id}-and-more`, '문자열은 건드리지 않는다');
  r = await h.api('POST', '/api/village-out', { id: a.id, out: true });
  assert.deepEqual(r.json.villageOut, [a.id]);

  // 앱을 다시 켜도 남는다(같은 데이터 폴더)
  await h.close();
  opened.splice(opened.indexOf(h), 1);
  const h2 = await startTestApp({ home });
  opened.push(h2);
  assert.deepEqual((await h2.api('GET', '/api/settings')).json.villageOut, [a.id]);
});

// ── 화면 연결(브라우저 모듈이라 Node 에서 못 돌리는 붙임 부분) ──
test('화면 연결: 우클릭 메뉴·편집 창·마을 구석 목록이 같은 설정을 한 명씩 바꾼다', () => {
  const ctx = read('public/js/contextmenu.js');
  assert.match(ctx, /holder\.closest\('\.office-root'\)/, '우클릭 메뉴는 마을·사무실 그림의 주민에서');
  assert.match(ctx, /setOut\(agent\.id, !out\)/);
  assert.match(read('public/js/views/manage.js'), /onChange=\$\{\(v\) => setOut\(agent\.id, v\)\}/, '에이전트 편집 창 스위치');
  const sess = read('public/js/views/session.js');
  assert.match(sess, /out: isOut\(a\.id\) \}\);/, '그림에 넘기는 주민에 out');
  assert.match(sess, /onOutside: \(ids\) => setOutIds\(ids\)/);
  assert.match(sess, /aria-expanded=\$\{open \? 'true' : 'false'\}/, '목록 열기 단추는 펼침 상태를 알린다');
  assert.match(sess, /e\.key === 'Escape' && open/, 'Esc 로 목록을 닫는다');
  assert.match(sess, /const to = focusAfterKeep\(i, list\.length\);/, '마을 안에 두기 뒤 초점 옮기기');
  const vo = read('public/js/village-out.js');
  assert.match(vo, /post\('\/api\/village-out', \{ id, out: !!on \}\)/, '서버에는 한 명만 더하거나 뺀다');
  assert.doesNotMatch(vo, /villageOut: next/, '목록 전체를 보내지 않는다');
  assert.match(vo, /Array\.isArray\(state\.settings\.villageOut\)/, '목록이 아닌 값은 빈 목록');
});
