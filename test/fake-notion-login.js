// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 메모리 노션 로그인 서버(결정 0062): OAuth(등록·허용·토큰 바꾸기·풀기)와 MCP 도구 가운데 앱이 쓰는 것만 안다. 바깥 접속 0.
// 도구의 입력은 노션이 알려 주는 입력 모양대로 검사하고, 답은 노션이 문서에 적은 모양을 흉내 낸다(실제 서버의 답을 받아 본 것은 아니다)
import { createHash } from 'node:crypto';
import { hex } from './fake-notion.js';

export const HOST = 'https://mcp.notion.com';
const dash = (id) => id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const plain = (id) => String(id || '').replace(/-/g, '');
const unquote = (s) => s.slice(1, -1).replaceAll(s[0] + s[0], s[0]);

// CREATE TABLE ("이름" TYPE, "상태" SELECT('새 일':blue, …)) → { 이름: { type, options } }
function parseTable(sql) {
  const body = /^CREATE TABLE \(([\s\S]*)\)$/.exec(sql)?.[1];
  const cols = {};
  let rest = body;
  while (rest) {
    const m = /^("(?:[^"]|"")+") (TITLE|RICH_TEXT|CREATED_TIME|LAST_EDITED_TIME|SELECT\(((?:'(?:[^']|'')*':[a-z]+(?:, )?)+)\))(?:, |$)/.exec(rest);
    if (!m) throw new Error(`못 읽는 표 정의: ${rest}`);
    cols[unquote(m[1])] = m[3] ? { type: 'SELECT', options: [...m[3].matchAll(/('(?:[^']|'')*'):[a-z]+/g)].map((x) => unquote(x[1])) } : { type: m[2] };
    rest = rest.slice(m[0].length);
  }
  return cols;
}

export function fakeLogin() {
  const n = {
    calls: [], http: [], clients: new Map(), codes: new Map(), grants: [], revoked: [], pages: new Map(), dbs: [], rows: new Map(), views: new Map(), tasks: new Map(), count: 100,
    fail: null, // (도구 이름, 입력) → 응답(Response) | { error } | Error | null
    http401: 0, // 토큰이 맞아도 이만큼 401 로 답한다
    meta: {}, // 로그인 정보에 덮어쓸 값
    token: null, // (보낸 값) → Response | Error | Promise | null
    sse: false, async: 0, // 뒤로 미룬 일이 끝나기까지 물어봐야 하는 횟수
    ttl: 28_800, who: { user_id: 'user-1', workspace_id: 'space-1', workspace_name: '내 노션' },
    shape: (row) => row, // 보기로 준 줄의 모양을 바꾼다
    page: (x) => x, // 가져온 페이지의 답을 바꾼다
  };
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  const rand = (name) => `${name}_${createHash('sha256').update(`${name}${++n.count}`).digest('hex')}`;
  const denied = (code, message = code) => { throw Object.assign(new Error(message), { tool: { code, message } }); };

  // 브라우저에서 사용자가 하는 일: 허용 화면의 주소를 열고 허용(또는 거절)한다. → 노션이 돌려보내는 주소
  n.consent = (url, { deny = false, iss = HOST, state = null } = {}) => {
    const u = new URL(url), q = Object.fromEntries(u.searchParams);
    if (u.origin + u.pathname !== `${HOST}/authorize` || q.response_type !== 'code' || q.resource !== `${HOST}/mcp` || q.code_challenge_method !== 'S256' || !n.clients.get(q.client_id)?.includes(q.redirect_uri)) throw new Error(`허용 화면이 받지 않는 주소: ${url}`);
    const back = new URL(q.redirect_uri), code = rand('code');
    n.codes.set(code, q);
    for (const [k, v] of Object.entries({ ...(deny ? { error: 'access_denied' } : { code }), state: state ?? q.state, ...(iss ? { iss } : {}) })) back.searchParams.set(k, v);
    return back.href;
  };

  const pair = (g) => { g.access = rand('access'); g.old = g.refresh; g.refresh = rand('refresh'); return { access_token: g.access, token_type: 'bearer', expires_in: n.ttl, refresh_token: g.refresh }; };
  function token(b) {
    if (b.resource !== `${HOST}/mcp`) return json(400, { error: 'invalid_target' });
    if (b.grant_type === 'authorization_code') {
      const q = n.codes.get(b.code);
      n.codes.delete(b.code);
      if (!q || q.client_id !== b.client_id || q.redirect_uri !== b.redirect_uri || q.code_challenge !== createHash('sha256').update(b.code_verifier).digest('base64url')) return json(400, { error: 'invalid_grant' });
      const g = { client: b.client_id };
      n.grants.push(g);
      return json(200, { ...pair(g), ...n.who });
    }
    const g = n.grants.find((x) => x.client === b.client_id && !x.dead && [x.refresh, x.old].includes(b.refresh_token));
    if (!g) { for (const x of n.grants) if (x.client === b.client_id) x.dead = true; return json(400, { error: 'invalid_grant' }); }
    return json(200, pair(g));
  }

  const dbOf = (id) => n.dbs.find((d) => d.source === plain(id));
  // 답이 온 줄처럼 보이게 비서가 적는다
  n.write = (r, v) => { Object.assign(r.v, v); r.edited = new Date().toISOString(); };
  n.add = (d, v, md = '', extra = {}) => { const at = new Date().toISOString(), r = { id: hex(++n.count), db: d, v, md, below: '', created: at, edited: at, ...extra }; n.rows.set(r.id, r); return r; };
  n.box = () => n.dbs.find((d) => d.title === '오피스 크루 우체통');
  n.desk = () => n.dbs.filter((d) => d.cols['비서']).at(-1);
  n.asks = () => [...n.rows.values()].filter((r) => r.db.cols['비서']);
  const values = (r) => Object.fromEntries(Object.entries(r.db.cols).map(([k, c]) => [r.db.renamed?.[k] || k, c.type === 'CREATED_TIME' ? r.created : c.type === 'LAST_EDITED_TIME' ? r.edited : r.v[k] || '']).filter(([, v]) => v)); // 빈 칸은 빼고 준다
  const check = (d, props) => { for (const [k, v] of Object.entries(props)) { const c = d.cols[k]; if (!c || d.renamed?.[k]) denied('validation_error', `no property ${k}`); if (c.type === 'SELECT' && v !== null && !c.options.includes(v)) denied('validation_error', `Invalid select value ${v}`); } };
  const schema = (d) => `<database url="{{https://www.notion.so/${d.id}}}" inline="false">\n<data-sources>\n<data-source url="{{collection://${dash(d.source)}}}">\n<data-source-state>\n${JSON.stringify({ name: d.title, schema: Object.fromEntries(Object.entries(d.cols).map(([k, c]) => [d.renamed?.[k] || k, { type: c.type.toLowerCase() }])) })}\n</data-source-state>\n</data-source>\n</data-sources>\n<views>\n${[...n.views].filter(([, v]) => v.db === d).map(([id, v]) => `<view url="{{view://${dash(id)}}}">\n${JSON.stringify({ name: v.name })}\n</view>`).join('\n')}\n</views>\n</database>`;

  const tools = {
    'notion-create-pages': (a) => {
      if (a.allow_async !== false || (a.creation_mode && a.parent)) denied('validation_error');
      const pages = a.pages.map((p) => {
        if (a.creation_mode === 'draft') { const x = { id: hex(++n.count), title: p.properties.title, md: p.content }; n.pages.set(x.id, x); return x; }
        const d = dbOf(a.parent.data_source_id);
        if (!d || d.trash) denied('object_not_found');
        check(d, p.properties);
        return n.add(d, { ...p.properties }, p.content);
      });
      return { pages: pages.map((x) => ({ id: dash(x.id), url: `https://www.notion.so/${x.id}`, properties: {} })) };
    },
    'notion-create-database': (a) => {
      if (!n.pages.has(plain(a.parent?.page_id))) denied('object_not_found');
      const d = { id: hex(++n.count), source: hex(++n.count), title: a.title, cols: parseTable(a.schema) };
      n.dbs.push(d);
      n.views.set(hex(++n.count), { db: d, name: 'Default view' });
      return `Created database: ${schema(d)}`;
    },
    'notion-create-view': (a) => {
      const d = dbOf(a.data_source_id);
      if (!d || plain(a.database_id) !== d.id || a.type !== 'table' || !a.name) denied('validation_error');
      const m = /^(?:FILTER "([^"]+)" IS EMPTY OR "\1" = "([^"]+)"; )?SORT BY "([^"]+)" (ASC|DESC)$/.exec(a.configure);
      if (!m) denied('validation_error', `못 읽는 보기 설정: ${a.configure}`);
      const id = hex(++n.count);
      n.views.set(id, { db: d, name: a.name, col: m[1], want: m[2], down: m[4] === 'DESC' });
      return `Created view.\n<view url="{{view://${dash(id)}}}">\n${JSON.stringify({ name: a.name })}\n</view>`;
    },
    'notion-query-data-sources': ({ data: a }) => {
      if (a?.mode !== 'view') denied('usage_limit_reached');
      const v = n.views.get(new URL(a.view_url).searchParams.get('v'));
      if (!v || v.db.trash) denied('object_not_found');
      const list = [...n.rows.values()].filter((r) => r.db === v.db && !r.trash && (!v.col || !r.v[v.col] || r.v[v.col] === v.want));
      if (v.down) list.reverse();
      const at = Number(a.start_cursor) || 0, end = at + a.page_size;
      return { results: list.slice(at, end).map((r) => n.shape({ ...values(r), url: `https://app.notion.com/p/${r.id}` }, r)), has_more: list.length > end, ...(list.length > end ? { next_cursor: String(end) } : {}) };
    },
    'notion-fetch': (a) => {
      const id = plain(String(a.id).replace(/^collection:\/\//, '')), d = n.dbs.find((x) => [x.id, x.source].includes(id)), r = n.rows.get(id);
      if (d && !d.trash) return { title: d.title, url: `https://www.notion.so/${d.id}`, text: schema(d) };
      if (!r || r.trash) denied('object_not_found');
      const md = [r.md, r.below].filter(Boolean).join('\n');
      return n.page({ metadata: { type: 'page' }, title: r.v['할 일'] || '', url: `https://www.notion.so/${r.id}`, page_last_edited_at: r.edited, ...(r.truncated ? { truncated: true } : {}),
        text: `Here is the result of "fetch":\n<page url="{{https://www.notion.so/${r.id}}}">\n<ancestor-path>\n<parent-data-source url="{{collection://${dash(r.db.source)}}}" name="${r.db.title}"/>\n</ancestor-path>\n<properties>\n${JSON.stringify(values(r))}\n</properties>\n${md ? `<content>\n${md}\n</content>` : '<blank-page>This page is blank.</blank-page>'}\n</page>` }, r);
    },
    'notion-update-page': (a) => {
      const r = n.rows.get(plain(a.page_id));
      if (!r || r.trash) denied('object_not_found');
      if (a.command === 'update_properties') { check(r.db, a.properties); n.write(r, a.properties); } else if (a.command === 'insert_content') { r.md += `${r.md ? '\n' : ''}${a.content}`; r.edited = new Date().toISOString(); } else denied('validation_error');
      return { page_id: dash(r.id) };
    },
  };

  function mcp(init) {
    const h = init.headers, m = JSON.parse(init.body), { name, arguments: a, _meta: meta } = m.params;
    const g = n.grants.find((x) => !x.dead && x.access && h.Authorization === `Bearer ${x.access}`);
    if (!g || (n.http401 > 0 && n.http401--)) return new Response('', { status: 401, headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"' } });
    if (h['MCP-Protocol-Version'] !== '2026-07-28' || meta?.['io.modelcontextprotocol/protocolVersion'] !== '2026-07-28' || h['Mcp-Method'] !== m.method || h['Mcp-Name'] !== name || !/application\/json/.test(h.Accept) || !/text\/event-stream/.test(h.Accept)) return json(400, { jsonrpc: '2.0', id: m.id, error: { code: -32600, message: 'bad headers' } });
    n.calls.push({ name, a });
    let result, out = n.fail?.(name, a);
    if (out instanceof Error) throw out;
    if (out instanceof Response) return out;
    try {
      if (out?.error) throw Object.assign(new Error('x'), { tool: out.error });
      if (name === 'notion-get-async-task') {
        const k = n.tasks.get(a.task_id);
        out = k.left-- > 0 ? { object: 'async_task', id: a.task_id, status: 'running', poll_after_seconds: 1 } : k.error ? { object: 'async_task', id: a.task_id, status: 'failed', error: k.error } : { object: 'async_task', id: a.task_id, status: 'succeeded', result: k.out };
      } else {
        out = tools[name](a);
        if (n.async && name === 'notion-update-page') { const id = rand('task'); n.tasks.set(id, { left: n.async - 1, out }); out = { async_task: { object: 'async_task', id, status: 'queued', poll_after_seconds: 1 } }; }
      }
      result = { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out) }] };
    } catch (e) {
      if (!e.tool) throw e;
      result = { isError: true, structuredContent: { error: e.tool }, content: [{ type: 'text', text: JSON.stringify({ error: e.tool }) }] };
    }
    const reply = JSON.stringify({ jsonrpc: '2.0', id: m.id, result });
    if (!n.sse) return new Response(reply, { status: 200, headers: { 'Content-Type': 'application/json' } });
    // 줄기: 딴 알림이 먼저 오고, 답이 글자 중간에서 끊겨 오고, 답이 온 뒤에도 줄기를 닫지 않는다
    const bytes = new TextEncoder().encode(`: ping\r\n\r\nevent: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\n\nevent: message\ndata: ${reply}\n\n`);
    return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 101) c.enqueue(bytes.slice(i, i + 101)); } }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  }

  n.fn = async (url, init = {}) => {
    const u = new URL(url), p = u.pathname, form = () => Object.fromEntries(new URLSearchParams(init.body));
    n.http.push({ url, method: init.method || 'GET', body: init.body || '' });
    if (u.origin !== HOST) throw new Error(`모르는 바깥 주소: ${url}`);
    if (p === '/.well-known/oauth-authorization-server') return json(200, { issuer: HOST, authorization_endpoint: `${HOST}/authorize`, token_endpoint: `${HOST}/token`, registration_endpoint: `${HOST}/register`, revocation_endpoint: `${HOST}/revoke`, code_challenge_methods_supported: ['plain', 'S256'], ...n.meta });
    if (p === '/register') { const b = JSON.parse(init.body); if (b.token_endpoint_auth_method !== 'none') return json(400, {}); const id = rand('client'); n.clients.set(id, b.redirect_uris); return json(201, { client_id: id }); }
    if (p === '/token') { const b = form(), f = await n.token?.(b); if (f instanceof Error) throw f; return f || token(b); }
    if (p === '/revoke') { const b = form(); n.revoked.push(b.token); for (const g of n.grants) if ([g.refresh, g.old, g.access].includes(b.token)) g.dead = true; return json(200, {}); }
    if (p === '/mcp') return mcp(init);
    return json(404, {});
  };
  return n;
}
