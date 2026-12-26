// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 메모리 노션: 앱이 쓰는 요청만 안다(공식 문서의 요청 모양, 2026-12-01 판). 우체통 표와 부탁함 표를 따로 담는다. 바깥 접속 0
export const TOKEN = 'ntn_test_0123456789abcdefghijkl';
export const PAGE = '0123456789abcdef0123456789abcdef';
export const hex = (n) => String(n).padStart(32, 'a');

export function fakeNotion() {
  // trash: 휴지통에 든 표에 줄을 적을 때 노션이 주는 답(404 인지 400 인지 확인하지 못해 둘 다 시험한다)
  const n = { calls: [], dbs: [], rows: new Map(), fail: null, trash: 404, count: 100, parent: { type: 'page_id', page_id: PAGE } };
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });
  const text = (s) => [{ type: 'text', plain_text: s, text: { content: s } }];
  const plain = (rt) => (rt || []).map((x) => x.text?.content ?? '').join('');
  // 블록 → 마크다운 읽기(앱이 찾는 ▼ 줄이 그대로 나오게)
  const md = (r) => r.markdown ?? [...r.blocks.map((b) => (b.type === 'divider' ? '---' : b.type === 'quote' ? plain(b.quote.rich_text).split('\n').map((l) => `> ${l}`).join('\n') : `${b.type.startsWith('heading') ? '### ' : ''}${plain(b[b.type].rich_text)}`)), ...(r.below ? [r.below] : [])].join('\n');
  const view = (r) => ({ object: 'page', id: r.id, url: `https://www.notion.so/${r.id}`, created_time: r.created, last_edited_time: r.created, in_trash: !!r.trash, is_archived: false,
    properties: Object.fromEntries(Object.entries(r.db.props).filter(([k]) => !r.lost?.includes(k)).map(([k, d]) => [k, d.title ? { type: 'title', title: text(r.v[k] || '') } : d.select ? { type: 'select', select: r.v[k] ? { name: r.v[k] } : null }
      : d.rich_text ? { type: 'rich_text', rich_text: r.v[k] ? text(r.v[k]) : [] } : { type: 'created_time', created_time: r.created }])) });
  const put = (r, props) => { for (const [k, v] of Object.entries(props || {})) r.v[k] = v.select ? v.select.name : plain(v.title || v.rich_text); };
  n.add = (db, props, blocks = []) => { const r = { id: hex(++n.count), db, v: {}, blocks, below: '', created: new Date().toISOString() }; put(r, props); n.rows.set(r.id, r); return r; };
  // 부탁함 표(둘째로 만든 표)와 그 줄
  n.desk = () => n.dbs.filter((d) => d.props['비서']).at(-1);
  n.asks = () => [...n.rows.values()].filter((r) => r.db.props['비서']);
  n.fn = async (url, init) => {
    const p = new URL(url).pathname.replace('/v1', ''), b = init.body ? JSON.parse(init.body) : null;
    n.calls.push({ method: init.method, p, b });
    const f = n.fail?.(init.method, p, b);
    if (f instanceof Error) throw f;
    if (f) return json(f.status, { object: 'error', status: f.status, code: 'x', message: 'x' }, f.headers);
    if (init.headers.Authorization !== `Bearer ${TOKEN}`) return json(401, { object: 'error', code: 'unauthorized' });
    if (init.method === 'POST' && p === '/databases') {
      const d = { id: hex(++n.count), source: hex(++n.count), parent: b.parent, title: plain(b.title), props: b.initial_data_source.properties };
      n.dbs.push(d);
      return json(200, { object: 'database', id: d.id, url: `https://www.notion.so/${d.id}`, data_sources: [{ id: d.source, name: d.title }] });
    }
    if (init.method === 'POST' && p === '/pages') {
      const d = n.dbs.find((x) => x.source === b.parent.data_source_id);
      if (!d || d.trash) return json(d ? n.trash : 404, { object: 'error' });
      if ((b.children || []).length > 100 || Object.keys(b.properties).some((k) => !d.props[k])) return json(400, { object: 'error' });
      const r = n.add(d, b.properties, b.children || []);
      return n.after?.(r) || json(200, view(r));
    }
    let m = /^\/data_sources\/([0-9a-f]+)\/query$/.exec(p);
    if (m && init.method === 'POST') {
      const ok = (r) => (b.filter.or || [b.filter]).some((x) => (x.select.is_empty ? !r.v[x.property] : r.v[x.property] === x.select.equals));
      const list = [...n.rows.values()].filter((r) => r.db.source === m[1] && !r.trash && ok(r));
      if (b.sorts?.[0]?.direction === 'descending') list.reverse();
      return json(200, { object: 'list', has_more: false, next_cursor: null, results: list.slice(0, b.page_size).map(view) });
    }
    m = /^\/databases\/([0-9a-f]+)$/.exec(p);
    if (m && init.method === 'GET') { const d = n.dbs.find((x) => x.id === m[1]); return d ? json(200, { object: 'database', id: d.id, parent: n.parent, in_trash: !!d.trash, data_sources: [{ id: d.source, name: d.title }] }) : json(404, { object: 'error' }); }
    m = /^\/blocks\/([0-9a-f]+)$/.exec(p);
    if (m && init.method === 'GET') return json(200, { object: 'block', id: m[1], parent: { type: 'page_id', page_id: PAGE } });
    m = /^\/pages\/([0-9a-f]+)(\/markdown)?$/.exec(p);
    const r = m && n.rows.get(m[1]);
    if (r && m[2] && init.method === 'GET') return json(200, { object: 'page_markdown', id: r.id, markdown: md(r), truncated: !!r.truncated, unknown_block_ids: [] });
    if (r && !m[2] && init.method === 'GET') return json(200, view(r));
    if (r && !m[2] && init.method === 'PATCH') { put(r, b.properties); return json(200, view(r)); }
    m = /^\/blocks\/([0-9a-f]+)\/children$/.exec(p);
    if (m && init.method === 'PATCH') { n.rows.get(m[1])?.blocks.push(...b.children); return json(200, { object: 'list', results: [] }); }
    return json(404, { object: 'error', code: 'object_not_found' });
  };
  return n;
}
