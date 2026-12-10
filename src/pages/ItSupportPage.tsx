import { useState, type FormEvent } from 'react';
import {
  Compass,
  Copy,
  KeyRound,
  MapPin,
  MonitorCheck,
  RefreshCw,
  ShieldPlus,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import { AdminSecurityPanel } from '../components/AdminSecurityPanel';
import { StatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import { PERMISSION_LABELS } from '../config/systemDefaults';
import type { ItAsset, PermissionKey, StaffMember } from '../types/app';
import { requestCurrentCoordinates } from '../utils/geofence';
import { logWarn } from '../utils/logger';
import { generateStrongPassword } from '../utils/security';

function generateTempPassword(): string {
  return generateStrongPassword(12);
}

interface ItSupportPageProps {
  section?: 'accounts' | 'support' | 'roles';
}

export function ItSupportPage({ section = 'support' }: ItSupportPageProps) {
  const {
    currentUser,
    offices,
    staff,
    roles,
    itTickets,
    itAssets,
    addItTicket,
    updateItTicketStatus,
    addItAsset,
    updateItAssetCondition,
    addStaffMember,
    addRoleDefinition,
    resetStaffPassword,
    updateOfficeGeofence,
  } = useApp();
  const { notify } = useNotifications();

  const [showCreateUserForm, setShowCreateUserForm] = useState(false);
  const [showNewRoleForm, setShowNewRoleForm] = useState(false);
  const [showLocationPanel, setShowLocationPanel] = useState(false);
  const [pinningId, setPinningId] = useState<string | null>(null);
  const [resetSearch, setResetSearch] = useState('');
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDept, setNewRoleDept] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');
  const [newRolePerms, setNewRolePerms] = useState<PermissionKey[]>(['view_dashboard']);
  const [acctName, setAcctName] = useState('');
  const [usernameSource, setUsernameSource] = useState<'email' | 'phone'>('email');
  const [acctRoleId, setAcctRoleId] = useState(
    roles.find((r) => r.id === 'role-sales')?.id || roles[0]?.id || ''
  );
  const [acctOfficeId, setAcctOfficeId] = useState(offices[0]?.id || '');
  const [acctPhone, setAcctPhone] = useState('');
  const [acctEmail, setAcctEmail] = useState('');
  const [acctPassword, setAcctPassword] = useState(() => generateTempPassword());
  const [issuedCredentials, setIssuedCredentials] = useState<{
    fullName: string;
    roleName: string;
    username: string;
    password: string;
  } | null>(null);

  // Password Reset modal/inline state
  const [resetTarget, setResetTarget] = useState<StaffMember | null>(null);
  const [newResetPassword, setNewResetPassword] = useState(() =>
    generateTempPassword()
  );

  const [showTicketForm, setShowTicketForm] = useState(false);
  const [newTicketTopic, setNewTicketTopic] = useState('');
  const [newTicketNote, setNewTicketNote] = useState('');

  const [showAssetForm, setShowAssetForm] = useState(false);
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] =
    useState<ItAsset['category']>('PC / Laptop');
  const [assetSerial, setAssetSerial] = useState('');

  const activeStaff = staff.filter((s) => s.status === 'Active');
  const pendingResetStaff = activeStaff.filter((s) =>
    Boolean(s.passwordResetRequestedAt)
  );
  const provisionableRoles = roles.filter((r) => r.id !== 'role-boss');

  const computedUsername =
    usernameSource === 'phone'
      ? acctPhone.trim().replace(/\s+/g, '') || acctEmail.trim().toLowerCase()
      : acctEmail.trim().toLowerCase() || acctPhone.trim().replace(/\s+/g, '');

  const handleCreateAccount = async (e: FormEvent) => {
    e.preventDefault();
    if (!acctName.trim() || (!acctEmail.trim() && !acctPhone.trim())) {
      notify({
        title: 'Missing Details',
        message: 'Enter full name and either email address or phone number (used as login username).',
        tone: 'warning',
      });
      return;
    }

    const created = await addStaffMember({
      fullName: acctName,
      username: computedUsername,
      roleId: acctRoleId,
      officeId: acctOfficeId,
      phone: acctPhone,
      email: acctEmail,
      pin: acctPassword.trim() || generateTempPassword(),
    });

    if (!created) return;
    const roleObj = roles.find((r) => r.id === created.staff.roleId);
    setIssuedCredentials({
      fullName: created.staff.fullName,
      roleName: created.staff.deskLabel || roleObj?.name || 'Staff',
      username: created.staff.username || created.staff.email,
      password: created.issuedPassword,
    });

    setAcctName('');
    setAcctPhone('');
    setAcctEmail('');
    setAcctPassword(generateTempPassword());
    setShowCreateUserForm(false);
  };

  const handleCreateCustomRole = (e: FormEvent) => {
    e.preventDefault();
    if (!newRoleName.trim() || !newRoleDept.trim()) {
      notify({
        title: 'Missing Role Details',
        message: 'Enter role name and department.',
        tone: 'warning',
      });
      return;
    }
    const createdRole = addRoleDefinition({
      name: newRoleName,
      department: newRoleDept,
      description: newRoleDesc,
      permissions: newRolePerms,
    });
    if (createdRole) {
      setAcctRoleId(createdRole.id);
    }
    setNewRoleName('');
    setNewRoleDept('');
    setNewRoleDesc('');
    setNewRolePerms(['view_dashboard']);
    setShowNewRoleForm(false);
  };

  const handleConfirmReset = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget || !newResetPassword.trim()) return;
    const res = await resetStaffPassword(resetTarget.id, newResetPassword);
    if (!res.ok) return;
    const roleObj = roles.find((r) => r.id === resetTarget.roleId);
    setIssuedCredentials({
      fullName: resetTarget.fullName,
      roleName: roleObj?.name || 'Staff',
      username: resetTarget.username || resetTarget.email,
      password: newResetPassword.trim(),
    });
    setResetTarget(null);
    setNewResetPassword(generateTempPassword());
  };

  const handleCopyCredentials = async () => {
    if (!issuedCredentials) return;
    const text = [
      `Bingwa Magari Used — Login Credentials`,
      `Name: ${issuedCredentials.fullName}`,
      `Role: ${issuedCredentials.roleName}`,
      `Username: ${issuedCredentials.username}`,
      `Password: ${issuedCredentials.password}`,
    ].join('\n');
    try {
      if (!navigator.clipboard) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(text);
      notify({
        title: 'Credentials Copied',
        message: `One-time login details for ${issuedCredentials.fullName} copied.`,
        tone: 'success',
        recordInHistory: false,
      });
    } catch (err) {
      logWarn('Clipboard', 'Failed to copy issued credentials', err);
      notify({
        title: 'Copy Manually',
        message: 'Browser blocked automatic clipboard access. Copy the login details from the banner.',
        tone: 'warning',
        recordInHistory: false,
      });
    }
  };

  const handleCreateTicket = () => {
    if (!newTicketTopic.trim()) return;
    addItTicket({
      officeId: currentUser?.officeId || offices[0]?.id || '',
      deviceOrTopic: newTicketTopic,
      note: newTicketNote || 'Logged in IT Support portal',
    });
    setNewTicketTopic('');
    setNewTicketNote('');
    setShowTicketForm(false);
  };

  const handleAddAsset = () => {
    if (!assetName.trim() || !assetSerial.trim()) return;
    addItAsset({
      name: assetName,
      category: assetCategory,
      serialOrTag: assetSerial,
      officeId: currentUser?.officeId || offices[0]?.id || '',
    });
    setAssetName('');
    setAssetSerial('');
    setShowAssetForm(false);
  };

  const handlePinCurrentLocation = async (officeId: string) => {
    setPinningId(officeId);
    try {
      const coords = await requestCurrentCoordinates();
      updateOfficeGeofence(officeId, { lat: coords.lat, lng: coords.lng });
      notify({
        title: 'Office Coordinates Captured',
        message: `Saved ${coords.lat}, ${coords.lng} (±${coords.accuracyMeters}m accuracy).`,
        tone: 'success',
      });
    } catch (err) {
      notify({
        title: 'Location Capture Paused',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to read current location. You can paste Google Maps coordinates manually.',
        tone: 'warning',
      });
    } finally {
      setPinningId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
        <h1 className="text-lg font-bold text-[#0F172A]">
          {section === 'accounts'
            ? 'Reset Password'
            : section === 'roles'
            ? 'Create New Role'
            : 'IT Support & Assets'}
        </h1>
        <p className="text-xs text-[#475569] mt-0.5">
          {section === 'accounts'
            ? 'Reset forgotten staff passwords and manage reset requests.'
            : section === 'roles'
            ? 'Create custom department roles and configure their permissions.'
            : 'Create user accounts, manage office GPS location, resolve tickets, and track hardware.'}
        </p>
      </div>

      {/* Roles Creation Section (Own Sidebar Page) */}
      {section === 'roles' && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldPlus className="w-4 h-4 text-[#16A34A]" />
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Department Roles ({roles.length})
                </h2>
                <p className="text-[11px] text-[#64748B]">
                  View existing roles or create a new role with custom permissions.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowNewRoleForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer shrink-0"
            >
              <ShieldPlus className="w-3.5 h-3.5" />
              {showNewRoleForm ? 'Cancel' : '+ Create New Role'}
            </button>
          </div>

          {showNewRoleForm && (
            <form
              onSubmit={handleCreateCustomRole}
              className="p-4 rounded-xl bg-[#F0FDF4] border border-[#86EFAC] space-y-3"
            >
              <p className="text-xs font-bold text-[#052E16]">
                Create New Role
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  required
                  type="text"
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  placeholder="Role Title (e.g. Clearing Agent)*"
                  className="px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs"
                />
                <input
                  required
                  type="text"
                  value={newRoleDept}
                  onChange={(e) => setNewRoleDept(e.target.value)}
                  placeholder="Department (e.g. Port Clearing)*"
                  className="px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs"
                />
                <input
                  type="text"
                  value={newRoleDesc}
                  onChange={(e) => setNewRoleDesc(e.target.value)}
                  placeholder="Short Role Description"
                  className="px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] text-xs"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-44 overflow-y-auto p-2 rounded-xl bg-white border border-[#DCFCE7]">
                {(Object.keys(PERMISSION_LABELS) as PermissionKey[])
                  .filter((p) => p !== 'approve_sales' && p !== 'manage_office_settings')
                  .map((perm) => (
                    <label
                      key={perm}
                      className="flex items-center gap-2 text-[11px] text-[#0F172A] cursor-pointer px-1.5 py-1"
                    >
                      <input
                        type="checkbox"
                        checked={newRolePerms.includes(perm)}
                        onChange={() =>
                          setNewRolePerms((prev) =>
                            prev.includes(perm)
                              ? prev.filter((x) => x !== perm)
                              : [...prev, perm]
                          )
                        }
                        className="accent-[#16A34A]"
                      />
                      <span>{PERMISSION_LABELS[perm].label}</span>
                    </label>
                  ))}
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer"
                >
                  Save New Role
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {roles.map((r) => (
              <div
                key={r.id}
                className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-[#0F172A]">{r.name}</p>
                  <StatusBadge variant={r.isCore ? 'neutral' : 'green'}>
                    {r.permissions.length} Permissions
                  </StatusBadge>
                </div>
                <p className="text-[11px] font-medium text-[#15803D]">{r.department}</p>
                {r.description && (
                  <p className="text-[11px] text-[#64748B]">{r.description}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Locked Accounts & Security Unlock Panel right at the top of IT Reset Password */}
      {section === 'accounts' && <AdminSecurityPanel />}

      {/* Reset Password Section (Own Sidebar Page) */}
      {section === 'accounts' && (
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#16A34A]" />
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Staff Password Resets ({activeStaff.length} Active)
              </h2>
              <p className="text-[11px] text-[#64748B]">
                Select any staff member below to set a new password.
              </p>
            </div>
          </div>
          {pendingResetStaff.length > 0 && (
            <span className="px-2.5 py-1 rounded-full bg-[#FEF3C7] text-[#92400E] text-[11px] font-bold self-start sm:self-center">
              {pendingResetStaff.length} Reset Request{pendingResetStaff.length === 1 ? '' : 's'}
            </span>
          )}
        </div>

        {/* Ready-to-share Credentials Card */}
        {issuedCredentials && (
          <div className="p-4 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs">
              <p className="font-bold text-[#14532D]">
                Login Credentials Ready — {issuedCredentials.fullName} ({issuedCredentials.roleName})
              </p>
              <p className="text-[#166534]">
                Username: <strong>{issuedCredentials.username}</strong> • Password:{' '}
                <strong>{issuedCredentials.password}</strong>
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyCredentials}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Credentials
              </button>
              <button
                type="button"
                onClick={() => setIssuedCredentials(null)}
                className="p-1.5 rounded-lg hover:bg-[#DCFCE7] cursor-pointer"
                aria-label="Dismiss credentials"
              >
                <X className="w-4 h-4 text-[#14532D]" />
              </button>
            </div>
          </div>
        )}

        <div className="space-y-3 pt-1">
          {pendingResetStaff.length > 0 && (
            <div className="p-3.5 rounded-xl bg-[#FEF3C7] border border-[#FDE68A] space-y-2">
              <p className="text-xs font-semibold text-[#92400E]">
                Pending Forgot-Password Requests ({pendingResetStaff.length})
              </p>
              <div className="space-y-1.5">
                {pendingResetStaff.map((member) => {
                  const role = roles.find((r) => r.id === member.roleId);
                  return (
                    <div
                      key={member.id}
                      className="p-2.5 rounded-xl bg-white border border-[#FDE68A] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="text-xs">
                        <p className="font-semibold text-[#0F172A]">
                          {member.fullName}{' '}
                          <span className="text-[#64748B] font-normal">
                            ({role?.name || 'Staff'})
                          </span>
                        </p>
                        <p className="text-[11px] text-[#64748B]">
                          Username: {member.username || member.email.split('@')[0]} • Requested at{' '}
                          {member.passwordResetRequestedAt}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setResetTarget(member);
                          setNewResetPassword(generateTempPassword());
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer shrink-0"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        Set New Password
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <input
            type="text"
            value={resetSearch}
            onChange={(e) => setResetSearch(e.target.value)}
            placeholder="Search staff name, username, or email..."
            className="w-full px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
          />

          <div className="space-y-2">
            {activeStaff
              .filter((member) => {
                const q = resetSearch.trim().toLowerCase();
                if (!q) return true;
                const uname = (member.username || member.email.split('@')[0]).toLowerCase();
                return (
                  member.fullName.toLowerCase().includes(q) ||
                  uname.includes(q) ||
                  member.email.toLowerCase().includes(q)
                );
              })
              .map((member) => {
                const role = roles.find((r) => r.id === member.roleId);
                const loginUsername = member.username || member.email.split('@')[0];
                const isBoss = Boolean(member.isPrimaryDirector || member.roleId === 'role-boss');
                return (
                  <div
                    key={member.id}
                    className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs font-semibold text-[#0F172A]">
                          {member.fullName}
                        </p>
                        <StatusBadge variant="green">{role?.name || 'Staff'}</StatusBadge>
                        {member.passwordResetRequestedAt && (
                          <StatusBadge variant="amber">Reset Requested</StatusBadge>
                        )}
                      </div>
                      <p className="text-[11px] text-[#64748B] mt-0.5">
                        Username: <strong className="text-[#334155]">{loginUsername}</strong> •{' '}
                        {member.email}
                      </p>
                    </div>
                    {!isBoss && (
                      <button
                        type="button"
                        onClick={() => {
                          setResetTarget(member);
                          setNewResetPassword(generateTempPassword());
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F0FDF4] text-[#334155] hover:text-[#14532D] text-[11px] font-semibold cursor-pointer shrink-0"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        Reset Password
                      </button>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      </div>
      )}

      {/* IT Support, Create User & Equipment (Main IT Support & Assets Page) */}
      {section === 'support' && (
      <>
      {/* Create User Card inside IT Support & Assets */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#16A34A]" />
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Create User ({activeStaff.length} Active Staff)
              </h2>
              <p className="text-[11px] text-[#64748B]">
                Create new staff accounts and issue login credentials.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowCreateUserForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5" />
            {showCreateUserForm ? 'Cancel' : '+ Create User'}
          </button>
        </div>

        {/* Ready-to-share Credentials Card */}
        {issuedCredentials && (
          <div className="p-4 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs">
              <p className="font-bold text-[#14532D]">
                Login Credentials Ready — {issuedCredentials.fullName} ({issuedCredentials.roleName})
              </p>
              <p className="text-[#166534]">
                Username: <strong>{issuedCredentials.username}</strong> • Password:{' '}
                <strong>{issuedCredentials.password}</strong>
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyCredentials}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Credentials
              </button>
              <button
                type="button"
                onClick={() => setIssuedCredentials(null)}
                className="p-1.5 rounded-lg hover:bg-[#DCFCE7] cursor-pointer"
                aria-label="Dismiss credentials"
              >
                <X className="w-4 h-4 text-[#14532D]" />
              </button>
            </div>
          </div>
        )}

        {/* Create Staff Account Form */}
        {showCreateUserForm && (
          <form
            onSubmit={handleCreateAccount}
            className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={acctName}
                onChange={(e) => setAcctName(e.target.value)}
                placeholder="Full Name (e.g. Amina Hassan)*"
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
              />
              <select
                value={acctRoleId}
                onChange={(e) => setAcctRoleId(e.target.value)}
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
              >
                {provisionableRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    Role: {r.name}
                  </option>
                ))}
              </select>
              {offices.length > 1 && (
                <select
                  value={acctOfficeId}
                  onChange={(e) => setAcctOfficeId(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                >
                  {offices.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="email"
                value={acctEmail}
                onChange={(e) => setAcctEmail(e.target.value)}
                placeholder="Email (can be login username)"
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
              />
              <input
                type="text"
                value={acctPhone}
                onChange={(e) => setAcctPhone(e.target.value)}
                placeholder="Phone (+255 7XX...) (can be login username)"
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
              />
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={acctPassword}
                  onChange={(e) => setAcctPassword(e.target.value)}
                  placeholder="Auto Password"
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setAcctPassword(generateTempPassword())}
                  title="Generate new password"
                  className="px-2.5 py-2 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F1F5F9] text-[#475569] text-xs cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between bg-white p-3 rounded-xl border border-[#E2E8F0]">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#475569] font-medium">Use as Username:</span>
                <button
                  type="button"
                  onClick={() => setUsernameSource('email')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    usernameSource === 'email'
                      ? 'bg-[#DCFCE7] text-[#14532D] border border-[#86EFAC]'
                      : 'bg-[#F8FAFC] text-[#64748B] border border-[#E2E8F0]'
                  }`}
                >
                  Email
                </button>
                <button
                  type="button"
                  onClick={() => setUsernameSource('phone')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    usernameSource === 'phone'
                      ? 'bg-[#DCFCE7] text-[#14532D] border border-[#86EFAC]'
                      : 'bg-[#F8FAFC] text-[#64748B] border border-[#E2E8F0]'
                  }`}
                >
                  Phone Number
                </button>
                <span className="text-[11px] text-[#334155]">
                  Login: <strong>{computedUsername || '(enter email or phone)'}</strong> • Pass:{' '}
                  <strong className="text-[#14532D]">{acctPassword}</strong>
                </span>
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer shrink-0"
              >
                Create Account &amp; Issue Credentials
              </button>
            </div>
          </form>
        )}
      </div>

      {/* IT Support Tickets */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-[#16A34A]" />
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Technical Support Tickets (
              {itTickets.filter((t) => t.status !== 'Resolved').length} Open)
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setShowTicketForm(!showTicketForm)}
            className="px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
          >
            {showTicketForm ? 'Cancel' : '+ New Ticket'}
          </button>
        </div>

        {showTicketForm && (
          <div className="mb-4 p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
            <input
              type="text"
              value={newTicketTopic}
              onChange={(e) => setNewTicketTopic(e.target.value)}
              placeholder="Issue title (e.g. Yard camera / Office printer)"
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
            />
            <input
              type="text"
              value={newTicketNote}
              onChange={(e) => setNewTicketNote(e.target.value)}
              placeholder="Short description..."
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleCreateTicket}
              className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
            >
              Submit Ticket
            </button>
          </div>
        )}

        <div className="space-y-2">
          {itTickets.map((ticket) => (
            <div
              key={ticket.id}
              className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-xs font-semibold text-[#0F172A]">
                    {ticket.deviceOrTopic}
                  </p>
                  <StatusBadge
                    variant={
                      ticket.status === 'Resolved'
                        ? 'green'
                        : ticket.status === 'In Progress'
                        ? 'amber'
                        : 'neutral'
                    }
                  >
                    {ticket.status}
                  </StatusBadge>
                </div>
                <p className="text-[11px] text-[#475569] mt-0.5">{ticket.note}</p>
              </div>
              <select
                value={ticket.status}
                onChange={(e) =>
                  updateItTicketStatus(
                    ticket.id,
                    e.target.value as 'Open' | 'In Progress' | 'Resolved'
                  )
                }
                aria-label={`Status for ${ticket.deviceOrTopic}`}
                className="px-2.5 py-1.5 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] focus:outline-none shrink-0 cursor-pointer"
              >
                <option value="Open">Open</option>
                <option value="In Progress">In Progress</option>
                <option value="Resolved">Resolved</option>
              </select>
            </div>
          ))}
        </div>
      </div>

      {/* IT Assets & Equipment Register */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <MonitorCheck className="w-4 h-4 text-[#16A34A]" />
            <h2 className="text-sm font-semibold text-[#0F172A]">
              IT Assets &amp; Equipment Register ({itAssets.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setShowAssetForm(!showAssetForm)}
            className="px-3.5 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-[#14532D] text-xs font-semibold cursor-pointer hover:bg-[#DCFCE7]"
          >
            {showAssetForm ? 'Cancel' : '+ Add Equipment'}
          </button>
        </div>

        {showAssetForm && (
          <div className="mb-4 p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={assetName}
                onChange={(e) => setAssetName(e.target.value)}
                placeholder="Equipment name (e.g. Secretary Laptop)"
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
              />
              <select
                value={assetCategory}
                onChange={(e) =>
                  setAssetCategory(e.target.value as ItAsset['category'])
                }
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
              >
                <option value="PC / Laptop">PC / Laptop</option>
                <option value="Printer">Printer</option>
                <option value="Network / Router">Network / Router</option>
                <option value="CCTV / Security">CCTV / Security</option>
              </select>
              <input
                type="text"
                value={assetSerial}
                onChange={(e) => setAssetSerial(e.target.value)}
                placeholder="Asset Tag (e.g. BMU-PC-02)"
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs uppercase focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleAddAsset}
              className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
            >
              Register Equipment
            </button>
          </div>
        )}

        <div className="space-y-2">
          {itAssets.map((asset) => (
            <div
              key={asset.id}
              className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div>
                <p className="text-xs font-semibold text-[#0F172A]">
                  {asset.name}{' '}
                  <span className="text-[#64748B] font-normal">
                    ({asset.serialOrTag})
                  </span>
                </p>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  {asset.category} • Last checked: {asset.lastCheckedDate}
                </p>
              </div>
              <select
                value={asset.condition}
                onChange={(e) =>
                  updateItAssetCondition(
                    asset.id,
                    e.target.value as ItAsset['condition']
                  )
                }
                aria-label={`Condition for ${asset.name}`}
                className="px-2.5 py-1.5 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] focus:outline-none shrink-0"
              >
                <option value="Working">Working</option>
                <option value="Needs Service">Needs Service</option>
                <option value="Down">Down</option>
              </select>
            </div>
          ))}
        </div>
      </div>

      {/* Office GPS Location & Check-In Radius (Moved from Boss Settings to IT Support) */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-[#16A34A]" />
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Office GPS Location
              </h2>
              <p className="text-[11px] text-[#64748B]">
                Set Magomeni Main Yard coordinates and 50m sign-in radius.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowLocationPanel((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-[#14532D] text-xs font-semibold cursor-pointer hover:bg-[#DCFCE7] shrink-0"
          >
            <MapPin className="w-3.5 h-3.5" />
            {showLocationPanel ? 'Close Location' : 'Set Office Location'}
          </button>
        </div>

        {showLocationPanel && (
          <div className="space-y-4 pt-1">
            {offices.map((office) => (
              <div
                key={office.id}
                className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#0F172A]">{office.name}</p>
                    <p className="text-[11px] text-[#64748B]">{office.address}</p>
                  </div>
                  <StatusBadge variant="green">{office.radiusMeters}m Radius</StatusBadge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                      Latitude
                    </label>
                    <input
                      type="number"
                      step="0.00001"
                      value={office.lat}
                      onChange={(e) =>
                        updateOfficeGeofence(office.id, {
                          lat: Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                      Longitude
                    </label>
                    <input
                      type="number"
                      step="0.00001"
                      value={office.lng}
                      onChange={(e) =>
                        updateOfficeGeofence(office.id, {
                          lng: Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                      Boundary (Metres)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={500}
                      value={office.radiusMeters}
                      onChange={(e) =>
                        updateOfficeGeofence(office.id, {
                          radiusMeters: Math.max(5, Number(e.target.value) || 50),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0]">
                  <button
                    type="button"
                    disabled={pinningId === office.id}
                    onClick={() => handlePinCurrentLocation(office.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-60 text-[#052E16] text-xs font-semibold cursor-pointer"
                  >
                    <Compass className="w-3.5 h-3.5" />
                    {pinningId === office.id
                      ? 'Capturing GPS...'
                      : 'Pin Current Office Location'}
                  </button>

                  <label className="inline-flex items-center gap-2 text-xs text-[#334155] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={office.allowAuthorizedPcTerminal}
                      onChange={(e) =>
                        updateOfficeGeofence(office.id, {
                          allowAuthorizedPcTerminal: e.target.checked,
                        })
                      }
                      className="accent-[#16A34A]"
                    />
                    Allow Office PC Terminal Check-In
                  </label>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      </>
      )}

      {/* Reset Password Modal */}
      {section === 'accounts' && resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/40">
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-bold text-[#0F172A]">
                  Reset Staff Password
                </h2>
                <p className="text-xs text-[#64748B]">
                  Set a new temporary password for {resetTarget.fullName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="p-1.5 rounded-lg hover:bg-[#F8FAFC] cursor-pointer"
              >
                <X className="w-4 h-4 text-[#64748B]" />
              </button>
            </div>

            <form onSubmit={handleConfirmReset} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                  Username
                </label>
                <input
                  type="text"
                  readOnly
                  value={resetTarget.username || resetTarget.email.split('@')[0]}
                  className="w-full px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                  New Password
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newResetPassword}
                    onChange={(e) => setNewResetPassword(e.target.value)}
                    placeholder="Enter new password"
                    className="flex-1 px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setNewResetPassword(generateTempPassword())}
                    title="Generate new password"
                    className="px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] hover:bg-[#F1F5F9] text-[#475569] text-xs cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
                >
                  Save New Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Director / IT Access Unlock, 2FA Recovery & Backup Console */}
      {section === 'support' && <AdminSecurityPanel />}
    </div>
  );
}
