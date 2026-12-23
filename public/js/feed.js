// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 세션 피드(사이드바 메뉴의 한 화면): 모든 세션의 끝남·질문·막힘을 한 목록으로. DOM 없이 세션 목록 값만 본다(test/feed.test.js)
// "기다리는 일"(사이드바 위)은 지금 봐야 할 것만 추리고, 이 목록은 본 것·지난 것까지 다 보여 준다

// 실행이 나를 기다리는 종류(서버 attentionOf 의 kind) → 피드의 종류. 사이드바 "기다리는 일"과 같은 말로 묶고, 자세한 종류는 detail 로 남긴다:
// 답·승인·판정·호출 상한·두 갈래는 "질문", 사용량 한도·구독 한도 상한은 "한도 대기", 오류로 서서 어떻게 할지 묻는 것('decide')은 "막힘",
// 내가 멈춘 것('paused')은 "일시정지". 오류로 끝난 실행('failed')은 아래 최근 일에 "오류로 멈춤"으로 따로 보인다
const WAIT_KIND = { ask: 'ask', approve: 'ask', verdict: 'ask', roles: 'ask', cap: 'ask', fork: 'ask', quota: 'quota', limitcap: 'quota', decide: 'blocked', paused: 'paused' };

/**
 * sessions: 서버의 세션 목록 값 [{ id, title, updatedAt, preview, previewRole, attention: { kind, runId, since } | null }]
 * active: 지금 도는 세션 id(Set 이나 배열. 화면의 state.active)
 * 돌아가: { pinned, recent }. 줄은 { id, title, kind: 'ask'|'quota'|'blocked'|'paused'|'working'|'done'|'failed', detail, preview, mine, at, when }
 * - pinned: 지금 도는 세션. 나를 기다리는 것(질문·한도 대기·막힘·일시정지)이 먼저, 그다음 일하는 중, 각각 최근 것부터
 * - recent: 돌지 않는 세션 가운데 마지막 실행이 끝났거나(done) 오류로 끝난(failed) 것, 최근 것부터
 * at 은 정렬용, when 은 화면에 보일 시각(0 이면 안 보인다). 일하는 중 줄의 at 은 세션 목록 값이 마지막으로 바뀐 때(실행 시작·기다림·재개 등.
 * 답을 쓰는 동안에는 안 바뀐다)라서 시작한 때로 보일 수 없어 when 은 0 이다
 * 사용자가 멈춘 실행과 한 번도 안 돈 세션은 들어가지 않는다(서버가 그 실행에 기다림 표시를 남기지 않는다)
 */
export function feedList({ sessions = [], active = [] } = {}) {
  const on = active instanceof Set ? active : new Set(Array.isArray(active) ? active : []);
  const pinned = [], recent = [];
  for (const s of Array.isArray(sessions) ? sessions : []) {
    if (!s?.id) continue;
    const a = s.attention && typeof s.attention === 'object' ? s.attention : null;
    const wait = a && Object.hasOwn(WAIT_KIND, a.kind) ? WAIT_KIND[a.kind] : null;
    // 미리보기는 앱이 읽는 블록(```oc-ask 같은 질문·카드 블록) 앞까지만: 화면에서는 블록이 카드·질문 창으로 보인다.
    // 서버가 80자에서 자를 때 블록 시작이 중간에 끊겨 끝에 남은 백틱 조각(```·```o·```oc)도 뗀다
    const text = String(s.preview || '');
    const cut = text.indexOf('```oc-');
    const preview = (cut >= 0 ? text.slice(0, cut) : text).replace(/(^|\s)`{1,3}(?:oc?)?$/, '$1').trim();
    const row = (kind, at) => ({
      id: s.id, title: String(s.title || ''), kind, detail: a?.kind || '',
      preview, mine: s.previewRole === 'user', at: Number(at) || 0, when: kind === 'working' ? 0 : Number(at) || 0,
    });
    if (wait) pinned.push(row(wait, a.since));
    else if (on.has(s.id)) pinned.push(row('working', s.updatedAt));
    else if (a && (a.kind === 'done' || a.kind === 'failed')) recent.push(row(a.kind, a.since));
  }
  pinned.sort((x, y) => (x.kind === 'working' ? 1 : 0) - (y.kind === 'working' ? 1 : 0) || y.at - x.at);
  recent.sort((x, y) => y.at - x.at);
  return { pinned, recent };
}
