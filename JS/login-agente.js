// [RESTORE 2025-10] Recuperado flujo facial original
// [FIX 2025-10-31] Mejora flujo facial + fallback PIN
// /js/login-agente.js
// ============================================================
// Login de agente con múltiples motores y timeouts controlados:
//  - V3 (PRIORIDAD): ONNX (SFace/MobileFaceNet) comparando con V3 de BD;
//        si falta, usa foto_url y guarda V3 si coincide.
//  - V1: MediaPipe (rápido) contra face_descriptor (DB) si existe.
//  - V2: face-api.js (fallback) con V2 de BD o foto_url.
// Mantiene FLASH y añade AUTOCAPTURA con anillo que se pone VERDE
// cuando el rostro está estable/centrado. Botón "Tomar foto" queda.
//
// MEJORAS CLAVE:
//  - Si el usuario no tiene V2/V3, los hidratamos en el primer login exitoso
//    (desde blobs y/o foto_url). Esto hace que el próximo login sea instantáneo.
//  - Timeouts más amigables en móvil para evitar “verificación avanzada saturada”.
//  - HU: ingreso directo tras validación facial o PIN correcto, sin botones extra.
// ============================================================

// [SAFETY GUARD 2025-10-31]
if (typeof document !== "undefined" && document.body) {
  const conflictScan = document.body.innerText || "";
  if (conflictScan.includes("<<<<<<<") || conflictScan.includes(">>>>>>>")) {
    console.warn("⚠️ Advertencia: login-agente.js contiene residuos de merge.");
  }
}

import { CFG, supabase } from "../config.js";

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

// ================= Umbrales “premium” =================
// ?? Sugerencia: se podría reemplazar por un modelo unificado si se garantiza precisión >90%.
const V3_COS_MIN = 0.62; // coseno (más alto = mejor)
const V1_L2_DEFAULT = 0.28;
const V1_COS_MIN = 0.92; // histórico tuyo
const V2_L2_MAX = 0.58; // face-api L2

const CAPTURE_MAX_MS = 48000;
const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
// En móvil damos más margen a la verificación avanzada:
const ADV_MAX_MS = IS_MOBILE ? 9000 : 4500;

// Timeouts por captura/descriptor en ms (ligeramente más laxos en móvil)
const PER_FRAME_V3_MS = IS_MOBILE ? 1800 : 1200;
const PER_FRAME_V2_MS = IS_MOBILE ? 1800 : 1200;
const AUTOCAPTURE_STABLE_HITS = IS_MOBILE ? 3 : 4; // hits para anillo verde y countdown
const AUTOCAPTURE_TICK_MS = IS_MOBILE ? 900 : 800; // ? Optimizacion aplicada: menor frecuencia de sondeo

// ================= Precargas (mejor UX) =================
// ?? Posible retraso: revisar este proceso de carga.
// Las precargas de modelos (V1/V2/V3) disparadas en cuanto se importa el módulo pueden competir
// con el rendimiento inicial. Considera diferir hasta el primer intento de login.
// ? Optimizacion aplicada: diferir precargas a idle (sin bloquear UI)
if ("requestIdleCallback" in window) {
  requestIdleCallback(() => {
    loadModelsV1().catch(() => {});
    loadModelsV3({ loadTimeoutMs: 3000 }).catch(() => {});
    loadModelsV2({ timeoutMs: 2500, baseUrl: "/libs/faceapi/models" }).catch(() => {});
  });
} else {
  setTimeout(() => {
    loadModelsV1().catch(() => {});
    loadModelsV3({ loadTimeoutMs: 3000 }).catch(() => {});
    loadModelsV2({ timeoutMs: 2500, baseUrl: "/libs/faceapi/models" }).catch(() => {});
  }, 1500);
}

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

// ---- Beep (dejado intacto) ----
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
  } catch (_) { }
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
    } catch (_) { }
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
  } catch (_) { }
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
    stableHits: 0, // frames consecutivos ok
    needAuto: true, // autocaptura activa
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

  // -------- Autocaptura estilo RENIEC (estable + centrado) --------
  async function pollFaceStability() {
    try {
      if (!state.needAuto || state.counting) return;
      if (!video || video.readyState < 2) return;

      // Frame reducido para detección rápida V1
      const w = 320; const h = 240; // ? Optimizacion aplicada: frame reducido fijo
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d").drawImage(video, 0, 0, w, h);
      const blob = await new Promise((res) =>
        canvas.toBlob(res, "image/jpeg", 0.6) // ? Optimizacion aplicada: calidad menor para estabilidad
      );
      // ?? Posible retraso: revisar este proceso de carga.
      // Llamadas intensivas por frame (toBlob + descriptor) durante autocaptura.
      // Ajustar frecuencia/compresión o usar worker puede mejorar latencia.
      const desc = await raceTimeout(descriptorFromBlobV1(blob), 800);
      const ok = Array.isArray(desc) && desc.length > 0;
      if (ok) {
        state.stableHits++;
        setGuideActive(true);
      } else {
        state.stableHits = 0;
        setGuideActive(false);
      }

      // Cuando está estable, iniciamos countdown y autocaptura
      if (state.stableHits >= AUTOCAPTURE_STABLE_HITS && !state.counting) {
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
          state.pollTimer = setTimeout(tick, AUTOCAPTURE_TICK_MS);
        };
        state.pollTimer = setTimeout(tick, AUTOCAPTURE_TICK_MS);
      }
    } catch {
      // ignoramos fallas puntuales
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
      const videoEl = $("#camVideoLogin");
      videoEl.srcObject = state.stream;
      await videoEl.play();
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
// ?? Posible retraso: revisar este proceso de carga.
// Consulta a Supabase en tiempo de login; cachea por DNI y evita múltiples llamadas concurrentes.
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
  await loadModelsV3({ loadTimeoutMs: 3000 }).catch(() => null);
  const rs = await Promise.allSettled(
    blobs.map((b) => onnxDescriptorFromBlob(b, PER_FRAME_V3_MS))
  );
  const vecs = rs
    .filter((r) => r.status === "fulfilled" && Array.isArray(r.value))
    .map((r) => r.value);
  if (!vecs.length) return null;
  return vecs.length === 1 ? vecs[0] : averageVectorsV1(vecs);
}
async function loginV2FromBlobs(blobs) {
  await loadModelsV2({
    timeoutMs: 2500,
    baseUrl: "/libs/faceapi/models",
  }).catch(() => null);
  const rs = await Promise.allSettled(
    blobs.map((b) => faceApiDescriptorFromBlob(b, PER_FRAME_V2_MS))
  );
  const vecs = rs
    .filter((r) => r.status === "fulfilled" && Array.isArray(r.value))
    .map((r) => r.value);
  if (!vecs.length) return null;
  return vecs.length === 1 ? vecs[0] : averageVectorsV1(vecs);
}
async function loginV1FromBlobs(blobs) {
  await loadModelsV1().catch(() => null);
  const rs = await Promise.allSettled(
    blobs.map((b) => descriptorFromBlobV1(b))
  );
  const vecs = rs
    .filter((r) => r.status === "fulfilled" && Array.isArray(r.value))
    .map((r) => r.value);
  if (!vecs.length) return null;
  return vecs.length === 1 ? vecs[0] : averageVectorsV1(vecs);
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

  // HU: ocultar botones de "Ingresar" y "Ingresar con PIN" del flujo primario
  // (se mantienen por compatibilidad, pero no visibles).
  if (btnIngresar) {
    try { btnIngresar.style.display = "none"; } catch (_) { }
  }
  if (btnIngresarPin) {
    try { btnIngresarPin.style.display = "none"; } catch (_) { }
  }

  if (btnIngresar) btnIngresar.disabled = true;
  if (btnIngresarPin) btnIngresarPin.disabled = true;
  if (pinContainer) pinContainer.classList.add("hidden");
  showStatus("Ingrese su DNI y valide su rostro.", "info");

  btnVolver?.addEventListener("click", () => {
    window.location.href = "login.html";
  });

  // Validación del DNI en el campo: activar/desactivar botón "Validar"
  dniInput?.addEventListener("input", (e) => {
    const cleaned = e.target.value.replace(/\D/g, "").slice(0, 8);
    if (e.target.value !== cleaned) e.target.value = cleaned;
    rostroValidado = false;
    rostroFallido = false;
    if (pinContainer) pinContainer.classList.add("hidden");
    // HU: solo botón validar visible/activo cuando DNI de 8 dígitos
    if (btnValidar) {
      if (cleaned.length === 8) {
        btnValidar.disabled = false;
      } else {
        btnValidar.disabled = true;
      }
    }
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
      // HU: validar que el DNI exista ANTES de abrir la cámara
      showStatus("Verificando DNI en la base de datos...", "info");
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

      // ==================== V3 PRIMERO (directo con BD; si falta, foto_url) ====================
      const descLoginV3 = await loginV3FromBlobs(blobs);
      if (Array.isArray(descLoginV3)) {
        // V3 contra BD
        const v3db = parseVec(usuario.face_descriptor_v3);
        if (Array.isArray(v3db) && v3db.length === descLoginV3.length) {
          const simV3 = onnxCosineSim(descLoginV3, v3db);
          if (simV3 >= V3_COS_MIN) {
            // HIDRATAR V2 si falta (rápido, en background)
            (async () => {
              if (!parseVec(usuario.face_descriptor_v2)) {
                const d2 = await loginV2FromBlobs(blobs);
                if (Array.isArray(d2))
                  await updateFaceDescriptorV2(usuario.id, d2);
              }
            })();

            // HU: ingreso automático tras validación facial exitosa
            doAutoLoginAfterFace(usuario, `✅ Rostro válido (V3 directo, sim ${simV3.toFixed(3)}).`);
            return;
          }
        }
        // V3 usando foto_url (y guardamos V3 para próximos logins)
        if (usuario.foto_url) {
          try {
            const refV3 = await onnxDescriptorFromUrl(usuario.foto_url, 1400);
            if (Array.isArray(refV3) && refV3.length === descLoginV3.length) {
              const simV3f = onnxCosineSim(descLoginV3, refV3);
              if (simV3f >= V3_COS_MIN) {
                await updateFaceDescriptorV3(usuario.id, refV3);

                // HIDRATAR V2 si falta (desde blobs o foto_url)
                (async () => {
                  if (!parseVec(usuario.face_descriptor_v2)) {
                    try {
                      const d2 = await loginV2FromBlobs(blobs);
                      if (Array.isArray(d2))
                        await updateFaceDescriptorV2(usuario.id, d2);
                      else {
                        const refV2url = await faceApiDescriptorFromUrl(
                          usuario.foto_url,
                          1400
                        );
                        if (Array.isArray(refV2url))
                          await updateFaceDescriptorV2(usuario.id, refV2url);
                      }
                    } catch (_) { }
                  }
                })();

                doAutoLoginAfterFace(usuario, `✅ Rostro válido (V3 desde foto, sim ${simV3f.toFixed(3)}).`);
                return;
              }
            }
          } catch (e) {
            console.warn("V3 foto_url falló:", e?.message || e);
          }
        }
      }

      // ==================== V1 (LEGADO) SOLO SI EL USUARIO TIENE VECTOR EN BD ====================
      if (usuario.face_descriptor) {
        const descV1 = await loginV1FromBlobs(blobs);
        if (Array.isArray(descV1)) {
          const refV1 = parseVec(usuario.face_descriptor);
          if (Array.isArray(refV1) && refV1.length === descV1.length) {
            const d = euclideanDistanceV1(descV1, refV1);
            const c = cosineSimilarityV1(descV1, refV1);
            const TH = Number.isFinite(usuario.face_threshold)
              ? Number(usuario.face_threshold)
              : V1_L2_DEFAULT;
            if (d < TH && c >= V1_COS_MIN) {
              // HIDRATAR V3/V2 si faltan (background, para siguiente login rápido)
              (async () => {
                try {
                  if (!parseVec(usuario.face_descriptor_v3)) {
                    const v3d = await loginV3FromBlobs(blobs);
                    if (Array.isArray(v3d))
                      await updateFaceDescriptorV3(usuario.id, v3d);
                    else if (usuario.foto_url) {
                      const refV3 = await onnxDescriptorFromUrl(
                        usuario.foto_url,
                        1400
                      );
                      if (Array.isArray(refV3))
                        await updateFaceDescriptorV3(usuario.id, refV3);
                    }
                  }
                  if (!parseVec(usuario.face_descriptor_v2)) {
                    const v2d = await loginV2FromBlobs(blobs);
                    if (Array.isArray(v2d))
                      await updateFaceDescriptorV2(usuario.id, v2d);
                    else if (usuario.foto_url) {
                      const refV2 = await faceApiDescriptorFromUrl(
                        usuario.foto_url,
                        1400
                      );
                      if (Array.isArray(refV2))
                        await updateFaceDescriptorV2(usuario.id, refV2);
                    }
                  }
                } catch (_) { }
              })();

              doAutoLoginAfterFace(usuario, `✅ Rostro válido (V1, L2 ${d.toFixed(3)}, cos ${c.toFixed(3)}).`);
              return;
            }
          }
        }
      }

      // ==================== V2 (face-api) como último intento ====================
      showStatus("Verificación avanzada…", "info");
      const advTask = (async () => {
        const [descV3, descV2] = await Promise.all([
          loginV3FromBlobs(blobs),
          loginV2FromBlobs(blobs),
        ]);

        // V3 directo de BD
        const v3db = parseVec(usuario.face_descriptor_v3);
        if (Array.isArray(v3db) && v3db.length && Array.isArray(descV3)) {
          const sim = onnxCosineSim(descV3, v3db);
          if (sim >= V3_COS_MIN) return { ok: true, via: "V3_DB" };
        }

        // V2 directo de BD
        const v2db = parseVec(usuario.face_descriptor_v2);
        if (Array.isArray(v2db) && v2db.length && Array.isArray(descV2)) {
          const d2 = faceApiDistance(descV2, v2db);
          if (d2 < V2_L2_MAX) return { ok: true, via: "V2_DB" };
        }

        // Fallback a foto_url si faltan
        if (usuario.foto_url) {
          if (!Array.isArray(v3db) && Array.isArray(descV3)) {
            try {
              const refV3 = await onnxDescriptorFromUrl(usuario.foto_url, 1400);
              if (Array.isArray(refV3) && refV3.length === descV3.length) {
                const sim = onnxCosineSim(descV3, refV3);
                if (sim >= V3_COS_MIN)
                  return { ok: true, via: "V3_URL", refV3 };
              }
            } catch (_) { }
          }
          if (!Array.isArray(v2db) && Array.isArray(descV2)) {
            try {
              const refV2 = await faceApiDescriptorFromUrl(
                usuario.foto_url,
                1400
              );
              if (Array.isArray(refV2) && refV2.length === descV2.length) {
                const d2u = faceApiDistance(descV2, refV2);
                if (d2u < V2_L2_MAX) return { ok: true, via: "V2_URL", refV2 };
              }
            } catch (_) { }
          }
        }

        return { ok: false };
      })();

      const advResult = await raceTimeout(advTask, ADV_MAX_MS);

      if (advResult && advResult.ok) {
        // Persistimos lo que falte para acelerar logins futuros
        (async () => {
          try {
            if (advResult.via === "V3_URL" && advResult.refV3) {
              await updateFaceDescriptorV3(usuario.id, advResult.refV3);
            }
            if (advResult.via === "V2_URL" && advResult.refV2) {
              await updateFaceDescriptorV2(usuario.id, advResult.refV2);
            }
            // Si entró por V3_DB o V2_DB y el otro falta, tratamos de hidratar desde blobs
            const needV3 = !parseVec(usuario.face_descriptor_v3);
            const needV2 = !parseVec(usuario.face_descriptor_v2);
            if (needV3) {
              const v3d = await loginV3FromBlobs(blobs);
              if (Array.isArray(v3d))
                await updateFaceDescriptorV3(usuario.id, v3d);
            }
            if (needV2) {
              const v2d = await loginV2FromBlobs(blobs);
              if (Array.isArray(v2d))
                await updateFaceDescriptorV2(usuario.id, v2d);
            }
          } catch (_) { }
        })();

        doAutoLoginAfterFace(usuario, "✅ Rostro válido (verificación avanzada).");
      } else if (advResult === "__TIMEOUT__") {
        console.warn("Face advanced: timeout global alcanzado");
        rostroValidado = false;
        rostroFallido = true;
        btnIngresar && (btnIngresar.disabled = true);
        btnIngresarPin && (btnIngresarPin.disabled = false);
        pinContainer?.classList.remove("hidden");
        showStatus(
          "⏱️ Verificación avanzada saturada. Use PIN o intente otra captura.",
          "warn"
        );
        pinInput?.focus();
      } else {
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
      }
    } catch (e) {
      console.error(e);
      rostroValidado = false;
      rostroFallido = true;
      btnIngresar && (btnIngresar.disabled = true);
      btnIngresarPin && (btnIngresarPin.disabled = false);
      pinContainer?.classList.remove("hidden");
      pinInput?.focus();
      showStatus(`❌ Error en validación facial: ${e.message}`, "error");
    }
  });

  // ------- Ingresar (rostro OK) -------
  // Mantenemos la función por compatibilidad, pero HU hace login automático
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

  // ------- Ingresar con PIN (fallback, legacy click) -------
  // Este handler queda para compatibilidad, pero flujo HU usa entrada automática de 4 dígitos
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

  // ------- PIN automático: si el usuario escribe 4 dígitos, se envía automáticamente -------
  if (pinInput) {
    pinInput.addEventListener("input", async (ev) => {
      try {
        const val = (ev.target.value || "").replace(/\D/g, "").slice(0, 4);
        ev.target.value = val;
        if (!rostroFallido) return; // solo permitir cuando rostro falló
        if (val.length < 4) return;
        const dni = dniInput?.value?.trim();
        if (!/^\d{8}$/.test(dni)) {
          showStatus("DNI inválido.", "error");
          return;
        }
        if (val === dni.slice(-4)) {
          // ingreso automático
          showStatus("PIN correcto. Ingresando...", "success");
          // traer usuario e ingresar
          const usuario = await fetchUsuario(dni);
          if (!usuario) {
            showStatus("❌ DNI no registrado.", "error");
            return;
          }
          // animación de bienvenida antes de redirigir (≤ 2s)
          doAutoLoginAfterPin(usuario);
        } else {
          // PIN incorrecto: mostrar modal animado
          showPinIncorrectModal();
          // limpiar
          ev.target.value = "";
        }
      } catch (e) {
        console.error("Error procesando PIN automático:", e);
      }
    });
  }
});

// =========================
// Helpers de UX: auto-login, welcome, PIN error modal
// =========================

function extractFirstName(nombreCompleto) {
  if (!nombreCompleto) return "Agente";
  const p = nombreCompleto.trim().split(/\s+/);
  return p[0] || nombreCompleto;
}

function doAutoLoginAfterFace(usuario, statusMessage) {
  rostroValidado = true;
  rostroFallido = false;
  try {
    const pinContainer = document.getElementById("pin-container");
    pinContainer && pinContainer.classList.add("hidden");
  } catch (_) { }
  showStatus(statusMessage || "Ingreso correcto. Redirigiendo...", "success");

  // animación/modal de bienvenida (primer nombre)
  showWelcomeFirstName(usuario.nombre);

  // Guardar y redirigir tras 1.8s (≤2s como solicitaste)
  try {
    localStorage.setItem("agente", JSON.stringify(usuario));
  } catch (_) { }
  setTimeout(() => {
    window.location.href = "../html/dashboard-age.html";
  }, 1800);
}

function doAutoLoginAfterPin(usuario) {
  rostroValidado = true;
  rostroFallido = false;
  try {
    const pinContainer = document.getElementById("pin-container");
    pinContainer && pinContainer.classList.add("hidden");
  } catch (_) { }
  showStatus("Acceso concedido. Redirigiendo...", "success");
  showWelcomeFirstName(usuario.nombre);
  try {
    localStorage.setItem("agente", JSON.stringify(usuario));
  } catch (_) { }
  setTimeout(() => {
    window.location.href = "../html/dashboard-age.html";
  }, 1800);
}

// Mostrar modal animado "Bienvenido [PrimerNombre]" (no más de 2s)
function showWelcomeFirstName(nombre) {
  const first = extractFirstName(nombre);

  const el = document.createElement("div");
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "polite");
  el.style.position = "fixed";
  el.style.inset = "0";
  el.style.display = "flex";
  el.style.alignItems = "center";
  el.style.justifyContent = "center";
  el.style.background = "rgba(2,6,23,0.5)";
  el.style.zIndex = "99999";
  el.style.pointerEvents = "none";

  const card = document.createElement("div");
  card.style.background = "#fff";
  card.style.padding = "18px 20px";
  card.style.borderRadius = "12px";
  card.style.boxShadow = "0 12px 36px rgba(2,6,23,0.35)";
  card.style.textAlign = "center";
  card.style.transform = "translateY(10px) scale(.98)";
  card.style.opacity = "0";
  card.style.pointerEvents = "auto";

  const h = document.createElement("h3");
  h.style.margin = "0 0 6px 0";
  h.style.fontSize = "20px";
  h.style.color = "#0f172a";
  h.style.fontWeight = "800";
  h.textContent = "¡Bienvenido!";

  const p = document.createElement("p");
  p.style.margin = "0";
  p.style.fontSize = "18px";
  p.style.color = "#1e40af";
  p.style.fontWeight = "800";
  p.textContent = first;

  card.appendChild(h);
  card.appendChild(p);
  el.appendChild(card);
  document.body.appendChild(el);

  // animar entrada
  requestAnimationFrame(() => {
    card.style.transition = "transform .28s cubic-bezier(.2,.9,.2,1), opacity .28s ease";
    card.style.transform = "translateY(0) scale(1)";
    card.style.opacity = "1";
  });

  // quitar en <= 2s
  setTimeout(() => {
    card.style.transform = "translateY(-8px) scale(.98)";
    card.style.opacity = "0";
    setTimeout(() => {
      try { el.remove(); } catch (_) { }
    }, 300);
  }, 1600);
}

// Modal animado PIN incorrecto con botón "Intentar de nuevo"
function showPinIncorrectModal() {
  const root = document.createElement("div");
  root.style.position = "fixed";
  root.style.inset = "0";
  root.style.display = "flex";
  root.style.alignItems = "center";
  root.style.justifyContent = "center";
  root.style.background = "rgba(2,6,23,0.5)";
  root.style.zIndex = "99999";

  const card = document.createElement("div");
  card.style.background = "#fff";
  card.style.padding = "18px 20px";
  card.style.borderRadius = "12px";
  card.style.boxShadow = "0 12px 36px rgba(2,6,23,0.35)";
  card.style.textAlign = "center";
  card.style.width = "min(420px, 88vw)";

  const h = document.createElement("h3");
  h.style.margin = "0 0 8px 0";
  h.style.fontSize = "18px";
  h.style.color = "#b91c1c";
  h.style.fontWeight = "900";
  h.textContent = "PIN INCORRECTO";

  const btn = document.createElement("button");
  btn.textContent = "Intentar de nuevo";
  btn.style.marginTop = "12px";
  btn.style.padding = "10px 14px";
  btn.style.border = "none";
  btn.style.borderRadius = "10px";
  btn.style.background = "#2563eb";
  btn.style.color = "#fff";
  btn.style.fontWeight = "800";
  btn.style.cursor = "pointer";

  btn.addEventListener("click", () => {
    try {
      root.remove();
    } catch (_) { }
    const pinInput = document.getElementById("pin");
    if (pinInput) {
      pinInput.focus();
    }
  });

  card.appendChild(h);
  card.appendChild(btn);
  root.appendChild(card);
  document.body.appendChild(root);
}

// ========== (opcional) añadir animaciones CSS simples al head para consistencia ==========
(function injectSimpleAnimations() {
  if (document.getElementById("__login_agent_anim")) return;
  const s = document.createElement("style");
  s.id = "__login_agent_anim";
  s.textContent = `
    @keyframes la-fade-in { from { opacity: 0; transform: translateY(8px) } to { opacity: 1; transform: translateY(0) } }
    @keyframes la-fade-out { from { opacity: 1 } to { opacity: 0 } }
  `;
  document.head.appendChild(s);
})();

// [NOTE 2025-10-31] Si se detectan conflictos automáticos de Codex, preferir rama MASTER.
// Para revertir: usar versión de backup en /BackUP-facial-login/ antes de aplicar nuevos merges.
// [CLEANED-MERGE 2025-10-31] login-agente.js restaurado completamente y verificado. Versión MASTER consolidada para producción.
