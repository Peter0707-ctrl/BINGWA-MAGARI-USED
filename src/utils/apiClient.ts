import { getDeviceFingerprint, getDeviceSummaryLabel } from './fingerprint';
import { logWarn } from './logger';

const SERVER_SESSION_FLAG_KEY = 'bingwa_server_session_active_v1';
const LEGACY_TOKEN_KEY = 'bingwa_server_auth_token_v1';
const DEFAULT_TIMEOUT_MS = 15_000;

export interface ApiResult<T = unknown> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

/**
 * Same-origin browser sessions authenticate via an HttpOnly, SameSite=Strict cookie
 * set by server/index.mjs so JavaScript (and any potential XSS) cannot read the raw secret.
 * We store only a non-sensitive boolean indicator in sessionStorage.
 */
export function hasActiveServerSession(): boolean {
  try {
    return sessionStorage.getItem(SERVER_SESSION_FLAG_KEY) === '1';
  } catch (err) {
    logWarn('ApiClient', 'Unable to read server session flag', err);
    return false;
  }
}

export function setActiveServerSession(active: boolean): void {
  try {
    // Always purge any legacy raw token key from sessionStorage
    sessionStorage.removeItem(LEGACY_TOKEN_KEY);
    if (active) {
      sessionStorage.setItem(SERVER_SESSION_FLAG_KEY, '1');
    } else {
      sessionStorage.removeItem(SERVER_SESSION_FLAG_KEY);
    }
  } catch (err) {
    logWarn('ApiClient', 'Unable to update server session flag', err);
  }
}

// Backwards-compatible aliases kept internal so existing call sites stay minimal
export function getStoredServerToken(): string | null {
  return hasActiveServerSession() ? 'cookie-session' : null;
}

export function setStoredServerToken(token: string | null): void {
  setActiveServerSession(Boolean(token));
}

export function resolveApiBaseUrl(explicitBase?: string): string {
  if (explicitBase && explicitBase.trim()) {
    return explicitBase.trim().replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.location.origin.startsWith('http')) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return '';
}

export async function apiRequest<T = unknown>(
  baseUrl: string,
  endpoint: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: unknown;
    token?: string | null;
    timeoutMs?: number;
  } = {}
): Promise<ApiResult<T>> {
  const { method = 'GET', body, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const base = resolveApiBaseUrl(baseUrl);
  const url = `${base}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const fingerprint = await getDeviceFingerprint();
    const headers: Record<string, string> = {
      'X-Device-Fingerprint': fingerprint,
      'X-Device-Label': getDeviceSummaryLabel(),
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    // Only send explicit Authorization header for external API tokens (same-origin uses HttpOnly cookie)
    if (
      typeof options.token === 'string' &&
      options.token.trim() &&
      options.token !== 'cookie-session'
    ) {
      headers.Authorization = `Bearer ${options.token.trim()}`;
    }

    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      signal: controller.signal,
      cache: 'no-store',
    });

    const ct = res.headers.get('content-type') || '';
    let parsed: Record<string, unknown> | undefined;
    if (ct.includes('application/json')) {
      parsed = (await res.json()) as Record<string, unknown>;
    }

    if (!res.ok) {
      const serverErr =
        typeof parsed?.error === 'string' && parsed.error
          ? parsed.error
          : `Request failed with HTTP ${res.status}.`;
      return { ok: false, status: res.status, error: serverErr, data: parsed as T };
    }

    return { ok: true, status: res.status, data: parsed as T };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        status: 0,
        error: 'Server request timed out. Check your connection and try again.',
      };
    }
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Unable to reach the office server.',
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}
