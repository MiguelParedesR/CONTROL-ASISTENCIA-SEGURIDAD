// /js/face-rec-v2.js
// Fallback de reconocimiento facial "serio" usando face-api.js (TFJS).
// - Carga scripts (tfjs + face-api) si no existen.
// - Carga modelos desde /libs/faceapi/models (LOCAL, sin CORS).
// - Expone: ensureFaceApi, faceApiDescriptorFromBlob, faceApiDescriptorFromUrl, faceApiDistance.

let _loading = null;
let _modelsReady = false;

const TFJS_URL = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@3.21.0/dist/tf.min.js";
const FACEAPI_URL = "https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/dist/face-api.min.js";

// Coloca aquí los modelos descargados (ver más abajo los nombres)
const MODEL_BASE = "/libs/faceapi/models";

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[data-src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.defer = true;
    s.dataset.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`No se pudo cargar: ${src}`));
    document.head.appendChild(s);
  });
}

export async function ensureFaceApi() {
  if (_loading) return _loading;
  _loading = (async () => {
    // 1) Scripts
    if (!("tf" in window)) await loadScriptOnce(TFJS_URL);
    if (!("faceapi" in window)) await loadScriptOnce(FACEAPI_URL);

    // 2) Modelos
    if (!_modelsReady) {
      const fa = window.faceapi;
      // Modelos: detector + landmarks + reconocedor
      await fa.nets.ssdMobilenetv1.loadFromUri(MODEL_BASE);
      await fa.nets.faceLandmark68Net.loadFromUri(MODEL_BASE);
      await fa.nets.faceRecognitionNet.loadFromUri(MODEL_BASE);
      _modelsReady = true;
    }
    return true;
  })();
  return _loading;
}

function imgFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("No se pudo cargar la imagen.")); };
    img.src = url;
  });
}

function imgFromUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("No se pudo cargar la imagen (URL)."));
    img.src = url;
  });
}

export async function faceApiDescriptorFromBlob(blob) {
  await ensureFaceApi();
  const fa = window.faceapi;
  const img = await imgFromBlob(blob);
  const det = await fa.detectSingleFace(img).withFaceLandmarks().withFaceDescriptor();
  return det?.descriptor ? Array.from(det.descriptor) : null;
}

export async function faceApiDescriptorFromUrl(url) {
  await ensureFaceApi();
  const fa = window.faceapi;
  const img = await imgFromUrl(url);
  const det = await fa.detectSingleFace(img).withFaceLandmarks().withFaceDescriptor();
  return det?.descriptor ? Array.from(det.descriptor) : null;
}

export function faceApiDistance(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}
