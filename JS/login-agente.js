// /js/login-agente.js
// ============================================================
// Login de agente con doble motor de validación:
//  - V1: tu descriptor XY (MediaPipe Landmarker) -> rápido / compatible.
//  - V2 fallback: face-api.js (TFJS) 128D -> robusto (sin re-matricular).
// Mantiene flujos PIN, UI, y agrega logs/estados claros.
// ============================================================

import { CFG, supabase } from "../config.js";
import {
  ensureFaceModels,
  descriptorFromBlob,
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

// Precarga V1 en background
ensureFaceModels().catch(e => console.error('Precarga modelos (V1) falló:', e));

const $ = (s) => document.querySelector(s);

// ---- UI de estado ----
function showStatus(text = "", type = "info") {
  const el = $("#statusMessage") || (() => {
    const c = document.querySelector(".login-container") || document.body;
    const d = document.createElement("div");
    d.id = "statusMessage"; d.setAttribute("aria-live", "polite");
    d.style.marginTop = "12px"; c.appendChild(d); return d;
  })();
  el.textContent = text;
  el.style.padding = "8px"; el.style.borderRadius = "6px";
  const styles = {
    success: ["#155724", "#d4edda"],
    error: ["#721c24", "#f8d7da"],
    warn: ["#856404", "#fff3cd"],
    info: ["#0c5460", "#d1ecf1"],
  };
  const [color, bg] = styles[type] || styles.info;
  el.style.color = color; el.style.background = bg;
}

// ---- Sonidito ----
let __audioCtx = null;
async function playBeep(freq = 880, dur = 0.15, vol = 0.2) {
  try {
    __audioCtx = __audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (__audioCtx.state === "suspended") await __audioCtx.resume();
    const osc = __audioCtx.createOscillator();
    const gain = __audioCtx.createGain();
    osc.frequency.value = freq;
    gain.gain.value = vol;
    osc.connect(gain);
    gain.connect(__audioCtx.destination);
    osc.start();
    setTimeout(() => {
      gain.gain.exponentialRampToValueAtTime(0.0001, __audioCtx.currentTime + 0.05);
      osc.stop(__audioCtx.currentTime + 0.05);
    }, dur * 1000);
  } catch (_) {}
}

// ---- Modal de cámara (con FLASH) ----
function openCameraModalLogin() {
  let root = document.getElementById("camera-modal-root");
  if (!root) { root = document.createElement("div"); root.id = "camera-modal-root"; document.body.appendChild(root); }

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

  const state = { stream: null, counting: false, count: 3, detector: null, rafId: null, pollTimer: null };
  const video = $("#camVideoLogin");
  const canvas = $("#camCanvasLogin");
  const faceGuide = root.querySelector(".face-guide");
  const countdownBubble = $("#countdownBubble");
  const btnCancel = $("#btnCancelLogin");
  const btnShot = $("#btnShotLogin");
  const screenFlash = $("#screenFlash");

  function setGuideActive(active) {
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
      setTimeout(() => { screenFlash.style.opacity = "0"; }, 150);
    });
  }
  function cleanup() {
    document.body.style.overflow = prevOverflow || "";
    if (state.stream) state.stream.getTracks().forEach(t => t.stop());
    if (state.rafId) cancelAnimationFrame(state.rafId);
    if (state.pollTimer) clearTimeout(state.pollTimer);
    root.innerHTML = "";
  }

  async function shotThreeFramesAndClose() {
    const blobs = [];
    for (let k=0; k<3; k++) {
      const w = video.videoWidth || 640, h = video.videoHeight || 480;
      canvas.width = w; canvas.height = h;
      canvas.getContext("2d").drawImage(video, 0, 0, w, h);
      doFlash();
      /* eslint-disable no-await-in-loop */
      const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.92));
      blobs.push(blob);
      await new Promise(r => setTimeout(r, 140));
      /* eslint-enable no-await-in-loop */
    }
    cleanup();
    window.dispatchEvent(new CustomEvent("camera:shot:login", { detail: { blobs } }));
  }

  btnCancel.onclick = () => cleanup();
  btnShot.onclick = () => { shotThreeFramesAndClose().catch(()=>cleanup()); };

  async function start() {
    try {
      state.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }
      });
      video.srcObject = state.stream;
      await video.play();
    } catch (err) {
      console.error(err);
      showStatus("No se pudo abrir la cámara. Revisa permisos.", "error");
      cleanup();
      return;
    }

    if (!("FaceDetector" in window)) return;

    state.detector = new FaceDetector({ fastMode: true });
    const poll = async () => {
      if (!state.stream) return;
      try {
        const faces = await state.detector.detect(video);
        const face = faces?.[0];
        const vrect = video.getBoundingClientRect();
        const grect = faceGuide.getBoundingClientRect();

        if (face) {
          const bb = face.boundingBox;
          const cx = bb.x + bb.width / 2;
          const cy = bb.y + bb.height / 2;
          const gx = (grect.left - vrect.left) + grect.width / 2;
          const gy = (grect.top - vrect.top) + grect.height / 2;
          const radius = grect.width / 2;
          const dx = cx - gx, dy = cy - gy;
          const dist = Math.sqrt(dx*dx + dy*dy);
          const faceFits = bb.width > radius * 0.8 && bb.width < radius * 1.4;
          const centered = dist < radius * 0.55;

          if (centered && faceFits) {
            setGuideActive(true);
            if (!state.counting) {
              state.counting = true; state.count = 3;
              countdownBubble.style.display = "block";
              countdownBubble.textContent = String(state.count);
              playBeep();
              const tick = () => {
                if (!state.counting) return;
                state.count -= 1;
                if (state.count > 0) {
                  countdownBubble.textContent = String(state.count);
                  playBeep();
                  setTimeout(tick, 700);
                } else {
                  playBeep(1200, 0.2, 0.25);
                  shotThreeFramesAndClose().catch(()=>cleanup());
                }
              };
              setTimeout(tick, 700);
            }
          } else {
            setGuideActive(false);
            if (state.counting) { state.counting = false; countdownBubble.style.display = "none"; }
          }
        } else {
          setGuideActive(false);
          if (state.counting) { state.counting = false; countdownBubble.style.display = "none"; }
        }
      } catch (_) {}
      state.pollTimer = setTimeout(() => { state.rafId = requestAnimationFrame(poll); }, 220);
    };
    state.rafId = requestAnimationFrame(poll);
  }
  start();
}

// ---------- Estado ----------
let rostroValidado = false;
let rostroFallido = false;

async function fetchUsuario(dni) {
  const { data, error } = await supabase
    .from("usuarios")
    .select("id, dni, nombre, foto_url, face_descriptor, face_threshold, face_descriptor_v2")
    .eq("dni", dni)
    .maybeSingle();
  if (error) throw error;
  return data;
}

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

  btnVolver?.addEventListener("click", () => { window.location.href = "login.html"; });

  dniInput?.addEventListener("input", (e) => {
    const cleaned = e.target.value.replace(/\D/g, "").slice(0, 8);
    if (e.target.value !== cleaned) e.target.value = cleaned;
    rostroValidado = false; rostroFallido = false;
    if (btnIngresar) btnIngresar.disabled = true;
    if (btnIngresarPin) btnIngresarPin.disabled = true;
    if (pinContainer) pinContainer.classList.add("hidden");
    showStatus(cleaned ? "DNI modificado. Valide el rostro." : "Ingrese su DNI.", cleaned ? "warn" : "info");
  });

  // ------- Validar rostro -------
  btnValidar?.addEventListener("click", async () => {
    const dni = dniInput?.value.trim();
    if (!/^\d{8}$/.test(dni)) { showStatus("DNI inválido.", "error"); return; }

    try {
      showStatus("Cargando modelos...", "info");
      await ensureFaceModels();

      showStatus("Abriendo cámara...", "info");
      openCameraModalLogin();

      const { descLoginV1, used } = await new Promise((resolve, reject) => {
        const onShot = async (ev) => {
          window.removeEventListener("camera:shot:login", onShot);
          const blobs = ev.detail?.blobs || [];
          if (!blobs.length) return reject(new Error("Captura cancelada"));
          try {
            const results = await Promise.allSettled(blobs.map(b => descriptorFromBlob(b)));
            const descs = results
              .filter(r => r.status === 'fulfilled' && Array.isArray(r.value))
              .map(r => r.value);
            if (!descs.length) throw new Error("No se detectó rostro.");
            const avg = descs.length === 1 ? descs[0] : avgVectors(descs);
            resolve({ descLoginV1: avg, used: descs.length });
          } catch (err) { reject(err); }
        };
        window.addEventListener("camera:shot:login", onShot, { once: true });
        setTimeout(() => {
          window.removeEventListener("camera:shot:login", onShot);
          reject(new Error("Captura cancelada o expirada"));
        }, 48000);
      });

      showStatus("Procesando rostro...", "info");

      const usuario = await fetchUsuario(dni);
      if (!usuario) {
        rostroValidado = false; rostroFallido = true;
        if (btnIngresar) btnIngresar.disabled = true;
        if (btnIngresarPin) btnIngresarPin.disabled = false;
        pinContainer?.classList.remove("hidden");
        showStatus("❌ DNI no registrado.", "error");
        return;
      }
      if (!usuario.face_descriptor) {
        rostroValidado = false; rostroFallido = true;
        if (btnIngresar) btnIngresar.disabled = true;
        if (btnIngresarPin) btnIngresarPin.disabled = false;
        pinContainer?.classList.remove("hidden");
        showStatus("❌ Usuario sin vector facial V1. Use PIN o vuelva a registrar rostro.", "error");
        return;
      }

      // ---- Motor V1 (tu método)
      const dist = euclidean(descLoginV1, usuario.face_descriptor);
      const cos  = cosineSim(descLoginV1, usuario.face_descriptor);
      const TH   = Number.isFinite(usuario.face_threshold) ? Number(usuario.face_threshold) : DEFAULTS.threshold;
      const COS_MIN = 0.92; // ligeramente más permisivo para reducir FN

      console.debug("[FaceLogin/V1] frames =", used, "dist =", dist, "cos =", cos, "TH =", TH);

      if (dist < TH && cos >= COS_MIN) {
        rostroValidado = true; rostroFallido = false;
        if (btnIngresar) btnIngresar.disabled = false;
        if (btnIngresarPin) btnIngresarPin.disabled = true;
        pinContainer?.classList.add("hidden");
        const conf = Math.max(0, (TH - dist) / (TH + 1e-9));
        showStatus(`✅ Rostro válido (V1, ${(conf*100).toFixed(1)}% conf.).`, "success");
        return;
      }

      // ---- Fallback V2 (face-api.js) SIN re-matricular
      showStatus("Verificación avanzada…", "info");
      await ensureFaceApi();

      // 1) Embedding de referencia:
      let refV2 = Array.isArray(usuario.face_descriptor_v2) ? usuario.face_descriptor_v2 : null;
      if (!refV2 && usuario.foto_url) {
        try {
          refV2 = await faceApiDescriptorFromUrl(usuario.foto_url);
          // Guardar si la columna existe (si no existe, supabase dará error => lo ignoramos)
          if (refV2 && typeof usuario.face_descriptor_v2 !== "undefined") {
            await supabase.from("usuarios")
              .update({ face_descriptor_v2: refV2 })
              .eq("id", usuario.id);
          }
        } catch (e) {
          console.warn("No se pudo computar ref V2 desde foto_url:", e?.message || e);
        }
      }

      // 2) Embedding del login (promedio 3 frames)
      const { descLoginV2 } = await new Promise((resolve, reject) => {
        const onShot = async (ev) => {
          window.removeEventListener("camera:shot:login", onShot);
          const blobs = ev.detail?.blobs || [];
          if (!blobs.length) return reject(new Error("Captura cancelada"));
          try {
            const results = await Promise.allSettled(blobs.map(b => faceApiDescriptorFromBlob(b)));
            const descs = results
              .filter(r => r.status === 'fulfilled' && Array.isArray(r.value))
              .map(r => r.value);
            if (!descs.length) throw new Error("No se detectó rostro (V2).");
            const avg = descs.length === 1 ? descs[0] : avgVectors(descs);
            resolve({ descLoginV2: avg });
          } catch (err) { reject(err); }
        };
        // Reutilizamos la misma cámara con otro “shot” (el modal sigue abierto un instante)
        window.addEventListener("camera:shot:login", onShot, { once: true });
        // Disparo automático (sin countdown) para ahorrar tiempo:
        document.querySelector("#btnShotLogin")?.click();
        setTimeout(() => {
          window.removeEventListener("camera:shot:login", onShot);
          reject(new Error("Captura V2 cancelada/expirada"));
        }, 20000);
      });

      let accepted = false;
      if (refV2 && descLoginV2) {
        const d2 = faceApiDistance(descLoginV2, refV2);
        // FaceNet/Face-API recomendación típica: < ~0.6
        const TH_V2 = 0.58;
        console.debug("[FaceLogin/V2] dist =", d2, "TH_V2 =", TH_V2);
        if (d2 < TH_V2) accepted = true;
      }

      if (accepted) {
        rostroValidado = true; rostroFallido = false;
        if (btnIngresar) btnIngresar.disabled = false;
        if (btnIngresarPin) btnIngresarPin.disabled = true;
        pinContainer?.classList.add("hidden");
        showStatus("✅ Rostro válido (verificación avanzada).", "success");
      } else {
        rostroValidado = false; rostroFallido = true;
        if (btnIngresar) btnIngresar.disabled = true;
        if (btnIngresarPin) btnIngresarPin.disabled = false;
        pinContainer?.classList.remove("hidden");
        pinInput?.focus();
        showStatus("❌ No coincide con el DNI. Use PIN o intente nuevamente.", "error");
      }
    } catch (e) {
      console.error(e);
      rostroValidado = false; rostroFallido = true;
      if (btnIngresar) btnIngresar.disabled = true;
      if (btnIngresarPin) btnIngresarPin.disabled = false;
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
      const { data: usuario, error } = await supabase.from("usuarios").select("*").eq("dni", dni).maybeSingle();
      if (error) throw error;
      if (!usuario) return showStatus("❌ DNI no registrado.", "error");

      localStorage.setItem("agente", JSON.stringify(usuario));
      showStatus("Ingreso correcto. Redirigiendo...", "success");
      setTimeout(() => (window.location.href = "../html/dashboard-age.html"), 400);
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
    if (!rostroFallido) return showStatus("El PIN solo se usa si falló el rostro.", "warn");
    if (!/^\d{4}$/.test(pin)) return showStatus("PIN inválido (4 dígitos).", "error");
    if (pin !== dni.slice(-4)) return showStatus("PIN incorrecto.", "error");

    try {
      const { data: usuario, error } = await supabase.from("usuarios").select("*").eq("dni", dni).maybeSingle();
      if (error) throw error;
      if (!usuario) return showStatus("❌ DNI no registrado.", "error");

      localStorage.setItem("agente", JSON.stringify(usuario));
      showStatus("Acceso concedido. Redirigiendo...", "success");
      setTimeout(() => (window.location.href = "../html/dashboard-age.html"), 400);
    } catch (e) {
      console.error(e);
      showStatus("❌ Error al verificar usuario.", "error");
    }
  });
});
