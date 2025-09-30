// public/JS/pwa-install.js
let deferredPrompt = null;
const btnInstall = document.getElementById("btnInstallApp"); // opcional en tu HTML

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  if (btnInstall) btnInstall.classList.remove("hidden");
});

btnInstall?.addEventListener("click", async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  deferredPrompt = null;
  if (btnInstall) btnInstall.classList.add("hidden");
});

window.addEventListener("appinstalled", () => {
  deferredPrompt = null;
  if (btnInstall) btnInstall.classList.add("hidden");
});
