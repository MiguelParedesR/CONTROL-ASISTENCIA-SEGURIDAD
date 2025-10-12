/* global ExcelJS, saveAs */
import { supabase } from "../../config.js";

// Util: obtener tbody
function getTbody() {
  return document.querySelector("#tablaExcel tbody");
}

let registrosActuales = []; // mezcla: asistencias + faltos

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
   Helpers de fecha/turno
=========================== */
function toDateObj(iso) {
  const [y, m, d] = (iso || "").split("-").map(Number);
  if (!y || !m || !d) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt;
}
function addDaysISO(iso, delta) {
  const dt = toDateObj(iso);
  if (!dt) return iso;
  dt.setUTCDate(dt.getUTCDate() + delta);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function eachDateISO(desde, hasta) {
  if (!desde || !hasta) return [];
  let cur = desde;
  const arr = [];
  while (cur <= hasta) {
    arr.push(cur);
    cur = addDaysISO(cur, 1);
  }
  return arr;
}
function dowFromISO(iso) {
  const dt = toDateObj(iso);
  if (!dt) return 0;
  return dt.getUTCDay(); // 0..6
}
function turnoCodigoPorHora(hora) {
  if (!hora || hora.length < 5) return "DIA";
  const h = hora.slice(0, 5);
  return (h >= "19:00" || h < "07:00") ? "NOCHE" : "DIA";
}
/** fechaTurno = fecha_ingreso si hora >= 07:00, si no => fecha-1 (madrugada) */
function fechaTurno(fechaISO, horaHHMM) {
  return (horaHHMM && horaHHMM < "07:00") ? addDaysISO(fechaISO, -1) : fechaISO;
}

/* ===========================
   Catálogo reglas esperadas por día/turno + horarios de turno
=========================== */
async function cargarPuestosEsperadosPorDiaTurno(localFiltro = "") {
  const { data: locales, error: eLoc } = await supabase
    .from("locales")
    .select("id, codigo");
  if (eLoc) throw eLoc;

  const { data: turnos, error: eTb } = await supabase
    .from("turnos_base")
    .select("id, codigo, hora_inicio, hora_fin");
  if (eTb) throw eTb;

  const turnoIdTo = {};
  const turnosTimes = {};
  (turnos || []).forEach(t => {
    turnoIdTo[t.id] = t.codigo;
    turnosTimes[t.codigo] = {
      hora_inicio: (t.hora_inicio || "").slice(0, 5),
      hora_fin: (t.hora_fin || "").slice(0, 5)
    };
  });

  const { data: puestos, error: ePs } = await supabase
    .from("puestos_servicio")
    .select("id, local_id, nombre, activo");
  if (ePs) throw ePs;

  const { data: reglas, error: eRg } = await supabase
    .from("reglas_horario_puesto")
    .select("puesto_id, dia_semana, turno_base_id");
  if (eRg) throw eRg;

  const localIdToCodigo = {};
  (locales || []).forEach(l => {
    localIdToCodigo[l.id] = l.codigo;
  });

  const expected = {};
  function ensurePath(localCodigo, dow, turnoCod) {
    if (!expected[localCodigo]) expected[localCodigo] = {};
    if (!expected[localCodigo][dow]) expected[localCodigo][dow] = {};
    if (!expected[localCodigo][dow][turnoCod]) expected[localCodigo][dow][turnoCod] = new Set();
    return expected[localCodigo][dow][turnoCod];
  }

  const puestoInfo = {};
  (puestos || []).forEach(p => {
    const localCodigo = localIdToCodigo[p.local_id];
    if (!localCodigo) return;
    puestoInfo[p.id] = { localCodigo, nombre: p.nombre, activo: !!p.activo };
  });

  (reglas || []).forEach(r => {
    const p = puestoInfo[r.puesto_id];
    const turnoCod = turnoIdTo[r.turno_base_id];
    if (!p || !turnoCod) return;
    if (!p.activo) return;
    if (localFiltro && p.localCodigo !== localFiltro) return;
    const set = ensurePath(p.localCodigo, r.dia_semana, turnoCod);
    set.add(p.nombre);
  });

  return { expected, turnosTimes };
}

/* ===========================
   Convertir asistencias a registros UI + cobertura
=========================== */
function mapAsistenciasToRegistros(asistencias, empresasDict) {
  const registros = [];
  const cobertura = new Set();

  (asistencias || []).forEach(a => {
    const usuario = a.usuarios;
    const empresaNombre = usuario?.empresa_id
      ? (empresasDict[usuario.empresa_id] || "Sin empresa asignada")
      : "Sin empresa asignada";

    const turno = a.turno_codigo || turnoCodigoPorHora(a.hora_ingreso || "");
    const fTurno = fechaTurno(a.fecha_ingreso, (a.hora_ingreso || "").slice(0, 5));
    const puntualidad = a.estado_ingreso === "tardanza" ? "Tardanza" : "Puntual";

    registros.push({
      _tipo: "asistencia",
      Nombre: usuario?.nombre || "Desconocido",
      DNI: usuario?.dni || "-",
      Empresa: empresaNombre,
      Local: a.local || "-",
      Turno: turno,
      Puesto: a.puesto || "-",
      Fecha: a.fecha_ingreso || "-",
      "Hora Entrada": a.hora_ingreso || "-",
      "Hora Salida": a.hora_salida || "-",
      Puntualidad: puntualidad,
      _fTurno: fTurno
    });

    const key = `${fTurno}|${turno}|${a.local}|${a.puesto}`;
    cobertura.add(key);
  });

  return { registros, cobertura };
}

/* ===========================
   Construir faltos
=========================== */
function construirFaltos({ expected, turnosTimes, fechas, localSel, cobertura }) {
  const faltos = [];
  fechas.forEach(fecha => {
    const dow = dowFromISO(fecha);
    const locals = localSel ? [localSel] : Object.keys(expected);
    locals.forEach(localCod => {
      const dowMap = expected[localCod]?.[dow];
      if (!dowMap) return;
      ["DIA", "NOCHE"].forEach(turno => {
        const puestosSet = dowMap[turno];
        if (!puestosSet) return;
        const hi = turnosTimes[turno]?.hora_inicio || "";
        const hf = turnosTimes[turno]?.hora_fin || "";
        puestosSet.forEach(puestoNombre => {
          const key = `${fecha}|${turno}|${localCod}|${puestoNombre}`;
          if (!cobertura.has(key)) {
            faltos.push({
              _tipo: "falto",
              Nombre: "",
              DNI: "",
              Empresa: "",
              Local: localCod,
              Turno: turno,
              Puesto: puestoNombre,
              Fecha: fecha,
              "Hora Entrada": hi,
              "Hora Salida": hf,
              Puntualidad: "Falto",
              _fTurno: fecha
            });
          }
        });
      });
    });
  });
  return faltos;
}

/* ===========================
   Buscar asistencias + faltos
=========================== */
export async function buscarAsistencias({ agente, local, tipo, desde, hasta }) {
  const tbody = getTbody();
  try {
    let query = supabase.from("asistencias").select(`
      id, fecha_ingreso, hora_ingreso, hora_salida, local, puesto,
      estado_ingreso, turno_codigo,
      usuarios!asistencias_usuario_id_fkey ( nombre, dni, empresa_id )
    `);
    if (local) query = query.eq("local", local);
    if (tipo && tipo !== "falto") query = query.eq("estado_ingreso", tipo);
    if (desde && hasta) query = query.gte("fecha_ingreso", desde).lte("fecha_ingreso", hasta);

    const { data: asistencias, error } = await query;
    if (error) throw error;

    const { data: empresas, error: errorEmpresas } = await supabase
      .from("empresas")
      .select("id, nombre");
    if (errorEmpresas) throw errorEmpresas;

    const empresasDict = {};
    (empresas || []).forEach(e => empresasDict[e.id] = e.nombre);

    const { registros: registrosAsis, cobertura } = mapAsistenciasToRegistros(asistencias, empresasDict);
    const { expected, turnosTimes } = await cargarPuestosEsperadosPorDiaTurno(local || "");

    let fechas = [];
    if (desde && hasta) fechas = eachDateISO(desde, hasta);
    else {
      const fechasSet = new Set(registrosAsis.map(r => r._fTurno).filter(Boolean));
      fechas = Array.from(fechasSet).sort();
    }

    const faltos = construirFaltos({ expected, turnosTimes, fechas, localSel: local || "", cobertura });

    let registros = [];
    if (tipo === "falto") registros = faltos;
    else if (tipo === "puntual") registros = registrosAsis.filter(r => r.Puntualidad === "Puntual");
    else if (tipo === "tardanza") registros = registrosAsis.filter(r => r.Puntualidad === "Tardanza");
    else registros = [...registrosAsis, ...faltos];

    // 🔧 FIX filtro por agente (ya no da ReferenceError)
    if (agente) {
      const texto = agente.toLowerCase();
      registros = registros.filter(r =>
        r._tipo !== "falto" &&
        (r.Nombre.toLowerCase().includes(texto) || (r.DNI || "").includes(texto))
      );
    }

    registros.sort((a, b) => {
      const k1 = `${a._fTurno || a.Fecha}|${a.Turno}|${a.Local}|${a.Puesto}|${a["Hora Entrada"] || ""}`;
      const k2 = `${b._fTurno || b.Fecha}|${b.Turno}|${b.Local}|${b.Puesto}|${b["Hora Entrada"] || ""}`;
      return k1.localeCompare(k2);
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
   Pintar tabla
=========================== */
function llenarTabla(registros) {
  const tbody = getTbody();
  if (!tbody) return;
  tbody.innerHTML = "";
  if (!registros || registros.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10">No hay registros</td></tr>`;
    return;
  }

  registros.forEach(r => {
    const isFalto = r._tipo === "falto";
    const claseEstado =
      r.Puntualidad === "Tardanza" ? "estado-tardanza"
        : r.Puntualidad === "Falto" ? "estado-tardanza"
          : "estado-puntual";

    const tr = document.createElement("tr");
    if (isFalto) tr.className = "row-falto";
    tr.innerHTML = `
      <td>${r.Nombre || ""}</td>
      <td>${r.DNI || ""}</td>
      <td>${r.Empresa || ""}</td>
      <td>${r.Local || ""}</td>
      <td>${r.Turno || ""}</td>
      <td>${r.Puesto || ""}</td>
      <td>${r.Fecha || ""}</td>
      <td>${r["Hora Entrada"] || ""}</td>
      <td>${r["Hora Salida"] || ""}</td>
      <td><span class="badge ${claseEstado}">${r.Puntualidad}</span></td>`;
    tbody.appendChild(tr);
  });
}

/* ===========================
   Exportar Excel (ExcelJS)
=========================== */
export async function exportarExcel(registros, filtroTipo) {
  if (!registros || registros.length === 0) return;
  let data = registros;
  if (filtroTipo === "puntual") data = registros.filter(r => r._tipo !== "falto" && r.Puntualidad === "Puntual");
  if (filtroTipo === "tardanza") data = registros.filter(r => r._tipo !== "falto" && r.Puntualidad === "Tardanza");
  if (filtroTipo === "falto") data = registros.filter(r => r._tipo === "falto");

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Asistencias", { views: [{ state: "frozen", ySplit: 3 }] });

  ws.addRow([]);
  ws.mergeCells("A2:J2");
  const titleCell = ws.getCell("A2");
  titleCell.value = "REPORTE ASISTENCIA";
  titleCell.alignment = { horizontal: "center", vertical: "middle" };
  titleCell.font = { size: 14, bold: true };

  const headers = [
    "Nombre", "DNI", "Empresa", "Local", "Turno",
    "Puesto", "Fecha", "Hora Entrada", "Hora Salida", "Puntualidad"
  ];
  ws.addRow(headers);
  const headerRow = ws.getRow(3);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4A90E2" } };
  headerRow.alignment = { horizontal: "center", vertical: "middle" };

  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: headers.length } };
  const borderThin = { style: "thin", color: { argb: "FFE0E0E0" } };

  data.forEach(r => {
    const isFalto = r._tipo === "falto";
    const row = ws.addRow([
      r.Nombre || "", r.DNI || "", r.Empresa || "", r.Local || "",
      r.Turno || "", r.Puesto || "", r.Fecha || "",
      r["Hora Entrada"] || "", r["Hora Salida"] || "", r.Puntualidad || ""
    ]);
    row.alignment = { horizontal: "center", vertical: "middle" };
    const idx = row.number;
    for (let c = 1; c <= headers.length; c++) {
      const cell = ws.getRow(idx).getCell(c);
      cell.border = { top: borderThin, left: borderThin, bottom: borderThin, right: borderThin };
      if (isFalto) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFE5E5" } };
        cell.font = { bold: true, color: { argb: "FFB71C1C" } };
      }
    }
    if (!isFalto) {
      const estadoCell = row.getCell(10);
      if (r.Puntualidad === "Tardanza") {
        estadoCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFCDD2" } };
        estadoCell.font = { bold: true, color: { argb: "FFB71C1C" } };
      } else {
        estadoCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFC8E6C9" } };
        estadoCell.font = { bold: true, color: { argb: "FF1B5E20" } };
      }
    }
  });

  ws.columns = [22, 12, 22, 10, 10, 18, 12, 14, 14, 12].map(w => ({ width: w }));
  for (let c = 1; c <= headers.length; c++) {
    headerRow.getCell(c).border = { top: borderThin, left: borderThin, bottom: borderThin, right: borderThin };
  }

  const now = new Date().toISOString().split("T")[0];
  let sufijo = "";
  if (filtroTipo === "puntual") sufijo = "_PUNTUALIDAD";
  else if (filtroTipo === "tardanza") sufijo = "_TARDANZA";
  else if (filtroTipo === "falto") sufijo = "_FALTO";
  const fileName = `REPORTE_ASISTENCIA${sufijo}_${now}.xlsx`;
  const buffer = await wb.xlsx.writeBuffer();
  saveAs(new Blob([buffer], { type: "application/octet-stream" }), fileName);
}

/* ===========================
   Dropdown Puntualidad
=========================== */
function wireSelectlike() {
  const root = document.getElementById("tipoSelectlike");
  if (!root) return;
  const toggle = document.getElementById("tipoToggle");
  const panel = document.getElementById("tipoPanel");
  const summary = document.getElementById("tipoSummary");

  function currentLabel() {
    const checked = panel.querySelector('input[name="tipoRad"]:checked');
    if (!checked) return "Todos";
    const lab = panel.querySelector(`label[for="${checked.id}"]`);
    return lab ? lab.textContent : "Todos";
  }
  function closePanel() { root.classList.remove("open"); }

  toggle.addEventListener("click", e => {
    e.stopPropagation();
    root.classList.toggle("open");
  });
  panel.addEventListener("change", () => {
    summary.textContent = currentLabel();
    closePanel();
  });
  document.addEventListener("click", e => {
    if (!root.contains(e.target)) closePanel();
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
