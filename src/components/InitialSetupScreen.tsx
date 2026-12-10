import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { BINGWA_YARD_LOCATION } from '../utils/geofence';
import { validatePasswordStrength } from '../utils/security';
import { isValidEmail, isValidPhone } from '../utils/validation';
import { AppFooter } from './AppFooter';
import { LanguageSwitch } from './LanguageSwitch';

export function InitialSetupScreen() {
  const { initializeWorkspace } = useApp();

  const [directorName, setDirectorName] = useState('');
  const [directorEmail, setDirectorEmail] = useState('');
  const [directorPhone, setDirectorPhone] = useState('');
  const [directorUsername, setDirectorUsername] = useState('');
  const [directorPassword, setDirectorPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!directorName.trim()) {
      setErrorMessage('Enter the Director full name.');
      return;
    }
    if (!isValidEmail(directorEmail)) {
      setErrorMessage('Enter a valid Director email address.');
      return;
    }
    if (!isValidPhone(directorPhone)) {
      setErrorMessage('Enter a valid phone number (e.g. +255 7XX XXX XXX).');
      return;
    }
    const pwCheck = validatePasswordStrength(directorPassword);
    if (!pwCheck.ok) {
      setErrorMessage(pwCheck.reason || 'Choose a stronger password.');
      return;
    }
    if (directorPassword !== confirmPassword) {
      setErrorMessage('Passwords do not match. Re-enter both fields carefully.');
      return;
    }

    setSubmitting(true);
    const result = await initializeWorkspace({
      officeName: BINGWA_YARD_LOCATION.name,
      officeAddress: BINGWA_YARD_LOCATION.address,
      officeLat: BINGWA_YARD_LOCATION.lat,
      officeLng: BINGWA_YARD_LOCATION.lng,
      officeRadiusMeters: BINGWA_YARD_LOCATION.boundaryMeters,
      directorFullName: directorName.trim(),
      directorEmail: directorEmail.trim().toLowerCase(),
      directorPhone: directorPhone.trim(),
      directorUsername: directorUsername.trim().toLowerCase() || undefined,
      directorPassword: directorPassword.trim(),
    });
    setSubmitting(false);

    if (!result.ok) {
      setErrorMessage(result.message || 'Could not initialize workspace. Please try again.');
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-between p-4 sm:p-6">
      <div className="flex-1 flex items-center justify-center">
        <div className="w-full max-w-xl bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 space-y-6 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <img
                src="/bingwa-logo.png"
                alt="Bingwa Wa Magari Used"
                className="w-12 h-12 rounded-xl object-contain border border-[#E2E8F0] bg-white p-0.5"
              />
              <div>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#14532D] text-[10px] font-bold">
                  <ShieldCheck className="w-3 h-3" />
                  Bingwa Magari Used
                </span>
                <h1 className="text-xl font-bold text-[#0F172A] leading-tight mt-0.5">
                  Create Director Account
                </h1>
              </div>
            </div>
            <LanguageSwitch />
          </div>

          <p className="text-xs text-[#475569] leading-relaxed">
            Set up the Director / Boss account below to launch the Bingwa Magari Used portal.
          </p>

          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl bg-[#FEE2E2] border border-[#FECACA] px-4 py-3 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-[#991B1B] mt-0.5 shrink-0" />
              <p className="text-xs font-medium text-[#991B1B] leading-relaxed">{errorMessage}</p>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
            <div className="p-4 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] space-y-3">
              <p className="text-xs font-bold text-[#052E16] inline-flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-[#16A34A]" />
                Director / Boss Account
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Full Name *
                  </label>
                  <input
                    required
                    type="text"
                    value={directorName}
                    onChange={(e) => setDirectorName(e.target.value)}
                    placeholder="e.g. Director Full Name"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Phone Number *
                  </label>
                  <input
                    required
                    type="tel"
                    value={directorPhone}
                    onChange={(e) => setDirectorPhone(e.target.value)}
                    placeholder="+255 7XX XXX XXX"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Work Email *
                  </label>
                  <input
                    required
                    type="email"
                    autoComplete="email"
                    value={directorEmail}
                    onChange={(e) => setDirectorEmail(e.target.value)}
                    placeholder="director@company.co.tz"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Login Username (Optional)
                  </label>
                  <input
                    type="text"
                    autoComplete="username"
                    value={directorUsername}
                    onChange={(e) => setDirectorUsername(e.target.value)}
                    placeholder="Defaults to email"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Strong Password (Min 8 chars, letters + digits) *
                  </label>
                  <div className="relative">
                    <input
                      required
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={directorPassword}
                      onChange={(e) => setDirectorPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="w-full pl-3 pr-9 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((p) => !p)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Confirm Password *
                  </label>
                  <div className="relative">
                    <input
                      required
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full pl-3 pr-9 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((p) => !p)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 px-4 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-50 text-[#052E16] font-bold text-sm transition-colors cursor-pointer flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              {submitting ? 'Creating Account...' : 'Create Account & Launch Portal'}
            </button>
          </form>
        </div>
      </div>

      <div className="mt-8">
        <AppFooter />
      </div>
    </div>
  );
}
