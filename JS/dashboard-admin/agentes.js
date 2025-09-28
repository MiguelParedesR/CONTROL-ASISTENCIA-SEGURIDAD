// AGENTES.JS
import { supabase } from "../../config.js";

// --- Estado en memoria para filtros simples
let registrosCache = [];
let liveTimer = null;
let autoRefresher = null;

/* ===========================
   Helpers de tiempo (Lima)
=========================== */
function getNowLima() {
  return new Date(
    new Date().toLocaleString("en-US", { timeZone: "America/Lima" })
  );
}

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

function computeStartEpochLima(r) {
  const fecha = r.fecha_ingreso || r.fecha;
  const hora = r.hora_entrada;
  if (!fecha || !hora) return null;

  const start0 = toMillisLima(fecha, hora);
  if (start0 == null) return null;

  const now = getNowLima().getTime();
  const diff = now - start0;

  if (diff < 0 && diff > -26 * 3600 * 1000) {
    return start0 - 24 * 3600 * 1000;
  }
  return start0;
}

/* ===========================
   Reglas nuevas PUNTUAL/TARDE
=========================== */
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

// ⬇️⬇️ CAMBIO CLAVE: determinación de turno
function turnoFromHora(hora) {
  const H = hhmmss(hora);
  // NOCHE: desde 18:45:00 (ventana) y toda la madrugada (< 07:00:00)
  if (cmp(H, "18:45:00") >= 0 || cmp(H, "07:00:00") < 0) return "NOCHE";
  // Resto => DÍA
  return "DIA";
}

function esTardanzaPolitica(horaEntrada) {
  const H = hhmmss(horaEntrada);
  const turno = turnoFromHora(H);
  if (turno === "DIA") {
    // Tarde si H > 07:00:00
    return cmp(H, "07:00:00") > 0;
  }
  if (turno === "NOCHE") {
    // Puntual si 18:45–19:00 (incluye exacto 19:00)
    // Tarde si H > 19:00:00 o H < 07:00:00
    return cmp(H, "19:00:00") > 0 || cmp(H, "07:00:00") < 0;
  }
  return false;
}

/* ===========================
   Cargar tabla desde la vista
=========================== */
async function cargarBusquedaAgentes({
  agente = "",
  local = "",
  estado = "",
} = {}) {
  try {
    const { data, error } = await supabase
      .from("asistencias_dashboard_hoy")
      .select("*")
      .order("hora_entrada", { ascending: true, nullsFirst: false })
      .order("local", { ascending: true });

    if (error) throw error;

    registrosCache = Array.isArray(data) ? data : [];

    // Filtros en front
    let filtrados = registrosCache;
    if (agente) {
      const q = agente.trim().toLowerCase();
      filtrados = filtrados.filter((r) =>
        (r.agente || "").toLowerCase().includes(q)
      );
    }
    if (local) filtrados = filtrados.filter((r) => r.local === local);
    if (estado) filtrados = filtrados.filter((r) => r.estado === estado);

    renderTabla(filtrados);
  } catch (err) {
    console.error("❌ Error al cargar asistencias:", err);
    const tbody = document.querySelector("#tablaAgentes tbody");
    tbody.innerHTML = `<tr><td colspan="12">Error cargando registros</td></tr>`;
  }
}

/* ===========================
   Render y ticker en vivo
=========================== */
function renderTabla(registros) {
  const tbody = document.querySelector("#tablaAgentes tbody");
  tbody.innerHTML = "";

  if (liveTimer) {
    clearInterval(liveTimer);
    liveTimer = null;
  }

  if (!registros || registros.length === 0) {
    tbody.innerHTML = `<tr><td colspan="12">No hay registros para mostrar</td></tr>`;
    return;
  }

  registros.forEach((r, idx) => {
    const puesto = r.puesto ?? r.puesto_servicio ?? "-";
    const empresa = r.empresa ?? r.empresa_nombre ?? "Sin empresa asignada";

    const clsEstado =
      r.estado === "Activado"
        ? "badge badge-estado-activo"
        : "badge badge-estado-desactivado";

    // Usamos la nueva política local para mostrar el badge correctamente
    const obsTxt = esTardanzaPolitica(r.hora_entrada) ? "Tardanza" : "Puntual";
    const clsObs =
      obsTxt === "Tardanza" ? "badge badge-tardanza" : "badge badge-puntual";

    const tr = document.createElement("tr");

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

    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td>${safe(r.fecha)}</td>
      <td>${safe(r.agente)}</td>
      <td>${safe(empresa)}</td>
      <td>${safe(r.local)}</td>
      <td>${safe(puesto)}</td>
      <td>${safe(r.cctv_turno) || "-"}</td>
      <td>${recortarHora(r.hora_entrada)}</td>
      <td>${recortarHora(r.hora_salida)}</td>
      <td>${horasTdHTML}</td>
      <td><span class="${clsEstado}">${safe(r.estado)}</span></td>
      <td><span class="${clsObs}">${obsTxt}</span></td>
    `;

    tbody.appendChild(tr);
  });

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
      if (diff < 0 && diff > -26 * 3600 * 1000) {
        diff += 24 * 3600 * 1000;
      }
      span.textContent = msToHMS(diff);
    });
}

/* ===========================
   Realtime + Fallback polling
=========================== */
const channel = supabase
  .channel("asistencias-cambios-agentes")
  .on(
    "postgres_changes",
    { event: "*", schema: "public", table: "asistencias" },
    (payload) => {
      console.log(
        "🔔 Cambio en asistencias:",
        payload?.eventType,
        payload?.new || payload?.old
      );
      const agente = document.getElementById("filtroAgente")?.value || "";
      const local = document.getElementById("filtroLocal")?.value || "";
      const estado = document.getElementById("filtroEstado")?.value || "";
      cargarBusquedaAgentes({ agente, local, estado });
    }
  )
  .subscribe((status) => {
    console.log("📡 Canal realtime asistencias:", status);
  });

function startAutoRefresh() {
  if (autoRefresher) clearInterval(autoRefresher);
  autoRefresher = setInterval(() => {
    const agente = document.getElementById("filtroAgente")?.value || "";
    const local = document.getElementById("filtroLocal")?.value || "";
    const estado = document.getElementById("filtroEstado")?.value || "";
    cargarBusquedaAgentes({ agente, local, estado });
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
      cargarBusquedaAgentes({
        agente: inpAgente.value,
        local: selLocal?.value || "",
        estado: selEstado?.value || "",
      });
    }, 300);
  });

  btn?.addEventListener("click", () => {
    cargarBusquedaAgentes({
      agente: inpAgente?.value || "",
      local: selLocal?.value || "",
      estado: selEstado?.value || "",
    });
  });
}

/* ===========================
   Init
=========================== */
document.addEventListener("DOMContentLoaded", () => {
  wireFiltros();
  startAutoRefresh();
  cargarBusquedaAgentes();
});

// final agentes.js
