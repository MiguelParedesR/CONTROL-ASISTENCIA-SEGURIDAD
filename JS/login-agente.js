// /js/login-agente.js
import { CFG, supabase } from "../config.js";

const $ = (s) => document.querySelector(s);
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

// ---------- Helpers CompreFace ----------
async function cfRecognize(blob) {
  // Enviar como archivo con nombre y extensión .jpg (requerido por CompreFace)
  const file = new File([blob], `probe_${Date.now()}.jpg`, { type: "image/jpeg" });

  const fd = new FormData();
  fd.append("file", file);
  fd.append("limit", "1");
  fd.append("det_prob_threshold", "0.7");

  const r = await fetch(`${CFG.COMPREFACE_URL}/api/v1/recognition/recognize`, {
    method: "POST",
    headers: { "x-api-key": CFG.COMPREFACE_API_KEY },
    body: fd
  });

  const text = await r.text(); // leemos siempre para poder mostrar detalle si hay error
  if (!r.ok) {
    throw new Error(`Recognize error ${r.status}: ${text.slice(0, 500)}`);
  }
  try { return JSON.parse(text); } catch { return { raw: text }; }
}

function bestSubject(json) {
  const r = json?.result?.[0]?.subjects?.[0];
  return r ? { subject: r.subject, similarity: r.similarity } : null;
}

// ---------- Modal de cámara (1 foto) con autocaptura ----------
function openCameraModalLogin() {
  // Crea contenedor si no existe
  let root = document.getElementById("camera-modal-root");
  if (!root) {
    root = document.createElement("div");
    root.id = "camera-modal-root";
    document.body.appendChild(root);
  }

  // Bloquear scroll del fondo (mejor UX en móvil)
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";

  root.innerHTML = `
    <div class="cam-backdrop" style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);z-index:9999;">
      <div class="cam-dialog" role="dialog" aria-modal="true" style="position:relative;background:#fff;width:360px;max-width:92vw;border-radius:14px;padding:12px;display:grid;gap:.5rem;text-align:center;">
        <h3 style="margin:6px 0 2px">Validación facial</h3>
        <p class="cam-hint" style="margin:0 8px 6px;color:#333;font-size:.95rem">Coloca tu rostro centrado dentro del círculo</p>
        <div class="face-guide" style="position:absolute;left:50%;top:120px;transform:translateX(-50%);width:220px;height:220px;border:2px dashed rgba(255,255,255,0.95);border-radius:999px;pointer-events:none;"></div>
        <div id="countdownBubble" style="position:absolute;left:50%;top:120px;transform:translate(-50%,-60%);font-size:2.2rem;font-weight:700;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.5);display:none;">3</div>
        <video id="camVideoLogin" autoplay playsinline style="width:100%;border-radius:10px;background:#000"></video>
        <canvas id="camCanvasLogin" style="display:none;"></canvas>
        <div class="cam-actions" style="display:flex;gap:.5rem;justify-content:center;">
          <button id="btnShotLogin" type="button">Tomar foto</button>
          <button id="btnCancelLogin" type="button">Cancelar</button>
        </div>
        <small id="autoHint" style="color:#666;margin-top:-4px;">Se autocapturará cuando el rostro esté centrado</small>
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

  function cleanup() {
    // restaurar scroll
    document.body.style.overflow = prevOverflow || "";
    if (state.stream) state.stream.getTracks().forEach(t => t.stop());
    if (state.rafId) cancelAnimationFrame(state.rafId);
    if (state.pollTimer) clearTimeout(state.pollTimer);
    root.innerHTML = "";
  }

  btnCancel.onclick = () => cleanup();

  btnShot.onclick = async () => {
    const w = video.videoWidth || 640, h = video.videoHeight || 480;
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").drawImage(video, 0, 0, w, h);
    const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.92));
    cleanup();
    window.dispatchEvent(new CustomEvent("camera:shot:login", { detail: { blob } }));
  };

  async function start() {
    try {
      state.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" } });
      video.srcObject = state.stream;
      await video.play();
    } catch (err) {
      console.error(err);
      showStatus("No se pudo abrir la cámara. Revisa permisos.", "error");
      cleanup();
      return;
    }

    // Si FaceDetector no está disponible, dejamos solo captura manual
    if (!("FaceDetector" in window)) return;

    // Iniciar detección periódica y countdown condicionado
    state.detector = new FaceDetector({ fastMode: true });
    const poll = async () => {
      if (!state.stream) return;

      try {
        const faces = await state.detector.detect(video);
        const face = faces?.[0];
        const vrect = video.getBoundingClientRect();
        const grect = faceGuide.getBoundingClientRect();

        if (face) {
          // Coordenadas del bounding box relativas al video (FaceDetector suele devolver en espacio del elemento)
          const bb = face.boundingBox;
          const cx = bb.x + bb.width / 2;
          const cy = bb.y + bb.height / 2;

          // Centro y radio de la guía en coords del video (convertimos del viewport restando el offset del video)
          const gx = (grect.left - vrect.left) + grect.width / 2;
          const gy = (grect.top - vrect.top) + grect.height / 2;
          const radius = grect.width / 2;

          const dx = cx - gx, dy = cy - gy;
          const dist = Math.sqrt(dx*dx + dy*dy);
          const faceFits = bb.width > radius * 0.8 && bb.width < radius * 1.4; // tamaño aproximado
          const centered = dist < radius * 0.55;

          if (centered && faceFits) {
            // iniciar o continuar conteo
            if (!state.counting) {
              state.counting = true;
              state.count = 3;
              countdownBubble.style.display = "block";
              countdownBubble.textContent = String(state.count);
              const tick = () => {
                if (!state.counting) return;
                state.count -= 1;
                if (state.count > 0) {
                  countdownBubble.textContent = String(state.count);
                  setTimeout(tick, 1000);
                } else {
                  // Capturar
                  const w = video.videoWidth || 640, h = video.videoHeight || 480;
                  canvas.width = w; canvas.height = h;
                  canvas.getContext("2d").drawImage(video, 0, 0, w, h);
                  canvas.toBlob((blob) => {
                    cleanup();
                    window.dispatchEvent(new CustomEvent("camera:shot:login", { detail: { blob } }));
                  }, "image/jpeg", 0.92);
                }
              };
              setTimeout(tick, 1000);
            }
          } else {
            // resetear conteo si se salió del centro
            if (state.counting) {
              state.counting = false;
              countdownBubble.style.display = "none";
            }
          }
        } else {
          if (state.counting) {
            state.counting = false;
            countdownBubble.style.display = "none";
          }
        }
      } catch (e) {
        // Si la detección falla, no interrumpe el flujo; queda el botón manual
        // console.warn("FaceDetector detect error:", e);
      }

      state.pollTimer = setTimeout(() => { state.rafId = requestAnimationFrame(poll); }, 250);
    };

    state.rafId = requestAnimationFrame(poll);
  }

  start();
}

// ---------- Estado ----------
let rostroValidado = false;
let rostroFallido = false;

document.addEventListener("DOMContentLoaded", () => {
  const btnValidar = $("#btnValidar");
  const btnIngresar = $("#btnIngresar");
  const btnIngresarPin = $("#btnIngresarPin");
  const pinContainer = $("#pin-container");
  const dniInput = $("#dni");
  const pinInput = $("#pin");

  if (btnIngresar) btnIngresar.disabled = true;
  if (btnIngresarPin) btnIngresarPin.disabled = true;
  if (pinContainer) pinContainer.classList.add("hidden");
  showStatus("Ingrese su DNI y valide su rostro.", "info");

  dniInput?.addEventListener("input", (e) => {
    const cleaned = e.target.value.replace(/\D/g, "").slice(0, 8);
    if (e.target.value !== cleaned) e.target.value = cleaned;
    rostroValidado = false; rostroFallido = false;
    if (btnIngresar) btnIngresar.disabled = true;
    if (btnIngresarPin) btnIngresarPin.disabled = true;
    if (pinContainer) pinContainer.classList.add("hidden");
    showStatus(cleaned ? "DNI modificado. Valide el rostro." : "Ingrese su DNI.", cleaned ? "warn" : "info");
  });

  // ------- Validar rostro con CompreFace (con modal de cámara y autocaptura) -------
  btnValidar?.addEventListener("click", async () => {
    const dni = dniInput?.value.trim();
    if (!/^\d{8}$/.test(dni)) { showStatus("DNI inválido.", "error"); return; }

    try {
      showStatus("Abriendo cámara...", "info");
      openCameraModalLogin();

      // Espera a que el modal dispare un frame (auto o manual)
      const blob = await new Promise((resolve, reject) => {
        const onShot = (ev) => {
          window.removeEventListener("camera:shot:login", onShot);
          resolve(ev.detail?.blob);
        };
        window.addEventListener("camera:shot:login", onShot, { once: true });
        setTimeout(() => {
          window.removeEventListener("camera:shot:login", onShot);
          reject(new Error("Captura cancelada o expirada"));
        }, 70000);
      });

      if (!blob) throw new Error("No se obtuvo la foto");

      showStatus("Validando rostro...", "info");
      const data = await cfRecognize(blob);
      const best = bestSubject(data);

      if (best && best.subject === dni && best.similarity >= 0.85) {
        rostroValidado = true; rostroFallido = false;
        if (btnIngresar) btnIngresar.disabled = false;
        if (btnIngresarPin) btnIngresarPin.disabled = true;
        pinContainer?.classList.add("hidden");
        showStatus(`✅ Rostro válido (${(best.similarity*100).toFixed(1)}%).`, "success");
      } else {
        rostroValidado = false; rostroFallido = true;
        if (btnIngresar) btnIngresar.disabled = true;
        if (btnIngresarPin) btnIngresarPin.disabled = false;
        pinContainer?.classList.remove("hidden");
        pinInput?.focus();
        if (best) {
          showStatus(`❌ No coincide con el DNI. Detectado: ${best.subject} (${(best.similarity*100).toFixed(1)}%). Usa PIN o intenta nuevamente.`, "error");
        } else {
          showStatus("❌ No se detectó rostro. Intenta de nuevo con buena luz y rostro centrado.", "error");
        }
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
  btnIngresarPin?.addEventListener("click", async () => {
    const dni = dniInput?.value.trim();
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
// ---------- FIN DE ARCHIVO ----------
