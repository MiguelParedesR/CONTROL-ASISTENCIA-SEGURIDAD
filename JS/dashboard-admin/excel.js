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
    const href = (a.getAttribute("href") || "").split("/").pop();
    if (href === current) {
      a.classList.add("active");
    } else {
      a.classList.remove("active");
    }
  });
}

/* ===========================
   Utilidades de fecha
=========================== */
function monthToRange(yyyyMM) {
  if (!yyyyMM) return { desde: "", hasta: "" };
  const [y, m] = yyyyMM.split("-").map(Number);
  const desde = `${yyyyMM}-01`;
  const last = new Date(y, m, 0).getDate();
  const hasta = `${yyyyMM}-${String(last).padStart(2, "0")}`;
  return { desde, hasta };
}

/* ===========================
   Buscar asistencias según filtros
=========================== */
export async function buscarAsistencias({
  dia,
  agente,
  local,
  desde,
  hasta,
  clasificacion, // "puntual" | "tardanza" | ""
  mes,           // "YYYY-MM"
} = {}) {
  const tbody = getTbody();
  try {
    // Si hay rango explícito, tiene prioridad; si no, usar día o mes
    if ((!desde || !hasta) && dia) {
      desde = dia;
      hasta = dia;
    } else if ((!desde || !hasta) && mes) {
      const r = monthToRange(mes);
      desde = r.desde;
      hasta = r.hasta;
    }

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

    if (local) query = query.eq("local", local);

    if (desde && hasta) {
      query = query.gte("fecha_ingreso", desde).lte("fecha_ingreso", hasta);
    } else if (dia) {
      query = query.eq("fecha_ingreso", dia);
    }

    if (clasificacion === "puntual" || clasificacion === "tardanza") {
      query = query.eq("estado_ingreso", clasificacion);
    }

    const { data: asistencias, error } = await query.order("fecha_ingreso", { ascending: true }).order("hora_ingreso", { ascending: true });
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

      const clasif = a.estado_ingreso === "tardanza" ? "Tardanza" : "Puntual";

      return {
        Nombre: usuario?.nombre || "Desconocido",
        DNI: usuario?.dni || "-",
        Empresa: empresaNombre,
        Local: a.local || "-",
        Puesto: a.puesto || "-",
        Fecha: a.fecha_ingreso || "-",
        "Hora Entrada": a.hora_ingreso || "-",
        "Hora Salida": a.hora_salida || "-",
        Clasificación: clasif,
      };
    });

    // Filtro por agente (nombre o DNI)
    if (agente) {
      const texto = agente.toLowerCase().trim();
      registros = registros.filter(
        (r) => r.Nombre.toLowerCase().includes(texto) || r.DNI.includes(texto)
      );
    }

    // Orden: Fecha -> Hora Entrada -> Local
    registros.sort((a, b) => {
      if (a.Fecha !== b.Fecha) return a.Fecha.localeCompare(b.Fecha);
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
    const isLate = r["Clasificación"] === "Tardanza";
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
      <td class="${isLate ? "tardanza" : "puntual"}">
        <span class="pill ${isLate ? "pill-tardanza" : "pill-puntual"}">
          ${r["Clasificación"]}
        </span>
      </td>
    `;
    tbody.appendChild(fila);
  });
}

/* ===========================
   Exportar Excel (con estilos)
   — Genera un .xls (Excel-HTML) para preservar color rojo en “Tardanza”.
=========================== */
export function exportarExcel(registros) {
  if (!registros || registros.length === 0) return;

  const title = "REPORTE ASISTENCIA";
  const headers = [
    "Nombre",
    "DNI",
    "Empresa",
    "Local",
    "Puesto",
    "Fecha",
    "Hora Entrada",
    "Hora Salida",
    "Clasificación",
  ];

  // Construimos tabla HTML con estilos inline para que Excel mantenga colores
  let html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office"
          xmlns:x="urn:schemas-microsoft-com:office:excel"
          xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="UTF-8">
      <style>
        table { border-collapse: collapse; }
        th, td { border: 1px solid #999; padding: 6px 8px; text-align: center; font-family: Arial, sans-serif; }
        th { background: #e5effa; font-weight: 700; }
        .late { color: #b91c1c; font-weight: 700; } /* rojo obligatorio */
        .ok { color: #166534; font-weight: 700; }
      </style>
    </head>
    <body>
      <table>
        <tr><th colspan="${headers.length}" style="font-size:16px;">${title}</th></tr>
        <tr>${headers.map(h => `<th>${h}</th>`).join("")}</tr>
  `;

  registros.forEach((r) => {
    const isLate = r["Clasificación"] === "Tardanza";
    html += `
      <tr>
        <td>${r.Nombre || ""}</td>
        <td>${r.DNI || ""}</td>
        <td>${r.Empresa || ""}</td>
        <td>${r.Local || ""}</td>
        <td>${r.Puesto || ""}</td>
        <td>${r.Fecha || ""}</td>
        <td>${r["Hora Entrada"] || ""}</td>
        <td>${r["Hora Salida"] || ""}</td>
        <td class="${isLate ? "late" : "ok"}">${r["Clasificación"] || ""}</td>
      </tr>
    `;
  });

  html += `
      </table>
    </body></html>
  `;

  const blob = new Blob([html], { type: "application/vnd.ms-excel;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `REPORTE_ASISTENCIA_${new Date().toISOString().split("T")[0]}.xls`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/* ===========================
   Init
=========================== */
document.addEventListener("DOMContentLoaded", () => {
  wireSidebarToggles();
  setActiveSidebarLink();

  const btnBuscar = document.getElementById("btnBuscar");
  const btnExportar = document.getElementById("btnExportar");
  const btnLimpiar = document.getElementById("btnLimpiar");

  if (btnBuscar) {
    btnBuscar.addEventListener("click", () => {
      const dia = document.getElementById("filterDia")?.value || "";
      const agente = document.getElementById("filterAgente")?.value || "";
      const local = document.getElementById("filterLocal")?.value || "";
      const desde = document.getElementById("filterDesde")?.value || "";
      const hasta = document.getElementById("filterHasta")?.value || "";
      const mes = document.getElementById("filterMes")?.value || "";
      const clasificacion =
        document.querySelector('input[name="clasif"]:checked')?.value || "";

      buscarAsistencias({ dia, agente, local, desde, hasta, clasificacion, mes });
    });
  }

  if (btnExportar) {
    btnExportar.addEventListener("click", () => exportarExcel(registrosActuales));
  }

  if (btnLimpiar) {
    btnLimpiar.addEventListener("click", () => {
      document.getElementById("filterAgente").value = "";
      document.getElementById("filterLocal").value = "";
      document.getElementById("filterDesde").value = "";
      document.getElementById("filterHasta").value = "";
      document.getElementById("filterDia").value = "";
      document.getElementById("filterMes").value = "";
      document.getElementById("clasifTodos").checked = true;
      getTbody().innerHTML = `<tr><td colspan="9">Sin resultados. Usa los filtros y pulsa “Buscar”.</td></tr>`;
      registrosActuales = [];
    });
  }

  // Estado inicial de la tabla
  getTbody().innerHTML = `<tr><td colspan="9">Sin resultados. Usa los filtros y pulsa “Buscar”.</td></tr>`;
});
