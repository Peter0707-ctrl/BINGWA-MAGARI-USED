import { useEffect, useMemo, useState } from 'react';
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
import { AppointmentsTasksPage } from './pages/AppointmentsTasksPage';
import { AttendancePage } from './pages/AttendancePage';
import { BossProfitPage } from './pages/BossProfitPage';
import { CopetraPage } from './pages/CopetraPage';
import { DashboardPage } from './pages/DashboardPage';
import { DealPipelinePage } from './pages/DealPipelinePage';
import { ExpensesPage } from './pages/ExpensesPage';
import { FinanceReconciliationPage } from './pages/FinanceReconciliationPage';
import { ItSupportPage } from './pages/ItSupportPage';
import { ReportsPage } from './pages/ReportsPage';
import { SalesLipaPolepolePage } from './pages/SalesLipaPolepolePage';
import { SettingsPage } from './pages/SettingsPage';
import { StaffAccessPage } from './pages/StaffAccessPage';
import { VehiclesKeysPage } from './pages/VehiclesKeysPage';
import { YardOperationsPage } from './pages/YardOperationsPage';
import type { ActivePage } from './types/app';
import { subscribeSystemErrors } from './utils/logger';
import { canAccessPage } from './utils/permissions';

const PWA_SEEN_KEY = 'bingwa_pwa_prompt_seen';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function hasSeenPwaPrompt(): boolean {
  try {
    return localStorage.getItem(PWA_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markPwaPromptSeen(): void {
  try {
    localStorage.setItem(PWA_SEEN_KEY, '1');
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
  const { currentUser, currentRole, isInitialized, hasPermission } = useApp();
  const { notify } = useNotifications();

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
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showOneTimeInstallNotif, setShowOneTimeInstallNotif] = useState(false);
  const [isStandalonePwa, setIsStandalonePwa] = useState<boolean>(() => {
    try {
      return window.matchMedia('(display-mode: standalone)').matches;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalonePwa(true);
      setShowOneTimeInstallNotif(false);
      markPwaPromptSeen();
      notify({
        title: 'Desktop App Installed',
        message: 'Bingwa Auto Hub is now pinned on this device.',
        tone: 'success',
      });
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, [notify]);

  // Show one-time compact PWA install notification only to users who have not installed or seen it
  useEffect(() => {
    if (!introDone || isStandalonePwa || hasSeenPwaPrompt()) return;
    const timer = window.setTimeout(() => {
      setShowOneTimeInstallNotif(true);
      markPwaPromptSeen();
      triggerSilentPulse();
    }, 900);
    return () => window.clearTimeout(timer);
  }, [introDone, isStandalonePwa]);

  const effectivePage: ActivePage = useMemo(() => {
    if (!currentUser) return 'dashboard';
    return canAccessPage(activePage, currentRole, hasPermission) ? activePage : 'dashboard';
  }, [activePage, currentRole, currentUser, hasPermission]);

  const handleInstallPwa = async () => {
    markPwaPromptSeen();
    setShowOneTimeInstallNotif(false);
    if (!deferredPrompt) {
      notify({
        title: 'Install from Browser Bar',
        message: 'Click the Install icon on the right side of your Chrome or Edge address bar.',
        tone: 'info',
      });
      return;
    }
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
      }
    } catch {
      notify({
        title: 'Install from Browser Bar',
        message: 'Click the Install icon in your Chrome or Edge address bar.',
        tone: 'info',
      });
    }
  };

  const handleDismissInstallNotif = () => {
    markPwaPromptSeen();
    setShowOneTimeInstallNotif(false);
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
        <AppLayout activePage={effectivePage} onNavigate={setActivePage}>
          {effectivePage === 'dashboard' && <DashboardPage onNavigate={setActivePage} />}
          {effectivePage === 'attendance' && <AttendancePage />}
          {effectivePage === 'reports' && <ReportsPage onNavigate={setActivePage} />}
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
          {effectivePage === 'staff' && hasPermission('manage_staff_access') && (
            <StaffAccessPage />
          )}
          {effectivePage === 'vehicles' && <VehiclesKeysPage />}
          {effectivePage === 'sales' && <SalesLipaPolepolePage />}
          {effectivePage === 'expenses' && <ExpensesPage />}
          {effectivePage === 'settings' && hasPermission('manage_office_settings') && (
            <SettingsPage />
          )}
        </AppLayout>
      )}

      {/* One-time compact silent-vibrating PWA install notification (centered) */}
      {showOneTimeInstallNotif && !isStandalonePwa && (
        <div className="no-print fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[320px] max-w-[calc(100vw-2rem)] toast-vibrate bg-white border border-[#86EFAC] rounded-xl p-3 shadow-sm">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#DCFCE7] border border-[#BBF7D0] flex items-center justify-center shrink-0">
              <Download className="w-4 h-4 text-[#14532D]" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-semibold text-[#0F172A] leading-tight">
                  Install Bingwa Auto Hub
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
                Pin this office portal to your PC or phone for quick daily access.
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleInstallPwa}
                  className="px-3 py-1 rounded-lg bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-[11px] font-semibold cursor-pointer"
                >
                  Install App
                </button>
                <button
                  type="button"
                  onClick={handleDismissInstallNotif}
                  className="px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] text-[11px] font-medium cursor-pointer"
                >
                  Not Now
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
