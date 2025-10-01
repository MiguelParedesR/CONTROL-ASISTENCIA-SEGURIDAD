// /js/guards/device-guard.js
// Endurecido + Plan B compatible.
// Reglas clave:
//  - Solo permite acceso si:
//      a) existe un device_token ACTIVO en DB y (coincide el fingerprint, o el fingerprint actual está allowlisted y re-sellamos el token para este FP)
//      b) o, no hay token pero el FP está allowlisted => emitimos token y dejamos pasar.
//  - Offline: si NO hay token local => BLOQUEO. Si hay token local => permitir (ya fue verificado antes en DB).
//  - Nunca “aprueba” por Supabase en error de red si no existe token previo en localStorage.

const DEBUG = new URLSearchParams(location.search).has("debug");
function dlog(...a) { if (DEBUG) console.log("[GUARD]", ...a); }

(async () => {
  // Importamos Supabase aquí para mantener el guard encapsulado
  const { supabase } = await import("../../config.js");

  // Rutas (se adapta a /HTML/ y subcarpetas tipo /dashboard-admin/)
  const here = window.location.pathname;           // p.ej. /HTML/login.html  /HTML/dashboard-admin/agentes.html
  const inAdmin = /\/dashboard-admin\//i.test(here);
  const BLOCK_PATH = inAdmin ? "../device-block.html" : "./device-block.html";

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

  function readLocalToken() {
    try { return localStorage.getItem("device_token") || null; } catch { return null; }
  }
  function saveLocalToken(token) {
    try { if (token) localStorage.setItem("device_token", token); } catch { }
  }
  function clearLocalToken() {
    try { localStorage.removeItem("device_token"); } catch { }
  }

  function goBlock(params = {}) {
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
    if (error) return false;           // conservador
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

  // Si estamos en la página de bloqueo, solo imprime el ID (si hay slot)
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

    // 1) Obtener FP
    const fp = await getVisitorId();
    dlog("fp:", fp, "online:", online, "localToken:", localToken);

    // Sin fingerprint => BLOQUEO (no se permite continuar)
    if (!fp) {
      clearLocalToken();
      goBlock({ err: "no_fp" });
      return;
    }

    // 2) Si hay token local, intentamos validarlo en DB
    if (localToken) {
      if (online) {
        const { ok, row } = await fetchTokenRow(localToken);
        dlog("token row:", ok, row);

        if (!ok || !row || row.active !== true) {
          // Token inválido/en desuso → borramos y seguimos por allowlist
          clearLocalToken();
        } else {
          // Token activo: ¿coincide FP?
          const sameFP = !!row.device_id_last && row.device_id_last === fp;
          if (sameFP) {
            await touchToken(localToken, fp);
            return; // ✅ acceso permitido
          }
          // Si FP cambió, verificamos allowlist del FP actual
          const allowed = await isAllowlisted(fp);
          if (allowed) {
            // Re-ata el token a este FP y continúa
            await rebindTokenToFP(localToken, fp);
            await touchToken(localToken, fp);
            return; // ✅ acceso permitido
          }
          // No coincide FP y no está allowlisted → BLOQUEO
          goBlock({ did: fp, err: "token_fp_mismatch" });
          return;
        }
      } else {
        // OFFLINE + token local → permitir (ya se validó alguna vez)
        // (si te interesa modo ultrasesguro, cambia esto a bloqueado)
        dlog("offline + local token → acceso offline");
        return; // ✅ acceso permitido offline
      }
    }

    // 3) No hay token válido → check allowlist (online requerido)
    if (!online) {
      // Offline sin token => bloquear (para evitar bypass)
      goBlock({ did: fp, err: "offline_no_token" });
      return;
    }

    const allowed = await isAllowlisted(fp);
    if (allowed) {
      // Emitimos token y dejamos pasar
      const tok = await mintToken(fp);
      if (!tok) {
        goBlock({ did: fp, err: "mint_fail" });
        return;
      }
      return; // ✅ acceso permitido
    }

    // 4) No allowlisted => BLOQUEO
    clearLocalToken();
    goBlock({ did: fp, err: "not_allowlisted" });
  } catch (e) {
    console.error("[GUARD] error:", e);
    clearLocalToken();
    goBlock({ err: "guard_exception" });
  }
})();
// Fin de guards/device-guard.js