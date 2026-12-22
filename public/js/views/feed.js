// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 세션 피드 화면: 모든 세션의 끝남·질문·막힘을 한 목록으로(목록 판단은 ../feed.js). 줄을 누르거나 Enter·Space 로 그 세션을 연다
import { html, ago } from '../ui.js';
import { state, go, changed } from '../state.js';
import { onActivate, NARROW_SIDE } from '../a11y.js';
import { PageHead } from './manage.js';
import { t, locale } from '../i18n/index.js';
import { feedList } from '../feed.js';

// 종류는 아이콘과 글로 같이 보인다(색만으로 가르지 않는다). 질문·한도 대기는 묶음마다 아이콘 하나, 막힘·오류로 멈춤·일시정지는 사이드바 "기다리는 일"과 같은 아이콘:
// 결정을 기다리는 오류는 "막힘", 오류로 끝난 실행은 "오류로 멈춤"
const KIND = () => ({ working: ['⚙️', t('일하는 중')], ask: ['🙋', t('질문')], quota: ['⏳', t('한도 대기')], blocked: ['⚠️', t('막힘')], failed: ['🛑', t('오류로 멈춤')], paused: ['⏸️', t('일시정지됨')], done: ['✅', t('끝남')] });
// 나를 기다리는 줄의 자세한 종류: 사이드바 "기다리는 일"과 같은 말(끝난 실행에는 붙이지 않는다. 종류 이름과 같으면 되풀이하지 않는다)
const DETAIL = () => ({ ask: t('답 필요'), approve: t('승인 필요'), verdict: t('목표 판정 확인'), cap: t('호출 상한'), quota: t('한도 대기'), limitcap: t('구독 한도 상한'), roles: t('계획·담당 확인'), fork: t('두 갈래 고르기'), decide: t('결정 필요') });

function FeedRow({ r }) {
  const [icon, label] = KIND()[r.kind] || ['•', ''];
  const d = DETAIL()[r.detail] || '';
  const detail = d !== label ? d : '';
  const open = () => { go('session', r.id); if (matchMedia(NARROW_SIDE).matches) { state.ui.side = false; changed(); } };
  return html`<div class=${`feed-row k-${r.kind}`} role="button" tabindex="0" onClick=${open} onKeyDown=${onActivate(open)}>
    <span class="feed-ic" aria-hidden="true">${icon}</span>
    <span class="feed-body">
      <span class="feed-top"><b class="feed-title" title=${r.title}>${r.title}</b><span class="feed-kind">${label}${detail ? ` · ${detail}` : ''}</span></span>
      ${r.preview && html`<span class="feed-prev">${r.mine && html`<span class="feed-me">${t('내 메시지')}</span>`}${r.preview}</span>`}
    </span>
    ${r.when > 0 && html`<span class="feed-when small muted" title=${new Date(r.when).toLocaleString(locale())}>${ago(r.when)}</span>`}
  </div>`;
}

export function FeedPage() {
  const { pinned, recent } = feedList({ sessions: state.sessions, active: state.active });
  return html`<div class="page"><div class="page-inner">
    <${PageHead} title=${t('세션 피드')} desc=${t('모든 세션의 끝남·질문·막힘을 한곳에서 봐. 지금 도는 세션은 위에 고정하고, 그 아래는 최근 일부터 보여 줘. 줄을 누르면 그 세션으로 가.')} />
    ${!pinned.length && !recent.length && html`<div class="card"><b>${t('아직 보여 줄 일이 없어.')}</b><div class="small muted" style="margin-top:4px">${t('세션이 끝나거나, 질문하거나, 오류로 막히면 여기에 시간순으로 쌓여.')}</div></div>`}
    ${pinned.length > 0 && html`<h2 class="feed-h">${t('지금 도는 세션')} <span class="attn-n">${pinned.length}</span></h2>
      <div class="feed-list">${pinned.map((r) => html`<${FeedRow} key=${r.id} r=${r} />`)}</div>`}
    ${recent.length > 0 && html`<h2 class="feed-h">${t('최근 일')}</h2>
      <div class="feed-list">${recent.map((r) => html`<${FeedRow} key=${r.id} r=${r} />`)}</div>`}
  </div></div>`;
}
