export type PermissionKey =
  | 'view_dashboard'
  | 'view_cost_profit'
  | 'approve_sales'
  | 'manage_sales'
  | 'manage_lipa_polepole'
  | 'manage_vehicles'
  | 'manage_keys'
  | 'manage_documents'
  | 'manage_expenses'
  | 'view_all_staff_reports'
  | 'manage_staff_access'
  | 'manage_office_settings'
  | 'manage_it_assets';

export type StaffStatus = 'Active' | 'Revoked';

export type VehicleStatus =
  | 'Available'
  | 'Test Drive'
  | 'Reserved'
  | 'In Garage'
  | 'Ordering in Progress'
  | 'In Transit'
  | 'Arrived'
  | 'Under Inspection'
  | 'Ready for Delivery'
  | 'Delivered'
  | 'Lipa Polepole'
  | 'Sold';

export type ActivityCategory =
  | 'Attendance'
  | 'Sale'
  | 'Lipa Polepole'
  | 'Vehicle'
  | 'Document'
  | 'Expense'
  | 'Access'
  | 'IT'
  | 'Customer';

export interface RoleDefinition {
  id: string;
  name: string;
  department: string;
  description: string;
  isCore?: boolean;
  permissions: PermissionKey[];
}

export interface OfficeBranch {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  dailyCheckInCode: string;
  allowAuthorizedPcTerminal: boolean;
}

export interface StaffWarning {
  id: string;
  date: string;
  issuedByStaffId: string;
  reason: string;
  severity: 'Verbal' | 'Written' | 'Final';
}

export type StaffLeaveStatus = 'On Leave' | 'Sick' | 'Off-Duty';

export interface StaffMember {
  id: string;
  fullName: string;
  username?: string;
  deskLabel?: string;
  roleId: string;
  officeId: string;
  phone: string;
  email: string;
  passwordHash?: string;
  passwordUpdatedAt?: number;
  /** @deprecated Legacy field migrated automatically to PBKDF2 passwordHash on first login */
  pin?: string;
  hasPassword?: boolean;
  totpEnabled?: boolean;
  isPrimaryDirector?: boolean;
  mustChangePassword?: boolean;
  /** Read-only team sales & all-user reporting access (e.g. Sales Lead Isihaka Mwinyimadi) */
  canViewTeamReports?: boolean;
  status: StaffStatus;
  joinedDate: string;
  revokedDate?: string;
  revokedReason?: string;
  passwordResetRequestedAt?: string;
  leaveStatus?: StaffLeaveStatus;
  leaveUntilDate?: string;
  warnings?: StaffWarning[];
}

export interface AttendanceRecord {
  id: string;
  staffId: string;
  officeId: string;
  date: string;
  checkInTime: string;
  checkOutTime?: string;
  distanceMeters: number;
  verificationMethod: 'GPS + Office Code' | 'GPS Geofence' | 'GPS 50m Geofence' | 'Authorized Office PC';
  status: 'Present' | 'Late';
}

export interface ActivityLog {
  id: string;
  staffId: string;
  officeId: string;
  date: string;
  time: string;
  category: ActivityCategory;
  action: string;
  details: string;
}

export interface VehicleDocs {
  regCard: boolean;
  insurance: boolean;
  traClearance: boolean;
  importPapers: boolean;
}

export interface VehiclePdiChecklist {
  engineOk: boolean;
  tiresOk: boolean;
  acOk: boolean;
  lightsOk: boolean;
  batteryOk: boolean;
  spareAndJackOk: boolean;
  inspectedBy?: string;
  inspectedDate?: string;
}

export interface VehicleOnlinePosts {
  instagram: boolean;
  tiktok: boolean;
  website: boolean;
}

export type ImportClearingStage =
  | 'Ordered'
  | 'Shipped (At Sea)'
  | 'Dar Port (TPA)'
  | 'TRA & TBS Clearing'
  | 'At Yard';

export interface LocalPurchaseVerification {
  sellerFullName: string;
  sellerPhone: string;
  sellerNida: string;
  sellerTin?: string;
  sellerAddress: string;
  witness1Name: string;
  witness1Phone: string;
  witness1Nida?: string;
  witness2Name?: string;
  witness2Phone?: string;
  originalRegCardVerified: boolean;
  traOwnershipChecked: boolean;
  policeInterpolClearance: boolean;
  chassisEnginePhysicalMatch: boolean;
  bankLoanLienFreeChecked: boolean;
  localGovtLetterVerified: boolean;
  signedAgreementVerified: boolean;
  policeClearanceRef?: string;
  sellerIdFileName?: string;
  sellerIdFileDataUrl?: string;
  regCardFileName?: string;
  regCardFileDataUrl?: string;
  agreementFileName?: string;
  agreementFileDataUrl?: string;
  policeFileName?: string;
  policeFileDataUrl?: string;
  verifiedByStaffName?: string;
  verifiedDate?: string;
}

export interface Vehicle {
  id: string;
  makeModel: string;
  year: number;
  regNumber: string;
  chassisNo: string;
  engineNumber?: string;
  color: string;
  mileageKm: number;
  fuelType?: 'Petrol' | 'Diesel' | 'Hybrid' | 'Electric';
  transmission?: 'Automatic' | 'Manual';
  officeId: string;
  buyingPriceTzs: number;
  sellingPriceTzs: number;
  status: VehicleStatus;
  keyHolderName: string;
  keyHolderStaffId?: string;
  keyUpdatedAt: string;
  docs: VehicleDocs;
  pdiChecklist?: VehiclePdiChecklist;
  postedOnline?: VehicleOnlinePosts;
  sourceType?: 'Showroom Stock' | 'Imported (30-45 Days)' | 'Local Purchase (TZ Individual)';
  importOrigin?: string;
  vesselOrBlNo?: string;
  etaDate?: string;
  importLeadTimeDays?: string;
  clearingStage?: ImportClearingStage;
  localPurchaseVerification?: LocalPurchaseVerification;
  isConsignment?: boolean;
  consignmentOwnerName?: string;
  consignmentOwnerPhone?: string;
  consignmentAgreedPayoutTzs?: number;
  consignmentPayoutStatus?: 'Pending Sale' | 'Awaiting Owner Payout' | 'Paid to Owner';
  consignmentPaidDate?: string;
  assignedSalesId?: string;
  notes?: string;
  photoDataUrl?: string;
}

export interface InstallmentPayment {
  id: string;
  date: string;
  time: string;
  amountTzs: number;
  recordedByStaffId: string;
  method: 'Cash' | 'Bank Transfer' | 'Mobile Money';
  reference: string;
  receiptFileName?: string;
  receiptFileDataUrl?: string;
}

export interface SaleContractDetails {
  contractSigned: boolean;
  buyerIdVerified: boolean;
  traTransferFiled: boolean;
  handoverChecklistSigned: boolean;
  contractFileName?: string;
  contractNotes?: string;
  signedDate?: string;
}

export type LipaPaymentFrequency = 'Daily' | 'Weekly' | 'Monthly' | 'Flexible';

export interface SaleRecord {
  id: string;
  vehicleId: string;
  vehicleLabel: string;
  regNumber: string;
  salesStaffId: string;
  originalSalesStaffId?: string;
  officeId: string;
  customerName: string;
  customerPhone: string;
  customerNida: string;
  paymentType: 'Cash' | 'Lipa Polepole';
  paymentFrequency?: LipaPaymentFrequency;
  totalPriceTzs: number;
  depositTzs: number;
  monthlyInstallmentTzs: number;
  dailyInstallmentTzs?: number;
  totalMonths: number;
  nextDueDate?: string;
  guarantorName?: string;
  guarantorPhone?: string;
  cardHeldStatus: 'Released' | 'Held Until Final Payment';
  approvalStatus: 'Pending Approval' | 'Approved' | 'Declined';
  createdAtDate: string;
  createdAtTime: string;
  payments: InstallmentPayment[];
  contract?: SaleContractDetails;
  lastReminderDate?: string;
  lastReminderByStaffId?: string;
  brokerName?: string;
  brokerPhone?: string;
  brokerCommissionPct?: number;
  brokerCommissionTzs?: number;
  repairServicesCostTzs?: number;
  salesCommissionTzs?: number;
  inspectorStaffId?: string;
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
  bossProfitTzs?: number;
  bossProfitNote?: string;
  bossProfitUpdatedAt?: string;
  dealFileId?: string;
}

export type ExpenseCategory =
  | 'Car Wash'
  | 'Fuel'
  | 'Minor Repair'
  | 'Marketing'
  | 'Office Petty Cash'
  | 'Office Rent'
  | 'Electricity'
  | 'Internet'
  | 'Staff Salaries'
  | 'Transport'
  | 'Vehicle Inspection'
  | 'Government Charges';

export type ExpenseApprovalStatus = 'Pending' | 'Approved' | 'Rejected' | 'Paid';

export interface ExpenseRecord {
  id: string;
  date: string;
  time: string;
  officeId: string;
  recordedByStaffId: string;
  category: ExpenseCategory;
  description: string;
  amountTzs: number;
  status?: ExpenseApprovalStatus;
  approvedByStaffId?: string;
}

export interface ItTicket {
  id: string;
  date: string;
  createdByStaffId: string;
  officeId: string;
  deviceOrTopic: string;
  status: 'Open' | 'In Progress' | 'Resolved';
  note: string;
}

export interface AppointmentRecord {
  id: string;
  date: string;
  time: string;
  officeId: string;
  clientName: string;
  clientPhone: string;
  purpose: string;
  vehicleReg?: string;
  assignedStaffId?: string;
  createdByStaffId: string;
  status: 'Scheduled' | 'Completed' | 'Cancelled';
}

export interface OfficeTask {
  id: string;
  date: string;
  officeId: string;
  category:
    | 'Banking & Deposits'
    | 'TRA & Licensing'
    | 'Vehicle Errand'
    | 'Front Desk & Filing'
    | 'Office Maintenance';
  title: string;
  assignedToStaffId?: string;
  createdByStaffId: string;
  status: 'Pending' | 'Done';
}

export type LeadStatus = 'New' | 'Test Drive' | 'Negotiating' | 'Won' | 'Lost';

export interface LeadRecord {
  id: string;
  salesStaffId: string;
  officeId: string;
  clientName: string;
  clientPhone: string;
  interestedVehicle: string;
  budgetTzs: number;
  followUpDate: string;
  status: LeadStatus;
  testDriveOutcome?:
    | 'Loved It — Ready to Buy'
    | 'Needs Price Negotiation'
    | 'Considering Lipa Polepole'
    | 'Not Interested';
  notes: string;
  createdAtDate: string;
}

export interface VisitorLog {
  id: string;
  date: string;
  timeIn: string;
  officeId: string;
  visitorName: string;
  phone: string;
  category: 'Walk-in Buyer' | 'Broker / Dalali' | 'Vendor / Service';
  purpose: string;
  meetingWithStaffId?: string;
  recordedByStaffId: string;
}

export interface ItAsset {
  id: string;
  name: string;
  category: 'PC / Laptop' | 'Printer' | 'Network / Router' | 'CCTV / Security';
  serialOrTag: string;
  officeId: string;
  condition: 'Working' | 'Needs Service' | 'Down';
  lastCheckedDate: string;
}

export type RecycleBinRecordType =
  | 'Vehicle'
  | 'Expense'
  | 'Lead'
  | 'Appointment'
  | 'Task';

export interface RecycleBinItem {
  id: string;
  recordType: RecycleBinRecordType;
  recordId: string;
  label: string;
  details: string;
  deletedByStaffId: string;
  deletedByName: string;
  deletedAt: string;
  reason: string;
  payload: Vehicle | ExpenseRecord | LeadRecord | AppointmentRecord | OfficeTask;
}

export interface AfterSalesRecord {
  id: string;
  saleId: string;
  customerName: string;
  regNumber: string;
  date: string;
  recordedByStaffId: string;
  feedback: string;
  status: 'Satisfied' | 'Needs Follow-Up' | 'Resolved';
}

export interface DailyReconciliation {
  id: string;
  date: string;
  cashTzs: number;
  bankTzs: number;
  mobileTzs: number;
  totalTzs: number;
  closedByStaffId: string;
  notes: string;
}

export type GarageJobStatus =
  | 'Pending Approval'
  | 'In Garage'
  | 'Quality Check'
  | 'Completed';

export interface GarageJob {
  id: string;
  vehicleId: string;
  vehicleLabel: string;
  regNumber: string;
  officeId: string;
  garageName: string;
  issueDescription: string;
  estimatedCostTzs: number;
  status: GarageJobStatus;
  date: string;
  requestedByStaffId: string;
  linkedExpenseId?: string;
  previousVehicleStatus?: VehicleStatus;
}

export type DealPipelineStage =
  | 'At Sales Desk'
  | 'At Vehicle Inspector'
  | 'Returned to Sales'
  | 'At Accountant'
  | 'At Boss Review'
  | 'Completed'
  | 'Deal Failed';

export interface DealFixItem {
  id: string;
  description: string;
  estimatedCostTzs: number;
}

export interface DealStageHistoryItem {
  stage: DealPipelineStage;
  actorName: string;
  actorRole: string;
  timestamp: string;
  note: string;
}

export interface ClientDealFile {
  id: string;
  createdAtDate: string;
  createdAtTime: string;
  officeId: string;
  dealDirection?: 'Client Buying' | 'Office Buy-In';
  // Stage 1: Customer Care / Secretary Reception
  clientName: string;
  clientPhone: string;
  visitPurpose:
    | 'Buy Yard Vehicle'
    | 'Overseas Import Order (30-45 Days)'
    | 'Lipa Polepole Inquiry'
    | 'Sell Car to Office (Local Buy-In)';
  receptionNotes: string;
  receivedByStaffId: string;
  assignedSalesStaffId: string;
  assignedDeskLabel: string;
  brokerName?: string;
  brokerPhone?: string;
  brokerCommissionPct?: number;
  // Office Buy-In or Consignment (Owner bringing car for Bingwa to buy OR sell & return money)
  buyInArrangement?: 'Direct Buy-In' | 'Consignment (Sell & Pay Owner)';
  buyInMakeModel?: string;
  buyInYear?: number;
  buyInRegNumber?: string;
  buyInChassisNo?: string;
  buyInEngineNumber?: string;
  buyInColor?: string;
  buyInMileageKm?: number;
  buyInChassisTamperFree?: boolean;
  buyInSellerBankDetails?: string;
  buyInVerification?: LocalPurchaseVerification;
  buyInPoliceFileName?: string;
  buyInPoliceFileDataUrl?: string;
  buyInTargetSellingPriceTzs?: number;
  linkedPurchasedVehicleId?: string;
  // Stage 2 & 3: Vehicle Inspector (Mkagua Magari)
  inspectorStaffId?: string;
  assignedInspectorLabel?: string;
  selectedVehicleId?: string;
  selectedVehicleLabel?: string;
  selectedRegNumber?: string;
  isOverseasImport?: boolean;
  importOriginCountry?: string;
  importExpectedDays?: string;
  requestedFixes: DealFixItem[];
  inspectorNotes?: string;
  // Stage 4: Sales Deal Won + Payment Proof & KYC Docs
  agreedPriceTzs?: number;
  paymentType?: 'Cash' | 'Lipa Polepole';
  paymentFrequency?: LipaPaymentFrequency;
  depositPaidTzs?: number;
  repaymentMonths?: number;
  paymentMethod?: 'Cash' | 'Bank Transfer' | 'Mobile Money';
  paymentReference?: string;
  receiptFileName?: string;
  receiptFileDataUrl?: string;
  receiptAmountVerified?: boolean;
  customerNida?: string;
  nidaFileName?: string;
  nidaFileDataUrl?: string;
  contractFileName?: string;
  contractFileDataUrl?: string;
  regCardFileName?: string;
  regCardFileDataUrl?: string;
  guarantorName?: string;
  guarantorPhone?: string;
  linkedSaleId?: string;
  // Stage 5: Accountant (Muhasibu) Financial Costing
  accountantStaffId?: string;
  repairCostTzs?: number;
  salesCommissionTzs?: number;
  brokerCommissionTzs?: number;
  inspectorFeeTzs?: number;
  otherExpensesTzs?: number;
  accountantExtraExpenses?: DealFixItem[];
  accountantNotes?: string;
  accountantVerifiedAt?: string;
  // Stage 6: Boss Review & Final Profit
  bossProfitTzs?: number;
  bossProfitNote?: string;
  bossApprovedAt?: string;
  dealOutcome?: 'Pending' | 'Won' | 'Failed';
  dealFailureReason?: string;
  salesPendingNote?: string;
  stage: DealPipelineStage;
  history: DealStageHistoryItem[];
}

export type NotificationTone = 'success' | 'info' | 'warning' | 'danger';

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  tone: NotificationTone;
  timestamp: string;
  read: boolean;
}

export interface ToastItem {
  id: string;
  title: string;
  message: string;
  tone: NotificationTone;
}

export type ActivePage =
  | 'dashboard'
  | 'attendance'
  | 'staff'
  | 'reports'
  | 'team_sales_reports'
  | 'copetra'
  | 'deal_pipeline'
  | 'buy_in'
  | 'boss_profit'
  | 'vehicles'
  | 'yard_ops'
  | 'sales'
  | 'invoice'
  | 'client_care'
  | 'finance'
  | 'expenses'
  | 'operations'
  | 'it'
  | 'it_accounts'
  | 'it_roles'
  | 'document_vault'
  | 'settings';
