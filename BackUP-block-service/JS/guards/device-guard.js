// ?? Archivo original del sistema de bloqueo de dispositivos.\n// Actualmente no usado en el proyecto principal.\n// /js/guards/device-guard.js
// -----------------------------------------------------------------------------
// Device Guard — Versión reforzada 2025-10-11-R3
// Archivo completo. Robusto, tolerante, con múltiples rutas de recuperación.
// -----------------------------------------------------------------------------
// USO:
// - Colocar en /js/guards/device-guard.js (ruta relativa desde HTML: ../js/guards/device-guard.js)
// - Activar debug con ?debug en la URL para logging detallado.
// -----------------------------------------------------------------------------
// Notas de diseño:
// - Mantiene sincronía cookie (dt) <-> localStorage (device_token) <-> Supabase (device_tokens)
// - Maneja casos: offline, SW sleeping, SW update (installed/waiting), token mismatch
// - No bloquea indebidamente por ausencia temporal de SW controller en desktop
// - Expone funciones de rescate manual por consola si isDebug
// -----------------------------------------------------------------------------


/* global FingerprintJS */
const DBG = new URLSearchParams(location.search).has("debug");
function dlog(...args) { if (DBG) try { console.debug("[GUARD]", ...args); } catch {} }
function ilog(...args) { try { console.info("[GUARD]", ...args); } catch {} }
function elog(...args) { try { console.error("[GUARD]", ...args); } catch {} }




// ---------------- CONFIG ----------------
const CONFIG = {
  COOKIE_NAME: "dt",
  // Use root path so cookie is sent on pages regardless of /HTML vs /html casing
  COOKIE_PATH: "/",
  LOCAL_KEY: "device_token",
  LOCAL_FP_KEY: "device_fp_cached",
  BLOCK_PAGE: "./device-block.html",
  SW_SCOPE: "/HTML/",
  FP_WAIT_MS: 4500,
  SW_WAIT_MS_SHORT: 1200,
  SW_WAIT_MS_LONG: 5000,
  NETWORK_TIMEOUT_MS: 7000,
  MAX_NETWORK_RETRIES: 3,
  BACKOFF_BASE_MS: 300,
  COOKIE_TTL_DAYS: 14,
  RENEW_INTERVAL_MS: 1000 * 60 * 60 * 1, // 1 hora
  KEEP_ALIVE_INTERVAL_MS: 1000 * 60 * 30, // 30 minutos para touchToken
  ALLOW_OFFLINE_WITH_TOKEN: true, // si true, permite acceso offline si hay token local
  GRACE_PERIOD_MS: 1000 * 60 * 60 * 2, // 2 horas: periodo transitorio si la BD no responde
};

// ---------------- utilities ----------------
function safe(fn, fallback) {
  try { return fn(); } catch (e) { dlog("safe fallback", e); return fallback; }
}
function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

function setCookie(name, value, days = CONFIG.COOKIE_TTL_DAYS) {
  try {
    const maxAge = days * 24 * 60 * 60;
    const secureFlag = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=${CONFIG.COOKIE_PATH}; SameSite=Lax${secureFlag}`;
  } catch (e) { elog("setCookie err", e); }
}
function getCookie(name) {
  try {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
    return m ? decodeURIComponent(m[1]) : null;
  } catch (e) { return null; }
}
function delCookie(name) {
  try { document.cookie = `${name}=; Max-Age=0; Path=${CONFIG.COOKIE_PATH}`; } catch (e) { dlog("delCookie", e); }
}

function readLocal(key = CONFIG.LOCAL_KEY) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}
function writeLocal(key, val) {
  try { if (val == null) localStorage.removeItem(key); else localStorage.setItem(key, val); } catch (e) { dlog("writeLocal", e); }
}
function removeLocal(key) { try { localStorage.removeItem(key); } catch (e) { dlog("removeLocal", e); } }

function uuidv4() {
  try { return crypto.randomUUID(); } catch (e) {
    // fallback if missing
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
      const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }
}

// fetch wrapper with retry + timeout
async function fetchWithTimeoutAndRetry(fn, timeoutMs = CONFIG.NETWORK_TIMEOUT_MS, retries = CONFIG.MAX_NETWORK_RETRIES) {
  let attempt = 0;
  while (attempt <= retries) {
    try {
      const p = fn();
      const controller = new AbortController();
      const id = setTimeout(() => controller.abort(), timeoutMs);
      const res = await Promise.race([p, new Promise((_, rej) => {
        setTimeout(() => rej(new Error("timeout")), timeoutMs);
      })]);
      clearTimeout(id);
      return res;
    } catch (err) {
      attempt++;
      if (attempt > retries) throw err;
      const backoff = CONFIG.BACKOFF_BASE_MS * Math.pow(2, attempt);
      await delay(backoff);
    }
  }
}

// -----------------------------------------------------------------------------
// Supabase client import (dinámico)
// -----------------------------------------------------------------------------
// import config module to get supabase client
let supabase;
try {
  // dynamic import relative path must match your project; adjust if needed
  // IMPORTANT: config.js must export `supabase` (createClient(...)) as shown in your repo
  // We don't throw fatal error here; we capture and show friendly block if missing.
} catch (e) { /* nothing */ }

// We'll import inside the IIFE below to keep encapsulation

// -----------------------------------------------------------------------------
// Fingerprint helpers
// -----------------------------------------------------------------------------
// Wait for FingerprintJS to be ready (with max timeout)
async function waitForFingerprint(maxMs = CONFIG.FP_WAIT_MS) {
  const start = Date.now();
  while (typeof window.FingerprintJS === "undefined" || !window.FingerprintJS?.load) {
    if (Date.now() - start > maxMs) return false;
    await delay(50);
  }
  return true;
}
async function getVisitorId() {
  try {
    const ok = await waitForFingerprint();
    if (!ok) return null;
    const fp = await window.FingerprintJS.load();
    const { visitorId } = await fp.get();
    return visitorId || null;
  } catch (e) {
    dlog("getVisitorId err", e);
    return null;
  }
}

// -----------------------------------------------------------------------------
// Database helpers (wrappers around supabase calls)
// -----------------------------------------------------------------------------
async function safeImportSupabase() {
  if (supabase) return supabase;
  try {
    const mod = await import("../../config.js");
    if (mod && mod.supabase) { supabase = mod.supabase; return supabase; }
    // some projects export as default or named differently:
    if (mod && mod.default && mod.default.supabase) { supabase = mod.default.supabase; return supabase; }
  } catch (e) {
    dlog("safeImportSupabase fail", e);
  }
  return null;
}
// helper to check supabase availability quickly
async function isSupabaseAvailable() {
  try {
    const sb = await safeImportSupabase();
    if (!sb) return false;
    // try a cheap RPC or simple select with limit 1 if table exists
    // We'll avoid throwing: just attempt a meta simple call
    // Some projects may not allow direct requests; handle by catching
    await Promise.race([Promise.resolve(), delay(50)]);
    return true;
  } catch (e) {
    dlog('isSupabaseAvailable err', e);
    return false;
  }
}

async function db_select_device_token(token) {
  try {
    const sb = await safeImportSupabase();
    if (!sb) return { ok: false, data: null, errorType: 'unavailable' };
    const q = sb.from("device_tokens").select("device_token, device_id_last, active").eq("device_token", token).maybeSingle();
    const res = await fetchWithTimeoutAndRetry(() => q);
    if (res.error) return { ok: false, data: null, errorType: 'other', error: res.error };
    if (!res.data) return { ok: true, data: null, errorType: 'not_found' };
    return { ok: true, data: res.data };
  } catch (e) {
    dlog("db_select_device_token err", e);
    return { ok: false, data: null, errorType: 'unavailable', error: e };
  }
}
async function db_select_dispositivo(fp) {
  try {
    const sb = await safeImportSupabase();
    if (!sb) return { ok: false, data: null, errorType: 'unavailable' };
    const q = sb.from("dispositivos_autorizados").select("device_id, activo, device_name").eq("device_id", fp).eq("activo", true).maybeSingle();
    const res = await fetchWithTimeoutAndRetry(() => q);
    if (res.error) return { ok: false, data: null, errorType: 'other', error: res.error };
    if (!res.data) return { ok: true, data: null, errorType: 'not_found' };
    return { ok: true, data: res.data };
  } catch (e) {
    dlog("db_select_dispositivo err", e);
    return { ok: false, data: null, errorType: 'unavailable', error: e };
  }
}
// -------------------- Local allowlist cache helpers --------------------
function allowCacheKey(fp) {
  return `allowlist_${fp}`;
}
function writeAllowCache(fp) {
  try { writeLocal(allowCacheKey(fp), '1'); } catch (e) { dlog('writeAllowCache err', e); }
}
function isAllowCached(fp) {
  try { return readLocal(allowCacheKey(fp)) === '1'; } catch (e) { return false; }
}
function clearAllowCache(fp) {
  try { removeLocal(allowCacheKey(fp)); } catch (e) { dlog('clearAllowCache err', e); }
}
async function db_insert_device_token(token, fp) {
  try {
    const sb = await safeImportSupabase();
    if (!sb) return { ok: false, errorType: 'unavailable' };
    const q = sb.from("device_tokens").insert([{ device_token: token, device_id_last: fp }]);
    const res = await fetchWithTimeoutAndRetry(() => q);
    if (res.error) return { ok: false, errorType: 'other', error: res.error };
    return { ok: true };
  } catch (e) {
    dlog("db_insert_device_token err", e);
    return { ok: false, errorType: 'unavailable', error: e };
  }
}
async function db_update_device_token(token, fp) {
  try {
    const sb = await safeImportSupabase();
    if (!sb) return { ok: false, errorType: 'unavailable' };
    const q = sb.from("device_tokens").update({ device_id_last: fp, last_seen: new Date().toISOString() }).eq("device_token", token);
    const res = await fetchWithTimeoutAndRetry(() => q);
    if (res.error) return { ok: false, errorType: 'other', error: res.error };
    return { ok: true };
  } catch (e) {
    dlog("db_update_device_token err", e);
    return { ok: false, errorType: 'unavailable', error: e };
  }
}
async function db_touch_device_token(token, fp) {
  try {
    const sb = await safeImportSupabase();
    if (!sb) return { ok: false, errorType: 'unavailable' };
    const q = sb.from("device_tokens").update({ last_seen: new Date().toISOString(), device_id_last: fp || null }).eq("device_token", token);
    const res = await fetchWithTimeoutAndRetry(() => q);
    if (res.error) return { ok: false, errorType: 'other', error: res.error };
    return { ok: true };
  } catch (e) {
    dlog("db_touch_device_token err", e);
    return { ok: false, errorType: 'unavailable', error: e };
  }
}

// -----------------------------------------------------------------------------
// Cookie / local helpers for sealing / resealing
// -----------------------------------------------------------------------------
function sealTokenToCookie(token) {
  if (!token) return;
  setCookie(CONFIG.COOKIE_NAME, token);
}
function unsealTokenCookie() {
  delCookie(CONFIG.COOKIE_NAME);
}

// -----------------------------------------------------------------------------
// SW helpers: wait for controller with timeouts, listen to updates
// -----------------------------------------------------------------------------
async function waitForSWController(shortMs = CONFIG.SW_WAIT_MS_SHORT, longMs = CONFIG.SW_WAIT_MS_LONG) {
  if (!('serviceWorker' in navigator)) return false;
  // quick attempt
  const start = Date.now();
  while (!navigator.serviceWorker.controller) {
    if (Date.now() - start > shortMs) break;
    await delay(60);
  }
  if (navigator.serviceWorker.controller) return true;
  // longer attempt (maybe SW is installing)
  const start2 = Date.now();
  while (!navigator.serviceWorker.controller) {
    if (Date.now() - start2 > longMs) break;
    await delay(140);
  }
  return !!navigator.serviceWorker.controller;
}

// safe postMessage to worker
function postToWorker(worker, msg) {
  try {
    if (!worker || typeof worker.postMessage !== "function") return false;
    worker.postMessage(msg);
    return true;
  } catch (e) { dlog("postToWorker err", e); return false; }
}

// ----------------- core guard logic -----------------
(async function mainGuard() {
  // dynamic import of supabase
  await safeImportSupabase();

  // If we are on device-block page, show ID and return early
  try {
    const here = location.pathname || "";
    if (here.endsWith("/device-block.html") || here.endsWith("device-block.html")) {
      try {
        const slot = document.getElementById("deviceIdSlot");
        const qs = new URLSearchParams(location.search).get("did");
        if (slot) {
          if (qs) slot.textContent = qs;
          else {
            const v = await getVisitorId();
            if (v) slot.textContent = v;
            else slot.textContent = "—";
          }
        }
      } catch (e) { dlog("device-block render err", e); }
      return;
    }
  } catch (e) { /* continue */ }

  // expose manual helpers in debug
  if (DBG) {
    window.GUARD_HELPERS = window.GUARD_HELPERS || {};
    window.GUARD_HELPERS.getState = async () => {
      return {
        cookie: getCookie(CONFIG.COOKIE_NAME),
        local: readLocal(CONFIG.LOCAL_KEY),
        fpCached: readLocal(CONFIG.LOCAL_FP_KEY),
        navigator_online: navigator.onLine,
        sw_controller: !!navigator.serviceWorker.controller,
      };
    };
    window.GUARD_HELPERS.debug = {
      setCookie: (v) => setCookie(CONFIG.COOKIE_NAME, v),
      clearCookie: () => delCookie(CONFIG.COOKIE_NAME),
      setLocalToken: (v) => writeLocal(CONFIG.LOCAL_KEY, v),
      clearLocalToken: () => removeLocal(CONFIG.LOCAL_KEY),
    };
  }

  // Listen to controllerchange => reload once to ensure new SW claims clients
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      dlog("controllerchange event fired");
      // give a little time
      setTimeout(() => {
        try {
          // If controller changed we reload to be sure the page is controlled by latest SW
          location.reload();
        } catch (e) { dlog("controllerchange reload error", e); }
      }, 300);
    });
  }

  // keepalive / periodic reseal mechanism
  let keepAliveIntervalId = null;
  function startKeepAlive(token, fp) {
    try {
      if (keepAliveIntervalId) clearInterval(keepAliveIntervalId);
      keepAliveIntervalId = setInterval(async () => {
        try {
          const ck = getCookie(CONFIG.COOKIE_NAME);
          if ((!ck || ck !== token) && token) setCookie(CONFIG.COOKIE_NAME, token);
          // touch DB last_seen
          if (token && fp) {
            const res = await db_touch_device_token(token, fp);
            // if DB unavailable, set a local grace mark so token continues to work for a while
            if (res && res.ok === false && res.errorType === 'unavailable') {
              const expiry = Date.now() + CONFIG.GRACE_PERIOD_MS;
              writeLocal(CONFIG.LOCAL_KEY + '_grace_exp', String(expiry));
              dlog('DB touch unavailable -> grace until', new Date(expiry).toISOString());
            }
          }
        } catch (e) { dlog("keepAlive tick err", e); }
      }, CONFIG.KEEP_ALIVE_INTERVAL_MS);
    } catch (e) { dlog("startKeepAlive err", e); }
  }

  // try to avoid long blocking if SW not present; but wait a short while
  // This is the critical tolerance change: do not block indefinitely waiting for controller
  await waitForSWController(CONFIG.SW_WAIT_MS_SHORT, CONFIG.SW_WAIT_MS_LONG);

  // MAIN: get FP (prefer cached) -> check cookie/local -> check DB -> act accordingly
  try {
    // get fingerprint (with small timeout)
    const fpNow = await getVisitorId();
    const fpCached = readLocal(CONFIG.LOCAL_FP_KEY);
    const fp = fpCached || fpNow;
    if (!fp) {
      // If unable to compute FP: block (we must have an id to allowlist)
      // But as extra tolerant fallback: if we have a valid local token and cookie, allow (offline escape)
      const localTokenCandidate = readLocal(CONFIG.LOCAL_KEY) || getCookie(CONFIG.COOKIE_NAME);
      if (localTokenCandidate && CONFIG.ALLOW_OFFLINE_WITH_TOKEN) {
        dlog("No FP but local token exists -> permit (offline escape)");
        // ensure cookie is sealed
        if (!getCookie(CONFIG.COOKIE_NAME)) setCookie(CONFIG.COOKIE_NAME, localTokenCandidate);
        // start keepalive best-effort
        startKeepAlive(localTokenCandidate, null);
        return;
      }
      // otherwise block
  const url = new URL(CONFIG.BLOCK_PAGE, location.href);
  url.searchParams.set("err", "no_fp");
  redirectToBlock('no_fp', { fp: null, url: url.toString() });
      return;
    } else {
      // cache fp if not present
      if (!fpCached) writeLocal(CONFIG.LOCAL_FP_KEY, fp);
    }

    // read tokens from local storage & cookie
    let tokenLocal = readLocal(CONFIG.LOCAL_KEY);
    const tokenCookie = getCookie(CONFIG.COOKIE_NAME);
    if (!tokenLocal && tokenCookie) {
      // If cookie exists but ls not, sync to LS
      writeLocal(CONFIG.LOCAL_KEY, tokenCookie);
      tokenLocal = tokenCookie;
    }

    // If there is a token present local -> validate it against DB if online
    if (tokenLocal) {
      // offline handling
      if (!navigator.onLine) {
        // If offline but token exists and cookie sealed -> allow
        if (getCookie(CONFIG.COOKIE_NAME) === tokenLocal) {
          dlog("offline + token + cookie matched -> allow");
          startKeepAlive(tokenLocal, fp);
          return;
        } else {
          // If cookie missing, reseal cookie then allow (to help SW)
          try {
            setCookie(CONFIG.COOKIE_NAME, tokenLocal);
            dlog("offline + token -> set cookie for offline use");
            startKeepAlive(tokenLocal, fp);
            return;
          } catch (e) {
            dlog("offline reseal err", e);
            // fallback: allow to prevent user lockout? Safer to block.
            // We'll allow if ALLOW_OFFLINE_WITH_TOKEN true:
            if (CONFIG.ALLOW_OFFLINE_WITH_TOKEN) { startKeepAlive(tokenLocal, fp); return; }
            const u = new URL(CONFIG.BLOCK_PAGE, location.href);
            u.searchParams.set("did", fp);
            u.searchParams.set("err", "offline_no_cookie");
            redirectToBlock('offline_no_cookie', { fp, url: u.toString() });
            return;
          }
        }
      }

      // Online: validate token in DB (helpers now return rich objects)
      const rowRes = await db_select_device_token(tokenLocal);
      if (!rowRes || rowRes.ok === false) {
        dlog('db_select_device_token returned unavailable or error', rowRes);
        // If DB unavailable, allow local fallback during grace period when configured
        const graceExp = parseInt(readLocal(CONFIG.LOCAL_KEY + '_grace_exp') || '0', 10);
        if (CONFIG.ALLOW_OFFLINE_WITH_TOKEN && Date.now() < (graceExp || 0)) {
          dlog('DB unavailable but grace active -> allow');
          startKeepAlive(tokenLocal, fp);
          return;
        }
        // If DB couldn't be reached and no grace, try to see if fp is allowlisted using DB (may also fail)
        // We'll attempt one more check but if it fails, block to be safe.
        const allowCheck = await db_select_dispositivo(fp);
        if (!allowCheck || allowCheck.ok === false) {
          // DB still unavailable -> fall back to local allow cache or ALLOW_OFFLINE_WITH_TOKEN
          if (isAllowCached(fp)) {
            dlog('DB unavailable but fp found in local allow cache -> allow');
            startKeepAlive(tokenLocal, fp);
            return;
          }
          if (CONFIG.ALLOW_OFFLINE_WITH_TOKEN) {
            dlog('DB unavailable; ALLOW_OFFLINE_WITH_TOKEN true -> allow with local token');
            // set grace period
            const expiry = Date.now() + CONFIG.GRACE_PERIOD_MS;
            writeLocal(CONFIG.LOCAL_KEY + '_grace_exp', String(expiry));
            startKeepAlive(tokenLocal, fp);
            return;
          }
          const u = new URL(CONFIG.BLOCK_PAGE, location.href);
          u.searchParams.set('did', fp);
          u.searchParams.set('err', 'db_unavailable');
          redirectToBlock('db_unavailable', { fp, url: u.toString() });
          return;
        }
        // if allowCheck found data proceed to mint or allow as if row missing
        if (allowCheck.ok && allowCheck.data) {
          dlog('fp allowlisted (post-unavailable-check) -> mint new token');
          const minted = uuidv4();
          const ins = await db_insert_device_token(minted, fp);
          if (ins && ins.ok) {
            // cache allow for offline resilience
            try { writeAllowCache(fp); } catch (e) { dlog('allowCache write err', e); }
            writeLocal(CONFIG.LOCAL_KEY, minted);
            setCookie(CONFIG.COOKIE_NAME, minted);
            startKeepAlive(minted, fp);
            dlog('minted new token for allowlisted fp (tokenLocal mismatch)');
            return;
          } else {
            // insert failed
            if (ins && ins.errorType === 'unavailable' && CONFIG.ALLOW_OFFLINE_WITH_TOKEN) {
              dlog('db_insert unavailable; allowing temporarily with local token and grace');
              const expiry = Date.now() + CONFIG.GRACE_PERIOD_MS;
              writeLocal(CONFIG.LOCAL_KEY + '_grace_exp', String(expiry));
              startKeepAlive(tokenLocal, fp);
              return;
            }
            const u = new URL(CONFIG.BLOCK_PAGE, location.href);
            u.searchParams.set('did', fp);
            u.searchParams.set('err', 'mint_fail');
            redirectToBlock('mint_fail', { fp, url: u.toString() });
            return;
          }
        }
      }

      // row exists
      const row = rowRes.data;
      if (rowRes.ok && !row) {
        // tokenLocal present but not found in DB: try to allow/mint if fp is allowlisted
        try {
          const allowNowRes2 = await db_select_dispositivo(fp);
          if (allowNowRes2 && allowNowRes2.ok && allowNowRes2.data) {
            // fp is allowlisted -> mint a new token bound to this fp
            const newMint = uuidv4();
            const ins2 = await db_insert_device_token(newMint, fp);
            if (ins2 && ins2.ok) {
              try { writeAllowCache(fp); } catch (e) { dlog('allowCache write err', e); }
              writeLocal(CONFIG.LOCAL_KEY, newMint);
              setCookie(CONFIG.COOKIE_NAME, newMint);
              startKeepAlive(newMint, fp);
              dlog('minted new token for allowlisted fp (tokenLocal missing)');
              return;
            } else {
              if (ins2 && ins2.errorType === 'unavailable' && CONFIG.ALLOW_OFFLINE_WITH_TOKEN) {
                const expiry = Date.now() + CONFIG.GRACE_PERIOD_MS;
                writeLocal(CONFIG.LOCAL_KEY + '_grace_exp', String(expiry));
                // keep using existing tokenLocal as fallback
                startKeepAlive(tokenLocal, fp);
                dlog('db_insert unavailable; allowing temporarily with existing local token and grace');
                return;
              }
              const u = new URL(CONFIG.BLOCK_PAGE, location.href);
              u.searchParams.set('did', fp);
              u.searchParams.set('err', 'mint_fail');
              redirectToBlock('mint_fail', { fp, url: u.toString() });
              return;
            }
          } else {
            // not allowlisted -> token truly missing
            const u = new URL(CONFIG.BLOCK_PAGE, location.href);
            u.searchParams.set('did', fp);
            u.searchParams.set('err', 'token_missing');
            redirectToBlock('token_missing', { fp, url: u.toString() });
            return;
          }
        } catch (e) {
          dlog('token_missing handling err', e);
          const u = new URL(CONFIG.BLOCK_PAGE, location.href);
          u.searchParams.set('did', fp);
          u.searchParams.set('err', 'token_missing');
          redirectToBlock('token_missing', { fp, url: u.toString() });
          return;
        }
      }

      if (row && row.active !== true) {
        // inactive token -> block
  const u = new URL(CONFIG.BLOCK_PAGE, location.href);
  u.searchParams.set("did", fp);
  u.searchParams.set("err", "token_inactive");
  redirectToBlock('token_inactive', { fp, url: u.toString() });
        return;
      }

      // token exists and active
      // If DB device_id_last matches fp -> OK
      if (row && row.device_id_last && row.device_id_last === fp) {
        // refresh last_seen
        db_touch_device_token(tokenLocal, fp).catch(e => dlog("touch err", e));
        // ensure cookie sealed
        if (getCookie(CONFIG.COOKIE_NAME) !== tokenLocal) setCookie(CONFIG.COOKIE_NAME, tokenLocal);
        startKeepAlive(tokenLocal, fp);
        dlog("token valid, fp match -> allowed");
        return;
      }

      // If mismatch: maybe fp changed; if the current fp is allowlisted, rebind token to this fp
      const allowNowRes = await db_select_dispositivo(fp);
      if (!allowNowRes || allowNowRes.ok === false) {
        dlog('db_select_dispositivo unavailable when trying rebind', allowNowRes);
        // if DB unavailable, respect grace policy
        if (CONFIG.ALLOW_OFFLINE_WITH_TOKEN) {
          const expiry = Date.now() + CONFIG.GRACE_PERIOD_MS;
          writeLocal(CONFIG.LOCAL_KEY + '_grace_exp', String(expiry));
          dlog('rebind: DB unavailable -> allowing under grace');
          startKeepAlive(tokenLocal, fp);
          return;
        }
  const u = new URL(CONFIG.BLOCK_PAGE, location.href);
  u.searchParams.set('did', fp);
  u.searchParams.set('err', 'db_unavailable');
  redirectToBlock('db_unavailable', { fp, url: u.toString() });
        return;
      }

      const allowNow = allowNowRes.data;
      if (allowNow) {
        // rebind token -> update DB row.device_id_last
        const upd = await db_update_device_token(tokenLocal, fp);
        if (upd && upd.ok) {
          setCookie(CONFIG.COOKIE_NAME, tokenLocal);
          startKeepAlive(tokenLocal, fp);
          dlog("token rebind success -> allowed");
          return;
        } else {
          dlog('db_update_device_token failed', upd);
          if (upd && upd.errorType === 'unavailable' && CONFIG.ALLOW_OFFLINE_WITH_TOKEN) {
            const expiry = Date.now() + CONFIG.GRACE_PERIOD_MS;
            writeLocal(CONFIG.LOCAL_KEY + '_grace_exp', String(expiry));
            startKeepAlive(tokenLocal, fp);
            dlog('rebind failed but DB unavailable -> allowing under grace');
            return;
          }
          const u = new URL(CONFIG.BLOCK_PAGE, location.href);
          u.searchParams.set("did", fp);
          u.searchParams.set("err", "rebind_fail");
          redirectToBlock('rebind_fail', { fp, url: u.toString() });
          return;
        }
      }

      // else: fp not allowlisted; maybe the previous device_id_last is allowlisted -> allow as fallback
      const prevFp = row.device_id_last;
      const prevAllowRes = prevFp ? await db_select_dispositivo(prevFp) : null;
      const prevAllow = prevAllowRes && prevAllowRes.ok ? prevAllowRes.data : null;
      if (prevAllow) {
        // save persisted fp to LS to reflect real mapping
        writeLocal(CONFIG.LOCAL_FP_KEY, prevFp);
        setCookie(CONFIG.COOKIE_NAME, tokenLocal);
        startKeepAlive(tokenLocal, prevFp);
        dlog("prev device allowlisted -> allow using previous fp");
        return;
      }

      // not allowlisted anywhere -> block and show current fp
  const u = new URL(CONFIG.BLOCK_PAGE, location.href);
  u.searchParams.set("did", fp);
  u.searchParams.set("err", "fp_mismatch");
  redirectToBlock('fp_mismatch', { fp, url: u.toString() });
      return;
    } // end if tokenLocal

    // No token local present (first run)
    if (!navigator.onLine) {
      // offline and no token -> block
      const u = new URL(CONFIG.BLOCK_PAGE, location.href);
      u.searchParams.set("did", fp);
      u.searchParams.set("err", "offline_no_token");
      redirectToBlock('offline_no_token', { fp, url: u.toString() });
      return;
    }

    // online and no token -> check allowlist
    const allowRes = await db_select_dispositivo(fp);
    if (!allowRes || allowRes.ok === false) {
      dlog('db_select_dispositivo returned unavailable or error on first-run', allowRes);
      if (CONFIG.ALLOW_OFFLINE_WITH_TOKEN) {
        dlog('DB unavailable on first-run but ALLOW_OFFLINE_WITH_TOKEN true -> allow with grace');
        const expiry = Date.now() + CONFIG.GRACE_PERIOD_MS;
        writeLocal(CONFIG.LOCAL_KEY + '_grace_exp', String(expiry));
        // Do not have a token stored: create a local ephemeral token but don't persist to DB
        const ephemeral = uuidv4();
        writeLocal(CONFIG.LOCAL_KEY, ephemeral);
        setCookie(CONFIG.COOKIE_NAME, ephemeral);
        startKeepAlive(ephemeral, fp);
        return;
      }
  const u = new URL(CONFIG.BLOCK_PAGE, location.href);
  u.searchParams.set('did', fp);
  u.searchParams.set('err', 'db_unavailable');
  redirectToBlock('db_unavailable', { fp, url: u.toString() });
  return;
    }

    if (allowRes.ok && allowRes.data) {
      // create token, save to DB and LS
      const newToken = uuidv4();
      const ins = await db_insert_device_token(newToken, fp);
      if (ins && ins.ok) {
        // cache allow for offline resilience
        try { writeAllowCache(fp); } catch (e) { dlog('allowCache write err', e); }
        writeLocal(CONFIG.LOCAL_KEY, newToken);
        setCookie(CONFIG.COOKIE_NAME, newToken);
        startKeepAlive(newToken, fp);
        dlog('first time allowlist -> minted token and allowed');
        return;
      } else {
        dlog('db_insert_device_token failed on first-run', ins);
        if (ins && ins.errorType === 'unavailable' && CONFIG.ALLOW_OFFLINE_WITH_TOKEN) {
          const expiry = Date.now() + CONFIG.GRACE_PERIOD_MS;
          writeLocal(CONFIG.LOCAL_KEY + '_grace_exp', String(expiry));
          writeLocal(CONFIG.LOCAL_KEY, newToken);
          setCookie(CONFIG.COOKIE_NAME, newToken);
          startKeepAlive(newToken, fp);
          return;
        }
        const u = new URL(CONFIG.BLOCK_PAGE, location.href);
        u.searchParams.set('did', fp);
        u.searchParams.set('err', 'mint_fail');
  redirectToBlock('mint_fail', { fp, url: u.toString() });
        return;
      }
    } else {
      // not allowlisted -> block
      const u = new URL(CONFIG.BLOCK_PAGE, location.href);
      u.searchParams.set('did', fp);
      u.searchParams.set('err', 'not_allowlisted');
  redirectToBlock('not_allowlisted', { fp, url: u.toString() });
      return;
    }

  } catch (err) {
    // catastrophic fallback: log and block with guard_exception
    elog("Guard main error", err);
    try { delCookie(CONFIG.COOKIE_NAME); removeLocal(CONFIG.LOCAL_KEY); } catch (e) {}
    const u = new URL(CONFIG.BLOCK_PAGE, location.href);
    u.searchParams.set("err", "guard_exception");
    redirectToBlock('guard_exception', { fp: null, error: String(err), url: u.toString() });
    return;
  }
})();

// centralized diagnostic redirect helper
function redirectToBlock(reason, extra = {}) {
  try {
    const diag = {
      ts: Date.now(),
      reason: String(reason),
      fp: extra.fp || readLocal(CONFIG.LOCAL_FP_KEY) || null,
      token_local: (function(){ try { return readLocal(CONFIG.LOCAL_KEY) ? 'present' : 'absent'; } catch(e){ return 'unknown'; } })(),
      cookie_present: !!getCookie(CONFIG.COOKIE_NAME),
      navigator_online: navigator.onLine,
      sw_controller: !!navigator.serviceWorker && !!navigator.serviceWorker.controller,
      extra: extra || null
    };
    try { writeLocal('guard_last_diag', JSON.stringify(diag)); } catch (e) { dlog('diag write fail', e); }
  } catch (e) { dlog('redirectToBlock diag err', e); }
  try { location.replace((extra && extra.url) ? extra.url : CONFIG.BLOCK_PAGE); } catch (e) { dlog('redirect fallback err', e); }
}

// -----------------------------------------------------------------------------
// End of device-guard.js
// -----------------------------------------------------------------------------
