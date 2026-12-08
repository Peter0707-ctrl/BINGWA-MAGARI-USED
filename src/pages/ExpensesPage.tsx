import { useState, type FormEvent } from 'react';
import { Receipt, Search, Trash2, X } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import type { ExpenseRecord } from '../types/app';
import { formatTzs } from '../utils/formatters';
import { isApprovedExpense } from '../utils/metrics';

export function ExpensesPage() {
  const {
    currentUser,
    offices,
    staff,
    expenses,
    hasPermission,
    addExpense,
    updateExpenseStatus,
    softDeleteRecord,
  } = useApp();
  const { notify } = useNotifications();

  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [expCategory, setExpCategory] =
    useState<ExpenseRecord['category']>('Car Wash');
  const [expOfficeId, setExpOfficeId] = useState(
    currentUser?.officeId || offices[0]?.id || ''
  );
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ExpenseRecord | null>(null);
  const [deleteReason, setDeleteReason] = useState('Duplicate or reversed entry');
  const [expSearch, setExpSearch] = useState('');
  const [expStatusFilter, setExpStatusFilter] = useState<'ALL' | 'Pending' | 'Approved' | 'Paid' | 'Rejected'>('ALL');

  const filteredExpenses = expenses.filter((e) => {
    const st = e.status || 'Approved';
    if (expStatusFilter !== 'ALL' && st !== expStatusFilter) return false;
    const q = expSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      e.description.toLowerCase().includes(q) ||
      e.category.toLowerCase().includes(q) ||
      e.date.includes(q)
    );
  });

  const canManageExpenses = hasPermission('manage_expenses');
  const canApproveExpenses = hasPermission('view_cost_profit');
  const approvedExpensesTotal = expenses
    .filter(isApprovedExpense)
    .reduce((sum, e) => sum + e.amountTzs, 0);
  const pendingExpensesTotal = expenses
    .filter((e) => e.status === 'Pending')
    .reduce((sum, e) => sum + e.amountTzs, 0);

  const handleAddExpense = (e: FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(expAmount);
    if (!expDesc.trim() || !numericAmount || numericAmount <= 0) {
      notify({
        title: 'Invalid Expense Entry',
        message: 'Please enter an expense description and valid TZS amount.',
        tone: 'warning',
      });
      return;
    }
    addExpense({
      officeId: expOfficeId,
      category: expCategory,
      description: expDesc,
      amountTzs: numericAmount,
    });
    setExpDesc('');
    setExpAmount('');
    setShowExpenseForm(false);
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-[#0F172A]">
            Yard &amp; Office Expenses
          </h1>
          <p className="text-xs text-[#475569] mt-0.5">
            Track car wash, test-drive fuel, minor repairs, marketing, and office admin expenses.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="px-4 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs">
            <span className="text-[#64748B]">Approved / Paid: </span>
            <strong className="text-[#0F172A] tabular-nums">
              {formatTzs(approvedExpensesTotal)}
            </strong>
            {pendingExpensesTotal > 0 && (
              <span className="ml-2 text-[#B45309] font-semibold tabular-nums">
                • Pending: {formatTzs(pendingExpensesTotal)}
              </span>
            )}
          </div>
          {canManageExpenses && (
            <button
              type="button"
              onClick={() => setShowExpenseForm((v) => !v)}
              className="px-3.5 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
            >
              {showExpenseForm ? 'Cancel' : '+ Record Expense'}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {canManageExpenses && showExpenseForm && (
          <div className="lg:col-span-4 bg-white border border-[#E2E8F0] rounded-2xl p-5 h-fit">
            <div className="flex items-center gap-2 mb-3">
              <Receipt className="w-4 h-4 text-[#16A34A]" />
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Record New Expense
              </h2>
            </div>
            <form onSubmit={handleAddExpense} className="space-y-3">
              {offices.length > 1 && (
                <div>
                  <label className="block text-xs font-semibold text-[#334155] mb-1">
                    Office Yard
                  </label>
                  <select
                    value={expOfficeId}
                    onChange={(e) => setExpOfficeId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                  >
                    {offices.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Category
                </label>
                <select
                  value={expCategory}
                  onChange={(e) =>
                    setExpCategory(e.target.value as ExpenseRecord['category'])
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none"
                >
                  <option value="Car Wash">Car Wash</option>
                  <option value="Fuel">Fuel</option>
                  <option value="Minor Repair">Minor Repair</option>
                  <option value="Vehicle Inspection">Vehicle Inspection</option>
                  <option value="Marketing">Marketing</option>
                  <option value="Office Petty Cash">Office &amp; Admin Expense</option>
                  <option value="Office Rent">Office Rent</option>
                  <option value="Electricity">Electricity</option>
                  <option value="Internet">Internet</option>
                  <option value="Staff Salaries">Staff Salaries</option>
                  <option value="Transport">Transport</option>
                  <option value="Government Charges">Government Charges</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Description
                </label>
                <input
                  type="text"
                  value={expDesc}
                  onChange={(e) => setExpDesc(e.target.value)}
                  placeholder="e.g. Fuel for Harrier test drive"
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#334155] mb-1">
                  Amount (TZS)
                </label>
                <input
                  type="number"
                  min={1000}
                  step={500}
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value)}
                  placeholder="50000"
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums focus:border-[#22C55E] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
              >
                Save Expense
              </button>
            </form>
          </div>
        )}

        <div
          className={`${
            canManageExpenses && showExpenseForm ? 'lg:col-span-8' : 'lg:col-span-12'
          } bg-white border border-[#E2E8F0] rounded-2xl p-5`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Expense History Register ({filteredExpenses.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={expSearch}
                  onChange={(e) => setExpSearch(e.target.value)}
                  placeholder="Search description or category..."
                  className="pl-8 pr-3 py-1.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                {(['ALL', 'Pending', 'Approved', 'Paid', 'Rejected'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setExpStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                      expStatusFilter === st
                        ? 'bg-[#DCFCE7] text-[#14532D] border border-[#BBF7D0]'
                        : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0]'
                    }`}
                  >
                    {st === 'ALL' ? 'All' : st}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase">
                  <th className="py-2.5 pr-3">Date &amp; Time</th>
                  <th className="py-2.5 pr-3">Category</th>
                  <th className="py-2.5 pr-3">Description</th>
                  <th className="py-2.5 pr-3">Recorded By</th>
                  <th className="py-2.5 pr-3">Approval</th>
                  <th className="py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-xs">
                {filteredExpenses.map((exp) => {
                  const recorder = staff.find((s) => s.id === exp.recordedByStaffId);
                  const expStatus = exp.status || 'Approved';
                  return (
                    <tr key={exp.id}>
                      <td className="py-3 pr-3 tabular-nums text-[#475569]">
                        {exp.date} {exp.time}
                      </td>
                      <td className="py-3 pr-3">
                        <StatusBadge variant="neutral">
                          {exp.category === 'Office Petty Cash'
                            ? 'Office & Admin'
                            : exp.category}
                        </StatusBadge>
                      </td>
                      <td className="py-3 pr-3 text-[#0F172A] font-medium">
                        {exp.description}
                      </td>
                      <td className="py-3 pr-3 text-[#475569]">
                        {recorder?.fullName}
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge
                            variant={
                              expStatus === 'Approved' || expStatus === 'Paid'
                                ? 'green'
                                : expStatus === 'Rejected'
                                ? 'red'
                                : 'amber'
                            }
                          >
                            {expStatus}
                          </StatusBadge>
                          {canApproveExpenses && expStatus === 'Pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => updateExpenseStatus(exp.id, 'Approved')}
                                className="px-2 py-0.5 rounded-lg bg-[#DCFCE7] text-[#14532D] text-[10px] font-semibold cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => updateExpenseStatus(exp.id, 'Rejected')}
                                className="px-2 py-0.5 rounded-lg bg-[#FEE2E2] text-[#991B1B] text-[10px] font-semibold cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {canApproveExpenses && expStatus === 'Approved' && (
                            <button
                              type="button"
                              onClick={() => updateExpenseStatus(exp.id, 'Paid')}
                              className="px-2 py-0.5 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] text-[#14532D] text-[10px] font-semibold cursor-pointer"
                            >
                              Mark Paid
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-3 text-right font-semibold tabular-nums text-[#0F172A]">
                        <div className="inline-flex items-center gap-2">
                          <span>{formatTzs(exp.amountTzs)}</span>
                          {canApproveExpenses && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(exp)}
                              title="Move to Recycle Bin"
                              className="p-1 rounded-lg text-[#64748B] hover:text-[#991B1B] hover:bg-[#FEE2E2] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Soft Delete Reason Modal (moves to Recycle Bin) */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/40">
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-[#0F172A]">
                Move Expense to Recycle Bin
              </h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1 rounded-lg hover:bg-[#F8FAFC] cursor-pointer"
              >
                <X className="w-4 h-4 text-[#64748B]" />
              </button>
            </div>
            <p className="text-xs text-[#475569] mb-3">
              {deleteTarget.category} — {formatTzs(deleteTarget.amountTzs)} ({deleteTarget.description})
            </p>
            <input
              type="text"
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="Reason for moving to Recycle Bin..."
              className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs mb-3 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl bg-white border border-[#E2E8F0] text-xs font-semibold text-[#475569] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  softDeleteRecord({
                    recordType: 'Expense',
                    recordId: deleteTarget.id,
                    reason: deleteReason,
                  });
                  setDeleteTarget(null);
                }}
                className="px-3.5 py-2 rounded-xl bg-[#FEE2E2] hover:bg-[#FECACA] text-[#991B1B] text-xs font-semibold cursor-pointer"
              >
                Move to Recycle Bin
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
