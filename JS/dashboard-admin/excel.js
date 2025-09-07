import { supabase } from "../../config.js";

// Variables globales
const tbody = document.querySelector("#tablaExcel tbody");
let registrosActuales = [];

// 🎯 Buscar asistencias según filtros
export async function buscarAsistencias({ dia, agente, local, desde, hasta }) {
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
    if (desde && hasta) query = query.gte("fecha_ingreso", desde).lte("fecha_ingreso", hasta);

    const { data: asistencias, error } = await query;
    if (error) throw error;

    const { data: empresas, error: errorEmpresas } = await supabase
      .from("empresas")
      .select("id, nombre");
    if (errorEmpresas) throw errorEmpresas;

    const empresasDict = {};
    empresas.forEach(e => (empresasDict[e.id] = e.nombre));

    let registros = asistencias.map(a => {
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
        Estado: a.hora_ingreso && !a.hora_salida ? "Activo" : "Finalizado"
      };
    });

    if (agente) {
      const texto = agente.toLowerCase();
      registros = registros.filter(r =>
        r.Nombre.toLowerCase().includes(texto) || r.DNI.includes(texto)
      );
    }

    registros.sort((a, b) => {
      if (a["Hora Entrada"] === "-" && b["Hora Entrada"] !== "-") return 1;
      if (b["Hora Entrada"] === "-" && a["Hora Entrada"] !== "-") return -1;
      if (a["Hora Entrada"] !== b["Hora Entrada"]) return a["Hora Entrada"].localeCompare(b["Hora Entrada"]);
      return a.Local.localeCompare(b.Local);
    });

    registrosActuales = registros;
    llenarTabla(registros);

    return registros;
  } catch (err) {
    console.error("❌ Error al buscar asistencias:", err);
    tbody.innerHTML = `<tr><td colspan="9">Error cargando registros</td></tr>`;
    return [];
  }
}

// 🎯 Llenar tabla en HTML
function llenarTabla(registros) {
  tbody.innerHTML = "";
  if (registros.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9">No hay registros</td></tr>`;
    return;
  }

  registros.forEach(r => {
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

// 🎯 Exportar Excel con formato atractivo
export function exportarExcel(registros) {
  if (!registros || registros.length === 0) return;

  // Crear workbook y worksheet
  const wb = XLSX.utils.book_new();
  const ws_data = [
    [], // fila vacía para el título
    ["REPORTE ASISTENCIA"], // título centrado
    [], // fila vacía
    Object.keys(registros[0]), // encabezados
    ...registros.map(r => Object.values(r))
  ];

  const ws = XLSX.utils.aoa_to_sheet(ws_data);

  // Ajustar ancho de columnas
  const colWidths = Object.keys(registros[0]).map(() => ({ wch: 20 }));
  ws["!cols"] = colWidths;

  // Merge para el título
  ws["!merges"] = [{ s: { r: 1, c: 0 }, e: { r: 1, c: Object.keys(registros[0]).length - 1 } }];

  // Agregar workbook
  XLSX.utils.book_append_sheet(wb, ws, "Asistencias");

  // Descargar archivo
  XLSX.writeFile(wb, `REPORTE_ASISTENCIA_${new Date().toISOString().split("T")[0]}.xlsx`);
}

// 🎯 Inicialización de botones
document.addEventListener("DOMContentLoaded", () => {
  const btnBuscar = document.getElementById("btnBuscar");
  const btnExportar = document.getElementById("btnExportar");

  btnBuscar.addEventListener("click", () => {
    const dia = document.getElementById("filterDia").value;
    const agente = document.getElementById("filterAgente").value;
    const local = document.getElementById("filterLocal").value;
    const desde = document.getElementById("filterDesde").value;
    const hasta = document.getElementById("filterHasta").value;

    buscarAsistencias({ dia, agente, local, desde, hasta });
  });

  btnExportar.addEventListener("click", () => exportarExcel(registrosActuales));
});
