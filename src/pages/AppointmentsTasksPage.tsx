import { useState } from 'react';
import { Calendar, ClipboardCheck, PhoneCall, Users } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import type { AfterSalesRecord, OfficeTask, VisitorLog } from '../types/app';
import { getLocalTodayIso } from '../utils/formatters';

export function AppointmentsTasksPage() {
  const {
    currentUser,
    staff,
    roles,
    offices,
    sales,
    appointments,
    visitors,
    officeTasks,
    afterSalesLogs,
    hasPermission,
    addAppointment,
    updateAppointmentStatus,
    addVisitorLog,
    addOfficeTask,
    toggleOfficeTask,
    addAfterSalesLog,
  } = useApp();

  const canSeeAll =
    hasPermission('view_all_staff_reports') || hasPermission('manage_documents');
  const activeStaff = staff.filter((s) => s.status === 'Active');

  const formatStaffTitle = (staffId?: string) => {
    const member = staff.find((s) => s.id === staffId);
    if (!member) return 'Staff';
    const role = roles.find((r) => r.id === member.roleId);
    const label = member.deskLabel || role?.name || 'Staff';
    return `${member.fullName} — ${label}`;
  };

  // Appointments state
  const [showApptForm, setShowApptForm] = useState(false);
  const [showAfterSalesForm, setShowAfterSalesForm] = useState(false);
  const [afterSaleId, setAfterSaleId] = useState(sales[0]?.id || '');
  const effectiveAfterSaleId = sales.some((s) => s.id === afterSaleId)
    ? afterSaleId
    : sales[0]?.id || '';
  const [afterFeedback, setAfterFeedback] = useState('');
  const [afterStatus, setAfterStatus] =
    useState<AfterSalesRecord['status']>('Satisfied');
  const [apptClient, setApptClient] = useState('');
  const [apptPhone, setApptPhone] = useState('');
  const [apptDate, setApptDate] = useState(() => getLocalTodayIso());
  const [apptTime, setApptTime] = useState('14:00');
  const [apptPurpose, setApptPurpose] = useState('');
  const [apptAssignedId, setApptAssignedId] = useState(
    () =>
      staff.find((s) => s.status === 'Active' && s.roleId === 'role-sales')?.id ||
      ''
  );

  // Visitor log state
  const [showVisitorForm, setShowVisitorForm] = useState(false);
  const [visitorName, setVisitorName] = useState('');
  const [visitorPhone, setVisitorPhone] = useState('');
  const [visitorCategory, setVisitorCategory] =
    useState<VisitorLog['category']>('Walk-in Buyer');
  const [visitorPurpose, setVisitorPurpose] = useState('');

  // Office tasks state
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskCategory, setTaskCategory] =
    useState<OfficeTask['category']>('Banking & Deposits');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskAssignedId, setTaskAssignedId] = useState(
    () =>
      staff.find((s) => s.status === 'Active' && s.roleId === 'role-secretary')
        ?.id || ''
  );

  // Sales sees ONLY their own appointments; Secretary & Boss see all
  const visibleAppointments = canSeeAll
    ? appointments
    : appointments.filter(
        (a) =>
          a.assignedStaffId === currentUser?.id ||
          a.createdByStaffId === currentUser?.id
      );

  const visibleTasks = canSeeAll
    ? officeTasks
    : officeTasks.filter(
        (t) =>
          t.assignedToStaffId === currentUser?.id ||
          t.createdByStaffId === currentUser?.id
      );

  const handleBookAppointment = () => {
    if (!apptClient.trim() || !apptPurpose.trim()) return;
    addAppointment({
      date: apptDate || getLocalTodayIso(),
      time: apptTime || '10:00',
      officeId: currentUser?.officeId || offices[0]?.id || '',
      clientName: apptClient,
      clientPhone: apptPhone || '—',
      purpose: apptPurpose,
      assignedStaffId: canSeeAll ? apptAssignedId || undefined : currentUser?.id,
    });
    setApptClient('');
    setApptPhone('');
    setApptPurpose('');
    setShowApptForm(false);
  };

  const handleLogVisitor = () => {
    if (!visitorName.trim() || !visitorPurpose.trim()) return;
    addVisitorLog({
      officeId: currentUser?.officeId || offices[0]?.id || '',
      visitorName,
      phone: visitorPhone || '—',
      category: visitorCategory,
      purpose: visitorPurpose,
    });
    setVisitorName('');
    setVisitorPhone('');
    setVisitorPurpose('');
    setShowVisitorForm(false);
  };

  const handleCreateOfficeTask = () => {
    if (!taskTitle.trim()) return;
    addOfficeTask({
      officeId: currentUser?.officeId || offices[0]?.id || '',
      category: taskCategory,
      title: taskTitle,
      assignedToStaffId: canSeeAll ? taskAssignedId || undefined : currentUser?.id,
    });
    setTaskTitle('');
    setShowTaskForm(false);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
        <h1 className="text-lg font-bold text-[#0F172A]">
          {canSeeAll
            ? 'Appointments, Front Desk & Office Tasks'
            : 'My Appointments & Tasks'}
        </h1>
        <p className="text-xs text-[#475569] mt-0.5">
          {canSeeAll
            ? 'For non-buying consultations, general car advice & discussions, Boss meetings, and office errands (buyers go through Deal Pipeline).'
            : 'For client consultations, advisory discussions, and assigned office tasks (active buyers go through Deal Pipeline).'}
        </p>
      </div>

      {/* Appointments Card */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#16A34A]" />
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Client Appointments &amp; Visits (
                {visibleAppointments.filter((a) => a.status === 'Scheduled').length})
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowApptForm(!showApptForm)}
            className="px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
          >
            {showApptForm ? 'Cancel' : '+ Book Appointment'}
          </button>
        </div>

        {showApptForm && (
          <div className="mb-4 p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={apptClient}
                onChange={(e) => setApptClient(e.target.value)}
                placeholder="Client full name"
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
              />
              <input
                type="text"
                value={apptPhone}
                onChange={(e) => setApptPhone(e.target.value)}
                placeholder="Client phone (+255 ...)"
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="date"
                value={apptDate}
                onChange={(e) => setApptDate(e.target.value)}
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
              />
              <input
                type="time"
                value={apptTime}
                onChange={(e) => setApptTime(e.target.value)}
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
              />
              {canSeeAll && (
                <select
                  value={apptAssignedId}
                  onChange={(e) => setApptAssignedId(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                >
                  {activeStaff.map((s) => (
                    <option key={s.id} value={s.id}>
                      Assign: {formatStaffTitle(s.id)}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <input
              type="text"
              value={apptPurpose}
              onChange={(e) => setApptPurpose(e.target.value)}
              placeholder="Purpose (e.g. Inspect Toyota Harrier T 418 DQR)"
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleBookAppointment}
              className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
            >
              Save Appointment
            </button>
          </div>
        )}

        <div className="space-y-2">
          {visibleAppointments.length === 0 ? (
            <p className="text-xs text-[#64748B] py-4 text-center">
              No appointments scheduled under your account yet.
            </p>
          ) : (
            visibleAppointments.map((appt) => {
              return (
                <div
                  key={appt.id}
                  className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-semibold text-[#0F172A]">
                        {appt.clientName} ({appt.clientPhone})
                      </p>
                      <StatusBadge
                        variant={
                          appt.status === 'Completed'
                            ? 'green'
                            : appt.status === 'Cancelled'
                            ? 'red'
                            : 'amber'
                        }
                      >
                        {appt.status}
                      </StatusBadge>
                    </div>
                    <p className="text-[11px] text-[#475569] mt-0.5">
                      {appt.date} at {appt.time} • {appt.purpose}
                    </p>
                    <p className="text-[11px] text-[#64748B] mt-0.5">
                      Booked by {formatStaffTitle(appt.createdByStaffId)}
                      {appt.assignedStaffId
                        ? ` • Assigned: ${formatStaffTitle(appt.assignedStaffId)}`
                        : ''}
                    </p>
                  </div>
                  {appt.status === 'Scheduled' && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateAppointmentStatus(appt.id, 'Completed')}
                        className="px-2.5 py-1 rounded-lg bg-[#DCFCE7] text-[#14532D] text-[11px] font-semibold cursor-pointer"
                      >
                        Done
                      </button>
                      <button
                        type="button"
                        onClick={() => updateAppointmentStatus(appt.id, 'Cancelled')}
                        className="px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0] text-[#475569] text-[11px] font-medium cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Office Tasks Card */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-[#16A34A]" />
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Office Tasks &amp; Daily Operations (
              {visibleTasks.filter((t) => t.status === 'Pending').length} Pending)
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setShowTaskForm(!showTaskForm)}
            className="px-3.5 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-[#14532D] text-xs font-semibold cursor-pointer hover:bg-[#DCFCE7]"
          >
            {showTaskForm ? 'Cancel' : '+ Add Office Task'}
          </button>
        </div>

        {showTaskForm && (
          <div className="mb-4 p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={taskCategory}
                onChange={(e) =>
                  setTaskCategory(e.target.value as OfficeTask['category'])
                }
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
              >
                <option value="Banking & Deposits">Banking &amp; Deposits</option>
                <option value="TRA & Licensing">TRA &amp; Licensing</option>
                <option value="Vehicle Errand">Vehicle Errand</option>
                <option value="Front Desk & Filing">Front Desk &amp; Filing</option>
                <option value="Office Maintenance">Office Maintenance</option>
              </select>
              {canSeeAll && (
                <select
                  value={taskAssignedId}
                  onChange={(e) => setTaskAssignedId(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                >
                  {activeStaff.map((s) => (
                    <option key={s.id} value={s.id}>
                      Assign: {formatStaffTitle(s.id)}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <input
              type="text"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="Task description (e.g. Confirm CRDB bank slip for T 631 DKA)"
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleCreateOfficeTask}
              className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
            >
              Save Office Task
            </button>
          </div>
        )}

        <div className="space-y-2">
          {visibleTasks.length === 0 ? (
            <p className="text-xs text-[#64748B] py-4 text-center">
              No pending tasks assigned to you.
            </p>
          ) : (
            visibleTasks.map((task) => {
              return (
                <div
                  key={task.id}
                  className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-semibold text-[#0F172A]">
                        {task.title}
                      </p>
                      <StatusBadge
                        variant={task.status === 'Done' ? 'green' : 'amber'}
                      >
                        {task.status}
                      </StatusBadge>
                    </div>
                    <p className="text-[11px] text-[#64748B] mt-0.5">
                      {task.category} • {task.date}
                      {task.assignedToStaffId
                        ? ` • Assigned: ${formatStaffTitle(task.assignedToStaffId)}`
                        : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleOfficeTask(task.id)}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-semibold cursor-pointer shrink-0 ${
                      task.status === 'Pending'
                        ? 'bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16]'
                        : 'bg-white border border-[#E2E8F0] text-[#475569]'
                    }`}
                  >
                    {task.status === 'Pending' ? 'Mark Done' : 'Reopen'}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Front Desk Walk-in Visitor & Broker (Madalali) Register — Secretary & Director only */}
      {canSeeAll && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#16A34A]" />
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Walk-in Visitor &amp; Broker Register ({visitors.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setShowVisitorForm(!showVisitorForm)}
              className="px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
            >
              {showVisitorForm ? 'Cancel' : '+ Log Visitor'}
            </button>
          </div>

          {showVisitorForm && (
            <div className="mb-4 p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  value={visitorName}
                  onChange={(e) => setVisitorName(e.target.value)}
                  placeholder="Visitor / Broker name"
                  className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                />
                <input
                  type="text"
                  value={visitorPhone}
                  onChange={(e) => setVisitorPhone(e.target.value)}
                  placeholder="Phone (+255 ...)"
                  className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                />
                <select
                  value={visitorCategory}
                  onChange={(e) =>
                    setVisitorCategory(e.target.value as VisitorLog['category'])
                  }
                  className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                >
                  <option value="Walk-in Buyer">Walk-in Buyer</option>
                  <option value="Broker / Dalali">Broker</option>
                  <option value="Vendor / Service">Vendor / Service</option>
                </select>
              </div>
              <input
                type="text"
                value={visitorPurpose}
                onChange={(e) => setVisitorPurpose(e.target.value)}
                placeholder="Reason for visit (e.g. Brought client for Harrier)"
                className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
              />
              <button
                type="button"
                onClick={handleLogVisitor}
                className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
              >
                Save Visitor Entry
              </button>
            </div>
          )}

          <div className="space-y-2">
            {visitors.map((v) => (
              <div
                key={v.id}
                className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-semibold text-[#0F172A]">
                      {v.visitorName} ({v.phone})
                    </p>
                    <StatusBadge
                      variant={
                        v.category === 'Broker / Dalali' ? 'amber' : 'neutral'
                      }
                    >
                      {v.category === 'Broker / Dalali' ? 'Broker' : v.category}
                    </StatusBadge>
                  </div>
                  <p className="text-[11px] text-[#475569] mt-0.5">{v.purpose}</p>
                </div>
                <span className="text-[11px] text-[#64748B] tabular-nums shrink-0">
                  {v.date} • {v.timeIn}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* After-Sales & Customer Care Log (Secretary / Customer Service & Director) */}
      {canSeeAll && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <PhoneCall className="w-4 h-4 text-[#16A34A]" />
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  After-Sales &amp; Customer Care Follow-Ups ({afterSalesLogs.length})
                </h2>
                <p className="text-xs text-[#64748B]">
                  Track 7-day / 30-day post-purchase calls, vehicle satisfaction, and client feedback.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowAfterSalesForm(!showAfterSalesForm)}
              className="px-3.5 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-[#14532D] text-xs font-semibold cursor-pointer hover:bg-[#DCFCE7] shrink-0"
            >
              {showAfterSalesForm ? 'Cancel' : '+ Log Customer Call'}
            </button>
          </div>

          {showAfterSalesForm && (
            <div className="mb-4 p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={effectiveAfterSaleId}
                  onChange={(e) => setAfterSaleId(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                >
                  {sales.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.customerName} — {s.vehicleLabel} ({s.regNumber})
                    </option>
                  ))}
                </select>
                <select
                  value={afterStatus}
                  onChange={(e) =>
                    setAfterStatus(e.target.value as AfterSalesRecord['status'])
                  }
                  className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                >
                  <option value="Satisfied">Satisfied</option>
                  <option value="Needs Follow-Up">Needs Follow-Up</option>
                  <option value="Resolved">Resolved</option>
                </select>
              </div>
              <input
                type="text"
                value={afterFeedback}
                onChange={(e) => setAfterFeedback(e.target.value)}
                placeholder="Customer feedback (e.g. Car running smoothly, requested duplicate receipt)..."
                className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!effectiveAfterSaleId || !afterFeedback.trim()) return;
                  addAfterSalesLog({
                    saleId: effectiveAfterSaleId,
                    feedback: afterFeedback,
                    status: afterStatus,
                  });
                  setAfterFeedback('');
                  setShowAfterSalesForm(false);
                }}
                className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
              >
                Save After-Sales Note
              </button>
            </div>
          )}

          {afterSalesLogs.length === 0 ? (
            <p className="text-xs text-[#64748B] py-4 text-center bg-[#F8FAFC] rounded-xl border border-[#E2E8F0]">
              No after-sales calls logged yet.
            </p>
          ) : (
            <div className="space-y-2">
              {afterSalesLogs.map((rec) => (
                <div
                  key={rec.id}
                  className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-semibold text-[#0F172A]">
                        {rec.customerName} ({rec.regNumber})
                      </p>
                      <StatusBadge
                        variant={
                          rec.status === 'Needs Follow-Up' ? 'amber' : 'green'
                        }
                      >
                        {rec.status}
                      </StatusBadge>
                    </div>
                    <p className="text-[11px] text-[#475569] mt-0.5">
                      {rec.feedback}
                    </p>
                  </div>
                  <span className="text-[11px] text-[#64748B] tabular-nums shrink-0">
                    {rec.date}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
