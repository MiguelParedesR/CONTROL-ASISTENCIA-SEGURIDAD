// /js/guards/device-guard.js  (REEMPLAZO COMPLETO)
// Debug opcional ?debug
const DEBUG = new URLSearchParams(location.search).has("debug");
function dlog(...a) {
  if (DEBUG) console.log("[GUARD]", ...a);
}

(async () => {
  // Import dentro de la IIFE para mantener todo encapsulado
  const { supabase } = await import("../../config.js");

  const here = window.location.pathname; // p.ej. /HTML/dashboard-admin/agentes.html
  const isInDashboard = /\/dashboard-admin\//i.test(here);
  const BLOCK_PATH = isInDashboard
    ? "../device-block.html"
    : "./device-block.html";
  dlog("here", here, "isInDashboard", isInDashboard, "BLOCK_PATH", BLOCK_PATH);

  // Helpers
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

  async function getVisitorId() {
    if (!window.FingerprintJS) return null;
    const fp = await window.FingerprintJS.load();
    const { visitorId } = await fp.get();
    return visitorId || null;
  }

  async function validateDeviceTokenFirst() {
    const token = localStorage.getItem("device_token");
    if (!token) return { ok: false, reason: "no_token" };

    const { data, error } = await supabase
      .from("device_tokens")
      .select("device_token, active")
      .eq("device_token", token)
      .eq("active", true)
      .limit(1);

    if (error) {
      console.error("device_tokens select error:", error);
      return { ok: false, reason: "token_select_error" };
    }
    if (!data || data.length === 0) {
      return { ok: false, reason: "token_not_found" };
    }
    return { ok: true };
  }

  async function issueDeviceTokenIfAllowlisted(visitorId) {
    const { data, error } = await supabase
      .from("dispositivos_autorizados")
      .select("device_id")
      .eq("device_id", visitorId)
      .eq("activo", true)
      .limit(1);

    if (error) {
      console.error("dispositivos_autorizados error:", error);
      return { ok: false, reason: "allowlist_error" };
    }
    if (!data || data.length === 0) {
      return { ok: false, reason: "not_allowlisted" };
    }

    const token = uuidv4();
    const { error: insErr } = await supabase
      .from("device_tokens")
      .insert([{ device_token: token, device_id_last: visitorId }]);

    if (insErr) {
      console.error("device_tokens insert error:", insErr);
      return { ok: false, reason: "token_insert_error" };
    }

    localStorage.setItem("device_token", token);
    return { ok: true, token };
  }

  // Si ya estamos en device-block, solo pintamos el ID y salimos
  if (
    here.endsWith("/device-block.html") ||
    here.endsWith("device-block.html")
  ) {
    try {
      const params = new URLSearchParams(window.location.search);
      const qs = params.get("did");
      const slot = document.getElementById("deviceIdSlot");
      if (qs && slot) slot.textContent = qs;
      if (!qs && slot && window.FingerprintJS) {
        const v = await getVisitorId();
        if (v) slot.textContent = v;
      }
    } catch (e) {
      console.warn("No se pudo mostrar el deviceId en device-block:", e);
    }
    return; // ← dentro de la IIFE es válido
  }

  // Flujo de guardado
  try {
    // 1) Token primero
    const tokenRes = await validateDeviceTokenFirst();
    dlog("tokenRes", tokenRes);
    if (tokenRes.ok) {
      // (opcional) actualizar last_seen en background
      try {
        const v = await getVisitorId();
        if (v) {
          supabase
            .from("device_tokens")
            .update({ last_seen: new Date().toISOString(), device_id_last: v })
            .eq("device_token", localStorage.getItem("device_token"))
            .then(() => {})
            .catch(() => {});
        }
      } catch {}
      return;
    }

    // 2) Si no hay token válido, fingerprint
    const vId = await getVisitorId();
    dlog("visitorId", vId);
    if (!vId) {
      const url = new URL(BLOCK_PATH, window.location.href);
      url.searchParams.set("err", "no_fp");
      window.location.replace(url.toString());
      return;
    }

    const issueRes = await issueDeviceTokenIfAllowlisted(vId);
    dlog("issueRes", issueRes);
    if (issueRes.ok) {
      return;
    } else {
      const url = new URL(BLOCK_PATH, window.location.href);
      url.searchParams.set("did", vId);
      window.location.replace(url.toString());
      return;
    }
  } catch (e) {
    console.error("Guard error:", e);
    const url = new URL(BLOCK_PATH, window.location.href);
    url.searchParams.set("err", "guard_exception");
    window.location.replace(url.toString());
  }
})();
