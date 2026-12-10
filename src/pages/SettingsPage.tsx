import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  CloudDownload,
  CloudUpload,
  Database,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  RotateCcw,
  Shield,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AdminSecurityPanel } from '../components/AdminSecurityPanel';
import { StatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import { PERMISSION_LABELS } from '../config/systemDefaults';
import type { PermissionKey } from '../types/app';
import {
  formatFileSize,
  getStorageTelemetry,
  type StorageTelemetry,
} from '../utils/documentStorage';

const ALL_PERMISSION_KEYS = Object.keys(PERMISSION_LABELS) as PermissionKey[];

export function SettingsPage() {
  const {
    roles,
    recycleBin,
    addRoleDefinition,
    toggleRolePermission,
    exportBackupJsonAsync,
    restoreBackupJsonAsync,
    cleanUnusedVaultDocuments,
    restoreFromRecycleBin,
    permanentlyDeleteFromRecycleBin,
    syncWithBackendServer,
    pullFromBackendServer,
    factoryResetWorkspace,
  } = useApp();
  const { notify } = useNotifications();

  // Add role form
  const [showAddRoleForm, setShowAddRoleForm] = useState(false);
  const [roleName, setRoleName] = useState('');
  const [roleDept, setRoleDept] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [rolePerms, setRolePerms] = useState<PermissionKey[]>([
    'view_dashboard',
    'manage_expenses',
  ]);
  const [confirmPermId, setConfirmPermId] = useState<string | null>(null);
  const [serverUrl, setServerUrl] = useState(() =>
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : ''
  );
  const [apiToken, setApiToken] = useState('');
  const [showApiToken, setShowApiToken] = useState(false);
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [syncing, setSyncing] = useState<'push' | 'pull' | null>(null);
  const [syncStatusMsg, setSyncStatusMsg] = useState<string | null>(null);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [cleaningVault, setCleaningVault] = useState(false);
  const [telemetry, setTelemetry] = useState<StorageTelemetry | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const refreshTelemetry = useCallback(async () => {
    const t = await getStorageTelemetry();
    setTelemetry(t);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getStorageTelemetry().then((t) => {
      if (!cancelled) setTelemetry(t);
    });
    return () => {
      cancelled = true;
    };
  }, [recycleBin.length]);

  const handleAddRole = (e: FormEvent) => {
    e.preventDefault();
    if (!roleName.trim() || !roleDept.trim()) {
      notify({
        title: 'Role Details Needed',
        message: 'Enter both role title and department name.',
        tone: 'warning',
      });
      return;
    }
    addRoleDefinition({
      name: roleName,
      department: roleDept,
      description: roleDesc,
      permissions: rolePerms,
    });
    setRoleName('');
    setRoleDept('');
    setRoleDesc('');
    setShowAddRoleForm(false);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-[#0F172A]">
            Role Permissions, Backup &amp; System Settings
          </h1>
          <p className="text-xs text-[#475569] mt-0.5">
            Manage department roles, data backups, recycle bin, and server sync.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setResetConfirmText('');
            setResetModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#FECACA] hover:bg-[#FEF2F2] text-xs font-semibold text-[#991B1B] cursor-pointer shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Workspace
        </button>
      </div>

      {/* SECTION: ROLES & DYNAMIC DEPARTMENTS */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#16A34A]" />
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Department Roles &amp; Access Matrix
              </h2>
            </div>
            <p className="text-xs text-[#64748B] mt-0.5">
              Customize exactly what Sales, Secretary, IT, or any new department can see or do.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddRoleForm((v) => !v)}
            className="px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer shrink-0"
          >
            {showAddRoleForm ? 'Cancel' : '+ Add New Role'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {roles.map((role) => (
            <div
              key={role.id}
              className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-[#0F172A]">{role.name}</p>
                  <p className="text-[11px] text-[#64748B]">
                    Department: {role.department}
                  </p>
                </div>
                <StatusBadge variant={role.id === 'role-boss' ? 'green' : 'neutral'}>
                  {role.permissions.length} Rules
                </StatusBadge>
              </div>
              <p className="text-xs text-[#475569]">{role.description}</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t border-[#E2E8F0]">
                {ALL_PERMISSION_KEYS.map((perm) => {
                  const enabled = role.permissions.includes(perm);
                  const isProtectedItPerm =
                    role.id === 'role-it' &&
                    (perm === 'manage_office_settings' || perm === 'manage_it_assets');
                  const locked = role.id === 'role-boss' || isProtectedItPerm;
                  return (
                    <button
                      key={perm}
                      type="button"
                      disabled={locked}
                      title={
                        isProtectedItPerm
                          ? 'Protected core IT permission (cannot be disabled)'
                          : undefined
                      }
                      onClick={() => toggleRolePermission(role.id, perm)}
                      className={`text-left px-2.5 py-1.5 rounded-lg text-[11px] font-medium border flex items-center gap-1.5 ${
                        enabled
                          ? 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]'
                          : 'bg-white text-[#64748B] border-[#E2E8F0]'
                      } ${locked ? 'cursor-default opacity-90' : 'cursor-pointer'}`}
                    >
                      {enabled ? (
                        <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Square className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">{PERMISSION_LABELS[perm].label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Create New Department Role */}
        {showAddRoleForm && (
        <div className="pt-4 border-t border-[#E2E8F0]">
          <h3 className="text-xs font-semibold text-[#0F172A] mb-3">
            Add New Department / Role (e.g. Accountant, Yard Mechanic)
          </h3>
          <form
            onSubmit={handleAddRole}
            className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-3">
              <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                Role Title
              </label>
              <input
                type="text"
                value={roleName}
                onChange={(e) => setRoleName(e.target.value)}
                placeholder="e.g. Yard Accountant"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                Department
              </label>
              <input
                type="text"
                value={roleDept}
                onChange={(e) => setRoleDept(e.target.value)}
                placeholder="e.g. Accounts"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
              />
            </div>
            <div className="md:col-span-4">
              <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                Short Description
              </label>
              <input
                type="text"
                value={roleDesc}
                onChange={(e) => setRoleDesc(e.target.value)}
                placeholder="Manages bank reconciliations & installments"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
              />
            </div>
            <div className="md:col-span-2">
              <button
                type="submit"
                className="w-full py-2 px-3 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
              >
                + Add Role
              </button>
            </div>
          </form>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {ALL_PERMISSION_KEYS.map((perm) => {
              const checked = rolePerms.includes(perm);
              return (
                <button
                  key={perm}
                  type="button"
                  onClick={() =>
                    setRolePerms((prev) =>
                      prev.includes(perm)
                        ? prev.filter((p) => p !== perm)
                        : [...prev, perm]
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border cursor-pointer ${
                    checked
                      ? 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]'
                      : 'bg-white text-[#64748B] border-[#E2E8F0]'
                  }`}
                >
                  {checked ? '✓ ' : '+ '}
                  {PERMISSION_LABELS[perm].label}
                </button>
              );
            })}
          </div>
        </div>
        )}
      </div>

      {/* Storage Health + Data Backup & Recovery (Includes Vaulted Documents & Photos) */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Full Backup &amp; Document Vault Recovery
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Downloads all company records together with every archived NIDA, TRA Reg Card, Contract, Receipt, and Vehicle Photo.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={exportingBackup}
              onClick={async () => {
                setExportingBackup(true);
                try {
                  const json = await exportBackupJsonAsync();
                  const blob = new Blob([json], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `bingwa-full-backup-${new Date().toISOString().slice(0, 10)}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                  notify({
                    title: 'Full Backup Downloaded',
                    message: 'All company records and archived documents saved to your device.',
                    tone: 'success',
                  });
                } finally {
                  setExportingBackup(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-60 text-[#052E16] text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {exportingBackup ? 'Packing Documents...' : 'Download Full Backup (.json)'}
            </button>
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#334155] text-xs font-semibold cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {restoringBackup ? 'Restoring...' : 'Restore Backup'}
              <input
                type="file"
                accept="application/json,.json"
                disabled={restoringBackup}
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setRestoringBackup(true);
                  const reader = new FileReader();
                  reader.onload = async () => {
                    try {
                      const res = await restoreBackupJsonAsync(String(reader.result || ''));
                      if (!res.ok) {
                        notify({
                          title: 'Restore Failed',
                          message: res.message,
                          tone: 'warning',
                        });
                      } else {
                        await refreshTelemetry();
                      }
                    } finally {
                      setRestoringBackup(false);
                    }
                  };
                  reader.onerror = () => setRestoringBackup(false);
                  reader.readAsText(file);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {telemetry && (
          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 min-w-0">
              <HardDrive className="w-4 h-4 text-[#16A34A] mt-0.5 shrink-0" />
              <div className="space-y-1">
                <p className="font-semibold text-[#0F172A]">
                  Storage Health: Records {formatFileSize(telemetry.localStorageBytes)} ({telemetry.localStoragePct}% of browser quota) • Document Vault: {telemetry.vaultDocCount} file(s) ({formatFileSize(telemetry.vaultStoredBytes)})
                </p>
                <div className="w-56 max-w-full h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      telemetry.localStoragePct >= 80
                        ? 'bg-[#EF4444]'
                        : telemetry.localStoragePct >= 60
                        ? 'bg-[#F59E0B]'
                        : 'bg-[#22C55E]'
                    }`}
                    style={{ width: `${Math.max(3, telemetry.localStoragePct)}%` }}
                  />
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={cleaningVault}
              onClick={async () => {
                setCleaningVault(true);
                await cleanUnusedVaultDocuments();
                await refreshTelemetry();
                setCleaningVault(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F0FDF4] text-[#334155] text-[11px] font-semibold cursor-pointer shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#16A34A]" />
              {cleaningVault ? 'Cleaning...' : 'Clean Unused Vault Files'}
            </button>
          </div>
        )}
      </div>

      {/* Recycle Bin — Soft-Deleted Records (SRS Section 13) */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-[#16A34A]" />
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Recycle Bin ({recycleBin.length})
              </h2>
              <p className="text-xs text-[#64748B]">
                Soft-deleted records keep full audit history (who deleted, date/time, reason) and can be restored anytime.
              </p>
            </div>
          </div>
        </div>

        {recycleBin.length === 0 ? (
          <p className="text-xs text-[#64748B] py-5 text-center bg-[#F8FAFC] rounded-xl border border-[#E2E8F0]">
            Recycle Bin is empty. Deleted records will appear here safely before permanent removal.
          </p>
        ) : (
          <div className="space-y-2">
            {recycleBin.map((item) => (
              <div
                key={item.id}
                className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge variant="amber">{item.recordType}</StatusBadge>
                    <p className="text-xs font-semibold text-[#0F172A]">
                      {item.label}
                    </p>
                  </div>
                  <p className="text-[11px] text-[#475569] mt-0.5">
                    {item.details}
                  </p>
                  <p className="text-[11px] text-[#64748B] mt-0.5">
                    Deleted by <strong>{item.deletedByName}</strong> at {item.deletedAt} • Reason: {item.reason}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => restoreFromRecycleBin(item.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#DCFCE7] hover:bg-[#BBF7D0] text-[#14532D] text-xs font-semibold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore
                  </button>
                  {confirmPermId === item.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          permanentlyDeleteFromRecycleBin(item.id);
                          setConfirmPermId(null);
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-[#991B1B] text-white text-[11px] font-semibold cursor-pointer"
                      >
                        Confirm Erase
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmPermId(null)}
                        className="px-2.5 py-1.5 rounded-xl bg-white border border-[#E2E8F0] text-[11px] text-[#475569] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmPermId(item.id)}
                      className="px-3 py-1.5 rounded-xl bg-white border border-[#FECACA] hover:bg-[#FEE2E2] text-[#991B1B] text-xs font-semibold cursor-pointer"
                    >
                      Delete Forever
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Director & IT Access Unlock, Encrypted Backups & Audit Console */}
      <AdminSecurityPanel />

      {/* Backend Database & Multi-Device Server Sync (Push + Pull with Vaulted Documents) */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-[#16A34A]" />
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Backend Server &amp; Multi-Device Sync
            </h2>
            <p className="text-xs text-[#64748B]">
              Push or pull company records &amp; archived documents with the office Node server (<code className="text-[#0F172A]">server/index.mjs</code>).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <input
            type="url"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="http://localhost:4000"
            className="sm:col-span-5 px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
          />
          <div className="relative sm:col-span-3">
            <input
              type={showApiToken ? 'text' : 'password'}
              value={apiToken}
              onChange={(e) => setApiToken(e.target.value)}
              placeholder="Server API Token (optional)"
              className="w-full pl-3 pr-9 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowApiToken((prev) => !prev)}
              aria-label={showApiToken ? 'Hide API token' : 'Show API token'}
              title={showApiToken ? 'Hide API token' : 'Show API token'}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
            >
              {showApiToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
          <button
            type="button"
            disabled={syncing !== null}
            onClick={async () => {
              setSyncing('push');
              setSyncStatusMsg(null);
              const res = await syncWithBackendServer(serverUrl, apiToken);
              setSyncStatusMsg(res.message);
              setSyncing(null);
            }}
            className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-60 text-[#052E16] text-xs font-semibold cursor-pointer"
          >
            <CloudUpload className="w-3.5 h-3.5" />
            {syncing === 'push' ? 'Pushing...' : 'Push Sync'}
          </button>
          <button
            type="button"
            disabled={syncing !== null}
            onClick={async () => {
              setSyncing('pull');
              setSyncStatusMsg(null);
              const res = await pullFromBackendServer(serverUrl, apiToken);
              setSyncStatusMsg(res.message);
              if (res.ok) await refreshTelemetry();
              setSyncing(null);
            }}
            className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] disabled:opacity-60 text-[#0F172A] text-xs font-semibold cursor-pointer"
          >
            <CloudDownload className="w-3.5 h-3.5 text-[#16A34A]" />
            {syncing === 'pull' ? 'Pulling...' : 'Pull Latest'}
          </button>
        </div>

        {syncStatusMsg && (
          <p className="text-xs font-medium text-[#475569]">{syncStatusMsg}</p>
        )}
      </div>

      {/* Confirmed Reset Modal (Prevents Accidental Wipe) */}
      {resetModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#FECACA] rounded-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#FEE2E2] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4 text-[#991B1B]" />
                </div>
                <div>
                    <h3 className="text-sm font-bold text-[#991B1B]">
                      Confirm Factory Reset
                    </h3>
                    <p className="text-xs text-[#475569] mt-0.5">
                      This permanently erases all local records, accounts, and archived documents on this browser and returns to First-Run Setup. Download a Full Backup first!
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setResetModalOpen(false);
                    setResetPassword('');
                    setResetError(null);
                  }}
                  className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {resetError && (
                <p className="text-xs font-medium text-[#991B1B] bg-[#FEE2E2] border border-[#FECACA] rounded-xl px-3 py-2">
                  {resetError}
                </p>
              )}
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Type <strong>RESET</strong> below to confirm
                  </label>
                  <input
                    type="text"
                    value={resetConfirmText}
                    onChange={(e) => setResetConfirmText(e.target.value)}
                    placeholder="Type RESET"
                    className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-semibold uppercase focus:border-[#EF4444] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Confirm Your Password *
                  </label>
                  <div className="relative">
                    <input
                      type={showResetPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={resetPassword}
                      onChange={(e) => setResetPassword(e.target.value)}
                      placeholder="Enter your current account password"
                      className="w-full pl-3 pr-10 py-2 rounded-xl border border-[#CBD5E1] text-xs focus:border-[#EF4444] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetPassword((prev) => !prev)}
                      aria-label={showResetPassword ? 'Hide password' : 'Show password'}
                      title={showResetPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                    >
                      {showResetPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setResetModalOpen(false);
                    setResetPassword('');
                    setResetError(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    resetting ||
                    resetConfirmText.trim().toUpperCase() !== 'RESET' ||
                    !resetPassword.trim()
                  }
                  onClick={async () => {
                    setResetError(null);
                    setResetting(true);
                    const res = await factoryResetWorkspace(resetPassword);
                    setResetting(false);
                    if (!res.ok) {
                      setResetError(res.message);
                      return;
                    }
                    setResetModalOpen(false);
                    setResetConfirmText('');
                    setResetPassword('');
                  }}
                  className="px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                >
                  {resetting ? 'Resetting...' : 'Erase Local Workspace'}
                </button>
              </div>
          </div>
        </div>
      )}
    </div>
  );
}
