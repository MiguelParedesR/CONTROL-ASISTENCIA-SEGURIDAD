// /js/face-rec-v2.js
// Loader robusto para face-api: UMD local -> ESM local -> CDN (ESM/UMD).
// Modelos por defecto en /libs/faceapi/models (tu estructura actual).
// Soporta tinyFaceDetector y fallback a SSD Mobilenet, con timeouts duros.

let _ready = false;
let _loading = null;
let faceapi = null;
let _detector = "tiny"; // "tiny" o "ssd"

function withTimeout(promise, ms, label = "operación") {
  return new Promise((resolve, reject) => {
    const t = setTimeout(
      () => reject(new Error(`Tiempo excedido en ${label}`)),
      ms
    );
    Promise.resolve(promise).then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

function createScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Fallo al cargar script: ${src}`));
    document.head.appendChild(s);
  });
}

async function loadFaceApiLibrary(timeoutMs) {
  // 0) Si ya está UMD
  if (typeof window !== "undefined" && window.faceapi) {
    faceapi = window.faceapi;
    return faceapi;
  }

  // 1) Intentar ESM local
  try {
    const mod = await withTimeout(
      import("/libs/faceapi/face-api.esm.js"),
      Math.max(2000, timeoutMs || 4000),
      "carga face-api ESM local"
    );
    faceapi = mod;
    return faceapi;
  } catch (_) {}

  // 2) Intentar UMD local
  try {
    await withTimeout(
      createScript("/libs/faceapi/face-api.min.js"),
      Math.max(1500, timeoutMs || 3000),
      "carga face-api UMD local"
    );
    if (window.faceapi) {
      faceapi = window.faceapi;
      return faceapi;
    }
  } catch (_) {}

  // 3) CDN ESM (URL correcta)
  try {
    const mod = await withTimeout(
      import(
        "https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.esm.js"
      ),
      Math.max(2500, timeoutMs || 4000),
      "carga face-api ESM CDN"
    );
    faceapi = mod;
    return faceapi;
  } catch (_) {}

  // 4) CDN UMD
  try {
    await withTimeout(
      createScript(
        "https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.min.js"
      ),
      Math.max(2000, timeoutMs || 3500),
      "carga face-api UMD CDN"
    );
    if (window.faceapi) {
      faceapi = window.faceapi;
      return faceapi;
    }
  } catch (_) {}

  throw new Error("UNAVAILABLE");
}

async function loadModels(baseUrl, timeoutMs) {
  const ms = Math.max(1500, timeoutMs || 4000);

  // Reconocimiento + landmarks (requeridos)
  await withTimeout(
    faceapi.nets.faceLandmark68Net.loadFromUri(baseUrl),
    ms,
    "modelo faceLandmark68"
  );
  await withTimeout(
    faceapi.nets.faceRecognitionNet.loadFromUri(baseUrl),
    ms,
    "modelo faceRecognition"
  );

  // Detector: primero tiny, si falla probamos SSD
  try {
    await withTimeout(
      faceapi.nets.tinyFaceDetector.loadFromUri(baseUrl),
      ms,
      "modelo tinyFaceDetector"
    );
    _detector = "tiny";
  } catch (eTiny) {
    console.warn(
      "[FaceAPI] tinyFaceDetector no disponible, usando SSD:",
      eTiny?.message || eTiny
    );
    await withTimeout(
      faceapi.nets.ssdMobilenetv1.loadFromUri(baseUrl),
      ms,
      "modelo ssdMobilenetv1"
    );
    _detector = "ssd";
  }
}

export async function ensureFaceApi(options = {}) {
  if (_ready) return true;
  if (_loading) return _loading;

  const { timeoutMs = 4000, baseUrl = "/libs/faceapi/models" } = options;

  _loading = (async () => {
    try {
      await loadFaceApiLibrary(timeoutMs);
      try {
        await loadModels(baseUrl, timeoutMs);
        _ready = true;
        return true;
      } catch (eModels) {
        console.warn(
          "[FaceAPI] Modelos no disponibles:",
          eModels?.message || eModels
        );
        throw new Error("UNAVAILABLE");
      }
    } catch (e) {
      throw new Error(
        e?.message === "UNAVAILABLE"
          ? "UNAVAILABLE"
          : `UNAVAILABLE: ${e?.message || e}`
      );
    }
  })();

  return _loading;
}

function tdOptions() {
  if (_detector === "ssd") {
    return new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 });
  }
  return new faceapi.TinyFaceDetectorOptions({
    inputSize: 224,
    scoreThreshold: 0.4,
  });
}

function imgFromBlob(blob) {
  return new Promise((resolve, reject) => {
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

function imgFromUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error("No se pudo cargar la imagen (url/CORS)."));
    img.src = url;
  });
}

async function descriptorFromHTMLImage(img, timeoutMs = 3000) {
  const task = faceapi
    .detectSingleFace(img, tdOptions())
    .withFaceLandmarks()
    .withFaceDescriptor();
  const res = await withTimeout(task, timeoutMs, "detección face-api");
  const desc = res?.descriptor;
  if (!desc || !desc.length) return null;
  return Array.from(desc);
}

export async function faceApiDescriptorFromBlob(blob, timeoutMs = 3000) {
  await ensureFaceApi();
  const img = await withTimeout(imgFromBlob(blob), 1500, "carga imagen (blob)");
  return descriptorFromHTMLImage(img, timeoutMs);
}

export async function faceApiDescriptorFromUrl(url, timeoutMs = 3000) {
  await ensureFaceApi();
  const sameOrigin = (() => {
    try {
      return (
        new URL(url, window.location.href).origin === window.location.origin
      );
    } catch {
      return false;
    }
  })();
  if (!sameOrigin) timeoutMs = Math.min(timeoutMs, 2000);
  const img = await withTimeout(imgFromUrl(url), 1500, "carga imagen (url)");
  return descriptorFromHTMLImage(img, timeoutMs);
}

export function faceApiDistance(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}
