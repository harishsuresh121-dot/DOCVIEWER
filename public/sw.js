const CACHE = 'docviewer-v6';
const APP_SHELL = [
  '/',
  '/manifest.json',
  '/logos/docviewer-logo-default.png',
  '/fonts/LiberationSerif-Regular.ttf',
  '/fonts/LiberationSerif-Bold.ttf',
  '/fonts/LiberationSerif-Italic.ttf',
  '/fonts/LiberationSerif-BoldItalic.ttf',
  '/fonts/LiberationSans-Regular.ttf',
  '/fonts/LiberationSans-Bold.ttf',
  '/fonts/LiberationSans-Italic.ttf',
  '/fonts/LiberationSans-BoldItalic.ttf',
  '/fonts/LiberationMono-Regular.ttf',
  '/fonts/LiberationMono-Bold.ttf',
  '/fonts/LiberationMono-Italic.ttf',
  '/fonts/LiberationMono-BoldItalic.ttf',
  '/fonts/Carlito-Regular.ttf',
  '/fonts/Carlito-Bold.ttf',
  '/fonts/Carlito-Italic.ttf',
  '/fonts/Carlito-BoldItalic.ttf',
  '/fonts/Caladea-Regular.ttf',
  '/fonts/Caladea-Bold.ttf',
  '/fonts/Caladea-Italic.ttf',
  '/fonts/Caladea-BoldItalic.ttf',
  '/fonts/NotoSans-Regular.ttf',
  '/fonts/NotoSans-Bold.ttf',
  '/fonts/NotoSans-Italic.ttf',
  '/fonts/NotoSans-BoldItalic.ttf',
  '/fonts/NotoSansTamil-Regular.ttf',
  '/fonts/NotoSansTamil-Bold.ttf',
  '/fonts/NotoSerifTamil-Regular.ttf',
  '/fonts/NotoSerifTamil-Bold.ttf',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  // Network-first for HTML navigations so deployments never serve stale index.html
  // referencing deleted hashed JS chunks (e.g., jszip). Falls back to cache offline.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => Response.error())),
  );
});
