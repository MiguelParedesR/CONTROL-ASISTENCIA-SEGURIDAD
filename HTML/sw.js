/* sw.js — scope: /HTML/
   Versión endurecida pero NO hace skipWaiting() en install para permitir flujo de "waiting".
   Mantiene:
     - KEEP_VERSIONS / RETAIN_DAYS (pruning)
     - BUILD_TS para cache-bust por deploy
     - network-first para navegaciones, cache-first para estáticos
     - protección contra esquemas no-http(s)
*/

const APP_VERSION = "tpp-v1.0.2"; // actualiza si deseas (opcional)
const BUILD_TS = Date.now();
const PRECACHE = `precache-${APP_VERSION}-${BUILD_TS}`;
const RUNTIME = `runtime-${APP_VERSION}-${BUILD_TS}`;

const KEEP_VERSIONS = 3; // mantener actual + 2 previas
const RETAIN_DAYS = 7; // tiempo en días para retener

const PRECACHE_URLS = [
  // páginas principales
  "/HTML/login.html",
  "/HTML/dashboard-age.html",
  "/HTML/offline.html",

  // estilos / scripts claves (ajusta si tus nombres/rutas cambian)
  "/CSS/dashboard-age.css",
  "/JS/dashboard-age.js",
  "/config.js",

  // manifest + icons
  "/HTML/manifest.webmanifest",
  "/HTML/icons/icon-192.png",
  "/HTML/icons/icon-512.png"
];

// utilidad: detectar navegación (HTML)
const isNavigation = (event) =>
  event.request.mode === "navigate" ||
  (event.request.method === "GET" &&
    event.request.headers.get("accept")?.includes("text/html"));

// ----------------- INSTALL -----------------
self.addEventListener("install", (event) => {
  // --- IMPORTANTE: NO ejecutamos self.skipWaiting() aquí ---
  // dejamos que el nuevo worker quede en 'installed' -> 'waiting' hasta que el cliente lo confirme
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(PRECACHE);
        await cache.addAll(PRECACHE_URLS);
        console.log("[SW] precache listo:", PRECACHE);
      } catch (err) {
        // no rompemos la instalación por un recurso fallido; lo logeamos
        console.warn("[SW] precache parcial/falló:", err);
      }
    })()
  );
});

// ----------------- ACTIVATE -----------------
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        // Solo reclamamos cuando el worker efectivamente se activa -> toma control de clientes
        await self.clients.claim();
      } catch (e) {
        console.warn("[SW] clients.claim fallo:", e);
      }

      // Limpieza de caches antiguas por política (KEEP_VERSIONS + RETAIN_DAYS)
      try {
        const keys = await caches.keys();

        async function pruneGroup(prefix) {
          const list = keys
            .filter((k) => k.startsWith(prefix))
            .map((k) => {
              // intentar extraer timestamp al final (si existe BUILD_TS en nombre)
              const m = k.match(/-(\d{13,})$/);
              const ts = m ? Number(m[1]) : 0;
              return { key: k, ts };
            })
            .sort((a, b) => b.ts - a.ts);

          const cutoff = Date.now() - RETAIN_DAYS * 24 * 60 * 60 * 1000;

          const toDelete = list
            .filter((item, idx) => {
              if (item.key === PRECACHE || item.key === RUNTIME) return false; // no borrar la actual
              if (idx >= KEEP_VERSIONS) return true; // demasiado viejo por cantidad
              if (item.ts && item.ts < cutoff) return true; // demasiado viejo por tiempo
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
        console.warn("[SW] activate -> pruning fallo:", e);
      }

      // Avisar a clientes que este worker ya se ha activado (puede ayudar en debugging)
      try {
        const allClients = await clients.matchAll({ type: "window", includeUncontrolled: true });
        for (const c of allClients) {
          c.postMessage({ type: "SW_ACTIVATED", payload: { APP_VERSION, BUILD_TS } });
        }
      } catch (e) {
        // no crítico
      }
    })()
  );
});

// ----------------- FETCH -----------------
self.addEventListener("fetch", (event) => {
  const req = event.request;

  // solo manejamos GET
  if (req.method !== "GET") return;

  // bloquear esquemas no-http(s) (evitar errores con chrome-extension://)
  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }
  if (!["http:", "https:"].includes(url.protocol)) return;

  // navegaciones (HTML): network-first, fallback a cache -> offline
  if (isNavigation(event)) {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req);
          // almacenar en runtime para permitir fallback futuro
          try {
            const cache = await caches.open(RUNTIME);
            if (fresh && fresh.status < 400) {
              cache.put(req, fresh.clone()).catch(() => { });
            }
          } catch { }
          return fresh;
        } catch (err) {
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

  // estáticos: cache-first con actualización en background
  const STATIC_RE = /\.(?:css|js|png|jpg|jpeg|svg|webmanifest|ico|json)$/i;
  if (STATIC_RE.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(RUNTIME);
        const cached = await cache.match(req);
        if (cached) {
          // refrescar en background (no bloquear)
          event.waitUntil(
            (async () => {
              try {
                const fresh = await fetch(req);
                if (fresh && fresh.status < 400) await cache.put(req, fresh.clone());
              } catch { }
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
          const precached = await caches.match(req) || (await caches.match("/HTML/offline.html"));
          return precached || new Response(null, { status: 404 });
        }
      })()
    );
    return;
  }

  // en otros casos dejamos pasar al navegador
});

// ----------------- MESSAGE (control desde cliente) -----------------
self.addEventListener("message", (event) => {
  if (!event.data) return;
  const payload = event.data;
  // Soportamos mensajes simples y objetos { type: 'SKIP_WAITING' }
  if (payload === "SKIP_WAITING" || payload?.type === "SKIP_WAITING") {
    // El cliente pide activar la nueva worker inmediatamente.
    // Esto solo deberías enviarlo desde la UI cuando el usuario confirma la actualización.
    try {
      self.skipWaiting();
    } catch (e) {
      console.warn("[SW] skipWaiting fallo:", e);
    }
  }
});
// fin sw.js