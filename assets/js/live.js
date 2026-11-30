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

function authError() {
  const e = new Error('진행자 로그인이 만료되었습니다. ⚙ → 진행자 로그인으로 다시 로그인한 뒤 한 번 더 눌러 주세요.');
  e.code = 'AUTH';
  return e;
}

// 저장소 주소 → {bucket, path} (이 프로젝트의 참여 저장소일 때만)
export function storagePath(url) {
  const m = String(url || '').match(/\/storage\/v1\/object\/public\/(live-uploads|live-files)\/([^?#]+)/);
  return m ? { bucket: m[1], path: decodeURIComponent(m[2]) } : null;
}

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
  // 로그인 만료(보통 1시간) 전에 자동으로 새 토큰을 받습니다. force=true 면 무조건 새로 받음.
  async token(force) {
    const a = this.auth();
    if (!a) return null;
    if ((force || (a.expires_at && a.expires_at * 1000 - Date.now() < 90e3)) && a.refresh_token) {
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
  async req(path, { method = 'GET', body, prefer, auth, retried } = {}) {
    const t = auth ? await this.token(retried) : null;
    if (auth && !t) throw authError();
    const headers = { apikey: this.key, Authorization: 'Bearer ' + (t || this.key), 'Content-Type': 'application/json' };
    if (prefer) headers.Prefer = prefer;
    const res = await fetch(`${this.url}/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let j = null;
    try {
      j = text ? JSON.parse(text) : null;
    } catch {}
    if (res.status === 401 && auth) {
      // 토큰이 만료됐으면 한 번 새로 받아 다시 시도, 그래도 안 되면 다시 로그인 요청
      if (!retried) return this.req(path, { method, body, prefer, auth, retried: true });
      this.setAuth(null);
      throw authError();
    }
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
  // 서버 시각(ms). supabase/live-3.sql 의 ptw_now() 함수가 필요합니다.
  async serverNow() {
    const v = await this.req('rpc/ptw_now', { method: 'POST', body: {} });
    return Number(v);
  }
  // ── 정리 도구(진행자 전용) ──
  async findPosts(filter) {
    return this.req(`live_posts?${filter}&select=id,lesson,run,img,link&limit=5000`);
  }
  async deletePosts(filter) {
    return this.req(`live_posts?${filter}&select=id,img,link`, { method: 'DELETE', prefer: 'return=representation', auth: true });
  }
  async deleteStates(filter) {
    await this.req(`live_state?${filter}`, { method: 'DELETE', prefer: 'return=minimal', auth: true });
  }
  async storageDelete(bucket, paths) {
    if (!paths.length) return 0;
    const t = await this.token();
    if (!t) throw authError();
    let n = 0;
    for (let i = 0; i < paths.length; i += 100) {
      const res = await fetch(`${this.url}/storage/v1/object/${bucket}`, {
        method: 'DELETE',
        headers: { apikey: this.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: paths.slice(i, i + 100) }),
      });
      if (res.status === 401) throw authError();
      const j = await res.json().catch(() => []);
      n += Array.isArray(j) ? j.length : 0;
    }
    return n;
  }
  async storageList(bucket, prefix) {
    const t = await this.token();
    const res = await fetch(`${this.url}/storage/v1/object/list/${bucket}`, {
      method: 'POST',
      headers: { apikey: this.key, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 1000, offset: 0 }),
    });
    if (!res.ok) return [];
    return (await res.json()) || [];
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
  async serverNow() {
    return Date.now() + (Number(sessionStorage.getItem('ptw2_skew')) || 0);
  }
  // 로컬 시험 모드는 이 수업 하나만 다룹니다(filter 의 run 조건만 해석).
  matchRun(filter, p) {
    const eq = filter.match(/run=eq\.([^&]+)/);
    const neq = filter.match(/run=neq\.([^&]+)/);
    if (eq) return p.run === decodeURIComponent(eq[1]);
    if (neq) return p.run !== decodeURIComponent(neq[1]);
    return !/lesson=like/.test(filter);
  }
  async findPosts(filter) {
    return this.db().posts.filter((p) => this.matchRun(filter, p));
  }
  async deletePosts(filter) {
    const d = this.db();
    const gone = d.posts.filter((p) => this.matchRun(filter, p));
    d.posts = d.posts.filter((p) => !this.matchRun(filter, p));
    this.write(d);
    return gone;
  }
  async deleteStates() {}
  async storageDelete() {}
  async storageList() {
    return [];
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
    this.offset = 0; // 서버 시각 - 이 기기 시각(ms)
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

  // 기기 시계 보정: 서버 시각을 한 번 받아 차이를 기억합니다(실패하면 0).
  async syncClock() {
    try {
      const t0 = Date.now();
      const srv = await this.be.serverNow();
      const t1 = Date.now();
      if (Number.isFinite(srv) && srv > 0) this.offset = Math.round(srv - (t0 + t1) / 2);
    } catch {
      this.offset = 0;
    }
    this.emit('clock', this.offset);
  }
  now() {
    return Date.now() + this.offset;
  }

  // ── 정리 도구 ──
  cleanupFilter(scope) {
    const L = encodeURIComponent(this.lesson);
    const R = encodeURIComponent(this.run);
    if (scope === 'run') return `lesson=eq.${L}&run=eq.${R}`;
    if (scope === 'old') return `lesson=eq.${L}&run=neq.${R}`;
    if (scope === 'test') return 'lesson=like.zz-*';
    throw new Error('알 수 없는 정리 범위');
  }
  async cleanupCount(scope) {
    const rows = await this.be.findPosts(this.cleanupFilter(scope));
    return { posts: rows.length, files: rows.filter((r) => storagePath(r.img) || storagePath(r.link)).length };
  }
  async cleanup(scope) {
    const rows = (await this.be.deletePosts(this.cleanupFilter(scope))) || [];
    const byBucket = {};
    rows.forEach((r) =>
      [r.img, r.link].forEach((u) => {
        const sp = storagePath(u);
        if (sp) (byBucket[sp.bucket] = byBucket[sp.bucket] || []).push(sp.path);
      })
    );
    let files = 0;
    for (const [bucket, paths] of Object.entries(byBucket)) {
      await this.be.storageDelete(bucket, paths);
      files += paths.length;
    }
    // 정말 지워졌는지 다시 세어 봄(권한 문제로 조용히 0건이 지워지는 경우를 잡기 위해)
    const left = (await this.be.findPosts(this.cleanupFilter(scope))).length;
    if (left > 0) {
      const e = new Error(`${left}개를 지우지 못했습니다. ⚙ → 진행자 로그아웃 후 다시 로그인하고 한 번 더 눌러 주세요.`);
      e.code = 'AUTH';
      throw e;
    }
    if (scope === 'test') {
      // 시험용 수업(zz-로 시작)의 남은 파일과 진행 상태까지 지움
      for (const bucket of [CONFIG.uploadBucket, CONFIG.fileBucket]) {
        const folders = (await this.be.storageList(bucket, '')).filter((f) => /^zz-/.test(f.name));
        for (const f of folders) {
          const items = await this.be.storageList(bucket, f.name + '/');
          const paths = items.filter((x) => x.name && x.id).map((x) => `${f.name}/${x.name}`);
          if (paths.length) files += (await this.be.storageDelete(bucket, paths)) || 0;
        }
      }
      await this.be.deleteStates('lesson=like.zz-*');
    }
    this.posts.clear();
    this.lastId = 0;
    this.emit('posts', { reset: true });
    await this.refreshPosts(true);
    // 상태를 한 번 건드려 연수생 화면이 바로 새로 읽게 함
    if (scope !== 'test') await this.setState({}).catch(() => {});
    return { posts: rows.length, files };
  }

  async refreshState() {
    try {
      const s = await this.be.getState();
      const prevRun = this.run;
      const prevUpdated = this.state && this.state.updated_at;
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
      if (changed) {
        this.emit('state', s);
        // 진행자가 무언가 바꿨으면(정리·삭제 포함) 글 목록도 바로 맞춰 봄
        if (prevUpdated && s && s.updated_at !== prevUpdated && this.wantPosts()) this.refreshPosts(true);
      }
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
    const s = await this.be.putState({ run: this.run, ...patch }).catch((e) => {
      if (e.code === 'AUTH') this.emit('host', this.isHost);
      throw e;
    });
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
    this.syncClock();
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
