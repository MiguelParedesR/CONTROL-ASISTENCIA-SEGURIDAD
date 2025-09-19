// /js/face-embed.js
// face-api.js local + TFJS (WebGL -> fallback WASM)
// Requiere que el HTML cargue (en ese orden):
//  1) tf.min.js 3.21.0
//  2) tf-backend-wasm.min.js 3.21.0
//  3) face-api.min.js 0.22.2
// y window.FACEAPI_MODELS_URL apunte a /models/faceapi

export const DEFAULTS = {
  modelsUrl: (typeof window !== 'undefined' && window.FACEAPI_MODELS_URL) ? window.FACEAPI_MODELS_URL : './models/faceapi',
  detect: { inputSize: 192, scoreThreshold: 0.5 }, // más rápido en móvil
  detectTimeoutMs: 8000, // 8s timeout de detección
  threshold: 0.55,       // umbral de match
};

let _modelsLoaded = null;

// -------- TFJS backend: WebGL -> WASM --------
async function ensureTfBackend() {
  if (typeof tf === 'undefined') throw new Error('TensorFlow.js no está disponible');
  await tf.ready();

  const backends = tf.getBackend();
  if (backends === 'webgl' || backends === 'wasm') return backends;

  // Intentar WebGL primero
  try {
    await tf.setBackend('webgl');
    await tf.ready();
    if (tf.getBackend() === 'webgl') return 'webgl';
  } catch (_) {}

  // Fallback a WASM
  try {
    if (tf.wasm && typeof tf.wasm.setWasmPaths === 'function') {
      tf.wasm.setWasmPaths('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@3.21.0/dist/');
    }
    await tf.setBackend('wasm');
    await tf.ready();
    return tf.getBackend();
  } catch (e) {
    throw new Error('No se pudo inicializar ni WebGL ni WASM para TFJS');
  }
}

// -------- Carga de modelos face-api (una vez) --------
export async function ensureFaceModels() {
  if (_modelsLoaded) return _modelsLoaded;

  _modelsLoaded = (async () => {
    if (typeof faceapi === 'undefined') throw new Error('face-api.js no está disponible');
    await ensureTfBackend();

    const url = DEFAULTS.modelsUrl;
    // Cargar si no están en cache
    const loaders = [];

    if (!faceapi.nets.tinyFaceDetector.params) {
      loaders.push(faceapi.nets.tinyFaceDetector.loadFromUri(url));
    }
    if (!faceapi.nets.faceLandmark68Net.params) {
      loaders.push(faceapi.nets.faceLandmark68Net.loadFromUri(url));
    }
    if (!faceapi.nets.faceRecognitionNet.params) {
      loaders.push(faceapi.nets.faceRecognitionNet.loadFromUri(url));
    }

    if (loaders.length) {
      await Promise.all(loaders);
    }
    return true;
  })();

  return _modelsLoaded;
}

// -------- Utilidades de imagen --------
function canvasFromImage(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || img.width || 0;
  c.height = img.naturalHeight || img.height || 0;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}

function imgFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo cargar la imagen desde Blob.')); };
    img.src = url;
  });
}

function withTimeout(promise, ms, label='operación') {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Tiempo excedido en ${label}.`)), ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

// Reducción para acelerar en móvil (sin perder mucha precisión)
function downscaleCanvas(canvas, maxSide = 720) {
  const { width, height } = canvas;
  const side = Math.max(width, height);
  if (side <= maxSide) return canvas;
  const scale = maxSide / side;
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const c2 = document.createElement('canvas');
  c2.width = w;
  c2.height = h;
  c2.getContext('2d').drawImage(canvas, 0, 0, w, h);
  return c2;
}

// -------- Embedding desde Blob --------
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();

  const img = await imgFromBlob(blob);
  if (!img.width || !img.height) return null;
  let canvas = canvasFromImage(img);
  canvas = downscaleCanvas(canvas, 720);

  const opts = new faceapi.TinyFaceDetectorOptions({
    inputSize: DEFAULTS.detect.inputSize,
    scoreThreshold: DEFAULTS.detect.scoreThreshold,
  });

  const task = faceapi
    .detectSingleFace(canvas, opts)
    .withFaceLandmarks()
    .withFaceDescriptor();

  const det = await withTimeout(task, DEFAULTS.detectTimeoutMs, 'detección facial');

  return det?.descriptor ? Array.from(det.descriptor) : null;
}

// -------- Utilidades de vectores --------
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
