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
function hoyISO() {
  const d = new Date(
    new Date().toLocaleString("en-US", { timeZone: "America/Lima" })
  );
  return d.toISOString().split("T")[0];
}
function nowLima() {
  return new Date(
    new Date().toLocaleString("en-US", { timeZone: "America/Lima" })
  );
}
function dowPE() {
  // 0=Dom, 1=Lu ... 6=Sa
  const d = nowLima();
  return d.getDay();
}
function labelTurno(codigo) {
  return codigo === "NOCHE" ? "Noche" : "Mañana";
}

/* === NUEVO: util de comparación HH:MM:SS === */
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

/* Turno por hora de entrada con ventana -15min (06:45 / 18:45) */
function turnoFromHora(hora) {
  const H = hhmmss(hora);
  if (cmp(H, "06:45:00") >= 0 && cmp(H, "19:00:00") < 0) return "DIA";
  if (cmp(H, "18:45:00") >= 0 || cmp(H, "07:00:00") < 0) return "NOCHE";
  return null;
}

/* Reglas de puntualidad nuevas:
   - AM: puede marcar desde 06:45; tardanza desde 07:00:01
   - PM: puede marcar desde 18:45; tardanza desde 19:00:01
*/
function esTardanzaPolitica(horaEntrada) {
  const H = hhmmss(horaEntrada);
  const turno = turnoFromHora(H);
  if (turno === "DIA") {
    return cmp(H, "07:00:00") > 0; // 07:00:01 en adelante
  }
  if (turno === "NOCHE") {
    return cmp(H, "19:00:00") > 0 || cmp(H, "07:00:00") < 0; // >19:00:00 o madrugada
  }
  return false;
}

function dentroTurno(horaEntrada, turno) {
  if (!horaEntrada) return false;
  const H = hhmmss(horaEntrada);
  if (turno === "DIA") return cmp(H, "06:45:00") >= 0 && cmp(H, "19:00:00") < 0;
  if (turno === "NOCHE")
    return cmp(H, "18:45:00") >= 0 || cmp(H, "07:00:00") < 0;
  return false;
}
function getHorasFijas(localCodigo, puestoNombre, turnoCodigo) {
  const local = locales.find((l) => l.codigo === localCodigo);
  if (!local) return null;
  const puesto = puestosPorLocal.find(
    (p) => p.local_id === local.id && p.nombre === puestoNombre
  );
  if (!puesto) return null;

  const tb = turnosBase.find((t) => t.codigo === turnoCodigo);
  if (!tb) return null;

  const dia = dowPE();

  const regla = reglasHorario.find(
    (r) =>
      r.puesto_id === puesto.id &&
      r.turno_base_id === tb.id &&
      r.dia_semana === dia
  );
  return regla ? regla.horas_programadas : null;
}

/** Dotación por PUESTO+TURNO */
function dotacionDePuesto(localCodigo, puestoNombre, turnoCodigo) {
  const local = locales.find((l) => l.codigo === localCodigo);
  if (!local) return 0;

  const puesto = puestosPorLocal.find(
    (p) => p.local_id === local.id && p.nombre === puestoNombre
  );
  if (!puesto) return 0;

  const tb = turnosBase.find((t) => t.codigo === turnoCodigo);
  if (!tb) return 0;

  const d = dotaciones.find(
    (x) => x.puesto_id === puesto.id && x.turno_base_id === tb.id
  );
  return Number(d?.cantidad_agentes || 0);
}

function initials(nombre = "") {
  const parts = nombre.trim().split(/\s+/);
  const ini = parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("");
  return ini || "A";
}

/* ===== Tiempo “Trabajadas” (robusto a vista/TZ) ===== */
function toMillisLima(fechaISO_YYYYMMDD, hora_HHMMSS_or_HHMM) {
  if (!fechaISO_YYYYMMDD || !hora_HHMMSS_or_HHMM) return null;
  const hhmmss0 =
    hora_HHMMSS_or_HHMM.length === 5
      ? `${hora_HHMMSS_or_HHMM}:00`
      : hora_HHMMSS_or_HHMM;
  // Lima (sin DST), offset fijo -05:00
  const iso = `${fechaISO_YYYYMMDD}T${hhmmss0}-05:00`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}
/** Si la vista entrega fecha+hora en “futuro” pero <26h, asumimos que es el día anterior */
function computeStartEpochLima(fecha, horaEntrada) {
  const start0 = toMillisLima(fecha, horaEntrada);
  if (start0 == null) return null;
  const now = nowLima().getTime();
  const diff = now - start0;
  if (diff < 0 && diff > -26 * 3600 * 1000) {
    return start0 - 24 * 3600 * 1000;
  }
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
   Carga de catálogos
=========================== */
async function cargarCatalogos() {
  // Locales
  {
    const { data, error } = await supabase
      .from("locales")
      .select("id, codigo, nombre")
      .order("codigo", { ascending: true });
    if (error) throw error;
    locales = data || [];
  }
  // Turnos base
  {
    const { data, error } = await supabase
      .from("turnos_base")
      .select("id, codigo, hora_inicio, hora_fin");
    if (error) throw error;
    turnosBase = data || [];
  }
  // Puestos por local
  {
    const { data, error } = await supabase
      .from("puestos_servicio")
      .select("id, nombre, local_id");
    if (error) throw error;
    puestosPorLocal = data || [];
  }
  // Reglas horario
  {
    const { data, error } = await supabase
      .from("reglas_horario_puesto")
      .select(
        "id, puesto_id, dia_semana, turno_base_id, horas_programadas, requiere_sustento_anticipada"
      );
    if (error) throw error;
    reglasHorario = data || [];
  }
  // Dotaciones (usar cantidad_agentes)
  {
    const { data, error } = await supabase
      .from("dotaciones_turno")
      .select("puesto_id, turno_base_id, cantidad_agentes");
    if (error) throw error;
    dotaciones = data || [];
  }
}

/* ===========================
   UI: tarjetas locales
=========================== */
async function renderLocales() {
  localesGrid.innerHTML = "";

  for (const loc of locales) {
    const activos = await contarActivosLocal(loc.codigo);
    const card = document.createElement("div");
    card.className = "local-card";
    card.innerHTML = `
      <div class="local-title">${loc.codigo}</div>
      <div class="local-subtitle">${loc.nombre}</div>
      <div class="local-meta" style="display:flex;align-items:center;justify-content:space-between;margin-top:.5rem;">
        <span class="badge success">Activos: ${activos}</span>
        <span class="badge info">Turnos: 2</span>
      </div>
    `;
    card.addEventListener("click", () => {
      localSeleccionado = loc;
      abrirModalTurno(loc);
    });
    localesGrid.appendChild(card);
  }
}
async function contarActivosLocal(localCodigo) {
  const { count, error } = await supabase
    .from("asistencias_dashboard_hoy")
    .select("*", { count: "exact", head: true })
    .eq("local", localCodigo)
    .eq("estado", "Activado");

  if (error) {
    console.warn("No se pudo contar activos:", error);
    return 0;
  }
  return count || 0;
}

/* ===========================
   Modal de turno
=========================== */
function abrirModalTurno(loc) {
  turnoModalLocal.textContent = `Local: ${loc.codigo} — ${loc.nombre}`;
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
   Agentes por local/turno
=========================== */
async function mostrarAgentesLocalTurno(loc, turnoCodigo) {
  if (!loc) return;

  // Base query desde vista, filtrando por local
  let query = supabase
    .from("asistencias_dashboard_hoy")
    .select("*")
    .eq("local", loc.codigo);

  // ⚠️ Filtro por turno con ventana de -15 minutos
  if (turnoCodigo === "DIA") {
    query = query
      .gte("hora_entrada", "06:45:00")
      .lt("hora_entrada", "19:00:00");
  } else {
    // NOCHE: hora_entrada >= 18:45:00 OR < 07:00:00
    query = query.or("hora_entrada.gte.18:45:00,hora_entrada.lt.07:00:00");
  }

  const { data: agentes, error } = await query.order("hora_entrada", {
    ascending: true,
  });

  if (error) {
    console.error("Error cargando agentes del local/turno:", error);
    agentesSection.classList.remove("hidden");
    agentesTitulo.textContent = `${loc.codigo} — Turno ${labelTurno(
      turnoCodigo
    )}`;
    agentesGrid.innerHTML = `<div class="empty">Error cargando agentes</div>`;
    badgeFaltan.textContent = `Faltan 0`;
    return;
  }

  // SOLO ACTIVOS del turno elegido
  const agentesActivos = (agentes || []).filter(
    (a) => a.estado === "Activado" && dentroTurno(a.hora_entrada, turnoCodigo)
  );

  /** ===============================
   * Cálculo "Faltan" por PUESTO
   * =============================== */
  // Conteo de activos por puesto (del local y turno)
  const activosPorPuesto = new Map(); // puestoNombre -> count
  for (const a of agentesActivos) {
    const key = a.puesto || "-";
    activosPorPuesto.set(key, (activosPorPuesto.get(key) || 0) + 1);
  }

  // Para todos los puestos del local, comparar contra dotación del turno
  const puestosDeEsteLocal = puestosPorLocal
    .filter((p) => p.local_id === loc.id)
    .map((p) => p.nombre);

  let faltanTotal = 0;
  for (const pNombre of puestosDeEsteLocal) {
    const dot = dotacionDePuesto(loc.codigo, pNombre, turnoCodigo); // dotación por puesto+turno
    if (dot <= 0) continue; // si no hay dotación definida, no suma
    const activosPuesto = activosPorPuesto.get(pNombre) || 0;
    const faltanPuesto = Math.max(0, dot - activosPuesto);
    faltanTotal += faltanPuesto;
  }

  // UI header
  agentesSection.classList.remove("hidden");
  agentesTitulo.textContent = `Agentes en ${loc.codigo} — Turno ${labelTurno(
    turnoCodigo
  )}`;
  badgeFaltan.textContent = `Faltan ${faltanTotal}`;

  // Render cards (solo activos)
  agentesGrid.innerHTML = "";
  if (agentesActivos.length === 0) {
    agentesGrid.innerHTML = `<div class="empty">No hay agentes activos en este turno</div>`;
    ensureLiveTicker(); // mantiene el ticker “inofensivo”
    return;
  }

  for (const a of agentesActivos) {
    const horasFijas = getHorasFijas(loc.codigo, a.puesto, turnoCodigo);
    const horasStr = horasFijas ? `${Number(horasFijas)}h` : "—";

    // ⚠️ Ignoramos a.observacion y recalculamos con la nueva regla:
    const puntual = !esTardanzaPolitica(a.hora_entrada);
    const pillPuntual = puntual
      ? `<span class="pill green">Puntual</span>`
      : `<span class="pill red">Tardanza</span>`;

    const foto = a.foto_url && a.foto_url.trim().length > 0 ? a.foto_url : null;
    const ini = initials(a.agente);

    // Fecha preferente: usa fecha_ingreso si tu vista la expone, sino fecha
    const fechaBase = a.fecha_ingreso || a.fecha || hoyISO();
    const horaBase = (a.hora_entrada || "").slice(0, 5);
    const startMs = computeStartEpochLima(fechaBase, horaBase);
    const initHHMM =
      startMs != null ? msToHHMM(nowLima().getTime() - startMs) : "00:00";

    const card = document.createElement("div");
    card.className = "agente-card";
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
          <span class="pill">Entrada: ${a.hora_entrada?.slice(0, 5) || "-"
      }</span>
          ${pillPuntual}
          <span class="pill worked-time"
                data-live="1"
                data-start-ms="${startMs ?? ""
      }">Trabajadas: ${initHHMM} h</span>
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

  // Activar/asegurar el ticker en vivo (actualiza cada minuto)
  ensureLiveTicker();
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
    // Ajuste por posible “futuro” <26h (vista corrida)
    if (diff < 0 && diff > -26 * 3600 * 1000) diff += 24 * 3600 * 1000;
    node.textContent = `Trabajadas: ${msToHHMM(diff)} h`;
  });
}
function ensureLiveTicker() {
  // Refresca ahora
  updateLiveWorkedTimes();

  // Si ya existe el intervalo, no creamos otro
  if (liveTickerId !== null) return;

  // Alinear inicio al próximo minuto exacto para que el ticking sea "limpio"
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

    // Suscripción en vivo para refrescar el tablero
    supabase
      .channel("asistencias-cambios-dashboard")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "asistencias" },
        async () => {
          await renderLocales();
          if (localSeleccionado && turnoSeleccionado) {
            await mostrarAgentesLocalTurno(
              localSeleccionado,
              turnoSeleccionado
            );
          }
        }
      )
      .subscribe();
  } catch (err) {
    console.error("Error inicializando Panel de Activos:", err);
    localesGrid.innerHTML = `<div class="empty">Error cargando locales</div>`;
  }
});
