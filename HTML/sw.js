/* sw.js — scope: /HTML/ */
const APP_VERSION = 'tpp-v1.0.2';
const PRECACHE = `precache-${APP_VERSION}`;
const RUNTIME = `runtime-${APP_VERSION}`;

// Páginas principales
const PRECACHE_URLS = [
  '/HTML/login.html',
  '/HTML/dashboard-age.html',
  '/HTML/device-block.html',
  '/HTML/offline.html',

  // Estilos y scripts (ajusta si cambian)
  '/CSS/dashboard-age.css',
  '/JS/dashboard-age.js',
  '/js/guards/device-guard.js',
  '/config.js',

  // Manifest e íconos
  '/HTML/manifest.webmanifest',
  '/HTML/icons/icon-192.png',
  '/HTML/icons/icon-512.png'
];

// ---- Utils ----
const isNavigation = (event) =>
  event.request.mode === 'navigate' ||
  (event.request.method === 'GET' &&
    event.request.headers.get('accept')?.includes('text/html'));

function hasAuthCookie(req) {
  // El SW puede leer cookies en la cabecera de cada request
  const ck = req.headers.get('cookie') || '';
  // Buscamos un cookie "dt=" (device token sello)
  return /(?:^|;\s*)dt=([^;]+)/.test(ck);
}

function isLoginPath(url) {
  // Permitimos login (para que el guard se ejecute y selle)
  const p = url.pathname;
  return p.endsWith('/HTML/login.html') || p.endsWith('/html/login.html');
}

function isBlockPath(url) {
  const p = url.pathname;
  return p.endsWith('/HTML/device-block.html') || p.endsWith('/html/device-block.html');
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(PRECACHE).then((cache) => cache.addAll(PRECACHE_URLS)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((k) => ![PRECACHE, RUNTIME].includes(k)).map((k) => caches.delete(k))
    );
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Solo gateamos dentro del scope /HTML/ (o /html/)
  const inHTMLScope = url.pathname.startsWith('/HTML/') || url.pathname.startsWith('/html/');

  // ====== Gate de navegación ======
  if (isNavigation(event) && inHTMLScope) {
    event.respondWith((async () => {
      try {
        // Permitimos navegar a login o al propio device-block SIEMPRE
        if (isLoginPath(url) || isBlockPath(url)) {
          const fresh = await fetch(req);
          const cache = await caches.open(RUNTIME);
          cache.put(req, fresh.clone()).catch(() => {});
          return fresh;
        }

        // Para cualquier otra página del scope: exigir cookie-sello "dt"
        if (!hasAuthCookie(req)) {
          // Sin sello -> bloqueamos devolviendo directamente el HTML del bloqueo
          // (No usamos redirect 302; servimos el HTML para evitar bucles de origen)
          const cachedBlock =
            (await caches.match('/HTML/device-block.html')) ||
            (await fetch('/HTML/device-block.html'));
          return cachedBlock;
        }

        // Hay sello -> dejamos pasar (y actualizamos runtime)
        const fresh = await fetch(req);
        const cache = await caches.open(RUNTIME);
        cache.put(req, fresh.clone()).catch(() => {});
        return fresh;
      } catch (err) {
        // Offline o error → estrategia: cache → offline
        const cache = await caches.open(RUNTIME);
        const cached = await cache.match(req);
        return (
          cached ||
          (await caches.match('/HTML/offline.html')) ||
          new Response('Offline', { status: 503, statusText: 'Offline' })
        );
      }
    })());
    return;
  }

  // ====== Estáticos: cache-first ======
  const isStatic =
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.jpg') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.webmanifest') ||
    url.pathname.endsWith('.ico');

  if (isStatic) {
    event.respondWith((async () => {
      const cache = await caches.open(RUNTIME);
      const cached = await cache.match(req);
      if (cached) {
        fetch(req).then((fresh) => cache.put(req, fresh.clone())).catch(() => {});
        return cached;
      }
      try {
        const fresh = await fetch(req);
        cache.put(req, fresh.clone()).catch(() => {});
        return fresh;
      } catch (err) {
        const precached = await caches.match(req);
        return precached || new Response(null, { status: 404 });
      }
    })());
  }
});
