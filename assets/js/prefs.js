// 브라우저(localStorage)에만 저장하는 개인 설정·진행률·즐겨찾기. DB 를 쓰지 않습니다.
const KEY = 'ptw2';

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    return {};
  }
}
let data = load();
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {}
}

export const prefs = {
  get(k, d) {
    return data[k] ?? d;
  },
  set(k, v) {
    data[k] = v;
    save();
  },
  // 진행률: lesson → { stepId: true }
  seen(lesson) {
    return (data.seen && data.seen[lesson]) || {};
  },
  markSeen(lesson, stepId) {
    data.seen = data.seen || {};
    const s = (data.seen[lesson] = data.seen[lesson] || {});
    if (!s[stepId]) {
      s[stepId] = true;
      save();
    }
  },
  resetSeen(lesson) {
    if (data.seen) delete data.seen[lesson];
    save();
  },
  // 즐겨찾기: [{lesson, id, title}]
  favs() {
    return data.favs || [];
  },
  isFav(lesson, id) {
    return (data.favs || []).some((f) => f.lesson === lesson && f.id === id);
  },
  toggleFav(lesson, id, title, step) {
    data.favs = data.favs || [];
    const i = data.favs.findIndex((f) => f.lesson === lesson && f.id === id);
    if (i >= 0) data.favs.splice(i, 1);
    else data.favs.push({ lesson, id, title, step, at: Date.now() });
    save();
    return i < 0;
  },
  // 체크 목록(steps 블록 안 항목)
  ticks(lesson, blockId) {
    return (data.ticks && data.ticks[lesson + ':' + blockId]) || {};
  },
  setTick(lesson, blockId, i, v) {
    data.ticks = data.ticks || {};
    const k = lesson + ':' + blockId;
    const t = (data.ticks[k] = data.ticks[k] || {});
    if (v) t[i] = true;
    else delete t[i];
    save();
  },
};

export function applyPrefs() {
  const root = document.documentElement;
  const theme = prefs.get('theme', 'auto');
  const dark = theme === 'dark' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.size = prefs.get('size', 'm');
}

matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyPrefs);
