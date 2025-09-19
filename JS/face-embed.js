// /js/face-embed.js
// face-api.js local + TFJS robusto en móviles:
// - Backends: webgl -> wasm -> cpu
// - Pre-crop (FaceDetector nativo o tiny rápido) + center-crop
// - Cascada tiny (inputSizes múltiplos de 32) + fallback SSD Mobilenet v1
// Requiere en HTML (orden):
//   1) tf.min.js 3.21.0
//   2) tf-backend-wasm.min.js 3.21.0
//   3) face-api.min.js 0.22.2
// y window.FACEAPI_MODELS_URL -> "../models/faceapi"

export const DEFAULTS = {
  modelsUrl: (typeof window !== 'undefined' && window.FACEAPI_MODELS_URL)
    ? window.FACEAPI_MODELS_URL
    : './models/faceapi',
  inputSizes: [96, 128, 160, 192, 224],   // TODOS múltiplos de 32
  scoreThresholds: [0.2, 0.25, 0.35, 0.45, 0.5],
  detectTimeoutMs: 2800,                  // ~2.8s por intento
  threshold: 0.55,
  maxSide: 512,                           // bajar a 448 si quieres aún más velocidad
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
    // OJO: ssdMobilenetv1 SOLO lo cargamos si hace falta (fallback), allí lo pedimos.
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
function centerSquareCrop(canvas, factor = 0.78) {
  // recorta un cuadrado central ~78% del lado menor
  const side = Math.min(canvas.width, canvas.height);
  const w = Math.floor(side * factor);
  const h = w;
  const x = Math.floor((canvas.width - w) / 2);
  const y = Math.floor((canvas.height - h) / 2);
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  out.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
  return out;
}

// Pre-crop con FaceDetector nativo (si está)
async function cropWithFaceDetectorOrNull(canvas) {
  if (!('FaceDetector' in window)) return null;
  try {
    const det = new FaceDetector({ fastMode: true });
    const faces = await det.detect(canvas);
    const f = faces && faces[0];
    if (!f || !f.boundingBox) return null;
    const bb = f.boundingBox;
    const pad = Math.max(bb.width, bb.height) * 0.50; // más área
    const x = Math.max(0, Math.floor(bb.x - pad));
    const y = Math.max(0, Math.floor(bb.y - pad));
    const w = Math.min(canvas.width - x, Math.floor(bb.width + pad * 2));
    const h = Math.min(canvas.height - y, Math.floor(bb.height + pad * 2));
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    out.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
    return out;
  } catch (_) { return null; }
}

// Detect rápido tiny para recortar si no hay FaceDetector
async function quickTinyDetectCropOrNull(canvas) {
  try {
    const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 128, scoreThreshold: 0.15 });
    const det = await withTimeout(faceapi.detectSingleFace(canvas, opts), 2000, 'detección rápida');
    if (!det || !det.box) return null;
    const bb = det.box;
    const pad = Math.max(bb.width, bb.height) * 0.50;
    const x = Math.max(0, Math.floor(bb.x - pad));
    const y = Math.max(0, Math.floor(bb.y - pad));
    const w = Math.min(canvas.width - x, Math.floor(bb.width + pad * 2));
    const h = Math.min(canvas.height - y, Math.floor(bb.height + pad * 2));
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    out.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
    return out;
  } catch (_) { return null; }
}

// Intento con tiny (varios inputSizes/thresholds)
async function tryTiny(canvas) {
  for (let i = 0; i < DEFAULTS.inputSizes.length; i++) {
    const inputSize = DEFAULTS.inputSizes[i];
    const scoreTh = DEFAULTS.scoreThresholds[i] ?? DEFAULTS.scoreThresholds[DEFAULTS.scoreThresholds.length - 1];
    const opts = new faceapi.TinyFaceDetectorOptions({ inputSize, scoreThreshold: scoreTh });
    const task = faceapi.detectSingleFace(canvas, opts).withFaceLandmarks().withFaceDescriptor();
    try {
      const det = await withTimeout(task, DEFAULTS.detectTimeoutMs, 'detección facial');
      if (det && det.descriptor) return Array.from(det.descriptor);
    } catch (_) {/* siguiente intento */}
    if (typeof tf !== 'undefined' && tf.nextFrame) { try { await tf.nextFrame(); } catch(_){} }
  }
  return null;
}

// Intento con SSD Mobilenet v1 (fallback robusto)
async function trySSD(canvas) {
  if (!faceapi.nets.ssdMobilenetv1.params) {
    await faceapi.nets.ssdMobilenetv1.loadFromUri(DEFAULTS.modelsUrl);
  }
  const opts = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.2 });
  const task = faceapi.detectSingleFace(canvas, opts).withFaceLandmarks().withFaceDescriptor();
  try {
    const det = await withTimeout(task, DEFAULTS.detectTimeoutMs + 1200, 'detección SSD');
    if (det && det.descriptor) return Array.from(det.descriptor);
  } catch (_) {}
  return null;
}

// ---------- Descriptor robusto ----------
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();
  const img = await imgFromBlob(blob);
  if (!img.width || !img.height) return null;

  const base = downscaleCanvas(canvasFromImage(img), DEFAULTS.maxSide);

  // candidatos: recortado por nativo, recortado rápido, recorte central, y base
  const viaNative = await cropWithFaceDetectorOrNull(base);
  const viaTiny   = viaNative ? null : await quickTinyDetectCropOrNull(base);
  const viaCenter = centerSquareCrop(base, 0.78);
  const candidates = [];
  if (viaNative) candidates.push(viaNative);
  if (viaTiny)   candidates.push(viaTiny);
  if (viaCenter) candidates.push(viaCenter);
  candidates.push(base);

  // 1) tiny en todos los candidatos
  for (const c of candidates) {
    const desc = await tryTiny(c);
    if (desc) return desc;
  }
  // 2) fallback SSD en todos los candidatos
  for (const c of candidates) {
    const desc = await trySSD(c);
    if (desc) return desc;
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
// ---------- FIN ----------
