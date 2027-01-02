// Lets Book Moves open without a connection once installed (or visited).
// Pages, code and data: the network first, so updates arrive straight away; the saved copy when offline.
// The chess engine (large, never changes under the same name): the saved copy first.
// Your saved work lives in the browser's storage, not here; this only keeps copies of the site's files.

const CACHE = 'book-moves-files-v1';
const CORE = ['./', 'index.html', 'css/style.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/coach.svg', 'data/puzzles.json', 'data/think.json', 'data/openings.json', 'data/replies.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('book-moves-files-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // other sites: the browser as usual
  if (url.pathname.includes('/engine/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; })));
    return;
  }
  // cache: 'no-cache' asks the site whether each file has changed, so an update shows on the next reload
  // (GitHub Pages otherwise lets the browser reuse files for 10 minutes).
  e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
