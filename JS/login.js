// LOGIN.JS
// [FIX 2025-10-31] Restaurar flujo base del login con Supabase y SW deshabilitado

import { supabase } from "../config.js";

console.log("[login] ✅ Supabase listo en login.js", Boolean(supabase));

const btnAdmin = document.getElementById("btnAdmin");
const btnAgente = document.getElementById("btnAgente");

function navigateTo(url) {
  // [TEMP-DISABLED 2025-10] Registro de Service Worker deshabilitado
  // if ("serviceWorker" in navigator && !window.__SW_REG_DONE__) {
  //   window.__SW_REG_DONE__ = true;
  //   navigator.serviceWorker
  //     .register("/HTML/sw.js", { scope: "/HTML/" })
  //     .then((reg) => console.log("SW listo", reg.scope))
  //     .catch((err) => console.error("SW error", err));
  // }
  window.location.href = url;
}

btnAdmin?.addEventListener("click", () => navigateTo("login-adm.html"));
btnAgente?.addEventListener("click", () => navigateTo("login-agente.html"));

// [FIX 2025-10-31] Mantener registro SW apagado pero documentar alternativas
if ("requestIdleCallback" in window) {
  requestIdleCallback(
    () => {
      /* noop: SW deshabilitado a pedido */
    },
    { timeout: 2000 }
  );
} else {
  setTimeout(() => {
    /* noop: SW deshabilitado a pedido */
  }, 2000);
}
