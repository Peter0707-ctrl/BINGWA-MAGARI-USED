/**
 * Zero-dependency Real Excel (.xlsx), Multi-Page Binary PDF (.pdf),
 * Print-Ready A4 Sheet, and Personal WhatsApp Boss Delivery Engine
 * for Bingwa Wa Magari Used Team & Full User Reports.
 */

import { formatPaymentPlanLabel, formatReadableDate, formatTzs, getTanzaniaIsoStamp } from './formatters';

export interface TeamAgentSummaryRow {
  staffId: string;
  fullName: string;
  roleName: string;
  department: string;
  deskLabel: string;
  officeName: string;
  phone: string;
  status: string;
  daysPresent: number;
  lateDays: number;
  leadsAssigned: number;
  dealsHandled: number;
  dealsClosed: number;
  salesCount: number;
  totalSalesTzs: number;
  totalCollectedTzs: number;
  outstandingBalanceTzs: number;
  activityCount: number;
  latestActivity: string;
}

export interface TeamSaleDetailRow {
  date: string;
  agentName: string;
  clientName: string;
  clientPhone: string;
  vehicleLabel: string;
  regNumber: string;
  paymentPlan: string;
  totalPriceTzs: number;
  paidTzs: number;
  balanceTzs: number;
  approvalStatus: string;
  nextDueDate: string;
}

export interface TeamAttendanceDetailRow {
  date: string;
  staffName: string;
  roleName: string;
  officeName: string;
  checkInTime: string;
  checkOutTime: string;
  status: string;
  method: string;
}

export interface TeamDealDetailRow {
  date: string;
  agentName: string;
  dealType: string;
  clientName: string;
  vehicleText: string;
  stage: string;
  quotedPriceTzs: number;
}

export interface TeamReportExportPayload {
  reportTitle: string;
  periodLabel: string;
  generatedBy: string;
  generatedAtLabel: string;
  dateSlug: string;
  scopeLabel: string;
  totals: {
    totalStaff: number;
    salesAgentsCount: number;
    attendanceEntries: number;
    totalDeals: number;
    totalSalesCount: number;
    totalSalesValueTzs: number;
    totalCollectedTzs: number;
    totalBalanceTzs: number;
    totalActivities: number;
  };
  salesAgentRows: TeamAgentSummaryRow[];
  allUserRows: TeamAgentSummaryRow[];
  saleRows: TeamSaleDetailRow[];
  attendanceRows: TeamAttendanceDetailRow[];
  dealRows: TeamDealDetailRow[];
}

type CellValue = string | number | boolean | null | undefined;

interface SheetSpec {
  name: string;
  headers: string[];
  rows: CellValue[][];
  colWidths?: number[];
}

/* ============================================================================
 * 1. GENUINE OOXML EXCEL (.xlsx) BUILDER (ZIP STORE + IEEE CRC-32)
 * ============================================================================ */

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function stripXmlControlChars(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d || code >= 0x20) {
      out += raw[i];
    }
  }
  return out;
}

function escapeXml(raw: string): string {
  return stripXmlControlChars(raw)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function colIndexToLetter(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function sanitizeSheetName(name: string): string {
  return name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet';
}

function buildWorksheetXml(sheet: SheetSpec): string {
  const widths = sheet.headers.map((h, idx) => {
    if (sheet.colWidths?.[idx]) return sheet.colWidths[idx];
    let maxLen = h.length + 3;
    for (let r = 0; r < Math.min(sheet.rows.length, 200); r += 1) {
      const val = sheet.rows[r]?.[idx];
      const strLen = val === null || val === undefined ? 0 : String(val).length;
      if (strLen + 2 > maxLen) maxLen = strLen + 2;
    }
    return Math.min(Math.max(maxLen, 10), 46);
  });

  const colsXml = `<cols>${widths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('')}</cols>`;

  const allRows: string[] = [];
  // Row 1: Styled Header Row (style s="1")
  const headerCells = sheet.headers
    .map((h, cIdx) => {
      const ref = `${colIndexToLetter(cIdx)}1`;
      return `<c r="${ref}" t="inlineStr" s="1"><is><t>${escapeXml(h)}</t></is></c>`;
    })
    .join('');
  allRows.push(`<row r="1" ht="22" customHeight="1">${headerCells}</row>`);

  // Data rows
  sheet.rows.forEach((row, rIdx) => {
    const excelRow = rIdx + 2;
    const cellsXml = row
      .map((val, cIdx) => {
        const ref = `${colIndexToLetter(cIdx)}${excelRow}`;
        if (val === null || val === undefined || val === '') {
          return `<c r="${ref}" t="inlineStr"><is><t></t></is></c>`;
        }
        if (typeof val === 'number' && Number.isFinite(val)) {
          const styleId = Number.isInteger(val) && Math.abs(val) >= 1000 ? '2' : '0';
          return `<c r="${ref}" s="${styleId}"><v>${val}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(val))}</t></is></c>`;
      })
      .join('');
    allRows.push(`<row r="${excelRow}">${cellsXml}</row>`);
  });

  const lastCol = colIndexToLetter(Math.max(0, sheet.headers.length - 1));
  const lastRow = sheet.rows.length + 1;

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<dimension ref="A1:${lastCol}${lastRow}"/>` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    colsXml +
    `<sheetData>${allRows.join('')}</sheetData>` +
    `</worksheet>`
  );
}

function createZipUint8Array(files: Array<{ name: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const checksum = crc32(dataBytes);

    // Local file header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // store (no compression)
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0x5821, true); // mod date
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    // Central directory header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5821, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    output.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    output.set(part, pos);
    pos += part.length;
  }
  output.set(eocd, pos);
  return output;
}

function buildXlsxBytes(sheets: SheetSpec[]): Uint8Array {
  const safeSheets = sheets.map((s, idx) => ({
    ...s,
    name: sanitizeSheetName(s.name || `Sheet ${idx + 1}`),
  }));

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    safeSheets
      .map(
        (_s, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join('') +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>` +
    safeSheets
      .map(
        (s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
      )
      .join('') +
    `</sheets>` +
    `</workbook>`;

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    safeSheets
      .map(
        (_s, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      )
      .join('') +
    `<Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="2">` +
    `<font><sz val="10"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
    `</fonts>` +
    `<fills count="3">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/><bgColor indexed="64"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="3">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
    `<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
    `</cellXfs>` +
    `</styleSheet>`;

  const entries: Array<{ name: string; content: string }> = [
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/styles.xml', content: stylesXml },
  ];

  safeSheets.forEach((s, idx) => {
    entries.push({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      content: buildWorksheetXml(s),
    });
  });

  return createZipUint8Array(entries);
}

export function buildTeamExcelWorkbookBlob(payload: TeamReportExportPayload): Blob {
  const sheets: SheetSpec[] = [
    {
      name: 'Executive Summary',
      headers: ['Metric / Section', 'Value'],
      colWidths: [34, 42],
      rows: [
        ['Company', 'Bingwa Wa Magari Used — Magomeni, Dar es Salaam'],
        ['Report Title', payload.reportTitle],
        ['Report Period', payload.periodLabel],
        ['Filter Scope', payload.scopeLabel],
        ['Prepared By', payload.generatedBy],
        ['Generated At', payload.generatedAtLabel],
        ['', ''],
        ['Total Staff Included', payload.totals.totalStaff],
        ['Sales Agents Included', payload.totals.salesAgentsCount],
        ['Verified Attendance Entries', payload.totals.attendanceEntries],
        ['Deals Handled (Pipeline)', payload.totals.totalDeals],
        ['Total Sales Recorded', payload.totals.totalSalesCount],
        ['Total Sales Value (TZS)', payload.totals.totalSalesValueTzs],
        ['Total Cash Collected (TZS)', payload.totals.totalCollectedTzs],
        ['Lipa Polepole Balance Due (TZS)', payload.totals.totalBalanceTzs],
        ['Total Activity Logs', payload.totals.totalActivities],
      ],
    },
    {
      name: 'Sales Agents Report',
      headers: [
        'Sales Agent',
        'Desk / Label',
        'Office',
        'Phone',
        'Status',
        'Days Present',
        'Late Days',
        'Leads Assigned',
        'Deals Handled',
        'Deals Closed',
        'Sales Count',
        'Total Sales (TZS)',
        'Collected (TZS)',
        'Balance Due (TZS)',
        'Activities Logged',
        'Latest Activity',
      ],
      rows: payload.salesAgentRows.map((r) => [
        r.fullName,
        r.deskLabel,
        r.officeName,
        r.phone,
        r.status,
        r.daysPresent,
        r.lateDays,
        r.leadsAssigned,
        r.dealsHandled,
        r.dealsClosed,
        r.salesCount,
        r.totalSalesTzs,
        r.totalCollectedTzs,
        r.outstandingBalanceTzs,
        r.activityCount,
        r.latestActivity,
      ]),
    },
    {
      name: 'All Users Full Report',
      headers: [
        'Staff Full Name',
        'Role',
        'Department',
        'Office',
        'Phone',
        'Status',
        'Days Present',
        'Late Days',
        'Deals Handled',
        'Sales Count',
        'Sales Value (TZS)',
        'Collected (TZS)',
        'Balance Due (TZS)',
        'Activity Entries',
        'Latest Activity',
      ],
      rows: payload.allUserRows.map((r) => [
        r.fullName,
        r.roleName,
        r.department,
        r.officeName,
        r.phone,
        r.status,
        r.daysPresent,
        r.lateDays,
        r.dealsHandled,
        r.salesCount,
        r.totalSalesTzs,
        r.totalCollectedTzs,
        r.outstandingBalanceTzs,
        r.activityCount,
        r.latestActivity,
      ]),
    },
    {
      name: 'Sales & Lipa Polepole',
      headers: [
        'Date',
        'Sales Agent',
        'Client Name',
        'Client Phone',
        'Vehicle',
        'Reg No',
        'Payment Plan',
        'Total Price (TZS)',
        'Paid (TZS)',
        'Balance (TZS)',
        'Approval',
        'Next Due Date',
      ],
      rows: payload.saleRows.map((s) => [
        s.date,
        s.agentName,
        s.clientName,
        s.clientPhone,
        s.vehicleLabel,
        s.regNumber,
        formatPaymentPlanLabel(s.paymentPlan),
        s.totalPriceTzs,
        s.paidTzs,
        s.balanceTzs,
        s.approvalStatus,
        s.nextDueDate || '-',
      ]),
    },
    {
      name: 'Attendance & Deals',
      headers: [
        'Type',
        'Date',
        'Staff / Agent',
        'Role / Deal Type',
        'Office / Client',
        'Detail 1 (Check-In / Vehicle)',
        'Detail 2 (Check-Out / Stage)',
        'Status / Quoted TZS',
      ],
      rows: [
        ...payload.attendanceRows.map((a) => [
          'Attendance',
          a.date,
          a.staffName,
          a.roleName,
          a.officeName,
          a.checkInTime || '-',
          a.checkOutTime || 'Active',
          `${a.status} (${a.method})`,
        ]),
        ...payload.dealRows.map((d) => [
          'Deal Pipeline',
          d.date,
          d.agentName,
          d.dealType,
          d.clientName,
          d.vehicleText,
          d.stage,
          d.quotedPriceTzs,
        ]),
      ],
    },
  ];

  const xlsxBytes = buildXlsxBytes(sheets);
  return new Blob([xlsxBytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function downloadTeamExcelWorkbook(payload: TeamReportExportPayload): string {
  const filename = `Bingwa_Full_Team_Report_${payload.dateSlug}.xlsx`;
  const blob = buildTeamExcelWorkbookBlob(payload);
  triggerBlobDownload(blob, filename);
  return filename;
}

/* ============================================================================
 * 2. SEND EXCEL REPORT TO BOSS PERSONAL WHATSAPP
 * ============================================================================ */

export function normalizeWhatsAppPhone(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 10) {
    return `255${digits.slice(1)}`;
  }
  if (digits.startsWith('255')) return digits;
  if (digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))) {
    return `255${digits}`;
  }
  return digits;
}

export function buildBossWhatsAppSummaryText(
  payload: TeamReportExportPayload,
  excelFilename: string
): string {
  const topAgents = [...payload.salesAgentRows]
    .sort((a, b) => b.totalSalesTzs - a.totalSalesTzs || b.dealsHandled - a.dealsHandled)
    .slice(0, 6);

  const lines: string[] = [
    `*BINGWA WA MAGARI USED — FULL TEAM REPORT*`,
    `Period: ${payload.periodLabel}`,
    `Prepared By: ${payload.generatedBy}`,
    `Date: ${payload.generatedAtLabel}`,
    ``,
    `*EXECUTIVE SUMMARY*`,
    `• Staff Covered: ${payload.totals.totalStaff} (Sales Agents: ${payload.totals.salesAgentsCount})`,
    `• Attendance Logs: ${payload.totals.attendanceEntries}`,
    `• Deals Handled: ${payload.totals.totalDeals}`,
    `• Total Sales: ${payload.totals.totalSalesCount} (${formatTzs(payload.totals.totalSalesValueTzs)})`,
    `• Collected: ${formatTzs(payload.totals.totalCollectedTzs)}`,
    `• Lipa Polepole Balance: ${formatTzs(payload.totals.totalBalanceTzs)}`,
  ];

  if (topAgents.length > 0) {
    lines.push(``, `*SALES AGENTS SNAPSHOT*`);
    for (const a of topAgents) {
      lines.push(
        `• ${a.fullName}: ${a.salesCount} sales (${formatTzs(a.totalSalesTzs)}), ${a.dealsHandled} deals, ${a.daysPresent}d present`
      );
    }
  }

  lines.push(
    ``,
    `Excel Report File: ${excelFilename}`,
    `_(Attached / ready to attach in this personal WhatsApp chat)_`
  );
  return lines.join('\n');
}

export async function sendTeamExcelToBossWhatsApp(
  payload: TeamReportExportPayload,
  bossPhoneRaw: string,
  preferNativeFileShare = false
): Promise<{ ok: boolean; mode: 'native_share' | 'whatsapp_download'; filename: string; message: string }> {
  const filename = `Bingwa_Full_Team_Report_${payload.dateSlug}.xlsx`;
  const blob = buildTeamExcelWorkbookBlob(payload);
  const summaryText = buildBossWhatsAppSummaryText(payload, filename);

  // Mobile / OS native file share (lets user tap WhatsApp -> Boss directly with .xlsx attached)
  if (preferNativeFileShare && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], filename, {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const navWithCanShare = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };
      if (!navWithCanShare.canShare || navWithCanShare.canShare({ files: [file] })) {
        await navigator.share({
          title: `Bingwa Full Team Report (${payload.periodLabel})`,
          text: summaryText,
          files: [file],
        });
        return {
          ok: true,
          mode: 'native_share',
          filename,
          message: `Shared ${filename} directly via device share sheet.`,
        };
      }
    } catch {
      // User dismissed or OS denied share — fall through to direct download + wa.me
    }
  }

  // Always download the genuine .xlsx file cleanly and open Boss's personal WhatsApp chat
  triggerBlobDownload(blob, filename);

  const normalizedPhone = normalizeWhatsAppPhone(bossPhoneRaw);
  const encodedMsg = encodeURIComponent(summaryText);
  const waUrl = normalizedPhone
    ? `https://wa.me/${normalizedPhone}?text=${encodedMsg}`
    : `https://wa.me/?text=${encodedMsg}`;

  window.open(waUrl, '_blank', 'noopener,noreferrer');

  return {
    ok: true,
    mode: 'whatsapp_download',
    filename,
    message: normalizedPhone
      ? `Excel file (${filename}) downloaded & Boss personal WhatsApp opened. Attach the Excel file in the chat.`
      : `Excel file (${filename}) downloaded & WhatsApp opened. Select Boss contact and attach the Excel file.`,
  };
}

/* ============================================================================
 * 3. ZERO-DEPENDENCY MULTI-PAGE BINARY A4 PDF GENERATOR
 * ============================================================================ */

function sanitizePdfText(raw: string): string {
  return String(raw || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replaceAll('\\', '\\\\')
    .replaceAll('(', '\\(')
    .replaceAll(')', '\\)');
}

function truncateText(raw: string, maxChars: number): string {
  const clean = String(raw || '').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 2))}..`;
}

export function downloadTeamReportPdf(payload: TeamReportExportPayload): string {
  const PAGE_W = 595; // A4 Portrait points
  const PAGE_H = 842;
  const MARGIN = 36;
  const pages: string[][] = [];
  let cmds: string[] = [];
  let y = PAGE_H - MARGIN;

  const startNewPage = (isFirst: boolean) => {
    if (cmds.length > 0) pages.push(cmds);
    cmds = [];
    // Top navy banner
    const headerH = isFirst ? 62 : 34;
    cmds.push(`0.059 0.090 0.165 rg`);
    cmds.push(`0 ${PAGE_H - headerH} ${PAGE_W} ${headerH} re f`);
    cmds.push(`0.290 0.871 0.502 rg`);
    cmds.push(`0 ${PAGE_H - headerH - 3} ${PAGE_W} 3 re f`);
    cmds.push(`1 1 1 rg`);
    cmds.push(`BT /F2 ${isFirst ? 14 : 10} Tf ${MARGIN} ${PAGE_H - (isFirst ? 26 : 22)} Td (${sanitizePdfText('BINGWA WA MAGARI USED — TEAM & FULL USER REPORT')}) Tj ET`);
    if (isFirst) {
      cmds.push(`0.82 0.86 0.92 rg`);
      cmds.push(
        `BT /F1 8.5 Tf ${MARGIN} ${PAGE_H - 42} Td (${sanitizePdfText(
          `Period: ${payload.periodLabel}  |  Scope: ${payload.scopeLabel}  |  Prepared by: ${payload.generatedBy}`
        )}) Tj ET`
      );
      cmds.push(
        `BT /F1 8 Tf ${MARGIN} ${PAGE_H - 54} Td (${sanitizePdfText(
          `Generated: ${payload.generatedAtLabel || getTanzaniaIsoStamp()}  |  Magomeni, Dar es Salaam`
        )}) Tj ET`
      );
    }
    y = PAGE_H - headerH - 22;
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < 44) {
      startNewPage(false);
    }
  };

  const drawSectionHeading = (title: string) => {
    ensureSpace(34);
    cmds.push(`0.945 0.961 0.976 rg`);
    cmds.push(`${MARGIN} ${y - 16} ${PAGE_W - MARGIN * 2} 18 re f`);
    cmds.push(`0.059 0.090 0.165 rg`);
    cmds.push(`BT /F2 9.5 Tf ${MARGIN + 6} ${y - 11} Td (${sanitizePdfText(title)}) Tj ET`);
    y -= 26;
  };

  const drawTable = (
    columns: Array<{ label: string; x: number; maxChars: number }>,
    rows: string[][]
  ) => {
    const drawHeader = () => {
      cmds.push(`0.118 0.161 0.231 rg`);
      cmds.push(`${MARGIN} ${y - 14} ${PAGE_W - MARGIN * 2} 16 re f`);
      cmds.push(`1 1 1 rg`);
      for (const col of columns) {
        cmds.push(`BT /F2 7.5 Tf ${col.x} ${y - 10} Td (${sanitizePdfText(col.label)}) Tj ET`);
      }
      y -= 18;
    };

    ensureSpace(34);
    drawHeader();

    if (rows.length === 0) {
      cmds.push(`0.39 0.45 0.55 rg`);
      cmds.push(`BT /F1 8 Tf ${MARGIN + 6} ${y - 10} Td (No records in this period.) Tj ET`);
      y -= 18;
      return;
    }

    rows.forEach((cells, idx) => {
      if (y - 16 < 44) {
        startNewPage(false);
        drawHeader();
      }
      if (idx % 2 === 1) {
        cmds.push(`0.973 0.980 0.988 rg`);
        cmds.push(`${MARGIN} ${y - 12} ${PAGE_W - MARGIN * 2} 14 re f`);
      }
      cmds.push(`0.10 0.14 0.21 rg`);
      columns.forEach((col, cIdx) => {
        const text = truncateText(cells[cIdx] ?? '', col.maxChars);
        cmds.push(`BT /F1 7.3 Tf ${col.x} ${y - 9} Td (${sanitizePdfText(text)}) Tj ET`);
      });
      // Thin row divider
      cmds.push(`0.88 0.91 0.94 RG 0.4 w ${MARGIN} ${y - 13} m ${PAGE_W - MARGIN} ${y - 13} l S`);
      y -= 14;
    });
    y -= 10;
  };

  startNewPage(true);

  // Executive KPI Summary Box
  cmds.push(`0.941 0.992 0.957 rg`);
  cmds.push(`${MARGIN} ${y - 44} ${PAGE_W - MARGIN * 2} 46 re f`);
  cmds.push(`0.525 0.937 0.675 RG 0.8 w ${MARGIN} ${y - 44} ${PAGE_W - MARGIN * 2} 46 re S`);
  cmds.push(`0.078 0.325 0.176 rg`);
  cmds.push(
    `BT /F2 8.5 Tf ${MARGIN + 10} ${y - 15} Td (${sanitizePdfText(
      `Staff: ${payload.totals.totalStaff} (Sales Agents: ${payload.totals.salesAgentsCount})   |   Attendance Logs: ${payload.totals.attendanceEntries}   |   Deals: ${payload.totals.totalDeals}`
    )}) Tj ET`
  );
  cmds.push(
    `BT /F2 8.5 Tf ${MARGIN + 10} ${y - 31} Td (${sanitizePdfText(
      `Sales: ${payload.totals.totalSalesCount} (${formatTzs(payload.totals.totalSalesValueTzs)})   |   Collected: ${formatTzs(payload.totals.totalCollectedTzs)}   |   Balance: ${formatTzs(payload.totals.totalBalanceTzs)}`
    )}) Tj ET`
  );
  y -= 58;

  // Section 1: Sales Agents Performance
  drawSectionHeading('1. SALES AGENTS PERFORMANCE REPORT');
  drawTable(
    [
      { label: 'Sales Agent', x: MARGIN + 4, maxChars: 22 },
      { label: 'Office', x: MARGIN + 126, maxChars: 14 },
      { label: 'Days', x: MARGIN + 206, maxChars: 5 },
      { label: 'Deals', x: MARGIN + 236, maxChars: 6 },
      { label: 'Sales', x: MARGIN + 272, maxChars: 6 },
      { label: 'Sales Value', x: MARGIN + 308, maxChars: 15 },
      { label: 'Collected', x: MARGIN + 392, maxChars: 15 },
      { label: 'Balance', x: MARGIN + 470, maxChars: 13 },
    ],
    payload.salesAgentRows.map((r) => [
      r.fullName,
      r.officeName,
      String(r.daysPresent),
      String(r.dealsHandled),
      String(r.salesCount),
      formatTzs(r.totalSalesTzs),
      formatTzs(r.totalCollectedTzs),
      formatTzs(r.outstandingBalanceTzs),
    ])
  );

  // Section 2: All Users Full Report
  drawSectionHeading('2. FULL REPORT — ALL COMPANY USERS');
  drawTable(
    [
      { label: 'Staff Name', x: MARGIN + 4, maxChars: 21 },
      { label: 'Role', x: MARGIN + 122, maxChars: 16 },
      { label: 'Status', x: MARGIN + 214, maxChars: 9 },
      { label: 'Present', x: MARGIN + 266, maxChars: 6 },
      { label: 'Deals', x: MARGIN + 306, maxChars: 6 },
      { label: 'Sales', x: MARGIN + 344, maxChars: 6 },
      { label: 'Sales Value', x: MARGIN + 382, maxChars: 15 },
      { label: 'Logs', x: MARGIN + 472, maxChars: 6 },
    ],
    payload.allUserRows.map((r) => [
      r.fullName,
      r.roleName,
      r.status,
      String(r.daysPresent),
      String(r.dealsHandled),
      String(r.salesCount),
      formatTzs(r.totalSalesTzs),
      String(r.activityCount),
    ])
  );

  // Section 3: Sales & Lipa Polepole Register
  drawSectionHeading('3. SALES & LIPA POLEPOLE REGISTER');
  drawTable(
    [
      { label: 'Date', x: MARGIN + 4, maxChars: 10 },
      { label: 'Agent', x: MARGIN + 62, maxChars: 16 },
      { label: 'Client', x: MARGIN + 148, maxChars: 17 },
      { label: 'Vehicle', x: MARGIN + 240, maxChars: 18 },
      { label: 'Plan', x: MARGIN + 334, maxChars: 11 },
      { label: 'Total', x: MARGIN + 394, maxChars: 13 },
      { label: 'Paid', x: MARGIN + 462, maxChars: 13 },
    ],
    payload.saleRows.map((s) => [
      s.date,
      s.agentName,
      s.clientName,
      `${s.vehicleLabel} (${s.regNumber})`,
      formatPaymentPlanLabel(s.paymentPlan),
      formatTzs(s.totalPriceTzs),
      formatTzs(s.paidTzs),
    ])
  );

  if (cmds.length > 0) pages.push(cmds);

  // Add page numbers footer on every page
  const totalPages = pages.length;
  pages.forEach((pageCmds, i) => {
    pageCmds.push(`0.45 0.50 0.58 rg`);
    pageCmds.push(
      `BT /F1 7.5 Tf ${MARGIN} 20 Td (${sanitizePdfText(
        `Bingwa Wa Magari Used — Confidential Internal Report  |  Page ${i + 1} of ${totalPages}`
      )}) Tj ET`
    );
  });

  // Assemble clean PDF 1.4 objects
  const objects: string[] = [];
  const addObj = (body: string) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj(''); // 1
  const pagesId = addObj(''); // 2
  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  const pageIds: number[] = [];
  for (const pageCmds of pages) {
    const stream = pageCmds.join('\n');
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds
    .map((id) => `${id} 0 R`)
    .join(' ')}] >>`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  objects.forEach((obj, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

  const bytes = new TextEncoder().encode(pdf);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const filename = `Bingwa_Full_Team_Report_${payload.dateSlug}.pdf`;
  triggerBlobDownload(blob, filename);
  return filename;
}

/* ============================================================================
 * 4. CLEAN A4 PRINT PDF HELPER
 * ============================================================================ */

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function printTeamReportPdf(payload: TeamReportExportPayload): void {
  const popup = window.open('', '_blank', 'width=960,height=780');
  if (!popup) {
    window.print();
    return;
  }

  const agentRowsHtml = payload.salesAgentRows
    .map(
      (r) => `<tr>
        <td><strong>${escapeHtml(r.fullName)}</strong><br/><span class="muted">${escapeHtml(r.deskLabel || r.roleName)}</span></td>
        <td>${escapeHtml(r.officeName)}</td>
        <td class="num">${r.daysPresent}</td>
        <td class="num">${r.dealsHandled}</td>
        <td class="num">${r.salesCount}</td>
        <td class="num">${escapeHtml(formatTzs(r.totalSalesTzs))}</td>
        <td class="num">${escapeHtml(formatTzs(r.totalCollectedTzs))}</td>
        <td class="num">${escapeHtml(formatTzs(r.outstandingBalanceTzs))}</td>
      </tr>`
    )
    .join('');

  const allUsersRowsHtml = payload.allUserRows
    .map(
      (r) => `<tr>
        <td><strong>${escapeHtml(r.fullName)}</strong></td>
        <td>${escapeHtml(r.roleName)}</td>
        <td>${escapeHtml(r.department)}</td>
        <td>${escapeHtml(r.status)}</td>
        <td class="num">${r.daysPresent}</td>
        <td class="num">${r.dealsHandled}</td>
        <td class="num">${r.salesCount}</td>
        <td class="num">${escapeHtml(formatTzs(r.totalSalesTzs))}</td>
        <td class="num">${r.activityCount}</td>
      </tr>`
    )
    .join('');

  const salesRowsHtml = payload.saleRows
    .map(
      (s) => `<tr>
        <td>${escapeHtml(formatReadableDate(s.date))}</td>
        <td>${escapeHtml(s.agentName)}</td>
        <td>${escapeHtml(s.clientName)}</td>
        <td>${escapeHtml(s.vehicleLabel)} (${escapeHtml(s.regNumber)})</td>
        <td>${escapeHtml(formatPaymentPlanLabel(s.paymentPlan))}</td>
        <td class="num">${escapeHtml(formatTzs(s.totalPriceTzs))}</td>
        <td class="num">${escapeHtml(formatTzs(s.paidTzs))}</td>
        <td class="num">${escapeHtml(formatTzs(s.balanceTzs))}</td>
      </tr>`
    )
    .join('');

  popup.document.open();
  popup.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(payload.reportTitle)} — Bingwa Wa Magari Used</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: Arial, Helvetica, sans-serif; color: #0F172A; margin: 0; font-size: 11px; line-height: 1.4; }
    .banner { background: #0F172A; color: #FFFFFF; padding: 14px 18px; border-bottom: 4px solid #4ADE80; border-radius: 8px 8px 0 0; }
    .banner h1 { margin: 0; font-size: 16px; letter-spacing: 0.4px; }
    .banner p { margin: 4px 0 0; font-size: 10px; color: #CBD5E1; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 12px 0 16px; }
    .kpi { background: #F0FDF4; border: 1px solid #BBF7D0; border-radius: 6px; padding: 8px 10px; }
    .kpi .lbl { font-size: 9px; text-transform: uppercase; color: #166534; font-weight: 700; }
    .kpi .val { font-size: 13px; font-weight: 700; color: #052E16; margin-top: 2px; }
    h2 { font-size: 12px; text-transform: uppercase; background: #F1F5F9; padding: 6px 10px; border-left: 4px solid #22C55E; margin: 16px 0 8px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    th { background: #1E293B; color: #FFFFFF; text-align: left; padding: 6px 7px; font-size: 9.5px; }
    td { border-bottom: 1px solid #E2E8F0; padding: 5px 7px; font-size: 10px; vertical-align: top; }
    tr:nth-child(even) td { background: #F8FAFC; }
    .num { text-align: right; white-space: nowrap; }
    .muted { color: #64748B; font-size: 9px; }
    .footer { margin-top: 18px; border-top: 1px solid #CBD5E1; padding-top: 8px; font-size: 9.5px; color: #64748B; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="banner">
    <h1>BINGWA WA MAGARI USED — ${escapeHtml(payload.reportTitle.toUpperCase())}</h1>
    <p>Period: ${escapeHtml(payload.periodLabel)} • Scope: ${escapeHtml(payload.scopeLabel)} • Prepared by: ${escapeHtml(payload.generatedBy)} • ${escapeHtml(payload.generatedAtLabel)}</p>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="lbl">All Staff / Sales Agents</div><div class="val">${payload.totals.totalStaff} / ${payload.totals.salesAgentsCount}</div></div>
    <div class="kpi"><div class="lbl">Sales Value</div><div class="val">${escapeHtml(formatTzs(payload.totals.totalSalesValueTzs))}</div></div>
    <div class="kpi"><div class="lbl">Cash Collected</div><div class="val">${escapeHtml(formatTzs(payload.totals.totalCollectedTzs))}</div></div>
    <div class="kpi"><div class="lbl">Lipa Polepole Balance</div><div class="val">${escapeHtml(formatTzs(payload.totals.totalBalanceTzs))}</div></div>
  </div>
  <h2>1. Sales Agents Performance</h2>
  <table>
    <thead><tr><th>Sales Agent</th><th>Office</th><th class="num">Days</th><th class="num">Deals</th><th class="num">Sales</th><th class="num">Sales Value</th><th class="num">Collected</th><th class="num">Balance</th></tr></thead>
    <tbody>${agentRowsHtml || '<tr><td colspan="8">No sales agents found.</td></tr>'}</tbody>
  </table>
  <h2>2. Full Report — All Company Users</h2>
  <table>
    <thead><tr><th>Staff Name</th><th>Role</th><th>Department</th><th>Status</th><th class="num">Present</th><th class="num">Deals</th><th class="num">Sales</th><th class="num">Sales Value</th><th class="num">Activities</th></tr></thead>
    <tbody>${allUsersRowsHtml || '<tr><td colspan="9">No staff records found.</td></tr>'}</tbody>
  </table>
  <h2>3. Sales &amp; Lipa Polepole Register</h2>
  <table>
    <thead><tr><th>Date</th><th>Agent</th><th>Client</th><th>Vehicle</th><th>Plan</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Balance</th></tr></thead>
    <tbody>${salesRowsHtml || '<tr><td colspan="8">No sales recorded in this period.</td></tr>'}</tbody>
  </table>
  <div class="footer">
    <span>Bingwa Wa Magari Used • Magomeni, Dar es Salaam</span>
    <span>Read-Only Confidential Management Report</span>
  </div>
  <script>window.onload = function () { setTimeout(function () { window.print(); }, 250); };</script>
</body>
</html>`);
  popup.document.close();
}
