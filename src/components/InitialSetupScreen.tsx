import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Building2,
  Compass,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { BINGWA_YARD_LOCATION, requestCurrentCoordinates } from '../utils/geofence';
import { validatePasswordStrength } from '../utils/security';
import { isValidEmail, isValidPhone } from '../utils/validation';
import { AppFooter } from './AppFooter';
import { LanguageSwitch } from './LanguageSwitch';

export function InitialSetupScreen() {
  const { initializeWorkspace } = useApp();

  const [officeName, setOfficeName] = useState<string>(BINGWA_YARD_LOCATION.name);
  const [officeAddress, setOfficeAddress] = useState<string>(BINGWA_YARD_LOCATION.address);
  const [officeLat, setOfficeLat] = useState<string>(BINGWA_YARD_LOCATION.lat.toFixed(6));
  const [officeLng, setOfficeLng] = useState<string>(BINGWA_YARD_LOCATION.lng.toFixed(6));
  const [officeRadius, setOfficeRadius] = useState<string>(String(BINGWA_YARD_LOCATION.boundaryMeters));
  const [pinningGps, setPinningGps] = useState(false);

  const [directorName, setDirectorName] = useState('');
  const [directorEmail, setDirectorEmail] = useState('');
  const [directorPhone, setDirectorPhone] = useState('');
  const [directorUsername, setDirectorUsername] = useState('');
  const [directorPassword, setDirectorPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handlePinGps = async () => {
    setPinningGps(true);
    setErrorMessage(null);
    try {
      const coords = await requestCurrentCoordinates();
      setOfficeLat(coords.lat.toFixed(6));
      setOfficeLng(coords.lng.toFixed(6));
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Could not capture GPS coordinates. You can enter or pin them later in Office Settings.'
      );
    } finally {
      setPinningGps(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!officeName.trim() || !officeAddress.trim()) {
      setErrorMessage('Enter your office / yard name and physical address.');
      return;
    }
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

    const latNum = Number(officeLat);
    const lngNum = Number(officeLng);
    const radiusNum = Math.max(15, Math.min(500, Number(officeRadius) || 50));
    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
      setErrorMessage('GPS latitude and longitude must be valid numbers.');
      return;
    }

    setSubmitting(true);
    const result = await initializeWorkspace({
      officeName: officeName.trim(),
      officeAddress: officeAddress.trim(),
      officeLat: latNum,
      officeLng: lngNum,
      officeRadiusMeters: radiusNum,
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
        <div className="w-full max-w-2xl bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 space-y-6">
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
                  Office Setup
                </span>
                <h1 className="text-xl font-bold text-[#0F172A] leading-tight mt-0.5">
                  Set Up Your Workspace
                </h1>
              </div>
            </div>
            <LanguageSwitch />
          </div>

          <p className="text-xs text-[#475569] leading-relaxed">
            Register your office yard and Director account below to get started.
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
            {/* Section 1: Office / Yard Setup */}
            <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-[#16A34A]" />
                  1. Primary Office / Yard Details
                </p>
                <button
                  type="button"
                  disabled={pinningGps}
                  onClick={() => void handlePinGps()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#BBF7D0] hover:bg-[#F0FDF4] text-[#14532D] text-[11px] font-semibold cursor-pointer"
                >
                  <Compass className="w-3.5 h-3.5" />
                  {pinningGps ? 'Pinning GPS...' : 'Use Current GPS'}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Office / Yard Name *
                  </label>
                  <input
                    required
                    type="text"
                    value={officeName}
                    onChange={(e) => setOfficeName(e.target.value)}
                    placeholder="e.g. Bingwa Magari Used"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Physical Address *
                  </label>
                  <input
                    required
                    type="text"
                    value={officeAddress}
                    onChange={(e) => setOfficeAddress(e.target.value)}
                    placeholder="e.g. Morogoro Rd, Magomeni Mapipa, Dar es Salaam"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                    Latitude
                  </label>
                  <input
                    type="text"
                    value={officeLat}
                    onChange={(e) => setOfficeLat(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                    Longitude
                  </label>
                  <input
                    type="text"
                    value={officeLng}
                    onChange={(e) => setOfficeLng(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                    Yard Boundary (m — L &amp; W)
                  </label>
                  <input
                    type="number"
                    min={15}
                    max={500}
                    value={officeRadius}
                    onChange={(e) => setOfficeRadius(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-xs tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* Section 2: Primary Director Account */}
            <div className="p-4 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] space-y-3">
              <p className="text-xs font-bold text-[#052E16] inline-flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-[#16A34A]" />
                2. Director / Boss Account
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
                    value={directorUsername}
                    onChange={(e) => setDirectorUsername(e.target.value)}
                    placeholder="Defaults to email"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                      className="w-full px-3 pr-9 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Confirm Password *
                  </label>
                  <input
                    required
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 px-4 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-60 text-[#052E16] font-bold text-sm transition-colors cursor-pointer flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              {submitting ? 'Setting up...' : 'Create Account & Launch Portal'}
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
