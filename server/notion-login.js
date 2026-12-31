// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 노션으로 로그인(결정 0062): 토큰을 만들지 않고 노션의 허용 화면만으로 우체통을 연결한다.
//   노션이 운영하는 MCP 서버에 공개 클라이언트로 로그인하고(OAuth 2.1, PKCE S256), 그 서버의 도구를 앱이 직접 부른다(AI 호출 없음).
//   우체통(결정 0058)과 폰 비서(결정 0059)는 노션 API 모양으로 부르던 그대로다: call() 이 그 아홉 가지를 도구로 바꿔 부르고 같은 모양으로 답한다.
//   로그인은 그 사람이 볼 수 있는 곳을 다 볼 수 있다. 그래서 앱이 만든 페이지·표와 그 표의 줄이 아니면 여기서 거절한다.
//   도구의 답은 모델이 읽으라고 만든 글이라 모양이 바뀔 수 있다: 필요한 것이 없으면 짐작하지 않고 무엇이 없는지 말하고 멈춘다
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { bad, pageIdOf, safeUrl, HEX, BAD_AGAIN_MS } from './mailbox.js';
import { serverLang, tr } from './i18n.js';

const SERVER = 'https://mcp.notion.com';
const MCP = `${SERVER}/mcp`;
const PROTOCOL = '2026-07-28';
const LOGIN_MS = 15_000, TOOL_MS = 30_000;
export const CALLBACK = '/notion/callback'; // 노션이 허용한 뒤 브라우저를 돌려보내는 이 앱의 주소
export const WAIT_MS = 10 * 60_000; // 노션에서 허용을 누를 때까지 기다리는 시간
const EARLY_MS = 5 * 60_000; // 접근 토큰은 끝나기 이만큼 전에 바꾼다
const VIEW_AGAIN_MS = 60 * 60_000; // 만든 보기가 없어졌을 때 또 만들기까지 기다리는 시간(표에 보기가 쌓이지 않게)
const VIEW_LOST_MS = 5 * 60_000; // 만들었는지 모른 채 끊겼을 때
const DENY_MAX = 3; // 까닭을 안 적은 거절이 이만큼 이어지면 로그인이 풀린 것으로 본다
const REPLY_MAX = 4 * 1024 * 1024;
const TASK_TRIES = 8; // 뒤로 미룬 쓰기가 끝났는지 물어보는 횟수
const NOT_SENT = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'];
const plain = (id) => String(id || '').replace(/-/g, '').toLowerCase();
const uniq = (list) => [...new Set(list)];
const word = (list) => (Array.isArray(list) ? list : []).map((x) => x?.text?.content ?? x?.plain_text ?? '').join('');
const ISO = /^\d{4}-\d\d-\d\dT\d\d(?::\d\d)+.*(?:Z|[+-]\d\d:?\d\d)$/; // 시간대까지 적힌 때만 믿는다
const iso = (v) => (typeof v === 'string' && ISO.test(v) && !Number.isNaN(Date.parse(v)) ? v : '');
const notionHost = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)notion\.(com|so)$/.test(x.hostname); } catch { return false; } };

// 오류. notion: 노션의 상태 번호, sure: 노션이 처리하지 않은 게 확실한가(server/mailbox.js 의 #call 과 같은 뜻), wait: 쉬어야 하는 초
const oops = (msg, notion, sure, more = {}) => Object.assign(bad(msg, notion === 429 ? 429 : 502), { notion, sure, ...more });
const relogin = () => oops(tr('노션 로그인이 풀렸어. 다시 로그인해줘.'), 401, true, { login: true });
const foreign = () => oops(tr('오피스 크루가 만든 페이지와 표가 아니라서 건드리지 않았어.'), 403, true);
// columns: 저절로 풀리지 않는다(server/assistant-desk.js 의 refused)
const missing = (what) => oops(tr('노션의 답에서 "{what}"을(를) 찾지 못했어. 앱을 최신으로 올려도 그러면 토큰으로 직접 연결해줘.', { what }), 0, false, { columns: true });
function refusal(status, wait = 0, code = '') {
  const why = {
    403: tr('노션이 그 일을 허락하지 않았어. 워크스페이스에서 이 앱의 연결을 막았거나 요금제의 블록 한도를 넘겼을 수 있어.'),
    404: tr('노션에서 페이지나 표를 찾지 못했어. "오피스 크루" 페이지가 휴지통에 있으면 되돌리고, 없으면 연결을 끊고 다시 로그인해줘.'),
    429: tr('노션 요청 한도에 걸렸어. 잠시 뒤에 다시 할게.'),
    400: tr('노션이 요청을 받지 않았어. 우체통 표의 칸 이름을 바꿨다면 되돌려줘.'),
  }[status] || tr('노션이 {code} 오류로 답했어.', { code: /^[\w-]{1,40}$/.test(code) ? code : status });
  return oops(why, status, status < 500 || status === 529, [429, 529].includes(status) ? { wait: Number(wait) || 30 } : {});
}
const CODES = { rate_limited: 429, usage_limit_reached: 429, validation_error: 400, invalid_request: 400, object_not_found: 404, not_found: 404, unauthorized: 401, restricted_resource: 403, forbidden: 403, conflict_error: 409, service_unavailable: 503, gateway_timeout: 504 };
// 도구가 낸 오류 → 오류. 모르는 오류는 처리됐는지 모르는 것으로 본다
function toolError(data) {
  const e = data?.error && typeof data.error === 'object' ? data.error : data || {};
  const code = String(e.code || ''), status = CODES[code] || (e.status >= 400 && e.status < 600 ? Number(e.status) : 500);
  return refusal(status, e.retry_after_seconds, code);
}

// 답 하나 읽기: JSON 이거나 SSE 한 줄기. SSE 는 우리 답이 온 데서 그만 읽는다(줄기를 닫지 않아도 기다리지 않게)
async function replyOf(r, id) {
  const sse = /text\/event-stream/i.test(r.headers?.get?.('content-type') || '');
  const dec = new TextDecoder();
  let buf = '', size = 0;
  const event = (raw) => {
    try { const m = JSON.parse(raw.split(/\r\n|\n|\r/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n')); return m?.id === id && (m.result || m.error) ? m : null; } catch { return null; }
  };
  for await (const part of r.body || []) {
    buf += dec.decode(part, { stream: true });
    if ((size += part.length) > REPLY_MAX) throw Object.assign(new Error('too long'), { tooLong: true });
    for (let m; sse && (m = /\r\n\r\n|\n\n|\r\r/.exec(buf));) {
      const got = event(buf.slice(0, m.index));
      if (got) return got;
      buf = buf.slice(m.index + m[0].length);
    }
  }
  const last = sse ? event(buf) : JSON.parse(buf + dec.decode());
  if (!last?.result && !last?.error) throw new Error('no reply');
  return last;
}

// ── 글 바꾸기 ──
const ESC = /[\\*~`$[\]<>{}|^]/g;
const esc = (s) => s.replace(ESC, '\\$&');
const unesc = (s) => s.replace(/\\([\\*~`$[\]<>{}|^])/g, '$1');
// 노션 블록(server/mailbox.js 의 toBlocks 가 내는 것) → 노션 마크다운. 한 블록은 한 줄이고, 블록 안의 줄바꿈은 <br>.
// 글은 다 글자로 적는다: 앞 결과나 답 안의 표시(<…>, 링크, 멘션)가 노션에서 살아나지 않게
export function markdownOf(blocks) {
  return blocks.map((b) => {
    const text = word(b[b.type]?.rich_text);
    if (b.type === 'divider') return '---';
    if (b.type === 'code') return `\`\`\`\n${text}\n\`\`\``;
    const mark = { heading_2: '## ', heading_3: '### ', bulleted_list_item: '- ', quote: '> ' }[b.type] || '';
    return mark + esc(text.trim()).replace(/\r?\n/g, '<br>');
  }).join('\n');
}

const sqlName = (s) => `"${s.replace(/"/g, '""')}"`;
const sqlText = (s) => `'${s.replace(/'/g, "''")}'`;
const COLUMN = { title: 'TITLE', rich_text: 'RICH_TEXT', created_time: 'CREATED_TIME', last_edited_time: 'LAST_EDITED_TIME' };
const columnOf = (v) => (v.select ? `SELECT(${v.select.options.map((o) => `${sqlText(o.name)}:${o.color}`).join(', ')})` : COLUMN[Object.keys(v)[0]]);

const columnBy = (t, type) => Object.keys(t.cols).find((n) => t.cols[n] === type) || '';

// 줄 고르기·차례 → 보기 설정. 정해진 고르기(빈 칸이거나 새 일)만 보기에 넣고, 나머지는 받은 뒤에 거른다(passes 가 늘 다시 거른다)
function viewConfig(t, { filter, sorts }) {
  const q = (s) => (!s || /["\\;\n]/.test(s) ? null : `"${s}"`);
  const list = (filter?.or || []).map((f) => (f.select.is_empty ? [q(f.property), 'IS EMPTY'] : [q(f.property), '=', q(f.select.equals)]));
  const at = q(columnBy(t, 'created_time'));
  return [list.length && list.every((x) => !x.includes(null)) ? `FILTER ${list.map((x) => x.join(' ')).join(' OR ')}` : '', at && sorts?.length ? `SORT BY ${at} ${sorts[0].direction === 'descending' ? 'DESC' : 'ASC'}` : ''].filter(Boolean).join('; ');
}
const passes = (f, row) => (!f ? true : f.or ? f.or.some((x) => passes(x, row)) : f.select.is_empty ? !flat(f.property, row[f.property]) : row[f.property] === f.select.equals);
const filtered = (f) => (!f ? [] : f.or ? uniq(f.or.flatMap(filtered)) : [f.property]); // 고르는 데 쓰는 칸 이름

// 칸 값은 글이나 숫자로 온다. 다른 모양이면 짐작하지 않는다
const flat = (name, v) => { if (v !== null && typeof v === 'object') throw missing(name); return v === undefined || v === null ? '' : String(v); };
// 칸 하나 → 노션 API 의 칸 모양. 읽는 쪽이 어느 모양으로 읽어도 같은 값이 나오게 다 채운다
const cell = (name, type, v) => { const s = flat(name, v); return { type, title: [{ plain_text: unesc(s) }], rich_text: s ? [{ plain_text: s }] : [], select: s ? { name: s } : null }; };

// 도구의 글 → 표·보기·페이지 번호. 주소는 "…" 안이거나 {{…}} 로 싸여 온다
const sourcesIn = (raw) => uniq([...raw.matchAll(/collection:\/\/([0-9a-f-]{32,36})/gi)].map((m) => plain(m[1])));
const viewsIn = (raw) => uniq([...raw.matchAll(/(?:view:\/\/|[?&]v=)([0-9a-f-]{32,36})/gi)].map((m) => plain(m[1])));
const pagesIn = (raw) => uniq([...raw.matchAll(/https:\/\/[^\s"'<>{}\\)\]]+/g)].map((m) => pageIdOf(m[0])).filter(Boolean));

// 가져온 페이지 글에서 칸과 본문을 나눈다. 칸 값에 닫는 표시와 같은 글이 있어도 JSON 으로 읽히는 데까지를 칸으로 본다
function openPage(text) {
  const from = text.indexOf('<properties>');
  let props = null, rest = text;
  for (let at = from; from >= 0 && !props && (at = text.indexOf('</properties>', at + 1)) >= 0;) {
    try { props = JSON.parse(text.slice(from + 12, at)); rest = text.slice(at + 13); } catch { /* 다음 표시까지 */ }
  }
  const body = /<content>\n?([\s\S]*)<\/content>/.exec(rest);
  const above = from < 0 ? '' : text.slice(0, from);
  return { props: props && typeof props === 'object' ? props : null, markdown: body ? body[1].replace(/\n$/, '') : /<blank-page\b/.test(rest) ? '' : null, source: sourcesIn(above)[0] || '' };
}
const trashed = (d) => d.in_trash === true || d.archived === true || /\b(?:in_trash|archived|deleted)="true"/.test(/<(?:page|database)\b[^>]*>/.exec(d.text)?.[0] || '');

// 허용 화면에서 돌아온 창에 보이는 작은 페이지. 스크립트가 없고 바깥 것도 부르지 않는다
const STYLE = 'body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.6 system-ui,sans-serif;color-scheme:light dark}main{max-width:26em;padding:24px;text-align:center}h1{font-size:20px;margin:0 0 8px}p{margin:0}';
const html = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
export function donePage(ok, text) {
  const lang = serverLang();
  return {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': `default-src 'none'; style-src 'sha256-${createHash('sha256').update(STYLE).digest('base64')}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` },
    body: `<!DOCTYPE html><html lang="${lang === 'zh' ? 'zh-CN' : lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${html(tr('오피스 크루'))}</title><style>${STYLE}</style><main><h1>${html(ok ? tr('노션이 허용했어') : tr('로그인을 마치지 못했어'))}</h1><p>${html(text)}</p></main></html>`,
  };
}

export class NotionLogin {
  // 로그인 기록 s: { client, redirect, ends: { token, revoke }, access, refresh, until, user, space, name, page, url, tables: [{ id, source, cols: { 칸: 종류 }, views: { 설정: 보기 }, tried }] }. 우체통의 상태 파일에 산다
  // keep(s): 파일에 적는다. → 아직 쓰는 기록인가(끊은 뒤면 false). rowOf(id): 우체통과 부탁함이 적어 둔 줄이면 그 표의 번호
  constructor({ fetchFn, now, keep, rowOf }) {
    Object.assign(this, { fetchFn, now, keep, rowOf });
    this.wait = null; // 허용을 기다리는 로그인. 파일에 적지 않는다: 앱을 껐다 켜면 다시 누른다
    this.client = null; // 방금 등록한 앱 번호(거절당하고 다시 할 때 또 등록하지 않게)
    this.dead = ''; // 허용이 오지 않은 채 끝난 앱 번호: 노션이 잊었을 수 있어서 다시 쓰지 않는다
    this.later = 0; // 이때까지는 토큰 바꾸기를 쉰다(아직 쓸 수 있는 토큰이 있을 때만)
    this.denied = 0; // 이어서 거절당한 토큰 바꾸기 횟수
    this.turns = new WeakMap(); // 기록 → 지금 도는 토큰 바꾸기
    this.rows = new Map(); // 이번에 표에서 읽었거나 만든 줄 → 표 번호
    this.undated = new Map(); // 고친 때를 못 읽은 줄 → { at, row: 그때의 칸들, why }
    this.seen = new Map(); // 표 번호 → 지금 있는 칸 이름 { at, names }
    this.last = null; // 방금 읽은 페이지(칸을 읽고 곧바로 본문을 읽을 때 또 부르지 않게)
    this.pause = (ms) => new Promise((ok) => { setTimeout(ok, ms).unref?.(); });
    this.n = 0;
  }

  // 화면·로그·내보내기에서 가릴 값
  secrets(s) { return [s?.access, s?.refresh, s?.client, this.client?.id, this.wait?.client, this.wait?.verifier, this.wait?.state].filter(Boolean); }
  waiting() { return !!this.wait && this.now() <= this.wait.until; }
  // 허용이 오지 않은 채 끝났다. 앱 번호도 버린다: 노션이 그 번호를 잊어서 허용 화면이 안 떴을 수 있다
  giveUp() { this.dead = this.wait?.client || this.dead; this.wait = null; this.client = null; }

  // ── 로그인 ──
  async #http(url, init = {}, ms = LOGIN_MS) {
    try { return await this.fetchFn(url, { redirect: 'error', signal: AbortSignal.timeout(ms), ...init }); } catch (e) {
      throw oops(tr('노션에 연결하지 못했어. 인터넷 연결을 확인해줘.'), 0, NOT_SENT.includes(e?.cause?.code));
    }
  }

  async #json(url, init) {
    const r = await this.#http(url, init);
    let j = null;
    try { const raw = await r.text(); if (raw.length <= REPLY_MAX) j = JSON.parse(raw); } catch { /* 글이 아니거나 끊김 */ }
    return { ok: r.ok, status: r.status, wait: r.headers?.get?.('retry-after'), j: j && typeof j === 'object' ? j : null };
  }

  #form(url, x) { return this.#json(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams(x).toString() }); }

  // 허용 화면의 주소를 만든다. redirect: 돌아올 이 앱의 주소(포트가 바뀌면 다시 등록한다), old: 전에 로그인한 기록
  async open(redirect, old = null) {
    this.wait = null;
    const m = (await this.#json(`${SERVER}/.well-known/oauth-authorization-server`, { headers: { Accept: 'application/json' } })).j || {};
    if (m.issuer !== SERVER || ![m.authorization_endpoint, m.token_endpoint].every(notionHost) || !m.code_challenge_methods_supported?.includes?.('S256')) throw oops(tr('노션의 로그인 정보를 확인하지 못했어. 잠시 뒤에 다시 해줘.'), 0, true);
    let client = [this.client, old && { id: old.client, redirect: old.redirect }].find((c) => c?.id && c.id !== this.dead && c.redirect === redirect)?.id;
    if (!client) {
      const r = notionHost(m.registration_endpoint) ? await this.#json(m.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ client_name: 'Office Crew', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }) }) : {};
      client = r.ok && typeof r.j?.client_id === 'string' ? r.j.client_id : '';
      if (!client) throw oops(tr('노션에 이 앱을 등록하지 못했어. 잠시 뒤에 다시 해줘.'), r.status || 0, true);
      this.client = { id: client, redirect };
    }
    const state = randomBytes(32).toString('base64url'), verifier = randomBytes(32).toString('base64url');
    this.wait = { state, verifier, client, redirect, ends: { token: m.token_endpoint, revoke: notionHost(m.revocation_endpoint) ? m.revocation_endpoint : '' }, until: this.now() + WAIT_MS };
    const u = new URL(m.authorization_endpoint);
    for (const [k, v] of Object.entries({ response_type: 'code', resource: MCP, client_id: client, redirect_uri: redirect, state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'consent' })) u.searchParams.set(k, v);
    return u.href;
  }

  // 허용 화면에서 돌아왔다(q: 주소의 값들). → 새 로그인 기록. stray: 우리가 기다리던 것이 아니다(기다리던 로그인은 그대로 둔다)
  async take(q) {
    const w = this.wait, a = Buffer.from(String(q.get('state') || '')), b = Buffer.from(w?.state || '');
    if (!w || a.length !== b.length || !timingSafeEqual(a, b)) throw oops(tr('오피스 크루가 기다리던 로그인이 아니야. 앱에서 "노션으로 로그인"을 다시 눌러줘.'), 0, true, { stray: true });
    this.wait = null; // state 는 한 번만 쓴다
    if (this.now() > w.until) throw oops(tr('10분이 지나서 로그인을 그만뒀어. 다시 눌러줘.'), 0, true);
    const fail = () => oops(tr('노션이 로그인을 마치지 못했어. 다시 눌러줘.'), 0, true);
    if (q.get('error')) throw q.get('error') === 'access_denied' ? oops(tr('노션에서 허용하지 않아서 연결하지 않았어.'), 0, true) : fail();
    if (q.get('iss') !== SERVER) throw oops(tr('노션이 보낸 답인지 확인하지 못해서 로그인을 멈췄어. 다시 눌러줘.'), 0, true);
    if (!q.get('code')) throw fail();
    const { ok, j } = await this.#form(w.ends.token, { grant_type: 'authorization_code', resource: MCP, code: q.get('code'), client_id: w.client, redirect_uri: w.redirect, code_verifier: w.verifier });
    if (!ok || typeof j?.access_token !== 'string' || !j.access_token) throw fail();
    const text = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
    return { client: w.client, redirect: w.redirect, ends: w.ends, access: j.access_token, refresh: typeof j.refresh_token === 'string' ? j.refresh_token : '', until: this.#until(j), user: text(j.user_id), space: text(j.workspace_id), name: text(j.workspace_name), page: '', url: '', tables: [] };
  }

  #until(j) { return this.now() + (Number(j.expires_in) > 0 ? Number(j.expires_in) : 3600) * 1000; }

  // 접근 토큰 바꾸기. 한 번에 하나만(같은 갱신 토큰을 두 번 쓰면 노션이 연결을 통째로 끊는다). 새 짝은 파일에 적은 뒤에 쓴다
  #refresh(s, used) {
    if (s.access !== used) return undefined; // 그 사이에 다른 부름이 바꿔 뒀다
    let p = this.turns.get(s);
    if (!p) { p = this.#turn(s).finally(() => this.turns.delete(s)); this.turns.set(s, p); }
    return p;
  }

  async #turn(s) {
    if (!s.refresh) throw this.#out(s);
    const { ok, status, j, wait } = await this.#form(s.ends.token, { grant_type: 'refresh_token', resource: MCP, refresh_token: s.refresh, client_id: s.client }).catch((e) => { throw Object.assign(e, { sure: true }); }); // 하려던 일은 아직 보내지 않았다
    if (!ok || typeof j?.access_token !== 'string' || !j.access_token) {
      if (j?.error === 'invalid_client') { this.dead = s.client; s.client = ''; } // 노션이 잊은 앱 번호: 다시 로그인할 때 새로 등록한다
      const no = status >= 400 && status < 500 && ![408, 429].includes(status);
      // 노션이 까닭을 적어 거절했으면 로그인이 풀린 것이다. 까닭이 없으면(중간의 방화벽일 수도 있다) 몇 번 더 해 보고 그렇게 본다
      if (no && (status === 401 || typeof j?.error === 'string' || ++this.denied >= DENY_MAX)) { this.denied = 0; throw this.#out(s); }
      // 표나 줄이 거절된 것과 섞이지 않게 상태 번호(notion)는 쉬라는 것만 남긴다
      const e = refusal(status >= 400 && !no ? status : 502, wait);
      throw Object.assign(e, { sure: true, notion: status === 429 ? 429 : 0 });
    }
    this.denied = 0;
    const old = { access: s.access, refresh: s.refresh, until: s.until };
    Object.assign(s, { access: j.access_token, refresh: typeof j.refresh_token === 'string' && j.refresh_token ? j.refresh_token : s.refresh, until: this.#until(j) });
    let live;
    try { live = this.keep(s); } catch (e) { Object.assign(s, old); throw oops(e.message, 0, true); } // 못 적었으면 앞의 짝으로 다시 한다(바로 앞의 갱신 토큰까지는 노션이 받아 준다)
    if (!live) { await this.revoke(s); throw relogin(); } // 바꾸는 사이에 연결을 끊었다
  }

  // 로그인이 끝났다: 토큰을 지우고 다시 로그인하기를 기다린다. 표와 줄은 그대로 둔다
  #out(s) { Object.assign(s, { access: '', refresh: '', until: 0 }); this.keep(s); return relogin(); }

  async #access(s) {
    if (!s.access) throw relogin();
    if (s.until <= this.now() || (s.until - this.now() < EARLY_MS && this.now() >= this.later)) {
      try { await this.#refresh(s, s.access); } catch (e) {
        if (e.login || s.until <= this.now()) throw e;
        this.later = this.now() + Math.min(600, Math.max(30, Number(e.wait) || 60)) * 1000; // 아직 쓸 수 있는 동안은 못 바꿔도 이어 쓴다. 곧바로 또 묻지는 않는다
      }
    }
    return s.access;
  }

  // 노션에도 연결을 풀어 달라고 한다. 못 해도 앱에서는 이미 지웠다
  async revoke(s) {
    if (!s?.ends?.revoke || !(s.refresh || s.access)) return;
    try { await this.#form(s.ends.revoke, { token: s.refresh || s.access, token_type_hint: s.refresh ? 'refresh_token' : 'access_token', client_id: s.client }); } catch { /* 노션 설정에서 지울 수 있다 */ }
  }

  // ── 도구 부르기 ──
  // → { raw: 답의 글 전부, data: JSON 으로 읽힌 답 }
  async #tool(s, name, args, again = true) {
    const token = await this.#access(s), id = ++this.n;
    const params = { name, arguments: args, _meta: { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'office-crew', version: '1' } } };
    const r = await this.#http(MCP, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': PROTOCOL, 'Mcp-Method': 'tools/call', 'Mcp-Name': name },
      body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params }),
    }, TOOL_MS);
    const retry = async () => { // 토큰을 받지 않았다: 한 번만 바꿔서 다시. 새 토큰도 안 받으면 로그인이 풀린 것이다
      if (!again) throw this.#out(s);
      await this.#refresh(s, token);
      return this.#tool(s, name, args, false);
    };
    if (r.status === 401) return retry();
    if (!r.ok) throw refusal(r.status, r.headers?.get?.('retry-after'));
    let m;
    try { m = await replyOf(r, id); } catch (e) { throw oops(tr('노션의 답을 읽지 못했어.'), 0, false, e.tooLong ? { tooLong: true } : {}); }
    if (m.error) throw refusal(m.error.code === -32603 ? 500 : 400);
    const list = Array.isArray(m.result.content) ? m.result.content.filter((x) => x?.type === 'text').map((x) => String(x.text)) : [];
    let data = m.result.structuredContent;
    if (!data || typeof data !== 'object') { try { data = JSON.parse(list.join('\n')); } catch { data = null; } }
    if (m.result.isError) { const e = toolError(data); if (e.notion === 401) return retry(); throw e; }
    return { raw: list.join('\n') || JSON.stringify(data ?? ''), data: data && typeof data === 'object' ? data : null };
  }

  // 쓰기. 노션이 뒤로 미뤘으면 끝날 때까지 몇 번 물어본다. 끝을 못 보면 됐는지 모르는 것이다
  async #write(s, name, args) {
    this.last = null;
    const task = (d) => (d?.object === 'async_task' ? d : d?.async_task);
    let o = await this.#tool(s, name, args), t = task(o.data);
    for (let i = 0; t && i < TASK_TRIES; i++) {
      if (t.status === 'succeeded') return { ...o, data: t.result && typeof t.result === 'object' ? t.result : o.data };
      if (t.status === 'failed') throw toolError({ error: t.error });
      await this.pause(Math.min(10, Math.max(1, Number(t.poll_after_seconds) || 2)) * 1000);
      try { o = await this.#tool(s, 'notion-get-async-task', { task_id: String(t.id) }); } catch (e) { throw Object.assign(e, { sure: false }); }
      const next = task(o.data);
      if (!next) throw missing('async_task');
      t = { id: t.id, ...next };
    }
    if (t) throw oops(tr('노션이 아직 적는 중이라 끝났는지 확인하지 못했어.'), 0, false);
    return o;
  }

  async #fetch(s, id) {
    const { data } = await this.#tool(s, 'notion-fetch', { id });
    if (typeof data?.text !== 'string') throw missing('text');
    return data;
  }

  // ── 노션 API 모양으로 답하기 ──
  // 처음 한 번: 앱이 쓸 페이지를 만든다(그 사람만 보는 자리에). 표는 이 안에만 만든다
  async home(s, title, text) {
    const o = await this.#write(s, 'notion-create-pages', { creation_mode: 'draft', allow_async: false, pages: [{ properties: { title }, content: esc(text) }] });
    const p = this.#made(o);
    Object.assign(s, { page: p.id, url: p.url });
    this.keep(s);
  }

  #made(o) {
    const p = o.data?.pages?.[0], id = HEX.test(plain(p?.id)) ? plain(p.id) : pageIdOf(p?.url);
    if (!id) throw missing('pages[0].id');
    return { id, url: safeUrl(p.url, id) };
  }

  async call(s, method, p, body = {}) {
    const [, kind, id = '', sub = ''] = /^\/(\w+)(?:\/([0-9a-f]{32}))?(?:\/(\w+))?$/.exec(p) || [];
    switch (`${method} ${[kind, id && ':id', sub].filter(Boolean).join('/')}`) {
      case 'POST databases': return this.#makeTable(s, body);
      case 'GET databases/:id': return this.#table(s, id);
      case 'POST data_sources/:id/query': return this.#query(s, id, body);
      case 'POST pages': return this.#add(s, body);
      case 'GET pages/:id': return this.#page(s, id);
      case 'GET pages/:id/markdown': return this.#body(s, id);
      case 'PATCH pages/:id': return this.#set(s, id, body.properties);
      case 'PATCH blocks/:id/children': return this.#append(s, id, body.children);
      default: throw foreign();
    }
  }

  // 우리 표의 줄인가. → 그 표. 앱을 껐다 켜도 우체통과 부탁함이 적어 둔 줄은 안다
  #mine(s, id) {
    const source = this.rows.get(id) || this.rowOf(id), t = source && s.tables.find((x) => x.source === source);
    if (!t) throw foreign();
    return t;
  }

  async #makeTable(s, { parent, title, initial_data_source: { properties } }) {
    if (!s.page || plain(parent?.page_id) !== s.page) throw foreign();
    const { raw } = await this.#write(s, 'notion-create-database', { parent: { type: 'page_id', page_id: s.page }, title: word(title), schema: `CREATE TABLE (${Object.entries(properties).map(([n, v]) => `${sqlName(n)} ${columnOf(v)}`).join(', ')})` });
    const source = sourcesIn(raw), tag = /<database\b[^>]*?\burl=\\?"(?:\{\{)?([^"\\}]+)/.exec(raw);
    const ids = tag ? [pageIdOf(tag[1])].filter(Boolean) : pagesIn(raw).filter((x) => x !== s.page && !source.includes(x));
    if (source.length !== 1) throw missing('data-source url');
    if (ids.length !== 1) throw missing('database url');
    s.tables.push({ id: ids[0], source: source[0], cols: Object.fromEntries(Object.entries(properties).map(([n, v]) => [n, Object.keys(v)[0]])), views: {}, tried: {} });
    this.keep(s);
    return { id: ids[0], url: safeUrl(tag?.[1], ids[0]), data_sources: [{ id: source[0] }] };
  }

  async #table(s, id) {
    if (!s.tables.some((t) => t.id === id)) throw foreign();
    const d = await this.#fetch(s, id), list = sourcesIn(d.text);
    return { id, parent: { type: 'page_id', page_id: s.page }, in_trash: trashed(d), ...(list.length ? { data_sources: list.map((x) => ({ id: x })) } : {}) };
  }

  // 저장한 보기로 읽는다(요금제의 조회 한도에 들지 않는다). 고르기·차례마다 보기 하나를 처음 읽을 때 만든다
  async #view(s, t, key) {
    if (!t.views[key]) {
      const now = viewsIn((await this.#fetch(s, t.id)).text), last = t.tried[key]; // 이미 있는 보기: 새로 만든 보기를 가려내려고
      if (last && !last.done) { // 전에 만들었는지 모른 채 끊겼다: 그 뒤에 하나가 생겼으면 그게 우리 보기다(읽은 줄은 앱이 다시 거르니 다른 보기여도 틀린 줄을 가져오지 않는다)
        const born = now.filter((x) => !last.old.includes(x) && !Object.values(t.views).includes(x));
        if (born.length === 1) { t.views[key] = born[0]; last.done = true; this.keep(s); return `https://www.notion.so/${t.id}?v=${t.views[key]}`; }
      }
      if (last && this.now() - last.at < (last.done ? VIEW_AGAIN_MS : VIEW_LOST_MS)) throw oops(tr('노션 표에 앱이 쓸 보기를 만들지 못했어. 조금 뒤에 다시 해 볼게.'), 0, true);
      const old = now;
      t.tried[key] = { at: this.now(), old };
      this.keep(s);
      let o;
      try { o = await this.#write(s, 'notion-create-view', { database_id: t.id, data_source_id: t.source, name: tr('오피스 크루가 읽는 보기'), type: 'table', ...(key ? { configure: key } : {}) }); } catch (e) { if (e.sure) { delete t.tried[key]; this.keep(s); } throw e; }
      const made = viewsIn(o.raw).filter((x) => !old.includes(x));
      const id = made.length ? (made.length === 1 ? made[0] : '') : plain(o.data?.view_id || o.data?.view?.id || o.data?.id);
      if (!HEX.test(id) || [t.id, t.source].includes(id)) throw missing('view url');
      t.views[key] = id;
      t.tried[key].done = true;
      this.keep(s);
    }
    return `https://www.notion.so/${t.id}?v=${t.views[key]}`;
  }

  async #query(s, source, body) {
    const t = s.tables.find((x) => x.source === source);
    if (!t) throw foreign();
    const key = viewConfig(t, body), view_url = await this.#view(s, t, key);
    let data;
    try { ({ data } = await this.#tool(s, 'notion-query-data-sources', { data: { mode: 'view', view_url, page_size: body.page_size || 100, ...(body.start_cursor ? { start_cursor: body.start_cursor } : {}) } })); } catch (e) {
      if ([400, 404].includes(e.notion)) { delete t.views[key]; this.keep(s); } // 보기를 지웠을 수 있다: 다음에 읽을 때 새로 만든다
      throw e;
    }
    if (!Array.isArray(data?.results)) throw missing('results');
    const list = data.results.map((x) => [pageIdOf(x?.url) || (HEX.test(plain(x?.id)) ? plain(x.id) : ''), x]).filter(([id]) => id);
    if (data.results.length && !list.length) throw missing('results[].url');
    // 고르는 칸이 줄에 없다: 비어서 뺀 것인지 이름을 바꾼 것인지 표에서 확인한다(이름이 바뀌었는데 모르고 다 새 일로 읽지 않게)
    const need = filtered(body.filter);
    if (list.some(([, x]) => need.some((n) => !(n in x)))) {
      const have = await this.#columns(s, t, need);
      if (!need.every((n) => have.has(n))) throw refusal(400);
    }
    const editedAt = columnBy(t, 'last_edited_time'), show = Object.keys(t.cols).filter((n) => t.cols[n] === 'title' || need.includes(n));
    const results = [];
    for (const [id, x] of list) {
      this.rows.set(id, source);
      if (!passes(body.filter, x)) continue;
      let edited = iso(x[editedAt]), unread = '';
      if (!edited && editedAt) { // 고친 때가 줄에 없다: 페이지에서 읽는다. 거기에도 없으면 다 적은 글인지 알 수 없다
        const row = JSON.stringify(x), f = this.undated.get(id);
        if (f?.row === row && this.now() - f.at < BAD_AGAIN_MS) unread = f.why; // 칸이 그대로면 저절로 확인할 때마다 또 부르지 않는다(사용자가 누른 확인은 이 기록을 비우고 온다)
        else {
          try {
            edited = iso((await this.#fetch(s, id)).page_last_edited_at);
            if (!edited) throw missing('page_last_edited_at');
            this.undated.delete(id);
          } catch (e) {
            if (e.login || !(e.columns || e.tooLong || [400, 403, 404].includes(e.notion))) throw e;
            unread = e.message; // 이 줄만 못 읽는다: 우체통이 건너뛰고 말해 준다
            this.undated.set(id, { at: this.now(), row, why: unread });
          }
        }
      }
      results.push({ id, url: safeUrl(x.url, id), created_time: iso(x[columnBy(t, 'created_time')]), last_edited_time: edited, ...(unread ? { unread } : {}), properties: Object.fromEntries(show.map((n) => [n, cell(n, t.cols[n], x[n])])) });
    }
    return { results, has_more: data.has_more === true, next_cursor: data.next_cursor };
  }

  // 표에 지금 있는 칸 이름. 찾는 칸(need)이 다 있었으면 5분 동안 다시 묻지 않는다(답 칸이 빈 줄을 볼 때마다 부르지 않게)
  async #columns(s, t, need) {
    const old = this.seen.get(t.source);
    if (old && this.now() - old.at < 5 * 60_000 && need.every((n) => old.names.has(n))) return old.names;
    const { text } = await this.#fetch(s, `collection://${t.source.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')}`);
    const names = new Set(Object.keys(t.cols).filter((n) => [JSON.stringify(n), sqlName(n)].some((x) => text.includes(x))));
    if (!names.size) throw missing('schema');
    this.seen.set(t.source, { at: this.now(), names });
    return names;
  }

  async #page(s, id) {
    const t = this.#mine(s, id), d = await this.#fetch(s, id);
    if (trashed(d)) return { id, in_trash: true, properties: {} };
    const x = openPage(d.text);
    if (!x.props) throw missing('properties');
    if (x.source !== t.source) throw foreign(); // 줄을 다른 표나 표 밖으로 옮겼다
    this.last = { id, at: this.now(), page: x, truncated: d.truncated === true };
    const show = Object.keys(t.cols).filter((n) => ['title', 'select', 'rich_text'].includes(t.cols[n])), empty = show.filter((n) => !(n in x.props));
    const have = empty.length ? await this.#columns(s, t, empty) : null; // 없는 칸: 비어서 뺀 것이면 빈 칸으로, 이름이 바뀌었으면 없는 채로 준다
    return { id, in_trash: false, url: safeUrl(d.url, id), last_edited_time: iso(d.page_last_edited_at), properties: Object.fromEntries(show.filter((n) => n in x.props || have.has(n)).map((n) => [n, cell(n, t.cols[n], x.props[n])])) };
  }

  // 줄이 아직 우리 표에 있는지 보고 그 페이지를 준다(방금 읽었으면 그것으로). 읽기도 쓰기도 이걸 지난다:
  // 줄을 공유한 표로 옮겼을 때 답이 거기에 적히지 않게
  async #still(s, id) {
    const t = this.#mine(s, id);
    if (this.last?.id !== id || this.now() - this.last.at > 5000) {
      const d = await this.#fetch(s, id);
      if (trashed(d)) throw refusal(404);
      this.last = { id, at: this.now(), page: openPage(d.text), truncated: d.truncated === true };
    }
    if (this.last.page.source !== t.source) throw foreign();
    return this.last;
  }

  async #body(s, id) {
    const { page, truncated } = await this.#still(s, id);
    if (page.markdown === null) throw missing('content');
    return { markdown: page.markdown, truncated };
  }

  #values(properties) { return Object.fromEntries(Object.entries(properties).map(([n, v]) => [n, v.select ? v.select.name : word(v.title || v.rich_text)])); }

  async #set(s, id, properties) {
    await this.#still(s, id);
    await this.#write(s, 'notion-update-page', { page_id: id, command: 'update_properties', properties: this.#values(properties) });
    return { id };
  }

  async #append(s, id, children) {
    await this.#still(s, id);
    await this.#write(s, 'notion-update-page', { page_id: id, command: 'insert_content', content: markdownOf(children) });
    return { results: [] };
  }

  async #add(s, { parent, properties, children }) {
    const source = plain(parent?.data_source_id);
    if (!s.tables.some((t) => t.source === source)) throw foreign();
    const p = this.#made(await this.#write(s, 'notion-create-pages', { allow_async: false, parent: { type: 'data_source_id', data_source_id: source }, pages: [{ properties: this.#values(properties), content: markdownOf(children) }] }));
    this.rows.set(p.id, source);
    return p;
  }
}
