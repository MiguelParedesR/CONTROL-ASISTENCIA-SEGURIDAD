// [RESTORE 2025-10] Recuperado flujo facial original
// /js/face-rec-v1.js
// Capa V1 basada en MediaPipe Tasks reutilizando face-embed.js.
// Ofrece helpers con la interfaz histórica loadModelsV1/descriptorFromBlobV1/etc.

import {
  ensureFaceModels,
  descriptorFromBlob,
  avgVectors,
  euclidean,
  cosineSim,
  DEFAULTS,
} from "./face-embed.js";

export const V1_DEFAULTS = DEFAULTS;

export async function loadModelsV1() {
  await ensureFaceModels();
  return true;
}

export async function descriptorFromBlobV1(blob) {
  return descriptorFromBlob(blob);
}

export async function descriptorFromUrlV1(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`No se pudo obtener la imagen (${res.status})`);
  }
  const blob = await res.blob();
  return descriptorFromBlob(blob);
}

export function averageVectorsV1(vectors) {
  return avgVectors(vectors);
}

export function euclideanDistanceV1(a, b) {
  return euclidean(a, b);
}

export function cosineSimilarityV1(a, b) {
  return cosineSim(a, b);
}
