import { useEffect, useState } from 'react';
import { apiRequest, hasActiveServerSession } from './apiClient';
import { createId } from './formatters';
import { logWarn } from './logger';
import { validateDocumentFile } from './validation';

const DB_NAME = 'bingwa_document_vault_v1';
const DB_VERSION = 1;
const STORE_NAME = 'documents';
export const IDB_DOC_PREFIX = 'idb-doc://';

export interface StoredDocumentRecord {
  id: string;
  fileName: string;
  mimeType: string;
  encoding: 'raw' | 'gzip';
  data: ArrayBuffer;
  originalSizeBytes: number;
  storedSizeBytes: number;
  savedAt: string;
}

export interface CompressedDocumentResult {
  ref: string;
  fileName: string;
  mimeType: string;
  originalBytes: number;
  storedBytes: number;
  savedPercent: number;
  compressionLabel: string;
  storedInVault: boolean;
}

export interface ExportedVaultDocument {
  id: string;
  fileName: string;
  mimeType: string;
  encoding: 'raw' | 'gzip';
  dataBase64: string;
  originalSizeBytes: number;
  storedSizeBytes: number;
  savedAt: string;
}

export interface StorageTelemetry {
  localStorageBytes: number;
  localStorageLimitApproxBytes: number;
  localStoragePct: number;
  vaultDocCount: number;
  vaultStoredBytes: number;
}

// Fast session memory cache: docRef -> live blob: object URL (bounded to avoid memory bloat)
const MAX_CACHED_OBJECT_URLS = 120;
const resolvedUrlCache = new Map<string, string>();
const pendingServerUploadIds = new Set<string>();
const inFlightDocFetches = new Map<string, Promise<StoredDocumentRecord | null>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

async function uploadDocumentRecordToServer(record: StoredDocumentRecord): Promise<boolean> {
  if (!hasActiveServerSession()) return false;
  const payload = {
    id: record.id,
    fileName: record.fileName,
    mimeType: record.mimeType,
    encoding: record.encoding,
    dataBase64: arrayBufferToBase64(record.data),
    originalSizeBytes: record.originalSizeBytes,
    storedSizeBytes: record.storedSizeBytes,
    savedAt: record.savedAt,
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await apiRequest<{ ok?: boolean }>('', '/api/documents', {
      method: 'POST',
      body: payload,
      timeoutMs: 25_000,
    });
    if (res.ok) {
      pendingServerUploadIds.delete(record.id);
      return true;
    }
    if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
      return false;
    }
    if (attempt === 0) {
      await new Promise((r) => window.setTimeout(r, 1500));
    }
  }
  pendingServerUploadIds.add(record.id);
  return false;
}

export async function flushPendingDocumentUploads(): Promise<number> {
  if (!hasActiveServerSession() || pendingServerUploadIds.size === 0) return 0;
  let uploaded = 0;
  for (const id of [...pendingServerUploadIds]) {
    const rec = await getRecordFromVault(id);
    if (!rec) {
      pendingServerUploadIds.delete(id);
      continue;
    }
    const ok = await uploadDocumentRecordToServer(rec);
    if (ok) uploaded += 1;
  }
  return uploaded;
}

export function getPendingDocumentUploadCount(): number {
  return pendingServerUploadIds.size;
}

async function fetchDocumentFromServer(id: string): Promise<StoredDocumentRecord | null> {
  if (!hasActiveServerSession()) return null;
  const existingPromise = inFlightDocFetches.get(id);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<StoredDocumentRecord | null> => {
    try {
      const res = await apiRequest<{ ok?: boolean; document?: ExportedVaultDocument }>(
        '',
        `/api/documents/${encodeURIComponent(id)}`,
        { method: 'GET', timeoutMs: 20_000 }
      );
      const doc = res.data?.document;
      if (!res.ok || !doc || typeof doc.dataBase64 !== 'string') return null;
      const record: StoredDocumentRecord = {
        id: doc.id,
        fileName: doc.fileName || 'document',
        mimeType: doc.mimeType || 'application/octet-stream',
        encoding: doc.encoding === 'gzip' ? 'gzip' : 'raw',
        data: base64ToArrayBuffer(doc.dataBase64),
        originalSizeBytes: Number(doc.originalSizeBytes) || 0,
        storedSizeBytes: Number(doc.storedSizeBytes) || 0,
        savedAt: doc.savedAt || new Date().toISOString(),
      };
      await putRecordInVault(record).catch(() => false);
      return record;
    } catch (err) {
      logWarn('DocumentVault', `Failed to fetch document ${id} from server`, err);
      return null;
    } finally {
      inFlightDocFetches.delete(id);
    }
  })();

  inFlightDocFetches.set(id, task);
  return task;
}

function cacheResolvedUrl(ref: string, url: string) {
  if (resolvedUrlCache.has(ref)) {
    resolvedUrlCache.delete(ref);
  }
  resolvedUrlCache.set(ref, url);
  while (resolvedUrlCache.size > MAX_CACHED_OBJECT_URLS) {
    const oldestKey = resolvedUrlCache.keys().next().value;
    if (!oldestKey) break;
    const oldestUrl = resolvedUrlCache.get(oldestKey);
    resolvedUrlCache.delete(oldestKey);
    if (oldestUrl && oldestUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(oldestUrl);
      } catch {
        // Ignore revoke error
      }
    }
  }
}

export function revokeCachedDocumentUrl(ref?: string | null) {
  if (!ref) return;
  const cached = resolvedUrlCache.get(ref);
  if (cached) {
    resolvedUrlCache.delete(ref);
    if (cached.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(cached);
      } catch {
        // Ignore
      }
    }
  }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function isVaultDocRef(ref?: string | null): boolean {
  return Boolean(ref && ref.startsWith(IDB_DOC_PREFIX));
}

export function getDocMimeFromRef(ref?: string | null, fileName?: string): string {
  if (ref) {
    if (ref.startsWith(IDB_DOC_PREFIX)) {
      const qIdx = ref.indexOf('?mime=');
      if (qIdx !== -1) {
        return decodeURIComponent(ref.slice(qIdx + 6));
      }
    } else if (ref.startsWith('data:')) {
      const m = ref.match(/^data:([^;]+);/);
      if (m) return m[1];
    }
  }
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

export function isImageDocRef(ref?: string | null, fileName?: string): boolean {
  return getDocMimeFromRef(ref, fileName).startsWith('image/');
}

export function isPdfDocRef(ref?: string | null, fileName?: string): boolean {
  return (
    getDocMimeFromRef(ref, fileName) === 'application/pdf' ||
    Boolean(fileName?.toLowerCase().endsWith('.pdf'))
  );
}

function parseDocIdFromRef(ref: string): string | null {
  if (!ref.startsWith(IDB_DOC_PREFIX)) return null;
  const withoutPrefix = ref.slice(IDB_DOC_PREFIX.length);
  const qIdx = withoutPrefix.indexOf('?');
  return qIdx === -1 ? withoutPrefix : withoutPrefix.slice(0, qIdx);
}

function makeVaultRef(id: string, mimeType: string): string {
  return `${IDB_DOC_PREFIX}${id}?mime=${encodeURIComponent(mimeType)}`;
}

function openVaultDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  const attempt = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          if (dbPromise === attempt) dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        if (dbPromise === attempt) dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        if (dbPromise === attempt) dbPromise = null;
        resolve(null);
      };
    } catch {
      if (dbPromise === attempt) dbPromise = null;
      resolve(null);
    }
  });
  dbPromise = attempt;
  return attempt;
}

async function putRecordInVault(record: StoredDocumentRecord): Promise<boolean> {
  const db = await openVaultDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function getRecordFromVault(id: string): Promise<StoredDocumentRecord | null> {
  const db = await openVaultDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredDocumentRecord) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function gzipBuffer(input: ArrayBuffer): Promise<ArrayBuffer | null> {
  try {
    if (typeof CompressionStream === 'undefined') return null;
    const cs = new CompressionStream('gzip');
    const stream = new Blob([input]).stream().pipeThrough(cs);
    return await new Response(stream).arrayBuffer();
  } catch {
    return null;
  }
}

async function gunzipBuffer(input: ArrayBuffer): Promise<ArrayBuffer> {
  try {
    if (typeof DecompressionStream === 'undefined') return input;
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([input]).stream().pipeThrough(ds);
    return await new Response(stream).arrayBuffer();
  } catch {
    return input;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Read failed'));
    reader.onerror = () => reject(new Error('Read failed'));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const meta = dataUrl.slice(0, commaIdx);
    const base64 = dataUrl.slice(commaIdx + 1);
    const mimeMatch = meta.match(/^data:([^;]+);base64/i);
    const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Image decode failed'));
    };
    img.src = url;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Compresses images cleanly while keeping text sharp and readable for NIDA cards,
 * receipts, vehicle cards, and contracts. Never fails: falls back to original blob.
 */
async function compressImageBlob(
  sourceBlob: Blob,
  maxDimension: number,
  targetMaxBytes: number
): Promise<Blob> {
  try {
    const img = await loadImageElement(sourceBlob);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) return sourceBlob;

    const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return sourceBlob;

    // White background prevents transparent PNGs from turning black in JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, dstW, dstH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, dstW, dstH);

    // Prefer WebP when supported and smaller; compare against JPEG
    const tryEncode = async (quality: number): Promise<Blob | null> => {
      const [webp, jpeg] = await Promise.all([
        canvasToBlob(canvas, 'image/webp', quality),
        canvasToBlob(canvas, 'image/jpeg', quality),
      ]);
      const candidates = [webp, jpeg].filter(
        (b): b is Blob => Boolean(b && b.size > 0 && b.type.startsWith('image/'))
      );
      if (candidates.length === 0) return null;
      candidates.sort((a, b) => a.size - b.size);
      return candidates[0];
    };

    let best = await tryEncode(0.86);
    if (best && best.size > targetMaxBytes) {
      const secondPass = await tryEncode(0.78);
      if (secondPass && secondPass.size < best.size) {
        best = secondPass;
      }
    }

    // Never inflate a file that was already tiny
    if (best && best.size < sourceBlob.size) {
      return best;
    }
    return sourceBlob;
  } catch (err) {
    logWarn('DocumentStorage', 'Image compression skipped; keeping original blob', err);
    return sourceBlob;
  }
}

/**
 * Automatically validates, compresses, and stores uploaded documents (image or PDF)
 * in IndexedDB Document Vault so localStorage never overflows and data is never lost.
 */
export async function compressAndStoreDocument(
  file: File | Blob,
  options?: {
    fileName?: string;
    maxDimension?: number;
    targetMaxBytes?: number;
  }
): Promise<CompressedDocumentResult> {
  if (file instanceof File) {
    const check = validateDocumentFile(file);
    if (!check.ok) {
      throw new Error(check.reason || 'Invalid document file.');
    }
  }
  const fileName =
    options?.fileName || (file instanceof File ? file.name : 'document');
  const originalBytes = file.size;
  const maxDim = options?.maxDimension ?? 1800;
  const targetMax = options?.targetMaxBytes ?? 500 * 1024;
  const detectedMime = file.type || getDocMimeFromRef(undefined, fileName);

  // 1. Optimize Images (high-clarity document compression) OR keep PDF/docs 100% lossless
  let workingBlob: Blob = file;
  let finalMime = detectedMime;

  if (detectedMime.startsWith('image/') && !detectedMime.includes('svg')) {
    workingBlob = await compressImageBlob(file, maxDim, targetMax);
    finalMime = workingBlob.type || detectedMime;
  }

  // 2. Read raw binary buffer & apply lossless GZIP compression for non-images (PDFs, docs)
  const rawBuffer = await workingBlob.arrayBuffer();
  let storedBuffer = rawBuffer;
  let encoding: 'raw' | 'gzip' = 'raw';

  if (!finalMime.startsWith('image/')) {
    const gz = await gzipBuffer(rawBuffer);
    if (gz && gz.byteLength < rawBuffer.byteLength * 0.98) {
      storedBuffer = gz;
      encoding = 'gzip';
    }
  }

  const storedBytes = storedBuffer.byteLength;
  const savedPercent =
    originalBytes > 0
      ? Math.max(0, Math.round(((originalBytes - storedBytes) / originalBytes) * 100))
      : 0;

  // 3. Persist binary in IndexedDB Vault (hundreds of MB capacity, zero localStorage quota risk)
  const docId = createId('doc');
  const record: StoredDocumentRecord = {
    id: docId,
    fileName,
    mimeType: finalMime,
    encoding,
    data: storedBuffer,
    originalSizeBytes: originalBytes,
    storedSizeBytes: storedBytes,
    savedAt: new Date().toISOString(),
  };

  const savedToIdb = await putRecordInVault(record);
  const uploadedToServer = await uploadDocumentRecordToServer(record);
  let ref: string;

  if (savedToIdb || uploadedToServer) {
    ref = makeVaultRef(docId, finalMime);
    // Warm the in-memory object URL cache immediately for instant preview!
    const liveUrl = URL.createObjectURL(new Blob([rawBuffer], { type: finalMime }));
    cacheResolvedUrl(ref, liveUrl);
  } else {
    // Graceful fallback if IndexedDB is blocked in strict private mode & offline
    ref = await blobToDataUrl(workingBlob);
  }

  const compressionLabel = uploadedToServer ? 'Archived' : 'Ready';

  return {
    ref,
    fileName,
    mimeType: finalMime,
    originalBytes,
    storedBytes,
    savedPercent,
    compressionLabel,
    storedInVault: savedToIdb || uploadedToServer,
  };
}

/**
 * Resolves any stored reference (`idb-doc://...` or legacy `data:...`) into a browser-ready
 * Blob URL for crisp viewing (`<img>` / `<iframe>`) or downloading — automatically decompressing GZIP.
 */
export async function resolveDocumentBlob(ref?: string | null): Promise<Blob | null> {
  if (!ref) return null;
  if (ref.startsWith('data:')) {
    return dataUrlToBlob(ref);
  }
  if (!ref.startsWith(IDB_DOC_PREFIX)) return null;

  const id = parseDocIdFromRef(ref);
  if (!id) return null;
  let rec = await getRecordFromVault(id);
  if (!rec) {
    rec = await fetchDocumentFromServer(id);
  }
  if (!rec) return null;

  const bytes = rec.encoding === 'gzip' ? await gunzipBuffer(rec.data) : rec.data;
  return new Blob([bytes], { type: rec.mimeType || 'application/octet-stream' });
}

export async function resolveDocumentUrl(ref?: string | null): Promise<string | null> {
  if (!ref) return null;
  const cached = resolvedUrlCache.get(ref);
  if (cached) return cached;

  if (ref.startsWith('data:image/')) {
    cacheResolvedUrl(ref, ref);
    return ref;
  }

  const blob = await resolveDocumentBlob(ref);
  if (!blob) return null;

  const objectUrl = URL.createObjectURL(blob);
  cacheResolvedUrl(ref, objectUrl);
  return objectUrl;
}

export async function downloadStoredDocument(
  ref: string | undefined,
  fileName: string
): Promise<boolean> {
  try {
    const url = await resolveDocumentUrl(ref);
    if (!url) return false;
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName || 'document';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    return false;
  }
}

/**
 * Migrates an existing inline `data:...` string into the compressed IndexedDB Document Vault
 * without losing any bytes. Returns the compact `idb-doc://...` pointer (or original if skipped).
 */
export async function migrateDataUrlToVault(
  dataUrl: string,
  fileName: string,
  options?: { maxDimension?: number; targetMaxBytes?: number }
): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:')) return dataUrl;
  try {
    const blob = dataUrlToBlob(dataUrl);
    if (!blob) return dataUrl;
    const result = await compressAndStoreDocument(blob, {
      fileName,
      maxDimension: options?.maxDimension,
      targetMaxBytes: options?.targetMaxBytes,
    });
    return result.storedInVault ? result.ref : dataUrl;
  } catch {
    return dataUrl;
  }
}

/**
 * React hook that resolves `idb-doc://...` or `data:...` references cleanly for `<img>` / `<iframe>`.
 */
export function useResolvedDocumentUrl(ref?: string | null): string | null {
  const [resolved, setResolved] = useState<string | null>(() => {
    if (!ref) return null;
    if (resolvedUrlCache.has(ref)) return resolvedUrlCache.get(ref) || null;
    if (ref.startsWith('data:image/') || ref.startsWith('http') || ref.startsWith('blob:')) {
      return ref;
    }
    return null;
  });

  useEffect(() => {
    let cancelled = false;
    if (!ref) {
      return () => {
        cancelled = true;
      };
    }
    resolveDocumentUrl(ref).then((url) => {
      if (!cancelled) {
        setResolved(url);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ref]);

  if (!ref) return null;
  if (resolvedUrlCache.has(ref)) return resolvedUrlCache.get(ref) || null;
  if (ref.startsWith('data:image/') || ref.startsWith('http') || ref.startsWith('blob:')) {
    return ref;
  }
  return resolved;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function collectVaultDocIdsFromObject(value: unknown, ids = new Set<string>()): Set<string> {
  if (!value) return ids;
  if (typeof value === 'string') {
    if (value.startsWith(IDB_DOC_PREFIX)) {
      const id = parseDocIdFromRef(value);
      if (id) ids.add(id);
    }
    return ids;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectVaultDocIdsFromObject(item, ids);
    }
    return ids;
  }
  if (typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectVaultDocIdsFromObject(v, ids);
    }
  }
  return ids;
}

async function getAllVaultRecords(): Promise<StoredDocumentRecord[]> {
  const db = await openVaultDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredDocumentRecord[]) || []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function deleteRecordFromVault(refOrId?: string | null): Promise<boolean> {
  if (!refOrId) return false;
  const id = refOrId.startsWith(IDB_DOC_PREFIX) ? parseDocIdFromRef(refOrId) : refOrId;
  if (!id) return false;
  revokeCachedDocumentUrl(refOrId);
  const db = await openVaultDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function clearVaultDatabase(): Promise<void> {
  for (const url of resolvedUrlCache.values()) {
    if (url.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore
      }
    }
  }
  resolvedUrlCache.clear();
  const db = await openVaultDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function exportAllVaultDocuments(
  filterDocIds?: Set<string>
): Promise<Record<string, ExportedVaultDocument>> {
  const records = await getAllVaultRecords();
  const out: Record<string, ExportedVaultDocument> = {};
  for (const rec of records) {
    if (filterDocIds && filterDocIds.size > 0 && !filterDocIds.has(rec.id)) {
      continue;
    }
    try {
      out[rec.id] = {
        id: rec.id,
        fileName: rec.fileName,
        mimeType: rec.mimeType,
        encoding: rec.encoding,
        dataBase64: arrayBufferToBase64(rec.data),
        originalSizeBytes: rec.originalSizeBytes,
        storedSizeBytes: rec.storedSizeBytes,
        savedAt: rec.savedAt,
      };
    } catch {
      // Skip malformed binary entry
    }
  }
  return out;
}

export async function importVaultDocuments(
  vaultDocs?: Record<string, ExportedVaultDocument> | null
): Promise<number> {
  if (!vaultDocs || typeof vaultDocs !== 'object') return 0;
  let imported = 0;
  for (const doc of Object.values(vaultDocs)) {
    if (!doc || typeof doc.id !== 'string' || typeof doc.dataBase64 !== 'string') continue;
    try {
      const record: StoredDocumentRecord = {
        id: doc.id,
        fileName: doc.fileName || 'document',
        mimeType: doc.mimeType || 'application/octet-stream',
        encoding: doc.encoding === 'gzip' ? 'gzip' : 'raw',
        data: base64ToArrayBuffer(doc.dataBase64),
        originalSizeBytes: Number(doc.originalSizeBytes) || 0,
        storedSizeBytes: Number(doc.storedSizeBytes) || 0,
        savedAt: doc.savedAt || new Date().toISOString(),
      };
      const ok = await putRecordInVault(record);
      if (ok) imported += 1;
    } catch {
      // Skip malformed entry
    }
  }
  return imported;
}

export async function pruneOrphanVaultDocuments(referencedIds: Set<string>): Promise<number> {
  const records = await getAllVaultRecords();
  let removed = 0;
  for (const rec of records) {
    if (!referencedIds.has(rec.id)) {
      const ok = await deleteRecordFromVault(rec.id);
      if (ok) removed += 1;
    }
  }
  return removed;
}

export async function getStorageTelemetry(storageKey = 'bingwa_prod_hub_v2'): Promise<StorageTelemetry> {
  let localStorageBytes = 0;
  try {
    const raw = localStorage.getItem(storageKey) || '';
    localStorageBytes = new Blob([raw]).size;
  } catch {
    localStorageBytes = 0;
  }
  const records = await getAllVaultRecords();
  const vaultStoredBytes = records.reduce((sum, r) => sum + (r.storedSizeBytes || 0), 0);
  const localStorageLimitApproxBytes = 5 * 1024 * 1024; // ~5 MB standard browser localStorage budget
  const localStoragePct = Math.min(
    100,
    Math.round((localStorageBytes / localStorageLimitApproxBytes) * 100)
  );
  return {
    localStorageBytes,
    localStorageLimitApproxBytes,
    localStoragePct,
    vaultDocCount: records.length,
    vaultStoredBytes,
  };
}
