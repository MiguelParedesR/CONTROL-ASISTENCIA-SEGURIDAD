// /js/face-embed.js
// Soporta Human (preferido) y fallback a face-api.js, ambos vía CDN sin npm.

// Rutas por defecto de modelos
const HUMAN_MODELS = 'https://cdn.jsdelivr.net/npm/@vladmandic/human/models';
const FACEAPI_WEIGHTS =
  (typeof window !== 'undefined' && window.FACEAPI_MODELS_URL)
    ? window.FACEAPI_MODELS_URL
    : 'https://unpkg.com/face-api.js@0.22.2/weights';

export const DEFAULTS = {
  threshold: 0.55,
  tiny: { inputSize: 256, scoreThreshold: 0.6 },
};

let LIB = null;   // 'human' | 'faceapi'
let HUMAN = null; // instancia Human
let _modelsLoaded = null;

// Utils
function imgFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo cargar la imagen desde Blob.')); };
    img.src = url;
  });
}
function canvasFromImage(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || img.width || 0;
  c.height = img.naturalHeight || img.height || 0;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}

// --- Resolver Human en TODAS las variantes que exponen los CDNs ---
function resolveHumanExport() {
  // Instancia global ya creada
  if (typeof window !== 'undefined' && window.human && typeof window.human.detect === 'function') {
    return { instance: window.human, ctor: null };
  }
  // Clase como global 'Human'
  if (typeof window !== 'undefined' && typeof window.Human === 'function') {
    return { instance: null, ctor: window.Human };
  }
  // Clase como 'human.Human'
  if (typeof window !== 'undefined' && window.human && typeof window.human.Human === 'function') {
    return { instance: null, ctor: window.human.Human };
  }
  // Algunos bundles exportan constructor como 'human' función
  if (typeof window !== 'undefined' && typeof window.human === 'function') {
    return { instance: null, ctor: window.human };
  }
  // Algunos como 'human.default'
  if (typeof window !== 'undefined' && window.human && typeof window.human.default === 'function') {
    return { instance: null, ctor: window.human.default };
  }
  return { instance: null, ctor: null };
}

async function loadHumanOnce() {
  const { instance, ctor } = resolveHumanExport();
  if (!instance && !ctor) {
    throw new Error('Human no está disponible en la página (ni Human ni human.Human ni instancia global human).');
  }
  if (!HUMAN) {
    HUMAN = instance || new ctor({
      modelBasePath: HUMAN_MODELS,
      cacheModels: true,
      warmup: 'face',
      face: { detector: { maxDetected: 1 } },
    });
  }
  // Algunas builds crean HUMAN listo; 'load' existe e idempotente.
  if (typeof HUMAN.load === 'function') {
    await HUMAN.load();
  }
  LIB = 'human';
}

async function loadFaceApiOnce() {
  if (typeof window === 'undefined' || typeof window.faceapi === 'undefined') {
    throw new Error('face-api.js no está disponible en la página.');
  }
  const url = FACEAPI_WEIGHTS;
  await Promise.all([
    faceapi.nets.tinyFaceDetector.loadFromUri(url),
    faceapi.nets.faceLandmark68Net.loadFromUri(url),
    faceapi.nets.faceRecognitionNet.loadFromUri(url),
  ]);
  LIB = 'faceapi';
}

/** Carga modelos una sola vez: intenta Human y si falla, cae a face-api si está presente. */
export async function ensureFaceModels() {
  if (_modelsLoaded) return _modelsLoaded;
  _modelsLoaded = (async () => {
    try {
      await loadHumanOnce();
      return true;
    } catch (e) {
      // Fallback a face-api.js solo si está cargado en la página
      if (typeof window !== 'undefined' && typeof window.faceapi !== 'undefined') {
        await loadFaceApiOnce();
        return true;
      }
      throw e;
    }
  })();
  return _modelsLoaded;
}

/** Embedding desde Blob (Array<number>) o null si no detecta rostro. */
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();
  const img = await imgFromBlob(blob);
  const canvas = canvasFromImage(img);

  if (LIB === 'human') {
    const result = await HUMAN.detect(canvas);
    const f = result?.face?.[0];
    const emb = f?.embedding || f?.descriptor || null;
    return emb ? Array.from(emb) : null;
  }

  // Fallback: face-api
  const det = await faceapi
    .detectSingleFace(canvas, new faceapi.TinyFaceDetectorOptions(DEFAULTS.tiny))
    .withFaceLandmarks()
    .withFaceDescriptor();

  return det?.descriptor ? Array.from(det.descriptor) : null;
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
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}
