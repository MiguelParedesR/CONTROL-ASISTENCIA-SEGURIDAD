// dashboard-age.js
import { CFG, supabase } from "../config.js";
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

  // Modal operador turno (para seleccionar ANTES del ingreso)
  const modalOperadorTurno = document.getElementById("modalOperadorTurno");
  const operadorTurnoSelect = document.getElementById("operadorTurnoSelect");
  const nuevoOperadorTurnoWrapper = document.getElementById(
    "nuevoOperadorTurnoWrapper"
  );
  const nuevoOperadorTurnoInput = document.getElementById("nuevoOperadorTurno");
  const btnOperadorTurnoConfirmar = document.getElementById(
    "btnOperadorTurnoConfirmar"
  );
  const btnOperadorTurnoCancelar = document.getElementById(
    "btnOperadorTurnoCancelar"
  );
  const operadorTurnoBadge = document.getElementById("operadorTurnoBadge");
  const btnElegirOperador = document.getElementById("btnElegirOperador");

  // Modal salida anticipada (operador + motivo)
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

  // ====== BOTÓN CERRAR SESIÓN ======
  (function ensureLogoutButton() {
    const headerEl =
      document.querySelector(".header") || document.querySelector("header");
    if (!headerEl) return;

    // Evitar duplicado si ya existe en el DOM
    let btnLogout = document.getElementById("btnLogout");
    if (!btnLogout) {
      btnLogout = document.createElement("button");
      btnLogout.id = "btnLogout";
      btnLogout.type = "button";
      // Usa clases existentes si tienes .btn y .btn-ghost en tu CSS
      btnLogout.className = "btn btn-ghost";
      btnLogout.textContent = "Cerrar sesión";
      // Pequeño contenedor para alinearlo a la derecha si no hay estilos
      btnLogout.style.marginTop = ".5rem";

      // Si el header ya tiene reloj, lo coloco después
      if (relojEl && relojEl.parentElement === headerEl) {
        headerEl.appendChild(btnLogout);
      } else {
        // fallback: lo inserto al final del header
        headerEl.appendChild(btnLogout);
      }
    }

    btnLogout.addEventListener("click", async () => {
      try {
        // Si usas Supabase Auth, esto cierra la sesión
        if (supabase?.auth?.signOut) {
          await supabase.auth.signOut();
        }
      } catch (e) {
        console.warn("⚠️ supabase.auth.signOut() no disponible o falló:", e);
      } finally {
        // Limpia cualquier sesión local y redirige
        localStorage.removeItem("agente");
        localStorage.removeItem("admin");
        window.location.href = "login.html";
      }
    });
  })();
  // ====== FIN BOTÓN CERRAR SESIÓN ======

  // Estado
  let operadorTurno = null; // operador de turno elegido al ingresar
  let lockedByOpenAsistencia = false; // lock UI cuando hay asistencia abierta

  // 🕑 Reloj en tiempo real
  function nowLima() {
    return new Date(
      new Date().toLocaleString("en-US", { timeZone: "America/Lima" })
    );
  }
  function hoyISO_Lima() {
    return nowLima().toISOString().split("T")[0];
  }
  function dowPE() {
    return nowLima().getDay(); // 0..6
  }
  function actualizarReloj() {
    const now = nowLima();
    if (relojEl) {
      relojEl.textContent = now.toLocaleTimeString("es-PE", { hour12: false });
    }
  }
  setInterval(actualizarReloj, 1000);
  actualizarReloj();

  // Mostrar input "otro operador" según selección (modal salida anticipada)
  if (operadorSelect) {
    operadorSelect.addEventListener("change", () => {
      nuevoOperadorInput.classList.toggle(
        "hidden",
        operadorSelect.value !== "Otro"
      );
    });
  }
  // Mostrar input "otro operador" en modal Operador Turno (antes del ingreso)
  if (operadorTurnoSelect) {
    operadorTurnoSelect.addEventListener("change", () => {
      nuevoOperadorTurnoWrapper.classList.toggle(
        "hidden",
        operadorTurnoSelect.value !== "Otro"
      );
    });
  }

  // =========================
  // 📚 Catálogos (cache local)
  // =========================
  let _locales = []; // [{id, codigo, nombre}]
  let _puestos = []; // [{id, local_id, nombre, activo}]
  let _turnosBase = []; // [{id, codigo, hora_inicio, hora_fin}]

  async function cargarCatalogosBasicos() {
    try {
      const [
        { data: locales, error: e1 },
        { data: puestos, error: e2 },
        { data: turnos, error: e3 },
      ] = await Promise.all([
        supabase
          .from("locales")
          .select("id,codigo,nombre")
          .order("codigo", { ascending: true }),
        supabase
          .from("puestos_servicio")
          .select("id,local_id,nombre,activo")
          .order("nombre", { ascending: true }),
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

  // Pinta los locales en el <select id="local"> (respeta lock)
  function renderLocalesOptions() {
    if (!localSelect) return;

    // Si está bloqueado (hay asistencia abierta), NO tocar
    if (localSelect.dataset.locked === "1") return;

    localSelect.innerHTML = `<option value="" disabled selected>Selecciona un local</option>`;
    _locales.forEach((loc) => {
      const opt = document.createElement("option");
      opt.value = loc.codigo;
      opt.textContent = loc.codigo;
      localSelect.appendChild(opt);
    });

    // habilitar solo si no está bloqueado
    if (!lockedByOpenAsistencia) {
      localSelect.disabled = false;
    }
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

      selectEl.innerHTML =
        '<option value="" disabled selected>Selecciona un operador</option>';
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

  // Poblamos operadores para ambos contextos
  populateOperadores(operadorSelect); // solo se usa si salida anticipada
  populateOperadores(operadorTurnoSelect); // se usa antes del ingreso

  // =========================
  // Helpers de tiempo / turno
  // =========================
  function turnoCodigoPorHora(hora) {
    if (!hora || hora.length < 5) return "DIA";
    const h = hora.slice(0, 5);
    return h >= "19:00" || h < "07:00" ? "NOCHE" : "DIA";
  }

  function hmsToSecs(hhmmOrHHMMSS) {
    if (!hhmmOrHHMMSS || hhmmOrHHMMSS.length < 5) return 0;
    const [HH, MM, SS] = hhmmOrHHMMSS.split(":");
    const h = Number(HH) || 0;
    const m = Number(MM) || 0;
    const s = Number(SS || 0) || 0;
    return h * 3600 + m * 60 + s;
  }

  function addDaysISO(isoDate, delta) {
    const [y, m, d] = isoDate.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + delta);
    const y2 = dt.getUTCFullYear();
    const m2 = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d2 = String(dt.getUTCDate()).padStart(2, "0");
    return `${y2}-${m2}-${d2}`;
  }

  /**
   * Clave de turno robusta (fronteras 07:00 / 19:00)
   * Regla:
   *  - >=19:00  → NOCHE del mismo día (keyDate = fecha)
   *  - 18:45–18:59 → NOCHE pre-ventana del mismo día (keyDate = fecha)
   *  - 07:00–18:44 → DIA del mismo día (keyDate = fecha)
   *  - 06:45–06:59 → DIA pre-ventana del mismo día (keyDate = fecha)
   *  - 00:00–06:44 → NOCHE del día anterior (keyDate = fecha - 1)
   */
  function buildTurnoKey(fechaISO, horaHHMM) {
    const s = hmsToSecs(horaHHMM);
    const DAY_OPEN = 6 * 3600 + 45 * 60; // 06:45:00
    const DAY_CUT = 7 * 3600; // 07:00:00
    const NIGHT_OPEN = 18 * 3600 + 45 * 60; // 18:45:00
    const NIGHT_CUT = 19 * 3600; // 19:00:00

    // 19:00:00 o más => NOCHE del mismo día
    if (s >= NIGHT_CUT) return `NOCHE-${fechaISO}`;
    // 18:45:00–18:59:59 => NOCHE (pre-ventana) del mismo día
    if (s >= NIGHT_OPEN && s < NIGHT_CUT) return `NOCHE-${fechaISO}`;
    // 07:00:00–18:44:59 => DIA del mismo día
    if (s >= DAY_CUT && s < NIGHT_OPEN) return `DIA-${fechaISO}`;
    // 06:45:00–06:59:59 => DIA (pre-ventana) del mismo día
    if (s >= DAY_OPEN && s < DAY_CUT) return `DIA-${fechaISO}`;
    // 00:00:00–06:44:59 => NOCHE del día anterior
    const prev = addDaysISO(fechaISO, -1);
    return `NOCHE-${prev}`;
  }

  function currentTurnoKeyNow() {
    const now = nowLima();
    const fecha = now.toISOString().split("T")[0];
    const hora = now.toTimeString().slice(0, 5);
    return buildTurnoKey(fecha, hora);
  }

  // Resolver IDs de catálogo
  function getLocalIdByCodigo(codigo) {
    return _locales.find((l) => l.codigo === codigo)?.id || null;
  }
  function getPuestoIdByLocalNombre(localCodigo, puestoNombre) {
    const localId = getLocalIdByCodigo(localCodigo);
    if (!localId) return null;
    return (
      _puestos.find((p) => p.local_id === localId && p.nombre === puestoNombre)
        ?.id || null
    );
  }
  function getTurnoBaseId(codigo) {
    return _turnosBase.find((t) => t.codigo === codigo)?.id || null;
  }

  // Consultar REGLA vigente (puesto + dia_semana + turno)
  async function obtenerReglaHorario(
    localCodigo,
    puestoNombre,
    horaIngresoHHMM
  ) {
    try {
      const puestoId = getPuestoIdByLocalNombre(localCodigo, puestoNombre);
      if (!puestoId) {
        console.warn("⚠️ No se encontró puesto_servicio_id para", {
          localCodigo,
          puestoNombre,
        });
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
  // 🔽 Cargar puestos por LOCAL (dinámico + bloqueo solo por "mismo turno key")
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
        const { data: locales } = await supabase
          .from("locales")
          .select("id,codigo");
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
      const localId = _locales.find((l) => l.codigo === localCodigo)?.id;
      if (!localId) {
        puestoInput.innerHTML = `<option value="" disabled selected>No se encontró el local</option>`;
        return;
      }

      // Traer TODOS los abiertos de ese local (sin importar fecha) con fecha/hora para armar turnoKey
      const { data: abiertos, error: errOpen } = await supabase
        .from("asistencias")
        .select("puesto, fecha_ingreso, hora_ingreso")
        .eq("local", localCodigo)
        .is("hora_salida", null);

      if (errOpen) throw errOpen;

      // Turno KEY actual
      const turnoKeyActual = currentTurnoKeyNow();

      // Solo ocupados si el abierto pertenece al MISMO turnoKey
      const ocupadasMismoTurno = new Set(
        (abiertos || [])
          .filter((a) => {
            const fecha = a.fecha_ingreso || hoyISO_Lima();
            const hora = (a.hora_ingreso || "").slice(0, 5);
            const key = buildTurnoKey(fecha, hora);
            return key === turnoKeyActual;
          })
          .map((a) => a.puesto)
      );

      // Filtrar puestos activos del local
      const puestosLocal = _puestos.filter(
        (p) => p.local_id === localId && p.activo
      );

      // Rellenar select
      puestoInput.innerHTML = `<option value="" disabled selected>Selecciona un puesto</option>`;
      puestosLocal.forEach((p) => {
        const opt = document.createElement("option");
        const ocupado = ocupadasMismoTurno.has(p.nombre);
        opt.value = p.nombre; // seguimos guardando el nombre en asistencias.puesto
        opt.textContent = ocupado ? `${p.nombre} (OCUPADO)` : p.nombre;
        if (ocupado) opt.disabled = true; // bloquear ocupados del mismo turno KEY
        puestoInput.appendChild(opt);
      });

      // habilitar solo si NO hay lock por asistencia abierta
      puestoInput.disabled = !!lockedByOpenAsistencia;

      // Si todos están ocupados para este turno
      if (
        puestosLocal.length > 0 &&
        puestosLocal.every((p) => ocupadasMismoTurno.has(p.nombre))
      ) {
        showToast(
          "No hay puestos libres en este local para este turno",
          "warning"
        );
      }
    } catch (e) {
      console.error("❌ Error cargando puestos:", e);
      puestoInput.innerHTML = `<option value="" disabled selected>Error al cargar puestos</option>`;
      puestoInput.disabled = true;
    }
  }

  // 🔁 Reacciona al cambio de local (si no está bloqueado)
  localSelect?.addEventListener("change", async () => {
    if (lockedByOpenAsistencia) return; // respetar lock
    if (!operadorTurno) {
      openOperadorTurnoModal();
      return;
    }
    await cargarPuestosPorLocal(localSelect.value);
  });

  // 🧯 Si hay asistencia abierta, fijamos y bloqueamos local/puesto
  async function fijarLocalYPuestoDesdeAsistencia(asistencia) {
    if (!asistencia) return;

    // lock persistente en los selects
    lockedByOpenAsistencia = true;
    if (localSelect) {
      localSelect.dataset.locked = "1";
      localSelect.value = asistencia.local;
      localSelect.disabled = true;
    }
    await cargarPuestosPorLocal(asistencia.local);

    if (puestoInput) {
      puestoInput.dataset.locked = "1";
      puestoInput.value = asistencia.puesto || "";
      puestoInput.disabled = true;
    }

    // Si el registro ya tenía operador_control guardado, badge estático (sin cambiar)
    if (asistencia.operador_control) {
      operadorTurno = asistencia.operador_control;
      renderOperadorBadge(true); // read-only
    } else {
      // Si no existiera (caso legacy), permitimos elegirlo una vez
      renderOperadorBadge(false);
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
      // Modo SALIDA (bloqueado)
      btnIngreso?.classList.add("hidden");
      btnSalida?.classList.remove("hidden");
      await fijarLocalYPuestoDesdeAsistencia(asistencia);
    } else {
      // Modo INGRESO (desbloqueado)
      lockedByOpenAsistencia = false;
      if (localSelect) {
        localSelect.dataset.locked = "0";
        localSelect.disabled = false;
      }
      if (puestoInput) {
        puestoInput.dataset.locked = "0";
        puestoInput.innerHTML = `<option value="" disabled selected>Selecciona un local primero</option>`;
        puestoInput.disabled = true;
      }
      renderLocalesOptions?.();
      renderOperadorBadge(false); // permitir seleccionar operador turno
      btnIngreso?.classList.remove("hidden");
      btnSalida?.classList.add("hidden");
    }
  }
  verificarIngreso();

  // ⏰ Validar puntualidad según la regla FINAL (alineada a BBDD):
  // - Puntual DÍA:    06:45:00–07:00:00
  // - Tardanza DÍA:   07:00:01–18:44:59
  // - Puntual NOCHE:  18:45:00–19:00:00
  // - Tardanza NOCHE: 19:00:01–23:59:59 y 00:00:00–06:44:59 (MADRUGADA = TARDANZA)
  function validarHorario(hora) {
    if (!hora || hora.length < 5) return "tardanza"; // conservador
    const s = hmsToSecs(hora);

    const DAY_OPEN = 6 * 3600 + 45 * 60; // 06:45:00
    const DAY_CUT = 7 * 3600;            // 07:00:00
    const NIGHT_OPEN = 18 * 3600 + 45 * 60; // 18:45:00
    const NIGHT_CUT = 19 * 3600;            // 19:00:00

    // MADRUGADA: 00:00–06:44 → TARDANZA (parte del turno noche pero fuera de ventana)
    if (s < DAY_OPEN) return "tardanza";

    // Puntual mañana 06:45–07:00
    if (s >= DAY_OPEN && s <= DAY_CUT) return "puntual";

    // Tardanza después de 07:00:01 hasta 18:44:59
    if (s > DAY_CUT && s < NIGHT_OPEN) return "tardanza";

    // Puntual noche 18:45–19:00
    if (s >= NIGHT_OPEN && s <= NIGHT_CUT) return "puntual";

    // Tardanza después de 19:00:01 hasta 23:59:59
    if (s > NIGHT_CUT) return "tardanza";

    // Fallback
    return "tardanza";
  }

  // 🟢 Registrar ingreso (con pre-chequeos: usuario, ocupación por turno y operador turno)
  btnIngreso?.addEventListener("click", async () => {
    console.log("🟢 Click en Ingreso");
    if (!localSelect?.value || !puestoInput?.value) {
      showToast("❌ Selecciona local y puesto", "warning");
      return;
    }
    if (!operadorTurno || !operadorTurno.trim()) {
      showToast(
        "❌ Selecciona el operador de turno del Centro de Control",
        "warning"
      );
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
      const hora_ingreso_full = now.toTimeString().split(" ")[0]; // HH:MM:SS (preciso)
      const hora_ingreso_hhmm = hora_ingreso_full.slice(0, 5);
      const fecha_ingreso = now.toISOString().split("T")[0];
      // Se calcula localmente por robustez visual, pero el toast usará lo que devuelva la DB (si viene):
      const estado_ingreso_calc = validarHorario(hora_ingreso_full);

      // PRE-CHEQUEO 2: ocupación por turno (con turnoKey)
      {
        const { data: abiertos, error: errCheck } = await supabase
          .from("asistencias")
          .select("puesto, fecha_ingreso, hora_ingreso")
          .eq("local", localSelect.value)
          .is("hora_salida", null);

        if (errCheck && errCheck.code !== "PGRST116") {
          throw errCheck;
        }

        const keyActual = buildTurnoKey(fecha_ingreso, hora_ingreso_hhmm);
        const ocupadoMismoTurno = (abiertos || []).some((a) => {
          const fecha = a.fecha_ingreso || fecha_ingreso;
          const hora = (a.hora_ingreso || "").slice(0, 5);
          const key = buildTurnoKey(fecha, hora);
          return a.puesto === puestoInput.value && key === keyActual;
        });

        if (ocupadoMismoTurno) {
          showToast(
            "⚠️ Ese puesto ya está siendo cubierto en este turno.",
            "warning"
          );
          await cargarPuestosPorLocal(localSelect.value);
          btnIngreso.disabled = false;
          return;
        }
      }

      // Inserción con retorno del estado_ingreso REAL de la BBDD
      const { data: inserted, error } = await supabase
        .from("asistencias")
        .insert([
          {
            usuario_id: usuario.id,
            local: localSelect.value,
            puesto: puestoInput.value,
            fecha_ingreso,
            // 👇 **GUARDAR CON SEGUNDOS** para que los triggers calculen bien la tardanza
            hora_ingreso: hora_ingreso_full, // HH:MM:SS exacto
            estado_ingreso: estado_ingreso_calc, // client-side, pero triggers recalculan
            operador_control: operadorTurno,
            observacion_entrada: observacionInput?.value || null,
          },
        ])
        .select("estado_ingreso")
        .single();

      // Conflicto (si tienes unique en DB)
      if (
        error &&
        (error.code === "23505" ||
          (error.message || "").includes("duplicate key"))
      ) {
        showToast(
          "⚠️ Ese puesto fue tomado por otro agente hace instantes.",
          "warning"
        );
        await cargarPuestosPorLocal(localSelect.value);
        btnIngreso.disabled = false;
        return;
      }
      if (error) throw error;

      const estadoFinal = inserted?.estado_ingreso || estado_ingreso_calc;
      if (estadoFinal === "puntual") {
        showToast("✅ Marcación registrada, gracias por tu puntualidad", "success");
      } else {
        showToast("⚠️ Marcación registrada, usted está ingresando tarde", "warning");
      }

      // Bloquear UI inmediatamente (y permanecer bloqueado tras recarga)
      lockedByOpenAsistencia = true;
      localSelect.dataset.locked = "1";
      puestoInput.dataset.locked = "1";

      btnIngreso.classList.add("hidden");
      btnSalida?.classList.remove("hidden");
      if (localSelect) localSelect.disabled = true;
      if (puestoInput) puestoInput.disabled = true;
      if (observacionInput) observacionInput.value = "";

      // Mostrar operador como badge estático
      renderOperadorBadge(true);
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
        new Date(`${asistencia.fecha_ingreso}T00:00:00`).toLocaleString(
          "en-US",
          { timeZone: "America/Lima" }
        )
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
            operador_control: operador, // Guardamos NOMBRE del operador que autoriza la salida anticipada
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

      // Reset UI después de salida (vuelve a ingreso)
      lockedByOpenAsistencia = false;
      if (localSelect) {
        localSelect.dataset.locked = "0";
        localSelect.disabled = false;
      }
      if (puestoInput) {
        puestoInput.dataset.locked = "0";
        puestoInput.disabled = true;
        puestoInput.innerHTML = `<option value="" disabled selected>Selecciona un local primero</option>`;
      }
      operadorTurno = null; // limpiar operador de turno para siguiente ingreso
      renderOperadorBadge(false);

      btnSalida?.classList.add("hidden");
      btnIngreso?.classList.remove("hidden");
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
      new Date(`${asistencia.fecha_ingreso}T00:00:00`).toLocaleString("en-US", {
        timeZone: "America/Lima",
      })
    );
    ingresoDate.setHours(hh, mm, 0, 0);
    const horasTotales = (now - ingresoDate) / 1000 / 3600;

    // Obtener regla de horario
    let requiereSustento = true;
    let horasProgramadas = 12; // fallback por defecto
    try {
      const regla = await obtenerReglaHorario(
        asistencia.local,
        asistencia.puesto,
        asistencia.hora_ingreso?.slice(0, 5)
      );
      if (regla) {
        horasProgramadas = Number(regla.horas_programadas) || 12;
        requiereSustento = !!regla.requiere_sustento_anticipada;
      } else {
        console.warn(
          "⚠️ Sin regla encontrada: se aplica fallback 12h y requiere sustento"
        );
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
    if (lockedByOpenAsistencia) return; // no permitir cambiar en modo salida
    populateOperadores(operadorTurnoSelect);
    nuevoOperadorTurnoInput.value = "";
    nuevoOperadorTurnoWrapper.classList.add("hidden");
    modalOperadorTurno?.classList.remove("hidden");
  }
  function closeOperadorTurnoModal() {
    modalOperadorTurno?.classList.add("hidden");
  }

  btnElegirOperador?.addEventListener("click", () => openOperadorTurnoModal());
  btnOperadorTurnoCancelar?.addEventListener("click", () =>
    closeOperadorTurnoModal()
  );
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
    renderOperadorBadge(false);
    closeOperadorTurnoModal();

    // Si ya hay un local seleccionado y no se han cargado puestos, procedemos
    if (localSelect?.value) {
      cargarPuestosPorLocal(localSelect.value);
    }
  });

  // readOnly = true cuando hay asistencia abierta (no se puede cambiar)
  function renderOperadorBadge(readOnly = false) {
    if (!operadorTurnoBadge) return;

    if (!operadorTurno) {
      if (readOnly) {
        operadorTurnoBadge.innerHTML = `<span class="pill">Operador de turno: —</span>`;
        return;
      }
      operadorTurnoBadge.innerHTML = `
        <button id="btnElegirOperador" class="btn btn-secondary" type="button">Seleccionar operador</button>
        <small class="hint">Se solicitará al elegir local si aún no lo seleccionaste.</small>
      `;
      // rewire
      document
        .getElementById("btnElegirOperador")
        ?.addEventListener("click", () => openOperadorTurnoModal());
      return;
    }

    // Mostrar solo badge si readOnly (sin botón cambiar)
    if (readOnly) {
      operadorTurnoBadge.innerHTML = `<span class="pill blue">Operador: ${operadorTurno}</span>`;
      return;
    }

    operadorTurnoBadge.innerHTML = `
      <span class="pill blue">Operador: ${operadorTurno}</span>
      <button id="btnCambiarOperador" class="btn btn-ghost" type="button" style="margin-left:.5rem;">Cambiar</button>
    `;
    document
      .getElementById("btnCambiarOperador")
      ?.addEventListener("click", () => openOperadorTurnoModal());
  }
});

 

// fin de dashboard-age.js
