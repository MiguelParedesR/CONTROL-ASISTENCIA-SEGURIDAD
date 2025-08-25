import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://gimwlrxdfakqtqsvxmxv.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdpbXdscnhkZmFrcXRxc3Z4bXh2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTU5NzE3MzksImV4cCI6MjA3MTU0NzczOX0.J4XGNI9Iy_TEQTWShsMmgMerIWgmizMIL2dB-B1fDoc";
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const tablaBody = document.querySelector("#tablaExcel tbody");

// Botones
document.getElementById("btnBuscar").addEventListener("click", buscarAsistencias);
document.getElementById("btnExportar").addEventListener("click", exportarExcel);

async function buscarAsistencias() {
  let { data, error } = await supabase
    .from("asistencias")
    .select(`
      id, local, puesto, fecha_ingreso, hora_ingreso, hora_salida, estado_ingreso,
      usuario_id,
      usuarios (nombre, dni, empresa_id, empresas(nombre))
    `);

  if (error) {
    console.error(error);
    return;
  }

  // FILTRADO LOCAL
  const agente = document.getElementById("filterAgente").value.toLowerCase();
  const mes = document.getElementById("filterMes").value;
  const dia = document.getElementById("filterDia").value;
  const local = document.getElementById("filterLocal").value;
  const desde = document.getElementById("filterDesde").value;
  const hasta = document.getElementById("filterHasta").value;

  let resultados = data.filter(item => {
    const fecha = new Date(item.fecha_ingreso);

    let ok = true;
    if (agente && !(item.usuarios.nombre.toLowerCase().includes(agente) || item.usuarios.dni.includes(agente))) ok = false;
    if (mes && !(fecha.toISOString().slice(0,7) === mes)) ok = false;
    if (dia && !(fecha.toISOString().slice(0,10) === dia)) ok = false;
    if (local && item.local !== local) ok = false;
    if (desde && fecha < new Date(desde)) ok = false;
    if (hasta && fecha > new Date(hasta)) ok = false;
    return ok;
  });

  renderTabla(resultados);
}

function renderTabla(rows) {
  tablaBody.innerHTML = "";
  rows.forEach(r => {
    const estado = r.hora_salida ? "Finalizado" : "Activo / No cerró salida";
    tablaBody.innerHTML += `
      <tr>
        <td>${r.usuarios?.nombre || ""}</td>
        <td>${r.usuarios?.dni || ""}</td>
        <td>${r.usuarios?.empresas?.nombre || ""}</td>
        <td>${r.local}</td>
        <td>${r.puesto}</td>
        <td>${r.fecha_ingreso}</td>
        <td>${r.hora_ingreso}</td>
        <td>${r.hora_salida || "-"}</td>
        <td>${estado}</td>
      </tr>
    `;
  });
}

function exportarExcel() {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.table_to_sheet(document.getElementById("tablaExcel"));
  XLSX.utils.book_append_sheet(wb, ws, "Asistencias");
  XLSX.writeFile(wb, "asistencias.xlsx");
}
