// /js/face-embed.js
// Carga automática de TFJS + Human si no existen, y utilidades de embeddings.
// No requiere npm; funciona 100% desde CDN.

const TFJS_URL   = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js';
const HUMAN_URL  = 'https://cdn.jsdelivr.net/npm/@vladmandic/human@3.5.3/dist/human.js';
const HUMAN_MODELS_BASE =
  (typeof window !== 'undefined' && (window.HUMAN_MODELS_BASE || (window.HUMAN_CONFIG && window.HUMAN_CONFIG.modelBasePath)))
    ? (window.HUMAN_MODELS_BASE || window.HUMAN_CONFIG.modelBasePath)
    : 'https://cdn.jsdelivr.net/npm/@vladmandic/human@3.5.3/models';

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

// ----- helpers DOM/CDN -----
function loadScript(src, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    // si ya existe un <script> con ese src, resolvemos cuando cargue
    const existing = Array.from(document.scripts).find(s => s.src === src);
    if (existing && existing.dataset.loaded === '1') return resolve(true);
    if (existing) {
      existing.addEventListener('load', () => resolve(true), { once: true });
      existing.addEventListener('error', () => reject(new Error(`No se pudo cargar ${src}`)), { once: true });
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    s.defer = true;
    s.crossOrigin = 'anonymous';
    s.onload = () => { s.dataset.loaded = '1'; resolve(true); };
    s.onerror = () => reject(new Error(`No se pudo cargar ${src}`));
    document.head.appendChild(s);
    // timeout de respaldo
    setTimeout(() => reject(new Error(`Timeout cargando ${src}`)), timeoutMs);
  });
}

function deepMerge(base = {}, extra = {}) {
  const out = { ...base };
  for (const k of Object.keys(extra || {})) {
    if (extra[k] && typeof extra[k] === 'object' && !Array.isArray(extra[k])) {
      out[k] = deepMerge(out[k] || {}, extra[k]);
    } else {
      out[k] = extra[k];
    }
  }
  return out;
}

// ----- utils imagen -----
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

// ----- detección de Human en cualquier variante de build -----
function resolveHumanExport() {
  // instancia global lista
  if (typeof window !== 'undefined' && window.human && typeof window.human.detect === 'function') {
    return { instance: window.human, ctor: null };
  }
  // constructores posibles
  if (typeof window !== 'undefined' && typeof window.Human === 'function') {
    return { instance: null, ctor: window.Human };
  }
  if (typeof window !== 'undefined' && window.human && typeof window.human.Human === 'function') {
    return { instance: null, ctor: window.human.Human };
  }
  if (typeof window !== 'undefined' && typeof window.human === 'function') {
    return { instance: null, ctor: window.human };
  }
  if (typeof window !== 'undefined' && window.human && typeof window.human.default === 'function') {
    return { instance: null, ctor: window.human.default };
  }
  return { instance: null, ctor: null };
}

async function ensureTfAndHumanLoaded() {
  // TF
  if (!(typeof window !== 'undefined' && window.tf)) {
    await loadScript(TFJS_URL);
  }
  // Human
  let { instance, ctor } = resolveHumanExport();
  if (!instance && !ctor) {
    await loadScript(HUMAN_URL);
    ({ instance, ctor } = resolveHumanExport());
  }
  if (!instance && !ctor) {
    throw new Error('Human no está disponible en la página (ni Human ni human.Human ni instancia global human).');
  }
  return { instance, ctor };
}

async function loadHumanOnce() {
  const { instance, ctor } = await ensureTfAndHumanLoaded();

  if (!HUMAN) {
    if (instance) {
      HUMAN = instance; // ya existe instancia global
    } else {
      // config por defecto + override desde window.HUMAN_CONFIG
      const baseCfg = {
        modelBasePath: HUMAN_MODELS_BASE,
        backend: 'webgl',
        cacheModels: true,
        warmup: 'face',
        debug: false,
        face: {
          detector: { enabled: true, minConfidence: 0.6, maxDetected: 1 },
          mesh: { enabled: false },
          attention: { enabled: false },
          iris: { enabled: false },
          description: { enabled: true } // embeddings
        },
        filter: { enabled: true }
      };
      const cfg = (typeof window !== 'undefined' && window.HUMAN_CONFIG)
        ? deepMerge(baseCfg, window.HUMAN_CONFIG)
        : baseCfg;
      HUMAN = new ctor(cfg);
    }
  }

  // Cargar modelos (idempotente)
  if (typeof HUMAN.load === 'function') {
    await HUMAN.load();
  }
  LIB = 'human';
}

async function loadFaceApiOnce() {
  if (!(typeof window !== 'undefined' && window.faceapi)) {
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

/** Carga modelos una sola vez: intenta Human; si no está y **faceapi** ya existe, cae a face-api. */
export async function ensureFaceModels() {
  if (_modelsLoaded) return _modelsLoaded;
  _modelsLoaded = (async () => {
    try {
      await loadHumanOnce();
      return true;
    } catch (e) {
      // Fallback solo si face-api YA está cargado en la página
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
    // Human v3 expone embedding en face[0].embedding y/o face[0].description?.embedding
    const emb = f?.embedding || (f?.description && (Array.isArray(f.description) ? f.description[0]?.embedding : f.description?.embedding));
    return emb ? Array.from(emb) : null;
  }

  // Fallback: face-api.js
  const det = await faceapi
    .detectSingleFace(canvas, new faceapi.TinyFaceDetectorOptions(DEFAULTS.tiny))
    .withFaceLandmarks()
    .withFaceDescriptor();
  return det?.descriptor ? Array.from(det.descriptor) : null;
}

// ---- utilidades vec ----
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
