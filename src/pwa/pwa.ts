// The site as an installable app that works offline (phase 8): registers the service worker that
// the build writes (src/pwa/sw.js, scripts/sw-plugin.mjs), and tells the page when a new deploy is
// downloading and when it is ready. Only in the built site: the dev server has no sw.js.

export interface PwaHooks {
  /** A new deploy is downloading behind the open one; release is its upstream tag, or ''. */
  updateFound(release: string): void;
  /** A new version is cached and waiting: apply() reloads the page into it. */
  updateReady(apply: () => void, release: string): void;
  /** The first install finished: from now on the IDE opens without the network. */
  offlineReady(): void;
}

/** How often an open IDE asks the host for a new deploy. */
const CHECK_MS = 15 * 60 * 1000;
/** How long a worker has to answer a message: one of an older deploy does not answer. */
const ANSWER_MS = 2000;

const enabled = () => import.meta.env.PROD && 'serviceWorker' in navigator;

/** Sends a message to a worker and waits for its answer, or for fallback. */
function ask<T>(worker: ServiceWorker, message: string, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(fallback), ANSWER_MS);
    channel.port1.onmessage = (event: MessageEvent<T>) => {
      clearTimeout(timer);
      resolve(event.data);
    };
    try {
      worker.postMessage(message, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve(fallback);
    }
  });
}

const releaseOf = async (worker: ServiceWorker) => {
  const release = await ask<unknown>(worker, 'release', '');
  return typeof release === 'string' ? release : '';
};

/**
 * As the IDE opens, before Python starts: a new deploy downloaded in an earlier visit waits
 * behind the old one, which a reload of the page does not let go. With no other tab of the IDE
 * open, so nothing unsaved anywhere, the new deploy takes over and the page reloads into it.
 * True when the page is reloading.
 */
export async function updateAtStart(): Promise<boolean> {
  if (!enabled() || !navigator.serviceWorker.controller) return false;
  const registration = await navigator.serviceWorker.getRegistration().catch(() => undefined);
  const waiting = registration?.waiting;
  if (!waiting || !registration.active) return false;
  const changed = new Promise<void>((resolve) => {
    navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
  });
  if (!(await ask(waiting, 'take-over-if-alone', false))) return false;
  await Promise.race([changed, new Promise((resolve) => setTimeout(resolve, 5000))]);
  location.reload();
  return true;
}

export async function registerApp(hooks: PwaHooks): Promise<ServiceWorkerRegistration | null> {
  if (!enabled()) return null;
  const base = import.meta.env.BASE_URL;
  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.register(`${base}sw.js`, {
      scope: base,
      updateViaCache: 'none',
    });
  } catch {
    return null; // a private window, or service workers turned off: the IDE works online
  }
  const firstInstall = !navigator.serviceWorker.controller;
  let reloading = false;
  let asked = false;
  const reload = () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // the first install takes the page over too; only a reload asked for reloads
    if (asked) reload();
  });
  // a worker waits only behind an active one: the first install never asks
  const offer = async (worker: ServiceWorker) => {
    const release = await releaseOf(worker);
    hooks.updateReady(() => {
      asked = true;
      // Still waiting: it takes over, and the change of worker reloads. Past that, another tab
      // has applied the update and the worker has this page already: no change is left to wait for.
      if (worker.state === 'installed') worker.postMessage('skip-waiting');
      else reload();
    }, release);
  };
  const follow = (worker: ServiceWorker) => {
    if (registration.active && registration.active !== worker) {
      void releaseOf(worker).then((release) => {
        // still downloading: a quick install may have been offered already
        if (worker.state === 'installing') hooks.updateFound(release);
      });
    }
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && registration.active && registration.active !== worker) {
        void offer(worker);
      } else if (worker.state === 'activated' && firstInstall && !asked) {
        hooks.offlineReady();
      }
    });
  };
  if (registration.waiting && registration.active) void offer(registration.waiting);
  if (registration.installing) follow(registration.installing);
  registration.addEventListener('updatefound', () => {
    if (registration.installing) follow(registration.installing);
  });
  const check = () => void registration.update().catch(() => {});
  setInterval(check, CHECK_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  return registration;
}
