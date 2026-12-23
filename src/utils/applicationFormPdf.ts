import { jsPDF } from 'jspdf';
import type { AppLocale } from '../i18n/config.ts';
import type {
  StructuredBdAddress,
  UserRegistrationDetails,
  UserStatus,
} from '../types/cooperative.ts';
import {
  buildDigitalAgreementQrPayload,
  generateAgreementQrDataUrl,
} from './agreementQr.ts';
import { isoToDdMmYyyy } from './dateInput.ts';
import { formatDateTime } from './format.ts';
import {
  normalizeGenderToEnglish,
  normalizeMaritalStatusToEnglish,
  normalizeRelationToEnglish,
} from './inputLanguage.ts';

export interface ApplicationFormPdfInput {
  applicantName: string;
  email: string;
  memberCode?: string;
  status?: UserStatus;
  submittedAt?: string;
  fundName?: string;
  registrationDetails: UserRegistrationDetails;
  locale?: AppLocale;
}

export interface LoadedPdfImage {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

export type PdfDensityName = 'comfortable' | 'compact' | 'ultra';

export interface ApplicationFormPdfRenderOverrides {
  banglaNameImages?: {
    nameBn?: LoadedPdfImage | null;
    fatherNameBn?: LoadedPdfImage | null;
    motherNameBn?: LoadedPdfImage | null;
    spouseNameBn?: LoadedPdfImage | null;
    nominees?: Array<LoadedPdfImage | null>;
  };
}

interface PdfDensityProfile {
  name: PdfDensityName;
  margin: number;
  bottomGap: number;
  sectionBarH: number;
  sectionBarStep: number;
  sectionGap: number;
  headerLogoSize: number;
  headerTitleSize: number;
  headerTitleLineH: number;
  headerSubtitleSize: number;
  headerCharterSize: number;
  headerCharterLineH: number;
  refBoxW: number;
  refBoxMinH: number;
  refStep: number;
  headerDividerBeforeGap: number;
  headerDividerAfterGap: number;
  kvFontSize: number;
  kvLabelSize: number;
  kvLineH: number;
  kvMinRowH: number;
  kvTopOffset: number;
  kvValueStartOffset: number;
  kvBottomPad: number;
  kvBnImgH: number;
  kvBnReserveH: number;
  kvBnGap: number;
  photoBoxW: number;
  photoMinH: number;
  addrTitleH: number;
  addrFontSize: number;
  addrLabelSize: number;
  addrLineH: number;
  addrRowMinH: number;
  addrRowPad: number;
  addrLabelColW: number;
  nomPhotoW: number;
  nomLblW: number;
  nomFontSize: number;
  nomLabelSize: number;
  nomLineH: number;
  nomTopPad: number;
  nomRowPad: number;
  nomBnReserveH: number;
  nomBnImgH: number;
  nomMinCardH: number;
  declFontSize: number;
  declLineH: number;
  declMetaSize: number;
  declMetaLineH: number;
  declExtraPad: number;
  innerGapExtra: number;
  qrColW: number;
  qrBoxSize: number;
  sigBoxH: number;
  sigFrameW: number;
  sigFrameH: number;
}

const PDF_DENSITY_PROFILES: PdfDensityProfile[] = [
  {
    name: 'comfortable',
    margin: 22,
    bottomGap: 26,
    sectionBarH: 15.5,
    sectionBarStep: 18.5,
    sectionGap: 6.5,
    headerLogoSize: 34,
    headerTitleSize: 12.2,
    headerTitleLineH: 13,
    headerSubtitleSize: 7.9,
    headerCharterSize: 7.0,
    headerCharterLineH: 8.6,
    refBoxW: 202,
    refBoxMinH: 43,
    refStep: 11.5,
    headerDividerBeforeGap: 6,
    headerDividerAfterGap: 7,
    kvFontSize: 7.7,
    kvLabelSize: 6.0,
    kvLineH: 8.5,
    kvMinRowH: 20.5,
    kvTopOffset: 7.2,
    kvValueStartOffset: 15.6,
    kvBottomPad: 3.0,
    kvBnImgH: 8.8,
    kvBnReserveH: 10.2,
    kvBnGap: 1.4,
    photoBoxW: 88,
    photoMinH: 114,
    addrTitleH: 14.5,
    addrFontSize: 7.4,
    addrLabelSize: 6.7,
    addrLineH: 8.4,
    addrRowMinH: 13.0,
    addrRowPad: 4.2,
    addrLabelColW: 82,
    nomPhotoW: 58,
    nomLblW: 58,
    nomFontSize: 7.4,
    nomLabelSize: 6.6,
    nomLineH: 8.4,
    nomTopPad: 12,
    nomRowPad: 2.6,
    nomBnReserveH: 9.5,
    nomBnImgH: 8.4,
    nomMinCardH: 70,
    declFontSize: 7.2,
    declLineH: 8.9,
    declMetaSize: 6.2,
    declMetaLineH: 7.6,
    declExtraPad: 0,
    innerGapExtra: 0,
    qrColW: 70,
    qrBoxSize: 45,
    sigBoxH: 62,
    sigFrameW: 112.5,
    sigFrameH: 30,
  },
  {
    name: 'compact',
    margin: 20,
    bottomGap: 24,
    sectionBarH: 14,
    sectionBarStep: 16.2,
    sectionGap: 4.5,
    headerLogoSize: 31,
    headerTitleSize: 11.6,
    headerTitleLineH: 12.2,
    headerSubtitleSize: 7.6,
    headerCharterSize: 6.8,
    headerCharterLineH: 8.0,
    refBoxW: 196,
    refBoxMinH: 40,
    refStep: 10.8,
    headerDividerBeforeGap: 5,
    headerDividerAfterGap: 5.5,
    kvFontSize: 7.3,
    kvLabelSize: 5.8,
    kvLineH: 7.9,
    kvMinRowH: 18.2,
    kvTopOffset: 6.5,
    kvValueStartOffset: 14.2,
    kvBottomPad: 2.4,
    kvBnImgH: 8.0,
    kvBnReserveH: 9.0,
    kvBnGap: 1.2,
    photoBoxW: 84,
    photoMinH: 104,
    addrTitleH: 13,
    addrFontSize: 7.1,
    addrLabelSize: 6.4,
    addrLineH: 7.8,
    addrRowMinH: 11.6,
    addrRowPad: 3.5,
    addrLabelColW: 78,
    nomPhotoW: 54,
    nomLblW: 55,
    nomFontSize: 7.1,
    nomLabelSize: 6.4,
    nomLineH: 7.8,
    nomTopPad: 10.5,
    nomRowPad: 2.2,
    nomBnReserveH: 8.6,
    nomBnImgH: 7.8,
    nomMinCardH: 64,
    declFontSize: 6.9,
    declLineH: 8.2,
    declMetaSize: 6.0,
    declMetaLineH: 7.2,
    declExtraPad: 0,
    innerGapExtra: 0,
    qrColW: 64,
    qrBoxSize: 41,
    sigBoxH: 55,
    sigFrameW: 101.25,
    sigFrameH: 27,
  },
  {
    name: 'ultra',
    margin: 18,
    bottomGap: 23,
    sectionBarH: 12.5,
    sectionBarStep: 14.5,
    sectionGap: 3.5,
    headerLogoSize: 28,
    headerTitleSize: 11.0,
    headerTitleLineH: 11.5,
    headerSubtitleSize: 7.2,
    headerCharterSize: 6.5,
    headerCharterLineH: 7.5,
    refBoxW: 188,
    refBoxMinH: 36,
    refStep: 9.8,
    headerDividerBeforeGap: 4,
    headerDividerAfterGap: 4.5,
    kvFontSize: 6.9,
    kvLabelSize: 5.6,
    kvLineH: 7.4,
    kvMinRowH: 16.4,
    kvTopOffset: 5.8,
    kvValueStartOffset: 12.8,
    kvBottomPad: 2.0,
    kvBnImgH: 7.3,
    kvBnReserveH: 8.1,
    kvBnGap: 1.0,
    photoBoxW: 78,
    photoMinH: 96,
    addrTitleH: 12,
    addrFontSize: 6.8,
    addrLabelSize: 6.2,
    addrLineH: 7.2,
    addrRowMinH: 10.6,
    addrRowPad: 2.8,
    addrLabelColW: 74,
    nomPhotoW: 50,
    nomLblW: 52,
    nomFontSize: 6.8,
    nomLabelSize: 6.2,
    nomLineH: 7.2,
    nomTopPad: 9.5,
    nomRowPad: 1.8,
    nomBnReserveH: 7.8,
    nomBnImgH: 7.2,
    nomMinCardH: 58,
    declFontSize: 6.6,
    declLineH: 7.6,
    declMetaSize: 5.8,
    declMetaLineH: 6.8,
    declExtraPad: 0,
    innerGapExtra: 0,
    qrColW: 58,
    qrBoxSize: 37,
    sigBoxH: 50,
    sigFrameW: 90,
    sigFrameH: 24,
  },
];

function formatStatusEnglish(status?: UserStatus): string {
  switch (status) {
    case 'active':
      return 'Active Member';
    case 'pending_activation':
      return 'Approved — Awaiting Activation';
    case 'suspended':
      return 'Suspended';
    case 'pending_approval':
    default:
      return 'Pending Admin Review';
  }
}

function sanitizeCapitalizedFileSegment(value: string): string {
  const cleaned = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .split(/\s+/)
    .map((word) => {
      if (/\d/.test(word) || (word.length > 1 && word === word.toUpperCase())) {
        return word.toUpperCase();
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join('-')
    .slice(0, 32)
    .replace(/-+$/g, '');
}

export function buildMembershipApplicationPdfFileName(
  input: Pick<ApplicationFormPdfInput, 'memberCode' | 'applicantName'>,
  date: Date = new Date()
): string {
  const dateStamp = date.toISOString().slice(0, 10);
  const slug =
    sanitizeCapitalizedFileSegment(input.memberCode || input.applicantName) || 'Applicant';
  return `Amanah-Digital-Agreement-${slug}-${dateStamp}.pdf`;
}

/**
 * Loads an image URL (same-origin, ImageKit CORS, or data URL) and converts it
 * via canvas to a jsPDF-safe PNG/JPEG data URL with natural dimensions.
 * Returns null gracefully on error or timeout so PDF export never blocks.
 */
async function loadImageForPdf(
  url?: string,
  preferPng = false,
  maxDimOverride?: number
): Promise<LoadedPdfImage | null> {
  if (!url || typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  return new Promise<LoadedPdfImage | null>((resolve) => {
    let settled = false;
    const finish = (val: LoadedPdfImage | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };

    const timer = window.setTimeout(() => finish(null), 5000);

    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      try {
        const w = img.naturalWidth || 300;
        const h = img.naturalHeight || 300;
        const maxDim = maxDimOverride ?? (preferPng ? 600 : 520);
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
          : canvas.toDataURL('image/jpeg', maxDimOverride ? 0.92 : 0.9);
        finish({ dataUrl, format, width: cw, height: ch });
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}

/**
 * Renders a Bangla name string onto a high-DPI offscreen canvas as a crisp PNG
 * so jsPDF displays authentic Bengali Unicode glyphs alongside English names
 * without font corruption.
 */
async function renderBanglaNameImage(text?: string): Promise<LoadedPdfImage | null> {
  const trimmed = String(text || '').trim();
  if (!trimmed || typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  try {
    const fontsApi = (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
    if (fontsApi?.ready) {
      await Promise.race([
        fontsApi.ready.catch(() => undefined),
        new Promise<void>((resolve) => window.setTimeout(resolve, 400)),
      ]);
    }

    const fontSpec = '600 26px "Manrope", "Anek Bangla", "Baloo Da 2"';
    const measureCanvas = document.createElement('canvas');
    const measureCtx = measureCanvas.getContext('2d');
    if (!measureCtx) return null;
    measureCtx.font = fontSpec;
    const measuredWidth = Math.ceil(measureCtx.measureText(trimmed).width);
    if (measuredWidth <= 0) return null;

    const padX = 4;
    const width = measuredWidth + padX * 2;
    const height = 38;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.font = fontSpec;
    ctx.fillStyle = '#334155';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(trimmed, padX, 27);

    return {
      dataUrl: canvas.toDataURL('image/png'),
      format: 'PNG',
      width,
      height,
    };
  } catch {
    return null;
  }
}

function drawFittedImage(
  doc: jsPDF,
  img: LoadedPdfImage,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  padding = 2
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

function drawLeftAlignedTextImage(
  doc: jsPDF,
  img: LoadedPdfImage,
  x: number,
  y: number,
  maxW: number,
  targetH = 9.0
): number {
  let drawH = targetH;
  let drawW = (img.width / img.height) * drawH;
  if (drawW > maxW) {
    const scale = maxW / drawW;
    drawW = maxW;
    drawH *= scale;
  }
  doc.addImage(img.dataUrl, img.format, x, y, drawW, drawH, undefined, 'FAST');
  return drawH;
}

interface LoadedPdfAssets {
  projectLogoImg: LoadedPdfImage | null;
  qrDataUrl: string | null;
  qrPayload: string;
  memberPhoto: LoadedPdfImage | null;
  signatureImg: LoadedPdfImage | null;
  nidFrontImg: LoadedPdfImage | null;
  nidBackImg: LoadedPdfImage | null;
  nameBnImg: LoadedPdfImage | null;
  fatherNameBnImg: LoadedPdfImage | null;
  motherNameBnImg: LoadedPdfImage | null;
  spouseNameBnImg: LoadedPdfImage | null;
  nomineePhotos: Array<LoadedPdfImage | null>;
  nomineeIdentityImgs: Array<[LoadedPdfImage | null, LoadedPdfImage | null]>;
  nomineeNameBnImgs: Array<LoadedPdfImage | null>;
}

interface KeyValuePair {
  label: string;
  value: string;
  mono?: boolean;
  banglaImg?: LoadedPdfImage | null;
  weight?: number;
  singleLineShrink?: boolean;
  linkUrl?: string;
  allowBlank?: boolean;
}

function renderMainAgreementSection(
  doc: jsPDF,
  profile: PdfDensityProfile,
  input: ApplicationFormPdfInput,
  assets: LoadedPdfAssets,
  dryRun: boolean
): { mainAgreementPages: number; finalY: number } {
  const {
    applicantName,
    email,
    memberCode,
    status,
    submittedAt,
    fundName = 'Amanah Cooperative',
    registrationDetails: reg,
  } = input;

  const nominees = reg.nominees || [];
  const pageWidth = doc.internal.pageSize.getWidth(); // 595.28
  const pageHeight = doc.internal.pageSize.getHeight(); // 841.89
  const margin = profile.margin;
  const contentWidth = pageWidth - margin * 2;
  const bottomLimit = pageHeight - profile.bottomGap;
  let y = margin;
  let mainAgreementPages = 1;

  const ensureSpace = (needed: number) => {
    if (y + needed > bottomLimit) {
      mainAgreementPages += 1;
      if (!dryRun) {
        doc.addPage();
      }
      y = margin;
    }
  };

  const drawSectionBar = (sectionNum: string, title: string) => {
    ensureSpace(profile.sectionBarStep + 2);
    if (!dryRun) {
      doc.setFillColor(236, 253, 245); // emerald-50
      doc.setDrawColor(167, 243, 208); // emerald-200
      doc.setLineWidth(0.6);
      doc.roundedRect(margin, y, contentWidth, profile.sectionBarH, 3, 3, 'FD');

      doc.setFillColor(5, 150, 105); // emerald-600 inset accent pill
      doc.roundedRect(margin + 3.5, y + 2.8, 2.5, profile.sectionBarH - 5.6, 1.2, 1.2, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(profile.name === 'ultra' ? 7.6 : profile.name === 'compact' ? 8.0 : 8.3);
      doc.setTextColor(6, 95, 70);
      doc.text(`${sectionNum}. ${title}`, margin + 10, y + profile.sectionBarH * 0.69);
    }
    y += profile.sectionBarStep;
  };

  // =========================================================================
  // HEADER LEFT: Project Logo + Cooperative Identity
  // =========================================================================
  const refBoxW = profile.refBoxW;
  const headerTopY = y;
  const logoSize = assets.projectLogoImg ? profile.headerLogoSize : 0;
  const headerTextX = margin + (assets.projectLogoImg ? logoSize + 9 : 0);
  const headerLeftW = contentWidth - refBoxW - 12 - (assets.projectLogoImg ? logoSize + 9 : 0);

  if (assets.projectLogoImg && !dryRun) {
    doc.setFillColor(4, 120, 87);
    doc.setDrawColor(16, 185, 129);
    doc.setLineWidth(0.5);
    doc.roundedRect(margin, headerTopY + 1.5, logoSize, logoSize, 5.5, 5.5, 'FD');
    drawFittedImage(
      doc,
      assets.projectLogoImg,
      margin + 1,
      headerTopY + 2.5,
      logoSize - 2,
      logoSize - 2,
      1
    );
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(profile.headerTitleSize);
  const titleLines = doc.splitTextToSize(fundName, headerLeftW) as string[];
  const titleBaselineY = headerTopY + (profile.name === 'ultra' ? 9.5 : 10.5);
  if (!dryRun) {
    doc.setTextColor(15, 23, 42);
    doc.text(titleLines, headerTextX, titleBaselineY);
  }

  const subtitleY =
    titleBaselineY +
    (titleLines.length - 1) * profile.headerTitleLineH +
    (profile.name === 'ultra' ? 9.5 : 10.5);
  if (!dryRun) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(profile.headerSubtitleSize);
    doc.setTextColor(5, 150, 105);
    doc.text('OFFICIAL MEMBERSHIP APPLICATION & DIGITAL AGREEMENT', headerTextX, subtitleY);
  }

  const charterY = subtitleY + (profile.name === 'ultra' ? 8.5 : 9.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(profile.headerCharterSize);
  const charterLines = doc.splitTextToSize(
    'Shariah-Compliant · Interest-Free Qard Hasan · Constitution (Articles 1–22 · Rev. Dec 2026 · VISION-36)',
    headerLeftW
  ) as string[];
  if (!dryRun) {
    doc.setTextColor(71, 85, 105);
    doc.text(charterLines, headerTextX, charterY);
  }

  const leftBottomY = Math.max(
    headerTopY + 1.5 + logoSize + 1.5,
    charterY + (charterLines.length - 1) * profile.headerCharterLineH + 2.5
  );

  // Header Right: Application Reference Box
  const refBoxX = pageWidth - margin - refBoxW;
  const refBoxY = headerTopY;
  const refBoxH = Math.max(profile.refBoxMinH, leftBottomY - headerTopY);
  const submittedLabel = formatDateTime(submittedAt || new Date().toISOString());

  if (!dryRun) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.75);
    doc.roundedRect(refBoxX, refBoxY, refBoxW, refBoxH, 4, 4, 'FD');

    const refLines = [
      { k: 'Ref / Member ID:', v: memberCode || 'Pending' },
      { k: 'Status:', v: formatStatusEnglish(status) },
      { k: 'Submitted:', v: submittedLabel },
    ];
    const refStartY = refBoxY + (refBoxH - (refLines.length - 1) * profile.refStep) / 2 + 2.2;
    refLines.forEach((line, idx) => {
      const ry = refStartY + idx * profile.refStep;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(profile.name === 'ultra' ? 6.5 : 6.9);
      doc.setTextColor(100, 116, 139);
      doc.text(line.k, refBoxX + 8, ry);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(line.v, refBoxX + refBoxW - 8, ry, {
        align: 'right',
        maxWidth: refBoxW - 76,
      });
    });
  }

  y = Math.max(leftBottomY, refBoxY + refBoxH) + profile.headerDividerBeforeGap;
  if (!dryRun) {
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.7);
    doc.line(margin, y, pageWidth - margin, y);
  }
  y += profile.headerDividerAfterGap;

  // =========================================================================
  // KEY-VALUE GRID HELPERS (weighted columns + optional single-line fit)
  // =========================================================================
  const measureKeyValueRow = (w: number, pairs: KeyValuePair[]) => {
    const totalWeight = pairs.reduce((sum, p) => sum + (p.weight ?? 1), 0) || pairs.length;
    const colWidths = pairs.map((p) => (w * (p.weight ?? 1)) / totalWeight);

    let maxContentH = profile.kvLineH;
    const cellLayouts = pairs.map((p, idx) => {
      const colW = colWidths[idx];
      const maxTextW = Math.max(24, colW - 10);
      const fontName = p.mono ? 'courier' : 'helvetica';
      let chosenSize = profile.kvFontSize;
      doc.setFont(fontName, 'bold');
      doc.setFontSize(chosenSize);

      const displayText = p.allowBlank ? p.value || '' : p.value || '—';
      if (p.singleLineShrink && displayText.length > 0) {
        let testSize = profile.kvFontSize;
        const minShrink = Math.max(5.5, profile.kvFontSize - 1.5);
        while (testSize >= minShrink) {
          doc.setFontSize(testSize);
          const candidate = doc.splitTextToSize(displayText, maxTextW) as string[];
          if (candidate.length <= 1) {
            chosenSize = testSize;
            break;
          }
          testSize = Number((testSize - 0.25).toFixed(2));
        }
        // If even at minShrink it wraps, keep readable size (~0.5pt below base)
        doc.setFontSize(chosenSize);
        if ((doc.splitTextToSize(displayText, maxTextW) as string[]).length > 1) {
          chosenSize = Math.max(6.0, profile.kvFontSize - 0.5);
          doc.setFontSize(chosenSize);
        }
      }

      const lines = displayText
        ? (doc.splitTextToSize(displayText, maxTextW) as string[])
        : ([] as string[]);
      const effectiveLineH =
        chosenSize < profile.kvFontSize
          ? profile.kvLineH * (chosenSize / profile.kvFontSize)
          : profile.kvLineH;
      const textH = Math.max(1, lines.length) * effectiveLineH;
      const bnH = p.banglaImg ? profile.kvBnReserveH : 0;
      maxContentH = Math.max(maxContentH, textH + bnH);

      return { colW, lines, fontSize: chosenSize, effectiveLineH };
    });

    const rowH = Math.max(
      profile.kvMinRowH,
      profile.kvValueStartOffset - profile.kvLineH + 2 + maxContentH + profile.kvBottomPad
    );
    return { colWidths, cellLayouts, rowH };
  };

  const drawKeyValueRow = (
    x: number,
    w: number,
    pairs: KeyValuePair[],
    rowY: number
  ): number => {
    const { cellLayouts, rowH } = measureKeyValueRow(w, pairs);

    if (!dryRun) {
      let cx = x;
      pairs.forEach((p, idx) => {
        const layout = cellLayouts[idx];
        const colW = layout.colW;
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.5);
        doc.rect(cx, rowY, colW, rowH, 'FD');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(profile.kvLabelSize);
        doc.setTextColor(100, 116, 139);
        doc.text(p.label.toUpperCase(), cx + 5, rowY + profile.kvTopOffset);

        if (layout.lines.length > 0) {
          doc.setFont(p.mono ? 'courier' : 'helvetica', 'bold');
          doc.setFontSize(layout.fontSize);
          doc.setTextColor(15, 23, 42);
          doc.text(layout.lines, cx + 5, rowY + profile.kvValueStartOffset);
        }

        if (p.banglaImg) {
          const bnY =
            rowY +
            profile.kvValueStartOffset +
            (layout.lines.length - 1) * layout.effectiveLineH +
            profile.kvBnGap;
          drawLeftAlignedTextImage(
            doc,
            p.banglaImg,
            cx + 5,
            bnY,
            Math.max(20, colW - 10),
            profile.kvBnImgH
          );
        }

        if (p.linkUrl && /^https?:\/\//i.test(p.linkUrl)) {
          doc.link(cx, rowY, colW, rowH, { url: p.linkUrl });
        }

        cx += colW;
      });
    }

    return rowY + rowH;
  };

  // =========================================================================
  // SECTION 01: Personal, Account & Employment Details + Passport Photo Box
  // =========================================================================
  drawSectionBar('01', 'PERSONAL, ACCOUNT & EMPLOYMENT INFORMATION');

  const photoBoxW = profile.photoBoxW;
  const detailsGridW = contentWidth - photoBoxW - 9;
  const photoBoxX = margin + detailsGridW + 9;
  const section1TopY = y;

  const formattedApplicantDob = isoToDdMmYyyy(reg.dateOfBirth) || reg.dateOfBirth || '—';

  y = drawKeyValueRow(
    margin,
    detailsGridW,
    [
      { label: 'Full Legal Name', value: applicantName, banglaImg: assets.nameBnImg, weight: 0.65 },
      { label: 'Gender', value: normalizeGenderToEnglish(reg.gender), weight: 0.35 },
    ],
    y
  );
  y = drawKeyValueRow(
    margin,
    detailsGridW,
    [
      { label: "Father's Name", value: reg.fatherName || '—', banglaImg: assets.fatherNameBnImg },
      { label: "Mother's Name", value: reg.motherName || '—', banglaImg: assets.motherNameBnImg },
    ],
    y
  );
  y = drawKeyValueRow(
    margin,
    detailsGridW,
    reg.spouseName || reg.spouseNameBn
      ? [
          { label: 'Date of Birth', value: formattedApplicantDob, mono: true, weight: 0.25 },
          {
            label: 'Marital Status',
            value: normalizeMaritalStatusToEnglish(reg.maritalStatus),
            weight: 0.23,
          },
          {
            label: 'Spouse Name',
            value: reg.spouseName || '—',
            banglaImg: assets.spouseNameBnImg,
            weight: 0.52,
          },
        ]
      : [
          { label: 'Date of Birth', value: formattedApplicantDob, mono: true },
          {
            label: 'Marital Status',
            value: normalizeMaritalStatusToEnglish(reg.maritalStatus),
          },
        ],
    y
  );
  y = drawKeyValueRow(
    margin,
    detailsGridW,
    reg.secondaryEmail
      ? [
          {
            label: 'Primary Email',
            value: email,
            mono: true,
            weight: 0.38,
            singleLineShrink: true,
          },
          {
            label: 'Secondary Email (Optional)',
            value: reg.secondaryEmail,
            mono: true,
            weight: 0.38,
            singleLineShrink: true,
          },
          { label: 'Mobile Number', value: reg.mobile, mono: true, weight: 0.24 },
        ]
      : [
          {
            label: 'Primary Email',
            value: email,
            mono: true,
            weight: 0.62,
            singleLineShrink: true,
          },
          { label: 'Mobile Number', value: reg.mobile, mono: true, weight: 0.38 },
        ],
    y
  );
  y = drawKeyValueRow(
    margin,
    detailsGridW,
    [
      { label: 'National ID (NID)', value: reg.nid, mono: true, weight: 0.44 },
      {
        label: 'Reference (Existing Member)',
        value: reg.referenceMemberName,
        weight: 0.56,
        singleLineShrink: true,
      },
    ],
    y
  );
  y = drawKeyValueRow(
    margin,
    detailsGridW,
    [
      { label: 'Occupation', value: reg.occupation, weight: 0.44 },
      { label: 'Company / Organization', value: reg.companyOrganization, weight: 0.56 },
    ],
    y
  );

  // Draw Passport Photo Frame on the right, flush with Section 01 table bottom
  const section1GridH = y - section1TopY;
  const photoFrameH = Math.max(profile.photoMinH, section1GridH);
  const photoFooterH = 14;
  const photoAvailH = photoFrameH - photoFooterH;
  const innerSlotH = Math.min(112, photoAvailH - 10);
  const innerSlotW = photoBoxW - 10;
  const innerSlotX = photoBoxX + 5;
  const innerSlotY = section1TopY + (photoAvailH - innerSlotH) / 2 + 1;

  if (!dryRun) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.7);
    doc.roundedRect(photoBoxX, section1TopY, photoBoxW, photoFrameH, 4, 4, 'FD');

    if (assets.memberPhoto) {
      drawFittedImage(
        doc,
        assets.memberPhoto,
        innerSlotX - 2,
        innerSlotY - 2,
        innerSlotW + 4,
        innerSlotH + 4,
        1
      );
    } else if (reg.gender === 'female') {
      doc.setDrawColor(167, 243, 208);
      doc.setLineDashPattern([3, 2], 0);
      doc.rect(innerSlotX, innerSlotY, innerSlotW, innerSlotH);
      doc.setLineDashPattern([], 0);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.0);
      doc.setTextColor(5, 150, 105);
      doc.text('Female', photoBoxX + photoBoxW / 2, innerSlotY + innerSlotH / 2 - 3, {
        align: 'center',
      });
      doc.text('Photo Exempt', photoBoxX + photoBoxW / 2, innerSlotY + innerSlotH / 2 + 6.5, {
        align: 'center',
      });
    } else {
      doc.setDrawColor(203, 213, 225);
      doc.setLineDashPattern([3, 2], 0);
      doc.rect(innerSlotX, innerSlotY, innerSlotW, innerSlotH);
      doc.setLineDashPattern([], 0);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.0);
      doc.setTextColor(148, 163, 184);
      doc.text('Applicant', photoBoxX + photoBoxW / 2, innerSlotY + innerSlotH / 2 - 3, {
        align: 'center',
      });
      doc.text('Photo', photoBoxX + photoBoxW / 2, innerSlotY + innerSlotH / 2 + 6.5, {
        align: 'center',
      });
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.4);
    doc.setTextColor(71, 85, 105);
    doc.text('APPLICANT PHOTO', photoBoxX + photoBoxW / 2, section1TopY + photoFrameH - 5, {
      align: 'center',
    });
  }

  y = Math.max(y, section1TopY + photoFrameH) + profile.sectionGap;

  // =========================================================================
  // PRIMARY TRANSACTION BANK INFORMATION (if provided)
  // =========================================================================
  let nextSectionNumber = 2;
  const bank = reg.primaryBankInfo;
  const hasBankInfo = Boolean(
    bank?.bankName || bank?.branchName || bank?.accountName || bank?.accountNo
  );
  if (hasBankInfo) {
    const bankRow1 = [
      { label: 'Bank Name', value: bank?.bankName || '—', singleLineShrink: true },
      { label: 'Branch Name', value: bank?.branchName || '—', singleLineShrink: true },
    ];
    const bankRow2 = [
      { label: 'Account Name', value: bank?.accountName || '—', singleLineShrink: true },
      {
        label: 'Account No',
        value: bank?.accountNo || '—',
        mono: Boolean(bank?.accountNo),
        singleLineShrink: true,
      },
    ];
    const bankBlockH =
      profile.sectionBarStep +
      measureKeyValueRow(contentWidth, bankRow1).rowH +
      measureKeyValueRow(contentWidth, bankRow2).rowH;
    ensureSpace(bankBlockH);
    drawSectionBar(`0${nextSectionNumber}`, 'PRIMARY TRANSACTION BANK INFORMATION');
    nextSectionNumber += 1;

    y = drawKeyValueRow(margin, contentWidth, bankRow1, y);
    y = drawKeyValueRow(margin, contentWidth, bankRow2, y);
    y += profile.sectionGap;
  }

  // =========================================================================
  // OPTIONAL SECTION: Social Media Profiles (always shown; blanked if unfilled)
  // =========================================================================
  const social = reg.socialMedia;
  const whatsappVal = social?.whatsapp?.trim() || '';
  const facebookVal = social?.facebook?.trim() || '';
  const linkedinVal = social?.linkedin?.trim() || '';
  const socialPairs: KeyValuePair[] = [
    {
      label: 'WhatsApp',
      value: whatsappVal,
      mono: Boolean(whatsappVal),
      weight: 0.22,
      singleLineShrink: true,
      allowBlank: true,
    },
    {
      label: 'Facebook Profile',
      value: facebookVal,
      weight: 0.39,
      singleLineShrink: true,
      linkUrl: facebookVal || undefined,
      allowBlank: true,
    },
    {
      label: 'LinkedIn Profile',
      value: linkedinVal,
      weight: 0.39,
      singleLineShrink: true,
      linkUrl: linkedinVal || undefined,
      allowBlank: true,
    },
  ];
  const socialBlockH =
    profile.sectionBarStep + measureKeyValueRow(contentWidth, socialPairs).rowH;
  ensureSpace(socialBlockH);
  drawSectionBar(`0${nextSectionNumber}`, 'SOCIAL MEDIA PROFILES (OPTIONAL)');
  nextSectionNumber += 1;

  y = drawKeyValueRow(margin, contentWidth, socialPairs, y);
  y += profile.sectionGap;

  // =========================================================================
  // RESIDENTIAL ADDRESSES
  // =========================================================================
  const addrGap = 8;
  const addrColW = (contentWidth - addrGap) / 2;

  const buildAddressRows = (
    details: StructuredBdAddress | undefined,
    fallback: string
  ): Array<{ label: string; value: string }> => {
    if (details && (details.careOf || details.villageRoadHouse || details.district)) {
      return [
        { label: 'Care Of (C/O)', value: details.careOf || '—' },
        { label: 'Village / Road / House', value: details.villageRoadHouse || '—' },
        {
          label: 'Division / District',
          value: [details.division, details.district].filter(Boolean).join(' · ') || '—',
        },
        { label: 'Upazila / P.S.', value: details.upazila || '—' },
        {
          label: 'Post Office & Code',
          value: details.postOffice
            ? `${details.postOffice}${details.postCode ? ` (${details.postCode})` : ''}`
            : details.postCode || '—',
        },
      ];
    }
    return [{ label: 'Full Address', value: fallback || '—' }];
  };

  const presentRows = buildAddressRows(reg.presentAddressDetails, reg.presentAddress);
  const permanentRows = buildAddressRows(reg.permanentAddressDetails, reg.permanentAddress);

  const measureAddrCardHeight = (rows: Array<{ label: string; value: string }>) => {
    let h = profile.addrTitleH;
    const valW = Math.max(60, addrColW - profile.addrLabelColW - 8);
    for (const r of rows) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(profile.addrFontSize);
      const valLines = doc.splitTextToSize(r.value, valW) as string[];
      h += Math.max(profile.addrRowMinH, valLines.length * profile.addrLineH + profile.addrRowPad);
    }
    return h + 2;
  };

  const addrBoxH = Math.max(
    measureAddrCardHeight(presentRows),
    measureAddrCardHeight(permanentRows)
  );
  ensureSpace(profile.sectionBarStep + addrBoxH);
  drawSectionBar(`0${nextSectionNumber}`, 'RESIDENTIAL ADDRESSES');
  nextSectionNumber += 1;

  const drawAddressCard = (
    cardX: number,
    cardY: number,
    cardTitle: string,
    rows: Array<{ label: string; value: string }>,
    fixedH: number
  ) => {
    if (dryRun) return;
    const valW = Math.max(60, addrColW - profile.addrLabelColW - 8);

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.6);
    doc.roundedRect(cardX, cardY, addrColW, fixedH, 3.5, 3.5, 'FD');

    doc.setFillColor(241, 245, 249);
    doc.roundedRect(cardX, cardY, addrColW, profile.addrTitleH, 3.5, 3.5, 'F');
    doc.rect(cardX, cardY + profile.addrTitleH - 5, addrColW, 5, 'F');
    doc.setDrawColor(226, 232, 240);
    doc.line(cardX, cardY + profile.addrTitleH, cardX + addrColW, cardY + profile.addrTitleH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(profile.addrFontSize + 0.1);
    doc.setTextColor(30, 41, 59);
    doc.text(cardTitle, cardX + 7.5, cardY + profile.addrTitleH * 0.69);

    let ry = cardY + profile.addrTitleH;
    rows.forEach((r, idx) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(profile.addrFontSize);
      const valLines = doc.splitTextToSize(r.value, valW) as string[];
      const lineH = Math.max(
        profile.addrRowMinH,
        valLines.length * profile.addrLineH + profile.addrRowPad
      );

      if (idx > 0) {
        doc.setDrawColor(241, 245, 249);
        doc.setLineWidth(0.4);
        doc.line(cardX + 5, ry, cardX + addrColW - 5, ry);
      }

      const textBaseline =
        ry +
        (lineH - (valLines.length - 1) * profile.addrLineH) / 2 +
        profile.addrFontSize * 0.34;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(profile.addrLabelSize);
      doc.setTextColor(100, 116, 139);
      doc.text(r.label, cardX + 7.5, textBaseline);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(profile.addrFontSize);
      doc.setTextColor(15, 23, 42);
      doc.text(valLines, cardX + profile.addrLabelColW, textBaseline);

      ry += lineH;
    });
  };

  drawAddressCard(margin, y, 'Present Address', presentRows, addrBoxH);
  drawAddressCard(margin + addrColW + addrGap, y, 'Permanent Address', permanentRows, addrBoxH);
  y += addrBoxH + profile.sectionGap;

  // =========================================================================
  // NOMINEE INFORMATION
  // =========================================================================
  if (nominees.length === 0) {
    ensureSpace(profile.sectionBarStep + 16);
    drawSectionBar(`0${nextSectionNumber}`, 'NOMINEE INFORMATION');
    nextSectionNumber += 1;
    if (!dryRun) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(profile.nomFontSize);
      doc.setTextColor(100, 116, 139);
      doc.text('No nominee details attached.', margin + 4, y + 8);
    }
    y += 15;
  } else {
    nominees.forEach((nominee, idx) => {
      const nomPhoto = assets.nomineePhotos[idx] || null;
      const nomNameBnImg = assets.nomineeNameBnImgs[idx] || null;
      const nomPhotoW = profile.nomPhotoW;
      const nomPadX = 8;
      const nomInfoW = contentWidth - nomPadX * 2 - nomPhotoW - 9;
      const nomColGap = 8;
      const nomColW = (nomInfoW - nomColGap) / 2;
      const nomLblW = profile.nomLblW;
      const nomValMaxW = Math.max(40, nomColW - nomLblW - 2);

      const wrapNomVal = (val: string, mono = false, maxW = nomValMaxW) => {
        doc.setFont(mono ? 'courier' : 'helvetica', 'normal');
        doc.setFontSize(profile.nomFontSize);
        return doc.splitTextToSize(val || '—', maxW) as string[];
      };

      const formattedNomDob =
        isoToDdMmYyyy(nominee.dateOfBirth) || nominee.dateOfBirth || '—';
      const nameLines = wrapNomVal(nominee.name);
      const relationLines = wrapNomVal(normalizeRelationToEnglish(nominee.relation));
      const dobLines = wrapNomVal(formattedNomDob, true);
      const genderLines = wrapNomVal(normalizeGenderToEnglish(nominee.gender));
      const occLines = wrapNomVal(nominee.occupation);
      const nidLines = wrapNomVal(nominee.nidOrBirthReg, true);
      const mobileLines = wrapNomVal(nominee.mobile || '—', true);
      const addrLines = wrapNomVal(
        nominee.address || '—',
        false,
        Math.max(80, nomInfoW - nomLblW - 2)
      );

      const extraBnH = nomNameBnImg ? profile.nomBnReserveH : 0;
      const row1H =
        Math.max(nameLines.length, relationLines.length) * profile.nomLineH +
        profile.nomRowPad +
        extraBnH;
      const row2H =
        Math.max(dobLines.length, genderLines.length) * profile.nomLineH + profile.nomRowPad;
      const row3H =
        Math.max(occLines.length, nidLines.length) * profile.nomLineH + profile.nomRowPad;
      const row4H = mobileLines.length * profile.nomLineH + profile.nomRowPad;
      const row5H = Math.max(
        profile.nomLineH + profile.nomRowPad,
        addrLines.length * profile.nomLineH + profile.nomRowPad
      );
      const nomTopPad = profile.nomTopPad;
      const cardH = Math.max(
        profile.nomMinCardH + (nomNameBnImg ? Math.round(extraBnH * 0.6) : 0),
        nomTopPad + row1H + row2H + row3H + row4H + row5H + 3.5
      );

      if (idx === 0) {
        ensureSpace(profile.sectionBarStep + cardH);
        drawSectionBar(`0${nextSectionNumber}`, 'NOMINEE INFORMATION');
        nextSectionNumber += 1;
      } else {
        ensureSpace(cardH + 4);
      }

      const cardY = y;
      if (!dryRun) {
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.6);
        doc.roundedRect(margin, cardY, contentWidth, cardH, 3.5, 3.5, 'FD');

        const colA = margin + nomPadX;
        const colB = colA + nomColW + nomColGap;
        let ny = cardY + nomTopPad;

        const drawNomFieldLines = (
          fx: number,
          fy: number,
          lbl: string,
          lines: string[],
          mono = false
        ) => {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(profile.nomLabelSize);
          doc.setTextColor(100, 116, 139);
          doc.text(`${lbl}:`, fx, fy);
          doc.setFont(mono ? 'courier' : 'helvetica', 'normal');
          doc.setFontSize(profile.nomFontSize);
          doc.setTextColor(15, 23, 42);
          doc.text(lines, fx + nomLblW, fy);
        };

        drawNomFieldLines(colA, ny, 'Full Name', nameLines);
        drawNomFieldLines(colB, ny, 'Relation', relationLines);
        if (nomNameBnImg) {
          const bnY = ny + (nameLines.length - 1) * profile.nomLineH + 1.4;
          drawLeftAlignedTextImage(
            doc,
            nomNameBnImg,
            colA + nomLblW,
            bnY,
            nomValMaxW,
            profile.nomBnImgH
          );
        }
        ny += row1H;

        drawNomFieldLines(colA, ny, 'Date of Birth', dobLines, true);
        drawNomFieldLines(colB, ny, 'Gender', genderLines);
        ny += row2H;

        drawNomFieldLines(colA, ny, 'Occupation', occLines);
        drawNomFieldLines(colB, ny, 'NID / Birth Reg', nidLines, true);
        ny += row3H;

        drawNomFieldLines(colA, ny, 'Mobile', mobileLines, true);
        ny += row4H;

        drawNomFieldLines(colA, ny, 'Address', addrLines);

        // Nominee photo box on the right, vertically centered inside card body
        const nPhotoX = margin + contentWidth - nomPhotoW - nomPadX;
        const nPhotoH = Math.min(nomPhotoW, Math.max(44, cardH - 12));
        const nPhotoY = cardY + (cardH - nPhotoH) / 2;

        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(nPhotoX, nPhotoY, nomPhotoW, nPhotoH, 3, 3, 'FD');

        if (nominee.gender === 'female') {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(6.1);
          doc.setTextColor(5, 150, 105);
          doc.text('Female', nPhotoX + nomPhotoW / 2, nPhotoY + nPhotoH / 2 - 2, {
            align: 'center',
          });
          doc.text('Photo Exempt', nPhotoX + nomPhotoW / 2, nPhotoY + nPhotoH / 2 + 6, {
            align: 'center',
          });
        } else if (nomPhoto) {
          drawFittedImage(doc, nomPhoto, nPhotoX + 2, nPhotoY + 2, nomPhotoW - 4, nPhotoH - 4, 1);
        } else {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(6.1);
          doc.setTextColor(148, 163, 184);
          doc.text('Nominee', nPhotoX + nomPhotoW / 2, nPhotoY + nPhotoH / 2 - 2, {
            align: 'center',
          });
          doc.text('Photo', nPhotoX + nomPhotoW / 2, nPhotoY + nPhotoH / 2 + 6, {
            align: 'center',
          });
        }
      }

      y = cardY + cardH + (idx < nominees.length - 1 ? 4 : profile.sectionGap);
    });
  }

  // =========================================================================
  // DIGITAL AGREEMENT DECLARATION, ATTACHMENTS CHECKLIST & 300x80 SIGNATURE BLOCK
  // Pre-measure full block so this section stays intact with signatures
  // =========================================================================
  const agreement = reg.digitalAgreement;
  const declarationText =
    agreement?.declarationText ||
    `I hereby declare that all personal, address, employment, and nominee information provided in this membership application is true, accurate, and complete. By signing and submitting this application, I execute my official Digital Membership Agreement with ${fundName} and agree to abide by the Constitution Charter (Articles 1–22 · Rev. Dec 2026 · VISION-36) and governance policies, including monthly savings obligations and Shariah-compliant interest-free Qard Hasan principles.`;
  const agreementMetaLine = agreement
    ? `Agreement ID: ${agreement.agreementId}  ·  Signed: ${formatDateTime(agreement.signedAt)}${
        agreement.activatedAt ? `  ·  Activated: ${formatDateTime(agreement.activatedAt)}` : ''
      }  ·  SHA-256: ${agreement.sha256Hash.slice(0, 16).toUpperCase()}…`
    : null;

  const checklistPairs: KeyValuePair[] = [
    {
      label: 'Member Portrait Photo',
      value: reg.photoUrl
        ? 'Attached'
        : reg.gender === 'female'
          ? 'Exempt (Female)'
          : 'Not Attached',
      weight: 0.21,
    },
    {
      label: 'Applicant NID Scans',
      value:
        reg.nidFrontUrl && reg.nidBackUrl
          ? 'Attached (Front & Back)'
          : reg.nidFrontUrl || reg.nidBackUrl
            ? 'Partial Upload'
            : 'Not Attached',
      weight: 0.25,
    },
    {
      label: 'Signature (300 × 80 px)',
      value: reg.signatureUrl ? 'Attached (Verified)' : 'Not Attached',
      weight: 0.22,
    },
    {
      label: 'Digital Membership Agreement',
      value: agreement
        ? `Saved · ${agreement.agreementId}`
        : reg.agreementPhotoUrl
          ? 'Attached (Legacy Upload)'
          : 'Saved (Encrypted Record)',
      mono: Boolean(agreement),
      weight: 0.32,
      singleLineShrink: true,
    },
  ];
  const checklistRowH = measureKeyValueRow(contentWidth, checklistPairs).rowH;

  const hasQr = Boolean(assets.qrDataUrl);
  const qrColW = hasQr ? profile.qrColW : 0;
  const declPadX = 8;
  const declTextW = contentWidth - declPadX * 2 - (hasQr ? qrColW + 9 : 0);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(profile.declFontSize);
  const declLines = doc.splitTextToSize(declarationText, declTextW) as string[];

  let metaLines: string[] = [];
  if (agreementMetaLine) {
    doc.setFont('courier', 'bold');
    doc.setFontSize(profile.declMetaSize);
    metaLines = doc.splitTextToSize(agreementMetaLine, declTextW) as string[];
  }

  const declHalfExtra = profile.declExtraPad / 2;
  const declTopPad = (profile.name === 'ultra' ? 9 : 10) + declHalfExtra;
  const declBodyBottomY = declTopPad + (declLines.length - 1) * profile.declLineH;
  const declTextH = agreementMetaLine
    ? declBodyBottomY +
      5 +
      profile.declMetaLineH +
      1 +
      (metaLines.length - 1) * profile.declMetaLineH +
      5.5 +
      declHalfExtra
    : declBodyBottomY + 6.5 + declHalfExtra;
  const minQrDeclH = (hasQr ? profile.qrBoxSize + 15 : 0) + profile.declExtraPad;
  const declH = Math.max(declTextH, minQrDeclH);
  const innerGap = (profile.name === 'ultra' ? 3.5 : 4.5) + profile.innerGapExtra;
  const sigBoxH = profile.sigBoxH;
  const totalAgreementBlockH =
    profile.sectionBarStep + checklistRowH + innerGap + declH + innerGap + sigBoxH;

  ensureSpace(totalAgreementBlockH);
  drawSectionBar(`0${nextSectionNumber}`, 'DIGITAL AGREEMENT DECLARATION, VERIFICATION & SIGNATURES');

  // Attachments & Digital Agreement Verification Strip
  y = drawKeyValueRow(margin, contentWidth, checklistPairs, y);
  y += innerGap;

  // Declaration Box + Embedded QR Verification Seal
  if (!dryRun) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.55);
    doc.roundedRect(margin, y, contentWidth, declH, 3.5, 3.5, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(profile.declFontSize);
    doc.setTextColor(51, 65, 85);
    doc.text(declLines, margin + declPadX, y + declTopPad);

    if (agreementMetaLine) {
      const metaDividerY = y + declBodyBottomY + 4.5;
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.4);
      doc.line(margin + declPadX, metaDividerY, margin + declPadX + declTextW, metaDividerY);

      doc.setFont('courier', 'bold');
      doc.setFontSize(profile.declMetaSize);
      doc.setTextColor(5, 150, 105);
      doc.text(metaLines, margin + declPadX, metaDividerY + profile.declMetaLineH + 1);
    }

    if (assets.qrDataUrl) {
      const qrDividerX = margin + contentWidth - qrColW - 4;
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.45);
      doc.line(qrDividerX, y + 4.5, qrDividerX, y + declH - 4.5);

      const qrBoxSize = profile.qrBoxSize;
      const qrBlockH = qrBoxSize + 7.5;
      const qrX = qrDividerX + (qrColW + 4 - qrBoxSize) / 2;
      const qrY = y + (declH - qrBlockH) / 2;

      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.5);
      doc.roundedRect(qrX, qrY, qrBoxSize, qrBoxSize, 2, 2, 'FD');
      doc.addImage(
        assets.qrDataUrl,
        'PNG',
        qrX + 1.5,
        qrY + 1.5,
        qrBoxSize - 3,
        qrBoxSize - 3,
        undefined,
        'FAST'
      );
      if (/^https?:\/\//i.test(assets.qrPayload)) {
        doc.link(qrX, qrY, qrBoxSize, qrBoxSize, { url: assets.qrPayload });
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.2);
      doc.setTextColor(51, 65, 85);
      doc.text('SCAN TO VERIFY', qrDividerX + (qrColW + 4) / 2, qrY + qrBoxSize + 6.8, {
        align: 'center',
      });
    }
  }
  y += declH + innerGap;

  // Dual Signature Blocks (Applicant 300x80 Signature + Admin Office Use Only)
  if (!dryRun) {
    const sigBoxGap = 10;
    const sigBoxW = (contentWidth - sigBoxGap) / 2;
    const sigLineY = y + sigBoxH - 18.5;
    const sigLabelY = y + sigBoxH - 10;
    const sigSubY = y + sigBoxH - 3.5;

    // Left: Applicant Signature
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.6);
    doc.roundedRect(margin, y, sigBoxW, sigBoxH, 3.5, 3.5, 'FD');

    const sigFrameW = profile.sigFrameW;
    const sigFrameH = profile.sigFrameH; // exact 300x80 (15:4) proportion
    const sigFrameX = margin + (sigBoxW - sigFrameW) / 2;
    const sigFrameY = y + Math.max(2.5, (sigLineY - y - sigFrameH) / 2);

    if (assets.signatureImg) {
      drawFittedImage(doc, assets.signatureImg, sigFrameX, sigFrameY, sigFrameW, sigFrameH, 1.5);
    } else {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(profile.name === 'ultra' ? 6.3 : 6.8);
      doc.setTextColor(148, 163, 184);
      doc.text(
        'Applicant Signature (300 × 80 px)',
        margin + sigBoxW / 2,
        sigFrameY + sigFrameH / 2 + 2,
        { align: 'center' }
      );
    }

    doc.setDrawColor(148, 163, 184);
    doc.line(margin + 20, sigLineY, margin + sigBoxW - 20, sigLineY);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(profile.name === 'ultra' ? 6.8 : 7.3);
    doc.setTextColor(30, 41, 59);
    doc.text('Applicant Signature', margin + sigBoxW / 2, sigLabelY, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(profile.name === 'ultra' ? 6.0 : 6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`${applicantName} · ${submittedLabel}`, margin + sigBoxW / 2, sigSubY, {
      align: 'center',
      maxWidth: sigBoxW - 14,
    });

    // Right: Office Use Only (Admin Verification)
    const rightSigX = margin + sigBoxW + sigBoxGap;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.6);
    doc.roundedRect(rightSigX, y, sigBoxW, sigBoxH, 3.5, 3.5, 'FD');

    const officeTitleY = y + (profile.name === 'ultra' ? 9 : 11);
    const officeRow1Y = y + (sigLineY - y) * 0.50;
    const officeRow2Y = y + (sigLineY - y) * 0.76;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(profile.name === 'ultra' ? 6.1 : 6.6);
    doc.setTextColor(100, 116, 139);
    doc.text('FOR OFFICE USE ONLY', rightSigX + sigBoxW / 2, officeTitleY, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(profile.name === 'ultra' ? 6.3 : 6.8);
    doc.setTextColor(100, 116, 139);
    doc.text('Official Member ID:', rightSigX + 16, officeRow1Y);
    doc.text('Approval Date:', rightSigX + 16, officeRow2Y);

    doc.setDrawColor(180, 192, 206);
    doc.setLineWidth(0.45);
    doc.line(rightSigX + 82, officeRow1Y + 0.5, rightSigX + sigBoxW - 16, officeRow1Y + 0.5);
    doc.line(rightSigX + 82, officeRow2Y + 0.5, rightSigX + sigBoxW - 16, officeRow2Y + 0.5);

    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.6);
    doc.line(rightSigX + 20, sigLineY, rightSigX + sigBoxW - 20, sigLineY);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(profile.name === 'ultra' ? 6.8 : 7.3);
    doc.setTextColor(30, 41, 59);
    doc.text('Authorized Administrator Signature & Seal', rightSigX + sigBoxW / 2, sigLabelY, {
      align: 'center',
    });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(profile.name === 'ultra' ? 6.0 : 6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`${fundName} Administration`, rightSigX + sigBoxW / 2, sigSubY, {
      align: 'center',
      maxWidth: sigBoxW - 14,
    });
  }
  y += sigBoxH;

  return { mainAgreementPages, finalY: y };
}

/**
 * Builds the official A4 jsPDF document for an Amanah Cooperative Membership
 * Application & Digital Agreement, automatically selecting the most legible
 * layout density so the complete Main Agreement (Sections 01 through Digital
 * Agreement & Signatures, including optional Bank Info and Social Media)
 * fits cleanly onto Page 1 before any optional Identity Document Appendix page.
 */
export interface ApplicationFormPdfBuildResult {
  doc: jsPDF;
  density: PdfDensityName;
  mainAgreementPages: number;
  totalPages: number;
  page1FinalY: number;
}

function scaleProfileVerticalSpacing(base: PdfDensityProfile, factor: number): PdfDensityProfile {
  if (factor <= 0) return base;
  const t = Math.min(1, Math.max(0, factor));
  return {
    ...base,
    sectionGap: base.sectionGap + 10.5 * t,
    sectionBarH: base.sectionBarH + 2.8 * t,
    sectionBarStep: base.sectionBarStep + 4.2 * t,
    headerDividerBeforeGap: base.headerDividerBeforeGap + 4.5 * t,
    headerDividerAfterGap: base.headerDividerAfterGap + 4.5 * t,
    kvMinRowH: base.kvMinRowH + 5.0 * t,
    kvTopOffset: base.kvTopOffset + 1.0 * t,
    kvValueStartOffset: base.kvValueStartOffset + 1.8 * t,
    kvBottomPad: base.kvBottomPad + 2.4 * t,
    addrTitleH: base.addrTitleH + 2.5 * t,
    addrRowMinH: base.addrRowMinH + 4.0 * t,
    addrRowPad: base.addrRowPad + 2.6 * t,
    nomTopPad: base.nomTopPad + 3.0 * t,
    nomRowPad: base.nomRowPad + 2.8 * t,
    nomMinCardH: base.nomMinCardH + 18.0 * t,
    declExtraPad: base.declExtraPad + 18.0 * t,
    innerGapExtra: base.innerGapExtra + 5.5 * t,
    sigBoxH: base.sigBoxH + 24.0 * t,
  };
}

function expandProfileToFillPage(
  measureDoc: jsPDF,
  baseProfile: PdfDensityProfile,
  input: ApplicationFormPdfInput,
  assets: LoadedPdfAssets
): PdfDensityProfile {
  const pageHeight = measureDoc.internal.pageSize.getHeight();
  const targetBottomY = pageHeight - 28; // clean 9pt margin above footer divider at pageHeight - 19
  const initialProbe = renderMainAgreementSection(measureDoc, baseProfile, input, assets, true);
  if (initialProbe.mainAgreementPages !== 1 || initialProbe.finalY >= targetBottomY - 6) {
    return baseProfile;
  }

  let lo = 0;
  let hi = 1;
  let bestProfile = baseProfile;

  for (let i = 0; i < 9; i += 1) {
    const mid = (lo + hi) / 2;
    const candidate = scaleProfileVerticalSpacing(baseProfile, mid);
    const probe = renderMainAgreementSection(measureDoc, candidate, input, assets, true);
    if (probe.mainAgreementPages === 1 && probe.finalY <= targetBottomY) {
      bestProfile = candidate;
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return bestProfile;
}

export async function buildMembershipApplicationPdfDocument(
  input: ApplicationFormPdfInput,
  overrides?: ApplicationFormPdfRenderOverrides
): Promise<ApplicationFormPdfBuildResult> {
  const {
    applicantName,
    memberCode,
    status,
    submittedAt,
    fundName = 'Amanah Cooperative',
    registrationDetails: reg,
  } = input;

  const nominees = reg.nominees || [];
  const qrPayload = buildDigitalAgreementQrPayload({
    applicantName,
    memberCode,
    status,
    submittedAt,
    fundName,
    registrationDetails: reg,
  });

  const bnOverrides = overrides?.banglaNameImages;

  const [
    projectLogoImg,
    qrDataUrl,
    memberPhoto,
    signatureImg,
    nidFrontImg,
    nidBackImg,
    nameBnImg,
    fatherNameBnImg,
    motherNameBnImg,
    spouseNameBnImg,
    nomineePhotos,
    nomineeIdentityImgs,
    nomineeNameBnImgs,
  ] = await Promise.all([
    loadImageForPdf('/brand-logo.png', true),
    generateAgreementQrDataUrl(qrPayload, 240),
    reg.gender === 'female' ? Promise.resolve(null) : loadImageForPdf(reg.photoUrl, false),
    loadImageForPdf(reg.signatureUrl, true),
    loadImageForPdf(reg.nidFrontUrl, false, 1200),
    loadImageForPdf(reg.nidBackUrl, false, 1200),
    bnOverrides && 'nameBn' in bnOverrides
      ? Promise.resolve(bnOverrides.nameBn ?? null)
      : renderBanglaNameImage(reg.nameBn),
    bnOverrides && 'fatherNameBn' in bnOverrides
      ? Promise.resolve(bnOverrides.fatherNameBn ?? null)
      : renderBanglaNameImage(reg.fatherNameBn),
    bnOverrides && 'motherNameBn' in bnOverrides
      ? Promise.resolve(bnOverrides.motherNameBn ?? null)
      : renderBanglaNameImage(reg.motherNameBn),
    bnOverrides && 'spouseNameBn' in bnOverrides
      ? Promise.resolve(bnOverrides.spouseNameBn ?? null)
      : renderBanglaNameImage(reg.spouseNameBn),
    Promise.all(
      nominees.map((n) =>
        n.gender === 'female' ? Promise.resolve(null) : loadImageForPdf(n.photoUrl, false)
      )
    ),
    Promise.all(
      nominees.map((n) =>
        Promise.all([
          loadImageForPdf(n.identityFrontUrl, false, 1200),
          loadImageForPdf(n.identityBackUrl, false, 1200),
        ])
      )
    ),
    Promise.all(
      nominees.map((n, idx) =>
        bnOverrides?.nominees && idx in bnOverrides.nominees
          ? Promise.resolve(bnOverrides.nominees[idx] ?? null)
          : renderBanglaNameImage(n.nameBn)
      )
    ),
  ]);

  const assets: LoadedPdfAssets = {
    projectLogoImg,
    qrDataUrl,
    qrPayload,
    memberPhoto,
    signatureImg,
    nidFrontImg,
    nidBackImg,
    nameBnImg,
    fatherNameBnImg,
    motherNameBnImg,
    spouseNameBnImg,
    nomineePhotos,
    nomineeIdentityImgs,
    nomineeNameBnImgs,
  };

  // Pick the most comfortable density profile that fits the full Main Agreement on Page 1,
  // then distribute any vertical slack evenly so Page 1 utilizes the full A4 canvas cleanly.
  const measureDoc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  let baseProfile = PDF_DENSITY_PROFILES[PDF_DENSITY_PROFILES.length - 1];
  for (const candidate of PDF_DENSITY_PROFILES) {
    const probe = renderMainAgreementSection(measureDoc, candidate, input, assets, true);
    if (probe.mainAgreementPages === 1) {
      baseProfile = candidate;
      break;
    }
  }
  const chosenProfile = expandProfileToFillPage(measureDoc, baseProfile, input, assets);

  // Live render on the final A4 jsPDF instance
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const { mainAgreementPages, finalY: page1FinalY } = renderMainAgreementSection(
    doc,
    chosenProfile,
    input,
    assets,
    false
  );

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = chosenProfile.margin;
  const contentWidth = pageWidth - margin * 2;
  const bottomLimit = pageHeight - chosenProfile.bottomGap;

  // =========================================================================
  // APPENDIX PAGE(S): OFFICIAL IDENTITY DOCUMENT ATTACHMENTS
  // Automatically appended whenever Applicant NID or Nominee Identity scans exist
  // =========================================================================
  const hasAnyIdentityAttachments = Boolean(
    reg.nidFrontUrl ||
      reg.nidBackUrl ||
      nominees.some((n) => Boolean(n.identityFrontUrl || n.identityBackUrl))
  );

  if (hasAnyIdentityAttachments) {
    doc.addPage();
    const apxMargin = 24;
    const apxWidth = pageWidth - apxMargin * 2;
    let y = apxMargin;

    const ensureAppendixSpace = (needed: number) => {
      if (y + needed > bottomLimit) {
        doc.addPage();
        y = apxMargin;
      }
    };

    const agreement = reg.digitalAgreement;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('APPENDIX — OFFICIAL IDENTITY DOCUMENT ATTACHMENTS', apxMargin, y + 8);
    y += 20;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(71, 85, 105);
    const appendixMeta = [
      `Applicant: ${applicantName}`,
      memberCode ? `Member ID: ${memberCode}` : null,
      agreement ? `Agreement ID: ${agreement.agreementId}` : null,
    ]
      .filter(Boolean)
      .join('  ·  ');
    doc.text(appendixMeta, apxMargin, y, { maxWidth: apxWidth });
    y += 8;

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.7);
    doc.line(apxMargin, y, pageWidth - apxMargin, y);
    y += 10;

    const drawAttachmentSlot = (
      slotX: number,
      slotY: number,
      slotW: number,
      slotH: number,
      title: string,
      img: LoadedPdfImage | null,
      sourceUrl?: string,
      emptyNote = 'Not uploaded'
    ) => {
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.55);
      doc.roundedRect(slotX, slotY, slotW, slotH, 3.5, 3.5, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(51, 65, 85);
      doc.text(title, slotX + 7, slotY + 11.5);

      const frameX = slotX + 6;
      const frameY = slotY + 16;
      const frameW = slotW - 12;
      const frameH = slotH - 22;

      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(frameX, frameY, frameW, frameH, 2.5, 2.5, 'FD');

      if (img) {
        drawFittedImage(doc, img, frameX, frameY, frameW, frameH, 3);
        if (sourceUrl && /^https?:\/\//i.test(sourceUrl)) {
          doc.link(frameX, frameY, frameW, frameH, { url: sourceUrl });
        }
      } else if (sourceUrl) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(5, 150, 105);
        doc.text(
          'Uploaded on file (click to open original scan)',
          frameX + frameW / 2,
          frameY + frameH / 2 - 4,
          {
            align: 'center',
            maxWidth: frameW - 14,
          }
        );
        doc.setFont('courier', 'normal');
        doc.setFontSize(6);
        doc.setTextColor(100, 116, 139);
        doc.text(sourceUrl.slice(0, 56), frameX + frameW / 2, frameY + frameH / 2 + 8, {
          align: 'center',
          maxWidth: frameW - 14,
        });
        if (/^https?:\/\//i.test(sourceUrl)) {
          doc.link(frameX, frameY, frameW, frameH, { url: sourceUrl });
        }
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(148, 163, 184);
        doc.text(emptyNote, frameX + frameW / 2, frameY + frameH / 2 + 2, {
          align: 'center',
          maxWidth: frameW - 16,
        });
      }
    };

    // Applicant NID Card (Front & Back)
    if (reg.nidFrontUrl || reg.nidBackUrl) {
      const cardHeaderH = 18;
      const slotH = 152;
      const cardH = cardHeaderH + slotH + 14;
      ensureAppendixSpace(cardH + 8);

      const cardY = y;
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.65);
      doc.roundedRect(apxMargin, cardY, apxWidth, cardH, 4, 4, 'FD');

      doc.setFillColor(236, 253, 245);
      doc.roundedRect(apxMargin, cardY, apxWidth, cardHeaderH, 4, 4, 'F');
      doc.rect(apxMargin, cardY + 12, apxWidth, 6, 'F');
      doc.setDrawColor(167, 243, 208);
      doc.line(apxMargin, cardY + cardHeaderH, apxMargin + apxWidth, cardY + cardHeaderH);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.1);
      doc.setTextColor(6, 95, 70);
      doc.text('A. APPLICANT NATIONAL ID (NID) — FRONT & BACK', apxMargin + 8, cardY + 12);

      doc.setFont('courier', 'bold');
      doc.setFontSize(7.3);
      doc.setTextColor(15, 23, 42);
      doc.text(`NID: ${reg.nid || '—'}`, apxMargin + apxWidth - 8, cardY + 12, { align: 'right' });

      const slotGap = 10;
      const slotW = (apxWidth - 16 - slotGap) / 2;
      const slotY = cardY + cardHeaderH + 7;
      drawAttachmentSlot(
        apxMargin + 8,
        slotY,
        slotW,
        slotH,
        'Applicant NID — Front Side',
        nidFrontImg,
        reg.nidFrontUrl,
        'NID front side not uploaded'
      );
      drawAttachmentSlot(
        apxMargin + 8 + slotW + slotGap,
        slotY,
        slotW,
        slotH,
        'Applicant NID — Back Side',
        nidBackImg,
        reg.nidBackUrl,
        'NID back side not uploaded'
      );

      y = cardY + cardH + 10;
    }

    // Nominee Identity Documents (NID Front & Back / Birth Registration)
    nominees.forEach((nominee, idx) => {
      const [nFrontImg, nBackImg] = nomineeIdentityImgs[idx] || [null, null];
      const hasNomineeDocs = Boolean(nominee.identityFrontUrl || nominee.identityBackUrl);
      if (!hasNomineeDocs) return;

      const isBirthReg = nominee.identityDocType === 'birth_reg';
      const docTypeLabel = isBirthReg ? 'Birth Registration Certificate' : 'National ID (NID)';
      const hasFemaleBlurNote = nominee.gender === 'female' && !isBirthReg;

      const cardHeaderH = 20;
      const slotH = 148;
      const noteH = hasFemaleBlurNote ? 12 : 0;
      const cardH = cardHeaderH + slotH + 14 + noteH;
      ensureAppendixSpace(cardH + 8);

      const cardY = y;
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.65);
      doc.roundedRect(apxMargin, cardY, apxWidth, cardH, 4, 4, 'FD');

      doc.setFillColor(241, 245, 249);
      doc.roundedRect(apxMargin, cardY, apxWidth, cardHeaderH, 4, 4, 'F');
      doc.rect(apxMargin, cardY + 14, apxWidth, 6, 'F');
      doc.setDrawColor(226, 232, 240);
      doc.line(apxMargin, cardY + cardHeaderH, apxMargin + apxWidth, cardY + cardHeaderH);

      const nomTitle = nominees.length > 1 ? `B.${idx + 1}. Nominee #${idx + 1}` : 'B. Nominee';
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text(
        `${nomTitle}: ${nominee.name} (${normalizeRelationToEnglish(nominee.relation)}) · ${docTypeLabel}`,
        apxMargin + 8,
        cardY + 13,
        { maxWidth: apxWidth - 135 }
      );

      doc.setFont('courier', 'bold');
      doc.setFontSize(7.1);
      doc.setTextColor(51, 65, 85);
      doc.text(`ID: ${nominee.nidOrBirthReg || '—'}`, apxMargin + apxWidth - 8, cardY + 13, {
        align: 'right',
      });

      const slotGap = 10;
      const slotW = (apxWidth - 16 - slotGap) / 2;
      const slotY = cardY + cardHeaderH + 7;
      drawAttachmentSlot(
        apxMargin + 8,
        slotY,
        slotW,
        slotH,
        isBirthReg ? 'Birth Registration — Front / Certificate' : 'Nominee NID — Front Side',
        nFrontImg,
        nominee.identityFrontUrl,
        'Front side not uploaded'
      );
      drawAttachmentSlot(
        apxMargin + 8 + slotW + slotGap,
        slotY,
        slotW,
        slotH,
        isBirthReg ? 'Birth Registration — Back Side (Optional)' : 'Nominee NID — Back Side',
        nBackImg,
        nominee.identityBackUrl,
        isBirthReg ? 'Optional for Birth Registration (Not Uploaded)' : 'Back side not uploaded'
      );

      if (hasFemaleBlurNote) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(6.8);
        doc.setTextColor(5, 150, 105);
        doc.text(
          'Privacy Note: Photo on female nominee NID may be blurred by the applicant prior to submission.',
          apxMargin + 8,
          slotY + slotH + 11
        );
      }

      y = cardY + cardH + 10;
    });
  }

  // =========================================================================
  // FOOTER ON EVERY PAGE
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.55);
    doc.line(margin, pageHeight - 19, margin + contentWidth, pageHeight - 19);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${fundName} · Official Digital Membership Agreement · A4`,
      margin,
      pageHeight - 9.5
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 9.5, {
      align: 'right',
    });
  }

  return {
    doc,
    density: chosenProfile.name,
    mainAgreementPages,
    totalPages,
    page1FinalY,
  };
}

/**
 * Generates and downloads a well-organized, official A4 PDF of a
 * submitted Amanah Cooperative Membership Application Form, laid out so
 * the full application and agreement always stay cleanly onto Page 1.
 *
 * All labels and dropdown values (gender, marital status, relation, addresses)
 * are always rendered in English — even if selected while the UI was toggled
 * to Bangla — while dual English + Bangla person names (Applicant, Father,
 * Mother, Spouse, Nominee) render crisply together when provided.
 */
export async function downloadMembershipApplicationPdf(
  input: ApplicationFormPdfInput
): Promise<void> {
  const { doc } = await buildMembershipApplicationPdfDocument(input);
  doc.save(buildMembershipApplicationPdfFileName(input));
}
