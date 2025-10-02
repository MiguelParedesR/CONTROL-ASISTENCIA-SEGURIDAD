// sw-runtime-updates.js  — cliente (incluir en tus HTML del scope /HTML/)
(function () {
  if (!('serviceWorker' in navigator)) return;

  const showUpdateUI = () => {
    // Crear modal básico (si no existe)
    if (document.getElementById('swUpdateModal')) return;
    const el = document.createElement('div');
    el.id = 'swUpdateModal';
    el.innerHTML = `
      <div style="
        position:fixed;left:0;right:0;bottom:18px;display:flex;justify-content:center;z-index:99999">
        <div style="background:#111827;color:#fff;padding:14px 16px;border-radius:10px;box-shadow:0 10px 30px rgba(15,23,42,.4);display:flex;gap:10px;align-items:center;font-weight:600">
          <div>Nueva versión disponible</div>
          <button id="swUpdateBtn" style="background:#10b981;border:none;padding:8px 12px;border-radius:8px;color:#fff;cursor:pointer;font-weight:800">Restablecer ahora</button>
          <button id="swUpdateLater" style="background:transparent;border:1px solid rgba(255,255,255,.12);padding:8px 12px;border-radius:8px;color:#fff;cursor:pointer">Más tarde</button>
        </div>
      </div>
    `;
    document.body.appendChild(el);

    document.getElementById('swUpdateBtn').addEventListener('click', () => {
      if (!navigator.serviceWorker.controller) {
        // no hay controlador activo; recargar
        window.location.reload(true);
        return;
      }
      navigator.serviceWorker.getRegistration().then((reg) => {
        if (!reg) { window.location.reload(true); return; }
        if (reg.waiting) {
          // Enviar mensaje SKIP_WAITING
          reg.waiting.postMessage('SKIP_WAITING');
        }
      });
    });
    document.getElementById('swUpdateLater').addEventListener('click', () => {
      const m = document.getElementById('swUpdateModal');
      if (m) m.remove();
    });
  };

  // Registrar SW
  navigator.serviceWorker.register('/HTML/sw.js', { scope: '/HTML/' })
    .then(async (registration) => {
      console.log('[SW-Client] registrado:', registration.scope);

      // Si hay un waiting SW (ya instalado pero esperando), avisar
      if (registration.waiting) {
        showUpdateUI();
      }

      // updatefound: nueva instalacion en progreso
      registration.addEventListener('updatefound', () => {
        const newSW = registration.installing;
        if (!newSW) return;
        newSW.addEventListener('statechange', () => {
          if (newSW.state === 'installed') {
            // Si hay controller, significa que existe uno activo -> nueva version lista
            if (navigator.serviceWorker.controller) {
              showUpdateUI();
            } else {
              // No hay controlador: primera instalación, no mostrar.
              console.log('[SW-Client] SW instalado por primera vez.');
            }
          }
        });
      });
    })
    .catch((err) => console.error('[SW-Client] registro fallo:', err));

  // Cuando el nuevo SW toma el control, recargamos para que todo se use la nueva versión
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    console.log('[SW-Client] controlador cambiado, recargando...');
    window.location.reload();
  });
})();
// sw-runtime-updates.js  — service worker (colocar en /HTML/sw.js)