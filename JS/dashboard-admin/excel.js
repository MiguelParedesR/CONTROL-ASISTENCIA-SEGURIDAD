/* global XLSX */
import { supabase } from "../../config.js";

// Util: obtener tbody de forma segura
function getTbody() {
  return document.querySelector("#tablaExcel tbody");
}

let registrosActuales = [];

/* ===========================
   Sidebar toggle (mobile / desktop)
=========================== */
function wireSidebarToggles() {
  const sidebar = document.getElementById("sidebar");
  const openBtn = document.getElementById("openSidebar");
  const closeBtn = document.getElementById("closeSidebar");
  if (!sidebar) return;

  if (openBtn)
    openBtn.addEventListener("click", () => sidebar.classList.add("active"));
  if (closeBtn)
    closeBtn.addEventListener("click", () =>
      sidebar.classList.remove("active")
    );
}

/* ===========================
   Marcar activo en el sidebar según URL
=========================== */
function setActiveSidebarLink() {
  const links = document.querySelectorAll(".sidebar-menu a");
  if (!links || links.length === 0) return;

  const current = location.pathname.split("/").pop() || "excel.html";

  links.forEach((a) => {
    // normaliza href relativo
    const href = (a.getAttribute("href") || "").split("/").pop();
    if (href === current) {
      a.classList.add("active");
    } else {
      a.classList.remove("active");
    }
  });
}

/* ===========================
   Buscar asistencias según filtros
=========================== */
export async function buscarAsistencias({ dia, agente, local, desde, hasta }) {
  const tbody = getTbody();
  try {
    let query = supabase.from("asistencias").select(`
      id,
      fecha_ingreso,
      hora_ingreso,
      hora_salida,
      local,
      puesto,
      usuarios!asistencias_usuario_id_fkey (
        nombre,
        dni,
        empresa_id
      )
    `);

    if (dia) query = query.eq("fecha_ingreso", dia);
    if (local) query = query.eq("local", local);
    if (desde && hasta)
      query = query.gte("fecha_ingreso", desde).lte("fecha_ingreso", hasta);

    const { data: asistencias, error } = await query;
    if (error) throw error;

    const { data: empresas, error: errorEmpresas } = await supabase
      .from("empresas")
      .select("id, nombre");
    if (errorEmpresas) throw errorEmpresas;

    const empresasDict = {};
    (empresas || []).forEach((e) => (empresasDict[e.id] = e.nombre));

    let registros = (asistencias || []).map((a) => {
      const usuario = a.usuarios;
      const empresaNombre = usuario?.empresa_id
        ? empresasDict[usuario.empresa_id] || "Sin empresa asignada"
        : "Sin empresa asignada";

      return {
        Nombre: usuario?.nombre || "Desconocido",
        DNI: usuario?.dni || "-",
        Empresa: empresaNombre,
        Local: a.local || "-",
        Puesto: a.puesto || "-",
        Fecha: a.fecha_ingreso || "-",
        "Hora Entrada": a.hora_ingreso || "-",
        "Hora Salida": a.hora_salida || "-",
        Estado: a.hora_ingreso && !a.hora_salida ? "Activo" : "Finalizado",
      };
    });

    if (agente) {
      const texto = agente.toLowerCase();
      registros = registros.filter(
        (r) => r.Nombre.toLowerCase().includes(texto) || r.DNI.includes(texto)
      );
    }

    registros.sort((a, b) => {
      if (a["Hora Entrada"] === "-" && b["Hora Entrada"] !== "-") return 1;
      if (b["Hora Entrada"] === "-" && a["Hora Entrada"] !== "-") return -1;
      if (a["Hora Entrada"] !== b["Hora Entrada"])
        return a["Hora Entrada"].localeCompare(b["Hora Entrada"]);
      return a.Local.localeCompare(b.Local);
    });

    registrosActuales = registros;
    llenarTabla(registros);

    return registros;
  } catch (err) {
    console.error("❌ Error al buscar asistencias:", err);
    if (tbody)
      tbody.innerHTML = `<tr><td colspan="9">Error cargando registros</td></tr>`;
    return [];
  }
}

/* ===========================
   Llenar tabla en HTML
=========================== */
function llenarTabla(registros) {
  const tbody = getTbody();
  if (!tbody) return;

  tbody.innerHTML = "";
  if (!registros || registros.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9">No hay registros</td></tr>`;
    return;
  }

  registros.forEach((r) => {
    const fila = document.createElement("tr");
    fila.innerHTML = `
      <td>${r.Nombre}</td>
      <td>${r.DNI}</td>
      <td>${r.Empresa}</td>
      <td>${r.Local}</td>
      <td>${r.Puesto}</td>
      <td>${r.Fecha}</td>
      <td>${r["Hora Entrada"]}</td>
      <td>${r["Hora Salida"]}</td>
      <td>${r.Estado}</td>
    `;
    tbody.appendChild(fila);
  });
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
  ws["!cols"] = headers.map(() => ({ wch: 20 }));
  ws["!merges"] = [{ s: { r: 1, c: 0 }, e: { r: 1, c: headers.length - 1 } }];

  XLSX.utils.book_append_sheet(wb, ws, "Asistencias");
  XLSX.writeFile(
    wb,
    `REPORTE_ASISTENCIA_${new Date().toISOString().split("T")[0]}.xlsx`
  );
}

/* ===========================
   Init
=========================== */
document.addEventListener("DOMContentLoaded", () => {
  wireSidebarToggles();
  setActiveSidebarLink();

  const btnBuscar = document.getElementById("btnBuscar");
  const btnExportar = document.getElementById("btnExportar");

  if (btnBuscar) {
    btnBuscar.addEventListener("click", () => {
      const dia = document.getElementById("filterDia")?.value || "";
      const agente = document.getElementById("filterAgente")?.value || "";
      const local = document.getElementById("filterLocal")?.value || "";
      const desde = document.getElementById("filterDesde")?.value || "";
      const hasta = document.getElementById("filterHasta")?.value || "";

      buscarAsistencias({ dia, agente, local, desde, hasta });
    });
  }

  if (btnExportar) {
    btnExportar.addEventListener("click", () =>
      exportarExcel(registrosActuales)
    );
  }
});
