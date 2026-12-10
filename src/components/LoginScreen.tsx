import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useLanguage } from '../context/LanguageContext';
import { getDeviceFingerprint } from '../utils/fingerprint';
import { checkLoginRateLimit } from '../utils/security';
import { AppFooter } from './AppFooter';
import { LanguageSwitch } from './LanguageSwitch';
import { TypewriterText } from './TypewriterText';

interface LoginScreenProps {
  onReplayIntro?: () => void;
}

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        options: {
          sitekey: string;
          callback: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
          theme?: 'light' | 'dark' | 'auto';
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove?: (widgetId?: string) => void;
    };
  }
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function formatCountdown(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function LoginScreen(_props: LoginScreenProps) {
  const { loginWithCredentials, requestPasswordReset, turnstileSiteKey } = useApp();
  const { t } = useLanguage();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lockedSeconds, setLockedSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);

  // Non-Boss 2FA step state (never shown for Director/Boss accounts)
  const [twoFactorChallenge, setTwoFactorChallenge] = useState<{
    token: string;
    accountLabel: string;
  } | null>(null);
  const [totpCode, setTotpCode] = useState('');

  // Optional Cloudflare Turnstile state (only active when site key is configured on server)
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);
  const mountedAtRef = useRef<number>(0);

  // Record mount timestamp; only apply local browser lockout in offline mode
  // (when online server is active, server is authoritative so IT/Boss Unlock works immediately)
  useEffect(() => {
    mountedAtRef.current = Date.now();
    let cancelled = false;
    if (!turnstileSiteKey) {
      void getDeviceFingerprint().then((fp) => {
        if (cancelled) return;
        const check = checkLoginRateLimit('', fp);
        if (!check.allowed && check.retryAfterSeconds > 0 && !navigator.onLine) {
          setLockedSeconds(check.retryAfterSeconds);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [turnstileSiteKey]);

  // Load Cloudflare Turnstile only if configured via server env vars
  useEffect(() => {
    if (!turnstileSiteKey || twoFactorChallenge) return;
    let cancelled = false;

    const renderWidget = () => {
      if (cancelled || !turnstileContainerRef.current || !window.turnstile) return;
      if (turnstileWidgetIdRef.current) {
        try {
          window.turnstile.remove?.(turnstileWidgetIdRef.current);
        } catch {
          // Ignore remove error
        }
        turnstileWidgetIdRef.current = null;
      }
      turnstileContainerRef.current.innerHTML = '';
      turnstileWidgetIdRef.current = window.turnstile.render(turnstileContainerRef.current, {
        sitekey: turnstileSiteKey,
        theme: 'light',
        callback: (token) => setTurnstileToken(token),
        'expired-callback': () => setTurnstileToken(''),
        'error-callback': () => setTurnstileToken(''),
      });
    };

    if (window.turnstile) {
      renderWidget();
      return () => {
        cancelled = true;
      };
    }

    const scriptId = 'cf-turnstile-script';
    let script = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener('load', renderWidget);

    return () => {
      cancelled = true;
      script?.removeEventListener('load', renderWidget);
    };
  }, [turnstileSiteKey, twoFactorChallenge]);

  // Live countdown timer when system is locked after 4 failed attempts
  useEffect(() => {
    if (lockedSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockedSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockedSeconds]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (lockedSeconds > 0) return;
    setErrorMessage(null);
    setResetSuccess(null);

    if (twoFactorChallenge) {
      if (!totpCode.trim()) {
        setErrorMessage('Enter the 6-digit code from your authenticator app or a recovery code.');
        return;
      }
      setSubmitting(true);
      try {
        const result = await loginWithCredentials(identifier, '', {
          honeypot,
          challengeToken: twoFactorChallenge.token,
          totpCode: totpCode.trim(),
        });
        if (!result.ok) {
          if (result.lockedSeconds && result.lockedSeconds > 0) {
            setLockedSeconds(result.lockedSeconds);
          }
          setErrorMessage(result.reason || 'Invalid verification code.');
          setTotpCode('');
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!identifier.trim() || !password.trim()) {
      setErrorMessage('Enter both your username (or email/phone) and password.');
      return;
    }

    if (turnstileSiteKey && !turnstileToken) {
      setErrorMessage('Please complete the verification check below before signing in.');
      return;
    }

    // Silent minimum human timing check against scripted instant bot submissions
    if (mountedAtRef.current > 0 && Date.now() - mountedAtRef.current < 350) {
      setErrorMessage('Please wait a moment and try signing in again.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await loginWithCredentials(identifier, password, {
        honeypot,
        turnstileToken: turnstileToken || undefined,
      });
      if (!result.ok) {
        if (result.requiresTwoFactor && result.challengeToken) {
          setTwoFactorChallenge({
            token: result.challengeToken,
            accountLabel: result.accountLabel || identifier,
          });
          setTotpCode('');
          setPassword('');
          return;
        }
        if (result.lockedSeconds && result.lockedSeconds > 0) {
          setLockedSeconds(result.lockedSeconds);
        }
        const reasonText = result.reason || 'Invalid username or password.';
        setErrorMessage(reasonText);
        // On weak/unstable internet errors, keep typed password so user can tap Sign In again without retyping
        if (!reasonText.toLowerCase().includes('internet') && !reasonText.toLowerCase().includes('temporarily busy')) {
          setPassword('');
        }
        if (turnstileWidgetIdRef.current && window.turnstile) {
          window.turnstile.reset(turnstileWidgetIdRef.current);
          setTurnstileToken('');
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestReset = async () => {
    setErrorMessage(null);
    setResetSuccess(null);
    if (!identifier.trim()) {
      setErrorMessage('Enter your username, email, or phone above first, then click Forgot Password.');
      return;
    }
    const res = await requestPasswordReset(identifier, honeypot);
    if (res.ok) {
      setResetSuccess(res.message);
    } else {
      setErrorMessage(res.message);
    }
  };

  const isLocked = lockedSeconds > 0;

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-between p-4 sm:p-6">
      <div className="flex-1 flex items-center justify-center">
        <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="flex items-center justify-between gap-3 mb-6">
            <div className="flex items-center gap-3">
              <img
                src="/bingwa-logo.png"
                alt="Bingwa Wa Magari Used"
                className="w-12 h-12 rounded-xl object-contain border border-[#E2E8F0] bg-white p-0.5"
              />
              <div>
                <h1 className="text-xl font-bold text-[#0F172A] leading-tight">
                  Bingwa Magari Used
                </h1>
                <p className="text-xs text-[#64748B]">{t('login_portal_sub')}</p>
              </div>
            </div>
            <LanguageSwitch />
          </div>

          <div className="mb-6">
            <h2 className="text-lg font-semibold text-[#0F172A] min-h-[28px]">
              {twoFactorChallenge ? (
                'Authenticator Verification'
              ) : (
                <TypewriterText
                  text={`${
                    getGreeting() === 'Good morning'
                      ? t('greet_morning')
                      : getGreeting() === 'Good afternoon'
                      ? t('greet_afternoon')
                      : t('greet_evening')
                  } — ${t('login_heading_suffix')}`}
                />
              )}
            </h2>
            <p className="text-sm text-[#475569] mt-1">
              {twoFactorChallenge
                ? `Enter the 6-digit code from your authenticator app for ${twoFactorChallenge.accountLabel}.`
                : t('login_subtitle')}
            </p>
          </div>

          {isLocked && (
            <div
              role="alert"
              className="mb-4 rounded-xl bg-[#FEE2E2] border border-[#FCA5A5] px-4 py-3.5 flex items-start gap-2.5"
            >
              <Lock className="w-4 h-4 text-[#991B1B] mt-0.5 shrink-0" />
              <div className="text-xs text-[#991B1B] leading-relaxed">
                <p className="font-bold">Sign-In Temporarily Locked</p>
                <p className="mt-0.5">
                  Too many incorrect attempts. Try again in{' '}
                  <strong className="tabular-nums">{formatCountdown(lockedSeconds)}</strong> or contact IT Support.
                </p>
              </div>
            </div>
          )}

          {!isLocked && errorMessage && (
            <div
              role="alert"
              className="mb-4 rounded-xl bg-[#FEE2E2] border border-[#FECACA] px-4 py-3 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-[#991B1B] mt-0.5 shrink-0" />
              <p className="text-xs font-medium text-[#991B1B] leading-relaxed">{errorMessage}</p>
            </div>
          )}

          {resetSuccess && (
            <div
              role="status"
              className="mb-4 rounded-xl bg-[#DCFCE7] border border-[#BBF7D0] px-4 py-3 flex items-start gap-2.5"
            >
              <CheckCircle2 className="w-4 h-4 text-[#15803D] mt-0.5 shrink-0" />
              <p className="text-xs font-medium text-[#14532D] leading-relaxed">{resetSuccess}</p>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {/* Hidden anti-bot honeypot field (never visible to real users) */}
            <div
              aria-hidden="true"
              style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, overflow: 'hidden' }}
            >
              <label htmlFor="company-website-field">Website</label>
              <input
                id="company-website-field"
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
              />
            </div>

            {twoFactorChallenge ? (
              <>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1.5">
                    6-Digit Authenticator Code (or Recovery Code)
                  </label>
                  <div className="relative">
                    <ShieldCheck className="w-4 h-4 text-[#16A34A] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      autoFocus
                      disabled={isLocked}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="123456 or XXXX-XXXX"
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-white border border-[#E2E8F0] focus:border-[#22C55E] focus:outline-none text-sm tracking-widest font-semibold text-[#0F172A] disabled:bg-[#F8FAFC] disabled:opacity-60"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || isLocked}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-50 text-[#052E16] font-semibold text-sm transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {isLocked
                    ? `Locked (${formatCountdown(lockedSeconds)})`
                    : submitting
                    ? 'Verifying...'
                    : 'Verify & Sign In'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTwoFactorChallenge(null);
                    setTotpCode('');
                    setErrorMessage(null);
                  }}
                  className="w-full py-2 px-3 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-xs font-semibold text-[#475569] cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Sign In
                </button>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1.5">
                    {t('login_identifier')}
                  </label>
                  <input
                    type="text"
                    autoComplete="username"
                    disabled={isLocked}
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Username, work email, or phone number"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E2E8F0] focus:border-[#22C55E] focus:outline-none text-sm text-[#0F172A] disabled:bg-[#F8FAFC] disabled:opacity-60"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-semibold text-[#334155]">
                      {t('login_password')}
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleRequestReset()}
                      className="text-[11px] font-semibold text-[#15803D] hover:underline cursor-pointer"
                    >
                      {t('login_forgot')}
                    </button>
                  </div>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      disabled={isLocked}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-white border border-[#E2E8F0] focus:border-[#22C55E] focus:outline-none text-sm text-[#0F172A] disabled:bg-[#F8FAFC] disabled:opacity-60"
                    />
                    <button
                      type="button"
                      disabled={isLocked}
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer disabled:opacity-40"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {turnstileSiteKey && (
                  <div className="flex justify-center pt-1">
                    <div ref={turnstileContainerRef} />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || isLocked}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-50 text-[#052E16] font-semibold text-sm transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  {isLocked
                    ? `Locked (${formatCountdown(lockedSeconds)})`
                    : submitting
                    ? 'Signing in...'
                    : t('login_submit')}
                </button>
              </>
            )}
          </form>
        </div>
      </div>

      <div className="mt-8">
        <AppFooter />
      </div>
    </div>
  );
}
