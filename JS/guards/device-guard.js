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
  const { supabase } = await import("../../config.js");
  const here = window.location.pathname;
  const inAdmin = /\/dashboard-admin\//i.test(here);
  const BLOCK_PATH = inAdmin ? "../device-block.html" : "./device-block.html";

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

  try {
    const online = navigator.onLine !== false;
    const localToken = readLocalToken();
    const fp = await getVisitorId();
    dlog("fp:", fp, "online:", online, "localToken:", localToken);

    if (!fp) {
      clearLocalToken();
      goBlock({ err: "no_fp" });
      return;
    }

    if (localToken) {
      if (online) {
        const { ok, row } = await fetchTokenRow(localToken);
        dlog("token row:", ok, row);

        if (!ok || !row || row.active !== true) {
          clearLocalToken();
        } else {
          const sameFP = !!row.device_id_last && row.device_id_last === fp;
          if (sameFP) {
            await touchToken(localToken, fp);
            return;
          }
          const allowed = await isAllowlisted(fp);
          if (allowed) {
            await rebindTokenToFP(localToken, fp);
            await touchToken(localToken, fp);
            return;
          }
          goBlock({ did: fp, err: "token_fp_mismatch" });
          return;
        }
      } else {
        dlog("offline + local token → acceso offline");
        return;
      }
    }

    if (!online) {
      goBlock({ did: fp, err: "offline_no_token" });
      return;
    }

    const allowed = await isAllowlisted(fp);
    if (allowed) {
      const tok = await mintToken(fp);
      if (!tok) {
        goBlock({ did: fp, err: "mint_fail" });
        return;
      }
      return;
    }

    clearLocalToken();
    goBlock({ did: fp, err: "not_allowlisted" });
  } catch (e) {
    console.error("[GUARD] error:", e);
    clearLocalToken();
    goBlock({ err: "guard_exception" });
  }
})();
