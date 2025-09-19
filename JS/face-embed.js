// /js/face-embed.js
// face-api.js local + TFJS con robustez en móviles:
// - Backend: webgl -> wasm -> cpu (iOS prioriza wasm)
// - Pre-crop con FaceDetector nativo (si existe) para acelerar
// - Reintentos con inputSize {112,128,160,192} y timeouts cortos
// - Reducción de imagen (máx 512 px) para ganar velocidad
// Requiere en HTML (en ese orden):
//   1) tf.min.js 3.21.0
//   2) tf-backend-wasm.min.js 3.21.0
//   3) face-api.min.js 0.22.2
// y window.FACEAPI_MODELS_URL -> "../models/faceapi"

export const DEFAULTS = {
  modelsUrl: (typeof window !== 'undefined' && window.FACEAPI_MODELS_URL)
    ? window.FACEAPI_MODELS_URL
    : './models/faceapi',
  // cascada de intentos (rápido -> más exhaustivo)
  inputSizes: [112, 128, 160, 192],
  scoreThresholds: [0.25, 0.35, 0.45, 0.5],
  detectTimeoutMs: 10000,   // 10s por intento (rápido)
  threshold: 0.55,          // umbral de match
  maxSide: 512,             // reescalar imagen antes de detectar
};

let _modelsLoaded = null;

async function ensureTfBackend() {
  if (typeof tf === 'undefined') throw new Error('TensorFlow.js no está disponible');
  await tf.ready();

  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);

  async function tryBackend(name) {
    try {
      if (name === 'wasm' && tf.wasm && typeof tf.wasm.setWasmPaths === 'function') {
        tf.wasm.setWasmPaths('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@3.21.0/dist/');
      }
      await tf.setBackend(name);
      await tf.ready();
      return tf.getBackend() === name;
    } catch (_) { return false; }
  }

  // iOS: a menudo WASM es más estable/rápido que WebGL
  if (isIOS) {
    if (await tryBackend('wasm')) return 'wasm';
    if (await tryBackend('webgl')) return 'webgl';
  } else {
    if (await tryBackend('webgl')) return 'webgl';
    if (await tryBackend('wasm')) return 'wasm';
  }

  await tf.setBackend('cpu'); await tf.ready();
  return 'cpu';
}

export async function ensureFaceModels() {
  if (_modelsLoaded) return _modelsLoaded;
  _modelsLoaded = (async () => {
    if (typeof faceapi === 'undefined') throw new Error('face-api.js no está disponible');
    await ensureTfBackend();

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

// Reescalar a lado máx: acelera en móvil
function downscaleCanvas(canvas, maxSide = DEFAULTS.maxSide) {
  const { width, height } = canvas;
  const side = Math.max(width, height);
  if (side <= maxSide) return canvas;
  const scale = maxSide / side;
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const c2 = document.createElement('canvas');
  c2.width = w; c2.height = h;
  c2.getContext('2d').drawImage(canvas, 0, 0, w, h);
  return c2;
}

// Pre-crop con FaceDetector nativo (si existe) para acelerar face-api
async function cropWithFaceDetectorOrNull(canvas) {
  if (!('FaceDetector' in window)) return null;
  try {
    const det = new FaceDetector({ fastMode: true });
    const faces = await det.detect(canvas);
    const f = faces && faces[0];
    if (!f || !f.boundingBox) return null;

    const bb = f.boundingBox;
    const pad = Math.max(bb.width, bb.height) * 0.35;
    const x = Math.max(0, Math.floor(bb.x - pad));
    const y = Math.max(0, Math.floor(bb.y - pad));
    const w = Math.min(canvas.width - x, Math.floor(bb.width + pad * 2));
    const h = Math.min(canvas.height - y, Math.floor(bb.height + pad * 2));

    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    out.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
    return out;
  } catch (_) {
    return null;
  }
}

// Detect rápido con tinyFaceDetector para recortar (si FaceDetector no está)
async function quickTinyDetectCropOrNull(canvas) {
  try {
    const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 112, scoreThreshold: 0.2 });
    const det = await withTimeout(faceapi.detectSingleFace(canvas, opts), 4000, 'detección rápida');
    if (!det || !det.box) return null;
    const bb = det.box;
    const pad = Math.max(bb.width, bb.height) * 0.35;
    const x = Math.max(0, Math.floor(bb.x - pad));
    const y = Math.max(0, Math.floor(bb.y - pad));
    const w = Math.min(canvas.width - x, Math.floor(bb.width + pad * 2));
    const h = Math.min(canvas.height - y, Math.floor(bb.height + pad * 2));
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    out.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
    return out;
  } catch (_) {
    return null;
  }
}

// ---------- Descriptor robusto (impacturbo) ----------
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();

  const img = await imgFromBlob(blob);
  if (!img.width || !img.height) return null;

  const base = downscaleCanvas(canvasFromImage(img), DEFAULTS.maxSide);

  // Genera candidatos: 1) FaceDetector nativo, 2) tiny rápido, 3) imagen completa
  const viaNative = await cropWithFaceDetectorOrNull(base);
  const viaTiny   = viaNative ? null : await quickTinyDetectCropOrNull(base);
  const candidates = [];
  if (viaNative) candidates.push(viaNative);
  if (viaTiny)   candidates.push(viaTiny);
  candidates.push(base);

  for (const canvas of candidates) {
    // cascada de intentos rápidos
    for (let i = 0; i < DEFAULTS.inputSizes.length; i++) {
      const inputSize = DEFAULTS.inputSizes[i];
      const scoreTh = DEFAULTS.scoreThresholds[i];

      const opts = new faceapi.TinyFaceDetectorOptions({ inputSize, scoreThreshold: scoreTh });
      const task = faceapi
        .detectSingleFace(canvas, opts)
        .withFaceLandmarks()
        .withFaceDescriptor();

      try {
        const det = await withTimeout(task, DEFAULTS.detectTimeoutMs, 'detección facial');
        if (det && det.descriptor) return Array.from(det.descriptor);
      } catch (_) {
        // probar siguiente inputSize o siguiente candidate
      }
      // liberar el hilo de UI en móviles
      if (typeof tf !== 'undefined' && tf.nextFrame) { try { await tf.nextFrame(); } catch(_){} }
    }
  }
  return null;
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
