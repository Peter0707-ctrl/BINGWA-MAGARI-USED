import { getDeviceFingerprint, getDeviceSummaryLabel } from './fingerprint';
import { logWarn } from './logger';

const AUTH_TOKEN_KEY = 'bingwa_server_auth_token_v1';
const DEFAULT_TIMEOUT_MS = 15_000;

export interface ApiResult<T = unknown> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

export function getStoredServerToken(): string | null {
  try {
    return sessionStorage.getItem(AUTH_TOKEN_KEY);
  } catch (err) {
    logWarn('ApiClient', 'Unable to read session auth token', err);
    return null;
  }
}

export function setStoredServerToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(AUTH_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } catch (err) {
    logWarn('ApiClient', 'Unable to store session auth token', err);
  }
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
  const authToken = options.token !== undefined ? options.token : getStoredServerToken();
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
    if (authToken && authToken.trim()) {
      headers.Authorization = `Bearer ${authToken.trim()}`;
    }

    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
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
