// Embeddings con face-api.js vía CDN (sin Human, sin npm)

// Usa tus pesos locales si el HTML define window.FACEAPI_MODELS_URL, si no: /models/faceapi
const FACEAPI_WEIGHTS =
  (typeof window !== 'undefined' && window.FACEAPI_MODELS_URL)
    ? window.FACEAPI_MODELS_URL
    : '/models/faceapi';

export const DEFAULTS = {
  threshold: 0.55,                 // umbral de match
  tiny: { inputSize: 256, scoreThreshold: 0.6 }, // detector
  timeoutMs: 8000,                 // timeout de detección
  maxSide: 480                     // redimensionado previo
};

let _modelsLoaded = null;

// -------- Utils básicos --------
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

function downscaleCanvas(src, maxSide = DEFAULTS.maxSide) {
  const { width, height } = src;
  const max = Math.max(width, height);
  if (max <= maxSide) return src;
  const scale = maxSide / max;
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(src, 0, 0, w, h);
  return c;
}

function withTimeout(promise, ms = DEFAULTS.timeoutMs, label = 'detección') {
  let t;
  return Promise.race([
    promise,
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`Tiempo excedido en ${label}`)), ms); })
  ]).finally(() => clearTimeout(t));
}

// -------- Inicialización TFJS + modelos --------
async function initTfBackend() {
  if (typeof tf === 'undefined') throw new Error('TensorFlow.js no está disponible');
  try { await tf.setBackend('webgl'); } catch { /* fallback */ }
  await tf.ready();
  // warmup ligero
  tf.tidy(() => tf.zeros([1, 16]).add(tf.scalar(1)));
}

export async function ensureFaceModels() {
  if (_modelsLoaded) return _modelsLoaded;
  _modelsLoaded = (async () => {
    if (typeof faceapi === 'undefined') throw new Error('face-api.js no está disponible');
    await initTfBackend();

    const url = FACEAPI_WEIGHTS;
    // Carga explícita de los 3 modelos
    await faceapi.nets.tinyFaceDetector.loadFromUri(url);
    await faceapi.nets.faceLandmark68Net.loadFromUri(url);
    await faceapi.nets.faceRecognitionNet.loadFromUri(url);

    // Comprobación mínima
    if (!faceapi.nets.tinyFaceDetector.isLoaded) throw new Error('tinyFaceDetector no cargó');
    if (!faceapi.nets.faceLandmark68Net.isLoaded) throw new Error('faceLandmark68 no cargó');
    if (!faceapi.nets.faceRecognitionNet.isLoaded) throw new Error('faceRecognition no cargó');

    return true;
  })();
  return _modelsLoaded;
}

// -------- API pública --------
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();
  const img = await imgFromBlob(blob);
  const canvas = downscaleCanvas(canvasFromImage(img), DEFAULTS.maxSide);

  const det = await withTimeout(
    faceapi
      .detectSingleFace(canvas, new faceapi.TinyFaceDetectorOptions(DEFAULTS.tiny))
      .withFaceLandmarks()
      .withFaceDescriptor(),
    DEFAULTS.timeoutMs,
    'detección facial'
  );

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
