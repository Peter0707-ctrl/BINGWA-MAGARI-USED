import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  PhoneCall,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { NidaInput } from '../components/NidaInput';
import { StatusBadge } from '../components/StatusBadge';
import { VaultImage } from '../components/VaultImage';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import { useLocalTodayIso } from '../hooks/useLocalTodayIso';
import type {
  InstallmentPayment,
  LeadRecord,
  LeadStatus,
  LipaPaymentFrequency,
  SaleRecord,
} from '../types/app';
import {
  compressAndStoreDocument,
  downloadStoredDocument,
  resolveDocumentUrl,
} from '../utils/documentStorage';
import {
  addDaysIso,
  formatDurationYearsMonths,
  formatPaymentPlanLabel,
  formatReadableDate,
  formatTzs,
  getLocalTodayIso,
} from '../utils/formatters';
import { logError } from '../utils/logger';
import { validateTanzanianNida } from '../utils/validation';

export function SalesLipaPolepolePage() {
  const {
    currentUser,
    sales,
    vehicles,
    staff,
    leads,
    hasPermission,
    createSale,
    reviewSaleApproval,
    recordInstallmentPayment,
    logLipaReminder,
    releaseSaleRegCard,
    addLead,
    updateLeadStatus,
    updateLeadTestDrive,
    softDeleteRecord,
  } = useApp();
  const { notify } = useNotifications();

  const today = useLocalTodayIso();
  const canCreateSale =
    hasPermission('manage_sales') || hasPermission('manage_lipa_polepole');
  const canSeeAllDeals =
    hasPermission('view_all_staff_reports') || hasPermission('manage_lipa_polepole');
  const canCollectLipa =
    hasPermission('manage_lipa_polepole') ||
    hasPermission('approve_sales') ||
    hasPermission('manage_sales');
  const canReleaseRegCard =
    hasPermission('manage_lipa_polepole') || hasPermission('approve_sales');

  const [tab, setTab] = useState<'lipa' | 'all' | 'leads' | 'new' | 'deposit'>('lipa');
  const [lipaSearch, setLipaSearch] = useState('');
  const [depositSaleId, setDepositSaleId] = useState<string>('');
  const [agreementModalSale, setAgreementModalSale] = useState<SaleRecord | null>(null);
  const [receiptModal, setReceiptModal] = useState<{
    sale: SaleRecord;
    payment: InstallmentPayment;
  } | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'Bank Transfer' | 'Mobile Money'>(
    'Mobile Money'
  );
  const [payRef, setPayRef] = useState('');
  const [payNextDueOverride, setPayNextDueOverride] = useState('');
  const [payReceiptName, setPayReceiptName] = useState('');
  const [payReceiptUrl, setPayReceiptUrl] = useState<string | undefined>(undefined);
  const [payReceiptStatus, setPayReceiptStatus] = useState('');

  // Leads form state
  const [showLeadForm, setShowLeadForm] = useState(false);
  const [sourceLeadId, setSourceLeadId] = useState<string | null>(null);
  const [deleteLeadTarget, setDeleteLeadTarget] = useState<LeadRecord | null>(null);
  const [leadName, setLeadName] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [leadVehicle, setLeadVehicle] = useState('');
  const [leadBudget, setLeadBudget] = useState('');
  const [leadFollowUp, setLeadFollowUp] = useState(() => addDaysIso(getLocalTodayIso(), 2));
  const [leadNotes, setLeadNotes] = useState('');

  // New Sale Form State
  const sellableVehicles = vehicles.filter(
    (v) =>
      v.status === 'Available' ||
      v.status === 'Test Drive' ||
      v.status === 'Ready for Delivery'
  );
  const [vehicleId, setVehicleId] = useState(sellableVehicles[0]?.id || '');
  const effectiveVehicleId = sellableVehicles.some((v) => v.id === vehicleId)
    ? vehicleId
    : sellableVehicles[0]?.id || '';
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerNida, setCustomerNida] = useState('');
  const [paymentType, setPaymentType] = useState<'Cash' | 'Lipa Polepole'>('Lipa Polepole');
  const [paymentFrequency, setPaymentFrequency] = useState<LipaPaymentFrequency>('Daily');
  const [totalPriceTzs, setTotalPriceTzs] = useState<number>(
    sellableVehicles[0]?.sellingPriceTzs || 0
  );
  const [depositTzs, setDepositTzs] = useState<number>(0);
  const [totalMonths, setTotalMonths] = useState<number>(6);
  const [nextDueDate, setNextDueDate] = useState<string>(addDaysIso(today, 1));
  const [guarantorName, setGuarantorName] = useState('');
  const [guarantorPhone, setGuarantorPhone] = useState('');
  const [saleMethod, setSaleMethod] = useState<'Cash' | 'Bank Transfer' | 'Mobile Money'>(
    'Bank Transfer'
  );
  const [saleRef, setSaleRef] = useState('');
  const [contractSigned, setContractSigned] = useState(true);
  const [buyerIdVerified, setBuyerIdVerified] = useState(true);
  const [handoverSigned, setHandoverSigned] = useState(true);
  const [contractFileName, setContractFileName] = useState('');
  const [contractFileDataUrl, setContractFileDataUrl] = useState<string | undefined>(undefined);
  const [contractNotes, setContractNotes] = useState('');
  const [receiptFileName, setReceiptFileName] = useState('');
  const [receiptFileDataUrl, setReceiptFileDataUrl] = useState<string | undefined>(undefined);
  const [nidaFileName, setNidaFileName] = useState('');
  const [nidaFileDataUrl, setNidaFileDataUrl] = useState<string | undefined>(undefined);
  const [saleDocBadges, setSaleDocBadges] = useState<Record<string, string>>({});
  const [brokerName, setBrokerName] = useState('');
  const [brokerPhone, setBrokerPhone] = useState('');
  const [brokerPct, setBrokerPct] = useState('');
  const [isImportOrder, setIsImportOrder] = useState(false);

  const visibleSales = canSeeAllDeals
    ? sales
    : sales.filter((s) => s.salesStaffId === currentUser?.id);
  const lipaSales = visibleSales.filter((s) => s.paymentType === 'Lipa Polepole');
  const visibleLeads = hasPermission('view_all_staff_reports')
    ? leads
    : leads.filter((l) => l.salesStaffId === currentUser?.id);

  const handleAddLead = (e: FormEvent) => {
    e.preventDefault();
    if (!leadName.trim() || !leadVehicle.trim()) {
      notify({
        title: 'Missing Lead Details',
        message: 'Enter client name and vehicle of interest.',
        tone: 'warning',
      });
      return;
    }
    addLead({
      clientName: leadName,
      clientPhone: leadPhone || '—',
      interestedVehicle: leadVehicle,
      budgetTzs: Number(leadBudget) || 0,
      followUpDate: leadFollowUp,
      notes: leadNotes,
    });
    setLeadName('');
    setLeadPhone('');
    setLeadVehicle('');
    setLeadBudget('');
    setLeadNotes('');
    setShowLeadForm(false);
  };

  const handleVehicleSelect = (id: string) => {
    setVehicleId(id);
    const found = vehicles.find((v) => v.id === id);
    if (found) {
      setTotalPriceTzs(found.sellingPriceTzs);
      setDepositTzs(Math.round(found.sellingPriceTzs * 0.45));
    }
  };

  const handleSubmitSale = (e: FormEvent) => {
    e.preventDefault();
    if (!effectiveVehicleId || !customerName.trim() || !customerPhone.trim()) {
      notify({
        title: 'Missing Sale Fields',
        message: 'Select a vehicle and enter customer name and phone number.',
        tone: 'warning',
      });
      return;
    }

    if (paymentType === 'Lipa Polepole' && !guarantorName.trim()) {
      notify({
        title: 'Lipa Polepole Requirements',
        message: 'Enter guarantor name for Lipa Polepole contracts.',
        tone: 'warning',
      });
      return;
    }

    // Strict 20-digit Tanzanian NIDA validation (required for Lipa Polepole, and validated whenever entered for Cash)
    const nidaCheck = validateTanzanianNida(
      customerNida,
      'Customer NIDA Number',
      paymentType === 'Lipa Polepole'
    );
    if (!nidaCheck.ok) {
      notify({
        title: 'Invalid NIDA Number',
        message: nidaCheck.reason || 'NIDA must be exactly 20 digits (XXXXXXXX-XXXXX-XXXXX-XX).',
        tone: 'danger',
      });
      return;
    }

    const effectiveDepositAmt =
      paymentType === 'Cash' ? Number(totalPriceTzs) || 0 : Math.max(0, Number(depositTzs) || 0);
    if (effectiveDepositAmt > 0 && !receiptFileDataUrl) {
      notify({
        title: 'Payment Receipt Required',
        message: 'Upload the payment receipt (photo or PDF) for this transaction before saving.',
        tone: 'warning',
      });
      return;
    }

    createSale({
      vehicleId: effectiveVehicleId,
      customerName,
      customerPhone,
      customerNida: nidaCheck.formatted || 'NIDA-PENDING',
      paymentType,
      paymentFrequency: paymentType === 'Lipa Polepole' ? paymentFrequency : undefined,
      totalPriceTzs: Number(totalPriceTzs) || 0,
      depositTzs: paymentType === 'Cash' ? Number(totalPriceTzs) : Math.max(0, Number(depositTzs) || 0),
      totalMonths: Number(totalMonths) || 12,
      nextDueDate: paymentType === 'Lipa Polepole' ? nextDueDate : undefined,
      guarantorName,
      guarantorPhone,
      paymentMethod: saleMethod === 'Mobile Money' ? 'Mobile Money' : 'Bank Transfer',
      paymentReference: saleRef,
      brokerName: brokerName.trim() || undefined,
      brokerPhone: brokerPhone.trim() || undefined,
      brokerCommissionPct: brokerPct ? Number(brokerPct) : undefined,
      receiptFileName: receiptFileName || undefined,
      receiptFileDataUrl,
      nidaFileName: nidaFileName || undefined,
      nidaFileDataUrl,
      contractFileDataUrl,
      isOverseasImportOrder: isImportOrder || undefined,
      importWindowDays: isImportOrder ? '30-45 Days' : undefined,
      contract: {
        contractSigned,
        buyerIdVerified,
        traTransferFiled: paymentType === 'Cash',
        handoverChecklistSigned: handoverSigned,
        contractFileName: contractFileName || undefined,
        contractNotes:
          contractNotes.trim() ||
          (paymentType === 'Lipa Polepole'
            ? `Lipa Polepole (${paymentFrequency}) • Deposit ${formatTzs(depositTzs)} • Duration ${formatDurationYearsMonths(totalMonths)} • NIDA ${customerNida.trim()}`
            : undefined),
      },
    });

    const remainingSellable = sellableVehicles.filter((v) => v.id !== effectiveVehicleId);
    const nextVeh = remainingSellable[0];
    setVehicleId(nextVeh?.id || '');
    if (nextVeh) {
      setTotalPriceTzs(nextVeh.sellingPriceTzs);
      setDepositTzs(Math.round(nextVeh.sellingPriceTzs * 0.45));
    }
    setCustomerName('');
    setCustomerPhone('');
    setCustomerNida('');
    setGuarantorName('');
    setGuarantorPhone('');
    setSaleRef('');
    setContractFileName('');
    setContractFileDataUrl(undefined);
    setContractNotes('');
    setReceiptFileName('');
    setReceiptFileDataUrl(undefined);
    setNidaFileName('');
    setNidaFileDataUrl(undefined);
    setSaleDocBadges({});
    setBrokerName('');
    setBrokerPhone('');
    setBrokerPct('');
    setIsImportOrder(false);
    if (sourceLeadId) {
      updateLeadStatus(sourceLeadId, 'Won');
      setSourceLeadId(null);
    }
    setTab(paymentType === 'Lipa Polepole' ? 'lipa' : 'all');
  };

  const handleStartSaleFromLead = (lead: LeadRecord) => {
    setCustomerName(lead.clientName);
    setCustomerPhone(lead.clientPhone);
    setSourceLeadId(lead.id);
    const interest = lead.interestedVehicle.trim().toLowerCase();
    const matchedVeh = interest
      ? sellableVehicles.find(
          (v) =>
            v.makeModel.toLowerCase().includes(interest) ||
            interest.includes(v.makeModel.toLowerCase())
        )
      : undefined;
    if (matchedVeh) {
      setVehicleId(matchedVeh.id);
      setTotalPriceTzs(matchedVeh.sellingPriceTzs);
      setDepositTzs(Math.round(matchedVeh.sellingPriceTzs * 0.45));
    }
    if (lead.status === 'New' || lead.status === 'Test Drive') {
      updateLeadStatus(lead.id, 'Negotiating');
    }
    setTab('new');
  };

  const unpaidLipaSales = lipaSales.filter((s) => {
    if (s.approvalStatus === 'Declined') return false;
    const paid = s.payments.reduce((sum, p) => sum + p.amountTzs, 0);
    return paid < s.totalPriceTzs;
  });

  const activeDepositSale =
    unpaidLipaSales.find((s) => s.id === depositSaleId) || unpaidLipaSales[0] || null;

  const openDepositPageForSale = (sale: SaleRecord) => {
    const paid = sale.payments.reduce((sum, p) => sum + p.amountTzs, 0);
    const remaining = Math.max(0, sale.totalPriceTzs - paid);
    const suggested =
      sale.paymentFrequency === 'Daily'
        ? sale.dailyInstallmentTzs ||
          Math.round(
            Math.max(0, sale.totalPriceTzs - sale.depositTzs) /
              Math.max(1, sale.totalMonths * 30)
          )
        : sale.paymentFrequency === 'Flexible'
        ? Math.min(remaining, 100000)
        : sale.monthlyInstallmentTzs;
    setDepositSaleId(sale.id);
    setPayAmount(String(Math.min(remaining, Math.max(1000, suggested))));
    setPayRef('');
    setPayNextDueOverride('');
    setPayReceiptName('');
    setPayReceiptUrl(undefined);
    setPayReceiptStatus('');
    setTab('deposit');
  };

  const handleConfirmInstallment = (e: FormEvent) => {
    e.preventDefault();
    if (!activeDepositSale) return;
    const amt = Number(payAmount);
    if (!amt || amt <= 0) {
      notify({
        title: 'Invalid Amount',
        message: 'Enter a valid TZS deposit amount.',
        tone: 'warning',
      });
      return;
    }
    if (!payReceiptUrl) {
      notify({
        title: 'Payment Receipt Required',
        message: 'Upload the payment receipt (photo or PDF) for this deposit transaction.',
        tone: 'warning',
      });
      return;
    }
    recordInstallmentPayment({
      saleId: activeDepositSale.id,
      amountTzs: amt,
      method: payMethod,
      reference: payRef,
      nextDueDateOverride: payNextDueOverride.trim() || undefined,
      receiptFileName: payReceiptName || undefined,
      receiptFileDataUrl: payReceiptUrl,
    });
    setPayAmount('');
    setPayRef('');
    setPayNextDueOverride('');
    setPayReceiptName('');
    setPayReceiptUrl(undefined);
    setPayReceiptStatus('');
    setTab('lipa');
  };

  const remainingPreview = Math.max(0, totalPriceTzs - depositTzs);
  const monthlyPreview =
    paymentType === 'Lipa Polepole'
      ? Math.round(remainingPreview / Math.max(1, totalMonths))
      : 0;
  const dailyPreview =
    paymentType === 'Lipa Polepole'
      ? Math.round(remainingPreview / Math.max(1, totalMonths * 30))
      : 0;
  const weeklyPreview =
    paymentType === 'Lipa Polepole'
      ? Math.round(remainingPreview / Math.max(1, Math.round(totalMonths * 4.33)))
      : 0;

  if (tab === 'deposit' && canCollectLipa) {
    const selectedSale = activeDepositSale;
    const paidSoFar = selectedSale
      ? selectedSale.payments.reduce((sum, p) => sum + p.amountTzs, 0)
      : 0;
    const remainingNow = selectedSale
      ? Math.max(0, selectedSale.totalPriceTzs - paidSoFar)
      : 0;
    const nextDepositNo = selectedSale ? selectedSale.payments.length + 1 : 2;
    const enteredAmt = Math.max(0, Number(payAmount) || 0);
    const totalPaidAfter = paidSoFar + enteredAmt;
    const balanceAfter = selectedSale
      ? Math.max(0, selectedSale.totalPriceTzs - totalPaidAfter)
      : 0;

    return (
      <div className="space-y-5 max-w-3xl">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setSourceLeadId(null);
              setTab('lipa');
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] hover:border-[#4ADE80] hover:bg-[#F0FDF4] text-xs font-bold text-[#0F172A] transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-[#15803D]" />
            Back to Sales &amp; Lipa Polepole
          </button>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
          <div>
            <h1 className="text-lg font-bold text-[#0F172A]">
              Record Lipa Polepole Deposit
            </h1>
            <p className="text-xs text-[#475569] mt-0.5">
              Select the customer and enter their 2nd, 3rd, daily, or any follow-up deposit — balance updates automatically.
            </p>
          </div>

          {unpaidLipaSales.length === 0 ? (
            <div className="p-6 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-center text-xs text-[#64748B]">
              No active unpaid Lipa Polepole accounts found. Register a new Lipa Polepole customer via <strong>+ New Sale</strong> first.
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Select Lipa Polepole Customer
                </label>
                <select
                  value={selectedSale?.id || ''}
                  onChange={(e) => {
                    const found = unpaidLipaSales.find((s) => s.id === e.target.value);
                    if (found) openDepositPageForSale(found);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl border border-[#E2E8F0] text-sm font-semibold text-[#0F172A] focus:border-[#22C55E] focus:outline-none"
                >
                  {unpaidLipaSales.map((s) => {
                    const pSum = s.payments.reduce((acc, p) => acc + p.amountTzs, 0);
                    const bal = Math.max(0, s.totalPriceTzs - pSum);
                    return (
                      <option key={s.id} value={s.id}>
                        {s.customerName} ({s.customerPhone}) — {s.vehicleLabel} ({s.regNumber}) • Bal: {formatTzs(bal)}
                      </option>
                    );
                  })}
                </select>
              </div>

              {selectedSale && (
                <>
                  {/* Customer Account Live Summary */}
                  <div className="p-4 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-[#052E16]">
                          {selectedSale.customerName} • {selectedSale.vehicleLabel} ({selectedSale.regNumber})
                        </p>
                        <p className="text-[11px] text-[#166534]">
                          {selectedSale.customerPhone} • Plan:{' '}
                          <strong>{selectedSale.paymentFrequency || 'Monthly'}</strong> • Next Due:{' '}
                          <strong>{selectedSale.nextDueDate || 'Flexible'}</strong>
                        </p>
                      </div>
                      <StatusBadge variant="green">
                        Recording Deposit #{nextDepositNo}
                      </StatusBadge>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[#BBF7D0] text-xs">
                      <div>
                        <p className="text-[10px] text-[#166534]">Agreed Price</p>
                        <p className="font-bold text-[#052E16] tabular-nums">
                          {formatTzs(selectedSale.totalPriceTzs)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#166534]">
                          Paid So Far ({selectedSale.payments.length} deposit{selectedSale.payments.length === 1 ? '' : 's'})
                        </p>
                        <p className="font-bold text-[#14532D] tabular-nums">
                          {formatTzs(paidSoFar)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#166534]">Current Balance</p>
                        <p className="font-bold text-[#0F172A] tabular-nums">
                          {formatTzs(remainingNow)}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Deposit Form */}
                  <form onSubmit={handleConfirmInstallment} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#334155] mb-1">
                          Deposit #{nextDepositNo} Amount (TZS) *
                        </label>
                        <input
                          type="number"
                          min={1}
                          required
                          value={payAmount}
                          onChange={(e) => setPayAmount(e.target.value)}
                          placeholder="e.g. 200000"
                          className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-bold tabular-nums focus:border-[#22C55E] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#334155] mb-1">
                          Payment Method *
                        </label>
                        <select
                          value={payMethod}
                          onChange={(e) =>
                            setPayMethod(
                              e.target.value as 'Bank Transfer' | 'Mobile Money'
                            )
                          }
                          className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] text-xs font-semibold focus:outline-none"
                        >
                          <option value="Mobile Money">Mobile Money (M-Pesa / Mixx)</option>
                          <option value="Bank Transfer">Bank Transfer (CRDB / NMB)</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#334155] mb-1">
                          Transaction Reference (Optional)
                        </label>
                        <input
                          type="text"
                          value={payRef}
                          onChange={(e) => setPayRef(e.target.value)}
                          placeholder="e.g. MPESA-49102A / CRDB-8841"
                          className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#334155] mb-1">
                          Next Due Date Override (Optional)
                        </label>
                        <input
                          type="date"
                          value={payNextDueOverride}
                          onChange={(e) => setPayNextDueOverride(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Mandatory Transaction Receipt Upload */}
                    <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                      <label className="block text-xs font-semibold text-[#334155] mb-1.5">
                        Upload Payment Receipt (Photo / PDF) *
                      </label>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (!f) return;
                          setPayReceiptName(f.name);
                          setPayReceiptStatus('Uploading...');
                          try {
                            const stored = await compressAndStoreDocument(f, { fileName: f.name });
                            setPayReceiptUrl(stored.ref);
                            setPayReceiptStatus('Attached');
                          } catch (err) {
                            logError('LipaDeposit', 'Deposit receipt upload failed', err);
                            setPayReceiptName('');
                            setPayReceiptUrl(undefined);
                            setPayReceiptStatus('');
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
                      {payReceiptName ? (
                        <p className="text-[11px] text-[#14532D] mt-1.5 font-medium">
                          ✓ Receipt: {payReceiptName}{' '}
                          {payReceiptStatus && (
                            <span className="text-[10px] text-[#64748B]">({payReceiptStatus})</span>
                          )}
                        </p>
                      ) : (
                        <p className="text-[11px] text-[#64748B] mt-1">
                          Required for every deposit (bank slip, M-Pesa/Mixx screenshot, or PDF receipt).
                        </p>
                      )}
                    </div>

                    {/* Live After-Deposit Balance Preview */}
                    {enteredAmt > 0 && (
                      <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-[#475569]">
                          After Deposit #{nextDepositNo}: Total Paid{' '}
                          <strong className="text-[#14532D] tabular-nums">
                            {formatTzs(totalPaidAfter)}
                          </strong>
                        </span>
                        <span className="font-bold text-[#0F172A] tabular-nums">
                          {balanceAfter === 0
                            ? 'FULLY PAID — Ready to Release TRA Reg Card!'
                            : `New Remaining Balance: ${formatTzs(balanceAfter)}`}
                        </span>
                      </div>
                    )}

                    <button
                      type="submit"
                      className="w-full py-3 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-2"
                    >
                      <CreditCard className="w-4 h-4" />
                      Save Deposit #{nextDepositNo}
                    </button>
                  </form>

                  {/* Previous Deposits History for This Customer */}
                  {selectedSale.payments.length > 0 && (
                    <div className="pt-4 border-t border-[#E2E8F0] space-y-2">
                      <p className="text-xs font-semibold text-[#0F172A]">
                        Previous Deposits ({selectedSale.payments.length})
                      </p>
                      <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                        {(() => {
                          let runningPaid = 0;
                          const numbered = selectedSale.payments.map((p, idx) => {
                            runningPaid += p.amountTzs;
                            return {
                              depositNo: idx + 1,
                              payment: p,
                              balanceAfter: Math.max(0, selectedSale.totalPriceTzs - runningPaid),
                            };
                          });
                          return numbered.reverse().map(({ depositNo, payment: p, balanceAfter: balAfter }) => {
                            const receiver = staff.find((st) => st.id === p.recordedByStaffId);
                            return (
                              <div
                                key={p.id}
                                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs"
                              >
                                  <div className="min-w-0">
                                  <p className="font-semibold text-[#0F172A] truncate">
                                    Deposit #{depositNo} • {p.date} {p.time} ({p.method})
                                  </p>
                                  <p className="text-[11px] text-[#64748B] tabular-nums">
                                    Ref: {p.reference} • By {receiver?.fullName || 'Office'} • Bal after: {formatTzs(balAfter)}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  {p.receiptFileDataUrl && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const url = await resolveDocumentUrl(p.receiptFileDataUrl);
                                        if (url) window.open(url, '_blank', 'noopener,noreferrer');
                                      }}
                                      title={p.receiptFileName || 'View uploaded receipt'}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#BBF7D0] hover:bg-[#F0FDF4] text-[10px] font-semibold text-[#14532D] cursor-pointer"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                      Receipt
                                    </button>
                                  )}
                                  <strong className="text-[#14532D] tabular-nums">
                                    +{formatTzs(p.amountTzs)}
                                  </strong>
                                </div>
                              </div>
                            );
                          });
                        })()}
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  if (tab === 'new' && canCreateSale) {
    return (
      <div className="space-y-5 max-w-3xl">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setSourceLeadId(null);
              setTab('lipa');
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] hover:border-[#4ADE80] hover:bg-[#F0FDF4] text-xs font-bold text-[#0F172A] transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-[#15803D]" />
            Back to Sales &amp; Lipa Polepole
          </button>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6">
          <h1 className="text-lg font-bold text-[#0F172A] mb-1">
            Record New Vehicle Sale (Full Payment or Lipa Polepole)
          </h1>
          <p className="text-xs text-[#475569] mb-5">
            Enter vehicle, buyer details, and payment terms below.
          </p>

          {sellableVehicles.length === 0 ? (
            <p className="text-xs text-[#64748B] py-4">
              All vehicles are currently reserved or sold. Add a vehicle in Vehicles &amp; Keys first.
            </p>
          ) : (
            <form onSubmit={handleSubmitSale} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Select Vehicle
                </label>
                <select
                  value={effectiveVehicleId}
                  onChange={(e) => handleVehicleSelect(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-[#E2E8F0] text-sm focus:border-[#22C55E] focus:outline-none"
                >
                  {sellableVehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.makeModel} ({v.year}) — {v.regNumber} ({formatTzs(v.sellingPriceTzs)})
                    </option>
                  ))}
                </select>
                {(() => {
                  const selVeh = sellableVehicles.find((v) => v.id === effectiveVehicleId);
                  if (!selVeh) return null;
                  return (
                    <div className="mt-2.5 p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center gap-3">
                      {selVeh.photoDataUrl && (
                        <VaultImage
                          src={selVeh.photoDataUrl}
                          alt={selVeh.makeModel}
                          className="w-20 h-14 rounded-lg object-cover border border-[#E2E8F0] shrink-0"
                        />
                      )}
                      <div className="text-xs min-w-0">
                        <p className="font-semibold text-[#0F172A] truncate">
                          {selVeh.makeModel} ({selVeh.year}) • {selVeh.regNumber}
                        </p>
                        <p className="text-[11px] text-[#64748B]">
                          {selVeh.color} • {selVeh.mileageKm.toLocaleString('en-US')} km • Chassis: {selVeh.chassisNo}
                        </p>
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Customer Full Name
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="e.g. Asha Mohamed"
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Customer Phone
                  </label>
                  <input
                    type="text"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="+255 7XX XXX XXX"
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Customer NIDA Number (20 Digits){paymentType === 'Lipa Polepole' ? ' *' : ''}
                  </label>
                  <NidaInput
                    value={customerNida}
                    onChange={setCustomerNida}
                    placeholder="19900101-12345-00001-23"
                    required={paymentType === 'Lipa Polepole'}
                    compact={false}
                    label="Customer NIDA Number"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Payment Plan
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['Cash', 'Lipa Polepole'] as const).map((plan) => (
                      <button
                        key={plan}
                        type="button"
                        onClick={() => setPaymentType(plan)}
                        className={`py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                          paymentType === plan
                            ? 'bg-[#DCFCE7] text-[#14532D] border-[#86EFAC]'
                            : 'bg-white text-[#475569] border-[#E2E8F0]'
                        }`}
                      >
                        {formatPaymentPlanLabel(plan)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Agreed Price (TZS)
                  </label>
                  <input
                    type="number"
                    value={totalPriceTzs}
                    onChange={(e) => setTotalPriceTzs(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm tabular-nums focus:outline-none"
                  />
                </div>

                {paymentType === 'Lipa Polepole' && (
                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Initial Deposit Paid (TZS)
                    </label>
                    <input
                      type="number"
                      value={depositTzs}
                      onChange={(e) => setDepositTzs(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-sm tabular-nums focus:outline-none"
                    />
                  </div>
                )}
              </div>

              {paymentType === 'Lipa Polepole' && (
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-[#16A34A]" />
                      Lipa Polepole Schedule
                    </span>
                    <span className="font-semibold text-[#14532D] tabular-nums">
                      {paymentFrequency === 'Daily'
                        ? `Est. ${formatTzs(dailyPreview)} / day`
                        : paymentFrequency === 'Weekly'
                        ? `Est. ${formatTzs(weeklyPreview)} / week`
                        : paymentFrequency === 'Flexible'
                        ? `Flexible Daily / Any Amount (Bal: ${formatTzs(remainingPreview)})`
                        : `Est. ${formatTzs(monthlyPreview)} / month`}
                    </span>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                      Payment Frequency
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {(
                        [
                          { key: 'Daily', label: 'Daily (Every Day)', days: 1 },
                          { key: 'Weekly', label: 'Weekly', days: 7 },
                          { key: 'Monthly', label: 'Monthly', days: 30 },
                          { key: 'Flexible', label: 'Flexible (Anytime)', days: totalMonths * 30 },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => {
                            setPaymentFrequency(opt.key);
                            setNextDueDate(addDaysIso(today, opt.days));
                          }}
                          className={`py-1.5 px-2 rounded-xl text-[11px] font-semibold border cursor-pointer ${
                            paymentFrequency === opt.key
                              ? 'bg-[#DCFCE7] text-[#14532D] border-[#86EFAC]'
                              : 'bg-white text-[#475569] border-[#E2E8F0]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                        Contract Duration ({formatDurationYearsMonths(totalMonths)})
                      </label>
                      <select
                        value={totalMonths}
                        onChange={(e) => {
                          const nextM = Number(e.target.value);
                          setTotalMonths(nextM);
                          if (paymentFrequency === 'Flexible') {
                            setNextDueDate(addDaysIso(today, nextM * 30));
                          }
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold focus:outline-none"
                      >
                        <option value={6}>6 Months (0.5 Year)</option>
                        <option value={12}>1 Year (12 Months)</option>
                        <option value={18}>1.5 Years (18 Months)</option>
                        <option value={24}>2 Years (24 Months)</option>
                        <option value={36}>3 Years (36 Months)</option>
                        <option value={48}>4 Years (48 Months)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                        {paymentFrequency === 'Daily'
                          ? 'First Daily Payment Date'
                          : paymentFrequency === 'Weekly'
                          ? 'First Weekly Due Date'
                          : paymentFrequency === 'Flexible'
                          ? 'Final Contract Deadline'
                          : 'First Monthly Due Date'}
                      </label>
                      <input
                        type="date"
                        value={nextDueDate}
                        onChange={(e) => setNextDueDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                      />
                    </div>
                  </div>

                  {depositTzs > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                          Deposit Paid Via
                        </label>
                        <select
                          value={saleMethod === 'Cash' ? 'Bank Transfer' : saleMethod}
                          onChange={(e) =>
                            setSaleMethod(
                              e.target.value as 'Bank Transfer' | 'Mobile Money'
                            )
                          }
                          className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                        >
                          <option value="Bank Transfer">Bank Transfer (CRDB/NMB)</option>
                          <option value="Mobile Money">Mobile Money (M-Pesa/Mixx)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                          Deposit Reference (Optional)
                        </label>
                        <input
                          type="text"
                          value={saleRef}
                          onChange={(e) => setSaleRef(e.target.value)}
                          placeholder="e.g. MPESA-9812 / CRDB"
                          className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                        Guarantor Full Name
                      </label>
                      <input
                        type="text"
                        value={guarantorName}
                        onChange={(e) => setGuarantorName(e.target.value)}
                        placeholder="Guarantor name"
                        className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                        Guarantor Phone
                      </label>
                      <input
                        type="text"
                        value={guarantorPhone}
                        onChange={(e) => setGuarantorPhone(e.target.value)}
                        placeholder="+255 7XX XXX XXX"
                        className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {paymentType === 'Cash' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Payment Method
                    </label>
                    <select
                      value={saleMethod === 'Cash' ? 'Bank Transfer' : saleMethod}
                      onChange={(e) =>
                        setSaleMethod(
                          e.target.value as 'Bank Transfer' | 'Mobile Money'
                        )
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                    >
                      <option value="Bank Transfer">Bank Transfer (CRDB/NMB)</option>
                      <option value="Mobile Money">Mobile Money (M-Pesa/Mixx)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Receipt / Bank Reference
                    </label>
                    <input
                      type="text"
                      value={saleRef}
                      onChange={(e) => setSaleRef(e.target.value)}
                      placeholder="e.g. CRDB-928411"
                      className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Broker Commission + 30-45 Day Import Order */}
              <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#0F172A]">
                    Broker Commission &amp; Overseas Import (Optional)
                  </p>
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0369A1] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isImportOrder}
                      onChange={(e) => setIsImportOrder(e.target.checked)}
                      className="accent-[#16A34A]"
                    />
                    Overseas Import Order (30–45 Days Delivery)
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    value={brokerName}
                    onChange={(e) => setBrokerName(e.target.value)}
                    placeholder="Broker Name"
                    className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs"
                  />
                  <input
                    type="text"
                    value={brokerPhone}
                    onChange={(e) => setBrokerPhone(e.target.value)}
                    placeholder="Broker Phone (+255...)"
                    className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs"
                  />
                  <input
                    type="number"
                    step="0.5"
                    value={brokerPct}
                    onChange={(e) => setBrokerPct(e.target.value)}
                    placeholder={`Broker % (${formatTzs(
                      Math.round(((Number(totalPriceTzs) || 0) * (Number(brokerPct) || 0)) / 100)
                    )})`}
                    className="px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs"
                  />
                </div>
              </div>

              {/* Pre-Release Contract & Handover Checklist */}
              <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
                <p className="text-xs font-semibold text-[#0F172A]">
                  Payment Receipt (Photo / PDF), NIDA &amp; Signed Contract Documentation
                </p>
                <div className="flex flex-wrap gap-3 text-xs text-[#334155]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={contractSigned}
                      onChange={(e) => setContractSigned(e.target.checked)}
                      className="accent-[#16A34A]"
                    />
                    Sale Contract Signed
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={buyerIdVerified}
                      onChange={(e) => setBuyerIdVerified(e.target.checked)}
                      className="accent-[#16A34A]"
                    />
                    Buyer ID / NIDA Verified
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={handoverSigned}
                      onChange={(e) => setHandoverSigned(e.target.checked)}
                      className="accent-[#16A34A]"
                    />
                    Handover Checklist Signed
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                      Upload Payment Receipt (Photo / PDF) *
                    </label>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        setReceiptFileName(f.name);
                        setSaleDocBadges((prev) => ({ ...prev, receipt: 'Uploading...' }));
                        try {
                          const res = await compressAndStoreDocument(f, { fileName: f.name });
                          setReceiptFileDataUrl(res.ref);
                          setSaleDocBadges((prev) => ({ ...prev, receipt: 'Attached' }));
                        } catch (err) {
                          logError('NewSale', 'Payment receipt upload failed', err);
                          setReceiptFileName('');
                          setReceiptFileDataUrl(undefined);
                          setSaleDocBadges((prev) => ({ ...prev, receipt: 'Failed' }));
                          notify({
                            title: 'Receipt Upload Failed',
                            message: err instanceof Error ? err.message : 'Invalid document file.',
                            tone: 'danger',
                          });
                        }
                      }}
                      className="w-full text-[11px] text-[#475569] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#DCFCE7] file:text-[#14532D] file:font-semibold file:cursor-pointer"
                    />
                    {receiptFileName && (
                      <p className="text-[11px] text-[#14532D] mt-1">
                        ✓ Receipt: {receiptFileName}
                        {saleDocBadges.receipt && (
                          <span className="ml-1 text-[10px] text-[#64748B]">
                            ({saleDocBadges.receipt})
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                      Upload Buyer NIDA Copy (Photo / PDF)
                    </label>
                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        setNidaFileName(f.name);
                        setSaleDocBadges((prev) => ({ ...prev, nida: 'Uploading...' }));
                        try {
                          const res = await compressAndStoreDocument(f, { fileName: f.name });
                          setNidaFileDataUrl(res.ref);
                          setSaleDocBadges((prev) => ({ ...prev, nida: 'Attached' }));
                        } catch (err) {
                          logError('NewSale', 'NIDA upload failed', err);
                          setNidaFileName('');
                          setNidaFileDataUrl(undefined);
                          setSaleDocBadges((prev) => ({ ...prev, nida: 'Failed' }));
                          notify({
                            title: 'NIDA Upload Failed',
                            message: err instanceof Error ? err.message : 'Invalid document file.',
                            tone: 'danger',
                          });
                        }
                      }}
                      className="w-full text-[11px] text-[#475569] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#F1F5F9] file:text-[#334155] file:font-semibold file:cursor-pointer"
                    />
                    {nidaFileName && (
                      <p className="text-[11px] text-[#14532D] mt-1">
                        ✓ NIDA: {nidaFileName}
                        {saleDocBadges.nida && (
                          <span className="ml-1 text-[10px] text-[#64748B]">
                            ({saleDocBadges.nida})
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                      Attach Signed Contract (PDF / Photo)
                    </label>
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,image/*"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        setContractFileName(f.name);
                        setSaleDocBadges((prev) => ({ ...prev, contract: 'Uploading...' }));
                        try {
                          const res = await compressAndStoreDocument(f, { fileName: f.name });
                          setContractFileDataUrl(res.ref);
                          setSaleDocBadges((prev) => ({ ...prev, contract: 'Attached' }));
                        } catch (err) {
                          logError('NewSale', 'Contract upload failed', err);
                          setContractFileName('');
                          setContractFileDataUrl(undefined);
                          setSaleDocBadges((prev) => ({ ...prev, contract: 'Failed' }));
                          notify({
                            title: 'Contract Upload Failed',
                            message: err instanceof Error ? err.message : 'Invalid document file.',
                            tone: 'danger',
                          });
                        }
                      }}
                      className="w-full text-[11px] text-[#475569] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#DCFCE7] file:text-[#14532D] file:font-semibold file:cursor-pointer"
                    />
                    {contractFileName && (
                      <p className="text-[11px] text-[#14532D] mt-1">
                        Attached: {contractFileName}
                        {saleDocBadges.contract && (
                          <span className="ml-1 text-[10px] text-[#64748B]">
                            ({saleDocBadges.contract})
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                      Contract / Handover Notes
                    </label>
                    <input
                      type="text"
                      value={contractNotes}
                      onChange={(e) => setContractNotes(e.target.value)}
                      placeholder="e.g. Spare key & jack handed over"
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-2"
              >
                <UserCheck className="w-4 h-4" />
                Complete &amp; Record Sale
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-[#0F172A]">
            Sales &amp; Lipa Polepole Installments
          </h1>
          <p className="text-xs text-[#475569] mt-0.5">
            Register Full Payment (Bank/Mobile) &amp; Lipa Polepole car deals, track remaining balances, guarantors, and installment payments.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab('lipa')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === 'lipa'
                ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                : 'bg-white border border-[#E2E8F0] text-[#475569]'
            }`}
          >
            Lipa Polepole ({lipaSales.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('all')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === 'all'
                ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                : 'bg-white border border-[#E2E8F0] text-[#475569]'
            }`}
          >
            {canSeeAllDeals ? 'All Deals' : 'My Deals'} ({visibleSales.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('leads')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === 'leads'
                ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                : 'bg-white border border-[#E2E8F0] text-[#475569]'
            }`}
          >
            Leads ({visibleLeads.length})
          </button>
          {canCollectLipa && unpaidLipaSales.length > 0 && (
            <button
              type="button"
              onClick={() => openDepositPageForSale(unpaidLipaSales[0])}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-semibold cursor-pointer"
            >
              <CreditCard className="w-4 h-4 text-[#4ADE80]" />
              + Record Deposit
            </button>
          )}
          {canCreateSale && (
            <button
              type="button"
              onClick={() => setTab('new')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              New Sale
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: LIPA POLEPOLE TRACKER */}
      {tab === 'lipa' && (
        <div className="space-y-4">
          {lipaSales.length > 0 && (
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-0 sm:min-w-[220px]">
                <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={lipaSearch}
                  onChange={(e) => setLipaSearch(e.target.value)}
                  placeholder="Search Lipa Polepole customer name, phone, car, or plate..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                />
              </div>
              <p className="text-[11px] text-[#64748B]">
                Click <strong>+ Add Deposit</strong> on any customer card to record their 2nd, 3rd, or daily payment.
              </p>
            </div>
          )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {lipaSales
            .filter((s) => {
              const q = lipaSearch.trim().toLowerCase();
              if (!q) return true;
              return (
                s.customerName.toLowerCase().includes(q) ||
                s.customerPhone.toLowerCase().includes(q) ||
                s.vehicleLabel.toLowerCase().includes(q) ||
                s.regNumber.toLowerCase().includes(q)
              );
            })
            .map((sale) => {
            const totalPaid = sale.payments.reduce((sum, p) => sum + p.amountTzs, 0);
            const remaining = Math.max(0, sale.totalPriceTzs - totalPaid);
            const progressPct = Math.min(
              100,
              Math.round((totalPaid / Math.max(1, sale.totalPriceTzs)) * 100)
            );
            const isPaidOff = remaining === 0;
            const isOverdue =
              !isPaidOff &&
              sale.approvalStatus === 'Approved' &&
              Boolean(sale.nextDueDate && sale.nextDueDate < today);
            const agent = staff.find((s) => s.id === sale.salesStaffId);
            const linkedVeh = vehicles.find((v) => v.id === sale.vehicleId);

            return (
              <div
                key={sale.id}
                className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  {linkedVeh?.photoDataUrl && (
                    <VaultImage
                      src={linkedVeh.photoDataUrl}
                      alt={sale.vehicleLabel}
                      className="w-full h-32 object-cover rounded-xl border border-[#E2E8F0] mb-3"
                    />
                  )}
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-[#0F172A]">
                        {sale.customerName}
                      </p>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        {sale.customerPhone} • {sale.vehicleLabel} ({sale.regNumber})
                      </p>
                    </div>
                    {sale.approvalStatus !== 'Approved' ? (
                      <StatusBadge variant="amber">{sale.approvalStatus}</StatusBadge>
                    ) : isPaidOff ? (
                      <StatusBadge variant="green">Fully Paid</StatusBadge>
                    ) : isOverdue ? (
                      <StatusBadge variant="red">Overdue</StatusBadge>
                    ) : (
                      <StatusBadge variant="green">On Track</StatusBadge>
                    )}
                  </div>

                  {/* Flat Light-Green Payment Progress */}
                  <div className="mt-4">
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="text-[#475569]">
                        Paid: <strong className="text-[#14532D] tabular-nums">{formatTzs(totalPaid)}</strong>
                      </span>
                      <span className="font-semibold text-[#0F172A] tabular-nums">
                        {progressPct}%
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-[#F1F5F9] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#4ADE80]"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs mt-1.5">
                      <span className="text-[#64748B]">
                        Remaining Balance:{' '}
                        <strong className="text-[#0F172A] tabular-nums">
                          {formatTzs(remaining)}
                        </strong>
                      </span>
                      <span className="text-[#64748B] tabular-nums">
                        Total: {formatTzs(sale.totalPriceTzs)}
                      </span>
                    </div>
                  </div>

                  {/* Contract Details */}
                  <div className="mt-3 p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <p className="text-[11px] text-[#64748B]">Deposit &amp; Term</p>
                      <p className="font-semibold text-[#0F172A] tabular-nums">
                        {formatTzs(sale.depositTzs)} • {formatDurationYearsMonths(sale.totalMonths)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#64748B]">
                        {sale.paymentFrequency === 'Daily'
                          ? 'Daily Target (Kila Siku)'
                          : sale.paymentFrequency === 'Weekly'
                          ? 'Weekly Target'
                          : sale.paymentFrequency === 'Flexible'
                          ? 'Schedule'
                          : 'Monthly Installment'}
                      </p>
                      <p className="font-semibold text-[#0F172A] tabular-nums">
                        {sale.paymentFrequency === 'Daily'
                          ? `${formatTzs(
                              sale.dailyInstallmentTzs ||
                                Math.round(
                                  Math.max(0, sale.totalPriceTzs - sale.depositTzs) /
                                    Math.max(1, sale.totalMonths * 30)
                                )
                            )} / day`
                          : sale.paymentFrequency === 'Weekly'
                          ? `${formatTzs(
                              Math.round(
                                Math.max(0, sale.totalPriceTzs - sale.depositTzs) /
                                  Math.max(1, Math.round(sale.totalMonths * 4.33))
                              )
                            )} / wk`
                          : sale.paymentFrequency === 'Flexible'
                          ? 'Flexible (Any Daily Amount)'
                          : `${formatTzs(sale.monthlyInstallmentTzs)} / mo`}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#64748B]">Buyer NIDA &amp; Contract</p>
                      <p className="font-semibold text-[#14532D] truncate">
                        NIDA: {sale.customerNida}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#64748B]">Next Due Date</p>
                      <p
                        className={`font-semibold tabular-nums ${
                          isOverdue ? 'text-[#991B1B]' : 'text-[#0F172A]'
                        }`}
                      >
                        {sale.nextDueDate || 'Completed'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#64748B]">Guarantor</p>
                      <p className="font-medium text-[#0F172A]">
                        {sale.guarantorName || '—'} ({sale.guarantorPhone || '—'})
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#64748B]">Registration Card</p>
                      <p className="font-medium text-[#14532D] inline-flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {sale.cardHeldStatus}
                      </p>
                    </div>
                    {sale.brokerName && (
                      <div className="col-span-2 pt-1 border-t border-[#E2E8F0]">
                        <p className="text-[11px] text-[#B45309] font-semibold">
                          Broker: {sale.brokerName} ({sale.brokerCommissionPct || 0}% •{' '}
                          {formatTzs(sale.brokerCommissionTzs || 0)})
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Live Daily / Running Payment Ledger */}
                  {sale.payments.length > 0 && (
                    <div className="mt-3 pt-2.5 border-t border-[#E2E8F0]">
                      <p className="text-[11px] font-semibold text-[#64748B] mb-1.5">
                        Payment Ledger ({sale.payments.length}{' '}
                        {sale.payments.length === 1 ? 'entry' : 'entries'} — newest first)
                      </p>
                      <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                        {(() => {
                          let runningPaid = 0;
                          const withBalance = sale.payments.map((p, idx) => {
                            runningPaid += p.amountTzs;
                            return {
                              depositNo: idx + 1,
                              payment: p,
                              balanceAfter: Math.max(0, sale.totalPriceTzs - runningPaid),
                            };
                          });
                          return withBalance.reverse().map(({ depositNo, payment: p, balanceAfter }) => {
                            const receiver = staff.find(
                              (s) => s.id === p.recordedByStaffId
                            );
                            return (
                              <div
                                key={p.id}
                                className="flex items-center justify-between text-[11px] text-[#475569] bg-[#F8FAFC] px-2.5 py-1.5 rounded-lg border border-[#E2E8F0]"
                              >
                                <div className="min-w-0">
                                  <p className="truncate">
                                    <strong>Deposit #{depositNo}</strong> • {p.date} {p.time} • {p.method} ({receiver?.fullName || 'Office'})
                                  </p>
                                  <p className="text-[10px] text-[#64748B] tabular-nums">
                                    Ref: {p.reference} • Bal after: {formatTzs(balanceAfter)}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0 ml-2">
                                  <strong className="text-[#14532D] tabular-nums">
                                    +{formatTzs(p.amountTzs)}
                                  </strong>
                                  {p.receiptFileDataUrl && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const url = await resolveDocumentUrl(p.receiptFileDataUrl);
                                        if (url) window.open(url, '_blank', 'noopener,noreferrer');
                                      }}
                                      title={p.receiptFileName || 'Open uploaded receipt'}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F0FDF4] border border-[#BBF7D0] hover:bg-[#DCFCE7] text-[10px] font-semibold text-[#14532D] cursor-pointer"
                                    >
                                      <ExternalLink className="w-2.5 h-2.5" />
                                      Slip
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setReceiptModal({ sale, payment: p })}
                                    className="px-2 py-0.5 rounded bg-white border border-[#E2E8F0] hover:bg-[#F0FDF4] text-[10px] font-semibold text-[#0F172A] cursor-pointer"
                                  >
                                    Receipt
                                  </button>
                                </div>
                              </div>
                            );
                          });
                        })()}
                      </div>
                    </div>
                  )}
                </div>

                {/* Action Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E2E8F0]">
                  <div className="text-[11px] text-[#64748B]">
                    <span>
                      Sales Agent: <strong className="text-[#0F172A]">{agent?.fullName}</strong>
                    </span>
                    {sale.lastReminderDate && (
                      <span className="ml-2 text-[#15803D]">
                        • Reminded: {sale.lastReminderDate}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAgreementModalSale(sale)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#0F172A] text-[11px] font-semibold cursor-pointer"
                    >
                      <FileText className="w-3 h-3 text-[#16A34A]" />
                      Agreement
                    </button>
                    {canCollectLipa && !isPaidOff && (
                      <button
                        type="button"
                        onClick={() => logLipaReminder(sale.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F0FDF4] text-[#0F172A] text-[11px] font-semibold cursor-pointer"
                      >
                        <PhoneCall className="w-3 h-3 text-[#16A34A]" />
                        Log Reminder
                      </button>
                    )}
                    {canReleaseRegCard &&
                      isPaidOff &&
                      sale.cardHeldStatus === 'Held Until Final Payment' && (
                        <button
                          type="button"
                          onClick={() => releaseSaleRegCard(sale.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-[11px] font-semibold cursor-pointer"
                        >
                          <ShieldCheck className="w-3 h-3" />
                          Release Reg Card
                        </button>
                      )}
                    {hasPermission('approve_sales') &&
                      sale.approvalStatus === 'Pending Approval' &&
                      !sale.dealFileId && (
                        <>
                          <button
                            type="button"
                            onClick={() => reviewSaleApproval(sale.id, 'Approved')}
                            className="px-3 py-1.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Approve Sale
                          </button>
                          <button
                            type="button"
                            onClick={() => reviewSaleApproval(sale.id, 'Declined')}
                            className="px-2.5 py-1.5 rounded-xl bg-[#FEE2E2] hover:bg-[#FECACA] text-[#991B1B] text-[11px] font-semibold cursor-pointer"
                          >
                            Decline
                          </button>
                        </>
                      )}
                    {canCollectLipa &&
                      sale.approvalStatus !== 'Declined' &&
                      !isPaidOff && (
                        <button
                          type="button"
                          onClick={() => openDepositPageForSale(sale)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          + Add Deposit (#{sale.payments.length + 1})
                        </button>
                      )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        </div>
      )}

      {/* TAB 2: ALL DEALS & APPROVAL QUEUE */}
      {tab === 'all' && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Vehicle</th>
                  <th className="py-3 px-4">Buyer</th>
                  <th className="py-3 px-4">Plan</th>
                  <th className="py-3 px-4">Total / Paid</th>
                  <th className="py-3 px-4">Sales Agent</th>
                  <th className="py-3 px-4 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-xs">
                {visibleSales.map((sale) => {
                  const paid = sale.payments.reduce((s, p) => s + p.amountTzs, 0);
                  const agent = staff.find((s) => s.id === sale.salesStaffId);
                  return (
                    <tr key={sale.id}>
                      <td className="py-3 px-4 tabular-nums text-[#475569]">
                        {sale.createdAtDate}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-[#0F172A]">
                          {sale.vehicleLabel}
                        </p>
                        <p className="text-[11px] text-[#64748B]">{sale.regNumber}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-[#0F172A]">{sale.customerName}</p>
                        <p className="text-[11px] text-[#64748B]">{sale.customerPhone}</p>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge
                          variant={sale.paymentType === 'Cash' ? 'green' : 'amber'}
                        >
                          {formatPaymentPlanLabel(sale.paymentType)}
                        </StatusBadge>
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        <p className="font-semibold text-[#0F172A]">
                          {formatTzs(sale.totalPriceTzs)}
                        </p>
                        <p className="text-[11px] text-[#14532D]">
                          Paid: {formatTzs(paid)}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-[#475569]">{agent?.fullName}</td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <StatusBadge
                            variant={
                              sale.approvalStatus === 'Declined'
                                ? 'red'
                                : sale.approvalStatus === 'Pending Approval'
                                ? 'amber'
                                : 'green'
                            }
                          >
                            {sale.approvalStatus === 'Declined'
                              ? 'Declined'
                              : sale.approvalStatus === 'Pending Approval'
                              ? 'Pending Boss Approval'
                              : sale.paymentType === 'Cash'
                              ? 'Completed'
                              : 'Active Plan'}
                          </StatusBadge>
                          {hasPermission('approve_sales') &&
                            sale.approvalStatus === 'Pending Approval' &&
                            !sale.dealFileId && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => reviewSaleApproval(sale.id, 'Approved')}
                                  className="px-2 py-1 rounded-lg bg-[#16A34A] text-white text-[10px] font-semibold cursor-pointer"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => reviewSaleApproval(sale.id, 'Declined')}
                                  className="px-2 py-1 rounded-lg bg-[#FEE2E2] text-[#991B1B] text-[10px] font-semibold cursor-pointer"
                                >
                                  Decline
                                </button>
                              </>
                            )}
                          <button
                            type="button"
                            onClick={() => setAgreementModalSale(sale)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] hover:bg-[#DCFCE7] text-[#14532D] text-[11px] font-semibold cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                            Print Agreement
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: SALES LEADS & FOLLOW-UPS */}
      {tab === 'leads' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {canCreateSale && showLeadForm && (
            <div className="lg:col-span-4 bg-white border border-[#E2E8F0] rounded-2xl p-5 h-fit">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#16A34A]" />
                  <h2 className="text-sm font-semibold text-[#0F172A]">
                    Log Walk-in / Phone Lead
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLeadForm(false)}
                  className="text-xs text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <form onSubmit={handleAddLead} className="space-y-3">
                <input
                  type="text"
                  value={leadName}
                  onChange={(e) => setLeadName(e.target.value)}
                  placeholder="Client full name (e.g. Musa Rajabu)"
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                />
                <input
                  type="text"
                  value={leadPhone}
                  onChange={(e) => setLeadPhone(e.target.value)}
                  placeholder="Phone (+255 7XX XXX XXX)"
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                />
                <input
                  type="text"
                  value={leadVehicle}
                  onChange={(e) => setLeadVehicle(e.target.value)}
                  placeholder="Interested vehicle (e.g. Toyota Harrier)"
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="number"
                    value={leadBudget}
                    onChange={(e) => setLeadBudget(e.target.value)}
                    placeholder="Budget (TZS)"
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums focus:outline-none"
                  />
                  <input
                    type="date"
                    value={leadFollowUp}
                    onChange={(e) => setLeadFollowUp(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                  />
                </div>
                <input
                  type="text"
                  value={leadNotes}
                  onChange={(e) => setLeadNotes(e.target.value)}
                  placeholder="Notes (e.g. Call back Friday 10 AM)"
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                />
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
                >
                  Save Lead
                </button>
              </form>
            </div>
          )}

          <div
            className={`${
              canCreateSale && showLeadForm ? 'lg:col-span-8' : 'lg:col-span-12'
            } bg-white border border-[#E2E8F0] rounded-2xl p-5`}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Customer Follow-Up Pipeline ({visibleLeads.length})
              </h2>
              {canCreateSale && (
                <button
                  type="button"
                  onClick={() => setShowLeadForm((v) => !v)}
                  className="px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
                >
                  {showLeadForm ? 'Cancel' : '+ Log Lead'}
                </button>
              )}
            </div>
            <div className="space-y-2.5">
              {visibleLeads.map((lead) => {
                const owner = staff.find((s) => s.id === lead.salesStaffId);
                return (
                  <div
                    key={lead.id}
                    className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs font-bold text-[#0F172A]">
                          {lead.clientName} ({lead.clientPhone})
                        </p>
                        <StatusBadge
                          variant={
                            lead.status === 'Won'
                              ? 'green'
                              : lead.status === 'Lost'
                              ? 'red'
                              : 'amber'
                          }
                        >
                          {lead.status}
                        </StatusBadge>
                      </div>
                      <p className="text-xs text-[#0F172A] mt-0.5">
                        Looking for: <strong>{lead.interestedVehicle}</strong> • Budget:{' '}
                        <strong className="tabular-nums">{formatTzs(lead.budgetTzs)}</strong>
                      </p>
                      <p className="text-[11px] text-[#475569] mt-0.5">
                        Follow-up: {lead.followUpDate} • {lead.notes}
                        {lead.testDriveOutcome
                          ? ` • Test Drive: ${lead.testDriveOutcome}`
                          : ''}
                        {hasPermission('view_all_staff_reports')
                          ? ` • Sales: ${owner?.fullName}`
                          : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {canCreateSale &&
                        lead.status !== 'Lost' &&
                        lead.status !== 'Won' &&
                        sellableVehicles.length > 0 && (
                          <button
                            type="button"
                            onClick={() => handleStartSaleFromLead(lead)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-[11px] font-bold cursor-pointer"
                          >
                            Start Sale
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        )}
                      <select
                        value={lead.testDriveOutcome || ''}
                        onChange={(e) => {
                          if (!e.target.value) return;
                          updateLeadTestDrive(
                            lead.id,
                            e.target.value as NonNullable<LeadRecord['testDriveOutcome']>
                          );
                        }}
                        aria-label={`Test drive feedback for ${lead.clientName}`}
                        className="px-2.5 py-1.5 rounded-xl bg-white border border-[#E2E8F0] text-[11px] font-medium text-[#334155] focus:outline-none"
                      >
                        <option value="">Test-Drive Outcome...</option>
                        <option value="Loved It — Ready to Buy">
                          Loved It — Ready to Buy
                        </option>
                        <option value="Needs Price Negotiation">
                          Needs Price Negotiation
                        </option>
                        <option value="Considering Lipa Polepole">
                          Considering Lipa Polepole
                        </option>
                        <option value="Not Interested">Not Interested</option>
                      </select>
                      <select
                        value={lead.status}
                        onChange={(e) =>
                          updateLeadStatus(lead.id, e.target.value as LeadStatus)
                        }
                        aria-label={`Update status for ${lead.clientName}`}
                        className="px-2.5 py-1.5 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] focus:outline-none"
                      >
                        <option value="New">New</option>
                        <option value="Test Drive">Test Drive</option>
                        <option value="Negotiating">Negotiating</option>
                        <option value="Won">Won</option>
                        <option value="Lost">Lost</option>
                      </select>
                      {canCreateSale && (
                        <button
                          type="button"
                          onClick={() => setDeleteLeadTarget(lead)}
                          title="Move lead to Recycle Bin"
                          className="p-1.5 rounded-xl bg-white border border-[#FECACA] hover:bg-[#FEE2E2] text-[#991B1B] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* End of tabbed views */}

      {/* Move Lead to Recycle Bin Modal */}
      {deleteLeadTarget && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/30 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#0F172A]">
                Move Lead to Recycle Bin
              </h2>
              <button
                type="button"
                onClick={() => setDeleteLeadTarget(null)}
                className="p-1 text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#475569]">
              Remove lead <strong>{deleteLeadTarget.clientName}</strong> ({deleteLeadTarget.interestedVehicle}) from the follow-up pipeline? You can restore it anytime from the Recycle Bin.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteLeadTarget(null)}
                className="px-3.5 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  softDeleteRecord({
                    recordType: 'Lead',
                    recordId: deleteLeadTarget.id,
                    reason: 'Removed from customer follow-up pipeline',
                  });
                  setDeleteLeadTarget(null);
                }}
                className="px-3.5 py-2 rounded-xl bg-[#FEE2E2] border border-[#FECACA] hover:bg-[#FECACA] text-[#991B1B] text-xs font-semibold cursor-pointer"
              >
                Move to Recycle Bin
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printable Sale Agreement Modal */}
      {agreementModalSale && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/30 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-[#E2E8F0] rounded-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-bold text-[#0F172A]">
                  Vehicle Sale &amp; Handover Agreement
                </h2>
                <p className="text-xs text-[#64748B]">
                  Bingwa Magari Used • Magomeni, Dar es Salaam • Official Date:{' '}
                  <strong className="text-[#0F172A]">
                    {formatReadableDate(agreementModalSale.createdAtDate)} •{' '}
                    {agreementModalSale.createdAtTime} EAT (Tanzania)
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAgreementModalSale(null)}
                className="no-print p-1 text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-4">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="text-[11px] text-[#64748B]">Vehicle</p>
                  <p className="font-semibold text-[#0F172A]">
                    {agreementModalSale.vehicleLabel} ({agreementModalSale.regNumber})
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Payment Plan</p>
                  <p className="font-semibold text-[#0F172A]">
                    {agreementModalSale.paymentType}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Buyer Name &amp; NIDA</p>
                  <p className="font-semibold text-[#0F172A]">
                    {agreementModalSale.customerName} ({agreementModalSale.customerNida})
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Agreed Price</p>
                  <p className="font-semibold text-[#14532D] tabular-nums">
                    {formatTzs(agreementModalSale.totalPriceTzs)}
                  </p>
                </div>
                {agreementModalSale.paymentType === 'Lipa Polepole' && (
                  <>
                    <div>
                      <p className="text-[11px] text-[#64748B]">Initial Deposit Paid (Mkataba)</p>
                      <p className="font-bold text-[#0F172A] tabular-nums">
                        {formatTzs(agreementModalSale.depositTzs)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#64748B]">Repayment Duration (Years / Months)</p>
                      <p className="font-bold text-[#14532D]">
                        {formatDurationYearsMonths(agreementModalSale.totalMonths)} •{' '}
                        {formatTzs(agreementModalSale.monthlyInstallmentTzs)}/mo
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#64748B]">Remaining Balance</p>
                      <p className="font-semibold text-[#0F172A] tabular-nums">
                        {formatTzs(
                          Math.max(
                            0,
                            agreementModalSale.totalPriceTzs - agreementModalSale.depositTzs
                          )
                        )}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#64748B]">Guarantor (Mdhamini)</p>
                      <p className="font-semibold text-[#0F172A]">
                        {agreementModalSale.guarantorName || '—'} (
                        {agreementModalSale.guarantorPhone || '—'})
                      </p>
                    </div>
                  </>
                )}
                {agreementModalSale.isOverseasImportOrder && (
                  <div className="col-span-2">
                    <p className="text-[11px] text-[#0369A1] font-semibold">
                      Overseas Import Delivery Window: {agreementModalSale.importWindowDays || '30-45 Days'}
                    </p>
                  </div>
                )}
                {agreementModalSale.brokerName && (
                  <div className="col-span-2">
                    <p className="text-[11px] text-[#64748B]">Broker Commission</p>
                    <p className="font-semibold text-[#B45309]">
                      {agreementModalSale.brokerName} ({agreementModalSale.brokerCommissionPct || 0}% —{' '}
                      {formatTzs(agreementModalSale.brokerCommissionTzs || 0)})
                    </p>
                  </div>
                )}
              </div>

              <div className="pt-3 mt-2 border-t border-[#E2E8F0] grid grid-cols-2 gap-4">
                <div>
                  <p className="text-[10px] font-semibold text-[#64748B] uppercase">
                    Seller (Bingwa Magari Used)
                  </p>
                  <div className="mt-5 border-b border-[#94A3B8]" />
                  <p className="text-[10px] text-[#64748B] mt-1">Signature &amp; Stamp</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-[#64748B] uppercase">
                    Buyer ({agreementModalSale.customerName})
                  </p>
                  <div className="mt-5 border-b border-[#94A3B8]" />
                  <p className="text-[10px] text-[#64748B] mt-1">
                    Signature &amp; Date ({agreementModalSale.createdAtDate})
                  </p>
                </div>
              </div>
            </div>

            <div className="no-print mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAgreementModalSale(null)}
                className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Agreement
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printable Payment Receipt (Risiti ya Malipo) Modal */}
      {receiptModal && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/30 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-6">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-base font-bold text-[#0F172A]">
                  Official Payment Receipt
                </h2>
                <p className="text-xs text-[#64748B]">
                  Bingwa Magari Used • Ref: {receiptModal.payment.reference}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceiptModal(null)}
                className="no-print p-1 text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const totalPaid = receiptModal.sale.payments.reduce(
                (acc, x) => acc + x.amountTzs,
                0
              );
              const bal = Math.max(0, receiptModal.sale.totalPriceTzs - totalPaid);
              const receiver = staff.find(
                (s) => s.id === receiptModal.payment.recordedByStaffId
              );
              return (
                <div className="space-y-2.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-4">
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">Date &amp; Time (Tanzania):</span>
                    <strong className="tabular-nums">
                      {formatReadableDate(receiptModal.payment.date)} •{' '}
                      {receiptModal.payment.time} EAT
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">Received From:</span>
                    <strong>{receiptModal.sale.customerName}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">Vehicle:</span>
                    <strong>
                      {receiptModal.sale.vehicleLabel} ({receiptModal.sale.regNumber})
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">Payment Method:</span>
                    <strong>{receiptModal.payment.method}</strong>
                  </div>
                  <div className="pt-2 border-t border-[#E2E8F0] flex justify-between text-sm">
                    <span className="font-semibold text-[#0F172A]">Amount Paid:</span>
                    <strong className="text-[#14532D] tabular-nums">
                      {formatTzs(receiptModal.payment.amountTzs)}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">Remaining Balance:</span>
                    <strong className="tabular-nums text-[#0F172A]">
                      {formatTzs(bal)}
                    </strong>
                  </div>
                  {receiptModal.payment.receiptFileDataUrl && (
                    <div className="no-print pt-2 border-t border-[#E2E8F0] flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#475569] truncate">
                        Uploaded Slip: <strong>{receiptModal.payment.receiptFileName || 'Payment Receipt'}</strong>
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            const url = await resolveDocumentUrl(receiptModal.payment.receiptFileDataUrl);
                            if (url) window.open(url, '_blank', 'noopener,noreferrer');
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] text-[10px] font-semibold text-[#0F172A] cursor-pointer"
                        >
                          <ExternalLink className="w-3 h-3" />
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void downloadStoredDocument(
                              receiptModal.payment.receiptFileDataUrl,
                              receiptModal.payment.receiptFileName || 'payment-receipt'
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] text-[10px] font-semibold text-[#0F172A] cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          Save
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="pt-3 mt-2 border-t border-[#E2E8F0]">
                    <p className="text-[11px] text-[#64748B]">
                      Received By: <strong>{receiver?.fullName || 'Office'}</strong>
                    </p>
                    <div className="mt-4 border-b border-[#94A3B8] w-44" />
                    <p className="text-[10px] text-[#64748B] mt-1">
                      Authorized Signature &amp; Stamp
                    </p>
                  </div>
                </div>
              );
            })()}

            <div className="no-print mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReceiptModal(null)}
                className="px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Receipt
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
