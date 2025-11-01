// 💡 Limpieza: se removió integración con bloqueo de dispositivos.
// El Service Worker ahora solo gestiona cache y actualización.

// [UI UPDATE 2025-11] Version bump to incorporar splash animado
const APP_VERSION = "CAS-V1.0.32";
const BUILD_TS = Date.now();
const PRECACHE = `precache-${APP_VERSION}-${BUILD_TS}`;
const RUNTIME = `runtime-${APP_VERSION}-${BUILD_TS}`;
const KEEP_VERSIONS = 3;
const RETAIN_DAYS = 7;

const PRECACHE_URLS = [
  "/HTML/index.html",
  "/HTML/login.html",
  "/HTML/dashboard-age.html",
  "/HTML/offline.html",
  "/CSS/dashboard-age.css",
  "/CSS/index.css",
  "/JS/dashboard-age.js",
  "/JS/index.js",
  "/config.js",
  "/HTML/manifest.webmanifest",
  "/HTML/icons/clock-192.png",
  "/HTML/icons/clock-512.png",
  "/HTML/icons/clock.svg",
  "/HTML/icons/clock-static.svg",
];

function dlog(...a) {
  if (self.DEBUG_MODE) console.log("[SW]", ...a);
}
function elog(...a) {
  console.error("[SW ERROR]", ...a);
}
function isNavigation(event) {
  return (
    event.request.mode === "navigate" ||
    (event.request.method === "GET" &&
      event.request.headers.get("accept")?.includes("text/html"))
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(PRECACHE);
        await cache.addAll(PRECACHE_URLS);
        dlog("Precaching completado");
      } catch (err) {
        elog("Precaching parcial o fallido:", err);
      }
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        await self.clients.claim();
      } catch (e) {
        elog("clients.claim fallo:", e);
      }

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

          for (const k of toDelete) {
            await caches.delete(k);
            dlog("Cache eliminada:", k);
          }
        }

        await pruneGroup("precache-");
        await pruneGroup("runtime-");
      } catch (e) {
        elog("pruning fallo:", e);
      }

      try {
        const allClients = await clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        });
        // [TEMP-DISABLED 2025-10] Bloqueo de dispositivo deshabilitado
        // for (const c of allClients) {
        //   c.postMessage({ type: "SW_ACTIVATED", payload: { APP_VERSION, BUILD_TS } });
        // }
      } catch (e) {
        elog("postMessage fallo:", e);
      }
    })()
  );
});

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
            (await cache.match(req)) ||
            (await caches.match("/HTML/offline.html"));
          return cached || new Response("Offline", { status: 503 });
        }
      })()
    );
    return;
  }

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
                if (fresh && fresh.status < 400)
                  await cache.put(req, fresh.clone());
              } catch {}
            })()
          );
          return cached;
        }
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.status < 400) await cache.put(req, fresh.clone());
          return fresh;
        } catch {
          const precached =
            (await caches.match(req)) ||
            (await caches.match("/HTML/offline.html"));
          return precached || new Response(null, { status: 404 });
        }
      })()
    );
  }
});

// [TEMP-DISABLED 2025-10] Bloqueo de dispositivo deshabilitado
// self.addEventListener("message", (event) => {
//   if (!event.data) return;
//   const msg = event.data;
//   try {
//     if (msg === "SKIP_WAITING" || msg?.type === "SKIP_WAITING") {
//       self.skipWaiting().catch((e) => elog("skipWaiting fallo:", e));
//       return;
//     }
//     if (msg?.type === "GET_VERSION") {
//       event.source?.postMessage({ type: "SW_VERSION", payload: { APP_VERSION, BUILD_TS } });
//       return;
//     }
//   } catch (e) {
//     elog("message handler error:", e);
//   }
// });

dlog(`SW ${APP_VERSION} listo. Build: ${new Date(BUILD_TS).toISOString()}`);
