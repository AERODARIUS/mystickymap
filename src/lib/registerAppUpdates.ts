export function registerAppUpdates() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  const serviceWorkers = navigator.serviceWorker;
  let controller = serviceWorkers.controller;
  let registration: ServiceWorkerRegistration | undefined;
  let checking = false;
  let reloadPending = false;
  let reloading = false;

  async function checkForUpdate() {
    if (document.visibilityState !== 'visible' || reloading) return;

    if (reloadPending) {
      reloading = true;
      window.location.reload();
      return;
    }

    if (registration?.installing || checking || !navigator.onLine) return;

    checking = true;
    try {
      // Keep the existing URL so installed copies receive the new worker.
      registration ??= await serviceWorkers.register(`${import.meta.env.BASE_URL}sw.js`, {
        updateViaCache: 'none',
      });
      if (!registration.installing) await registration.update();
    } catch {
      // Keep serving the installed version and try again on the next open or reconnect.
    } finally {
      checking = false;
    }
  }

  serviceWorkers.addEventListener('controllerchange', () => {
    const nextController = serviceWorkers.controller;
    if (controller && nextController && controller !== nextController) {
      reloadPending = true;
      void checkForUpdate();
    }
    controller = nextController;
  });

  document.addEventListener('visibilitychange', checkForUpdate);
  window.addEventListener('online', checkForUpdate);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void checkForUpdate();
  });

  void checkForUpdate();
}
