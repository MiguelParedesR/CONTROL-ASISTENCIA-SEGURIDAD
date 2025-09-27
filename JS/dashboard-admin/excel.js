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
   Helpers
=========================== */
function getCheckedTipos() {
  const cont = document.getElementById("filterTipos");
  if (!cont) return ["puntual", "tardanza", "faltos"];
  return Array.from(cont.querySelectorAll('input[type="checkbox"]:checked')).map((c) => c.value);
}

function normalizeDateStr(d) {
  return d ? String(d) : "";
}

/* ===========================
   Buscar asistencias + faltantes
=========================== */
export async function buscarAsistencias({ agente, local, tipos, desde, hasta }) {
  const tbody = getTbody();
  try {
    // Validación rango
    const from = normalizeDateStr(desde);
    const to = normalizeDateStr(hasta);
    if (!from || !to) {
      if (tbody) tbody.innerHTML = `<tr><td colspan="9">Selecciona un rango de fechas</td></tr>`;
      return [];
    }

    // 1) Asistencias
    let query = supabase.from("asistencias").select(`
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

    query = query.gte("fecha_ingreso", from).lte("fecha_ingreso", to);
    if (local) query = query.eq("local", local);

    // Si tipos no incluye "puntual" o "tardanza", igual traemos todo y filtramos en front,
    // para no perdernos combinaciones con faltos al juntar (coste asumible).
    const { data: asistencias, error } = await query;
    if (error) throw error;

    // Empresas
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

      return {
        isFalto: false,
        Nombre: usuario?.nombre || "Desconocido",
        DNI: usuario?.dni || "-",
        Empresa: empresaNombre,
        Local: a.local || "-",
        Puesto: a.puesto || "-",
        Fecha: a.fecha_ingreso || "-",
        "Hora Entrada": a.hora_ingreso || "-",
        "Hora Salida": a.hora_salida || "-",
        Puntualidad: puntualidad,
      };
    });

    // Filtro por agente (nombre o DNI)
    if (agente) {
      const texto = agente.toLowerCase();
      registros = registros.filter(
        (r) =>
        (!r.isFalto &&
          (r.Nombre.toLowerCase().includes(texto) || (r.DNI || "").includes(texto)))
      );
    }

    // 2) Faltantes (si el filtro incluye "faltos")
    let faltosRegs = [];
    if (tipos.includes("faltos")) {
      const { data: faltos, error: errF } = await supabase.rpc("faltantes_detalle", {
        p_from: from,
        p_to: to,
        p_local: local || null,
      });
      if (errF) throw errF;

      // Convertimos a filas "visibles" para UI/Excel
      faltosRegs = (faltos || []).map((f) => ({
        isFalto: true,
        Nombre: `FALTO + ${f.puesto}`,
        DNI: "",
        Empresa: "",
        Local: f.local || "-",
        Puesto: f.puesto || "-",
        Fecha: f.fecha || "-",
        "Hora Entrada": "",
        "Hora Salida": "",
        Puntualidad: "Faltos",
        turno_codigo: f.turno_codigo,
        faltante_ordinal: f.faltante_ordinal,
      }));
    }

    // 3) Mezcla y filtrado por tipos
    let merged = [...registros, ...faltosRegs];

    // Filtrado por tipos (si no incluyen alguno, filtramos)
    const wantPuntual = tipos.includes("puntual");
    const wantTardanza = tipos.includes("tardanza");
    const wantFaltos = tipos.includes("faltos");

    merged = merged.filter((r) => {
      if (r.isFalto) return wantFaltos;
      if (r.Puntualidad === "Puntual") return wantPuntual;
      if (r.Puntualidad === "Tardanza") return wantTardanza;
      return false;
    });

    // Orden: Fecha, Turno(NOCHE antes que DIA o viceversa), Local, Puesto, Hora
    merged.sort((a, b) => {
      const fa = String(a.Fecha), fb = String(b.Fecha);
      if (fa !== fb) return fa.localeCompare(fb);
      const la = String(a.Local), lb = String(b.Local);
      if (la !== lb) return la.localeCompare(lb);
      const pa = String(a.Puesto), pb = String(b.Puesto);
      if (pa !== pb) return pa.localeCompare(pb);
      const ha = String(a["Hora Entrada"] || "");
      const hb = String(b["Hora Entrada"] || "");
      return ha.localeCompare(hb);
    });

    registrosActuales = merged;
    pintarTabla(merged);

    return merged;
  } catch (err) {
    console.error("❌ Error al buscar asistencias:", err);
    if (tbody) tbody.innerHTML = `<tr><td colspan="9">Error cargando registros</td></tr>`;
    return [];
  }
}

/* ===========================
   Pintar tabla con badges y filas FALTO
=========================== */
function pintarTabla(registros) {
  const tbody = getTbody();
  if (!tbody) return;
  tbody.innerHTML = "";

  if (!registros || registros.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9">No hay registros</td></tr>`;
    return;
  }

  registros.forEach((r) => {
    if (r.isFalto) {
      // Fila FALTO (colspan=9)
      const tr = document.createElement("tr");
      tr.className = "row-falto";
      const td = document.createElement("td");
      td.colSpan = 9;
      td.className = "faltotxt";
      td.textContent = `${r.Fecha} • ${r.Local} • ${r.Puesto} — FALTO (no cubierto)`;
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    // Fila normal de asistencia
    const fila = document.createElement("tr");
    const claseEstado =
      r.Puntualidad === "Tardanza" ? "estado-tardanza" : "estado-puntual";

    fila.innerHTML = `
      <td>${r.Nombre}</td>
      <td>${r.DNI}</td>
      <td>${r.Empresa}</td>
      <td>${r.Local}</td>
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
=========================== */
export async function exportarExcel(registros, tiposSeleccionados) {
  if (!registros || registros.length === 0) return;

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Asistencias");

  // Título
  ws.mergeCells("A1:I1");
  const titleCell = ws.getCell("A1");
  titleCell.value = "REPORTE ASISTENCIA";
  titleCell.alignment = { horizontal: "center", vertical: "middle" };
  titleCell.font = { size: 14, bold: true };

  // Encabezados
  const headers = [
    "Nombre", "DNI", "Empresa", "Local", "Puesto",
    "Fecha", "Hora Entrada", "Hora Salida", "Puntualidad"
  ];
  ws.addRow([]); // fila 2 vacía
  ws.addRow(headers);

  // Estilo encabezados
  ws.getRow(3).font = { bold: true, color: { argb: "FFFFFFFF" } };
  ws.getRow(3).alignment = { horizontal: "center", vertical: "middle" };
  ws.getRow(3).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4A90E2" } };

  // Anchos de columna
  const widths = [22, 12, 22, 10, 18, 12, 14, 14, 14];
  ws.columns = widths.map((w) => ({ width: w }));

  // Agregar datos
  registros.forEach((r) => {
    if (r.isFalto) {
      // Fila faltante: merge A..I y color rojo
      const rowIndex = ws.lastRow.number + 1;
      ws.addRow([""]); // placeholder
      ws.mergeCells(`A${rowIndex}:I${rowIndex}`);
      const cell = ws.getCell(`A${rowIndex}`);
      cell.value = `${r.Fecha} • ${r.Local} • ${r.Puesto} — FALTO (no cubierto)`;
      cell.alignment = { horizontal: "left", vertical: "middle" };
      cell.font = { bold: true, color: { argb: "FFB71C1C" } }; // rojo texto
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFDECEA" } }; // rojo claro
      // Borde
      ["A", "B", "C", "D", "E", "F", "G", "H", "I"].forEach((col) => {
        ws.getCell(`${col}${rowIndex}`).border = {
          top: { style: "thin", color: { argb: "FFE0E0E0" } },
          left: { style: "thin", color: { argb: "FFE0E0E0" } },
          bottom: { style: "thin", color: { argb: "FFE0E0E0" } },
          right: { style: "thin", color: { argb: "FFE0E0E0" } },
        };
      });
      return;
    }

    const row = ws.addRow([
      r.Nombre,
      r.DNI,
      r.Empresa,
      r.Local,
      r.Puesto,
      r.Fecha,
      r["Hora Entrada"],
      r["Hora Salida"],
      r.Puntualidad,
    ]);
    row.alignment = { horizontal: "center", vertical: "middle" };

    // Pintar la celda de Puntualidad
    const estadoCell = row.getCell(9);
    if (r.Puntualidad === "Tardanza") {
      estadoCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFCDD2" } }; // rojo claro
      estadoCell.font = { bold: true, color: { argb: "FFB71C1C" } }; // rojo texto
    } else {
      estadoCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFC8E6C9" } }; // verde claro
      estadoCell.font = { bold: true, color: { argb: "FF1B5E20" } }; // verde texto
    }

    // Bordes ligeros fila normal
    for (let c = 1; c <= 9; c++) {
      row.getCell(c).border = {
        top: { style: "thin", color: { argb: "FFE0E0E0" } },
        left: { style: "thin", color: { argb: "FFE0E0E0" } },
        bottom: { style: "thin", color: { argb: "FFE0E0E0" } },
        right: { style: "thin", color: { argb: "FFE0E0E0" } },
      };
    }
  });

  // Descargar
  const now = new Date().toISOString().split("T")[0];
  // Sufijo basado en selección (si TODOS, no agrego sufijo)
  const tipos = Array.isArray(tiposSeleccionados) ? tiposSeleccionados : [];
  const sufijo =
    tipos.length === 1 && tipos[0] === "puntual" ? "_PUNTUALIDAD" :
      tipos.length === 1 && tipos[0] === "tardanza" ? "_TARDANZA" :
        tipos.length === 1 && tipos[0] === "faltos" ? "_FALTOS" : "";
  const fileName = `REPORTE_ASISTENCIA${sufijo}_${now}.xlsx`;

  const buffer = await wb.xlsx.writeBuffer();
  saveAs(new Blob([buffer], { type: "application/octet-stream" }), fileName);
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
      const agente = document.getElementById("filterAgente")?.value || "";
      const local = document.getElementById("filterLocal")?.value || "";
      const tipos = getCheckedTipos(); // ['puntual','tardanza','faltos'] (multi)
      const desde = document.getElementById("filterDesde")?.value || "";
      const hasta = document.getElementById("filterHasta")?.value || "";

      buscarAsistencias({ agente, local, tipos, desde, hasta });
    });
  }

  if (btnExportar) {
    btnExportar.addEventListener("click", () => {
      const tipos = getCheckedTipos();
      exportarExcel(registrosActuales, tipos);
    });
  }
});
