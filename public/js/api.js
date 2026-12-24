// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 서버 통신: 토큰 헤더, JSON, 업로드, SSE(자동 재연결)
import { t } from './i18n/index.js';

const token = document.querySelector('meta[name="office-token"]')?.content || '';

const OFFLINE = () => t('서버에 연결할 수 없어. 오피스 크루가 켜져 있는지 확인해줘.');

// signal: 화면이 취소할 수 있는 요청(세션 본문 검색). 취소되면 연결 오류 대신 받은 AbortError 를 그대로 던진다
export async function api(method, path, body, { signal } = {}) {
  let r;
  try {
    r = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Office-Token': token },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (e) { if (signal?.aborted) throw e; throw new Error(OFFLINE()); }
  if (r.status === 401) { location.reload(); throw new Error(t('토큰 만료')); }
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  // 오류 본문도 같이 넘긴다(목표 카드 확인이 어긋나면 서버가 지금 초안을 같이 준다)
  if (!r.ok) throw Object.assign(new Error(data?.error || t('요청 실패 ({status})', { status: r.status })), { status: r.status, data });
  return data;
}

export const get = (p) => api('GET', p);
export const post = (p, b = {}, opts) => api('POST', p, b, opts);
export const put = (p, b = {}) => api('PUT', p, b);
export const patch = (p, b = {}) => api('PATCH', p, b);
export const del = (p) => api('DELETE', p);

export async function upload(file) {
  let r;
  try {
    r = await fetch('/api/uploads', {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name || 'pasted.png'), 'X-Office-Token': token },
      body: file,
    });
  } catch { throw new Error(OFFLINE()); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || t('업로드 실패'));
  return data;
}

export const uploadUrl = (id) => `/api/uploads/${id}?token=${encodeURIComponent(token)}`;
// 에이전트 브라우저가 찍은 화면 그림(결정 0029)
export const browserUrl = (sid, agentId, file) => `/api/browser/${encodeURIComponent(sid)}/${encodeURIComponent(agentId)}/${encodeURIComponent(file)}?token=${encodeURIComponent(token)}`;
// 진짜 브라우저의 실시간 화면 스트림(결정 0040). n: 다시 열 때 주소를 바꿔 새 요청이 되게
export const liveUrl = (sid, n = 0) => `/api/browser-live/${encodeURIComponent(sid)}/stream?token=${encodeURIComponent(token)}&n=${n}`;
// 작업 폴더의 그림 원본(결정 0051). p: 작업 폴더에서의 상대 경로
export const fileUrl = (sid, p) => `/api/sessions/${encodeURIComponent(sid)}/files/raw?path=${encodeURIComponent(p)}&token=${encodeURIComponent(token)}`;

export function connectEvents(onEvent, onStatus) {
  let es = null, retry = 0, closed = false;
  const types = ['hello', 'session', 'sessionDeleted', 'message', 'delta', 'block', 'messageDone', 'messageUsage', 'messageMeta',
    'agentState', 'run', 'handoff', 'usage', 'providers', 'agents', 'teams', 'skills', 'connectors', 'plugins', 'skins', 'schedules', 'mailbox', 'watch', 'tasks', 'skillKo', 'settings', 'sessionsReset', 'cooldown', 'notes', 'mission', 'room', 'browserLive', 'importBatch'];
  const open = () => {
    es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    es.onopen = () => { retry = 0; onStatus(true); };
    es.onerror = () => {
      onStatus(false);
      es.close();
      if (!closed) setTimeout(open, Math.min(8000, 500 * 2 ** retry++));
    };
    for (const ty of types) es.addEventListener(ty, (e) => { try { onEvent(ty, JSON.parse(e.data)); } catch (err) { console.error('이벤트 처리 오류', ty, err); } });
  };
  open();
  return () => { closed = true; es?.close(); };
}
