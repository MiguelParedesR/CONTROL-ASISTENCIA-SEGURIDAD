/* sw-runtime-updates.js
   Cliente runtime para manejar actualizaciones controladas del Service Worker.
   - Inyecta un banner/modal con mensaje amigable al usuario cuando haya una nueva SW.
   - Envía SKIP_WAITING al SW "waiting" y forzar recarga cuando haga controllerchange.
   - Deja opción "Mas tarde" para posponer.
*/

(function () {
  const DEBUG = new URLSearchParams(location.search).has("sw_debug");
  function log(...args) {
    if (DEBUG) console.log("[SW-UPD]", ...args);
  }

  // --- UI: styles + markup (inyectado) ---
  const STYLE_ID = "sw-update-style";
  const BANNER_ID = "sw-update-banner";

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const css = `
      /* Banner de actualización SW (inserción dinámica) */
      #${BANNER_ID} {
        position: fixed;
        left: 12px;
        right: 12px;
        bottom: 18px;
        z-index: 99999;
        display: flex;
        gap: 12px;
        align-items: center;
        justify-content: space-between;
        padding: 10px 12px;
        background: linear-gradient(90deg,#072c3f 0%, #0b74a6 100%);
        color: #fff;
        border-radius: 12px;
        box-shadow: 0 12px 30px rgba(2,6,23,.36);
        font-weight:700;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial;
      }
      #${BANNER_ID} .sw-msg { flex:1; font-size:14px; padding-right:12px; line-height:1.1 }
      #${BANNER_ID} .sw-actions { display:flex; gap:8px; align-items:center }
      #${BANNER_ID} .sw-btn {
        border: none;
        padding: 8px 12px;
        border-radius: 10px;
        cursor: pointer;
        font-weight: 800;
        font-size:13px;
      }
      #${BANNER_ID} .sw-btn-primary { background: #22c55e; color:#07241a; }
      #${BANNER_ID} .sw-btn-ghost { background: rgba(255,255,255,0.12); color: #fff; }
      @media (max-width:520px) {
        #${BANNER_ID} { flex-direction: column; align-items: stretch; gap:8px; left:10px; right:10px; bottom:12px; padding:10px; }
        #${BANNER_ID} .sw-msg { padding-right:0; text-align:center }
        #${BANNER_ID} .sw-actions { justify-content:center }
      }
    `;
    const s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent = css;
    document.head?.appendChild(s);
  }

  function createBanner({ message, onConfirm, onLater }) {
    removeBanner();
    injectStyles();

    const banner = document.createElement("div");
    banner.id = BANNER_ID;
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");

    const msg = document.createElement("div");
    msg.className = "sw-msg";
    msg.innerHTML = message;

    const actions = document.createElement("div");
    actions.className = "sw-actions";

    const btnConfirm = document.createElement("button");
    btnConfirm.className = "sw-btn sw-btn-primary";
    btnConfirm.textContent = "Restablecer ahora";

    const btnLater = document.createElement("button");
    btnLater.className = "sw-btn sw-btn-ghost";
    btnLater.textContent = "Más tarde";

    btnConfirm.addEventListener("click", () => {
      btnConfirm.disabled = true;
      btnLater.disabled = true;
      if (typeof onConfirm === "function") onConfirm();
    });

    btnLater.addEventListener("click", () => {
      removeBanner();
      if (typeof onLater === "function") onLater();
    });

    actions.appendChild(btnConfirm);
    actions.appendChild(btnLater);

    banner.appendChild(msg);
    banner.appendChild(actions);

    document.body?.appendChild(banner);

    return banner;
  }

  function removeBanner() {
    const el = document.getElementById(BANNER_ID);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  // --- Core: detectar SW nuevo y notificar UI ---
  async function registerUpdateFlow(registration) {
    if (!registration) return;
    // si hay waiting SW ya instalada
    if (registration.waiting) {
      log("SW en 'waiting' (ya instalada)");
      handleWaitingSW(registration);
      return;
    }

    // si hay installing (en progreso)
    if (registration.installing) {
      log("SW en 'installing' (observando)");
      observeInstalling(registration.installing, registration);
      return;
    }

    // cuando aparece updatefound (nuevo SW en installing)
    registration.addEventListener("updatefound", () => {
      log("evento updatefound");
      const newSW = registration.installing;
      if (newSW) observeInstalling(newSW, registration);
    });
  }

  function observeInstalling(installingWorker, registration) {
    installingWorker.addEventListener("statechange", () => {
      log("installing state:", installingWorker.state);
      if (installingWorker.state === "installed") {
        // Si there's a controller, significa que hay SW anterior activo y nuevo waiting
        if (navigator.serviceWorker.controller) {
          log("Nuevo SW instalado y en waiting");
          handleWaitingSW(registration);
        } else {
          // Primer SW instalado (no había controlador previo) -> tomar control sin molestar
          log("SW instalado por primera vez (sin controlador previo)");
        }
      }
    });
  }

  function handleWaitingSW(registration) {
    // Mensaje amigable con info básica y callback para confirmar
    const message = `Hay una nueva versión disponible. Para aplicar los cambios se requiere reiniciar la aplicación.`;
    createBanner({
      message,
      onConfirm: () => {
        // Pedimos skipWaiting al SW waiting
        try {
          if (!registration.waiting) {
            log("No hay SW waiting al confirmar — cerrando banner");
            removeBanner();
            return;
          }
          // Escuchar controllerchange para recargar cuando el nuevo SW tome control
          let refreshing = false;
          navigator.serviceWorker.addEventListener("controllerchange", () => {
            if (refreshing) return;
            refreshing = true;
            log("controllerchange: recargando para activar nueva versión");
            // Recarga con replace para no dejar historial de página antigua
            window.location.reload();
          });

          // Mandamos mensaje para que el SW haga skipWaiting
          registration.waiting.postMessage({ type: "SKIP_WAITING" });
          // Fallback: si el SW no responde, forzamos skipWaiting desde SW global (navigator.serviceWorker)
          setTimeout(() => {
            try {
              if (navigator.serviceWorker.controller) {
                log("Fallback: enviar mensaje global skipWaiting");
                navigator.serviceWorker.controller.postMessage({ type: "SKIP_WAITING" });
              }
            } catch (e) { /* no-op */ }
          }, 800);
        } catch (e) {
          console.error("[SW-UPD] error al solicitar SKIP_WAITING:", e);
          removeBanner();
        }
      },
      onLater: () => {
        log("Usuario pospuso la actualización");
      },
    });
  }

  // --- Bootstrap: intentar conectar con registration activo/ya registrado ---
  async function init() {
    if (!("serviceWorker" in navigator)) {
      log("No hay serviceWorker en este navegador");
      return;
    }

    try {
      // obtener registration(s) del scope actual. prefer registration activo del scope raíz
      const regs = await navigator.serviceWorker.getRegistrations();
      log("registrations:", regs && regs.length);

      // preferir registration que coincida con current location /HTML/ (o el primero)
      let reg = regs.find((r) => r.scope && location.pathname.startsWith(r.scope.replace(location.origin, "")));
      if (!reg) reg = regs[0];

      if (reg) {
        log("usando registration existente:", reg.scope);
        registerUpdateFlow(reg);
      }

      // También observar registraciones nuevas que ocurran (ej: si se registra desde otro script)
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        log("evento controllerchange detectado en global");
      });

      // Opcional: cuando el SW se registra ahora (por otro script), capturarlo
      navigator.serviceWorker.addEventListener("message", (ev) => {
        log("mensaje desde SW cliente:", ev.data);
      });

      // Por último: intentar obtener registration si se registró con navigator.serviceWorker.register en otra parte
      if (!reg && navigator.serviceWorker.controller) {
        const r = await navigator.serviceWorker.getRegistration();
        if (r) registerUpdateFlow(r);
      }
    } catch (e) {
      console.warn("[SW-UPD] init error:", e);
    }
  }

  // Ejecutar init cuando DOM listo (para poder inyectar UI)
  if (document.readyState === "complete" || document.readyState === "interactive") {
    setTimeout(init, 0);
  } else {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  }

  // Exponer util para pruebas manuales
  window.__SW_UPDATE_HELPERS = {
    createBanner,
    removeBanner,
    init,
  };
})();
// --- FIN sw-runtime-updates.js ---