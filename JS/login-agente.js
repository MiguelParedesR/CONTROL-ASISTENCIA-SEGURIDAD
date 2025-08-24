// login-agente.js

document.addEventListener("DOMContentLoaded", () => {
  // Capturar elementos
  const btnValidar = document.getElementById("btnValidar");
  const btnIngresar = document.getElementById("btnIngresar");
  const btnIngresarPin = document.getElementById("btnIngresarPin");
  const btnVolver = document.getElementById("btnVolver");
  const dniInput = document.getElementById("dni");
  const pinContainer = document.getElementById("pin-container");
  const pinInput = document.getElementById("pin");

  // ✅ BOTÓN VOLVER
  if (btnVolver) {
    btnVolver.addEventListener("click", () => {
      window.location.href = "login.html"; // vuelve al login principal
    });
  }

  // ✅ VALIDAR ROSTRO (ejemplo con CompreFace - aquí se integrará tu API real)
  if (btnValidar) {
    btnValidar.addEventListener("click", async () => {
      const dni = dniInput.value.trim();

      if (dni.length !== 8) {
        alert("Ingrese un DNI válido de 8 dígitos.");
        return;
      }

      try {
        console.log("📷 Iniciando validación de rostro con CompreFace...");

        // Aquí iría la integración con tu servidor CompreFace (API fetch)
        // De momento simulamos:
        const success = Math.random() > 0.5; // 50% éxito aleatorio

        if (success) {
          alert("✅ Rostro validado correctamente.");
          btnIngresar.disabled = false;
          pinContainer.classList.add("hidden");
        } else {
          alert("❌ Falló la validación facial. Use el PIN de respaldo.");
          pinContainer.classList.remove("hidden");
        }
      } catch (error) {
        console.error("Error en validación facial:", error);
        alert("Error en la validación facial.");
      }
    });
  }

  // ✅ INGRESAR TRAS ROSTRO VALIDADO
  if (btnIngresar) {
    btnIngresar.addEventListener("click", () => {
      const dni = dniInput.value.trim();
      if (dni.length !== 8) {
        alert("Ingrese un DNI válido antes de continuar.");
        return;
      }
      alert(`Bienvenido agente con DNI: ${dni}`);
      window.location.href = "../html/dashboard-age.html";
    });
  }

  // ✅ INGRESAR CON PIN DE RESPALDO
  if (btnIngresarPin) {
    btnIngresarPin.addEventListener("click", () => {
      const dni = dniInput.value.trim();
      const pin = pinInput.value.trim();

      if (dni.length !== 8) {
        alert("Ingrese un DNI válido.");
        return;
      }
      if (pin.length !== 4) {
        alert("PIN inválido, debe tener 4 dígitos.");
        return;
      }

      // Lógica: pin debe ser los 4 últimos del DNI
      const pinCorrecto = dni.slice(-4);

      if (pin === pinCorrecto) {
        alert(`Acceso concedido al agente con DNI ${dni}.`);
        window.location.href = "../html/dashboard-age.html";
      } else {
        alert("PIN incorrecto.");
      }
    });
  }
});
