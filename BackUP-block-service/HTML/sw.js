  /*  // ?? Archivo original del sistema de bloqueo de dispositivos.\n// Actualmente no usado en el proyecto principal.\n/* sw.js — scope: /HTML/
   Versión producción (silenciosa + compatibilidad con device-guard.js)
   Corrige bloqueos en Desktop / PWA al actualizarse el SW o perder controlador.
   v1.0.5-R3 — 2025-10-11
*/

const APP_VERSION = "tpp-v1.0.5-R3";
const BUILD_TS = Date.now();
const PRECACHE = `precache-${APP_VERSION}-${BUILD_TS}`;
const RUNTIME = `runtime-${APP_VERSION}-${BUILD_TS}`;
const KEEP_VERSIONS = 3;
const RETAIN_DAYS = 7;

// -------------------- LISTA DE RECURSOS --------------------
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

// -------------------- UTILIDADES --------------------
function dlog(...a) {
  if (self.DEBUG_MODE) console.log("[SW]", ...a);
}
function elog(...a) {
  console.error("[SW ERROR]", ...a);(() => {
  try {
    const keys = ['guard_last_diag','device_token','device_token_grace_exp','device_fp_cached'];
    const out = {};
    keys.forEach(k => out[k] = localStorage.getItem(k));
    console.log('localStorage snapshot ->', out);
    return out;
  } catch(e){ console.error(e); }
})();
}
function isNavigation(event) {
  return (
    event.request.mode === "navigate" ||
    (event.request.method === "GET" &&
      event.request.headers.get("accept")?.includes("text/html"))
  );
}

// -------------------- INSTALL --------------------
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

// -------------------- ACTIVATE --------------------
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        await self.clients.claim();
      } catch (e) {
        elog("clients.claim fallo:", e);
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

      // Avisar a todos los clientes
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
          c.postMessage({ type: "SYNC_SESSION" });
        }
      } catch (e) {
        elog("postMessage fallo:", e);
      }
    })()
  );
});

// -------------------- FETCH --------------------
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

  // HTML — network first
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

  // Special-case: avoid serving device-guard (and other guards) from cache to prevent stale-guard bugs
  // Use network-first for any resource under /js/guards/
  try {
    if (url.pathname.startsWith('/js/guards/') || url.pathname.includes('/js/guards/')) {
      event.respondWith((async () => {
        try {
          const fresh = await fetch(req);
          // Do NOT cache guard scripts persistently; allow runtime cache update optional
          return fresh;
        } catch (e) {
          // fallback to any cache if available
          const cached = await caches.match(req);
          return cached || new Response('Guard script unavailable', { status: 503 });
        }
      })());
      return;
    }
  } catch (e) { elog('guard path check err', e); }

  // Estáticos — cache first + update silenciosa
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
            (await caches.match(req)) || (await caches.match("/HTML/offline.html"));
          return precached || new Response(null, { status: 404 });
        }
      })()
    );
  }
});

// -------------------- MENSAJES --------------------
// Mensajería bidireccional: device-guard.js ↔ SW
self.addEventListener("message", (event) => {
  if (!event.data) return;
  const msg = event.data;
  const source = event.source;

  try {
    // 1. Compatibilidad con comandos básicos
    if (msg === "SKIP_WAITING" || msg?.type === "SKIP_WAITING") {
      self.skipWaiting().catch((e) => elog("skipWaiting fallo:", e));
      return;
    }

    // 2. Sincronización de sesión
    if (msg?.type === "SYNC_SESSION") {
      dlog("SYNC_SESSION recibido del cliente");
      broadcast({ type: "GUARD_SYNC_REQUEST" });
      return;
    }

    // 3. Ping/Pong para validación de controlador activo
    if (msg?.type === "GUARD_PING") {
      source?.postMessage({ type: "GUARD_PONG", ts: Date.now() });
      return;
    }

    // 4. Log remoto (para debug)
    if (msg?.type === "LOG") {
      dlog("LOG remoto:", msg.payload);
      return;
    }

    // 5. Refresco de cookie/token si device-guard lo pide
    if (msg?.type === "REFRESH_COOKIE") {
      dlog("Solicitud de refresco cookie/token desde guardia");
      broadcast({ type: "REFRESH_COOKIE_CONFIRM" });
      return;
    }

    // 6. Petición de versión actual
    if (msg?.type === "GET_VERSION") {
      source?.postMessage({
        type: "SW_VERSION",
        payload: { APP_VERSION, BUILD_TS },
      });
      return;
    }
  } catch (e) {
    elog("message handler error:", e);
  }
});

// -------------------- BROADCAST HELPERS --------------------
async function broadcast(msg) {
  try {
    const allClients = await clients.matchAll({ type: "window" });
    for (const c of allClients) {
      c.postMessage(msg);
    }
  } catch (e) {
    elog("broadcast fallo:", e);
  }
}

// -------------------- KEEPALIVE (auto ping) --------------------
const KEEPALIVE_INTERVAL_MS = 60 * 1000; // 1 min
setInterval(async () => {
  try {
    const allClients = await clients.matchAll({ type: "window" });
    if (!allClients.length) return;
    for (const c of allClients) {
      c.postMessage({ type: "GUARD_PING", ts: Date.now() });
    }
  } catch (e) {
    elog("keepalive error:", e);
  }
}, KEEPALIVE_INTERVAL_MS);

// -------------------- VERSION LOG --------------------
dlog(`SW ${APP_VERSION} listo. Build: ${new Date(BUILD_TS).toISOString()}`);
