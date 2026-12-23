// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 사이드바 검색의 "본문에서 찾은 것"(세션 본문 검색): 검색 칸에 친 말로 모든 세션의 사용자 말·에이전트 답을 서버(POST /api/search, 본문 { q })에서 찾는다.
// 질의어 규칙·상한은 ../body-search.js(서버와 같은 함수). 치기를 멈추고 SEARCH_DELAY 뒤에 한 번 묻고, 새 글자를 치면 묻던 요청을 취소하며
// 늦게 온 옛 응답은 번호(latestGate)로 버린다. 결과를 누르면(Enter·Space) 그 세션을 열고 그 메시지로 가서(진행 기록·흐름도와 같은 jump) 초점도 그 메시지로 옮긴다
import { useEffect, useRef, useState } from 'preact/hooks';
import { html, ago } from '../ui.js';
import { state, go, changed, agentById } from '../state.js';
import { post } from '../api.js';
import { t } from '../i18n/index.js';
import { NARROW_SIDE } from '../a11y.js';
import { searchQuery, latestGate, SEARCH_MIN, SEARCH_MAX, SEARCH_WORDS, SEARCH_DELAY } from '../body-search.js';
import { jump } from './mission.js';
import { tidyOf } from '../session-tidy.js';

// 간 메시지에 초점을 둔다(키보드·낭독기로 온 사람이 그 자리에서 이어 읽게). 세션을 불러오는 동안은 잠깐씩 다시 본다(2초까지).
// 초점을 받으려고 단 tabindex 는 초점이 떠나면 뗀다
function focusMsg(mid, tries = 40) {
  const el = document.querySelector(`.chat .msg-wrap[data-mid="${CSS.escape(mid)}"]`);
  if (!el) { if (tries > 0) setTimeout(() => focusMsg(mid, tries - 1), 50); return; }
  if (!el.hasAttribute('tabindex')) {
    el.setAttribute('tabindex', '-1');
    el.addEventListener('blur', () => el.removeAttribute('tabindex'), { once: true });
  }
  el.focus({ preventScroll: true }); // 자리 옮기기는 채팅의 jump 가 한다
}

function open(sid, mid) {
  jump(mid);
  go('session', sid);
  if (matchMedia(NARROW_SIDE).matches) { state.ui.side = false; changed(); }
  focusMsg(mid);
}

const who = (h) => (h.role === 'user' ? t('사용자') : agentById(h.agentId)?.name || t('삭제된 에이전트'));
const plain = (h) => `${h.pre ? '…' : ''}${h.parts.join('')}${h.post ? '…' : ''}`;

export function BodySearch({ q }) {
  const query = searchQuery(q);
  const key = query.error ? '' : query.words.join(' '); // 대소문자·공백만 바뀐 질의어는 다시 묻지 않는다
  const [res, setRes] = useState(null); // { key, data } | { key, error }
  const [retry, setRetry] = useState(0);
  const gate = useRef(null);
  gate.current ||= latestGate();
  const label = useRef(null);
  useEffect(() => {
    const my = gate.current.next(); // 질의어가 바뀌면(짧아져 안 묻는 때도) 묻던 응답은 버린다
    if (!key) return undefined;
    let ctl = null;
    const timer = setTimeout(() => {
      ctl = new AbortController();
      post('/api/search', { q: query.text }, { signal: ctl.signal })
        .then((data) => { if (gate.current.current(my)) setRes({ key, data }); })
        .catch((e) => { if (!ctl.signal.aborted && gate.current.current(my)) setRes({ key, error: e.message }); });
    }, SEARCH_DELAY);
    return () => { clearTimeout(timer); ctl?.abort(); };
  }, [key, retry]);
  if (!String(q || '').trim()) return null;

  const mine = res && res.key === key ? res : null;
  const d = mine?.data;
  const archivedIds = new Set(state.sessions.filter((x) => tidyOf(x) === 'archived').map((x) => x.id)); // 보관한 세션은 표시를 단다(결정 0049)
  const status = query.error === 'short' ? t('본문 검색은 {n}글자 이상부터야.', { n: SEARCH_MIN })
    : query.error === 'long' ? t('본문 검색은 {n}자까지야.', { n: SEARCH_MAX })
      : query.error === 'words' ? t('본문 검색은 낱말 {n}개까지야.', { n: SEARCH_WORDS })
        : !mine ? t('본문에서 찾는 중…')
          : mine.error ? t('본문을 찾지 못했어: {msg}', { msg: mine.error })
            : !d.sessions.length ? t('본문에서 찾은 게 없어.') : t('세션 {n}개에서 찾았어.', { n: d.total });
  // 다시 시도 단추는 누르면 사라지니 초점을 이 칸의 제목으로 옮긴다(키보드로 누른 사람이 자리를 잃지 않고 Tab 으로 결과에 가게)
  const again = () => { label.current?.focus(); setRes(null); setRetry((n) => n + 1); };
  // 상태 줄(찾는 중·없음·오류·짧음)은 늘 있는 한 칸(role=status)에 쓴다: 오류도 이 칸이 읽는다(칸이 비어 숨겨졌다가 다시 나타나면 낭독기가 놓칠 수 있다)
  return html`<section class="side-hits" aria-labelledby="side-hits-label">
    <div class="side-label" id="side-hits-label" tabindex="-1" ref=${label}>${t('본문에서 찾은 것')}</div>
    <div class=${`hit-note${mine?.error ? ' err' : ''}`} role="status">${status}</div>
    ${mine?.error && html`<div class="hit-note"><button type="button" class="btn sm" onClick=${again}>${t('다시 시도')}</button></div>`}
    ${d?.sessions.length > 0 && html`<ul class="hit-list">
      ${d.sessions.map((s) => html`<li class="hit-sess" key=${s.id}>
        <div class="hit-head"><span class="t" title=${s.title}>${s.title}</span>${archivedIds.has(s.id) && html`<span class="chip">${t('보관됨')}</span>`}<span class="small muted">${t('메시지 {n}개', { n: s.count })}</span></div>
        ${s.hits.map((h) => html`<button type="button" class="hit" key=${h.id} onClick=${() => open(s.id, h.id)} aria-label=${`${s.title} · ${who(h)} · ${ago(h.at)}: ${plain(h)}`}>
          <span class="hit-src">${who(h)} · ${ago(h.at)}</span>
          <span class="hit-text">${h.pre && '…'}${h.parts.map((p, i) => (i % 2 ? html`<mark>${p}</mark>` : p))}${h.post && '…'}</span>
        </button>`)}
        ${s.more > 0 && html`<div class="hit-more small muted">${t('이 세션에서 {n}개 더 맞았어.', { n: s.more })}</div>`}
      </li>`)}
    </ul>`}
    ${d?.words.length > 1 && html`<div class="hit-note">${t('낱말 {n}개 중 {k}개 이상이 든 메시지야.', { n: d.words.length, k: d.need })}</div>`}
    ${d && d.total > d.sessions.length && html`<div class="hit-note">${t('맞은 세션 {total}개 중 {n}개만 보여 줘. 낱말을 더 붙여 좁혀 봐.', { total: d.total, n: d.sessions.length })}</div>`}
    ${d?.partial && html`<div class="hit-note">${t('일부만 찾았어: 세션 {all}개 중 최근 {n}개까지 봤어.', { n: d.scanned, all: d.all })}</div>`}
    ${d?.skipped > 0 && html`<div class="hit-note">${t('너무 크거나 읽지 못한 세션 {n}개는 건너뛰었어.', { n: d.skipped })}</div>`}
  </section>`;
}
