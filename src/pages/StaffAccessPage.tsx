import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarOff,
  Copy,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldPlus,
  UserCheck,
  UserMinus,
  X,
} from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import { PERMISSION_LABELS } from '../config/systemDefaults';
import type {
  PermissionKey,
  StaffLeaveStatus,
  StaffMember,
  StaffWarning,
} from '../types/app';
import { getLocalTodayIso } from '../utils/formatters';
import { logWarn } from '../utils/logger';
import { generateStrongPassword } from '../utils/security';

function generateStaffPassword(): string {
  return generateStrongPassword(12);
}

export function StaffAccessPage() {
  const {
    staff,
    roles,
    offices,
    attendance,
    currentUser,
    addStaffMember,
    updateStaffMember,
    addRoleDefinition,
    revokeStaffMember,
    restoreStaffMember,
    setStaffLeaveStatus,
    addStaffWarning,
  } = useApp();
  const { notify } = useNotifications();

  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'Revoked'>('All');
  const [officeFilter, setOfficeFilter] = useState<string>('ALL');
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [issuedCredentials, setIssuedCredentials] = useState<{
    fullName: string;
    roleName: string;
    username: string;
    password: string;
  } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<StaffMember | null>(null);
  const [revokeReason, setRevokeReason] = useState('Employment terminated');
  const [reassignToId, setReassignToId] = useState('');

  // Custom Role Form State (Unlimited Roles)
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDept, setNewRoleDept] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');
  const [newRolePerms, setNewRolePerms] = useState<PermissionKey[]>(['view_dashboard']);

  // Leave / Excused Absence modal
  const [leaveTarget, setLeaveTarget] = useState<StaffMember | null>(null);
  const [leaveChoice, setLeaveChoice] = useState<StaffLeaveStatus | 'ACTIVE'>('On Leave');
  const [leaveUntil, setLeaveUntil] = useState(() => getLocalTodayIso());

  // Warning modal
  const [warnTarget, setWarnTarget] = useState<StaffMember | null>(null);
  const [warnSeverity, setWarnSeverity] = useState<StaffWarning['severity']>('Verbal');
  const [warnReason, setWarnReason] = useState('');

  // Edit Staff modal
  const [editTarget, setEditTarget] = useState<StaffMember | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRoleId, setEditRoleId] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editDeskLabel, setEditDeskLabel] = useState('');

  // New Staff Form State
  const [fullName, setFullName] = useState('');
  const [roleId, setRoleId] = useState(roles[1]?.id || roles[0]?.id || '');
  const [officeId, setOfficeId] = useState(offices[0]?.id || '');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [usernameSource, setUsernameSource] = useState<'email' | 'phone'>('email');
  const [pin, setPin] = useState(() => generateStaffPassword());

  const activeStaffOptions = staff.filter(
    (s) => s.status === 'Active' && s.id !== revokeTarget?.id
  );

  const filteredStaff = staff.filter((member) => {
    if (statusFilter !== 'All' && member.status !== statusFilter) return false;
    if (officeFilter !== 'ALL' && member.officeId !== officeFilter) return false;
    return true;
  });

  const computedUsername =
    usernameSource === 'phone'
      ? phone.trim().replace(/\s+/g, '') || email.trim().toLowerCase()
      : email.trim().toLowerCase() || phone.trim().replace(/\s+/g, '');

  const handleCreateStaff = async (e: FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || (!email.trim() && !phone.trim())) {
      notify({
        title: 'Missing Details',
        message: 'Enter full name and either an email address or phone number (used as login username).',
        tone: 'warning',
      });
      return;
    }
    const created = await addStaffMember({
      fullName,
      username: computedUsername,
      roleId,
      officeId,
      phone,
      email,
      pin: pin.trim() || generateStaffPassword(),
    });
    if (!created) return;
    const roleObj = roles.find((r) => r.id === created.staff.roleId);
    setIssuedCredentials({
      fullName: created.staff.fullName,
      roleName: created.staff.deskLabel || roleObj?.name || 'Staff',
      username: created.staff.username || created.staff.email,
      password: created.issuedPassword,
    });
    setFullName('');
    setPhone('');
    setEmail('');
    setPin(generateStaffPassword());
    setAddModalOpen(false);
  };

  const handleCreateCustomRole = (e: FormEvent) => {
    e.preventDefault();
    if (!newRoleName.trim() || !newRoleDept.trim()) {
      notify({
        title: 'Missing Role Info',
        message: 'Enter a role name and department.',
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
      setRoleId(createdRole.id);
    }
    setNewRoleName('');
    setNewRoleDept('');
    setNewRoleDesc('');
    setNewRolePerms(['view_dashboard']);
    setRoleModalOpen(false);
  };

  const handleCopyCredentials = async () => {
    if (!issuedCredentials) return;
    const text = [
      'Bingwa Wa Magari Used — Staff Login Credentials',
      `Name: ${issuedCredentials.fullName}`,
      `Role: ${issuedCredentials.roleName}`,
      `Username (Email/Phone): ${issuedCredentials.username}`,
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
        message: 'Browser blocked automatic clipboard access. Copy the username and password from the banner.',
        tone: 'warning',
        recordInHistory: false,
      });
    }
  };

  const handleConfirmRevoke = (e: FormEvent) => {
    e.preventDefault();
    if (!revokeTarget) return;
    revokeStaffMember({
      staffId: revokeTarget.id,
      reason: revokeReason,
      reassignToStaffId: reassignToId || undefined,
    });
    setRevokeTarget(null);
    setRevokeReason('Employment terminated');
    setReassignToId('');
  };

  const openEditStaff = (member: StaffMember) => {
    setEditTarget(member);
    setEditFullName(member.fullName);
    setEditRoleId(member.roleId);
    setEditPhone(member.phone);
    setEditEmail(member.email);
    setEditDeskLabel(member.deskLabel || '');
  };

  const handleSaveEditStaff = (e: FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    const res = updateStaffMember({
      staffId: editTarget.id,
      fullName: editFullName,
      roleId: editRoleId,
      phone: editPhone,
      email: editEmail,
      deskLabel: editDeskLabel,
    });
    if (res.ok) {
      setEditTarget(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-[#0F172A]">
            Staff Directory &amp; Access Control
          </h1>
          <p className="text-xs text-[#475569] mt-0.5">
            Assign department roles across offices, or revoke access immediately if someone leaves the company.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setRoleModalOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-[#0F172A] text-xs font-semibold cursor-pointer transition-colors"
          >
            <ShieldPlus className="w-4 h-4 text-[#16A34A]" />
            + New Custom Role ({roles.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setPin(generateStaffPassword());
              setAddModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4" />
            Add Staff Member
          </button>
        </div>
      </div>

      {/* Auto-Generated Credentials Banner */}
      {issuedCredentials && (
        <div className="p-4 rounded-2xl bg-[#F0FDF4] border-2 border-[#4ADE80] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs space-y-0.5">
            <p className="font-bold text-[#052E16]">
              Staff Account Ready — {issuedCredentials.fullName} ({issuedCredentials.roleName})
            </p>
            <p className="text-[#14532D]">
              Username (Email / Phone): <strong>{issuedCredentials.username}</strong> • Password:{' '}
              <strong>{issuedCredentials.password}</strong>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyCredentials}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy Login Details
            </button>
            <button
              type="button"
              onClick={() => setIssuedCredentials(null)}
              className="p-1.5 rounded-lg hover:bg-[#DCFCE7] text-[#14532D] cursor-pointer"
              aria-label="Close credentials banner"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['All', 'Active', 'Revoked'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                statusFilter === tab
                  ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                  : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0] hover:bg-white'
              }`}
            >
              {tab === 'Revoked' ? 'Former / Revoked' : `${tab} Staff`}
            </button>
          ))}
        </div>

        {offices.length > 1 && (
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#64748B]" />
            <select
              value={officeFilter}
              onChange={(e) => setOfficeFilter(e.target.value)}
              aria-label="Filter staff by office"
              className="px-3 py-1.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-medium text-[#0F172A] focus:outline-none"
            >
              <option value="ALL">All Offices ({offices.length})</option>
              {offices.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Staff Table */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase">
                <th className="py-3 px-4">Employee</th>
                <th className="py-3 px-4">Department &amp; Role</th>
                <th className="py-3 px-4">Office Yard</th>
                <th className="py-3 px-4">Username &amp; Password</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Access Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] text-xs">
              {filteredStaff.map((member) => {
                const role = roles.find((r) => r.id === member.roleId);
                const office = offices.find((o) => o.id === member.officeId);
                const isDirector = member.id === currentUser?.id;
                const isRevoked = member.status === 'Revoked';

                return (
                  <tr key={member.id} className={isRevoked ? 'bg-[#F8FAFC]/70' : 'bg-white'}>
                    <td className="py-3.5 px-4">
                      <p className="font-semibold text-[#0F172A]">{member.fullName}</p>
                      <p className="text-[11px] text-[#64748B]">
                        {member.email} • {member.phone}
                      </p>
                      {isRevoked && member.revokedReason && (
                        <p className="text-[11px] text-[#991B1B] mt-0.5">
                          Revoked ({member.revokedDate}): {member.revokedReason}
                        </p>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-medium text-[#0F172A]">
                        {member.deskLabel || role?.name || 'Staff'}
                      </p>
                      <p className="text-[11px] text-[#64748B]">{role?.department}</p>
                    </td>
                    <td className="py-3.5 px-4 text-[#475569]">
                      {office?.name || 'Magomeni Main'}
                    </td>
                    <td className="py-3.5 px-4 text-[#475569]">
                      <p className="font-semibold text-[#0F172A] text-[11px]">
                        {member.username || member.email}
                      </p>
                      <p className="text-[11px] text-[#64748B] font-medium">
                        {member.mustChangePassword
                          ? 'Temporary password (change pending)'
                          : 'Password set'}
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isRevoked ? (
                          <StatusBadge variant="red">Revoked / Blocked</StatusBadge>
                        ) : member.leaveStatus ? (
                          <StatusBadge variant="amber">{member.leaveStatus}</StatusBadge>
                        ) : (
                          <StatusBadge variant="green">Active</StatusBadge>
                        )}
                        {(member.warnings?.length || 0) > 0 && (
                          <StatusBadge variant="red">
                            {member.warnings?.length} Warning(s)
                          </StatusBadge>
                        )}
                      </div>
                      {member.leaveStatus && member.leaveUntilDate && (
                        <p className="text-[10px] text-[#64748B] mt-0.5">
                          Until {member.leaveUntilDate}
                        </p>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      {isDirector ? (
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#15803D] font-medium">
                            <UserCheck className="w-3.5 h-3.5" />
                            Director Protected
                          </span>
                          <button
                            type="button"
                            onClick={() => openEditStaff(member)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F0FDF4] hover:border-[#86EFAC] text-[#0F172A] text-[11px] font-semibold cursor-pointer"
                          >
                            <Pencil className="w-3 h-3 text-[#16A34A]" />
                            Edit
                          </button>
                        </div>
                      ) : isRevoked ? (
                        <button
                          type="button"
                          onClick={() => restoreStaffMember(member.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F0FDF4] hover:border-[#86EFAC] text-[#14532D] text-xs font-semibold cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Restore Access
                        </button>
                      ) : (
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditStaff(member)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F0FDF4] hover:border-[#86EFAC] text-[#0F172A] text-[11px] font-semibold cursor-pointer"
                          >
                            <Pencil className="w-3 h-3 text-[#16A34A]" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setLeaveTarget(member);
                              setLeaveChoice(member.leaveStatus || 'On Leave');
                              setLeaveUntil(member.leaveUntilDate || getLocalTodayIso());
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#475569] text-[11px] font-semibold cursor-pointer"
                          >
                            <CalendarOff className="w-3 h-3" />
                            Leave
                          </button>
                          <button
                            type="button"
                            onClick={() => setWarnTarget(member)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] text-[11px] font-semibold cursor-pointer"
                          >
                            <AlertTriangle className="w-3 h-3" />
                            Warn
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRevokeTarget(member);
                              setReassignToId(
                                activeStaffOptions.find((s) => s.id !== member.id)?.id || ''
                              );
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#FEE2E2] border border-[#FECACA] hover:bg-[#FECACA] text-[#991B1B] text-[11px] font-semibold cursor-pointer"
                          >
                            <UserMinus className="w-3 h-3" />
                            Revoke
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Staff Modal */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/30 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-[#0F172A]">
                Add New Staff Member
              </h2>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateStaff} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Amina Hassan"
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm focus:border-[#22C55E] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Department / Role
                  </label>
                  <select
                    value={roleId}
                    onChange={(e) => setRoleId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm focus:border-[#22C55E] focus:outline-none"
                  >
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>

                {offices.length > 1 && (
                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Assigned Yard
                    </label>
                    <select
                      value={officeId}
                      onChange={(e) => setOfficeId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm focus:border-[#22C55E] focus:outline-none"
                    >
                      {offices.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Work Email (Optional if Phone is used as Username)
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="amina@bingwamagari.co.tz"
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm focus:border-[#22C55E] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+255 7XX XXX XXX"
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Auto-Generated Password
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={pin}
                      onChange={(e) => setPin(e.target.value)}
                      className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm font-semibold tabular-nums focus:border-[#22C55E] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setPin(generateStaffPassword())}
                      title="Generate new password"
                      className="px-2.5 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] hover:bg-[#F1F5F9] text-[#475569] cursor-pointer"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Username Basis Picker: Email or Phone */}
              <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#334155]">
                    Login Username Uses:
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setUsernameSource('email')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                        usernameSource === 'email'
                          ? 'bg-[#DCFCE7] text-[#14532D] border border-[#86EFAC]'
                          : 'bg-white text-[#64748B] border border-[#E2E8F0]'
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
                          : 'bg-white text-[#64748B] border border-[#E2E8F0]'
                      }`}
                    >
                      Phone Number
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-[#475569]">
                  Username:{' '}
                  <strong className="text-[#0F172A]">
                    {computedUsername || '(enter email or phone above)'}
                  </strong>{' '}
                  • Password: <strong className="text-[#14532D]">{pin}</strong>
                </p>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
                >
                  Create Account &amp; Generate Credentials
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unlimited Custom Role Creation Modal */}
      {roleModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/35 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-[#E2E8F0] rounded-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">
                  Create Unlimited Custom Role
                </h2>
                <p className="text-xs text-[#64748B]">
                  Add any new office role (e.g. Sales Supervisor, Marketing, Clearing Agent, Driver)
                  and pick exact system permissions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRoleModalOpen(false)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateCustomRole} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Role Name *
                  </label>
                  <input
                    required
                    type="text"
                    value={newRoleName}
                    onChange={(e) => setNewRoleName(e.target.value)}
                    placeholder="e.g. Clearing Agent / Marketing"
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Department *
                  </label>
                  <input
                    required
                    type="text"
                    value={newRoleDept}
                    onChange={(e) => setNewRoleDept(e.target.value)}
                    placeholder="e.g. Port & Logistics / Marketing"
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Role Description
                </label>
                <input
                  type="text"
                  value={newRoleDesc}
                  onChange={(e) => setNewRoleDesc(e.target.value)}
                  placeholder="Short summary of daily responsibilities..."
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#334155]">
                  Assign Permissions ({newRolePerms.length} selected)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto p-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  {(Object.keys(PERMISSION_LABELS) as PermissionKey[]).map((perm) => {
                    const checked = newRolePerms.includes(perm);
                    return (
                      <label
                        key={perm}
                        className="flex items-start gap-2 p-2 rounded-lg bg-white border border-[#E2E8F0] text-[11px] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setNewRolePerms((prev) =>
                              prev.includes(perm)
                                ? prev.filter((p) => p !== perm)
                                : [...prev, perm]
                            )
                          }
                          className="mt-0.5 accent-[#16A34A]"
                        />
                        <span>
                          <strong className="text-[#0F172A] block">
                            {PERMISSION_LABELS[perm].label}
                          </strong>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRoleModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer"
                >
                  Save New Role
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Revoke / Terminate Staff Modal */}
      {revokeTarget && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/30 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6">
            <div className="flex items-start gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-[#FEE2E2] flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5 text-[#991B1B]" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">
                  Revoke Access for {revokeTarget.fullName}?
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Login will be blocked immediately. All sales, check-ins, and daily activity logs remain safely preserved for audit.
                </p>
              </div>
            </div>

            <form onSubmit={handleConfirmRevoke} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Reason for Removal
                </label>
                <input
                  type="text"
                  value={revokeReason}
                  onChange={(e) => setRevokeReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm focus:border-[#22C55E] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Reassign Active Clients &amp; Vehicles To
                </label>
                <select
                  value={reassignToId}
                  onChange={(e) => setReassignToId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm focus:border-[#22C55E] focus:outline-none"
                >
                  <option value="">Keep under Former Staff archive</option>
                  {activeStaffOptions
                    .filter((s) => s.id !== revokeTarget.id)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.fullName}
                      </option>
                    ))}
                </select>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRevokeTarget(null)}
                  className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#FEE2E2] border border-[#FECACA] hover:bg-[#FECACA] text-[#991B1B] text-xs font-semibold cursor-pointer"
                >
                  Confirm Revoke Access
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Set Leave / Off-Duty Modal */}
      {leaveTarget && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/30 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Leave / Duty Status — {leaveTarget.fullName}
              </h2>
              <button
                type="button"
                onClick={() => setLeaveTarget(null)}
                className="p-1 text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Duty Status
                </label>
                <select
                  value={leaveChoice}
                  onChange={(e) =>
                    setLeaveChoice(e.target.value as StaffLeaveStatus | 'ACTIVE')
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                >
                  <option value="ACTIVE">Regular Duty (Clear Leave)</option>
                  <option value="On Leave">On Leave</option>
                  <option value="Sick">Sick / Excused</option>
                  <option value="Off-Duty">Off-Duty</option>
                </select>
              </div>
              {leaveChoice !== 'ACTIVE' && (
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Return Date
                  </label>
                  <input
                    type="date"
                    value={leaveUntil}
                    onChange={(e) => setLeaveUntil(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                  />
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLeaveTarget(null)}
                className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setStaffLeaveStatus(
                    leaveTarget.id,
                    leaveChoice === 'ACTIVE' ? undefined : leaveChoice,
                    leaveChoice === 'ACTIVE' ? undefined : leaveUntil
                  );
                  setLeaveTarget(null);
                }}
                className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
              >
                Save Status
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Disciplinary Warning Modal */}
      {warnTarget && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/30 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Record Warning — {warnTarget.fullName}
              </h2>
              <button
                type="button"
                onClick={() => setWarnTarget(null)}
                className="p-1 text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {(warnTarget.warnings?.length || 0) > 0 && (
              <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-1 max-h-28 overflow-y-auto">
                <p className="text-[11px] font-semibold text-[#64748B]">
                  Previous Warnings ({warnTarget.warnings?.length})
                </p>
                {warnTarget.warnings?.map((w) => (
                  <p key={w.id} className="text-[11px] text-[#0F172A]">
                    • {w.date} [{w.severity}]: {w.reason}
                  </p>
                ))}
              </div>
            )}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Warning Severity
                </label>
                <select
                  value={warnSeverity}
                  onChange={(e) =>
                    setWarnSeverity(e.target.value as StaffWarning['severity'])
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                >
                  <option value="Verbal">Verbal Warning</option>
                  <option value="Written">Written Warning</option>
                  <option value="Final">Final Warning</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Reason / Incident Note
                </label>
                <input
                  type="text"
                  value={warnReason}
                  onChange={(e) => setWarnReason(e.target.value)}
                  placeholder="e.g. Repeated late arrival without notice"
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWarnTarget(null)}
                className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!warnReason.trim()) return;
                  addStaffWarning(warnTarget.id, warnReason, warnSeverity);
                  setWarnReason('');
                  setWarnTarget(null);
                }}
                className="px-4 py-2 rounded-xl bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] text-xs font-semibold cursor-pointer"
              >
                Issue Warning
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Staff Member Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/30 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0F172A]">
                Edit Staff Member — {editTarget.fullName}
              </h2>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEditStaff} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Department Role
                </label>
                <select
                  value={editRoleId}
                  onChange={(e) => setEditRoleId(e.target.value)}
                  disabled={Boolean(editTarget.isPrimaryDirector)}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-semibold focus:outline-none disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.department})
                    </option>
                  ))}
                </select>
                {editTarget.isPrimaryDirector && (
                  <p className="text-[11px] text-[#64748B] mt-1">
                    Primary Director role cannot be changed.
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Desk / Job Title Label (Optional)
                </label>
                <input
                  type="text"
                  value={editDeskLabel}
                  onChange={(e) => setEditDeskLabel(e.target.value)}
                  placeholder="e.g. Senior Sales Agent"
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    placeholder="+255 7XX XXX XXX"
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    placeholder="name@bingwa.co.tz"
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* HR Punctuality & Attendance Scorecard */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Staff Punctuality &amp; Attendance Scorecard
          </h2>
          <p className="text-xs text-[#64748B]">
            Tracks on-time arrivals vs late check-ins and disciplinary warnings across all active employees.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase">
                <th className="py-2.5 pr-3">Employee</th>
                <th className="py-2.5 pr-3">Present</th>
                <th className="py-2.5 pr-3">Late</th>
                <th className="py-2.5 pr-3">Warnings</th>
                <th className="py-2.5 text-right">Punctuality</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] text-xs">
              {staff
                .filter((s) => s.status === 'Active' && s.roleId !== 'role-boss')
                .map((member) => {
                  const recs = attendance.filter((a) => a.staffId === member.id);
                  const present = recs.filter((a) => a.status === 'Present').length;
                  const late = recs.filter((a) => a.status === 'Late').length;
                  const total = recs.length;
                  const punctuality =
                    total > 0 ? Math.round((present / total) * 100) : 100;
                  return (
                    <tr key={member.id}>
                      <td className="py-2.5 pr-3 font-semibold text-[#0F172A]">
                        {member.fullName}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-[#14532D]">
                        {present}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-[#B45309]">
                        {late}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {member.warnings?.length || 0}
                      </td>
                      <td className="py-2.5 text-right">
                        <StatusBadge
                          variant={punctuality >= 80 ? 'green' : 'amber'}
                        >
                          {punctuality}%
                        </StatusBadge>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
