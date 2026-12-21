// Nasdaqia Tactics Online — Lightweight offline shell Service Worker
// Respects relative scope so it works on both localhost (/) and GitHub Pages (/nasdaqia-tactics-online/).

const CACHE_NAME = 'nasdaqia-shell-v12';
const MEDIA_CACHE_NAME = 'nasdaqia-media-v1';
const MEDIA_CACHE_MAX_ENTRIES = 200;

const IMMUTABLE_ASSET_RE = /\/assets\/.*-[A-Za-z0-9_-]{8}\.(?:js|css)$/;
const RUNTIME_MEDIA_RE = /\/assets\/.*\.(?:webp|png|jpe?g|svg)$/i;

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

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const excess = keys.length - maxEntries;
    await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)));
  } catch {
    // Ignore cache eviction errors
  }
}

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

  // Short-circuit HTTP Range requests (audio streaming / 206 Partial Content) directly to native pipeline
  if (request.headers.has('range')) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.href.startsWith(self.registration.scope)) return;

  // Never intercept or cache audio streams / SFX assets
  if (url.pathname.includes('/assets/audio/') || /\.(?:ogg|mp3|wav)$/i.test(url.pathname)) {
    return;
  }

  // Always network-first for all canonical/live /data/*.json manifests and HTML navigations
  const isDataJson = url.pathname.includes('/data/') && url.pathname.endsWith('.json');
  const isMarketState = url.pathname.endsWith('/data/market_state.json');
  const isNavigation = request.mode === 'navigate';

  if (isDataJson || isNavigation) {
    event.respondWith(
      fetch(request, isMarketState ? { cache: 'no-store' } : undefined)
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

  // Immutable content-hashed Vite JS/CSS bundles: Cache-First with zero background re-fetch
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

  // Runtime media (.webp sprites, maps, tiles): Cache-First in separate bounded LRU cache
  if (RUNTIME_MEDIA_RE.test(url.pathname)) {
    event.respondWith(
      caches.open(MEDIA_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const res = await fetch(request);
        if (res.status === 200) {
          cache
            .put(request, res.clone())
            .then(() => trimCache(MEDIA_CACHE_NAME, MEDIA_CACHE_MAX_ENTRIES))
            .catch(() => {});
        }
        return res;
      })
    );
    return;
  }

  // Stale-while-revalidate for remaining static shell assets (icons, manifest, etc.)
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      const networkPromise = fetch(request)
        .then((res) => {
          if (res.status === 200) {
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
