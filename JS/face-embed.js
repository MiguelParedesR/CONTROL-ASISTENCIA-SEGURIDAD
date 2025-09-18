// /js/face-embed.js
// Soporta Human (preferido) y fallback a face-api.js, ambos vía CDN sin npm.

// Config por defecto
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

async function loadHumanOnce() {
  // window.Human lo expone el script CDN: https://cdn.jsdelivr.net/npm/@vladmandic/human/dist/human.js
  if (typeof window === 'undefined' || typeof window.Human === 'undefined') {
    throw new Error('Human no está disponible en la página.');
  }
  if (!HUMAN) {
    HUMAN = new window.Human({
      // modelos desde CDN público
      modelBasePath: HUMAN_MODELS,
      cacheModels: true,
      backend: 'webgl',
      warmup: 'face',
      face: {
        detector: { maxDetected: 1 },
        // El embedding (descriptor) depende de que Human cargue el modelo de "face recognition" internamente
        // Con config por defecto + modelBasePath es suficiente.
      },
    });
  }
  await HUMAN.load();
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
    if (typeof window !== 'undefined' && typeof window.Human !== 'undefined') {
      // Preferimos Human
      await loadHumanOnce();
      return true;
    }
    if (typeof window !== 'undefined' && typeof window.faceapi !== 'undefined') {
      // Fallback a face-api.js
      await loadFaceApiOnce();
      return true;
    }
    // Ninguna librería cargada en la página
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
    const result = await HUMAN.detect(canvas);      // detecta caras
    const f = result?.face?.[0];
    const emb = f?.embedding || f?.descriptor || null; // distintas versiones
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
