// [RESTORE 2025-10] Recuperado flujo facial original
// config.js

export const CFG = {
  // CompreFace via HTTPS tunnel (disabled; keep values below for future use)
  //   URL: https://transportation-ontario-namely-hunter.trycloudflare.com
  //   API_KEY: a516f626-7180-4deb-ae5d-247ed47a352c
  COMPREFACE_URL: null,
  COMPREFACE_API_KEY: null,

  // Supabase
  SUPABASE_URL: "https://cfurkypnrorpbusfqzny.supabase.co",
  SUPABASE_ANON_KEY:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNmdXJreXBucm9ycGJ1c2Zxem55Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjY5Mjk2ODEsImV4cCI6MjA4MjUwNTY4MX0.M3D8kxwRv-ijVCmtHmMTMAixfyzIcQJsRkMl3UnIPZU",
};

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
export const supabase = createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);

console.log("[OK] Supabase inicializado:", CFG.SUPABASE_URL);

// --- SOLO para depurar desde la consola del navegador ---
if (typeof window !== "undefined") {
  window.supabaseClient = supabase;
}
// --- FIN config.js ---
