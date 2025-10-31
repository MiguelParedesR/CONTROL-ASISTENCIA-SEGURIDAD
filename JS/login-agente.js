// /js/login-agente.js
// [FIX 2025-10-31] Mejora flujo facial + fallback PIN
// Módulo de autenticación facial para agentes con fallback seguro por PIN.

import { CFG, supabase } from "../config.js";

import {
  ensureFaceModels,
  descriptorFromBlob as mpDescriptorFromBlob,
  euclidean,
  cosineSim,
  DEFAULTS,
  avgVectors,
} from "./face-embed.js";

import {
  ensureFaceApi,
  faceApiDescriptorFromBlob,
  faceApiDescriptorFromUrl,
  faceApiDistance,
} from "./face-rec-v2.js";

import {
  ensureFaceOnnx,
  onnxDescriptorFromBlob,
  onnxDescriptorFromUrl,
  onnxCosine as onnxCosineSim,
} from "./face-rec-v3-onnx.js";

const V3_COS_MIN = 0.62;
const V1_L2_DEFAULT = 0.28;
const V1_COS_MIN = 0.92;
const V2_L2_MAX = 0.58;
const PER_FRAME_V3_MS = 1400;
const PER_FRAME_V2_MS = 1400;
const CAPTURE_MAX_MS = 45000;

const state = {
  usuario: null,
  fallbackPin: false,
  redirectTimer: null,
  modelsPromise: null,
  modelSummary: null,
};

const $ = (selector) => document.querySelector(selector);

const dniInput = $("#dni");
const pinInput = $("#pin");
const pinContainer = $("#pin-container");
const pinStatus = $("#pin-status");
const btnValidar = $("#btnValidar");
const loginMessage = $("#login-message");
const modelStatus = $("#modelStatus");
const backLink = $("#backLink");

function setButton(text, disabled = false) {
  if (!btnValidar) return;
  btnValidar.textContent = text;
  btnValidar.disabled = disabled;
  btnValidar.setAttribute("aria-busy", disabled ? "true" : "false");
}

function togglePinContainer(show) {
  if (!pinContainer) return;
  if (show) {
    pinContainer.classList.add("visible");
    pinContainer.setAttribute("aria-hidden", "false");
  } else {
    pinContainer.classList.remove("visible");
    pinContainer.setAttribute("aria-hidden", "true");
  }
}

function showPinStatus(type, message) {
  if (!pinStatus) return;
  pinStatus.classList.remove("hidden", "error", "success");
  if (!message) {
    pinStatus.classList.add("hidden");
    pinStatus.textContent = "";
    return;
  }
  pinStatus.textContent = message;
  pinStatus.classList.add(type === "success" ? "success" : "error");
}

function showMessage(type, message) {
  if (!loginMessage) return;
  loginMessage.classList.remove("show-success", "show-error");
  loginMessage.textContent = message || "";
  if (!message) return;
  if (type === "error") {
    loginMessage.classList.add("show-error");
  } else {
    loginMessage.classList.add("show-success");
  }
  setTimeout(() => {
    loginMessage?.classList.remove("show-success", "show-error");
  }, 2000);
}

function parseVector(value) {
  if (!value) return null;
  if (Array.isArray(value)) return value.map(Number);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map(Number);
    } catch (_) {
      if (value.startsWith("{") && value.endsWith("}")) {
        return value
          .slice(1, -1)
          .split(",")
          .map((n) => Number(n.trim()));
      }
    }
  }
  if (typeof value === "object" && value.length != null) {
    return Array.from(value, Number);
  }
  return null;
}

function initFaceModels() {
  if (state.modelsPromise) return state.modelsPromise;
  state.modelsPromise = Promise.allSettled([
    ensureFaceModels(),
    ensureFaceOnnx({ loadTimeoutMs: 3500 }),
    ensureFaceApi({ timeoutMs: 3200, baseUrl: "/libs/faceapi/models" }),
  ]).then((results) => {
    state.modelSummary = {
      v1: results[0]?.status === "fulfilled",
      v3: results[1]?.status === "fulfilled",
      v2: results[2]?.status === "fulfilled",
    };
    return state.modelSummary;
  });
  return state.modelsPromise;
}

async function fetchUsuario(dni) {
  const { data, error } = await supabase
    .from("usuarios")
    .select(
      "id, dni, nombre, pin, foto_url, face_descriptor, face_threshold, face_descriptor_v2, face_descriptor_v3"
    )
    .eq("dni", dni)
    .single();
  if (error) throw error;
  return data;
}

async function captureFrames() {
  return new Promise((resolve, reject) => {
    const root = document.getElementById("camera-modal-root") || document.body;
    const overlay = document.createElement("div");
    overlay.className = "cam-backdrop";
    overlay.innerHTML = `
      <div class="cam-dialog" role="dialog" aria-modal="true">
        <h3>Validación facial</h3>
        <p class="cam-hint">Coloca tu rostro centrado y presiona "Capturar".</p>
        <div class="cam-video-wrap">
          <video id="camVideoLogin" autoplay playsinline muted></video>
          <div id="screenFlash" style="position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;border-radius:10px;transition:opacity .2s ease;"></div>
        </div>
        <canvas id="camCanvasLogin" style="display:none;"></canvas>
        <div class="cam-actions">
          <button type="button" id="btnShotLogin">Capturar</button>
          <button type="button" id="btnCancelLogin">Cancelar</button>
        </div>
      </div>
    `;

    const video = overlay.querySelector("#camVideoLogin");
    const canvas = overlay.querySelector("#camCanvasLogin");
    const flash = overlay.querySelector("#screenFlash");
    const shotButton = overlay.querySelector("#btnShotLogin");

    if (shotButton) shotButton.disabled = true;

    let stream;
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      overlay.remove();
      document.body.style.overflow = "";
    };

    const shotFrames = async () => {
      try {
        const blobs = [];
        for (let i = 0; i < 3; i += 1) {
          const width = video.videoWidth || 640;
          const height = video.videoHeight || 480;
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(video, 0, 0, width, height);
          if (flash) {
            flash.style.opacity = "0.95";
            setTimeout(() => {
              flash.style.opacity = "0";
            }, 150);
          }
          /* eslint-disable no-await-in-loop */
          const blob = await new Promise((res) =>
            canvas.toBlob(res, "image/jpeg", 0.92)
          );
          /* eslint-enable no-await-in-loop */
          if (blob) blobs.push(blob);
          await new Promise((res) => setTimeout(res, 140));
        }
        cleanup();
        resolve(blobs);
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    overlay.querySelector("#btnCancelLogin").addEventListener("click", () => {
      cleanup();
      reject(new Error("Captura cancelada"));
    });

    shotButton?.addEventListener("click", () => {
      shotFrames();
    });

    document.body.style.overflow = "hidden";
    root.appendChild(overlay);

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
      })
      .then((mediaStream) => {
        stream = mediaStream;
        video.srcObject = stream;
        video.addEventListener(
          "loadeddata",
          () => {
            if (shotButton) shotButton.disabled = false;
          },
          { once: true }
        );
        return video.play();
      })
      .catch((err) => {
        cleanup();
        reject(err);
      });

    setTimeout(() => {
      if (!closed) {
        cleanup();
        reject(new Error("Tiempo excedido en captura"));
      }
    }, CAPTURE_MAX_MS);
  });
}

async function descriptorsFromBlobs(blobs, extractor, timeout) {
  const promises = blobs.map((blob) => extractor(blob, timeout));
  const results = await Promise.allSettled(promises);
  const vectors = results
    .filter((r) => r.status === "fulfilled" && Array.isArray(r.value))
    .map((r) => r.value);
  if (!vectors.length) return null;
  return vectors.length === 1 ? vectors[0] : avgVectors(vectors);
}

async function verifyWithV3(blobs, usuario) {
  const desc = await descriptorsFromBlobs(
    blobs,
    (blob, timeout) => onnxDescriptorFromBlob(blob, timeout || PER_FRAME_V3_MS),
    PER_FRAME_V3_MS
  );
  if (!Array.isArray(desc)) return false;

  const stored = parseVector(usuario.face_descriptor_v3);
  if (Array.isArray(stored) && stored.length === desc.length) {
    const sim = onnxCosineSim(desc, stored);
    if (sim >= V3_COS_MIN) return true;
  }

  if (usuario.foto_url) {
    try {
      const ref = await onnxDescriptorFromUrl(usuario.foto_url, 1800);
      if (Array.isArray(ref) && ref.length === desc.length) {
        const sim = onnxCosineSim(desc, ref);
        if (sim >= V3_COS_MIN) {
          return true;
        }
      }
    } catch (_) {
      // ignorar
    }
  }
  return false;
}

async function verifyWithV1(blobs, usuario) {
  const stored = parseVector(usuario.face_descriptor);
  if (!Array.isArray(stored)) return false;
  const desc = await descriptorsFromBlobs(blobs, mpDescriptorFromBlob, DEFAULTS.timeoutMs);
  if (!Array.isArray(desc)) return false;
  const distance = euclidean(desc, stored);
  const cos = cosineSim(desc, stored);
  const threshold = Number.isFinite(usuario.face_threshold)
    ? Number(usuario.face_threshold)
    : V1_L2_DEFAULT;
  return distance < threshold && cos >= V1_COS_MIN;
}

async function verifyWithV2(blobs, usuario) {
  const desc = await descriptorsFromBlobs(
    blobs,
    (blob, timeout) => faceApiDescriptorFromBlob(blob, timeout || PER_FRAME_V2_MS),
    PER_FRAME_V2_MS
  );
  if (!Array.isArray(desc)) return false;
  const stored = parseVector(usuario.face_descriptor_v2);
  if (Array.isArray(stored) && stored.length === desc.length) {
    const d2 = faceApiDistance(desc, stored);
    if (d2 < V2_L2_MAX) return true;
  }
  if (usuario.foto_url) {
    try {
      const ref = await faceApiDescriptorFromUrl(usuario.foto_url, 1800);
      if (Array.isArray(ref) && ref.length === desc.length) {
        const d2 = faceApiDistance(desc, ref);
        if (d2 < V2_L2_MAX) return true;
      }
    } catch (_) {
      // ignorar
    }
  }
  return false;
}

async function performFacialValidation(usuario) {
  await initFaceModels();
  const blobs = await captureFrames();

  if (await verifyWithV3(blobs, usuario)) return true;
  if (await verifyWithV1(blobs, usuario)) return true;
  if (await verifyWithV2(blobs, usuario)) return true;

  return false;
}

function enablePinFallback(message) {
  state.fallbackPin = true;
  togglePinContainer(true);
  if (pinInput) pinInput.value = "";
  setButton("Validar PIN", false);
  showPinStatus("error", message || "Usa tu PIN de respaldo para continuar.");
  if (modelStatus) {
    modelStatus.textContent =
      "Reconocimiento facial no disponible. Ingresa tu PIN de respaldo.";
  }
  pinInput?.focus();
}

function resetState() {
  state.usuario = null;
  state.fallbackPin = false;
  togglePinContainer(false);
  if (pinInput) pinInput.value = "";
  showPinStatus();
  showMessage();
  setButton("Validar Rostro", false);
  if (modelStatus) {
    modelStatus.textContent = "Cargando reconocimiento facial…";
  }
}

function completeLogin(usuario) {
  if (state.redirectTimer) {
    clearTimeout(state.redirectTimer);
    state.redirectTimer = null;
  }
  localStorage.setItem("agente", JSON.stringify(usuario));
  showPinStatus();
  showMessage("success", `✅ Bienvenido ${usuario.nombre}`);
  setButton("Validar Rostro", true);
  state.redirectTimer = window.setTimeout(() => {
    state.redirectTimer = null;
    window.location.href = "../HTML/dashboard-age.html";
  }, 1200);
}

async function handlePrimaryAction() {
  if (!btnValidar || btnValidar.disabled) return;
  const dni = dniInput?.value?.trim();
  if (!dni || !/^\d{8}$/.test(dni)) {
    showMessage("error", "Ingrese un DNI válido.");
    return;
  }

  if (state.fallbackPin) {
    validatePin();
    return;
  }

  try {
    setButton("Validando…", true);
    showMessage();
    showPinStatus();

    state.usuario = null;
    const usuario = await fetchUsuario(dni);
    state.usuario = usuario;

    await initFaceModels();
    if (modelStatus) modelStatus.textContent = "Modelos listos. Puedes validar tu rostro.";

    const facialOk = await performFacialValidation(usuario);
    if (facialOk) {
      completeLogin(usuario);
      return;
    }

    enablePinFallback("No pudimos validar tu rostro. Usa tu PIN.");
  } catch (error) {
    console.error("Error en validación facial", error);
    if (error?.message === "Captura cancelada") {
      showMessage("error", "Captura cancelada.");
    } else if (error?.message?.includes("Tiempo excedido")) {
      showMessage("error", "Tiempo excedido durante la captura.");
    } else if (error?.code === "PGRST116") {
      showMessage("error", "DNI no registrado.");
    } else if (error?.message === "No rows returned" || error?.message === "DNI no registrado") {
      showMessage("error", "DNI no registrado.");
    } else {
      showMessage("error", "No se pudo completar la validación facial.");
    }
    const shouldFallback =
      state.usuario &&
      !state.fallbackPin &&
      error?.code !== "PGRST116" &&
      error?.message !== "Captura cancelada";
    if (shouldFallback) {
      enablePinFallback("Usa tu PIN de respaldo para continuar.");
    }
  } finally {
    if (!state.fallbackPin) {
      setButton("Validar Rostro", false);
    }
  }
}

function validatePin() {
  if (!state.usuario || !pinInput) {
    showPinStatus("error", "Ingresa tu DNI antes del PIN.");
    return;
  }
  const pin = pinInput.value.trim();
  if (pin.length < 4) {
    showPinStatus("error", "El PIN debe tener 4 dígitos.");
    return;
  }
  if (pin === String(state.usuario.pin || "").padStart(4, "0")) {
    showPinStatus("success", "PIN correcto.");
    completeLogin(state.usuario);
  } else {
    showPinStatus("error", "PIN incorrecto. Inténtalo nuevamente.");
  }
}

function setupEvents() {
  dniInput?.addEventListener("input", (event) => {
    const { value } = event.target;
    const digits = value.replace(/\D/g, "").slice(0, 8);
    if (value !== digits) {
      event.target.value = digits;
    }
    if (!digits) {
      resetState();
      return;
    }
    if (state.fallbackPin) {
      state.fallbackPin = false;
      togglePinContainer(false);
      showPinStatus();
      setButton("Validar Rostro", false);
    }
  });

  pinInput?.addEventListener("input", () => {
    if (!state.fallbackPin) return;
    if (pinInput.value.length === 4) {
      validatePin();
    } else {
      showPinStatus();
    }
  });

  btnValidar?.addEventListener("click", handlePrimaryAction);

  backLink?.addEventListener("click", () => {
    window.location.href = "login.html";
  });

  window.addEventListener("beforeunload", () => {
    if (state.redirectTimer) clearTimeout(state.redirectTimer);
  });
}

function init() {
  console.log("Supabase preparado:", CFG?.SUPABASE_URL || "desconocido");
  setupEvents();
  resetState();
  initFaceModels()
    .then((summary) => {
      if (modelStatus) {
        const readyModels = Object.entries(summary)
          .filter(([, ok]) => ok)
          .map(([name]) => name.toUpperCase())
          .join(", ");
        modelStatus.textContent = readyModels
          ? `Modelos listos: ${readyModels}`
          : "Modelos faciales en modo de espera.";
      }
    })
    .catch((err) => {
      console.warn("Fallo al precargar modelos", err);
      if (modelStatus) {
        modelStatus.textContent = "No se pudo precargar los modelos. Se intentará al validar.";
      }
    });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
