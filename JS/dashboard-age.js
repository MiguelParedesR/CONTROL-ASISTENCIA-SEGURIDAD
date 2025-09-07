// dashboard-age.js

import { supabase } from "../config.js";
console.log("✅ Supabase cargado en dashboard-age:", supabase);

// 🎉 Toast Notifications
function showToast(message, type = "info") {
  const container = document.getElementById("toastContainer");
  if (!container) {
    console.warn("⚠️ No existe #toastContainer en el HTML");
    return;
  }
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

document.addEventListener("DOMContentLoaded", () => {
  console.log("📌 DOM cargado, iniciando dashboard-age");

  // Refs DOM
  const btnIngreso = document.getElementById("btnIngreso");
  const btnSalida = document.getElementById("btnSalida");
  const localSelect = document.getElementById("local");
  const puestoInput = document.getElementById("puesto");
  const observacionInput = document.getElementById("observacion");
  const relojEl = document.getElementById("reloj");

  // Modal salida anticipada
  const modal = document.getElementById("modalSalida");
  const observacionSalidaInput = document.getElementById("observacionSalida");
  const operadorSelect = document.getElementById("operadorControl");
  const nuevoOperadorInput = document.getElementById("nuevoOperador");
  const btnConfirmarSalida = document.getElementById("btnConfirmarSalida");
  const btnCancelar = document.getElementById("btnCancelar");

  // Usuario logueado
  const usuario =
    JSON.parse(localStorage.getItem("agente")) ||
    JSON.parse(localStorage.getItem("admin"));
  if (!usuario) {
    showToast("⚠️ No hay usuario logueado", "error");
    window.location.href = "login.html";
    return;
  }
  console.log("👤 Usuario cargado:", usuario);

  // 🕑 Reloj en tiempo real
  function actualizarReloj() {
    const now = new Date(
      new Date().toLocaleString("en-US", { timeZone: "America/Lima" })
    );
    if (relojEl) {
      relojEl.textContent = now.toLocaleTimeString("es-PE", { hour12: false });
    }
  }
  setInterval(actualizarReloj, 1000);
  actualizarReloj();

  // Mostrar input "otro operador" según selección
  if (operadorSelect) {
    operadorSelect.addEventListener("change", () => {
      nuevoOperadorInput.classList.toggle("hidden", operadorSelect.value !== "Otro");
    });
  }

  // 🔄 Cargar operadores (solo nombres, no IDs)
  async function cargarOperadores() {
    if (!operadorSelect) return;
    console.log("⏳ Cargando operadores...");
    try {
      const { data, error } = await supabase
        .from("operadores_cc")
        .select("nombre")
        .order("nombre", { ascending: true });

      if (error) throw error;

      console.log("✅ Operadores cargados:", data);
      operadorSelect.innerHTML =
        '<option value="" disabled selected>Selecciona un operador</option>';

      if (Array.isArray(data) && data.length) {
        for (const op of data) {
          const option = document.createElement("option");
          option.value = op.nombre;
          option.textContent = op.nombre;
          operadorSelect.appendChild(option);
        }
      }

      // Agregar la opción "Otro"
      const otro = document.createElement("option");
      otro.value = "Otro";
      otro.textContent = "Agregar otro operador";
      operadorSelect.appendChild(otro);
    } catch (err) {
      console.error("❌ Error cargando operadores:", err);
      showToast("❌ Error cargando operadores", "error");
      operadorSelect.innerHTML = `
        <option value="" disabled selected>Selecciona un operador</option>
        <option value="Otro">Agregar otro operador</option>
      `;
    }
  }
  cargarOperadores();

  // 🔍 Verificar si ya tiene ingreso sin salida
  async function verificarIngreso() {
    console.log("🔎 Verificando ingreso abierto para:", usuario.id);

    const { data: asistencia, error } = await supabase
      .from("asistencias")
      .select("*")
      .eq("usuario_id", usuario.id)
      .is("hora_salida", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("❌ Error verificando ingreso:", error);
      return;
    }

    if (asistencia && asistencia.hora_ingreso && !asistencia.hora_salida) {
      btnIngreso?.classList.add("hidden");
      btnSalida?.classList.remove("hidden");
      if (localSelect) {
        localSelect.value = asistencia.local;
        localSelect.disabled = true;
      }
      if (puestoInput) {
        puestoInput.value = asistencia.puesto;
        puestoInput.disabled = true;
      }
    } else {
      btnIngreso?.classList.remove("hidden");
      btnSalida?.classList.add("hidden");
      if (localSelect) localSelect.disabled = false;
      if (puestoInput) puestoInput.disabled = false;
    }
  }
  verificarIngreso();

  // ⏰ Validar puntualidad
  function validarHorario(hora) {
    const [h, m] = hora.split(":").map(Number);
    const minutos = h * 60 + m;
    const ingresoDia = 7 * 60;
    const ingresoNoche = 19 * 60;
    const tolerancia = 15;

    if (minutos >= ingresoDia && minutos <= ingresoDia + tolerancia) return "puntual";
    if (minutos > ingresoDia + tolerancia && minutos < ingresoNoche) return "tardanza";
    if (minutos >= ingresoNoche && minutos <= ingresoNoche + tolerancia) return "puntual";
    if (minutos > ingresoNoche + tolerancia || minutos < ingresoDia) return "tardanza";
    return "puntual";
  }

  // 🟢 Registrar ingreso
  btnIngreso?.addEventListener("click", async () => {
  console.log("🟢 Click en Ingreso");
  if (!localSelect?.value || !puestoInput?.value) {
    showToast("❌ Selecciona local y puesto", "warning");
    return;
  }

  try {
    // 🔍 Verificar si ya tiene un ingreso abierto
    const { data: abierto, error: errCheck } = await supabase
      .from("asistencias")
      .select("id")
      .eq("usuario_id", usuario.id)
      .is("hora_salida", null)
      .limit(1);

    if (errCheck) throw errCheck;
    if (abierto && abierto.length > 0) {
      showToast("⚠️ Ya tienes un ingreso pendiente, primero marca salida", "warning");
      return;
    }

    // ✅ Si no tiene ingreso abierto → registrar nuevo ingreso
    const now = new Date(
      new Date().toLocaleString("en-US", { timeZone: "America/Lima" })
    );
    const hora_ingreso = now.toTimeString().split(" ")[0].slice(0, 5);
    const fecha_ingreso = now.toISOString().split("T")[0];
    const estado_ingreso = validarHorario(hora_ingreso);

    const { error } = await supabase.from("asistencias").insert([
      {
        usuario_id: usuario.id,
        local: localSelect.value,
        puesto: puestoInput.value,
        fecha_ingreso,
        hora_ingreso,
        estado_ingreso,
        observacion_entrada: observacionInput?.value || null,
      },
    ]);

    if (error) throw error;

    estado_ingreso === "puntual"
      ? showToast("✅ Marcación registrada, gracias por tu puntualidad", "success")
      : showToast("⚠️ Marcación registrada, usted está ingresando tarde", "warning");

    btnIngreso.classList.add("hidden");
    btnSalida?.classList.remove("hidden");
    if (localSelect) localSelect.disabled = true;
    if (puestoInput) puestoInput.disabled = true;
    if (observacionInput) observacionInput.value = "";
  } catch (err) {
    console.error("❌ Error al registrar ingreso:", err);
    showToast("❌ Error al registrar ingreso", "error");
  }
});


  // 🔴 Registrar salida (normal o anticipada)
  async function registrarSalida(anticipada = false) {
    console.log("🔴 Registrando salida, anticipada:", anticipada);

    try {
      const { data: asistencia, error: errSel } = await supabase
        .from("asistencias")
        .select("*")
        .eq("usuario_id", usuario.id)
        .is("hora_salida", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .single();

      if (errSel) {
        console.error("❌ Error consultando asistencia:", errSel);
        showToast("❌ Error al consultar asistencia", "error");
        return;
      }
      if (!asistencia) {
        showToast("❌ No se encontró registro de ingreso", "error");
        return;
      }

      const now = new Date(
        new Date().toLocaleString("en-US", { timeZone: "America/Lima" })
      );
      const hora_salida = now.toTimeString().split(" ")[0].slice(0, 5);
      const fecha_salida = now.toISOString().split("T")[0];

      const [hh, mm] = asistencia.hora_ingreso.split(":").map(Number);
      const ingresoDate = new Date(now);
      ingresoDate.setHours(hh, mm, 0, 0);
      const horasTotales = (now - ingresoDate) / 1000 / 3600;

      if (anticipada) {
        if (!observacionSalidaInput?.value.trim()) {
          showToast("Debe ingresar una observación", "warning");
          return;
        }

        let operador = operadorSelect?.value || "";
        if (operador === "Otro") {
          operador = nuevoOperadorInput?.value.trim();
          if (!operador) {
            showToast("Ingrese el nombre del operador", "error");
            return;
          }
        } else if (!operador) {
          showToast("Seleccione un operador", "warning");
          return;
        }

        const { error: errUpd } = await supabase
          .from("asistencias")
          .update({
            hora_salida,
            fecha_salida,
            horas_totales: horasTotales,
            observacion_salida: observacionSalidaInput.value,
            operador_control: operador, // ⚡ Guardamos NOMBRE como texto
          })
          .eq("id", asistencia.id);

        if (errUpd) throw errUpd;

        showToast("✅ Salida anticipada registrada", "success");
        modal?.classList.add("hidden");
        if (observacionSalidaInput) observacionSalidaInput.value = "";
        if (nuevoOperadorInput) nuevoOperadorInput.value = "";
        if (operadorSelect) operadorSelect.selectedIndex = 0;
      } else {
        const { error: errUpd2 } = await supabase
          .from("asistencias")
          .update({
            hora_salida,
            fecha_salida,
            horas_totales: horasTotales,
          })
          .eq("id", asistencia.id);

        if (errUpd2) throw errUpd2;
        showToast("✅ Salida registrada correctamente", "success");
      }

      btnSalida?.classList.add("hidden");
      btnIngreso?.classList.remove("hidden");
      if (localSelect) localSelect.disabled = false;
      if (puestoInput) puestoInput.disabled = false;
    } catch (err) {
      console.error("❌ Error al registrar salida:", err);
      showToast("❌ Error al registrar salida", "error");
    }
  }

  // 👉 Botón salida
  btnSalida?.addEventListener("click", async () => {
    console.log("🔴 Click en Salida");

    const { data: asistencia, error } = await supabase
      .from("asistencias")
      .select("*")
      .eq("usuario_id", usuario.id)
      .is("hora_salida", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("❌ Error consultando asistencia:", error);
      showToast("❌ Error consultando asistencia", "error");
      return;
    }
    if (!asistencia) {
      showToast("❌ No se encontró registro de ingreso", "error");
      return;
    }

    const now = new Date(
      new Date().toLocaleString("en-US", { timeZone: "America/Lima" })
    );
    const [hh, mm] = asistencia.hora_ingreso.split(":").map(Number);
    const ingresoDate = new Date(now);
    ingresoDate.setHours(hh, mm, 0, 0);
    const horasTotales = (now - ingresoDate) / 1000 / 3600;

    if (horasTotales < 12) {
      modal?.classList.remove("hidden");
    } else {
      registrarSalida(false);
    }
  });

  btnConfirmarSalida?.addEventListener("click", () => registrarSalida(true));
  btnCancelar?.addEventListener("click", () => modal?.classList.add("hidden"));
});
// Fin de dashboard-age.js
