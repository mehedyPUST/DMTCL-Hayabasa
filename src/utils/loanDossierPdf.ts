import { jsPDF } from 'jspdf';
import type {
  InstallmentItem,
  QardHasanRequest,
  ShuraCommitteeReviewEntry,
  SignedQardHasanApplicationDocument,
} from '../types/cooperative.ts';
import { generateAgreementQrDataUrl } from './agreementQr.ts';
import { buildSemanticDownloadFileName } from './fileNames.ts';
import { formatDateOnly, formatDateTime, formatMoney } from './format.ts';

export interface ShuraSeatMatrixRow {
  seatNumber: number;
  memberId?: string;
  memberName: string;
  memberCode: string;
  status: 'approve' | 'decline' | 'pending' | 'vacant';
  review?: ShuraCommitteeReviewEntry;
}

export function isShuraMatrixConfidential(
  docData: SignedQardHasanApplicationDocument,
  qardHasan?: QardHasanRequest | null
): boolean {
  const round = docData.shuraReviewRound || qardHasan?.shuraReviewRound || 1;
  const effectiveStatus = qardHasan?.status || docData.status;
  const allReviews =
    docData.shuraReviews && docData.shuraReviews.length > 0
      ? docData.shuraReviews
      : qardHasan?.shuraReviews || [];
  const roundReviews = allReviews.filter((r) => (r.round || 1) === round);
  const hasConfidentialEntries = roundReviews.some(
    (r) => r.memberCode === 'CONFIDENTIAL' || r.memberId.startsWith('anon-shura-')
  );
  const hasDecline =
    effectiveStatus === 'shura_declined' ||
    Boolean(docData.shuraDeclineSummary) ||
    Boolean(qardHasan?.shuraDeclineSummary) ||
    roundReviews.some((r) => r.decision === 'decline');
  const isFinalApproved =
    !hasDecline &&
    !hasConfidentialEntries &&
    [
      'approved_pending_disbursement',
      'pending_accounts_decision',
      'deferred_next_month',
      'active',
      'repaid',
    ].includes(effectiveStatus);

  return !isFinalApproved;
}

export function buildOfficialShuraSeatRows(
  docData: SignedQardHasanApplicationDocument,
  qardHasan?: QardHasanRequest | null
): ShuraSeatMatrixRow[] {
  const round = docData.shuraReviewRound || qardHasan?.shuraReviewRound || 1;
  const requiredSeats = Math.max(5, docData.shuraRequiredSignatures || 5);
  const effectiveStatus = qardHasan?.status || docData.status;
  const allReviews =
    docData.shuraReviews && docData.shuraReviews.length > 0
      ? docData.shuraReviews
      : qardHasan?.shuraReviews || [];
  const roundReviews = allReviews.filter((r) => (r.round || 1) === round);
  const hasDecline =
    effectiveStatus === 'shura_declined' ||
    Boolean(docData.shuraDeclineSummary) ||
    Boolean(qardHasan?.shuraDeclineSummary) ||
    roundReviews.some((r) => r.decision === 'decline');
  const isFinalApproved = !isShuraMatrixConfidential(docData, qardHasan);

  // Confidential ballot mode: never pair real Shura member names/codes with pending or declined seats.
  if (!isFinalApproved) {
    const rows: ShuraSeatMatrixRow[] = [];
    for (let i = 0; i < requiredSeats; i += 1) {
      const rev = roundReviews[i];
      if (rev) {
        rows.push({
          seatNumber: i + 1,
          memberId: rev.isSelf ? rev.memberId : `anon-shura-${round}-${i + 1}`,
          memberName: rev.isSelf ? 'You (Shura Member)' : `Shura Seat #${i + 1} (Confidential)`,
          memberCode: rev.isSelf ? 'YOU' : 'CONFIDENTIAL',
          status: hasDecline ? rev.decision : 'approve',
          review: rev.isSelf
            ? rev
            : {
                ...rev,
                memberId: `anon-shura-${round}-${i + 1}`,
                memberName: `Shura Seat #${i + 1} (Confidential)`,
                memberCode: 'CONFIDENTIAL',
                photoUrl: undefined,
                signatureHash: 'sealed',
                reviewedAt: hasDecline && rev.decision === 'decline' ? rev.reviewedAt : '',
              },
        });
      } else {
        rows.push({
          seatNumber: i + 1,
          memberName: `Shura Seat #${i + 1} (Confidential)`,
          memberCode: 'CONFIDENTIAL',
          status: 'pending',
        });
      }
    }
    return rows;
  }

  const assigned =
    docData.shuraAssignedMembers && docData.shuraAssignedMembers.length > 0
      ? docData.shuraAssignedMembers
      : qardHasan?.shuraAssignedMembers || [];

  const reviewByMemberId = new Map<string, ShuraCommitteeReviewEntry>();
  for (const rev of roundReviews) {
    reviewByMemberId.set(rev.memberId, rev);
  }

  const rows: ShuraSeatMatrixRow[] = [];
  const seenMemberIds = new Set<string>();

  for (const seat of assigned) {
    if (rows.length >= requiredSeats) break;
    const rev = reviewByMemberId.get(seat.memberId);
    seenMemberIds.add(seat.memberId);
    rows.push({
      seatNumber: rows.length + 1,
      memberId: seat.memberId,
      memberName: seat.memberName,
      memberCode: seat.memberCode,
      status: rev ? rev.decision : 'pending',
      ...(rev ? { review: rev } : {}),
    });
  }

  for (const rev of roundReviews) {
    if (seenMemberIds.has(rev.memberId)) continue;
    if (rows.length >= requiredSeats) break;
    seenMemberIds.add(rev.memberId);
    rows.push({
      seatNumber: rows.length + 1,
      memberId: rev.memberId,
      memberName: rev.memberName,
      memberCode: rev.memberCode,
      status: rev.decision,
      review: rev,
    });
  }

  while (rows.length < requiredSeats) {
    const idx = rows.length + 1;
    rows.push({
      seatNumber: idx,
      memberName: `Shura Seat #${idx} (Awaiting Assignment)`,
      memberCode: '—',
      status: 'vacant',
    });
  }

  return rows;
}

function containsNonAscii(str: string): boolean {
  return /[^\u0000-\u007F]/.test(str);
}

interface LoadedImageAsset {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

async function loadImageAssetForPdf(
  url?: string,
  preferPng = true,
  maxDim = 480
): Promise<LoadedImageAsset | null> {
  if (!url || typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  return new Promise<LoadedImageAsset | null>((resolve) => {
    let settled = false;
    const finish = (val: LoadedImageAsset | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(null), 3500);

    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      try {
        const w = img.naturalWidth || 240;
        const h = img.naturalHeight || 240;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cw, ch);
        ctx.drawImage(img, 0, 0, cw, ch);
        const format: 'PNG' | 'JPEG' = preferPng ? 'PNG' : 'JPEG';
        const dataUrl = preferPng
          ? canvas.toDataURL('image/png')
          : canvas.toDataURL('image/jpeg', 0.9);
        finish({ dataUrl, format, width: cw, height: ch });
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}

function renderTextToPngDataUrl(
  text: string,
  fontSizePx = 22,
  color = '#0f172a',
  bold = false
): { dataUrl: string; widthPx: number; heightPx: number } | null {
  if (typeof document === 'undefined' || !text.trim()) return null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const fontFamily = '"Noto Sans Bengali", "Hind Siliguri", "Manrope", system-ui, sans-serif';
  const font = `${bold ? '700' : '500'} ${fontSizePx}px ${fontFamily}`;
  ctx.font = font;
  const metrics = ctx.measureText(text);
  const w = Math.max(20, Math.ceil(metrics.width + 12));
  const h = Math.ceil(fontSizePx * 1.45);
  canvas.width = w;
  canvas.height = h;
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 4, h / 2);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    widthPx: w,
    heightPx: h,
  };
}

function drawSafeText(
  doc: jsPDF,
  x: number,
  y: number,
  text: string,
  options?: {
    fontSize?: number;
    bold?: boolean;
    mono?: boolean;
    color?: [number, number, number];
    maxWidthMm?: number;
    align?: 'left' | 'right' | 'center';
  }
): number {
  const fontSize = options?.fontSize ?? 8.5;
  const bold = Boolean(options?.bold);
  const mono = Boolean(options?.mono);
  const color = options?.color ?? [15, 23, 42];
  const maxWidthMm = options?.maxWidthMm ?? 170;
  const align = options?.align ?? 'left';
  const safeText = String(text || '—');

  if (!containsNonAscii(safeText)) {
    doc.setFont(mono ? 'courier' : 'helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(color[0], color[1], color[2]);
    const lines = doc.splitTextToSize(safeText, maxWidthMm) as string[];
    const anchorX =
      align === 'right' ? x + maxWidthMm : align === 'center' ? x + maxWidthMm / 2 : x;
    doc.text(lines, anchorX, y, align === 'left' ? undefined : { align });
    return Math.max(1, lines.length) * (fontSize * 0.42);
  }

  const hex = `#${color.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  const img = renderTextToPngDataUrl(safeText, Math.round(fontSize * 2.3), hex, bold);
  if (!img) {
    doc.setFont(mono ? 'courier' : 'helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(color[0], color[1], color[2]);
    const asciiFallback = safeText.replace(/[^\u0000-\u007F]/g, '?');
    const lines = doc.splitTextToSize(asciiFallback, maxWidthMm) as string[];
    doc.text(lines, x, y);
    return Math.max(1, lines.length) * (fontSize * 0.42);
  }

  const mmPerPx = 0.135;
  const targetW = Math.min(maxWidthMm, img.widthPx * mmPerPx);
  const targetH = (img.heightPx / img.widthPx) * targetW;
  const drawX =
    align === 'right'
      ? x + maxWidthMm - targetW
      : align === 'center'
        ? x + (maxWidthMm - targetW) / 2
        : x;
  doc.addImage(img.dataUrl, 'PNG', drawX, y - targetH * 0.72, targetW, targetH, undefined, 'FAST');
  return Math.max(4.4, targetH + 0.6);
}

function drawFittedImage(
  doc: jsPDF,
  img: LoadedImageAsset,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  padding = 1
) {
  const availW = Math.max(1, boxW - padding * 2);
  const availH = Math.max(1, boxH - padding * 2);
  const scale = Math.min(availW / img.width, availH / img.height);
  const drawW = img.width * scale;
  const drawH = img.height * scale;
  const dx = boxX + (boxW - drawW) / 2;
  const dy = boxY + (boxH - drawH) / 2;
  doc.addImage(img.dataUrl, img.format, dx, dy, drawW, drawH, undefined, 'FAST');
}

function formatOfficialQardHasanStatusLabel(
  status: QardHasanRequest['status'],
  approveCount: number,
  requiredSigs: number
): string {
  switch (status) {
    case 'shura_declined':
      return 'DECLINED BY SHURA';
    case 'pending_shura_review':
      return `SHURA REVIEW (${approveCount}/${requiredSigs})`;
    case 'pending_accounts_decision':
      return 'SHURA CLEARED (5/5) · ACCOUNTS QUEUE';
    case 'approved_pending_disbursement':
      return 'SHURA CLEARED (5/5) · AWAITING PAYOUT';
    case 'deferred_next_month':
      return 'DEFERRED TO NEXT MONTH';
    case 'active':
      return 'DISBURSED & ACTIVE';
    case 'repaid':
      return 'FULLY REPAID (SETTLED)';
    case 'rejected':
      return 'WITHDRAWN / REJECTED';
    default:
      return status.replace(/_/g, ' ').toUpperCase();
  }
}

export function buildQardHasanSignedDossierJsonBlob(
  docData: SignedQardHasanApplicationDocument
): Blob {
  return new Blob([JSON.stringify(docData, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
}

export function downloadQardHasanSignedJson(
  qardHasan: QardHasanRequest,
  docData: SignedQardHasanApplicationDocument
): void {
  if (typeof window === 'undefined') return;
  const blob = buildQardHasanSignedDossierJsonBlob(docData);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = buildSemanticDownloadFileName({
    category: 'qard-hasan-dossier',
    scope: docData.applicationId || qardHasan.id,
    ext: 'json',
  });
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface PdfCellSpec {
  label: string;
  value: string;
  weight?: number;
  mono?: boolean;
  valueColor?: [number, number, number];
}

export async function buildQardHasanSignedDossierPdf(params: {
  qardHasan?: QardHasanRequest | null;
  docData: SignedQardHasanApplicationDocument;
  fundName?: string;
}): Promise<{ pdf: jsPDF; filename: string; totalPages: number }> {
  const { qardHasan, docData } = params;
  const fundName = docData.fundName || params.fundName || 'Jiran Housing Fund';
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const ccy = docData.request.currency || 'BDT';

  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 13;
  const contentWidth = pageWidth - margin * 2; // 184mm
  const bottomLimit = pageHeight - 20;
  let y = 11;

  const [logoImg, sigImg, qrDataUrl] = await Promise.all([
    loadImageAssetForPdf('/brand-logo.png', true, 240),
    loadImageAssetForPdf(
      docData.applicantSignature.signatureImageUrl || docData.applicant.signatureUrl,
      true,
      400
    ),
    generateAgreementQrDataUrl(
      `AMANAH-QARD-HASAN|APP:${docData.applicationId}|QARD_HASAN:${docData.qardHasanId}|SHA256:${docData.documentSha256}`,
      200
    ).catch(() => null),
  ]);

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      pdf.addPage();
      y = 14;
    }
  };

  const drawSectionBar = (num: string, title: string) => {
    ensureSpace(12);
    pdf.setFillColor(236, 253, 245); // emerald-50
    pdf.setDrawColor(167, 243, 208); // emerald-200
    pdf.setLineWidth(0.3);
    pdf.roundedRect(margin, y, contentWidth, 6.8, 1.2, 1.2, 'FD');

    pdf.setFillColor(5, 150, 105);
    pdf.roundedRect(margin + 1.5, y + 1.3, 1.2, 4.2, 0.5, 0.5, 'F');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.2);
    pdf.setTextColor(6, 95, 70);
    pdf.text(`${num}. ${title}`, margin + 4.8, y + 4.7);
    y += 8.6;
  };

  const drawKvRow = (cells: PdfCellSpec[]) => {
    const totalWeight = cells.reduce((s, c) => s + (c.weight ?? 1), 0) || cells.length;
    const widths = cells.map((c) => (contentWidth * (c.weight ?? 1)) / totalWeight);

    const wrapped = cells.map((c, idx) => {
      const maxTextW = Math.max(16, widths[idx] - 4.5);
      const valText = String(c.value || '—');
      if (containsNonAscii(valText)) {
        return {
          lines: [valText],
          textH: 5.2,
        };
      }
      pdf.setFont(c.mono ? 'courier' : 'helvetica', 'bold');
      pdf.setFontSize(8.2);
      const lines = pdf.splitTextToSize(valText, maxTextW) as string[];
      return {
        lines,
        textH: Math.max(1, lines.length) * 3.7,
      };
    });

    const rowH = Math.max(10.5, Math.max(...wrapped.map((w) => w.textH)) + 6.4);
    ensureSpace(rowH + 1);

    let cx = margin;
    cells.forEach((c, idx) => {
      const colW = widths[idx];
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(203, 213, 225);
      pdf.setLineWidth(0.25);
      pdf.rect(cx, y, colW, rowH, 'FD');

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(6.2);
      pdf.setTextColor(100, 116, 139);
      pdf.text(c.label.toUpperCase(), cx + 2.3, y + 3.4);

      const valColor = c.valueColor || [15, 23, 42];
      drawSafeText(pdf, cx + 2.3, y + 7.4, c.value || '—', {
        fontSize: 8.2,
        bold: true,
        mono: c.mono,
        color: valColor,
        maxWidthMm: colW - 4.6,
      });

      cx += colW;
    });

    y += rowH;
  };

  // =========================================================================
  // TOP INSTITUTIONAL STRIP & OFFICIAL HEADER
  // =========================================================================
  pdf.setFillColor(5, 150, 105);
  pdf.rect(0, 0, pageWidth, 2.5, 'F');

  const round = docData.shuraReviewRound || qardHasan?.shuraReviewRound || 1;
  const requiredSigs = Math.max(5, docData.shuraRequiredSignatures || 5);
  const approveCount = new Set(
    (docData.shuraReviews || [])
      .filter((r) => r.decision === 'approve' && (r.round || 1) === round)
      .map((r) => r.memberId)
  ).size;
  const isDeclined =
    docData.status === 'shura_declined' || Boolean(docData.shuraDeclineSummary);
  const isShuraCleared =
    !isDeclined &&
    approveCount >= requiredSigs &&
    (docData.status === 'approved_pending_disbursement' ||
      docData.status === 'pending_accounts_decision' ||
      docData.status === 'deferred_next_month' ||
      docData.status === 'active' ||
      docData.status === 'repaid');

  const refBoxW = 68;
  const refBoxX = pageWidth - margin - refBoxW;
  const headerTopY = 8;
  const logoSize = logoImg ? 13 : 0;
  const titleX = margin + (logoImg ? logoSize + 3.5 : 0);
  const leftMaxW = contentWidth - refBoxW - 6 - (logoImg ? logoSize + 3.5 : 0);

  if (logoImg) {
    pdf.setFillColor(4, 120, 87);
    pdf.setDrawColor(16, 185, 129);
    pdf.setLineWidth(0.3);
    pdf.roundedRect(margin, headerTopY, logoSize, logoSize, 2, 2, 'FD');
    drawFittedImage(pdf, logoImg, margin + 0.6, headerTopY + 0.6, logoSize - 1.2, logoSize - 1.2, 0.4);
  }

  drawSafeText(pdf, titleX, headerTopY + 4.3, fundName, {
    fontSize: 12.2,
    bold: true,
    color: [15, 23, 42],
    maxWidthMm: leftMaxW,
  });

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.6);
  pdf.setTextColor(5, 150, 105);
  pdf.text(
    'OFFICIAL QARD HASAN LOAN APPLICATION & SHURA CLEARANCE FORM',
    titleX,
    headerTopY + 8.9,
    { maxWidth: leftMaxW }
  );

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.8);
  pdf.setTextColor(71, 85, 105);
  pdf.text(
    'Shariah-Compliant · 0% Interest · 5-of-5 Shura Signatures Required · 1 Decline Declines Application',
    titleX,
    headerTopY + 12.8,
    { maxWidth: leftMaxW }
  );

  // Reference Box on Header Right
  const refBoxH = 19.5;
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.3);
  pdf.roundedRect(refBoxX, headerTopY - 0.5, refBoxW, refBoxH, 1.5, 1.5, 'FD');

  const statusText = formatOfficialQardHasanStatusLabel(docData.status, approveCount, requiredSigs);
  const statusColor: [number, number, number] = isDeclined
    ? [185, 28, 28]
    : isShuraCleared
      ? [6, 95, 70]
      : [180, 83, 9];

  const refRows: Array<{ k: string; v: string; c?: [number, number, number] }> = [
    { k: 'App Ref:', v: docData.applicationId || docData.qardHasanId },
    { k: 'Loan ID:', v: docData.qardHasanId },
    { k: 'Status:', v: statusText, c: statusColor },
    { k: 'Applied:', v: formatDateOnly(docData.request.requestedAt) },
  ];
  refRows.forEach((row, idx) => {
    const ry = headerTopY + 3.4 + idx * 4.2;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text(row.k, refBoxX + 2.5, ry);
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(6.6);
    const c = row.c || [15, 23, 42];
    pdf.setTextColor(c[0], c[1], c[2]);
    pdf.text(row.v, refBoxX + refBoxW - 2.5, ry, {
      align: 'right',
      maxWidth: refBoxW - 18,
    });
  });

  y = headerTopY + refBoxH + 2.2;
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.3);
  pdf.line(margin, y, pageWidth - margin, y);
  y += 3;

  // =========================================================================
  // OFFICIAL GOVERNANCE STATUS BANNER
  // =========================================================================
  if (isDeclined && docData.shuraDeclineSummary) {
    const decl = docData.shuraDeclineSummary;
    const bannerH = 14.5;
    pdf.setFillColor(254, 242, 242);
    pdf.setDrawColor(252, 165, 165);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(margin, y, contentWidth, bannerH, 1.5, 1.5, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.8);
    pdf.setTextColor(185, 28, 28);
    pdf.text(
      `APPLICATION DECLINED BY SHURA COMMITTEE (ROUND ${decl.round}) — HALTED BEFORE ACCOUNTS COMMITTEE`,
      margin + 3,
      y + 4.7
    );
    drawSafeText(
      pdf,
      margin + 3,
      y + 9.2,
      `Declined By: Shura Committee (Confidential) on ${formatDateTime(decl.declinedAt)} — Reason: ${decl.reason}`,
      {
        fontSize: 7.4,
        color: [127, 29, 29],
        maxWidthMm: contentWidth - 6,
      }
    );
    y += bannerH + 3.5;
  } else if (isShuraCleared) {
    const bannerH = 8.5;
    pdf.setFillColor(236, 253, 245);
    pdf.setDrawColor(110, 231, 183);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(margin, y, contentWidth, bannerH, 1.5, 1.5, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.8);
    pdf.setTextColor(6, 95, 70);
    pdf.text(
      `SHURA CLEARANCE GRANTED (${approveCount}/${requiredSigs} SIGNATURES VERIFIED) — FORWARDED TO ACCOUNTS COMMITTEE`,
      margin + 3,
      y + 5.5
    );
    y += bannerH + 3.5;
  } else {
    const bannerH = 8.5;
    pdf.setFillColor(255, 251, 235);
    pdf.setDrawColor(252, 211, 77);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(margin, y, contentWidth, bannerH, 1.5, 1.5, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.6);
    pdf.setTextColor(146, 64, 14);
    pdf.text(
      `PENDING SHURA VERIFICATION (${approveCount}/${requiredSigs} SIGNED) — REQUIRES ALL 5 OF 5 SIGNATURES; 1 DECLINE DECLINES APPLICATION`,
      margin + 3,
      y + 5.5
    );
    y += bannerH + 3.5;
  }

  // =========================================================================
  // SECTION 01: APPLICANT & PAYOUT PROFILE
  // =========================================================================
  drawSectionBar('01', 'APPLICANT & PAYOUT DETAILS');
  drawKvRow([
    { label: 'Applicant Full Name', value: docData.applicant.name, weight: 1.4 },
    { label: 'Member Code', value: docData.applicant.memberCode, mono: true, weight: 0.7 },
    {
      label: 'Occupation / District',
      value:
        [docData.applicant.occupation, docData.applicant.district].filter(Boolean).join(' · ') ||
        'Verified Cooperative Member',
      weight: 1.1,
    },
  ]);
  drawKvRow([
    { label: 'Registered Email', value: docData.applicant.email || '—', weight: 1.3 },
    { label: 'Mobile Number', value: docData.applicant.mobile || '—', mono: true, weight: 0.9 },
    {
      label: 'Priority / Urgency',
      value: (docData.request.urgencyLevel || 'normal').toUpperCase(),
      weight: 0.8,
    },
  ]);
  drawKvRow([
    { label: 'Stated Loan Purpose', value: docData.request.purpose, weight: 1.7 },
    {
      label: 'Payout Channel & Provider',
      value: `${(docData.request.channel || 'bank').toUpperCase()} · ${docData.request.provider || '—'}`,
      weight: 1.0,
    },
    {
      label: 'Payout Account (Masked)',
      value: docData.request.disbursementAccountMasked || 'Encrypted Vault',
      mono: true,
      weight: 0.9,
    },
  ]);
  if (
    docData.request.emergencyContext &&
    docData.request.emergencyContext.trim() !== docData.request.purpose.trim()
  ) {
    drawKvRow([
      { label: 'Supporting Context / Revision Notes', value: docData.request.emergencyContext, weight: 1 },
    ]);
  }
  y += 3.5;

  // =========================================================================
  // SECTION 02: LOAN TERMS & ELIGIBILITY SNAPSHOT
  // =========================================================================
  drawSectionBar('02', 'QARD HASAN TERMS & ELIGIBILITY VERIFICATION');
  drawKvRow([
    {
      label: 'Requested Principal',
      value: formatMoney(docData.request.amount, ccy),
      mono: true,
      weight: 1,
      valueColor: [6, 95, 70],
    },
    {
      label: 'Repayment Plan (0% Fee)',
      value: `${docData.request.installmentMonths} mo × ${formatMoney(docData.request.monthlyInstallment, ccy)}`,
      mono: true,
      weight: 1.2,
    },
    {
      label: '1st Installment Due',
      value: docData.request.firstInstallmentDueDate
        ? formatDateOnly(docData.request.firstInstallmentDueDate)
        : '10th of next month',
      mono: true,
      weight: 0.9,
    },
  ]);
  drawKvRow([
    {
      label: 'Applicant Own Savings',
      value: formatMoney(docData.eligibilitySnapshot.memberTotalSavings, ccy),
      mono: true,
      weight: 1,
    },
    {
      label: 'Approved Borrowing Limit',
      value: formatMoney(docData.eligibilitySnapshot.effectiveMaxQardHasanAmount, ccy),
      mono: true,
      weight: 1,
    },
    {
      label: 'Cooperative Cap Rule',
      value: `${docData.eligibilitySnapshot.capRule} · ${docData.eligibilitySnapshot.eligible ? 'ELIGIBLE' : 'INELIGIBLE'}`,
      weight: 1.3,
    },
  ]);
  y += 3.5;

  // =========================================================================
  // SECTION 03: APPLICANT DIGITAL DECLARATION & SIGNATURE
  // =========================================================================
  drawSectionBar('03', 'APPLICANT DIGITAL DECLARATION & SIGNATURE');
  const sig = docData.applicantSignature;
  const sigBoxH = 26;
  ensureSpace(sigBoxH + 3);

  const declW = contentWidth - 46;
  const sigColX = margin + declW + 3;
  const sigColW = 43;

  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.28);
  pdf.roundedRect(margin, y, declW, sigBoxH, 1.2, 1.2, 'FD');

  drawSafeText(pdf, margin + 2.8, y + 4.8, sig.statement, {
    fontSize: 7.4,
    color: [30, 41, 59],
    maxWidthMm: declW - 5.6,
  });

  pdf.setFont('courier', 'normal');
  pdf.setFontSize(6.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text(
    `Auth: ${sig.authMethod.toUpperCase()}  |  Signed: ${formatDateTime(sig.signedAt)}`,
    margin + 2.8,
    y + sigBoxH - 6.2
  );
  pdf.text(
    `Signature SHA-256: ${sig.signatureHash}`,
    margin + 2.8,
    y + sigBoxH - 2.6,
    { maxWidth: declW - 5.6 }
  );

  // Applicant Signature Frame
  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(167, 243, 208);
  pdf.roundedRect(sigColX, y, sigColW, sigBoxH, 1.2, 1.2, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(6.2);
  pdf.setTextColor(6, 95, 70);
  pdf.text('APPLICANT SIGNATURE', sigColX + sigColW / 2, y + 3.6, { align: 'center' });

  if (sigImg) {
    drawFittedImage(pdf, sigImg, sigColX + 2, y + 5, sigColW - 4, sigBoxH - 10, 0.5);
  } else {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(5, 150, 105);
    pdf.text('DIGITALLY SIGNED', sigColX + sigColW / 2, y + 13.5, { align: 'center' });
    pdf.setFont('courier', 'normal');
    pdf.setFontSize(6.2);
    pdf.setTextColor(71, 85, 105);
    pdf.text(sig.signedByCode, sigColX + sigColW / 2, y + 17.8, { align: 'center' });
  }
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6);
  pdf.setTextColor(100, 116, 139);
  pdf.text(docData.applicant.name, sigColX + sigColW / 2, y + sigBoxH - 2, {
    align: 'center',
    maxWidth: sigColW - 4,
  });

  y += sigBoxH + 4;

  // =========================================================================
  // SECTION 04: SHURA COMMITTEE VERIFICATION
  // =========================================================================
  const isConfidentialBallot = isShuraMatrixConfidential(docData, qardHasan);
  const allDocReviews =
    docData.shuraReviews && docData.shuraReviews.length > 0
      ? docData.shuraReviews
      : qardHasan?.shuraReviews || [];
  const roundDocReviews = allDocReviews.filter((r) => (r.round || 1) === round);
  const declineReason =
    docData.shuraDeclineSummary?.reason ||
    qardHasan?.shuraDeclineSummary?.reason ||
    roundDocReviews.find((r) => r.decision === 'decline' && r.reason)?.reason;
  const totalVotesCast = Math.min(
    requiredSigs,
    new Set(roundDocReviews.map((r) => r.memberId)).size
  );

  if (isConfidentialBallot) {
    drawSectionBar(
      '04',
      isDeclined
        ? `SHURA COMMITTEE VERIFICATION (ROUND ${round} · CONFIDENTIAL BALLOT)`
        : `SHURA COMMITTEE VERIFICATION (ROUND ${round} · ${approveCount}/${requiredSigs} SIGNED)`
    );

    const boxH = isDeclined ? (declineReason ? 28 : 21) : 23;
    ensureSpace(boxH + 4);
    if (isDeclined) {
      pdf.setFillColor(254, 242, 242);
      pdf.setDrawColor(252, 165, 165);
    } else {
      pdf.setFillColor(248, 250, 252);
      pdf.setDrawColor(203, 213, 225);
    }
    pdf.setLineWidth(0.3);
    pdf.roundedRect(margin, y, contentWidth, boxH, 1.2, 1.2, 'FD');

    if (isDeclined) {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.2);
      pdf.setTextColor(185, 28, 28);
      pdf.text('DECLINED — CONFIDENTIAL OBJECTION RECORDED', margin + 4, y + 6.5);

      pdf.setFont('courier', 'bold');
      pdf.setFontSize(8.2);
      pdf.setTextColor(51, 65, 85);
      pdf.text(`Votes: ${totalVotesCast} / ${requiredSigs}`, pageWidth - margin - 4, y + 6.5, {
        align: 'right',
      });

      let noteY = y + 12.2;
      if (declineReason) {
        drawSafeText(pdf, margin + 4, noteY, `Reason: "${declineReason}"`, {
          fontSize: 7.4,
          color: [127, 29, 29],
          maxWidthMm: contentWidth - 8,
        });
        noteY += 6.5;
      }
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(6.8);
      pdf.setTextColor(100, 116, 139);
      pdf.text(
        'Voter identities, seat numbers, and voting order remain permanently sealed.',
        margin + 4,
        noteY
      );
    } else {
      const remainingSigs = Math.max(0, requiredSigs - approveCount);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(6.6);
      pdf.setTextColor(100, 116, 139);
      pdf.text('SIGNED PROGRESS', margin + 4, y + 5.6);

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(11);
      pdf.setTextColor(6, 95, 70);
      pdf.text(`${approveCount} / ${requiredSigs} signed`, margin + 4, y + 11.2);

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.4);
      pdf.setTextColor(71, 85, 105);
      pdf.text(
        `${remainingSigs} remaining`,
        pageWidth - margin - 4,
        y + 10.6,
        { align: 'right' }
      );

      // Pure count-based progress bar (no seat numbers or labels)
      const barY = y + 13.6;
      const barGap = 2;
      const segW = (contentWidth - 8 - barGap * (requiredSigs - 1)) / requiredSigs;
      for (let i = 0; i < requiredSigs; i += 1) {
        const sx = margin + 4 + i * (segW + barGap);
        if (i < approveCount) {
          pdf.setFillColor(5, 150, 105);
          pdf.setDrawColor(5, 150, 105);
        } else {
          pdf.setFillColor(226, 232, 240);
          pdf.setDrawColor(203, 213, 225);
        }
        pdf.setLineWidth(0.2);
        pdf.roundedRect(sx, barY, segW, 2.6, 0.7, 0.7, 'FD');
      }

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(6.6);
      pdf.setTextColor(100, 116, 139);
      pdf.text(
        `Individual Shura member identities, seat order, and timestamps remain sealed until unanimous ${requiredSigs}-of-${requiredSigs} approval.`,
        margin + 4,
        y + 20.2
      );
    }

    y += boxH + 4;
  } else {
    drawSectionBar(
      '04',
      `SHURA COMMITTEE 5-OF-5 SIGNATURES MATRIX (ROUND ${round} · ${approveCount}/${requiredSigs} SIGNED)`
    );

    const seatRows = buildOfficialShuraSeatRows(docData, qardHasan);
    const shuraCols = [12, 46, 30, 58, 38]; // sum = 184mm
    const drawShuraTableHeader = () => {
      ensureSpace(14);
      pdf.setFillColor(241, 245, 249);
      pdf.setDrawColor(203, 213, 225);
      pdf.setLineWidth(0.25);
      pdf.rect(margin, y, contentWidth, 6.4, 'FD');
      const headers = ['SEAT', 'SHURA MEMBER', 'STATUS', 'TIMESTAMP & REMARK', 'SIGNATURE HASH'];
      let hx = margin;
      headers.forEach((h, i) => {
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(6.4);
        pdf.setTextColor(51, 65, 85);
        pdf.text(h, hx + 2, y + 4.3);
        if (i > 0) {
          pdf.line(hx, y, hx, y + 6.4);
        }
        hx += shuraCols[i];
      });
      y += 6.4;
    };

    drawShuraTableHeader();
    for (const row of seatRows) {
      const remarkText = row.review
        ? `${row.review.reviewedAt ? formatDateTime(row.review.reviewedAt) : 'Confidential vote recorded'}${row.review.reason ? ` · "${row.review.reason}"` : ''}`
        : row.status === 'vacant'
          ? 'Committee seat vacant'
          : isDeclined
            ? 'Halted after Shura decline'
            : 'Awaiting signature';

      const rH = row.review?.reason && row.review.reason.length > 36 ? 12.5 : 9.4;
      if (y + rH > bottomLimit) {
        pdf.addPage();
        y = 14;
        drawShuraTableHeader();
      }

      if (row.status === 'decline') {
        pdf.setFillColor(254, 242, 242);
      } else if (row.status === 'approve') {
        pdf.setFillColor(240, 253, 244);
      } else {
        pdf.setFillColor(255, 255, 255);
      }
      pdf.setDrawColor(203, 213, 225);
      pdf.setLineWidth(0.25);
      pdf.rect(margin, y, contentWidth, rH, 'FD');

      let rx = margin;
      for (let i = 1; i < shuraCols.length; i += 1) {
        rx += shuraCols[i - 1];
        pdf.line(rx, y, rx, y + rH);
      }

      let colX = margin;
      // Seat #
      pdf.setFont('courier', 'bold');
      pdf.setFontSize(7.5);
      pdf.setTextColor(51, 65, 85);
      pdf.text(`#${row.seatNumber}`, colX + 2.5, y + 5.6);
      colX += shuraCols[0];

      // Member
      drawSafeText(
        pdf,
        colX + 2,
        y + 4.3,
        `${row.memberName}${row.memberCode !== '—' ? ` (${row.memberCode})` : ''}`,
        { fontSize: 7.5, bold: row.status !== 'vacant', maxWidthMm: shuraCols[1] - 4 }
      );
      colX += shuraCols[1];

      // Status
      const statusLabel =
        row.status === 'approve'
          ? 'SIGNED'
          : row.status === 'decline'
            ? 'DECLINED'
            : row.status === 'vacant'
              ? 'VACANT'
              : 'PENDING';
      const stColor: [number, number, number] =
        row.status === 'approve'
          ? [6, 95, 70]
          : row.status === 'decline'
            ? [185, 28, 28]
            : [100, 116, 139];
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.2);
      pdf.setTextColor(stColor[0], stColor[1], stColor[2]);
      pdf.text(statusLabel, colX + 2, y + 5.6);
      colX += shuraCols[2];

      // Timestamp & Remark
      drawSafeText(pdf, colX + 2, y + 4.2, remarkText, {
        fontSize: 6.9,
        color: row.status === 'decline' ? [153, 27, 27] : [51, 65, 85],
        maxWidthMm: shuraCols[3] - 4,
      });
      colX += shuraCols[3];

      // Hash
      pdf.setFont('courier', 'normal');
      pdf.setFontSize(6.4);
      pdf.setTextColor(71, 85, 105);
      pdf.text(
        row.review?.signatureHash && row.review.signatureHash !== 'sealed'
          ? `${row.review.signatureHash.slice(0, 18)}…`
          : row.review
            ? 'SEALED'
            : '—',
        colX + 2,
        y + 5.5,
        { maxWidth: shuraCols[4] - 4 }
      );

      y += rH;
    }
    y += 4;
  }

  // =========================================================================
  // SECTION 05: ACCOUNTS COMMITTEE DECISION & DISBURSEMENT RECORD
  // =========================================================================
  drawSectionBar('05', 'ACCOUNTS COMMITTEE ALLOCATION & DISBURSEMENT');
  if (isDeclined) {
    drawKvRow([
      {
        label: 'Accounts Committee Handover Status',
        value:
          'LOCKED / NOT FORWARDED — Application was declined in Shura Committee review and cannot be processed or disbursed.',
        valueColor: [185, 28, 28],
      },
    ]);
  } else if (!docData.accountsDecision && !docData.accountsDisbursement) {
    drawKvRow([
      {
        label: 'Accounts Committee Status',
        value: isShuraCleared
          ? 'Cleared 5-of-5 Shura verification — Awaiting Accounts Committee fund allocation & Bank/MFS disbursement.'
          : `Locked until all 5 of 5 Shura Committee signatures are completed (${approveCount}/${requiredSigs} signed).`,
        valueColor: isShuraCleared ? [6, 95, 70] : [100, 116, 139],
      },
    ]);
  } else {
    if (docData.accountsDecision) {
      const dec = docData.accountsDecision;
      const splitStr = [
        dec.fundingBreakdown.fromMonthlySavings > 0
          ? `Savings: ${formatMoney(dec.fundingBreakdown.fromMonthlySavings, ccy)}`
          : null,
        dec.fundingBreakdown.fromInstallmentRefunds > 0
          ? `Refunds: ${formatMoney(dec.fundingBreakdown.fromInstallmentRefunds, ccy)}`
          : null,
        dec.fundingBreakdown.fromCentralOwnFund > 0
          ? `Reserve: ${formatMoney(dec.fundingBreakdown.fromCentralOwnFund, ccy)}`
          : null,
      ]
        .filter(Boolean)
        .join(' · ');
      drawKvRow([
        {
          label: 'Accounts Decision',
          value: `${dec.action.replace(/_/g, ' ').toUpperCase()} (${dec.decidedByName}${dec.decidedByCode ? ` · ${dec.decidedByCode}` : ''})`,
          weight: 1.3,
        },
        {
          label: 'Settlement & Funding Pool',
          value: `${dec.settlementChannel.toUpperCase()} · ${dec.fundingSource.replace(/_/g, ' ').toUpperCase()}${splitStr ? ` (${splitStr})` : ''}`,
          weight: 1.5,
        },
        {
          label: 'Decided At',
          value: formatDateTime(dec.decidedAt),
          mono: true,
          weight: 0.9,
        },
      ]);
    }
    if (docData.accountsDisbursement) {
      const d = docData.accountsDisbursement;
      drawKvRow([
        {
          label: 'Disbursed By (Accounts Officer)',
          value: `${d.disbursedByName}${d.disbursedByCode ? ` (${d.disbursedByCode})` : ''}`,
          weight: 1.2,
          valueColor: [6, 95, 70],
        },
        {
          label: 'Disbursement Channel & TrxID',
          value: `${d.channel.toUpperCase()} · ${d.provider} · Trx #${d.transactionNumber}`,
          mono: true,
          weight: 1.4,
        },
        {
          label: 'Disbursed Timestamp',
          value: formatDateTime(d.disbursedAt),
          mono: true,
          weight: 0.9,
        },
      ]);
      drawKvRow([
        {
          label: 'Disbursement Authorization Signature Hash',
          value: d.signatureHash,
          mono: true,
          weight: 1,
        },
      ]);
    }
  }
  y += 3.5;

  // =========================================================================
  // SECTION 06: REPAYMENT INSTALLMENT SCHEDULE TABLE
  // =========================================================================
  const installmentsList: Array<
    Pick<InstallmentItem, 'installmentNumber' | 'dueDate' | 'amount' | 'paidAmount' | 'status'>
  > =
    qardHasan?.installments && qardHasan.installments.length > 0
      ? qardHasan.installments
      : docData.installments || [];

  if (installmentsList.length > 0) {
    const dueMatch = /^\d{4}-\d{2}-(\d{2})/.exec(installmentsList[0]?.dueDate || '');
    const dueDay = dueMatch ? Math.min(31, Math.max(1, Number(dueMatch[1]))) : 10;
    drawSectionBar(
      '06',
      `0% QARD HASAN REPAYMENT SCHEDULE (${installmentsList.length} INSTALLMENTS · DUE ${dueDay}TH MONTHLY)`
    );

    const instCols = [16, 44, 42, 42, 40]; // sum = 184mm
    const drawInstHeader = () => {
      ensureSpace(12);
      pdf.setFillColor(241, 245, 249);
      pdf.setDrawColor(203, 213, 225);
      pdf.setLineWidth(0.25);
      pdf.rect(margin, y, contentWidth, 6, 'FD');
      const labels = ['INST #', 'DUE DATE', 'INSTALLMENT AMOUNT', 'PAID AMOUNT', 'STATUS'];
      let ix = margin;
      labels.forEach((lbl, idx) => {
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(6.4);
        pdf.setTextColor(51, 65, 85);
        pdf.text(lbl, ix + 2.2, y + 4.1);
        if (idx > 0) pdf.line(ix, y, ix, y + 6);
        ix += instCols[idx];
      });
      y += 6;
    };

    drawInstHeader();
    for (const inst of installmentsList) {
      const rowH = 6.2;
      if (y + rowH > bottomLimit) {
        pdf.addPage();
        y = 14;
        drawInstHeader();
      }
      pdf.setFillColor(inst.status === 'paid' ? 240 : 255, inst.status === 'paid' ? 253 : 255, inst.status === 'paid' ? 244 : 255);
      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.22);
      pdf.rect(margin, y, contentWidth, rowH, 'FD');

      let ix = margin;
      for (let i = 1; i < instCols.length; i += 1) {
        ix += instCols[i - 1];
        pdf.line(ix, y, ix, y + rowH);
      }

      let cx = margin;
      pdf.setFont('courier', 'bold');
      pdf.setFontSize(7.4);
      pdf.setTextColor(15, 23, 42);
      pdf.text(`#${String(inst.installmentNumber).padStart(2, '0')}`, cx + 2.2, y + 4.2);
      cx += instCols[0];

      pdf.setFont('courier', 'normal');
      pdf.text(formatDateOnly(inst.dueDate), cx + 2.2, y + 4.2);
      cx += instCols[1];

      pdf.setFont('courier', 'bold');
      pdf.text(formatMoney(inst.amount, ccy), cx + 2.2, y + 4.2);
      cx += instCols[2];

      pdf.setFont('courier', 'normal');
      pdf.text(formatMoney(inst.paidAmount || 0, ccy), cx + 2.2, y + 4.2);
      cx += instCols[3];

      const stColor: [number, number, number] =
        inst.status === 'paid'
          ? [6, 95, 70]
          : inst.status === 'overdue'
            ? [185, 28, 28]
            : [71, 85, 105];
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7);
      pdf.setTextColor(stColor[0], stColor[1], stColor[2]);
      pdf.text(inst.status.replace(/_/g, ' ').toUpperCase(), cx + 2.2, y + 4.2);

      y += rowH;
    }
    y += 4;
  }

  // =========================================================================
  // SECTION 07: CRYPTOGRAPHIC INTEGRITY SEAL & QR CODE
  // =========================================================================
  ensureSpace(24);
  const sealH = 21;
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(148, 163, 184);
  pdf.setLineWidth(0.3);
  pdf.roundedRect(margin, y, contentWidth, sealH, 1.5, 1.5, 'FD');

  const qrSize = qrDataUrl ? 17 : 0;
  if (qrDataUrl) {
    pdf.setFillColor(255, 255, 255);
    pdf.setDrawColor(203, 213, 225);
    pdf.rect(margin + 2.2, y + 2, qrSize, qrSize, 'FD');
    pdf.addImage(qrDataUrl, 'PNG', margin + 2.7, y + 2.5, qrSize - 1, qrSize - 1, undefined, 'FAST');
  }

  const textStartX = margin + (qrDataUrl ? qrSize + 5.5 : 3.5);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.6);
  pdf.setTextColor(6, 95, 70);
  pdf.text('DOCUMENT CRYPTOGRAPHIC INTEGRITY SEAL', textStartX, y + 5.5);

  pdf.setFont('courier', 'normal');
  pdf.setFontSize(6.7);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`Document SHA-256: ${docData.documentSha256}`, textStartX, y + 10.2, {
    maxWidth: contentWidth - (qrDataUrl ? qrSize + 8 : 7),
  });

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.6);
  pdf.setTextColor(71, 85, 105);
  pdf.text(
    `Generated: ${formatDateTime(docData.generatedAt)}  ·  Schema v${docData.schemaVersion}  ·  Official Cooperative Record`,
    textStartX,
    y + 15.2
  );

  // =========================================================================
  // PAGE FOOTER ON EVERY PAGE
  // =========================================================================
  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    pdf.setPage(p);
    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.25);
    pdf.line(margin, pageHeight - 13, pageWidth - margin, pageHeight - 13);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.8);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      `${fundName} · Official Qard Hasan Application (${docData.applicationId || docData.qardHasanId}) · A4`,
      margin,
      pageHeight - 8
    );
    pdf.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 8, {
      align: 'right',
    });
  }

  const filename = buildSemanticDownloadFileName({
    category: 'qard-hasan-official-application',
    scope: docData.applicationId || qardHasan?.id || docData.qardHasanId,
    ext: 'pdf',
  });

  return { pdf, filename, totalPages };
}

export async function downloadQardHasanSignedDossierPdf(params: {
  qardHasan?: QardHasanRequest | null;
  docData: SignedQardHasanApplicationDocument;
  fundName?: string;
}): Promise<void> {
  const { pdf, filename } = await buildQardHasanSignedDossierPdf(params);
  pdf.save(filename);
}
