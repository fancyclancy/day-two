// Offline support (Oppslag's pattern). The app shell is served straight from this release's cache, so a
// cold start never waits on the network. Each release has its own SHELL name: bump it whenever a shell
// file changes, and the page switches to the new release the next time the app goes to the background.
// Entries, audio and photos live in IndexedDB, never here. Place names and weather (other origins) are
// left to the network, and so are the Whisper model and its runtime, which transformers.js keeps in its
// own cache ('transformers-cache') after the first download. The transformers.js library itself (a pinned
// jsDelivr URL, fetched by the transcription worker) is kept here in LIB, so transcription works offline.
const LIB = 'daytwo-lib-v1';
const ML = 'https://cdn.jsdelivr.net/npm/maplibre-gl@6.22.0/dist/';   // the map library (js/map.js); tiles stay on the network
const LIB_URLS = ['https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js',
  ML + 'maplibre-gl.mjs', ML + 'maplibre-gl-worker.mjs', ML + 'maplibre-gl.css'];
const SHELL = 'daytwo-shell-v10';
const SHELL_FILES = ['./', 'index.html', 'styles.css', 'day-two-v1.webmanifest',
  'js/app.js', 'js/db.js', 'js/geo.js', 'js/icons.js', 'js/motifs.js',
  'js/voice.js', 'js/transcribe.js', 'js/whisper-worker.js', 'js/map.js',
  'js/photos.js', 'js/zip.js', 'js/backup.js', 'js/lock.js', 'js/prompts.js', 'js/wisdom.js',
  'icons/dt3-180.png', 'icons/dt3-192.png', 'icons/dt3-512.png', 'icons/dt3-logo.png',
  'fonts/instrument-sans.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    await (await caches.open(SHELL)).addAll(SHELL_FILES.map(u => new Request(u, { cache: 'reload' })));
    self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if ((k.startsWith('daytwo-shell-') && k !== SHELL) || (k.startsWith('daytwo-lib-') && k !== LIB)) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'GET' && LIB_URLS.includes(url.href)) { e.respondWith(libFirst(e.request)); return; }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(shellFirst(e.request));
});
async function libFirst(req) {
  const c = await caches.open(LIB);
  const hit = await c.match(req.url);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) c.put(req.url, r.clone());
  return r;
}
async function shellFirst(req) {
  const c = await caches.open(SHELL);
  const hit = (await c.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' && ((await c.match('index.html')) || (await c.match('./'))));
  if (hit) return hit;
  try { const r = await fetch(req); if (r.ok && !new URL(req.url).pathname.includes('/icons/dt3-launch-')) c.put(req, r.clone()); return r; }
  catch { return Response.error(); }
}
