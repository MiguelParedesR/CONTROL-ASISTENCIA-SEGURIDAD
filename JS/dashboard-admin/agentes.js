// AGENTES.JS

// Inicializar Supabase
const { createClient } = supabase;
const supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Función para cargar la tabla de agentes
async function cargarBusquedaAgentes() {
  const hoy = new Date().toISOString().split("T")[0];

  // 1. Obtener registros de asistencia del día actual
  const { data: asistencias, error } = await supabaseClient
    .from("asistencias")
    .select(`
      id,
      usuario_id,
      local,
      hora_ingreso,
      hora_salida,
      usuarios (
        nombre,
        empresa_id,
        empresas ( nombre )
      )
    `)
    .eq("fecha_ingreso", hoy);

  if (error) {
    console.error("Error al cargar asistencias:", error);
    return;
  }

  // 2. Transformar datos para la tabla visual
  const registros = asistencias.map(a => {
    let estadoTexto = "Finalizado";
    let estadoClase = "estado-finalizado";

    if (!a.hora_ingreso) {
      estadoTexto = "Sin ingreso";
      estadoClase = "estado-pendiente";
    } else if (a.hora_ingreso && !a.hora_salida) {
      estadoTexto = "Activo";
      estadoClase = "estado-activo";
    } else if (!a.hora_salida) {
      estadoTexto = "Activo / No cerró salida";
      estadoClase = "estado-error";
    }

    return {
      nombre: a.usuarios?.nombre || "Desconocido",
      local: a.local,
      empresa: a.usuarios?.empresas?.nombre || "N/A",
      horaEntrada: a.hora_ingreso || "-",
      horaSalida: a.hora_salida || "-",
      estadoTexto,
      estadoClase
    };
  });

  // 3. Pintar tabla en HTML
  const tbody = document.querySelector("#tablaAgentes tbody");
  tbody.innerHTML = "";
  if (registros.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6">No hay registros de asistencia hoy</td></tr>`;
  } else {
    registros.forEach(r => {
      const fila = `
        <tr>
          <td>${r.nombre}</td>
          <td>${r.local}</td>
          <td>${r.empresa}</td>
          <td>${r.horaEntrada}</td>
          <td>${r.horaSalida}</td>
          <td><span class="${r.estadoClase}">${r.estadoTexto}</span></td>
        </tr>`;
      tbody.innerHTML += fila;
    });
  }
}

// 4. Escuchar cambios en tiempo real
supabaseClient
  .channel("asistencias-cambios")
  .on(
    "postgres_changes",
    { event: "*", schema: "public", table: "asistencias" },
    payload => {
      console.log("Cambio detectado en asistencias:", payload);
      cargarBusquedaAgentes(); // refrescar tabla
    }
  )
  .subscribe();

// Ejecutar al cargar la página
document.addEventListener("DOMContentLoaded", cargarBusquedaAgentes);
