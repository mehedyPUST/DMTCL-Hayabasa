import type { Saving, FundConfig, QardHasanRequest } from '../types/cooperative.ts';

export const DEFAULT_PROJECT_START_DATE = '2026-01-01';

/** Validates strict YYYY-MM-DD calendar dates cleanly (rejecting e.g. 2026-02-31). */
export function isValidIsoDateYmd(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const parsed = Date.parse(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(parsed)) return false;
  return new Date(parsed).toISOString().slice(0, 10) === trimmed;
}

export function resolveProjectStartDate(
  config?: Pick<FundConfig, 'projectStartDate'> | null
): string {
  if (config && isValidIsoDateYmd(config.projectStartDate)) {
    return config.projectStartDate.trim();
  }
  return DEFAULT_PROJECT_START_DATE;
}

export function resolveProjectStartMonth(
  config?: Pick<FundConfig, 'projectStartDate'> | null
): string {
  return resolveProjectStartDate(config).slice(0, 7);
}

/**
 * Returns the effective YYYY-MM billing start month for a member.
 * By cooperative policy, every member's accounting starts from the
 * admin-configured projectStartDate regardless of when they joined.
 */
export function computeEffectiveMemberStartMonth(
  _joinedAt: string | undefined,
  projectStartYm: string,
  _fallbackYm?: string
): string {
  return projectStartYm;
}

export function getSavingMonthKey(
  c: Pick<Saving, 'billingMonth' | 'submittedAt'>
): string {
  return (c.billingMonth || c.submittedAt || '').slice(0, 7);
}

export function isSavingOnOrAfterProjectStart(
  c: Pick<Saving, 'billingMonth' | 'submittedAt'>,
  projectStartDate: string
): boolean {
  const projectStartYm = projectStartDate.slice(0, 7);
  const ym = getSavingMonthKey(c);
  if (!/^\d{4}-\d{2}$/.test(ym)) return true;
  return ym >= projectStartYm;
}

export function getQardHasanEffectiveDate(
  qardHasan: Pick<QardHasanRequest, 'disbursedAt' | 'approvedAt' | 'requestedAt'>
): string {
  return (qardHasan.disbursedAt || qardHasan.approvedAt || qardHasan.requestedAt || '').slice(0, 10);
}

export function isQardHasanOnOrAfterProjectStart(
  qardHasan: Pick<QardHasanRequest, 'disbursedAt' | 'approvedAt' | 'requestedAt'>,
  projectStartDate: string
): boolean {
  const effectiveDate = getQardHasanEffectiveDate(qardHasan);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) return true;
  return effectiveDate >= projectStartDate;
}

export function isIsoRecordOnOrAfterProjectStart(
  isoOrYmd: string | undefined,
  projectStartDate: string
): boolean {
  if (!isoOrYmd) return true;
  const datePart = isoOrYmd.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return true;
  return datePart >= projectStartDate;
}
