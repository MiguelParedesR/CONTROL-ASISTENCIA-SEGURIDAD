// LOGIN.JS

// Inicializar Supabase
import { supabase } from "../config.js";

// RedirecciÃ³n segÃºn el botÃ³n
const btnAdmin = document.getElementById("btnAdmin");
const btnAgente = document.getElementById("btnAgente");

function go(url) {
  // ? Optimizacion aplicada: registrar SW en primera interacción del usuario
  // y/o cuando el hilo esté ocioso, evitando impactar el TTI del login.
  if ("serviceWorker" in navigator && !window.__SW_REG_DONE__) {
    window.__SW_REG_DONE__ = true;
    navigator.serviceWorker.register("/HTML/sw.js", { scope: "/HTML/" })
      .then(reg => console.log("SW listo", reg.scope))
      .catch(err => console.error("SW error", err));
  }
  window.location.href = url;
}

btnAdmin?.addEventListener("click", () => go("login-adm.html"));
btnAgente?.addEventListener("click", () => go("login-agente.html"));

// ?? Posible retraso: registro SW diferido por ociosidad
if ("requestIdleCallback" in window) {
  requestIdleCallback(() => {
    if ("serviceWorker" in navigator && !window.__SW_REG_DONE__) {
      window.__SW_REG_DONE__ = true;
      navigator.serviceWorker.register("/HTML/sw.js", { scope: "/HTML/" })
        .then(reg => console.log("SW listo (idle)", reg.scope))
        .catch(err => console.error("SW error", err));
    }
  }, { timeout: 2000 });
} else {
  setTimeout(() => {
    if ("serviceWorker" in navigator && !window.__SW_REG_DONE__) {
      window.__SW_REG_DONE__ = true;
      navigator.serviceWorker.register("/HTML/sw.js", { scope: "/HTML/" })
        .then(reg => console.log("SW listo (delay)", reg.scope))
        .catch(err => console.error("SW error", err));
    }
  }, 2000);
}
