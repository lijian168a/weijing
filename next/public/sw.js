/* 微境 next · offline app-shell service worker (runtime cache; versioned cache name). */
const CACHE = 'weijing-next-v1';
const CORE = ['/', '/index.html', '/map-preview.html', '/manifest.webmanifest', '/assets/icons/icon-192.png', '/assets/icons/icon-512.png', '/assets/world/hulunbuir.json'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(CORE.map(async (url) => { try { const r = await fetch(url); if (r.ok) await c.put(url, r.clone()); } catch { /* optional */ } }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('weijing-next-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const net = await fetch(req);
        if (net.ok) { const c = await caches.open(CACHE); c.put(req, net.clone()); c.put('/index.html', net.clone()); }
        return net;
      } catch {
        const c = await caches.open(CACHE);
        return (await c.match(req)) || (await c.match('/index.html')) || (await c.match('/')) || Response.error();
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const c = await caches.open(CACHE);
    const cached = await c.match(req);
    if (cached) return cached;
    try {
      const net = await fetch(req);
      if (net.ok) c.put(req, net.clone());
      return net;
    } catch { return Response.error(); }
  })());
});

self.addEventListener('message', (event) => { if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting(); });
