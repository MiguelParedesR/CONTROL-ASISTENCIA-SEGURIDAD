
document.addEventListener("DOMContentLoaded", () => {

// Inicializar Supabase
const supabaseClient = supabase.createClient(
  "https://gimwlrxdfakqtqsvxmxv.supabase.co",
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdpbXdscnhkZmFrcXRxc3Z4bXh2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTU5NzE3MzksImV4cCI6MjA3MTU0NzczOX0.J4XGNI9Iy_TEQTWShsMmgMerIWgmizMIL2dB-B1fDoc"
);
  const btnIngreso = document.getElementById("btnIngreso");
  const btnSalida = document.getElementById("btnSalida");
  const localSelect = document.getElementById("local");
  const puestoInput = document.getElementById("puesto");
  const observacionInput = document.getElementById("observacion");
  const msgEl = document.getElementById("msg");
  const relojEl = document.getElementById("reloj");

  const modal = document.getElementById("modalSalida");
  const observacionSalidaInput = document.getElementById("observacionSalida");
  const operadorSelect = document.getElementById("operadorControl");
  const nuevoOperadorInput = document.getElementById("nuevoOperador");
  const btnConfirmarSalida = document.getElementById("btnConfirmarSalida");
  const btnCancelar = document.getElementById("btnCancelar");

  const usuario = JSON.parse(localStorage.getItem("admin"));
  if (!usuario) {
    alert("No hay usuario logueado");
    window.location.href = "login.html";
  }

  // Reloj
 function actualizarReloj() {
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Lima" }));
  const h = String(now.getHours()).padStart(2,'0');
  const m = String(now.getMinutes()).padStart(2,'0');
  const s = String(now.getSeconds()).padStart(2,'0');
  relojEl.textContent = `${h}:${m}:${s}`;
}
setInterval(actualizarReloj, 1000);
actualizarReloj();



  // Mostrar/ocultar input de nuevo operador
  operadorSelect.addEventListener("change", () => {
    nuevoOperadorInput.classList.toggle("hidden", operadorSelect.value !== "Otro");
  });

  // Verificar ingreso
  async function verificarIngreso() {
    const fechaHoy = new Date().toISOString().split("T")[0];
    const { data: asistencia } = await supabaseClient
      .from("asistencias")
      .select("*")
      .eq("usuario_id", usuario.id)
      .eq("fecha_ingreso", fechaHoy)
      .maybeSingle();

    if (asistencia && asistencia.hora_ingreso) {
      btnIngreso.classList.add("hidden");
      btnSalida.classList.remove("hidden");
    } else {
      btnIngreso.classList.remove("hidden");
      btnSalida.classList.add("hidden");
    }
  }

  verificarIngreso();

  // Registrar ingreso
  btnIngreso.addEventListener("click", async () => {
    msgEl.textContent = "";
    if (!localSelect.value || !puestoInput.value) {
      msgEl.textContent = "❌ Selecciona local y puesto";
      return;
    }

    try {
      const now = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Lima" }));
      const hora_ingreso = now.toTimeString().split(" ")[0];
      const fecha_ingreso = now.toISOString().split("T")[0];
      const estado_ingreso = now.getHours() < 7 ? "puntual" : "tardanza";

      const { data, error } = await supabaseClient
        .from("asistencias")
        .insert([{
          usuario_id: usuario.id,
          local: localSelect.value,
          puesto: puestoInput.value,
          fecha_ingreso: fecha_ingreso,
          hora_ingreso: hora_ingreso,
          estado_ingreso: estado_ingreso,
          observacion_entrada: observacionInput.value || null
        }]);

      if (error) throw error;

      msgEl.textContent = `✅ Registro exitoso, ingresaste ${estado_ingreso}`;
      btnIngreso.classList.add("hidden");
      btnSalida.classList.remove("hidden");
      observacionInput.value = "";
      puestoInput.value = "";

    } catch (err) {
      console.error(err);
      msgEl.textContent = "❌ Error al registrar ingreso";
    }
  });

  // Registrar salida
  btnSalida.addEventListener("click", async () => {
    msgEl.textContent = "";
    try {
      const fechaHoy = new Date().toISOString().split("T")[0];

      const { data: asistencia } = await supabaseClient
        .from("asistencias")
        .select("*")
        .eq("usuario_id", usuario.id)
        .eq("fecha_ingreso", fechaHoy)
        .maybeSingle();

      if (!asistencia) {
        msgEl.textContent = "❌ No se encontró registro de ingreso";
        return;
      }

      const now = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Lima" }));
      const hora_salida = now.toTimeString().split(" ")[0];

      // Calcular horas trabajadas
      const horaIngreso = asistencia.hora_ingreso.split(":");
      const ingresoDate = new Date();
      ingresoDate.setHours(horaIngreso[0], horaIngreso[1], horaIngreso[2]);

      const horasTotales = (now - ingresoDate) / 1000 / 3600;

      if (horasTotales < 12) {
        // Mostrar modal de salida anticipada
        modal.classList.remove("hidden");
        modal.style.display = "block"; // adicional para asegurar visibilidad

      } else {
        // Registrar salida normal
        await supabaseClient.from("asistencias")
          .update({ hora_salida: hora_salida, horas_totales: horasTotales })
          .eq("id", asistencia.id);

        msgEl.textContent = "✅ Salida registrada correctamente";
        btnSalida.classList.add("hidden");
      }

    } catch (err) {
      console.error(err);
      msgEl.textContent = "❌ Error al registrar salida";
    }
  });

  // Confirmar salida con observación
  btnConfirmarSalida.addEventListener("click", async () => {
    if (!observacionSalidaInput.value.trim()) {
      alert("Debe ingresar una observación");
      return;
    }

    let operador = operadorSelect.value;
    if (operador === "Otro") {
      operador = nuevoOperadorInput.value.trim();
      if (!operador) {
        alert("Ingrese el nombre del operador");
        return;
      }
    }

    try {
      const fechaHoy = new Date().toISOString().split("T")[0];
      const now = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Lima" }));
      const hora_salida = now.toTimeString().split(" ")[0];

      const { data: asistencia } = await supabaseClient
        .from("asistencias")
        .select("*")
        .eq("usuario_id", usuario.id)
        .eq("fecha_ingreso", fechaHoy)
        .maybeSingle();

      const horaIngreso = asistencia.hora_ingreso.split(":");
      const ingresoDate = new Date();
      ingresoDate.setHours(horaIngreso[0], horaIngreso[1], horaIngreso[2]);
      const horasTotales = (now - ingresoDate) / 1000 / 3600;

      await supabaseClient.from("asistencias")
        .update({
          hora_salida: hora_salida,
          horas_totales: horasTotales,
          observacion_salida: observacionSalidaInput.value,
          operador_control: operador
        })
        .eq("id", asistencia.id);

      msgEl.textContent = "✅ Salida registrada con observación";
      modal.classList.add("hidden");
      btnSalida.classList.add("hidden");

      // Limpiar inputs modal
      observacionSalidaInput.value = "";
      nuevoOperadorInput.value = "";
      operadorSelect.value = "Miguel Paredes";

    } catch (err) {
      console.error(err);
      msgEl.textContent = "❌ Error al confirmar salida";
    }
  });

  btnCancelar.addEventListener("click", () => {
    modal.classList.add("hidden");
    modal.style.display = "none";
  });

});
