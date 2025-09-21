// /js/face-embed.js
// ============================================================
// Embeddings faciales con MediaPipe Tasks (UMD vision_bundle).
// COMPATIBLE con producción:
//  - Mantiene el descriptor usado en tu BBDD (XY centrado + normalizado RMS).
//  - Carga robusta del bundle UMD (varios CDNs + local).
//  - Arregla "promise.then is not a function" usando Promise.resolve().
//  - Fallback: si no detecta en la imagen completa, intenta recortar con FaceDetector.
//  - Umbral por defecto más estricto y utilidades de similitud.
// ============================================================

export const DEFAULTS = {
  // Más estricto que el inicial (~0.28). Mantiene compatibilidad y reduce falsos positivos.
  threshold: 0.24,
  timeoutMs: 8000,
};

let _ready = null;
let _landmarker = null;
let _bundleLoaded = null;

const LOCAL_BUNDLE = "/libs/mediapipe/vision_bundle.js";
const LOCAL_TASK   = "/assets/models/face_landmarker.task";

// Buckets oficiales de modelos
const GOOGLE_TASK_URLS = [
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/int8/latest/face_landmarker.task",
];

// Candidatos para el bundle UMD
const BUNDLE_SOURCES = [
  LOCAL_BUNDLE,
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/vision_bundle.js",
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.7/vision_bundle.js",
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/vision_bundle.js",
  "https://unpkg.com/@mediapipe/tasks-vision@0.10.7/vision_bundle.js",
  "https://unpkg.com/@mediapipe/tasks-vision@0.10.3/vision_bundle.js",
];

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function loadScriptOnce(src, timeoutMs = 9000) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.defer = true;
    s.crossOrigin = 'anonymous';
    let done = false;
    const cleanup = () => { if (t) clearTimeout(t); };
    s.onload = () => { done = true; cleanup(); resolve(); };
    s.onerror = () => { cleanup(); reject(new Error('Fallo al cargar: ' + src)); };
    const t = setTimeout(() => {
      if (!done) { reject(new Error('Timeout cargando: ' + src)); }
    }, timeoutMs);
    document.head.appendChild(s);
  });
}

async function ensureMediaPipeBundle() {
  if (window.FilesetResolver && window.FaceLandmarker) return;
  if (!_bundleLoaded) {
    _bundleLoaded = (async () => {
      let lastErr = null;
      for (const src of BUNDLE_SOURCES) {
        try {
          await loadScriptOnce(src, 9000);
          if (window.FilesetResolver && window.FaceLandmarker) return;
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr || new Error("No se pudo cargar MediaPipe Tasks (vision_bundle).");
    })();
  }
  return _bundleLoaded;
}

async function waitForGlobals(maxMs = 10000) {
  const start = performance.now();
  while (performance.now() - start < maxMs) {
    if (window.FilesetResolver && window.FaceLandmarker) return;
    await sleep(40);
  }
  throw new Error("MediaPipe Tasks no está disponible en la página");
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
  return LOCAL_TASK;
}

async function warmupLandmarker() {
  const c = document.createElement('canvas');
  c.width = 320; c.height = 240;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0,0,320,240);
  try { await _landmarker.detect(c); } catch (_) {}
}

export async function ensureFaceModels() {
  if (_ready) return _ready;
  _ready = (async () => {
    await ensureMediaPipeBundle();
    await waitForGlobals(10000);

    const modelAssetPath = await pickModelUrl();
    const base = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision"; // para resolver WASM
    const fileset = await window.FilesetResolver.forVisionTasks(`${base}/wasm`);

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

// ---------- Utilidades imagen ----------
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

function withTimeout(promise, ms, label='operación') {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Tiempo excedido en ${label}.`)), ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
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
  // Adaptado al descriptor XY (más “grande” que XYZ); rango razonable:
  // Se calcula desde la dispersión intra-usuario durante el registro.
  if (!samples?.length) return DEFAULTS.threshold;
  const mean = avgVectors(samples);
  if (!mean) return DEFAULTS.threshold;
  const dists = samples.map(s => euclidean(s, mean)).filter(Number.isFinite);
  if (!dists.length) return DEFAULTS.threshold;

  const maxD = Math.max(...dists);
  const p90 = percentile(dists, 90);
  const base = Math.max(p90, maxD);
  let th = base * 1.60 + 0.010;

  // Clamp más alto que XYZ por la escala:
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

  // Arreglo del "promise.then is not a function":
  const task = Promise.resolve(_landmarker.detect(canvas));
  const result = await withTimeout(task, DEFAULTS.timeoutMs, 'detección facial');

  let faces = result?.faceLandmarks;
  let f = faces && faces[0];
  if (!f || !f.length) {
    // Fallback: intentar recortar con FaceDetector (si existe)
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

          const result2 = await withTimeout(Promise.resolve(_landmarker.detect(c2)), DEFAULTS.timeoutMs, 'detección facial (recorte)');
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
// ============================================================
