const CACHE_VERSION = 'rito-v2';
const DATA_CACHE = 'rito-data-v1';

self.addEventListener('install', (event) => {
  const scopeUrl = new URL('./', self.registration.scope);
  const coreAssets = [
    scopeUrl.href,
    new URL('index.html', scopeUrl).href,
    new URL('manifest.webmanifest', scopeUrl).href,
    new URL('pwa-192x192.png', scopeUrl).href,
    new URL('pwa-512x512.png', scopeUrl).href,
    new URL('apple-touch-icon.png', scopeUrl).href,
    new URL('favicon-32x32.png', scopeUrl).href,
    new URL('assets/aistudio/Gemini_Generated_Image_p45fqfp45fqfp45f_54ff0a91.jpg', scopeUrl).href,
  ];

  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => {
      return Promise.allSettled(coreAssets.map((url) => cache.add(url)));
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_VERSION && key !== DATA_CACHE)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept CartoDB map tiles — let browser HTTP cache handle them directly
  if (url.hostname.endsWith('basemaps.cartocdn.com')) {
    return;
  }

  // Only handle same-origin requests
  if (url.origin !== self.location.origin) {
    return;
  }

  const isHtml =
    request.mode === 'navigate' ||
    (request.headers.get('accept') || '').includes('text/html') ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('.html');

  const isDataJson = url.pathname.includes('/data/') && url.pathname.endsWith('.json');

  // Network-first for HTML and data/*.json
  if (isHtml || isDataJson) {
    const cacheName = isDataJson ? DATA_CACHE : CACHE_VERSION;
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const clone = response.clone();
            caches.open(cacheName).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          if (isHtml) {
            const scopeUrl = new URL('./', self.registration.scope).href;
            const fallback = await caches.match(scopeUrl);
            if (fallback) return fallback;
          }
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        })
    );
    return;
  }

  // Stale-While-Revalidate for static own assets
  event.respondWith(
    caches.open(CACHE_VERSION).then(async (cache) => {
      const cached = await cache.match(request);
      const networkPromise = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            cache.put(request, response.clone());
          }
          return response;
        })
        .catch(() => null);

      return cached || (await networkPromise) || new Response('', { status: 404 });
    })
  );
});
