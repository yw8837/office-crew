// 화면의 좁은 창·키보드·대비 고친 것을 지키는 정적 검사(브라우저 없이 CSS·화면 JS 글을 읽는다. AI 사용량 0)
// 레이아웃 자체(넘침·겹침)는 브라우저에서만 볼 수 있어서 여기서는 그 고침이 빠지지 않았는지만 본다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const css = read('css/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
// 규칙 하나의 본문(선택자가 정확히 같은 첫 규칙)
const rule = (sel, src = css) => {
  const i = src.indexOf(`${sel} {`);
  return i < 0 ? null : src.slice(src.indexOf('{', i) + 1, src.indexOf('}', i));
};
// 테마 블록의 토큰 값
const themeBlock = (head) => { const i = css.indexOf(head); return css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i)); };
const token = (block, name) => block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,6})\\b`))?.[1];
const hex = (h) => { const s = h.slice(1); const f = s.length === 3 ? s.split('').map((c) => c + c).join('') : s; return [0, 2, 4].map((k) => parseInt(f.slice(k, k + 2), 16)); };
const lum = (h) => { const [r, g, b] = hex(h).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('1. 주 단추 글자 대비: 밝은·어두운 테마 모두 보통·올렸을 때 4.5:1 이상이고, 주 단추가 그 토큰을 쓴다', () => {
  assert.equal(contrast('#ffffff', '#000000').toFixed(0), '21', '계산 확인');
  for (const [name, head] of [['light', ':root, [data-theme="light"]'], ['dark', '[data-theme="dark"]']]) {
    const b = themeBlock(head);
    const [bg, hover, ink] = ['--primary', '--primary-hover', '--on-primary'].map((k) => token(b, k));
    assert.ok(bg && hover && ink, `${name}: --primary·--primary-hover·--on-primary 가 있다`);
    assert.ok(contrast(bg, ink) >= 4.5, `${name} 보통 ${contrast(bg, ink).toFixed(2)}:1`);
    assert.ok(contrast(hover, ink) >= 4.5, `${name} 올렸을 때 ${contrast(hover, ink).toFixed(2)}:1`);
  }
  assert.match(rule('.btn.primary'), /background:\s*var\(--primary\)/);
  assert.match(rule('.btn.primary'), /color:\s*var\(--on-primary\)/);
  assert.match(rule('.btn.primary:hover'), /background:\s*var\(--primary-hover\)/);
  // 주 단추 안에 흰 글자를 직접 박지 않는다(어두운 테마에서는 글자가 어둡다)
  assert.ok(!/class="btn primary[^"]*"[^>]*>[^`]*?<span[^>]*style="color:#fff/.test(read('js/main.js')), '새 세션 단추의 단축키 글자');
});

test('2. 고를 수 있는 칩은 단추다(Tab 이 닿고 켜짐을 알린다). span 칩에 onClick 을 새로 달지 않는다', () => {
  const views = fs.readdirSync(path.join(root, 'js', 'views')).filter((f) => f.endsWith('.js'));
  // 아직 span 인 곳(알려진 것만. 고치면 여기서 빼라): 플러그인으로 내보내기 창의 고르기 칩
  const KNOWN = ['manage.js:ExportModal'];
  const found = [];
  for (const f of views) {
    const src = fs.readFileSync(path.join(root, 'js', 'views', f), 'utf8');
    for (const m of src.matchAll(/<span[^>]*class=(?:\$\{`chip|"chip)[^>]*onClick=/g)) {
      const fn = [...src.slice(0, m.index).matchAll(/function (\w+)\(/g)].at(-1)?.[1] || '?';
      found.push(`${f}:${fn}`);
    }
  }
  assert.deepEqual([...new Set(found)].sort(), KNOWN);
  // 에이전트 편집의 권한·커넥터, 팀 편집의 단계 담당, 라우팅의 AI 칩
  const chipButtons = (src) => [...src.matchAll(/<button type="button" class=\$\{`chip[^>]*>/g)].map((m) => m[0]);
  const manage = chipButtons(read('js/views/manage.js'));
  const routing = chipButtons(read('js/views/routing.js'));
  assert.ok(manage.length >= 3 && routing.length >= 1, `칩 단추 manage ${manage.length} · routing ${routing.length}`);
  for (const b of [...manage, ...routing]) assert.match(b, /aria-pressed=\$\{/, b);
});

test('3. 키보드 초점: 스위치 초점 테두리, 창(모달)이 열리면 초점이 안으로 가고 닫으면 연 단추로, 사용량 표시를 펼치고 접어도 초점이 남는다', () => {
  assert.match(css, /\.switch input:focus-visible \+ span \{[^}]*outline:/);
  const ui = read('js/ui.js');
  const modal = ui.slice(ui.indexOf('export function Modal('), ui.indexOf('export function Toggle('));
  assert.ok(modal.includes('tabindex="-1"') && modal.includes('ref=${box}'), '창 자체도 초점을 받을 수 있다');
  assert.match(modal, /querySelector\('\.modal-body'\)\?\.querySelectorAll\(FOCUSABLE\)/, '본문의 첫 조작 요소');
  assert.match(modal, /if \(el && !el\.contains\(document\.activeElement\)\)/, '안쪽 내용이 이미 초점을 잡았으면 빼앗지 않는다');
  assert.match(modal, /opener\.current === undefined\) opener\.current = document\.activeElement/, '연 단추는 처음 그릴 때 기억');
  assert.match(modal, /from\.focus\(\)/, '닫으면 연 단추로');
  const dock = read('js/views/usagedock.js');
  assert.match(dock, /class="usage-dock pill" ref=\$\{box\}/);
  assert.match(dock, /class="usage-dock open"[^>]*ref=\$\{box\}/);
  assert.match(dock, /class="icon-btn ud-close"/);
  assert.match(dock, /\(open \? box\.current\?\.querySelector\('\.ud-close'\) : box\.current\)\?\.focus\(\)/);
  assert.match(dock, /if \(!moved\.current\) return;/, '처음 그릴 때는 초점을 옮기지 않는다');
});

test('4. 좁은 창의 덮는 사이드바: Esc 로 닫는 폭이 CSS 의 덮는 폭과 같고, 창이 떠 있으면 창이 먼저다', () => {
  const at = css.indexOf('.app.side-open .side-scrim');
  const media = [...css.slice(0, at).matchAll(/@media \(max-width: (\d+)px\)/g)].at(-1)?.[1];
  assert.ok(media, 'CSS 의 덮는 사이드바 폭');
  const main = read('js/main.js');
  const esc = main.split('\n').find((l) => l.includes("e.key === 'Escape'") && l.includes('state.ui.side'));
  assert.ok(esc, 'Esc 로 사이드바 닫기');
  assert.ok(esc.includes(`matchMedia('(max-width: ${media}px)')`), `같은 폭 ${media}px`);
  assert.ok(esc.includes("!document.querySelector('.backdrop')"), '창이 먼저');
  assert.ok(main.indexOf(esc) < main.indexOf("e.key === 'Escape' && state.ui.inspector"), '사이드바가 상세 창·세션으로 돌아가기보다 먼저');
  // 초점을 돌려줄 사이드바 단추는 두 윗줄(세션·다른 화면) 모두에 있다
  assert.ok(main.includes('class="icon-btn side-toggle"') && read('js/views/session.js').includes('class="icon-btn side-toggle"'));
});

test('5. 휴대폰 폭의 창: 창은 화면보다 넓어지지 않고(단추 줄은 접힘), 에이전트 편집·팀 편집의 두 칸은 700px 이하에서 한 칸으로 쌓인다', () => {
  assert.match(rule('.modal'), /min-width:\s*0/);
  assert.match(rule('.modal-foot'), /flex-wrap:\s*wrap/);
  const narrow = css.match(/@media \(max-width: 700px\) \{([^}]*)\}/)?.[1] || '';
  assert.ok(narrow.includes('.agent-edit-grid') && narrow.includes('.grid2.stage-fields') && /grid-template-columns:\s*minmax\(0, 1fr\)/.test(narrow), narrow);
  const manage = read('js/views/manage.js');
  assert.ok(manage.includes('<div class="agent-edit-grid">') && !manage.includes('grid-template-columns:minmax(0,1fr) 230px'), '에이전트 편집은 클래스로');
  assert.ok(manage.includes('<div class="grid2 stage-fields">') && !manage.includes('style="grid-template-columns:180px 1fr"'), '팀 편집의 단계 칸도 클래스로');
});
