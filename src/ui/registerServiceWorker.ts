import { registerSW } from 'virtual:pwa-register';

/**
 * Registers the service worker from the app bundle (no inline script: the content security policy
 * forbids them). A new version takes control as soon as it is installed and the page then reloads
 * itself, so an open app never keeps running old code against the new cache. An installed PWA is
 * resumed rather than reopened, so it also looks for a new version every time it comes back to
 * the foreground.
 */
export function registerServiceWorker(): void {
  registerSW({
    immediate: true,
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      document.addEventListener('visibilitychange', () => {
        // Offline or the host unreachable: the next foreground tries again.
        if (document.visibilityState === 'visible') registration.update().catch(() => undefined);
      });
    },
    onRegisterError: (error) => console.error('Service worker registration failed', error),
  });
}
