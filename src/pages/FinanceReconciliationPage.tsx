import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  CreditCard,
  Download,
  PhoneCall,
  Users,
  X,
} from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import { useLocalTodayIso } from '../hooks/useLocalTodayIso';
import type { SaleRecord } from '../types/app';
import { compressAndStoreDocument } from '../utils/documentStorage';
import { logError } from '../utils/logger';
import {
  downloadCsv,
  formatReadableDate,
  formatTzs,
} from '../utils/formatters';
import {
  getSalePaidTotal,
  getSaleRemainingBalance,
  isApprovedExpense,
  isApprovedSale,
  isOverdueLipaSale,
} from '../utils/metrics';

interface AutoDailyBookRow {
  date: string;
  bankTzs: number;
  mobileTzs: number;
  totalInTzs: number;
  expensesTzs: number;
  netFlowTzs: number;
  paymentCount: number;
}

export function FinanceReconciliationPage() {
  const {
    staff,
    sales,
    vehicles,
    expenses,
    logLipaReminder,
    recordInstallmentPayment,
    markConsignmentOwnerPaid,
  } = useApp();
  const { notify } = useNotifications();

  const [tab, setTab] = useState<'books' | 'aging' | 'commissions'>('books');
  const [depositModalSale, setDepositModalSale] = useState<SaleRecord | null>(null);
  const [depAmount, setDepAmount] = useState('');
  const [depMethod, setDepMethod] = useState<'Bank Transfer' | 'Mobile Money'>('Mobile Money');
  const [depRef, setDepRef] = useState('');
  const [depNextDue, setDepNextDue] = useState('');
  const [depReceiptName, setDepReceiptName] = useState('');
  const [depReceiptUrl, setDepReceiptUrl] = useState<string | undefined>(undefined);
  const [depReceiptStatus, setDepReceiptStatus] = useState('');

  const handleSaveFinanceDeposit = (e: FormEvent) => {
    e.preventDefault();
    if (!depositModalSale) return;
    const amt = Number(depAmount);
    if (!amt || amt <= 0) {
      notify({
        title: 'Invalid Deposit Amount',
        message: 'Enter a valid TZS amount received from the customer.',
        tone: 'warning',
      });
      return;
    }
    if (!depReceiptUrl) {
      notify({
        title: 'Payment Receipt Required',
        message: 'Upload the payment receipt (photo or PDF) for this transaction.',
        tone: 'warning',
      });
      return;
    }
    recordInstallmentPayment({
      saleId: depositModalSale.id,
      amountTzs: amt,
      method: depMethod,
      reference: depRef,
      nextDueDateOverride: depNextDue.trim() || undefined,
      receiptFileName: depReceiptName || undefined,
      receiptFileDataUrl: depReceiptUrl,
    });
    setDepositModalSale(null);
    setDepAmount('');
    setDepRef('');
    setDepNextDue('');
    setDepReceiptName('');
    setDepReceiptUrl(undefined);
    setDepReceiptStatus('');
  };

  const today = useLocalTodayIso();

  const activeSales = useMemo(() => sales.filter(isApprovedSale), [sales]);
  const pendingApprovalSalesCount = useMemo(
    () => sales.filter((s) => s.approvalStatus === 'Pending Approval').length,
    [sales]
  );
  const consignedVehiclesAwaitingPayout = useMemo(
    () =>
      vehicles.filter(
        (v) => v.isConsignment && v.consignmentPayoutStatus === 'Awaiting Owner Payout'
      ),
    [vehicles]
  );

  // All verified today's incoming Bank & Mobile payments with sale context
  const todayPaymentItems = useMemo(() => {
    const items: Array<{
      id: string;
      time: string;
      method: 'Bank Transfer' | 'Mobile Money';
      reference: string;
      amountTzs: number;
      customerName: string;
      vehicleLabel: string;
      regNumber: string;
    }> = [];
    for (const sale of activeSales) {
      for (const p of sale.payments) {
        if (p.date === today) {
          items.push({
            id: p.id,
            time: p.time,
            method: p.method === 'Mobile Money' ? 'Mobile Money' : 'Bank Transfer',
            reference: p.reference,
            amountTzs: p.amountTzs,
            customerName: sale.customerName,
            vehicleLabel: sale.vehicleLabel,
            regNumber: sale.regNumber,
          });
        }
      }
    }
    return items.sort((a, b) => (a.time < b.time ? 1 : -1));
  }, [activeSales, today]);

  // Cashless office: strictly Bank Transfers & Mobile Money
  const todayBankTzs = todayPaymentItems
    .filter((p) => p.method === 'Bank Transfer')
    .reduce((sum, p) => sum + p.amountTzs, 0);
  const todayMobileTzs = todayPaymentItems
    .filter((p) => p.method === 'Mobile Money')
    .reduce((sum, p) => sum + p.amountTzs, 0);
  const todayTotalTzs = todayBankTzs + todayMobileTzs;

  const todayExpensesTzs = expenses
    .filter((e) => e.date === today && isApprovedExpense(e))
    .reduce((sum, e) => sum + e.amountTzs, 0);

  // Automatic Day-by-Day Bank & Mobile Ledger (1 unique consolidated row per date — zero duplicates!)
  const autoDailyBooks = useMemo<AutoDailyBookRow[]>(() => {
    const byDate = new Map<
      string,
      { bankTzs: number; mobileTzs: number; expensesTzs: number; paymentCount: number }
    >();

    // Always include today so today's live row is visible automatically
    byDate.set(today, { bankTzs: 0, mobileTzs: 0, expensesTzs: 0, paymentCount: 0 });

    for (const sale of activeSales) {
      for (const p of sale.payments) {
        const entry = byDate.get(p.date) || {
          bankTzs: 0,
          mobileTzs: 0,
          expensesTzs: 0,
          paymentCount: 0,
        };
        if (p.method === 'Mobile Money') {
          entry.mobileTzs += p.amountTzs;
        } else {
          entry.bankTzs += p.amountTzs;
        }
        entry.paymentCount += 1;
        byDate.set(p.date, entry);
      }
    }

    for (const exp of expenses) {
      if (!isApprovedExpense(exp)) continue;
      const entry = byDate.get(exp.date) || {
        bankTzs: 0,
        mobileTzs: 0,
        expensesTzs: 0,
        paymentCount: 0,
      };
      entry.expensesTzs += exp.amountTzs;
      byDate.set(exp.date, entry);
    }

    return Array.from(byDate.entries())
      .map(([date, val]) => {
        const totalInTzs = val.bankTzs + val.mobileTzs;
        return {
          date,
          bankTzs: val.bankTzs,
          mobileTzs: val.mobileTzs,
          totalInTzs,
          expensesTzs: val.expensesTzs,
          netFlowTzs: totalInTzs - val.expensesTzs,
          paymentCount: val.paymentCount,
        };
      })
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [activeSales, expenses, today]);

  const activeLipa = activeSales.filter((s) => s.paymentType === 'Lipa Polepole');
  const totalReceivableTzs = activeLipa.reduce(
    (sum, s) => sum + getSaleRemainingBalance(s),
    0
  );
  const overdueLipa = activeLipa.filter((s) => isOverdueLipaSale(s, today));

  // Include active Sales/Inspectors plus any former or custom-role staff with recorded deals
  const salesAgents = staff.filter(
    (s) =>
      (s.roleId === 'role-sales' && s.status === 'Active') ||
      activeSales.some((deal) => deal.salesStaffId === s.id || deal.originalSalesStaffId === s.id)
  );
  const vehicleInspectors = staff.filter(
    (s) =>
      (s.roleId === 'role-operations' && s.status === 'Active') ||
      activeSales.some((deal) => deal.inspectorStaffId === s.id)
  );

  const handleExportDailyBooks = () => {
    const ok = downloadCsv(
      `bingwa-daily-bank-mobile-ledger-${today}.csv`,
      [
        'Date (TZ)',
        'Status',
        'Verified Payments',
        'Bank Transfers (TZS)',
        'Mobile Money (TZS)',
        'Total In (TZS)',
        'Yard Expenses (TZS)',
        'Net Flow (TZS)',
      ],
      autoDailyBooks.map((row) => [
        row.date,
        row.date === today ? 'Today (Live Auto)' : 'Auto-Recorded',
        String(row.paymentCount),
        String(row.bankTzs),
        String(row.mobileTzs),
        String(row.totalInTzs),
        String(row.expensesTzs),
        String(row.netFlowTzs),
      ])
    );
    notify({
      title: ok ? 'Daily Ledger Exported' : 'Export Unavailable',
      message: ok
        ? 'Downloaded automatic Bank & Mobile daily ledger CSV.'
        : 'Unable to export CSV right now.',
      tone: ok ? 'success' : 'warning',
    });
  };

  const handleExportCommissions = () => {
    const rows: string[][] = [
      ...salesAgents.map((agent) => {
        const deals = activeSales.filter((s) => s.salesStaffId === agent.id);
        const total = deals.reduce((sum, s) => sum + s.totalPriceTzs, 0);
        const comm = deals.reduce((sum, s) => sum + (s.salesCommissionTzs || 0), 0);
        return [
          'Sales Desk',
          agent.deskLabel ? `${agent.deskLabel} — ${agent.fullName}` : agent.fullName,
          String(deals.length),
          String(total),
          String(comm),
        ];
      }),
      ...vehicleInspectors.map((insp) => {
        const inspSales = activeSales.filter((s) => s.inspectorStaffId === insp.id);
        const total = inspSales.reduce((sum, s) => sum + s.totalPriceTzs, 0);
        const fee = inspSales.reduce((sum, s) => sum + (s.inspectorFeeTzs || 0), 0);
        return [
          'Vehicle Inspector',
          insp.deskLabel ? `${insp.deskLabel} — ${insp.fullName}` : insp.fullName,
          String(inspSales.length),
          String(total),
          String(fee),
        ];
      }),
    ];

    const ok = downloadCsv(
      `bingwa-commissions-${today}.csv`,
      ['Role', 'Staff Name', 'Deals Handled', 'Total Deal Value (TZS)', 'Verified Commission (TZS)'],
      rows
    );
    notify({
      title: ok ? 'Commissions Exported' : 'Export Unavailable',
      message: ok
        ? 'Downloaded Sales & Inspector commission report CSV.'
        : 'Unable to export CSV right now.',
      tone: ok ? 'success' : 'warning',
    });
  };

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-bold text-[#0F172A]">
              Finance Books, Receivables &amp; Commissions
            </h1>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#DCFCE7] border border-[#86EFAC] text-[11px] font-bold text-[#14532D]">
              <Building2 className="w-3 h-3" />
              Bank &amp; Mobile Money Only
            </span>
            {pendingApprovalSalesCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] border border-[#FDE68A] text-[11px] font-bold text-[#92400E]">
                {pendingApprovalSalesCount} Awaiting Boss Approval
              </span>
            )}
          </div>
          <p className="text-xs text-[#475569] mt-0.5">
            Track daily Bank Transfer &amp; Mobile Money inflows, Lipa Polepole overdue debts, and
            Sales, Inspector, and Broker payouts.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab('books')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === 'books'
                ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                : 'bg-white border border-[#E2E8F0] text-[#475569]'
            }`}
          >
            <Banknote className="w-3.5 h-3.5" />
            Daily Bank &amp; Mobile
          </button>
          <button
            type="button"
            onClick={() => setTab('aging')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === 'aging'
                ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                : 'bg-white border border-[#E2E8F0] text-[#475569]'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Debts &amp; Overdue ({overdueLipa.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('commissions')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === 'commissions'
                ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                : 'bg-white border border-[#E2E8F0] text-[#475569]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Sales, Inspector &amp; Broker Commissions
          </button>
        </div>
      </div>

      {/* TAB 1: AUTOMATIC DAILY BANK & MOBILE LEDGER (100% CASHLESS & AUTOMATIC) */}
      {tab === 'books' && (
        <div className="space-y-4">
          {/* Live Today KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
              <p className="text-xs text-[#64748B]">Bank Transfers Today (CRDB/NMB)</p>
              <p className="text-xl font-bold text-[#0F172A] tabular-nums mt-1">
                {formatTzs(todayBankTzs)}
              </p>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
              <p className="text-xs text-[#64748B]">Mobile Money Today (M-Pesa/Mixx)</p>
              <p className="text-xl font-bold text-[#0F172A] tabular-nums mt-1">
                {formatTzs(todayMobileTzs)}
              </p>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
              <p className="text-xs text-[#64748B]">Total Received Today</p>
              <p className="text-xl font-bold text-[#0F172A] tabular-nums mt-1">
                {formatTzs(todayTotalTzs)}
              </p>
              <p className="text-[11px] text-[#15803D] mt-0.5">
                {todayPaymentItems.length} verified payment(s)
              </p>
            </div>
            <div className="bg-[#F0FDF4] border border-[#86EFAC] rounded-2xl p-4">
              <p className="text-xs font-semibold text-[#15803D]">
                Net Bank &amp; Mobile Flow ({formatReadableDate(today)})
              </p>
              <p className="text-xl font-bold text-[#052E16] tabular-nums mt-1">
                {formatTzs(todayTotalTzs - todayExpensesTzs)}
              </p>
              <p className="text-[11px] text-[#166534] mt-0.5 tabular-nums">
                Yard expenses today: {formatTzs(todayExpensesTzs)}
              </p>
            </div>
          </div>

          {/* Consignment Owner Payouts Due (Structured Tracking After Consigned Car Sale) */}
          {consignedVehiclesAwaitingPayout.length > 0 && (
            <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-2xl p-5 space-y-3">
              <div>
                <h2 className="text-sm font-bold text-[#92400E]">
                  Consignment Owner Payouts Due ({consignedVehiclesAwaitingPayout.length})
                </h2>
                <p className="text-xs text-[#78350F] mt-0.5">
                  These consigned vehicles have been sold — transfer the agreed payout to the original owner and mark settled below.
                </p>
              </div>
              <div className="space-y-2">
                {consignedVehiclesAwaitingPayout.map((v) => (
                  <div
                    key={v.id}
                    className="p-3.5 rounded-xl bg-white border border-[#FDE68A] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-bold text-[#0F172A]">
                        {v.makeModel} ({v.year}) — {v.regNumber}
                      </p>
                      <p className="text-[11px] text-[#475569] mt-0.5">
                        Owner: <strong>{v.consignmentOwnerName || 'Vehicle Owner'}</strong> (
                        {v.consignmentOwnerPhone || '—'}) • Agreed Owner Payout:{' '}
                        <strong className="text-[#92400E] tabular-nums">
                          {formatTzs(v.consignmentAgreedPayoutTzs || v.buyingPriceTzs)}
                        </strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => markConsignmentOwnerPaid(v.id)}
                      className="px-3.5 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer shrink-0"
                    >
                      Mark Owner Paid
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Today's Verified Incoming Bank & Mobile Payments (Automatic Feed) */}
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Today&apos;s Incoming Bank &amp; Mobile Payments ({formatReadableDate(today)})
                </h2>
                <p className="text-xs text-[#64748B]">
                  All verified vehicle deposits and installment payments received today.
                </p>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#DCFCE7] text-[#14532D] text-[11px] font-bold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Verified Today
              </span>
            </div>

            {todayPaymentItems.length === 0 ? (
              <p className="text-xs text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-3.5">
                No Bank Transfer or Mobile Money payments recorded yet today.
              </p>
            ) : (
              <div className="space-y-2">
                {todayPaymentItems.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-bold text-[#0F172A]">
                        {item.vehicleLabel} ({item.regNumber}) — {item.customerName}
                      </p>
                      <p className="text-[11px] text-[#475569] mt-0.5">
                        {item.method} • Ref: <span className="font-mono">{item.reference}</span> •{' '}
                        {item.time} EAT
                      </p>
                    </div>
                    <StatusBadge variant="green">{formatTzs(item.amountTzs)}</StatusBadge>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Automatic Day-by-Day Bank & Mobile Ledger (1 Row Per Day, Zero Duplicates) */}
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Daily Bank &amp; Mobile Ledger ({autoDailyBooks.length}{' '}
                  {autoDailyBooks.length === 1 ? 'Day' : 'Days'})
                </h2>
                <p className="text-xs text-[#64748B]">
                  Daily Bank Transfer, Mobile Money, and Yard Expense summary by date.
                </p>
              </div>
              <button
                type="button"
                onClick={handleExportDailyBooks}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#DCFCE7] hover:bg-[#BBF7D0] text-[#14532D] text-xs font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export Daily Ledger (.csv)
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-bold text-[#64748B]">
                    <th className="py-2.5 pr-3">Date (TZ)</th>
                    <th className="py-2.5 pr-3">Status</th>
                    <th className="py-2.5 pr-3 text-right">Bank Transfers</th>
                    <th className="py-2.5 pr-3 text-right">Mobile Money</th>
                    <th className="py-2.5 pr-3 text-right">Total Received</th>
                    <th className="py-2.5 pr-3 text-right">Yard Expenses</th>
                    <th className="py-2.5 text-right">Net Flow</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {autoDailyBooks.map((row) => {
                    const isToday = row.date === today;
                    return (
                      <tr
                        key={row.date}
                        className={isToday ? 'bg-[#F0FDF4]/50' : 'hover:bg-[#F8FAFC]'}
                      >
                        <td className="py-3 pr-3 font-bold text-[#0F172A] whitespace-nowrap">
                          {formatReadableDate(row.date)}
                          <span className="block text-[10px] font-normal text-[#64748B]">
                            {row.paymentCount} payment{row.paymentCount === 1 ? '' : 's'}
                          </span>
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <StatusBadge variant={isToday ? 'green' : 'neutral'}>
                            {isToday ? 'Today • Live' : 'Auto-Saved'}
                          </StatusBadge>
                        </td>
                        <td className="py-3 pr-3 text-right font-semibold text-[#0F172A] tabular-nums whitespace-nowrap">
                          {formatTzs(row.bankTzs)}
                        </td>
                        <td className="py-3 pr-3 text-right font-semibold text-[#0F172A] tabular-nums whitespace-nowrap">
                          {formatTzs(row.mobileTzs)}
                        </td>
                        <td className="py-3 pr-3 text-right font-bold text-[#0F172A] tabular-nums whitespace-nowrap">
                          {formatTzs(row.totalInTzs)}
                        </td>
                        <td className="py-3 pr-3 text-right text-[#B45309] font-semibold tabular-nums whitespace-nowrap">
                          {formatTzs(row.expensesTzs)}
                        </td>
                        <td className="py-3 text-right font-bold text-[#14532D] tabular-nums whitespace-nowrap">
                          {formatTzs(row.netFlowTzs)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: LIPA POLEPOLE AGING & DEBTS */}
      {tab === 'aging' && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Customer Installment Receivables
              </h2>
              <p className="text-xs text-[#64748B]">
                Total Outstanding Balance:{' '}
                <strong className="text-[#0F172A] tabular-nums">
                  {formatTzs(totalReceivableTzs)}
                </strong>
              </p>
            </div>
            <StatusBadge variant={overdueLipa.length > 0 ? 'red' : 'green'}>
              {overdueLipa.length} Overdue Account(s)
            </StatusBadge>
          </div>

          <div className="space-y-2.5">
            {activeLipa.map((sale) => {
              const paid = getSalePaidTotal(sale);
              const bal = getSaleRemainingBalance(sale);
              const isOverdue = isOverdueLipaSale(sale, today);
              return (
                <div
                  key={sale.id}
                  className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-[#0F172A]">
                        {sale.customerName} ({sale.customerPhone})
                      </p>
                      <StatusBadge
                        variant={bal === 0 ? 'green' : isOverdue ? 'red' : 'amber'}
                      >
                        {bal === 0 ? 'Paid Off' : isOverdue ? 'Overdue' : 'On Track'}
                      </StatusBadge>
                    </div>
                    <p className="text-[11px] text-[#475569] mt-0.5">
                      {sale.vehicleLabel} ({sale.regNumber}) • Next Due: {sale.nextDueDate || 'Completed'}
                    </p>
                    <p className="text-[11px] text-[#64748B] mt-0.5 tabular-nums">
                      Paid: {formatTzs(paid)} of {formatTzs(sale.totalPriceTzs)} • Remaining:{' '}
                      <strong className="text-[#0F172A]">{formatTzs(bal)}</strong>
                    </p>
                  </div>
                  {bal > 0 && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => logLipaReminder(sale.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F0FDF4] text-[#0F172A] text-xs font-semibold cursor-pointer"
                      >
                        <PhoneCall className="w-3.5 h-3.5 text-[#16A34A]" />
                        Log Reminder
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDepositModalSale(sale);
                          setDepAmount(
                            String(Math.min(bal, Math.max(1000, sale.dailyInstallmentTzs || sale.monthlyInstallmentTzs)))
                          );
                          setDepRef('');
                          setDepNextDue('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        + Add Deposit (#{sale.payments.length + 1})
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: SALES, INSPECTOR & BROKER COMMISSIONS (EXACT TZS ONLY) */}
      {tab === 'commissions' && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Sales Desk Commissions (Desks 1–4)
              </h2>
              <p className="text-xs text-[#64748B]">
                Exact TZS commissions verified by Accountant across Full Payment &amp; Lipa Polepole
                deals.
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportCommissions}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#DCFCE7] hover:bg-[#BBF7D0] text-[#14532D] text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>

          <div className="space-y-2.5">
            {salesAgents.map((agent) => {
              const deals = activeSales.filter(
                (s) => (s.originalSalesStaffId || s.salesStaffId) === agent.id
              );
              const totalVal = deals.reduce((sum, s) => sum + s.totalPriceTzs, 0);
              const recordedComm = deals.reduce((sum, s) => sum + (s.salesCommissionTzs || 0), 0);
              return (
                <div
                  key={agent.id}
                  className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-bold text-[#0F172A]">
                      {agent.deskLabel ? `${agent.deskLabel} — ` : ''}
                      {agent.fullName}
                    </p>
                    <p className="text-[11px] text-[#64748B]">
                      {deals.length} deal(s) • Total Value: {formatTzs(totalVal)}
                    </p>
                  </div>
                  <div className="text-left sm:text-right tabular-nums">
                    <p className="text-base font-bold text-[#14532D]">
                      {formatTzs(recordedComm)}
                    </p>
                    <p className="text-[10px] text-[#64748B]">
                      Accountant Verified Payout (TZS)
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Vehicle Inspector Commissions (Inspectors 1-4) */}
          <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">
                Vehicle Inspector Commissions (Inspectors 1–4)
              </h3>
              <p className="text-xs text-[#64748B]">
                Tracks exact deals inspected and verified TZS payouts per individual Vehicle
                Inspector so no commission is mixed up.
              </p>
            </div>
            <div className="space-y-2">
              {vehicleInspectors.map((insp) => {
                const inspSales = activeSales.filter((s) => s.inspectorStaffId === insp.id);
                const totalFee = inspSales.reduce((sum, s) => sum + (s.inspectorFeeTzs || 0), 0);
                return (
                  <div
                    key={insp.id}
                    className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-bold text-[#0F172A]">
                        {insp.deskLabel ? `${insp.deskLabel} — ` : ''}
                        {insp.fullName}
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        {inspSales.length} inspected &amp; closed deal(s)
                      </p>
                    </div>
                    <div className="text-left sm:text-right tabular-nums">
                      <p className="text-base font-bold text-[#14532D]">{formatTzs(totalFee)}</p>
                      <p className="text-[10px] text-[#64748B]">Inspector Commission Payout</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Broker / Dalali Commissions & Deal Payouts */}
          <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">
                Broker Payouts &amp; Deal Deductions
              </h3>
              <p className="text-xs text-[#64748B]">
                Tracks external broker payouts, repairs, and inspector fees recorded per
                vehicle sale.
              </p>
            </div>
            {(() => {
              const brokerSales = activeSales.filter(
                (s) => Boolean(s.brokerName) || (s.brokerCommissionTzs || 0) > 0
              );
              if (brokerSales.length === 0) {
                return (
                  <p className="text-xs text-[#64748B] bg-[#F8FAFC] p-3.5 rounded-xl border border-[#E2E8F0]">
                    No broker deals recorded yet. Add a broker payout in Deal Pipeline
                    after deal closure.
                  </p>
                );
              }
              return (
                <div className="space-y-2">
                  {brokerSales.map((s) => {
                    const payout = s.brokerCommissionTzs || 0;
                    return (
                      <div
                        key={s.id}
                        className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-bold text-[#92400E]">
                            Broker: {s.brokerName || 'External Broker'}{' '}
                            {s.brokerPhone ? `(${s.brokerPhone})` : ''}
                          </p>
                          <p className="text-[11px] text-[#78350F] mt-0.5">
                            {s.vehicleLabel} ({s.regNumber}) • Buyer: {s.customerName} • Sale:{' '}
                            {formatTzs(s.totalPriceTzs)}
                          </p>
                          <p className="text-[11px] text-[#64748B] mt-0.5">
                            Repairs: {formatTzs(s.repairServicesCostTzs || 0)} • Inspector Fee:{' '}
                            {formatTzs(s.inspectorFeeTzs || 0)}
                          </p>
                        </div>
                        <div className="text-left sm:text-right tabular-nums">
                          <p className="text-base font-bold text-[#B45309]">{formatTzs(payout)}</p>
                          <p className="text-[10px] text-[#92400E]">Broker Payout (TZS)</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Quick Lipa Polepole Deposit Modal inside Finance */}
      {depositModalSale && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/40 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#0F172A]">
                  Record Deposit #{depositModalSale.payments.length + 1}
                </h3>
                <p className="text-xs text-[#64748B]">
                  {depositModalSale.customerName} • {depositModalSale.vehicleLabel} ({depositModalSale.regNumber})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDepositModalSale(null)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-xs flex justify-between">
              <span className="text-[#166534]">Current Balance:</span>
              <strong className="text-[#052E16] tabular-nums">
                {formatTzs(getSaleRemainingBalance(depositModalSale))}
              </strong>
            </div>
            <form onSubmit={handleSaveFinanceDeposit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Amount Received (TZS) *
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={depAmount}
                  onChange={(e) => setDepAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-sm font-bold tabular-nums focus:border-[#22C55E] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Payment Method *
                </label>
                <select
                  value={depMethod}
                  onChange={(e) => setDepMethod(e.target.value as 'Bank Transfer' | 'Mobile Money')}
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-semibold focus:outline-none"
                >
                  <option value="Mobile Money">Mobile Money (M-Pesa / Mixx)</option>
                  <option value="Bank Transfer">Bank Transfer (CRDB / NMB)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Bank / Mobile Reference
                </label>
                <input
                  type="text"
                  value={depRef}
                  onChange={(e) => setDepRef(e.target.value)}
                  placeholder="e.g. MPESA-98112 / CRDB-441"
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Next Due Date Override (Optional)
                </label>
                <input
                  type="date"
                  value={depNextDue}
                  onChange={(e) => setDepNextDue(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Upload Payment Receipt (Photo / PDF) *
                </label>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    setDepReceiptName(f.name);
                    setDepReceiptStatus('Uploading...');
                    try {
                      const stored = await compressAndStoreDocument(f, { fileName: f.name });
                      setDepReceiptUrl(stored.ref);
                      setDepReceiptStatus('Attached');
                    } catch (err) {
                      logError('FinanceDeposit', 'Deposit receipt upload failed', err);
                      setDepReceiptName('');
                      setDepReceiptUrl(undefined);
                      setDepReceiptStatus('');
                      notify({
                        title: 'Receipt Upload Failed',
                        message:
                          err instanceof Error
                            ? err.message
                            : 'Choose a valid JPG, PNG, WEBP, or PDF under 15 MB.',
                        tone: 'danger',
                      });
                    }
                  }}
                  className="w-full text-[11px] text-[#475569] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#DCFCE7] file:text-[#14532D] file:font-semibold file:cursor-pointer"
                />
                {depReceiptName && (
                  <p className="text-[11px] text-[#14532D] mt-1">
                    ✓ {depReceiptName} ({depReceiptStatus})
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDepositModalSale(null)}
                  className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer"
                >
                  Save Deposit #{depositModalSale.payments.length + 1}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
