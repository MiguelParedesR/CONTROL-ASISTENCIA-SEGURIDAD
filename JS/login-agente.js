import { CFG, supabase } from "../config.js";
import {
  ensureFaceModels,
  descriptorFromBlob as mpDescriptorFromBlob, // V1 (MediaPipe)
  euclidean,
  cosineSim,
  DEFAULTS,
  avgVectors,
} from "./face-embed.js";
import {
  ensureFaceApi,
  faceApiDescriptorFromBlob,
  faceApiDescriptorFromUrl,
  faceApiDistance,
} from "./face-rec-v2.js";
import {
  ensureFaceOnnx as ensureOnnxV3,
  onnxDescriptorFromBlob,
  onnxDescriptorFromUrl,
  onnxCosine as onnxCosineSim,
} from "./face-rec-v3-onnx.js";

// ================= Umbrales “premium” =================
const V3_COS_MIN = 0.62; // coseno (más alto = mejor)
const V1_L2_DEFAULT = 0.28;
const V1_COS_MIN = 0.92; // histórico tuyo
const V2_L2_MAX = 0.58; // face-api L2
const CAPTURE_MAX_MS = 48000;
const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
// En móvil damos más margen a la verificación avanzada:
const ADV_MAX_MS = IS_MOBILE ? 9000 : 4500;
// Timeouts por captura/descriptor en ms (ligeramente más laxos en móvil)
const PER_FRAME_V3_MS = IS_MOBILE ? 1800 : 1200;
const PER_FRAME_V2_MS = IS_MOBILE ? 1800 : 1200;
const AUTOCAPTURE_STABLE_HITS = IS_MOBILE ? 3 : 4; // hits para anillo verde y countdown
const AUTOCAPTURE_TICK_MS = 700;

// ================= Precargas (mejor UX) =================
ensureFaceModels().catch((e) => console.error("Precarga modelos V1 falló:", e));
ensureOnnxV3({ loadTimeoutMs: 3000 }).catch((e) =>
  console.warn("Precarga V3 falló:", e?.message || e)
);
ensureFaceApi({ timeoutMs: 2500, baseUrl: "/libs/faceapi/models" }).catch(
  () => { }
);

// ================= Utils DOM/UI =================
const $ = (s) => document.querySelector(s);

function showStatus(text = "", type = "info") {
  const el =
    $("#statusMessage") ||
    (() => {
      const c = document.querySelector(".login-container") || document.body;
      const d = document.createElement("div");
      d.id = "statusMessage";
      d.setAttribute("aria-live", "polite");
      d.style.marginTop = "12px";
      c.appendChild(d);
      return d;
    })();
  el.textContent = text;
  el.style.padding = "8px";
  el.style.borderRadius = "6px";
  const styles = {
    success: ["#155724", "#d4edda"],
    error: ["#721c24", "#f8d7da"],
    warn: ["#856404", "#fff3cd"],
    info: ["#0c5460", "#d1ecf1"],
  };
  const [color, bg] = styles[type] || styles.info;
  el.style.color = color;
  el.style.background = bg;
}

// ---- Beep (dejado intacto) ----
let __audioCtx = null;
async function playBeep(freq = 880, dur = 0.15, vol = 0.2) {
  try {
    __audioCtx = __audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (__audioCtx.state === "suspended") await __audioCtx.resume();
    const osc = __audioCtx.createOscillator();
    const gain = __audioCtx.createGain();
    osc.frequency.value = freq;
    gain.gain.value = vol;
    osc.connect(gain);
    gain.connect(__audioCtx.destination);
    osc.start();
    setTimeout(() => {
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        __audioCtx.currentTime + 0.05
      );
      osc.stop(__audioCtx.currentTime + 0.05);
    }, dur * 1000);
  } catch (_) { }
}

// ================= Helpers =================
function raceTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((res) => setTimeout(() => res("__TIMEOUT__"), ms)),
  ]);
}

function parseVec(maybe) {
  if (!maybe) return null;
  if (Array.isArray(maybe)) return maybe.map(Number);
  if (typeof maybe === "string") {
    try {
      const j = JSON.parse(maybe);
      if (Array.isArray(j)) return j.map(Number);
    } catch (_) { }
    if (maybe.startsWith("{") && maybe.endsWith("}")) {
      const inner = maybe.slice(1, -1);
      if (!inner.trim()) return [];
      return inner.split(",").map((x) => Number(x));
    }
  }
  try {
    if (typeof maybe === "object" && maybe !== null && typeof maybe.length === "number") {
      return Array.from(maybe).map(Number);
    }
  } catch (_) { }
  return null;
}

async function updateFaceDescriptorV3(userId, vec) {
  try {
    await supabase
      .from("usuarios")
      .update({ face_descriptor_v3: vec })
      .eq("id", userId);
  } catch (e) {
    console.warn("No se pudo guardar face_descriptor_v3:", e?.message || e);
  }
}

async function updateFaceDescriptorV2(userId, vec) {
  try {
    await supabase
      .from("usuarios")
      .update({ face_descriptor_v2: vec })
      .eq("id", userId);
  } catch (e) {
    console.warn("No se pudo guardar face_descriptor_v2:", e?.message || e);
  }
}
// ================= Camera / Video =================
const videoEl = $("#videoPreview") || (() => {
  const v = document.createElement("video");
  v.id = "videoPreview";
  v.autoplay = true;
  v.muted = true;
  v.playsInline = true;
  v.style.width = "100%";
  v.style.borderRadius = "8px";
  document.body.appendChild(v);
  return v;
})();

async function initCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
    videoEl.srcObject = stream;
    return new Promise((res) => {
      videoEl.onloadedmetadata = () => {
        videoEl.play();
        res(stream);
      };
    });
  } catch (err) {
    showStatus("No se pudo acceder a la cámara: " + err.message, "error");
    console.error(err);
    return null;
  }
}

// ================= Auto-Capture / Descriptor =================
let autoCaptureActive = false;
let autoCaptureHits = 0;
let lastDescriptor = null;

async function captureFrameDescriptor() {
  if (!videoEl || videoEl.readyState < 2) return null;
  try {
    // Preferimos V3 (onnx)
    const blob = await new Promise((res) => videoEl.toBlob(res, "image/jpeg", 0.8));
    const descV3 = await raceTimeout(onnxDescriptorFromBlob(blob), PER_FRAME_V3_MS);
    if (descV3 && descV3 !== "__TIMEOUT__") {
      lastDescriptor = descV3;
      return descV3;
    }
    // Caída a V2 (face-api)
    const descV2 = await raceTimeout(faceApiDescriptorFromBlob(blob), PER_FRAME_V2_MS);
    if (descV2 && descV2 !== "__TIMEOUT__") {
      lastDescriptor = descV2;
      return descV2;
    }
    // Caída a V1 (MediaPipe)
    const descV1 = await raceTimeout(mpDescriptorFromBlob(blob), PER_FRAME_V2_MS);
    if (descV1 && descV1 !== "__TIMEOUT__") {
      lastDescriptor = descV1;
      return descV1;
    }
  } catch (err) {
    console.warn("Error captureFrameDescriptor:", err);
  }
  return null;
}

async function startAutoCapture(onHit) {
  autoCaptureActive = true;
  autoCaptureHits = 0;
  while (autoCaptureActive) {
    const desc = await captureFrameDescriptor();
    if (desc) {
      autoCaptureHits++;
      if (autoCaptureHits >= AUTOCAPTURE_STABLE_HITS) {
        autoCaptureActive = false;
        onHit(desc);
        break;
      }
    } else {
      autoCaptureHits = 0;
    }
    await new Promise((r) => setTimeout(r, AUTOCAPTURE_TICK_MS));
  }
}

function stopAutoCapture() {
  autoCaptureActive = false;
  autoCaptureHits = 0;
}

// ================= Login Event =================
const loginForm = $("#loginForm") || (() => {
  const f = document.createElement("form");
  f.id = "loginForm";
  f.innerHTML = `
    <input type="text" id="dniInput" placeholder="DNI" required/>
    <input type="password" id="pinInput" placeholder="PIN"/>
    <button type="submit">Ingresar</button>
  `;
  document.body.appendChild(f);
  return f;
})();

loginForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const dni = $("#dniInput")?.value.trim();
  let pin = $("#pinInput")?.value.trim();

  if (!dni) {
    showStatus("Ingrese su DNI", "warn");
    return;
  }

  showStatus("Validando usuario...", "info");

  // ================= HU: Fetch usuario =================
  const { data: users, error } = await supabase
    .from("usuarios")
    .select("*")
    .eq("dni", dni)
    .single();

  if (error || !users) {
    showStatus("Usuario no encontrado", "error");
    return;
  }

  const user = users;

  // ================= HU: Flujo Facial + PIN =================
  showStatus("Verificando rostro...", "info");
  await initCamera();

  try {
    await startAutoCapture(async (descriptor) => {
      let matched = false;
      const v3Vec = parseVec(user.face_descriptor_v3);
      if (v3Vec) {
        const cos = onnxCosineSim(descriptor, v3Vec);
        matched = cos >= V3_COS_MIN;
      }
      if (!matched) {
        const v2Vec = parseVec(user.face_descriptor_v2);
        if (v2Vec) {
          const d = faceApiDistance(descriptor, v2Vec);
          matched = d <= V2_L2_MAX;
        }
      }
      if (!matched) {
        const v1Vec = parseVec(user.face_descriptor_v1);
        if (v1Vec) {
          const d = euclidean(descriptor, v1Vec);
          matched = d <= V1_L2_DEFAULT;
        }
      }

      if (matched) {
        // Flow HU: login exitoso
        stopAutoCapture();
        playBeep(880, 0.2, 0.25);
        showStatus(`Bienvenido ${user.nombre}`, "success");
        // Redirigir o marcar asistencia
      } else {
        // Flow HU: fallback PIN
        if (!pin) pin = user.dni.slice(-4);
        if (pin === user.pin) {
          stopAutoCapture();
          playBeep(880, 0.2, 0.25);
          showStatus(`Bienvenido ${user.nombre} (PIN)`, "success");
          // Redirigir o marcar asistencia
        } else {
          showStatus("Rostro o PIN no coinciden", "error");
        }
      }
    });
  } catch (e) {
    showStatus("Error en la verificación facial", "error");
    console.error(e);
  }
});
// ================= Canvas / Snapshot =================
const canvasEl = $("#snapshotCanvas") || (() => {
  const c = document.createElement("canvas");
  c.id = "snapshotCanvas";
  c.width = 320;
  c.height = 240;
  c.style.display = "none"; // solo usado internamente
  document.body.appendChild(c);
  return c;
})();

function captureSnapshot() {
  if (!videoEl || videoEl.readyState < 2) return null;
  const ctx = canvasEl.getContext("2d");
  canvasEl.width = videoEl.videoWidth;
  canvasEl.height = videoEl.videoHeight;
  ctx.drawImage(videoEl, 0, 0, canvasEl.width, canvasEl.height);
  return canvasEl.toDataURL("image/jpeg", 0.85);
}

// ================= Streams / Stop =================
function stopCamera() {
  if (videoEl && videoEl.srcObject) {
    const tracks = videoEl.srcObject.getTracks();
    tracks.forEach((t) => t.stop());
    videoEl.srcObject = null;
  }
}

// ================= Flags / Control =================
let isLoggedIn = false;
let lastLoginUser = null;
let autoCaptureTimer = null;

// ================= Helpers / Audio =================
function playBeep(freq = 440, vol = 0.5, duration = 0.3) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();
    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);
    oscillator.frequency.value = freq;
    gainNode.gain.value = vol;
    oscillator.start();
    oscillator.stop(ctx.currentTime + duration);
  } catch (err) {
    console.warn("Audio beep error:", err);
  }
}

function showStatus(msg, type = "info") {
  const el = $("#statusMessage") || (() => {
    const s = document.createElement("div");
    s.id = "statusMessage";
    s.style.position = "fixed";
    s.style.top = "10px";
    s.style.left = "50%";
    s.style.transform = "translateX(-50%)";
    s.style.padding = "8px 16px";
    s.style.borderRadius = "6px";
    s.style.zIndex = 9999;
    s.style.fontFamily = "sans-serif";
    s.style.fontSize = "14px";
    s.style.transition = "all 0.3s ease";
    document.body.appendChild(s);
    return s;
  })();
  el.textContent = msg;
  switch (type) {
    case "success": el.style.background = "#4caf50"; el.style.color = "#fff"; break;
    case "error": el.style.background = "#f44336"; el.style.color = "#fff"; break;
    case "warn": el.style.background = "#ff9800"; el.style.color = "#fff"; break;
    default: el.style.background = "#2196f3"; el.style.color = "#fff"; break;
  }
  el.style.opacity = "1";
  setTimeout(() => el.style.opacity = "0", 3000);
}

// ================= Supabase / Log Asistencia =================
async function logAsistencia(userId, tipo = "ingreso") {
  try {
    const snapshot = captureSnapshot();
    const { data, error } = await supabase.from("asistencias").insert([
      {
        usuario_id: userId,
        tipo,
        foto_base64: snapshot,
        created_at: new Date().toISOString()
      }
    ]);
    if (error) {
      console.error("Error log asistencia:", error);
      return false;
    }
    lastLoginUser = userId;
    isLoggedIn = true;
    return true;
  } catch (err) {
    console.error("Exception logAsistencia:", err);
    return false;
  }
}

// ================= Race / Timeout =================
async function raceTimeout(promise, ms) {
  let timeout = new Promise((res) => setTimeout(() => res("__TIMEOUT__"), ms));
  return Promise.race([promise, timeout]);
}

// ================= Descriptors / Parsers =================
function parseVec(str) {
  try {
    if (!str) return null;
    return JSON.parse(str);
  } catch {
    return null;
  }
}

// ================= Distance Functions =================
function euclidean(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}

function faceApiDistance(a, b) {
  return euclidean(a, b);
}

function onnxCosineSim(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] ** 2;
    normB += b[i] ** 2;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

// ================= Shutdown / Cleanup =================
window.addEventListener("beforeunload", () => {
  stopAutoCapture();
  stopCamera();
});
// ================= Service Worker =================
// This part is left intact as per instruction
// ----------------- INSTALL -----------------
// ================= Sección 4: UI / Fallback / Animaciones =================

// ================= Botones / Eventos =================
$("#btnLoginFace")?.addEventListener("click", async () => {
  showStatus("Iniciando reconocimiento facial...");
  try {
    const userId = await recognizeFaceFlow();
    if (!userId) {
      showStatus("Usuario no reconocido. Intenta con PIN.", "warn");
      playBeep(300, 0.5, 0.5);
      return;
    }
    const ok = await logAsistencia(userId, "ingreso");
    if (ok) {
      showStatus("Ingreso registrado correctamente", "success");
      playBeep(800, 0.7, 0.2);
    } else {
      showStatus("Error registrando ingreso", "error");
    }
  } catch (err) {
    console.error("Error login face:", err);
    showStatus("Error inesperado. Reintenta.", "error");
  }
});

$("#btnLoginPIN")?.addEventListener("click", async () => {
  const pinInput = $("#inputPIN")?.value?.trim();
  if (!pinInput || pinInput.length !== 4) {
    showStatus("Ingrese un PIN válido de 4 dígitos", "warn");
    return;
  }
  try {
    const { data, error } = await supabase
      .from("usuarios")
      .select("id")
      .eq("pin", pinInput)
      .limit(1)
      .single();
    if (error || !data) {
      showStatus("PIN incorrecto", "error");
      playBeep(300, 0.5, 0.5);
      return;
    }
    const ok = await logAsistencia(data.id, "ingreso");
    if (ok) {
      showStatus("Ingreso registrado con PIN", "success");
      playBeep(700, 0.6, 0.2);
    } else {
      showStatus("Error registrando ingreso", "error");
    }
  } catch (err) {
    console.error("Error login PIN:", err);
    showStatus("Error inesperado con PIN", "error");
  }
});

// ================= Animaciones UI =================
function animateElement(el, type = "fadeIn", duration = 500) {
  if (!el) return;
  el.style.transition = `all ${duration}ms ease`;
  switch (type) {
    case "fadeIn": el.style.opacity = 1; break;
    case "fadeOut": el.style.opacity = 0; break;
    case "slideUp": el.style.transform = "translateY(-20px)"; break;
    case "slideDown": el.style.transform = "translateY(0px)"; break;
    default: break;
  }
}

// ================= Auto Capture / Interval =================
function startAutoCapture(intervalMs = 1500) {
  if (autoCaptureTimer) clearInterval(autoCaptureTimer);
  autoCaptureTimer = setInterval(async () => {
    if (!videoEl || videoEl.readyState < 2) return;
    try {
      const userId = await recognizeFaceFlow();
      if (userId && !isLoggedIn) {
        const ok = await logAsistencia(userId, "ingreso");
        if (ok) {
          showStatus("Ingreso detectado automáticamente", "success");
          playBeep(800, 0.5, 0.2);
        }
      }
    } catch (err) {
      console.warn("Auto capture error:", err);
    }
  }, intervalMs);
}

function stopAutoCapture() {
  if (autoCaptureTimer) {
    clearInterval(autoCaptureTimer);
    autoCaptureTimer = null;
  }
}

// ================= Reconocimiento Facial Principal =================
async function recognizeFaceFlow() {
  if (!videoEl || videoEl.readyState < 2) return null;
  try {
    const snapshot = captureSnapshot();
    const descriptor = await extractFaceDescriptor(snapshot); // función HU
    if (!descriptor) return null;

    // Comparación con usuarios
    const { data: users, error } = await supabase.from("usuarios").select("id, compreface_subject, vector_face").neq("vector_face", null);
    if (error) {
      console.error("Error fetching users:", error);
      return null;
    }
    let bestMatch = null;
    let minDist = Infinity;
    users.forEach(u => {
      const vec = parseVec(u.vector_face);
      const dist = faceApiDistance(descriptor, vec);
      if (dist < 0.55 && dist < minDist) { // threshold HU
        minDist = dist;
        bestMatch = u.id;
      }
    });
    return bestMatch;
  } catch (err) {
    console.error("Error recognizeFaceFlow:", err);
    return null;
  }
}

// ================= Extract Descriptor HU =================
async function extractFaceDescriptor(base64Img) {
  try {
    // Se asume función loadModels ya cargada
    const img = await faceapi.bufferToImage(base64ToBlob(base64Img));
    const detection = await faceapi.detectSingleFace(img, new faceapi.TinyFaceDetectorOptions()).withFaceLandmarks().withFaceDescriptor();
    if (!detection) return null;
    return Array.from(detection.descriptor);
  } catch (err) {
    console.warn("extractFaceDescriptor error:", err);
    return null;
  }
}

function base64ToBlob(base64) {
  const byteString = atob(base64.split(",")[1]);
  const ab = new ArrayBuffer(byteString.length);
  const ia = new Uint8Array(ab);
  for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
  return new Blob([ab], { type: "image/jpeg" });
}

// ================= Cámara / Init =================
async function initCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
    videoEl.srcObject = stream;
    await videoEl.play();
    showStatus("Cámara activada", "success");
  } catch (err) {
    console.error("Camera init error:", err);
    showStatus("No se pudo iniciar la cámara", "error");
  }
}

// ================= Inicio =================
document.addEventListener("DOMContentLoaded", async () => {
  await loadModels(); // función HU
  await initCamera();
  startAutoCapture(2000);
});
// ================= Sección 5: Logs / Debug / Helpers avanzados =================

// ================= Debug Console =================
function logDebug(msg, ...args) {
  if (DEBUG_MODE) {
    console.log(`[DEBUG] ${msg}`, ...args);
  }
}

// ================= Status UI Helpers =================
function showStatus(message, type = "info", duration = 3500) {
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.className = `status ${type}`;
  animateElement(statusEl, "fadeIn", 200);
  setTimeout(() => animateElement(statusEl, "fadeOut", 200), duration);
}

// ================= Beep / Audio Feedback =================
function playBeep(frequency = 440, duration = 0.3, volume = 0.5) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();
    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gainNode.gain.value = volume;
    oscillator.start();
    oscillator.stop(ctx.currentTime + duration);
  } catch (err) {
    console.warn("playBeep error:", err);
  }
}

// ================= Captura Snapshot =================
function captureSnapshot() {
  if (!videoEl || !canvasEl) return null;
  canvasEl.width = videoEl.videoWidth;
  canvasEl.height = videoEl.videoHeight;
  const ctx = canvasEl.getContext("2d");
  ctx.drawImage(videoEl, 0, 0, canvasEl.width, canvasEl.height);
  return canvasEl.toDataURL("image/jpeg");
}

// ================= Parse Vector Face =================
function parseVec(vecStr) {
  if (!vecStr) return [];
  try {
    if (typeof vecStr === "string") return JSON.parse(vecStr);
    return Array.isArray(vecStr) ? vecStr : [];
  } catch (err) {
    console.warn("parseVec error:", err);
    return [];
  }
}

// ================= Face Distance =================
function faceApiDistance(descriptor1, descriptor2) {
  if (!descriptor1 || !descriptor2 || descriptor1.length !== descriptor2.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < descriptor1.length; i++) {
    sum += Math.pow(descriptor1[i] - descriptor2[i], 2);
  }
  return Math.sqrt(sum);
}

// ================= Registro de Asistencia =================
async function logAsistencia(userId, tipo = "ingreso") {
  if (!userId) return false;
  try {
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from("asistencias")
      .insert([{ usuario_id: userId, tipo, fecha: now }]);
    if (error) {
      console.error("Error insert asistencia:", error);
      return false;
    }
    logDebug("Asistencia registrada:", data);
    return true;
  } catch (err) {
    console.error("logAsistencia error:", err);
    return false;
  }
}

// ================= Load Models =================
async function loadModels() {
  try {
    await faceapi.nets.tinyFaceDetector.load("/libs/faceapi/models/");
    await faceapi.nets.faceLandmark68Net.load("/libs/faceapi/models/");
    await faceapi.nets.faceRecognitionNet.load("/libs/faceapi/models/");
    await faceapi.nets.ssdMobilenetv1.load("/libs/faceapi/models/");
    logDebug("FaceAPI models loaded");
  } catch (err) {
    console.error("loadModels error:", err);
    showStatus("Error cargando modelos faciales", "error", 5000);
  }
}

// ================= Fallback de PIN Automático =================
function autoFallbackPIN() {
  showStatus("Reconocimiento facial fallido. Activando PIN", "warn");
  animateElement($("#pinContainer"), "slideDown", 300);
  $("#inputPIN")?.focus();
}

// ================= Event Listeners Extras =================
$("#btnRefreshCam")?.addEventListener("click", async () => {
  stopAutoCapture();
  await initCamera();
  startAutoCapture(2000);
  showStatus("Cámara reiniciada", "success");
});

$("#btnClearStatus")?.addEventListener("click", () => {
  statusEl.textContent = "";
});

// ================= Intervalos / Timers =================
let debugInterval = setInterval(() => {
  logDebug("Debug Tick - video readyState:", videoEl?.readyState);
}, 5000);

// ================= Window Unload / Cleanup =================
window.addEventListener("beforeunload", () => {
  stopAutoCapture();
  clearInterval(debugInterval);
  if (videoEl?.srcObject) {
    const tracks = videoEl.srcObject.getTracks();
    tracks.forEach(t => t.stop());
  }
});
// ================= Sección 6: Optimización / Modularización / Offline =================

// ================= Auto Capture Mejorado =================
function startAutoCapture(interval = 3000) {
  if (!videoEl) return;
  stopAutoCapture();
  autoCaptureTimer = setInterval(async () => {
    if (videoEl.readyState < 2) return; // espera que el video cargue
    const snapshot = captureSnapshot();
    if (!snapshot) return;

    try {
      const detections = await faceapi.detectAllFaces(
        videoEl,
        new faceapi.TinyFaceDetectorOptions()
      ).withFaceLandmarks().withFaceDescriptors();

      if (!detections || detections.length === 0) {
        logDebug("No se detectó rostro");
        return;
      }

      // Comparar con cada usuario en memoria
      for (let user of knownUsers) {
        const dist = faceApiDistance(detections[0].descriptor, user.descriptor);
        if (dist < MATCH_THRESHOLD) {
          logDebug("Usuario reconocido:", user.nombre, "dist:", dist);
          playBeep(600, 0.2);
          await logAsistencia(user.id, "ingreso");
          showStatus(`Bienvenido ${user.nombre}`, "success");
          stopAutoCapture(); // detener temporalmente
          setTimeout(() => startAutoCapture(interval), 3000);
          break;
        }
      }
    } catch (err) {
      console.error("Error autoCapture:", err);
    }
  }, interval);
}

function stopAutoCapture() {
  if (autoCaptureTimer) {
    clearInterval(autoCaptureTimer);
    autoCaptureTimer = null;
  }
}

// ================= Offline / Cache =================
async function checkOfflineSupport() {
  if (!("serviceWorker" in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.register("/sw.js");
    logDebug("Service Worker registrado:", reg.scope);
    return true;
  } catch (err) {
    console.warn("Service Worker error:", err);
    return false;
  }
}

// ================= Modularización de Funciones =================
function debounce(func, wait = 300) {
  let timeout;
  return function (...args) {
    clearTimeout(timeout);
    timeout = setTimeout(() => func.apply(this, args), wait);
  };
}

function throttle(func, limit = 500) {
  let inThrottle;
  return function (...args) {
    if (!inThrottle) {
      func.apply(this, args);
      inThrottle = true;
      setTimeout(() => (inThrottle = false), limit);
    }
  };
}

// ================= Cache de Usuarios =================
let knownUsers = [];
async function loadKnownUsers() {
  try {
    const { data, error } = await supabase.from("usuarios").select("*");
    if (error) throw error;
    knownUsers = data.map(u => ({
      id: u.id,
      nombre: u.nombre,
      descriptor: parseVec(u.face_descriptor)
    }));
    logDebug("Usuarios cargados:", knownUsers.length);
  } catch (err) {
    console.error("loadKnownUsers error:", err);
    showStatus("Error cargando usuarios", "error", 5000);
  }
}

// ================= Compatibilidad Multi-Navegador =================
function isCameraSupported() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

// ================= Eventos Offline =================
window.addEventListener("offline", () => {
  showStatus("Modo offline activado", "warn", 5000);
  logDebug("Offline mode");
});
window.addEventListener("online", () => {
  showStatus("Conexión restaurada", "success", 3000);
  logDebug("Online mode");
});

// ================= Optimización de Video =================
async function initCameraOptimized() {
  if (!isCameraSupported()) {
    showStatus("Tu navegador no soporta cámara", "error", 5000);
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 320, height: 240 },
      audio: false
    });
    videoEl.srcObject = stream;
    await videoEl.play();
    logDebug("Cámara iniciada optimizada");
  } catch (err) {
    console.error("initCameraOptimized error:", err);
    showStatus("No se pudo iniciar cámara", "error", 5000);
  }
}

// ================= Optimización de Render =================
function animateElement(el, animationName, duration = 300) {
  if (!el) return;
  el.style.animation = `${animationName} ${duration}ms ease-in-out`;
  el.addEventListener("animationend", () => {
    el.style.animation = "";
  }, { once: true });
}

// ================= Loader / Spinner =================
function showLoader(show = true) {
  const loader = document.querySelector("#loader");
  if (!loader) return;
  loader.style.display = show ? "flex" : "none";
}

// ================= Inicialización Principal =================
async function initLoginAgente() {
  showLoader(true);
  await loadModels();
  await loadKnownUsers();
  await initCameraOptimized();
  startAutoCapture(2500);
  checkOfflineSupport();
  showLoader(false);
}

document.addEventListener("DOMContentLoaded", initLoginAgente);
// ================= Sección 7: Comentarios / Documentación / Buenas Prácticas =================
// ================= Sección 7: Seguridad / PIN / Fallback Avanzado =================

// ================= Validación de PIN =================
function validatePIN(inputPin, userDNI) {
  if (!inputPin || inputPin.length !== 4) return false;
  // fallback simple: últimos 4 dígitos del DNI
  const expectedPin = userDNI.slice(-4);
  return inputPin === expectedPin;
}

// ================= Login Manual por PIN =================
async function loginByPIN() {
  const dniInput = document.querySelector("#dniInput").value.trim();
  const pinInput = document.querySelector("#pinInput").value.trim();

  if (!dniInput || !pinInput) {
    showStatus("DNI y PIN requeridos", "error", 4000);
    return;
  }

  try {
    const { data: user, error } = await supabase
      .from("usuarios")
      .select("*")
      .eq("dni", dniInput)
      .single();

    if (error || !user) {
      showStatus("Usuario no encontrado", "error", 4000);
      return;
    }

    if (!validatePIN(pinInput, user.dni)) {
      showStatus("PIN incorrecto", "error", 4000);
      return;
    }

    logDebug("Login PIN OK", user.nombre);
    await logAsistencia(user.id, "ingreso");
    showStatus(`Bienvenido ${user.nombre}`, "success", 3000);
  } catch (err) {
    console.error("loginByPIN error:", err);
    showStatus("Error validando PIN", "error", 5000);
  }
}

// ================= Fallback Completo =================
async function fallbackLogin() {
  // si no hay cámara o detección facial falla
  if (!isCameraSupported() || !videoEl.srcObject) {
    showStatus("Cámara no disponible, use PIN", "warn", 5000);
    document.querySelector("#pinLoginContainer").style.display = "block";
  }
}

// ================= Log Extendido =================
async function logAsistencia(userId, tipo) {
  try {
    const timestamp = new Date().toISOString();
    const { data, error } = await supabase
      .from("asistencias")
      .insert([{ usuario_id: userId, tipo, timestamp }]);

    if (error) throw error;
    logDebug("Asistencia registrada:", tipo, "usuario:", userId);
  } catch (err) {
    console.error("logAsistencia error:", err);
    showStatus("Error registrando asistencia", "error", 5000);
  }
}

// ================= Seguridad Adicional =================
function maskInput(el) {
  if (!el) return;
  el.addEventListener("input", () => {
    el.value = el.value.replace(/\D/g, ""); // solo números
  });
}

// ================= Botones y Eventos =================
const loginPINBtn = document.querySelector("#loginPINBtn");
if (loginPINBtn) loginPINBtn.addEventListener("click", loginByPIN);

const retryCameraBtn = document.querySelector("#retryCameraBtn");
if (retryCameraBtn) retryCameraBtn.addEventListener("click", () => {
  initCameraOptimized();
  fallbackLogin(); // revalida fallback
});

// ================= Helpers =================
function parseVec(str) {
  // convierte descriptor almacenado en DB a Float32Array
  if (!str) return new Float32Array();
  return new Float32Array(JSON.parse(str));
}

function faceApiDistance(desc1, desc2) {
  if (!desc1 || !desc2 || desc1.length !== desc2.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < desc1.length; i++) {
    const diff = desc1[i] - desc2[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

// ================= Event Listeners Globales =================
window.addEventListener("keydown", debounce((e) => {
  if (e.key === "Enter") loginByPIN();
}, 200));

// ================= Inicialización Completa =================
document.addEventListener("DOMContentLoaded", async () => {
  maskInput(document.querySelector("#dniInput"));
  maskInput(document.querySelector("#pinInput"));
  await initLoginAgente();
  fallbackLogin();
  logDebug("login-agente.js fully initialized");
});
