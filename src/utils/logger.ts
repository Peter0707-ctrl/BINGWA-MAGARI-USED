export interface SystemErrorEntry {
  id: string;
  timestamp: string;
  level: 'warn' | 'error';
  context: string;
  message: string;
  detail?: string;
}

const MAX_LOG_ENTRIES = 100;
const recentLogs: SystemErrorEntry[] = [];
const errorListeners = new Set<(entry: SystemErrorEntry) => void>();
let globalHandlersInstalled = false;

function formatErrorDetail(err: unknown): string | undefined {
  if (err === undefined || err === null) return undefined;
  if (err instanceof Error) return err.stack || err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function recordEntry(
  level: 'warn' | 'error',
  context: string,
  message: string,
  err?: unknown
): SystemErrorEntry {
  const entry: SystemErrorEntry = {
    id: `err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    level,
    context,
    message,
    detail: formatErrorDetail(err),
  };
  recentLogs.unshift(entry);
  if (recentLogs.length > MAX_LOG_ENTRIES) {
    recentLogs.length = MAX_LOG_ENTRIES;
  }
  if (level === 'error') {
    console.error(`[Bingwa:${context}] ${message}`, err ?? '');
  } else {
    console.warn(`[Bingwa:${context}] ${message}`, err ?? '');
  }
  errorListeners.forEach((fn) => fn(entry));
  return entry;
}

export function logWarn(context: string, message: string, err?: unknown): SystemErrorEntry {
  return recordEntry('warn', context, message, err);
}

export function logError(context: string, message: string, err?: unknown): SystemErrorEntry {
  return recordEntry('error', context, message, err);
}

export function getRecentSystemErrors(): readonly SystemErrorEntry[] {
  return recentLogs;
}

export function subscribeSystemErrors(listener: (entry: SystemErrorEntry) => void): () => void {
  errorListeners.add(listener);
  return () => {
    errorListeners.delete(listener);
  };
}

export function installGlobalErrorHandlers(): void {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;

  window.addEventListener('error', (event) => {
    logError(
      'WindowError',
      event.message || 'An unexpected application error occurred.',
      event.error
    );
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
        ? reason
        : 'An unexpected background operation failed.';
    logError('UnhandledRejection', msg, reason);
  });
}
