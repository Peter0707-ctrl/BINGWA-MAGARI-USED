import { Download, RefreshCw } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useNotifications } from '../context/NotificationContext';
import { usePwaInstall } from '../utils/pwaInstall';
import {
  applyPwaUpdate,
  checkForPwaUpdate,
  usePwaUpdate,
} from '../utils/pwaUpdater';

const COPYRIGHT_YEARS = `2026–${Math.max(2027, new Date().getFullYear())}`;

export function AppFooter() {
  const { t } = useLanguage();
  const { notify } = useNotifications();
  const { isInstalled, installApp } = usePwaInstall();
  const { updateAvailable, checking, updating, statusMessage } = usePwaUpdate();

  const handleInstallClick = async () => {
    const outcome = await installApp();
    if (outcome === 'accepted') {
      notify({
        title: 'App Installed',
        message: 'Bingwa Magari Used is now pinned to your desktop or home screen.',
        tone: 'success',
      });
    } else if (outcome === 'ios') {
      notify({
        title: 'Add to Home Screen',
        message: 'Tap Share in Safari, then choose "Add to Home Screen".',
        tone: 'info',
      });
    } else if (outcome === 'manual') {
      notify({
        title: 'Install App',
        message: 'Click the Install App icon in your browser address bar to save on this PC.',
        tone: 'info',
      });
    }
  };

  return (
    <footer className="no-print w-full mt-auto pt-6 pb-5 px-3 sm:px-6 border-t border-[#E2E8F0] bg-[#F8FAFC]">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#64748B]">
        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 text-center sm:text-left">
          <span className="font-semibold text-[#334155]">
            Bingwa Wa Magari Used
          </span>
          <span aria-hidden="true">•</span>
          <span>Magomeni, Dar es Salaam, Tanzania</span>
        </div>
        <div className="flex flex-wrap items-center justify-center sm:justify-end gap-x-2 gap-y-1 text-center sm:text-right">
          <span>{t('footer_portal')}</span>
          <span aria-hidden="true">•</span>
          <span>&copy; {COPYRIGHT_YEARS} {t('footer_rights')}</span>
          {!isInstalled && (
            <>
              <span aria-hidden="true">•</span>
              <button
                type="button"
                onClick={() => void handleInstallClick()}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-[#DCFCE7] border border-[#86EFAC] hover:bg-[#BBF7D0] text-[#14532D] text-[11px] font-bold cursor-pointer transition-colors"
              >
                <Download className="w-3 h-3" />
                Install App
              </button>
            </>
          )}
          <span aria-hidden="true">•</span>
          <button
            type="button"
            disabled={checking || updating}
            onClick={() => {
              if (updateAvailable) {
                void applyPwaUpdate();
              } else {
                void checkForPwaUpdate(true);
              }
            }}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
              updateAvailable
                ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#14532D] hover:bg-[#BBF7D0]'
                : 'bg-white border-[#E2E8F0] text-[#475569] hover:border-[#86EFAC] hover:text-[#14532D]'
            }`}
          >
            <RefreshCw
              className={`w-3 h-3 ${checking || updating ? 'animate-spin' : ''}`}
            />
            {updating
              ? 'Updating...'
              : updateAvailable
              ? 'Update Now'
              : checking
              ? 'Checking...'
              : statusMessage || 'Check Update'}
          </button>
        </div>
      </div>
    </footer>
  );
}
