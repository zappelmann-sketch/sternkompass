const CACHE = 'sternkompass-0.0.5';
const scope = new URL(self.registration.scope);
const index = new URL('index.html', scope).href;
const assets = new Set([
  'index.html', 'icon.svg', 'manifest.webmanifest', 'css/app.css',
  'js/kern/app.mjs', 'js/himmel/jupiter.mjs', 'js/grafik/himmel.mjs',
  'vendor/astronomy.mjs',
].map((path) => new URL(path, scope).href));

self.addEventListener('install', (event) => {
  const requests = Array.from(assets, (url) => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
  // Leave the previous worker in charge while its app windows are open.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith('sternkompass-') && key !== CACHE)
      .map((key) => caches.delete(key)),
  )));
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  url.search = '';
  const key = event.request.mode === 'navigate' && url.href === scope.href ? index : url.href;
  if (!assets.has(key)) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    return (await cache.match(key)) || Response.error();
  }));
});
