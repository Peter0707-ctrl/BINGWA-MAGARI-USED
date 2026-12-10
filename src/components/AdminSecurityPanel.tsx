import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudUpload,
  LockOpen,
  RefreshCw,
  Shield,
  ShieldAlert,
  Smartphone,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import { apiRequest } from '../utils/apiClient';
import { StatusBadge } from './StatusBadge';

interface ActiveLockoutEntry {
  key: string;
  type: 'ip' | 'device' | 'account' | 'ban' | 'other';
  target: string;
  remainingSeconds: number;
  attempts: number;
}

interface TwoFactorStaffEntry {
  id: string;
  fullName: string;
  roleId: string;
  email: string;
  totpEnabled: boolean;
}

interface SecurityAuditEntry {
  ts: string;
  event: string;
  ip?: string;
  userId?: string;
  identifier?: string;
  device?: string;
}

interface SecurityStatusResponse {
  ok: boolean;
  storageEngine: string;
  turnstileEnabled: boolean;
  encryptedBackupsEnabled: boolean;
  offsiteBackupConfigured: boolean;
  webhookAlertsConfigured: boolean;
  activeLockouts: ActiveLockoutEntry[];
  twoFactorStaff: TwoFactorStaffEntry[];
  lastBackup?: {
    backupFile: string;
    encrypted: boolean;
    offsiteUploaded: boolean;
    createdAt: string;
  } | null;
  recentAudit: SecurityAuditEntry[];
}

function formatRemaining(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

export function AdminSecurityPanel() {
  const { currentRole, serverConnected, hasPermission } = useApp();
  const { notify } = useNotifications();

  const [status, setStatus] = useState<SecurityStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isBoss = currentRole?.id === 'role-boss';
  const isAdmin =
    isBoss ||
    currentRole?.id === 'role-it' ||
    hasPermission('manage_it_assets');

  const loadStatus = useCallback(async () => {
    if (!isAdmin || !serverConnected) return;
    setLoading(true);
    setErrorMsg(null);
    const res = await apiRequest<SecurityStatusResponse>('', '/api/admin/security/status', {
      method: 'GET',
      timeoutMs: 8000,
    });
    setLoading(false);
    if (res.ok && res.data?.ok) {
      setStatus(res.data);
    } else if (res.status !== 0) {
      setErrorMsg(res.error || 'Could not load security panel.');
    }
  }, [isAdmin, serverConnected]);

  useEffect(() => {
    if (!isAdmin || !serverConnected) return;
    let cancelled = false;
    void apiRequest<SecurityStatusResponse>('', '/api/admin/security/status', {
      method: 'GET',
      timeoutMs: 8000,
    }).then((res) => {
      if (cancelled) return;
      if (res.ok && res.data?.ok) {
        setStatus(res.data);
      } else if (res.status !== 0) {
        setErrorMsg(res.error || 'Could not load security panel.');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isAdmin, serverConnected]);

  if (!isAdmin || !serverConnected) return null;

  const handleUnlock = async (payload: { key?: string; unlockAll?: boolean }) => {
    setBusyAction(payload.unlockAll ? 'unlock-all' : `unlock:${payload.key}`);
    const res = await apiRequest<{ ok?: boolean; activeLockouts?: ActiveLockoutEntry[] }>(
      '',
      '/api/admin/security/unlock',
      { method: 'POST', body: payload }
    );
    setBusyAction(null);
    if (res.ok) {
      notify({
        title: 'Access Unlocked',
        message: payload.unlockAll
          ? 'All locked accounts and IPs have been unlocked.'
          : 'Selected lock entry has been cleared.',
        tone: 'success',
      });
      await loadStatus();
    } else {
      notify({
        title: 'Unlock Failed',
        message: res.error || 'Could not unlock entry.',
        tone: 'danger',
      });
    }
  };

  const handleResetStaff2fa = async (staffId: string, fullName: string) => {
    setBusyAction(`reset2fa:${staffId}`);
    const res = await apiRequest<{ ok?: boolean }>('', '/api/admin/security/reset-2fa', {
      method: 'POST',
      body: { staffId },
    });
    setBusyAction(null);
    if (res.ok) {
      notify({
        title: 'Authenticator Reset',
        message: `Two-factor authentication cleared for ${fullName}.`,
        tone: 'success',
      });
      await loadStatus();
    } else {
      notify({
        title: 'Reset Failed',
        message: res.error || 'Could not reset staff 2FA.',
        tone: 'danger',
      });
    }
  };

  const handleBackupNow = async () => {
    setBusyAction('backup');
    const res = await apiRequest<{
      ok?: boolean;
      backupFile?: string;
      offsiteUploaded?: boolean;
      offsiteError?: string | null;
    }>('', '/api/admin/security/backup-now', { method: 'POST', body: {} });
    setBusyAction(null);
    if (res.ok && res.data?.backupFile) {
      notify({
        title: 'Backup Saved',
        message: res.data.offsiteUploaded
          ? `Backup ${res.data.backupFile} saved and uploaded off-site.`
          : `Backup ${res.data.backupFile} saved safely on the server.`,
        tone: 'success',
      });
      await loadStatus();
    } else {
      notify({
        title: 'Backup Failed',
        message: res.error || 'Could not create server backup.',
        tone: 'danger',
      });
    }
  };

  const twoFactorEnabledStaff = (status?.twoFactorStaff || []).filter((s) => s.totpEnabled);

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-[#16A34A]" />
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              {isBoss ? 'Access Control, Unlock & Backup Center' : 'Staff Account Unlock & 2FA Recovery'}
            </h2>
            <p className="text-xs text-[#64748B]">
              {isBoss
                ? 'Unlock staff accounts after failed sign-ins, trigger server backups, and review security events.'
                : 'Unlock locked staff accounts and devices after failed sign-ins, or reset lost staff 2FA authenticators.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isBoss && (
            <button
              type="button"
              disabled={busyAction === 'backup'}
              onClick={() => void handleBackupNow()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-50 text-[#052E16] text-xs font-semibold cursor-pointer"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              {busyAction === 'backup' ? 'Saving...' : 'Run Server Backup'}
            </button>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadStatus()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-xs font-semibold text-[#334155] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {errorMsg && (
        <p className="text-xs font-medium text-[#991B1B] bg-[#FEE2E2] border border-[#FECACA] rounded-xl px-3 py-2">
          {errorMsg}
        </p>
      )}

      {status && (
        <>
          {/* Quick Status Indicators */}
          <div className={`grid grid-cols-1 ${isBoss ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3`}>
            <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3">
              <p className="text-[11px] text-[#64748B] font-medium">
                {isBoss ? 'Locked Entries' : 'Locked Staff Accounts'}
              </p>
              <p className="text-lg font-bold text-[#0F172A] tabular-nums mt-0.5">
                {status.activeLockouts.length}
              </p>
              <p className="text-[11px] text-[#64748B] mt-0.5">
                {status.activeLockouts.length === 0
                  ? isBoss
                    ? 'No accounts or IPs currently locked'
                    : 'No staff accounts currently locked'
                  : 'Click Unlock below to restore immediate access'}
              </p>
            </div>

            <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3">
              <p className="text-[11px] text-[#64748B] font-medium">Staff 2FA Active</p>
              <p className="text-lg font-bold text-[#0F172A] tabular-nums mt-0.5">
                {twoFactorEnabledStaff.length} / {status.twoFactorStaff.length}
              </p>
              <p className="text-[11px] text-[#64748B] mt-0.5">
                Available for Finance, IT &amp; Staff (Director exempt)
              </p>
            </div>

            {isBoss && (
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3">
                <p className="text-[11px] text-[#64748B] font-medium">Latest Server Backup</p>
                <p className="text-xs font-bold text-[#0F172A] mt-1 truncate">
                  {status.lastBackup ? status.lastBackup.backupFile : 'No manual backup run yet'}
                </p>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  {status.offsiteBackupConfigured
                    ? 'Off-site cloud copy connected'
                    : 'Stored on server disk (off-site ready)'}
                </p>
              </div>
            )}
          </div>

          {/* Active Lockouts & Immediate Unlock */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-[#D97706]" />
                <h3 className="text-xs font-semibold text-[#0F172A]">
                  {isBoss ? 'Locked Accounts, Devices & IPs' : 'Locked Staff Accounts & Devices'}
                </h3>
              </div>
              {status.activeLockouts.length > 0 && (
                <button
                  type="button"
                  disabled={busyAction === 'unlock-all'}
                  onClick={() => void handleUnlock({ unlockAll: true })}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#DCFCE7] hover:bg-[#BBF7D0] text-[#14532D] text-[11px] font-semibold cursor-pointer"
                >
                  <LockOpen className="w-3 h-3" />
                  {isBoss ? 'Unlock All' : 'Unlock All Staff'}
                </button>
              )}
            </div>

            {status.activeLockouts.length === 0 ? (
              <div className="rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] px-3.5 py-2.5 flex items-center gap-2 text-xs text-[#166534]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {isBoss
                    ? 'All clear — no staff accounts or office IPs are locked right now.'
                    : 'All clear — no staff accounts are locked right now.'}
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                {status.activeLockouts.map((entry) => (
                  <div
                    key={entry.key}
                    className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <StatusBadge variant={entry.type === 'ban' ? 'red' : 'amber'}>
                          {entry.type.toUpperCase()}
                        </StatusBadge>
                        <span className="text-xs font-semibold text-[#0F172A] break-all">
                          {entry.target}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#64748B] mt-0.5 tabular-nums">
                        Unlocks automatically in {formatRemaining(entry.remainingSeconds)}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busyAction === `unlock:${entry.key}`}
                      onClick={() => void handleUnlock({ key: entry.key })}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] cursor-pointer shrink-0"
                    >
                      <LockOpen className="w-3.5 h-3.5 text-[#16A34A]" />
                      Unlock Now
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Staff 2FA Recovery (Reset Lost Authenticator Phone) */}
          {twoFactorEnabledStaff.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-[#16A34A]" />
                <h3 className="text-xs font-semibold text-[#0F172A]">
                  Staff Authenticator Recovery
                </h3>
              </div>
              <div className="space-y-2">
                {twoFactorEnabledStaff.map((member) => (
                  <div
                    key={member.id}
                    className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <p className="text-xs font-semibold text-[#0F172A]">{member.fullName}</p>
                      <p className="text-[11px] text-[#64748B]">{member.email}</p>
                    </div>
                    <button
                      type="button"
                      disabled={busyAction === `reset2fa:${member.id}`}
                      onClick={() => void handleResetStaff2fa(member.id, member.fullName)}
                      className="px-3 py-1.5 rounded-xl bg-white border border-[#FECACA] hover:bg-[#FEE2E2] text-[#991B1B] text-xs font-semibold cursor-pointer"
                    >
                      Reset 2FA
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recent Security Events */}
          {status.recentAudit.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[#0F172A]">
                {isBoss ? 'Recent Access & Security Log' : 'Recent Staff Sign-In & Reset Activity'}
              </h3>
              <div className="max-h-52 overflow-y-auto rounded-xl border border-[#E2E8F0] divide-y divide-[#F1F5F9]">
                {status.recentAudit.slice(0, 15).map((ev, idx) => (
                  <div
                    key={`${ev.ts}-${idx}`}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-semibold text-[#0F172A]">{ev.event}</span>
                      {(ev.identifier || ev.userId || ev.device) && (
                        <span className="text-[#64748B] truncate">
                          {[ev.identifier || ev.userId, ev.device, ev.ip].filter(Boolean).join(' • ')}
                        </span>
                      )}
                    </div>
                    <span className="text-[#94A3B8] tabular-nums shrink-0">
                      {ev.ts ? ev.ts.replace('T', ' ').slice(0, 19) : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
