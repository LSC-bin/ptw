// Supabase Realtime(웹소켓) 최소 클라이언트: Broadcast + Presence 만 씁니다.
// 진행자의 스크롤·커서·클릭을 실시간으로 보내는 데 사용합니다(DB 에 저장하지 않음).
import { CONFIG } from './config.js';

export class RealtimeChannel {
  constructor(name) {
    this.topic = 'realtime:' + name;
    this.handlers = {};
    this.ref = 0;
    this.joinRef = null;
    this.ws = null;
    this.joined = false;
    this.closed = false;
    this.retry = 0;
    this.presence = {};
    this.meta = null;
    this.queue = [];
  }
  on(event, fn) {
    (this.handlers[event] = this.handlers[event] || []).push(fn);
    return this;
  }
  emit(event, payload) {
    (this.handlers[event] || []).forEach((f) => {
      try {
        f(payload);
      } catch (e) {
        console.error(e);
      }
    });
  }
  connect(meta) {
    this.meta = meta || null;
    this.closed = false;
    const url = CONFIG.supabaseUrl.replace(/^http/, 'ws') + `/realtime/v1/websocket?apikey=${encodeURIComponent(CONFIG.supabaseKey)}&vsn=1.0.0`;
    let ws;
    try {
      ws = new WebSocket(url);
    } catch {
      return this.reconnect();
    }
    this.ws = ws;
    ws.onopen = () => {
      this.joinRef = String(++this.ref);
      this.raw({ topic: this.topic, event: 'phx_join', payload: { config: { broadcast: { self: false, ack: false }, presence: { key: '' }, private: false } }, ref: this.joinRef, join_ref: this.joinRef });
      clearInterval(this.hb);
      this.hb = setInterval(() => this.raw({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(++this.ref) }), 25000);
    };
    ws.onmessage = (m) => {
      let d;
      try {
        d = JSON.parse(m.data);
      } catch {
        return;
      }
      if (d.topic !== this.topic) return;
      if (d.event === 'phx_reply' && d.ref === this.joinRef) {
        if (d.payload && d.payload.status === 'ok') {
          this.joined = true;
          this.retry = 0;
          if (this.meta) this.track(this.meta);
          this.queue.splice(0).forEach((q) => this.raw(q));
          this.emit('open');
        }
        return;
      }
      if (d.event === 'broadcast' && d.payload) this.emit(d.payload.event, d.payload.payload || {});
      if (d.event === 'presence_state') {
        this.presence = d.payload || {};
        this.emit('presence', this.count());
      }
      if (d.event === 'presence_diff') {
        const { joins = {}, leaves = {} } = d.payload || {};
        Object.assign(this.presence, joins);
        Object.keys(leaves).forEach((k) => delete this.presence[k]);
        this.emit('presence', this.count());
      }
    };
    ws.onclose = () => {
      this.joined = false;
      clearInterval(this.hb);
      this.emit('close');
      if (!this.closed) this.reconnect();
    };
    ws.onerror = () => {};
    return this;
  }
  reconnect() {
    const wait = Math.min(15000, 1000 * 2 ** this.retry++);
    clearTimeout(this.rt);
    this.rt = setTimeout(() => !this.closed && this.connect(this.meta), wait);
  }
  raw(msg) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg));
  }
  send(event, payload) {
    const msg = { topic: this.topic, event: 'broadcast', payload: { type: 'broadcast', event, payload }, ref: String(++this.ref), join_ref: this.joinRef };
    if (this.joined) this.raw(msg);
    else if (this.queue.length < 5) this.queue.push(msg);
  }
  track(meta) {
    this.raw({ topic: this.topic, event: 'presence', payload: { type: 'presence', event: 'track', payload: meta }, ref: String(++this.ref), join_ref: this.joinRef });
  }
  count(filter) {
    let n = 0;
    for (const v of Object.values(this.presence)) {
      const metas = (v && v.metas) || [];
      if (!filter || metas.some(filter)) n++;
    }
    return n;
  }
  close() {
    this.closed = true;
    clearInterval(this.hb);
    clearTimeout(this.rt);
    try {
      this.ws && this.ws.close();
    } catch {}
    this.ws = null;
    this.joined = false;
  }
}
