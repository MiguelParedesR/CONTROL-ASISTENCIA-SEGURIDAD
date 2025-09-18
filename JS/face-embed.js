// Utilidades para embeddings faciales en el navegador con face-api.js
// Requiere que el HTML cargue antes:
//   <script src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@3.21.0/dist/tf.min.js" defer></script>
//   <script src="https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.min.js" defer></script>

const PRIMARY_URL =
  (typeof window !== "undefined" && window.FACEAPI_MODELS_URL) ||
  "https://unpkg.com/face-api.js@0.22.2/weights";

// Fallbacks conocidos que sí tienen los weights
const FALLBACK_URLS = [
  PRIMARY_URL,
  "https://unpkg.com/face-api.js@0.22.2/weights",
  "https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/weights",
  "https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/weights"
];

export const DEFAULTS = {
  modelsUrl: PRIMARY_URL,
  tiny: { inputSize: 256, scoreThreshold: 0.6 },
  threshold: 0.55,
};

let _modelsLoadedPromise = null;

// Espera a que la global faceapi exista (por si hay carrera de carga con <script defer>)
async function waitForFaceApi(maxMs = 5000) {
  const start = Date.now();
  while (typeof faceapi === "undefined") {
    if (Date.now() - start > maxMs) {
      throw new Error(
        "face-api.js no está disponible. Verifica que TFJS 3.x y face-api 0.22.2 se cargan antes de tus módulos."
      );
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}

// Intenta cargar usando una URL base; si falla, lanza error para probar siguiente
async function tryLoadFrom(baseUrlRaw) {
  const base = (baseUrlRaw || "").replace(/\/+$/, "") + "/";
  await Promise.all([
    faceapi.nets.tinyFaceDetector.loadFromUri(base),
    faceapi.nets.faceLandmark68Net.loadFromUri(base),
    faceapi.nets.faceRecognitionNet.loadFromUri(base),
  ]);
  return base;
}

/** Carga modelos una sola vez con fallback entre CDNs. */
export function ensureFaceModels() {
  if (_modelsLoadedPromise) return _modelsLoadedPromise;

  _modelsLoadedPromise = (async () => {
    await waitForFaceApi();

    let lastErr = null;
    for (const url of FALLBACK_URLS) {
      try {
        const okBase = await tryLoadFrom(url);
        // Ajusta defaults al que funcionó
        DEFAULTS.modelsUrl = okBase;
        return true;
      } catch (e) {
        lastErr = e;
        // sigue con el siguiente CDN
      }
    }
    // Si ninguno funcionó, propaga el último error
    throw lastErr || new Error("No se pudieron cargar los modelos de face-api.js desde los CDNs.");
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
    img.onerror = () => {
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
  await ensureFaceModels();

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

/** (Opcional) Similitud coseno. */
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
