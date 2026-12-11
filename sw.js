// Offline support (Oppslag's pattern). The app shell is served straight from this release's cache, so a
// cold start never waits on the network. Each release has its own SHELL name: bump it whenever a shell
// file changes, and the page switches to the new release the next time the app goes to the background.
// Entries, audio and photos live in IndexedDB, never here. Place names and weather (other origins) are
// left to the network.
const SHELL = 'daytwo-shell-v1';
const SHELL_FILES = ['./', 'index.html', 'styles.css', 'day-two-v1.webmanifest',
  'js/app.js', 'js/db.js', 'js/geo.js', 'js/icons.js', 'js/motifs.js',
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
    for (const k of await caches.keys()) if (k.startsWith('daytwo-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(shellFirst(e.request));
});
async function shellFirst(req) {
  const c = await caches.open(SHELL);
  const hit = (await c.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' && ((await c.match('index.html')) || (await c.match('./'))));
  if (hit) return hit;
  try { const r = await fetch(req); if (r.ok && !new URL(req.url).pathname.includes('/icons/dt3-launch-')) c.put(req, r.clone()); return r; }
  catch { return Response.error(); }
}
