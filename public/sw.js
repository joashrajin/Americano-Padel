// Network-first app shell with offline fallback. API calls are never cached.
const CACHE = 'americano-v2';
const SHELL_ASSETS = [
  '/index.html',
  '/styles.css',
  '/js/app.js',
  '/js/core.js',
  '/js/logic.js',
  '/js/bill.js',
  '/js/poll.js',
  '/js/tournament.js',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then(r => {
          if (r.ok && r.type === 'basic') {
            const copy = r.clone();
            caches.open(CACHE).then(c => c.put('/index.html', copy));
          }
          return r;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }
  if (url.pathname === '/styles.css' || url.pathname.startsWith('/js/')) {
    e.respondWith(
      fetch(req)
        .then(r => {
          if (r.ok && r.type === 'basic') {
            const copy = r.clone();
            caches.open(CACHE).then(c => c.put(req, copy));
          }
          return r;
        })
        .catch(() => caches.match(req))
    );
  }
});
