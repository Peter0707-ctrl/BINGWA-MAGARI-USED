import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createCoreRoles, createEmptyDataset } from '../config/systemDefaults';
import { apiRequest, getStoredServerToken, setStoredServerToken } from '../utils/apiClient';
import {
  clearVaultDatabase,
  collectVaultDocIdsFromObject,
  deleteRecordFromVault,
  exportAllVaultDocuments,
  flushPendingDocumentUploads,
  getPendingDocumentUploadCount,
  importVaultDocuments,
  migrateDataUrlToVault,
  pruneOrphanVaultDocuments,
  type ExportedVaultDocument,
} from '../utils/documentStorage';
import { getDeviceFingerprint, getDeviceSummaryLabel } from '../utils/fingerprint';
import { logError, logWarn } from '../utils/logger';
import {
  checkLoginRateLimit,
  clearFailedLoginAttempts,
  forceDeviceLockout,
  generateStrongPassword,
  hashPassword,
  recordFailedLoginAttempt,
  validatePasswordStrength,
  verifyPassword,
} from '../utils/security';
import { sanitizeText, validateServerUrl } from '../utils/validation';
import type {
  ActivityCategory,
  ActivityLog,
  AfterSalesRecord,
  AppointmentRecord,
  AttendanceRecord,
  ClientDealFile,
  DailyReconciliation,
  DealFixItem,
  ExpenseApprovalStatus,
  ExpenseRecord,
  GarageJob,
  GarageJobStatus,
  ImportClearingStage,
  ItAsset,
  ItTicket,
  LeadRecord,
  LeadStatus,
  LipaPaymentFrequency,
  LocalPurchaseVerification,
  OfficeBranch,
  OfficeTask,
  PermissionKey,
  RecycleBinItem,
  RecycleBinRecordType,
  RoleDefinition,
  SaleContractDetails,
  SaleRecord,
  StaffLeaveStatus,
  StaffMember,
  StaffWarning,
  Vehicle,
  VehicleDocs,
  VehicleOnlinePosts,
  VehiclePdiChecklist,
  VehicleStatus,
  VisitorLog,
} from '../types/app';
import { addDaysIso, createId, getLocalTimeHm, getLocalTodayIso } from '../utils/formatters';
import { useNotifications } from './NotificationContext';

const LEGACY_DEMO_STORAGE_KEY = 'bingwa_auto_hub_v1';
const STORAGE_KEY = 'bingwa_prod_hub_v2';
const SESSION_STORAGE_KEY = 'bingwa_active_session_v1';
const SESSION_IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes of inactivity
const SESSION_WARNING_BEFORE_MS = 2 * 60 * 1000; // Warn 2 minutes before idle expiry
const SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000; // 8-hour hard shift limit
const SERVER_PING_INTERVAL_MS = 4 * 60 * 1000; // Refresh server idle timer every 4 min while active

interface ActiveSessionRecord {
  userId: string;
  issuedAt: number;
  lastActiveAt: number;
}

function clearActiveSession(): void {
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch (err) {
    logWarn('Session', 'Could not clear sessionStorage', err);
  }
}

function readActiveSession(): ActiveSessionRecord | null {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveSessionRecord>;
    if (
      typeof parsed.userId !== 'string' ||
      typeof parsed.issuedAt !== 'number' ||
      typeof parsed.lastActiveAt !== 'number'
    ) {
      clearActiveSession();
      return null;
    }
    const now = Date.now();
    if (
      now - parsed.lastActiveAt >= SESSION_IDLE_TIMEOUT_MS ||
      now - parsed.issuedAt >= SESSION_MAX_AGE_MS
    ) {
      clearActiveSession();
      return null;
    }
    return {
      userId: parsed.userId,
      issuedAt: parsed.issuedAt,
      lastActiveAt: parsed.lastActiveAt,
    };
  } catch (err) {
    logWarn('Session', 'Corrupted session record cleared', err);
    clearActiveSession();
    return null;
  }
}

function writeActiveSession(userId: string): void {
  try {
    const now = Date.now();
    const record: ActiveSessionRecord = {
      userId,
      issuedAt: now,
      lastActiveAt: now,
    };
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(record));
  } catch (err) {
    logWarn('Session', 'Could not write sessionStorage', err);
  }
}

function touchActiveSession(userId: string): void {
  try {
    const current = readActiveSession();
    if (!current || current.userId !== userId) return;
    const now = Date.now();
    sessionStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({
        userId: current.userId,
        issuedAt: current.issuedAt,
        lastActiveAt: now,
      })
    );
  } catch (err) {
    logWarn('Session', 'Could not update session activity timestamp', err);
  }
}

interface PersistedData {
  roles: RoleDefinition[];
  offices: OfficeBranch[];
  staff: StaffMember[];
  attendance: AttendanceRecord[];
  activityLogs: ActivityLog[];
  vehicles: Vehicle[];
  sales: SaleRecord[];
  expenses: ExpenseRecord[];
  itTickets: ItTicket[];
  appointments: AppointmentRecord[];
  officeTasks: OfficeTask[];
  leads: LeadRecord[];
  visitors: VisitorLog[];
  itAssets: ItAsset[];
  recycleBin?: RecycleBinItem[];
  afterSalesLogs?: AfterSalesRecord[];
  reconciliations?: DailyReconciliation[];
  garageJobs?: GarageJob[];
  dealFiles?: ClientDealFile[];
  currentUserId: string | null;
}

function normalizePersistedData(
  parsed: Partial<PersistedData>,
  preserveCurrentUserId?: string | null
): PersistedData {
  const coreRoles = createCoreRoles();
  if (!parsed || !Array.isArray(parsed.staff) || !Array.isArray(parsed.roles)) {
    throw new Error('Invalid state payload: missing staff or roles arrays.');
  }

  const rawOffices = Array.isArray(parsed.offices) ? parsed.offices : [];
  const defaultOfficeId = rawOffices[0]?.id || '';
  const normalizeOfficeId = (id?: string) => (id && rawOffices.some((o) => o.id === id) ? id : defaultOfficeId);

  const mergedRoles = [
    ...parsed.roles.map((r) => {
      if (r.id === 'role-boss') {
        return {
          ...r,
          permissions: r.permissions.filter(
            (p) => p !== 'manage_it_assets' && p !== 'manage_office_settings'
          ),
        };
      }
      if (r.id === 'role-it') {
        let perms = r.permissions;
        if (!perms.includes('manage_office_settings')) {
          perms = [...perms, 'manage_office_settings' as PermissionKey];
        }
        if (!perms.includes('manage_it_assets')) {
          perms = [...perms, 'manage_it_assets' as PermissionKey];
        }
        return { ...r, permissions: perms };
      }
      if (r.id === 'role-secretary') {
        return { ...r, name: 'Customer Care / Secretary' };
      }
      if (r.id === 'role-operations') {
        const perms = r.permissions.includes('manage_expenses')
          ? r.permissions
          : [...r.permissions, 'manage_expenses' as PermissionKey];
        return { ...r, name: 'Vehicle Inspector / Operations', permissions: perms };
      }
      return r;
    }),
    ...coreRoles.filter((cr) => !parsed.roles!.some((pr) => pr.id === cr.id)),
  ];

  const mergedStaff = parsed.staff.map((s) => ({
    ...s,
    officeId: normalizeOfficeId(s.officeId),
  }));

  const mergedAttendance = (Array.isArray(parsed.attendance) ? parsed.attendance : []).map((a) => ({
    ...a,
    officeId: normalizeOfficeId(a.officeId),
  }));

  const mergedActivityLogs = (Array.isArray(parsed.activityLogs) ? parsed.activityLogs : []).map(
    (l) => ({
      ...l,
      officeId: normalizeOfficeId(l.officeId),
    })
  );

  const mergedVehicles = (Array.isArray(parsed.vehicles) ? parsed.vehicles : []).map((v) => ({
    ...v,
    officeId: normalizeOfficeId(v.officeId),
  }));

  const mergedDealFiles = (Array.isArray(parsed.dealFiles) ? parsed.dealFiles : []).map((d) => {
    const cleanMethod = d.paymentMethod === 'Cash' ? ('Bank Transfer' as const) : d.paymentMethod;
    const cleanStage =
      d.dealDirection === 'Office Buy-In' && d.stage === 'At Accountant'
        ? ('At Boss Review' as const)
        : d.stage;
    return {
      ...d,
      officeId: normalizeOfficeId(d.officeId),
      paymentMethod: cleanMethod,
      stage: cleanStage,
    };
  });

  const mergedSales = (Array.isArray(parsed.sales) ? parsed.sales : []).map((s) => ({
    ...s,
    officeId: normalizeOfficeId(s.officeId),
    payments: (s.payments || []).map((p) =>
      p.method === 'Cash' ? { ...p, method: 'Bank Transfer' as const } : p
    ),
  }));

  const rawUserId =
    preserveCurrentUserId !== undefined
      ? preserveCurrentUserId
      : readActiveSession()?.userId ?? null;
  const safeCurrentUserId =
    typeof rawUserId === 'string' &&
    mergedStaff.some((m) => m.id === rawUserId && m.status === 'Active')
      ? rawUserId
      : null;

  return {
    roles: mergedRoles,
    offices: rawOffices,
    staff: mergedStaff,
    attendance: mergedAttendance,
    activityLogs: mergedActivityLogs,
    vehicles: mergedVehicles,
    sales: mergedSales,
    expenses: (Array.isArray(parsed.expenses) ? parsed.expenses : []).map((e) => ({
      ...e,
      officeId: normalizeOfficeId(e.officeId),
    })),
    itTickets: (Array.isArray(parsed.itTickets) ? parsed.itTickets : []).map((t) => ({
      ...t,
      officeId: normalizeOfficeId(t.officeId),
    })),
    appointments: (Array.isArray(parsed.appointments) ? parsed.appointments : []).map((ap) => ({
      ...ap,
      officeId: normalizeOfficeId(ap.officeId),
    })),
    officeTasks: (Array.isArray(parsed.officeTasks) ? parsed.officeTasks : []).map((tk) => ({
      ...tk,
      officeId: normalizeOfficeId(tk.officeId),
    })),
    leads: (Array.isArray(parsed.leads) ? parsed.leads : []).map((ld) => ({
      ...ld,
      officeId: normalizeOfficeId(ld.officeId),
    })),
    visitors: (Array.isArray(parsed.visitors) ? parsed.visitors : []).map((vs) => ({
      ...vs,
      officeId: normalizeOfficeId(vs.officeId),
    })),
    itAssets: (Array.isArray(parsed.itAssets) ? parsed.itAssets : []).map((as) => ({
      ...as,
      officeId: normalizeOfficeId(as.officeId),
    })),
    recycleBin: Array.isArray(parsed.recycleBin) ? parsed.recycleBin : [],
    afterSalesLogs: Array.isArray(parsed.afterSalesLogs) ? parsed.afterSalesLogs : [],
    reconciliations: Array.isArray(parsed.reconciliations) ? parsed.reconciliations : [],
    garageJobs: (Array.isArray(parsed.garageJobs) ? parsed.garageJobs : []).map((g) => ({
      ...g,
      officeId: normalizeOfficeId(g.officeId),
    })),
    dealFiles: mergedDealFiles,
    currentUserId: safeCurrentUserId,
  };
}

function loadInitialState(): { data: PersistedData; loadError: string | null } {
  const empty = createEmptyDataset();
  const baseEmpty: PersistedData = {
    roles: empty.roles,
    offices: [],
    staff: [],
    attendance: [],
    activityLogs: [],
    vehicles: [],
    sales: [],
    expenses: [],
    itTickets: [],
    appointments: [],
    officeTasks: [],
    leads: [],
    visitors: [],
    itAssets: [],
    recycleBin: [],
    afterSalesLogs: [],
    reconciliations: [],
    garageJobs: [],
    dealFiles: [],
    currentUserId: null,
  };

  try {
    // Purge obsolete prototype/demo storage key if present so demo data never enters production
    if (localStorage.getItem(LEGACY_DEMO_STORAGE_KEY) !== null) {
      localStorage.removeItem(LEGACY_DEMO_STORAGE_KEY);
    }
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { data: baseEmpty, loadError: null };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedData>;
    return { data: normalizePersistedData(parsed), loadError: null };
  } catch (err) {
    logError('Storage', 'Failed to parse persisted production workspace data', err);
    return {
      data: baseEmpty,
      loadError:
        'Saved local data could not be loaded cleanly. Restore your latest backup from Office Settings or re-sync from the server.',
    };
  }
}

export interface NewSaleInput {
  vehicleId: string;
  customerName: string;
  customerPhone: string;
  customerNida: string;
  paymentType: 'Cash' | 'Lipa Polepole';
  paymentFrequency?: LipaPaymentFrequency;
  totalPriceTzs: number;
  depositTzs: number;
  totalMonths: number;
  nextDueDate?: string;
  guarantorName?: string;
  guarantorPhone?: string;
  paymentMethod: 'Cash' | 'Bank Transfer' | 'Mobile Money';
  paymentReference: string;
  contract?: Partial<SaleContractDetails>;
  brokerName?: string;
  brokerPhone?: string;
  brokerCommissionPct?: number;
  brokerCommissionTzs?: number;
  repairServicesCostTzs?: number;
  salesCommissionTzs?: number;
  inspectorFeeTzs?: number;
  otherDealExpensesTzs?: number;
  receiptFileName?: string;
  receiptFileDataUrl?: string;
  nidaFileName?: string;
  nidaFileDataUrl?: string;
  contractFileDataUrl?: string;
  regCardFileName?: string;
  regCardFileDataUrl?: string;
  isOverseasImportOrder?: boolean;
  importWindowDays?: string;
  dealFileId?: string;
}

interface AppContextValue {
  roles: RoleDefinition[];
  offices: OfficeBranch[];
  staff: StaffMember[];
  attendance: AttendanceRecord[];
  activityLogs: ActivityLog[];
  vehicles: Vehicle[];
  sales: SaleRecord[];
  expenses: ExpenseRecord[];
  itTickets: ItTicket[];
  appointments: AppointmentRecord[];
  officeTasks: OfficeTask[];
  leads: LeadRecord[];
  visitors: VisitorLog[];
  itAssets: ItAsset[];
  recycleBin: RecycleBinItem[];
  afterSalesLogs: AfterSalesRecord[];
  reconciliations: DailyReconciliation[];
  garageJobs: GarageJob[];
  dealFiles: ClientDealFile[];
  currentUser: StaffMember | null;
  currentRole: RoleDefinition | null;
  isInitialized: boolean;
  serverConnected: boolean;
  turnstileSiteKey: string | null;
  cloudSyncStatus: 'local' | 'syncing' | 'synced' | 'conflict' | 'error';
  cloudSyncError: string | null;
  pullLatestFromSameOrigin: () => Promise<{ ok: boolean; message: string }>;
  storageQuotaWarning: string | null;
  dismissStorageWarning: () => void;
  hasPermission: (perm: PermissionKey) => boolean;
  initializeWorkspace: (input: {
    officeName: string;
    officeAddress: string;
    officeLat: number;
    officeLng: number;
    officeRadiusMeters: number;
    directorFullName: string;
    directorEmail: string;
    directorPhone: string;
    directorUsername?: string;
    directorPassword: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  loginWithCredentials: (
    identifier: string,
    password: string,
    meta?: {
      honeypot?: string;
      turnstileToken?: string;
      challengeToken?: string;
      totpCode?: string;
    }
  ) => Promise<{
    ok: boolean;
    reason?: string;
    lockedSeconds?: number;
    requiresTwoFactor?: boolean;
    challengeToken?: string;
    accountLabel?: string;
  }>;
  startTwoFactorSetup: () => Promise<{
    ok: boolean;
    secret?: string;
    otpauthUri?: string;
    setupToken?: string;
    message?: string;
  }>;
  confirmTwoFactorEnable: (
    setupToken: string,
    code: string
  ) => Promise<{ ok: boolean; recoveryCodes?: string[]; message?: string }>;
  disableTwoFactor: (
    password: string,
    code: string
  ) => Promise<{ ok: boolean; message?: string }>;
  changeOwnPassword: (
    currentPassword: string,
    newPassword: string
  ) => Promise<{ ok: boolean; message: string }>;
  requestPasswordReset: (
    identifier: string,
    honeypot?: string
  ) => Promise<{ ok: boolean; message: string }>;
  resetStaffPassword: (
    staffId: string,
    newPassword: string
  ) => Promise<{ ok: boolean; message: string }>;
  logout: () => void;
  recordCheckIn: (input: {
    officeId: string;
    distanceMeters: number;
    lat?: number;
    lng?: number;
    accuracyMeters?: number;
    verificationMethod: AttendanceRecord['verificationMethod'];
  }) => Promise<{ ok: boolean; message: string }>;
  recordCheckOut: () => Promise<void>;
  addStaffMember: (input: {
    fullName: string;
    username?: string;
    deskLabel?: string;
    roleId: string;
    officeId: string;
    phone: string;
    email: string;
    pin?: string;
  }) => Promise<{ staff: StaffMember; issuedPassword: string } | null>;
  updateStaffMember: (input: {
    staffId: string;
    fullName: string;
    roleId: string;
    phone: string;
    email: string;
    deskLabel?: string;
  }) => { ok: boolean; message: string };
  revokeStaffMember: (input: {
    staffId: string;
    reason: string;
    reassignToStaffId?: string;
  }) => void;
  restoreStaffMember: (staffId: string) => void;
  addRoleDefinition: (input: {
    name: string;
    department: string;
    description: string;
    permissions: PermissionKey[];
  }) => RoleDefinition | null;
  toggleRolePermission: (roleId: string, permission: PermissionKey) => void;
  addOfficeBranch: (input: {
    name: string;
    address: string;
    lat: number;
    lng: number;
    radiusMeters: number;
  }) => void;
  updateOfficeGeofence: (
    officeId: string,
    updates: Partial<
      Pick<
        OfficeBranch,
        'lat' | 'lng' | 'radiusMeters' | 'allowAuthorizedPcTerminal' | 'dailyCheckInCode'
      >
    >
  ) => void;
  addVehicle: (input: {
    makeModel: string;
    year: number;
    regNumber: string;
    chassisNo: string;
    engineNumber?: string;
    color: string;
    mileageKm: number;
    fuelType?: Vehicle['fuelType'];
    transmission?: Vehicle['transmission'];
    officeId: string;
    buyingPriceTzs: number;
    sellingPriceTzs: number;
    photoDataUrl?: string;
    sourceType?: Vehicle['sourceType'];
    importOrigin?: string;
    vesselOrBlNo?: string;
    etaDate?: string;
    importLeadTimeDays?: string;
    clearingStage?: ImportClearingStage;
    localPurchaseVerification?: LocalPurchaseVerification;
    notes?: string;
  }) => void;
  updateVehicleStatus: (vehicleId: string, status: VehicleStatus) => void;
  assignVehicleKey: (vehicleId: string, holderStaffId: string | 'VAULT') => void;
  toggleVehicleDoc: (vehicleId: string, docKey: keyof VehicleDocs) => void;
  createSale: (input: NewSaleInput) => void;
  updateSaleContract: (
    saleId: string,
    updates: Partial<SaleContractDetails>,
    contractFileDataUrl?: string
  ) => void;
  reviewSaleApproval: (saleId: string, decision: 'Approved' | 'Declined') => void;
  recordInstallmentPayment: (input: {
    saleId: string;
    amountTzs: number;
    method: 'Cash' | 'Bank Transfer' | 'Mobile Money';
    reference: string;
    nextDueDateOverride?: string;
    receiptFileName?: string;
    receiptFileDataUrl?: string;
  }) => void;
  markConsignmentOwnerPaid: (vehicleId: string, payoutReference?: string) => void;
  addExpense: (input: {
    officeId: string;
    category: ExpenseRecord['category'];
    description: string;
    amountTzs: number;
  }) => void;
  updateExpenseStatus: (expenseId: string, status: ExpenseApprovalStatus) => void;
  addItTicket: (input: {
    officeId: string;
    deviceOrTopic: string;
    note: string;
  }) => void;
  updateItTicketStatus: (ticketId: string, status: ItTicket['status']) => void;
  addAppointment: (input: {
    date: string;
    time: string;
    officeId: string;
    clientName: string;
    clientPhone: string;
    purpose: string;
    vehicleReg?: string;
    assignedStaffId?: string;
  }) => void;
  updateAppointmentStatus: (
    appointmentId: string,
    status: AppointmentRecord['status']
  ) => void;
  addOfficeTask: (input: {
    officeId: string;
    category: OfficeTask['category'];
    title: string;
    assignedToStaffId?: string;
  }) => void;
  toggleOfficeTask: (taskId: string) => void;
  addLead: (input: {
    clientName: string;
    clientPhone: string;
    interestedVehicle: string;
    budgetTzs: number;
    followUpDate: string;
    notes: string;
  }) => void;
  updateLeadStatus: (leadId: string, status: LeadStatus) => void;
  addVisitorLog: (input: {
    officeId: string;
    visitorName: string;
    phone: string;
    category: VisitorLog['category'];
    purpose: string;
    meetingWithStaffId?: string;
  }) => void;
  logLipaReminder: (saleId: string) => void;
  addItAsset: (input: {
    name: string;
    category: ItAsset['category'];
    serialOrTag: string;
    officeId: string;
  }) => void;
  updateItAssetCondition: (assetId: string, condition: ItAsset['condition']) => void;
  setVehiclePhoto: (vehicleId: string, photoDataUrl: string) => void;
  updateVehicleSpecs: (input: {
    vehicleId: string;
    makeModel: string;
    year: number;
    regNumber: string;
    chassisNo: string;
    engineNumber?: string;
    color: string;
    mileageKm: number;
    fuelType?: Vehicle['fuelType'];
    transmission?: Vehicle['transmission'];
    officeId: string;
    sellingPriceTzs: number;
  }) => void;
  setStaffLeaveStatus: (
    staffId: string,
    leaveStatus?: StaffLeaveStatus,
    leaveUntilDate?: string
  ) => void;
  addStaffWarning: (
    staffId: string,
    reason: string,
    severity: StaffWarning['severity']
  ) => void;
  logCustomActivity: (category: ActivityCategory, action: string, details: string) => void;
  exportBackupJson: () => string;
  exportBackupJsonAsync: () => Promise<string>;
  restoreBackupJson: (jsonText: string) => { ok: boolean; message: string };
  restoreBackupJsonAsync: (jsonText: string) => Promise<{ ok: boolean; message: string }>;
  cleanUnusedVaultDocuments: () => Promise<number>;
  softDeleteRecord: (input: {
    recordType: RecycleBinRecordType;
    recordId: string;
    reason: string;
  }) => void;
  restoreFromRecycleBin: (binId: string) => void;
  permanentlyDeleteFromRecycleBin: (binId: string) => void;
  syncWithBackendServer: (
    serverUrl: string,
    apiToken?: string
  ) => Promise<{ ok: boolean; message: string }>;
  pullFromBackendServer: (
    serverUrl: string,
    apiToken?: string
  ) => Promise<{ ok: boolean; message: string }>;
  toggleVehiclePdi: (
    vehicleId: string,
    key: keyof Omit<VehiclePdiChecklist, 'inspectedBy' | 'inspectedDate'>
  ) => void;
  toggleVehicleOnlinePost: (vehicleId: string, channel: keyof VehicleOnlinePosts) => void;
  updateLeadTestDrive: (
    leadId: string,
    outcome: NonNullable<LeadRecord['testDriveOutcome']>
  ) => void;
  releaseSaleRegCard: (saleId: string) => void;
  addAfterSalesLog: (input: {
    saleId: string;
    feedback: string;
    status: AfterSalesRecord['status'];
  }) => void;
  closeDailyReconciliation: (input: {
    cashTzs: number;
    bankTzs: number;
    mobileTzs: number;
    notes: string;
  }) => void;
  addGarageJob: (input: {
    vehicleId: string;
    garageName: string;
    issueDescription: string;
    estimatedCostTzs: number;
  }) => void;
  updateGarageJobStatus: (jobId: string, status: GarageJobStatus) => void;
  updateVehicleImportStage: (input: {
    vehicleId: string;
    clearingStage: ImportClearingStage;
    importOrigin?: string;
    vesselOrBlNo?: string;
    etaDate?: string;
  }) => void;
  createDealFile: (input: {
    clientName: string;
    clientPhone: string;
    officeId: string;
    dealDirection?: 'Client Buying' | 'Office Buy-In';
    visitPurpose: ClientDealFile['visitPurpose'];
    receptionNotes: string;
    assignedSalesStaffId: string;
    brokerName?: string;
    brokerPhone?: string;
    brokerCommissionPct?: number;
    buyInArrangement?: 'Direct Buy-In' | 'Consignment (Sell & Pay Owner)';
    buyInMakeModel?: string;
    buyInYear?: number;
    buyInRegNumber?: string;
    suggestedVehicleId?: string;
    isOverseasImport?: boolean;
    importOriginCountry?: string;
    requestedVehicleLabel?: string;
  }) => void;
  forwardDealToInspector: (input: {
    dealId: string;
    assignedInspectorStaffId: string;
    salesNotes: string;
    suggestedVehicleId?: string;
    customVehicleLabel?: string;
    isOverseasImport?: boolean;
    importOriginCountry?: string;
  }) => void;
  inspectorReturnDealToSales: (input: {
    dealId: string;
    selectedVehicleId?: string;
    customImportVehicleLabel?: string;
    isOverseasImport?: boolean;
    importOriginCountry?: string;
    importExpectedDays?: string;
    requestedFixes: DealFixItem[];
    inspectorNotes: string;
    buyInMakeModel?: string;
    buyInYear?: number;
    buyInRegNumber?: string;
    buyInChassisNo?: string;
    buyInEngineNumber?: string;
    buyInColor?: string;
    buyInMileageKm?: number;
    buyInChassisTamperFree?: boolean;
  }) => void;
  salesCloseBuyInToBoss: (input: {
    dealId: string;
    buyInArrangement?: 'Direct Buy-In' | 'Consignment (Sell & Pay Owner)';
    agreedPurchasePriceTzs: number;
    paymentMethod: 'Bank Transfer' | 'Mobile Money';
    sellerBankDetails: string;
    verification: LocalPurchaseVerification;
    regCardFileName: string;
    regCardFileDataUrl?: string;
    nidaFileName: string;
    nidaFileDataUrl?: string;
    contractFileName: string;
    contractFileDataUrl?: string;
    policeFileName: string;
    policeFileDataUrl?: string;
    brokerName?: string;
    brokerPhone?: string;
  }) => void;
  salesCloseDealToAccountant: (input: {
    dealId: string;
    agreedPriceTzs: number;
    paymentType: 'Cash' | 'Lipa Polepole';
    paymentFrequency?: LipaPaymentFrequency;
    depositPaidTzs: number;
    repaymentMonths: number;
    paymentMethod: 'Cash' | 'Bank Transfer' | 'Mobile Money';
    paymentReference: string;
    receiptFileName: string;
    receiptFileDataUrl?: string;
    receiptAmountVerified: boolean;
    customerNida: string;
    nidaFileName: string;
    nidaFileDataUrl?: string;
    contractFileName: string;
    contractFileDataUrl?: string;
    regCardFileName: string;
    regCardFileDataUrl?: string;
    guarantorName?: string;
    guarantorPhone?: string;
    brokerName?: string;
    brokerPhone?: string;
    brokerCommissionPct?: number;
  }) => void;
  accountantReturnDealToSales: (input: { dealId: string; reason: string }) => void;
  accountantSubmitDealToBoss: (input: {
    dealId: string;
    repairCostTzs: number;
    pricedFixes?: DealFixItem[];
    extraExpenses?: DealFixItem[];
    salesCommissionTzs: number;
    brokerName?: string;
    brokerPhone?: string;
    brokerCommissionPct?: number;
    brokerCommissionTzs: number;
    inspectorFeeTzs: number;
    otherExpensesTzs: number;
    accountantNotes: string;
    paymentReference?: string;
  }) => void;
  bossApproveDealAndProfit: (input: {
    dealId: string;
    bossProfitTzs?: number;
    bossProfitNote?: string;
    targetSellingPriceTzs?: number;
  }) => void;
  bossReturnOrDeclineDeal: (input: {
    dealId: string;
    action: 'return_to_sales' | 'return_to_accountant' | 'decline';
    reason: string;
  }) => void;
  markDealFailed: (input: { dealId: string; reason: string }) => void;
  updateDealSalesPendingNote: (input: { dealId: string; note: string }) => void;
  setSaleBossProfit: (
    saleId: string,
    bossProfitTzs: number | undefined,
    note?: string,
    silent?: boolean
  ) => void;
  factoryResetWorkspace: (directorPassword: string) => Promise<{ ok: boolean; message: string }>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const { notify, seedNotifications } = useNotifications();
  const [initialBundle] = useState(() => loadInitialState());
  const [state, setState] = useState<PersistedData>(() => initialBundle.data);
  const [serverInitialized, setServerInitialized] = useState<boolean>(false);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState<string | null>(null);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<
    'local' | 'syncing' | 'synced' | 'conflict' | 'error'
  >(() => (getStoredServerToken() ? 'synced' : 'local'));
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const serverRevisionRef = useRef<number | null>(null);
  const skipNextAutoPushRef = useRef<boolean>(true);
  const lastObservedStateRef = useRef<PersistedData>(state);
  const autoPushPendingRef = useRef<boolean>(false);
  const [storageQuotaWarning, setStorageQuotaWarning] = useState<string | null>(
    () => initialBundle.loadError
  );
  const dismissStorageWarning = useCallback(() => setStorageQuotaWarning(null), []);

  // Wipe cached workspace data on shared office PCs when signing out / expiring in server-connected mode
  const wipeSharedBrowserCacheIfServerBacked = useCallback(() => {
    if (!serverInitialized) return;
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(LEGACY_DEMO_STORAGE_KEY);
    } catch (err) {
      logWarn('Security', 'Could not clear localStorage cache on logout', err);
    }
    void clearVaultDatabase().catch((err) => {
      logWarn('Security', 'Could not clear IndexedDB document cache on logout', err);
    });
  }, [serverInitialized]);

  // Detect if a same-origin Railway / Node backend server is initialized and whether Turnstile is active
  // (12s timeout + automatic 1x retry so slow/fluctuating 3G never misdetects server as offline)
  useEffect(() => {
    let cancelled = false;
    const probeStatus = async () => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (cancelled) return;
        const res = await apiRequest<{
          ok?: boolean;
          initialized?: boolean;
          turnstileSiteKey?: string | null;
        }>('', '/api/auth/status', {
          method: 'GET',
          token: null,
          timeoutMs: 12_000,
        });
        if (cancelled) return;
        if (res.ok && res.data) {
          if (res.data.initialized) {
            setServerInitialized(true);
          }
          if (typeof res.data.turnstileSiteKey === 'string' && res.data.turnstileSiteKey.trim()) {
            setTurnstileSiteKey(res.data.turnstileSiteKey.trim());
          }
          return;
        }
        if (attempt === 0) {
          await new Promise((r) => window.setTimeout(r, 1500));
        }
      }
    };
    void probeStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  const isInitialized = state.staff.length > 0 || serverInitialized;

  const pullLatestFromSameOrigin = useCallback(async () => {
    const token = getStoredServerToken();
    if (!token) {
      return { ok: false, message: 'No active cloud server session.' };
    }
    setCloudSyncStatus('syncing');
    setCloudSyncError(null);
    const stateRes = await apiRequest<{
      state?:
        | {
            revision?: number;
            data?: Partial<PersistedData>;
            vaultDocuments?: Record<string, ExportedVaultDocument>;
          }
        | Partial<PersistedData>;
    }>('', '/api/state', { method: 'GET', token, timeoutMs: 20_000 });

    if (!stateRes.ok || !stateRes.data?.state) {
      const msg = stateRes.error || 'Could not load latest server state.';
      setCloudSyncStatus('error');
      setCloudSyncError(msg);
      return { ok: false, message: msg };
    }

    const rawState = stateRes.data.state;
    const payload = (
      'data' in rawState && rawState.data ? rawState.data : rawState
    ) as Partial<PersistedData>;
    if (!Array.isArray(payload.staff) || !Array.isArray(payload.roles)) {
      setCloudSyncStatus('error');
      setCloudSyncError('Server returned invalid workspace state.');
      return { ok: false, message: 'Server returned invalid workspace state.' };
    }
    if ('vaultDocuments' in rawState && rawState.vaultDocuments) {
      await importVaultDocuments(rawState.vaultDocuments);
    }
    if ('revision' in rawState && typeof rawState.revision === 'number') {
      serverRevisionRef.current = rawState.revision;
    }
    skipNextAutoPushRef.current = true;
    setState((prev) => normalizePersistedData(payload, prev.currentUserId));
    setCloudSyncStatus('synced');
    setCloudSyncError(null);
    return { ok: true, message: 'Synced latest office updates.' };
  }, []);

  // Immediately pull authoritative PostgreSQL state on page reload / reopen when already signed in
  // so stale localStorage NEVER overwrites newer server passwords, attendance, or sales.
  useEffect(() => {
    const token = getStoredServerToken();
    if (!token || !state.currentUserId) return;
    if (serverRevisionRef.current !== null) return;
    void pullLatestFromSameOrigin();
  }, [pullLatestFromSameOrigin, state.currentUserId]);

  // Refresh latest server state automatically when returning to the browser tab (if no unsaved push is pending)
  useEffect(() => {
    const token = getStoredServerToken();
    if (!token || !state.currentUserId) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !autoPushPendingRef.current) {
        void pullLatestFromSameOrigin();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [pullLatestFromSameOrigin, state.currentUserId]);

  // Warn before closing/reloading browser tab if unsaved changes or document uploads are still in flight
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (
        autoPushPendingRef.current ||
        cloudSyncStatus === 'syncing' ||
        cloudSyncStatus === 'error' ||
        cloudSyncStatus === 'conflict' ||
        getPendingDocumentUploadCount() > 0
      ) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [cloudSyncStatus]);

  // Automatic debounced cloud sync with smart 409 Conflict auto-merge & weak-network exponential retry
  useEffect(() => {
    const stateChanged = state !== lastObservedStateRef.current;
    lastObservedStateRef.current = state;

    const token = getStoredServerToken();
    if (!token || !state.currentUserId || state.staff.length === 0) return;

    if (skipNextAutoPushRef.current) {
      skipNextAutoPushRef.current = false;
      return;
    }

    if (!stateChanged || serverRevisionRef.current === null) {
      return;
    }

    let cancelled = false;
    let retryTimer: number | null = null;
    autoPushPendingRef.current = true;

    const mergeCollectionsForConflict = (
      localData: PersistedData,
      remoteData: Partial<PersistedData>
    ): PersistedData => {
      const mergeById = <T extends { id: string }>(
        localArr: T[] | undefined,
        remoteArr: T[] | undefined
      ): T[] => {
        const localList = Array.isArray(localArr) ? localArr : [];
        const remoteList = Array.isArray(remoteArr) ? remoteArr : [];
        const localById = new Map(localList.map((i) => [i.id, i]));
        const out: T[] = [];
        const seen = new Set<string>();
        for (const item of localList) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          out.push(item);
        }
        for (const item of remoteList) {
          if (seen.has(item.id) || localById.has(item.id)) continue;
          seen.add(item.id);
          out.push(item);
        }
        return out;
      };

      const normalizedRemote = normalizePersistedData(remoteData, localData.currentUserId);
      return {
        ...normalizedRemote,
        currentUserId: localData.currentUserId,
        vehicles: mergeById(localData.vehicles, normalizedRemote.vehicles),
        sales: mergeById(localData.sales, normalizedRemote.sales),
        dealFiles: mergeById(localData.dealFiles, normalizedRemote.dealFiles),
        leads: mergeById(localData.leads, normalizedRemote.leads),
        expenses: mergeById(localData.expenses, normalizedRemote.expenses),
        itTickets: mergeById(localData.itTickets, normalizedRemote.itTickets),
        appointments: mergeById(localData.appointments, normalizedRemote.appointments),
        officeTasks: mergeById(localData.officeTasks, normalizedRemote.officeTasks),
        visitors: mergeById(localData.visitors, normalizedRemote.visitors),
        itAssets: mergeById(localData.itAssets, normalizedRemote.itAssets),
        garageJobs: mergeById(localData.garageJobs, normalizedRemote.garageJobs),
        afterSalesLogs: mergeById(localData.afterSalesLogs, normalizedRemote.afterSalesLogs),
        reconciliations: mergeById(localData.reconciliations, normalizedRemote.reconciliations),
        activityLogs: mergeById(localData.activityLogs, normalizedRemote.activityLogs),
        // Always keep authoritative server attendance & staff passwords on conflict
        attendance: normalizedRemote.attendance,
        staff: normalizedRemote.staff,
      };
    };

    const pushStateToServer = async (
      payloadState: PersistedData,
      attemptNumber: number,
      conflictRetriesLeft: number
    ) => {
      if (cancelled) return;
      setCloudSyncStatus('syncing');
      try {
        // Flush any legal documents queued during weak 3G BEFORE saving metadata
        await flushPendingDocumentUploads();
        const res = await apiRequest<{ ok?: boolean; revision?: number }>('', '/api/state', {
          method: 'PUT',
          token,
          body: {
            expectedRevision: serverRevisionRef.current ?? undefined,
            syncedAt: new Date().toISOString(),
            data: { ...payloadState, currentUserId: null },
          },
          timeoutMs: 25_000,
        });
        if (cancelled) return;
        if (res.ok) {
          autoPushPendingRef.current = false;
          if (typeof res.data?.revision === 'number') {
            serverRevisionRef.current = res.data.revision;
          }
          if (payloadState.staff.some((s) => Boolean(s.passwordHash || s.pin))) {
            skipNextAutoPushRef.current = true;
            setState((prev) => ({
              ...prev,
              staff: prev.staff.map((s) => {
                if (!s.passwordHash && !s.pin) return s;
                const copy = { ...s };
                delete copy.passwordHash;
                delete copy.pin;
                return copy;
              }),
            }));
          }
          setCloudSyncStatus('synced');
          setCloudSyncError(null);
          return;
        }

        if (res.status === 409 && conflictRetriesLeft > 0) {
          // Smart Auto-Merge: pull newest revision, preserve local changes on top, and retry cleanly!
          const latestRes = await apiRequest<{
            state?: { revision?: number; data?: Partial<PersistedData> } | Partial<PersistedData>;
          }>('', '/api/state', { method: 'GET', token, timeoutMs: 20_000 });
          if (cancelled) return;
          if (latestRes.ok && latestRes.data?.state) {
            const raw = latestRes.data.state;
            const remoteInner = ('data' in raw && raw.data ? raw.data : raw) as Partial<PersistedData>;
            if ('revision' in raw && typeof raw.revision === 'number') {
              serverRevisionRef.current = raw.revision;
            }
            const merged = mergeCollectionsForConflict(payloadState, remoteInner);
            skipNextAutoPushRef.current = true;
            setState(merged);
            await pushStateToServer(merged, attemptNumber, conflictRetriesLeft - 1);
            return;
          }
        }

        if (res.status === 409) {
          autoPushPendingRef.current = false;
          setCloudSyncStatus('conflict');
          setCloudSyncError('Another staff member saved newer changes. Tap Sync to merge.');
          return;
        }

        if (res.status === 401 || res.status === 403) {
          autoPushPendingRef.current = false;
          setStoredServerToken(null);
          clearActiveSession();
          wipeSharedBrowserCacheIfServerBacked();
          setState(
            serverInitialized
              ? { ...createEmptyDataset(), currentUserId: null }
              : (prev) => ({ ...prev, currentUserId: null })
          );
          setCloudSyncStatus('local');
          notify({
            title: 'Session Closed',
            message: res.error || 'Your server session expired or was revoked. Please sign in again.',
            tone: 'warning',
            recordInHistory: false,
          });
          return;
        }

        // Transient network / gateway failure -> automatic exponential retry (3s -> 8s -> 15s)
        if (res.status === 0 || res.status >= 500) {
          const delays = [3000, 8000, 15000];
          const delayMs = delays[Math.min(attemptNumber, delays.length - 1)];
          setCloudSyncStatus('error');
          setCloudSyncError(
            `Weak network — retrying save automatically (${Math.round(delayMs / 1000)}s)... Do not close this tab.`
          );
          if (attemptNumber < 4) {
            retryTimer = window.setTimeout(() => {
              void pushStateToServer(payloadState, attemptNumber + 1, conflictRetriesLeft);
            }, delayMs);
            return;
          }
        }

        autoPushPendingRef.current = false;
        setCloudSyncStatus('error');
        setCloudSyncError(res.error || 'Cloud sync paused — click Retry Save when internet stabilizes.');
        logWarn('AutoSync', `Auto-sync push returned HTTP ${res.status}: ${res.error}`);
      } catch (err) {
        if (cancelled) return;
        const delays = [3000, 8000, 15000];
        const delayMs = delays[Math.min(attemptNumber, delays.length - 1)];
        setCloudSyncStatus('error');
        setCloudSyncError(
          `Connection interrupted — retrying save automatically (${Math.round(delayMs / 1000)}s)...`
        );
        if (attemptNumber < 4) {
          retryTimer = window.setTimeout(() => {
            void pushStateToServer(payloadState, attemptNumber + 1, conflictRetriesLeft);
          }, delayMs);
        } else {
          autoPushPendingRef.current = false;
          logWarn('AutoSync', 'Background server push failed after retries', err);
        }
      }
    };

    const onOnlineRetry = () => {
      if (cancelled || !autoPushPendingRef.current) return;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      void pushStateToServer(state, 0, 2);
    };
    window.addEventListener('online', onOnlineRetry);

    const timer = window.setTimeout(() => {
      void pushStateToServer(state, 0, 2);
    }, 1000);

    return () => {
      cancelled = true;
      autoPushPendingRef.current = false;
      window.removeEventListener('online', onOnlineRetry);
      window.clearTimeout(timer);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [notify, serverInitialized, state, wipeSharedBrowserCacheIfServerBacked]);

  // Automatically migrate any legacy inline data: URLs into compressed IndexedDB Vault
  // so localStorage never overflows and existing documents are preserved 100% losslessly.
  useEffect(() => {
    let cancelled = false;
    const hasInlineDocs =
      state.vehicles.some(
        (v) =>
          v.photoDataUrl?.startsWith('data:') ||
          v.localPurchaseVerification?.regCardFileDataUrl?.startsWith('data:') ||
          v.localPurchaseVerification?.sellerIdFileDataUrl?.startsWith('data:') ||
          v.localPurchaseVerification?.agreementFileDataUrl?.startsWith('data:') ||
          v.localPurchaseVerification?.policeFileDataUrl?.startsWith('data:')
      ) ||
      state.sales.some(
        (s) =>
          s.receiptFileDataUrl?.startsWith('data:') ||
          s.nidaFileDataUrl?.startsWith('data:') ||
          s.contractFileDataUrl?.startsWith('data:') ||
          s.regCardFileDataUrl?.startsWith('data:')
      ) ||
      (state.dealFiles || []).some(
        (d) =>
          d.receiptFileDataUrl?.startsWith('data:') ||
          d.nidaFileDataUrl?.startsWith('data:') ||
          d.contractFileDataUrl?.startsWith('data:') ||
          d.regCardFileDataUrl?.startsWith('data:') ||
          d.buyInPoliceFileDataUrl?.startsWith('data:')
      );

    if (!hasInlineDocs) return;

    const runMigration = async () => {
      const refMap = new Map<string, string>();
      let movedCount = 0;
      const convert = async (
        val: string | undefined,
        name: string,
        isVehiclePhoto = false
      ): Promise<string | undefined> => {
        if (!val || !val.startsWith('data:')) return val;
        if (refMap.has(val)) return refMap.get(val);
        const migrated = await migrateDataUrlToVault(val, name, {
          maxDimension: isVehiclePhoto ? 1280 : 1600,
          targetMaxBytes: isVehiclePhoto ? 180 * 1024 : 300 * 1024,
        });
        refMap.set(val, migrated);
        if (migrated !== val) movedCount += 1;
        return migrated;
      };

      const nextVehicles = await Promise.all(
        state.vehicles.map(async (v) => {
          const lpv = v.localPurchaseVerification;
          const nextLpv = lpv
            ? {
                ...lpv,
                regCardFileDataUrl: await convert(
                  lpv.regCardFileDataUrl,
                  lpv.regCardFileName || 'reg-card'
                ),
                sellerIdFileDataUrl: await convert(
                  lpv.sellerIdFileDataUrl,
                  lpv.sellerIdFileName || 'seller-nida'
                ),
                agreementFileDataUrl: await convert(
                  lpv.agreementFileDataUrl,
                  lpv.agreementFileName || 'agreement'
                ),
                policeFileDataUrl: await convert(
                  lpv.policeFileDataUrl,
                  lpv.policeFileName || 'police-clearance'
                ),
              }
            : undefined;
          return {
            ...v,
            photoDataUrl: v.photoDataUrl?.startsWith('data:')
              ? await convert(v.photoDataUrl, `${v.regNumber}.jpg`, true)
              : v.photoDataUrl,
            localPurchaseVerification: nextLpv,
          };
        })
      );
      const nextSales = await Promise.all(
        state.sales.map(async (s) => ({
          ...s,
          receiptFileDataUrl: await convert(
            s.receiptFileDataUrl,
            s.receiptFileName || 'receipt'
          ),
          nidaFileDataUrl: await convert(s.nidaFileDataUrl, s.nidaFileName || 'nida'),
          contractFileDataUrl: await convert(
            s.contractFileDataUrl,
            s.contract?.contractFileName || 'contract'
          ),
          regCardFileDataUrl: await convert(s.regCardFileDataUrl, s.regCardFileName || 'reg-card'),
        }))
      );
      const nextDeals = await Promise.all(
        (state.dealFiles || []).map(async (d) => ({
          ...d,
          receiptFileDataUrl: await convert(
            d.receiptFileDataUrl,
            d.receiptFileName || 'receipt'
          ),
          nidaFileDataUrl: await convert(d.nidaFileDataUrl, d.nidaFileName || 'nida'),
          contractFileDataUrl: await convert(
            d.contractFileDataUrl,
            d.contractFileName || 'contract'
          ),
          regCardFileDataUrl: await convert(d.regCardFileDataUrl, d.regCardFileName || 'reg-card'),
          buyInPoliceFileDataUrl: await convert(
            d.buyInPoliceFileDataUrl,
            d.buyInPoliceFileName || 'police-clearance'
          ),
        }))
      );

      if (!cancelled && movedCount > 0) {
        setState((prev) => ({
          ...prev,
          vehicles: prev.vehicles.map((v) => {
            const m = nextVehicles.find((nv) => nv.id === v.id);
            if (!m) return v;
            const prevLpv = v.localPurchaseVerification;
            const mLpv = m.localPurchaseVerification;
            return {
              ...v,
              photoDataUrl: v.photoDataUrl?.startsWith('data:') ? m.photoDataUrl : v.photoDataUrl,
              localPurchaseVerification:
                prevLpv && mLpv
                  ? {
                      ...prevLpv,
                      regCardFileDataUrl: prevLpv.regCardFileDataUrl?.startsWith('data:')
                        ? mLpv.regCardFileDataUrl
                        : prevLpv.regCardFileDataUrl,
                      sellerIdFileDataUrl: prevLpv.sellerIdFileDataUrl?.startsWith('data:')
                        ? mLpv.sellerIdFileDataUrl
                        : prevLpv.sellerIdFileDataUrl,
                      agreementFileDataUrl: prevLpv.agreementFileDataUrl?.startsWith('data:')
                        ? mLpv.agreementFileDataUrl
                        : prevLpv.agreementFileDataUrl,
                      policeFileDataUrl: prevLpv.policeFileDataUrl?.startsWith('data:')
                        ? mLpv.policeFileDataUrl
                        : prevLpv.policeFileDataUrl,
                    }
                  : prevLpv,
            };
          }),
          sales: prev.sales.map((s) => {
            const m = nextSales.find((ns) => ns.id === s.id);
            if (!m) return s;
            return {
              ...s,
              receiptFileDataUrl: s.receiptFileDataUrl?.startsWith('data:')
                ? m.receiptFileDataUrl
                : s.receiptFileDataUrl,
              nidaFileDataUrl: s.nidaFileDataUrl?.startsWith('data:')
                ? m.nidaFileDataUrl
                : s.nidaFileDataUrl,
              contractFileDataUrl: s.contractFileDataUrl?.startsWith('data:')
                ? m.contractFileDataUrl
                : s.contractFileDataUrl,
              regCardFileDataUrl: s.regCardFileDataUrl?.startsWith('data:')
                ? m.regCardFileDataUrl
                : s.regCardFileDataUrl,
            };
          }),
          dealFiles: (prev.dealFiles || []).map((d) => {
            const m = nextDeals.find((nd) => nd.id === d.id);
            if (!m) return d;
            return {
              ...d,
              receiptFileDataUrl: d.receiptFileDataUrl?.startsWith('data:')
                ? m.receiptFileDataUrl
                : d.receiptFileDataUrl,
              nidaFileDataUrl: d.nidaFileDataUrl?.startsWith('data:')
                ? m.nidaFileDataUrl
                : d.nidaFileDataUrl,
              contractFileDataUrl: d.contractFileDataUrl?.startsWith('data:')
                ? m.contractFileDataUrl
                : d.contractFileDataUrl,
              regCardFileDataUrl: d.regCardFileDataUrl?.startsWith('data:')
                ? m.regCardFileDataUrl
                : d.regCardFileDataUrl,
              buyInPoliceFileDataUrl: d.buyInPoliceFileDataUrl?.startsWith('data:')
                ? m.buyInPoliceFileDataUrl
                : d.buyInPoliceFileDataUrl,
            };
          }),
        }));
      }
    };

    void runMigration();
    return () => {
      cancelled = true;
    };
  }, [state.dealFiles, state.sales, state.vehicles]);

  useEffect(() => {
    // Shared-PC protection: when connected to the office server and signed out,
    // never leave customer/financial records cached in localStorage.
    if (serverInitialized && !state.currentUserId) {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
      return;
    }
    try {
      // Never persist active auth session (or password hashes in server-backed mode) into localStorage
      const isServerBacked = serverInitialized || Boolean(getStoredServerToken());
      const safeStaff = isServerBacked
        ? state.staff.map((m) => {
            if (!m.passwordHash && !m.pin) return m;
            const copy = { ...m };
            delete copy.passwordHash;
            delete copy.pin;
            return copy;
          })
        : state.staff;
      const serialized = JSON.stringify({ ...state, staff: safeStaff, currentUserId: null });
      localStorage.setItem(STORAGE_KEY, serialized);
      queueMicrotask(() => {
        setStorageQuotaWarning((prev) => (prev ? null : prev));
      });
    } catch (err) {
      logError('Storage', 'Failed to persist workspace to localStorage', err);
      queueMicrotask(() => {
        setStorageQuotaWarning(
          'Browser storage is full — recent changes may not persist after refresh. Download a full Backup in Office Settings and sync to the office server immediately.'
        );
      });
    }
  }, [serverInitialized, state]);

  // Cyber-safe session expiry: 15-min inactivity timeout + 8-hour max shift lifetime
  useEffect(() => {
    const activeUserId = state.currentUserId;
    if (!activeUserId) return;

    // Ensure a valid session record exists for this logged-in user
    if (!readActiveSession()) {
      writeActiveSession(activeUserId);
    }

    let lastTouchAt = Date.now();
    let lastServerPingAt = Date.now();
    let warnedBeforeExpiry = false;

    const expireSession = (reason: 'idle' | 'max_age') => {
      const token = getStoredServerToken();
      if (token) {
        void apiRequest('', '/api/auth/logout', { method: 'POST', token }).catch(() => {});
      }
      setStoredServerToken(null);
      clearActiveSession();
      wipeSharedBrowserCacheIfServerBacked();
      setState((prev) =>
        prev.currentUserId
          ? serverInitialized
            ? { ...createEmptyDataset(), currentUserId: null }
            : { ...prev, currentUserId: null }
          : prev
      );
      notify({
        title: 'Session Expired',
        message:
          reason === 'max_age'
            ? 'Your 8-hour shift session expired. Please sign in again to continue.'
            : 'Signed out automatically after 15 minutes of inactivity for security.',
        tone: 'warning',
        recordInHistory: false,
      });
    };

    const checkExpiry = (): boolean => {
      const session = readActiveSession();
      if (!session || session.userId !== activeUserId) {
        expireSession('idle');
        return true;
      }
      const now = Date.now();
      if (now - session.issuedAt >= SESSION_MAX_AGE_MS) {
        expireSession('max_age');
        return true;
      }
      const idleMs = now - session.lastActiveAt;
      if (idleMs >= SESSION_IDLE_TIMEOUT_MS) {
        expireSession('idle');
        return true;
      }
      if (!warnedBeforeExpiry && idleMs >= SESSION_IDLE_TIMEOUT_MS - SESSION_WARNING_BEFORE_MS) {
        warnedBeforeExpiry = true;
        notify({
          title: 'Session Expiring Soon',
          message: 'No activity detected. Move or tap anywhere within 2 minutes to stay signed in.',
          tone: 'warning',
          recordInHistory: false,
        });
      }
      return false;
    };

    const onUserActivity = () => {
      const now = Date.now();
      if (now - lastTouchAt < 15_000) return;
      if (checkExpiry()) return;
      lastTouchAt = now;
      warnedBeforeExpiry = false;
      touchActiveSession(activeUserId);
      if (
        (serverInitialized || Boolean(getStoredServerToken())) &&
        now - lastServerPingAt >= SERVER_PING_INTERVAL_MS
      ) {
        lastServerPingAt = now;
        void apiRequest('', '/api/auth/ping', { method: 'POST', timeoutMs: 6000 }).catch(() => {});
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkExpiry();
      }
    };

    window.addEventListener('pointerdown', onUserActivity, { passive: true });
    window.addEventListener('mousemove', onUserActivity, { passive: true });
    window.addEventListener('keydown', onUserActivity, { passive: true });
    window.addEventListener('touchstart', onUserActivity, { passive: true });
    window.addEventListener('scroll', onUserActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    const intervalId = window.setInterval(() => {
      void checkExpiry();
    }, 15_000);

    return () => {
      window.removeEventListener('pointerdown', onUserActivity);
      window.removeEventListener('mousemove', onUserActivity);
      window.removeEventListener('keydown', onUserActivity);
      window.removeEventListener('touchstart', onUserActivity);
      window.removeEventListener('scroll', onUserActivity);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(intervalId);
    };
  }, [notify, serverInitialized, state.currentUserId, wipeSharedBrowserCacheIfServerBacked]);

  // Automatically sync changes across open tabs/windows (e.g. Sales tab -> Boss tab)
  useEffect(() => {
    const onStorageSync = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY || !e.newValue) return;
      try {
        const incoming = JSON.parse(e.newValue) as Partial<PersistedData>;
        if (!incoming || !Array.isArray(incoming.staff)) return;
        setState((prev) => ({
          ...prev,
          roles: Array.isArray(incoming.roles) ? incoming.roles : prev.roles,
          offices: Array.isArray(incoming.offices) ? incoming.offices : prev.offices,
          staff: incoming.staff || prev.staff,
          attendance: Array.isArray(incoming.attendance) ? incoming.attendance : prev.attendance,
          activityLogs: Array.isArray(incoming.activityLogs)
            ? incoming.activityLogs
            : prev.activityLogs,
          vehicles: Array.isArray(incoming.vehicles) ? incoming.vehicles : prev.vehicles,
          sales: Array.isArray(incoming.sales) ? incoming.sales : prev.sales,
          expenses: Array.isArray(incoming.expenses) ? incoming.expenses : prev.expenses,
          itTickets: Array.isArray(incoming.itTickets) ? incoming.itTickets : prev.itTickets,
          appointments: Array.isArray(incoming.appointments)
            ? incoming.appointments
            : prev.appointments,
          officeTasks: Array.isArray(incoming.officeTasks)
            ? incoming.officeTasks
            : prev.officeTasks,
          leads: Array.isArray(incoming.leads) ? incoming.leads : prev.leads,
          visitors: Array.isArray(incoming.visitors) ? incoming.visitors : prev.visitors,
          itAssets: Array.isArray(incoming.itAssets) ? incoming.itAssets : prev.itAssets,
          recycleBin: Array.isArray(incoming.recycleBin) ? incoming.recycleBin : prev.recycleBin,
          garageJobs: Array.isArray(incoming.garageJobs) ? incoming.garageJobs : prev.garageJobs,
          dealFiles: Array.isArray(incoming.dealFiles) ? incoming.dealFiles : prev.dealFiles,
          reconciliations: Array.isArray(incoming.reconciliations)
            ? incoming.reconciliations
            : prev.reconciliations,
          afterSalesLogs: Array.isArray(incoming.afterSalesLogs)
            ? incoming.afterSalesLogs
            : prev.afterSalesLogs,
        }));
      } catch (err) {
        logWarn('StorageSync', 'Ignored malformed cross-tab storage update', err);
      }
    };
    window.addEventListener('storage', onStorageSync);
    return () => window.removeEventListener('storage', onStorageSync);
  }, []);

  const currentUser = useMemo(() => {
    if (!state.currentUserId) return null;
    const found = state.staff.find((s) => s.id === state.currentUserId) || null;
    if (found && found.status === 'Revoked') return null;
    return found;
  }, [state.currentUserId, state.staff]);

  const currentRole = useMemo(() => {
    if (!currentUser) return null;
    return state.roles.find((r) => r.id === currentUser.roleId) || null;
  }, [currentUser, state.roles]);

  const hasPermission = useCallback(
    (perm: PermissionKey) => {
      if (!currentRole) return false;
      return currentRole.permissions.includes(perm);
    },
    [currentRole]
  );

  const appendActivity = useCallback(
    (
      staffId: string,
      officeId: string,
      category: ActivityCategory,
      action: string,
      details: string
    ): ActivityLog => ({
      id: createId('log'),
      staffId,
      officeId,
      date: getLocalTodayIso(),
      time: getLocalTimeHm(),
      category,
      action,
      details,
    }),
    []
  );

  const initializeWorkspace = useCallback(
    async (input: {
      officeName: string;
      officeAddress: string;
      officeLat: number;
      officeLng: number;
      officeRadiusMeters: number;
      directorFullName: string;
      directorEmail: string;
      directorPhone: string;
      directorUsername?: string;
      directorPassword: string;
    }) => {
      if (state.staff.length > 0 || serverInitialized) {
        return { ok: false, message: 'Workspace is already initialized. Please sign in.' };
      }
      const pwCheck = validatePasswordStrength(input.directorPassword);
      if (!pwCheck.ok) {
        return { ok: false, message: pwCheck.reason };
      }
      try {
        const hashed = await hashPassword(input.directorPassword.trim());
        const officeId = createId('office');
        const directorId = createId('staff');
        const today = getLocalTodayIso();
        const cleanEmail = sanitizeText(input.directorEmail, 200).toLowerCase();
        const cleanUsername =
          sanitizeText(input.directorUsername || '', 80).toLowerCase() ||
          cleanEmail.split('@')[0] ||
          cleanEmail;
        const office: OfficeBranch = {
          id: officeId,
          name: sanitizeText(input.officeName, 120),
          address: sanitizeText(input.officeAddress, 240),
          lat: input.officeLat,
          lng: input.officeLng,
          radiusMeters: Math.max(15, Math.min(500, Math.round(input.officeRadiusMeters) || 80)),
          dailyCheckInCode: `OFFICE-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
          allowAuthorizedPcTerminal: true,
        };
        const director: StaffMember = {
          id: directorId,
          fullName: sanitizeText(input.directorFullName, 120),
          username: cleanUsername,
          roleId: 'role-boss',
          officeId,
          phone: sanitizeText(input.directorPhone, 30),
          email: cleanEmail,
          passwordHash: hashed,
          hasPassword: true,
          isPrimaryDirector: true,
          status: 'Active',
          joinedDate: today,
        };
        const log = appendActivity(
          directorId,
          officeId,
          'Access',
          'Workspace & Director account created',
          `Office: ${office.name} • Account: ${director.email}`
        );
        const coreRoles = createCoreRoles();
        const initialPersisted: PersistedData = {
          ...createEmptyDataset(),
          roles: coreRoles,
          offices: [office],
          staff: [director],
          activityLogs: [log],
          currentUserId: directorId,
        };

        // If same-origin backend server (e.g. Railway) is available, bootstrap server state & signed token
        const setupRes = await apiRequest<{
          ok?: boolean;
          token?: string;
          revision?: number;
        }>('', '/api/auth/setup', {
          method: 'POST',
          token: null,
          body: { state: { ...initialPersisted, currentUserId: null } },
          timeoutMs: 6000,
        });
        if (setupRes.ok && setupRes.data?.token) {
          setStoredServerToken(setupRes.data.token);
          serverRevisionRef.current =
            typeof setupRes.data.revision === 'number' ? setupRes.data.revision : 1;
          setServerInitialized(true);
          setCloudSyncStatus('synced');
          skipNextAutoPushRef.current = true;
        } else if (setupRes.status === 409) {
          setServerInitialized(true);
          return {
            ok: false,
            message: 'The office server is already initialized. Please sign in with your existing account.',
          };
        }

        writeActiveSession(directorId);
        setState(initialPersisted);
        notify({
          title: 'Workspace Ready',
          message: `Welcome, ${director.fullName}. Your office workspace is ready.`,
          tone: 'success',
        });
        return { ok: true };
      } catch (err) {
        logError('Setup', 'Failed to initialize workspace', err);
        return {
          ok: false,
          message:
            err instanceof Error
              ? err.message
              : 'Could not complete setup. Please try again.',
        };
      }
    },
    [appendActivity, notify, serverInitialized, state.staff.length]
  );

  const loginWithCredentials = useCallback(
    async (
      identifier: string,
      password: string,
      meta?: {
        honeypot?: string;
        turnstileToken?: string;
        challengeToken?: string;
        totpCode?: string;
      }
    ) => {
      const normalized = identifier.trim().toLowerCase();
      const fingerprint = await getDeviceFingerprint();

      // Invisible honeypot triggered by automated bot
      if (meta?.honeypot && meta.honeypot.trim().length > 0) {
        const lockedSeconds = forceDeviceLockout(fingerprint, normalized);
        logWarn('Auth', `Bot honeypot triggered from ${getDeviceSummaryLabel()}`);
        return {
          ok: false,
          reason: 'Access temporarily locked.',
          lockedSeconds,
        };
      }

      // Only enforce local browser throttle before server call when running offline (no server).
      // In server-backed mode, the server is the single source of truth so IT/Boss Unlock takes effect immediately!
      if (!serverInitialized) {
        const rateCheck = checkLoginRateLimit(normalized, fingerprint);
        if (!rateCheck.allowed) {
          return {
            ok: false,
            reason: `System locked after 4 incorrect password attempts. Try again in ${rateCheck.retryAfterMinutes} minute(s).`,
            lockedSeconds: rateCheck.retryAfterSeconds,
          };
        }
      }

      // 1. Try same-origin backend authentication first (20s timeout + automatic 1x retry for weak/fluctuating 3G)
      const loginPayload = meta?.challengeToken
        ? {
            challengeToken: meta.challengeToken,
            totpCode: (meta.totpCode || '').trim(),
            website: meta?.honeypot || '',
          }
        : {
            identifier: identifier.trim(),
            password: password.trim(),
            website: meta?.honeypot || '',
            turnstileToken: meta?.turnstileToken || undefined,
            totpCode: meta?.totpCode ? meta.totpCode.trim() : undefined,
          };

      let serverAuth = await apiRequest<{
        ok?: boolean;
        token?: string;
        userId?: string;
        retryAfterSeconds?: number;
        requiresTwoFactor?: boolean;
        challengeToken?: string;
        accountLabel?: string;
      }>('', '/api/auth/login', {
        method: 'POST',
        token: null,
        body: loginPayload,
        timeoutMs: 20_000,
      });

      // Automatic single retry on transient network drop / slow 3G timeout
      if (serverAuth.status === 0) {
        await new Promise((r) => window.setTimeout(r, 1200));
        serverAuth = await apiRequest<{
          ok?: boolean;
          token?: string;
          userId?: string;
          retryAfterSeconds?: number;
          requiresTwoFactor?: boolean;
          challengeToken?: string;
          accountLabel?: string;
        }>('', '/api/auth/login', {
          method: 'POST',
          token: null,
          body: loginPayload,
          timeoutMs: 20_000,
        });
      }

      if (serverAuth.ok && serverAuth.data?.requiresTwoFactor && serverAuth.data?.challengeToken) {
        return {
          ok: false,
          requiresTwoFactor: true,
          challengeToken: serverAuth.data.challengeToken,
          accountLabel: serverAuth.data.accountLabel,
        };
      }

      if (serverAuth.ok && serverAuth.data?.token && serverAuth.data?.userId) {
        setServerInitialized(true);
        setStoredServerToken(serverAuth.data.token);
        clearFailedLoginAttempts(normalized, fingerprint);
        let stateRes = await apiRequest<{
          state?:
            | {
                revision?: number;
                data?: Partial<PersistedData>;
                vaultDocuments?: Record<string, ExportedVaultDocument>;
              }
            | Partial<PersistedData>;
        }>('', '/api/state', { method: 'GET', token: serverAuth.data.token, timeoutMs: 20_000 });
        if (stateRes.status === 0) {
          await new Promise((r) => window.setTimeout(r, 1000));
          stateRes = await apiRequest<{
            state?:
              | {
                  revision?: number;
                  data?: Partial<PersistedData>;
                  vaultDocuments?: Record<string, ExportedVaultDocument>;
                }
              | Partial<PersistedData>;
          }>('', '/api/state', { method: 'GET', token: serverAuth.data.token, timeoutMs: 20_000 });
        }
        if (stateRes.ok && stateRes.data?.state) {
          const rawState = stateRes.data.state;
          const payload = (
            'data' in rawState && rawState.data ? rawState.data : rawState
          ) as Partial<PersistedData>;
          if (Array.isArray(payload.staff) && Array.isArray(payload.roles)) {
            if ('vaultDocuments' in rawState && rawState.vaultDocuments) {
              await importVaultDocuments(rawState.vaultDocuments);
            }
            if ('revision' in rawState && typeof rawState.revision === 'number') {
              serverRevisionRef.current = rawState.revision;
            }
            skipNextAutoPushRef.current = true;
            setCloudSyncStatus('synced');
            setCloudSyncError(null);
            const nextState = normalizePersistedData(payload, serverAuth.data.userId);
            writeActiveSession(serverAuth.data.userId);
            setState(nextState);
            const signedInUser = nextState.staff.find((s) => s.id === serverAuth.data?.userId);
            const role = nextState.roles.find((r) => r.id === signedInUser?.roleId);
            notify({
              title: `Welcome, ${signedInUser?.fullName || 'Staff'}`,
              message: `Signed in as ${role?.name || 'Staff'}.`,
              tone: 'success',
              recordInHistory: false,
            });
            return { ok: true };
          }
        }
        return {
          ok: false,
          reason:
            'Signed in, but weak internet interrupted loading your workspace. Tap Sign In again to continue.',
        };
      } else if (serverAuth.status === 401 || serverAuth.status === 403 || serverAuth.status === 429) {
        let lockedSeconds = serverAuth.data?.retryAfterSeconds;
        if (serverAuth.status === 429) {
          lockedSeconds = forceDeviceLockout(fingerprint, normalized, lockedSeconds);
        } else if (serverAuth.status === 401) {
          clearFailedLoginAttempts(normalized, fingerprint);
          lockedSeconds = 0;
        }
        return {
          ok: false,
          reason: serverAuth.error || 'Invalid username or password.',
          lockedSeconds,
        };
      } else if (serverAuth.status === 0 && (serverInitialized || state.staff.length === 0)) {
        // Weak or dropped internet: NEVER fall through to empty local list & NEVER deduct a login attempt!
        return {
          ok: false,
          reason:
            'Weak or unstable internet connection — could not reach the office server. Wait a moment and tap Sign In again (no attempt was deducted).',
        };
      } else if (serverAuth.status >= 500) {
        return {
          ok: false,
          reason:
            serverAuth.error ||
            'Office server is temporarily busy. Please try again in a few seconds.',
        };
      }

      // 2. Local verification (offline / local-first PWA mode)
      const compactPhone = identifier.replace(/\s+/g, '');
      const found = state.staff.find(
        (s) =>
          s.username?.toLowerCase() === normalized ||
          s.email.toLowerCase() === normalized ||
          s.email.split('@')[0].toLowerCase() === normalized ||
          s.phone.replace(/\s+/g, '') === compactPhone
      );

      if (!found) {
        const failInfo = recordFailedLoginAttempt(normalized, fingerprint);
        return {
          ok: false,
          reason: failInfo.lockedMinutes
            ? `System locked after 4 incorrect attempts. Try again in ${failInfo.lockedMinutes} minute(s).`
            : `Invalid username or password. (${failInfo.remainingAttempts} attempt(s) left before lock)`,
          lockedSeconds: failInfo.lockedSeconds,
        };
      }

      if (found.status === 'Revoked') {
        return {
          ok: false,
          reason:
            'Your access has been revoked by Management. Please contact the Director for assistance.',
        };
      }

      try {
        const check = await verifyPassword(password, found.passwordHash, found.pin);
        if (!check.valid) {
          const failInfo = recordFailedLoginAttempt(normalized, fingerprint);
          logWarn('Auth', `Failed login attempt for ${found.email} on ${getDeviceSummaryLabel()}`);
          if (failInfo.lockedSeconds) {
            const lockLog = appendActivity(
              found.id,
              found.officeId,
              'Access',
              `Account locked after 4 failed login attempts`,
              `Device: ${getDeviceSummaryLabel()}`
            );
            setState((prev) => ({
              ...prev,
              activityLogs: [lockLog, ...prev.activityLogs],
            }));
          }
          return {
            ok: false,
            reason: failInfo.lockedMinutes
              ? `System locked after 4 incorrect password attempts. Try again in ${failInfo.lockedMinutes} minute(s).`
              : `Invalid username or password. (${failInfo.remainingAttempts} attempt(s) left before lock)`,
            lockedSeconds: failInfo.lockedSeconds,
          };
        }

        clearFailedLoginAttempts(normalized, fingerprint);
        let upgradedHash = found.passwordHash;
        if (check.needsRehash) {
          upgradedHash = await hashPassword(password.trim());
        }

        writeActiveSession(found.id);
        setState((prev) => ({
          ...prev,
          currentUserId: found.id,
          staff: check.needsRehash
            ? prev.staff.map((s) =>
                s.id === found.id
                  ? { ...s, passwordHash: upgradedHash, hasPassword: true, pin: undefined }
                  : s
              )
            : prev.staff,
        }));
        const role = state.roles.find((r) => r.id === found.roleId);
        notify({
          title: `Welcome, ${found.fullName}`,
          message: `Signed in as ${role?.name || 'Staff'}.`,
          tone: 'success',
          recordInHistory: false,
        });
        return { ok: true };
      } catch (err) {
        logError('Auth', 'Password verification failed unexpectedly', err);
        return {
          ok: false,
          reason:
            err instanceof Error
              ? err.message
              : 'Unable to sign in right now. Please try again.',
        };
      }
    },
    [appendActivity, notify, serverInitialized, state.roles, state.staff]
  );

  const changeOwnPassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (!currentUser) {
        return { ok: false, message: 'You must be signed in to change your password.' };
      }
      const pwCheck = validatePasswordStrength(newPassword);
      if (!pwCheck.ok) {
        return { ok: false, message: pwCheck.reason || 'Choose a stronger password.' };
      }
      try {
        // Server-backed mode: verify & update password directly on the server (since passwordHash is intentionally stripped from browser state)
        if (serverInitialized || Boolean(getStoredServerToken())) {
          const res = await apiRequest<{
            ok?: boolean;
            message?: string;
            revision?: number;
            activityLog?: ActivityLog;
          }>('', '/api/auth/change-password', {
            method: 'POST',
            body: { currentPassword, newPassword: newPassword.trim() },
            timeoutMs: 12_000,
          });
          if (!res.ok) {
            return {
              ok: false,
              message: res.error || 'Current password is incorrect.',
            };
          }
          if (typeof res.data?.revision === 'number') {
            serverRevisionRef.current = res.data.revision;
          }
          skipNextAutoPushRef.current = true;
          const serverLog = res.data?.activityLog;
          setState((prev) => ({
            ...prev,
            staff: prev.staff.map((s) =>
              s.id === currentUser.id
                ? {
                    ...s,
                    hasPassword: true,
                    pin: undefined,
                    mustChangePassword: false,
                  }
                : s
            ),
            activityLogs: serverLog ? [serverLog, ...prev.activityLogs] : prev.activityLogs,
          }));
          notify({
            title: 'Password Updated',
            message: 'Your new private password has been saved.',
            tone: 'success',
            recordInHistory: false,
          });
          return { ok: true, message: res.data?.message || 'Password updated successfully.' };
        }

        // Pure local offline fallback (no backend server)
        const check = await verifyPassword(currentPassword, currentUser.passwordHash, currentUser.pin);
        if (!check.valid) {
          return { ok: false, message: 'Current password is incorrect.' };
        }
        const nextHash = await hashPassword(newPassword.trim());
        const log = appendActivity(
          currentUser.id,
          currentUser.officeId,
          'Access',
          `${currentUser.fullName} updated their login password`,
          'Password updated'
        );
        setState((prev) => ({
          ...prev,
          staff: prev.staff.map((s) =>
            s.id === currentUser.id
              ? {
                  ...s,
                  passwordHash: nextHash,
                  hasPassword: true,
                  pin: undefined,
                  mustChangePassword: false,
                }
              : s
          ),
          activityLogs: [log, ...prev.activityLogs],
        }));
        notify({
          title: 'Password Updated',
          message: 'Your new password has been saved.',
          tone: 'success',
          recordInHistory: false,
        });
        return { ok: true, message: 'Password updated successfully.' };
      } catch (err) {
        logError('Auth', 'Failed to update user password', err);
        return { ok: false, message: 'Could not update password. Please try again.' };
      }
    },
    [appendActivity, currentUser, notify, serverInitialized]
  );

  const requestPasswordReset = useCallback(
    async (identifier: string, honeypot?: string) => {
      const cleanId = identifier.trim();
      if (!cleanId) {
        return { ok: false, message: 'Enter your username, email, or phone number.' };
      }

      // Server-backed mode: submit directly to rate-limited anti-enumeration server endpoint (works on wiped shared PCs)
      if (serverInitialized) {
        const res = await apiRequest<{ ok?: boolean; message?: string }>(
          '',
          '/api/auth/request-reset',
          {
            method: 'POST',
            token: null,
            body: { identifier: cleanId, website: honeypot || '' },
            timeoutMs: 8000,
          }
        );
        if (res.ok) {
          return {
            ok: true,
            message:
              res.data?.message ||
              'If an active account matches those details, a password reset request has been sent to IT Support.',
          };
        }
        if (res.status !== 0) {
          return {
            ok: false,
            message: res.error || 'Could not submit reset request right now.',
          };
        }
      }

      const normalized = cleanId.toLowerCase();
      const compactPhone = cleanId.replace(/\s+/g, '');
      const found = state.staff.find(
        (s) =>
          s.username?.toLowerCase() === normalized ||
          s.email.toLowerCase() === normalized ||
          s.email.split('@')[0].toLowerCase() === normalized ||
          s.phone.replace(/\s+/g, '') === compactPhone
      );

      if (!found) {
        return {
          ok: false,
          message: 'No staff account found with that username, email, or phone.',
        };
      }

      if (found.status === 'Revoked') {
        return {
          ok: false,
          message: 'This account is deactivated. Please contact Management.',
        };
      }

      const role = state.roles.find((r) => r.id === found.roleId);
      const nowTime = getLocalTimeHm();
      const ticket: ItTicket = {
        id: createId('it'),
        date: getLocalTodayIso(),
        officeId: found.officeId,
        createdByStaffId: found.id,
        deviceOrTopic: `Password Reset Request: ${found.fullName}`,
        status: 'Open',
        note: `${role?.name || 'Staff'} (${found.username || found.email}) requested a password reset at ${nowTime}.`,
      };
      const log = appendActivity(
        found.id,
        found.officeId,
        'Access',
        `Requested password reset from IT Support`,
        `Account: ${found.username || found.email}`
      );

      setState((prev) => ({
        ...prev,
        staff: prev.staff.map((s) =>
          s.id === found.id
            ? { ...s, passwordResetRequestedAt: `${getLocalTodayIso()} ${nowTime}` }
            : s
        ),
        itTickets: [ticket, ...prev.itTickets],
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: 'Password Reset Requested',
        message: `${found.fullName} requested an IT password reset.`,
        tone: 'info',
      });

      return {
        ok: true,
        message: `Reset request sent to IT Support for ${found.fullName}. Contact IT to receive your new password.`,
      };
    },
    [appendActivity, notify, serverInitialized, state.roles, state.staff]
  );

  const resetStaffPassword = useCallback(
    async (staffId: string, newPassword: string) => {
      if (!currentUser || (!hasPermission('manage_it_assets') && !hasPermission('manage_staff_access'))) {
        return { ok: false, message: 'You do not have permission to reset staff passwords.' };
      }
      const target = state.staff.find((s) => s.id === staffId);
      if (!target) return { ok: false, message: 'Staff member not found.' };
      if (target.isPrimaryDirector && currentUser.id !== target.id) {
        return { ok: false, message: 'Primary Director password cannot be reset by another account.' };
      }
      const pwCheck = validatePasswordStrength(newPassword);
      if (!pwCheck.ok) {
        notify({
          title: 'Weak Password Rejected',
          message: pwCheck.reason || 'Choose a stronger password.',
          tone: 'warning',
        });
        return { ok: false, message: pwCheck.reason || 'Weak password.' };
      }
      try {
        // Server-backed mode: reset password & unlock account directly on PostgreSQL via dedicated endpoint
        if (serverInitialized || Boolean(getStoredServerToken())) {
          const res = await apiRequest<{
            ok?: boolean;
            message?: string;
            revision?: number;
            activityLog?: ActivityLog;
          }>('', '/api/admin/staff/reset-password', {
            method: 'POST',
            body: { staffId, newPassword: newPassword.trim() },
            timeoutMs: 12_000,
          });
          if (!res.ok) {
            return { ok: false, message: res.error || 'Could not reset password on server.' };
          }
          if (typeof res.data?.revision === 'number') {
            serverRevisionRef.current = res.data.revision;
          }
          skipNextAutoPushRef.current = true;
          const serverLog = res.data?.activityLog;
          setState((prev) => ({
            ...prev,
            staff: prev.staff.map((s) =>
              s.id === staffId
                ? {
                    ...s,
                    hasPassword: true,
                    pin: undefined,
                    passwordHash: undefined,
                    mustChangePassword: true,
                    passwordResetRequestedAt: undefined,
                  }
                : s
            ),
            itTickets: prev.itTickets.map((t) =>
              t.createdByStaffId === staffId &&
              t.deviceOrTopic.startsWith('Password Reset Request:')
                ? { ...t, status: 'Resolved' }
                : t
            ),
            activityLogs: serverLog ? [serverLog, ...prev.activityLogs] : prev.activityLogs,
          }));
          clearFailedLoginAttempts(target.email);
          if (target.username) clearFailedLoginAttempts(target.username);
          notify({
            title: 'Password Reset & Unlocked',
            message:
              res.data?.message ||
              `New temporary password saved for ${target.fullName}. Share securely once.`,
            tone: 'success',
            recordInHistory: false,
          });
          return { ok: true, message: res.data?.message || 'Password reset saved.' };
        }

        const nextHash = await hashPassword(newPassword.trim());
        const log = appendActivity(
          currentUser.id,
          target.officeId,
          'Access',
          `Reset login password for ${target.fullName}`,
          `Account (${target.username || target.email}) unlocked with temporary password`
        );
        setState((prev) => ({
          ...prev,
          staff: prev.staff.map((s) =>
            s.id === staffId
              ? {
                  ...s,
                  passwordHash: nextHash,
                  passwordUpdatedAt: Date.now(),
                  hasPassword: true,
                  pin: undefined,
                  mustChangePassword: true,
                  passwordResetRequestedAt: undefined,
                }
              : s
          ),
          itTickets: prev.itTickets.map((t) =>
            t.createdByStaffId === staffId &&
            t.deviceOrTopic.startsWith('Password Reset Request:')
              ? { ...t, status: 'Resolved' }
              : t
          ),
          activityLogs: [log, ...prev.activityLogs],
        }));
        clearFailedLoginAttempts(target.email);
        if (target.username) clearFailedLoginAttempts(target.username);
        notify({
          title: 'Password Reset Complete',
          message: `New temporary password saved for ${target.fullName}. Share securely once.`,
          tone: 'success',
          recordInHistory: false,
        });
        return { ok: true, message: 'Password reset saved.' };
      } catch (err) {
        logError('Auth', 'Failed to hash reset password', err);
        return { ok: false, message: 'Could not save new password. Please retry.' };
      }
    },
    [appendActivity, currentUser, hasPermission, notify, serverInitialized, state.staff]
  );

  const startTwoFactorSetup = useCallback(async () => {
    if (!currentUser || currentUser.roleId === 'role-boss' || currentUser.isPrimaryDirector) {
      return {
        ok: false,
        message: 'Two-factor authentication is not used on Director accounts.',
      };
    }
    const res = await apiRequest<{
      ok?: boolean;
      secret?: string;
      otpauthUri?: string;
      setupToken?: string;
    }>('', '/api/auth/2fa/setup', { method: 'POST', body: {} });
    if (!res.ok || !res.data?.secret || !res.data?.setupToken) {
      return { ok: false, message: res.error || 'Could not start authenticator setup.' };
    }
    return {
      ok: true,
      secret: res.data.secret,
      otpauthUri: res.data.otpauthUri,
      setupToken: res.data.setupToken,
    };
  }, [currentUser]);

  const confirmTwoFactorEnable = useCallback(
    async (setupToken: string, code: string) => {
      if (!currentUser || currentUser.roleId === 'role-boss' || currentUser.isPrimaryDirector) {
        return { ok: false, message: 'Two-factor authentication is not used on Director accounts.' };
      }
      const res = await apiRequest<{ ok?: boolean; recoveryCodes?: string[]; revision?: number }>(
        '',
        '/api/auth/2fa/enable',
        { method: 'POST', body: { setupToken, code } }
      );
      if (!res.ok) {
        return { ok: false, message: res.error || 'Invalid authenticator code.' };
      }
      if (typeof res.data?.revision === 'number') {
        serverRevisionRef.current = res.data.revision;
      }
      skipNextAutoPushRef.current = true;
      setState((prev) => ({
        ...prev,
        staff: prev.staff.map((s) =>
          s.id === currentUser.id ? { ...s, totpEnabled: true } : s
        ),
      }));
      notify({
        title: 'Two-Factor Authentication Enabled',
        message: 'Save your recovery codes in a safe place.',
        tone: 'success',
        recordInHistory: false,
      });
      return { ok: true, recoveryCodes: res.data?.recoveryCodes || [] };
    },
    [currentUser, notify]
  );

  const disableTwoFactor = useCallback(
    async (password: string, code: string) => {
      if (!currentUser) return { ok: false, message: 'Not signed in.' };
      const res = await apiRequest<{ ok?: boolean; revision?: number }>('', '/api/auth/2fa/disable', {
        method: 'POST',
        body: { password, code },
      });
      if (!res.ok) {
        return { ok: false, message: res.error || 'Could not disable 2FA.' };
      }
      if (typeof res.data?.revision === 'number') {
        serverRevisionRef.current = res.data.revision;
      }
      skipNextAutoPushRef.current = true;
      setState((prev) => ({
        ...prev,
        staff: prev.staff.map((s) =>
          s.id === currentUser.id ? { ...s, totpEnabled: false } : s
        ),
      }));
      notify({
        title: 'Two-Factor Authentication Disabled',
        message: 'Your account now signs in with password only.',
        tone: 'info',
        recordInHistory: false,
      });
      return { ok: true };
    },
    [currentUser, notify]
  );

  const logout = useCallback(() => {
    const token = getStoredServerToken();
    if (token) {
      void apiRequest('', '/api/auth/logout', { method: 'POST', token }).catch((err) => {
        logWarn('Auth', 'Server logout notification failed', err);
      });
    }
    setStoredServerToken(null);
    clearActiveSession();
    wipeSharedBrowserCacheIfServerBacked();
    setState((prev) =>
      serverInitialized
        ? { ...createEmptyDataset(), currentUserId: null }
        : { ...prev, currentUserId: null }
    );
    notify({
      title: 'Signed Out',
      message: 'Your session was closed safely.',
      tone: 'info',
      recordInHistory: false,
    });
  }, [notify, serverInitialized, wipeSharedBrowserCacheIfServerBacked]);

  const recordCheckIn = useCallback(
    async ({
      officeId,
      distanceMeters,
      lat,
      lng,
      accuracyMeters,
      verificationMethod,
    }: {
      officeId: string;
      distanceMeters: number;
      lat?: number;
      lng?: number;
      accuracyMeters?: number;
      verificationMethod: AttendanceRecord['verificationMethod'];
    }) => {
      if (!currentUser) {
        return { ok: false, message: 'Please sign in first to record attendance.' };
      }

      const office = state.offices.find((o) => o.id === officeId);
      if (!office) {
        return { ok: false, message: 'Selected office branch could not be found.' };
      }

      // Authoritative server-side geofence & server-clock check-in when server-connected
      if (serverInitialized || Boolean(getStoredServerToken())) {
        const res = await apiRequest<{
          ok?: boolean;
          alreadyCheckedIn?: boolean;
          record?: AttendanceRecord;
          log?: ActivityLog;
          revision?: number;
          message?: string;
        }>('', '/api/attendance/check-in', {
          method: 'POST',
          body: {
            officeId: office.id,
            lat,
            lng,
            accuracyMeters,
            verificationMethod,
          },
          timeoutMs: 10_000,
        });

        if (res.ok && res.data?.record) {
          if (typeof res.data.revision === 'number') {
            serverRevisionRef.current = res.data.revision;
          }
          const serverRec = res.data.record;
          const serverLog = res.data.log;
          if (!res.data.alreadyCheckedIn) {
            skipNextAutoPushRef.current = true;
            setState((prev) => ({
              ...prev,
              attendance: prev.attendance.some((a) => a.id === serverRec.id)
                ? prev.attendance
                : [serverRec, ...prev.attendance],
              activityLogs: serverLog ? [serverLog, ...prev.activityLogs] : prev.activityLogs,
            }));
          }
          notify({
            title: res.data.alreadyCheckedIn ? 'Already Signed In Today' : 'Attendance Recorded',
            message:
              res.data.message ||
              `Checked in at ${office.name} (${serverRec.checkInTime}).`,
            tone: res.data.alreadyCheckedIn ? 'info' : 'success',
          });
          return {
            ok: true,
            message: res.data.message || `Checked in at ${serverRec.checkInTime}.`,
          };
        }

        if (res.status !== 0) {
          const msg =
            res.error ||
            `You are outside the authorized ${office.radiusMeters}m area for ${office.name}.`;
          notify({
            title: 'Check-In Rejected',
            message: msg,
            tone: 'danger',
          });
          return { ok: false, message: msg };
        }
      }

      if (
        verificationMethod !== 'Authorized Office PC' &&
        distanceMeters > office.radiusMeters
      ) {
        notify({
          title: 'Invalid Check-In Location',
          message: `You are outside the authorized ${office.radiusMeters}m area for ${office.name}. Please sign in from the yard.`,
          tone: 'danger',
        });
        return {
          ok: false,
          message: `You are outside the authorized ${office.radiusMeters}m area for ${office.name}.`,
        };
      }

      const today = getLocalTodayIso();
      const time = getLocalTimeHm();
      const alreadyToday = state.attendance.find(
        (a) => a.staffId === currentUser.id && a.date === today
      );
      if (alreadyToday) {
        notify({
          title: 'Already Signed In Today',
          message: `You already checked in at ${alreadyToday.checkInTime}.`,
          tone: 'info',
        });
        return {
          ok: true,
          message: `Already checked in at ${alreadyToday.checkInTime}.`,
        };
      }

      const [hh, mm] = time.split(':').map(Number);
      const isLate = hh > 9 || (hh === 9 && mm > 0);
      const record: AttendanceRecord = {
        id: createId('att'),
        staffId: currentUser.id,
        officeId: office.id,
        date: today,
        checkInTime: time,
        distanceMeters,
        verificationMethod,
        status: isLate ? 'Late' : 'Present',
      };

      const log = appendActivity(
        currentUser.id,
        office.id,
        'Attendance',
        `Checked in at ${office.name}${isLate ? ' (Late)' : ''}`,
        `Verified via ${verificationMethod} (${distanceMeters}m from office pin)`
      );

      setState((prev) => ({
        ...prev,
        attendance: [record, ...prev.attendance],
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: 'Attendance Recorded',
        message: `Checked in at ${office.name} (${distanceMeters}m).`,
        tone: 'success',
      });

      return { ok: true, message: `Checked in at ${time} (${distanceMeters}m).` };
    },
    [appendActivity, currentUser, notify, serverInitialized, state.attendance, state.offices]
  );

  const recordCheckOut = useCallback(async () => {
    if (!currentUser) return;

    if (serverInitialized || Boolean(getStoredServerToken())) {
      const res = await apiRequest<{
        ok?: boolean;
        record?: AttendanceRecord;
        revision?: number;
      }>('', '/api/attendance/check-out', {
        method: 'POST',
        body: {},
        timeoutMs: 10_000,
      });
      if (res.ok && res.data?.record) {
        if (typeof res.data.revision === 'number') {
          serverRevisionRef.current = res.data.revision;
        }
        const updated = res.data.record;
        skipNextAutoPushRef.current = true;
        setState((prev) => ({
          ...prev,
          attendance: prev.attendance.map((a) => (a.id === updated.id ? updated : a)),
        }));
        notify({
          title: 'Shift Signed Out',
          message: `Check-out time saved at ${updated.checkOutTime}.`,
          tone: 'success',
        });
        return;
      }
      if (res.status !== 0) {
        notify({
          title: 'Sign-Out Failed',
          message: res.error || 'Could not record sign-out.',
          tone: 'warning',
        });
        return;
      }
    }

    const today = getLocalTodayIso();
    const time = getLocalTimeHm();
    const existing = state.attendance.find(
      (a) => a.staffId === currentUser.id && a.date === today
    );
    if (!existing) {
      notify({
        title: 'Check-In Required First',
        message: 'Please record your morning check-in before signing out.',
        tone: 'warning',
      });
      return;
    }

    const log = appendActivity(
      currentUser.id,
      existing.officeId,
      'Attendance',
      'Signed out for the day',
      `Shift ended at ${time}`
    );

    setState((prev) => ({
      ...prev,
      attendance: prev.attendance.map((a) =>
        a.id === existing.id ? { ...a, checkOutTime: time } : a
      ),
      activityLogs: [log, ...prev.activityLogs],
    }));

    notify({
      title: 'Shift Signed Out',
      message: `Check-out time saved at ${time}.`,
      tone: 'success',
    });
  }, [appendActivity, currentUser, notify, serverInitialized, state.attendance]);

  const addStaffMember = useCallback(
    async (input: {
      fullName: string;
      username?: string;
      deskLabel?: string;
      roleId: string;
      officeId: string;
      phone: string;
      email: string;
      pin?: string;
    }): Promise<{ staff: StaffMember; issuedPassword: string } | null> => {
      if (
        !currentUser ||
        (!hasPermission('manage_staff_access') && !hasPermission('manage_it_assets'))
      ) {
        notify({
          title: 'Access Denied',
          message: 'You do not have permission to create staff accounts.',
          tone: 'danger',
        });
        return null;
      }
      const cleanName = sanitizeText(input.fullName, 120);
      if (!cleanName) {
        notify({ title: 'Missing Name', message: 'Enter employee full name.', tone: 'warning' });
        return null;
      }
      const cleanPhone = sanitizeText(input.phone, 30);
      const compactPhone = cleanPhone.replace(/\s+/g, '');
      const rawEmail = sanitizeText(input.email, 200).toLowerCase();
      const fallbackSlug = cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '.')
        .replace(/^\.+|\.+$/g, '');
      const cleanUsername = (
        sanitizeText(input.username || '', 80) ||
        rawEmail ||
        compactPhone ||
        fallbackSlug ||
        'staff'
      ).toLowerCase();
      const cleanEmail = rawEmail || `${fallbackSlug || 'staff'}@bingwamagari.co.tz`;
      const duplicate = state.staff.find((s) => {
        const existingUsername = (s.username || s.email.split('@')[0]).toLowerCase();
        const existingEmail = s.email.toLowerCase();
        return (
          existingUsername === cleanUsername ||
          existingEmail === cleanEmail ||
          existingEmail === cleanUsername
        );
      });
      if (duplicate) {
        notify({
          title: 'Duplicate Login Account',
          message: `Username or email is already assigned to ${duplicate.fullName}. Use a unique email or phone number.`,
          tone: 'warning',
        });
        return null;
      }

      const issuedPassword = input.pin?.trim() || generateStrongPassword(12);
      const pwCheck = validatePasswordStrength(issuedPassword);
      if (!pwCheck.ok) {
        notify({
          title: 'Weak Password Rejected',
          message: pwCheck.reason || 'Choose a stronger password (min 8 chars, letters + numbers).',
          tone: 'warning',
        });
        return null;
      }

      try {
        const resolvedOfficeId = input.officeId || state.offices[0]?.id || '';
        const role = state.roles.find((r) => r.id === input.roleId);

        // Server-backed mode: commit new staff account directly to PostgreSQL via POST /api/admin/staff/create
        // BEFORE showing credentials, so new users can ALWAYS log in immediately (even when created by IT Support)!
        if (serverInitialized || Boolean(getStoredServerToken())) {
          const res = await apiRequest<{
            ok?: boolean;
            staff?: StaffMember;
            activityLog?: ActivityLog;
            revision?: number;
          }>('', '/api/admin/staff/create', {
            method: 'POST',
            body: {
              fullName: cleanName,
              username: cleanUsername,
              deskLabel: sanitizeText(input.deskLabel || '', 80),
              roleId: input.roleId,
              officeId: resolvedOfficeId,
              phone: cleanPhone,
              email: cleanEmail,
              password: issuedPassword,
            },
            timeoutMs: 18_000,
          });
          if (!res.ok || !res.data?.staff) {
            notify({
              title: 'Account Creation Failed',
              message:
                res.error ||
                'Could not save new staff account to the server. Check your internet and try again.',
              tone: 'danger',
            });
            return null;
          }
          if (typeof res.data.revision === 'number') {
            serverRevisionRef.current = res.data.revision;
          }
          skipNextAutoPushRef.current = true;
          const savedStaff = res.data.staff;
          const serverLog = res.data.activityLog;
          setState((prev) => ({
            ...prev,
            staff: [savedStaff, ...prev.staff.filter((s) => s.id !== savedStaff.id)],
            activityLogs: serverLog ? [serverLog, ...prev.activityLogs] : prev.activityLogs,
          }));
          notify({
            title: 'Staff Account Created & Saved',
            message: `${savedStaff.fullName} saved to database (${role?.name || 'Staff'}). Copy the login details from the banner.`,
            tone: 'success',
            recordInHistory: false,
          });
          return { staff: savedStaff, issuedPassword };
        }

        const passwordHash = await hashPassword(issuedPassword);
        const existingSalesCount = state.staff.filter((s) => s.roleId === 'role-sales').length;
        const existingInspectorCount = state.staff.filter(
          (s) => s.roleId === 'role-operations'
        ).length;
        const autoDeskLabel =
          sanitizeText(input.deskLabel || '', 80) ||
          (input.roleId === 'role-sales'
            ? `Sales Desk ${existingSalesCount + 1}`
            : input.roleId === 'role-operations'
            ? `Inspector ${existingInspectorCount + 1}`
            : undefined);

        const newStaff: StaffMember = {
          id: createId('staff'),
          fullName: cleanName,
          username: cleanUsername,
          deskLabel: autoDeskLabel,
          roleId: input.roleId,
          officeId: resolvedOfficeId,
          phone: cleanPhone,
          email: cleanEmail,
          passwordHash,
          passwordUpdatedAt: Date.now(),
          hasPassword: true,
          mustChangePassword: true,
          status: 'Active',
          joinedDate: getLocalTodayIso(),
        };
        const log = appendActivity(
          currentUser.id,
          resolvedOfficeId,
          'Access',
          `Added staff member ${newStaff.fullName}`,
          `Role: ${autoDeskLabel || role?.name || 'Staff'} • Login: ${newStaff.username}`
        );
        setState((prev) => ({
          ...prev,
          staff: [newStaff, ...prev.staff],
          activityLogs: [log, ...prev.activityLogs],
        }));
        notify({
          title: 'Staff Account Created',
          message: `${newStaff.fullName} added (${role?.name || 'Staff'}). Copy the one-time login details from the banner.`,
          tone: 'success',
          recordInHistory: false,
        });
        return { staff: newStaff, issuedPassword };
      } catch (err) {
        logError('Staff', 'Failed to create staff account', err);
        notify({
          title: 'Account Creation Failed',
          message: 'Could not create staff account. Please try again.',
          tone: 'danger',
        });
        return null;
      }
    },
    [appendActivity, currentUser, hasPermission, notify, serverInitialized, state.offices, state.roles, state.staff]
  );

  const updateStaffMember = useCallback(
    (input: {
      staffId: string;
      fullName: string;
      roleId: string;
      phone: string;
      email: string;
      deskLabel?: string;
    }) => {
      if (!currentUser) return { ok: false, message: 'Sign in required.' };
      const target = state.staff.find((s) => s.id === input.staffId);
      if (!target) return { ok: false, message: 'Staff member not found.' };
      const cleanName = input.fullName.trim();
      const cleanEmail = input.email.trim().toLowerCase();
      const cleanPhone = input.phone.trim();
      if (!cleanName || (!cleanEmail && !cleanPhone)) {
        return { ok: false, message: 'Full name and email or phone are required.' };
      }
      const conflict = state.staff.find(
        (s) =>
          s.id !== input.staffId &&
          cleanEmail &&
          s.email.toLowerCase() === cleanEmail
      );
      if (conflict) {
        notify({
          title: 'Duplicate Email',
          message: `Email ${cleanEmail} is already used by ${conflict.fullName}.`,
          tone: 'warning',
        });
        return { ok: false, message: `Email already used by ${conflict.fullName}.` };
      }
      const nextRole = state.roles.find((r) => r.id === input.roleId);
      const log = appendActivity(
        currentUser.id,
        target.officeId,
        'Access',
        `Updated profile for ${cleanName}`,
        `Role: ${nextRole?.name || target.roleId} • Phone: ${cleanPhone || '—'}`
      );
      setState((prev) => ({
        ...prev,
        staff: prev.staff.map((s) =>
          s.id === input.staffId
            ? {
                ...s,
                fullName: cleanName,
                roleId: s.isPrimaryDirector ? s.roleId : input.roleId,
                phone: cleanPhone,
                email: cleanEmail || s.email,
                deskLabel: input.deskLabel?.trim() || undefined,
              }
            : s
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Staff Profile Updated',
        message: `${cleanName} (${nextRole?.name || 'Staff'}) updated cleanly.`,
        tone: 'success',
      });
      return { ok: true, message: 'Updated.' };
    },
    [appendActivity, currentUser, notify, state.roles, state.staff]
  );

  const revokeStaffMember = useCallback(
    ({
      staffId,
      reason,
      reassignToStaffId,
    }: {
      staffId: string;
      reason: string;
      reassignToStaffId?: string;
    }) => {
      if (!currentUser) return;
      if (staffId === currentUser.id) {
        notify({
          title: 'Action Protected',
          message: 'Director account cannot revoke its own active session.',
          tone: 'warning',
        });
        return;
      }

      const target = state.staff.find((s) => s.id === staffId);
      if (!target) return;
      if (target.isPrimaryDirector) {
        notify({
          title: 'Action Protected',
          message: 'Primary Director account cannot be revoked.',
          tone: 'warning',
        });
        return;
      }

      const today = getLocalTodayIso();
      const recipient = reassignToStaffId
        ? state.staff.find((s) => s.id === reassignToStaffId)
        : undefined;

      const log = appendActivity(
        currentUser.id,
        target.officeId,
        'Access',
        `Revoked access for ${target.fullName}`,
        `${reason || 'Employment terminated'}${
          recipient ? ` • Active deals, leads & tasks reassigned to ${recipient.fullName}` : ''
        }`
      );
      const stamp = `${today} ${getLocalTimeHm()}`;

      setState((prev) => ({
        ...prev,
        staff: prev.staff.map((s) =>
          s.id === staffId
            ? {
                ...s,
                status: 'Revoked',
                revokedDate: today,
                revokedReason: reason.trim() || 'Access revoked by Director',
              }
            : s
        ),
        // Preserve original historical completed sales credit; only reassign ongoing unpaid Lipa Polepole follow-ups
        sales: reassignToStaffId
          ? prev.sales.map((sale) => {
              if (sale.salesStaffId !== staffId) return sale;
              const paid = sale.payments.reduce((acc, p) => acc + p.amountTzs, 0);
              const isOngoingLipa =
                sale.paymentType === 'Lipa Polepole' &&
                sale.approvalStatus !== 'Declined' &&
                paid < sale.totalPriceTzs;
              if (!isOngoingLipa) return sale;
              return {
                ...sale,
                originalSalesStaffId: sale.originalSalesStaffId || sale.salesStaffId,
                salesStaffId: reassignToStaffId,
              };
            })
          : prev.sales,
        // Return any keys held by revoked staff to Office Key Vault & reassign active vehicle ownership
        vehicles: prev.vehicles.map((veh) => {
          const resetKey = veh.keyHolderStaffId === staffId;
          const reassignSales = Boolean(reassignToStaffId && veh.assignedSalesId === staffId);
          if (!resetKey && !reassignSales) return veh;
          return {
            ...veh,
            assignedSalesId: reassignSales ? reassignToStaffId : veh.assignedSalesId,
            keyHolderStaffId: resetKey ? undefined : veh.keyHolderStaffId,
            keyHolderName: resetKey ? 'Office Key Vault (Returned on Revoke)' : veh.keyHolderName,
            keyUpdatedAt: resetKey ? stamp : veh.keyUpdatedAt,
          };
        }),
        // Reassign open Deal Pipeline / Buy-In files so active deals are never trapped
        dealFiles:
          reassignToStaffId && recipient
            ? (prev.dealFiles || []).map((d) => {
                if (d.stage === 'Completed' || d.stage === 'Deal Failed') return d;
                const reassignSalesDesk = d.assignedSalesStaffId === staffId;
                const reassignInspector = d.inspectorStaffId === staffId;
                if (!reassignSalesDesk && !reassignInspector) return d;
                return {
                  ...d,
                  assignedSalesStaffId: reassignSalesDesk
                    ? recipient.id
                    : d.assignedSalesStaffId,
                  assignedDeskLabel: reassignSalesDesk
                    ? recipient.deskLabel || recipient.fullName
                    : d.assignedDeskLabel,
                  inspectorStaffId: reassignInspector ? recipient.id : d.inspectorStaffId,
                  assignedInspectorLabel: reassignInspector
                    ? recipient.deskLabel || recipient.fullName
                    : d.assignedInspectorLabel,
                  history: [
                    ...d.history,
                    {
                      stage: d.stage,
                      actorName: currentUser.fullName,
                      actorRole: 'Director / Boss',
                      timestamp: stamp,
                      note: `Reassigned from ${target.fullName} (revoked) to ${recipient.fullName}.`,
                    },
                  ],
                };
              })
            : prev.dealFiles,
        leads: reassignToStaffId
          ? prev.leads.map((l) =>
              l.salesStaffId === staffId && l.status !== 'Won' && l.status !== 'Lost'
                ? { ...l, salesStaffId: reassignToStaffId }
                : l
            )
          : prev.leads,
        appointments: reassignToStaffId
          ? prev.appointments.map((a) =>
              a.assignedStaffId === staffId && a.status === 'Scheduled'
                ? { ...a, assignedStaffId: reassignToStaffId }
                : a
            )
          : prev.appointments,
        officeTasks: reassignToStaffId
          ? prev.officeTasks.map((t) =>
              t.assignedToStaffId === staffId && t.status === 'Pending'
                ? { ...t, assignedToStaffId: reassignToStaffId }
                : t
            )
          : prev.officeTasks,
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: 'Staff Access Revoked',
        message: `${target.fullName} is blocked immediately. All historical logs remain intact.`,
        tone: 'danger',
      });
    },
    [appendActivity, currentUser, notify, state.staff]
  );

  const restoreStaffMember = useCallback(
    (staffId: string) => {
      if (!currentUser) return;
      const target = state.staff.find((s) => s.id === staffId);
      if (!target) return;

      const log = appendActivity(
        currentUser.id,
        target.officeId,
        'Access',
        `Restored access for ${target.fullName}`,
        'Staff account reactivated by Director'
      );
      setState((prev) => ({
        ...prev,
        staff: prev.staff.map((s) =>
          s.id === staffId
            ? { ...s, status: 'Active', revokedDate: undefined, revokedReason: undefined }
            : s
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Access Restored',
        message: `${target.fullName} can sign in again.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.staff]
  );

  const addRoleDefinition = useCallback(
    (input: {
      name: string;
      department: string;
      description: string;
      permissions: PermissionKey[];
    }): RoleDefinition | null => {
      if (!currentUser) return null;
      const newRole: RoleDefinition = {
        id: createId('role'),
        name: input.name.trim(),
        department: input.department.trim(),
        description: input.description.trim() || 'Custom office role',
        isCore: false,
        permissions: input.permissions.includes('view_dashboard')
          ? input.permissions
          : ['view_dashboard', ...input.permissions],
      };

      const log = appendActivity(
        currentUser.id,
        currentUser.officeId,
        'Access',
        `Created role ${newRole.name} (${newRole.department})`,
        `Granted ${newRole.permissions.length} permission rules`
      );
      setState((prev) => ({
        ...prev,
        roles: [...prev.roles, newRole],
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Department Role Added',
        message: `${newRole.name} is ready for staff assignment.`,
        tone: 'success',
      });
      return newRole;
    },
    [appendActivity, currentUser, notify]
  );

  const toggleRolePermission = useCallback(
    (roleId: string, permission: PermissionKey) => {
      if (!currentUser) return;
      if (roleId === 'role-boss') {
        notify({
          title: 'Director Permissions Locked',
          message: 'Director retains core authority across operations and reports.',
          tone: 'info',
        });
        return;
      }
      if (
        roleId === 'role-it' &&
        (permission === 'manage_office_settings' || permission === 'manage_it_assets')
      ) {
        notify({
          title: 'Core IT Permission Protected',
          message: 'Office Settings and IT Support access are locked on IT Support to prevent permanent lockout.',
          tone: 'warning',
        });
        return;
      }

      const targetRole = state.roles.find((r) => r.id === roleId);
      if (
        targetRole &&
        permission === 'manage_office_settings' &&
        targetRole.permissions.includes('manage_office_settings')
      ) {
        const otherSettingsHolders = state.roles.filter(
          (r) => r.id !== roleId && r.permissions.includes('manage_office_settings')
        );
        if (otherSettingsHolders.length === 0) {
          notify({
            title: 'Lockout Prevented',
            message: 'At least one role must keep Office Settings access.',
            tone: 'warning',
          });
          return;
        }
      }

      setState((prev) => ({
        ...prev,
        roles: prev.roles.map((role) => {
          if (role.id !== roleId) return role;
          const exists = role.permissions.includes(permission);
          return {
            ...role,
            permissions: exists
              ? role.permissions.filter((p) => p !== permission)
              : [...role.permissions, permission],
          };
        }),
      }));
      notify({
        title: 'Role Updated',
        message: 'Access permission updated cleanly.',
        tone: 'success',
        recordInHistory: false,
      });
    },
    [currentUser, notify, state.roles]
  );

  const addOfficeBranch = useCallback(
    (input: {
      name: string;
      address: string;
      lat: number;
      lng: number;
      radiusMeters: number;
    }) => {
      if (!currentUser) return;
      const branch: OfficeBranch = {
        id: createId('office'),
        name: input.name.trim(),
        address: input.address.trim(),
        lat: input.lat,
        lng: input.lng,
        radiusMeters: input.radiusMeters || 80,
        dailyCheckInCode: `BMU-${Math.floor(100 + Math.random() * 899)}`,
        allowAuthorizedPcTerminal: true,
      };
      const log = appendActivity(
        currentUser.id,
        branch.id,
        'Access',
        `Added office branch ${branch.name}`,
        `Geofence set to ${branch.radiusMeters}m (${branch.lat}, ${branch.lng})`
      );
      setState((prev) => ({
        ...prev,
        offices: [...prev.offices, branch],
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Office Branch Added',
        message: `${branch.name} configured with ${branch.radiusMeters}m radius.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify]
  );

  const updateOfficeGeofence = useCallback(
    (
      officeId: string,
      updates: Partial<
        Pick<
          OfficeBranch,
          'lat' | 'lng' | 'radiusMeters' | 'allowAuthorizedPcTerminal' | 'dailyCheckInCode'
        >
      >
    ) => {
      if (!currentUser) return;
      const office = state.offices.find((o) => o.id === officeId);
      if (!office) return;
      const log = appendActivity(
        currentUser.id,
        officeId,
        'Access',
        `Updated geofence for ${office.name}`,
        `Radius: ${updates.radiusMeters ?? office.radiusMeters}m`
      );
      setState((prev) => ({
        ...prev,
        offices: prev.offices.map((o) => (o.id === officeId ? { ...o, ...updates } : o)),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Office Coordinates Saved',
        message: `${office.name} boundary updated successfully.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.offices]
  );

  const addVehicle = useCallback(
    (input: {
      makeModel: string;
      year: number;
      regNumber: string;
      chassisNo: string;
      engineNumber?: string;
      color: string;
      mileageKm: number;
      fuelType?: Vehicle['fuelType'];
      transmission?: Vehicle['transmission'];
      officeId: string;
      buyingPriceTzs: number;
      sellingPriceTzs: number;
      photoDataUrl?: string;
      sourceType?: Vehicle['sourceType'];
      importOrigin?: string;
      vesselOrBlNo?: string;
      etaDate?: string;
      importLeadTimeDays?: string;
      clearingStage?: ImportClearingStage;
      localPurchaseVerification?: LocalPurchaseVerification;
      notes?: string;
    }) => {
      if (!currentUser) return;
      const isImport = input.sourceType === 'Imported (30-45 Days)';
      const isLocalBuy = input.sourceType === 'Local Purchase (TZ Individual)';
      const veh: Vehicle = {
        id: createId('veh'),
        makeModel: input.makeModel.trim(),
        year: input.year,
        regNumber: input.regNumber.trim().toUpperCase(),
        chassisNo: input.chassisNo.trim().toUpperCase(),
        engineNumber: input.engineNumber?.trim().toUpperCase(),
        color: input.color.trim(),
        mileageKm: input.mileageKm,
        fuelType: input.fuelType || 'Petrol',
        transmission: input.transmission || 'Automatic',
        officeId: input.officeId,
        buyingPriceTzs: input.buyingPriceTzs,
        sellingPriceTzs: input.sellingPriceTzs,
        photoDataUrl: input.photoDataUrl,
        sourceType: input.sourceType || 'Showroom Stock',
        importOrigin: input.importOrigin,
        vesselOrBlNo: input.vesselOrBlNo,
        etaDate: input.etaDate,
        importLeadTimeDays: isImport ? input.importLeadTimeDays || '30-45 Days' : undefined,
        clearingStage: isImport ? input.clearingStage || 'Ordered' : undefined,
        localPurchaseVerification: input.localPurchaseVerification,
        notes: input.notes,
        status: isImport ? 'Ordering in Progress' : 'Available',
        keyHolderName: isImport ? 'Overseas Transit / Port' : 'Office Key Vault',
        keyUpdatedAt: `${getLocalTodayIso()} ${getLocalTimeHm()}`,
        docs: {
          regCard: isLocalBuy
            ? Boolean(input.localPurchaseVerification?.originalRegCardVerified)
            : !isImport,
          insurance: !isImport,
          traClearance: isLocalBuy
            ? Boolean(input.localPurchaseVerification?.traOwnershipChecked)
            : !isImport,
          importPapers: !isLocalBuy,
        },
        assignedSalesId: currentUser.id,
      };
      const log = appendActivity(
        currentUser.id,
        input.officeId,
        'Vehicle',
        isLocalBuy
          ? `Purchased local vehicle ${veh.makeModel} (${veh.regNumber}) with TZ Legal Verification`
          : isImport
          ? `Ordered overseas import vehicle ${veh.makeModel} (30-45 Days)`
          : `Added vehicle ${veh.makeModel} (${veh.regNumber})`,
        isLocalBuy && input.localPurchaseVerification
          ? `Seller: ${input.localPurchaseVerification.sellerFullName} (NIDA: ${input.localPurchaseVerification.sellerNida}) • Police Ref: ${input.localPurchaseVerification.policeClearanceRef || 'Checked'} • Listed TZS ${veh.sellingPriceTzs.toLocaleString('en-US')}`
          : `Listed at TZS ${veh.sellingPriceTzs.toLocaleString('en-US')}`
      );
      setState((prev) => ({
        ...prev,
        vehicles: [veh, ...prev.vehicles],
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: isLocalBuy ? 'Local Vehicle Verified & Added' : 'Vehicle Added to Yard',
        message: `${veh.makeModel} (${veh.regNumber}) is now listed in inventory.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify]
  );

  const updateVehicleStatus = useCallback(
    (vehicleId: string, status: VehicleStatus) => {
      if (!currentUser) return;
      const veh = state.vehicles.find((v) => v.id === vehicleId);
      if (!veh) return;
      const log = appendActivity(
        currentUser.id,
        veh.officeId,
        'Vehicle',
        `Updated ${veh.regNumber} status to ${status}`,
        `${veh.makeModel}`
      );
      setState((prev) => ({
        ...prev,
        vehicles: prev.vehicles.map((v) => (v.id === vehicleId ? { ...v, status } : v)),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Vehicle Status Updated',
        message: `${veh.regNumber} marked as ${status}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.vehicles]
  );

  const assignVehicleKey = useCallback(
    (vehicleId: string, holderStaffId: string | 'VAULT') => {
      if (!currentUser) return;
      const veh = state.vehicles.find((v) => v.id === vehicleId);
      if (!veh) return;
      const staffMember =
        holderStaffId === 'VAULT' ? null : state.staff.find((s) => s.id === holderStaffId);
      const holderName = staffMember ? staffMember.fullName : 'Office Key Vault';
      const nowStamp = `${getLocalTodayIso()} ${getLocalTimeHm()}`;

      const log = appendActivity(
        currentUser.id,
        veh.officeId,
        'Vehicle',
        `Key handoff for ${veh.regNumber} -> ${holderName}`,
        `${veh.makeModel}`
      );

      setState((prev) => ({
        ...prev,
        vehicles: prev.vehicles.map((v) =>
          v.id === vehicleId
            ? {
                ...v,
                keyHolderName: holderName,
                keyHolderStaffId: staffMember?.id,
                keyUpdatedAt: nowStamp,
              }
            : v
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: 'Key Register Updated',
        message: `${veh.regNumber} key assigned to ${holderName}.`,
        tone: 'info',
      });
    },
    [appendActivity, currentUser, notify, state.staff, state.vehicles]
  );

  const toggleVehicleDoc = useCallback(
    (vehicleId: string, docKey: keyof VehicleDocs) => {
      if (!currentUser) return;
      const veh = state.vehicles.find((v) => v.id === vehicleId);
      if (!veh) return;
      const nextVal = !veh.docs[docKey];
      const docLabels: Record<keyof VehicleDocs, string> = {
        regCard: 'Registration Card',
        insurance: 'Insurance Cover',
        traClearance: 'TRA Clearance',
        importPapers: 'Import Papers',
      };

      const log = appendActivity(
        currentUser.id,
        veh.officeId,
        'Document',
        `${nextVal ? 'Verified' : 'Flagged missing'} ${docLabels[docKey]} (${veh.regNumber})`,
        `${veh.makeModel}`
      );

      setState((prev) => ({
        ...prev,
        vehicles: prev.vehicles.map((v) =>
          v.id === vehicleId
            ? { ...v, docs: { ...v.docs, [docKey]: nextVal } }
            : v
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: 'Document Vault Updated',
        message: `${docLabels[docKey]} marked as ${nextVal ? 'Verified' : 'Missing'}.`,
        tone: nextVal ? 'success' : 'warning',
      });
    },
    [appendActivity, currentUser, notify, state.vehicles]
  );

  const createSale = useCallback(
    (input: NewSaleInput) => {
      if (!currentUser) return;
      const veh = state.vehicles.find((v) => v.id === input.vehicleId);
      if (!veh) return;

      const today = getLocalTodayIso();
      const time = getLocalTimeHm();
      const deposit =
        input.paymentType === 'Cash' ? input.totalPriceTzs : Math.max(0, input.depositTzs);
      const remaining = Math.max(0, input.totalPriceTzs - deposit);
      const months = input.paymentType === 'Cash' ? 1 : Math.max(1, input.totalMonths);
      const frequency: LipaPaymentFrequency =
        input.paymentType === 'Lipa Polepole' ? input.paymentFrequency || 'Monthly' : 'Monthly';
      const monthly =
        input.paymentType === 'Lipa Polepole' ? Math.round(remaining / months) : 0;
      const daily =
        input.paymentType === 'Lipa Polepole'
          ? Math.round(remaining / Math.max(1, months * 30))
          : 0;
      const defaultDueOffset =
        frequency === 'Daily'
          ? 1
          : frequency === 'Weekly'
          ? 7
          : frequency === 'Flexible'
          ? months * 30
          : 30;
      const cashlessMethod: 'Bank Transfer' | 'Mobile Money' =
        input.paymentMethod === 'Mobile Money' ? 'Mobile Money' : 'Bank Transfer';

      const computedBrokerTzs =
        typeof input.brokerCommissionTzs === 'number'
          ? input.brokerCommissionTzs
          : input.brokerCommissionPct && input.brokerCommissionPct > 0
          ? Math.round((input.totalPriceTzs * input.brokerCommissionPct) / 100)
          : undefined;

      const newSale: SaleRecord = {
        id: createId('sale'),
        vehicleId: veh.id,
        vehicleLabel: `${veh.makeModel} (${veh.year})`,
        regNumber: veh.regNumber,
        salesStaffId: currentUser.id,
        officeId: veh.officeId,
        customerName: input.customerName.trim(),
        customerPhone: input.customerPhone.trim(),
        customerNida: input.customerNida.trim(),
        paymentType: input.paymentType,
        paymentFrequency: input.paymentType === 'Lipa Polepole' ? frequency : undefined,
        totalPriceTzs: input.totalPriceTzs,
        depositTzs: deposit,
        monthlyInstallmentTzs: monthly,
        dailyInstallmentTzs: input.paymentType === 'Lipa Polepole' ? daily : undefined,
        totalMonths: months,
        nextDueDate:
          input.paymentType === 'Lipa Polepole'
            ? input.nextDueDate || addDaysIso(today, defaultDueOffset)
            : undefined,
        guarantorName: input.guarantorName?.trim(),
        guarantorPhone: input.guarantorPhone?.trim(),
        cardHeldStatus:
          input.paymentType === 'Lipa Polepole' ? 'Held Until Final Payment' : 'Released',
        approvalStatus: 'Approved',
        createdAtDate: today,
        createdAtTime: time,
        brokerName: input.brokerName?.trim() || undefined,
        brokerPhone: input.brokerPhone?.trim() || undefined,
        brokerCommissionPct: input.brokerCommissionPct || undefined,
        brokerCommissionTzs: computedBrokerTzs,
        repairServicesCostTzs: input.repairServicesCostTzs,
        salesCommissionTzs: input.salesCommissionTzs,
        inspectorFeeTzs: input.inspectorFeeTzs,
        otherDealExpensesTzs: input.otherDealExpensesTzs,
        receiptFileName: input.receiptFileName,
        receiptFileDataUrl: input.receiptFileDataUrl,
        nidaFileName: input.nidaFileName,
        nidaFileDataUrl: input.nidaFileDataUrl,
        contractFileDataUrl: input.contractFileDataUrl,
        regCardFileName: input.regCardFileName,
        regCardFileDataUrl: input.regCardFileDataUrl,
        isOverseasImportOrder: input.isOverseasImportOrder,
        importWindowDays: input.isOverseasImportOrder
          ? input.importWindowDays || '30-45 Days'
          : undefined,
        dealFileId: input.dealFileId,
        contract: {
          contractSigned: input.contract?.contractSigned ?? true,
          buyerIdVerified: input.contract?.buyerIdVerified ?? true,
          traTransferFiled: input.contract?.traTransferFiled ?? false,
          handoverChecklistSigned: input.contract?.handoverChecklistSigned ?? true,
          contractFileName: input.contract?.contractFileName,
          contractNotes: input.contract?.contractNotes,
          signedDate: today,
        },
        payments:
          deposit > 0
            ? [
                {
                  id: createId('pay'),
                  date: today,
                  time,
                  amountTzs: deposit,
                  recordedByStaffId: currentUser.id,
                  method: cashlessMethod,
                  reference: input.paymentReference.trim() || `RCPT-${Date.now().toString().slice(-4)}`,
                  receiptFileName: input.receiptFileName,
                  receiptFileDataUrl: input.receiptFileDataUrl,
                },
              ]
            : [],
      };

      const nextVehStatus: VehicleStatus =
        input.paymentType === 'Lipa Polepole' ? 'Lipa Polepole' : 'Sold';
      const nextKeyHolder =
        input.paymentType === 'Lipa Polepole'
          ? 'Released to Buyer (Card Held)'
          : 'Handed to Owner';

      const log = appendActivity(
        currentUser.id,
        veh.officeId,
        input.paymentType === 'Lipa Polepole' ? 'Lipa Polepole' : 'Sale',
        `Sold ${veh.makeModel} (${veh.year}) (${veh.regNumber}) — ${input.paymentType}${input.paymentType === 'Lipa Polepole' ? ` (${frequency})` : ''}`,
        `Buyer: ${newSale.customerName} • Paid: TZS ${deposit.toLocaleString('en-US')}`
      );

      setState((prev) => ({
        ...prev,
        sales: [newSale, ...prev.sales],
        vehicles: prev.vehicles.map((v) =>
          v.id === veh.id
            ? {
                ...v,
                status: nextVehStatus,
                keyHolderName: nextKeyHolder,
                consignmentPayoutStatus: v.isConsignment
                  ? 'Awaiting Owner Payout'
                  : v.consignmentPayoutStatus,
              }
            : v
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: `${input.paymentType} Sale Recorded`,
        message: `${veh.regNumber} sold to ${newSale.customerName} by ${currentUser.fullName}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.vehicles]
  );

  const updateSaleContract = useCallback(
    (
      saleId: string,
      updates: Partial<SaleContractDetails>,
      contractFileDataUrl?: string
    ) => {
      if (!currentUser) return;
      const sale = state.sales.find((s) => s.id === saleId);
      if (!sale) return;

      const existing: SaleContractDetails = sale.contract || {
        contractSigned: false,
        buyerIdVerified: false,
        traTransferFiled: false,
        handoverChecklistSigned: false,
      };
      const nextContract: SaleContractDetails = {
        ...existing,
        ...updates,
        signedDate: updates.signedDate || existing.signedDate || getLocalTodayIso(),
      };

      if (
        contractFileDataUrl &&
        sale.contractFileDataUrl &&
        sale.contractFileDataUrl !== contractFileDataUrl
      ) {
        void deleteRecordFromVault(sale.contractFileDataUrl);
      }

      const log = appendActivity(
        currentUser.id,
        sale.officeId,
        'Document',
        `Updated sale contract & handover docs for ${sale.regNumber}`,
        `Customer: ${sale.customerName}${
          nextContract.contractFileName ? ` • File: ${nextContract.contractFileName}` : ''
        }`
      );

      setState((prev) => ({
        ...prev,
        sales: prev.sales.map((s) =>
          s.id === saleId
            ? {
                ...s,
                contract: nextContract,
                contractFileDataUrl: contractFileDataUrl ?? s.contractFileDataUrl,
              }
            : s
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: 'Sale Contract Updated',
        message: `Handover & contract docs saved for ${sale.regNumber}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.sales]
  );

  const reviewSaleApproval = useCallback(
    (saleId: string, decision: 'Approved' | 'Declined') => {
      if (!currentUser) return;
      const sale = state.sales.find((s) => s.id === saleId);
      if (!sale) return;

      const nextVehStatus: VehicleStatus =
        decision === 'Approved'
          ? sale.paymentType === 'Lipa Polepole'
            ? 'Lipa Polepole'
            : 'Sold'
          : 'Available';
      const stamp = `${getLocalTodayIso()} ${getLocalTimeHm()}`;

      const log = appendActivity(
        currentUser.id,
        sale.officeId,
        sale.paymentType === 'Lipa Polepole' ? 'Lipa Polepole' : 'Sale',
        `${decision} ${sale.paymentType} sale (${sale.regNumber})`,
        `Customer: ${sale.customerName}`
      );

      setState((prev) => ({
        ...prev,
        sales: prev.sales.map((s) =>
          s.id === saleId ? { ...s, approvalStatus: decision } : s
        ),
        vehicles: prev.vehicles.map((v) =>
          v.id === sale.vehicleId
            ? {
                ...v,
                status: nextVehStatus,
                keyHolderName:
                  decision === 'Declined' ? 'Office Key Vault' : v.keyHolderName,
                consignmentPayoutStatus:
                  v.isConsignment
                    ? decision === 'Approved'
                      ? 'Awaiting Owner Payout'
                      : 'Pending Sale'
                    : v.consignmentPayoutStatus,
              }
            : v
        ),
        dealFiles: sale.dealFileId
          ? (prev.dealFiles || []).map((d) =>
              d.id === sale.dealFileId
                ? {
                    ...d,
                    stage: decision === 'Approved' ? 'Completed' : 'Deal Failed',
                    dealOutcome: decision === 'Approved' ? 'Won' : 'Failed',
                    bossApprovedAt: decision === 'Approved' ? stamp : d.bossApprovedAt,
                    dealFailureReason:
                      decision === 'Declined' ? 'Sale declined by Director' : d.dealFailureReason,
                  }
                : d
            )
          : prev.dealFiles,
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: `Sale ${decision}`,
        message: `${sale.regNumber} for ${sale.customerName} marked ${decision}.`,
        tone: decision === 'Approved' ? 'success' : 'danger',
      });
    },
    [appendActivity, currentUser, notify, state.sales]
  );

  const recordInstallmentPayment = useCallback(
    (input: {
      saleId: string;
      amountTzs: number;
      method: 'Cash' | 'Bank Transfer' | 'Mobile Money';
      reference: string;
      nextDueDateOverride?: string;
      receiptFileName?: string;
      receiptFileDataUrl?: string;
    }) => {
      if (!currentUser) return;
      const sale = state.sales.find((s) => s.id === input.saleId);
      if (!sale) return;

      const today = getLocalTodayIso();
      const time = getLocalTimeHm();
      const cashlessMethod: 'Bank Transfer' | 'Mobile Money' =
        input.method === 'Mobile Money' ? 'Mobile Money' : 'Bank Transfer';
      const payment = {
        id: createId('pay'),
        date: today,
        time,
        amountTzs: input.amountTzs,
        recordedByStaffId: currentUser.id,
        method: cashlessMethod,
        reference: input.reference.trim() || `INST-${Date.now().toString().slice(-4)}`,
        receiptFileName: input.receiptFileName,
        receiptFileDataUrl: input.receiptFileDataUrl,
      };

      const totalPaidBefore = sale.payments.reduce((acc, p) => acc + p.amountTzs, 0);
      const totalPaidAfter = totalPaidBefore + input.amountTzs;
      const fullyPaid = totalPaidAfter >= sale.totalPriceTzs;

      const freq: LipaPaymentFrequency = sale.paymentFrequency || 'Monthly';
      let nextDueIso: string | undefined;
      if (fullyPaid) {
        nextDueIso = undefined;
      } else if (input.nextDueDateOverride && input.nextDueDateOverride.trim()) {
        nextDueIso = input.nextDueDateOverride.trim();
      } else {
        const currentDue = sale.nextDueDate || today;
        const baseForAdvance = currentDue > today ? currentDue : today;
        const paidTowardPlanBefore = Math.max(0, totalPaidBefore - sale.depositTzs);
        const paidTowardPlanAfter = Math.max(0, totalPaidAfter - sale.depositTzs);

        if (freq === 'Daily') {
          const dailyTarget = Math.max(
            1,
            sale.dailyInstallmentTzs ||
              Math.round(Math.max(1, sale.totalPriceTzs - sale.depositTzs) / Math.max(1, sale.totalMonths * 30))
          );
          const daysBefore = Math.floor(paidTowardPlanBefore / dailyTarget);
          const daysAfter = Math.floor(paidTowardPlanAfter / dailyTarget);
          const daysGained = Math.max(0, daysAfter - daysBefore);
          nextDueIso =
            daysGained > 0 ? addDaysIso(baseForAdvance, daysGained) : currentDue < today ? addDaysIso(today, 1) : currentDue;
        } else if (freq === 'Weekly') {
          const weeklyTarget = Math.max(
            1,
            Math.round(Math.max(1, sale.totalPriceTzs - sale.depositTzs) / Math.max(1, Math.round(sale.totalMonths * 4.33)))
          );
          const weeksBefore = Math.floor(paidTowardPlanBefore / weeklyTarget);
          const weeksAfter = Math.floor(paidTowardPlanAfter / weeklyTarget);
          const weeksGained = Math.max(0, weeksAfter - weeksBefore);
          nextDueIso = weeksGained > 0 ? addDaysIso(baseForAdvance, weeksGained * 7) : currentDue;
        } else if (freq === 'Flexible') {
          // Flexible daily/anytime installments reduce remaining balance without shifting the contract deadline
          nextDueIso = currentDue;
        } else {
          // Monthly plan: only advance nextDueDate by 30 days once accumulated daily/partial payments complete a full monthly installment
          const monthlyTarget = Math.max(1, sale.monthlyInstallmentTzs);
          const monthsBefore = Math.floor(paidTowardPlanBefore / monthlyTarget);
          const monthsAfter = Math.floor(paidTowardPlanAfter / monthlyTarget);
          const monthsGained = Math.max(0, monthsAfter - monthsBefore);
          nextDueIso = monthsGained > 0 ? addDaysIso(currentDue, monthsGained * 30) : currentDue;
        }
      }

      const remainingAfter = Math.max(0, sale.totalPriceTzs - totalPaidAfter);
      const log = appendActivity(
        currentUser.id,
        sale.officeId,
        'Lipa Polepole',
        `Collected TZS ${input.amountTzs.toLocaleString('en-US')} for ${sale.regNumber}`,
        `Customer: ${sale.customerName} • ${cashlessMethod} Ref: ${payment.reference} • Bal: TZS ${remainingAfter.toLocaleString('en-US')}`
      );

      setState((prev) => ({
        ...prev,
        sales: prev.sales.map((s) =>
          s.id === sale.id
            ? {
                ...s,
                payments: [...s.payments, payment],
                nextDueDate: nextDueIso,
                cardHeldStatus: fullyPaid ? 'Released' : 'Held Until Final Payment',
              }
            : s
        ),
        vehicles: fullyPaid
          ? prev.vehicles.map((v) =>
              v.id === sale.vehicleId ? { ...v, status: 'Sold' } : v
            )
          : prev.vehicles,
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: fullyPaid ? 'Lipa Polepole Completed' : 'Payment Recorded',
        message: fullyPaid
          ? `${sale.customerName} cleared full balance for ${sale.regNumber}! TRA Reg Card can now be released.`
          : `TZS ${input.amountTzs.toLocaleString('en-US')} logged for ${sale.customerName}. Balance: TZS ${remainingAfter.toLocaleString('en-US')}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.sales]
  );

  const markConsignmentOwnerPaid = useCallback(
    (vehicleId: string, payoutReference?: string) => {
      if (!currentUser) return;
      const veh = state.vehicles.find((v) => v.id === vehicleId);
      if (!veh || !veh.isConsignment) return;
      const today = getLocalTodayIso();
      const log = appendActivity(
        currentUser.id,
        veh.officeId,
        'Expense',
        `Paid consignment owner ${veh.consignmentOwnerName || 'Owner'} for ${veh.makeModel} (${veh.regNumber})`,
        `Payout: TZS ${(veh.consignmentAgreedPayoutTzs || veh.buyingPriceTzs).toLocaleString('en-US')}${payoutReference?.trim() ? ` • Ref: ${payoutReference.trim()}` : ''}`
      );
      setState((prev) => ({
        ...prev,
        vehicles: prev.vehicles.map((v) =>
          v.id === vehicleId
            ? {
                ...v,
                consignmentPayoutStatus: 'Paid to Owner',
                consignmentPaidDate: today,
              }
            : v
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Consignment Owner Paid',
        message: `${veh.consignmentOwnerName || 'Vehicle owner'} payout marked settled for ${veh.regNumber}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.vehicles]
  );

  const addExpense = useCallback(
    (input: {
      officeId: string;
      category: ExpenseRecord['category'];
      description: string;
      amountTzs: number;
    }) => {
      if (!currentUser) return;
      const isBoss = hasPermission('view_cost_profit');
      const exp: ExpenseRecord = {
        id: createId('exp'),
        date: getLocalTodayIso(),
        time: getLocalTimeHm(),
        officeId: input.officeId,
        recordedByStaffId: currentUser.id,
        category: input.category,
        description: input.description.trim(),
        amountTzs: input.amountTzs,
        status: isBoss ? 'Approved' : 'Pending',
        approvedByStaffId: isBoss ? currentUser.id : undefined,
      };
      const log = appendActivity(
        currentUser.id,
        input.officeId,
        'Expense',
        `Recorded ${input.category} (TZS ${input.amountTzs.toLocaleString('en-US')})`,
        `${exp.description} • Status: ${exp.status}`
      );
      setState((prev) => ({
        ...prev,
        expenses: [exp, ...prev.expenses],
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: isBoss ? 'Expense Saved & Approved' : 'Expense Submitted for Approval',
        message: `${input.category} — TZS ${input.amountTzs.toLocaleString('en-US')}.`,
        tone: 'info',
      });
    },
    [appendActivity, currentUser, hasPermission, notify]
  );

  const updateExpenseStatus = useCallback(
    (expenseId: string, status: ExpenseApprovalStatus) => {
      if (!currentUser) return;
      const target = state.expenses.find((e) => e.id === expenseId);
      if (!target) return;
      const log = appendActivity(
        currentUser.id,
        target.officeId,
        'Expense',
        `Marked expense ${target.category} as ${status}`,
        `${target.description} (TZS ${target.amountTzs.toLocaleString('en-US')})`
      );
      setState((prev) => ({
        ...prev,
        expenses: prev.expenses.map((e) =>
          e.id === expenseId
            ? { ...e, status, approvedByStaffId: currentUser.id }
            : e
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: `Expense ${status}`,
        message: `${target.category} updated to ${status}.`,
        tone: status === 'Rejected' ? 'warning' : 'success',
      });
    },
    [appendActivity, currentUser, notify, state.expenses]
  );

  const addItTicket = useCallback(
    (input: { officeId: string; deviceOrTopic: string; note: string }) => {
      if (!currentUser) return;
      const ticket: ItTicket = {
        id: createId('it'),
        date: getLocalTodayIso(),
        createdByStaffId: currentUser.id,
        officeId: input.officeId,
        deviceOrTopic: input.deviceOrTopic.trim(),
        status: 'Open',
        note: input.note.trim(),
      };
      const log = appendActivity(
        currentUser.id,
        input.officeId,
        'IT',
        `Logged IT Ticket: ${ticket.deviceOrTopic}`,
        ticket.note
      );
      setState((prev) => ({
        ...prev,
        itTickets: [ticket, ...prev.itTickets],
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'IT Ticket Logged',
        message: ticket.deviceOrTopic,
        tone: 'info',
      });
    },
    [appendActivity, currentUser, notify]
  );

  const updateItTicketStatus = useCallback(
    (ticketId: string, status: ItTicket['status']) => {
      if (!currentUser) return;
      const ticket = state.itTickets.find((t) => t.id === ticketId);
      if (!ticket) return;
      const log = appendActivity(
        currentUser.id,
        ticket.officeId,
        'IT',
        `Marked IT ticket "${ticket.deviceOrTopic}" as ${status}`,
        ticket.note
      );
      setState((prev) => ({
        ...prev,
        itTickets: prev.itTickets.map((t) => (t.id === ticketId ? { ...t, status } : t)),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'IT Ticket Updated',
        message: `${ticket.deviceOrTopic} is now ${status}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.itTickets]
  );

  const logCustomActivity = useCallback(
    (category: ActivityCategory, action: string, details: string) => {
      if (!currentUser) return;
      const log = appendActivity(
        currentUser.id,
        currentUser.officeId,
        category,
        action,
        details
      );
      setState((prev) => ({
        ...prev,
        activityLogs: [log, ...prev.activityLogs],
      }));
    },
    [appendActivity, currentUser]
  );

  const addAppointment = useCallback(
    (input: {
      date: string;
      time: string;
      officeId: string;
      clientName: string;
      clientPhone: string;
      purpose: string;
      vehicleReg?: string;
      assignedStaffId?: string;
    }) => {
      if (!currentUser) return;
      const appt: AppointmentRecord = {
        id: createId('appt'),
        date: input.date,
        time: input.time,
        officeId: input.officeId,
        clientName: input.clientName.trim(),
        clientPhone: input.clientPhone.trim(),
        purpose: input.purpose.trim(),
        vehicleReg: input.vehicleReg?.trim() || undefined,
        assignedStaffId: input.assignedStaffId || undefined,
        createdByStaffId: currentUser.id,
        status: 'Scheduled',
      };
      const assigned = input.assignedStaffId
        ? state.staff.find((s) => s.id === input.assignedStaffId)
        : undefined;
      const log = appendActivity(
        currentUser.id,
        input.officeId,
        'Customer',
        `Scheduled appointment for ${appt.clientName} (${appt.date} ${appt.time})`,
        `${appt.purpose}${assigned ? ` • Assigned to ${assigned.fullName}` : ''}`
      );
      setState((prev) => ({
        ...prev,
        appointments: [appt, ...prev.appointments],
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'New Appointment Scheduled',
        message: `${appt.clientName} on ${appt.date} at ${appt.time} (Booked by ${currentUser.fullName}).`,
        tone: 'info',
      });
    },
    [appendActivity, currentUser, notify, state.staff]
  );

  const updateAppointmentStatus = useCallback(
    (appointmentId: string, status: AppointmentRecord['status']) => {
      if (!currentUser) return;
      const appt = state.appointments.find((a) => a.id === appointmentId);
      if (!appt) return;
      const log = appendActivity(
        currentUser.id,
        appt.officeId,
        'Customer',
        `Marked appointment for ${appt.clientName} as ${status}`,
        `${appt.date} ${appt.time} — ${appt.purpose}`
      );
      setState((prev) => ({
        ...prev,
        appointments: prev.appointments.map((a) =>
          a.id === appointmentId ? { ...a, status } : a
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: `Appointment ${status}`,
        message: `${appt.clientName} (${appt.date} ${appt.time}).`,
        tone: status === 'Completed' ? 'success' : 'warning',
      });
    },
    [appendActivity, currentUser, notify, state.appointments]
  );

  const addOfficeTask = useCallback(
    (input: {
      officeId: string;
      category: OfficeTask['category'];
      title: string;
      assignedToStaffId?: string;
    }) => {
      if (!currentUser) return;
      const task: OfficeTask = {
        id: createId('task'),
        date: getLocalTodayIso(),
        officeId: input.officeId,
        category: input.category,
        title: input.title.trim(),
        assignedToStaffId: input.assignedToStaffId || undefined,
        createdByStaffId: currentUser.id,
        status: 'Pending',
      };
      const assigned = input.assignedToStaffId
        ? state.staff.find((s) => s.id === input.assignedToStaffId)
        : undefined;
      const log = appendActivity(
        currentUser.id,
        input.officeId,
        'Document',
        `Added office task (${task.category}): ${task.title}`,
        assigned ? `Assigned to ${assigned.fullName}` : 'General office task'
      );
      setState((prev) => ({
        ...prev,
        officeTasks: [task, ...prev.officeTasks],
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Office Task Added',
        message: task.title,
        tone: 'info',
      });
    },
    [appendActivity, currentUser, notify, state.staff]
  );

  const toggleOfficeTask = useCallback(
    (taskId: string) => {
      if (!currentUser) return;
      const task = state.officeTasks.find((t) => t.id === taskId);
      if (!task) return;
      const nextStatus: OfficeTask['status'] =
        task.status === 'Pending' ? 'Done' : 'Pending';
      const log = appendActivity(
        currentUser.id,
        task.officeId,
        'Document',
        `Marked office task as ${nextStatus}: ${task.title}`,
        `Category: ${task.category}`
      );
      setState((prev) => ({
        ...prev,
        officeTasks: prev.officeTasks.map((t) =>
          t.id === taskId ? { ...t, status: nextStatus } : t
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: `Task ${nextStatus}`,
        message: task.title,
        tone: nextStatus === 'Done' ? 'success' : 'info',
      });
    },
    [appendActivity, currentUser, notify, state.officeTasks]
  );

  const addLead = useCallback(
    (input: {
      clientName: string;
      clientPhone: string;
      interestedVehicle: string;
      budgetTzs: number;
      followUpDate: string;
      notes: string;
    }) => {
      if (!currentUser) return;
      const lead: LeadRecord = {
        id: createId('lead'),
        salesStaffId: currentUser.id,
        officeId: currentUser.officeId,
        clientName: input.clientName.trim(),
        clientPhone: input.clientPhone.trim(),
        interestedVehicle: input.interestedVehicle.trim(),
        budgetTzs: Number(input.budgetTzs) || 0,
        followUpDate: input.followUpDate || getLocalTodayIso(),
        status: 'New',
        notes: input.notes.trim(),
        createdAtDate: getLocalTodayIso(),
      };
      const log = appendActivity(
        currentUser.id,
        currentUser.officeId,
        'Customer',
        `Logged sales lead: ${lead.clientName} (${lead.interestedVehicle})`,
        `Budget: TZS ${lead.budgetTzs.toLocaleString('en-US')} • Follow up: ${lead.followUpDate}`
      );
      setState((prev) => ({
        ...prev,
        leads: [lead, ...prev.leads],
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Sales Lead Added',
        message: `${lead.clientName} interested in ${lead.interestedVehicle}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify]
  );

  const updateLeadStatus = useCallback(
    (leadId: string, status: LeadStatus) => {
      if (!currentUser) return;
      const lead = state.leads.find((l) => l.id === leadId);
      if (!lead) return;
      const log = appendActivity(
        currentUser.id,
        lead.officeId,
        'Customer',
        `Updated lead ${lead.clientName} to ${status}`,
        lead.interestedVehicle
      );
      setState((prev) => ({
        ...prev,
        leads: prev.leads.map((l) => (l.id === leadId ? { ...l, status } : l)),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Lead Status Updated',
        message: `${lead.clientName} moved to ${status}.`,
        tone: 'info',
      });
    },
    [appendActivity, currentUser, notify, state.leads]
  );

  const addVisitorLog = useCallback(
    (input: {
      officeId: string;
      visitorName: string;
      phone: string;
      category: VisitorLog['category'];
      purpose: string;
      meetingWithStaffId?: string;
    }) => {
      if (!currentUser) return;
      const entry: VisitorLog = {
        id: createId('vis'),
        date: getLocalTodayIso(),
        timeIn: getLocalTimeHm(),
        officeId: input.officeId,
        visitorName: input.visitorName.trim(),
        phone: input.phone.trim(),
        category: input.category,
        purpose: input.purpose.trim(),
        meetingWithStaffId: input.meetingWithStaffId || undefined,
        recordedByStaffId: currentUser.id,
      };
      const log = appendActivity(
        currentUser.id,
        input.officeId,
        'Customer',
        `Logged ${entry.category}: ${entry.visitorName}`,
        entry.purpose
      );
      setState((prev) => ({
        ...prev,
        visitors: [entry, ...prev.visitors],
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Visitor / Broker Logged',
        message: `${entry.visitorName} recorded at reception.`,
        tone: 'info',
      });
    },
    [appendActivity, currentUser, notify]
  );

  const logLipaReminder = useCallback(
    (saleId: string) => {
      if (!currentUser) return;
      const sale = state.sales.find((s) => s.id === saleId);
      if (!sale) return;
      const today = getLocalTodayIso();
      const log = appendActivity(
        currentUser.id,
        sale.officeId,
        'Lipa Polepole',
        `Logged payment reminder call to ${sale.customerName} (${sale.regNumber})`,
        `Phone: ${sale.customerPhone} • Due date: ${sale.nextDueDate || 'N/A'}`
      );
      setState((prev) => ({
        ...prev,
        sales: prev.sales.map((s) =>
          s.id === saleId
            ? {
                ...s,
                lastReminderDate: today,
                lastReminderByStaffId: currentUser.id,
              }
            : s
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Reminder Call Logged',
        message: `Recorded follow-up call to ${sale.customerName}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.sales]
  );

  const addItAsset = useCallback(
    (input: {
      name: string;
      category: ItAsset['category'];
      serialOrTag: string;
      officeId: string;
    }) => {
      if (!currentUser) return;
      const asset: ItAsset = {
        id: createId('asset'),
        name: input.name.trim(),
        category: input.category,
        serialOrTag: input.serialOrTag.trim().toUpperCase(),
        officeId: input.officeId,
        condition: 'Working',
        lastCheckedDate: getLocalTodayIso(),
      };
      const log = appendActivity(
        currentUser.id,
        input.officeId,
        'IT',
        `Registered IT equipment: ${asset.name} (${asset.serialOrTag})`,
        `Category: ${asset.category}`
      );
      setState((prev) => ({
        ...prev,
        itAssets: [asset, ...prev.itAssets],
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'IT Asset Registered',
        message: `${asset.name} (${asset.serialOrTag}) added.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify]
  );

  const updateItAssetCondition = useCallback(
    (assetId: string, condition: ItAsset['condition']) => {
      if (!currentUser) return;
      const asset = state.itAssets.find((a) => a.id === assetId);
      if (!asset) return;
      const log = appendActivity(
        currentUser.id,
        asset.officeId,
        'IT',
        `Updated ${asset.serialOrTag} condition to ${condition}`,
        asset.name
      );
      setState((prev) => ({
        ...prev,
        itAssets: prev.itAssets.map((a) =>
          a.id === assetId
            ? { ...a, condition, lastCheckedDate: getLocalTodayIso() }
            : a
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Equipment Status Updated',
        message: `${asset.name} marked ${condition}.`,
        tone: condition === 'Down' ? 'danger' : 'info',
      });
    },
    [appendActivity, currentUser, notify, state.itAssets]
  );

  const setVehiclePhoto = useCallback(
    (vehicleId: string, photoDataUrl: string) => {
      if (!currentUser) return;
      const veh = state.vehicles.find((v) => v.id === vehicleId);
      if (!veh) return;
      if (veh.photoDataUrl && veh.photoDataUrl !== photoDataUrl) {
        void deleteRecordFromVault(veh.photoDataUrl);
      }
      const log = appendActivity(
        currentUser.id,
        veh.officeId,
        'Vehicle',
        photoDataUrl
          ? `Uploaded showroom photo for ${veh.makeModel} (${veh.regNumber})`
          : `Removed showroom photo for ${veh.makeModel} (${veh.regNumber})`,
        photoDataUrl ? 'Photo saved in vehicle catalog' : 'Photo removed from vehicle catalog'
      );
      setState((prev) => ({
        ...prev,
        vehicles: prev.vehicles.map((v) =>
          v.id === vehicleId ? { ...v, photoDataUrl: photoDataUrl || undefined } : v
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: photoDataUrl ? 'Vehicle Photo Saved' : 'Vehicle Photo Removed',
        message: photoDataUrl
          ? `Updated photo for ${veh.regNumber}.`
          : `Cleared photo for ${veh.regNumber}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.vehicles]
  );

  const updateVehicleSpecs = useCallback(
    (input: {
      vehicleId: string;
      makeModel: string;
      year: number;
      regNumber: string;
      chassisNo: string;
      engineNumber?: string;
      color: string;
      mileageKm: number;
      fuelType?: Vehicle['fuelType'];
      transmission?: Vehicle['transmission'];
      officeId: string;
      sellingPriceTzs: number;
    }) => {
      if (!currentUser) return;
      const veh = state.vehicles.find((v) => v.id === input.vehicleId);
      if (!veh) return;
      const log = appendActivity(
        currentUser.id,
        input.officeId,
        'Vehicle',
        `Updated specs & listing for ${input.makeModel.trim()} (${input.regNumber.trim().toUpperCase()})`,
        `${input.color.trim()} • ${input.mileageKm.toLocaleString('en-US')} km • Price TZS ${input.sellingPriceTzs.toLocaleString('en-US')}`
      );
      setState((prev) => ({
        ...prev,
        vehicles: prev.vehicles.map((v) =>
          v.id === input.vehicleId
            ? {
                ...v,
                makeModel: input.makeModel.trim(),
                year: input.year,
                regNumber: input.regNumber.trim().toUpperCase(),
                chassisNo: input.chassisNo.trim().toUpperCase(),
                engineNumber: input.engineNumber?.trim().toUpperCase() || v.engineNumber,
                color: input.color.trim(),
                mileageKm: input.mileageKm,
                fuelType: input.fuelType || v.fuelType,
                transmission: input.transmission || v.transmission,
                officeId: input.officeId,
                sellingPriceTzs: input.sellingPriceTzs,
              }
            : v
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Specs Updated',
        message: `${input.makeModel.trim()} (${input.regNumber.trim().toUpperCase()}) specs saved.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.vehicles]
  );

  const setStaffLeaveStatus = useCallback(
    (staffId: string, leaveStatus?: StaffLeaveStatus, leaveUntilDate?: string) => {
      if (!currentUser) return;
      const target = state.staff.find((s) => s.id === staffId);
      if (!target) return;
      const log = appendActivity(
        currentUser.id,
        target.officeId,
        'Access',
        leaveStatus
          ? `Set ${target.fullName} status to ${leaveStatus}`
          : `Cleared leave status for ${target.fullName}`,
        leaveUntilDate ? `Until ${leaveUntilDate}` : 'HR schedule update'
      );
      setState((prev) => ({
        ...prev,
        staff: prev.staff.map((s) =>
          s.id === staffId ? { ...s, leaveStatus, leaveUntilDate } : s
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'HR Leave Updated',
        message: leaveStatus
          ? `${target.fullName} marked ${leaveStatus}.`
          : `${target.fullName} returned to regular duty.`,
        tone: 'info',
      });
    },
    [appendActivity, currentUser, notify, state.staff]
  );

  const addStaffWarning = useCallback(
    (staffId: string, reason: string, severity: StaffWarning['severity']) => {
      if (!currentUser) return;
      const target = state.staff.find((s) => s.id === staffId);
      if (!target) return;
      const warning: StaffWarning = {
        id: createId('warn'),
        date: getLocalTodayIso(),
        issuedByStaffId: currentUser.id,
        reason: reason.trim(),
        severity,
      };
      const log = appendActivity(
        currentUser.id,
        target.officeId,
        'Access',
        `Issued ${severity} warning to ${target.fullName}`,
        warning.reason
      );
      setState((prev) => ({
        ...prev,
        staff: prev.staff.map((s) =>
          s.id === staffId
            ? { ...s, warnings: [warning, ...(s.warnings || [])] }
            : s
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: `${severity} Warning Recorded`,
        message: `Logged on ${target.fullName}'s HR file.`,
        tone: 'warning',
      });
    },
    [appendActivity, currentUser, notify, state.staff]
  );

  const exportBackupJson = useCallback(() => {
    return JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        company: 'Bingwa Wa Magari Used',
        data: state,
      },
      null,
      2
    );
  }, [state]);

  const exportBackupJsonAsync = useCallback(async () => {
    const referencedIds = collectVaultDocIdsFromObject(state);
    const vaultDocuments = await exportAllVaultDocuments(referencedIds);
    return JSON.stringify(
      {
        version: 2,
        exportedAt: new Date().toISOString(),
        company: 'Bingwa Wa Magari Used',
        vaultDocumentCount: Object.keys(vaultDocuments).length,
        data: state,
        vaultDocuments,
      },
      null,
      2
    );
  }, [state]);

  const restoreBackupJson = useCallback(
    (jsonText: string) => {
      try {
        const parsed = JSON.parse(jsonText) as {
          data?: Partial<PersistedData>;
          vaultDocuments?: Record<string, ExportedVaultDocument>;
        } | Partial<PersistedData>;
        const payload = ('data' in parsed && parsed.data ? parsed.data : parsed) as Partial<PersistedData>;
        if (!Array.isArray(payload.staff) || !Array.isArray(payload.roles) || !Array.isArray(payload.vehicles)) {
          return { ok: false, message: 'Invalid backup file structure.' };
        }
        if ('vaultDocuments' in parsed && parsed.vaultDocuments) {
          void importVaultDocuments(parsed.vaultDocuments);
        }
        setState((prev) => normalizePersistedData(payload, prev.currentUserId));
        notify({
          title: 'Backup Restored',
          message: 'Company records restored and normalized from backup file.',
          tone: 'success',
        });
        return { ok: true, message: 'Backup restored successfully.' };
      } catch {
        return { ok: false, message: 'Unable to read backup JSON file.' };
      }
    },
    [notify]
  );

  const restoreBackupJsonAsync = useCallback(
    async (jsonText: string) => {
      try {
        const parsed = JSON.parse(jsonText) as {
          data?: Partial<PersistedData>;
          vaultDocuments?: Record<string, ExportedVaultDocument>;
        } | Partial<PersistedData>;
        const payload = ('data' in parsed && parsed.data ? parsed.data : parsed) as Partial<PersistedData>;
        if (!Array.isArray(payload.staff) || !Array.isArray(payload.roles) || !Array.isArray(payload.vehicles)) {
          return { ok: false, message: 'Invalid backup file structure.' };
        }
        const importedDocs =
          'vaultDocuments' in parsed && parsed.vaultDocuments
            ? await importVaultDocuments(parsed.vaultDocuments)
            : 0;
        setState((prev) => normalizePersistedData(payload, prev.currentUserId));
        notify({
          title: 'Backup Restored',
          message:
            importedDocs > 0
              ? `Restored all company records and ${importedDocs} archived document(s)/photo(s).`
              : 'Company records restored cleanly from backup file.',
          tone: 'success',
        });
        return {
          ok: true,
          message:
            importedDocs > 0
              ? `Restored records and ${importedDocs} document(s).`
              : 'Backup restored successfully.',
        };
      } catch {
        return { ok: false, message: 'Unable to read backup JSON file.' };
      }
    },
    [notify]
  );

  const cleanUnusedVaultDocuments = useCallback(async () => {
    const referenced = collectVaultDocIdsFromObject(state);
    const removed = await pruneOrphanVaultDocuments(referenced);
    notify({
      title: removed > 0 ? 'Document Vault Cleaned' : 'Vault Already Clean',
      message:
        removed > 0
          ? `Removed ${removed} orphaned document/photo blob(s) from browser storage.`
          : 'All stored documents and photos are actively linked.',
      tone: 'success',
    });
    return removed;
  }, [notify, state]);

  const softDeleteRecord = useCallback(
    (input: {
      recordType: RecycleBinRecordType;
      recordId: string;
      reason: string;
    }) => {
      if (!currentUser) return;
      const cleanReason = input.reason.trim() || 'Archived by Admin';
      const nowStamp = `${getLocalTodayIso()} ${getLocalTimeHm()}`;

      let label = input.recordId;
      let details = '';
      let payload: RecycleBinItem['payload'] | null = null;

      if (input.recordType === 'Vehicle') {
        const found = state.vehicles.find((v) => v.id === input.recordId);
        if (!found) return;
        label = `${found.makeModel} (${found.regNumber})`;
        details = `Selling TZS ${found.sellingPriceTzs.toLocaleString('en-US')}`;
        payload = found;
      } else if (input.recordType === 'Expense') {
        const found = state.expenses.find((e) => e.id === input.recordId);
        if (!found) return;
        label = `${found.category} — TZS ${found.amountTzs.toLocaleString('en-US')}`;
        details = found.description;
        payload = found;
      } else if (input.recordType === 'Lead') {
        const found = state.leads.find((l) => l.id === input.recordId);
        if (!found) return;
        label = `${found.clientName} (${found.interestedVehicle})`;
        details = found.clientPhone;
        payload = found;
      } else if (input.recordType === 'Appointment') {
        const found = state.appointments.find((a) => a.id === input.recordId);
        if (!found) return;
        label = `${found.clientName} (${found.date})`;
        details = found.purpose;
        payload = found;
      } else if (input.recordType === 'Task') {
        const found = state.officeTasks.find((t) => t.id === input.recordId);
        if (!found) return;
        label = found.title;
        details = `${found.category} • ${found.date}`;
        payload = found;
      }

      if (!payload) return;

      const binItem: RecycleBinItem = {
        id: createId('bin'),
        recordType: input.recordType,
        recordId: input.recordId,
        label,
        details,
        deletedByStaffId: currentUser.id,
        deletedByName: currentUser.fullName,
        deletedAt: nowStamp,
        reason: cleanReason,
        payload,
      };

      const log = appendActivity(
        currentUser.id,
        currentUser.officeId,
        'Access',
        `Moved ${input.recordType} to Recycle Bin: ${label}`,
        `Reason: ${cleanReason}`
      );

      setState((prev) => ({
        ...prev,
        vehicles:
          input.recordType === 'Vehicle'
            ? prev.vehicles.filter((v) => v.id !== input.recordId)
            : prev.vehicles,
        expenses:
          input.recordType === 'Expense'
            ? prev.expenses.filter((e) => e.id !== input.recordId)
            : prev.expenses,
        leads:
          input.recordType === 'Lead'
            ? prev.leads.filter((l) => l.id !== input.recordId)
            : prev.leads,
        appointments:
          input.recordType === 'Appointment'
            ? prev.appointments.filter((a) => a.id !== input.recordId)
            : prev.appointments,
        officeTasks:
          input.recordType === 'Task'
            ? prev.officeTasks.filter((t) => t.id !== input.recordId)
            : prev.officeTasks,
        recycleBin: [binItem, ...(prev.recycleBin || [])],
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: 'Moved to Recycle Bin',
        message: `${label} can be restored anytime from Office Settings → Recycle Bin.`,
        tone: 'info',
      });
    },
    [
      appendActivity,
      currentUser,
      notify,
      state.appointments,
      state.expenses,
      state.leads,
      state.officeTasks,
      state.vehicles,
    ]
  );

  const restoreFromRecycleBin = useCallback(
    (binId: string) => {
      if (!currentUser) return;
      const item = (state.recycleBin || []).find((b) => b.id === binId);
      if (!item) return;

      const log = appendActivity(
        currentUser.id,
        currentUser.officeId,
        'Access',
        `Restored ${item.recordType} from Recycle Bin: ${item.label}`,
        `Originally deleted on ${item.deletedAt}`
      );

      setState((prev) => ({
        ...prev,
        vehicles:
          item.recordType === 'Vehicle'
            ? [item.payload as Vehicle, ...prev.vehicles]
            : prev.vehicles,
        expenses:
          item.recordType === 'Expense'
            ? [item.payload as ExpenseRecord, ...prev.expenses]
            : prev.expenses,
        leads:
          item.recordType === 'Lead'
            ? [item.payload as LeadRecord, ...prev.leads]
            : prev.leads,
        appointments:
          item.recordType === 'Appointment'
            ? [item.payload as AppointmentRecord, ...prev.appointments]
            : prev.appointments,
        officeTasks:
          item.recordType === 'Task'
            ? [item.payload as OfficeTask, ...prev.officeTasks]
            : prev.officeTasks,
        recycleBin: (prev.recycleBin || []).filter((b) => b.id !== binId),
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: 'Record Restored',
        message: `${item.label} restored cleanly.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.recycleBin]
  );

  const permanentlyDeleteFromRecycleBin = useCallback(
    (binId: string) => {
      if (!currentUser) return;
      const item = (state.recycleBin || []).find((b) => b.id === binId);
      if (!item) return;

      const log = appendActivity(
        currentUser.id,
        currentUser.officeId,
        'Access',
        `Permanently deleted ${item.recordType}: ${item.label}`,
        `Confirmed permanent removal from Recycle Bin`
      );

      setState((prev) => {
        const remainingBin = (prev.recycleBin || []).filter((b) => b.id !== binId);
        const nextState = {
          ...prev,
          recycleBin: remainingBin,
          activityLogs: [log, ...prev.activityLogs],
        };
        const payloadIds = collectVaultDocIdsFromObject(item.payload);
        if (payloadIds.size > 0) {
          const stillReferenced = collectVaultDocIdsFromObject(nextState);
          for (const docId of payloadIds) {
            if (!stillReferenced.has(docId)) {
              void deleteRecordFromVault(docId);
            }
          }
        }
        return nextState;
      });

      notify({
        title: 'Permanently Deleted',
        message: `${item.label} removed from Recycle Bin.`,
        tone: 'warning',
      });
    },
    [appendActivity, currentUser, notify, state.recycleBin]
  );

  const syncWithBackendServer = useCallback(
    async (serverUrl: string, apiToken?: string) => {
      const urlCheck = validateServerUrl(serverUrl);
      if (!urlCheck.ok || !urlCheck.normalized) {
        return { ok: false, message: urlCheck.reason || 'Enter a valid server URL.' };
      }
      const cleanUrl = urlCheck.normalized;
      try {
        const referencedIds = collectVaultDocIdsFromObject(state);
        const vaultDocuments = await exportAllVaultDocuments(referencedIds);
        const effectiveToken = apiToken?.trim() || getStoredServerToken();
        const res = await apiRequest<{ ok?: boolean; revision?: number }>(cleanUrl, '/api/state', {
          method: 'PUT',
          token: effectiveToken,
          body: {
            syncedAt: new Date().toISOString(),
            data: { ...state, currentUserId: null },
            vaultDocuments,
          },
          timeoutMs: 30_000,
        });
        if (!res.ok) {
          logWarn('BackendSync', `Push sync failed (${res.status}): ${res.error}`);
          return {
            ok: false,
            message: res.error || `Server responded with status ${res.status}.`,
          };
        }
        const docCount = Object.keys(vaultDocuments).length;
        notify({
          title: 'Pushed to Server',
          message: `Synced company records and ${docCount} document(s) to ${cleanUrl}.`,
          tone: 'success',
        });
        return {
          ok: true,
          message: `Pushed records and ${docCount} vaulted document(s) to ${cleanUrl}.`,
        };
      } catch (err) {
        logError('BackendSync', `Push sync threw error for ${cleanUrl}`, err);
        return {
          ok: false,
          message:
            err instanceof Error
              ? err.message
              : `Could not reach ${cleanUrl}. Verify the server is running.`,
        };
      }
    },
    [notify, state]
  );

  const pullFromBackendServer = useCallback(
    async (serverUrl: string, apiToken?: string) => {
      const urlCheck = validateServerUrl(serverUrl);
      if (!urlCheck.ok || !urlCheck.normalized) {
        return { ok: false, message: urlCheck.reason || 'Enter a valid server URL.' };
      }
      const cleanUrl = urlCheck.normalized;
      try {
        const effectiveToken = apiToken?.trim() || getStoredServerToken();
        const res = await apiRequest<{
          state?:
            | { data?: Partial<PersistedData>; vaultDocuments?: Record<string, ExportedVaultDocument> }
            | Partial<PersistedData>
            | null;
        }>(cleanUrl, '/api/state', {
          method: 'GET',
          token: effectiveToken,
          timeoutMs: 30_000,
        });
        if (!res.ok) {
          logWarn('BackendSync', `Pull sync failed (${res.status}): ${res.error}`);
          return {
            ok: false,
            message: res.error || `Server responded with status ${res.status}.`,
          };
        }
        const rawState = res.data?.state;
        if (!rawState) {
          return { ok: false, message: 'Server database is empty. Push from an initialized device first.' };
        }
        const payload = (
          'data' in rawState && rawState.data ? rawState.data : rawState
        ) as Partial<PersistedData>;
        if (!Array.isArray(payload.staff) || !Array.isArray(payload.roles)) {
          return { ok: false, message: 'Server returned invalid company state.' };
        }
        const importedDocs =
          'vaultDocuments' in rawState && rawState.vaultDocuments
            ? await importVaultDocuments(rawState.vaultDocuments)
            : 0;
        setState((prev) => normalizePersistedData(payload, prev.currentUserId));
        notify({
          title: 'Pulled from Server',
          message: `Loaded latest company data and ${importedDocs} document(s) from ${cleanUrl}.`,
          tone: 'success',
        });
        return {
          ok: true,
          message: `Pulled latest data and ${importedDocs} document(s) from ${cleanUrl}.`,
        };
      } catch (err) {
        logError('BackendSync', `Pull sync threw error for ${cleanUrl}`, err);
        return {
          ok: false,
          message:
            err instanceof Error
              ? err.message
              : `Could not reach ${cleanUrl}. Verify the server is running.`,
        };
      }
    },
    [notify]
  );

  const toggleVehiclePdi = useCallback(
    (
      vehicleId: string,
      key: keyof Omit<VehiclePdiChecklist, 'inspectedBy' | 'inspectedDate'>
    ) => {
      if (!currentUser) return;
      const veh = state.vehicles.find((v) => v.id === vehicleId);
      if (!veh) return;
      const currentPdi: VehiclePdiChecklist = veh.pdiChecklist || {
        engineOk: false,
        tiresOk: false,
        acOk: false,
        lightsOk: false,
        batteryOk: false,
        spareAndJackOk: false,
      };
      const nextPdi: VehiclePdiChecklist = {
        ...currentPdi,
        [key]: !currentPdi[key],
        inspectedBy: currentUser.fullName,
        inspectedDate: getLocalTodayIso(),
      };
      const log = appendActivity(
        currentUser.id,
        veh.officeId,
        'Vehicle',
        `Updated PDI check for ${veh.makeModel} (${veh.regNumber})`,
        `Checked item: ${key} -> ${nextPdi[key] ? 'Passed' : 'Pending'}`
      );
      setState((prev) => ({
        ...prev,
        vehicles: prev.vehicles.map((v) =>
          v.id === vehicleId ? { ...v, pdiChecklist: nextPdi } : v
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
    },
    [appendActivity, currentUser, state.vehicles]
  );

  const toggleVehicleOnlinePost = useCallback(
    (vehicleId: string, channel: keyof VehicleOnlinePosts) => {
      if (!currentUser) return;
      const veh = state.vehicles.find((v) => v.id === vehicleId);
      if (!veh) return;
      const currentPosts: VehicleOnlinePosts = veh.postedOnline || {
        instagram: false,
        tiktok: false,
        website: false,
      };
      const nextPosts: VehicleOnlinePosts = {
        ...currentPosts,
        [channel]: !currentPosts[channel],
      };
      const log = appendActivity(
        currentUser.id,
        veh.officeId,
        'IT',
        `Updated ${channel} listing for ${veh.makeModel} (${veh.regNumber})`,
        `${channel.toUpperCase()} status: ${nextPosts[channel] ? 'Posted' : 'Unpublished'}`
      );
      setState((prev) => ({
        ...prev,
        vehicles: prev.vehicles.map((v) =>
          v.id === vehicleId ? { ...v, postedOnline: nextPosts } : v
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
    },
    [appendActivity, currentUser, state.vehicles]
  );

  const updateLeadTestDrive = useCallback(
    (leadId: string, outcome: NonNullable<LeadRecord['testDriveOutcome']>) => {
      if (!currentUser) return;
      const lead = state.leads.find((l) => l.id === leadId);
      if (!lead) return;
      const log = appendActivity(
        currentUser.id,
        lead.officeId,
        'Customer',
        `Logged test-drive feedback for ${lead.clientName}`,
        `${lead.interestedVehicle} • Outcome: ${outcome}`
      );
      setState((prev) => ({
        ...prev,
        leads: prev.leads.map((l) =>
          l.id === leadId ? { ...l, testDriveOutcome: outcome } : l
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Test Drive Logged',
        message: `${lead.clientName}: ${outcome}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.leads]
  );

  const releaseSaleRegCard = useCallback(
    (saleId: string) => {
      if (!currentUser) return;
      const sale = state.sales.find((s) => s.id === saleId);
      if (!sale) return;
      const log = appendActivity(
        currentUser.id,
        sale.officeId,
        'Document',
        `Released original Registration Card to ${sale.customerName}`,
        `${sale.vehicleLabel} (${sale.regNumber}) — Final payment completed`
      );
      setState((prev) => ({
        ...prev,
        sales: prev.sales.map((s) =>
          s.id === saleId
            ? {
                ...s,
                cardHeldStatus: 'Released',
                contract: {
                  contractSigned: s.contract?.contractSigned ?? true,
                  buyerIdVerified: s.contract?.buyerIdVerified ?? true,
                  traTransferFiled: true,
                  handoverChecklistSigned: s.contract?.handoverChecklistSigned ?? true,
                  contractFileName: s.contract?.contractFileName,
                  contractNotes: s.contract?.contractNotes,
                  signedDate: s.contract?.signedDate,
                },
              }
            : s
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Registration Card Released',
        message: `Original card for ${sale.regNumber} marked Released to ${sale.customerName}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.sales]
  );

  const addAfterSalesLog = useCallback(
    (input: {
      saleId: string;
      feedback: string;
      status: AfterSalesRecord['status'];
    }) => {
      if (!currentUser) return;
      const sale = state.sales.find((s) => s.id === input.saleId);
      if (!sale) return;
      const rec: AfterSalesRecord = {
        id: createId('after'),
        saleId: sale.id,
        customerName: sale.customerName,
        regNumber: sale.regNumber,
        date: getLocalTodayIso(),
        recordedByStaffId: currentUser.id,
        feedback: input.feedback.trim(),
        status: input.status,
      };
      const log = appendActivity(
        currentUser.id,
        sale.officeId,
        'Customer',
        `After-sales follow-up with ${sale.customerName} (${sale.regNumber})`,
        `${input.status} • ${rec.feedback}`
      );
      setState((prev) => ({
        ...prev,
        afterSalesLogs: [rec, ...(prev.afterSalesLogs || [])],
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'After-Sales Logged',
        message: `Follow-up recorded for ${sale.customerName}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.sales]
  );

  const closeDailyReconciliation = useCallback(
    (input: { cashTzs: number; bankTzs: number; mobileTzs: number; notes: string }) => {
      if (!currentUser) return;
      const totalTzs = input.bankTzs + input.mobileTzs;
      const rec: DailyReconciliation = {
        id: createId('rec'),
        date: getLocalTodayIso(),
        cashTzs: 0,
        bankTzs: input.bankTzs,
        mobileTzs: input.mobileTzs,
        totalTzs,
        closedByStaffId: currentUser.id,
        notes: input.notes.trim() || 'Daily Bank & Mobile Money books verified',
      };
      const log = appendActivity(
        currentUser.id,
        currentUser.officeId,
        'Expense',
        `Closed daily Bank & Mobile reconciliation (TZS ${totalTzs.toLocaleString('en-US')})`,
        `Bank Transfer: ${input.bankTzs.toLocaleString('en-US')} • Mobile Money: ${input.mobileTzs.toLocaleString('en-US')}`
      );
      setState((prev) => ({
        ...prev,
        reconciliations: [rec, ...(prev.reconciliations || [])],
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Daily Bank & Mobile Books Closed',
        message: `Reconciliation saved for ${rec.date} (TZS ${totalTzs.toLocaleString('en-US')}).`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify]
  );

  const addGarageJob = useCallback(
    (input: {
      vehicleId: string;
      garageName: string;
      issueDescription: string;
      estimatedCostTzs: number;
    }) => {
      if (!currentUser) return;
      const veh = state.vehicles.find((v) => v.id === input.vehicleId);
      if (!veh) return;
      const isBoss = hasPermission('view_cost_profit');
      const expenseId = createId('exp');
      const job: GarageJob = {
        id: createId('gar'),
        vehicleId: veh.id,
        vehicleLabel: `${veh.makeModel} (${veh.year})`,
        regNumber: veh.regNumber,
        officeId: veh.officeId,
        garageName: input.garageName.trim(),
        issueDescription: input.issueDescription.trim(),
        estimatedCostTzs: input.estimatedCostTzs,
        status: isBoss ? 'In Garage' : 'Pending Approval',
        date: getLocalTodayIso(),
        requestedByStaffId: currentUser.id,
        linkedExpenseId: expenseId,
        previousVehicleStatus: veh.status,
      };
      const expenseEntry: ExpenseRecord = {
        id: expenseId,
        date: getLocalTodayIso(),
        time: getLocalTimeHm(),
        officeId: veh.officeId,
        recordedByStaffId: currentUser.id,
        category: 'Minor Repair',
        description: `Garage (${job.garageName}) — ${veh.regNumber}: ${job.issueDescription}`,
        amountTzs: job.estimatedCostTzs,
        status: isBoss ? 'Approved' : 'Pending',
        approvedByStaffId: isBoss ? currentUser.id : undefined,
      };
      const log = appendActivity(
        currentUser.id,
        veh.officeId,
        'Vehicle',
        `Opened garage job for ${veh.makeModel} (${veh.regNumber})`,
        `${job.garageName} • Est. TZS ${job.estimatedCostTzs.toLocaleString('en-US')} • ${job.issueDescription}`
      );
      setState((prev) => ({
        ...prev,
        garageJobs: [job, ...(prev.garageJobs || [])],
        expenses: [expenseEntry, ...prev.expenses],
        vehicles: prev.vehicles.map((v) =>
          v.id === veh.id && v.status !== 'Sold' && v.status !== 'Lipa Polepole'
            ? { ...v, status: 'In Garage' }
            : v
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Garage Job Logged',
        message: `${veh.regNumber} marked In Garage at ${job.garageName} (expense linked for approval).`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, hasPermission, notify, state.vehicles]
  );

  const updateGarageJobStatus = useCallback(
    (jobId: string, status: GarageJobStatus) => {
      if (!currentUser) return;
      const job = (state.garageJobs || []).find((g) => g.id === jobId);
      if (!job) return;
      const log = appendActivity(
        currentUser.id,
        job.officeId,
        'Vehicle',
        `Updated garage job for ${job.regNumber} -> ${status}`,
        `${job.garageName} • ${job.issueDescription}`
      );
      setState((prev) => {
        const nextJobs = (prev.garageJobs || []).map((g) =>
          g.id === jobId ? { ...g, status } : g
        );
        const hasOtherOpenJobs = nextJobs.some(
          (g) => g.id !== jobId && g.vehicleId === job.vehicleId && g.status !== 'Completed'
        );
        return {
          ...prev,
          garageJobs: nextJobs,
          vehicles: prev.vehicles.map((v) => {
            if (v.id !== job.vehicleId) return v;
            if (v.status === 'Sold' || v.status === 'Lipa Polepole') return v;
            if (status === 'Completed' && !hasOtherOpenJobs) {
              const restored =
                job.previousVehicleStatus && job.previousVehicleStatus !== 'In Garage'
                  ? job.previousVehicleStatus
                  : 'Available';
              return { ...v, status: restored };
            }
            if (status !== 'Completed') {
              return { ...v, status: 'In Garage' };
            }
            return v;
          }),
          activityLogs: [log, ...prev.activityLogs],
        };
      });
      notify({
        title: 'Garage Status Updated',
        message:
          status === 'Completed'
            ? `${job.regNumber} completed at garage and returned to yard stock.`
            : `${job.regNumber} is now ${status}.`,
        tone: status === 'Completed' ? 'success' : 'info',
      });
    },
    [appendActivity, currentUser, notify, state.garageJobs]
  );

  const updateVehicleImportStage = useCallback(
    (input: {
      vehicleId: string;
      clearingStage: ImportClearingStage;
      importOrigin?: string;
      vesselOrBlNo?: string;
      etaDate?: string;
    }) => {
      if (!currentUser) return;
      const veh = state.vehicles.find((v) => v.id === input.vehicleId);
      if (!veh) return;
      const nextStatus: VehicleStatus =
        input.clearingStage === 'Ordered'
          ? 'Ordering in Progress'
          : input.clearingStage === 'Shipped (At Sea)'
          ? 'In Transit'
          : input.clearingStage === 'Dar Port (TPA)'
          ? 'Arrived'
          : input.clearingStage === 'TRA & TBS Clearing'
          ? 'Under Inspection'
          : 'Available';

      const log = appendActivity(
        currentUser.id,
        veh.officeId,
        'Vehicle',
        `Import clearing update for ${veh.makeModel} (${veh.regNumber})`,
        `Stage: ${input.clearingStage} -> Yard Status: ${nextStatus}`
      );
      setState((prev) => ({
        ...prev,
        vehicles: prev.vehicles.map((v) =>
          v.id === input.vehicleId
            ? {
                ...v,
                clearingStage: input.clearingStage,
                status: nextStatus,
                importOrigin: input.importOrigin ?? v.importOrigin,
                vesselOrBlNo: input.vesselOrBlNo ?? v.vesselOrBlNo,
                etaDate: input.etaDate ?? v.etaDate,
                keyHolderName:
                  input.clearingStage === 'At Yard' ? 'Office Key Vault' : v.keyHolderName,
              }
            : v
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Import Stage Updated',
        message: `${veh.makeModel} moved to ${input.clearingStage}.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.vehicles]
  );

  const createDealFile = useCallback(
    (input: {
      clientName: string;
      clientPhone: string;
      officeId: string;
      dealDirection?: 'Client Buying' | 'Office Buy-In';
      visitPurpose: ClientDealFile['visitPurpose'];
      receptionNotes: string;
      assignedSalesStaffId: string;
      brokerName?: string;
      brokerPhone?: string;
      brokerCommissionPct?: number;
      buyInArrangement?: 'Direct Buy-In' | 'Consignment (Sell & Pay Owner)';
      buyInMakeModel?: string;
      buyInYear?: number;
      buyInRegNumber?: string;
      suggestedVehicleId?: string;
      isOverseasImport?: boolean;
      importOriginCountry?: string;
      requestedVehicleLabel?: string;
    }) => {
      if (!currentUser) return;
      const targetStaff = state.staff.find((s) => s.id === input.assignedSalesStaffId);
      const deskLabel =
        targetStaff?.deskLabel ||
        (targetStaff?.roleId === 'role-boss' ? 'Director Office' : targetStaff?.fullName || 'Sales Desk');
      const today = getLocalTodayIso();
      const time = getLocalTimeHm();
      const isBuyIn =
        input.dealDirection === 'Office Buy-In' ||
        input.visitPurpose === 'Sell Car to Office (Local Buy-In)';
      const isImportVisit =
        !isBuyIn &&
        (Boolean(input.isOverseasImport) ||
          input.visitPurpose === 'Overseas Import Order (30-45 Days)');
      const arrangement = isBuyIn ? input.buyInArrangement || 'Direct Buy-In' : undefined;
      const cleanBuyModel = input.buyInMakeModel?.trim() || undefined;
      const cleanBuyPlate = input.buyInRegNumber?.trim().toUpperCase() || undefined;
      const buyInLabel = cleanBuyModel
        ? `${cleanBuyModel}${input.buyInYear ? ` (${input.buyInYear})` : ''}`
        : undefined;
      const suggestedVeh =
        !isBuyIn && !isImportVisit && input.suggestedVehicleId
          ? state.vehicles.find((v) => v.id === input.suggestedVehicleId)
          : undefined;
      const cleanRequestedLabel = input.requestedVehicleLabel?.trim() || undefined;

      const newDeal: ClientDealFile = {
        id: createId('deal'),
        createdAtDate: today,
        createdAtTime: time,
        officeId: input.officeId,
        dealDirection: isBuyIn ? 'Office Buy-In' : 'Client Buying',
        buyInArrangement: arrangement,
        clientName: input.clientName.trim(),
        clientPhone: input.clientPhone.trim(),
        visitPurpose: isBuyIn ? 'Sell Car to Office (Local Buy-In)' : input.visitPurpose,
        receptionNotes: input.receptionNotes.trim(),
        receivedByStaffId: currentUser.id,
        assignedSalesStaffId: input.assignedSalesStaffId,
        assignedDeskLabel: deskLabel,
        brokerName: input.brokerName?.trim() || undefined,
        brokerPhone: input.brokerPhone?.trim() || undefined,
        brokerCommissionPct:
          input.brokerCommissionPct && input.brokerCommissionPct > 0
            ? input.brokerCommissionPct
            : undefined,
        buyInMakeModel: cleanBuyModel,
        buyInYear: input.buyInYear,
        buyInRegNumber: cleanBuyPlate,
        selectedVehicleId: suggestedVeh?.id,
        selectedVehicleLabel:
          buyInLabel ||
          (suggestedVeh ? `${suggestedVeh.makeModel} (${suggestedVeh.year})` : undefined) ||
          cleanRequestedLabel,
        selectedRegNumber: cleanBuyPlate || suggestedVeh?.regNumber,
        isOverseasImport: isImportVisit,
        importOriginCountry: isImportVisit ? input.importOriginCountry || 'Japan' : undefined,
        importExpectedDays: isImportVisit ? '30-45 Days' : undefined,
        requestedFixes: [],
        dealOutcome: 'Pending',
        stage: 'At Sales Desk',
        history: [
          {
            stage: 'At Sales Desk',
            actorName: currentUser.fullName,
            actorRole: currentRole?.name || 'Customer Care / Secretary',
            timestamp: `${today} ${time}`,
            note: isBuyIn
              ? `OFFICE BUY-IN (Car Seller${input.brokerName ? ` via Broker ${input.brokerName.trim()}` : ''}) registered at front desk${buyInLabel ? ` — Vehicle: ${buyInLabel}${cleanBuyPlate ? ` (${cleanBuyPlate})` : ''}` : ''}. Routed to ${deskLabel} (${targetStaff?.fullName || 'Assigned Officer'}). ${input.receptionNotes.trim()}`
              : `Client registered at front desk and routed to ${deskLabel} (${targetStaff?.fullName || 'Assigned Officer'}). ${input.receptionNotes.trim()}`,
          },
        ],
      };

      const visitor: VisitorLog = {
        id: createId('vis'),
        date: today,
        timeIn: time,
        officeId: input.officeId,
        visitorName: newDeal.clientName,
        phone: newDeal.clientPhone,
        category: newDeal.brokerName ? 'Broker / Dalali' : 'Walk-in Buyer',
        purpose: `${newDeal.visitPurpose}${buyInLabel ? ` (${buyInLabel})` : ''} — Routed to ${deskLabel}`,
        meetingWithStaffId: input.assignedSalesStaffId,
        recordedByStaffId: currentUser.id,
      };

      const log = appendActivity(
        currentUser.id,
        input.officeId,
        'Customer',
        isBuyIn
          ? `Opened Buy-In seller file for ${newDeal.clientName}${buyInLabel ? ` (${buyInLabel})` : ''} -> ${deskLabel}`
          : `Opened client file for ${newDeal.clientName} -> ${deskLabel}`,
        `${newDeal.visitPurpose} • Assigned to ${targetStaff?.fullName || deskLabel}`
      );

      setState((prev) => ({
        ...prev,
        dealFiles: [newDeal, ...(prev.dealFiles || [])],
        visitors: [visitor, ...prev.visitors],
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: isBuyIn ? `Seller / Buy-In Routed to ${deskLabel}` : `Client Routed to ${deskLabel}`,
        message: `${newDeal.clientName}'s file is now live on ${targetStaff?.fullName || deskLabel}'s dashboard.`,
        tone: 'success',
      });
    },
    [appendActivity, currentRole?.name, currentUser, notify, state.staff, state.vehicles]
  );

  const forwardDealToInspector = useCallback(
    (input: {
      dealId: string;
      assignedInspectorStaffId: string;
      salesNotes: string;
      suggestedVehicleId?: string;
      customVehicleLabel?: string;
      isOverseasImport?: boolean;
      importOriginCountry?: string;
    }) => {
      if (!currentUser) return;
      const deal = (state.dealFiles || []).find((d) => d.id === input.dealId);
      if (!deal) return;
      const isBoss = currentRole?.id === 'role-boss';
      if (!isBoss && deal.assignedSalesStaffId !== currentUser.id) {
        notify({
          title: 'Access Restricted',
          message: `This client belongs strictly to ${deal.assignedDeskLabel} for commission protection.`,
          tone: 'danger',
        });
        return;
      }
      const veh = input.suggestedVehicleId
        ? state.vehicles.find((v) => v.id === input.suggestedVehicleId)
        : undefined;
      const customLabel = !veh ? input.customVehicleLabel?.trim() || undefined : undefined;
      const inspector =
        state.staff.find((s) => s.id === input.assignedInspectorStaffId && s.status === 'Active') ||
        state.staff.find((s) => s.roleId === 'role-operations' && s.status === 'Active');
      const inspectorLabel = inspector?.deskLabel || inspector?.fullName || 'Vehicle Inspector';
      const stamp = `${getLocalTodayIso()} ${getLocalTimeHm()}`;

      const log = appendActivity(
        currentUser.id,
        deal.officeId,
        'Vehicle',
        `Forwarded client ${deal.clientName} to ${inspectorLabel} (${inspector?.fullName || 'Vehicle Inspector'})`,
        `${deal.assignedDeskLabel} • ${veh ? `${veh.makeModel} (${veh.regNumber})` : customLabel ? customLabel : input.isOverseasImport ? 'Overseas Import (30-45 Days)' : 'Yard Vehicle Inspection'}`
      );

      setState((prev) => ({
        ...prev,
        dealFiles: (prev.dealFiles || []).map((d) =>
          d.id === input.dealId
            ? {
                ...d,
                stage: 'At Vehicle Inspector',
                inspectorStaffId: inspector?.id || d.inspectorStaffId,
                assignedInspectorLabel: inspectorLabel,
                selectedVehicleId: veh ? veh.id : customLabel ? undefined : d.selectedVehicleId,
                selectedVehicleLabel: veh
                  ? `${veh.makeModel} (${veh.year})`
                  : customLabel || d.selectedVehicleLabel,
                selectedRegNumber: veh
                  ? veh.regNumber
                  : customLabel
                  ? 'SOURCED-ORDER'
                  : d.selectedRegNumber,
                isOverseasImport: input.isOverseasImport ?? d.isOverseasImport,
                importOriginCountry: input.importOriginCountry || d.importOriginCountry,
                importExpectedDays:
                  input.isOverseasImport || d.isOverseasImport ? '30-45 Days' : d.importExpectedDays,
                history: [
                  ...d.history,
                  {
                    stage: 'At Vehicle Inspector',
                    actorName: currentUser.fullName,
                    actorRole: currentUser.deskLabel || currentRole?.name || 'Sales Executive',
                    timestamp: stamp,
                    note: `Assigned strictly to ${inspectorLabel} (${inspector?.fullName || 'Vehicle Inspector'}). ${input.salesNotes.trim() || 'Forwarded for yard inspection.'}`,
                  },
                ],
              }
            : d
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: `Sent to ${inspectorLabel}`,
        message: `${deal.clientName}'s file assigned exclusively to ${inspector?.fullName || inspectorLabel}.`,
        tone: 'info',
      });
    },
    [appendActivity, currentRole?.id, currentRole?.name, currentUser, notify, state.dealFiles, state.staff, state.vehicles]
  );

  const inspectorReturnDealToSales = useCallback(
    (input: {
      dealId: string;
      selectedVehicleId?: string;
      customImportVehicleLabel?: string;
      isOverseasImport?: boolean;
      importOriginCountry?: string;
      importExpectedDays?: string;
      requestedFixes: DealFixItem[];
      inspectorNotes: string;
      buyInMakeModel?: string;
      buyInYear?: number;
      buyInRegNumber?: string;
      buyInChassisNo?: string;
      buyInEngineNumber?: string;
      buyInColor?: string;
      buyInMileageKm?: number;
      buyInChassisTamperFree?: boolean;
    }) => {
      if (!currentUser) return;
      const deal = (state.dealFiles || []).find((d) => d.id === input.dealId);
      if (!deal) return;
      const isBoss = currentRole?.id === 'role-boss';
      if (!isBoss && deal.inspectorStaffId && deal.inspectorStaffId !== currentUser.id) {
        notify({
          title: 'Inspector Ownership Protected',
          message: `This inspection belongs strictly to ${deal.assignedInspectorLabel || 'another Inspector'} for commission accuracy.`,
          tone: 'danger',
        });
        return;
      }
      const isBuyIn = deal.dealDirection === 'Office Buy-In';
      const veh = input.selectedVehicleId
        ? state.vehicles.find((v) => v.id === input.selectedVehicleId)
        : undefined;
      const stamp = `${getLocalTodayIso()} ${getLocalTimeHm()}`;
      const buyModel = input.buyInMakeModel?.trim() || deal.buyInMakeModel;
      const buyYear = input.buyInYear || deal.buyInYear;
      const buyPlate = input.buyInRegNumber?.trim().toUpperCase() || deal.buyInRegNumber;
      const customTypedLabel = !veh ? input.customImportVehicleLabel?.trim() || undefined : undefined;
      const vehicleLabel = isBuyIn
        ? buyModel
          ? `${buyModel}${buyYear ? ` (${buyYear})` : ''}`
          : deal.selectedVehicleLabel || 'Seller Vehicle'
        : veh
        ? `${veh.makeModel} (${veh.year})`
        : customTypedLabel || deal.selectedVehicleLabel || 'Selected Vehicle';
      const regNo = isBuyIn
        ? buyPlate || 'TBD'
        : veh
        ? veh.regNumber
        : input.isOverseasImport
        ? 'IMPORT-ORDER'
        : customTypedLabel
        ? 'SOURCED-ORDER'
        : deal.selectedRegNumber || 'TBD';
      const fixesSummary =
        input.requestedFixes.length > 0
          ? input.requestedFixes.map((f) => f.description).join('; ')
          : 'No repairs needed';
      const chassisInfo = isBuyIn
        ? ` • Chassis: ${input.buyInChassisNo?.trim().toUpperCase() || '—'} • Engine: ${input.buyInEngineNumber?.trim().toUpperCase() || '—'} • ${input.buyInChassisTamperFree ? 'Chassis/Engine Verified Clean' : 'Chassis Check Flagged'}`
        : '';
      const log = appendActivity(
        currentUser.id,
        deal.officeId,
        'Vehicle',
        `Inspected ${vehicleLabel} for ${deal.clientName} -> Returned to ${deal.assignedDeskLabel}`,
        `${input.requestedFixes.length} fix(es): ${fixesSummary}${chassisInfo}${input.inspectorNotes.trim() ? ` • ${input.inspectorNotes.trim()}` : ''}`
      );

      setState((prev) => ({
        ...prev,
        dealFiles: (prev.dealFiles || []).map((d) =>
          d.id === input.dealId
            ? {
                ...d,
                stage: 'Returned to Sales',
                inspectorStaffId: currentUser.id,
                selectedVehicleId: veh ? veh.id : customTypedLabel ? undefined : d.selectedVehicleId,
                selectedVehicleLabel: vehicleLabel,
                selectedRegNumber: regNo,
                buyInMakeModel: buyModel ?? d.buyInMakeModel,
                buyInYear: buyYear ?? d.buyInYear,
                buyInRegNumber: buyPlate ?? d.buyInRegNumber,
                buyInChassisNo: input.buyInChassisNo?.trim().toUpperCase() || d.buyInChassisNo,
                buyInEngineNumber:
                  input.buyInEngineNumber?.trim().toUpperCase() || d.buyInEngineNumber,
                buyInColor: input.buyInColor?.trim() || d.buyInColor,
                buyInMileageKm: input.buyInMileageKm ?? d.buyInMileageKm,
                buyInChassisTamperFree: input.buyInChassisTamperFree ?? d.buyInChassisTamperFree,
                isOverseasImport: input.isOverseasImport ?? d.isOverseasImport,
                importOriginCountry: input.importOriginCountry || d.importOriginCountry,
                importExpectedDays:
                  input.isOverseasImport || d.isOverseasImport
                    ? input.importExpectedDays || '30-45 Days'
                    : undefined,
                requestedFixes: input.requestedFixes,
                inspectorNotes: input.inspectorNotes.trim(),
                history: [
                  ...d.history,
                  {
                    stage: 'Returned to Sales',
                    actorName: currentUser.fullName,
                    actorRole: currentUser.deskLabel || 'Vehicle Inspector',
                    timestamp: stamp,
                    note: isBuyIn
                      ? `Buy-In Physical & Ownership Check for ${vehicleLabel} (${regNo}). Chassis: ${input.buyInChassisNo?.trim().toUpperCase() || '—'}, Engine: ${input.buyInEngineNumber?.trim().toUpperCase() || '—'}, Serial Check: ${input.buyInChassisTamperFree ? 'CLEAN / MATCHED' : 'WARNING'}. Needed repairs (${input.requestedFixes.length}): ${fixesSummary}. ${input.inspectorNotes.trim()}`
                      : `Selected ${vehicleLabel} (${regNo}). Client requested ${input.requestedFixes.length} fix(es): ${fixesSummary}. ${input.inspectorNotes.trim()}`,
                  },
                ],
              }
            : d
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: `Returned to ${deal.assignedDeskLabel}`,
        message: isBuyIn
          ? `Physical inspection check & ${input.requestedFixes.length} repair note(s) returned to Sales.`
          : `Inspection report & ${input.requestedFixes.length} requested fixes sent back to Sales.`,
        tone: 'success',
      });
    },
    [appendActivity, currentRole?.id, currentUser, notify, state.dealFiles, state.vehicles]
  );

  const salesCloseBuyInToBoss = useCallback(
    (input: {
      dealId: string;
      buyInArrangement?: 'Direct Buy-In' | 'Consignment (Sell & Pay Owner)';
      agreedPurchasePriceTzs: number;
      paymentMethod: 'Bank Transfer' | 'Mobile Money';
      sellerBankDetails: string;
      verification: LocalPurchaseVerification;
      regCardFileName: string;
      regCardFileDataUrl?: string;
      nidaFileName: string;
      nidaFileDataUrl?: string;
      contractFileName: string;
      contractFileDataUrl?: string;
      policeFileName: string;
      policeFileDataUrl?: string;
      brokerName?: string;
      brokerPhone?: string;
    }) => {
      if (!currentUser) return;
      const deal = (state.dealFiles || []).find((d) => d.id === input.dealId);
      if (!deal) return;
      const isBoss = currentRole?.id === 'role-boss';
      if (!isBoss && deal.assignedSalesStaffId !== currentUser.id) {
        notify({
          title: 'Sales Ownership Protected',
          message: `Only ${deal.assignedDeskLabel} can close this buy-in file.`,
          tone: 'danger',
        });
        return;
      }

      const today = getLocalTodayIso();
      const time = getLocalTimeHm();
      const stamp = `${today} ${time}`;
      const enrichedVerification: LocalPurchaseVerification = {
        ...input.verification,
        sellerIdFileName: input.nidaFileName,
        sellerIdFileDataUrl: input.nidaFileDataUrl,
        regCardFileName: input.regCardFileName,
        regCardFileDataUrl: input.regCardFileDataUrl,
        agreementFileName: input.contractFileName,
        agreementFileDataUrl: input.contractFileDataUrl,
        policeFileName: input.policeFileName,
        policeFileDataUrl: input.policeFileDataUrl,
        verifiedByStaffName: currentUser.fullName,
        verifiedDate: today,
      };
      const checksPassed = [
        enrichedVerification.originalRegCardVerified,
        enrichedVerification.traOwnershipChecked,
        enrichedVerification.policeInterpolClearance,
        enrichedVerification.chassisEnginePhysicalMatch,
        enrichedVerification.bankLoanLienFreeChecked,
        enrichedVerification.localGovtLetterVerified,
        enrichedVerification.signedAgreementVerified,
      ].filter(Boolean).length;

      const log = appendActivity(
        currentUser.id,
        deal.officeId,
        'Vehicle',
        `Office Buy-In submitted for ${deal.selectedVehicleLabel || 'Vehicle'} (${deal.selectedRegNumber || ''}) -> Sent to Boss`,
        `Purchase Price: TZS ${input.agreedPurchasePriceTzs.toLocaleString('en-US')} • Ownership Checks: ${checksPassed}/7 • Seller NIDA: ${enrichedVerification.sellerNida} • All 4 documents archived`
      );

      setState((prev) => ({
        ...prev,
        dealFiles: (prev.dealFiles || []).map((d) =>
          d.id === input.dealId
            ? {
                ...d,
                stage: 'At Boss Review',
                dealOutcome: 'Won',
                buyInArrangement: input.buyInArrangement ?? d.buyInArrangement ?? 'Direct Buy-In',
                agreedPriceTzs: input.agreedPurchasePriceTzs,
                paymentType: 'Cash',
                depositPaidTzs: input.agreedPurchasePriceTzs,
                paymentMethod: input.paymentMethod,
                buyInSellerBankDetails: input.sellerBankDetails.trim(),
                buyInVerification: enrichedVerification,
                customerNida: enrichedVerification.sellerNida,
                regCardFileName: input.regCardFileName,
                regCardFileDataUrl: input.regCardFileDataUrl,
                nidaFileName: input.nidaFileName,
                nidaFileDataUrl: input.nidaFileDataUrl,
                contractFileName: input.contractFileName,
                contractFileDataUrl: input.contractFileDataUrl,
                buyInPoliceFileName: input.policeFileName,
                buyInPoliceFileDataUrl: input.policeFileDataUrl,
                brokerName: (input.brokerName ?? d.brokerName)?.trim() || undefined,
                brokerPhone: (input.brokerPhone ?? d.brokerPhone)?.trim() || undefined,
                history: [
                  ...d.history,
                  {
                    stage: 'At Boss Review',
                    actorName: currentUser.fullName,
                    actorRole: currentUser.deskLabel || 'Sales Executive',
                    timestamp: stamp,
                    note: `BUY-IN SUBMITTED at TZS ${input.agreedPurchasePriceTzs.toLocaleString('en-US')} (${input.paymentMethod} to ${input.sellerBankDetails.trim()}). Ownership Verification: ${checksPassed}/7 PASSED. Seller NIDA: ${enrichedVerification.sellerNida}, Witness: ${enrichedVerification.witness1Name}. 4 documents sent directly to Boss for approval.`,
                  },
                ],
              }
            : d
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: 'Buy-In Submitted to Boss',
        message: `${deal.selectedVehicleLabel || deal.clientName}'s ownership documents (${checksPassed}/7 checks) sent directly to Boss.`,
        tone: 'success',
      });
    },
    [appendActivity, currentRole?.id, currentUser, notify, state.dealFiles]
  );

  const salesCloseDealToAccountant = useCallback(
    (input: {
      dealId: string;
      agreedPriceTzs: number;
      paymentType: 'Cash' | 'Lipa Polepole';
      paymentFrequency?: LipaPaymentFrequency;
      depositPaidTzs: number;
      repaymentMonths: number;
      paymentMethod: 'Cash' | 'Bank Transfer' | 'Mobile Money';
      paymentReference: string;
      receiptFileName: string;
      receiptFileDataUrl?: string;
      receiptAmountVerified: boolean;
      customerNida: string;
      nidaFileName: string;
      nidaFileDataUrl?: string;
      contractFileName: string;
      contractFileDataUrl?: string;
      regCardFileName: string;
      regCardFileDataUrl?: string;
      guarantorName?: string;
      guarantorPhone?: string;
      brokerName?: string;
      brokerPhone?: string;
      brokerCommissionPct?: number;
    }) => {
      if (!currentUser) return;
      const deal = (state.dealFiles || []).find((d) => d.id === input.dealId);
      if (!deal) return;
      const isBoss = currentRole?.id === 'role-boss';
      if (!isBoss && deal.assignedSalesStaffId !== currentUser.id) {
        notify({
          title: 'Sales Ownership Protected',
          message: `Only ${deal.assignedDeskLabel} can close this client's deal.`,
          tone: 'danger',
        });
        return;
      }

      const today = getLocalTodayIso();
      const time = getLocalTimeHm();
      const stamp = `${today} ${time}`;
      const isLipa = input.paymentType === 'Lipa Polepole';
      const deposit = isLipa ? Math.max(0, input.depositPaidTzs) : input.agreedPriceTzs;
      const remaining = Math.max(0, input.agreedPriceTzs - deposit);
      const months = isLipa ? Math.max(1, input.repaymentMonths) : 1;
      const frequency: LipaPaymentFrequency = isLipa ? input.paymentFrequency || 'Monthly' : 'Monthly';
      const monthly = isLipa ? Math.round(remaining / months) : 0;
      const daily = isLipa ? Math.round(remaining / Math.max(1, months * 30)) : 0;
      const dueOffsetDays =
        frequency === 'Daily'
          ? 1
          : frequency === 'Weekly'
          ? 7
          : frequency === 'Flexible'
          ? months * 30
          : 30;
      const cashlessMethod: 'Bank Transfer' | 'Mobile Money' =
        input.paymentMethod === 'Mobile Money' ? 'Mobile Money' : 'Bank Transfer';
      const cleanReceiptName = isLipa ? undefined : input.receiptFileName || undefined;
      const cleanReceiptUrl = isLipa ? undefined : input.receiptFileDataUrl;
      const fixesEstimate = deal.requestedFixes.reduce((acc, f) => acc + f.estimatedCostTzs, 0);
      const brokerPct = input.brokerCommissionPct ?? deal.brokerCommissionPct ?? 0;
      const brokerAmt = brokerPct > 0 ? Math.round((input.agreedPriceTzs * brokerPct) / 100) : 0;

      const saleId = createId('sale');
      const newSale: SaleRecord = {
        id: saleId,
        vehicleId: deal.selectedVehicleId || `import-${deal.id}`,
        vehicleLabel: deal.selectedVehicleLabel || 'Vehicle Deal',
        regNumber: deal.selectedRegNumber || (deal.isOverseasImport ? 'IMPORT-ORDER' : 'PENDING'),
        salesStaffId: deal.assignedSalesStaffId || currentUser.id,
        officeId: deal.officeId,
        customerName: deal.clientName,
        customerPhone: deal.clientPhone,
        customerNida: input.customerNida.trim(),
        paymentType: input.paymentType,
        paymentFrequency: isLipa ? frequency : undefined,
        totalPriceTzs: input.agreedPriceTzs,
        depositTzs: deposit,
        monthlyInstallmentTzs: monthly,
        dailyInstallmentTzs: isLipa ? daily : undefined,
        totalMonths: months,
        nextDueDate: isLipa ? addDaysIso(today, dueOffsetDays) : undefined,
        guarantorName: input.guarantorName?.trim() || undefined,
        guarantorPhone: input.guarantorPhone?.trim() || undefined,
        cardHeldStatus: isLipa ? 'Held Until Final Payment' : 'Released',
        approvalStatus: 'Pending Approval',
        createdAtDate: today,
        createdAtTime: time,
        brokerName: (input.brokerName ?? deal.brokerName)?.trim() || undefined,
        brokerPhone: (input.brokerPhone ?? deal.brokerPhone)?.trim() || undefined,
        brokerCommissionPct: brokerPct > 0 ? brokerPct : undefined,
        brokerCommissionTzs: brokerAmt > 0 ? brokerAmt : undefined,
        repairServicesCostTzs: fixesEstimate,
        inspectorStaffId: deal.inspectorStaffId,
        receiptFileName: cleanReceiptName,
        receiptFileDataUrl: cleanReceiptUrl,
        nidaFileName: input.nidaFileName,
        nidaFileDataUrl: input.nidaFileDataUrl,
        contractFileDataUrl: input.contractFileDataUrl,
        regCardFileName: input.regCardFileName,
        regCardFileDataUrl: input.regCardFileDataUrl,
        isOverseasImportOrder: deal.isOverseasImport,
        importWindowDays: deal.isOverseasImport ? deal.importExpectedDays || '30-45 Days' : undefined,
        dealFileId: deal.id,
        contract: {
          contractSigned: true,
          buyerIdVerified: true,
          traTransferFiled: false,
          handoverChecklistSigned: true,
          contractFileName: input.contractFileName,
          contractNotes: isLipa
            ? `Lipa Polepole (${frequency}): Deposit TZS ${deposit.toLocaleString('en-US')} • Duration ${months} months (${(months / 12).toFixed(1)} yrs) • NIDA ${input.customerNida.trim()}`
            : `Full payment receipt verified (${cleanReceiptName || 'Uploaded'}) • Reg Card: ${input.regCardFileName}`,
          signedDate: today,
        },
        payments:
          deposit > 0
            ? [
                {
                  id: createId('pay'),
                  date: today,
                  time,
                  amountTzs: deposit,
                  recordedByStaffId: currentUser.id,
                  method: cashlessMethod,
                  reference: input.paymentReference.trim() || `RCPT-${Date.now().toString().slice(-4)}`,
                  receiptFileName: input.receiptFileName,
                  receiptFileDataUrl: input.receiptFileDataUrl,
                },
              ]
            : [],
      };

      const nextVehStatus: VehicleStatus = deal.isOverseasImport
        ? 'Ordering in Progress'
        : isLipa
        ? 'Lipa Polepole'
        : 'Sold';

      const log = appendActivity(
        currentUser.id,
        deal.officeId,
        isLipa ? 'Lipa Polepole' : 'Sale',
        `Deal WON for ${deal.clientName} (${newSale.vehicleLabel}) -> Sent to Accountant`,
        isLipa
          ? `Price: TZS ${input.agreedPriceTzs.toLocaleString('en-US')} • Deposit: TZS ${deposit.toLocaleString('en-US')} (${frequency}) • NIDA & Contract verified`
          : `Price: TZS ${input.agreedPriceTzs.toLocaleString('en-US')} • Paid: TZS ${deposit.toLocaleString('en-US')} • Receipt: ${cleanReceiptName || 'Verified'} • NIDA & Contract verified`
      );

      setState((prev) => ({
        ...prev,
        // If deal was previously returned and re-closed, replace old declined/pending sale cleanly
        sales: [
          newSale,
          ...prev.sales.filter((s) => !(s.dealFileId === deal.id && s.approvalStatus !== 'Approved')),
        ],
        vehicles: deal.selectedVehicleId
          ? prev.vehicles.map((v) =>
              v.id === deal.selectedVehicleId
                ? {
                    ...v,
                    status: nextVehStatus,
                    keyHolderName: isLipa
                      ? 'Released to Buyer (Card Held)'
                      : deal.isOverseasImport
                      ? 'Overseas Import (30-45 Days)'
                      : 'Handed to Owner',
                  }
                : v
            )
          : prev.vehicles,
        dealFiles: (prev.dealFiles || []).map((d) =>
          d.id === input.dealId
            ? {
                ...d,
                stage: 'At Accountant',
                dealOutcome: 'Won',
                agreedPriceTzs: input.agreedPriceTzs,
                paymentType: input.paymentType,
                paymentFrequency: isLipa ? frequency : undefined,
                depositPaidTzs: deposit,
                repaymentMonths: months,
                paymentMethod: cashlessMethod,
                paymentReference: input.paymentReference.trim(),
                receiptFileName: cleanReceiptName,
                receiptFileDataUrl: cleanReceiptUrl,
                receiptAmountVerified: isLipa ? false : input.receiptAmountVerified,
                customerNida: input.customerNida.trim(),
                nidaFileName: input.nidaFileName,
                nidaFileDataUrl: input.nidaFileDataUrl,
                contractFileName: input.contractFileName,
                contractFileDataUrl: input.contractFileDataUrl,
                regCardFileName: input.regCardFileName,
                regCardFileDataUrl: input.regCardFileDataUrl,
                guarantorName: input.guarantorName?.trim() || undefined,
                guarantorPhone: input.guarantorPhone?.trim() || undefined,
                brokerName: (input.brokerName ?? d.brokerName)?.trim() || undefined,
                brokerPhone: (input.brokerPhone ?? d.brokerPhone)?.trim() || undefined,
                brokerCommissionPct: brokerPct > 0 ? brokerPct : undefined,
                brokerCommissionTzs: brokerAmt > 0 ? brokerAmt : undefined,
                repairCostTzs: fixesEstimate,
                linkedSaleId: saleId,
                history: [
                  ...d.history,
                  {
                    stage: 'At Accountant',
                    actorName: currentUser.fullName,
                    actorRole: currentUser.deskLabel || 'Sales Executive',
                    timestamp: stamp,
                    note: isLipa
                      ? `Deal WON (Lipa Polepole — ${frequency}) at TZS ${input.agreedPriceTzs.toLocaleString('en-US')}. Deposit TZS ${deposit.toLocaleString('en-US')}. Contract, Reg Card & NIDA verified and sent to Accountant.`
                      : `Deal WON (Full Payment) at TZS ${input.agreedPriceTzs.toLocaleString('en-US')}. Paid TZS ${deposit.toLocaleString('en-US')}. Receipt (${cleanReceiptName || 'Verified'}), Contract, Reg Card & NIDA verified and sent to Accountant.`,
                  },
                ],
              }
            : d
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: 'Deal Won — Sent to Accountant',
        message: isLipa
          ? `${deal.clientName}'s Lipa Polepole file & documents forwarded to Accountant for costing.`
          : `${deal.clientName}'s verified receipt & documents forwarded to Accountant for costing.`,
        tone: 'success',
      });
    },
    [appendActivity, currentRole?.id, currentUser, notify, state.dealFiles]
  );

  const accountantReturnDealToSales = useCallback(
    (input: { dealId: string; reason: string }) => {
      if (!currentUser) return;
      const deal = (state.dealFiles || []).find((d) => d.id === input.dealId);
      if (!deal) return;
      const cleanReason =
        input.reason.trim() || 'Payment reference or supporting documents need correction';
      const stamp = `${getLocalTodayIso()} ${getLocalTimeHm()}`;
      const log = appendActivity(
        currentUser.id,
        deal.officeId,
        'Sale',
        `Accountant returned deal for ${deal.clientName} to ${deal.assignedDeskLabel}`,
        `Reason: ${cleanReason}`
      );
      setState((prev) => ({
        ...prev,
        sales: deal.linkedSaleId
          ? prev.sales.map((s) =>
              s.id === deal.linkedSaleId && s.approvalStatus === 'Pending Approval'
                ? { ...s, approvalStatus: 'Declined' }
                : s
            )
          : prev.sales,
        vehicles: deal.selectedVehicleId
          ? prev.vehicles.map((v) =>
              v.id === deal.selectedVehicleId ? { ...v, status: 'Available', keyHolderName: 'Office Key Vault' } : v
            )
          : prev.vehicles,
        dealFiles: (prev.dealFiles || []).map((d) =>
          d.id === input.dealId
            ? {
                ...d,
                stage: 'Returned to Sales',
                dealOutcome: 'Pending',
                salesPendingNote: `Accountant returned: ${cleanReason}`,
                history: [
                  ...d.history,
                  {
                    stage: 'Returned to Sales',
                    actorName: currentUser.fullName,
                    actorRole: 'Accountant',
                    timestamp: stamp,
                    note: `Returned to ${deal.assignedDeskLabel} for correction: ${cleanReason}`,
                  },
                ],
              }
            : d
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: 'Deal Returned to Sales',
        message: `${deal.clientName}'s file returned to ${deal.assignedDeskLabel} for correction.`,
        tone: 'warning',
      });
    },
    [appendActivity, currentUser, notify, state.dealFiles]
  );

  const accountantSubmitDealToBoss = useCallback(
    (input: {
      dealId: string;
      repairCostTzs: number;
      pricedFixes?: DealFixItem[];
      extraExpenses?: DealFixItem[];
      salesCommissionTzs: number;
      brokerName?: string;
      brokerPhone?: string;
      brokerCommissionPct?: number;
      brokerCommissionTzs: number;
      inspectorFeeTzs: number;
      otherExpensesTzs: number;
      accountantNotes: string;
      paymentReference?: string;
    }) => {
      if (!currentUser) return;
      const deal = (state.dealFiles || []).find((d) => d.id === input.dealId);
      if (!deal) return;

      const stamp = `${getLocalTodayIso()} ${getLocalTimeHm()}`;
      const finalBrokerName = (input.brokerName ?? deal.brokerName)?.trim() || undefined;
      const finalBrokerPhone = (input.brokerPhone ?? deal.brokerPhone)?.trim() || undefined;
      const finalBrokerPct =
        typeof input.brokerCommissionPct === 'number' && input.brokerCommissionPct > 0
          ? input.brokerCommissionPct
          : deal.brokerCommissionPct;
      const totalDealCosts =
        input.repairCostTzs +
        input.salesCommissionTzs +
        input.brokerCommissionTzs +
        input.inspectorFeeTzs +
        input.otherExpensesTzs;

      const log = appendActivity(
        currentUser.id,
        deal.officeId,
        'Expense',
        `Accountant completed deal costing for ${deal.clientName} -> Sent to Boss`,
        `Total deal costs: TZS ${totalDealCosts.toLocaleString('en-US')} (Repairs ${input.repairCostTzs.toLocaleString('en-US')}, Sales ${input.salesCommissionTzs.toLocaleString('en-US')}, Broker${finalBrokerPct ? ` ${finalBrokerPct}%` : ''} ${input.brokerCommissionTzs.toLocaleString('en-US')}, Inspector ${input.inspectorFeeTzs.toLocaleString('en-US')}, Extra ${input.otherExpensesTzs.toLocaleString('en-US')})`
      );

      setState((prev) => ({
        ...prev,
        sales: deal.linkedSaleId
          ? prev.sales.map((s) =>
              s.id === deal.linkedSaleId
                ? {
                    ...s,
                    brokerName: finalBrokerName ?? s.brokerName,
                    brokerPhone: finalBrokerPhone ?? s.brokerPhone,
                    brokerCommissionPct: finalBrokerPct ?? s.brokerCommissionPct,
                    repairServicesCostTzs: input.repairCostTzs,
                    salesCommissionTzs: input.salesCommissionTzs,
                    inspectorStaffId: deal.inspectorStaffId ?? s.inspectorStaffId,
                    brokerCommissionTzs: input.brokerCommissionTzs,
                    inspectorFeeTzs: input.inspectorFeeTzs,
                    otherDealExpensesTzs: input.otherExpensesTzs,
                  }
                : s
            )
          : prev.sales,
        dealFiles: (prev.dealFiles || []).map((d) =>
          d.id === input.dealId
            ? {
                ...d,
                stage: 'At Boss Review',
                accountantStaffId: currentUser.id,
                requestedFixes: input.pricedFixes ?? d.requestedFixes,
                accountantExtraExpenses: input.extraExpenses ?? d.accountantExtraExpenses,
                brokerName: finalBrokerName,
                brokerPhone: finalBrokerPhone,
                brokerCommissionPct: finalBrokerPct,
                repairCostTzs: input.repairCostTzs,
                salesCommissionTzs: input.salesCommissionTzs,
                brokerCommissionTzs: input.brokerCommissionTzs,
                inspectorFeeTzs: input.inspectorFeeTzs,
                otherExpensesTzs: input.otherExpensesTzs,
                paymentReference: input.paymentReference?.trim() || d.paymentReference,
                accountantNotes: input.accountantNotes.trim(),
                accountantVerifiedAt: stamp,
                history: [
                  ...d.history,
                  {
                    stage: 'At Boss Review',
                    actorName: currentUser.fullName,
                    actorRole: 'Accountant',
                    timestamp: stamp,
                    note: `Financial costing verified: Repairs TZS ${input.repairCostTzs.toLocaleString('en-US')}, Sales Comm TZS ${input.salesCommissionTzs.toLocaleString('en-US')}, Broker${finalBrokerName ? ` (${finalBrokerName}${finalBrokerPct ? ` ${finalBrokerPct}%` : ''})` : ''} TZS ${input.brokerCommissionTzs.toLocaleString('en-US')}, Inspector TZS ${input.inspectorFeeTzs.toLocaleString('en-US')}, Extra Expenses TZS ${input.otherExpensesTzs.toLocaleString('en-US')}. Submitted to Boss.`,
                  },
                ],
              }
            : d
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: 'Submitted to Boss for Approval',
        message: `Financial breakdown for ${deal.clientName} sent to Director.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.dealFiles]
  );

  const bossApproveDealAndProfit = useCallback(
    (input: {
      dealId: string;
      bossProfitTzs?: number;
      bossProfitNote?: string;
      targetSellingPriceTzs?: number;
    }) => {
      if (!currentUser) return;
      const deal = (state.dealFiles || []).find((d) => d.id === input.dealId);
      if (!deal) return;

      const stamp = `${getLocalTodayIso()} ${getLocalTimeHm()}`;
      const isBuyIn = deal.dealDirection === 'Office Buy-In';

      if (isBuyIn) {
        const extraCosts =
          (deal.repairCostTzs || 0) +
          (deal.salesCommissionTzs || 0) +
          (deal.brokerCommissionTzs || 0) +
          (deal.inspectorFeeTzs || 0) +
          (deal.otherExpensesTzs || 0);
        const totalLandedCost = (deal.agreedPriceTzs || 0) + extraCosts;
        const targetSellPrice =
          input.targetSellingPriceTzs && input.targetSellingPriceTzs > 0
            ? Math.round(input.targetSellingPriceTzs)
            : Math.round(totalLandedCost * 1.15);
        const isConsign = deal.buyInArrangement === 'Consignment (Sell & Pay Owner)';
        const newVehId = createId('veh');
        const newVehicle: Vehicle = {
          id: newVehId,
          makeModel: deal.buyInMakeModel || deal.selectedVehicleLabel || 'Local Buy-In Vehicle',
          year: deal.buyInYear || 2016,
          regNumber: (deal.buyInRegNumber || deal.selectedRegNumber || 'T-PENDING').toUpperCase(),
          chassisNo: (deal.buyInChassisNo || 'CHASSIS-VERIFIED').toUpperCase(),
          engineNumber: deal.buyInEngineNumber?.toUpperCase(),
          color: deal.buyInColor || 'Unspecified',
          mileageKm: deal.buyInMileageKm || 0,
          officeId: deal.officeId,
          buyingPriceTzs: totalLandedCost,
          sellingPriceTzs: targetSellPrice,
          status: 'Available',
          keyHolderName: 'Front Desk Key Safe',
          keyUpdatedAt: stamp,
          sourceType: 'Local Purchase (TZ Individual)',
          localPurchaseVerification: deal.buyInVerification,
          isConsignment: isConsign || undefined,
          consignmentOwnerName: isConsign ? deal.clientName : undefined,
          consignmentOwnerPhone: isConsign ? deal.clientPhone : undefined,
          consignmentAgreedPayoutTzs: isConsign ? deal.agreedPriceTzs || 0 : undefined,
          consignmentPayoutStatus: isConsign ? 'Pending Sale' : undefined,
          assignedSalesId: deal.assignedSalesStaffId,
          notes: isConsign
            ? `CONSIGNMENT: Owner ${deal.clientName} (${deal.clientPhone}) agreed payout TZS ${(deal.agreedPriceTzs || 0).toLocaleString('en-US')}. Total Landed Cost: TZS ${totalLandedCost.toLocaleString('en-US')}. ${input.bossProfitNote?.trim() || ''}`.trim()
            : `Direct Buy-In from ${deal.clientName} (${deal.clientPhone}). Landed Cost: TZS ${totalLandedCost.toLocaleString('en-US')}. ${input.bossProfitNote?.trim() || ''}`.trim(),
          docs: {
            regCard: Boolean(deal.regCardFileName),
            insurance: false,
            traClearance: Boolean(deal.buyInVerification?.traOwnershipChecked),
            importPapers: false,
          },
        };

        const log = appendActivity(
          currentUser.id,
          deal.officeId,
          'Vehicle',
          `Boss approved Office Buy-In: ${newVehicle.makeModel} (${newVehicle.regNumber}) added to Yard`,
          `Landed Cost: TZS ${totalLandedCost.toLocaleString('en-US')} • Target Selling Price: TZS ${targetSellPrice.toLocaleString('en-US')} • Seller NIDA & vehicle documents saved`
        );

        setState((prev) => ({
          ...prev,
          vehicles: [newVehicle, ...prev.vehicles],
          dealFiles: (prev.dealFiles || []).map((d) =>
            d.id === input.dealId
              ? {
                  ...d,
                  stage: 'Completed',
                  buyInTargetSellingPriceTzs: targetSellPrice,
                  linkedPurchasedVehicleId: newVehId,
                  bossProfitNote: input.bossProfitNote?.trim() || d.bossProfitNote,
                  bossApprovedAt: stamp,
                  history: [
                    ...d.history,
                    {
                      stage: 'Completed',
                      actorName: currentUser.fullName,
                      actorRole: 'Director / Boss',
                      timestamp: stamp,
                      note: `Approved Office Buy-In! Vehicle ${newVehicle.makeModel} (${newVehicle.regNumber}) added to Yard Inventory at Landed Cost TZS ${totalLandedCost.toLocaleString('en-US')} (Target Sale: TZS ${targetSellPrice.toLocaleString('en-US')}). Full ownership file archived.`,
                    },
                  ],
                }
              : d
          ),
          activityLogs: [log, ...prev.activityLogs],
        }));

        notify({
          title: 'Buy-In Approved & Added to Yard!',
          message: `${newVehicle.makeModel} (${newVehicle.regNumber}) is now live in Vehicles & Keys with full ownership documents.`,
          tone: 'success',
        });
        return;
      }

      // If client bought an Overseas Import Order (30-45 Days) OR a custom locally sourced car not yet in stock,
      // automatically create a tracked Vehicle record so it appears in Vehicles & Keys / Import & Clearing!
      let autoImportVehicle: Vehicle | null = null;
      if (!deal.selectedVehicleId) {
        const importVehId = createId('veh');
        const isImport = Boolean(deal.isOverseasImport);
        const tempPlate = isImport
          ? `IMPORT-${Math.floor(100 + Math.random() * 899)}`
          : `SRC-${Math.floor(100 + Math.random() * 899)}`;
        const modelText = deal.selectedVehicleLabel || (isImport ? 'Client Overseas Import Order' : 'Client Sourced Vehicle');
        const yearMatch = modelText.match(/\((20\d{2}|19\d{2})\)/);
        const parsedYear = yearMatch ? Number(yearMatch[1]) : 2018;
        const cleanModel = modelText.replace(/\s*\((20\d{2}|19\d{2})\)\s*/, '').trim() || modelText;
        autoImportVehicle = {
          id: importVehId,
          makeModel: cleanModel,
          year: parsedYear,
          regNumber: tempPlate,
          chassisNo: 'CHASSIS-PENDING',
          color: isImport ? 'Client Order' : 'Sourced Order',
          mileageKm: 0,
          officeId: deal.officeId,
          buyingPriceTzs: Math.round((deal.agreedPriceTzs || 0) * 0.8),
          sellingPriceTzs: deal.agreedPriceTzs || 0,
          status: isImport
            ? 'Ordering in Progress'
            : deal.paymentType === 'Lipa Polepole'
            ? 'Lipa Polepole'
            : 'Sold',
          sourceType: isImport ? 'Imported (30-45 Days)' : 'Local Purchase (TZ Individual)',
          importOrigin: isImport ? deal.importOriginCountry || 'Japan' : undefined,
          etaDate: isImport ? addDaysIso(getLocalTodayIso(), 35) : undefined,
          importLeadTimeDays: isImport ? deal.importExpectedDays || '30-45 Days' : undefined,
          clearingStage: isImport ? 'Ordered' : undefined,
          keyHolderName: isImport ? 'Overseas Transit / Port' : 'Sourced / Handover Desk',
          keyUpdatedAt: stamp,
          assignedSalesId: deal.assignedSalesStaffId,
          notes: `${isImport ? 'Client Import Order' : 'Client Sourced Order'} for ${deal.clientName} (${deal.clientPhone})`,
          docs: {
            regCard: !isImport,
            insurance: false,
            traClearance: !isImport,
            importPapers: isImport,
          },
        };
      }

      const log = appendActivity(
        currentUser.id,
        deal.officeId,
        'Sale',
        `Boss approved deal & profit for ${deal.clientName} (${deal.selectedVehicleLabel || 'Vehicle'})`,
        typeof input.bossProfitTzs === 'number'
          ? `Boss Profit set to TZS ${input.bossProfitTzs.toLocaleString('en-US')}`
          : 'Approved using system estimated profit'
      );

      setState((prev) => ({
        ...prev,
        sales: deal.linkedSaleId
          ? prev.sales.map((s) =>
              s.id === deal.linkedSaleId
                ? {
                    ...s,
                    vehicleId: autoImportVehicle ? autoImportVehicle.id : s.vehicleId,
                    regNumber: autoImportVehicle ? autoImportVehicle.regNumber : s.regNumber,
                    approvalStatus: 'Approved',
                    bossProfitTzs:
                      typeof input.bossProfitTzs === 'number'
                        ? input.bossProfitTzs
                        : s.bossProfitTzs,
                    bossProfitNote: input.bossProfitNote?.trim() || s.bossProfitNote,
                    bossProfitUpdatedAt:
                      typeof input.bossProfitTzs === 'number' ? stamp : s.bossProfitUpdatedAt,
                  }
                : s
            )
          : prev.sales,
        vehicles: autoImportVehicle
          ? [autoImportVehicle, ...prev.vehicles]
          : deal.selectedVehicleId
          ? prev.vehicles.map((v) =>
              v.id === deal.selectedVehicleId && v.isConsignment
                ? { ...v, consignmentPayoutStatus: 'Awaiting Owner Payout' }
                : v
            )
          : prev.vehicles,
        dealFiles: (prev.dealFiles || []).map((d) =>
          d.id === input.dealId
            ? {
                ...d,
                selectedVehicleId: autoImportVehicle ? autoImportVehicle.id : d.selectedVehicleId,
                selectedRegNumber: autoImportVehicle ? autoImportVehicle.regNumber : d.selectedRegNumber,
                stage: 'Completed',
                bossProfitTzs:
                  typeof input.bossProfitTzs === 'number'
                    ? input.bossProfitTzs
                    : d.bossProfitTzs,
                bossProfitNote: input.bossProfitNote?.trim() || d.bossProfitNote,
                bossApprovedAt: stamp,
                history: [
                  ...d.history,
                  {
                    stage: 'Completed',
                    actorName: currentUser.fullName,
                    actorRole: 'Director / Boss',
                    timestamp: stamp,
                    note:
                      typeof input.bossProfitTzs === 'number'
                        ? `Approved by Boss. Final Boss Profit locked at TZS ${input.bossProfitTzs.toLocaleString('en-US')}.`
                        : 'Approved by Boss.',
                  },
                ],
              }
            : d
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title: 'Deal Approved by Boss',
        message: `${deal.clientName}'s deal completed and synced to Daily/Monthly/Yearly reports.`,
        tone: 'success',
      });
    },
    [appendActivity, currentUser, notify, state.dealFiles]
  );

  const bossReturnOrDeclineDeal = useCallback(
    (input: {
      dealId: string;
      action: 'return_to_sales' | 'return_to_accountant' | 'decline';
      reason: string;
    }) => {
      if (!currentUser) return;
      const deal = (state.dealFiles || []).find((d) => d.id === input.dealId);
      if (!deal) return;
      const isBuyIn = deal.dealDirection === 'Office Buy-In';
      const stamp = `${getLocalTodayIso()} ${getLocalTimeHm()}`;
      const cleanReason =
        input.reason.trim() ||
        (input.action === 'decline'
          ? 'Declined by Director'
          : 'Returned by Director for review');
      const nextStage: ClientDealFile['stage'] =
        input.action === 'decline'
          ? 'Deal Failed'
          : input.action === 'return_to_accountant' && !isBuyIn
          ? 'At Accountant'
          : 'Returned to Sales';
      const shouldCancelPendingSale =
        !isBuyIn && (input.action === 'decline' || input.action === 'return_to_sales');

      const log = appendActivity(
        currentUser.id,
        deal.officeId,
        isBuyIn ? 'Vehicle' : 'Sale',
        input.action === 'decline'
          ? `Boss DECLINED ${isBuyIn ? 'Buy-In' : 'deal'} for ${deal.clientName}`
          : `Boss returned ${deal.clientName} to ${nextStage}`,
        `Reason: ${cleanReason}`
      );

      setState((prev) => ({
        ...prev,
        sales:
          shouldCancelPendingSale && deal.linkedSaleId
            ? prev.sales.map((s) =>
                s.id === deal.linkedSaleId && s.approvalStatus !== 'Approved'
                  ? { ...s, approvalStatus: 'Declined' }
                  : s
              )
            : prev.sales,
        vehicles:
          shouldCancelPendingSale && deal.selectedVehicleId
            ? prev.vehicles.map((v) =>
                v.id === deal.selectedVehicleId
                  ? { ...v, status: 'Available', keyHolderName: 'Office Key Vault' }
                  : v
              )
            : prev.vehicles,
        dealFiles: (prev.dealFiles || []).map((d) =>
          d.id === input.dealId
            ? {
                ...d,
                stage: nextStage,
                dealOutcome: input.action === 'decline' ? 'Failed' : 'Pending',
                dealFailureReason: input.action === 'decline' ? cleanReason : d.dealFailureReason,
                salesPendingNote:
                  nextStage === 'Returned to Sales' ? `Boss returned: ${cleanReason}` : d.salesPendingNote,
                history: [
                  ...d.history,
                  {
                    stage: nextStage,
                    actorName: currentUser.fullName,
                    actorRole: 'Director / Boss',
                    timestamp: stamp,
                    note:
                      input.action === 'decline'
                        ? `Declined by Director: ${cleanReason}`
                        : `Returned by Director to ${nextStage}: ${cleanReason}`,
                  },
                ],
              }
            : d
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));

      notify({
        title:
          input.action === 'decline'
            ? isBuyIn
              ? 'Buy-In Declined'
              : 'Deal Declined'
            : `Returned to ${nextStage}`,
        message: `${deal.clientName}: ${cleanReason}`,
        tone: 'warning',
      });
    },
    [appendActivity, currentUser, notify, state.dealFiles]
  );

  const markDealFailed = useCallback(
    (input: { dealId: string; reason: string }) => {
      if (!currentUser) return;
      const deal = (state.dealFiles || []).find((d) => d.id === input.dealId);
      if (!deal) return;
      const isBoss = currentRole?.id === 'role-boss';
      if (!isBoss && deal.assignedSalesStaffId !== currentUser.id) {
        notify({
          title: 'Sales Ownership Protected',
          message: `Only ${deal.assignedDeskLabel} can update this client's file.`,
          tone: 'danger',
        });
        return;
      }
      const isBuyIn = deal.dealDirection === 'Office Buy-In';
      const cleanReason =
        input.reason.trim() ||
        (isBuyIn ? 'Price or terms not agreed for vehicle' : 'Client decided not to proceed');
      const stamp = `${getLocalTodayIso()} ${getLocalTimeHm()}`;
      const log = appendActivity(
        currentUser.id,
        deal.officeId,
        isBuyIn ? 'Vehicle' : 'Customer',
        isBuyIn
          ? `Buy-In DECLINED for ${deal.selectedVehicleLabel || deal.clientName}`
          : `Deal FAILED for ${deal.clientName} (${deal.selectedVehicleLabel || deal.visitPurpose})`,
        `Reason: ${cleanReason} • Handled by ${deal.assignedDeskLabel}`
      );
      setState((prev) => ({
        ...prev,
        dealFiles: (prev.dealFiles || []).map((d) =>
          d.id === input.dealId
            ? {
                ...d,
                stage: 'Deal Failed',
                dealOutcome: 'Failed',
                dealFailureReason: cleanReason,
                history: [
                  ...d.history,
                  {
                    stage: 'Deal Failed',
                    actorName: currentUser.fullName,
                    actorRole: currentUser.deskLabel || 'Sales Executive',
                    timestamp: stamp,
                    note: isBuyIn
                      ? `Vehicle intake DECLINED / not accepted. Reason: ${cleanReason}`
                      : `Deal marked FAILED / LOST. Reason: ${cleanReason}`,
                  },
                ],
              }
            : d
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: isBuyIn ? 'Vehicle Intake Declined' : 'Deal Marked as Failed',
        message: `${isBuyIn ? deal.selectedVehicleLabel || deal.clientName : `${deal.clientName}'s file`} moved to your Daily Report & Boss audit trail.`,
        tone: 'warning',
      });
    },
    [appendActivity, currentRole?.id, currentUser, notify, state.dealFiles]
  );

  const updateDealSalesPendingNote = useCallback(
    (input: { dealId: string; note: string }) => {
      if (!currentUser) return;
      const deal = (state.dealFiles || []).find((d) => d.id === input.dealId);
      if (!deal) return;
      const cleanNote = input.note.trim();
      if (!cleanNote) return;
      const isBuyIn = deal.dealDirection === 'Office Buy-In';
      const stamp = `${getLocalTodayIso()} ${getLocalTimeHm()}`;
      const log = appendActivity(
        currentUser.id,
        deal.officeId,
        isBuyIn ? 'Vehicle' : 'Customer',
        isBuyIn
          ? `Buy-In kept PENDING for ${deal.selectedVehicleLabel || deal.clientName}`
          : `Deal kept PENDING for ${deal.clientName}`,
        `${deal.assignedDeskLabel}: ${cleanNote}`
      );
      setState((prev) => ({
        ...prev,
        dealFiles: (prev.dealFiles || []).map((d) =>
          d.id === input.dealId
            ? {
                ...d,
                dealOutcome: 'Pending',
                salesPendingNote: cleanNote,
                history: [
                  ...d.history,
                  {
                    stage: d.stage,
                    actorName: currentUser.fullName,
                    actorRole: currentUser.deskLabel || 'Sales Executive',
                    timestamp: stamp,
                    note: isBuyIn
                      ? `Buy-In kept PENDING (price/terms awaiting agreement): ${cleanNote}`
                      : `Kept PENDING for follow-up: ${cleanNote}`,
                  },
                ],
              }
            : d
        ),
        activityLogs: [log, ...prev.activityLogs],
      }));
      notify({
        title: isBuyIn ? 'Buy-In Saved (Pending Agreement)' : 'Follow-Up Saved (Pending)',
        message: `${isBuyIn ? deal.selectedVehicleLabel || deal.clientName : deal.clientName} remains in your active pending queue.`,
        tone: 'info',
      });
    },
    [appendActivity, currentUser, notify, state.dealFiles]
  );

  const setSaleBossProfit = useCallback(
    (
      saleId: string,
      bossProfitTzs: number | undefined,
      note?: string,
      silent = false
    ) => {
      if (!currentUser) return;
      const sale = state.sales.find((s) => s.id === saleId);
      if (!sale) return;

      const normalizedProfit =
        typeof bossProfitTzs === 'number' && Number.isFinite(bossProfitTzs)
          ? Math.round(bossProfitTzs)
          : undefined;
      const nextNote =
        note !== undefined ? note.trim() || undefined : sale.bossProfitNote;

      if (
        sale.bossProfitTzs === normalizedProfit &&
        (sale.bossProfitNote || undefined) === nextNote
      ) {
        return;
      }

      const stamp = `${getLocalTodayIso()} ${getLocalTimeHm()}`;
      const log = !silent
        ? appendActivity(
            currentUser.id,
            sale.officeId,
            'Sale',
            `Boss updated net profit for ${sale.vehicleLabel} (${sale.regNumber})`,
            normalizedProfit !== undefined
              ? `Boss Profit set to TZS ${normalizedProfit.toLocaleString('en-US')}${nextNote ? ` • ${nextNote}` : ''}`
              : `Boss Profit reset to system estimate${nextNote ? ` • ${nextNote}` : ''}`
          )
        : null;

      setState((prev) => ({
        ...prev,
        sales: prev.sales.map((s) =>
          s.id === saleId
            ? {
                ...s,
                bossProfitTzs: normalizedProfit,
                bossProfitNote:
                  note !== undefined ? note.trim() || undefined : s.bossProfitNote,
                bossProfitUpdatedAt: stamp,
              }
            : s
        ),
        dealFiles: (prev.dealFiles || []).map((d) =>
          d.linkedSaleId === saleId
            ? {
                ...d,
                bossProfitTzs: normalizedProfit,
                bossProfitNote:
                  note !== undefined ? note.trim() || undefined : d.bossProfitNote,
              }
            : d
        ),
        activityLogs: log ? [log, ...prev.activityLogs] : prev.activityLogs,
      }));

      if (!silent) {
        notify({
          title: 'Boss Profit Updated',
          message:
            normalizedProfit !== undefined
              ? `${sale.regNumber} profit saved as TZS ${normalizedProfit.toLocaleString('en-US')}. All reports updated.`
              : `${sale.regNumber} reverted to system estimated profit.`,
          tone: 'success',
        });
      }
    },
    [appendActivity, currentUser, notify, state.sales]
  );

  const factoryResetWorkspace = useCallback(
    async (directorPassword: string) => {
      if (!currentUser || (!hasPermission('manage_office_settings') && currentRole?.id !== 'role-boss')) {
        return { ok: false, message: 'Only Director or IT Support can perform a factory reset.' };
      }
      if (serverInitialized || Boolean(getStoredServerToken())) {
        const verifyRes = await apiRequest<{ ok?: boolean }>('', '/api/auth/verify-password', {
          method: 'POST',
          body: { password: directorPassword },
          timeoutMs: 10_000,
        });
        if (!verifyRes.ok) {
          return {
            ok: false,
            message: verifyRes.error || 'Password confirmation failed. Workspace was not reset.',
          };
        }
      } else {
        const check = await verifyPassword(
          directorPassword,
          currentUser.passwordHash,
          currentUser.pin
        );
        if (!check.valid) {
          return { ok: false, message: 'Password confirmation failed. Workspace was not reset.' };
        }
      }

      const empty = createEmptyDataset();
      try {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(LEGACY_DEMO_STORAGE_KEY);
      } catch (err) {
        logWarn('FactoryReset', 'Unable to remove localStorage key during reset', err);
      }
      clearActiveSession();
      setStoredServerToken(null);
      await clearVaultDatabase();
      setStorageQuotaWarning(null);
      // Only return to First-Run Setup in pure local offline mode; in cloud server mode, keep serverInitialized=true
      if (!serverInitialized) {
        setServerInitialized(false);
      }
      setState({
        ...empty,
        currentUserId: null,
      });
      seedNotifications([]);
      notify({
        title: serverInitialized ? 'Local Device Cache Cleared' : 'Factory Reset Complete',
        message: serverInitialized
          ? 'Local browser cache cleared and signed out. Your PostgreSQL office database remains safely intact.'
          : 'Local workspace and document vault cleared. Complete First-Run Setup to begin.',
        tone: 'warning',
        recordInHistory: false,
      });
      return {
        ok: true,
        message: serverInitialized
          ? 'Local cache cleared (PostgreSQL server data preserved).'
          : 'Workspace reset complete.',
      };
    },
    [currentRole?.id, currentUser, hasPermission, notify, seedNotifications, serverInitialized]
  );

  return (
    <AppContext.Provider
      value={{
        roles: state.roles,
        offices: state.offices,
        staff: state.staff,
        attendance: state.attendance,
        activityLogs: state.activityLogs,
        vehicles: state.vehicles,
        sales: state.sales,
        expenses: state.expenses,
        itTickets: state.itTickets,
        appointments: state.appointments,
        officeTasks: state.officeTasks,
        leads: state.leads,
        visitors: state.visitors,
        itAssets: state.itAssets,
        recycleBin: state.recycleBin || [],
        afterSalesLogs: state.afterSalesLogs || [],
        reconciliations: state.reconciliations || [],
        garageJobs: state.garageJobs || [],
        dealFiles: state.dealFiles || [],
        currentUser,
        currentRole,
        isInitialized,
        serverConnected: serverInitialized || Boolean(getStoredServerToken()),
        turnstileSiteKey,
        cloudSyncStatus,
        cloudSyncError,
        pullLatestFromSameOrigin,
        storageQuotaWarning,
        dismissStorageWarning,
        hasPermission,
        initializeWorkspace,
        loginWithCredentials,
        startTwoFactorSetup,
        confirmTwoFactorEnable,
        disableTwoFactor,
        changeOwnPassword,
        requestPasswordReset,
        resetStaffPassword,
        logout,
        recordCheckIn,
        recordCheckOut,
        addStaffMember,
        updateStaffMember,
        revokeStaffMember,
        restoreStaffMember,
        addRoleDefinition,
        toggleRolePermission,
        addOfficeBranch,
        updateOfficeGeofence,
        addVehicle,
        updateVehicleStatus,
        assignVehicleKey,
        toggleVehicleDoc,
        createSale,
        updateSaleContract,
        reviewSaleApproval,
        recordInstallmentPayment,
        markConsignmentOwnerPaid,
        addExpense,
        updateExpenseStatus,
        addItTicket,
        updateItTicketStatus,
        addAppointment,
        updateAppointmentStatus,
        addOfficeTask,
        toggleOfficeTask,
        addLead,
        updateLeadStatus,
        addVisitorLog,
        logLipaReminder,
        addItAsset,
        updateItAssetCondition,
        setVehiclePhoto,
        updateVehicleSpecs,
        setStaffLeaveStatus,
        addStaffWarning,
        logCustomActivity,
        exportBackupJson,
        exportBackupJsonAsync,
        restoreBackupJson,
        restoreBackupJsonAsync,
        cleanUnusedVaultDocuments,
        softDeleteRecord,
        restoreFromRecycleBin,
        permanentlyDeleteFromRecycleBin,
        syncWithBackendServer,
        pullFromBackendServer,
        toggleVehiclePdi,
        toggleVehicleOnlinePost,
        updateLeadTestDrive,
        releaseSaleRegCard,
        addAfterSalesLog,
        closeDailyReconciliation,
        addGarageJob,
        updateGarageJobStatus,
        updateVehicleImportStage,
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
        setSaleBossProfit,
        factoryResetWorkspace,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('AppProvider is missing');
  }
  return ctx;
}
