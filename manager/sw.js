// オフラインでも開けるように、画面のファイルを保存する（通信できるときは常に最新を取得）
const CACHE = 'hwm-v15';
const SHELL = ['./', './index.html', './css/kit.css?v=12', './css/app.css?v=12', './js/kit.js?v=12', './js/app.js?v=12', './js/store.js', './js/calc.js', './js/model.js', './js/money.js', './js/sync.js', './js/firebase.js', './js/ui.js', './js/forms.js', './js/sheets.js', './js/charts.js', './js/assistant.js', './js/files.js', './js/estimate.js', './js/lines.js', './js/pricelog.js', './js/version.js', './js/views/home.js', './js/views/wedding.js', './js/views/guests.js', './js/views/trip.js', './js/views/funds.js', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('hwm-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.includes('/manager/')) return;
  event.respondWith((async () => {
    try {
      const res = await fetch(req, { cache: 'no-store' });
      if (res.ok) { const c = await caches.open(CACHE); event.waitUntil(c.put(req, res.clone()).catch(() => {})); }
      return res;
    } catch {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') return caches.match('./index.html');
      return Response.error();
    }
  })());
});
