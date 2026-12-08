import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudCheck,
  Download,
  FileSpreadsheet,
  Lock,
  Search,
  TrendingUp,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useLocalTodayIso } from '../hooks/useLocalTodayIso';
import {
  addDaysIso,
  downloadCsv,
  formatPaymentPlanLabel,
  formatReadableDate,
  formatTzs,
  getLocalTimeHm,
  getSaleDealExpensesTotal,
  getSaleEffectiveProfit,
  getSaleEstimatedProfit,
} from '../utils/formatters';
import { isApprovedSale } from '../utils/metrics';

type ViewMode = 'day' | 'pending' | 'week' | 'month' | 'year' | 'all';

function isWithinView(
  isoDate: string,
  hasBossProfit: boolean,
  mode: ViewMode,
  selectedDate: string,
  todayIso: string
): boolean {
  if (mode === 'all') return true;
  if (mode === 'pending') return !hasBossProfit;
  if (mode === 'day') return isoDate === selectedDate;
  if (mode === 'month') return isoDate.slice(0, 7) === todayIso.slice(0, 7);
  if (mode === 'year') return isoDate.slice(0, 4) === todayIso.slice(0, 4);
  // Last 7 days inclusive
  const [ty, tm, td] = todayIso.split('-').map(Number);
  const [y, m, d] = isoDate.split('-').map(Number);
  const todayDt = new Date(ty, (tm || 1) - 1, td || 1);
  const itemDt = new Date(y, (m || 1) - 1, d || 1);
  const diffDays = (todayDt.getTime() - itemDt.getTime()) / 86400000;
  return diffDays >= 0 && diffDays <= 7;
}

function parseProfitDraft(raw: string): { valid: boolean; value: number | undefined } {
  const cleaned = raw.replace(/[,\s]/g, '').trim();
  if (cleaned === '') return { valid: true, value: undefined };
  if (cleaned === '-') return { valid: false, value: undefined };
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return { valid: false, value: undefined };
  return { valid: true, value: Math.round(num) };
}

function formatCompactMoney(amount: number): string {
  const abs = Math.abs(amount);
  if (abs >= 1_000_000) {
    const m = amount / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    const k = Math.round(amount / 1_000);
    return `${k}k`;
  }
  return String(Math.round(amount));
}

export function BossProfitPage() {
  const { currentRole, sales, vehicles, staff, dealFiles, setSaleBossProfit } = useApp();
  const isBoss = currentRole?.id === 'role-boss';
  const todayIso = useLocalTodayIso();

  const [viewMode, setViewMode] = useState<ViewMode>('day');
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);
  const [searchQuery, setSearchQuery] = useState('');
  const [draftProfits, setDraftProfits] = useState<Record<string, string>>({});
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [focusedProfitId, setFocusedProfitId] = useState<string | null>(null);
  const [rowSaveStatus, setRowSaveStatus] = useState<Record<string, 'saving' | 'saved'>>({});
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  const profitTimersRef = useRef<Record<string, number>>({});
  const noteTimersRef = useRef<Record<string, number>>({});
  const profitInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    const pTimers = profitTimersRef.current;
    const nTimers = noteTimersRef.current;
    return () => {
      Object.values(pTimers).forEach((t) => window.clearTimeout(t));
      Object.values(nTimers).forEach((t) => window.clearTimeout(t));
    };
  }, []);

  // Only Boss-approved sales belong on the official Boss Profit Sheet
  const activeSales = useMemo(() => sales.filter(isApprovedSale), [sales]);
  const pendingApprovalCount = useMemo(
    () => sales.filter((s) => s.approvalStatus === 'Pending Approval').length,
    [sales]
  );

  // Automatic Reminder: Detect every date where cars were sold and Boss Profit is still missing
  const unfinishedDays = useMemo(() => {
    const map = new Map<string, { date: string; pendingCount: number; totalCount: number }>();
    for (const s of activeSales) {
      const existing = map.get(s.createdAtDate) || {
        date: s.createdAtDate,
        pendingCount: 0,
        totalCount: 0,
      };
      existing.totalCount += 1;
      if (typeof s.bossProfitTzs !== 'number') {
        existing.pendingCount += 1;
      }
      map.set(s.createdAtDate, existing);
    }
    return Array.from(map.values())
      .filter((d) => d.pendingCount > 0)
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [activeSales]);

  const pastMissedDays = useMemo(
    () => unfinishedDays.filter((d) => d.date < todayIso),
    [todayIso, unfinishedDays]
  );
  const todayPendingInfo = useMemo(
    () => unfinishedDays.find((d) => d.date === todayIso) || null,
    [todayIso, unfinishedDays]
  );
  const totalPendingCars = useMemo(
    () => unfinishedDays.reduce((sum, d) => sum + d.pendingCount, 0),
    [unfinishedDays]
  );

  // Selected day status summary (when in day mode)
  const selectedDayStats = useMemo(() => {
    const daySales = activeSales.filter((s) => s.createdAtDate === selectedDate);
    const done = daySales.filter((s) => typeof s.bossProfitTzs === 'number').length;
    return {
      total: daySales.length,
      done,
      pending: daySales.length - done,
    };
  }, [activeSales, selectedDate]);

  const filteredSales = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeSales.filter((s) => {
      const hasProfit = typeof s.bossProfitTzs === 'number';
      if (!isWithinView(s.createdAtDate, hasProfit, viewMode, selectedDate, todayIso)) {
        return false;
      }
      if (!q) return true;
      const seller = staff.find((st) => st.id === s.salesStaffId);
      const hay = [
        s.vehicleLabel,
        s.regNumber,
        s.customerName,
        s.paymentType,
        seller?.fullName || '',
        seller?.deskLabel || '',
        s.brokerName || '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [activeSales, searchQuery, selectedDate, staff, todayIso, viewMode]);

  const totals = useMemo(() => {
    let sellingTotal = 0;
    let collectedTotal = 0;
    let dealExpensesTotal = 0;
    let netArrivedTotal = 0;
    let bossEffectiveProfitTotal = 0;
    let bossEnteredCount = 0;

    for (const s of filteredSales) {
      const cashCollected = s.payments.reduce((sum, p) => sum + p.amountTzs, 0);
      const used = getSaleDealExpensesTotal(s);
      sellingTotal += s.totalPriceTzs;
      collectedTotal += cashCollected;
      dealExpensesTotal += used;
      netArrivedTotal += cashCollected - used;

      const draftRaw = draftProfits[s.id];
      if (draftRaw !== undefined) {
        const parsed = parseProfitDraft(draftRaw);
        if (parsed.valid && typeof parsed.value === 'number') {
          bossEffectiveProfitTotal += parsed.value;
          bossEnteredCount += 1;
          continue;
        }
        if (parsed.valid && parsed.value === undefined) {
          bossEffectiveProfitTotal += getSaleEstimatedProfit(s, vehicles);
          continue;
        }
      }

      bossEffectiveProfitTotal += getSaleEffectiveProfit(s, vehicles);
      if (typeof s.bossProfitTzs === 'number') bossEnteredCount += 1;
    }

    return {
      sellingTotal,
      collectedTotal,
      dealExpensesTotal,
      netArrivedTotal,
      bossEffectiveProfitTotal,
      bossEnteredCount,
    };
  }, [draftProfits, filteredSales, vehicles]);

  if (!isBoss) {
    return (
      <div className="p-10 text-center space-y-2">
        <Lock className="w-10 h-10 text-[#94A3B8] mx-auto" />
        <h2 className="text-base font-bold text-[#0F172A]">Director / Boss Restricted Area</h2>
        <p className="text-xs text-[#64748B]">
          Vehicle profit sheet and private margin ledger are strictly restricted to the Director.
        </p>
      </div>
    );
  }

  const jumpToDate = (isoDate: string) => {
    setSelectedDate(isoDate);
    setViewMode('day');
  };

  const goPrevDay = () => {
    setSelectedDate((prev) => addDaysIso(prev, -1));
    setViewMode('day');
  };

  const goNextDay = () => {
    setSelectedDate((prev) => {
      const next = addDaysIso(prev, 1);
      return next > todayIso ? todayIso : next;
    });
    setViewMode('day');
  };

  const commitProfitAutoSave = (
    saleId: string,
    rawProfit: string,
    currentNoteOverride?: string
  ) => {
    const parsed = parseProfitDraft(rawProfit);
    if (!parsed.valid) return;
    setSaleBossProfit(saleId, parsed.value, currentNoteOverride, true);
    setRowSaveStatus((prev) => ({ ...prev, [saleId]: 'saved' }));
    setLastSavedAt(getLocalTimeHm());
  };

  const handleProfitChange = (saleId: string, rawValue: string) => {
    const sanitized = rawValue.replace(/[^0-9,\-\s]/g, '');
    setDraftProfits((prev) => ({ ...prev, [saleId]: sanitized }));
    setRowSaveStatus((prev) => ({ ...prev, [saleId]: 'saving' }));

    if (profitTimersRef.current[saleId]) {
      window.clearTimeout(profitTimersRef.current[saleId]);
    }
    const noteSnapshot = draftNotes[saleId];
    profitTimersRef.current[saleId] = window.setTimeout(() => {
      commitProfitAutoSave(saleId, sanitized, noteSnapshot);
      delete profitTimersRef.current[saleId];
    }, 350);
  };

  const handleProfitBlur = (saleId: string) => {
    setFocusedProfitId((prev) => (prev === saleId ? null : prev));
    if (profitTimersRef.current[saleId]) {
      window.clearTimeout(profitTimersRef.current[saleId]);
      delete profitTimersRef.current[saleId];
    }
    const raw = draftProfits[saleId];
    if (raw !== undefined) {
      commitProfitAutoSave(saleId, raw, draftNotes[saleId]);
      setDraftProfits((prev) => {
        const next = { ...prev };
        delete next[saleId];
        return next;
      });
    }
  };

  const handleNoteChange = (
    saleId: string,
    nextNote: string,
    currentSavedProfit: number | undefined
  ) => {
    setDraftNotes((prev) => ({ ...prev, [saleId]: nextNote }));
    setRowSaveStatus((prev) => ({ ...prev, [saleId]: 'saving' }));

    if (noteTimersRef.current[saleId]) {
      window.clearTimeout(noteTimersRef.current[saleId]);
    }
    const rawDraftProfit = draftProfits[saleId];
    noteTimersRef.current[saleId] = window.setTimeout(() => {
      const profitToKeep =
        rawDraftProfit !== undefined
          ? parseProfitDraft(rawDraftProfit).valid
            ? parseProfitDraft(rawDraftProfit).value
            : currentSavedProfit
          : currentSavedProfit;
      setSaleBossProfit(saleId, profitToKeep, nextNote, true);
      setRowSaveStatus((prev) => ({ ...prev, [saleId]: 'saved' }));
      setLastSavedAt(getLocalTimeHm());
      delete noteTimersRef.current[saleId];
    }, 450);
  };

  const handleNoteBlur = (saleId: string, currentSavedProfit: number | undefined) => {
    if (noteTimersRef.current[saleId]) {
      window.clearTimeout(noteTimersRef.current[saleId]);
      delete noteTimersRef.current[saleId];
    }
    const noteVal = draftNotes[saleId];
    if (noteVal !== undefined) {
      const rawDraftProfit = draftProfits[saleId];
      const profitToKeep =
        rawDraftProfit !== undefined && parseProfitDraft(rawDraftProfit).valid
          ? parseProfitDraft(rawDraftProfit).value
          : currentSavedProfit;
      setSaleBossProfit(saleId, profitToKeep, noteVal, true);
      setRowSaveStatus((prev) => ({ ...prev, [saleId]: 'saved' }));
      setLastSavedAt(getLocalTimeHm());
      setDraftNotes((prev) => {
        const next = { ...prev };
        delete next[saleId];
        return next;
      });
    }
  };

  const handleExportCsv = () => {
    const headers = [
      '#',
      'Date (TZ)',
      'Vehicle',
      'Reg No',
      'Buyer',
      'Payment Type',
      'Sales Desk',
      'Inspector',
      'Sold For (TZS)',
      'Collected (TZS)',
      'Used (TZS)',
      'Net Arrived (TZS)',
      'Repairs (TZS)',
      'Sales Comm (TZS)',
      'Inspector Comm (TZS)',
      'Broker Comm (TZS)',
      'Extra Expenses (TZS)',
      'System Est. Profit (TZS)',
      'Boss Profit (TZS)',
      'Status',
      'Boss Note',
    ];
    const rows: (string | number)[][] = filteredSales.map((s, idx) => {
      const seller = staff.find((st) => st.id === s.salesStaffId);
      const linkedDeal = dealFiles.find((d) => d.linkedSaleId === s.id);
      const inspector = staff.find(
        (st) => st.id === (s.inspectorStaffId || linkedDeal?.inspectorStaffId)
      );
      const collected = s.payments.reduce((sum, p) => sum + p.amountTzs, 0);
      const used = getSaleDealExpensesTotal(s);
      const netArrived = collected - used;
      const est = getSaleEstimatedProfit(s, vehicles);
      const eff = getSaleEffectiveProfit(s, vehicles);
      return [
        idx + 1,
        s.createdAtDate,
        s.vehicleLabel,
        s.regNumber,
        s.customerName,
        formatPaymentPlanLabel(s.paymentType),
        seller ? `${seller.deskLabel || 'Sales'} (${seller.fullName})` : 'Sales',
        inspector ? inspector.fullName : '—',
        s.totalPriceTzs,
        collected,
        used,
        netArrived,
        s.repairServicesCostTzs || 0,
        s.salesCommissionTzs || 0,
        s.inspectorFeeTzs || 0,
        s.brokerCommissionTzs || 0,
        s.otherDealExpensesTzs || 0,
        est,
        eff,
        typeof s.bossProfitTzs === 'number' ? 'Boss Entered' : 'System Estimate',
        s.bossProfitNote || '',
      ];
    });
    rows.push([
      'TOTAL',
      '',
      `${filteredSales.length} Vehicles`,
      '',
      '',
      '',
      '',
      '',
      totals.sellingTotal,
      totals.collectedTotal,
      totals.dealExpensesTotal,
      totals.netArrivedTotal,
      '',
      '',
      '',
      '',
      '',
      '',
      totals.bossEffectiveProfitTotal,
      `${totals.bossEnteredCount}/${filteredSales.length} entered`,
      '',
    ]);
    const fileLabel = viewMode === 'day' ? selectedDate : viewMode;
    downloadCsv(`bingwa-boss-profit-${fileLabel}-${todayIso}.csv`, headers, rows);
  };

  const isAnySaving = Object.values(rowSaveStatus).some((st) => st === 'saving');

  return (
    <div className="w-full min-h-full bg-white flex flex-col">
      {/* 1. Open Full-Width Top Bar (No Card Box) */}
      <div className="px-4 sm:px-6 py-3.5 border-b border-[#E2E8F0] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-[#15803D] shrink-0" />
            <h1 className="text-base sm:text-lg font-bold text-[#0F172A]">
              Boss Profit Sheet
            </h1>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] px-2.5 py-0.5 rounded-full">
            <CloudCheck className="w-3.5 h-3.5" />
            {isAnySaving
              ? 'Saving...'
              : lastSavedAt
              ? `Saved ${lastSavedAt}`
              : 'Ready'}
          </span>
          {pendingApprovalCount > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#92400E] bg-[#FEF3C7] border border-[#FDE68A] px-2.5 py-0.5 rounded-full">
              {pendingApprovalCount} pending approval in Pipeline
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:flex-initial sm:w-60">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search car, plate, buyer..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A] focus:bg-white focus:border-[#22C55E] focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-bold shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel (.csv)
          </button>
        </div>
      </div>

      {/* 2. Day-by-Day Back / Forward Navigator + Scope Tabs */}
      <div className="px-4 sm:px-6 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
        {/* Step Back / Pick Any Date / Forward */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={goPrevDay}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] text-xs font-semibold text-[#0F172A] cursor-pointer"
            title="Go back 1 day"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Prev Day
          </button>

          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#CBD5E1] text-xs font-bold text-[#0F172A]">
            <Calendar className="w-3.5 h-3.5 text-[#15803D]" />
            <input
              type="date"
              value={selectedDate}
              max={todayIso}
              aria-label="Select date to view Boss Profit"
              onChange={(e) => {
                if (e.target.value) jumpToDate(e.target.value);
              }}
              className="bg-transparent text-xs font-bold text-[#0F172A] focus:outline-none cursor-pointer"
            />
          </label>

          <button
            type="button"
            onClick={goNextDay}
            disabled={selectedDate >= todayIso}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-[#0F172A] cursor-pointer"
            title="Go forward 1 day"
          >
            Next Day
            <ChevronRight className="w-3.5 h-3.5" />
          </button>

          {selectedDate !== todayIso && (
            <button
              type="button"
              onClick={() => jumpToDate(todayIso)}
              className="px-2.5 py-1.5 rounded-lg bg-[#DCFCE7] border border-[#86EFAC] text-xs font-bold text-[#14532D] cursor-pointer"
            >
              Today
            </button>
          )}

          {viewMode === 'day' && (
            <span
              className={`ml-1 px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                selectedDayStats.total === 0
                  ? 'bg-[#E2E8F0]/70 text-[#475569]'
                  : selectedDayStats.pending > 0
                  ? 'bg-[#FEF3C7] text-[#92400E]'
                  : 'bg-[#DCFCE7] text-[#15803D]'
              }`}
            >
              {selectedDayStats.total === 0
                ? `${formatReadableDate(selectedDate)} • No sales`
                : selectedDayStats.pending > 0
                ? `${formatReadableDate(selectedDate)} • ${selectedDayStats.pending}/${selectedDayStats.total} pending`
                : `${formatReadableDate(selectedDate)} • Completed (${selectedDayStats.done}/${selectedDayStats.total})`}
            </span>
          )}
        </div>

        {/* Scope Switcher */}
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { key: 'day', label: 'Selected Day' },
              {
                key: 'pending',
                label: totalPendingCars > 0 ? `Unfinished (${totalPendingCars})` : 'Unfinished',
              },
              { key: 'week', label: '7 Days' },
              { key: 'month', label: 'This Month' },
              { key: 'year', label: 'This Year' },
              { key: 'all', label: 'All Time' },
            ] as { key: ViewMode; label: string }[]
          ).map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setViewMode(opt.key)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                viewMode === opt.key
                  ? opt.key === 'pending' && totalPendingCars > 0
                    ? 'bg-[#F59E0B] text-white'
                    : 'bg-[#4ADE80] text-[#052E16]'
                  : opt.key === 'pending' && totalPendingCars > 0
                  ? 'bg-[#FEF3C7] text-[#92400E] hover:bg-[#FDE68A]'
                  : 'bg-white border border-[#E2E8F0] text-[#475569] hover:bg-[#F1F5F9]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 3. AUTOMATIC MISSED / UNFINISHED DAYS REMINDER STRIP */}
      {unfinishedDays.length > 0 ? (
        <div className="px-4 sm:px-6 py-2.5 bg-[#FFFBEB] border-b border-[#FDE68A] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#92400E] shrink-0">
              <AlertTriangle className="w-4 h-4 text-[#D97706]" />
              {pastMissedDays.length > 0
                ? `Reminder: ${pastMissedDays.length} past ${
                    pastMissedDays.length === 1 ? 'day' : 'days'
                  } not completed${
                    todayPendingInfo ? ` (+ ${todayPendingInfo.pendingCount} today)` : ''
                  }:`
                : `Reminder: ${todayPendingInfo?.pendingCount || 0} sold ${
                    todayPendingInfo?.pendingCount === 1 ? 'car' : 'cars'
                  } waiting for Boss Profit today:`}
            </span>

            {/* Clickable Missed Day Jump Chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              {unfinishedDays.map((d) => {
                const isViewingThisDay = viewMode === 'day' && selectedDate === d.date;
                const isPast = d.date < todayIso;
                return (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() => jumpToDate(d.date)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                      isViewingThisDay
                        ? 'bg-[#D97706] border-[#B45309] text-white'
                        : isPast
                        ? 'bg-white border-[#F59E0B] text-[#92400E] hover:bg-[#FEF3C7]'
                        : 'bg-white border-[#86EFAC] text-[#15803D] hover:bg-[#DCFCE7]'
                    }`}
                  >
                    <span>{d.date === todayIso ? 'Today' : formatReadableDate(d.date)}</span>
                    <span className="opacity-80">
                      ({d.pendingCount} {d.pendingCount === 1 ? 'car' : 'cars'})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setViewMode('pending')}
            className="px-3 py-1 rounded-lg bg-[#92400E] hover:bg-[#78350F] text-white text-[11px] font-bold shrink-0 cursor-pointer"
          >
            Fill All {totalPendingCars} Pending Now →
          </button>
        </div>
      ) : (
        <div className="px-4 sm:px-6 py-2 bg-[#F0FDF4] border-b border-[#BBF7D0] flex items-center justify-between gap-2 text-xs font-semibold text-[#15803D]">
          <span className="inline-flex items-center gap-1.5">
            <Check className="w-4 h-4" />
            All Caught Up — Boss Profit is completed for every sales day!
          </span>
        </div>
      )}

      {/* 4. Flat Full-Width Summary Strip (No Box Cards) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-[#E2E8F0] border-b border-[#CBD5E1] bg-white">
        <div className="px-4 sm:px-6 py-3">
          <p className="text-[11px] font-semibold text-[#64748B]">
            Sold
          </p>
          <p className="text-base sm:text-lg font-bold text-[#0F172A] tabular-nums">
            {formatTzs(totals.sellingTotal)}
          </p>
          <p className="text-[11px] text-[#64748B]">
            {filteredSales.length} {filteredSales.length === 1 ? 'vehicle' : 'vehicles'} shown
          </p>
        </div>

        <div className="px-4 sm:px-6 py-3">
          <p className="text-[11px] font-semibold text-[#64748B]">
            Collected
          </p>
          <p className="text-base sm:text-lg font-bold text-[#0F172A] tabular-nums">
            {formatTzs(totals.collectedTotal)}
          </p>
          <p className="text-[11px] text-[#64748B] tabular-nums">
            Lipa Bal: {formatTzs(Math.max(0, totals.sellingTotal - totals.collectedTotal))}
          </p>
        </div>

        <div className="px-4 sm:px-6 py-3">
          <p className="text-[11px] font-semibold text-[#64748B]">
            Net Arrived
          </p>
          <p className="text-base sm:text-lg font-bold text-[#15803D] tabular-nums">
            {formatTzs(totals.netArrivedTotal)}
          </p>
          <p className="text-[11px] text-[#B45309] tabular-nums">
            Used (Comm &amp; Repairs): {formatTzs(totals.dealExpensesTotal)}
          </p>
        </div>

        <div className="px-4 sm:px-6 py-3 bg-[#F0FDF4]">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold text-[#15803D]">
              Boss Profit
            </p>
            <TrendingUp className="w-4 h-4 text-[#16A34A]" />
          </div>
          <p className="text-base sm:text-lg font-bold text-[#052E16] tabular-nums">
            {formatTzs(totals.bossEffectiveProfitTotal)}
          </p>
          <p className="text-[11px] text-[#15803D] font-medium">
            {totals.bossEnteredCount} of {filteredSales.length} entered by Boss
          </p>
        </div>
      </div>

      {/* 5. FREE FULL-WIDTH EXCEL SPREADSHEET (No Outer Card Box, No Inner Input Boxes) */}
      <div className="flex-1 w-full overflow-x-auto bg-white">
        {filteredSales.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-3">
            <p className="text-sm font-bold text-[#0F172A]">
              {viewMode === 'day'
                ? `No vehicles were sold on ${formatReadableDate(selectedDate)}`
                : viewMode === 'pending'
                ? 'All sold vehicles already have Boss Profit entered!'
                : 'No vehicle sales match this period or search.'}
            </p>
            <p className="text-xs text-[#64748B]">
              {viewMode === 'day'
                ? 'Nothing to fill in for this date. Use Prev Day to check earlier days or jump to an unfinished day.'
                : 'Switch period above or pick a date to review earlier sheets.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {viewMode === 'day' && (
                <button
                  type="button"
                  onClick={goPrevDay}
                  className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] hover:bg-[#F1F5F9] text-xs font-bold text-[#0F172A] cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Check Previous Day ({formatReadableDate(addDaysIso(selectedDate, -1))})
                </button>
              )}
              {unfinishedDays.length > 0 && (
                <button
                  type="button"
                  onClick={() => jumpToDate(unfinishedDays[0].date)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FEF3C7] border border-[#F59E0B] hover:bg-[#FDE68A] text-xs font-bold text-[#92400E] cursor-pointer"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Jump to Unfinished Day ({formatReadableDate(unfinishedDays[0].date)})
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewMode('all')}
                className="px-3.5 py-2 rounded-lg bg-[#4ADE80] hover:bg-[#22C55E] text-xs font-bold text-[#052E16] cursor-pointer"
              >
                Show All Sales
              </button>
            </div>
          </div>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead>
              {/* Excel Column Letter Strip */}
              <tr className="bg-[#F1F5F9] border-b border-[#CBD5E1] text-[10px] font-mono font-bold text-[#64748B]">
                <th className="w-9 py-1 text-center border-r border-[#CBD5E1]">#</th>
                <th className="py-1 text-center border-r border-[#CBD5E1]">A</th>
                <th className="py-1 text-center border-r border-[#CBD5E1]">B</th>
                <th className="py-1 text-center border-r border-[#CBD5E1]">C</th>
                <th className="py-1 text-center border-r border-[#CBD5E1]">D</th>
                <th className="py-1 text-center border-r border-[#CBD5E1]">E</th>
                <th className="py-1 text-center border-r border-[#CBD5E1] bg-[#DCFCE7]/60 text-[#15803D]">
                  F
                </th>
                <th className="py-1 text-center border-r border-[#CBD5E1] bg-[#BBF7D0]/80 text-[#052E16]">
                  G (EDIT)
                </th>
                <th className="py-1 text-center">H (NOTE)</th>
              </tr>

              {/* Excel Column Header Titles */}
              <tr className="bg-[#F8FAFC] border-b-2 border-[#CBD5E1] text-[11px] font-bold text-[#0F172A]">
                <th className="py-2 px-1.5 text-center border-r border-[#CBD5E1] text-[#64748B]">
                  Row
                </th>
                <th className="py-2 px-2.5 text-left border-r border-[#CBD5E1] whitespace-nowrap w-[88px]">
                  Date
                </th>
                <th className="py-2 px-3 text-left border-r border-[#CBD5E1] min-w-[205px]">
                  Vehicle &amp; Client
                </th>
                <th className="py-2 px-2.5 text-right border-r border-[#CBD5E1] whitespace-nowrap">
                  Sold For
                </th>
                <th className="py-2 px-2.5 text-right border-r border-[#CBD5E1] whitespace-nowrap">
                  Collected
                </th>
                <th className="py-2 px-2.5 text-right border-r border-[#CBD5E1] whitespace-nowrap">
                  Used / Comm
                </th>
                <th className="py-2 px-2.5 text-right border-r border-[#CBD5E1] bg-[#F0FDF4] whitespace-nowrap">
                  Net Arrived
                </th>
                <th className="py-2 px-2.5 text-right border-r border-[#CBD5E1] bg-[#DCFCE7] text-[#052E16] whitespace-nowrap w-[155px]">
                  Boss Profit (TZS)
                </th>
                <th className="py-2 px-2.5 text-left whitespace-nowrap w-[150px]">
                  Note
                </th>
              </tr>
            </thead>

            <tbody>
              {filteredSales.map((sale, idx) => {
                const seller = staff.find((st) => st.id === sale.salesStaffId);
                const linkedDeal = dealFiles.find((d) => d.linkedSaleId === sale.id);
                const inspector = staff.find(
                  (st) => st.id === (sale.inspectorStaffId || linkedDeal?.inspectorStaffId)
                );
                const cashCollected = sale.payments.reduce((sum, p) => sum + p.amountTzs, 0);
                const balanceRemaining = Math.max(0, sale.totalPriceTzs - cashCollected);
                const dealCosts = getSaleDealExpensesTotal(sale);
                const netArrived = cashCollected - dealCosts;
                const fullNetIfPaid = sale.totalPriceTzs - dealCosts;
                const estProfit = getSaleEstimatedProfit(sale, vehicles);
                const hasBossProfit = typeof sale.bossProfitTzs === 'number';
                const isFocused = focusedProfitId === sale.id;
                const status = rowSaveStatus[sale.id];

                const displayProfitValue =
                  draftProfits[sale.id] !== undefined
                    ? draftProfits[sale.id]
                    : hasBossProfit
                    ? isFocused
                      ? String(sale.bossProfitTzs)
                      : sale.bossProfitTzs!.toLocaleString('en-US')
                    : '';

                const displayNoteValue =
                  draftNotes[sale.id] !== undefined
                    ? draftNotes[sale.id]
                    : sale.bossProfitNote || '';

                const deductionParts: string[] = [];
                if (sale.salesCommissionTzs)
                  deductionParts.push(`Sales ${formatCompactMoney(sale.salesCommissionTzs)}`);
                if (sale.inspectorFeeTzs)
                  deductionParts.push(`Insp ${formatCompactMoney(sale.inspectorFeeTzs)}`);
                if (sale.brokerCommissionTzs)
                  deductionParts.push(`Broker ${formatCompactMoney(sale.brokerCommissionTzs)}`);
                if (sale.repairServicesCostTzs)
                  deductionParts.push(`Rep ${formatCompactMoney(sale.repairServicesCostTzs)}`);
                if (sale.otherDealExpensesTzs)
                  deductionParts.push(`Ext ${formatCompactMoney(sale.otherDealExpensesTzs)}`);

                const fullDeductionTooltip = [
                  `Sales Comm: ${formatTzs(sale.salesCommissionTzs || 0)}`,
                  `Inspector: ${formatTzs(sale.inspectorFeeTzs || 0)}`,
                  `Broker${sale.brokerName ? ` (${sale.brokerName})` : ''}: ${formatTzs(sale.brokerCommissionTzs || 0)}`,
                  `Repairs: ${formatTzs(sale.repairServicesCostTzs || 0)}`,
                  `Other: ${formatTzs(sale.otherDealExpensesTzs || 0)}`,
                ].join(' | ');

                const nextSaleId = filteredSales[idx + 1]?.id;

                return (
                  <tr
                    key={sale.id}
                    className={`border-b border-[#E2E8F0] ${
                      idx % 2 === 1 ? 'bg-[#FAFCFB]' : 'bg-white'
                    } hover:bg-[#F0FDF4]/35`}
                  >
                    {/* Row Index */}
                    <td className="py-2.5 px-1.5 text-center font-mono text-[11px] font-semibold text-[#64748B] bg-[#F8FAFC] border-r border-[#CBD5E1]">
                      {idx + 1}
                    </td>

                    {/* A: Date */}
                    <td className="py-2.5 px-2.5 border-r border-[#E2E8F0] whitespace-nowrap text-[#334155] tabular-nums">
                      {formatReadableDate(sale.createdAtDate)}
                    </td>

                    {/* B: Vehicle & Client (Clean 2-line layout, never cramped) */}
                    <td className="py-2.5 px-3 border-r border-[#E2E8F0]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-[#0F172A]">{sale.vehicleLabel}</span>
                        <span className="px-1.5 py-0.5 rounded bg-[#F1F5F9] text-[10px] font-mono font-bold text-[#334155]">
                          {sale.regNumber}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            sale.paymentType === 'Lipa Polepole'
                              ? 'bg-[#FEF3C7] text-[#92400E]'
                              : 'bg-[#DCFCE7] text-[#15803D]'
                          }`}
                        >
                          {formatPaymentPlanLabel(sale.paymentType)}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#64748B] mt-0.5">
                        {sale.customerName} •{' '}
                        {seller ? seller.deskLabel || seller.fullName : 'Sales'}
                        {inspector ? ` • ${inspector.fullName}` : ''}
                      </p>
                    </td>

                    {/* C: Sold For */}
                    <td className="py-2.5 px-2.5 text-right border-r border-[#E2E8F0] font-bold text-[#0F172A] tabular-nums whitespace-nowrap">
                      {formatTzs(sale.totalPriceTzs)}
                    </td>

                    {/* D: Collected */}
                    <td className="py-2.5 px-2.5 text-right border-r border-[#E2E8F0] tabular-nums whitespace-nowrap">
                      <span className="font-bold text-[#0F172A]">
                        {formatTzs(cashCollected)}
                      </span>
                      {balanceRemaining > 0 ? (
                        <span className="block text-[10px] font-medium text-[#B45309]">
                          Bal: {formatTzs(balanceRemaining)}
                        </span>
                      ) : (
                        <span className="block text-[10px] font-medium text-[#15803D]">
                          Paid Full
                        </span>
                      )}
                    </td>

                    {/* E: Used / Deductions */}
                    <td
                      className="py-2.5 px-2.5 text-right border-r border-[#E2E8F0] tabular-nums whitespace-nowrap"
                      title={fullDeductionTooltip}
                    >
                      <span className="font-bold text-[#B45309]">
                        {formatTzs(dealCosts)}
                      </span>
                      <span className="block text-[10px] text-[#64748B] truncate max-w-[155px] ml-auto">
                        {deductionParts.length > 0 ? deductionParts.join(' • ') : 'None'}
                      </span>
                    </td>

                    {/* F: Net Arrived (Kilichofika) */}
                    <td className="py-2.5 px-2.5 text-right border-r border-[#CBD5E1] bg-[#F0FDF4]/60 tabular-nums whitespace-nowrap">
                      <span
                        className={`font-bold ${
                          netArrived >= 0 ? 'text-[#14532D]' : 'text-[#DC2626]'
                        }`}
                      >
                        {formatTzs(netArrived)}
                      </span>
                      {balanceRemaining > 0 && (
                        <span className="block text-[10px] text-[#475569]">
                          Full: {formatTzs(fullNetIfPaid)}
                        </span>
                      )}
                    </td>

                    {/* G: FREE Full-Cell Auto-Save Boss Profit Input (Zero Inner Box!) */}
                    <td className="p-0 border-r border-[#CBD5E1] bg-[#F0FDF4] align-stretch">
                      <div className="flex flex-col justify-center h-full">
                        <input
                          ref={(el) => {
                            profitInputRefs.current[sale.id] = el;
                          }}
                          type="text"
                          inputMode="numeric"
                          aria-label={`Boss profit for ${sale.vehicleLabel} ${sale.regNumber}`}
                          value={displayProfitValue}
                          placeholder="Type profit..."
                          onFocus={() => {
                            setFocusedProfitId(sale.id);
                            if (draftProfits[sale.id] === undefined && hasBossProfit) {
                              setDraftProfits((prev) => ({
                                ...prev,
                                [sale.id]: String(sale.bossProfitTzs),
                              }));
                            }
                          }}
                          onChange={(e) => handleProfitChange(sale.id, e.target.value)}
                          onBlur={() => handleProfitBlur(sale.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleProfitBlur(sale.id);
                              if (nextSaleId) {
                                profitInputRefs.current[nextSaleId]?.focus();
                              } else {
                                e.currentTarget.blur();
                              }
                            } else if (e.key === 'Escape') {
                              setDraftProfits((prev) => {
                                const next = { ...prev };
                                delete next[sale.id];
                                return next;
                              });
                              e.currentTarget.blur();
                            }
                          }}
                          className="w-full px-2.5 pt-2 pb-0.5 bg-transparent border-0 rounded-none text-right text-xs font-bold text-[#052E16] tabular-nums placeholder:text-[#94A3B8] placeholder:font-normal focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-[#22C55E]"
                        />
                        <div className="px-2.5 pb-1.5 flex items-center justify-between gap-1 text-[10px]">
                          {status === 'saving' ? (
                            <span className="text-[#B45309] font-semibold">Saving...</span>
                          ) : status === 'saved' || hasBossProfit ? (
                            <span className="inline-flex items-center gap-0.5 text-[#15803D] font-semibold">
                              <Check className="w-3 h-3" />
                              Saved
                            </span>
                          ) : (
                            <span className="text-[#B45309] font-semibold">Pending</span>
                          )}
                          <span className="text-[#64748B] tabular-nums">
                            Est {formatCompactMoney(estProfit)}
                          </span>
                        </div>
                      </div>
                    </td>

                    {/* H: FREE Full-Cell Auto-Save Boss Note Input */}
                    <td className="p-0 align-stretch">
                      <input
                        type="text"
                        aria-label={`Boss note for ${sale.vehicleLabel} ${sale.regNumber}`}
                        value={displayNoteValue}
                        placeholder="Add note..."
                        onChange={(e) =>
                          handleNoteChange(sale.id, e.target.value, sale.bossProfitTzs)
                        }
                        onBlur={() => handleNoteBlur(sale.id, sale.bossProfitTzs)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.currentTarget.blur();
                          }
                        }}
                        className="w-full h-full min-h-[48px] px-2.5 py-2 bg-transparent border-0 rounded-none text-[11px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-[#F8FAFC] focus:ring-2 focus:ring-inset focus:ring-[#4ADE80]"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>

            {/* Excel Grand Total Footer Row */}
            <tfoot>
              <tr className="bg-[#F1F5F9] border-t-2 border-[#94A3B8] border-b border-[#CBD5E1] font-bold text-[#0F172A] text-xs">
                <td className="py-3 px-1.5 text-center font-mono text-[11px] text-[#64748B] border-r border-[#CBD5E1]">
                  Σ
                </td>
                <td colSpan={2} className="py-3 px-3 border-r border-[#CBD5E1] text-[#0F172A]">
                  TOTAL ({filteredSales.length}{' '}
                  {filteredSales.length === 1 ? 'Vehicle' : 'Vehicles'})
                </td>
                <td className="py-3 px-2.5 text-right border-r border-[#CBD5E1] tabular-nums whitespace-nowrap">
                  {formatTzs(totals.sellingTotal)}
                </td>
                <td className="py-3 px-2.5 text-right border-r border-[#CBD5E1] tabular-nums whitespace-nowrap">
                  {formatTzs(totals.collectedTotal)}
                </td>
                <td className="py-3 px-2.5 text-right border-r border-[#CBD5E1] text-[#B45309] tabular-nums whitespace-nowrap">
                  {formatTzs(totals.dealExpensesTotal)}
                </td>
                <td className="py-3 px-2.5 text-right border-r border-[#CBD5E1] bg-[#DCFCE7]/70 text-[#14532D] tabular-nums whitespace-nowrap">
                  {formatTzs(totals.netArrivedTotal)}
                </td>
                <td className="py-3 px-2.5 text-right border-r border-[#CBD5E1] bg-[#BBF7D0] text-[#052E16] tabular-nums whitespace-nowrap">
                  <div>{formatTzs(totals.bossEffectiveProfitTotal)}</div>
                  <span className="block text-[10px] font-semibold text-[#15803D]">
                    {totals.bossEnteredCount}/{filteredSales.length} entered
                  </span>
                </td>
                <td className="py-3 px-2.5 text-[11px] font-medium text-[#475569]">
                  Auto-synced
                </td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
}
