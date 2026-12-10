import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Car,
  CheckCircle2,
  Clock,
  DollarSign,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  Globe,
  Plus,
  Receipt,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { NidaInput } from '../components/NidaInput';
import { VaultImage } from '../components/VaultImage';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import type {
  ClientDealFile,
  DealFixItem,
  DealPipelineStage,
  LipaPaymentFrequency,
} from '../types/app';
import {
  compressAndStoreDocument,
  downloadStoredDocument,
  isImageDocRef,
  isPdfDocRef,
  useResolvedDocumentUrl,
} from '../utils/documentStorage';
import {
  formatTinInput,
  validateTanzanianNida,
  validateTanzanianTin,
} from '../utils/validation';
import {
  createId,
  formatDurationYearsMonths,
  formatPaymentPlanLabel,
  formatReadableDate,
  formatTzs,
  getLocalTodayIso,
} from '../utils/formatters';
import { logError } from '../utils/logger';

const TOP_TZ_IMPORT_COUNTRIES = [
  { value: 'Japan', label: 'Japan (30–45 Days to Dar Port)' },
  { value: 'United Kingdom', label: 'United Kingdom / UK (30–45 Days)' },
  { value: 'Dubai (UAE)', label: 'Dubai / UAE (30–45 Days)' },
  { value: 'Singapore', label: 'Singapore (30–45 Days)' },
  { value: 'South Africa', label: 'South Africa (30–45 Days)' },
  { value: 'Thailand', label: 'Thailand (30–45 Days)' },
  { value: 'China', label: 'China (30–45 Days)' },
] as const;

const BOSS_STAGES: DealPipelineStage[] = [
  'At Sales Desk',
  'At Vehicle Inspector',
  'Returned to Sales',
  'At Accountant',
  'At Boss Review',
  'Completed',
  'Deal Failed',
];

const BOSS_PROGRESS_STAGES: DealPipelineStage[] = [
  'At Sales Desk',
  'At Vehicle Inspector',
  'Returned to Sales',
  'At Accountant',
  'At Boss Review',
  'Completed',
];

const STAGE_LABELS: Record<DealPipelineStage, string> = {
  'At Sales Desk': 'Sales Desk',
  'At Vehicle Inspector': 'Inspector',
  'Returned to Sales': 'Back to Sales',
  'At Accountant': 'Accountant',
  'At Boss Review': 'Boss Review',
  Completed: 'Completed',
  'Deal Failed': 'Failed / Lost',
};

function stageBadgeClass(stage: DealPipelineStage): string {
  switch (stage) {
    case 'At Sales Desk':
      return 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]';
    case 'At Vehicle Inspector':
      return 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]';
    case 'Returned to Sales':
      return 'bg-[#E0F2FE] text-[#0369A1] border-[#BAE6FD]';
    case 'At Accountant':
      return 'bg-[#F3E8FF] text-[#6B21A8] border-[#E9D5FF]';
    case 'At Boss Review':
      return 'bg-[#DCFCE7] text-[#15803D] border-[#86EFAC]';
    case 'Completed':
      return 'bg-[#16A34A] text-white border-[#15803D]';
    case 'Deal Failed':
      return 'bg-[#FEE2E2] text-[#991B1B] border-[#FECACA]';
  }
}

interface DealPipelinePageProps {
  initialMode?: 'buyer' | 'buy_in';
}

export function DealPipelinePage({ initialMode = 'buyer' }: DealPipelinePageProps = {}) {
  const {
    currentUser,
    currentRole,
    hasPermission,
    offices,
    staff,
    vehicles,
    dealFiles,
    createDealFile,
    forwardDealToInspector,
    inspectorReturnDealToSales,
    salesCloseBuyInToBoss,
    salesCloseDealToAccountant,
    accountantReturnDealToSales,
    accountantSubmitDealToBoss,
    bossApproveDealAndProfit,
    bossReturnOrDeclineDeal,
    markDealFailed,
    updateDealSalesPendingNote,
  } = useApp();
  const { notify } = useNotifications();

  const isBoss = hasPermission('view_cost_profit') && hasPermission('approve_sales');
  const isCustomRole = Boolean(currentRole && !currentRole.isCore);
  const isSecretary =
    !isBoss &&
    (currentRole?.id === 'role-secretary' || (isCustomRole && hasPermission('manage_documents')));
  const isSales =
    !isBoss &&
    (currentRole?.id === 'role-sales' || (isCustomRole && hasPermission('manage_sales')));
  const isInspector =
    !isBoss &&
    (currentRole?.id === 'role-operations' || (isCustomRole && hasPermission('manage_vehicles')));
  const isAccountant =
    !isBoss &&
    (currentRole?.id === 'role-accountant' || (isCustomRole && hasPermission('view_cost_profit')));

  const todayIso = getLocalTodayIso();
  const [stageFilter, setStageFilter] = useState<'ALL' | DealPipelineStage>('ALL');
  const [search, setSearch] = useState('');
  const [selectedDealId, setSelectedDealId] = useState<string | null>(null);
  const [showNewClientModal, setShowNewClientModal] = useState(false);
  const [lastSentMessage, setLastSentMessage] = useState<string | null>(null);

  // Stage 1 — Reception / New Car Buyer Intake state (Sales Desks, falling back to active staff on Day 1)
  const salesDesks = useMemo(() => {
    const dedicated = staff.filter((s) => s.status === 'Active' && s.roleId === 'role-sales');
    return dedicated.length > 0 ? dedicated : staff.filter((s) => s.status === 'Active');
  }, [staff]);

  // All Active Vehicle Inspectors (Inspectors 1-4+, falling back to active staff on Day 1)
  const vehicleInspectors = useMemo(() => {
    const dedicated = staff.filter((s) => s.status === 'Active' && s.roleId === 'role-operations');
    return dedicated.length > 0 ? dedicated : staff.filter((s) => s.status === 'Active');
  }, [staff]);

  const [newClientName, setNewClientName] = useState('');
  const [newClientPhone, setNewClientPhone] = useState('');
  const [newOfficeId, setNewOfficeId] = useState(
    currentUser?.officeId || offices[0]?.id || ''
  );
  const [intakeMode, setIntakeMode] = useState<'buyer' | 'buy_in'>(initialMode);
  const [secretaryFormOpen, setSecretaryFormOpen] = useState(false);
  const [buyInArrangement, setBuyInArrangement] = useState<
    'Direct Buy-In' | 'Consignment (Sell & Pay Owner)'
  >('Consignment (Sell & Pay Owner)');
  const [newVisitPurpose, setNewVisitPurpose] =
    useState<ClientDealFile['visitPurpose']>('Buy Yard Vehicle');
  const [newBuyerCarMode, setNewBuyerCarMode] = useState<'browse' | 'specific' | 'import'>('browse');
  const [newBuyerVehicleId, setNewBuyerVehicleId] = useState('');
  const [newBuyerOrigin, setNewBuyerOrigin] = useState('Japan');
  const [newBuyerRequestedModel, setNewBuyerRequestedModel] = useState('');
  const [newBuyInModel, setNewBuyInModel] = useState('');
  const [newBuyInYear, setNewBuyInYear] = useState('2016');
  const [newBuyInPlate, setNewBuyInPlate] = useState('');
  const [newAssignedStaffId, setNewAssignedStaffId] = useState(
    salesDesks.find((s) => s.roleId === 'role-sales')?.id || salesDesks[0]?.id || ''
  );
  const [newReceptionNotes, setNewReceptionNotes] = useState('');
  const [hasNewBroker, setHasNewBroker] = useState(false);
  const [newBrokerName, setNewBrokerName] = useState('');
  const [newBrokerPhone, setNewBrokerPhone] = useState('');

  // Stage 2 — Sales forward to Inspector
  const [forwardNotes, setForwardNotes] = useState('');
  const [forwardInspectorId, setForwardInspectorId] = useState(
    vehicleInspectors[0]?.id || ''
  );
  const [forwardCarMode, setForwardCarMode] = useState<'browse' | 'specific' | 'import'>('browse');
  const [forwardVehicleId, setForwardVehicleId] = useState('');
  const [forwardCustomCar, setForwardCustomCar] = useState('');
  const [forwardOrigin, setForwardOrigin] = useState('Japan');

  // Sales Pending / Failed controls
  const [pendingNoteInput, setPendingNoteInput] = useState('');
  const [showFailForm, setShowFailForm] = useState(false);
  const [failReasonInput, setFailReasonInput] = useState('');

  // Stage 3 — Inspector vehicle selection + requested fixes + Buy-In physical check
  const [inspVehicleId, setInspVehicleId] = useState('');
  const [inspCustomCar, setInspCustomCar] = useState('');
  const [inspIsImport, setInspIsImport] = useState(false);
  const [inspImportModel, setInspImportModel] = useState('');
  const [inspImportOrigin, setInspImportOrigin] = useState('Japan');
  const [inspBuyModel, setInspBuyModel] = useState('');
  const [inspBuyYear, setInspBuyYear] = useState('2016');
  const [inspBuyPlate, setInspBuyPlate] = useState('');
  const [inspBuyChassis, setInspBuyChassis] = useState('');
  const [inspBuyEngine, setInspBuyEngine] = useState('');
  const [inspBuyColor, setInspBuyColor] = useState('');
  const [inspBuyMileage, setInspBuyMileage] = useState('');
  const [inspBuyChassisClean, setInspBuyChassisClean] = useState(true);
  const [inspFixes, setInspFixes] = useState<DealFixItem[]>([]);
  const [fixDesc, setFixDesc] = useState('');
  const [inspNotes, setInspNotes] = useState('');

  // Stage 4 — Sales Deal Won + Buy-In Anti-Theft KYC & Docs
  const [buySellerTin, setBuySellerTin] = useState('');
  const [buySellerAddress, setBuySellerAddress] = useState('');
  const [buySellerBankDetails, setBuySellerBankDetails] = useState('');
  const [buyWitness1Name, setBuyWitness1Name] = useState('');
  const [buyWitness1Phone, setBuyWitness1Phone] = useState('');
  const [buyWitness1Nida, setBuyWitness1Nida] = useState('');
  const [buyWitness2Name, setBuyWitness2Name] = useState('');
  const [buyWitness2Phone, setBuyWitness2Phone] = useState('');
  const [buyPoliceRef, setBuyPoliceRef] = useState('');
  const [buyCheckRegCard, setBuyCheckRegCard] = useState(false);
  const [buyCheckTra, setBuyCheckTra] = useState(false);
  const [buyCheckPolice, setBuyCheckPolice] = useState(false);
  const [buyCheckChassis, setBuyCheckChassis] = useState(true);
  const [buyCheckBankFree, setBuyCheckBankFree] = useState(false);
  const [buyCheckMtaa, setBuyCheckMtaa] = useState(false);
  const [buyCheckContract, setBuyCheckContract] = useState(false);
  const [buyPoliceFileName, setBuyPoliceFileName] = useState('');
  const [buyPoliceFileDataUrl, setBuyPoliceFileDataUrl] = useState<string | undefined>(undefined);
  const [accPayRef, setAccPayRef] = useState('');
  const [bossTargetSellPrice, setBossTargetSellPrice] = useState('');

  // Stage 4 — Sales Deal Won + Receipt & Docs verification
  const [agreedPrice, setAgreedPrice] = useState('');
  const [paymentType, setPaymentType] = useState<'Cash' | 'Lipa Polepole'>('Cash');
  const [paymentFrequency, setPaymentFrequency] = useState<LipaPaymentFrequency>('Daily');
  const [depositPaid, setDepositPaid] = useState('');
  const [repaymentMonths, setRepaymentMonths] = useState('12');
  const [accReturnReason, setAccReturnReason] = useState('');
  const [showAccReturnBox, setShowAccReturnBox] = useState(false);
  const [bossRejectReason, setBossRejectReason] = useState('');
  const [showBossRejectBox, setShowBossRejectBox] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'Bank Transfer' | 'Mobile Money'>(
    'Bank Transfer'
  );
  const [paymentRef, setPaymentRef] = useState('');
  const [receiptFileName, setReceiptFileName] = useState('');
  const [receiptFileDataUrl, setReceiptFileDataUrl] = useState<string | undefined>(undefined);
  const [receiptVerified, setReceiptVerified] = useState(false);
  const [customerNida, setCustomerNida] = useState('');
  const [nidaFileName, setNidaFileName] = useState('');
  const [nidaFileDataUrl, setNidaFileDataUrl] = useState<string | undefined>(undefined);
  const [contractFileName, setContractFileName] = useState('');
  const [contractFileDataUrl, setContractFileDataUrl] = useState<string | undefined>(undefined);
  const [regCardFileName, setRegCardFileName] = useState('');
  const [regCardFileDataUrl, setRegCardFileDataUrl] = useState<string | undefined>(undefined);
  const [guarantorName, setGuarantorName] = useState('');
  const [guarantorPhone, setGuarantorPhone] = useState('');
  const [hasCloseBroker, setHasCloseBroker] = useState(false);
  const [closeBrokerName, setCloseBrokerName] = useState('');
  const [closeBrokerPhone, setCloseBrokerPhone] = useState('');
  const [accDocsConfirmed, setAccDocsConfirmed] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{
    title: string;
    fileName: string;
    dataUrl?: string;
  } | null>(null);
  const [compressingDocs, setCompressingDocs] = useState(0);
  const [docSizeBadges, setDocSizeBadges] = useState<Record<string, string>>({});
  const resolvedPreviewUrl = useResolvedDocumentUrl(previewDoc?.dataUrl);

  // Stage 5 — Accountant Costing (Itemized Sales, Inspector, Broker, Repairs & Extra Expenses)
  const [accSalesComm, setAccSalesComm] = useState('');
  const [accInspectorFee, setAccInspectorFee] = useState('');
  const [accBrokerName, setAccBrokerName] = useState('');
  const [accBrokerPhone, setAccBrokerPhone] = useState('');
  const [accBrokerComm, setAccBrokerComm] = useState('');
  const [accPricedFixes, setAccPricedFixes] = useState<DealFixItem[]>([]);
  const [accExtraExpenses, setAccExtraExpenses] = useState<DealFixItem[]>([]);
  const [newExtraDesc, setNewExtraDesc] = useState('');
  const [newExtraCost, setNewExtraCost] = useState('');
  const [accNotes, setAccNotes] = useState('');

  // Stage 6 — Boss Approval & Boss Profit
  const [bossProfitInput, setBossProfitInput] = useState('');
  const [bossProfitNote, setBossProfitNote] = useState('');

  const availableVehicles = useMemo(
    () =>
      vehicles.filter(
        (v) =>
          v.status === 'Available' ||
          v.status === 'Test Drive' ||
          v.status === 'Reserved' ||
          v.status === 'Ready for Delivery'
      ),
    [vehicles]
  );

  // STRICT AUTOMATIC PER-ROLE INBOX FILTERING:
  // - Secretary: sends files away immediately; none remain in her queue (logged in her Reports!)
  // - Sales Desk 1-4: sees ONLY their own active deals ('At Sales Desk', 'At Vehicle Inspector' [Pending], 'Returned to Sales'). Once sent to Accountant or Failed -> leaves inbox into Reports!
  // - Vehicle Inspector: sees ONLY files currently 'At Vehicle Inspector'. Once sent back to Sales -> leaves inbox into Reports!
  // - Accountant: sees ONLY files currently 'At Accountant'. Once sent to Boss -> leaves inbox into Reports!
  // - Boss: sees ALL files at ALL stages (including Pending, Won, Failed, Completed) with complete origin-to-finish tracking!
  const modeScopedDeals = useMemo(
    () =>
      dealFiles.filter((d) =>
        initialMode === 'buy_in'
          ? d.dealDirection === 'Office Buy-In'
          : d.dealDirection !== 'Office Buy-In'
      ),
    [dealFiles, initialMode]
  );

  const visibleDeals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return modeScopedDeals.filter((d) => {
      if (isBoss) {
        if (stageFilter !== 'ALL' && d.stage !== stageFilter) return false;
      } else if (isSecretary) {
        return false; // Sent files leave Secretary immediately -> recorded in Daily Reports
      } else if (isSales) {
        if (d.assignedSalesStaffId !== currentUser?.id) return false;
        if (
          d.stage !== 'At Sales Desk' &&
          d.stage !== 'At Vehicle Inspector' &&
          d.stage !== 'Returned to Sales'
        ) {
          return false; // Sent to Accountant / Completed / Failed -> now in Sales Reports
        }
      } else if (isInspector) {
        // STRICT COMMISSION ISOLATION: Each Inspector ONLY sees files specifically assigned to THEM!
        if (d.stage !== 'At Vehicle Inspector') return false;
        if (d.inspectorStaffId !== currentUser?.id) return false;
      } else if (isAccountant) {
        if (d.stage !== 'At Accountant') return false; // Sent to Boss -> now in Accountant Reports
      } else {
        return false;
      }

      if (q) {
        const hay = `${d.clientName} ${d.clientPhone} ${d.assignedDeskLabel} ${d.selectedVehicleLabel || ''} ${d.selectedRegNumber || ''} ${d.brokerName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    currentUser?.id,
    isAccountant,
    isBoss,
    isInspector,
    isSales,
    isSecretary,
    modeScopedDeals,
    search,
    stageFilter,
  ]);

  const activeDeal = useMemo(
    () => (selectedDealId ? visibleDeals.find((d) => d.id === selectedDealId) || null : null),
    [selectedDealId, visibleDeals]
  );

  // Per-role private counters (scoped to current section)
  const mySentTodayCount = useMemo(() => {
    if (!currentUser) return 0;
    return modeScopedDeals.filter(
      (d) => d.receivedByStaffId === currentUser.id && d.createdAtDate === todayIso
    ).length;
  }, [currentUser, modeScopedDeals, todayIso]);

  const mySalesStats = useMemo(() => {
    if (!currentUser) return { active: 0, pendingInspector: 0, won: 0, failed: 0 };
    const mine = dealFiles.filter((d) => d.assignedSalesStaffId === currentUser.id);
    return {
      active: mine.filter(
        (d) => d.stage === 'At Sales Desk' || d.stage === 'Returned to Sales'
      ).length,
      pendingInspector: mine.filter((d) => d.stage === 'At Vehicle Inspector').length,
      won: mine.filter(
        (d) =>
          d.stage === 'At Accountant' ||
          d.stage === 'At Boss Review' ||
          d.stage === 'Completed'
      ).length,
      failed: mine.filter((d) => d.stage === 'Deal Failed').length,
    };
  }, [currentUser, dealFiles]);

  const openDealForAction = (deal: ClientDealFile) => {
    setSelectedDealId(deal.id);
    setForwardNotes('');
    setForwardInspectorId(
      deal.inspectorStaffId || vehicleInspectors[0]?.id || ''
    );
    setForwardVehicleId(deal.selectedVehicleId || '');
    setForwardCustomCar(
      !deal.selectedVehicleId && !deal.isOverseasImport ? deal.selectedVehicleLabel || '' : ''
    );
    setForwardCarMode(
      deal.isOverseasImport
        ? 'import'
        : deal.selectedVehicleId || deal.selectedVehicleLabel
        ? 'specific'
        : 'browse'
    );
    setForwardOrigin(deal.importOriginCountry || 'Japan');
    setPendingNoteInput(deal.salesPendingNote || '');
    setShowFailForm(false);
    setFailReasonInput('');

    setInspVehicleId(deal.selectedVehicleId || '');
    setInspCustomCar(
      !deal.selectedVehicleId && !deal.isOverseasImport ? deal.selectedVehicleLabel || '' : ''
    );
    setInspIsImport(Boolean(deal.isOverseasImport));
    setInspImportModel(deal.selectedVehicleLabel || '');
    setInspImportOrigin(deal.importOriginCountry || 'Japan');
    setInspBuyModel(deal.buyInMakeModel || '');
    setInspBuyYear(String(deal.buyInYear || 2016));
    setInspBuyPlate(deal.buyInRegNumber || deal.selectedRegNumber || '');
    setInspBuyChassis(deal.buyInChassisNo || '');
    setInspBuyEngine(deal.buyInEngineNumber || '');
    setInspBuyColor(deal.buyInColor || '');
    setInspBuyMileage(deal.buyInMileageKm ? String(deal.buyInMileageKm) : '');
    setInspBuyChassisClean(deal.buyInChassisTamperFree ?? true);
    setInspFixes(deal.requestedFixes || []);
    setInspNotes(deal.inspectorNotes || '');

    setBuySellerTin(deal.buyInVerification?.sellerTin || '');
    setBuySellerAddress(deal.buyInVerification?.sellerAddress || '');
    setBuySellerBankDetails(deal.buyInSellerBankDetails || '');
    setBuyWitness1Name(deal.buyInVerification?.witness1Name || '');
    setBuyWitness1Phone(deal.buyInVerification?.witness1Phone || '');
    setBuyWitness1Nida(deal.buyInVerification?.witness1Nida || '');
    setBuyWitness2Name(deal.buyInVerification?.witness2Name || '');
    setBuyWitness2Phone(deal.buyInVerification?.witness2Phone || '');
    setBuyPoliceRef(deal.buyInVerification?.policeClearanceRef || '');
    setBuyCheckRegCard(Boolean(deal.buyInVerification?.originalRegCardVerified));
    setBuyCheckTra(Boolean(deal.buyInVerification?.traOwnershipChecked));
    setBuyCheckPolice(Boolean(deal.buyInVerification?.policeInterpolClearance));
    setBuyCheckChassis(deal.buyInVerification?.chassisEnginePhysicalMatch ?? deal.buyInChassisTamperFree ?? true);
    setBuyCheckBankFree(Boolean(deal.buyInVerification?.bankLoanLienFreeChecked));
    setBuyCheckMtaa(Boolean(deal.buyInVerification?.localGovtLetterVerified));
    setBuyCheckContract(Boolean(deal.buyInVerification?.signedAgreementVerified));
    setBuyPoliceFileName(deal.buyInPoliceFileName || '');
    setBuyPoliceFileDataUrl(deal.buyInPoliceFileDataUrl);
    setBuyInArrangement(deal.buyInArrangement || 'Consignment (Sell & Pay Owner)');
    setAccPayRef(deal.paymentReference || '');
    const buyExtra =
      (deal.repairCostTzs || 0) +
      (deal.salesCommissionTzs || 0) +
      (deal.brokerCommissionTzs || 0) +
      (deal.inspectorFeeTzs || 0) +
      (deal.otherExpensesTzs || 0);
    const estTargetSell =
      deal.buyInTargetSellingPriceTzs ||
      (deal.agreedPriceTzs ? Math.round((deal.agreedPriceTzs + buyExtra) * 1.15) : 0);
    setBossTargetSellPrice(estTargetSell ? String(estTargetSell) : '');

    const matchedVeh = vehicles.find((v) => v.id === deal.selectedVehicleId);
    const defaultPrice = deal.agreedPriceTzs || matchedVeh?.sellingPriceTzs || 0;
    setAgreedPrice(defaultPrice ? String(defaultPrice) : '');
    setPaymentType(
      deal.paymentType ||
        (deal.visitPurpose === 'Lipa Polepole Inquiry' ? 'Lipa Polepole' : 'Cash')
    );
    setDepositPaid(deal.depositPaidTzs ? String(deal.depositPaidTzs) : '');
    setRepaymentMonths(String(deal.repaymentMonths || 12));
    setPaymentMethod(deal.paymentMethod || 'Bank Transfer');
    setPaymentRef(deal.paymentReference || '');
    setReceiptFileName(deal.receiptFileName || '');
    setReceiptFileDataUrl(deal.receiptFileDataUrl);
    setReceiptVerified(Boolean(deal.receiptAmountVerified));
    setCustomerNida(deal.customerNida || '');
    setNidaFileName(deal.nidaFileName || '');
    setNidaFileDataUrl(deal.nidaFileDataUrl);
    setContractFileName(deal.contractFileName || '');
    setContractFileDataUrl(deal.contractFileDataUrl);
    setRegCardFileName(deal.regCardFileName || '');
    setRegCardFileDataUrl(deal.regCardFileDataUrl);
    setAccDocsConfirmed(false);
    setGuarantorName(deal.guarantorName || '');
    setGuarantorPhone(deal.guarantorPhone || '');
    setHasCloseBroker(Boolean(deal.brokerName || deal.brokerPhone));
    setCloseBrokerName(deal.brokerName || '');
    setCloseBrokerPhone(deal.brokerPhone || '');

    setAccSalesComm(deal.salesCommissionTzs ? String(deal.salesCommissionTzs) : '');
    setAccInspectorFee(deal.inspectorFeeTzs ? String(deal.inspectorFeeTzs) : '');
    setAccBrokerName(deal.brokerName || '');
    setAccBrokerPhone(deal.brokerPhone || '');
    const defaultBrokerTzs =
      deal.brokerCommissionTzs ??
      (deal.brokerCommissionPct && deal.agreedPriceTzs
        ? Math.round((deal.agreedPriceTzs * deal.brokerCommissionPct) / 100)
        : 0);
    setAccBrokerComm(String(defaultBrokerTzs));
    setAccPricedFixes(
      (deal.requestedFixes || []).map((f) => ({
        ...f,
        estimatedCostTzs: f.estimatedCostTzs || 0,
      }))
    );
    setAccExtraExpenses(deal.accountantExtraExpenses || []);
    setNewExtraDesc('');
    setNewExtraCost('');
    setAccNotes(deal.accountantNotes || '');

    const vehCost = matchedVeh?.buyingPriceTzs || 0;
    const estCosts =
      (deal.repairCostTzs || 0) +
      (deal.salesCommissionTzs || 0) +
      (deal.brokerCommissionTzs || 0) +
      (deal.inspectorFeeTzs || 0) +
      (deal.otherExpensesTzs || 0);
    const estProfit = (deal.agreedPriceTzs || 0) - vehCost - estCosts;
    setBossProfitInput(
      typeof deal.bossProfitTzs === 'number'
        ? String(deal.bossProfitTzs)
        : String(Math.max(0, estProfit))
    );
    setBossProfitNote(deal.bossProfitNote || '');
  };

  const readDocumentFile = async (
    slotKey: string,
    file: File | undefined,
    onName: (name: string) => void,
    onDataUrl: (url: string | undefined) => void
  ) => {
    if (!file) return;
    onName(file.name);
    setCompressingDocs((c) => c + 1);
    setDocSizeBadges((prev) => ({ ...prev, [slotKey]: 'Uploading...' }));
    try {
      const result = await compressAndStoreDocument(file, {
        fileName: file.name,
        maxDimension: 1600,
        targetMaxBytes: 300 * 1024,
      });
      onDataUrl(result.ref);
      setDocSizeBadges((prev) => ({ ...prev, [slotKey]: 'Ready' }));
    } catch (err) {
      logError('DealPipeline', `Document upload failed for slot "${slotKey}"`, err);
      onName('');
      onDataUrl(undefined);
      setDocSizeBadges((prev) => ({ ...prev, [slotKey]: 'Failed' }));
      notify({
        title: 'Document Upload Failed',
        message:
          err instanceof Error
            ? err.message
            : 'Choose a valid JPG, PNG, WEBP, or PDF file under 15 MB.',
        tone: 'danger',
      });
    } finally {
      setCompressingDocs((c) => Math.max(0, c - 1));
    }
  };

  const handleCreateClient = (e: FormEvent) => {
    e.preventDefault();
    if (!newClientName.trim() || !newClientPhone.trim() || !newAssignedStaffId) return;
    if (intakeMode === 'buy_in' && !newBuyInModel.trim()) return;
    const targetDesk = salesDesks.find((s) => s.id === newAssignedStaffId);
    const isBuyIn = intakeMode === 'buy_in';
    createDealFile({
      clientName: newClientName,
      clientPhone: newClientPhone,
      officeId: newOfficeId,
      dealDirection: isBuyIn ? 'Office Buy-In' : 'Client Buying',
      buyInArrangement: isBuyIn ? buyInArrangement : undefined,
      visitPurpose: isBuyIn ? 'Sell Car to Office (Local Buy-In)' : newVisitPurpose,
      receptionNotes: newReceptionNotes,
      assignedSalesStaffId: newAssignedStaffId,
      brokerName: hasNewBroker && newBrokerName.trim() ? newBrokerName.trim() : undefined,
      brokerPhone: hasNewBroker && newBrokerPhone.trim() ? newBrokerPhone.trim() : undefined,
      buyInMakeModel: isBuyIn ? newBuyInModel.trim() : undefined,
      buyInYear: isBuyIn ? Number(newBuyInYear) || 2016 : undefined,
      buyInRegNumber: isBuyIn ? newBuyInPlate.trim().toUpperCase() : undefined,
      suggestedVehicleId:
        !isBuyIn && newBuyerCarMode === 'specific' && newBuyerVehicleId
          ? newBuyerVehicleId
          : undefined,
      isOverseasImport: !isBuyIn && newBuyerCarMode === 'import',
      importOriginCountry:
        !isBuyIn && newBuyerCarMode === 'import' ? newBuyerOrigin : undefined,
      requestedVehicleLabel:
        !isBuyIn && !(newBuyerCarMode === 'specific' && newBuyerVehicleId) && newBuyerRequestedModel.trim()
          ? newBuyerRequestedModel.trim()
          : undefined,
    });
    setLastSentMessage(
      `${newClientName.trim()}${isBuyIn && newBuyInModel.trim() ? ` (${newBuyInModel.trim()})` : ''} sent to ${
        targetDesk?.deskLabel || targetDesk?.fullName || 'Assigned Desk'
      }.`
    );
    setNewClientName('');
    setNewClientPhone('');
    setNewBuyInModel('');
    setNewBuyInPlate('');
    setNewBuyerCarMode('browse');
    setNewBuyerVehicleId('');
    setNewBuyerOrigin('Japan');
    setNewBuyerRequestedModel('');
    setNewReceptionNotes('');
    setHasNewBroker(false);
    setNewBrokerName('');
    setNewBrokerPhone('');
    setShowNewClientModal(false);
    setSecretaryFormOpen(false);
  };

  const addFixRow = () => {
    if (!fixDesc.trim()) return;
    setInspFixes((prev) => [
      ...prev,
      {
        id: createId('fix'),
        description: fixDesc.trim(),
        estimatedCostTzs: 0,
      },
    ]);
    setFixDesc('');
  };

  const activeDealVehicle = useMemo(
    () =>
      activeDeal?.selectedVehicleId
        ? vehicles.find((v) => v.id === activeDeal.selectedVehicleId)
        : undefined,
    [activeDeal, vehicles]
  );

  const bossStageCounts = useMemo(() => {
    const counts: Record<DealPipelineStage, number> = {
      'At Sales Desk': 0,
      'At Vehicle Inspector': 0,
      'Returned to Sales': 0,
      'At Accountant': 0,
      'At Boss Review': 0,
      Completed: 0,
      'Deal Failed': 0,
    };
    for (const d of modeScopedDeals) {
      counts[d.stage] = (counts[d.stage] || 0) + 1;
    }
    return counts;
  }, [modeScopedDeals]);

  const roleBadgeLabel = (deal: ClientDealFile): string => {
    if (isBoss) return deal.stage;
    if (isSales) {
      if (deal.stage === 'At Sales Desk') return 'New From Reception';
      if (deal.stage === 'At Vehicle Inspector') return 'Pending at Inspector';
      if (deal.stage === 'Returned to Sales') return 'Returned — Ready to Close';
    }
    if (isInspector) return 'Needs Yard Inspection';
    if (isAccountant) return 'Ready for Costing';
    return deal.stage;
  };

  // =========================================================================
  // FULL-PAGE CLEAN DOCUMENT VIEWER (Opens as its own page when View clicked!)
  // Plain monochrome Download icon (without any color) + exact file as-is
  // =========================================================================
  if (previewDoc) {
    const isImage = isImageDocRef(previewDoc.dataUrl, previewDoc.fileName);
    const viewerHref = resolvedPreviewUrl;
    return (
      <div className="space-y-4">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setPreviewDoc(null)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-[#0F172A] truncate">{previewDoc.title}</h1>
              <p className="text-xs text-[#64748B] truncate">{previewDoc.fileName}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {previewDoc.dataUrl && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    void downloadStoredDocument(previewDoc.dataUrl, previewDoc.fileName)
                  }
                  title="Download file"
                  aria-label="Download file"
                  className="inline-flex items-center justify-center p-2.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#0F172A] cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                </button>
                {viewerHref && (
                  <a
                    href={viewerHref}
                    target="_blank"
                    rel="noreferrer"
                    title="Open in new browser tab"
                    aria-label="Open in new browser tab"
                    className="inline-flex items-center justify-center p-2.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#0F172A]"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}
              </>
            )}
          </div>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden min-h-[78vh] flex items-center justify-center">
          {!previewDoc.dataUrl ? (
            <div className="p-10 max-w-md text-center space-y-2">
              <FileText className="w-10 h-10 text-[#64748B] mx-auto" />
              <p className="text-sm font-bold text-[#0F172A]">{previewDoc.fileName}</p>
              <p className="text-xs text-[#64748B]">Document preview unavailable for this entry.</p>
            </div>
          ) : !viewerHref ? (
            <div className="p-10 text-center text-xs text-[#64748B]">Loading document...</div>
          ) : isImage ? (
            <div className="w-full p-4 flex items-center justify-center bg-white">
              <img
                src={viewerHref}
                alt={previewDoc.fileName}
                className="max-w-full max-h-[82vh] object-contain"
              />
            </div>
          ) : (
            <iframe
              src={viewerHref}
              title={previewDoc.fileName}
              className="w-full h-[82vh] border-0 bg-white"
            />
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // SECRETARY / CUSTOMER CARE VIEW: DIRECT AUTOMATIC INTAKE FORM ONLY
  // Once sent to Sales Desk 1-4 / Boss, the file leaves Secretary immediately
  // and is logged in her Daily & Year Reports automatically.
  // =========================================================================
  if (isSecretary) {
    return (
      <div className="space-y-5 max-w-3xl">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full mb-1.5 ${
                initialMode === 'buy_in'
                  ? 'text-[#92400E] bg-[#FEF3C7]'
                  : 'text-[#15803D] bg-[#DCFCE7]'
              }`}
            >
              {initialMode === 'buy_in' ? (
                <ShieldCheck className="w-3.5 h-3.5" />
              ) : (
                <UserPlus className="w-3.5 h-3.5" />
              )}
              {initialMode === 'buy_in' ? 'Buy-In & Consign Intake' : 'Front Desk Reception'}
            </span>
            <h1 className="text-xl font-bold text-[#0F172A]">
              {initialMode === 'buy_in'
                ? 'Office Buy-In / Consignment Vehicle'
                : 'Arriving Client Deal Intake'}
            </h1>
            <p className="text-sm text-[#64748B] mt-0.5">
              {initialMode === 'buy_in'
                ? 'Register a seller vehicle brought to the office for Direct Buy-In or Consignment.'
                : 'Register an arriving car buyer and send their file to a Sales Desk (1–4).'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="px-4 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-center">
              <p className="text-[11px] font-semibold text-[#15803D]">Sent Today</p>
              <p className="text-lg font-bold text-[#052E16] tabular-nums">{mySentTodayCount}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setIntakeMode(initialMode);
                setHasNewBroker(false);
                setSecretaryFormOpen((prev) => !prev);
              }}
              className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                initialMode === 'buy_in'
                  ? 'bg-[#FEF3C7] border border-[#F59E0B] hover:bg-[#FDE68A] text-[#92400E]'
                  : 'bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16]'
              }`}
            >
              {initialMode === 'buy_in' ? (
                <ShieldCheck className="w-4 h-4" />
              ) : (
                <UserPlus className="w-4 h-4" />
              )}
              {secretaryFormOpen
                ? 'Cancel'
                : initialMode === 'buy_in'
                ? '+ Buy-In / Consign Car'
                : '+ Register Buying Client'}
            </button>
          </div>
        </div>

        {lastSentMessage && (
          <div className="p-4 rounded-2xl bg-[#F0FDF4] border border-[#4ADE80] flex items-center justify-between gap-3 text-xs text-[#052E16]">
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
              <span>{lastSentMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setLastSentMessage(null)}
              className="p-1 rounded-lg hover:bg-[#DCFCE7] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {secretaryFormOpen && (
        <form
          onSubmit={handleCreateClient}
          className={`bg-white border-2 rounded-2xl p-6 space-y-4 ${
            intakeMode === 'buy_in' ? 'border-[#F59E0B]' : 'border-[#E2E8F0]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#F1F5F9]">
            <p className="text-xs font-bold text-[#0F172A]">
              {intakeMode === 'buy_in'
                ? 'Office Buy-In / Consignment Form'
                : 'Arriving Buyer Form'}
            </p>
            <button
              type="button"
              onClick={() => setSecretaryFormOpen(false)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">
                {intakeMode === 'buy_in' ? 'Car Owner / Seller Full Name *' : 'Client Full Name *'}
              </label>
              <input
                required
                type="text"
                value={newClientName}
                onChange={(e) => setNewClientName(e.target.value)}
                placeholder={intakeMode === 'buy_in' ? 'e.g. Abdallah Juma Kondo' : 'e.g. Baraka Mwakibete'}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:border-[#4ADE80] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">
                {intakeMode === 'buy_in' ? 'Car Owner / Seller Phone *' : 'Client Phone Number *'}
              </label>
              <input
                required
                type="text"
                value={newClientPhone}
                onChange={(e) => setNewClientPhone(e.target.value)}
                placeholder="+255 7XX XXX XXX"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:border-[#4ADE80] focus:outline-none"
              />
            </div>
          </div>

          {intakeMode === 'buy_in' ? (
            <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] space-y-3">
              <p className="text-xs font-bold text-[#92400E] flex items-center gap-1.5">
                <Car className="w-4 h-4" />
                Incoming Vehicle Arrangement &amp; Details
              </p>

              {/* Arrangement Toggle: Direct Buy-In vs Consignment (Mali Kauli / Sell & Pay Owner) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setBuyInArrangement('Consignment (Sell & Pay Owner)')}
                  className={`p-2.5 rounded-xl border text-left text-xs cursor-pointer transition-colors ${
                    buyInArrangement === 'Consignment (Sell & Pay Owner)'
                      ? 'bg-white border-[#D97706] ring-1 ring-[#D97706] text-[#92400E] font-bold'
                      : 'bg-white/70 border-[#CBD5E1] text-[#475569]'
                  }`}
                >
                  <p className="font-bold">Consignment</p>
                </button>
                <button
                  type="button"
                  onClick={() => setBuyInArrangement('Direct Buy-In')}
                  className={`p-2.5 rounded-xl border text-left text-xs cursor-pointer transition-colors ${
                    buyInArrangement === 'Direct Buy-In'
                      ? 'bg-white border-[#D97706] ring-1 ring-[#D97706] text-[#92400E] font-bold'
                      : 'bg-white/70 border-[#CBD5E1] text-[#475569]'
                  }`}
                >
                  <p className="font-bold">Direct Office Buy-In</p>
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Make &amp; Model *
                  </label>
                  <input
                    required
                    type="text"
                    value={newBuyInModel}
                    onChange={(e) => setNewBuyInModel(e.target.value)}
                    placeholder="e.g. Toyota IST"
                    className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Year
                  </label>
                  <input
                    type="number"
                    value={newBuyInYear}
                    onChange={(e) => setNewBuyInYear(e.target.value)}
                    placeholder="2016"
                    className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                    Plate Number *
                  </label>
                  <input
                    required
                    type="text"
                    value={newBuyInPlate}
                    onChange={(e) => setNewBuyInPlate(e.target.value)}
                    placeholder="e.g. T 882 EKP"
                    className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs uppercase"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Send Buy-In File To (Sales Desk) *
                </label>
                <select
                  required
                  value={newAssignedStaffId}
                  onChange={(e) => setNewAssignedStaffId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#4ADE80] bg-white text-xs font-bold text-[#052E16]"
                >
                  {salesDesks.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.deskLabel || 'Sales'} — {s.fullName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Client Purpose *
                  </label>
                  <select
                    value={newVisitPurpose}
                    onChange={(e) => {
                      const val = e.target.value as ClientDealFile['visitPurpose'];
                      setNewVisitPurpose(val);
                      if (val === 'Overseas Import Order (30-45 Days)') {
                        setNewBuyerCarMode('import');
                        setNewBuyerVehicleId('');
                      } else if (newBuyerCarMode === 'import') {
                        setNewBuyerCarMode('browse');
                      }
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-xs font-medium bg-white"
                  >
                    <option value="Buy Yard Vehicle">Buy Yard Vehicle</option>
                    <option value="Lipa Polepole Inquiry">Lipa Polepole Inquiry</option>
                    <option value="Overseas Import Order (30-45 Days)">
                      Overseas Import Order (30–45 Days)
                    </option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Send File To (Sales Desk) *
                  </label>
                  <select
                    required
                    value={newAssignedStaffId}
                    onChange={(e) => setNewAssignedStaffId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#4ADE80] bg-[#F0FDF4] text-xs font-bold text-[#052E16]"
                  >
                    {salesDesks.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.deskLabel || 'Sales'} — {s.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Vehicle Choice: Specific Car / Not Decided Yet / Overseas Import */}
              <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
                <label className="block text-xs font-semibold text-[#0F172A]">
                  Vehicle Preference *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setNewBuyerCarMode('specific');
                      if (newVisitPurpose === 'Overseas Import Order (30-45 Days)') {
                        setNewVisitPurpose('Buy Yard Vehicle');
                      }
                    }}
                    className={`p-2.5 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                      newBuyerCarMode === 'specific'
                        ? 'bg-[#DCFCE7] border-[#16A34A] text-[#052E16] font-bold'
                        : 'bg-white border-[#CBD5E1] text-[#334155] hover:bg-white'
                    }`}
                  >
                    <p className="font-bold">Specific Yard Car</p>
                    <p className="text-[11px] font-normal opacity-80 mt-0.5">
                      Client already knows the exact car
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewBuyerCarMode('browse');
                      setNewBuyerVehicleId('');
                      if (newVisitPurpose === 'Overseas Import Order (30-45 Days)') {
                        setNewVisitPurpose('Buy Yard Vehicle');
                      }
                    }}
                    className={`p-2.5 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                      newBuyerCarMode === 'browse'
                        ? 'bg-[#DCFCE7] border-[#16A34A] text-[#052E16] font-bold'
                        : 'bg-white border-[#CBD5E1] text-[#334155] hover:bg-white'
                    }`}
                  >
                    <p className="font-bold">Not Decided Yet</p>
                    <p className="text-[11px] font-normal opacity-80 mt-0.5">
                      Wants to browse yard options with Sales
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewBuyerCarMode('import');
                      setNewBuyerVehicleId('');
                      setNewVisitPurpose('Overseas Import Order (30-45 Days)');
                    }}
                    className={`p-2.5 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                      newBuyerCarMode === 'import'
                        ? 'bg-[#E0F2FE] border-[#0284C7] text-[#0C4A6E] font-bold'
                        : 'bg-white border-[#CBD5E1] text-[#334155] hover:bg-white'
                    }`}
                  >
                    <p className="font-bold">Overseas Import (30–45d)</p>
                    <p className="text-[11px] font-normal opacity-80 mt-0.5">
                      Order car from Japan / UK / Dubai
                    </p>
                  </button>
                </div>

                {newBuyerCarMode === 'specific' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                        Select Yard Vehicle (Optional if not listed)
                      </label>
                      <select
                        value={newBuyerVehicleId}
                        onChange={(e) => setNewBuyerVehicleId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                      >
                        <option value="">-- Choose car in yard stock --</option>
                        {availableVehicles.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.makeModel} ({v.year}) • {v.regNumber} — {formatTzs(v.sellingPriceTzs)}
                          </option>
                        ))}
                      </select>
                    </div>
                    {!newBuyerVehicleId && (
                      <div>
                        <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                          Or Type Requested Car Model
                        </label>
                        <input
                          type="text"
                          value={newBuyerRequestedModel}
                          onChange={(e) => setNewBuyerRequestedModel(e.target.value)}
                          placeholder="e.g. Toyota Harrier 2017 Pearl White"
                          className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                        />
                      </div>
                    )}
                  </div>
                )}

                {newBuyerCarMode === 'import' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                        Import Source Country
                      </label>
                      <select
                        value={newBuyerOrigin}
                        onChange={(e) => setNewBuyerOrigin(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-[#BAE6FD] bg-white text-xs font-semibold text-[#0C4A6E]"
                      >
                        {TOP_TZ_IMPORT_COUNTRIES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                        Requested Car Model to Import (Optional)
                      </label>
                      <input
                        type="text"
                        value={newBuyerRequestedModel}
                        onChange={(e) => setNewBuyerRequestedModel(e.target.value)}
                        placeholder="e.g. Toyota Vanguard 2016 / Subaru Forester"
                        className="w-full px-3 py-2 rounded-xl border border-[#BAE6FD] bg-white text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {offices.length > 1 && (
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">
                Office Yard
              </label>
              <select
                value={newOfficeId}
                onChange={(e) => setNewOfficeId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-xs bg-white"
              >
                {offices.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#334155] cursor-pointer">
              <input
                type="checkbox"
                checked={hasNewBroker}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setHasNewBroker(checked);
                  if (!checked) {
                    setNewBrokerName('');
                    setNewBrokerPhone('');
                  }
                }}
                className="accent-[#16A34A]"
              />
              Brought by Broker? (Optional)
            </label>
            {hasNewBroker && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <input
                  type="text"
                  value={newBrokerName}
                  onChange={(e) => setNewBrokerName(e.target.value)}
                  placeholder="Broker Name"
                  className="px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                />
                <input
                  type="text"
                  value={newBrokerPhone}
                  onChange={(e) => setNewBrokerPhone(e.target.value)}
                  placeholder="Broker Phone (+255...)"
                  className="px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                />
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#334155] mb-1">
              {intakeMode === 'buy_in'
                ? 'Owner / Vehicle Intake Notes'
                : 'Client Request / Reception Notes'}{' '}
              <span className="font-normal text-[#94A3B8]">(Optional)</span>
            </label>
            <textarea
              rows={2}
              value={newReceptionNotes}
              onChange={(e) => setNewReceptionNotes(e.target.value)}
              placeholder={
                intakeMode === 'buy_in'
                  ? 'Optional: seller asking price, vehicle condition, documents brought...'
                  : 'Optional: car model requested, full payment or Lipa Polepole, budget...'
              }
              className="w-full px-3.5 py-2 rounded-xl border border-[#CBD5E1] text-xs"
            />
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold cursor-pointer transition-colors ${
                intakeMode === 'buy_in'
                  ? 'bg-[#F59E0B] hover:bg-[#D97706] text-white'
                  : 'bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16]'
              }`}
            >
              <ArrowRight className="w-4 h-4" />
              {intakeMode === 'buy_in'
                ? 'Send Vehicle Intake File to Sales Desk'
                : 'Send Client File to Desk'}
            </button>
          </div>
        </form>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* =================================================================== */}
      {/* VIEW 1: CLEAN LIST VIEW (Nothing open until clicked!)                */}
      {/* =================================================================== */}
      {!activeDeal ? (
        <>
          {/* Role-Specific Header (Only Boss sees the full end-to-end flow) */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-white border border-[#E2E8F0] rounded-2xl p-5">
            <div>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D] bg-[#DCFCE7] px-2.5 py-1 rounded-full mb-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                {isBoss
                  ? 'Director Full End-to-End Tracker'
                  : isSales
                  ? `${currentUser?.deskLabel || 'Sales Desk'} Live Queue`
                  : isInspector
                  ? 'Vehicle Inspector Active Queue'
                  : isAccountant
                  ? 'Accountant Costing Queue'
                  : 'Active Queue'}
              </span>
              <h1 className="text-xl font-bold text-[#0F172A]">
                {initialMode === 'buy_in'
                  ? isBoss
                    ? 'All Office Buy-In & Consignment Files'
                    : isSales
                    ? `Buy-In Files (${currentUser?.deskLabel || currentUser?.fullName})`
                    : isInspector
                    ? 'Pending Buy-In Inspections'
                    : isAccountant
                    ? 'Buy-In Files Ready for Costing'
                    : 'Buy-In Files'
                  : isBoss
                  ? 'All Client Deals'
                  : isSales
                  ? `Active Files (${currentUser?.deskLabel || currentUser?.fullName})`
                  : isInspector
                  ? 'Pending Vehicle Inspections'
                  : isAccountant
                  ? 'Deals Ready for Costing'
                  : 'Active Files'}
              </h1>
              <p className="text-sm text-[#64748B] mt-0.5">
                {isBoss
                  ? 'Select a file to review details or approve.'
                  : isSales
                  ? 'Select a file to assign an inspector or close the deal.'
                  : isInspector
                  ? 'Select a file to record inspection details.'
                  : isAccountant
                  ? 'Select a deal to review documents and record payouts.'
                  : 'Select a file to open.'}
              </p>
            </div>

            {(isBoss || isSales) && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {initialMode === 'buy_in' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIntakeMode('buy_in');
                      setHasNewBroker(false);
                      if (isSales && currentUser?.id) {
                        setNewAssignedStaffId(currentUser.id);
                      }
                      setShowNewClientModal(true);
                    }}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#FEF3C7] border border-[#F59E0B] hover:bg-[#FDE68A] text-[#92400E] font-bold text-sm transition-colors cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    + Buy-In / Consign Car
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setIntakeMode('buyer');
                      setHasNewBroker(false);
                      if (isSales && currentUser?.id) {
                        setNewAssignedStaffId(currentUser.id);
                      }
                      setShowNewClientModal(true);
                    }}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] font-semibold text-sm transition-colors cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4" />
                    + Register Car Buyer
                  </button>
                )}
              </div>
            )}
          </div>

          {/* BOSS ONLY: Full Pipeline Stage Filter Strip */}
          {isBoss && (() => {
            const visibleBossStages =
              initialMode === 'buy_in'
                ? BOSS_STAGES.filter((st) => st !== 'At Accountant')
                : BOSS_STAGES;
            return (
            <div
              className={`grid grid-cols-2 sm:grid-cols-4 ${
                initialMode === 'buy_in' ? 'lg:grid-cols-7' : 'lg:grid-cols-8'
              } gap-2`}
            >
              <button
                type="button"
                onClick={() => setStageFilter('ALL')}
                className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                  stageFilter === 'ALL'
                    ? 'bg-[#DCFCE7] border-[#4ADE80] text-[#052E16]'
                    : 'bg-white border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC]'
                }`}
              >
                <p className="text-[11px] font-semibold uppercase tracking-wide opacity-80">
                  All Files
                </p>
                <p className="text-lg font-bold mt-0.5">{modeScopedDeals.length}</p>
              </button>
              {visibleBossStages.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStageFilter(st)}
                  className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                    stageFilter === st
                      ? 'bg-[#DCFCE7] border-[#4ADE80] text-[#052E16]'
                      : 'bg-white border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <p className="text-[11px] font-semibold truncate">{STAGE_LABELS[st]}</p>
                  <p className="text-lg font-bold mt-0.5">{bossStageCounts[st]}</p>
                </button>
              ))}
            </div>
            );
          })()}

          {/* SALES ONLY: Private Own-Desk Summary Strip */}
          {isSales && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="bg-white border border-[#E2E8F0] rounded-xl p-3">
                <p className="text-[11px] text-[#64748B] font-semibold">Action Required</p>
                <p className="text-lg font-bold text-[#0F172A] tabular-nums">
                  {mySalesStats.active}
                </p>
              </div>
              <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl p-3">
                <p className="text-[11px] text-[#B45309] font-semibold">Pending at Inspector</p>
                <p className="text-lg font-bold text-[#92400E] tabular-nums">
                  {mySalesStats.pendingInspector}
                </p>
              </div>
              <div className="bg-[#F0FDF4] border border-[#BBF7D0] rounded-xl p-3">
                <p className="text-[11px] text-[#15803D] font-semibold">Won (In My Reports)</p>
                <p className="text-lg font-bold text-[#052E16] tabular-nums">{mySalesStats.won}</p>
              </div>
              <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-3">
                <p className="text-[11px] text-[#991B1B] font-semibold">
                  Failed (In My Reports)
                </p>
                <p className="text-lg font-bold text-[#991B1B] tabular-nums">
                  {mySalesStats.failed}
                </p>
              </div>
            </div>
          )}

          {/* Search Bar */}
          <div className="relative">
            <Search className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                initialMode === 'buy_in'
                  ? 'Search owner, phone, car, plate, or broker...'
                  : 'Search client, phone, car, or broker...'
              }
              className="w-full pl-10 pr-4 py-2.5 bg-white border border-[#E2E8F0] rounded-xl text-sm text-[#0F172A] focus:outline-none focus:border-[#4ADE80]"
            />
          </div>

          {/* Clean Full-Width Clickable File Cards */}
          {visibleDeals.length === 0 ? (
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-10 text-center">
              <FileText className="w-9 h-9 text-[#94A3B8] mx-auto mb-2" />
              <p className="text-sm font-semibold text-[#0F172A]">Your active queue is clear</p>
              <p className="text-xs text-[#64748B] mt-1">
                {isBoss
                  ? initialMode === 'buy_in'
                    ? 'No buy-in files match this filter.'
                    : 'No client files match this filter.'
                  : 'All files you already forwarded or completed are safely recorded inside Daily & Year Reports.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {visibleDeals.map((deal) => {
                const salesPerson = staff.find((s) => s.id === deal.assignedSalesStaffId);
                return (
                  <button
                    key={deal.id}
                    type="button"
                    onClick={() => openDealForAction(deal)}
                    className="w-full text-left p-5 rounded-2xl bg-white border border-[#E2E8F0] hover:border-[#4ADE80] hover:bg-[#FAFFFB] transition-all cursor-pointer flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-bold text-base text-[#0F172A] truncate">
                            {deal.clientName}
                          </p>
                          {deal.dealDirection === 'Office Buy-In' && (
                            <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] border border-[#F59E0B] text-[10px] font-bold text-[#92400E]">
                              {deal.buyInArrangement === 'Consignment (Sell & Pay Owner)'
                                ? 'CONSIGNMENT'
                                : 'OFFICE BUY-IN'}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#64748B] mt-0.5">
                          {deal.clientPhone} • {deal.visitPurpose}
                        </p>
                      </div>
                      <span
                        className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border shrink-0 ${stageBadgeClass(
                          deal.stage
                        )}`}
                      >
                        {roleBadgeLabel(deal)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-semibold text-[#334155]">
                        {deal.assignedDeskLabel}
                        {salesPerson ? ` (${salesPerson.fullName.split(' ')[0]})` : ''}
                      </span>
                      {deal.selectedVehicleLabel && (
                        <span className="px-2.5 py-1 rounded-lg bg-[#DCFCE7] text-[#15803D] font-semibold">
                          {deal.selectedVehicleLabel}
                        </span>
                      )}
                      {deal.isOverseasImport && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E0F2FE] text-[#0369A1] font-semibold">
                          <Globe className="w-3 h-3" />
                          Import {deal.importExpectedDays || '30-45 Days'}
                        </span>
                      )}
                      {deal.brokerName && (
                        <span className="px-2.5 py-1 rounded-lg bg-[#FEF3C7] text-[#B45309] font-semibold">
                          Broker: {deal.brokerName}
                        </span>
                      )}
                      {deal.salesPendingNote &&
                        deal.stage !== 'Completed' &&
                        deal.stage !== 'Deal Failed' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FEF3C7] text-[#B45309] font-semibold">
                            <Clock className="w-3 h-3" />
                            Pending Follow-Up
                          </span>
                        )}
                    </div>

                    <div className="pt-2.5 border-t border-[#F1F5F9] flex items-center justify-between text-xs">
                      <span className="text-[11px] text-[#64748B]">
                        {formatReadableDate(deal.createdAtDate)} • {deal.createdAtTime} EAT
                      </span>
                      <span className="inline-flex items-center gap-1 font-bold text-[#15803D]">
                        Open File
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </>
      ) : (
        /* ================================================================= */
        /* VIEW 2: DEDICATED CLEAN FULL-PAGE CLIENT FILE VIEW                */
        /* ================================================================= */
        <div className="space-y-4 max-w-5xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSelectedDealId(null)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-[#E2E8F0] hover:border-[#4ADE80] hover:bg-[#F0FDF4] text-xs font-bold text-[#0F172A] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 text-[#15803D]" />
              {activeDeal.dealDirection === 'Office Buy-In'
                ? 'Back to Buy-In Files'
                : 'Back to Client Files'}
            </button>
            <span className="text-xs text-[#64748B]">File #{activeDeal.id.slice(-6).toUpperCase()}</span>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
            {/* Top File Summary */}
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 pb-4 border-b border-[#F1F5F9]">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-[#0F172A]">{activeDeal.clientName}</h2>
                    {activeDeal.dealDirection === 'Office Buy-In' && (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#FEF3C7] border border-[#F59E0B] text-xs font-bold text-[#92400E]">
                        {activeDeal.buyInArrangement === 'Consignment (Sell & Pay Owner)'
                          ? 'CONSIGNMENT'
                          : 'OFFICE BUY-IN'}
                      </span>
                    )}
                    <span
                      className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${stageBadgeClass(
                        activeDeal.stage
                      )}`}
                    >
                      {roleBadgeLabel(activeDeal)}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B] mt-1">
                    Phone: <strong className="text-[#0F172A]">{activeDeal.clientPhone}</strong> •
                    Purpose: <strong className="text-[#0F172A]">{activeDeal.visitPurpose}</strong> •
                    Sales: <strong className="text-[#15803D]">{activeDeal.assignedDeskLabel}</strong>
                    {activeDeal.inspectorStaffId && (() => {
                      const inspUser = staff.find((s) => s.id === activeDeal.inspectorStaffId);
                      const lbl = inspUser?.deskLabel || activeDeal.assignedInspectorLabel || 'Inspector';
                      const full = inspUser?.fullName || '';
                      return (
                        <>
                          {' '}
                          • Inspector:{' '}
                          <strong className="text-[#B45309]">
                            {full && lbl !== full ? `${lbl} (${full})` : full || lbl}
                          </strong>
                        </>
                      );
                    })()}
                  </p>
                  {activeDeal.brokerName && (
                    <p className="text-xs text-[#B45309] mt-1 font-medium">
                      Broker: {activeDeal.brokerName}{' '}
                      {activeDeal.brokerPhone ? `(${activeDeal.brokerPhone})` : ''}
                      {(activeDeal.brokerCommissionPct || activeDeal.brokerCommissionTzs) ? (
                        <>
                          {' '}
                          • Commission: {activeDeal.brokerCommissionPct || 0}%
                          {activeDeal.brokerCommissionTzs
                            ? ` (${formatTzs(activeDeal.brokerCommissionTzs)})`
                            : ''}
                        </>
                      ) : activeDeal.dealDirection === 'Office Buy-In' ? null : (
                        ' • Commission to be calculated by Accountant'
                      )}
                    </p>
                  )}
                </div>
                <div className="text-right text-xs text-[#64748B]">
                  <p>File #{activeDeal.id.slice(-6).toUpperCase()}</p>
                  <p className="font-semibold text-[#0F172A]">
                    {formatReadableDate(activeDeal.createdAtDate)} • {activeDeal.createdAtTime}
                  </p>
                </div>
              </div>

              {/* BOSS ONLY: Step Progress Bar (Buy-In skips Accountant directly to Boss) */}
              {isBoss && (() => {
                const progressSteps =
                  activeDeal.dealDirection === 'Office Buy-In'
                    ? BOSS_PROGRESS_STAGES.filter((st) => st !== 'At Accountant')
                    : BOSS_PROGRESS_STAGES;
                return (
                <div
                  className={`grid grid-cols-2 ${
                    progressSteps.length === 5 ? 'sm:grid-cols-5' : 'sm:grid-cols-6'
                  } gap-1.5`}
                >
                  {progressSteps.map((st, idx) => {
                    const currentIdx = progressSteps.indexOf(activeDeal.stage);
                    const done =
                      activeDeal.stage === 'Completed' ||
                      (currentIdx >= 0 && idx < currentIdx);
                    const active = idx === currentIdx && activeDeal.stage !== 'Completed';
                    return (
                      <div
                        key={st}
                        className={`px-2 py-2 rounded-xl border text-center ${
                          activeDeal.stage === 'Deal Failed'
                            ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                            : done
                            ? 'bg-[#DCFCE7] border-[#4ADE80] text-[#15803D]'
                            : active
                            ? 'bg-[#0F172A] border-[#0F172A] text-white'
                            : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#94A3B8]'
                        }`}
                      >
                        <p className="text-[10px] font-bold">Step {idx + 1}</p>
                        <p className="text-[10px] truncate mt-0.5">
                          {STAGE_LABELS[st].replace(/^\d+\.\s*/, '')}
                        </p>
                      </div>
                    );
                  })}
                </div>
                );
              })()}

              {/* Declined / Failed Banner (Boss view) */}
              {activeDeal.stage === 'Deal Failed' && (
                <div className="p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] flex items-start gap-2.5 text-xs text-[#991B1B]">
                  <XCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  <div>
                    <p className="font-bold">
                      {activeDeal.dealDirection === 'Office Buy-In'
                        ? 'Vehicle Declined / Not Accepted'
                        : 'Deal Marked Failed / Lost'}
                    </p>
                    <p className="mt-0.5">
                      Reason:{' '}
                      {activeDeal.dealFailureReason ||
                        (activeDeal.dealDirection === 'Office Buy-In'
                          ? 'Office and owner did not agree on price or terms.'
                          : 'Client did not proceed.')}
                    </p>
                  </div>
                </div>
              )}

              {/* Sales Pending Follow-Up Banner */}
              {activeDeal.salesPendingNote &&
                activeDeal.stage !== 'Completed' &&
                activeDeal.stage !== 'Deal Failed' && (
                  <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-start gap-2 text-xs text-[#92400E]">
                    <Clock className="w-4 h-4 mt-0.5 shrink-0" />
                    <div>
                      <p className="font-bold">
                        {activeDeal.dealDirection === 'Office Buy-In'
                          ? 'Pending Agreement Note'
                          : 'Pending Follow-Up Note'}
                      </p>
                      <p>{activeDeal.salesPendingNote}</p>
                    </div>
                  </div>
                )}

              {/* Reception Notes + Selected Vehicle */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  <p className="text-[11px] font-bold uppercase text-[#64748B] mb-1">
                    {activeDeal.dealDirection === 'Office Buy-In'
                      ? 'Owner / Vehicle Intake Notes'
                      : 'Reception Info From Customer Care'}
                  </p>
                  <p className="text-xs text-[#0F172A]">
                    {activeDeal.receptionNotes || 'No extra intake notes recorded.'}
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  <p className="text-[11px] font-bold uppercase text-[#64748B] mb-1">
                    {activeDeal.dealDirection === 'Office Buy-In'
                      ? 'Incoming Seller Vehicle'
                      : 'Selected Vehicle / Import Order'}
                  </p>
                  {activeDeal.selectedVehicleLabel ? (
                    <div className="space-y-0.5">
                      <p className="text-xs font-bold text-[#0F172A] flex items-center gap-1.5">
                        <Car className="w-3.5 h-3.5 text-[#15803D]" />
                        {activeDeal.selectedVehicleLabel}{' '}
                        {activeDeal.selectedRegNumber ? `(${activeDeal.selectedRegNumber})` : ''}
                      </p>
                      {activeDeal.isOverseasImport && (
                        <p className="text-[11px] text-[#0369A1] font-semibold">
                          Overseas Import ({activeDeal.importOriginCountry || 'Japan'}) — Delivery{' '}
                          {activeDeal.importExpectedDays || '30-45 Days'}
                        </p>
                      )}
                      {activeDealVehicle && !isInspector && (
                        <p className="text-[11px] text-[#64748B]">
                          List Price: {formatTzs(activeDealVehicle.sellingPriceTzs)}
                          {isBoss && ` • Cost: ${formatTzs(activeDealVehicle.buyingPriceTzs)}`}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-[#64748B]">
                      {activeDeal.dealDirection === 'Office Buy-In'
                        ? 'Vehicle details to be verified during yard inspection.'
                        : 'Not selected yet — to be confirmed with client during yard inspection.'}
                    </p>
                  )}
                </div>
              </div>

              {/* Inspector's Fixes / Defects List */}
              {activeDeal.requestedFixes.length > 0 && (
                <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#FDE68A]">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-xs font-bold text-[#B45309] flex items-center gap-1.5">
                      <Wrench className="w-4 h-4" />
                      {activeDeal.dealDirection === 'Office Buy-In'
                        ? 'Vehicle Defects / Needed Repairs'
                        : 'Client-Requested Fixes / Modifications'}{' '}
                      ({activeDeal.requestedFixes.length})
                    </p>
                    {!isInspector &&
                      activeDeal.requestedFixes.some((f) => f.estimatedCostTzs > 0) && (
                        <span className="text-xs font-bold text-[#B45309]">
                          Est. Total:{' '}
                          {formatTzs(
                            activeDeal.requestedFixes.reduce((acc, f) => acc + f.estimatedCostTzs, 0)
                          )}
                        </span>
                      )}
                  </div>
                  <ul className="space-y-1.5">
                    {activeDeal.requestedFixes.map((fix, idx) => (
                      <li
                        key={fix.id}
                        className="flex items-center justify-between text-xs bg-white px-3 py-2 rounded-lg border border-[#FDE68A]"
                      >
                        <span className="text-[#0F172A] font-medium">
                          {idx + 1}. {fix.description}
                        </span>
                        {!isInspector && fix.estimatedCostTzs > 0 && (
                          <span className="font-bold text-[#334155]">
                            {formatTzs(fix.estimatedCostTzs)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                  {activeDeal.inspectorNotes && (
                    <p className="text-xs text-[#92400E] mt-2">
                      <strong>Inspector Notes:</strong> {activeDeal.inspectorNotes}
                    </p>
                  )}
                </div>
              )}

              {/* Verified Payment Receipt / Buy-In Anti-Theft Legal Docs Vault */}
              {activeDeal.agreedPriceTzs && (() => {
                const isBuyIn = activeDeal.dealDirection === 'Office Buy-In';
                const v = activeDeal.buyInVerification;
                const checkCount = v
                  ? [
                      v.originalRegCardVerified,
                      v.traOwnershipChecked,
                      v.policeInterpolClearance,
                      v.chassisEnginePhysicalMatch,
                      v.bankLoanLienFreeChecked,
                      v.localGovtLetterVerified,
                      v.signedAgreementVerified,
                    ].filter(Boolean).length
                  : 0;
                const docSlots = isBuyIn
                  ? ([
                      {
                        title: '1. Original TRA Reg Card',
                        fileName: activeDeal.regCardFileName,
                        dataUrl: activeDeal.regCardFileDataUrl,
                      },
                      {
                        title: '2. Seller NIDA Copy',
                        fileName: activeDeal.nidaFileName,
                        dataUrl: activeDeal.nidaFileDataUrl,
                      },
                      {
                        title: '3. Signed Purchase Contract',
                        fileName: activeDeal.contractFileName,
                        dataUrl: activeDeal.contractFileDataUrl,
                      },
                      {
                        title: '4. Police / TRA / Mtaa Letter',
                        fileName: activeDeal.buyInPoliceFileName,
                        dataUrl: activeDeal.buyInPoliceFileDataUrl,
                      },
                    ] as const)
                  : ([
                      {
                        title: '1. Payment Receipt',
                        fileName: activeDeal.receiptFileName,
                        dataUrl: activeDeal.receiptFileDataUrl,
                      },
                      {
                        title: '2. Client NIDA Copy',
                        fileName: activeDeal.nidaFileName,
                        dataUrl: activeDeal.nidaFileDataUrl,
                      },
                      {
                        title: '3. Signed Contract (Mkataba)',
                        fileName: activeDeal.contractFileName,
                        dataUrl: activeDeal.contractFileDataUrl,
                      },
                      {
                        title: '4. Vehicle Reg Card',
                        fileName: activeDeal.regCardFileName,
                        dataUrl: activeDeal.regCardFileDataUrl,
                      },
                    ] as const);

                return (
                  <div
                    className={`p-4 rounded-xl border space-y-3 ${
                      isBuyIn
                        ? 'bg-[#FFFBEB] border-[#F59E0B]'
                        : 'bg-[#F0FDF4] border-[#BBF7D0]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p
                        className={`text-xs font-bold flex items-center gap-1.5 ${
                          isBuyIn ? 'text-[#92400E]' : 'text-[#15803D]'
                        }`}
                      >
                        {isBuyIn ? (
                          <ShieldCheck className="w-4 h-4" />
                        ) : (
                          <Receipt className="w-4 h-4" />
                        )}
                        {isBuyIn
                          ? 'Office Buy-In Ownership & Vehicle Documents'
                          : 'Payment Receipt, Contract & Documents'}
                      </p>
                      <span className="text-xs font-bold text-[#0F172A]">
                        {isBuyIn
                          ? `Purchase Price: ${formatTzs(activeDeal.agreedPriceTzs)}`
                          : `${formatPaymentPlanLabel(activeDeal.paymentType)} • Agreed: ${formatTzs(activeDeal.agreedPriceTzs)}`}
                      </span>
                    </div>

                    {isBuyIn ? (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                        <div className="bg-white p-2.5 rounded-lg border border-[#FDE68A]">
                          <p className="text-[#64748B]">Seller Payout Method &amp; Account</p>
                          <p className="font-bold text-[#0F172A]">
                            {formatTzs(activeDeal.agreedPriceTzs)} ({activeDeal.paymentMethod})
                          </p>
                          <p className="text-[11px] text-[#475569]">
                            Paid To: {activeDeal.buyInSellerBankDetails || 'Verified'}
                            {activeDeal.paymentReference ? ` • Ref: ${activeDeal.paymentReference}` : ''}
                          </p>
                        </div>
                        <div className="bg-white p-2.5 rounded-lg border border-[#FDE68A]">
                          <p className="text-[#64748B]">Seller NIDA, Address &amp; Witness</p>
                          <p className="font-bold text-[#0F172A]">
                            NIDA: {v?.sellerNida || activeDeal.customerNida || '—'}
                          </p>
                          <p className="text-[11px] text-[#475569]">
                            Witness: {v?.witness1Name || '—'} ({v?.witness1Phone || '—'})
                            {v?.sellerAddress ? ` • ${v.sellerAddress}` : ''}
                          </p>
                        </div>
                        <div className="bg-white p-2.5 rounded-lg border border-[#FDE68A]">
                          <p className="text-[#64748B]">Ownership Verification</p>
                          <p
                            className={`font-bold ${
                              checkCount >= 7 ? 'text-[#15803D]' : 'text-[#B45309]'
                            }`}
                          >
                            {checkCount}/7 Checks Verified
                          </p>
                          <p className="text-[11px] text-[#475569]">
                            Chassis: {activeDeal.buyInChassisNo || '—'} • Police:{' '}
                            {v?.policeClearanceRef || 'Checked'}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                        <div className="bg-white p-2.5 rounded-lg border border-[#DCFCE7]">
                          <p className="text-[#64748B]">Amount Paid / Deposit</p>
                          <p className="font-bold text-[#0F172A]">
                            {formatTzs(activeDeal.depositPaidTzs || 0)} ({activeDeal.paymentMethod})
                          </p>
                          <p className="text-[11px] text-[#64748B]">
                            Ref: {activeDeal.paymentReference}
                          </p>
                        </div>
                        <div className="bg-white p-2.5 rounded-lg border border-[#DCFCE7]">
                          <p className="text-[#64748B]">Client NIDA Number</p>
                          <p className="font-bold text-[#0F172A]">
                            {activeDeal.customerNida || 'Verified'}
                          </p>
                          <p className="text-[11px] text-[#15803D]">
                            {activeDeal.receiptAmountVerified
                              ? '✓ Receipt verified by Sales'
                              : 'Pending verification'}
                          </p>
                        </div>
                        {activeDeal.paymentType === 'Lipa Polepole' ? (
                          <div className="bg-white p-2.5 rounded-lg border border-[#DCFCE7]">
                            <p className="text-[#64748B]">Lipa Polepole Terms</p>
                            <p className="font-bold text-[#15803D]">
                              {formatDurationYearsMonths(activeDeal.repaymentMonths || 12)}
                            </p>
                            <p className="text-[11px] text-[#64748B]">
                              Balance:{' '}
                              {formatTzs(
                                Math.max(
                                  0,
                                  activeDeal.agreedPriceTzs - (activeDeal.depositPaidTzs || 0)
                                )
                              )}
                            </p>
                          </div>
                        ) : (
                          <div className="bg-white p-2.5 rounded-lg border border-[#DCFCE7]">
                            <p className="text-[#64748B]">Payment Status</p>
                            <p className="font-bold text-[#15803D]">
                              Full Payment (Bank / Mobile)
                            </p>
                            <p className="text-[11px] text-[#64748B]">
                              Card ready for owner handover
                            </p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 4 Clickable Attached Documents */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      {docSlots.map((doc) => {
                        const isImg = isImageDocRef(doc.dataUrl, doc.fileName);
                        const isPdf = isPdfDocRef(doc.dataUrl, doc.fileName);
                        return (
                          <div
                            key={doc.title}
                            className={`bg-white p-3 rounded-xl border flex flex-col justify-between gap-2 ${
                              isBuyIn ? 'border-[#FDE68A]' : 'border-[#BBF7D0]'
                            }`}
                          >
                            <div>
                              <div className="flex items-center justify-between gap-1 mb-1.5">
                                <span className="text-[11px] font-bold text-[#0F172A]">
                                  {doc.title}
                                </span>
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${
                                    isPdf
                                      ? 'bg-[#FEE2E2] text-[#991B1B]'
                                      : isImg
                                      ? 'bg-[#DCFCE7] text-[#15803D]'
                                      : 'bg-[#F1F5F9] text-[#475569]'
                                  }`}
                                >
                                  {isPdf ? 'PDF' : isImg ? 'IMG' : 'FILE'}
                                </span>
                              </div>
                              {isImg && doc.dataUrl ? (
                                <VaultImage
                                  src={doc.dataUrl}
                                  alt={doc.title}
                                  className="w-full h-24 object-cover rounded-lg border border-[#E2E8F0] mb-1.5"
                                />
                              ) : (
                                <div className="w-full h-16 rounded-lg bg-[#F8FAFC] border border-dashed border-[#CBD5E1] flex flex-col items-center justify-center mb-1.5 px-2 text-center">
                                  <FileText className="w-5 h-5 text-[#15803D]" />
                                  <span className="text-[10px] text-[#475569] truncate max-w-full mt-0.5">
                                    {doc.fileName || 'Not attached'}
                                  </span>
                                </div>
                              )}
                              <p
                                className="text-[10px] text-[#64748B] truncate"
                                title={doc.fileName || 'Not attached'}
                              >
                                {doc.fileName || 'No file attached'}
                              </p>
                            </div>

                            {doc.fileName && (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewDoc({
                                      title: doc.title,
                                      fileName: doc.fileName || 'Document',
                                      dataUrl: doc.dataUrl,
                                    })
                                  }
                                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-[#0F172A] text-[11px] font-semibold cursor-pointer transition-colors"
                                >
                                  <Eye className="w-3.5 h-3.5 text-[#334155]" />
                                  View
                                </button>
                                {doc.dataUrl && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void downloadStoredDocument(
                                        doc.dataUrl,
                                        doc.fileName || 'document'
                                      )
                                    }
                                    title="Download file"
                                    aria-label={`Download ${doc.fileName}`}
                                    className="inline-flex items-center justify-center p-1.5 rounded-lg bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] text-[#0F172A] cursor-pointer transition-colors"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* Accountant Costing Breakdown (Visible to Boss once submitted) */}
              {activeDeal.accountantVerifiedAt && isBoss && (
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] space-y-2">
                  <p className="text-xs font-bold text-[#0F172A] flex items-center gap-1.5">
                    <DollarSign className="w-4 h-4 text-[#15803D]" />
                    Accountant Financial Costing Sheet
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    <div className="bg-white p-2.5 rounded-lg border border-[#E2E8F0]">
                      <p className="text-[#64748B]">Repairs / Fixes</p>
                      <p className="font-bold text-[#0F172A]">
                        {formatTzs(activeDeal.repairCostTzs || 0)}
                      </p>
                    </div>
                    <div className="bg-white p-2.5 rounded-lg border border-[#E2E8F0]">
                      <p className="text-[#64748B]">Sales Commission</p>
                      <p className="font-bold text-[#0F172A]">
                        {formatTzs(activeDeal.salesCommissionTzs || 0)}
                      </p>
                    </div>
                    <div className="bg-white p-2.5 rounded-lg border border-[#E2E8F0]">
                      <p className="text-[#64748B]">Broker</p>
                      <p className="font-bold text-[#0F172A]">
                        {formatTzs(activeDeal.brokerCommissionTzs || 0)}
                      </p>
                    </div>
                    <div className="bg-white p-2.5 rounded-lg border border-[#E2E8F0]">
                      <p className="text-[#64748B]">Inspector Fee</p>
                      <p className="font-bold text-[#0F172A]">
                        {formatTzs(activeDeal.inspectorFeeTzs || 0)}
                      </p>
                    </div>
                    <div className="bg-white p-2.5 rounded-lg border border-[#E2E8F0]">
                      <p className="text-[#64748B]">Other Deal Costs</p>
                      <p className="font-bold text-[#0F172A]">
                        {formatTzs(activeDeal.otherExpensesTzs || 0)}
                      </p>
                    </div>
                    <div className="bg-[#FFFBEB] p-2.5 rounded-lg border border-[#FDE68A]">
                      <p className="text-[#B45309] font-semibold">Total Used (Deductions)</p>
                      <p className="font-bold text-[#92400E]">
                        {formatTzs(
                          (activeDeal.repairCostTzs || 0) +
                            (activeDeal.salesCommissionTzs || 0) +
                            (activeDeal.brokerCommissionTzs || 0) +
                            (activeDeal.inspectorFeeTzs || 0) +
                            (activeDeal.otherExpensesTzs || 0)
                        )}
                      </p>
                    </div>
                  </div>
                  {/* Full Balance Summary: Received vs Used vs Remaining */}
                  {(() => {
                    const agreed = activeDeal.agreedPriceTzs || 0;
                    const received = activeDeal.depositPaidTzs ?? agreed;
                    const used =
                      (activeDeal.repairCostTzs || 0) +
                      (activeDeal.salesCommissionTzs || 0) +
                      (activeDeal.brokerCommissionTzs || 0) +
                      (activeDeal.inspectorFeeTzs || 0) +
                      (activeDeal.otherExpensesTzs || 0);
                    const remainingFromSale = agreed - used;
                    const remainingFromPaid = received - used;
                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-xs">
                        <div className="bg-white p-2.5 rounded-xl border border-[#CBD5E1]">
                          <p className="text-[11px] text-[#64748B]">
                            {activeDeal.paymentType === 'Lipa Polepole'
                              ? 'Sale Price / Paid Today'
                              : 'Total Sale Amount'}
                          </p>
                          <p className="font-bold text-[#0F172A] tabular-nums">
                            {formatTzs(agreed)}
                          </p>
                          {activeDeal.paymentType === 'Lipa Polepole' && (
                            <p className="text-[10px] text-[#64748B]">
                              Received: {formatTzs(received)}
                            </p>
                          )}
                        </div>
                        <div className="bg-[#FEF2F2] p-2.5 rounded-xl border border-[#FECACA]">
                          <p className="text-[11px] text-[#991B1B] font-semibold">
                            Total Amount Used
                          </p>
                          <p className="font-bold text-[#991B1B] tabular-nums">
                            − {formatTzs(used)}
                          </p>
                        </div>
                        <div className="bg-[#DCFCE7] p-2.5 rounded-xl border border-[#4ADE80]">
                          <p className="text-[11px] text-[#15803D] font-bold">
                            Net Balance Remaining
                          </p>
                          <p className="font-bold text-[#052E16] tabular-nums">
                            {formatTzs(remainingFromSale)}
                          </p>
                          {activeDeal.paymentType === 'Lipa Polepole' && (
                            <p className="text-[10px] text-[#15803D]">
                              Net Left From Paid: {formatTzs(remainingFromPaid)}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                  {activeDeal.accountantExtraExpenses &&
                    activeDeal.accountantExtraExpenses.length > 0 && (
                      <div className="pt-1 space-y-1">
                        <p className="text-[11px] font-bold text-[#334155]">
                          Additional Itemized Deal Expenses:
                        </p>
                        {activeDeal.accountantExtraExpenses.map((ex, i) => (
                          <div
                            key={ex.id}
                            className="flex items-center justify-between text-xs bg-white px-3 py-1.5 rounded-lg border border-[#E2E8F0]"
                          >
                            <span>
                              {i + 1}. {ex.description}
                            </span>
                            <span className="font-bold text-[#0F172A]">
                              {formatTzs(ex.estimatedCostTzs)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  {activeDeal.accountantNotes && (
                    <p className="text-xs text-[#475569]">
                      <strong>Accountant Notes:</strong> {activeDeal.accountantNotes}
                    </p>
                  )}
                </div>
              )}

              {/* =================================================================== */}
              {/* ACTIVE STAGE ROLE ACTION FORM                                       */}
              {/* =================================================================== */}

              {/* SALES VIEW WHEN FILE IS PENDING AT VEHICLE INSPECTOR */}
              {activeDeal.stage === 'At Vehicle Inspector' && isSales && (
                <div className="p-4 rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] flex items-start gap-3 text-xs text-[#92400E]">
                  <Clock className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-sm">Pending — Currently with Vehicle Inspector</p>
                    <p className="mt-1">
                      This file is currently with the <strong>Vehicle Inspector</strong> for inspection.
                    </p>
                  </div>
                </div>
              )}

              {/* STAGE 2 ACTION: SALES DESK -> SEND TO INSPECTOR / KEEP PENDING / MARK FAILED */}
              {activeDeal.stage === 'At Sales Desk' && (isSales || isBoss) && (
                <div
                  className={`p-5 rounded-2xl border-2 space-y-3.5 ${
                    activeDeal.dealDirection === 'Office Buy-In'
                      ? 'bg-[#FFFBEB] border-[#F59E0B]'
                      : 'bg-[#F0FDF4] border-[#4ADE80]'
                  }`}
                >
                  <h3
                    className={`text-sm font-bold flex items-center gap-2 ${
                      activeDeal.dealDirection === 'Office Buy-In'
                        ? 'text-[#92400E]'
                        : 'text-[#052E16]'
                    }`}
                  >
                    <ArrowRight className="w-4 h-4 text-[#15803D]" />
                    {activeDeal.dealDirection === 'Office Buy-In'
                      ? `Send ${activeDeal.selectedVehicleLabel || 'Seller Vehicle'} to Vehicle Inspector`
                      : 'Assign Vehicle Inspector & Send'}
                  </h3>

                  {/* Mandatory Specific Inspector Selector (Commission Protected) */}
                  <div>
                    <label className="block text-xs font-semibold text-[#052E16] mb-1">
                      Assign Vehicle Inspector *
                    </label>
                    <select
                      required
                      value={forwardInspectorId}
                      onChange={(e) => setForwardInspectorId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#16A34A] bg-white text-xs font-bold text-[#0F172A]"
                    >
                      {vehicleInspectors.map((insp) => (
                        <option key={insp.id} value={insp.id}>
                          {insp.deskLabel || 'Inspector'} — {insp.fullName}
                        </option>
                      ))}
                    </select>
                  </div>

                  {activeDeal.dealDirection !== 'Office Buy-In' && (
                    <>
                      {/* Clear 3-Option Mode Selector */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setForwardCarMode('browse');
                            setForwardVehicleId('');
                          }}
                          className={`p-3 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                            forwardCarMode === 'browse'
                              ? 'bg-[#DCFCE7] border-[#16A34A] text-[#052E16] font-bold'
                              : 'bg-white border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <p className="font-bold">Not Decided Yet (Browse Yard)</p>
                          <p className="text-[11px] font-normal opacity-80 mt-0.5">
                            Client will view cars &amp; pick with Inspector
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => setForwardCarMode('specific')}
                          className={`p-3 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                            forwardCarMode === 'specific'
                              ? 'bg-[#DCFCE7] border-[#16A34A] text-[#052E16] font-bold'
                              : 'bg-white border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <p className="font-bold">Specific Car Mentioned</p>
                          <p className="text-[11px] font-normal opacity-80 mt-0.5">
                            Client already asked for a specific yard car
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setForwardCarMode('import');
                            setForwardVehicleId('');
                          }}
                          className={`p-3 rounded-xl border text-left text-xs transition-colors cursor-pointer ${
                            forwardCarMode === 'import'
                              ? 'bg-[#E0F2FE] border-[#0284C7] text-[#0C4A6E] font-bold'
                              : 'bg-white border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <p className="font-bold">Overseas Import (30–45 Days)</p>
                          <p className="text-[11px] font-normal opacity-80 mt-0.5">
                            Order vehicle from Japan / UK / Dubai
                          </p>
                        </button>
                      </div>

                      {forwardCarMode === 'specific' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-semibold text-[#334155] mb-1">
                              Choose Suggested Yard Car
                            </label>
                            <select
                              value={forwardVehicleId}
                              onChange={(e) => {
                                setForwardVehicleId(e.target.value);
                                if (e.target.value) setForwardCustomCar('');
                              }}
                              className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                            >
                              <option value="">-- Choose car from showroom stock --</option>
                              {availableVehicles.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.makeModel} ({v.year}) • {v.regNumber} —{' '}
                                  {formatTzs(v.sellingPriceTzs)}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#334155] mb-1">
                              Or Type Car Model (If Not in Yard List)
                            </label>
                            <input
                              type="text"
                              value={forwardCustomCar}
                              onChange={(e) => {
                                setForwardCustomCar(e.target.value);
                                if (e.target.value.trim()) setForwardVehicleId('');
                              }}
                              placeholder="e.g. Toyota Vanguard (2016) — To be sourced"
                              className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                            />
                          </div>
                        </div>
                      )}

                      {forwardCarMode === 'import' && (
                        <div>
                          <label className="block text-xs font-semibold text-[#334155] mb-1">
                            Import Country (Delivery 30–45 Days)
                          </label>
                          <select
                            value={forwardOrigin}
                            onChange={(e) => setForwardOrigin(e.target.value)}
                            className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                          >
                            {TOP_TZ_IMPORT_COUNTRIES.map((c) => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Sales Notes for Inspector{' '}
                      <span className="font-normal text-[#94A3B8]">(Optional)</span>
                    </label>
                    <textarea
                      rows={2}
                      value={forwardNotes}
                      onChange={(e) => setForwardNotes(e.target.value)}
                      placeholder={
                        activeDeal.dealDirection === 'Office Buy-In'
                          ? 'e.g. Seller asking ~22M, verify physical chassis/engine numbers & check suspension/gearbox before offer...'
                          : "e.g. Client hasn't picked a model yet — budget around 18M–25M, show fuel-saving cars..."
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const isBuyIn = activeDeal.dealDirection === 'Office Buy-In';
                        forwardDealToInspector({
                          dealId: activeDeal.id,
                          assignedInspectorStaffId:
                            forwardInspectorId || vehicleInspectors[0]?.id || '',
                          salesNotes:
                            forwardNotes.trim() ||
                            (isBuyIn
                              ? 'Verify physical chassis/engine numbers against Blue Card, inspect body/engine condition & record needed repairs.'
                              : forwardCarMode === 'browse'
                              ? 'Client will browse yard vehicles with Vehicle Inspector to choose a car.'
                              : ''),
                          suggestedVehicleId:
                            !isBuyIn && forwardCarMode === 'specific'
                              ? forwardVehicleId || undefined
                              : undefined,
                          customVehicleLabel:
                            !isBuyIn && forwardCarMode === 'specific' && !forwardVehicleId
                              ? forwardCustomCar.trim() || undefined
                              : undefined,
                          isOverseasImport: !isBuyIn && forwardCarMode === 'import',
                          importOriginCountry:
                            !isBuyIn && forwardCarMode === 'import' ? forwardOrigin : undefined,
                        });
                        setSelectedDealId(null);
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] font-bold text-xs transition-colors cursor-pointer"
                    >
                      <ArrowRight className="w-4 h-4" />
                      {activeDeal.dealDirection === 'Office Buy-In'
                        ? 'Send Car to Vehicle Inspector'
                        : 'Send to Vehicle Inspector'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowFailForm((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#FECACA] hover:bg-[#FEF2F2] text-[#991B1B] text-xs font-semibold cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Mark Deal Failed
                    </button>
                  </div>

                  {showFailForm && (
                    <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] space-y-2">
                      <p className="text-xs font-bold text-[#991B1B]">
                        Mark Deal as Failed / Lost
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={failReasonInput}
                          onChange={(e) => setFailReasonInput(e.target.value)}
                          placeholder="Reason (e.g. Budget too low, preferred another car, declined terms...)"
                          className="flex-1 px-3 py-2 rounded-lg border border-[#FCA5A5] bg-white text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            markDealFailed({
                              dealId: activeDeal.id,
                              reason: failReasonInput,
                            });
                            setShowFailForm(false);
                            setFailReasonInput('');
                            setSelectedDealId(null);
                          }}
                          className="px-3.5 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-bold cursor-pointer shrink-0"
                        >
                          Confirm Deal Failed
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* STAGE 3 ACTION: VEHICLE INSPECTOR -> SELECT CAR + CLIENT FIXES / BUY-IN CHECK -> RETURN TO SALES */}
              {activeDeal.stage === 'At Vehicle Inspector' && (isInspector || isBoss) && (() => {
                const isBuyIn = activeDeal.dealDirection === 'Office Buy-In';
                return (
                  <div className="p-4 rounded-2xl bg-[#FFFBEB] border-2 border-[#F59E0B] space-y-3">
                    <h3 className="text-sm font-bold text-[#92400E] flex items-center gap-2">
                      <Wrench className="w-4 h-4" />
                      {isBuyIn
                        ? 'Vehicle Inspector: Physical & Mechanical Check'
                        : 'Vehicle Inspector: Select Car & Log Client Requested Fixes'}
                    </h3>

                    {isBuyIn ? (
                      <div className="bg-white p-3.5 rounded-xl border border-[#F59E0B] space-y-3">
                        <p className="text-xs font-bold text-[#92400E]">
                          Physical Chassis, Engine &amp; Body Inspection
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              Vehicle Make &amp; Model *
                            </label>
                            <input
                              type="text"
                              value={inspBuyModel}
                              onChange={(e) => setInspBuyModel(e.target.value)}
                              placeholder="e.g. Toyota IST"
                              className="w-full px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              Year
                            </label>
                            <input
                              type="number"
                              value={inspBuyYear}
                              onChange={(e) => setInspBuyYear(e.target.value)}
                              className="w-full px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              Registration Plate *
                            </label>
                            <input
                              type="text"
                              value={inspBuyPlate}
                              onChange={(e) => setInspBuyPlate(e.target.value)}
                              placeholder="T 882 EKP"
                              className="w-full px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-xs uppercase"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#991B1B] mb-1">
                              Physical Chassis No. (VIN) *
                            </label>
                            <input
                              type="text"
                              value={inspBuyChassis}
                              onChange={(e) => setInspBuyChassis(e.target.value)}
                              placeholder="e.g. NCP60-0148921"
                              className="w-full px-3 py-1.5 rounded-lg border border-[#F59E0B] text-xs uppercase font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#991B1B] mb-1">
                              Physical Engine No. *
                            </label>
                            <input
                              type="text"
                              value={inspBuyEngine}
                              onChange={(e) => setInspBuyEngine(e.target.value)}
                              placeholder="e.g. 2NZ-3819204"
                              className="w-full px-3 py-1.5 rounded-lg border border-[#F59E0B] text-xs uppercase font-mono"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                                Color
                              </label>
                              <input
                                type="text"
                                value={inspBuyColor}
                                onChange={(e) => setInspBuyColor(e.target.value)}
                                placeholder="Silver"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                                Odometer (km)
                              </label>
                              <input
                                type="number"
                                value={inspBuyMileage}
                                onChange={(e) => setInspBuyMileage(e.target.value)}
                                placeholder="85000"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs"
                              />
                            </div>
                          </div>
                        </div>

                        <label className="flex items-start gap-2 p-2.5 rounded-lg bg-[#F0FDF4] border border-[#86EFAC] text-xs font-semibold text-[#052E16] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={inspBuyChassisClean}
                            onChange={(e) => setInspBuyChassisClean(e.target.checked)}
                            className="mt-0.5 accent-[#16A34A]"
                          />
                          <span>
                            I have physically inspected the firewall/frame Chassis VIN &amp; Engine
                            block: numbers are original, clear, and show NO grinding, welding, or
                            tampering marks.
                          </span>
                        </label>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-3">
                          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#0F172A] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={inspIsImport}
                              onChange={(e) => setInspIsImport(e.target.checked)}
                              className="accent-[#16A34A]"
                            />
                            Client is ordering from overseas (30–45 Days Import)
                          </label>
                        </div>

                        {!inspIsImport ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs font-semibold text-[#334155] mb-1">
                                Vehicle Selected by Client (From Stock List) *
                              </label>
                              <select
                                value={inspVehicleId}
                                onChange={(e) => {
                                  setInspVehicleId(e.target.value);
                                  if (e.target.value) setInspCustomCar('');
                                }}
                                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                              >
                                <option value="">-- Choose exact vehicle from showroom stock --</option>
                                {availableVehicles.map((v) => (
                                  <option key={v.id} value={v.id}>
                                    {v.makeModel} ({v.year}) • {v.regNumber} • {v.color}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-[#334155] mb-1">
                                Or Type Custom / Sourced Car (Not in List) *
                              </label>
                              <input
                                type="text"
                                value={inspCustomCar}
                                onChange={(e) => {
                                  setInspCustomCar(e.target.value);
                                  if (e.target.value.trim()) setInspVehicleId('');
                                }}
                                placeholder="e.g. Toyota Vanguard (2016) — Client order / sourced"
                                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs font-semibold text-[#334155] mb-1">
                                Requested Import Vehicle Model &amp; Year *
                              </label>
                              <input
                                type="text"
                                value={inspImportModel}
                                onChange={(e) => setInspImportModel(e.target.value)}
                                placeholder="e.g. Toyota Harrier Hybrid (2018)"
                                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-[#334155] mb-1">
                                Import Origin (30–45 Days Delivery)
                              </label>
                              <select
                                value={inspImportOrigin}
                                onChange={(e) => setInspImportOrigin(e.target.value)}
                                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
                              >
                                {TOP_TZ_IMPORT_COUNTRIES.map((c) => (
                                  <option key={c.value} value={c.value}>
                                    {c.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        )}
                      </>
                    )}

                    {/* Add Fixes List (Descriptions only — Accountant enters costs later) */}
                    <div className="bg-white p-3 rounded-xl border border-[#FDE68A] space-y-2.5">
                      <p className="text-xs font-bold text-[#0F172A]">
                        {isBuyIn
                          ? 'Needed Repairs / Defects'
                          : 'Client-Requested Fixes / Modifications'}
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={fixDesc}
                          onChange={(e) => setFixDesc(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addFixRow();
                            }
                          }}
                          placeholder="e.g. Replace 2 front tires, fix side mirror, polish headlights, Android radio..."
                          className="flex-1 px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                        />
                        <button
                          type="button"
                          onClick={addFixRow}
                          className="inline-flex items-center justify-center gap-1 px-4 py-2 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-[#1E293B] cursor-pointer shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Fix
                        </button>
                      </div>
                      {inspFixes.length > 0 && (
                        <div className="space-y-1.5">
                          {inspFixes.map((f, idx) => (
                            <div
                              key={f.id}
                              className="flex items-center justify-between text-xs bg-[#F8FAFC] px-3 py-2 rounded-lg border border-[#E2E8F0]"
                            >
                              <span className="font-medium text-[#0F172A]">
                                {idx + 1}. {f.description}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setInspFixes((prev) => prev.filter((item) => item.id !== f.id))
                                }
                                className="text-[#DC2626] hover:text-[#991B1B] cursor-pointer"
                                aria-label="Remove fix item"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#334155] mb-1">
                        Inspector Technical Remarks
                      </label>
                      <textarea
                        rows={2}
                        value={inspNotes}
                        onChange={(e) => setInspNotes(e.target.value)}
                        placeholder="Engine, gearbox, chassis & test drive condition..."
                        className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={
                        isBuyIn
                          ? !inspBuyModel.trim() || !inspBuyPlate.trim() || !inspBuyChassis.trim()
                          : !inspIsImport
                          ? !inspVehicleId && !inspCustomCar.trim()
                          : !inspImportModel.trim()
                      }
                      onClick={() => {
                        const finalFixes: DealFixItem[] = fixDesc.trim()
                          ? [
                              ...inspFixes,
                              {
                                id: createId('fix'),
                                description: fixDesc.trim(),
                                estimatedCostTzs: 0,
                              },
                            ]
                          : inspFixes;
                        inspectorReturnDealToSales({
                          dealId: activeDeal.id,
                          selectedVehicleId: !isBuyIn && !inspIsImport ? inspVehicleId : undefined,
                          customImportVehicleLabel: !isBuyIn
                            ? inspIsImport
                              ? inspImportModel
                              : !inspVehicleId
                              ? inspCustomCar.trim() || undefined
                              : undefined
                            : undefined,
                          isOverseasImport: !isBuyIn && inspIsImport,
                          importOriginCountry:
                            !isBuyIn && inspIsImport ? inspImportOrigin : undefined,
                          importExpectedDays:
                            !isBuyIn && inspIsImport ? '30-45 Days' : undefined,
                          requestedFixes: finalFixes,
                          inspectorNotes: inspNotes,
                          buyInMakeModel: isBuyIn ? inspBuyModel : undefined,
                          buyInYear: isBuyIn ? Number(inspBuyYear) || 2016 : undefined,
                          buyInRegNumber: isBuyIn ? inspBuyPlate : undefined,
                          buyInChassisNo: isBuyIn ? inspBuyChassis : undefined,
                          buyInEngineNumber: isBuyIn ? inspBuyEngine : undefined,
                          buyInColor: isBuyIn ? inspBuyColor : undefined,
                          buyInMileageKm: isBuyIn ? Number(inspBuyMileage) || 0 : undefined,
                          buyInChassisTamperFree: isBuyIn ? inspBuyChassisClean : undefined,
                        });
                        setFixDesc('');
                        setSelectedDealId(null);
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-50 text-[#052E16] font-bold text-xs transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Send Back to {activeDeal.assignedDeskLabel}
                    </button>
                  </div>
                );
              })()}

              {/* STAGE 4 ACTION: SALES DESK -> COMPLETE / KEEP PENDING / DECLINE OR FAIL */}
              {activeDeal.stage === 'Returned to Sales' && (isSales || isBoss) && (
                <div className="p-4 rounded-2xl bg-[#F0FDF4] border-2 border-[#4ADE80] space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#052E16] flex items-center gap-2">
                      <FileCheck2 className="w-4 h-4 text-[#15803D]" />
                      {activeDeal.dealDirection === 'Office Buy-In'
                        ? 'Complete Buy-In / Consignment'
                        : 'Close Deal'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowFailForm((prev) => !prev)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-[#FECACA] hover:bg-[#FEF2F2] text-[#991B1B] text-xs font-semibold cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      {activeDeal.dealDirection === 'Office Buy-In'
                        ? 'Vehicle Declined'
                        : 'Deal Failed'}
                    </button>
                  </div>

                  {/* Option A: Deal Failed / Vehicle Declined Box */}
                  {showFailForm && (
                    <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] space-y-2">
                      <p className="text-xs font-bold text-[#991B1B] flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4" />
                        {activeDeal.dealDirection === 'Office Buy-In'
                          ? 'Record Vehicle Declined / Price Not Agreed'
                          : 'Record Deal Failed / Lost'}
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={failReasonInput}
                          onChange={(e) => setFailReasonInput(e.target.value)}
                          placeholder={
                            activeDeal.dealDirection === 'Office Buy-In'
                              ? 'Why was the vehicle not accepted? (e.g. Price not agreed, mechanical issue, missing docs...)'
                              : 'Why did the deal fail? (e.g. Price disagreement, deposit unavailable...)'
                          }
                          className="flex-1 px-3 py-2 rounded-lg border border-[#FCA5A5] bg-white text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            markDealFailed({
                              dealId: activeDeal.id,
                              reason: failReasonInput,
                            });
                            setShowFailForm(false);
                            setFailReasonInput('');
                            setSelectedDealId(null);
                          }}
                          className="px-3.5 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-bold cursor-pointer shrink-0"
                        >
                          {activeDeal.dealDirection === 'Office Buy-In'
                            ? 'Confirm Declined'
                            : 'Confirm Deal Failed'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Option B: Keep Pending Note */}
                  <div className="p-3 rounded-xl bg-white border border-[#E2E8F0] space-y-2">
                    <p className="text-[11px] font-bold text-[#475569] flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[#D97706]" />
                      {activeDeal.dealDirection === 'Office Buy-In'
                        ? 'Price / Terms Not Agreed Yet'
                        : 'Client Still Deciding?'}
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={pendingNoteInput}
                        onChange={(e) => setPendingNoteInput(e.target.value)}
                        placeholder={
                          activeDeal.dealDirection === 'Office Buy-In'
                            ? 'e.g. Seller reviewing our offer, or returning tomorrow with original blue card...'
                            : 'e.g. Client returning tomorrow 10:00 with deposit...'
                        }
                        className="flex-1 px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!pendingNoteInput.trim()) return;
                          updateDealSalesPendingNote({
                            dealId: activeDeal.id,
                            note: pendingNoteInput,
                          });
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#FEF3C7] border border-[#FDE68A] hover:bg-[#FDE68A] text-[#92400E] text-xs font-bold cursor-pointer shrink-0"
                      >
                        Keep Pending
                      </button>
                    </div>
                  </div>

                  {activeDeal.dealDirection === 'Office Buy-In' ? (
                    <div className="space-y-3.5">
                      {/* Inspector Physical Verification Readout */}
                      <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#F59E0B] text-xs space-y-1">
                        <p className="font-bold text-[#92400E]">
                          Inspector Physical Verification: {activeDeal.selectedVehicleLabel}{' '}
                          ({activeDeal.selectedRegNumber})
                        </p>
                        <p className="text-[#475569]">
                          Chassis VIN: <strong className="font-mono">{activeDeal.buyInChassisNo || '—'}</strong> • Engine:{' '}
                          <strong className="font-mono">{activeDeal.buyInEngineNumber || '—'}</strong> •{' '}
                          <strong className={activeDeal.buyInChassisTamperFree ? 'text-[#15803D]' : 'text-[#991B1B]'}>
                            {activeDeal.buyInChassisTamperFree
                              ? 'Chassis/Engine Verified'
                              : 'WARNING: Check Chassis Integrity'}
                          </strong>
                        </p>
                      </div>

                      {/* Arrangement Switch: Consignment (Pay Owner After Sale) vs Direct Buy-In */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setBuyInArrangement('Consignment (Sell & Pay Owner)')}
                          className={`p-2.5 rounded-xl border text-left text-xs cursor-pointer ${
                            buyInArrangement === 'Consignment (Sell & Pay Owner)'
                              ? 'bg-[#FFFBEB] border-[#D97706] ring-1 ring-[#D97706] text-[#92400E] font-bold'
                              : 'bg-white border-[#CBD5E1] text-[#475569]'
                          }`}
                        >
                          <p className="font-bold">Consignment</p>
                        </button>
                        <button
                          type="button"
                          onClick={() => setBuyInArrangement('Direct Buy-In')}
                          className={`p-2.5 rounded-xl border text-left text-xs cursor-pointer ${
                            buyInArrangement === 'Direct Buy-In'
                              ? 'bg-[#FFFBEB] border-[#D97706] ring-1 ring-[#D97706] text-[#92400E] font-bold'
                              : 'bg-white border-[#CBD5E1] text-[#475569]'
                          }`}
                        >
                          <p className="font-bold">Direct Office Buy-In</p>
                        </button>
                      </div>

                      {/* Purchase / Owner Payout Price & Seller Cashless Payout Account */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-[#334155] mb-1">
                            {buyInArrangement === 'Consignment (Sell & Pay Owner)'
                              ? 'Owner Agreed Payout After Sale (TZS) *'
                              : 'Agreed Purchase Price (TZS) *'}
                          </label>
                          <input
                            type="number"
                            value={agreedPrice}
                            onChange={(e) => setAgreedPrice(e.target.value)}
                            placeholder="e.g. 21000000"
                            className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#334155] mb-1">
                            Office Payout Method *
                          </label>
                          <select
                            value={paymentMethod === 'Cash' ? 'Bank Transfer' : paymentMethod}
                            onChange={(e) =>
                              setPaymentMethod(e.target.value as 'Bank Transfer' | 'Mobile Money')
                            }
                            className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                          >
                            <option value="Bank Transfer">Bank Transfer (CRDB/NMB)</option>
                            <option value="Mobile Money">Mobile Money (M-Pesa/Mixx)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#334155] mb-1">
                            Seller Bank Account / Mobile No *
                          </label>
                          <input
                            type="text"
                            value={buySellerBankDetails}
                            onChange={(e) => setBuySellerBankDetails(e.target.value)}
                            placeholder="e.g. CRDB 0152... (Owner Name)"
                            className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                          />
                        </div>
                      </div>

                      {/* Seller Identity, Residence & Witnesses (Anti-Theft Traceability) */}
                      <div className="bg-white p-3.5 rounded-xl border border-[#CBD5E1] space-y-3">
                        <p className="text-xs font-bold text-[#0F172A] flex items-center gap-1.5">
                          <ShieldCheck className="w-4 h-4 text-[#15803D]" />
                          Owner Legal Identity &amp; Witness Details
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              Seller NIDA Number (20 Digits) *
                            </label>
                            <NidaInput
                              value={customerNida}
                              onChange={setCustomerNida}
                              placeholder="19880512-11223-00001-21"
                              required
                              label="Seller NIDA Number"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              Seller TRA TIN (9 Digits, Optional)
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={11}
                              value={buySellerTin}
                              onChange={(e) => setBuySellerTin(formatTinInput(e.target.value))}
                              placeholder="123-456-789"
                              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              Seller Physical Home / Ward Address *
                            </label>
                            <input
                              type="text"
                              value={buySellerAddress}
                              onChange={(e) => setBuySellerAddress(e.target.value)}
                              placeholder="e.g. Kijitonyama Mtaa wa Ali Maua"
                              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              Witness 1 Full Name *
                            </label>
                            <input
                              type="text"
                              value={buyWitness1Name}
                              onChange={(e) => setBuyWitness1Name(e.target.value)}
                              placeholder="Family member / Local Leader"
                              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              Witness 1 Phone *
                            </label>
                            <input
                              type="text"
                              value={buyWitness1Phone}
                              onChange={(e) => setBuyWitness1Phone(e.target.value)}
                              placeholder="+255 7XX XXX XXX"
                              className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              Witness 1 NIDA (20 Digits, Optional)
                            </label>
                            <NidaInput
                              value={buyWitness1Nida}
                              onChange={setBuyWitness1Nida}
                              placeholder="19900101-12345-00001-23"
                              label="Witness 1 NIDA"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                              Witness 2 Name (Optional)
                            </label>
                            <input
                              type="text"
                              value={buyWitness2Name}
                              onChange={(e) => setBuyWitness2Name(e.target.value)}
                              placeholder="Second witness"
                              className="w-full px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                              Witness 2 Phone
                            </label>
                            <input
                              type="text"
                              value={buyWitness2Phone}
                              onChange={(e) => setBuyWitness2Phone(e.target.value)}
                              placeholder="+255..."
                              className="w-full px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#991B1B] mb-1">
                              Police / Interpol Clearance Ref No *
                            </label>
                            <input
                              type="text"
                              value={buyPoliceRef}
                              onChange={(e) => setBuyPoliceRef(e.target.value)}
                              placeholder="e.g. TZ-POL-CLR-2026-882"
                              className="w-full px-3 py-1.5 rounded-lg border border-[#F59E0B] text-xs"
                            />
                          </div>
                        </div>

                        {/* Broker / Dalali Info */}
                        <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
                          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#334155] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={hasCloseBroker}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setHasCloseBroker(checked);
                                if (!checked) {
                                  setCloseBrokerName('');
                                  setCloseBrokerPhone('');
                                }
                              }}
                              className="accent-[#16A34A]"
                            />
                            Brought by Broker? (Optional)
                          </label>
                          {hasCloseBroker && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="text"
                                value={closeBrokerName}
                                onChange={(e) => setCloseBrokerName(e.target.value)}
                                placeholder="Broker Full Name"
                                className="px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                              />
                              <input
                                type="text"
                                value={closeBrokerPhone}
                                onChange={(e) => setCloseBrokerPhone(e.target.value)}
                                placeholder="Broker Phone (+255...)"
                                className="px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                              />
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 7 Mandatory Anti-Theft Verification Checkboxes */}
                      <div className="bg-white p-3.5 rounded-xl border border-[#F59E0B] space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-bold text-[#92400E]">
                            7-Point Vehicle &amp; Ownership Verification Checklist
                          </p>
                          {(() => {
                            const passed = [
                              buyCheckRegCard,
                              buyCheckTra,
                              buyCheckPolice,
                              buyCheckChassis,
                              buyCheckBankFree,
                              buyCheckMtaa,
                              buyCheckContract,
                            ].filter(Boolean).length;
                            return (
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                  passed === 7
                                    ? 'bg-[#DCFCE7] text-[#15803D]'
                                    : 'bg-[#FEF3C7] text-[#92400E]'
                                }`}
                              >
                                {passed}/7 Verified
                              </span>
                            );
                          })()}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-[#0F172A]">
                          {(
                            [
                              [
                                buyCheckRegCard,
                                setBuyCheckRegCard,
                                '1. Original Blue Reg Card Verified Physically',
                              ],
                              [
                                buyCheckTra,
                                setBuyCheckTra,
                                '2. TRA Registered Owner Matches Seller NIDA',
                              ],
                              [
                                buyCheckPolice,
                                setBuyCheckPolice,
                                '3. Police / Interpol Clearance Confirmed',
                              ],
                              [
                                buyCheckChassis,
                                setBuyCheckChassis,
                                '4. Physical Chassis & Engine Match Card',
                              ],
                              [
                                buyCheckBankFree,
                                setBuyCheckBankFree,
                                '5. Zero Bank Loan / Microfinance Lien / Caveat',
                              ],
                              [
                                buyCheckMtaa,
                                setBuyCheckMtaa,
                                '6. Local Govt Intro Letter Verified',
                              ],
                              [
                                buyCheckContract,
                                setBuyCheckContract,
                                '7. Signed Purchase Agreement & Seller Thumbprint',
                              ],
                            ] as const
                          ).map(([checked, setter, label]) => (
                            <label key={label} className="inline-flex items-start gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => setter(e.target.checked)}
                                className="mt-0.5 accent-[#16A34A]"
                              />
                              <span>{label}</span>
                            </label>
                          ))}
                        </div>
                      </div>

                      {/* 4 Mandatory Auto-Compressed Anti-Theft Document Uploads */}
                      <div className="bg-white p-3.5 rounded-xl border border-[#CBD5E1] space-y-3">
                        <p className="text-xs font-bold text-[#0F172A] flex items-center gap-1.5">
                          <Upload className="w-4 h-4 text-[#15803D]" />
                          Mandatory Vehicle &amp; Ownership Documents
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              1. Original TRA Registration Card Copy (Photo / PDF) *
                            </label>
                            <input
                              type="file"
                              accept="image/*,.pdf"
                              onChange={(e) =>
                                void readDocumentFile(
                                  'regCard',
                                  e.target.files?.[0],
                                  setRegCardFileName,
                                  setRegCardFileDataUrl
                                )
                              }
                              className="w-full text-xs text-[#334155] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#DCFCE7] file:text-[#15803D] file:font-semibold"
                            />
                            {regCardFileName && (
                              <p className="text-[11px] text-[#15803D] mt-1">
                                ✓ {regCardFileName}
                                {docSizeBadges.regCard && (
                                  <span className="ml-1.5 text-[10px] text-[#475569]">
                                    ({docSizeBadges.regCard})
                                  </span>
                                )}
                              </p>
                            )}
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              2. Seller NIDA ID Copy (Photo / PDF) *
                            </label>
                            <input
                              type="file"
                              accept="image/*,.pdf"
                              onChange={(e) =>
                                void readDocumentFile(
                                  'nida',
                                  e.target.files?.[0],
                                  setNidaFileName,
                                  setNidaFileDataUrl
                                )
                              }
                              className="w-full text-xs text-[#334155] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#F1F5F9] file:text-[#334155] file:font-semibold"
                            />
                            {nidaFileName && (
                              <p className="text-[11px] text-[#15803D] mt-1">
                                ✓ {nidaFileName}
                                {docSizeBadges.nida && (
                                  <span className="ml-1.5 text-[10px] text-[#475569]">
                                    ({docSizeBadges.nida})
                                  </span>
                                )}
                              </p>
                            )}
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              3. Signed Purchase Contract (Photo / PDF) *
                            </label>
                            <input
                              type="file"
                              accept="image/*,.pdf"
                              onChange={(e) =>
                                void readDocumentFile(
                                  'contract',
                                  e.target.files?.[0],
                                  setContractFileName,
                                  setContractFileDataUrl
                                )
                              }
                              className="w-full text-xs text-[#334155] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#F1F5F9] file:text-[#334155] file:font-semibold"
                            />
                            {contractFileName && (
                              <p className="text-[11px] text-[#15803D] mt-1">
                                ✓ {contractFileName}
                                {docSizeBadges.contract && (
                                  <span className="ml-1.5 text-[10px] text-[#475569]">
                                    ({docSizeBadges.contract})
                                  </span>
                                )}
                              </p>
                            )}
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                              4. Police Clearance / Local Govt Letter (Photo / PDF) *
                            </label>
                            <input
                              type="file"
                              accept="image/*,.pdf"
                              onChange={(e) =>
                                void readDocumentFile(
                                  'police',
                                  e.target.files?.[0],
                                  setBuyPoliceFileName,
                                  setBuyPoliceFileDataUrl
                                )
                              }
                              className="w-full text-xs text-[#334155] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#FEF3C7] file:text-[#92400E] file:font-semibold"
                            />
                            {buyPoliceFileName && (
                              <p className="text-[11px] text-[#15803D] mt-1">
                                ✓ {buyPoliceFileName}
                                {docSizeBadges.police && (
                                  <span className="ml-1.5 text-[10px] text-[#475569]">
                                    ({docSizeBadges.police})
                                  </span>
                                )}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={
                          compressingDocs > 0 ||
                          !Number(agreedPrice) ||
                          !buySellerBankDetails.trim() ||
                          !customerNida.trim() ||
                          !buySellerAddress.trim() ||
                          !buyWitness1Name.trim() ||
                          !buyWitness1Phone.trim() ||
                          !regCardFileName ||
                          !nidaFileName ||
                          !contractFileName ||
                          !buyPoliceFileName
                        }
                        onClick={() => {
                          const sellerNidaCheck = validateTanzanianNida(customerNida, 'Seller NIDA Number', true);
                          if (!sellerNidaCheck.ok) {
                            notify({ title: 'Invalid Seller NIDA', message: sellerNidaCheck.reason || 'Seller NIDA must be exactly 20 digits.', tone: 'danger' });
                            return;
                          }
                          const witnessNidaCheck = validateTanzanianNida(buyWitness1Nida, 'Witness 1 NIDA', false);
                          if (!witnessNidaCheck.ok) {
                            notify({ title: 'Invalid Witness 1 NIDA', message: witnessNidaCheck.reason || 'Witness 1 NIDA must be 20 digits if provided.', tone: 'danger' });
                            return;
                          }
                          const tinCheck = validateTanzanianTin(buySellerTin, 'Seller TRA TIN', false);
                          if (!tinCheck.ok) {
                            notify({ title: 'Invalid Seller TIN', message: tinCheck.reason || 'Seller TIN must be 9 digits.', tone: 'danger' });
                            return;
                          }
                          salesCloseBuyInToBoss({
                            dealId: activeDeal.id,
                            buyInArrangement,
                            agreedPurchasePriceTzs: Number(agreedPrice),
                            paymentMethod:
                              paymentMethod === 'Cash' ? 'Bank Transfer' : paymentMethod,
                            sellerBankDetails: buySellerBankDetails,
                            verification: {
                              sellerFullName: activeDeal.clientName,
                              sellerPhone: activeDeal.clientPhone,
                              sellerNida: sellerNidaCheck.formatted,
                              sellerTin: tinCheck.formatted || undefined,
                              sellerAddress: buySellerAddress.trim(),
                              witness1Name: buyWitness1Name.trim(),
                              witness1Phone: buyWitness1Phone.trim(),
                              witness1Nida: witnessNidaCheck.formatted || undefined,
                              witness2Name: buyWitness2Name.trim() || undefined,
                              witness2Phone: buyWitness2Phone.trim() || undefined,
                              originalRegCardVerified: buyCheckRegCard,
                              traOwnershipChecked: buyCheckTra,
                              policeInterpolClearance: buyCheckPolice,
                              chassisEnginePhysicalMatch: buyCheckChassis,
                              bankLoanLienFreeChecked: buyCheckBankFree,
                              localGovtLetterVerified: buyCheckMtaa,
                              signedAgreementVerified: buyCheckContract,
                              policeClearanceRef: buyPoliceRef.trim() || undefined,
                            },
                            regCardFileName,
                            regCardFileDataUrl,
                            nidaFileName,
                            nidaFileDataUrl,
                            contractFileName,
                            contractFileDataUrl,
                            policeFileName: buyPoliceFileName,
                            policeFileDataUrl: buyPoliceFileDataUrl,
                            brokerName:
                              hasCloseBroker && closeBrokerName.trim()
                                ? closeBrokerName.trim()
                                : undefined,
                            brokerPhone:
                              hasCloseBroker && closeBrokerPhone.trim()
                                ? closeBrokerPhone.trim()
                                : undefined,
                          });
                          setSelectedDealId(null);
                        }}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-50 text-white font-bold text-xs transition-colors cursor-pointer"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        {compressingDocs > 0
                          ? 'Uploading Documents...'
                          : 'Submit Directly to Boss for Approval'}
                      </button>
                    </div>
                  ) : (
                    <>
                  {/* Option C: Deal Won + Mandatory Payment Receipt & Legal Docs */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#334155] mb-1">
                        Agreed Selling Price (TZS) *
                      </label>
                      <input
                        type="number"
                        value={agreedPrice}
                        onChange={(e) => setAgreedPrice(e.target.value)}
                        placeholder="e.g. 16500000"
                        className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#334155] mb-1">
                        Payment Plan *
                      </label>
                      <select
                        value={paymentType}
                        onChange={(e) =>
                          setPaymentType(e.target.value as 'Cash' | 'Lipa Polepole')
                        }
                        className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                      >
                        <option value="Cash">Full Payment (One-Time Bank / Mobile)</option>
                        <option value="Lipa Polepole">Lipa Polepole (Installments)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#334155] mb-1">
                        Payment Method *
                      </label>
                      <select
                        value={paymentMethod === 'Cash' ? 'Bank Transfer' : paymentMethod}
                        onChange={(e) =>
                          setPaymentMethod(
                            e.target.value as 'Bank Transfer' | 'Mobile Money'
                          )
                        }
                        className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                      >
                        <option value="Bank Transfer">Bank Transfer (CRDB/NMB)</option>
                        <option value="Mobile Money">Mobile Money (M-Pesa/Mixx)</option>
                      </select>
                    </div>
                  </div>

                  {paymentType === 'Lipa Polepole' && (
                    <div className="p-3 rounded-xl bg-white border border-[#86EFAC] space-y-2.5">
                      <p className="text-xs font-bold text-[#15803D]">
                        Lipa Polepole Contract Terms (Deposit, Frequency &amp; Duration)
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-[#334155] mb-1">
                            Deposit Paid Today (TZS)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={depositPaid}
                            onChange={(e) => setDepositPaid(e.target.value)}
                            placeholder="e.g. 8000000 (or 0)"
                            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#334155] mb-1">
                            Payment Frequency *
                          </label>
                          <select
                            value={paymentFrequency}
                            onChange={(e) =>
                              setPaymentFrequency(e.target.value as LipaPaymentFrequency)
                            }
                            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                          >
                            <option value="Daily">Daily (Pays Every Day)</option>
                            <option value="Weekly">Weekly</option>
                            <option value="Monthly">Monthly</option>
                            <option value="Flexible">Flexible (Any Amount Anytime)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#334155] mb-1">
                            Contract Duration (Years / Months) *
                          </label>
                          <select
                            value={repaymentMonths}
                            onChange={(e) => setRepaymentMonths(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                          >
                            <option value="6">6 Months (0.5 Year)</option>
                            <option value="12">1 Year (12 Months)</option>
                            <option value="18">1.5 Years (18 Months)</option>
                            <option value="24">2 Years (24 Months)</option>
                            <option value="36">3 Years (36 Months)</option>
                          </select>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-[#334155] mb-1">
                            Guarantor Full Name
                          </label>
                          <input
                            type="text"
                            value={guarantorName}
                            onChange={(e) => setGuarantorName(e.target.value)}
                            placeholder="Guarantor full name"
                            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#334155] mb-1">
                            Guarantor Phone
                          </label>
                          <input
                            type="text"
                            value={guarantorPhone}
                            onChange={(e) => setGuarantorPhone(e.target.value)}
                            placeholder="+255 7XX XXX XXX"
                            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Broker / Dalali Identity (Optional — Commission calculated by Accountant) */}
                  <div className="bg-white p-3 rounded-xl border border-[#E2E8F0] space-y-2">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#334155] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={hasCloseBroker}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setHasCloseBroker(checked);
                          if (!checked) {
                            setCloseBrokerName('');
                            setCloseBrokerPhone('');
                          }
                        }}
                        className="accent-[#16A34A]"
                      />
                      Deal includes a Broker? (Optional)
                    </label>
                    {hasCloseBroker && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                            Broker Name
                          </label>
                          <input
                            type="text"
                            value={closeBrokerName}
                            onChange={(e) => setCloseBrokerName(e.target.value)}
                            placeholder="Broker name"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                            Broker Phone
                          </label>
                          <input
                            type="text"
                            value={closeBrokerPhone}
                            onChange={(e) => setCloseBrokerPhone(e.target.value)}
                            placeholder="+255..."
                            className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Mandatory Uploads & Verification */}
                  <div className="bg-white p-3.5 rounded-xl border border-[#CBD5E1] space-y-3">
                    <p className="text-xs font-bold text-[#0F172A] flex items-center gap-1.5">
                      <Upload className="w-4 h-4 text-[#15803D]" />
                      {paymentType === 'Cash'
                        ? 'Payment Receipt (Photo / PDF) & Ownership Documents'
                        : 'Client NIDA, Signed Contract & Registration Card'}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {paymentType === 'Cash' && (
                        <div>
                          <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                            Payment Reference Number *
                          </label>
                          <input
                            type="text"
                            value={paymentRef}
                            onChange={(e) => setPaymentRef(e.target.value)}
                            placeholder="e.g. CRDB-99812 / MPESA-XX"
                            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                          Client NIDA Number (20 Digits) *
                        </label>
                        <NidaInput
                          value={customerNida}
                          onChange={setCustomerNida}
                          placeholder="19900101-12345-00001-12"
                          required
                          label="Client NIDA Number"
                        />
                      </div>
                      {paymentType === 'Cash' && (
                        <div>
                          <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                            Upload Payment Receipt (Image or PDF) *
                          </label>
                          <input
                            type="file"
                            accept="image/*,.pdf"
                            onChange={(e) =>
                              void readDocumentFile(
                                'receipt',
                                e.target.files?.[0],
                                setReceiptFileName,
                                setReceiptFileDataUrl
                              )
                            }
                            className="w-full text-xs text-[#334155] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#DCFCE7] file:text-[#15803D] file:font-semibold"
                          />
                          {receiptFileName && (
                            <p className="text-[11px] text-[#15803D] mt-1">
                              ✓ {receiptFileName}
                              {docSizeBadges.receipt && (
                                <span className="ml-1.5 text-[10px] text-[#475569]">
                                  ({docSizeBadges.receipt})
                                </span>
                              )}
                            </p>
                          )}
                        </div>
                      )}
                      <div>
                        <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                          Upload Client NIDA Copy (Image / PDF) *
                        </label>
                        <input
                          type="file"
                          accept="image/*,.pdf"
                          onChange={(e) =>
                            void readDocumentFile(
                              'nida',
                              e.target.files?.[0],
                              setNidaFileName,
                              setNidaFileDataUrl
                            )
                          }
                          className="w-full text-xs text-[#334155] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#F1F5F9] file:text-[#334155] file:font-semibold"
                        />
                        {nidaFileName && (
                          <p className="text-[11px] text-[#15803D] mt-1">
                            ✓ {nidaFileName}
                            {docSizeBadges.nida && (
                              <span className="ml-1.5 text-[10px] text-[#475569]">
                                ({docSizeBadges.nida})
                              </span>
                            )}
                          </p>
                        )}
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                          Upload Signed Sale Contract *
                        </label>
                        <input
                          type="file"
                          accept="image/*,.pdf"
                          onChange={(e) =>
                            void readDocumentFile(
                              'contract',
                              e.target.files?.[0],
                              setContractFileName,
                              setContractFileDataUrl
                            )
                          }
                          className="w-full text-xs text-[#334155] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#F1F5F9] file:text-[#334155] file:font-semibold"
                        />
                        {contractFileName && (
                          <p className="text-[11px] text-[#15803D] mt-1">
                            ✓ {contractFileName}
                            {docSizeBadges.contract && (
                              <span className="ml-1.5 text-[10px] text-[#475569]">
                                ({docSizeBadges.contract})
                              </span>
                            )}
                          </p>
                        )}
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                          Upload Vehicle Registration Card *
                        </label>
                        <input
                          type="file"
                          accept="image/*,.pdf"
                          onChange={(e) =>
                            void readDocumentFile(
                              'regCard',
                              e.target.files?.[0],
                              setRegCardFileName,
                              setRegCardFileDataUrl
                            )
                          }
                          className="w-full text-xs text-[#334155] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#F1F5F9] file:text-[#334155] file:font-semibold"
                        />
                        {regCardFileName && (
                          <p className="text-[11px] text-[#15803D] mt-1">
                            ✓ {regCardFileName}
                            {docSizeBadges.regCard && (
                              <span className="ml-1.5 text-[10px] text-[#475569]">
                                ({docSizeBadges.regCard})
                              </span>
                            )}
                          </p>
                        )}
                      </div>
                    </div>

                    {paymentType === 'Cash' &&
                      isImageDocRef(receiptFileDataUrl, receiptFileName) &&
                      receiptFileDataUrl && (
                        <VaultImage
                          src={receiptFileDataUrl}
                          alt="Receipt preview"
                          className="max-h-36 rounded-lg border border-[#E2E8F0] object-contain"
                        />
                      )}

                    <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[#F0FDF4] border border-[#86EFAC] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={receiptVerified}
                        onChange={(e) => setReceiptVerified(e.target.checked)}
                        className="mt-0.5 accent-[#16A34A]"
                      />
                      <span className="text-xs font-semibold text-[#052E16]">
                        {paymentType === 'Cash'
                          ? "I confirm that the payment receipt has been carefully inspected and matches the exact agreed amount and client's requested services/repairs."
                          : 'I confirm that client NIDA, signed Lipa Polepole contract, guarantor details, and vehicle card are verified.'}
                      </span>
                    </label>
                  </div>

                  <button
                    type="button"
                    disabled={
                      compressingDocs > 0 ||
                      !Number(agreedPrice) ||
                      !customerNida.trim() ||
                      (paymentType === 'Cash' && !receiptFileName) ||
                      !nidaFileName ||
                      !contractFileName ||
                      !regCardFileName ||
                      !receiptVerified ||
                      (paymentType === 'Lipa Polepole' && Number(depositPaid) < 0)
                    }
                    onClick={() => {
                      const clientNidaCheck = validateTanzanianNida(customerNida, 'Client NIDA Number', true);
                      if (!clientNidaCheck.ok) {
                        notify({
                          title: 'Invalid Client NIDA',
                          message: clientNidaCheck.reason || 'Client NIDA must be exactly 20 digits.',
                          tone: 'danger',
                        });
                        return;
                      }
                      const isLipa = paymentType === 'Lipa Polepole';
                      salesCloseDealToAccountant({
                        dealId: activeDeal.id,
                        agreedPriceTzs: Number(agreedPrice),
                        paymentType,
                        paymentFrequency: isLipa ? paymentFrequency : undefined,
                        depositPaidTzs: isLipa
                          ? Math.max(0, Number(depositPaid) || 0)
                          : Number(agreedPrice),
                        repaymentMonths: isLipa
                          ? Math.max(1, Number(repaymentMonths) || 12)
                          : 1,
                        paymentMethod:
                          paymentMethod === 'Mobile Money' ? 'Mobile Money' : 'Bank Transfer',
                        paymentReference: isLipa
                          ? paymentRef.trim()
                          : paymentRef || `RCPT-${Date.now().toString().slice(-4)}`,
                        receiptFileName: isLipa ? '' : receiptFileName,
                        receiptFileDataUrl: isLipa ? undefined : receiptFileDataUrl,
                        receiptAmountVerified: receiptVerified,
                        customerNida: clientNidaCheck.formatted,
                        nidaFileName,
                        nidaFileDataUrl,
                        contractFileName,
                        contractFileDataUrl,
                        regCardFileName,
                        regCardFileDataUrl,
                        guarantorName: guarantorName || undefined,
                        guarantorPhone: guarantorPhone || undefined,
                        brokerName:
                          hasCloseBroker && closeBrokerName.trim()
                            ? closeBrokerName.trim()
                            : undefined,
                        brokerPhone:
                          hasCloseBroker && closeBrokerPhone.trim()
                            ? closeBrokerPhone.trim()
                            : undefined,
                      });
                      setSelectedDealId(null);
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-50 text-[#052E16] font-bold text-xs transition-colors cursor-pointer"
                  >
                    <BadgeCheck className="w-4 h-4" />
                    {compressingDocs > 0
                      ? 'Uploading Documents...'
                      : 'Deal WON — Send to Accountant'}
                  </button>
                    </>
                  )}
                </div>
              )}

              {/* STAGE 5 ACTION: ACCOUNTANT (MUHASIBU) COSTING -> BOSS */}
              {activeDeal.stage === 'At Accountant' && (isAccountant || isBoss) && (() => {
                const salesStaffObj = staff.find((s) => s.id === activeDeal.assignedSalesStaffId);
                const inspStaffObj = staff.find((s) => s.id === activeDeal.inspectorStaffId);
                const inspLbl =
                  inspStaffObj?.deskLabel || activeDeal.assignedInspectorLabel || 'Inspector';
                const inspFull = inspStaffObj?.fullName || 'Vehicle Inspector';
                const inspDisplay =
                  inspFull && inspLbl !== inspFull ? `${inspLbl} — ${inspFull}` : inspFull;
                const salePrice = activeDeal.agreedPriceTzs || 0;
                const totalRepairsTzs = accPricedFixes.reduce(
                  (sum, f) => sum + (Number(f.estimatedCostTzs) || 0),
                  0
                );
                const totalExtraTzs = accExtraExpenses.reduce(
                  (sum, x) => sum + (Number(x.estimatedCostTzs) || 0),
                  0
                );
                const grandTotalDeductions =
                  (Number(accSalesComm) || 0) +
                  (Number(accInspectorFee) || 0) +
                  (Number(accBrokerComm) || 0) +
                  totalRepairsTzs +
                  totalExtraTzs;

                const handleAddExtraExpense = () => {
                  if (!newExtraDesc.trim()) return;
                  setAccExtraExpenses((prev) => [
                    ...prev,
                    {
                      id: createId('exp-item'),
                      description: newExtraDesc.trim(),
                      estimatedCostTzs: Math.max(0, Number(newExtraCost) || 0),
                    },
                  ]);
                  setNewExtraDesc('');
                  setNewExtraCost('');
                };

                return (
                  <div className="p-5 rounded-2xl bg-[#FAF5FF] border-2 border-[#C084FC] space-y-4">
                    <div>
                      <h3 className="text-sm font-bold text-[#581C87] flex items-center gap-2">
                        <DollarSign className="w-4 h-4" />
                        Accountant: Deal Payouts, Repairs &amp; Extra Expenses Sheet
                      </h3>
                      <p className="text-xs text-[#6B21A8] mt-0.5">
                        {activeDeal.dealDirection === 'Office Buy-In' ? (
                          <>
                            Agreed Seller Purchase Price:{' '}
                            <strong>{formatTzs(salePrice)}</strong> ({activeDeal.paymentMethod} →{' '}
                            {activeDeal.buyInSellerBankDetails}). Verify all 4 documents,
                            enter Seller payout ref &amp; deal commissions before submitting to Boss.
                          </>
                        ) : (
                          <>
                            Agreed Sale Price: <strong>{formatTzs(salePrice)}</strong>. Enter exact
                            payouts for the Sales Executive, Vehicle Inspector, Broker (if any),
                            requested repairs, and any extra deal expenses before submitting to
                            Boss.
                          </>
                        )}
                      </p>
                    </div>

                    {activeDeal.dealDirection === 'Office Buy-In' && (
                      <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#F59E0B] space-y-1.5">
                        <label className="block text-[11px] font-bold text-[#92400E]">
                          Office Bank / Mobile Payout Reference to Seller (CRDB / NMB / M-Pesa Ref) *
                        </label>
                        <input
                          type="text"
                          value={accPayRef}
                          onChange={(e) => setAccPayRef(e.target.value)}
                          placeholder="e.g. CRDB-OUT-904812 (Proof of payment to seller)"
                          className="w-full px-3 py-2 rounded-lg border border-[#F59E0B] bg-white text-xs font-semibold"
                        />
                      </div>
                    )}

                    {/* 1. Sales Executive Payout Card */}
                    <div className="p-3.5 rounded-xl bg-white border border-[#DCFCE7] space-y-2.5">
                      <p className="text-xs font-bold text-[#15803D]">
                        1. Sales Executive Commission
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                            Sales Person &amp; Desk
                          </label>
                          <div className="px-3 py-2 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] text-xs font-bold text-[#052E16]">
                            {activeDeal.assignedDeskLabel} — {salesStaffObj?.fullName || 'Sales'}
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                            Sales Phone
                          </label>
                          <div className="px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#334155]">
                            {salesStaffObj?.phone || '—'}
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#15803D] mb-1">
                            Sales Payout (TZS)
                          </label>
                          <input
                            type="number"
                            min="0"
                            onWheel={(e) => e.currentTarget.blur()}
                            value={accSalesComm}
                            onChange={(e) => setAccSalesComm(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-[#4ADE80] text-xs font-bold"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 2. Vehicle Inspector Payout Card */}
                    <div className="p-3.5 rounded-xl bg-white border border-[#FDE68A] space-y-2.5">
                      <p className="text-xs font-bold text-[#B45309]">
                        2. Vehicle Inspector Commission
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                            Inspector Name
                          </label>
                          <div className="px-3 py-2 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-xs font-bold text-[#92400E]">
                            {inspDisplay}
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                            Inspector Phone
                          </label>
                          <div className="px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#334155]">
                            {inspStaffObj?.phone || '—'}
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#B45309] mb-1">
                            Inspector Payout (TZS)
                          </label>
                          <input
                            type="number"
                            min="0"
                            onWheel={(e) => e.currentTarget.blur()}
                            value={accInspectorFee}
                            onChange={(e) => setAccInspectorFee(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-[#F59E0B] text-xs font-bold"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 3. Broker / Dalali Commission Card */}
                    <div className="p-3.5 rounded-xl bg-white border border-[#E9D5FF] space-y-2.5">
                      <p className="text-xs font-bold text-[#581C87]">
                        3. Broker Commission
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                            Broker Name
                          </label>
                          <input
                            type="text"
                            value={accBrokerName}
                            onChange={(e) => setAccBrokerName(e.target.value)}
                            placeholder="No broker"
                            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                            Broker Phone
                          </label>
                          <input
                            type="text"
                            value={accBrokerPhone}
                            onChange={(e) => setAccBrokerPhone(e.target.value)}
                            placeholder="+255..."
                            className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#581C87] mb-1">
                            Broker Payout (TZS)
                          </label>
                          <input
                            type="number"
                            min="0"
                            onWheel={(e) => e.currentTarget.blur()}
                            value={accBrokerComm}
                            onChange={(e) => setAccBrokerComm(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-[#C084FC] text-xs font-bold"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 4. Itemized Vehicle Repairs / Fixes + Add Any Other Expenses */}
                    <div className="p-3.5 rounded-xl bg-white border border-[#CBD5E1] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-[#0F172A]">
                          4. Vehicle Repairs &amp; Additional Expenses
                        </p>
                        <span className="text-xs font-bold text-[#15803D]">
                          Repairs + Extras: {formatTzs(totalRepairsTzs + totalExtraTzs)}
                        </span>
                      </div>

                      {/* Inspector-logged fixes — enter exact TZS cost per item */}
                      {(() => {
                        const displayFixes =
                          accPricedFixes.length > 0
                            ? accPricedFixes
                            : activeDeal.requestedFixes || [];
                        return displayFixes.length > 0 ? (
                          <div className="space-y-2">
                            <p className="text-[11px] font-semibold text-[#B45309]">
                              Client-Requested Fixes Logged by Inspector (Enter Actual TZS Cost for
                              Each):
                            </p>
                            {displayFixes.map((fix, idx) => (
                              <div
                                key={fix.id}
                                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A]"
                              >
                                <span className="text-xs font-semibold text-[#0F172A] flex-1">
                                  {idx + 1}. {fix.description}
                                </span>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="text-[11px] text-[#64748B]">Cost (TZS):</span>
                                  <input
                                    type="number"
                                    min="0"
                                    onWheel={(e) => e.currentTarget.blur()}
                                    value={fix.estimatedCostTzs || ''}
                                    onChange={(e) => {
                                      const nextAmt = Math.max(0, Number(e.target.value) || 0);
                                      setAccPricedFixes((prev) => {
                                        const base =
                                          prev.length > 0
                                            ? prev
                                            : activeDeal.requestedFixes || [];
                                        return base.map((item) =>
                                          item.id === fix.id
                                            ? { ...item, estimatedCostTzs: nextAmt }
                                            : item
                                        );
                                      });
                                    }}
                                    placeholder="Enter TZS"
                                    className="w-36 px-3 py-1.5 rounded-lg border border-[#F59E0B] bg-white text-xs font-bold text-[#0F172A]"
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-[#64748B] italic">
                            No repairs were added to the fixes list during inspection (you can add
                            any repair below).
                          </p>
                        );
                      })()}

                      {activeDeal.inspectorNotes && (
                        <div className="p-2.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E]">
                          <strong>Inspector Technical Remarks:</strong> {activeDeal.inspectorNotes}
                        </div>
                      )}

                      {/* Add Extra Deal Expense / Missing Repair Item */}
                      <div className="pt-2 border-t border-[#F1F5F9] space-y-2">
                        <p className="text-[11px] font-semibold text-[#334155]">
                          Add Any Extra Repair or Expense Not Listed Above (e.g. TRA Transfer, Fuel,
                          Car Wash, Battery, Towing):
                        </p>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={newExtraDesc}
                            onChange={(e) => setNewExtraDesc(e.target.value)}
                            placeholder="Expense / repair description..."
                            className="flex-1 px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs"
                          />
                          <input
                            type="number"
                            min="0"
                            onWheel={(e) => e.currentTarget.blur()}
                            value={newExtraCost}
                            onChange={(e) => setNewExtraCost(e.target.value)}
                            placeholder="Amount (TZS)"
                            className="w-full sm:w-36 px-3 py-2 rounded-lg border border-[#CBD5E1] text-xs font-semibold"
                          />
                          <button
                            type="button"
                            onClick={handleAddExtraExpense}
                            className="inline-flex items-center justify-center gap-1 px-3.5 py-2 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-bold cursor-pointer shrink-0"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add Expense
                          </button>
                        </div>

                        {accExtraExpenses.length > 0 && (
                          <div className="space-y-1.5 pt-1">
                            {accExtraExpenses.map((ex, idx) => (
                              <div
                                key={ex.id}
                                className="flex items-center justify-between text-xs bg-[#F8FAFC] px-3 py-2 rounded-lg border border-[#E2E8F0]"
                              >
                                <span className="font-medium text-[#0F172A]">
                                  {idx + 1}. {ex.description}
                                </span>
                                <div className="flex items-center gap-2.5">
                                  <span className="font-bold text-[#0F172A]">
                                    {formatTzs(ex.estimatedCostTzs)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAccExtraExpenses((prev) =>
                                        prev.filter((item) => item.id !== ex.id)
                                      )
                                    }
                                    className="text-[#DC2626] hover:text-[#991B1B] cursor-pointer"
                                    aria-label="Remove expense"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Full Financial Balance Summary: Client Sale vs Office Buy-In */}
                    {(() => {
                      const isBuyIn = activeDeal.dealDirection === 'Office Buy-In';
                      const paidToday = activeDeal.depositPaidTzs ?? salePrice;
                      const netRemainingFromSale = salePrice - grandTotalDeductions;
                      const netRemainingFromCashToday = paidToday - grandTotalDeductions;
                      const buyInTotalLanded = salePrice + grandTotalDeductions;
                      return (
                        <div className="bg-white p-4 rounded-xl border-2 border-[#C084FC] space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                              <p className="text-[11px] font-semibold text-[#64748B]">
                                {isBuyIn
                                  ? 'Seller Agreed Purchase Price'
                                  : activeDeal.paymentType === 'Lipa Polepole'
                                  ? 'Agreed Sale Price'
                                  : 'Total Sale Amount'}
                              </p>
                              <p className="text-base font-bold text-[#0F172A] tabular-nums mt-0.5">
                                {formatTzs(salePrice)}
                              </p>
                              {!isBuyIn && activeDeal.paymentType === 'Lipa Polepole' && (
                                <p className="text-[11px] text-[#475569] mt-0.5">
                                  Received Today: <strong>{formatTzs(paidToday)}</strong>
                                </p>
                              )}
                            </div>

                            <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA]">
                              <p className="text-[11px] font-semibold text-[#991B1B]">
                                {isBuyIn
                                  ? 'Extra Costs, Repairs & Commissions'
                                  : 'Total Deductions'}
                              </p>
                              <p className="text-base font-bold text-[#991B1B] tabular-nums mt-0.5">
                                {isBuyIn ? '+' : '−'} {formatTzs(grandTotalDeductions)}
                              </p>
                              <p className="text-[10px] text-[#7F1D1D] mt-0.5">
                                All commissions, repairs &amp; extras
                              </p>
                            </div>

                            <div className="p-3 rounded-xl bg-[#DCFCE7] border border-[#4ADE80]">
                              <p className="text-[11px] font-bold text-[#15803D]">
                                {isBuyIn
                                  ? 'Total Car Landed Cost'
                                  : 'Net Amount Remaining'}
                              </p>
                              <p className="text-base font-bold text-[#052E16] tabular-nums mt-0.5">
                                {formatTzs(isBuyIn ? buyInTotalLanded : netRemainingFromSale)}
                              </p>
                              {!isBuyIn && activeDeal.paymentType === 'Lipa Polepole' && (
                                <p className="text-[11px] text-[#15803D] font-semibold mt-0.5">
                                  Net Left Today: {formatTzs(netRemainingFromCashToday)}
                                </p>
                              )}
                            </div>
                          </div>

                          <p className="text-[11px] text-[#64748B] border-t border-[#F1F5F9] pt-2">
                            <strong>Breakdown Used:</strong> Sales (
                            {formatTzs(Number(accSalesComm) || 0)}) + Inspector (
                            {formatTzs(Number(accInspectorFee) || 0)}) + Broker (
                            {formatTzs(Number(accBrokerComm) || 0)}) + Repairs (
                            {formatTzs(totalRepairsTzs)}) + Extra ({formatTzs(totalExtraTzs)})
                          </p>
                        </div>
                      );
                    })()}

                    <div>
                      <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                        Accountant Verification Notes for Boss (Optional)
                      </label>
                      <textarea
                        rows={2}
                        value={accNotes}
                        onChange={(e) => setAccNotes(e.target.value)}
                        placeholder="Confirm bank receipt cleared, commission calculations, and document completeness..."
                        className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                      />
                    </div>

                    <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white border border-[#C084FC] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={accDocsConfirmed}
                        onChange={(e) => setAccDocsConfirmed(e.target.checked)}
                        className="mt-0.5 accent-[#16A34A]"
                      />
                      <span className="text-xs font-semibold text-[#581C87]">
                        {activeDeal.dealDirection === 'Office Buy-In'
                          ? 'I have opened & verified the Original Blue Card, Seller NIDA, Purchase Contract, and Police/Local Govt Clearance above before submitting to Boss.'
                          : 'I have opened & confirmed the Payment Receipt, Client NIDA, Signed Contract, and Vehicle Registration Card above before submitting to Boss.'}
                      </span>
                    </label>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={!accDocsConfirmed}
                        onClick={() => {
                          const finalExtras: DealFixItem[] = newExtraDesc.trim()
                            ? [
                                ...accExtraExpenses,
                                {
                                  id: createId('exp-item'),
                                  description: newExtraDesc.trim(),
                                  estimatedCostTzs: Math.max(0, Number(newExtraCost) || 0),
                                },
                              ]
                            : accExtraExpenses;
                          const finalFixes =
                            accPricedFixes.length > 0
                              ? accPricedFixes
                              : activeDeal.requestedFixes || [];
                          const finalRepairsTotal = finalFixes.reduce(
                            (sum, f) => sum + (Number(f.estimatedCostTzs) || 0),
                            0
                          );
                          const finalExtrasTotal = finalExtras.reduce(
                            (sum, x) => sum + (Number(x.estimatedCostTzs) || 0),
                            0
                          );
                          accountantSubmitDealToBoss({
                            dealId: activeDeal.id,
                            repairCostTzs: finalRepairsTotal,
                            pricedFixes: finalFixes,
                            extraExpenses: finalExtras,
                            salesCommissionTzs: Math.max(0, Number(accSalesComm) || 0),
                            brokerName: accBrokerName.trim() || undefined,
                            brokerPhone: accBrokerPhone.trim() || undefined,
                            brokerCommissionTzs: Math.max(0, Number(accBrokerComm) || 0),
                            inspectorFeeTzs: Math.max(0, Number(accInspectorFee) || 0),
                            otherExpensesTzs: finalExtrasTotal,
                            accountantNotes: accNotes,
                            paymentReference: accPayRef.trim() || undefined,
                          });
                          setNewExtraDesc('');
                          setNewExtraCost('');
                          setSelectedDealId(null);
                        }}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-50 text-[#052E16] font-bold text-xs transition-colors cursor-pointer"
                      >
                        <ArrowRight className="w-4 h-4" />
                        Send Verified Sheet to Boss
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAccReturnBox((v) => !v)}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-[#FECACA] hover:bg-[#FEF2F2] text-[#991B1B] font-semibold text-xs cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        Return to Sales Desk
                      </button>
                    </div>
                    {showAccReturnBox && (
                      <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] space-y-2">
                        <p className="text-[11px] font-bold text-[#991B1B]">
                          Return file to {activeDeal.assignedDeskLabel} (unverified receipt, wrong price, or missing docs)
                        </p>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={accReturnReason}
                            onChange={(e) => setAccReturnReason(e.target.value)}
                            placeholder="Reason (e.g. Bank reference CRDB-XX not found on statement)..."
                            className="flex-1 px-3 py-2 rounded-lg border border-[#FCA5A5] bg-white text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              accountantReturnDealToSales({
                                dealId: activeDeal.id,
                                reason: accReturnReason,
                              });
                              setAccReturnReason('');
                              setShowAccReturnBox(false);
                              setSelectedDealId(null);
                            }}
                            className="px-4 py-2 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold cursor-pointer shrink-0"
                          >
                            Confirm Return to Sales
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* STAGE 6 ACTION: BOSS FINAL APPROVAL (BUY-IN STOCK VS CLIENT SALE PROFIT) */}
              {activeDeal.stage === 'At Boss Review' && isBoss && (() => {
                const isBuyIn = activeDeal.dealDirection === 'Office Buy-In';
                const dealCosts =
                  (activeDeal.repairCostTzs || 0) +
                  (activeDeal.salesCommissionTzs || 0) +
                  (activeDeal.brokerCommissionTzs || 0) +
                  (activeDeal.inspectorFeeTzs || 0) +
                  (activeDeal.otherExpensesTzs || 0);

                if (isBuyIn) {
                  const purchasePrice = activeDeal.agreedPriceTzs || 0;
                  const totalLanded = purchasePrice + dealCosts;
                  return (
                    <div className="p-4 rounded-2xl bg-[#FFFBEB] border-2 border-[#F59E0B] space-y-3">
                      <h3 className="text-sm font-bold text-[#92400E] flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[#D97706]" />
                        Boss Final Approval: Office Buy-In → Add Car to Yard Inventory
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                        <div className="bg-white p-3 rounded-xl border border-[#FDE68A]">
                          <p className="text-[#64748B]">Seller Purchase Price</p>
                          <p className="font-bold text-[#0F172A]">{formatTzs(purchasePrice)}</p>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-[#FDE68A]">
                          <p className="text-[#64748B]">Commissions, Repairs &amp; Extras</p>
                          <p className="font-bold text-[#0F172A]">{formatTzs(dealCosts)}</p>
                        </div>
                        <div className="bg-[#DCFCE7] p-3 rounded-xl border border-[#4ADE80]">
                          <p className="text-[#15803D] font-semibold">Total Landed Yard Cost</p>
                          <p className="font-bold text-[#052E16]">{formatTzs(totalLanded)}</p>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-[#052E16] mb-1">
                            Target Yard Selling Price (TZS) *
                          </label>
                          <input
                            type="number"
                            value={bossTargetSellPrice}
                            onChange={(e) => setBossTargetSellPrice(e.target.value)}
                            placeholder="Set showroom selling price..."
                            className="w-full px-3 py-2 rounded-xl border border-[#4ADE80] bg-white text-sm font-bold text-[#0F172A]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#334155] mb-1">
                            Boss Note (Optional)
                          </label>
                          <input
                            type="text"
                            value={bossProfitNote}
                            onChange={(e) => setBossProfitNote(e.target.value)}
                            placeholder="e.g. Clean ownership docs & local govt letter verified"
                            className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            bossApproveDealAndProfit({
                              dealId: activeDeal.id,
                              bossProfitNote,
                              targetSellingPriceTzs: bossTargetSellPrice
                                ? Number(bossTargetSellPrice)
                                : undefined,
                            });
                            setSelectedDealId(null);
                          }}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-xs transition-colors cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          Approve Buy-In &amp; Add Vehicle to Yard Inventory
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowBossRejectBox((v) => !v)}
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-[#FECACA] hover:bg-[#FEF2F2] text-[#991B1B] font-semibold text-xs cursor-pointer"
                        >
                          <XCircle className="w-4 h-4" />
                          Return / Decline Buy-In
                        </button>
                      </div>
                      {showBossRejectBox && (
                        <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] space-y-2">
                          <input
                            type="text"
                            value={bossRejectReason}
                            onChange={(e) => setBossRejectReason(e.target.value)}
                            placeholder="Reason for returning or declining this Buy-In..."
                            className="w-full px-3 py-2 rounded-lg border border-[#FCA5A5] bg-white text-xs"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                bossReturnOrDeclineDeal({
                                  dealId: activeDeal.id,
                                  action: 'return_to_sales',
                                  reason: bossRejectReason,
                                });
                                setBossRejectReason('');
                                setShowBossRejectBox(false);
                                setSelectedDealId(null);
                              }}
                              className="px-3.5 py-2 rounded-lg bg-[#FEF3C7] border border-[#F59E0B] text-[#92400E] text-xs font-bold cursor-pointer"
                            >
                              Return to Sales Desk
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                bossReturnOrDeclineDeal({
                                  dealId: activeDeal.id,
                                  action: 'decline',
                                  reason: bossRejectReason,
                                });
                                setBossRejectReason('');
                                setShowBossRejectBox(false);
                                setSelectedDealId(null);
                              }}
                              className="px-3.5 py-2 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold cursor-pointer"
                            >
                              Decline Buy-In
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                }

                const buyingCost = activeDealVehicle?.buyingPriceTzs || 0;
                const estProfit = (activeDeal.agreedPriceTzs || 0) - buyingCost - dealCosts;
                return (
                  <div className="p-4 rounded-2xl bg-[#F0FDF4] border-2 border-[#16A34A] space-y-3">
                    <h3 className="text-sm font-bold text-[#052E16] flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#16A34A]" />
                      Boss Final Approval &amp; Boss Profit Lock
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                      <div className="bg-white p-3 rounded-xl border border-[#BBF7D0]">
                        <p className="text-[#64748B]">Buying Cost (Yard)</p>
                        <p className="font-bold text-[#0F172A]">{formatTzs(buyingCost)}</p>
                      </div>
                      <div className="bg-white p-3 rounded-xl border border-[#BBF7D0]">
                        <p className="text-[#64748B]">Accountant Deductions</p>
                        <p className="font-bold text-[#0F172A]">{formatTzs(dealCosts)}</p>
                      </div>
                      <div className="bg-[#DCFCE7] p-3 rounded-xl border border-[#4ADE80]">
                        <p className="text-[#15803D] font-semibold">System Estimated Profit</p>
                        <p className="font-bold text-[#052E16]">{formatTzs(estProfit)}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#052E16] mb-1">
                          Boss Verified Profit (TZS) — Drives Daily/Monthly/Yearly Reports
                        </label>
                        <input
                          type="number"
                          value={bossProfitInput}
                          onChange={(e) => setBossProfitInput(e.target.value)}
                          placeholder="Adjust final actual net profit..."
                          className="w-full px-3 py-2 rounded-xl border border-[#4ADE80] bg-white text-sm font-bold text-[#0F172A]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#334155] mb-1">
                          Boss Private Note (Optional)
                        </label>
                        <input
                          type="text"
                          value={bossProfitNote}
                          onChange={(e) => setBossProfitNote(e.target.value)}
                          placeholder="e.g. Adjusted after private port clearance rebate"
                          className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          bossApproveDealAndProfit({
                            dealId: activeDeal.id,
                            bossProfitTzs: bossProfitInput ? Number(bossProfitInput) : undefined,
                            bossProfitNote,
                          });
                          setSelectedDealId(null);
                        }}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-xs transition-colors cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        Approve Deal &amp; Lock Boss Profit
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowBossRejectBox((v) => !v)}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-[#FECACA] hover:bg-[#FEF2F2] text-[#991B1B] font-semibold text-xs cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" />
                        Return / Decline Deal
                      </button>
                    </div>
                    {showBossRejectBox && (
                      <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] space-y-2">
                        <input
                          type="text"
                          value={bossRejectReason}
                          onChange={(e) => setBossRejectReason(e.target.value)}
                          placeholder="Reason for returning or declining this deal..."
                          className="w-full px-3 py-2 rounded-lg border border-[#FCA5A5] bg-white text-xs"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              bossReturnOrDeclineDeal({
                                dealId: activeDeal.id,
                                action: 'return_to_accountant',
                                reason: bossRejectReason,
                              });
                              setBossRejectReason('');
                              setShowBossRejectBox(false);
                              setSelectedDealId(null);
                            }}
                            className="px-3.5 py-2 rounded-lg bg-white border border-[#CBD5E1] text-[#0F172A] text-xs font-bold cursor-pointer"
                          >
                            Return to Accountant
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              bossReturnOrDeclineDeal({
                                dealId: activeDeal.id,
                                action: 'return_to_sales',
                                reason: bossRejectReason,
                              });
                              setBossRejectReason('');
                              setShowBossRejectBox(false);
                              setSelectedDealId(null);
                            }}
                            className="px-3.5 py-2 rounded-lg bg-[#FEF3C7] border border-[#F59E0B] text-[#92400E] text-xs font-bold cursor-pointer"
                          >
                            Return to Sales Desk
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              bossReturnOrDeclineDeal({
                                dealId: activeDeal.id,
                                action: 'decline',
                                reason: bossRejectReason,
                              });
                              setBossRejectReason('');
                              setShowBossRejectBox(false);
                              setSelectedDealId(null);
                            }}
                            className="px-3.5 py-2 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold cursor-pointer"
                          >
                            Decline Deal
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* BOSS ONLY: Full End-to-End Origin-to-Finish Audit Trail */}
              {isBoss && (
                <div className="pt-2 border-t border-[#F1F5F9]">
                  <p className="text-xs font-bold text-[#0F172A] mb-2.5">
                    Deal Activity History
                  </p>
                  <div className="space-y-2">
                    {activeDeal.history.map((h, i) => (
                      <div
                        key={`${h.timestamp}-${i}`}
                        className="flex items-start gap-2.5 text-xs p-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]"
                      >
                        <span className="w-5 h-5 rounded-full bg-[#DCFCE7] text-[#15803D] font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                          {i + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-bold text-[#0F172A]">
                              {h.actorName}{' '}
                              <span className="font-normal text-[#64748B]">({h.actorRole})</span>
                            </span>
                            <span className="text-[11px] text-[#64748B]">{h.timestamp}</span>
                          </div>
                          <p className="text-[#334155] mt-0.5">{h.note}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
          </div>
        </div>
      )}

      {/* Modal: Boss New Client Intake */}
      {showNewClientModal && (isBoss || isSales) && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#F1F5F9] pb-3">
              <div>
                <h2 className="text-base font-bold text-[#0F172A]">
                  {intakeMode === 'buy_in'
                    ? 'New Office Buy-In / Consignment'
                    : 'New Car Buyer Intake'}
                </h2>
                <p className="text-xs text-[#64748B]">
                  Assign file to a Sales Desk (1–4).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewClientModal(false)}
                className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F5F9]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateClient} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    {intakeMode === 'buy_in' ? 'Owner / Seller Name *' : 'Client Full Name *'}
                  </label>
                  <input
                    required
                    type="text"
                    value={newClientName}
                    onChange={(e) => setNewClientName(e.target.value)}
                    placeholder={intakeMode === 'buy_in' ? 'e.g. Abdallah Kondo' : 'e.g. Baraka Mwakibete'}
                    className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    {intakeMode === 'buy_in' ? 'Seller Phone *' : 'Client Phone Number *'}
                  </label>
                  <input
                    required
                    type="text"
                    value={newClientPhone}
                    onChange={(e) => setNewClientPhone(e.target.value)}
                    placeholder="+255 7XX XXX XXX"
                    className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-sm"
                  />
                </div>
              </div>

              {intakeMode === 'buy_in' ? (
                <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                        Car Make &amp; Model *
                      </label>
                      <input
                        required
                        type="text"
                        value={newBuyInModel}
                        onChange={(e) => setNewBuyInModel(e.target.value)}
                        placeholder="Toyota IST"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                        Year
                      </label>
                      <input
                        type="number"
                        value={newBuyInYear}
                        onChange={(e) => setNewBuyInYear(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                        Plate *
                      </label>
                      <input
                        required
                        type="text"
                        value={newBuyInPlate}
                        onChange={(e) => setNewBuyInPlate(e.target.value)}
                        placeholder="T 882 EKP"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs uppercase"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Route To (Sales Desk) *
                    </label>
                    <select
                      required
                      value={newAssignedStaffId}
                      onChange={(e) => setNewAssignedStaffId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-semibold text-[#0F172A] bg-white"
                    >
                      {salesDesks.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.deskLabel || 'Sales'} — {s.fullName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Client Purpose *
                    </label>
                    <select
                      value={newVisitPurpose}
                      onChange={(e) =>
                        setNewVisitPurpose(e.target.value as ClientDealFile['visitPurpose'])
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                    >
                      <option value="Buy Yard Vehicle">Buy Yard Vehicle</option>
                      <option value="Lipa Polepole Inquiry">Lipa Polepole Inquiry</option>
                      <option value="Overseas Import Order (30-45 Days)">
                        Overseas Import Order (30–45 Days)
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#334155] mb-1">
                      Route To (Sales Desk) *
                    </label>
                    <select
                      required
                      value={newAssignedStaffId}
                      onChange={(e) => setNewAssignedStaffId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-semibold text-[#0F172A]"
                    >
                      {salesDesks.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.deskLabel || 'Sales'} — {s.fullName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {offices.length > 1 && (
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Office Yard
                  </label>
                  <select
                    value={newOfficeId}
                    onChange={(e) => setNewOfficeId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                  >
                    {offices.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#334155] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hasNewBroker}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setHasNewBroker(checked);
                      if (!checked) {
                        setNewBrokerName('');
                        setNewBrokerPhone('');
                      }
                    }}
                    className="accent-[#16A34A]"
                  />
                  Brought by Broker? (Optional)
                </label>
                {hasNewBroker && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    <input
                      type="text"
                      value={newBrokerName}
                      onChange={(e) => setNewBrokerName(e.target.value)}
                      placeholder="Broker Name"
                      className="px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                    />
                    <input
                      type="text"
                      value={newBrokerPhone}
                      onChange={(e) => setNewBrokerPhone(e.target.value)}
                      placeholder="Broker Phone"
                      className="px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  {intakeMode === 'buy_in'
                    ? 'Owner / Vehicle Intake Notes'
                    : 'Client Request / Reception Notes'}{' '}
                  <span className="font-normal text-[#94A3B8]">(Optional)</span>
                </label>
                <textarea
                  rows={2}
                  value={newReceptionNotes}
                  onChange={(e) => setNewReceptionNotes(e.target.value)}
                  placeholder={
                    intakeMode === 'buy_in'
                      ? 'Optional: seller asking price, vehicle condition, documents brought...'
                      : 'Optional: car model preferred, budget, cash or Lipa Polepole...'
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewClientModal(false)}
                  className="px-4 py-2 rounded-xl border border-[#CBD5E1] text-xs font-semibold text-[#475569]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-bold cursor-pointer"
                >
                  Open File &amp; Send to Desk
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
