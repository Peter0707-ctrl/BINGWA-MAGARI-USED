import { useEffect, useState } from 'react';
import { Download, Printer, RefreshCw } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useNotifications } from '../context/NotificationContext';
import { apiRequest } from '../utils/apiClient';
import {
  downloadInvoicePdf,
  formatInvoiceAmount,
  formatTodayInvoiceDate,
  generateInvoiceNumber,
  parseInvoiceAmountInput,
  printInvoiceSheet,
  type InvoiceDocumentData,
} from '../utils/invoicePdf';

interface ArchivedInvoiceRecord {
  id: string;
  invoiceNo: string;
  invoiceDate: string;
  clientName: string;
  clientPhone: string;
  carName: string;
  chassisNo: string;
  amountTzs: number;
  issuedByName: string;
  createdAt: string;
}

export function InvoicePage() {
  const { vehicles, dealFiles, serverConnected, logCustomActivity } = useApp();
  const { notify } = useNotifications();
  const [archivedInvoices, setArchivedInvoices] = useState<ArchivedInvoiceRecord[]>([]);

  useEffect(() => {
    if (!serverConnected) return;
    let active = true;
    void apiRequest<{ ok?: boolean; invoices?: ArchivedInvoiceRecord[] }>('', '/api/invoices', {
      method: 'GET',
      timeoutMs: 12_000,
    }).then((res) => {
      if (active && res.ok && Array.isArray(res.data?.invoices)) {
        setArchivedInvoices(res.data.invoices);
      }
    });
    return () => {
      active = false;
    };
  }, [serverConnected]);

  const [invoiceDate, setInvoiceDate] = useState<string>(() => formatTodayInvoiceDate());
  const [invoiceNo, setInvoiceNo] = useState<string>(() => generateInvoiceNumber());
  const [clientName, setClientName] = useState<string>('');
  const [clientPhone, setClientPhone] = useState<string>('');
  const [clientAddress, setClientAddress] = useState<string>('');
  const [amountTzs, setAmountTzs] = useState<number>(0);
  const [carName, setCarName] = useState<string>('');
  const [chassisNo, setChassisNo] = useState<string>('');
  const [year, setYear] = useState<string>('');
  const [color, setColor] = useState<string>('');
  const [extraDescription, setExtraDescription] = useState<string>('');
  const [busyAction, setBusyAction] = useState<'pdf' | 'print' | null>(null);

  const buildPayload = (): InvoiceDocumentData => ({
    invoiceDate,
    invoiceNo,
    clientName,
    clientPhone,
    clientAddress,
    amountTzs,
    carName,
    chassisNo,
    year,
    color,
    extraDescription,
  });

  const handleLoadVehicle = (vehicleId: string) => {
    if (!vehicleId) return;
    const found = vehicles.find((v) => v.id === vehicleId);
    if (!found) return;
    setCarName(found.makeModel);
    setChassisNo(found.chassisNo || '');
    setYear(String(found.year || ''));
    setColor(found.color || '');
    if (found.sellingPriceTzs > 0) {
      setAmountTzs(found.sellingPriceTzs);
    }
  };

  const handleLoadDeal = (dealId: string) => {
    if (!dealId) return;
    const deal = dealFiles.find((d) => d.id === dealId);
    if (!deal) return;
    setClientName(deal.clientName || '');
    setClientPhone(deal.clientPhone || '');
    if (deal.agreedPriceTzs && deal.agreedPriceTzs > 0) {
      setAmountTzs(deal.agreedPriceTzs);
    }
    if (deal.selectedVehicleId) {
      handleLoadVehicle(deal.selectedVehicleId);
    } else if (deal.selectedVehicleLabel) {
      setCarName(deal.selectedVehicleLabel);
    }
  };

  const archiveInvoiceToServer = async (data: InvoiceDocumentData) => {
    if (!serverConnected) return;
    const res = await apiRequest<{ ok?: boolean; invoice?: ArchivedInvoiceRecord }>(
      '',
      '/api/invoices',
      {
        method: 'POST',
        body: {
          invoiceNo: data.invoiceNo,
          invoiceDate: data.invoiceDate,
          clientName: data.clientName,
          clientPhone: data.clientPhone,
          clientAddress: data.clientAddress,
          carName: data.carName,
          chassisNo: data.chassisNo,
          carYear: data.year,
          carColor: data.color,
          amountTzs: data.amountTzs,
          extraDescription: data.extraDescription || '',
        },
        timeoutMs: 15_000,
      }
    );
    if (res.ok && res.data?.invoice) {
      const saved = res.data.invoice;
      setArchivedInvoices((prev) => [saved, ...prev.filter((i) => i.id !== saved.id)]);
    }
  };

  const handleDownloadPdf = async () => {
    if (busyAction) return;
    setBusyAction('pdf');
    try {
      const data = buildPayload();
      const fileName = await downloadInvoicePdf(data);
      await archiveInvoiceToServer(data);
      logCustomActivity(
        'Document',
        `Downloaded invoice PDF (${data.invoiceNo})`,
        `Client: ${data.clientName || 'N/A'} • Amount: TZS ${formatInvoiceAmount(data.amountTzs)} • Car: ${data.carName || 'N/A'}`
      );
      notify({
        title: 'Invoice Saved & Downloaded',
        message: `Saved ${fileName} and archived in official invoice register.`,
        tone: 'success',
        recordInHistory: false,
      });
    } catch {
      notify({
        title: 'Download Failed',
        message: 'Could not generate invoice PDF. Please try Print instead.',
        tone: 'danger',
        recordInHistory: false,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrint = async () => {
    if (busyAction) return;
    setBusyAction('print');
    try {
      const data = buildPayload();
      await archiveInvoiceToServer(data);
      await printInvoiceSheet(data);
      logCustomActivity(
        'Document',
        `Printed invoice (${data.invoiceNo})`,
        `Client: ${data.clientName || 'N/A'} • Amount: TZS ${formatInvoiceAmount(data.amountTzs)}`
      );
    } finally {
      setBusyAction(null);
    }
  };

  const formattedAmount = formatInvoiceAmount(amountTzs);

  return (
    <div className="space-y-4">
      {/* Subtle non-button utility strip (plain inline text links — never printed) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#475569]">
          <span
            role="link"
            tabIndex={0}
            onClick={() => void handlePrint()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                void handlePrint();
              }
            }}
            className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A] hover:text-[#DC262F] hover:underline cursor-pointer select-none"
          >
            <Printer className="w-3.5 h-3.5" />
            {busyAction === 'print' ? 'Preparing print...' : 'Print Invoice'}
          </span>

          <span aria-hidden="true" className="text-[#CBD5E1]">|</span>

          <span
            role="link"
            tabIndex={0}
            onClick={() => void handleDownloadPdf()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                void handleDownloadPdf();
              }
            }}
            className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A] hover:text-[#DC262F] hover:underline cursor-pointer select-none"
          >
            <Download className="w-3.5 h-3.5" />
            {busyAction === 'pdf' ? 'Generating PDF...' : 'Download PDF'}
          </span>

          <span aria-hidden="true" className="text-[#CBD5E1]">|</span>

          <span
            role="link"
            tabIndex={0}
            onClick={() => {
              setInvoiceNo(generateInvoiceNumber());
              setInvoiceDate(formatTodayInvoiceDate());
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setInvoiceNo(generateInvoiceNumber());
                setInvoiceDate(formatTodayInvoiceDate());
              }
            }}
            className="inline-flex items-center gap-1 text-[#64748B] hover:text-[#0F172A] hover:underline cursor-pointer select-none"
          >
            <RefreshCw className="w-3 h-3" />
            New Invoice No
          </span>
        </div>

        {/* Optional quick auto-fill from existing Yard Vehicles / Active Deals */}
        {(vehicles.length > 0 || dealFiles.length > 0) && (
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {vehicles.length > 0 && (
              <select
                aria-label="Fill car details from yard stock"
                defaultValue=""
                onChange={(e) => {
                  handleLoadVehicle(e.target.value);
                  e.target.value = '';
                }}
                className="bg-transparent border-b border-[#CBD5E1] py-1 text-xs text-[#475569] focus:border-[#DC262F] focus:outline-none cursor-pointer"
              >
                <option value="">Fill from yard car...</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.makeModel} ({v.year}) — {v.regNumber}
                  </option>
                ))}
              </select>
            )}
            {dealFiles.length > 0 && (
              <select
                aria-label="Fill client details from deal"
                defaultValue=""
                onChange={(e) => {
                  handleLoadDeal(e.target.value);
                  e.target.value = '';
                }}
                className="bg-transparent border-b border-[#CBD5E1] py-1 text-xs text-[#475569] focus:border-[#DC262F] focus:outline-none cursor-pointer"
              >
                <option value="">Fill from client file...</option>
                {dealFiles.slice(0, 40).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.clientName} ({d.clientPhone})
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>

      {/* Scrollable wrapper for small phones so exact A4 invoice proportions never warp */}
      <div className="overflow-x-auto pb-4">
        {/* Exact A4 Prototype Sheet (794 x 1123 px visual twin of 210mm x 297mm) */}
        <div
          className="mx-auto bg-white shadow-md border border-[#E2E8F0] flex flex-col justify-between select-text"
          style={{
            width: '794px',
            minWidth: '794px',
            minHeight: '1123px',
            fontFamily: '"Segoe UI", "Helvetica Neue", Arial, sans-serif',
          }}
        >
          <div>
            {/* 1. Top Header Band: White Logo Left + Dark Navy Contact Block Right */}
            <div className="flex items-stretch" style={{ height: '192px' }}>
              <div
                className="bg-white flex items-center justify-center p-5 shrink-0"
                style={{ width: '230px' }}
              >
                <img
                  src="/bingwa-logo.png"
                  alt="Bingwa Wa Magari Used"
                  className="max-w-full max-h-full object-contain"
                />
              </div>
              <div
                className="flex-1 flex flex-col justify-center items-end pr-16 text-right text-[#E2E8F0] text-[13.5px] leading-relaxed"
                style={{ backgroundColor: '#23263B' }}
              >
                <p>Email: bingwawamagariused.com</p>
                <p>Phone: +255 765 708 039</p>
                <p>Address : Magomeni Dar es salaam</p>
              </div>
            </div>

            {/* Crimson Red Horizontal Bar */}
            <div className="w-full" style={{ height: '13px', backgroundColor: '#DC262F' }} />

            {/* 2. INVOICE Title + Editable Date & Invoice Number */}
            <div className="flex items-end justify-between px-[78px] pt-11 pb-4">
              <h1
                className="font-extrabold tracking-tight leading-none"
                style={{ fontSize: '42px', color: '#23263B' }}
              >
                INVOICE
              </h1>

              <div className="space-y-1.5 text-right">
                <div className="flex items-center justify-end gap-5">
                  <input
                    type="text"
                    aria-label="Date Invoice"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    placeholder="07 DEC 2026"
                    className="w-40 text-right text-[13px] text-[#334155] bg-transparent border-b border-dashed border-transparent hover:border-[#CBD5E1] focus:border-[#DC262F] focus:outline-none py-0.5"
                  />
                  <span
                    className="w-24 text-right text-[13.5px] font-bold"
                    style={{ color: '#23263B' }}
                  >
                    Date Invoice
                  </span>
                </div>
                <div className="flex items-center justify-end gap-5">
                  <input
                    type="text"
                    aria-label="No Invoice"
                    value={invoiceNo}
                    onChange={(e) => setInvoiceNo(e.target.value)}
                    placeholder="BWMU-22346778-2026"
                    className="w-48 text-right text-[13px] text-[#334155] bg-transparent border-b border-dashed border-transparent hover:border-[#CBD5E1] focus:border-[#DC262F] focus:outline-none py-0.5"
                  />
                  <span
                    className="w-24 text-right text-[13.5px] font-bold"
                    style={{ color: '#23263B' }}
                  >
                    No Invoice
                  </span>
                </div>
              </div>
            </div>

            {/* 3. Invoice To (Left) + Big Red TSH Banner (Flush Right) */}
            <div className="flex items-center justify-between pl-[78px] mt-2">
              <div className="w-[335px] pr-4 space-y-0.5">
                <p className="text-[12px] font-bold" style={{ color: '#23263B' }}>
                  Invoice To
                </p>
                <input
                  type="text"
                  aria-label="Client Name"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="CLIENT FULL NAME"
                  className="w-full font-extrabold uppercase tracking-tight bg-transparent border-b border-dashed border-transparent hover:border-[#FCA5A5] focus:border-[#DC262F] focus:outline-none py-0.5"
                  style={{ fontSize: '21px', color: '#DC262F' }}
                />
                <div className="flex items-center gap-1 text-[13px] text-[#334155]">
                  <span className="shrink-0">Phone:</span>
                  <input
                    type="text"
                    aria-label="Client Phone"
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    placeholder="+255 6XX XXX XXX"
                    className="flex-1 bg-transparent border-b border-dashed border-transparent hover:border-[#CBD5E1] focus:border-[#DC262F] focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-1 text-[13px] text-[#334155]">
                  <span className="shrink-0">Address :</span>
                  <input
                    type="text"
                    aria-label="Client Address"
                    value={clientAddress}
                    onChange={(e) => setClientAddress(e.target.value)}
                    placeholder="Ubungo Dar es salaam"
                    className="flex-1 bg-transparent border-b border-dashed border-transparent hover:border-[#CBD5E1] focus:border-[#DC262F] focus:outline-none"
                  />
                </div>
              </div>

              {/* Big Red TSH Amount Banner Flush to Right Edge */}
              <div
                className="flex items-center justify-center px-6"
                style={{
                  width: '365px',
                  height: '124px',
                  backgroundColor: '#DC262F',
                }}
              >
                <div className="flex items-center justify-center gap-1.5 w-full text-white font-extrabold">
                  <span className="text-[25px] shrink-0 tracking-tight">TSH: SH</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Invoice Amount TZS"
                    value={amountTzs > 0 ? formattedAmount : ''}
                    onChange={(e) => setAmountTzs(parseInvoiceAmountInput(e.target.value))}
                    placeholder="0"
                    className="w-44 bg-transparent text-white placeholder:text-white/60 text-[27px] font-extrabold tracking-tight border-b border-dashed border-white/30 hover:border-white/70 focus:border-white focus:outline-none tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* 4. Item Description Table */}
            <div className="px-[78px] mt-14">
              {/* Table Header */}
              <div className="flex items-stretch" style={{ height: '54px' }}>
                <div
                  className="flex items-center justify-center text-white font-bold text-[15px] tracking-wide shrink-0"
                  style={{ width: '76px', backgroundColor: '#DC262F' }}
                >
                  NO.
                </div>
                <div
                  className="flex-1 flex items-center pl-14 text-white font-bold text-[15px] tracking-wide"
                  style={{ backgroundColor: '#23263B' }}
                >
                  ITEM DESCRIPTION
                </div>
              </div>

              {/* Row 1: 01 | Car Name */}
              <div className="flex items-center border-b border-[#CBD5E1] py-3.5 text-[15px]">
                <div
                  className="text-center font-medium shrink-0"
                  style={{ width: '76px', color: '#DC262F' }}
                >
                  01
                </div>
                <div className="flex-1 pl-14 flex items-center gap-1.5 text-[#1E2433]">
                  <span className="shrink-0">Car Name:</span>
                  <input
                    type="text"
                    aria-label="Car Name"
                    value={carName}
                    onChange={(e) => setCarName(e.target.value)}
                    placeholder="Toyota Hilux"
                    className="flex-1 bg-transparent border-b border-dashed border-transparent hover:border-[#CBD5E1] focus:border-[#DC262F] focus:outline-none"
                  />
                </div>
              </div>

              {/* Row 2: Chassis No */}
              <div className="flex items-center border-b border-[#CBD5E1] py-3.5 text-[15px]">
                <div className="shrink-0" style={{ width: '76px' }} />
                <div className="flex-1 pl-14 flex items-center gap-1.5 text-[#1E2433]">
                  <span className="shrink-0">Chassis No:</span>
                  <input
                    type="text"
                    aria-label="Chassis No"
                    value={chassisNo}
                    onChange={(e) => setChassisNo(e.target.value)}
                    placeholder="GUN125-39389"
                    className="flex-1 bg-transparent border-b border-dashed border-transparent hover:border-[#CBD5E1] focus:border-[#DC262F] focus:outline-none"
                  />
                </div>
              </div>

              {/* Row 3: Year */}
              <div className="flex items-center border-b border-[#CBD5E1] pt-10 pb-3 text-[15px]">
                <div className="shrink-0" style={{ width: '76px' }} />
                <div className="flex-1 pl-14 flex items-center gap-1.5 text-[#1E2433]">
                  <span className="shrink-0">Year:</span>
                  <input
                    type="text"
                    aria-label="Vehicle Year"
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    placeholder="2022"
                    className="flex-1 bg-transparent border-b border-dashed border-transparent hover:border-[#CBD5E1] focus:border-[#DC262F] focus:outline-none"
                  />
                </div>
              </div>

              {/* Row 4: Color + optional extra description note */}
              <div className="border-b border-[#CBD5E1] py-3 text-[15px]">
                <div className="flex items-center">
                  <div className="shrink-0" style={{ width: '76px' }} />
                  <div className="flex-1 pl-14 flex items-center gap-1.5 text-[#1E2433]">
                    <span className="shrink-0">Color:</span>
                    <input
                      type="text"
                      aria-label="Vehicle Color"
                      value={color}
                      onChange={(e) => setColor(e.target.value)}
                      placeholder="Black"
                      className="flex-1 bg-transparent border-b border-dashed border-transparent hover:border-[#CBD5E1] focus:border-[#DC262F] focus:outline-none"
                    />
                  </div>
                </div>
                <div className="flex items-center mt-1">
                  <div className="shrink-0" style={{ width: '76px' }} />
                  <div className="flex-1 pl-14">
                    <input
                      type="text"
                      aria-label="Additional Description"
                      value={extraDescription}
                      onChange={(e) => setExtraDescription(e.target.value)}
                      placeholder="Optional extra description..."
                      className="w-full text-[13px] text-[#475569] placeholder:text-[#CBD5E1] bg-transparent border-b border-dashed border-transparent hover:border-[#CBD5E1] focus:border-[#DC262F] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 5. Bottom Payment Info + Amount Split Box + THANK YOU + Bottom Red Bar */}
          <div>
            <div className="flex items-start justify-between px-[78px] pb-14 pt-10">
              {/* Fixed Official Payment Info & Terms */}
              <div className="space-y-6 max-w-[330px]">
                <div>
                  <h2
                    className="font-bold text-[16.5px] mb-1.5"
                    style={{ color: '#23263B' }}
                  >
                    Payment Info
                  </h2>
                  <p className="text-[13px] text-[#334155] leading-snug">
                    Bank NMB : Bingwa wa magari company limited
                  </p>
                  <p className="text-[13px] text-[#334155] leading-snug mt-0.5">
                    Bank Account : 24710050054
                  </p>
                </div>

                <div>
                  <h2
                    className="font-bold text-[16.5px] mb-1.5"
                    style={{ color: '#23263B' }}
                  >
                    Term &amp; Conditions
                  </h2>
                  <p className="text-[13px] text-[#334155] leading-snug">
                    All payment should be done via payment method provided
                  </p>
                </div>
              </div>

              {/* Right Amount Split Bar + THANK YOU */}
              <div className="flex flex-col items-end justify-between gap-12">
                <div className="flex items-stretch" style={{ height: '55px', width: '294px' }}>
                  <div
                    className="flex items-center justify-center text-white font-bold text-[13.5px] tracking-wide shrink-0"
                    style={{ width: '108px', backgroundColor: '#DC262F' }}
                  >
                    AMOUNT
                  </div>
                  <div
                    className="flex-1 flex items-center justify-center px-3 text-white font-bold text-[18px] tabular-nums"
                    style={{ backgroundColor: '#23263B' }}
                  >
                    <span className="mr-1">Sh</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="Summary Amount TZS"
                      value={amountTzs > 0 ? formattedAmount : ''}
                      onChange={(e) => setAmountTzs(parseInvoiceAmountInput(e.target.value))}
                      placeholder="0"
                      className="w-28 bg-transparent text-white placeholder:text-white/50 text-[18px] font-bold border-b border-dashed border-transparent hover:border-white/50 focus:border-white focus:outline-none tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <span
                    className="tracking-wider uppercase font-light"
                    style={{ fontSize: '30px', color: '#23263B' }}
                  >
                    THANK YOU
                  </span>
                  <span
                    className="inline-block"
                    style={{ width: '8px', height: '26px', backgroundColor: '#DC262F' }}
                  />
                </div>
              </div>
            </div>

            {/* Bottom Crimson Red Edge Bar */}
            <div className="w-full" style={{ height: '13px', backgroundColor: '#DC262F' }} />
          </div>
        </div>
      </div>

      {/* Collapsible Official Issued Invoices Register (Never Printed) */}
      {archivedInvoices.length > 0 && (
        <details className="no-print max-w-[794px] mx-auto bg-white border border-[#E2E8F0] rounded-xl p-3.5 text-xs">
          <summary className="cursor-pointer font-bold text-[#0F172A] select-none">
            Issued Invoices Register ({archivedInvoices.length} Archived)
          </summary>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[560px]">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[10px] uppercase text-[#64748B]">
                  <th className="py-1.5 pr-3">Invoice No</th>
                  <th className="py-1.5 pr-3">Date</th>
                  <th className="py-1.5 pr-3">Client</th>
                  <th className="py-1.5 pr-3">Vehicle / Chassis</th>
                  <th className="py-1.5 pr-3 text-right">Amount (TZS)</th>
                  <th className="py-1.5 text-right">Issued By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {archivedInvoices.slice(0, 30).map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-1.5 pr-3 font-mono font-semibold text-[#0F172A]">
                      {inv.invoiceNo}
                    </td>
                    <td className="py-1.5 pr-3 text-[#475569]">{inv.invoiceDate}</td>
                    <td className="py-1.5 pr-3 font-medium text-[#0F172A]">
                      {inv.clientName || '-'}
                    </td>
                    <td className="py-1.5 pr-3 text-[#475569]">
                      {inv.carName || '-'} {inv.chassisNo ? `(${inv.chassisNo})` : ''}
                    </td>
                    <td className="py-1.5 pr-3 text-right font-bold text-[#0F172A] tabular-nums">
                      {formatInvoiceAmount(inv.amountTzs)}
                    </td>
                    <td className="py-1.5 text-right text-[#64748B]">{inv.issuedByName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
