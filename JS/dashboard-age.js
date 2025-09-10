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

  // =========================
  // 📚 Catálogos (cache local)
  // =========================
// =========================
// 📚 Catálogos (cache local)
// =========================
let _locales = [];     // [{id, codigo, nombre}]
let _puestos = [];     // [{id, local_id, nombre, activo}]
let _turnosBase = [];  // [{id, codigo, hora_inicio, hora_fin}]

async function cargarCatalogosBasicos() {
  try {
    const [{ data: locales, error: e1 }, { data: puestos, error: e2 }, { data: turnos, error: e3 }] =
      await Promise.all([
        supabase.from("locales").select("id,codigo,nombre").order("codigo", { ascending: true }),
        supabase.from("puestos_servicio").select("id,local_id,nombre,activo").order("nombre", { ascending: true }),
        supabase.from("turnos_base").select("id,codigo,hora_inicio,hora_fin"),
      ]);

    if (e1) throw e1;
    if (e2) throw e2;
    if (e3) throw e3;

    _locales = locales || [];
    _puestos = puestos || [];
    _turnosBase = turnos || [];

    console.log("📚 Catálogos cargados", { _locales, _puestos, _turnosBase });

    // 🔹 Si no hay asistencia abierta, pobla el select de locales
    renderLocalesOptions();
  } catch (e) {
    console.error("❌ Error cargando catálogos:", e);
  }
}

// 🔹 Pinta los locales en el <select id="local">
function renderLocalesOptions() {
  const localSelect = document.getElementById("local");
  if (!localSelect) return;

  // Si ya está deshabilitado (p.ej., porque hay asistencia abierta), no lo tocamos.
  if (localSelect.disabled && localSelect.value) return;

  localSelect.innerHTML = `<option value="" disabled selected>Selecciona un local</option>`;
  _locales.forEach(loc => {
    const opt = document.createElement("option");
    opt.value = loc.codigo;               // Usamos el código (TPP1, TPP2, TPP3, TPP4, ANEXO)
    opt.textContent = loc.codigo;         // Si prefieres mostrar "nombre", cambia a loc.nombre
    localSelect.appendChild(opt);
  });

  localSelect.disabled = false; // habilitado
}

cargarCatalogosBasicos();


  // 🔄 Cargar operadores de la tabla operadores_cc (solo nombres, guardar texto en asistencias)
  async function cargarOperadores() {
    if (!operadorSelect) return;
    console.log("⏳ Cargando operadores...");
    try {
      const { data, error } = await supabase
        .from("operadores_cc")
        .select("nombre")
        .order("nombre", { ascending: true });

      if (error) throw error;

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
      // fallback mínimo
      operadorSelect.innerHTML = `
        <option value="" disabled selected>Selecciona un operador</option>
        <option value="Otro">Agregar otro operador</option>
      `;
    }
  }
  cargarOperadores();

  // 🔍 Verificar si ya hay ingreso abierto hoy
  async function verificarIngreso() {
    const fechaHoy = new Date(
      new Date().toLocaleString("en-US", { timeZone: "America/Lima" })
    )
      .toISOString()
      .split("T")[0];

    console.log("🔎 Verificando ingreso para:", usuario.id, fechaHoy);

    const { data: asistencia, error } = await supabase
      .from("asistencias")
      .select("*")
      .eq("usuario_id", usuario.id)
      .eq("fecha_ingreso", fechaHoy)
      .is("hora_salida", null) // solo el abierto
      .maybeSingle();

    if (error && error.code !== "PGRST116") {
      console.error("❌ Error verificando ingreso:", error);
      return;
    }

    // Si hay más de un abierto, solo considera el primero (y el bloqueo extra lo maneja el botón)
    if (asistencia && asistencia.hora_ingreso && !asistencia.hora_salida) {
      btnIngreso?.classList.add("hidden");
      btnSalida?.classList.remove("hidden");
        await fijarLocalYPuestoDesdeAsistencia(asistencia);  // ← usa el helper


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

  // ⏰ Validar puntualidad vs 07:00 y 19:00 con tolerancia 15’
  function validarHorario(hora) {
    const [h, m] = hora.split(":").map(Number);
    const minutos = h * 60 + m;
    const ingresoDia = 7 * 60; // 07:00
    const ingresoNoche = 19 * 60; // 19:00
    const tolerancia = 15;

    if (minutos >= ingresoDia && minutos <= ingresoDia + tolerancia) return "puntual";
    if (minutos > ingresoDia + tolerancia && minutos < ingresoNoche) return "tardanza";
    if (minutos >= ingresoNoche && minutos <= ingresoNoche + tolerancia) return "puntual";
    if (minutos > ingresoNoche + tolerancia || minutos < ingresoDia) return "tardanza";

    return "puntual";
  }

  // Helpers TZ Lima
  function nowLima() {
    return new Date(new Date().toLocaleString("en-US", { timeZone: "America/Lima" }));
  }
  function hoyISO_Lima() {
    return nowLima().toISOString().split("T")[0];
  }
  function dowPE() {
    // 0=domingo ... 6=sábado
    return nowLima().getDay();
  }

  // Determinar turno por hora ingreso
  function turnoCodigoPorHora(hora) {
    // 'HH:MM' -> 'DIA' o 'NOCHE'
    if (!hora || hora.length < 5) return "DIA";
    const h = hora.slice(0, 5);
    return (h >= "19:00" || h < "07:00") ? "NOCHE" : "DIA";
  }

  // Resolver IDs de catálogo
  function getLocalIdByCodigo(codigo) {
    return _locales.find(l => l.codigo === codigo)?.id || null;
  }
  function getPuestoIdByLocalNombre(localCodigo, puestoNombre) {
    const localId = getLocalIdByCodigo(localCodigo);
    if (!localId) return null;
    return _puestos.find(p => p.local_id === localId && p.nombre === puestoNombre)?.id || null;
  }
  function getTurnoBaseId(codigo) {
    return _turnosBase.find(t => t.codigo === codigo)?.id || null;
  }

  // Consultar regla vigente (puesto + dia_semana + turno)
  async function obtenerReglaHorario(localCodigo, puestoNombre, horaIngresoHHMM) {
    try {
      const puestoId = getPuestoIdByLocalNombre(localCodigo, puestoNombre);
      if (!puestoId) {
        console.warn("⚠️ No se encontró puesto_servicio_id para", { localCodigo, puestoNombre });
        return null;
      }
      const turnoCodigo = turnoCodigoPorHora(horaIngresoHHMM);
      const turnoId = getTurnoBaseId(turnoCodigo);
      if (!turnoId) {
        console.warn("⚠️ No se encontró turno_base_id para", turnoCodigo);
        return null;
      }
      const dia = dowPE();

      const { data, error } = await supabase
        .from("reglas_horario_puesto")
        .select("horas_programadas, requiere_sustento_anticipada")
        .eq("puesto_id", puestoId)
        .eq("turno_base_id", turnoId)
        .eq("dia_semana", dia)
        .maybeSingle();

      if (error) {
        console.error("❌ Error consultando regla_horario:", error);
        return null;
      }
      return data || null;
    } catch (e) {
      console.error("❌ obtenerReglaHorario:", e);
      return null;
    }
  }

  // 🟢 Registrar ingreso
  btnIngreso?.addEventListener("click", async () => {
    console.log("🟢 Click en Ingreso");
    if (!localSelect?.value || !puestoInput?.value) {
      showToast("❌ Selecciona local y puesto", "warning");
      return;
    }

    try {
      const now = nowLima();
      const hora_ingreso = now.toTimeString().split(" ")[0].slice(0, 5); // hh:mm
      const fecha_ingreso = now.toISOString().split("T")[0];
      const estado_ingreso = validarHorario(hora_ingreso);

      // (Opcional futuro) podríamos guardar local_id/puesto_servicio_id además del texto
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
      const fechaHoy = hoyISO_Lima();

      const { data: asistencia, error: errSel } = await supabase
        .from("asistencias")
        .select("*")
        .eq("usuario_id", usuario.id)
        .eq("fecha_ingreso", fechaHoy)
        .is("hora_salida", null)
        .maybeSingle();

      if (errSel) {
        console.error("❌ Error consultando asistencia:", errSel);
        showToast("❌ Error al consultar asistencia", "error");
        return;
      }

      if (!asistencia) {
        showToast("❌ No se encontró registro de ingreso", "error");
        return;
      }

      const now = nowLima();
      const hora_salida = now.toTimeString().split(" ")[0].slice(0, 5);
      const fecha_salida = now.toISOString().split("T")[0];

      // Calcular horas trabajadas desde hora_ingreso
      const [hh, mm] = asistencia.hora_ingreso.split(":").map(Number);
      const ingresoDate = new Date(now);
      ingresoDate.setHours(hh, mm, 0, 0);
      const horasTotales = (now - ingresoDate) / 1000 / 3600;

      if (anticipada) {
        // En anticipada siempre exigimos observación y operador (si llegamos aquí es porque hacía falta sustento)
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
            operador_control: operador, // Guardamos NOMBRE como texto
          })
          .eq("id", asistencia.id);

        if (errUpd) throw errUpd;

        showToast("✅ Salida anticipada registrada", "success");
        modal?.classList.add("hidden");
        if (observacionSalidaInput) observacionSalidaInput.value = "";
        if (nuevoOperadorInput) nuevoOperadorInput.value = "";
        if (operadorSelect) operadorSelect.selectedIndex = 0;
      } else {
        // salida normal (sin sustento)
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

      // Reset UI después de salida
      btnSalida?.classList.add("hidden");
      btnIngreso?.classList.remove("hidden");
      if (localSelect) localSelect.disabled = false;
      if (puestoInput) puestoInput.disabled = false;
    } catch (err) {
      console.error("❌ Error al registrar salida:", err);
      showToast("❌ Error al registrar salida", "error");
    }
  }

  // 👉 Botón salida: decidir sustento según REGLAS
  btnSalida?.addEventListener("click", async () => {
    console.log("🔴 Click en Salida");

    const fechaHoy = hoyISO_Lima();

    // Buscar asistencia abierta de hoy
    const { data: asistencia, error } = await supabase
      .from("asistencias")
      .select("*")
      .eq("usuario_id", usuario.id)
      .eq("fecha_ingreso", fechaHoy)
      .is("hora_salida", null)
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

    // Calcular horas trabajadas
    const now = nowLima();
    const [hh, mm] = asistencia.hora_ingreso.split(":").map(Number);
    const ingresoDate = new Date(now);
    ingresoDate.setHours(hh, mm, 0, 0);
    const horasTotales = (now - ingresoDate) / 1000 / 3600;

    // Obtener regla de horario para (local, puesto, dia_semana, turno)
    let requiereSustento = true;
    let horasProgramadas = 12; // fallback por defecto
    try {
      const regla = await obtenerReglaHorario(asistencia.local, asistencia.puesto, asistencia.hora_ingreso?.slice(0,5));
      if (regla) {
        horasProgramadas = Number(regla.horas_programadas) || 12;
        requiereSustento = !!regla.requiere_sustento_anticipada;
      } else {
        console.warn("⚠️ Sin regla encontrada: se aplica fallback 12h y requiere sustento");
      }
    } catch (e) {
      console.warn("⚠️ No se pudo leer regla, se aplica fallback 12h:", e);
    }

    // Decisión:
    // - Si ya cumplió horas programadas → salida directa (sin sustento)
    // - Si no cumplió:
    //     - Si la regla dice que NO requiere sustento → salida directa
    //     - Si requiere sustento → abrir modal
    const cumplio = horasTotales >= horasProgramadas;

    if (cumplio || !requiereSustento) {
      // salida normal
      registrarSalida(false);
    } else {
      // apertura modal para sustento (observación + operador)
      modal?.classList.remove("hidden");
    }
  });

  // 👉 Confirmar salida anticipada (con sustento)
  btnConfirmarSalida?.addEventListener("click", () => registrarSalida(true));

  // 👉 Cancelar modal
  btnCancelar?.addEventListener("click", () => modal?.classList.add("hidden"));
});
// =============================
// 🔽 Cargar puestos por LOCAL
// =============================
async function cargarPuestosPorLocal(localCodigo) {
  const puestoSelect = document.getElementById("puesto");
  if (!puestoSelect) return;

  if (!localCodigo) {
    puestoSelect.innerHTML = `<option value="" disabled selected>Selecciona un local primero</option>`;
    puestoSelect.disabled = true;
    return;
  }

  // Mostrar estado de carga
  puestoSelect.disabled = true;
  puestoSelect.innerHTML = `<option value="" disabled selected>Cargando puestos...</option>`;

  try {
    // Aseguramos que _locales esté cargado (si usas el cache que te pasé antes)
    if (!Array.isArray(_locales) || _locales.length === 0) {
      const { data: locales } = await supabase.from("locales").select("id,codigo");
      window._locales = locales || [];
    }
    const localId = _locales?.find(l => l.codigo === localCodigo)?.id;
    if (!localId) {
      puestoSelect.innerHTML = `<option value="" disabled selected>No se encontró el local</option>`;
      return;
    }

    const { data, error } = await supabase
      .from("puestos_servicio")
      .select("nombre, activo")
      .eq("local_id", localId)
      .eq("activo", true)
      .order("nombre", { ascending: true });

    if (error) throw error;

    puestoSelect.innerHTML = `<option value="" disabled selected>Selecciona un puesto</option>`;
    (data || []).forEach(p => {
      const opt = document.createElement("option");
      opt.value = p.nombre;
      opt.textContent = p.nombre;
      puestoSelect.appendChild(opt);
    });

    puestoSelect.disabled = false;
  } catch (e) {
    console.error("❌ Error cargando puestos:", e);
    puestoSelect.innerHTML = `<option value="" disabled selected>Error al cargar puestos</option>`;
    puestoSelect.disabled = true;
  }
}

// 🔁 Reacciona al cambio de local
localSelect?.addEventListener("change", () => {
  cargarPuestosPorLocal(localSelect.value);
});

// 🧯 Caso: si al verificarIngreso encontramos una asistencia abierta,
// poblamos el select de puestos y fijamos el valor + deshabilitamos.
async function fijarLocalYPuestoDesdeAsistencia(asistencia) {
  if (!asistencia) return;
  if (localSelect) {
    localSelect.value = asistencia.local;
    localSelect.disabled = true;
  }
  await cargarPuestosPorLocal(asistencia.local);
  const puestoSelect = document.getElementById("puesto");
  if (puestoSelect) {
    puestoSelect.value = asistencia.puesto || "";
    puestoSelect.disabled = true;
  }
}
