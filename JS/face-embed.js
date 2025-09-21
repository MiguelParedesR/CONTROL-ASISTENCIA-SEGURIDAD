// /js/face-embed.js
// ============================================================
// Embeddings faciales con MediaPipe Tasks (ESM robusto).
// - Carga por dynamic import() desde múltiples CDNs o local.
// - Fallback fetch->Blob->import() para esquivar MIME/CORS raros.
// - Intenta varias bases de WASM.
// - Mantiene el mismo descriptor XY (centrado + normalizado) compatible con tu BBDD.
// - Corrige "promise.then is not a function" envolviendo detect() con Promise.resolve().
// - Incluye fallback FaceDetector si no detecta a la primera.
// ============================================================

export const DEFAULTS = {
  threshold: 0.24,   // más estricto para reducir falsos positivos
  timeoutMs: 8000,
};

let _ready = null;
let _landmarker = null;

// ---- Rutas preferidas ----
const LOCAL_BUNDLE_CANDIDATES = [
  // Si copiaste el bundle localmente, deja uno de estos:
  "/libs/mediapipe/vision_bundle.mjs",
  "/libs/mediapipe/vision_bundle.js",
];

const CDN_BUNDLE_CANDIDATES = [
  // Correcto: @mediapipe/tasks-vision  (no "task-vision")
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.7/vision_bundle.js",
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/vision_bundle.js",
  "https://unpkg.com/@mediapipe/tasks-vision@0.10.7/vision_bundle.js",
  "https://unpkg.com/@mediapipe/tasks-vision@0.10.3/vision_bundle.js",
];

const WASM_BASES = [
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.7/wasm",
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/wasm",
  "https://unpkg.com/@mediapipe/tasks-vision@0.10.7/wasm",
  "https://unpkg.com/@mediapipe/tasks-vision@0.10.3/wasm",
  "/libs/mediapipe/wasm", // opcional si lo tienes local
];

// Modelo .task (usa tu copia local si la tienes)
const LOCAL_TASK = "/assets/models/face_landmarker.task";
const GOOGLE_TASK_URLS = [
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/int8/latest/face_landmarker.task",
];

// ---- Utils pequeñas ----
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function withTimeout(promise, ms, label='operación') {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Tiempo excedido en ${label}.`)), ms);
    Promise.resolve(promise).then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

// ---- Carga robusta del ESM vision_bundle ----
async function tryImport(src) {
  // 1) intentar import() directo
  try {
    return await import(/* @vite-ignore */ src);
  } catch (_) {}

  // 2) intentar fetch -> blob -> import()
  try {
    const res = await fetch(src, { credentials: "omit", mode: "cors" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const code = await res.text();
    // fuerza MIME js apropiado con Blob
    const blob = new Blob([code], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    try {
      const mod = await import(/* @vite-ignore */ url);
      URL.revokeObjectURL(url);
      return mod;
    } catch (e2) {
      URL.revokeObjectURL(url);
      throw e2;
    }
  } catch (e) {
    throw new Error(`Fallo al cargar: ${src}`);
  }
}

let _mpModule = null;
async function ensureMediaPipeBundle() {
  if (_mpModule) return _mpModule;

  const candidates = [...LOCAL_BUNDLE_CANDIDATES, ...CDN_BUNDLE_CANDIDATES];
  let lastErr = null;
  for (const src of candidates) {
    try {
      const mod = await tryImport(src);
      // Exponer a window para compatibilidad con el resto del código
      if (mod?.FilesetResolver && mod?.FaceLandmarker) {
        window.FilesetResolver = mod.FilesetResolver;
        window.FaceLandmarker = mod.FaceLandmarker;
        _mpModule = mod;
        return _mpModule;
      }
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("No se pudo cargar MediaPipe Tasks (vision_bundle).");
}

async function pickWasmBase() {
  for (const base of WASM_BASES) {
    try {
      const test = `${base.replace(/\/+$/,'')}/vision_wasm_internal.js`;
      const res = await fetch(test, { method: "HEAD" });
      if (res.ok) return base;
    } catch (_) {}
  }
  // último recurso: jsDelivr sin versión
  return "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm";
}

async function pickModelUrl() {
  try {
    const res = await fetch(LOCAL_TASK, { method: "HEAD" });
    if (res.ok) return LOCAL_TASK;
  } catch (_) {}
  for (const url of GOOGLE_TASK_URLS) {
    try {
      const res = await fetch(url, { method: "HEAD" });
      if (res.ok) return url;
    } catch (_) {}
  }
  return LOCAL_TASK; // si no, que falle explícito y sepamos
}

async function warmupLandmarker() {
  const c = document.createElement('canvas');
  c.width = 320; c.height = 240;
  const ctx = c.getContext('2d'); ctx.fillStyle = '#000'; ctx.fillRect(0,0,320,240);
  try { await _landmarker.detect(c); } catch (_) {}
}

// ---- Init principal ----
export async function ensureFaceModels() {
  if (_ready) return _ready;
  _ready = (async () => {
    await ensureMediaPipeBundle();
    if (!(window.FilesetResolver && window.FaceLandmarker)) {
      throw new Error("MediaPipe Tasks no está disponible en la página");
    }
    const wasmBase = await pickWasmBase();
    const fileset = await window.FilesetResolver.forVisionTasks(wasmBase);

    const modelAssetPath = await pickModelUrl();

    _landmarker = await window.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath },
      runningMode: 'IMAGE',
      numFaces: 1,
      minFaceDetectionConfidence: 0.12,
      minFacePresenceConfidence: 0.12,
      minTrackingConfidence: 0.12,
      outputFaceBlendshapes: false,
      outputFacialTransformationMatrixes: false,
    });

    await warmupLandmarker();
    return true;
  })();
  return _ready;
}

// ---------- Conversión imagen ----------
function imgFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo cargar la imagen.')); };
    img.src = url;
  });
}

function canvasFromImage(img) {
  const targetW = 640, targetH = 480;
  const w0 = img.width || img.naturalWidth || 640;
  const h0 = img.height || img.naturalHeight || 480;
  const ratio = w0 / Math.max(1, h0);
  let w = targetW, h = Math.round(targetW / ratio);
  if (h > targetH) { h = targetH; w = Math.round(targetH * ratio); }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return c;
}

// ---------- Landmarks → Descriptor (FORMATO COMPATIBLE) ----------
function landmarksToDescriptor(landmarks) {
  // landmarks: array de {x,y,z} normalizados [0..1]  (solo usamos XY)
  const xs = []; const ys = [];
  for (const p of landmarks) { xs.push(p.x); ys.push(p.y); }
  const meanX = xs.reduce((a,b)=>a+b,0)/xs.length;
  const meanY = ys.reduce((a,b)=>a+b,0)/ys.length;
  const nx = xs.map(v => v - meanX);
  const ny = ys.map(v => v - meanY);
  let rms = 0;
  for (let i=0;i<nx.length;i++) rms += nx[i]*nx[i] + ny[i]*ny[i];
  rms = Math.sqrt(rms / nx.length) || 1;
  const desc = new Float32Array(nx.length * 2);
  for (let i=0;i<nx.length;i++) {
    desc[i*2]   = nx[i] / rms;
    desc[i*2+1] = ny[i] / rms;
  }
  return Array.from(desc);
}

// ---------- Métricas ----------
export function euclidean(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i=0;i<a.length;i++) { const d = a[i]-b[i]; s += d*d; }
  return Math.sqrt(s);
}

export function cosineSim(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0, na = 0, nb = 0;
  for (let i=0;i<a.length;i++) { const x=a[i], y=b[i]; dot += x*y; na += x*x; nb += y*y; }
  const den = Math.sqrt(na)*Math.sqrt(nb) || 1e-12;
  return dot/den;
}

export function avgVectors(vectors) {
  if (!vectors?.length) return null;
  const len = vectors[0].length;
  const out = new Array(len).fill(0);
  for (const v of vectors) {
    if (!v || v.length !== len) return null;
    for (let i=0;i<len;i++) out[i] += v[i];
  }
  for (let i=0;i<len;i++) out[i] /= vectors.length;
  return out;
}

function percentile(arr, p) {
  if (!arr?.length) return 0;
  const sorted = [...arr].sort((x,y)=>x-y);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p/100) * sorted.length)));
  return sorted[idx];
}

export function computeAdaptiveThreshold(samples) {
  if (!samples?.length) return DEFAULTS.threshold;
  const mean = avgVectors(samples);
  if (!mean) return DEFAULTS.threshold;
  const dists = samples.map(s => euclidean(s, mean)).filter(Number.isFinite);
  if (!dists.length) return DEFAULTS.threshold;

  const maxD = Math.max(...dists);
  const p90 = percentile(dists, 90);
  const base = Math.max(p90, maxD);
  let th = base * 1.60 + 0.010;

  const MIN_TH = 0.16;
  const MAX_TH = 0.35;
  if (th < MIN_TH) th = MIN_TH;
  if (th > MAX_TH) th = MAX_TH;

  return th;
}

// ---------- Detección principal con fallback ----------
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();
  const img = await imgFromBlob(blob);
  const canvas = canvasFromImage(img);

  const result = await withTimeout(
    Promise.resolve(_landmarker.detect(canvas)),
    DEFAULTS.timeoutMs,
    'detección facial'
  );

  let faces = result?.faceLandmarks;
  let f = faces && faces[0];
  if (!f || !f.length) {
    // Fallback: recorte con FaceDetector
    if ("FaceDetector" in window) {
      try {
        const fd = new FaceDetector({ fastMode: true });
        const found = await fd.detect(canvas);
        const best = found?.[0];
        if (best?.boundingBox) {
          const bb = best.boundingBox;
          const pad = Math.round(Math.max(bb.width, bb.height) * 0.35);
          const x = Math.max(0, bb.x - pad);
          const y = Math.max(0, bb.y - pad);
          const w = Math.min(canvas.width - x, bb.width + pad*2);
          const h = Math.min(canvas.height - y, bb.height + pad*2);

          const c2 = document.createElement('canvas');
          c2.width = w; c2.height = h;
          c2.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);

          const result2 = await withTimeout(
            Promise.resolve(_landmarker.detect(c2)),
            DEFAULTS.timeoutMs,
            'detección facial (recorte)'
          );
          const faces2 = result2?.faceLandmarks;
          const f2 = faces2 && faces2[0];
          if (f2 && f2.length) return landmarksToDescriptor(f2);
        }
      } catch (_) {}
    }
    return null;
  }

  return landmarksToDescriptor(f);
}
