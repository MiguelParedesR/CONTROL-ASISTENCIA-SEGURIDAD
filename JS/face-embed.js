// /js/face-embed.js
// Embeddings faciales con MediaPipe Tasks, autoload del bundle (+ fallback de CDN).
// Ya no necesitas incluir vision_bundle.js en el HTML: esto lo carga si hace falta.

export const DEFAULTS = {
  threshold: 0.28,         // puedes subir a 0.30 si quieres ser menos estricto
  timeoutMs: 8000,         // tope por imagen
};

let _ready = null;
let _landmarker = null;
let _bundleLoaded = null;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function loadScriptOnce(src, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.defer = true;
    s.crossOrigin = 'anonymous';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Fallo al cargar: ' + src));
    document.head.appendChild(s);
    const t = setTimeout(() => reject(new Error('Timeout cargando: ' + src)), timeoutMs);
    // limpiar el timeout cuando cargue o falle
    s.addEventListener('load', () => clearTimeout(t));
    s.addEventListener('error', () => clearTimeout(t));
  });
}

async function ensureMediaPipeBundle() {
  // ¿ya lo inyectó el HTML u otra parte?
  if (window.FilesetResolver && window.FaceLandmarker) return;

  if (!_bundleLoaded) {
    _bundleLoaded = (async () => {
      // ✅ Rutas correctas (con "tasks-vision")
      const SOURCES = [
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/vision_bundle.js',
        'https://unpkg.com/@mediapipe/tasks-vision@0.10.3/vision_bundle.js',
      ];
      let lastErr = null;
      for (const src of SOURCES) {
        try {
          await loadScriptOnce(src, 8000);
          if (window.FilesetResolver && window.FaceLandmarker) {
            window.__mp_ready = true;
            return;
          }
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr || new Error('No se pudo cargar MediaPipe Tasks');
    })();
  }
  return _bundleLoaded;
}


async function waitForGlobals(maxMs = 10000) {
  const start = performance.now();
  while (performance.now() - start < maxMs) {
    if (window.FilesetResolver && window.FaceLandmarker) return;
    await sleep(40);
  }
  throw new Error('MediaPipe Tasks no está disponible en la página');
}

async function warmupLandmarker() {
  // warmup para evitar la “primera detección” lenta en móviles
  const c = document.createElement('canvas');
  c.width = 320; c.height = 240;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0,0,320,240);
  try { await _landmarker.detect(c); } catch (_) {}
}

export async function ensureFaceModels() {
  if (_ready) return _ready;
  _ready = (async () => {
    await ensureMediaPipeBundle();
    await waitForGlobals(10000);

    const base = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3';
    const fileset = await window.FilesetResolver.forVisionTasks(`${base}/wasm`);
    _landmarker = await window.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${base}/wasm/face_landmarker.task` },
      runningMode: 'IMAGE',
      numFaces: 1,
      minFaceDetectionConfidence: 0.12,
      minFacePresenceConfidence: 0.12,
      minTrackingConfidence: 0.12,
    });
    await warmupLandmarker();
    return true;
  })();
  return _ready;
}

// ---------- Utilidades imagen ----------
function imgFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo cargar la imagen.')); };
    img.src = url;
  });
}

function canvasFromImage(img) {
  // redimensiona a estable y rápido
  const targetW = 640, targetH = 480;
  const ratio = img.width / img.height;
  let w = targetW, h = Math.round(targetW / ratio);
  if (h > targetH) { h = targetH; w = Math.round(targetH * ratio); }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return c;
}

function withTimeout(promise, ms, label='operación') {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Tiempo excedido en ${label}.`)), ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

// ---------- Landmarks → Descriptor ----------
function landmarksToDescriptor(landmarks) {
  // landmarks: array de {x,y,z} normalizados [0..1]
  const xs = []; const ys = [];
  for (const p of landmarks) { xs.push(p.x); ys.push(p.y); }
  const meanX = xs.reduce((a,b)=>a+b,0)/xs.length;
  const meanY = ys.reduce((a,b)=>a+b,0)/ys.length;
  const nx = xs.map(v => v - meanX);
  const ny = ys.map(v => v - meanY);
  let rms = 0;
  for (let i=0;i<nx.length;i++) rms += nx[i]*nx[i] + ny[i]*ny[i];
  rms = Math.sqrt(rms / nx.length) || 1;
  const desc = new Float32Array(nx.length * 2);
  for (let i=0;i<nx.length;i++) {
    desc[i*2]   = nx[i] / rms;
    desc[i*2+1] = ny[i] / rms;
  }
  return Array.from(desc);
}

// ---------- API principal ----------
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();
  const img = await imgFromBlob(blob);
  const canvas = canvasFromImage(img);

  const task = _landmarker.detect(canvas);
  const result = await withTimeout(task, DEFAULTS.timeoutMs, 'detección facial');

  const faces = result?.faceLandmarks;
  const f = faces && faces[0];
  if (!f || !f.length) return null;

  return landmarksToDescriptor(f);
}

export function avgVectors(vectors) {
  if (!vectors?.length) return null;
  const len = vectors[0].length;
  const out = new Array(len).fill(0);
  for (const v of vectors) {
    if (!v || v.length !== len) return null;
    for (let i=0;i<len;i++) out[i] += v[i];
  }
  for (let i=0;i<len;i++) out[i] /= vectors.length;
  return out;
}

export function euclidean(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i=0;i<a.length;i++) { const d = a[i]-b[i]; s += d*d; }
  return Math.sqrt(s);
}
