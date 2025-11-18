// AGENTES.JS
import { supabase } from "../../config.js";

/* ===========================
   Estado y refs UI
=========================== */
let registrosCache = [];
let liveTimer = null;
let autoRefresher = null;
let modoVista = "DIA"; // "DIA" = Asistencia del dia, "PEND" = Marcacion de Salida PENDIENTE
let asistenciaIdAConfirmar = null;

const tituloVista = document.getElementById("tituloVista");
const btnToggleVista = document.getElementById("btnToggleVista");
const toggleTexto = document.getElementById("toggleTexto");
const toggleContador = document.getElementById("toggleContador");

const HORARIO_SEGUNDOS = Object.freeze({
  DAY_OPEN: 6 * 3600 + 45 * 60,
  DAY_CUT: 7 * 3600,
  NIGHT_OPEN: 18 * 3600 + 45 * 60,
  NIGHT_CUT: 19 * 3600,
});

/* ===========================
   Helpers de tiempo (Lima)
=========================== */
const LIMA_DATETIME_FORMATTER = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  hour12: false,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const LIMA_DATE_FORMATTER = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function partsToRecord(parts) {
  return parts.reduce((acc, part) => {
    if (part.type !== "literal") acc[part.type] = part.value;
    return acc;
  }, {});
}

function dateFromLimaParts(partsRecord) {
  const year = partsRecord.year ?? "1970";
  const month = partsRecord.month ?? "01";
  const day = partsRecord.day ?? "01";
  const hour = partsRecord.hour ?? "00";
  const minute = partsRecord.minute ?? "00";
  const second = partsRecord.second ?? "00";
  return new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}-05:00`);
}

function fechaHoraLima(fechaISO, horaHHMM) {
  if (!fechaISO) return null;
  const hhmmss =
    !horaHHMM || horaHHMM.length === 0
      ? "00:00:00"
      : horaHHMM.length === 5
      ? `${horaHHMM}:00`
      : horaHHMM;
  return new Date(`${fechaISO}T${hhmmss}-05:00`);
}
function isoFechaLima(date) {
  const parts = partsToRecord(LIMA_DATE_FORMATTER.formatToParts(date));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function fechaBaseParaRegistro(nowLima, horaHHMM) {
  const hhmm = recortarHora(horaHHMM);
  if (hhmm.length < 5) return isoFechaLima(nowLima);
  const segundos = hhmmToSeconds(hhmm);
  const esTurnoNoche =
    segundos >= HORARIO_SEGUNDOS.NIGHT_OPEN ||
    segundos < HORARIO_SEGUNDOS.DAY_OPEN;
  const base = new Date(nowLima.getTime());
  if (esTurnoNoche && segundos < HORARIO_SEGUNDOS.DAY_OPEN) {
    base.setDate(base.getDate() - 1);
  }
  return isoFechaLima(base);
}

function getNowLima() {
  const parts = partsToRecord(LIMA_DATETIME_FORMATTER.formatToParts(new Date()));
  return dateFromLimaParts(parts);
}

function fechaHoraRealLima(fechaISO, horaHHMM, createdAt) {
  const base = fechaHoraLima(fechaISO, horaHHMM);
  if (!base) return null;

  const hhmm = recortarHora(horaHHMM);
  if (hhmm.length < 5) return base;

  const segundos = hhmmToSeconds(hhmm);
  const esTurnoNoche =
    segundos >= HORARIO_SEGUNDOS.NIGHT_OPEN ||
    segundos < HORARIO_SEGUNDOS.DAY_OPEN;
  if (esTurnoNoche && segundos < HORARIO_SEGUNDOS.DAY_OPEN) {
    if (createdAt) {
      const parts = partsToRecord(
        LIMA_DATETIME_FORMATTER.formatToParts(new Date(createdAt))
      );
      return dateFromLimaParts(parts);
    }
    const adjusted = new Date(base.getTime());
    adjusted.setDate(adjusted.getDate() + 1);
    return adjusted;
  }
  return base;
}

// Construye epoch desde fecha (YYYY-MM-DD) y hora (HH:MM[:SS]) en Lima
function toMillisLima(fechaISO_YYYYMMDD, hora_HHMMSS) {
  if (!fechaISO_YYYYMMDD || !hora_HHMMSS) return null;
  const horaNorm = hora_HHMMSS.length === 5 ? `${hora_HHMMSS}:00` : hora_HHMMSS;
  const s = `${fechaISO_YYYYMMDD}T${horaNorm}-05:00`;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

function msToHMS(msTotal) {
  if (msTotal < 0) msTotal = 0;
  const totalSeconds = Math.floor(msTotal / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

// Para filas desactivadas: 12.75h -> "12:45:00"
function horasDecimalesToHMS(horasDec) {
  const num = Number(horasDec);
  if (!Number.isFinite(num) || num < 0) return "00:00:00";
  const totalSeconds = Math.round(num * 3600);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function recortarHora(val) {
  if (!val) return "-";
  const s = String(val);
  return s.length >= 5 ? s.slice(0, 5) : s;
}

function safe(v) {
  return v === null || v === undefined ? "" : String(v);
}

/** Si fecha+hora dan futuro pero <26h (por TZ o vista), retrocedemos 24h */
function computeStartEpochLima(r) {
  const fecha = r.fecha_ingreso || r.fecha;
  const hora = r.hora_entrada || r.hora_ingreso;
  if (!fecha || !hora) return null;

  const dt = fechaHoraRealLima(fecha, hora, r.created_at);
  if (!dt) return null;
  const start0 = dt.getTime();

  const now = getNowLima().getTime();
  const diff = now - start0;
  if (diff < 0 && diff > -26 * 3600 * 1000) {
    return start0 - 24 * 3600 * 1000;
  }
  return start0;
}

/* ===========================
   Reglas nuevas PUNTUAL/TARDE (para Observaci    n)
=========================== */
function hhmmss(s) {
  if (!s) return "00:00:00";
  const t = String(s);
  return t.length === 5 ? `${t}:00` : t;
}
function hhmmToSeconds(hora) {
  const [h, m, s] = hhmmss(hora).split(":").map((v) => Number(v) || 0);
  return h * 3600 + m * 60 + s;
}
function cmp(a, b) {
  const A = hhmmss(a);
  const B = hhmmss(b);
  if (A === B) return 0;
  return A < B ? -1 : 1;
}
/**              Corregido: evaluar NOCHE primero (cubre 18:45        18:59 y 00:00        06:59) */
function turnoFromHora(hora) {
  const H = hhmmss(hora);
  if (cmp(H, "18:45:00") >= 0 || cmp(H, "07:00:00") < 0) return "NOCHE";
  if (cmp(H, "06:45:00") >= 0 && cmp(H, "19:00:00") < 0) return "DIA";
  return null;
}
function esTardanzaPolitica(horaEntrada) {
  const H = hhmmss(horaEntrada);
  const turno = turnoFromHora(H);
  if (turno === "DIA") return cmp(H, "07:00:00") > 0;
  if (turno === "NOCHE") return cmp(H, "19:00:00") > 0 || cmp(H, "07:00:00") < 0;
  return false;
}

/* ===========================
   Carga "Asistencia del dia" (vista)
=========================== */
async function cargarAsistenciaDia({ agente = "", local = "", estado = "" } = {}) {
  const { data, error } = await supabase
    .from("asistencias_dashboard_hoy")
    .select("*")
    .order("hora_entrada", { ascending: true, nullsFirst: false })
    .order("local", { ascending: true });

  if (error) throw error;

  let registros = Array.isArray(data) ? data : [];

  // Filtros front
  if (agente) {
    const q = agente.trim().toLowerCase();
    registros = registros.filter((r) =>
      (r.agente || "").toLowerCase().includes(q)
    );
  }
  if (local) registros = registros.filter((r) => r.local === local);
  if (estado) registros = registros.filter((r) => r.estado === estado);

  // Orden consistente
  registros.sort((a, b) => {
    const fa = String(a.fecha), fb = String(b.fecha);
    if (fa !== fb) return fa.localeCompare(fb);
    const ha = String(a.hora_entrada), hb = String(b.hora_entrada);
    if (ha !== hb) return ha.localeCompare(hb);
    return String(a.local).localeCompare(String(b.local));
  });

  return registros;
}

/* ===========================
   Carga "PENDIENTEs por marcar salida" (tabla base)
=========================== */
async function cargarPENDIENTEsSalida({ agente = "", local = "" } = {}) {
  // Traemos desde la tabla asistencias + join de usuario/empresa v  a subselects
  let query = supabase
    .from("asistencias")
    .select(`
      id, fecha_ingreso, hora_ingreso, hora_salida, local, puesto, estado_ingreso,
      usuarios:usuarios!asistencias_usuario_id_fkey (nombre, dni, empresa_id),
      usuarios_empresas:usuarios!asistencias_usuario_id_fkey (empresa_id),
      empresas:usuarios!asistencias_usuario_id_fkey (empresa_id, empresas (id, nombre))
    `)
    .is("hora_salida", null);

  if (local) query = query.eq("local", local);

  const { data, error } = await query.order("fecha_ingreso", { ascending: true }).order("hora_ingreso", { ascending: true });
  if (error) throw error;

  // Normalizamos para la tabla
  const registros = (data || []).map((a) => {
    const u = a.usuarios || {};
    const empresaNombre =
      (a.empresas && a.empresas.empresas && a.empresas.empresas.nombre) ||
      "Sin empresa asignada";

    return {
      // columnas usadas en renderTabla (compatibles con vista)
      id: a.id,
      fecha: a.fecha_ingreso,
      agente: u.nombre || "Desconocido",
      empresa: empresaNombre,
      local: a.local,
      puesto: a.puesto,
      cctv_turno: "", // no tenemos operador aqu  
      hora_entrada: a.hora_ingreso,
      hora_salida: a.hora_salida,
      horas_trabajadas: null, // calcularemos en vivo
      estado: "Activado", // para PENDIENTEs lo trataremos como activados
      observacion: "Jornada Completa",
      // auxiliares para horas en vivo:
      fecha_ingreso: a.fecha_ingreso,
      hora_ingreso: a.hora_ingreso
    };
  });

  // Filtro por agente (nombre o DNI)
  if (agente) {
    const txt = agente.toLowerCase();
    return registros.filter(
      (r) =>
        (r.agente || "").toLowerCase().includes(txt) ||
        (r.dni || "").includes(agente)
    );
  }

  return registros;
}

/* ===========================
   Render y ticker en vivo
=========================== */
function renderTabla(registros) {
  const tbody = document.querySelector("#tablaAgentes tbody");
  const theadRow = document.getElementById("theadRow");
  tbody.innerHTML = "";

  // Encabezados din    micos (solo cambiamos el     ltimo)
  if (modoVista === "PEND") {
    // Cambiar texto de subt  tulo y cabecera
    tituloVista.textContent = "Registro de Agentes - Marcacion de salida pendiente";
    theadRow.innerHTML = `
      <th>Nro</th>
      <th>Fecha</th>
      <th>Agente</th>
      <th>Empresa</th>
      <th>Local</th>
      <th>Puesto Servicio</th>
      <th>CCTV Turno</th>
      <th>Hora Entrada</th>
      <th>Hora Salida</th>
      <th>Horas Trabajadas</th>
      <th>Estado</th>
      <th>Corregir</th>
    `;
  } else {
    tituloVista.textContent = "Registro de Agentes - Asistencia del dia";
    theadRow.innerHTML = `
      <th>Nro</th>
      <th>Fecha</th>
      <th>Agente</th>
      <th>Empresa</th>
      <th>Local</th>
      <th>Puesto Servicio</th>
      <th>CCTV Turno</th>
      <th>Hora Entrada</th>
      <th>Hora Salida</th>
      <th>Horas Trabajadas</th>
      <th>Estado</th>
      <th>Observaci    n</th>
    `;
  }

  // corta timers previos para no duplicar
  if (liveTimer) {
    clearInterval(liveTimer);
    liveTimer = null;
  }

  if (!registros || registros.length === 0) {
    tbody.innerHTML = `<tr><td colspan="12">No hay registros para mostrar</td></tr>`;
    return;
  }

  registros.forEach((r, idx) => {
    const empresa = r.empresa ?? r.empresa_nombre ?? "Sin empresa asignada";
    const clsEstado =
      r.estado === "Activado"
        ? "badge badge-estado-activo"
        : "badge badge-estado-desactivado";

    // Observaci    n: recalculamos puntualidad con la regla nueva
    const obsTxt = modoVista === "PEND"
      ? "Jornada Completa"
      : (esTardanzaPolitica(r.hora_entrada) ? "Tardanza" : "Puntual");
    const clsObs =
      obsTxt === "Tardanza" ? "badge badge-tardanza" : "badge badge-puntual";

    const tr = document.createElement("tr");

    // Horas trabajadas
    let horasTdHTML = "";
    if (r.estado === "Activado") {
      const startMs = computeStartEpochLima(r);
      if (startMs != null) {
        horasTdHTML = `<span class="tiempo-trabajado" data-inicio-ms="${startMs}">00:00:00</span>`;
      } else {
        horasTdHTML = "00:00:00";
      }
    } else {
      horasTdHTML = horasDecimalesToHMS(r.horas_trabajadas);
    }

    //     ltima columna (Observaci    n normal o Corregir para PENDIENTEs)
    let lastColHTML = `<span class="${clsObs}">${obsTxt}</span>`;
    if (modoVista === "PEND") {
      lastColHTML = `
        <button class="btnMarcarSalida" data-id="${r.id}" style="
          border:none;border-radius:8px;padding:.4rem .6rem;cursor:pointer;
          font-weight:800;background:#ef4444;color:#fff;
        ">Marcar salida</button>
      `;
    }

    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td>${safe(r.fecha)}</td>
      <td>${safe(r.agente)}</td>
      <td>${safe(empresa)}</td>
      <td>${safe(r.local)}</td>
      <td>${safe(r.puesto ?? r.puesto_servicio ?? "-")}</td>
      <td>${safe(r.cctv_turno) || "-"}</td>
      <td>${recortarHora(r.hora_entrada)}</td>
      <td>${recortarHora(r.hora_salida)}</td>
      <td>${horasTdHTML}</td>
      <td><span class="${clsEstado}">${safe(r.estado)}</span></td>
      <td>${lastColHTML}</td>
    `;

    // Wire para bot    n "Marcar salida" (solo en modo PENDIENTEs)
    if (modoVista === "PEND") {
      tr.querySelector(".btnMarcarSalida")?.addEventListener("click", (e) => {
        const id = e.currentTarget.getAttribute("data-id");
        if (!id) return;
        asistenciaIdAConfirmar = id;
        abrirConfirmModal();
      });
    }

    tbody.appendChild(tr);
  });

  // Arranca el contador cada segundo
  tickLiveTimes();
  liveTimer = setInterval(tickLiveTimes, 1000);
}

function tickLiveTimes() {
  const now = getNowLima().getTime();
  document
    .querySelectorAll(".tiempo-trabajado[data-inicio-ms]")
    .forEach((span) => {
      const start = Number(span.getAttribute("data-inicio-ms"));
      if (!Number.isFinite(start)) return;
      let diff = now - start;
      if (diff < 0 && diff > -26 * 3600 * 1000) diff += 24 * 3600 * 1000;
      span.textContent = msToHMS(diff);
    });
}

/* ===========================
   Toggle bot    n (una sola acci    n con conteo)
=========================== */
async function refrescarVistaActual() {
  const agente = document.getElementById("filtroAgente")?.value || "";
  const local = document.getElementById("filtroLocal")?.value || "";
  const estado = document.getElementById("filtroEstado")?.value || "";

  try {
    if (modoVista === "DIA") {
      const registros = await cargarAsistenciaDia({ agente, local, estado });
      registrosCache = registros;
      renderTabla(registros);

      // contador = activos
      const activos = registros.filter(r => r.estado === "Activado").length;
      toggleContador.textContent = String(activos);
      btnToggleVista.classList.remove("toggle-red");
      btnToggleVista.classList.add("toggle-green");
      toggleTexto.textContent = "Asistencia del dia";
    } else {
      const registros = await cargarPENDIENTEsSalida({ agente, local });
      registrosCache = registros;
      renderTabla(registros);

      // contador = PENDIENTEs
      toggleContador.textContent = String(registros.length);
      btnToggleVista.classList.remove("toggle-green");
      btnToggleVista.classList.add("toggle-red");
      toggleTexto.textContent = "Marcacion de salida PENDIENTE";
    }
  } catch (err) {
    console.error("       Error al refrescar vista:", err);
    const tbody = document.querySelector("#tablaAgentes tbody");
    tbody.innerHTML = `<tr><td colspan="12">Error cargando registros</td></tr>`;
  }
}

btnToggleVista?.addEventListener("click", async () => {
  modoVista = (modoVista === "DIA") ? "PEND" : "DIA";
  await refrescarVistaActual();
});

/* ===========================
   Confirm modal marcar salida
=========================== */
const confirmModal = document.getElementById("confirmModal");
const btnConfirmNo = document.getElementById("btnConfirmNo");
const btnConfirmSi = document.getElementById("btnConfirmSi");

function abrirConfirmModal() {
  confirmModal.classList.remove("hidden");
}
function cerrarConfirmModal() {
  confirmModal.classList.add("hidden");
  asistenciaIdAConfirmar = null;
}
btnConfirmNo?.addEventListener("click", cerrarConfirmModal);

btnConfirmSi?.addEventListener("click", async () => {
  if (!asistenciaIdAConfirmar) return;
  try {
    // Cargar registro para calcular horas_totales
    const { data: a, error: e1 } = await supabase
      .from("asistencias")
      .select("id, fecha_ingreso, hora_ingreso, created_at")
      .eq("id", asistenciaIdAConfirmar)
      .single();
    if (e1) throw e1;

    const now = getNowLima();
    const hora_salida = now.toTimeString().slice(0, 5); // HH:MM
    const fecha_salida = fechaBaseParaRegistro(now, hora_salida);

    // Calcular horas_totales
    const ingresoDate = fechaHoraRealLima(
      a.fecha_ingreso,
      String(a.hora_ingreso).slice(0, 5),
      a.created_at
    );
    const horasTotales = ingresoDate
      ? (now - ingresoDate) / 1000 / 3600
      : 0;

    const { error: e2 } = await supabase
      .from("asistencias")
      .update({
        hora_salida,
        fecha_salida,
        horas_totales: horasTotales,
      })
      .eq("id", asistenciaIdAConfirmar);

    if (e2) throw e2;
  } catch (err) {
    console.error("       Error marcando salida por admin:", err);
  } finally {
    cerrarConfirmModal();
    await refrescarVistaActual(); // refrescar listado actual (PENDIENTEs o dia)
  }
});

/* ===========================
   Realtime + Fallback polling
=========================== */
const channel = supabase
  .channel("asistencias-cambios-agentes")
  .on(
    "postgres_changes",
    { event: "*", schema: "public", table: "asistencias" },
    () => refrescarVistaActual()
  )
  .subscribe((status) => {
    console.log("          Canal realtime asistencias:", status);
  });

function startAutoRefresh() {
  if (autoRefresher) clearInterval(autoRefresher);
  autoRefresher = setInterval(() => {
    refrescarVistaActual();
  }, 20000);
}

/* ===========================
   Filtros UI
=========================== */
function wireFiltros() {
  const btn = document.getElementById("btnAplicarFiltros");
  const inpAgente = document.getElementById("filtroAgente");
  const selLocal = document.getElementById("filtroLocal");
  const selEstado = document.getElementById("filtroEstado");

  let t = null;
  inpAgente?.addEventListener("input", () => {
    clearTimeout(t);
    t = setTimeout(() => {
      refrescarVistaActual();
    }, 300);
  });

  [selLocal, selEstado].forEach((el) =>
    el?.addEventListener("change", () => refrescarVistaActual())
  );

  btn?.addEventListener("click", () => refrescarVistaActual());
}

/* ===========================
   Init
=========================== */
document.addEventListener("DOMContentLoaded", async () => {
  try {
    wireFiltros();
    startAutoRefresh();
    modoVista = "DIA"; // por defecto
    await refrescarVistaActual();
  } catch (err) {
    console.error("Error inicializando m    dulo agentes:", err);
    const tbody = document.querySelector("#tablaAgentes tbody");
    tbody.innerHTML = `<tr><td colspan="12">Error cargando registros</td></tr>`;
  }

  // Lightbox
  const lightbox = document.getElementById("lightbox");
  const lightboxImg = document.getElementById("lightboxImg");
  const lightboxClose = document.getElementById("lightboxClose");
  lightboxClose.addEventListener("click", () => lightbox.classList.add("hidden"));
  lightbox.addEventListener("click", (e) => {
    if (e.target === lightbox) lightbox.classList.add("hidden");
  });

});
// AGENTES.JS





