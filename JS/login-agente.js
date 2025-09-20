// /js/login-agente.js
import { CFG, supabase } from "../config.js";
import { ensureFaceModels, descriptorFromBlob, euclidean, avgVectors, DEFAULTS } from "./face-embed.js";

/**
 * Notas rápidas:
 * - El log "INFO: Created TensorFlow Lite XNNPACK delegate for CPU." es normal (del runtime WASM).
 * - Este login hace ráfaga de 3 fotos, promedia y además evalúa cada frame por separado.
 * - Se añade "flash de pantalla" (pantallazo blanco) para ayudar con poca luz y un ligero post-proceso del snapshot.
 * - Umbral suavizado + verificación por distancia euclidiana y distancia coseno para mayor robustez.
 */

// Precarga en background (evita “Cargando modelos...” al pulsar)
const MODELS_READY = ensureFaceModels().catch(e => console.error("Precarga modelos falló:", e));

// ---------- Helpers UI ----------
const $ = (s) => document.querySelector(s);
function showStatus(text = "", type = "info") {
  const el = $("#statusMessage") || (() => {
    const c = document.querySelector(".login-container") || document.body;
    const d = document.createElement("div");
    d.id = "statusMessage";
    d.setAttribute("aria-live", "polite");
    d.style.marginTop = "12px";
    c.appendChild(d);
    return d;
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

// ---------- Sonido corto ----------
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

// ---------- Modal de cámara (ráfaga + flash de pantalla) ----------
function openCameraModalLogin() {
  let root = document.getElementById("camera-modal-root");
  if (!root) { root = document.createElement("div"); root.id = "camera-modal-root"; document.body.appendChild(root); }

  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";

  root.innerHTML = `
    <div class="cam-backdrop" style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);z-index:9999;">
      <div class="cam-dialog" role="dialog" aria-modal="true" style="position:relative;background:#fff;width:380px;max-width:94vw;border-radius:14px;padding:12px;display:grid;gap:.5rem;text-align:center;overflow:hidden;">
        <h3 style="margin:6px 0 2px">Validación facial</h3>
        <p class="cam-hint" style="margin:0 8px 6px;color:#333;font-size:.95rem">Coloca tu rostro centrado dentro del círculo</p>

        <!-- Círculo guía -->
        <div class="face-guide" style="position:absolute;left:50%;top:120px;transform:translateX(-50%);width:230px;height:230px;border:2px dashed rgba(255,255,255,0.95);border-radius:999px;pointer-events:none;box-shadow:0 0 0 0 rgba(46,204,113,0);z-index:3;"></div>
        <div id="countdownBubble" style="position:absolute;left:50%;top:120px;transform:translate(-50%,-60%);font-size:2.2rem;font-weight:700;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.5);display:none;z-index:4;">3</div>

        <video id="camVideoLogin" autoplay playsinline style="width:100%;border-radius:10px;background:#000;z-index:1;"></video>
        <canvas id="camCanvasLogin" style="display:none;"></canvas>

        <div class="cam-actions" style="display:flex;gap:.5rem;justify-content:center;z-index:2;">
          <button id="btnShotLogin" type="button">Tomar foto</button>
          <button id="btnFlashToggle" type="button" aria-pressed="true" title="Activar/Desactivar flash de pantalla">Flash: ON</button>
          <button id="btnCancelLogin" type="button">Cancelar</button>
        </div>
        <small id="autoHint" style="color:#666;margin-top:-4px;z-index:2;">Se autocapturará cuando el rostro esté centrado</small>

        <!-- Flash de pantalla -->
        <div id="screenFlash" style="position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;transition:opacity .1s;z-index:5;"></div>
      </div>
    </div>
  `;

  const state = {
    stream: null,
    counting: false,
    count: 3,
    detector: null,
    rafId: null,
    pollTimer: null,
    flashEnabled: true,
    enhanceCapture: true,   // leve brillo/contraste/saturación en snapshot
    burstCount: 3,
    burstIntervalMs: 120,
  };

  const video = $("#camVideoLogin");
  const canvas = $("#camCanvasLogin");
  const faceGuide = root.querySelector(".face-guide");
  const countdownBubble = $("#countdownBubble");
  const btnCancel = $("#btnCancelLogin");
  const btnShot = $("#btnShotLogin");
  const btnFlashToggle = $("#btnFlashToggle");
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

  function setFlash(on) {
    state.flashEnabled = !!on;
    btnFlashToggle.textContent = `Flash: ${state.flashEnabled ? "ON" : "OFF"}`;
    btnFlashToggle.setAttribute("aria-pressed", state.flashEnabled ? "true" : "false");
  }

  btnFlashToggle.onclick = () => setFlash(!state.flashEnabled);

  function cleanup() {
    document.body.style.overflow = prevOverflow || "";
    if (state.stream) state.stream.getTracks().forEach(t => t.stop());
    if (state.rafId) cancelAnimationFrame(state.rafId);
    if (state.pollTimer) clearTimeout(state.pollTimer);
    root.innerHTML = "";
  }

  // Captura ráfaga -> array de blobs
  async function captureBurst() {
    const w = video.videoWidth || 640, h = video.videoHeight || 480;
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: false });
    if (state.enhanceCapture) {
      try { ctx.filter = "brightness(1.18) contrast(1.06) saturate(1.05)"; } catch (_) {}
    } else {
      try { ctx.filter = "none"; } catch (_) {}
    }

    const blobs = [];
    for (let i = 0; i < state.burstCount; i++) {
      ctx.drawImage(video, 0, 0, w, h);
      // eslint-disable-next-line no-await-in-loop
      const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.92));
      blobs.push(blob);
      if (i < state.burstCount - 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise(r => setTimeout(r, state.burstIntervalMs));
      }
    }
    return blobs;
  }

  btnCancel.onclick = () => cleanup();

  // Captura manual
  btnShot.onclick = async () => {
    // Pantallazo blanco corto
    if (state.flashEnabled) {
      screenFlash.style.opacity = "1";
      await new Promise(r => setTimeout(r, 200));
    }
    const blobs = await captureBurst();
    screenFlash.style.opacity = "0";
    cleanup();
    window.dispatchEvent(new CustomEvent("camera:shot:login", { detail: { blobs, blob: blobs?.[0] || null } }));
  };

  async function start() {
    try {
      state.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 768 },
          height: { ideal: 576 }
        }
      });
      video.srcObject = state.stream;
      await video.play();
    } catch (err) {
      console.error(err);
      showStatus("No se pudo abrir la cámara. Revisa permisos.", "error");
      cleanup();
      return;
    }

    // Autocaptura con FaceDetector si está disponible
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
              const tick = async () => {
                if (!state.counting) return;
                state.count -= 1;
                if (state.count > 0) {
                  countdownBubble.textContent = String(state.count);
                  playBeep();
                  setTimeout(tick, 700);
                } else {
                  playBeep(1200, 0.2, 0.25);
                  // Pantallazo + ráfaga
                  if (state.flashEnabled) {
                    screenFlash.style.opacity = "1";
                    await new Promise(r => setTimeout(r, 200));
                  }
                  const blobs = await captureBurst();
                  screenFlash.style.opacity = "0";
                  cleanup();
                  window.dispatchEvent(new CustomEvent("camera:shot:login", { detail: { blobs, blob: blobs?.[0] || null } }));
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

// ---------- Distancias y normalizaciones ----------
function normalizeDescriptor(d) {
  try {
    let arr = d;
    if (typeof d === "string") arr = JSON.parse(d);
    if (!Array.isArray(arr)) return null;
    const nums = arr.map((x) => Number(x)).filter((n) => Number.isFinite(n));
    return nums.length ? nums : null;
  } catch (_e) {
    return null;
  }
}

// Min euclidiana considerando espejo horizontal
function minDistWithMirror(a, b) {
  const d1 = euclidean(a, b);
  const mirrored = a.slice();
  for (let i = 0; i < mirrored.length; i += 2) mirrored[i] = -mirrored[i];
  const d2 = euclidean(mirrored, b);
  return Math.min(d1, d2);
}

// Distancia coseno (0=idéntico, 2=opuesto si vector doble; usamos [0..2], normalmente ~0..0.5)
function cosineDistance(a, b) {
  if (!a || !b || a.length !== b.length) return 1e9;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const av = a[i], bv = b[i];
    dot += av * bv;
    na += av * av;
    nb += bv * bv;
  }
  na = Math.sqrt(na) || 1;
  nb = Math.sqrt(nb) || 1;
  const cos = dot / (na * nb);
  return 1 - cos; // 0 = igual, mayor = más distinto
}

async function fetchUsuario(dni) {
  const { data, error } = await supabase
    .from("usuarios")
    .select("id, dni, nombre, face_descriptor")
    .eq("dni", dni)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// ---------- Estado ----------
let rostroValidado = false;
let rostroFallido = false;

// ---------- Main ----------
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
      await MODELS_READY.catch(() => ensureFaceModels()); // por si falló la precarga

      showStatus("Abriendo cámara...", "info");
      openCameraModalLogin();

      const { blobs, blob } = await new Promise((resolve, reject) => {
        const onShot = (ev) => {
          window.removeEventListener("camera:shot:login", onShot);
          resolve({ blobs: ev.detail?.blobs, blob: ev.detail?.blob });
        };
        window.addEventListener("camera:shot:login", onShot, { once: true });
        setTimeout(() => {
          window.removeEventListener("camera:shot:login", onShot);
          reject(new Error("Captura cancelada o expirada"));
        }, 45000);
      });

      const shots = (Array.isArray(blobs) && blobs.length) ? blobs : (blob ? [blob] : []);
      if (!shots.length) throw new Error("No se obtuvo la(s) foto(s)");

      showStatus("Procesando rostro...", "info");

      // 1) Calcula descriptores de la ráfaga
      const results = await Promise.allSettled(shots.map(b => descriptorFromBlob(b)));
      const descs = results
        .filter(r => r.status === "fulfilled" && Array.isArray(r.value))
        .map(r => r.value);

      if (!descs.length) {
        rostroValidado = false; rostroFallido = true;
        if (btnIngresar) btnIngresar.disabled = true;
        if (btnIngresarPin) btnIngresarPin.disabled = false;
        pinContainer?.classList.remove("hidden");
        showStatus("❌ No se detectó rostro. Intenta de nuevo con buena luz y rostro centrado.", "error");
        return;
      }

      // 2) Promedio de la ráfaga (robustez)
      const descLoginAvg = descs.length > 1 ? avgVectors(descs) : descs[0];

      // 3) Busca usuario y vector guardado
      const usuario = await fetchUsuario(dni);
      if (!usuario) {
        rostroValidado = false; rostroFallido = true;
        if (btnIngresar) btnIngresar.disabled = true;
        if (btnIngresarPin) btnIngresarPin.disabled = false;
        pinContainer?.classList.remove("hidden");
        showStatus("❌ DNI no registrado.", "error");
        return;
      }
      const stored = normalizeDescriptor(usuario.face_descriptor);
      if (!stored || !stored.length) {
        rostroValidado = false; rostroFallido = true;
        if (btnIngresar) btnIngresar.disabled = true;
        if (btnIngresarPin) btnIngresarPin.disabled = false;
        pinContainer?.classList.remove("hidden");
        showStatus("❌ Usuario sin vector facial. Use PIN o vuelva a registrar rostro.", "error");
        return;
      }
      if (stored.length !== descLoginAvg.length) {
        console.warn("Longitudes distintas. login:", descLoginAvg.length, "db:", stored.length);
        rostroValidado = false; rostroFallido = true;
        if (btnIngresar) btnIngresar.disabled = true;
        if (btnIngresarPin) btnIngresarPin.disabled = false;
        pinContainer?.classList.remove("hidden");
        showStatus("❌ Vector facial incompatible con el formato actual. Vuelva a registrar el rostro.", "error");
        return;
      }

      // 4) Distancias (min por frame + promedio) con espejo y coseno
      const HARD_TH = DEFAULTS.threshold || 0.28;
      const SOFT_TH = Math.max(HARD_TH, 0.42);    // tolerante a luz/pose
      const COS_TH  = 0.12;                      // coseno: más pequeño = más parecido

      const euclPerFrame = descs.map(d => minDistWithMirror(d, stored));
      const euclAvg = minDistWithMirror(descLoginAvg, stored);
      const euclMin = Math.min(...euclPerFrame, euclAvg);

      // Distancia coseno (probamos sin espejo porque el espejo ya se modeló en euclidiana)
      const cosPerFrame = descs.map(d => cosineDistance(d, stored));
      const cosAvg = cosineDistance(descLoginAvg, stored);
      const cosMin = Math.min(...cosPerFrame, cosAvg);

      console.log("[LoginFace] eucl:", euclPerFrame.map(x=>x.toFixed(4)), "avg=", euclAvg.toFixed(4), "min=", euclMin.toFixed(4),
                  "cos:", cosPerFrame.map(x=>x.toFixed(4)), "avg=", cosAvg.toFixed(4), "min=", cosMin.toFixed(4),
                  "TH(eucl)=", SOFT_TH, "TH(cos)=", COS_TH);

      const passEucl = euclMin < SOFT_TH;
      const passCos  = cosMin  < COS_TH;

      // 5) Decisión
      if (passEucl || passCos) {
        rostroValidado = true; rostroFallido = false;
        if (btnIngresar) btnIngresar.disabled = false;
        if (btnIngresarPin) btnIngresarPin.disabled = true;
        pinContainer?.classList.add("hidden");
        const score = Math.max(0, 1 - Math.min(euclMin, cosMin));
        showStatus(`✅ Rostro válido (confianza ${(score*100).toFixed(1)}%).`, "success");
      } else {
        // Fallback adicional: si la mejor distancia está "cerca" del umbral, sugiere repetir con cara más al centro
        const near = euclMin < (SOFT_TH + 0.08) || cosMin < (COS_TH + 0.05);
        rostroValidado = false; rostroFallido = true;
        if (btnIngresar) btnIngresar.disabled = true;
        if (btnIngresarPin) btnIngresarPin.disabled = false;
        pinContainer?.classList.remove("hidden");
        pinInput?.focus();
        showStatus(near
          ? "❌ Casi coincide. Intente nuevamente: luz frontal, cara centrada, sin girar la cabeza."
          : "❌ No coincide con el DNI. Use PIN o intente nuevamente.", "error");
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
  btnIngresar?.addEventListener("click", async () => {
    const dni = dniInput?.value.trim();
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
      setTimeout(() => (window.location.href = "../html/dashboard-age.html"), 400);
    } catch (e) {
      console.error(e);
      showStatus("❌ Error al verificar usuario.", "error");
    }
  });

  // ------- Ingresar con PIN (fallback) -------
  btnIngresarPin?.addEventListener("click", async () => {
    const dni = dniInput?.value.trim();
    const pin = $("#pin")?.value.trim();
    if (!/^\d{8}$/.test(dni)) return showStatus("DNI inválido.", "error");
    if (!rostroFallido) return showStatus("El PIN solo se usa si falló el rostro.", "warn");
    if (!/^\d{4}$/.test(pin)) return showStatus("PIN inválido (4 dígitos).", "error");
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
      setTimeout(() => (window.location.href = "../html/dashboard-age.html"), 400);
    } catch (e) {
      console.error(e);
      showStatus("❌ Error al verificar usuario.", "error");
    }
  });
});

// ---------- FIN DE ARCHIVO ----------
