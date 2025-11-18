// [RESTORE 2025-10] Recuperado flujo facial original
// /js/face-rec-v2.js
// Loader robusto para face-api: UMD local -> ESM local -> CDN (ESM/UMD).
// Modelos por defecto en /libs/faceapi/models (tu estructura actual).
// Soporta tinyFaceDetector y fallback a SSD Mobilenet, con timeouts duros.
// Se añadió fallback de MODELOS a CDN si baseUrl no existe o no carga a tiempo.

let _ready = false;
let _loading = null;
let faceapi = null;
let _detector = "tiny"; // "tiny" o "ssd"
const HAS_LOCAL_FACEAPI_ESM = false;

// CDN de modelos (coincide con face-api@0.22.2)
const CDN_MODELS = "https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/weights";

function isMobile() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
}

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

  // 1) Intentar ESM local (opcional)
  if (HAS_LOCAL_FACEAPI_ESM) {
    try {
      const mod = await withTimeout(
        import("/libs/faceapi/face-api.esm.js"),
        Math.max(2500, timeoutMs || 4000),
        "carga face-api ESM local"
      );
      faceapi = mod;
      return faceapi;
    } catch (_) {}
  }

  // 2) Intentar UMD local
  try {
    await withTimeout(
      createScript("/libs/faceapi/face-api.min.js"),
      Math.max(2000, timeoutMs || 3500),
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
      Math.max(3000, timeoutMs || 4500),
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
      Math.max(2500, timeoutMs || 4000),
      "carga face-api UMD CDN"
    );
    if (window.faceapi) {
      faceapi = window.faceapi;
      return faceapi;
    }
  } catch (_) {}

  throw new Error("UNAVAILABLE");
}

async function tryLoadModels(baseUrl, timeoutMs) {
  const ms = Math.max(isMobile() ? 6000 : 3500, timeoutMs || 4000);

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
      ms + 1500,
      "modelo ssdMobilenetv1"
    );
    _detector = "ssd";
  }
}

async function loadModels(baseUrl, timeoutMs) {
  // 1) Intento con baseUrl local
  try {
    await tryLoadModels(baseUrl, timeoutMs);
    return;
  } catch (eLocal) {
    console.warn(
      "[FaceAPI] Modelos locales fallaron:",
      eLocal?.message || eLocal
    );
  }
  // 2) Fallback a CDN de pesos
  console.warn("[FaceAPI] Conmutando a modelos desde CDN:", CDN_MODELS);
  await tryLoadModels(CDN_MODELS, timeoutMs);
}

export async function ensureFaceApi(options = {}) {
  if (_ready) return true;
  if (_loading) return _loading;

  const { timeoutMs = 4500, baseUrl = "/libs/faceapi/models" } = options;

  const timerKey = "login-agente:faceapi-init";
  if (typeof console.time === "function") console.time(timerKey);

  _loading = (async () => {
    try {
      await loadFaceApiLibrary(timeoutMs);
      if (faceapi?.tf?.setBackend) {
        try {
          const desired = faceapi.tf.findBackend?.("webgl") ? "webgl" : "cpu";
          const current = faceapi.tf.getBackend ? faceapi.tf.getBackend() : null;
          if (current !== desired) {
            await faceapi.tf.setBackend(desired);
            await faceapi.tf.ready();
          }
        } catch (backendError) {
          console.warn("[FaceAPI] No fue posible configurar backend WebGL:", backendError?.message || backendError);
        }
      }
      await loadModels(baseUrl, timeoutMs);
      _ready = true;
      return true;
    } finally {
      if (typeof console.timeEnd === "function") console.timeEnd(timerKey);
    }
  })();

  return _loading.finally(() => {
    _loading = null;
  });
}

function tdOptions() {
  if (_detector === "ssd") {
    return new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 });
    // SSD es más pesado pero robusto en móviles lentos o caras pequeñas
  }
  return new faceapi.TinyFaceDetectorOptions({
    inputSize: 256, // un poco mayor para detección más estable en móvil
    scoreThreshold: 0.35,
  });
}

async function imgFromBlob(blob) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob);
    } catch (error) {
      console.warn("[FaceAPI] createImageBitmap falló, usando Image()", error?.message || error);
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

async function descriptorFromHTMLImage(img, timeoutMs = 3500) {
  let source = img;
  if (typeof ImageBitmap !== "undefined" && img instanceof ImageBitmap) {
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext("2d").drawImage(img, 0, 0);
    if (typeof img.close === "function") {
      try {
        img.close();
      } catch (_) {}
    }
    source = canvas;
  }
  const task = faceapi
    .detectSingleFace(source, tdOptions())
    .withFaceLandmarks()
    .withFaceDescriptor();
  const res = await withTimeout(
    task,
    Math.max(isMobile() ? 6000 : 3500, timeoutMs),
    "detección face-api"
  );
  const desc = res?.descriptor;
  if (!desc || !desc.length) return null;
  return Array.from(desc);
}

export async function faceApiDescriptorFromBlob(blob, timeoutMs = 3500) {
  await ensureFaceApi();
  const img = await withTimeout(imgFromBlob(blob), 2000, "carga imagen (blob)");
  return descriptorFromHTMLImage(img, timeoutMs);
}

export async function faceApiDescriptorFromUrl(url, timeoutMs = 3500) {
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
  if (!sameOrigin) timeoutMs = Math.max(2500, Math.min(timeoutMs, 5000));
  const img = await withTimeout(imgFromUrl(url), 2500, "carga imagen (url)");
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

export async function loadModelsV2(options = {}) {
  return ensureFaceApi(options);
}
