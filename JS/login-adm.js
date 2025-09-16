// LOGIN-ADM.JS

// Inicializar Supabase
import { CFG, supabase } from "../config.js";

// Referencias DOM
const form = document.getElementById("formLoginAdm");
const msgEl = document.getElementById("msg");

// Evento submit
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  msgEl.textContent = "";

  const usuario = document.getElementById("usuario").value.trim();
  const clave = document.getElementById("clave").value;

  if (!usuario || !clave) {
    msgEl.textContent = "❌ Complete usuario y clave";
    return;
  }

  try {
    // Traer admin por usuario y clave (texto plano)
    const { data, error } = await supabase
      .from("administradores")
      .select("*")
      .ilike("usuario", usuario)
      .eq("clave", clave)
      .maybeSingle();

    if (error) {
      console.error(error);
      msgEl.textContent = "❌ Error al consultar usuario";
      return;
    }

    if (!data) {
      msgEl.textContent = "❌ Usuario o clave incorrectos";
      return;
    }

    // Login exitoso
    localStorage.setItem("admin", JSON.stringify(data));
    window.location.href = "../HTML/dashboard-admin/dashboard-adm.html";

  } catch (err) {
    console.error(err);
    msgEl.textContent = "❌ Error al iniciar sesión";
  }
});
