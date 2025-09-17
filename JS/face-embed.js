// /js/face-embed.js
// Utilidades para embeddings faciales en el navegador con face-api.js
// Requiere que el HTML cargue antes:
//   <script defer src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4"></script>
//   <script defer src="https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.min.js"></script>

const DEFAULT_MODELS_URL =
  typeof window !== "undefined" && window.FACEAPI_MODELS_URL
    ? window.FACEAPI_MODELS_URL
    : "https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/weights";

export const DEFAULTS = {
  modelsUrl: DEFAULT_MODELS_URL,
  // Opciones razonables para móvil (velocidad/calidad)
  tiny: { inputSize: 256, scoreThreshold: 0.6 },
  // Umbral típico de match con face-api.js (ajusta en tus pruebas)
  threshold: 0.55,
};

let _modelsLoadedPromise = null;

/** Verifica que faceapi esté disponible (cargado por <script ... face-api.min.js>) */
function assertFaceApiAvailable() {
  if (typeof faceapi === "undefined") {
    throw new Error(
      "face-api.js no está disponible. Asegúrate de cargar los <script> de tfjs y face-api antes de tus módulos."
    );
  }
}

/** Carga modelos una sola vez (idempotente). */
export function ensureFaceModels(modelsUrl = DEFAULTS.modelsUrl) {
  assertFaceApiAvailable();
  if (_modelsLoadedPromise) return _modelsLoadedPromise;

  _modelsLoadedPromise = (async () => {
    // Los 3 modelos básicos: detector, landmarks y reconocimiento
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(modelsUrl),
      faceapi.nets.faceLandmark68Net.loadFromUri(modelsUrl),
      faceapi.nets.faceRecognitionNet.loadFromUri(modelsUrl),
    ]);
    return true;
  })();

  return _modelsLoadedPromise;
}

/** Crea un <img> desde un Blob (compat wide, sin OffscreenCanvas requerido). */
async function imgFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(new Error("No se pudo cargar la imagen desde Blob."));
    };
    img.src = url;
  });
}

/** Dibuja la imagen en un canvas y devuelve el canvas. */
function canvasFromImage(img) {
  const c = document.createElement("canvas");
  c.width = img.naturalWidth || img.width || 0;
  c.height = img.naturalHeight || img.height || 0;
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/**
 * Obtiene el descriptor (embedding) desde un Blob.
 * Devuelve: Array<number> de longitud ~128, o null si no detecta rostro.
 */
export async function descriptorFromBlob(blob, tinyOpts = DEFAULTS.tiny) {
  assertFaceApiAvailable();
  await ensureFaceModels();

  // Imagen -> Canvas -> Detección
  const img = await imgFromBlob(blob);
  if (!img.width || !img.height) return null;
  const canvas = canvasFromImage(img);

  const det = await faceapi
    .detectSingleFace(canvas, new faceapi.TinyFaceDetectorOptions(tinyOpts))
    .withFaceLandmarks()
    .withFaceDescriptor();

  return det?.descriptor ? Array.from(det.descriptor) : null;
}

/** Promedia varios vectores (misma longitud). */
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

/** Distancia euclídea entre dos vectores. */
export function euclidean(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}

/** (Opcional) Similitud coseno. No se usa por defecto pero puede ayudarte a depurar. */
export function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

// ---------- FIN DE ARCHIVO ----------
