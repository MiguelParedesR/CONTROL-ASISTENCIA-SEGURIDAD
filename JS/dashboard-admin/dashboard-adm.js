/**
 * Panel de Activos (Dashboard Admin)
 * Muestra locales, turnos y agentes activos en tiempo real.
 **/
import { supabase } from "../../config.js";

/* ===========================
   Refs DOM
=========================== */
const localesGrid = document.getElementById("localesGrid");
const agentesSection = document.getElementById("agentesSection");
const agentesTitulo = document.getElementById("agentesTitulo");
const agentesGrid = document.getElementById("agentesGrid");
const badgeFaltan = document.getElementById("badgeFaltan");

const turnoModal = document.getElementById("turnoModal");
const turnoModalLocal = document.getElementById("turnoModalLocal");
const btnTurnoDia = document.getElementById("btnTurnoDia");
const btnTurnoNoche = document.getElementById("btnTurnoNoche");
const turnoModalClose = document.getElementById("turnoModalClose");

const lightbox = document.getElementById("lightbox");
const lightboxImg = document.getElementById("lightboxImg");
const lightboxClose = document.getElementById("lightboxClose");

/* ===========================
   Estado
=========================== */
let locales = []; // [{id, codigo, nombre}]
let turnosBase = []; // [{id, codigo, hora_inicio, hora_fin}]
let puestosPorLocal = []; // [{id, nombre, local_id}]
let reglasHorario = []; // [{puesto_id, dia_semana, turno_base_id, horas_programadas, requiere_sustento_anticipada}]
let dotaciones = []; // [{puesto_id, turno_base_id, cantidad_agentes}]

let localSeleccionado = null; // {id, codigo, nombre}
let turnoSeleccionado = null; // 'DIA' | 'NOCHE'

// Timer global para actualizar "Trabajadas" en vivo
let liveTickerId = null;

/* ===========================
   Helpers
=========================== */
function nowLima() {
  return new Date(new Date().toLocaleString("en-US", { timeZone: "America/Lima" }));
}
function hoyISO() {
  return nowLima().toISOString().split("T")[0];
}
function addDaysISO(iso, delta) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  const y2 = dt.getUTCFullYear(),
    m2 = String(dt.getUTCMonth() + 1).padStart(2, "0"),
    d2 = String(dt.getUTCDate()).padStart(2, "0");
  return `${y2}-${m2}-${d2}`;
}
function dowPE() {
  return nowLima().getDay(); // 0..6
}
function labelTurno(codigo) {
  return codigo === "NOCHE" ? "Noche" : "Ma\u00f1ana";
}

/* === util de comparación HH:MM:SS === */
function hhmmss(s) {
  if (!s) return "00:00:00";
  const t = String(s);
  return t.length === 5 ? `${t}:00` : t;
}
function cmp(a, b) {
  const A = hhmmss(a);
  const B = hhmmss(b);
  if (A === B) return 0;
  return A < B ? -1 : 1;
}

/* Turno por hora de entrada con ventana -15min (06:45 / 18:45)
   Ã”ÃœÃ¡Â´Â©Ã… NOCHE primero (18:45Ã”Ã‡Ã´18:59 debe ser NOCHE). */
function turnoFromHora(hora) {
  const H = hhmmss(hora);
  if (cmp(H, "18:45:00") >= 0 || cmp(H, "07:00:00") < 0) return "NOCHE";
  if (cmp(H, "06:45:00") >= 0 && cmp(H, "19:00:00") < 0) return "DIA";
  return null;
}

/* Reglas de puntualidad */
function esTardanzaPolitica(horaEntrada) {
  const H = hhmmss(horaEntrada);
  const turno = turnoFromHora(H);
  if (turno === "DIA") return cmp(H, "07:00:00") > 0;
  if (turno === "NOCHE") return cmp(H, "19:00:00") > 0 || cmp(H, "07:00:00") < 0;
  return false;
}

/** Turno Ã”Ã‡Â£vigenteÃ”Ã‡Ã˜ para los counters de cards */
function turnoVigente() {
  const h = nowLima().toTimeString().slice(0, 8);
  const today = hoyISO();
  if (cmp(h, "19:00:00") >= 0) return { codigo: "NOCHE", fecha: today };
  if (cmp(h, "07:00:00") < 0) return { codigo: "NOCHE", fecha: addDaysISO(today, -1) };
  return { codigo: "DIA", fecha: today };
}
/** Clave del turno elegido (si el usuario hace clic en DÍA/NOCHE) */
/** Clave del turno elegido (si el usuario hace clic en DÍA/NOCHE) */
function turnoElegidoKey(turnoCodigo) {
  const h = nowLima().toTimeString().slice(0, 8);
  const today = hoyISO();

  if (turnoCodigo === "NOCHE") {
    return cmp(h, "19:00:00") >= 0
      ? { codigo: "NOCHE", fecha: today }
      : { codigo: "NOCHE", fecha: addDaysISO(today, -1) };
  }

  return { codigo: "DIA", fecha: today };
}


function dentroTurno(horaEntrada, turno) {
  if (!horaEntrada) return false;
  const H = hhmmss(horaEntrada);
  if (turno === "DIA") return cmp(H, "06:45:00") >= 0 && cmp(H, "19:00:00") < 0;
  if (turno === "NOCHE") return cmp(H, "18:45:00") >= 0 || cmp(H, "07:00:00") < 0;
  return false;
}
function getHorasFijas(localCodigo, puestoNombre, turnoCodigo) {
  const local = locales.find((l) => l.codigo === localCodigo);
  if (!local) return null;
  const puesto = puestosPorLocal.find((p) => p.local_id === local.id && p.nombre === puestoNombre);
  if (!puesto) return null;

  const tb = turnosBase.find((t) => t.codigo === turnoCodigo);
  if (!tb) return null;

  const dia = dowPE();
  const regla = reglasHorario.find(
    (r) => r.puesto_id === puesto.id && r.turno_base_id === tb.id && r.dia_semana === dia
  );
  return regla ? regla.horas_programadas : null;
}

/** Dotaciâ”œâ”‚n por PUESTO+TURNO */
function dotacionDePuesto(localCodigo, puestoNombre, turnoCodigo) {
  const local = locales.find((l) => l.codigo === localCodigo);
  if (!local) return 0;

  const puesto = puestosPorLocal.find((p) => p.local_id === local.id && p.nombre === puestoNombre);
  if (!puesto) return 0;

  const tb = turnosBase.find((t) => t.codigo === turnoCodigo);
  if (!tb) return 0;

  const d = dotaciones.find((x) => x.puesto_id === puesto.id && x.turno_base_id === tb.id);
  return Number(d?.cantidad_agentes || 0);
}

function initials(nombre = "") {
  const parts = nombre.trim().split(/\s+/);
  const ini = parts.slice(0, 2).map((p) => p[0]?.toUpperCase() || "").join("");
  return ini || "A";
}

/* ===== Tiempo Ã”Ã‡Â£TrabajadasÃ”Ã‡Ã˜ ===== */
function toMillisLima(fechaISO_YYYYMMDD, hora_HHMMSS_or_HHMM) {
  if (!fechaISO_YYYYMMDD || !hora_HHMMSS_or_HHMM) return null;
  const hhmmss0 = hora_HHMMSS_or_HHMM.length === 5 ? `${hora_HHMMSS_or_HHMM}:00` : hora_HHMMSS_or_HHMM;
  const iso = `${fechaISO_YYYYMMDD}T${hhmmss0}-05:00`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}
function computeStartEpochLima(fecha, horaEntrada) {
  const start0 = toMillisLima(fecha, horaEntrada);
  if (start0 == null) return null;
  const now = nowLima().getTime();
  const diff = now - start0;
  if (diff < 0 && diff > -26 * 3600 * 1000) return start0 - 24 * 3600 * 1000;
  return start0;
}
function msToHHMM(ms) {
  if (ms < 0) ms = 0;
  const totalMin = Math.floor(ms / 60000);
  const hh = Math.floor(totalMin / 60);
  const mm = totalMin % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/* ===========================
   Carga de catâ”œÃ­logos
=========================== */
async function cargarCatalogos() {
  const { data: locs } = await supabase.from("locales").select("id, codigo, nombre").order("codigo", { ascending: true });
  locales = locs || [];

  const { data: tb } = await supabase.from("turnos_base").select("id, codigo, hora_inicio, hora_fin");
  turnosBase = tb || [];

  const { data: puestos } = await supabase.from("puestos_servicio").select("id, nombre, local_id");
  puestosPorLocal = puestos || [];

  const { data: reglas } = await supabase
    .from("reglas_horario_puesto")
    .select("id, puesto_id, dia_semana, turno_base_id, horas_programadas, requiere_sustento_anticipada");
  reglasHorario = reglas || [];

  const { data: dots } = await supabase.from("dotaciones_turno").select("puesto_id, turno_base_id, cantidad_agentes");
  dotaciones = dots || [];
}

/* ===========================
   UI: tarjetas locales
=========================== */
async function renderLocales() {
  localesGrid.innerHTML = "";
  const vigente = turnoVigente();

  for (const loc of locales) {
    const activos = await contarActivosLocal(loc.codigo, vigente);
    const card = document.createElement("div");
    card.className = "local-card";
    card.innerHTML = `
      <div class="local-head">
        <p class="local-title">${loc.codigo}</p>
        <p class="local-subtitle">${loc.nombre}</p>
      </div>
      <div class="local-meta">
        <span class="badge success">
          <span class="badge-label">Activos</span>
          <span class="badge-value">${activos}</span>
        </span>
        <span class="badge info">
          <span class="badge-label">Turnos</span>
          <span class="badge-value">2</span>
        </span>
      </div>
    `;
    card.addEventListener("click", () => {
      localSeleccionado = loc;
      abrirModalTurno(loc);
    });
    localesGrid.appendChild(card);
  }
}

/** Conteo con union de UI + fallback (evita perder tardanzas) */
/** Conteo de agentes activos del turno actual */
async function fetchActivosHoy(localCodigo, turnoCodigo, key, { select = "*", order = true } = {}) {
  const registrosMap = new Map();

  if (!localCodigo || !turnoCodigo || !key) {
    return [];
  }

  try {
    const { data, error } = await supabase
      .from("asistencias_dashboard_ui")
      .select(select)
      .eq("local", localCodigo)
      .eq("estado", "Activado")
      .eq("turno_codigo_ui", key.codigo)
      .eq("turno_fecha_ui", key.fecha);

    if (error) throw error;

    (data || []).forEach((registro) => {
      if (registro?.id !== undefined && registro?.id !== null) {
        registrosMap.set(registro.id, registro);
      }
    });
  } catch (e) {
    console.warn("No se pudo cargar datos desde asistencias_dashboard_ui:", e);
  }

  try {
    let query = supabase
      .from("asistencias_dashboard_hoy")
      .select(select)
      .eq("local", localCodigo)
      .eq("estado", "Activado");

    if (turnoCodigo === "DIA") {
      query = query
        .eq("fecha", key.fecha)
        .gte("hora_entrada", "06:45:00")
        .lt("hora_entrada", "19:00:00");
    } else {
      const fechaSiguiente = addDaysISO(key.fecha, 1);
      query = query.or(
        `and(fecha.eq.${key.fecha},hora_entrada.gte.18:45:00),and(fecha.eq.${fechaSiguiente},hora_entrada.lt.07:00:00)`
      );
    }

    if (order) {
      query = query.order("hora_entrada", { ascending: true, nullsFirst: false });
    }

    const { data, error } = await query;
    if (error) throw error;

    (data || []).forEach((registro) => {
      if (registro?.id !== undefined && registro?.id !== null) {
        const previo = registrosMap.get(registro.id) || {};
        registrosMap.set(registro.id, { ...previo, ...registro });
      }
    });
  } catch (e2) {
    console.warn("Fallback al leer asistencias_dashboard_hoy falló:", e2);
  }

  const registros = Array.from(registrosMap.values());
  if (order) {
    registros.sort((a, b) => {
      const ha = String(a.hora_entrada || "");
      const hb = String(b.hora_entrada || "");
      if (ha !== hb) return ha.localeCompare(hb);
      return String(a.agente || "").localeCompare(String(b.agente || ""));
    });
  }

  return registros;
}

async function contarActivosLocal(localCodigo, key) {
  try {
    const registros = await fetchActivosHoy(localCodigo, key.codigo, key, { select: "id", order: false });
    console.debug(`[dashboard-adm] Conteo activos ${localCodigo} turno ${key.codigo} (${key.fecha}): ${registros.length}`);
    return registros.length;
  } catch (err) {
    console.warn("No se pudo contar agentes activos en dashboard-adm:", err);
    return 0;
  }
}

// DIAGNOSTICO TEMPORAL - BORRAR
async function verificarAgentesActivosUI(loc, turnoCodigo) {
  try {
    let activosDB = [];
    if (loc && loc.codigo) {
      const key = turnoElegidoKey(turnoCodigo || "DIA");
      activosDB =
        (await fetchActivosHoy(loc.codigo, turnoCodigo || key.codigo, key, {
          select: "id, agente, hora_entrada, hora_salida, local",
          order: false,
        })) || [];
    } else {
      const { data, error } = await supabase
        .from("asistencias_dashboard_hoy")
        .select("id, agente, hora_entrada, hora_salida, local")
        .is("hora_salida", null);
      if (error) {
        console.error("DIAG: error consulta DB", error);
        return;
      }
      activosDB = Array.isArray(data) ? data : [];
    }

    const cards = Array.from(document.querySelectorAll(".agente-card"));
    const uiIds = cards
      .map((card) => card.dataset.asistenciaId || card.dataset.agenteNombre)
      .filter(Boolean)
      .map(String);

    const faltantesEnUI = activosDB.filter((registro) => {
      const idKey =
        registro && registro.id !== undefined && registro.id !== null
          ? String(registro.id)
          : null;
      const agenteKey =
        registro && registro.agente ? String(registro.agente) : null;
      return (
        !uiIds.includes(idKey || "") &&
        !uiIds.includes(agenteKey || "")
      );
    });

    if (faltantesEnUI.length) {
      console.warn(
        "DIAG: Agentes activos NO renderizados en UI:",
        faltantesEnUI
      );
    } else {
      console.info(
        "DIAG: UI muestra todos los agentes activos (segÃºn DB). Total:",
        activosDB.length
      );
    }
  } catch (e) {
    console.error("DIAG: fallo en verificaciÃ³n UI", e);
  }
}

/* ===========================
   Modal de turno
=========================== */
function abrirModalTurno(loc) {
  turnoModalLocal.textContent = `Local: ${loc.codigo} - ${loc.nombre}`;
  turnoModal.classList.remove("hidden");
}
function cerrarModalTurno() {
  turnoModal.classList.add("hidden");
}
btnTurnoDia.addEventListener("click", async () => {
  turnoSeleccionado = "DIA";
  await mostrarAgentesLocalTurno(localSeleccionado, turnoSeleccionado);
  cerrarModalTurno();
});
btnTurnoNoche.addEventListener("click", async () => {
  turnoSeleccionado = "NOCHE";
  await mostrarAgentesLocalTurno(localSeleccionado, turnoSeleccionado);
  cerrarModalTurno();
});
turnoModalClose.addEventListener("click", cerrarModalTurno);

/* ===========================
   Agentes por local/turno (vista asistencias_dashboard_hoy)
=========================== */
async function mostrarAgentesLocalTurno(loc, turnoCodigo) {
  if (!loc) return;
  const key = turnoElegidoKey(turnoCodigo);

  let agentesActivos = [];
  try {
    agentesActivos = await fetchActivosHoy(loc.codigo, turnoCodigo, key);
  } catch (err) {
    console.error("Error cargando agentes activos desde la vista asistencias_dashboard_hoy:", err);
    agentesGrid.innerHTML = `<div class="empty">No se pudieron cargar los agentes activos</div>`;
    return;
  }

  console.debug(
    `[dashboard-adm] Agentes activos ${loc.codigo} turno ${turnoCodigo}:`,
    agentesActivos.length,
    agentesActivos
  );

  agentesActivos = agentesActivos.sort((a, b) => {
    const ha = String(a.hora_entrada || "");
    const hb = String(b.hora_entrada || "");
    if (ha !== hb) return ha.localeCompare(hb);
    return String(a.agente || "").localeCompare(String(b.agente || ""));
  });
  /** ===============================
   * Câ”œÃ­lculo "Faltan" por PUESTO
   * =============================== */
  const activosPorPuesto = new Map();
  for (const a of agentesActivos) {
    const keyP = a.puesto || "-";
    activosPorPuesto.set(keyP, (activosPorPuesto.get(keyP) || 0) + 1);
  }

  const puestosDeEsteLocal = puestosPorLocal.filter((p) => p.local_id === loc.id).map((p) => p.nombre);
  let faltanTotal = 0;
  for (const pNombre of puestosDeEsteLocal) {
    const dot = dotacionDePuesto(loc.codigo, pNombre, turnoCodigo);
    if (dot <= 0) continue;
    const activosPuesto = activosPorPuesto.get(pNombre) || 0;
    const faltanPuesto = Math.max(0, dot - activosPuesto);
    faltanTotal += faltanPuesto;
  }

  agentesSection.classList.remove("hidden");
  agentesTitulo.textContent = `Agentes en ${loc.codigo} - Turno ${labelTurno(turnoCodigo)}`;
  badgeFaltan.textContent = `Faltan ${faltanTotal}`;

  agentesGrid.innerHTML = "";
  if (agentesActivos.length === 0) {
    agentesGrid.innerHTML = `<div class="empty">No hay agentes activos en este turno</div>`;
    ensureLiveTicker();
    return;
  }

  for (const a of agentesActivos) {
    const horasFijas = getHorasFijas(loc.codigo, a.puesto, turnoCodigo);
    const horasStr = horasFijas ? `${Number(horasFijas)}h` : "-";
    const puntual = !esTardanzaPolitica(a.hora_entrada);
    const pillPuntual = puntual ? `<span class="pill green">Puntual</span>` : `<span class="pill red">Tardanza</span>`;

    const foto = a.foto_url && a.foto_url.trim().length > 0 ? a.foto_url : null;
    const ini = initials(a.agente);

    const fechaBase = a.turno_fecha_ui || a.fecha || hoyISO();
    const horaBase = (a.hora_entrada || "").slice(0, 5);
    const startMs = computeStartEpochLima(fechaBase, horaBase);
    const initHHMM = startMs != null ? msToHHMM(nowLima().getTime() - startMs) : "00:00";

    const card = document.createElement("div");
    card.className = "agente-card";
    // DIAGNOSTICO TEMPORAL - BORRAR
    if (a?.id !== undefined && a?.id !== null) {
      card.dataset.asistenciaId = String(a.id);
    }
    if (a?.agente) {
      card.dataset.agenteNombre = String(a.agente);
    }
    card.innerHTML = `
      <div class="agent-photo" data-foto="${foto || ""}" title="Ver foto">
        ${foto
        ? `<img src="${foto}" alt="${a.agente}" />`
        : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-weight:800;color:#475569;background:#e2e8f0;border-radius:12px;">${ini}</div>`
      }
      </div>
      <div class="agent-info">
        <h3 class="agent-name">${a.agente || "Desconocido"}</h3>
        <div class="agent-role">${a.puesto || "-"}</div>
        <div class="agent-meta">
          <span class="pill blue">Horas fijas: ${horasStr}</span>
          <span class="pill">Entrada: ${a.hora_entrada?.slice(0, 5) || "-"}</span>
          ${pillPuntual}
          <span class="pill worked-time" data-live="1" data-start-ms="${startMs ?? ""}">Trabajadas: ${initHHMM} h</span>
        </div>
      </div>
    `;

    const ph = card.querySelector(".agent-photo");
    ph.addEventListener("click", () => {
      const url = ph.getAttribute("data-foto");
      if (url) {
        lightboxImg.src = url;
        lightbox.classList.remove("hidden");
      }
    });

    agentesGrid.appendChild(card);
  }

  ensureLiveTicker();
  await verificarAgentesActivosUI(loc, turnoCodigo);
}

/* ===========================
   Live "Trabajadas" ticker (HH:MM)
=========================== */
function updateLiveWorkedTimes() {
  const now = nowLima().getTime();
  const nodes = agentesGrid.querySelectorAll('.worked-time[data-live="1"]');
  nodes.forEach((node) => {
    const start = Number(node.getAttribute("data-start-ms"));
    if (!Number.isFinite(start)) {
      node.textContent = `Trabajadas: 00:00 h`;
      return;
    }
    let diff = now - start;
    if (diff < 0 && diff > -26 * 3600 * 1000) diff += 24 * 3600 * 1000;
    node.textContent = `Trabajadas: ${msToHHMM(diff)} h`;
  });
}
function ensureLiveTicker() {
  updateLiveWorkedTimes();
  if (liveTickerId !== null) return;
  const now = nowLima();
  const msToNextMinute = (60 - now.getSeconds()) * 1000 - now.getMilliseconds();
  setTimeout(() => {
    updateLiveWorkedTimes();
    liveTickerId = setInterval(updateLiveWorkedTimes, 60 * 1000);
  }, Math.max(0, msToNextMinute));
}

/* ===========================
   Lightbox
=========================== */
lightboxClose.addEventListener("click", () => lightbox.classList.add("hidden"));
lightbox.addEventListener("click", (e) => {
  if (e.target === lightbox) lightbox.classList.add("hidden");
});

/* ===========================
   Init
=========================== */
document.addEventListener("DOMContentLoaded", async () => {
  try {
    await cargarCatalogos();
    await renderLocales();
    await verificarAgentesActivosUI();

    supabase
      .channel("asistencias-cambios-dashboard")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "asistencias" },
        async () => {
          await renderLocales();
          if (localSeleccionado && turnoSeleccionado) {
            await mostrarAgentesLocalTurno(localSeleccionado, turnoSeleccionado);
            await verificarAgentesActivosUI(localSeleccionado, turnoSeleccionado);
          } else {
            await verificarAgentesActivosUI();
          }
        }
      )
      .subscribe();
  } catch (err) {
    console.error("Error inicializando Panel de Activos:", err);
    localesGrid.innerHTML = `<div class="empty">Error cargando locales</div>`;
  }
});



