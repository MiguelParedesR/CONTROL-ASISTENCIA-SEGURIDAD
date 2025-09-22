// /js/login-agente.js
// ============================================================
// Login de agente con motores y robustez "premium":
//  - V3 (PRIORIDAD): ONNX (SFace/MobileFaceNet) comparando con V3 de BD;
//        si V3 no existe o no matchea, intenta con foto_url; si valida, guarda V3.
//  - V1: MediaPipe (rápido) contra face_descriptor (DB) si existe. Si valida,
//        bootstrap: genera y guarda V3/V2 en background para futuros logins rápidos.
//  - V2: face-api.js (fallback) con V2 de BD o foto_url.
// Mantiene FLASH y AUTOCAPTURA con anillo verde estilo RENIEC (y botón "Tomar foto").
// Timeouts por operación (cortos y encadenados), sin “timeout global saturado”.
// ============================================================

import { CFG, supabase } from "../config.js";

import {
  ensureFaceModels,
  descriptorFromBlob as mpDescriptorFromBlob, // V1 (MediaPipe)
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
  ensureFaceOnnx as ensureOnnxV3,
  onnxDescriptorFromBlob,
  onnxDescriptorFromUrl,
  onnxCosine as onnxCosineSim,
} from "./face-rec-v3-onnx.js";

// ================= Umbrales =================
const V3_COS_MIN = 0.62; // coseno (más alto = mejor)
const V1_L2_DEFAULT = 0.28; // L2 por defecto si no hay face_threshold por usuario
const V1_COS_MIN = 0.92; // histórico
const V2_L2_MAX = 0.58; // L2 face-api

// Timeouts individuales (ms)
const T_V1_BLOB = 1400;
const T_V3_BLOB = 1400;
const T_V3_URL = 1800;
const T_V2_BLOB = 1400;
const T_V2_URL = 1800;

// Max espera para captura (autocaptura o botón)
const CAPTURE_MAX_MS = 48000;

// ================= Precargas (UX) =================
ensureFaceModels().catch((e) => console.error("Precarga V1 falló:", e));
ensureOnnxV3({ loadTimeoutMs: 3000 }).catch((e) =>
  console.warn("Precarga V3 falló:", e?.message || e)
);
ensureFaceApi({ timeoutMs: 2500, baseUrl: "/libs/faceapi/models" }).catch(
  () => {}
);

// ================= Utils DOM/UI =================
const $ = (s) => document.querySelector(s);

function showStatus(text = "", type = "info") {
  const el =
    $("#statusMessage") ||
    (() => {
      const c = document.querySelector(".login-container") || document.body;
      const d = document.createElement("div");
      d.id = "statusMessage";
      d.setAttribute("aria-live", "polite");
      d.style.marginTop = "12px";
      c.appendChild(d);
      return d;
    })();
  el.textContent = text;
  el.style.padding = "8px";
  el.style.borderRadius = "6px";
  const styles = {
    success: ["#155724", "#d4edda"],
    error: ["#721c24", "#f8d7da"],
    warn: ["#856404", "#fff3cd"],
    info: ["#0c5460", "#d1ecf1"],
  };
  const [color, bg] = styles[type] || styles.info;
  el.style.color = color;
  el.style.background = bg;
}

// ---- Beep (intacto) ----
let __audioCtx = null;
async function playBeep(freq = 880, dur = 0.15, vol = 0.2) {
  try {
    __audioCtx =
      __audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (__audioCtx.state === "suspended") await __audioCtx.resume();
    const osc = __audioCtx.createOscillator();
    const gain = __audioCtx.createGain();
    osc.frequency.value = freq;
    gain.gain.value = vol;
    osc.connect(gain);
    gain.connect(__audioCtx.destination);
    osc.start();
    setTimeout(() => {
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        __audioCtx.currentTime + 0.05
      );
      osc.stop(__audioCtx.currentTime + 0.05);
    }, dur * 1000);
  } catch (_) {}
}

// ================= Helpers =================
function raceTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((res) => setTimeout(() => res("__TIMEOUT__"), ms)),
  ]);
}

function parseVec(maybe) {
  if (!maybe) return null;
  if (Array.isArray(maybe)) return maybe.map(Number);
  if (typeof maybe === "string") {
    try {
      const j = JSON.parse(maybe);
      if (Array.isArray(j)) return j.map(Number);
    } catch (_) {}
    if (maybe.startsWith("{") && maybe.endsWith("}")) {
      const inner = maybe.slice(1, -1);
      if (!inner.trim()) return [];
      return inner.split(",").map((x) => Number(x));
    }
  }
  try {
    if (
      typeof maybe === "object" &&
      maybe !== null &&
      typeof maybe.length === "number"
    ) {
      return Array.from(maybe).map(Number);
    }
  } catch (_) {}
  return null;
}

async function updateFaceDescriptorV3(userId, vec) {
  try {
    await supabase
      .from("usuarios")
      .update({ face_descriptor_v3: vec })
      .eq("id", userId);
  } catch (e) {
    console.warn("No se pudo guardar face_descriptor_v3:", e?.message || e);
  }
}
async function updateFaceDescriptorV2(userId, vec) {
  try {
    await supabase
      .from("usuarios")
      .update({ face_descriptor_v2: vec })
      .eq("id", userId);
  } catch (e) {
    console.warn("No se pudo guardar face_descriptor_v2:", e?.message || e);
  }
}

// ================= Modal de cámara (FLASH + AUTOCAPTURA) =================
function openCameraModalLogin() {
  let root = document.getElementById("camera-modal-root");
  if (!root) {
    root = document.createElement("div");
    root.id = "camera-modal-root";
    document.body.appendChild(root);
  }

  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";

  root.innerHTML = `
    <div class="cam-backdrop" style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);z-index:9999;">
      <div class="cam-dialog" role="dialog" aria-modal="true" style="position:relative;background:#fff;width:360px;max-width:92vw;border-radius:14px;padding:12px;display:grid;gap:.5rem;text-align:center;">
        <h3 style="margin:6px 0 2px">Validación facial</h3>
        <p class="cam-hint" style="margin:0 8px 6px;color:#333;font-size:.95rem">Coloca tu rostro centrado dentro del círculo</p>
        <div class="face-guide" style="position:absolute;left:50%;top:120px;transform:translateX(-50%);width:220px;height:220px;border:2px dashed rgba(255,255,255,0.95);border-radius:999px;pointer-events:none;box-shadow:0 0 0 0 rgba(46,204,113,0);"></div>
        <div id="countdownBubble" style="position:absolute;left:50%;top:120px;transform:translate(-50%,-60%);font-size:2.2rem;font-weight:700;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.5);display:none;">3</div>
        <div style="position:relative">
          <video id="camVideoLogin" autoplay playsinline style="width:100%;border-radius:10px;background:#000;filter:brightness(1) contrast(1)"></video>
          <div id="screenFlash" style="position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;border-radius:10px;transition:opacity .20s ease; z-index:3;"></div>
        </div>
        <canvas id="camCanvasLogin" style="display:none;"></canvas>
        <div class="cam-actions" style="display:flex;gap:.5rem;justify-content:center;">
          <button id="btnShotLogin" type="button">Tomar foto</button>
          <button id="btnCancelLogin" type="button">Cancelar</button>
        </div>
        <small id="autoHint" style="color:#666;margin-top:-4px;">Se autocapturarán 3 tomas cuando el rostro esté centrado</small>
      </div>
    </div>
  `;

  const state = {
    stream: null,
    rafId: null,
    pollTimer: null,
    stableHits: 0,
    needAuto: true,
    counting: false,
    countdown: 3,
  };

  const video = $("#camVideoLogin");
  const canvas = $("#camCanvasLogin");
  const faceGuide = root.querySelector(".face-guide");
  const countdownBubble = $("#countdownBubble");
  const btnCancel = $("#btnCancelLogin");
  const btnShot = $("#btnShotLogin");
  const screenFlash = $("#screenFlash");

  function setGuideActive(active) {
    if (!faceGuide) return;
    if (active) {
      faceGuide.style.border = "3px solid rgba(46,204,113,0.95)";
      faceGuide.style.boxShadow = "0 0 18px 2px rgba(46,204,113,0.65)";
    } else {
      faceGuide.style.border = "2px dashed rgba(255,255,255,0.95)";
      faceGuide.style.boxShadow = "0 0 0 0 rgba(46,204,113,0)";
    }
  }
  function doFlash() {
    if (!screenFlash) return;
    screenFlash.style.opacity = "0.95";
    requestAnimationFrame(() => {
      setTimeout(() => {
        screenFlash.style.opacity = "0";
      }, 150);
    });
  }
  function cleanup() {
    document.body.style.overflow = prevOverflow || "";
    if (state.stream) state.stream.getTracks().forEach((t) => t.stop());
    if (state.rafId) cancelAnimationFrame(state.rafId);
    if (state.pollTimer) clearTimeout(state.pollTimer);
    root.innerHTML = "";
  }

  async function shotThreeFramesAndClose() {
    const blobs = [];
    for (let k = 0; k < 3; k++) {
      const w = video.videoWidth || 640,
        h = video.videoHeight || 480;
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d").drawImage(video, 0, 0, w, h);
      doFlash();
      /* eslint-disable no-await-in-loop */
      const blob = await new Promise((res) =>
        canvas.toBlob(res, "image/jpeg", 0.92)
      );
      blobs.push(blob);
      await new Promise((r) => setTimeout(r, 140));
      /* eslint-enable no-await-in-loop */
    }
    cleanup();
    window.dispatchEvent(
      new CustomEvent("camera:shot:login", { detail: { blobs } })
    );
  }

  // -------- Autocaptura estilo RENIEC --------
  async function pollFaceStability() {
    try {
      if (!state.needAuto || state.counting) return;
      if (!video || video.readyState < 2) return;

      // Captura ligera para V1 rápida (no bloquea UI)
      const w = Math.max(320, Math.min(480, video.videoWidth || 480));
      const h = Math.max(240, Math.min(360, video.videoHeight || 360));
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d").drawImage(video, 0, 0, w, h);
      const blob = await new Promise((res) =>
        canvas.toBlob(res, "image/jpeg", 0.75)
      );

      const desc = await raceTimeout(mpDescriptorFromBlob(blob), 800);
      const ok = Array.isArray(desc) && desc.length > 0;
      if (ok) {
        state.stableHits++;
        setGuideActive(true);
      } else {
        state.stableHits = 0;
        setGuideActive(false);
      }

      if (state.stableHits >= 4 && !state.counting) {
        state.counting = true;
        countdownBubble.style.display = "block";
        state.countdown = 3;
        countdownBubble.textContent = String(state.countdown);
        const tick = () => {
          if (!state.counting) return;
          if (state.countdown <= 1) {
            countdownBubble.style.display = "none";
            state.needAuto = false;
            shotThreeFramesAndClose();
            return;
          }
          state.countdown -= 1;
          countdownBubble.textContent = String(state.countdown);
          state.pollTimer = setTimeout(tick, 700);
        };
        state.pollTimer = setTimeout(tick, 700);
      }
    } catch {
      // ignora fallas puntuales
    }
  }

  function loop() {
    state.rafId = requestAnimationFrame(loop);
    if (!state.pollTimer) {
      state.pollTimer = setTimeout(() => {
        state.pollTimer = null;
        pollFaceStability();
      }, 300);
    }
  }

  btnCancel.onclick = () => cleanup();
  btnShot.onclick = () => {
    state.needAuto = false;
    shotThreeFramesAndClose().catch(() => cleanup());
  };

  (async () => {
    try {
      state.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
      });
      const v = $("#camVideoLogin");
      v.srcObject = state.stream;
      await v.play();
      loop();
    } catch (err) {
      console.error(err);
      showStatus("No se pudo abrir la cámara. Revisa permisos.", "error");
      cleanup();
    }
  })();
}

// ================= Estado =================
let rostroValidado = false;
let rostroFallido = false;

// Trae todo lo necesario (V1, V2, V3, foto_url)
async function fetchUsuario(dni) {
  const { data, error } = await supabase
    .from("usuarios")
    .select(
      "id, dni, nombre, foto_url, face_descriptor, face_threshold, face_descriptor_v3, face_descriptor_v2"
    )
    .eq("dni", dni)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// ================= Lógica de verificación =================
async function loginV3FromBlobs(blobs) {
  await ensureOnnxV3({ loadTimeoutMs: 3000 }).catch(() => null);
  const rs = await Promise.allSettled(
    blobs.map((b) => onnxDescriptorFromBlob(b, T_V3_BLOB))
  );
  const vecs = rs
    .filter((r) => r.status === "fulfilled" && Array.isArray(r.value))
    .map((r) => r.value);
  if (!vecs.length) return null;
  return vecs.length === 1 ? vecs[0] : avgVectors(vecs);
}
async function loginV2FromBlobs(blobs) {
  await ensureFaceApi({
    timeoutMs: 2500,
    baseUrl: "/libs/faceapi/models",
  }).catch(() => null);
  const rs = await Promise.allSettled(
    blobs.map((b) => faceApiDescriptorFromBlob(b, T_V2_BLOB))
  );
  const vecs = rs
    .filter((r) => r.status === "fulfilled" && Array.isArray(r.value))
    .map((r) => r.value);
  if (!vecs.length) return null;
  return vecs.length === 1 ? vecs[0] : avgVectors(vecs);
}
async function loginV1FromBlobs(blobs) {
  const rs = await Promise.allSettled(
    blobs.map((b) => mpDescriptorFromBlob(b))
  );
  const vecs = rs
    .filter((r) => r.status === "fulfilled" && Array.isArray(r.value))
    .map((r) => r.value);
  if (!vecs.length) return null;
  return vecs.length === 1 ? vecs[0] : avgVectors(vecs);
}

// Bootstrap: si V1 validó y existe foto_url, generamos y guardamos V3/V2 para próximos logins rápidos.
async function bootstrapV3V2IfNeeded(usuario, descLoginV3, descLoginV2) {
  if (!usuario?.id || !usuario?.foto_url) return;
  // V3
  try {
    const hasV3 = Array.isArray(parseVec(usuario.face_descriptor_v3));
    if (!hasV3) {
      const refV3 =
        descLoginV3 ||
        (await raceTimeout(
          onnxDescriptorFromUrl(usuario.foto_url, T_V3_URL),
          T_V3_URL
        ));
      if (Array.isArray(refV3)) updateFaceDescriptorV3(usuario.id, refV3);
    }
  } catch (e) {
    console.warn("bootstrap V3 skip:", e?.message || e);
  }
  // V2
  try {
    const hasV2 = Array.isArray(parseVec(usuario.face_descriptor_v2));
    if (!hasV2) {
      const refV2 =
        descLoginV2 ||
        (await raceTimeout(
          faceApiDescriptorFromUrl(usuario.foto_url, T_V2_URL),
          T_V2_URL
        ));
      if (Array.isArray(refV2)) updateFaceDescriptorV2(usuario.id, refV2);
    }
  } catch (e) {
    console.warn("bootstrap V2 skip:", e?.message || e);
  }
}

// ================= DOM Ready & Eventos =================
document.addEventListener("DOMContentLoaded", () => {
  const btnValidar = $("#btnValidar");
  const btnIngresar = $("#btnIngresar");
  const btnIngresarPin = $("#btnIngresarPin");
  const btnVolver = $("#btnVolver");
  const pinContainer = $("#pin-container");
  const dniInput = $("#dni");
  const pinInput = $("#pin");

  if (btnIngresar) btnIngresar.disabled = true;
  if (btnIngresarPin) btnIngresarPin.disabled = true;
  if (pinContainer) pinContainer.classList.add("hidden");
  showStatus("Ingrese su DNI y valide su rostro.", "info");

  btnVolver?.addEventListener("click", () => {
    window.location.href = "login.html";
  });

  dniInput?.addEventListener("input", (e) => {
    const cleaned = e.target.value.replace(/\D/g, "").slice(0, 8);
    if (e.target.value !== cleaned) e.target.value = cleaned;
    rostroValidado = false;
    rostroFallido = false;
    if (btnIngresar) btnIngresar.disabled = true;
    if (btnIngresarPin) btnIngresarPin.disabled = true;
    if (pinContainer) pinContainer.classList.add("hidden");
    showStatus(
      cleaned ? "DNI modificado. Valide el rostro." : "Ingrese su DNI.",
      cleaned ? "warn" : "info"
    );
  });

  // ------- Validar rostro (principal) -------
  btnValidar?.addEventListener("click", async () => {
    const dni = dniInput?.value.trim();
    if (!/^\d{8}$/.test(dni)) {
      showStatus("DNI inválido.", "error");
      return;
    }

    try {
      showStatus("Abriendo cámara...", "info");
      openCameraModalLogin();

      // Captura 3 fotos (evento del modal)
      const { blobs } = await new Promise((resolve, reject) => {
        const onShot = (ev) => {
          window.removeEventListener("camera:shot:login", onShot);
          const blobs = ev.detail?.blobs || [];
          if (!blobs.length) return reject(new Error("Captura cancelada"));
          resolve({ blobs });
        };
        window.addEventListener("camera:shot:login", onShot, { once: true });
        setTimeout(() => {
          window.removeEventListener("camera:shot:login", onShot);
          reject(new Error("Captura cancelada o expirada"));
        }, CAPTURE_MAX_MS);
      });

      showStatus("Procesando rostro...", "info");

      const usuario = await fetchUsuario(dni);
      if (!usuario) {
        rostroValidado = false;
        rostroFallido = true;
        btnIngresar && (btnIngresar.disabled = true);
        btnIngresarPin && (btnIngresarPin.disabled = false);
        pinContainer?.classList.remove("hidden");
        showStatus("❌ DNI no registrado.", "error");
        return;
      }

      // ============= V3 primero (DB -> foto_url) =============
      let descLoginV3 = await loginV3FromBlobs(blobs);
      if (Array.isArray(descLoginV3)) {
        const v3db = parseVec(usuario.face_descriptor_v3);
        if (Array.isArray(v3db) && v3db.length === descLoginV3.length) {
          const simV3 = onnxCosineSim(descLoginV3, v3db);
          if (simV3 >= V3_COS_MIN) {
            rostroValidado = true;
            rostroFallido = false;
            btnIngresar && (btnIngresar.disabled = false);
            btnIngresarPin && (btnIngresarPin.disabled = true);
            pinContainer?.classList.add("hidden");
            showStatus(
              `✅ Rostro válido (V3 directo, sim ${simV3.toFixed(3)}).`,
              "success"
            );
            return;
          }
        }
        // V3 con foto_url -> si valida, guardar V3
        if (usuario.foto_url) {
          try {
            const refV3 = await raceTimeout(
              onnxDescriptorFromUrl(usuario.foto_url, T_V3_URL),
              T_V3_URL
            );
            if (Array.isArray(refV3) && refV3.length === descLoginV3.length) {
              const simV3f = onnxCosineSim(descLoginV3, refV3);
              if (simV3f >= V3_COS_MIN) {
                updateFaceDescriptorV3(usuario.id, refV3);
                rostroValidado = true;
                rostroFallido = false;
                btnIngresar && (btnIngresar.disabled = false);
                btnIngresarPin && (btnIngresarPin.disabled = true);
                pinContainer?.classList.add("hidden");
                showStatus(
                  `✅ Rostro válido (V3 desde foto, sim ${simV3f.toFixed(3)}).`,
                  "success"
                );
                return;
              }
            }
          } catch (e) {
            console.warn("V3 foto_url falló:", e?.message || e);
          }
        }
      }

      // ============= V1 (LEGADO) si el usuario tiene vector en BD =============
      let descV1 = null;
      if (usuario.face_descriptor) {
        descV1 = await loginV1FromBlobs(blobs);
        if (Array.isArray(descV1)) {
          const refV1 = parseVec(usuario.face_descriptor);
          if (Array.isArray(refV1) && refV1.length === descV1.length) {
            const d = euclidean(descV1, refV1);
            const c = cosineSim(descV1, refV1);
            const TH = Number.isFinite(usuario.face_threshold)
              ? Number(usuario.face_threshold)
              : DEFAULTS?.threshold ?? V1_L2_DEFAULT;
            if (d < TH && c >= V1_COS_MIN) {
              // V1 validado ✅
              rostroValidado = true;
              rostroFallido = false;
              btnIngresar && (btnIngresar.disabled = false);
              btnIngresarPin && (btnIngresarPin.disabled = true);
              pinContainer?.classList.add("hidden");
              showStatus(
                `✅ Rostro válido (V1, L2 ${d.toFixed(3)}, cos ${c.toFixed(
                  3
                )}).`,
                "success"
              );

              // Bootstrap silencioso: preparar V3/V2 para la próxima
              // intentamos sacar también V2 del mismo set para reusar
              const maybeV2 = await loginV2FromBlobs(blobs).catch(() => null);
              await bootstrapV3V2IfNeeded(usuario, descLoginV3, maybeV2);
              return;
            }
          }
        }
      }

      // ============= V2 (face-api) como último intento =============
      try {
        const descLoginV2 = await loginV2FromBlobs(blobs);
        if (Array.isArray(descLoginV2)) {
          let okV2 = false;
          const refV2db = parseVec(usuario.face_descriptor_v2);
          if (Array.isArray(refV2db) && refV2db.length === descLoginV2.length) {
            const d2 = faceApiDistance(descLoginV2, refV2db);
            okV2 = d2 < V2_L2_MAX;
          } else if (usuario.foto_url) {
            try {
              const refV2url = await raceTimeout(
                faceApiDescriptorFromUrl(usuario.foto_url, T_V2_URL),
                T_V2_URL
              );
              if (
                Array.isArray(refV2url) &&
                refV2url.length === descLoginV2.length
              ) {
                const d2u = faceApiDistance(descLoginV2, refV2url);
                okV2 = d2u < V2_L2_MAX;
                if (okV2) updateFaceDescriptorV2(usuario.id, refV2url); // guardamos para la próxima
              }
            } catch (e) {
              console.warn("V2 foto_url falló:", e?.message || e);
            }
          }

          if (okV2) {
            rostroValidado = true;
            rostroFallido = false;
            btnIngresar && (btnIngresar.disabled = false);
            btnIngresarPin && (btnIngresarPin.disabled = true);
            pinContainer?.classList.add("hidden");
            showStatus(`✅ Rostro válido (V2).`, "success");

            // Si V3 no estaba y tenemos foto_url, intenta bootstrap de V3
            if (!parseVec(usuario.face_descriptor_v3) && usuario.foto_url) {
              try {
                const refV3 = await raceTimeout(
                  onnxDescriptorFromUrl(usuario.foto_url, T_V3_URL),
                  T_V3_URL
                );
                if (Array.isArray(refV3))
                  updateFaceDescriptorV3(usuario.id, refV3);
              } catch {}
            }
            return;
          }
        }
      } catch (e) {
        console.warn("V2 skip:", e?.message || e);
      }

      // ============= Fallback: PIN =============
      rostroValidado = false;
      rostroFallido = true;
      btnIngresar && (btnIngresar.disabled = true);
      btnIngresarPin && (btnIngresarPin.disabled = false);
      pinContainer?.classList.remove("hidden");
      pinInput?.focus();
      showStatus(
        "❌ No coincide con el DNI. Use PIN o intente nuevamente.",
        "error"
      );
    } catch (e) {
      console.error(e);
      rostroValidado = false;
      rostroFallido = true;
      btnIngresar && (btnIngresar.disabled = true);
      btnIngresarPin && (btnIngresarPin.disabled = false);
      pinContainer?.classList.remove("hidden");
      showStatus(`❌ Error en validación facial: ${e.message}`, "error");
    }
  });

  // ------- Ingresar (rostro OK) -------
  $("#btnIngresar")?.addEventListener("click", async () => {
    const dni = $("#dni")?.value.trim();
    if (!/^\d{8}$/.test(dni)) return showStatus("DNI inválido.", "error");
    if (!rostroValidado) return showStatus("Valide el rostro primero.", "warn");

    try {
      const { data: usuario, error } = await supabase
        .from("usuarios")
        .select("*")
        .eq("dni", dni)
        .maybeSingle();
      if (error) throw error;
      if (!usuario) return showStatus("❌ DNI no registrado.", "error");

      localStorage.setItem("agente", JSON.stringify(usuario));
      showStatus("Ingreso correcto. Redirigiendo...", "success");
      setTimeout(
        () => (window.location.href = "../html/dashboard-age.html"),
        400
      );
    } catch (e) {
      console.error(e);
      showStatus("❌ Error al verificar usuario.", "error");
    }
  });

  // ------- Ingresar con PIN (fallback) -------
  $("#btnIngresarPin")?.addEventListener("click", async () => {
    const dni = $("#dni")?.value.trim();
    const pin = $("#pin")?.value.trim();
    if (!/^\d{8}$/.test(dni)) return showStatus("DNI inválido.", "error");
    if (!rostroFallido)
      return showStatus("El PIN solo se usa si falló el rostro.", "warn");
    if (!/^\d{4}$/.test(pin))
      return showStatus("PIN inválido (4 dígitos).", "error");
    if (pin !== dni.slice(-4)) return showStatus("PIN incorrecto.", "error");

    try {
      const { data: usuario, error } = await supabase
        .from("usuarios")
        .select("*")
        .eq("dni", dni)
        .maybeSingle();
      if (error) throw error;
      if (!usuario) return showStatus("❌ DNI no registrado.", "error");

      localStorage.setItem("agente", JSON.stringify(usuario));
      showStatus("Acceso concedido. Redirigiendo...", "success");
      setTimeout(
        () => (window.location.href = "../html/dashboard-age.html"),
        400
      );
    } catch (e) {
      console.error(e);
      showStatus("❌ Error al verificar usuario.", "error");
    }
  });
});
// FIN login-agente.js
// ---------- FIN DE ARCHIVO ----------
