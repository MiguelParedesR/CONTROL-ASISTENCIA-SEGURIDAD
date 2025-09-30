/* global self, clients */
const APP_VERSION = "v1.0.0";
const STATIC_CACHE = `static-${APP_VERSION}`;
const PAGES_CACHE = `pages-${APP_VERSION}`;
const API_CACHE = `api-${APP_VERSION}`;

const CORE_ASSETS = [
    "/",
    "/index.html",
    "/offline.html",
    "/CSS/dashboard-age.css",
    "/JS/dashboard-age.js",
    "/JS/pwa-install.js",
    "/JS/idb-queue.js",
    "/config.js",
    "/manifest.webmanifest"
];

// Detectar la URL base de Supabase desde config.js (fallback a patrón)
let SUPABASE_URL = null;
(async () => {
    try {
        // No tenemos importScripts dinámico de módulos ESM; mantenemos fallback.
        // Puedes reemplazar manualmente SUPABASE_URL aquí si deseas hardcodearlo:
        // SUPABASE_URL = "https://tu-proyecto.supabase.co";
    } catch (_) { }
})();

// Estrategias sencillas
self.addEventListener("install", (e) => {
    e.waitUntil(
        caches.open(STATIC_CACHE).then((cache) => cache.addAll(CORE_ASSETS))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener("activate", (e) => {
    e.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(
                keys
                    .filter((k) => ![STATIC_CACHE, PAGES_CACHE, API_CACHE].includes(k))
                    .map((k) => caches.delete(k))
            )
        ).then(() => self.clients.claim())
    );
});

function isHtml(req) {
    return req.destination === "document" || (req.headers.get("accept") || "").includes("text/html");
}
function isApiGET(req) {
    return req.method === "GET" && /\/rest\/v1\//.test(req.url);
}
function isAsistenciaPOST(req) {
    if (req.method !== "POST") return false;
    return /\/rest\/v1\/asistencias/.test(req.url);
}

self.addEventListener("fetch", (e) => {
    const { request } = e;

    // PÁGINAS: network-first con fallback a caché y a offline
    if (isHtml(request)) {
        e.respondWith((async () => {
            try {
                const net = await fetch(request);
                const cache = await caches.open(PAGES_CACHE);
                cache.put(request, net.clone());
                return net;
            } catch (_) {
                const cache = await caches.match(request);
                return cache || caches.match("/offline.html");
            }
        })());
        return;
    }

    // ESTÁTICOS: cache-first
    if (request.destination === "style" || request.destination === "script" || request.destination === "image" || request.destination === "font") {
        e.respondWith((async () => {
            const cached = await caches.match(request);
            if (cached) return cached;
            const net = await fetch(request);
            const cache = await caches.open(STATIC_CACHE);
            cache.put(request, net.clone());
            return net;
        })());
        return;
    }

    // API GET: stale-while-revalidate simple
    if (isApiGET(request)) {
        e.respondWith((async () => {
            const cacheMatch = await caches.match(request);
            const fetchPromise = fetch(request).then(async (res) => {
                const cache = await caches.open(API_CACHE);
                cache.put(request, res.clone());
                return res;
            }).catch(() => null);
            return cacheMatch || (await fetchPromise) || new Response(JSON.stringify({ error: "Offline" }), { status: 503, headers: { "Content-Type": "application/json" } });
        })());
        return;
    }

    // API POST asistencias: intentar; si falla por offline => guardar en outbox + Background Sync
    if (isAsistenciaPOST(request)) {
        e.respondWith((async () => {
            try {
                return await fetch(request.clone());
            } catch (err) {
                // Guardar en outbox
                const body = await request.clone().json().catch(() => null);
                // No podemos importar módulos ESM en SW sin build; usamos IDB nativo inline.
                await saveToOutbox({ url: request.url, body, headers: [...request.headers], method: request.method });

                // Intentar registrar sync
                try {
                    const reg = await self.registration.sync.register("asistencias-sync");
                    // No esperamos a que se ejecute; devolvemos confirmación “aceptada offline”
                } catch (_) { }
                return new Response(JSON.stringify({ queued: true, offline: true }), {
                    status: 202,
                    headers: { "Content-Type": "application/json" }
                });
            }
        })());
        return;
    }

    // Default: network falling back to cache
    e.respondWith((async () => {
        try {
            return await fetch(request);
        } catch (_) {
            const cached = await caches.match(request);
            return cached || new Response("", { status: 504 });
        }
    })());
});

// ==== IndexedDB (inline en SW para no depender de ESM) ====
const DB_NAME = "tpp-asistencia-db";
const DB_VERSION = 1;
const STORE_OUTBOX = "outbox";

function idbOpen() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
                db.createObjectStore(STORE_OUTBOX, { keyPath: "id", autoIncrement: true });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}
async function saveToOutbox(payload) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_OUTBOX, "readwrite");
        tx.objectStore(STORE_OUTBOX).add({ createdAt: Date.now(), payload });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
    });
}
async function listOutbox() {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_OUTBOX, "readonly");
        const req = tx.objectStore(STORE_OUTBOX).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
    });
}
async function removeOutbox(id) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_OUTBOX, "readwrite");
        tx.objectStore(STORE_OUTBOX).delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
    });
}

// ==== Background Sync: reintentar envíos ====
self.addEventListener("sync", (e) => {
    if (e.tag === "asistencias-sync") {
        e.waitUntil(processOutbox());
    }
});

async function processOutbox() {
    const items = await listOutbox();
    for (const item of items) {
        const { url, body, headers, method } = item.payload || {};
        try {
            const res = await fetch(url, {
                method: method || "POST",
                headers: headers ? Object.fromEntries(headers) : { "Content-Type": "application/json" },
                body: body ? JSON.stringify(body) : null
            });
            if (res.ok || res.status === 409) { // duplicado o éxito
                await removeOutbox(item.id);
            }
        } catch (_) {
            // seguirán en cola
        }
    }
}
