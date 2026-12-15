// 수업 페이지 컨트롤러: 불러오기 → 그리기 → 보기 방식/목차/진행률 → 실시간(따라가기·잠금·공지·스포트라이트) → 진행자 도구
import { parseLesson } from './parse.js';
import { el, toast, mdInto, copyText, ask } from './md.js';
import { renderBlock, renderCard, STICKERS, STEP_COLORS, LIVE_TYPES, showPost, qrSvg, stickers } from './blocks.js';
import { prefs, applyPrefs } from './prefs.js';
import { Live } from './live.js';
import { Follow } from './follow.js';
import { findByCode, grantPass, hasPass } from './gate.js';
import { CONFIG } from './config.js';

applyPrefs();
const params = new URLSearchParams(location.search);
const root = document.documentElement;
const app = document.getElementById('app');

const S = {
  slug: '',
  base: '',
  lesson: null,
  live: null,
  cur: 0, // 현재 단계 index(한 장씩 보기 기준)
  stepEls: [],
  liveRegs: [],
  visibleLive: new Set(),
  followOn: prefs.get('follow', true),
  hostStepAt: Date.now(),
  lastFollowStep: null,
  spot: null,
};

boot().catch((e) => {
  console.error(e);
  app.replaceChildren(errorBox(e.message));
});

async function boot() {
  let slug = params.get('l');
  const code = params.get('c');
  const idx = await fetchJson('lessons/index.json').catch(() => []);
  if (!slug && code) {
    const hit = await findByCode(idx, code);
    if (!hit) throw new Error(`'${code}' 에 맞는 강의를 찾지 못했습니다.`);
    slug = hit.slug;
    grantPass(slug);
  }
  if (!slug || !/^[\w-]+$/.test(slug)) throw new Error('강의 주소가 올바르지 않습니다.');
  // 비공개 강의: 이 탭에서 강의 이름을 입력했거나, 진행자로 로그인했거나, 리모컨(로그인 화면부터 보임)일 때만 엶
  const entry = idx.find((x) => x.slug === slug);
  S.listed = !entry || !!entry.listed;
  const hostSession = !!(sessionStorage.getItem('ptw2_auth') || sessionStorage.getItem('ptw2_auth:local'));
  if (!S.listed && !hasPass(slug) && !hostSession && !params.has('remote')) await codeGate(idx, slug);
  S.slug = slug;
  S.base = `lessons/${slug}/`;
  root.dataset.base = S.base;
  const res = await fetch(S.base + 'lesson.md', { cache: 'no-cache' });
  if (!res.ok) throw new Error('강의 파일을 찾지 못했습니다.');
  S.lesson = parseLesson(await res.text());
  document.title = `${S.lesson.meta.title || slug} · ${CONFIG.siteName}`;
  prefs.set('visited', [slug, ...prefs.get('visited', []).filter((x) => x !== slug)].slice(0, 12));
  if (S.lesson.meta.description) document.querySelector('meta[name=description]')?.setAttribute('content', S.lesson.meta.description);

  const hasLive = S.lesson.steps.some((s) => s.lock || s.blocks.some((b) => LIVE_TYPES.has(b.type))) || S.lesson.meta.live === 'true' || params.has('host');
  S.live = new Live(slug, { local: params.has('local') });
  S.live.wantPosts = () => S.visibleLive.size > 0;
  S.follow = new Follow({
    slug,
    onStep: (stepId, fromView) => {
      const i = S.lesson.steps.findIndex((s) => s.id === stepId);
      if (i < 0 || i === S.cur) return;
      if (root.dataset.mode === 'slide') go(i, { noPush: true });
      else if (!fromView) go(i, { scroll: true, noPush: true });
    },
    onKick: () => S.live.refreshState(),
    // 휴대폰 리모컨에서 단계를 넘기면 발표 화면(이 페이지)도 그 단계로
    onRemote: (stepId) => {
      const i = S.lesson.steps.findIndex((s) => s.id === stepId);
      if (i >= 0 && !S.remote) go(i, { scroll: true, noPush: true });
    },
    onPause: () => {
      S.followOn = false;
      renderTop();
      toast('직접 움직여서 따라가기를 잠시 껐습니다. 위쪽 [따라가기] 단추로 다시 켤 수 있어요.');
    },
    onCount: (n, people) => {
      S.viewers = n;
      S.people = people;
      const v = document.querySelector('.hostbar .viewers');
      if (v) v.textContent = `${n}명`;
      const box = document.querySelector('.host-panel .progress-box, .rm-progress');
      if (box) box.replaceChildren(...progressRows());
      const rv = document.querySelector('.rm-viewers');
      if (rv) rv.textContent = `접속 ${n}명`;
    },
  });
  S.remote = params.has('remote');
  if (S.remote) return bootRemote();

  root.dataset.mode = params.has('present') ? 'slide' : prefs.get('mode', 'scroll');
  if (params.has('present')) root.dataset.present = '';

  render();
  if (hasLive || S.live.isHost) {
    S.live.on('state', onState);
    S.live.on('clock', () => renderTimer(state() && !state().ended ? state().timer : null, true));
    let helpN = 0;
    S.live.on('posts', () => {
      S.liveRegs.forEach((r) => r.render());
      const n = S.live.postsFor('_help').length;
      if (isHost() && n !== helpN) {
        if (n > helpN) toast(`🙋 도움 요청이 ${n}건 있습니다`);
        helpN = n;
        renderHostBar();
      }
    });
    S.live.on('status', () => {
      S.liveRegs.forEach((r) => r.render());
      renderTop();
    });
    S.live.on('host', () => {
      renderAll();
      syncFollow();
    });
    S.live.start();
  } else {
    S.live.status = 'missing';
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

// 강의 이름 입력 화면. 맞는 이름을 넣으면 이 탭에서 강의가 열립니다.
function codeGate(idx, slug) {
  return new Promise((resolve) => {
    const input = el('input', { type: 'text', placeholder: '강의 이름', 'aria-label': '강의 이름', autocomplete: 'off', enterkeyhint: 'go' });
    const err = el('div', { class: 'enter-err', role: 'alert' });
    const form = el('form', { class: 'enter' }, input, el('button', { class: 'btn primary', type: 'submit', text: '들어가기' }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!input.value.trim()) return (err.textContent = '강의 이름을 입력해 주세요.');
      const hit = await findByCode(idx, input.value);
      if (!hit || hit.slug !== slug) return (err.textContent = '강의 이름이 맞지 않습니다.');
      grantPass(slug);
      app.replaceChildren(el('div', { class: 'loading', text: '불러오는 중…' }));
      resolve();
    });
    app.replaceChildren(
      el('section', { class: 'hero home-hero', style: 'min-height:100vh' }, stickers(9, 3), el('div', { class: 'wrap' }, el('div', { class: 'eyebrow', text: '비공개 강의' }), el('h1', { text: '강의 이름을 입력해 주세요' }), el('p', { class: 'lead', text: '연수에서 안내받은 강의 이름을 입력하면 수업 페이지가 열립니다.' }), form, err, el('p', { style: 'margin-top:28px' }, el('a', { href: './', style: 'color:#fff;text-decoration:underline', text: '← 처음 화면으로' }))))
    );
    setTimeout(() => input.focus(), 50);
  });
}

async function fetchJson(u) {
  const r = await fetch(u, { cache: 'no-cache' });
  if (!r.ok) throw new Error(u + ' 를 불러오지 못했습니다');
  return r.json();
}

function errorBox(msg) {
  return el('div', { class: 'wrap err-box' }, el('div', { class: 'panel' }, el('h2', { text: '페이지를 열 수 없습니다', style: 'font-size:22px;margin-bottom:8px' }), el('p', { class: 'muted', text: msg }), el('a', { class: 'btn primary', href: './', text: '처음 화면으로' })));
}

const isHost = () => !!(S.live && S.live.isHost);
const state = () => (S.live && S.live.state) || null;
const isLiveRun = () => !!(state() && !state().ended && S.live.status === 'ok');

function isLocked(step) {
  if (!step.lock || isHost()) return false;
  const st = state();
  if (!st || st.ended || S.live.status !== 'ok') return false;
  return !(st.unlocked || []).includes(step.id);
}

// ── 그리기 ─────────────────────────────────────────
function render() {
  app.replaceChildren();
  S.top = el('header', { class: 'top' });
  S.noticeEl = el('div', { class: 'notice', hidden: true });
  app.append(S.top, S.noticeEl);
  S.toc = el('nav', { class: 'toc', 'aria-label': '목차' });
  S.main = el('main', { class: 'content', id: 'main' });
  const shell = el('div', { class: 'shell has-toc' }, S.toc, S.main);
  app.append(heroEl(), shell);
  S.pager = el('div', { class: 'pager' });
  S.fab = el('div', { class: 'fab' });
  app.append(S.pager, S.fab);
  renderAll();
  const hashId = location.hash.slice(1);
  const idx = S.lesson.steps.findIndex((s) => s.id === hashId);
  if (idx >= 0) go(idx, { scroll: true, noPush: true });
  else updateMode();
  setupObservers();
  setupKeys();
}

function renderAll() {
  renderTop();
  renderSteps();
  renderToc();
  updateMode();
  renderFab();
  renderNotice();
  renderHostBar();
  setupObservers();
}

function heroEl() {
  const m = S.lesson.meta;
  const total = S.lesson.steps.reduce((a, s) => a + s.min, 0);
  const chips = [m.date, m.place, m.duration || (total ? `${total}분 · ${S.lesson.steps.length}단계` : ''), m.audience, m.prepare].filter(Boolean);
  const hero = el('section', { class: 'hero' }, stickers(7));
  const start = el('button', { class: 'btn primary', type: 'button', text: '시작하기' });
  start.addEventListener('click', () => go(0, { scroll: true }));
  const present = el('a', { class: 'btn', href: `?l=${S.slug}&present${params.has('local') ? '&local' : ''}${params.has('host') ? '&host' : ''}`, text: '발표 모드로 열기' });
  hero.appendChild(
    el(
      'div',
      { class: 'wrap' },
      m.eyebrow ? el('div', { class: 'eyebrow', text: m.eyebrow }) : null,
      el('h1', { text: m.title || S.slug }),
      m.subtitle ? el('p', { class: 'lead', text: m.subtitle }) : null,
      chips.length ? el('div', { class: 'chips' }, chips.map((c) => el('span', { class: 'chip', text: c }))) : null,
      el('div', { class: 'cta' }, start, present)
    )
  );
  const intro = el('div', { class: 'wrap intro' });
  // 단계 목록은 왼쪽 목차(좁은 화면은 ☰)에 있으므로 위쪽 단계 카드 묶음은 두지 않습니다.
  if (S.lesson.intro.length) S.lesson.intro.forEach((b) => intro.appendChild(renderBlock(b, ctxFor(null))));
  return el('div', {}, hero, intro);
}

function ctxFor(step) {
  return {
    slug: S.slug,
    base: S.base,
    live: S.live,
    step,
    ai: String(S.lesson.meta.ai || '').split(/[\s,]+/).filter(Boolean),
    isHost,
    shareUrl,
    onFav: () => {},
    spotlight: (p) => S.live.setState({ spotlight: { id: p.id, name: p.name, title: p.title || '', body: p.body || '', link: p.link || '', img: p.img || '' } }).catch((e) => toast(e.message, true)),
    registerLive: (node, blockId, render) => S.liveRegs.push({ node, blockId, render }),
  };
}

function shareUrl() {
  // 비공개 강의는 첫 화면 주소를 줍니다(강의 이름을 입력해야 들어옴).
  if (!S.listed) return `${location.origin}${location.pathname.replace(/lesson\.html$/, '')}`;
  return `${location.origin}${location.pathname}?l=${S.slug}`;
}

function renderSteps() {
  S.liveRegs = [];
  S.visibleLive.clear();
  S.main.replaceChildren();
  S.stepEls = [];
  let part = null;
  S.lesson.steps.forEach((step, i) => {
    if (step.part && step.part !== part) {
      part = step.part;
      S.main.appendChild(el('div', { class: 'wrap part-sep', 'data-part-of': step.id }, el('div', { class: 'eyebrow', text: 'PART' }), el('h2', { text: part })));
    }
    const sec = el('section', { class: 'step wrap', id: step.id, 'data-i': i, 'aria-labelledby': step.id + '-h' });
    const color = STEP_COLORS[i % STEP_COLORS.length];
    const meta = el('div', { class: 'step-meta' });
    if (step.min) {
      if (isHost()) {
        const pill = el('button', { class: 'pill plain pill-btn', type: 'button', title: `${step.min}분 활동 타이머 시작`, text: `⏱ ${step.min}분` });
        pill.addEventListener('click', async () => {
          if (state() && state().timer && timerLeft(state().timer) > 0 && !(await ask('진행 중인 타이머를 새로 시작할까요?', { ok: '새로 시작' }))) return;
          setTimer(step.min * 60, step.title);
        });
        meta.appendChild(pill);
      } else meta.appendChild(el('span', { class: 'pill plain', text: `${step.min}분` }));
    }
    if (step.lock) meta.appendChild(el('span', { class: 'pill ' + (isLocked(step) ? 'warn' : 'plain'), text: isLocked(step) ? '잠김' : isHost() ? (state() && (state().unlocked || []).includes(step.id) ? '열림' : '잠금 단계') : '열림' }));
    sec.appendChild(el('div', { class: 'step-head' }, el('div', { class: 'step-num', style: `background:${color}`, text: step.icon || String(i + 1) }), el('div', {}, el('div', { class: 'eyebrow', text: `${i + 1}단계` }), el('h2', { id: step.id + '-h', text: step.title }), meta)));
    if (isLocked(step)) {
      sec.appendChild(el('div', { class: 'locked-box' }, el('div', { class: 'big', text: '🔒' }), el('div', { text: step.attrs.lockmsg || '이 단계는 진행자가 열면 보입니다.' })));
    } else {
      const ctx = ctxFor(step);
      let grid = null;
      let group = null;
      step.blocks.forEach((b, bi) => {
        if (b.type === 'card') {
          if (!grid) {
            grid = el('div', { class: 'cards' + (step.attrs.cols === '1' ? ' cols-1' : '') });
            sec.appendChild(grid);
            group = null;
          }
          const g = b.attrs.group || '';
          if (g && g !== group) grid.appendChild(el('div', { class: 'group-label', style: `--dot:${STICKERS[hash(g) % STICKERS.length]}`, text: g }));
          group = g;
          grid.appendChild(renderCard(b, ctx));
        } else {
          grid = null;
          sec.appendChild(renderBlock(b, ctx));
        }
      });
    }
    S.main.appendChild(sec);
    S.stepEls.push(sec);
  });
  S.main.appendChild(el('div', { class: 'wrap', style: 'padding-top:40px' }, el('p', { class: 'small faint', html: `${esc(S.lesson.meta.author || '')} · <a href="./">다른 강의 보기</a>` })));
}

function hash(s) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}
function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

function tocList() {
  const ul = el('ul', { class: 'toc-list' });
  const seen = prefs.seen(S.slug);
  let part = null;
  S.lesson.steps.forEach((s, i) => {
    if (s.part && s.part !== part) {
      part = s.part;
      ul.appendChild(el('li', { class: 'toc-part', text: part }));
    }
    const li = el('li', { class: 'toc-item' + (seen[s.id] ? ' seen' : '') + (isLocked(s) ? ' locked' : '') + (i === S.cur ? ' active' : ''), 'data-i': i });
    const a = el('a', { href: '#' + s.id }, el('span', { class: 'n', text: String(i + 1) }), el('span', { class: 't', text: s.title }), el('span', { class: 'mark', text: isLocked(s) ? '🔒' : seen[s.id] ? '✓' : s.min ? `${s.min}′` : '' }));
    a.addEventListener('click', (e) => {
      e.preventDefault();
      go(i, { scroll: true });
      document.querySelector('.drawer')?.remove();
    });
    li.appendChild(a);
    ul.appendChild(li);
  });
  return ul;
}

function renderToc() {
  const seen = prefs.seen(S.slug);
  const n = S.lesson.steps.filter((s) => seen[s.id]).length;
  S.toc.replaceChildren(el('div', { class: 'eyebrow', style: 'padding:0 10px 8px', text: `목차 · ${n}/${S.lesson.steps.length} 봄` }), tocList());
  const bar = S.top.querySelector('.progress-bar');
  if (bar) bar.style.width = `${(n / Math.max(1, S.lesson.steps.length)) * 100}%`;
}

function renderTop() {
  const mode = root.dataset.mode;
  const seg = el('div', { class: 'seg hide-sm', role: 'group', 'aria-label': '보기 방식' });
  [
    ['scroll', '이어서 보기'],
    ['slide', '한 장씩 보기'],
  ].forEach(([k, t]) => {
    const b = el('button', { type: 'button', class: mode === k ? 'on' : '', text: t, 'aria-pressed': String(mode === k) });
    b.addEventListener('click', () => setMode(k));
    seg.appendChild(b);
  });
  const actions = el('div', { class: 'top-actions' });
  const st = state();
  if (S.live && S.live.status === 'ok' && st && st.follow && !isHost()) {
    const chip = el('button', { class: 'follow-chip' + (S.followOn ? ' on' : ''), type: 'button', title: '진행자 화면 따라가기' }, el('span', { class: 'dot' }), S.followOn ? '따라가기 켬' : '따라가기 끔');
    chip.addEventListener('click', () => {
      S.followOn = !S.followOn;
      prefs.set('follow', S.followOn);
      S.follow.setFollowing(S.followOn);
      if (S.followOn) followTo(st.step, true);
      renderTop();
    });
    actions.appendChild(chip);
  }
  actions.appendChild(seg);
  const presentBtn = el('button', { class: 'icon-btn hide-sm' + ('present' in root.dataset ? ' on' : ''), type: 'button', title: '발표 모드 (P)', 'aria-label': '발표 모드', text: '⛶' });
  presentBtn.addEventListener('click', togglePresent);
  const tocBtn = el('button', { class: 'icon-btn toc-btn', type: 'button', title: '목차', 'aria-label': '목차', text: '☰' });
  tocBtn.addEventListener('click', openDrawer);
  const menuBtn = el('button', { class: 'icon-btn', type: 'button', title: '설정', 'aria-label': '설정', 'aria-haspopup': 'true', text: '⚙' });
  menuBtn.addEventListener('click', toggleMenu);
  actions.append(presentBtn, tocBtn, menuBtn);
  S.top.replaceChildren(
    el('div', { class: 'top-in' }, el('a', { class: 'brand', href: './', title: '처음 화면' }, el('span', { class: 'brand-mark', text: 'AI' }), el('span', { class: 'name hide-sm', text: CONFIG.siteName })), el('div', { class: 'top-title', text: S.lesson.meta.short || S.lesson.meta.title || '' }), actions),
    el('div', { class: 'progress-bar' })
  );
  renderToc();
}

function openDrawer() {
  const d = el('div', { class: 'drawer' }, el('div', { class: 'drawer-in' }, el('div', { class: 'drawer-head' }, el('span', { text: '목차' }), closeX(() => d.remove())), tocList()));
  d.addEventListener('click', (e) => e.target === d && d.remove());
  document.body.appendChild(d);
}
function closeX(fn) {
  const b = el('button', { class: 'icon-btn', type: 'button', 'aria-label': '닫기', text: '✕' });
  b.addEventListener('click', fn);
  return b;
}

function toggleMenu() {
  const old = document.querySelector('.menu');
  if (old) return old.remove();
  const menu = el('div', { class: 'menu', role: 'menu' });
  const themeSeg = segOf(
    [
      ['auto', '자동'],
      ['light', '밝게'],
      ['dark', '어둡게'],
    ],
    prefs.get('theme', 'auto'),
    (v) => {
      prefs.set('theme', v);
      applyPrefs();
    }
  );
  const sizeSeg = segOf(
    [
      ['s', '작게'],
      ['m', '보통'],
      ['l', '크게'],
      ['xl', '아주 크게'],
    ],
    prefs.get('size', 'm'),
    (v) => {
      prefs.set('size', v);
      applyPrefs();
    }
  );
  const modeSeg = segOf(
    [
      ['scroll', '이어서'],
      ['slide', '한 장씩'],
    ],
    root.dataset.mode,
    (v) => setMode(v)
  );
  const link = (t, fn) => {
    const b = el('button', { class: 'mlink', type: 'button', text: t });
    b.addEventListener('click', () => {
      menu.remove();
      fn();
    });
    return b;
  };
  const items = [
    el('div', { class: 'mrow' }, el('span', { text: '화면' }), themeSeg),
    el('div', { class: 'mrow' }, el('span', { text: '글자' }), sizeSeg),
    el('div', { class: 'mrow' }, el('span', { text: '보기' }), modeSeg),
    el('hr'),
    link('★ 즐겨찾기 모아 보기', showFavs),
    link('▣ 입장 QR 보기', showQr),
    link('⎙ 인쇄 · PDF로 저장', () => {
      const prev = root.dataset.mode;
      root.dataset.mode = 'scroll';
      setTimeout(() => {
        print();
        root.dataset.mode = prev;
      }, 50);
    }),
    link('↺ 내 화면 초기화', async () => {
      if (!(await ask('이 기기에 남은 이 강의의 진행률·체크 표시·체험 도구 기록을 지웁니다.\n올린 참여 글은 그대로 남습니다.', { ok: '초기화' }))) return;
      prefs.resetLesson(S.slug);
      location.reload();
    }),
    isHost() ? link('⟲ 강의 전체 리셋 (진행자)', hostReset) : null,
    el('hr'),
    isHost() ? link('진행자 로그아웃', () => (S.live.logout(), toast('로그아웃했습니다'))) : link('진행자 로그인', hostLogin),
  ];
  menu.append(...items.filter(Boolean));
  document.body.appendChild(menu);
  setTimeout(() => document.addEventListener('click', function off(e) {
    if (!menu.contains(e.target)) {
      menu.remove();
      document.removeEventListener('click', off);
    }
  }), 0);
}
function segOf(items, cur, onPick) {
  const seg = el('div', { class: 'seg' });
  items.forEach(([k, t]) => {
    const b = el('button', { type: 'button', class: k === cur ? 'on' : '', text: t });
    b.addEventListener('click', () => {
      [...seg.children].forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      onPick(k);
    });
    seg.appendChild(b);
  });
  return seg;
}

function modal(title, body, acts = []) {
  const back = el('div', { class: 'modal-back' });
  const m = el('div', { class: 'modal', role: 'dialog', 'aria-label': title }, el('h3', { text: title }), body, el('div', { class: 'acts' }, ...acts));
  back.appendChild(m);
  back.addEventListener('click', (e) => e.target === back && back.remove());
  document.body.appendChild(back);
  return back;
}

function showFavs() {
  const favs = prefs.favs();
  const list = el('div', { class: 'search-results' });
  if (!favs.length) list.appendChild(el('p', { class: 'muted', text: '카드의 ☆ 를 누르면 여기에 모입니다.' }));
  favs.forEach((f) => list.appendChild(el('a', { class: 'sr', href: `lesson.html?l=${f.lesson}#${f.step || ''}` }, el('div', { class: 'where', text: f.lesson }), el('div', { class: 'ttl', text: f.title || '(제목 없음)' }))));
  const close = el('button', { class: 'btn', type: 'button', text: '닫기' });
  const m = modal('즐겨찾기', list, [close]);
  close.addEventListener('click', () => m.remove());
}

function showQr() {
  const url = shareUrl();
  const close = el('button', { class: 'btn', type: 'button', text: '닫기' });
  const codeNote = !S.listed && S.lesson.meta.code ? el('p', { style: 'margin:0;font-size:18px' }, '찍고 나서 강의 이름 ', el('b', { text: S.lesson.meta.code }), ' 을(를) 입력하세요') : null;
  const m = modal('입장 QR', el('div', { class: 'qr-box', style: 'flex-direction:column;align-items:flex-start' }, qrSvg(url, 6), el('div', { class: 'url', text: url }), codeNote), [close]);
  m.querySelector('.qr svg')?.setAttribute('style', 'width:260px;height:260px');
  close.addEventListener('click', () => m.remove());
}

function hostLogin() {
  const pw = el('input', { type: 'password', placeholder: '관리자 비밀번호', autocomplete: 'current-password' });
  const form = el('form', {}, el('p', { class: 'small muted', text: '진행자로 로그인하면 따라가기, 단계 열기, 공지, 참여 관리를 쓸 수 있습니다.' }), pw);
  const ok = el('button', { class: 'btn primary', type: 'submit', text: '로그인' });
  const cancel = el('button', { class: 'btn', type: 'button', text: '취소' });
  const m = modal('진행자 로그인', form, [cancel, ok]);
  ok.setAttribute('form', 'hostform');
  form.id = 'hostform';
  cancel.addEventListener('click', () => m.remove());
  const submit = async (e) => {
    e.preventDefault();
    try {
      ok.disabled = true;
      await S.live.login(pw.value);
      m.remove();
      toast('진행자로 로그인했습니다');
      if (S.live.status === 'init' || !S.live.timers.length) S.live.start();
    } catch (err) {
      toast(err.message, true);
    } finally {
      ok.disabled = false;
    }
  };
  form.addEventListener('submit', submit);
  ok.addEventListener('click', submit);
  setTimeout(() => pw.focus(), 30);
}

// ── 보기 방식 · 이동 ──────────────────────────────────
function setMode(m) {
  root.dataset.mode = m;
  if (!('present' in root.dataset)) prefs.set('mode', m);
  renderTop();
  updateMode();
  if (m === 'scroll') S.stepEls[S.cur]?.scrollIntoView({ block: 'start' });
}
function togglePresent() {
  if ('present' in root.dataset) {
    delete root.dataset.present;
    root.dataset.mode = prefs.get('mode', 'scroll');
    document.fullscreenElement && document.exitFullscreen?.();
  } else {
    root.dataset.present = '';
    root.dataset.mode = 'slide';
    document.documentElement.requestFullscreen?.().catch(() => {});
  }
  renderTop();
  updateMode();
}

function updateMode() {
  const slide = root.dataset.mode === 'slide';
  S.stepEls.forEach((s, i) => s.classList.toggle('current', i === S.cur));
  document.querySelectorAll('.part-sep').forEach((p) => p.classList.toggle('current', slide && p.dataset.partOf === S.lesson.steps[S.cur]?.id));
  const hero = app.querySelector('.hero')?.parentElement;
  if (hero) hero.hidden = slide && S.cur > 0;
  S.pager.hidden = !slide;
  if (slide) {
    const prev = el('button', { class: 'btn ghost', type: 'button', text: '← 이전', disabled: S.cur === 0 });
    const next = el('button', { class: 'btn primary', type: 'button', text: '다음 →', disabled: S.cur >= S.stepEls.length - 1 });
    prev.addEventListener('click', () => go(S.cur - 1));
    next.addEventListener('click', () => go(S.cur + 1));
    S.pager.replaceChildren(prev, el('span', { class: 'pos', text: `${S.cur + 1} / ${S.stepEls.length}` }), next);
    markSeen(S.cur);
  }
  [...document.querySelectorAll('.toc-item')].forEach((li) => li.classList.toggle('active', +li.dataset.i === S.cur));
  refreshVisibleLive();
}

function go(i, { scroll, noPush } = {}) {
  if (i < 0 || i >= S.stepEls.length) return;
  S.cur = i;
  const step = S.lesson.steps[i];
  history.replaceState(null, '', `${location.search}#${step.id}`);
  if (root.dataset.mode === 'slide') {
    updateMode();
    if (i === 0) window.scrollTo(0, 0);
    else S.stepEls[i].scrollIntoView({ block: 'start' });
  } else {
    updateMode();
    if (scroll) S.stepEls[i].scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  if (isHost() && !noPush && state() && state().follow && state().step !== step.id) pushStep(step.id);
  if (isHost() && S.follow && S.follow.role === 'host') S.follow.hostStep(step.id);
}

function reportStep() {
  if (S.follow && S.follow.role === 'part') S.follow.setPresence({ step: S.lesson.steps[S.cur]?.id || '', name: prefs.get('name', '') });
}
function markSeen(i) {
  reportStep();
  const s = S.lesson.steps[i];
  if (!s || isLocked(s)) return;
  if (!prefs.seen(S.slug)[s.id]) {
    prefs.markSeen(S.slug, s.id);
    renderToc();
  }
}

let stepObs, liveObs;
function setupObservers() {
  stepObs?.disconnect();
  liveObs?.disconnect();
  stepObs = new IntersectionObserver(
    (entries) => {
      if (root.dataset.mode !== 'scroll') return;
      for (const e of entries) {
        if (e.isIntersecting) {
          const i = +e.target.dataset.i;
          S.cur = i;
          [...document.querySelectorAll('.toc-item')].forEach((li) => li.classList.toggle('active', +li.dataset.i === i));
          markSeen(i);
        }
      }
    },
    { rootMargin: '-35% 0px -55% 0px' }
  );
  S.stepEls.forEach((s) => stepObs.observe(s));
  liveObs = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const id = e.target.dataset.block;
        if (e.isIntersecting) S.visibleLive.add(id);
        else S.visibleLive.delete(id);
      }
      if (S.visibleLive.size) S.live?.kick();
    },
    { rootMargin: '200px 0px' }
  );
  S.liveRegs.forEach((r) => liveObs.observe(r.node));
}
function refreshVisibleLive() {
  // 한 장씩 보기에서 숨은 단계의 참여 블록은 폴링 대상에서 뺍니다(IntersectionObserver 가 처리).
  setTimeout(() => S.live?.kick(), 50);
}

function setupKeys() {
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'p' || e.key === 'P') togglePresent();
    if (root.dataset.mode !== 'slide') return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') go(S.cur + 1);
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(S.cur - 1);
  });
}

// ── 실시간 상태 반영 ─────────────────────────────────
let lastUnlocked = '';
let lastEnded = null;
let lastStateStep = null;
// 진행자: 이번 회차 기록을 지우고 상태를 처음으로 돌린 뒤 새 회차를 엽니다.
// 연수생 화면은 회차가 바뀐 것을 보고 각자 진행률·체크·체험 기록을 비우고 새로 엽니다.
async function hostReset() {
  try {
    const n = await S.live.cleanupCount('run');
    const msg = [
      '이 강의를 처음 상태로 리셋합니다.',
      '',
      `· 이번 회차(${S.live.run}) 참여 기록 지우기: 글 ${n.posts}개${n.files ? `, 그림·파일 ${n.files}개` : ''}`,
      '· 따라가기·공지·크게 띄우기·타이머 끄기, 잠금 단계 다시 잠그기, 복습 모드 끄기',
      '· 새 회차 시작 → 연수생 화면의 진행률·체크·체험 기록도 비워짐',
      '',
      '지난 회차 기록은 남습니다. 지운 기록은 되돌릴 수 없으니 필요하면 먼저 [참여 결과 CSV]를 받아 두세요.',
    ].join('\n');
    if (!(await ask(msg, { ok: '전체 리셋', danger: true }))) return;
    S.resetting = true;
    if (n.posts) await S.live.cleanup('run');
    await S.live.setState({ follow: false, notice: '', spotlight: null, timer: null, unlocked: [], ended: false, step: null });
    const run = await S.live.newRun();
    prefs.lastRun(S.slug, run);
    prefs.resetLesson(S.slug);
    toast('강의를 처음 상태로 리셋했습니다');
    setTimeout(() => location.reload(), 900);
  } catch (e) {
    S.resetting = false;
    toast(e.message, true);
  }
}

// 회차가 바뀌면(새 회차·전체 리셋) 이 기기에 남은 이 강의의 진행률·체크·체험 기록을 비웁니다.
function checkRun() {
  if (S.resetting || S.live.status !== 'ok' || !state()) return;
  const prev = prefs.lastRun(S.slug, S.live.run);
  if (prev && prev !== S.live.run && prefs.resetLesson(S.slug)) location.reload();
}

function onState(st) {
  checkRun();
  if (isHost() && st && st.step && st.step !== lastStateStep) {
    const fromElsewhere = lastStateStep !== null && st.step !== S.lesson.steps[S.cur]?.id;
    lastStateStep = st.step;
    if (fromElsewhere) {
      const i = S.lesson.steps.findIndex((s) => s.id === st.step);
      if (i >= 0) go(i, { scroll: true, noPush: true });
    }
  }
  const unl = JSON.stringify((st && st.unlocked) || []);
  const ended = !!(st && st.ended);
  if (unl !== lastUnlocked || ended !== lastEnded) {
    const keep = S.cur;
    lastUnlocked = unl;
    lastEnded = ended;
    renderSteps();
    S.cur = keep;
    renderToc();
    updateMode();
    setupObservers();
  }
  renderTop();
  renderNotice();
  renderFab();
  renderSpot(st && st.spotlight);
  renderTimer(st && !st.ended ? st.timer : null);
  syncFollow();
  renderHostBar();
  if (st && st.follow && S.followOn && !isHost()) followTo(st.step);
  syncFollow();
  S.liveRegs.forEach((r) => r.render());
}

// 진행자가 따라가기를 켜면 실시간 채널(웹소켓)에 연결하고, 끄면 끊습니다.
// 진행 중인 회차가 있으면 실시간 채널에 연결해 '지금 보는 단계'를 알리고(진행 현황),
// 진행자가 [따라가기]를 켰을 때만 커서·스크롤을 주고받습니다.
function syncFollow() {
  const st = state();
  if (S.remote) return isHost() && S.live.status === 'ok' ? S.follow.start('remote') : S.follow.stop();
  const active = !!(st && !st.ended && S.live.status === 'ok');
  if (!active) return S.follow.stop();
  if (!isHost()) S.follow.setPresence({ step: S.lesson.steps[S.cur]?.id || '', name: prefs.get('name', '') });
  S.follow.start(isHost() ? 'host' : 'part');
  S.follow.setEnabled(!!st.follow);
  if (isHost()) S.follow.step = st.step;
  else S.follow.setFollowing(S.followOn);
}

function followTo(stepId, force) {
  if (!stepId || (!force && stepId === S.lastFollowStep)) return;
  S.lastFollowStep = stepId;
  const i = S.lesson.steps.findIndex((s) => s.id === stepId);
  if (i >= 0 && (i !== S.cur || force)) go(i, { scroll: true, noPush: true });
}

function renderNotice() {
  const st = state();
  const msg = st && !st.ended && st.notice;
  S.noticeEl.hidden = !msg;
  if (msg) S.noticeEl.replaceChildren(el('div', { class: 'wrap' }, el('b', { text: '📢 공지' }), el('span', { text: msg })));
  // 공지가 위에 붙어 있으면 이동할 때 그 높이만큼 더 띄워서 내용이 가려지지 않게
  requestAnimationFrame(() => {
    const h = msg ? S.noticeEl.offsetHeight : 0;
    root.style.scrollPaddingTop = `calc(var(--top-h) + ${h + 16}px)`;
    root.style.setProperty('--notice-h', h + 'px');
  });
}

// ── 활동 타이머: 진행자가 맞추면 모든 화면 오른쪽 위에 같은 카운트다운 ──
// timer = { end(서버 시각 ms), total(초), label, paused?(멈췄을 때 남은 초) }
// 시간은 S.live.now()(서버 시계로 보정한 시각)로 세서 기기 시계가 틀려도 같게 보입니다.
const TIMER_HIDE_AFTER = 30000; // 끝난 뒤 이만큼 지나면 상자를 내림
let timerTick = null;
let timerKey = '';
const fmtSec = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const nowMs = () => (S.live ? S.live.now() : Date.now());
function timerLeft(t) {
  if (!t) return 0;
  if (t.paused != null) return Math.max(0, Math.round(t.paused));
  return Math.max(0, Math.round((t.end - nowMs()) / 1000));
}
function renderTimer(t, force) {
  const key = t ? JSON.stringify(t) : '';
  if (key === timerKey && !force) return;
  timerKey = key;
  clearInterval(timerTick);
  let box = document.querySelector('.timer-chip');
  if (!t || !t.end || (t.paused == null && nowMs() - t.end > TIMER_HIDE_AFTER)) {
    box?.remove();
    return;
  }
  if (!box) {
    box = el('div', { class: 'timer-chip', role: 'timer', 'aria-live': 'off' });
    document.body.appendChild(box);
  }
  box.classList.toggle('mini', !!prefs.get('timerMini', false));
  const label = el('div', { class: 'tl', text: (t.paused != null ? '⏸ ' : '') + (t.label || '활동 시간') });
  const num = el('div', { class: 'tn' });
  const bar = el('div', { class: 'tb' }, el('i'));
  const fold = el('button', { class: 'tfold', type: 'button', title: '접기/펴기', 'aria-label': '타이머 접기 또는 펴기', text: '–' });
  fold.addEventListener('click', () => {
    const mini = !box.classList.contains('mini');
    box.classList.toggle('mini', mini);
    fold.textContent = mini ? '+' : '–';
    prefs.set('timerMini', mini);
  });
  fold.textContent = box.classList.contains('mini') ? '+' : '–';
  box.replaceChildren(fold, label, num, bar);
  let alerted = nowMs() - t.end > 3000; // 페이지를 늦게 연 경우 알림 생략
  const tick = () => {
    const left = timerLeft(t);
    num.textContent = left > 0 || t.paused != null ? fmtSec(left) : '시간 종료!';
    bar.firstChild.style.width = `${t.total ? Math.min(100, (left / t.total) * 100) : 0}%`;
    box.classList.toggle('warn', t.paused == null && left > 0 && left <= 10);
    box.classList.toggle('done', t.paused == null && left === 0);
    box.classList.toggle('paused', t.paused != null);
    if (t.paused == null && left === 0) {
      if (!alerted) {
        alerted = true;
        timeUpAlert(t.label);
      }
      if (nowMs() - t.end > TIMER_HIDE_AFTER) {
        clearInterval(timerTick);
        box.remove();
      }
    }
  };
  tick();
  if (t.paused == null) timerTick = setInterval(tick, 250);
}
// 시간 종료: 화면 전체 띠 + 진동 + 소리(소리는 브라우저가 허용할 때만)
function timeUpAlert(label) {
  const band = el('div', { class: 'timeup', role: 'alert' }, el('b', { text: '⏰ 시간 종료' }), label ? el('span', { text: label }) : null);
  document.body.appendChild(band);
  setTimeout(() => band.classList.add('out'), 2600);
  setTimeout(() => band.remove(), 3200);
  try {
    navigator.vibrate && navigator.vibrate([250, 120, 250]);
  } catch {}
  chime();
}
let audioCtx = null;
// 브라우저는 화면을 한 번 누르기 전에는 소리를 막으므로, 첫 터치·클릭 때 소리 장치를 미리 깨워 둡니다.
function unlockAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch {}
}
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => addEventListener(ev, unlockAudio, { once: true, passive: true }));
function chime() {
  try {
    const ac = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
    [880, 660, 880].forEach((f, i) => {
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ac.currentTime + i * 0.25);
      g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + i * 0.25 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + i * 0.25 + 0.22);
      o.connect(g).connect(ac.destination);
      o.start(ac.currentTime + i * 0.25);
      o.stop(ac.currentTime + i * 0.25 + 0.25);
    });
  } catch {}
}
async function putTimer(timer) {
  try {
    await S.live.setState({ timer });
    S.follow?.kick();
  } catch (e) {
    toast(/timer/.test(e.message) ? '타이머가 아직 켜지지 않았습니다 (supabase/live-2.sql 실행 필요)' : e.message, true);
  }
}
function setTimer(sec, label) {
  return putTimer(sec ? { end: nowMs() + sec * 1000, total: sec, label: label || '' } : null);
}
function pauseTimer() {
  const t = state() && state().timer;
  if (!t || t.paused != null) return;
  putTimer({ ...t, paused: timerLeft(t) });
}
function resumeTimer() {
  const t = state() && state().timer;
  if (!t || t.paused == null) return;
  const { paused, ...rest } = t;
  putTimer({ ...rest, end: nowMs() + paused * 1000 });
}
function addMinute() {
  const t = state() && state().timer;
  if (!t) return;
  if (t.paused != null) return putTimer({ ...t, paused: t.paused + 60, total: Math.max(t.total, t.paused + 60) });
  const end = Math.max(nowMs(), t.end) + 60000;
  putTimer({ ...t, end, total: Math.max(t.total, Math.round((end - nowMs()) / 1000)) });
}

function renderSpot(sp) {
  const id = sp ? JSON.stringify(sp) : '';
  if (id === S.spotId) return;
  S.spotId = id;
  S.spot?.close();
  S.spot = null;
  if (!sp) return;
  S.spot = showPost(sp, isHost() ? { hostClose: () => S.live.setState({ spotlight: null }).catch((e) => toast(e.message, true)) } : { onClose: () => (S.spot = null) });
}

function renderFab() {
  const items = [];
  const st = state();
  if (S.live && S.live.status === 'ok' && st && !st.ended && !isHost()) {
    const help = el('button', { class: 'btn', type: 'button', title: '진행자에게 도움 요청', text: '🙋 막혔어요' });
    help.addEventListener('click', askHelp);
    items.push(help);
  }
  const up = el('button', { class: 'btn', type: 'button', 'aria-label': '맨 위로', text: '↑' });
  up.addEventListener('click', () => scrollTo({ top: 0, behavior: 'smooth' }));
  if (root.dataset.mode !== 'slide') items.push(up);
  S.fab.replaceChildren(...items);
}

function askHelp() {
  const name = el('input', { type: 'text', maxlength: 40, placeholder: '이름(별명 가능)', value: prefs.get('name', '') });
  const what = el('input', { type: 'text', maxlength: 200, placeholder: '어디서 막혔는지 짧게(선택)' });
  const ok = el('button', { class: 'btn primary', type: 'button', text: '요청 보내기' });
  const cancel = el('button', { class: 'btn', type: 'button', text: '취소' });
  const step = S.lesson.steps[S.cur];
  const m = modal('도움 요청', el('div', { style: 'display:grid;gap:8px' }, el('p', { class: 'small muted', text: `지금 보고 있는 단계: ${S.cur + 1}. ${step ? step.title : ''}` }), name, what), [cancel, ok]);
  cancel.addEventListener('click', () => m.remove());
  ok.addEventListener('click', async () => {
    const nm = name.value.trim();
    if (!nm) return toast('이름을 적어 주세요', true);
    try {
      ok.disabled = true;
      prefs.set('name', nm);
      await S.live.addPost({ block: '_help', kind: 'help', name: nm, title: step ? `${S.cur + 1}. ${step.title}` : '', body: what.value.trim() });
      m.remove();
      toast('진행자에게 알렸습니다. 잠시만 기다려 주세요!');
    } catch (e) {
      toast(e.message, true);
      ok.disabled = false;
    }
  });
}

// ── 진행자 막대 ────────────────────────────────────
let hostTimer;
function renderHostBar() {
  document.querySelector('.hostbar')?.remove();
  document.body.classList.toggle('has-host', isHost());
  document.querySelectorAll('.host-only').forEach((n) => (n.hidden = !isHost()));
  clearInterval(hostTimer);
  if (!isHost()) {
    document.querySelector('.host-panel')?.remove();
    return;
  }
  const st = state() || {};
  const sel = el('select', { 'aria-label': '보낼 단계' }, S.lesson.steps.map((s, i) => el('option', { value: s.id, text: `${i + 1}. ${s.title}`, selected: st.step === s.id })));
  sel.addEventListener('change', () => {
    const i = S.lesson.steps.findIndex((s) => s.id === sel.value);
    go(i, { scroll: true, noPush: true });
    pushStep(sel.value);
  });
  const follow = el('button', { class: 'btn util' + (st.follow ? ' on' : ''), type: 'button', text: st.follow ? '따라가기 켬' : '따라가기 끔' });
  follow.addEventListener('click', () => hostSet({ follow: !st.follow, step: st.step || S.lesson.steps[S.cur].id }));
  const timer = el('span', { class: 'timer' });
  const tick = () => {
    const step = S.lesson.steps.find((s) => s.id === st.step) || S.lesson.steps[S.cur];
    const sec = Math.floor((Date.now() - S.hostStepAt) / 1000);
    timer.textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}${step && step.min ? ` / ${step.min}분` : ''}`;
    timer.classList.toggle('over', !!(step && step.min && sec > step.min * 60));
  };
  tick();
  hostTimer = setInterval(tick, 1000);
  const helps = S.live.postsFor('_help');
  const tools = el('button', { class: 'btn util', type: 'button' }, '진행 도구', helps.length ? el('span', { class: 'badge', text: String(helps.length) }) : null);
  tools.addEventListener('click', toggleHostPanel);
  const status = S.live.status === 'ok' ? (st.ended ? '복습 모드' : `회차 ${S.live.run}`) : S.live.status === 'missing' ? 'DB 준비 안 됨' : '연결 끊김';
  const bar = el(
    'div',
    { class: 'hostbar', role: 'region', 'aria-label': '진행자 도구' },
    el(
      'div',
      { class: 'hostbar-in' },
      el('div', { class: 'grp' }, el('div', {}, el('span', { class: 'lbl', text: '진행자' }), el('b', { text: status }))),
      el('div', { class: 'grp' }, el('div', {}, el('span', { class: 'lbl', text: '지금 단계 시간' }), timer)),
      el('div', { class: 'grp' }, sel, follow),
      S.follow && S.follow.active ? el('div', { class: 'grp' }, el('div', {}, el('span', { class: 'lbl', text: '접속한 연수생' }), el('b', { class: 'viewers', text: `${S.viewers || 0}명` }))) : null,
      el('div', { class: 'grp' }, tools)
    )
  );
  document.body.appendChild(bar);
  if (document.querySelector('.host-panel')) fillHostPanel(document.querySelector('.host-panel'));
}

async function hostSet(patch) {
  try {
    if (patch.step && patch.step !== (state() || {}).step) S.hostStepAt = Date.now();
    await S.live.setState(patch);
    if (!('step' in patch && Object.keys(patch).length === 1)) S.follow?.kick();
  } catch (e) {
    toast(e.message, true);
  }
}
function pushStep(id) {
  S.hostStepAt = Date.now();
  S.follow?.hostStep(id);
  hostSet({ step: id });
}

function toggleHostPanel() {
  const old = document.querySelector('.host-panel');
  if (old) return old.remove();
  const p = el('div', { class: 'host-panel', role: 'dialog', 'aria-label': '진행 도구' });
  fillHostPanel(p);
  document.body.appendChild(p);
}

function fillHostPanel(p) {
  const st = state() || {};
  const unlocked = new Set(st.unlocked || []);
  const sec = (title, ...kids) => el('div', { class: 'sec' }, el('div', { class: 'eyebrow', style: 'margin-bottom:6px', text: title }), ...kids);
  const head = el('h3', {}, el('span', { text: '진행 도구' }), closeX(() => p.remove()));

  const helps = S.live.postsFor('_help');
  const helpList = helps.length
    ? helps.map((h) => {
        const done = el('button', { class: 'btn util sm', type: 'button', text: '해결' });
        done.addEventListener('click', () => S.live.deletePost(h.id).then(renderHostBar));
        return el('div', { class: 'help-row' }, el('span', {}, el('b', { text: h.name }), ` · ${h.title}`, h.body ? el('div', { class: 'small', text: h.body }) : null), done);
      })
    : [el('p', { class: 'small muted', text: '도움 요청이 없습니다.' })];

  const locks = S.lesson.steps.filter((s) => s.lock);
  const lockRows = locks.length
    ? locks.map((s) => {
        const on = unlocked.has(s.id);
        const b = el('button', { class: 'btn util sm' + (on ? ' on' : ''), type: 'button', text: on ? '열림' : '잠김' });
        b.addEventListener('click', () => {
          const next = new Set(unlocked);
          on ? next.delete(s.id) : next.add(s.id);
          hostSet({ unlocked: [...next] });
        });
        return el('div', { class: 'lock-row' }, el('span', { text: `${S.lesson.steps.indexOf(s) + 1}. ${s.title}` }), b);
      })
    : [el('p', { class: 'small muted', text: '잠금 단계가 없습니다. (단계 제목에 {lock} 을 붙이면 잠깁니다)' })];

  const notice = el('input', { type: 'text', maxlength: 300, placeholder: '모든 화면 위에 띄울 공지', value: st.notice || '' });
  const nOn = el('button', { class: 'btn util sm', type: 'button', text: '띄우기' });
  const nOff = el('button', { class: 'btn ghost sm', type: 'button', text: '내리기' });
  nOn.addEventListener('click', () => hostSet({ notice: notice.value.trim() }));
  nOff.addEventListener('click', () => ((notice.value = ''), hostSet({ notice: '' })));

  const checks = [];
  S.lesson.steps.forEach((s, i) =>
    s.blocks
      .filter((b) => b.type === 'check')
      .forEach((b) => checks.push(el('div', { class: 'lock-row' }, el('span', { text: `${i + 1}단계 · ${b.title || '다 했어요'}` }), el('b', { text: `${S.live.postsFor(b.id).length}명` }))))
  );

  // 활동 타이머
  const tm = st.timer && st.timer.end ? st.timer : null;
  const tLabel = el('input', { type: 'text', maxlength: 40, placeholder: '무엇을 하는 시간인가요? (예: 그림 만들기)', value: (tm && tm.label) || '' });
  const tMin = el('input', { type: 'text', inputmode: 'numeric', maxlength: 3, placeholder: '분', style: 'width:64px' });
  const presets = [1, 3, 5, 10].map((m) => {
    const b2 = el('button', { class: 'btn util sm', type: 'button', text: `${m}분` });
    b2.addEventListener('click', () => setTimer(m * 60, tLabel.value.trim()));
    return b2;
  });
  const tGo = el('button', { class: 'btn util sm', type: 'button', text: '시작' });
  tGo.addEventListener('click', () => {
    const m = parseFloat(tMin.value);
    if (!(m > 0 && m <= 180)) return toast('1~180분 사이로 적어 주세요', true);
    setTimer(Math.round(m * 60), tLabel.value.trim());
  });
  const running = tm && (tm.paused != null || timerLeft(tm) > 0);
  const tPause = el('button', { class: 'btn util sm', type: 'button', text: tm && tm.paused != null ? '다시 시작' : '일시정지', disabled: !running });
  tPause.addEventListener('click', () => (tm.paused != null ? resumeTimer() : pauseTimer()));
  const tPlus = el('button', { class: 'btn util sm', type: 'button', text: '+1분', disabled: !tm });
  tPlus.addEventListener('click', addMinute);
  const tStop = el('button', { class: 'btn ghost sm', type: 'button', text: '끄기', disabled: !tm });
  tStop.addEventListener('click', () => setTimer(0));
  const clockNote = el('p', { class: 'small muted', style: 'margin:6px 0 0', text: S.live.offset ? `서버 시계로 보정 중 (이 기기와 ${(S.live.offset / 1000).toFixed(1)}초 차이)` : '단계 제목 옆 「○분」을 눌러도 그 시간으로 바로 시작합니다.' });

  // 정리 도구
  const cleanBtn = (text, fn) => {
    const b2 = el('button', { class: 'btn util sm', type: 'button', text });
    b2.addEventListener('click', fn);
    return b2;
  };
  const resetState = cleanBtn('이 수업 처음 상태로', async () => {
    if (!(await ask('따라가기·공지·크게 띄우기·타이머를 끄고, 열어 둔 잠금 단계를 다시 잠급니다.\n참여 기록은 그대로 둡니다.', { ok: '처음 상태로' }))) return;
    try {
      await S.live.setState({ follow: false, notice: '', spotlight: null, timer: null, unlocked: [], ended: false, step: null });
      toast('처음 상태로 돌렸습니다');
    } catch (e) {
      toast(e.message, true);
    }
  });
  const cleanScope = (scope, label) =>
    cleanBtn(label, async () => {
      try {
        const n = await S.live.cleanupCount(scope);
        const what = { run: `이번 회차(${S.live.run})의 참여 기록`, old: '이 수업의 지난 회차 참여 기록', test: '시험용 수업(zz-로 시작)의 모든 기록과 파일' }[scope];
        if (!n.posts && scope !== 'test') return toast('지울 기록이 없습니다');
        if (!(await ask(`${what}을 지웁니다.\n글 ${n.posts}개${n.files ? `, 그림·파일 ${n.files}개` : ''}\n\n지운 기록은 되돌릴 수 없습니다. 먼저 [참여 결과 CSV]로 받아 두셔도 됩니다.`, { ok: '지우기', danger: true }))) return;
        const r = await S.live.cleanup(scope);
        toast(`글 ${r.posts}개, 파일 ${r.files}개를 지웠습니다`);
        fillHostPanel(p);
      } catch (e) {
        toast(e.message, true);
      }
    });

  const spotOff = el('button', { class: 'btn util sm', type: 'button', text: '크게 띄운 것 내리기', disabled: !st.spotlight });
  spotOff.addEventListener('click', () => hostSet({ spotlight: null }));
  const run = el('button', { class: 'btn util sm', type: 'button', text: '새 회차 시작' });
  run.addEventListener('click', async () => {
    if (!(await ask('새 회차를 시작할까요?\n지금까지 올라온 참여 내용은 이전 회차로 남고 화면에서는 비워집니다.', { ok: '새 회차 시작' }))) return;
    try {
      await S.live.newRun();
      S.hostStepAt = Date.now();
      toast('새 회차를 시작했습니다');
    } catch (e) {
      toast(e.message, true);
    }
  });
  const end = el('button', { class: 'btn util sm' + (st.ended ? ' on' : ''), type: 'button', text: st.ended ? '복습 모드 끄기' : '연수 끝내기(복습 모드)' });
  end.addEventListener('click', () => hostSet({ ended: !st.ended, follow: false, spotlight: null, notice: '' }));
  const csv = el('button', { class: 'btn util sm', type: 'button', text: '참여 결과 CSV' });
  csv.addEventListener('click', exportCsv);
  const qr = el('button', { class: 'btn util sm', type: 'button', text: '입장 QR' });
  qr.addEventListener('click', showQr);
  const remoteQr = el('button', { class: 'btn util sm', type: 'button', text: '📱 휴대폰 리모컨' });
  remoteQr.addEventListener('click', showRemoteQr);

  p.replaceChildren(
    head,
    sec(`도움 요청 (${helps.length})`, ...helpList),
    sec('연수생 위치 (지금 보는 단계)', el('div', { class: 'progress-box' }, ...progressRows())),
    sec('단계 잠금', ...lockRows),
    sec('공지', notice, el('div', { class: 'row', style: 'margin-top:6px' }, nOn, nOff)),
    sec('활동 타이머', tLabel, el('div', { class: 'row', style: 'margin-top:6px' }, ...presets), el('div', { class: 'row' }, tMin, tGo, tPause, tPlus, tStop), clockNote),
    checks.length ? sec('다 했어요 현황', ...checks) : null,
    sec('회차 · 기록', el('div', { class: 'row' }, spotOff, qr, remoteQr), el('div', { class: 'row' }, run, end, csv), el('p', { class: 'small muted', text: `현재 회차: ${S.live.run} · 참여 글 ${S.live.posts.size}개` })),
    sec(
      '정리',
      el('div', { class: 'row' }, resetState, cleanBtn('⟲ 강의 전체 리셋', hostReset)),
      el('div', { class: 'row' }, cleanScope('run', '이번 회차 기록 지우기'), cleanScope('old', '지난 회차 기록 지우기')),
      el('div', { class: 'row' }, cleanScope('test', '시험 기록(zz-) 지우기')),
      el('p', { class: 'small muted', text: '그림·파일 저장소의 해당 파일도 함께 지웁니다.' })
    )
  );
}

function progressRows() {
  const people = S.people || [];
  if (!S.follow || !S.follow.active) return [el('p', { class: 'small muted', text: '진행 중인 회차가 없어 위치를 알 수 없습니다. 따라가기나 공지를 한 번 쓰면 회차가 시작됩니다.' })];
  if (!people.length) return [el('p', { class: 'small muted', text: '접속한 연수생이 없습니다.' })];
  const max = Math.max(1, ...S.lesson.steps.map((s) => people.filter((p) => p.step === s.id).length));
  return S.lesson.steps.map((s, i) => {
    const here = people.filter((p) => p.step === s.id);
    const names = here.map((p) => p.name).filter(Boolean);
    return el(
      'div',
      { class: 'prog-row' + (here.length ? '' : ' empty'), title: names.join(', ') },
      el('span', { class: 'pn', text: `${i + 1}` }),
      el('span', { class: 'pt', text: s.title }),
      el('span', { class: 'pb' }, el('i', { style: `width:${(here.length / max) * 100}%;background:${STEP_COLORS[i % STEP_COLORS.length]}` })),
      el('b', { class: 'pc', text: String(here.length) })
    );
  });
}

async function exportCsv() {
  try {
    const rows = await S.live.allPosts();
    const blockTitle = {};
    S.lesson.steps.forEach((s, i) => s.blocks.forEach((b) => (blockTitle[b.id] = `${i + 1}. ${s.title} / ${b.title || b.type}`)));
    blockTitle._help = '도움 요청';
    const head = ['번호', '시각', '단계/블록', '종류', '이름', '제목', '내용', '링크', '그림'];
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [head.map(q).join(',')].concat(
      rows.map((r) => [r.id, new Date(r.created_at).toLocaleString('ko-KR'), blockTitle[r.block] || r.block, r.kind, r.name, r.title, r.body, r.link, r.img && r.img.startsWith('data:') ? '(로컬 시험)' : r.img].map(q).join(','))
    );
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `${S.slug}-${S.live.run}.csv` });
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast(`${rows.length}개를 내보냈습니다`);
  } catch (e) {
    toast(e.message, true);
  }
}

// ── 휴대폰 리모컨 (lesson.html?l=<slug>&remote) ─────────────────
// 진행자가 휴대폰으로 단계 넘기기·타이머·공지·잠금·도움 요청을 다룹니다. 발표 화면(노트북)은 진행자 전용 채널로 단계를 따라옵니다.
function showRemoteQr() {
  const url = `${location.origin}${location.pathname}?l=${S.slug}&remote${params.has('local') ? '&local' : ''}`;
  const close = el('button', { class: 'btn', type: 'button', text: '닫기' });
  const m = modal(
    '휴대폰 리모컨',
    el('div', { class: 'qr-box', style: 'flex-direction:column;align-items:flex-start' }, el('p', { class: 'small muted', style: 'margin:0', text: '휴대폰 카메라로 찍어 열고, 같은 관리자 비밀번호로 로그인하세요. 이 화면(노트북)은 열어 둔 채 발표 화면으로 쓰면 됩니다.' }), qrSvg(url, 6), el('div', { class: 'url', text: url }), el('div', {}, copyBtnLocal(url)))
  , [close]);
  m.querySelector('.qr svg')?.setAttribute('style', 'width:240px;height:240px');
  close.addEventListener('click', () => m.remove());
}
function copyBtnLocal(text) {
  const b = el('button', { class: 'btn util sm', type: 'button', text: '주소 복사' });
  b.addEventListener('click', () => copyText(text, b));
  return b;
}

function bootRemote() {
  document.title = `리모컨 · ${S.lesson.meta.title || S.slug}`;
  root.dataset.remote = '';
  S.live.on('state', updateRemote);
  S.live.on('clock', updateRemote);
  S.live.on('posts', updateRemote);
  S.live.on('status', updateRemote);
  S.live.on('host', () => {
    renderRemote();
    syncFollow();
  });
  renderRemote();
  S.live.start();
  setInterval(updateRemoteTimer, 500);
}

function renderRemote() {
  if (!isHost()) {
    const pw = el('input', { type: 'password', placeholder: '관리자 비밀번호', autocomplete: 'current-password' });
    const ok = el('button', { class: 'btn primary block', type: 'submit', text: '로그인' });
    const form = el('form', { class: 'rm-login' }, el('h1', { text: '📱 리모컨' }), el('p', { class: 'muted', text: S.lesson.meta.title || S.slug }), pw, ok);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        ok.disabled = true;
        await S.live.login(pw.value);
      } catch (err) {
        toast(err.message, true);
        ok.disabled = false;
      }
    });
    app.replaceChildren(el('main', { class: 'rm wrap' }, form));
    setTimeout(() => pw.focus(), 50);
    return;
  }
  const big = (text, cls, fn) => {
    const b = el('button', { class: `rm-big ${cls || ''}`, type: 'button', text });
    b.addEventListener('click', fn);
    return b;
  };
  const stepIdx = () => Math.max(0, S.lesson.steps.findIndex((s) => s.id === (state() || {}).step));
  const goStep = (i) => {
    const step = S.lesson.steps[i];
    if (!step) return;
    S.follow.remoteStep(step.id);
    hostSet({ step: step.id });
  };
  const sel = el('select', { class: 'rm-select', 'aria-label': '단계 고르기' }, S.lesson.steps.map((s, i) => el('option', { value: String(i), text: `${i + 1}. ${s.title}` })));
  sel.addEventListener('change', () => goStep(+sel.value));
  const notice = el('input', { type: 'text', maxlength: 300, placeholder: '모든 화면에 띄울 공지' });
  const nOn = el('button', { class: 'btn util', type: 'button', text: '띄우기' });
  const nOff = el('button', { class: 'btn ghost', type: 'button', text: '내리기' });
  nOn.addEventListener('click', () => notice.value.trim() && hostSet({ notice: notice.value.trim() }));
  nOff.addEventListener('click', () => ((notice.value = ''), hostSet({ notice: '' })));
  const card = (title, ...kids) => el('section', { class: 'rm-card' }, el('div', { class: 'eyebrow', text: title }), ...kids);
  const tPresets = el('div', { class: 'rm-row' }, ...[1, 3, 5, 10].map((m) => big(`${m}분`, 'sm', () => setTimer(m * 60, ''))));
  const tStepBtn = big('이 단계 시간으로', 'sm', () => {
    const s = S.lesson.steps[stepIdx()];
    if (s && s.min) setTimer(s.min * 60, s.title);
    else toast('이 단계에는 계획 시간이 없습니다', true);
  });
  const tPause = big('일시정지', 'sm', () => {
    const t = state() && state().timer;
    if (t && t.paused != null) resumeTimer();
    else pauseTimer();
  });
  const tPlus = big('+1분', 'sm', addMinute);
  const tOff = big('끄기', 'sm ghost', () => setTimer(0));
  app.replaceChildren(
    el(
      'main',
      { class: 'rm wrap' },
      el('header', { class: 'rm-head' }, el('div', {}, el('div', { class: 'eyebrow', text: '📱 리모컨' }), el('b', { text: S.lesson.meta.short || S.lesson.meta.title || S.slug })), el('span', { class: 'rm-status pill plain' }), el('span', { class: 'rm-viewers pill plain', text: `접속 ${S.viewers || 0}명` })),
      card('지금 단계', el('div', { class: 'rm-step' }), el('div', { class: 'rm-row' }, big('◀ 이전', '', () => goStep(stepIdx() - 1)), big('다음 ▶', 'primary', () => goStep(stepIdx() + 1))), sel, el('div', { class: 'rm-row' }, big('', 'rm-follow sm', () => hostSet({ follow: !(state() || {}).follow, step: (state() || {}).step || S.lesson.steps[0].id })))),
      card('활동 타이머', el('div', { class: 'rm-timer' }), tPresets, el('div', { class: 'rm-row' }, tStepBtn, tPause, tPlus, tOff)),
      card('도움 요청', el('div', { class: 'rm-help' })),
      card('공지', notice, el('div', { class: 'rm-row' }, nOn, nOff)),
      card('단계 잠금', el('div', { class: 'rm-locks' })),
      card('연수생 위치', el('div', { class: 'rm-progress' }, ...progressRows())),
      el('p', { class: 'small muted', style: 'text-align:center', html: `발표 화면은 노트북에서 <b>같은 수업을 진행자로 로그인</b>해 열어 두세요.` })
    )
  );
  S.rm = { sel, tPause, notice };
  updateRemote();
}

function updateRemote() {
  if (!S.remote || !isHost() || !document.querySelector('.rm-step')) return;
  const st = state() || {};
  const i = Math.max(0, S.lesson.steps.findIndex((s) => s.id === st.step));
  const step = S.lesson.steps[i];
  document.querySelector('.rm-step').replaceChildren(el('div', { class: 'rm-num', text: `${i + 1} / ${S.lesson.steps.length}` }), el('div', { class: 'rm-title', text: step ? step.title : '' }), step && step.min ? el('div', { class: 'small muted', text: `계획 ${step.min}분` }) : null);
  S.rm.sel.value = String(i);
  const f = document.querySelector('.rm-follow');
  f.textContent = st.follow ? '따라가기 켬 ●' : '따라가기 끔';
  f.classList.toggle('on', !!st.follow);
  document.querySelector('.rm-status').textContent = S.live.status === 'ok' ? (st.ended ? '복습 모드' : `회차 ${S.live.run}`) : S.live.status === 'missing' ? 'DB 준비 안 됨' : '연결 끊김';
  const t = st.timer;
  S.rm.tPause.textContent = t && t.paused != null ? '다시 시작' : '일시정지';
  const helps = S.live.postsFor('_help');
  document.querySelector('.rm-help').replaceChildren(
    ...(helps.length
      ? helps.map((h) => {
          const done = el('button', { class: 'btn util sm', type: 'button', text: '해결' });
          done.addEventListener('click', () => S.live.deletePost(h.id).catch((e) => toast(e.message, true)));
          return el('div', { class: 'help-row' }, el('span', {}, el('b', { text: h.name }), ` · ${h.title}`, h.body ? el('div', { class: 'small', text: h.body }) : null), done);
        })
      : [el('p', { class: 'small muted', style: 'margin:0', text: '도움 요청이 없습니다.' })])
  );
  const unlocked = new Set(st.unlocked || []);
  const locks = S.lesson.steps.filter((s) => s.lock);
  document.querySelector('.rm-locks').replaceChildren(
    ...(locks.length
      ? locks.map((s) => {
          const on = unlocked.has(s.id);
          const b = el('button', { class: 'btn util' + (on ? ' on' : ''), type: 'button', text: on ? '열림' : '잠김' });
          b.addEventListener('click', () => {
            const next = new Set(unlocked);
            on ? next.delete(s.id) : next.add(s.id);
            hostSet({ unlocked: [...next] });
          });
          return el('div', { class: 'lock-row' }, el('span', { text: `${S.lesson.steps.indexOf(s) + 1}. ${s.title}` }), b);
        })
      : [el('p', { class: 'small muted', style: 'margin:0', text: '잠금 단계가 없습니다.' })])
  );
  updateRemoteTimer();
  syncFollow();
  document.querySelector('.rm-progress')?.replaceChildren(...progressRows());
}

function updateRemoteTimer() {
  const box = document.querySelector('.rm-timer');
  if (!box) return;
  const t = (state() || {}).timer;
  if (!t || !t.end) return box.replaceChildren(el('span', { class: 'muted', text: '꺼짐' }));
  const left = timerLeft(t);
  box.replaceChildren(el('b', { text: left > 0 || t.paused != null ? fmtSec(left) : '시간 종료' }), el('span', { class: 'small muted', text: ` ${t.paused != null ? '⏸ ' : ''}${t.label || ''}` }));
  box.classList.toggle('warn', t.paused == null && left <= 10);
}

