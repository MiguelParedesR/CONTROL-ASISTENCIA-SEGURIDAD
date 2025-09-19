// /js/face-embed.js
// Detector & embedding 100% en navegador con MediaPipe Tasks (vision_bundle):
// - Sin TFJS, sin face-api detector.
// - Genera un vector facial a partir de 468 landmarks normalizados.
// - Rápido y robusto en móviles.
// Requiere en el HTML (ANTES de tus módulos):
//   <script defer src="https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/vision_bundle.js"></script>

export const DEFAULTS = {
  threshold: 0.28,      // umbral recomendado para euclidean(descLogin, descDB)
  timeoutMs: 6000,      // tope por imagen
};

let _landmarker = null;
let _modelsReady = null;

function withTimeout(promise, ms, label = 'operación') {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Tiempo excedido en ${label}.`)), ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

export async function ensureFaceModels() {
  if (_modelsReady) return _modelsReady;
  _modelsReady = (async () => {
    if (typeof window === 'undefined' || !window.FilesetResolver || !window.FaceLandmarker) {
      throw new Error('MediaPipe Tasks no está disponible en la página');
    }
    const base = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/wasm';
    const fileset = await window.FilesetResolver.forVisionTasks(base);
    _landmarker = await window.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: `${base}/face_landmarker.task`,
      },
      runningMode: 'IMAGE',
      numFaces: 1,
      minFaceDetectionConfidence: 0.3,
      minFacePresenceConfidence: 0.3,
      minTrackingConfidence: 0.3,
    });
    return true;
  })();
  return _modelsReady;
}

// Utilidades imagen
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
  const c = document.createElement('canvas');
  // fuerza tamaño razonable para móviles: mejora precisión
  const targetW = 640, targetH = 480;
  const ratio = img.width / img.height;
  let w = targetW, h = Math.round(targetW / ratio);
  if (h > targetH) { h = targetH; w = Math.round(targetH * ratio); }
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return c;
}

// Normaliza landmarks a un vector: traslación/escala-invariante
function landmarksToDescriptor(landmarks) {
  // landmarks: array de {x,y,z} en [0,1] relativo a la imagen
  // vector: centrado por media y escalado por distancia RMS al centro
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
  // Devuelve Array<number> (para guardar en Supabase tal cual)
  return Array.from(desc);
}

export async function descriptorFromBlob(blob) {
  await ensureFaceModels();
  const img = await imgFromBlob(blob);
  const canvas = canvasFromImage(img);

  const detTask = _landmarker.detect(canvas);
  const result = await withTimeout(detTask, DEFAULTS.timeoutMs, 'detección facial');

  const faces = result?.faceLandmarks;
  const f = faces && faces[0];
  if (!f || !f.length) return null;

  // Generar descriptor robusto desde landmarks 2D normalizados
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
