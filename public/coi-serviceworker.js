// GitHub Pages cannot set response headers, so this service worker adds the
// two headers that make a page cross-origin isolated. That enables
// SharedArrayBuffer, which the app uses for interactive stdin, canvas events
// and cooperative wait()/getClick(). Everything remains static and local.
//
// It also caches every same-origin GET so the app works fully offline after the
// first visit (including the large compiler toolchain files). Hashed Vite assets
// are cache-first (their URL changes on update); everything else is served from
// cache immediately and revalidated in the background so updates are picked up
// without blocking offline use.
const CACHE = 'simplecpp-v3';
const ISOLATION_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function withIsolation(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(ISOLATION_HEADERS)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function isImmutable(url) {
  return /\/assets\/.+-[A-Za-z0-9_-]{8,}\./.test(url.pathname);
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Precache the app shell; other assets are cached on first fetch.
    await cache.addAll(['./', './index.html', './coi-serviceworker.js']).catch(() => {});
    // Don't skipWaiting here; the page decides when to activate a new SW so we
    // don't swap versions mid-session.
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      // Keep the current app cache and the toolchain cache; the toolchain is
      // large and managed separately by the compiler/worker warmup.
      if (key === CACHE || key.startsWith('simplecpp-toolchain-')) continue;
      if (key.startsWith('simplecpp-')) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);

    const network = fetch(request).then((response) => {
      if (response && response.ok) cache.put(request, response.clone());
      return withIsolation(response);
    }).catch(() => null);

    if (cached) {
      if (!isImmutable(url)) event.waitUntil(network); // background refresh
      return withIsolation(cached);
    }

    const response = await network;
    if (response) return response;
    if (request.mode === 'navigate') {
      const fallback = await cache.match('./index.html');
      if (fallback) return withIsolation(fallback);
    }
    return new Response('Offline and not cached yet.', { status: 503, statusText: 'Offline' });
  })());
});
