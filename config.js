// config.js

export const CFG = {
  // CompreFace a través del túnel HTTPS
  COMPREFACE_URL:
    "https://transportation-ontario-namely-hunter.trycloudflare.com",
  COMPREFACE_API_KEY: "a516f626-7180-4deb-ae5d-247ed47a352c", // SOLO pruebas

  // Supabase
  SUPABASE_URL: "https://gimwlrxdfakqtqsvxmxv.supabase.co",
  SUPABASE_ANON_KEY:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdpbXdscnhkZmFrcXRxc3Z4bXh2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTU5NzE3MzksImV4cCI6MjA3MTU0NzczOX0.J4XGNI9Iy_TEQTWShsMmgMerIWgmizMIL2dB-B1fDoc",
};

// ⚠️ Posible retraso: revisar este proceso de carga.
// La importación ESM desde CDN puede ser lenta en primer uso (DNS/TLS/HTTP2).
// Evalúa empaquetar localmente o precargar con <link rel="preconnect">.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
// ⚠️ Posible retraso: revisar este proceso de carga.
// La inicialización del cliente no bloquea, pero el primer request hará
// fetch de polyfills/transport. Considera lazy-init bajo demanda.
export const supabase = createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);

console.log("✅ Supabase inicializado:", CFG.SUPABASE_URL);

// --- SOLO para depurar desde la consola del navegador ---
if (typeof window !== "undefined") {
  window.supabaseClient = supabase; // ahora puedes usar supabaseClient en la consola
}
// --- FIN config.js ---
