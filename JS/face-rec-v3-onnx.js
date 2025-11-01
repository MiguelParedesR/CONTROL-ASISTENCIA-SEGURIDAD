// [RESTORE 2025-10] Recuperado flujo facial original
// /js/face-rec-v3-onnx.js
// V3: ONNX Runtime Web (UltraFace + SFace) con WebGPU/WebGL/WASM y fallbacks.
// - Modelos locales esperados en /libs/onnx/models:
//     ultraface-320.onnx
//     face_recognition_sface_2021dec.onnx
// - ORT UMD en /libs/onnx/ort.min.js y .wasm en /libs/onnx
// Se añadió fallback a CDN de modelos si los locales no cargan a tiempo.

let _ready = false;
let _loading = null;
let ort = null;
let _sessDet = null; // UltraFace
let _sessRec = null; // SFace
let _ortLoading = null;

function isMobile() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
}

const CFG_V3 = {
  baseUrl: "/libs/onnx",
  detModel: "/libs/onnx/models/ultraface-320.onnx",
  recModel: "/libs/onnx/models/face_recognition_sface_2021dec.onnx",

  // UltraFace
  detInputW: 320,
  detInputH: 240,
  scoreThresh: 0.6, // antes 0.75; más permisivo en móvil para no perder caras
  nmsIou: 0.45,
  maxDet: 1,

  // Crop & rec
  cropScale: 1.22,
  recSize: 112,
  // Aceptación informal (SFace), se usa sólo si llamas a onnxAccept
  acceptEucMax: 1.15,
  acceptCosMin: 0.4,

  // Timeouts (más holgados en móvil)
  loadTimeoutMs: isMobile() ? 5200 : 2400, // FIX: consola - fallback más rápido a V2/V1
  detTimeoutMs: isMobile() ? 2800 : 1600,
  recTimeoutMs: isMobile() ? 2800 : 1600,
};

// CDN oficiales/fiables para modelos si los locales fallan
const CDN_MODELS = {
  det: [
    "https://huggingface.co/onnx/models/resolve/main/ultraface/ultraface-320.onnx?download=1",
    "https://cdn.jsdelivr.net/gh/onnx/models@master/vision/object_detection_segmentation/ultraface/models/version-RFB-320.onnx",
  ],
  rec: [
    "https://huggingface.co/Xenova/arcface/resolve/main/sface_2021dec.onnx?download=1",
    "https://cdn.jsdelivr.net/gh/Xenova/arcface-models@main/models/sface_2021dec.onnx",
  ],
};

const ORT_CDN_SRC =
  "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.17.1/dist/ort.min.js";
const _scriptLoads = new Map();
const _authBlockedSources = new Set(); // FIX: consola - evita spam de warnings 401

// FIX: consola - carga controlada de ORT (local primero, luego CDN) y cacheo de script
function ensureTrailingSlash(path) {
  if (!path) return "/";
  return path.endsWith("/") ? path : `${path}/`;
}

async function loadScriptOnce(src, label) {
  if (typeof document === "undefined") {
    throw new Error("document no disponible para cargar scripts");
  }
  const cacheHit = _scriptLoads.get(src);
  if (cacheHit) return cacheHit;
  const loadPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.defer = true;
    script.dataset.origin = label || "anon";
    script.onload = () => resolve(true);
    script.onerror = () => {
      script.remove();
      reject(new Error(`No se pudo cargar script ${src}`));
    };
    document.head.appendChild(script);
  }).catch((err) => {
    _scriptLoads.delete(src);
    throw err;
  });
  _scriptLoads.set(src, loadPromise);
  return loadPromise;
}

function friendlyUrl(url) {
  try {
    const parsed = new URL(url, window.location.href);
    parsed.search = "";
    return parsed.toString();
  } catch (_) {
    return url;
  }
}

function withTimeout(p, ms, label = "operación") {
  return new Promise((res, rej) => {
    const t = setTimeout(
      () => rej(new Error(`Tiempo excedido en ${label}`)),
      ms
    );
    Promise.resolve(p).then(
      (v) => {
        clearTimeout(t);
        res(v);
      },
      (e) => {
        clearTimeout(t);
        rej(e);
      }
    );
  });
}

function ensureCanvas(img) {
  const c = document.createElement("canvas");
  const w = img.naturalWidth || img.videoWidth || img.width;
  const h = img.naturalHeight || img.videoHeight || img.height;
  c.width = w;
  c.height = h;
  c.getContext("2d").drawImage(img, 0, 0, w, h);
  if (typeof img.close === "function") {
    try {
      img.close();
    } catch (_) {}
  }
  return c;
}

async function loadImageFromBlob(blob) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob);
    } catch (error) {
      console.warn("[V3] createImageBitmap falló, usando Image()", error?.message || error);
    }
  }
  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("No se pudo cargar la imagen (blob)."));
    };
    img.src = url;
  });
}

async function loadImageFromUrl(url) {
  if (typeof createImageBitmap === "function") {
    try {
      const response = await fetchWithCache(url);
      if (!response.ok) throw new Error(`Respuesta ${response.status}`);
      const blob = await response.blob();
      return await loadImageFromBlob(blob);
    } catch (error) {
      console.warn("[V3] createImageBitmap url falló, usando Image()", error?.message || error);
    }
  }
  return await new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error("No se pudo cargar la imagen (url/CORS)."));
    img.src = url;
  });
}

async function ensureOrt() {
  if (ort) return ort;
  if (_ortLoading) return _ortLoading;

  const wasmRoot = ensureTrailingSlash(CFG_V3.baseUrl);
  _ortLoading = (async () => {
    if (typeof window === "undefined") {
      throw new Error("ORT requiere entorno navegador");
    }

    if (!window.ort) {
      const localSrc = `${wasmRoot}ort.min.js`;
      const sources = [
        { src: localSrc, label: "[V3] ORT local" },
        { src: ORT_CDN_SRC, label: "[V3] ORT CDN" },
      ];
      let lastErr = null;
      for (const attempt of sources) {
        try {
          await loadScriptOnce(attempt.src, attempt.label);
          if (window.ort) break;
        } catch (err) {
          lastErr = err;
          console.warn(
            `${attempt.label} no disponible:`,
            err?.message || err
          );
        }
      }
      if (!window.ort) {
        throw lastErr || new Error("No se pudo cargar onnxruntime-web");
      }
    }

    ort = window.ort;
    if (!ort) throw new Error("ORT no disponible");

    // FIX: consola - asegurar rutas correctas y fallback seguro de hilos
    if (ort?.env?.wasm) {
      const wasmEnv = ort.env.wasm;
      if (typeof wasmEnv.wasmPaths === "object") {
        wasmEnv.wasmPaths.base = wasmRoot;
      } else {
        wasmEnv.wasmPaths = wasmRoot;
      }
      const hasIsolated =
        typeof self !== "undefined" && self.crossOriginIsolated === true;
      const hwThreads = Math.max(1, navigator.hardwareConcurrency || 1);
      const preferredThreads = Math.min(2, hwThreads);
      if (!hasIsolated && preferredThreads > 1) {
        wasmEnv.numThreads = 1;
        console.info(
          "[V3] ORT sin crossOriginIsolated; numThreads reducido a 1."
        );
      } else {
        wasmEnv.numThreads = preferredThreads;
      }
      if (typeof wasmEnv.proxy === "undefined") {
        wasmEnv.proxy = true;
      }
    }

    return ort;
  })().finally(() => {
    _ortLoading = null;
  });

  return _ortLoading;
}

function isSameOrigin(url) {
  try {
    return new URL(url, location.href).origin === location.origin;
  } catch (_) {
    return false;
  }
}

async function fetchWithCache(url) {
  if (typeof fetch !== "function") {
    throw new Error("fetch no disponible");
  }
  const requestOptions = { cache: "force-cache", credentials: "omit" };
  if (typeof caches === "undefined") {
    return fetch(url, requestOptions);
  }
  try {
    const cache = await caches.open("login-agente-face-assets");
    const cached = await cache.match(url);
    if (cached) return cached.clone();
    const response = await fetch(url, requestOptions);
    if (response.ok) {
      try {
        cache.put(url, response.clone());
      } catch (_) {}
    }
    return response;
  } catch (error) {
    console.warn("[V3] fetchWithCache fallback:", error?.message || error);
    return fetch(url, requestOptions);
  }
}

// [FIX 2025-10-31] Descarga controlada de modelos remotos con fallback no-cors
async function fetchModelBytes(url) {
  const attempts = [url];
  if (!url.includes("download=")) attempts.push(`${url}?download=1`);
  if (!url.includes("raw=")) attempts.push(`${url}?raw=1`);

  let lastErr = null;
  for (const attempt of attempts) {
    try {
      const res = await fetch(attempt, {
        mode: "cors",
        credentials: "omit",
      });
      if (res.ok) {
        const buf = await res.arrayBuffer();
        return new Uint8Array(buf);
      }
      if (res.status === 401 || res.status === 403) {
        const key = friendlyUrl(attempt);
        if (!_authBlockedSources.has(key)) {
          _authBlockedSources.add(key);
          console.warn(
            `[V3] Modelo protegido (HTTP ${res.status}) en ${key}. Use copia local o token.`
          );
        }
        throw new Error(`HTTP ${res.status} al descargar ${key}`);
      }
      if (res.status === 404) {
        lastErr = new Error(`HTTP 404 en ${friendlyUrl(attempt)}`);
        continue;
      }
      lastErr = new Error(
        `HTTP ${res.status} en ${friendlyUrl(attempt)}`
      );
    } catch (err) {
      lastErr = err;
      console.warn(
        "[V3] Fallo al descargar modelo remoto:",
        err?.message || err
      );
    }
  }
  throw lastErr || new Error(`No se pudo descargar el modelo remoto (${url}).`);
}

async function createSessionFromSource(urlOrPath, options) {
  if (isSameOrigin(urlOrPath) || urlOrPath.startsWith("/")) {
    return ort.InferenceSession.create(urlOrPath, options);
  }
  const bytes = await fetchModelBytes(urlOrPath);
  return ort.InferenceSession.create(bytes, options);
}

async function createSessions(detModelUrl, recModelUrl) {
  const providerMatrix = [
    ["webgpu", "webgl", "wasm"],
    ["webgl", "wasm"],
    ["wasm"],
  ];

  let lastErr = null;
  for (const providers of providerMatrix) {
    const available = providers.filter((p) => {
      if (p === "webgpu") return Boolean(navigator?.gpu);
      if (p === "webgl") return typeof WebGLRenderingContext !== "undefined";
      return true;
    });
    if (!available.length) continue;

    const sessOpts = {
      executionProviders: available,
      graphOptimizationLevel: "all",
    };

    try {
      const detPromise = createSessionFromSource(detModelUrl, sessOpts);
      const recPromise = createSessionFromSource(recModelUrl, sessOpts);
      const [det, rec] = await withTimeout(
        Promise.all([detPromise, recPromise]),
        CFG_V3.loadTimeoutMs,
        "carga modelos V3"
      );
      _sessDet = det;
      _sessRec = rec;
      return;
    } catch (err) {
      lastErr = err;
      const msg = err?.message || err;
      const providerLabel = available.join(", ") || "wasm";
      if (typeof console.debug === "function") {
        // FIX: consola - degradar ruido de providers fallidos
        console.debug(
          `[V3] Providers descartados (${providerLabel}): ${msg}`
        );
      }
    }
  }

  throw lastErr || new Error("No fue posible crear las sesiones ONNX");
}

async function ensureModels() {
  if (_ready) return true;
  if (_loading) return _loading;

  const timerKey = "login-agente:onnx-init";
  if (typeof console.time === "function") console.time(timerKey);

  _loading = (async () => {
    await ensureOrt();

    // 1) Intento local
    try {
      await createSessions(CFG_V3.detModel, CFG_V3.recModel);
      _ready = true;
      console.info("[V3] ONNX listo con modelos LOCALES");
      return true;
    } catch (eLocal) {
      console.warn("[V3] Modelos locales fallaron:", eLocal?.message || eLocal);
    }

    // 2) Fallback a CDN
    console.warn("[V3] Conmutando a modelos desde CDN…");
    const detCandidates = CDN_MODELS.det;
    const recCandidates = CDN_MODELS.rec;

    let lastErr = null;
    for (const detUrl of detCandidates) {
      for (const recUrl of recCandidates) {
        try {
          await createSessions(detUrl, recUrl);
          _ready = true;
          console.info("[V3] ONNX listo con modelos CDN");
          return true;
        } catch (err) {
          lastErr = err;
          if (typeof console.debug === "function") {
            // FIX: consola - evitar spam por combinaciones CDN fallidas
            console.debug(
              "[V3] CDN descartada",
              friendlyUrl(detUrl),
              friendlyUrl(recUrl),
              err?.message || err
            );
          }
        }
      }
    }
    throw lastErr || new Error("Modelos CDN no disponibles");
  })()
    .catch((err) => {
      _ready = false;
      console.error(
        "[V3] Modelos ONNX no disponibles; continuando con V1/V2.",
        err?.message || err
      );
      throw err;
    })
    .finally(() => {
      if (typeof console.timeEnd === "function") console.timeEnd(timerKey);
    });

  return _loading.finally(() => {
    _loading = null;
  });
}

function resizeTo(canvasOrImg, tw, th) {
  const src =
    canvasOrImg instanceof HTMLCanvasElement
      ? canvasOrImg
      : ensureCanvas(canvasOrImg);
  const c = document.createElement("canvas");
  c.width = tw;
  c.height = th;
  c.getContext("2d").drawImage(src, 0, 0, tw, th);
  return c;
}

function toTensorNCHW(canvas, mean = [0, 0, 0], std = [1, 1, 1]) {
  const { width: W, height: H } = canvas;
  const data = canvas.getContext("2d").getImageData(0, 0, W, H).data;
  const N = W * H;
  const out = new Float32Array(3 * N);
  const [m0, m1, m2] = mean,
    [s0, s1, s2] = std;
  for (let i = 0; i < N; i++) {
    const r = data[i * 4] / 255;
    const g = data[i * 4 + 1] / 255;
    const b = data[i * 4 + 2] / 255;
    out[i] = (r - m0) / s0;
    out[i + N] = (g - m1) / s1;
    out[i + 2 * N] = (b - m2) / s2;
  }
  return out;
}

function generatePriors(inW, inH) {
  const strides = [8, 16, 32, 64];
  const minBoxes = [
    [10, 16, 24],
    [32, 48],
    [64, 96],
    [128, 192, 256],
  ];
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
  return priors;
}
const PRIORS_320x240 = generatePriors(CFG_V3.detInputW, CFG_V3.detInputH);

function nms(boxes, scores, iouThresh, topK = 200) {
  const idxs = scores
    .map((s, i) => [s, i])
    .sort((a, b) => b[0] - a[0])
    .map((x) => x[1]);
  const selected = [];
  function iou(a, b) {
    const xx1 = Math.max(a[0], b[0]);
    const yy1 = Math.max(a[1], b[1]);
    const xx2 = Math.min(a[2], b[2]);
    const yy2 = Math.min(a[3], b[3]);
    const w = Math.max(0, xx2 - xx1);
    const h = Math.max(0, yy2 - yy1);
    const inter = w * h;
    const areaA = (a[2] - a[0]) * (a[3] - a[1]);
    const areaB = (b[2] - b[0]) * (b[3] - b[1]);
    return inter / (areaA + areaB - inter + 1e-6);
  }
  for (const i of idxs) {
    let keep = true;
    for (const j of selected) {
      if (iou(boxes[i], boxes[j]) > iouThresh) {
        keep = false;
        break;
      }
    }
    if (keep) {
      selected.push(i);
      if (selected.length >= topK) break;
    }
  }
  return selected;
}

// Normaliza UltraFace outputs a [N,2] y [N,4]
function normalizeUltraFaceOutputs(outputs, sess) {
  const outT = sess.outputNames.map((n) => outputs[n]);
  let scoresT = null,
    boxesT = null;
  for (const t of outT) {
    const d = t.dims; // e.g. [1,4420,2] o [1,1,4420,2]
    if (d[d.length - 1] === 2) scoresT = t;
    if (d[d.length - 1] === 4) boxesT = t;
  }
  if (!scoresT || !boxesT) return null;

  function flatten2(t) {
    const d = t.dims;
    const data = t.data;
    if (d.length === 3) {
      const N = d[1],
        K = d[2];
      return { data, N, K };
    } else if (d.length === 4) {
      const N = d[2],
        K = d[3];
      return { data, N, K };
    }
    return null;
  }
  function flatten4(t) {
    const d = t.dims;
    const data = t.data;
    if (d.length === 3) {
      const N = d[1],
        K = d[2];
      return { data, N, K };
    } else if (d.length === 4) {
      const N = d[2],
        K = d[3];
      return { data, N, K };
    }
    return null;
  }

  const s = flatten2(scoresT);
  const b = flatten4(boxesT);
  if (!s || !b || s.N !== b.N) return null;
  return { scores: s.data, boxes: b.data, N: s.N };
}

async function detectFace(img, timeoutMs) {
  const inW = CFG_V3.detInputW,
    inH = CFG_V3.detInputH;
  const c = resizeTo(img, inW, inH);
  const input = toTensorNCHW(c, [0, 0, 0], [1, 1, 1]);
  const tensor = new ort.Tensor("float32", input, [1, 3, inH, inW]);

  const feeds = {};
  feeds[_sessDet.inputNames[0]] = tensor;

  const outputs = await withTimeout(
    _sessDet.run(feeds),
    timeoutMs || CFG_V3.detTimeoutMs,
    "detección (V3)"
  );

  const norm = normalizeUltraFaceOutputs(outputs, _sessDet);
  if (!norm) throw new Error("UltraFace outputs no reconocidos");

  const { scores, boxes, N } = norm;
  const priors = PRIORS_320x240;
  const centerVar = 0.1,
    sizeVar = 0.2;

  const keepBoxes = [];
  const keepScores = [];

  for (let i = 0; i < N; i++) {
    const conf = scores[i * 2 + 1]; // prob cara
    if (conf < CFG_V3.scoreThresh) continue;

    const pb = priors[i];
    const bx = boxes[i * 4],
      by = boxes[i * 4 + 1],
      bw = boxes[i * 4 + 2],
      bh = boxes[i * 4 + 3];

    const cx = pb[0] + bx * centerVar * pb[2];
    const cy = pb[1] + by * centerVar * pb[3];
    const w = pb[2] * Math.exp(bw * sizeVar);
    const h = pb[3] * Math.exp(bh * sizeVar);

    const x1 = (cx - w / 2) * inW;
    const y1 = (cy - h / 2) * inH;
    const x2 = (cx + w / 2) * inW;
    const y2 = (cy + h / 2) * inH;

    keepBoxes.push([x1, y1, x2, y2]);
    keepScores.push(conf);
  }

  if (!keepBoxes.length) return null;

  const picks = nms(keepBoxes, keepScores, CFG_V3.nmsIou, CFG_V3.maxDet);
  const best = keepBoxes[picks[0]];

  const src = ensureCanvas(img);
  const sx = src.width / inW;
  const sy = src.height / inH;
  return [best[0] * sx, best[1] * sy, best[2] * sx, best[3] * sy];
}

function cropExpand(canvasOrImg, box, scale, size) {
  const src =
    canvasOrImg instanceof HTMLCanvasElement
      ? canvasOrImg
      : ensureCanvas(canvasOrImg);
  const [x1, y1, x2, y2] = box;
  const cx = (x1 + x2) / 2,
    cy = (y1 + y2) / 2;
  const w = (x2 - x1) * scale;
  const h = (y2 - y1) * scale;
  const nx1 = Math.max(0, Math.round(cx - w / 2));
  const ny1 = Math.max(0, Math.round(cy - h / 2));
  const nx2 = Math.min(src.width, Math.round(cx + w / 2));
  const ny2 = Math.min(src.height, Math.round(cy + h / 2));
  const cw = Math.max(1, nx2 - nx1);
  const ch = Math.max(1, ny2 - ny1);

  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  c.getContext("2d").drawImage(src, nx1, ny1, cw, ch, 0, 0, size, size);
  return c;
}

function l2norm(vec) {
  let s = 0;
  for (let i = 0; i < vec.length; i++) s += vec[i] * vec[i];
  const n = Math.sqrt(s) || 1;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / n;
  return out;
}

async function runRec(canvas, timeoutMs) {
  // SFace / ArcFace preprocess: (x - 127.5)/128
  const W = CFG_V3.recSize,
    H = CFG_V3.recSize;
  const c = resizeTo(canvas, W, H);
  const N = W * H;
  const data = c.getContext("2d").getImageData(0, 0, W, H).data;
  const out = new Float32Array(3 * N);
  for (let i = 0; i < N; i++) {
    out[i] = (data[i * 4] - 127.5) / 128;
    out[i + N] = (data[i * 4 + 1] - 127.5) / 128;
    out[i + 2 * N] = (data[i * 4 + 2] - 127.5) / 128;
  }
  const input = new ort.Tensor("float32", out, [1, 3, H, W]);
  const feeds = {};
  feeds[_sessRec.inputNames[0]] = input;

  const outMap = await withTimeout(
    _sessRec.run(feeds),
    timeoutMs || CFG_V3.recTimeoutMs,
    "embedding (V3)"
  );
  const first = outMap[_sessRec.outputNames[0]];
  const vec = first.data;
  return Array.from(l2norm(vec));
}

// ================= API pública =================
export async function ensureFaceOnnx(options = {}) {
  if (_ready) return true;
  if (options.baseUrl)
    CFG_V3.baseUrl = ensureTrailingSlash(options.baseUrl); // FIX: consola - normalizar baseUrl
  if (options.detModel) CFG_V3.detModel = options.detModel;
  if (options.recModel) CFG_V3.recModel = options.recModel;
  if (Number.isFinite(options.loadTimeoutMs))
    CFG_V3.loadTimeoutMs = options.loadTimeoutMs;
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

export async function onnxDescriptorFromBlob(blob, timeoutMs = 2200) {
  const img = await withTimeout(
    loadImageFromBlob(blob),
    Math.max(isMobile() ? 3500 : 1500, 2000),
    "carga imagen (blob)"
  );
  return descriptorFromImage(img, timeoutMs);
}

export async function onnxDescriptorFromUrl(url, timeoutMs = 2200) {
  const sameOrigin = (() => {
    try {
      return new URL(url, location.href).origin === location.origin;
    } catch {
      return false;
    }
  })();
  if (!sameOrigin) timeoutMs = Math.max(2200, Math.min(timeoutMs, 4000));
  const img = await withTimeout(
    loadImageFromUrl(url),
    Math.max(isMobile() ? 3500 : 1500, 2200),
    "carga imagen (url)"
  );
  return descriptorFromImage(img, timeoutMs);
}

export function onnxEuclidean(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}
export function onnxCosine(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / ((Math.sqrt(na) || 1) * (Math.sqrt(nb) || 1));
}

export function onnxAccept(loginVec, refVec) {
  if (!loginVec || !refVec) return false;
  const d = onnxEuclidean(loginVec, refVec);
  const c = onnxCosine(loginVec, refVec);
  return d <= CFG_V3.acceptEucMax && c >= CFG_V3.acceptCosMin;
}
// Fin /js/face-rec-v3-onnx.js
// ---------- FIN DE ARCHIVO ----------
  
export async function loadModelsV3(options = {}) {
  return ensureFaceOnnx(options);
}
