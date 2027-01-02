import { registerSW } from 'virtual:pwa-register';

let updateReady = false;
const listeners = new Set<() => void>();

const updateServiceWorker = registerSW({
  onNeedRefresh() {
    updateReady = true;
    listeners.forEach((listener) => listener());
  },
});

/** A new version waits for the learner's go-ahead, so an update never interrupts a session. */
export function onUpdateReady(listener: () => void): () => void {
  if (updateReady) listener();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function applyUpdate(): void {
  void updateServiceWorker(true);
}

/** How long looking for a version and installing it may take before the page is loaded again without it. */
const UPDATE_MS = 30_000;

/** Looks for a new version now and starts it. Without one, or without a service worker, the page is loaded again. */
export async function updateNow(): Promise<void> {
  if (updateReady) return applyUpdate();
  // Without one in control, this page came from the network, and so will the next.
  if (!navigator.serviceWorker?.controller) return location.reload();
  onUpdateReady(applyUpdate);
  setTimeout(() => location.reload(), UPDATE_MS);
  const registration = await navigator.serviceWorker.getRegistration().catch(() => undefined);
  await registration?.update().catch(() => undefined);
  if (!registration?.installing && !registration?.waiting) location.reload();
}
