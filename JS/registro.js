// /js/registro.js
import { CFG, supabase } from "../config.js";
import { ensureFaceModels, descriptorFromBlob, avgVectors } from "./face-embed.js";

// ======= Config fotos (ajusta si usas otro bucket) =======
const BUCKET_FOTOS = "agentes-fotos";

// ======= Estado local =======
let lastFaceBlob = null;        // primera foto capturada (para Storage)
let dniCheckTimer = null;       // debounce del check de DNI
let faceDescriptor = null;      // descriptor promedio (embeddings) para guardar

// ---------- Helpers: espera a que Human esté listo ----------
async function waitForHumanReady(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const H =
      (typeof window !== "undefined" && window.Human && typeof window.Human === "function") ? window.Human :
      (typeof window !== "undefined" && window.human && typeof window.human.Human === "function") ? window.human.Human :
      (typeof window !== "undefined" && typeof window.human === "function") ? window.human :
      (typeof window !== "undefined" && window.human && typeof window.human.default === "function") ? window.human.default :
      null;

    const inst =
      (typeof window !== "undefined" && window.human && typeof window.human.detect === "function") ? window.human :
      null;

    if (H || inst) return true;
    await new Promise(r => setTimeout(r, 60));
  }
  throw new Error("Human no cargó a tiempo");
}

// ---------- Helpers Supabase ----------
async function subirFotoYGetUrl(dni, blob) {
  const path = `${dni}/face_${Date.now()}.jpg`;
  const { data: upData, error: upErr } = await supabase
    .storage.from(BUCKET_FOTOS)
    .upload(path, blob, { upsert: true, contentType: "image/jpeg" });

  if (upErr) throw upErr;

  const { data: pub } = supabase.storage.from(BUCKET_FOTOS).getPublicUrl(path);
  return pub?.publicUrl || null;
}

async function buscarUsuarioPorDni(dni) {
  const { data, error } = await supabase
    .from("usuarios")
    .select("id, dni, nombre, foto_url")
    .eq("dni", dni)
    .maybeSingle();
  if (error && error.code !== "PGRST116") throw error;
  return data || null;
}

// ---------- UI helpers ----------
const $ = (s) => document.querySelector(s);
function setFaceStatus(msg, kind = "info") {
  const el = $("#statusFace");
  if (!el) return;
  el.textContent = msg;
  el.className = "";
  el.classList.add(kind); // clases: .ok, .warn, .err (mapeadas en CSS)
}

// Modal de alerta para DNI duplicado
function showExistingUserModal(usuario) {
  let root = document.getElementById("alert-modal-root");
  if (!root) {
    root = document.createElement("div");
    root.id = "alert-modal-root";
    document.body.appendChild(root);
  }
  const fotoHtml = usuario?.foto_url
    ? `<img src="${usuario.foto_url}" alt="Foto" style="width:64px;height:64px;border-radius:50%;object-fit:cover;box-shadow:0 0 0 3px rgba(0,0,0,.06);" />`
    : "";

  root.innerHTML = `
    <div class="cm-backdrop">
      <div class="cm-dialog" role="dialog" aria-modal="true" style="max-width:420px;">
        <h3>Usuario ya registrado</h3>
        <div style="display:flex;align-items:center;gap:.75rem;justify-content:center;margin:.25rem 0 .5rem;">
          ${fotoHtml}
          <div>
            <div style="font-weight:700">${usuario?.nombre || "(sin nombre)"}</div>
            <div style="font-size:.95rem;color:#555">DNI: ${usuario?.dni}</div>
          </div>
        </div>
        <p>Según el DNI ingresado, <strong>ya tiene una cuenta creada</strong>.</p>
        <div class="cm-actions" style="justify-content:center;gap:.5rem;">
          <button id="goLogin" type="button">Iniciar sesión</button>
          <button id="cancelDup" type="button">Cancelar</button>
        </div>
      </div>
    </div>
  `;

  const close = () => (root.innerHTML = "");
  root.addEventListener("click", (e) => {
    if (e.target.classList.contains("cm-backdrop")) close();
  });
  $("#cancelDup").onclick = close;
  $("#goLogin").onclick = () => { window.location.href = "login-agente.html"; };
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

    // guardamos la primera como candidata para foto_url
    if (!lastFaceBlob) lastFaceBlob = blob;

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
  const faceFlag = document.getElementById("faceEnrolled");
  const dniInput = $("#dni");
  const fotoUrlInput = $("#fotoUrl");

  // Chequeo temprano de DNI
  dniInput?.addEventListener("input", () => {
    const dni = dniInput.value.replace(/\D/g, "").slice(0, 8);
    if (dniInput.value !== dni) dniInput.value = dni;
    if (dni.length === 8) {
      clearTimeout(dniCheckTimer);
      dniCheckTimer = setTimeout(async () => {
        try {
          const existente = await buscarUsuarioPorDni(dni);
          if (existente) showExistingUserModal(existente);
        } catch (e) {
          console.error("Error buscando DNI:", e);
        }
      }, 350);
    }
  });

  $("#btnCapturar").addEventListener("click", async () => {
    const dni = $("#dni").value.trim();
    if (!/^\d{8}$/.test(dni)) {
      setFaceStatus("Primero ingresa un DNI válido (8 dígitos).", "warn");
      return;
    }
    try {
      // Espera explícita a que el script de Human haya inicializado globales
      await waitForHumanReady(10000);
      // Carga de modelos (una vez)
      await ensureFaceModels();
      openCameraModal();
    } catch (e) {
      console.error(e);
      setFaceStatus(`No se pudieron cargar los modelos de rostro. ${e.message || e}`, "err");
    }
  });

  // Recibe las 3 fotos, calcula embeddings y sube foto
  window.addEventListener("camera:done", async (ev) => {
    const { blobs } = ev.detail || {};
    const dni = $("#dni").value.trim();
    if (!blobs?.length) return;

    setFaceStatus("Procesando rostro...", "info");
    try {
      // Calcula descriptor para cada foto y promedia
      const descs = [];
      for (const b of blobs) {
        const d = await descriptorFromBlob(b);
        if (d) descs.push(d);
      }
      if (descs.length === 0) throw new Error("No se detectó rostro en las capturas.");
      faceDescriptor = avgVectors(descs);
      if (!faceDescriptor) throw new Error("No fue posible calcular el descriptor promedio.");

      faceFlag.value = "1";
      setFaceStatus("✅ Rostro procesado correctamente", "ok");
    } catch (e) {
      console.error(e);
      setFaceStatus(`❌ Error procesando rostro: ${e.message}`, "err");
      return;
    }

    // Subir foto inmediatamente (si la tenemos) y guardar URL en hidden
    if (lastFaceBlob) {
      try {
        const url = await subirFotoYGetUrl(dni, lastFaceBlob);
        if (url) {
          fotoUrlInput.value = url;
        } else {
          console.warn("Upload OK pero sin public URL");
        }
      } catch (upErr) {
        console.warn("No se pudo subir la foto a Storage:", upErr?.message || upErr);
      }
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
    if (!faceDescriptor) return alert("No hay descriptor facial calculado. Repite la captura.");

    // Si aún no tenemos URL (por cualquier motivo), intento subida aquí como fallback
    let foto_url = $("#fotoUrl").value || null;
    if (!foto_url && lastFaceBlob) {
      try {
        foto_url = await subirFotoYGetUrl(dni, lastFaceBlob);
        $("#fotoUrl").value = foto_url || "";
      } catch (upErr) {
        console.warn("Fallback: no se pudo subir la foto en submit:", upErr?.message || upErr);
      }
    }

    try {
      const payload = {
        dni,
        nombre,
        empresa_id,
        compreface_subject: dni,      // puedes eliminarlo cuando retires por completo CompreFace
        foto_url: foto_url || null,
        face_descriptor: faceDescriptor, // <--- Embedding
      };

      const { error } = await supabase.from("usuarios").insert([payload]);
      if (error) {
        if (error.code === "23505") {
          const existente = await buscarUsuarioPorDni(dni);
          if (existente) showExistingUserModal(existente);
          throw new Error("El DNI ingresado ya tiene una cuenta.");
        }
        throw error;
      }

      alert("✅ Agente registrado con éxito");
      // Limpieza
      e.target.reset();
      lastFaceBlob = null;
      faceDescriptor = null;
      $("#faceEnrolled").value = "0";
      $("#fotoUrl").value = "";
      setFaceStatus("Pendiente de captura...", "info");
      window.location.href = "login-agente.html";
    } catch (err) {
      console.error(err);
      alert(`❌ Error guardando agente.\n${err.message || err}`);
    }
  });
});
// /js/registro.js

// ---------- FIN DE ARCHIVO ----------
