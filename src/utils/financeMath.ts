/**
 * Pure financial calculation helpers for Lipa Polepole schedules, deal costing,
 * and Boss net profit verification (covered by automated unit tests).
 */

export function computeLipaPolepoleBalance(
  agreedPriceTzs: number,
  payments: Array<{ amountTzs: number }>
): {
  totalPaidTzs: number;
  remainingBalanceTzs: number;
  percentPaid: number;
  isFullyPaid: boolean;
} {
  const safePrice = Math.max(0, Math.round(Number(agreedPriceTzs) || 0));
  const totalPaidTzs = (Array.isArray(payments) ? payments : []).reduce(
    (sum, p) => sum + Math.max(0, Math.round(Number(p?.amountTzs) || 0)),
    0
  );
  const remainingBalanceTzs = Math.max(0, safePrice - totalPaidTzs);
  const percentPaid = safePrice > 0 ? Math.min(100, Math.round((totalPaidTzs / safePrice) * 100)) : 0;
  return {
    totalPaidTzs,
    remainingBalanceTzs,
    percentPaid,
    isFullyPaid: safePrice > 0 && remainingBalanceTzs === 0,
  };
}

export function computeTotalDealExpenses(costs: {
  repairCostTzs?: number;
  salesCommissionTzs?: number;
  brokerCommissionTzs?: number;
  inspectorFeeTzs?: number;
  otherExpensesTzs?: number;
}): number {
  return (
    Math.max(0, Math.round(Number(costs.repairCostTzs) || 0)) +
    Math.max(0, Math.round(Number(costs.salesCommissionTzs) || 0)) +
    Math.max(0, Math.round(Number(costs.brokerCommissionTzs) || 0)) +
    Math.max(0, Math.round(Number(costs.inspectorFeeTzs) || 0)) +
    Math.max(0, Math.round(Number(costs.otherExpensesTzs) || 0))
  );
}

export function computeBossNetProfit(input: {
  sellingPriceTzs: number;
  buyingPriceTzs: number;
  repairCostTzs?: number;
  salesCommissionTzs?: number;
  brokerCommissionTzs?: number;
  inspectorFeeTzs?: number;
  otherExpensesTzs?: number;
}): {
  grossMarginTzs: number;
  totalExpensesTzs: number;
  netProfitTzs: number;
  netMarginPct: number;
} {
  const sell = Math.max(0, Math.round(Number(input.sellingPriceTzs) || 0));
  const buy = Math.max(0, Math.round(Number(input.buyingPriceTzs) || 0));
  const grossMarginTzs = sell - buy;
  const totalExpensesTzs = computeTotalDealExpenses(input);
  const netProfitTzs = grossMarginTzs - totalExpensesTzs;
  const netMarginPct = sell > 0 ? Math.round((netProfitTzs / sell) * 1000) / 10 : 0;
  return {
    grossMarginTzs,
    totalExpensesTzs,
    netProfitTzs,
    netMarginPct,
  };
}
