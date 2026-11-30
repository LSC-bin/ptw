// 실시간 참여 계층. Supabase REST(폴링) 를 쓰고, 주소에 ?local 을 붙이면
// 같은 브라우저 안에서만 도는 시험용(localStorage) 모드가 됩니다.
//
// 테이블(supabase/live.sql):
//   live_state(lesson pk, run, step, unlocked jsonb, follow, notice, spotlight jsonb, ended, updated_at)
//   live_posts(id, lesson, run, block, kind, name, title, body, link, img, created_at)
import { CONFIG } from './config.js';

const POST_COLS = 'id,block,kind,name,title,body,link,img,created_at';
let sizeCol = true; // live-2.sql 을 실행하기 전에는 size 칸이 없을 수 있음
const AUTH_KEY = 'ptw2_auth';
export const OPEN_RUN = 'open';

function newRun() {
  const d = new Date(Date.now() + 9 * 3600e3); // KST
  return d.toISOString().slice(0, 16).replace(/[-:T]/g, '');
}

class Emitter {
  constructor() {
    this.h = {};
  }
  on(e, f) {
    (this.h[e] = this.h[e] || []).push(f);
    return () => (this.h[e] = this.h[e].filter((x) => x !== f));
  }
  emit(e, ...a) {
    (this.h[e] || []).forEach((f) => {
      try {
        f(...a);
      } catch (err) {
        console.error(err);
      }
    });
  }
}

// ── Supabase 백엔드 ───────────────────────────────────────
class SupabaseBackend {
  constructor(lesson) {
    this.lesson = lesson;
    this.url = CONFIG.supabaseUrl;
    this.key = CONFIG.supabaseKey;
  }
  auth() {
    try {
      return JSON.parse(sessionStorage.getItem(AUTH_KEY) || 'null');
    } catch {
      return null;
    }
  }
  setAuth(a) {
    if (a) sessionStorage.setItem(AUTH_KEY, JSON.stringify(a));
    else sessionStorage.removeItem(AUTH_KEY);
  }
  async token() {
    const a = this.auth();
    if (!a) return null;
    if (a.expires_at && a.expires_at * 1000 - Date.now() < 90e3 && a.refresh_token) {
      try {
        const r = await this.authCall('refresh_token', { refresh_token: a.refresh_token });
        this.setAuth(r);
        return r.access_token;
      } catch {
        this.setAuth(null);
        return null;
      }
    }
    return a.access_token;
  }
  async authCall(grant, body) {
    const res = await fetch(`${this.url}/auth/v1/token?grant_type=${grant}`, {
      method: 'POST',
      headers: { apikey: this.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error_description || j.msg || '로그인 실패');
    if (!j.expires_at && j.expires_in) j.expires_at = Math.floor(Date.now() / 1000) + j.expires_in;
    return j;
  }
  async login(password) {
    const r = await this.authCall('password', { email: CONFIG.adminEmail, password });
    this.setAuth(r);
  }
  logout() {
    this.setAuth(null);
  }
  isHost() {
    return !!this.auth();
  }
  async req(path, { method = 'GET', body, prefer, auth } = {}) {
    const t = auth ? await this.token() : null;
    if (auth && !t) throw new Error('진행자 로그인이 필요합니다');
    const headers = { apikey: this.key, Authorization: 'Bearer ' + (t || this.key), 'Content-Type': 'application/json' };
    if (prefer) headers.Prefer = prefer;
    const res = await fetch(`${this.url}/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let j = null;
    try {
      j = text ? JSON.parse(text) : null;
    } catch {}
    if (!res.ok) {
      const e = new Error((j && (j.message || j.hint)) || 'HTTP ' + res.status);
      e.status = res.status;
      e.code = j && j.code;
      throw e;
    }
    return j;
  }
  async getState() {
    const rows = await this.req(`live_state?lesson=eq.${encodeURIComponent(this.lesson)}&select=*`);
    return rows && rows[0] ? rows[0] : null;
  }
  async putState(patch) {
    const rows = await this.req('live_state?on_conflict=lesson', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=representation',
      body: { lesson: this.lesson, ...patch, updated_at: new Date().toISOString() },
      auth: true,
    });
    return rows && rows[0];
  }
  async posts(run, sinceId = 0) {
    const q = (cols) => this.req(`live_posts?lesson=eq.${encodeURIComponent(this.lesson)}&run=eq.${encodeURIComponent(run)}&id=gt.${sinceId}&select=${cols}&order=id.asc&limit=1000`);
    if (!sizeCol) return q(POST_COLS);
    try {
      return await q(POST_COLS + ',size');
    } catch (e) {
      if (e.code === '42703' || /size/.test(e.message)) {
        sizeCol = false;
        return q(POST_COLS);
      }
      throw e;
    }
  }
  async postIds(run) {
    const rows = await this.req(`live_posts?lesson=eq.${encodeURIComponent(this.lesson)}&run=eq.${encodeURIComponent(run)}&select=id&limit=5000`);
    return new Set(rows.map((r) => r.id));
  }
  async addPost(run, p) {
    try {
      await this.req('live_posts', { method: 'POST', prefer: 'return=minimal', body: { lesson: this.lesson, run, ...p } });
    } catch (e) {
      if (e.code === '23514' && p.kind === 'file') throw new Error('파일 올리기가 아직 켜지지 않았습니다 (진행자: supabase/live-2.sql 실행 필요)');
      if (e.code === 'PGRST204' && 'size' in p) {
        const { size, ...rest } = p;
        return this.addPost(run, rest);
      }
      throw e;
    }
  }
  async deletePost(id) {
    await this.req(`live_posts?id=eq.${id}`, { method: 'DELETE', prefer: 'return=minimal', auth: true });
  }
  // 문서·HTML 파일: 원래 이름은 글(title)에 남기고, 저장 이름은 영문으로. HTML 은 열람 시 실행되지 않도록 text/plain 으로 저장
  async uploadFile(file) {
    const ext = (file.name.match(/\.([a-z0-9]+)$/i) || [, 'bin'])[1].toLowerCase();
    const name = `${this.lesson}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const type = ['html', 'htm', 'md', 'txt', 'csv'].includes(ext) ? 'text/plain;charset=utf-8' : file.type || 'application/octet-stream';
    const res = await fetch(`${this.url}/storage/v1/object/${CONFIG.fileBucket}/${name}`, {
      method: 'POST',
      headers: { apikey: this.key, Authorization: 'Bearer ' + this.key, 'Content-Type': type, 'x-upsert': 'false' },
      body: file,
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      if (res.status === 404 || /bucket/i.test(j.message || '')) throw new Error('파일 올리기가 아직 켜지지 않았습니다 (진행자: supabase/live-2.sql 실행 필요)');
      throw new Error(j.message || j.error || '파일 올리기 실패');
    }
    return `${this.url}/storage/v1/object/public/${CONFIG.fileBucket}/${name}`;
  }
  async upload(blob) {
    const name = `${this.lesson}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.jpg`;
    const res = await fetch(`${this.url}/storage/v1/object/${CONFIG.uploadBucket}/${name}`, {
      method: 'POST',
      headers: { apikey: this.key, Authorization: 'Bearer ' + this.key, 'Content-Type': blob.type || 'image/jpeg', 'x-upsert': 'false' },
      body: blob,
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j.message || j.error || '그림 올리기 실패');
    }
    return `${this.url}/storage/v1/object/public/${CONFIG.uploadBucket}/${name}`;
  }
}

// ── 시험용 로컬 백엔드(같은 브라우저 탭끼리만 공유) ─────────────
class LocalBackend {
  constructor(lesson) {
    this.lesson = lesson;
    this.k = 'ptw2_local:' + lesson;
  }
  db() {
    try {
      return JSON.parse(localStorage.getItem(this.k) || 'null') || { state: null, posts: [], seq: 0 };
    } catch {
      return { state: null, posts: [], seq: 0 };
    }
  }
  write(d) {
    localStorage.setItem(this.k, JSON.stringify(d));
  }
  async login(pw) {
    if (!pw) throw new Error('비밀번호를 입력하세요');
    sessionStorage.setItem(AUTH_KEY + ':local', '1');
  }
  logout() {
    sessionStorage.removeItem(AUTH_KEY + ':local');
  }
  isHost() {
    return !!sessionStorage.getItem(AUTH_KEY + ':local');
  }
  async getState() {
    return this.db().state;
  }
  async putState(patch) {
    const d = this.db();
    d.state = { lesson: this.lesson, run: OPEN_RUN, step: null, unlocked: [], follow: false, notice: '', spotlight: null, ended: false, ...(d.state || {}), ...patch, updated_at: new Date().toISOString() };
    this.write(d);
    return d.state;
  }
  async posts(run, sinceId = 0) {
    return this.db().posts.filter((p) => p.run === run && p.id > sinceId);
  }
  async postIds(run) {
    return new Set(this.db().posts.filter((p) => p.run === run).map((p) => p.id));
  }
  async addPost(run, p) {
    const d = this.db();
    d.seq = (d.seq || 0) + 1;
    d.posts.push({ id: d.seq, run, created_at: new Date().toISOString(), title: '', body: '', link: '', img: '', name: '', ...p });
    this.write(d);
  }
  async deletePost(id) {
    const d = this.db();
    d.posts = d.posts.filter((p) => p.id !== id);
    this.write(d);
  }
  async uploadFile(file) {
    return this.upload(file);
  }
  async upload(blob) {
    return new Promise((res) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.readAsDataURL(blob);
    });
  }
}

// ── 공용 Live 객체 ──────────────────────────────────────
export class Live extends Emitter {
  constructor(lesson, { local } = {}) {
    super();
    this.lesson = lesson;
    this.local = !!local;
    this.be = local ? new LocalBackend(lesson) : new SupabaseBackend(lesson);
    this.state = null;
    this.status = 'init'; // init | ok | missing | offline
    this.posts = new Map();
    this.lastId = 0;
    this.run = OPEN_RUN;
    this.wantPosts = () => false; // 컨트롤러가 덮어씀(보이는 참여 블록이 있을 때만 true)
    this.timers = [];
    this.pollCount = 0;
  }
  get isHost() {
    return this.be.isHost();
  }
  get ended() {
    return !!(this.state && this.state.ended);
  }
  async login(pw) {
    await this.be.login(pw);
    this.emit('host', true);
  }
  logout() {
    this.be.logout();
    this.emit('host', false);
  }

  async refreshState() {
    try {
      const s = await this.be.getState();
      const prevRun = this.run;
      const changed = JSON.stringify(s) !== JSON.stringify(this.state);
      this.state = s;
      this.status = 'ok';
      this.run = (s && s.run) || OPEN_RUN;
      if (this.run !== prevRun) {
        this.posts.clear();
        this.lastId = 0;
        this.emit('posts', { reset: true });
        if (this.wantPosts()) await this.refreshPosts(true);
      }
      if (changed) this.emit('state', s);
    } catch (e) {
      const missing = e.status === 404 || e.code === 'PGRST205' || e.code === '42P01';
      const st = missing ? 'missing' : 'offline';
      if (st !== this.status) {
        this.status = st;
        this.emit('status', st);
      }
    }
  }
  async setState(patch) {
    const s = await this.be.putState({ run: this.run, ...patch });
    this.state = s;
    this.run = (s && s.run) || this.run;
    this.emit('state', s);
    return s;
  }
  async newRun() {
    const run = newRun();
    await this.setState({ run, unlocked: [], spotlight: null, ended: false, notice: '' });
    this.posts.clear();
    this.lastId = 0;
    this.emit('posts', { reset: true });
    return run;
  }
  async refreshPosts(full) {
    if (this.status === 'missing') return;
    try {
      const rows = await this.be.posts(this.run, full ? 0 : this.lastId);
      const added = [];
      for (const r of rows || []) {
        if (!this.posts.has(r.id)) {
          this.posts.set(r.id, r);
          added.push(r);
        }
        if (r.id > this.lastId) this.lastId = r.id;
      }
      let removed = [];
      // 삭제는 증분 조회로 알 수 없으니 가끔 id 목록만 비교합니다.
      if (full || ++this.pollCount % 5 === 0) {
        const ids = await this.be.postIds(this.run);
        removed = [...this.posts.keys()].filter((id) => !ids.has(id));
        removed.forEach((id) => this.posts.delete(id));
      }
      if (added.length || removed.length) this.emit('posts', { added, removed });
      if (this.status === 'offline') {
        this.status = 'ok';
        this.emit('status', 'ok');
      }
    } catch (e) {
      if (this.status !== 'offline') {
        this.status = 'offline';
        this.emit('status', 'offline');
      }
    }
  }
  postsFor(block) {
    return [...this.posts.values()].filter((p) => p.block === block).sort((a, b) => a.id - b.id);
  }
  async addPost(p) {
    await this.be.addPost(this.run, p);
    await this.refreshPosts();
  }
  async deletePost(id) {
    await this.be.deletePost(id);
    this.posts.delete(id);
    this.emit('posts', { removed: [id] });
  }
  upload(blob) {
    return this.be.upload(blob);
  }
  uploadFile(file) {
    return this.be.uploadFile(file);
  }
  async allPosts() {
    return this.be.posts(this.run, 0);
  }

  start() {
    const stateLoop = async () => {
      if (!document.hidden) await this.refreshState();
      const fast = this.isHost || (this.state && this.state.follow);
      this.timers[0] = setTimeout(stateLoop, this.status === 'missing' ? 60000 : fast ? CONFIG.stateFastMs : CONFIG.stateMs);
    };
    const postLoop = async () => {
      if (!document.hidden && this.status !== 'missing' && (this.wantPosts() || this.isHost)) await this.refreshPosts(this.lastId === 0);
      this.timers[1] = setTimeout(postLoop, CONFIG.postsMs);
    };
    stateLoop();
    this.timers[1] = setTimeout(postLoop, 600);
    if (this.local) {
      addEventListener('storage', (e) => {
        if (e.key === this.be.k) {
          this.refreshState();
          this.refreshPosts();
        }
      });
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        this.refreshState();
        if (this.wantPosts()) this.refreshPosts();
      }
    });
  }
  kick() {
    if (this.wantPosts() && this.status !== 'missing') this.refreshPosts(this.lastId === 0);
  }
}

// 이미지 줄이기: 긴 변을 CONFIG.imageMax 로 맞춘 JPEG Blob
export async function shrinkImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('그림 파일을 읽지 못했습니다'));
      i.src = url;
    });
    const s = Math.min(1, CONFIG.imageMax / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s);
    c.height = Math.round(img.naturalHeight * s);
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob(res, 'image/jpeg', CONFIG.imageQuality));
  } finally {
    URL.revokeObjectURL(url);
  }
}
