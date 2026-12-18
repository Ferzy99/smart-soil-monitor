/* SMART SOIL MONITOR - Service Worker
 * - Halaman & aset : jaringan dulu (selalu terbaru), cadangan dari cache saat offline.
 * - /api/*         : tidak pernah di-cache (data sensor harus real-time).
 * Naikkan VERSION setiap kali Anda mengubah daftar PRECACHE.
 */
const VERSION = 'ssm-v1.0.0';
const CACHE = VERSION + '-static';

const PRECACHE = [
  '/',
  '/offline.html',
  '/manifest.json',
  '/css/style.css',
  '/js/theme.js',
  '/js/app.js',
  '/js/offline.js',
  '/icons/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); }
    );
  });
}

async function networkFirst(req, isNavigation) {
  const cache = await caches.open(CACHE);
  const key = isNavigation ? '/' : req;
  try {
    const res = await withTimeout(fetch(req), 5000);
    if (res && res.ok) cache.put(key, res.clone());
    return res;
  } catch (_) {
    const cached = await cache.match(key, { ignoreSearch: true });
    if (cached) return cached;
    if (isNavigation) {
      const offline = await cache.match('/offline.html');
      if (offline) return offline;
    }
    return Response.error();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch (_) {
    return Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/sw.js') return;

  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, true));
  } else if (url.pathname.startsWith('/icons/')) {
    event.respondWith(cacheFirst(req));
  } else {
    event.respondWith(networkFirst(req, false));
  }
});
