// Offline cache. Bump VERSION whenever files change so phones pick up the new build.
const VERSION = 'er-v1';
const FILES = [
  './', 'index.html', 'favicon.ico', 'styles.css', 'manifest.webmanifest', 'impressum.html',
  'js/app.js', 'js/matcher.js', 'js/router.js', 'js/guide.js', 'js/map.js', 'js/importer.js',
  'data/lahr-kohler.json', 'data/departments.json', 'vendor/qrcode.js',
  'fonts/fonts.css', 'fonts/inter-latin-400-normal.woff2', 'fonts/inter-latin-500-normal.woff2', 'fonts/inter-latin-600-normal.woff2',
  'fonts/space-grotesk-latin-500-normal.woff2', 'fonts/space-grotesk-latin-700-normal.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first (fresh data when online), cache as fallback in the store.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html')))
  );
});
