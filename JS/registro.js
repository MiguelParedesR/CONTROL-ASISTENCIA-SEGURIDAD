import { CFG, supabase } from "../config.js";
import {
  ensureFaceModels,
  descriptorFromBlob as v1DescriptorFromBlob,
  avgVectors,
  DEFAULTS as DEFAULTS_V1,
} from "./face-embed.js";

// NUEVO: V2 (face-api) y V3 (ONNX/SFace)
import {
  ensureFaceApi,
  faceApiDescriptorFromBlob as v2DescriptorFromBlob,
} from "./face-rec-v2.js";

import {
  ensureFaceOnnx as ensureOnnxV3,
  onnxDescriptorFromBlob as v3DescriptorFromBlob,
} from "./face-rec-v3-onnx.js";

// =================== CONFIG ===================
const BUCKET_FOTOS = "agentes-fotos";

// Timeouts/umbrales (ajustados para rendimiento/robustez)
const TIMEOUTS = {
  v1DetectMs: 2500,
  v2DetectMs: 1600,
  v3DetectMs: 1500,
};
const FACE_THRESHOLD_V1_DEFAULT = DEFAULTS_V1?.threshold ?? 0.28; // se guarda por usuario

// =================== ESTADO ===================
let lastFaceBlob = null; // primera foto capturada (para Storage)
let dniCheckTimer = null; // debounce del check de DNI

// vectores preparados para guardar (promedios)
let faceDescriptorV1 = null; // double[] (Postgres array)
let faceDescriptorV2 = null; // jsonb (array JS)
let faceDescriptorV3 = null; // jsonb (array JS)

// =================== HELPERS SUPABASE ===================
async function subirFotoYGetUrl(dni, blob) {
  const path = `${dni}/face_${Date.now()}.jpg`;
  const { error: upErr } = await supabase.storage
    .from(BUCKET_FOTOS)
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

// =================== UI HELPERS ===================
const $ = (s) => document.querySelector(s);
function setFaceStatus(msg, kind = "info") {
  const el = $("#statusFace");
  if (!el) return;
  el.textContent = msg;
  el.className = "";
  el.classList.add(kind); // clases: .ok, .warn, .err en tu CSS
}

// Modal bonito al finalizar y redirigir
function showWelcomeAndRedirect(nombre, fotoUrl, delayMs = 1500) {
  let root = document.getElementById("alert-modal-root");
  if (!root) {
    root = document.createElement("div");
    root.id = "alert-modal-root";
    document.body.appendChild(root);
  }
  const fotoHtml = fotoUrl
    ? `<img src="${fotoUrl}" alt="Foto" style="width:84px;height:84px;border-radius:50%;object-fit:cover;box-shadow:0 0 0 3px rgba(0,0,0,.06);" />`
    : "";

  root.innerHTML = `
    <div class="cm-backdrop" style="backdrop-filter: blur(2px)">
      <div class="cm-dialog" role="dialog" aria-modal="true" style="max-width:420px;text-align:center">
        <div style="display:flex;flex-direction:column;align-items:center;gap:.75rem;margin:.25rem 0 .5rem;">
          ${fotoHtml}
          <h3 style="margin:0">¡Bienvenido/a!</h3>
          <div style="font-weight:700">${nombre || "(sin nombre)"}</div>
        </div>
        <p>Tu registro se completó correctamente.</p>
        <p style="font-size:.9rem;color:#666">Redirigiendo al login…</p>
      </div>
    </div>
  `;

  setTimeout(() => {
    root.innerHTML = "";
    window.location.href = "login-agente.html";
  }, Math.max(600, Math.min(2000, delayMs)));
}

// =================== MODAL CÁMARA ===================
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
    // resolución moderada para velocidad
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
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
    const w = video.videoWidth || 640,
      h = video.videoHeight || 480;
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(video, 0, 0, w, h);
    const blob = await new Promise((res) =>
      canvas.toBlob(res, "image/jpeg", 0.9)
    );
    state.blobs.push(blob);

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
    window.dispatchEvent(
      new CustomEvent("camera:done", { detail: { blobs: state.blobs } })
    );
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

// =================== PRELOAD PARA VELOCIDAD ===================
// Precarga V1 inmediatamente; V2/V3 en background al cargar la página.
const MODELS_READY = ensureFaceModels().catch((e) =>
  console.error("Precarga modelos V1 falló:", e)
);

document.addEventListener("DOMContentLoaded", () => {
  // Precalienta V2 y V3 sin bloquear la UI
  ensureFaceApi({ timeoutMs: 2500, baseUrl: "/libs/faceapi/models" }).catch(
    () => {}
  );
  ensureOnnxV3({ loadTimeoutMs: 2500 }).catch(() => {});
});

// =================== EVENTOS DE REGISTRO ===================
document.addEventListener("DOMContentLoaded", () => {
  const faceFlag = document.getElementById("faceEnrolled");
  const dniInput = $("#dni");
  const fotoUrlInput = $("#fotoUrl");

  // Chequeo temprano de DNI (duplicado)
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

  // Abrir cámara
  $("#btnCapturar").addEventListener("click", async () => {
    const dni = $("#dni").value.trim();
    if (!/^\d{8}$/.test(dni)) {
      setFaceStatus("Primero ingresa un DNI válido (8 dígitos).", "warn");
      return;
    }
    try {
      setFaceStatus("Cargando modelos de rostro...", "info");
      await MODELS_READY; // V1 listo
      openCameraModal();
    } catch (e) {
      console.error(e);
      setFaceStatus(
        `No se pudieron cargar los modelos de rostro. ${e.message || e}`,
        "err"
      );
    }
  });

  // Recibe las 3 fotos, calcula embeddings (V1+V2+V3) en paralelo y sube foto
  window.addEventListener("camera:done", async (ev) => {
    const { blobs } = ev.detail || {};
    const dni = $("#dni").value.trim();
    if (!blobs?.length) return;

    setFaceStatus("Procesando rostro...", "info");

    try {
      // ==== Cálculo en paralelo con tiempo límite ====
      // V1
      const v1P = (async () => {
        const rs = await Promise.allSettled(
          blobs.map((b) => v1DescriptorFromBlob(b))
        );
        const vecs = rs
          .filter((r) => r.status === "fulfilled" && Array.isArray(r.value))
          .map((r) => r.value);
        return vecs.length
          ? vecs.length === 1
            ? vecs[0]
            : avgVectors(vecs)
          : null;
      })();

      // V2 (face-api)
      const v2P = (async () => {
        try {
          await ensureFaceApi({
            timeoutMs: 2500,
            baseUrl: "/libs/faceapi/models",
          });
          const rs = await Promise.allSettled(
            blobs.map((b) => v2DescriptorFromBlob(b, TIMEOUTS.v2DetectMs))
          );
          const vecs = rs
            .filter((r) => r.status === "fulfilled" && Array.isArray(r.value))
            .map((r) => r.value);
          return vecs.length
            ? vecs.length === 1
              ? vecs[0]
              : avgVectors(vecs)
            : null;
        } catch {
          return null;
        }
      })();

      // V3 (ONNX/SFace)
      const v3P = (async () => {
        try {
          await ensureOnnxV3({ loadTimeoutMs: 2500 });
          const rs = await Promise.allSettled(
            blobs.map((b) => v3DescriptorFromBlob(b, TIMEOUTS.v3DetectMs))
          );
          const vecs = rs
            .filter((r) => r.status === "fulfilled" && Array.isArray(r.value))
            .map((r) => r.value);
          return vecs.length
            ? vecs.length === 1
              ? vecs[0]
              : avgVectors(vecs)
            : null;
        } catch {
          return null;
        }
      })();

      const [v1, v2, v3] = await Promise.all([v1P, v2P, v3P]);

      if (!v1) throw new Error("No se detectó rostro (V1). Repite la captura.");

      faceDescriptorV1 = v1;
      faceDescriptorV2 = v2 || null;
      faceDescriptorV3 = v3 || null;

      const gotV2 = faceDescriptorV2 ? " +V2" : "";
      const gotV3 = faceDescriptorV3 ? " +V3" : "";
      setFaceStatus(
        `✅ Rostro procesado correctamente (V1${gotV2}${gotV3})`,
        "ok"
      );
      faceFlag.value = "1";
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
        console.warn(
          "No se pudo subir la foto a Storage:",
          upErr?.message || upErr
        );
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

    // Asegura que haya embeddings (al menos V1)
    if ($("#faceEnrolled").value !== "1")
      return alert("Primero registra el rostro (3 fotos).");
    if (!faceDescriptorV1)
      return alert("No hay descriptor facial calculado. Repite la captura.");

    // Sube foto si aún no se subió
    let foto_url = $("#fotoUrl").value || null;
    if (!foto_url && lastFaceBlob) {
      try {
        foto_url = await subirFotoYGetUrl(dni, lastFaceBlob);
        $("#fotoUrl").value = foto_url || "";
      } catch (upErr) {
        console.warn(
          "Fallback: no se pudo subir la foto en submit:",
          upErr?.message || upErr
        );
      }
    }

    try {
      const payload = {
        dni,
        nombre,
        empresa_id,
        compreface_subject: dni,
        foto_url: foto_url || null,

        // GUARDADOS: V1 + umbral, V2, V3
        face_descriptor: faceDescriptorV1 || null, // double precision[]
        face_threshold: FACE_THRESHOLD_V1_DEFAULT, // numeric
        face_descriptor_v2: faceDescriptorV2 || null, // jsonb
        face_descriptor_v3: faceDescriptorV3 || null, // jsonb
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

      // Limpieza y transición
      const fotoForModal = $("#fotoUrl").value || foto_url || null;
      setFaceStatus("Registro exitoso.", "ok");

      // Reset de estado local
      e.target.reset();
      lastFaceBlob = null;
      faceDescriptorV1 = null;
      faceDescriptorV2 = null;
      faceDescriptorV3 = null;
      $("#faceEnrolled").value = "0";
      $("#fotoUrl").value = "";

      // Modal de bienvenida + redirección rápida
      showWelcomeAndRedirect(nombre, fotoForModal, 1500);
    } catch (err) {
      console.error(err);
      alert(`❌ Error guardando agente.\n${err.message || err}`);
    }
  });
});

// =================== MODAL DNI DUPLICADO (igual al tuyo) ===================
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
            <div style="font-weight:700">${
              usuario?.nombre || "(sin nombre)"
            }</div>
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
  $("#goLogin").onclick = () => {
    window.location.href = "login-agente.html";
  };
}
// ---------- FIN DE ARCHIVO ----------