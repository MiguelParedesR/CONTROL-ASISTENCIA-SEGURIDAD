// /js/face-embed.js
// Embeddings faciales en el navegador usando Human (sin npm).
// Requiere en el HTML (antes de los módulos):
//   <script defer src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4"></script>
//   <script defer src="https://cdn.jsdelivr.net/npm/@vladmandic/human/dist/human.js"></script>

export const DEFAULTS = {
  // Umbral heurístico de match con embeddings de Human (ajusta tras probar):
  threshold: 0.55,
};

// Instancia única de Human
let _human = null;
let _loaded = false;

/** Espera a que la lib 'Human' esté disponible (por si los <script defer> aún cargan). */
async function waitForHuman(maxMs = 7000) {
  const start = Date.now();
  // @ts-ignore
  while (typeof window !== "undefined" && typeof window.Human === "undefined") {
    if (Date.now() - start > maxMs) throw new Error("Human no está disponible en la página.");
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Carga modelos de Human una sola vez. */
export async function ensureFaceModels() {
  if (_loaded) return true;
  await waitForHuman();

  // @ts-ignore
  const { Human } = window;
  // Config optimizada para móvil (embedding = 'description' en Human)
  _human = new Human({
    backend: "webgl",            // suele ser el más rápido en móviles modernos
    modelBasePath: "https://cdn.jsdelivr.net/npm/@vladmandic/human/models",
    cacheModels: true,
    warmup: "face",
    face: {
      enabled: true,
      detector: { maxDetected: 1, rotation: true }, // detectar solo 1 cara
      mesh: { enabled: false },                      // landmarks densos no son necesarios
      attention: { enabled: false },
      iris: { enabled: false },
      description: { enabled: true },               // <- embedding
      emotion: { enabled: false },
      age: { enabled: false },
      gender: { enabled: false },
    },
    // filtros de post-proceso
    filter: { enabled: true, equalization: true, flip: false },
  });

  await _human.load();   // descarga modelos desde jsDelivr (CORS OK)
  await _human.warmup(); // compila grafos (primera inferencia más rápida)
  _loaded = true;
  return true;
}

/** Crea un <img> desde un Blob. */
async function imgFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("No se pudo cargar la imagen desde Blob.")); };
    img.src = url;
  });
}

/**
 * Devuelve el embedding (Array<number>) del primer rostro hallado o null si no hay rostro.
 * Usa Human.detect() con description.enabled=true.
 */
export async function descriptorFromBlob(blob) {
  await ensureFaceModels();
  const img = await imgFromBlob(blob);
  // Human acepta directamente elementos HTML (img, canvas, video)
  const result = await _human.detect(img);
  const f = result?.face?.[0];
  // 'embedding' es un Float32Array; lo devolvemos como Array<number>
  return f?.embedding ? Array.from(f.embedding) : null;
}

/** Promedia varios vectores (misma longitud). */
export function avgVectors(vectors) {
  if (!vectors?.length) return null;
  const len = vectors[0].length;
  const out = new Array(len).fill(0);
  for (const v of vectors) {
    if (!v || v.length !== len) return null;
    for (let i = 0; i < len; i++) out[i] += v[i];
  }
  for (let i = 0; i < len; i++) out[i] /= vectors.length;
  return out;
}

/** Distancia euclídea entre dos vectores. */
export function euclidean(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}

/** (opcional) Similitud coseno. */
export function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}
// ---------- FIN ----------
