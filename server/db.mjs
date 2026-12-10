import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const { Pool } = pg;

/**
 * Dual-mode storage engine:
 * - When DATABASE_URL is configured (e.g. Railway PostgreSQL), persists workspace state,
 *   lockouts, revoked session JTIs, and immutable security audit logs in PostgreSQL with ACID durability.
 * - When DATABASE_URL is absent (local dev / test / disk-volume mode), falls back
 *   transparently to atomic local JSON/JSONL files.
 */
export function createStorageEngine({
  dataDir,
  stateFile,
  lockoutFile,
  revokedFile,
  auditLogFile,
  loginLockoutMs,
  logServer,
}) {
  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  const usePostgres = Boolean(databaseUrl);

  let pool = null;
  let cachedState = null;
  const lockoutMap = new Map();
  const revokedJtis = new Map(); // jti -> expiresAtMs
  let initialized = false;

  function readStateFromDisk() {
    if (!fs.existsSync(stateFile)) return null;
    try {
      return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    } catch (err) {
      logServer('ERROR', 'Storage', 'Failed to read state file from disk', err);
      return null;
    }
  }

  function writeStateToDisk(payload) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmpFile = `${stateFile}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpFile, stateFile);
  }

  function loadLockoutsFromDisk() {
    lockoutMap.clear();
    try {
      if (!fs.existsSync(lockoutFile)) return;
      const parsed = JSON.parse(fs.readFileSync(lockoutFile, 'utf8'));
      const now = Date.now();
      if (parsed && typeof parsed === 'object') {
        for (const [key, val] of Object.entries(parsed)) {
          if (!val || typeof val !== 'object') continue;
          const lockedUntil = typeof val.lockedUntil === 'number' ? val.lockedUntil : 0;
          const attempts = Array.isArray(val.attempts)
            ? val.attempts.filter((ts) => typeof ts === 'number' && now - ts < loginLockoutMs)
            : [];
          if (lockedUntil > now || attempts.length > 0) {
            lockoutMap.set(key, { attempts, lockedUntil });
          }
        }
      }
    } catch (err) {
      logServer('WARN', 'LockoutStore', 'Could not read persisted lockout file', err);
    }
  }

  function writeLockoutsToDisk() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const obj = {};
      const now = Date.now();
      for (const [k, v] of lockoutMap.entries()) {
        if ((v.lockedUntil && v.lockedUntil > now) || (v.attempts && v.attempts.length > 0)) {
          obj[k] = v;
        }
      }
      const tmp = `${lockoutFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
      fs.renameSync(tmp, lockoutFile);
    } catch (err) {
      logServer('WARN', 'LockoutStore', 'Failed to persist lockouts to disk', err);
    }
  }

  function loadRevokedFromDisk() {
    revokedJtis.clear();
    try {
      if (!revokedFile || !fs.existsSync(revokedFile)) return;
      const parsed = JSON.parse(fs.readFileSync(revokedFile, 'utf8'));
      const now = Date.now();
      if (parsed && typeof parsed === 'object') {
        for (const [jti, exp] of Object.entries(parsed)) {
          if (typeof exp === 'number' && exp > now) {
            revokedJtis.set(jti, exp);
          }
        }
      }
    } catch (err) {
      logServer('WARN', 'RevokedStore', 'Could not read persisted revoked sessions file', err);
    }
  }

  function writeRevokedToDisk() {
    if (!revokedFile) return;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const obj = {};
      const now = Date.now();
      for (const [jti, exp] of revokedJtis.entries()) {
        if (exp > now) {
          obj[jti] = exp;
        } else {
          revokedJtis.delete(jti);
        }
      }
      const tmp = `${revokedFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
      fs.renameSync(tmp, revokedFile);
    } catch (err) {
      logServer('WARN', 'RevokedStore', 'Failed to persist revoked sessions to disk', err);
    }
  }

  async function init() {
    if (initialized) return;
    fs.mkdirSync(dataDir, { recursive: true });

    if (!usePostgres) {
      cachedState = readStateFromDisk();
      loadLockoutsFromDisk();
      loadRevokedFromDisk();
      initialized = true;
      logServer('INFO', 'Storage', `Using atomic disk storage at ${dataDir}`);
      return;
    }

    const isLocalPg =
      databaseUrl.includes('localhost') ||
      databaseUrl.includes('127.0.0.1') ||
      process.env.PGSSLMODE === 'disable';

    pool = new Pool({
      connectionString: databaseUrl,
      ssl: isLocalPg ? false : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    pool.on('error', (err) => {
      logServer('WARN', 'Storage', 'PostgreSQL idle pool client error (auto-recovering)', err);
    });

    await pool.query(`
      CREATE TABLE IF NOT EXISTS bingwa_workspace_state (
        id TEXT PRIMARY KEY,
        revision INT NOT NULL DEFAULT 1,
        saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        payload JSONB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bingwa_security_lockouts (
        lock_key TEXT PRIMARY KEY,
        attempts_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        locked_until BIGINT NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS bingwa_revoked_sessions (
        jti TEXT PRIMARY KEY,
        expires_at BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bingwa_security_audit (
        id BIGSERIAL PRIMARY KEY,
        ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        event TEXT NOT NULL,
        meta JSONB NOT NULL DEFAULT '{}'::jsonb
      );
    `);

    const stateRes = await pool.query(
      'SELECT payload FROM bingwa_workspace_state WHERE id = $1 LIMIT 1',
      ['primary']
    );
    if (stateRes.rows.length > 0 && stateRes.rows[0].payload) {
      cachedState = stateRes.rows[0].payload;
    } else {
      const diskState = readStateFromDisk();
      if (diskState) {
        cachedState = diskState;
        await pool.query(
          `INSERT INTO bingwa_workspace_state (id, revision, saved_at, payload)
           VALUES ($1, $2, NOW(), $3::jsonb)
           ON CONFLICT (id) DO UPDATE SET revision = EXCLUDED.revision, saved_at = NOW(), payload = EXCLUDED.payload`,
          ['primary', Number(diskState.revision) || 1, JSON.stringify(diskState)]
        );
        logServer('INFO', 'Storage', 'Migrated existing disk workspace state into PostgreSQL');
      }
    }

    const now = Date.now();
    const lockRes = await pool.query(
      'SELECT lock_key, attempts_json, locked_until FROM bingwa_security_lockouts'
    );
    lockoutMap.clear();
    for (const row of lockRes.rows) {
      const lockedUntil = Number(row.locked_until) || 0;
      const attempts = Array.isArray(row.attempts_json)
        ? row.attempts_json.filter((ts) => typeof ts === 'number' && now - ts < loginLockoutMs)
        : [];
      if (lockedUntil > now || attempts.length > 0) {
        lockoutMap.set(row.lock_key, { attempts, lockedUntil });
      }
    }

    await pool.query('DELETE FROM bingwa_revoked_sessions WHERE expires_at <= $1', [now]);
    const revRes = await pool.query('SELECT jti, expires_at FROM bingwa_revoked_sessions');
    revokedJtis.clear();
    for (const row of revRes.rows) {
      const exp = Number(row.expires_at) || 0;
      if (exp > now) revokedJtis.set(row.jti, exp);
    }

    initialized = true;
    logServer('INFO', 'Storage', 'Connected to PostgreSQL storage backend (ACID persistent)');
  }

  function isSessionRevoked(jti) {
    if (!jti) return false;
    const exp = revokedJtis.get(jti);
    if (!exp) return false;
    if (Date.now() >= exp) {
      revokedJtis.delete(jti);
      return false;
    }
    return true;
  }

  function revokeSessionJti(jti, expiresAtMs) {
    if (!jti) return;
    const exp = typeof expiresAtMs === 'number' && expiresAtMs > Date.now()
      ? expiresAtMs
      : Date.now() + 8 * 60 * 60 * 1000;
    revokedJtis.set(jti, exp);

    if (usePostgres && pool) {
      void pool
        .query(
          `INSERT INTO bingwa_revoked_sessions (jti, expires_at)
           VALUES ($1, $2)
           ON CONFLICT (jti) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
          [jti, exp]
        )
        .catch((err) => logServer('WARN', 'RevokedStore', 'Failed to persist revoked JTI to PG', err));
    } else {
      writeRevokedToDisk();
    }
  }

  async function ping() {
    const start = Date.now();
    if (usePostgres && pool) {
      try {
        await pool.query('SELECT 1');
        return { ok: true, engine: 'postgresql', latencyMs: Date.now() - start };
      } catch (err) {
        return {
          ok: false,
          engine: 'postgresql',
          error: err instanceof Error ? err.message : 'Database ping failed',
        };
      }
    }
    try {
      fs.accessSync(dataDir, fs.constants.R_OK | fs.constants.W_OK);
      return { ok: true, engine: 'disk-json', latencyMs: Date.now() - start };
    } catch (err) {
      return {
        ok: false,
        engine: 'disk-json',
        error: err instanceof Error ? err.message : 'Data directory inaccessible',
      };
    }
  }

  function readStateSync() {
    if (!usePostgres && !cachedState && fs.existsSync(stateFile)) {
      cachedState = readStateFromDisk();
    }
    return cachedState;
  }

  async function saveState(securedPayload) {
    if (usePostgres && pool) {
      await pool.query(
        `INSERT INTO bingwa_workspace_state (id, revision, saved_at, payload)
         VALUES ($1, $2, NOW(), $3::jsonb)
         ON CONFLICT (id) DO UPDATE SET revision = EXCLUDED.revision, saved_at = NOW(), payload = EXCLUDED.payload`,
        ['primary', Number(securedPayload.revision) || 1, JSON.stringify(securedPayload)]
      );
    } else {
      writeStateToDisk(securedPayload);
    }
    cachedState = securedPayload;
    return securedPayload;
  }

  function persistLockoutsAsync() {
    if (usePostgres && pool) {
      const entries = [...lockoutMap.entries()];
      const now = Date.now();
      void (async () => {
        try {
          await pool.query('DELETE FROM bingwa_security_lockouts WHERE locked_until <= $1', [now]);
          for (const [key, val] of entries) {
            if ((val.lockedUntil && val.lockedUntil > now) || (val.attempts && val.attempts.length > 0)) {
              await pool.query(
                `INSERT INTO bingwa_security_lockouts (lock_key, attempts_json, locked_until)
                 VALUES ($1, $2::jsonb, $3)
                 ON CONFLICT (lock_key) DO UPDATE SET attempts_json = EXCLUDED.attempts_json, locked_until = EXCLUDED.locked_until`,
                [key, JSON.stringify(val.attempts || []), Number(val.lockedUntil) || 0]
              );
            }
          }
        } catch (err) {
          logServer('WARN', 'LockoutStore', 'Failed to persist lockouts to PostgreSQL', err);
        }
      })();
      return;
    }
    writeLockoutsToDisk();
  }

  function deleteLockoutKeyAsync(key) {
    if (usePostgres && pool) {
      void pool
        .query('DELETE FROM bingwa_security_lockouts WHERE lock_key = $1', [key])
        .catch((err) => logServer('WARN', 'LockoutStore', 'Failed to delete lockout in PG', err));
    } else {
      writeLockoutsToDisk();
    }
  }

  function clearAllLockoutsAsync() {
    lockoutMap.clear();
    if (usePostgres && pool) {
      void pool
        .query('DELETE FROM bingwa_security_lockouts')
        .catch((err) => logServer('WARN', 'LockoutStore', 'Failed to clear lockouts in PG', err));
    } else {
      writeLockoutsToDisk();
    }
  }

  function appendAudit(event, meta = {}) {
    const entry = {
      ts: new Date().toISOString(),
      event,
      ...meta,
    };
    try {
      fs.mkdirSync(path.dirname(auditLogFile), { recursive: true });
      fs.appendFileSync(auditLogFile, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch (err) {
      logServer('WARN', 'AuditLog', 'Failed to append audit entry to disk', err);
    }

    if (usePostgres && pool) {
      void pool
        .query('INSERT INTO bingwa_security_audit (event, meta) VALUES ($1, $2::jsonb)', [
          event,
          JSON.stringify(meta),
        ])
        .catch((err) => logServer('WARN', 'AuditLog', 'Failed to append audit entry to PG', err));
    }
    return entry;
  }

  async function readRecentAudit(limit = 50) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
    if (usePostgres && pool) {
      try {
        const res = await pool.query(
          'SELECT ts, event, meta FROM bingwa_security_audit ORDER BY id DESC LIMIT $1',
          [safeLimit]
        );
        return res.rows.map((r) => ({
          ts: r.ts instanceof Date ? r.ts.toISOString() : String(r.ts),
          event: r.event,
          ...(r.meta && typeof r.meta === 'object' ? r.meta : {}),
        }));
      } catch (err) {
        logServer('WARN', 'AuditLog', 'Falling back to disk audit log read', err);
      }
    }

    try {
      if (!fs.existsSync(auditLogFile)) return [];
      const lines = fs
        .readFileSync(auditLogFile, 'utf8')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      return lines
        .slice(-safeLimit)
        .reverse()
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return { ts: '', event: 'RAW', raw: l };
          }
        });
    } catch {
      return [];
    }
  }

  async function close() {
    if (pool) {
      await pool.end().catch(() => {});
    }
  }

  return {
    engineName: usePostgres ? 'postgresql' : 'disk-json',
    usePostgres,
    lockoutMap,
    init,
    ping,
    readStateSync,
    saveState,
    isSessionRevoked,
    revokeSessionJti,
    persistLockoutsAsync,
    deleteLockoutKeyAsync,
    clearAllLockoutsAsync,
    appendAudit,
    readRecentAudit,
    close,
  };
}
