const CACHE_PREFIX = '100bcards-meme-';
const CACHE_VERSION = 'v1';
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
const SCOPE = new URL(self.registration.scope);
const INDEX = new URL('index.html', SCOPE).href;
const MANIFEST = 'manifest.webmanifest';
const ICONS = ['icons/card.svg', 'icons/card-192.png', 'icons/card-512.png'];

self.addEventListener('install', event => {
  const assets = ['index.html', MANIFEST, ...ICONS].map(path =>
    new Request(new URL(path, SCOPE), { cache: 'reload' })
  );
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(assets)));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function networkPage(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    return await fetch(request, { cache: 'no-cache', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function store(cache, key, response) {
  if (!response.ok || response.redirected || response.status === 206) return;
  try {
    const copy = response.clone();
    await (await cache)?.put(key, copy);
  } catch {
    // Storage eviction or a quota limit must not block a live response.
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  const path = url.pathname.slice(SCOPE.pathname.length);
  // Route encoded letters and separators consistently with the server.
  try {
    if (/^\/api(?:[/\\]|$)/i.test(decodeURIComponent(url.pathname)) ||
        /^api(?:[/\\]|$)/i.test(decodeURIComponent(path))) return;
  } catch {
    return;
  }

  const isIndex = path === '' || path === 'index.html';
  const isPage = request.mode === 'navigate' || isIndex;
  if (!isPage && path !== MANIFEST && !path.startsWith('icons/') && !path.startsWith('ext/')) return;

  const cache = caches.open(CACHE_NAME).catch(() => null);
  const key = isIndex ? INDEX : request;
  const lookup = async key => {
    try { return await (await cache)?.match(key); } catch { return undefined; }
  };
  const network = (isPage ? networkPage(request) : fetch(request)).catch(() => undefined);
  event.waitUntil(network.then(response => response && store(cache, key, response)));

  event.respondWith((async () => {
    if (!isPage) return await lookup(key) ?? await network ?? Response.error();
    const response = await network;
    if (response && response.status < 500) return response;
    return await lookup(key) ?? (isIndex ? undefined : await lookup(INDEX)) ?? response ?? Response.error();
  })());
});
