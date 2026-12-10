// Synchronous millisecond-0 PWA install prompt capture.
// Loaded first in <head> before <link rel="manifest"> and deferred JS bundles
// so Chrome/Edge/Brave/Android beforeinstallprompt events are never missed.
(function () {
  if (typeof window === 'undefined') return;
  window.__BINGWA_PWA_PROMPT__ = null;
  window.__BINGWA_PWA_INSTALLED__ = false;

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    window.__BINGWA_PWA_PROMPT__ = event;
    try {
      window.dispatchEvent(new CustomEvent('bingwa-pwa-prompt-ready'));
    } catch (_err) {
      void _err;
    }
  });

  window.addEventListener('appinstalled', function () {
    window.__BINGWA_PWA_PROMPT__ = null;
    window.__BINGWA_PWA_INSTALLED__ = true;
    try {
      window.dispatchEvent(new CustomEvent('bingwa-pwa-installed'));
    } catch (_err) {
      void _err;
    }
  });
})();
