// /js/face-embed.js
// Embeddings faciales con MediaPipe Tasks (sin TFJS / face-api).
// Requiere en HTML, antes de tus módulos:
//   <script defer src="https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/vision_bundle.js"></script>

export const DEFAULTS = {
  threshold: 0.28,   // subir a 0.30 si quieres ser menos estricto
  timeoutMs: 8000,   // tope por imagen (ms)
};

let _ready = null;
let _landmarker = null;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function waitForMediaPipe(maxMs = 10000) {
  const start = performance.now();
  while (performance.now() - start < maxMs) {
    if (window.FilesetResolver && window.FaceLandmarker) return;
    await sleep(40);
  }
  throw new Error('MediaPipe Tasks no está disponible en la página');
}

async function warmupLandmarker() {
  // Pequeño “warmup” para que no falle la primera detección en móviles lentos
  const c = document.createElement('canvas');
  c.width = 320; c.height = 240;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0,0,320,240);
  try { await _landmarker.detect(c); } catch (_) {}
}

export async function ensureFaceModels() {
  if (_ready) return _ready;
  _ready = (async () => {
    await waitForMediaPipe(10000);

    const base = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3';
    const fileset = await window.FilesetResolver.forVisionTasks(`${base}/wasm`);
    _landmarker = await window.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${base}/wasm/face_landmarker.task` },
      runningMode: 'IMAGE',
      numFaces: 1,
      minFaceDetectionConfidence: 0.15,   // relajado para móvil
      minFacePresenceConfidence: 0.15,
      minTrackingConfidence: 0.15,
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
  // Redimensiona a algo estable y rápido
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
  // landmarks: array de {x,y,z} normalizados [0..1] por tamaño imagen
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
