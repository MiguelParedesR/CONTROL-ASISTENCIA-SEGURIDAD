/* sw.js — scope: /HTML/ */
const APP_VERSION = 'tpp-v1.0.2';
const PRECACHE = `precache-${APP_VERSION}`;
const RUNTIME = `runtime-${APP_VERSION}`;

// Archivos base para funcionar incluso sin red:
const PRECACHE_URLS = [
  // Páginas principales
  '/HTML/login.html',
  '/HTML/dashboard-age.html',
  '/HTML/offline.html',

  // Estilos y scripts más usados (ajusta si cambian rutas/nombres)
  '/CSS/dashboard-age.css',
  '/JS/dashboard-age.js',
  '/config.js',

  // Manifest e íconos
  '/HTML/manifest.webmanifest',
  '/HTML/icons/icon-192.png',
  '/HTML/icons/icon-512.png'
];

// Utilidad para saber si es navegación (HTML)
const isNavigation = (event) =>
  event.request.mode === 'navigate' ||
  (event.request.method === 'GET' &&
    event.request.headers.get('accept')?.includes('text/html'));

// Sólo manejamos peticiones http/https, nunca extensiones u otros esquemas
function isHttpOrHttps(req) {
  try {
    const u = new URL(req.url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(PRECACHE).then((cache) => cache.addAll(PRECACHE_URLS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Reclamar control inmediato
      await self.clients.claim();
      // Limpiar cachés viejas
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => ![PRECACHE, RUNTIME].includes(k))
          .map((k) => caches.delete(k))
      );
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;

  // No interceptar nada que no sea http/https (p.ej. chrome-extension://)
  if (!isHttpOrHttps(req)) {
    return; // salir: el navegador maneja esto
  }

  // Navegaciones (HTML): red → caché → offline
  if (isNavigation(event)) {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req);
          // Actualiza caché runtime
          const cache = await caches.open(RUNTIME);
          cache.put(req, fresh.clone());
          return fresh;
        } catch (err) {
          const cache = await caches.open(RUNTIME);
          const cached = await cache.match(req);
          return (
            cached ||
            (await caches.match('/HTML/offline.html')) ||
            new Response('Offline', { status: 503, statusText: 'Offline' })
          );
        }
      })()
    );
    return;
  }

  // Estáticos (CSS/JS/Imágenes): cache-first → red
  const url = new URL(req.url);
  const isStatic =
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.jpg') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.webmanifest') ||
    url.pathname.endsWith('.ico');

  if (isStatic) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(RUNTIME);
        const cached = await cache.match(req);
        if (cached) {
          // Intenta actualizar en segundo plano
          fetch(req).then((fresh) => {
            if (fresh && fresh.ok) cache.put(req, fresh.clone());
          }).catch(() => {});
          return cached;
        }
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.ok) cache.put(req, fresh.clone());
          return fresh;
        } catch (err) {
          // Como último recurso, intenta precache
          const precached = await caches.match(req);
          return precached || new Response(null, { status: 404 });
        }
      })()
    );
  }
});
