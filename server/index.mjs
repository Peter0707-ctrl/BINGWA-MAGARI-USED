import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStorageEngine } from './db.mjs';
import {
  createEncryptedServerBackup,
  getOffsiteConfig,
  mirrorDocumentToS3IfConfigured,
  sendSecurityAlertWebhook,
} from './backup.mjs';
import {
  buildOtpAuthUri,
  consumeRecoveryCode,
  generateRecoveryCodes,
  generateTotpSecret,
  isBossAccount,
  verifyTotpCode,
} from './totp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const DATA_DIR = path.resolve(process.env.BINGWA_DATA_DIR || path.join(__dirname, 'data'));
const BACKUP_DIR = path.resolve(process.env.BINGWA_BACKUP_DIR || path.join(__dirname, 'backups'));
const STATE_FILE = path.join(DATA_DIR, 'bingwa_db.json');
const SECRET_FILE = path.join(DATA_DIR, '.session_secret');
const LOCKOUT_FILE = path.join(DATA_DIR, 'security_lockouts.json');
const REVOKED_FILE = path.join(DATA_DIR, 'revoked_sessions.json');
const AUDIT_LOG_FILE = path.join(DATA_DIR, 'security_audit.jsonl');

const PORT = Number(process.env.PORT || 4000);
const HOST = process.env.HOST || '0.0.0.0';
const API_TOKEN = (process.env.BINGWA_API_TOKEN || '').trim();
const CORS_ORIGIN = (process.env.BINGWA_CORS_ORIGIN || '').trim();
const OFFICE_ALLOWED_IPS = (process.env.BINGWA_OFFICE_IPS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const TURNSTILE_SECRET_KEY = (process.env.BINGWA_TURNSTILE_SECRET_KEY || '').trim();
const TURNSTILE_SITE_KEY = (
  process.env.BINGWA_TURNSTILE_SITE_KEY ||
  process.env.VITE_TURNSTILE_SITE_KEY ||
  ''
).trim();
const MAX_BODY_BYTES = Number(process.env.BINGWA_MAX_BODY_BYTES || 60 * 1024 * 1024);
const MAX_AUTH_BODY_BYTES = 8 * 1024; // Strict 8 KB cap on auth payloads
const MAX_DOC_BODY_BYTES = 18 * 1024 * 1024; // 18 MB cap for single legal document upload
const AUTO_BACKUP_HOURS = Number(
  process.env.BINGWA_AUTO_BACKUP_HOURS !== undefined ? process.env.BINGWA_AUTO_BACKUP_HOURS : 6
);

const SESSION_COOKIE_NAME = 'bingwa_session';
const PBKDF2_ITERATIONS = 100_000;
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8-hour shift token
const SESSION_IDLE_TIMEOUT_MS = Number(process.env.BINGWA_SESSION_IDLE_MS || 15 * 60 * 1000); // 15-minute inactivity timeout
const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5-minute 2FA challenge token
const SETUP_2FA_TTL_MS = 10 * 60 * 1000; // 10-minute 2FA enrollment token
const LOGIN_MAX_FAILURES = 4; // Strict 4-attempt limit per account & device
const LOGIN_IP_MAX_FAILURES = 16; // Higher IP threshold so 1 typo on shared office Wi-Fi never locks out other staff
const LOGIN_LOCKOUT_MS = 30 * 60 * 1000; // 30-minute lockout
const SCANNER_BAN_MS = 60 * 60 * 1000; // 60-minute IP ban for exploit scanners
const API_RATE_WINDOW_MS = 60 * 1000; // 1 minute
const API_RATE_MAX_REQUESTS = 300;
const RESET_RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RESET_RATE_MAX_REQUESTS = 5;

// Default Bingwa Magari Used yard coordinates: 6°48'02.5"S 39°15'06.8"E (80m length & width)
const DEFAULT_YARD_NAME = 'Bingwa Magari Used';
const DEFAULT_YARD_RADIUS_METERS = 80;
const MAX_ACCEPTABLE_GPS_ACCURACY_METERS = 200;

const SCANNER_UA_REGEX =
  /\b(sqlmap|nikto|masscan|zgrab|nmap|hydra|gobuster|dirbuster|nuclei|acunetix|wpscan|havij|nessus)\b/i;

const PROBE_PATH_PREFIXES = [
  '/.env',
  '/.git',
  '/.aws',
  '/wp-login',
  '/wp-admin',
  '/xmlrpc.php',
  '/phpmyadmin',
  '/pma',
  '/config.php',
  '/vendor/phpunit',
  '/actuator',
  '/cgi-bin',
  '/shell.php',
];

const CRITICAL_ALERT_EVENTS = new Set([
  'LOGIN_LOCKED_4_FAILURES',
  'BOT_HONEYPOT_LOCKED',
  'SCANNER_IP_BANNED',
  'TOKEN_FINGERPRINT_MISMATCH',
  'TOKEN_FINGERPRINT_MISSING',
  'OFFICE_PC_IP_REJECTED',
  'OFFSITE_BACKUP_FAILED',
]);

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

function logServer(level, context, message, err) {
  const ts = new Date().toISOString();
  const detail = err instanceof Error ? err.stack || err.message : err ? String(err) : '';
  const line = `[${ts}] [${level}] [${context}] ${message}${detail ? ` | ${detail}` : ''}`;
  if (level === 'ERROR') {
    console.error(line);
  } else if (level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

function loadOrCreateSessionSecret() {
  if (process.env.BINGWA_SESSION_SECRET && process.env.BINGWA_SESSION_SECRET.trim().length >= 32) {
    return process.env.BINGWA_SESSION_SECRET.trim();
  }
  try {
    if (fs.existsSync(SECRET_FILE)) {
      const existing = fs.readFileSync(SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(SECRET_FILE, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch (err) {
    logServer('WARN', 'Secret', 'Falling back to ephemeral runtime session secret', err);
    return crypto.randomBytes(48).toString('hex');
  }
}

const SESSION_SECRET = loadOrCreateSessionSecret();
const BACKUP_ENCRYPTION_KEY = (process.env.BINGWA_BACKUP_ENCRYPTION_KEY || SESSION_SECRET).trim();

const storage = createStorageEngine({
  dataDir: DATA_DIR,
  stateFile: STATE_FILE,
  lockoutFile: LOCKOUT_FILE,
  revokedFile: REVOKED_FILE,
  auditLogFile: AUDIT_LOG_FILE,
  loginLockoutMs: LOGIN_LOCKOUT_MS,
  logServer,
});

const lockoutStore = storage.lockoutMap;
const apiRateStore = new Map();
const resetRateStore = new Map();
const scannerProbeHits = new Map();
let lastBackupMeta = null;

function appendSecurityAudit(event, meta = {}) {
  storage.appendAudit(event, meta);
  if (CRITICAL_ALERT_EVENTS.has(event)) {
    sendSecurityAlertWebhook(event, meta, logServer);
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const NO_CACHE_FILES = new Set([
  '/',
  '/index.html',
  '/pwa-early.js',
  '/sw.js',
  '/version.json',
  '/manifest.webmanifest',
  '/robots.txt',
]);

function isPrivateOrLoopbackIp(ip) {
  const clean = String(ip || '').replace(/^::ffff:/, '');
  return (
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean.startsWith('10.') ||
    clean.startsWith('192.168.') ||
    clean.startsWith('100.64.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)
  );
}

function getClientIp(req) {
  const remote = req.socket?.remoteAddress || 'unknown';
  if (isPrivateOrLoopbackIp(remote)) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) {
      return cfIp.trim();
    }
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
      const parts = fwd
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1];
    }
  }
  return remote;
}

function getDeviceFingerprintHeader(req) {
  const raw = String(req.headers['x-device-fingerprint'] || '').trim();
  if (!raw || raw.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(raw)) return null;
  return raw;
}

function getDeviceLabelHeader(req) {
  return String(req.headers['x-device-label'] || 'Unknown Device').slice(0, 64);
}

function parseCookies(req) {
  const raw = String(req.headers.cookie || '');
  const map = {};
  if (!raw) return map;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        map[key] = decodeURIComponent(val);
      } catch {
        map[key] = val;
      }
    }
  }
  return map;
}

function buildSessionSetCookieHeader(req, token) {
  const isHttps = req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket?.encrypted);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/api',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function buildClearSessionCookieHeader(req) {
  const isHttps = req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket?.encrypted);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/api',
    'Max-Age=0',
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

// Server-authoritative Dar es Salaam (EAT, UTC+3) date & time for tamper-proof attendance logs
function getTanzaniaServerDateTime() {
  const now = new Date();
  const eatMs = now.getTime() + 3 * 60 * 60 * 1000;
  const eat = new Date(eatMs);
  const y = eat.getUTCFullYear();
  const m = String(eat.getUTCMonth() + 1).padStart(2, '0');
  const d = String(eat.getUTCDate()).padStart(2, '0');
  const hh = String(eat.getUTCHours()).padStart(2, '0');
  const mm = String(eat.getUTCMinutes()).padStart(2, '0');
  return {
    dateIso: `${y}-${m}-${d}`,
    timeHm: `${hh}:${mm}`,
    hour: eat.getUTCHours(),
    minute: eat.getUTCMinutes(),
  };
}

// Authoritative server-side geofence math: checks BOTH Haversine distance AND 80m N/S length & E/W width
function evaluateYardGeofence(userLat, userLng, yardLat, yardLng, limitMeters = DEFAULT_YARD_RADIUS_METERS) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(userLat - yardLat);
  const dLng = toRad(userLng - yardLng);
  const avgLat = toRad((userLat + yardLat) / 2);

  const northSouthMeters = Math.round(Math.abs(dLat * R) * 10) / 10;
  const eastWestMeters = Math.round(Math.abs(dLng * Math.cos(avgLat) * R) * 10) / 10;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(yardLat)) *
      Math.cos(toRad(userLat)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const distanceMeters = Math.round(R * c * 10) / 10;

  const maxLimit = Math.max(15, Math.min(500, Number(limitMeters) || DEFAULT_YARD_RADIUS_METERS));
  const withinLength = northSouthMeters <= maxLimit;
  const withinWidth = eastWestMeters <= maxLimit;
  const inside = withinLength && withinWidth && distanceMeters <= maxLimit;

  return {
    inside,
    distanceMeters,
    northSouthMeters,
    eastWestMeters,
    limitMeters: maxLimit,
  };
}

function checkRateLimit(store, key, maxHits, windowMs) {
  const now = Date.now();
  const hits = (store.get(key) || []).filter((ts) => now - ts < windowMs);
  if (hits.length >= maxHits) {
    const oldest = hits[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    store.set(key, hits);
    return { allowed: false, retryAfterSec };
  }
  hits.push(now);
  store.set(key, hits);
  return { allowed: true, retryAfterSec: 0 };
}

function checkKeysLocked(keys) {
  const now = Date.now();
  let maxRemainingMs = 0;
  for (const key of keys) {
    if (!key) continue;
    const rec = lockoutStore.get(key);
    if (rec?.lockedUntil && now < rec.lockedUntil) {
      maxRemainingMs = Math.max(maxRemainingMs, rec.lockedUntil - now);
    }
  }
  if (maxRemainingMs > 0) {
    return { locked: true, retryAfterSec: Math.max(1, Math.ceil(maxRemainingMs / 1000)) };
  }
  return { locked: false, retryAfterSec: 0 };
}

function forceLockKeys(keys, durationMs = LOGIN_LOCKOUT_MS) {
  const now = Date.now();
  const lockedUntil = now + durationMs;
  for (const key of keys) {
    if (!key) continue;
    lockoutStore.set(key, { attempts: [now, now, now, now], lockedUntil });
  }
  storage.persistLockoutsAsync();
  return Math.ceil(durationMs / 1000);
}

function normalizeTzPhone(raw) {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 10) return `255${digits.slice(1)}`;
  if (digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))) return `255${digits}`;
  return digits;
}

function findStaffByLoginIdentifier(staffList, rawIdentifier) {
  const norm = String(rawIdentifier || '').trim().toLowerCase();
  if (!norm) return null;
  const compactPhone = norm.replace(/\s+/g, '');
  const normTzPhone = normalizeTzPhone(norm);
  return (
    staffList.find((s) => {
      if (String(s.username || '').trim().toLowerCase() === norm) return true;
      if (String(s.email || '').trim().toLowerCase() === norm) return true;
      const emailLocal = String(s.email || '').trim().split('@')[0].toLowerCase();
      if (emailLocal && emailLocal === norm) return true;
      const staffPhoneCompact = String(s.phone || '').replace(/\s+/g, '').toLowerCase();
      if (staffPhoneCompact && staffPhoneCompact === compactPhone) return true;
      if (normTzPhone && normTzPhone.length >= 9 && normalizeTzPhone(s.phone) === normTzPhone) {
        return true;
      }
      return false;
    }) || null
  );
}

function recordLoginFailures(keys, ownerIdentifier = '') {
  const now = Date.now();
  let lockedNow = false;
  let minRemaining = LOGIN_MAX_FAILURES;
  const cleanOwner = String(ownerIdentifier || '').trim().toLowerCase();

  for (const key of keys) {
    if (!key) continue;
    const threshold = key.startsWith('ip:') ? LOGIN_IP_MAX_FAILURES : LOGIN_MAX_FAILURES;
    const current = lockoutStore.get(key) || { attempts: [], lockedUntil: 0 };
    const recent = current.attempts.filter((ts) => now - ts < LOGIN_LOCKOUT_MS);
    recent.push(now);
    const metaOwner = cleanOwner || current.ownerIdentifier || undefined;
    if (recent.length >= threshold) {
      lockoutStore.set(key, {
        attempts: recent,
        lockedUntil: now + LOGIN_LOCKOUT_MS,
        ownerIdentifier: metaOwner,
      });
      lockedNow = true;
      minRemaining = 0;
    } else {
      lockoutStore.set(key, {
        attempts: recent,
        lockedUntil: current.lockedUntil || 0,
        ownerIdentifier: metaOwner,
      });
      if (!key.startsWith('ip:')) {
        minRemaining = Math.min(minRemaining, Math.max(0, threshold - recent.length));
      }
    }
  }
  storage.persistLockoutsAsync();
  return {
    lockedNow,
    remainingAttempts: minRemaining,
    retryAfterSec: lockedNow ? Math.ceil(LOGIN_LOCKOUT_MS / 1000) : 0,
  };
}

function unlockStaffMemberLockouts(staffMember) {
  if (!staffMember) return 0;
  const identifiers = new Set(
    [
      String(staffMember.email || '').trim().toLowerCase(),
      String(staffMember.email || '').split('@')[0].trim().toLowerCase(),
      String(staffMember.username || '').trim().toLowerCase(),
      String(staffMember.phone || '').replace(/\s+/g, '').trim().toLowerCase(),
    ].filter(Boolean)
  );
  const keysToClear = [];
  for (const id of identifiers) {
    keysToClear.push(`acct:${id}`);
  }
  for (const [key, rec] of lockoutStore.entries()) {
    if (key.startsWith('ban:')) continue; // Never clear exploit scanner bans
    if (rec?.ownerIdentifier && identifiers.has(String(rec.ownerIdentifier).toLowerCase())) {
      keysToClear.push(key);
    }
  }
  const uniqueKeys = [...new Set(keysToClear)];
  const before = uniqueKeys.filter((k) => lockoutStore.has(k)).length;
  if (before > 0) {
    clearLoginFailures(uniqueKeys);
  }
  return before;
}

function clearLoginFailures(keys) {
  let changed = false;
  for (const key of keys) {
    if (key && lockoutStore.has(key)) {
      lockoutStore.delete(key);
      storage.deleteLockoutKeyAsync(key);
      changed = true;
    }
  }
  if (changed) storage.persistLockoutsAsync();
}

function listActiveLockouts() {
  const now = Date.now();
  const active = [];
  for (const [key, rec] of lockoutStore.entries()) {
    if (rec?.lockedUntil && rec.lockedUntil > now) {
      const colonIdx = key.indexOf(':');
      const prefix = colonIdx > 0 ? key.slice(0, colonIdx) : 'unknown';
      const target = colonIdx > 0 ? key.slice(colonIdx + 1) : key;
      const type =
        prefix === 'ip'
          ? 'ip'
          : prefix === 'fp'
          ? 'device'
          : prefix === 'acct'
          ? 'account'
          : prefix === 'ban'
          ? 'ban'
          : 'other';
      active.push({
        key,
        type,
        target,
        remainingSeconds: Math.max(1, Math.ceil((rec.lockedUntil - now) / 1000)),
        attempts: Array.isArray(rec.attempts) ? rec.attempts.length : 0,
      });
    }
  }
  return active.sort((a, b) => b.remainingSeconds - a.remainingSeconds);
}

function isOriginAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const hostHeader = req.headers.host || '';
  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.host === hostHeader) return true;
  } catch {
    return false;
  }
  if (CORS_ORIGIN) {
    const allowed = CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean);
    return allowed.includes(origin);
  }
  return false;
}

function buildSecurityHeaders(req) {
  const scriptSrc = TURNSTILE_SITE_KEY
    ? "script-src 'self' https://challenges.cloudflare.com"
    : "script-src 'self'";
  const frameSrc = TURNSTILE_SITE_KEY ? 'frame-src https://challenges.cloudflare.com;' : '';
  const connectSrc = TURNSTILE_SITE_KEY
    ? "connect-src 'self' https://challenges.cloudflare.com"
    : "connect-src 'self'";
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Content-Security-Policy':
      `default-src 'self'; ${scriptSrc}; ${frameSrc} style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; ${connectSrc}; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
  };
  if (req.headers['x-forwarded-proto'] === 'https') {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  if (CORS_ORIGIN && req.headers.origin) {
    const reqOrigin = String(req.headers.origin).trim();
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    let isCrossOrigin = true;
    try {
      const parsedOrigin = new URL(reqOrigin);
      if (reqHost && parsedOrigin.host.toLowerCase() === reqHost) {
        isCrossOrigin = false;
      }
    } catch {
      isCrossOrigin = false;
    }
    const allowedOrigins = CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean);
    if (isCrossOrigin && allowedOrigins.includes(reqOrigin)) {
      headers['Access-Control-Allow-Origin'] = reqOrigin;
      headers['Access-Control-Allow-Credentials'] = 'true';
      headers.Vary = 'Origin';
      if (req.method === 'OPTIONS') {
        headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, OPTIONS';
        headers['Access-Control-Allow-Headers'] =
          'Content-Type, Authorization, X-Device-Fingerprint, X-Device-Label';
      }
    }
  }
  return headers;
}

function hashPassword(plain, saltHex = crypto.randomBytes(16).toString('hex')) {
  const derivedHex = crypto
    .pbkdf2Sync(String(plain), Buffer.from(saltHex, 'hex'), PBKDF2_ITERATIONS, 32, 'sha256')
    .toString('hex');
  return `pbkdf2$${PBKDF2_ITERATIONS}$${saltHex}$${derivedHex}`;
}

function verifyPassword(plain, stored) {
  if (!plain || !stored) return false;
  const cleanPlain = String(plain).trim();
  const cleanStored = String(stored).trim();

  if (cleanStored.startsWith('pbkdf2$')) {
    const parts = cleanStored.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    const saltHex = parts[2];
    const expectedHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 10_000 || !saltHex || !expectedHex) {
      return false;
    }
    const candidateHex = crypto
      .pbkdf2Sync(cleanPlain, Buffer.from(saltHex, 'hex'), iterations, 32, 'sha256')
      .toString('hex');
    const a = Buffer.from(candidateHex, 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  if (cleanStored.includes(':')) {
    const [salt, originalHash] = cleanStored.split(':');
    const candidate = crypto.pbkdf2Sync(cleanPlain, salt, 100_000, 64, 'sha512').toString('hex');
    const a = Buffer.from(candidate, 'hex');
    const b = Buffer.from(originalHash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  return false;
}

function validateStrongPassword(password) {
  const clean = String(password || '').trim();
  if (clean.length < 8) return 'Password must be at least 8 characters long.';
  if (clean.length > 128) return 'Password must not exceed 128 characters.';
  if (!/[a-zA-Z]/.test(clean) || !/[0-9]/.test(clean)) {
    return 'Password must contain both letters and at least one number.';
  }
  return null;
}

function signSignedPayload(payloadObj) {
  const encoded = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySignedPayload(token) {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload || typeof payload.exp !== 'number' || Date.now() >= payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function signSessionToken(user, deviceFingerprint = null) {
  const now = Date.now();
  const jti = crypto.randomBytes(16).toString('hex');
  const payload = {
    purpose: 'session',
    sub: user.id,
    roleId: user.roleId,
    fp: deviceFingerprint || undefined,
    jti,
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  storage.touchActiveSession(jti, user.id, now, payload.exp);
  return { token: signSignedPayload(payload), expiresAt: new Date(payload.exp).toISOString() };
}

function verifySessionToken(token) {
  const payload = verifySignedPayload(token);
  if (!payload || typeof payload.sub !== 'string') return null;
  if (payload.purpose && payload.purpose !== 'session') return null;
  if (payload.jti && storage.isSessionRevoked(payload.jti)) return null;
  return payload;
}

async function verifyTurnstileToken(token, remoteIp) {
  if (!TURNSTILE_SECRET_KEY) return true;
  if (!token || typeof token !== 'string' || !token.trim()) return false;
  try {
    const form = new URLSearchParams();
    form.set('secret', TURNSTILE_SECRET_KEY);
    form.set('response', token.trim());
    if (remoteIp && remoteIp !== 'unknown') form.set('remoteip', remoteIp);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const data = await res.json();
    return Boolean(data && data.success);
  } catch (err) {
    logServer('WARN', 'Turnstile', 'Turnstile verification call failed', err);
    return false;
  }
}

function readDb() {
  return storage.readStateSync();
}

function getDbData(db) {
  if (!db || typeof db !== 'object') return null;
  return 'data' in db && db.data && typeof db.data === 'object' ? db.data : db;
}

function getStaffList(db) {
  const data = getDbData(db);
  return Array.isArray(data?.staff) ? data.staff : [];
}

function hasTeamReportLeadAccess(user) {
  if (!user || user.status === 'Revoked') return false;
  if (user.canViewTeamReports === true) return true;
  if (user.canViewTeamReports === false) return false;
  const normEmail = String(user.email || '').trim().toLowerCase();
  const normUsername = String(user.username || '').trim().toLowerCase();
  const normName = String(user.fullName || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return (
    normEmail === 'isihakaomarym@gmail.com' ||
    normUsername === 'isihakaomarym@gmail.com' ||
    normName === 'isihaka mwinyimadi'
  );
}

function userHasPermission(db, user, perm) {
  if (!user) return true;
  if (user.roleId === 'role-boss') return true;
  const data = getDbData(db);
  const roles = Array.isArray(data?.roles) ? data.roles : [];
  const role = roles.find((r) => r.id === user.roleId);
  return Boolean(role && Array.isArray(role.permissions) && role.permissions.includes(perm));
}

function buildAccessContext(db, user) {
  if (!user) {
    return {
      isMachine: true,
      userId: null,
      roleId: 'role-boss',
      isFullAccess: true,
      canViewCostProfit: true,
      canApproveSales: true,
      canApproveExpenses: true,
      canManageLipa: true,
      canManageSales: true,
      canManageVehicles: true,
      canManageStaff: true,
      canProvisionStaff: true,
      canManageOfficeSettings: true,
      canSeeAllSales: true,
      canSeeExpenses: true,
      canSeeReconciliations: true,
      canSeeRecycleBin: true,
    };
  }
  const isBoss = user.roleId === 'role-boss';
  const isFullAccess = isBoss || userHasPermission(db, user, 'view_all_staff_reports');
  const canViewCostProfit = isBoss || userHasPermission(db, user, 'view_cost_profit');
  const canApproveSales = isBoss || userHasPermission(db, user, 'approve_sales');
  const canApproveExpenses = isBoss || canApproveSales || canViewCostProfit;
  const canManageLipa = isBoss || userHasPermission(db, user, 'manage_lipa_polepole');
  const canManageSales = isBoss || userHasPermission(db, user, 'manage_sales');
  const canManageVehicles = isBoss || userHasPermission(db, user, 'manage_vehicles');
  const canManageStaff = isBoss || userHasPermission(db, user, 'manage_staff_access');
  const canProvisionStaff =
    isBoss || canManageStaff || user.roleId === 'role-it' || userHasPermission(db, user, 'manage_it_assets');
  const canManageOfficeSettings = isBoss || userHasPermission(db, user, 'manage_office_settings');
  const canSeeAllSales = isFullAccess || canManageLipa || canApproveSales;
  const canSeeExpenses = isFullAccess || userHasPermission(db, user, 'manage_expenses');
  const canSeeReconciliations = isFullAccess || canViewCostProfit || canManageLipa;
  const canSeeRecycleBin = isBoss || canManageOfficeSettings;

  return {
    isMachine: false,
    userId: user.id,
    roleId: user.roleId,
    isFullAccess,
    canViewCostProfit,
    canApproveSales,
    canApproveExpenses,
    canManageLipa,
    canManageSales,
    canManageVehicles,
    canManageStaff,
    canProvisionStaff,
    canManageOfficeSettings,
    canSeeAllSales,
    canSeeExpenses,
    canSeeReconciliations,
    canSeeRecycleBin,
  };
}

// Shared row-level visibility rules used by BOTH GET filtering AND PUT safe-merge
function canSeeDeal(deal, ctx) {
  if (!deal || ctx.isFullAccess) return true;
  if (ctx.roleId === 'role-sales') {
    return deal.assignedSalesStaffId === ctx.userId || deal.receivedByStaffId === ctx.userId;
  }
  if (ctx.roleId === 'role-operations') {
    return deal.inspectorStaffId === ctx.userId;
  }
  if (ctx.roleId === 'role-secretary') {
    return deal.receivedByStaffId === ctx.userId;
  }
  if (ctx.roleId === 'role-it') {
    return false;
  }
  return (
    deal.assignedSalesStaffId === ctx.userId ||
    deal.inspectorStaffId === ctx.userId ||
    deal.receivedByStaffId === ctx.userId
  );
}

function canSeeLead(lead, ctx) {
  if (!lead || ctx.canSeeAllSales) return true;
  return lead.salesStaffId === ctx.userId || lead.assignedStaffId === ctx.userId;
}

function canSeeSale(sale, ctx) {
  if (!sale || ctx.canSeeAllSales) return true;
  return (
    sale.salesStaffId === ctx.userId ||
    sale.originalSalesStaffId === ctx.userId ||
    sale.salesAgentId === ctx.userId
  );
}

function canSeeAttendance(rec, ctx) {
  if (!rec || ctx.isFullAccess) return true;
  return rec.staffId === ctx.userId;
}

function canSeeActivityLog(log, ctx) {
  if (!log || ctx.isFullAccess) return true;
  return log.staffId === ctx.userId;
}

function mergeVisibleWithHidden(incomingArr, existingArr, isVisibleFn) {
  const existing = Array.isArray(existingArr) ? existingArr : [];
  const incoming = Array.isArray(incomingArr) ? incomingArr : [];
  const hidden = existing.filter((item) => !isVisibleFn(item));
  const hiddenIds = new Set(hidden.map((item) => item?.id).filter(Boolean));
  const safeIncoming = incoming.filter((item) => !item?.id || !hiddenIds.has(item.id));
  return [...safeIncoming, ...hidden];
}

function sanitizeStaffForStorage(incomingStaff, existingStaff) {
  if (!Array.isArray(incomingStaff)) return [];
  const existingById = new Map((existingStaff || []).map((s) => [s.id, s]));
  return incomingStaff.map((member) => {
    const prev = existingById.get(member.id);
    const incomingHash =
      typeof member.passwordHash === 'string' && member.passwordHash.startsWith('pbkdf2$')
        ? member.passwordHash
        : typeof member.pin === 'string' && member.pin.trim()
        ? hashPassword(member.pin.trim())
        : undefined;

    const sanitized = { ...member };
    delete sanitized.pin;

    if (prev && prev.passwordHash) {
      // NEVER let a stale browser tab overwrite an existing staff member's password via PUT /api/state.
      // Only accept a replacement hash when paired with a strictly newer passwordUpdatedAt timestamp.
      const prevUpdatedAt = Number(prev.passwordUpdatedAt || 0);
      const incomingUpdatedAt = Number(member.passwordUpdatedAt || 0);
      const isNewerPasswordUpdate = Boolean(
        incomingHash &&
          incomingHash !== prev.passwordHash &&
          incomingUpdatedAt > prevUpdatedAt
      );
      if (isNewerPasswordUpdate) {
        sanitized.passwordHash = incomingHash;
        sanitized.passwordUpdatedAt = incomingUpdatedAt;
      } else {
        sanitized.passwordHash = prev.passwordHash;
        if (prevUpdatedAt > 0) sanitized.passwordUpdatedAt = prevUpdatedAt;
        // Never let a stale tab revert a user who already changed their temporary password back to Pending
        if (prev.mustChangePassword === false) {
          sanitized.mustChangePassword = false;
        }
      }
    } else if (incomingHash) {
      sanitized.passwordHash = incomingHash;
      sanitized.passwordUpdatedAt = Number(member.passwordUpdatedAt || Date.now());
    }

    if (isBossAccount(sanitized)) {
      delete sanitized.totpEnabled;
      delete sanitized.totpSecret;
      delete sanitized.totpRecoveryCodes;
    } else if (prev) {
      if (sanitized.totpSecret === undefined && prev.totpSecret) {
        sanitized.totpSecret = prev.totpSecret;
      }
      if (sanitized.totpRecoveryCodes === undefined && Array.isArray(prev.totpRecoveryCodes)) {
        sanitized.totpRecoveryCodes = prev.totpRecoveryCodes;
      }
      if (sanitized.totpEnabled === undefined && prev.totpEnabled) {
        sanitized.totpEnabled = prev.totpEnabled;
      }
    }
    return sanitized;
  });
}

// Shield secret costs, boss profits, auth secrets, AND enforce row-level data isolation on GET /api/state
function sanitizeStateForClient(db, ctx) {
  if (!db || typeof db !== 'object') return db;
  const sanitizeInner = (inner) => {
    const cleanStaff = Array.isArray(inner.staff)
      ? inner.staff.map((member) => {
          const isSelf = ctx.userId && member.id === ctx.userId;
          const clean = {
            ...member,
            hasPassword: Boolean(member.passwordHash),
            totpEnabled: !isBossAccount(member) && Boolean(member.totpEnabled && member.totpSecret),
          };
          delete clean.passwordHash;
          delete clean.pin;
          delete clean.totpSecret;
          delete clean.totpRecoveryCodes;
          if (!ctx.canManageStaff && !ctx.isFullAccess && !isSelf) {
            delete clean.warnings;
            delete clean.revokedReason;
          }
          return clean;
        })
      : [];

    const cleanVehicles = Array.isArray(inner.vehicles)
      ? inner.vehicles.map((v) => (ctx.canViewCostProfit ? v : { ...v, buyingPriceTzs: 0 }))
      : [];

    const cleanSales = Array.isArray(inner.sales)
      ? inner.sales
          .filter((s) => canSeeSale(s, ctx))
          .map((s) => {
            if (ctx.canViewCostProfit) return s;
            const copy = { ...s };
            delete copy.bossProfitTzs;
            delete copy.bossProfitNote;
            return copy;
          })
      : [];

    const cleanDeals = Array.isArray(inner.dealFiles)
      ? inner.dealFiles
          .filter((d) => canSeeDeal(d, ctx))
          .map((d) => {
            if (ctx.canViewCostProfit) return d;
            const copy = { ...d };
            delete copy.bossProfitTzs;
            delete copy.bossProfitNote;
            return copy;
          })
      : [];

    const cleanLeads = Array.isArray(inner.leads)
      ? inner.leads.filter((l) => canSeeLead(l, ctx))
      : [];

    const cleanAttendance = Array.isArray(inner.attendance)
      ? inner.attendance.filter((a) => canSeeAttendance(a, ctx))
      : [];

    const cleanLogs = Array.isArray(inner.activityLogs)
      ? inner.activityLogs.filter((l) => canSeeActivityLog(l, ctx))
      : [];

    const cleanExpenses = ctx.canSeeExpenses && Array.isArray(inner.expenses) ? inner.expenses : [];
    const cleanReconciliations =
      ctx.canSeeReconciliations && Array.isArray(inner.reconciliations)
        ? inner.reconciliations
        : [];
    const cleanRecycleBin =
      ctx.canSeeRecycleBin && Array.isArray(inner.recycleBin) ? inner.recycleBin : [];

    return {
      ...inner,
      currentUserId: null,
      staff: cleanStaff,
      vehicles: cleanVehicles,
      sales: cleanSales,
      dealFiles: cleanDeals,
      leads: cleanLeads,
      attendance: cleanAttendance,
      activityLogs: cleanLogs,
      expenses: cleanExpenses,
      reconciliations: cleanReconciliations,
      recycleBin: cleanRecycleBin,
    };
  };

  if ('data' in db && db.data && typeof db.data === 'object') {
    const cleanEnvelope = { ...db, data: sanitizeInner(db.data) };
    // Never ship raw cross-user vaultDocuments inside GET /api/state; documents load on-demand via GET /api/documents/:id
    delete cleanEnvelope.vaultDocuments;
    return cleanEnvelope;
  }
  return sanitizeInner(db);
}

function mergeAppendOnlyById(incomingArr, existingArr) {
  const existing = Array.isArray(existingArr) ? existingArr : [];
  const incoming = Array.isArray(incomingArr) ? incomingArr : [];
  const existingIds = new Set(existing.map((item) => item?.id).filter(Boolean));
  const newlyAdded = incoming.filter((item) => item && item.id && !existingIds.has(item.id));
  return [...newlyAdded, ...existing];
}

function mergeSharedCollectionById(incomingArr, existingArr) {
  const existing = Array.isArray(existingArr) ? existingArr : [];
  const incoming = Array.isArray(incomingArr) ? incomingArr : [];
  const incomingById = new Map(incoming.filter((i) => i && i.id).map((i) => [i.id, i]));
  const merged = [];
  const seen = new Set();
  for (const item of incoming) {
    if (!item || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  for (const prev of existing) {
    if (!prev || !prev.id || seen.has(prev.id) || incomingById.has(prev.id)) continue;
    seen.add(prev.id);
    merged.push(prev);
  }
  return merged;
}

// Preserve shielded fields, enforce legal/financial immutability (Police & TRA evidence protection),
// prevent privilege escalation, AND safely merge row-isolated collections on PUT /api/state
function preserveShieldedFields(incomingInner, existingInner, ctx) {
  if (!existingInner || !ctx) return incomingInner;
  let next = { ...incomingInner };
  const isBoss = ctx.roleId === 'role-boss';

  // 1. Merge row-level isolated collections so filtered roles NEVER delete or overwrite hidden rows
  if (!ctx.isFullAccess) {
    next.dealFiles = mergeVisibleWithHidden(next.dealFiles, existingInner.dealFiles, (d) =>
      canSeeDeal(d, ctx)
    );
  }
  if (!ctx.canSeeAllSales) {
    next.sales = mergeVisibleWithHidden(next.sales, existingInner.sales, (s) =>
      canSeeSale(s, ctx)
    );
    next.leads = mergeVisibleWithHidden(next.leads, existingInner.leads, (l) =>
      canSeeLead(l, ctx)
    );
  }

  // 1b. Strictly append-only activityLogs: no user can delete historical audit trail entries
  next.activityLogs = mergeAppendOnlyById(next.activityLogs, existingInner.activityLogs);

  // 1c. Merge shared operational collections by ID for non-Boss callers so concurrent edits never wipe rows
  if (!isBoss) {
    for (const key of [
      'itTickets',
      'itAssets',
      'appointments',
      'officeTasks',
      'visitors',
      'garageJobs',
      'afterSalesLogs',
    ]) {
      if (Array.isArray(existingInner[key])) {
        next[key] = mergeSharedCollectionById(next[key], existingInner[key]);
      }
    }
  }

  if (!ctx.canSeeExpenses && Array.isArray(existingInner.expenses)) {
    next.expenses = existingInner.expenses;
  }
  if (!ctx.canSeeReconciliations && Array.isArray(existingInner.reconciliations)) {
    next.reconciliations = existingInner.reconciliations;
  }
  if (!ctx.canSeeRecycleBin && Array.isArray(existingInner.recycleBin)) {
    next.recycleBin = existingInner.recycleBin;
  }

  // 2. Tamper-proof Attendance Lock: non-admins cannot forge or backdate attendance via PUT /api/state
  if (!ctx.isFullAccess && !ctx.canManageStaff && Array.isArray(existingInner.attendance)) {
    next.attendance = existingInner.attendance;
  }

  // 3. Financial & Legal Evidence Immutability Locks (TRA & Police Audit Integrity)
  const existingSaleById = new Map(
    (Array.isArray(existingInner.sales) ? existingInner.sales : []).map((s) => [s.id, s])
  );
  const existingDealById = new Map(
    (Array.isArray(existingInner.dealFiles) ? existingInner.dealFiles : []).map((d) => [d.id, d])
  );
  const existingExpenseById = new Map(
    (Array.isArray(existingInner.expenses) ? existingInner.expenses : []).map((e) => [e.id, e])
  );

  if (Array.isArray(next.sales)) {
    // Non-Boss callers can never delete previously recorded sales
    const incomingSaleIds = new Set(next.sales.map((s) => s?.id).filter(Boolean));
    const missingApprovedSales = !isBoss
      ? (Array.isArray(existingInner.sales) ? existingInner.sales : []).filter(
          (prev) => prev && prev.id && !incomingSaleIds.has(prev.id) && prev.approvalStatus === 'Approved'
        )
      : [];

    next.sales = [...next.sales, ...missingApprovedSales].map((sale) => {
      const prev = existingSaleById.get(sale.id);
      const guarded = { ...sale };

      // 3a. Sales approval lock: non-approvers cannot self-approve or decline sales
      if (!ctx.canApproveSales) {
        if (prev) {
          guarded.approvalStatus = prev.approvalStatus;
          if (prev.approvedByStaffId !== undefined) guarded.approvedByStaffId = prev.approvedByStaffId;
          if (prev.approvedAt !== undefined) guarded.approvedAt = prev.approvedAt;
        } else if (guarded.approvalStatus === 'Approved' || guarded.approvalStatus === 'Declined') {
          guarded.approvalStatus = 'Pending Approval';
          delete guarded.approvedByStaffId;
          delete guarded.approvedAt;
        }
      }

      // 3b. Immutable Approved Sale Legal Fields (for non-Boss callers)
      if (prev && prev.approvalStatus === 'Approved' && !isBoss) {
        guarded.totalPriceTzs = prev.totalPriceTzs;
        guarded.depositTzs = prev.depositTzs;
        guarded.customerName = prev.customerName;
        guarded.customerNida = prev.customerNida;
        guarded.regNumber = prev.regNumber;
        guarded.vehicleId = prev.vehicleId;
        guarded.vehicleLabel = prev.vehicleLabel;
        guarded.createdAtDate = prev.createdAtDate;
        guarded.salesStaffId = prev.salesStaffId;
      }

      // 3c. Protect uploaded legal documents/receipts from deletion on existing sales
      if (prev && !isBoss) {
        for (const docField of [
          'receiptFileDataUrl',
          'receiptFileName',
          'nidaFileDataUrl',
          'nidaFileName',
          'contractFileDataUrl',
          'regCardFileDataUrl',
          'regCardFileName',
        ]) {
          if (prev[docField] && !guarded[docField]) {
            guarded[docField] = prev[docField];
          }
        }
      }

      // 3d. Append-only Lipa Polepole payment ledger protection for non-Boss callers
      if (prev && Array.isArray(prev.payments) && !isBoss) {
        const canAddPayments = ctx.canManageLipa || ctx.canApproveSales || ctx.canManageSales;
        if (!canAddPayments) {
          guarded.payments = prev.payments;
          guarded.paidAmountTzs = prev.paidAmountTzs;
        } else {
          const incomingPayments = Array.isArray(guarded.payments) ? guarded.payments : [];
          const existingPayIds = new Set(prev.payments.map((p) => p.id));
          const newlyAdded = incomingPayments.filter((p) => p && p.id && !existingPayIds.has(p.id));
          guarded.payments = [...prev.payments, ...newlyAdded];
        }
      }

      // 3e. Secret boss profit shielding
      if (!ctx.canViewCostProfit && prev) {
        guarded.bossProfitTzs = prev.bossProfitTzs;
        guarded.bossProfitNote = prev.bossProfitNote;
        guarded.bossProfitUpdatedAt = prev.bossProfitUpdatedAt;
      }

      return guarded;
    });
  }

  if (Array.isArray(next.dealFiles)) {
    next.dealFiles = next.dealFiles.map((deal) => {
      const prev = existingDealById.get(deal.id);
      const guarded = { ...deal };
      if (!ctx.canApproveSales) {
        if (prev) {
          if (guarded.stage === 'Completed' && prev.stage !== 'Completed') {
            guarded.stage = prev.stage;
          }
          guarded.bossApprovedAt = prev.bossApprovedAt;
          guarded.bossApprovedByStaffId = prev.bossApprovedByStaffId;
        } else if (guarded.stage === 'Completed') {
          guarded.stage = 'At Boss Review';
          delete guarded.bossApprovedAt;
          delete guarded.bossApprovedByStaffId;
        }
      }
      // Protect uploaded Police/Buy-In verification & KYC legal files from accidental erasure
      if (prev && !isBoss) {
        for (const docField of [
          'receiptFileDataUrl',
          'receiptFileName',
          'nidaFileDataUrl',
          'nidaFileName',
          'contractFileDataUrl',
          'contractFileName',
          'regCardFileDataUrl',
          'regCardFileName',
          'buyInPoliceFileDataUrl',
          'buyInPoliceFileName',
        ]) {
          if (prev[docField] && !guarded[docField]) {
            guarded[docField] = prev[docField];
          }
        }
        if (prev.buyInVerification && !guarded.buyInVerification) {
          guarded.buyInVerification = prev.buyInVerification;
        }
      }
      if (!ctx.canViewCostProfit && prev) {
        guarded.bossProfitTzs = prev.bossProfitTzs;
        guarded.bossProfitNote = prev.bossProfitNote;
      }
      return guarded;
    });
  }

  if (Array.isArray(next.expenses)) {
    next.expenses = next.expenses.map((exp) => {
      const prev = existingExpenseById.get(exp.id);
      if (prev && !isBoss && (prev.status === 'Approved' || prev.status === 'Paid')) {
        // Lock approved/paid expenses against post-approval amount/description tampering
        return {
          ...exp,
          amountTzs: prev.amountTzs,
          description: prev.description,
          category: prev.category,
          status: ctx.canApproveExpenses ? exp.status : prev.status,
        };
      }
      if (!ctx.canApproveExpenses) {
        if (prev) {
          return { ...exp, status: prev.status };
        }
        if (exp.status === 'Approved' || exp.status === 'Paid') {
          return { ...exp, status: 'Pending' };
        }
      }
      return exp;
    });
  }

  // 4. Vehicle Inventory Protection: roles without manage_vehicles cannot delete vehicles or tamper with prices/VIN
  if (Array.isArray(existingInner.vehicles) && Array.isArray(next.vehicles)) {
    const existingVehById = new Map(existingInner.vehicles.map((v) => [v.id, v]));
    if (!ctx.canManageVehicles) {
      // Preserve every existing vehicle; allow non-managers (e.g. Sales) only safe status/keyHolder updates
      const incomingById = new Map(next.vehicles.filter((v) => v && v.id).map((v) => [v.id, v]));
      next.vehicles = existingInner.vehicles.map((prev) => {
        const inc = incomingById.get(prev.id);
        if (!inc) return prev;
        return {
          ...prev,
          status: inc.status || prev.status,
          keyHolderName: inc.keyHolderName ?? prev.keyHolderName,
          keyHolderStaffId: inc.keyHolderStaffId ?? prev.keyHolderStaffId,
          keyUpdatedAt: inc.keyUpdatedAt ?? prev.keyUpdatedAt,
        };
      });
    } else if (!ctx.canViewCostProfit) {
      next.vehicles = next.vehicles.map((v) => {
        const prev = existingVehById.get(v.id);
        return prev ? { ...v, buyingPriceTzs: prev.buyingPriceTzs } : v;
      });
    }
  }

  // 5. Prevent privilege escalation: non-admins cannot modify roles or office GPS settings
  if (!ctx.canManageOfficeSettings) {
    if (Array.isArray(existingInner.roles)) next.roles = existingInner.roles;
    if (Array.isArray(existingInner.offices)) next.offices = existingInner.offices;
  }

  // 6. Staff Protection: non-admins cannot tamper with staff; IT Support (canProvisionStaff) can add non-Boss accounts
  if (!ctx.canManageStaff && Array.isArray(existingInner.staff)) {
    if (ctx.canProvisionStaff && Array.isArray(next.staff)) {
      const existingIds = new Set(existingInner.staff.map((s) => s.id));
      const safeNewAccounts = next.staff.filter(
        (s) => s && s.id && !existingIds.has(s.id) && s.roleId !== 'role-boss' && !s.isPrimaryDirector
      );
      next.staff = [...safeNewAccounts, ...existingInner.staff];
    } else {
      next.staff = existingInner.staff;
    }
  }

  return next;
}

async function writeDbUnlocked(payload, accessCtx = null) {
  const existing = readDb();
  const prevRev = typeof existing?.revision === 'number' ? existing.revision : 0;
  const existingInner = getDbData(existing);
  const existingStaff = getStaffList(existing);
  const isEnvelope = payload && typeof payload === 'object' && 'data' in payload && payload.data;
  const rawInner = isEnvelope ? payload.data : payload;

  // Transparently archive any legacy inline vaultDocuments into immutable bingwa_documents table
  if (isEnvelope && payload.vaultDocuments && typeof payload.vaultDocuments === 'object') {
    for (const doc of Object.values(payload.vaultDocuments)) {
      if (doc && typeof doc.id === 'string' && typeof doc.dataBase64 === 'string') {
        const savedDoc = await storage.saveDocument({
          ...doc,
          uploadedByStaffId: accessCtx?.userId || 'legacy-sync',
        });
        void mirrorDocumentToS3IfConfigured(savedDoc, logServer);
      }
    }
  }

  const shieldedInner = accessCtx
    ? preserveShieldedFields(rawInner, existingInner, accessCtx)
    : rawInner;

  const nextInner = {
    ...shieldedInner,
    currentUserId: null,
    staff: sanitizeStaffForStorage(shieldedInner.staff, existingStaff),
  };

  let secured;
  if (isEnvelope) {
    const cleanPayload = { ...payload };
    delete cleanPayload.vaultDocuments;
    secured = {
      ...cleanPayload,
      revision: prevRev + 1,
      savedAt: new Date().toISOString(),
      data: nextInner,
    };
  } else {
    secured = {
      ...nextInner,
      revision: prevRev + 1,
      savedAt: new Date().toISOString(),
    };
  }

  return storage.saveState(secured);
}

async function writeDb(payload, accessCtx = null) {
  return storage.withWriteLock(() => writeDbUnlocked(payload, accessCtx));
}

async function mutateDbInner(mutator) {
  return storage.withWriteLock(async () => {
    const db = readDb();
    if (!db) return null;
    const isEnvelope = 'data' in db && db.data && typeof db.data === 'object';
    const inner = isEnvelope ? db.data : db;
    const nextInner = mutator({ ...inner });
    if (!nextInner) return null;
    const nextPayload = isEnvelope ? { ...db, data: nextInner } : nextInner;
    return writeDbUnlocked(nextPayload, null);
  });
}

async function mutateUserRecord(userId, updater) {
  let updatedUser = null;
  const saved = await mutateDbInner((inner) => {
    if (!Array.isArray(inner.staff)) return null;
    const nextStaff = inner.staff.map((member) => {
      if (member.id !== userId) return member;
      updatedUser = updater({ ...member });
      return updatedUser;
    });
    if (!updatedUser) return null;
    return { ...inner, staff: nextStaff };
  });
  return saved ? updatedUser : null;
}

function authenticateRequest(req) {
  const auth = String(req.headers.authorization || '').trim();
  const cookies = parseCookies(req);
  let token = '';
  let authSource = 'none';

  if (auth.startsWith('Bearer ')) {
    token = auth.slice('Bearer '.length).trim();
    authSource = 'bearer';
  } else if (cookies[SESSION_COOKIE_NAME]) {
    token = cookies[SESSION_COOKIE_NAME].trim();
    authSource = 'cookie';
  }

  if (!token) {
    return { ok: false, status: 401, error: 'Authentication required. Please sign in.' };
  }

  if (API_TOKEN && authSource === 'bearer') {
    const a = Buffer.from(token, 'utf8');
    const b = Buffer.from(API_TOKEN, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { ok: true, mode: 'api_token', user: null, session: null };
    }
  }

  const session = verifySessionToken(token);
  if (!session) {
    return { ok: false, status: 401, error: 'Invalid or expired session token. Please sign in again.' };
  }

  // Server-side 15-minute inactivity timeout enforcement (persisted across deploys in PostgreSQL)
  if (session.jti) {
    const now = Date.now();
    const lastSeen = storage.getSessionLastActive(session.jti);
    if (typeof lastSeen === 'number' && now - lastSeen >= SESSION_IDLE_TIMEOUT_MS) {
      storage.revokeSessionJti(session.jti, session.exp);
      appendSecurityAudit('SESSION_IDLE_EXPIRED', {
        userId: session.sub,
        ip: getClientIp(req),
      });
      return {
        ok: false,
        status: 401,
        error: 'Session expired after 15 minutes of inactivity. Please sign in again.',
      };
    }
    storage.touchActiveSession(session.jti, session.sub, now, session.exp);
  }

  // Mobile-safe device fingerprint binding: blocks stolen session tokens replayed from another device or stripped of fingerprint header
  const reqFp = getDeviceFingerprintHeader(req);
  if (session.fp) {
    if (!reqFp) {
      if (session.jti) storage.revokeSessionJti(session.jti, session.exp);
      appendSecurityAudit('TOKEN_FINGERPRINT_MISSING', {
        userId: session.sub,
        ip: getClientIp(req),
        device: getDeviceLabelHeader(req),
      });
      logServer('WARN', 'Auth', `Revoked token missing required device fingerprint for ${session.sub}`);
      return {
        ok: false,
        status: 401,
        error: 'Session rejected because device identity is missing. Please sign in again.',
      };
    }
    const a = Buffer.from(session.fp, 'utf8');
    const b = Buffer.from(reqFp, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      if (session.jti) storage.revokeSessionJti(session.jti, session.exp);
      appendSecurityAudit('TOKEN_FINGERPRINT_MISMATCH', {
        userId: session.sub,
        ip: getClientIp(req),
        device: getDeviceLabelHeader(req),
      });
      logServer('WARN', 'Auth', `Revoked token due to device fingerprint mismatch for ${session.sub}`);
      return {
        ok: false,
        status: 401,
        error: 'Session rejected because device identity changed. Please sign in again.',
      };
    }
  }

  const db = readDb();
  const staffList = getStaffList(db);
  const user = staffList.find((s) => s.id === session.sub);
  if (!user) {
    return { ok: false, status: 401, error: 'Account no longer exists.' };
  }
  if (user.status === 'Revoked') {
    return { ok: false, status: 403, error: 'Your access has been revoked by Management.' };
  }
  return { ok: true, mode: authSource, user, session, db };
}

function isSecurityAdmin(auth) {
  if (!auth.ok) return false;
  if (!auth.user) return true;
  if (auth.user.roleId === 'role-boss' || auth.user.roleId === 'role-it') return true;
  const db = auth.db || readDb();
  return userHasPermission(db, auth.user, 'manage_it_assets');
}

function sendJson(req, res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    ...buildSecurityHeaders(req),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

function serveStaticFile(req, res, filePath, urlPath, method = 'GET') {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const isNoCache = NO_CACHE_FILES.has(urlPath) || ext === '.html';
  const isImmutableAsset = urlPath.startsWith('/assets/');
  const headers = {
    ...buildSecurityHeaders(req),
    'Content-Type': contentType,
    'Cache-Control': isNoCache
      ? 'no-cache, no-store, must-revalidate'
      : isImmutableAsset
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=3600',
  };
  if (isNoCache) {
    headers.Pragma = 'no-cache';
    headers.Expires = '0';
  }
  const content = fs.readFileSync(filePath);
  headers['Content-Length'] = content.length;
  res.writeHead(200, headers);
  if (method === 'HEAD') {
    res.end();
  } else {
    res.end(content);
  }
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw.trim() ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

async function runBackupJob(triggeredBy = 'scheduled') {
  const db = readDb();
  if (!db) return null;
  const documents = await storage.exportAllDocuments();
  const invoices = await storage.listInvoices(500);
  const result = await createEncryptedServerBackup({
    db,
    documents,
    invoices,
    backupDir: BACKUP_DIR,
    encryptionKey: BACKUP_ENCRYPTION_KEY,
    keepCount: 30,
    logServer,
  });
  lastBackupMeta = {
    ...result,
    documentCount: Object.keys(documents).length,
    invoiceCount: invoices.length,
    triggeredBy,
  };
  appendSecurityAudit(result.offsiteError ? 'OFFSITE_BACKUP_FAILED' : 'SERVER_BACKUP_CREATED', {
    triggeredBy,
    backupFile: result.backupFile,
    encrypted: result.encrypted,
    offsiteUploaded: result.offsiteUploaded,
    documentCount: Object.keys(documents).length,
    invoiceCount: invoices.length,
    offsiteError: result.offsiteError || undefined,
  });
  return lastBackupMeta;
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    const pathname = parsedUrl.pathname;
    const lowerPath = pathname.toLowerCase();
    const clientIp = getClientIp(req);
    const userAgent = String(req.headers['user-agent'] || '');

    // 1. Check active scanner IP ban
    const banStatus = checkKeysLocked([`ban:${clientIp}`]);
    if (banStatus.locked) {
      sendJson(
        req,
        res,
        403,
        { ok: false, error: 'Access denied.' },
        { 'Retry-After': String(banStatus.retryAfterSec) }
      );
      return;
    }

    // 2. Exploit & vulnerability scanner trap
    if (PROBE_PATH_PREFIXES.some((prefix) => lowerPath === prefix || lowerPath.startsWith(prefix))) {
      const hits = (scannerProbeHits.get(clientIp) || 0) + 1;
      scannerProbeHits.set(clientIp, hits);
      appendSecurityAudit('SCANNER_PROBE_BLOCKED', { ip: clientIp, path: pathname, hits });
      if (hits >= 3) {
        forceLockKeys([`ban:${clientIp}`], SCANNER_BAN_MS);
        appendSecurityAudit('SCANNER_IP_BANNED', { ip: clientIp, durationMinutes: 60 });
      }
      res.writeHead(404, { ...buildSecurityHeaders(req), 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    // 3. Block known automated offensive scanner User-Agents on API endpoints
    if (pathname.startsWith('/api/') && SCANNER_UA_REGEX.test(userAgent)) {
      appendSecurityAudit('MALICIOUS_UA_BLOCKED', { ip: clientIp, ua: userAgent.slice(0, 120) });
      sendJson(req, res, 403, { ok: false, error: 'Forbidden.' });
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, buildSecurityHeaders(req));
      res.end();
      return;
    }

    if (pathname.startsWith('/api/')) {
      const rate = checkRateLimit(apiRateStore, clientIp, API_RATE_MAX_REQUESTS, API_RATE_WINDOW_MS);
      if (!rate.allowed) {
        sendJson(
          req,
          res,
          429,
          { ok: false, error: 'Too many requests. Please slow down and try again shortly.' },
          { 'Retry-After': String(rate.retryAfterSec) }
        );
        return;
      }

      // CSRF Origin & Content-Type defense on state-mutating API endpoints
      if (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') {
        if (!isOriginAllowed(req)) {
          appendSecurityAudit('CSRF_ORIGIN_BLOCKED', {
            ip: clientIp,
            origin: req.headers.origin,
            path: pathname,
          });
          sendJson(req, res, 403, { ok: false, error: 'Cross-origin request rejected.' });
          return;
        }
        const ct = String(req.headers['content-type'] || '').toLowerCase();
        const needsJsonBody =
          pathname === '/api/auth/login' ||
          pathname === '/api/auth/setup' ||
          pathname === '/api/auth/request-reset' ||
          pathname === '/api/state' ||
          pathname.startsWith('/api/attendance/') ||
          pathname.startsWith('/api/auth/2fa/') ||
          pathname.startsWith('/api/admin/security/');
        if (needsJsonBody && req.method !== 'GET' && !ct.includes('application/json')) {
          const allowsEmpty =
            pathname === '/api/auth/2fa/setup' ||
            pathname === '/api/admin/security/backup-now' ||
            pathname === '/api/attendance/check-out';
          if (!allowsEmpty) {
            sendJson(req, res, 415, { ok: false, error: 'Content-Type must be application/json.' });
            return;
          }
        }
      }
    }

    // Minimal DB-aware Healthcheck (avoids exposing internal DB stack/revisions to unauthenticated scanners)
    if (pathname === '/api/health' && req.method === 'GET') {
      const health = await storage.ping();
      sendJson(req, res, health.ok ? 200 : 503, {
        ok: health.ok,
        dbHealthy: health.ok,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (pathname === '/api/auth/status' && req.method === 'GET') {
      const db = readDb();
      sendJson(req, res, 200, {
        ok: true,
        initialized: getStaffList(db).length > 0,
        turnstileSiteKey: TURNSTILE_SECRET_KEY && TURNSTILE_SITE_KEY ? TURNSTILE_SITE_KEY : null,
      });
      return;
    }

    // Server-side rate-limited Password Reset Request (works on wiped shared office PCs without account enumeration)
    if (pathname === '/api/auth/request-reset' && req.method === 'POST') {
      const resetRate = checkRateLimit(
        resetRateStore,
        `reset:${clientIp}`,
        RESET_RATE_MAX_REQUESTS,
        RESET_RATE_WINDOW_MS
      );
      if (!resetRate.allowed) {
        sendJson(
          req,
          res,
          429,
          { ok: false, error: 'Too many password reset requests. Please try again later.' },
          { 'Retry-After': String(resetRate.retryAfterSec) }
        );
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        if (typeof body?.website === 'string' && body.website.trim().length > 0) {
          sendJson(req, res, 403, { ok: false, error: 'Access denied.' });
          return;
        }
        const norm = String(body?.identifier || '').trim().toLowerCase();
        if (!norm) {
          sendJson(req, res, 400, { ok: false, error: 'Enter your username, email, or phone number.' });
          return;
        }
        const db = readDb();
        const staffList = getStaffList(db);
        const matched = findStaffByLoginIdentifier(staffList, norm);
        const found = matched && matched.status !== 'Revoked' ? matched : null;
        if (found) {
          const { dateIso, timeHm } = getTanzaniaServerDateTime();
          await mutateDbInner((inner) => {
            const role = (inner.roles || []).find((r) => r.id === found.roleId);
            const ticket = {
              id: `it_${crypto.randomBytes(6).toString('hex')}`,
              date: dateIso,
              officeId: found.officeId,
              createdByStaffId: found.id,
              deviceOrTopic: `Password Reset Request: ${found.fullName}`,
              status: 'Open',
              note: `${role?.name || 'Staff'} (${found.username || found.email}) requested a password reset at ${timeHm}.`,
            };
            const log = {
              id: `log_${crypto.randomBytes(6).toString('hex')}`,
              staffId: found.id,
              officeId: found.officeId,
              date: dateIso,
              time: timeHm,
              category: 'Access',
              action: 'Requested password reset from IT Support',
              details: `Account: ${found.username || found.email}`,
            };
            return {
              ...inner,
              staff: (inner.staff || []).map((s) =>
                s.id === found.id ? { ...s, passwordResetRequestedAt: `${dateIso} ${timeHm}` } : s
              ),
              itTickets: [ticket, ...(inner.itTickets || [])],
              activityLogs: [log, ...(inner.activityLogs || [])],
            };
          });
          appendSecurityAudit('PASSWORD_RESET_REQUESTED', {
            userId: found.id,
            ip: clientIp,
            device: getDeviceLabelHeader(req),
          });
        }
        // Uniform anti-enumeration response regardless of whether account matched
        sendJson(req, res, 200, {
          ok: true,
          message:
            'If an active account matches those details, a password reset request has been sent to IT Support.',
        });
      } catch {
        sendJson(req, res, 400, { ok: false, error: 'Invalid request payload.' });
      }
      return;
    }

    // One-time Initial Director & Workspace Bootstrap
    if (pathname === '/api/auth/setup' && req.method === 'POST') {
      const existingDb = readDb();
      if (getStaffList(existingDb).length > 0) {
        sendJson(req, res, 409, {
          ok: false,
          error: 'Workspace is already initialized. Sign in with an existing account.',
        });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const statePayload = body?.state;
        const rawPassword = String(body?.directorPassword || '').trim();
        const staffList = Array.isArray(statePayload?.staff) ? statePayload.staff : [];
        if (staffList.length === 0) {
          sendJson(req, res, 400, {
            ok: false,
            error: 'Initial setup requires a Director staff account.',
          });
          return;
        }
        const director = staffList[0];
        if (!director.passwordHash) {
          const pwError = validateStrongPassword(rawPassword);
          if (pwError) {
            sendJson(req, res, 400, { ok: false, error: pwError });
            return;
          }
          director.passwordHash = hashPassword(rawPassword);
        }
        const saved = await writeDb({ data: statePayload }, null);
        const savedDirector = getStaffList(saved)[0];
        const reqFp = getDeviceFingerprintHeader(req);
        const { token, expiresAt } = signSessionToken(savedDirector, reqFp);
        appendSecurityAudit('WORKSPACE_INITIALIZED', {
          directorId: savedDirector.id,
          ip: clientIp,
          device: getDeviceLabelHeader(req),
          storageEngine: storage.engineName,
        });
        sendJson(
          req,
          res,
          201,
          {
            ok: true,
            token,
            expiresAt,
            userId: savedDirector.id,
            roleId: savedDirector.roleId,
            revision: saved.revision,
          },
          { 'Set-Cookie': buildSessionSetCookieHeader(req, token) }
        );
      } catch (err) {
        logServer('ERROR', 'Setup', 'Initial setup request failed', err);
        sendJson(req, res, 400, { ok: false, error: 'Invalid setup payload.' });
      }
      return;
    }

    // Sign In (Password + Optional Turnstile + Non-Boss 2FA + Strict 4-Attempt Lockout + HttpOnly Cookie)
    if (pathname === '/api/auth/login' && req.method === 'POST') {
      const reqFp = getDeviceFingerprintHeader(req);
      const preKeys = [`ip:${clientIp}`, reqFp ? `fp:${reqFp}` : null];
      const preLock = checkKeysLocked(preKeys);
      if (preLock.locked) {
        sendJson(
          req,
          res,
          429,
          {
            ok: false,
            retryAfterSeconds: preLock.retryAfterSec,
            error: `System locked after 4 incorrect attempts. Try again in ${Math.ceil(preLock.retryAfterSec / 60)} minute(s).`,
          },
          { 'Retry-After': String(preLock.retryAfterSec) }
        );
        return;
      }

      try {
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const { identifier, password, website, turnstileToken, challengeToken, totpCode } = body || {};

        if (typeof website === 'string' && website.trim().length > 0) {
          const sec = forceLockKeys(preKeys, LOGIN_LOCKOUT_MS);
          appendSecurityAudit('BOT_HONEYPOT_LOCKED', { ip: clientIp, fp: reqFp });
          sendJson(
            req,
            res,
            403,
            { ok: false, retryAfterSeconds: sec, error: 'Access denied.' },
            { 'Retry-After': String(sec) }
          );
          return;
        }

        const db = readDb();
        const staffList = getStaffList(db);
        if (staffList.length === 0) {
          sendJson(req, res, 404, {
            ok: false,
            error: 'Server workspace is not initialized yet.',
          });
          return;
        }

        // Step 2: Non-Boss 2FA Verification using challengeToken
        if (typeof challengeToken === 'string' && challengeToken.trim()) {
          const challenge = verifySignedPayload(challengeToken.trim());
          if (!challenge || challenge.purpose !== '2fa_challenge' || !challenge.sub) {
            sendJson(req, res, 401, {
              ok: false,
              error: 'Verification challenge expired. Please sign in again.',
            });
            return;
          }
          if (challenge.fp && reqFp && challenge.fp !== reqFp) {
            sendJson(req, res, 401, { ok: false, error: 'Device mismatch on verification challenge.' });
            return;
          }

          const user = staffList.find((s) => s.id === challenge.sub);
          const lockKeys = [
            ...preKeys,
            user ? `acct:${String(user.email || user.username || user.id).toLowerCase()}` : null,
          ];
          const acctLock = checkKeysLocked(lockKeys);
          if (acctLock.locked) {
            sendJson(
              req,
              res,
              429,
              {
                ok: false,
                retryAfterSeconds: acctLock.retryAfterSec,
                error: `System locked after 4 incorrect attempts. Try again in ${Math.ceil(acctLock.retryAfterSec / 60)} minute(s).`,
              },
              { 'Retry-After': String(acctLock.retryAfterSec) }
            );
            return;
          }

          if (!user || user.status === 'Revoked' || !user.totpEnabled || !user.totpSecret) {
            sendJson(req, res, 401, { ok: false, error: 'Invalid verification state.' });
            return;
          }

          let verified = verifyTotpCode(user.totpSecret, totpCode);
          let usedRecovery = false;
          if (!verified && totpCode) {
            const rc = consumeRecoveryCode(user.totpRecoveryCodes, totpCode);
            if (rc.matched) {
              verified = true;
              usedRecovery = true;
              await mutateUserRecord(user.id, (u) => ({
                ...u,
                totpRecoveryCodes: rc.remainingHashes,
              }));
            }
          }

          if (!verified) {
            const fail = recordLoginFailures(lockKeys);
            appendSecurityAudit(fail.lockedNow ? 'LOGIN_LOCKED_4_FAILURES' : 'TWO_FACTOR_FAILED', {
              userId: user.id,
              ip: clientIp,
              fp: reqFp,
              remaining: fail.remainingAttempts,
            });
            if (fail.lockedNow) {
              sendJson(
                req,
                res,
                429,
                {
                  ok: false,
                  retryAfterSeconds: fail.retryAfterSec,
                  error: `System locked after 4 incorrect attempts. Try again in ${Math.ceil(fail.retryAfterSec / 60)} minute(s).`,
                },
                { 'Retry-After': String(fail.retryAfterSec) }
              );
              return;
            }
            sendJson(req, res, 401, {
              ok: false,
              error: `Invalid authenticator code. (${fail.remainingAttempts} attempt(s) left before lock)`,
            });
            return;
          }

          clearLoginFailures(lockKeys);
          const { token, expiresAt } = signSessionToken(user, reqFp);
          appendSecurityAudit('LOGIN_SUCCESS_2FA', {
            userId: user.id,
            roleId: user.roleId,
            usedRecovery,
            ip: clientIp,
            device: getDeviceLabelHeader(req),
          });
          sendJson(
            req,
            res,
            200,
            {
              ok: true,
              token,
              expiresAt,
              userId: user.id,
              roleId: user.roleId,
            },
            { 'Set-Cookie': buildSessionSetCookieHeader(req, token) }
          );
          return;
        }

        if (TURNSTILE_SECRET_KEY) {
          const tsOk = await verifyTurnstileToken(turnstileToken, clientIp);
          if (!tsOk) {
            appendSecurityAudit('TURNSTILE_FAILED', { ip: clientIp, fp: reqFp });
            sendJson(req, res, 403, {
              ok: false,
              error: 'Human verification check failed. Please refresh and try again.',
            });
            return;
          }
        }

        const norm = String(identifier || '').trim().toLowerCase();
        const lockKeys = [...preKeys, norm ? `acct:${norm}` : null];
        const acctLock = checkKeysLocked(lockKeys);
        if (acctLock.locked) {
          sendJson(
            req,
            res,
            429,
            {
              ok: false,
              retryAfterSeconds: acctLock.retryAfterSec,
              error: `System locked after 4 incorrect password attempts. Try again in ${Math.ceil(acctLock.retryAfterSec / 60)} minute(s).`,
            },
            { 'Retry-After': String(acctLock.retryAfterSec) }
          );
          return;
        }

        const user = findStaffByLoginIdentifier(staffList, norm);

        if (!user || !verifyPassword(password, user.passwordHash)) {
          const fail = recordLoginFailures(lockKeys, norm);
          appendSecurityAudit(fail.lockedNow ? 'LOGIN_LOCKED_4_FAILURES' : 'LOGIN_FAILED', {
            identifier: norm || 'empty',
            ip: clientIp,
            fp: reqFp,
            device: getDeviceLabelHeader(req),
            remaining: fail.remainingAttempts,
          });
          if (fail.lockedNow) {
            sendJson(
              req,
              res,
              429,
              {
                ok: false,
                retryAfterSeconds: fail.retryAfterSec,
                error: `System locked after 4 incorrect password attempts. Try again in ${Math.ceil(fail.retryAfterSec / 60)} minute(s).`,
              },
              { 'Retry-After': String(fail.retryAfterSec) }
            );
            return;
          }
          sendJson(req, res, 401, {
            ok: false,
            error: `Invalid username or password. (${fail.remainingAttempts} attempt(s) left before lock)`,
          });
          return;
        }

        if (user.status === 'Revoked') {
          appendSecurityAudit('REVOKED_LOGIN_BLOCKED', { userId: user.id, ip: clientIp });
          sendJson(req, res, 403, {
            ok: false,
            error: 'Your access has been revoked by Management.',
          });
          return;
        }

        // Non-Boss 2FA gate (Director / Boss accounts are explicitly exempted per company policy)
        if (!isBossAccount(user) && user.totpEnabled && user.totpSecret) {
          if (totpCode && typeof totpCode === 'string' && totpCode.trim()) {
            const okCode = verifyTotpCode(user.totpSecret, totpCode);
            if (!okCode) {
              const fail = recordLoginFailures(lockKeys);
              appendSecurityAudit(fail.lockedNow ? 'LOGIN_LOCKED_4_FAILURES' : 'TWO_FACTOR_FAILED', {
                userId: user.id,
                ip: clientIp,
                fp: reqFp,
                remaining: fail.remainingAttempts,
              });
              sendJson(
                req,
                res,
                fail.lockedNow ? 429 : 401,
                {
                  ok: false,
                  retryAfterSeconds: fail.retryAfterSec || undefined,
                  error: fail.lockedNow
                    ? `System locked after 4 incorrect attempts. Try again in ${Math.ceil(fail.retryAfterSec / 60)} minute(s).`
                    : `Invalid authenticator code. (${fail.remainingAttempts} attempt(s) left before lock)`,
                },
                fail.lockedNow ? { 'Retry-After': String(fail.retryAfterSec) } : {}
              );
              return;
            }
          } else {
            const challenge = signSignedPayload({
              purpose: '2fa_challenge',
              sub: user.id,
              fp: reqFp || undefined,
              exp: Date.now() + CHALLENGE_TTL_MS,
            });
            sendJson(req, res, 200, {
              ok: false,
              requiresTwoFactor: true,
              challengeToken: challenge,
              accountLabel: user.fullName || user.email,
            });
            return;
          }
        }

        clearLoginFailures(lockKeys);
        const { token, expiresAt } = signSessionToken(user, reqFp);
        appendSecurityAudit('LOGIN_SUCCESS', {
          userId: user.id,
          roleId: user.roleId,
          ip: clientIp,
          device: getDeviceLabelHeader(req),
        });
        sendJson(
          req,
          res,
          200,
          {
            ok: true,
            token,
            expiresAt,
            userId: user.id,
            roleId: user.roleId,
          },
          { 'Set-Cookie': buildSessionSetCookieHeader(req, token) }
        );
      } catch (err) {
        if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
          sendJson(req, res, 413, { ok: false, error: 'Login payload too large.' });
          return;
        }
        logServer('WARN', 'Auth', 'Malformed login payload', err);
        sendJson(req, res, 400, { ok: false, error: 'Invalid login payload.' });
      }
      return;
    }

    // Authoritative Server-Verified Attendance Check-In (enforces 80m Bingwa Magari Used geofence + server EAT clock + optional office IP allowlist)
    if (pathname === '/api/attendance/check-in' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok || !auth.user) {
        sendJson(req, res, auth.status || 401, { ok: false, error: auth.error || 'Authentication required.' });
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const db = auth.db || readDb();
        const data = getDbData(db);
        const offices = Array.isArray(data?.offices) ? data.offices : [];
        const office =
          offices.find((o) => o.id === body?.officeId) ||
          offices.find((o) => o.id === auth.user.officeId) ||
          offices[0];
        if (!office) {
          sendJson(req, res, 404, { ok: false, error: 'Configured office yard not found.' });
          return;
        }

        const method =
          body?.verificationMethod === 'Authorized Office PC'
            ? 'Authorized Office PC'
            : 'GPS Geofence';
        let verifiedDistance = 0;

        if (method === 'Authorized Office PC') {
          if (!office.allowAuthorizedPcTerminal) {
            sendJson(req, res, 403, {
              ok: false,
              error: `Office PC check-in is disabled for ${office.name || DEFAULT_YARD_NAME}. Use mobile GPS at the yard.`,
            });
            return;
          }
          if (OFFICE_ALLOWED_IPS.length > 0 && !OFFICE_ALLOWED_IPS.includes(clientIp)) {
            appendSecurityAudit('OFFICE_PC_IP_REJECTED', {
              userId: auth.user.id,
              ip: clientIp,
              officeId: office.id,
            });
            sendJson(req, res, 403, {
              ok: false,
              error: `Office PC check-in is only permitted from the authorized ${office.name || DEFAULT_YARD_NAME} office network.`,
            });
            return;
          }
          verifiedDistance = 4;
        } else {
          const lat = Number(body?.lat);
          const lng = Number(body?.lng);
          const acc = Number(body?.accuracyMeters);
          if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            sendJson(req, res, 400, { ok: false, error: 'Valid GPS coordinates are required for yard check-in.' });
            return;
          }
          if (Number.isFinite(acc) && acc > MAX_ACCEPTABLE_GPS_ACCURACY_METERS) {
            sendJson(req, res, 400, {
              ok: false,
              error: `GPS accuracy is too coarse (±${Math.round(acc)}m). Step into the open yard and retry.`,
            });
            return;
          }
          const geo = evaluateYardGeofence(lat, lng, office.lat, office.lng, office.radiusMeters);
          if (!geo.inside) {
            appendSecurityAudit('ATTENDANCE_OUTSIDE_GEOFENCE', {
              userId: auth.user.id,
              ip: clientIp,
              distanceMeters: geo.distanceMeters,
              northSouthMeters: geo.northSouthMeters,
              eastWestMeters: geo.eastWestMeters,
              limitMeters: geo.limitMeters,
            });
            sendJson(req, res, 403, {
              ok: false,
              distanceMeters: geo.distanceMeters,
              error: `Outside ${office.name || DEFAULT_YARD_NAME} (${geo.limitMeters}m boundary). Current distance: ${geo.distanceMeters}m.`,
            });
            return;
          }
          verifiedDistance = geo.distanceMeters;
        }

        const { dateIso, timeHm, hour, minute } = getTanzaniaServerDateTime();
        const existingAttendance = Array.isArray(data?.attendance) ? data.attendance : [];
        const already = existingAttendance.find(
          (a) => a.staffId === auth.user.id && a.date === dateIso
        );
        if (already) {
          sendJson(req, res, 200, {
            ok: true,
            alreadyCheckedIn: true,
            record: already,
            revision: db.revision,
            message: `Already signed in today at ${already.checkInTime}.`,
          });
          return;
        }

        const isLate = hour > 9 || (hour === 9 && minute > 0);
        const record = {
          id: `att_${crypto.randomBytes(6).toString('hex')}`,
          staffId: auth.user.id,
          officeId: office.id,
          date: dateIso,
          checkInTime: timeHm,
          distanceMeters: verifiedDistance,
          verificationMethod: method,
          status: isLate ? 'Late' : 'Present',
        };
        const log = {
          id: `log_${crypto.randomBytes(6).toString('hex')}`,
          staffId: auth.user.id,
          officeId: office.id,
          date: dateIso,
          time: timeHm,
          category: 'Attendance',
          action: `Checked in at ${office.name || DEFAULT_YARD_NAME}`,
          details: `${method} • ${verifiedDistance}m • ${record.status}`,
        };

        const saved = await mutateDbInner((inner) => ({
          ...inner,
          attendance: [record, ...(inner.attendance || [])],
          activityLogs: [log, ...(inner.activityLogs || [])],
        }));

        appendSecurityAudit('ATTENDANCE_CHECK_IN', {
          userId: auth.user.id,
          officeId: office.id,
          method,
          distanceMeters: verifiedDistance,
          serverTime: `${dateIso} ${timeHm}`,
          ip: clientIp,
        });

        sendJson(req, res, 200, {
          ok: true,
          record,
          log,
          revision: saved?.revision,
          message: `Signed in at ${office.name || DEFAULT_YARD_NAME} (${timeHm}).`,
        });
      } catch {
        sendJson(req, res, 400, { ok: false, error: 'Invalid check-in request.' });
      }
      return;
    }

    if (pathname === '/api/attendance/check-out' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok || !auth.user) {
        sendJson(req, res, auth.status || 401, { ok: false, error: auth.error || 'Authentication required.' });
        return;
      }
      const { dateIso, timeHm } = getTanzaniaServerDateTime();
      let updatedRecord = null;
      const saved = await mutateDbInner((inner) => {
        const list = Array.isArray(inner.attendance) ? inner.attendance : [];
        const nextAtt = list.map((a) => {
          if (a.staffId === auth.user.id && a.date === dateIso && !a.checkOutTime) {
            updatedRecord = { ...a, checkOutTime: timeHm };
            return updatedRecord;
          }
          return a;
        });
        if (!updatedRecord) return null;
        const log = {
          id: `log_${crypto.randomBytes(6).toString('hex')}`,
          staffId: auth.user.id,
          officeId: updatedRecord.officeId,
          date: dateIso,
          time: timeHm,
          category: 'Attendance',
          action: 'Signed out shift',
          details: `Shift closed at ${timeHm}`,
        };
        return {
          ...inner,
          attendance: nextAtt,
          activityLogs: [log, ...(inner.activityLogs || [])],
        };
      });
      if (!updatedRecord) {
        sendJson(req, res, 404, { ok: false, error: 'No active check-in found for today.' });
        return;
      }
      sendJson(req, res, 200, { ok: true, record: updatedRecord, revision: saved?.revision });
      return;
    }

    // 2FA Setup (Accountant & non-Boss staff ONLY; Director/Boss explicitly exempted)
    if (pathname === '/api/auth/2fa/setup' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok || !auth.user) {
        sendJson(req, res, auth.status || 401, { ok: false, error: auth.error || 'Authentication required.' });
        return;
      }
      if (isBossAccount(auth.user)) {
        sendJson(req, res, 403, {
          ok: false,
          error: 'Two-factor authentication is not enabled for Director accounts.',
        });
        return;
      }
      const secret = generateTotpSecret();
      const label = auth.user.email || auth.user.username || auth.user.fullName;
      const otpauthUri = buildOtpAuthUri(secret, label);
      const setupToken = signSignedPayload({
        purpose: '2fa_setup',
        sub: auth.user.id,
        secret,
        exp: Date.now() + SETUP_2FA_TTL_MS,
      });
      sendJson(req, res, 200, { ok: true, secret, otpauthUri, setupToken });
      return;
    }

    if (pathname === '/api/auth/2fa/enable' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok || !auth.user) {
        sendJson(req, res, auth.status || 401, { ok: false, error: auth.error || 'Authentication required.' });
        return;
      }
      if (isBossAccount(auth.user)) {
        sendJson(req, res, 403, {
          ok: false,
          error: 'Two-factor authentication is not enabled for Director accounts.',
        });
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const setup = verifySignedPayload(String(body?.setupToken || ''));
        if (!setup || setup.purpose !== '2fa_setup' || setup.sub !== auth.user.id || !setup.secret) {
          sendJson(req, res, 400, { ok: false, error: 'Setup session expired. Start 2FA setup again.' });
          return;
        }
        if (!verifyTotpCode(setup.secret, body?.code)) {
          sendJson(req, res, 400, {
            ok: false,
            error: 'Invalid 6-digit code. Check your authenticator app clock and try again.',
          });
          return;
        }
        const { plainCodes, hashedCodes } = generateRecoveryCodes(6);
        await mutateUserRecord(auth.user.id, (u) => ({
          ...u,
          totpEnabled: true,
          totpSecret: setup.secret,
          totpRecoveryCodes: hashedCodes,
        }));
        appendSecurityAudit('TWO_FACTOR_ENABLED', {
          userId: auth.user.id,
          roleId: auth.user.roleId,
          ip: clientIp,
        });
        sendJson(req, res, 200, {
          ok: true,
          recoveryCodes: plainCodes,
          revision: readDb()?.revision,
        });
      } catch {
        sendJson(req, res, 400, { ok: false, error: 'Invalid 2FA confirmation payload.' });
      }
      return;
    }

    if (pathname === '/api/auth/2fa/disable' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok || !auth.user) {
        sendJson(req, res, auth.status || 401, { ok: false, error: auth.error || 'Authentication required.' });
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        if (!verifyPassword(body?.password, auth.user.passwordHash)) {
          sendJson(req, res, 401, { ok: false, error: 'Current password is incorrect.' });
          return;
        }
        if (auth.user.totpEnabled && auth.user.totpSecret) {
          const validTotp = verifyTotpCode(auth.user.totpSecret, body?.code);
          const validRc = consumeRecoveryCode(auth.user.totpRecoveryCodes, body?.code).matched;
          if (!validTotp && !validRc) {
            sendJson(req, res, 400, { ok: false, error: 'Enter a valid authenticator or recovery code.' });
            return;
          }
        }
        await mutateUserRecord(auth.user.id, (u) => {
          const copy = { ...u, totpEnabled: false };
          delete copy.totpSecret;
          delete copy.totpRecoveryCodes;
          return copy;
        });
        appendSecurityAudit('TWO_FACTOR_DISABLED', { userId: auth.user.id, ip: clientIp });
        sendJson(req, res, 200, { ok: true, revision: readDb()?.revision });
      } catch {
        sendJson(req, res, 400, { ok: false, error: 'Invalid request payload.' });
      }
      return;
    }

    if (pathname === '/api/auth/change-password' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok || !auth.user) {
        sendJson(req, res, auth.status || 401, {
          ok: false,
          error: auth.error || 'Authentication required.',
        });
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const currentPassword = String(body?.currentPassword || '');
        const newPassword = String(body?.newPassword || '').trim();
        if (!verifyPassword(currentPassword, auth.user.passwordHash)) {
          appendSecurityAudit('PASSWORD_CHANGE_FAILED', {
            userId: auth.user.id,
            ip: clientIp,
            device: getDeviceLabelHeader(req),
          });
          sendJson(req, res, 401, { ok: false, error: 'Current password is incorrect.' });
          return;
        }
        const pwError = validateStrongPassword(newPassword);
        if (pwError) {
          sendJson(req, res, 400, { ok: false, error: pwError });
          return;
        }
        if (verifyPassword(newPassword, auth.user.passwordHash)) {
          sendJson(req, res, 400, {
            ok: false,
            error: 'New password must be different from your current password.',
          });
          return;
        }
        const nextHash = hashPassword(newPassword);
        const nowMs = Date.now();
        const { dateIso, timeHm } = getTanzaniaServerDateTime();
        const activityLog = {
          id: `log-${nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          staffId: auth.user.id,
          officeId: auth.user.officeId || '',
          date: dateIso,
          time: timeHm,
          category: 'Access',
          action: `${auth.user.fullName} updated their login password`,
          details: 'Password updated securely',
        };
        const saved = await mutateDbInner((inner) => {
          if (!Array.isArray(inner.staff)) return null;
          const nextStaff = inner.staff.map((member) => {
            if (member.id !== auth.user.id) return member;
            const copy = {
              ...member,
              passwordHash: nextHash,
              passwordUpdatedAt: nowMs,
              hasPassword: true,
              mustChangePassword: false,
            };
            delete copy.pin;
            return copy;
          });
          const existingLogs = Array.isArray(inner.activityLogs) ? inner.activityLogs : [];
          return {
            ...inner,
            staff: nextStaff,
            activityLogs: [activityLog, ...existingLogs],
          };
        });
        if (!saved) {
          sendJson(req, res, 500, { ok: false, error: 'Could not save new password. Please retry.' });
          return;
        }
        appendSecurityAudit('PASSWORD_CHANGED', {
          userId: auth.user.id,
          ip: clientIp,
          device: getDeviceLabelHeader(req),
        });
        sendJson(req, res, 200, {
          ok: true,
          message: 'Password updated successfully.',
          revision: saved.revision,
          activityLog,
        });
      } catch (err) {
        sendJson(req, res, err?.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, {
          ok: false,
          error: 'Invalid password update request.',
        });
      }
      return;
    }

    if (pathname === '/api/auth/verify-password' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok || !auth.user) {
        sendJson(req, res, auth.status || 401, {
          ok: false,
          error: auth.error || 'Authentication required.',
        });
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        if (!verifyPassword(body?.password, auth.user.passwordHash)) {
          sendJson(req, res, 401, { ok: false, error: 'Current password is incorrect.' });
          return;
        }
        sendJson(req, res, 200, { ok: true });
      } catch {
        sendJson(req, res, 400, { ok: false, error: 'Invalid verification payload.' });
      }
      return;
    }

    if (pathname === '/api/auth/ping' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok || !auth.user) {
        sendJson(req, res, auth.status || 401, {
          ok: false,
          error: auth.error || 'Session expired. Please sign in again.',
        });
        return;
      }
      sendJson(req, res, 200, { ok: true, idleTimeoutMs: SESSION_IDLE_TIMEOUT_MS });
      return;
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (auth.ok && auth.session?.jti) {
        storage.revokeSessionJti(auth.session.jti, auth.session.exp);
        appendSecurityAudit('LOGOUT', { userId: auth.user?.id, ip: clientIp });
      }
      sendJson(
        req,
        res,
        200,
        { ok: true },
        { 'Set-Cookie': buildClearSessionCookieHeader(req) }
      );
      return;
    }

    // Immutable Legal Evidence Document Vault (Police Clearances, TRA Docs, NIDA, Receipts, Contracts)
    if (pathname === '/api/documents' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_DOC_BODY_BYTES);
        if (!body || typeof body.id !== 'string' || typeof body.dataBase64 !== 'string') {
          sendJson(req, res, 400, { ok: false, error: 'Valid document id and dataBase64 are required.' });
          return;
        }
        const savedDoc = await storage.saveDocument({
          id: body.id,
          fileName: body.fileName,
          mimeType: body.mimeType,
          encoding: body.encoding,
          dataBase64: body.dataBase64,
          originalSizeBytes: body.originalSizeBytes,
          storedSizeBytes: body.storedSizeBytes,
          uploadedByStaffId: auth.user?.id || 'api_token',
          savedAt: body.savedAt,
        });
        void mirrorDocumentToS3IfConfigured(savedDoc, logServer);
        appendSecurityAudit('DOCUMENT_ARCHIVED', {
          docId: savedDoc.id,
          fileName: savedDoc.fileName,
          sha256Hex: savedDoc.sha256Hex,
          userId: auth.user?.id || 'api_token',
          ip: clientIp,
        });
        sendJson(req, res, 201, {
          ok: true,
          id: savedDoc.id,
          sha256Hex: savedDoc.sha256Hex,
          savedAt: savedDoc.savedAt,
        });
      } catch (err) {
        sendJson(req, res, err?.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to store document.',
        });
      }
      return;
    }

    // Boss & IT Support Searchable Document Vault Index (search by name, date, uploader, customer, vehicle, NIDA)
    if (pathname === '/api/documents' && req.method === 'GET') {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      if (!isSecurityAdmin(auth)) {
        sendJson(req, res, 403, {
          ok: false,
          error: 'Only Director / Boss and IT Support can search the full Document Vault.',
        });
        return;
      }
      const db = auth.db || readDb();
      const data = getDbData(db) || {};
      const staffList = getStaffList(db);
      const staffById = new Map(staffList.map((s) => [s.id, s]));
      const roleById = new Map(
        (Array.isArray(data.roles) ? data.roles : []).map((r) => [r.id, r.name])
      );
      const vehicleById = new Map(
        (Array.isArray(data.vehicles) ? data.vehicles : []).map((v) => [v.id, v])
      );

      // Build reverse index: docId -> { category, linkedRecord, nidaNumber }
      const refIndex = new Map();
      const registerRef = (rawRef, category, linkedRecord, nidaNumber) => {
        if (!rawRef || typeof rawRef !== 'string' || !rawRef.startsWith('idb-doc://')) return;
        const body = rawRef.slice('idb-doc://'.length);
        const qIdx = body.indexOf('?');
        const docId = (qIdx === -1 ? body : body.slice(0, qIdx)).trim();
        if (!docId || refIndex.has(docId)) return;
        refIndex.set(docId, { category, linkedRecord, nidaNumber: nidaNumber || '' });
      };

      for (const s of Array.isArray(data.sales) ? data.sales : []) {
        const veh = vehicleById.get(s.vehicleId);
        const vehLabel = veh ? `${veh.makeModel}${veh.regNumber ? ` (${veh.regNumber})` : ''}` : '';
        const label = [s.customerName, vehLabel].filter(Boolean).join(' • ');
        registerRef(s.nidaFileDataUrl, 'Client NIDA', label, s.customerNida);
        registerRef(s.receiptFileDataUrl, 'Sale Receipt', label, s.customerNida);
        registerRef(s.contractFileDataUrl, 'Sale Contract', label, s.customerNida);
        registerRef(s.regCardFileDataUrl, 'Vehicle Reg Card', label, s.customerNida);
        for (const p of Array.isArray(s.payments) ? s.payments : []) {
          registerRef(p.receiptFileDataUrl, 'Installment Receipt', `${label} (${p.date || ''})`, s.customerNida);
        }
      }

      for (const d of Array.isArray(data.dealFiles) ? data.dealFiles : []) {
        const label = [d.clientName, d.vehicleTitle].filter(Boolean).join(' • ');
        registerRef(d.nidaFileDataUrl, d.dealKind === 'buy_in' ? 'Seller NIDA' : 'Client NIDA', label, d.customerNida);
        registerRef(d.receiptFileDataUrl, 'Payment Receipt', label, d.customerNida);
        registerRef(d.contractFileDataUrl, 'Signed Contract', label, d.customerNida);
        registerRef(d.regCardFileDataUrl, 'Vehicle Reg Card', label, d.customerNida);
        if (d.buyInVerification) {
          registerRef(d.buyInVerification.sellerIdFileDataUrl, 'Seller NIDA', label, d.buyInVerification.sellerNida);
          registerRef(d.buyInVerification.regCardFileDataUrl, 'Vehicle Reg Card', label, d.buyInVerification.sellerNida);
          registerRef(d.buyInVerification.agreementFileDataUrl, 'Buy-In Agreement', label, d.buyInVerification.sellerNida);
          registerRef(d.buyInVerification.policeClearanceFileDataUrl, 'Police Clearance', label, d.buyInVerification.sellerNida);
        }
      }

      for (const v of Array.isArray(data.vehicles) ? data.vehicles : []) {
        const label = `${v.makeModel || 'Vehicle'}${v.regNumber ? ` (${v.regNumber})` : ''}`;
        if (v.localPurchaseVerification) {
          const lpv = v.localPurchaseVerification;
          registerRef(lpv.sellerIdFileDataUrl, 'Seller NIDA', `${lpv.sellerFullName || ''} • ${label}`, lpv.sellerNida);
          registerRef(lpv.regCardFileDataUrl, 'Vehicle Reg Card', label, lpv.sellerNida);
          registerRef(lpv.agreementFileDataUrl, 'Buy-In Agreement', label, lpv.sellerNida);
          registerRef(lpv.policeClearanceFileDataUrl, 'Police Clearance', label, lpv.sellerNida);
        }
        if (Array.isArray(v.photos)) {
          for (const photoRef of v.photos) {
            registerRef(photoRef, 'Vehicle Photo', label, '');
          }
        }
      }

      for (const ex of Array.isArray(data.expenses) ? data.expenses : []) {
        const label = `${ex.category || 'Expense'}${ex.description ? ` • ${ex.description}` : ''}`;
        registerRef(ex.receiptFileDataUrl, 'Expense Receipt', label, '');
      }

      const rawDocs = await storage.listDocuments(1000);
      const q = (parsedUrl.searchParams.get('q') || '').trim().toLowerCase();
      const uploadedByFilter = (parsedUrl.searchParams.get('uploadedBy') || '').trim();
      const dateFrom = (parsedUrl.searchParams.get('dateFrom') || '').trim();
      const dateTo = (parsedUrl.searchParams.get('dateTo') || '').trim();
      const categoryFilter = (parsedUrl.searchParams.get('category') || '').trim().toLowerCase();

      const enriched = rawDocs.map((doc) => {
        const uploader = staffById.get(doc.uploadedByStaffId);
        const linked = refIndex.get(doc.id);
        const orig = Number(doc.originalSizeBytes) || 0;
        const stored = Number(doc.storedSizeBytes) || 0;
        const savedPercent = orig > 0 ? Math.max(0, Math.round(((orig - stored) / orig) * 100)) : 0;
        return {
          ...doc,
          savedPercent,
          uploadedByName:
            uploader?.fullName ||
            (doc.uploadedByStaffId === 'legacy_migration' ? 'Legacy Migration' : doc.uploadedByStaffId || 'System'),
          uploadedByRole: uploader ? roleById.get(uploader.roleId) || uploader.roleId : 'System',
          category: linked?.category || (doc.mimeType === 'application/pdf' ? 'PDF Document' : 'Archived Document'),
          linkedRecord: linked?.linkedRecord || '',
          nidaNumber: linked?.nidaNumber || '',
        };
      });

      const filtered = enriched.filter((item) => {
        if (uploadedByFilter && item.uploadedByStaffId !== uploadedByFilter) return false;
        if (categoryFilter && categoryFilter !== 'all' && !item.category.toLowerCase().includes(categoryFilter)) {
          return false;
        }
        const savedDay = String(item.savedAt || '').slice(0, 10);
        if (dateFrom && savedDay && savedDay < dateFrom) return false;
        if (dateTo && savedDay && savedDay > dateTo) return false;
        if (q) {
          const hay = [
            item.id,
            item.fileName,
            item.uploadedByName,
            item.category,
            item.linkedRecord,
            item.nidaNumber,
            item.savedAt,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const uploadersMap = new Map();
      for (const item of enriched) {
        if (!uploadersMap.has(item.uploadedByStaffId)) {
          uploadersMap.set(item.uploadedByStaffId, {
            id: item.uploadedByStaffId,
            name: item.uploadedByName,
          });
        }
      }

      sendJson(req, res, 200, {
        ok: true,
        totalArchived: enriched.length,
        filteredCount: filtered.length,
        offsiteR2Enabled: getOffsiteConfig().configured,
        uploaders: [...uploadersMap.values()],
        documents: filtered,
      });
      return;
    }

    if (pathname.startsWith('/api/documents/') && req.method === 'GET') {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      const docId = decodeURIComponent(pathname.slice('/api/documents/'.length)).trim();
      const doc = await storage.getDocument(docId);
      if (!doc) {
        sendJson(req, res, 404, { ok: false, error: 'Document not found in archive.' });
        return;
      }
      // Access control: allow Boss, Full Access, Document/Lipa managers, Team Report Lead, uploader, OR if doc is referenced in caller's own visible state
      const db = auth.db || readDb();
      const ctx = buildAccessContext(db, auth.user);
      const canSeeAllDocs =
        !auth.user ||
        isSecurityAdmin(auth) ||
        ctx.isFullAccess ||
        ctx.canSeeAllSales ||
        ctx.canManageVehicles ||
        userHasPermission(db, auth.user, 'manage_documents') ||
        hasTeamReportLeadAccess(auth.user) ||
        doc.uploadedByStaffId === auth.user.id;
      if (!canSeeAllDocs) {
        const sanitized = sanitizeStateForClient(db, ctx);
        const visibleText = JSON.stringify(getDbData(sanitized) || {});
        if (!visibleText.includes(doc.id)) {
          sendJson(req, res, 403, { ok: false, error: 'You do not have access to this document.' });
          return;
        }
      }
      sendJson(
        req,
        res,
        200,
        { ok: true, document: doc },
        { 'Cache-Control': 'private, max-age=3600' }
      );
      return;
    }

    // TRA Official Invoice Register (persists every issued PDF/printed invoice with SHA-256 integrity hash)
    if (pathname === '/api/invoices' && req.method === 'GET') {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      const invoices = await storage.listInvoices(200);
      const db = auth.db || readDb();
      const ctx = buildAccessContext(db, auth.user);
      const visible =
        !auth.user || ctx.isFullAccess || ctx.canSeeAllSales || hasTeamReportLeadAccess(auth.user)
          ? invoices
          : invoices.filter((inv) => inv.issuedByStaffId === auth.user.id);
      sendJson(req, res, 200, { ok: true, invoices: visible });
      return;
    }

    if (pathname === '/api/invoices' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok || !auth.user) {
        sendJson(req, res, auth.status || 401, {
          ok: false,
          error: auth.error || 'Authentication required.',
        });
        return;
      }
      try {
        const body = await readJsonBody(req, 64 * 1024);
        if (!body || !String(body.invoiceNo || '').trim()) {
          sendJson(req, res, 400, { ok: false, error: 'Invoice number is required.' });
          return;
        }
        const savedInv = await storage.saveInvoice({
          ...body,
          issuedByStaffId: auth.user.id,
          issuedByName: auth.user.fullName || auth.user.email,
        });
        appendSecurityAudit('INVOICE_ISSUED', {
          invoiceNo: savedInv.invoiceNo,
          amountTzs: savedInv.amountTzs,
          sha256Hex: savedInv.sha256Hex,
          userId: auth.user.id,
          ip: clientIp,
        });
        sendJson(req, res, 201, { ok: true, invoice: savedInv });
      } catch {
        sendJson(req, res, 400, { ok: false, error: 'Invalid invoice archive payload.' });
      }
      return;
    }

    // Direct ACID Staff Account Creation (Boss + IT Support — commits straight to PostgreSQL before showing credentials!)
    if (pathname === '/api/admin/staff/create' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok || !auth.user) {
        sendJson(req, res, auth.status || 401, {
          ok: false,
          error: auth.error || 'Authentication required.',
        });
        return;
      }
      const db = auth.db || readDb();
      const ctx = buildAccessContext(db, auth.user);
      if (!ctx.canProvisionStaff) {
        sendJson(req, res, 403, {
          ok: false,
          error: 'Only Director or IT Support can create new staff accounts.',
        });
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const fullName = String(body?.fullName || '').trim().slice(0, 120);
        const email = String(body?.email || '').trim().toLowerCase().slice(0, 160);
        const phone = String(body?.phone || '').trim().slice(0, 40);
        const username = String(body?.username || email || phone).trim().toLowerCase().slice(0, 160);
        const roleId = String(body?.roleId || 'role-sales').trim();
        const rawPassword = String(body?.password || '').trim();
        const deskLabel = String(body?.deskLabel || '').trim().slice(0, 80);

        if (!fullName || (!email && !phone)) {
          sendJson(req, res, 400, {
            ok: false,
            error: 'Full name and either email or phone number are required.',
          });
          return;
        }
        if (roleId === 'role-boss' && auth.user.roleId !== 'role-boss') {
          sendJson(req, res, 403, {
            ok: false,
            error: 'Only Director can assign the Director / Boss role.',
          });
          return;
        }
        const pwError = validateStrongPassword(rawPassword);
        if (pwError) {
          sendJson(req, res, 400, { ok: false, error: pwError });
          return;
        }

        let createdStaff = null;
        let createdLog = null;
        let duplicateMsg = null;

        const saved = await mutateDbInner((inner) => {
          const existingStaff = Array.isArray(inner.staff) ? inner.staff : [];
          const dup =
            (username && findStaffByLoginIdentifier(existingStaff, username)) ||
            (email && findStaffByLoginIdentifier(existingStaff, email)) ||
            (phone && findStaffByLoginIdentifier(existingStaff, phone));
          if (dup) {
            duplicateMsg = `Username, email, or phone is already assigned to ${dup.fullName}.`;
            return null;
          }

          const roles = Array.isArray(inner.roles) ? inner.roles : [];
          const offices = Array.isArray(inner.offices) ? inner.offices : [];
          const officeId = String(body?.officeId || offices[0]?.id || '');
          const role = roles.find((r) => r.id === roleId);
          const salesCount = existingStaff.filter((s) => s.roleId === 'role-sales').length;
          const inspCount = existingStaff.filter((s) => s.roleId === 'role-operations').length;
          const autoDesk =
            deskLabel ||
            (roleId === 'role-sales'
              ? `Sales Desk ${salesCount + 1}`
              : roleId === 'role-operations'
              ? `Inspector ${inspCount + 1}`
              : undefined);

          const nowMs = Date.now();
          const { dateIso, timeHm } = getTanzaniaServerDateTime();
          createdStaff = {
            id: `staff_${nowMs}_${crypto.randomBytes(3).toString('hex')}`,
            fullName,
            username,
            deskLabel: autoDesk,
            roleId,
            officeId,
            phone,
            email: email || username,
            passwordHash: hashPassword(rawPassword),
            passwordUpdatedAt: nowMs,
            hasPassword: true,
            mustChangePassword: true,
            status: 'Active',
            joinedDate: dateIso,
          };
          createdLog = {
            id: `log_${nowMs}_${crypto.randomBytes(3).toString('hex')}`,
            staffId: auth.user.id,
            officeId,
            date: dateIso,
            time: timeHm,
            category: 'Access',
            action: `Added staff member ${fullName}`,
            details: `Role: ${autoDesk || role?.name || 'Staff'} • Login: ${username}`,
          };

          return {
            ...inner,
            staff: [createdStaff, ...existingStaff],
            activityLogs: [createdLog, ...(Array.isArray(inner.activityLogs) ? inner.activityLogs : [])],
          };
        });

        if (duplicateMsg) {
          sendJson(req, res, 409, { ok: false, error: duplicateMsg });
          return;
        }
        if (!saved || !createdStaff) {
          sendJson(req, res, 500, { ok: false, error: 'Could not save new staff account.' });
          return;
        }

        const safeStaff = { ...createdStaff };
        delete safeStaff.passwordHash;
        appendSecurityAudit('STAFF_ACCOUNT_CREATED', {
          adminUserId: auth.user.id,
          newStaffId: createdStaff.id,
          roleId,
          ip: clientIp,
        });
        sendJson(req, res, 201, {
          ok: true,
          staff: safeStaff,
          activityLog: createdLog,
          revision: saved.revision,
        });
      } catch (err) {
        sendJson(req, res, err?.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, {
          ok: false,
          error: 'Invalid staff creation request.',
        });
      }
      return;
    }

    // Read-Only Full Team & Sales Agents Report Feed (Boss, All-Staff-Report viewers, and Sales Lead Isihaka Mwinyimadi)
    if (pathname === '/api/reports/team-full' && req.method === 'GET') {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      const db = auth.db || readDb();
      const user = auth.user;
      const canViewTeam =
        !user ||
        isBossAccount(user) ||
        userHasPermission(db, user, 'view_all_staff_reports') ||
        hasTeamReportLeadAccess(user);
      if (!canViewTeam) {
        sendJson(req, res, 403, {
          ok: false,
          error: 'You do not have permission to view full team sales reports.',
        });
        return;
      }
      const inner = getDbData(db) || {};
      const canViewCostProfit = !user || userHasPermission(db, user, 'view_cost_profit');
      const allStaff = Array.isArray(inner.staff) ? inner.staff : [];
      const bossMember =
        allStaff.find((m) => m.isPrimaryDirector && m.status !== 'Revoked') ||
        allStaff.find((m) => m.roleId === 'role-boss' && m.status !== 'Revoked') ||
        allStaff.find((m) => m.roleId === 'role-boss') ||
        null;

      const cleanStaff = allStaff.map((m) => ({
        id: m.id,
        fullName: m.fullName,
        username: m.username,
        deskLabel: m.deskLabel,
        roleId: m.roleId,
        officeId: m.officeId,
        phone: m.phone,
        email: m.email,
        status: m.status,
        joinedDate: m.joinedDate,
        leaveStatus: m.leaveStatus,
        leaveUntilDate: m.leaveUntilDate,
        canViewTeamReports: m.canViewTeamReports,
      }));

      const cleanVehicles = Array.isArray(inner.vehicles)
        ? inner.vehicles.map((v) => (canViewCostProfit ? v : { ...v, buyingPriceTzs: 0 }))
        : [];

      const cleanSales = Array.isArray(inner.sales)
        ? inner.sales.map((s) => {
            if (canViewCostProfit) return s;
            const copy = { ...s };
            delete copy.bossProfitTzs;
            delete copy.bossProfitNote;
            return copy;
          })
        : [];

      const cleanDeals = Array.isArray(inner.dealFiles)
        ? inner.dealFiles.map((d) => {
            if (canViewCostProfit) return d;
            const copy = { ...d };
            delete copy.bossProfitTzs;
            delete copy.bossProfitNote;
            return copy;
          })
        : [];

      sendJson(req, res, 200, {
        ok: true,
        generatedAt: new Date().toISOString(),
        bossContact: bossMember
          ? {
              fullName: bossMember.fullName,
              phone: bossMember.phone || '',
              email: bossMember.email || '',
            }
          : null,
        offices: Array.isArray(inner.offices) ? inner.offices : [],
        roles: Array.isArray(inner.roles) ? inner.roles : [],
        staff: cleanStaff,
        vehicles: cleanVehicles,
        sales: cleanSales,
        dealFiles: cleanDeals,
        leads: Array.isArray(inner.leads) ? inner.leads : [],
        attendance: Array.isArray(inner.attendance) ? inner.attendance : [],
        activityLogs: Array.isArray(inner.activityLogs) ? inner.activityLogs : [],
      });
      return;
    }

    // Admin / IT Support direct staff password reset (saves directly to PostgreSQL + unlocks user lockouts)
    if (pathname === '/api/admin/staff/reset-password' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok || !auth.user) {
        sendJson(req, res, auth.status || 401, {
          ok: false,
          error: auth.error || 'Authentication required.',
        });
        return;
      }
      const db = auth.db || readDb();
      const canReset =
        isSecurityAdmin(auth) ||
        userHasPermission(db, auth.user, 'manage_staff_access') ||
        userHasPermission(db, auth.user, 'manage_it_assets');
      if (!canReset) {
        sendJson(req, res, 403, {
          ok: false,
          error: 'Only Director or IT Support can reset staff passwords.',
        });
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const staffId = String(body?.staffId || '').trim();
        const newPassword = String(body?.newPassword || '').trim();
        if (!staffId) {
          sendJson(req, res, 400, { ok: false, error: 'Staff ID is required.' });
          return;
        }
        const pwError = validateStrongPassword(newPassword);
        if (pwError) {
          sendJson(req, res, 400, { ok: false, error: pwError });
          return;
        }
        const staffList = getStaffList(db);
        const target = staffList.find((s) => s.id === staffId);
        if (!target) {
          sendJson(req, res, 404, { ok: false, error: 'Staff member not found.' });
          return;
        }
        if (target.isPrimaryDirector && auth.user.id !== target.id) {
          sendJson(req, res, 403, {
            ok: false,
            error: 'Primary Director password cannot be reset by another account.',
          });
          return;
        }
        const nextHash = hashPassword(newPassword);
        const nowMs = Date.now();
        const { dateIso, timeHm } = getTanzaniaServerDateTime();
        const activityLog = {
          id: `log-${nowMs}-${crypto.randomBytes(3).toString('hex')}`,
          staffId: auth.user.id,
          officeId: target.officeId || auth.user.officeId || '',
          date: dateIso,
          time: timeHm,
          category: 'Access',
          action: `Reset login password for ${target.fullName}`,
          details: `Account (${target.username || target.email}) unlocked with temporary password`,
        };
        const saved = await mutateDbInner((inner) => {
          if (!Array.isArray(inner.staff)) return null;
          const nextStaff = inner.staff.map((member) => {
            if (member.id !== staffId) return member;
            const copy = {
              ...member,
              passwordHash: nextHash,
              passwordUpdatedAt: nowMs,
              hasPassword: true,
              mustChangePassword: true,
            };
            delete copy.pin;
            delete copy.passwordResetRequestedAt;
            return copy;
          });
          const nextTickets = Array.isArray(inner.itTickets)
            ? inner.itTickets.map((t) =>
                t.createdByStaffId === staffId &&
                String(t.deviceOrTopic || '').startsWith('Password Reset Request:')
                  ? { ...t, status: 'Resolved' }
                  : t
              )
            : inner.itTickets;
          const existingLogs = Array.isArray(inner.activityLogs) ? inner.activityLogs : [];
          return {
            ...inner,
            staff: nextStaff,
            itTickets: nextTickets,
            activityLogs: [activityLog, ...existingLogs],
          };
        });
        if (!saved) {
          sendJson(req, res, 500, { ok: false, error: 'Could not persist password reset.' });
          return;
        }
        const unlockedCount = unlockStaffMemberLockouts(target);
        appendSecurityAudit('ADMIN_STAFF_PASSWORD_RESET', {
          adminUserId: auth.user.id,
          targetStaffId: target.id,
          unlockedCount,
          ip: clientIp,
        });
        sendJson(req, res, 200, {
          ok: true,
          message: `New temporary password saved for ${target.fullName}${unlockedCount > 0 ? ' and account lockout cleared.' : '.'}`,
          revision: saved.revision,
          unlockedCount,
          activityLog,
        });
      } catch (err) {
        sendJson(req, res, err?.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400, {
          ok: false,
          error: 'Invalid password reset request.',
        });
      }
      return;
    }

    // Admin Security Console (Director gets full security + bots + backups; IT Support gets STAFF-ONLY unlock/2FA/login activity)
    if (pathname === '/api/admin/security/status' && req.method === 'GET') {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      if (!isSecurityAdmin(auth)) {
        sendJson(req, res, 403, { ok: false, error: 'Director or IT Support access required.' });
        return;
      }
      const bossView = !auth.user || isBossAccount(auth.user);
      const db = auth.db || readDb();
      const staffList = getStaffList(db);
      const allLockouts = listActiveLockouts();
      const visibleLockouts = bossView
        ? allLockouts
        : allLockouts.filter((entry) => entry.type === 'account' || entry.type === 'device');
      const STAFF_AUDIT_EVENTS = new Set([
        'LOGIN_SUCCESS',
        'LOGIN_FAILED',
        'LOGIN_LOCKOUT',
        'PASSWORD_CHANGED',
        'ADMIN_PASSWORD_RESET',
        'ADMIN_UNLOCKED_LOCKOUT',
        'ADMIN_UNLOCKED_ALL_LOCKOUTS',
        'ADMIN_RESET_STAFF_2FA',
        'STAFF_CREATED',
        'TWO_FACTOR_ENABLED',
        'TWO_FACTOR_DISABLED',
        'PASSWORD_RESET_REQUESTED',
        'SESSION_IDLE_EXPIRED',
      ]);
      const rawAudit = await storage.readRecentAudit(bossView ? 30 : 80);
      const recentAudit = bossView
        ? rawAudit
        : rawAudit.filter((ev) => STAFF_AUDIT_EVENTS.has(ev.event)).slice(0, 20);
      sendJson(req, res, 200, {
        ok: true,
        scope: bossView ? 'boss' : 'it_staff_only',
        storageEngine: bossView ? storage.engineName : 'managed',
        turnstileEnabled: bossView ? Boolean(TURNSTILE_SECRET_KEY) : false,
        encryptedBackupsEnabled: bossView ? Boolean(BACKUP_ENCRYPTION_KEY) : false,
        offsiteBackupConfigured: bossView ? getOffsiteConfig().configured : false,
        webhookAlertsConfigured: bossView ? Boolean((process.env.BINGWA_SECURITY_WEBHOOK_URL || '').trim()) : false,
        officeIpWhitelistActive: bossView ? OFFICE_ALLOWED_IPS.length > 0 : false,
        activeLockouts: visibleLockouts,
        twoFactorStaff: staffList
          .filter((s) => !isBossAccount(s) && s.status === 'Active')
          .map((s) => ({
            id: s.id,
            fullName: s.fullName,
            roleId: s.roleId,
            email: s.email,
            totpEnabled: Boolean(s.totpEnabled && s.totpSecret),
          })),
        lastBackup: bossView ? lastBackupMeta : null,
        recentAudit,
      });
      return;
    }

    if (pathname === '/api/admin/security/unlock' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      if (!isSecurityAdmin(auth)) {
        sendJson(req, res, 403, { ok: false, error: 'Director or IT Support access required.' });
        return;
      }
      const bossView = !auth.user || isBossAccount(auth.user);
      try {
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        if (body?.unlockAll) {
          if (bossView) {
            storage.clearAllLockoutsAsync();
            scannerProbeHits.clear();
          } else {
            // IT Support may only clear staff account/device lockouts — never bot/scanner IP bans
            for (const key of [...lockoutStore.keys()]) {
              if (key.startsWith('acct:') || key.startsWith('fp:')) {
                lockoutStore.delete(key);
                storage.deleteLockoutKeyAsync(key);
              }
            }
          }
          appendSecurityAudit('ADMIN_UNLOCKED_ALL_LOCKOUTS', {
            adminId: auth.user?.id || 'api_token',
            scope: bossView ? 'all' : 'staff_only',
            ip: clientIp,
          });
        } else if (typeof body?.key === 'string' && body.key.trim()) {
          const targetKey = body.key.trim();
          if (!bossView && !targetKey.startsWith('acct:') && !targetKey.startsWith('fp:')) {
            sendJson(req, res, 403, {
              ok: false,
              error: 'IT Support can only unlock staff account and device lockouts.',
            });
            return;
          }
          lockoutStore.delete(targetKey);
          storage.deleteLockoutKeyAsync(targetKey);
          if (bossView && targetKey.startsWith('ban:')) {
            scannerProbeHits.delete(targetKey.slice(4));
          }
          appendSecurityAudit('ADMIN_UNLOCKED_LOCKOUT', {
            adminId: auth.user?.id || 'api_token',
            unlockedKey: targetKey,
            ip: clientIp,
          });
        } else {
          sendJson(req, res, 400, { ok: false, error: 'Specify a lockout key or unlockAll: true.' });
          return;
        }
        const remaining = listActiveLockouts();
        sendJson(req, res, 200, {
          ok: true,
          activeLockouts: bossView
            ? remaining
            : remaining.filter((entry) => entry.type === 'account' || entry.type === 'device'),
        });
      } catch {
        sendJson(req, res, 400, { ok: false, error: 'Invalid unlock request.' });
      }
      return;
    }

    if (pathname === '/api/admin/security/reset-2fa' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      if (!isSecurityAdmin(auth)) {
        sendJson(req, res, 403, { ok: false, error: 'Director or IT Support access required.' });
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const staffId = String(body?.staffId || '').trim();
        if (!staffId) {
          sendJson(req, res, 400, { ok: false, error: 'staffId is required.' });
          return;
        }
        const updated = await mutateUserRecord(staffId, (u) => {
          const copy = { ...u, totpEnabled: false };
          delete copy.totpSecret;
          delete copy.totpRecoveryCodes;
          return copy;
        });
        if (!updated) {
          sendJson(req, res, 404, { ok: false, error: 'Staff member not found.' });
          return;
        }
        appendSecurityAudit('ADMIN_RESET_STAFF_2FA', {
          adminId: auth.user?.id || 'api_token',
          targetStaffId: staffId,
          ip: clientIp,
        });
        sendJson(req, res, 200, { ok: true });
      } catch {
        sendJson(req, res, 400, { ok: false, error: 'Invalid reset-2fa request.' });
      }
      return;
    }

    if (pathname === '/api/state' && req.method === 'GET') {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      const db = auth.db || readDb();
      const ctx = buildAccessContext(db, auth.user);
      const sanitized = sanitizeStateForClient(db, ctx);
      sendJson(req, res, 200, { ok: true, state: sanitized, data: sanitized });
      return;
    }

    if (pathname === '/api/state' && req.method === 'PUT') {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      try {
        const parsed = await readJsonBody(req);
        const bodyData = parsed && typeof parsed === 'object' && 'data' in parsed ? parsed.data : parsed;
        if (!bodyData || !Array.isArray(bodyData.staff) || !Array.isArray(bodyData.roles)) {
          sendJson(req, res, 400, {
            ok: false,
            error: 'State payload must include valid staff and roles arrays.',
          });
          return;
        }
        const existing = auth.db || readDb();
        if (
          typeof parsed.expectedRevision === 'number' &&
          typeof existing?.revision === 'number' &&
          parsed.expectedRevision !== existing.revision
        ) {
          sendJson(req, res, 409, {
            ok: false,
            error: 'Server has newer changes. Pull Latest before pushing again.',
            serverRevision: existing.revision,
          });
          return;
        }
        const ctx = buildAccessContext(existing, auth.user);
        const saved = await writeDb(parsed, ctx);
        sendJson(req, res, 200, { ok: true, revision: saved.revision, savedAt: saved.savedAt });
      } catch (err) {
        if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
          sendJson(req, res, 413, { ok: false, error: 'Payload exceeds server size limit.' });
        } else {
          logServer('ERROR', 'StatePut', 'Failed to persist workspace state', err);
          sendJson(req, res, 400, { ok: false, error: 'Invalid JSON payload.' });
        }
      }
      return;
    }

    if (
      (pathname === '/api/backup' || pathname === '/api/admin/security/backup-now') &&
      req.method === 'POST'
    ) {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      if (auth.user && !isBossAccount(auth.user)) {
        sendJson(req, res, 403, {
          ok: false,
          error: 'Only Director / Boss may trigger server backups.',
        });
        return;
      }
      const result = await runBackupJob(auth.user?.id || 'api_token');
      if (!result) {
        sendJson(req, res, 404, { ok: false, error: 'No database state to back up.' });
        return;
      }
      sendJson(req, res, 200, { ok: true, ...result });
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendJson(req, res, 404, { ok: false, error: 'API endpoint not found.' });
      return;
    }

    // Serve built PWA static files from dist/ (Railway / VPS single-service deployment)
    if ((req.method === 'GET' || req.method === 'HEAD') && fs.existsSync(DIST_DIR)) {
      const safeRelative = path
        .normalize(pathname === '/' ? '/index.html' : pathname)
        .replace(/^(\.\.(\/|\\|$))+/, '');
      let candidatePath = path.join(DIST_DIR, safeRelative);

      if (pathname === '/favicon.ico' && !fs.existsSync(candidatePath)) {
        const pngFallback = path.join(DIST_DIR, 'favicon.png');
        if (fs.existsSync(pngFallback)) {
          candidatePath = pngFallback;
        }
      }

      if (
        candidatePath.startsWith(DIST_DIR) &&
        fs.existsSync(candidatePath) &&
        fs.statSync(candidatePath).isFile()
      ) {
        serveStaticFile(req, res, candidatePath, pathname, req.method);
        return;
      }

      const hasFileExt = Boolean(path.extname(pathname));
      if (pathname.startsWith('/assets/') || hasFileExt) {
        res.writeHead(404, {
          ...buildSecurityHeaders(req),
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end('Not found');
        return;
      }

      const indexPath = path.join(DIST_DIR, 'index.html');
      if (fs.existsSync(indexPath)) {
        serveStaticFile(req, res, indexPath, '/index.html', req.method);
        return;
      }
    }

    sendJson(req, res, 404, { ok: false, error: 'Not found.' });
  } catch (err) {
    logServer('ERROR', 'HTTP', 'Unhandled request error', err);
    if (!res.headersSent) {
      sendJson(req, res, 500, { ok: false, error: 'Internal server error.' });
    }
  }
});

process.on('uncaughtException', (err) => {
  logServer('ERROR', 'Process', 'Uncaught exception', err);
});

process.on('unhandledRejection', (reason) => {
  logServer('ERROR', 'Process', 'Unhandled promise rejection', reason);
});

let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logServer('INFO', 'Shutdown', `Received ${signal} — draining active HTTP & PostgreSQL connections cleanly`);
  server.close(async () => {
    try {
      await storage.close();
      logServer('INFO', 'Shutdown', 'Graceful shutdown complete');
    } finally {
      process.exit(0);
    }
  });
  // Hard safety timeout so Railway never waits indefinitely
  setTimeout(() => {
    logServer('WARN', 'Shutdown', 'Forced exit after 10s drain timeout');
    process.exit(0);
  }, 10_000).unref();
}

process.on('SIGTERM', () => {
  void gracefulShutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void gracefulShutdown('SIGINT');
});

async function startServer() {
  await storage.init();

  if (Number.isFinite(AUTO_BACKUP_HOURS) && AUTO_BACKUP_HOURS > 0) {
    const intervalMs = Math.max(1, AUTO_BACKUP_HOURS) * 60 * 60 * 1000;
    // Catch-up backup 45s after startup (in production with offsite R2 or initialized DB)
    // so frequent deploys never starve automatic encrypted R2 backups!
    if (getOffsiteConfig().configured) {
      const startupBackupTimer = setTimeout(() => {
        void runBackupJob('startup-catchup').catch((err) => {
          logServer('ERROR', 'Backup', 'Startup catch-up encrypted backup failed', err);
        });
      }, 45_000);
      startupBackupTimer.unref();
    }
    const backupTimer = setInterval(() => {
      void runBackupJob('scheduled').catch((err) => {
        logServer('ERROR', 'Backup', 'Scheduled encrypted backup failed', err);
      });
    }, intervalMs);
    backupTimer.unref();
  }

  server.listen(PORT, HOST, () => {
    logServer(
      'INFO',
      'Server',
      `Bingwa Magari Used server running at http://${HOST}:${PORT} (storage: ${storage.engineName}, dist: ${
        fs.existsSync(DIST_DIR) ? 'ready' : 'not built'
      }, encrypted-backup: on (${AUTO_BACKUP_HOURS}h), offsite-s3: ${getOffsiteConfig().configured ? 'on' : 'standby'})`
    );
  });
}

startServer().catch((err) => {
  logServer('ERROR', 'Startup', 'Fatal server startup error', err);
  process.exit(1);
});
