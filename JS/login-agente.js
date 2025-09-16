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
  const fd = new FormData();
  fd.append("file", blob);
  fd.append("limit", "1");
  fd.append("det_prob_threshold", "0.7");

  const r = await fetch(`${CFG.COMPREFACE_URL}/api/v1/recognition/recognize`, {
    method: "POST",
    headers: { "x-api-key": CFG.COMPREFACE_API_KEY },
    body: fd
  });
  if (!r.ok) {
    const t = await r.text();
    throw new Error(`Recognize error ${r.status}: ${t}`);
  }
  return r.json();
}

function bestSubject(json) {
  const r = json?.result?.[0]?.subjects?.[0];
  return r ? { subject: r.subject, similarity: r.similarity } : null;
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

  // ------- Validar rostro con CompreFace -------
  btnValidar?.addEventListener("click", async () => {
    const dni = dniInput?.value.trim();
    if (!/^\d{8}$/.test(dni)) { showStatus("DNI inválido.", "error"); return; }

    // Abrir cámara, tomar 1 foto y reconocer
    try {
      showStatus("Abriendo cámara...", "info");
      const video = document.createElement("video");
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" } });
      video.srcObject = stream; await video.play();
      await new Promise(res => { if (video.readyState >= 2) res(); else video.onloadedmetadata = res; });

      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth || 640; canvas.height = video.videoHeight || 480;
      canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.92));

      // Cerrar cámara
      stream.getTracks().forEach(t => t.stop());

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
        showStatus("❌ No se reconoció el DNI ingresado. Use PIN de respaldo.", "error");
      }
    } catch (e) {
      console.error(e);
      rostroValidado = false; rostroFallido = true;
      if (btnIngresar) btnIngresar.disabled = true;
      if (btnIngresarPin) btnIngresarPin.disabled = false;
      pinContainer?.classList.remove("hidden");
      showStatus("❌ Error en validación facial. Use PIN o intente nuevamente.", "error");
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
    const pin = pinInput?.value.trim();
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