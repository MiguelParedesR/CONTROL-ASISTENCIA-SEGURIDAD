// Embeddings faciales con MediaPipe Tasks (ES Modules).
// Carga el paquete ESM desde CDN (sin vision_bundle.js) y usa un modelo local same-origin.
// API exportada: DEFAULTS, ensureFaceModels(), descriptorFromBlob(), avgVectors(), euclidean().

export const DEFAULTS = {
  threshold: 0.28,
  timeoutMs: 8000, // (ya no se usa con detect() síncrono, lo dejamos por compatibilidad)
};

let _ready = null;
let _landmarker = null;
let _esmModule = null;
let _wasmDir = null;

// Modelo local (same-origin => sin CORS)
const LOCAL_TASK = "/assets/models/face_landmarker.task";

// Buckets oficiales de modelos (fallback si el local no está)
const GOOGLE_TASK_URLS = [
  // Float16
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
  // Int8 (alternativa)
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/int8/latest/face_landmarker.task",
];

// Candidatos ESM (robusto a caídas puntuales de CDN/versiones)
const TASKS_VISION_ESM_CANDIDATES = [
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.7/+esm",
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.6/+esm",
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/+esm",
];

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function pickModelUrl() {
  // 1) Intentar local
  try {
    const res = await fetch(LOCAL_TASK, { method: "HEAD" });
    if (res.ok) return LOCAL_TASK;
  } catch (_) {}
  // 2) Buckets oficiales de Google
  for (const url of GOOGLE_TASK_URLS) {
    try {
      const res = await fetch(url, { method: "HEAD", mode: "cors" });
      if (res.ok) return url;
    } catch (_) {}
  }
  // 3) Último recurso: local aunque falle (deja error claro en createFromOptions)
  return LOCAL_TASK;
}

async function warmupLandmarker() {
  const c = document.createElement('canvas');
  c.width = 320; c.height = 240;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0,0,320,240);
  try {
    // detect() es síncrono en IMAGE mode; esto inicializa el runtime
    _landmarker.detect(c);
  } catch (_) {}
}

async function importTasksVisionESM() {
  if (_esmModule && _wasmDir) return { mod: _esmModule, wasmDir: _wasmDir };
  let lastErr = null;
  for (const url of TASKS_VISION_ESM_CANDIDATES) {
    try {
      const mod = await import(/* @vite-ignore */ url);
      // Derivar el directorio WASM coherente con la versión importada
      // Ej: ".../@mediapipe/tasks-vision@0.10.7/+esm" -> ".../@mediapipe/tasks-vision@0.10.7/wasm"
      const wasmDir = url.replace("/+esm", "/wasm").replace("+esm", "wasm");
      _esmModule = mod;
      _wasmDir = wasmDir;
      return { mod, wasmDir };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("No se pudo importar @mediapipe/tasks-vision como ESM.");
}

export async function ensureFaceModels() {
  if (_ready) return _ready;
  _ready = (async () => {
    const { mod, wasmDir } = await importTasksVisionESM();
    const { FilesetResolver, FaceLandmarker } = mod;

    const modelAssetPath = await pickModelUrl();
    const fileset = await FilesetResolver.forVisionTasks(wasmDir);

    _landmarker = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath },
      runningMode: 'IMAGE',     // Modo imagen: detect() síncrono
      numFaces: 1,
      // Umbrales un poco más permisivos
      minFaceDetectionConfidence: 0.08,
      minFacePresenceConfidence: 0.08,
      minTrackingConfidence: 0.08,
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

function canvasFromImageSized(img, targetW, targetH) {
  const w0 = img.width || img.naturalWidth;
  const h0 = img.height || img.naturalHeight;
  const ratio = (w0 || 1) / (h0 || 1);
  let w = targetW, h = Math.round(targetW / ratio);
  if (h > targetH) { h = targetH; w = Math.round(targetH * ratio); }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return c;
}

// ---------- Landmarks → Descriptor ----------
function landmarksToDescriptor(landmarks) {
  // landmarks: array de {x,y,z} normalizados [0..1]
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

// ---------- API principal ----------
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();
  const img = await imgFromBlob(blob);

  // Intento 1: un poco más grande (ayuda en rostros pequeños/lejanos)
  const canvases = [
    canvasFromImageSized(img, 960, 720),
    canvasFromImageSized(img, 640, 480),
  ];

  for (const canvas of canvases) {
    try {
      // detect() ES SINCRONO en IMAGE mode
      const result = _landmarker.detect(canvas);
      const faces = result?.faceLandmarks;
      const f = faces && faces[0];
      if (f && f.length) return landmarksToDescriptor(f);
    } catch (_) {
      // si algo falla en este tamaño, probamos el siguiente
    }
  }

  // Si no logramos detectar en ninguno de los tamaños:
  return null;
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
