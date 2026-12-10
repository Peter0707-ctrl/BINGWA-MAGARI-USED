/**
 * Pixel-exact A4 Invoice Renderer + Zero-Dependency Binary PDF Builder & Exact-Color Print Helper.
 * Produces an A4 PDF and print sheet matching the official Bingwa Wa Magari Used invoice layout.
 */

export interface InvoiceDocumentData {
  invoiceDate: string;
  invoiceNo: string;
  clientName: string;
  clientPhone: string;
  clientAddress: string;
  amountTzs: number;
  carName: string;
  chassisNo: string;
  year: string;
  color: string;
  extraDescription?: string;
}

const FIXED_COMPANY = {
  email: 'Email: bingwawamagariused.com',
  phone: 'Phone: +255 765 708 039',
  address: 'Address : Magomeni Dar es salaam',
  bankLine1: 'Bank NMB : Bingwa wa magari company limited',
  bankLine2: 'Bank Account : 24710050054',
  termsLine1: 'All payment should be done via payment method',
  termsLine2: 'provided',
} as const;

const COLORS = {
  navy: '#23263B',
  red: '#DC262F',
  body: '#1E2433',
  muted: '#334155',
  divider: '#CBD5E1',
  white: '#FFFFFF',
  headerText: '#E2E8F0',
} as const;

export function formatInvoiceAmount(amount: number): string {
  const safe = Math.max(0, Math.round(Number(amount) || 0));
  return safe.toLocaleString('en-US');
}

export function parseInvoiceAmountInput(raw: string): number {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return 0;
  const num = Number(digits);
  return Number.isFinite(num) ? Math.min(num, 999_999_999_999) : 0;
}

export function formatTodayInvoiceDate(date = new Date()): string {
  const months = [
    'JAN',
    'FEB',
    'MAR',
    'APR',
    'MAY',
    'JUN',
    'JUL',
    'AUG',
    'SEP',
    'OCT',
    'NOV',
    'DEC',
  ];
  const dd = String(date.getDate()).padStart(2, '0');
  const mmm = months[date.getMonth()];
  const yyyy = date.getFullYear();
  return `${dd} ${mmm} ${yyyy}`;
}

export function generateInvoiceNumber(date = new Date()): string {
  const yyyy = date.getFullYear();
  const rand = Math.floor(10000000 + Math.random() * 89999999);
  return `BWMU-${rand}-${yyyy}`;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxFontSize: number,
  minFontSize: number,
  weight: string,
  family: string
): number {
  let size = maxFontSize;
  while (size > minFontSize) {
    ctx.font = `${weight} ${size}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth) return size;
    size -= 2;
  }
  return minFontSize;
}

/**
 * Renders the exact A4 Bingwa Wa Magari Used invoice at crisp 200 DPI (1654 x 2339 px).
 */
export async function renderInvoiceToCanvas(
  data: InvoiceDocumentData
): Promise<HTMLCanvasElement> {
  const W = 1654;
  const H = 2339;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable.');

  const fontSans = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';
  const formattedAmt = formatInvoiceAmount(data.amountTzs);

  // 1. Pure white A4 background
  ctx.fillStyle = COLORS.white;
  ctx.fillRect(0, 0, W, H);

  // 2. Top Header: Left white logo box + Right dark navy contact block
  const headerH = 398;
  const logoColW = 478;
  ctx.fillStyle = COLORS.navy;
  ctx.fillRect(logoColW, 0, W - logoColW, headerH);

  // Draw official logo centered inside the white top-left box
  const logoImg = await loadImage('/bingwa-logo.png');
  if (logoImg) {
    const padX = 52;
    const padY = 58;
    const maxW = logoColW - padX * 2;
    const maxH = headerH - padY * 2;
    const scale = Math.min(maxW / logoImg.naturalWidth, maxH / logoImg.naturalHeight);
    const drawW = logoImg.naturalWidth * scale;
    const drawH = logoImg.naturalHeight * scale;
    const drawX = (logoColW - drawW) / 2;
    const drawY = (headerH - drawH) / 2;
    ctx.drawImage(logoImg, drawX, drawY, drawW, drawH);
  }

  // Right-aligned company contact lines inside navy header
  ctx.fillStyle = COLORS.headerText;
  ctx.font = `400 28px ${fontSans}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(FIXED_COMPANY.email, 1354, 192);
  ctx.fillText(FIXED_COMPANY.phone, 1354, 236);
  ctx.fillText(FIXED_COMPANY.address, 1354, 280);

  // Full-width crimson red bar under header
  ctx.fillStyle = COLORS.red;
  ctx.fillRect(0, headerH, W, 28);

  // 3. Title ("INVOICE") + Date Invoice / No Invoice block
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.navy;
  ctx.font = `800 84px ${fontSans}`;
  ctx.fillText('INVOICE', 175, 622);

  // Date & Invoice No on right
  ctx.textAlign = 'right';
  ctx.fillStyle = COLORS.muted;
  ctx.font = `400 26px ${fontSans}`;
  ctx.fillText((data.invoiceDate || '').trim() || formatTodayInvoiceDate(), 1244, 554);
  ctx.fillText((data.invoiceNo || '').trim() || 'BWMU-00000000-2026', 1244, 608);

  ctx.fillStyle = COLORS.navy;
  ctx.font = `700 28px ${fontSans}`;
  ctx.fillText('Date Invoice', 1490, 554);
  ctx.fillText('No Invoice', 1490, 608);

  // 4. Invoice To (Left) + Big Red TSH Banner flush to right edge
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.navy;
  ctx.font = `700 25px ${fontSans}`;
  ctx.fillText('Invoice To', 175, 754);

  const clientDisplay = (data.clientName || 'CLIENT NAME').trim().toUpperCase();
  const clientFont = fitFontSize(ctx, clientDisplay, 670, 44, 28, '800', fontSans);
  ctx.fillStyle = COLORS.red;
  ctx.font = `800 ${clientFont}px ${fontSans}`;
  ctx.fillText(clientDisplay, 175, 816);

  ctx.fillStyle = COLORS.muted;
  ctx.font = `400 27px ${fontSans}`;
  ctx.fillText(`Phone: ${(data.clientPhone || '').trim()}`, 175, 854);
  ctx.fillText(`Address : ${(data.clientAddress || '').trim()}`, 175, 892);

  // Big Red Banner flush to right edge
  const bannerX = 894;
  const bannerY = 648;
  const bannerW = W - bannerX;
  const bannerH = 260;
  ctx.fillStyle = COLORS.red;
  ctx.fillRect(bannerX, bannerY, bannerW, bannerH);

  const bannerText = `TSH: SH ${formattedAmt}`;
  const bannerFontSize = fitFontSize(ctx, bannerText, bannerW - 56, 62, 36, '800', fontSans);
  ctx.fillStyle = COLORS.white;
  ctx.font = `800 ${bannerFontSize}px ${fontSans}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(bannerText, bannerX + bannerW / 2, bannerY + bannerH / 2);

  // 5. Item Description Table
  const tableX = 162;
  const tableRight = 1492;
  const tableW = tableRight - tableX;
  const noColW = 158;
  const tblHeaderY = 1036;
  const tblHeaderH = 112;

  // Red "NO." header cell
  ctx.fillStyle = COLORS.red;
  ctx.fillRect(tableX, tblHeaderY, noColW, tblHeaderH);

  // Navy "ITEM DESCRIPTION" header cell
  ctx.fillStyle = COLORS.navy;
  ctx.fillRect(tableX + noColW, tblHeaderY, tableW - noColW, tblHeaderH);

  ctx.fillStyle = COLORS.white;
  ctx.font = `700 31px ${fontSans}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('NO.', tableX + noColW / 2, tblHeaderY + tblHeaderH / 2);

  ctx.textAlign = 'left';
  ctx.fillText('ITEM DESCRIPTION', tableX + noColW + 122, tblHeaderY + tblHeaderH / 2);

  // Rows
  const descX = tableX + noColW + 122;
  const drawDivider = (yPos: number) => {
    ctx.strokeStyle = COLORS.divider;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(tableX, yPos);
    ctx.lineTo(tableRight, yPos);
    ctx.stroke();
  };

  ctx.textBaseline = 'alphabetic';

  // Row 1: 01 | Car Name
  ctx.fillStyle = COLORS.red;
  ctx.font = `500 30px ${fontSans}`;
  ctx.textAlign = 'center';
  ctx.fillText('01', tableX + noColW / 2 - 12, 1218);

  ctx.fillStyle = COLORS.body;
  ctx.font = `400 31px ${fontSans}`;
  ctx.textAlign = 'left';
  ctx.fillText(`Car Name: ${(data.carName || '').trim()}`, descX, 1218);
  drawDivider(1250);

  // Row 2: Chassis No
  ctx.fillText(`Chassis No: ${(data.chassisNo || '').trim()}`, descX, 1314);
  drawDivider(1338);

  // Row 3: Year
  ctx.fillText(`Year: ${(data.year || '').trim()}`, descX, 1464);
  drawDivider(1488);

  // Row 4: Color
  ctx.fillText(`Color: ${(data.color || '').trim()}`, descX, 1544);
  if (data.extraDescription && data.extraDescription.trim()) {
    ctx.fillStyle = COLORS.muted;
    ctx.font = `400 26px ${fontSans}`;
    ctx.fillText(data.extraDescription.trim().slice(0, 80), descX, 1584);
  }
  drawDivider(1600);

  // 6. Bottom Section: Payment Info & Term & Conditions (Left) + AMOUNT Box & THANK YOU (Right)
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.navy;
  ctx.font = `700 34px ${fontSans}`;
  ctx.fillText('Payment Info', 165, 1862);

  ctx.fillStyle = COLORS.muted;
  ctx.font = `400 27px ${fontSans}`;
  ctx.fillText(FIXED_COMPANY.bankLine1, 165, 1922);
  ctx.fillText(FIXED_COMPANY.bankLine2, 165, 1966);

  ctx.fillStyle = COLORS.navy;
  ctx.font = `700 34px ${fontSans}`;
  ctx.fillText('Term & Conditions', 165, 2060);

  ctx.fillStyle = COLORS.muted;
  ctx.font = `400 27px ${fontSans}`;
  ctx.fillText(FIXED_COMPANY.termsLine1, 165, 2120);
  ctx.fillText(FIXED_COMPANY.termsLine2, 165, 2160);

  // Right AMOUNT split box
  const amtBoxX = 888;
  const amtBoxY = 1858;
  const amtLeftW = 224;
  const amtRightW = 388;
  const amtBoxH = 114;

  ctx.fillStyle = COLORS.red;
  ctx.fillRect(amtBoxX, amtBoxY, amtLeftW, amtBoxH);
  ctx.fillStyle = COLORS.navy;
  ctx.fillRect(amtBoxX + amtLeftW, amtBoxY, amtRightW, amtBoxH);

  ctx.fillStyle = COLORS.white;
  ctx.font = `700 28px ${fontSans}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('AMOUNT', amtBoxX + amtLeftW / 2, amtBoxY + amtBoxH / 2);

  const bottomAmtText = `Sh ${formattedAmt}`;
  const bottomAmtFont = fitFontSize(ctx, bottomAmtText, amtRightW - 36, 38, 24, '700', fontSans);
  ctx.font = `700 ${bottomAmtFont}px ${fontSans}`;
  ctx.fillText(bottomAmtText, amtBoxX + amtLeftW + amtRightW / 2, amtBoxY + amtBoxH / 2);

  // THANK YOU + vertical red bar
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'right';
  ctx.fillStyle = COLORS.navy;
  ctx.font = `300 62px ${fontSans}`;
  ctx.fillText('THANK YOU', 1456, 2164);

  ctx.fillStyle = COLORS.red;
  ctx.fillRect(1476, 2116, 16, 52);

  // 7. Bottom edge red bar
  ctx.fillStyle = COLORS.red;
  ctx.fillRect(0, H - 28, W, 28);

  return canvas;
}

/**
 * Wraps a JPEG byte array into a standards-compliant 1-page A4 PDF (%PDF-1.4) with zero external libraries.
 */
function buildA4PdfFromJpeg(jpegBytes: Uint8Array, imgW: number, imgH: number): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let bytePos = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    bytePos += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    bytePos += b.length;
  };

  pushStr('%PDF-1.4\n');
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Object 1: Catalog
  offsets.push(bytePos);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Object 2: Pages
  offsets.push(bytePos);
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // Object 3: A4 Page (595.28 x 841.89 pt)
  offsets.push(bytePos);
  pushStr(
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n'
  );

  // Object 4: Embedded JPEG Image XObject
  offsets.push(bytePos);
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  // Object 5: Page Content Stream drawing image full-bleed A4
  const contentStream = 'q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n';
  offsets.push(bytePos);
  pushStr(
    `5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
  );

  // Cross-reference table
  const xrefPos = bytePos;
  pushStr(`xref\n0 ${offsets.length}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i += 1) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`
  );

  const out = new Uint8Array(bytePos);
  let cursor = 0;
  for (const c of chunks) {
    out.set(c, cursor);
    cursor += c.length;
  }
  return out;
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function downloadInvoicePdf(data: InvoiceDocumentData): Promise<string> {
  const canvas = await renderInvoiceToCanvas(data);
  const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.95);
  const jpegBytes = dataUrlToBytes(jpegDataUrl);
  const pdfBytes = buildA4PdfFromJpeg(jpegBytes, canvas.width, canvas.height);

  const safeNo = (data.invoiceNo || 'Bingwa-Invoice')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-');
  const fileName = `Invoice-${safeNo}.pdf`;

  const blob = new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
  return fileName;
}

/**
 * Prints the exact pixel-identical rendered A4 invoice via an isolated iframe so
 * red banners, dark navy header, logo, and bottom bar print 100% faithfully even
 * if browser "Background graphics" is unchecked.
 */
export async function printInvoiceSheet(data: InvoiceDocumentData): Promise<void> {
  const canvas = await renderInvoiceToCanvas(data);
  const pngUrl = canvas.toDataURL('image/png');

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    window.print();
    return;
  }

  doc.open();
  doc.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Invoice ${data.invoiceNo || ''}</title>
    <style>
      @page { size: A4 portrait; margin: 0; }
      html, body { margin: 0; padding: 0; width: 210mm; height: 297mm; background: #fff; overflow: hidden; }
      img { display: block; width: 210mm; height: 297mm; object-fit: contain; }
    </style>
  </head>
  <body>
    <img id="inv-img" src="${pngUrl}" alt="Invoice" />
  </body>
</html>`);
  doc.close();

  const imgEl = doc.getElementById('inv-img') as HTMLImageElement | null;
  const trigger = () => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    window.setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 1500);
  };

  if (imgEl && !imgEl.complete) {
    imgEl.onload = trigger;
    imgEl.onerror = trigger;
  } else {
    window.setTimeout(trigger, 120);
  }
}
