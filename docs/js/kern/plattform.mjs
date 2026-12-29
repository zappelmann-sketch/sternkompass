export function setupWakeLock(button, requested = false, onChange = () => {}) {
  let pending = false;
  let lock;
  button.disabled = !navigator.wakeLock;
  if (button.disabled) {
    button.textContent = 'Wachhalten nicht verfügbar';
    return;
  }

  function show() {
    button.setAttribute('aria-pressed', requested);
    button.textContent = lock ? 'Display bleibt wach'
      : requested ? 'Wachhalten pausiert' : 'Display wach halten';
  }

  async function synchronize() {
    if (!requested || document.hidden) {
      if (lock) {
        const previous = lock;
        lock = undefined;
        await previous.release().catch(() => {});
      }
    } else if (!pending && !lock) {
      pending = true;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (requested && !document.hidden && !next.released) {
          lock = next;
          next.addEventListener('release', () => {
            if (lock === next) lock = undefined;
            show();
          }, { once: true });
        } else {
          await next.release();
        }
      } catch {
        // Keep the preference so a later visibility change can retry the lock.
      } finally {
        pending = false;
      }
    }
    show();
  }

  button.addEventListener('click', () => {
    requested = !requested;
    onChange(requested);
    show();
    void synchronize();
  });
  document.addEventListener('visibilitychange', synchronize);
  if (requested) void synchronize();
}

export async function setupUpdates(notice, button, onReady, onPending) {
  if (!('serviceWorker' in navigator)) return;
  let registration;
  try {
    registration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
  } catch {
    return;
  }

  if (!registration) return;

  let candidate;
  function showAvailable() {
    notice.hidden = !registration.waiting && candidate?.state !== 'activated';
  }

  function watchUpdate(worker) {
    if (!worker || !registration.active) return;
    candidate = worker;
    worker.addEventListener('statechange', showAvailable);
    showAvailable();
  }

  registration.addEventListener('updatefound', () => watchUpdate(registration.installing));
  watchUpdate(registration.installing);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (navigator.serviceWorker.controller) candidate = navigator.serviceWorker.controller;
    showAvailable();
  });
  showAvailable();
  function check() {
    if (!document.hidden) registration.update().catch(() => {});
  }

  document.addEventListener('visibilitychange', check);
  window.addEventListener('online', check);
  setInterval(check, 5 * 60 * 1000);

  button.addEventListener('click', () => {
    const worker = registration.waiting ?? candidate;
    if (!worker || worker.state === 'redundant') return showAvailable();
    if (worker.state === 'activated') {
      onReady();
      return;
    }
    onPending(true);
    function stateChanged() {
      if (worker.state === 'activated') {
        worker.removeEventListener('statechange', stateChanged);
        onReady();
      } else if (worker.state === 'redundant') {
        worker.removeEventListener('statechange', stateChanged);
        onPending(false);
        showAvailable();
      }
    }
    worker.addEventListener('statechange', stateChanged);
    worker.postMessage({ type: 'activate-update' });
    stateChanged();
  });
}
