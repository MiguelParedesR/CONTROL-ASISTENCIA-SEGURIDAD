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

  // Modal operador turno
  const modalOperadorTurno = document.getElementById("modalOperadorTurno");
  const operadorTurnoSelect = document.getElementById("operadorTurnoSelect");
  const nuevoOperadorTurnoWrapper = document.getElementById("nuevoOperadorTurnoWrapper");
  const nuevoOperadorTurnoInput = document.getElementById("nuevoOperadorTurno");
  const btnOperadorTurnoConfirmar = document.getElementById("btnOperadorTurnoConfirmar");
  const btnOperadorTurnoCancelar = document.getElementById("btnOperadorTurnoCancelar");
  const operadorTurnoBadge = document.getElementById("operadorTurnoBadge");
  const btnElegirOperador = document.getElementById("btnElegirOperador");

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

  // Estado operador de turno seleccionado (string final)
  let operadorTurno = null;

  // 🕑 Reloj en tiempo real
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
  function actualizarReloj() {
    const now = nowLima();
    if (relojEl) {
      relojEl.textContent = now.toLocaleTimeString("es-PE", { hour12: false });
    }
  }
  setInterval(actualizarReloj, 1000);
  actualizarReloj();

  // Mostrar input "otro operador" según selección (modal salida)
  if (operadorSelect) {
    operadorSelect.addEventListener("change", () => {
      nuevoOperadorInput.classList.toggle("hidden", operadorSelect.value !== "Otro");
    });
  }
  // Mostrar input "otro operador" en modal Operador Turno
  if (operadorTurnoSelect) {
    operadorTurnoSelect.addEventListener("change", () => {
      nuevoOperadorTurnoWrapper.classList.toggle("hidden", operadorTurnoSelect.value !== "Otro");
    });
  }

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

      renderLocalesOptions();
    } catch (e) {
      console.error("❌ Error cargando catálogos:", e);
    }
  }

  // Pinta los locales en el <select id="local">
  function renderLocalesOptions() {
    if (!localSelect) return;
    if (localSelect.disabled && localSelect.value) return; // fijado por asistencia abierta

    localSelect.innerHTML = `<option value="" disabled selected>Selecciona un local</option>`;
    _locales.forEach(loc => {
      const opt = document.createElement("option");
      opt.value = loc.codigo;       // TPP1, TPP2, TPP3, TPP4, ANEXO, etc.
      opt.textContent = loc.codigo; // o loc.nombre si prefieres mostrar nombre
      localSelect.appendChild(opt);
    });

    localSelect.disabled = false;
  }

  cargarCatalogosBasicos();

  // 🔄 Utilidades: cargar operadores en un <select>
  async function populateOperadores(selectEl) {
    if (!selectEl) return;
    try {
      const { data, error } = await supabase
        .from("operadores_cc")
        .select("nombre")
        .order("nombre", { ascending: true });
      if (error) throw error;

      selectEl.innerHTML = '<option value="" disabled selected>Selecciona un operador</option>';
      if (Array.isArray(data) && data.length) {
        for (const op of data) {
          const option = document.createElement("option");
          option.value = op.nombre;
          option.textContent = op.nombre;
          selectEl.appendChild(option);
        }
      }
      // Agregar opción Otro
      const otro = document.createElement("option");
      otro.value = "Otro";
      otro.textContent = "Agregar otro operador";
      selectEl.appendChild(otro);
    } catch (err) {
      console.error("❌ Error cargando operadores:", err);
      showToast("❌ Error cargando operadores", "error");
      selectEl.innerHTML = `
        <option value="" disabled selected>Selecciona un operador</option>
        <option value="Otro">Agregar otro operador</option>
      `;
    }
  }

  // Poblamos operadores para ambos contextos (salida y operador de turno)
  populateOperadores(operadorSelect);
  populateOperadores(operadorTurnoSelect);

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

  // Consultar REGLA vigente (puesto + dia_semana + turno)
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

  // =============================
  // 🔽 Cargar puestos por LOCAL (dinámico + bloqueo por turno)
  // =============================
  async function cargarPuestosPorLocal(localCodigo) {
    if (!puestoInput) return;

    if (!localCodigo) {
      puestoInput.innerHTML = `<option value="" disabled selected>Selecciona un local primero</option>`;
      puestoInput.disabled = true;
      return;
    }

    // Estado de carga
    puestoInput.disabled = true;
    puestoInput.innerHTML = `<option value="" disabled selected>Cargando puestos...</option>`;

    try {
      // cache si faltara
      if (!Array.isArray(_locales) || _locales.length === 0) {
        const { data: locales } = await supabase.from("locales").select("id,codigo");
        _locales = locales || [];
      }
      if (!Array.isArray(_puestos) || _puestos.length === 0) {
        const { data: puestos } = await supabase
          .from("puestos_servicio")
          .select("id,local_id,nombre,activo")
          .order("nombre", { ascending: true });
        _puestos = puestos || [];
      }

      // local_id por código
      const localId = _locales.find(l => l.codigo === localCodigo)?.id;
      if (!localId) {
        puestoInput.innerHTML = `<option value="" disabled selected>No se encontró el local</option>`;
        return;
      }

      // Traer TODOS los abiertos de ese local (sin importar fecha), incluimos hora_ingreso p/ calcular turno
      const { data: abiertos, error: errOpen } = await supabase
        .from("asistencias")
        .select("puesto, hora_ingreso")
        .eq("local", localCodigo)
        .is("hora_salida", null);

      if (errOpen) throw errOpen;

      // Turno actual (en Lima) y turno de cada abierto por su hora_ingreso
      const turnoActual = turnoCodigoPorHora(
        nowLima().toTimeString().slice(0,5)
      );

      const ocupadasMismoTurno = new Set(
        (abiertos || [])
          .filter(a => turnoCodigoPorHora((a.hora_ingreso || "").slice(0,5)) === turnoActual)
          .map(a => a.puesto)
      );

      // Filtrar puestos activos del local
      const puestosLocal = _puestos.filter(p => p.local_id === localId && p.activo);

      // Rellenar select
      puestoInput.innerHTML = `<option value="" disabled selected>Selecciona un puesto</option>`;
      puestosLocal.forEach(p => {
        const opt = document.createElement("option");
        const ocupado = ocupadasMismoTurno.has(p.nombre);
        opt.value = p.nombre; // seguimos guardando el nombre en asistencias.puesto
        opt.textContent = ocupado ? `${p.nombre} (OCUPADO)` : p.nombre;
        if (ocupado) opt.disabled = true; // bloquear ocupados del mismo turno
        puestoInput.appendChild(opt);
      });

      puestoInput.disabled = false;

      // Si todos están ocupados para este turno
      if (puestosLocal.length > 0 && puestosLocal.every(p => ocupadasMismoTurno.has(p.nombre))) {
        showToast("No hay puestos libres en este local para este turno", "warning");
      }
    } catch (e) {
      console.error("❌ Error cargando puestos:", e);
      puestoInput.innerHTML = `<option value="" disabled selected>Error al cargar puestos</option>`;
      puestoInput.disabled = true;
    }
  }

  // 🔁 Reacciona al cambio de local
  localSelect?.addEventListener("change", async () => {
    // Si aún no hay operador de turno, pedimos selección antes de cargar puestos
    if (!operadorTurno) {
      openOperadorTurnoModal();
      // El modal, al confirmar, llamará a cargarPuestosPorLocal. Si cancela, no hacemos nada.
      return;
    }
    await cargarPuestosPorLocal(localSelect.value);
  });

  // 🧯 Si hay asistencia abierta, fijamos y bloqueamos local/puesto
  async function fijarLocalYPuestoDesdeAsistencia(asistencia) {
    if (!asistencia) return;

    if (localSelect) {
      localSelect.value = asistencia.local;
      localSelect.disabled = true;
    }
    await cargarPuestosPorLocal(asistencia.local);

    if (puestoInput) {
      puestoInput.value = asistencia.puesto || "";
      puestoInput.disabled = true;
    }

    // Si el registro ya tenía operador_control guardado, muéstralo como badge
    if (asistencia.operador_control) {
      operadorTurno = asistencia.operador_control;
      renderOperadorBadge();
    }
  }

  // 🔍 Verificar si ya hay ingreso ABIERTO (sin importar fecha)
  async function verificarIngreso() {
    console.log("🔎 Verificando ingreso abierto para:", usuario.id);

    const { data: asistencia, error } = await supabase
      .from("asistencias")
      .select("*")
      .eq("usuario_id", usuario.id)
      .is("hora_salida", null) // cualquier abierto
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error && error.code !== "PGRST116") {
      console.error("❌ Error verificando ingreso:", error);
      return;
    }

    if (asistencia && asistencia.hora_ingreso && !asistencia.hora_salida) {
      btnIngreso?.classList.add("hidden");
      btnSalida?.classList.remove("hidden");
      await fijarLocalYPuestoDesdeAsistencia(asistencia);
    } else {
      btnIngreso?.classList.remove("hidden");
      btnSalida?.classList.add("hidden");
      if (localSelect) localSelect.disabled = false;
      if (puestoInput) {
        puestoInput.innerHTML = `<option value="" disabled selected>Selecciona un local primero</option>`;
        puestoInput.disabled = true;
      }
      renderLocalesOptions?.();
    }
  }
  verificarIngreso();

  // ⏰ Validar puntualidad vs 07:00 y 19:00 con tolerancia 15’
  function validarHorario(hora) {
    const [h, m] = hora.split(":").map(Number);
    const minutos = h * 60 + m;
    const ingresoDia = 7 * 60;   // 07:00
    const ingresoNoche = 19 * 60; // 19:00
    const tolerancia = 15;

    if (minutos >= ingresoDia && minutos <= ingresoDia + tolerancia) return "puntual";
    if (minutos > ingresoDia + tolerancia && minutos < ingresoNoche) return "tardanza";
    if (minutos >= ingresoNoche && minutos <= ingresoNoche + tolerancia) return "puntual";
    if (minutos > ingresoNoche + tolerancia || minutos < ingresoDia) return "tardanza";

    return "puntual";
  }

  // 🟢 Registrar ingreso (con pre-chequeos: usuario, ocupación por turno y operador turno)
  btnIngreso?.addEventListener("click", async () => {
    console.log("🟢 Click en Ingreso");
    if (!localSelect?.value || !puestoInput?.value) {
      showToast("❌ Selecciona local y puesto", "warning");
      return;
    }
    if (!operadorTurno || !operadorTurno.trim()) {
      showToast("❌ Selecciona el operador de turno del Centro de Control", "warning");
      openOperadorTurnoModal();
      return;
    }

    btnIngreso.disabled = true; // evitar doble click

    try {
      // PRE-CHEQUEO 1: ¿Este usuario ya tiene un ingreso abierto?
      {
        const { data: yaAbierto, error: errUserOpen } = await supabase
          .from("asistencias")
          .select("id, local, puesto, fecha_ingreso, hora_ingreso")
          .eq("usuario_id", usuario.id)
          .is("hora_salida", null)
          .maybeSingle();

        if (!errUserOpen && yaAbierto) {
          showToast(
            `⚠️ Ya tienes un ingreso abierto en ${yaAbierto.local} - ${yaAbierto.puesto} desde ${yaAbierto.fecha_ingreso} ${yaAbierto.hora_ingreso}. Marca salida antes de ingresar de nuevo.`,
            "warning"
          );
          await fijarLocalYPuestoDesdeAsistencia(yaAbierto);
          btnIngreso.disabled = false;
          return;
        }
      }

      const now = nowLima();
      const hora_ingreso = now.toTimeString().split(" ")[0].slice(0, 5); // hh:mm
      const fecha_ingreso = now.toISOString().split("T")[0];
      const estado_ingreso = validarHorario(hora_ingreso);

      // PRE-CHEQUEO 2: ocupación por turno
      {
        const { data: abiertos, error: errCheck } = await supabase
          .from("asistencias")
          .select("puesto, hora_ingreso")
          .eq("local", localSelect.value)
          .is("hora_salida", null);

        if (errCheck && errCheck.code !== "PGRST116") {
          throw errCheck;
        }

        const turnoActual = turnoCodigoPorHora(hora_ingreso);
        const ocupadoMismoTurno = (abiertos || []).some(a =>
          a.puesto === puestoInput.value &&
          turnoCodigoPorHora((a.hora_ingreso || "").slice(0,5)) === turnoActual
        );

        if (ocupadoMismoTurno) {
          showToast("⚠️ Ese puesto ya está siendo cubierto en este turno.", "warning");
          await cargarPuestosPorLocal(localSelect.value);
          btnIngreso.disabled = false;
          return;
        }
      }

      // Inserción (ahora guardamos operador_control desde el ingreso)
      const { error } = await supabase.from("asistencias").insert([{
        usuario_id: usuario.id,
        local: localSelect.value,
        puesto: puestoInput.value,
        fecha_ingreso,
        hora_ingreso,
        estado_ingreso,
        operador_control: operadorTurno,          // ← nuevo: operador de turno seleccionado
        observacion_entrada: observacionInput?.value || null,
      }]);

      // Conflicto (si tienes unique en DB)
      if (error && (error.code === "23505" || (error.message || "").includes("duplicate key"))) {
        showToast("⚠️ Ese puesto fue tomado por otro agente hace instantes.", "warning");
        await cargarPuestosPorLocal(localSelect.value);
        btnIngreso.disabled = false;
        return;
      }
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
    } finally {
      btnIngreso.disabled = false;
    }
  });

  // 🔴 Registrar salida (normal o anticipada)
  async function registrarSalida(anticipada = false) {
    console.log("🔴 Registrando salida, anticipada:", anticipada);

    try {
      // Busca cualquier abierto del usuario (aunque no sea de hoy)
      const { data: asistencia, error: errSel } = await supabase
        .from("asistencias")
        .select("*")
        .eq("usuario_id", usuario.id)
        .is("hora_salida", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (errSel) {
        console.error("❌ Error consultando asistencia:", errSel);
        showToast("❌ Error al consultar asistencia", "error");
        return;
      }

      if (!asistencia) {
        showToast("❌ No se encontró registro de ingreso abierto", "error");
        return;
      }

      const now = nowLima();
      const hora_salida = now.toTimeString().split(" ")[0].slice(0, 5);
      const fecha_salida = hoyISO_Lima();

      // Calcular horas trabajadas desde hora_ingreso
      const [hh, mm] = asistencia.hora_ingreso.split(":").map(Number);
      const ingresoDate = new Date(
        new Date(`${asistencia.fecha_ingreso}T00:00:00`).toLocaleString("en-US", { timeZone: "America/Lima" })
      );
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
      if (puestoInput) {
        puestoInput.disabled = false;
        // restablece la lista de puestos según local actual seleccionado o placeholder
        if (localSelect?.value) {
          cargarPuestosPorLocal(localSelect.value);
        } else {
          puestoInput.innerHTML = `<option value="" disabled selected>Selecciona un local primero</option>`;
          puestoInput.disabled = true;
        }
      }
    } catch (err) {
      console.error("❌ Error al registrar salida:", err);
      showToast("❌ Error al registrar salida", "error");
    }
  }

  // 👉 Botón salida: decidir sustento según REGLAS
  btnSalida?.addEventListener("click", async () => {
    console.log("🔴 Click en Salida");

    // Buscar asistencia abierta (sin importar fecha)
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
      showToast("❌ No se encontró registro de ingreso abierto", "error");
      return;
    }

    // Calcular horas trabajadas
    const now = nowLima();
    const [hh, mm] = asistencia.hora_ingreso.split(":").map(Number);
    const ingresoDate = new Date(
      new Date(`${asistencia.fecha_ingreso}T00:00:00`).toLocaleString("en-US", { timeZone: "America/Lima" })
    );
    ingresoDate.setHours(hh, mm, 0, 0);
    const horasTotales = (now - ingresoDate) / 1000 / 3600;

    // Obtener regla de horario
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

    const cumplio = horasTotales >= horasProgramadas;

    if (cumplio || !requiereSustento) {
      registrarSalida(false);
    } else {
      modal?.classList.remove("hidden");
    }
  });

  // 👉 Confirmar salida anticipada (con sustento)
  btnConfirmarSalida?.addEventListener("click", () => registrarSalida(true));

  // 👉 Cancelar modal salida
  btnCancelar?.addEventListener("click", () => modal?.classList.add("hidden"));

  /* =========================
     Modal Operador de Turno
  ========================= */
  function openOperadorTurnoModal() {
    // refrescar lista por si cambió
    populateOperadores(operadorTurnoSelect);
    nuevoOperadorTurnoInput.value = "";
    nuevoOperadorTurnoWrapper.classList.add("hidden");
    modalOperadorTurno?.classList.remove("hidden");
  }
  function closeOperadorTurnoModal() {
    modalOperadorTurno?.classList.add("hidden");
  }

  btnElegirOperador?.addEventListener("click", () => openOperadorTurnoModal());
  btnOperadorTurnoCancelar?.addEventListener("click", () => closeOperadorTurnoModal());
  btnOperadorTurnoConfirmar?.addEventListener("click", () => {
    const sel = operadorTurnoSelect.value;
    if (!sel) {
      showToast("Selecciona un operador", "warning");
      return;
    }
    if (sel === "Otro") {
      const txt = (nuevoOperadorTurnoInput.value || "").trim();
      if (!txt) {
        showToast("Ingresa el nombre del operador", "warning");
        return;
      }
      operadorTurno = txt;
    } else {
      operadorTurno = sel;
    }
    renderOperadorBadge();
    closeOperadorTurnoModal();

    // Si ya hay un local seleccionado y no se han cargado puestos, procedemos
    if (localSelect?.value) {
      cargarPuestosPorLocal(localSelect.value);
    }
  });

  function renderOperadorBadge() {
    if (!operadorTurnoBadge) return;
    if (!operadorTurno) {
      operadorTurnoBadge.innerHTML = `
        <button id="btnElegirOperador" class="btn btn-secondary" type="button">Seleccionar operador</button>
        <small class="hint">Se solicitará al elegir local si aún no lo seleccionaste.</small>
      `;
      // rewire
      document.getElementById("btnElegirOperador")?.addEventListener("click", () => openOperadorTurnoModal());
      return;
    }
    operadorTurnoBadge.innerHTML = `
      <span class="pill blue">Operador: ${operadorTurno}</span>
      <button id="btnCambiarOperador" class="btn btn-ghost" type="button" style="margin-left:.5rem;">Cambiar</button>
    `;
    document.getElementById("btnCambiarOperador")?.addEventListener("click", () => openOperadorTurnoModal());
  }
});
// Fin dashboard-age.js
