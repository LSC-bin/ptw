// 실시간 따라가기: 진행자의 스크롤 위치와 클릭 위치를 연수생 화면에 보여 주고,
// 연수생이 지금 보는 단계를 진행자에게 알립니다(진행 현황).
// 화면 크기가 달라도 맞도록 좌표는 "가장 가까운 블록 기준 비율"로 주고받습니다.
//
// Supabase 무료 플랜의 실시간 한도는 초당 100건이고, 보낸 1건 + 받은 사람 수만큼 셉니다.
// 그래서 (1) 움직이는 커서는 보내지 않고 클릭만 보내며, (2) 스크롤은 멈췄을 때 한 번,
// 접속 인원에 맞춰 간격을 늘려 보내고, (3) 연수생 위치는 진행자 전용 채널로만 보냅니다.
import { RealtimeChannel } from './rt.js';
import { CONFIG } from './config.js';

const ANCHORS = '.card[id], [data-block], .step-head, .part-sep, .step[id], .intro, .hero';
const BUDGET = 80; // 초당 메시지 상한(무료 100건에서 여유를 둠)
const MIN_GAP = 300; // 진행자 신호 사이 최소 간격(ms)
const SCROLL_IDLE = 250; // 스크롤이 이만큼 멈추면 위치를 보냄(ms)
const KEEPALIVE = 10000; // 늦게 들어온 사람을 위해 위치를 다시 보내는 간격(ms)
const REPORT_BEAT = 30000; // 연수생이 '아직 보고 있음'을 알리는 간격(ms)
const EXPIRE = 75000; // 이만큼 소식이 없으면 접속이 끊긴 것으로 봄(ms)
const CLICK_SHOW = 1600; // 클릭 표시가 보이는 시간(ms)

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

function clientId() {
  try {
    let id = sessionStorage.getItem('ptw2_cid');
    if (!id) sessionStorage.setItem('ptw2_cid', (id = Math.random().toString(36).slice(2, 10)));
    return id;
  } catch {
    return Math.random().toString(36).slice(2, 10);
  }
}

// 연결하지 않고 보내기(REST). 진행자 전용 채널에 연수생 위치를 알릴 때 씁니다.
function restBroadcast(topic, event, payload, keepalive) {
  return fetch(`${CONFIG.supabaseUrl}/realtime/v1/api/broadcast`, {
    method: 'POST',
    keepalive: !!keepalive,
    headers: { apikey: CONFIG.supabaseKey, Authorization: 'Bearer ' + CONFIG.supabaseKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ topic, event, payload, private: false }] }),
  }).catch(() => {});
}

export class Follow {
  constructor({ slug, onStep, onPause, onCount, onKick, onRemote }) {
    this.slug = slug;
    this.onKick = onKick;
    this.onRemote = onRemote;
    this.onStep = onStep;
    this.onPause = onPause;
    this.onCount = onCount;
    this.role = null;
    this.ch = null; // 따라가기 채널(진행자 → 연수생)
    this.hch = null; // 진행자 전용 채널(연수생 → 진행자 위치 보고)
    this.enabled = false; // 진행자가 [따라가기]를 켰는지
    this.following = true; // 연수생이 따라가기를 켜 두었는지
    this.meta = {};
    this.reports = new Map();
    this.off = [];
    this.timers = [];
    this.lastSend = 0;
    this.id = clientId();
  }
  get active() {
    return !!this.role;
  }
  get mainTopic() {
    return 'ptw-' + this.slug;
  }
  get hostTopic() {
    return 'ptw-' + this.slug + '-h';
  }
  listen(target, ev, fn, opt) {
    target.addEventListener(ev, fn, opt);
    this.off.push(() => target.removeEventListener(ev, fn, opt));
  }

  // 진행 중인 회차가 있을 때 호출(role: 'host' | 'part')
  start(role) {
    if (this.role === role) return;
    this.stop();
    this.role = role;
    if (role === 'host') this.startHost();
    else if (role === 'remote') this.startRemote();
    else this.startReporter();
  }
  stop() {
    if (this.role === 'part') restBroadcast(this.hostTopic, 'pos', { id: this.id, gone: true }, true);
    this.off.forEach((f) => f());
    this.off = [];
    this.timers.forEach((t) => clearInterval(t));
    this.timers = [];
    clearTimeout(this.reportT);
    clearTimeout(this.viewT);
    this.closeMain();
    if (this.hch) this.hch.close();
    this.hch = null;
    this.role = null;
    this.reports.clear();
    this.hideCursor();
  }
  closeMain() {
    if (this.ch) this.ch.close();
    this.ch = null;
    cancelAnimationFrame(this.raf);
    this.scrollTarget = null;
  }
  setEnabled(on) {
    if (this.enabled === on && (!on || this.ch)) return;
    this.enabled = on;
    if (this.role === 'host') {
      if (on) this.sendView(true);
      return;
    }
    if (this.role !== 'part') return;
    // 연수생은 따라가기가 켜졌을 때만 웹소켓에 연결
    if (on && !this.ch) this.openFollower();
    if (!on) {
      this.closeMain();
      this.hideCursor();
    }
  }
  setFollowing(on) {
    this.following = on;
    if (!on) this.hideCursor();
  }

  // ── 진행자 ───────────────────────────────
  viewers() {
    return this.people().length;
  }
  gap() {
    return Math.max(MIN_GAP, ((this.viewers() + 1) * 1000) / BUDGET);
  }
  canSend() {
    return this.enabled && this.ch && Date.now() - this.lastSend >= this.gap();
  }
  send(event, payload) {
    this.lastSend = Date.now();
    this.ch.send(event, payload);
  }
  // force=false: 스크롤이 멈추고, 간격이 지났을 때 보냄
  sendView(force) {
    if (!this.enabled || !this.ch) return;
    clearTimeout(this.viewT);
    const wait = Math.max(force ? 0 : SCROLL_IDLE, this.lastSend + this.gap() - Date.now());
    this.viewT = setTimeout(() => {
      const v = viewAnchor();
      if (v && this.enabled && this.ch) this.send('view', { ...v, step: v.step || this.step || null });
    }, wait);
  }
  startHost() {
    this.ch = new RealtimeChannel(this.mainTopic).connect();
    this.hch = new RealtimeChannel(this.hostTopic);
    this.hch.on('pos', (d) => {
      if (!d || !d.id) return;
      if (d.gone) this.reports.delete(d.id);
      else this.reports.set(d.id, { step: d.step || '', name: d.name || '', at: Date.now() });
      this.countChanged();
    });
    // 휴대폰 리모컨이 보낸 '이 단계로' 명령
    this.hch.on('remote', (d) => d && d.step && this.onRemote && this.onRemote(d.step));
    this.hch.connect();
    this.listen(window, 'scroll', () => this.sendView(false), { passive: true });
    this.listen(document, 'pointerdown', (e) => {
      if (!this.canSend()) return;
      const p = pointAnchor(e.clientX, e.clientY);
      if (p) this.send('clk', p);
    });
    this.ch.on('open', () => this.sendView(true));
    this.timers.push(setInterval(() => this.enabled && this.sendView(true), KEEPALIVE));
    this.timers.push(
      setInterval(() => {
        const now = Date.now();
        let changed = false;
        for (const [id, r] of this.reports) if (now - r.at > EXPIRE) changed = this.reports.delete(id) || changed;
        if (changed) this.countChanged();
      }, 10000)
    );
  }
  // ── 휴대폰 리모컨: 연수생 위치만 받고, 단계 명령은 진행자 전용 채널로 보냄 ──
  startRemote() {
    this.hch = new RealtimeChannel(this.hostTopic);
    this.hch.on('pos', (d) => {
      if (!d || !d.id) return;
      if (d.gone) this.reports.delete(d.id);
      else this.reports.set(d.id, { step: d.step || '', name: d.name || '', at: Date.now() });
      this.countChanged();
    });
    this.hch.connect();
    this.timers.push(
      setInterval(() => {
        const now = Date.now();
        let changed = false;
        for (const [id, r] of this.reports) if (now - r.at > EXPIRE) changed = this.reports.delete(id) || changed;
        if (changed) this.countChanged();
      }, 10000)
    );
  }
  remoteStep(stepId) {
    restBroadcast(this.hostTopic, 'remote', { step: stepId });
  }
  countChanged() {
    this.onCount && this.onCount(this.viewers(), this.people());
  }
  // 진행자가 상태(타이머·공지 등)를 바꿨을 때, 연결된 연수생이 바로 새로 읽도록 알림
  kick() {
    if (this.role === 'host' && this.enabled && this.ch && this.ch.joined) this.send('kick', {});
  }
  hostStep(stepId) {
    this.step = stepId;
    if (this.role === 'host' && this.enabled) setTimeout(() => this.sendView(true), 150);
  }
  people() {
    return [...this.reports.values()].map((r) => ({ step: r.step, name: r.name }));
  }

  // ── 연수생: 위치 보고 ─────────────────────
  startReporter() {
    const beat = () => restBroadcast(this.hostTopic, 'pos', { id: this.id, ...this.meta });
    // 모두가 한꺼번에 보내지 않도록 시작과 주기에 무작위 지연
    this.reportT = setTimeout(beat, 500 + Math.random() * 3000);
    this.timers.push(setInterval(beat, REPORT_BEAT + Math.random() * 5000));
    this.listen(window, 'pagehide', () => restBroadcast(this.hostTopic, 'pos', { id: this.id, gone: true }, true));
  }
  setPresence(meta) {
    const next = { ...this.meta, ...meta };
    if (JSON.stringify(next) === JSON.stringify(this.meta)) return;
    this.meta = next;
    if (this.role !== 'part') return;
    clearTimeout(this.reportT);
    this.reportT = setTimeout(() => restBroadcast(this.hostTopic, 'pos', { id: this.id, ...this.meta }), 1500 + Math.random() * 1500);
  }

  // ── 연수생: 따라가기 ──────────────────────
  openFollower() {
    this.ch = new RealtimeChannel(this.mainTopic);
    this.ch.on('view', (d) => {
      if (!this.enabled || !this.following) return;
      if (d.step && this.onStep) this.onStep(d.step, true);
      requestAnimationFrame(() => this.scrollToAnchor(d));
    });
    this.ch.on('kick', () => this.onKick && this.onKick());
    this.ch.on('clk', (d) => {
      if (!this.enabled || !this.following) return;
      this.showClick(d);
    });
    this.ch.connect();
    if (!this.followerWired) {
      this.followerWired = true;
      const pause = () => {
        if (!this.following || !this.enabled) return;
        this.following = false;
        this.scrollTarget = null;
        this.hideCursor();
        this.onPause && this.onPause();
      };
      // 이 이벤트들은 stop() 이 지우지 않도록 따로 둠(연수생 직접 조작 감지)
      addEventListener('wheel', pause, { passive: true });
      addEventListener('touchmove', pause, { passive: true });
      addEventListener('keydown', (e) => {
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key) && !e.target.closest('input, textarea, select')) pause();
      });
    }
  }

  scrollToAnchor(d) {
    const el = elOf(d.a);
    if (!visible(el)) return;
    const r = el.getBoundingClientRect();
    this.scrollTarget = Math.max(0, window.scrollY + r.top + d.f * r.height - topH() - 4);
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
      jump(y + (Math.abs(diff) > 2000 ? diff : diff * 0.2));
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
  // 클릭한 자리에 화살표·이름표와 물결을 잠깐 보여 줌
  showClick(d) {
    const p = this.posOf(d);
    if (!p) return;
    const c = this.cursorEl();
    c.hidden = false;
    c.style.transform = `translate(${p.x}px, ${p.y}px)`;
    c.classList.remove('fade');
    void c.offsetWidth;
    c.classList.add('fade');
    clearTimeout(this.hideT);
    this.hideT = setTimeout(() => (c.hidden = true), CLICK_SHOW);
    const r = document.createElement('div');
    r.className = 'host-ripple';
    r.style.left = p.x + 'px';
    r.style.top = p.y + 'px';
    document.body.appendChild(r);
    setTimeout(() => r.remove(), 700);
  }
  hideCursor() {
    const c = document.querySelector('.host-cursor');
    if (c) c.hidden = true;
  }
}
