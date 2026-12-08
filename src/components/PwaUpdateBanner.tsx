import { useEffect, useRef } from 'react';
import { RefreshCw, X } from 'lucide-react';
import {
  applyPwaUpdate,
  dismissPwaUpdateBanner,
  usePwaUpdate,
} from '../utils/pwaUpdater';

export function PwaUpdateBanner() {
  const { updateAvailable, dismissed, updating } = usePwaUpdate();
  const pulsedRef = useRef(false);

  const visible = updateAvailable && !dismissed;

  useEffect(() => {
    if (visible && !pulsedRef.current) {
      pulsedRef.current = true;
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate([60, 30, 60]);
        }
      } catch {
        // Ignore if unsupported
      }
    }
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print fixed bottom-3 inset-x-3 sm:inset-x-auto sm:bottom-4 sm:right-4 z-50 sm:w-[320px] toast-vibrate bg-white border border-[#86EFAC] rounded-2xl p-3.5 shadow-lg"
    >
      <div className="flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-xl bg-[#DCFCE7] border border-[#BBF7D0] flex items-center justify-center shrink-0">
          <RefreshCw
            className={`w-4 h-4 text-[#14532D] ${updating ? 'animate-spin' : ''}`}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-bold text-[#0F172A] leading-tight">
              New Update Available
            </p>
            {!updating && (
              <button
                type="button"
                onClick={dismissPwaUpdateBanner}
                aria-label="Dismiss update notification"
                className="text-[#94A3B8] hover:text-[#0F172A] p-0.5 rounded cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <p className="text-[11px] text-[#475569] mt-0.5 leading-snug">
            A new update is ready. Click Update Now to refresh.
          </p>
          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              disabled={updating}
              onClick={() => void applyPwaUpdate()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-60 text-[#052E16] text-[11px] font-bold cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-3 h-3 ${updating ? 'animate-spin' : ''}`} />
              {updating ? 'Updating...' : 'Update Now'}
            </button>
            {!updating && (
              <button
                type="button"
                onClick={dismissPwaUpdateBanner}
                className="px-2.5 py-1.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] hover:bg-[#F1F5F9] text-[#475569] text-[11px] font-semibold cursor-pointer transition-colors"
              >
                Later
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
