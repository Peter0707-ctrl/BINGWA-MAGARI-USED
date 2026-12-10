// Build ID is stamped automatically by vite.config.ts on every production build.
// Each deploy produces a byte-different sw.js and a fresh cache namespace.
const BUILD_ID = '__BINGWA_BUILD_ID__';
const CACHE_NAME = `bingwa-hub-${BUILD_ID}`;

const SHELL_ASSETS = [
  '/index.html',
  '/pwa-early.js',
  '/manifest.webmanifest',
  '/favicon.png',
  '/bingwa-logo.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          SHELL_ASSETS.map((assetUrl) =>
            fetch(new Request(assetUrl, { cache: 'reload' }))
              .then((res) => {
                if (res && res.status === 200) {
                  return cache.put(assetUrl, res);
                }
                return undefined;
              })
              .catch(() => undefined)
          )
        )
      )
      .catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (type === 'CLEAR_OLD_CACHES') {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .catch(() => undefined)
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept dev endpoints, API calls, version checks, or the SW script itself
  if (
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/') ||
    url.pathname.startsWith('/api/') ||
    url.pathname === '/version.json' ||
    url.pathname === '/sw.js'
  ) {
    return;
  }

  // 1. HTML navigations: always bypass HTTP cache to fetch newest index.html on refresh,
  //    falling back to cached /index.html only when completely offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(request.url, { cache: 'no-cache' }))
        .then((response) => {
          const ct = response.headers.get('content-type') || '';
          if (response && response.status === 200 && ct.includes('text/html')) {
            const copy = response.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put('/index.html', copy))
              .catch(() => undefined);
          }
          return response;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  // 2. Manifest & unhashed shell files: network-first bypassing HTTP cache
  const isUnhashedShell =
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/pwa-early.js' ||
    url.pathname === '/index.html' ||
    url.pathname === '/';

  event.respondWith(
    fetch(isUnhashedShell ? new Request(request.url, { cache: 'no-cache' }) : request)
      .then((response) => {
        if (response && response.status === 200) {
          const ct = response.headers.get('content-type') || '';
          const isCodeAsset =
            url.pathname.endsWith('.js') ||
            url.pathname.endsWith('.mjs') ||
            url.pathname.endsWith('.css');
          // Never cache an HTML fallback under a .js/.css URL
          if (!(isCodeAsset && ct.includes('text/html'))) {
            const copy = response.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined);
          }
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});
