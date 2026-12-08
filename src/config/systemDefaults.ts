import type {
  ActivityLog,
  AfterSalesRecord,
  AppNotification,
  AppointmentRecord,
  AttendanceRecord,
  ClientDealFile,
  DailyReconciliation,
  ExpenseRecord,
  GarageJob,
  ItAsset,
  ItTicket,
  LeadRecord,
  OfficeBranch,
  OfficeTask,
  PermissionKey,
  RecycleBinItem,
  RoleDefinition,
  SaleRecord,
  StaffMember,
  Vehicle,
  VisitorLog,
} from '../types/app';

export const PERMISSION_LABELS: Record<
  PermissionKey,
  { label: string; description: string }
> = {
  view_dashboard: {
    label: 'Workspace Overview',
    description: 'Access role-filtered summary metrics and daily tasks',
  },
  view_cost_profit: {
    label: 'Secret Cost & Net Profit',
    description: 'View vehicle buying cost, margins, and company net profit',
  },
  approve_sales: {
    label: 'Approve Vehicle Releases',
    description: 'Approve or decline Cash and Lipa Polepole vehicle sales',
  },
  manage_sales: {
    label: 'Create Sales & Leads',
    description: 'Submit new Cash or Lipa Polepole customer deals',
  },
  manage_lipa_polepole: {
    label: 'Collect Lipa Polepole Payments',
    description: 'Record installment payments and manage payment schedules',
  },
  manage_vehicles: {
    label: 'Manage Vehicle Inventory',
    description: 'Add vehicles, update status, and edit specs',
  },
  manage_keys: {
    label: 'Track Vehicle Keys',
    description: 'Check vehicle keys out and return them to the office vault',
  },
  manage_documents: {
    label: 'Document Vault Access',
    description: 'Verify and update registration cards, insurance, and TRA papers',
  },
  manage_expenses: {
    label: 'Office & Yard Expenses',
    description: 'Record car wash, fuel, minor repair, and petty cash expenses',
  },
  view_all_staff_reports: {
    label: 'Monitor All Staff (Daily & 365-Day)',
    description: 'Inspect any employee activity for any date across the entire year',
  },
  manage_staff_access: {
    label: 'Hire & Revoke Staff Access',
    description: 'Add staff, edit roles, and immediately deactivate fired staff',
  },
  manage_office_settings: {
    label: 'Office GPS & Role Settings',
    description: 'Pin 50m office coordinates, add offices, and customize roles',
  },
  manage_it_assets: {
    label: 'IT Support & System Tickets',
    description: 'Resolve technical tickets and maintain office hardware',
  },
};

export function createCoreRoles(): RoleDefinition[] {
  return [
    {
      id: 'role-boss',
      name: 'Director / Boss',
      department: 'Executive Management',
      description:
        'Full executive control over profits, deal approvals, staff monitoring, and access revocation.',
      isCore: true,
      permissions: [
        'view_dashboard',
        'view_cost_profit',
        'approve_sales',
        'manage_sales',
        'manage_lipa_polepole',
        'manage_vehicles',
        'manage_keys',
        'manage_documents',
        'manage_expenses',
        'view_all_staff_reports',
        'manage_staff_access',
      ],
    },
    {
      id: 'role-sales',
      name: 'Sales Agent',
      department: 'Sales',
      description:
        'Handles vehicle sales, test drives, Lipa Polepole deals, and client follow-ups without cost visibility.',
      isCore: true,
      permissions: ['view_dashboard', 'manage_sales', 'manage_keys'],
    },
    {
      id: 'role-secretary',
      name: 'Customer Care / Secretary',
      department: 'Administration',
      description:
        'Front desk & client officer: registers arriving clients, manages document vault, Lipa Polepole receipts, office tasks, and petty cash.',
      isCore: true,
      permissions: [
        'view_dashboard',
        'manage_vehicles',
        'manage_lipa_polepole',
        'manage_keys',
        'manage_documents',
        'manage_expenses',
      ],
    },
    {
      id: 'role-it',
      name: 'IT Support',
      department: 'IT Department',
      description:
        'Provisions user accounts & password resets, pins office GPS coordinates, manages system settings, hardware assets, and resolves technical tickets.',
      isCore: true,
      permissions: [
        'view_dashboard',
        'manage_vehicles',
        'manage_it_assets',
        'manage_office_settings',
      ],
    },
    {
      id: 'role-accountant',
      name: 'Accountant / Finance Officer',
      department: 'Finance & Accounts',
      description:
        'Records income, expenses, deal costing, Lipa Polepole collections, and prepares financial & monthly profit reports.',
      isCore: true,
      permissions: [
        'view_dashboard',
        'view_cost_profit',
        'manage_lipa_polepole',
        'manage_expenses',
        'view_all_staff_reports',
      ],
    },
    {
      id: 'role-operations',
      name: 'Vehicle Inspector / Operations',
      department: 'Vehicle Inspection & Yard',
      description:
        'Inspects yard & incoming cars with buyers, logs client-requested fixes, tracks 30–45 day imports, PDI, keys, yard expenses, and garage jobs.',
      isCore: true,
      permissions: [
        'view_dashboard',
        'manage_vehicles',
        'manage_keys',
        'manage_documents',
        'manage_expenses',
      ],
    },
  ];
}

export interface EmptyDataset {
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
  notifications: AppNotification[];
}

export function createEmptyDataset(): EmptyDataset {
  return {
    roles: createCoreRoles(),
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
    notifications: [],
  };
}
