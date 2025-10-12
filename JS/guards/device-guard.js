// /js/guards/device-guard.js
// -----------------------------------------------------------------------------
// Versión resiliente con auto-reconexión SW — 2025-10-09
// Control de Asistencia TPP
// -----------------------------------------------------------------------------

(async () => {
  const { supabase } = await import("../../config.js");

  // -------------------- CONFIG --------------------
  const COOKIE_NAME = "dt";
  const COOKIE_PATH = "/HTML";
  const TOKEN_KEY = "device_token";
  const DB_NAME = "tpp_device_store";
  const DB_STORE = "tokens";
  const COOKIE_TTL_DAYS = 14;
  const RENEW_INTERVAL_MS = 60 * 60 * 1000; // 1h
  const SW_PATH = "/HTML/sw.js";
  const BLOCK_PAGE = "./device-block.html";
  const log = (...a) => console.debug("[GUARD]", ...a);
  const errlog = (...a) => console.error("[GUARD ERROR]", ...a);

  const delay = (ms) => new Promise((res) => setTimeout(res, ms));
  const uuidv4 = () =>
    crypto.randomUUID?.() ||
    ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, (c) =>
      (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)
    );

  // -------------------- SERVICE WORKER HANDSHAKE --------------------
  async function ensureSWReady(maxMs = 8000) {
    const start = Date.now();
    try {
      // Si ya hay control activo
      if (navigator.serviceWorker.controller) return true;

      // Si no hay registro, intenta registrar
      const reg = await navigator.serviceWorker.getRegistration("/HTML/");
      if (!reg) {
        await navigator.serviceWorker.register(SW_PATH, { scope: "/HTML/" });
      }

      // Esperar hasta que esté controlado o timeout
      while (Date.now() - start < maxMs) {
        const ctrl = navigator.serviceWorker.controller;
        if (ctrl && ctrl.state === "activated") return true;
        await delay(200);
      }

      // Si no se logró controlar, se reintenta forzando actualización
      const reg2 = await navigator.serviceWorker.register(SW_PATH, { scope: "/HTML/" });
      if (reg2.waiting) reg2.waiting.postMessage({ type: "SKIP_WAITING" });
      await delay(1000);
      return !!navigator.serviceWorker.controller;
    } catch (e) {
      errlog("ensureSWReady", e);
      return false;
    }
  }

  // -------------------- INDEXEDDB --------------------
  async function idbOpen() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = (ev) => {
        const db = ev.target.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = (e) => reject(e);
    });
  }
  async function idbGet(key) {
    try {
      const db = await idbOpen();
      return new Promise((res, rej) => {
        const tx = db.transaction(DB_STORE, "readonly");
        const st = tx.objectStore(DB_STORE);
        const rq = st.get(key);
        rq.onsuccess = () => res(rq.result?.value || null);
        rq.onerror = (e) => rej(e);
      });
    } catch {
      return null;
    }
  }
  async function idbSet(key, value) {
    try {
      const db = await idbOpen();
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).put({ key, value, ts: Date.now() });
      return true;
    } catch {
      return false;
    }
  }
  async function idbDel(key) {
    try {
      const db = await idbOpen();
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).delete(key);
      return true;
    } catch {
      return false;
    }
  }

  // -------------------- COOKIE + LOCAL STORAGE --------------------
  function setCookie(name, value, days = COOKIE_TTL_DAYS) {
    const maxAge = days * 86400;
    document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=${COOKIE_PATH}; SameSite=Lax; Secure`;
  }
  function getCookie(name) {
    const ck = document.cookie || "";
    const m = ck.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return m ? decodeURIComponent(m[1]) : null;
  }
  function delCookie(name) {
    document.cookie = `${name}=; Max-Age=0; Path=${COOKIE_PATH}`;
  }
  const readLocalToken = () => localStorage.getItem(TOKEN_KEY);
  const saveLocalToken = (t) => localStorage.setItem(TOKEN_KEY, t);
  const clearLocalToken = () => localStorage.removeItem(TOKEN_KEY);

  // -------------------- FINGERPRINT --------------------
  async function waitForFP(maxMs = 5000) {
    const start = Date.now();
    while (!window.FingerprintJS?.load) {
      if (Date.now() - start > maxMs) return false;
      await delay(50);
    }
    return true;
  }
  async function getVisitorId() {
    try {
      const ready = await waitForFP();
      if (!ready) return null;
      const fp = await window.FingerprintJS.load();
      const { visitorId } = await fp.get();
      return visitorId || null;
    } catch (e) {
      errlog("getVisitorId", e);
      return null;
    }
  }

  // -------------------- SUPABASE --------------------
  async function fetchTokenRow(token) {
    if (!token) return null;
    const { data, error } = await supabase
      .from("device_tokens")
      .select("device_token, device_id_last, active")
      .eq("device_token", token)
      .maybeSingle();
    if (error) return null;
    return data || null;
  }
  async function isAllowlisted(fp) {
    if (!fp) return false;
    const { data, error } = await supabase
      .from("dispositivos_autorizados")
      .select("device_id, activo")
      .eq("device_id", fp)
      .eq("activo", true)
      .maybeSingle();
    if (error) return false;
    return !!data;
  }
  async function mintToken(fp) {
    try {
      const tok = uuidv4();
      const { error } = await supabase
        .from("device_tokens")
        .insert([{ device_token: tok, device_id_last: fp }]);
      if (error) throw error;
      saveLocalToken(tok);
      setCookie(COOKIE_NAME, tok);
      await idbSet(TOKEN_KEY, tok);
      return tok;
    } catch (e) {
      errlog("mintToken", e);
      return null;
    }
  }
  async function rebindTokenToFP(token, fp) {
    try {
      const { error } = await supabase
        .from("device_tokens")
        .update({ device_id_last: fp, last_seen: new Date().toISOString() })
        .eq("device_token", token);
      return !error;
    } catch {
      return false;
    }
  }
  async function touchToken(token, fp) {
    try {
      await supabase
        .from("device_tokens")
        .update({ last_seen: new Date().toISOString(), device_id_last: fp })
        .eq("device_token", token);
    } catch { }
  }

  // -------------------- BLOQUEO --------------------
  function goBlock(params = {}) {
    try {
      delCookie(COOKIE_NAME);
      idbDel(TOKEN_KEY);
      const url = new URL(BLOCK_PAGE, window.location.href);
      Object.entries(params).forEach(([k, v]) => v != null && url.searchParams.set(k, v));
      window.location.replace(url.toString());
    } catch (e) {
      errlog("goBlock", e);
    }
  }

  // -------------------- SYNC --------------------
  async function recoverToken() {
    const local = readLocalToken();
    const cookie = getCookie(COOKIE_NAME);
    const idbToken = await idbGet(TOKEN_KEY);
    return local || cookie || idbToken || null;
  }
  async function syncTokenStores(token) {
    if (!token) return false;
    const local = readLocalToken();
    const cookie = getCookie(COOKIE_NAME);
    const idbToken = await idbGet(TOKEN_KEY);
    if (local !== token) saveLocalToken(token);
    if (cookie !== token) setCookie(COOKIE_NAME, token);
    if (idbToken !== token) await idbSet(TOKEN_KEY, token);
    return true;
  }
  function periodicReseal(token) {
    setInterval(() => {
      const ck = getCookie(COOKIE_NAME);
      if (!ck || ck !== token) setCookie(COOKIE_NAME, token);
    }, RENEW_INTERVAL_MS);
  }
  async function silentRevalidation(fp, token) {
    const row = await fetchTokenRow(token);
    if (!row || row.active !== true) return false;
    if (row.device_id_last !== fp) {
      const allowed = await isAllowlisted(fp);
      if (!allowed) return false;
      await rebindTokenToFP(token, fp);
    }
    await syncTokenStores(token);
    await touchToken(token, fp);
    return true;
  }

  // -------------------- MAIN FLOW --------------------
  try {
    const here = location.pathname;
    const isBlock = here.endsWith("device-block.html") || here.endsWith("/device-block.html");
    if (isBlock) {
      const qs = new URLSearchParams(location.search).get("did");
      const slot = document.getElementById("deviceIdSlot");
      const id = qs || (await getVisitorId());
      if (slot && id) slot.textContent = id;
      return;
    }

    // Esperar a que el Service Worker esté activo antes de continuar
    const swReady = await ensureSWReady();
    if (!swReady) {
      errlog("SW no disponible, intentando continuar en modo seguro");
    }

    const fp = await getVisitorId();
    if (!fp) {
      clearLocalToken();
      delCookie(COOKIE_NAME);
      idbDel(TOKEN_KEY);
      goBlock({ err: "no_fp" });
      return;
    }

    const online = navigator.onLine !== false;
    let token = await recoverToken();

    if (!token && !online) {
      goBlock({ did: fp, err: "offline_no_token" });
      return;
    }

    if (!token && online) {
      const allowed = await isAllowlisted(fp);
      if (!allowed) {
        goBlock({ did: fp, err: "not_allowlisted" });
        return;
      }
      token = await mintToken(fp);
      if (token) {
        periodicReseal(token);
        return;
      }
      goBlock({ did: fp, err: "mint_fail" });
      return;
    }

    if (token) {
      if (online) {
        const ok = await silentRevalidation(fp, token);
        if (!ok) {
          clearLocalToken();
          delCookie(COOKIE_NAME);
          idbDel(TOKEN_KEY);
          goBlock({ did: fp, err: "token_invalid_or_mismatch" });
          return;
        }
        periodicReseal(token);
        return;
      } else {
        await syncTokenStores(token);
        periodicReseal(token);
        return;
      }
    }

    goBlock({ did: fp, err: "unhandled_case" });
  } catch (e) {
    errlog("main", e);
    clearLocalToken();
    delCookie(COOKIE_NAME);
    idbDel(TOKEN_KEY);
    goBlock({ err: "guard_exception" });
  }
})();
