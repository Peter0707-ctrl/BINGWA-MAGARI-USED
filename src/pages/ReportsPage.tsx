import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Calendar,
  CalendarDays,
  Car,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  MessageSquarePlus,
  Printer,
  Search,
  User,
} from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import { useLocalTodayIso } from '../hooks/useLocalTodayIso';
import type { ActivePage, ActivityCategory } from '../types/app';
import {
  addDaysIso,
  downloadCsv,
  formatPaymentPlanLabel,
  formatReadableDate,
  formatTzs,
  getSaleEffectiveProfit,
} from '../utils/formatters';
import {
  isApprovedExpense,
  isApprovedSale,
  isOverdueLipaSale,
} from '../utils/metrics';

type ReportTab = 'daily' | 'annual' | 'summary';

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

interface ReportsPageProps {
  onNavigate?: (page: ActivePage) => void;
}

export function ReportsPage({ onNavigate }: ReportsPageProps) {
  const {
    currentUser,
    currentRole,
    staff,
    roles,
    offices,
    attendance,
    activityLogs,
    sales,
    expenses,
    vehicles,
    dealFiles,
    hasPermission,
    logCustomActivity,
  } = useApp();
  const { notify } = useNotifications();

  const today = useLocalTodayIso();
  const currentYear = Number(today.slice(0, 4)) || 2026;
  const isBoss = currentRole?.id === 'role-boss';
  const canInspectAll = hasPermission('view_all_staff_reports');
  const canSeeProfits = hasPermission('view_cost_profit');

  const [activeTab, setActiveTab] = useState<ReportTab>('daily');
  const [selectedDate, setSelectedDate] = useState(today);
  const [selectedStaffId, setSelectedStaffId] = useState<string>(
    canInspectAll ? 'ALL' : currentUser?.id || ''
  );
  const [annualStaffId, setAnnualStaffId] = useState<string>(
    canInspectAll
      ? staff.find((s) => s.roleId !== 'role-boss')?.id || staff[0]?.id || ''
      : currentUser?.id || ''
  );
  const [annualYear, setAnnualYear] = useState<number>(currentYear);
  const [summaryScope, setSummaryScope] = useState<'day' | 'week' | 'month' | 'year'>('year');
  const [selectedOfficeId, setSelectedOfficeId] = useState<string>('ALL');
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteCategory, setNoteCategory] = useState<ActivityCategory>('Customer');
  const [noteVehicleId, setNoteVehicleId] = useState('');
  const [noteText, setNoteText] = useState('');
  const [expandedStaffIds, setExpandedStaffIds] = useState<Record<string, boolean>>({});

  const toggleStaffExpand = (staffId: string) => {
    setExpandedStaffIds((prev) => ({ ...prev, [staffId]: !prev[staffId] }));
  };

  const visibleStaffOptions = canInspectAll
    ? staff
    : staff.filter((s) => s.id === currentUser?.id);

  // Employees to render in Daily Per-Employee Report Cards
  const dailyReportEmployees = useMemo(() => {
    const pool = canInspectAll
      ? selectedStaffId === 'ALL'
        ? staff.filter((s) => s.roleId !== 'role-boss')
        : staff.filter((s) => s.id === selectedStaffId)
      : staff.filter((s) => s.id === currentUser?.id);

    // If Bingwa himself has logs/attendance on selectedDate and ALL is chosen, include if active
    return pool.filter((member) => {
      if (selectedOfficeId !== 'ALL' && member.officeId !== selectedOfficeId) {
        return false;
      }
      if (member.status === 'Revoked') {
        // Show revoked staff only if they had activity/attendance on that date or were specifically selected
        const hadActivity =
          activityLogs.some((l) => l.staffId === member.id && l.date === selectedDate) ||
          attendance.some((a) => a.staffId === member.id && a.date === selectedDate);
        return selectedStaffId === member.id || hadActivity;
      }
      return true;
    });
  }, [
    activityLogs,
    attendance,
    canInspectAll,
    currentUser?.id,
    selectedDate,
    selectedOfficeId,
    selectedStaffId,
    staff,
  ]);

  const dailyLogs = useMemo(() => {
    return activityLogs.filter((log) => {
      if (log.category === 'Attendance') return false;
      if (log.date !== selectedDate) return false;
      if (!canInspectAll && log.staffId !== currentUser?.id) return false;
      if (selectedStaffId !== 'ALL' && log.staffId !== selectedStaffId) return false;
      return true;
    });
  }, [activityLogs, canInspectAll, currentUser?.id, selectedDate, selectedStaffId]);

  const handleSaveDailyNote = (e: FormEvent) => {
    e.preventDefault();
    if (!noteText.trim() && !noteVehicleId) return;
    const linkedVeh = vehicles.find((v) => v.id === noteVehicleId);
    const actionTitle = linkedVeh
      ? `Daily Report — ${linkedVeh.makeModel} (${linkedVeh.year}) (${linkedVeh.regNumber})`
      : 'Added Daily Report Information';
    const detailsText =
      noteText.trim() ||
      (linkedVeh ? `Logged update for ${linkedVeh.makeModel} (${linkedVeh.regNumber})` : '');
    const isSaleNote =
      noteCategory === 'Sale' || /\b(sold|sale|uz|auz|nimeuza)\b/i.test(detailsText);
    logCustomActivity(isSaleNote ? 'Sale' : noteCategory, actionTitle, detailsText);
    notify({
      title: 'Daily Note Added',
      message: linkedVeh
        ? `Recorded under ${linkedVeh.makeModel} (${linkedVeh.regNumber}).`
        : 'Information recorded on your daily report.',
      tone: 'success',
    });
    setNoteText('');
    setNoteVehicleId('');
    setNoteOpen(false);
    setSelectedDate(today);
  };

  // 365-Day Calendar Matrix for selected employee & year (Work Actions Only — no Attendance)
  const annualDayCounts = useMemo(() => {
    const map: Record<string, { logs: number }> = {};
    activityLogs.forEach((log) => {
      if (log.category === 'Attendance') return;
      if (log.staffId !== annualStaffId) return;
      if (!log.date.startsWith(String(annualYear))) return;
      if (!map[log.date]) {
        map[log.date] = { logs: 0 };
      }
      map[log.date].logs += 1;
    });
    return map;
  }, [activityLogs, annualStaffId, annualYear]);

  const annualTotals = useMemo(() => {
    const entries = Object.values(annualDayCounts);
    const totalSalesYear = sales.filter(
      (s) => s.salesStaffId === annualStaffId && s.createdAtDate.startsWith(String(annualYear))
    ).length;
    return {
      activeWorkDays: entries.filter((e) => e.logs > 0).length,
      totalSalesYear,
      totalActions: entries.reduce((sum, e) => sum + e.logs, 0),
    };
  }, [annualDayCounts, annualStaffId, annualYear, sales]);

  // Summary Scope Calculations (Day, Week, Month, Year)
  const weekRange = useMemo(() => {
    const d = new Date(`${selectedDate}T00:00:00`);
    const dayOfWeek = d.getDay();
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const start = addDaysIso(selectedDate, diffToMonday);
    const end = addDaysIso(start, 6);
    return { start, end };
  }, [selectedDate]);

  const summaryLabel =
    summaryScope === 'day'
      ? selectedDate
      : summaryScope === 'week'
      ? `${weekRange.start} to ${weekRange.end}`
      : summaryScope === 'month'
      ? selectedDate.slice(0, 7)
      : String(annualYear);

  const inSummaryScope = (dateStr: string) => {
    if (summaryScope === 'day') return dateStr === selectedDate;
    if (summaryScope === 'week')
      return dateStr >= weekRange.start && dateStr <= weekRange.end;
    if (summaryScope === 'month')
      return dateStr.startsWith(selectedDate.slice(0, 7));
    return dateStr.startsWith(String(annualYear));
  };

  const scopedSales = sales.filter(
    (s) =>
      inSummaryScope(s.createdAtDate) &&
      (selectedOfficeId === 'ALL' || s.officeId === selectedOfficeId)
  );
  const scopedApprovedSales = scopedSales.filter(isApprovedSale);
  const scopedExpenses = expenses.filter(
    (e) =>
      inSummaryScope(e.date) &&
      (selectedOfficeId === 'ALL' || e.officeId === selectedOfficeId) &&
      isApprovedExpense(e)
  );

  // Monthly Revenue Trend across annualYear for the corporate bar chart
  const monthlyRevenueBars = useMemo(() => {
    const months = MONTH_NAMES.map((label, idx) => {
      const monthPrefix = `${annualYear}-${String(idx + 1).padStart(2, '0')}`;
      const rev = sales
        .filter(
          (s) =>
            s.approvalStatus === 'Approved' &&
            s.createdAtDate.startsWith(monthPrefix) &&
            (selectedOfficeId === 'ALL' || s.officeId === selectedOfficeId)
        )
        .reduce((sum, s) => sum + s.totalPriceTzs, 0);
      return { label, rev };
    });
    const maxRev = Math.max(1, ...months.map((m) => m.rev));
    return months.map((m) => ({
      ...m,
      pct: m.rev > 0 ? Math.max(8, Math.round((m.rev / maxRev) * 100)) : 0,
    }));
  }, [annualYear, sales, selectedOfficeId]);

  const expenseCategoryBreakdown = useMemo(() => {
    const map: Record<string, number> = {};
    scopedExpenses.forEach((e) => {
      map[e.category] = (map[e.category] || 0) + e.amountTzs;
    });
    const entries = Object.entries(map).sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((sum, [, amt]) => sum + amt, 0) || 1;
    return entries.map(([category, amount]) => ({
      category,
      amount,
      pct: Math.round((amount / total) * 100),
    }));
  }, [scopedExpenses]);

  const outstandingDebtTotal = useMemo(() => {
    return sales
      .filter(
        (s) =>
          s.approvalStatus === 'Approved' &&
          s.paymentType === 'Lipa Polepole' &&
          (selectedOfficeId === 'ALL' || s.officeId === selectedOfficeId)
      )
      .reduce((sum, s) => {
        const paid = s.payments.reduce((pSum, p) => pSum + p.amountTzs, 0);
        return sum + Math.max(0, s.totalPriceTzs - paid);
      }, 0);
  }, [sales, selectedOfficeId]);

  const topPerformer = useMemo(() => {
    const byStaff: Record<string, { name: string; count: number; total: number }> = {};
    scopedApprovedSales.forEach((s) => {
      const agent = staff.find((st) => st.id === s.salesStaffId);
      if (!byStaff[s.salesStaffId]) {
        byStaff[s.salesStaffId] = {
          name: agent?.fullName || 'Staff',
          count: 0,
          total: 0,
        };
      }
      byStaff[s.salesStaffId].count += 1;
      byStaff[s.salesStaffId].total += s.totalPriceTzs;
    });
    return Object.values(byStaff).sort((a, b) => b.total - a.total)[0] || null;
  }, [scopedApprovedSales, staff]);

  const cashTotal = scopedApprovedSales
    .filter((s) => s.paymentType === 'Cash')
    .reduce((sum, s) => sum + s.totalPriceTzs, 0);
  const lipaTotal = scopedApprovedSales
    .filter((s) => s.paymentType === 'Lipa Polepole')
    .reduce((sum, s) => sum + s.totalPriceTzs, 0);
  const collectedTotal = scopedApprovedSales.reduce(
    (sum, s) => sum + s.payments.reduce((pSum, p) => pSum + p.amountTzs, 0),
    0
  );
  const expenseTotal = scopedExpenses.reduce((sum, e) => sum + e.amountTzs, 0);
  const effectiveVehicleProfitTotal = scopedApprovedSales.reduce(
    (sum, s) => sum + getSaleEffectiveProfit(s, vehicles),
    0
  );
  const netProfit = effectiveVehicleProfitTotal - expenseTotal;

  const handleExportDailyCsv = () => {
    const ok = downloadCsv(
      `bingwa-daily-report-${selectedDate}.csv`,
      ['Date', 'Time', 'Employee', 'Office', 'Category', 'Action', 'Details'],
      dailyLogs.map((l) => [
        l.date,
        l.time,
        staff.find((s) => s.id === l.staffId)?.fullName || 'Staff',
        offices.find((o) => o.id === l.officeId)?.name || 'Magomeni',
        l.category,
        l.action,
        l.details,
      ])
    );
    notify({
      title: ok ? 'Report Exported' : 'Export Unavailable',
      message: ok
        ? `Saved CSV report for ${selectedDate}.`
        : 'Could not generate file download on this browser.',
      tone: ok ? 'success' : 'warning',
    });
  };

  return (
    <div className="space-y-6">
      {/* Header & Print/Export Actions */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-[#0F172A]">
            {canInspectAll
              ? 'Daily & Full-Year Employee Reports'
              : 'My Daily & Full-Year Work Report'}
          </h1>
          <p className="text-xs text-[#475569] mt-0.5">
            {canInspectAll
              ? "Inspect every employee's attendance, sales, and work actions for any date or across all 365 days."
              : 'Track your daily attendance, sales closed, client follow-ups, and 365-day work history.'}
          </p>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          {isBoss && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('boss_profit')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#DCFCE7] border border-[#4ADE80] hover:bg-[#BBF7D0] text-xs font-bold text-[#052E16] cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D]" />
              Boss Profit Sheet (Excel)
            </button>
          )}
          <button
            type="button"
            onClick={handleExportDailyCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#16A34A]" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print Report
          </button>
        </div>
      </div>

      {/* Report Mode Tabs */}
      <div className="no-print flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('daily')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
            activeTab === 'daily'
              ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
              : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-[#F8FAFC]'
          }`}
        >
          <Search className="w-3.5 h-3.5" />
          {canInspectAll ? 'Daily Employee Inspector' : 'My Daily Work Report'}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('annual')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
            activeTab === 'annual'
              ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
              : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-[#F8FAFC]'
          }`}
        >
          <CalendarDays className="w-3.5 h-3.5" />
          {canInspectAll ? '365-Day Year Calendar' : 'My 365-Day Calendar'}
        </button>

        {canInspectAll && (
          <button
            type="button"
            onClick={() => setActiveTab('summary')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'summary'
                ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-[#F8FAFC]'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            Business Summary Report
          </button>
        )}
      </div>

      {/* TAB 1: DAILY EMPLOYEE INSPECTOR */}
      {activeTab === 'daily' && (
        <div className="space-y-5">
          {/* Date & Employee Controls */}
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-end gap-4">
            <div>
              <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                Select Date
              </label>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] focus:border-[#22C55E] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1.5 pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedDate(today)}
                className="px-3 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-[#14532D] text-xs font-semibold cursor-pointer"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(addDaysIso(today, -1))}
                className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-[#475569] text-xs font-semibold cursor-pointer hover:bg-[#F8FAFC]"
              >
                Yesterday
              </button>
            </div>

            <div className="min-w-0 w-full sm:w-auto sm:min-w-[220px] flex-1">
              <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                Select Employee
              </label>
              <select
                value={selectedStaffId}
                onChange={(e) => setSelectedStaffId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] focus:border-[#22C55E] focus:outline-none"
              >
                {canInspectAll && <option value="ALL">All Staff Members</option>}
                {visibleStaffOptions.map((member) => {
                  const role = roles.find((r) => r.id === member.roleId);
                  return (
                    <option key={member.id} value={member.id}>
                      {member.fullName} — {role?.department}
                      {member.status === 'Revoked' ? ' (Former Staff)' : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setNoteOpen((prev) => !prev)}
              className="no-print inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              Add Daily Info / Note
            </button>
          </div>

          {noteOpen && (
            <form
              onSubmit={handleSaveDailyNote}
              className="no-print bg-white border border-[#BBF7D0] rounded-2xl p-4 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center"
            >
              <select
                value={noteCategory}
                onChange={(e) => setNoteCategory(e.target.value as ActivityCategory)}
                aria-label="Work category"
                className="px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-medium text-[#0F172A] focus:border-[#22C55E] focus:outline-none"
              >
                <option value="Customer">Customer Follow-Up</option>
                <option value="Sale">Vehicle Sale / Deal</option>
                <option value="Vehicle">Vehicle Inspection / Yard</option>
                <option value="Document">Document / TRA</option>
                <option value="Expense">Office / Expense</option>
                <option value="IT">IT / Equipment</option>
              </select>
              <select
                value={noteVehicleId}
                onChange={(e) => setNoteVehicleId(e.target.value)}
                aria-label="Link vehicle from system"
                className="px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-medium text-[#0F172A] focus:border-[#22C55E] focus:outline-none lg:w-72"
              >
                <option value="">General Note (No specific car)</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.makeModel} ({v.year}) — {v.regNumber} [{v.status}]
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="Write daily note or sale update (e.g. Sold full payment / Test drive / Buyer follow-up)..."
                className="flex-1 px-3.5 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
                >
                  Save to Today&apos;s Report
                </button>
                <button
                  type="button"
                  onClick={() => setNoteOpen(false)}
                  className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-[#475569] text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Compact Toggle Bar for Employee Cards */}
          {dailyReportEmployees.length > 0 && (
            <div className="no-print flex flex-wrap items-center justify-between gap-2 px-1">
              <p className="text-xs text-[#64748B]">
                Showing <strong className="text-[#0F172A]">{dailyReportEmployees.length}</strong>{' '}
                staff {dailyReportEmployees.length === 1 ? 'report' : 'reports'} • Click any staff
                card to expand full work &amp; deal details
              </p>
              {dailyReportEmployees.length > 1 && (() => {
                const allExpanded = dailyReportEmployees.every((m) => Boolean(expandedStaffIds[m.id]));
                return (
                  <button
                    type="button"
                    onClick={() => {
                      if (allExpanded) {
                        setExpandedStaffIds({});
                      } else {
                        const next: Record<string, boolean> = {};
                        for (const m of dailyReportEmployees) next[m.id] = true;
                        setExpandedStaffIds(next);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-xs font-semibold text-[#334155] cursor-pointer"
                  >
                    {allExpanded ? (
                      <>
                        <ChevronUp className="w-3.5 h-3.5" />
                        Collapse All
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-3.5 h-3.5" />
                        Expand All
                      </>
                    )}
                  </button>
                );
              })()}
            </div>
          )}

          {/* Per-Employee Daily Report Cards (Compact by Default — Click to Expand) */}
          <div
            className={`grid gap-3 items-start ${
              dailyReportEmployees.length === 1
                ? 'grid-cols-1'
                : 'grid-cols-1 lg:grid-cols-2'
            }`}
          >
            {dailyReportEmployees.map((member) => {
              const role = roles.find((r) => r.id === member.roleId);
              const office = offices.find((o) => o.id === member.officeId);
              const empLogs = activityLogs.filter(
                (l) =>
                  l.staffId === member.id &&
                  l.date === selectedDate &&
                  l.category !== 'Attendance'
              );
              const empSales = sales.filter(
                (s) => s.salesStaffId === member.id && s.createdAtDate === selectedDate
              );
              const empDealsHandled = dealFiles.filter((d) => {
                const involvedDirectly =
                  d.receivedByStaffId === member.id ||
                  d.assignedSalesStaffId === member.id ||
                  d.inspectorStaffId === member.id ||
                  d.accountantStaffId === member.id;
                const actedOnDate = d.history.some(
                  (h) =>
                    h.timestamp.startsWith(selectedDate) &&
                    h.actorName.toLowerCase() === member.fullName.toLowerCase()
                );
                return (
                  actedOnDate ||
                  (involvedDirectly && d.createdAtDate === selectedDate)
                );
              });
              const empAllSales = sales.filter(
                (s) =>
                  (s.originalSalesStaffId || s.salesStaffId) === member.id &&
                  isApprovedSale(s) &&
                  s.createdAtDate.startsWith(String(currentYear))
              );
              const empAllSalesValue = empAllSales.reduce(
                (sum, s) => sum + s.totalPriceTzs,
                0
              );
              const empOverdueLipa = sales.filter(
                (s) => s.salesStaffId === member.id && isOverdueLipaSale(s, today)
              );

              // Build employee-specific work notices/alerts (no attendance alerts)
              const notices: Array<{ text: string; tone: 'amber' | 'red' | 'neutral' }> = [];
              if (member.status === 'Revoked') {
                notices.push({
                  text: `Former Staff (Revoked ${member.revokedDate || ''}) — Historical logs preserved`,
                  tone: 'red',
                });
              }
              if (empOverdueLipa.length > 0) {
                notices.push({
                  text: `${empOverdueLipa.length} Lipa Polepole client(s) under ${member.fullName} have overdue installments (${empOverdueLipa[0].customerName})`,
                  tone: 'red',
                });
              }

              const isExpanded = Boolean(expandedStaffIds[member.id]);

              return (
                <div
                  key={member.id}
                  className={`bg-white border rounded-2xl overflow-hidden transition-colors ${
                    isExpanded
                      ? 'border-[#4ADE80]'
                      : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
                  }`}
                >
                  {/* Compact Click-to-Expand Header */}
                  <button
                    type="button"
                    onClick={() => toggleStaffExpand(member.id)}
                    aria-expanded={isExpanded}
                    className="w-full text-left px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-[#0F172A] truncate">
                          {member.fullName}
                        </h3>
                        <StatusBadge variant="neutral">
                          {role?.department || 'Staff'}
                        </StatusBadge>
                        {member.status === 'Revoked' && (
                          <StatusBadge variant="red">Revoked</StatusBadge>
                        )}
                      </div>
                      <p className="text-[11px] text-[#64748B] mt-0.5 truncate">
                        {office?.name || 'Magomeni Main Yard'} •{' '}
                        {member.deskLabel || role?.name || 'Staff'}
                      </p>

                      {/* Compact Summary Counters */}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-medium tabular-nums ${
                            empDealsHandled.length > 0
                              ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#14532D]'
                              : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
                          }`}
                        >
                          Deals: <strong>{empDealsHandled.length}</strong>
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-medium text-[#475569] tabular-nums">
                          Actions: <strong>{empLogs.length}</strong>
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-medium tabular-nums ${
                            empSales.length > 0
                              ? 'bg-[#DCFCE7] border-[#BBF7D0] text-[#14532D]'
                              : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
                          }`}
                        >
                          Sold: <strong>{empSales.length}</strong>
                        </span>
                        {notices.length > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-[#FEF3C7] border border-[#FDE68A] text-[11px] font-medium text-[#92400E] tabular-nums">
                            Alerts: <strong>{notices.length}</strong>
                          </span>
                        )}
                      </div>
                    </div>

                    <div
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold shrink-0 transition-colors ${
                        isExpanded
                          ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#14532D]'
                          : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
                      }`}
                    >
                      <span>{isExpanded ? 'Hide' : 'View'}</span>
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </div>
                  </button>

                  {/* Expanded Full Staff Daily Details */}
                  {isExpanded && (
                    <div className="px-4 pb-4 pt-3 border-t border-[#E2E8F0] bg-[#FCFEFD] space-y-3">
                      {empAllSales.length > 0 && (
                        <div className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] text-[11px] font-medium text-[#14532D] tabular-nums">
                          Total Sales ({currentYear}):&nbsp;<strong>{empAllSales.length}</strong>&nbsp;(
                          {formatTzs(empAllSalesValue)})
                        </div>
                      )}

                      {/* Deal Pipeline Activity Feed for This Staff Member */}
                      {empDealsHandled.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-semibold text-[#15803D]">
                            Deal Pipeline Report ({empDealsHandled.length})
                          </p>
                          {empDealsHandled.map((deal) => {
                            const isFailed = deal.stage === 'Deal Failed';
                            const isWon =
                              deal.stage === 'At Accountant' ||
                              deal.stage === 'At Boss Review' ||
                              deal.stage === 'Completed';
                            const badgeLabel = canInspectAll
                              ? deal.stage
                              : member.roleId === 'role-secretary'
                              ? `Sent to ${deal.assignedDeskLabel}`
                              : member.roleId === 'role-operations'
                              ? deal.stage === 'At Vehicle Inspector'
                                ? 'In Inspection'
                                : `Returned to ${deal.assignedDeskLabel}`
                              : member.roleId === 'role-accountant'
                              ? deal.stage === 'At Accountant'
                                ? 'Pending Costing'
                                : 'Costed & Sent to Boss'
                              : isFailed
                              ? 'Deal Failed'
                              : isWon
                              ? 'Deal Won'
                              : deal.stage === 'At Vehicle Inspector'
                              ? 'Pending at Inspector'
                              : 'Pending';
                            const badgeColor = isFailed
                              ? 'bg-[#FEE2E2] border-[#FECACA] text-[#991B1B]'
                              : isWon
                              ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]'
                              : 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]';
                            return (
                              <div
                                key={deal.id}
                                className={`p-2.5 rounded-xl border flex items-start justify-between gap-2 text-xs ${
                                  isFailed
                                    ? 'bg-[#FEF2F2] border-[#FECACA]'
                                    : isWon
                                    ? 'bg-[#F0FDF4] border-[#BBF7D0]'
                                    : 'bg-[#F8FAFC] border-[#E2E8F0]'
                                }`}
                              >
                                <div>
                                  <p className="font-semibold text-[#0F172A]">
                                    {deal.clientName} ({deal.clientPhone})
                                  </p>
                                  <p className="text-[11px] text-[#334155]">
                                    {deal.visitPurpose} • {deal.assignedDeskLabel}
                                    {deal.selectedVehicleLabel
                                      ? ` • ${deal.selectedVehicleLabel}`
                                      : ''}
                                  </p>
                                  {isFailed && deal.dealFailureReason && (
                                    <p className="text-[11px] text-[#991B1B] mt-0.5 font-medium">
                                      Failure Reason: {deal.dealFailureReason}
                                    </p>
                                  )}
                                  {!isFailed && !isWon && deal.salesPendingNote && (
                                    <p className="text-[11px] text-[#92400E] mt-0.5">
                                      Pending Note: {deal.salesPendingNote}
                                    </p>
                                  )}
                                </div>
                                <span
                                  className={`px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0 ${badgeColor}`}
                                >
                                  {badgeLabel}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Cars Sold Highlight */}
                      {empSales.length > 0 && (
                        <div className="space-y-1.5">
                          {empSales.map((sale) => (
                            <div
                              key={sale.id}
                              className="p-2.5 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] flex items-start gap-2"
                            >
                              <Car className="w-4 h-4 text-[#15803D] mt-0.5 shrink-0" />
                              <div className="text-xs">
                                <p className="font-semibold text-[#14532D]">
                                  Sold {sale.vehicleLabel} ({sale.regNumber}) —{' '}
                                  {formatPaymentPlanLabel(sale.paymentType)}
                                </p>
                                <p className="text-[11px] text-[#166534] tabular-nums">
                                  Customer: {sale.customerName} • Total:{' '}
                                  {formatTzs(sale.totalPriceTzs)}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Employee Notifications / Alerts */}
                      {notices.length > 0 && (
                        <div className="space-y-1.5">
                          {notices.map((n, idx) => (
                            <div
                              key={idx}
                              className={`px-3 py-2 rounded-xl border flex items-start gap-2 text-[11px] font-medium ${
                                n.tone === 'red'
                                  ? 'bg-[#FEE2E2] border-[#FECACA] text-[#991B1B]'
                                  : n.tone === 'amber'
                                  ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#92400E]'
                                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
                              }`}
                            >
                              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                              <span>{n.text}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Employee Activity & Information List */}
                      <div className="pt-2 border-t border-[#E2E8F0]">
                        <p className="text-[11px] font-semibold text-[#64748B] mb-2">
                          Work &amp; Information Logged ({formatReadableDate(selectedDate)})
                        </p>
                        {empLogs.length === 0 ? (
                          <p className="text-xs text-[#64748B]">
                            No work actions or notes logged on this date.
                          </p>
                        ) : (
                          <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                            {empLogs.map((log) => (
                              <div
                                key={log.id}
                                className="p-2.5 rounded-xl bg-white border border-[#E2E8F0] flex items-start justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-[#0F172A]">
                                    {log.action}
                                  </p>
                                  <p className="text-[11px] text-[#475569] mt-0.5">
                                    {log.details}
                                  </p>
                                </div>
                                <span className="text-[11px] font-medium text-[#64748B] tabular-nums shrink-0">
                                  {log.time}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: 365-DAY YEAR CALENDAR */}
      {activeTab === 'annual' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-4">
              <div>
                <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                  Employee (Full-Year Record)
                </label>
                <select
                  value={annualStaffId}
                  onChange={(e) => setAnnualStaffId(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] focus:outline-none"
                >
                  {visibleStaffOptions.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.fullName}
                      {member.status === 'Revoked' ? ' (Former Staff)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                  Year
                </label>
                <select
                  value={annualYear}
                  onChange={(e) => setAnnualYear(Number(e.target.value))}
                  className="px-3.5 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] focus:outline-none"
                >
                  <option value={currentYear}>{currentYear}</option>
                  <option value={currentYear - 1}>{currentYear - 1}</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 text-xs">
              <div className="px-3.5 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0]">
                <span className="text-[#166534]">Active Work Days: </span>
                <strong className="text-[#14532D] tabular-nums">
                  {annualTotals.activeWorkDays}
                </strong>
              </div>
              <div className="px-3.5 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0]">
                <span className="text-[#166534]">Cars Sold ({annualYear}): </span>
                <strong className="text-[#14532D] tabular-nums">
                  {annualTotals.totalSalesYear}
                </strong>
              </div>
              <div className="px-3.5 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <span className="text-[#475569]">Work Actions Logged: </span>
                <strong className="text-[#0F172A] tabular-nums">
                  {annualTotals.totalActions}
                </strong>
              </div>
            </div>
          </div>

          {/* 12-Month Clickable 365-Day Grid */}
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  365-Day Activity Map ({annualYear})
                </h2>
                <p className="text-xs text-[#64748B]">
                  Click any day below to inspect what this employee did on that exact date.
                </p>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-[#64748B]">
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-3 rounded bg-[#F1F5F9] border border-[#E2E8F0]" />
                  No Activity
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-3 rounded bg-[#DCFCE7] border border-[#BBF7D0]" />
                  1–2 Actions
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-3 rounded bg-[#4ADE80] border border-[#22C55E]" />
                  3+ Actions
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {MONTH_NAMES.map((monthName, mIdx) => {
                const daysInMonth = new Date(annualYear, mIdx + 1, 0).getDate();
                return (
                  <div
                    key={monthName}
                    className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]"
                  >
                    <p className="text-xs font-semibold text-[#0F172A] mb-2">
                      {monthName} {annualYear}
                    </p>
                    <div className="grid grid-cols-7 gap-1">
                      {Array.from({ length: daysInMonth }, (_, i) => {
                        const dayNum = i + 1;
                        const iso = `${annualYear}-${String(mIdx + 1).padStart(
                          2,
                          '0'
                        )}-${String(dayNum).padStart(2, '0')}`;
                        const stat = annualDayCounts[iso];
                        const isSelected = iso === selectedDate;
                        const count = stat?.logs || 0;

                        const bgClass =
                          count >= 3
                            ? 'bg-[#4ADE80] text-[#052E16] border-[#22C55E]'
                            : count >= 1
                            ? 'bg-[#DCFCE7] text-[#14532D] border-[#BBF7D0]'
                            : 'bg-white text-[#94A3B8] border-[#E2E8F0]';

                        return (
                          <button
                            key={iso}
                            type="button"
                            onClick={() => {
                              setSelectedDate(iso);
                              setSelectedStaffId(annualStaffId);
                              setActiveTab('daily');
                            }}
                            title={`${iso}: ${count} action(s)`}
                            className={`h-6 rounded text-[10px] font-semibold border cursor-pointer tabular-nums flex items-center justify-center ${bgClass} ${
                              isSelected ? 'ring-2 ring-[#14532D]' : ''
                            }`}
                          >
                            {dayNum}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: BUSINESS SUMMARY REPORT */}
      {activeTab === 'summary' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'day', label: `Day (${selectedDate})` },
                  { id: 'week', label: `Week (${weekRange.start} – ${weekRange.end})` },
                  { id: 'month', label: `Month (${selectedDate.slice(0, 7)})` },
                  { id: 'year', label: `Year (${annualYear})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSummaryScope(opt.id)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    summaryScope === opt.id
                      ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                      : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {offices.length > 1 && (
                <select
                  value={selectedOfficeId}
                  onChange={(e) => setSelectedOfficeId(e.target.value)}
                  aria-label="Filter summary by office yard"
                  className="px-3 py-1.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-medium text-[#0F172A] focus:outline-none"
                >
                  <option value="ALL">All Office Yards</option>
                  {offices.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                aria-label="Pick reference date for summary"
                className="px-3 py-1.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-medium text-[#0F172A] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
              <p className="text-xs text-[#64748B]">Approved Full-Payment Sales</p>
              <p className="text-xl font-bold text-[#0F172A] tabular-nums mt-1">
                {formatTzs(cashTotal)}
              </p>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
              <p className="text-xs text-[#64748B]">Lipa Polepole Contract Value</p>
              <p className="text-xl font-bold text-[#0F172A] tabular-nums mt-1">
                {formatTzs(lipaTotal)}
              </p>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
              <p className="text-xs text-[#64748B]">Total Bank &amp; Mobile Collected</p>
              <p className="text-xl font-bold text-[#14532D] tabular-nums mt-1">
                {formatTzs(collectedTotal)}
              </p>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
              <p className="text-xs text-[#64748B]">
                {canSeeProfits ? 'Net Profit (Boss Verified / Est.)' : 'Recorded Expenses'}
              </p>
              <p className="text-xl font-bold text-[#0F172A] tabular-nums mt-1">
                {canSeeProfits ? formatTzs(netProfit) : formatTzs(expenseTotal)}
              </p>
            </div>
          </div>

          {/* Deal Pipeline Status Snapshot for Selected Scope */}
          {(() => {
            const scopedDeals = dealFiles.filter(
              (d) =>
                inSummaryScope(d.createdAtDate) &&
                (selectedOfficeId === 'ALL' || d.officeId === selectedOfficeId)
            );
            return (
              <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <h3 className="text-xs font-bold text-[#0F172A]">
                      Deal Pipeline Funnel ({summaryLabel})
                    </h3>
                    <p className="text-[11px] text-[#64748B]">
                      Live client files moving from Reception → Sales Desk 1–4 → Inspector →
                      Accountant → Boss
                    </p>
                  </div>
                  <StatusBadge variant="green">{scopedDeals.length} Client File(s)</StatusBadge>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs">
                  {(
                    [
                      ['At Sales Desk', 'Sales Desk'],
                      ['At Vehicle Inspector', 'Inspector'],
                      ['Returned to Sales', 'Back to Sales'],
                      ['At Accountant', 'Accountant'],
                      ['At Boss Review', 'Boss Review'],
                      ['Completed', 'Won & Done'],
                      ['Deal Failed', 'Failed / Lost'],
                    ] as const
                  ).map(([st, lbl]) => (
                    <div
                      key={st}
                      className={`p-2.5 rounded-xl border ${
                        st === 'Deal Failed'
                          ? 'bg-[#FEF2F2] border-[#FECACA]'
                          : st === 'Completed'
                          ? 'bg-[#F0FDF4] border-[#BBF7D0]'
                          : 'bg-[#F8FAFC] border-[#E2E8F0]'
                      }`}
                    >
                      <p
                        className={`text-[11px] ${
                          st === 'Deal Failed' ? 'text-[#991B1B]' : 'text-[#64748B]'
                        }`}
                      >
                        {lbl}
                      </p>
                      <p
                        className={`text-base font-bold tabular-nums ${
                          st === 'Deal Failed' ? 'text-[#991B1B]' : 'text-[#0F172A]'
                        }`}
                      >
                        {scopedDeals.filter((d) => d.stage === st).length}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Corporate Analytics: Monthly Revenue Trend & Expense Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-2xl p-5">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-[#0F172A]">
                    {annualYear} Monthly Sales Revenue Trend
                  </h2>
                  <p className="text-xs text-[#64748B]">
                    Dealership sales performance across all 12 months
                  </p>
                </div>
                {topPerformer && (
                  <StatusBadge variant="green">
                    Top Agent: {topPerformer.name} ({topPerformer.count} deals)
                  </StatusBadge>
                )}
              </div>

              <div className="grid grid-cols-12 gap-1.5 items-end h-36 pt-2">
                {monthlyRevenueBars.map((m) => (
                  <div
                    key={m.label}
                    className="flex flex-col items-center justify-end h-full gap-1.5"
                    title={`${m.label} ${annualYear}: ${formatTzs(m.rev)}`}
                  >
                    <div className="w-full flex-1 flex items-end justify-center">
                      <div
                        className={`w-full max-w-[22px] rounded-t-md transition-all ${
                          m.rev > 0 ? 'bg-[#4ADE80]' : 'bg-[#F1F5F9]'
                        }`}
                        style={{ height: `${m.rev > 0 ? m.pct : 6}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-medium text-[#64748B]">
                      {m.label}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Expense Breakdown &amp; Receivables
                </h2>
                <p className="text-xs text-[#64748B]">
                  Outstanding Lipa Polepole Debt:{' '}
                  <strong className="text-[#0F172A] tabular-nums">
                    {formatTzs(outstandingDebtTotal)}
                  </strong>
                </p>
              </div>

              {expenseCategoryBreakdown.length === 0 ? (
                <p className="text-xs text-[#64748B] py-6 text-center bg-[#F8FAFC] rounded-xl border border-[#E2E8F0]">
                  No approved expenses in this period.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {expenseCategoryBreakdown.slice(0, 5).map((item) => (
                    <div key={item.category} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[#334155]">
                          {item.category}
                        </span>
                        <span className="font-semibold text-[#0F172A] tabular-nums">
                          {formatTzs(item.amount)} ({item.pct}%)
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#F1F5F9] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#4ADE80]"
                          style={{ width: `${item.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Per-Staff Performance Breakdown */}
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Staff Productivity &amp; Sales Breakdown
                </h2>
                <p className="text-xs text-[#64748B]">
                  Scoped to: {summaryLabel}
                </p>
              </div>
              <User className="w-4 h-4 text-[#16A34A]" />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase">
                    <th className="py-2.5 pr-3">Employee</th>
                    <th className="py-2.5 pr-3">Department</th>
                    <th className="py-2.5 pr-3">Days Checked In</th>
                    <th className="py-2.5 pr-3">Logged Actions</th>
                    <th className="py-2.5 pr-3">Deals Closed</th>
                    <th className="py-2.5 text-right">Total Deal Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-xs">
                  {visibleStaffOptions.map((member) => {
                    const role = roles.find((r) => r.id === member.roleId);
                    const attCount = attendance.filter(
                      (a) => a.staffId === member.id && inSummaryScope(a.date)
                    ).length;
                    const actCount = activityLogs.filter(
                      (l) => l.staffId === member.id && inSummaryScope(l.date)
                    ).length;
                    const memberSales = scopedApprovedSales.filter(
                      (s) => s.salesStaffId === member.id
                    );
                    const memberDealValue = memberSales.reduce(
                      (sum, s) => sum + s.totalPriceTzs,
                      0
                    );
                    return (
                      <tr key={member.id}>
                        <td className="py-3 pr-3 font-semibold text-[#0F172A]">
                          {member.fullName}
                          {member.status === 'Revoked' && (
                            <span className="ml-2 text-[10px] text-[#991B1B]">(Former)</span>
                          )}
                        </td>
                        <td className="py-3 pr-3 text-[#475569]">{role?.department}</td>
                        <td className="py-3 pr-3 tabular-nums">{attCount}</td>
                        <td className="py-3 pr-3 tabular-nums">{actCount}</td>
                        <td className="py-3 pr-3 tabular-nums">{memberSales.length}</td>
                        <td className="py-3 text-right font-semibold tabular-nums">
                          {formatTzs(memberDealValue)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Sold Vehicles Register for Selected Day / Week / Month / Year */}
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Vehicles Sold ({scopedApprovedSales.length})
                </h2>
                <p className="text-xs text-[#64748B]">
                  Complete sold vehicle records for {summaryLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const ok = downloadCsv(
                    `bingwa-sold-vehicles-${summaryLabel.replace(/\s+/g, '_')}.csv`,
                    [
                      'Date',
                      'Vehicle',
                      'Plate',
                      'Buyer',
                      'Phone',
                      'Payment Type',
                      'Sales Agent',
                      'Total Price (TZS)',
                      'Paid (TZS)',
                      'Balance (TZS)',
                    ],
                    scopedApprovedSales.map((s) => {
                      const paid = s.payments.reduce((pSum, p) => pSum + p.amountTzs, 0);
                      const agent = staff.find((st) => st.id === s.salesStaffId);
                      return [
                        s.createdAtDate,
                        s.vehicleLabel,
                        s.regNumber,
                        s.customerName,
                        s.customerPhone,
                        s.paymentType,
                        agent?.fullName || 'Staff',
                        String(s.totalPriceTzs),
                        String(paid),
                        String(Math.max(0, s.totalPriceTzs - paid)),
                      ];
                    })
                  );
                  notify({
                    title: ok ? 'Sold Vehicles Exported' : 'No Data',
                    message: ok
                      ? `Downloaded sold vehicles CSV for ${summaryLabel}.`
                      : 'Export could not be started.',
                    tone: ok ? 'success' : 'warning',
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] hover:bg-[#DCFCE7] text-[#14532D] text-xs font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export Sold Cars CSV
              </button>
            </div>

            {scopedApprovedSales.length === 0 ? (
              <p className="text-xs text-[#64748B] py-5 text-center bg-[#F8FAFC] rounded-xl border border-[#E2E8F0]">
                No approved vehicle sales recorded in this {summaryScope}.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase">
                      <th className="py-2.5 pr-3">Date</th>
                      <th className="py-2.5 pr-3">Vehicle &amp; Plate</th>
                      <th className="py-2.5 pr-3">Buyer</th>
                      <th className="py-2.5 pr-3">Sales Agent</th>
                      <th className="py-2.5 pr-3">Plan</th>
                      <th className="py-2.5 pr-3 text-right">Total Price</th>
                      <th className="py-2.5 text-right">Paid / Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] text-xs">
                    {scopedApprovedSales.map((s) => {
                      const paid = s.payments.reduce((pSum, p) => pSum + p.amountTzs, 0);
                      const bal = Math.max(0, s.totalPriceTzs - paid);
                      const agent = staff.find((st) => st.id === s.salesStaffId);
                      return (
                        <tr key={s.id}>
                          <td className="py-3 pr-3 tabular-nums text-[#475569]">
                            {s.createdAtDate}
                          </td>
                          <td className="py-3 pr-3">
                            <p className="font-semibold text-[#0F172A]">{s.vehicleLabel}</p>
                            <p className="text-[11px] text-[#64748B]">{s.regNumber}</p>
                          </td>
                          <td className="py-3 pr-3">
                            <p className="font-medium text-[#0F172A]">{s.customerName}</p>
                            <p className="text-[11px] text-[#64748B]">{s.customerPhone}</p>
                          </td>
                          <td className="py-3 pr-3 text-[#475569]">
                            {agent?.fullName || 'Staff'}
                          </td>
                          <td className="py-3 pr-3">
                            <StatusBadge variant={s.paymentType === 'Cash' ? 'green' : 'amber'}>
                              {formatPaymentPlanLabel(s.paymentType)}
                            </StatusBadge>
                          </td>
                          <td className="py-3 pr-3 text-right font-semibold tabular-nums text-[#0F172A]">
                            {formatTzs(s.totalPriceTzs)}
                          </td>
                          <td className="py-3 text-right tabular-nums">
                            <p className="font-semibold text-[#14532D]">{formatTzs(paid)}</p>
                            <p className="text-[11px] text-[#64748B]">
                              Bal: {formatTzs(bal)}
                            </p>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
