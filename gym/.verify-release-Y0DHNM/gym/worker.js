// cacheName and shell are injected at build time. Wait for old tabs to close
// before replacing the cached bundle they rely on.
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(shell)));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(
    names.filter((name) => name.startsWith('raqib-gym-') && name !== cacheName).map((name) => caches.delete(name)),
  )));
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.search || !shell.includes(url.pathname)) return;
  event.respondWith(caches.open(cacheName).then(async (cache) => (await cache.match(event.request)) ?? fetch(event.request)));
});
