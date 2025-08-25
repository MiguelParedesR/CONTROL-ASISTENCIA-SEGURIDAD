// Inicializar Supabase
const { createClient } = supabase;
const supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Contenedor de tarjetas
const tarjetasLocales = document.getElementById("tarjetasLocales");

// Función para cargar el resumen de agentes activos
async function cargarTarjetas() {
  const hoy = new Date().toISOString().split("T")[0];

  const { data: asistencias, error } = await supabaseClient
    .from("asistencias")
    .select("id, local, hora_ingreso, hora_salida")
    .eq("fecha_ingreso", hoy);

  if (error) {
    console.error("Error al cargar tarjetas:", error);
    return;
  }

  // Contar activos por local
  const conteo = { TPP1: 0, TPP2: 0, TPP3: 0, TPP4: 0 };

  asistencias.forEach(a => {
    if (a.hora_ingreso && !a.hora_salida && conteo[a.local] !== undefined) {
      conteo[a.local]++;
    }
  });

  // Renderizar tarjetas
  tarjetasLocales.innerHTML = `
    <div class="tarjeta tpp1"><h2>TPP1</h2><p>${conteo.TPP1}</p></div>
    <div class="tarjeta tpp2"><h2>TPP2</h2><p>${conteo.TPP2}</p></div>
    <div class="tarjeta tpp3"><h2>TPP3</h2><p>${conteo.TPP3}</p></div>
    <div class="tarjeta tpp4"><h2>TPP4</h2><p>${conteo.TPP4}</p></div>
  `;
}

// Escuchar cambios en tiempo real
supabaseClient
  .channel("asistencias-tarjetas")
  .on("postgres_changes", { event: "*", schema: "public", table: "asistencias" }, () => {
    cargarTarjetas();
  })
  .subscribe();

// Ejecutar al cargar la página
document.addEventListener("DOMContentLoaded", cargarTarjetas);