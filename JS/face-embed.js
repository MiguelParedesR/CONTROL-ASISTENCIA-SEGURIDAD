// /js/face-embed.js
// Embeddings faciales con MediaPipe Tasks (ESM) usando WASM local con fallback a CDN.
// - API: ensureFaceModels, descriptorFromBlob, avgVectors, euclidean, cosineSim, DEFAULTS.

export const DEFAULTS = {
  threshold: 0.28,
  timeoutMs: 8000,
};

// Rutas locales (lo que tú querías usar)
const WASM_BASE_LOCAL = "/libs/mediapipe/wasm";
const MODEL_PATH_LOCAL = "/assets/models/face_landmarker.task";

// Fallbacks 100% funcionales (CDN oficiales)
const WASM_BASE_CDN =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.7/wasm";
const MODEL_PATH_CDN =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

let _initPromise = null;
let _landmarker = null;
let _fileset = null;

function toPromise(val) {
  return val && typeof val.then === "function" ? val : Promise.resolve(val);
}

function withTimeout(promiseOrVal, ms, label = "operación") {
  return new Promise((resolve, reject) => {
    const t = setTimeout(
      () => reject(new Error(`Tiempo excedido en ${label}.`)),
      ms
    );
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

// FIX: consola - degradar warning interno W1101 de MediaPipe
async function withMediapipeWarnSilenced(factory) {
  const originalWarn = console.warn;
  console.warn = (...args) => {
    const first = args[0];
    if (
      typeof first === "string" &&
      first.includes("FaceBlendshapesGraph acceleration to xnnpack")
    ) {
      if (typeof console.debug === "function") {
        console.debug("[V1] Mediapipe:", ...args);
      }
      return;
    }
    originalWarn.apply(console, args);
  };
  try {
    return await factory();
  } finally {
    console.warn = originalWarn;
  }
}

async function imgFromBlob(blob) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob);
    } catch (error) {
      console.warn("[FaceEmbed] createImageBitmap falló, usando Image()", error?.message || error);
    }
  }
  return await new Promise((resolve, reject) => {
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
  if (typeof img.close === "function") {
    try {
      img.close();
    } catch (_) {}
  }
  return c;
}

function landmarksToDescriptor(landmarks) {
  const xs = [],
    ys = [];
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

async function warmupLandmarker() {
  try {
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 240;
    await toPromise(_landmarker.detect(c));
  } catch (_) {}
}

export async function ensureFaceModels() {
  if (_initPromise) return _initPromise;

  _initPromise = (async () => {
    const { FaceLandmarker, FilesetResolver } = await import(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.7"
    );

    // 1) Intento LOCAL
    try {
      _fileset = await FilesetResolver.forVisionTasks(WASM_BASE_LOCAL);
      _landmarker = await withMediapipeWarnSilenced(() =>
        FaceLandmarker.createFromOptions(_fileset, {
          baseOptions: { modelAssetPath: MODEL_PATH_LOCAL, delegate: "CPU" },
          runningMode: "IMAGE",
          numFaces: 1,
          minFaceDetectionConfidence: 0.12,
          minFacePresenceConfidence: 0.12,
          minTrackingConfidence: 0.12,
          outputFaceBlendshapes: false,
          outputFacialTransformationMatrixes: false,
        })
      );
      await warmupLandmarker();
      console.info("[V1] Usando modelos LOCAL");
      return true;
    } catch (eLocal) {
      console.warn(
        "[V1] Local falló, conmutando a CDN.",
        eLocal?.message || eLocal
      );
    }

    // 2) Fallback CDN (WASM y .task oficial)
    _fileset = await FilesetResolver.forVisionTasks(WASM_BASE_CDN);
    _landmarker = await withMediapipeWarnSilenced(() =>
      FaceLandmarker.createFromOptions(_fileset, {
        baseOptions: { modelAssetPath: MODEL_PATH_CDN, delegate: "CPU" },
        runningMode: "IMAGE",
        numFaces: 1,
        minFaceDetectionConfidence: 0.12,
        minFacePresenceConfidence: 0.12,
        minTrackingConfidence: 0.12,
        outputFaceBlendshapes: false,
        outputFacialTransformationMatrixes: false,
      })
    );
    await warmupLandmarker();
    console.info("[V1] Usando modelos CDN");
    return true;
  })();

  return _initPromise;
}

export async function descriptorFromBlob(blob) {
  await ensureFaceModels();
  const img = await imgFromBlob(blob);
  const canvas = canvasFromImage(img);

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

export function cosineSim(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  na = Math.sqrt(na) || 1;
  nb = Math.sqrt(nb) || 1;
  return dot / (na * nb);
}
// Fin /js/face-embed.js
