import { jsPDF } from 'jspdf';
import type {
  FundConfig,
  MonthlyPaymentOrderDestination,
  MonthlyPaymentOrderRow,
  MonthlyPaymentOrdersReport,
  PublicUser,
} from '../types/cooperative.ts';
import { buildSemanticDownloadFileName } from './fileNames.ts';
import { formatDateTime, round2 } from './format.ts';

export interface MonthlyPaymentOrdersPdfOptions {
  report: MonthlyPaymentOrdersReport;
  rows: MonthlyPaymentOrderRow[];
  isFiltered: boolean;
  filterLabel?: string;
  preparedBy: PublicUser | null;
}

type Rgb = [number, number, number];

// Site light emerald theme palette (aligned with AmanahLogo #047857)
const THEME = {
  emeraldDeep: [4, 120, 87] as Rgb, // #047857 — masthead, top table header, primary accent
  emeraldDark: [6, 78, 59] as Rgb, // #064E3B — high-contrast emerald ink
  emeraldForest: [6, 95, 70] as Rgb, // #065F46 — bar labels, section titles
  emeraldMid: [5, 150, 105] as Rgb, // #059669 — sub-header band, settled ink
  emeraldBright: [16, 185, 129] as Rgb, // #10B981 — crisp masthead bottom rule
  emeraldMintBorder: [167, 243, 208] as Rgb, // #A7F3D0 — bar & footer borders
  emeraldGridBorder: [209, 231, 221] as Rgb, // #D1E7DD — table grid hairlines
  emeraldTotalsBg: [209, 250, 229] as Rgb, // #D1FAE5 — totals footer row
  emeraldZebra: [240, 253, 244] as Rgb, // #F0FDF4 — alternating odd row fill
  emeraldTintBar: [236, 253, 245] as Rgb, // #ECFDF5 — central account bar fill
  emeraldHeaderText: [236, 253, 245] as Rgb, // #ECFDF5 — light text on emerald header
  emeraldSoftMeta: [209, 250, 229] as Rgb, // #D1FAE5 — muted light text on emerald header
  draftAmberText: [254, 240, 138] as Rgb, // #FEF08A — draft badge on emerald masthead
  white: [255, 255, 255] as Rgb,
  ink: [15, 23, 42] as Rgb,
  slate: [51, 65, 85] as Rgb,
  muted: [100, 116, 139] as Rgb,
  faint: [148, 163, 184] as Rgb,
  kpiBg: [249, 253, 251] as Rgb,
  p2pBlue: [3, 105, 161] as Rgb, // #0369A1
  splitAmber: [180, 83, 9] as Rgb, // #B45309
  reviewIndigo: [67, 56, 202] as Rgb, // #4338CA
  centralEmerald: [4, 120, 87] as Rgb, // #047857
} as const;

interface DetailSegmentLine {
  text: string;
  color: Rgb;
  bold?: boolean;
  italic?: boolean;
  fontSize?: number;
}

function formatFullMonthLabel(ym: string): string {
  const match = ym.match(/^(\d{4})-(\d{2})$/);
  if (!match) return ym;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function fmtAmount(amount: number, currency: FundConfig['currency'], showZeroAsDash = true): string {
  const rounded = round2(amount || 0);
  if (showZeroAsDash && rounded === 0) return '-';
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Math.abs(rounded));
  const sign = rounded < 0 ? '-' : '';
  return `${sign}${currency} ${formatted}`;
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 3))}...`;
}

function formatChannelLabel(channel?: string, provider?: string): string {
  const base = provider?.trim();
  if (base) return base;
  switch (channel) {
    case 'bank':
      return 'Bank Account';
    case 'mfs':
      return 'Mobile Banking';
    default:
      return 'Central Bank';
  }
}

function formatPayToMeta(row: MonthlyPaymentOrderRow): {
  primary: string;
  secondary?: string;
  color: Rgb;
} {
  if (row.status === 'settled') {
    return { primary: 'Settled', color: THEME.emeraldMid };
  }
  if (row.status === 'in_review') {
    return { primary: 'Verifying', secondary: 'P2P Sent', color: THEME.reviewIndigo };
  }
  if (row.route === 'split') {
    return { primary: 'Split', secondary: 'P2P + Central', color: THEME.splitAmber };
  }
  if (row.route === 'p2p') {
    return { primary: 'P2P', secondary: 'Direct', color: THEME.p2pBlue };
  }
  return { primary: 'Central', secondary: 'Bank A/C', color: THEME.centralEmerald };
}

function sanitizePdfText(value: string): string {
  // jsPDF core Helvetica does not render Bengali or certain Unicode arrows safely
  return value.replace(/\u2192/g, '->').replace(/\s+/g, ' ').trim();
}

function buildP2pHeaderLine(
  dest: MonthlyPaymentOrderDestination,
  currency: FundConfig['currency'],
  includeTypeTag: boolean
): string {
  const typeTag = includeTypeTag
    ? dest.paymentType === 'installment'
      ? ' [Installment]'
      : ' [Savings]'
    : '';
  const namePart = dest.recipientName ? ` (${dest.recipientName})` : '';
  const statusTag = dest.status === 'submitted' ? ' [Verifying]' : '';
  const partialTag = dest.isPartial ? ' [Partial]' : '';
  return sanitizePdfText(
    `P2P${typeTag}: ${fmtAmount(dest.amount, currency, false)} -> ${dest.recipientCode}${namePart}${partialTag}${statusTag}`
  );
}

function buildP2pSubMeta(dest: MonthlyPaymentOrderDestination): string {
  const parts: string[] = [];
  if (dest.provider) {
    parts.push(dest.provider);
  } else if (dest.channel === 'mfs') {
    parts.push('Mobile Banking');
  } else if (dest.channel === 'bank') {
    parts.push('Bank');
  }
  if (dest.accountMasked) parts.push(`A/C: ${dest.accountMasked}`);
  if (dest.billingMonths && dest.billingMonths.length > 0) {
    parts.push(`Months: ${dest.billingMonths.join(', ')}`);
  } else if (dest.installmentNumbers && dest.installmentNumbers.length > 0) {
    parts.push(`Installment #${dest.installmentNumbers.join(', #')}`);
  }
  return sanitizePdfText(parts.join(' · '));
}

function buildDetailLines(
  doc: jsPDF,
  row: MonthlyPaymentOrderRow,
  report: MonthlyPaymentOrdersReport,
  maxWidth: number
): DetailSegmentLine[] {
  const ccy = report.currency || 'BDT';
  const central = report.centralAccount;
  const lines: DetailSegmentLine[] = [];

  const pushWrapped = (
    rawText: string,
    color: Rgb,
    opts?: { bold?: boolean; italic?: boolean; fontSize?: number }
  ) => {
    const fontSize = opts?.fontSize ?? 6.8;
    const fontStyle = opts?.bold ? 'bold' : opts?.italic ? 'italic' : 'normal';
    doc.setFont('helvetica', fontStyle);
    doc.setFontSize(fontSize);
    const wrapped = doc.splitTextToSize(sanitizePdfText(rawText), maxWidth) as string[];
    wrapped.forEach((segment) => {
      lines.push({
        text: segment,
        color,
        bold: opts?.bold,
        italic: opts?.italic,
        fontSize,
      });
    });
  };

  if (row.status === 'settled') {
    pushWrapped(
      row.totalOrderBeforeP2p === 0
        ? 'Settled — No payment due for this month.'
        : 'Settled — Monthly order cleared.',
      THEME.emeraldMid,
      { bold: true, fontSize: 6.8 }
    );
    return lines;
  }

  if (row.status === 'in_review') {
    pushWrapped(
      `Under review — P2P transfer submitted (${fmtAmount(row.totalInFlightSubmitted, ccy, false)})`,
      THEME.reviewIndigo,
      { bold: true, fontSize: 6.8 }
    );
  }

  if (row.p2pDestinations.length > 0) {
    const distinctTypes = new Set(row.p2pDestinations.map((d) => d.paymentType));
    const includeTypeTag = distinctTypes.size > 1;

    row.p2pDestinations.forEach((dest) => {
      pushWrapped(buildP2pHeaderLine(dest, ccy, includeTypeTag), THEME.p2pBlue, {
        bold: true,
        fontSize: 6.75,
      });

      const meta = buildP2pSubMeta(dest);
      if (meta) {
        pushWrapped(`  ${meta}`, THEME.slate, { fontSize: 6.35 });
      }

      if (dest.note && dest.note.trim()) {
        pushWrapped(`  Note: ${dest.note.trim()}`, THEME.muted, {
          italic: true,
          fontSize: 6.25,
        });
      }
    });
  }

  if (row.totalCentralDue > 0) {
    const bankLabel = central
      ? formatChannelLabel(central.channel, central.bankOrProvider)
      : 'Central Bank Account';
    const accLabel = central?.accountNumber ? ` · A/C: ${central.accountNumber}` : '';
    pushWrapped(
      `Central: ${fmtAmount(row.totalCentralDue, ccy, false)} -> ${bankLabel}${accLabel}`,
      THEME.centralEmerald,
      { bold: true, fontSize: 6.75 }
    );
  }

  if (lines.length === 0) {
    pushWrapped('No payment instructions available.', THEME.muted, { fontSize: 6.6 });
  }

  return lines;
}

async function loadBrandLogoDataUrl(): Promise<string | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return null;
  }
  try {
    const res = await fetch('/brand-logo.png', { cache: 'force-cache' });
    if (!res.ok) return null;
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Logo image load failed'));
        el.src = objectUrl;
      });

      const size = 192;
      const radius = 34;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      ctx.beginPath();
      ctx.moveTo(radius, 0);
      ctx.lineTo(size - radius, 0);
      ctx.quadraticCurveTo(size, 0, size, radius);
      ctx.lineTo(size, size - radius);
      ctx.quadraticCurveTo(size, size, size - radius, size);
      ctx.lineTo(radius, size);
      ctx.quadraticCurveTo(0, size, 0, size - radius);
      ctx.lineTo(0, radius);
      ctx.quadraticCurveTo(0, 0, radius, 0);
      ctx.closePath();
      ctx.clip();

      ctx.drawImage(img, 0, 0, size, size);
      return canvas.toDataURL('image/png');
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

export async function exportMonthlyPaymentOrdersPdf({
  report,
  rows,
  isFiltered,
  filterLabel,
  preparedBy,
}: MonthlyPaymentOrdersPdfOptions): Promise<void> {
  const logoDataUrl = await loadBrandLogoDataUrl();

  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth(); // 841.89 pt
  const pageHeight = doc.internal.pageSize.getHeight(); // 595.28 pt
  const marginX = 28;
  const contentWidth = pageWidth - marginX * 2; // 785.89 pt
  const footerReserve = 34;

  const ccy = report.currency || 'BDT';
  const fullMonth = formatFullMonthLabel(report.month);
  const generatedAt = formatDateTime(new Date().toISOString());

  // Totals derived from the rows actually rendered in this PDF
  const totals = rows.reduce(
    (acc, r) => ({
      savingsDue: round2(acc.savingsDue + r.savingsDueBeforeP2p),
      kistiDue: round2(acc.kistiDue + r.kistiDueBeforeP2p),
      totalOrder: round2(acc.totalOrder + r.totalOrderBeforeP2p),
      p2pAssigned: round2(acc.p2pAssigned + r.totalP2pAssigned),
      centralDue: round2(acc.centralDue + r.totalCentralDue),
      settled: acc.settled + (r.status === 'settled' ? 1 : 0),
      inReview: acc.inReview + (r.status === 'in_review' ? 1 : 0),
      p2pCount: acc.p2pCount + (r.status === 'p2p_assigned' ? 1 : 0),
      splitCount: acc.splitCount + (r.status === 'split' ? 1 : 0),
      centralCount: acc.centralCount + (r.status === 'central_due' ? 1 : 0),
    }),
    {
      savingsDue: 0,
      kistiDue: 0,
      totalOrder: 0,
      p2pAssigned: 0,
      centralDue: 0,
      settled: 0,
      inReview: 0,
      p2pCount: 0,
      splitCount: 0,
      centralCount: 0,
    }
  );

  // Requested columns with grouped Total Payable (Savings | Installment | Total)
  // Exact widths sum to contentWidth (~785.89 pt)
  const wSn = 26;
  const wRef = 84;
  const wMember = report.privacyScoped ? 80 : 124;
  const wSavings = 64;
  const wInstallment = 66;
  const wTotal = 72;
  const wPayTo = 74;
  const wDetails = contentWidth - (wSn + wRef + wMember + wSavings + wInstallment + wTotal + wPayTo);

  const cols = [
    { key: 'sn', width: wSn, align: 'center' as const },
    { key: 'ref', width: wRef, align: 'left' as const },
    { key: 'member', width: wMember, align: 'left' as const },
    { key: 'savings', width: wSavings, align: 'right' as const },
    { key: 'installment', width: wInstallment, align: 'right' as const },
    { key: 'total', width: wTotal, align: 'right' as const },
    { key: 'payTo', width: wPayTo, align: 'center' as const },
    { key: 'details', width: wDetails, align: 'left' as const },
  ];

  const colX: number[] = [];
  let cursorX = marginX;
  for (const col of cols) {
    colX.push(cursorX);
    cursorX += col.width;
  }

  let y = 22;

  // Emerald Institutional Masthead with Logo (rounded top corners, flat bottom with emerald accent bar)
  const mastheadH = 58;
  doc.setFillColor(...THEME.emeraldDeep);
  doc.roundedRect(marginX, y, contentWidth, mastheadH - 2, 4.5, 4.5, 'F');
  doc.rect(marginX, y + mastheadH - 10, contentWidth, 8, 'F');

  // Crisp bright emerald bottom accent rule
  doc.setFillColor(...THEME.emeraldBright);
  doc.rect(marginX, y + mastheadH - 2.5, contentWidth, 2.5, 'F');

  const textStartX = logoDataUrl ? marginX + 60 : marginX + 14;
  if (logoDataUrl) {
    // Subtle crisp frame around logo
    doc.setFillColor(...THEME.white);
    doc.roundedRect(marginX + 11, y + 8.5, 41, 41, 6, 6, 'F');
    doc.addImage(logoDataUrl, 'PNG', marginX + 12.5, y + 10, 38, 38);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(...THEME.white);
  doc.text(truncateText(report.fundName, 50), textStartX, y + 23);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...THEME.emeraldSoftMeta);
  doc.text('MONTHLY PAYMENT ORDERS SCHEDULE', textStartX, y + 36);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(...THEME.emeraldHeaderText);
  const scopeNote = isFiltered
    ? `Filtered: ${truncateText(filterLabel || `${rows.length} rows`, 40)}`
    : `${report.summary.totalMembers} active member${report.summary.totalMembers === 1 ? '' : 's'}`;
  doc.text(`Period: ${fullMonth} (${report.month})  |  ${scopeNote}`, textStartX, y + 48);

  // Right-side status & issuance metadata
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  if (report.issued) {
    doc.setTextColor(...THEME.emeraldMintBorder);
    doc.text(
      `OFFICIAL ISSUED SCHEDULE · REV ${report.issuedMeta?.version ?? 1}`,
      pageWidth - marginX - 13,
      y + 23,
      { align: 'right' }
    );
  } else {
    doc.setTextColor(...THEME.draftAmberText);
    doc.text('DRAFT PREVIEW (NOT YET ISSUED)', pageWidth - marginX - 13, y + 23, {
      align: 'right',
    });
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(...THEME.emeraldHeaderText);
  const issuerLine =
    report.issued && report.issuedMeta
      ? `Issued by: ${report.issuedMeta.issuedByCode}  |  ${formatDateTime(report.issuedMeta.updatedAt || report.issuedMeta.issuedAt)}`
      : preparedBy
        ? `Viewed by: ${preparedBy.memberCode}  |  ${generatedAt}`
        : `Generated: ${generatedAt}`;
  doc.text(issuerLine, pageWidth - marginX - 13, y + 36, { align: 'right' });

  doc.setFontSize(6.8);
  doc.setTextColor(...THEME.emeraldSoftMeta);
  doc.text(
    report.privacyScoped
      ? 'Member ID privacy mode enabled'
      : 'Authorized Accounts / Admin ledger copy',
    pageWidth - marginX - 13,
    y + 48,
    { align: 'right' }
  );

  y += mastheadH + 7;

  // Central Bank Account Reference Bar
  const central = report.centralAccount;
  const barH = 22;
  doc.setFillColor(...THEME.emeraldTintBar);
  doc.setDrawColor(...THEME.emeraldMintBorder);
  doc.setLineWidth(0.7);
  doc.roundedRect(marginX, y, contentWidth, barH, 3.5, 3.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(...THEME.emeraldForest);
  doc.text('CENTRAL BANK ACCOUNT:', marginX + 9, y + 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...THEME.emeraldDark);
  const centralParts = central
    ? [
        formatChannelLabel(central.channel, central.bankOrProvider),
        central.accountName ? `A/C Name: ${central.accountName}` : '',
        central.accountNumber ? `A/C No: ${central.accountNumber}` : '',
        central.branch ? `Branch: ${central.branch}` : '',
        central.routingNumber ? `Routing: ${central.routingNumber}` : '',
      ].filter(Boolean)
    : ['Not configured yet — please contact the Accounts Committee'];
  doc.text(truncateText(centralParts.join('   |   '), 128), marginX + 114, y + 14);

  y += barH + 6;

  // 4-Column Light Emerald KPI Summary Strip
  const kpiHeight = 44;
  doc.setFillColor(...THEME.kpiBg);
  doc.setDrawColor(...THEME.emeraldGridBorder);
  doc.setLineWidth(0.7);
  doc.roundedRect(marginX, y, contentWidth, kpiHeight, 3.5, 3.5, 'FD');

  const kpiItems = [
    {
      label: isFiltered ? 'Filtered Total Payable' : 'Total Payable Volume',
      value: fmtAmount(totals.totalOrder, ccy, false),
      sub: `Savings: ${fmtAmount(totals.savingsDue, ccy, false)}  ·  Installment: ${fmtAmount(totals.kistiDue, ccy, false)}`,
      accent: THEME.emeraldDark,
    },
    {
      label: 'Payable to Central Bank',
      value: fmtAmount(totals.centralDue, ccy, false),
      sub: `${totals.centralCount} Central only  ·  ${totals.splitCount} Split orders`,
      accent: THEME.emeraldDeep,
    },
    {
      label: 'Routed via P2P',
      value: fmtAmount(totals.p2pAssigned, ccy, false),
      sub: `${totals.p2pCount} P2P only  ·  ${totals.splitCount} Split orders`,
      accent: THEME.p2pBlue,
    },
    {
      label: 'Settlement Progress',
      value: `${totals.settled} / ${rows.length} Settled`,
      sub: `Verifying: ${totals.inReview}  ·  Open: ${rows.length - totals.settled - totals.inReview}`,
      accent: THEME.emeraldMid,
    },
  ];

  const kpiWidth = contentWidth / 4;
  kpiItems.forEach((item, idx) => {
    const kx = marginX + idx * kpiWidth;
    if (idx > 0) {
      doc.setDrawColor(...THEME.emeraldGridBorder);
      doc.setLineWidth(0.55);
      doc.line(kx, y + 7, kx, y + kpiHeight - 7);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...THEME.emeraldForest);
    doc.text(item.label.toUpperCase(), kx + 10, y + 13);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...item.accent);
    doc.text(item.value, kx + 10, y + 27.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...THEME.slate);
    doc.text(truncateText(item.sub, 50), kx + 10, y + 38);
  });

  y += kpiHeight + 9;

  // Repeating 2-Tier Emerald Grouped Table Header
  const drawTableHeader = (topY: number): number => {
    const topBandH = 15;
    const subBandH = 16;
    const headerH = topBandH + subBandH;

    // Base fill in deep emerald
    doc.setFillColor(...THEME.emeraldDeep);
    doc.rect(marginX, topY, contentWidth, headerH, 'F');

    // Sub-header tint band for the 3 Total Payable sub-columns
    const payableGroupX = colX[3];
    const payableGroupW = wSavings + wInstallment + wTotal;
    doc.setFillColor(...THEME.emeraldMid);
    doc.rect(payableGroupX, topY + topBandH, payableGroupW, subBandH, 'F');

    // Thin horizontal separator inside Total Payable group
    doc.setDrawColor(...THEME.emeraldMintBorder);
    doc.setLineWidth(0.45);
    doc.line(payableGroupX, topY + topBandH, payableGroupX + payableGroupW, topY + topBandH);

    // Subtle vertical dividers between top-level column groups
    doc.setDrawColor(6, 95, 70);
    doc.setLineWidth(0.55);
    [1, 2, 3, 6, 7].forEach((ci) => {
      doc.line(colX[ci], topY, colX[ci], topY + headerH);
    });
    // Vertical dividers inside Total Payable sub-columns
    doc.setDrawColor(16, 185, 129);
    doc.setLineWidth(0.4);
    [4, 5].forEach((ci) => {
      doc.line(colX[ci], topY + topBandH, colX[ci], topY + headerH);
    });

    // Outer bottom border of header
    doc.setDrawColor(...THEME.emeraldDark);
    doc.setLineWidth(0.75);
    doc.line(marginX, topY + headerH, marginX + contentWidth, topY + headerH);

    // Rowspan-2 column labels centered vertically
    const midY = topY + headerH / 2 + 2.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(...THEME.white);

    doc.text('SN', colX[0] + wSn / 2, midY, { align: 'center' });
    doc.text('Order Ref', colX[1] + 5, midY);
    doc.text('Member', colX[2] + 5, midY);
    doc.text('Pay To', colX[6] + wPayTo / 2, midY, { align: 'center' });
    doc.text('Central / P2P Amount & Details', colX[7] + 6, midY);

    // Grouped Total Payable top label
    doc.setFontSize(7);
    doc.setTextColor(...THEME.emeraldHeaderText);
    doc.text('Total Payable', payableGroupX + payableGroupW / 2, topY + 10.5, {
      align: 'center',
    });

    // Sub-header labels
    const subTextY = topY + topBandH + 11;
    doc.setFontSize(6.55);
    doc.setTextColor(...THEME.white);
    doc.text('Savings', colX[3] + wSavings - 5, subTextY, { align: 'right' });
    doc.text('Installment', colX[4] + wInstallment - 5, subTextY, { align: 'right' });
    doc.text('Total', colX[5] + wTotal - 5, subTextY, { align: 'right' });

    return topY + headerH;
  };

  const ensureRowSpace = (neededHeight: number) => {
    if (y + neededHeight <= pageHeight - footerReserve) return;
    doc.addPage();
    y = 22;

    // Slim emerald continuation header
    doc.setFillColor(...THEME.emeraldTintBar);
    doc.setDrawColor(...THEME.emeraldMintBorder);
    doc.setLineWidth(0.6);
    doc.roundedRect(marginX, y, contentWidth, 24, 3, 3, 'FD');

    const contTextX = logoDataUrl ? marginX + 30 : marginX + 10;
    if (logoDataUrl) {
      doc.addImage(logoDataUrl, 'PNG', marginX + 7, y + 3, 18, 18);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...THEME.emeraldDark);
    doc.text(
      `${truncateText(report.fundName, 48)} — Monthly Payment Orders (${fullMonth})`,
      contTextX,
      y + 15
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...THEME.emeraldForest);
    doc.text('Continued', pageWidth - marginX - 10, y + 15, { align: 'right' });

    y += 30;
    y = drawTableHeader(y);
  };

  y = drawTableHeader(y);

  // Table Body with crisp alternating emerald-tinted rows & dynamic height wrapping
  if (rows.length === 0) {
    ensureRowSpace(30);
    doc.setFillColor(...THEME.white);
    doc.setDrawColor(...THEME.emeraldGridBorder);
    doc.setLineWidth(0.5);
    doc.rect(marginX, y, contentWidth, 28, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...THEME.muted);
    doc.text(
      'No payment orders match the active filters for this month.',
      marginX + contentWidth / 2,
      y + 17,
      { align: 'center' }
    );
    y += 28;
  } else {
    rows.forEach((row, index) => {
      const detailLines = buildDetailLines(doc, row, report, wDetails - 12);
      const memberNameLines: string[] =
        !report.privacyScoped && row.memberName
          ? (() => {
              doc.setFont('helvetica', 'normal');
              doc.setFontSize(6.5);
              return doc.splitTextToSize(sanitizePdfText(row.memberName), wMember - 10) as string[];
            })()
          : [];
      const memberLineCount = 1 + Math.min(memberNameLines.length, 2);
      const payToMeta = formatPayToMeta(row);
      const payToLineCount = payToMeta.secondary ? 2 : 1;
      const savingsSubCount = row.savingsDueMonthsCount > 1 ? 2 : 1;
      const kistiSubCount = row.kistiDueCount > 1 ? 2 : 1;

      const detailLineHeight = 9.2;
      const detailBlockH = detailLines.length * detailLineHeight;
      const sideMinH =
        Math.max(memberLineCount, payToLineCount, savingsSubCount, kistiSubCount) * 9.2;
      const rowH = Math.max(25, Math.max(detailBlockH, sideMinH) + 10);

      ensureRowSpace(rowH);

      // Alternating white / soft emerald zebra fill
      const rowBg = index % 2 === 1 ? THEME.emeraldZebra : THEME.white;
      doc.setFillColor(...rowBg);
      doc.rect(marginX, y, contentWidth, rowH, 'F');

      // Subtle emerald hairline grid
      doc.setDrawColor(...THEME.emeraldGridBorder);
      doc.setLineWidth(0.45);
      doc.line(marginX, y + rowH, marginX + contentWidth, y + rowH);
      doc.line(marginX, y, marginX, y + rowH);
      doc.line(marginX + contentWidth, y, marginX + contentWidth, y + rowH);
      for (let i = 1; i < cols.length; i += 1) {
        doc.line(colX[i], y, colX[i], y + rowH);
      }

      const topTextY = y + 11.5;
      const singleLineCenterY = y + rowH / 2 + 2.4;

      // Col 0: SN
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(...THEME.muted);
      doc.text(String(index + 1), colX[0] + wSn / 2, singleLineCenterY, { align: 'center' });

      // Col 1: Order Ref
      doc.setFont('courier', 'bold');
      doc.setFontSize(6.6);
      doc.setTextColor(...THEME.ink);
      doc.text(row.orderRef, colX[1] + 5, singleLineCenterY);

      // Col 2: Member (ID + Name when authorized)
      if (memberNameLines.length > 0) {
        const displayNameLines = memberNameLines.slice(0, 2);
        const startY = y + (rowH - (1 + displayNameLines.length) * 9) / 2 + 7;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(...THEME.emeraldDark);
        doc.text(row.isCurrentUser ? `${row.memberCode} (You)` : row.memberCode, colX[2] + 5, startY);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.4);
        doc.setTextColor(...THEME.slate);
        displayNameLines.forEach((line, li) => {
          doc.text(line, colX[2] + 5, startY + (li + 1) * 8.6);
        });
      } else {
        doc.setFont('helvetica', row.isCurrentUser ? 'bold' : 'normal');
        doc.setFontSize(7.1);
        doc.setTextColor(...THEME.ink);
        doc.text(
          row.isCurrentUser ? `${row.memberCode} (You)` : row.memberCode,
          colX[2] + 5,
          singleLineCenterY
        );
      }

      // Col 3: Savings (under Total Payable)
      const savingsHasSub = row.savingsDueMonthsCount > 1;
      const savY = savingsHasSub ? y + rowH / 2 - 1 : singleLineCenterY;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.95);
      doc.setTextColor(...(row.savingsDueBeforeP2p > 0 ? THEME.ink : THEME.faint));
      doc.text(fmtAmount(row.savingsDueBeforeP2p, ccy), colX[3] + wSavings - 5, savY, {
        align: 'right',
      });
      if (savingsHasSub) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.9);
        doc.setTextColor(...THEME.muted);
        doc.text(`${row.savingsDueMonthsCount} months`, colX[3] + wSavings - 5, savY + 7.8, {
          align: 'right',
        });
      }

      // Col 4: Installment (under Total Payable)
      const kistiHasSub = row.kistiDueCount > 1;
      const kistiY = kistiHasSub ? y + rowH / 2 - 1 : singleLineCenterY;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.95);
      doc.setTextColor(...(row.kistiDueBeforeP2p > 0 ? THEME.ink : THEME.faint));
      doc.text(fmtAmount(row.kistiDueBeforeP2p, ccy), colX[4] + wInstallment - 5, kistiY, {
        align: 'right',
      });
      if (kistiHasSub) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.9);
        doc.setTextColor(...THEME.muted);
        doc.text(
          `${row.kistiDueCount} ${row.kistiDueCount === 1 ? 'installment' : 'installments'}`,
          colX[4] + wInstallment - 5,
          kistiY + 7.8,
          {
          align: 'right',
        });
      }

      // Col 5: Total Payable
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.1);
      doc.setTextColor(...(row.totalOrderBeforeP2p > 0 ? THEME.emeraldDark : THEME.faint));
      doc.text(fmtAmount(row.totalOrderBeforeP2p, ccy), colX[5] + wTotal - 5, singleLineCenterY, {
        align: 'right',
      });

      // Col 6: Pay To
      if (payToMeta.secondary) {
        const py = y + rowH / 2 - 0.8;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.8);
        doc.setTextColor(...payToMeta.color);
        doc.text(payToMeta.primary, colX[6] + wPayTo / 2, py, { align: 'center' });

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.95);
        doc.setTextColor(...THEME.muted);
        doc.text(payToMeta.secondary, colX[6] + wPayTo / 2, py + 7.8, { align: 'center' });
      } else {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.9);
        doc.setTextColor(...payToMeta.color);
        doc.text(payToMeta.primary, colX[6] + wPayTo / 2, singleLineCenterY, { align: 'center' });
      }

      // Col 7: Central / P2P Amount & Details (vertically centered inside dynamic rowH)
      const detailStartY =
        detailLines.length === 1
          ? singleLineCenterY
          : Math.max(topTextY, y + (rowH - detailBlockH) / 2 + 7);
      detailLines.forEach((dl, li) => {
        const fontStyle = dl.bold ? 'bold' : dl.italic ? 'italic' : 'normal';
        doc.setFont('helvetica', fontStyle);
        doc.setFontSize(dl.fontSize ?? 6.8);
        doc.setTextColor(...dl.color);
        doc.text(dl.text, colX[7] + 6, detailStartY + li * detailLineHeight);
      });

      y += rowH;
    });
  }

  // Emerald Totals Summary Row
  ensureRowSpace(30);
  const totH = 26;
  doc.setFillColor(...THEME.emeraldTotalsBg);
  doc.rect(marginX, y, contentWidth, totH, 'F');
  doc.setDrawColor(...THEME.emeraldDeep);
  doc.setLineWidth(1.05);
  doc.line(marginX, y, marginX + contentWidth, y);
  doc.setLineWidth(0.9);
  doc.line(marginX, y + totH, marginX + contentWidth, y + totH);
  doc.setDrawColor(...THEME.emeraldMintBorder);
  doc.setLineWidth(0.5);
  doc.line(marginX, y, marginX, y + totH);
  doc.line(marginX + contentWidth, y, marginX + contentWidth, y + totH);
  for (let i = 3; i < cols.length; i += 1) {
    doc.line(colX[i], y, colX[i], y + totH);
  }

  const totCenterY = y + totH / 2 + 2.4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(...THEME.emeraldDark);
  doc.text(`Total (${rows.length} member${rows.length === 1 ? '' : 's'})`, marginX + 8, totCenterY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.95);
  doc.setTextColor(...THEME.emeraldDark);
  doc.text(fmtAmount(totals.savingsDue, ccy, false), colX[3] + wSavings - 5, totCenterY, {
    align: 'right',
  });
  doc.text(fmtAmount(totals.kistiDue, ccy, false), colX[4] + wInstallment - 5, totCenterY, {
    align: 'right',
  });
  doc.setFontSize(7.2);
  doc.text(fmtAmount(totals.totalOrder, ccy, false), colX[5] + wTotal - 5, totCenterY, {
    align: 'right',
  });

  const settledPct = rows.length > 0 ? Math.round((totals.settled / rows.length) * 100) : 0;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.7);
  doc.setTextColor(...THEME.emeraldDeep);
  doc.text(`${settledPct}% Paid`, colX[6] + wPayTo / 2, totCenterY - 2, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.85);
  doc.setTextColor(...THEME.emeraldForest);
  doc.text(`${totals.settled}/${rows.length}`, colX[6] + wPayTo / 2, totCenterY + 6.2, {
    align: 'center',
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.75);
  doc.setTextColor(...THEME.emeraldDark);
  doc.text(
    `Central: ${fmtAmount(totals.centralDue, ccy, false)}   |   P2P: ${fmtAmount(totals.p2pAssigned, ccy, false)}`,
    colX[7] + 6,
    totCenterY - 2.4
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.05);
  doc.setTextColor(...THEME.emeraldForest);
  doc.text(
    `${totals.centralCount} Central · ${totals.p2pCount} P2P · ${totals.splitCount} Split · ${totals.inReview} Verifying · ${totals.settled} Settled`,
    colX[7] + 6,
    totCenterY + 6.2
  );

  y += totH + 16;

  // Institutional 3-Column Sign-off Block
  ensureRowSpace(56);
  const sigBoxW = (contentWidth - 40) / 3;
  const signatories = [
    {
      title: 'Prepared By',
      sub: preparedBy ? `Member ID: ${preparedBy.memberCode}` : 'Accounts Committee Secretary',
    },
    {
      title: 'Verified By',
      sub: 'Accounts Committee / Bank Holder',
    },
    {
      title: 'Approved By',
      sub: 'Cooperative Administrator / President',
    },
  ];

  signatories.forEach((sig, idx) => {
    const sx = marginX + idx * (sigBoxW + 20);
    doc.setDrawColor(...THEME.emeraldMintBorder);
    doc.setLineWidth(0.9);
    doc.line(sx, y + 26, sx + sigBoxW, y + 26);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(...THEME.emeraldForest);
    doc.text(sig.title, sx, y + 38);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.9);
    doc.setTextColor(...THEME.muted);
    doc.text(sig.sub, sx, y + 48);
  });

  // Page Footers across all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...THEME.emeraldMintBorder);
    doc.setLineWidth(0.65);
    doc.line(marginX, pageHeight - 24, marginX + contentWidth, pageHeight - 24);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...THEME.emeraldForest);
    doc.text(
      `${report.fundName}  ·  Monthly Payment Orders (${fullMonth})  ·  No advance savings orders included`,
      marginX,
      pageHeight - 13
    );

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...THEME.emeraldDeep);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 13, {
      align: 'right',
    });
  }

  doc.save(
    buildSemanticDownloadFileName({
      category: 'monthly-payment-orders',
      dateStamp: report.month,
      ext: 'pdf',
    })
  );
}
