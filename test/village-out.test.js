// 마을 밖에 두기(결정 0048): 갈 곳 판단(순수 함수), 집은 마을 안 주민에게만, 서버 설정 저장·검증·정리, 화면 연결.
// 가짜 CLI 만 쓴다(AI 호출 0). 고정 시간 잠자기 없음
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { villagePlace, houseIndexes, OUT_DELAY_MS } from '../public/js/office/outside.js';
import { startTestApp } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const opened = [];
const dirs = [];
after(async () => {
  for (const a of opened) { try { await a.close(); } catch { /* 이미 닫힘·윈도우 파일 잠금 무시 */ } }
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 윈도우 파일 잠금 무시 */ } }
});

test('갈 곳: 밖에 둔 주민은 쉼·꺼짐·쉬는 끝이면 밖, 일하거나 기다리거나 오류·회의면 안', () => {
  for (const state of ['idle', 'offline']) assert.equal(villagePlace({ out: true, state }), 'out', state);
  assert.equal(villagePlace({ out: true, state: 'done', relax: true }), 'out', '일 끝나고 쉬러 가면 나간다');
  assert.equal(villagePlace({ out: true, state: 'done', relax: false }), 'in', '끝난 직후 기지개 동안은 자리에 있다');
  for (const state of ['thinking', 'typing', 'tool', 'searching', 'reading', 'running', 'waiting', 'error', 'paused']) {
    assert.equal(villagePlace({ out: true, state }), 'in', state);
  }
  assert.equal(villagePlace({ out: true, state: 'idle', meeting: true }), 'in', '회의에 불리면 들어온다');
  assert.equal(villagePlace({ out: true, state: 'idle', errand: 'search' }), 'in', '회의 중 조사를 맡아도 들어온다');
  // 밖에 두지 않은 주민(기본)은 언제나 마을 안
  for (const state of ['idle', 'offline', 'thinking']) assert.equal(villagePlace({ out: false, state }), 'in', state);
  assert.equal(villagePlace({ state: 'done', relax: true }), 'in');
  assert.equal(villagePlace(), 'in');
  assert.ok(OUT_DELAY_MS >= 1000 && OUT_DELAY_MS <= 10000, '나가기는 몇 초 늦춘다(짧게 깜빡일 때 들락날락하지 않게)');
});

test('집은 마을 안 주민에게만 차례로 준다(밖 주민의 집 자리는 비어 나무가 된다)', () => {
  assert.deepEqual(houseIndexes([{ id: 'a' }, { id: 'b', out: true }, { id: 'c' }, { id: 'd', out: true }]), [0, -1, 1, -1]);
  assert.deepEqual(houseIndexes([{ id: 'a' }, { id: 'b' }]), [0, 1], '기본은 모두 마을 안');
  assert.deepEqual(houseIndexes([{ id: 'a', out: true }]), [-1]);
  assert.deepEqual(houseIndexes(null), []);
});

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
  assert.deepEqual(h.app.store.settings.villageOut, [a.id]);
  // 목록이 아니면 빈 목록(모두 마을 안)
  r = await h.api('PUT', '/api/settings', { villageOut: 'oops' });
  assert.deepEqual(r.json.villageOut, []);
  // 다른 설정만 보내면 그대로 남는다
  await h.api('PUT', '/api/settings', { villageOut: [a.id, b.id] });
  r = await h.api('PUT', '/api/settings', { stallMinutes: 5 });
  assert.deepEqual(r.json.villageOut, [a.id, b.id]);

  // 에이전트를 지우면 목록에서 빠지고 화면에 settings 이벤트가 간다
  const before = h.events.length;
  r = await h.api('DELETE', `/api/agents/${b.id}`);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(h.app.store.settings.villageOut, [a.id]);
  const ev = h.events.slice(before).filter((e) => e.type === 'settings').at(-1);
  assert.ok(ev, 'settings 이벤트');
  assert.deepEqual(ev.data.villageOut, [a.id]);
  // 목록에 없는 에이전트를 지워도 목록은 그대로
  const c = (await h.api('POST', '/api/agents', { name: '셋째', role: '정리', provider: 'claude', model: 'opus' })).json;
  await h.api('DELETE', `/api/agents/${c.id}`);
  assert.deepEqual(h.app.store.settings.villageOut, [a.id]);

  // 앱을 다시 켜도 남는다(같은 데이터 폴더)
  await h.close();
  opened.splice(opened.indexOf(h), 1);
  const h2 = await startTestApp({ home });
  opened.push(h2);
  assert.deepEqual((await h2.api('GET', '/api/settings')).json.villageOut, [a.id]);
});

test('화면 연결: 그림·우클릭 메뉴·편집 창·마을 구석 목록이 같은 설정을 쓴다', () => {
  const office = read('public/js/office/office.js');
  assert.match(office, /import \{ villagePlace, houseIndexes, OUT_DELAY_MS \} from '\.\/outside\.js'/);
  assert.match(office, /villagePlace\(\{ out: !!ch\.agent\.out,/, '갈 곳 판단을 그림이 실제로 쓴다');
  assert.match(office, /buildVillageScene\(skin, list\.length, \{ lite: quality !== 'full', houses: hidx\.filter/, '집 수는 마을 안 주민 수');
  assert.match(office, /ch\.house = \(scene\.houses && scene\.houses\[hidx\[i\]\]\)/, '집은 마을 안 주민에게만');
  assert.match(office, /if \(ch\.leaving \|\| ch\.gone\) return 'door'/, '나간 주민은 문 자리(숨김)');
  assert.match(office, /if \(!same \|\| outChanged\) \{ rebuild\(\); return; \}/, '켜고 끄면 장면을 다시 만든다');
  assert.match(office, /flash\(ch, '👋', T\('bub\.leave'\)/, '나갈 때 짧은 말풍선');
  assert.match(office, /if \(first && s === 'done' && ch\.agent\.out\) ch\.relax = true;/, '그림을 열 때 이미 끝난 밖 주민은 들어왔다 나가지 않는다');
  assert.match(read('public/js/office/village.js'), /const nH = Math\.min\(Math\.max\(0, opts\.houses \?\? nAgents\), MAX_DESKS\)/);
  // 사라진 주민은 보이지도 눌리지도 않는다
  assert.match(read('public/css/office.css'), /\.oc-ov\.gone \{ visibility: hidden; pointer-events: none;/);
  const ctx = read('public/js/contextmenu.js');
  assert.match(ctx, /holder\.closest\('\.office-root'\)/, '우클릭 메뉴는 마을·사무실 그림의 주민에서');
  assert.match(ctx, /setOut\(agent\.id, !out\)/);
  assert.match(read('public/js/views/manage.js'), /onChange=\$\{\(v\) => setOut\(agent\.id, v\)\}/, '에이전트 편집 창 스위치');
  const sess = read('public/js/views/session.js');
  assert.match(sess, /out: isOut\(a\.id\) \}\);/, '그림에 넘기는 주민에 out');
  assert.match(sess, /onOutside: \(ids\) => setOutIds\(ids\)/);
  assert.match(sess, /<\$\{OutsideList\} ids=\$\{outIds\} \/>/);
  assert.match(sess, /aria-expanded=\$\{open \? 'true' : 'false'\}/, '목록 열기 단추는 키보드·화면 읽기 프로그램에 펼침 상태를 알린다');
  assert.match(sess, /e\.key === 'Escape' && open/, 'Esc 로 목록을 닫는다');
  const vo = read('public/js/village-out.js');
  assert.match(vo, /put\('\/api\/settings', \{ villageOut: next \}\)/);
});
