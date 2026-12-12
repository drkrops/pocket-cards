const VERSION = 'pocket-cards-v1.2.0';
const FILES = ['/', '/index.html', '/style.css', '/app.js', '/core.js', '/merge.js', '/scheduler.js', '/import-worker.js', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/vendor/fflate.js', '/vendor/fzstd.js', '/vendor/sql-wasm.js', '/vendor/sql-wasm.wasm', '/vendor/fsrs.js'];
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(VERSION);
  await cache.addAll(FILES);
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('pocket-cards-') && key !== VERSION) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (!FILES.includes(url.pathname) && event.request.mode !== 'navigate') return;
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(event.request.mode === 'navigate' ? '/' : url.pathname);
    return hit || fetch(event.request);
  })());
});
self.addEventListener('message', event => {
  if (event.data === 'CHECK_OFFLINE') event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    const results = await Promise.all(FILES.map(url => cache.match(url)));
    event.ports[0]?.postMessage({ready: results.every(Boolean), version: VERSION});
  })());
});
