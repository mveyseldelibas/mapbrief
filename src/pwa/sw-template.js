// mapbrief service worker. The build (vite.config.js) fills in VERSION and PRECACHE and writes it to dist/sw.js.
// - Precaches the whole app so it opens and works offline after the first visit.
// - Receives files from the Android share sheet (manifest share_target): POST ./share-target -> Cache -> ./?shared=N.
// Nothing leaves the device: shared files only pass through the local Cache Storage and are deleted once read.
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `mapbrief-${VERSION}`;
const SHARE = 'mapbrief-share';
const at = (path) => new URL(path, self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE.map(at))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('mapbrief-') && key !== CACHE && key !== SHARE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith(receiveShare(req));
    return;
  }
  if (req.method !== 'GET') return;
  if (req.mode === 'navigate') {
    // network first, so a new version shows up when online; the cached page when offline
    event.respondWith(fetch(req).catch(async () => (await caches.match(at('index.html'))) || (await caches.match(at('./'))) || Response.error()));
    return;
  }
  event.respondWith((async () => {
    const hit = await caches.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  })());
});

async function receiveShare(req) {
  let count = 0;
  try {
    const form = await req.formData();
    const files = form.getAll('files').filter((f) => f && typeof f === 'object' && typeof f.name === 'string');
    const cache = await caches.open(SHARE);
    for (const key of await cache.keys()) await cache.delete(key);
    for (const f of files) {
      await cache.put(at(`__shared/${count++}`), new Response(f, {
        headers: { 'content-type': f.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(f.name) },
      }));
    }
  } catch {
    count = 0;
  }
  return Response.redirect(at(`./?shared=${count}`), 303);
}
