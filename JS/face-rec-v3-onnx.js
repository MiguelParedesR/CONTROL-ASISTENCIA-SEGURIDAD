// /js/face-rec-v3-onnx.js
// V3: ONNX Runtime Web (UltraFace + MobileFaceNet/ArcFace).
// - Carga ORT Web: primero UMD local (window.ort), luego CDN.
// - Backends: WebGPU > WebGL > WASM (auto fallback).
// - Modelos locales esperados (colócalos en /libs/onnx/models):
//     ultraface-320.onnx           (detección, 320x240)
//     mobilefacenet-arcface.onnx   (embeddings 128D, 112x112)
// - Ajusta umbrales en CFG_V3 si necesitas calibrar.

let _ready = false;
let _loading = null;
let ort = null;
let _sessDet = null;  // UltraFace
let _sessRec = null;  // MobileFaceNet/ArcFace

const CFG_V3 = {
  // Rutas locales
  baseUrl: "/libs/onnx",
  detModel: "/libs/onnx/models/ultraface-320.onnx",
  recModel: "/libs/onnx/models/mobilefacenet-arcface.onnx",

  // UltraFace
  detInputW: 320,
  detInputH: 240,
  scoreThresh: 0.75,
  nmsIou: 0.45,
  maxDet: 1,          // nos quedamos con la mejor

  // Crop & rec
  cropScale: 1.2,     // amplia bbox un 20% para no cortar
  recSize: 112,       // MobileFaceNet/ArcFace 112x112
  // Thresholds típicos arcface: ajusta a tu set real si quieres
  acceptEucMax: 1.18, // L2 más bajo = más estricto (1.05–1.25 aprox.)
  acceptCosMin: 0.35, // Cosine más alto = más estricto (0.35–0.50)

  // Timeouts
  loadTimeoutMs: 4000,
  detTimeoutMs: 1600,
  recTimeoutMs: 1600,
};

function withTimeout(p, ms, label = "operación") {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`Tiempo excedido en ${label}`)), ms);
    Promise.resolve(p).then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); });
  });
}

function ensureCanvas(img) {
  const c = document.createElement("canvas");
  const w = img.naturalWidth || img.videoWidth || img.width;
  const h = img.naturalHeight || img.videoHeight || img.height;
  c.width = w; c.height = h;
  c.getContext("2d").drawImage(img, 0, 0, w, h);
  return c;
}

function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("No se pudo cargar la imagen (blob).")); };
    img.src = url;
  });
}

function loadImageFromUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("No se pudo cargar la imagen (url/CORS)."));
    img.src = url;
  });
}

async function ensureOrt() {
  if (ort) return ort;

  // 1) UMD local (opcional si incluyes /libs/onnx/ort-web.min.js en HTML)
  if (typeof window !== "undefined" && window.ort) {
    ort = window.ort;
  } else {
    // 2) CDN fallback
    const mod = await import("https://cdn.jsdelivr.net/npm/onnxruntime-web@1.17.1/dist/ort.min.js");
    ort = mod?.ort || window.ort;
  }

  if (!ort) throw new Error("ORT no disponible");
  // WASM paths locales (si usas WASM): coloca los .wasm en /libs/onnx/ort-wasm
  if (ort?.env?.wasm) {
    ort.env.wasm.wasmPaths = `${CFG_V3.baseUrl}/ort-wasm`;
    // activamos SIMD/hilos si el navegador soporta
    ort.env.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency || 2);
  }
  return ort;
}

async function ensureModels() {
  if (_ready) return true;
  if (_loading) return _loading;

  _loading = (async () => {
    await ensureOrt();

    const eps = [];
    if (navigator?.gpu) eps.push("webgpu");
    if (typeof WebGLRenderingContext !== "undefined") eps.push("webgl");
    eps.push("wasm");

    const sessOpts = { executionProviders: eps, graphOptimizationLevel: "all" };

    const detP = ort.InferenceSession.create(CFG_V3.detModel, sessOpts);
    const recP = ort.InferenceSession.create(CFG_V3.recModel, sessOpts);

    [_sessDet, _sessRec] = await withTimeout(Promise.all([detP, recP]), CFG_V3.loadTimeoutMs, "carga modelos V3");
    _ready = true;
    return true;
  })();

  return _loading;
}

// --------- Pre/Post UltraFace ---------
function resizeTo(canvasOrImg, tw, th) {
  const src = canvasOrImg instanceof HTMLCanvasElement ? canvasOrImg : ensureCanvas(canvasOrImg);
  const c = document.createElement("canvas");
  c.width = tw; c.height = th;
  c.getContext("2d").drawImage(src, 0, 0, tw, th);
  return c;
}
function toTensorNCHW(canvas, mean = [0,0,0], std = [1,1,1]) {
  const { width: W, height: H } = canvas;
  const data = canvas.getContext("2d").getImageData(0, 0, W, H).data; // RGBA
  const N = W * H;
  const out = new Float32Array(3 * N);
  const [m0,m1,m2] = mean, [s0,s1,s2] = std;
  // CHW: R-plane, G-plane, B-plane
  for (let i = 0; i < N; i++) {
    const r = data[i*4]   / 255;
    const g = data[i*4+1] / 255;
    const b = data[i*4+2] / 255;
    out[i]       = (r - m0) / s0;
    out[i + N]   = (g - m1) / s1;
    out[i + 2*N] = (b - m2) / s2;
  }
  return out;
}

// Priors UltraFace (RFB-320)
function generatePriors(inW, inH) {
  const strides = [8, 16, 32, 64];
  const minBoxes = [[10,16,24], [32,48], [64,96], [128,192,256]];
  const priors = [];
  for (let s = 0; s < strides.length; s++) {
    const stride = strides[s];
    const fmW = Math.ceil(inW / stride);
    const fmH = Math.ceil(inH / stride);
    for (let i = 0; i < fmH; i++) {
      for (let j = 0; j < fmW; j++) {
        for (const mb of minBoxes[s]) {
          const cx = (j + 0.5) / fmW;
          const cy = (i + 0.5) / fmH;
          const w = mb / inW;
          const h = mb / inH;
          priors.push([cx, cy, w, h]);
        }
      }
    }
  }
  return priors; // normalized
}
const PRIORS_320x240 = generatePriors(CFG_V3.detInputW, CFG_V3.detInputH);

function nms(boxes, scores, iouThresh, topK = 200) {
  const idxs = scores.map((s, i) => [s, i]).sort((a,b) => b[0]-a[0]).map(x=>x[1]);
  const selected = [];
  function iou(a, b) {
    const xx1 = Math.max(a[0], b[0]);
    const yy1 = Math.max(a[1], b[1]);
    const xx2 = Math.min(a[2], b[2]);
    const yy2 = Math.min(a[3], b[3]);
    const w = Math.max(0, xx2 - xx1);
    const h = Math.max(0, yy2 - yy1);
    const inter = w*h;
    const areaA = (a[2]-a[0])*(a[3]-a[1]);
    const areaB = (b[2]-b[0])*(b[3]-b[1]);
    return inter / (areaA + areaB - inter + 1e-6);
  }
  for (const i of idxs) {
    let keep = true;
    for (const j of selected) {
      if (iou(boxes[i], boxes[j]) > iouThresh) { keep = false; break; }
    }
    if (keep) {
      selected.push(i);
      if (selected.length >= topK) break;
    }
  }
  return selected;
}

async function detectFace(img, timeoutMs) {
  const inW = CFG_V3.detInputW, inH = CFG_V3.detInputH;
  const c = resizeTo(img, inW, inH);
  // UltraFace commonly expects [0..1], NCHW
  const input = toTensorNCHW(c, [0,0,0], [1,1,1]);
  const tensor = new ort.Tensor("float32", input, [1, 3, inH, inW]);

  const feeds = {};
  const inName = _sessDet.inputNames[0];
  feeds[inName] = tensor;

  const runP = _sessDet.run(feeds);
  const outputs = await withTimeout(runP, timeoutMs || CFG_V3.detTimeoutMs, "detección (V3)");

  // Guess outputs: scores + boxes
  const outTensors = _sessDet.outputNames.map(n => outputs[n]);
  // Find [1,anchors,2] and [1,anchors,4]
  let scoresT = null, boxesT = null;
  for (const t of outTensors) {
    const s = t.dims;
    if (s.length === 3 && s[2] === 2) scoresT = t; // [1,N,2]
    if (s.length === 3 && s[2] === 4) boxesT  = t; // [1,N,4]
  }
  if (!scoresT || !boxesT) throw new Error("UltraFace outputs no reconocidos");

  const scores = scoresT.data; // class scores (bg, face)
  const boxes  = boxesT.data;  // loc deltas
  const priors = PRIORS_320x240;
  const centerVar = 0.1, sizeVar = 0.2;

  const keepBoxes = [];
  const keepScores = [];

  const N = priors.length;
  for (let i = 0; i < N; i++) {
    const s0 = scores[i*2];     // bg
    const s1 = scores[i*2 + 1]; // face
    const conf = s1; // algunos modelos ya devuelven sigmoide
    if (conf < CFG_V3.scoreThresh) continue;

    const pb = priors[i];
    const bx = boxes[i*4], by = boxes[i*4 + 1], bw = boxes[i*4 + 2], bh = boxes[i*4 + 3];

    const cx = pb[0] + bx * centerVar * pb[2];
    const cy = pb[1] + by * centerVar * pb[3];
    const w  = pb[2] * Math.exp(bw * sizeVar);
    const h  = pb[3] * Math.exp(bh * sizeVar);

    const x1 = (cx - w/2) * inW;
    const y1 = (cy - h/2) * inH;
    const x2 = (cx + w/2) * inW;
    const y2 = (cy + h/2) * inH;

    keepBoxes.push([x1,y1,x2,y2]);
    keepScores.push(conf);
  }

  if (!keepBoxes.length) return null;

  const picks = nms(keepBoxes, keepScores, CFG_V3.nmsIou, CFG_V3.maxDet);
  const best = keepBoxes[picks[0]]; // [x1,y1,x2,y2] en 320x240
  // Mapear bbox a coords del canvas original
  const sx = (ensureCanvas(img).width  / inW);
  const sy = (ensureCanvas(img).height / inH);
  return [best[0]*sx, best[1]*sy, best[2]*sx, best[3]*sy];
}

function cropExpand(canvasOrImg, box, scale, size) {
  const src = canvasOrImg instanceof HTMLCanvasElement ? canvasOrImg : ensureCanvas(canvasOrImg);
  const [x1,y1,x2,y2] = box;
  const cx = (x1 + x2)/2, cy = (y1 + y2)/2;
  const w  = (x2 - x1) * scale;
  const h  = (y2 - y1) * scale;
  const nx1 = Math.max(0, Math.round(cx - w/2));
  const ny1 = Math.max(0, Math.round(cy - h/2));
  const nx2 = Math.min(src.width,  Math.round(cx + w/2));
  const ny2 = Math.min(src.height, Math.round(cy + h/2));
  const cw = Math.max(1, nx2 - nx1);
  const ch = Math.max(1, ny2 - ny1);

  const c = document.createElement("canvas");
  c.width = size; c.height = size;
  c.getContext("2d").drawImage(src, nx1, ny1, cw, ch, 0, 0, size, size);
  return c;
}

function l2norm(vec) {
  let s = 0; for (let i=0;i<vec.length;i++) s += vec[i]*vec[i];
  const n = Math.sqrt(s)||1; const out = new Float32Array(vec.length);
  for (let i=0;i<vec.length;i++) out[i] = vec[i]/n;
  return out;
}

async function runRec(canvas, timeoutMs) {
  // ArcFace/MobileFaceNet preproc típico: (x - 127.5)/128 → [-1,1]
  const W = CFG_V3.recSize, H = CFG_V3.recSize;
  const c = resizeTo(canvas, W, H);
  const N = W*H;
  const data = c.getContext("2d").getImageData(0,0,W,H).data;
  const out = new Float32Array(3*N);
  for (let i=0;i<N;i++){
    const r = (data[i*4]   - 127.5) / 128;
    const g = (data[i*4+1] - 127.5) / 128;
    const b = (data[i*4+2] - 127.5) / 128;
    out[i] = r; out[i+N] = g; out[i+2*N] = b;
  }
  const input = new ort.Tensor("float32", out, [1,3,H,W]);

  const feeds = {};
  feeds[_sessRec.inputNames[0]] = input;
  const runP = _sessRec.run(feeds);
  const outMap = await withTimeout(runP, timeoutMs || CFG_V3.recTimeoutMs, "embedding (V3)");

  const first = outMap[_sessRec.outputNames[0]];
  const vec = first.data; // Float32Array 128D (típico)
  return Array.from(l2norm(vec));
}

// -------------- API pública --------------
export async function ensureFaceOnnx(options = {}) {
  if (_ready) return true;
  if (options.baseUrl) CFG_V3.baseUrl = options.baseUrl;
  if (options.detModel) CFG_V3.detModel = options.detModel;
  if (options.recModel) CFG_V3.recModel = options.recModel;
  if (Number.isFinite(options.loadTimeoutMs)) CFG_V3.loadTimeoutMs = options.loadTimeoutMs;
  await ensureModels();
  return true;
}

async function descriptorFromImage(img, timeoutMs) {
  await ensureModels();
  const box = await detectFace(img, timeoutMs);
  if (!box) return null;
  const crop = cropExpand(img, box, CFG_V3.cropScale, CFG_V3.recSize);
  const desc = await runRec(crop, timeoutMs);
  return desc;
}

export async function onnxDescriptorFromBlob(blob, timeoutMs = 1400) {
  const img = await withTimeout(loadImageFromBlob(blob), 1200, "carga imagen (blob)");
  return descriptorFromImage(img, timeoutMs);
}

export async function onnxDescriptorFromUrl(url, timeoutMs = 1400) {
  const sameOrigin = (() => { try { return (new URL(url, location.href).origin === location.origin); } catch { return false; }})();
  if (!sameOrigin) timeoutMs = Math.min(timeoutMs, 1200);
  const img = await withTimeout(loadImageFromUrl(url), 1200, "carga imagen (url)");
  return descriptorFromImage(img, timeoutMs);
}

export function onnxEuclidean(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0; for (let i=0;i<a.length;i++){ const d=a[i]-b[i]; s+=d*d; }
  return Math.sqrt(s);
}
export function onnxCosine(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot=0, na=0, nb=0;
  for (let i=0;i<a.length;i++){ dot+=a[i]*b[i]; na+=a[i]*a[i]; nb+=b[i]*b[i]; }
  return dot / ((Math.sqrt(na)||1)*(Math.sqrt(nb)||1));
}

// Verificación booleana con umbrales recomendados
export function onnxAccept(loginVec, refVec) {
  if (!loginVec || !refVec) return false;
  const d = onnxEuclidean(loginVec, refVec);
  const c = onnxCosine(loginVec, refVec);
  return (d <= CFG_V3.acceptEucMax) && (c >= CFG_V3.acceptCosMin);
}
// =========================