import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  RefreshCw,
  Search,
  Send,
  Share2,
  Users,
} from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import { useLocalTodayIso } from '../hooks/useLocalTodayIso';
import type {
  ActivityLog,
  AttendanceRecord,
  ClientDealFile,
  LeadRecord,
  OfficeBranch,
  RoleDefinition,
  SaleRecord,
  StaffMember,
  Vehicle,
} from '../types/app';
import { apiRequest } from '../utils/apiClient';
import {
  addDaysIso,
  formatPaymentPlanLabel,
  formatReadableDate,
  formatTzs,
  getTanzaniaDateTimeLabel,
} from '../utils/formatters';
import {
  downloadTeamExcelWorkbook,
  downloadTeamReportPdf,
  printTeamReportPdf,
  sendTeamExcelToBossWhatsApp,
  type TeamAgentSummaryRow,
  type TeamAttendanceDetailRow,
  type TeamDealDetailRow,
  type TeamReportExportPayload,
  type TeamSaleDetailRow,
} from '../utils/teamReportExport';

type PeriodFilter = 'today' | 'week' | 'month' | 'year' | 'all' | 'custom';
type ViewTab = 'sales_agents' | 'all_users' | 'sales_register';

interface TeamFullApiResponse {
  ok?: boolean;
  generatedAt?: string;
  bossContact?: {
    fullName: string;
    phone: string;
    email: string;
  } | null;
  offices?: OfficeBranch[];
  roles?: RoleDefinition[];
  staff?: StaffMember[];
  vehicles?: Vehicle[];
  sales?: SaleRecord[];
  dealFiles?: ClientDealFile[];
  leads?: LeadRecord[];
  attendance?: AttendanceRecord[];
  activityLogs?: ActivityLog[];
}

function getSalePaidTotal(sale: SaleRecord): number {
  const fromPayments = Array.isArray(sale.payments)
    ? sale.payments.reduce((sum, p) => sum + (Number(p.amountTzs) || 0), 0)
    : 0;
  return fromPayments > 0 ? fromPayments : Number(sale.depositTzs) || 0;
}

export function TeamReportsPage() {
  const app = useApp();
  const { notify } = useNotifications();
  const today = useLocalTodayIso();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feed, setFeed] = useState<TeamFullApiResponse | null>(null);

  const [period, setPeriod] = useState<PeriodFilter>('month');
  const [customFrom, setCustomFrom] = useState<string>(() => addDaysIso(today, -30));
  const [customTo, setCustomTo] = useState<string>(today);
  const [selectedAgentId, setSelectedAgentId] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<ViewTab>('sales_agents');
  const [expandedAgentIds, setExpandedAgentIds] = useState<Record<string, boolean>>({});
  const [bossPhoneInput, setBossPhoneInput] = useState('');
  const [sendingWa, setSendingWa] = useState(false);

  const fetchFullTeamFeed = useCallback(async (): Promise<{
    data: TeamFullApiResponse | null;
    error: string | null;
  }> => {
    if (app.serverConnected) {
      const res = await apiRequest<TeamFullApiResponse>('', '/api/reports/team-full', {
        method: 'GET',
        timeoutMs: 15_000,
      });
      if (res.ok && res.data?.ok) {
        return { data: res.data, error: null };
      }
      if (res.status !== 0) {
        return { data: null, error: res.error || 'Unable to load full team reports.' };
      }
    }

    const localBoss =
      app.staff.find((s) => s.isPrimaryDirector && s.status !== 'Revoked') ||
      app.staff.find((s) => s.roleId === 'role-boss');
    return {
      data: {
        ok: true,
        generatedAt: new Date().toISOString(),
        bossContact: localBoss
          ? { fullName: localBoss.fullName, phone: localBoss.phone, email: localBoss.email }
          : null,
        offices: app.offices,
        roles: app.roles,
        staff: app.staff,
        vehicles: app.vehicles,
        sales: app.sales,
        dealFiles: app.dealFiles,
        leads: app.leads,
        attendance: app.attendance,
        activityLogs: app.activityLogs,
      },
      error: null,
    };
  }, [
    app.activityLogs,
    app.attendance,
    app.dealFiles,
    app.leads,
    app.offices,
    app.roles,
    app.sales,
    app.serverConnected,
    app.staff,
    app.vehicles,
  ]);

  const loadFullTeamReport = useCallback(async () => {
    setRefreshing(true);
    setLoadError(null);
    const { data, error } = await fetchFullTeamFeed();
    if (data) {
      setFeed(data);
      const phone = data.bossContact?.phone || '';
      if (phone) setBossPhoneInput((prev) => (prev.trim() ? prev : phone));
    } else if (error) {
      setLoadError(error);
    }
    setLoading(false);
    setRefreshing(false);
  }, [fetchFullTeamFeed]);

  useEffect(() => {
    let active = true;
    void fetchFullTeamFeed().then(({ data, error }) => {
      if (!active) return;
      if (data) {
        setFeed(data);
        const phone = data.bossContact?.phone || '';
        if (phone) setBossPhoneInput((prev) => (prev.trim() ? prev : phone));
      } else if (error) {
        setLoadError(error);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [fetchFullTeamFeed]);

  const offices = useMemo(() => feed?.offices || app.offices, [app.offices, feed?.offices]);
  const roles = useMemo(() => feed?.roles || app.roles, [app.roles, feed?.roles]);
  const allStaff = useMemo(() => feed?.staff || app.staff, [app.staff, feed?.staff]);
  const allSales = useMemo(() => feed?.sales || app.sales, [app.sales, feed?.sales]);
  const allDeals = useMemo(() => feed?.dealFiles || app.dealFiles, [app.dealFiles, feed?.dealFiles]);
  const allLeads = useMemo(() => feed?.leads || app.leads, [app.leads, feed?.leads]);
  const allAttendance = useMemo(
    () => feed?.attendance || app.attendance,
    [app.attendance, feed?.attendance]
  );
  const allLogs = useMemo(
    () => feed?.activityLogs || app.activityLogs,
    [app.activityLogs, feed?.activityLogs]
  );

  const dateBounds = useMemo(() => {
    if (period === 'today') {
      return { from: today, to: today, label: `Today (${formatReadableDate(today)})`, slug: today };
    }
    if (period === 'week') {
      const from = addDaysIso(today, -6);
      return { from, to: today, label: `Last 7 Days (${from} to ${today})`, slug: `7d_${today}` };
    }
    if (period === 'month') {
      const monthStart = `${today.slice(0, 7)}-01`;
      return {
        from: monthStart,
        to: today,
        label: `This Month (${today.slice(0, 7)})`,
        slug: today.slice(0, 7),
      };
    }
    if (period === 'year') {
      const year = today.slice(0, 4);
      return { from: `${year}-01-01`, to: today, label: `Year ${year}`, slug: year };
    }
    if (period === 'custom') {
      const from = customFrom || today;
      const to = customTo || today;
      return { from, to, label: `${from} to ${to}`, slug: `${from}_to_${to}` };
    }
    return { from: '', to: '', label: 'All Time', slug: `all_${today}` };
  }, [customFrom, customTo, period, today]);

  const isDateInRange = useCallback(
    (isoDate?: string) => {
      if (!dateBounds.from && !dateBounds.to) return true;
      if (!isoDate) return false;
      const d = isoDate.slice(0, 10);
      if (dateBounds.from && d < dateBounds.from) return false;
      if (dateBounds.to && d > dateBounds.to) return false;
      return true;
    },
    [dateBounds.from, dateBounds.to]
  );

  const roleNameById = useMemo(
    () => new Map(roles.map((r) => [r.id, r])),
    [roles]
  );
  const officeNameById = useMemo(
    () => new Map(offices.map((o) => [o.id, o.name])),
    [offices]
  );
  const staffById = useMemo(
    () => new Map(allStaff.map((s) => [s.id, s])),
    [allStaff]
  );

  const salesAgentsList = useMemo(
    () =>
      allStaff.filter(
        (m) =>
          m.roleId === 'role-sales' ||
          roleNameById.get(m.roleId)?.department?.toLowerCase().includes('sales')
      ),
    [allStaff, roleNameById]
  );

  const filteredSales = useMemo(() => {
    return allSales.filter((s) => {
      if (s.approvalStatus === 'Declined') return false;
      if (!isDateInRange(s.createdAtDate)) return false;
      if (selectedAgentId !== 'ALL' && s.salesStaffId !== selectedAgentId) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const agentName = staffById.get(s.salesStaffId)?.fullName?.toLowerCase() || '';
        const match =
          agentName.includes(q) ||
          s.customerName.toLowerCase().includes(q) ||
          s.vehicleLabel.toLowerCase().includes(q) ||
          s.regNumber.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [allSales, isDateInRange, searchQuery, selectedAgentId, staffById]);

  const filteredDeals = useMemo(() => {
    return allDeals.filter((d) => {
      if (!isDateInRange(d.createdAtDate)) return false;
      if (selectedAgentId !== 'ALL' && d.assignedSalesStaffId !== selectedAgentId) return false;
      return true;
    });
  }, [allDeals, isDateInRange, selectedAgentId]);

  const filteredLeads = useMemo(() => {
    return allLeads.filter((l) => {
      if (!isDateInRange(l.createdAtDate)) return false;
      if (selectedAgentId !== 'ALL' && l.salesStaffId !== selectedAgentId) return false;
      return true;
    });
  }, [allLeads, isDateInRange, selectedAgentId]);

  const filteredAttendance = useMemo(() => {
    return allAttendance.filter((a) => {
      if (!isDateInRange(a.date)) return false;
      if (selectedAgentId !== 'ALL' && a.staffId !== selectedAgentId) return false;
      return true;
    });
  }, [allAttendance, isDateInRange, selectedAgentId]);

  const filteredLogs = useMemo(() => {
    return allLogs.filter((l) => {
      if (!isDateInRange(l.date)) return false;
      if (selectedAgentId !== 'ALL' && l.staffId !== selectedAgentId) return false;
      return true;
    });
  }, [allLogs, isDateInRange, selectedAgentId]);

  const buildSummaryRow = useCallback(
    (member: StaffMember): TeamAgentSummaryRow => {
      const role = roleNameById.get(member.roleId);
      const memberAtt = filteredAttendance.filter((a) => a.staffId === member.id);
      const memberDeals = filteredDeals.filter(
        (d) =>
          d.assignedSalesStaffId === member.id ||
          d.receivedByStaffId === member.id ||
          d.inspectorStaffId === member.id ||
          d.accountantStaffId === member.id
      );
      const memberLeads = filteredLeads.filter((l) => l.salesStaffId === member.id);
      const memberSales = filteredSales.filter((s) => s.salesStaffId === member.id);
      const memberLogs = filteredLogs.filter((l) => l.staffId === member.id);

      let totalSalesTzs = 0;
      let totalCollectedTzs = 0;
      for (const s of memberSales) {
        totalSalesTzs += Number(s.totalPriceTzs) || 0;
        totalCollectedTzs += getSalePaidTotal(s);
      }

      const latest = memberLogs[0];
      return {
        staffId: member.id,
        fullName: member.fullName,
        roleName: role?.name || 'Staff',
        department: role?.department || 'Operations',
        deskLabel: member.deskLabel || '',
        officeName: officeNameById.get(member.officeId) || 'Magomeni Yard',
        phone: member.phone || '-',
        status: member.status,
        daysPresent: memberAtt.length,
        lateDays: memberAtt.filter((a) => a.status === 'Late').length,
        leadsAssigned: memberLeads.length,
        dealsHandled: memberDeals.length,
        dealsClosed: memberDeals.filter((d) => d.stage === 'Completed' || d.dealOutcome === 'Won')
          .length,
        salesCount: memberSales.length,
        totalSalesTzs,
        totalCollectedTzs,
        outstandingBalanceTzs: Math.max(0, totalSalesTzs - totalCollectedTzs),
        activityCount: memberLogs.length,
        latestActivity: latest ? `${latest.date}: ${latest.action}` : 'No logged activity',
      };
    },
    [
      filteredAttendance,
      filteredDeals,
      filteredLeads,
      filteredLogs,
      filteredSales,
      officeNameById,
      roleNameById,
    ]
  );

  const salesAgentRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return salesAgentsList
      .filter((m) => selectedAgentId === 'ALL' || m.id === selectedAgentId)
      .map(buildSummaryRow)
      .filter((row) =>
        !q
          ? true
          : row.fullName.toLowerCase().includes(q) ||
            row.deskLabel.toLowerCase().includes(q) ||
            row.officeName.toLowerCase().includes(q)
      )
      .sort((a, b) => b.totalSalesTzs - a.totalSalesTzs || b.dealsHandled - a.dealsHandled);
  }, [buildSummaryRow, salesAgentsList, searchQuery, selectedAgentId]);

  const allUserRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allStaff
      .filter((m) => selectedAgentId === 'ALL' || m.id === selectedAgentId)
      .map(buildSummaryRow)
      .filter((row) =>
        !q
          ? true
          : row.fullName.toLowerCase().includes(q) ||
            row.roleName.toLowerCase().includes(q) ||
            row.department.toLowerCase().includes(q)
      )
      .sort((a, b) => b.totalSalesTzs - a.totalSalesTzs || b.activityCount - a.activityCount);
  }, [allStaff, buildSummaryRow, searchQuery, selectedAgentId]);

  const exportPayload = useMemo<TeamReportExportPayload>(() => {
    let totalSalesValueTzs = 0;
    let totalCollectedTzs = 0;
    const saleRows: TeamSaleDetailRow[] = filteredSales.map((s) => {
      const total = Number(s.totalPriceTzs) || 0;
      const paid = getSalePaidTotal(s);
      totalSalesValueTzs += total;
      totalCollectedTzs += paid;
      return {
        date: s.createdAtDate,
        agentName: staffById.get(s.salesStaffId)?.fullName || 'Sales Agent',
        clientName: s.customerName,
        clientPhone: s.customerPhone || '-',
        vehicleLabel: s.vehicleLabel,
        regNumber: s.regNumber,
        paymentPlan: s.paymentType,
        totalPriceTzs: total,
        paidTzs: paid,
        balanceTzs: Math.max(0, total - paid),
        approvalStatus: s.approvalStatus,
        nextDueDate: s.nextDueDate || '-',
      };
    });

    const attendanceRows: TeamAttendanceDetailRow[] = filteredAttendance.map((a) => {
      const member = staffById.get(a.staffId);
      const role = member ? roleNameById.get(member.roleId) : undefined;
      return {
        date: a.date,
        staffName: member?.fullName || 'Staff',
        roleName: role?.name || 'Staff',
        officeName: officeNameById.get(a.officeId) || 'Magomeni Yard',
        checkInTime: a.checkInTime,
        checkOutTime: a.checkOutTime || '',
        status: a.status,
        method: a.verificationMethod,
      };
    });

    const dealRows: TeamDealDetailRow[] = filteredDeals.map((d) => ({
      date: d.createdAtDate,
      agentName: staffById.get(d.assignedSalesStaffId)?.fullName || d.assignedDeskLabel || 'Sales',
      dealType: d.dealDirection || d.visitPurpose,
      clientName: d.clientName,
      vehicleText:
        d.selectedVehicleLabel ||
        d.buyInMakeModel ||
        d.receptionNotes?.slice(0, 45) ||
        'Vehicle Inquiry',
      stage: d.stage,
      quotedPriceTzs: Number(d.agreedPriceTzs || d.buyInTargetSellingPriceTzs || 0),
    }));

    const selectedAgentName =
      selectedAgentId === 'ALL'
        ? 'All Sales Agents & All Company Users'
        : staffById.get(selectedAgentId)?.fullName || 'Selected Staff';

    return {
      reportTitle:
        selectedAgentId === 'ALL'
          ? 'Full Sales Team & All Users Report'
          : `Sales Agent Report — ${selectedAgentName}`,
      periodLabel: dateBounds.label,
      generatedBy: app.currentUser?.fullName || 'Isihaka Mwinyimadi',
      generatedAtLabel: getTanzaniaDateTimeLabel(),
      dateSlug: dateBounds.slug,
      scopeLabel: selectedAgentName,
      totals: {
        totalStaff: allUserRows.length,
        salesAgentsCount: salesAgentRows.length,
        attendanceEntries: filteredAttendance.length,
        totalDeals: filteredDeals.length,
        totalSalesCount: filteredSales.length,
        totalSalesValueTzs,
        totalCollectedTzs,
        totalBalanceTzs: Math.max(0, totalSalesValueTzs - totalCollectedTzs),
        totalActivities: filteredLogs.length,
      },
      salesAgentRows,
      allUserRows,
      saleRows,
      attendanceRows,
      dealRows,
    };
  }, [
    allUserRows,
    app.currentUser?.fullName,
    dateBounds.label,
    dateBounds.slug,
    filteredAttendance,
    filteredDeals,
    filteredLogs.length,
    filteredSales,
    officeNameById,
    roleNameById,
    salesAgentRows,
    selectedAgentId,
    staffById,
  ]);

  const canNativeShareFile = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function';
  }, []);

  const handleDownloadExcel = () => {
    const file = downloadTeamExcelWorkbook(exportPayload);
    notify({
      title: 'Excel Report Downloaded',
      message: `${file} saved with 5 worksheets (Summary, Sales Agents, All Users, Sales & Attendance).`,
      tone: 'success',
      recordInHistory: false,
    });
  };

  const handleSendWhatsAppBoss = async (useNativeShare = false) => {
    if (sendingWa) return;
    setSendingWa(true);
    try {
      const targetPhone = bossPhoneInput.trim() || feed?.bossContact?.phone || '';
      const result = await sendTeamExcelToBossWhatsApp(exportPayload, targetPhone, useNativeShare);
      notify({
        title: result.mode === 'native_share' ? 'Excel Report Shared' : 'Boss WhatsApp Ready',
        message: result.message,
        tone: 'success',
        recordInHistory: false,
      });
    } finally {
      setSendingWa(false);
    }
  };

  const handleDownloadPdf = () => {
    const file = downloadTeamReportPdf(exportPayload);
    notify({
      title: 'PDF Report Downloaded',
      message: `${file} downloaded cleanly in A4 format.`,
      tone: 'success',
      recordInHistory: false,
    });
  };

  const handlePrintPdf = () => {
    printTeamReportPdf(exportPayload);
  };

  return (
    <div className="space-y-5">
      {/* Header + Action Toolbar */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-[#16A34A]" />
              <h1 className="text-base sm:text-lg font-bold text-[#0F172A]">
                Team Sales &amp; Full User Reports
              </h1>
              <span className="px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] text-[10px] font-bold">
                Read-Only
              </span>
            </div>
            <p className="text-xs text-[#64748B] mt-0.5">
              View all sales agents&apos; performance &amp; generate the complete all-user report for Boss (Excel / WhatsApp / PDF).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadFullTeamReport()}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-xs font-semibold text-[#334155] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleDownloadExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#ECFDF5] border border-[#86EFAC] hover:bg-[#DCFCE7] text-xs font-bold text-[#14532D] cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Download Excel (.xlsx)
            </button>
            <button
              type="button"
              disabled={sendingWa}
              onClick={() => void handleSendWhatsAppBoss(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {sendingWa ? 'Preparing...' : 'Send Excel to Boss (WhatsApp)'}
            </button>
            {canNativeShareFile && (
              <button
                type="button"
                disabled={sendingWa}
                onClick={() => void handleSendWhatsAppBoss(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F0FDF4] border border-[#86EFAC] hover:bg-[#DCFCE7] text-xs font-bold text-[#15803D] cursor-pointer"
                title="Share .xlsx file directly via phone WhatsApp"
              >
                <Share2 className="w-3.5 h-3.5" />
                Share File
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-bold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print PDF
            </button>
          </div>
        </div>

        {/* Filters + Boss Personal WhatsApp Number */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 pt-2 border-t border-[#F1F5F9]">
          <div className="lg:col-span-3">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1">
              Report Period
            </label>
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as PeriodFilter)}
              className="w-full px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs font-semibold text-[#0F172A] focus:border-[#22C55E] focus:outline-none"
            >
              <option value="today">Today ({today})</option>
              <option value="week">Last 7 Days</option>
              <option value="month">This Month ({today.slice(0, 7)})</option>
              <option value="year">This Year ({today.slice(0, 4)})</option>
              <option value="all">All Time (Full History)</option>
              <option value="custom">Custom Date Range</option>
            </select>
          </div>

          {period === 'custom' && (
            <>
              <div className="lg:col-span-2">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1">
                  From Date
                </label>
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1">
                  To Date
                </label>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs"
                />
              </div>
            </>
          )}

          <div className={period === 'custom' ? 'lg:col-span-2' : 'lg:col-span-3'}>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1">
              Filter Agent / Staff
            </label>
            <select
              value={selectedAgentId}
              onChange={(e) => setSelectedAgentId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs font-semibold text-[#0F172A] focus:border-[#22C55E] focus:outline-none"
            >
              <option value="ALL">All Sales Agents &amp; All Staff ({allStaff.length})</option>
              <optgroup label="Sales Agents">
                {salesAgentsList.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.fullName} {agent.deskLabel ? `(${agent.deskLabel})` : ''}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Other Staff">
                {allStaff
                  .filter((m) => !salesAgentsList.some((sa) => sa.id === m.id))
                  .map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.fullName} ({roleNameById.get(member.roleId)?.name || 'Staff'})
                    </option>
                  ))}
              </optgroup>
            </select>
          </div>

          <div className={period === 'custom' ? 'lg:col-span-3' : 'lg:col-span-3'}>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1">
              Search Name / Client / Plate
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search agent, client, plate..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs focus:border-[#22C55E] focus:outline-none"
              />
            </div>
          </div>

          <div className={period === 'custom' ? 'lg:col-span-12' : 'lg:col-span-3'}>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#15803D] mb-1">
              Boss Personal WhatsApp {feed?.bossContact?.fullName ? `(${feed.bossContact.fullName})` : ''}
            </label>
            <input
              type="tel"
              value={bossPhoneInput}
              onChange={(e) => setBossPhoneInput(e.target.value)}
              placeholder="+255 7XX XXX XXX"
              className="w-full px-3 py-2 rounded-xl bg-[#F0FDF4] border border-[#86EFAC] text-xs font-semibold text-[#052E16] focus:border-[#22C55E] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {loadError && (
        <div className="rounded-xl bg-[#FEE2E2] border border-[#FECACA] px-4 py-3 text-xs font-medium text-[#991B1B]">
          {loadError}
        </div>
      )}

      {/* Executive KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-3.5">
          <p className="text-[11px] font-semibold text-[#64748B]">Sales Agents / All Staff</p>
          <p className="text-lg font-bold text-[#0F172A] mt-1">
            {exportPayload.totals.salesAgentsCount}{' '}
            <span className="text-xs font-medium text-[#64748B]">
              / {exportPayload.totals.totalStaff} total
            </span>
          </p>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-3.5">
          <p className="text-[11px] font-semibold text-[#64748B]">Deals Handled</p>
          <p className="text-lg font-bold text-[#0F172A] mt-1">
            {exportPayload.totals.totalDeals}
          </p>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-3.5">
          <p className="text-[11px] font-semibold text-[#64748B]">Total Sales Value</p>
          <p className="text-base sm:text-lg font-bold text-[#0F172A] mt-1">
            {formatTzs(exportPayload.totals.totalSalesValueTzs)}
          </p>
          <p className="text-[10px] text-[#64748B]">{exportPayload.totals.totalSalesCount} sales</p>
        </div>
        <div className="bg-[#F0FDF4] border border-[#BBF7D0] rounded-2xl p-3.5">
          <p className="text-[11px] font-semibold text-[#166534]">Cash Collected</p>
          <p className="text-base sm:text-lg font-bold text-[#14532D] mt-1">
            {formatTzs(exportPayload.totals.totalCollectedTzs)}
          </p>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-3.5 col-span-2 lg:col-span-1">
          <p className="text-[11px] font-semibold text-[#64748B]">Lipa Polepole Balance</p>
          <p className="text-base sm:text-lg font-bold text-[#B45309] mt-1">
            {formatTzs(exportPayload.totals.totalBalanceTzs)}
          </p>
        </div>
      </div>

      {/* View Switcher Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('sales_agents')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
            activeTab === 'sales_agents'
              ? 'bg-[#0F172A] text-white'
              : 'bg-white border border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          Sales Agents Reports ({salesAgentRows.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('all_users')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
            activeTab === 'all_users'
              ? 'bg-[#0F172A] text-white'
              : 'bg-white border border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          Full Report — All Users ({allUserRows.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('sales_register')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
            activeTab === 'sales_register'
              ? 'bg-[#0F172A] text-white'
              : 'bg-white border border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          Sales &amp; Lipa Polepole ({exportPayload.saleRows.length})
        </button>
      </div>

      {loading ? (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-10 text-center text-xs font-semibold text-[#64748B]">
          Loading full sales team &amp; all-user reports...
        </div>
      ) : activeTab === 'sales_agents' ? (
        <div className="space-y-3">
          {salesAgentRows.length === 0 ? (
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-8 text-center text-xs text-[#64748B]">
              No sales agents match the current filter.
            </div>
          ) : (
            salesAgentRows.map((agent) => {
              const expanded = Boolean(expandedAgentIds[agent.staffId]);
              const agentSales = filteredSales.filter((s) => s.salesStaffId === agent.staffId);
              const agentDeals = filteredDeals.filter((d) => d.assignedSalesStaffId === agent.staffId);
              const agentAtt = filteredAttendance.filter((a) => a.staffId === agent.staffId);

              return (
                <div
                  key={agent.staffId}
                  className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedAgentIds((prev) => ({
                        ...prev,
                        [agent.staffId]: !prev[agent.staffId],
                      }))
                    }
                    className="w-full text-left p-4 hover:bg-[#F8FAFC] transition-colors flex flex-col md:flex-row md:items-center md:justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-[#0F172A]">{agent.fullName}</h3>
                        {agent.deskLabel && (
                          <span className="px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[10px] font-semibold text-[#334155]">
                            {agent.deskLabel}
                          </span>
                        )}
                        <StatusBadge variant={agent.status === 'Active' ? 'green' : 'red'}>
                          {agent.status}
                        </StatusBadge>
                      </div>
                      <p className="text-[11px] text-[#64748B] mt-0.5">
                        {agent.officeName} • {agent.phone} • {agent.latestActivity}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 sm:gap-5">
                      <div className="text-left md:text-right">
                        <p className="text-[10px] text-[#64748B] uppercase font-semibold">Present</p>
                        <p className="text-xs font-bold text-[#0F172A]">{agent.daysPresent}d</p>
                      </div>
                      <div className="text-left md:text-right">
                        <p className="text-[10px] text-[#64748B] uppercase font-semibold">Deals</p>
                        <p className="text-xs font-bold text-[#0F172A]">
                          {agent.dealsHandled} ({agent.dealsClosed} won)
                        </p>
                      </div>
                      <div className="text-left md:text-right">
                        <p className="text-[10px] text-[#64748B] uppercase font-semibold">Sales</p>
                        <p className="text-xs font-bold text-[#0F172A]">
                          {agent.salesCount} • {formatTzs(agent.totalSalesTzs)}
                        </p>
                      </div>
                      <div className="text-left md:text-right">
                        <p className="text-[10px] text-[#166534] uppercase font-semibold">Collected</p>
                        <p className="text-xs font-bold text-[#15803D]">
                          {formatTzs(agent.totalCollectedTzs)}
                        </p>
                      </div>
                      {expanded ? (
                        <ChevronUp className="w-4 h-4 text-[#64748B]" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#64748B]" />
                      )}
                    </div>
                  </button>

                  {expanded && (
                    <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-4">
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {/* Agent Sales */}
                        <div className="bg-white border border-[#E2E8F0] rounded-xl p-3">
                          <p className="text-xs font-bold text-[#0F172A] mb-2">
                            Sales Recorded ({agentSales.length})
                          </p>
                          {agentSales.length === 0 ? (
                            <p className="text-[11px] text-[#64748B]">No sales in this period.</p>
                          ) : (
                            <div className="space-y-2 max-h-56 overflow-y-auto">
                              {agentSales.map((s) => {
                                const paid = getSalePaidTotal(s);
                                return (
                                  <div
                                    key={s.id}
                                    className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[11px]"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-bold text-[#0F172A]">
                                        {s.vehicleLabel} ({s.regNumber})
                                      </span>
                                      <span className="font-semibold text-[#15803D]">
                                        {formatTzs(s.totalPriceTzs)}
                                      </span>
                                    </div>
                                    <p className="text-[#475569] mt-0.5">
                                      Client: {s.customerName} • {formatPaymentPlanLabel(s.paymentType)} • Paid:{' '}
                                      {formatTzs(paid)} • {s.createdAtDate}
                                    </p>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* Agent Deals & Attendance */}
                        <div className="bg-white border border-[#E2E8F0] rounded-xl p-3">
                          <p className="text-xs font-bold text-[#0F172A] mb-2">
                            Pipeline Deals ({agentDeals.length}) &amp; Attendance ({agentAtt.length})
                          </p>
                          {agentDeals.length === 0 && agentAtt.length === 0 ? (
                            <p className="text-[11px] text-[#64748B]">No deals or attendance logged in this period.</p>
                          ) : (
                            <div className="space-y-2 max-h-56 overflow-y-auto">
                              {agentDeals.map((d) => (
                                <div
                                  key={d.id}
                                  className="p-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[11px]"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-bold text-[#0F172A]">{d.clientName}</span>
                                    <span className="px-1.5 py-0.5 rounded bg-[#E2E8F0] text-[10px] font-semibold text-[#334155]">
                                      {d.stage}
                                    </span>
                                  </div>
                                  <p className="text-[#475569] mt-0.5">
                                    {d.selectedVehicleLabel || d.buyInMakeModel || d.visitPurpose} • {d.createdAtDate}
                                  </p>
                                </div>
                              ))}
                              {agentAtt.slice(0, 6).map((a) => (
                                <div
                                  key={a.id}
                                  className="p-2 rounded-lg bg-[#F0FDF4] border border-[#DCFCE7] text-[11px] flex items-center justify-between"
                                >
                                  <span className="font-semibold text-[#14532D]">{a.date}</span>
                                  <span className="text-[#166534]">
                                    In {a.checkInTime} {a.checkOutTime ? `• Out ${a.checkOutTime}` : '• Active'} ({a.status})
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : activeTab === 'all_users' ? (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[760px]">
              <thead>
                <tr className="bg-[#0F172A] text-white text-[11px]">
                  <th className="py-2.5 px-3 font-semibold">Staff Member</th>
                  <th className="py-2.5 px-3 font-semibold">Role / Dept</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Present</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Deals</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Sales</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Sales Value</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Collected</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Logs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-xs">
                {allUserRows.map((row) => (
                  <tr key={row.staffId} className="hover:bg-[#F8FAFC]">
                    <td className="py-2.5 px-3">
                      <p className="font-bold text-[#0F172A]">{row.fullName}</p>
                      <p className="text-[10px] text-[#64748B]">{row.phone}</p>
                    </td>
                    <td className="py-2.5 px-3">
                      <p className="font-semibold text-[#334155]">{row.roleName}</p>
                      <p className="text-[10px] text-[#64748B]">{row.department}</p>
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusBadge variant={row.status === 'Active' ? 'green' : 'red'}>
                        {row.status}
                      </StatusBadge>
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-[#0F172A]">
                      {row.daysPresent}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-[#0F172A]">
                      {row.dealsHandled}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-[#0F172A]">
                      {row.salesCount}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-[#0F172A]">
                      {formatTzs(row.totalSalesTzs)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-[#15803D]">
                      {formatTzs(row.totalCollectedTzs)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#475569]">{row.activityCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead>
                <tr className="bg-[#0F172A] text-white text-[11px]">
                  <th className="py-2.5 px-3 font-semibold">Date</th>
                  <th className="py-2.5 px-3 font-semibold">Sales Agent</th>
                  <th className="py-2.5 px-3 font-semibold">Client</th>
                  <th className="py-2.5 px-3 font-semibold">Vehicle</th>
                  <th className="py-2.5 px-3 font-semibold">Plan</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Total Price</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Paid</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-xs">
                {exportPayload.saleRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-[#64748B]">
                      No sales recorded in this period.
                    </td>
                  </tr>
                ) : (
                  exportPayload.saleRows.map((s, idx) => (
                    <tr key={`${s.date}-${s.regNumber}-${idx}`} className="hover:bg-[#F8FAFC]">
                      <td className="py-2.5 px-3 whitespace-nowrap text-[#475569]">
                        {formatReadableDate(s.date)}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-[#0F172A]">{s.agentName}</td>
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-[#0F172A]">{s.clientName}</p>
                        <p className="text-[10px] text-[#64748B]">{s.clientPhone}</p>
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-[#0F172A]">{s.vehicleLabel}</p>
                        <p className="text-[10px] text-[#64748B]">{s.regNumber}</p>
                      </td>
                      <td className="py-2.5 px-3 text-[#334155]">
                        {formatPaymentPlanLabel(s.paymentPlan)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-[#0F172A]">
                        {formatTzs(s.totalPriceTzs)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-[#15803D]">
                        {formatTzs(s.paidTzs)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-[#B45309]">
                        {formatTzs(s.balanceTzs)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
