const CACHE = 'steamlink-shell-v8';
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
  './stream-prefs.js',
  './manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/vendor-steamlink/')) return;
  event.respondWith(
    fetch(event.request).then((response) => {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {});
      return response;
    }).catch(() => caches.match(event.request)),
  );
});
