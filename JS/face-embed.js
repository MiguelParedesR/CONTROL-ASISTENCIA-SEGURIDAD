// /js/face-embed.js
// Soporta Human (preferido) y fallback a face-api.js, ambos vía CDN sin npm.

// Rutas por defecto de modelos
const HUMAN_MODELS = 'https://cdn.jsdelivr.net/npm/@vladmandic/human/models';
const FACEAPI_WEIGHTS =
  (typeof window !== 'undefined' && window.FACEAPI_MODELS_URL)
    ? window.FACEAPI_MODELS_URL
    : 'https://unpkg.com/face-api.js@0.22.2/weights';

export const DEFAULTS = {
  threshold: 0.55, // umbral para match (ajusta con tus pruebas)
  tiny: { inputSize: 256, scoreThreshold: 0.6 }, // usado sólo si se cae a face-api
};

let LIB = null;          // 'human' | 'faceapi'
let HUMAN = null;        // instancia de Human
let _modelsLoaded = null;

// Utilidad: crear <img> desde Blob
function imgFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo cargar la imagen desde Blob.')); };
    img.src = url;
  });
}
// Canvas desde <img>
function canvasFromImage(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || img.width || 0;
  c.height = img.naturalHeight || img.height || 0;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}

// --- Resolución robusta de Human desde CDN (diferentes builds) ---
function resolveHumanConstructorOrInstance() {
  // 1) ¿Ya hay instancia global lista? (algunas builds exponen window.human como instancia)
  if (typeof window !== 'undefined' && window.human && typeof window.human.load === 'function') {
    return { instance: window.human, ctor: null };
  }
  // 2) ¿Clase expuesta como global Human?
  if (typeof window !== 'undefined' && typeof window.Human === 'function') {
    return { instance: null, ctor: window.Human };
  }
  // 3) ¿Clase expuesta como human.Human?
  if (typeof window !== 'undefined' && window.human && typeof window.human.Human === 'function') {
    return { instance: null, ctor: window.human.Human };
  }
  return { instance: null, ctor: null };
}

async function loadHumanOnce() {
  const { instance, ctor } = resolveHumanConstructorOrInstance();
  if (!instance && !ctor) {
    throw new Error('Human no está disponible en la página (ni Human ni human.Human ni instancia global human).');
  }

  if (!HUMAN) {
    if (instance) {
      // Ya existe instancia global lista para usar
      HUMAN = instance;
    } else {
      // Creamos nueva instancia
      HUMAN = new ctor({
        modelBasePath: HUMAN_MODELS,
        cacheModels: true,
        // backend: 'webgl', // Human auto-selecciona; si tienes problemas, descomenta y ajusta
        warmup: 'face',
        face: {
          detector: { maxDetected: 1 },
          // El embedding (descriptor) se carga con los modelos por defecto
        },
      });
    }
  }
  await HUMAN.load(); // idempotente, solo carga si falta algo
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

/** Carga modelos una sola vez (usa Human si está, si no, cae a face-api). */
export async function ensureFaceModels() {
  if (_modelsLoaded) return _modelsLoaded;
  _modelsLoaded = (async () => {
    // Preferimos Human si el script CDN está cargado
    const humanAvailable =
      (typeof window !== 'undefined' && (window.Human || (window.human && (window.human.Human || window.human.load))));
    if (humanAvailable) {
      await loadHumanOnce();
      return true;
    }
    // Fallback a face-api.js si está presente
    if (typeof window !== 'undefined' && typeof window.faceapi !== 'undefined') {
      await loadFaceApiOnce();
      return true;
    }
    throw new Error('No hay librería de rostro disponible (ni Human ni face-api). Carga Human en el HTML.');
  })();
  return _modelsLoaded;
}

/** Devuelve embedding desde un Blob (Array<number>) o null si no detecta rostro. */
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

/** Promedia vectores */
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

/** Distancia euclídea */
export function euclidean(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}
