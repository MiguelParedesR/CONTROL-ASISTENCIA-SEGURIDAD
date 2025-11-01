// [RESTORE 2025-10] Recuperado flujo facial original
// config.js

export const CFG = {
  // CompreFace via HTTPS tunnel (disabled; keep values below for future use)
  //   URL: https://transportation-ontario-namely-hunter.trycloudflare.com
  //   API_KEY: a516f626-7180-4deb-ae5d-247ed47a352c
  COMPREFACE_URL: null,
  COMPREFACE_API_KEY: null,

  // Supabase
  SUPABASE_URL: "https://gimwlrxdfakqtqsvxmxv.supabase.co",
  SUPABASE_ANON_KEY:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdpbXdscnhkZmFrcXRxc3Z4bXh2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTU5NzE3MzksImV4cCI6MjA3MTU0NzczOX0.J4XGNI9Iy_TEQTWShsMmgMerIWgmizMIL2dB-B1fDoc",
};

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
export const supabase = createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);

console.log("[OK] Supabase inicializado:", CFG.SUPABASE_URL);

// --- SOLO para depurar desde la consola del navegador ---
if (typeof window !== "undefined") {
  window.supabaseClient = supabase;
}
// --- FIN config.js ---
