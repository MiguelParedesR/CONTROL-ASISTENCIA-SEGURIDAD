// /js/registro.js
import { CFG, supabase } from "../config.js";

// ---------- Helpers CompreFace ----------
async function cfPing() {
  const r = await fetch(`${CFG.COMPREFACE_URL}/api/v1/recognition/subjects`, {
    headers: { "x-api-key": CFG.COMPREFACE_API_KEY }
  });
  if (!r.ok) throw new Error(`Ping error ${r.status}`);
  return r.json();
}

async function cfEnrollFace(blob, subject) {
  // Aseguramos que el archivo tenga nombre y extensión .jpg
  const file = new File([blob], `face_${Date.now()}.jpg`, { type: "image/jpeg" });

  const fd = new FormData();
  fd.append("file", file);
  fd.append("det_prob_threshold", "0.7"); // umbral de detección

  // Enviamos el subject también en la URL (compatibilidad)
  const url = new URL(`${CFG.COMPREFACE_URL}/api/v1/recognition/faces`);
  url.searchParams.set("subject", subject);

  const res = await fetch(url.toString(), {
    method: "POST",
    headers: { "x-api-key": CFG.COMPREFACE_API_KEY },
    body: fd
  });

  const text = await res.text(); // leemos siempre para mostrar detalle si hay error
  if (!res.ok) {
    throw new Error(`Enroll error ${res.status}: ${text.slice(0, 500)}`);
  }

  try { return JSON.parse(text); } catch { return { raw: text }; }
}


// ---------- UI helpers ----------
const $ = (s) => document.querySelector(s);
function setFaceStatus(msg, kind = "info") {
  const el = $("#statusFace");
  if (!el) return;
  el.textContent = msg;
  el.className = "";
  el.classList.add(kind); // define estilos en CSS si quieres (.ok, .warn, .err)
}

// ---------- Cargar empresas ----------
async function cargarEmpresas() {
  const sel = $("#empresa");
  sel.innerHTML = `<option value="">Cargando...</option>`;
  const { data, error } = await supabase.from("empresas").select("id,nombre").order("nombre");
  if (error) {
    console.error(error);
    sel.innerHTML = `<option value="">❌ Error al cargar</option>`;
    return;
  }
  sel.innerHTML =
    `<option value="">Seleccione...</option>` +
    data.map((e) => `<option value="${e.id}">${e.nombre}</option>`).join("");
}
cargarEmpresas();

// ---------- Modal de cámara ----------
function openCameraModal() {
  // Si no existe el contenedor, lo creamos en body
  let root = document.getElementById("camera-modal-root");
  if (!root) {
    root = document.createElement("div");
    root.id = "camera-modal-root";
    document.body.appendChild(root);
  }

  root.innerHTML = `
    <div class="cm-backdrop">
      <div class="cm-dialog" role="dialog" aria-modal="true">
        <h2>Capturar rostro (3 fotos)</h2>
        <video id="camVideo" autoplay playsinline></video>
        <canvas id="camCanvas" style="display:none;"></canvas>
        <div class="cm-actions">
          <button id="btnSnap" type="button">Tomar foto</button>
          <button id="btnFinish" type="button" disabled>Finalizar</button>
          <button id="btnCancel" type="button">Cancelar</button>
        </div>
        <div id="cmCounter">0 / 3</div>
        <div id="cmPreview" class="cm-preview"></div>
      </div>
    </div>
  `;

  const state = { stream: null, blobs: [], max: 3 };
  const video = $("#camVideo");
  const canvas = $("#camCanvas");

  async function start() {
    state.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" } });
    video.srcObject = state.stream;
  }
  function stop() {
    if (state.stream) state.stream.getTracks().forEach((t) => t.stop());
  }
  async function snap() {
    await new Promise((res) => {
      if (video.readyState >= 2) return res();
      video.onloadedmetadata = () => res();
    });
    const w = video.videoWidth || 640,
      h = video.videoHeight || 480;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, w, h);
    const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.9));
    state.blobs.push(blob);
    $("#cmCounter").textContent = `${state.blobs.length} / ${state.max}`;
    const img = document.createElement("img");
    img.src = URL.createObjectURL(blob);
    img.width = 80;
    img.height = 80;
    img.style.objectFit = "cover";
    img.style.borderRadius = "8px";
    $("#cmPreview").appendChild(img);
    if (state.blobs.length >= state.max) {
      $("#btnSnap").disabled = true;
      $("#btnFinish").disabled = false;
    }
  }

  $("#btnSnap").onclick = snap;
  $("#btnFinish").onclick = () => {
    window.dispatchEvent(new CustomEvent("camera:done", { detail: { blobs: state.blobs } }));
    stop();
    root.innerHTML = "";
  };
  $("#btnCancel").onclick = () => {
    stop();
    root.innerHTML = "";
  };
  root.addEventListener("click", (e) => {
    if (e.target.classList.contains("cm-backdrop")) {
      stop();
      root.innerHTML = "";
    }
  });

  start().catch((err) => {
    console.error(err);
    setFaceStatus("No se pudo abrir la cámara.", "err");
  });
}

// ---------- Eventos de Registro ----------
document.addEventListener("DOMContentLoaded", () => {
  const faceFlag = document.getElementById("faceEnrolled"); // hidden en tu HTML

  $("#btnCapturar").addEventListener("click", async () => {
    const dni = $("#dni").value.trim();
    if (!/^\d{8}$/.test(dni)) {
      setFaceStatus("Primero ingresa un DNI válido (8 dígitos).", "warn");
      return;
    }
    // Ping con x-api-key (evita 400/500 de /status)
    try {
      await cfPing();
    } catch {
      setFaceStatus("CompreFace no responde.", "err");
      return;
    }

    openCameraModal();
  });

  // Recibe las 3 fotos y las enrola
  window.addEventListener("camera:done", async (ev) => {
    const { blobs } = ev.detail || {};
    const dni = $("#dni").value.trim();
    if (!blobs?.length) return;
    setFaceStatus("Enrolando rostro en CompreFace...", "info");
    try {
      for (const b of blobs) await cfEnrollFace(b, dni);
      faceFlag.value = "1";
      setFaceStatus("✅ Rostro enrolado correctamente", "ok");
    } catch (e) {
      console.error(e);
      // Mostramos el detalle real del error
      setFaceStatus(`❌ Error enrolando rostro: ${e.message}`, "err");
    }
  });

  // Guardar agente
  $("#formRegistro").addEventListener("submit", async (e) => {
    e.preventDefault();
    const dni = $("#dni").value.trim();
    const nombre = $("#nombre").value.trim();
    const empresa_id = $("#empresa").value;

    if (!/^\d{8}$/.test(dni)) return alert("DNI inválido");
    if (!nombre) return alert("Ingrese el nombre");
    if (!empresa_id) return alert("Seleccione empresa");
    if (faceFlag.value !== "1") return alert("Primero registra el rostro (3 fotos).");

    try {
      const payload = { dni, nombre, empresa_id, compreface_subject: dni };
      const { error } = await supabase.from("usuarios").upsert(payload, { onConflict: "dni" });
      if (error) throw error;

      alert("✅ Agente registrado con éxito");
      e.target.reset();
      faceFlag.value = "0";
      setFaceStatus("Pendiente de captura...", "info");
      window.location.href = "login-agente.html";
    } catch (err) {
      console.error(err);
      alert("❌ Error guardando agente");
    }
  });
});
// /js/registro.js

// ---------- FIN DE ARCHIVO ----------
