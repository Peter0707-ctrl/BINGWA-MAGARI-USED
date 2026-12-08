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
