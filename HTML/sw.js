/* sw.js — scope: /HTML/
   Estrategia:
   - Precacha recursos estables.
   - Instala nuevas versiones pero NO hace skipWaiting automáticamente.
   - Envía mensaje "NEW_VERSION_AVAILABLE" a clients cuando se instala nueva versión.
   - Acepta mensaje "SKIP_WAITING" desde client para ejecutar skipWaiting (cuando usuario apruebe).
   - Navegación: network-first con fallback a cache -> offline.html
   - Estáticos: cache-first
*/

const APP_VERSION = 'tpp-v1.0.3';
const PRECACHE = `precache-${APP_VERSION}`;
const RUNTIME = `runtime-${APP_VERSION}`;

const PRECACHE_URLS = [
  '/HTML/login.html',
  '/HTML/dashboard-age.html',
  '/HTML/device-block.html',
  '/HTML/offline.html',
  '/CSS/dashboard-age.css',
  '/JS/dashboard-age.js',
  '/js/guards/device-guard.js',
  '/config.js',
  '/HTML/manifest.webmanifest',
  '/HTML/icons/icon-192.png',
  '/HTML/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  // No skipWaiting: dejamos que el usuario decida si actualizar
  event.waitUntil(
    caches.open(PRECACHE).then((cache) => {
      return cache.addAll(PRECACHE_URLS).catch((err) => {
        // Log y seguir: no queremos fallar la instalación por un recurso suelto
        console.warn('[SW] precache.addAll fallo:', err);
      });
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Limpiar caches viejas excepto las que coincidan con nuestras variables
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k !== PRECACHE && k !== RUNTIME)
        .map((k) => caches.delete(k))
    );
    // Notificar clients que una nueva versión está lista (si vino por instalación previa)
    // NOTA: no hacemos clients.claim() automáticamente; mantener control de cambios en página.
  })());
});

// Escucha mensajes desde clientes (para SKIP_WAITING)
self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Utils
const isNavigation = (event) =>
  event.request.mode === 'navigate' ||
  (event.request.method === 'GET' &&
    event.request.headers.get('accept')?.includes('text/html'));

function isStaticUrl(url) {
  return (
    url.endsWith('.css') ||
    url.endsWith('.js') ||
    url.endsWith('.png') ||
    url.endsWith('.jpg') ||
    url.endsWith('.svg') ||
    url.endsWith('.webmanifest') ||
    url.endsWith('.ico') ||
    url.endsWith('.json')
  );
}

// Cuando se instala una nueva versión (se detecta por nuevo precache distinto al activo),
// notificamos a clients en activate/instalación. Para simplicidad, vamos a notificar al
// propio cliente que detecte updateFound (desde registration.onupdatefound).
// Aquí ofrecemos handlers de fetch:

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Solo cubrir recursos bajo /HTML/ y estáticos en todo el sitio
  // Navegaciones -> network-first con fallback cache -> offline
  if (isNavigation(event) && (url.pathname.startsWith('/HTML/') || url.pathname.startsWith('/html/'))) {
    event.respondWith((async () => {
      try {
        // Intentar red de primer nivel
        const networkResponse = await fetch(req);
        // Guardar en runtime
        const cache = await caches.open(RUNTIME);
        try {
          cache.put(req, networkResponse.clone());
        } catch (e) {
          // Algunos requests (chrome-extension) causan errores al cache.put; ignorar
          console.warn('[SW] cache.put fallo (navigation):', e);
        }
        return networkResponse;
      } catch (err) {
        // Red falló -> intentar cache
        const cache = await caches.open(RUNTIME);
        const cached = await cache.match(req);
        if (cached) return cached;

        // Intentar precache login/dashboard/offline
        const precache = await caches.open(PRECACHE);
        const fallback =
          (await precache.match('/HTML/login.html')) ||
          (await precache.match('/HTML/offline.html'));
        return fallback || new Response('Offline', { status: 503, statusText: 'Offline' });
      }
    })());
    return;
  }

  // Estáticos -> cache-first
  if (isStaticUrl(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(RUNTIME);
      const cached = await cache.match(req);
      if (cached) {
        // Revalidate in background
        fetch(req)
          .then((fresh) => cache.put(req, fresh.clone()).catch(() => { }))
          .catch(() => { });
        return cached;
      }
      try {
        const fresh = await fetch(req);
        try {
          await cache.put(req, fresh.clone());
        } catch (e) {
          console.warn('[SW] cache.put fallo (static):', e);
        }
        return fresh;
      } catch (e) {
        // Fallback a precache si existe
        const precache = await caches.open(PRECACHE);
        const precached = await precache.match(req);
        return precached || new Response(null, { status: 404 });
      }
    })());
  }
});
// FIN sw.js