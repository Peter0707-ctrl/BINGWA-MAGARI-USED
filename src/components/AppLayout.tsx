import { useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  Banknote,
  BarChart3,
  Bell,
  Bot,
  Calendar,
  Car,
  ClipboardCheck,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  FolderArchive,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  MapPin,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  ShieldPlus,
  Ship,
  Smartphone,
  TrendingUp,
  UserCheck,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useLanguage, type TranslationKey } from '../context/LanguageContext';
import { useNotifications } from '../context/NotificationContext';
import type { ActivePage } from '../types/app';
import { canAccessPage } from '../utils/permissions';
import { AppFooter } from './AppFooter';
import { LanguageSwitch } from './LanguageSwitch';

interface AppLayoutProps {
  activePage: ActivePage;
  onNavigate: (page: ActivePage) => void;
  attendanceGateLocked?: boolean;
  children: ReactNode;
}

interface NavItem {
  id: ActivePage;
  labelKey: TranslationKey;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', labelKey: 'nav_dashboard', icon: LayoutDashboard },
  { id: 'attendance', labelKey: 'nav_attendance', icon: MapPin },
  { id: 'deal_pipeline', labelKey: 'nav_deal_pipeline', icon: ClipboardCheck },
  { id: 'buy_in', labelKey: 'nav_buy_in', icon: ShieldCheck },
  { id: 'reports', labelKey: 'nav_reports', icon: BarChart3 },
  { id: 'team_sales_reports', labelKey: 'nav_team_sales_reports', icon: FileSpreadsheet },
  { id: 'vehicles', labelKey: 'nav_vehicles', icon: Car },
  { id: 'sales', labelKey: 'nav_sales', icon: CreditCard },
  { id: 'invoice', labelKey: 'nav_invoice', icon: FileText },
  { id: 'yard_ops', labelKey: 'nav_yard_ops', icon: Ship },
  { id: 'finance', labelKey: 'nav_finance', icon: Banknote },
  { id: 'expenses', labelKey: 'nav_expenses', icon: Receipt },
  { id: 'operations', labelKey: 'nav_operations', icon: Calendar },
  { id: 'boss_profit', labelKey: 'nav_boss_profit', icon: TrendingUp },
  { id: 'copetra', labelKey: 'nav_copetra', icon: Bot },
  { id: 'it', labelKey: 'nav_it', icon: Wrench },
  { id: 'it_accounts', labelKey: 'nav_it_accounts', icon: KeyRound },
  { id: 'it_roles', labelKey: 'nav_it_roles', icon: ShieldPlus },
  { id: 'document_vault', labelKey: 'nav_document_vault', icon: FolderArchive },
  { id: 'staff', labelKey: 'nav_staff', icon: Users },
  { id: 'settings', labelKey: 'nav_settings', icon: Settings },
];

export function AppLayout({
  activePage,
  onNavigate,
  attendanceGateLocked = false,
  children,
}: AppLayoutProps) {
  const {
    currentUser,
    currentRole,
    sales,
    serverConnected,
    cloudSyncStatus,
    cloudSyncError,
    pullLatestFromSameOrigin,
    storageQuotaWarning,
    dismissStorageWarning,
    hasPermission,
    changeOwnPassword,
    startTwoFactorSetup,
    confirmTwoFactorEnable,
    disableTwoFactor,
    logout,
  } = useApp();
  const { notifications, unreadCount, markAllRead } = useNotifications();
  const { t } = useLanguage();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [curPw, setCurPw] = useState('');
  const [nextPw, setNextPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [showCurPw, setShowCurPw] = useState(false);
  const [showNextPw, setShowNextPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [showTfaDisablePw, setShowTfaDisablePw] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSaving, setPwSaving] = useState(false);

  // Non-Boss 2FA state (explicitly unavailable for Director / Boss accounts)
  const canUseTwoFactor =
    serverConnected &&
    Boolean(currentUser) &&
    currentRole?.id !== 'role-boss' &&
    !currentUser?.isPrimaryDirector;
  const [tfaSetup, setTfaSetup] = useState<{
    secret: string;
    otpauthUri: string;
    setupToken: string;
  } | null>(null);
  const [tfaCode, setTfaCode] = useState('');
  const [tfaDisablePw, setTfaDisablePw] = useState('');
  const [tfaDisableCode, setTfaDisableCode] = useState('');
  const [tfaRecoveryCodes, setTfaRecoveryCodes] = useState<string[] | null>(null);
  const [tfaError, setTfaError] = useState<string | null>(null);
  const [tfaBusy, setTfaBusy] = useState(false);
  const [showDisable2fa, setShowDisable2fa] = useState(false);

  const handleStart2fa = async () => {
    setTfaError(null);
    setTfaRecoveryCodes(null);
    setTfaBusy(true);
    const res = await startTwoFactorSetup();
    setTfaBusy(false);
    if (!res.ok || !res.secret || !res.setupToken) {
      setTfaError(res.message || 'Could not start authenticator setup.');
      return;
    }
    setTfaSetup({
      secret: res.secret,
      otpauthUri: res.otpauthUri || '',
      setupToken: res.setupToken,
    });
    setTfaCode('');
  };

  const handleConfirm2fa = async (e: FormEvent) => {
    e.preventDefault();
    if (!tfaSetup) return;
    setTfaError(null);
    setTfaBusy(true);
    const res = await confirmTwoFactorEnable(tfaSetup.setupToken, tfaCode);
    setTfaBusy(false);
    if (!res.ok) {
      setTfaError(res.message || 'Invalid 6-digit code.');
      return;
    }
    setTfaSetup(null);
    setTfaCode('');
    setTfaRecoveryCodes(res.recoveryCodes || []);
  };

  const handleDisable2fa = async (e: FormEvent) => {
    e.preventDefault();
    setTfaError(null);
    setTfaBusy(true);
    const res = await disableTwoFactor(tfaDisablePw, tfaDisableCode);
    setTfaBusy(false);
    if (!res.ok) {
      setTfaError(res.message || 'Could not disable 2FA.');
      return;
    }
    setShowDisable2fa(false);
    setTfaDisablePw('');
    setTfaDisableCode('');
  };

  const handleChangeOwnPassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    if (nextPw !== confirmPw) {
      setPwError('New passwords do not match.');
      return;
    }
    setPwSaving(true);
    const res = await changeOwnPassword(curPw, nextPw);
    setPwSaving(false);
    if (!res.ok) {
      setPwError(res.message);
      return;
    }
    setCurPw('');
    setNextPw('');
    setConfirmPw('');
    setShowCurPw(false);
    setShowNextPw(false);
    setShowConfirmPw(false);
    setPwModalOpen(false);
  };

  const pendingBossProfitDaysCount =
    currentRole?.id === 'role-boss'
      ? new Set(
          sales
            .filter(
              (s) => s.approvalStatus === 'Approved' && typeof s.bossProfitTzs !== 'number'
            )
            .map((s) => s.createdAtDate)
        ).size
      : 0;

  const visibleNav = NAV_ITEMS.filter((item) =>
    canAccessPage(item.id, currentRole, hasPermission, currentUser)
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col md:flex-row overflow-x-hidden">
      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="no-print fixed inset-0 bg-[#0F172A]/25 z-30 md:hidden"
        />
      )}

      {/* Left Sidebar (Mobile Drawer + Tablet/Desktop Collapsible Icon Rail) */}
      <aside
        className={`no-print fixed md:sticky top-0 left-0 z-40 h-screen bg-[#F8FAFC] flex flex-col justify-between transition-all duration-200 shrink-0 ${
          sidebarCollapsed ? 'w-72 max-w-[82vw] md:w-[74px]' : 'w-72 max-w-[82vw] md:w-64'
        } ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        <div className="p-3 sm:p-4 overflow-y-auto no-scrollbar">
          {/* Brand + Collapse Toggle */}
          <div
            className={`flex items-center gap-2 pb-4 mb-2 ${
              sidebarCollapsed ? 'md:flex-col md:justify-center' : 'justify-between'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/bingwa-logo.png"
                alt="Bingwa Wa Magari Used"
                className="w-9 h-9 rounded-xl object-contain border border-[#E2E8F0] bg-white shrink-0"
              />
              <div className={`min-w-0 ${sidebarCollapsed ? 'md:hidden' : ''}`}>
                <p className="text-sm font-bold text-[#0F172A] truncate">
                  Bingwa Auto Hub
                </p>
                <p className="text-[11px] text-[#64748B] truncate">
                  Magomeni Used Cars
                </p>
              </div>
            </div>

            {/* Tablet/Desktop Collapse-Expand Button */}
            <button
              type="button"
              onClick={() => setSidebarCollapsed((prev) => !prev)}
              className="hidden md:inline-flex items-center justify-center p-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F0FDF4] text-[#475569] hover:text-[#14532D] cursor-pointer transition-colors shrink-0"
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>

            {/* Mobile Drawer Close Button */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="md:hidden p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Nav Links */}
          <nav className="space-y-1">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.id;
              const isLockedByAttendance = attendanceGateLocked && item.id !== 'attendance';
              const label =
                item.id === 'attendance' && currentRole?.id === 'role-boss'
                  ? t('nav_staff_attendance')
                  : t(item.labelKey);
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={isLockedByAttendance}
                  title={
                    isLockedByAttendance
                      ? 'Sign morning attendance first to unlock workspace'
                      : label
                  }
                  onClick={() => {
                    if (isLockedByAttendance) return;
                    onNavigate(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center rounded-xl text-sm font-medium transition-colors ${
                    sidebarCollapsed
                      ? 'gap-2.5 px-3 py-2 md:justify-center md:px-2'
                      : 'gap-2.5 px-3 py-2'
                  } ${
                    isLockedByAttendance
                      ? 'opacity-45 cursor-not-allowed text-[#94A3B8] border border-transparent'
                      : isActive
                        ? 'cursor-pointer bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0] font-semibold'
                        : 'cursor-pointer text-[#475569] hover:bg-white hover:text-[#0F172A] border border-transparent'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isLockedByAttendance
                        ? 'text-[#94A3B8]'
                        : isActive
                          ? 'text-[#15803D]'
                          : 'text-[#64748B]'
                    }`}
                  />
                  <span
                    className={`truncate ${sidebarCollapsed ? 'md:hidden' : ''}`}
                  >
                    {label}
                  </span>
                  {isLockedByAttendance && (
                    <Lock
                      className={`w-3.5 h-3.5 ml-auto text-[#94A3B8] shrink-0 ${
                        sidebarCollapsed ? 'md:hidden' : ''
                      }`}
                    />
                  )}
                  {item.id === 'boss_profit' && pendingBossProfitDaysCount > 0 && (
                    <span
                      title={`${pendingBossProfitDaysCount} day(s) with unfinished Boss Profit`}
                      className={`ml-auto px-1.5 py-0.5 rounded-full bg-[#FEF3C7] border border-[#F59E0B] text-[#92400E] text-[10px] font-bold tabular-nums shrink-0 ${
                        sidebarCollapsed ? 'md:hidden' : ''
                      }`}
                    >
                      {pendingBossProfitDaysCount}d
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="no-print sticky top-0 z-20 bg-[#F8FAFC] px-3 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 rounded-xl bg-white border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] cursor-pointer shrink-0"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-[11px] sm:text-xs text-[#64748B] truncate">
                {t('portal_subtitle')}
              </p>
              <h2 className="text-sm sm:text-base font-semibold text-[#0F172A] truncate">
                {(() => {
                  const found = NAV_ITEMS.find((n) => n.id === activePage);
                  if (!found) return t('nav_dashboard');
                  if (found.id === 'attendance' && currentRole?.id === 'role-boss') {
                    return t('nav_staff_attendance');
                  }
                  return t(found.labelKey);
                })()}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Language Switcher (Default EN | SW) */}
            <LanguageSwitch />

            {/* Signed-In Staff Identity Badge + Password Change */}
            <button
              type="button"
              onClick={() => {
                setPwError(null);
                setPwModalOpen(true);
              }}
              title="Account security & change password"
              className="flex items-center gap-1.5 bg-white border border-[#E2E8F0] hover:border-[#86EFAC] hover:bg-[#F0FDF4] rounded-xl px-2.5 py-1.5 max-w-[180px] sm:max-w-none cursor-pointer transition-colors"
            >
              <UserCheck className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
              <span className="text-xs font-semibold text-[#0F172A] truncate">
                {currentUser?.fullName}
              </span>
              <span className="text-[11px] text-[#64748B] hidden md:inline shrink-0">
                ({currentUser?.deskLabel || currentRole?.name || 'Staff'})
              </span>
            </button>

            {/* Notification Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  const next = !notifOpen;
                  setNotifOpen(next);
                  if (next) markAllRead();
                }}
                aria-label="Open notifications"
                className="relative p-2 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#475569] cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#4ADE80] border border-white text-[#052E16] text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-[calc(100vw-2rem)] max-w-xs sm:w-80 bg-white border border-[#E2E8F0] rounded-2xl p-3 shadow-sm z-40">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-[#E2E8F0]">
                    <p className="text-xs font-semibold text-[#0F172A]">
                      {t('recent_alerts')}
                    </p>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-xs text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                    >
                      {t('close')}
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto space-y-2">
                    {notifications.length === 0 ? (
                      <p className="text-xs text-[#64748B] py-4 text-center">
                        {t('no_alerts')}
                      </p>
                    ) : (
                      notifications.slice(0, 8).map((item) => (
                        <div
                          key={item.id}
                          className="p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-[#0F172A]">
                              {item.title}
                            </p>
                            <span className="text-[10px] text-[#64748B] tabular-nums">
                              {item.timestamp.slice(11)}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#475569] mt-0.5">
                            {item.message}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Top Bar Log Out Button for Every User */}
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#FEE2E2] hover:border-[#FECACA] hover:text-[#991B1B] text-xs font-semibold text-[#475569] cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('log_out')}</span>
            </button>
          </div>
        </header>

        {/* Cloud Sync Conflict Banner (Prevents Overwriting Another Staff Member's Work) */}
        {cloudSyncStatus === 'conflict' && (
          <div className="no-print bg-[#FFFBEB] border-b border-[#FDE68A] px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E]">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0 text-[#D97706]" />
              <span>
                {cloudSyncError || 'Another staff member saved newer changes on the office server.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void pullLatestFromSameOrigin()}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] text-white text-xs font-bold cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              Pull Latest Now
            </button>
          </div>
        )}

        {/* Temporary Password Reminder Banner */}
        {currentUser?.mustChangePassword && (
          <div className="no-print bg-[#FFFBEB] border-b border-[#FDE68A] px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E]">
            <div className="flex items-center gap-2 font-semibold">
              <Lock className="w-4 h-4 shrink-0 text-[#D97706]" />
              <span>
                You are signed in with a temporary password. Please set your own private password now.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setPwError(null);
                setPwModalOpen(true);
              }}
              className="px-3 py-1 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] text-white text-xs font-bold cursor-pointer"
            >
              Change Password
            </button>
          </div>
        )}

        {/* Cloud Sync / Weak-Network Alert Banner (Zero Silent Data Loss) */}
        {serverConnected && (cloudSyncStatus === 'error' || cloudSyncStatus === 'conflict') && (
          <div className="no-print bg-[#FEF2F2] border-b border-[#FCA5A5] px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#991B1B]">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0 text-[#DC2626]" />
              <span>
                {cloudSyncError ||
                  'Connection interrupted — waiting to save your latest changes to the office server.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void pullLatestFromSameOrigin()}
              className="px-3 py-1 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-bold cursor-pointer"
            >
              Sync Now
            </button>
          </div>
        )}

        {/* Storage Quota Alert Banner (Never Fail Silently) */}
        {storageQuotaWarning && (
          <div className="no-print bg-[#FEF2F2] border-b border-[#FCA5A5] px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3 text-xs text-[#991B1B]">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0 text-[#DC2626]" />
              <span>{storageQuotaWarning}</span>
            </div>
            <button
              type="button"
              onClick={dismissStorageWarning}
              className="p-1 rounded-lg hover:bg-[#FEE2E2] cursor-pointer shrink-0"
              aria-label="Dismiss storage alert"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Page Container */}
        <main
          className={
            activePage === 'boss_profit'
              ? 'flex-1 w-full min-w-0 p-0 bg-white print-full'
              : 'flex-1 p-3 sm:p-5 lg:p-6 max-w-7xl w-full mx-auto min-w-0 print-full'
          }
        >
          {children}
        </main>

        <AppFooter />
      </div>

      {/* Self-Service Account Security & Change Password Modal */}
      {pwModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[#0F172A]">Account Security</h3>
                <p className="text-[11px] text-[#64748B]">
                  {currentUser?.fullName} • {currentUser?.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPwModalOpen(false);
                  setTfaSetup(null);
                  setTfaError(null);
                  setShowDisable2fa(false);
                  setShowCurPw(false);
                  setShowNextPw(false);
                  setShowConfirmPw(false);
                  setShowTfaDisablePw(false);
                }}
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {pwError && (
              <p className="text-xs font-medium text-[#991B1B] bg-[#FEE2E2] border border-[#FECACA] rounded-xl px-3 py-2">
                {pwError}
              </p>
            )}
            <form onSubmit={(e) => void handleChangeOwnPassword(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Current Password *
                </label>
                <div className="relative">
                  <input
                    required
                    type={showCurPw ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={curPw}
                    onChange={(e) => setCurPw(e.target.value)}
                    className="w-full pl-3 pr-10 py-2 rounded-xl border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurPw((prev) => !prev)}
                    aria-label={showCurPw ? 'Hide current password' : 'Show current password'}
                    title={showCurPw ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  >
                    {showCurPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  New Password (Min 8 chars, letters + digits) *
                </label>
                <div className="relative">
                  <input
                    required
                    type={showNextPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={nextPw}
                    onChange={(e) => setNextPw(e.target.value)}
                    className="w-full pl-3 pr-10 py-2 rounded-xl border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNextPw((prev) => !prev)}
                    aria-label={showNextPw ? 'Hide new password' : 'Show new password'}
                    title={showNextPw ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  >
                    {showNextPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Confirm New Password *
                </label>
                <div className="relative">
                  <input
                    required
                    type={showConfirmPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPw}
                    onChange={(e) => setConfirmPw(e.target.value)}
                    className="w-full pl-3 pr-10 py-2 rounded-xl border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPw((prev) => !prev)}
                    aria-label={showConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                    title={showConfirmPw ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  >
                    {showConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setPwModalOpen(false);
                    setShowCurPw(false);
                    setShowNextPw(false);
                    setShowConfirmPw(false);
                    setShowTfaDisablePw(false);
                  }}
                  className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={pwSaving}
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-60 text-[#052E16] text-xs font-bold cursor-pointer"
                >
                  {pwSaving ? 'Saving...' : 'Save Password'}
                </button>
              </div>
            </form>

            {/* Optional 2FA Authenticator Setup (Accountant, IT & Staff ONLY — Director/Boss exempted) */}
            {canUseTwoFactor && (
              <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-[#16A34A]" />
                    <div>
                      <p className="text-xs font-bold text-[#0F172A]">
                        Two-Factor Authentication (2FA)
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        Google Authenticator / Microsoft Authenticator / Authy
                      </p>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      currentUser?.totpEnabled
                        ? 'bg-[#DCFCE7] text-[#15803D]'
                        : 'bg-[#F1F5F9] text-[#475569]'
                    }`}
                  >
                    {currentUser?.totpEnabled ? 'Active' : 'Off'}
                  </span>
                </div>

                {tfaError && (
                  <p className="text-xs font-medium text-[#991B1B] bg-[#FEE2E2] border border-[#FECACA] rounded-xl px-3 py-2">
                    {tfaError}
                  </p>
                )}

                {tfaRecoveryCodes && tfaRecoveryCodes.length > 0 && (
                  <div className="rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] p-3 space-y-2">
                    <p className="text-xs font-bold text-[#14532D]">
                      Save Your One-Time Recovery Codes Now
                    </p>
                    <p className="text-[11px] text-[#166534]">
                      Use any code below if you ever lose your authenticator phone:
                    </p>
                    <div className="grid grid-cols-2 gap-1.5 font-mono text-xs font-semibold text-[#0F172A]">
                      {tfaRecoveryCodes.map((rc) => (
                        <div
                          key={rc}
                          className="bg-white border border-[#BBF7D0] rounded-lg px-2 py-1 text-center"
                        >
                          {rc}
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void navigator.clipboard?.writeText(tfaRecoveryCodes.join('\n'))}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#15803D] hover:underline cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      Copy Recovery Codes
                    </button>
                  </div>
                )}

                {!currentUser?.totpEnabled && !tfaSetup && (
                  <button
                    type="button"
                    disabled={tfaBusy}
                    onClick={() => void handleStart2fa()}
                    className="w-full py-2 px-3 rounded-xl bg-[#F8FAFC] hover:bg-[#F0FDF4] border border-[#CBD5E1] hover:border-[#86EFAC] text-xs font-semibold text-[#0F172A] cursor-pointer"
                  >
                    {tfaBusy
                      ? 'Preparing setup...'
                      : currentRole?.id === 'role-accountant'
                      ? 'Enable 2FA (Recommended for Finance)'
                      : 'Enable Authenticator App (2FA)'}
                  </button>
                )}

                {tfaSetup && (
                  <form onSubmit={(e) => void handleConfirm2fa(e)} className="space-y-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3">
                    <p className="text-[11px] text-[#334155]">
                      1. Open Google Authenticator / Authy → Add Key manually and paste this secret:
                    </p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#CBD5E1] text-[11px] font-mono font-bold text-[#0F172A] break-all">
                        {tfaSetup.secret}
                      </code>
                      <button
                        type="button"
                        onClick={() => void navigator.clipboard?.writeText(tfaSetup.secret)}
                        className="p-2 rounded-lg bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] text-[#334155] cursor-pointer"
                        title="Copy setup key"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {tfaSetup.otpauthUri && (
                      <a
                        href={tfaSetup.otpauthUri}
                        className="inline-block text-[11px] font-semibold text-[#15803D] hover:underline"
                      >
                        Or tap here to open Authenticator app directly
                      </a>
                    )}
                    <div>
                      <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                        2. Enter the 6-digit code shown in the app *
                      </label>
                      <input
                        required
                        type="text"
                        inputMode="numeric"
                        value={tfaCode}
                        onChange={(e) => setTfaCode(e.target.value)}
                        placeholder="123456"
                        className="w-full px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs font-semibold tracking-widest focus:border-[#22C55E] focus:outline-none"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setTfaSetup(null)}
                        className="px-3 py-1.5 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={tfaBusy}
                        className="px-3 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer"
                      >
                        {tfaBusy ? 'Activating...' : 'Activate 2FA'}
                      </button>
                    </div>
                  </form>
                )}

                {currentUser?.totpEnabled && !showDisable2fa && (
                  <button
                    type="button"
                    onClick={() => setShowDisable2fa(true)}
                    className="w-full py-2 px-3 rounded-xl bg-white border border-[#FECACA] hover:bg-[#FEE2E2] text-xs font-semibold text-[#991B1B] cursor-pointer"
                  >
                    Disable 2FA
                  </button>
                )}

                {currentUser?.totpEnabled && showDisable2fa && (
                  <form onSubmit={(e) => void handleDisable2fa(e)} className="space-y-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] p-3">
                    <div className="relative">
                      <input
                        required
                        type={showTfaDisablePw ? 'text' : 'password'}
                        value={tfaDisablePw}
                        onChange={(e) => setTfaDisablePw(e.target.value)}
                        placeholder="Current password"
                        className="w-full pl-3 pr-10 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setShowTfaDisablePw((prev) => !prev)}
                        aria-label={showTfaDisablePw ? 'Hide password' : 'Show password'}
                        title={showTfaDisablePw ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                      >
                        {showTfaDisablePw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <input
                      required
                      type="text"
                      value={tfaDisableCode}
                      onChange={(e) => setTfaDisableCode(e.target.value)}
                      placeholder="Current 6-digit code or recovery code"
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowDisable2fa(false)}
                        className="px-3 py-1.5 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={tfaBusy}
                        className="px-3 py-1.5 rounded-xl bg-[#991B1B] text-white text-xs font-bold cursor-pointer"
                      >
                        {tfaBusy ? 'Disabling...' : 'Confirm Disable'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
