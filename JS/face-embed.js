// /js/face-embed.js
// face-api.js con pesos LOCALES, sin npm. Carga tfjs/face-api desde CDN si faltan.

const TFJS_URL    = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@3.21.0/dist/tf.min.js';
const FACEAPI_URL = 'https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.min.js';

// Ruta a los pesos: usa la global si existe; si no, intenta ../models/faceapi/ (desde /js/)
const FACEAPI_WEIGHTS = (() => {
  if (typeof window !== 'undefined' && window.FACEAPI_MODELS_URL) return window.FACEAPI_MODELS_URL;
  try {
    return new URL('../models/faceapi/', import.meta.url).href;
  } catch {
    return '../models/faceapi/'; // fallback relativo
  }
})();

export const DEFAULTS = {
  threshold: 0.55,
  tiny: { inputSize: 256, scoreThreshold: 0.6 },
};

let _libReady = null;

function loadScript(src, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const exists = Array.from(document.scripts).find(s => s.src === src);
    if (exists && exists.dataset.loaded === '1') return resolve(true);
    if (exists) {
      exists.addEventListener('load', () => resolve(true), { once: true });
      exists.addEventListener('error', () => reject(new Error(`No se pudo cargar ${src}`)), { once: true });
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    s.defer = true;
    s.crossOrigin = 'anonymous';
    s.onload = () => { s.dataset.loaded = '1'; resolve(true); };
    s.onerror = () => reject(new Error(`No se pudo cargar ${src}`));
    document.head.appendChild(s);
    setTimeout(() => reject(new Error(`Timeout cargando ${src}`)), timeoutMs);
  });
}

async function ensureFaceApiLoaded() {
  if (!(typeof window !== 'undefined' && window.tf)) {
    await loadScript(TFJS_URL);
  }
  if (!(typeof window !== 'undefined' && window.faceapi)) {
    await loadScript(FACEAPI_URL);
  }
}

export async function ensureFaceModels() {
  if (_libReady) return _libReady;
  _libReady = (async () => {
    await ensureFaceApiLoaded();
    // Carga de pesos locales
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(FACEAPI_WEIGHTS),
      faceapi.nets.faceLandmark68Net.loadFromUri(FACEAPI_WEIGHTS),
      faceapi.nets.faceRecognitionNet.loadFromUri(FACEAPI_WEIGHTS),
    ]);
    return true;
  })();
  return _libReady;
}

// ---- Utils imagen ----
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

/** Devuelve Array<number> o null si no detecta rostro */
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();
  const img = await imgFromBlob(blob);
  if (!img.width || !img.height) return null;
  const canvas = canvasFromImage(img);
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
