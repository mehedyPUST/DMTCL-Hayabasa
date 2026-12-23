import type { LoanRequest } from '../types/cooperative.ts';
import { getDhakaCurrentYearMonth } from './format.ts';
import { isLoanOnOrAfterProjectStart } from './projectDates.ts';

const LEGACY_GENERATED_APP_ID_REGEX = /^APP-QH-\d{8}-[A-F0-9]+$/i;
const MONTH_LETTERS = 'ABCDEFGHIJKL';
const NEW_QH_APP_ID_REGEX = /^QH[^-]+-(\d{2})([A-L])-(\d+)$/i;
const OLD_QH_APP_ID_REGEX = /^QH(\d+)Y(\d{4})M(\d{2})/i;

export function normalizeLoanApplicantCode(memberCode?: string): string {
  const cleaned = String(memberCode || '')
    .trim()
    .replace(/^AMANAH[-_\s]*/i, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
  return cleaned || 'AC000';
}

export function normalizeLoanMemberNumber(memberCode?: string): string {
  const applicantCode = normalizeLoanApplicantCode(memberCode);
  const digitsOnly = applicantCode.replace(/^[A-Z]+/i, '').replace(/\D/g, '');
  if (digitsOnly) {
    return digitsOnly.length >= 3 ? digitsOnly : digitsOnly.padStart(3, '0');
  }
  return applicantCode || '000';
}

export function isLegacyOrMissingLoanApplicationId(
  loan: Pick<LoanRequest, 'applicationId'>
): boolean {
  const raw = typeof loan.applicationId === 'string' ? loan.applicationId.trim() : '';
  if (!raw) return true;
  return LEGACY_GENERATED_APP_ID_REGEX.test(raw);
}

export function generateUniqueLoanApplicationId(
  loans: LoanRequest[],
  now = new Date(),
  options?: {
    memberCode?: string;
    projectStartDate?: string;
  }
): string {
  const { year, month } = getDhakaCurrentYearMonth(now);
  const yearShort = String(year).slice(-2);
  const monthLetter = MONTH_LETTERS[Math.min(11, Math.max(0, month - 1))] || 'A';
  const memberNumber = normalizeLoanMemberNumber(options?.memberCode);
  const projectStart = options?.projectStartDate || '';

  const existing = new Set<string>();
  let projectLoansThroughYear = 0;
  let maxSerial = 0;

  for (const loan of loans) {
    if (loan.applicationId) existing.add(loan.applicationId.toUpperCase());
    if (loan.id) existing.add(loan.id.toUpperCase());

    const isProjectLoan = projectStart
      ? isLoanOnOrAfterProjectStart(loan, projectStart)
      : true;
    const reqMs = loan.requestedAt ? Date.parse(loan.requestedAt) : NaN;
    const loanYear = Number.isFinite(reqMs)
      ? getDhakaCurrentYearMonth(new Date(reqMs)).year
      : year;
    const withinYear = loanYear <= year;

    if (isProjectLoan && withinYear) {
      projectLoansThroughYear += 1;
    }

    const appId = loan.applicationId || '';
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

  let nextSerial = Math.max(projectLoansThroughYear, maxSerial) + 1;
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

export function backfillLegacyLoanApplicationIds(
  loans: LoanRequest[],
  users: Array<{ id: string; memberCode?: string }>,
  projectStartDate?: string
): LoanRequest[] {
  if (!Array.isArray(loans) || loans.length === 0) return loans;
  if (!loans.some(isLegacyOrMissingLoanApplicationId)) {
    return loans;
  }

  const userMemberCodeById = new Map<string, string>();
  for (const user of users || []) {
    if (user?.id && user?.memberCode) {
      userMemberCodeById.set(user.id, user.memberCode);
    }
  }

  const result = [...loans];
  const accumulated: LoanRequest[] = [];
  const legacyIndices: number[] = [];

  for (let i = 0; i < loans.length; i += 1) {
    const loan = loans[i];
    if (isLegacyOrMissingLoanApplicationId(loan)) {
      legacyIndices.push(i);
    } else {
      accumulated.push(loan);
    }
  }

  legacyIndices.sort((aIdx, bIdx) => {
    const aLoan = loans[aIdx];
    const bLoan = loans[bIdx];
    const aMs = aLoan.requestedAt ? Date.parse(aLoan.requestedAt) : 0;
    const bMs = bLoan.requestedAt ? Date.parse(bLoan.requestedAt) : 0;
    const safeAMs = Number.isFinite(aMs) ? aMs : 0;
    const safeBMs = Number.isFinite(bMs) ? bMs : 0;
    if (safeAMs !== safeBMs) return safeAMs - safeBMs;
    return String(aLoan.id || '').localeCompare(String(bLoan.id || ''));
  });

  for (const idx of legacyIndices) {
    const loan = loans[idx];
    const parsedMs = loan.requestedAt ? Date.parse(loan.requestedAt) : NaN;
    const reqDate = Number.isFinite(parsedMs) ? new Date(parsedMs) : new Date();
    const memberCode = userMemberCodeById.get(loan.borrowerId) || loan.borrowerCode;
    const upgradedAppId = generateUniqueLoanApplicationId(accumulated, reqDate, {
      memberCode,
      projectStartDate,
    });
    const upgradedLoan: LoanRequest = {
      ...loan,
      applicationId: upgradedAppId,
      ...(loan.signedApplicationJson
        ? {
            signedApplicationJson: {
              ...loan.signedApplicationJson,
              applicationId: upgradedAppId,
            },
          }
        : {}),
    };
    accumulated.push(upgradedLoan);
    result[idx] = upgradedLoan;
  }

  return result;
}
