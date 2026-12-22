// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 휴대폰 알림: 승인·결정 대기, 에이전트의 질문, 작업 끝·실패를 사용자가 정한 주소로 보낸다(기본 꺼짐). 정상으로 끝난 일은 끌 수 있다(결정 0049).
// 밖으로 나가는 알림이라 상태와 팀·에이전트·단계 이름, 숫자만 보낸다. 세션 제목은 첫 메시지로 자동으로 지어져 대화 내용이 들어 있을 수 있어 보내지 않는다
import { tr } from './i18n.js';

const TIMEOUT_MS = 10000;
const NAME_MAX = 80;
export const ASK_GAP_MS = 2 * 60000; // 질문 알림은 같은 세션에 2분에 한 번까지(그 사이 질문은 다음 알림의 질문 수에 묶인다, 결정 0049)

export function checkPhoneUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) return '';
  let u;
  try { u = new URL(url); } catch { throw Object.assign(new Error(tr('알림 주소 형식이 맞지 않아.')), { status: 400 }); }
  if (!['http:', 'https:'].includes(u.protocol)) throw Object.assign(new Error(tr('알림 주소는 http 또는 https 만 돼.')), { status: 400 });
  return url;
}

// 보낼 요청 만들기. ntfy 는 한글 제목이 헤더에서 깨지니 JSON 으로 보낸다.
// 웹훅은 흔한 서비스(Slack 의 text, Discord 의 content)가 바로 읽게 같은 글을 함께 넣는다
export function buildRequest(type, url, { title, message, status = '' }) {
  if (type === 'ntfy') {
    // 주제는 주소의 맨 끝. 직접 올린 서버의 하위 경로와 ?auth= 같은 값은 그대로 둔다
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    const topic = parts.pop();
    if (!topic) throw new Error(tr('ntfy 주소에 주제 이름이 있어야 해. 예: https://ntfy.sh/내주제'));
    return { url: `${u.origin}/${parts.map((p) => `${p}/`).join('')}${u.search}`, body: { topic, title, message } };
  }
  return { url, body: { title, message, status, text: `${title}\n${message}`, content: `${title}\n${message}` } };
}

// 알림 본문의 둘째 줄: 무엇을 기다리는지(결정 0049). 대화 내용·질문 글·오류 글은 넣지 않고, 이미 보내는 이름과 같은 급인
// 단계 이름·에이전트 이름과 숫자만 쓴다. 알 수 없으면 '' (줄을 넣지 않는다)
export function waitLine(run, store, ask = null) {
  const name = (id) => String(store?.get?.('agents', id)?.name || '').slice(0, NAME_MAX);
  if (ask) { const who = name(ask.agentId); return who ? tr('{name}의 질문 {n}개', { name: who, n: (run.asks || []).filter((a) => a.agentId === ask.agentId).length || 1 }) : ''; }
  if (run?.status !== 'waiting' || !run.hold) return '';
  const h = run.hold;
  const stage = String(run.stages?.[h.stageIndex]?.label || '').slice(0, NAME_MAX);
  if (h.reason === 'approve') return stage ? tr('{stage} 단계를 시작해도 될지', { stage }) : '';
  if (h.reason === 'error') return stage ? tr('{stage} 단계 오류 뒤에 어떻게 할지', { stage }) : '';
  if (h.reason === 'cap' && Number.isFinite(h.used) && Number.isFinite(h.cap)) return tr('호출 {used}/{cap}회', { used: h.used, cap: h.cap });
  if (h.reason === 'mission' && h.kind === 'blocked' && h.blocked?.length) return tr('막힌 일 카드 {n}개', { n: h.blocked.length });
  if (h.reason === 'mission' && h.kind === 'limit' && h.cards?.length) return tr('되풀이 상한에 닿은 일 카드 {n}개', { n: h.cards.length });
  return '';
}

export class PhoneNotify {
  constructor({ store, bus, fetchFn = (...a) => fetch(...a), onError = () => {} }) {
    Object.assign(this, { store, bus, fetchFn, onError });
    this.sent = new Set();
    this.askAt = new Map(); // 세션 id → 마지막 질문 알림 시각
    this.lastError = '';
    bus.on((type, d) => { if (type === 'run') this.#onRun(d.sessionId, d.run); });
  }

  #onRun(sessionId, run) {
    const st = this.store.settings;
    if (!st.phoneNotify || !st.phoneUrl) return;
    // 에이전트의 질문(선택창)은 실행이 도는 중에 생긴다: 아직 안 알린 질문이 있으면 한 번 알린다(결정 0049)
    const freshAsks = run.status === 'running' ? (run.asks || []).filter((a) => a?.id && !this.sent.has(`ask:${a.id}`)) : [];
    const title = freshAsks.length ? tr('에이전트가 질문했어') : {
      waiting: { approve: tr('승인이 필요해'), mission: run.hold?.kind === 'roles' ? tr('계획이 나왔어. 담당을 보고 시작을 눌러 줘') : tr('목표 판정을 보고 답해 줘'), cap: tr('목표가 호출 상한에 닿았어'), quota: tr('목표가 사용량 한도에 걸려 멈췄어'), limitcap: tr('목표가 구독 한도 상한에 닿아 시작하기 전에 물어봤어'), fork: tr('목표의 회의가 두 안으로 갈려서 골라 달래') }[run.hold?.reason] || tr('결정이 필요해'), // 목표의 판정 뒤 묻기·호출 상한(결정 0015)·한도 대기(결정 0019)·구독 한도 상한(결정 0026)
      done: tr('작업이 끝났어'),
      error: tr('작업이 실패했어'),
    }[run.status];
    if (!title) return;
    if (run.status === 'done' && st.phoneSkipDone) return; // 정상으로 끝난 일은 알리지 않기(결정 0049). 기다림·실패·질문은 그대로
    const keys = freshAsks.length ? freshAsks.map((a) => `ask:${a.id}`) : [`${run.id}:${run.status}:${run.hold?.at ?? ''}`];
    if (keys.every((k) => this.sent.has(k))) return;
    if (this.sent.size > 500) this.sent.clear();
    for (const k of keys) this.sent.add(k);
    if (freshAsks.length) {
      // 같은 세션의 질문은 2분에 한 번만: 그 사이 새 질문은 보낸 걸로 치고 넘긴다(연달아 묻는 실행이 폰을 계속 울리지 않게)
      const last = this.askAt.get(sessionId) || 0;
      if (Date.now() - last < ASK_GAP_MS) return;
      this.askAt.set(sessionId, Date.now());
      if (this.askAt.size > 500) this.askAt.clear();
    }
    const s = this.store.getSession(sessionId);
    const who = (s?.teamId && this.store.get('teams', s.teamId)?.name) || (s?.agentId && this.store.get('agents', s.agentId)?.name) || tr('오피스 크루');
    const line = waitLine(run, this.store, freshAsks.at(-1));
    this.send({ title, message: [String(who).slice(0, NAME_MAX), line].filter(Boolean).join('\n'), status: freshAsks.length ? 'ask' : run.status }).catch(() => {});
  }

  // 실패해도 작업에는 영향을 주지 않는다. 주소에 비밀이 들 수 있어 오류 글에 주소를 넣지 않는다
  async send(msg) {
    const st = this.store.settings;
    const fail = (text) => { const changed = this.lastError !== text; this.lastError = text; if (changed) this.onError(); throw new Error(text); };
    let req;
    try { req = buildRequest(st.phoneType === 'webhook' ? 'webhook' : 'ntfy', st.phoneUrl, msg); } catch (e) { fail(e.message); }
    let r;
    try {
      r = await this.fetchFn(req.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req.body), redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch { fail(tr('알림을 보내지 못했어. 주소와 인터넷 연결을 확인해줘.')); }
    if (!r.ok) fail(tr('알림 서비스가 {code} 오류로 답했어.', { code: r.status }));
    if (this.lastError) { this.lastError = ''; this.onError(); }
  }
}
