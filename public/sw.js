// Nasdaqia Tactics Online — Lightweight offline shell Service Worker
// Respects relative scope so it works on both localhost (/) and GitHub Pages (/nasdaqia-tactics-online/).

const CACHE_NAME = 'nasdaqia-shell-v10';

const resolveScopeUrl = (relPath) => new URL(relPath, self.registration.scope).toString();

const SHELL_PATHS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.ico',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './data/game_config.json',
  './data/units.json',
  './data/signatures.json',
  './data/executives.json',
  './data/goddesses.json',
  './data/tiles.json',
  './data/maps/index.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          SHELL_PATHS.map((p) => cache.add(new Request(resolveScopeUrl(p), { cache: 'reload' })))
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('nasdaqia-shell-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.href.startsWith(self.registration.scope)) return;

  // Always network-first for all canonical/live /data/*.json manifests and HTML navigations
  const isDataJson = url.pathname.includes('/data/') && url.pathname.endsWith('.json');
  const isNavigation = request.mode === 'navigate';

  if (isDataJson || isNavigation) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(request).then((cached) => cached || (isNavigation ? caches.match(resolveScopeUrl('./index.html')) : Response.error())))
    );
    return;
  }

  // Stale-while-revalidate for static assets & canonical JSONs
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkPromise = fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkPromise;
    })
  );
});
