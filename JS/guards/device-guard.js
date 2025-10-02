// /js/guards/device-guard.js
// Endurecido + Plan B + cookie-sello para SW.
// - Si el dispositivo está autorizado, sellamos con cookie `dt=<token>` (path=/HTML; SameSite=Lax; Max-Age 14d).
// - Si hay bloqueo o error, limpiamos cookie `dt`.
// - El SW, para cualquier navegación distinta de login y device-block, exige ese cookie para servir la página.

const DEBUG = new URLSearchParams(location.search).has("debug");
function dlog(...a) { if (DEBUG) console.log("[GUARD]", ...a); }

(async () => {
  const { supabase } = await import("../../config.js");

  const here = window.location.pathname;
  const inAdmin = /\/dashboard-admin\//i.test(here);
  const BLOCK_PATH = inAdmin ? "../device-block.html" : "./device-block.html";

  // ---------- Cookies (para el SW) ----------
  function setCookie(name, value, opts = {}) {
    const {
      days = 14,
      path = "/HTML",
      sameSite = "Lax",
      secure = location.protocol === "https:"
    } = opts;
    const maxAge = days * 24 * 60 * 60;
    document.cookie =
      `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=${path}; SameSite=${sameSite}` +
      (secure ? "; Secure" : "");
  }
  function delCookie(name, opts = {}) {
    const { path = "/HTML" } = opts;
    document.cookie = `${name}=; Max-Age=0; Path=${path}`;
  }
  function getCookie(name) {
    const ck = document.cookie || "";
    const m = ck.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return m ? decodeURIComponent(m[1]) : null;
  }

  // ---------- Helpers ----------
  function uuidv4() {
    return crypto.randomUUID
      ? crypto.randomUUID()
      : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, (c) =>
        (
          c ^
          (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))
        ).toString(16)
      );
  }

  function waitForFP(maxMs = 4000) {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      (function poll() {
        if (window.FingerprintJS?.load) return resolve();
        if (Date.now() - t0 > maxMs) return reject(new Error("FingerprintJS no disponible"));
        setTimeout(poll, 50);
      })();
    });
  }

  async function getVisitorId() {
    try {
      await waitForFP().catch(() => { });
      if (!window.FingerprintJS?.load) return null;
      const fp = await window.FingerprintJS.load();
      const { visitorId } = await fp.get();
      return visitorId || null;
    } catch {
      return null;
    }
  }

  function readLocalToken() { try { return localStorage.getItem("device_token") || null; } catch { return null; } }
  function saveLocalToken(token) { try { if (token) localStorage.setItem("device_token", token); } catch { } }
  function clearLocalToken() { try { localStorage.removeItem("device_token"); } catch { } }

  function seal(token) {
    if (token) setCookie("dt", token, { days: 14 });
  }
  function unseal() {
    delCookie("dt");
  }

  function goBlock(params = {}) {
    unseal();
    const url = new URL(BLOCK_PATH, window.location.href);
    Object.entries(params).forEach(([k, v]) => { if (v != null) url.searchParams.set(k, v); });
    window.location.replace(url.toString());
  }

  async function fetchTokenRow(token) {
    if (!token) return { ok: false, row: null };
    const { data, error } = await supabase
      .from("device_tokens")
      .select("device_token, device_id_last, active")
      .eq("device_token", token)
      .maybeSingle();
    if (error) return { ok: false, row: null, err: error };
    return { ok: !!data, row: data || null };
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

  async function rebindTokenToFP(token, fp) {
    if (!token || !fp) return false;
    const { error } = await supabase
      .from("device_tokens")
      .update({ device_id_last: fp, last_seen: new Date().toISOString() })
      .eq("device_token", token);
    return !error;
  }

  async function mintToken(fp) {
    const token = uuidv4();
    const { error } = await supabase
      .from("device_tokens")
      .insert([{ device_token: token, device_id_last: fp }]);
    if (error) return null;
    saveLocalToken(token);
    seal(token); // ← sello para el SW
    return token;
  }

  async function touchToken(token, fp) {
    if (!token) return;
    try {
      await supabase
        .from("device_tokens")
        .update({ last_seen: new Date().toISOString(), device_id_last: fp || null })
        .eq("device_token", token);
    } catch { }
  }

  // Página de bloqueo: solo imprime ID si corresponde
  if (here.endsWith("/device-block.html") || here.endsWith("device-block.html")) {
    try {
      const qs = new URLSearchParams(location.search).get("did");
      const slot = document.getElementById("deviceIdSlot");
      if (slot) {
        if (qs) slot.textContent = qs;
        else {
          const v = await getVisitorId();
          if (v) slot.textContent = v;
        }
      }
    } catch { }
    return;
  }

  // ---------- Flujo principal ----------
  try {
    const online = navigator.onLine !== false;
    const localToken = readLocalToken();
    const fp = await getVisitorId();
    dlog("fp:", fp, "online:", online, "localToken:", localToken);

    if (!fp) {
      clearLocalToken();
      unseal();
      goBlock({ err: "no_fp" });
      return;
    }

    if (localToken) {
      if (online) {
        const { ok, row } = await fetchTokenRow(localToken);
        dlog("token row:", ok, row);

        if (!ok || !row || row.active !== true) {
          clearLocalToken();
          unseal();
        } else {
          const sameFP = !!row.device_id_last && row.device_id_last === fp;
          if (sameFP) {
            seal(localToken);    // refrezcamos sello
            await touchToken(localToken, fp);
            return;
          }
          const allowed = await isAllowlisted(fp);
          if (allowed) {
            await rebindTokenToFP(localToken, fp);
            seal(localToken);
            await touchToken(localToken, fp);
            return;
          }
          unseal();
          goBlock({ did: fp, err: "token_fp_mismatch" });
          return;
        }
      } else {
        // Offline + token local (ya sellado antes) → permitir
        if (!getCookie("dt")) seal(localToken);
        dlog("offline + local token → acceso offline");
        return;
      }
    }

    // No hay token
    if (!online) {
      unseal();
      goBlock({ did: fp, err: "offline_no_token" });
      return;
    }

    const allowed = await isAllowlisted(fp);
    if (allowed) {
      const tok = await mintToken(fp);
      if (!tok) {
        unseal();
        goBlock({ did: fp, err: "mint_fail" });
        return;
      }
      return;
    }

    clearLocalToken();
    unseal();
    goBlock({ did: fp, err: "not_allowlisted" });
  } catch (e) {
    console.error("[GUARD] error:", e);
    clearLocalToken();
    unseal();
    goBlock({ err: "guard_exception" });
  }
})();
