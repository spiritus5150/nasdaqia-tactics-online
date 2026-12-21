// Nasdaqia Tactics Online — Minimal self-healing Service Worker
// Respects relative scope so it works on both localhost (/) and GitHub Pages (/nasdaqia-tactics-online/).

const CACHE_NAME = 'nasdaqia-shell-v13';
const IMMUTABLE_ASSET_RE = /\/assets\/.*-[A-Za-z0-9_-]{8}\.(?:js|css)$/;

const resolveScopeUrl = (relPath) => new URL(relPath, self.registration.scope).toString();

const SHELL_PATHS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.ico',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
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
            .filter((k) => k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // Short-circuit HTTP Range requests (audio streaming / 206 Partial Content) directly to native pipeline
  if (request.headers.has('range')) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.href.startsWith(self.registration.scope)) return;

  // Never intercept or cache audio streams / SFX assets
  if (url.pathname.includes('/assets/audio/') || /\.(?:ogg|mp3|wav)$/i.test(url.pathname)) {
    return;
  }

  // Network-first (no-store) for HTML navigations and /data/*.json so updates land immediately
  const isDataJson = url.pathname.includes('/data/') && url.pathname.endsWith('.json');
  const isNavigation = request.mode === 'navigate';

  if (isDataJson || isNavigation) {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((res) => {
          if (res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches
            .match(request, { ignoreSearch: true })
            .then((cached) => cached || (isNavigation ? caches.match(resolveScopeUrl('./index.html')) : Response.error()))
        )
    );
    return;
  }

  // Immutable content-hashed Vite JS/CSS bundles: Cache-First with network fill
  if (IMMUTABLE_ASSET_RE.test(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const res = await fetch(request);
        if (res.status === 200) {
          cache.put(request, res.clone()).catch(() => {});
        }
        return res;
      })
    );
    return;
  }

  // All remaining static assets (sprites, maps, tiles, icons) use the browser's standard HTTP cache directly.
});
