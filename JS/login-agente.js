// login-agente.js (V3-first local match)
import { CFG, supabase } from "../config.js";
import { ensureFaceModels, descriptorFromBlob } from "./face-embed.js";

// ======== Ajustes/umbrales ========
// V3 (SFace): similitud coseno. A mayor, mejor. 0.62 suele ir bien (ajústalo si quieres).
const SIM_V3_MIN = 0.62;

// V1 (face_descriptor double[] legacy): normalmente se usaba distancia L2. Si el usuario
// tiene face_threshold numérico, lo respetamos para V1 como "máxima distancia".
const V1_FALLBACK_L2_DEFAULT = 0.28;

// ======== Helpers UI ========
const $ = (s) => document.querySelector(s);
function setStatus(msg, kind = "info") {
  const el = $("#statusFaceLogin");
  if (!el) return;
  el.textContent = msg;
  el.className = "";
  el.classList.add(kind); // .ok .warn .err en tu CSS
}

// ======== Helpers vectoriales ========
function parseVec(maybe) {
  if (!maybe) return null;
  if (Array.isArray(maybe)) return maybe.map(Number);
  if (typeof maybe === "string") {
    // 1) JSON: "[-0.1,0.2,...]"
    try {
      const j = JSON.parse(maybe);
      if (Array.isArray(j)) return j.map(Number);
    } catch (_) {}
    // 2) Postgres array: "{-0.1,0.2,...}"
    if (maybe.startsWith("{") && maybe.endsWith("}")) {
      const inner = maybe.slice(1, -1);
      if (!inner.trim()) return [];
      return inner.split(",").map((x) => Number(x));
    }
  }
  // 3) Supabase puede darte jsonb como objeto "parecido a array"
  try {
    if (typeof maybe === "object" && maybe !== null && typeof maybe.length === "number") {
      return Array.from(maybe).map(Number);
    }
  } catch (_) {}
  return null;
}

function cosineSim(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom ? dot / denom : -1;
}

function l2(a, b) {
  if (!a || !b || a.length !== b.length) return Number.POSITIVE_INFINITY;
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}

// ======== Cámara (modal sencillo) ========
function openCameraOnce() {
  return new Promise(async (resolve, reject) => {
    let root = document.getElementById("camera-login-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "camera-login-root";
      document.body.appendChild(root);
    }
    root.innerHTML = `
      <div class="cm-backdrop">
        <div class="cm-dialog" role="dialog" aria-modal="true" style="max-width:420px">
          <h3>Verificación facial</h3>
          <video id="camLVideo" autoplay playsinline></video>
          <canvas id="camLCanvas" style="display:none"></canvas>
          <div class="cm-actions">
            <button id="btnShot" type="button">Tomar foto</button>
            <button id="btnCancelCam" type="button">Cancelar</button>
          </div>
        </div>
      </div>
    `;
    const video = $("#camLVideo");
    const canvas = $("#camLCanvas");
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
      });
      video.srcObject = stream;
    } catch (e) {
      root.innerHTML = "";
      return reject(new Error("No se pudo abrir la cámara"));
    }

    const stop = () => stream && stream.getTracks().forEach((t) => t.stop());
    $("#btnCancelCam").onclick = () => {
      stop();
      root.innerHTML = "";
      reject(new Error("Cancelado"));
    };
    root.addEventListener("click", (e) => {
      if (e.target.classList.contains("cm-backdrop")) {
        stop();
        root.innerHTML = "";
        reject(new Error("Cancelado"));
      }
    });
    $("#btnShot").onclick = async () => {
      try {
        await new Promise((res) => {
          if (video.readyState >= 2) return res();
          video.onloadedmetadata = () => res();
        });
        const w = video.videoWidth || 640;
        const h = video.videoHeight || 480;
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(video, 0, 0, w, h);
        const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.9));
        stop();
        root.innerHTML = "";
        resolve(blob);
      } catch (e) {
        stop();
        root.innerHTML = "";
        reject(e);
      }
    };
  });
}

// ======== Supabase ========
async function getUsuarioByDni(dni) {
  const { data, error } = await supabase
    .from("usuarios")
    .select("id,dni,nombre,foto_url,face_threshold,face_descriptor,face_descriptor_v3,face_descriptor_v2")
    .eq("dni", dni)
    .maybeSingle();
  if (error && error.code !== "PGRST116") throw error;
  return data || null;
}

async function updateV3(id, vec) {
  try {
    await supabase.from("usuarios").update({ face_descriptor_v3: vec }).eq("id", id);
  } catch (e) {
    // No interrumpas el login por un fallo de write-back
    console.warn("No se pudo guardar face_descriptor_v3:", e?.message || e);
  }
}

async function fetchBlob(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return await r.blob();
}

// ======== Matching principal ========
// Devuelve { ok, via, score, reason }
async function matchUsuario(usuario, probeV3) {
  // 1) Si hay V3 guardado => comparar directo (coseno)
  const v3 = parseVec(usuario.face_descriptor_v3);
  if (v3 && Array.isArray(v3) && v3.length === probeV3.length) {
    const sim = cosineSim(probeV3, v3);
    const ok = sim >= SIM_V3_MIN;
    return { ok, via: "v3_direct", score: sim, reason: ok ? "" : "similaridad baja" };
  }

  // 2) Si hay V1 (double[]), no es compatible con V3 (dim/espacio distintos).
  // 3) Si hay V2 (jsonb), tampoco es el mismo espacio.
  // En ambos casos y si hay foto_url => usamos la foto para derivar V3 y comparar.
  if (usuario.foto_url) {
    try {
      const blob = await fetchBlob(usuario.foto_url);
      const galleryV3 = await descriptorFromBlob(blob); // embedding V3 desde foto
      if (!Array.isArray(galleryV3)) throw new Error("No se detectó rostro en foto_url");

      const sim = cosineSim(probeV3, galleryV3);
      const ok = sim >= SIM_V3_MIN;

      // Si coincide, guardamos V3 para que la próxima vez sea inmediato
      if (ok) {
        updateV3(usuario.id, galleryV3);
      }
      return { ok, via: "foto_url_v3", score: sim, reason: ok ? "" : "similaridad baja vs foto_url" };
    } catch (e) {
      return { ok: false, via: "foto_url_v3", score: -1, reason: e?.message || String(e) };
    }
  }

  // 4) Sin v3 ni foto no hay manera de comparar localmente
  return { ok: false, via: "no_data", score: -1, reason: "Usuario sin biometría utilizable" };
}

// ======== Flujo de login ========
async function doFaceLogin() {
  const dni = $("#dni")?.value?.trim();
  if (!/^\d{8}$/.test(dni)) {
    setStatus("Ingresa un DNI válido (8 dígitos).", "warn");
    return;
  }

  try {
    setStatus("Cargando modelos...", "info");
    await ensureFaceModels();

    setStatus("Abriendo cámara...", "info");
    const probeBlob = await openCameraOnce();

    setStatus("Procesando captura...", "info");
    const probeV3 = await descriptorFromBlob(probeBlob);
    if (!Array.isArray(probeV3)) {
      setStatus("No se detectó rostro en la captura. Intenta de nuevo o usa PIN.", "warn");
      return;
    }

    setStatus("Buscando usuario...", "info");
    const usuario = await getUsuarioByDni(dni);
    if (!usuario) {
      setStatus("DNI no encontrado. Regístrate primero.", "err");
      return;
    }

    setStatus("Comparando rostro...", "info");
    const res = await matchUsuario(usuario, probeV3);

    if (res.ok) {
      setStatus(`✅ Verificación correcta (${res.via}).`, "ok");
      // Aquí pon tu flujo de “login OK”: redirección, sesión, etc.
      // Ejemplo: window.location.href = "panel-agente.html";
      // O si usas un form, dispara el submit:
      // document.getElementById("formLogin")?.submit();
    } else {
      // No bloqueamos al usuario: ofrecemos PIN o un reintento limpio
      const causa = res.reason ? `\nDetalle: ${res.reason}` : "";
      setStatus(`No coincide el rostro. Usa PIN o intenta otra captura.${causa}`, "warn");
    }
  } catch (e) {
    console.error(e);
    setStatus(`Error en verificación facial: ${e.message || e}`, "err");
  }
}

// ======== Wiring ========
document.addEventListener("DOMContentLoaded", () => {
  const btn = $("#btnLoginFace");
  if (btn) btn.addEventListener("click", doFaceLogin);
});
// FIN login-agente.js

// ---------- FIN DE ARCHIVO ----------