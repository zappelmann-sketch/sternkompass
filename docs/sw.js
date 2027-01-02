const CACHE = 'sternkompass-0.5.6';
const scope = new URL(self.registration.scope);
const index = new URL('index.html', scope).href;
const assets = new Set([
  'index.html', 'icon.svg', 'manifest.webmanifest', 'css/app.css',
  'js/himmel/skalen.mjs', 'js/grafik/skalen.mjs',
  'js/kern/app.mjs', 'js/kern/querformat.mjs', 'js/kern/plattform.mjs', 'js/himmel/jupiter.mjs',
  'js/grafik/himmel.mjs', 'js/grafik/globus.mjs', 'js/grafik/sternkarte.mjs',
  'js/himmel/lage.mjs', 'js/himmel/aufnahme.mjs', 'js/himmel/gradnetz.mjs', 'js/himmel/kreiseltest.mjs', 'js/himmel/sterne.mjs', 'js/himmel/planeten.mjs',
  'js/sensoren/ausrichtung.mjs', 'js/himmel/ausrichten.mjs', 'js/kern/peilung.mjs', 'js/kern/testbericht.mjs',
  'js/kern/fotoarchiv.mjs', 'js/kern/zip.mjs', 'js/kern/nachtfoto.mjs',
  'js/sensoren/kamera.mjs', 'js/himmel/kamera.mjs',
  'js/himmel/erkennung.mjs', 'js/himmel/erkennung-worker.mjs',
  'daten/hyg-v41/katalog.mjs', 'daten/hyg-v41/LIZENZ.md',
  'daten/mission-v1/jupiter.jpg', 'daten/mission-v1/io.jpg', 'daten/mission-v1/europa.jpg',
  'daten/mission-v1/ganymed.jpg', 'daten/mission-v1/kallisto.jpg', 'daten/mission-v1/LIZENZ.md',
  'vendor/astronomy.mjs',
].map((path) => new URL(path, scope).href));

self.addEventListener('install', (event) => {
  const requests = Array.from(assets, (url) => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
  // Leave the previous worker in charge while its app windows are open.
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'activate-update') event.waitUntil(self.skipWaiting());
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
