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
  // getUTCDay to avoid tz drift (0..6)
  return dt.getUTCDay();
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
   Catálogo reglas esperadas por día/turno
   Estructura que necesitamos:
   expected[localCodigo][dia_semana][turnoCodigo] = Set(puestoNombre)
=========================== */
async function cargarPuestosEsperadosPorDiaTurno(localFiltro = "") {
  // locales
  const { data: locales, error: eLoc } = await supabase
    .from("locales")
    .select("id, codigo");
  if (eLoc) throw eLoc;

  // turnos_base
  const { data: turnos, error: eTb } = await supabase
    .from("turnos_base")
    .select("id, codigo");
  if (eTb) throw eTb;
  const turnoIdToCodigo = {};
  (turnos || []).forEach(t => turnoIdToCodigo[t.id] = t.codigo);

  // puestos
  const { data: puestos, error: ePs } = await supabase
    .from("puestos_servicio")
    .select("id, local_id, nombre, activo");
  if (ePs) throw ePs;

  // reglas
  const { data: reglas, error: eRg } = await supabase
    .from("reglas_horario_puesto")
    .select("puesto_id, dia_semana, turno_base_id");
  if (eRg) throw eRg;

  const localIdToCodigo = {};
  const codigoToLocalId = {};
  (locales || []).forEach(l => {
    localIdToCodigo[l.id] = l.codigo;
    codigoToLocalId[l.codigo] = l.id;
  });

  // Build expected map
  const expected = {}; // expected[localCodigo][dow][turnoCodigo] = Set(puestoNombre)
  function ensurePath(localCodigo, dow, turnoCod) {
    if (!expected[localCodigo]) expected[localCodigo] = {};
    if (!expected[localCodigo][dow]) expected[localCodigo][dow] = {};
    if (!expected[localCodigo][dow][turnoCod]) expected[localCodigo][dow][turnoCod] = new Set();
    return expected[localCodigo][dow][turnoCod];
  }

  // puestoId -> (localCodigo, nombre, activo)
  const puestoInfo = {};
  (puestos || []).forEach(p => {
    const localCodigo = localIdToCodigo[p.local_id];
    if (!localCodigo) return;
    puestoInfo[p.id] = { localCodigo, nombre: p.nombre, activo: !!p.activo };
  });

  (reglas || []).forEach(r => {
    const p = puestoInfo[r.puesto_id];
    const turnoCod = turnoIdToCodigo[r.turno_base_id];
    if (!p || !turnoCod) return;
    if (!p.activo) return;
    // Filtrar por local si se pidió
    if (localFiltro && p.localCodigo !== localFiltro) return;
    const set = ensurePath(p.localCodigo, r.dia_semana, turnoCod);
    set.add(p.nombre);
  });

  return expected;
}

/* ===========================
   Convertir asistencias crudas a registros UI + índice de cobertura
=========================== */
function mapAsistenciasToRegistros(asistencias, empresasDict) {
  const registros = [];
  const cobertura = new Set(); // keys: fechaTurno|turno|local|puesto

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
   Construir faltos en base a expected & cobertura
=========================== */
function construirFaltos({ expected, fechas, localSel, cobertura }) {
  const faltos = []; // registros UI con _tipo="falto"

  fechas.forEach(fecha => {
    const dow = dowFromISO(fecha);
    const locals = localSel ? [localSel] : Object.keys(expected);
    locals.forEach(localCod => {
      const dowMap = expected[localCod]?.[dow];
      if (!dowMap) return;

      ["DIA", "NOCHE"].forEach(turno => {
        const puestosSet = dowMap[turno];
        if (!puestosSet) return;

        puestosSet.forEach(puestoNombre => {
          const key = `${fecha}|${turno}|${localCod}|${puestoNombre}`;
          if (!cobertura.has(key)) {
            // No hubo cobertura → FALTO
            faltos.push({
              _tipo: "falto",
              _fTurno: fecha,
              Nombre: "",       // lo dejamos vacío para UI; en Excel se combinará
              DNI: "",
              Empresa: "",
              Local: localCod,
              Turno: turno,
              Puesto: puestoNombre,
              Fecha: fecha,
              "Hora Entrada": "",
              "Hora Salida": "",
              Puntualidad: "Faltos"
            });
          }
        });
      });
    });
  });

  return faltos;
}

/* ===========================
   Buscar asistencias + faltos según filtros
=========================== */
export async function buscarAsistencias({ agente, local, tipo, desde, hasta }) {
  const tbody = getTbody();
  try {
    // 1) Asistencias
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
    if (tipo && tipo !== "faltos") query = query.eq("estado_ingreso", tipo);
    if (desde && hasta) query = query.gte("fecha_ingreso", desde).lte("fecha_ingreso", hasta);

    const { data: asistencias, error } = await query;
    if (error) throw error;

    // 2) Empresas
    const { data: empresas, error: errorEmpresas } = await supabase
      .from("empresas")
      .select("id, nombre");
    if (errorEmpresas) throw errorEmpresas;

    const empresasDict = {};
    (empresas || []).forEach((e) => (empresasDict[e.id] = e.nombre));

    // 3) Map asistencias a registros y cobertura
    const { registros: registrosAsis, cobertura } = mapAsistenciasToRegistros(asistencias, empresasDict);

    // 4) Expected por día/turno a partir de reglas
    const expected = await cargarPuestosEsperadosPorDiaTurno(local || "");

    // Fechas del rango (si no hay, deduzco de asistencias)
    let fechas = [];
    if (desde && hasta) {
      fechas = eachDateISO(desde, hasta);
    } else {
      const fechasSet = new Set(registrosAsis.map(r => r._fTurno).filter(Boolean));
      fechas = Array.from(fechasSet).sort();
    }

    // 5) Construir faltos
    const faltos = construirFaltos({ expected, fechas, localSel: local || "", cobertura });

    // 6) Unir según filtro "tipo"
    let registros = [];
    if (tipo === "faltos") {
      registros = faltos;
    } else if (tipo === "puntual") {
      registros = registrosAsis.filter(r => r.Puntualidad === "Puntual");
    } else if (tipo === "tardanza") {
      registros = registrosAsis.filter(r => r.Puntualidad === "Tardanza");
    } else {
      registros = [...registrosAsis, ...faltos];
    }

    // 7) Filtro por agente (nombre o DNI) — aplica solo a asistencias reales
    if (agente) {
      const texto = agente.toLowerCase();
      registros = registros.filter(
        (r) => r._tipo === "falto" ? true :
          (r.Nombre.toLowerCase().includes(texto) || (r.DNI || "").includes(texto))
      );
    }

    // 8) Orden consistente (fechaTurno/turno/local/puesto/hora)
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
   Pintar tabla con badges y filas FALTO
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
    if (r._tipo === "falto") {
      const tr = document.createElement("tr");
      tr.className = "row-falto";
      tr.innerHTML = `
        <td class="faltotxt" colspan="6">FALTO – ${r.Local} – ${r.Turno} – ${r.Puesto}</td>
        <td>${r.Fecha}</td>
        <td></td>
        <td></td>
        <td><span class="badge estado-tardanza">Faltos</span></td>
      `;
      tbody.appendChild(tr);
      return;
    }

    const claseEstado =
      r.Puntualidad === "Tardanza" ? "estado-tardanza" : "estado-puntual";

    const fila = document.createElement("tr");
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
   – incluye “FALTO + PUESTO” con celdas combinadas y rojo
=========================== */
export async function exportarExcel(registros, filtroTipo) {
  if (!registros || registros.length === 0) return;

  // Filtro (Todos / puntual / tardanza / faltos)
  let data = registros;
  if (filtroTipo === "puntual") data = registros.filter((r) => r._tipo !== "falto" && r.Puntualidad === "Puntual");
  if (filtroTipo === "tardanza") data = registros.filter((r) => r._tipo !== "falto" && r.Puntualidad === "Tardanza");
  if (filtroTipo === "faltos") data = registros.filter((r) => r._tipo === "falto");

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Asistencias", {
    views: [{ state: "frozen", ySplit: 3 }],
  });

  // Fila 1: vacía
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

  // Autofiltro
  ws.autoFilter = {
    from: { row: 3, column: 1 },
    to: { row: 3, column: headers.length }
  };

  const borderThin = { style: "thin", color: { argb: "FFE0E0E0" } };

  // Datos
  data.forEach((r) => {
    if (r._tipo === "falto") {
      // Fila FALTO con celdas combinadas tipo “A..F”
      const row = ws.addRow([
        `FALTO – ${r.Local} – ${r.Turno} – ${r.Puesto}`,
        "", "", "", "", "",
        r.Fecha, "", "", "Faltos"
      ]);
      // Merge A..F
      const idx = row.number;
      ws.mergeCells(`A${idx}:F${idx}`);

      // Estilos: rojo en toda la fila
      for (let c = 1; c <= headers.length; c++) {
        const cell = ws.getRow(idx).getCell(c);
        cell.alignment = { horizontal: "center", vertical: "middle" };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFE5E5" } };
        cell.font = { bold: true, color: { argb: "FFB71C1C" } };
        cell.border = { top: borderThin, left: borderThin, bottom: borderThin, right: borderThin };
      }
      return;
    }

    const row = ws.addRow([
      r.Nombre, r.DNI, r.Empresa, r.Local, r.Turno,
      r.Puesto, r.Fecha, r["Hora Entrada"], r["Hora Salida"], r.Puntualidad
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

    // Bordes
    const idx = row.number;
    for (let c = 1; c <= headers.length; c++) {
      ws.getRow(idx).getCell(c).border = {
        top: borderThin, left: borderThin, bottom: borderThin, right: borderThin
      };
    }
  });

  // Anchos de columnas: afinados a la captura
  const widths = [22, 12, 22, 10, 10, 18, 12, 14, 14, 14];
  ws.columns = widths.map((w) => ({ width: w }));

  // Bordes de encabezado
  for (let c = 1; c <= headers.length; c++) {
    headerRow.getCell(c).border = {
      top: borderThin, left: borderThin, bottom: borderThin, right: borderThin
    };
  }

  // Descargar
  const now = new Date().toISOString().split("T")[0];
  let sufijo = "";
  if (filtroTipo === "puntual") sufijo = "_PUNTUALIDAD";
  else if (filtroTipo === "tardanza") sufijo = "_TARDANZA";
  else if (filtroTipo === "faltos") sufijo = "_FALTOS";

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
