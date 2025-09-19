// /js/face-embed.js
// face-api.js local + TFJS (orden de backends: webgl -> wasm -> cpu)
// Requiere en HTML (en ese orden):
//   1) tf.min.js 3.21.0
//   2) tf-backend-wasm.min.js 3.21.0
//   3) face-api.min.js 0.22.2
// y window.FACEAPI_MODELS_URL -> /models/faceapi

export const DEFAULTS = {
  modelsUrl: (typeof window !== 'undefined' && window.FACEAPI_MODELS_URL) ? window.FACEAPI_MODELS_URL : './models/faceapi',
  detect: { inputSize: 160, scoreThreshold: 0.4 }, // más liviano y permisivo para móvil
  detectTimeoutMs: 15000, // 15s para dispositivos lentos
  threshold: 0.55,
};

let _modelsLoaded = null;

async function ensureTfBackend() {
  if (typeof tf === 'undefined') throw new Error('TensorFlow.js no está disponible');
  await tf.ready();

  const current = tf.getBackend();
  if (current === 'webgl' || current === 'wasm' || current === 'cpu') return current;

  // 1) Probar WebGL
  try {
    await tf.setBackend('webgl');
    await tf.ready();
    if (tf.getBackend() === 'webgl') return 'webgl';
  } catch (_) {}

  // 2) Fallback a WASM (si está disponible)
  try {
    if (tf.wasm && typeof tf.wasm.setWasmPaths === 'function') {
      tf.wasm.setWasmPaths('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@3.21.0/dist/');
    }
    await tf.setBackend('wasm');
    await tf.ready();
    if (tf.getBackend() === 'wasm') return 'wasm';
  } catch (_) {}

  // 3) Último recurso: CPU (siempre existe)
  await tf.setBackend('cpu');
  await tf.ready();
  return 'cpu';
}

export async function ensureFaceModels() {
  if (_modelsLoaded) return _modelsLoaded;
  _modelsLoaded = (async () => {
    if (typeof faceapi === 'undefined') throw new Error('face-api.js no está disponible');
    const backend = await ensureTfBackend();
    // console.log('[face-embed] TFJS backend:', backend);

    const url = DEFAULTS.modelsUrl;
    const loads = [];
    if (!faceapi.nets.tinyFaceDetector.params) loads.push(faceapi.nets.tinyFaceDetector.loadFromUri(url));
    if (!faceapi.nets.faceLandmark68Net.params) loads.push(faceapi.nets.faceLandmark68Net.loadFromUri(url));
    if (!faceapi.nets.faceRecognitionNet.params) loads.push(faceapi.nets.faceRecognitionNet.loadFromUri(url));
    if (loads.length) await Promise.all(loads);

    return true;
  })();
  return _modelsLoaded;
}

// ---------- Utils ----------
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

// Escala máx a 640 px de lado mayor: acelera en móvil
function downscaleCanvas(canvas, maxSide = 640) {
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

// ---------- Descriptor ----------
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();

  const img = await imgFromBlob(blob);
  if (!img.width || !img.height) return null;

  let canvas = canvasFromImage(img);
  canvas = downscaleCanvas(canvas, 640);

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

// ---------- Vectores ----------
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
// ---------- FIN DE ARCHIVO ----------