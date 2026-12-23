import type {
  Contribution,
  ContributionRateReviewRecord,
  FundConfig,
  MonthlyContributionRateEntry,
  PublicUser,
} from '../types/cooperative.ts';
import { getDhakaCurrentYearMonth, round2 } from './format.ts';
import {
  computeEffectiveMemberStartMonth,
  isContributionOnOrAfterProjectStart,
  resolveProjectStartDate,
  resolveProjectStartMonth,
} from './projectDates.ts';

export function isValidYearMonth(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}$/.test(trimmed)) return false;
  const month = Number(trimmed.slice(5, 7));
  return Number.isInteger(month) && month >= 1 && month <= 12;
}

export function shiftYearMonth(ym: string, deltaMonths: number): string {
  if (!isValidYearMonth(ym)) return getDhakaCurrentYearMonth().monthKey;
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthsBetweenYearMonths(fromYm: string, toYm: string): number {
  if (!isValidYearMonth(fromYm) || !isValidYearMonth(toYm)) return 0;
  const [y1, m1] = fromYm.split('-').map(Number);
  const [y2, m2] = toYm.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}

/**
 * Sanitizes, deduplicates (keeping latest entry per YYYY-MM), and sorts
 * a monthly contribution schedule ascending by effectiveFromMonth.
 */
export function normalizeContributionScheduleEntries(
  entries: MonthlyContributionRateEntry[] | undefined | null
): MonthlyContributionRateEntry[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const byMonth = new Map<string, MonthlyContributionRateEntry>();
  for (const raw of entries) {
    if (!raw || typeof raw !== 'object') continue;
    if (!isValidYearMonth(raw.effectiveFromMonth)) continue;
    const amount = Number(raw.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const ym = raw.effectiveFromMonth.trim();
    byMonth.set(ym, {
      effectiveFromMonth: ym,
      amount: Math.round(amount * 100) / 100,
      ...(typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? { updatedAt: raw.updatedAt.trim() }
        : {}),
      ...(typeof raw.updatedBy === 'string' && raw.updatedBy.trim()
        ? { updatedBy: raw.updatedBy.trim() }
        : {}),
      ...(typeof raw.note === 'string' && raw.note.trim() ? { note: raw.note.trim() } : {}),
    });
  }
  return Array.from(byMonth.values()).sort((a, b) =>
    a.effectiveFromMonth.localeCompare(b.effectiveFromMonth)
  );
}

/**
 * Resolves the monthly contribution target in effect for a specific billing month (YYYY-MM).
 * Historical months strictly before a rate change keep their earlier rate so past months
 * never retroactively incur dues when the monthly rate increases.
 */
export function resolveMonthlyContributionTarget(
  config?:
    | Pick<FundConfig, 'monthlyContributionAmount' | 'monthlyContributionSchedule'>
    | null,
  billingMonth?: string,
  referenceDate: Date = new Date()
): number {
  const fallbackAmount =
    config &&
    Number.isFinite(Number(config.monthlyContributionAmount)) &&
    Number(config.monthlyContributionAmount) > 0
      ? Number(config.monthlyContributionAmount)
      : 3000;

  const schedule = normalizeContributionScheduleEntries(config?.monthlyContributionSchedule);
  if (schedule.length === 0) {
    return fallbackAmount;
  }

  const targetYm = isValidYearMonth(billingMonth)
    ? billingMonth.trim()
    : getDhakaCurrentYearMonth(referenceDate).monthKey;

  let resolved: number | null = null;
  for (const entry of schedule) {
    if (entry.effectiveFromMonth <= targetYm) {
      resolved = entry.amount;
    } else {
      break;
    }
  }

  if (resolved !== null) {
    return resolved;
  }

  // If targetYm precedes the earliest scheduled milestone, keep the earliest recorded rate
  // (or fallbackAmount if the only entry is in the future relative to current fallback).
  return schedule[0]?.amount ?? fallbackAmount;
}

/**
 * Applies a monthly contribution amount change starting from `effectiveFromMonth` (inclusive).
 * Automatically preserves the previous rate from the cooperative's start month (or earliest
 * contribution month) so historical months do NOT retroactively owe the difference.
 */
export function applyMonthlyContributionRateChange(
  config: FundConfig,
  input: {
    amount: number;
    effectiveFromMonth?: string;
    actorName?: string;
    earliestAnchorMonth?: string;
    referenceDate?: Date;
    note?: string;
  }
): {
  schedule: MonthlyContributionRateEntry[];
  activeAmount: number;
  effectiveFromMonth: string;
} {
  const referenceDate = input.referenceDate ?? new Date();
  const currentYm = getDhakaCurrentYearMonth(referenceDate).monthKey;
  const nextAmount = Math.round(Number(input.amount) * 100) / 100;
  const effectiveYm = isValidYearMonth(input.effectiveFromMonth)
    ? input.effectiveFromMonth.trim()
    : currentYm;

  const projectStartYm = resolveProjectStartMonth(config);
  const anchorCandidates = [projectStartYm];
  if (isValidYearMonth(input.earliestAnchorMonth)) {
    anchorCandidates.push(input.earliestAnchorMonth.trim());
  }
  const anchorYm = anchorCandidates.sort((a, b) => a.localeCompare(b))[0];

  const existingSchedule = normalizeContributionScheduleEntries(config.monthlyContributionSchedule);
  const prevFallbackAmount =
    Number.isFinite(Number(config.monthlyContributionAmount)) &&
    Number(config.monthlyContributionAmount) > 0
      ? Number(config.monthlyContributionAmount)
      : 3000;

  const nowIso = referenceDate.toISOString();
  const byMonth = new Map<string, MonthlyContributionRateEntry>();
  for (const entry of existingSchedule) {
    byMonth.set(entry.effectiveFromMonth, entry);
  }

  // Ensure the earlier rate is anchored at anchorYm if no entry exists at or before anchorYm
  // and the new change begins strictly after anchorYm.
  const hasEntryAtOrBeforeAnchor = Array.from(byMonth.keys()).some((ym) => ym <= anchorYm);
  if (!hasEntryAtOrBeforeAnchor && effectiveYm > anchorYm) {
    byMonth.set(anchorYm, {
      effectiveFromMonth: anchorYm,
      amount: prevFallbackAmount,
      updatedAt: config.updatedAt || nowIso,
      updatedBy: config.updatedBy || 'System',
      note: 'Historical base rate',
    });
  }

  const prevTargetAtEffective = resolveMonthlyContributionTarget(config, effectiveYm, referenceDate);
  const existingAtEffective = byMonth.get(effectiveYm);
  if (!existingAtEffective || existingAtEffective.amount !== nextAmount || input.note) {
    byMonth.set(effectiveYm, {
      effectiveFromMonth: effectiveYm,
      amount: nextAmount,
      updatedAt: nowIso,
      ...(input.actorName ? { updatedBy: input.actorName } : {}),
      ...(input.note ? { note: input.note.trim() } : {}),
    });
  } else if (prevTargetAtEffective !== nextAmount) {
    byMonth.set(effectiveYm, {
      effectiveFromMonth: effectiveYm,
      amount: nextAmount,
      updatedAt: nowIso,
      ...(input.actorName ? { updatedBy: input.actorName } : {}),
    });
  }

  const nextSchedule = Array.from(byMonth.values()).sort((a, b) =>
    a.effectiveFromMonth.localeCompare(b.effectiveFromMonth)
  );

  const activeAmount = resolveMonthlyContributionTarget(
    {
      monthlyContributionAmount: nextAmount,
      monthlyContributionSchedule: nextSchedule,
    },
    currentYm,
    referenceDate
  );

  return {
    schedule: nextSchedule,
    activeAmount,
    effectiveFromMonth: effectiveYm,
  };
}

const GOAL_MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export interface MonthlyGoalBucket {
  index: number;
  label: string;
  billingMonth: string;
  targetAmount: number;
  approvedAmount: number;
  pendingAmount: number;
  isBeforeProjectStart: boolean;
  isBeforeMemberStart: boolean;
  isActiveMonth: boolean;
}

export interface AnnualContributionGoalSummary {
  effectiveStartDate: string;
  effectiveStartYm: string;
  memberEffectiveStartYm: string;
  activeMonthsCount: number;
  defaultYearlyGoal: number;
  yearlyGoal: number;
  monthlyPaceTarget: number;
  currentMonthTarget: number;
  isCurrentMonthBeforeStart: boolean;
  monthlyBuckets: MonthlyGoalBucket[];
  approvedTotal: number;
  pendingTotal: number;
  combinedTotal: number;
  approvedPct: number;
  pendingPct: number;
  remainingToGoal: number;
  surplusAmount: number;
  monthsMetCount: number;
  monthsWithPending: number;
  elapsedMonths: number;
  expectedToDate: number;
  paceDelta: number;
}

export function computeAnnualContributionGoalSummary({
  user,
  contributions,
  config,
  selectedYear,
  currentYear,
  currentMonthIndex,
  nowBillingMonth,
  customGoal = null,
}: {
  user: Pick<PublicUser, 'id' | 'joinedAt'>;
  contributions: Contribution[];
  config?: FundConfig | null;
  selectedYear: number;
  currentYear: number;
  currentMonthIndex: number;
  nowBillingMonth: string;
  customGoal?: number | null;
}): AnnualContributionGoalSummary {
  const effectiveStartDate = resolveProjectStartDate(config);
  const effectiveStartYm = resolveProjectStartMonth(config);
  const memberEffectiveStartYm = computeEffectiveMemberStartMonth(
    user.joinedAt,
    effectiveStartYm,
    nowBillingMonth
  );

  const isCurrentMonthBeforeStart = nowBillingMonth < memberEffectiveStartYm;
  const currentMonthTarget = isCurrentMonthBeforeStart
    ? 0
    : round2(Math.max(1, resolveMonthlyContributionTarget(config, nowBillingMonth)));

  const baseMonths = Array.from({ length: 12 }, (_, idx) => {
    const monthNum = String(idx + 1).padStart(2, '0');
    const billingMonth = `${selectedYear}-${monthNum}`;
    const isBeforeProjectStart = billingMonth < effectiveStartYm;
    const isBeforeMemberStart = billingMonth < memberEffectiveStartYm;
    const isActiveMonth = !isBeforeMemberStart;
    const standardTarget = isActiveMonth
      ? round2(Math.max(1, resolveMonthlyContributionTarget(config, billingMonth)))
      : 0;
    return {
      index: idx,
      label: GOAL_MONTH_SHORT_NAMES[idx],
      billingMonth,
      isBeforeProjectStart,
      isBeforeMemberStart,
      isActiveMonth,
      standardTarget,
    };
  });

  const activeMonthsCount = baseMonths.filter((m) => m.isActiveMonth).length;
  const defaultYearlyGoal = round2(
    baseMonths.reduce((sum, m) => sum + m.standardTarget, 0)
  );
  const hasCustomGoal =
    customGoal !== null && Number.isFinite(customGoal) && customGoal > 0;
  const yearlyGoal = hasCustomGoal ? round2(customGoal) : defaultYearlyGoal;
  const baseMonthlyPace =
    activeMonthsCount > 0 ? Math.floor((yearlyGoal / activeMonthsCount) * 100) / 100 : 0;
  const lastActiveIndex = baseMonths.reduce(
    (acc, m) => (m.isActiveMonth ? m.index : acc),
    -1
  );
  const lastActiveCustomTarget =
    activeMonthsCount > 0
      ? round2(yearlyGoal - baseMonthlyPace * (activeMonthsCount - 1))
      : 0;
  const monthlyPaceTarget =
    activeMonthsCount > 0 ? round2(yearlyGoal / activeMonthsCount) : 0;

  const monthlyBuckets: MonthlyGoalBucket[] = baseMonths.map((m) => ({
    index: m.index,
    label: m.label,
    billingMonth: m.billingMonth,
    targetAmount: !m.isActiveMonth
      ? 0
      : hasCustomGoal
        ? m.index === lastActiveIndex
          ? lastActiveCustomTarget
          : baseMonthlyPace
        : m.standardTarget,
    approvedAmount: 0,
    pendingAmount: 0,
    isBeforeProjectStart: m.isBeforeProjectStart,
    isBeforeMemberStart: m.isBeforeMemberStart,
    isActiveMonth: m.isActiveMonth,
  }));

  const myYearContribs = contributions.filter((c) => {
    if (c.userId !== user.id) return false;
    if (!isContributionOnOrAfterProjectStart(c, effectiveStartDate)) return false;
    const ym = c.billingMonth || c.submittedAt.slice(0, 7);
    return ym.startsWith(`${selectedYear}-`);
  });

  myYearContribs.forEach((c) => {
    const ym = c.billingMonth || c.submittedAt.slice(0, 7);
    const m = Number(ym.slice(5, 7));
    if (!Number.isInteger(m) || m < 1 || m > 12) return;
    const bucket = monthlyBuckets[m - 1];
    if (c.status === 'approved') {
      bucket.approvedAmount = round2(bucket.approvedAmount + c.amount);
    } else if (c.status === 'pending') {
      bucket.pendingAmount = round2(bucket.pendingAmount + c.amount);
    }
  });

  const approvedTotal = round2(
    monthlyBuckets.reduce((sum, b) => sum + b.approvedAmount, 0)
  );
  const pendingTotal = round2(
    monthlyBuckets.reduce((sum, b) => sum + b.pendingAmount, 0)
  );
  const combinedTotal = round2(approvedTotal + pendingTotal);

  const approvedPct =
    yearlyGoal <= 0
      ? approvedTotal > 0
        ? 100
        : 0
      : approvedTotal >= yearlyGoal
        ? 100
        : Math.min(99, Math.round((approvedTotal / yearlyGoal) * 100));
  const pendingPct =
    yearlyGoal <= 0 || pendingTotal <= 0
      ? 0
      : Math.min(100 - approvedPct, Math.round((pendingTotal / yearlyGoal) * 100));

  const remainingToGoal = Math.max(0, round2(yearlyGoal - approvedTotal));
  const surplusAmount = Math.max(0, round2(approvedTotal - yearlyGoal));

  const monthsMetCount = monthlyBuckets.filter(
    (b) => b.targetAmount > 0 && b.approvedAmount >= b.targetAmount
  ).length;
  const monthsWithPending = monthlyBuckets.filter(
    (b) =>
      b.targetAmount > 0 &&
      b.approvedAmount < b.targetAmount &&
      round2(b.approvedAmount + b.pendingAmount) >= b.targetAmount
  ).length;

  const startYear = Number(memberEffectiveStartYm.slice(0, 4)) || selectedYear;
  const startMonth = Number(memberEffectiveStartYm.slice(5, 7)) || 1;
  const firstActiveMonthInSelectedYear =
    startYear < selectedYear ? 1 : startYear === selectedYear ? startMonth : 13;

  const lastElapsedIdx =
    selectedYear < startYear || selectedYear > currentYear
      ? -1
      : selectedYear < currentYear
        ? 11
        : currentMonthIndex;
  const elapsedMonths =
    lastElapsedIdx >= firstActiveMonthInSelectedYear - 1
      ? lastElapsedIdx - (firstActiveMonthInSelectedYear - 1) + 1
      : 0;
  const expectedToDate =
    elapsedMonths > 0
      ? round2(
          monthlyBuckets
            .slice(firstActiveMonthInSelectedYear - 1, lastElapsedIdx + 1)
            .reduce((sum, b) => sum + b.targetAmount, 0)
        )
      : 0;
  const paceDelta = round2(approvedTotal - expectedToDate);

  return {
    effectiveStartDate,
    effectiveStartYm,
    memberEffectiveStartYm,
    activeMonthsCount,
    defaultYearlyGoal,
    yearlyGoal,
    monthlyPaceTarget,
    currentMonthTarget,
    isCurrentMonthBeforeStart,
    monthlyBuckets,
    approvedTotal,
    pendingTotal,
    combinedTotal,
    approvedPct,
    pendingPct,
    remainingToGoal,
    surplusAmount,
    monthsMetCount,
    monthsWithPending,
    elapsedMonths,
    expectedToDate,
    paceDelta,
  };
}

export const DEFAULT_CONTRIBUTION_REVIEW_INTERVAL_MONTHS = 6;

export function resolveContributionReviewIntervalMonths(
  config?: Pick<FundConfig, 'contributionReviewIntervalMonths'> | null
): number {
  const raw = Number(config?.contributionReviewIntervalMonths);
  if (Number.isInteger(raw) && raw >= 1 && raw <= 24) {
    return raw;
  }
  return DEFAULT_CONTRIBUTION_REVIEW_INTERVAL_MONTHS;
}

/**
 * Sanitizes, deduplicates by cycleMonth (keeping the latest reviewedAt),
 * and sorts contribution rate review records chronologically ascending.
 */
export function normalizeContributionRateReviews(
  reviews: ContributionRateReviewRecord[] | undefined | null
): ContributionRateReviewRecord[] {
  if (!Array.isArray(reviews) || reviews.length === 0) return [];
  const byCycle = new Map<string, ContributionRateReviewRecord>();
  for (const raw of reviews) {
    if (!raw || typeof raw !== 'object') continue;
    if (!isValidYearMonth(raw.cycleMonth)) continue;
    const decision = raw.decision === 'changed' ? 'changed' : raw.decision === 'kept' ? 'kept' : null;
    if (!decision) continue;
    const prevAmt = round2(Number(raw.previousAmount));
    const nextAmt = round2(Number(raw.newAmount));
    if (!Number.isFinite(prevAmt) || prevAmt <= 0 || !Number.isFinite(nextAmt) || nextAmt <= 0) {
      continue;
    }
    const cycleMonth = raw.cycleMonth.trim();
    const periodStartMonth = isValidYearMonth(raw.periodStartMonth)
      ? raw.periodStartMonth.trim()
      : shiftYearMonth(cycleMonth, -(DEFAULT_CONTRIBUTION_REVIEW_INTERVAL_MONTHS - 1));
    const periodEndMonth = isValidYearMonth(raw.periodEndMonth)
      ? raw.periodEndMonth.trim()
      : cycleMonth;
    const effectiveFromMonth = isValidYearMonth(raw.effectiveFromMonth)
      ? raw.effectiveFromMonth.trim()
      : cycleMonth;
    const reviewedAt =
      typeof raw.reviewedAt === 'string' && !Number.isNaN(Date.parse(raw.reviewedAt))
        ? raw.reviewedAt.trim()
        : new Date(0).toISOString();
    const candidate: ContributionRateReviewRecord = {
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `rate-rev-${cycleMonth}`,
      cycleMonth,
      periodStartMonth,
      periodEndMonth,
      decision,
      previousAmount: prevAmt,
      newAmount: decision === 'kept' ? prevAmt : nextAmt,
      effectiveFromMonth,
      reviewedAt,
      reviewedById: typeof raw.reviewedById === 'string' ? raw.reviewedById.trim() : '',
      reviewedByName:
        typeof raw.reviewedByName === 'string' && raw.reviewedByName.trim()
          ? raw.reviewedByName.trim()
          : 'Admin',
      ...(typeof raw.note === 'string' && raw.note.trim()
        ? { note: raw.note.trim().slice(0, 500) }
        : {}),
    };
    const existing = byCycle.get(cycleMonth);
    if (!existing || candidate.reviewedAt >= existing.reviewedAt) {
      byCycle.set(cycleMonth, candidate);
    }
  }
  return Array.from(byCycle.values()).sort((a, b) => a.cycleMonth.localeCompare(b.cycleMonth));
}

export interface ContributionRateReviewStatus {
  intervalMonths: number;
  projectStartYm: string;
  currentMonthYm: string;
  currentMonthlyRate: number;
  status: 'upcoming' | 'due' | 'reviewed';
  isDue: boolean;
  activeCycleMonth: string;
  periodStartMonth: string;
  periodEndMonth: string;
  nextReviewMonth: string;
  currentCycleReview: ContributionRateReviewRecord | null;
  lastReview: ContributionRateReviewRecord | null;
  reviews: ContributionRateReviewRecord[];
}

/**
 * Computes whether the periodic (default every 6 months) monthly contribution rate review
 * is upcoming, currently due, or completed (either kept unchanged or updated) for the active checkpoint.
 *
 * Cycle checkpoints start at `projectStartYm + (intervalMonths - 1)` and repeat every `intervalMonths`:
 * e.g. Jan 2026 start -> Jun 2026 (2026-06), Dec 2026 (2026-12), Jun 2027 (2027-06), ...
 */
export function computeContributionRateReviewStatus(
  config?: FundConfig | null,
  referenceDate: Date = new Date()
): ContributionRateReviewStatus {
  const intervalMonths = resolveContributionReviewIntervalMonths(config);
  const projectStartYm = resolveProjectStartMonth(config);
  const currentMonthYm = getDhakaCurrentYearMonth(referenceDate).monthKey;
  const currentMonthlyRate = resolveMonthlyContributionTarget(config, currentMonthYm, referenceDate);
  const reviews = normalizeContributionRateReviews(config?.contributionRateReviews);
  const reviewsNewestFirst = reviews.slice().sort((a, b) => b.cycleMonth.localeCompare(a.cycleMonth));
  const lastReview = reviewsNewestFirst[0] ?? null;

  const firstReviewMonth = shiftYearMonth(projectStartYm, intervalMonths - 1);
  const diffFromStart = monthsBetweenYearMonths(projectStartYm, currentMonthYm);
  const reachedCyclesMinusOne =
    currentMonthYm < projectStartYm
      ? -1
      : Math.floor((diffFromStart + 1) / intervalMonths) - 1;

  if (reachedCyclesMinusOne < 0) {
    const preCycleReview =
      reviews.find((r) => r.cycleMonth === firstReviewMonth) ??
      (isValidYearMonth(config?.lastContributionRateReviewMonth) &&
      config!.lastContributionRateReviewMonth! >= firstReviewMonth
        ? lastReview
        : null);
    const hasCompletedFirst = Boolean(
      reviews.some((r) => r.cycleMonth >= firstReviewMonth) ||
        (isValidYearMonth(config?.lastContributionRateReviewMonth) &&
          config!.lastContributionRateReviewMonth! >= firstReviewMonth)
    );
    return {
      intervalMonths,
      projectStartYm,
      currentMonthYm,
      currentMonthlyRate,
      status: hasCompletedFirst ? 'reviewed' : 'upcoming',
      isDue: false,
      activeCycleMonth: firstReviewMonth,
      periodStartMonth: projectStartYm,
      periodEndMonth: firstReviewMonth,
      nextReviewMonth: hasCompletedFirst
        ? shiftYearMonth(firstReviewMonth, intervalMonths)
        : firstReviewMonth,
      currentCycleReview: preCycleReview,
      lastReview,
      reviews: reviewsNewestFirst,
    };
  }

  const activeCycleMonth = shiftYearMonth(
    projectStartYm,
    reachedCyclesMinusOne * intervalMonths + (intervalMonths - 1)
  );
  const periodStartMonth = shiftYearMonth(activeCycleMonth, -(intervalMonths - 1));
  const periodEndMonth = activeCycleMonth;

  const exactReview = reviews.find((r) => r.cycleMonth === activeCycleMonth) ?? null;
  const reviewedAtOrAfterCycle =
    Boolean(exactReview) ||
    reviews.some((r) => r.cycleMonth >= activeCycleMonth) ||
    Boolean(
      isValidYearMonth(config?.lastContributionRateReviewMonth) &&
        config!.lastContributionRateReviewMonth! >= activeCycleMonth
    );

  if (reviewedAtOrAfterCycle) {
    return {
      intervalMonths,
      projectStartYm,
      currentMonthYm,
      currentMonthlyRate,
      status: 'reviewed',
      isDue: false,
      activeCycleMonth,
      periodStartMonth,
      periodEndMonth,
      nextReviewMonth: shiftYearMonth(activeCycleMonth, intervalMonths),
      currentCycleReview: exactReview ?? lastReview,
      lastReview,
      reviews: reviewsNewestFirst,
    };
  }

  return {
    intervalMonths,
    projectStartYm,
    currentMonthYm,
    currentMonthlyRate,
    status: 'due',
    isDue: true,
    activeCycleMonth,
    periodStartMonth,
    periodEndMonth,
    nextReviewMonth: activeCycleMonth,
    currentCycleReview: null,
    lastReview,
    reviews: reviewsNewestFirst,
  };
}


