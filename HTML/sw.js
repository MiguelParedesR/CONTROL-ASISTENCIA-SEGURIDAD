/* sw.js — scope: /HTML/
   Política: mantener N versiones previas (Option B).
   - KEEP_VERSIONS: number of caches to keep (current + previous N-1).
   - RETAIN_DAYS: delete caches older than this (in days).
*/

const APP_VERSION = "tpp-v1.0.3"; // etiqueta fija (opcional), BUILD_TS hace único cada deploy
const BUILD_TS = Date.now();
const PRECACHE = `precache-${APP_VERSION}-${BUILD_TS}`;
const RUNTIME = `runtime-${APP_VERSION}-${BUILD_TS}`;

const KEEP_VERSIONS = 3; // mantener actual + 2 versiones previas
const RETAIN_DAYS = 7; // eliminar caches con timestamp > 7 días

// --- URLs a precachear (ajusta si tus rutas cambian) ---
const PRECACHE_URLS = [
  // páginas
  "/HTML/login.html",
  "/HTML/dashboard-age.html",
  "/HTML/offline.html",

  // estilos y scripts claves
  "/CSS/dashboard-age.css",
  "/JS/dashboard-age.js",
  "/config.js",

  // manifest + icons
  "/HTML/manifest.webmanifest",
  "/HTML/icons/icon-192.png",
  "/HTML/icons/icon-512.png"
];

// utilidad para detectar navegación (HTML)
const isNavigation = (event) =>
  event.request.mode === "navigate" ||
  (event.request.method === "GET" &&
    event.request.headers.get("accept")?.includes("text/html"));

// Instalación: precache (skipWaiting para acelerar la instalación)
self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(PRECACHE);
        await cache.addAll(PRECACHE_URLS);
        console.log("[SW] precache listo:", PRECACHE);
      } catch (err) {
        // No rompemos la instalación si algún recurso falla, pero lo informamos.
        console.warn("[SW] precache parcial/falló:", err);
      }
    })()
  );
});

// Activación: claim + limpieza de caches antiguas (por TTL y por cantidad)
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();

      try {
        const keys = await caches.keys();

        // función para podar por prefijo (precache- / runtime-)
        async function pruneGroup(prefix) {
          const list = keys
            .filter((k) => k.startsWith(prefix))
            .map((k) => {
              const m = k.match(/-(\d{13,})$/); // extraer timestamp al final
              const ts = m ? Number(m[1]) : 0;
              return { key: k, ts };
            })
            .sort((a, b) => b.ts - a.ts); // desc por timestamp

          const cutoff = Date.now() - RETAIN_DAYS * 24 * 60 * 60 * 1000;

          const toDelete = list
            .filter((item, idx) => {
              // No queremos borrar el cache actual por error (comprobamos string)
              if (item.key === PRECACHE || item.key === RUNTIME) return false;
              // Borrar si está por debajo del límite de versiones a mantener
              if (idx >= KEEP_VERSIONS) return true;
              // O borrar si es más viejo que el cutoff de días
              if (item.ts && item.ts < cutoff) return true;
              return false;
            })
            .map((it) => it.key);

          if (toDelete.length) {
            await Promise.all(toDelete.map((k) => caches.delete(k)));
            console.log("[SW] caches eliminadas:", toDelete);
          }
        }

        await pruneGroup("precache-");
        await pruneGroup("runtime-");
      } catch (e) {
        console.warn("[SW] error durante activate -> pruning:", e);
      }
    })()
  );
});

// Fetch: navegación (network-first), estáticos (cache-first), evita esquemas no-http(s)
self.addEventListener("fetch", (event) => {
  const req = event.request;

  // manejamos solo GETs
  if (req.method !== "GET") return;

  // evitar manejar esquemas no-http(s) (chrome-extension, moz-extension, etc.)
  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    // si no es un URL válido, dejamos pasar
    return;
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    return;
  }

  // Navegación: intento a red, fallback a cache -> offline
  if (isNavigation(event)) {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req);
          // guardar en runtime para poder servir en offline la siguiente vez
          try {
            const cache = await caches.open(RUNTIME);
            if (fresh && fresh.status < 400) {
              cache.put(req, fresh.clone()).catch(() => { });
            }
          } catch { }
          return fresh;
        } catch (err) {
          // Si falla la red, intentar runtime cache y luego una página offline precacheada
          try {
            const cache = await caches.open(RUNTIME);
            const cached = (await cache.match(req)) || (await caches.match("/HTML/offline.html"));
            return cached || new Response("Offline", { status: 503, statusText: "Offline" });
          } catch {
            return new Response("Offline", { status: 503, statusText: "Offline" });
          }
        }
      })()
    );
    return;
  }

  // Estáticos: cache-first con actualización en background
  const STATIC_RE = /\.(?:css|js|png|jpg|jpeg|svg|webmanifest|ico|json)$/i;
  if (STATIC_RE.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(RUNTIME);
        const cached = await cache.match(req);
        if (cached) {
          // intentar refrescar en background
          event.waitUntil(
            (async () => {
              try {
                const fresh = await fetch(req);
                if (fresh && fresh.status < 400) await cache.put(req, fresh.clone());
              } catch (e) {
                // ignore
              }
            })()
          );
          return cached;
        }

        try {
          const fresh = await fetch(req);
          if (fresh && fresh.status < 400) {
            try {
              await cache.put(req, fresh.clone());
            } catch { }
          }
          return fresh;
        } catch (err) {
          // fallback al precache
          const precached = await caches.match(req) || (await caches.match("/HTML/offline.html"));
          return precached || new Response(null, { status: 404 });
        }
      })()
    );
    return;
  }

  // Por defecto: dejar que el navegador maneje (network)
});

// Soporte para activación controlada desde cliente (sw-runtime-updates.js puede mandar esto)
self.addEventListener("message", (event) => {
  if (!event.data) return;
  if (event.data === "SKIP_WAITING" || event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});
// fin sw.js