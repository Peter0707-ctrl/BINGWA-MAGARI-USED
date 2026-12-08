import { useMemo, useState, type FormEvent } from 'react';
import {
  Bot,
  Link2,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import { useLocalTodayIso } from '../hooks/useLocalTodayIso';
import {
  formatReadableDate,
  formatTzs,
  getLocalTimeHm,
} from '../utils/formatters';
import {
  computeCompanyFinancialSnapshot,
  isApprovedSale,
  isOverdueLipaSale,
} from '../utils/metrics';

interface ChatMessage {
  id: string;
  sender: 'boss' | 'copetra';
  text: string;
  time: string;
  source?: string;
}

const COPETRA_LINK_KEY = 'bingwa_copetra_endpoint_v1';

export function CopetraPage() {
  const {
    currentUser,
    staff,
    roles,
    offices,
    attendance,
    activityLogs,
    sales,
    expenses,
    vehicles,
    appointments,
    dealFiles,
  } = useApp();
  const { notify } = useNotifications();

  const today = useLocalTodayIso();
  const [selectedDate, setSelectedDate] = useState(today);
  const [selectedStaffId, setSelectedStaffId] = useState('ALL');
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);

  const [showLinkConfig, setShowLinkConfig] = useState(false);
  const [copetraUrl, setCopetraUrl] = useState(() => {
    try {
      return localStorage.getItem(COPETRA_LINK_KEY) || '';
    } catch {
      return '';
    }
  });

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const hr = new Date().getHours();
    const greeting =
      hr >= 5 && hr < 12 ? 'Good morning' : hr >= 12 && hr < 17 ? 'Good afternoon' : 'Good evening';
    return [
      {
        id: 'init-1',
        sender: 'copetra',
        time: getLocalTimeHm(),
        source: 'Director Private Analyst',
        text: `${greeting}, ${currentUser?.fullName || 'Director'}. Ask me to analyze any employee, attendance, vehicle sales, Lipa Polepole collections, or full activities for any specific date.`,
      },
    ];
  });

  const activeEmployees = useMemo(
    () => staff.filter((s) => s.roleId !== 'role-boss'),
    [staff]
  );

  const buildLocalAnalysis = (query: string): string => {
    const q = query.trim().toLowerCase();
    const dateLabel = formatReadableDate(selectedDate);
    const isSwahili =
      /\b(habari|mambo|vipi|salama|za|asante|sawa|poa|nani|yupo|yuko|wapi|leo|jana|kila|mfanyakazi|wafanyakazi|magari|gari|mauzo|faida|mkopo|mikopo|deni|madeni|funguo|ripoti|nieleze|niambie|mchambue|chambua|chelewa|kachelewa|amefanya|ameuza|waliofika|miadi|mgeni|wageni|onyesha|nipatie|kuhusu|tafadhali|wangapi|muda|saa)\b/.test(
        q
      );

    // 1. Natural greetings — reply like a real assistant without dumping reports
    const isGreetingOnly =
      /^(habari(\s+zako|\s+za\s+\w+)?|mambo|vipi|salama|sasa|za\s+leo|niaje|shikamoo|hello|hi|hey|good\s+(morning|afternoon|evening)|upo\??)[!?. ]*$/i.test(
        q
      );
    if (isGreetingOnly) {
      const presentToday = attendance.filter((a) => a.date === selectedDate).length;
      const totalActive = activeEmployees.filter((s) => s.status === 'Active').length;
      return isSwahili
        ? `Nzuri sana, Director Bingwa! Habari za saa hizi? Kufikia sasa leo (${dateLabel}), wafanyakazi ${presentToday} kati ya ${totalActive} wameshasign in kazini. Ungependa tumwangalie mfanyakazi yupi, mauzo ya leo, au Lipa Polepole?`
        : `Doing great, Director Bingwa! So far on ${dateLabel}, ${presentToday} of ${totalActive} active staff have checked in. Who or which department would you like me to look into?`;
    }

    // 2. Polite acknowledgements
    const isAckOnly =
      /^(asante(\s+sana)?|sawa|poa|vizuri|nashukuru|thanks|thank\s+you|ok|okay|noted|cool)[!?. ]*$/i.test(
        q
      );
    if (isAckOnly) {
      return isSwahili
        ? 'Karibu sana, Director! Niambie tu muda wowote ukitaka kumkagua mfanyakazi yeyote au ripoti ya siku.'
        : 'You are very welcome, Director! Let me know anytime you want to inspect another employee or date.';
    }

    // 3. Specific employee analysis
    const mentionedByName = activeEmployees.find((s) => {
      const first = s.fullName.split(' ')[0].toLowerCase();
      return q.includes(first) || q.includes(s.fullName.toLowerCase());
    });
    const matchedStaff =
      mentionedByName ||
      (selectedStaffId !== 'ALL'
        ? staff.find((s) => s.id === selectedStaffId)
        : undefined);

    if (matchedStaff) {
      const role = roles.find((r) => r.id === matchedStaff.roleId);
      const att = attendance.find(
        (a) => a.staffId === matchedStaff.id && a.date === selectedDate
      );
      const empLogs = activityLogs.filter(
        (l) => l.staffId === matchedStaff.id && l.date === selectedDate
      );
      const empSales = sales.filter(
        (s) => s.salesStaffId === matchedStaff.id && s.createdAtDate === selectedDate
      );
      const totalEmpSalesValue = empSales.reduce((sum, s) => sum + s.totalPriceTzs, 0);

      if (isSwahili) {
        const lines = [
          `Ripoti ya ${matchedStaff.fullName} (${role?.department || 'Mfanyakazi'}) — ${dateLabel}:`,
          `• Mahudhurio: ${
            att
              ? `${att.status === 'Late' ? 'Amechelewa' : 'Alifika'} saa ${att.checkInTime}${
                  att.checkOutTime ? ` (Alitoka ${att.checkOutTime})` : ''
                } — umbali wa ${att.distanceMeters}m (${att.verificationMethod})`
              : 'Hajasign in ofisini (ndani ya 50m) kwa tarehe hii'
          }`,
          `• Magari Aliyouza (${dateLabel}): ${empSales.length} (${formatTzs(totalEmpSalesValue)})`,
          ...empSales.map(
            (s) =>
              `   - ${s.vehicleLabel} (${s.regNumber}) kwa mteja ${s.customerName} [${s.paymentType}]`
          ),
          `• Kazi na Taarifa Alizorekodi (${empLogs.length}):`,
          ...(empLogs.length > 0
            ? empLogs.map((l) => `   - ${l.time} — ${l.action} (${l.details})`)
            : ['   - Hakuna kazi iliyorekodiwa kwa tarehe hii.']),
        ];
        return lines.join('\n');
      }

      const lines = [
        `${matchedStaff.fullName} (${role?.department || 'Staff'}) — ${dateLabel}:`,
        `• Attendance: ${
          att
            ? `${att.status} at ${att.checkInTime}${
                att.checkOutTime ? ` (Out ${att.checkOutTime})` : ''
              } — ${att.distanceMeters}m (${att.verificationMethod})`
            : 'No 50m office check-in recorded on this date'
        }`,
        `• Cars Sold on ${dateLabel}: ${empSales.length} (${formatTzs(totalEmpSalesValue)})`,
        ...empSales.map(
          (s) =>
            `   - ${s.vehicleLabel} (${s.regNumber}) -> ${s.customerName} [${s.paymentType}]`
        ),
        `• Logged Actions (${empLogs.length}):`,
        ...(empLogs.length > 0
          ? empLogs.map((l) => `   - ${l.time} — ${l.action} (${l.details})`)
          : ['   - No activity records logged on this date.']),
      ];
      return lines.join('\n');
    }

    // 4. Attendance / who is present or late
    if (
      q.includes('attendance') ||
      q.includes('present') ||
      q.includes('late') ||
      q.includes('absent') ||
      q.includes('nani yupo') ||
      q.includes('nani yuko') ||
      q.includes('mahudhurio') ||
      q.includes('chelewa') ||
      q.includes('waliofika')
    ) {
      const activeList = activeEmployees.filter((s) => s.status === 'Active');
      const lines = [
        isSwahili
          ? `Muhtasari wa Mahudhurio — ${dateLabel}:`
          : `Attendance Summary — ${dateLabel}:`,
      ];
      activeList.forEach((m) => {
        const att = attendance.find((a) => a.staffId === m.id && a.date === selectedDate);
        if (isSwahili) {
          lines.push(
            att
              ? `• ${m.fullName}: ${att.status === 'Late' ? 'Alifika (Amechelewa)' : 'Yupo'} saa ${att.checkInTime} (${att.distanceMeters}m)`
              : `• ${m.fullName}: Hajasign in bado`
          );
        } else {
          lines.push(
            att
              ? `• ${m.fullName}: ${att.status} at ${att.checkInTime} (${att.distanceMeters}m)`
              : `• ${m.fullName}: Not checked in yet`
          );
        }
      });
      return lines.join('\n');
    }

    // 5. Overdue / Lipa Polepole query
    if (
      q.includes('lipa') ||
      q.includes('overdue') ||
      q.includes('mkopo') ||
      q.includes('mikopo') ||
      q.includes('deni') ||
      q.includes('madeni') ||
      q.includes('installment')
    ) {
      const financial = computeCompanyFinancialSnapshot(sales, expenses, vehicles);
      const lipa = financial.activeLipaSales;
      const overdue = lipa.filter((s) => isOverdueLipaSale(s, today));
      const totalReceivable = financial.lipaReceivableTzs;

      if (isSwahili) {
        return [
          `Hali ya Mikopo ya Lipa Polepole:`,
          `• Mikataba Hai: ${lipa.length}`,
          `• Salio Linalodaiwa Jumla: ${formatTzs(totalReceivable)}`,
          `• Wateja Waliopitiliza Muda (Overdue): ${overdue.length}`,
          ...overdue.map((s) => {
            const agent = staff.find((st) => st.id === s.salesStaffId);
            return `   - AMECHELEWA: ${s.customerName} (${s.regNumber}) • Tarehe ya mwisho: ${s.nextDueDate} • Muuzaji: ${agent?.fullName}`;
          }),
        ].join('\n');
      }

      return [
        `Lipa Polepole Status:`,
        `• Active Contracts: ${lipa.length}`,
        `• Remaining Receivable: ${formatTzs(totalReceivable)}`,
        `• Overdue Accounts: ${overdue.length}`,
        ...overdue.map((s) => {
          const agent = staff.find((st) => st.id === s.salesStaffId);
          return `   - OVERDUE: ${s.customerName} (${s.regNumber}) • Due ${s.nextDueDate} • Sales: ${agent?.fullName}`;
        }),
      ].join('\n');
    }

    // 6. Sales / profit query
    if (
      q.includes('sale') ||
      q.includes('sold') ||
      q.includes('kauza') ||
      q.includes('ameuza') ||
      q.includes('mauzo') ||
      q.includes('profit') ||
      q.includes('faida')
    ) {
      const financial = computeCompanyFinancialSnapshot(sales, expenses, vehicles);
      const daySales = financial.approvedSales.filter((s) => s.createdAtDate === selectedDate);
      const daySalesVal = daySales.reduce((sum, s) => sum + s.totalPriceTzs, 0);
      const allRevenue = financial.approvedRevenueTzs;
      const allEffectiveVehicleProfit = financial.approvedVehicleProfitTzs;
      const allExp = financial.approvedExpensesTzs;
      const activePipelineCount = dealFiles.filter(
        (d) => d.stage !== 'Completed' && d.stage !== 'Deal Failed'
      ).length;

      if (isSwahili) {
        return [
          `Muhtasari wa Mauzo na Faida ya Boss (${dateLabel}):`,
          `• Magari Yaliyouzwa Tarehe ${dateLabel}: ${daySales.length} (${formatTzs(daySalesVal)})`,
          ...daySales.map((s) => {
            const agent = staff.find((st) => st.id === s.salesStaffId);
            return `   - ${s.vehicleLabel} (${s.regNumber}) na ${agent?.fullName} -> ${s.customerName} (${formatTzs(s.totalPriceTzs)})`;
          }),
          `• Faili za Wateja Zinazoendelea (Deal Pipeline): ${activePipelineCount}`,
          `• Mapato ya Jumla: ${formatTzs(allRevenue)} | Matumizi ya Ofisi: ${formatTzs(allExp)}`,
          `• Faida Halisi (Boss Verified / Estimate): ${formatTzs(allEffectiveVehicleProfit - allExp)}`,
        ].join('\n');
      }

      return [
        `Sales & Boss Profit Summary (${dateLabel}):`,
        `• Deals Closed on ${dateLabel}: ${daySales.length} (${formatTzs(daySalesVal)})`,
        ...daySales.map((s) => {
          const agent = staff.find((st) => st.id === s.salesStaffId);
          return `   - ${s.vehicleLabel} (${s.regNumber}) by ${agent?.fullName} -> ${s.customerName} (${formatTzs(s.totalPriceTzs)})`;
        }),
        `• Active Client Deal Pipeline Files: ${activePipelineCount}`,
        `• Total Showroom Revenue: ${formatTzs(allRevenue)} | Office Expenses: ${formatTzs(allExp)}`,
        `• Effective Net Profit (Boss Verified / Estimate): ${formatTzs(allEffectiveVehicleProfit - allExp)}`,
      ].join('\n');
    }

    // 7. Vehicles & Keys query
    if (
      q.includes('key') ||
      q.includes('funguo') ||
      q.includes('stock') ||
      q.includes('gari') ||
      q.includes('magari') ||
      q.includes('vehicle')
    ) {
      const inYard = vehicles.filter(
        (v) => v.status === 'Available' || v.status === 'Test Drive' || v.status === 'Reserved'
      );
      if (isSwahili) {
        return [
          `Magari Yaliyopo Yard & Funguo:`,
          `• Yaliyopo Yard: magari ${inYard.length} | Yaliyouzwa / Lipa Polepole: magari ${vehicles.length - inYard.length}`,
          ...inYard.map((v) => `   - ${v.makeModel} (${v.regNumber}) [${v.status}] • Ufunguo: ${v.keyHolderName}`),
        ].join('\n');
      }
      return [
        `Yard Vehicles & Key Custody:`,
        `• Available / In Yard: ${inYard.length} cars | Sold / Lipa Polepole: ${vehicles.length - inYard.length} cars`,
        ...inYard.map((v) => `   - ${v.makeModel} (${v.regNumber}) [${v.status}] • Key: ${v.keyHolderName}`),
      ].join('\n');
    }

    // 7b. Appointments / Client visits query
    if (
      q.includes('appointment') ||
      q.includes('visit') ||
      q.includes('miadi') ||
      q.includes('mgeni') ||
      q.includes('wageni')
    ) {
      const scheduled = appointments.filter((a) => a.status === 'Scheduled');
      if (isSwahili) {
        return [
          `Ratiba ya Miadi ya Wateja (${scheduled.length} zijazo):`,
          ...scheduled.map((a) => {
            const bookedBy = staff.find((s) => s.id === a.createdByStaffId);
            return `   - ${a.date} saa ${a.time}: ${a.clientName} (${a.clientPhone}) — ${a.purpose} [Imewekwa na ${bookedBy?.fullName || 'Secretary'}]`;
          }),
        ].join('\n');
      }
      return [
        `Scheduled Client Appointments (${scheduled.length} upcoming):`,
        ...scheduled.map((a) => {
          const bookedBy = staff.find((s) => s.id === a.createdByStaffId);
          return `   - ${a.date} ${a.time}: ${a.clientName} (${a.clientPhone}) — ${a.purpose} [Booked by ${bookedBy?.fullName || 'Secretary'}]`;
        }),
      ].join('\n');
    }

    // 8. Explicit Full Breakdown Request
    if (
      q.includes('full') ||
      q.includes('all staff') ||
      q.includes('breakdown') ||
      q.includes('ripoti') ||
      q.includes('wote') ||
      q.includes('kila kitu') ||
      q.includes('kila mfanyakazi') ||
      q.includes('activity')
    ) {
      const lines: string[] = [
        isSwahili
          ? `Uchambuzi Kamili wa Wafanyakazi Wote — ${dateLabel}:`
          : `Full Staff Activity Analysis — ${dateLabel}:`,
      ];

      activeEmployees.forEach((member) => {
        if (member.status === 'Revoked') return;
        const role = roles.find((r) => r.id === member.roleId);
        const office = offices.find((o) => o.id === member.officeId);
        const att = attendance.find(
          (a) => a.staffId === member.id && a.date === selectedDate
        );
        const empLogs = activityLogs.filter(
          (l) => l.staffId === member.id && l.date === selectedDate
        );
        const empSales = sales.filter(
          (s) =>
            isApprovedSale(s) &&
            s.salesStaffId === member.id &&
            s.createdAtDate === selectedDate
        );

        lines.push(
          `\n${member.fullName} (${role?.department} • ${office?.name || 'Magomeni'})`
        );
        if (isSwahili) {
          lines.push(
            `  Mahudhurio: ${
              att
                ? `${att.status === 'Late' ? 'Amechelewa' : 'Alifika'} saa ${att.checkInTime} (${att.distanceMeters}m)`
                : 'Hajasign in'
            } | Magari Aliyouza: ${empSales.length} | Kazi: ${empLogs.length}`
          );
        } else {
          lines.push(
            `  Attendance: ${
              att
                ? `${att.status} at ${att.checkInTime} (${att.distanceMeters}m)`
                : 'Not checked in'
            } | Cars Sold: ${empSales.length} | Actions: ${empLogs.length}`
          );
        }
        if (empLogs.length > 0) {
          empLogs.slice(0, 4).forEach((l) => {
            lines.push(`  • ${l.time} — ${l.action}`);
          });
        }
      });

      return lines.join('\n');
    }

    // 9. Unrecognized short query — ask naturally instead of dumping everything
    return isSwahili
      ? `Sijapata vizuri unachotaka nikichambue, Director. Unaweza kuniuliza kwa mfano: "Hamisi amefanya nini leo?", "Nani kauza gari?", "Mahudhurio ya leo", "Miadi ya wateja", au "Ripoti kamili ya wafanyakazi wote".`
      : `Could you clarify what you'd like to check, Director? You can ask things like "What did Hamisi do today?", "Who sold cars?", "Attendance summary", "Client appointments", or "Full activity breakdown for all staff".`;
  };

  const handleSaveCopetraLink = () => {
    try {
      localStorage.setItem(COPETRA_LINK_KEY, copetraUrl.trim());
    } catch {
      // Ignore storage error
    }
    setShowLinkConfig(false);
    notify({
      title: copetraUrl.trim() ? 'Copetra Endpoint Saved' : 'Built-In Mode Active',
      message: copetraUrl.trim()
        ? 'Copetra queries will connect to your saved endpoint.'
        : 'Using built-in live office data analyst.',
      tone: 'success',
    });
  };

  const sendQuery = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || loading) return;

    const bossMsg: ChatMessage = {
      id: `q-${Date.now()}`,
      sender: 'boss',
      text: trimmed,
      time: getLocalTimeHm(),
    };
    setMessages((prev) => [...prev, bossMsg]);
    setQuestion('');
    setLoading(true);

    let replyText = '';
    let sourceLabel = 'Copetra Live Analyst';

    const endpoint = copetraUrl.trim();
    if (endpoint && endpoint.startsWith('http')) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: trimmed,
            date: selectedDate,
            staffId: selectedStaffId,
            contextSummary: buildLocalAnalysis(trimmed),
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { reply?: string; answer?: string; message?: string };
          replyText = data.reply || data.answer || data.message || '';
          if (replyText) sourceLabel = 'Copetra External Endpoint';
        }
      } catch {
        // Fallback cleanly to built-in analyst with zero raw errors
      }
    }

    if (!replyText) {
      replyText = buildLocalAnalysis(trimmed);
    }

    const aiMsg: ChatMessage = {
      id: `a-${Date.now() + 1}`,
      sender: 'copetra',
      text: replyText,
      time: getLocalTimeHm(),
      source: sourceLabel,
    };
    setMessages((prev) => [...prev, aiMsg]);
    setLoading(false);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendQuery(question);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#4ADE80] border border-[#86EFAC] flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5 text-[#052E16]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold text-[#0F172A]">
                Copetra — Director&apos;s Staff Analyst
              </h1>
              <StatusBadge variant="green">Boss Only</StatusBadge>
            </div>
            <p className="text-xs text-[#475569] mt-0.5">
              Private AI analyst for Bingwa: ask for any employee&apos;s full daily breakdown, sales, late check-ins, or overdue Lipa Polepole accounts.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowLinkConfig((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] cursor-pointer shrink-0"
        >
          <Link2 className="w-3.5 h-3.5 text-[#16A34A]" />
          {copetraUrl ? 'Copetra Link Connected' : 'Connect Copetra Link'}
        </button>
      </div>

      {showLinkConfig && (
        <div className="bg-white border border-[#BBF7D0] rounded-2xl p-4 space-y-2.5">
          <p className="text-xs font-semibold text-[#0F172A]">
            External Copetra Endpoint URL (Optional)
          </p>
          <p className="text-[11px] text-[#475569]">
            Paste your live Copetra endpoint URL if you want queries sent to your external server; otherwise the built-in office data analyst answers directly.
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={copetraUrl}
              onChange={(e) => setCopetraUrl(e.target.value)}
              placeholder="https://your-copetra-endpoint/api/analyze"
              className="flex-1 px-3.5 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSaveCopetraLink}
              className="px-4 py-2 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] text-[#052E16] text-xs font-semibold cursor-pointer"
            >
              Save Link
            </button>
          </div>
        </div>
      )}

      {/* Date & Employee Scope Controls */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-end gap-4">
        <div>
          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
            Date to Analyze
          </label>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] focus:outline-none"
          />
        </div>

        <div className="min-w-0 w-full sm:w-auto sm:min-w-[220px] flex-1">
          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
            Focus Employee
          </label>
          <select
            value={selectedStaffId}
            onChange={(e) => setSelectedStaffId(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] focus:outline-none"
          >
            <option value="ALL">All Employees</option>
            {activeEmployees.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-[#14532D] bg-[#F0FDF4] border border-[#BBF7D0] px-3 py-2 rounded-xl">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          Hidden from Sales, Secretary &amp; IT
        </div>
      </div>

      {/* Quick Prompts */}
      <div className="flex flex-wrap gap-2">
        {[
          `Full activity breakdown for all staff on ${selectedDate}`,
          'Who sold cars and what is our profit?',
          'Show overdue Lipa Polepole accounts',
          ...activeEmployees
            .filter((s) => s.status === 'Active')
            .slice(0, 2)
            .map((s) => `Analyze ${s.fullName}`),
        ].map((chip) => (
          <button
            key={chip}
            type="button"
            onClick={() => void sendQuery(chip)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E2E8F0] hover:bg-[#F0FDF4] hover:border-[#86EFAC] text-xs font-medium text-[#0F172A] cursor-pointer transition-colors"
          >
            <Sparkles className="w-3 h-3 text-[#16A34A]" />
            {chip}
          </button>
        ))}
      </div>

      {/* Copetra Chat Window */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col gap-4">
        <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${
                msg.sender === 'boss' ? 'justify-end' : 'justify-start'
              }`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-line ${
                  msg.sender === 'boss'
                    ? 'bg-[#DCFCE7] border border-[#BBF7D0] text-[#14532D]'
                    : 'bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]'
                }`}
              >
                <div className="flex items-center justify-between gap-3 mb-1">
                  <span className="font-bold">
                    {msg.sender === 'boss' ? 'Director Bingwa' : 'Copetra'}
                  </span>
                  <span className="text-[10px] text-[#64748B] tabular-nums">
                    {msg.time}
                  </span>
                </div>
                <p>{msg.text}</p>
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex gap-2 pt-3 border-t border-[#E2E8F0]">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask Copetra about any employee, date, car sale, or payment..."
            className="flex-1 px-4 py-2.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs focus:border-[#22C55E] focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || !question.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#4ADE80] hover:bg-[#22C55E] disabled:opacity-50 text-[#052E16] text-xs font-semibold cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Ask Copetra
          </button>
        </form>
      </div>
    </div>
  );
}
