// js/guards/device-guard.js
// ⚠️ AJUSTA LA RUTA DE CONFIG SEGÚN TU ESTRUCTURA
import { supabase } from "../../config.js";

const GUARD_CACHE_KEY = "device_guard_ok_until"; // para minimizar consultas
const GUARD_TTL_MS = 5 * 60 * 1000; // 5 minutos

// Carga FingerprintJS si no está presente
async function ensureFingerprint() {
  if (window.FingerprintJS) return;
  await new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/@fingerprintjs/fingerprintjs@3/dist/fp.min.js";
    s.async = true;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

// Obtiene el visitorId estable
async function getDeviceId() {
  await ensureFingerprint();
  const fp = await window.FingerprintJS.load();
  const result = await fp.get();
  const id = result.visitorId;
  localStorage.setItem("device_id", id); // por si lo necesitas en otros flujos
  return id;
}

// Consulta a la DB si existe un usuario con ese device_id
async function isDeviceAuthorized(deviceId) {
  try {
    
    // Opción B (multi-dispositivo por usuario):
    const { data, error } = await supabase
      .from("dispositivos_autorizados")
      .select("id")
      .eq("device_id", deviceId)
      .limit(1);
    if (error) return false;
    return Array.isArray(data) && data.length > 0;

    // Opción A: columna device_id en usuarios (1 dispositivo por usuario)
   /*  const { data, error } = await supabase
      .from("usuarios")
      .select("id")
      .eq("device_id", deviceId)
      .limit(1);

    if (error) {
      console.warn("Guard: error consultando usuarios:", error);
      return false;
    }
    return Array.isArray(data) && data.length > 0;  */
  
  } catch (e) {
    console.warn("Guard: excepción en isDeviceAuthorized:", e);
    return false;
  }
}

// Oculta el body para evitar flicker
function hideUntilReady() {
  const style = document.createElement("style");
  style.id = "device-guard-style";
  style.textContent = "html{opacity:0;transition:opacity .08s ease} .dg-nohide html{opacity:1}";
  document.head.appendChild(style);
}

// Muestra el body (quitando ocultamiento)
function reveal() {
  const st = document.getElementById("device-guard-style");
  if (st) st.remove();
  // fuerza pintura
  document.documentElement.style.opacity = "1";
}

// Páginas excluidas del guard (para no crear bucle)
function isExcludedPath() {
  const p = location.pathname.toLowerCase();
  return p.endsWith("device-block.html");
}

// Ruta al bloqueador (ajústala si difiere)
function deviceBlockURL() {
  // Si tu device-block.html está junto a login.html:
  return window.__DEVICE_BLOCK_URL__ || "device-block.html";
  // Si está en otro directorio, ajústalo, por ejemplo: return "../device-block.html";
}

// Cache simple (reduce hits a DB)
function cacheOK(){
  const v = localStorage.getItem(GUARD_CACHE_KEY);
  if (!v) return false;
  const ts = Number(v);
  return !Number.isNaN(ts) && Date.now() < ts;
}
function setCacheOK(){
  localStorage.setItem(GUARD_CACHE_KEY, String(Date.now() + GUARD_TTL_MS));
}

// MAIN
(async () => {
  try {
    if (isExcludedPath()) return; // no chequear en device-block

    hideUntilReady();

    // Evita consultas frecuentes
    if (cacheOK()) { reveal(); return; }

    const deviceId = await getDeviceId();
    const ok = await isDeviceAuthorized(deviceId);

    if (!ok) {
      // Limpia cualquier sesión local y envía a bloqueo
      try {
        await supabase.auth.signOut();
      } catch {}
      localStorage.removeItem("agente");
      localStorage.removeItem("admin");
      // ⬇️ Redirige al bloqueador
      window.location.replace(deviceBlockURL());
      return;
    }

    setCacheOK();
    reveal();
  } catch (e) {
    console.warn("Guard: error general, por seguridad bloqueamos:", e);
    // Si hay un error inesperado, por seguridad bloquea
    window.location.replace(deviceBlockURL());
  }
})();
