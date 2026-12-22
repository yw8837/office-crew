// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 우클릭 메뉴: 브라우저 기본 메뉴(새로 고침·인쇄·검사…) 대신 누른 자리에 맞는 앱 메뉴를 띄운다.
// 글 입력칸은 붙여넣기·맞춤법 때문에 브라우저 메뉴를 그대로 두고, Shift+우클릭은 언제나 브라우저 메뉴다.
import { state, changed, toast, agentById } from './state.js';
import { t } from './i18n/index.js';
import { post } from './api.js';
import { cutChars } from './views/rolenotes.js';
import { isOut, setOut } from './village-out.js';
import { rowItems } from './tidy-actions.js';

let menu = null;
let restore = null; // 메뉴를 닫을 때 초점을 돌려줄 곳

let backTo = null; // 고르기 화면(미루기…)이면 Esc·뒤로가 돌아갈 원래 메뉴
let anchor = null; // 메뉴를 연 자리의 요소: 그 요소를 품은 칸이 스크롤될 때만 닫는다(답이 흘러드는 대화 칸의 자동 스크롤로 닫히지 않게)
const onScroll = (e) => { if (e.target === document || !anchor?.isConnected || e.target.contains?.(anchor)) close(); };
const onLeave = () => close();
function close(keepFocus = false) {
  if (!menu) return;
  menu.remove();
  menu = null;
  removeEventListener('pointerdown', onOutside, true);
  removeEventListener('keydown', onKey, true);
  removeEventListener('scroll', onScroll, true);
  removeEventListener('resize', onLeave);
  removeEventListener('blur', onLeave);
  if (keepFocus === true) return; // 같은 자리에서 메뉴를 바꿀 때: 원래 요소로 초점을 돌렸다 오지 않는다
  backTo = null; anchor = null;
  try { restore?.focus?.({ preventScroll: true }); } catch { /* 사라진 요소 */ }
  restore = null;
}
const onOutside = (e) => { if (menu && !menu.contains(e.target)) close(); };
function onKey(e) {
  if (!menu) return;
  const items = [...menu.querySelectorAll('button')];
  const i = items.indexOf(document.activeElement);
  // Esc 는 메뉴만 닫는다(창·사이드바·패널의 Esc 처리기까지 가지 않게 전파를 막는다)
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (backTo) backTo(); else close(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
  else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
  else if (e.key === 'Tab') { e.preventDefault(); close(); }
}

const copy = (text) => {
  if (!navigator.clipboard) { toast(t('복사하지 못했어'), 'error'); return; }
  navigator.clipboard.writeText(text).then(() => toast(t('복사했어'), 'ok', 1500), () => toast(t('복사하지 못했어'), 'error'));
};
// 인용은 짧게: 6줄·400자까지만 넣고 잘렸으면 … 을 붙인다(입력칸이 인용문으로 가득 차지 않게)
const quote = (text) => {
  const lines = text.trim().split('\n').filter((l) => l.trim());
  let cut = lines.slice(0, 6).join('\n');
  const more = lines.length > 6 || cut.length > 400;
  if (cut.length > 400) cut = cut.slice(0, 400);
  return `${cut.split('\n').map((l) => `> ${l}`).join('\n')}${more ? ' …' : ''}\n\n`;
};

// 에이전트 답에서 고른 글을 그 답을 쓴 에이전트의 역할 노트에 사용자 항목으로 넣는다(400자까지, 결정 0013).
// 어느 메시지에서 골랐는지만 보낸다: 그 답이 내 PC 모델만 본 글인지(내 PC 모델 전용)는 서버가 그 메시지를 찾아 정한다
const NOTE_MAX = 400;
async function toNote({ agent, sessionId, messageId }, text) {
  const body = cutChars(text, NOTE_MAX);
  try {
    await post(`/api/agents/${agent.id}/notes/items`, { kind: 'method', text: body, source: { type: 'user', ref: `chat:${sessionId}/${messageId}` } });
    toast(body.length < text.length ? t('앞 {max}자만 {name}의 역할 노트에 적었어.', { max: NOTE_MAX, name: agent.name }) : t('{name}의 역할 노트에 적었어.', { name: agent.name }), 'ok');
  } catch (e) { toast(t('역할 노트에 적지 못했어: {msg}', { msg: e.message }), 'error'); }
}
// 고른 글이 에이전트 답 하나 안에 있으면 그 답의 에이전트와 세션·메시지 id. 아니면 null
function noteSource(msg) {
  const range = getSelection?.()?.rangeCount ? getSelection().getRangeAt(0) : null;
  if (!msg?.classList.contains('agent') || !range || !msg.contains(range.commonAncestorContainer)) return null;
  const agent = agentById(msg.getAttribute('data-agent'));
  const mid = msg.getAttribute('data-mid');
  const sessionId = state.route.id;
  const m = mid && state.sessionData[sessionId]?.messages.find((x) => x.id === mid);
  return agent && m ? { agent, sessionId, messageId: mid } : null;
}

// 누른 자리에서 메뉴 항목을 만든다. [{ label, run }] 또는 null(구분선)
export function itemsFor(target) {
  const items = [];
  const sel = String(getSelection?.() || '').trim();
  if (sel) {
    items.push({ label: t('선택한 글 복사'), run: () => copy(sel) });
    if (state.route.view === 'session') items.push({ label: t('선택한 글을 인용해서 쓰기'), run: () => { state.ui.draft = quote(sel); changed(); } });
    const from = state.route.view === 'session' ? noteSource(target.closest?.('.msg')) : null;
    if (from) items.push({ label: t('역할 노트에 적기'), run: () => toNote(from, sel) });
  }
  const link = target.closest?.('a[href]');
  if (link) items.push({ label: t('링크 주소 복사'), run: () => copy(link.href) });

  const msg = target.closest?.('.msg');
  if (msg && !msg.classList.contains('system') && !msg.classList.contains('proposal')) {
    const body = (msg.querySelector('.msg-body') || msg).innerText.trim();
    if (body) {
      if (items.length) items.push(null);
      items.push({ label: t('메시지 글 복사'), run: () => copy(body) });
      if (!sel) items.push({ label: t('이 메시지를 인용해서 쓰기'), run: () => { state.ui.draft = quote(body); changed(); } });
    }
  }

  const holder = target.closest?.('[data-agent]');
  const agent = holder && agentById(holder.getAttribute('data-agent'));
  if (agent) {
    if (items.length) items.push(null);
    if (state.route.view === 'session') items.push({ label: t('{name}에게 지시하기', { name: agent.name }), run: () => { state.ui.mentionTo = agent.id; changed(); } });
    items.push({ label: t('{name} 설정 열기', { name: agent.name }), run: () => { state.ui.editAgent = agent.id; changed(); } });
    if (state.route.view === 'session') items.push({ label: t('{name} 상태 보기', { name: agent.name }), run: () => { state.ui.inspector = agent.id; state.ui.right = true; changed(); } });
    // 마을·사무실 그림의 주민: 쉬는 동안 마을 밖에 두기(결정 0048)
    if (holder.closest('.office-root')) {
      const out = isOut(agent.id);
      items.push({ label: out ? t('{name} 마을 안에 두기', { name: agent.name }) : t('{name} 마을 밖에 두기', { name: agent.name }), run: () => setOut(agent.id, !out) });
    }
  }

  // 사이드바의 세션 줄: 이름 바꾸기·고정·끝냄·미루기·보관(결정 0049)·삭제. 더보기 메뉴와 같은 항목
  const row = !target.closest?.('.popup') && target.closest?.('[data-sid]');
  const rs = row && state.sessions.find((x) => x.id === row.getAttribute('data-sid'));
  if (rs) { if (items.length) items.push(null); items.push(...rowItems(rs)); }

  if (items.length) items.push(null);
  items.push({ label: t('새로 고침'), run: () => location.reload() });
  return items;
}

function open(x, y, items, { focus = 0, swap = false, label = '' } = {}) {
  if (swap) close(true);
  else { close(); restore = document.activeElement; backTo = null; anchor = document.elementFromPoint(x, y); }
  menu = document.createElement('div');
  menu.className = 'ctx-menu';
  menu.setAttribute('role', 'menu');
  if (label) menu.setAttribute('aria-label', label);
  for (const it of items) {
    if (!it) { const hr = document.createElement('div'); hr.className = 'ctx-sep'; hr.setAttribute('role', 'separator'); menu.append(hr); continue; }
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.textContent = it.label;
    if (it.danger) b.style.color = 'var(--err)';
    // sub 가 있는 항목(미루기…)은 같은 자리에서 그 고르기로 바꾼다. 맨 위 "뒤로"는 원래 메뉴로
    if (it.back) b.setAttribute('aria-label', t('뒤로'));
    b.addEventListener('click', () => {
      if (it.sub) {
        const at = items.indexOf(it), home = () => { backTo = null; open(x, y, items, { focus: at, swap: true }); };
        open(x, y, [{ label: `← ${t('뒤로')}`, back: true, run: home }, null, ...it.sub], { swap: true, label: it.label });
        backTo = home;
        return;
      }
      if (it.back) { it.run(); return; }
      close(); it.run();
    });
    menu.append(b);
  }
  document.body.append(menu);
  // 화면 밖으로 나가지 않게 자리를 잡는다
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
  (menu.querySelectorAll('button')[items.slice(0, focus).filter(Boolean).length] || menu.querySelector('button'))?.focus({ preventScroll: true });
  addEventListener('pointerdown', onOutside, true);
  addEventListener('keydown', onKey, true);
  addEventListener('scroll', onScroll, true);
  addEventListener('resize', onLeave);
  addEventListener('blur', onLeave);
}

const editable = (el) => !!el?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');

export function installContextMenu() {
  addEventListener('contextmenu', (e) => {
    if (e.shiftKey || e.defaultPrevented || editable(e.target)) return; // 브라우저 메뉴 그대로(이미 다른 곳에서 처리한 것도 건드리지 않는다)
    if (menu && menu.contains(e.target)) { e.preventDefault(); return; }
    e.preventDefault();
    open(e.clientX, e.clientY, itemsFor(e.target));
  });
}
