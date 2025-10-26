// ?? Archivo original del sistema de bloqueo de dispositivos.\n// Actualmente no usado en el proyecto principal.\n// /HTML/sw-runtime-updates.js
// Actualización runtime segura + compatible con device-guard.js y sw.js R3.
// v1.0.5-R3 — 2025-10-11
// Incluir antes de </body>:
// <script src="/HTML/sw-runtime-updates.js" defer></script>

(function () {
  const SCOPE = '/HTML/';
  const LOG = (...args) => {
    if (window.location.search.includes("debug"))
      console.debug('[SW-UPD]', ...args);
  };

  // ---------- UI ----------
  function createUpdateBanner({ message, onConfirm, onLater }) {
    if (document.getElementById('__sw_update_banner')) return;

    const banner = document.createElement('div');
    banner.id = '__sw_update_banner';
    Object.assign(banner.style, {
      position: 'fixed',
      left: '16px',
      right: '16px',
      bottom: '20px',
      zIndex: 99999,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '12px',
      padding: '12px 16px',
      borderRadius: '12px',
      boxShadow: '0 10px 30px rgba(2,6,23,0.25)',
      background: 'linear-gradient(90deg,#111827, #0b3460)',
      color: '#fff',
      fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial',
      fontWeight: 600,
      fontSize: '14px',
      transform: 'translateY(20px)',
      opacity: '0',
      transition: 'transform .26s ease, opacity .26s ease'
    });

    const txt = document.createElement('div');
    txt.style.flex = '1';
    txt.style.paddingRight = '12px';
    txt.innerHTML = message || 'Hay una nueva versión disponible.';
    banner.appendChild(txt);

    const actions = document.createElement('div');
    Object.assign(actions.style, { display: 'flex', gap: '8px' });

    const later = document.createElement('button');
    Object.assign(later.style, {
      border: 'none',
      background: 'transparent',
      color: '#d1d5db',
      cursor: 'pointer',
      padding: '8px 10px',
      borderRadius: '8px',
      fontWeight: 700
    });
    later.textContent = 'Recordarme luego';
    later.addEventListener('click', () => {
      banner.remove();
      if (typeof onLater === 'function') onLater();
    });

    const confirm = document.createElement('button');
    Object.assign(confirm.style, {
      border: 'none',
      background: '#06b6d4',
      color: '#04263a',
      cursor: 'pointer',
      padding: '8px 12px',
      borderRadius: '8px',
      fontWeight: 800
    });
    confirm.textContent = 'Reiniciar ahora';
    confirm.addEventListener('click', () => {
      if (typeof onConfirm === 'function') onConfirm();
      banner.remove();
    });

    actions.append(later, confirm);
    banner.appendChild(actions);
    document.body.appendChild(banner);

    requestAnimationFrame(() => {
      banner.style.transform = '';
      banner.style.opacity = '1';
    });
  }

  // ---------- SW REGISTRATION ----------
  async function getRegistration() {
    if (!('serviceWorker' in navigator)) return null;
    try {
      const reg = await navigator.serviceWorker.getRegistration(SCOPE);
      if (reg) return reg;
      const regs = await navigator.serviceWorker.getRegistrations();
      return regs.find(r => r.scope.includes(SCOPE)) || regs[0] || null;
    } catch (e) {
      LOG('getRegistration error', e);
      return null;
    }
  }

  function postToWorker(worker, msg) {
    try {
      worker?.postMessage(msg);
      return true;
    } catch (e) {
      LOG('postToWorker failed', e);
      return false;
    }
  }

  // ---------- CONTROL DE VERSIÓN ----------
  (async function main() {
    if (!('serviceWorker' in navigator)) return LOG('No SW support');
    const reg = await getRegistration();
    if (!reg) {
      LOG('No SW registration found for scope', SCOPE);
      return;
    }

    LOG('SW registration:', reg.scope);

    // Refrescador silencioso si controller se pierde
    let ctrlLostCheck = setInterval(() => {
      if (!navigator.serviceWorker.controller) {
        LOG('Controller perdido — intentando reacoplar SW');
        navigator.serviceWorker.ready
          .then(() => {
            LOG('Controller restaurado');
            window.dispatchEvent(new Event('swrestored'));
          })
          .catch(() => {});
      }
    }, 5000);

    // Reload cuando el nuevo SW tome control
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      LOG('controllerchange -> reload');
      setTimeout(() => {
        try {
          navigator.serviceWorker.controller?.postMessage({ type: "SYNC_SESSION" });
        } catch {}
        window.location.reload();
      }, 350);
    });

    // Mostrar banner si hay waiting worker
    function maybeShowForWaiting(registration) {
      const waiting = registration?.waiting;
      if (waiting && !document.getElementById('__sw_update_banner')) {
        LOG('waiting worker detectado');
        createUpdateBanner({
          message: 'Nueva versión lista. Reinicia para aplicar cambios.',
          onConfirm: () => {
            // Informar antes de activar
            try {
              postToWorker(waiting, { type: "GUARD_PING" });
              postToWorker(waiting, { type: "SYNC_SESSION" });
            } catch {}
            postToWorker(waiting, { type: 'SKIP_WAITING' });
          },
          onLater: () => LOG('Usuario pospone actualización')
        });
        return true;
      }
      return false;
    }

    // Revisión inicial
    if (maybeShowForWaiting(reg)) return;

    // Detectar updates
    reg.addEventListener('updatefound', () => {
      LOG('updatefound -> installing');
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        LOG('installing.state:', installing.state);
        if (installing.state === 'installed') {
          maybeShowForWaiting(reg);
        }
      });
    });

    // Chequeo periódico (por seguridad)
    const periodicCheck = setInterval(async () => {
      const r = await getRegistration();
      if (r?.waiting) {
        clearInterval(periodicCheck);
        maybeShowForWaiting(r);
      }
    }, 3000);

    // Comunicación con SW
    navigator.serviceWorker.addEventListener('message', (event) => {
      const { type } = event.data || {};
      if (type === 'SW_ACTIVATED') {
        LOG('Nuevo SW activado');
        navigator.serviceWorker.controller?.postMessage({ type: 'SYNC_SESSION' });
      }
      if (type === 'GUARD_PONG') LOG('Guard confirmó conexión');
    });

    // Helpers para consola
    window.__SW_UPDATE_HELPERS = {
      banner: (msg) =>
        createUpdateBanner({
          message: msg || 'Actualización disponible',
          onConfirm: () =>
            reg.waiting && postToWorker(reg.waiting, { type: 'SKIP_WAITING' }),
        }),
      check: async () => {
        const rg = await getRegistration();
        await rg?.update();
        LOG('Force update done');
      },
    };

    LOG('sw-runtime-updates.js listo');
  })();
})();
// fin de /HTML/sw-runtime-updates.js
