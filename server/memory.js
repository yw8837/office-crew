// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 프로젝트 기억: 대화 원문을 잘게 쪼개 디스크에 쌓고, 요청과 관련된 조각만 정해진 양만큼 꺼낸다.
// - 원문 조각(chunks-*.jsonl)은 덧붙이기만 한다. 고치거나 지우지 않는다(요약으로 바꿔 치우지 않는다 = 잃지 않는다)
// - 색인(idx/)은 원문에서 언제든 다시 만들 수 있는 사본이다. 깨지면 rebuild() 한다
// - 찾을 때 AI를 부르지 않는다(추가 토큰 0). 꺼내는 양은 기억 크기와 상관없이 budget 글자까지다
// - 관련된 게 없으면 빈 결과를 준다(억지로 채우지 않는다)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { tr } from './i18n.js';

const fsp = fs.promises;
export const CHUNK_CHARS = 900; // 조각 하나의 최대 글자 수
const SEG_BYTES = 4 * 1024 * 1024; // 원문 파일 하나의 최대 크기
const SHARDS = 1024; // 색인 파일 수(낱말 해시로 나눈다)
const LOC_REC = 20; // 위치표 한 줄: 파일 번호 u32, 시작 u32, 길이 u32, 시각 f64
const FLUSH_CHUNKS = 64; // 색인을 이만큼 모아서 쓴다
const QUERY_TERMS = 40; // 한 번 찾을 때 쓰는 낱말 수 상한(읽는 색인 파일 수 상한)
const K1 = 1.2;
// 반복 실패 줄(결정 0030, failures.json): 줄 수 상한(넘으면 마지막으로 본 때가 오래된 것부터 버린다. 줄 길이 상한과 합쳐 파일 크기 상한),
// 한 줄의 글자 상한, 한 줄에 적어 두는 목표 id 수 상한(오래된 것부터 버린다)
export const FAIL_KEEP = 100;
export const FAIL_LINE_MAX = 160;
export const FAIL_GOALS = 10;
// 주제 메모(topics.json): 기억 폴더 하나에 둘 수 있는 수, 제목·본문 글자 상한(본문 상한 = 설정 "실행마다 넣는 기억의 최대 글자 수" 기본값이라, 기본 설정에서 메모 하나가 통째로 들어간다)
export const TOPIC_MAX = 200;
export const TOPIC_TITLE_MAX = 80;
export const TOPIC_BODY_MAX = 2000;

const fail = (status, message) => Object.assign(new Error(message), { status });

// 글에 섞인 흔한 토큰 모양은 저장 전에 가린다(모든 비밀을 잡지는 못한다). 반복 실패 줄과 실행 기록 내보내기도 이 함수로 가린다(결정 0030).
// JWT(eyJ…): 앞이 줄 처음·빈칸 같은 글자(붙임표 몇 개는 괜찮다)면 머리 길이에 제한이 없고, "글자-eyJ"처럼 [\w-] 줄 한가운데서 시작하면 머리를 1024자까지만 본다.
// 그렇게 묶지 않으면 "eyJ-eyJ-…" 같은 긴 줄에서 자리마다 줄 끝까지 다시 읽어 길이의 제곱만큼 느려진다
export const redact = (s) => String(s).replace(/\b(?:sk-[\w-]{8,}|gh[pousr]_\w{8,}|github_pat_\w{8,}|xox[abprs]-[\w-]{8,}|AKIA[0-9A-Z]{12,}|eyJ(?:(?<=(?:^|[^\w-])-*eyJ)[\w-]{10,}|[\w-]{10,1024})\.[\w.-]+)\b/g, '•••')
  // 주소의 ?…token…=값: 이름 줄([\w-])은 한 번에 잡는다(앞보기 + 되짚기). 낱말이 여러 번 든 긴 이름에서 자리마다 끝까지 다시 읽지 않게
  .replace(/([?&](?=[\w-]*?(?:token|key|secret|auth|password))(?=([\w-]*))\2=)[^\s&]+/gi, '$1•••');

const CJK = /[぀-ヿ㐀-鿿가-힣]/;

// 낱말 나누기: 영문·숫자는 낱말 단위, 한글·한자·가나는 두 글자씩(형태소 분석기 없이 조사·어미에 덜 흔들리게)
export function tokenize(text) {
  const out = [];
  const s = String(text || '').toLowerCase();
  let word = '', run = '';
  const endWord = () => { if (word.length >= 2 && word.length <= 40) out.push(word); word = ''; };
  const endRun = () => {
    if (run.length === 1) out.push(run);
    for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2));
    run = '';
  };
  for (const ch of s) {
    if (/[a-z0-9_]/.test(ch)) { endRun(); word += ch; } else if (CJK.test(ch)) { endWord(); run += ch; } else { endWord(); endRun(); }
  }
  endWord(); endRun();
  return out;
}

// 찾을 때만 쓰는 낱말 고르기(저장·색인은 tokenize 그대로).
// 질문에는 조사·어미·물음말 같은 꾸밈말이 섞인다("포트가 몇 번이었지"). 기억이 작을 땐 이런 말이 기억에 한 번도 안 나와
// 가장 무거운 낱말로 계산되고, 정작 핵심 낱말을 다 맞힌 조각이 관련 없다고 밀려난다. 그래서 질문 쪽에서 걸러 낸다.
const JOSA1 = new Set('가이은는을를에의로도와과만야'.split(''));
const JOSA2 = new Set(['에서', '으로', '에게', '까지', '부터', '이다', '이야', '이고', '이랑', '하고', '처럼', '보다', '한테', '라고', '이라']);
const STOP = new Set(['이었', '었지', '였지', '했지', '인지', '는지', '어떻', '떻게', '하는', '하고', '해서', '해줘', '알려', '려줘', '뭐였', '무엇', '이야', '거야', '그리', '리고',
  '지만', '니다', '습니', '합니', '있다', '있어', '없어', '없다', '이다', '입니', '에서', '으로', '한다', '했다', '된다', '됐다', '같은', '같이', '대해', '대한', '어디', '언제', '누가', '얼마',
  '몇', '뭐', '왜', '좀', '그', '이', '저', '것', '수', '때', '번이', '뭐야', '뭐지', '줘요', '세요', '주세', '어요', '아요', '는데', '은데', '인데', '라고', '다고', '냐고',
  'the', 'is', 'are', 'was', 'were', 'what', 'when', 'where', 'who', 'how', 'why', 'which', 'do', 'does', 'did', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'it', 'this', 'that',
  'with', 'about', 'me', 'my', 'we', 'our', 'you', 'please', 'tell', 'can', 'could', 'be', 'an', 'at', 'as', 'by', 'from', 'has', 'have', 'had', 'again']);
export function queryTerms(text) {
  // 어절 끝의 조사를 떼고 나눈다: "포트가" → 포트, "서버에서" → 서버
  const trimmed = String(text || '').replace(/[぀-ヿ㐀-鿿가-힣]+/g, (run) => {
    if (run.length >= 4 && JOSA2.has(run.slice(-2))) return run.slice(0, -2);
    if (run.length >= 3 && JOSA1.has(run.slice(-1))) return run.slice(0, -1);
    return run;
  });
  return [...new Set(tokenize(trimmed).filter((w) => !STOP.has(w)))];
}

// 긴 글을 조각으로: 문단·줄 경계를 먼저 쓰고, 그래도 길면 글자 수로 자른다
export function split(text, max = CHUNK_CHARS) {
  const parts = [];
  let cur = '';
  const push = () => { if (cur.trim()) parts.push(cur.trim()); cur = ''; };
  for (const line of String(text || '').split(/\n/)) {
    if (cur.length + line.length + 1 > max) push();
    if (line.length > max) { for (let i = 0; i < line.length; i += max) parts.push(line.slice(i, i + max)); continue; }
    cur += (cur ? '\n' : '') + line;
  }
  push();
  return parts;
}

const shardOf = (term) => crypto.createHash('md5').update(term).digest().readUInt16BE(0) % SHARDS;
const shardName = (n) => `${n.toString(36).padStart(3, '0')}.idx`;
const segName = (n) => `chunks-${String(n).padStart(6, '0')}.jsonl`;

// 작업 폴더 하나의 기억
export class ProjectMemory {
  // clean: 넣기 전에 글을 가리는 함수(앱은 내보내기 수준 가리기를 준다: server/index.js 의 memory.clean). 없으면 redact
  constructor(dir, { clean = null } = {}) {
    this.dir = dir;
    this.clean = clean;
    // 조각 글자 수 사본(0 = 모름). 검색이 넣는 양에 안 맞는 조각을 읽기 전에 건너뛰는 데 쓴다. 이 프로세스에서 넣거나 읽은 조각만 안다
    this.lens = new Uint32Array(1024);
    this.idxDir = path.join(dir, 'idx');
    this.meta = { chunks: 0, indexed: 0, seg: 0, segBytes: 0, chars: 0 };
    this.pending = new Map(); // 색인 파일 번호 → 덧붙일 줄들
    this.pendingChunks = 0;
    this.queue = Promise.resolve();
    this.opened = false;
    // 검색에서 뺀 메시지 id(사용자가 완주 보고를 기억에서 뺐을 때, 결정 0025). 원문 조각은 지우지 않고 찾을 때만 건너뛴다(hidden.json)
    this.hidden = new Set();
    // 사용자가 "낡음"으로 표시한 조각 번호(stale.json, 결정 0004 개정). 원문은 그대로 두고, 실행에 넣는 검색에서만 뺀다(화면 검색에는 표시와 함께 나온다)
    this.stale = new Set();
    // 주제 메모(topics.json): 사용자가 직접 쓰고 고치는 글. null 이면 파일을 읽지 못함(다음에 다시 읽고, 그동안 덮어쓰지 않는다)
    this.topics = [];
    // 넣어 둔 메시지의 열쇠(세션 id + 메시지 id). 지난 대화 넣기가 처음 부를 때 원문을 한 번 훑어 만들고(knownKeys), 그 뒤로는 add 가 더하고 같은 열쇠는 다시 넣지 않는다
    this.keys = null;
  }

  // 여는 일은 한 번만 돈다: 여는 중에 또 부르면(처음 쓰는 기억에 요청 둘이 동시에 오면) 같은 열기를 기다린다.
  // 두 열기가 겹치면 늦게 끝나는 쪽이 그사이 덧붙인 조각의 meta(조각 수·다음 자리)를 파일 크기로 덮어써 위치표가 어긋난다
  open() {
    if (this.opened) return Promise.resolve(this);
    this.opening ||= this.#open().finally(() => { this.opening = null; });
    return this.opening;
  }

  async #open() {
    await fsp.mkdir(this.idxDir, { recursive: true });
    try { this.meta = { ...this.meta, ...JSON.parse(await fsp.readFile(path.join(this.dir, 'meta.json'), 'utf8')) }; } catch { /* 처음 */ }
    // 위치표가 원문의 기준이다: meta 가 낡았으면(쓰다가 꺼짐) 위치표 크기로 맞춘다. 한 줄(20바이트)을 다 못 쓰고 꺼졌으면 그 반쪽 줄을 잘라 낸다
    // (두면 다음 줄들이 20의 배수가 아닌 자리에 붙어 위치가 어긋난다). 위치표가 없으면 빈 기억이고, 다른 이유로 못 읽으면 열지 않는다(빈 기억으로 보고 쓰면 위치가 어긋난다)
    const locFile = path.join(this.dir, 'loc.bin');
    let size = 0;
    try { size = (await fsp.stat(locFile)).size; } catch (e) { if (e.code !== 'ENOENT') throw fail(500, tr('기억의 위치표를 읽지 못했어({code}).', { code: String(e.code || 'EIO').slice(0, 20) })); }
    if (size % LOC_REC) {
      try { await fsp.truncate(locFile, size - (size % LOC_REC)); } catch (e) { throw fail(500, tr('기억의 위치표를 읽지 못했어({code}).', { code: String(e.code || 'EIO').slice(0, 20) })); }
    }
    this.meta.chunks = Math.floor(size / LOC_REC);
    this.meta.indexed = Math.min(this.meta.indexed, this.meta.chunks);
    await this.#readHidden();
    await this.#readStale();
    await this.#readTopics();
    // 다음에 덧붙일 자리도 실제 파일에서 다시 읽는다(낡은 meta 로 계산하면 조각 위치가 어긋난다)
    this.meta.seg = this.meta.chunks ? (await this.#loc(this.meta.chunks - 1)).seg : 0;
    try { this.meta.segBytes = (await fsp.stat(path.join(this.dir, segName(this.meta.seg)))).size; } catch { this.meta.segBytes = 0; }
    this.opened = true;
    if (this.meta.indexed < this.meta.chunks) await this.#reindexFrom(this.meta.indexed);
    return this;
  }

  // 검색에서 뺀 메시지 id 읽기(hidden.json). 없으면 뺀 것 없음. 깨졌으면(JSON 이 아니거나 목록이 아님) 덮어쓰지 않게 hidden.json.bad 로 옮겨 두고
  // 빈 목록으로 새로 시작하며 hiddenBad 를 세운다(기억 화면과 넣기·빼기 응답이 알린다. 전에 뺀 보고가 검색에 다시 나올 수 있다)
  async #readHidden() {
    const file = path.join(this.dir, 'hidden.json');
    let raw;
    try { raw = await fsp.readFile(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') this.hiddenBad = true; return; }
    let list = null;
    try { list = JSON.parse(raw); } catch { /* 깨짐 */ }
    if (Array.isArray(list)) { this.hidden = new Set(list.filter((x) => typeof x === 'string')); return; }
    this.hiddenBad = true;
    const bad = path.join(this.dir, 'hidden.json.bad');
    let to = bad;
    try { await fsp.access(bad); to = path.join(this.dir, `hidden.json.${Date.now()}.bad`); } catch { /* 처음 깨짐 */ }
    try { await fsp.rename(file, to); } catch { await fsp.copyFile(file, to).catch(() => {}); } // 옮기지 못하면 사본이라도 남긴다(다음 쓰기가 원래 파일을 덮어쓴다)
  }

  // 깨진 파일(낡음 표시·주제 메모)을 덮어쓰지 않게 <이름>.bad 로 옮긴다(있으면 시각 붙은 이름). hidden.json 과 같은 방식.
  // copy: 옮기지 않고 사본만 남긴다(읽을 수 있는 항목은 그대로 쓰면서 원래 파일을 남길 때). 같은 글의 사본이 이미 <이름>.bad 에 있으면 또 만들지 않는다
  async #setAside(name, raw = null) {
    const file = path.join(this.dir, name);
    let to = path.join(this.dir, `${name}.bad`);
    try {
      const prev = await fsp.readFile(to, 'utf8');
      if (raw != null && prev === raw) return;
      to = path.join(this.dir, `${name}.${Date.now()}.bad`);
    } catch { /* 처음 깨짐 */ }
    if (raw != null) { await fsp.writeFile(to, raw).catch(() => {}); return; }
    try { await fsp.rename(file, to); } catch { await fsp.copyFile(file, to).catch(() => {}); }
  }

  // 임시 파일에 쓰고 이름을 바꾼다(쓰다가 꺼져도 앞 파일이 남게). 윈도우에서 백신·인덱서가 잠깐 잡고 있으면 이름 바꾸기가 실패할 수 있어
  // 조금 쉬며 다시 해 보고, 그래도 안 되면 복사한다(store.js writeAtomic 과 같은 방식). 실패하면 오류 글에 경로 없이 파일 이름과 코드만 싣는다
  async #writeAtomic(name, text) {
    const file = path.join(this.dir, name);
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      await fsp.mkdir(this.dir, { recursive: true });
      await fsp.writeFile(tmp, text);
      for (let i = 0; ; i++) {
        try { await fsp.rename(tmp, file); return; } catch (e) {
          if (i >= 5) { await fsp.copyFile(tmp, file); await fsp.rm(tmp, { force: true }); return; }
          await new Promise((r) => setTimeout(r, 30));
        }
      }
    } catch (e) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw fail(500, tr('{name} 파일을 쓰지 못했어({code}). 잠시 뒤 다시 해 줘.', { name, code: String(e?.code || 'EIO').slice(0, 20) }));
    }
  }

  // 조각 글자 수 사본에 적는다(모자라면 늘린다)
  #setLen(g, n) {
    if (g >= this.lens.length) { const b = new Uint32Array(Math.max(g + 1, this.lens.length * 2)); b.set(this.lens); this.lens = b; }
    this.lens[g] = n;
  }

  // 낡음 표시 읽기(stale.json: 조각 번호 목록). 없으면 표시 없음. 깨졌으면 stale.json.bad 로 옮기고 빈 목록으로 새로 시작하며 staleBad 를 세운다
  async #readStale() {
    let raw;
    try { raw = await fsp.readFile(path.join(this.dir, 'stale.json'), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') this.staleBad = true; return; }
    let list = null;
    try { list = JSON.parse(raw); } catch { /* 깨짐 */ }
    if (Array.isArray(list)) { this.stale = new Set(list.filter((g) => Number.isInteger(g) && g >= 0)); return; }
    this.staleBad = true;
    await this.#setAside('stale.json');
  }

  // 주제 메모 읽기(topics.json: { version: 1, items: [{ id, title, body, localOnly, localLock?, attached, createdAt, updatedAt }] }).
  // localLock: 내 PC 모델과 나눈 조각을 붙인 메모(localOnly 를 끌 수 없다). 있으면 localOnly 도 켠 것으로 읽는다.
  // 없으면 빈 목록. 파일 없음이 아닌 읽기 오류면 null(붙잡지 않고 다음에 다시 읽는다. 그동안 쓰지 않는다). 깨졌으면 topics.json.bad 로 옮기고 빈 목록으로 새로 시작하며 topicsBad 를 세운다.
  // 모양이 틀린 항목·글자 상한을 넘은 항목·200개를 넘은 항목이 있으면 원래 파일을 topics.json.bad 로 복사해 두고(조용히 버리지 않는다) 나머지만 읽으며 topicsPart 에 그 수를 적는다
  async #readTopics() {
    let raw;
    try { raw = await fsp.readFile(path.join(this.dir, 'topics.json'), 'utf8'); } catch (e) { this.topics = e.code === 'ENOENT' ? [] : null; return; }
    let data = null;
    try { data = JSON.parse(raw); } catch { /* 깨짐 */ }
    if (data && typeof data === 'object' && Array.isArray(data.items)) {
      const ok = data.items.filter((x) => x && typeof x.id === 'string' && /^tp-[0-9a-f]{12}$/.test(x.id) && typeof x.title === 'string' && typeof x.body === 'string'
        && x.title.trim() && x.title.length <= TOPIC_TITLE_MAX && x.body.trim() && x.body.length <= TOPIC_BODY_MAX).slice(0, TOPIC_MAX);
      this.topics = ok.map((x) => ({
        id: x.id, title: x.title, body: x.body, localOnly: x.localOnly === true || x.localLock === true, ...(x.localLock === true ? { localLock: true } : {}),
        attached: Math.max(0, Math.round(Number(x.attached)) || 0), createdAt: Number(x.createdAt) || 0, updatedAt: Number(x.updatedAt) || 0,
      }));
      const dropped = data.items.length - ok.length;
      this.topicsPart = dropped > 0 ? dropped : 0;
      if (dropped > 0) await this.#setAside('topics.json', raw);
      return;
    }
    this.topicsBad = true;
    this.topics = [];
    await this.#setAside('topics.json');
  }

  // 한 번에 하나씩(파일을 덧붙이는 순서가 섞이지 않게)
  #serial(fn) { const p = this.queue.then(fn, fn); this.queue = p.catch(() => {}); return p; }

  // 메시지 하나를 기억에 넣는다. src = { sessionId, messageId, agentId, role, provider, at, title }
  // 넣어 둔 메시지 열쇠를 만든 뒤(knownKeys)에는 같은 세션·메시지를 두 번 넣지 않는다(0 을 돌려준다).
  // 글과 출처의 세션 제목은 넣기 전에 가린다: clean(앱은 내보내기 수준: 설정의 비밀 값·토큰 모양·메일·Bearer·이름_KEY=값)이 있으면 그것, 없으면 토큰 모양만(redact)
  add(text, src = {}) {
    return this.#serial(async () => {
      await this.open();
      const key = src.messageId ? `${src.sessionId || ''}\n${src.messageId}` : '';
      if (key && this.keys?.has(key)) return 0;
      const mask = (v) => (this.clean ? this.clean(String(v ?? '')) : redact(v));
      const pieces = split(mask(text));
      const title = src.title ? mask(src.title) : ''; // 출처 줄의 세션 제목도 같은 가리기(실행의 기억 머리에 나간다)
      for (let i = 0; i < pieces.length; i++) await this.#append(pieces[i], { ...src, title, part: i, parts: pieces.length });
      if (key && pieces.length) this.keys?.add(key);
      if (this.pendingChunks >= FLUSH_CHUNKS) await this.#flush();
      return pieces.length;
    });
  }

  async #append(text, src) {
    const g = this.meta.chunks;
    const line = `${JSON.stringify({ g, s: src.sessionId || '', m: src.messageId || '', a: src.agentId || '', r: src.role || '', p: src.provider || '', t: src.at || Date.now(), n: src.title || '', i: src.part || 0, k: src.parts || 1, x: text })}\n`;
    const bytes = Buffer.from(line, 'utf8');
    if (this.meta.segBytes && this.meta.segBytes + bytes.length > SEG_BYTES) { this.meta.seg++; this.meta.segBytes = 0; }
    await fsp.appendFile(path.join(this.dir, segName(this.meta.seg)), bytes);
    const rec = Buffer.alloc(LOC_REC);
    rec.writeUInt32LE(this.meta.seg, 0); rec.writeUInt32LE(this.meta.segBytes, 4); rec.writeUInt32LE(bytes.length, 8); rec.writeDoubleLE(src.at || Date.now(), 12);
    await fsp.appendFile(path.join(this.dir, 'loc.bin'), rec);
    this.meta.segBytes += bytes.length;
    this.meta.chunks++;
    this.meta.chars += text.length;
    this.#setLen(g, text.length);
    this.#post(g, text);
  }

  // 조각의 낱말을 색인 대기열에 올린다
  #post(g, text) {
    const tf = new Map();
    for (const term of tokenize(text)) tf.set(term, (tf.get(term) || 0) + 1);
    for (const [term, n] of tf) {
      const sh = shardOf(term);
      let lines = this.pending.get(sh);
      if (!lines) this.pending.set(sh, lines = []);
      lines.push(`${term}\t${g.toString(36)}:${n}\n`);
    }
    this.pendingChunks++;
  }

  async #flush() {
    if (!this.pendingChunks) return;
    const batch = [...this.pending];
    const upto = this.meta.chunks;
    this.pending = new Map();
    this.pendingChunks = 0;
    for (const [sh, lines] of batch) await fsp.appendFile(path.join(this.idxDir, shardName(sh)), lines.join(''));
    this.meta.indexed = upto;
    await this.#saveMeta();
  }

  async #saveMeta() {
    const tmp = path.join(this.dir, `meta.json.${process.pid}.tmp`);
    await fsp.writeFile(tmp, JSON.stringify(this.meta));
    await fsp.rename(tmp, path.join(this.dir, 'meta.json'));
  }

  // 메시지 하나의 조각을 검색에서 빼거나(on) 다시 넣는다(off). 원문·색인은 그대로 두고 hidden.json 에 id 만 적는다(결정 0025)
  hide(messageId, on = true) {
    return this.#serial(async () => {
      await this.open();
      if (on) this.hidden.add(String(messageId)); else this.hidden.delete(String(messageId));
      const tmp = path.join(this.dir, `hidden.json.${process.pid}.tmp`);
      await fsp.writeFile(tmp, JSON.stringify([...this.hidden]));
      await fsp.rename(tmp, path.join(this.dir, 'hidden.json'));
    });
  }

  // ── 낡음 표시(결정 0004 개정): stale.json ──
  // 조각 하나를 낡음으로 표시하거나(on) 푼다(off). 원문·색인은 그대로 두고 조각 번호만 적는다. 없는 조각 번호면 404 → { stale: 표시한 조각 수 }
  markStale(g, on = true) {
    return this.#serial(async () => {
      await this.open();
      if (!Number.isInteger(g) || g < 0 || g >= this.meta.chunks) throw fail(404, tr('그 조각이 없어.'));
      // 사본을 바꿔 쓰고, 쓴 뒤에 바꿔 끼운다(못 쓰면 메모리의 표시도 그대로)
      const next = new Set(this.stale);
      if (on) next.add(g); else next.delete(g);
      await this.#writeAtomic('stale.json', JSON.stringify([...next].sort((a, b) => a - b)));
      this.stale = next;
      return { stale: this.stale.size };
    });
  }

  // 낡음으로 표시한 조각들(최근 조각 먼저, limit 개까지) → { hits: [조각], total }. 검색에서 뺀 보고(hidden.json)의 조각은 검색처럼 뺀다
  async staleList(limit = 200) {
    await this.open();
    await this.queue;
    const ids = [...this.stale].filter((g) => g < this.meta.chunks).sort((a, b) => b - a);
    const hits = [];
    for (const g of ids) { const c = await this.chunk(g); if (c && !this.hidden.has(c.messageId)) hits.push({ ...c, stale: true }); }
    return { hits: hits.slice(0, limit), total: hits.length };
  }

  // 넣어 둔 메시지 열쇠를 원문에서 한 번 훑어 만든다(지난 대화 넣기의 중복 막기). 위치표에 있는 조각만 센다(쓰다가 꺼져 위치표에 못 든 줄은 찾을 수 없으니 넣은 것으로 치지 않는다).
  // 여러 조각으로 나뉜 메시지는 조각이 다 있을 때만 넣은 것으로 친다(중간에 꺼져 앞 조각만 든 메시지는 다시 넣는다. 앞 조각이 한 번 더 들어가지만 잃지는 않는다).
  // 원문 파일 하나(4MB)씩 읽고 그때마다 쉬어서 서버를 붙잡지 않는다. 그동안 이 기억의 쓰기·검색은 기다린다(처음 한 번). 읽은 조각의 글자 수도 사본에 적는다
  knownKeys() {
    return this.#serial(async () => {
      await this.open();
      if (this.keys) return this.keys.size;
      const keys = new Set();
      const parts = new Map(); // 열쇠 → { k: 조각 수, seen: 본 조각 번호 }
      let loc = Buffer.alloc(0);
      try { loc = await fsp.readFile(path.join(this.dir, 'loc.bin')); } catch { /* 빈 기억 */ }
      const n = Math.min(this.meta.chunks, Math.floor(loc.length / LOC_REC));
      const bySeg = new Map();
      for (let g = 0; g < n; g++) {
        const seg = loc.readUInt32LE(g * LOC_REC);
        let list = bySeg.get(seg);
        if (!list) bySeg.set(seg, list = []);
        list.push(g);
      }
      for (const [seg, list] of bySeg) {
        let buf;
        try { buf = await fsp.readFile(path.join(this.dir, segName(seg))); } catch { continue; }
        for (const g of list) {
          const off = loc.readUInt32LE(g * LOC_REC + 4), len = loc.readUInt32LE(g * LOC_REC + 8);
          let o;
          try { o = JSON.parse(buf.toString('utf8', off, off + len)); } catch { continue; } // 깨진 줄은 건너뛴다
          if (typeof o.x === 'string') this.#setLen(g, o.x.length);
          if (!o.m) continue;
          const key = `${o.s || ''}\n${o.m}`;
          let p = parts.get(key);
          if (!p) parts.set(key, (p = { k: Math.max(1, Number(o.k) || 1), seen: new Set() }));
          p.seen.add(Number(o.i) || 0);
        }
        await new Promise((r) => setImmediate(r));
      }
      for (const [key, p] of parts) if (p.seen.size >= p.k) keys.add(key);
      this.keys = keys;
      return keys.size;
    });
  }

  // ── 주제 메모(결정 0004 개정): topics.json ──
  // 사용자가 직접 쓰고 고치는 글(제목 + 본문). 실행에 넣을 때는 요청과 낱말이 겹치는 메모가 대화 조각보다 먼저 들어간다(pickTopics).
  // 글 다듬기(보이지 않는 글자 빼기)는 부르는 쪽(server/index.js)이 한다. 주입 무늬 검사는 부르는 쪽이 준 guard 로 같은 한 줄 서기 안에서 한다(검사한 뒤 저장 전에 메모가 바뀌지 않게).
  // 여기서는 상한, 토큰 모양 가리기(redact), 내 PC 모델 잠금(localLock). 메모리의 목록은 사본을 바꿔 쓰고, 쓴 뒤에 바꿔 끼운다(못 쓰면 그대로)
  async #topicsReady() {
    if (!this.topics) await this.#readTopics();
    if (!this.topics) throw fail(409, tr('주제 메모 파일을 지금 읽지 못했어(다른 프로그램이 쥐고 있을 수 있어). 파일은 그대로 두었어. 잠시 뒤 다시 해 줘.'));
    return this.topics;
  }

  #topicsView() {
    return { items: (this.topics || []).map((x) => ({ ...x })), ...(this.topicsBad ? { bad: true } : {}), ...(this.topicsPart ? { part: this.topicsPart } : {}), ...(this.topics ? {} : { unread: true }) };
  }

  async #writeTopics(items) {
    await this.#writeAtomic('topics.json', JSON.stringify({ version: 1, items }));
    this.topics = items;
  }

  // 주제 메모 목록 → { items, bad?(깨져서 .bad 로 옮김), part?(읽지 못한 항목 수. 원래 파일은 .bad 에 복사), unread?(읽지 못함) }
  topicList() { return this.#serial(async () => { await this.open(); if (!this.topics) await this.#readTopics(); return this.#topicsView(); }); }

  // 새로 쓰기(id 없음)·고치기(id). 제목·본문은 다듬은 글. 상한을 넘거나 비었으면 400, 없는 id 면 404,
  // 내 PC 모델과 나눈 조각을 붙인 메모(localLock)의 "내 PC 모델에게만"을 끄려 하면 409.
  // guard(제목, 본문) → 거절할 까닭(빈 글이면 통과): 조각을 붙인 메모(attached > 0)를 고칠 때만 부른다 → { item, ...목록 }
  saveTopic({ id = null, title, body, localOnly, guard = null } = {}) {
    return this.#serial(async () => {
      await this.open();
      const items = await this.#topicsReady();
      const tt = redact(String(title ?? '').replace(/\s+/g, ' ').trim());
      const bd = redact(String(body ?? '').trim());
      if (!tt || tt.length > TOPIC_TITLE_MAX) throw fail(400, tr('주제 메모 제목은 1~{max}자야.', { max: TOPIC_TITLE_MAX }));
      if (!bd || bd.length > TOPIC_BODY_MAX) throw fail(400, tr('주제 메모 본문은 1~{max}자야.', { max: TOPIC_BODY_MAX }));
      const now = Date.now();
      let item, next;
      if (id) {
        const cur = items.find((x) => x.id === id);
        if (!cur) throw fail(404, tr('그 주제 메모가 없어.'));
        if (cur.localLock && localOnly === false) throw fail(409, tr('내 PC 모델과 나눈 대화 조각을 붙인 메모라 "내 PC 모델에게만"을 끌 수 없어. 클라우드 AI에게도 줄 내용이면 새 주제 메모에 직접 써 줘.'));
        if (cur.attached > 0 && guard) { const why = guard(tt, bd); if (why) throw fail(400, why); }
        item = { ...cur, title: tt, body: bd, ...(localOnly !== undefined ? { localOnly: localOnly === true || !!cur.localLock } : {}), updatedAt: now };
        next = items.map((x) => (x.id === id ? item : x));
      } else {
        if (items.length >= TOPIC_MAX) throw fail(400, tr('주제 메모는 폴더마다 {max}개까지야.', { max: TOPIC_MAX }));
        item = { id: `tp-${crypto.randomBytes(6).toString('hex')}`, title: tt, body: bd, localOnly: localOnly === true, attached: 0, createdAt: now, updatedAt: now };
        next = [...items, item];
      }
      await this.#writeTopics(next);
      return { item: { ...item }, ...this.#topicsView() };
    });
  }

  // 기억 조각의 글을 주제 메모 끝에 붙인다(id 가 없으면 title 로 새 메모). 내 PC 모델과 나눈 조각이면 그 메모를 "내 PC 모델에게만"으로 잠근다(localLock, 결정 0007).
  // 붙인 횟수(attached)를 세어 둔다: 그런 메모는 실행에 "대화 조각을 옮겨 담음"으로 들어가고, 고칠 때도 guard 를 거친다.
  // guard(제목, 합친 본문) → 거절할 까닭: 붙일 조각만이 아니라 붙인 뒤의 본문 전체를 본다(앞 본문 끝과 조각 첫머리가 이어져 무늬가 되는 경우). 본문 상한을 넘으면 400
  appendTopic({ id = null, title = '', text, local = false, guard = null } = {}) {
    return this.#serial(async () => {
      await this.open();
      const items = await this.#topicsReady();
      const add = (this.clean ? this.clean(String(text ?? '')) : redact(String(text ?? ''))).trim(); // 대화에서 온 글이라 기억에 넣을 때와 같은 가리기(이 가리기 전에 들어간 옛 조각도 붙일 때 가린다)
      if (!add) throw fail(400, tr('붙일 글이 비어 있어.'));
      const now = Date.now();
      const lock = local ? { localOnly: true, localLock: true } : {};
      let item, next;
      if (id) {
        const cur = items.find((x) => x.id === id);
        if (!cur) throw fail(404, tr('그 주제 메모가 없어.'));
        const body = `${cur.body}\n\n${add}`;
        if (body.length > TOPIC_BODY_MAX) throw fail(400, tr('붙이면 본문이 {n}자가 돼. 주제 메모 본문은 {max}자까지야.', { n: body.length, max: TOPIC_BODY_MAX }));
        if (guard) { const why = guard(cur.title, body); if (why) throw fail(400, why); }
        item = { ...cur, body, attached: cur.attached + 1, updatedAt: now, ...lock };
        next = items.map((x) => (x.id === id ? item : x));
      } else {
        if (items.length >= TOPIC_MAX) throw fail(400, tr('주제 메모는 폴더마다 {max}개까지야.', { max: TOPIC_MAX }));
        const tt = redact(String(title || add.split('\n')[0]).replace(/\s+/g, ' ').trim()).slice(0, TOPIC_TITLE_MAX);
        if (add.length > TOPIC_BODY_MAX) throw fail(400, tr('주제 메모 본문은 1~{max}자야.', { max: TOPIC_BODY_MAX }));
        if (guard) { const why = guard(tt, add); if (why) throw fail(400, why); }
        item = { id: `tp-${crypto.randomBytes(6).toString('hex')}`, title: tt, body: add, localOnly: false, attached: 1, createdAt: now, updatedAt: now, ...lock };
        next = [...items, item];
      }
      await this.#writeTopics(next);
      return { item: { ...item }, ...this.#topicsView() };
    });
  }

  // 지우기(사용자가 화면에서 확인한 뒤). 없는 id 면 404 → 목록
  dropTopic(id) {
    return this.#serial(async () => {
      await this.open();
      const items = await this.#topicsReady();
      if (!items.some((x) => x.id === id)) throw fail(404, tr('그 주제 메모가 없어.'));
      await this.#writeTopics(items.filter((x) => x.id !== id));
      return this.#topicsView();
    });
  }

  // 실행에 넣을 주제 메모 고르기(AI 호출 없음): 요청 낱말과 겹치는 메모만. 겹친 요청 낱말이 min(2, 요청 낱말 수)개와 요청 낱말의 30% 중 큰 쪽 이상이거나,
  // 제목의 낱말이 2개 이상이고 그 낱말이 모두 요청에 있으면(제목을 부름) 관련 있다고 본다(한 낱말 제목은 흔한 낱말 하나로 불리기 쉬워 부른 것으로 치지 않는다).
  // 제목을 부른 메모 → 제목에서 맞힌 수 → 전체에서 맞힌 수 → 최근 고친 순으로 넣는다(글자 수 = 제목 + 본문):
  //  - 기억에 대화 조각이 있으면 메모 전체는 budget 의 75%까지(25%는 조각 몫으로 남긴다. 부른 메모 하나가 넣는 양을 다 먹어 조각이 0개가 되지 않게)
  //  - 낱말만 겹친 메모는 그것들의 합만 따로 세어 budget 의 절반까지: "ㄱ 프로젝트 관리 포트"를 물었는데 "ㄴ 프로젝트 관리 포트"를 정리한 메모처럼
  //    틀만 겹친 메모가 맞는 대화 조각을 밀어내지 않게
  //  - 첫 메모가 쓸 수 있는 양보다 길면 그만큼 자른다(검색과 같다). 다음 메모부터는 안 맞으면 건너뛴다
  // local: 받는 쪽이 내 PC 모델이면 "내 PC 모델에게만" 메모도 → { items: [{ id, title, body, updatedAt, attached }], chars }
  pickTopics(query, { budget = 2000, local = false, limit = 8 } = {}) {
    const terms = queryTerms(query).slice(0, QUERY_TERMS);
    if (!terms.length || !this.topics?.length) return { items: [], chars: 0 };
    const need = Math.max(Math.min(terms.length, 2), Math.ceil(terms.length * 0.3));
    const ranked = [];
    for (const x of this.topics) {
      if ((x.localOnly || x.localLock) && !local) continue;
      const head = new Set(queryTerms(x.title)); // 제목도 질문처럼 조사·꾸밈말을 뗀 낱말로 본다
      const all = new Set([...head, ...tokenize(x.title), ...tokenize(x.body)]);
      const hit = terms.filter((w) => all.has(w)).length;
      const th = terms.filter((w) => head.has(w)).length;
      const named = head.size >= 2 && [...head].every((w) => terms.includes(w));
      if (named || hit >= need) ranked.push({ x, hit, th, named });
    }
    ranked.sort((a, b) => b.named - a.named || b.th - a.th || b.hit - a.hit || b.x.updatedAt - a.x.updatedAt);
    const room = this.meta.chunks > 0 ? budget - Math.floor(budget / 4) : budget;
    const half = Math.floor(budget / 2);
    const items = [];
    let chars = 0, loose = 0;
    for (const { x, named } of ranked) {
      if (items.length >= limit) break;
      const cap = named ? room - chars : Math.min(room - chars, half - loose); // 이 메모가 쓸 수 있는 양
      if (cap <= 0) continue;
      const n = x.title.length + x.body.length;
      if (n > cap && items.length) continue;
      const body = n > cap ? x.body.slice(0, Math.max(0, cap - x.title.length)) : x.body;
      items.push({ id: x.id, title: x.title, body, updatedAt: x.updatedAt, attached: x.attached || 0 });
      const used = x.title.length + body.length;
      chars += used;
      if (!named) loose += used;
      if (chars >= room) break;
    }
    return { items, chars };
  }

  // ── 반복 실패 줄(결정 0030): failures.json ──
  // { version: 1, items: [{ key(첫 줄을 정리한 열쇠), line(보여 줄 줄), tool?(도구 이름), n(센 횟수), goals:[목표 id](FAIL_GOALS 개까지), first, last, local?(내 PC 모델 답에서만 나온 줄) }] }
  // 깨졌으면(JSON 이 아니거나 모양이 틀림) 덮어쓰지 않게 failures.json.bad 로 옮기고(있으면 시각 붙은 이름) 빈 목록으로 새로 시작하며 failsBad 를 세운다(hidden.json 과 같은 방식)
  // 읽지 못했으면(파일 없음이 아닌 오류: 다른 프로그램이 쥐고 있는 등) null: 빈 목록을 붙잡지 않고 다음에 다시 읽으며, 그동안은 덮어쓰지 않는다
  async #readFails() {
    if (this.fails) return this.fails;
    const file = path.join(this.dir, 'failures.json');
    let raw;
    try { raw = await fsp.readFile(file, 'utf8'); } catch (e) {
      if (e.code === 'ENOENT') return (this.fails = []);
      return null;
    }
    let data = null;
    try { data = JSON.parse(raw); } catch { /* 깨짐 */ }
    if (data && typeof data === 'object' && Array.isArray(data.items)) {
      return (this.fails = data.items.filter((x) => x && typeof x.key === 'string' && x.key && typeof x.line === 'string').map((x) => ({
        key: x.key.slice(0, 400), line: [...x.line].slice(0, FAIL_LINE_MAX).join(''), ...(x.tool ? { tool: String(x.tool).slice(0, 60) } : {}), n: Math.max(1, Math.round(Number(x.n)) || 1),
        goals: (Array.isArray(x.goals) ? x.goals.filter((g) => typeof g === 'string') : []).slice(-FAIL_GOALS), first: Number(x.first) || 0, last: Number(x.last) || 0, ...(x.local === true ? { local: true } : {}),
      })));
    }
    this.failsBad = true;
    const bad = path.join(this.dir, 'failures.json.bad');
    let to = bad;
    try { await fsp.access(bad); to = path.join(this.dir, `failures.json.${Date.now()}.bad`); } catch { /* 처음 깨짐 */ }
    try { await fsp.rename(file, to); } catch { await fsp.copyFile(file, to).catch(() => {}); }
    return (this.fails = []);
  }

  async #writeFails() {
    await fsp.mkdir(this.dir, { recursive: true });
    const tmp = path.join(this.dir, `failures.json.${process.pid}.tmp`);
    await fsp.writeFile(tmp, JSON.stringify({ version: 1, items: this.fails }));
    await fsp.rename(tmp, path.join(this.dir, 'failures.json'));
  }

  #failsView() {
    if (!this.fails) return { items: [], unread: true };
    return { items: this.fails.map((x) => ({ ...x, goals: [...x.goals] })), ...(this.failsBad ? { bad: true } : {}) };
  }

  // 반복 실패 줄 목록 → { items, bad?(깨져서 .bad 로 옮김), unread?(읽지 못함. 빈 목록이지만 파일은 그대로) }
  failures() { return this.#serial(async () => { await this.#readFails(); return this.#failsView(); }); }

  // 한 목표(missionId)의 답에서 나온 실패 줄들을 센다. list: [{ key, line, tool? }](같은 열쇠가 여러 번이면 그만큼 센다).
  // local: 내 PC 모델 답에서 나온 줄(결정 0007: 클라우드 AI 프롬프트에 넣지 않는다). 같은 열쇠가 클라우드 AI 답에서도 나오면 그 줄로 바꾸고 표시를 뗀다
  addFailures(list = [], missionId = '', { local = false } = {}) {
    return this.#serial(async () => {
      const items = await this.#readFails();
      if (!items) return 0; // 읽지 못한 파일은 덮어쓰지 않는다(이번 줄은 세지 못한다)
      const now = Date.now();
      for (const f of list) {
        if (!f?.key || !f.line) continue;
        let x = items.find((y) => y.key === f.key);
        if (!x) { x = { key: f.key, line: f.line, ...(f.tool ? { tool: f.tool } : {}), n: 0, goals: [], first: now, last: now, ...(local ? { local: true } : {}) }; items.push(x); }
        else if (x.local && !local) { x.line = f.line; delete x.local; }
        x.n++;
        x.last = now;
        if (missionId && !x.goals.includes(missionId)) { x.goals.push(missionId); if (x.goals.length > FAIL_GOALS) x.goals.splice(0, x.goals.length - FAIL_GOALS); }
      }
      // 넘으면 목표 수가 적은 줄부터, 같으면 마지막으로 본 때가 오래된 줄부터 버린다(여러 목표에서 되풀이된 줄을 지킨다)
      if (items.length > FAIL_KEEP) { items.sort((a, b) => a.goals.length - b.goals.length || a.last - b.last); items.splice(0, items.length - FAIL_KEEP); }
      await this.#writeFails();
      return items.length;
    });
  }

  // 사용자가 기억 화면에서 지운다: key 가 있으면 그 줄만, 없으면 전부 → { items, bad? }
  dropFailures(key = null) {
    return this.#serial(async () => {
      const items = await this.#readFails();
      if (!items) return this.#failsView(); // 읽지 못하면 지우지도 않는다(화면이 다시 해 보라고 알린다)
      if (key == null) items.length = 0;
      else { const k = items.findIndex((x) => x.key === key); if (k >= 0) items.splice(k, 1); }
      await this.#writeFails();
      return this.#failsView();
    });
  }

  // 대기 중인 색인을 디스크에 쓴다(끌 때, 테스트에서)
  flush() { return this.#serial(async () => { await this.open(); await this.#flush(); }); }

  async #loc(g) {
    const fh = await fsp.open(path.join(this.dir, 'loc.bin'), 'r');
    try {
      const b = Buffer.alloc(LOC_REC);
      await fh.read(b, 0, LOC_REC, g * LOC_REC);
      return { seg: b.readUInt32LE(0), off: b.readUInt32LE(4), len: b.readUInt32LE(8), at: b.readDoubleLE(12) };
    } finally { await fh.close(); }
  }

  // 원문 한 줄 → 조각. 글자 수 사본에도 적는다
  #parse(g, b) {
    const o = JSON.parse(b.toString('utf8'));
    this.#setLen(g, String(o.x ?? '').length);
    return { g: o.g, sessionId: o.s, messageId: o.m, agentId: o.a, role: o.r, provider: o.p, at: o.t, title: o.n, part: o.i, parts: o.k, text: o.x };
  }

  // 조각 원문 읽기(번호로 바로 찾는다)
  async chunk(g) {
    if (g < 0 || g >= this.meta.chunks) return null;
    const { seg, off, len } = await this.#loc(g);
    const fh = await fsp.open(path.join(this.dir, segName(seg)), 'r');
    try {
      const b = Buffer.alloc(len);
      await fh.read(b, 0, len, off);
      return this.#parse(g, b);
    } finally { await fh.close(); }
  }

  // 색인이 원문보다 뒤처졌을 때(쓰다가 꺼짐) 뒤처진 만큼만 다시 만든다
  async #reindexFrom(from) {
    for (let g = from; g < this.meta.chunks; g++) {
      const c = await this.chunk(g);
      if (c) { this.#post(g, c.text); this.meta.chars += c.text.length; }
      if (this.pendingChunks >= FLUSH_CHUNKS * 8) await this.#flush();
    }
    await this.#flush();
  }

  // 색인을 지우고 원문에서 전부 다시 만든다
  rebuild() {
    return this.#serial(async () => {
      await this.open();
      await fsp.rm(this.idxDir, { recursive: true, force: true });
      await fsp.mkdir(this.idxDir, { recursive: true });
      this.pending = new Map(); this.pendingChunks = 0; this.meta.indexed = 0; this.meta.chars = 0;
      await this.#reindexFrom(0);
    });
  }

  async #postings(term) {
    let buf;
    try { buf = await fsp.readFile(path.join(this.idxDir, shardName(shardOf(term))), 'utf8'); } catch { buf = ''; }
    const out = new Map();
    const take = (text) => {
      const head = `${term}\t`;
      let i = text.startsWith(head) ? 0 : text.indexOf(`\n${head}`);
      while (i !== -1) {
        const start = i + (text[i] === '\n' ? 1 : 0) + head.length;
        const end = text.indexOf('\n', start);
        const [g, n] = text.slice(start, end === -1 ? undefined : end).split(':');
        out.set(parseInt(g, 36), Number(n) || 1);
        i = end === -1 ? -1 : text.indexOf(`\n${head}`, end);
      }
    };
    take(buf);
    const waiting = this.pending.get(shardOf(term));
    if (waiting) take(waiting.join(''));
    return out;
  }

  /**
   * 관련 조각 찾기
   * @param query 요청 글
   * @param opt { budget: 꺼낼 글자 상한, limit: 조각 수 상한, exclude: (조각 정보) => 뺄지, minCover: 요청 낱말 중 맞아야 하는 비중,
   *              withStale: 낡음으로 표시한 조각도 stale: true 를 붙여 돌려줄지(화면 검색. 기본은 뺀다 = 실행에 넣는 검색) }
   * @returns { hits: [{ ...조각, score, stale? }], chars, terms, scanned, read: 디스크에서 읽은 조각 수 }
   */
  async search(query, { budget = 2000, limit = 8, exclude = null, minCover = 0.34, withStale = false } = {}) {
    await this.open();
    await this.queue;
    const N = this.meta.chunks;
    const terms = queryTerms(query).slice(0, QUERY_TERMS);
    if (!N || !terms.length) return { hits: [], chars: 0, terms: terms.length, scanned: 0, read: 0 };
    const lists = await Promise.all(terms.map((t) => this.#postings(t)));
    const score = new Map(), cover = new Map(), rare = new Map(), count = new Map();
    const rareMax = Math.max(2, Math.ceil(N * 0.002)); // 기억 전체에서 이만큼 이하로만 나오면 "드문 낱말"
    let mass = 0;
    lists.forEach((post, ti) => {
      // 거의 모든 조각에 나오는 낱말은 구별하는 힘이 없고, 기억에 한 번도 안 나온 낱말이 가장 무겁다.
      // 안 나온 낱말도 요청의 무게에 넣어야 한다: 빼면 "우연히 맞은 흔한 낱말"만으로 관련 있다고 판정한다
      const idf = Math.log(1 + (N - post.size + 0.5) / (post.size + 0.5));
      mass += idf;
      if (!post.size) return;
      // 드문 낱말을 맞혔는지: 이름·식별자 같은 영문·숫자 낱말(3자 이상)은 하나로도 강한 단서, 한글 두 글자 조각은 둘 이상이어야 한다
      const strength = post.size <= rareMax ? (/^[a-z0-9_]{3,}$/.test(terms[ti]) ? 2 : 1) : 0;
      for (const [g, tf] of post) {
        score.set(g, (score.get(g) || 0) + idf * (tf * (K1 + 1)) / (tf + K1));
        cover.set(g, (cover.get(g) || 0) + idf);
        count.set(g, (count.get(g) || 0) + 1);
        if (strength) rare.set(g, (rare.get(g) || 0) + strength);
      }
    });
    // 관련 있다고 보는 조건(하나라도 맞으면):
    //  1) 요청 낱말 전체의 무게를 충분히 맞혔다(minCover)
    //  2) 드문 낱말을 정확히 맞혔다(이름·식별자)
    //  3) 요청 낱말 수의 대부분을 맞혔다(기억 어디에나 나오는 주제는 낱말 무게가 0에 가까워 1번으로는 못 잡는다)
    // 셋 다 아니면 흔한 낱말이 우연히 겹친 것으로 보고 뺀다(없는 내용을 물으면 비운다)
    const need = Math.max(2, Math.ceil(terms.length * 0.6));
    const ranked = [...score].filter(([g]) => cover.get(g) / mass >= minCover || (rare.get(g) || 0) >= 2 || count.get(g) >= need)
      .sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    const hits = [];
    let chars = 0, read = 0;
    // 조각을 읽을 때: 위치표는 이 검색에서 처음 읽을 때 한 번만 통째로 읽고, 원문 파일은 검색 동안 열어 둔다(조각마다 열고 닫지 않는다)
    let loc = null;
    const fds = new Map();
    const readChunk = async (g) => {
      loc ||= await fsp.readFile(path.join(this.dir, 'loc.bin'));
      read++;
      if ((g + 1) * LOC_REC > loc.length) return this.chunk(g); // 검색하는 사이에 더해진 조각
      const seg = loc.readUInt32LE(g * LOC_REC), off = loc.readUInt32LE(g * LOC_REC + 4), len = loc.readUInt32LE(g * LOC_REC + 8);
      let fh = fds.get(seg);
      if (!fh) { fh = await fsp.open(path.join(this.dir, segName(seg)), 'r'); fds.set(seg, fh); }
      const b = Buffer.alloc(len);
      await fh.read(b, 0, len, off);
      return this.#parse(g, b);
    };
    try {
      for (const [g, sc] of ranked) {
        if (hits.length >= limit) break;
        const old = this.stale.has(g);
        if (old && !withStale) continue; // 낡음으로 표시한 조각은 읽지도 않고 건너뛴다(넣는 양을 차지하지 않게)
        // 글자 수를 아는 조각이 남은 양에 안 맞으면 읽지 않고 건너뛴다. 읽어도 아래에서 같은 까닭으로 건너뛰니 결과는 같다
        // (첫 조각은 잘라서라도 넣으니 읽는다). 흔한 낱말 질문은 후보가 많아 이것 없이는 남은 후보를 끝까지 디스크에서 읽었다
        const known = g < this.lens.length ? this.lens[g] : 0;
        if (known && hits.length && chars + known > budget) continue;
        const c = await readChunk(g);
        if (!c || this.hidden.has(c.messageId) || (exclude && exclude(c))) continue;
        if (chars + c.text.length > budget && hits.length) continue;
        if (c.text.length > budget) c.text = c.text.slice(0, budget);
        hits.push({ ...c, score: Math.round(sc * 1000) / 1000, ...(old ? { stale: true } : {}) });
        chars += c.text.length;
        if (chars >= budget) break;
      }
    } finally {
      for (const fh of fds.values()) await fh.close().catch(() => {});
    }
    return { hits, chars, terms: terms.length, scanned: score.size, read };
  }

  // 조각·글자 수는 디스크에 쌓인 전부(검색에서 뺀 보고의 조각, 낡음으로 표시한 조각도 들어 있다). hidden: 검색에서 뺀 메시지(보고) 수, hiddenBad: 뺀 목록 파일이 깨져서 새로 시작함.
  // stale: 낡음으로 표시한 조각 수(staleBad: 그 파일이 깨져서 새로 시작함), topics: 주제 메모 수(topicsBad: 그 파일이 깨져서 새로 시작함)
  stats() {
    return {
      chunks: this.meta.chunks, chars: this.meta.chars, indexed: this.meta.indexed, files: this.meta.seg + (this.meta.chunks ? 1 : 0), hidden: this.hidden.size, ...(this.hiddenBad ? { hiddenBad: true } : {}),
      stale: this.stale.size, ...(this.staleBad ? { staleBad: true } : {}), topics: this.topics?.length || 0, ...(this.topicsBad ? { topicsBad: true } : {}),
    };
  }

  close() { return this.flush(); }
}

// 작업 폴더 → 기억 폴더 이름(경로를 이름에 그대로 쓰지 않는다)
export function projectKey(cwd) {
  const norm = String(cwd || '').replace(/\\/g, '/').replace(/\/+$/, '');
  return norm ? crypto.createHash('sha256').update(process.platform === 'win32' ? norm.toLowerCase() : norm).digest('hex').slice(0, 16) : 'none';
}

// 프로젝트별 기억을 열어 두고 돌려 쓴다
export class MemoryStore {
  // clean: 넣기 전 가리기(앱이 설정의 비밀 값까지 가리는 함수를 넣는다. 없으면 redact). 연 기억 모두가 이 값을 부를 때마다 읽는다(설정이 바뀌어도 따라간다)
  constructor(root) { this.root = root; this.open = new Map(); this.clean = null; }

  #make(key) { return new ProjectMemory(path.join(this.root, key), { clean: (s) => (this.clean ? this.clean(s) : redact(s)) }); }

  async of(cwd) {
    const key = projectKey(cwd);
    let m = this.open.get(key);
    if (!m) {
      m = this.#make(key);
      this.open.set(key, m);
      await m.open();
      if (cwd) fsp.writeFile(path.join(this.root, key, 'project.json'), JSON.stringify({ cwd })).catch(() => {});
    }
    return m;
  }

  // 폴더 이름(키)으로 열기. 화면에서 고른 기억을 볼 때 쓴다. 키 모양이 아니면 열지 않는다(경로를 넘겨받지 않는다).
  // 조각(loc.bin)이나 주제 메모(topics.json)가 있는 기억만 연다
  async byKey(key) {
    if (!/^(?:[0-9a-f]{16}|none)$/.test(String(key))) return null;
    let m = this.open.get(key);
    if (!m) {
      const has = async (f) => { try { await fsp.access(path.join(this.root, key, f)); return true; } catch { return false; } };
      if (!(await has('loc.bin')) && !(await has('topics.json'))) return null;
      m = this.#make(key);
      this.open.set(key, m);
      await m.open();
    }
    return m;
  }

  // 쌓인 기억 목록: [{ key, cwd, chunks, chars, … }] (cwd 가 빈 것은 작업 폴더를 안 정한 세션들의 기억). 조각이나 주제 메모가 있는 것만
  async list() {
    let names;
    try { names = await fsp.readdir(this.root); } catch { return []; }
    const out = [];
    for (const key of names) {
      const m = await this.byKey(key);
      if (!m || (!m.stats().chunks && !m.stats().topics)) continue;
      let cwd = '';
      try { cwd = JSON.parse(await fsp.readFile(path.join(this.root, key, 'project.json'), 'utf8')).cwd || ''; } catch { /* 폴더 없는 기억 */ }
      out.push({ key, cwd, ...m.stats() });
    }
    return out.sort((a, b) => b.chars - a.chars);
  }

  async close() { await Promise.all([...this.open.values()].map((m) => m.close().catch(() => {}))); this.open.clear(); }
}
