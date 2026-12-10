import type { SaleRecord, Vehicle } from '../types/app';

export function formatTzs(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `TZS ${safe.toLocaleString('en-US')}`;
}

export function getSaleDealExpensesTotal(sale: SaleRecord): number {
  return (
    (sale.repairServicesCostTzs || 0) +
    (sale.salesCommissionTzs || 0) +
    (sale.brokerCommissionTzs || 0) +
    (sale.inspectorFeeTzs || 0) +
    (sale.otherDealExpensesTzs || 0)
  );
}

export function getSaleEstimatedProfit(sale: SaleRecord, vehicles: Vehicle[]): number {
  const veh = vehicles.find((v) => v.id === sale.vehicleId);
  const buyingPrice = veh?.buyingPriceTzs || 0;
  return sale.totalPriceTzs - buyingPrice - getSaleDealExpensesTotal(sale);
}

export function getSaleEffectiveProfit(sale: SaleRecord, vehicles: Vehicle[]): number {
  if (typeof sale.bossProfitTzs === 'number' && Number.isFinite(sale.bossProfitTzs)) {
    return sale.bossProfitTzs;
  }
  return getSaleEstimatedProfit(sale, vehicles);
}

export function formatPaymentPlanLabel(plan?: string): string {
  if (!plan) return 'Full Payment';
  return plan === 'Cash' ? 'Full Payment' : plan;
}

export function formatDurationYearsMonths(totalMonths: number): string {
  if (!totalMonths || totalMonths <= 0) return 'Full Payment';
  const years = Math.floor(totalMonths / 12);
  const rem = totalMonths % 12;
  if (years === 0) return `${rem} ${rem === 1 ? 'Month' : 'Months'}`;
  if (rem === 0) return `${years} ${years === 1 ? 'Year' : 'Years'} (${totalMonths}m)`;
  return `${years} ${years === 1 ? 'Yr' : 'Yrs'} ${rem}m (${totalMonths}m)`;
}

const TANZANIA_TZ = 'Africa/Dar_es_Salaam';

function getTanzaniaDateParts(date: Date = new Date()): {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
} {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: TANZANIA_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
    const hourRaw = get('hour');
    return {
      year: get('year'),
      month: get('month'),
      day: get('day'),
      hour: hourRaw === '24' ? '00' : hourRaw,
      minute: get('minute'),
    };
  } catch {
    // Fallback to strict UTC+3 (East Africa Time / Tanzania)
    const eat = new Date(date.getTime() + 3 * 3600 * 1000);
    return {
      year: String(eat.getUTCFullYear()),
      month: String(eat.getUTCMonth() + 1).padStart(2, '0'),
      day: String(eat.getUTCDate()).padStart(2, '0'),
      hour: String(eat.getUTCHours()).padStart(2, '0'),
      minute: String(eat.getUTCMinutes()).padStart(2, '0'),
    };
  }
}

export function getLocalTodayIso(): string {
  const { year, month, day } = getTanzaniaDateParts();
  return `${year}-${month}-${day}`;
}

export function getLocalTimeHm(): string {
  const { hour, minute } = getTanzaniaDateParts();
  return `${hour}:${minute}`;
}

/**
 * Returns true if the given YYYY-MM-DD calendar date falls on Saturday (6) or Sunday (0).
 */
export function isWeekendDateIso(isoDate: string): boolean {
  const parts = String(isoDate || '').split('-').map(Number);
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return false;
  const dayOfWeek = new Date(parts[0], parts[1] - 1, parts[2]).getDay();
  return dayOfWeek === 0 || dayOfWeek === 6;
}

/**
 * Returns true if current East Africa Time (Tanzania) is at or past the evening absence cutoff
 * (default 19:00 / 7:00 PM EAT), after which unsigned weekday staff are automatically marked Absent (Hayupo).
 */
export function isPastAbsenceCutoffEat(cutoffHour = 19, cutoffMinute = 0): boolean {
  const { hour, minute } = getTanzaniaDateParts();
  const h = Number(hour) || 0;
  const m = Number(minute) || 0;
  return h * 60 + m >= cutoffHour * 60 + cutoffMinute;
}

export function getTanzaniaDateTimeLabel(date: Date = new Date()): string {
  const { year, month, day, hour, minute } = getTanzaniaDateParts(date);
  return `${formatReadableDate(`${year}-${month}-${day}`)} • ${hour}:${minute} EAT`;
}

export function getTanzaniaIsoStamp(date: Date = new Date()): string {
  const { year, month, day, hour, minute } = getTanzaniaDateParts(date);
  return `${year}-${month}-${day} ${hour}:${minute} EAT`;
}

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + days);
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatReadableDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]): boolean {
  try {
    const escapeCell = (cell: string | number) => {
      const str = String(cell ?? '');
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };
    const csvLines = [
      headers.map(escapeCell).join(','),
      ...rows.map((r) => r.map(escapeCell).join(',')),
    ];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}
