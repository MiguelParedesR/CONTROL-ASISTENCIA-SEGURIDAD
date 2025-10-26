// LOGIN.JS

// Inicializar Supabase
import { supabase } from "../config.js";

// Redirección según el botón
document.getElementById("btnAdmin").addEventListener("click", () => {
  window.location.href = "login-adm.html"; // luego lo crearemos
});

document.getElementById("btnAgente").addEventListener("click", () => {
  window.location.href = "login-agente.html"; // este es el próximo paso
});
  // ⚠️ Posible retraso: revisar este proceso de carga.
  // El registro del Service Worker en el login puede demorar el primer paint
  // si el navegador prioriza la instalación. Considera diferirlo tras la
  // primera interacción del usuario si afecta el time-to-interactive.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/HTML/sw.js', { scope: '/HTML/' })
      .then(reg => console.log('SW listo', reg.scope))
      .catch(err => console.error('SW error', err));
  }
