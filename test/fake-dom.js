// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 사무실 그림(public/js/office)을 Node 에서 돌려 보는 작은 가짜 DOM·타이머·프레임. 의존성 없음.
// 그림이 쓰는 만큼만 흉내 낸다: 요소 만들기·붙이기·속성·class·style·글자. 크기는 늘 0(화면 맞춤은 건너뛴다)
class FakeText {
  constructor(s) { this.nodeType = 3; this.parentNode = null; this.data = String(s); }
  get textContent() { return this.data; }
  remove() { const p = this.parentNode; if (p) { p.childNodes.splice(p.childNodes.indexOf(this), 1); this.parentNode = null; } }
}

class FakeEl {
  constructor(tag) {
    this.nodeType = 1; this.tagName = String(tag); this.childNodes = []; this.parentNode = null;
    this.attrs = new Map(); this.dataset = {}; this.text = '';
    this.style = { setProperty() {}, removeProperty() {} };
    this.offsetWidth = 0; this.offsetHeight = 0; this.clientWidth = 0; this.clientHeight = 0;
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes.at(-1) || null; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  get className() { return this.getAttribute('class') || ''; }
  set className(v) { this.setAttribute('class', v); }
  get classList() {
    const get = () => new Set(this.className.split(/\s+/).filter(Boolean));
    const put = (s) => { this.className = [...s].join(' '); };
    return {
      add: (...c) => { const s = get(); c.forEach((x) => s.add(x)); put(s); },
      remove: (...c) => { const s = get(); c.forEach((x) => s.delete(x)); put(s); },
      toggle: (c, force) => { const s = get(); const on = force === undefined ? !s.has(c) : !!force; if (on) s.add(c); else s.delete(c); put(s); return on; },
      contains: (c) => get().has(c),
    };
  }
  appendChild(n) { n.remove(); n.parentNode = this; this.childNodes.push(n); return n; }
  append(...ks) { for (const k of ks) this.appendChild(typeof k === 'string' ? new FakeText(k) : k); }
  insertBefore(n, ref) {
    if (!ref) return this.appendChild(n);
    n.remove();
    const i = this.childNodes.indexOf(ref);
    n.parentNode = this;
    this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, n);
    return n;
  }
  remove() { const p = this.parentNode; if (p) { p.childNodes.splice(p.childNodes.indexOf(this), 1); this.parentNode = null; } }
  replaceChildren(...ks) { for (const c of [...this.childNodes]) c.remove(); this.append(...ks); }
  get textContent() { return this.text + this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) { for (const c of [...this.childNodes]) c.remove(); this.text = String(v ?? ''); }
  set innerHTML(v) { this.textContent = ''; }
  get isConnected() { for (let n = this; n; n = n.parentNode) if (n.connected) return true; return false; }
  addEventListener() {}
  removeEventListener() {}
  focus() {}
  setPointerCapture() {}
  closest() { return null; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, width: 0, height: 0 }; }
  /** 이 요소 아래(자기 포함)에서 조건에 맞는 요소 전부 */
  findAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const c of this.children) c.findAll(pred, out);
    return out;
  }
}

/**
 * 가짜 DOM·setTimeout·requestAnimationFrame 을 전역에 깔고 되돌리는 함수를 준다.
 * tick(ms): 가짜 시간을 ms 만큼 보내며 그 사이 타이머를 차례로 돌린다(사이사이 마이크로태스크를 비운다).
 * frames(n, ms): 쌓인 프레임 콜백을 n 번 돌린다. pending(ms): 그 지연으로 걸어 둔 타이머 수
 */
export function installFakeDom() {
  const saved = {};
  for (const k of ['document', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame']) saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  let now = 0, seq = 0;
  const timers = new Map();
  let rafs = new Map(), rafSeq = 0, frameT = 0;
  const flush = () => new Promise((r) => setImmediate(r));
  const def = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  def('document', {
    hidden: false,
    createElement: (t) => new FakeEl(t),
    createElementNS: (ns, t) => new FakeEl(t),
    createTextNode: (s) => new FakeText(s),
    addEventListener() {}, removeEventListener() {},
  });
  def('setTimeout', (fn, ms = 0, ...args) => { const id = ++seq; timers.set(id, { at: now + Math.max(0, Number(ms) || 0), ms: Number(ms) || 0, fn, args }); return id; });
  def('clearTimeout', (id) => { timers.delete(id); });
  def('requestAnimationFrame', (cb) => { const id = ++rafSeq; rafs.set(id, cb); return id; });
  def('cancelAnimationFrame', (id) => { rafs.delete(id); });
  return {
    container() { const c = new FakeEl('div'); c.connected = true; return c; },
    async flush() { await flush(); await flush(); },
    async tick(ms) {
      const end = now + ms;
      for (;;) {
        await flush();
        let next = null;
        for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn(...next[1].args);
      }
      now = end;
      await flush();
    },
    async frames(n, ms = 50) {
      for (let k = 0; k < n; k++) {
        const run = rafs;
        rafs = new Map();
        frameT += ms;
        for (const cb of run.values()) cb(frameT);
        await flush();
      }
    },
    pending: (ms) => [...timers.values()].filter((t) => t.ms === ms).length,
    restore() {
      for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
    },
  };
}
