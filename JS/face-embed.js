// Embeddings con face-api.js vía CDN (sin Human, sin npm)
// Incluye: warmup, mayor timeout, downscale y fallback a WASM si WebGL no está.

const FACEAPI_WEIGHTS =
  (typeof window !== 'undefined' && window.FACEAPI_MODELS_URL)
    ? window.FACEAPI_MODELS_URL
    : '/models/faceapi';

export const DEFAULTS = {
  threshold: 0.55,
  tiny: { inputSize: 224, scoreThreshold: 0.6 }, // más ligero que 256
  timeoutMs: 20000,            // más tiempo para móviles y 1ª corrida
  maxSide: 360                 // bajamos resolución aún más
};

let _modelsLoaded = null;

// ---------- Utils ----------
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

// ---------- Backend TFJS (WebGL ► WASM) ----------
async function initTfBackend() {
  if (typeof tf === 'undefined') throw new Error('TensorFlow.js no está disponible');

  // Intenta WebGL
  try {
    if (tf.findBackendFactory && tf.findBackendFactory('webgl')) {
      await tf.setBackend('webgl');
      await tf.ready();
    }
  } catch (_) {}

  // Si no quedó en webgl, intenta WASM (requiere <script tfjs-backend-wasm> en el HTML)
  if (tf.getBackend() !== 'webgl' && tf.findBackendFactory && tf.findBackendFactory('wasm')) {
    try {
      await tf.setBackend('wasm');
      await tf.ready();
    } catch (_) {}
  }

  // warmup ligero del backend
  tf.tidy(() => tf.zeros([1, 16]).add(tf.scalar(1)));
}

// Warm-up de los grafos de face-api (compila kernels en la 1ª pasada)
async function warmupFaceApi() {
  const blank = document.createElement('canvas');
  blank.width = 160; blank.height = 160;
  try {
    await faceapi
      .detectAllFaces(blank, new faceapi.TinyFaceDetectorOptions(DEFAULTS.tiny))
      .withFaceLandmarks()
      .withFaceDescriptors();
  } catch (_) {
    // Si falla por no detectar nada, no pasa nada: ya activó compilación
  }
}

// ---------- Carga de modelos ----------
export async function ensureFaceModels() {
  if (_modelsLoaded) return _modelsLoaded;
  _modelsLoaded = (async () => {
    if (typeof faceapi === 'undefined') throw new Error('face-api.js no está disponible');

    await initTfBackend();

    const url = FACEAPI_WEIGHTS;
    await faceapi.nets.tinyFaceDetector.loadFromUri(url);
    await faceapi.nets.faceLandmark68Net.loadFromUri(url);
    await faceapi.nets.faceRecognitionNet.loadFromUri(url);

    if (!faceapi.nets.tinyFaceDetector.isLoaded) throw new Error('tinyFaceDetector no cargó');
    if (!faceapi.nets.faceLandmark68Net.isLoaded) throw new Error('faceLandmark68 no cargó');
    if (!faceapi.nets.faceRecognitionNet.isLoaded) throw new Error('faceRecognition no cargó');

    // Primer “touch” a los modelos para compilar kernels antes de tu 1ª foto real
    await warmupFaceApi();

    return true;
  })();
  return _modelsLoaded;
}

// ---------- API ----------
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

