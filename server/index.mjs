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

const PORT = Number(process.env.PORT || 4000);
const HOST = process.env.HOST || '0.0.0.0';
const API_TOKEN = (process.env.BINGWA_API_TOKEN || '').trim();
const CORS_ORIGIN = (process.env.BINGWA_CORS_ORIGIN || '').trim();
const MAX_BODY_BYTES = Number(process.env.BINGWA_MAX_BODY_BYTES || 60 * 1024 * 1024);

const PBKDF2_ITERATIONS = 100_000;
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8-hour signed shift token
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOGIN_MAX_FAILURES = 5;
const API_RATE_WINDOW_MS = 60 * 1000; // 1 minute
const API_RATE_MAX_REQUESTS = 300;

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
const revokedSessionJtis = new Set();
const loginFailureStore = new Map();
const apiRateStore = new Map();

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
]);

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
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

function checkLoginLockout(key) {
  const now = Date.now();
  const hits = (loginFailureStore.get(key) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  loginFailureStore.set(key, hits);
  if (hits.length >= LOGIN_MAX_FAILURES) {
    const oldest = hits[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - oldest)) / 1000));
    return { locked: true, retryAfterSec };
  }
  return { locked: false, retryAfterSec: 0 };
}

function recordLoginFailure(key) {
  const now = Date.now();
  const hits = (loginFailureStore.get(key) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  hits.push(now);
  loginFailureStore.set(key, hits);
}

function clearLoginFailures(key) {
  loginFailureStore.delete(key);
}

function buildSecurityHeaders(req) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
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
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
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

  // Modern format shared with Web Crypto client: pbkdf2$<iterations>$<saltHex>$<hashHex>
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

  // Legacy server SHA-512 migration format: <saltHex>:<hashHex>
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

function signSessionToken(user) {
  const now = Date.now();
  const payload = {
    sub: user.id,
    roleId: user.roleId,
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

function getStaffList(db) {
  if (!db) return [];
  if (Array.isArray(db?.data?.staff)) return db.data.staff;
  if (Array.isArray(db?.staff)) return db.staff;
  return [];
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
    delete sanitized.pin; // Never persist plaintext passwords on disk
    if (resolvedHash) {
      sanitized.passwordHash = resolvedHash;
    }
    return sanitized;
  });
}

function sanitizeStateForClient(db) {
  if (!db || typeof db !== 'object') return db;
  const stripStaff = (list) =>
    Array.isArray(list)
      ? list.map((member) => {
          const clean = { ...member, hasPassword: Boolean(member.passwordHash) };
          delete clean.passwordHash;
          delete clean.pin;
          return clean;
        })
      : [];

  if ('data' in db && db.data && typeof db.data === 'object') {
    return {
      ...db,
      data: {
        ...db.data,
        currentUserId: null,
        staff: stripStaff(db.data.staff),
      },
    };
  }
  return {
    ...db,
    currentUserId: null,
    staff: stripStaff(db.staff),
  };
}

function writeDb(payload) {
  const existing = readDb();
  const prevRev = typeof existing?.revision === 'number' ? existing.revision : 0;
  const existingStaff = getStaffList(existing);
  const isEnvelope = payload && typeof payload === 'object' && 'data' in payload && payload.data;

  const secured = isEnvelope
    ? {
        ...payload,
        revision: prevRev + 1,
        savedAt: new Date().toISOString(),
        data: {
          ...payload.data,
          currentUserId: null,
          staff: sanitizeStaffForStorage(payload.data.staff, existingStaff),
        },
      }
    : {
        ...payload,
        revision: prevRev + 1,
        savedAt: new Date().toISOString(),
        currentUserId: null,
        staff: sanitizeStaffForStorage(payload.staff, existingStaff),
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

  // 1. Optional machine-to-machine API token (when configured via env)
  if (API_TOKEN) {
    const a = Buffer.from(token, 'utf8');
    const b = Buffer.from(API_TOKEN, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { ok: true, mode: 'api_token', user: null, session: null };
    }
  }

  // 2. Signed staff session token
  const session = verifySessionToken(token);
  if (!session) {
    return { ok: false, status: 401, error: 'Invalid or expired session token. Please sign in again.' };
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
  return { ok: true, mode: 'session', user, session };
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

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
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
    const clientIp = getClientIp(req);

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

    // One-time Initial Director & Workspace Bootstrap (only succeeds when DB has 0 staff)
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
        const { token, expiresAt } = signSessionToken(savedDirector);
        logServer('INFO', 'Setup', `Initialized workspace with primary Director ${savedDirector.email}`);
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
      const ipLock = checkLoginLockout(`ip:${clientIp}`);
      if (ipLock.locked) {
        sendJson(
          req,
          res,
          429,
          {
            ok: false,
            error: `Too many failed login attempts. Try again in ${Math.ceil(ipLock.retryAfterSec / 60)} minute(s).`,
          },
          { 'Retry-After': String(ipLock.retryAfterSec) }
        );
        return;
      }

      try {
        const { identifier, password } = await readJsonBody(req);
        const norm = String(identifier || '').trim().toLowerCase();
        const acctLock = checkLoginLockout(`acct:${norm}`);
        if (acctLock.locked) {
          sendJson(
            req,
            res,
            429,
            {
              ok: false,
              error: `Account temporarily locked after repeated failed attempts. Try again in ${Math.ceil(acctLock.retryAfterSec / 60)} minute(s).`,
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
          recordLoginFailure(`ip:${clientIp}`);
          if (norm) recordLoginFailure(`acct:${norm}`);
          logServer('WARN', 'Auth', `Failed login attempt for "${norm || 'empty'}" from ${clientIp}`);
          sendJson(req, res, 401, {
            ok: false,
            error: 'Invalid username or password.',
          });
          return;
        }

        if (user.status === 'Revoked') {
          sendJson(req, res, 403, {
            ok: false,
            error: 'Your access has been revoked by Management.',
          });
          return;
        }

        clearLoginFailures(`ip:${clientIp}`);
        if (norm) clearLoginFailures(`acct:${norm}`);

        const { token, expiresAt } = signSessionToken(user);
        sendJson(req, res, 200, {
          ok: true,
          token,
          expiresAt,
          userId: user.id,
          roleId: user.roleId,
        });
      } catch (err) {
        logServer('WARN', 'Auth', 'Malformed login payload', err);
        sendJson(req, res, 400, { ok: false, error: 'Invalid login payload.' });
      }
      return;
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const auth = authenticateRequest(req);
      if (auth.ok && auth.session?.jti) {
        revokedSessionJtis.add(auth.session.jti);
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
      const db = readDb();
      const sanitized = sanitizeStateForClient(db);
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
        const existing = readDb();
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
        const saved = writeDb(parsed);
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
      const db = readDb();
      if (!db) {
        sendJson(req, res, 404, { ok: false, error: 'No database state to back up.' });
        return;
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupPath = path.join(BACKUP_DIR, `bingwa-backup-${stamp}.json`);
      fs.writeFileSync(backupPath, JSON.stringify(db, null, 2), 'utf8');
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
    }, auth: strict HMAC + PBKDF2)`
  );
});
