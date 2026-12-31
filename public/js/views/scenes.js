// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 작업 장면(결정 0060): 지금 단계가 무슨 일인지(조사·회의·만들기·확인)를 장면으로 보인다. 무엇을 보일지는 scene-view.js 가 정하고 여기는 그리기만 한다.
// 사람은 앱의 캐릭터(office/character.js 의 뼈대)를 그대로 쓰고, 움직임은 CSS 로만 돈다(그리는 반복 코드 없음)
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { html, officeMod, providerColor } from '../ui.js';
import { state, changed, agentById, latestRun } from '../state.js';
import { t } from '../i18n/index.js';
import { sceneView } from '../scene-view.js';
import { Ico } from './stage.js';

const motion = () => {
  const q = state.settings.officeQuality || 'full';
  const still = !!state.settings.reducedMotion || q === 'static' || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  return { still, lite: q === 'lite' };
};

// 사람의 일 → 캐릭터 뼈대의 상태 class(office.css 의 상태별 자세를 그대로 쓴다)
const RIG = {
  idle: 'st-idle', think: 'st-thinking', write: 'st-typing', read: 'st-reading at-shelf', search: 'st-searching at-search', run: 'st-running', tool: 'st-tool',
  talk: 'st-meet talk', listen: 'st-meet', wait: 'st-waiting', hold: 'st-hold', paused: 'st-paused', error: 'st-error', done: 'st-done at-desk', off: 'st-offline',
};
// 캐릭터를 다시 그릴지 가르는 값. 올린 그림은 길어서 길이와 가운데·끝 조각만 보고, 나머지 설정(점 그림 여부 등)은 그대로 넣는다
const avatarSig = (a) => {
  const { image, ...rest } = a?.avatar || {};
  const img = String(image || '');
  return `${a?.id}:${a?.provider}:${JSON.stringify(rest)}:${img.length}:${img.slice(img.length >> 1, (img.length >> 1) + 24)}:${img.slice(-24)}`;
};

// 캐릭터 한 명: 누르면 에이전트 상세. 지워진 에이전트는 흐리게, 누를 수 없다
function Char({ p, q }) {
  const box = useRef(null);
  const rig = useRef(null);
  const a = p.gone ? null : agentById(p.id);
  const mod = officeMod.m;
  const sig = `${avatarSig(a || { id: p.id })}:${!!mod}`;
  const cls = `oc-char face-front pose-stand ${RIG[p.act] || RIG.idle}`;
  useLayoutEffect(() => {
    if (!mod?.buildRig || !box.current) return;
    let r = null;
    try { r = mod.buildRig({ id: p.id, avatar: a?.avatar || {}, color: providerColor(a?.provider) }); } catch { r = null; }
    rig.current = r;
    box.current.replaceChildren(...(r ? [r.root] : []));
    r?.root.setAttribute('class', cls);
  }, [sig]);
  useLayoutEffect(() => { rig.current?.root.setAttribute('class', cls); }, [cls]);
  const body = html`<span class=${`office-root sc-rig${q.still ? ' oc-reduced' : q.lite ? ' oc-q-lite' : ''}`} aria-hidden="true"><svg class="sc-svg" viewBox="-32 -102 64 110" ref=${box}></svg></span>`;
  const sel = state.ui.inspector === p.id;
  if (p.gone) return html`<span class="sc-ch gone" role="img" aria-label=${p.label} title=${p.label}>${body}</span>`;
  return html`<button type="button" class=${`sc-ch a-${p.act}${sel ? ' on' : ''}`} aria-label=${p.label} title=${p.label} aria-pressed=${sel} onClick=${() => { state.ui.inspector = p.id; changed(); }}>${body}</button>`;
}

function Name({ p }) {
  return html`<span class=${`sc-nm s-${p.cls}${p.chair ? ' chair' : ''}${p.opp ? ' opp' : ''}`} aria-hidden="true">
    <span class="t">${p.name}</span>${p.chair && html`<span class="tg">${t('진행자')}</span>`}${p.opp && html`<span class="tg opp">${t('반대편')}</span>`}${p.subs > 0 && html`<span class="tg sub">↳${p.subs}</span>`}
  </span>`;
}

const KIND_ICON = { search: 'search', read: 'book', run: 'term', edit: 'edit', other: 'tool' };
// 카드 맨 윗줄 표시: 느낌표만으로는 뜻이 안 보여서 내 답을 기다리면 손, 오류면 세모로 바꾼다
const ACT_ICON = { wait: 'hand', error: 'warn' };
const ItemMark = ({ x }) => (x.status === 'running' ? html`<i class="sp" aria-hidden="true"></i>` : html`<span class=${`mk ${x.status}`} aria-hidden="true"><${Ico} n=${x.status === 'done' ? 'check' : x.status === 'error' ? 'x' : 'stop'} /></span>`);
const itemWord = (x) => (x.status === 'running' ? t('하는 중') : x.status === 'done' ? t('끝') : x.status === 'error' ? t('오류') : t('끝나지 않음'));

// 한 사람이 하는 일: 맨 위에 상태 한 줄, 아래에 방금 한 일 세 개(실제 도구 기록). 명령을 돌리는 중이면 검은 터미널 모양
function WorkCard({ p, d, find }) {
  const items = d?.items || [];
  if (find) {
    // 조사: 지금 찾는 것이 검색창에 보인다. 다 본 것은 옆 게시판에 쪽지로 붙는다
    const now = d?.now;
    return html`<div class="sc-card find">
      <div class=${`q${now ? ' on' : ''}`}><${Ico} n=${now ? KIND_ICON[now.kind] || 'search' : ACT_ICON[p.act] || p.icon} /><span class="t">${now ? now.target || now.name : p.status || t('대기')}</span>${now && html`<i class="cr" aria-hidden="true"></i>`}</div>
    </div>`;
  }
  return html`<div class=${`sc-card${d?.term ? ' term' : ''}${p.act === 'idle' ? ' quiet' : ''}`}>
    <div class=${`hd s-${p.cls}`}><${Ico} n=${ACT_ICON[p.act] || p.icon} /><span class="t">${p.status || t('대기')}</span></div>
    ${items.map((x) => html`<div key=${x.id} class=${`it ${x.status}`}><${Ico} n=${KIND_ICON[x.kind]} /><span class="t">${x.target || x.name}</span><${ItemMark} x=${x} /><span class="sr">${itemWord(x)}</span></div>`)}
  </div>`;
}

const More = ({ v }) => v.more > 0 && html`<span class="sc-more" title=${v.moreNames.join(', ')}><span aria-hidden="true">+${v.more}</span><span class="sr">${t('{n}명 더', { n: v.more })}: ${v.moreNames.join(', ')}</span></span>`;

// 책상 장면: 조사(돋보기·게시판)·만들기(책상·화면)·그 밖의 일
function Desks({ v, q }) {
  const find = v.kind === 'research';
  const board = find && v.people.length <= 2;
  return html`<div class=${`sc-desks n${v.people.length}`}>
    ${v.people.map((p, k) => html`<div key=${p.id} class=${`sc-seat a-${p.act}`}>
      <${WorkCard} p=${p} d=${v.desks?.[k]} find=${find} />
      <div class="sc-chw"><${Char} p=${p} q=${q} />${!find && html`<span class="sc-desk" aria-hidden="true"><i></i></span>`}</div>
      <${Name} p=${p} />
    </div>`)}
    <${More} v=${v} />
    ${board && html`<div class="sc-board" role="group" aria-label=${t('본 자료 {n}개', { n: v.foundN })}>
      <b>${t('본 자료 {n}개', { n: v.foundN })}</b>
      <div class="ns">${(v.found || []).map((x, k) => html`<span key=${x.id} class=${`sc-note c${k % 4}`}>${x.target}</span>`)}</div>
    </div>`}
  </div>`;
}

const CRIT = { pass: ['check', '통과'], fail: ['x', '불합격'], unknown: ['ask', '확인 못 함'], check: ['dots', '확인 중'], open: ['dots', '아직'] };
// 확인 장면: 도는 동안에는 기준마다 "확인 중", 끝나면 기준마다 판정이 붙고, 다 통과하면 도장
function Review({ v, q }) {
  return html`<div class="sc-review">
    <div class="sc-who">${v.people.map((p) => html`<div key=${p.id} class=${`sc-seat a-${p.act}`}><div class="sc-chw"><${Char} p=${p} q=${q} /></div><${Name} p=${p} /></div>`)}<${More} v=${v} /></div>
    <div class=${`sc-sheet${v.crits.length > 3 ? ' many' : ''}`} style=${`--rows:${v.crits.length}`}>
      <b class="hd">${t('다 됐는지 확인')}</b>
      <ol>${v.crits.map((c) => { const [icon, word] = CRIT[c.verdict] || CRIT.open; return html`<li key=${c.id} class=${c.verdict}><span class="bx" aria-hidden="true"><${Ico} n=${icon} /></span><span class="t">${c.text || c.id}</span><span class="sr"> — ${t(word)}</span></li>`; })}</ol>
      ${v.critMore > 0 && html`<span class="mo">${t('기준 {n}개 더', { n: v.critMore })}</span>`}
      ${v.checking && html`<span class="sc-mag" aria-hidden="true"><svg viewBox="0 0 104 104"><path d="M62 62 L92 94" stroke="#7a5426" stroke-width="13" stroke-linecap="round" /><circle cx="42" cy="42" r="32" fill="#dff3ff88" stroke="#7a5426" stroke-width="9" /><path d="M26 34 Q31 22 44 22" stroke="#fff" stroke-width="6" fill="none" stroke-linecap="round" /></svg></span>`}
      ${v.stamp && html`<span class="sc-stamp">${t('통과')}</span>`}
    </div>
  </div>`;
}

// 결론 글이 "결론: …"으로 시작하면 이름표와 겹치니 앞머리를 뗀다
const bare = (text, label) => { const s = String(text || ''); const rest = s.startsWith(label) ? s.slice(label.length).replace(/^\s*[:：\-–—]\s*/, '') : s; return rest && rest !== s.slice(label.length) ? rest : s; };
// 회의 장면: 탁자에 둘러앉아, 방금 한 말은 말풍선으로, 지금 쓰는 사람은 점 세 개로
function Meet({ v, q }) {
  const bub = (id) => v.bubbles.find((b) => b.agentId === id);
  return html`<div class=${`sc-meet n${v.people.length}`}>
    ${v.conclusion && html`<div class="sc-concl"><b>${t('결론')}</b><span class="t">${bare(v.conclusion, t('결론'))}</span></div>`}
    <div class="sc-round">
      ${v.people.map((p, k) => { const b = bub(p.id); return html`<div key=${p.id} class=${`sc-seat a-${p.act}${p.away ? ' away' : ''}${k > 0 && k === v.people.length - 1 ? ' last' : ''}`}>
        <div class="sc-chw">
          ${b && !p.away && html`<div key=${b.id} class=${`sc-bub${b.live ? ' live' : ''}`}>${b.live ? html`<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="sr">${t('말하는 중')}</span>` : html`<span class="t">${b.text}</span>`}</div>`}
          ${p.away ? html`<span class="sc-empty" title=${`${p.name} · ${t('조사하러 감')}`}><${Ico} n="search" /><span aria-hidden="true">${t('조사하러 감')}</span><span class="sr">${p.name} · ${t('조사하러 감')}</span></span>` : html`<${Char} p=${p} q=${q} />`}
        </div>
        <${Name} p=${p} />
      </div>`; })}
      <${More} v=${v} />
    </div>
    <span class="sc-table" aria-hidden="true"></span>
  </div>`;
}

// 쉬는 중·끝난 뒤
function Rest({ v, q }) {
  return html`<div class="sc-rest">
    ${v.people.map((p) => html`<div key=${p.id} class=${`sc-seat a-${p.act}`}><div class="sc-chw"><${Char} p=${p} q=${q} /></div><${Name} p=${p} /></div>`)}
    <${More} v=${v} />
    ${v.stamp && html`<span class="sc-stamp">${v.stampText || t('통과')}</span>`}
  </div>`;
}

const STEP_ICON = { done: 'check', wait: 'alert', error: 'warn', limit: 'hour', cut: 'unplug', stopped: 'stop', skipped: 'skip' };
function Steps({ list }) {
  const row = useRef(null);
  const on = list.find((x) => x.on)?.i;
  // 단계가 많아 넘치면 지금 단계가 보이게 이 줄만 민다
  useEffect(() => {
    const el = row.current;
    const node = el?.querySelector('.on');
    if (!el || !node || el.scrollWidth <= el.clientWidth + 1) return;
    el.scrollLeft = Math.max(0, node.offsetLeft - (el.clientWidth - node.offsetWidth) / 2);
  }, [on, list.length]);
  if (!list.length) return null;
  return html`<ol class="sc-steps" ref=${row} aria-label=${t('단계')}>
    ${list.map((x) => html`<li key=${x.i} class=${`sc-step s-${x.state}${x.on ? ' on' : ''}`} aria-current=${x.on ? 'step' : undefined} title=${x.label}>
      <i aria-hidden="true">${STEP_ICON[x.state] ? html`<${Ico} n=${STEP_ICON[x.state]} />` : x.n}</i><span class="t">${x.label}</span>
    </li>`)}
  </ol>`;
}

/** m: useStage() 의 모델, s: 세션 */
export function Scenes({ m, s }) {
  const host = useRef(null);
  const [fs, setFs] = useState(13);
  // 글자 크기를 그림 크기에 맞춘다: 장면의 모든 치수가 em 이라 같이 커지고 작아진다.
  // 처음 한 번은 그리기 전에 재서(작은 그림이 먼저 보였다가 커지지 않게) 그 뒤 크기가 바뀔 때만 다시 잰다
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return undefined;
    const fit = () => { const w = el.clientWidth, h = el.clientHeight; if (w && h) setFs(Math.max(9.5, Math.min(22, Math.min(w / 62, h / 24)))); };
    fit();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const q = motion();
  const v = sceneView(m, { messages: s.messages || [], run: latestRun(s), roleOf: (id) => agentById(id)?.role || '' });
  const body = v.kind === 'meet' ? html`<${Meet} v=${v} q=${q} />` : v.kind === 'rest' ? html`<${Rest} v=${v} q=${q} />` : v.crits ? html`<${Review} v=${v} q=${q} />` : html`<${Desks} v=${v} q=${q} />`;
  return html`<div class=${`ws-host sc-root k-${v.kind}${q.still ? ' still' : ''}${q.lite ? ' lite' : ''}${v.banner ? ' held' : ''}`} ref=${host} style=${`font-size:${fs.toFixed(2)}px`} role="group" aria-label=${t('작업실')}>
    <${Steps} list=${v.steps} />
    <div class="sc-stage" key=${v.key}>
      <div class="sc-head"><b>${v.title}</b>${v.sub && html`<span class="sb" title=${v.sub}>${v.sub}</span>`}</div>
      ${v.banner && html`<div class=${`sc-ban ${v.banner.cls}`} aria-hidden="true"><${Ico} n=${v.banner.icon} /><span class="t">${v.banner.text}</span></div>`}
      ${body}
      <span class="sc-floor" aria-hidden="true"></span>
    </div>
  </div>`;
}
