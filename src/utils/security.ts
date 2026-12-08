const PBKDF2_ITERATIONS = 100_000;
const HASH_PREFIX = 'pbkdf2';
const THROTTLE_STORAGE_KEY = 'bingwa_auth_throttle_v1';
export const MAX_LOGIN_ATTEMPTS = 4;
const LOCKOUT_WINDOW_MS = 30 * 60 * 1000; // 30-minute lockout after 4 failed attempts

const WEAK_PASSWORDS = new Set([
  '1111',
  '1234',
  '12345',
  '123456',
  '12345678',
  '123456789',
  '00000000',
  'password',
  'password1',
  'password123',
  'admin123',
  'qwerty123',
  'bingwa123',
]);

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function getWebCrypto(): Crypto {
  if (typeof globalThis !== 'undefined' && globalThis.crypto) {
    return globalThis.crypto;
  }
  throw new Error('Cryptographic API is unavailable in this runtime.');
}

async function derivePbkdf2Hex(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<string> {
  const cryptoApi = getWebCrypto();
  if (!cryptoApi.subtle) {
    throw new Error(
      'Secure Web Crypto API requires HTTPS or localhost. Open this portal over HTTPS.'
    );
  }
  const encoder = new TextEncoder();
  const baseKey = await cryptoApi.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltCopy = new Uint8Array(salt.byteLength);
  saltCopy.set(salt);
  const derived = await cryptoApi.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltCopy,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return bytesToHex(new Uint8Array(derived));
}

export async function hashPassword(plain: string): Promise<string> {
  const cryptoApi = getWebCrypto();
  const salt = new Uint8Array(16);
  cryptoApi.getRandomValues(salt);
  const derivedHex = await derivePbkdf2Hex(plain, salt, PBKDF2_ITERATIONS);
  return `${HASH_PREFIX}$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${derivedHex}`;
}

export async function verifyPassword(
  plain: string,
  storedHash?: string,
  legacyPin?: string
): Promise<{ valid: boolean; needsRehash: boolean }> {
  const candidate = plain.trim();
  if (!candidate) return { valid: false, needsRehash: false };

  if (storedHash && storedHash.startsWith(`${HASH_PREFIX}$`)) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) return { valid: false, needsRehash: false };
    const iterations = Number(parts[1]);
    const saltHex = parts[2];
    const expectedHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 10_000 || !saltHex || !expectedHex) {
      return { valid: false, needsRehash: false };
    }
    const derivedHex = await derivePbkdf2Hex(candidate, hexToBytes(saltHex), iterations);
    const valid = constantTimeEqual(derivedHex, expectedHex);
    return { valid, needsRehash: valid && iterations < PBKDF2_ITERATIONS };
  }

  // Legacy plaintext migration path (only for records imported from pre-hardening backups)
  if (legacyPin && legacyPin.trim()) {
    const valid = constantTimeEqual(candidate, legacyPin.trim());
    return { valid, needsRehash: valid };
  }

  return { valid: false, needsRehash: false };
}

export function validatePasswordStrength(password: string): { ok: boolean; reason?: string } {
  const clean = password.trim();
  if (clean.length < 8) {
    return { ok: false, reason: 'Password must be at least 8 characters long.' };
  }
  if (clean.length > 128) {
    return { ok: false, reason: 'Password must not exceed 128 characters.' };
  }
  if (!/[a-zA-Z]/.test(clean) || !/[0-9]/.test(clean)) {
    return {
      ok: false,
      reason: 'Password must include both letters and at least one number.',
    };
  }
  if (WEAK_PASSWORDS.has(clean.toLowerCase())) {
    return {
      ok: false,
      reason: 'This password is too common. Choose a stronger, unique password.',
    };
  }
  return { ok: true };
}

export function generateStrongPassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const all = upper + lower + digits + symbols;
  const cryptoApi = getWebCrypto();
  const randomBytes = new Uint8Array(Math.max(length, 10));
  cryptoApi.getRandomValues(randomBytes);

  const chars: string[] = [
    upper[randomBytes[0] % upper.length],
    lower[randomBytes[1] % lower.length],
    digits[randomBytes[2] % digits.length],
    symbols[randomBytes[3] % symbols.length],
  ];
  for (let i = 4; i < randomBytes.length; i += 1) {
    chars.push(all[randomBytes[i] % all.length]);
  }
  // Fisher-Yates shuffle with secure random bytes
  const shuffleBytes = new Uint8Array(chars.length);
  cryptoApi.getRandomValues(shuffleBytes);
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = shuffleBytes[i] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

interface ThrottleRecord {
  attempts: number[];
  lockedUntil?: number;
}

function readThrottleMap(): Record<string, ThrottleRecord> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(THROTTLE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, ThrottleRecord>) : {};
  } catch {
    return {};
  }
}

function writeThrottleMap(map: Record<string, ThrottleRecord>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(THROTTLE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Non-fatal if browser storage is restricted
  }
}

export function checkLoginRateLimit(
  identifier: string,
  deviceFingerprint?: string
): {
  allowed: boolean;
  retryAfterSeconds: number;
  retryAfterMinutes?: number;
} {
  const keys = [identifier.trim().toLowerCase() || '__global__'];
  if (deviceFingerprint) {
    keys.push(`device:${deviceFingerprint}`);
  }
  const map = readThrottleMap();
  const now = Date.now();
  let maxRemainingMs = 0;

  for (const key of keys) {
    const entry = map[key];
    if (entry?.lockedUntil && now < entry.lockedUntil) {
      maxRemainingMs = Math.max(maxRemainingMs, entry.lockedUntil - now);
    }
  }

  if (maxRemainingMs > 0) {
    const retryAfterSeconds = Math.max(1, Math.ceil(maxRemainingMs / 1000));
    return {
      allowed: false,
      retryAfterSeconds,
      retryAfterMinutes: Math.max(1, Math.ceil(retryAfterSeconds / 60)),
    };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function forceDeviceLockout(
  deviceFingerprint: string,
  identifier?: string,
  durationSeconds?: number
): number {
  const now = Date.now();
  const durationMs =
    typeof durationSeconds === 'number' && durationSeconds > 0
      ? durationSeconds * 1000
      : LOCKOUT_WINDOW_MS;
  const lockedUntil = now + durationMs;
  const map = readThrottleMap();
  map[`device:${deviceFingerprint}`] = { attempts: [now, now, now, now], lockedUntil };
  if (identifier && identifier.trim()) {
    map[identifier.trim().toLowerCase()] = { attempts: [now, now, now, now], lockedUntil };
  }
  writeThrottleMap(map);
  return Math.ceil(durationMs / 1000);
}

export function recordFailedLoginAttempt(
  identifier: string,
  deviceFingerprint?: string
): {
  remainingAttempts: number;
  lockedSeconds?: number;
  lockedMinutes?: number;
} {
  const keys = [identifier.trim().toLowerCase() || '__global__'];
  if (deviceFingerprint) {
    keys.push(`device:${deviceFingerprint}`);
  }
  const now = Date.now();
  const map = readThrottleMap();
  let minRemaining = MAX_LOGIN_ATTEMPTS;
  let locked = false;

  for (const key of keys) {
    const current = map[key] || { attempts: [] };
    const recent = current.attempts.filter((ts) => now - ts < LOCKOUT_WINDOW_MS);
    recent.push(now);

    if (recent.length >= MAX_LOGIN_ATTEMPTS) {
      map[key] = { attempts: recent, lockedUntil: now + LOCKOUT_WINDOW_MS };
      locked = true;
      minRemaining = 0;
    } else {
      map[key] = { attempts: recent };
      minRemaining = Math.min(minRemaining, MAX_LOGIN_ATTEMPTS - recent.length);
    }
  }

  writeThrottleMap(map);

  if (locked) {
    return {
      remainingAttempts: 0,
      lockedSeconds: Math.ceil(LOCKOUT_WINDOW_MS / 1000),
      lockedMinutes: Math.ceil(LOCKOUT_WINDOW_MS / 60_000),
    };
  }

  return { remainingAttempts: minRemaining };
}

export function clearFailedLoginAttempts(
  identifier: string,
  deviceFingerprint?: string
): void {
  const map = readThrottleMap();
  const keys = [identifier.trim().toLowerCase() || '__global__'];
  if (deviceFingerprint) keys.push(`device:${deviceFingerprint}`);
  let changed = false;
  for (const key of keys) {
    if (key in map) {
      delete map[key];
      changed = true;
    }
  }
  if (changed) writeThrottleMap(map);
}
