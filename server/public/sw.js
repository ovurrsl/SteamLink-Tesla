const CACHE = 'steamlink-shell-v17';
const VENDOR_CACHE = 'steamlink-vendor-v1';
const SHELL = [
  './',
  './index.html',
  './app.js',
  './theme.js',
  './steamlink-screens.js',
  './webcodecs-player.js',
  './probe.html',
  './probe.js',
  './probe.css',
  './style.css',
  './home.css',
  './steamlink-qss.css',
  './gamepad-map.js',
  './dualsense-hid.js',
  './stream-prefs.js',
  './manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE && key !== VENDOR_CACHE).map((key) => caches.delete(key)))),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname.startsWith('/vendor-steamlink/')) {
    event.respondWith(
      caches.open(VENDOR_CACHE).then(async (cache) => {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        const response = await fetch(event.request);
        if (response && response.ok && response.type === 'basic') {
          cache.put(event.request, response.clone()).catch(() => {});
        }
        return response;
      }).catch(() => fetch(event.request)),
    );
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(async () => (await caches.match(event.request)) || Response.error()),
  );
});
