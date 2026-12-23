// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 화면의 키보드·초점·대비·좁은 창 고친 것을 지키는 시험(브라우저 없이 CSS·화면 JS 를 읽고, 판단 함수는 가짜 객체로 부른다. AI 사용량 0)
// 레이아웃 자체(넘침·겹침)는 브라우저에서만 볼 수 있어서 여기서는 그 고침이 빠지지 않았는지 본다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { escTarget, firstFocus, restoreFocus, trapTab, nextIndex, isActivate, onActivate, dockFocus, NARROW_SIDE, NARROW_RIGHT, COARSE } from '../public/js/a11y.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// CSS → [{ media, sels, body }]. @media 는 한 겹까지(이 앱 CSS 는 더 겹치지 않는다), @keyframes 같은 다른 @ 규칙은 건너뛴다
function cssRules(src) {
  const text = src.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const walk = (s, media) => {
    let i = 0;
    while (i < s.length) {
      const open = s.indexOf('{', i);
      if (open < 0) break;
      const head = s.slice(i, open).trim();
      let depth = 1, j = open + 1;
      for (; j < s.length && depth; j++) { if (s[j] === '{') depth++; else if (s[j] === '}') depth--; }
      const body = s.slice(open + 1, j - 1);
      if (head.startsWith('@media')) walk(body, head.replace(/^@media\s*/, ''));
      else if (!head.startsWith('@')) out.push({ media, sels: head.split(',').map((x) => x.trim().replace(/\s+/g, ' ')), body });
      i = j;
    }
  };
  walk(text, null);
  return out;
}
const decls = (body = '') => Object.fromEntries(body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]));
const CSS = { app: cssRules(read('css/app.css')), browser: cssRules(read('css/browser.css')), stage: cssRules(read('css/stage.css')) };
// 그 선택자의 규칙들(media: undefined 면 어디든, null 이면 @media 밖만)
const rulesOf = (sheet, sel, media) => sheet.filter((r) => r.sels.includes(sel) && (media === undefined || r.media === media));
const prop = (sheet, sel, name, media = null) => rulesOf(sheet, sel, media).map((r) => decls(r.body)[name]).filter((v) => v !== undefined).at(-1);

// 색 대비(WCAG). 토큰은 #rrggbb·#rgb 만 쓴다
const hex = (h) => { const s = h.slice(1); const f = s.length === 3 ? [...s].map((c) => c + c).join('') : s; return [0, 2, 4].map((k) => parseInt(f.slice(k, k + 2), 16)); };
const lum = (h) => { const [r, g, b] = hex(h).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const THEMES = { light: decls(rulesOf(CSS.app, ':root', null)[0]?.body), dark: decls(rulesOf(CSS.app, '[data-theme="dark"]', null)[0]?.body) };
const tok = (theme, v) => { const m = String(v).match(/^var\((--[\w-]+)\)$/); return m ? THEMES[theme][m[1]] : v; };

// 화면 JS(htm 템플릿)의 여는 태그: ${...} 깊이를 세며 > 까지 자른다
function openTags(src) {
  const out = [];
  const re = /<([a-z][a-z0-9-]*)\b/g;
  let m;
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length, depth = 0, q = null;
    for (; i < src.length; i++) {
      const c = src[i];
      if (depth === 0) {
        if (q) { if (c === q) q = null; continue; }
        if (c === '"' || c === "'") { q = c; continue; }
        if (c === '$' && src[i + 1] === '{') { depth = 1; i++; continue; }
        if (c === '>') break;
        if (c === '<' || c === '`') { i = -1; break; }
      } else if (c === '{') depth++;
      else if (c === '}') depth--;
    }
    if (i >= 0) out.push({ tag: m[1], text: src.slice(m.index, i + 1) });
  }
  return out;
}
const jsFiles = (dir = path.join(root, 'js')) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'vendor' ? [] : jsFiles(path.join(dir, e.name))) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
const rel = (f) => path.relative(path.join(root, 'js'), f).split(path.sep).join('/');
const TAGS = jsFiles().map((f) => ({ file: rel(f), tags: openTags(fs.readFileSync(f, 'utf8')) }));

test('1. 판단 함수: Esc 는 한 번에 한 층(창 → 덮는 오른쪽 패널 → 덮는 사이드바 → 상세 창 → 돌아가기), 한글 조합·이미 처리된 Esc 는 넘긴다', () => {
  const all = { modal: true, right: true, side: true, inspector: true, back: true };
  assert.equal(escTarget(all), null, '창이 떠 있으면 창이 스스로 닫는다(앱은 아무것도 안 닫는다)');
  assert.equal(escTarget({ ...all, modal: false }), 'right');
  assert.equal(escTarget({ ...all, modal: false, right: false }), 'side');
  assert.equal(escTarget({ inspector: true, back: true }), 'inspector');
  assert.equal(escTarget({ back: true }), 'back');
  assert.equal(escTarget({ back: true, typing: true }), null, '글을 쓰는 중이면 돌아가지 않는다');
  assert.equal(escTarget({ side: true, composing: true }), null, '한글 조합 중');
  assert.equal(escTarget({ side: true, handled: true }), null, '우클릭 메뉴·팝업이 이미 처리한 Esc');
  assert.equal(escTarget({}), null);
});

test('2. 판단 함수: 창의 첫 초점·닫을 때 되돌리기·Tab 순환, 하나만 고르는 칩의 화살표, 카드의 Enter·Space, 사용량 표시', () => {
  const first = { id: 'first' };
  assert.equal(firstFocus({ first }), first, '본문의 첫 조작 요소');
  assert.equal(firstFocus({ first: null }), 'self', '조작 요소가 없으면 창 자체');
  assert.equal(firstFocus({ first, coarse: true }), 'self', '손가락 화면이면 창 자체(화면 키보드가 바로 뜨지 않게)');
  assert.equal(firstFocus({ first, inside: true }), null, '안쪽 내용이 이미 초점을 잡았으면 그대로');
  const body = { id: 'body' }, from = { id: 'opener' }, other = { id: 'other' };
  assert.equal(restoreFocus({ from, body, connected: true, now: body }), from, '초점이 사라졌으면 연 단추로');
  assert.equal(restoreFocus({ from, body, connected: true, now: other, inside: true }), from, '닫히는 창 안에 있었으면 연 단추로');
  assert.equal(restoreFocus({ from, body, connected: true, now: other, inside: false }), null, '이미 다른 곳으로 갔으면 그대로');
  assert.equal(restoreFocus({ from, body, connected: false, now: body }), null, '연 단추가 사라졌으면 안 옮긴다');
  assert.equal(restoreFocus({ from: body, body, connected: true, now: body }), null);
  const [a, b, c] = [{ n: 'a' }, { n: 'b' }, { n: 'c' }];
  assert.equal(trapTab([a, b, c], c, false), a, '마지막에서 Tab → 처음');
  assert.equal(trapTab([a, b, c], a, true), c, '처음에서 Shift+Tab → 마지막');
  assert.equal(trapTab([a, b, c], b, false), null, '가운데는 브라우저 기본');
  assert.equal(trapTab([a, b, c], other, false), a, '창 밖에 있으면 안으로');
  assert.equal(trapTab([a, b, c], other, true), c);
  assert.equal(trapTab([], other, false), 'self', '받을 것이 없으면 창 자체');
  assert.deepEqual(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End', 'Tab'].map((k) => nextIndex(1, 3, k)), [2, 2, 0, 0, 0, 2, null]);
  assert.deepEqual([nextIndex(2, 3, 'ArrowRight'), nextIndex(0, 3, 'ArrowLeft'), nextIndex(0, 0, 'ArrowRight')], [0, 2, null], '끝에서 돈다');
  const me = {};
  const ev = (key, target = me) => ({ key, target, currentTarget: me, prevented: false, preventDefault() { this.prevented = true; } });
  assert.deepEqual(['Enter', ' ', 'a'].map((k) => isActivate(ev(k))), [true, true, false]);
  assert.equal(isActivate(ev('Enter', {})), false, '카드 안 단추에서 올라온 키는 넘긴다');
  let ran = 0;
  const e1 = ev(' ');
  onActivate(() => { ran++; })(e1);
  onActivate(() => { ran++; })(ev('x'));
  assert.deepEqual([ran, e1.prevented], [1, true], 'Space 는 쪽 넘김을 막고 한 번 실행');
  assert.deepEqual([dockFocus(false, true), dockFocus(true, true), dockFocus(true, false)], [null, 'close', 'pill'], '처음 그릴 때는 초점을 옮기지 않는다');
});

test('3. 판단 함수를 실제로 쓴다: 창(Tab 순환·첫 초점·되돌리기·맨 위 창만), 앱의 Esc, 사용량 표시, 우클릭 메뉴의 Esc 는 전파를 막는다', () => {
  const ui = read('js/ui.js');
  for (const f of ['firstFocus', 'restoreFocus', 'trapTab', 'COARSE']) assert.ok(ui.split(f).length >= 3, `ui.js 가 ${f} 를 가져와(1) 쓴다(2 이상)`);
  assert.ok(/isTopModal\(/.test(ui) && /e\.isComposing/.test(ui), '겹친 창은 맨 위 창만, 한글 조합 중 Esc 는 넘긴다');
  const main = read('js/main.js');
  assert.ok(main.split('escTarget').length >= 3, 'main.js 가 escTarget 으로 Esc 를 정한다');
  assert.ok(read('js/views/usagedock.js').split('dockFocus').length >= 3, '사용량 표시가 dockFocus 를 쓴다');
  const ctx = read('js/contextmenu.js');
  const escLine = ctx.split('\n').find((l) => l.includes("e.key === 'Escape'"));
  assert.ok(escLine && escLine.includes('stopPropagation()') && escLine.includes('preventDefault()'), escLine);
});

test('4. 키보드로 못 닿는 조작 요소가 없다: 단추가 아닌 요소에 onClick·onMouseDown 이 있으면 role·tabindex·키 처리가 같이 있다(이유 적은 예외만 빼고)', () => {
  // [파일, 그 태그에 든 글, 예외인 이유]
  const EXCEPTIONS = [
    ['views/schedules.js', '=> e.stopPropagation()}', '전파만 막는 껍데기: 예약 카드 안의 스위치·단추 줄을 눌러도 카드가 열리지 않게(조작은 안의 단추·스위치)'],
    ['views/session.js', 'pick(it);', '입력칸의 @·/ 고르기 목록: 키보드는 입력칸에서 위·아래·Enter·Tab 으로 고른다(항목은 초점을 받지 않는다)'],
    ['views/session.js', 'goal-word', 'aria-hidden 글자: 옆의 "목표까지" 스위치가 조작 요소이고, 이 글은 마우스로 누르기 쉽게 둔 것'],
    ['ui.js', 'class="backdrop"', '창 바깥 누르기: 키보드는 Esc·닫기 단추'],
    ['main.js', 'class="side-scrim"', '덮는 사이드바 바깥 누르기: 키보드는 Esc·사이드바 단추'],
    ['main.js', 'class="popup" role="menu"', '더보기 메뉴 껍데기(전파 막기·마우스가 나가면 닫기·Esc): 항목은 단추'],
  ];
  const NATIVE = new Set(['button', 'a', 'input', 'select', 'textarea', 'label', 'summary', 'option']);
  const used = new Set();
  const bad = [];
  let reachable = 0;
  for (const { file, tags } of TAGS) {
    for (const t of tags) {
      if (NATIVE.has(t.tag) || !/\bon(Click|MouseDown)=/.test(t.text)) continue;
      if (/\brole=/.test(t.text) && /\btabindex=/i.test(t.text) && /\bonKeyDown=/.test(t.text)) { reachable++; continue; }
      const ex = EXCEPTIONS.findIndex(([f, mark]) => f === file && t.text.includes(mark));
      if (ex >= 0) { used.add(ex); continue; }
      bad.push(`${file}: ${t.text.replace(/\s+/g, ' ').slice(0, 120)}`);
    }
  }
  assert.deepEqual(bad, [], '단추로 바꾸거나 role="button"·tabindex="0"·onKeyDown(Enter·Space) 을 달아');
  assert.deepEqual(EXCEPTIONS.map((_, i) => i).filter((i) => !used.has(i)), [], '더는 없는 예외는 목록에서 뺀다');
  assert.ok(reachable >= 12, `role·tabindex·키 처리를 단 카드·줄 ${reachable}개`);
});

test('5. 칩·견본: 하나만 고르면 radiogroup·radio·aria-checked·tabindex·화살표, 여러 개면 group·aria-pressed, 묶음에는 이름. 고른 칩은 ✓ 로도 보인다', () => {
  let radios = 0, toggles = 0;
  for (const file of ['views/manage.js', 'views/routing.js']) {
    const { tags } = TAGS.find((x) => x.file === file);
    for (const t of tags.filter((x) => x.tag === 'div' && /class="(pick|swatches)"/.test(x.text))) {
      assert.match(t.text, /role="(radio)?group"/, `${file}: ${t.text.slice(0, 80)}`);
      assert.match(t.text, /aria-label=/, `${file}: 묶음 이름`);
    }
    for (const t of tags.filter((x) => x.tag === 'button' && /class=\$\{`(chip|sw)\$\{/.test(x.text))) {
      if (/role="radio"/.test(t.text)) {
        radios++;
        for (const a of ['aria-checked=', 'tabindex=', 'onKeyDown=']) assert.ok(t.text.includes(a), `${file}: radio 에 ${a}`);
      } else {
        toggles++;
        assert.ok(t.text.includes('aria-pressed='), `${file}: ${t.text.slice(0, 80)}`);
      }
    }
  }
  assert.ok(radios >= 3 && toggles >= 3, `하나만 고르는 칸 ${radios}종 · 여러 개 고르는 칸 ${toggles}종`);
  assert.match(prop(CSS.app, '.pick .chip.on::before', 'content') || '', /✓/);
});

test('6. 이름 없는 아이콘 단추가 없고, 열고 닫는 단추는 aria-expanded, 화면 배치 단추는 aria-pressed', () => {
  const unnamed = [];
  for (const { file, tags } of TAGS) for (const t of tags) if (t.tag === 'button' && /icon-btn/.test(t.text) && !/aria-label=/.test(t.text)) unnamed.push(`${file}: ${t.text.slice(0, 100)}`);
  assert.deepEqual(unnamed, []);
  const all = TAGS.flatMap((x) => x.tags.map((t) => t.text));
  for (const cls of ['side-toggle', 'right-toggle']) {
    const found = all.filter((x) => x.startsWith('<button') && x.includes(cls));
    assert.ok(found.length >= 1 && found.every((x) => x.includes('aria-expanded=')), `${cls}: ${found.length}`);
  }
  const views = all.filter((x) => x.startsWith('<button') && /onClick=\$\{\(\) => setView\('(chat|split|office)'\)\}/.test(x) && x.includes('aria-label='));
  assert.ok(views.length >= 3 && views.every((x) => x.includes('aria-pressed=')), `화면 배치 단추 ${views.length}`);
});

test('7. 대비: 주 단추·보내기·단계 번호·기다리는 일 숫자·확인 단추·고른 칩 글자는 4.5:1, 초점 테두리는 바탕과 3:1 이상(두 테마)', () => {
  assert.equal(contrast('#ffffff', '#000000').toFixed(0), '21', '계산 확인');
  // [CSS 규칙, 글자 속성, 바탕 속성, 바탕 규칙(없으면 같은 규칙)]
  const PAIRS = [['.btn.primary', 'color', 'background'], ['.btn.primary:hover', null, 'background'], ['.send', 'color', 'background'], ['.stage-num', 'color', 'background'],
    ['.attn-n', 'color', 'background'], ['.btn.ok', 'color', 'background'], ['.pick .chip.on', 'color', 'background']];
  for (const theme of ['light', 'dark']) {
    for (const [sel, fg, bg] of PAIRS) {
      const ink = tok(theme, prop(CSS.app, sel, fg || 'color') ?? prop(CSS.app, '.btn.primary', 'color'));
      const back = tok(theme, prop(CSS.app, sel, bg));
      assert.ok(/^#[0-9a-f]{3,6}$/i.test(ink || '') && /^#[0-9a-f]{3,6}$/i.test(back || ''), `${theme} ${sel}: ${ink} / ${back}`);
      assert.ok(contrast(ink, back) >= 4.5, `${theme} ${sel}: ${contrast(ink, back).toFixed(2)}:1`);
    }
    const ring = tok(theme, prop(CSS.app, ':focus-visible', 'outline').split(' ').at(-1));
    for (const b of ['--bg', '--panel', '--panel-2', '--panel-3']) assert.ok(contrast(ring, THEMES[theme][b]) >= 3, `${theme} 초점 테두리 대 ${b}: ${contrast(ring, THEMES[theme][b]).toFixed(2)}:1`);
  }
  // 초점 테두리는 모두 같은 토큰(스위치·흐름 무대 포함)
  assert.match(prop(CSS.app, '.switch input:focus-visible + span', 'outline'), /var\(--focus\)/);
  assert.match(prop(CSS.stage, '[data-stg-target]:focus', 'outline'), /var\(--focus\)/);
  // 흰 글자를 주황 바탕에 직접 박지 않는다(어두운 테마에서 2.3:1)
  const whiteOnAccent = CSS.app.filter((r) => { const d = decls(r.body); return /var\(--accent\)/.test(d.background || '') && /^#fff(fff)?$/i.test(d.color || ''); }).map((r) => r.sels.join(', '));
  assert.deepEqual(whiteOnAccent, []);
  // 새 세션 단추의 단축키 글자는 투명도 없이 단추 글자색 그대로
  const kbd = TAGS.find((x) => x.file === 'main.js').tags.find((t) => t.tag === 'span' && t.text.includes('class="kbd"') && t.text.includes('color:inherit'));
  assert.ok(kbd && !/opacity/.test(kbd.text), kbd?.text);
});

test('8. 좁은 창의 폭: JS 의 폭 상수가 CSS 와 같고, 오른쪽 패널 닫기 단추는 1180px 이하에서만 보이며, 팝업·창은 화면 안에 있다', () => {
  const mediaOf = (sheet, sel) => [...new Set(rulesOf(sheet, sel).map((r) => r.media).filter(Boolean))];
  assert.deepEqual(mediaOf(CSS.app, '.app.side-open .side-scrim'), [NARROW_SIDE], '덮는 사이드바 폭');
  assert.deepEqual(mediaOf(CSS.app, '.right'), [NARROW_RIGHT], '덮는 오른쪽 패널 폭');
  assert.equal(COARSE, '(pointer: coarse)');
  assert.equal(prop(CSS.app, '.right-close', 'display', null), 'none', '넓은 창에서는 숨김');
  assert.deepEqual(rulesOf(CSS.app, '.right .right-close').map((r) => [r.media, decls(r.body).display]), [[NARROW_RIGHT, 'inline-grid']]);
  const main = read('js/main.js');
  assert.ok(!/innerWidth\s*[<>]/.test(main), 'main.js 에 폭 숫자를 따로 쓰지 않는다');
  assert.ok(main.includes('matchMedia(NARROW_SIDE)') && main.includes('matchMedia(NARROW_RIGHT)'));
  // 팀 고르기·작업 폴더 팝업은 좁은 창에서 화면 안에 붙는다
  for (const sel of ['.team-pop', '.folder-pop']) {
    const narrow = rulesOf(CSS.app, sel).find((r) => r.media);
    const d = decls(narrow?.body);
    assert.ok(d.position === 'fixed' && d.left && d.right && d.width === 'auto', `${sel}: ${narrow?.media} ${narrow?.body}`);
  }
  // 휴대폰 폭의 창: 창은 화면보다 넓어지지 않고(단추 줄은 접힘), 에이전트 편집·팀 편집의 두 칸은 700px 이하에서 한 칸
  assert.equal(prop(CSS.app, '.modal', 'min-width'), '0');
  assert.equal(prop(CSS.app, '.modal-foot', 'flex-wrap'), 'wrap');
  for (const sel of ['.agent-edit-grid', '.grid2.stage-fields']) assert.equal(prop(CSS.app, sel, 'grid-template-columns', '(max-width: 700px)'), 'minmax(0, 1fr)', sel);
  const manage = read('js/views/manage.js');
  assert.ok(manage.includes('class="agent-edit-grid"') && manage.includes('class="grid2 stage-fields"') && !/style="grid-template-columns:/.test(manage), '두 칸은 인라인 style 이 아니라 클래스로');
});

test('9. 못 켜는 스위치는 투명도 없이 속 빈 테두리 + 회색 손잡이 한 겹, 브라우저 스위치는 제목만 흐림, 교차 검수 스위치는 이유 글과 연결', () => {
  const off = decls(rulesOf(CSS.app, '.switch input:disabled + span')[0]?.body);
  assert.ok(!('opacity' in off) && /inset/.test(off['box-shadow'] || '') && off.background === 'transparent', JSON.stringify(off));
  assert.ok(prop(CSS.app, '.switch input:disabled + span::after', 'background'), '손잡이 색');
  const dims = CSS.browser.filter((r) => 'opacity' in decls(r.body)).flatMap((r) => r.sels);
  assert.deepEqual(dims, ['.bswitch.off > div > b'], '스위치는 꺼진 모양 한 겹만, 흐림은 제목에만');
  const mission = read('js/views/mission.js');
  const toggle = mission.split('\n').find((l) => l.includes('<${Toggle}') && l.includes("t('교차 검수')"));
  const id = toggle?.match(/describedBy=\$\{`([^$`]+)/)?.[1];
  assert.ok(id && mission.includes(`id=\${\`${id}`), `스위치 설명 id: ${id}`);
  assert.ok(read('js/ui.js').includes('aria-describedby=${describedBy'), 'Toggle 이 aria-describedby 로 넘긴다');
});

test('10. 360px 에서 본 것: 접힌 탭은 전체 밑선을 빼고, 흐름 무대의 목표 칸은 알약이 길어도 아이콘 자리를 남긴다', () => {
  assert.equal(prop(CSS.app, '.tabs', 'border-bottom', NARROW_SIDE), '0');
  const min = prop(CSS.stage, '.stg-goal', 'min-width');
  assert.ok(parseFloat(min) >= 15, `목표 칸 최소 폭 ${min}(아이콘 15px)`);
});
