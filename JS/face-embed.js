// /js/face-embed.js
// Embeddings faciales con MediaPipe Tasks (ESM) usando WASM local.
// - Sin vision_bundle.js (UMD).
// - Usa FilesetResolver.forVisionTasks apuntando a /libs/mediapipe/wasm.
// - Mantiene la API: ensureFaceModels, descriptorFromBlob, avgVectors, euclidean, DEFAULTS.

export const DEFAULTS = {
  threshold: 0.28,   // ajusta si quieres más estricto (~0.22–0.26) o más laxo (~0.30)
  timeoutMs: 8000,
};

// Rutas locales (ajústalas si cambias tu estructura)
const WASM_BASE_LOCAL = "/libs/mediapipe/wasm";
const MODEL_PATH_LOCAL = "/assets/models/face_landmarker.task";

let _initPromise = null;
let _landmarker = null;
let _fileset = null;

// ---------- Utils ----------
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function toPromise(val) {
  // MediaPipe a veces retorna síncrono; lo convertimos en promesa si no lo es
  return val && typeof val.then === "function" ? val : Promise.resolve(val);
}

function withTimeout(promiseOrVal, ms, label = "operación") {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Tiempo excedido en ${label}.`)), ms);
    toPromise(promiseOrVal).then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

function imgFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("No se pudo cargar la imagen."));
    };
    img.src = url;
  });
}

function canvasFromImage(img) {
  const targetW = 640,
    targetH = 480;
  const w0 = img.width || img.naturalWidth || 640;
  const h0 = img.height || img.naturalHeight || 480;
  const ratio = w0 / h0;
  let w = targetW,
    h = Math.round(targetW / ratio);
  if (h > targetH) {
    h = targetH;
    w = Math.round(targetH * ratio);
  }
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d").drawImage(img, 0, 0, w, h);
  return c;
}

// landmarks: array de {x,y,z} [0..1] → vector normalizado (descriptor)
function landmarksToDescriptor(landmarks) {
  const xs = [];
  const ys = [];
  for (const p of landmarks) {
    xs.push(p.x);
    ys.push(p.y);
  }
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  const nx = xs.map((v) => v - meanX);
  const ny = ys.map((v) => v - meanY);
  let rms = 0;
  for (let i = 0; i < nx.length; i++) rms += nx[i] * nx[i] + ny[i] * ny[i];
  rms = Math.sqrt(rms / nx.length) || 1;
  const desc = new Float32Array(nx.length * 2);
  for (let i = 0; i < nx.length; i++) {
    desc[i * 2] = nx[i] / rms;
    desc[i * 2 + 1] = ny[i] / rms;
  }
  return Array.from(desc);
}

// Pequeño warmup para “despertar” el WASM y evitar el primer lag
async function warmupLandmarker() {
  try {
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 240;
    // detect puede ser síncrono, lo envolvemos igual
    await toPromise(_landmarker.detect(c));
  } catch (_) {}
}

// ---------- Inicialización principal ----------
export async function ensureFaceModels() {
  if (_initPromise) return _initPromise;

  _initPromise = (async () => {
    // 1) Import dinámico ESM (sin vision_bundle.js)
    const { FaceLandmarker, FilesetResolver } = await import(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.7"
    );

    // 2) Preparar runtime WASM usando los archivos locales
    //    Deben existir: /libs/mediapipe/wasm/vision_wasm_internal.js y .wasm
    _fileset = await FilesetResolver.forVisionTasks(WASM_BASE_LOCAL);

    // 3) Cargar el modelo .task (local)
    //    Ya no hacemos HEADs ni múltiples URLs; usamos el tuyo local para máxima estabilidad
    _landmarker = await FaceLandmarker.createFromOptions(_fileset, {
      baseOptions: {
        modelAssetPath: MODEL_PATH_LOCAL, // mismo origin => sin CORS
        delegate: "CPU",
      },
      runningMode: "IMAGE",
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

  return _initPromise;
}

// ---------- API: blob → descriptor ----------
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();
  const img = await imgFromBlob(blob);
  const canvas = canvasFromImage(img);

  // detect puede ser síncrono o promesa; y le aplicamos timeout
  const result = await withTimeout(
    _landmarker.detect(canvas),
    DEFAULTS.timeoutMs,
    "detección facial"
  );

  const faces = result?.faceLandmarks;
  const f = faces && faces[0];
  if (!f || !f.length) return null;

  return landmarksToDescriptor(f);
}

// ---------- Helpers de vectores ----------
export function avgVectors(vectors) {
  if (!vectors?.length) return null;
  const len = vectors[0].length;
  const out = new Array(len).fill(0);
  for (const v of vectors) {
    if (!v || v.length !== len) return null;
    for (let i = 0; i < len; i++) out[i] += v[i];
  }
  for (let i = 0; i < len; i++) out[i] /= vectors.length;
  return out;
}

export function euclidean(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}
