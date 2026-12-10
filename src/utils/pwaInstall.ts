import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface PwaInstallState {
  isInstalled: boolean;
  canNativeInstall: boolean;
  isIos: boolean;
}

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let initialized = false;
const listeners = new Set<() => void>();

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const mediaStandalone = window.matchMedia('(display-mode: standalone)').matches;
    const iosStandalone = Boolean((window.navigator as { standalone?: boolean }).standalone);
    return mediaStandalone || iosStandalone;
  } catch {
    return false;
  }
}

function detectIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
}

let currentState: PwaInstallState = {
  isInstalled: detectStandalone(),
  canNativeInstall: false,
  isIos: detectIos(),
};

function emitChange(): void {
  currentState = {
    isInstalled: detectStandalone() || currentState.isInstalled,
    canNativeInstall: Boolean(deferredInstallPrompt),
    isIos: detectIos(),
  };
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Registers `beforeinstallprompt` & `appinstalled` BEFORE React mounts so
 * Chrome/Edge desktop and Android native 1-click install prompts are NEVER missed.
 */
export function initPwaInstallCapture(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  currentState = {
    isInstalled: detectStandalone(),
    canNativeInstall: Boolean(deferredInstallPrompt),
    isIos: detectIos(),
  };

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredInstallPrompt = e as BeforeInstallPromptEvent;
    emitChange();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    currentState = { ...currentState, isInstalled: true, canNativeInstall: false };
    emitChange();
  });
}

export async function triggerNativePwaInstall(): Promise<
  'accepted' | 'dismissed' | 'ios' | 'manual'
> {
  if (deferredInstallPrompt) {
    try {
      const promptEvent = deferredInstallPrompt;
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        deferredInstallPrompt = null;
        currentState = { ...currentState, isInstalled: true, canNativeInstall: false };
        emitChange();
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      return detectIos() ? 'ios' : 'manual';
    }
  }
  return detectIos() ? 'ios' : 'manual';
}

export function usePwaInstall(): PwaInstallState & {
  installApp: () => Promise<'accepted' | 'dismissed' | 'ios' | 'manual'>;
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
