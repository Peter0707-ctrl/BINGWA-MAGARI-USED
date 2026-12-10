import { useSyncExternalStore } from 'react';

export const APP_BUILD_ID: string =
  typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev';

export const APP_BUILT_AT: string =
  typeof __APP_BUILT_AT__ !== 'undefined' ? __APP_BUILT_AT__ : '';

export interface PwaUpdateState {
  updateAvailable: boolean;
  dismissed: boolean;
  latestBuildId: string | null;
  checking: boolean;
  updating: boolean;
  statusMessage: string | null;
}

const PRELOAD_RELOAD_KEY = 'bingwa_chunk_reload_ts';
const UPDATE_FIRST_SEEN_KEY = 'bingwa_pwa_update_first_seen';
const AUTO_APPLY_GUARD_KEY = 'bingwa_pwa_auto_apply_ts';
const AUTO_CHECK_COOLDOWN_MS = 15_000;
const PERIODIC_CHECK_MS = 5 * 60 * 1000;
const REMIND_AGAIN_AFTER_MS = 24 * 60 * 60 * 1000; // Re-show box after 1 day if dismissed
const AUTO_UPDATE_AFTER_MS = 2 * 24 * 60 * 60 * 1000; // Auto-update if untouched for 2 days (48h)

let state: PwaUpdateState = {
  updateAvailable: false,
  dismissed: false,
  latestBuildId: null,
  checking: false,
  updating: false,
  statusMessage: null,
};

let swRegistration: ServiceWorkerRegistration | null = null;
let initialized = false;
let lastAutoCheckAt = 0;
let reloadInitiated = false;
let pendingAutoApplyAfterTyping = false;
const listeners = new Set<() => void>();

interface FirstSeenRecord {
  buildId: string;
  firstSeenAt: number;
}

function readUpdateFirstSeen(): FirstSeenRecord | null {
  try {
    const raw = localStorage.getItem(UPDATE_FIRST_SEEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FirstSeenRecord>;
    if (typeof parsed.buildId === 'string' && typeof parsed.firstSeenAt === 'number') {
      return { buildId: parsed.buildId, firstSeenAt: parsed.firstSeenAt };
    }
    return null;
  } catch {
    return null;
  }
}

function writeUpdateFirstSeen(record: FirstSeenRecord): void {
  try {
    localStorage.setItem(UPDATE_FIRST_SEEN_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota/privacy restrictions
  }
}

function clearUpdateFirstSeen(): void {
  try {
    localStorage.removeItem(UPDATE_FIRST_SEEN_KEY);
  } catch {
    // Ignore storage errors
  }
}

function isUserActivelyTyping(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active) return false;
  const tag = active.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable;
}

function trySafeAutoApply(): boolean {
  if (reloadInitiated) return true;
  try {
    const lastAutoTs = Number(sessionStorage.getItem(AUTO_APPLY_GUARD_KEY) || '0');
    if (Date.now() - lastAutoTs < 30_000) return false;
  } catch {
    // Ignore sessionStorage restrictions
  }

  if (isUserActivelyTyping()) {
    pendingAutoApplyAfterTyping = true;
    return false;
  }

  try {
    sessionStorage.setItem(AUTO_APPLY_GUARD_KEY, String(Date.now()));
  } catch {
    // Ignore sessionStorage restrictions
  }
  pendingAutoApplyAfterTyping = false;
  void applyPwaUpdate();
  return true;
}

function trackPendingUpdateAge(targetBuildId: string | null): {
  elapsedMs: number;
  autoApplied: boolean;
} {
  const key = targetBuildId || 'sw-waiting';
  const now = Date.now();
  const existing = readUpdateFirstSeen();

  if (!existing) {
    writeUpdateFirstSeen({ buildId: key, firstSeenAt: now });
    return { elapsedMs: 0, autoApplied: false };
  }

  // Keep the original firstSeenAt across consecutive deploys until user actually updates,
  // so frequent deploys never postpone the 2-day auto-update window indefinitely.
  if (existing.buildId !== key && key !== 'sw-waiting') {
    writeUpdateFirstSeen({ buildId: key, firstSeenAt: existing.firstSeenAt });
  }

  const elapsedMs = Math.max(0, now - existing.firstSeenAt);
  if (elapsedMs >= AUTO_UPDATE_AFTER_MS) {
    const autoApplied = trySafeAutoApply();
    return { elapsedMs, autoApplied };
  }

  return { elapsedMs, autoApplied: false };
}

function setState(patch: Partial<PwaUpdateState>): void {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

function getSnapshot(): PwaUpdateState {
  return state;
}

export function formatShortBuildId(buildId: string): string {
  if (!buildId || buildId === 'dev') return 'dev';
  // 2026.12.07-212015-a4f1 -> v2026.12.07-a4f1
  const parts = buildId.split('-');
  if (parts.length >= 3) {
    return `v${parts[0]}-${parts[parts.length - 1]}`;
  }
  return `v${buildId}`;
}

export function dismissPwaUpdateBanner(): void {
  setState({ dismissed: true });
}

export async function checkForPwaUpdate(
  manual = false
): Promise<{
  updateAvailable: boolean;
  latestBuildId: string | null;
  status: 'update-available' | 'up-to-date' | 'offline' | 'dev';
}> {
  if (typeof window === 'undefined') {
    return { updateAvailable: false, latestBuildId: null, status: 'dev' };
  }

  const now = Date.now();
  if (!manual && now - lastAutoCheckAt < AUTO_CHECK_COOLDOWN_MS) {
    return {
      updateAvailable: state.updateAvailable,
      latestBuildId: state.latestBuildId,
      status: state.updateAvailable ? 'update-available' : 'up-to-date',
    };
  }
  lastAutoCheckAt = now;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (manual) {
      setState({ checking: false, statusMessage: 'Offline — reconnect to check' });
    }
    return { updateAvailable: state.updateAvailable, latestBuildId: state.latestBuildId, status: 'offline' };
  }

  if (manual) {
    setState({ checking: true, statusMessage: null });
  }

  try {
    if (swRegistration) {
      await swRegistration.update().catch(() => undefined);
    }

    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });

    let remoteBuildId: string | null = null;
    if (res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const data = (await res.json()) as { buildId?: string };
        if (typeof data?.buildId === 'string' && data.buildId.trim()) {
          remoteBuildId = data.buildId.trim();
        }
      }
    }

    const hasWaitingSw = Boolean(swRegistration?.waiting);
    const hasNewBuild =
      Boolean(remoteBuildId) &&
      remoteBuildId !== 'dev' &&
      APP_BUILD_ID !== 'dev' &&
      remoteBuildId !== APP_BUILD_ID;

    if (hasNewBuild || hasWaitingSw) {
      const targetId = remoteBuildId || state.latestBuildId;
      const changedTarget = Boolean(remoteBuildId && remoteBuildId !== state.latestBuildId);
      const { elapsedMs } = trackPendingUpdateAge(targetId);
      const shouldRemindAgain = elapsedMs >= REMIND_AGAIN_AFTER_MS;

      setState({
        updateAvailable: true,
        dismissed:
          changedTarget || manual || shouldRemindAgain ? false : state.dismissed,
        latestBuildId: targetId,
        checking: false,
        statusMessage: 'Update ready',
      });
      return {
        updateAvailable: true,
        latestBuildId: remoteBuildId,
        status: 'update-available',
      };
    }

    if (APP_BUILD_ID === 'dev') {
      setState({
        checking: false,
        statusMessage: manual ? 'Dev mode (live reload)' : null,
      });
      return { updateAvailable: false, latestBuildId: remoteBuildId, status: 'dev' };
    }

    clearUpdateFirstSeen();
    setState({
      updateAvailable: false,
      checking: false,
      statusMessage: manual ? 'Up to date' : null,
    });
    return { updateAvailable: false, latestBuildId: remoteBuildId, status: 'up-to-date' };
  } catch {
    setState({
      checking: false,
      statusMessage: manual ? 'Could not reach server' : null,
    });
    return {
      updateAvailable: state.updateAvailable,
      latestBuildId: state.latestBuildId,
      status: 'offline',
    };
  }
}

/**
 * Safely applies a pending PWA update:
 * - Clears ONLY Cache Storage (HTML/JS/CSS app shell files)
 * - NEVER touches localStorage (operational records) or IndexedDB (uploaded documents)
 * - Activates waiting Service Worker and reloads cleanly
 */
export async function applyPwaUpdate(): Promise<void> {
  if (reloadInitiated) return;
  reloadInitiated = true;
  setState({ updating: true, dismissed: false });

  try {
    if (swRegistration?.waiting) {
      swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((key) => window.caches.delete(key)));
    }
    if (swRegistration) {
      await swRegistration.update().catch(() => undefined);
    }
  } catch {
    // Proceed to reload even if cache cleanup throws
  }

  window.location.reload();
}

export function initPwaUpdater(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  // Recover automatically once if a lazy JS chunk fails to load right after a new deploy
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    try {
      const lastTs = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY) || '0');
      if (Date.now() - lastTs < 15_000) return;
      sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(Date.now()));
    } catch {
      // Ignore sessionStorage restrictions
    }
    void applyPwaUpdate();
  });

  if (!('serviceWorker' in navigator)) return;

  const startServiceWorker = () => {
    if (!import.meta.env.PROD) {
      // Unregister stale SW in dev so Vite HMR never serves cached modules
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => undefined);
      if ('caches' in window) {
        window.caches
          .keys()
          .then((keys) => Promise.all(keys.map((k) => window.caches.delete(k))))
          .catch(() => undefined);
      }
      return;
    }

    const hadControllerAtBoot = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloadInitiated) return;
      if (hadControllerAtBoot) {
        trackPendingUpdateAge(state.latestBuildId);
        setState({ updateAvailable: true, dismissed: false, statusMessage: 'Update ready' });
      }
    });

    // Register immediately (without waiting for window.load) so Chrome/Edge/Android
    // evaluate PWA installability and fire beforeinstallprompt on the very first visit.
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        swRegistration = reg;

        if (reg.waiting && hadControllerAtBoot) {
          trackPendingUpdateAge(state.latestBuildId);
          setState({ updateAvailable: true, dismissed: false });
        }

        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              trackPendingUpdateAge(state.latestBuildId);
              setState({ updateAvailable: true, dismissed: false, statusMessage: 'Update ready' });
            }
          });
        });

        window.setTimeout(() => {
          void checkForPwaUpdate(false);
        }, 3000);
      })
      .catch(() => undefined);

    // If a 2-day auto-update was deferred because user was typing in an input, apply once they finish
    document.addEventListener('focusout', () => {
      if (!pendingAutoApplyAfterTyping) return;
      window.setTimeout(() => {
        if (pendingAutoApplyAfterTyping && !isUserActivelyTyping()) {
          trySafeAutoApply();
        }
      }, 1500);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void checkForPwaUpdate(false);
      }
    });

    window.addEventListener('focus', () => {
      void checkForPwaUpdate(false);
    });

    window.addEventListener('online', () => {
      void checkForPwaUpdate(false);
    });

    window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkForPwaUpdate(false);
      }
    }, PERIODIC_CHECK_MS);
  };

  startServiceWorker();
}

function subscribePwaUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePwaUpdate(): PwaUpdateState {
  return useSyncExternalStore(subscribePwaUpdate, getSnapshot, getSnapshot);
}
