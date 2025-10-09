// /js/guards/device-guard.js
// -----------------------------------------------------------------------------
// Endurecido persistente — versión reforzada 2025-10
// Evita bloqueos falsos tras horas de uso o actualizaciones silenciosas.
// Mantiene sincronía entre cookie, localStorage y Supabase.
// Ahora con integración directa con el SW (SYNC_SESSION).
// -----------------------------------------------------------------------------

(async () => {
  const { supabase } = await import("../../config.js");

  // -------------------- CONFIG --------------------
  const COOKIE_NAME = "dt";
  const COOKIE_PATH = "/HTML";
  const TOKEN_KEY = "device_token";
  const COOKIE_TTL_DAYS = 14;
  const BLOCK_PAGE = "./device-block.html";
  const SW_SCOPE = "/HTML/";
  const RENEW_INTERVAL_MS = 60 * 60 * 1000; // 1 hora
  const logError = (...a) => console.error("[GUARD ERROR]", ...a);

  // -------------------- UTILIDADES --------------------
  const delay = (ms) => new Promise(res => setTimeout(res, ms));
  const uuidv4 = () => crypto.randomUUID?.() ||
    ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c =>
      (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4))).toString(16)
    );

  // -------------------- COOKIES --------------------
  function setCookie(name, value, days = COOKIE_TTL_DAYS) {
    try {
      const maxAge = days * 86400;
      document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=${COOKIE_PATH}; SameSite=Lax; Secure`;
    } catch (e) { logError("setCookie", e); }
  }
  function getCookie(name) {
    try {
      const ck = document.cookie || "";
      const m = ck.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
      return m ? decodeURIComponent(m[1]) : null;
    } catch { return null; }
  }
  function delCookie(name) {
    try { document.cookie = `${name}=; Max-Age=0; Path=${COOKIE_PATH}`; } catch (e) { logError("delCookie", e); }
  }

  // -------------------- LOCAL STORAGE --------------------
  const readLocalToken = () => { try { return localStorage.getItem(TOKEN_KEY) || null; } catch { return null; } };
  const saveLocalToken = (t) => { try { if (t) localStorage.setItem(TOKEN_KEY, t); } catch { } };
  const clearLocalToken = () => { try { localStorage.removeItem(TOKEN_KEY); } catch { } };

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
    } catch (e) { logError("getVisitorId", e); return null; }
  }

  // -------------------- SUPABASE --------------------
  async function fetchTokenRow(token) {
    if (!token) return null;
    try {
      const { data, error } = await supabase
        .from("device_tokens")
        .select("device_token, device_id_last, active")
        .eq("device_token", token)
        .maybeSingle();
      if (error) throw error;
      return data || null;
    } catch (e) { logError("fetchTokenRow", e); return null; }
  }

  async function isAllowlisted(fp) {
    if (!fp) return false;
    try {
      const { data, error } = await supabase
        .from("dispositivos_autorizados")
        .select("device_id, activo")
        .eq("device_id", fp)
        .eq("activo", true)
        .maybeSingle();
      if (error) return false;
      return !!data;
    } catch { return false; }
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
      return tok;
    } catch (e) { logError("mintToken", e); return null; }
  }

  async function rebindTokenToFP(token, fp) {
    try {
      const { error } = await supabase
        .from("device_tokens")
        .update({ device_id_last: fp, last_seen: new Date().toISOString() })
        .eq("device_token", token);
      return !error;
    } catch (e) { logError("rebindTokenToFP", e); return false; }
  }

  async function touchToken(token, fp) {
    try {
      await supabase
        .from("device_tokens")
        .update({ last_seen: new Date().toISOString(), device_id_last: fp || null })
        .eq("device_token", token);
    } catch { }
  }

  // -------------------- BLOQUEO --------------------
  function goBlock(params = {}) {
    try {
      delCookie(COOKIE_NAME);
      const url = new URL(BLOCK_PAGE, window.location.href);
      Object.entries(params).forEach(([k, v]) => v != null && url.searchParams.set(k, v));
      window.location.replace(url.toString());
    } catch (e) { logError("goBlock", e); }
  }

  // -------------------- SW --------------------
  async function ensureSWReady(maxMs = 4000) {
    if (!("serviceWorker" in navigator)) return true;
    const start = Date.now();
    while (!navigator.serviceWorker.controller) {
      if (Date.now() - start > maxMs) return false;
      await delay(100);
    }
    return true;
  }

  function periodicReseal(token) {
    setInterval(() => {
      try {
        const ck = getCookie(COOKIE_NAME);
        if (!ck && token) {
          setCookie(COOKIE_NAME, token);
        } else if (ck === token) {
          setCookie(COOKIE_NAME, token);
        }
      } catch (e) { logError("periodicReseal", e); }
    }, RENEW_INTERVAL_MS);
  }

  async function silentRevalidation(fp, token) {
    try {
      const row = await fetchTokenRow(token);
      if (!row || row.active !== true) return false;
      if (row.device_id_last !== fp) {
        const allowed = await isAllowlisted(fp);
        if (!allowed) return false;
        await rebindTokenToFP(token, fp);
      }
      setCookie(COOKIE_NAME, token);
      await touchToken(token, fp);
      return true;
    } catch (e) {
      logError("silentRevalidation", e);
      return false;
    }
  }

  // -------------------- NUEVO: ESCUCHA MENSAJES DEL SW --------------------
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", async (event) => {
      try {
        const { type } = event.data || {};
        if (type === "SYNC_SESSION") {
          const fp = await getVisitorId();
          const token = readLocalToken() || getCookie(COOKIE_NAME);
          if (fp && token) {
            const ok = await silentRevalidation(fp, token);
            if (!ok) {
              logError("SYNC_SESSION -> revalidación fallida");
            } else {
              console.info("[GUARD] Sesión revalidada tras actualización SW");
            }
          }
        } else if (type === "SW_ACTIVATED") {
          console.info("[GUARD] Nuevo SW activado:", event.data.payload);
        }
      } catch (e) {
        logError("SW message handler", e);
      }
    });
  }

  // -------------------- MAIN FLOW --------------------
  try {
    const here = window.location.pathname;
    const isBlockPage = here.endsWith("/device-block.html") || here.endsWith("device-block.html");
    if (isBlockPage) {
      const slot = document.getElementById("deviceIdSlot");
      try {
        const qs = new URLSearchParams(location.search).get("did");
        const id = qs || (await getVisitorId());
        if (slot && id) slot.textContent = id;
      } catch { }
      return;
    }

    await ensureSWReady();

    const online = navigator.onLine !== false;
    const fp = await getVisitorId();
    if (!fp) {
      clearLocalToken(); delCookie(COOKIE_NAME);
      goBlock({ err: "no_fp" });
      return;
    }

    let token = readLocalToken() || getCookie(COOKIE_NAME);

    if (!token && !online) {
      goBlock({ did: fp, err: "offline_no_token" });
      return;
    }

    if (!token && online) {
      const allowed = await isAllowlisted(fp);
      if (allowed) {
        token = await mintToken(fp);
        if (token) periodicReseal(token);
        else goBlock({ did: fp, err: "mint_fail" });
        return;
      }
      goBlock({ did: fp, err: "not_allowlisted" });
      return;
    }

    if (token) {
      if (online) {
        const ok = await silentRevalidation(fp, token);
        if (!ok) {
          clearLocalToken(); delCookie(COOKIE_NAME);
          goBlock({ did: fp, err: "invalid_or_mismatch" });
          return;
        }
        periodicReseal(token);
        return;
      } else {
        if (!getCookie(COOKIE_NAME)) setCookie(COOKIE_NAME, token);
        periodicReseal(token);
        return;
      }
    }

    goBlock({ did: fp, err: "unhandled" });
  } catch (e) {
    logError("main exception", e);
    clearLocalToken(); delCookie(COOKIE_NAME);
    goBlock({ err: "guard_exception" });
  }
})(); 
// FIN GUARD