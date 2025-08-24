// Inicializar Supabase
const supabaseClient = supabase.createClient(
  "https://gimwlrxdfakqtqsvxmxv.supabase.co",
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdpbXdscnhkZmFrcXRxc3Z4bXh2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTU5NzE3MzksImV4cCI6MjA3MTU0NzczOX0.J4XGNI9Iy_TEQTWShsMmgMerIWgmizMIL2dB-B1fDoc"
);

// 🔹 API de CompreFace (REGISTRO de rostro en la colección)
const COMPREFACE_API = "http://localhost:8000/api/v1/recognition/faces";
const COMPREFACE_KEY = "TU_API_KEY_AQUI"; // reemplaza por tu API key real

// Cargar empresas al select
async function cargarEmpresas() {
  const select = document.getElementById("empresa");
  select.innerHTML = `<option value="">Cargando...</option>`;

  const { data, error } = await supabaseClient.from("empresas").select("id, nombre").order("nombre");

  if (error) {
    console.error("Error cargando empresas:", error);
    select.innerHTML = `<option value="">❌ Error al cargar</option>`;
    return;
  }

  select.innerHTML = `<option value="">Seleccione...</option>`;
  data.forEach((emp) => {
    const opt = document.createElement("option");
    opt.value = emp.id;
    opt.textContent = emp.nombre;
    select.appendChild(opt);
  });
}
cargarEmpresas();

// -------- Registro facial con CompreFace --------
let comprefaceSubject = null; // usaremos el DNI como subject

document.getElementById("btnCapturar")?.addEventListener("click", async () => {
  try {
    const dni = document.getElementById("dni").value.trim();
    const statusEl = document.getElementById("statusFace");

    if (dni.length !== 8) {
      alert("Ingrese un DNI válido de 8 dígitos antes de capturar el rostro.");
      return;
    }

    // Capturar foto desde webcam
    const video = document.createElement("video");
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    video.srcObject = stream;
    await video.play();

    // Esperar a que tenga dimensiones
    await new Promise((res) => (video.onloadedmetadata = res));

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 320;
    canvas.height = video.videoHeight || 240;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const base64Image = canvas.toDataURL("image/jpeg").split(",")[1];

    // Detener cámara
    stream.getTracks().forEach((t) => t.stop());
    video.remove();

    // Enviar a CompreFace para REGISTRAR rostro en la colección con subject = DNI
    const resp = await fetch(COMPREFACE_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": COMPREFACE_KEY,
      },
      body: JSON.stringify({
        image_base64: base64Image,
        subject: dni,
      }),
    });

    if (!resp.ok) {
      const txt = await resp.text();
      throw new Error(`HTTP ${resp.status}: ${txt}`);
    }

    const result = await resp.json();
    // La API devuelve detecciones/almacenamiento de rostros; validamos respuesta básica
    if (result && result.result) {
      comprefaceSubject = dni;
      statusEl.textContent = "✅ Rostro registrado correctamente";
      statusEl.style.color = "green";
    } else {
      throw new Error("Respuesta inesperada de CompreFace");
    }
  } catch (err) {
    console.error("Error CompreFace:", err);
    const statusEl = document.getElementById("statusFace");
    statusEl.textContent = "❌ Error al registrar rostro";
    statusEl.style.color = "red";
  }
});

// -------- Guardar agente en Supabase --------
document.getElementById("formRegistro").addEventListener("submit", async (e) => {
  e.preventDefault();

  const dni = document.getElementById("dni").value.trim();
  const nombre = document.getElementById("nombre").value.trim();
  const empresaId = document.getElementById("empresa").value;

  if (dni.length !== 8) {
    alert("DNI inválido. Debe tener 8 dígitos.");
    return;
  }
  if (!nombre) {
    alert("Ingrese el nombre completo.");
    return;
  }
  if (!empresaId) {
    alert("Seleccione una empresa.");
    return;
  }
  if (!comprefaceSubject) {
    alert("Debes registrar el rostro con CompreFace antes de guardar.");
    return;
  }

  try {
    // Si quieres guardar también el subject de CompreFace:
    const payload = {
      dni,
      nombre,
      empresa_id: empresaId,
      // foto_url: null, // Si luego subes una foto a Storage, guarda aquí la URL pública
      compreface_subject: comprefaceSubject, // <- requiere que agregues la columna en la tabla
    };

    const { data, error } = await supabaseClient.from("usuarios").insert([payload]).select("id");

    if (error) throw error;

    alert("✅ Agente registrado con éxito");
    // Limpia el estado local
    comprefaceSubject = null;
    document.getElementById("statusFace").textContent = "Pendiente de captura...";
    document.getElementById("statusFace").style.color = "";
    e.target.reset();

    // Redirige al login agente (ajusta ruta si es necesario)
    window.location.href = "login-agente.html";
  } catch (err) {
    console.error("Error guardando agente:", err);
    alert(`❌ Hubo un problema al registrar el agente.\n${err.message || err}`);
  }
});
