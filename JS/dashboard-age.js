import { supabase } from "../config.js";

const state = {
  usuario: null,
  operadorTurno: null,
  locales: [],
  puestos: [],
  turnos: [],
  overrideNoProgramado: false,
  pendingIngresoTrasConfirmar: false,
  lockedByOpenAsistencia: false,
};

const dom = {};

function byId(id) {
  return document.getElementById(id);
}

function showToast(message, type = "info") {
  const container = byId("toastContainer");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

function nowLima() {
  return new Date(new Date().toLocaleString("en-US", { timeZone: "America/Lima" }));
}

function hoyISO() {
  const now = nowLima();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function hmsNow() {
  return nowLima().toTimeString().slice(0, 8);
}

function hmsToSeconds(hora) {
  const [h, m, s] = hora.split(":").map((val) => parseInt(val || "0", 10));
  return h * 3600 + m * 60 + s;
}

function turnoCodigoPorHora(hora) {
  const seconds = hmsToSeconds(hora);
  if (state.turnos.length) {
    const found = state.turnos.find((turno) => {
      const inicio = hmsToSeconds(turno.hora_inicio || "00:00:00");
      const fin = hmsToSeconds(turno.hora_fin || "23:59:59");
      if (inicio <= fin) return seconds >= inicio && seconds <= fin;
      return seconds >= inicio || seconds <= fin;
    });
    return found?.codigo || null;
  }
  const inicioDia = hmsToSeconds("07:00:00");
  const inicioNoche = hmsToSeconds("19:00:00");
  if (seconds >= inicioDia && seconds < inicioNoche) return "DIA";
  return "NOCHE";
}

function validarHorario(hora) {
  const turno = turnoCodigoPorHora(hora);
  const [h, m] = hora.split(":").map(Number);
  const minutos = h * 60 + m;
  if (turno === "DIA") {
    if (minutos <= 420) return "temprano";
    if (minutos <= 450) return "a_tiempo";
    return "tarde";
  }
  if (turno === "NOCHE") {
    if (minutos <= 1140) return "temprano";
    if (minutos <= 1170) return "a_tiempo";
    return "tarde";
  }
  return "fuera_turno";
}

function isWithinPreShiftBlock(dateObj) {
  const date = dateObj || nowLima();
  const seconds = date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds();
  const dayBlockStart = 6 * 3600;
  const dayBlockEnd = 6 * 3600 + 45 * 60;
  const nightBlockStart = 18 * 3600;
  const nightBlockEnd = 18 * 3600 + 45 * 60;
  return (
    (seconds >= dayBlockStart && seconds < dayBlockEnd) ||
    (seconds >= nightBlockStart && seconds < nightBlockEnd)
  );
}

function validarVentanasDeMarcacion() {
  if (isWithinPreShiftBlock()) {
    showToast("Bloqueado temporalmente antes del inicio del turno", "error");
    return null;
  }
  const hora = hmsNow();
  const turno = turnoCodigoPorHora(hora);
  const estado = validarHorario(hora);
  return { fecha: hoyISO(), hora, turno, estado };
}

function renderLocalesOptions() {
  if (!dom.localSelect) return;
  dom.localSelect.innerHTML = '<option value="" disabled selected>Selecciona un local</option>';
  state.locales.forEach((local) => {
    const option = document.createElement("option");
    option.value = local.codigo;
    option.textContent = local.codigo;
    dom.localSelect.appendChild(option);
  });
}

function renderPuestosOptions(localCodigo) {
  if (!dom.puestoSelect) return;
  dom.puestoSelect.innerHTML = '<option value="" disabled selected>Selecciona un puesto</option>';
  const local = state.locales.find((l) => l.codigo === localCodigo);
  if (!local) {
    dom.puestoSelect.disabled = true;
    return;
  }
  const puestos = state.puestos.filter((p) => p.local_id === local.id && p.activo !== false);
  puestos.forEach((puesto) => {
    const option = document.createElement("option");
    option.value = puesto.nombre;
    option.textContent = puesto.nombre;
    dom.puestoSelect.appendChild(option);
  });
  dom.puestoSelect.disabled = puestos.length === 0;
}

async function cargarCatalogos() {
  try {
    const [{ data: locales, error: e1 }, { data: puestos, error: e2 }, { data: turnos, error: e3 }] =
      await Promise.all([
        supabase.from("locales").select("id,codigo,nombre").order("codigo"),
        supabase.from("puestos_servicio").select("id,local_id,nombre,activo").order("nombre"),
        supabase.from("turnos_base").select("id,codigo,hora_inicio,hora_fin"),
      ]);
    if (e1 || e2 || e3) throw e1 || e2 || e3;
    state.locales = locales || [];
    state.puestos = puestos || [];
    state.turnos = turnos || [];
    renderLocalesOptions();
  } catch (error) {
    console.error("Error cargando catálogos", error);
    showToast("No se pudieron cargar los catálogos", "error");
  }
}

async function populateOperadores(selectEl) {
  if (!selectEl) return;
  try {
    const { data, error } = await supabase.from("operadores_cc").select("nombre").order("nombre");
    if (error) throw error;
    selectEl.innerHTML = '<option value="" disabled selected>Selecciona un operador</option>';
    (data || []).forEach((op) => {
      const option = document.createElement("option");
      option.value = op.nombre;
      option.textContent = op.nombre;
      selectEl.appendChild(option);
    });
    const otro = document.createElement("option");
    otro.value = "Otro";
    otro.textContent = "Agregar otro operador";
    selectEl.appendChild(otro);
  } catch (error) {
    console.error("Error cargando operadores", error);
    showToast("No se pudieron cargar los operadores", "warning");
  }
}

function setOperadorTurno(nombre) {
  state.operadorTurno = nombre;
  if (dom.operadorChip) {
    if (nombre) {
      dom.operadorChip.textContent = nombre;
      dom.operadorChip.classList.remove("hidden");
    } else {
      dom.operadorChip.textContent = "";
      dom.operadorChip.classList.add("hidden");
    }
  }
  if (dom.btnEditarOperador) {
    dom.btnEditarOperador.classList.toggle("hidden", !nombre);
  }
}

async function registrarOperadorNuevo(nombre) {
  try {
    const { error } = await supabase.from("operadores_cc").insert([{ nombre }]);
    if (error) throw error;
  } catch (error) {
    console.warn("No se pudo registrar el operador nuevo", error);
  }
}

async function verificarPuestoProgramado(puestoId) {
  if (!puestoId) return true;
  const hoy = hoyISO();
  const turnoActual = turnoCodigoPorHora(hmsNow());
  const diaSemana = nowLima().getDay();
  try {
    const { data, error } = await supabase
      .from("reglas_horario_puesto")
      .select("puesto_id, turno_codigo, dia_semana")
      .eq("puesto_id", puestoId);
    if (error) throw error;
    const reglas = data || [];
    return reglas.some((regla) => regla.turno_codigo === turnoActual && regla.dia_semana === diaSemana);
  } catch (error) {
    console.error("Error al verificar programación del puesto", error);
    showToast("Error al verificar programación del puesto", "error");
    console.warn("Continuando sin bloquear debido a error en validación", { puestoId, hoy });
    return true;
  }
}

async function verificarPuestoOcupado(puestoId, fecha) {
  if (!puestoId) return false;
  try {
    let query = supabase
      .from("asistencias")
      .select("id, estado, estado_ingreso, fecha_salida", { count: "exact" })
      .eq("puesto_id", puestoId)
      .eq("fecha_ingreso", fecha)
      .is("fecha_salida", null);
    let { data, error } = await query.eq("estado", "activo");
    if (error) {
      const { data: fallback, error: fallbackError } = await supabase
        .from("asistencias")
        .select("id, estado_ingreso, fecha_salida")
        .eq("puesto_id", puestoId)
        .eq("fecha_ingreso", fecha)
        .is("fecha_salida", null);
      if (fallbackError) throw fallbackError;
      data = fallback;
    }
    const lista = data || [];
    // [CHECK 2025-10] Validación de puesto ocupado restaurada
    return lista.some((registro) => {
      const estado = (registro.estado || registro.estado_ingreso || "").toString().toLowerCase();
      return !registro.fecha_salida && (!estado || estado === "activo" || estado === "ingreso");
    });
  } catch (error) {
    console.error("Error verificando puesto ocupado", error);
    showToast("No se pudo validar disponibilidad del puesto", "warning");
    return false;
  }
}

async function registrarIngreso() {
  if (!state.operadorTurno) {
    showToast("Debes seleccionar un operador de control", "error");
    abrirModalOperador();
    return;
  }
  if (!dom.localSelect?.value || !dom.puestoSelect?.value) {
    showToast("Selecciona local y puesto", "error");
    return;
  }
  if (state.lockedByOpenAsistencia) {
    showToast("Ya tienes una asistencia abierta", "error");
    return;
  }
  const validacion = validarVentanasDeMarcacion();
  if (!validacion) return;
  const { fecha, hora, turno, estado } = validacion;
  const localCodigo = dom.localSelect.value;
  const puestoNombre = dom.puestoSelect.value;
  const local = state.locales.find((l) => l.codigo === localCodigo) || null;
  const puestoObj = state.puestos.find((p) => {
    if (!local) return p.nombre === puestoNombre;
    return p.nombre === puestoNombre && p.local_id === local.id;
  });
  const puestoId = puestoObj?.id || null;

  const programado = await verificarPuestoProgramado(puestoId);
  if (!programado && !state.overrideNoProgramado) {
    dom.mpnpMensaje.textContent = `El puesto ${puestoNombre} no está programado para este turno. ¿Deseas continuar?`;
    state.pendingIngresoTrasConfirmar = true;
    abrirModal(dom.modalPuestoNoProgramado);
    return;
  }

  const ocupado = await verificarPuestoOcupado(puestoId, fecha);
  if (ocupado) {
    showToast("El puesto ya está ocupado en este horario", "error");
    return;
  }

  const registro = {
    dni: state.usuario?.dni,
    nombre: state.usuario?.nombre,
    fecha_ingreso: fecha,
    hora_ingreso: hora,
    turno_codigo: turno,
    estado_ingreso: estado,
    local: localCodigo,
    puesto: puestoNombre,
    operador_control: state.operadorTurno,
    observacion: dom.observacion?.value?.trim() || null,
    created_at: new Date().toISOString(),
  };
  if (puestoId) registro.puesto_id = puestoId;

  try {
    const { error } = await supabase.from("asistencias").insert([registro]);
    if (error) throw error;
    showToast("Ingreso registrado", "success");
    state.lockedByOpenAsistencia = true;
    state.overrideNoProgramado = false;
    state.pendingIngresoTrasConfirmar = false;
    dom.btnIngreso?.classList.add("hidden");
    dom.btnSalida?.classList.remove("hidden");
  } catch (error) {
    console.error("Error al registrar asistencia", error);
    showToast("Error al registrar asistencia", "error");
    backupLocalRegistro("INGRESO", registro);
  }
}

async function registrarSalida(operadorControl, observacion) {
  try {
    const { data, error } = await supabase
      .from("asistencias")
      .select("id")
      .eq("dni", state.usuario?.dni)
      .is("fecha_salida", null)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      showToast("No tienes asistencia abierta", "error");
      return;
    }
    const salidaHora = hmsNow();
    const { error: updateError } = await supabase
      .from("asistencias")
      .update({
        fecha_salida: hoyISO(),
        hora_salida: salidaHora,
        operador_salida: operadorControl,
        observacion_salida: observacion || null,
      })
      .eq("id", data.id);
    if (updateError) throw updateError;
    showToast("Salida registrada", "success");
    dom.btnSalida?.classList.add("hidden");
    dom.btnIngreso?.classList.remove("hidden");
    state.lockedByOpenAsistencia = false;
  } catch (error) {
    console.error("Error al registrar salida", error);
    showToast("Error al registrar salida", "error");
  }
}

async function checkAsistenciaAbierta() {
  try {
    const { data, error } = await supabase
      .from("asistencias")
      .select("id")
      .eq("dni", state.usuario?.dni)
      .is("fecha_salida", null)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      state.lockedByOpenAsistencia = true;
      dom.btnIngreso?.classList.add("hidden");
      dom.btnSalida?.classList.remove("hidden");
    } else {
      state.lockedByOpenAsistencia = false;
      dom.btnIngreso?.classList.remove("hidden");
      dom.btnSalida?.classList.add("hidden");
    }
  } catch (error) {
    console.error("Error al validar asistencias abiertas", error);
  }
}

function backupLocalRegistro(tipo, registro) {
  try {
    const pendientes = JSON.parse(localStorage.getItem("asistenciasPendientes") || "[]");
    pendientes.push({ tipo, ...registro });
    localStorage.setItem("asistenciasPendientes", JSON.stringify(pendientes));
  } catch (error) {
    console.warn("No se pudo almacenar respaldo local", error);
  }
}

async function sincronizarPendientes() {
  const pendientes = JSON.parse(localStorage.getItem("asistenciasPendientes") || "[]");
  if (!pendientes.length) return;
  const restantes = [];
  for (const item of pendientes) {
    try {
      const { tipo, ...registro } = item;
      const { error } = await supabase.from("asistencias").insert([registro]);
      if (error) throw error;
    } catch (error) {
      console.error("No se pudo sincronizar registro pendiente", error, item);
      restantes.push(item);
    }
  }
  if (restantes.length) {
    localStorage.setItem("asistenciasPendientes", JSON.stringify(restantes));
  } else {
    localStorage.removeItem("asistenciasPendientes");
    showToast("Sincronización completada", "success");
  }
}

function abrirModal(modal) {
  modal?.classList.remove("hidden");
}

function cerrarModal(modal) {
  modal?.classList.add("hidden");
}

function abrirModalOperador() {
  cerrarModal(dom.modalSalida);
  abrirModal(dom.modalOperadorTurno);
  if (dom.operadorTurnoSelect) dom.operadorTurnoSelect.value = "";
  if (dom.nuevoOperadorTurnoWrapper) dom.nuevoOperadorTurnoWrapper.classList.add("hidden");
  if (dom.nuevoOperadorTurnoInput) dom.nuevoOperadorTurnoInput.value = "";
}

function inicializarDom() {
  dom.reloj = byId("reloj");
  dom.localSelect = byId("local");
  dom.puestoSelect = byId("puesto");
  dom.observacion = byId("observacion");
  dom.btnIngreso = byId("btnIngreso");
  dom.btnSalida = byId("btnSalida");
  dom.modalOperadorTurno = byId("modalOperadorTurno");
  dom.operadorTurnoSelect = byId("operadorTurnoSelect");
  dom.nuevoOperadorTurnoWrapper = byId("nuevoOperadorTurnoWrapper");
  dom.nuevoOperadorTurnoInput = byId("nuevoOperadorTurno");
  dom.btnOperadorTurnoConfirmar = byId("btnOperadorTurnoConfirmar");
  dom.btnOperadorTurnoCancelar = byId("btnOperadorTurnoCancelar");
  dom.btnElegirOperador = byId("btnElegirOperador");
  dom.btnEditarOperador = byId("btnEditarOperador");
  dom.operadorTurnoBadge = byId("operadorTurnoBadge");
  dom.modalSalida = byId("modalSalida");
  dom.operadorSalidaSelect = byId("operadorControl");
  dom.nuevoOperadorSalidaWrapper = byId("nuevoOperadorWrapper");
  dom.nuevoOperadorSalidaInput = byId("nuevoOperador");
  dom.observacionSalida = byId("observacionSalida");
  dom.btnConfirmarSalida = byId("btnConfirmarSalida");
  dom.btnCancelarSalida = byId("btnCancelar");
  dom.modalPuestoNoProgramado = byId("modalPuestoNoProgramado");
  dom.mpnpMensaje = byId("mpnpMensaje");
  dom.btnPuestoConfirmar = byId("btnPuestoConfirmar");
  dom.btnPuestoReelegir = byId("btnPuestoReelegir");
  dom.btnIniciarSesion = byId("btnIniciarSesion");
}

function iniciarReloj() {
  const tick = () => {
    if (dom.reloj) dom.reloj.textContent = nowLima().toLocaleTimeString("es-PE", { hour12: false });
  };
  tick();
  setInterval(tick, 1000);
}

function ensureOperadorChip() {
  if (!dom.operadorTurnoBadge) return;
  let chip = document.getElementById("operadorTurnoActual");
  if (!chip) {
    chip = document.createElement("span");
    chip.id = "operadorTurnoActual";
    chip.className = "badge badge-cc hidden";
    dom.operadorTurnoBadge.insertBefore(chip, dom.btnEditarOperador);
  }
  dom.operadorChip = chip;
}

function ensureLogoutButton() {
  const headerStatus = document.querySelector(".header-status");
  if (!headerStatus) return;
  let btn = byId("btnLogout");
  if (!btn) {
    btn = document.createElement("button");
    btn.id = "btnLogout";
    btn.type = "button";
    btn.className = "btn btn-ghost";
    btn.textContent = "Cerrar sesión";
    headerStatus.appendChild(btn);
  }
  btn.addEventListener("click", async () => {
    try {
      await supabase.auth?.signOut?.();
    } catch (error) {
      console.warn("No se pudo cerrar sesión en Supabase", error);
    } finally {
      localStorage.removeItem("agente");
      localStorage.removeItem("admin");
      window.location.href = "login.html";
    }
  });
}

function bindEvents() {
  dom.localSelect?.addEventListener("change", (event) => {
    renderPuestosOptions(event.target.value);
  });

  dom.btnElegirOperador?.addEventListener("click", abrirModalOperador);
  dom.btnEditarOperador?.addEventListener("click", abrirModalOperador);

  dom.btnOperadorTurnoCancelar?.addEventListener("click", () => cerrarModal(dom.modalOperadorTurno));

  dom.operadorTurnoSelect?.addEventListener("change", (event) => {
    const isOtro = event.target.value === "Otro";
    dom.nuevoOperadorTurnoWrapper?.classList.toggle("hidden", !isOtro);
  });

  dom.btnOperadorTurnoConfirmar?.addEventListener("click", async () => {
    const seleccion = dom.operadorTurnoSelect?.value;
    if (!seleccion) {
      showToast("Selecciona un operador", "error");
      return;
    }
    let elegido = seleccion;
    if (seleccion === "Otro") {
      const nuevo = dom.nuevoOperadorTurnoInput?.value?.trim();
      if (!nuevo) {
        showToast("Ingresa el nombre del operador", "error");
        return;
      }
      elegido = nuevo;
      await registrarOperadorNuevo(nuevo);
      await populateOperadores(dom.operadorTurnoSelect);
      await populateOperadores(dom.operadorSalidaSelect);
    }
    setOperadorTurno(elegido);
    cerrarModal(dom.modalOperadorTurno);
  });

  dom.operadorSalidaSelect?.addEventListener("change", (event) => {
    const isOtro = event.target.value === "Otro";
    dom.nuevoOperadorSalidaWrapper?.classList.toggle("hidden", !isOtro);
  });

  dom.btnCancelarSalida?.addEventListener("click", () => cerrarModal(dom.modalSalida));

  dom.btnConfirmarSalida?.addEventListener("click", async () => {
    const seleccion = dom.operadorSalidaSelect?.value;
    if (!seleccion) {
      showToast("Selecciona operador de control", "error");
      return;
    }
    let operador = seleccion;
    if (seleccion === "Otro") {
      const nuevo = dom.nuevoOperadorSalidaInput?.value?.trim();
      if (!nuevo) {
        showToast("Ingresa el operador de salida", "error");
        return;
      }
      operador = nuevo;
      await registrarOperadorNuevo(nuevo);
      await populateOperadores(dom.operadorSalidaSelect);
      await populateOperadores(dom.operadorTurnoSelect);
    }
    await registrarSalida(operador, dom.observacionSalida?.value?.trim());
    cerrarModal(dom.modalSalida);
    dom.observacionSalida && (dom.observacionSalida.value = "");
  });

  dom.btnIngreso?.addEventListener("click", registrarIngreso);
  dom.btnSalida?.addEventListener("click", () => abrirModal(dom.modalSalida));

  dom.btnPuestoConfirmar?.addEventListener("click", async () => {
    state.overrideNoProgramado = true;
    cerrarModal(dom.modalPuestoNoProgramado);
    if (state.pendingIngresoTrasConfirmar) {
      state.pendingIngresoTrasConfirmar = false;
      await registrarIngreso();
    }
  });

  dom.btnPuestoReelegir?.addEventListener("click", () => {
    state.overrideNoProgramado = false;
    state.pendingIngresoTrasConfirmar = false;
    cerrarModal(dom.modalPuestoNoProgramado);
    showToast("Selecciona otro puesto", "info");
  });

  dom.btnIniciarSesion?.addEventListener("click", () => {
    window.location.href = "login.html";
  });

  window.addEventListener("offline", () => {
    showToast("Sin conexión. Los registros se guardarán localmente", "warning");
    document.body.classList.add("offline");
  });

  window.addEventListener("online", () => {
    document.body.classList.remove("offline");
    sincronizarPendientes();
  });
}

async function cargarUsuario() {
  const rawAgente = localStorage.getItem("agente");
  const rawAdmin = localStorage.getItem("admin");
  if (!rawAgente && !rawAdmin) {
    showToast("Sesión no válida, vuelve a iniciar", "error");
    window.location.href = "login.html";
    return false;
  }
  try {
    state.usuario = JSON.parse(rawAgente || rawAdmin || "null");
  } catch {
    state.usuario = null;
  }
  if (!state.usuario) {
    window.location.href = "login.html";
    return false;
  }
  return true;
}

async function init() {
  inicializarDom();
  ensureOperadorChip();
  ensureLogoutButton();
  bindEvents();
  iniciarReloj();
  if (!(await cargarUsuario())) return;
  await cargarCatalogos();
  await populateOperadores(dom.operadorTurnoSelect);
  await populateOperadores(dom.operadorSalidaSelect);
  await checkAsistenciaAbierta();
  await sincronizarPendientes();
}

init();
