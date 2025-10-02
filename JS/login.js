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
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/HTML/sw.js', { scope: '/HTML/' })
      .then(reg => console.log('SW listo', reg.scope))
      .catch(err => console.error('SW error', err));
  }
