import { supabase } from "../config.js";
import {
  loadModelsV1,
  descriptorFromBlobV1,
  euclideanDistanceV1,
  cosineSimilarityV1,
  averageVectorsV1,
} from "./face-rec-v1.js";
import {
  loadModelsV2,
  faceApiDescriptorFromBlob,
  faceApiDescriptorFromUrl,
  faceApiDistance,
} from "./face-rec-v2.js";
import {
  loadModelsV3,
  onnxDescriptorFromBlob,
  onnxDescriptorFromUrl,
  onnxCosine as onnxCosineSim,
} from "./face-rec-v3-onnx.js";

const V3_COS_MIN = 0.62;
const V1_L2_DEFAULT = 0.28;
const V1_COS_MIN = 0.92;
const V2_L2_MAX = 0.58;

const CAPTURE_MAX_MS = 48000;
const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const PER_FRAME_V3_MS = IS_MOBILE ? 1400 : 900;
const PER_FRAME_V2_MS = IS_MOBILE ? 1500 : 1000;
const AUTOCAPTURE_STABLE_HITS = IS_MOBILE ? 3 : 4;
const AUTOCAPTURE_TICK_MS = 700;
const FACE_VALIDATION_MAX_MS = 5000;
const WELCOME_DELAY_MS = 1800;

const usuarioCache = new Map();
const referenceDescriptorCache = new Map();
const descriptorFieldMap = {
  v1: "face_descriptor",
  v2: "face_descriptor_v2",
  v3: "face_descriptor_v3",
};
const SESSION_USER_FIELDS = Object.freeze(["id", "dni", "nombre", "foto_url"]);
let modelsLoadingPromise = null;

const state = {
  modelsReady: false,
  hasFacialEngines: false,
  rostroValidado: false,
  rostroFallido: false,
  usuario: null,
  pinModalOpen: false,
  pinCheckInFlight: false,
  redirecting: false,
  credentialMode: "dni",
  cachedDni: "",
  faceButtonState: "disabled",
};
const credentialInputState = {
  lastDni: "",
  lastPin: "",
};
let credentialInputBaseReady = false;

function ensureCredentialInputBaseAttrs() {
  if (credentialInputBaseReady || !dom.credentialInput) return;
  dom.credentialInput.setAttribute("autocorrect", "off");
  dom.credentialInput.setAttribute("autocapitalize", "off");
  dom.credentialInput.setAttribute("spellcheck", "false");
  dom.credentialInput.spellcheck = false;
  credentialInputBaseReady = true;
}

const dom = {
  credentialInput: null,
  faceButton: null,
  credentialBlock: null,
  status: null,
  modelStatus: null,
  backButton: null,
};

const STATUS_CLASSES = ["status-success", "status-error", "status-warn"];
const statusState = { message: "", tone: "", loading: false };
const LONG_CACHE_CONTROL = "public, max-age=31536000, immutable";
const MODEL_CACHE_TARGETS = Object.freeze([
  { url: "/libs/onnx/models/ultraface-320.onnx", preferCompressed: false, type: "binary" },
  { url: "/libs/onnx/models/face_recognition_sface_2021dec.onnx", preferCompressed: false, type: "binary" },
  { url: "/libs/faceapi/models/tiny_face_detector_model-shard1", preferCompressed: false, type: "binary" },
  { url: "/libs/faceapi/models/face_landmark_68_model-shard1", preferCompressed: false, type: "binary" },
  { url: "/libs/faceapi/models/face_recognition_model-shard1", preferCompressed: false, type: "binary" },
  { url: "/libs/faceapi/models/face_recognition_model-shard2", preferCompressed: false, type: "binary" },
  { url: "/libs/faceapi/models/tiny_face_detector_model-weights_manifest.json", type: "json" },
  { url: "/libs/faceapi/models/face_landmark_68_model-weights_manifest.json", type: "json" },
  { url: "/libs/faceapi/models/face_recognition_model-weights_manifest.json", type: "json" },
  { url: "/assets/models/face_landmarker.task", preferCompressed: false, type: "binary" },
  { url: "/libs/mediapipe/wasm/vision_wasm_internal.wasm", preferCompressed: false, type: "binary" },
]);
const MAX_REFERENCE_CACHE = 160;
const MAX_USUARIO_CACHE = 80;
const modelAssetCache = new Map();
let modelAssetWarmupPromise = null;
let modelAssetPrefetched = false;
let modelFetchHookInstalled = false;

if (typeof WebAssembly !== "undefined" && typeof WebAssembly.instantiateStreaming === "function") {
  const originalInstantiateStreaming = WebAssembly.instantiateStreaming.bind(WebAssembly);
  WebAssembly.instantiateStreaming = async function patchedInstantiateStreaming(source, importObject) {
    const response = await Promise.resolve(source);
    const contentType = response?.headers?.get("Content-Type") || "";
    if (contentType.toLowerCase().includes("application/wasm")) {
      return originalInstantiateStreaming(response, importObject);
    }
    const buffer = await response.arrayBuffer();
    return WebAssembly.instantiate(buffer, importObject);
  };
}

function boundedMapSet(map, key, value, limit) {
  if (!map || typeof map.set !== "function") return;
  if (limit && limit > 0 && !map.has(key)) {
    while (map.size >= limit) {
      const oldestKey = map.keys().next().value;
      if (typeof oldestKey === "undefined") break;
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

function absoluteAssetUrl(url) {
  if (!url) return null;
  try {
    const base =
      (typeof window !== "undefined" && window.location && window.location.href) ||
      (typeof location !== "undefined" && location.href) ||
      "/";
    return new URL(url, base).href;
  } catch (_) {
    return null;
  }
}

function shouldCacheModelUrl(url) {
  if (!url) return false;
  const normalized = absoluteAssetUrl(url);
  if (!normalized) return false;
  return MODEL_CACHE_TARGETS.some((asset) => absoluteAssetUrl(asset.url) === normalized);
}

function installModelFetchCache() {
  if (modelFetchHookInstalled) return;
  if (typeof window === "undefined" || typeof window.fetch !== "function") return;
  const originalFetch = window.fetch.bind(window);
  modelFetchHookInstalled = true;
  window.fetch = async (resource, init) => {
    const requestUrl = typeof resource === "string" ? resource : resource?.url;
    const normalized = absoluteAssetUrl(requestUrl);
    if (normalized && modelAssetCache.has(normalized)) {
      const cached = modelAssetCache.get(normalized);
      if (cached) return cached.clone();
    }
    const response = await originalFetch(resource, init);
    if (normalized && response?.ok && shouldCacheModelUrl(normalized)) {
      modelAssetCache.set(normalized, response.clone());
    }
    return response;
  };
}

async function fetchCompressedAsset(asset) {
  if (!asset?.preferCompressed || typeof DecompressionStream !== "function") return null;
  const compressedUrl = asset.url.endsWith(".br") ? asset.url : `${asset.url}.br`;
  try {
    const response = await fetch(compressedUrl, { cache: "force-cache" });
    if (!response.ok || !response.body) return null;
    const decompressed = response.body.pipeThrough(new DecompressionStream("br"));
    const buffer = await new Response(decompressed).arrayBuffer();
    return new Response(buffer, {
      headers: {
        "content-type": asset.type === "json" ? "application/json" : "application/octet-stream",
        "cache-control": LONG_CACHE_CONTROL,
        "x-cache-source": "compressed",
      },
    });
  } catch (error) {
    console.warn("Activo comprimido no disponible:", compressedUrl, error?.message || error);
    return null;
  }
}

async function fetchPlainAsset(asset) {
  try {
    const response = await fetch(asset.url, { cache: "force-cache" });
    if (!response.ok) return null;
    const buffer = await response.arrayBuffer();
    return new Response(buffer, {
      headers: {
        "content-type": asset.type === "json" ? "application/json" : "application/octet-stream",
        "cache-control": LONG_CACHE_CONTROL,
        "x-cache-source": "plain",
      },
    });
  } catch (error) {
    console.warn("No se pudo precargar activo:", asset?.url, error?.message || error);
    return null;
  }
}

async function fetchAndStoreAsset(asset) {
  const normalized = absoluteAssetUrl(asset.url);
  if (!normalized || modelAssetCache.has(normalized)) return null;
  const response = (await fetchCompressedAsset(asset)) || (await fetchPlainAsset(asset));
  if (response) {
    modelAssetCache.set(normalized, response.clone());
  }
  return response;
}

function prefetchModelAssets() {
  if (modelAssetPrefetched) return Promise.resolve();
  if (modelAssetWarmupPromise) return modelAssetWarmupPromise;
  if (typeof fetch !== "function") return Promise.resolve();
  installModelFetchCache();
  modelAssetWarmupPromise = Promise.allSettled(MODEL_CACHE_TARGETS.map(fetchAndStoreAsset))
    .catch(() => {})
    .finally(() => {
      modelAssetPrefetched = true;
      modelAssetWarmupPromise = null;
    });
  return modelAssetWarmupPromise;
}

// ⚡ OPTIMIZACIÓN: Gestor centralizado para precarga y reutilización de modelos
const modelManager = (() => {
  let ensurePromise = null;
  let ready = false;
  let hasEngines = false;

  return {
    ensure: () => {
      if (ready && !ensurePromise) {
        return Promise.resolve(hasEngines);
      }
      if (ensurePromise) return ensurePromise;
      installModelFetchCache();
      prefetchModelAssets();

      const timed = (label, loader) => {
        const key = `login-agente:${label}`;
        console.time?.(key);
        return loader()
          .catch((error) => {
            throw error;
          })
          .finally(() => {
            console.timeEnd?.(key);
          });
      };

      ensurePromise = Promise.allSettled([
        timed("model-v1", () => loadModelsV1()),
        timed("model-v3", () => loadModelsV3({ loadTimeoutMs: 3000 })),
        timed("model-v2", () => loadModelsV2({ timeoutMs: 2500, baseUrl: "/libs/faceapi/models" })),
      ])
        .then((results) => {
          hasEngines = results.some((r) => r.status === "fulfilled");
          return hasEngines;
        })
        .catch((error) => {
          console.error("Error cargando modelos:", error);
          hasEngines = false;
          return false;
        })
        .finally(() => {
          ready = true;
          ensurePromise = null;
        });

      return ensurePromise;
    },
    isReady: () => ready,
    hasEngines: () => hasEngines,
  };
})();

// ⚡ OPTIMIZACIÓN: Sesión de cámara reutilizable y poda perezosa
const cameraSession = {
  stream: null,
  trackSettings: null,
  reuseCounter: 0,
  cleanupTimer: null,
};
const CAMERA_IDLE_TIMEOUT = 15_000;

function stopMediaStream(stream) {
  if (!stream) return;
  const tracks = typeof stream.getTracks === "function" ? stream.getTracks() : [];
  tracks.forEach((track) => {
    try {
      track.stop();
    } catch (_) {}
  });
}

// ⚡ OPTIMIZACIÓN: Supervisión ligera de memoria
let lastMemoryTrim = 0;
const MEMORY_TRIM_INTERVAL = 60_000;

document.addEventListener("DOMContentLoaded", init);

function init() {
  dom.credentialInput = document.getElementById("dni");
  dom.faceButton = document.getElementById("btnFaceValidate");
  dom.credentialBlock = document.getElementById("credentialBlock");
  dom.status = document.getElementById("statusMessage");
  dom.modelStatus = document.getElementById("modelStatus");
  dom.backButton = document.getElementById("backButton");

  showStatus("Ingrese su DNI y valide su rostro.", "info");
  setCredentialMode("dni", { clear: true });
  setFaceButtonState("disabled");

  dom.backButton?.addEventListener("click", () => {
    window.location.href = "login.html";
  });

  dom.credentialInput?.addEventListener("input", handleCredentialInput);
  dom.faceButton?.addEventListener("click", handleFaceButtonClick);

  preloadModels();
}

function showStatus(message = "", tone = "info", options = {}) {
  if (!dom.status) return;
  const loading = Boolean(options.loading);
  if (statusState.message === message && statusState.tone === tone && statusState.loading === loading) {
    return;
  }
  statusState.message = message;
  statusState.tone = tone;
  statusState.loading = loading;
  dom.status.textContent = message;
  dom.status.classList.remove(...STATUS_CLASSES);
  dom.status.classList.toggle("is-loading", loading);
  if (!message) return;
  if (tone === "success") dom.status.classList.add("status-success");
  else if (tone === "error") dom.status.classList.add("status-error");
  else if (tone === "warn") dom.status.classList.add("status-warn");
}

function setModelStatus(message) {
  if (dom.modelStatus) {
    dom.modelStatus.textContent = message;
  }
}

function setFaceButtonState(nextState) {
  if (!dom.faceButton) return;
  state.faceButtonState = nextState;
  dom.faceButton.classList.remove("is-ready", "is-processing", "is-error", "is-disabled");
  switch (nextState) {
    case "ready":
      dom.faceButton.disabled = false;
      dom.faceButton.classList.add("is-ready");
      break;
    case "processing":
      dom.faceButton.disabled = true;
      dom.faceButton.classList.add("is-processing");
      break;
    case "error":
      dom.faceButton.disabled = false;
      dom.faceButton.classList.add("is-error");
      break;
    default:
      dom.faceButton.disabled = true;
      dom.faceButton.classList.add("is-disabled");
      break;
  }
}

// ⚡ OPTIMIZACIÓN: Programa la liberación diferida de la cámara para reducir el coste de getUserMedia
function scheduleCameraCleanup() {
  if (cameraSession.cleanupTimer) {
    clearTimeout(cameraSession.cleanupTimer);
    cameraSession.cleanupTimer = null;
  }
  cameraSession.cleanupTimer = setTimeout(() => {
    stopMediaStream(cameraSession.stream);
    cameraSession.stream = null;
    cameraSession.trackSettings = null;
    cameraSession.reuseCounter = 0;
    cameraSession.cleanupTimer = null;
  }, CAMERA_IDLE_TIMEOUT);
}

// ⚡ OPTIMIZACIÓN: Solicita podas ligeras de memoria en sesiones prolongadas
function scheduleMemoryTrim() {
  const now = Date.now();
  if (now - lastMemoryTrim < MEMORY_TRIM_INTERVAL) return;
  lastMemoryTrim = now;
  try {
    if (typeof gc === "function") gc();
  } catch (_) {}
  try {
    if (typeof navigator?.gpu?.requestAdapter === "function") {
      navigator.gpu.requestAdapter?.().catch(() => {});
    }
  } catch (_) {}
}

function setCredentialMode(nextMode, { restore = false, clear = false } = {}) {
  if (!dom.credentialInput) return;
  const mode = nextMode === "pin" ? "pin" : "dni";
  if (mode === state.credentialMode && !restore && !clear) return;
  ensureCredentialInputBaseAttrs();

  const input = dom.credentialInput;
  if (mode === "pin") {
    state.cachedDni = input.value || state.cachedDni || "";
    if (input.type !== "password") input.type = "password";
    if (input.placeholder !== "Ingrese su PIN") input.placeholder = "Ingrese su PIN";
    if (input.maxLength !== 4) input.maxLength = 4;
    if (input.name !== "pin") input.name = "pin";
    input.setAttribute("inputmode", "numeric");
    input.setAttribute("autocomplete", "new-password");
    input.dataset.mode = "pin";
    if (dom.credentialBlock && !dom.credentialBlock.classList.contains("is-pin")) {
      dom.credentialBlock.classList.add("is-pin");
    }
    if (!restore) {
      input.value = "";
      credentialInputState.lastPin = "";
    }
    state.credentialMode = "pin";
  } else {
    if (input.type !== "text") input.type = "text";
    if (input.placeholder !== "Ingrese su DNI") input.placeholder = "Ingrese su DNI";
    if (input.maxLength !== 8) input.maxLength = 8;
    if (input.name !== "dni") input.name = "dni";
    input.setAttribute("inputmode", "numeric");
    input.setAttribute("autocomplete", "off");
    input.dataset.mode = "dni";
    dom.credentialBlock?.classList.remove("is-pin");
    credentialInputState.lastPin = "";
    if (restore) {
      input.value = state.cachedDni || "";
    } else if (clear) {
      input.value = "";
      state.cachedDni = "";
    }
    credentialInputState.lastDni = input.value.replace(/\D/g, "").slice(0, 8);
    state.credentialMode = "dni";
  }
  handleCredentialInput(null, { silent: true, skipValidation: true, force: true });
}

function focusCredential() {
  if (!dom.credentialInput) return;
  if (typeof document !== "undefined" && document.activeElement === dom.credentialInput) {
    return;
  }
  requestAnimationFrame(() => dom.credentialInput?.focus());
}

function raceTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve("__TIMEOUT__"), ms)),
  ]);
}

function parseVec(value) {
  if (!value) return null;
  if (Array.isArray(value)) return value.map(Number);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map(Number);
    } catch (_) {
      const trimmed = value.trim();
      if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
        const inner = trimmed.slice(1, -1);
        if (!inner) return [];
        return inner.split(",").map((part) => Number(part));
      }
    }
  }
  if (
    typeof value === "object" &&
    value !== null &&
    typeof value.length === "number"
  ) {
    return Array.from(value).map(Number);
  }
  return null;
}

function normalizeDescriptorVector(input) {
  if (!input && input !== 0) return null;
  if (Array.isArray(input)) {
    const normalized = input.map((value) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    });
    return normalized.length ? normalized : null;
  }
  if (
    typeof ArrayBuffer !== "undefined" &&
    typeof ArrayBuffer.isView === "function" &&
    ArrayBuffer.isView(input) &&
    !(input instanceof DataView)
  ) {
    const normalized = Array.from(input, (value) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    });
    return normalized.length ? normalized : null;
  }
  const parsed = parseVec(input);
  return Array.isArray(parsed) && parsed.length ? parsed : null;
}

function setDescriptorCacheValue(cacheKey, vec) {
  const normalized = normalizeDescriptorVector(vec);
  if (!normalized) return null;
  boundedMapSet(referenceDescriptorCache, cacheKey, normalized, MAX_REFERENCE_CACHE);
  return normalized;
}

function descriptorsAreEqual(a, b, tolerance = 1e-4) {
  const left = normalizeDescriptorVector(a);
  const right = normalizeDescriptorVector(b);
  if (!left || !right || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (Math.abs(left[i] - right[i]) > tolerance) return false;
  }
  return true;
}

function cacheUsuarioEntry(dni, usuario) {
  if (!dni) return;
  boundedMapSet(usuarioCache, dni, usuario, MAX_USUARIO_CACHE);
}

function serializeSessionUsuario(usuario) {
  if (!usuario) return null;
  return SESSION_USER_FIELDS.reduce((acc, field) => {
    if (Object.prototype.hasOwnProperty.call(usuario, field)) {
      acc[field] = usuario[field];
    }
    return acc;
  }, {});
}

function persistSessionUsuario(usuario) {
  if (typeof localStorage === "undefined") return;
  const payload = serializeSessionUsuario(usuario);
  if (!payload) return;
  try {
    localStorage.setItem("agente", JSON.stringify(payload));
  } catch (error) {
    console.warn("No se pudo guardar agente en localStorage:", error);
  }
}

async function updateFaceDescriptorV3(userId, vec, currentVec = null) {
  if (!userId) return;
  const normalized = normalizeDescriptorVector(vec);
  if (!normalized?.length) return;
  if (descriptorsAreEqual(normalized, currentVec)) return;
  try {
    await supabase.from("usuarios").update({ face_descriptor_v3: normalized }).eq("id", userId);
  } catch (error) {
    console.warn("No se pudo guardar face_descriptor_v3:", error?.message || error);
  }
}

async function updateFaceDescriptorV2(userId, vec, currentVec = null) {
  if (!userId) return;
  const normalized = normalizeDescriptorVector(vec);
  if (!normalized?.length) return;
  if (descriptorsAreEqual(normalized, currentVec)) return;
  try {
    await supabase.from("usuarios").update({ face_descriptor_v2: normalized }).eq("id", userId);
  } catch (error) {
    console.warn("No se pudo guardar face_descriptor_v2:", error?.message || error);
  }
}

async function fetchUsuario(dni) {
  if (usuarioCache.has(dni)) return usuarioCache.get(dni);
  try {
    const { data, error } = await supabase
      .from("usuarios")
      .select(
        "id, dni, nombre, foto_url, face_descriptor, face_threshold, face_descriptor_v3, face_descriptor_v2"
      )
      .eq("dni", dni)
      .maybeSingle();
    if (error) throw error;
    cacheUsuarioEntry(dni, data ?? null);
    return data ?? null;
  } catch (err) {
    const wrapped = new Error("SUPABASE_ERROR");
    wrapped.cause = err;
    throw wrapped;
  }
}

function queueHydration(usuario, blobs, descriptors, { ensureV2 = false, ensureV3 = false } = {}) {
  (async () => {
    try {
      let storedV3 = getStoredDescriptor(usuario, "v3");
      let storedV2 = getStoredDescriptor(usuario, "v2");
      const applyDescriptor = (slot, vec, normalizedValue = null) =>
        applyDescriptorToUsuario(usuario, slot, normalizedValue || vec);

      if (ensureV3 && !storedV3) {
        const v3 = descriptors ? await resolveDescriptor(descriptors, "v3") : await loginV3FromBlobs(blobs);
        const normalizedV3 = normalizeDescriptorVector(v3);
        if (normalizedV3) {
          await updateFaceDescriptorV3(usuario.id, normalizedV3, storedV3);
          storedV3 = applyDescriptor("v3", v3, normalizedV3);
        } else if (usuario.foto_url) {
          const refV3 = await getDescriptorFromUrlCached(usuario.foto_url, "v3", (url) =>
            onnxDescriptorFromUrl(url, 1400)
          );
          if (refV3) {
            await updateFaceDescriptorV3(usuario.id, refV3, storedV3);
            storedV3 = applyDescriptor("v3", refV3, refV3);
          }
        }
      }
      if (ensureV2 && !storedV2) {
        const v2 = descriptors ? await resolveDescriptor(descriptors, "v2") : await loginV2FromBlobs(blobs);
        const normalizedV2 = normalizeDescriptorVector(v2);
        if (normalizedV2) {
          await updateFaceDescriptorV2(usuario.id, normalizedV2, storedV2);
          storedV2 = applyDescriptor("v2", v2, normalizedV2);
        } else if (usuario.foto_url) {
          const refV2 = await getDescriptorFromUrlCached(usuario.foto_url, "v2", (url) =>
            faceApiDescriptorFromUrl(url, 1400)
          );
          if (refV2) {
            await updateFaceDescriptorV2(usuario.id, refV2, storedV2);
            storedV2 = applyDescriptor("v2", refV2, refV2);
          }
        }
      }
    } catch (error) {
      console.warn("Hidratación de descriptores falló:", error?.message || error);
    }
  })();
}
async function runDescriptorPipeline(blobs, { loader, resolver, perFrameMs }) {
  if (!Array.isArray(blobs) || !blobs.length) return null;
  if (typeof loader === "function") {
    await loader().catch(() => null);
  }
  const settled = await Promise.allSettled(blobs.map((blob) => resolver(blob, perFrameMs)));
  const vecs = settled
    .filter((item) => item.status === "fulfilled")
    .map((item) => normalizeDescriptorVector(item.value))
    .filter((value) => Array.isArray(value));
  if (!vecs.length) return null;
  return vecs.length === 1 ? vecs[0] : averageVectorsV1(vecs);
}

const loginV3FromBlobs = (blobs) =>
  runDescriptorPipeline(blobs, {
    loader: () => loadModelsV3({ loadTimeoutMs: 3000 }),
    resolver: (blob, perFrameMs) => onnxDescriptorFromBlob(blob, perFrameMs || PER_FRAME_V3_MS),
    perFrameMs: PER_FRAME_V3_MS,
  });

const loginV2FromBlobs = (blobs) =>
  runDescriptorPipeline(blobs, {
    loader: () => loadModelsV2({ timeoutMs: 2500, baseUrl: "/libs/faceapi/models" }),
    resolver: (blob, perFrameMs) => faceApiDescriptorFromBlob(blob, perFrameMs || PER_FRAME_V2_MS),
    perFrameMs: PER_FRAME_V2_MS,
  });

const loginV1FromBlobs = (blobs) =>
  runDescriptorPipeline(blobs, {
    loader: () => loadModelsV1(),
    resolver: (blob) => descriptorFromBlobV1(blob),
    perFrameMs: undefined,
  });

function getDescriptorCacheKey(usuario, slot) {
  const id = usuario?.id ?? usuario?.dni ?? "unknown";
  return `${id}:${slot}`;
}

function applyDescriptorToUsuario(usuario, slot, vec) {
  const normalized = normalizeDescriptorVector(vec);
  if (!normalized) return null;
  const cacheKey = getDescriptorCacheKey(usuario, slot);
  setDescriptorCacheValue(cacheKey, normalized);
  const field = descriptorFieldMap[slot];
  if (field && usuario) {
    usuario[field] = normalized;
  }
  return normalized;
}

function getStoredDescriptor(usuario, slot) {
  const field = descriptorFieldMap[slot];
  if (!field) return null;
  const cacheKey = getDescriptorCacheKey(usuario, slot);
  if (referenceDescriptorCache.has(cacheKey)) {
    return referenceDescriptorCache.get(cacheKey);
  }
  const normalized = normalizeDescriptorVector(usuario?.[field]);
  if (normalized) {
    setDescriptorCacheValue(cacheKey, normalized);
    if (usuario) {
      usuario[field] = normalized;
    }
    return normalized;
  }
  return null;
}

async function getDescriptorFromUrlCached(url, slot, loader) {
  if (!url) return null;
  const cacheKey = `url:${slot}:${url}`;
  if (referenceDescriptorCache.has(cacheKey)) {
    return referenceDescriptorCache.get(cacheKey);
  }
  const descriptor = await loader(url);
  return setDescriptorCacheValue(cacheKey, descriptor);
}

function createDescriptorTasks(blobs) {
  return {
    v3: loginV3FromBlobs(blobs),
    v2: loginV2FromBlobs(blobs),
    v1: loginV1FromBlobs(blobs),
  };
}

async function resolveDescriptor(descriptors, slot) {
  if (!descriptors || !descriptors[slot]) return null;
  try {
    return await descriptors[slot];
  } catch (error) {
    console.warn(`[FACE] Descriptor ${slot} falló:`, error?.message || error);
    return null;
  }
}

function runStrategy(label, fn) {
  return (async () => {
    const started = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    const result = await fn();
    const finished = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    const duration = ((finished - started) / 1000).toFixed(2);
    if (result?.ok) {
      console.info(`[FACE] ${label} OK en ${duration}s`);
      return { ...result, via: label };
    }
    if (result?.timeout) {
      console.warn(`[FACE] ${label} agotó tiempo en ${duration}s`);
      throw { timeout: true, via: label };
    }
    console.info(`[FACE] ${label} sin coincidencia (${duration}s)`);
    throw { ok: false, via: label };
  })();
}

function firstResolved(promises) {
  return new Promise((resolve, reject) => {
    if (!promises?.length) {
      reject(typeof AggregateError === "function" ? new AggregateError([], "All promises were rejected") : []);
      return;
    }
    const errors = [];
    let pending = promises.length;
    promises.forEach((p, index) => {
      Promise.resolve(p)
        .then((value) => {
          resolve(value);
        })
        .catch((error) => {
          errors[index] = error;
          pending -= 1;
          if (pending === 0) {
            if (typeof AggregateError === "function") {
              reject(new AggregateError(errors, "All promises were rejected"));
            } else {
              reject(errors);
            }
          }
        });
    });
  });
}

async function runFaceValidation(usuario, descriptors, blobs) {
  const timerLabel = "Validación facial total";
  if (typeof console !== "undefined" && typeof console.time === "function") {
    console.time(timerLabel);
  }
  try {
    const strategies = [
      runStrategy("V3 directo", () => verifyWithV3(usuario, descriptors, blobs)),
      runStrategy("V1 directo", () => verifyWithV1(usuario, descriptors, blobs)),
      runStrategy("Avanzado V3/V2", () => verifyWithAdvanced(usuario, descriptors, blobs)),
    ];
    const raced = raceTimeout(firstResolved(strategies), FACE_VALIDATION_MAX_MS);
    const outcome = await raced;
    if (outcome === "__TIMEOUT__") {
      console.warn("[FACE] Validación facial superó el tiempo máximo configurado.");
      return { timeout: true };
    }
    if (outcome?.via) {
      console.info(`[FACE] Validación resuelta por ${outcome.via}`);
    }
    return outcome;
  } catch (error) {
    if (error === "__TIMEOUT__") {
      return { timeout: true };
    }
    if (error instanceof AggregateError || Array.isArray(error)) {
      const entries = Array.isArray(error) ? error : error.errors;
      const hasTimeout = entries?.some((entry) => entry?.timeout);
      if (hasTimeout) return { timeout: true };
    }
    return { ok: false };
  } finally {
    if (typeof console !== "undefined" && typeof console.timeEnd === "function") {
      console.timeEnd(timerLabel);
    }
  }
}

async function verifyWithV3(usuario, descriptors, blobs) {
  const loginVec = await resolveDescriptor(descriptors, "v3");
  if (!Array.isArray(loginVec)) return { ok: false };

  let stored = getStoredDescriptor(usuario, "v3");
  if (Array.isArray(stored) && stored.length === loginVec.length) {
    const similarity = onnxCosineSim(loginVec, stored);
    if (similarity >= V3_COS_MIN) {
      queueHydration(usuario, blobs, descriptors, { ensureV2: !getStoredDescriptor(usuario, "v2") });
      return { ok: true, message: `Rostro validado (V3 · sim ${similarity.toFixed(3)})` };
    }
  }

  if (usuario.foto_url) {
    try {
      const ref = await getDescriptorFromUrlCached(usuario.foto_url, "v3", (url) =>
        onnxDescriptorFromUrl(url, 1400)
      );
      if (Array.isArray(ref) && ref.length === loginVec.length) {
        const similarity = onnxCosineSim(loginVec, ref);
        if (similarity >= V3_COS_MIN) {
          await updateFaceDescriptorV3(usuario.id, ref, stored);
          stored = applyDescriptorToUsuario(usuario, "v3", ref) || stored;
          queueHydration(usuario, blobs, descriptors, { ensureV2: !getStoredDescriptor(usuario, "v2") });
          return { ok: true, message: `Rostro validado (V3 desde foto)` };
        }
      }
    } catch (error) {
      console.warn("Descriptor V3 desde foto falló:", error?.message || error);
    }
  }

  return { ok: false };
}

async function verifyWithV1(usuario, descriptors, blobs) {
  if (!usuario.face_descriptor) return { ok: false };
  const loginVec = await resolveDescriptor(descriptors, "v1");
  if (!Array.isArray(loginVec)) return { ok: false };

  const stored = getStoredDescriptor(usuario, "v1");
  if (!Array.isArray(stored) || stored.length !== loginVec.length) return { ok: false };

  const distance = euclideanDistanceV1(loginVec, stored);
  const cosine = cosineSimilarityV1(loginVec, stored);
  const threshold = Number.isFinite(usuario.face_threshold) ? Number(usuario.face_threshold) : V1_L2_DEFAULT;

  if (distance < threshold && cosine >= V1_COS_MIN) {
    queueHydration(usuario, blobs, descriptors, {
      ensureV2: !getStoredDescriptor(usuario, "v2"),
      ensureV3: !getStoredDescriptor(usuario, "v3"),
    });
    return {
      ok: true,
      message: `Rostro validado (V1 · L2 ${distance.toFixed(3)} · cos ${cosine.toFixed(3)})`,
    };
  }

  return { ok: false };
}

async function verifyWithAdvanced(usuario, descriptors, blobs) {
  const [descV3, descV2] = await Promise.all([
    resolveDescriptor(descriptors, "v3"),
    resolveDescriptor(descriptors, "v2"),
  ]);
  let storedV3 = getStoredDescriptor(usuario, "v3");
  let storedV2 = getStoredDescriptor(usuario, "v2");

  if (Array.isArray(descV3) && Array.isArray(storedV3) && storedV3.length === descV3.length) {
    const similarity = onnxCosineSim(descV3, storedV3);
    if (similarity >= V3_COS_MIN) {
      queueHydration(usuario, blobs, descriptors, { ensureV2: !Array.isArray(storedV2) });
      return { ok: true, message: "Rostro validado (V3)" };
    }
  }

  if (Array.isArray(descV2) && Array.isArray(storedV2) && storedV2.length === descV2.length) {
    const distance = faceApiDistance(descV2, storedV2);
    if (distance < V2_L2_MAX) {
      queueHydration(usuario, blobs, descriptors, { ensureV3: !Array.isArray(storedV3) });
      return { ok: true, message: "Rostro validado (V2)" };
    }
  }

  if (usuario.foto_url) {
    if (!Array.isArray(storedV3) && Array.isArray(descV3)) {
      try {
        const refV3 = await getDescriptorFromUrlCached(usuario.foto_url, "v3", (url) =>
          onnxDescriptorFromUrl(url, 1400)
        );
        if (Array.isArray(refV3) && refV3.length === descV3.length) {
          const similarity = onnxCosineSim(descV3, refV3);
          if (similarity >= V3_COS_MIN) {
            await updateFaceDescriptorV3(usuario.id, refV3, storedV3);
            storedV3 = applyDescriptorToUsuario(usuario, "v3", refV3) || storedV3;
            queueHydration(usuario, blobs, descriptors, { ensureV2: !Array.isArray(storedV2) });
            return { ok: true, message: "Rostro validado (V3 desde foto)" };
          }
        }
      } catch (error) {
        console.warn("V3 foto_url en verificación avanzada falló:", error?.message || error);
      }
    }
    if (!Array.isArray(storedV2) && Array.isArray(descV2)) {
      try {
        const refV2 = await getDescriptorFromUrlCached(usuario.foto_url, "v2", (url) =>
          faceApiDescriptorFromUrl(url, 1400)
        );
        if (Array.isArray(refV2) && refV2.length === descV2.length) {
          const distance = faceApiDistance(descV2, refV2);
          if (distance < V2_L2_MAX) {
            await updateFaceDescriptorV2(usuario.id, refV2, storedV2);
            storedV2 = applyDescriptorToUsuario(usuario, "v2", refV2) || storedV2;
            queueHydration(usuario, blobs, descriptors, { ensureV3: !Array.isArray(storedV3) });
            return { ok: true, message: "Rostro validado (V2 desde foto)" };
          }
        }
      } catch (error) {
        console.warn("V2 foto_url en verificación avanzada falló:", error?.message || error);
      }
    }
  }

  return { ok: false };
}
function handleCredentialInput(event, options = {}) {
  if (!dom.credentialInput) return;
  const target = event?.target || dom.credentialInput;
  const force = Boolean(options.force);
  if (state.credentialMode === "pin") {
    const cleaned = target.value.replace(/\D/g, "").slice(0, 4);
    if (target.value !== cleaned) target.value = cleaned;
    if (!force && cleaned === credentialInputState.lastPin) {
      if (!options.skipValidation && cleaned.length === 4) {
        handlePinValidation();
      }
      return;
    }
    credentialInputState.lastPin = cleaned;
    if (!options.silent && !cleaned.length) {
      showStatus("Ingrese su PIN.", "info");
    }
    if (cleaned.length === 4 && !options.skipValidation) {
      handlePinValidation();
    }
    return;
  }

  const cleaned = target.value.replace(/\D/g, "").slice(0, 8);
  if (target.value !== cleaned) target.value = cleaned;
  state.cachedDni = cleaned;
  const valueChanged = cleaned !== credentialInputState.lastDni;
  if (!valueChanged && !force) return;
  credentialInputState.lastDni = cleaned;
  state.rostroValidado = false;
  state.rostroFallido = false;
  state.usuario = null;
  state.pinCheckInFlight = false;

  if (!options.silent) {
    if (!cleaned.length) {
      showStatus("Ingrese su DNI.", "info");
    } else if (cleaned.length < 8) {
      showStatus("DNI incompleto. Debe tener 8 dígitos.", "warn");
    } else {
      showStatus("Presione el ícono para validar su rostro.", "info");
    }
  }

  setFaceButtonState(cleaned.length === 8 ? "ready" : "disabled");
}

function handleFaceButtonClick() {
  if (!dom.faceButton || !dom.credentialInput) return;
  if (state.faceButtonState === "disabled" || state.faceButtonState === "processing") return;

  if (state.credentialMode === "pin" && state.faceButtonState === "error") {
    setCredentialMode("dni", { restore: true });
    handleCredentialInput(null, { silent: true, force: true });
    if (/^\d{8}$/.test(dom.credentialInput.value.trim())) {
      handleFaceValidation();
    } else {
      setFaceButtonState("disabled");
      showStatus("Ingrese su DNI.", "info");
      focusCredential();
    }
    return;
  }

  if (state.credentialMode === "dni") {
    if (/^\d{8}$/.test(dom.credentialInput.value.trim())) {
      handleFaceValidation();
    } else {
      showStatus("DNI inválido.", "error");
      setFaceButtonState("disabled");
      focusCredential();
    }
  }
}

async function handleFaceValidation() {
  if (!dom.credentialInput) return;

  if (state.credentialMode !== "dni") {
    setCredentialMode("dni", { restore: true });
  }

  const dni = dom.credentialInput.value.trim();
  if (!/^\d{8}$/.test(dni)) {
    showStatus("DNI inválido.", "error");
    setFaceButtonState("disabled");
    focusCredential();
    return;
  }

  setFaceButtonState("processing");

  try {
    const modelsPromise = ensureModelsReady();
    if (!state.modelsReady) {
      showStatus("⏳ Cargando reconocimiento facial...", "info", { loading: true });
    } else if (!state.hasFacialEngines) {
      showStatus("No se pudo cargar el motor facial. Puedes intentarlo o usar tu PIN.", "warn");
    } else {
      showStatus("Abriendo cámara...", "info");
    }

    const { blobs } = await openCameraModalLogin();
    if (!blobs?.length) {
      showStatus("La captura fue cancelada.", "warn");
      return;
    }

    showStatus("Procesando rostro...", "info", { loading: true });
    await processFaceLogin(dni, blobs, modelsPromise);
  } catch (error) {
    const code = error?.code || error?.message;
    if (code === "capture-cancelled") {
      showStatus("La captura fue cancelada.", "warn");
    } else if (code === "capture-timeout") {
      showStatus("No se obtuvo una captura a tiempo. Intenta nuevamente.", "warn");
    } else if (code === "camera-error") {
      showStatus("No se pudo acceder a la cámara. Revisa permisos e inténtalo otra vez.", "error");
    } else {
      console.error("Error en la cámara:", error);
      showStatus("Ocurrió un problema con la cámara. Vuelve a intentarlo.", "error");
    }
  } finally {
    if (state.credentialMode === "dni" && !state.redirecting) {
      const hasValidDni = /^\d{8}$/.test(dom.credentialInput.value.trim());
      setFaceButtonState(hasValidDni ? "ready" : "disabled");
    }
  }
}

async function processFaceLogin(dni, blobs, modelsPromise) {
  const usuarioPromise = fetchUsuario(dni);
  const modelsReady = await (modelsPromise ?? ensureModelsReady());

  let usuario;
  try {
    usuario = await usuarioPromise;
  } catch (error) {
    console.error("Error consultando Supabase:", error?.cause || error);
    showStatus("El servicio de autenticación no respondió. Intenta nuevamente.", "error");
    setCredentialMode("dni", { restore: true });
    const hasValidDni = /^\d{8}$/.test(dom.credentialInput.value.trim());
    setFaceButtonState(hasValidDni ? "ready" : "disabled");
    focusCredential();
    return;
  }

  if (!modelsReady) {
    state.rostroValidado = false;
    state.rostroFallido = true;
    setCredentialMode("pin");
    setFaceButtonState("error");
    showStatus("No se pudieron inicializar los modelos. Usa tu PIN o intenta nuevamente.", "warn");
    focusCredential();
    return;
  }

  if (!usuario) {
    state.usuario = null;
    state.rostroValidado = false;
    state.rostroFallido = true;
    setCredentialMode("pin");
    setFaceButtonState("error");
    showStatus("DNI no registrado. Puedes reintentar o usar tu PIN.", "error");
    focusCredential();
    return;
  }

  state.usuario = usuario;

  const descriptors = createDescriptorTasks(blobs);
  const validationOutcome = await runFaceValidation(usuario, descriptors, blobs);

  if (validationOutcome?.ok) {
    doAutoLoginAfterFace(usuario, validationOutcome.message);
    return;
  }

  state.rostroValidado = false;
  state.rostroFallido = true;
  setCredentialMode("pin");
  setFaceButtonState("error");
  if (validationOutcome?.timeout) {
    showStatus("⏳ Validación facial demorada, intente con PIN.", "warn");
  } else {
    showStatus("No pudimos validar tu rostro. Usa tu PIN o intenta nuevamente.", "error");
  }
  focusCredential();
  scheduleMemoryTrim();
}

async function handlePinValidation() {
  if (!dom.credentialInput) return;
  if (state.pinCheckInFlight || state.redirecting) return;

  const pin = dom.credentialInput.value.trim();
  const dni = (state.cachedDni || "").trim();

  if (!/^\d{8}$/.test(dni)) {
    showStatus("DNI inválido.", "error");
    setCredentialMode("dni", { restore: true });
    setFaceButtonState("disabled");
    focusCredential();
    return;
  }
  if (!/^\d{4}$/.test(pin)) {
    return;
  }
  if (!state.rostroFallido) {
    showStatus("El PIN solo se habilita cuando la validación facial falla.", "warn");
    return;
  }
  if (pin !== dni.slice(-4)) {
    showStatus("PIN incorrecto.", "error");
    showPinIncorrectModal();
    dom.credentialInput.value = "";
    credentialInputState.lastPin = "";
    focusCredential();
    return;
  }

  state.pinCheckInFlight = true;
  try {
    const usuario = state.usuario ?? (await fetchUsuario(dni));
  if (!usuario) {
    showStatus("DNI no registrado.", "error");
    dom.credentialInput.value = "";
    credentialInputState.lastPin = "";
    return;
  }
    state.usuario = usuario;
    doAutoLoginAfterPin(usuario);
  } catch (error) {
    console.error("Error al validar PIN:", error?.cause || error);
    showStatus("No pudimos validar el PIN. Intenta nuevamente.", "error");
  } finally {
    state.pinCheckInFlight = false;
  }
}

function ensureModelsReady() {
  if (state.modelsReady && !modelsLoadingPromise) {
    return Promise.resolve(state.hasFacialEngines);
  }
  if (modelsLoadingPromise) return modelsLoadingPromise;

  setModelStatus("Inicializando reconocimiento facial...");

  modelsLoadingPromise = modelManager
    .ensure()
    .then((ready) => {
      state.hasFacialEngines = ready;
      return ready;
    })
    .catch((error) => {
      console.error("Error cargando modelos:", error);
      state.hasFacialEngines = false;
      return false;
    })
    .finally(() => {
      state.modelsReady = modelManager.isReady();
      if (state.hasFacialEngines) {
        setModelStatus("Modelos listos. Puedes validar tu rostro.");
      } else {
        setModelStatus("No se pudieron cargar los modelos. Usa tu PIN o intenta nuevamente.");
      }
      modelsLoadingPromise = null;
    })
    .then(() => state.hasFacialEngines);

  return modelsLoadingPromise;
}

function preloadModels() {
  if (state.modelsReady || modelsLoadingPromise) {
    ensureModelsReady();
    return;
  }

  const trigger = () => {
    ensureModelsReady();
  };

  if ("requestIdleCallback" in window) {
    requestIdleCallback(trigger);
  } else {
    setTimeout(trigger, 0);
  }
}
function openCameraModalLogin() {
  return new Promise((resolve, reject) => {
    let root = document.getElementById("camera-modal-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "camera-modal-root";
      document.body.appendChild(root);
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    if (cameraSession.cleanupTimer) {
      clearTimeout(cameraSession.cleanupTimer);
      cameraSession.cleanupTimer = null;
    }

    root.innerHTML = `
      <div class="cam-backdrop">
        <div class="cam-dialog" role="dialog" aria-modal="true">
          <h3 style="margin:6px 0 2px">Validación facial</h3>
          <p class="cam-hint">Coloca tu rostro centrado dentro del círculo</p>
          <div class="face-guide"></div>
          <div id="countdownBubble">3</div>
          <div style="position:relative">
            <video id="camVideoLogin" autoplay playsinline style="width:100%;border-radius:12px;background:#000"></video>
            <div id="screenFlash" style="position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;border-radius:12px;transition:opacity .2s ease;z-index:3;"></div>
          </div>
          <canvas id="camCanvasLogin" style="display:none;"></canvas>
          <div class="cam-actions">
            <button id="btnShotLogin" type="button">Tomar foto</button>
            <button id="btnCancelLogin" type="button">Cancelar</button>
          </div>
          <small id="autoHint" class="cam-hint">Se capturarán 3 tomas cuando el rostro esté centrado</small>
        </div>
      </div>
    `;

    const video = root.querySelector("#camVideoLogin");
    const canvas = root.querySelector("#camCanvasLogin");
    const faceGuide = root.querySelector(".face-guide");
    const countdownBubble = root.querySelector("#countdownBubble");
    const btnCancel = root.querySelector("#btnCancelLogin");
    const btnShot = root.querySelector("#btnShotLogin");
    const screenFlash = root.querySelector("#screenFlash");

    const modalState = {
      stream: null,
      rafId: null,
      pollTimer: null,
      stableHits: 0,
      needAuto: true,
      counting: false,
      countdown: 3,
      settled: false,
      cancelTimer: null,
    };

    const cleanup = () => {
      document.body.style.overflow = previousOverflow || "";
      if (!cameraSession.stream && modalState.stream) {
        stopMediaStream(modalState.stream);
      }
      if (modalState.rafId) cancelAnimationFrame(modalState.rafId);
      if (modalState.pollTimer) clearTimeout(modalState.pollTimer);
      if (modalState.cancelTimer) clearTimeout(modalState.cancelTimer);
      if (video) {
        try {
          video.pause();
        } catch (_) {}
        video.srcObject = null;
      }
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      root.innerHTML = "";
      scheduleCameraCleanup();
      scheduleMemoryTrim();
    };

    const settle = (payload, isError = false) => {
      if (modalState.settled) return;
      modalState.settled = true;
      cleanup();
      if (isError) reject(payload);
      else resolve({ blobs: payload });
    };

    const setGuideActive = (active) => {
      if (!faceGuide) return;
      if (active) {
        faceGuide.style.border = "3px solid rgba(46,204,113,0.95)";
        faceGuide.style.boxShadow = "0 0 18px 2px rgba(46,204,113,0.65)";
      } else {
        faceGuide.style.border = "2px dashed rgba(255,255,255,0.95)";
        faceGuide.style.boxShadow = "0 0 0 0 rgba(46,204,113,0)";
      }
    };

    const doFlash = () => {
      if (!screenFlash) return;
      screenFlash.style.opacity = "0.95";
      requestAnimationFrame(() => {
        setTimeout(() => {
          screenFlash.style.opacity = "0";
        }, 150);
      });
    };

    const shotThreeFramesAndClose = async () => {
      try {
        const blobs = [];
        for (let k = 0; k < 3; k += 1) {
          const width = video.videoWidth || 640;
          const height = video.videoHeight || 480;
          canvas.width = width;
          canvas.height = height;
          canvas.getContext("2d").drawImage(video, 0, 0, width, height);
          doFlash();
          // eslint-disable-next-line no-await-in-loop
          const blob = await new Promise((resolveBlob) => canvas.toBlob(resolveBlob, "image/jpeg", 0.92));
          blobs.push(blob);
          // eslint-disable-next-line no-await-in-loop
          await new Promise((resolveDelay) => setTimeout(resolveDelay, 140));
        }
        canvas.width = 0;
        canvas.height = 0;
        settle(blobs);
      } catch (error) {
        settle({ code: "capture-error", error }, true);
      }
    };

    const pollFaceStability = async () => {
      try {
        if (!modalState.needAuto || modalState.counting) return;
        if (!video || video.readyState < 2) return;

        const width = Math.max(320, Math.min(480, video.videoWidth || 480));
        const height = Math.max(240, Math.min(360, video.videoHeight || 360));
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(video, 0, 0, width, height);
        const blob = await new Promise((resolveBlob) => canvas.toBlob(resolveBlob, "image/jpeg", 0.75));
        const descriptor = await raceTimeout(descriptorFromBlobV1(blob), 800);
        const stable = Array.isArray(descriptor) && descriptor.length > 0;

        if (stable) {
          modalState.stableHits += 1;
          setGuideActive(true);
        } else {
          modalState.stableHits = 0;
          setGuideActive(false);
        }

        if (modalState.stableHits >= AUTOCAPTURE_STABLE_HITS && !modalState.counting) {
          modalState.counting = true;
          countdownBubble.style.display = "block";
          modalState.countdown = 3;
          countdownBubble.textContent = String(modalState.countdown);

          const tick = () => {
            if (!modalState.counting) return;
            if (modalState.countdown <= 1) {
              countdownBubble.style.display = "none";
              modalState.needAuto = false;
              shotThreeFramesAndClose();
              return;
            }
            modalState.countdown -= 1;
            countdownBubble.textContent = String(modalState.countdown);
            modalState.pollTimer = setTimeout(tick, AUTOCAPTURE_TICK_MS);
          };

          modalState.pollTimer = setTimeout(tick, AUTOCAPTURE_TICK_MS);
        }
      } catch (error) {
        console.warn("Autocaptura fallida:", error?.message || error);
      }
    };

    const loop = () => {
      modalState.rafId = requestAnimationFrame(loop);
      if (!modalState.pollTimer) {
        modalState.pollTimer = setTimeout(() => {
          modalState.pollTimer = null;
          pollFaceStability();
        }, 300);
      }
    };

    btnCancel.addEventListener("click", () => {
      settle({ code: "capture-cancelled" }, true);
    });

    btnShot.addEventListener("click", () => {
      modalState.needAuto = false;
      shotThreeFramesAndClose();
    });

    modalState.cancelTimer = setTimeout(() => {
      settle({ code: "capture-timeout" }, true);
    }, CAPTURE_MAX_MS);

    (async () => {
      try {
        if (!cameraSession.stream) {
          cameraSession.stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: "user",
              width: { ideal: 640 },
              height: { ideal: 480 },
            },
          });
          cameraSession.trackSettings =
            cameraSession.stream.getVideoTracks()[0]?.getSettings?.() || null;
        }
        cameraSession.reuseCounter += 1;
        modalState.stream = cameraSession.stream;
        video.srcObject = cameraSession.stream;
        await video.play();
        loop();
      } catch (error) {
        console.error("No se pudo abrir la cámara:", error);
        settle({ code: "camera-error", error }, true);
      }
    })();
  });
}

function doAutoLoginAfterFace(usuario, statusMessage) {
  state.rostroValidado = true;
  state.rostroFallido = false;
  state.pinCheckInFlight = false;
  state.redirecting = true;
  setCredentialMode("dni", { clear: true });
  setFaceButtonState("disabled");
  showStatus(statusMessage || "Ingreso correcto. Redirigiendo...", "success");
  showWelcomeFirstName(usuario.nombre);
  scheduleCameraCleanup();
  scheduleMemoryTrim();

  persistSessionUsuario(usuario);

  setTimeout(() => {
    window.location.href = "../html/dashboard-age.html";
  }, WELCOME_DELAY_MS);
}

function doAutoLoginAfterPin(usuario) {
  state.rostroValidado = true;
  state.rostroFallido = false;
  state.pinCheckInFlight = false;
  state.redirecting = true;
  setCredentialMode("dni", { clear: true });
  setFaceButtonState("disabled");
  showStatus("Acceso concedido. Redirigiendo...", "success");
  showWelcomeFirstName(usuario.nombre);
  scheduleCameraCleanup();
  scheduleMemoryTrim();

  persistSessionUsuario(usuario);

  setTimeout(() => {
    window.location.href = "../html/dashboard-age.html";
  }, WELCOME_DELAY_MS);
}

function extractFirstName(nombreCompleto) {
  if (!nombreCompleto) return "Agente";
  const parts = nombreCompleto.trim().split(/\s+/);
  return parts[0] || "Agente";
}

function showWelcomeFirstName(nombre) {
  const first = extractFirstName(nombre);
  const overlay = document.createElement("div");
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-live", "polite");
  overlay.style.position = "fixed";
  overlay.style.inset = "0";
  overlay.style.display = "flex";
  overlay.style.alignItems = "center";
  overlay.style.justifyContent = "center";
  overlay.style.background = "rgba(15,23,42,0.45)";
  overlay.style.zIndex = "99999";
  overlay.style.pointerEvents = "none";

  const card = document.createElement("div");
  card.style.background = "#ffffff";
  card.style.padding = "20px 24px";
  card.style.borderRadius = "16px";
  card.style.boxShadow = "0 24px 48px rgba(15, 23, 42, 0.28)";
  card.style.textAlign = "center";
  card.style.transform = "translateY(12px) scale(0.96)";
  card.style.opacity = "0";

  const title = document.createElement("h3");
  title.textContent = "Bienvenido";
  title.style.margin = "0 0 6px";
  title.style.fontSize = "1.25rem";
  title.style.fontWeight = "800";
  title.style.color = "#0f172a";

  const subtitle = document.createElement("p");
  subtitle.textContent = first;
  subtitle.style.margin = "0";
  subtitle.style.fontSize = "1.1rem";
  subtitle.style.fontWeight = "700";
  subtitle.style.color = "#1d4ed8";

  card.appendChild(title);
  card.appendChild(subtitle);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  requestAnimationFrame(() => {
    card.style.transition = "transform 0.28s cubic-bezier(.2,.9,.2,1), opacity 0.28s ease";
    card.style.transform = "translateY(0) scale(1)";
    card.style.opacity = "1";
  });

  setTimeout(() => {
    card.style.transform = "translateY(-8px) scale(0.97)";
    card.style.opacity = "0";
    setTimeout(() => {
      overlay.remove();
    }, 280);
  }, 1600);
}

function showPinIncorrectModal() {
  if (state.pinModalOpen) return;
  state.pinModalOpen = true;

  const overlay = document.createElement("div");
  overlay.style.position = "fixed";
  overlay.style.inset = "0";
  overlay.style.display = "flex";
  overlay.style.alignItems = "center";
  overlay.style.justifyContent = "center";
  overlay.style.background = "rgba(15,23,42,0.5)";
  overlay.style.zIndex = "99999";

  const card = document.createElement("div");
  card.style.background = "#ffffff";
  card.style.padding = "20px 24px";
  card.style.borderRadius = "16px";
  card.style.boxShadow = "0 24px 48px rgba(15, 23, 42, 0.24)";
  card.style.textAlign = "center";
  card.style.maxWidth = "320px";
  card.style.width = "90%";

  const title = document.createElement("h3");
  title.textContent = "PIN incorrecto";
  title.style.margin = "0 0 10px";
  title.style.fontSize = "1.1rem";
  title.style.fontWeight = "800";
  title.style.color = "#b91c1c";

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Intentar de nuevo";
  button.style.marginTop = "6px";
  button.style.padding = "10px 14px";
  button.style.border = "none";
  button.style.borderRadius = "10px";
  button.style.background = "#2563eb";
  button.style.color = "#ffffff";
  button.style.fontWeight = "700";
  button.style.cursor = "pointer";

  button.addEventListener("click", () => {
    overlay.remove();
    state.pinModalOpen = false;
    focusCredential();
  });

  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) {
      overlay.remove();
      state.pinModalOpen = false;
      focusCredential();
    }
  });

  card.appendChild(title);
  card.appendChild(button);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}
