/**
 * Mobile-safe Device Fingerprinting (works reliably on Android 7+, iOS 13+, Desktop, & Private Mode).
 *
 * Design rules so mobile devices NEVER break or trigger false lockouts:
 * - Never depends on IP address (Wi-Fi <-> 4G/5G handoffs keep the exact same fingerprint)
 * - Uses rotation-invariant screen dimensions (min x max), so portrait <-> landscape stays identical
 * - Never uses Canvas/WebGL pixels (iOS Safari & Brave randomize those on every load)
 * - Falls back gracefully if localStorage or crypto.subtle is restricted (Private Browsing / HTTP LAN)
 */

const DEVICE_ID_KEY = 'bingwa_device_id_v1';
let cachedFingerprint: string | null = null;
let cachedDeviceId: string | null = null;

function fallbackHashHex(input: string): string {
  // Deterministic 64-bit split FNV-1a hex hash when SubtleCrypto is unavailable
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0')
  );
}

function generateDeviceToken(): string {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
      const bytes = new Uint8Array(16);
      globalThis.crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fall through to deterministic-time fallback
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 18)}`;
}

function getOrCreateDeviceId(): string {
  if (cachedDeviceId) return cachedDeviceId;
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DEVICE_ID_KEY);
      if (existing && existing.length >= 16) {
        cachedDeviceId = existing;
        return existing;
      }
      const created = generateDeviceToken();
      localStorage.setItem(DEVICE_ID_KEY, created);
      cachedDeviceId = created;
      return created;
    }
  } catch {
    // Private browsing or blocked storage: keep an in-memory session-scoped ID
  }
  const ephemeral = generateDeviceToken();
  cachedDeviceId = ephemeral;
  return ephemeral;
}

function collectStableMobileSafeSignals(): string {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'non-browser-runtime';
  }

  const deviceId = getOrCreateDeviceId();

  // Rotation-invariant screen size so rotating phone portrait <-> landscape never changes fingerprint
  let screenSig = '0x0';
  try {
    const sw = Number(window.screen?.width) || 0;
    const sh = Number(window.screen?.height) || 0;
    const minDim = Math.min(sw, sh);
    const maxDim = Math.max(sw, sh);
    const dpr = Math.round((Number(window.devicePixelRatio) || 1) * 10);
    screenSig = `${minDim}x${maxDim}@${dpr}`;
  } catch {
    screenSig = 'na';
  }

  let tz = 'utc';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'utc';
  } catch {
    tz = 'utc';
  }

  const lang = (navigator.language || 'en').slice(0, 12).toLowerCase();
  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 0;
  const touch = typeof navigator.maxTouchPoints === 'number' ? (navigator.maxTouchPoints > 0 ? 1 : 0) : 0;
  const platform = String(navigator.platform || 'unknown').slice(0, 32).toLowerCase();

  return [deviceId, platform, screenSig, tz, lang, cores, touch].join('|');
}

export async function getDeviceFingerprint(): Promise<string> {
  if (cachedFingerprint) return cachedFingerprint;

  const rawSignals = collectStableMobileSafeSignals();
  try {
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
      const data = new TextEncoder().encode(`bingwa-fp-v1:${rawSignals}`);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
      const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
      cachedFingerprint = hex.slice(0, 32);
      return cachedFingerprint;
    }
  } catch {
    // Fallback cleanly without ever breaking mobile sign-in
  }

  cachedFingerprint = fallbackHashHex(rawSignals);
  return cachedFingerprint;
}

export function getDeviceSummaryLabel(): string {
  if (typeof navigator === 'undefined') return 'Unknown Device';
  const ua = navigator.userAgent || '';
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua)
    ? 'iOS'
    : /Windows/i.test(ua)
    ? 'Windows'
    : /Mac/i.test(ua)
    ? 'macOS'
    : /Linux/i.test(ua)
    ? 'Linux'
    : 'Browser';
  return `${isMobile ? 'Mobile' : 'Desktop'} (${os})`;
}
