// login-agente.js

// Inicializar Supabase
import { supabase } from "../config.js";

document.addEventListener("DOMContentLoaded", () => {
  // Capturar elementos
  const container = document.querySelector(".login-container");
  const btnValidar = document.getElementById("btnValidar");
  const btnIngresar = document.getElementById("btnIngresar");
  const btnIngresarPin = document.getElementById("btnIngresarPin");
  const btnVolver = document.getElementById("btnVolver");
  const dniInput = document.getElementById("dni");
  const pinContainer = document.getElementById("pin-container");
  const pinInput = document.getElementById("pin");

  // Crear elemento de estado en pantalla si no existe
  let statusEl = document.getElementById("statusMessage");
  if (!statusEl && container) {
    statusEl = document.createElement("div");
    statusEl.id = "statusMessage";
    statusEl.setAttribute("aria-live", "polite");
    statusEl.style.marginTop = "12px";
    statusEl.style.fontSize = "0.95rem";
    container.appendChild(statusEl);
  }

  function showStatus(text = "", type = "info") {
    if (!statusEl) return;
    statusEl.textContent = text;
    // estilos simples por tipo
    switch (type) {
      case "success":
        statusEl.style.color = "#155724";
        statusEl.style.background = "#d4edda";
        statusEl.style.padding = "8px";
        statusEl.style.borderRadius = "6px";
        break;
      case "error":
        statusEl.style.color = "#721c24";
        statusEl.style.background = "#f8d7da";
        statusEl.style.padding = "8px";
        statusEl.style.borderRadius = "6px";
        break;
      case "warn":
        statusEl.style.color = "#856404";
        statusEl.style.background = "#fff3cd";
        statusEl.style.padding = "8px";
        statusEl.style.borderRadius = "6px";
        break;
      default:
        statusEl.style.color = "#0c5460";
        statusEl.style.background = "#d1ecf1";
        statusEl.style.padding = "8px";
        statusEl.style.borderRadius = "6px";
        break;
    }
  }

  // Estado de validación facial
  let rostroValidado = false;
  let rostroFallido = false;

  // Inicialización segura
  if (btnIngresar) btnIngresar.disabled = true;
  if (btnIngresarPin) btnIngresarPin.disabled = true;
  if (pinContainer) pinContainer.classList.add("hidden");
  if (statusEl) showStatus("Ingrese su DNI y valide su rostro.", "info");

  // Validación en el input DNI: solo números y máximo 8 dígitos.
  if (dniInput) {
    dniInput.addEventListener("input", (e) => {
      const cleaned = e.target.value.replace(/\D/g, "").slice(0, 8);
      if (e.target.value !== cleaned) e.target.value = cleaned;

      rostroValidado = false;
      rostroFallido = false;
      if (btnIngresar) btnIngresar.disabled = true;
      if (btnIngresarPin) btnIngresarPin.disabled = true;
      if (pinContainer) pinContainer.classList.add("hidden");
      if (statusEl) {
        if (cleaned.length === 0) showStatus("Ingrese su DNI.", "info");
        else showStatus("DNI modificado. Por favor valide el rostro.", "warn");
      }
    });
  }

  // BOTÓN VOLVER
  if (btnVolver) {
    btnVolver.addEventListener("click", () => {
      window.location.href = "login.html";
    });
  }

  // VALIDAR ROSTRO (simulación / punto para integrar CompreFace)
  if (btnValidar) {
    btnValidar.addEventListener("click", async () => {
      const dni = dniInput?.value.trim() || "";
      if (dni.length !== 8) {
        showStatus("DNI inválido. Debe tener 8 dígitos.", "error");
        return;
      }

      try {
        showStatus("Iniciando validación facial...", "info");

        await new Promise((r) => setTimeout(r, 900));
        const success = Math.random() > 0.45;

        if (success) {
          rostroValidado = true;
          rostroFallido = false;
          if (btnIngresar) btnIngresar.disabled = false;
          if (btnIngresarPin) btnIngresarPin.disabled = true;
          if (pinContainer) pinContainer.classList.add("hidden");
          showStatus("✅ Rostro validado correctamente. Ya puede ingresar.", "success");
        } else {
          rostroValidado = false;
          rostroFallido = true;
          if (btnIngresar) btnIngresar.disabled = true;
          if (btnIngresarPin) btnIngresarPin.disabled = false;
          if (pinContainer) pinContainer.classList.remove("hidden");
          if (pinInput) pinInput.focus();
          showStatus("❌ Falló la validación facial. Use PIN de respaldo.", "error");
        }
      } catch (err) {
        console.error("Error validando rostro:", err);
        showStatus("❌ Error en validación facial. Intente nuevamente.", "error");
      }
    });
  }

  // INGRESAR TRAS ROSTRO VALIDADO
if (btnIngresar) {
  btnIngresar.addEventListener("click", async () => {
    const dni = (dniInput?.value.trim() || "").padStart(8, "0");
    if (dni.length !== 8) {
      showStatus("Ingrese un DNI válido antes de continuar.", "error");
      return;
    }
    if (!rostroValidado) {
      showStatus("Debe validar el rostro antes de continuar.", "warn");
      return;
    }

    try {
      const { data: usuario, error } = await supabase
        .from("usuarios")
        .select("*")
        .ilike("dni", dni.trim())
        .maybeSingle();

      if (error) throw error;
      if (!usuario) {
        showStatus("❌ DNI no registrado en el sistema.", "error");
        return;
      }

      localStorage.setItem("agente", JSON.stringify(usuario));

      showStatus("Ingreso correcto. Redirigiendo...", "success");
      setTimeout(() => {
        window.location.href = "../html/dashboard-age.html";
      }, 400);
    } catch (e) {
      console.error("Error consultando usuario:", e);
      showStatus("❌ Error al verificar usuario.", "error");
    }
  });
}

// INGRESAR CON PIN DE RESPALDO
if (btnIngresarPin) {
  btnIngresarPin.addEventListener("click", async () => {
    const dni = (dniInput?.value.trim() || "").padStart(8, "0");
    const pin = pinInput?.value.trim() || "";

    if (dni.length !== 8) {
      showStatus("Ingrese un DNI válido antes de usar PIN.", "error");
      return;
    }
    if (!rostroFallido) {
      showStatus("El PIN sólo puede usarse si falló la validación facial.", "warn");
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      showStatus("PIN inválido. Debe tener 4 dígitos numéricos.", "error");
      return;
    }

    const pinCorrecto = dni.slice(-4);
    if (pin === pinCorrecto) {
      try {
        const { data: usuario, error } = await supabase
          .from("usuarios")
          .select("*")
          .ilike("dni", dni.trim())
          .maybeSingle();

        if (error) throw error;
        if (!usuario) {
          showStatus("❌ DNI no registrado en el sistema.", "error");
          return;
        }

        localStorage.setItem("agente", JSON.stringify(usuario));

        showStatus("Acceso concedido. Redirigiendo...", "success");
        setTimeout(() => {
          window.location.href = "../html/dashboard-age.html";
        }, 400);
      } catch (e) {
        console.error("Error consultando usuario:", e);
        showStatus("❌ Error al verificar usuario.", "error");
      }
    } else {
      showStatus("PIN incorrecto.", "error");
    }
  });
}

});
