import type { ExpenseRecord, SaleRecord, Vehicle } from '../types/app';
import { getSaleEffectiveProfit } from './formatters';

export function isApprovedSale(sale: SaleRecord): boolean {
  return sale.approvalStatus === 'Approved';
}

export function isNonDeclinedSale(sale: SaleRecord): boolean {
  return sale.approvalStatus !== 'Declined';
}

export function isApprovedExpense(exp: ExpenseRecord): boolean {
  return exp.status !== 'Rejected' && exp.status !== 'Pending';
}

export function getSalePaidTotal(sale: SaleRecord): number {
  return (sale.payments || []).reduce((sum, p) => sum + p.amountTzs, 0);
}

export function getSaleRemainingBalance(sale: SaleRecord): number {
  return Math.max(0, sale.totalPriceTzs - getSalePaidTotal(sale));
}

export function isOverdueLipaSale(sale: SaleRecord, todayIso: string): boolean {
  if (sale.paymentType !== 'Lipa Polepole') return false;
  if (sale.approvalStatus !== 'Approved') return false;
  return getSaleRemainingBalance(sale) > 0 && Boolean(sale.nextDueDate && sale.nextDueDate < todayIso);
}

export interface CompanyFinancialSnapshot {
  approvedSales: SaleRecord[];
  pendingApprovalSales: SaleRecord[];
  approvedRevenueTzs: number;
  approvedVehicleProfitTzs: number;
  approvedExpensesTzs: number;
  pendingExpensesTzs: number;
  netProfitTzs: number;
  activeLipaSales: SaleRecord[];
  lipaReceivableTzs: number;
}

export function computeCompanyFinancialSnapshot(
  sales: SaleRecord[],
  expenses: ExpenseRecord[],
  vehicles: Vehicle[]
): CompanyFinancialSnapshot {
  const approvedSales = sales.filter(isApprovedSale);
  const pendingApprovalSales = sales.filter((s) => s.approvalStatus === 'Pending Approval');
  const approvedRevenueTzs = approvedSales.reduce((sum, s) => sum + s.totalPriceTzs, 0);
  const approvedVehicleProfitTzs = approvedSales.reduce(
    (sum, s) => sum + getSaleEffectiveProfit(s, vehicles),
    0
  );
  const approvedExpensesTzs = expenses
    .filter(isApprovedExpense)
    .reduce((sum, e) => sum + e.amountTzs, 0);
  const pendingExpensesTzs = expenses
    .filter((e) => e.status === 'Pending')
    .reduce((sum, e) => sum + e.amountTzs, 0);
  const netProfitTzs = approvedVehicleProfitTzs - approvedExpensesTzs;
  const activeLipaSales = approvedSales.filter((s) => s.paymentType === 'Lipa Polepole');
  const lipaReceivableTzs = activeLipaSales.reduce(
    (sum, s) => sum + getSaleRemainingBalance(s),
    0
  );

  return {
    approvedSales,
    pendingApprovalSales,
    approvedRevenueTzs,
    approvedVehicleProfitTzs,
    approvedExpensesTzs,
    pendingExpensesTzs,
    netProfitTzs,
    activeLipaSales,
    lipaReceivableTzs,
  };
}
