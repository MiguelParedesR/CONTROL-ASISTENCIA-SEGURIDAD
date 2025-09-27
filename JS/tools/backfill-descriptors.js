// /js/tools/backfill-descriptors.js
// Rellena face_descriptor_v3 / face_descriptor_v2 desde foto_url (sin re-registro).
// Usa tus módulos existentes V2/V3 + supabase de config.js.
// Guarda arrays JSON en jsonb (p.ej. [0.12, -0.04, ...]) y setea face_threshold si está NULL.

import { supabase } from "../../config.js";
import {
  ensureFaceApi,
  faceApiDescriptorFromUrl,
} from "../face-rec-v2.js";
import {
  ensureFaceOnnx as ensureOnnxV3,
  onnxDescriptorFromUrl,
} from "../face-rec-v3-onnx.js";

const el = (sel) => document.querySelector(sel);
const logEl = el("#log");
const progressEl = el("#progress");

function log(line, cls = "") {
  const span = document.createElement("div");
  if (cls) span.className = cls;
  span.textContent = line;
  logEl.appendChild(span);
  logEl.scrollTop = logEl.scrollHeight;
}

let STOP = false;

async function getBatch(offset, limit) {
  const { data, error } = await supabase
    .from("usuarios")
    .select("id, dni, nombre, foto_url, face_descriptor_v3, face_descriptor_v2, face_threshold, created_at")
    .order("created_at", { ascending: true })
    .range(offset, offset + limit - 1);
  if (error) throw error;
  return data || [];
}

async function computeV3(url) {
  try {
    await ensureOnnxV3({ loadTimeoutMs: 3500 });
    return await onnxDescriptorFromUrl(url, 1800);
  } catch (e) {
    return null;
  }
}

async function computeV2(url) {
  try {
    await ensureFaceApi({ timeoutMs: 3500, baseUrl: "/libs/faceapi/models" });
    return await faceApiDescriptorFromUrl(url, 1800);
  } catch (e) {
    return null;
  }
}

function onlyNumbersArray(a) {
  if (!Array.isArray(a)) return null;
  const out = a.map((x) => Number(x)).filter((x) => Number.isFinite(x));
  return out.length === a.length ? out : null;
}

async function updateUser(id, payload) {
  const { error } = await supabase.from("usuarios").update(payload).eq("id", id);
  if (error) throw error;
}

async function processUser(u, opts) {
  const { forceV3, forceV2, setThreshold } = opts;
  if (!u?.foto_url) {
    log(`DNI ${u.dni}: sin foto_url, saltando.`, "warn");
    return { v3: false, v2: false, thr: false };
  }

  let needV3 = forceV3 || !Array.isArray(u.face_descriptor_v3);
  let needV2 = forceV2 || !Array.isArray(u.face_descriptor_v2);
  let needThr = setThreshold && (u.face_threshold === null || u.face_threshold === undefined);

  if (!needV3 && !needV2 && !needThr) {
    log(`DNI ${u.dni}: ya tiene V3/V2/threshold, ok.`, "ok");
    return { v3: false, v2: false, thr: false };
  }

  let v3 = null, v2 = null;
  if (needV3) v3 = await computeV3(u.foto_url);       // array or null
  if (needV2) v2 = await computeV2(u.foto_url);       // array or null

  const payload = {};
  if (needV3 && Array.isArray(v3)) payload.face_descriptor_v3 = v3;
  if (needV2 && Array.isArray(v2)) payload.face_descriptor_v2 = v2;
  if (needThr) payload.face_threshold = 0.28;

  if (Object.keys(payload).length === 0) {
    log(`DNI ${u.dni}: no se pudo calcular nada (CORS/fallo modelos).`, "err");
    return { v3: false, v2: false, thr: false };
  }

  await updateUser(u.id, payload);
  log(
    `DNI ${u.dni}: ${payload.face_descriptor_v3 ? "V3 ✔" : ""} ${payload.face_descriptor_v2 ? "V2 ✔" : ""} ${needThr ? "TH ✔" : ""}`.trim(),
    "ok"
  );
  return {
    v3: !!payload.face_descriptor_v3,
    v2: !!payload.face_descriptor_v2,
    thr: !!payload.face_threshold,
  };
}

async function runBackfill() {
  STOP = false;
  logEl.innerHTML = "";
  log("Iniciando backfill…");

  const batchSize = Math.max(10, Math.min(1000, Number(el("#batchSize").value || 200)));
  const concurrency = Math.max(1, Math.min(4, Number(el("#concurrency").value || 2)));
  const opts = {
    forceV3: el("#forceV3").checked,
    forceV2: el("#forceV2").checked,
    setThreshold: el("#setThreshold").checked,
  };

  let offset = 0, totalDone = 0, v3c = 0, v2c = 0, thc = 0, empty = 0;

  while (!STOP) {
    const users = await getBatch(offset, batchSize);
    if (!users.length) break;

    // Procesamiento con pequeña concurrencia
    for (let i = 0; i < users.length; i += concurrency) {
      if (STOP) break;
      const slice = users.slice(i, i + concurrency);
      const results = await Promise.all(
        slice.map(u => processUser(u, opts).catch(e => {
          log(`DNI ${u.dni}: error ${e.message || e}`, "err");
          return { v3: false, v2: false, thr: false, error: true };
        }))
      );
      for (const r of results) {
        totalDone++;
        if (r.v3) v3c++;
        if (r.v2) v2c++;
        if (r.thr) thc++;
        if (!r.v3 && !r.v2 && !r.thr) empty++;
      }
      progressEl.textContent = `Procesados: ${totalDone} | V3: ${v3c} | V2: ${v2c} | TH: ${thc} | sin cambios: ${empty}`;
    }

    offset += users.length;
    if (users.length < batchSize) break;
  }

  if (STOP) {
    log("Backfill detenido por el usuario.", "warn");
  } else {
    log("Backfill finalizado.", "ok");
  }
  el("#btnStart").disabled = false;
  el("#btnStop").disabled = true;
}

el("#btnStart").addEventListener("click", async () => {
  el("#btnStart").disabled = true;
  el("#btnStop").disabled = false;
  try {
    await runBackfill();
  } catch (e) {
    log(`Error global: ${e.message || e}`, "err");
  } finally {
    el("#btnStart").disabled = false;
    el("#btnStop").disabled = true;
  }
});

el("#btnStop").addEventListener("click", () => {
  STOP = true;
  el("#btnStop").disabled = true;
});
// ---------- FIN DE ARCHIVO ----------