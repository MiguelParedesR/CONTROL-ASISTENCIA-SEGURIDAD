/* sw.js — scope: /HTML/
   Versión producción (silenciosa + persistencia de sesión)
   No hace skipWaiting() hasta que cliente lo ordena.
*/


const APP_VERSION = "tpp-v1.0.4";
const BUILD_TS = Date.now();
const PRECACHE = `precache-${APP_VERSION}-${BUILD_TS}`;
const RUNTIME = `runtime-${APP_VERSION}-${BUILD_TS}`;
const KEEP_VERSIONS = 3;
const RETAIN_DAYS = 7;

const PRECACHE_URLS = [
  "/HTML/login.html",
  "/HTML/dashboard-age.html",
  "/HTML/offline.html",
  "/CSS/dashboard-age.css",
  "/JS/dashboard-age.js",
  "/config.js",
  "/HTML/manifest.webmanifest",
  "/HTML/icons/icon-192.png",
  "/HTML/icons/icon-512.png"
];

const isNavigation = (event) =>
  event.request.mode === "navigate" ||
  (event.request.method === "GET" &&
    event.request.headers.get("accept")?.includes("text/html"));

// ---------------- INSTALL ----------------
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(PRECACHE);
        await cache.addAll(PRECACHE_URLS);
      } catch (err) {
        console.warn("[SW] Precaching parcial o fallido:", err);
      }
    })()
  );
});

// ---------------- ACTIVATE ----------------
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        await self.clients.claim();
      } catch (e) {
        console.warn("[SW] clients.claim fallo:", e);
      }

      // Limpieza de caches antiguas
      try {
        const keys = await caches.keys();

        async function pruneGroup(prefix) {
          const list = keys
            .filter((k) => k.startsWith(prefix))
            .map((k) => {
              const m = k.match(/-(\d{13,})$/);
              const ts = m ? Number(m[1]) : 0;
              return { key: k, ts };
            })
            .sort((a, b) => b.ts - a.ts);

          const cutoff = Date.now() - RETAIN_DAYS * 24 * 60 * 60 * 1000;

          const toDelete = list
            .filter((item, idx) => {
              if (item.key === PRECACHE || item.key === RUNTIME) return false;
              if (idx >= KEEP_VERSIONS) return true;
              if (item.ts && item.ts < cutoff) return true;
              return false;
            })
            .map((it) => it.key);

          if (toDelete.length) {
            for (const k of toDelete) await caches.delete(k);
          }
        }

        await pruneGroup("precache-");
        await pruneGroup("runtime-");
      } catch (e) {
        console.warn("[SW] pruning fallo:", e);
      }

      // Avisar a todos los clientes que se activó un nuevo SW
      try {
        const allClients = await clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        });
        for (const c of allClients) {
          c.postMessage({
            type: "SW_ACTIVATED",
            payload: { APP_VERSION, BUILD_TS },
          });
          // 🔄 Nuevo: sincroniza sesión al activarse
          c.postMessage({ type: "SYNC_SESSION" });
        }
      } catch (e) {
        console.warn("[SW] postMessage fallo:", e);
      }
    })()
  );
});

// ---------------- FETCH ----------------
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (!["http:", "https:"].includes(url.protocol)) return;

  // Navegaciones (HTML): network-first
  if (isNavigation(event)) {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req);
          const cache = await caches.open(RUNTIME);
          if (fresh && fresh.status < 400) cache.put(req, fresh.clone());
          return fresh;
        } catch {
          const cache = await caches.open(RUNTIME);
          const cached =
            (await cache.match(req)) || (await caches.match("/HTML/offline.html"));
          return cached || new Response("Offline", { status: 503 });
        }
      })()
    );
    return;
  }

  // Estáticos: cache-first + actualización silenciosa
  const STATIC_RE = /\.(?:css|js|png|jpg|jpeg|svg|webmanifest|ico|json)$/i;
  if (STATIC_RE.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(RUNTIME);
        const cached = await cache.match(req);
        if (cached) {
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
            await cache.put(req, fresh.clone());
          }
          return fresh;
        } catch {
          const precached =
            (await caches.match(req)) || (await caches.match("/HTML/offline.html"));
          return precached || new Response(null, { status: 404 });
        }
      })()
    );
  }
});

// ---------------- MESSAGE ----------------
self.addEventListener("message", (event) => {
  if (!event.data) return;
  const payload = event.data;
  if (payload === "SKIP_WAITING" || payload?.type === "SKIP_WAITING") {
    try {
      self.skipWaiting();
    } catch (e) {
      console.warn("[SW] skipWaiting fallo:", e);
    }
  }
});
// Fin sw.js
