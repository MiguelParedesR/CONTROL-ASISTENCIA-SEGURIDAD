// /js/guards/device-guard.js
// -----------------------------------------------------------------------------
// Endurecido + persistente + tolerante a actualizaciones del Service Worker.
// Propósito:
//   - Evitar bloqueos falsos tras actualizaciones del SW o limpieza de cache.
//   - Permitir acceso si el dispositivo fue previamente autorizado (Supabase).
//   - Mantener cookie-sello (dt) y token local de forma sincronizada.
//   - Reautorizar automáticamente si fingerprint cambia pero está allowlisted.
//   - Soporta modo offline completo.
// -----------------------------------------------------------------------------
// Diseño:
//   Este guard se ejecuta en TODOS los HTML antes de cargar cualquier contenido.
//   Requiere que "FingerprintJS" esté cargado (fp.min.js) y que "config.js" exporte `supabase`.
// -----------------------------------------------------------------------------

(async () => {
  const { supabase } = await import("../../config.js");

  // -------------------- Configuración --------------------
  const COOKIE_NAME = "dt";
  const COOKIE_PATH = "/HTML";
  const TOKEN_KEY = "device_token";
  const TOKEN_TTL_DAYS = 14;
  const BLOCK_PAGE = "./device-block.html";
  const SW_SCOPE = "/HTML/";

  // -------------------- Utilidades --------------------
  const delay = (ms) => new Promise(res => setTimeout(res, ms));
  const logError = (...args) => console.error("[GUARD ERROR]", ...args);

  function uuidv4() {
    return crypto.randomUUID
      ? crypto.randomUUID()
      : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c =>
        (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4))).toString(16)
      );
  }

  // -------------------- Cookies --------------------
  function setCookie(name, value, days = TOKEN_TTL_DAYS) {
    try {
      const maxAge = days * 86400;
      document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=${COOKIE_PATH}; SameSite=Lax; Secure`;
    } catch (e) {
      logError("setCookie", e);
    }
  }
  function getCookie(name) {
    try {
      const ck = document.cookie || "";
      const m = ck.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
      return m ? decodeURIComponent(m[1]) : null;
    } catch {
      return null;
    }
  }
  function delCookie(name) {
    try {
      document.cookie = `${name}=; Max-Age=0; Path=${COOKIE_PATH}`;
    } catch (e) {
      logError("delCookie", e);
    }
  }

  // -------------------- Local Storage --------------------
  const readLocalToken = () => {
    try { return localStorage.getItem(TOKEN_KEY) || null; } catch { return null; }
  };
  const saveLocalToken = (t) => {
    try { if (t) localStorage.setItem(TOKEN_KEY, t); } catch { }
  };
  const clearLocalToken = () => {
    try { localStorage.removeItem(TOKEN_KEY); } catch { }
  };

  // -------------------- Fingerprint --------------------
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
      logError("getVisitorId", e);
      return null;
    }
  }

  // -------------------- Supabase helpers --------------------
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
    } catch (e) {
      logError("fetchTokenRow", e);
      return null;
    }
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
    } catch {
      return false;
    }
  }

  async function mintToken(fp) {
    try {
      const newToken = uuidv4();
      const { error } = await supabase
        .from("device_tokens")
        .insert([{ device_token: newToken, device_id_last: fp }]);
      if (error) throw error;
      saveLocalToken(newToken);
      setCookie(COOKIE_NAME, newToken);
      return newToken;
    } catch (e) {
      logError("mintToken", e);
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
    } catch (e) {
      logError("rebindTokenToFP", e);
      return false;
    }
  }

  async function touchToken(token, fp) {
    try {
      await supabase
        .from("device_tokens")
        .update({ last_seen: new Date().toISOString(), device_id_last: fp || null })
        .eq("device_token", token);
    } catch { }
  }

  // -------------------- Navegación segura --------------------
  function goBlock(params = {}) {
    try {
      delCookie(COOKIE_NAME);
      const url = new URL(BLOCK_PAGE, window.location.href);
      Object.entries(params).forEach(([k, v]) => { if (v != null) url.searchParams.set(k, v); });
      window.location.replace(url.toString());
    } catch (e) {
      logError("goBlock", e);
    }
  }

  // -------------------- Lógica de control del SW --------------------
  async function ensureServiceWorkerReady(maxMs = 4000) {
    if (!("serviceWorker" in navigator)) return true;
    const start = Date.now();
    while (!navigator.serviceWorker.controller) {
      await delay(100);
      if (Date.now() - start > maxMs) return false;
    }
    return true;
  }

  // -------------------- MAIN FLOW --------------------
  try {
    const here = window.location.pathname;
    const isBlockPage = here.endsWith("/device-block.html") || here.endsWith("device-block.html");
    if (isBlockPage) {
      const slot = document.getElementById("deviceIdSlot");
      if (slot) {
        try {
          const qs = new URLSearchParams(location.search).get("did");
          if (qs) slot.textContent = qs;
          else {
            const v = await getVisitorId();
            if (v) slot.textContent = v;
          }
        } catch { }
      }
      return;
    }

    // Esperar a que el SW esté activo (importante para controlar cookies)
    await ensureServiceWorkerReady();

    const online = navigator.onLine !== false;
    const fp = await getVisitorId();
    const localToken = readLocalToken();
    const cookieToken = getCookie(COOKIE_NAME);

    if (!fp) {
      clearLocalToken();
      delCookie(COOKIE_NAME);
      goBlock({ err: "no_fp" });
      return;
    }

    // Si hay cookie sin localStorage (restaurar)
    if (!localToken && cookieToken) {
      saveLocalToken(cookieToken);
    }

    const token = readLocalToken() || getCookie(COOKIE_NAME);
    if (!token && !online) {
      goBlock({ did: fp, err: "offline_no_token" });
      return;
    }

    // Token existente
    if (token) {
      if (online) {
        const row = await fetchTokenRow(token);
        if (!row || row.active !== true) {
          clearLocalToken();
          delCookie(COOKIE_NAME);
          goBlock({ did: fp, err: "invalid_token" });
          return;
        }

        // Reconciliación fingerprint/token
        const sameFP = row.device_id_last && row.device_id_last === fp;
        if (sameFP) {
          setCookie(COOKIE_NAME, token);
          await touchToken(token, fp);
          return;
        }

        // Token válido pero fingerprint distinto
        const allowed = await isAllowlisted(fp);
        if (allowed) {
          await rebindTokenToFP(token, fp);
          setCookie(COOKIE_NAME, token);
          await touchToken(token, fp);
          return;
        }

        // Si no está autorizado, bloquear
        clearLocalToken();
        delCookie(COOKIE_NAME);
        goBlock({ did: fp, err: "token_fp_mismatch" });
        return;
      } else {
        // OFFLINE + token guardado → permitir
        if (!getCookie(COOKIE_NAME)) setCookie(COOKIE_NAME, token);
        return;
      }
    }

    // Sin token, pero online
    if (!token && online) {
      const allowed = await isAllowlisted(fp);
      if (allowed) {
        const newTok = await mintToken(fp);
        if (!newTok) {
          goBlock({ did: fp, err: "mint_fail" });
          return;
        }
        return;
      }
      goBlock({ did: fp, err: "not_allowlisted" });
      return;
    }

    // Fallback final
    goBlock({ did: fp, err: "unhandled" });
  } catch (e) {
    logError("main flow exception", e);
    clearLocalToken();
    delCookie(COOKIE_NAME);
    goBlock({ err: "guard_exception" });
  }
})();
