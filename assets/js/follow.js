// 실시간 따라가기: 진행자의 스크롤 위치·마우스 커서·클릭을 연수생 화면에 그대로 보여 줍니다.
// 화면 크기가 달라도 맞도록 좌표는 "가장 가까운 블록 기준 비율"로 주고받습니다.
import { RealtimeChannel } from './rt.js';

const ANCHORS = '.card[id], [data-block], .step-head, .part-sep, .step[id], .intro, .hero';
const CURSOR_MS = 100; // 커서는 1초에 최대 10번
const VIEW_MS = 200; // 스크롤은 1초에 최대 5번

function keyOf(el) {
  if (!el) return null;
  if (el.matches('.card[id]')) return '#' + el.id;
  if (el.dataset.block) return 'b:' + el.dataset.block;
  if (el.matches('.step-head')) return 'h:' + el.closest('.step')?.id;
  if (el.matches('.part-sep')) return 'p:' + el.dataset.partOf;
  if (el.matches('.step[id]')) return 's:' + el.id;
  if (el.matches('.intro')) return 'intro';
  if (el.matches('.hero')) return 'hero';
  return null;
}
function elOf(key) {
  if (!key) return null;
  const [k, v] = key.includes(':') ? [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)] : [key, ''];
  if (key.startsWith('#')) return document.getElementById(key.slice(1));
  if (k === 'b') return document.querySelector(`[data-block="${CSS.escape(v)}"]`);
  if (k === 'h') return document.getElementById(v)?.querySelector('.step-head');
  if (k === 'p') return document.querySelector(`.part-sep[data-part-of="${CSS.escape(v)}"]`);
  if (k === 's') return document.getElementById(v);
  if (key === 'intro') return document.querySelector('.intro');
  if (key === 'hero') return document.querySelector('.hero');
  return null;
}
// CSS 의 부드러운 스크롤을 거치지 않고 바로 이동(매 프레임 조금씩 움직이므로)
const jump = (top) => window.scrollTo({ top, behavior: 'instant' });
const visible = (el) => !!el && el.offsetParent !== null && el.getClientRects().length > 0;
const topH = () => {
  const n = document.querySelector('.notice:not([hidden])');
  return (n ? n.getBoundingClientRect().bottom : document.querySelector('.top')?.getBoundingClientRect().bottom) || 56;
};

// 화면 맨 위에 걸친 블록과 그 안의 비율
function viewAnchor() {
  const y = topH() + 4;
  let best = null;
  for (const el of document.querySelectorAll(ANCHORS)) {
    if (!visible(el) || el.closest('.cards') && !el.matches('.card')) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom > y && r.top <= y + 2) {
      if (!best || r.height < best.r.height) best = { el, r };
    }
  }
  if (!best) return null;
  const step = best.el.closest('.step')?.id || best.el.dataset.partOf || null;
  return { a: keyOf(best.el), f: +Math.max(0, Math.min(1, (y - best.r.top) / Math.max(1, best.r.height))).toFixed(4), step };
}

function pointAnchor(x, y) {
  const hit = document.elementFromPoint(x, y);
  if (!hit || hit.closest('.hostbar, .host-panel, .top, .toc, .modal-back, .menu')) return null;
  let el = hit.closest(ANCHORS);
  while (el && !keyOf(el)) el = el.parentElement?.closest(ANCHORS);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { a: keyOf(el), x: +((x - r.left) / Math.max(1, r.width)).toFixed(4), y: +((y - r.top) / Math.max(1, r.height)).toFixed(4) };
}

function throttle(fn, ms) {
  let last = 0;
  let timer = null;
  let lastArgs;
  return (...args) => {
    lastArgs = args;
    const now = Date.now();
    if (now - last >= ms) {
      last = now;
      fn(...args);
    } else if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        last = Date.now();
        fn(...lastArgs);
      }, ms - (now - last));
    }
  };
}

export class Follow {
  constructor({ slug, onStep, onPause, onCount }) {
    this.slug = slug;
    this.onStep = onStep;
    this.onPause = onPause;
    this.onCount = onCount;
    this.ch = null;
    this.role = null;
    this.following = true;
    this.cur = null; // 마지막 커서 {a,x,y}
    this.enabled = false; // 진행자가 [따라가기]를 켰는지(커서·스크롤 주고받기)
    this.meta = {};
    this.scrollTarget = null;
    this.off = [];
  }
  get active() {
    return !!this.ch;
  }

  start(role) {
    if (this.ch && this.role === role) return;
    this.stop();
    this.role = role;
    this.ch = new RealtimeChannel('ptw-' + this.slug);
    this.ch.on('presence', () => this.onCount && this.onCount(this.ch.count((m) => m.role === 'p'), this.people()));
    if (role === 'host') this.startHost();
    else this.startFollower();
    this.meta = { role: role === 'host' ? 'h' : 'p', ...this.meta };
    this.ch.connect(this.meta);
  }
  // 연수생 목록: [{step, name}]
  people() {
    if (!this.ch) return [];
    const out = [];
    for (const v of Object.values(this.ch.presence)) {
      const m = ((v && v.metas) || [])[0];
      if (m && m.role === 'p') out.push({ step: m.step || '', name: m.name || '' });
    }
    return out;
  }
  // 연수생이 지금 보는 단계를 알림(2초에 한 번까지)
  setPresence(meta) {
    const next = { ...this.meta, ...meta };
    if (JSON.stringify(next) === JSON.stringify(this.meta)) return;
    this.meta = next;
    clearTimeout(this.trackT);
    this.trackT = setTimeout(() => this.ch && this.ch.joined && this.ch.track(this.meta), 2000);
    if (this.ch) this.ch.meta = this.meta;
  }
  setEnabled(on) {
    if (this.enabled === on) return;
    this.enabled = on;
    if (!on) this.hideCursor();
    else if (this.role === 'host' && this.sendView) this.sendView();
    else if (this.ch) this.ch.send('hello', {});
  }
  stop() {
    this.off.forEach((f) => f());
    this.off = [];
    if (this.ch) this.ch.close();
    this.ch = null;
    this.role = null;
    this.hideCursor();
    cancelAnimationFrame(this.raf);
  }
  listen(target, ev, fn, opt) {
    target.addEventListener(ev, fn, opt);
    this.off.push(() => target.removeEventListener(ev, fn, opt));
  }

  // ── 진행자 ───────────────────────────────
  startHost() {
    const sendView = throttle(() => {
      if (!this.enabled) return;
      const v = viewAnchor();
      if (v) this.ch.send('view', { ...v, step: v.step || this.step || null });
    }, VIEW_MS);
    const sendCur = throttle((x, y) => {
      if (!this.enabled) return;
      const p = pointAnchor(x, y);
      if (p) this.ch.send('cur', p);
      else this.ch.send('hide', {});
    }, CURSOR_MS);
    this.sendView = sendView;
    this.listen(window, 'scroll', sendView, { passive: true });
    this.listen(document, 'pointermove', (e) => e.pointerType === 'mouse' && sendCur(e.clientX, e.clientY), { passive: true });
    this.listen(document, 'pointerdown', (e) => {
      if (!this.enabled) return;
      const p = pointAnchor(e.clientX, e.clientY);
      if (p) this.ch.send('clk', p);
    });
    this.listen(document.documentElement, 'mouseleave', () => this.enabled && this.ch && this.ch.send('hide', {}));
    // 늦게 들어온 사람이 "지금 어디?"를 물으면 바로 알려 줌
    this.ch.on('hello', () => {
      if (!this.enabled) return;
      const v = viewAnchor();
      if (v) this.ch.send('view', { ...v, step: v.step || this.step || null });
    });
    this.ch.on('open', () => sendView());
  }
  hostStep(stepId) {
    this.step = stepId;
    if (this.role === 'host' && this.ch && this.enabled) {
      this.ch.send('step', { step: stepId });
      setTimeout(() => this.sendView && this.sendView(), 120);
    }
  }

  // ── 연수생 ───────────────────────────────
  startFollower() {
    this.ch.on('open', () => this.ch.send('hello', {}));
    this.ch.on('step', (d) => this.enabled && this.following && d.step && this.onStep && this.onStep(d.step));
    this.ch.on('view', (d) => {
      if (!this.enabled || !this.following) return;
      if (d.step && this.onStep) this.onStep(d.step, true);
      requestAnimationFrame(() => this.scrollToAnchor(d));
    });
    this.ch.on('cur', (d) => {
      this.cur = d;
      if (this.enabled && this.following) this.placeCursor();
    });
    this.ch.on('clk', (d) => {
      this.cur = d;
      if (!this.enabled || !this.following) return;
      this.placeCursor();
      this.ripple(d);
    });
    this.ch.on('hide', () => this.hideCursor());
    // 연수생이 직접 스크롤하면 따라가기를 잠시 멈춤
    const pause = () => {
      if (!this.following || !this.enabled) return;
      this.following = false;
      this.scrollTarget = null;
      this.hideCursor();
      this.onPause && this.onPause();
    };
    this.listen(window, 'wheel', pause, { passive: true });
    this.listen(window, 'touchmove', pause, { passive: true });
    this.listen(window, 'keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key) && !e.target.closest('input, textarea, select')) pause();
    });
    this.listen(window, 'scroll', () => this.cur && this.following && this.placeCursor(), { passive: true });
    this.listen(window, 'resize', () => this.cur && this.following && this.placeCursor());
  }
  setFollowing(on) {
    this.following = on;
    if (on && this.ch) this.ch.send('hello', {});
    if (!on) this.hideCursor();
  }

  scrollToAnchor(d) {
    const el = elOf(d.a);
    if (!visible(el)) return;
    const r = el.getBoundingClientRect();
    const target = window.scrollY + r.top + d.f * r.height - topH() - 4;
    this.scrollTarget = Math.max(0, target);
    if (!this.animating) this.animate();
  }
  animate() {
    this.animating = true;
    const step = () => {
      if (this.scrollTarget == null || !this.following) {
        this.animating = false;
        return;
      }
      const y = window.scrollY;
      const diff = this.scrollTarget - y;
      if (Math.abs(diff) < 1) {
        jump(this.scrollTarget);
        this.scrollTarget = null;
        this.animating = false;
        return;
      }
      jump(y + (Math.abs(diff) > 2000 ? diff : diff * 0.25));
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  cursorEl() {
    let c = document.querySelector('.host-cursor');
    if (!c) {
      c = document.createElement('div');
      c.className = 'host-cursor';
      c.setAttribute('aria-hidden', 'true');
      c.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M3 2l7.5 19 2.6-7.9L21 10.5z" fill="#0075de" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg><span>진행자</span>';
      document.body.appendChild(c);
    }
    return c;
  }
  posOf(d) {
    const el = elOf(d.a);
    if (!visible(el)) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + d.x * r.width, y: r.top + d.y * r.height };
  }
  placeCursor() {
    const p = this.cur && this.posOf(this.cur);
    const c = this.cursorEl();
    if (!p) return (c.hidden = true);
    c.hidden = false;
    c.style.transform = `translate(${p.x}px, ${p.y}px)`;
  }
  hideCursor() {
    const c = document.querySelector('.host-cursor');
    if (c) c.hidden = true;
  }
  ripple(d) {
    const p = this.posOf(d);
    if (!p) return;
    const r = document.createElement('div');
    r.className = 'host-ripple';
    r.style.left = p.x + 'px';
    r.style.top = p.y + 'px';
    document.body.appendChild(r);
    setTimeout(() => r.remove(), 700);
  }
}
