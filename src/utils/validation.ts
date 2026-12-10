const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024; // 15 MB hard ceiling per uploaded file

const ALLOWED_DOCUMENT_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const ALLOWED_DOCUMENT_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.gif']);

export function sanitizeText(value: string, maxLength = 500): string {
  // Strip ASCII control characters (except newlines/tabs) and enforce max length
  let cleaned = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if ((code >= 0 && code <= 8) || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127) {
      continue;
    }
    cleaned += value[i];
  }
  return cleaned.trim().slice(0, maxLength);
}

export function isValidEmail(email: string): boolean {
  const clean = email.trim();
  if (!clean || clean.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
}

export function isValidPhone(phone: string): boolean {
  const compact = phone.replace(/[\s\-()]/g, '');
  return /^\+?[0-9]{9,15}$/.test(compact);
}

/**
 * Strips non-digits and caps at 20 digits (Tanzanian NIDA National ID standard).
 */
export function normalizeNidaDigits(value: string): string {
  return String(value || '')
    .replace(/\D/g, '')
    .slice(0, 20);
}

/**
 * Formats Tanzanian NIDA digits into official 8-5-5-2 blocks: XXXXXXXX-XXXXX-XXXXX-XX (20 digits).
 */
export function formatNidaInput(value: string): string {
  const d = normalizeNidaDigits(value);
  if (d.length <= 8) return d;
  if (d.length <= 13) return `${d.slice(0, 8)}-${d.slice(8)}`;
  if (d.length <= 18) return `${d.slice(0, 8)}-${d.slice(8, 13)}-${d.slice(13)}`;
  return `${d.slice(0, 8)}-${d.slice(8, 13)}-${d.slice(13, 18)}-${d.slice(18, 20)}`;
}

/**
 * Strict validator for Tanzanian 20-digit NIDA numbers.
 * Prevents typos (missing/extra digits or dummy repeated digits like 00000000000000000000).
 */
export function validateTanzanianNida(
  value: string,
  label = 'NIDA Number',
  required = true
): { ok: boolean; digits: string; formatted: string; reason?: string } {
  const digits = normalizeNidaDigits(value);
  const formatted = formatNidaInput(digits);
  if (!digits) {
    if (!required) return { ok: true, digits: '', formatted: '' };
    return {
      ok: false,
      digits: '',
      formatted: '',
      reason: `${label} is required (must be exactly 20 digits: XXXXXXXX-XXXXX-XXXXX-XX).`,
    };
  }
  if (digits.length !== 20) {
    return {
      ok: false,
      digits,
      formatted,
      reason: `${label} must be exactly 20 digits (currently ${digits.length}/20). Format: XXXXXXXX-XXXXX-XXXXX-XX.`,
    };
  }
  if (/^(\d)\1{19}$/.test(digits)) {
    return {
      ok: false,
      digits,
      formatted,
      reason: `${label} cannot be 20 repeated identical digits. Enter the real NIDA number.`,
    };
  }
  return { ok: true, digits, formatted };
}

/**
 * Formats Tanzanian TRA TIN into XXX-XXX-XXX (9 digits).
 */
export function formatTinInput(value: string): string {
  const d = String(value || '')
    .replace(/\D/g, '')
    .slice(0, 9);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6, 9)}`;
}

export function validateTanzanianTin(
  value: string,
  label = 'TRA TIN',
  required = false
): { ok: boolean; digits: string; formatted: string; reason?: string } {
  const digits = String(value || '')
    .replace(/\D/g, '')
    .slice(0, 9);
  const formatted = formatTinInput(digits);
  if (!digits) {
    if (!required) return { ok: true, digits: '', formatted: '' };
    return { ok: false, digits: '', formatted: '', reason: `${label} is required (9 digits).` };
  }
  if (digits.length !== 9) {
    return {
      ok: false,
      digits,
      formatted,
      reason: `${label} must be exactly 9 digits (currently ${digits.length}/9). Format: XXX-XXX-XXX.`,
    };
  }
  return { ok: true, digits, formatted };
}

export function validatePositiveAmount(amount: number, label = 'Amount'): {
  ok: boolean;
  reason?: string;
} {
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, reason: `${label} must be a valid number greater than 0.` };
  }
  if (amount > 10_000_000_000) {
    return { ok: false, reason: `${label} exceeds maximum supported transaction limit.` };
  }
  return { ok: true };
}

export function validateDocumentFile(file: File): { ok: boolean; reason?: string } {
  if (!file || file.size <= 0) {
    return { ok: false, reason: 'Selected file is empty. Please choose a valid image or PDF.' };
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      reason: `File "${file.name}" is ${mb} MB. Maximum allowed upload size is 15 MB.`,
    };
  }
  const mime = (file.type || '').toLowerCase();
  const extMatch = file.name.toLowerCase().match(/\.[a-z0-9]+$/);
  const ext = extMatch ? extMatch[0] : '';
  if (!ALLOWED_DOCUMENT_MIMES.has(mime) && !ALLOWED_DOCUMENT_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      reason: `Unsupported file type for "${file.name}". Upload a JPG, PNG, WEBP, or PDF file.`,
    };
  }
  return { ok: true };
}

export function validateServerUrl(rawUrl: string): { ok: boolean; normalized?: string; reason?: string } {
  const clean = rawUrl.trim().replace(/\/+$/, '');
  if (!clean) {
    return { ok: false, reason: 'Enter a valid server URL (e.g. https://your-app.up.railway.app).' };
  }
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: 'Server URL must use https:// or http://.' };
    }
    return { ok: true, normalized: clean };
  } catch {
    return { ok: false, reason: 'Server URL format is invalid.' };
  }
}
