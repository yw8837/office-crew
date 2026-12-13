// 세션 정리(결정 0049)와 "기다리는 일" 차례 흐름의 화면 판단. DOM·앱 상태 없이 세션 목록 값만 본다(test/session-tidy.test.js)
// 세션 목록 값: { id, title, preview, pinned, updatedAt, attention: { kind, runId, since } | null, tidy: { state, at, until? } | null }

export const TIDY = ['done', 'snoozed', 'archived'];
// 답이 필요한 기다림(선택창·승인·판정·결정·한도 대기 등). 오류로 끝남(failed)·결과 확인(done)·일시정지는 답할 게 없다
export const NEEDS = ['ask', 'approve', 'verdict', 'roles', 'cap', 'quota', 'limitcap', 'fork', 'decide'];
// "기다리는 일" 순서(위가 먼저)
export const ATTN_ORDER = ['ask', 'approve', 'verdict', 'roles', 'cap', 'quota', 'limitcap', 'fork', 'decide', 'failed', 'paused', 'done'];
export const SNOOZE_CHOICES = ['1h', '3h', 'tomorrow', 'week'];
const DAY = 86400000;
const HOUR = 3600000;

const toSet = (x) => (x instanceof Set ? x : new Set(Array.isArray(x) ? x : []));

// 지금 정리 상태: 'done' | 'snoozed' | 'archived' | ''(보통). 깰 시각이 지난 미룸은 서버가 깨우기 전이라도 보통으로 본다
export function tidyOf(s, now = Date.now()) {
  const td = s?.tidy;
  if (!td || !TIDY.includes(td.state)) return '';
  if (td.state === 'snoozed' && !(Number(td.until) > now)) return '';
  return td.state;
}

export const needsAnswer = (s) => !!s?.attention && NEEDS.includes(s.attention.kind);

// 목록 안 순서의 층: 0 답이 필요함(선택창·기다림·아직 안 본 오류) → 1 일하는 중 → 2 나머지
export function rankOf(s, active = new Set(), seen = new Set()) {
  const a = s?.attention;
  if (needsAnswer(s) || (a?.kind === 'failed' && !toSet(seen).has(a.runId))) return 0;
  if (toSet(active).has(s?.id)) return 1;
  return 2;
}

/**
 * 사이드바 묶음. q 는 검색어(제목·미리보기). 돌아가: { pinned, rest, done, snoozed, archived }
 * - pinned·rest: 보통 세션. 답이 필요한 것 → 일하는 중 → 최근 순
 * - done: 끝냄(접힌 구역). snoozed: 미룸(깰 시각이 이른 것부터). archived: 보관 — 검색할 때만 채운다
 */
export function sidebarGroups({ sessions = [], active = [], seen = [], q = '', now = Date.now() } = {}) {
  const on = toSet(active), saw = toSet(seen);
  const ql = String(q || '').trim().toLowerCase();
  const match = (s) => !ql || String(s.title || '').toLowerCase().includes(ql) || String(s.preview || '').toLowerCase().includes(ql);
  const g = { pinned: [], rest: [], done: [], snoozed: [], archived: [] };
  for (const s of Array.isArray(sessions) ? sessions : []) {
    if (!s?.id || !match(s)) continue;
    const st = tidyOf(s, now);
    if (st === 'archived') { if (ql) g.archived.push(s); continue; }
    if (st) { g[st].push(s); continue; }
    (s.pinned ? g.pinned : g.rest).push(s);
  }
  const order = (x, y) => rankOf(x, on, saw) - rankOf(y, on, saw) || (y.updatedAt || 0) - (x.updatedAt || 0);
  g.pinned.sort(order);
  g.rest.sort(order);
  g.done.sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0));
  g.snoozed.sort((x, y) => (x.tidy.until || 0) - (y.tidy.until || 0));
  g.archived.sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0));
  return g;
}

// "기다리는 일" 목록: 정리한 세션·지금 보는 세션·이미 본 결과·하루 지난 결과는 뺀다. 종류 순서, 같으면 오래 기다린 것부터
export function waitingQueue({ sessions = [], seen = [], currentId = null, now = Date.now() } = {}) {
  const saw = toSet(seen);
  return (Array.isArray(sessions) ? sessions : [])
    .filter((s) => s?.attention && !tidyOf(s, now) && s.id !== currentId && !saw.has(s.attention.runId) && (s.attention.kind !== 'done' || now - s.attention.since < DAY))
    .sort((a, b) => ATTN_ORDER.indexOf(a.attention.kind) - ATTN_ORDER.indexOf(b.attention.kind) || a.attention.since - b.attention.since);
}

// 차례 흐름의 "다음": 지금 세션을 뺀 기다리는 일의 맨 앞(없으면 null)
export const nextWaiting = (o = {}) => waitingQueue(o)[0] || null;

// 창 제목의 "답 필요" 수: 정리하지 않은 세션 가운데 답이 필요한 것(지금 보는 세션도 센다)
export const needCount = (sessions = [], now = Date.now()) => (Array.isArray(sessions) ? sessions : []).filter((s) => !tidyOf(s, now) && needsAnswer(s)).length;

// 창 제목. t 는 번역 함수(원문 → 화면 언어)
export const windowTitle = (n, t) => (n > 0 ? t('(답 필요 {n}) 오피스 크루', { n }) : t('오피스 크루'));

// 미루기 보기 → 깰 시각(이 PC 시간대). 내일 아침은 다음 날 9시, 다음 주는 다음 월요일 9시(오늘이 월요일이면 일주일 뒤)
export function snoozeUntil(choice, now = Date.now()) {
  if (choice === '1h') return now + HOUR;
  if (choice === '3h') return now + 3 * HOUR;
  const d = new Date(now);
  d.setHours(9, 0, 0, 0);
  if (choice === 'tomorrow') { d.setDate(d.getDate() + 1); return d.getTime(); }
  if (choice === 'week') { d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return d.getTime(); }
  return null;
}

// "다음 기다리는 일" 단축키 Alt+N(Ctrl·Cmd·Shift 없이, 한글 조합·누르고 있기 중은 아님)
export const isNextKey = (e) => !!(e && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.isComposing && !e.repeat && (e.code === 'KeyN' || String(e.key || '').toLowerCase() === 'n'));
