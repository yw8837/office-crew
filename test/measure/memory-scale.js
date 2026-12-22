// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 프로젝트 기억 규모 실측(결정 0004). 테스트 목록에는 넣지 않는다: 손으로 돌려 숫자를 다시 잴 때 쓴다(npm run bench:memory -- --mb 40 --dir <폴더>).
// AI 를 부르지 않고 앱·CLI 도 띄우지 않는다: 씨앗을 정한 합성 대화를 server/memory.js 의 ProjectMemory 에 실행이 끝날 때와 같은 방식(add)으로 넣고,
// 실행이 넣을 기억을 고를 때와 같은 방식(주제 메모 먼저, 남은 양으로 search)으로 찾는다. 사용자 데이터 폴더는 쓰지 않는다.
//
// 사용: node test/measure/memory-scale.js [--mb 2] [--dir <폴더>] [--facts 300] [--absent 100] [--seed 7] [--keep]
//   --mb      넣을 대화 글의 양(UTF-8 바이트를 MiB 로, 1 MiB = 1,048,576 바이트). 기본 2, 최대 40. 출력의 크기도 모두 MiB 이고, 배수는 모두 넣은 글(UTF-8 바이트)에 견준다
//   --dir     이 폴더 안에 새 폴더를 만들어 기억을 쓴다(기본: 운영체제 임시 폴더). 끝나면 그 새 폴더만 지운다(--keep 이면 남긴다)
//   --facts   심을 사실 수(이름이 겹치지 않는 사실 하나를 세 가지로 묻는다). 기본 300
//   --absent  기억에 없는 것을 묻는 질문 수. 기본 100
//   --seed    합성 대화의 씨앗(같은 씨앗이면 같은 글)
// 재는 것: 넣기 시간, 검색 시간(p50·p95·최대, 10% 시점과 끝)과 검색 한 번에 원문 조각을 읽은 횟수(search 가 돌려주는 read), 다시 연 직후(조각 글자 수를 아직 모를 때)의 흔한 낱말 질문, 심은 사실을 첫째로 찾은 수, 없는 것을 물었을 때 비운 수, 실행에 넣는 글자 수,
// 지난 대화 넣기의 첫 훑기(knownKeys) 시간과 그동안 이벤트 루프가 막힌 가장 긴 시간, 다시 넣기를 건너뛴 수, 낡음 표시가 실행 검색에서 빠지는지,
// 주제 메모 고르기 시간과 주제 메모 + 조각의 합이 상한을 지키는지, 디스크 크기, 프로세스 메모리
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { ProjectMemory, TOPIC_MAX, TOPIC_BODY_MAX } from '../../server/memory.js';

const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : def; };
const MB = Math.min(40, Math.max(0.1, Number(opt('--mb', 2)) || 2));
const TARGET = Math.round(MB * 1024 * 1024);
const FACTS = Math.max(1, Math.floor(Number(opt('--facts', 300)) || 300));
const ABSENT = Math.max(2, Math.floor(Number(opt('--absent', 100)) || 100));
const SEED = Math.floor(Number(opt('--seed', 7)) || 7);
const KEEP = argv.includes('--keep');
const BUDGET = 2000; // 설정의 기본 넣는 양(memoryBudget)
const base = path.resolve(opt('--dir', os.tmpdir()));
if (!fs.existsSync(base)) fs.mkdirSync(base, { recursive: true }); // 드라이브의 뿌리 폴더(--dir 로 드라이브 자체를 준 경우)는 mkdir 이 EPERM 을 내니 있으면 건너뛴다
const work = fs.mkdtempSync(path.join(base, 'oc-memory-scale-'));

// 씨앗을 정한 난수(mulberry32)
let seedState = SEED >>> 0;
const rand = () => { seedState = (seedState + 0x6D2B79F5) >>> 0; let x = seedState; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(rand() * (b - a + 1));
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

const KO = ['배포', '서버', '결제', '화면', '버튼', '데이터베이스', '로그', '시험', '설정', '사용자', '권한', '파일', '폴더', '저장소', '브랜치', '커밋', '변경', '오류', '경고', '응답',
  '요청', '주소', '인증', '캐시', '색인', '검색', '목록', '문서', '회의', '일정', '마감', '고객', '주문', '상품', '재고', '가격', '할인', '배송', '알림', '메일', '예약', '회원', '가입',
  '로그인', '대시보드', '그래프', '보고서', '백업', '복구', '성능', '메모리', '디스크', '네트워크', '지연', '속도', '용량', '작업', '단계', '절차', '계획', '기준', '결과', '원인',
  '해결책', '대안', '비용', '예산', '계약', '고객사', '담당자', '팀장', '디자이너', '개발자', '기획서', '요구사항', '명세', '이슈', '버그', '기능', '번역', '문구', '글꼴', '색상',
  '아이콘', '레이아웃', '모바일', '데스크톱', '브라우저', '서비스', '모듈', '함수', '변수', '클래스', '패키지', '의존성', '빌드', '릴리스', '태그', '버전', '호환성', '스키마',
  '쿼리', '트랜잭션', '세션', '쿠키', '헤더', '본문', '형식', '인코딩', '압축', '암호화', '서명', '인증서', '도메인', '방화벽'];
const VERB = ['확인했어', '고쳤어', '바꿨어', '추가해야 해', '지웠어', '다시 돌려 봤어', '느려졌어', '빨라졌어', '깨졌어', '남겨 뒀어', '정리해 줘', '비교해 봤어', '검토해 줘',
  '미뤄 두자', '먼저 하자', '나중에 보자', '문제없어', '조금 이상해', '다시 봐야 해', '합의했어', '보류했어', '테스트했어', '기록해 뒀어', '줄였어', '늘렸어', '나눠 놨어', '합쳤어',
  '옮겼어', '잠갔어', '열어 뒀어'];
const EN = ['api', 'config', 'deploy', 'build', 'cache', 'index', 'query', 'schema', 'migration', 'endpoint', 'handler', 'router', 'worker', 'queue', 'retry', 'timeout', 'latency',
  'payload', 'session', 'cookie', 'header', 'bundle', 'release', 'hotfix', 'rollback', 'staging', 'production', 'docker', 'nginx', 'redis', 'postgres', 'webhook', 'cron', 'metric',
  'dashboard', 'alert', 'logger', 'parser', 'renderer', 'component', 'store', 'reducer', 'middleware', 'auth', 'checkout', 'invoice', 'cart', 'search', 'upload', 'thumbnail',
  'preview', 'sitemap', 'locale', 'fallback', 'feature_flag', 'canary', 'benchmark', 'profiler', 'snapshot', 'fixture', 'mock', 'lint', 'format', 'typecheck', 'compile', 'minify',
  'sourcemap', 'gateway', 'proxy', 'loadbalancer', 'replica', 'shard', 'partition', 'backup', 'restore', 'monitor', 'trace', 'span'];
const ko = () => pick(KO), en = () => pick(EN), verb = () => pick(VERB);
const SENT = [
  () => `${ko()}의 ${ko()} ${verb()}.`,
  () => `${en()} ${ko()}에서 ${ko()} 문제를 ${verb()}.`,
  () => `\`src/${en()}/${en()}.js\` 파일의 ${en()} 부분은 ${verb()}.`,
  () => `${ko()} ${int(2, 500)}건 중 ${int(1, 50)}건이 ${ko()} 때문에 ${verb()}.`,
  () => `${ko()}랑 ${ko()}는 ${en()} 기준으로 ${verb()}.`,
  () => `다음 주 ${ko()} 회의 전에 ${ko()} ${ko()}를 ${verb()}.`,
  () => `${en()}.${en()} 값을 ${int(1, 9999)}(으)로 두고 ${ko()} ${verb()}.`,
];
const para = (lo, hi) => Array.from({ length: int(lo, hi) }, () => pick(SENT)()).join(' ');

// 이름이 겹치지 않는 사실: 드문 음절 세 개로 된 이름과 영문·숫자 식별자. 없는 것을 묻는 질문은 넣지 않은 이름·식별자로
const SYL = ['뷔', '퀘', '쬐', '뮈', '큠', '튤', '퓌', '쀼', '꿰', '늬', '븨', '휼', '췌', '펩', '갹', '뎌', '쿄', '퓨', '쳬', '뵤', '죠', '쾨', '틔', '픠'];
const DAYS = ['월', '화', '수', '목', '금'];
const usedName = new Set(), usedCode = new Set();
const newName = () => { let n; do n = pick(SYL) + pick(SYL) + pick(SYL); while (usedName.has(n)); usedName.add(n); return n; };
const newCode = () => { let c; do c = `rp${Math.floor(rand() * 36 ** 5).toString(36).padStart(5, '0')}`; while (usedCode.has(c)); usedCode.add(c); return c; };
const facts = Array.from({ length: FACTS }, (_, k) => {
  const f = { k, name: newName(), code: newCode(), port: int(1024, 65000), day: pick(DAYS), hour: int(7, 22), id: `fact-${k}`, g: -1, planted: false };
  f.text = `${f.name} 프로젝트의 관리 포트는 ${f.port}번이고 저장소 이름은 ${f.code} 이야. 배포 창은 매주 ${f.day}요일 ${f.hour}시로 정했어.`;
  f.qs = [`${f.name} 프로젝트 관리 포트가 몇 번이었지?`, `${f.code} 저장소는 어느 프로젝트 거였지?`, `${f.name} 배포 창은 무슨 요일이야?`];
  return f;
});
// 없는 것: 절반은 심은 사실과 같은 틀로(넣지 않은 이름·식별자 + "프로젝트 관리 포트"처럼 심은 사실 300개에 다 있는 말), 절반은 다른 틀로 묻는다
const absentSame = Array.from({ length: Math.ceil(ABSENT / 2) }, (_, k) => (k % 2 ? `${newCode()} 저장소는 어느 프로젝트 거였지?` : `${newName()} 프로젝트 관리 포트가 몇 번이었지?`));
const absentOther = Array.from({ length: Math.floor(ABSENT / 2) }, (_, k) => (k % 2 ? `${newCode()} 빌드는 몇 분 걸렸지?` : `${newName()} 담당자 연락처가 뭐였지?`));
const absent = [...absentSame, ...absentOther];
const common = Array.from({ length: 100 }, () => `${ko()} ${ko()} ${en()} 어떻게 했었지?`);

const ms = (x) => `${x.toFixed(1)}ms`;
const mib = (b) => `${(b / 1048576).toFixed(1)}MiB`;
const rss = () => process.memoryUsage().rss;
const pct = (arr, p) => { const a = [...arr].sort((x, y) => x - y); return a.length ? a[Math.max(0, Math.ceil(p * a.length) - 1)] : 0; };
const stat = (arr) => `p50 ${ms(pct(arr, 0.5))} · p95 ${ms(pct(arr, 0.95))} · 최대 ${ms(Math.max(0, ...arr))}`;
const reads = (arr) => `조각 읽기 p50 ${pct(arr, 0.5)} · p95 ${pct(arr, 0.95)} · 최대 ${Math.max(0, ...arr)}번`;
const out = (s) => console.log(s);
const took = (t) => `${((performance.now() - t) / 1000).toFixed(1)}초`;

const mem = new ProjectMemory(work);
async function searches(list, m = mem) {
  const times = [], chars = [], read = [];
  let first = 0, within = 0, empty = 0;
  for (const it of list) {
    const t0 = performance.now();
    const r = await m.search(it.q, { budget: BUDGET });
    times.push(performance.now() - t0);
    chars.push(r.chars);
    read.push(r.read);
    if (!r.hits.length) empty++;
    if (it.want && r.hits[0]?.messageId === it.want) first++;
    if (it.want && r.hits.some((h) => h.messageId === it.want)) within++;
  }
  return { times, chars, read, first, within, empty };
}
const factQs = (fs_, kinds = [0, 1, 2]) => fs_.flatMap((f) => kinds.map((i) => ({ q: f.qs[i], want: f.id, kind: i })));

out(`프로젝트 기억 규모 실측 · Node ${process.version} · ${process.platform} ${process.arch} · CPU ${os.cpus().length}개 · 씨앗 ${SEED}`);
out(`목표 글 양 ${mib(TARGET)}(UTF-8) · 심은 사실 ${FACTS}개 · 없는 것 질문 ${ABSENT}개 · 넣는 양 상한 ${BUDGET}자`);
const rss0 = rss();
const tAll = performance.now();
let bytes = 0, chars = 0, msgs = 0, users = 0, sessions = 0, left = 0, nextFact = 0, at = Date.UTC(2026, 0, 1);
let rss10 = 0, cp = null;
const sent = []; // 넣은 메시지의 [메시지 id, 세션 id](다시 넣기 확인에 쓴다)
const t0 = performance.now();
let lastShow = 0;
try {
  while (bytes < TARGET) {
    if (left <= 0) { sessions++; left = 2 * int(3, 15); }
    const sid = `bs-${sessions}`;
    const plant = nextFact < FACTS && bytes >= ((nextFact + 0.5) / FACTS) * TARGET;
    const user = plant || left % 2 === 0;
    let text;
    if (plant) { text = facts[nextFact].text; facts[nextFact].planted = true; }
    else text = user ? para(1, 6) : para(8, 40);
    const messageId = plant ? facts[nextFact].id : `bm-${msgs}`;
    if (plant) nextFact++;
    await mem.add(text, { sessionId: sid, messageId, agentId: user ? '' : 'ag-1', role: user ? 'user' : 'agent', provider: user ? '' : 'codex', at: (at += 60000), title: `세션 ${sessions}` });
    sent.push([messageId, sid]);
    bytes += Buffer.byteLength(text, 'utf8');
    chars += text.length;
    msgs++; left--; if (user) users++;
    if (bytes - lastShow >= TARGET / 10) { lastShow = bytes; out(`  넣는 중 ${Math.min(100, Math.round((bytes / TARGET) * 100))}% · ${((performance.now() - t0) / 1000).toFixed(1)}초`); }
    if (!cp && bytes >= TARGET * 0.1) {
      // 10% 시점: 그때까지 넣은 사실 + 없는 것 + 흔한 낱말 질문으로 검색 시간과 메모리를 잰다(넣기 시간에서는 뺀다)
      const tc = performance.now();
      await mem.flush();
      const r = await searches([...factQs(facts.filter((f) => f.planted)), ...absent.map((q) => ({ q })), ...common.map((q) => ({ q }))]);
      rss10 = rss();
      cp = { chunks: mem.stats().chunks, n: r.times.length, times: r.times, read: r.read, spent: performance.now() - tc };
    }
  }
  await mem.flush();
  const insertMs = performance.now() - t0 - (cp?.spent || 0);
  const st = mem.stats();
  out(`넣은 대화: 메시지 ${msgs.toLocaleString('en-US')}개(사용자 ${users.toLocaleString('en-US')} · 답 ${(msgs - users).toLocaleString('en-US')}) · 세션 ${sessions.toLocaleString('en-US')}개 · 글 ${chars.toLocaleString('en-US')}자 · ${mib(bytes)}(UTF-8) · 조각 ${st.chunks.toLocaleString('en-US')}개`);
  out(`넣기: ${(insertMs / 1000).toFixed(1)}초(메시지당 평균 ${ms(insertMs / msgs)} · 초당 ${mib(bytes / (insertMs / 1000))})`);
  const x = (b) => `넣은 글의 ${(b / bytes).toFixed(2)}배`;

  // 디스크 크기
  const size = (p) => { try { return fs.statSync(p).size; } catch { return 0; } };
  const segs = fs.readdirSync(work).filter((n) => /^chunks-\d+\.jsonl$/.test(n)).reduce((s, n) => s + size(path.join(work, n)), 0);
  const idx = fs.readdirSync(path.join(work, 'idx')).reduce((s, n) => s + size(path.join(work, 'idx', n)), 0);
  const loc = size(path.join(work, 'loc.bin'));
  out(`디스크: 원문 ${mib(segs)}(${x(segs)}) · 색인 ${mib(idx)}(${x(idx)}) · 위치표 ${mib(loc)}(${x(loc)}) · 합계 ${mib(segs + idx + loc)}(${x(segs + idx + loc)})`);
  if (cp) out(`검색(10% 시점, 조각 ${cp.chunks.toLocaleString('en-US')}개, ${cp.n}번): ${stat(cp.times)} · ${reads(cp.read)} · 메모리 ${mib(rss10)}`);

  // 끝: 심은 사실 세 가지 질문, 없는 것, 흔한 낱말 질문
  const planted = facts.filter((f) => f.planted);
  const tEnd = performance.now();
  const kinds = [];
  for (const i of [0, 1, 2]) kinds.push(await searches(factQs(planted, [i])));
  const ra = await searches(absent.map((q) => ({ q })));
  const rc = await searches(common.map((q) => ({ q })));
  const all = [...kinds.flatMap((r) => r.times), ...ra.times, ...rc.times];
  const rssEnd = rss();
  out(`검색(끝, ${all.length}번, ${took(tEnd)}): ${stat(all)} · 메모리 ${mib(rssEnd)}`);
  out(`  심은 사실 질문 ${stat(kinds.flatMap((r) => r.times))} · 없는 것 ${stat(ra.times)} · 흔한 낱말 질문 ${stat(rc.times)}`);
  out(`  ${reads([...kinds.flatMap((r) => r.read), ...ra.read, ...rc.read])}(심은 사실 질문 ${reads(kinds.flatMap((r) => r.read))} · 없는 것 ${reads(ra.read)} · 흔한 낱말 질문 ${reads(rc.read)})`);
  // 다시 연 직후(앱을 다시 켠 것처럼): 조각 글자 수 사본이 비어 있어 처음에는 읽어 봐야 길이를 안다. 같은 흔한 낱말 질문을 두 번 돌려 처음과 다시를 견준다
  const cold = new ProjectMemory(work);
  await cold.open();
  const c1 = await searches(common.map((q) => ({ q })), cold);
  const c2 = await searches(common.map((q) => ({ q })), cold);
  await cold.close().catch(() => {});
  out(`다시 연 직후 흔한 낱말 질문 ${common.length}번: 처음 ${stat(c1.times)} · ${reads(c1.read)} / 같은 질문 다시 ${stat(c2.times)} · ${reads(c2.read)}`);
  out(`심은 사실 ${planted.length}개를 첫째로 찾음: 이름+포트 ${kinds[0].first}/${planted.length} · 식별자 ${kinds[1].first}/${planted.length} · 이름+요일 ${kinds[2].first}/${planted.length} (돌려준 조각 안에는 ${kinds.reduce((s, r) => s + r.within, 0)}/${planted.length * 3})`);
  const emptySame = (await searches(absentSame.map((q) => ({ q })))).empty;
  out(`없는 것 ${absent.length}개 중 비움: ${ra.empty}/${absent.length} (심은 사실과 같은 틀 ${emptySame}/${absentSame.length} · 다른 틀 ${ra.empty - emptySame}/${absentOther.length})`);
  const factChars = kinds.flatMap((r) => r.chars);
  out(`실행에 넣는 조각 글자 수(상한 ${BUDGET}): 심은 사실 질문 최대 ${Math.max(...factChars)}자 · 없는 것 최대 ${Math.max(...ra.chars)}자 · 흔한 낱말 질문 최대 ${Math.max(...rc.chars)}자(평균 ${Math.round(rc.chars.reduce((s, x) => s + x, 0) / rc.chars.length)}자, 빈 답 ${rc.empty}/${common.length})`);

  // 지난 대화 넣기: 첫 훑기(knownKeys) 동안 이벤트 루프가 막힌 시간, 이미 든 메시지 다시 넣기(건너뛰어야 한다), 새 메시지(들어가야 한다)
  const h = monitorEventLoopDelay({ resolution: 5 });
  h.enable();
  const tk = performance.now();
  const nk = await mem.knownKeys();
  const keysMs = performance.now() - tk;
  h.disable();
  out(`지난 대화 넣기 첫 훑기(knownKeys): ${(keysMs / 1000).toFixed(2)}초 · 열쇠 ${nk.toLocaleString('en-US')}개 · 그동안 이벤트 루프가 가장 오래 막힌 시간 ${ms(h.max / 1e6)} · 메모리 ${mib(rss())}`);
  const before = mem.stats().chunks;
  const again = Array.from({ length: 1000 }, () => sent[int(0, sent.length - 1)]);
  const ta0 = performance.now();
  let skipped = 0;
  for (const [messageId, sessionId] of again) if ((await mem.add('같은 메시지를 다시 넣어 본다', { sessionId, messageId })) === 0) skipped++;
  const againMs = (performance.now() - ta0) / again.length;
  let fresh = 0;
  for (let i = 0; i < 100; i++) if ((await mem.add(para(1, 3), { sessionId: 'bs-new', messageId: `bm-new-${i}` })) > 0) fresh++;
  out(`다시 넣기: 이미 든 메시지 ${again.length}개 중 건너뜀 ${skipped}개(평균 ${ms(againMs)}) · 새 메시지 100개 중 들어감 ${fresh}개 · 조각 수 ${before.toLocaleString('en-US')} → ${mem.stats().chunks.toLocaleString('en-US')}`);

  // 낡음: 심은 사실 30개를 낡음으로 표시하면 실행 검색에서 빠지고, 화면 검색에는 표시와 함께 나온다
  const marked = planted.slice(0, 30);
  const tStale = performance.now();
  for (const f of marked) {
    const g = (await mem.search(f.qs[0], { budget: BUDGET, withStale: true })).hits.find((x) => x.messageId === f.id)?.g;
    if (Number.isInteger(g)) { await mem.markStale(g, true); f.g = g; }
  }
  let gone = 0, shown = 0;
  for (const f of marked) {
    if (!(await mem.search(f.qs[0], { budget: BUDGET })).hits.some((x) => x.messageId === f.id)) gone++;
    if ((await mem.search(f.qs[0], { budget: BUDGET, withStale: true })).hits.some((x) => x.messageId === f.id && x.stale)) shown++;
  }
  for (const f of marked) if (f.g >= 0) await mem.markStale(f.g, false);
  out(`낡음: 표시한 심은 사실 ${marked.length}개 중 실행 검색에서 빠짐 ${gone}/${marked.length} · 화면 검색에는 낡음 표시와 함께 ${shown}/${marked.length} (${took(tStale)})`);

  // 주제 메모: 상한(TOPIC_MAX)만큼 쓰고, 실행처럼 주제 메모 먼저 + 남은 양으로 조각을 찾는다
  const tied = planted.slice(0, 20);
  let topicChars = 0;
  const tTopic = performance.now();
  for (let i = 0; i < TOPIC_MAX; i++) {
    const f = tied[i];
    const title = f ? `${f.name} 프로젝트 정리` : `${ko()} ${ko()} 정리 ${i}`;
    const lead = f ? `${f.name} 프로젝트 관리 포트는 ${f.port}번으로 정리했어. ` : '';
    let body = lead;
    while (body.length < int(200, TOPIC_BODY_MAX - 100)) body += `${pick(SENT)()} `;
    body = body.slice(0, TOPIC_BODY_MAX).trim();
    topicChars += title.length + body.length;
    await mem.saveTopic({ title, body });
  }
  const topicWrite = took(tTopic);
  const qs = [...factQs(planted), ...absent.map((q) => ({ q })), ...common.map((q) => ({ q }))];
  const pickMs = [], recallMs = [];
  let withTopic = 0, maxTotal = 0, tiedFirst = 0, factIn = 0, factQ = 0;
  for (const it of qs) {
    const ta = performance.now();
    const tp = mem.pickTopics(it.q, { budget: BUDGET });
    pickMs.push(performance.now() - ta);
    const leftChars = BUDGET - tp.chars;
    const r = leftChars < 100 ? { hits: [], chars: 0 } : await mem.search(it.q, { budget: leftChars });
    recallMs.push(performance.now() - ta);
    if (tp.items.length) withTopic++;
    maxTotal = Math.max(maxTotal, tp.chars + r.chars);
    if (it.want) {
      // 그 사실이 실행에 들어갔는지: 대화 조각으로, 또는 그 사실을 정리한 주제 메모로(포트를 묻는 질문만 메모에 답이 있다)
      const f = facts[Number(it.want.slice(5))];
      factQ++;
      if (r.hits.some((h) => h.messageId === it.want) || (it.kind === 0 && tp.items.some((x) => x.title === `${f.name} 프로젝트 정리`))) factIn++;
    }
  }
  for (const f of tied) if (mem.pickTopics(f.qs[0], { budget: BUDGET }).items[0]?.title === `${f.name} 프로젝트 정리`) tiedFirst++;
  out(`주제 메모 ${TOPIC_MAX}개(제목+본문 ${topicChars.toLocaleString('en-US')}자, 쓰기 ${topicWrite}): 고르기 ${stat(pickMs)} · 고르기+조각 찾기 ${stat(recallMs)}`);
  out(`  주제 메모가 들어간 질문 ${withTopic}/${qs.length} · 사실을 정리한 메모가 맨 앞 ${tiedFirst}/${tied.length} · 심은 사실이 실행에 들어감 ${factIn}/${factQ} · 주제 메모 + 조각 합 최대 ${maxTotal}자(상한 ${BUDGET})`);
  out(`프로세스 메모리(rss): 시작 ${mib(rss0)} · 10% 시점 ${mib(rss10)} · 끝 ${mib(rss())} (heap ${mib(process.memoryUsage().heapUsed)}) · 전체 ${took(tAll)}`);
} finally {
  await mem.close().catch(() => {});
  if (KEEP) out(`기억 폴더를 남겼어: ${work}`);
  else { fs.rmSync(work, { recursive: true, force: true }); out(`기억 폴더를 지웠어: ${fs.existsSync(work) ? '못 지움 ' + work : '지움'}`); }
}
