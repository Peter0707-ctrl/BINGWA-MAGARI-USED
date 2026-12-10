import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * AES-256-GCM authenticated backup encryption + pure-Node AWS Signature V4 S3/R2/B2 off-site upload
 * + real-time security alert webhook dispatcher.
 */

const ENC_VERSION = 'bingwa-aes256gcm-v1';

function deriveAesKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey)).digest();
}

export function encryptBackupPayload(dataObj, secretKey) {
  const key = deriveAesKey(secretKey);
  const iv = crypto.randomBytes(12); // 96-bit NIST recommended nonce for AES-GCM
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(dataObj), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    format: ENC_VERSION,
    createdAt: new Date().toISOString(),
    iv: iv.toString('base64'),
    tag: authTag.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

export function decryptBackupPayload(envelope, secretKey) {
  if (!envelope || envelope.format !== ENC_VERSION) {
    throw new Error('Unsupported encrypted backup format.');
  }
  const key = deriveAesKey(secretKey);
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(plaintext.toString('utf8'));
}

function sha256Hex(bufOrStr) {
  return crypto.createHash('sha256').update(bufOrStr).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

/**
 * Uploads an encrypted backup file directly to Cloudflare R2, AWS S3, or Backblaze B2
 * using AWS Signature Version 4 (zero third-party SDKs needed).
 */
export async function uploadBackupToS3Compatible({
  endpoint,
  region = 'auto',
  bucket,
  accessKeyId,
  secretAccessKey,
  objectKey,
  bodyBuffer,
  contentType = 'application/json',
}) {
  const cleanEndpoint = endpoint.replace(/\/+$/, '');
  const cleanKey = objectKey.replace(/^\/+/, '');
  const targetUrl = new URL(`${cleanEndpoint}/${bucket}/${cleanKey}`);

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(bodyBuffer);
  const canonicalUri = targetUrl.pathname;
  const canonicalHeaders = `host:${targetUrl.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'PUT',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authHeader = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(targetUrl.toString(), {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      Authorization: authHeader,
    },
    body: bodyBuffer,
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Off-site S3/R2 upload failed (HTTP ${res.status}): ${errBody.slice(0, 200)}`);
  }
  return { ok: true, objectKey: cleanKey };
}

export function getOffsiteConfig() {
  const endpoint = (process.env.BINGWA_S3_ENDPOINT || '').trim();
  const bucket = (process.env.BINGWA_S3_BUCKET || '').trim();
  const accessKeyId = (process.env.BINGWA_S3_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.BINGWA_S3_SECRET_ACCESS_KEY || '').trim();
  const region = (process.env.BINGWA_S3_REGION || 'auto').trim();
  const configured = Boolean(endpoint && bucket && accessKeyId && secretAccessKey);
  return { configured, endpoint, bucket, accessKeyId, secretAccessKey, region };
}

export function pruneOldLocalBackups(backupDir, keepCount = 30) {
  try {
    if (!fs.existsSync(backupDir)) return;
    const files = fs
      .readdirSync(backupDir)
      .filter((f) => f.startsWith('bingwa-backup-') && f.endsWith('.json'))
      .map((name) => ({
        name,
        fullPath: path.join(backupDir, name),
        mtimeMs: fs.statSync(path.join(backupDir, name)).mtimeMs,
      }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const stale of files.slice(keepCount)) {
      fs.unlinkSync(stale.fullPath);
    }
  } catch {
    // Non-fatal pruning error
  }
}

export async function mirrorDocumentToS3IfConfigured(docRecord, logServer = null) {
  const s3 = getOffsiteConfig();
  if (!s3.configured || !docRecord?.id || !docRecord?.dataBase64) return false;
  try {
    const bodyBuffer = Buffer.from(JSON.stringify(docRecord), 'utf8');
    await uploadBackupToS3Compatible({
      ...s3,
      objectKey: `documents/${docRecord.id}.json`,
      bodyBuffer,
      contentType: 'application/json',
    });
    return true;
  } catch (err) {
    if (logServer) {
      logServer('WARN', 'DocMirror', `Failed to mirror document ${docRecord.id} to R2`, err);
    }
    return false;
  }
}

export async function createEncryptedServerBackup({
  db,
  documents = null,
  invoices = null,
  backupDir,
  encryptionKey,
  keepCount = 30,
  logServer,
}) {
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const encrypted = Boolean(encryptionKey && encryptionKey.length >= 16);
  const fileName = encrypted
    ? `bingwa-backup-${stamp}.enc.json`
    : `bingwa-backup-${stamp}.json`;
  const bundle = {
    backupSchemaVersion: 2,
    createdAt: new Date().toISOString(),
    workspaceState: db,
    documents: documents || {},
    invoices: Array.isArray(invoices) ? invoices : [],
  };
  const payload = encrypted ? encryptBackupPayload(bundle, encryptionKey) : bundle;
  const serialized = JSON.stringify(payload, null, 2);
  const backupPath = path.join(backupDir, fileName);

  const tmpPath = `${backupPath}.tmp`;
  fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, backupPath);
  pruneOldLocalBackups(backupDir, keepCount);

  let offsiteUploaded = false;
  let offsiteError = null;
  const s3 = getOffsiteConfig();
  if (s3.configured) {
    try {
      await uploadBackupToS3Compatible({
        ...s3,
        objectKey: `backups/${fileName}`,
        bodyBuffer: Buffer.from(serialized, 'utf8'),
      });
      offsiteUploaded = true;
    } catch (err) {
      offsiteError = err instanceof Error ? err.message : String(err);
      logServer('ERROR', 'Backup', 'Off-site encrypted backup upload failed', err);
    }
  }

  return {
    backupFile: fileName,
    encrypted,
    offsiteConfigured: s3.configured,
    offsiteUploaded,
    offsiteError,
    sizeBytes: Buffer.byteLength(serialized, 'utf8'),
    createdAt: new Date().toISOString(),
  };
}

/**
 * Dispatches real-time critical security notifications (4-attempt lockout, scanner IP ban,
 * token theft fingerprint mismatch, backup failure) to a configured webhook URL
 * (Slack, Discord, Telegram relay, WhatsApp Business webhook, or email gateway).
 */
export function sendSecurityAlertWebhook(event, details = {}, logServer = null) {
  const webhookUrl = (process.env.BINGWA_SECURITY_WEBHOOK_URL || '').trim();
  if (!webhookUrl) return;

  const text = `[Bingwa Security Alert] ${event} — ${JSON.stringify(details)}`;
  void fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      service: 'Bingwa Magari Used',
      event,
      timestamp: new Date().toISOString(),
      details,
      text,
      content: text,
    }),
  }).catch((err) => {
    if (logServer) logServer('WARN', 'AlertWebhook', `Failed to send security alert for ${event}`, err);
  });
}
