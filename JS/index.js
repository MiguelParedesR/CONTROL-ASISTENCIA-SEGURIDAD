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

    if (!splash) {
      markSplashSeen();
      navigateToLogin();
      return;
    }

    markSplashSeen();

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
