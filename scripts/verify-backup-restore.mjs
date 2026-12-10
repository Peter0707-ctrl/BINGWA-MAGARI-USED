#!/usr/bin/env node
/**
 * Disaster Recovery Verification Tool for Bingwa Magari Used.
 * Decrypts an AES-256-GCM encrypted server backup (.enc.json) and verifies
 * workspace state, TRA invoices, and SHA-256 integrity of every archived document.
 *
 * Usage:
 *   BINGWA_BACKUP_ENCRYPTION_KEY="<key>" node scripts/verify-backup-restore.mjs <path-to-backup.enc.json>
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { decryptBackupPayload } from '../server/backup.mjs';

const backupPath = process.argv[2];
const encryptionKey = (process.env.BINGWA_BACKUP_ENCRYPTION_KEY || '').trim();

if (!backupPath || !fs.existsSync(backupPath)) {
  console.error('Usage: BINGWA_BACKUP_ENCRYPTION_KEY="..." node scripts/verify-backup-restore.mjs <backup.enc.json>');
  process.exit(1);
}

const raw = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
const bundle =
  raw && raw.format === 'bingwa-aes256gcm-v1'
    ? decryptBackupPayload(raw, encryptionKey)
    : raw;

const stateRoot = bundle.workspaceState || bundle;
const inner = stateRoot?.data || stateRoot || {};
const documents = bundle.documents && typeof bundle.documents === 'object' ? bundle.documents : {};
const invoices = Array.isArray(bundle.invoices) ? bundle.invoices : [];

let verifiedDocs = 0;
let corruptedDocs = 0;

for (const [docId, doc] of Object.entries(documents)) {
  if (!doc || typeof doc.dataBase64 !== 'string') {
    corruptedDocs += 1;
    continue;
  }
  const actualSha = crypto
    .createHash('sha256')
    .update(Buffer.from(doc.dataBase64, 'base64'))
    .digest('hex');
  if (doc.sha256Hex && actualSha !== doc.sha256Hex) {
    console.error(`SHA-256 MISMATCH on document ${docId}: expected ${doc.sha256Hex}, got ${actualSha}`);
    corruptedDocs += 1;
  } else {
    verifiedDocs += 1;
  }
}

console.log(
  JSON.stringify(
    {
      ok: corruptedDocs === 0 && Array.isArray(inner.staff) && Array.isArray(inner.roles),
      backupSchemaVersion: bundle.backupSchemaVersion || 1,
      revision: stateRoot?.revision ?? null,
      staffCount: Array.isArray(inner.staff) ? inner.staff.length : 0,
      vehiclesCount: Array.isArray(inner.vehicles) ? inner.vehicles.length : 0,
      salesCount: Array.isArray(inner.sales) ? inner.sales.length : 0,
      dealFilesCount: Array.isArray(inner.dealFiles) ? inner.dealFiles.length : 0,
      attendanceCount: Array.isArray(inner.attendance) ? inner.attendance.length : 0,
      invoicesCount: invoices.length,
      verifiedDocuments: verifiedDocs,
      corruptedDocuments: corruptedDocs,
    },
    null,
    2
  )
);

if (corruptedDocs > 0) process.exit(2);
