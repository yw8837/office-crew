// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 사무실 렌더러 본체: 상태 → 위치/포즈, 걷기(rAF는 이동 중에만), 깊이 정렬, handoff, 서브에이전트, 카메라
import { el, NS } from './iso.js';
import { resolveSkin } from './skins.js';
import { buildVectorScene, MAX_DESKS } from './scene.js';
import { buildVillageScene } from './village.js';
import { buildRig } from './character.js';
import { renderScreen, SCREEN_OF } from './screens.js';
import { tr, normLang } from './i18n.js';
import { isTalking, MEET_PHASES, sayText } from './meeting.js';
import { villagePlace, houseIndexes, OUT_DELAY_MS } from './outside.js';

const QUALITIES = ['full', 'lite', 'static'];

const STATES = new Set(['idle', 'thinking', 'typing', 'tool', 'searching', 'reading', 'running', 'waiting', 'error', 'done', 'paused', 'offline']);
// 이름표에 붙는 상태 표시: 색만으로 구분하지 않게 글자·모양을 같이 쓴다(모양은 office.css). 쉬는 중·꺼짐은 표시 없음
const STATE_GLYPH = { thinking: '…', typing: '…', tool: '', searching: '', reading: '', running: '', waiting: '!', error: '×', done: '✓', paused: 'II' };
const LONG_THINK_MS = 7000;   // thinking 이 이만큼 길어지면 회의실 화이트보드로
const DONE_RELAX_MS = 2800;   // done 기지개 후 휴게실로
const DONE_BUBBLE_MS = 3500;  // done 말풍선(✓완료)은 이만큼 뒤 숨김(태그는 유지)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const isMcp = (t) => /(^|_|\b)mcp/i.test(t || '');
const isPlan = (t) => /plan|todo|task/i.test(t || '');

/** 도구 이름 → 아이콘 */
export function toolIcon(name) {
  const t = String(name || '');
  if (isMcp(t)) return '🔌';
  if (/edit|write|patch|replace|create|apply|insert|rename|delete/i.test(t)) return '✏️';
  if (/read|view|cat\b|open|notebook/i.test(t)) return '📄';
  if (/bash|shell|exec|command|run|terminal|powershell|cmd|spawn/i.test(t)) return '⌨️';
  if (/search|web|fetch|grep|glob|find|browse|query|lookup|crawl|url/i.test(t)) return '🔎';
  return '🛠';
}

function fmtTokens(t) {
  if (t == null || t === '') return '';
  if (typeof t === 'string') return t;
  const n = Number(t);
  if (!Number.isFinite(n)) return '';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M tok`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k tok`;
  return `${Math.round(n)} tok`;
}
const tail = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? '…' + t.slice(-n) : t;
};
const head = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};
const div = (cls) => { const d = document.createElement('div'); d.className = cls; return d; };
const colorOf = (a) => (a && typeof a.color === 'string' && a.color) || '#6b7cff';

function buildImageScene(skin, n) {
  const W = Math.max(50, +skin.width || 1200), H = Math.max(50, +skin.height || 800);
  const cs = clamp(+skin.scale || Math.min(W, H) / 900, 0.3, 3);
  const stat = el('g', { class: 'oc-static' }, el('image', { href: skin.image, x: 0, y: 0, width: W, height: H, preserveAspectRatio: 'none' }));
  const src = Array.isArray(skin.desks) ? skin.desks : [];
  const desks = [];
  for (let i = 0; i < n; i++) {
    const d = src[i] && src[i].x != null ? src[i] : { x: W * (0.12 + 0.76 * ((i % 6) / 5)), y: H * (0.93 - Math.floor(i / 6) * 0.07) };
    desks.push({ index: i, chairPos: [+d.x, +d.y], screen: null, group: null, setPlate() {} });
  }
  const sp = skin.spots || {};
  const mk = (name, face) => {
    const p = sp[name];
    if (!p || p.x == null) return [];
    return [[0, 0], [42, 6], [-42, 6], [0, 26], [66, 18]].map(([ox, oy], i) => ({ pos: [p.x + ox * cs, p.y + oy * cs], pose: 'stand', face, flip: i % 2 ? -1 : 1 }));
  };
  const door = sp.door && sp.door.x != null ? [+sp.door.x, +sp.door.y] : [Math.min(40 * cs, W * 0.05), H - 8];
  return {
    mode: 'image', width: W, height: H, defs: el('defs'), stat, labels: el('g'), items: [], desks, door: null,
    spots: { search: mk('search', 'front'), shelf: mk('shelf', 'front'), server: mk('server', 'back'), meeting: mk('meeting', 'back'), lounge: mk('lounge', 'front') },
    // 회의 결론 게시판: 회의실 자리를 찍었으면 그 오른쪽에(그림 밖으로 나가지 않게), 안 찍었으면 없음
    board: sp.meeting && sp.meeting.x != null ? [clamp(+sp.meeting.x + 170 * cs, 100 * cs, W - 100 * cs), +sp.meeting.y] : null,
    doorPos: door, charScale: cs, speed: 120 * cs, stride: 13 * cs,
    toScreen: (p, lift = 0) => [p[0], p[1] - lift * cs],
    depth: (p) => p[1] / 10,
    path: (a, b) => [a.slice(), b.slice()],
    visitor(desk, k) { const [x, y] = desk.chairPos; return [[x + 44 * cs, y + 4 * cs], [x - 44 * cs, y + 4 * cs], [x, y + 30 * cs]][k % 3]; },
    beside(p, k) { return [[p[0] + 40 * cs, p[1] + 6 * cs], [p[0] - 40 * cs, p[1] + 6 * cs], [p[0] + 70 * cs, p[1] + 14 * cs], [p[0] - 70 * cs, p[1] + 14 * cs]][k % 4]; },
  };
}

/**
 * 사무실 렌더러 생성
 * @param {HTMLElement} container
 * @param {{skin?:string|object, reducedMotion?:boolean, onSelect?:(id:string)=>void,
 *          lang?:'ko'|'en'|'zh'|'ja', quality?:'full'|'lite'|'static'}} opts
 */
export function createOffice(container, opts = {}) {
  if (!container) throw new Error('createOffice: container 가 필요해');
  const onSelect = typeof opts.onSelect === 'function' ? opts.onSelect : null;
  const onCard = typeof opts.onCard === 'function' ? opts.onCard : null; // 게시판의 결론 카드를 눌렀을 때(메시지 id)
  const onOutside = typeof opts.onOutside === 'function' ? opts.onOutside : null; // 지금 마을 밖에 있는 주민 id 목록이 바뀔 때(결정 0048)
  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let reducedOpt = opts.reducedMotion;
  let reduced = !!(reducedOpt ?? (mq && mq.matches));
  let lang = normLang(opts.lang);
  let quality = QUALITIES.includes(opts.quality) ? opts.quality : 'full';
  let offscreen = false;
  const T = (k, v) => tr(lang, k, v);
  /** 움직임을 생략(순간이동)할지: 줄이기 모드·static 품질·탭 숨김·화면 밖 */
  const still = () => reduced || quality === 'static' || document.hidden || offscreen;

  // ── DOM ──
  const root = div('office-root');
  root.tabIndex = 0;
  root.setAttribute('role', 'application');
  root.setAttribute('aria-label', T('ui.office'));
  root.lang = lang;
  const viewport = div('oc-viewport');
  const world = div('oc-world');
  const svg = el('svg', { class: 'oc-svg', xmlns: NS, 'aria-hidden': 'true' });
  const sortLayer = el('g', { class: 'oc-sort' });
  const ovl = div('oc-ovl');
  world.append(svg, ovl);
  viewport.append(world);
  const ctl = div('oc-ctl');
  const ctlBtns = [];
  const mkBtn = (txt, key, fn) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = txt; b.title = T(key); b.setAttribute('aria-label', T(key));
    ctlBtns.push([b, key]);
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    ctl.append(b);
  };
  root.append(viewport, ctl);
  container.append(root);

  // ── 상태 ──
  let skin = resolveSkin(opts.skin);
  let scene = null;
  let list = [];
  const chars = new Map();
  let sorted = [];
  let selected = null;
  let raf = 0, lastT = 0, gen = 0, helperSeq = 0, destroyed = false, doorTimer = 0;
  const spotOcc = new Map();
  let meet = null, meetSig = 'null'; // 지금 회의(setMeeting): { phase, round, rounds, speakerId, opposerId } | null
  let board = [], boardSig = '[]', boardEl = null, boardTitle = null, boardList = null, boardTimer = 0; // 회의 결론 게시판(setBoard)
  const talking = (ch) => isTalking(meet, ch.id, !!ch.st.meeting && !ch.helper);

  // ── 깊이 정렬 ──
  function insertItem(item) {
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m].depth <= item.depth) lo = m + 1; else hi = m; }
    sorted.splice(lo, 0, item);
    sortLayer.insertBefore(item.el, sorted[lo + 1] ? sorted[lo + 1].el : null);
  }
  function removeItem(item) {
    const i = sorted.indexOf(item);
    if (i >= 0) sorted.splice(i, 1);
    item.el.remove();
  }
  function setDepth(item, d) {
    const i = sorted.indexOf(item);
    item.depth = d;
    if (i >= 0) {
      const p = sorted[i - 1], n = sorted[i + 1];
      if ((!p || p.depth <= d) && (!n || n.depth >= d)) return;
      sorted.splice(i, 1);
    }
    insertItem(item);
  }

  // ── 캐릭터 ──
  function makeOverlay(id) {
    const o = { root: div('oc-ov'), in: div('oc-ov-in'), bub: div('oc-bub'), bi: document.createElement('span'), bt: document.createElement('span'), tag: div('oc-tag') };
    o.bi.className = 'oc-bub-i'; o.bt.className = 'oc-bub-t';
    const dots = document.createElement('span'); dots.className = 'oc-dots'; dots.innerHTML = '<i></i><i></i><i></i>';
    o.bub.append(o.bi, dots, o.bt);
    o.tag.dataset.agent = id;
    const remeasure = () => { o.dirty = true; scheduleLayout(); };
    o.tag.addEventListener('pointerenter', remeasure);
    o.tag.addEventListener('pointerleave', remeasure);
    const l1 = div('oc-tag-l1');
    o.dot = document.createElement('i'); o.dot.className = 'oc-dot';
    o.name = document.createElement('b'); o.name.className = 'oc-name';
    o.chip = document.createElement('span'); o.chip.className = 'oc-chip';
    o.opp = document.createElement('span'); o.opp.className = 'oc-opp'; o.opp.hidden = true; // 회의의 반대편 표시
    o.sub = document.createElement('span'); o.sub.className = 'oc-sub'; o.sub.hidden = true; o.sub.setAttribute('role', 'img'); // 지금 도는 서브에이전트 수
    l1.append(o.dot, o.name, o.opp, o.sub, o.chip);
    o.l2 = div('oc-tag-l2');
    o.tok = document.createElement('span'); o.tok.className = 'oc-tok';
    o.badge = document.createElement('span'); o.badge.className = 'oc-badge';
    o.l2.append(o.tok, o.badge);
    o.tag.append(l1, o.l2);
    o.l1 = l1;
    o.in.append(o.bub, o.tag);
    // 충돌 회피용: 들어 올리는 래퍼 + 머리까지 이어지는 점선
    o.lifter = div('oc-ov-lift');
    o.stem = div('oc-stem');
    o.lifter.append(o.in);
    o.root.append(o.stem, o.lifter);
    o.key = { bub: '', tag: '' };
    Object.assign(o, { lift: 0, compact: false, dirty: true, ax: 0, ay: 0, tw: 0, l1h: 0, l2h: 12, tpad: 0, bw: 0, bh: 0 });
    return o;
  }

  function makeChar(agent, extra = {}) {
    const ch = {
      id: agent.id, agent, helper: !!extra.helper, parentId: extra.parentId || null,
      st: { state: 'idle', text: '', tool: '', tokens: null, badge: '', errand: null, subs: 0 },
      desk: null, pos: [0, 0], lift: 0, face: 'front', flip: 1, pose: 'stand', at: 'desk',
      dest: null, targetKey: null, spot: null, hold: null, holdEl: null, walking: null, dist: 0,
      busy: false, queue: Promise.resolve(), carry: null, flash: null, visitors: 0,
      timers: {}, longThink: false, relax: false, leaving: false, gone: false,
      scale: extra.helper ? 0.7 : 1, home: null, house: null, screenKey: null,
      ov: makeOverlay(agent.id),
    };
    newRig(ch);
    return ch;
  }
  function newRig(ch) {
    ch.rig = buildRig(ch.agent);
    ch.rig.root.style.setProperty('--oc-c', colorOf(ch.agent));
    ch.item = { el: ch.rig.root, depth: 0 };
    ch.cls = ''; ch.flipKey = null;
    ch.ov.root.style.setProperty('--c', colorOf(ch.agent));
  }
  function attach(ch) {
    insertItem(ch.item);
    ovl.append(ch.ov.root);
  }
  function clearTimers(ch) {
    for (const k in ch.timers) clearTimeout(ch.timers[k]);
    ch.timers = {};
  }
  function removeChar(ch) {
    stopWalk(ch, false);
    clearTimers(ch);
    clearTimeout(ch.flashTimer);
    clearTimeout(ch.outTimer);
    releaseSpot(ch);
    releaseHold(ch);
    removeItem(ch.item);
    ch.ov.root.remove();
    chars.delete(ch.id);
    if (selected === ch.id) selected = null;
    for (const h of [...chars.values()]) if (h.helper && h.parentId === ch.id) removeChar(h);
  }

  // ── 표시 갱신 ──
  function classOf(ch) {
    let c = `oc-char st-${ch.st.state} pose-${ch.pose} face-${ch.face} at-${ch.at}`;
    if (ch.carry != null) c += ' carry';
    if (selected === ch.id) c += ' sel';
    if (ch.helper) c += ' helper';
    if (ch.gone) c += ' gone';
    if (talking(ch)) c += ' talk'; // 회의에서 지금 말하는 사람(끄덕임은 office.css)
    return c;
  }
  function applyClass(ch) {
    const c = classOf(ch);
    if (c !== ch.cls) { ch.cls = c; ch.rig.root.setAttribute('class', c); }
    ch.rig.setFace(ch.face);
    const fk = ch.flip < 0 ? 'scale(-1 1)' : '';
    if (fk !== ch.flipKey) { ch.flipKey = fk; if (fk) ch.rig.flip.setAttribute('transform', fk); else ch.rig.flip.removeAttribute('transform'); }
  }
  function bubbleFor(ch) {
    if (ch.flash) return ['recv', ch.flash.icon, ch.flash.text];
    if (ch.carry != null) return ['carry', '📄', head(ch.carry, 18) || T('bub.carry')];
    const s = ch.st, t = s.text;
    // 회의에서 지금 말하는 사람은 고르지 않아도 말풍선을 띄운다
    const talk = talking(ch);
    if (ch.id !== selected && !talk && s.state !== 'waiting' && s.state !== 'error') return null;
    switch (s.state) {
      case 'thinking': return ['think', '', ''];
      // 고르지 않았는데 회의 차례라서 뜬 말풍선은 짧게(옆 사람 이름표를 가리지 않게)
      case 'typing': return ['say', '', sayText(t, ch.id === selected ? 40 : 22) || '…'];
      case 'tool': return ['tool', toolIcon(s.tool), head(s.tool || T('bub.tool'), 18)];
      case 'searching': return ['tool', '🔎', tail(t, 22) || T('bub.searching')];
      case 'reading': return ['tool', '📖', tail(t, 22) || T('bub.reading')];
      case 'running': return ['tool', '⚙️', tail(t, 22) || T('bub.running')];
      case 'waiting': return ['wait', '!', tail(t, 24) || T('bub.waiting')];
      case 'error': return ['err', '!', tail(t, 24) || T('bub.error')];
      case 'done': return ch.doneQuiet ? null : ['done', '✓', T('bub.done')];
      case 'paused': return ['pause', '⏸', T('bub.paused')];
      default: return talk ? ['say', '', '…'] : null;
    }
  }
  function updateBubble(ch) {
    const b = bubbleFor(ch);
    const key = b ? b.join('\u0001') : '';
    const o = ch.ov;
    if (key === o.key.bub) return;
    o.key.bub = key;
    o.dirty = true;
    scheduleLayout();
    if (!b) { o.bub.className = 'oc-bub'; return; }
    o.bub.className = `oc-bub show k-${b[0]}`;
    o.bi.textContent = b[1];
    o.bt.textContent = b[2];
  }
  function updateTag(ch) {
    const a = ch.agent, s = ch.st, o = ch.ov;
    const name = a.name || String(a.id);
    const chip = ch.helper ? T('misc.helperChip') : (a.model || '');
    const tok = fmtTokens(s.tokens);
    const badge = s.badge ? String(s.badge) : '';
    const opp = !!(meet && meet.opposerId === ch.id && s.meeting && !ch.helper);
    const subs = ch.helper ? 0 : s.subs || 0;
    const subText = subs ? T('sub.working', { n: subs }) : '';
    const key = [name, chip, tok, badge, s.state, lang, opp, subs].join('\u0001');
    if (key === o.key.tag) return;
    o.key.tag = key;
    o.dirty = true;
    scheduleLayout();
    o.name.textContent = name;
    o.dot.textContent = STATE_GLYPH[s.state] || '';
    o.opp.textContent = opp ? T('meet.opposer') : ''; o.opp.hidden = !opp;
    o.sub.textContent = subs ? `↳${subs}` : ''; o.sub.hidden = !subs; o.sub.title = subText;
    if (subs) o.sub.setAttribute('aria-label', subText); else o.sub.removeAttribute('aria-label');
    o.chip.textContent = chip; o.chip.hidden = !chip;
    o.tok.textContent = tok; o.tok.hidden = !tok;
    o.badge.textContent = badge; o.badge.hidden = !badge;
    o.l2.hidden = !tok && !badge;
    o.root.dataset.state = s.state;
    o.tag.title = `${name}${a.role ? ' · ' + a.role : ''}${chip ? ' · ' + chip : ''} — ${T('st.' + s.state)}${tok ? ' · ' + tok : ''}${badge ? ' · ' + badge : ''}${opp ? ' · ' + T('meet.opposer') : ''}${subText ? ' · ' + subText : ''}`;
  }
  function updateScreen(ch) {
    const d = ch.desk;
    if (!d || !d.screen) return;
    const kind = SCREEN_OF[ch.st.state] || 'idle';
    const icon = kind === 'tool' ? toolIcon(ch.st.tool) : '';
    const key = kind + icon;
    if (ch.screenKey === key) return;
    ch.screenKey = key;
    renderScreen(d.screen, kind, { SW: d.SW, SH: d.SH, seed: d.index + 1, icon, idleColor: skin.palette ? skin.palette.screenIdle : '#3c5d8f', accent: colorOf(ch.agent), lite: quality !== 'full' });
    d.group.setAttribute('class', `oc-desk scr-${kind}${selected === ch.id ? ' sel' : ''}`);
  }
  function updateChair(ch) {
    const d = ch.desk;
    if (!d || !d.chairNear) return;
    const seated = ch.at === 'desk' && !ch.walking && ch.st.state !== 'offline';
    const front = seated && ch.face === 'front';
    d.chairNear.style.display = front ? 'none' : '';
    d.chairFar.style.display = front ? '' : 'none';
  }
  // 마을: 집 안에 있으면 캐릭터는 숨기고 집 창문에 불을 켬
  function updateHouse(ch) {
    const inside = ch.at === 'house' && !ch.walking;
    if (ch.ov.root.classList.contains('home') !== inside) {
      ch.ov.root.classList.toggle('home', inside); // 집 안: 이름표를 이름만 남게 줄임 → 크기 다시 재기
      ch.ov.dirty = true;
      scheduleLayout();
    }
    if (ch.house) ch.house.setHome(inside);
  }
  function apply(ch) {
    applyClass(ch);
    updateBubble(ch);
    updateTag(ch);
    updateScreen(ch);
    updateChair(ch);
    updateHouse(ch);
  }
  function place(ch) {
    const [sx, sy] = scene.toScreen(ch.pos, ch.lift);
    const s = ch.scale * scene.charScale;
    ch.rig.pos.setAttribute('transform', `translate(${sx.toFixed(1)} ${sy.toFixed(1)})${s !== 1 ? ` scale(${s.toFixed(3)})` : ''}`);
    ch.ov.root.style.transform = `translate(${sx.toFixed(1)}px,${(sy - 95 * s).toFixed(1)}px)`;
    ch.ov.ax = sx;
    ch.ov.ay = sy - 95 * s;
    scheduleLayout();
    const d = scene.depth(ch.pos) + 0.001;
    setDepth(ch.item, d);
    ch.ov.root.style.zIndex = String(Math.round(d * 20) + (selected === ch.id ? 100000 : 0));
  }

  // ── 위치 결정 ──
  function homeDef(ch) {
    if (ch.helper) return { pos: ch.home || scene.doorPos.slice(), pose: 'stand', face: 'front', flip: -1, at: 'helper' };
    if (ch.desk) return { pos: ch.desk.chairPos.slice(), pose: scene.mode === 'vector' ? 'sit' : 'stand', face: 'front', flip: 1, at: 'desk' };
    return { pos: scene.doorPos.slice(), pose: 'stand', face: 'front', flip: 1, at: 'desk' };
  }
  function desired(ch) {
    const s = ch.st.state, t = ch.st.tool;
    if (ch.leaving || ch.gone) return 'door'; // 퇴근하는 도우미·마을 밖으로 나가는(나간) 주민
    // 회의 중 조사를 맡으면 모임 자리보다 먼저 조사 자리(마을은 전망탑, 사무실은 정보검색실)로 간다. 그 자리가 없는 스킨이면 건너뛴다
    if (ch.st.errand && !ch.helper && scene.spots[ch.st.errand] && scene.spots[ch.st.errand].length) return ch.st.errand;
    // 회의 중인 참석자는 차례가 아니어도 모임 자리(마을은 광장, 사무실은 회의실)에 머문다
    if (ch.st.meeting && !ch.helper && scene.spots.meeting && scene.spots.meeting.length) return 'meeting';
    // 마을: 쉬거나 퇴근(완료 후)이면 자기 집으로
    if (ch.house && (s === 'idle' || s === 'offline' || (s === 'done' && ch.relax))) return 'house';
    let spot = null;
    if (s === 'searching' || (s === 'tool' && isMcp(t))) spot = 'search';
    else if (s === 'reading') spot = 'shelf';
    else if (s === 'running') spot = 'server';
    else if ((s === 'thinking' && ch.longThink) || (s === 'tool' && isPlan(t))) spot = 'meeting';
    else if (s === 'done' && ch.relax) spot = 'lounge';
    if (spot && scene.spots[spot] && scene.spots[spot].length) return spot;
    return 'home';
  }
  // keep: 맡아 둔 자리 번호(조사하러 갔다 돌아올 때 그 자리로)
  function claimSpot(ch, name, keep) {
    const defs = scene.spots[name];
    let occ = spotOcc.get(name);
    if (!occ) spotOcc.set(name, (occ = []));
    let k = keep != null && occ[keep] === ch.id ? keep : occ.findIndex((x) => !x);
    if (k < 0) k = occ.length;
    occ[k] = ch.id;
    ch.spot = { name, k };
    const def = defs[k % defs.length];
    const over = Math.floor(k / defs.length);
    const j = scene.mode === 'vector' ? 0.38 : 24 * scene.charScale;
    return { pos: [def.pos[0] + over * j, def.pos[1] + over * j * 0.6], pose: over ? 'stand' : def.pose, face: def.face, flip: def.flip, lift: over ? 0 : def.lift || 0, at: name };
  }
  function releaseSpot(ch) {
    if (!ch.spot) return;
    const occ = spotOcc.get(ch.spot.name);
    if (occ && occ[ch.spot.k] === ch.id) occ[ch.spot.k] = null;
    ch.spot = null;
  }
  // 회의 참석자가 조사하러 가 있는 동안 모임 자리를 맡아 둔다: 다른 사람이 차지하지 않고, 그 자리에 "조사 중" 표가 붙는다
  function holdSeat(ch, want) {
    const away = !!(ch.st.meeting && ch.st.errand && want !== 'meeting' && !ch.helper && scene.spots.meeting && scene.spots.meeting.length);
    if (!away) {
      if (ch.hold && want !== 'meeting') releaseHold(ch);
      return;
    }
    if (ch.hold) return;
    if (ch.spot && ch.spot.name === 'meeting') {
      ch.hold = { ...ch.spot, pos: (ch.dest && ch.dest.at === 'meeting' ? ch.dest.pos : ch.pos).slice() };
      ch.spot = null;
    } else {
      const prev = ch.spot;
      const d = claimSpot(ch, 'meeting');
      ch.hold = { ...ch.spot, pos: d.pos };
      ch.spot = prev;
    }
    const m = div('oc-away');
    const t = div('oc-away-in');
    t.textContent = T('meet.away');
    m.append(t);
    const [sx, sy] = scene.toScreen(ch.hold.pos, 0);
    m.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px)`;
    ovl.append(m);
    ch.holdEl = m;
  }
  // keep: 그 자리를 다시 차지했으니 표만 떼고 자리는 놓지 않는다
  function releaseHold(ch, keep) {
    if (!ch.hold) return;
    if (!keep) {
      const occ = spotOcc.get(ch.hold.name);
      if (occ && occ[ch.hold.k] === ch.id) occ[ch.hold.k] = null;
    }
    if (ch.holdEl) ch.holdEl.remove();
    ch.hold = null;
    ch.holdEl = null;
  }
  function reconcile(ch, instant) {
    if (!scene || ch.busy || destroyed) return;
    if (!ch.helper) syncOut(ch, instant);
    const want = desired(ch);
    holdSeat(ch, want);
    if (ch.targetKey === want) {
      if (!ch.walking) settle(ch);
      else apply(ch);
      return;
    }
    releaseSpot(ch);
    const keep = want === 'meeting' && ch.hold ? ch.hold.k : null;
    const dest = want === 'home' ? homeDef(ch) : want === 'door'
      ? { pos: scene.doorPos.slice(), pose: 'stand', face: 'back', flip: -1, at: 'door' }
      : want === 'house' ? { pos: ch.house.door.slice(), pose: 'stand', face: 'back', flip: 1, at: 'house' }
      : claimSpot(ch, want, keep);
    if (keep != null) releaseHold(ch, true);
    ch.targetKey = want;
    ch.dest = dest;
    if (instant || still()) {
      // 즉시 이동: 같은 틱 안에서 위치·포즈까지 확정
      stopWalk(ch, false);
      ch.pos = dest.pos.slice();
      settle(ch);
      return;
    }
    walkTo(ch, dest.pos).then((ok) => { if (ok && ch.dest === dest) settle(ch); });
  }
  function settle(ch) {
    const d = ch.dest;
    if (!d) return;
    ch.at = d.at;
    ch.pose = d.pose;
    ch.lift = d.lift || 0;
    const s = ch.st.state;
    ch.face = d.at === 'desk' ? ((s === 'typing' || s === 'tool') ? 'back' : 'front') : d.face;
    ch.flip = d.at === 'meeting' ? meetFlip(ch, d) : d.flip ?? 1;
    place(ch);
    apply(ch);
    updateZones();
    if (d.at === 'meeting' && meet && meet.speakerId === ch.id) lookAtSpeaker(); // 말하는 사람이 도착하면 다른 참석자가 그쪽을 본다
    if (d.at === 'door' && ch.leaving && !ch.helper) vanish(ch); // 마을 밖 주민이 문에 닿았다
  }

  // ── 마을 밖 주민(결정 0048) ──
  // 밖에 둔 주민(agent.out)은 쉬는 동안 마을에 없다(캐릭터·이름표·말풍선 숨김, ch.gone). 일하거나 확인을 기다리거나 오류·회의면 문으로 들어오고,
  // 다시 쉬면 OUT_DELAY_MS 뒤에 문까지 걸어가 사라진다. 장면을 다시 만들 때(instant)는 걷지 않고 바로 숨기거나 보인다
  const helpersOf = (ch) => { let n = 0; for (const h of chars.values()) if (h.helper && h.parentId === ch.id && !h.leaving) n++; return n; };
  const outWant = (ch) => !ch.helper && villagePlace({ out: !!ch.agent.out, state: ch.st.state, relax: ch.relax, meeting: !!ch.st.meeting, errand: ch.st.errand, helpers: helpersOf(ch) }) === 'out';
  function syncOut(ch, instant) {
    if (outWant(ch)) {
      if (ch.gone || ch.leaving) return;
      if (instant) { clearTimeout(ch.outTimer); ch.outTimer = 0; vanish(ch, true); return; }
      if (!ch.outTimer) ch.outTimer = setTimeout(() => { ch.outTimer = 0; if (!destroyed && chars.get(ch.id) === ch && outWant(ch) && !ch.gone && !ch.leaving) leave(ch); }, OUT_DELAY_MS);
      return;
    }
    clearTimeout(ch.outTimer); ch.outTimer = 0;
    if (ch.leaving) { ch.leaving = false; ch.flash = null; clearTimeout(ch.flashTimer); } // 나가다가 다시 일이 생기면 돌아선다
    if (ch.gone) enter(ch, instant);
  }
  function leave(ch) {
    ch.leaving = true;
    flash(ch, '👋', T('bub.leave'), 2500);
    ch.targetKey = null;
    reconcile(ch);
  }
  function vanish(ch, quiet) {
    ch.leaving = false;
    ch.gone = true;
    ch.flash = null;
    clearTimeout(ch.flashTimer);
    releaseSpot(ch);
    releaseHold(ch);
    if (!quiet) openDoor();
    applyClass(ch);
    ch.ov.root.classList.add('gone');
    updateZones();
    reportOut();
  }
  function enter(ch, instant) {
    ch.gone = false;
    ch.ov.root.classList.remove('gone');
    ch.ov.dirty = true;
    ch.targetKey = null;
    if (!instant) {
      // 문에서 나타나 자리로 걸어간다(움직임 줄이기면 reconcile 이 바로 옮긴다)
      stopWalk(ch, false);
      ch.pos = scene.doorPos.slice();
      ch.dest = { pos: ch.pos.slice(), pose: 'stand', face: 'front', flip: 1, at: 'door' };
      settle(ch);
      openDoor();
    }
    applyClass(ch);
    reportOut();
  }
  let outKey = '';
  function reportOut() {
    const ids = list.map((a) => a.id).filter((id) => chars.get(id)?.gone);
    const k = ids.join('\u0001');
    if (k === outKey) return;
    outKey = k;
    if (onOutside) onOutside(ids);
  }
  // 모임 자리의 참석자는 지금 말하는 한 사람 쪽을 본다(좌우 뒤집기만). 말하는 사람이 없거나 여럿이면 자리의 기본 방향
  function meetFlip(ch, d) {
    const sp = meet && meet.speakerId ? chars.get(meet.speakerId) : null;
    if (!sp || sp === ch || !ch.st.meeting || !talking(sp) || !sp.dest || sp.dest.at !== 'meeting') return d.flip ?? 1;
    const [tx] = scene.toScreen(sp.dest.pos), [mx] = scene.toScreen(d.pos);
    return Math.abs(tx - mx) < 1 ? d.flip ?? 1 : tx < mx ? -1 : 1;
  }
  function lookAtSpeaker() {
    if (!scene) return;
    for (const ch of chars.values()) {
      if (ch.helper || ch.walking || ch.busy || !ch.dest || ch.dest.at !== 'meeting' || ch.at !== 'meeting') continue;
      const f = meetFlip(ch, ch.dest);
      if (f !== ch.flip) { ch.flip = f; applyClass(ch); }
    }
  }
  // 건물 이름표의 열쇠 → 그 건물에 해당하는 자리 이름(마을과 사무실 스킨이 이름을 다르게 쓴다)
  const ZONE_SPOT = { library: 'shelf', tower: 'search', workshop: 'server', plaza: 'meeting', company: 'desk', dev: 'desk' };
  function updateZones() {
    const act = new Set();
    for (const ch of chars.values()) {
      if (ch.walking || ch.gone) continue;
      if (ch.spot && ch.at === ch.spot.name) act.add(ch.spot.name);
      else if (ch.at === 'desk' && !quietState(ch)) act.add('desk');
    }
    for (const z of ['search', 'meeting', 'server', 'lounge', 'shelf']) svg.classList.toggle('act-' + z, act.has(z));
    // 이름표는 누가 그 건물에 있을 때만 또렷하게(없으면 흐리게, 띠가 작을 때는 숨긴다)
    for (const z of zoneEls) z.el.classList.toggle('on', act.has(ZONE_SPOT[z.key] || z.key));
    if (auto) reframe();
  }

  // ── 태그 충돌 회피 ──
  // 화면 좌표의 태그·말풍선 사각형이 겹치면, 앞(화면 아래)쪽 캐릭터 태그는 제자리에 두고
  // 뒤쪽 태그의 토큰 줄을 접은 뒤 그래도 겹치면 위로 밀어 올린다. 선택된 태그는 항상 제자리·맨 앞.
  let layoutRaf = 0, curUi = 1, zoneEls = [];
  let layoutQueued = false;
  function scheduleLayout() {
    if (destroyed) return;
    if (quality === 'static') {
      // static: 렌더 루프(rAF) 없이 같은 틱 끝에 한 번만 계산
      if (!layoutQueued) { layoutQueued = true; queueMicrotask(() => { layoutQueued = false; layoutTags(); }); }
      return;
    }
    if (!layoutRaf) layoutRaf = requestAnimationFrame(layoutTags);
  }
  function measure(o) {
    o.dirty = false;
    const l2vis = !o.l2.hidden && !o.compact;
    if (l2vis) o.l2h = o.l2.offsetHeight;
    else if (o.l2.hidden) o.l2h = 0;
    o.tw = o.tag.offsetWidth;
    o.l1h = o.l1.offsetHeight;
    o.tpad = Math.max(0, o.tag.offsetHeight - o.l1h - (l2vis ? o.l2h : 0));
    const show = o.bub.classList.contains('show');
    o.bw = show ? o.bub.offsetWidth : 0;
    o.bh = show ? o.bub.offsetHeight : 0;
  }
  function layoutTags() {
    if (layoutRaf) { cancelAnimationFrame(layoutRaf); layoutRaf = 0; }
    if (!scene || destroyed) return;
    const list = [];
    for (const ch of chars.values()) if (!ch.gone && ch.ov.root.isConnected) list.push(ch);
    for (const ch of list) if (ch.ov.dirty) measure(ch.ov); // 읽기를 먼저 몰아서(레이아웃 강제 1회)
    // 이미 올라가 있는 태그는 계속 뒤쪽 취급(걷는 두 캐릭터가 엇갈릴 때 위아래가 자꾸 뒤바뀌지 않게)
    const key = (c) => c.item.depth - (c.ov.lift > 0 ? 0.8 : 0);
    list.sort((a, b) => ((b.id === selected) - (a.id === selected)) || (key(b) - key(a)));
    const ui = curUi, gap = 3 * ui, maxLift = 160 * ui;
    const placed = [];
    const rects = (o, lift, compact) => {
      const th = (o.l1h + (compact ? 0 : o.l2h) + o.tpad) * ui, tw = o.tw * ui, b = o.ay - lift;
      const out = [[o.ax - tw / 2, b - th, o.ax + tw / 2, b]];
      if (o.bw) {
        const bw = o.bw * ui, bb = b - th - 4 * ui;
        out.push([o.ax - bw / 2, bb - o.bh * ui, o.ax + bw / 2, bb]);
      }
      return out;
    };
    const hit = (rs) => {
      for (const a of rs) for (const p of placed) if (a[0] < p[2] && a[2] > p[0] && a[1] < p[3] && a[3] > p[1]) return a[3] - p[1];
      return 0;
    };
    for (const ch of list) {
      const o = ch.ov;
      let compact = false, lift = 0;
      let rs = rects(o, 0, false);
      if (ch.id !== selected) {
        if (o.l2h && hit(rs)) { compact = true; rs = rects(o, 0, true); }
        for (let k = 0; k < 12; k++) {
          const need = hit(rs);
          if (!need) break;
          lift = Math.min(maxLift, lift + need + gap);
          rs = rects(o, lift, compact);
          if (lift >= maxLift) break;
        }
      }
      placed.push(...rs);
      if (compact !== o.compact) { o.compact = compact; o.root.classList.toggle('compact', compact); }
      if (Math.abs(lift - o.lift) > 0.5) {
        // 피할 때(위로)는 빠르게, 제자리로 내려올 때만 천천히
        const dur = lift > o.lift ? '0s' : '.16s';
        o.lifter.style.transitionDuration = dur;
        o.stem.style.transitionDuration = dur;
        o.lift = lift;
        o.lifter.style.transform = lift ? `translateY(${(-lift).toFixed(1)}px)` : '';
        o.stem.style.height = `${lift.toFixed(1)}px`;
        o.root.classList.toggle('lifted', lift > 4);
      }
    }
    // 태그에 가려지는 구역 표지판은 흐리게
    const zs = ui * 0.82;
    for (const z of zoneEls) {
      if (!z.w) { const r = z.el.firstChild; z.w = r.offsetWidth; z.h = r.offsetHeight; }
      const a = [z.x - (z.w * zs) / 2, z.y - (z.h * zs) / 2, z.x + (z.w * zs) / 2, z.y + (z.h * zs) / 2];
      const dim = placed.some((p) => a[0] < p[2] && a[2] > p[0] && a[1] < p[3] && a[3] > p[1]);
      if (dim !== z.dim) { z.dim = dim; z.el.classList.toggle('dim', dim); }
    }
  }

  // ── 걷기 ──
  function walkTo(ch, pos, instant) {
    stopWalk(ch, false);
    const far = Math.hypot(pos[0] - ch.pos[0], pos[1] - ch.pos[1]);
    if (instant || still() || far < 1e-3) {
      ch.pos = pos.slice();
      place(ch);
      return Promise.resolve(true);
    }
    return new Promise((res) => {
      ch.walking = { path: scene.path(ch.pos, pos), i: 1, res };
      ch.pose = 'walk'; ch.lift = 0; ch.at = 'walk';
      apply(ch);
      updateZones();
      kick();
    });
  }
  function stopWalk(ch, ok) {
    const w = ch.walking;
    if (!w) return;
    ch.walking = null;
    ch.rig.setWalk(null);
    w.res(ok);
  }
  function dirFace(ch, dx, dy) {
    const sx = scene.mode === 'vector' ? dx - dy : dx;
    const sy = scene.mode === 'vector' ? dx + dy : dy;
    const face = sy < -0.2 * Math.abs(sx) ? 'back' : 'front';
    const flip = Math.abs(sx) > 1e-3 ? (sx < 0 ? -1 : 1) : ch.flip;
    if (face !== ch.face || flip !== ch.flip) { ch.face = face; ch.flip = flip; applyClass(ch); }
  }
  function tick(t) {
    raf = 0;
    if (destroyed) return;
    const dt = lastT ? Math.min(0.05, (t - lastT) / 1000) : 1 / 60;
    lastT = t;
    let any = false;
    for (const ch of chars.values()) {
      const w = ch.walking;
      if (!w) continue;
      any = true;
      let rem = scene.speed * dt * (ch.helper ? 1.15 : 1);
      while (rem > 0 && w.i < w.path.length) {
        const tg = w.path[w.i];
        const dx = tg[0] - ch.pos[0], dy = tg[1] - ch.pos[1];
        const d = Math.hypot(dx, dy);
        if (d > 1e-4) dirFace(ch, dx, dy);
        if (d <= rem) { ch.pos = tg.slice(); rem -= d; ch.dist += d; w.i++; }
        else { ch.pos[0] += (dx / d) * rem; ch.pos[1] += (dy / d) * rem; ch.dist += rem; rem = 0; }
      }
      // 다리 프레임은 이동 거리로 넘김(발 미끄러짐 방지)
      ch.rig.setWalk((ch.dist / (scene.stride || 0.36)) * Math.PI);
      place(ch);
      if (w.i >= w.path.length) { ch.walking = null; ch.rig.setWalk(null); w.res(true); }
    }
    if (any) { layoutTags(); raf = requestAnimationFrame(tick); }
    else { lastT = 0; layoutTags(); }
  }
  function kick() {
    if (!raf && !destroyed) { lastT = 0; raf = requestAnimationFrame(tick); }
  }
  function finishAll() {
    for (const ch of chars.values()) {
      if (!ch.walking) continue;
      const p = ch.walking.path;
      ch.pos = p[p.length - 1].slice();
      place(ch);
      stopWalk(ch, true);
    }
  }

  // ── 상태 변경 ──
  // 상태가 실제로 바뀔 때만 호출됨 → 같은 상태 반복 setState 로는 타이머가 리셋되지 않음
  function onStateChange(ch, first) {
    clearTimers(ch);
    ch.longThink = false;
    ch.relax = false;
    ch.doneQuiet = false;
    const s = ch.st.state;
    if (first && s === 'done' && ch.agent.out) ch.relax = true; // 그림을 열 때 이미 끝난 밖 주민은 들어왔다 나가지 않고 밖에 있는다(결정 0048)
    if (s === 'done') ch.timers.doneBub = setTimeout(() => { if (ch.st.state === 'done') { ch.doneQuiet = true; updateBubble(ch); } }, DONE_BUBBLE_MS);
    if (s === 'thinking') ch.timers.think = setTimeout(() => { if (ch.st.state === 'thinking') { ch.longThink = true; reconcile(ch); } }, LONG_THINK_MS);
    if (s === 'done') ch.timers.done = setTimeout(() => { if (ch.st.state === 'done') { ch.relax = true; reconcile(ch); apply(ch); } }, DONE_RELAX_MS);
    reconcile(ch);
  }
  function setState(id, patch = {}) {
    const ch = chars.get(id);
    if (!ch || !patch || typeof patch !== 'object') return;
    const prev = ch.st.state, prevTool = ch.st.tool;
    const prevMeet = !!ch.st.meeting, prevErrand = ch.st.errand;
    const first = !ch.seen; // 이 주민이 처음 받는 상태인가
    ch.seen = true;
    for (const k of ['state', 'text', 'tool', 'tokens', 'badge', 'meeting']) if (patch[k] !== undefined) ch.st[k] = patch[k];
    if (patch.errand !== undefined) ch.st.errand = patch.errand === 'search' ? 'search' : null; // 심부름: 지금은 회의 중 조사('search')만
    if (patch.subs !== undefined) ch.st.subs = Math.max(0, Math.floor(Number(patch.subs) || 0)); // 지금 도는 서브에이전트 수(이름표의 ↳N)
    if (!STATES.has(ch.st.state)) ch.st.state = 'idle';
    if (ch.st.state !== prev) onStateChange(ch, first);
    else if (ch.st.tool !== prevTool || !!ch.st.meeting !== prevMeet || ch.st.errand !== prevErrand) reconcile(ch);
    apply(ch);
  }

  // ── handoff ──
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function flyPaper(from, to) {
    if (still()) return;
    const a = scene.toScreen(from.pos, 0), b = scene.toScreen(to.pos, to.lift);
    const sa = from.scale * scene.charScale, sb = to.scale * scene.charScale;
    const f = div('oc-fly');
    f.textContent = '📄';
    f.style.transform = `translate(${a[0]}px,${a[1] - 40 * sa}px)`;
    ovl.append(f);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      f.style.transform = `translate(${b[0]}px,${b[1] - 62 * sb}px) scale(.7)`;
      f.style.opacity = '0';
    }));
    setTimeout(() => f.remove(), 900);
  }
  function flash(ch, icon, text, ms = 1900) {
    ch.flash = { icon, text: head(text, 18) };
    updateBubble(ch);
    // 상태 타이머(clearTimers)와 분리: 상태가 바뀌어도 받은 표시는 제시간에 사라지게
    clearTimeout(ch.flashTimer);
    ch.flashTimer = setTimeout(() => { ch.flash = null; updateBubble(ch); }, ms);
  }
  function handoff(fromId, toId, label = '') {
    const from = chars.get(fromId), to = chars.get(toId);
    if (!scene || !from || !to || from === to) return Promise.resolve(false);
    return new Promise((resolve) => {
      const job = async () => {
        // 넘겨주는 쪽이 마을 밖(숨어 있음)이면 안 보이는 채로 걷지 않고 그 사람 책상에서 서류만 날린다(결정 0048)
        if (from.gone) {
          if (destroyed || chars.get(fromId) !== from || chars.get(toId) !== to) return resolve(false);
          flyPaper({ pos: from.desk ? from.desk.chairPos : scene.doorPos, scale: from.scale }, to);
          flash(to, '📥', label || T('bub.received'));
          return resolve(true);
        }
        let ok = false, dest = null;
        const cleanup = () => {
          to.visitors = Math.max(0, to.visitors - 1);
          from.carry = null;
          from.busy = false;
          from.targetKey = null;
          if (chars.get(fromId) === from) { apply(from); reconcile(from); }
        };
        // 걷는 도중 씬이 다시 만들어지면(스킨·인원 변경) 새 씬에서 이어서 전달(최대 3번)
        for (let attempt = 0; attempt < 3 && !ok; attempt++) {
          if (destroyed || chars.get(fromId) !== from || chars.get(toId) !== to) return resolve(false);
          const g0 = gen;
          from.busy = true;
          from.carry = String(label || T('misc.papers'));
          releaseSpot(from);
          from.targetKey = 'visit';
          const k = to.visitors++;
          const atDesk = to.at === 'desk' && to.desk && !to.walking;
          // 마을: 받는 사람이 집에 있으면(곧 출근할 다음 단계) 빈 집 대신 그 사람 회사 책상으로 가져다 둠
          const atHome = to.house && to.desk && (to.at === 'house' || to.dest?.at === 'house' || to.dest?.at === 'desk');
          const outside = to.desk && (to.gone || to.leaving); // 마을 밖 주민이면 그 사람 책상에 가져다 둔다(결정 0048)
          const vpos = atDesk || atHome || outside ? scene.visitor(to.desk, k) : scene.beside(to.pos, k);
          dest = { pos: vpos, pose: 'stand', face: 'front', flip: 1, at: 'visit' };
          from.dest = dest;
          apply(from);
          ok = await walkTo(from, vpos);
          if (ok && !destroyed && gen === g0 && chars.get(toId) === to) break;
          ok = false;
          const rebuilt = gen !== g0;
          cleanup();
          if (!rebuilt || destroyed) return resolve(false);
        }
        if (!ok) return resolve(false);
        const [ax] = scene.toScreen(from.pos), [bx] = scene.toScreen(to.pos);
        dest.flip = bx < ax ? -1 : 1;
        settle(from);
        flyPaper(from, to);
        from.carry = null;
        apply(from);
        flash(to, '📥', label || T('bub.received'));
        resolve(true);
        await sleep(still() ? 120 : 700);
        cleanup();
      };
      from.queue = from.queue.then(job, job);
    });
  }

  // ── 서브에이전트 ──
  function openDoor() {
    if (!scene || !scene.door) return;
    scene.door.classList.add('open');
    clearTimeout(doorTimer);
    doorTimer = setTimeout(() => scene && scene.door && scene.door.classList.remove('open'), 1700);
  }
  function helperHome(ch) {
    const p = chars.get(ch.parentId);
    if (!p) return scene.doorPos.slice();
    const sibs = [...chars.values()].filter((h) => h.helper && h.parentId === ch.parentId && !h.leaving);
    const k = Math.max(0, sibs.indexOf(ch));
    // 부모가 자리에 있으면 책상 옆, 다른 방에 가 있으면(또는 가는 중이면) 그 목적지 옆
    const away = p.dest && p.dest.at !== 'desk' && p.dest.at !== 'visit';
    const base = away ? p.dest.pos : p.desk ? p.desk.chairPos : p.pos;
    return scene.beside(base, k);
  }
  function spawnHelper(parentId, o = {}) {
    const parent = chars.get(parentId);
    if (!scene || !parent || parent.helper) return null;
    const id = `${parentId}::sub${++helperSeq}`;
    const agent = { id, name: o.label || o.name || T('misc.helper'), color: colorOf(parent.agent), model: '', avatar: o.avatar };
    const ch = makeChar(agent, { helper: true, parentId });
    ch.autoName = !(o.label || o.name); // 기본 이름이면 언어를 바꿀 때 같이 바뀜
    chars.set(id, ch);
    if (parent.gone || parent.leaving) reconcile(parent); // 마을 밖 부모도 도우미와 같이 들어온다(결정 0048). 도우미 자리는 부모가 갈 자리 옆
    ch.pos = scene.doorPos.slice();
    ch.home = helperHome(ch);
    ch.st.state = o.state && STATES.has(o.state) ? o.state : 'idle';
    attach(ch);
    ch.dest = { pos: ch.pos.slice(), pose: 'stand', face: 'front', flip: 1, at: 'door' };
    settle(ch);
    openDoor();
    ch.timers.spawn = setTimeout(() => reconcile(ch), still() ? 0 : 420);
    return id;
  }
  function dismissHelper(id) {
    const ch = chars.get(id);
    if (!ch || !ch.helper) return Promise.resolve(false);
    if (ch.leavingP) return ch.leavingP;
    ch.leaving = true;
    clearTimers(ch);
    const parent = chars.get(ch.parentId);
    if (parent) reconcile(parent); // 도우미가 다 나가면 마을 밖 부모는 쉬는 대로 다시 나간다
    ch.leavingP = new Promise((res) => {
      flash(ch, '👋', T('bub.leave'), 4000);
      const go = () => {
        ch.busy = false;
        ch.targetKey = null;
        reconcile(ch);
        const wait = () => {
          if (destroyed || chars.get(id) !== ch) return res(false);
          if (ch.walking || ch.at !== 'door') { setTimeout(wait, 120); return; }
          openDoor();
          ch.gone = true;
          applyClass(ch);
          ch.ov.root.classList.add('gone');
          setTimeout(() => { if (chars.get(id) === ch) removeChar(ch); res(true); }, still() ? 0 : 480);
        };
        wait();
      };
      // handoff 중이면 끝난 뒤 퇴근
      ch.queue = ch.queue.then(go, go);
    });
    return ch.leavingP;
  }

  // ── 씬 구성 ──
  function applySkinVars() {
    root.className = root.className.replace(/\boc-skin-\S+/g, '').trim() + ` oc-skin-${skin.type === 'image' ? 'custom' : skin.type === 'village' ? 'village' : skin.id}`;
    const p = skin.palette;
    root.style.setProperty('--oc-bg1', p ? p.bg : '#20242c');
    root.style.setProperty('--oc-bg2', p ? p.bg2 : '#14171d');
    applyModeClasses();
  }
  function applyModeClasses() {
    root.classList.toggle('oc-reduced', reduced);
    root.classList.toggle('oc-q-lite', quality === 'lite');
    root.classList.toggle('oc-q-static', quality === 'static');
  }
  function rebuild() {
    gen++;
    for (const ch of chars.values()) stopWalk(ch, false);
    spotOcc.clear();
    clearTimeout(doorTimer);
    const hidx = houseIndexes(list); // 집 칸은 주민 순서 그대로, 밖 주민 칸만 비워 나무로(결정 0048)
    scene = skin.type === 'image' ? buildImageScene(skin, list.length)
      : skin.type === 'village' ? buildVillageScene(skin, list.length, { lite: quality !== 'full', away: hidx.flatMap((h, i) => (h < 0 ? [i] : [])) })
        : buildVectorScene(skin, list.length, { lite: quality !== 'full' });
    applySkinVars();
    svg.setAttribute('viewBox', `0 0 ${scene.width} ${scene.height}`);
    svg.setAttribute('width', scene.width);
    svg.setAttribute('height', scene.height);
    world.style.width = scene.width + 'px';
    world.style.height = scene.height + 'px';
    sorted = scene.items.slice().sort((a, b) => a.depth - b.depth);
    sortLayer.replaceChildren(...sorted.map((i) => i.el));
    svg.replaceChildren(scene.defs, scene.stat, sortLayer, scene.labels);
    ovl.replaceChildren();
    // 구역 표지판·네온 간판(HTML)
    zoneEls = [];
    for (const z of scene.zones || []) {
      const d = div('oc-zone');
      const t = div('oc-zone-in');
      // 모임 자리(마을 광장·사무실 회의실) 이름표 밑에는 회의 진행(회의 2/3 · 차례)을 붙인다
      const sub = (ZONE_SPOT[z.key] || z.key) === 'meeting' ? div('oc-zone-sub') : null;
      zoneEls.push({ el: d, t, sub, key: z.key, x: z.x, y: z.y, w: 0, h: 0, dim: false });
      d.style.transform = `translate(${z.x.toFixed(1)}px,${z.y.toFixed(1)}px)`;
      t.textContent = T('zone.' + z.key);
      d.append(t);
      if (sub) d.append(sub);
      ovl.append(d);
    }
    updateMeetLabel();
    if (scene.neon) {
      const n = div('oc-neon');
      const [ox, oy] = scene.neon.origin;
      n.style.transform = `matrix(0.8944,-0.4472,0,1,${ox.toFixed(1)},${oy.toFixed(1)}) translateY(-100%)`;
      n.style.setProperty('--neon', scene.neon.color);
      n.textContent = scene.neon.text;
      ovl.append(n);
    }
    // 회의 결론 게시판(모임 자리 옆). 씬에 자리가 없으면(회의실 자리를 안 찍은 커스텀 그림) 만들지 않는다
    boardEl = null;
    if (scene.board) {
      boardEl = div('oc-mboard');
      boardEl.setAttribute('role', 'group');
      const inner = div('oc-mboard-in');
      boardTitle = div('oc-mboard-t');
      boardTitle.setAttribute('aria-hidden', 'true'); // 묶음 이름(aria-label)과 같은 글
      boardList = div('oc-mboard-cards');
      inner.append(boardTitle, boardList);
      boardEl.append(inner);
      boardEl.style.transform = `translate(${scene.board[0].toFixed(1)}px,${scene.board[1].toFixed(1)}px)`;
      boardEl.addEventListener('dblclick', (e) => e.stopPropagation()); // 카드를 두 번 눌러도 화면 맞춤이 되지 않게
      ovl.append(boardEl);
    }
    drawBoard(null);
    list.forEach((a, i) => {
      const ch = chars.get(a.id);
      ch.desk = scene.desks[i] || null;
      if (ch.desk) {
        ch.desk.setPlate(colorOf(a));
        ch.desk.group && ch.desk.group.setAttribute('data-agent-desk', a.id);
      }
      ch.house = (scene.houses && scene.houses[hidx[i]]) || null;
      if (ch.house) ch.house.setPlate(colorOf(a));
    });
    for (const ch of [...chars.values()]) {
      if (ch.helper && !chars.has(ch.parentId)) { chars.delete(ch.id); continue; }
      newRig(ch);
      ch.screenKey = null;
      ch.targetKey = null;
      ch.spot = null;
      ch.hold = null; // 맡아 둔 모임 자리와 그 표도 새 씬에서 다시 잡는다(표는 위에서 ovl 과 함께 지워졌다)
      ch.holdEl = null;
      attach(ch);
    }
    for (const ch of chars.values()) {
      if (ch.helper) ch.home = helperHome(ch);
      ch.pos = homeDef(ch).pos;
      reconcile(ch, true);
      if (ch.busy) { ch.dest = homeDef(ch); settle(ch); }
      apply(ch);
    }
    for (const ch of chars.values()) ch.ov.dirty = true;
    updateZones();
    fit();
    scheduleLayout();
    reportOut();
  }
  const visualKey = (a) => JSON.stringify([a.color || '', a.avatar || null]);
  function setAgents(arr) {
    const next = (Array.isArray(arr) ? arr : []).filter((a) => a && a.id != null).slice(0, MAX_DESKS).map((a) => ({ ...a, id: String(a.id) }));
    const same = !!scene && next.length === list.length && next.every((a, i) => a.id === list[i].id);
    const outChanged = next.some((a, i) => !!a.out !== !!(list[i] && list[i].out)); // 마을 밖 켜고 끄기: 집 수가 바뀌어 장면을 다시 만든다(결정 0048)
    const ids = new Set(next.map((a) => a.id));
    for (const ch of [...chars.values()]) if (!ch.helper && !ids.has(ch.id)) removeChar(ch);
    const changed = [];
    for (const a of next) {
      const ch = chars.get(a.id);
      if (!ch) chars.set(a.id, makeChar(a));
      else {
        if (visualKey(ch.agent) !== visualKey(a)) changed.push(ch);
        ch.agent = a;
      }
    }
    list = next;
    if (!same || outChanged) { rebuild(); return; }
    for (const ch of chars.values()) {
      if (changed.includes(ch)) {
        removeItem(ch.item);
        newRig(ch);
        insertItem(ch.item);
        if (ch.desk) ch.desk.setPlate(colorOf(ch.agent));
        if (ch.house) ch.house.setPlate(colorOf(ch.agent));
        ch.screenKey = null;
        place(ch);
      }
      apply(ch);
    }
  }
  function setSkin(s) {
    skin = resolveSkin(s);
    rebuild();
  }
  /**
   * 지금 회의(없으면 null): { phase, round, rounds, speakerId, opposerId }. speakerId 는 지금 말하는 한 사람(판정·결론은 진행자),
   * 의견 단계는 참석자(setState 의 meeting) 모두가 말한다. 바뀔 때만 다시 그린다
   */
  function setMeeting(m) {
    const next = m && typeof m === 'object' && MEET_PHASES.includes(m.phase)
      ? { phase: m.phase, round: Number(m.round) || 1, rounds: Number(m.rounds) || 1, speakerId: m.speakerId != null ? String(m.speakerId) : null, opposerId: m.opposerId != null ? String(m.opposerId) : null }
      : null;
    const sig = JSON.stringify(next);
    if (sig === meetSig) return;
    meetSig = sig;
    meet = next;
    updateMeetLabel();
    for (const ch of chars.values()) apply(ch);
    lookAtSpeaker();
  }
  function updateMeetLabel() {
    const txt = meet ? T('meet.progress', { r: meet.round, n: meet.rounds, phase: T('meet.phase.' + meet.phase) }) : '';
    for (const z of zoneEls) if (z.sub) { z.sub.textContent = txt; z.sub.hidden = !txt; }
  }
  /**
   * 회의 결론 게시판: [{ id, text }](왼쪽부터, 최대 3장). 앞의 목록에 없던 카드는 한 번 눈에 띄게 붙는다.
   * o.quiet 이면 새 카드 표시 없이(세션을 바꾸거나 처음 채울 때). 카드를 누르면 opts.onCard(id)
   */
  function setBoard(cards, o = {}) {
    const next = (Array.isArray(cards) ? cards : []).filter((c) => c && c.id != null && c.text).slice(0, 3).map((c) => ({ id: String(c.id), text: String(c.text) }));
    const sig = JSON.stringify(next);
    if (sig === boardSig) return;
    const prev = new Set(board.map((c) => c.id));
    boardSig = sig;
    board = next;
    drawBoard(o && o.quiet ? null : new Set(next.filter((c) => !prev.has(c.id)).map((c) => c.id)));
  }
  function drawBoard(fresh) {
    clearTimeout(boardTimer);
    if (!boardEl) return;
    boardEl.hidden = !board.length;
    boardEl.setAttribute('aria-label', T('board.title'));
    boardTitle.textContent = T('board.title');
    boardList.replaceChildren(...board.map((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = fresh && fresh.has(c.id) ? 'oc-card new' : 'oc-card';
      b.title = c.text;
      b.setAttribute('aria-label', T('board.open', { text: c.text }));
      const t = document.createElement('span');
      t.className = 'oc-card-t';
      t.textContent = c.text;
      b.append(t);
      b.addEventListener('click', (e) => { e.stopPropagation(); if (onCard) onCard(c.id); });
      return b;
    }));
    // 새 카드 표시(테두리)는 잠깐만
    if (fresh && fresh.size) boardTimer = setTimeout(() => { for (const b of boardList.children) b.classList.remove('new'); }, 4000);
  }
  function select(id) {
    const prev = selected;
    selected = id != null && chars.has(String(id)) ? String(id) : null;
    for (const x of new Set([prev, selected])) {
      const ch = x != null && chars.get(x);
      if (!ch) continue;
      applyClass(ch);
      const on = selected === x;
      ch.ov.root.classList.toggle('sel', on);
      ch.ov.dirty = true; // 고르면 이름표에 모델·토큰이 펼쳐져 크기가 바뀐다
      updateBubble(ch);
      ch.ov.root.style.zIndex = String(Math.round(ch.item.depth * 20) + (on ? 100000 : 0));
      scheduleLayout();
      if (ch.desk && ch.desk.group) ch.desk.group.classList.toggle('sel', on);
      if (ch.house) ch.house.group.classList.toggle('sel', on);
    }
  }

  // ── 카메라 ──
  const cam = { s: 1, x: 0, y: 0, fit: 1 };
  let wcTimer = 0, roRaf = 0;
  function applyCam() {
    world.style.transform = `translate(${cam.x.toFixed(1)}px,${cam.y.toFixed(1)}px) scale(${cam.s.toFixed(4)})`;
    const ui = +clamp(0.98 / cam.s, 0.75, 2.4).toFixed(3);
    world.style.setProperty('--ui', String(ui));
    if (ui !== curUi) { curUi = ui; scheduleLayout(); }
  }
  function hint() {
    world.style.willChange = 'transform';
    clearTimeout(wcTimer);
    wcTimer = setTimeout(() => { world.style.willChange = ''; }, 240);
  }
  // ── 자동 구도 ──
  // 띠가 낮아서 전체를 넣으면 캐릭터가 너무 작아질 때(CHAR_MIN 미만), 일하는 캐릭터들이 있는 곳만 확대해 보여 준다.
  // 사용자가 직접 움직이면(휠·끌기·+/-·화살표) 꺼지고, 맞춤 버튼·두 번 누르기·0 키로 다시 켠다.
  const CHAR_H = 76;      // 캐릭터 키 어림값(장면 단위, charScale 1 기준. 사람 그림의 머리 꼭대기는 약 87, 그림 아바타는 70)
  const CHAR_MIN = 44;    // 이보다 작게 보이면 확대한다(화면 px)
  const CHAR_MAX = 60;    // 확대해도 이보다 크게는 하지 않는다
  let auto = opts.autoFrame !== false;
  let goal = null, camRaf = 0, camT = 0;
  const quietState = (ch) => ch.st.state === 'idle' || ch.st.state === 'offline';
  function wholeView(vw, vh) {
    const s = Math.min(vw / scene.width, vh / scene.height) * 0.98;
    return { s, x: (vw - scene.width * s) / 2, y: (vh - scene.height * s) / 2 };
  }
  const needsEye = (ch) => ch.st.state === 'waiting' || ch.st.state === 'error';
  // 캐릭터들을 담는 상자(장면 좌표). 걷는 중이면 지금 자리부터 남은 길 전체를 담는다(건물을 돌아가는 길이 화면 밖으로 나가지 않게)
  function boxOf(list, ch1) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const ch of list) {
      const w = ch.walking;
      const h = ch1 * ch.scale;
      for (const p of (w ? [ch.pos, ...w.path.slice(w.i)] : [ch.pos])) {
        const [sx, sy] = scene.toScreen(p, 0);
        x0 = Math.min(x0, sx - h * 0.4); x1 = Math.max(x1, sx + h * 0.4);
        y0 = Math.min(y0, sy - 95 * ch.scale * (scene.charScale || 1)); y1 = Math.max(y1, sy); // 이름표는 발에서 95만큼 위에 뜬다
      }
    }
    return [x0, y0, x1, y1];
  }
  function frameGoal() {
    const vw = viewport.clientWidth, vh = viewport.clientHeight;
    if (!scene || vw < 10 || vh < 10) return null;
    const whole = wholeView(vw, vh);
    cam.fit = whole.s;
    const ch1 = CHAR_H * (scene.charScale || 1);
    root.classList.toggle('oc-compact', ch1 * whole.s < CHAR_MIN);
    if (!auto || ch1 * whole.s >= CHAR_MIN) return whole;
    // 볼 대상: 일하는 캐릭터(없으면 전원)
    const all = [...chars.values()].filter((ch) => !ch.gone && !ch.helper);
    const busy = all.filter((ch) => !quietState(ch));
    const pick = busy.length ? busy : all;
    if (!pick.length) return whole;
    // 이름표가 머리 위에 뜨므로 위쪽 여백을, 상태 칩 줄이 가리므로 아래쪽 여백을 둔다(화면 px)
    const padX = 70, padTop = 40, padBottom = 44;
    const fitOf = (b) => Math.min((vw - padX * 2) / Math.max(1, b[2] - b[0]), (vh - padTop - padBottom) / Math.max(1, b[3] - b[1]));
    const maxS = CHAR_MAX / ch1;
    let lo = Math.max(whole.s, CHAR_MIN / ch1);
    let box = boxOf(pick, ch1);
    let fitS = fitOf(box);
    if (fitS < lo) {
      // 다 담으려면 캐릭터가 너무 작아진다. 사람이 봐야 하는 캐릭터(승인 대기·오류)가 따로 있으면 그쪽을 담고,
      // 없으면 캐릭터가 조금 작아지더라도 일하는 캐릭터를 다 담는다
      const eye = pick.filter(needsEye);
      if (eye.length && eye.length < pick.length) { box = boxOf(eye, ch1); fitS = fitOf(box); }
      else lo = whole.s;
    }
    const s = clamp(fitS, lo, maxS);
    const edge = (v, size, view) => (size * s <= view ? (view - size * s) / 2 : clamp(v, view - size * s, 0)); // 장면 밖 빈 곳을 비추지 않는다
    return {
      s, box,
      x: edge(vw / 2 - ((box[0] + box[2]) / 2) * s, scene.width, vw),
      y: edge((vh + padTop - padBottom) / 2 - ((box[1] + box[3]) / 2) * s, scene.height, vh),
    };
  }
  function reframe(jump = false) {
    const g = frameGoal();
    if (!g) return;
    if (jump || still() || quality === 'static' || document.hidden) {
      cancelAnimationFrame(camRaf); camRaf = 0; goal = null;
      cam.s = g.s; cam.x = g.x; cam.y = g.y;
      applyCam();
      return;
    }
    // 대상이 지금 화면에 다 들어와 있고 크기도 비슷하면 움직이지 않는다(상태가 바뀔 때마다 화면이 움찔하지 않게)
    if (g.box && !goal) {
      const vw = viewport.clientWidth, vh = viewport.clientHeight;
      const inView = g.box[0] * cam.s + cam.x >= 24 && g.box[2] * cam.s + cam.x <= vw - 24 && g.box[1] * cam.s + cam.y >= 16 && g.box[3] * cam.s + cam.y <= vh - 36;
      if (inView && cam.s >= g.s * 0.8 && cam.s <= g.s * 1.25) return;
    }
    if (Math.abs(g.s - cam.s) < 1e-4 && Math.abs(g.x - cam.x) < 0.5 && Math.abs(g.y - cam.y) < 0.5) { goal = null; cancelAnimationFrame(camRaf); camRaf = 0; return; }
    goal = g;
    if (!camRaf) { camT = 0; camRaf = requestAnimationFrame(camStep); }
  }
  function camStep(t) {
    camRaf = 0;
    if (destroyed || !goal) return;
    const dt = camT ? Math.min(0.05, (t - camT) / 1000) : 1 / 60;
    camT = t;
    const k = 1 - Math.exp(-dt * 6); // 약 0.4초에 대부분 따라간다
    cam.s += (goal.s - cam.s) * k; cam.x += (goal.x - cam.x) * k; cam.y += (goal.y - cam.y) * k;
    if (Math.abs(goal.s - cam.s) < 1e-3 && Math.abs(goal.x - cam.x) < 0.6 && Math.abs(goal.y - cam.y) < 0.6) { cam.s = goal.s; cam.x = goal.x; cam.y = goal.y; goal = null; }
    applyCam();
    hint();
    if (goal) camRaf = requestAnimationFrame(camStep);
  }
  // 사용자가 직접 화면을 움직였다: 자동 구도를 끈다
  function manual() { auto = false; goal = null; cancelAnimationFrame(camRaf); camRaf = 0; }
  function fit() {
    if (!scene) return;
    auto = opts.autoFrame !== false;
    reframe(true);
  }
  /** 캐릭터를 화면 가운데로(zoom = 맞춤 배율의 몇 배) */
  function focus(id, zoom = 2) {
    const ch = chars.get(String(id));
    if (!ch || !scene) return;
    manual();
    const [sx, sy] = scene.toScreen(ch.pos, ch.lift);
    cam.s = clamp(cam.fit * zoom, cam.fit * 0.5, cam.fit * 2.5);
    cam.x = viewport.clientWidth / 2 - sx * cam.s;
    cam.y = viewport.clientHeight / 2 - (sy - 50 * ch.scale * scene.charScale) * cam.s;
    applyCam();
    hint();
  }
  function zoomAt(mx, my, f) {
    manual();
    const ns = clamp(cam.s * f, cam.fit * 0.5, Math.max(cam.fit * 2.5, CHAR_MAX / (CHAR_H * (scene?.charScale || 1))));
    cam.x = mx - (mx - cam.x) * (ns / cam.s);
    cam.y = my - (my - cam.y) * (ns / cam.s);
    cam.s = ns;
    applyCam();
    hint();
  }
  mkBtn('+', 'ui.zoomIn', () => zoomAt(viewport.clientWidth / 2, viewport.clientHeight / 2, 1.25));
  mkBtn('−', 'ui.zoomOut', () => zoomAt(viewport.clientWidth / 2, viewport.clientHeight / 2, 0.8));
  mkBtn('⤢', 'ui.fit', fit);

  const onWheel = (e) => {
    e.preventDefault();
    const r = viewport.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-clamp(e.deltaY, -120, 120) * 0.0018));
  };
  let drag = null;
  const onDown = (e) => {
    if (e.button !== 0) return;
    root.focus({ preventScroll: true });
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false, target: e.target };
  };
  const onMove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
      try { viewport.setPointerCapture(e.pointerId); } catch { /* 무시 */ }
      root.classList.add('oc-grabbing');
    }
    if (drag.moved) { manual(); cam.x = drag.cx + dx; cam.y = drag.cy + dy; applyCam(); hint(); }
  };
  const onUp = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    root.classList.remove('oc-grabbing');
    if (!d.moved && e.type === 'pointerup') clickAt(d.target);
  };
  function clickAt(target) {
    if (!target || !target.closest) return;
    let id = null;
    const a = target.closest('[data-agent]');
    if (a) id = a.getAttribute('data-agent');
    if (!id) {
      const dk = target.closest('[data-desk]') || target.closest('[data-house]');
      if (dk) { const i = +(dk.getAttribute('data-desk') ?? dk.getAttribute('data-house')); id = list[i] ? list[i].id : null; }
    }
    const ch = id && chars.get(id);
    if (!ch) return;
    const pick = ch.helper ? ch.parentId : ch.id;
    select(pick);
    if (onSelect) onSelect(pick);
  }
  const onKey = (e) => {
    const step = 40;
    if (e.key === '+' || e.key === '=') zoomAt(viewport.clientWidth / 2, viewport.clientHeight / 2, 1.2);
    else if (e.key === '-') zoomAt(viewport.clientWidth / 2, viewport.clientHeight / 2, 1 / 1.2);
    else if (e.key === '0') fit();
    else if (e.key === 'ArrowLeft') { manual(); cam.x += step; applyCam(); }
    else if (e.key === 'ArrowRight') { manual(); cam.x -= step; applyCam(); }
    else if (e.key === 'ArrowUp') { manual(); cam.y += step; applyCam(); }
    else if (e.key === 'ArrowDown') { manual(); cam.y -= step; applyCam(); }
    else return;
    e.preventDefault();
  };
  viewport.addEventListener('wheel', onWheel, { passive: false });
  viewport.addEventListener('pointerdown', onDown);
  viewport.addEventListener('pointermove', onMove);
  viewport.addEventListener('pointerup', onUp);
  viewport.addEventListener('pointercancel', onUp);
  viewport.addEventListener('dblclick', fit);
  root.addEventListener('keydown', onKey);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { cancelAnimationFrame(roRaf); roRaf = requestAnimationFrame(() => { if (auto) reframe(true); else frameGoal(); }); }) : null;
  if (ro) ro.observe(viewport);
  const onVis = () => {
    root.classList.toggle('oc-hidden', !!document.hidden);
    if (document.hidden) finishAll();
    else scheduleLayout();
  };
  document.addEventListener('visibilitychange', onVis);
  const onMq = () => { if (reducedOpt == null) setReducedMotion(null); };
  if (mq && mq.addEventListener) mq.addEventListener('change', onMq);
  onVis();

  function setReducedMotion(v) {
    reducedOpt = v;
    reduced = !!(v ?? (mq && mq.matches));
    applyModeClasses();
    if (reduced) finishAll();
  }

  // 컨테이너가 화면 밖이면(스크롤·접힌 패널) 애니메이션 일시정지, 이동은 순간이동
  const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver((ents) => {
    const vis = ents.some((e) => e.isIntersecting);
    if (offscreen === !vis) return;
    offscreen = !vis;
    root.classList.toggle('oc-offscreen', offscreen);
    if (offscreen) finishAll(); else scheduleLayout();
  }) : null;
  if (io) io.observe(root);

  /** 언어 바꾸기(ko/en/zh/ja, 모르면 en) — 표지판·말풍선·태그·버튼을 바로 다시 그림 */
  function setLanguage(l) {
    lang = normLang(l || 'en');
    root.lang = lang;
    root.setAttribute('aria-label', T('ui.office'));
    for (const [b, key] of ctlBtns) { b.title = T(key); b.setAttribute('aria-label', T(key)); }
    for (const z of zoneEls) { z.t.textContent = T('zone.' + z.key); z.w = 0; }
    for (const ch of chars.values()) {
      if (ch.helper && ch.autoName) ch.agent.name = T('misc.helper');
      ch.ov.key.tag = '';
      ch.ov.key.bub = '';
      updateTag(ch);
      updateBubble(ch);
      ch.ov.dirty = true;
      if (ch.holdEl) ch.holdEl.firstChild.textContent = T('meet.away');
    }
    updateMeetLabel();
    drawBoard(null);
    scheduleLayout();
  }
  /** 품질: full(기본) | lite(장식 반복 애니메이션 끔·장식 요소 축소, 걷기 유지) | static(애니메이션 0, 순간이동, 렌더 루프 없음) */
  function setQuality(q) {
    if (!QUALITIES.includes(q) || q === quality) return;
    const wasLite = quality !== 'full';
    quality = q;
    applyModeClasses();
    if (still()) finishAll();
    if ((q !== 'full') !== wasLite && skin.type !== 'image') rebuild();
    else scheduleLayout();
  }

  rebuild();

  return {
    setAgents,
    setState,
    setMeeting,
    setBoard,
    handoff,
    setSkin,
    select,
    spawnHelper,
    dismissHelper,
    fit,
    focus,
    setReducedMotion,
    setLanguage,
    setQuality,
    get skin() { return skin; },
    get lang() { return lang; },
    get quality() { return quality; },
    getSnapshot() {
      return [...chars.values()].map((ch) => {
        const [sx, sy] = scene ? scene.toScreen(ch.pos, ch.lift) : [0, 0];
        const o = {
          id: ch.id, state: ch.st.state,
          pos: { x: Math.round(ch.pos[0] * 1000) / 1000, y: Math.round(ch.pos[1] * 1000) / 1000 },
          screen: { x: Math.round(sx), y: Math.round(sy) },
          at: ch.walking ? 'walking' : ch.at, moving: !!ch.walking, face: ch.face, pose: ch.pose,
        };
        if (ch.carry != null) o.carry = ch.carry;
        if (ch.helper) { o.helper = true; o.parentId = ch.parentId; }
        else if (ch.gone) o.out = true; // 마을 밖(보이지 않음)
        return o;
      });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      gen++;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(roRaf);
      cancelAnimationFrame(camRaf);
      cancelAnimationFrame(layoutRaf);
      clearTimeout(wcTimer);
      clearTimeout(doorTimer);
      clearTimeout(boardTimer);
      for (const ch of chars.values()) { stopWalk(ch, false); clearTimers(ch); clearTimeout(ch.flashTimer); }
      for (const ch of chars.values()) clearTimeout(ch.outTimer);
      chars.clear();
      if (ro) ro.disconnect();
      if (io) io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      if (mq && mq.removeEventListener) mq.removeEventListener('change', onMq);
      root.remove();
    },
  };
}
