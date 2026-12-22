// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 웹 브라우저 쓰기 화면(결정 0029): 에이전트 편집의 스위치, 설정의 전역 켜기·허용 도메인, 세션 오른쪽 패널의 "브라우저" 탭, 도구 블록의 작은 그림.
// 탭은 에이전트가 찍은 화면(스크린샷)을 보여 주고, 진짜 브라우저 방식으로 브라우저를 쓰는 동안에는 그 브라우저의 실시간 화면도 보여 준다(결정 0040)
import { useEffect, useRef, useState } from 'preact/hooks';
import { html, Modal, Toggle, PERM_LABEL } from '../ui.js';
import { state, toast, agentById, providerById, changed } from '../state.js';
import { browserUrl, liveUrl, get, post } from '../api.js';
import { t, locale } from '../i18n/index.js';

const RECENT = 20; // 넘겨 볼 수 있는 최근 화면 수
// 붙는 권한 단계(서버 server/browser.js 의 BROWSER_PERMS 와 같게): 파일 편집 허용·자동 판단·전부 허용
const BROWSER_PERMS = ['edit', 'auto', 'full'];
// 브라우저 방식(결정 0034, 서버 BROWSER_MODES 에 자동을 더한 것과 같게)과 이름·한 줄 설명·보안 안내
const MODES = () => [
  ['auto', t('자동'), t('설치된 크롬이나 엣지를 찾으면 진짜 브라우저, 못 찾으면 빈 브라우저로 붙어.'), ''],
  ['profile', t('진짜 브라우저'), t('이 PC에 설치된 크롬이나 엣지를 창을 띄워 써. 로그인은 데이터 폴더 안의 앱 전용 프로필에 남고, 내 평소 브라우저 프로필과는 따로야.'), t('보안: 이 프로필에 로그인해 둔 계정으로 에이전트가 행동할 수 있어. 에이전트에게 맡길 사이트만 로그인해 둬. 사람이 안 보는 실행(예약 실행, 한도가 풀린 뒤 저절로 이어 간 실행)에는 붙지 않아(빈 브라우저로 붙어).')],
  ['isolated', t('빈 브라우저'), t('창 없이 뜨는 일회용 브라우저야. 로그인도 기록도 남지 않아. 자동화 브라우저를 막는 사이트에서는 막힐 수 있어.'), t('보안: 로그인한 계정이 없어서 가장 좁아.')],
  ['aside', 'Aside', t('Aside(AI 브라우저)의 브라우저 에이전트에게 맡겨. 이 PC에 aside 명령이 있어야 하고, 권한이 "전부 허용"인 에이전트에만 붙어. 화면 기록(브라우저 탭)은 안 돼.'), t('보안: MCP 도구 repl·memory_search 만 빼. exec 가 Aside 안에서 무엇을 하는지는 앱이 막지 못해. 기본은 시크릿 창이고, 사람이 안 보는 실행(예약 실행, 한도가 풀린 뒤 저절로 이어 간 실행)에는 붙지 않아.')],
];
const MODE_KEYS = ['profile', 'isolated', 'aside']; // 서버 BROWSER_MODES 와 같게(그 밖의 값은 자동)
const CHANNELS = () => [['auto', t('자동(크롬 먼저)')], ['chrome', t('크롬')], ['msedge', t('엣지')]];
const chName = (c) => (c === 'msedge' ? t('엣지') : c === 'chrome' ? t('크롬') : c);
const modeName = (m) => (m === 'profile' ? t('진짜 브라우저(앱 전용 프로필)') : m === 'aside' ? t('Aside 브라우저') : t('빈 브라우저(창 없음·로그인 없음)'));
// 진짜 브라우저로 붙을 수 있는데(진짜 브라우저를 골랐거나 자동) 허용 도메인이 비었는가(결정 0034)
const noOrigins = () => !(state.settings.browserOrigins || []).length;
const originWarn = () => t('⚠ 허용 도메인이 비어 있어서 진짜 브라우저(로그인이 남는 프로필)로 붙으면 에이전트가 어느 사이트에나 갈 수 있어. 설정 → 기본값의 허용 도메인에 갈 사이트만 적어 두는 게 좋아(보안 경계는 아니야).');
const mb = (n = 0) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}GB` : `${(n / 1e6).toFixed(1)}MB`);
const permName = (k) => String(PERM_LABEL[k]?.[0] || k).replace(/\s*⚠/, '');

// 세션에서 찍힌 화면(오래된 것부터): 에이전트 답의 도구 블록에 붙은 shot 을 모은다
export function browserShots(s) {
  const out = [];
  for (const m of s?.messages || []) {
    if (m.role !== 'agent') continue;
    for (const b of m.blocks || []) if (b.shot?.file) out.push({ ...b.shot, msgId: m.id, blockId: b.id });
  }
  return out.sort((x, y) => (x.at || 0) - (y.at || 0));
}
// 이 세션에서 브라우저를 받은 실행이 있었나(탭을 보일지)
export const browserUsed = (s) => (s?.messages || []).some((m) => m.browser || (m.blocks || []).some((b) => b.shot));
const keyOf = (x) => `${x.agentId}/${x.file}`;
const srcOf = (sid, x) => browserUrl(sid, x.agentId, x.file);

// 본 화면의 시각(세션마다, 이 브라우저에만). 탭의 점 표시에 쓴다
const seenKey = (sid) => `browserSeen:${sid}`;
function seenAt(sid) { try { return Number(localStorage.getItem(seenKey(sid))) || 0; } catch { return 0; } }
function markSeen(sid, at) { try { if (at > seenAt(sid)) localStorage.setItem(seenKey(sid), String(at)); } catch { /* 저장 못 해도 화면은 그대로 */ } }

function when(at) {
  return at ? new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '';
}

// 그림(지워진 파일이면 안내 글)
function ShotImg({ sid, shot, cls = '' }) {
  const [gone, setGone] = useState(false);
  useEffect(() => setGone(false), [keyOf(shot)]);
  if (gone) return html`<div class=${`bshot-gone ${cls}`}>${t('이 화면 파일은 지워졌어(폴더 상한).')}</div>`;
  return html`<img class=${cls} src=${srcOf(sid, shot)} alt=${shot.title || t('브라우저 화면')} loading="lazy" onError=${() => setGone(true)} />`;
}

// 크게 보기
function BigShot({ sid, shot, onClose }) {
  return html`<${Modal} title=${shot.title || shot.url || t('브라우저 화면')} onClose=${onClose} size="wide">
    <div class="bshot-big"><${ShotImg} sid=${sid} shot=${shot} /></div>
    ${shot.url && html`<div class="bshot-url mono">${shot.url}</div>`}
  </${Modal}>`;
}

// 오른쪽 패널의 탭 단추(새 화면이 있으면 점)
export function BrowserTabButton({ s, on, onClick }) {
  const latest = browserShots(s).at(-1)?.at || 0;
  const dot = !on && latest > seenAt(s.id);
  return html`<button class=${on ? 'on' : ''} onClick=${onClick}>${t('브라우저')}${dot ? html`<span class="bshot-dot" role="img" aria-label=${t('새 화면')}></span>` : ''}</button>`;
}

// 실시간 화면(결정 0040): 서버의 스트림(multipart JPEG)을 그림 하나로 받는다. 이 탭이 열려 있고 창이 보일 때만 연결하고,
// 탭을 닫거나 창이 가려지면 주소를 비워 연결을 끊는다(서버는 보는 쪽이 없으면 브라우저에서 떨어진다)
function LiveFrame({ sid, agentId }) {
  const ref = useRef(null);
  const [hidden, setHidden] = useState(typeof document !== 'undefined' && document.hidden);
  const [n, setN] = useState(0); // 끊겼다 다시 열 때 새 요청이 되게
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  const first = useRef(true);
  useEffect(() => { // 처음 그릴 때는 그대로(요청이 두 번 나가지 않게), 그 뒤 에이전트나 가려짐이 바뀌면 새 요청
    if (first.current) { first.current = false; return; }
    setFailed(false); setN((x) => x + 1);
  }, [agentId, hidden]);
  useEffect(() => () => { ref.current?.removeAttribute('src'); }, []); // 사라질 때 주소를 지워 스트림을 끊는다
  const who = agentById(agentId)?.name || t('지운 에이전트');
  const on = !hidden && !failed; // 아닐 때는 주소를 지운다(그림 요청이 끊긴다)
  return html`<div class="blive">
    <div class="blive-head"><span class="blive-dot" aria-hidden="true"></span><b>${t('실시간')}</b> · ${who}</div>
    <div class="bshot-frame blive-frame" hidden=${!on}><img ref=${ref} src=${on ? liveUrl(sid, n) : undefined} alt=${t('에이전트 브라우저의 실시간 화면')} onError=${() => { if (ref.current?.getAttribute('src')) setFailed(true); }} /></div>
    ${hidden && html`<div class="muted small">${t('창이 가려져 있어서 실시간 화면을 잠시 멈췄어.')}</div>`}
    ${!hidden && failed && html`<div class="muted small">${t('실시간 화면을 받지 못했어. 브라우저가 아직 안 떴거나 호출이 끝났을 수 있어.')} <button type="button" class="btn sm ghost" onClick=${() => { setFailed(false); setN((x) => x + 1); }}>${t('다시 보기')}</button></div>`}
  </div>`;
}

// 탭 위의 안내 한 줄: 지금 실시간 화면이 있으면 그것, 아니면 마지막 방식에 맞는 까닭(결정 0040).
// reason: 지금 도는 진짜 브라우저 호출에 포트를 붙이지 않은 까닭(서버 browserLive 의 reason). 없으면 브라우저를 쓴 마지막 답에 남은 것(liveOff)
function shotNote(s, live, reason) {
  if (live) return t('위는 지금 브라우저의 실시간 화면이야(이 탭을 보는 동안만 받아 오고 1초에 몇 번 바뀌어). 에이전트가 찍은 화면은 아래에 남아.');
  const last = (s.messages || []).filter((m) => m.browserMode).at(-1);
  const mode = last?.browserMode;
  if (state.settings.browserLive !== false && (reason || (mode === 'profile' && last.liveOff)) === 'unasked') return t('에이전트가 찍은 화면이야(실시간 아님). 이 에이전트는 명령을 묻지 않고 돌릴 수 있는 권한(자동 판단·전부 허용)이라서 실시간 보기를 껐어.');
  if (mode === 'aside') return t('Aside 브라우저는 실시간 화면도 안 돼: 앱이 붙지 않는 Aside 의 브라우저야.');
  if (mode === 'isolated') return t('에이전트가 찍은 화면이야(실시간 아님). 빈 브라우저 방식은 실시간 화면이 안 돼: Playwright MCP 가 창 없는 브라우저를 임시 폴더에 띄워서 앱이 붙을 포트를 안전하게 알 수 없어.');
  if (state.settings.browserLive === false) return t('에이전트가 찍은 화면이야(실시간 아님). 실시간 보기는 설정 → 기본값에서 꺼져 있어.');
  return t('에이전트가 찍은 화면이야. 진짜 브라우저 방식으로 브라우저를 쓰는 동안에는 여기에 실시간 화면도 보여.');
}

// 오른쪽 패널의 "브라우저" 탭: 실시간 화면(있을 때), 가장 새 화면, 주소·제목·시각·에이전트, 이전 화면 넘겨 보기(최근 20장), 누르면 크게
export function BrowserTab({ s }) {
  const shots = browserShots(s).slice(-RECENT);
  const [pick, setPick] = useState(null); // 고른 화면(null 이면 늘 가장 새 것)
  const [big, setBig] = useState(false);
  const latest = shots.at(-1);
  useEffect(() => { markSeen(s.id, latest?.at || 0); }, [s.id, latest?.at]);
  useEffect(() => { setPick(null); setBig(false); }, [s.id]);
  // 탭을 열 때 지금 상태를 한 번 읽는다(그 뒤로는 browserLive 이벤트로 바뀐다)
  useEffect(() => { get(`/api/browser-live/${encodeURIComponent(s.id)}`).then((d) => { state.browserLive = { ...state.browserLive, [s.id]: { on: !!d.on, agentId: d.agentId || null, reason: d.reason || null } }; changed(); }, () => {}); }, [s.id]);
  const lv = state.settings.browserLive !== false && state.browserLive[s.id]?.on ? state.browserLive[s.id] : null;
  const note = html`<div class="small muted bshot-note">${shotNote(s, !!lv, state.browserLive[s.id]?.reason || null)}</div>`;
  const liveBox = lv && html`<${LiveFrame} sid=${s.id} agentId=${lv.agentId} />`;
  // Aside 방식(결정 0034)은 출력 폴더가 없어서 화면을 기록하지 않는다
  const asideNote = (s.messages || []).some((m) => m.browserMode === 'aside') && html`<div class="muted small">${t('Aside 브라우저로 붙인 실행은 화면을 기록하지 않아(출력 폴더가 없어).')}</div>`;
  if (!shots.length) return html`<div class="bshot">${liveBox}${note}<div class="muted small">${t('아직 찍은 화면이 없어. 브라우저를 쓰는 에이전트가 화면을 찍으면 여기에 보여.')}</div>${asideNote}</div>`;
  let i = pick ? shots.findIndex((x) => keyOf(x) === pick) : -1;
  if (i < 0) i = shots.length - 1;
  const cur = shots[i];
  const go = (j) => setPick(j >= shots.length - 1 ? null : keyOf(shots[j]));
  return html`<div class="bshot">
    ${liveBox}
    ${note}
    <button type="button" class="bshot-frame" title=${t('크게 보기')} onClick=${() => setBig(true)}><${ShotImg} sid=${s.id} shot=${cur} /></button>
    <div class="bshot-meta">
      <div class="bshot-title">${cur.title || t('(제목 없음)')}</div>
      <div class="bshot-url mono">${cur.url || t('(주소 없음)')}</div>
      <div class="small muted">${when(cur.at)} · ${agentById(cur.agentId)?.name || t('지운 에이전트')}</div>
    </div>
    <div class="bshot-nav">
      <button type="button" class="btn sm" disabled=${i === 0} onClick=${() => go(i - 1)}>◀ ${t('이전')}</button>
      <span class="small muted">${i + 1} / ${shots.length}</span>
      <button type="button" class="btn sm" disabled=${i === shots.length - 1} onClick=${() => go(i + 1)}>${t('다음')} ▶</button>
    </div>
    ${pick && html`<button type="button" class="btn sm ghost" onClick=${() => setPick(null)}>${t('가장 새 화면으로')}</button>`}
    ${big && html`<${BigShot} sid=${s.id} shot=${cur} onClose=${() => setBig(false)} />`}
  </div>`;
}

// 도구 블록 아래의 작은 그림(그 호출 뒤에 찍힌 화면). 누르면 크게
export function ShotThumb({ b }) {
  const [big, setBig] = useState(false);
  const sid = b.shot?.sid; // 그 메시지가 속한 세션(서버가 기록할 때 적는다). 보고 있는 세션이 아니라
  if (!sid || !b.shot?.file) return '';
  return html`<button type="button" class="bshot-thumb" title=${b.shot.url || t('크게 보기')} onClick=${() => setBig(true)}><${ShotImg} sid=${sid} shot=${b.shot} /></button>
    ${big && html`<${BigShot} sid=${sid} shot=${b.shot} onClose=${() => setBig(false)} />`}`;
}

// 에이전트 편집 안내의 "지금 방식" 한 줄(결정 0034). 고르지 않았으면 자동(설치된 크롬·엣지를 찾으면 진짜 브라우저)
function modeLine(a) {
  const m = state.settings.browserMode;
  if (m === 'profile') return t('지금 방식: 진짜 브라우저(앱 전용 프로필). 그 프로필에 로그인해 둔 사이트에는 에이전트도 로그인된 채로 들어가. 로그인·사람 확인(캡차)이 나오면 멈추고, 설정 → 기본값 → 로그인용으로 브라우저 열기에서 로그인한 뒤 다시 시켜 달라고 말하라고 에이전트에게 지시해(강제는 아님).');
  if (m === 'isolated') return t('지금 방식: 빈 브라우저(창 없음·로그인 없음).');
  if (m === 'aside') return a.permission === 'full' ? t('지금 방식: Aside 브라우저. 화면 기록(브라우저 탭)은 안 돼.') : t('지금 방식: Aside 브라우저. 하지만 권한이 "전부 허용"이 아니라서 이 에이전트에는 진짜 브라우저나 빈 브라우저로 붙어.');
  return t('지금 방식: 자동(설치된 크롬이나 엣지를 찾으면 진짜 브라우저, 못 찾으면 빈 브라우저).');
}

// 에이전트 편집의 스위치. 그 AI 가 못 받으면 흐리게 + 이유. 켤 때 한 번 안내
export function BrowserSwitch({ a, set }) {
  const [told, setTold] = useState(false);
  const prov = providerById(a.provider);
  const auto = a.routing === 'auto';
  const can = auto || !!prov?.caps?.browser;
  const why = can ? '' : prov?.caps?.connectors ? t('이 AI에서는 위험한 브라우저 도구(임의 코드 실행 등)를 앱이 막을 수 없어서 붙이지 않아.') : t('이 AI는 커넥터(MCP 서버)를 받지 못해.');
  return html`<div class="field"><div class=${`row bswitch${can ? '' : ' off'}`}>
    <${Toggle} checked=${!!a.browser && can} disabled=${!can} title=${t('웹 브라우저 쓰기')} onChange=${(v) => { set('browser', v); if (v) setTold(true); }} />
    <div><b>${t('웹 브라우저 쓰기')}</b>
      <div class="hint">${can ? t('에이전트가 페이지를 열고, 누르고, 입력하고, 화면을 찍어. 찍은 화면은 세션 오른쪽 패널의 "브라우저" 탭에 보여. 어떤 브라우저를 쓸지는 설정 → 기본값에서 골라.') : why}</div>
      ${can && html`<div class="hint">${modeLine(a)}</div>`}
      ${can && a.browser && state.settings.browserMode !== 'isolated' && !(state.settings.browserMode === 'aside' && a.permission === 'full') && noOrigins() && html`<div class="hint bswitch-perm">${originWarn()}</div>`}
      ${can && auto && html`<div class="hint">${t('자동 라우팅이면 실행 때 고른 AI가 Claude나 Codex일 때만 붙어.')}</div>`}
      ${can && !BROWSER_PERMS.includes(a.permission) && html`<div class="hint bswitch-perm">${t('권한이 "{perm}"이면 붙지 않아. 페이지를 누르고 파일도 쓸 수 있는 도구라서 {allowed} 권한에서만 붙어.', { perm: permName(a.permission), allowed: BROWSER_PERMS.map(permName).join(' · ') })}</div>`}
      ${can && a.browser && state.settings.browserTool === false && html`<div class="hint">${t('설정 → 기본값에서 웹 브라우저 쓰기가 꺼져 있어서 지금은 붙지 않아.')}</div>`}
      ${told && html`<div class="infobox" style="margin-top:6px">${t('처음 쓸 때 Node.js 의 npx 가 Playwright MCP 패키지를 내려받아. 띄우는 건 이 AI의 CLI야. 브라우저를 따로 내려받는지, 내려받는 크기와 위치는 확인하지 못했어.')}</div>`}
    </div>
  </div></div>`;
}

// 앱 전용 프로필의 상태와 로그인용 열기·지우기·잠금 풀기(결정 0034). 서버는 찾은 브라우저의 채널 이름만 준다(경로는 주지 않는다)
function ProfileBox({ st, load, picked }) {
  const [busy, setBusy] = useState(''); // 'open' · 'clear' · 'unlock' · ''
  const [ask, setAsk] = useState(false); // 지우기 확인 단계
  const askRef = useRef(null);
  useEffect(() => { if (ask) askRef.current?.focus(); }, [ask]); // 확인 상자로 초점을 옮겨 읽어 주게
  const act = async (kind) => {
    setBusy(kind);
    const done = { open: t('로그인용 브라우저 창을 열었어.'), clear: t('앱 전용 프로필을 지웠어.'), unlock: t('잠금을 풀었어.') }[kind];
    try { await post(`/api/browser/profile/${kind}`); toast(done, 'ok'); } catch (e) { toast(e.message, 'error'); }
    setBusy(''); setAsk(false); load();
  };
  if (st.loading) return html`<div class="hint" aria-live="polite">${t('브라우저 상태를 읽는 중…')}</div>`;
  if (st.error) return html`<div class="hint" aria-live="polite">${t('브라우저 상태를 읽지 못했어: {msg}', { msg: st.error })} <button type="button" class="btn sm ghost" onClick=${load}>${t('다시 읽기')}</button></div>`;
  const d = st.data;
  const held = d.busy === 'agent' ? t('지금 에이전트가 이 프로필로 브라우저를 쓰는 중이야. 그 실행이 끝나면 열거나 지울 수 있어.')
    : d.busy === 'login' ? t('로그인용 브라우저 창이 열려 있어. 다 쓰면 그 창을 닫아 줘. 열려 있는 동안 에이전트는 빈 브라우저로 붙어.')
      : d.busy === 'browser' ? t('다른 브라우저 창이 이 프로필을 쓰고 있어(프로필 폴더에 잠금 파일이 있어. 앱을 다시 켜기 전에 연 창일 수 있어). 그 창을 닫아 줘. 쓰는 동안 에이전트는 빈 브라우저로 붙어.') : '';
  const found = d.found ? t('찾은 브라우저: {name}', { name: chName(d.found) })
    : d.channel !== 'auto' ? (d.other ? t('설정에서 고른 브라우저({name})를 이 PC에서 찾지 못했어. 이 PC에 있는 브라우저: {other}. 위에서 바꿀 수 있어.', { name: chName(d.channel), other: chName(d.other) })
      : t('설정에서 고른 브라우저({name})를 이 PC에서 찾지 못했어. 진짜 브라우저 방식은 빈 브라우저로 내려가.', { name: chName(d.channel) }))
      : t('설치된 크롬이나 엣지를 찾지 못했어. 진짜 브라우저 방식은 빈 브라우저로 내려가.');
  return html`<div class="bprofile">
    <div class="bprofile-state" aria-live="polite">
      <div class="hint">${found}</div>
      <div class="hint">${d.odd ? t('프로필 폴더가 보통 폴더가 아니야(링크 등). 앱이 쓰지도 지우지도 않고, 에이전트는 빈 브라우저로 붙어.') : d.exists ? t('앱 전용 프로필: 약 {size}', { size: `${mb(d.bytes)}${d.capped ? '+' : ''}` }) : t('앱 전용 프로필: 아직 없음')}</div>
      ${held && html`<div class="hint bswitch-perm">${held}</div>`}
      ${picked === 'aside' && d.aside === false && html`<div class="hint bswitch-perm">${t('이 PC에서 aside 명령을 찾지 못했어. 그동안은 진짜 브라우저나 빈 브라우저로 붙어.')}</div>`}
    </div>
    <div class="row bprofile-btns">
      <button type="button" class="btn sm" disabled=${!d.found || !!d.busy || !!busy || d.odd} onClick=${() => act('open')}>${busy === 'open' ? t('여는 중…') : t('로그인용으로 브라우저 열기')}</button>
      <button type="button" class="btn sm danger" disabled=${!d.exists || !!d.busy || !!busy || d.odd} onClick=${() => setAsk(true)}>${t('프로필 지우기')}</button>
      ${d.busy === 'browser' && html`<button type="button" class="btn sm" disabled=${!!busy} title=${t('프로필 폴더의 잠금 파일만 지워. 로그인·쿠키는 그대로야.')} onClick=${() => act('unlock')}>${busy === 'unlock' ? t('푸는 중…') : t('잠금 풀기(브라우저가 정말 닫혀 있을 때만)')}</button>`}
    </div>
    <div class="hint">${t('열린 창에서 에이전트가 쓸 사이트에 미리 로그인해 둬. 비밀번호는 그 창에 직접 넣고, 앱은 그 값을 보지 않아. 다 쓰면 창을 닫아야 에이전트가 이 프로필을 쓸 수 있어. 에이전트가 일하다 로그인을 만나면 여기서 로그인한 뒤 다시 시켜.')}</div>
    ${ask && html`<div class="infobox bprofile-ask" role="group" tabindex="-1" ref=${askRef} aria-label=${t('프로필 지우기')}>${t('앱 전용 프로필을 지우면 그 안의 로그인·쿠키·방문 기록이 모두 사라져. 되돌릴 수 없어.')}
      <div class="row bprofile-btns"><button type="button" class="btn sm danger solid" disabled=${!!busy} onClick=${() => act('clear')}>${busy === 'clear' ? t('지우는 중…') : t('지우기')}</button><button type="button" class="btn sm" onClick=${() => setAsk(false)}>${t('취소')}</button></div>
    </div>`}
    <details class="bprofile-risks"><summary class="hint">${t('진짜 브라우저 방식에서 알아 둘 것')}</summary>
      <ul class="hint">
        <li>${t('앱 전용 프로필 하나를 모든 에이전트와 세션이 같이 써. 한 번 로그인해 둔 사이트에는 브라우저를 쓰는 에이전트 누구나 로그인된 채로 들어가.')}</li>
        <li>${t('프로필 파일(로그인 쿠키·토큰)은 데이터 폴더에 남아서 파일을 읽을 수 있는 에이전트가 읽을 수 있어. Claude 는 앱이 읽기 도구를 막지만(명령 실행은 못 막아) Codex 는 막지 못해.')}</li>
        <li>${t('로그인용 창에서 브라우저의 비밀번호 저장은 쓰지 마. 에이전트가 이 프로필로 일해.')}</li>
        <li>${t('이 프로필에 확장 프로그램을 깔면 로그인용 창에서 켜져. 에이전트 실행에서도 켜지는지는 확인하지 못했어.')}</li>
        <li>${t('맥·리눅스에서는 로그인용 창과 에이전트 실행의 로그인 저장 방식이 달라 로그인이 넘어가지 않을 수 있어(확인하지 못했어).')}</li>
        <li>${t('앱을 다시 켜면 앱 안의 잠금이 사라져. 그때 열려 있던 창은 프로필 폴더의 잠금 파일로 알아봐.')}</li>
        <li>${t('앱 둘이 같은 데이터 폴더를 쓰면 서로의 잠금을 몰라. 잠금 파일이 일부를 막지만 다 막지는 못해.')}</li>
      </ul>
    </details>
  </div>`;
}

// 설정 → 기본값의 카드: 전역 켜기·끄기, 브라우저 방식(자동 포함)·채널과 앱 전용 프로필(결정 0034), Aside 로그인 계정, 허용 도메인
export function BrowserSettings({ save }) {
  const s = state.settings;
  const [txt, setTxt] = useState((s.browserOrigins || []).join('\n'));
  const [st, setSt] = useState({ loading: true });
  const load = () => get('/api/browser/profile').then((data) => setSt({ data }), (e) => setSt({ error: e.message }));
  useEffect(() => { load(); }, [s.browserChannel, s.browserMode]);
  // 다시 읽기: 잡혀 있는 동안(에이전트 실행·로그인용 창·잠금 파일)은 5초마다 풀린 것을, 아닐 때도 30초마다 앱 밖에서 생긴 일(잠금 파일 등)을 보여 준다
  useEffect(() => { if (!st.data) return undefined; const id = setTimeout(load, st.data.busy ? 5000 : 30000); return () => clearTimeout(id); }, [st]);
  const keep = () => save({ browserOrigins: txt }).then((ok) => { if (ok) { setTxt((state.settings.browserOrigins || []).join('\n')); toast(t('저장했어'), 'ok'); } });
  const picked = MODE_KEYS.includes(s.browserMode) ? s.browserMode : 'auto'; // 사용자가 고른 것(안 골랐으면 자동)
  const eff = st.data?.mode || ''; // 지금 붙는 기본 방식(자동이면 설치된 브라우저로 정해진 것)
  return html`<div class="card"><h4>${t('웹 브라우저 쓰기')}</h4>
    <div class="row"><${Toggle} checked=${s.browserTool !== false} onChange=${(v) => save({ browserTool: v })} title=${t('웹 브라우저 쓰기')} /><span>${t('에이전트 편집에서 스위치를 켠 에이전트가 웹 브라우저를 쓰게 해')}</span></div>
    <div class="field" style="margin-top:10px"><label id="bmode-label">${t('브라우저 방식')}</label>
      <div class="bmode" role="group" aria-labelledby="bmode-label">
        ${MODES().map(([k, name, desc, safe]) => html`<div class="bmode-opt">
          <button type="button" aria-pressed=${picked === k} class=${`btn sm${picked === k ? ' primary' : ''}`} onClick=${() => save({ browserMode: k })}>${name}</button>
          <div class="hint">${desc}</div>${safe && html`<div class="hint">${safe}</div>`}
          ${k === 'auto' && picked === 'auto' && eff && html`<div class="hint" aria-live="polite"><b>${t('지금은 {mode}로 붙어.', { mode: modeName(eff) })}</b></div>`}
        </div>`)}
      </div>
      ${eff === 'profile' && noOrigins() && html`<div class="hint bswitch-perm">${originWarn()}</div>`}
      <div class="hint">${t('사이트가 사람 확인(캡차)을 띄우면 앱은 우회하지 않아. 에이전트에게 멈추고 알려 달라고 지시해(강제는 아님). 진짜 브라우저 방식이면 아래 "로그인용으로 브라우저 열기"로 연 창에서 직접 로그인·통과한 뒤 다시 시켜.')}</div>
    </div>
    <div class="field"><label id="bch-label">${t('진짜 브라우저로 쓸 브라우저')}</label>
      <div class="seg" role="group" aria-labelledby="bch-label" style="align-self:flex-start;flex-wrap:wrap">${CHANNELS().map(([k, l]) => html`<button type="button" class=${(s.browserChannel || 'auto') === k ? 'on' : ''} aria-pressed=${(s.browserChannel || 'auto') === k} onClick=${() => save({ browserChannel: k })}>${l}</button>`)}</div>
      <${ProfileBox} st=${st} load=${load} picked=${picked} />
    </div>
    <div class="field"><div class="row"><${Toggle} checked=${s.browserLive !== false} onChange=${(v) => save({ browserLive: v })} title=${t('진짜 브라우저 실시간 보기')} /><b>${t('진짜 브라우저 실시간 보기')}</b></div>
      <div class="hint">${t('진짜 브라우저 방식으로 에이전트가 브라우저를 쓰는 동안, 세션 오른쪽 패널의 "브라우저" 탭을 보고 있으면 그 화면을 1초에 몇 번씩 보여 줘. 권한이 읽기 전용·파일 편집 허용인 에이전트에서만 돼(읽기 전용에는 브라우저가 안 붙으니 실제로는 파일 편집 허용일 때야). 자동 판단·전부 허용 에이전트는 명령을 묻지 않고 돌릴 수 있어서 디버깅 포트를 열지 않아. 빈 브라우저·Aside 방식에는 안 돼. 화면을 눌러 직접 조작하는 기능은 없어.')}</div>
      <div class="hint bswitch-perm">${t('보안: 켜 두면 그 브라우저가 이 PC 안에서만(127.0.0.1) 받는 원격 디버깅 포트를 호출이 끝날 때까지 열어 둬(탭을 안 봐도). 그동안 명령을 실행할 수 있는 에이전트와 이 PC 의 다른 프로그램(다른 사용자 계정에서 도는 것 포함)이 그 포트로 브라우저에 붙어, 로그인된 사이트를 다루고 로그인 쿠키를 평문으로 가져갈 수 있어. 앱이 막아 둔 도구(페이지에서 스크립트 실행, 요청 자세히 보기)도 그 포트로는 막히지 않아. 이 PC 를 다른 사람과 같이 쓰거나 이게 걱정되면 꺼 둬.')}</div>
    </div>
    ${picked === 'aside' && html`<div class="field"><div class="row"><${Toggle} checked=${s.asideSignedIn === true} onChange=${(v) => save({ asideSignedIn: v })} title=${t('Aside 에 로그인된 내 계정 쓰기')} /><b>${t('Aside 에 로그인된 내 계정 쓰기')}</b></div>
      <div class="hint bswitch-perm">${t('켜면 시크릿 창(--incognito) 없이 열려서, Aside 에 로그인된 내 계정들로 에이전트가 행동할 수 있어. 꺼 두면 로그인 없는 시크릿 창이야.')}</div></div>`}
    <div class="field" style="margin-top:10px"><label for="borigins">${t('허용 도메인 (줄마다 하나, 비우면 제한 없음)')}</label>
      <textarea id="borigins" class="textarea mono" rows="3" value=${txt} placeholder="https://example.com" onInput=${(e) => setTxt(e.target.value)}></textarea>
      <div class="row" style="margin-top:6px"><button type="button" class="btn sm" onClick=${keep}>${t('저장')}</button></div>
      <div class="hint">${t('Playwright MCP 문서에 따르면 이 목록은 보안 경계가 아니야. 다른 주소로 넘겨주는 것(리디렉트)은 막지 못해. 에이전트가 갈 곳을 줄이는 정도로만 써.')}</div>
      <div class="hint">${t('Aside 방식에는 적용 안 돼(Aside 가 갈 곳은 앱이 정하지 못해).')}</div>
    </div>
  </div>`;
}
