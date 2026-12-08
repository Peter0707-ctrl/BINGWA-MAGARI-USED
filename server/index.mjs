import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const DATA_DIR = path.resolve(process.env.BINGWA_DATA_DIR || path.join(__dirname, 'data'));
const BACKUP_DIR = path.resolve(process.env.BINGWA_BACKUP_DIR || path.join(__dirname, 'backups'));
const STATE_FILE = path.join(DATA_DIR, 'bingwa_db.json');
const SECRET_FILE = path.join(DATA_DIR, '.session_secret');
const LOCKOUT_FILE = path.join(DATA_DIR, 'security_lockouts.json');
const AUDIT_LOG_FILE = path.join(DATA_DIR, 'security_audit.jsonl');

const PORT = Number(process.env.PORT || 4000);
const HOST = process.env.HOST || '0.0.0.0';
const API_TOKEN = (process.env.BINGWA_API_TOKEN || '').trim();
const CORS_ORIGIN = (process.env.BINGWA_CORS_ORIGIN || '').trim();
const MAX_BODY_BYTES = Number(process.env.BINGWA_MAX_BODY_BYTES || 60 * 1024 * 1024);
const MAX_AUTH_BODY_BYTES = 8 * 1024; // Strict 8 KB cap on login payloads

const PBKDF2_ITERATIONS = 100_000;
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8-hour shift token
const LOGIN_MAX_FAILURES = 4; // Strict 4-attempt limit before lockout
const LOGIN_LOCKOUT_MS = 30 * 60 * 1000; // 30-minute lockout
const SCANNER_BAN_MS = 60 * 60 * 1000; // 60-minute IP ban for exploit scanners
const API_RATE_WINDOW_MS = 60 * 1000; // 1 minute
const API_RATE_MAX_REQUESTS = 300;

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

function appendSecurityAudit(event, meta = {}) {
  try {
    const entry = JSON.stringify({
      ts: new Date().toISOString(),
      event,
      ...meta,
    });
    fs.appendFileSync(AUDIT_LOG_FILE, `${entry}\n`, 'utf8');
  } catch (err) {
    logServer('WARN', 'AuditLog', 'Failed to append immutable security audit entry', err);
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
const revokedSessionJtis = new Set();
const apiRateStore = new Map();
const scannerProbeHits = new Map();

function loadPersistedLockouts() {
  try {
    if (!fs.existsSync(LOCKOUT_FILE)) return new Map();
    const parsed = JSON.parse(fs.readFileSync(LOCKOUT_FILE, 'utf8'));
    const now = Date.now();
    const map = new Map();
    if (parsed && typeof parsed === 'object') {
      for (const [key, val] of Object.entries(parsed)) {
        if (!val || typeof val !== 'object') continue;
        const lockedUntil = typeof val.lockedUntil === 'number' ? val.lockedUntil : 0;
        const attempts = Array.isArray(val.attempts)
          ? val.attempts.filter((ts) => typeof ts === 'number' && now - ts < LOGIN_LOCKOUT_MS)
          : [];
        if (lockedUntil > now || attempts.length > 0) {
          map.set(key, { attempts, lockedUntil });
        }
      }
    }
    return map;
  } catch (err) {
    logServer('WARN', 'LockoutStore', 'Could not read persisted lockout file', err);
    return new Map();
  }
}

const lockoutStore = loadPersistedLockouts();

function persistLockouts() {
  try {
    const obj = {};
    const now = Date.now();
    for (const [k, v] of lockoutStore.entries()) {
      if ((v.lockedUntil && v.lockedUntil > now) || (v.attempts && v.attempts.length > 0)) {
        obj[k] = v;
      }
    }
    const tmp = `${LOCKOUT_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
    fs.renameSync(tmp, LOCKOUT_FILE);
  } catch (err) {
    logServer('WARN', 'LockoutStore', 'Failed to persist lockouts', err);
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
  // Only trust forwarding headers when traffic arrives via a local/private reverse proxy (Railway / Cloudflare / Nginx)
  if (isPrivateOrLoopbackIp(remote)) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) {
      return cfIp.trim();
    }
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
      // Take the rightmost proxy-appended IP so attackers cannot bypass rate limits by spoofing the leftmost entry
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
  persistLockouts();
  return Math.ceil(durationMs / 1000);
}

function recordLoginFailures(keys) {
  const now = Date.now();
  let lockedNow = false;
  let minRemaining = LOGIN_MAX_FAILURES;

  for (const key of keys) {
    if (!key) continue;
    const current = lockoutStore.get(key) || { attempts: [], lockedUntil: 0 };
    const recent = current.attempts.filter((ts) => now - ts < LOGIN_LOCKOUT_MS);
    recent.push(now);
    if (recent.length >= LOGIN_MAX_FAILURES) {
      lockoutStore.set(key, { attempts: recent, lockedUntil: now + LOGIN_LOCKOUT_MS });
      lockedNow = true;
      minRemaining = 0;
    } else {
      lockoutStore.set(key, { attempts: recent, lockedUntil: current.lockedUntil || 0 });
      minRemaining = Math.min(minRemaining, LOGIN_MAX_FAILURES - recent.length);
    }
  }
  persistLockouts();
  return {
    lockedNow,
    remainingAttempts: minRemaining,
    retryAfterSec: lockedNow ? Math.ceil(LOGIN_LOCKOUT_MS / 1000) : 0,
  };
}

function clearLoginFailures(keys) {
  let changed = false;
  for (const key of keys) {
    if (key && lockoutStore.has(key)) {
      lockoutStore.delete(key);
      changed = true;
    }
  }
  if (changed) persistLockouts();
}

function isOriginAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-CORS / same-origin direct client or curl/test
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
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https: http:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  };
  if (req.headers['x-forwarded-proto'] === 'https') {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  if (CORS_ORIGIN) {
    const reqOrigin = req.headers.origin;
    const allowedOrigins = CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean);
    if (reqOrigin && allowedOrigins.includes(reqOrigin)) {
      headers['Access-Control-Allow-Origin'] = reqOrigin;
      headers.Vary = 'Origin';
    } else if (allowedOrigins.length === 1 && allowedOrigins[0] !== '*') {
      headers['Access-Control-Allow-Origin'] = allowedOrigins[0];
    }
    headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, OPTIONS';
    headers['Access-Control-Allow-Headers'] =
      'Content-Type, Authorization, X-Device-Fingerprint, X-Device-Label';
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

function signSessionToken(user, deviceFingerprint = null) {
  const now = Date.now();
  const payload = {
    sub: user.id,
    roleId: user.roleId,
    fp: deviceFingerprint || undefined,
    jti: crypto.randomBytes(16).toString('hex'),
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return { token: `${encoded}.${sig}`, expiresAt: new Date(payload.exp).toISOString() };
}

function verifySessionToken(token) {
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
    if (!payload || typeof payload.sub !== 'string' || typeof payload.exp !== 'number') {
      return null;
    }
    if (Date.now() >= payload.exp) return null;
    if (payload.jti && revokedSessionJtis.has(payload.jti)) return null;
    return payload;
  } catch (err) {
    logServer('WARN', 'Auth', 'Malformed session token payload', err);
    return null;
  }
}

function readDb() {
  if (!fs.existsSync(STATE_FILE)) return null;
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch (err) {
    logServer('ERROR', 'Storage', 'Failed to read state file from disk', err);
    return null;
  }
}

function getDbData(db) {
  if (!db || typeof db !== 'object') return null;
  return 'data' in db && db.data && typeof db.data === 'object' ? db.data : db;
}

function getStaffList(db) {
  const data = getDbData(db);
  return Array.isArray(data?.staff) ? data.staff : [];
}

function userHasPermission(db, user, perm) {
  if (!user) return true; // Machine API token
  if (user.roleId === 'role-boss') return true;
  const data = getDbData(db);
  const roles = Array.isArray(data?.roles) ? data.roles : [];
  const role = roles.find((r) => r.id === user.roleId);
  return Boolean(role && Array.isArray(role.permissions) && role.permissions.includes(perm));
}

function sanitizeStaffForStorage(incomingStaff, existingStaff) {
  if (!Array.isArray(incomingStaff)) return [];
  const existingById = new Map((existingStaff || []).map((s) => [s.id, s]));
  return incomingStaff.map((member) => {
    const prev = existingById.get(member.id);
    let resolvedHash =
      typeof member.passwordHash === 'string' && member.passwordHash.startsWith('pbkdf2$')
        ? member.passwordHash
        : undefined;

    if (!resolvedHash && typeof member.pin === 'string' && member.pin.trim()) {
      resolvedHash = hashPassword(member.pin.trim());
    }
    if (!resolvedHash && prev?.passwordHash) {
      resolvedHash = prev.passwordHash;
    }

    const sanitized = { ...member };
    delete sanitized.pin;
    if (resolvedHash) {
      sanitized.passwordHash = resolvedHash;
    }
    return sanitized;
  });
}

// Shield secret costs & boss profits from unauthorized users on GET /api/state
function sanitizeStateForClient(db, canViewCostProfit = true) {
  if (!db || typeof db !== 'object') return db;
  const sanitizeInner = (inner) => {
    const cleanStaff = Array.isArray(inner.staff)
      ? inner.staff.map((member) => {
          const clean = { ...member, hasPassword: Boolean(member.passwordHash) };
          delete clean.passwordHash;
          delete clean.pin;
          return clean;
        })
      : [];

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

    return {
      ...inner,
      currentUserId: null,
      staff: cleanStaff,
      vehicles: cleanVehicles,
      sales: cleanSales,
      dealFiles: cleanDeals,
    };
  };

  if ('data' in db && db.data && typeof db.data === 'object') {
    return { ...db, data: sanitizeInner(db.data) };
  }
  return sanitizeInner(db);
}

// Preserve secret costs, boss profits, roles, offices, & staff privileges on PUT /api/state
function preserveShieldedFields(incomingInner, existingInner, permissions) {
  if (!existingInner) return incomingInner;
  const {
    canViewCostProfit = true,
    canManageStaff = true,
    canManageOfficeSettings = true,
    callerUserId = null,
  } = permissions || {};

  let next = { ...incomingInner };

  if (!canViewCostProfit) {
    const existingVehById = new Map(
      (Array.isArray(existingInner.vehicles) ? existingInner.vehicles : []).map((v) => [v.id, v])
    );
    const existingSaleById = new Map(
      (Array.isArray(existingInner.sales) ? existingInner.sales : []).map((s) => [s.id, s])
    );
    const existingDealById = new Map(
      (Array.isArray(existingInner.dealFiles) ? existingInner.dealFiles : []).map((d) => [d.id, d])
    );

    next = {
      ...next,
      vehicles: Array.isArray(next.vehicles)
        ? next.vehicles.map((v) => {
            const prev = existingVehById.get(v.id);
            return prev ? { ...v, buyingPriceTzs: prev.buyingPriceTzs } : v;
          })
        : next.vehicles,
      sales: Array.isArray(next.sales)
        ? next.sales.map((s) => {
            const prev = existingSaleById.get(s.id);
            return prev
              ? {
                  ...s,
                  bossProfitTzs: prev.bossProfitTzs,
                  bossProfitNote: prev.bossProfitNote,
                  bossProfitUpdatedAt: prev.bossProfitUpdatedAt,
                }
              : s;
          })
        : next.sales,
      dealFiles: Array.isArray(next.dealFiles)
        ? next.dealFiles.map((d) => {
            const prev = existingDealById.get(d.id);
            return prev
              ? {
                  ...d,
                  bossProfitTzs: prev.bossProfitTzs,
                  bossProfitNote: prev.bossProfitNote,
                }
              : d;
          })
        : next.dealFiles,
    };
  }

  // Prevent privilege escalation: non-admins cannot alter role permissions or office geofences
  if (!canManageOfficeSettings) {
    if (Array.isArray(existingInner.roles)) {
      next.roles = existingInner.roles;
    }
    if (Array.isArray(existingInner.offices)) {
      next.offices = existingInner.offices;
    }
  }

  // Prevent staff tampering: non-admins cannot add/remove staff or promote their own role/status
  if (!canManageStaff && Array.isArray(existingInner.staff)) {
    const incomingStaffById = new Map(
      (Array.isArray(next.staff) ? next.staff : []).map((s) => [s.id, s])
    );
    next.staff = existingInner.staff.map((prevMember) => {
      const candidate = incomingStaffById.get(prevMember.id);
      if (!candidate) return prevMember;
      // Allow a staff member to update ONLY their own password hash if they changed their password
      if (callerUserId && prevMember.id === callerUserId && typeof candidate.passwordHash === 'string' && candidate.passwordHash.startsWith('pbkdf2$')) {
        return { ...prevMember, passwordHash: candidate.passwordHash };
      }
      return prevMember;
    });
  }

  return next;
}

function writeDb(payload, permissions = { canViewCostProfit: true, canManageStaff: true, canManageOfficeSettings: true, callerUserId: null }) {
  const existing = readDb();
  const prevRev = typeof existing?.revision === 'number' ? existing.revision : 0;
  const existingInner = getDbData(existing);
  const existingStaff = getStaffList(existing);
  const isEnvelope = payload && typeof payload === 'object' && 'data' in payload && payload.data;
  const rawInner = isEnvelope ? payload.data : payload;
  const shieldedInner = preserveShieldedFields(rawInner, existingInner, permissions);

  const nextInner = {
    ...shieldedInner,
    currentUserId: null,
    staff: sanitizeStaffForStorage(shieldedInner.staff, existingStaff),
  };

  const secured = isEnvelope
    ? {
        ...payload,
        revision: prevRev + 1,
        savedAt: new Date().toISOString(),
        data: nextInner,
      }
    : {
        ...nextInner,
        revision: prevRev + 1,
        savedAt: new Date().toISOString(),
      };

  const tmpFile = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(secured, null, 2), 'utf8');
  fs.renameSync(tmpFile, STATE_FILE);
  return secured;
}

function authenticateRequest(req) {
  const auth = String(req.headers.authorization || '').trim();
  if (!auth.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Authentication required. Please sign in.' };
  }
  const token = auth.slice('Bearer '.length).trim();

  if (API_TOKEN) {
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

  // Mobile-safe device fingerprint binding: blocks stolen session tokens replayed from another device or stripped of fingerprint header
  const reqFp = getDeviceFingerprintHeader(req);
  if (session.fp) {
    if (!reqFp) {
      if (session.jti) revokedSessionJtis.add(session.jti);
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
      if (session.jti) revokedSessionJtis.add(session.jti);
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
  return { ok: true, mode: 'session', user, session, db };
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
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', (err) => reject(err));
  });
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
          pathname === '/api/state';
        if (needsJsonBody && !ct.includes('application/json')) {
          sendJson(req, res, 415, { ok: false, error: 'Content-Type must be application/json.' });
          return;
        }
      }
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      const db = readDb();
      sendJson(req, res, 200, {
        ok: true,
        service: 'Bingwa Magari Used Operations Server',
        initialized: getStaffList(db).length > 0,
        authProtected: true,
        revision: typeof db?.revision === 'number' ? db.revision : 0,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (pathname === '/api/auth/status' && req.method === 'GET') {
      const db = readDb();
      sendJson(req, res, 200, {
        ok: true,
        initialized: getStaffList(db).length > 0,
      });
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
        const saved = writeDb({ data: statePayload });
        const savedDirector = getStaffList(saved)[0];
        const reqFp = getDeviceFingerprintHeader(req);
        const { token, expiresAt } = signSessionToken(savedDirector, reqFp);
        appendSecurityAudit('WORKSPACE_INITIALIZED', {
          directorId: savedDirector.id,
          ip: clientIp,
          device: getDeviceLabelHeader(req),
        });
        sendJson(req, res, 201, {
          ok: true,
          token,
          expiresAt,
          userId: savedDirector.id,
          roleId: savedDirector.roleId,
          revision: saved.revision,
        });
      } catch (err) {
        logServer('ERROR', 'Setup', 'Initial setup request failed', err);
        sendJson(req, res, 400, { ok: false, error: 'Invalid setup payload.' });
      }
      return;
    }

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
            error: `System locked after 4 incorrect password attempts. Try again in ${Math.ceil(preLock.retryAfterSec / 60)} minute(s).`,
          },
          { 'Retry-After': String(preLock.retryAfterSec) }
        );
        return;
      }

      try {
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const { identifier, password, website } = body || {};

        // Honeypot trap catches automated bots filling hidden fields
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

        const db = readDb();
        const staffList = getStaffList(db);
        if (staffList.length === 0) {
          sendJson(req, res, 404, {
            ok: false,
            error: 'Server workspace is not initialized yet.',
          });
          return;
        }

        const compactPhone = norm.replace(/\s+/g, '');
        const user = staffList.find(
          (s) =>
            String(s.username || '').toLowerCase() === norm ||
            String(s.email || '').toLowerCase() === norm ||
            String(s.email || '').split('@')[0].toLowerCase() === norm ||
            String(s.phone || '').replace(/\s+/g, '') === compactPhone
        );

        if (!user || !verifyPassword(password, user.passwordHash)) {
          const fail = recordLoginFailures(lockKeys);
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

        clearLoginFailures(lockKeys);
        const { token, expiresAt } = signSessionToken(user, reqFp);
        appendSecurityAudit('LOGIN_SUCCESS', {
          userId: user.id,
          roleId: user.roleId,
          ip: clientIp,
          device: getDeviceLabelHeader(req),
        });
        sendJson(req, res, 200, {
          ok: true,
          token,
          expiresAt,
          userId: user.id,
          roleId: user.roleId,
        });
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

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (auth.ok && auth.session?.jti) {
        revokedSessionJtis.add(auth.session.jti);
        appendSecurityAudit('LOGOUT', { userId: auth.user?.id, ip: clientIp });
      }
      sendJson(req, res, 200, { ok: true });
      return;
    }

    if (pathname === '/api/state' && req.method === 'GET') {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      const db = auth.db || readDb();
      const canSeeCost = userHasPermission(db, auth.user, 'view_cost_profit');
      const sanitized = sanitizeStateForClient(db, canSeeCost);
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
        const permissions = {
          canViewCostProfit: userHasPermission(existing, auth.user, 'view_cost_profit'),
          canManageStaff: userHasPermission(existing, auth.user, 'manage_staff_access'),
          canManageOfficeSettings: userHasPermission(existing, auth.user, 'manage_office_settings'),
          callerUserId: auth.user?.id || null,
        };
        const saved = writeDb(parsed, permissions);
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

    if (pathname === '/api/backup' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (!auth.ok) {
        sendJson(req, res, auth.status, { ok: false, error: auth.error });
        return;
      }
      if (auth.user && auth.user.roleId !== 'role-boss' && auth.user.roleId !== 'role-it') {
        sendJson(req, res, 403, {
          ok: false,
          error: 'Only Director or IT Support may trigger server backups.',
        });
        return;
      }
      const db = auth.db || readDb();
      if (!db) {
        sendJson(req, res, 404, { ok: false, error: 'No database state to back up.' });
        return;
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupPath = path.join(BACKUP_DIR, `bingwa-backup-${stamp}.json`);
      fs.writeFileSync(backupPath, JSON.stringify(db, null, 2), 'utf8');
      appendSecurityAudit('SERVER_BACKUP_CREATED', {
        userId: auth.user?.id || 'api_token',
        backupFile: path.basename(backupPath),
      });
      sendJson(req, res, 200, { ok: true, backupFile: path.basename(backupPath) });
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
      const candidatePath = path.join(DIST_DIR, safeRelative);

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

server.listen(PORT, HOST, () => {
  logServer(
    'INFO',
    'Server',
    `Bingwa Magari Used server running at http://${HOST}:${PORT} (dist: ${
      fs.existsSync(DIST_DIR) ? 'ready' : 'not built'
    }, auth: strict HMAC + PBKDF2 + FP binding)`
  );
});
