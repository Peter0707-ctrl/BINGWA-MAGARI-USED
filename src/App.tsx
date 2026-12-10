import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Download, X } from 'lucide-react';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { AppLayout } from './components/AppLayout';
import { InitialSetupScreen } from './components/InitialSetupScreen';
import { IntroSplash } from './components/IntroSplash';
import { LoginScreen } from './components/LoginScreen';
import { PwaUpdateBanner } from './components/PwaUpdateBanner';
import { AppProvider, useApp } from './context/AppContext';
import { LanguageProvider } from './context/LanguageContext';
import { NotificationProvider, useNotifications } from './context/NotificationContext';
import { useLocalTodayIso } from './hooks/useLocalTodayIso';
import type { ActivePage } from './types/app';
import { isWeekendDateIso } from './utils/formatters';
import { subscribeSystemErrors } from './utils/logger';
import { canAccessPage } from './utils/permissions';
import { usePwaInstall } from './utils/pwaInstall';

// Route-level code splitting: staff devices download only the pages they open (faster on 3G/4G mobile)
const AppointmentsTasksPage = lazy(() =>
  import('./pages/AppointmentsTasksPage').then((m) => ({ default: m.AppointmentsTasksPage }))
);
const AttendancePage = lazy(() =>
  import('./pages/AttendancePage').then((m) => ({ default: m.AttendancePage }))
);
const BossProfitPage = lazy(() =>
  import('./pages/BossProfitPage').then((m) => ({ default: m.BossProfitPage }))
);
const CopetraPage = lazy(() =>
  import('./pages/CopetraPage').then((m) => ({ default: m.CopetraPage }))
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const DealPipelinePage = lazy(() =>
  import('./pages/DealPipelinePage').then((m) => ({ default: m.DealPipelinePage }))
);
const DocumentVaultPage = lazy(() =>
  import('./pages/DocumentVaultPage').then((m) => ({ default: m.DocumentVaultPage }))
);
const ExpensesPage = lazy(() =>
  import('./pages/ExpensesPage').then((m) => ({ default: m.ExpensesPage }))
);
const InvoicePage = lazy(() =>
  import('./pages/InvoicePage').then((m) => ({ default: m.InvoicePage }))
);
const FinanceReconciliationPage = lazy(() =>
  import('./pages/FinanceReconciliationPage').then((m) => ({
    default: m.FinanceReconciliationPage,
  }))
);
const ItSupportPage = lazy(() =>
  import('./pages/ItSupportPage').then((m) => ({ default: m.ItSupportPage }))
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const TeamReportsPage = lazy(() =>
  import('./pages/TeamReportsPage').then((m) => ({ default: m.TeamReportsPage }))
);
const SalesLipaPolepolePage = lazy(() =>
  import('./pages/SalesLipaPolepolePage').then((m) => ({ default: m.SalesLipaPolepolePage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const StaffAccessPage = lazy(() =>
  import('./pages/StaffAccessPage').then((m) => ({ default: m.StaffAccessPage }))
);
const VehiclesKeysPage = lazy(() =>
  import('./pages/VehiclesKeysPage').then((m) => ({ default: m.VehiclesKeysPage }))
);
const YardOperationsPage = lazy(() =>
  import('./pages/YardOperationsPage').then((m) => ({ default: m.YardOperationsPage }))
);

function PageLoadingFallback() {
  return (
    <div className="min-h-[260px] flex items-center justify-center p-6">
      <div className="flex items-center gap-2.5 text-xs font-semibold text-[#475569]">
        <span className="w-4 h-4 rounded-full border-2 border-[#4ADE80] border-t-transparent animate-spin" />
        <span>Loading workspace...</span>
      </div>
    </div>
  );
}

const PWA_DISMISSED_SESSION_KEY = 'bingwa_pwa_prompt_dismissed_session';

function wasPromptDismissedThisSession(): boolean {
  try {
    return sessionStorage.getItem(PWA_DISMISSED_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function markPromptDismissedThisSession(): void {
  try {
    sessionStorage.setItem(PWA_DISMISSED_SESSION_KEY, '1');
  } catch {
    // Ignore storage access errors
  }
}

function triggerSilentPulse(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([85, 35, 85]);
    }
  } catch {
    // Ignore if unsupported
  }
}

function WorkspaceShell() {
  const { currentUser, currentRole, attendance, isInitialized, hasPermission } = useApp();
  const { notify } = useNotifications();
  const todayIso = useLocalTodayIso();
  const { isInstalled: isStandalonePwa, canNativeInstall, isIos, installApp } = usePwaInstall();

  useEffect(() => {
    return subscribeSystemErrors((entry) => {
      if (entry.level !== 'error') return;
      notify({
        title: `System Error (${entry.context})`,
        message: entry.message,
        tone: 'danger',
        recordInHistory: false,
      });
    });
  }, [notify]);
  const [activePage, setActivePage] = useState<ActivePage>('dashboard');
  const [introDone, setIntroDone] = useState(false);
  const [promptDismissed, setPromptDismissed] = useState<boolean>(() =>
    wasPromptDismissedThisSession()
  );
  const [installPromptVisible, setInstallPromptVisible] = useState(false);
  const [installingPwa, setInstallingPwa] = useState(false);

  // Show the prominent PWA Install card ONLY when 1-click native install is genuinely ready
  // (or on iOS Safari where Share -> Add to Home Screen is the only Apple mechanism).
  // Never show a fallback button that tells desktop users to hunt in the browser bar.
  useEffect(() => {
    if ((!introDone && !currentUser) || isStandalonePwa || promptDismissed) return;
    if (!canNativeInstall && !isIos) return;
    const timer = window.setTimeout(() => {
      setInstallPromptVisible(true);
      triggerSilentPulse();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [canNativeInstall, currentUser, introDone, isIos, isStandalonePwa, promptDismissed]);

  // Mandatory Morning Attendance Check-In Gate:
  // Every staff member (except Director / Boss) must sign attendance on weekdays (Mon–Fri) before starting work.
  // Weekends (Sat–Sun) are optional: staff are never locked out on weekends, though those who come in can still check in.
  const requiresMorningAttendance = useMemo(() => {
    if (!currentUser) return false;
    if (currentRole?.id === 'role-boss' || currentUser.isPrimaryDirector) return false;
    if (isWeekendDateIso(todayIso)) return false;
    const checkedInToday = attendance.some(
      (a) => a.staffId === currentUser.id && a.date === todayIso && Boolean(a.checkInTime)
    );
    return !checkedInToday;
  }, [attendance, currentRole, currentUser, todayIso]);

  const effectivePage: ActivePage = useMemo(() => {
    if (!currentUser) return 'dashboard';
    if (requiresMorningAttendance) return 'attendance';
    return canAccessPage(activePage, currentRole, hasPermission, currentUser)
      ? activePage
      : 'dashboard';
  }, [activePage, currentRole, currentUser, hasPermission, requiresMorningAttendance]);

  const handleInstallPwa = async () => {
    if (installingPwa) return;
    setInstallingPwa(true);
    try {
      const outcome = await installApp();
      if (outcome === 'accepted') {
        setInstallPromptVisible(false);
        notify({
          title: 'App Installed',
          message: 'Bingwa Magari Used is now installed on this device.',
          tone: 'success',
        });
        return;
      }
      if (outcome === 'dismissed') {
        setInstallPromptVisible(false);
        return;
      }
      if (outcome === 'ios') {
        notify({
          title: 'Add to Home Screen',
          message: 'Tap the Share button at the bottom of Safari, then select "Add to Home Screen".',
          tone: 'info',
        });
        return;
      }
      setInstallPromptVisible(false);
    } finally {
      setInstallingPwa(false);
    }
  };

  const handleDismissInstallNotif = () => {
    markPromptDismissedThisSession();
    setPromptDismissed(true);
    setInstallPromptVisible(false);
  };

  return (
    <>
      {(introDone || Boolean(currentUser)) && <PwaUpdateBanner />}
      {!currentUser ? (
        !introDone ? (
          <IntroSplash onComplete={() => setIntroDone(true)} />
        ) : !isInitialized ? (
          <InitialSetupScreen />
        ) : (
          <LoginScreen onReplayIntro={() => setIntroDone(false)} />
        )
      ) : (
        <AppLayout
          activePage={effectivePage}
          onNavigate={setActivePage}
          attendanceGateLocked={requiresMorningAttendance}
        >
          <Suspense fallback={<PageLoadingFallback />}>
            {effectivePage === 'dashboard' && <DashboardPage onNavigate={setActivePage} />}
            {effectivePage === 'attendance' && <AttendancePage />}
            {effectivePage === 'reports' && <ReportsPage onNavigate={setActivePage} />}
            {effectivePage === 'team_sales_reports' && <TeamReportsPage />}
            {effectivePage === 'copetra' && currentRole?.id === 'role-boss' && (
              <CopetraPage />
            )}
            {(effectivePage === 'deal_pipeline' || effectivePage === 'buy_in') && (
              <DealPipelinePage
                key={effectivePage}
                initialMode={effectivePage === 'buy_in' ? 'buy_in' : 'buyer'}
              />
            )}
            {effectivePage === 'boss_profit' && currentRole?.id === 'role-boss' && (
              <BossProfitPage />
            )}
            {effectivePage === 'yard_ops' && <YardOperationsPage />}
            {effectivePage === 'finance' && canAccessPage('finance', currentRole, hasPermission) && (
              <FinanceReconciliationPage />
            )}
            {effectivePage === 'operations' && <AppointmentsTasksPage />}
            {effectivePage === 'it' && hasPermission('manage_it_assets') && (
              <ItSupportPage key="it-support" section="support" />
            )}
            {effectivePage === 'it_accounts' && hasPermission('manage_it_assets') && (
              <ItSupportPage key="it-accounts" section="accounts" />
            )}
            {effectivePage === 'it_roles' && hasPermission('manage_it_assets') && (
              <ItSupportPage key="it-roles" section="roles" />
            )}
            {effectivePage === 'document_vault' &&
              canAccessPage('document_vault', currentRole, hasPermission, currentUser) && (
                <DocumentVaultPage />
              )}
            {effectivePage === 'staff' && hasPermission('manage_staff_access') && (
              <StaffAccessPage />
            )}
            {effectivePage === 'vehicles' && <VehiclesKeysPage />}
            {effectivePage === 'sales' && <SalesLipaPolepolePage />}
            {effectivePage === 'invoice' && <InvoicePage />}
            {effectivePage === 'expenses' && <ExpensesPage />}
            {effectivePage === 'settings' && hasPermission('manage_office_settings') && (
              <SettingsPage />
            )}
          </Suspense>
        </AppLayout>
      )}

      {/* Prominent Desktop/Mobile 1-Click PWA Install Banner (shown only when direct install is ready) */}
      {installPromptVisible && !isStandalonePwa && !promptDismissed && (canNativeInstall || isIos) && (
        <div className="no-print fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[360px] max-w-[calc(100vw-2rem)] toast-vibrate bg-white border-2 border-[#4ADE80] rounded-2xl p-3.5 shadow-md">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#DCFCE7] border border-[#BBF7D0] flex items-center justify-center shrink-0">
              <Download className="w-4 h-4 text-[#14532D]" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-bold text-[#0F172A] leading-tight">
                  Install Bingwa Magari App
                </p>
                <button
                  type="button"
                  onClick={handleDismissInstallNotif}
                  aria-label="Dismiss install notification"
                  className="text-[#94A3B8] hover:text-[#0F172A] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[11px] text-[#475569] mt-0.5 leading-snug">
                {isIos
                  ? 'Add to your Home Screen to open directly as an app without searching in browser.'
                  : 'Install directly onto your PC desktop or phone so it opens like a regular app — no browser searching needed.'}
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  disabled={installingPwa}
                  onClick={() => void handleInstallPwa()}
                  className="px-3.5 py-1.5 rounded-lg bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-60 text-[#052E16] text-xs font-bold cursor-pointer"
                >
                  {installingPwa ? 'Installing...' : 'Install App Now'}
                </button>
                <button
                  type="button"
                  onClick={handleDismissInstallNotif}
                  className="px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] text-[11px] font-medium cursor-pointer"
                >
                  Later
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default function App() {
  const initialNotifications = useMemo(() => [], []);

  return (
    <AppErrorBoundary>
      <LanguageProvider>
        <NotificationProvider initialNotifications={initialNotifications}>
          <AppProvider>
            <WorkspaceShell />
          </AppProvider>
        </NotificationProvider>
      </LanguageProvider>
    </AppErrorBoundary>
  );
}
