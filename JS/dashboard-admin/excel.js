/* global XLSX */
import { supabase } from "../../config.js";

/* ===========================
   Sidebar toggle (mobile / desktop)
=========================== */
function wireSidebarToggles() {
  const sidebar = document.getElementById("sidebar");
  const openBtn = document.getElementById("openSidebar");
  const closeBtn = document.getElementById("closeSidebar");
  if (!sidebar) return;

  if (openBtn) openBtn.addEventListener("click", () => sidebar.classList.add("active"));
  if (closeBtn) closeBtn.addEventListener("click", () => sidebar.classList.remove("active"));
}

/* ===========================
   Marcar activo en el sidebar según URL
=========================== */
function setActiveSidebarLink() {
  const links = document.querySelectorAll(".sidebar-menu a");
  if (!links || links.length === 0) return;

  const current = location.pathname.split("/").pop() || "excel.html";

  links.forEach((a) => {
    const href = (a.getAttribute("href") || "").split("/").pop();
    if (href === current) a.classList.add("active");
    else a.classList.remove("active");
  });
}

/* ===========================
   Helpers de fechas (Lima)
=========================== */
function nowLima() {
  return new Date(new Date().toLocaleString("en-US", { timeZone: "America/Lima" }));
}
function toISODate(d) {
  return d.toISOString().split("T")[0];
}
function firstDayOfMonth(d) {
  const x = new Date(d);
  x.setDate(1);
  x.setHours(0, 0, 0, 0);
  return x;
}
function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/* ===========================
   UI refs
=========================== */
const tbody = () => document.querySelector("#tablaExcel tbody");
const statTotal = () => document.getElementById("statTotal");
const statPuntual = () => document.getElementById("statPuntual");
const statTarde = () => document.getElementById("statTarde");

let registrosActuales = [];

/* ===========================
   Buscar asistencias según filtros
=========================== */
export async function buscarAsistencias({ agente, local, desde, hasta, estado }) {
  const tb = tbody();
  try {
    let query = supabase
      .from("asistencias")
      .select(`
        id,
        fecha_ingreso,
        hora_ingreso,
        hora_salida,
        local,
        puesto,
        estado_ingreso,
        usuarios!asistencias_usuario_id_fkey (
          nombre,
          dni,
          empresa_id
        )
      `);

    // Fechas
    if (desde) query = query.gte("fecha_ingreso", desde);
    if (hasta) query = query.lte("fecha_ingreso", hasta);

    // Local
    if (local) query = query.eq("local", local);

    // Puntualidad
    if (estado === "puntual" || estado === "tardanza") {
      query = query.eq("estado_ingreso", estado);
    }

    const { data: asistencias, error } = await query.order("fecha_ingreso", { ascending: true }).order("hora_ingreso", { ascending: true });
    if (error) throw error;

    // Catálogo de empresas
    const { data: empresas, error: errorEmpresas } = await supabase.from("empresas").select("id, nombre");
    if (errorEmpresas) throw errorEmpresas;

    const empresasDict = {};
    (empresas || []).forEach((e) => (empresasDict[e.id] = e.nombre));

    let registros = (asistencias || []).map((a) => {
      const usuario = a.usuarios;
      const empresaNombre = usuario?.empresa_id ? empresasDict[usuario.empresa_id] || "Sin empresa asignada" : "Sin empresa asignada";
      const punt = (a.estado_ingreso || "").toLowerCase() === "tardanza" ? "Tardanza" : "Puntual";

      return {
        Nombre: usuario?.nombre || "Desconocido",
        DNI: usuario?.dni || "-",
        Empresa: empresaNombre,
        Local: a.local || "-",
        Puesto: a.puesto || "-",
        "Fecha Ingreso": a.fecha_ingreso || "-",
        "Hora Entrada": a.hora_ingreso || "-",
        "Hora Salida": a.hora_salida || "-",
        Puntualidad: punt
      };
    });

    // Búsqueda por agente (nombre O DNI)
    if (agente) {
      const texto = (agente || "").toLowerCase();
      registros = registros.filter(
        (r) => r.Nombre.toLowerCase().includes(texto) || r.DNI.includes(texto)
      );
    }

    // Orden estable: fecha/hora/local
    registros.sort((a, b) => {
      const aKey = `${a["Fecha Ingreso"]} ${a["Hora Entrada"]} ${a.Local}`;
      const bKey = `${b["Fecha Ingreso"]} ${b["Hora Entrada"]} ${b.Local}`;
      return aKey.localeCompare(bKey);
    });

    registrosActuales = registros;
    llenarTabla(registros);
    actualizarStats(registros);

    return registros;
  } catch (err) {
    console.error("❌ Error al buscar asistencias:", err);
    if (tb) tb.innerHTML = `<tr><td colspan="9">Error cargando registros</td></tr>`;
    actualizarStats([]);
    return [];
  }
}

/* ===========================
   Llenar tabla en HTML
=========================== */
function llenarTabla(registros) {
  const tb = tbody();
  if (!tb) return;

  tb.innerHTML = "";
  if (!registros || registros.length === 0) {
    tb.innerHTML = `<tr><td colspan="9">No hay registros</td></tr>`;
    return;
  }

  registros.forEach((r) => {
    const fila = document.createElement("tr");
    const isTarde = (r.Puntualidad || "").toLowerCase() === "tardanza";

    fila.innerHTML = `
      <td>${r.Nombre}</td>
      <td>${r.DNI}</td>
      <td>${r.Empresa}</td>
      <td>${r.Local}</td>
      <td>${r.Puesto}</td>
      <td>${r["Fecha Ingreso"]}</td>
      <td>${r["Hora Entrada"]}</td>
      <td>${r["Hora Salida"]}</td>
      <td>
        <span class="pill ${isTarde ? "red" : "green"}">${r.Puntualidad}</span>
      </td>
    `;
    tb.appendChild(fila);
  });
}

/* ===========================
   Stats pequeñas
=========================== */
function actualizarStats(registros) {
  const total = registros.length || 0;
  const punt = registros.filter((r) => (r.Puntualidad || "").toLowerCase() === "puntual").length;
  const tarde = registros.filter((r) => (r.Puntualidad || "").toLowerCase() === "tardanza").length;

  if (statTotal()) statTotal().textContent = String(total);
  if (statPuntual()) statPuntual().textContent = String(punt);
  if (statTarde()) statTarde().textContent = String(tarde);
}

/* ===========================
   Exportar Excel
=========================== */
export function exportarExcel(registros) {
  if (!registros || registros.length === 0) return;

  const wb = XLSX.utils.book_new();
  const headers = Object.keys(registros[0]);
  const ws_data = [
    [],
    ["REPORTE ASISTENCIA"],
    [],
    headers,
    ...registros.map((r) => headers.map((h) => r[h])),
  ];

  const ws = XLSX.utils.aoa_to_sheet(ws_data);

  // Anchos
  ws["!cols"] = headers.map((h) => {
    const base = h.length + 4;
    return { wch: Math.max(12, base) };
  });

  // Título merged
  ws["!merges"] = [{ s: { r: 1, c: 0 }, e: { r: 1, c: headers.length - 1 } }];

  XLSX.utils.book_append_sheet(wb, ws, "Asistencias");

  const día = toISODate(nowLima());
  XLSX.writeFile(wb, `REPORTE_ASISTENCIA_${día}.xlsx`);
}

/* ===========================
   Init
=========================== */
document.addEventListener("DOMContentLoaded", () => {
  wireSidebarToggles();
  setActiveSidebarLink();

  const btnBuscar = document.getElementById("btnBuscar");
  const btnExportar = document.getElementById("btnExportar");

  const inpAgente = document.getElementById("filterAgente");
  const selLocal = document.getElementById("filterLocal");
  const selEstado = document.getElementById("filterEstado");
  const inpDesde = document.getElementById("filterDesde");
  const inpHasta = document.getElementById("filterHasta");

  // Presets
  document.getElementById("presetHoy")?.addEventListener("click", () => {
    const n = nowLima();
    const iso = toISODate(n);
    inpDesde.value = iso;
    inpHasta.value = iso;
  });
  document.getElementById("preset7")?.addEventListener("click", () => {
    const n = nowLima();
    inpHasta.value = toISODate(n);
    inpDesde.value = toISODate(addDays(n, -6)); // incluye hoy
  });
  document.getElementById("presetMes")?.addEventListener("click", () => {
    const n = nowLima();
    const f1 = firstDayOfMonth(n);
    inpDesde.value = toISODate(f1);
    inpHasta.value = toISODate(n);
  });

  // Buscar
  if (btnBuscar) {
    btnBuscar.addEventListener("click", () => {
      const agente = inpAgente?.value || "";
      const local = selLocal?.value || "";
      const estado = selEstado?.value || "";
      const desde = inpDesde?.value || "";
      const hasta = inpHasta?.value || "";

      buscarAsistencias({ agente, local, desde, hasta, estado });
    });
  }

  // Exportar
  if (btnExportar) {
    btnExportar.addEventListener("click", () => exportarExcel(registrosActuales));
  }

  // Carga inicial (por defecto: mes actual hasta hoy)
  document.getElementById("presetMes")?.click();
  btnBuscar?.click();
});
