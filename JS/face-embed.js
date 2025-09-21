// /js/face-embed.js
// Embeddings faciales con MediaPipe Tasks (ESM).
// - Descriptor mejorado: XYZ + alineación por PCA 2D + normalización RMS.
// - Umbral adaptativo por usuario (para guardar en registro si hay columna).
//
// Requisitos en la página: cargar @mediapipe/tasks-vision como ESM (ya lo tienes)
//   import { FaceLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.7";
// y NO cargar vision_bundle.js.
//
// Este archivo NO inserta <script> ni vision_bundle.js. Solo usa los globals que
// la página crea con el import ESM (o con import() dinámico). Si no existen,
// hace un import() dinámico como fallback.

export const DEFAULTS = {
  // Fallback conservador si no tenemos umbral por usuario en DB:
  // Este valor funciona bien con el descriptor mejorado (XYZ+PCA+RMS)
  // y suele separar intra-persona vs inter-persona.
  threshold: 0.065,
  timeoutMs: 8000,
};

// Estado interno
let _ready = null;
let _landmarker = null;

// Dónde están los binarios WASM (para FilesetResolver)
const WASM_BASE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.7/wasm";

// Modelo .task (local por defecto; si no existe, usa bucket oficial)
const LOCAL_TASK = "/assets/models/face_landmarker.task";
const GOOGLE_TASK_URLS = [
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/int8/latest/face_landmarker.task",
];

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function pickModelUrl() {
  try {
    const res = await fetch(LOCAL_TASK, { method: "HEAD" });
    if (res.ok) return LOCAL_TASK;
  } catch (_) {}
  for (const url of GOOGLE_TASK_URLS) {
    try {
      const r = await fetch(url, { method: "HEAD" });
      if (r.ok) return url;
    } catch (_) {}
  }
  return LOCAL_TASK;
}

async function warmupLandmarker() {
  const c = document.createElement('canvas');
  c.width = 320; c.height = 240;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0,0,c.width,c.height);
  try { await _landmarker.detect(c); } catch (_) {}
}

/**
 * Asegura que FaceLandmarker esté listo usando el import ESM
 * que tú ya haces en registro.html/login-agente.html. Si por alguna razón
 * no existen los globals, intenta un import() dinámico.
 */
export async function ensureFaceModels() {
  if (_ready) return _ready;
  _ready = (async () => {
    // Si la página ya importó el módulo ESM, tendremos estos globals:
    let FaceLandmarker = window.FaceLandmarker;
    let FilesetResolver = window.FilesetResolver;

    // Fallback: import dinámico
    if (!FaceLandmarker || !FilesetResolver) {
      try {
        const mod = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.7");
        FaceLandmarker = mod.FaceLandmarker;
        FilesetResolver = mod.FilesetResolver;
        // Exponer (opcional) por si otros módulos en tu app lo usan
        window.FaceLandmarker = FaceLandmarker;
        window.FilesetResolver = FilesetResolver;
      } catch (e) {
        throw new Error("No se pudo importar tasks-vision ESM: " + (e?.message || e));
      }
    }

    const modelAssetPath = await pickModelUrl();
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);

    _landmarker = await FaceLandmarker.createFromOptions(fileset, {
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
  const ratio = w0 / (h0 || 1);
  let w = targetW, h = Math.round(targetW / (ratio || 1));
  if (h > targetH) { h = targetH; w = Math.round(targetH * (ratio || 1)); }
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

// ---------- Matemática y descriptores ----------
/**
 * PCA 2D: devuelve el ángulo (radianes) del primer autovector respecto de +X.
 * Entrada: arrays nx[], ny[] ya centrados (sin media).
 */
function pcaAngle2D(nx, ny) {
  const n = nx.length || 1;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const x = nx[i], y = ny[i];
    sxx += x * x;
    syy += y * y;
    sxy += x * y;
  }
  // Matriz de covarianza (sin dividir por n, basta para dirección)
  // [sxx sxy; sxy syy]
  const a = sxx, b = sxy, d = syy;
  const trace = a + d;
  const delta = Math.sqrt((a - d) * (a - d) + 4 * b * b);
  const lambda1 = (trace + delta) / 2;
  // Eigenvector del mayor autovalor:
  let vx = b, vy = lambda1 - a;
  if (Math.abs(vx) < 1e-12 && Math.abs(vy) < 1e-12) {
    // degenerado: escoger un eje por defecto
    if (a >= d) { vx = 1; vy = 0; } else { vx = 0; vy = 1; }
  }
  const angle = Math.atan2(vy, vx); // dirección del autovector principal
  return angle; // radianes
}

/**
 * landmarks → descriptor robusto (XYZ, alineado por PCA, normalizado RMS)
 */
function landmarksToDescriptor(landmarks) {
  const n = landmarks.length;
  if (!n) return null;

  // Medias
  let mx = 0, my = 0, mz = 0;
  for (let i = 0; i < n; i++) {
    const p = landmarks[i];
    mx += p.x; my += p.y; mz += (p.z || 0);
  }
  mx /= n; my /= n; mz /= n;

  // Vectores centrados
  const nx = new Array(n);
  const ny = new Array(n);
  const nz = new Array(n);
  for (let i = 0; i < n; i++) {
    const p = landmarks[i];
    nx[i] = p.x - mx;
    ny[i] = p.y - my;
    nz[i] = (p.z || 0) - mz;
  }

  // Alineación: PCA 2D sobre (nx, ny). Rotamos para poner el 1er componente en +X.
  const ang = pcaAngle2D(nx, ny);
  const cosA = Math.cos(-ang), sinA = Math.sin(-ang); // rotación inversa
  const rx = new Array(n);
  const ry = new Array(n);
  for (let i = 0; i < n; i++) {
    const x = nx[i], y = ny[i];
    rx[i] = x * cosA - y * sinA;
    ry[i] = x * sinA + y * cosA;
  }

  // Normalización RMS en las 3 dimensiones combinadas
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    s2 += rx[i] * rx[i] + ry[i] * ry[i] + nz[i] * nz[i];
  }
  const rms = Math.sqrt((s2 / n) || 1e-9);
  const out = new Array(n * 3);
  for (let i = 0; i < n; i++) {
    out[i * 3] = rx[i] / rms;          // X'
    out[i * 3 + 1] = ry[i] / rms;      // Y'
    out[i * 3 + 2] = nz[i] / rms;      // Z'
  }
  return out;
}

// ---------- API principal ----------
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();
  const img = await imgFromBlob(blob);
  const canvas = canvasFromImage(img);

  const task = _landmarker.detect(canvas);
  const result = await withTimeout(task, DEFAULTS.timeoutMs, 'detección facial');

  const faces = result?.faceLandmarks;
  const f = faces && faces[0];
  if (!f || !f.length) return null;

  return landmarksToDescriptor(f);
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

export function euclidean(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i=0;i<a.length;i++) { const d = a[i]-b[i]; s += d*d; }
  return Math.sqrt(s);
}

// Percentil simple (sin interpolación fina, suficiente para calibrar)
function percentile(arr, p) {
  if (!arr?.length) return 0;
  const sorted = [...arr].sort((x,y)=>x-y);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p/100) * sorted.length)));
  return sorted[idx];
}

/**
 * Calcula umbral adaptativo a partir de muestras (p.ej. 3 capturas).
 * Devuelve un número (threshold) pensado para usarse con el descriptor actual.
 */
export function computeAdaptiveThreshold(samples) {
  if (!samples?.length) return DEFAULTS.threshold;
  const mean = avgVectors(samples);
  if (!mean) return DEFAULTS.threshold;

  const dists = samples.map(s => euclidean(s, mean)).filter(Number.isFinite);
  if (!dists.length) return DEFAULTS.threshold;

  const maxD = Math.max(...dists);
  const p90 = percentile(dists, 90);
  const base = Math.max(p90, maxD);

  // Margen multiplicativo y red de seguridad:
  let th = base * 1.45 + 0.005;

  // Clampear a un rango razonable para evitar umbrales peligrosos:
  // (Estos valores nacen de testeos con el descriptor XYZ+PCA+RMS)
  const MIN_TH = 0.03;
  const MAX_TH = 0.20;
  if (th < MIN_TH) th = MIN_TH;
  if (th > MAX_TH) th = MAX_TH;

  return th;
}
