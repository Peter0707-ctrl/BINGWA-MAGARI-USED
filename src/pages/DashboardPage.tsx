import {
  AlertTriangle,
  Banknote,
  CalendarClock,
  Car,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Plus,
  Users,
  Wrench,
} from 'lucide-react';
import { TypewriterText } from '../components/TypewriterText';
import { useApp } from '../context/AppContext';
import { useLanguage } from '../context/LanguageContext';
import { useLocalTodayIso } from '../hooks/useLocalTodayIso';
import type { ActivePage } from '../types/app';
import { formatTzs } from '../utils/formatters';
import {
  computeCompanyFinancialSnapshot,
  isApprovedSale,
  isOverdueLipaSale,
} from '../utils/metrics';
import { canAccessPage } from '../utils/permissions';

interface DashboardPageProps {
  onNavigate: (page: ActivePage) => void;
}

function getTimeSalutation(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const {
    currentUser,
    currentRole,
    staff,
    offices,
    attendance,
    activityLogs,
    vehicles,
    sales,
    expenses,
    itTickets,
    appointments,
    visitors,
    garageJobs,
    dealFiles,
    hasPermission,
  } = useApp();
  const { t } = useLanguage();

  const today = useLocalTodayIso();
  const activeStaff = staff.filter((s) => s.status === 'Active' && s.roleId !== 'role-boss');
  const todayAttendance = attendance.filter((a) => a.date === today);
  const checkedInCount = new Set(todayAttendance.map((a) => a.staffId)).size;

  const availableVehicles = vehicles.filter(
    (v) => v.status === 'Available' || v.status === 'Test Drive' || v.status === 'Reserved'
  );

  const financial = computeCompanyFinancialSnapshot(sales, expenses, vehicles);
  const totalLipaBalance = financial.lipaReceivableTzs;
  const overdueInstallments = financial.activeLipaSales.filter((s) =>
    isOverdueLipaSale(s, today)
  );
  const netEstimatedProfit = financial.netProfitTzs;

  // Dynamic daily collection: strictly approved sales payments received today
  const todayPayments = sales
    .filter(isApprovedSale)
    .flatMap((s) => s.payments)
    .filter((p) => p.date === today);
  const todayCollectedTzs = todayPayments.reduce((sum, p) => sum + p.amountTzs, 0);
  const todaySalesCount = sales.filter(
    (s) => s.createdAtDate === today && isApprovedSale(s)
  ).length;

  const myTodayCheckIn = attendance.find(
    (a) => a.staffId === currentUser?.id && a.date === today
  );

  const myTodayWorkCount = activityLogs.filter(
    (l) =>
      l.staffId === currentUser?.id &&
      l.date === today &&
      l.category !== 'Attendance'
  ).length;

  const canSeeProfits = hasPermission('view_cost_profit');
  const isBoss = currentRole?.id === 'role-boss';
  const isItRole = hasPermission('manage_it_assets') && !canSeeProfits;
  const isOperationsRole = currentRole?.id === 'role-operations';
  const isSecretaryRole = currentRole?.id === 'role-secretary';
  const isAccountantRole = currentRole?.id === 'role-accountant';
  const isSalesRole = currentRole?.id === 'role-sales';

  const myDealQueueCount = isBoss
    ? dealFiles.filter((d) => d.stage !== 'Completed' && d.stage !== 'Deal Failed').length
    : isSalesRole
    ? dealFiles.filter(
        (d) =>
          d.assignedSalesStaffId === currentUser?.id &&
          (d.stage === 'At Sales Desk' ||
            d.stage === 'At Vehicle Inspector' ||
            d.stage === 'Returned to Sales')
      ).length
    : isOperationsRole
    ? dealFiles.filter(
        (d) =>
          d.stage === 'At Vehicle Inspector' && d.inspectorStaffId === currentUser?.id
      ).length
    : isAccountantRole
    ? dealFiles.filter((d) => d.stage === 'At Accountant').length
    : dealFiles.filter(
        (d) => d.receivedByStaffId === currentUser?.id && d.createdAtDate === today
      ).length;

  const inTransitOrInspectionCount = vehicles.filter((v) =>
    [
      'Ordering in Progress',
      'In Transit',
      'Arrived',
      'Under Inspection',
      'Ready for Delivery',
    ].includes(v.status)
  ).length;
  const docsVerifiedCount = vehicles.filter((v) =>
    Object.values(v.docs).every(Boolean)
  ).length;
  const activeGarageCount = garageJobs.filter((g) => g.status !== 'Completed').length;
  const todayApptsAndVisitors =
    appointments.filter((a) => a.date === today && a.status === 'Scheduled').length +
    visitors.filter((v) => v.date === today).length;

  return (
    <div className="space-y-6">
      {/* Plain Salutation & Quick Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#64748B]">
            {currentRole?.department} • {today}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#0F172A] mt-0.5 min-h-[36px]">
            <TypewriterText
              text={`${
                getTimeSalutation() === 'Good morning'
                  ? t('greet_morning')
                  : getTimeSalutation() === 'Good afternoon'
                  ? t('greet_afternoon')
                  : t('greet_evening')
              }, ${currentUser?.fullName || ''}`}
            />
          </h1>
          <p className="text-xs text-[#475569] mt-1">
            {isBoss
              ? t('dash_boss_sub')
              : myTodayCheckIn
              ? `${t('dash_checked_in')} ${myTodayCheckIn.checkInTime}`
              : t('dash_not_signed')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {!isBoss && !myTodayCheckIn && (
            <button
              type="button"
              onClick={() => onNavigate('attendance')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer transition-colors"
            >
              <CheckCircle2 className="w-4 h-4" />
              {t('dash_sign_in')}
            </button>
          )}
          {canAccessPage('deal_pipeline', currentRole, hasPermission) && (
            <button
              type="button"
              onClick={() => onNavigate('deal_pipeline')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer transition-colors"
            >
              <ClipboardList className="w-4 h-4" />
              {isSecretaryRole
                ? 'Register Client'
                : `Deal Pipeline (${myDealQueueCount})`}
            </button>
          )}
          {isBoss && (
            <button
              type="button"
              onClick={() => onNavigate('boss_profit')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              <Banknote className="w-4 h-4 text-[#4ADE80]" />
              Boss Profit
            </button>
          )}
          {hasPermission('manage_sales') && (
            <button
              type="button"
              onClick={() => onNavigate('sales')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#0F172A] text-xs font-semibold cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4 text-[#16A34A]" />
              {t('dash_record_sale')}
            </button>
          )}
          {hasPermission('view_all_staff_reports') && (
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#0F172A] text-xs font-semibold cursor-pointer transition-colors"
            >
              <CalendarClock className="w-4 h-4 text-[#16A34A]" />
              {t('dash_inspect_reports')}
            </button>
          )}
          {isOperationsRole && (
            <>
              <button
                type="button"
                onClick={() => onNavigate('yard_ops')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#0F172A] text-xs font-semibold cursor-pointer transition-colors"
              >
                <Car className="w-4 h-4 text-[#16A34A]" />
                PDI, Import &amp; Garage
              </button>
              <button
                type="button"
                onClick={() => onNavigate('expenses')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#0F172A] text-xs font-semibold cursor-pointer transition-colors"
              >
                <ClipboardList className="w-4 h-4 text-[#16A34A]" />
                Yard Expenses
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          canSeeProfits ? 'xl:grid-cols-5' : 'xl:grid-cols-4'
        } gap-4`}
      >
        {hasPermission('view_all_staff_reports') ? (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-[#64748B]">{t('dash_staff_present')}</span>
              <Users className="w-4 h-4 text-[#16A34A]" />
            </div>
            <p className="text-2xl font-bold text-[#0F172A] tabular-nums">
              {checkedInCount} / {activeStaff.length}
            </p>
            <p className="text-[11px] text-[#475569] mt-1">
              {t('dash_verified_checkins')}
            </p>
          </div>
        ) : (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-[#64748B]">{t('dash_my_attendance')}</span>
              <Users className="w-4 h-4 text-[#16A34A]" />
            </div>
            <p className="text-2xl font-bold text-[#0F172A] tabular-nums">
              {myTodayCheckIn ? myTodayCheckIn.checkInTime : 'Not In'}
            </p>
            <p className="text-[11px] text-[#475569] mt-1">
              {myTodayCheckIn
                ? `${myTodayCheckIn.status} • Office verified`
                : 'Sign in upon arrival at the office'}
            </p>
          </div>
        )}

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-[#64748B]">{t('dash_yard_stock')}</span>
            <Car className="w-4 h-4 text-[#16A34A]" />
          </div>
          <p className="text-2xl font-bold text-[#0F172A] tabular-nums">
            {availableVehicles.length} Cars
          </p>
          <p className="text-[11px] text-[#475569] mt-1">
            {offices.length === 1
              ? offices[0]?.name || 'Magomeni Main Yard'
              : `Across ${offices.length} Magomeni yards`}
          </p>
        </div>

        {canSeeProfits ? (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-[#64748B]">
                {t('dash_lipa_receivable')}
              </span>
              <CreditCard className="w-4 h-4 text-[#16A34A]" />
            </div>
            <p className="text-2xl font-bold text-[#0F172A] tabular-nums">
              {formatTzs(totalLipaBalance)}
            </p>
            <p className="text-[11px] text-[#475569] mt-1">
              {overdueInstallments.length} overdue installment(s)
            </p>
          </div>
        ) : (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-[#64748B]">
                {isItRole
                  ? t('dash_open_tickets')
                  : isOperationsRole
                  ? 'Import / Inspection Queue'
                  : isSecretaryRole
                  ? 'Clients Sent Today'
                  : isAccountantRole
                  ? 'Deals Awaiting Costing'
                  : t('dash_my_sales')}
              </span>
              {isItRole ? (
                <Wrench className="w-4 h-4 text-[#16A34A]" />
              ) : isOperationsRole ? (
                <Car className="w-4 h-4 text-[#16A34A]" />
              ) : (
                <CreditCard className="w-4 h-4 text-[#16A34A]" />
              )}
            </div>
            <p className="text-2xl font-bold text-[#0F172A] tabular-nums">
              {isItRole
                ? itTickets.filter((t) => t.status !== 'Resolved').length
                : isOperationsRole
                ? inTransitOrInspectionCount +
                  dealFiles.filter(
                    (d) =>
                      d.stage === 'At Vehicle Inspector' &&
                      d.inspectorStaffId === currentUser?.id
                  ).length
                : isSecretaryRole
                ? myDealQueueCount
                : isAccountantRole
                ? dealFiles.filter((d) => d.stage === 'At Accountant').length
                : sales.filter((s) => s.salesStaffId === currentUser?.id).length}
            </p>
            <p className="text-[11px] text-[#475569] mt-1">
              {isItRole
                ? 'Technical support queue'
                : isOperationsRole
                ? `${activeGarageCount} in garage • ${docsVerifiedCount}/${vehicles.length} docs verified`
                : isSecretaryRole
                ? `${todayApptsAndVisitors} scheduled visits / walk-ins today`
                : isAccountantRole
                ? 'Verified deals ready for financial sheet'
                : 'Your own recorded vehicle sales'}
            </p>
          </div>
        )}

        {canSeeProfits && (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-[#64748B]">
                {t('dash_collected_today')}
              </span>
              <Banknote className="w-4 h-4 text-[#16A34A]" />
            </div>
            <p className="text-2xl font-bold text-[#14532D] tabular-nums">
              {formatTzs(todayCollectedTzs)}
            </p>
            <p className="text-[11px] text-[#475569] mt-1">
              {today} • {todayPayments.length} payment(s) • {todaySalesCount} deal(s)
            </p>
          </div>
        )}

        {canSeeProfits ? (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-[#64748B]">
                {t('dash_net_profit')}
              </span>
              <ClipboardList className="w-4 h-4 text-[#16A34A]" />
            </div>
            <p className="text-2xl font-bold text-[#14532D] tabular-nums">
              {formatTzs(netEstimatedProfit)}
            </p>
            <p className="text-[11px] text-[#475569] mt-1">
              {t('dash_profit_sub')}
            </p>
          </div>
        ) : (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-[#64748B]">{t('dash_my_work')}</span>
              <ClipboardList className="w-4 h-4 text-[#16A34A]" />
            </div>
            <p className="text-2xl font-bold text-[#0F172A] tabular-nums">
              {myTodayWorkCount}
            </p>
            <p className="text-[11px] text-[#475569] mt-1">
              Logged under your staff profile today
            </p>
          </div>
        )}
      </div>

      {/* Day-1 Onboarding Checklist (auto-hides once staff & vehicles are added) */}
      {isBoss && (activeStaff.length === 0 || vehicles.length === 0) && (
        <div className="bg-white border border-[#86EFAC] rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A]">
                Day-1 Workspace Setup Checklist
              </h2>
              <p className="text-xs text-[#475569] mt-0.5">
                Complete these quick steps to bring your dealership team and yard inventory live.
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-[#DCFCE7] text-[#14532D] text-[11px] font-bold">
              {(activeStaff.length > 0 ? 1 : 0) + (vehicles.length > 0 ? 1 : 0)} / 2 Ready
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#0F172A]">
                  {activeStaff.length > 0 ? '✓ ' : '1. '}Add Your Staff Accounts
                </p>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  Create accounts for Sales, Secretary, Vehicle Inspector, Accountant, and IT Support.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('staff')}
                className="px-3 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer shrink-0"
              >
                Staff &amp; Access
              </button>
            </div>
            <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#0F172A]">
                  {vehicles.length > 0 ? '✓ ' : '2. '}Register Yard Vehicles
                </p>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  Add showroom stock, photos, prices, and key vault records to begin selling.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('vehicles')}
                className="px-3 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer shrink-0"
              >
                Vehicles &amp; Keys
              </button>
            </div>
          </div>
        </div>
      )}

      {canSeeProfits && overdueInstallments.length > 0 && (
        <div className="p-4 rounded-2xl bg-[#FEE2E2] border border-[#FECACA]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-[#991B1B] mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-[#991B1B]">
                  {t('dash_overdue_title')}
                </p>
                <p className="text-[11px] text-[#991B1B] mt-0.5">
                  {overdueInstallments[0].customerName} ({overdueInstallments[0].regNumber}) installment was due on {overdueInstallments[0].nextDueDate}.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('sales')}
              className="px-3.5 py-2 rounded-xl bg-white border border-[#FECACA] text-xs font-semibold text-[#991B1B] hover:bg-[#FEF2F2] cursor-pointer shrink-0"
            >
              {t('dash_open_lipa')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
