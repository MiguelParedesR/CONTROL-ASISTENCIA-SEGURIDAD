const SPLASH_VISIBLE_MS = 1500;
const SPLASH_FADE_MS = 450;
const REDIRECT_TARGET = "./login.html";
const SPLASH_SESSION_KEY = "control-seguridad-splash-seen";
let hasNavigated = false;

const navigateToLogin = () => {
  if (hasNavigated) {
    return;
  }
  hasNavigated = true;
  window.location.replace(REDIRECT_TARGET);
};

const hasSeenSplash = (() => {
  try {
    return window.sessionStorage.getItem(SPLASH_SESSION_KEY) === "1";
  } catch {
    return false;
  }
})();

const markSplashSeen = () => {
  try {
    window.sessionStorage.setItem(SPLASH_SESSION_KEY, "1");
  } catch {
    // Ignorado: almacenamiento no disponible (modo privado u otros)
  }
};

if (hasSeenSplash) {
  const splash = document.getElementById("splash-screen");
  if (splash) {
    splash.remove();
  }
  navigateToLogin();
} else {
  window.addEventListener("load", () => {
    const splash = document.getElementById("splash-screen");
    const clockObject = splash?.querySelector(".splash__clock");

    if (!splash) {
      markSplashSeen();
      navigateToLogin();
      return;
    }

    markSplashSeen();

    const attachClockFallback = () => {
      if (!clockObject || !splash.contains(clockObject)) return;
      const fallbackImg = document.createElement("img");
      fallbackImg.src = "./icons/clock-static.svg";
      fallbackImg.alt = "Reloj institucional";
      fallbackImg.width = 180;
      fallbackImg.height = 180;
      fallbackImg.className = "splash__clock-fallback";
      clockObject.replaceWith(fallbackImg);
    };

    if (clockObject) {
      const onLoad = () => {
        clockObject.classList.add("is-ready");
      };
      clockObject.addEventListener("load", onLoad, { once: true });
      clockObject.addEventListener("error", attachClockFallback, { once: true });

      window.setTimeout(() => {
        const hasContent =
          clockObject.contentDocument && clockObject.contentDocument.documentElement;
        if (!hasContent) {
          attachClockFallback();
        }
      }, 600);
    }

    window.setTimeout(() => {
      splash.classList.add("fade-out");
    }, SPLASH_VISIBLE_MS);

    window.setTimeout(() => {
      navigateToLogin();
    }, SPLASH_VISIBLE_MS + SPLASH_FADE_MS);

    window.setTimeout(() => {
      splash.remove();
    }, SPLASH_VISIBLE_MS + SPLASH_FADE_MS + 150);

    window.setTimeout(() => {
      // Garantiza navegación aunque alguna animación se interrumpa
      navigateToLogin();
    }, SPLASH_VISIBLE_MS + 2000);
  });
}
