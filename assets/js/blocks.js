// 블록 렌더러. 각 함수는 (block, ctx) → HTMLElement 를 돌려줍니다.
// 블록 문법은 docs/lesson-format.md 참고.
import { el, mdInto, copyText, copyPayload, toast, openLightbox, ask } from './md.js';
import { splitPanes } from './parse.js';
import { prefs } from './prefs.js';
import { shrinkImage } from './live.js';

export const STICKERS = ['#62aef0', '#d6b6f6', '#ff64c8', '#dd5b00', '#2a9d99', '#1aae39', '#391c57', '#523410'];
export const STEP_COLORS = ['#0075de', '#2a9d99', '#dd5b00', '#ff64c8', '#1aae39', '#391c57', '#62aef0', '#523410'];
export function stickers(n, seed = 7) {
  const box = el('div', { class: 'stickers', 'aria-hidden': 'true' });
  let x = seed;
  const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < n; i++) {
    const s = 14 + rnd() * 30;
    box.appendChild(el('i', { style: `width:${s}px;height:${s}px;left:${55 + rnd() * 42}%;top:${8 + rnd() * 80}%;background:${STICKERS[i % STICKERS.length]};--rot:${rnd() * 40 - 20}deg;border-radius:${rnd() > 0.5 ? '50%' : '9px'}` }));
  }
  return box;
}


export const resolve = (src, ctx) => (/^(https?:|data:|\/)/.test(src || '') ? src : ctx.base + (src || ''));
const BOOL = (v) => v === true || v === 'true' || v === '1' || v === 'yes';

function md(src, cls = 'md') {
  return mdInto(el('div', { class: cls }), src);
}
function titleEl(b) {
  return b.title ? el('h3', { class: 'blk-title', text: b.title }) : null;
}
function wrap(b, ...kids) {
  return el('section', { class: 'blk blk-' + b.type, id: b.attrs.id ? b.attrs.id : null, 'data-block': b.id }, ...kids);
}

// ── 기본 ────────────────────────────────────────────
function mdBlock(b) {
  return el('div', { class: 'blk', 'data-block': b.id }, md(b.body));
}

export function renderCard(b, ctx) {
  const a = b.attrs;
  const firstLine = (b.body.split('\n').find((l) => l.trim()) || '').trim();
  const bodyHasHeading = /^#{1,3}\s/.test(firstLine);
  const tags = String(a.tag || '').split(/\s*,\s*/).filter(Boolean);
  const card = el('article', { class: 'card' + (BOOL(a.wide) ? ' wide' : '') + (BOOL(a.pin) ? ' pinned' : ''), id: 'card-' + b.id });
  if (tags.length || BOOL(a.pin)) {
    card.appendChild(
      el('div', { class: 'card-top' }, el('div', { class: 'tags' }, BOOL(a.pin) ? el('span', { class: 'pill', text: '고정' }) : null, ...tags.map((t) => el('span', { class: 'pill plain', text: t }))))
    );
  }
  if (b.title && !bodyHasHeading) card.appendChild(el('h3', { class: 'card-title', text: b.title }));
  if (a.img) {
    const img = el('img', { class: 'card-img', src: resolve(a.img, ctx), alt: a.alt || b.title || '', loading: 'lazy' });
    img.addEventListener('click', () => openLightbox(img.src, img.alt));
    card.appendChild(img);
  }
  const body = md(b.body);
  card.appendChild(body);
  const long = b.body.length > 900 && !BOOL(a.open);
  let more;
  if (long) {
    card.classList.add('collapsed');
    more = el('button', { class: 'more-btn', type: 'button', text: '더 보기 ↓' });
    more.addEventListener('click', () => {
      const c = card.classList.toggle('collapsed');
      more.textContent = c ? '더 보기 ↓' : '접기 ↑';
    });
    card.appendChild(more);
  }
  const foot = el('div', { class: 'card-foot' });
  const favOn = prefs.isFav(ctx.slug, b.id);
  const fav = el('button', { class: 'icon-btn fav' + (favOn ? ' on' : ''), type: 'button', title: '즐겨찾기', 'aria-pressed': String(favOn), text: favOn ? '★' : '☆' });
  fav.addEventListener('click', () => {
    const on = prefs.toggleFav(ctx.slug, b.id, b.title || firstLine.replace(/^#+\s*/, ''), ctx.step && ctx.step.id);
    fav.classList.toggle('on', on);
    fav.textContent = on ? '★' : '☆';
    fav.setAttribute('aria-pressed', String(on));
    toast(on ? '즐겨찾기에 담았습니다' : '즐겨찾기에서 뺐습니다');
    ctx.onFav && ctx.onFav();
  });
  foot.appendChild(fav);
  foot.appendChild(el('span', { class: 'spacer' }));
  if (BOOL(a.copy)) {
    const btn = el('button', { class: 'btn util', type: 'button', text: '복사' });
    btn.addEventListener('click', () => copyText(copyPayload(b.body), btn));
    if (!BOOL(a.noai)) {
      const ai = aiButton(() => copyPayload(b.body), ctx, '');
      if (ai) foot.appendChild(ai);
    }
    foot.appendChild(btn);
  }
  card.appendChild(foot);
  return card;
}

// ── AI로 바로 보내기 ────────────────────────────────
// ChatGPT·Claude 는 주소에 프롬프트를 실어 보내 채팅창이 채워진 채로 열립니다.
// Copilot·Gemini 는 채우기를 보장하지 않아 복사한 뒤 엽니다(붙여넣기 안내).
export const AI_TOOLS = {
  chatgpt: { name: 'ChatGPT', url: (q) => `https://chatgpt.com/?q=${encodeURIComponent(q)}`, fill: true },
  claude: { name: 'Claude', url: (q) => `https://claude.ai/new?q=${encodeURIComponent(q)}`, fill: true },
  copilot: { name: 'Copilot', url: (q) => `https://copilot.microsoft.com/?q=${encodeURIComponent(q)}`, fill: true },
  gemini: { name: 'Gemini', url: () => 'https://gemini.google.com/app', fill: false },
};
const MAX_URL = 7000;
export function aiButton(getText, ctx, size = 'sm') {
  const tools = (ctx && ctx.ai && ctx.ai.length ? ctx.ai : Object.keys(AI_TOOLS)).filter((k) => AI_TOOLS[k]);
  if (!tools.length) return null;
  const btn = el('button', { class: `btn util ${size} ai-btn`, type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false', text: 'AI로 보내기 ▾' });
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const old = document.querySelector('.ai-menu');
    if (old) {
      old.remove();
      if (old._owner === btn) return;
    }
    const menu = el('div', { class: 'ai-menu', role: 'menu' });
    menu._owner = btn;
    tools.forEach((k) => {
      const t = AI_TOOLS[k];
      const item = el('button', { class: 'ai-item', type: 'button', role: 'menuitem' }, el('b', { text: t.name }), el('span', { text: t.fill ? '프롬프트가 채워진 채로 열기' : '복사한 뒤 열기 (붙여넣기)' }));
      item.addEventListener('click', async () => {
        const text = getText();
        const url = t.url(text);
        const prefill = t.fill && url.length <= MAX_URL;
        window.open(prefill ? url : AI_TOOLS[k].url(''), '_blank', 'noopener');
        try {
          await navigator.clipboard.writeText(text);
        } catch {}
        menu.remove();
        toast(prefill ? `${t.name}에서 열었습니다. 내용을 확인하고 보내세요. (복사도 해 두었어요)` : `복사했습니다. ${t.name} 채팅창에 붙여넣기(Ctrl+V) 하세요.`);
      });
      menu.appendChild(item);
    });
    document.body.appendChild(menu);
    const r = btn.getBoundingClientRect();
    const w = 240;
    menu.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
    const below = r.bottom + 6 + menu.offsetHeight < window.innerHeight;
    menu.style.top = (below ? r.bottom + 6 : r.top - 6 - menu.offsetHeight) + 'px';
    btn.setAttribute('aria-expanded', 'true');
    const off = (ev) => {
      if (!menu.contains(ev.target)) {
        menu.remove();
        btn.setAttribute('aria-expanded', 'false');
        document.removeEventListener('click', off, true);
        window.removeEventListener('scroll', close, true);
      }
    };
    const close = () => off({ target: document.body });
    setTimeout(() => {
      document.addEventListener('click', off, true);
      window.addEventListener('scroll', close, { capture: true, once: true });
    }, 0);
  });
  return btn;
}

function prompt(b, ctx) {
  const text = b.body.replace(/^\n+|\n+$/g, '');
  const btn = el('button', { class: 'btn util sm', type: 'button', text: '복사' });
  btn.addEventListener('click', () => copyText(text, btn));
  return wrap(
    b,
    el('div', { class: 'prompt' }, el('div', { class: 'prompt-head' }, el('span', { class: 't', text: b.title || '프롬프트' }), BOOL(b.attrs.noai) ? null : aiButton(() => text, ctx), btn), el('pre', {}, el('code', { text: text })))
  );
}

function callout(b) {
  const tone = b.attrs.tone || 'info';
  const icons = { info: 'ⓘ', tip: '💡', warn: '⚠️', ok: '✅' };
  const box = el('div', { class: 'callout ' + tone }, el('div', { class: 'ic', 'aria-hidden': 'true', text: b.attrs.icon || icons[tone] || 'ⓘ' }));
  const inner = el('div', { class: 'md' });
  if (b.title) inner.appendChild(el('p', {}, el('b', { text: b.title })));
  const m = md(b.body);
  while (m.firstChild) inner.appendChild(m.firstChild);
  box.appendChild(inner);
  return wrap(b, box);
}

function stepsBlock(b, ctx) {
  const m = md(b.body);
  const list = m.querySelector('ol, ul');
  if (list) {
    list.classList.add('steps-list');
    if (BOOL(b.attrs.check)) {
      const ticks = prefs.ticks(ctx.slug, b.id);
      [...list.children].forEach((li, i) => {
        const cb = el('input', { type: 'checkbox', class: 'tick', 'aria-label': '했어요' });
        cb.checked = !!ticks[i];
        li.classList.toggle('done', cb.checked);
        cb.addEventListener('change', () => {
          li.classList.toggle('done', cb.checked);
          prefs.setTick(ctx.slug, b.id, i, cb.checked);
        });
        li.appendChild(cb);
        // 줄 아무 곳이나 눌러도 체크(링크·복사 단추는 제외)
        li.addEventListener('click', (e) => {
          if (e.target === cb || e.target.closest('a, button, input, pre, code')) return;
          cb.checked = !cb.checked;
          cb.dispatchEvent(new Event('change'));
        });
      });
    }
  }
  return wrap(b, titleEl(b), m);
}

function compare(b) {
  const panes = splitPanes(b.body);
  return wrap(
    b,
    titleEl(b),
    el(
      'div',
      { class: 'compare' },
      panes.map((p, i) =>
        el('div', { class: 'col' }, el('div', { class: 'col-head', style: `background:${STEP_COLORS[i % STEP_COLORS.length]}`, text: p.label || `${i + 1}` }), el('div', { class: 'col-body' }, md(p.body)))
      )
    )
  );
}

function tabs(b) {
  const panes = splitPanes(b.body);
  const bar = el('div', { class: 'tab-bar', role: 'tablist' });
  const box = el('div', { class: 'tabs' }, bar);
  const views = panes.map((p, i) => {
    const v = el('div', { class: 'tab-pane', role: 'tabpanel' }, md(p.body));
    v.hidden = i !== 0;
    box.appendChild(v);
    return v;
  });
  const btns = panes.map((p, i) => {
    const btn = el('button', { type: 'button', role: 'tab', class: i === 0 ? 'on' : '', text: p.label || `보기 ${i + 1}` });
    btn.addEventListener('click', () => {
      btns.forEach((x, j) => x.classList.toggle('on', j === i));
      views.forEach((v, j) => (v.hidden = j !== i));
    });
    bar.appendChild(btn);
    return btn;
  });
  return wrap(b, titleEl(b), box);
}

function reveal(b) {
  const panes = splitPanes(b.body);
  const bar = el('div', { class: 'reveal-bar' });
  const layers = panes.map((p) => {
    const l = el('div', { class: 'reveal-layer panel' }, p.label ? el('div', { class: 'eyebrow', text: p.label }) : null, md(p.body));
    l.hidden = true;
    return l;
  });
  let shown = 0;
  const btns = panes.map((p, i) => {
    const btn = el('button', { class: 'btn util', type: 'button', text: `${'①②③④⑤⑥⑦⑧⑨⑩'[i] || i + 1} ${p.label || '다음'}` });
    btn.addEventListener('click', () => set(i + 1 === shown ? i : i + 1));
    bar.appendChild(btn);
    return btn;
  });
  const reset = el('button', { class: 'btn ghost sm', type: 'button', text: '처음부터' });
  reset.addEventListener('click', () => set(0));
  bar.appendChild(reset);
  function set(n) {
    shown = n;
    layers.forEach((l, i) => (l.hidden = i >= n));
    btns.forEach((x, i) => x.classList.toggle('on', i < n));
  }
  const holder = el('div', {}, layers);
  if (BOOL(b.attrs.open)) set(layers.length);
  return wrap(b, titleEl(b), bar, holder);
}

function quiz(b) {
  const lines = b.body.split('\n');
  const opts = [];
  const exp = [];
  const q = [];
  for (const line of lines) {
    const m = line.match(/^\s*[-*]\s*\[( |x|X)\]\s*(.+)$/);
    if (m) opts.push({ right: m[1] !== ' ', text: m[2] });
    else if (/^\s*>/.test(line)) exp.push(line.replace(/^\s*>\s?/, ''));
    else if (!opts.length) q.push(line);
  }
  const multi = opts.filter((o) => o.right).length > 1;
  const box = el('div', { class: 'panel' });
  box.appendChild(el('div', { class: 'quiz-q' }, md(b.title || q.join('\n'), 'md')));
  if (b.title && q.join('').trim()) box.appendChild(md(q.join('\n')));
  const list = el('div', { class: 'quiz-opts', role: 'group' });
  const expBox = exp.length ? el('div', { class: 'quiz-exp md' }) : null;
  if (expBox) {
    mdInto(expBox, exp.join('\n'));
    expBox.hidden = true;
  }
  const status = el('span', { class: 'small muted' });
  let picked = new Set();
  let done = false;
  const btns = opts.map((o, i) => {
    const btn = el('button', { class: 'quiz-opt', type: 'button' }, el('span', { class: 'k', text: 'ABCDEFGH'[i] }), el('span', { html: mdInto(el('span'), o.text).querySelector('p')?.innerHTML || o.text }));
    btn.addEventListener('click', () => {
      if (done) return;
      if (multi) {
        picked.has(i) ? picked.delete(i) : picked.add(i);
        btn.classList.toggle('on', picked.has(i));
        btn.style.borderColor = picked.has(i) ? 'var(--ink)' : '';
      } else {
        picked = new Set([i]);
        check();
      }
    });
    list.appendChild(btn);
    return btn;
  });
  function check() {
    done = true;
    let ok = true;
    opts.forEach((o, i) => {
      if (o.right) btns[i].classList.add('right');
      else if (picked.has(i)) {
        btns[i].classList.add('wrong');
        ok = false;
      }
      if (o.right && !picked.has(i)) ok = false;
      btns[i].style.borderColor = '';
    });
    status.textContent = ok ? '정답입니다!' : '다시 한 번 살펴보세요.';
    status.style.color = ok ? 'var(--ok)' : 'var(--bad)';
    if (expBox) expBox.hidden = false;
    again.hidden = false;
    submit.hidden = true;
  }
  const submit = el('button', { class: 'btn primary sm', type: 'button', text: '확인' });
  submit.hidden = !multi;
  submit.addEventListener('click', () => picked.size && check());
  const again = el('button', { class: 'btn ghost sm', type: 'button', text: '다시 풀기' });
  again.hidden = true;
  again.addEventListener('click', () => {
    done = false;
    picked = new Set();
    btns.forEach((x) => (x.className = 'quiz-opt'));
    status.textContent = multi ? '정답을 모두 고르세요' : '';
    status.style.color = '';
    if (expBox) expBox.hidden = true;
    again.hidden = true;
    submit.hidden = !multi;
  });
  if (multi) status.textContent = '정답을 모두 고르세요';
  box.appendChild(list);
  if (expBox) box.appendChild(expBox);
  box.appendChild(el('div', { class: 'quiz-foot' }, status, el('span', {}, submit, again)));
  return wrap(b, box);
}

function flip(b) {
  const panes = splitPanes(b.body);
  const grid = el('div', { class: 'flips' });
  panes.forEach((p, i) => {
    const front = el('div', { class: 'flip-face front' }, b.attrs.front ? el('div', { class: 'label', text: b.attrs.front }) : null, md(p.label || '?'), el('div', { class: 'hint', text: '눌러서 뒤집기 ↻' }));
    const back = el('div', { class: 'flip-face back' }, b.attrs.back ? el('div', { class: 'label', text: b.attrs.back }) : null, md(p.body), el('div', { class: 'hint', text: '다시 누르면 앞면' }));
    front.style.borderTop = `4px solid ${STICKERS[i % STICKERS.length]}`;
    const card = el('button', { class: 'flip', type: 'button', 'aria-pressed': 'false' }, el('div', { class: 'flip-in' }, front, back));
    card.addEventListener('click', (e) => {
      if (e.target.closest('a, .copy-mini')) return;
      const on = card.classList.toggle('on');
      card.setAttribute('aria-pressed', String(on));
    });
    grid.appendChild(card);
  });
  return wrap(b, titleEl(b), grid);
}

// 슬라이더 계산
//   A | AI의 성능 | 0..10 = 4        (변수 | 이름 | 최소..최대[:간격] = 기본값)
//   = A*B | C · 결과 | 100           (= 식 | 이름 | 막대 최대값)
//   > 해마다 A만 커질 때: A=10, B=1   (미리 정한 값 단추)
function safeExpr(expr, names) {
  if (!/^[\w\s+\-*/%().,?:<>=!&|]*$/.test(expr)) return () => NaN;
  try {
    const f = new Function(...names, 'Math', `"use strict"; return (${expr});`);
    return (vals) => f(...names.map((n) => vals[n]), Math);
  } catch {
    return () => NaN;
  }
}
function slider(b) {
  const vars = [];
  const outs = [];
  const presets = [];
  for (const raw of b.body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('=')) {
      const [expr, label, max] = line.slice(1).split('|').map((s) => s.trim());
      outs.push({ expr, label: label || expr, max: Number(max) || 0 });
    } else if (line.startsWith('>')) {
      const [label, rest] = line.slice(1).split(/:(?=[^:]*$)/);
      const vals = {};
      (rest || '').split(',').forEach((kv) => {
        const [k, v] = kv.split('=').map((s) => s.trim());
        if (k) vals[k] = Number(v);
      });
      presets.push({ label: label.trim(), vals });
    } else {
      const [name, label, range] = line.split('|').map((s) => s.trim());
      const m = (range || '0..10 = 5').match(/(-?[\d.]+)\s*\.\.\s*(-?[\d.]+)(?:\s*:\s*([\d.]+))?(?:\s*=\s*(-?[\d.]+))?/);
      if (!name || !m) continue;
      vars.push({ name, label: label || name, min: +m[1], max: +m[2], step: m[3] ? +m[3] : 1, val: m[4] != null ? +m[4] : +m[1] });
    }
  }
  const names = vars.map((v) => v.name);
  const vals = Object.fromEntries(vars.map((v) => [v.name, v.val]));
  const grid = el('div', { class: 'slider-grid' });
  const inputs = {};
  vars.forEach((v) => {
    const id = `${b.id}-${v.name}`;
    const out = el('span', { class: 'v', text: String(v.val) });
    const inp = el('input', { type: 'range', id, min: v.min, max: v.max, step: v.step, value: v.val });
    inp.addEventListener('input', () => {
      vals[v.name] = +inp.value;
      out.textContent = inp.value;
      update();
    });
    inputs[v.name] = [inp, out];
    grid.appendChild(el('div', { class: 'slider-row' }, el('label', { for: id, text: v.label }), inp, out));
  });
  const outBox = el('div', { class: 'slider-out' });
  const outEls = outs.map((o) => {
    const fn = safeExpr(o.expr, names);
    const n = el('div', { class: 'n' });
    const bar = o.max ? el('div', { class: 'bar' }, el('i')) : null;
    outBox.appendChild(el('div', { class: 'o' }, el('div', { class: 'eyebrow', text: o.label }), n, bar));
    return { fn, n, bar, o };
  });
  function update() {
    outEls.forEach(({ fn, n, bar, o }) => {
      const r = fn(vals);
      n.textContent = Number.isFinite(r) ? String(Math.round(r * 100) / 100) : String(r ?? '');
      if (bar) bar.firstChild.style.width = Math.max(0, Math.min(100, (r / o.max) * 100)) + '%';
    });
  }
  update();
  const pre = presets.length ? el('div', { class: 'presets' }) : null;
  presets.forEach((p) => {
    const btn = el('button', { class: 'btn util sm', type: 'button', text: p.label });
    btn.addEventListener('click', () => {
      Object.entries(p.vals).forEach(([k, v]) => {
        if (!inputs[k]) return;
        vals[k] = v;
        inputs[k][0].value = v;
        inputs[k][1].textContent = String(v);
      });
      update();
    });
    pre.appendChild(btn);
  });
  return wrap(b, titleEl(b), el('div', { class: 'panel' }, grid, outBox, pre));
}

// 프롬프트 조립기
//   ? 역할 | 중학교 과학 교사 | 초등 담임교사 | *     (* 는 직접 쓰기 칸)
//   >>>                                               (이 줄 아래는 틀. {역할} 자리에 고른 값)
function builder(b, ctx) {
  const [head, tpl] = b.body.split(/^>>>\s*$/m);
  const groups = [];
  for (const raw of head.split('\n')) {
    const line = raw.trim();
    if (!line.startsWith('?')) continue;
    const parts = line.slice(1).split('|').map((s) => s.trim());
    const label = parts.shift();
    const multi = /\[\]$/.test(label);
    groups.push({ label: label.replace(/\[\]$/, '').trim(), multi, opts: parts.filter((p) => p && p !== '*'), custom: parts.includes('*'), picked: new Set(), text: '' });
  }
  const outCode = el('code');
  const copy = el('button', { class: 'btn primary sm', type: 'button', text: '프롬프트 복사' });
  const box = el('div', { class: 'panel' });
  groups.forEach((g) => {
    const row = el('div', { class: 'choices' });
    g.opts.forEach((o, i) => {
      const c = el('button', { class: 'choice', type: 'button', text: o, 'aria-pressed': 'false' });
      c.addEventListener('click', () => {
        if (g.multi) g.picked.has(i) ? g.picked.delete(i) : g.picked.add(i);
        else g.picked = g.picked.has(i) ? new Set() : new Set([i]);
        [...row.children].forEach((x, j) => {
          x.classList.toggle('on', g.picked.has(j));
          x.setAttribute('aria-pressed', String(g.picked.has(j)));
        });
        update();
      });
      row.appendChild(c);
    });
    const grp = el('div', { class: 'builder-group' }, el('div', { class: 'gl', text: g.label + (g.multi ? ' (여러 개)' : '') }), row);
    if (g.custom) {
      const inp = el('input', { type: 'text', class: 'builder-custom', placeholder: '직접 쓰기' });
      inp.addEventListener('input', () => {
        g.text = inp.value;
        update();
      });
      grp.appendChild(inp);
    }
    box.appendChild(grp);
  });
  const value = (g) => [...[...g.picked].sort().map((i) => g.opts[i]), g.text.trim()].filter(Boolean).join(', ');
  function update() {
    let out;
    if (tpl && tpl.trim()) {
      out = tpl.trim().replace(/\{([^{}]+)\}/g, (m, k) => {
        const g = groups.find((x) => x.label === k.trim());
        return g ? value(g) || `[${g.label}]` : m;
      });
    } else {
      out = groups.map((g) => `## ${g.label}\n${value(g) || `[${g.label}]`}`).join('\n\n');
    }
    outCode.textContent = out;
  }
  update();
  copy.addEventListener('click', () => copyText(outCode.textContent, copy));
  box.appendChild(el('div', { class: 'builder-out' }, el('div', { class: 'eyebrow', text: '완성된 프롬프트' }), el('pre', {}, outCode), el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, copy, aiButton(() => outCode.textContent, ctx))));
  return wrap(b, titleEl(b), box);
}

const sizedFrames = new Map();
function autoHeight(frame, min) {
  if (!sizedFrames.size) {
    window.addEventListener('message', (e) => {
      const n = e.data && typeof e.data === 'object' ? Number(e.data.ptwHeight) : NaN;
      if (!Number.isFinite(n)) return;
      for (const [f, m] of sizedFrames) {
        if (!f.isConnected) { sizedFrames.delete(f); continue; }
        if (f.contentWindow !== e.source) continue;
        const h = Math.round(Math.min(4000, Math.max(m, n)));
        // 방금 바꾼 직후 다시 줄어드는 신호는 무시(늘었다 줄었다 떨리는 것 방지)
        if (h < (parseFloat(f.style.height) || 0) && Date.now() - (f._sizedAt || 0) < 700) continue;
        f._sizedAt = Date.now();
        f.style.height = h + 'px';
      }
    });
  }
  sizedFrames.set(frame, Math.min(min, 360));
}

// HTML 체험 카드: src=파일 또는 본문에 HTML. 항상 sandbox 안에서 실행됩니다.
function embed(b, ctx) {
  const h = Number(b.attrs.height) || 460;
  // allow=storage: 저장소 안의 체험 파일(src)만, 브라우저 저장(localStorage)을 쓰도록 같은 출처로 엽니다.
  // 참여자가 올린 HTML 이나 본문 HTML 에는 절대 붙이지 않습니다.
  const trusted = b.attrs.src && !/^https?:/.test(b.attrs.src) && String(b.attrs.allow || '').includes('storage');
  const frame = el('iframe', { title: b.title || '체험', loading: 'lazy', sandbox: 'allow-scripts allow-forms allow-popups allow-modals allow-downloads' + (trusted ? ' allow-same-origin' : ''), allow: 'fullscreen; clipboard-write', referrerpolicy: 'no-referrer', style: `height:${h}px` });
  if (b.attrs.src) frame.src = /^https?:/.test(b.attrs.src) ? b.attrs.src : ctx.base + b.attrs.src;
  else frame.srcdoc = b.body;
  const full = el('button', { class: 'btn util sm', type: 'button', text: '크게 보기' });
  const reload = el('button', { class: 'btn ghost sm', type: 'button', text: '처음으로' });
  const box = el('div', { class: 'embed' }, el('div', { class: 'embed-head' }, el('span', { class: 't', text: b.title || '체험해 보기' }), reload, full), frame);
  full.addEventListener('click', () => {
    const on = box.classList.toggle('full');
    full.textContent = on ? '닫기' : '크게 보기';
    document.body.style.overflow = on ? 'hidden' : '';
  });
  reload.addEventListener('click', () => {
    if (frame.srcdoc) {
      const s = frame.srcdoc;
      frame.srcdoc = '';
      frame.srcdoc = s;
    } else frame.src = frame.src;
  });
  if (b.attrs.src && !/^https?:/.test(b.attrs.src)) {
    // 저장소의 체험 파일은 {ptwHeight} 로 내용 높이를 알려 주면 칸 높이를 맞춥니다(height= 는 최소값).
    autoHeight(frame, h);
    box.querySelector('.embed-head').insertBefore(el('a', { class: 'btn ghost sm', href: ctx.base + b.attrs.src, target: '_blank', rel: 'noopener', text: '새 창' }), full);
  }
  return wrap(b, box, b.body && b.attrs.src ? md(b.body) : null);
}

function image(b, ctx) {
  const src = resolve(b.attrs.src, ctx);
  const img = el('img', { src, alt: b.attrs.alt || b.title || '', loading: 'lazy' });
  img.addEventListener('click', () => openLightbox(img.src, img.alt));
  return wrap(b, el('figure', {}, img, b.title || b.body ? el('figcaption', {}, b.title ? el('b', { text: b.title + ' ' }) : null, b.body.trim()) : null));
}

function video(b, ctx) {
  const src = b.attrs.src || b.body.trim();
  let node;
  const yt = src.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{6,})/);
  if (yt) node = el('iframe', { src: `https://www.youtube-nocookie.com/embed/${yt[1]}`, title: b.title || '영상', allow: 'accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen', loading: 'lazy' });
  else node = el('video', { src: /^https?:/.test(src) ? src : ctx.base + src, controls: true, preload: 'metadata', playsinline: true });
  return wrap(b, titleEl(b), el('div', { class: 'video' }, node));
}

export function qrSvg(text, cell = 4) {
  if (!window.qrcode) return el('div', { class: 'small muted', text: text });
  const q = window.qrcode(0, 'M');
  q.addData(text);
  q.make();
  const holder = el('div', { class: 'qr', html: q.createSvgTag({ cellSize: cell, margin: 0, scalable: true }) });
  return holder;
}
function qr(b, ctx) {
  const url = b.attrs.url || ctx.shareUrl();
  return wrap(b, titleEl(b), el('div', { class: 'qr-box panel' }, qrSvg(url), el('div', {}, b.body.trim() ? md(b.body) : null, el('div', { class: 'url', text: url }), el('div', { style: 'margin-top:10px' }, copyBtn(url, '주소 복사')))));
}
function copyBtn(text, label) {
  const btn = el('button', { class: 'btn util sm', type: 'button', text: label || '복사' });
  btn.addEventListener('click', () => copyText(text, btn));
  return btn;
}

function note(b, ctx) {
  const n = wrap(b, el('div', { class: 'host-note' }, el('div', { class: 'lbl', text: '진행자 메모 · 연수생에게는 보이지 않습니다' }), md(b.body)));
  n.classList.add('host-only');
  n.hidden = !ctx.isHost();
  return n;
}

// ── 참여 블록 ───────────────────────────────────────
const KIND = { answer: 'answer', board: 'board', upload: 'upload', check: 'check', file: 'file' };

// ── 파일 공용 ──────────────────────────────────────
export const DOC_EXT = ['pdf', 'hwp', 'hwpx', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'csv', 'txt', 'md', 'html', 'htm', 'zip'];
const EXT_COLOR = { pdf: '#dd5b00', hwp: '#0075de', hwpx: '#0075de', doc: '#0075de', docx: '#0075de', ppt: '#ff64c8', pptx: '#ff64c8', xls: '#1aae39', xlsx: '#1aae39', csv: '#1aae39', html: '#391c57', htm: '#391c57', md: '#523410', txt: '#615d59', zip: '#2a9d99' };
export const extOf = (name) => (String(name).match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();
export function fmtSize(n) {
  if (!n) return '';
  return n < 1024 ? `${n}B` : n < 1048576 ? `${Math.round(n / 1024)}KB` : `${(n / 1048576).toFixed(1)}MB`;
}
function fileIcon(name) {
  const ext = extOf(name);
  return el('div', { class: 'fi', style: `background:${EXT_COLOR[ext] || '#615d59'}`, text: ext || 'file' });
}
// 파일 미리 보기: HTML 은 격리된 칸에서 실행, 글 파일은 그대로 보여 줌
export async function previewFile(url, name) {
  const ext = extOf(name);
  let body;
  try {
    const text = await (await fetch(url)).text();
    if (ext === 'html' || ext === 'htm') body = el('iframe', { class: 'preview-frame', sandbox: 'allow-scripts allow-forms allow-modals', srcdoc: text, title: name });
    else if (ext === 'md') body = el('div', { class: 'md', style: 'max-height:70vh;overflow:auto' }, md(text));
    else body = el('pre', { style: 'max-height:70vh' }, el('code', { text }));
  } catch {
    return toast('파일을 열지 못했습니다', true);
  }
  const back = el('div', { class: 'modal-back' });
  const close = el('button', { class: 'btn', type: 'button', text: '닫기' });
  const dl = el('a', { class: 'btn primary', href: dlHref(url, name), download: name, text: '내려받기' });
  back.appendChild(el('div', { class: 'modal wide', role: 'dialog', 'aria-label': name }, el('h3', { text: name }), body, el('div', { class: 'acts' }, dl, close)));
  close.addEventListener('click', () => back.remove());
  back.addEventListener('click', (e) => e.target === back && back.remove());
  document.body.appendChild(back);
}
const canPreview = (name) => ['html', 'htm', 'md', 'txt', 'csv'].includes(extOf(name));
const dlHref = (url, name) => (/supabase\.co\/storage\//.test(url) ? `${url}${url.includes('?') ? '&' : '?'}download=${encodeURIComponent(name)}` : url);

// 꾸민 파일 고르기 상자(끌어다 놓기·미리 보기)
function picker({ accept, label, hint, image }) {
  const input = el('input', { type: 'file', accept, 'aria-label': label });
  const ic = el('div', { class: 'pk-ic', text: image ? '🖼️' : '📎' });
  const title = el('b', { text: label });
  const sub = el('span', { text: hint });
  const btn = el('span', { class: 'btn util sm pk-btn', text: '파일 고르기' });
  const box = el('label', { class: 'picker' }, input, ic, el('div', { class: 'pk-txt' }, title, sub), btn);
  let file = null;
  let url = null;
  const show = (f) => {
    file = f || null;
    if (url) URL.revokeObjectURL(url);
    url = null;
    box.classList.toggle('has', !!file);
    if (!file) {
      ic.replaceChildren(image ? '🖼️' : '📎');
      title.textContent = label;
      sub.textContent = hint;
      btn.textContent = '파일 고르기';
      return;
    }
    if (image && file.type.startsWith('image/')) {
      url = URL.createObjectURL(file);
      ic.replaceChildren(el('img', { src: url, alt: '' }));
    } else ic.replaceChildren(fileIcon(file.name));
    title.textContent = file.name;
    sub.textContent = fmtSize(file.size);
    btn.textContent = '바꾸기';
  };
  input.addEventListener('change', () => show(input.files[0]));
  ['dragenter', 'dragover'].forEach((ev) => box.addEventListener(ev, (e) => (e.preventDefault(), box.classList.add('drag'))));
  ['dragleave', 'drop'].forEach((ev) => box.addEventListener(ev, () => box.classList.remove('drag')));
  box.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f) show(f);
  });
  return { el: box, get file() { return file; }, reset: () => ((input.value = ''), show(null)) };
}

function liveBlock(b, ctx) {
  const kind = KIND[b.type];
  const box = el('div', { class: 'live' });
  const count = el('span', { class: 'count' });
  box.appendChild(el('div', { class: 'live-head' }, el('span', { class: 't', text: b.title || defaultTitle(kind) }), count));
  if (b.body.trim()) box.appendChild(el('div', { style: 'padding:12px 16px 0' }, md(b.body)));
  const notice = el('div', { class: 'readonly-note' });
  notice.hidden = true;
  box.appendChild(notice);
  const form = kind === 'check' ? null : buildForm(kind, b, ctx);
  if (form) box.appendChild(form.el);
  const list = el('div', { class: 'live-list' + (kind === 'upload' ? ' grid' : '') + (kind === 'file' ? ' files' : '') });
  const checkBox = kind === 'check' ? buildCheck(b, ctx) : null;
  if (checkBox) box.appendChild(checkBox.el);
  else box.appendChild(list);

  const render = () => {
    const live = ctx.live;
    const st = live ? live.status : 'missing';
    const ro = live && live.ended;
    if (st === 'missing') {
      notice.hidden = false;
      notice.textContent = '참여 기능이 아직 켜지지 않았습니다. (진행자: supabase/live.sql 을 한 번 실행해 주세요)';
    } else if (st === 'offline') {
      notice.hidden = false;
      notice.textContent = '연결이 잠시 끊겼습니다. 다시 연결되면 자동으로 이어집니다.';
    } else if (ro) {
      notice.hidden = false;
      notice.textContent = '연수가 끝나 읽기 전용입니다. 올라온 내용은 계속 볼 수 있습니다.';
    } else notice.hidden = true;
    if (form) form.el.hidden = st === 'missing' || ro;
    const posts = live ? live.postsFor(b.id) : [];
    if (checkBox) return checkBox.update(posts, ro || st === 'missing');
    count.textContent = posts.length ? `${posts.length}개` : '';
    list.replaceChildren(...(posts.length ? posts.map((p) => postEl(p, kind, ctx)).reverse() : [el('div', { class: 'live-empty', text: '아직 올라온 내용이 없습니다. 첫 번째로 올려 보세요!' })]));
  };
  const node = wrap(b, box);
  ctx.registerLive(node, b.id, render);
  render();
  return node;
}
function defaultTitle(kind) {
  return { answer: '한 줄 답변', board: '링크 공유', upload: '그림과 프롬프트 올리기', check: '다 했으면 눌러 주세요', file: '파일 올리기' }[kind];
}

function nameInput() {
  const inp = el('input', { type: 'text', maxlength: 40, placeholder: '이름(별명 가능)', value: prefs.get('name', ''), autocomplete: 'nickname', 'aria-label': '이름' });
  inp.addEventListener('change', () => prefs.set('name', inp.value.trim()));
  return inp;
}

function buildForm(kind, b, ctx) {
  const name = nameInput();
  const f = el('form', { class: 'live-form' });
  const fields = {};
  if (kind === 'answer') {
    fields.body = el(b.attrs.long ? 'textarea' : 'input', { type: 'text', maxlength: 2000, placeholder: b.attrs.placeholder || '여기에 적어 주세요', 'aria-label': '답변' });
    f.appendChild(el('div', { class: 'row' }, name, fields.body));
  } else if (kind === 'board') {
    fields.title = el('input', { type: 'text', maxlength: 120, placeholder: '제목', 'aria-label': '제목' });
    fields.link = el('input', { type: 'url', maxlength: 500, placeholder: 'https:// 로 시작하는 주소', 'aria-label': '링크' });
    fields.body = el('input', { type: 'text', maxlength: 500, placeholder: '한 줄 설명(선택)', 'aria-label': '설명' });
    f.append(el('div', { class: 'row' }, name, fields.title), fields.link, fields.body);
  } else if (kind === 'upload') {
    fields.pick = picker({ accept: 'image/*', label: '그림을 고르거나 여기로 끌어다 놓으세요', hint: 'JPG · PNG · WEBP', image: true });
    fields.body = el('textarea', { maxlength: 2000, placeholder: '그림을 만든 프롬프트', 'aria-label': '프롬프트' });
    f.append(name, fields.pick.el, fields.body);
  } else if (kind === 'file') {
    const exts = String(b.attrs.accept || DOC_EXT.join(',')).split(/\s*,\s*/).map((x) => x.replace(/^\./, '').toLowerCase()).filter((x) => DOC_EXT.includes(x));
    fields.exts = exts;
    fields.pick = picker({ accept: exts.map((x) => '.' + x).join(','), label: '파일을 고르거나 여기로 끌어다 놓으세요', hint: (b.attrs.accept ? exts.map((x) => x.toUpperCase()).join(' · ') : 'PDF · 한글 · 워드 · 파워포인트 · 엑셀 · HTML · ZIP 등') + ' · 10MB 이하' });
    fields.body = el('input', { type: 'text', maxlength: 500, placeholder: '한 줄 설명(선택)', 'aria-label': '설명' });
    f.append(name, fields.pick.el, fields.body);
  }
  const submit = el('button', { class: 'btn primary', type: 'submit', text: '올리기' });
  const note = kind === 'upload' ? '그림은 올리기 전에 작게 줄여서 보냅니다.' : kind === 'file' ? '올린 파일은 이 수업을 보는 누구나 내려받을 수 있습니다. 개인정보가 든 파일은 올리지 마세요.' : '연락처 같은 개인정보는 적지 말아 주세요.';
  f.appendChild(el('div', { class: 'acts' }, el('span', { class: 'note', text: note }), submit));
  let last = 0;
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nm = name.value.trim();
    if (!nm) return toast('이름을 적어 주세요', true), name.focus();
    if (Date.now() - last < 8000) return toast('잠시 후 다시 올려 주세요', true);
    const p = { block: b.id, kind, name: nm };
    try {
      if (kind === 'answer') {
        p.body = fields.body.value.trim();
        if (!p.body) return toast('내용을 적어 주세요', true);
      } else if (kind === 'board') {
        p.title = fields.title.value.trim();
        p.link = fields.link.value.trim();
        p.body = fields.body.value.trim();
        if (!p.title) return toast('제목을 적어 주세요', true);
        if (p.link && !/^https?:\/\//i.test(p.link)) return toast('링크는 http(s):// 로 시작해야 합니다', true);
      } else if (kind === 'file') {
        const file = fields.pick.file;
        if (!file) return toast('파일을 골라 주세요', true);
        if (!fields.exts.includes(extOf(file.name))) return toast(`올릴 수 있는 파일: ${fields.exts.join(', ')}`, true);
        if (file.size > 10 * 1048576) return toast('10MB 이하 파일만 올릴 수 있습니다', true);
        p.title = file.name.slice(0, 120);
        p.body = fields.body.value.trim();
        submit.disabled = true;
        submit.textContent = '올리는 중…';
        p.link = await ctx.live.uploadFile(file);
        p.size = file.size;
      } else if (kind === 'upload') {
        const file = fields.pick.file;
        if (!file) return toast('그림 파일을 골라 주세요', true);
        p.body = fields.body.value.trim();
        submit.disabled = true;
        submit.textContent = '줄이는 중…';
        const blob = await shrinkImage(file);
        submit.textContent = '올리는 중…';
        p.img = await ctx.live.upload(blob);
      }
      submit.disabled = true;
      prefs.set('name', nm);
      await ctx.live.addPost(p);
      last = Date.now();
      f.reset();
      fields.pick && fields.pick.reset();
      name.value = nm;
      toast('올렸습니다');
    } catch (err) {
      toast(err.message || '올리지 못했습니다', true);
    } finally {
      submit.disabled = false;
      submit.textContent = '올리기';
    }
  });
  return { el: f };
}

function buildCheck(b, ctx) {
  const mineKey = 'check:' + ctx.slug + ':' + b.id;
  const big = el('div', { class: 'big', text: '0' });
  const name = nameInput();
  name.style.maxWidth = '200px';
  const btn = el('button', { class: 'btn primary', type: 'button', text: b.attrs.label || '다 했어요 ✋' });
  const box = el('div', {}, el('div', { class: 'check-box' }, el('div', {}, big, el('div', { class: 'small muted', text: '명이 눌렀습니다' })), el('span', { style: 'flex:1' }), name, btn));
  const names = el('div', { class: 'check-names' });
  box.appendChild(names);
  btn.addEventListener('click', async () => {
    const nm = name.value.trim() || '익명';
    try {
      btn.disabled = true;
      await ctx.live.addPost({ block: b.id, kind: 'check', name: nm });
      sessionStorage.setItem(mineKey + ':' + ctx.live.run, '1');
      prefs.set('name', name.value.trim() || prefs.get('name', ''));
      toast('눌렀습니다');
    } catch (e) {
      toast(e.message, true);
      btn.disabled = false;
    }
  });
  return {
    el: box,
    update(posts, ro) {
      big.textContent = String(posts.length);
      const mine = sessionStorage.getItem(mineKey + ':' + (ctx.live ? ctx.live.run : ''));
      btn.disabled = !!mine || ro;
      if (mine) btn.textContent = '눌렀어요 ✓';
      names.replaceChildren(...(ctx.isHost() ? posts.map((p) => el('span', { class: 'pill plain', text: p.name })) : []));
    },
  };
}

function fileRow({ name, url, size, by, note }, extra = []) {
  const acts = el('div', { class: 'fa' });
  if (canPreview(name)) {
    const pv = el('button', { class: 'btn util sm', type: 'button', text: extOf(name).startsWith('htm') ? '열어 보기' : '미리 보기' });
    pv.addEventListener('click', () => previewFile(url, name));
    acts.appendChild(pv);
  }
  acts.appendChild(el('a', { class: 'btn util sm', href: dlHref(url, name), download: name, rel: 'noopener', text: '내려받기' }));
  extra.forEach((x) => acts.appendChild(x));
  const meta = [by, size ? fmtSize(size) : '', note].filter(Boolean).join(' · ');
  return el('div', { class: 'file-row' }, fileIcon(name), el('div', { class: 'fm' }, el('b', { text: name }), meta ? el('span', { text: meta }) : null), acts);
}

function postEl(p, kind, ctx) {
  if (kind === 'file') {
    const extra = [];
    if (ctx.isHost()) {
      const del = el('button', { class: 'btn ghost sm', type: 'button', text: '삭제' });
      del.addEventListener('click', async () => {
        if (!(await ask('이 파일을 목록에서 삭제할까요?', { ok: '삭제', danger: true }))) return;
        try {
          await ctx.live.deletePost(p.id);
          toast('삭제했습니다');
        } catch (e) {
          toast(e.message, true);
        }
      });
      extra.push(del);
    }
    return fileRow({ name: p.title || '파일', url: p.link, size: p.size, by: p.name, note: p.body }, extra);
  }
  const n = el('div', { class: 'post' + (kind === 'upload' ? ' img' : '') });
  if (kind === 'upload') {
    const img = el('img', { src: p.img, alt: `${p.name}의 그림`, loading: 'lazy' });
    n.append(img, el('div', { class: 'cap' }, el('div', { class: 'who', text: p.name })));
    n.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      showPost(p);
    });
  } else {
    n.appendChild(el('div', { class: 'who', text: p.name }));
    if (p.title) n.appendChild(el('div', { class: 'txt ttl', text: p.title }));
    if (p.body) n.appendChild(el('div', { class: 'txt', text: p.body }));
    if (p.link && /^https?:\/\//i.test(p.link)) n.appendChild(el('a', { class: 'lnk', href: p.link, target: '_blank', rel: 'noopener nofollow', text: p.link }));
  }
  if (ctx.isHost()) {
    const del = el('button', { class: 'del', type: 'button', text: '삭제', title: '삭제' });
    del.addEventListener('click', async () => {
      if (!(await ask('이 글을 삭제할까요?', { ok: '삭제', danger: true }))) return;
      try {
        await ctx.live.deletePost(p.id);
        toast('삭제했습니다');
      } catch (e) {
        toast(e.message, true);
      }
    });
    const spot = el('button', { class: 'spot', type: 'button', text: '크게', title: '모든 화면에 크게 띄우기' });
    spot.addEventListener('click', () => ctx.spotlight(p));
    n.append(spot, del);
  }
  return n;
}

export function showPost(p, { onClose, hostClose } = {}) {
  const back = el('div', { class: 'spotlight', role: 'dialog', 'aria-label': `${p.name}의 글` });
  const card = el('div', { class: 'spotlight-card' });
  const x = el('button', { class: 'icon-btn x', type: 'button', 'aria-label': '닫기', text: '✕' });
  if (p.img) card.appendChild(el('img', { src: p.img, alt: '' }));
  card.appendChild(el('div', { class: 'who', text: p.name }));
  if (p.title) card.appendChild(el('div', { class: 'txt', style: 'font-weight:700', text: p.title }));
  if (p.body) card.appendChild(el('div', { class: 'txt', text: p.body }));
  if (p.link && /^https?:\/\//i.test(p.link)) card.appendChild(el('a', { href: p.link, target: '_blank', rel: 'noopener nofollow', text: p.link }));
  if (p.img && p.body) card.appendChild(el('div', { style: 'margin-top:12px' }, copyBtn(p.body, '프롬프트 복사')));
  card.appendChild(x);
  back.appendChild(card);
  const close = () => {
    back.remove();
    onClose && onClose();
  };
  x.addEventListener('click', hostClose || close);
  back.addEventListener('click', (e) => e.target === back && (hostClose || close)());
  document.body.appendChild(back);
  return { close: () => back.remove(), el: back };
}

// ── 실시간 투표 ─────────────────────────────────────
//   ::: poll 질문 {id=poll-1}
//   - 보기 1
//   - 보기 2
//   :::
function liveShell(b, ctx, title, render) {
  const box = el('div', { class: 'live' });
  const count = el('span', { class: 'count' });
  box.appendChild(el('div', { class: 'live-head' }, el('span', { class: 't', text: b.title || title }), count));
  const notice = el('div', { class: 'readonly-note', hidden: true });
  const body = el('div', { class: 'live-body' });
  box.append(notice, body);
  const node = wrap(b, box);
  const draw = () => {
    const live = ctx.live;
    const st = live ? live.status : 'missing';
    const ro = !!(live && live.ended);
    notice.hidden = !(st === 'missing' || st === 'offline' || ro);
    notice.textContent = st === 'missing' ? '참여 기능이 아직 켜지지 않았습니다.' : st === 'offline' ? '연결이 잠시 끊겼습니다. 다시 연결되면 자동으로 이어집니다.' : '연수가 끝나 읽기 전용입니다.';
    render({ body, count, posts: live ? live.postsFor(b.id) : [], ro: ro || st === 'missing', live });
  };
  ctx.registerLive(node, b.id, draw);
  draw();
  return node;
}
const voteKey = (ctx, b) => `ptw2_vote:${ctx.slug}:${b.id}:${ctx.live ? ctx.live.run : ''}`;

function poll(b, ctx) {
  const opts = b.body.split('\n').map((l) => l.match(/^\s*[-*]\s+(.+)$/)).filter(Boolean).map((m) => m[1].trim());
  const intro = b.body.split('\n').filter((l) => l.trim() && !/^\s*[-*]\s+/.test(l)).join('\n');
  const always = b.attrs.result === 'always';
  return liveShell(b, ctx, '투표', ({ body, count, posts, ro, live }) => {
    const mine = localStorage.getItem(voteKey(ctx, b));
    const tally = opts.map(() => 0);
    posts.forEach((p) => {
      const i = +p.body;
      if (i >= 0 && i < opts.length) tally[i]++;
    });
    const total = tally.reduce((a, n) => a + n, 0);
    count.textContent = total ? `${total}명 참여` : '';
    const showResult = mine != null || always || ctx.isHost() || ro;
    const kids = [];
    if (intro) kids.push(md(intro));
    const list = el('div', { class: 'poll' });
    opts.forEach((o, i) => {
      const pct = total ? Math.round((tally[i] / total) * 100) : 0;
      const row = el(
        'button',
        { class: 'poll-opt' + (String(i) === mine ? ' mine' : '') + (showResult ? ' shown' : ''), type: 'button', disabled: mine != null || ro || !live },
        el('span', { class: 'bar', style: `width:${showResult ? pct : 0}%;background:${STICKERS[i % STICKERS.length]}` }),
        el('span', { class: 'lbl', text: o }),
        showResult ? el('span', { class: 'n', text: `${pct}% · ${tally[i]}` }) : null
      );
      row.addEventListener('click', async () => {
        if (localStorage.getItem(voteKey(ctx, b)) != null) return;
        try {
          [...list.children].forEach((x) => (x.disabled = true));
          await live.addPost({ block: b.id, kind: 'answer', name: prefs.get('name', '') || '익명', body: String(i) });
          localStorage.setItem(voteKey(ctx, b), String(i));
          toast('투표했습니다');
        } catch (e) {
          toast(e.message, true);
        } finally {
          live.emit('posts', {});
        }
      });
      list.appendChild(row);
    });
    kids.push(list);
    if (!showResult) kids.push(el('p', { class: 'small muted', style: 'margin:10px 0 0', text: '고르면 결과가 보입니다.' }));
    body.replaceChildren(...kids);
  });
}

// ── 워드클라우드 ────────────────────────────────────
//   ::: words 오늘 연수를 한 단어로? {id=words-1 max=3}
function words(b, ctx) {
  const max = Math.max(1, Math.min(10, Number(b.attrs.max) || 3));
  let built = false;
  let form, input, sendBtn, left, cloudBox;
  return liveShell(b, ctx, '한 단어로 답하기', ({ body, count, posts, ro, live }) => {
    const sentKey = voteKey(ctx, b);
    const sent = () => +(localStorage.getItem(sentKey) || 0);
    if (!built) {
      // 입력칸은 한 번만 만들고, 새 응답이 와도 구름만 다시 그립니다(입력 중 커서 유지).
      built = true;
      input = el('input', { type: 'text', maxlength: 20, placeholder: '단어 하나', 'aria-label': '단어' });
      sendBtn = el('button', { class: 'btn primary', type: 'submit', text: '보내기' });
      left = el('span', { class: 'small muted' });
      form = el('form', { class: 'words-form' }, input, sendBtn, left);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const w = input.value.trim();
        if (!w) return;
        if (sent() >= max) return toast(`최대 ${max}번까지 보낼 수 있어요`, true);
        try {
          sendBtn.disabled = true;
          await ctx.live.addPost({ block: b.id, kind: 'answer', name: prefs.get('name', '') || '익명', body: w.slice(0, 20) });
          localStorage.setItem(sentKey, String(sent() + 1));
          if (input.value.trim() === w) input.value = '';
        } catch (err) {
          toast(err.message, true);
        } finally {
          sendBtn.disabled = false;
          ctx.live.emit('posts', {});
          input.focus();
        }
      });
      cloudBox = el('div', { class: 'cloud', 'aria-label': '응답 단어 모음', 'aria-live': 'polite' });
      body.replaceChildren(...[b.body.trim() ? md(b.body) : null, form, cloudBox].filter(Boolean));
    }
    form.hidden = ro || !live;
    const done = sent() >= max;
    input.disabled = done;
    sendBtn.disabled = done;
    left.textContent = done ? '모두 보냈어요. 고마워요!' : `${max - sent()}번 더 보낼 수 있어요`;
    const freq = new Map();
    posts.forEach((p) => {
      const w = String(p.body || '').trim().replace(/[.,!?~"'()]/g, '').slice(0, 20);
      if (!w) return;
      const k = w.toLowerCase();
      const cur = freq.get(k) || { w, n: 0 };
      cur.n++;
      freq.set(k, cur);
    });
    const list = [...freq.values()].sort((a, b2) => b2.n - a.n).slice(0, 80);
    count.textContent = posts.length ? `${posts.length}개` : '';
    const top = list[0] ? list[0].n : 1;
    const ordered = [];
    list.forEach((x, i) => (i % 2 ? ordered.push(x) : ordered.unshift(x)));
    cloudBox.replaceChildren(
      ...(ordered.length
        ? ordered.map((x) => el('span', { class: 'cw', title: `${x.n}명`, style: `font-size:${(15 + (x.n / top) * 33).toFixed(0)}px;color:${STEP_COLORS[hashStr(x.w) % STEP_COLORS.length]};font-weight:${x.n === top ? 700 : 600}`, text: x.w }))
        : [el('div', { class: 'live-empty', text: '아직 올라온 단어가 없습니다.' })])
    );
  });
}
// ── 질문함 + 공감 ──────────────────────────────────
//   ::: questions 궁금한 점을 남겨 주세요 {id=qna}
// 질문은 이 블록 id 로, 공감은 `<id>~v`, 진행자의 '답변함' 표시는 `<id>~a` 로 저장합니다(모두 answer 종류).
function questions(b, ctx) {
  const vId = b.id + '~v';
  const aId = b.id + '~a';
  let built = false;
  let input, nameIn, sendBtn, listBox, last = 0;
  const voteKey2 = (qid) => `ptw2_qv:${ctx.slug}:${ctx.live ? ctx.live.run : ''}:${qid}`;
  return liveShell(b, ctx, '질문함', ({ body, count, posts, ro, live }) => {
    if (!built) {
      built = true;
      input = el('textarea', { maxlength: 300, placeholder: '궁금한 점을 적어 주세요', 'aria-label': '질문', style: 'min-height:64px' });
      nameIn = el('input', { type: 'text', maxlength: 40, placeholder: '이름 (비우면 익명)', 'aria-label': '이름', style: 'max-width:220px' });
      sendBtn = el('button', { class: 'btn primary', type: 'submit', text: '질문 올리기' });
      const form = el('form', { class: 'qna-form' }, input, el('div', { class: 'acts' }, nameIn, el('span', { style: 'flex:1' }), sendBtn));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const q = input.value.trim();
        if (!q) return toast('질문을 적어 주세요', true);
        if (Date.now() - last < 8000) return toast('잠시 후 다시 올려 주세요', true);
        try {
          sendBtn.disabled = true;
          await ctx.live.addPost({ block: b.id, kind: 'answer', name: nameIn.value.trim() || '익명', body: q });
          last = Date.now();
          if (input.value.trim() === q) input.value = '';
          toast('질문을 올렸습니다');
        } catch (err) {
          toast(err.message, true);
        } finally {
          sendBtn.disabled = false;
        }
      });
      listBox = el('div', { class: 'qna-list' });
      body.replaceChildren(...[b.body.trim() ? md(b.body) : null, form, listBox].filter(Boolean));
      body._form = form;
    }
    body._form.hidden = ro || !live;
    const votes = {};
    (live ? live.postsFor(vId) : []).forEach((v) => (votes[v.body] = (votes[v.body] || 0) + 1));
    const answered = {};
    (live ? live.postsFor(aId) : []).forEach((a) => (answered[a.body] = a.id));
    const qs = posts
      .map((p) => ({ p, n: votes[String(p.id)] || 0, done: !!answered[String(p.id)] }))
      .sort((x, y) => x.done - y.done || y.n - x.n || x.p.id - y.p.id);
    count.textContent = posts.length ? `질문 ${posts.length}개` : '';
    if (!qs.length) return listBox.replaceChildren(el('div', { class: 'live-empty', text: '아직 질문이 없습니다. 첫 질문을 남겨 주세요!' }));
    listBox.replaceChildren(
      ...qs.map(({ p, n, done }) => {
        const mine = localStorage.getItem(voteKey2(p.id));
        const vote = el('button', { class: 'qna-vote' + (mine ? ' on' : ''), type: 'button', 'aria-pressed': String(!!mine), title: mine ? '공감했어요' : '나도 궁금해요', disabled: !!mine || ro || !live || done }, el('span', { text: '👍' }), el('b', { text: String(n) }));
        vote.addEventListener('click', async () => {
          if (localStorage.getItem(voteKey2(p.id))) return;
          try {
            vote.disabled = true;
            await live.addPost({ block: vId, kind: 'answer', name: '익명', body: String(p.id) });
            localStorage.setItem(voteKey2(p.id), '1');
          } catch (e) {
            toast(e.message, true);
            vote.disabled = false;
          } finally {
            live.emit('posts', {});
          }
        });
        const row = el('div', { class: 'qna-q' + (done ? ' done' : '') }, vote, el('div', { class: 'qt' }, el('div', { class: 'txt', text: p.body }), el('div', { class: 'who', text: (done ? '✓ 답변함 · ' : '') + p.name })));
        if (ctx.isHost()) {
          const acts = el('div', { class: 'qa' });
          const spot = el('button', { class: 'btn ghost sm', type: 'button', text: '크게' });
          spot.addEventListener('click', () => ctx.spotlight({ ...p, title: '질문' }));
          const mark = el('button', { class: 'btn ghost sm', type: 'button', text: done ? '되돌리기' : '답변함' });
          mark.addEventListener('click', async () => {
            try {
              if (done) await live.deletePost(answered[String(p.id)]);
              else await live.addPost({ block: aId, kind: 'answer', name: '진행자', body: String(p.id) });
            } catch (e) {
              toast(e.message, true);
            }
          });
          const del = el('button', { class: 'btn ghost sm', type: 'button', text: '삭제' });
          del.addEventListener('click', async () => {
            if (!(await ask('이 질문을 삭제할까요?', { ok: '삭제', danger: true }))) return;
            try {
              await live.deletePost(p.id);
            } catch (e) {
              toast(e.message, true);
            }
          });
          acts.append(spot, mark, del);
          row.appendChild(acts);
        }
        return row;
      })
    );
  });
}

function hashStr(s) {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

// 내려받기 상자: 수업 폴더 안 파일(또는 주소)을 목록으로
//   files/interview-me.md | interview-me 스킬 | 원본 그대로
function download(b, ctx) {
  const list = el('div', { class: 'files' });
  b.body.split('\n').forEach((raw) => {
    const line = raw.replace(/^\s*[-*]\s*/, '').trim();
    if (!line) return;
    const [path, label, note] = line.split('|').map((x) => x.trim());
    const url = resolve(path, ctx);
    const name = label || path.split('/').pop();
    const row = fileRow({ name: /\.[a-z0-9]+$/i.test(name) ? name : `${name}.${extOf(path)}`, url, note });
    row.querySelector('.fm b').textContent = label || name;
    list.appendChild(row);
    if (!/^https?:/.test(path)) {
      fetch(url, { method: 'HEAD' })
        .then((r) => {
          const n = +r.headers.get('content-length');
          const span = row.querySelector('.fm span') || row.querySelector('.fm').appendChild(el('span'));
          if (!r.ok) span.textContent = '파일을 찾지 못했습니다';
          else if (n) span.textContent = [fmtSize(n), note].filter(Boolean).join(' · ');
        })
        .catch(() => {});
    }
  });
  return wrap(b, titleEl(b), list);
}

const RENDERERS = { md: mdBlock, card: renderCard, prompt, callout, steps: stepsBlock, compare, tabs, toggle: tabs, reveal, quiz, flip, slider, builder, embed, html: embed, image, video, qr, note, answer: liveBlock, board: liveBlock, upload: liveBlock, check: liveBlock, file: liveBlock, download, poll, words, questions };
export const LIVE_TYPES = new Set(['answer', 'board', 'upload', 'check', 'file', 'poll', 'words', 'questions']);
export const BLOCK_TYPES = Object.keys(RENDERERS);

export function renderBlock(b, ctx) {
  const f = RENDERERS[b.type];
  if (!f) return el('div', { class: 'blk callout warn' }, el('div', { class: 'md', text: `알 수 없는 블록: ${b.type}` }));
  try {
    return f(b, ctx);
  } catch (e) {
    console.error(e);
    return el('div', { class: 'blk callout warn' }, el('div', { class: 'md', text: `블록을 그리지 못했습니다(${b.type}): ${e.message}` }));
  }
}
