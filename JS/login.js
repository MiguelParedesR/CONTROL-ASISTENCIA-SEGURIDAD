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
