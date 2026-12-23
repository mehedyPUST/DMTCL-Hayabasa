import type { QardHasanRequest } from '../types/cooperative.ts';
import { getDhakaCurrentYearMonth } from './format.ts';
import { isQardHasanOnOrAfterProjectStart } from './projectDates.ts';

const LEGACY_GENERATED_APP_ID_REGEX = /^APP-QH-\d{8}-[A-F0-9]+$/i;
const MONTH_LETTERS = 'ABCDEFGHIJKL';
const NEW_QH_APP_ID_REGEX = /^QH[^-]+-(\d{2})([A-L])-(\d+)$/i;
const OLD_QH_APP_ID_REGEX = /^QH(\d+)Y(\d{4})M(\d{2})/i;

export function normalizeQardHasanApplicantCode(memberCode?: string): string {
  const cleaned = String(memberCode || '')
    .trim()
    .replace(/^AMANAH[-_\s]*/i, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  return cleaned || 'AC000';
}

export function normalizeQardHasanMemberNumber(memberCode?: string): string {
  const applicantCode = normalizeQardHasanApplicantCode(memberCode);
  const digitsOnly = applicantCode.replace(/^[A-Z]+/i, '').replace(/\D/g, '');
  if (digitsOnly) {
    return digitsOnly.length >= 3 ? digitsOnly : digitsOnly.padStart(3, '0');
  }
  return applicantCode || '000';
}

export function isLegacyOrMissingQardHasanApplicationId(
  qardHasan: Pick<QardHasanRequest, 'applicationId'>
): boolean {
  const raw = typeof qardHasan.applicationId === 'string' ? qardHasan.applicationId.trim() : '';
  if (!raw) return true;
  return LEGACY_GENERATED_APP_ID_REGEX.test(raw);
}

export function generateUniqueQardHasanApplicationId(
  qardHasans: QardHasanRequest[],
  now = new Date(),
  options?: {
    memberCode?: string;
    projectStartDate?: string;
  }
): string {
  const { year, month } = getDhakaCurrentYearMonth(now);
  const yearShort = String(year).slice(-2);
  const monthLetter = MONTH_LETTERS[Math.min(11, Math.max(0, month - 1))] || 'A';
  const memberNumber = normalizeQardHasanMemberNumber(options?.memberCode);
  const projectStart = options?.projectStartDate || '';

  const existing = new Set<string>();
  let projectQardHasansThroughYear = 0;
  let maxSerial = 0;

  for (const qardHasan of qardHasans) {
    if (qardHasan.applicationId) existing.add(qardHasan.applicationId.toUpperCase());
    if (qardHasan.id) existing.add(qardHasan.id.toUpperCase());

    const isProjectQardHasan = projectStart
      ? isQardHasanOnOrAfterProjectStart(qardHasan, projectStart)
      : true;
    const reqMs = qardHasan.requestedAt ? Date.parse(qardHasan.requestedAt) : NaN;
    const qardHasanYear = Number.isFinite(reqMs)
      ? getDhakaCurrentYearMonth(new Date(reqMs)).year
      : year;
    const withinYear = qardHasanYear <= year;

    if (isProjectQardHasan && withinYear) {
      projectQardHasansThroughYear += 1;
    }

    const appId = qardHasan.applicationId || '';
    const newMatch = NEW_QH_APP_ID_REGEX.exec(appId);
    if (newMatch) {
      const parsedYear = 2000 + Number(newMatch[1]);
      const parsedSerial = Number(newMatch[3]);
      if (
        Number.isFinite(parsedSerial) &&
        (!Number.isFinite(parsedYear) || parsedYear <= year) &&
        parsedSerial > maxSerial
      ) {
        maxSerial = parsedSerial;
      }
      continue;
    }

    const oldMatch = OLD_QH_APP_ID_REGEX.exec(appId);
    if (oldMatch) {
      const parsedSerial = Number(oldMatch[1]);
      const parsedYear = Number(oldMatch[2]);
      if (
        Number.isFinite(parsedSerial) &&
        (!Number.isFinite(parsedYear) || parsedYear <= year) &&
        parsedSerial > maxSerial
      ) {
        maxSerial = parsedSerial;
      }
    }
  }

  let nextSerial = Math.max(projectQardHasansThroughYear, maxSerial) + 1;
  while (nextSerial < 1000000) {
    const serialStr = String(nextSerial).padStart(3, '0');
    const candidate = `QH${memberNumber}-${yearShort}${monthLetter}-${serialStr}`;
    if (!existing.has(candidate.toUpperCase())) {
      return candidate;
    }
    nextSerial += 1;
  }
  return `QH${memberNumber}-${yearShort}${monthLetter}-${String(nextSerial).padStart(3, '0')}`;
}

export function backfillLegacyQardHasanApplicationIds(
  qardHasans: QardHasanRequest[],
  users: Array<{ id: string; memberCode?: string }>,
  projectStartDate?: string
): QardHasanRequest[] {
  if (!Array.isArray(qardHasans) || qardHasans.length === 0) return qardHasans;
  if (!qardHasans.some(isLegacyOrMissingQardHasanApplicationId)) {
    return qardHasans;
  }

  const userMemberCodeById = new Map<string, string>();
  for (const user of users || []) {
    if (user?.id && user?.memberCode) {
      userMemberCodeById.set(user.id, user.memberCode);
    }
  }

  const result = [...qardHasans];
  const accumulated: QardHasanRequest[] = [];
  const legacyIndices: number[] = [];

  for (let i = 0; i < qardHasans.length; i += 1) {
    const qardHasan = qardHasans[i];
    if (isLegacyOrMissingQardHasanApplicationId(qardHasan)) {
      legacyIndices.push(i);
    } else {
      accumulated.push(qardHasan);
    }
  }

  legacyIndices.sort((aIdx, bIdx) => {
    const aQardHasan = qardHasans[aIdx];
    const bQardHasan = qardHasans[bIdx];
    const aMs = aQardHasan.requestedAt ? Date.parse(aQardHasan.requestedAt) : 0;
    const bMs = bQardHasan.requestedAt ? Date.parse(bQardHasan.requestedAt) : 0;
    const safeAMs = Number.isFinite(aMs) ? aMs : 0;
    const safeBMs = Number.isFinite(bMs) ? bMs : 0;
    if (safeAMs !== safeBMs) return safeAMs - safeBMs;
    return String(aQardHasan.id || '').localeCompare(String(bQardHasan.id || ''));
  });

  for (const idx of legacyIndices) {
    const qardHasan = qardHasans[idx];
    const parsedMs = qardHasan.requestedAt ? Date.parse(qardHasan.requestedAt) : NaN;
    const reqDate = Number.isFinite(parsedMs) ? new Date(parsedMs) : new Date();
    const memberCode = userMemberCodeById.get(qardHasan.borrowerId) || qardHasan.borrowerCode;
    const upgradedAppId = generateUniqueQardHasanApplicationId(accumulated, reqDate, {
      memberCode,
      projectStartDate,
    });
    const upgradedQardHasan: QardHasanRequest = {
      ...qardHasan,
      applicationId: upgradedAppId,
      ...(qardHasan.signedApplicationJson
        ? {
            signedApplicationJson: {
              ...qardHasan.signedApplicationJson,
              applicationId: upgradedAppId,
            },
          }
        : {}),
    };
    accumulated.push(upgradedQardHasan);
    result[idx] = upgradedQardHasan;
  }

  return result;
}
