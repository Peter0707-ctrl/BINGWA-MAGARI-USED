import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Cloud,
  Download,
  Eye,
  FileCheck2,
  FileImage,
  FileText,
  FolderArchive,
  RefreshCw,
  Search,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import { apiRequest } from '../utils/apiClient';
import {
  downloadStoredDocument,
  formatFileSize,
  IDB_DOC_PREFIX,
  isImageDocRef,
  isPdfDocRef,
  resolveDocumentUrl,
} from '../utils/documentStorage';

interface VaultDocumentItem {
  id: string;
  fileName: string;
  mimeType: string;
  encoding: 'raw' | 'gzip';
  originalSizeBytes: number;
  storedSizeBytes: number;
  savedPercent: number;
  sha256Hex: string;
  uploadedByStaffId: string;
  uploadedByName: string;
  uploadedByRole: string;
  category: string;
  linkedRecord: string;
  nidaNumber: string;
  savedAt: string;
}

interface DocumentIndexResponse {
  ok: boolean;
  totalArchived: number;
  filteredCount: number;
  offsiteR2Enabled: boolean;
  uploaders: Array<{ id: string; name: string }>;
  documents: VaultDocumentItem[];
}

function makeDocRef(doc: VaultDocumentItem): string {
  return `${IDB_DOC_PREFIX}${doc.id}?mime=${encodeURIComponent(doc.mimeType || 'application/octet-stream')}`;
}

export function DocumentVaultPage() {
  const { currentRole, serverConnected, hasPermission } = useApp();
  const { notify } = useNotifications();

  const [docs, setDocs] = useState<VaultDocumentItem[]>([]);
  const [uploaders, setUploaders] = useState<Array<{ id: string; name: string }>>([]);
  const [offsiteR2Enabled, setOffsiteR2Enabled] = useState(false);
  const [totalArchived, setTotalArchived] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [uploaderFilter, setUploaderFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Preview modal
  const [previewDoc, setPreviewDoc] = useState<VaultDocumentItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const canAccess =
    currentRole?.id === 'role-boss' ||
    currentRole?.id === 'role-it' ||
    hasPermission('manage_it_assets');

  const fetchDocuments = useCallback(async () => {
    if (!canAccess || !serverConnected) return;
    setLoading(true);
    setErrorMsg(null);
    const res = await apiRequest<DocumentIndexResponse>('', '/api/documents', {
      method: 'GET',
      timeoutMs: 15_000,
    });
    setLoading(false);
    if (res.ok && res.data?.ok) {
      setDocs(Array.isArray(res.data.documents) ? res.data.documents : []);
      setUploaders(Array.isArray(res.data.uploaders) ? res.data.uploaders : []);
      setTotalArchived(Number(res.data.totalArchived) || 0);
      setOffsiteR2Enabled(Boolean(res.data.offsiteR2Enabled));
    } else if (res.status !== 0) {
      setErrorMsg(res.error || 'Could not load Document Vault.');
    } else {
      setErrorMsg('Weak or offline network — reconnect and click Refresh to load archived documents.');
    }
  }, [canAccess, serverConnected]);

  useEffect(() => {
    if (!canAccess || !serverConnected) return;
    let cancelled = false;
    void apiRequest<DocumentIndexResponse>('', '/api/documents', {
      method: 'GET',
      timeoutMs: 15_000,
    }).then((res) => {
      if (cancelled) return;
      if (res.ok && res.data?.ok) {
        setDocs(Array.isArray(res.data.documents) ? res.data.documents : []);
        setUploaders(Array.isArray(res.data.uploaders) ? res.data.uploaders : []);
        setTotalArchived(Number(res.data.totalArchived) || 0);
        setOffsiteR2Enabled(Boolean(res.data.offsiteR2Enabled));
      } else if (res.status !== 0) {
        setErrorMsg(res.error || 'Could not load Document Vault.');
      } else {
        setErrorMsg('Weak or offline network — reconnect and click Refresh to load archived documents.');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [canAccess, serverConnected]);

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return docs.filter((item) => {
      if (uploaderFilter && item.uploadedByStaffId !== uploaderFilter) return false;
      if (categoryFilter !== 'all') {
        const cat = item.category.toLowerCase();
        if (categoryFilter === 'nida' && !cat.includes('nida')) return false;
        if (categoryFilter === 'receipt' && !cat.includes('receipt')) return false;
        if (categoryFilter === 'contract' && !cat.includes('contract') && !cat.includes('agreement')) return false;
        if (categoryFilter === 'police' && !cat.includes('police') && !cat.includes('reg card')) return false;
        if (categoryFilter === 'photo' && !item.mimeType.startsWith('image/')) return false;
        if (categoryFilter === 'pdf' && item.mimeType !== 'application/pdf') return false;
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
  }, [docs, searchQuery, uploaderFilter, categoryFilter, dateFrom, dateTo]);

  const stats = useMemo(() => {
    let origTotal = 0;
    let storedTotal = 0;
    let pdfCount = 0;
    let imgCount = 0;
    for (const d of docs) {
      origTotal += Number(d.originalSizeBytes) || 0;
      storedTotal += Number(d.storedSizeBytes) || 0;
      if (d.mimeType === 'application/pdf') pdfCount += 1;
      else if (d.mimeType.startsWith('image/')) imgCount += 1;
    }
    const avgSaved =
      origTotal > 0 ? Math.max(0, Math.round(((origTotal - storedTotal) / origTotal) * 100)) : 0;
    return { origTotal, storedTotal, avgSaved, pdfCount, imgCount };
  }, [docs]);

  const handlePreview = async (doc: VaultDocumentItem) => {
    setPreviewDoc(doc);
    setPreviewUrl(null);
    setPreviewLoading(true);
    const url = await resolveDocumentUrl(makeDocRef(doc));
    setPreviewLoading(false);
    if (!url) {
      notify({
        title: 'Preview Unavailable',
        message: 'Could not retrieve document binary from the server archive.',
        tone: 'danger',
      });
      setPreviewDoc(null);
      return;
    }
    setPreviewUrl(url);
  };

  const handleDownload = async (doc: VaultDocumentItem) => {
    setDownloadingId(doc.id);
    const ok = await downloadStoredDocument(makeDocRef(doc), doc.fileName || `${doc.id}.bin`);
    setDownloadingId(null);
    if (!ok) {
      notify({
        title: 'Download Failed',
        message: 'Could not download this document right now. Check connection and try again.',
        tone: 'danger',
      });
    }
  };

  const clearFilters = () => {
    setSearchQuery('');
    setUploaderFilter('');
    setCategoryFilter('all');
    setDateFrom('');
    setDateTo('');
  };

  const hasActiveFilters = Boolean(
    searchQuery.trim() || uploaderFilter || categoryFilter !== 'all' || dateFrom || dateTo
  );

  if (!canAccess) {
    return (
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 text-center">
        <p className="text-sm font-semibold text-[#0F172A]">Restricted Access</p>
        <p className="text-xs text-[#64748B] mt-1">
          Only Director / Boss and IT Support can access the full Document Vault.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#DCFCE7] border border-[#BBF7D0] flex items-center justify-center shrink-0">
            <FolderArchive className="w-5 h-5 text-[#15803D]" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-[#0F172A]">
              Document &amp; Evidence Vault
            </h1>
            <p className="text-xs text-[#64748B] mt-0.5">
              Search and pull any uploaded NIDA copy, Police clearance, TRA registration card, payment receipt, or contract by name, date, or staff uploader.
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void fetchDocuments()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-60 text-[#052E16] text-xs font-bold cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Loading...' : 'Refresh Archive'}
        </button>
      </div>

      {/* Telemetry Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <p className="text-[11px] font-medium text-[#64748B]">Total Archived Files</p>
          <p className="text-2xl font-bold text-[#0F172A] tabular-nums mt-1">{totalArchived}</p>
          <p className="text-[11px] text-[#64748B] mt-0.5">
            {stats.imgCount} images • {stats.pdfCount} lossless PDFs
          </p>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <p className="text-[11px] font-medium text-[#64748B]">Smart Compression Savings</p>
          <p className="text-2xl font-bold text-[#15803D] tabular-nums mt-1">
            {stats.avgSaved}% saved
          </p>
          <p className="text-[11px] text-[#64748B] mt-0.5">
            {formatFileSize(stats.origTotal)} → {formatFileSize(stats.storedTotal)} stored
          </p>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <p className="text-[11px] font-medium text-[#64748B]">Evidence Integrity</p>
          <div className="flex items-center gap-1.5 mt-1">
            <ShieldCheck className="w-5 h-5 text-[#16A34A]" />
            <span className="text-sm font-bold text-[#0F172A]">SHA-256 Immutable</span>
          </div>
          <p className="text-[11px] text-[#64748B] mt-1">
            Files cannot be overwritten or silently deleted
          </p>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <p className="text-[11px] font-medium text-[#64748B]">Off-Site Cloud Mirror</p>
          <div className="flex items-center gap-1.5 mt-1">
            <Cloud className="w-5 h-5 text-[#16A34A]" />
            <span className="text-sm font-bold text-[#0F172A]">
              {offsiteR2Enabled ? 'Cloudflare R2 Active' : 'PostgreSQL Primary'}
            </span>
          </div>
          <p className="text-[11px] text-[#64748B] mt-1">
            {offsiteR2Enabled
              ? 'Mirrored instantly + 6h encrypted backups'
              : 'Stored in PostgreSQL ACID archive'}
          </p>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="lg:col-span-2 relative">
            <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search file name, client, vehicle, plate, NIDA, or staff..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
            />
          </div>

          <div className="relative">
            <User className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={uploaderFilter}
              onChange={(e) => setUploaderFilter(e.target.value)}
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#CBD5E1] text-xs bg-white focus:border-[#22C55E] focus:outline-none"
            >
              <option value="">All Uploaders (Staff)</option>
              {uploaders.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs bg-white focus:border-[#22C55E] focus:outline-none"
          >
            <option value="all">All Categories</option>
            <option value="nida">NIDA ID Copies</option>
            <option value="receipt">Payment &amp; Expense Receipts</option>
            <option value="contract">Contracts &amp; Agreements</option>
            <option value="police">Police Clearance &amp; Reg Cards</option>
            <option value="photo">Images / Photos</option>
            <option value="pdf">PDF Documents</option>
          </select>

          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Calendar className="w-3 h-3 text-[#94A3B8] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                title="From date"
                className="w-full pl-6 pr-1.5 py-2 rounded-xl border border-[#CBD5E1] text-[11px] focus:border-[#22C55E] focus:outline-none"
              />
            </div>
            <span className="text-[11px] text-[#94A3B8]">–</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              title="To date"
              className="flex-1 px-2 py-2 rounded-xl border border-[#CBD5E1] text-[11px] focus:border-[#22C55E] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
          <span>
            Showing <strong className="text-[#0F172A]">{filteredDocs.length}</strong> of{' '}
            <strong className="text-[#0F172A]">{totalArchived}</strong> archived documents
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="text-xs font-semibold text-[#15803D] hover:underline cursor-pointer"
            >
              Clear all filters
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-3 text-xs font-medium text-[#991B1B]">
          {errorMsg}
        </div>
      )}

      {/* Results List */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
        {loading && docs.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#64748B]">Loading archived documents...</div>
        ) : filteredDocs.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <FileCheck2 className="w-8 h-8 text-[#CBD5E1] mx-auto" />
            <p className="text-sm font-semibold text-[#0F172A]">No matching documents found</p>
            <p className="text-xs text-[#64748B]">
              {hasActiveFilters
                ? 'Try clearing your date, uploader, or search keyword filters.'
                : 'Uploaded NIDA copies, Police clearances, receipts, and contracts will appear here automatically.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#F1F5F9]">
            {filteredDocs.map((doc) => {
              const isPdf = doc.mimeType === 'application/pdf';
              const isImg = doc.mimeType.startsWith('image/');
              return (
                <div
                  key={doc.id}
                  className="p-4 hover:bg-[#F8FAFC] transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        isPdf
                          ? 'bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA]'
                          : isImg
                            ? 'bg-[#EFF6FF] text-[#2563EB] border border-[#BFDBFE]'
                            : 'bg-[#F1F5F9] text-[#475569] border border-[#E2E8F0]'
                      }`}
                    >
                      {isPdf ? (
                        <FileText className="w-5 h-5" />
                      ) : isImg ? (
                        <FileImage className="w-5 h-5" />
                      ) : (
                        <FileCheck2 className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs font-bold text-[#0F172A] break-all">
                          {doc.fileName}
                        </p>
                        <StatusBadge variant={isPdf ? 'amber' : 'green'}>
                          {doc.category}
                        </StatusBadge>
                        {doc.savedPercent > 0 && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]">
                            -{doc.savedPercent}% ({formatFileSize(doc.storedSizeBytes)})
                          </span>
                        )}
                      </div>

                      {doc.linkedRecord && (
                        <p className="text-xs text-[#334155] font-medium mt-0.5 truncate">
                          {doc.linkedRecord}
                          {doc.nidaNumber ? ` • NIDA: ${doc.nidaNumber}` : ''}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11px] text-[#64748B]">
                        <span>
                          Uploaded by <strong className="text-[#334155]">{doc.uploadedByName}</strong>
                        </span>
                        <span className="tabular-nums">
                          {doc.savedAt ? doc.savedAt.replace('T', ' ').slice(0, 19) : '—'}
                        </span>
                        <span className="tabular-nums">
                          Orig {formatFileSize(doc.originalSizeBytes)} → {formatFileSize(doc.storedSizeBytes)}
                        </span>
                        {doc.sha256Hex && (
                          <span className="font-mono text-[10px] text-[#94A3B8]">
                            SHA-256: {doc.sha256Hex.slice(0, 12)}…
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handlePreview(doc)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#15803D]" />
                      View
                    </button>
                    <button
                      type="button"
                      disabled={downloadingId === doc.id}
                      onClick={() => void handleDownload(doc)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#DCFCE7] hover:bg-[#BBF7D0] disabled:opacity-50 text-xs font-semibold text-[#14532D] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {downloadingId === doc.id ? 'Saving...' : 'Download'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Inline Preview Modal */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden border border-[#E2E8F0]">
            <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#0F172A] truncate">{previewDoc.fileName}</p>
                <p className="text-[11px] text-[#64748B] truncate">
                  {previewDoc.category} • Uploaded by {previewDoc.uploadedByName} •{' '}
                  {previewDoc.savedAt.replace('T', ' ').slice(0, 19)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDownload(previewDoc)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewDoc(null);
                    setPreviewUrl(null);
                  }}
                  aria-label="Close preview"
                  className="p-1.5 rounded-lg hover:bg-[#F1F5F9] text-[#475569] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-[#F8FAFC] p-4 flex items-center justify-center min-h-[360px]">
              {previewLoading ? (
                <div className="text-xs font-semibold text-[#64748B]">
                  Loading document from secure archive...
                </div>
              ) : previewUrl && isImageDocRef(makeDocRef(previewDoc), previewDoc.fileName) ? (
                <img
                  src={previewUrl}
                  alt={previewDoc.fileName}
                  className="max-w-full max-h-[72vh] object-contain rounded-lg border border-[#E2E8F0] bg-white"
                />
              ) : previewUrl && isPdfDocRef(makeDocRef(previewDoc), previewDoc.fileName) ? (
                <iframe
                  src={previewUrl}
                  title={previewDoc.fileName}
                  className="w-full h-[72vh] rounded-lg border border-[#E2E8F0] bg-white"
                />
              ) : (
                <div className="text-center space-y-2">
                  <p className="text-xs text-[#64748B]">
                    Inline preview not available for this file type. Click Download above to open it.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
