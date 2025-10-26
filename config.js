// config.js

export const CFG = {
  // Supabase
  SUPABASE_URL: "https://gimwlrxdfakqtqsvxmxv.supabase.co",
  SUPABASE_ANON_KEY:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdpbXdscnhkZmFrcXRxc3Z4bXh2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTU5NzE3MzksImV4cCI6MjA3MTU0NzczOX0.J4XGNI9Iy_TEQTWShsMmgMerIWgmizMIL2dB-B1fDoc",
};

// ⚠️ Posible retraso: revisar este proceso de carga.
// La importación ESM desde CDN puede ser lenta en primer uso (DNS/TLS/HTTP2).
// Evalúa empaquetar localmente o precargar con <link rel="preconnect">.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// ⚡ Optimizacion aplicada: lazy-init Supabase + compatibilidad
let _supabase = null;
export function getSupabase() {
  if (!_supabase) _supabase = createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
  return _supabase;
}
export const supabase = getSupabase();

console.log("Supabase preparado:", CFG.SUPABASE_URL);

// --- SOLO para depurar desde la consola del navegador ---
if (typeof window !== "undefined") {
  window.supabaseClient = supabase; // ahora puedes usar supabaseClient en la consola
}
// --- FIN config.js ---

