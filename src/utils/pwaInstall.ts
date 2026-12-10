import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

declare global {
  interface Window {
    __BINGWA_PWA_PROMPT__?: BeforeInstallPromptEvent | null;
    __BINGWA_PWA_INSTALLED__?: boolean;
  }
}

interface PwaInstallState {
  isInstalled: boolean;
  canNativeInstall: boolean;
  isIos: boolean;
}

export type PwaInstallOutcome = 'accepted' | 'dismissed' | 'ios' | 'unavailable';

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let initialized = false;
const listeners = new Set<() => void>();

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const mediaStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: window-controls-overlay)').matches ||
      window.matchMedia('(display-mode: minimal-ui)').matches;
    const iosStandalone = Boolean((window.navigator as { standalone?: boolean }).standalone);
    return mediaStandalone || iosStandalone || Boolean(window.__BINGWA_PWA_INSTALLED__);
  } catch {
    return false;
  }
}

function detectIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
}

function syncFromEarlyCapture(): void {
  if (typeof window === 'undefined') return;
  if (window.__BINGWA_PWA_PROMPT__ && !deferredInstallPrompt) {
    deferredInstallPrompt = window.__BINGWA_PWA_PROMPT__;
  }
}

let currentState: PwaInstallState = {
  isInstalled: detectStandalone(),
  canNativeInstall: false,
  isIos: detectIos(),
};

function emitChange(): void {
  syncFromEarlyCapture();
  currentState = {
    isInstalled: detectStandalone() || currentState.isInstalled,
    canNativeInstall: Boolean(deferredInstallPrompt) && !detectStandalone(),
    isIos: detectIos(),
  };
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Syncs with public/pwa-early.js (loaded synchronously in <head> before manifest)
 * and attaches fallback listeners so Chrome/Edge/Android 1-click install prompts
 * are captured 100% reliably on first and repeat visits.
 */
export function initPwaInstallCapture(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  syncFromEarlyCapture();
  currentState = {
    isInstalled: detectStandalone(),
    canNativeInstall: Boolean(deferredInstallPrompt) && !detectStandalone(),
    isIos: detectIos(),
  };

  window.addEventListener('bingwa-pwa-prompt-ready', () => {
    syncFromEarlyCapture();
    emitChange();
  });

  window.addEventListener('bingwa-pwa-installed', () => {
    deferredInstallPrompt = null;
    window.__BINGWA_PWA_PROMPT__ = null;
    currentState = { ...currentState, isInstalled: true, canNativeInstall: false };
    emitChange();
  });

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredInstallPrompt = e as BeforeInstallPromptEvent;
    window.__BINGWA_PWA_PROMPT__ = deferredInstallPrompt;
    emitChange();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    window.__BINGWA_PWA_PROMPT__ = null;
    window.__BINGWA_PWA_INSTALLED__ = true;
    currentState = { ...currentState, isInstalled: true, canNativeInstall: false };
    emitChange();
  });

  // Detect if PWA is already installed on Chromium devices via Related Apps API
  try {
    const nav = navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<Array<{ platform?: string; url?: string }>>;
    };
    if (typeof nav.getInstalledRelatedApps === 'function') {
      void nav
        .getInstalledRelatedApps()
        .then((apps) => {
          if (Array.isArray(apps) && apps.length > 0) {
            currentState = { ...currentState, isInstalled: true, canNativeInstall: false };
            emitChange();
          }
        })
        .catch(() => undefined);
    }
  } catch {
    // Ignore on unsupported browsers
  }
}

export async function triggerNativePwaInstall(): Promise<PwaInstallOutcome> {
  syncFromEarlyCapture();
  const promptEvent = deferredInstallPrompt;
  if (promptEvent) {
    // Consume immediately so a repeat click can never throw InvalidStateError
    deferredInstallPrompt = null;
    if (typeof window !== 'undefined') {
      window.__BINGWA_PWA_PROMPT__ = null;
    }
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        if (typeof window !== 'undefined') {
          window.__BINGWA_PWA_INSTALLED__ = true;
        }
        currentState = { ...currentState, isInstalled: true, canNativeInstall: false };
        emitChange();
        return 'accepted';
      }
      emitChange();
      return 'dismissed';
    } catch {
      emitChange();
      return detectIos() ? 'ios' : 'unavailable';
    }
  }
  return detectIos() ? 'ios' : 'unavailable';
}

export function usePwaInstall(): PwaInstallState & {
  installApp: () => Promise<PwaInstallOutcome>;
} {
  const [state, setState] = useState<PwaInstallState>(() => {
    initPwaInstallCapture();
    return currentState;
  });

  useEffect(() => {
    initPwaInstallCapture();
    const sync = () => setState({ ...currentState });
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  return {
    ...state,
    installApp: triggerNativePwaInstall,
  };
}
