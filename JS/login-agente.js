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
const ADV_MAX_MS = IS_MOBILE ? 9000 : 4500;
const PER_FRAME_V3_MS = IS_MOBILE ? 1800 : 1200;
const PER_FRAME_V2_MS = IS_MOBILE ? 1800 : 1200;
const AUTOCAPTURE_STABLE_HITS = IS_MOBILE ? 3 : 4;
const AUTOCAPTURE_TICK_MS = 700;
const FACE_VALIDATION_MAX_MS = 5000;
const WELCOME_DELAY_MS = 1800;

const usuarioCache = new Map();
const referenceDescriptorCache = new Map();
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
};

const dom = {
  dni: null,
  pin: null,
  btnValidar: null,
  pinBlock: null,
  status: null,
  modelStatus: null,
  backButton: null,
};

const STATUS_CLASSES = ["status-success", "status-error", "status-warn"];

document.addEventListener("DOMContentLoaded", init);

function init() {
  dom.dni = document.getElementById("dni");
  dom.pin = document.getElementById("pin");
  dom.btnValidar = document.getElementById("btnValidar");
  dom.pinBlock = document.getElementById("pin-block");
  dom.status = document.getElementById("statusMessage");
  dom.modelStatus = document.getElementById("modelStatus");
  dom.backButton = document.getElementById("backButton");

  togglePinBlock(false);
  showStatus("Ingrese su DNI y valide su rostro.", "info");
  if (dom.btnValidar) dom.btnValidar.disabled = true;

  dom.backButton?.addEventListener("click", () => {
    window.location.href = "login.html";
  });

  dom.dni?.addEventListener("input", handleDniInput);
  dom.pin?.addEventListener("input", handlePinInput);
  dom.btnValidar?.addEventListener("click", handleFaceValidation);

  preloadModels();
}

function showStatus(message = "", tone = "info") {
  if (!dom.status) return;
  dom.status.textContent = message;
  dom.status.classList.remove(...STATUS_CLASSES);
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

function togglePinBlock(visible) {
  if (!dom.pinBlock) return;
  dom.pinBlock.classList.toggle("is-visible", visible);
  dom.pinBlock.setAttribute("aria-hidden", visible ? "false" : "true");
  if (!visible && dom.pin) dom.pin.value = "";
}

function focusPin() {
  if (!dom.pin) return;
  setTimeout(() => dom.pin.focus(), 60);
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

async function updateFaceDescriptorV3(userId, vec) {
  if (!Array.isArray(vec) || !vec.length) return;
  try {
    await supabase.from("usuarios").update({ face_descriptor_v3: vec }).eq("id", userId);
  } catch (error) {
    console.warn("No se pudo guardar face_descriptor_v3:", error?.message || error);
  }
}

async function updateFaceDescriptorV2(userId, vec) {
  if (!Array.isArray(vec) || !vec.length) return;
  try {
    await supabase.from("usuarios").update({ face_descriptor_v2: vec }).eq("id", userId);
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
    usuarioCache.set(dni, data ?? null);
    return data ?? null;
  } catch (err) {
    const wrapped = new Error("SUPABASE_ERROR");
    wrapped.cause = err;
    throw wrapped;
  }
}

function queueHydration(usuario, blobs, { ensureV2 = false, ensureV3 = false } = {}) {
  (async () => {
    try {
      if (ensureV3 && !parseVec(usuario.face_descriptor_v3)) {
        const v3 = await loginV3FromBlobs(blobs);
        if (Array.isArray(v3)) {
          await updateFaceDescriptorV3(usuario.id, v3);
          usuario.face_descriptor_v3 = v3;
        } else if (usuario.foto_url) {
          const refV3 = await onnxDescriptorFromUrl(usuario.foto_url, 1400).catch(() => null);
          if (Array.isArray(refV3)) {
            await updateFaceDescriptorV3(usuario.id, refV3);
            usuario.face_descriptor_v3 = refV3;
          }
        }
      }
      if (ensureV2 && !parseVec(usuario.face_descriptor_v2)) {
        const v2 = await loginV2FromBlobs(blobs);
        if (Array.isArray(v2)) {
          await updateFaceDescriptorV2(usuario.id, v2);
          usuario.face_descriptor_v2 = v2;
        } else if (usuario.foto_url) {
          const refV2 = await faceApiDescriptorFromUrl(usuario.foto_url, 1400).catch(() => null);
          if (Array.isArray(refV2)) {
            await updateFaceDescriptorV2(usuario.id, refV2);
            usuario.face_descriptor_v2 = refV2;
          }
        }
      }
    } catch (error) {
      console.warn("Hidratación de descriptores falló:", error?.message || error);
    }
  })();
}
async function loginV3FromBlobs(blobs) {
  await loadModelsV3({ loadTimeoutMs: 3000 }).catch(() => null);
  const settled = await Promise.allSettled(blobs.map((blob) => onnxDescriptorFromBlob(blob, PER_FRAME_V3_MS)));
  const vecs = settled
    .filter((item) => item.status === "fulfilled" && Array.isArray(item.value))
    .map((item) => item.value);
  if (!vecs.length) return null;
  return vecs.length === 1 ? vecs[0] : averageVectorsV1(vecs);
}

async function loginV2FromBlobs(blobs) {
  await loadModelsV2({ timeoutMs: 2500, baseUrl: "/libs/faceapi/models" }).catch(() => null);
  const settled = await Promise.allSettled(blobs.map((blob) => faceApiDescriptorFromBlob(blob, PER_FRAME_V2_MS)));
  const vecs = settled
    .filter((item) => item.status === "fulfilled" && Array.isArray(item.value))
    .map((item) => item.value);
  if (!vecs.length) return null;
  return vecs.length === 1 ? vecs[0] : averageVectorsV1(vecs);
}

async function loginV1FromBlobs(blobs) {
  await loadModelsV1().catch(() => null);
  const settled = await Promise.allSettled(blobs.map((blob) => descriptorFromBlobV1(blob)));
  const vecs = settled
    .filter((item) => item.status === "fulfilled" && Array.isArray(item.value))
    .map((item) => item.value);
  if (!vecs.length) return null;
  return vecs.length === 1 ? vecs[0] : averageVectorsV1(vecs);
}

async function verifyWithV3(usuario, blobs) {
  const loginVec = await loginV3FromBlobs(blobs);
  if (!Array.isArray(loginVec)) return { ok: false };

  const stored = parseVec(usuario.face_descriptor_v3);
  if (Array.isArray(stored) && stored.length === loginVec.length) {
    const similarity = onnxCosineSim(loginVec, stored);
    if (similarity >= V3_COS_MIN) {
      queueHydration(usuario, blobs, { ensureV2: !parseVec(usuario.face_descriptor_v2) });
      return { ok: true, message: `Rostro validado (V3 · sim ${similarity.toFixed(3)})` };
    }
  }

  if (usuario.foto_url) {
    try {
      const ref = await onnxDescriptorFromUrl(usuario.foto_url, 1400);
      if (Array.isArray(ref) && ref.length === loginVec.length) {
        const similarity = onnxCosineSim(loginVec, ref);
        if (similarity >= V3_COS_MIN) {
          await updateFaceDescriptorV3(usuario.id, ref);
          usuario.face_descriptor_v3 = ref;
          queueHydration(usuario, blobs, { ensureV2: !parseVec(usuario.face_descriptor_v2) });
          return { ok: true, message: `Rostro validado (V3 desde foto)` };
        }
      }
    } catch (error) {
      console.warn("Descriptor V3 desde foto falló:", error?.message || error);
    }
  }

  return { ok: false };
}

async function verifyWithV1(usuario, blobs) {
  if (!usuario.face_descriptor) return { ok: false };
  const loginVec = await loginV1FromBlobs(blobs);
  if (!Array.isArray(loginVec)) return { ok: false };

  const stored = parseVec(usuario.face_descriptor);
  if (!Array.isArray(stored) || stored.length !== loginVec.length) return { ok: false };

  const distance = euclideanDistanceV1(loginVec, stored);
  const cosine = cosineSimilarityV1(loginVec, stored);
  const threshold = Number.isFinite(usuario.face_threshold) ? Number(usuario.face_threshold) : V1_L2_DEFAULT;

  if (distance < threshold && cosine >= V1_COS_MIN) {
    queueHydration(usuario, blobs, {
      ensureV2: !parseVec(usuario.face_descriptor_v2),
      ensureV3: !parseVec(usuario.face_descriptor_v3),
    });
    return {
      ok: true,
      message: `Rostro validado (V1 · L2 ${distance.toFixed(3)} · cos ${cosine.toFixed(3)})`,
    };
  }

  return { ok: false };
}

async function verifyWithAdvanced(usuario, blobs) {
  const attempt = async () => {
    const [descV3, descV2] = await Promise.all([loginV3FromBlobs(blobs), loginV2FromBlobs(blobs)]);
    const storedV3 = parseVec(usuario.face_descriptor_v3);
    const storedV2 = parseVec(usuario.face_descriptor_v2);

    if (Array.isArray(descV3) && Array.isArray(storedV3) && storedV3.length === descV3.length) {
      const similarity = onnxCosineSim(descV3, storedV3);
      if (similarity >= V3_COS_MIN) {
        return {
          ok: true,
          message: `Rostro validado (V3)`,
          ensureV2: !Array.isArray(storedV2),
        };
      }
    }

    if (Array.isArray(descV2) && Array.isArray(storedV2) && storedV2.length === descV2.length) {
      const distance = faceApiDistance(descV2, storedV2);
      if (distance < V2_L2_MAX) {
        return {
          ok: true,
          message: `Rostro validado (V2)`,
          ensureV3: !Array.isArray(storedV3),
        };
      }
    }

    if (usuario.foto_url) {
      if (!Array.isArray(storedV3) && Array.isArray(descV3)) {
        try {
          const refV3 = await onnxDescriptorFromUrl(usuario.foto_url, 1400);
          if (Array.isArray(refV3) && refV3.length === descV3.length) {
            const similarity = onnxCosineSim(descV3, refV3);
            if (similarity >= V3_COS_MIN) {
              return {
                ok: true,
                message: `Rostro validado (V3 desde foto)`,
                updateV3: refV3,
                ensureV2: !Array.isArray(storedV2),
              };
            }
          }
        } catch (error) {
          console.warn("V3 foto_url en verificación avanzada falló:", error?.message || error);
        }
      }
      if (!Array.isArray(storedV2) && Array.isArray(descV2)) {
        try {
          const refV2 = await faceApiDescriptorFromUrl(usuario.foto_url, 1400);
          if (Array.isArray(refV2) && refV2.length === descV2.length) {
            const distance = faceApiDistance(descV2, refV2);
            if (distance < V2_L2_MAX) {
              return {
                ok: true,
                message: `Rostro validado (V2 desde foto)`,
                updateV2: refV2,
                ensureV3: !Array.isArray(storedV3),
              };
            }
          }
        } catch (error) {
          console.warn("V2 foto_url en verificación avanzada falló:", error?.message || error);
        }
      }
    }

    return { ok: false };
  };

  const result = await raceTimeout(attempt(), ADV_MAX_MS);
  if (result === "__TIMEOUT__") {
    return { ok: false, timeout: true };
  }

  if (result.ok) {
    if (result.updateV3) {
      await updateFaceDescriptorV3(usuario.id, result.updateV3);
      usuario.face_descriptor_v3 = result.updateV3;
    }
    if (result.updateV2) {
      await updateFaceDescriptorV2(usuario.id, result.updateV2);
      usuario.face_descriptor_v2 = result.updateV2;
    }
    queueHydration(usuario, blobs, {
      ensureV2: Boolean(result.ensureV2),
      ensureV3: Boolean(result.ensureV3),
    });
    return { ok: true, message: result.message };
  }

  return { ok: false };
}
function handleDniInput(event) {
  const value = event.target.value;
  const cleaned = value.replace(/\D/g, "").slice(0, 8);
  if (value !== cleaned) event.target.value = cleaned;

  state.rostroValidado = false;
  state.rostroFallido = false;
  state.usuario = null;
  state.pinCheckInFlight = false;
  state.redirecting = false;
  togglePinBlock(false);
  if (dom.btnValidar) dom.btnValidar.disabled = cleaned.length !== 8;

  if (!cleaned.length) {
    showStatus("Ingrese su DNI.", "info");
  } else if (cleaned.length < 8) {
    showStatus("DNI incompleto. Debe tener 8 dígitos.", "warn");
  } else {
    showStatus("Presione Validar Rostro para continuar.", "info");
  }
}

function handlePinInput() {
  if (!dom.pin) return;
  const value = dom.pin.value;
  const cleaned = value.replace(/\D/g, "").slice(0, 4);
  if (value !== cleaned) dom.pin.value = cleaned;
  if (cleaned.length === 4) {
    handlePinValidation();
  }
}

async function handleFaceValidation() {
  if (!dom.dni || !dom.btnValidar) return;
  const dni = dom.dni.value.trim();
  if (!/^\d{8}$/.test(dni)) {
    showStatus("DNI inválido.", "error");
    dom.dni.focus();
    return;
  }

  dom.btnValidar.disabled = true;

  try {
    const modelsPromise = ensureModelsReady();
    if (!state.modelsReady) {
      showStatus("⏳ Cargando reconocimiento facial...", "info");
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

    showStatus("Procesando rostro...", "info");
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
    dom.btnValidar.disabled = false;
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
    togglePinBlock(false);
    return;
  }

  if (!modelsReady) {
    state.rostroValidado = false;
    state.rostroFallido = true;
    togglePinBlock(true);
    showStatus("No se pudieron inicializar los modelos. Usa tu PIN o intenta nuevamente.", "warn");
    focusPin();
    return;
  }

  if (!usuario) {
    state.usuario = null;
    state.rostroValidado = false;
    state.rostroFallido = true;
    togglePinBlock(true);
    showStatus("DNI no registrado. Puedes reintentar o usar tu PIN.", "error");
    focusPin();
    return;
  }

  state.usuario = usuario;

  const viaV3 = await verifyWithV3(usuario, blobs);
  if (viaV3.ok) {
    doAutoLoginAfterFace(usuario, viaV3.message);
    return;
  }

  const viaV1 = await verifyWithV1(usuario, blobs);
  if (viaV1.ok) {
    doAutoLoginAfterFace(usuario, viaV1.message);
    return;
  }

  const viaAdvanced = await verifyWithAdvanced(usuario, blobs);
  if (viaAdvanced.timeout) {
    state.rostroValidado = false;
    state.rostroFallido = true;
    togglePinBlock(true);
    showStatus("La verificación tomó demasiado tiempo. Usa tu PIN o intenta otra captura.", "warn");
    focusPin();
    return;
  }

  if (viaAdvanced.ok) {
    doAutoLoginAfterFace(usuario, viaAdvanced.message);
    return;
  }

  state.rostroValidado = false;
  state.rostroFallido = true;
  togglePinBlock(true);
  showStatus("No pudimos validar tu rostro. Usa tu PIN o intenta nuevamente.", "error");
  focusPin();
}

async function handlePinValidation() {
  if (!dom.dni || !dom.pin) return;
  if (state.pinCheckInFlight || state.redirecting) return;

  const dni = dom.dni.value.trim();
  const pin = dom.pin.value.trim();

  if (!/^\d{8}$/.test(dni)) {
    showStatus("DNI inválido.", "error");
    dom.dni.focus();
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
    dom.pin.value = "";
    focusPin();
    return;
  }

  state.pinCheckInFlight = true;
  try {
    const usuario = state.usuario ?? (await fetchUsuario(dni));
    if (!usuario) {
      showStatus("DNI no registrado.", "error");
      dom.pin.value = "";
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

  const timed = (label, loader) => {
    const key = `login-agente:${label}`;
    if (typeof console.time === "function") console.time(key);
    return loader()
      .catch((error) => {
        throw error;
      })
      .finally(() => {
        if (typeof console.timeEnd === "function") console.timeEnd(key);
      });
  };

  modelsLoadingPromise = Promise.allSettled([
    timed("model-v1", () => loadModelsV1()),
    timed("model-v3", () => loadModelsV3({ loadTimeoutMs: 3000 })),
    timed("model-v2", () => loadModelsV2({ timeoutMs: 2500, baseUrl: "/libs/faceapi/models" })),
  ])
    .then((results) => {
      state.hasFacialEngines = results.some((r) => r.status === "fulfilled");
      return state.hasFacialEngines;
    })
    .catch((error) => {
      console.error("Error cargando modelos:", error);
      state.hasFacialEngines = false;
      return false;
    })
    .finally(() => {
      state.modelsReady = true;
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
      if (modalState.stream) modalState.stream.getTracks().forEach((track) => track.stop());
      if (modalState.rafId) cancelAnimationFrame(modalState.rafId);
      if (modalState.pollTimer) clearTimeout(modalState.pollTimer);
      if (modalState.cancelTimer) clearTimeout(modalState.cancelTimer);
      root.innerHTML = "";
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
        modalState.stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "user",
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
        });
        video.srcObject = modalState.stream;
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
  togglePinBlock(false);
  showStatus(statusMessage || "Ingreso correcto. Redirigiendo...", "success");
  showWelcomeFirstName(usuario.nombre);

  try {
    localStorage.setItem("agente", JSON.stringify(usuario));
  } catch (error) {
    console.warn("No se pudo guardar agente en localStorage:", error);
  }

  setTimeout(() => {
    window.location.href = "../html/dashboard-age.html";
  }, WELCOME_DELAY_MS);
}

function doAutoLoginAfterPin(usuario) {
  state.rostroValidado = true;
  state.rostroFallido = false;
  state.pinCheckInFlight = false;
  state.redirecting = true;
  togglePinBlock(false);
  showStatus("Acceso concedido. Redirigiendo...", "success");
  showWelcomeFirstName(usuario.nombre);

  try {
    localStorage.setItem("agente", JSON.stringify(usuario));
  } catch (error) {
    console.warn("No se pudo guardar agente en localStorage:", error);
  }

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
    focusPin();
  });

  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) {
      overlay.remove();
      state.pinModalOpen = false;
      focusPin();
    }
  });

  card.appendChild(title);
  card.appendChild(button);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}
