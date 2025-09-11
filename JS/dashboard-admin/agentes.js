// AGENTES.JS
import { supabase } from "../../config.js";

// --- Estado en memoria para filtros simples
let registrosCache = [];

// 🎯 Cargar tabla desde la vista asistencias_dashboard_hoy
async function cargarBusquedaAgentes({ agente = "", local = "", estado = "" } = {}) {
  try {
    const { data, error } = await supabase
      .from("asistencias_dashboard_hoy")
      .select("*")
      .order("hora_entrada", { ascending: true, nullsFirst: false })
      .order("local", { ascending: true });

    if (error) throw error;

    // Cache base
    registrosCache = Array.isArray(data) ? data : [];

    // Filtros simples en front (no bloquea si están vacíos)
    let filtrados = registrosCache;

    if (agente) {
      const q = agente.trim().toLowerCase();
      filtrados = filtrados.filter(r => (r.agente || "").toLowerCase().includes(q));
    }
    if (local) {
      filtrados = filtrados.filter(r => r.local === local);
    }
    if (estado) {
      filtrados = filtrados.filter(r => r.estado === estado);
    }

    // Pintar tabla
    renderTabla(filtrados);
  } catch (err) {
    console.error("❌ Error al cargar asistencias:", err);
    const tbody = document.querySelector("#tablaAgentes tbody");
    tbody.innerHTML = `<tr><td colspan="12">Error cargando registros</td></tr>`;
  }
}

// 🧩 Render de la tabla
function renderTabla(registros) {
  const tbody = document.querySelector("#tablaAgentes tbody");
  tbody.innerHTML = "";

  if (!registros || registros.length === 0) {
    tbody.innerHTML = `<tr><td colspan="12">No hay registros para mostrar</td></tr>`;
    return;
  }

  registros.forEach((r, idx) => {
    // Campo puesto: la vista expone "puesto" (y en algunos entornos dejaron "puesto_servicio")
    const puesto = r.puesto ?? r.puesto_servicio ?? "-";

    // Empresa: fallback si el alias varía (empresa/empresa_nombre)
    const empresa = r.empresa ?? r.empresa_nombre ?? "Sin empresa asignada";

    // Badges/clases
    const clsEstado =
      r.estado === "Activado" ? "badge badge-estado-activo" : "badge badge-estado-desactivado";

    const obsTxt = (r.observacion || "").toLowerCase() === "tardanza" ? "Tardanza" : "Puntual";
    const clsObs = obsTxt === "Tardanza" ? "badge badge-tardanza" : "badge badge-puntual";

    const tr = document.createElement("tr");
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
      <td>${formatHoras(r.horas_trabajadas)}</td>
      <td><span class="${clsEstado}">${safe(r.estado)}</span></td>
      <td><span class="${clsObs}">${obsTxt}</span></td>
    `;
    tbody.appendChild(tr);
  });
}

// Helpers
function safe(v) {
  return v === null || v === undefined ? "" : String(v);
}
function formatHoras(v) {
  if (v === null || v === undefined) return "0.00";
  const num = Number(v);
  if (Number.isNaN(num)) return "0.00";
  return num.toFixed(2);
}
function recortarHora(val) {
  if (!val) return "-";
  const s = String(val);
  // admite "HH:MM:SS" o "HH:MM"
  return s.length >= 5 ? s.slice(0,5) : s;
}

// 🔁 Realtime: refresca cuando cambie asistencias
supabase
  .channel("asistencias-cambios-agentes")
  .on(
    "postgres_changes",
    { event: "*", schema: "public", table: "asistencias" },
    () => {
      const agente = document.getElementById("filtroAgente")?.value || "";
      const local = document.getElementById("filtroLocal")?.value || "";
      const estado = document.getElementById("filtroEstado")?.value || "";
      cargarBusquedaAgentes({ agente, local, estado });
    }
  )
  .subscribe();

// 🎛️ Filtros UI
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
        estado: selEstado?.value || ""
      });
    }, 300);
  });

  btn?.addEventListener("click", () => {
    cargarBusquedaAgentes({
      agente: inpAgente?.value || "",
      local: selLocal?.value || "",
      estado: selEstado?.value || ""
    });
  });
}

// 🚀 Init
document.addEventListener("DOMContentLoaded", () => {
  wireFiltros();
  cargarBusquedaAgentes(); // primera carga
});
