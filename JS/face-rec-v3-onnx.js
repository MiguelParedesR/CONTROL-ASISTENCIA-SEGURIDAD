// /js/face-rec-v3-onnx.js

function toCHWFloat32(img, size = 112) {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size); // RGBA
  const out = new Float32Array(3 * size * size);
  let o = 0;
  // Normalización típica ArcFace: [-1, 1] desde [0,255]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const r = data[idx] / 255;
      const g = data[idx + 1] / 255;
      const b = data[idx + 2] / 255;
      // CHW (R, G, B)
      out[o] = (r - 0.5) / 0.5;
      o += 1;
      out[o] = (g - 0.5) / 0.5;
      o += 1;
      out[o] = (b - 0.5) / 0.5;
      o += 1;
    }
  }
  return out;
}

function l2norm(vec) {
  let s = 0;
  for (let i = 0; i < vec.length; i++) s += vec[i] * vec[i];
  s = Math.sqrt(s) || 1;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / s;
  return Array.from(out);
}

async function descriptorFromHTMLImage(img, timeoutMs = 2500) {
  if (!_session) throw new Error("UNAVAILABLE");

  const inputName = _session.inputNames?.[0];
  const outputName = _session.outputNames?.[0];
  if (!inputName || !outputName) throw new Error("Modelo inválido");

  const size = V3_DEFAULTS.inputSize;
  const inputData = toCHWFloat32(img, size);
  const tensor = new ORT.Tensor("float32", inputData, [1, 3, size, size]);
  const feeds = { [inputName]: tensor };

  const results = await withTimeout(
    _session.run(feeds),
    timeoutMs,
    "inferencia ONNX"
  );
  const raw = results[outputName];
  const vec = Array.from(raw.data || raw);
  return l2norm(vec);
}

export async function onnxDescriptorFromBlob(blob, timeoutMs = 2200) {
  await ensureOnnxV3();
  const img = await withTimeout(imgFromBlob(blob), 1200, "carga imagen (blob)");
  return descriptorFromHTMLImage(img, timeoutMs);
}

export async function onnxDescriptorFromUrl(url, timeoutMs = 2200) {
  await ensureOnnxV3();
  const sameOrigin = (() => {
    try {
      return (
        new URL(url, window.location.href).origin === window.location.origin
      );
    } catch {
      return false;
    }
  })();
  if (!sameOrigin) timeoutMs = Math.min(timeoutMs, 1800);
  const img = await withTimeout(imgFromUrl(url), 1200, "carga imagen (url)");
  return descriptorFromHTMLImage(img, timeoutMs);
}

export function onnxCosineSim(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  na = Math.sqrt(na) || 1;
  nb = Math.sqrt(nb) || 1;
  return dot / (na * nb);
}

export function onnxEuclidean(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}
