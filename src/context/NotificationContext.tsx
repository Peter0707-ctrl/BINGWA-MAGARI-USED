import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type { AppNotification, NotificationTone, ToastItem } from '../types/app';
import { createId, getLocalTimeHm, getLocalTodayIso } from '../utils/formatters';

interface NotifyInput {
  title: string;
  message: string;
  tone?: NotificationTone;
  recordInHistory?: boolean;
}

interface NotificationContextValue {
  toasts: ToastItem[];
  notifications: AppNotification[];
  unreadCount: number;
  notify: (input: NotifyInput) => void;
  dismissToast: (id: string) => void;
  markAllRead: () => void;
  seedNotifications: (items: AppNotification[]) => void;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

function triggerSilentVibration() {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      // Silent haptic pulse — zero audio
      navigator.vibrate([85, 35, 85]);
    }
  } catch {
    // Safely ignore if unsupported by desktop browser
  }
}

export function NotificationProvider({
  initialNotifications = [],
  children,
}: {
  initialNotifications?: AppNotification[];
  children: ReactNode;
}) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>(initialNotifications);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback(
    ({ title, message, tone = 'info', recordInHistory = true }: NotifyInput) => {
      const id = createId('toast');
      triggerSilentVibration();

      setToasts((prev) => [...prev.slice(-2), { id, title, message, tone }]);

      if (recordInHistory) {
        const entry: AppNotification = {
          id: createId('notif'),
          title,
          message,
          tone,
          timestamp: `${getLocalTodayIso()} ${getLocalTimeHm()}`,
          read: false,
        };
        setNotifications((prev) => [entry, ...prev].slice(0, 30));
      }

      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4200);
    },
    []
  );

  const markAllRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const seedNotifications = useCallback((items: AppNotification[]) => {
    setNotifications(items);
  }, []);

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <NotificationContext.Provider
      value={{
        toasts,
        notifications,
        unreadCount,
        notify,
        dismissToast,
        markAllRead,
        seedNotifications,
      }}
    >
      {children}

      {/* Compact silent-vibrating toast stack (centered) */}
      <div
        aria-live="polite"
        className="no-print fixed top-4 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 w-[320px] max-w-[calc(100vw-2rem)] pointer-events-none"
      >
        {toasts.map((toast) => {
          const borderStyle =
            toast.tone === 'success'
              ? 'border-[#86EFAC]'
              : toast.tone === 'warning'
              ? 'border-[#FDE68A]'
              : toast.tone === 'danger'
              ? 'border-[#FECACA]'
              : 'border-[#E2E8F0]';

          const accentBar =
            toast.tone === 'success'
              ? 'bg-[#4ADE80]'
              : toast.tone === 'warning'
              ? 'bg-[#F59E0B]'
              : toast.tone === 'danger'
              ? 'bg-[#EF4444]'
              : 'bg-[#86EFAC]';

          const Icon =
            toast.tone === 'success'
              ? CheckCircle2
              : toast.tone === 'warning' || toast.tone === 'danger'
              ? AlertCircle
              : Info;

          const iconColor =
            toast.tone === 'success'
              ? 'text-[#16A34A]'
              : toast.tone === 'warning'
              ? 'text-[#D97706]'
              : toast.tone === 'danger'
              ? 'text-[#DC2626]'
              : 'text-[#16A34A]';

          return (
            <div
              key={toast.id}
              className={`toast-vibrate pointer-events-auto relative overflow-hidden bg-white border ${borderStyle} rounded-xl px-3 py-2.5 flex items-start gap-2.5 shadow-sm`}
            >
              <span className={`w-1 self-stretch rounded-full shrink-0 ${accentBar}`} />
              <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[#0F172A] leading-tight">
                  {toast.title}
                </p>
                <p className="text-[11px] text-[#475569] leading-snug mt-0.5 break-words">
                  {toast.message}
                </p>
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Close notification"
                className="text-[#94A3B8] hover:text-[#0F172A] p-0.5 rounded cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </NotificationContext.Provider>
  );
}

export function useNotifications(): NotificationContextValue {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error('NotificationProvider is missing');
  }
  return ctx;
}
