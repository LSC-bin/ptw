// 오프라인 대비: 한 번 연 페이지와 수업 파일·그림을 저장해 두고, 연결이 끊기면 저장본을 보여 줍니다.
// 수업 파일은 항상 새로 받아 보고(network-first), 실패할 때만 저장본을 씁니다.
const VERSION = 'ptw2-v15';
const CORE = ['./', 'index.html', 'lesson.html', 'assets/css/app.css', 'assets/icon.svg', 'assets/vendor/marked.esm.js', 'assets/vendor/qrcode.js', 'assets/js/config.js', 'assets/js/parse.js', 'assets/js/md.js', 'assets/js/prefs.js', 'assets/js/live.js', 'assets/js/rt.js', 'assets/js/follow.js', 'assets/js/gate.js', 'assets/js/blocks.js', 'assets/js/lesson.js', 'assets/js/home.js', 'lessons/index.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Supabase(실시간 참여)는 저장하지 않습니다.
  if (url.hostname.endsWith('supabase.co') && !url.pathname.includes('/storage/v1/object/public/')) return;
  const sameOrigin = url.origin === location.origin;
  const isFont = /fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net/.test(url.hostname);
  if (!sameOrigin && !isFont && !url.pathname.includes('/storage/v1/object/public/')) return;

  // 페이지·수업 파일(수업 폴더의 그림 포함)·목록·스크립트는 새로 받고, 실패하면 저장본(캐시 키에서 검색어 무시)
  if (sameOrigin && (req.mode === 'navigate' || /\.(md|json|html|js|css)$/.test(url.pathname) || url.pathname.endsWith('/') || url.pathname.includes('/lessons/'))) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: req.mode === 'navigate' }).then((r) => r || caches.match('index.html')))
    );
    return;
  }
  // 그림·글꼴은 저장본 먼저
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok || res.type === 'opaque') {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
    )
  );
});
