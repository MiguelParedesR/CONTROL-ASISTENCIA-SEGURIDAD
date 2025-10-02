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
   expected[localCodigo][dow][turnoCodigo] = Set(puestoNombre)
   turnosTimes[turnoCodigo] = { hora_inicio, hora_fin }
=========================== */
async function cargarPuestosEsperadosPorDiaTurno(localFiltro = "") {
  // locales
  const { data: locales, error: eLoc } = await supabase
    .from("locales")
    .select("id, codigo");
  if (eLoc) throw eLoc;

  // turnos_base (traemos hora_inicio/fin)
  const { data: turnos, error: eTb } = await supabase
    .from("turnos_base")
    .select("id, codigo, hora_inicio, hora_fin");
  if (eTb) throw eTb;

  const turnoIdTo = {};
  const turnosTimes = {};
  (turnos || []).forEach(t => {
    turnoIdTo[t.id] = t.codigo;
    turnosTimes[t.codigo] = {
      hora_inicio: (t.hora_inicio || "").slice(0,5),
      hora_fin: (t.hora_fin || "").slice(0,5)
    };
  });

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
    const turnoCod = turnoIdTo[r.turno_base_id];
    if (!p || !turnoCod) return;
    if (!p.activo) return;
    // Filtrar por local si se pidió
    if (localFiltro && p.localCodigo !== localFiltro) return;
    const set = ensurePath(p.localCodigo, r.dia_semana, turnoCod);
    set.add(p.nombre);
  });

  return { expected, turnosTimes };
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
    const fTurno = fechaTurno(a.fecha_ingreso, (a.hora_ingreso || "").slice(0,5));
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
function construirFaltos({ expected, turnosTimes, fechas, localSel, cobertura }) {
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

        const hi = turnosTimes[turno]?.hora_inicio || "";
        const hf = turnosTimes[turno]?.hora_fin || "";

        puestosSet.forEach(puestoNombre => {
          const key = `${fecha}|${turno}|${localCod}|${puestoNombre}`;
          if (!cobertura.has(key)) {
            // No hubo cobertura → FALTO (rellenar columnas)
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
    if (tipo && tipo !== "falto") query = query.eq("estado_ingreso", tipo);
    if (desde && hasta) query = query.gte("fecha_ingreso", desde).lte("fecha_ingreso", hasta);

    const { data: asistencias, error } = await query;
    if (error) throw error;

    // 2) Empresas
    const { data: empresas, error: errorEmpresas } = await supabase
      .from("empresas")
      .select("id, nombre");
    if (errorEmpresas) throw errorEmpresas;

    cons