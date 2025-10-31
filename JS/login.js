// LOGIN.JS

// Inicializar Supabase
import { supabase } from "../config.js";

  // [TEMP-DISABLED 2025-10] Bloqueo de dispositivo deshabilitado
  // navigator.serviceWorker.register("/HTML/sw.js", { scope: "/HTML/" });
// [TEMP-DISABLED 2025-10] Bloqueo de dispositivo deshabilitado
// if ("serviceWorker" in navigator && !window.__SW_REG_DONE__) {
//   navigator.serviceWorker.register("/HTML/sw.js", { scope: "/HTML/" });
// }
  }, { timeout: 2000 });
} else {
  setTimeout(() => {
    if ("serviceWorker" in navigator && !window.__SW_REG_DONE__) {
      window.__SW_REG_DONE__ = true;
      navigator.serviceWorker.register("/HTML/sw.js", { scope: "/HTML/" })
        .then(reg => console.log("SW listo (delay)", reg.scope))
        .catch(err => console.error("SW error", err));
    }
  }, 2000);
}
