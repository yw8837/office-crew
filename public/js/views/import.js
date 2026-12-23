// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 세션 불러오기 창: Claude Code·Codex CLI에서 하던 대화를 골라 앱 세션으로 가져온다(원래 기록은 읽기만)
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { html, Modal, Icon, ProviderChip, Toggle, ago } from '../ui.js';
import { get, post } from '../api.js';
import { onServerEvent } from '../state.js';
import { t, locale } from '../i18n/index.js';

const BATCH_MAX = 100; // 한 번에 불러오는 기록 수(서버와 같다)

// 화면 문구(현재 언어로 매번 만든다)
const L = () => ({
  title: t('다른 AI에서 세션 불러오기'),
  intro: t('Claude Code·Codex CLI에서 하던 대화를 골라 여기서 이어서 할 수 있어. 불러올 때 원래 기록은 읽기만 해. Claude는 갈래(포크)로 이어가서 원래 기록이 그대로 남고, Codex는 같은 대화에 이어 붙어(Codex에서도 계속 볼 수 있어).'),
  tabAll: t('전체'),
  tabClaude: 'Claude',
  tabCodex: 'Codex',
  search: t('제목·폴더·내용으로 검색'),
  loading: t('기록 찾는 중…'),
  refreshing: t('찾는 중…'),
  empty: t('불러올 기록이 없어. 이 PC에서 Claude Code나 Codex CLI를 쓴 적이 있는지 확인해줘.'),
  emptyQuery: (q) => t('‘{q}’에 맞는 기록이 없어.', { q }),
  emptyTab: t('이 탭에는 기록이 없어.'),
  loadFail: (e) => t('목록을 못 불러왔어: {e}', { e }),
  retry: t('다시 시도'),
  importBtn: t('불러오기'),
  importing: t('불러오는 중…'),
  importFail: (e) => t('불러오기 실패: {e}', { e }),
  noSessionId: t('서버 응답에 세션 id가 없어.'),
  noFolder: t('(폴더 정보 없음)'),
  folderMissing: t('폴더 없음'),
  folderMissingTip: t('원래 프로젝트 폴더가 이 PC에 없어. 새 작업 폴더에서 최근 대화를 넣어 맥락을 이어가.'),
  archived: t('보관됨'),
  archivedTip: t('Codex 보관함에 있는 기록이야.'),
  messages: (n, approx) => (approx ? t('메시지 {n}개 이상', { n }) : t('메시지 {n}개', { n })),
  groupCount: (n) => t('{n}개', { n }),
  noPreview: t('(미리보기 없음)'),
  close: t('닫기'),
  updated: (d) => t('마지막 활동 {d}', { d }),
  pick: (title) => t('{title} 고르기', { title }),
  pickAll: (folder) => t('{folder} 폴더 모두 고르기', { folder }),
  importPicked: (n) => t('고른 {n}개 불러오기', { n }),
  thinking: t('생각 글도 불러오기'),
  thinkingTip: t('원본 기록에 평문으로 남은 생각 글만 접어서 보여 주고, 다른 AI에게 넘기는 파일에도 참고로 실어. 서명·암호화된 생각 데이터는 싣지 않아.'),
  batchFail: (ok, n, list) => t('{ok}개는 불러왔고 {n}개는 못 불러왔어: {list}', { ok, n, list }),
  batchProgress: (done, total) => t('불러오는 중… {done}/{total}', { done, total }),
  tooMany: (n, max) => t('한 번에 {max}개까지 불러올 수 있어. 지금 {n}개를 골랐으니 {max}개 이하로 줄여 줘.', { n, max }),
  skipped: (n) => t('{n}개는 한 번에 불러올 수 있는 수를 넘어 건너뛰었어.', { n }),
  batchRunning: t('일괄 불러오기가 돌고 있어. 끝나면 다시 고를 수 있어.'),
});

const keyOf = (it) => `${it.source}:${it.id}`;

export function ImportModal({ onClose, onImported }) {
  const T = L();
  const [q, setQ] = useState('');
  const [tab, setTab] = useState('all');
  const [items, setItems] = useState(null); // null = 처음 불러오는 중
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(''); // 불러오는 중인 항목
  const [importErr, setImportErr] = useState('');
  const [reload, setReload] = useState(0);
  const [picked, setPicked] = useState(() => new Set()); // 고른 기록(source:id)
  const [think, setThink] = useState(false); // 생각 글도 불러오기(기본 꺼짐)
  const [prog, setProg] = useState(null); // 일괄 불러오기 진행 { id, done, total }
  const job = useRef(null); // 이 창이 기다리는 일괄 작업 id
  const seq = useRef(0);

  // 검색어가 바뀌면 잠깐 기다렸다가 서버에 다시 묻는다(늦게 온 옛 응답은 버림)
  useEffect(() => {
    const my = ++seq.current;
    setLoading(true);
    setErr('');
    const timer = setTimeout(async () => {
      try {
        const r = await get(`/api/import/list?q=${encodeURIComponent(q.trim())}`);
        if (my !== seq.current) return;
        setItems(Array.isArray(r) ? r : r?.items || []);
      } catch (e) {
        if (my !== seq.current) return;
        setErr(e.message);
        setItems((cur) => cur || []);
      }
      if (my === seq.current) setLoading(false);
    }, q.trim() ? 250 : 0);
    return () => clearTimeout(timer);
  }, [q, reload]);

  const list = items || [];
  const counts = useMemo(() => ({
    all: list.length,
    claude: list.filter((x) => x.source === 'claude').length,
    codex: list.filter((x) => x.source === 'codex').length,
  }), [items]);

  // 프로젝트 폴더별로 묶는다(목록이 최신순이라 묶음도 최근 활동 순)
  const groups = useMemo(() => {
    const m = new Map();
    for (const it of list) {
      if (tab !== 'all' && it.source !== tab) continue;
      const k = it.cwd || '';
      if (!m.has(k)) m.set(k, { cwd: k, exists: !!it.cwdExists, items: [] });
      m.get(k).items.push(it);
    }
    return [...m.values()];
  }, [items, tab]);

  const doImport = async (it) => {
    setBusy(keyOf(it));
    setImportErr('');
    try {
      const r = await post('/api/import', { source: it.source, id: it.id, thinking: think });
      if (!r?.sessionId) throw new Error(T.noSessionId);
      onImported?.(r.sessionId, 1);
    } catch (e) {
      setImportErr(T.importFail(e.message));
    } finally {
      setBusy('');
    }
  };

  // 여러 개 고르기(같은 프로젝트의 세션들을 한 번에): 고른 것마다 세션 하나씩 만든다. 지금 탭·검색에 보이는 것만 센다(안 보이는 것이 섞이지 않게)
  const byKey = useMemo(() => new Map(list.map((it) => [keyOf(it), it])), [items]);
  const pickedItems = [...picked].map((k) => byKey.get(k)).filter((it) => it && (tab === 'all' || it.source === tab));
  const tooMany = pickedItems.length > BATCH_MAX;
  const flip = (keys, on) => setPicked((cur) => { const n = new Set(cur); for (const k of keys) { if (on) n.add(k); else n.delete(k); } return n; });
  // 일괄 불러오기는 서버 뒤에서 돈다: 진행은 importBatch 이벤트로 받고, 끝나면 결과를 본다
  const finish = (j) => {
    job.current = null;
    setProg(null);
    setBusy('');
    const res = j.results || [];
    const ok = res.filter((x) => x.ok && x.sessionId);
    const bad = res.filter((x) => !x.ok);
    if (!bad.length && !j.skipped && ok.length) { onImported?.(ok[0].sessionId, ok.length); return; }
    flip(ok.map((x) => `${x.source}:${x.id}`), false);
    const msgs = [];
    if (bad.length) msgs.push(T.batchFail(ok.length, bad.length, bad.map((x) => `${byKey.get(`${x.source}:${x.id}`)?.title || x.id} (${x.error})`).join(', ')));
    if (j.skipped) msgs.push(T.skipped(j.skipped));
    setImportErr(msgs.join(' '));
  };
  const follow = (j) => {
    if (!j?.id) return;
    if (j.running) { job.current = j.id; setBusy('batch'); setProg({ id: j.id, done: j.done || 0, total: j.total || 0 }); return; }
    if (job.current === j.id) finish(j);
  };
  const latest = useRef(follow);
  latest.current = follow; // 이벤트는 처음 한 번 구독하니, 받을 때는 지금 그림의 follow(지금 목록·문구)를 쓴다
  useEffect(() => {
    // 창을 열 때 이미 도는 일괄 작업이 있으면 그 진행을 보여 주고 단추를 막는다
    get('/api/import/batch').then((j) => { if (j?.running) latest.current(j); }).catch(() => {});
    return onServerEvent((type, d) => { if (type === 'importBatch' && d?.id && (job.current === d.id || d.running)) latest.current(d); });
  }, []);
  const doBatch = async () => {
    if (!pickedItems.length || tooMany || busy) return;
    setBusy('batch');
    setImportErr('');
    try {
      const r = await post('/api/import/batch', { items: pickedItems.map((it) => ({ source: it.source, id: it.id })), thinking: think });
      job.current = r?.id || null;
      if (!r?.running) { finish(r || {}); return; }
      setProg({ id: r.id, done: r.done || 0, total: r.total || 0 });
      // 응답이 오기 전에 끝났을 수도 있어서 한 번 더 본다(끝난 이벤트를 놓치지 않게)
      const now = await get('/api/import/batch');
      if (now?.id === r.id && !now.running && job.current === r.id) finish(now);
    } catch (e) {
      job.current = null;
      setProg(null);
      setBusy('');
      setImportErr(T.importFail(e.message));
    }
  };

  const Row = (it) => html`<div class="li-row" key=${keyOf(it)}>
    <input type="checkbox" aria-label=${T.pick(it.title)} checked=${picked.has(keyOf(it))} disabled=${!!busy} onChange=${(e) => flip([keyOf(it)], e.target.checked)} />
    <div class="grow">
      <div class="t ellipsis" title=${it.title}>${it.title}</div>
      <div class="d ellipsis" title=${it.preview || ''}>${it.preview || T.noPreview}</div>
      <div class="row small muted" style="gap:6px;margin-top:4px;flex-wrap:wrap">
        <${ProviderChip} id=${it.source} />
        <span title=${new Date(it.updatedAt).toLocaleString(locale())}>${T.updated(ago(it.updatedAt))}</span>
        <span>${T.messages(it.messageCount, it.messageCountApprox)}</span>
        ${it.archived && html`<span class="chip" title=${T.archivedTip}>${T.archived}</span>`}
      </div>
    </div>
    <button class="btn sm primary" disabled=${!!busy} onClick=${() => doImport(it)}>
      ${busy === keyOf(it) ? html`<span class="spin"></span> ${T.importing}` : html`<${Icon} name="download" /> ${T.importBtn}`}
    </button>
  </div>`;

  // 폴더 체크박스: 폴더마다 이름이 다르고, 일부만 골랐으면 중간 상태(indeterminate)로 보인다
  const Group = (g) => {
    const n = g.items.filter((it) => picked.has(keyOf(it))).length;
    const all = n === g.items.length;
    const label = T.pickAll(g.cwd || T.noFolder);
    return html`<div key=${g.cwd || '-'} style="margin-bottom:14px">
    <div class="row small" style="gap:6px;margin:0 2px 6px">
      <input type="checkbox" aria-label=${label} title=${label} disabled=${!!busy} checked=${all} ref=${(el) => { if (el) el.indeterminate = n > 0 && !all; }}
        onChange=${(e) => flip(g.items.map(keyOf), e.target.checked)} />
      <${Icon} name="folder" size=${14} />
      <span class="mono ellipsis" style="flex:1;min-width:0" title=${g.cwd}>${g.cwd || T.noFolder}</span>
      ${g.cwd && !g.exists && html`<span class="chip warn" title=${T.folderMissingTip}><${Icon} name="alert" size=${12} /> ${T.folderMissing}</span>`}
      <span class="muted">${T.groupCount(g.items.length)}</span>
    </div>
    ${g.cwd && !g.exists && html`<div class="warnbox" style="margin-bottom:6px">${T.folderMissingTip}</div>`}
    <div class="list">${g.items.map(Row)}</div>
  </div>`;
  };

  let body;
  if (items === null) body = html`<div class="empty"><span class="spin"></span> ${T.loading}</div>`;
  else if (err && !list.length) {
    body = html`<div class="empty">
      <p>${T.loadFail(err)}</p>
      <button class="btn" onClick=${() => setReload((n) => n + 1)}><${Icon} name="refresh" /> ${T.retry}</button>
    </div>`;
  } else if (!list.length) body = html`<div class="empty">${q.trim() ? T.emptyQuery(q.trim()) : T.empty}</div>`;
  else if (!groups.length) body = html`<div class="empty">${T.emptyTab}</div>`;
  else body = groups.map(Group);

  // width:0 + min-width:100%: 긴 경로·미리보기(줄바꿈 없음)가 모달 폭을 화면 밖으로 밀지 않게(배경이 grid라 내용 폭을 따라감)
  // 생각 스위치: 스위치 자체가 이름표(label)라서 바깥을 label 로 감싸지 않는다. 설명은 글로 보이게 두고 스위치에 aria-describedby 로 잇는다
  const foot = html`<div style="margin-right:auto;min-width:0;max-width:60%">
      <div class="row small" style="gap:8px"><${Toggle} checked=${think} onChange=${setThink} title=${T.thinking} disabled=${!!busy} describedBy="import-think-tip" /><span aria-hidden="true">${T.thinking}</span></div>
      <div id="import-think-tip" class="small muted" style="margin-top:2px">${T.thinkingTip}</div>
      ${tooMany && html`<div class="warnbox" role="status" style="margin-top:6px;padding:6px 10px">${T.tooMany(pickedItems.length, BATCH_MAX)}</div>`}
    </div>
    <button class="btn primary" disabled=${!!busy || !pickedItems.length || tooMany} title=${tooMany ? T.tooMany(pickedItems.length, BATCH_MAX) : undefined} onClick=${doBatch}>${busy === 'batch' ? html`<span class="spin"></span> ${prog ? T.batchProgress(prog.done, prog.total) : T.importing}` : html`<${Icon} name="download" /> ${T.importPicked(pickedItems.length)}`}</button>
    <button class="btn" onClick=${onClose}>${T.close}</button>`;
  return html`<${Modal} title=${T.title} onClose=${onClose} size="wide" foot=${foot}>
    <div style="width:0;min-width:100%">
    <div class="infobox" style="margin-bottom:12px">${T.intro}</div>
    <div class="row" style="margin-bottom:10px">
      <input class="input" type="search" placeholder=${T.search} value=${q} onInput=${(e) => setQ(e.target.value)} autofocus />
      ${loading && items !== null && html`<span class="muted small row" style="gap:6px;white-space:nowrap"><span class="spin"></span>${T.refreshing}</span>`}
    </div>
    <div class="tabs">
      ${[['all', T.tabAll], ['claude', T.tabClaude], ['codex', T.tabCodex]].map(([k, l]) => html`<button class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>${l} <span class="muted small">${counts[k]}</span></button>`)}
    </div>
    ${err && list.length > 0 && html`<div class="warnbox" style="margin-bottom:10px">${T.loadFail(err)}</div>`}
    ${prog && html`<div class="infobox" role="status" style="margin-bottom:10px"><span class="spin"></span> ${T.batchProgress(prog.done, prog.total)} · ${T.batchRunning}</div>`}
    ${importErr && html`<div class="warnbox" style="margin-bottom:10px">${importErr}</div>`}
    ${body}
    </div>
  </${Modal}>`;
}
