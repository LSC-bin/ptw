import { marked } from '../vendor/marked.esm.js';

marked.setOptions({ gfm: true, breaks: true });

// 수업 파일은 저장소 안의 신뢰된 내용이므로 HTML 을 그대로 허용합니다.
// 참여자가 올린 글은 절대 이 함수로 그리지 않습니다(textContent 사용).
export function mdToHtml(src) {
  return marked.parse(String(src || ''));
}

export function mdInto(el, src) {
  el.innerHTML = mdToHtml(src);
  decorate(el);
  return el;
}

// 코드 블록마다 작은 복사 버튼을 붙입니다.
export function decorate(root) {
  root.querySelectorAll('pre').forEach((pre) => {
    if (pre.querySelector('.copy-mini')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'copy-mini';
    b.textContent = '복사';
    b.addEventListener('click', () => copyText(pre.querySelector('code')?.innerText ?? pre.innerText, b));
    pre.appendChild(b);
  });
  root.querySelectorAll('a[href^="http"]').forEach((a) => {
    a.target = '_blank';
    a.rel = 'noopener';
  });
  const base = document.documentElement.dataset.base || '';
  root.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (base && src && !/^(https?:|data:|\/|#)/.test(src)) img.setAttribute('src', base + src);
    img.loading = 'lazy';
    img.addEventListener('click', () => openLightbox(img.src, img.alt));
  });
}

export async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  if (btn) {
    const old = btn.textContent;
    btn.textContent = '복사됨';
    btn.classList.add('done');
    setTimeout(() => {
      btn.textContent = old;
      btn.classList.remove('done');
    }, 1400);
  }
  toast('복사했습니다');
}

// 카드 복사: 코드 울타리가 있으면 그 안쪽만, 없으면 본문 글 전체
export function copyPayload(src) {
  const blocks = [...String(src).matchAll(/^\s*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\s*\1\s*$/gm)].map((m) => m[2]);
  if (blocks.length) return blocks.join('\n\n');
  const tmp = document.createElement('div');
  tmp.innerHTML = mdToHtml(src);
  return tmp.innerText.trim();
}

let toastTimer;
export function toast(msg, bad) {
  let t = document.querySelector('.toast');
  if (!t) {
    t = document.createElement('div');
    t.className = 'toast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.toggle('bad', !!bad);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

export function openLightbox(src, alt) {
  const box = el('div', { class: 'lightbox', role: 'dialog', 'aria-label': alt || '크게 보기' });
  const img = el('img', { src, alt: alt || '' });
  box.appendChild(img);
  box.addEventListener('click', () => box.remove());
  document.addEventListener('keydown', function esc(e) {
    if (e.key === 'Escape') {
      box.remove();
      document.removeEventListener('keydown', esc);
    }
  });
  document.body.appendChild(box);
}

export function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    n.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  }
  return n;
}

// 페이지 안 확인 창. 브라우저 기본 confirm 은 여러 번 띄우면 "대화상자 차단"으로 조용히 거절될 수 있어 쓰지 않습니다.
export function ask(message, { ok = '확인', danger = false } = {}) {
  return new Promise((resolve) => {
    const back = el('div', { class: 'modal-back', style: 'z-index:97' });
    const yes = el('button', { class: 'btn primary' + (danger ? ' danger' : ''), type: 'button', text: ok });
    const no = el('button', { class: 'btn', type: 'button', text: '취소' });
    const box = el('div', { class: 'modal', role: 'alertdialog', 'aria-modal': 'true' }, el('p', { style: 'white-space:pre-line;margin:0', text: message }), el('div', { class: 'acts' }, no, yes));
    back.appendChild(box);
    const done = (v) => {
      back.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') done(false);
    };
    yes.addEventListener('click', () => done(true));
    no.addEventListener('click', () => done(false));
    back.addEventListener('click', (e) => e.target === back && done(false));
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(back);
    setTimeout(() => yes.focus(), 20);
  });
}

