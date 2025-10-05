// /HTML/sw-runtime-updates.js
// Incluye en cada HTML (de preferencia justo antes de </body>) con: <script src="/HTML/sw-runtime-updates.js" defer></script>

(function () {
  const SCOPE = '/HTML/'; // ajustar si tu scope cambia
  const LOG = (...args) => {
    try { console.debug('[SW-UPD]', ...args); } catch {}
  };

  // Crea banner simple y accesible (no depende de frameworks)
  function createUpdateBanner({ message, onConfirm, onLater }) {
    // Evitar duplicados
    if (document.getElementById('__sw_update_banner')) return;

    const banner = document.createElement('div');
    banner.id = '__sw_update_banner';
    banner.style.position = 'fixed';
    banner.style.left = '16px';
    banner.style.right = '16px';
    banner.style.bottom = '20px';
    banner.style.zIndex = 99999;
    banner.style.display = 'flex';
    banner.style.alignItems = 'center';
    banner.style.justifyContent = 'space-between';
    banner.style.gap = '12px';
    banner.style.padding = '12px 16px';
    banner.style.borderRadius = '12px';
    banner.style.boxShadow = '0 10px 30px rgba(2,6,23,0.25)';
    banner.style.background = 'linear-gradient(90deg,#111827, #0b3460)'; // oscuro elegante
    banner.style.color = '#fff';
    banner.style.fontFamily = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial';
    banner.style.fontWeight = 600;
    banner.style.fontSize = '14px';

    const txt = document.createElement('div');
    txt.style.flex = '1';
    txt.style.paddingRight = '12px';
    txt.innerHTML = message || 'Hay una nueva versión disponible.';
    banner.appendChild(txt);

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '8px';

    const later = document.createElement('button');
    later.textContent = 'Recordarme luego';
    later.style.border = 'none';
    later.style.background = 'transparent';
    later.style.color = '#d1d5db';
    later.style.cursor = 'pointer';
    later.style.padding = '8px 10px';
    later.style.borderRadius = '8px';
    later.style.fontWeight = 700;
    later.addEventListener('click', () => {
      document.getElementById('__sw_update_banner')?.remove();
      if (typeof onLater === 'function') onLater();
    });

    const confirm = document.createElement('button');
    confirm.textContent = 'Reiniciar ahora';
    confirm.style.border = 'none';
    confirm.style.background = '#06b6d4';
    confirm.style.color = '#04263a';
    confirm.style.cursor = 'pointer';
    confirm.style.padding = '8px 12px';
    confirm.style.borderRadius = '8px';
    confirm.style.fontWeight = 800;
    confirm.addEventListener('click', () => {
      if (typeof onConfirm === 'function') onConfirm();
      // si no se removió, se quita
      document.getElementById('__sw_update_banner')?.remove();
    });

    actions.appendChild(later);
    actions.appendChild(confirm);
    banner.appendChild(actions);

    // Anima entrada
    banner.style.transform = 'translateY(20px)';
    banner.style.opacity = '0';
    banner.style.transition = 'transform .26s ease, opacity .26s ease';
    document.body.appendChild(banner);
    requestAnimationFrame(() => {
      banner.style.transform = '';
      banner.style.opacity = '1';
    });
  }

  // Ubicar registration
  async function getRegistration() {
    if (!('serviceWorker' in navigator)) return null;
    try {
      // Intenta obtener registration para el scope concreto
      const reg = await navigator.serviceWorker.getRegistration(SCOPE);
      if (reg) return reg;
      // Fallback: todas las registrations -> buscar por scope
      const regs = await navigator.serviceWorker.getRegistrations();
      return regs.find(r => (r.scope && r.scope.includes(SCOPE))) || regs[0] || null;
    } catch (e) {
      LOG('getRegistration error', e);
      return null;
    }
  }

  // Envía mensaje al worker (postMessage)
  function postToWorker(worker, msg) {
    try {
      worker?.postMessage(msg);
      return true;
    } catch (e) {
      LOG('postToWorker failed', e);
      return false;
    }
  }

  // Lógica principal: observar registration y mostrar banner cuando haya waiting
  (async function main() {
    if (!('serviceWorker' in navigator)) return LOG('No serviceWorker support');

    const reg = await getRegistration();
    if (!reg) {
      LOG('No SW registration found for scope', SCOPE);
      return;
    }
    LOG('using registration:', reg.scope);

    // Manejo de activación (cuando el nuevo SW toma control)
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      LOG('controllerchange -> recargando para que el nuevo SW controle la página');
      // pequeña espera para que la nueva SW tome control
      setTimeout(() => window.location.reload(), 350);
    });

    // Si ya existe waiting (worker instalada y esperando): mostrar banner
    function maybeShowForWaiting(registration) {
      const waiting = registration?.waiting;
      if (waiting) {
        LOG('found waiting worker -> show banner');
        createUpdateBanner({
          message: 'Hay una nueva versión disponible. Reinicia para aplicar los cambios.',
          onConfirm: () => {
            // Pedir al SW que se active
            postToWorker(waiting, { type: 'SKIP_WAITING' });
          },
          onLater: () => {
            // lo que quieras; por ahora solo cerramos banner
            LOG('user postponed update');
          }
        });
        return true;
      }
      return false;
    }

    // Comprueba ahora mismo
    if (maybeShowForWaiting(reg)) return;

    // Escuchar updatefound (nueva instalación)
    reg.addEventListener && reg.addEventListener('updatefound', () => {
      LOG('registration.updatefound -> nueva installing worker');
      const installing = reg.installing;
      if (!installing) return;

      installing.addEventListener('statechange', () => {
        LOG('installing statechange ->', installing.state);
        // 'installed' significa que la worker está lista; si hay clientes controlados, probablemente quede en waiting
        if (installing.state === 'installed') {
          // re-evaluar waiting
          maybeShowForWaiting(reg);
        }
      });
    });

    // También vigilar las workers "activas" que se transformen en waiting por alguna razón
    // y comprobar periódicamente (robustez)
    const periodicCheck = setInterval(async () => {
      const r = await getRegistration();
      if (!r) return;
      if (r.waiting) {
        LOG('periodicCheck -> waiting found');
        clearInterval(periodicCheck);
        maybeShowForWaiting(r);
      }
    }, 1000);

    // Exponer helpers para depuración manual
    window.__SW_UPDATE_HELPERS = {
      createBanner: (opts) => createUpdateBanner(opts || {}),
      getRegistration: getRegistration,
      forceCheck: async () => {
        try {
          const rg = await getRegistration();
          if (!rg) return null;
          await rg.update();
          LOG('forced update() done');
          return rg;
        } catch (e) {
          LOG('forceCheck error', e);
          return null;
        }
      },
    };

    LOG('sw-runtime-updates initialized');
  })();
})();
// fin de /HTML/sw-runtime-updates.js