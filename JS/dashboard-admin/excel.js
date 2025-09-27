/* global ExcelJS, saveAs */
import { supabase } from "../../config.js";

// Util: obtener tbody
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
   Helpers turno
=========================== */
function turnoCodigoPorHora(hora) {
  if (!hora || hora.length < 5) return "DIA";
  const h = hora.slice(0, 5);
  return (h >= "19:00" || h < "07:00") ? "NOCHE" : "DIA";
}

/* ===========================
   Buscar asistencias según filtros
=========================== */
export async function buscarAsistencias({ agente, local, tipo, desde, hasta }) {
  const tbody = getTbody();
  try {
    let query = supabase.from("asistencias").select(`
      id,
      fecha_ingreso,
      hora_ingreso,
      hora_salida,
      local,
      puesto,
      estado_ingreso,
      turno_codigo,
      usuarios!asistencias_usuario_id_fkey (
        nombre,
        dni,
        empresa_id
      )
    `);

    if (local) query = query.eq("local", local);
    if (tipo) query = query.eq("estado_ingreso", tipo);
    if (desde && hasta) query = query.gte("fecha_ingreso", desde).lte("fecha_ingreso", hasta);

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

      const puntualidad = a.estado_ingreso === "tardanza" ? "Tardanza" : "Puntual";
      const turno = a.turno_codigo || turnoCodigoPorHora(a.hora_ingreso || "");

      return {
        Nombre: usuario?.nombre || "Desconocido",
        DNI: usuario?.dni || "-",
        Empresa: empresaNombre,
        Local: a.local || "-",
        Turno: turno,                 // NUEVA COLUMNA
        Puesto: a.puesto || "-",
        Fecha: a.fecha_ingreso || "-",
        "Hora Entrada": a.hora_ingreso || "-",
        "Hora Salida": a.hora_salida || "-",
        Puntualidad: puntualidad
      };
    });

    // Filtro por agente (nombre o DNI)
    if (agente) {
      const texto = agente.toLowerCase();
      registros = registros.filter(
        (r) => r.Nombre.toLowerCase().includes(texto) || (r.DNI || "").includes(texto)
      );
    }

    // Orden consistente (fecha/hora/local)
    registros.sort((a, b) => {
      const fa = String(a.Fecha), fb = String(b.Fecha);
      if (fa !== fb) return fa.localeCompare(fb);
      const ha = String(a["Hora Entrada"]), hb = String(b["Hora Entrada"]);
      if (ha !== hb) return ha.localeCompare(hb);
      return String(a.Local).localeCompare(String(b.Local));
    });

    registrosActuales = registros;
    llenarTabla(registros);
    return registros;
  } catch (err) {
    console.error("❌ Error al buscar asistencias:", err);
    if (tbody) tbody.innerHTML = `<tr><td colspan="10">Error cargando registros</td></tr>`;
    return [];
  }
}

/* ===========================
   Pintar tabla con badges de puntualidad
=========================== */
function llenarTabla(registros) {
  const tbody = getTbody();
  if (!tbody) return;
  tbody.innerHTML = "";

  if (!registros || registros.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10">No hay registros</td></tr>`;
    return;
  }

  registros.forEach((r) => {
    const fila = document.createElement("tr");
    const claseEstado =
      r.Puntualidad === "Tardanza" ? "estado-tardanza" : "estado-puntual";

    fila.innerHTML = `
      <td>${r.Nombre}</td>
      <td>${r.DNI}</td>
      <td>${r.Empresa}</td>
      <td>${r.Local}</td>
      <td>${r.Turno}</td>
      <td>${r.Puesto}</td>
      <td>${r.Fecha}</td>
      <td>${r["Hora Entrada"]}</td>
      <td>${r["Hora Salida"]}</td>
      <td><span class="badge ${claseEstado}">${r.Puntualidad}</span></td>
    `;
    tbody.appendChild(fila);
  });
}

/* ===========================
   Exportar Excel con estilos (ExcelJS)
   — diseño alineado a la captura
=========================== */
export async function exportarExcel(registros, filtroTipo) {
  if (!registros || registros.length === 0) return;

  // Filtro (Todos / puntual / tardanza)
  let data = registros;
  if (filtroTipo === "puntual") data = registros.filter((r) => r.Puntualidad === "Puntual");
  if (filtroTipo === "tardanza") data = registros.filter((r) => r.Puntualidad === "Tardanza");

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Asistencias", {
    views: [{ state: "frozen", ySplit: 3 }], // congela título + encabezados
  });

  // Fila 1: vacía (espaciado)
  ws.addRow([]);

  // Fila 2: Título
  ws.mergeCells("A2:J2");
  const titleCell = ws.getCell("A2");
  titleCell.value = "REPORTE ASISTENCIA";
  titleCell.alignment = { horizontal: "center", vertical: "middle" };
  titleCell.font = { size: 14, bold: true };

  // Fila 3: encabezados
  const headers = [
    "Nombre", "DNI", "Empresa", "Local", "Turno",
    "Puesto", "Fecha", "Hora Entrada", "Hora Salida", "Puntualidad"
  ];
  ws.addRow(headers);
  const headerRow = ws.getRow(3);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.alignment = { horizontal: "center", vertical: "middle" };
  headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4A90E2" } };

  // Autofiltro sobre encabezados
  ws.autoFilter = {
    from: { row: 3, column: 1 },
    to: { row: 3, column: headers.length }
  };

  // Datos
  data.forEach((r) => {
    const row = ws.addRow([
      r.Nombre,
      r.DNI,
      r.Empresa,
      r.Local,
      r.Turno,
      r.Puesto,
      r.Fecha,
      r["Hora Entrada"],
      r["Hora Salida"],
      r.Puntualidad
    ]);
    row.alignment = { horizontal: "center", vertical: "middle" };

    // Pintar Puntualidad
    const estadoCell = row.getCell(10);
    if (r.Puntualidad === "Tardanza") {
      estadoCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFCDD2" } }; // rojo claro
      estadoCell.font = { bold: true, color: { argb: "FFB71C1C" } }; // rojo texto
    } else {
      estadoCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFC8E6C9" } }; // verde claro
      estadoCell.font = { bold: true, color: { argb: "FF1B5E20" } }; // verde texto
    }
  });

  // Anchos de columnas: afinados a la captura
  const widths = [22, 12, 22, 10, 10, 18, 12, 14, 14, 14];
  ws.columns = widths.map((w) => ({ width: w }));

  // Bordes ligeros para toda la tabla de datos (desde encabezados)
  const totalRows = ws.rowCount;
  for (let r = 3; r <= totalRows; r++) {
    for (let c = 1; c <= headers.length; c++) {
      ws.getRow(r).getCell(c).border = {
        top: { style: "thin", color: { argb: "FFE0E0E0" } },
        left: { style: "thin", color: { argb: "FFE0E0E0" } },
        bottom: { style: "thin", color: { argb: "FFE0E0E0" } },
        right: { style: "thin", color: { argb: "FFE0E0E0" } },
      };
    }
  }

  // Descargar
  const now = new Date().toISOString().split("T")[0];
  const sufijo =
    filtroTipo === "puntual" ? "_PUNTUALIDAD" :
    filtroTipo === "tardanza" ? "_TARDANZA" : "";
  const fileName = `REPORTE_ASISTENCIA${sufijo}_${now}.xlsx`;

  const buffer = await wb.xlsx.writeBuffer();
  saveAs(new Blob([buffer], { type: "application/octet-stream" }), fileName);
}

/* ===========================
   Dropdown Puntualidad (select-like)
=========================== */
function wireSelectlike() {
  const root = document.getElementById("tipoSelectlike");
  if (!root) return;
  const toggle = document.getElementById("tipoToggle");
  const panel = document.getElementById("tipoPanel");
  const summary = document.getElementById("tipoSummary");

  function currentValue() {
    const checked = panel.querySelector('input[name="tipoRad"]:checked');
    return checked ? checked.value : "";
  }
  function currentLabel() {
    const checked = panel.querySelector('input[name="tipoRad"]:checked');
    if (!checked) return "Todos";
    const lab = panel.querySelector(`label[for="${checked.id}"]`);
    return lab ? lab.textContent : "Todos";
    }

  function closePanel() { root.classList.remove("open"); }
  function openPanel() { root.classList.add("open"); }

  toggle.addEventListener("click", (e) => {
    e.stopPropagation();
    root.classList.toggle("open");
  });

  // Cambios de opción
  panel.addEventListener("change", () => {
    summary.textContent = currentLabel();
    closePanel();
  });

  // Cerrar al hacer click fuera
  document.addEventListener("click", (e) => {
    if (!root.contains(e.target)) closePanel();
  });

  // Accesibilidad con teclado
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closePanel();
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      root.classList.toggle("open");
    }
  });
}

/* ===========================
   Init
=========================== */
document.addEventListener("DOMContentLoaded", () => {
  wireSidebarToggles();
  setActiveSidebarLink();
  wireSelectlike();

  const btnBuscar = document.getElementById("btnBuscar");
  const btnExportar = document.getElementById("btnExportar");
  const tipoPanel = document.getElementById("tipoPanel");

  function getTipoSeleccionado() {
    const checked = tipoPanel?.querySelector('input[name="tipoRad"]:checked');
    return checked ? checked.value : "";
  }

  if (btnBuscar) {
    btnBuscar.addEventListener("click", () => {
      const agente = document.getElementById("filterAgente")?.value || "";
      const local = document.getElementById("filterLocal")?.value || "";
      const tipo = getTipoSeleccionado();
      const desde = document.getElementById("filterDesde")?.value || "";
      const hasta = document.getElementById("filterHasta")?.value || "";

      buscarAsistencias({ agente, local, tipo, desde, hasta });
    });
  }

  if (btnExportar) {
    btnExportar.addEventListener("click", () => {
      const tipo = getTipoSeleccionado();
      exportarExcel(registrosActuales, tipo);
    });
  }
});
