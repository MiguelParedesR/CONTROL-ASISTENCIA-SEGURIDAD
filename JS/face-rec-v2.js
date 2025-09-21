// /js/face-rec-v2.js
// FaceAPI fallback robusto con timeouts y preferencia por modelos locales.
// No escribe en DB. Solo calcula descriptores 128D y distancias.
// Uso:
//  await ensureFaceApi({ timeoutMs: 4000, baseUrl: '/assets/faceapi' });
//  const d = await faceApiDescriptorFromBlob(blob);
//  const dist = faceApiDistance(d1, d2);

let _ready = false;
let _loading = null;
let faceapi = null;

function withTimeout(promise, ms, label = "operación") {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Tiempo excedido en ${label}`)), ms);
    Promise.resolve(promise).then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); }
    );
  });
}

async function loadFaceApiLibrary(timeoutMs) {
  if (faceapi) return faceapi;
  // Cargamos la lib desde CDN con timeout duro
  const mod = await withTimeout(
    import("https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.esm.js"),
    Math.max(2000, timeoutMs || 4000),
    "carga de face-api.js"
  );
  faceapi = mod;
  return faceapi;
}

async function loadModels(baseUrl, timeoutMs) {
  // Cargamos los modelos necesarios: tiny face detector + landmarks + recognition
  const ms = Math.max(1500, timeoutMs || 4000);

  // Importante: cada carga con timeout propio para que nunca se quede colgado.
  await withTimeout(faceapi.nets.tinyFaceDetector.loadFromUri(baseUrl), ms, "modelo tinyFaceDetector");
  await withTimeout(faceapi.nets.faceLandmark68Net.loadFromUri(baseUrl), ms, "modelo faceLandmark68");
  await withTimeout(faceapi.nets.faceRecognitionNet.loadFromUri(baseUrl), ms, "modelo faceRecognition");
}

export async function ensureFaceApi(options = {}) {
  if (_ready) return true;
  if (_loading) return _loading;

  const { timeoutMs = 4000, baseUrl = "/assets/faceapi" } = options;

  _loading = (async () => {
    try {
      await loadFaceApiLibrary(timeoutMs);

      // Intento 1: modelos locales (recomendado)
      try {
        await loadModels(baseUrl, timeoutMs);
        _ready = true;
        return true;
      } catch (e1) {
        // Falló local: no colgamos, probamos una sola vez más indicando no disponible
        console.warn("[FaceAPI] Modelos locales no disponibles:", e1?.message || e1);
        // Puedes agregar aquí un segundo intento a otro BASE si quieres (CDN), pero con timeout duro:
        // try { await loadModels('https://TU-CDN/faceapi', timeoutMs); _ready = true; return true; } catch {}
        throw new Error("UNAVAILABLE");
      }
    } catch (e) {
      // Cualquier colgado o error regresa UNAVAILABLE
      throw new Error(e?.message === "UNAVAILABLE" ? "UNAVAILABLE" : `UNAVAILABLE: ${e?.message || e}`);
    }
  })();

  return _loading;
}

function imgFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.crossOrigin = "anonymous"; // por si hay CORS válido
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("No se pudo cargar la imagen (blob).")); };
    img.src = url;
  });
}

function imgFromUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous"; // necesita CORS del servidor
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("No se pudo cargar la imagen (url/CORS)."));
    img.src = url;
  });
}

function tdOptions() {
  // inputSize más bajo = carga más rápida; threshold moderado
  return new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.4 });
}

async function descriptorFromHTMLImage(img, timeoutMs = 3000) {
  // detectSingleFace + landmarks + descriptor con timeout duro
  const task = faceapi
    .detectSingleFace(img, tdOptions())
    .withFaceLandmarks()
    .withFaceDescriptor();
  const res = await withTimeout(task, timeoutMs, "detección face-api");
  const desc = res?.descriptor;
  if (!desc || !desc.length) return null;
  // convertir Float32Array a Array
  return Array.from(desc);
}

export async function faceApiDescriptorFromBlob(blob, timeoutMs = 3000) {
  await ensureFaceApi();
  const img = await withTimeout(imgFromBlob(blob), 1500, "carga imagen (blob)");
  return descriptorFromHTMLImage(img, timeoutMs);
}

export async function faceApiDescriptorFromUrl(url, timeoutMs = 3000) {
  await ensureFaceApi();
  // Si no es mismo origen y no tiene CORS, esto fallará pronto (bien).
  const sameOrigin = (() => {
    try { return new URL(url, window.location.href).origin === window.location.origin; } catch { return false; }
  })();
  if (!sameOrigin) {
    // Aún lo intentamos, pero con timeout muy corto para no colgarse
    timeoutMs = Math.min(timeoutMs, 2000);
  }
  const img = await withTimeout(imgFromUrl(url), 1500, "carga imagen (url)");
  return descriptorFromHTMLImage(img, timeoutMs);
}

export function faceApiDistance(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}
