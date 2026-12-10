import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const { Pool } = pg;

/**
 * Dual-mode ACID storage engine:
 * - PostgreSQL mode (Railway production): persists workspace state, immutable legal documents
 *   (bingwa_documents), TRA invoice archive (bingwa_invoices), active session idle timestamps
 *   (bingwa_active_sessions), lockouts, revoked JTIs, and immutable security audit logs.
 * - Atomic Disk mode (local dev / automated test suite): full feature parity using atomic
 *   write-rename files under dataDir.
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
  const docsDir = path.join(dataDir, 'documents');
  const invoicesFile = path.join(dataDir, 'invoices.json');
  const sessionsFile = path.join(dataDir, 'active_sessions.json');

  let pool = null;
  let cachedState = null;
  const lockoutMap = new Map();
  const revokedJtis = new Map(); // jti -> expiresAtMs
  const activeSessionsMap = new Map(); // jti -> { userId, lastActiveAt, expiresAt }
  let initialized = false;

  // Serialized async write queue prevents concurrent Read-Modify-Write Lost Updates
  let writeQueue = Promise.resolve();
  function withWriteLock(taskFn) {
    const next = writeQueue.then(taskFn, taskFn);
    writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  function safeDocId(rawId) {
    return String(rawId || '')
      .trim()
      .replace(/[^a-zA-Z0-9._-]/g, '')
      .slice(0, 128);
  }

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
            lockoutMap.set(key, {
              attempts,
              lockedUntil,
              ownerIdentifier:
                typeof val.ownerIdentifier === 'string' ? val.ownerIdentifier : undefined,
            });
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

  function loadSessionsFromDisk() {
    activeSessionsMap.clear();
    try {
      if (!fs.existsSync(sessionsFile)) return;
      const parsed = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
      const now = Date.now();
      if (parsed && typeof parsed === 'object') {
        for (const [jti, val] of Object.entries(parsed)) {
          if (val && typeof val.expiresAt === 'number' && val.expiresAt > now) {
            activeSessionsMap.set(jti, {
              userId: String(val.userId || ''),
              lastActiveAt: Number(val.lastActiveAt) || now,
              expiresAt: val.expiresAt,
            });
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  function writeSessionsToDisk() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const obj = {};
      const now = Date.now();
      for (const [jti, val] of activeSessionsMap.entries()) {
        if (val.expiresAt > now) {
          obj[jti] = val;
        } else {
          activeSessionsMap.delete(jti);
        }
      }
      const tmp = `${sessionsFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
      fs.renameSync(tmp, sessionsFile);
    } catch {
      // Non-fatal
    }
  }

  async function init() {
    if (initialized) return;
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(docsDir, { recursive: true });

    if (!usePostgres) {
      cachedState = readStateFromDisk();
      loadLockoutsFromDisk();
      loadRevokedFromDisk();
      loadSessionsFromDisk();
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
      CREATE TABLE IF NOT EXISTS bingwa_documents (
        id TEXT PRIMARY KEY,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        encoding TEXT NOT NULL DEFAULT 'raw',
        data_base64 TEXT NOT NULL,
        original_size_bytes INT NOT NULL DEFAULT 0,
        stored_size_bytes INT NOT NULL DEFAULT 0,
        sha256_hex TEXT NOT NULL,
        uploaded_by_staff_id TEXT NOT NULL DEFAULT '',
        saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS bingwa_invoices (
        id TEXT PRIMARY KEY,
        invoice_no TEXT NOT NULL,
        invoice_date TEXT NOT NULL,
        client_name TEXT NOT NULL DEFAULT '',
        client_phone TEXT NOT NULL DEFAULT '',
        client_address TEXT NOT NULL DEFAULT '',
        car_name TEXT NOT NULL DEFAULT '',
        chassis_no TEXT NOT NULL DEFAULT '',
        car_year TEXT NOT NULL DEFAULT '',
        car_color TEXT NOT NULL DEFAULT '',
        amount_tzs BIGINT NOT NULL DEFAULT 0,
        extra_description TEXT NOT NULL DEFAULT '',
        issued_by_staff_id TEXT NOT NULL DEFAULT '',
        issued_by_name TEXT NOT NULL DEFAULT '',
        sha256_hex TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_bingwa_invoices_created_at ON bingwa_invoices (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_bingwa_invoices_no ON bingwa_invoices (invoice_no);
      CREATE TABLE IF NOT EXISTS bingwa_active_sessions (
        jti TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        last_active_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL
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
      const rawMeta = row.attempts_json;
      const attemptsArr = Array.isArray(rawMeta)
        ? rawMeta
        : Array.isArray(rawMeta?.attempts)
        ? rawMeta.attempts
        : [];
      const ownerIdentifier =
        !Array.isArray(rawMeta) && typeof rawMeta?.ownerIdentifier === 'string'
          ? rawMeta.ownerIdentifier
          : undefined;
      const attempts = attemptsArr.filter(
        (ts) => typeof ts === 'number' && now - ts < loginLockoutMs
      );
      if (lockedUntil > now || attempts.length > 0) {
        lockoutMap.set(row.lock_key, { attempts, lockedUntil, ownerIdentifier });
      }
    }

    await pool.query('DELETE FROM bingwa_revoked_sessions WHERE expires_at <= $1', [now]);
    const revRes = await pool.query('SELECT jti, expires_at FROM bingwa_revoked_sessions');
    revokedJtis.clear();
    for (const row of revRes.rows) {
      const exp = Number(row.expires_at) || 0;
      if (exp > now) revokedJtis.set(row.jti, exp);
    }

    await pool.query('DELETE FROM bingwa_active_sessions WHERE expires_at <= $1', [now]);
    const sessRes = await pool.query(
      'SELECT jti, user_id, last_active_at, expires_at FROM bingwa_active_sessions'
    );
    activeSessionsMap.clear();
    for (const row of sessRes.rows) {
      const exp = Number(row.expires_at) || 0;
      if (exp > now) {
        activeSessionsMap.set(row.jti, {
          userId: row.user_id,
          lastActiveAt: Number(row.last_active_at) || now,
          expiresAt: exp,
        });
      }
    }

    // One-time lossless migration of any legacy embedded vaultDocuments into immutable bingwa_documents table
    if (cachedState && cachedState.vaultDocuments && typeof cachedState.vaultDocuments === 'object') {
      const legacyDocs = Object.values(cachedState.vaultDocuments);
      let migratedCount = 0;
      for (const doc of legacyDocs) {
        if (doc && typeof doc.id === 'string' && typeof doc.dataBase64 === 'string') {
          await saveDocument({
            id: doc.id,
            fileName: doc.fileName || 'document',
            mimeType: doc.mimeType || 'application/octet-stream',
            encoding: doc.encoding === 'gzip' ? 'gzip' : 'raw',
            dataBase64: doc.dataBase64,
            originalSizeBytes: Number(doc.originalSizeBytes) || 0,
            storedSizeBytes: Number(doc.storedSizeBytes) || 0,
            uploadedByStaffId: 'migrated',
            savedAt: doc.savedAt || new Date().toISOString(),
          });
          migratedCount += 1;
        }
      }
      if (migratedCount > 0) {
        logServer(
          'INFO',
          'Storage',
          `Migrated ${migratedCount} legacy legal/evidence document(s) into immutable bingwa_documents table`
        );
      }
    }

    initialized = true;
    logServer('INFO', 'Storage', 'Connected to PostgreSQL storage backend (ACID persistent)');
  }

  /* ============================================================================
   * IMMUTABLE LEGAL EVIDENCE DOCUMENT VAULT (Police, TRA, NIDA, Receipts)
   * ============================================================================ */

  async function saveDocument(doc) {
    const id = safeDocId(doc?.id);
    if (!id || typeof doc?.dataBase64 !== 'string' || !doc.dataBase64.trim()) {
      throw new Error('Document requires valid id and base64 payload.');
    }
    const cleanBase64 = doc.dataBase64.trim();
    const rawBytes = Buffer.from(cleanBase64, 'base64');
    const sha256Hex = crypto.createHash('sha256').update(rawBytes).digest('hex');
    const record = {
      id,
      fileName: String(doc.fileName || 'document').slice(0, 240),
      mimeType: String(doc.mimeType || 'application/octet-stream').slice(0, 120),
      encoding: doc.encoding === 'gzip' ? 'gzip' : 'raw',
      dataBase64: cleanBase64,
      originalSizeBytes: Number(doc.originalSizeBytes) || rawBytes.length,
      storedSizeBytes: Number(doc.storedSizeBytes) || rawBytes.length,
      sha256Hex,
      uploadedByStaffId: String(doc.uploadedByStaffId || ''),
      savedAt: doc.savedAt || new Date().toISOString(),
    };

    if (usePostgres && pool) {
      // ON CONFLICT DO NOTHING enforces immutability: once legal evidence is uploaded, it cannot be altered!
      await pool.query(
        `INSERT INTO bingwa_documents (
           id, file_name, mime_type, encoding, data_base64,
           original_size_bytes, stored_size_bytes, sha256_hex, uploaded_by_staff_id, saved_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO NOTHING`,
        [
          record.id,
          record.fileName,
          record.mimeType,
          record.encoding,
          record.dataBase64,
          record.originalSizeBytes,
          record.storedSizeBytes,
          record.sha256Hex,
          record.uploadedByStaffId,
          record.savedAt,
        ]
      );
      const existing = await getDocument(id);
      return existing || record;
    }

    fs.mkdirSync(docsDir, { recursive: true });
    const filePath = path.join(docsDir, `${id}.json`);
    if (fs.existsSync(filePath)) {
      try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
      } catch {
        // Fall through to rewrite corrupted disk file
      }
    }
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(record), 'utf8');
    fs.renameSync(tmpPath, filePath);
    return record;
  }

  async function getDocument(rawId) {
    const id = safeDocId(rawId);
    if (!id) return null;
    if (usePostgres && pool) {
      const res = await pool.query(
        `SELECT id, file_name, mime_type, encoding, data_base64,
                original_size_bytes, stored_size_bytes, sha256_hex, uploaded_by_staff_id, saved_at
         FROM bingwa_documents WHERE id = $1 LIMIT 1`,
        [id]
      );
      if (res.rows.length === 0) return null;
      const r = res.rows[0];
      return {
        id: r.id,
        fileName: r.file_name,
        mimeType: r.mime_type,
        encoding: r.encoding === 'gzip' ? 'gzip' : 'raw',
        dataBase64: r.data_base64,
        originalSizeBytes: Number(r.original_size_bytes) || 0,
        storedSizeBytes: Number(r.stored_size_bytes) || 0,
        sha256Hex: r.sha256_hex,
        uploadedByStaffId: r.uploaded_by_staff_id,
        savedAt: r.saved_at instanceof Date ? r.saved_at.toISOString() : String(r.saved_at),
      };
    }

    const filePath = path.join(docsDir, `${id}.json`);
    if (!fs.existsSync(filePath)) return null;
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
      return null;
    }
  }

  async function exportAllDocuments() {
    const out = {};
    if (usePostgres && pool) {
      const res = await pool.query(
        `SELECT id, file_name, mime_type, encoding, data_base64,
                original_size_bytes, stored_size_bytes, sha256_hex, uploaded_by_staff_id, saved_at
         FROM bingwa_documents ORDER BY saved_at ASC`
      );
      for (const r of res.rows) {
        out[r.id] = {
          id: r.id,
          fileName: r.file_name,
          mimeType: r.mime_type,
          encoding: r.encoding === 'gzip' ? 'gzip' : 'raw',
          dataBase64: r.data_base64,
          originalSizeBytes: Number(r.original_size_bytes) || 0,
          storedSizeBytes: Number(r.stored_size_bytes) || 0,
          sha256Hex: r.sha256_hex,
          uploadedByStaffId: r.uploaded_by_staff_id,
          savedAt: r.saved_at instanceof Date ? r.saved_at.toISOString() : String(r.saved_at),
        };
      }
      return out;
    }
    if (!fs.existsSync(docsDir)) return out;
    for (const file of fs.readdirSync(docsDir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(docsDir, file), 'utf8'));
        if (parsed?.id) out[parsed.id] = parsed;
      } catch {
        // Skip unreadable file
      }
    }
    return out;
  }

  async function listDocuments(limit = 500) {
    const safeLimit = Math.max(1, Math.min(2000, Number(limit) || 500));
    if (usePostgres && pool) {
      const res = await pool.query(
        `SELECT id, file_name, mime_type, encoding,
                original_size_bytes, stored_size_bytes, sha256_hex, uploaded_by_staff_id, saved_at
         FROM bingwa_documents ORDER BY saved_at DESC LIMIT $1`,
        [safeLimit]
      );
      return res.rows.map((r) => ({
        id: r.id,
        fileName: r.file_name,
        mimeType: r.mime_type,
        encoding: r.encoding === 'gzip' ? 'gzip' : 'raw',
        originalSizeBytes: Number(r.original_size_bytes) || 0,
        storedSizeBytes: Number(r.stored_size_bytes) || 0,
        sha256Hex: r.sha256_hex,
        uploadedByStaffId: r.uploaded_by_staff_id,
        savedAt: r.saved_at instanceof Date ? r.saved_at.toISOString() : String(r.saved_at),
      }));
    }
    if (!fs.existsSync(docsDir)) return [];
    const items = [];
    for (const file of fs.readdirSync(docsDir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(docsDir, file), 'utf8'));
        if (parsed?.id) {
          items.push({
            id: parsed.id,
            fileName: parsed.fileName || 'document',
            mimeType: parsed.mimeType || 'application/octet-stream',
            encoding: parsed.encoding === 'gzip' ? 'gzip' : 'raw',
            originalSizeBytes: Number(parsed.originalSizeBytes) || 0,
            storedSizeBytes: Number(parsed.storedSizeBytes) || 0,
            sha256Hex: parsed.sha256Hex || '',
            uploadedByStaffId: parsed.uploadedByStaffId || 'system',
            savedAt: parsed.savedAt || '',
          });
        }
      } catch {
        // Skip unreadable file
      }
    }
    items.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    return items.slice(0, safeLimit);
  }

  async function countDocuments() {
    if (usePostgres && pool) {
      const res = await pool.query('SELECT COUNT(*)::int AS cnt FROM bingwa_documents');
      return res.rows[0]?.cnt || 0;
    }
    if (!fs.existsSync(docsDir)) return 0;
    return fs.readdirSync(docsDir).filter((f) => f.endsWith('.json')).length;
  }

  /* ============================================================================
   * TRA OFFICIAL INVOICE ARCHIVE (bingwa_invoices)
   * ============================================================================ */

  async function saveInvoice(inv) {
    const nowIso = new Date().toISOString();
    const record = {
      id: String(inv.id || `inv_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`),
      invoiceNo: String(inv.invoiceNo || '').trim().slice(0, 80),
      invoiceDate: String(inv.invoiceDate || '').trim().slice(0, 60),
      clientName: String(inv.clientName || '').trim().slice(0, 160),
      clientPhone: String(inv.clientPhone || '').trim().slice(0, 60),
      clientAddress: String(inv.clientAddress || '').trim().slice(0, 240),
      carName: String(inv.carName || '').trim().slice(0, 160),
      chassisNo: String(inv.chassisNo || '').trim().slice(0, 100),
      carYear: String(inv.carYear || '').trim().slice(0, 20),
      carColor: String(inv.carColor || '').trim().slice(0, 60),
      amountTzs: Math.max(0, Math.round(Number(inv.amountTzs) || 0)),
      extraDescription: String(inv.extraDescription || '').trim().slice(0, 500),
      issuedByStaffId: String(inv.issuedByStaffId || ''),
      issuedByName: String(inv.issuedByName || '').slice(0, 120),
      createdAt: nowIso,
    };
    record.sha256Hex = crypto
      .createHash('sha256')
      .update(
        JSON.stringify([
          record.invoiceNo,
          record.invoiceDate,
          record.clientName,
          record.carName,
          record.chassisNo,
          record.amountTzs,
          record.issuedByStaffId,
          record.createdAt,
        ])
      )
      .digest('hex');

    if (usePostgres && pool) {
      await pool.query(
        `INSERT INTO bingwa_invoices (
           id, invoice_no, invoice_date, client_name, client_phone, client_address,
           car_name, chassis_no, car_year, car_color, amount_tzs, extra_description,
           issued_by_staff_id, issued_by_name, sha256_hex, created_at
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [
          record.id,
          record.invoiceNo,
          record.invoiceDate,
          record.clientName,
          record.clientPhone,
          record.clientAddress,
          record.carName,
          record.chassisNo,
          record.carYear,
          record.carColor,
          record.amountTzs,
          record.extraDescription,
          record.issuedByStaffId,
          record.issuedByName,
          record.sha256Hex,
          record.createdAt,
        ]
      );
      return record;
    }

    let existing = [];
    if (fs.existsSync(invoicesFile)) {
      try {
        existing = JSON.parse(fs.readFileSync(invoicesFile, 'utf8')) || [];
      } catch {
        existing = [];
      }
    }
    const next = [record, ...existing];
    const tmp = `${invoicesFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmp, invoicesFile);
    return record;
  }

  async function listInvoices(limit = 100) {
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
    if (usePostgres && pool) {
      const res = await pool.query(
        `SELECT id, invoice_no, invoice_date, client_name, client_phone, client_address,
                car_name, chassis_no, car_year, car_color, amount_tzs, extra_description,
                issued_by_staff_id, issued_by_name, sha256_hex, created_at
         FROM bingwa_invoices ORDER BY created_at DESC LIMIT $1`,
        [safeLimit]
      );
      return res.rows.map((r) => ({
        id: r.id,
        invoiceNo: r.invoice_no,
        invoiceDate: r.invoice_date,
        clientName: r.client_name,
        clientPhone: r.client_phone,
        clientAddress: r.client_address,
        carName: r.car_name,
        chassisNo: r.chassis_no,
        carYear: r.car_year,
        carColor: r.car_color,
        amountTzs: Number(r.amount_tzs) || 0,
        extraDescription: r.extra_description,
        issuedByStaffId: r.issued_by_staff_id,
        issuedByName: r.issued_by_name,
        sha256Hex: r.sha256_hex,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      }));
    }
    if (!fs.existsSync(invoicesFile)) return [];
    try {
      const list = JSON.parse(fs.readFileSync(invoicesFile, 'utf8'));
      return Array.isArray(list) ? list.slice(0, safeLimit) : [];
    } catch {
      return [];
    }
  }

  /* ============================================================================
   * PERSISTED ACTIVE SESSION IDLE TRACKER (15-min timeout survives deploys)
   * ============================================================================ */

  function getSessionLastActive(jti) {
    if (!jti) return null;
    const rec = activeSessionsMap.get(jti);
    return rec ? rec.lastActiveAt : null;
  }

  function touchActiveSession(jti, userId, nowMs, expiresAtMs) {
    if (!jti) return;
    const prev = activeSessionsMap.get(jti);
    activeSessionsMap.set(jti, {
      userId: String(userId || prev?.userId || ''),
      lastActiveAt: nowMs,
      expiresAt: expiresAtMs,
    });
    // Throttle PG persistence to at most once every 30s per JTI (or on first create) to avoid write churn
    if (prev && nowMs - prev.lastActiveAt < 30_000) return;
    if (usePostgres && pool) {
      void pool
        .query(
          `INSERT INTO bingwa_active_sessions (jti, user_id, last_active_at, expires_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (jti) DO UPDATE SET last_active_at = EXCLUDED.last_active_at`,
          [jti, String(userId || prev?.userId || ''), nowMs, expiresAtMs]
        )
        .catch(() => undefined);
    } else {
      writeSessionsToDisk();
    }
  }

  function deleteActiveSession(jti) {
    if (!jti) return;
    activeSessionsMap.delete(jti);
    if (usePostgres && pool) {
      void pool
        .query('DELETE FROM bingwa_active_sessions WHERE jti = $1', [jti])
        .catch(() => undefined);
    } else {
      writeSessionsToDisk();
    }
  }

  /* ============================================================================
   * REVOKED SESSIONS, HEALTH, STATE, LOCKOUTS & IMMUTABLE SECURITY AUDIT
   * ============================================================================ */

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
    deleteActiveSession(jti);
    const exp =
      typeof expiresAtMs === 'number' && expiresAtMs > Date.now()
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
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          'SELECT id FROM bingwa_workspace_state WHERE id = $1 FOR UPDATE',
          ['primary']
        );
        await client.query(
          `INSERT INTO bingwa_workspace_state (id, revision, saved_at, payload)
           VALUES ($1, $2, NOW(), $3::jsonb)
           ON CONFLICT (id) DO UPDATE SET revision = EXCLUDED.revision, saved_at = NOW(), payload = EXCLUDED.payload`,
          ['primary', Number(securedPayload.revision) || 1, JSON.stringify(securedPayload)]
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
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
              const serialized = val.ownerIdentifier
                ? { attempts: val.attempts || [], ownerIdentifier: val.ownerIdentifier }
                : val.attempts || [];
              await pool.query(
                `INSERT INTO bingwa_security_lockouts (lock_key, attempts_json, locked_until)
                 VALUES ($1, $2::jsonb, $3)
                 ON CONFLICT (lock_key) DO UPDATE SET attempts_json = EXCLUDED.attempts_json, locked_until = EXCLUDED.locked_until`,
                [key, JSON.stringify(serialized), Number(val.lockedUntil) || 0]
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
    await writeQueue.catch(() => undefined);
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
    withWriteLock,
    readStateSync,
    saveState,
    saveDocument,
    getDocument,
    listDocuments,
    exportAllDocuments,
    countDocuments,
    saveInvoice,
    listInvoices,
    getSessionLastActive,
    touchActiveSession,
    deleteActiveSession,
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
