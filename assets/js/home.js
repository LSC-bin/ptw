// 첫 화면: 강의 이름(코드)으로 들어가기, 공개 강의 목록, 최근 본 강의, 즐겨찾기, 검색
import { el, toast } from './md.js';
import { prefs, applyPrefs } from './prefs.js';
import { parseLesson } from './parse.js';
import { STICKERS, stickers } from './blocks.js';
import { CONFIG } from './config.js';
import { findByCode, grantPass } from './gate.js';

applyPrefs();
const app = document.getElementById('app');
let INDEX = [];

main().catch((e) => {
  app.replaceChildren(el('div', { class: 'wrap err-box' }, el('div', { class: 'panel', text: e.message })));
});

async function main() {
  const r = await fetch('lessons/index.json', { cache: 'no-cache' });
  INDEX = r.ok ? await r.json() : [];
  render();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

function render() {
  const input = el('input', { type: 'text', placeholder: '강의 이름을 입력하세요', 'aria-label': '강의 이름', autocomplete: 'off', enterkeyhint: 'go' });
  const err = el('div', { class: 'enter-err', role: 'alert' });
  const go = el('button', { class: 'btn primary', type: 'submit', text: '들어가기' });
  const form = el('form', { class: 'enter' }, input, go);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (e.isComposing) return;
    if (!input.value.trim()) return (err.textContent = '강의 이름을 입력해 주세요.');
    const hit = await findByCode(INDEX, input.value);
    if (!hit) return (err.textContent = '일치하는 강의를 찾을 수 없습니다.');
    grantPass(hit.slug);
    location.href = `lesson.html?l=${hit.slug}`;
  });

  const hero = el(
    'section',
    { class: 'hero home-hero' },
    stickers(9, 3),
    el('div', { class: 'wrap' }, el('div', { class: 'eyebrow', text: 'TEACHER AI TRAINING' }), el('h1', { text: CONFIG.siteName }), el('p', { class: 'lead', text: '연수에서 안내받은 강의 이름을 입력하면 수업 페이지가 열립니다. 연수가 끝난 뒤에도 같은 주소로 다시 보며 따라 하실 수 있습니다.' }), form, err)
  );

  const visited = prefs.get('visited', []);
  // 비공개 강의는 최근 목록·즐겨찾기·검색에 보이지 않습니다(강의 이름을 입력해야만 열림).
  const isListed = (slug) => !!INDEX.find((x) => x.slug === slug && x.listed);
  const recent = visited.map((s) => INDEX.find((x) => x.slug === s && x.listed)).filter(Boolean);
  const listed = INDEX.filter((x) => x.listed);
  const main = el('main', { id: 'main' });

  if (recent.length) main.appendChild(section('최근 본 강의', grid(recent)));
  if (listed.length) main.appendChild(section('공개 강의', grid(listed)));
  const favs = prefs.favs().filter((f) => isListed(f.lesson));
  if (favs.length) {
    main.appendChild(
      section(
        '즐겨찾기',
        el('div', { class: 'search-results' }, favs.slice().reverse().map((f) => el('a', { class: 'sr', href: `lesson.html?l=${f.lesson}#${f.step || ''}` }, el('div', { class: 'where', text: titleOf(f.lesson) }), el('div', { class: 'ttl', text: f.title || '(제목 없음)' }))))
      )
    );
  }
  main.appendChild(section('자료 검색', searchBox(), el('p', { class: 'small muted', text: '공개 강의 안에서 찾습니다.' })));

  const footer = el('footer', { class: 'footer' }, el('div', { class: 'wrap' }, el('div', {}, '예전 연수 페이지는 ', el('a', { href: 'legacy/', text: '이전 버전' }), '에서 볼 수 있습니다.')));
  app.replaceChildren(hero, main, footer);
}

function titleOf(slug) {
  return (INDEX.find((x) => x.slug === slug) || {}).title || slug;
}
function section(title, ...kids) {
  return el('section', { class: 'section wrap', style: 'max-width:1080px' }, el('h2', { text: title }), ...kids);
}
function grid(items) {
  return el(
    'div',
    { class: 'lesson-grid' },
    items.map((x, i) => {
      const band = el('div', { class: 'band', style: `background:${x.color || '#f6f5f4'}` });
      for (let k = 0; k < 3; k++) band.appendChild(el('i', { style: `background:${STICKERS[(i * 3 + k) % STICKERS.length]};left:${16 + k * 30}px;top:${14 + (k % 2) * 10}px;border-radius:${k % 2 ? '50%' : '8px'}` }));
      return el(
        'a',
        { class: 'lesson-card', href: `lesson.html?l=${x.slug}` },
        band,
        el('div', { class: 'body' }, el('h3', { text: x.title }), x.subtitle ? el('div', { class: 'desc', text: x.subtitle }) : null, el('div', { class: 'meta' }, [x.date, x.duration || (x.steps ? `${x.steps}단계` : '')].filter(Boolean).map((t) => el('span', { class: 'pill plain', text: t }))))
      );
    })
  );
}

let corpus = null;
async function loadCorpus() {
  if (corpus) return corpus;
  const targets = INDEX.filter((x) => x.listed);
  corpus = [];
  await Promise.all(
    targets.map(async (x) => {
      try {
        const t = await (await fetch(`lessons/${x.slug}/lesson.md`)).text();
        const L = parseLesson(t);
        L.steps.forEach((s) =>
          s.blocks.forEach((b) => {
            const text = `${b.title || ''}\n${b.body || ''}`;
            corpus.push({ slug: x.slug, lesson: x.title, step: s.id, stepTitle: s.title, title: b.title || (b.body.match(/^#+\s*(.+)$/m) || [])[1] || s.title, text, id: b.id });
          })
        );
      } catch {}
    })
  );
  return corpus;
}
function searchBox() {
  const q = el('input', { type: 'search', placeholder: '예: 채점기준표, MCP, 학부모 안내문', 'aria-label': '검색어' });
  const out = el('div', { class: 'search-results' });
  let t;
  q.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const term = q.value.trim().toLowerCase();
      if (term.length < 2) return out.replaceChildren();
      const c = await loadCorpus();
      const hits = c.filter((d) => d.text.toLowerCase().includes(term)).slice(0, 40);
      out.replaceChildren(
        ...(hits.length
          ? hits.map((h) => {
              const i = h.text.toLowerCase().indexOf(term);
              const from = Math.max(0, i - 40);
              const snip = h.text.slice(from, i + term.length + 60).replace(/[#*`>|]/g, ' ').replace(/\s+/g, ' ');
              const s = el('div', { class: 'snip' });
              const j = snip.toLowerCase().indexOf(term);
              s.append((from ? '…' : '') + snip.slice(0, j), el('mark', { text: snip.slice(j, j + term.length) }), snip.slice(j + term.length) + '…');
              return el('a', { class: 'sr', href: `lesson.html?l=${h.slug}#${h.step}` }, el('div', { class: 'where', text: `${h.lesson} › ${h.stepTitle}` }), el('div', { class: 'ttl', text: h.title.replace(/^#+\s*/, '') }), s);
            })
          : [el('p', { class: 'muted', text: '찾는 내용이 없습니다.' })])
      );
    }, 220);
  });
  return el('div', {}, el('div', { class: 'search-box' }, q), out);
}
