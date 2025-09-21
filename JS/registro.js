// /js/registro.js
// ============================================================
// Registro de agente (COMPATIBLE con prod).
// - Mantiene flujo original.
// - Repara falsos "no se detectó rostro" con fallback interno del embedder.
// - Reintegra FLASH en la toma de fotos.
// - Umbral adaptativo por usuario (si existe columna face_threshold).
// ============================================================

import { CFG, supabase } from "../config.js";
import {
  ensureFaceModels,
  descriptorFromBlob,
  avgVectors,
  computeAdaptiveThreshold,
} from "./face-embed.js";

// Precarga en background
const MODELS_READY = ensureFaceModels().catch(e => console.error('Precarga modelos falló:', e));

// ======= Config fotos =======
const BUCKET_FOTOS = "agentes-fotos";

// ======= Estado local =======
let lastFaceBlob = null;
let dniCheckTimer = null;
let faceDescriptor = null;
let faceThreshold = null;

// ---------- Helpers Supabase ----------
async function subirFotoYGetUrl(dni, blob) {
  const path = `${dni}/face_${Date.now()}.jpg`;
  const { error: upErr } = await supabase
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

async function tablaTieneColumna(table, column) {
  try {
    const { error } = await supabase.from(table).select(`${column}`).limit(1);
    if (error) {
      if (error.code === "42703" || /does not exist/i.test(error.message || "")) return false;
    }
    return true;
  } catch (_) { return false; }
}

// ---------- UI helpers ----------
const $ = (s) => document.querySelector(s);
function setFaceStatus(msg, kind = "info") {
  const el = $("#statusFace");
  if (!el) return;
  el.textContent = msg;
  el.className = "";
  el.classList.add(kind); // .ok, .warn, .err
}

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
  root.addEventListener("click", (e) => { if (e.target.classList.contains("cm-backdrop")) close(); });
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

// ---------- Modal de cámara (con FLASH) ----------
function openCameraModal() {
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
        <div style="position:relative">
          <video id="camVideo" autoplay playsinline style="width:100%;border-radius:10px;background:#000;filter:brightness(1) contrast(1)"></video>
          <div id="screenFlashReg" style="position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;border-radius:10px;transition:opacity .20s ease;"></div>
        </div>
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
  const screenFlash = $("#screenFlashReg");

  function doFlash() {
    if (!screenFlash) return;
    screenFlash.style.opacity = "0.95";
    requestAnimationFrame(() => {
      setTimeout(() => { screenFlash.style.opacity = "0"; }, 80);
    });
  }

  async function start() {
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: { ideal: 640 },
        height: { ideal: 480 }
      }
    });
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
    const w = video.videoWidth || 640, h = video.videoHeight || 480;
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").drawImage(video, 0, 0, w, h);
    doFlash();
    const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.92));
    state.blobs.push(blob);

    if (!lastFaceBlob) lastFaceBlob = blob;

    $("#cmCounter").textContent = `${state.blobs.length} / ${state.max}`;
    const img = document.createElement("img");
    img.src = URL.createObjectURL(blob);
    img.width = 80; img.height = 80; img.style.objectFit = "cover"; img.style.borderRadius = "8px";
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
  $("#btnCancel").onclick = () => { stop(); root.innerHTML = ""; };
  root.addEventListener("click", (e) => {
    if (e.target.classList.contains("cm-backdrop")) { stop(); root.innerHTML = ""; }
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
      setFaceStatus("Cargando modelos de rostro...", "info");
      await ensureFaceModels();
      openCameraModal();
    } catch (e) {
      console.error(e);
      setFaceStatus(`No se pudieron cargar los modelos de rostro. ${e.message || e}`, "err");
    }
  });

  // Recibe las 3 fotos, calcula embeddings y (opcional) umbral adaptativo
  window.addEventListener("camera:done", async (ev) => {
    const { blobs } = ev.detail || {};
    const dni = $("#dni").value.trim();
    if (!blobs?.length) return;

    setFaceStatus("Procesando rostro...", "info");
    try {
      const results = await Promise.allSettled(blobs.map(b => descriptorFromBlob(b)));
      const descs = results
        .filter(r => r.status === 'fulfilled' && Array.isArray(r.value))
        .map(r => r.value);

      if (descs.length === 0) throw new Error("No se detectó rostro en las capturas.");
      faceDescriptor = avgVectors(descs);
      if (!faceDescriptor) throw new Error("No fue posible calcular el descriptor promedio.");

      faceThreshold = computeAdaptiveThreshold(descs);

      faceFlag.value = "1";
      setFaceStatus("✅ Rostro procesado correctamente", "ok");
    } catch (e) {
      console.error(e);
      setFaceStatus(`❌ Error procesando rostro: ${e.message}`, "err");
      return;
    }

    // Subir foto (la primera) y guardar URL
    if (lastFaceBlob) {
      try {
        const url = await subirFotoYGetUrl(dni, lastFaceBlob);
        if (url) fotoUrlInput.value = url;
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
      const base = {
        dni,
        nombre,
        empresa_id,
        compreface_subject: dni,
        foto_url: foto_url || null,
        face_descriptor: faceDescriptor,
      };
      const tieneCol = await tablaTieneColumna("usuarios", "face_threshold");
      const payload = tieneCol ? { ...base, face_threshold: faceThreshold } : base;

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
      e.target.reset();
      lastFaceBlob = null;
      faceDescriptor = null;
      faceThreshold = null;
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
// ============================================================
// Fin registro.js
// ============================================================