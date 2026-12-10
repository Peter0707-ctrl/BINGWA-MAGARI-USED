import type { ActivePage, PermissionKey, RoleDefinition, StaffMember } from '../types/app';

/**
 * Identifies authorized read-only Team Sales & Full User Reports viewers
 * (specifically Sales Lead Isihaka Mwinyimadi, or any staff granted canViewTeamReports).
 */
export function hasTeamReportLeadAccess(user: StaffMember | null | undefined): boolean {
  if (!user || user.status === 'Revoked') return false;
  if (user.canViewTeamReports === true) return true;
  if (user.canViewTeamReports === false) return false;
  const normEmail = String(user.email || '').trim().toLowerCase();
  const normUsername = String(user.username || '').trim().toLowerCase();
  const normName = String(user.fullName || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return (
    normEmail === 'isihakaomarym@gmail.com' ||
    normUsername === 'isihakaomarym@gmail.com' ||
    normName === 'isihaka mwinyimadi'
  );
}

/**
 * Single source of truth for page-level access control shared across
 * App.tsx, AppLayout.tsx, and DashboardPage.tsx.
 */
export function canAccessPage(
  page: ActivePage,
  currentRole: RoleDefinition | null,
  hasPermission: (perm: PermissionKey) => boolean,
  currentUser?: StaffMember | null
): boolean {
  const isBoss = currentRole?.id === 'role-boss';
  const isAccountant = currentRole?.id === 'role-accountant';
  const isSales = currentRole?.id === 'role-sales';
  const isSecretary = currentRole?.id === 'role-secretary';
  const isInspector = currentRole?.id === 'role-operations';
  const isCustomRole = Boolean(currentRole && !currentRole.isCore);

  switch (page) {
    case 'dashboard':
    case 'attendance':
    case 'reports':
    case 'vehicles':
    case 'invoice':
      return true;
    case 'team_sales_reports':
      return hasTeamReportLeadAccess(currentUser);
    case 'deal_pipeline':
      return (
        isBoss ||
        isSales ||
        isSecretary ||
        isInspector ||
        isAccountant ||
        (isCustomRole &&
          (hasPermission('manage_sales') ||
            hasPermission('manage_vehicles') ||
            hasPermission('manage_documents') ||
            hasPermission('view_cost_profit')))
      );
    case 'buy_in':
      // Buy-In & Consign routes directly from Sales Desk to Boss (Accountant does not handle Buy-In)
      if (isAccountant) return false;
      return (
        isBoss ||
        isSales ||
        isSecretary ||
        isInspector ||
        (isCustomRole &&
          (hasPermission('manage_sales') ||
            hasPermission('manage_vehicles') ||
            hasPermission('manage_documents')))
      );
    case 'boss_profit':
    case 'copetra':
      return isBoss;
    case 'yard_ops':
      return isBoss || isInspector || (isCustomRole && hasPermission('manage_vehicles'));
    case 'staff':
      return hasPermission('manage_staff_access');
    case 'sales':
      return hasPermission('manage_sales') || hasPermission('manage_lipa_polepole');
    case 'finance':
      return hasPermission('view_cost_profit') || hasPermission('manage_lipa_polepole');
    case 'expenses':
      return hasPermission('manage_expenses') || hasPermission('view_cost_profit');
    case 'operations':
      return (
        hasPermission('manage_sales') ||
        hasPermission('manage_documents') ||
        hasPermission('view_all_staff_reports')
      );
    case 'it':
    case 'it_accounts':
    case 'it_roles':
      return hasPermission('manage_it_assets');
    case 'document_vault':
      return isBoss || currentRole?.id === 'role-it' || hasPermission('manage_it_assets');
    case 'settings':
      return hasPermission('manage_office_settings');
    case 'client_care':
    default:
      return false;
  }
}
