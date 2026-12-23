import type {
  DashboardOverview,
  FundConfig,
  LeaderboardEntry,
  LoanRequest,
  LoanUrgencyLevel,
  MonthClearanceEntry,
  MonthlyCashflowPoint,
  PublicUser,
} from '../types/cooperative.ts';
import { resolveMonthlyContributionTarget } from './contributionSchedule.ts';
import { formatBillingMonth, getDhakaCurrentYearMonth, round2 } from './format.ts';
import { isLoanOnOrAfterProjectStart, resolveProjectStartDate } from './projectDates.ts';

export type SafeRatioResult = {
  value: number;
  target: number;
  pct: number;
};

export function safePct(numerator: number, denominator: number, clamp100 = true): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return 0;
  }
  const raw = Math.round((numerator / denominator) * 100);
  if (clamp100) {
    return Math.max(0, Math.min(100, raw));
  }
  return Math.max(0, raw);
}

export function computeCharterProgressPct(
  startIso?: string,
  maturityIso?: string,
  nowMs: number = Date.now()
): number {
  if (!startIso || !maturityIso) return 0;
  const start = Date.parse(startIso);
  const end = Date.parse(maturityIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  if (nowMs <= start) return 0;
  if (nowMs >= end) return 100;
  return Math.max(1, Math.min(99, Math.round(((nowMs - start) / (end - start)) * 100)));
}

export interface ExecutiveStats {
  availableLiquidity: number;
  centralBalance: number;
  totalPool: number;
  activeLoansOutstanding: number;
  liquidityUtilizationPct: number;
  thisMonthCombinedCollected: number;
  thisMonthCombinedTarget: number;
  thisMonthCombinedPct: number;
  thisMonthContribCollected: number;
  thisMonthContribTarget: number;
  thisMonthContribPct: number;
  thisMonthInstallmentCollected: number;
  thisMonthInstallmentNeed: number;
  thisMonthInstallmentPct: number;
  totalLoansDisbursed: number;
  totalRepaid: number;
  loanRecoveryPct: number;
  overdueInstallmentsCount: number;
  clearedMembersCount: number;
  totalClearanceMembersCount: number;
  clearancePct: number;
  avgConsistencyPct: number;
  avgMemberSavings: number;
  charterProgressPct: number;
  personalStanding: {
    rank: number;
    totalMembers: number;
    totalContributed: number;
    consistencyScore: number;
    currentStreakMonths: number;
    poolSharePct: number;
    vsAvgSavingsDelta: number;
    vsAvgConsistencyDelta: number;
  } | null;
}

export function computeExecutiveStats(
  overview: DashboardOverview | null,
  user: PublicUser,
  nowMs: number = Date.now()
): ExecutiveStats {
  const treasury = overview?.treasury;
  const config = overview?.config ?? null;
  const leaderboard: LeaderboardEntry[] = overview?.leaderboard ?? [];

  const availableLiquidity = round2(treasury?.availableLiquidity ?? 0);
  const centralBalance = round2(treasury?.centralBalance ?? 0);
  const totalPool = round2(treasury?.totalContributionsPool ?? 0);
  const activeLoansOutstanding = round2(treasury?.activeLoansOutstanding ?? 0);

  const capitalDeployedBase = Math.max(totalPool, availableLiquidity + activeLoansOutstanding);
  const liquidityUtilizationPct = safePct(activeLoansOutstanding, capitalDeployedBase);

  const thisMonthContribCollected = round2(treasury?.thisMonthContributionCollected ?? 0);
  const thisMonthContribTarget = round2(treasury?.thisMonthContributionTarget ?? 0);
  const thisMonthContribPct = safePct(thisMonthContribCollected, thisMonthContribTarget);

  const thisMonthInstallmentCollected = round2(treasury?.thisMonthHasanInstallmentCollected ?? 0);
  const thisMonthInstallmentNeed = round2(treasury?.thisMonthHasanInstallmentNeed ?? 0);
  const thisMonthInstallmentPct = safePct(thisMonthInstallmentCollected, thisMonthInstallmentNeed);

  const thisMonthCombinedCollected = round2(
    thisMonthContribCollected + thisMonthInstallmentCollected
  );
  const thisMonthCombinedTarget = round2(thisMonthContribTarget + thisMonthInstallmentNeed);
  const thisMonthCombinedPct = safePct(thisMonthCombinedCollected, thisMonthCombinedTarget);

  const totalLoansDisbursed = round2(treasury?.totalLoansDisbursed ?? 0);
  const totalRepaid = round2(treasury?.totalRepaid ?? 0);
  const loanRecoveryPct =
    totalLoansDisbursed > 0 ? safePct(totalRepaid, totalLoansDisbursed) : 100;

  const overdueInstallmentsCount = treasury?.overdueInstallmentsCount ?? 0;

  const clearedMembersCount = treasury?.thisMonthClearanceClearedMembers ?? 0;
  const totalClearanceMembersCount = treasury?.thisMonthClearanceTotalMembers ?? 0;
  const clearancePct = safePct(clearedMembersCount, totalClearanceMembersCount);

  const memberCount = leaderboard.length;
  const avgConsistencyPct =
    memberCount > 0
      ? Math.round(
          leaderboard.reduce((sum, entry) => sum + entry.consistencyScore, 0) / memberCount
        )
      : 0;
  const avgMemberSavings =
    memberCount > 0
      ? round2(
          leaderboard.reduce((sum, entry) => sum + entry.totalContributed, 0) / memberCount
        )
      : 0;

  const startIso = resolveProjectStartDate(config);
  const charterProgressPct = computeCharterProgressPct(startIso, config?.maturityDate, nowMs);

  let personalStanding: ExecutiveStats['personalStanding'] = null;
  if (user.role !== 'admin' && leaderboard.length > 0) {
    const sortedByTotal = [...leaderboard].sort((a, b) => {
      if (b.totalContributed !== a.totalContributed) return b.totalContributed - a.totalContributed;
      if (b.approvedMonthsCount !== a.approvedMonthsCount) {
        return b.approvedMonthsCount - a.approvedMonthsCount;
      }
      return b.currentStreakMonths - a.currentStreakMonths;
    });
    const idx = sortedByTotal.findIndex((entry) => entry.isSelf || entry.userId === user.id);
    if (idx >= 0) {
      const self = sortedByTotal[idx];
      personalStanding = {
        rank: idx + 1,
        totalMembers: sortedByTotal.length,
        totalContributed: self.totalContributed,
        consistencyScore: self.consistencyScore,
        currentStreakMonths: self.currentStreakMonths,
        poolSharePct: safePct(self.totalContributed, totalPool, true),
        vsAvgSavingsDelta: round2(self.totalContributed - avgMemberSavings),
        vsAvgConsistencyDelta: self.consistencyScore - avgConsistencyPct,
      };
    }
  }

  return {
    availableLiquidity,
    centralBalance,
    totalPool,
    activeLoansOutstanding,
    liquidityUtilizationPct,
    thisMonthCombinedCollected,
    thisMonthCombinedTarget,
    thisMonthCombinedPct,
    thisMonthContribCollected,
    thisMonthContribTarget,
    thisMonthContribPct,
    thisMonthInstallmentCollected,
    thisMonthInstallmentNeed,
    thisMonthInstallmentPct,
    totalLoansDisbursed,
    totalRepaid,
    loanRecoveryPct,
    overdueInstallmentsCount,
    clearedMembersCount,
    totalClearanceMembersCount,
    clearancePct,
    avgConsistencyPct,
    avgMemberSavings,
    charterProgressPct,
    personalStanding,
  };
}

export type LoanStageBucketKey =
  | 'active'
  | 'repaid'
  | 'awaiting_disbursement'
  | 'in_review'
  | 'deferred'
  | 'declined';

export interface LoanStageStat {
  key: LoanStageBucketKey;
  count: number;
  amount: number;
  sharePct: number;
}

export interface SettlementMixStat {
  centralCount: number;
  centralAmount: number;
  p2pCount: number;
  p2pAmount: number;
  centralPct: number;
  p2pPct: number;
}

export interface UrgencyMixStat {
  level: LoanUrgencyLevel;
  count: number;
  amount: number;
  sharePct: number;
}

export interface InstallmentHealthStats {
  totalCount: number;
  paidCount: number;
  scheduledCount: number;
  inVerificationCount: number;
  overdueCount: number;
  paidAmount: number;
  scheduledAmount: number;
  inVerificationAmount: number;
  overdueAmount: number;
  onTimePaidPct: number;
  overdueRatePct: number;
}

export interface LoanPortfolioStats {
  totalRequests: number;
  activeCount: number;
  repaidCount: number;
  deferredCount: number;
  declinedCount: number;
  avgLoanAmount: number;
  avgTenureMonths: number;
  stages: LoanStageStat[];
  settlementMix: SettlementMixStat;
  urgencyMix: UrgencyMixStat[];
  installmentHealth: InstallmentHealthStats;
  sourceAllocationTotals: {
    fromMonthlyContributions: number;
    fromInstallmentRefunds: number;
    fromCentralOwnFund: number;
    totalAllocated: number;
  };
}

function classifyLoanStage(status: LoanRequest['status']): LoanStageBucketKey {
  switch (status) {
    case 'active':
      return 'active';
    case 'repaid':
      return 'repaid';
    case 'approved_pending_disbursement':
      return 'awaiting_disbursement';
    case 'deferred_next_month':
      return 'deferred';
    case 'shura_declined':
    case 'rejected':
      return 'declined';
    case 'pending_manager_review':
    case 'pending_shura_review':
    case 'pending_vote':
    case 'pending_accounts_decision':
    default:
      return 'in_review';
  }
}

export function computeLoanPortfolioStats(
  loans: LoanRequest[],
  config: FundConfig | null
): LoanPortfolioStats {
  const effectiveStartDate = resolveProjectStartDate(config);
  const scopedLoans = loans.filter((l) => isLoanOnOrAfterProjectStart(l, effectiveStartDate));

  const stageMap: Record<LoanStageBucketKey, { count: number; amount: number }> = {
    active: { count: 0, amount: 0 },
    repaid: { count: 0, amount: 0 },
    awaiting_disbursement: { count: 0, amount: 0 },
    in_review: { count: 0, amount: 0 },
    deferred: { count: 0, amount: 0 },
    declined: { count: 0, amount: 0 },
  };

  let centralCount = 0;
  let centralAmount = 0;
  let p2pCount = 0;
  let p2pAmount = 0;

  const urgencyMap: Record<LoanUrgencyLevel, { count: number; amount: number }> = {
    emergency: { count: 0, amount: 0 },
    high: { count: 0, amount: 0 },
    normal: { count: 0, amount: 0 },
  };

  let paidCount = 0;
  let scheduledCount = 0;
  let inVerificationCount = 0;
  let overdueCount = 0;
  let paidAmount = 0;
  let scheduledAmount = 0;
  let inVerificationAmount = 0;
  let overdueAmount = 0;

  let fromMonthlyContributions = 0;
  let fromInstallmentRefunds = 0;
  let fromCentralOwnFund = 0;

  let approvedOrLiveCount = 0;
  let approvedOrLiveAmount = 0;
  let approvedOrLiveTenure = 0;

  scopedLoans.forEach((loan) => {
    const stage = classifyLoanStage(loan.status);
    stageMap[stage].count += 1;
    stageMap[stage].amount = round2(stageMap[stage].amount + loan.amount);

    const urgency: LoanUrgencyLevel =
      loan.urgencyLevel === 'emergency' || loan.urgencyLevel === 'high'
        ? loan.urgencyLevel
        : 'normal';
    if (stage !== 'declined') {
      urgencyMap[urgency].count += 1;
      urgencyMap[urgency].amount = round2(urgencyMap[urgency].amount + loan.amount);
    }

    if (stage === 'active' || stage === 'repaid' || stage === 'awaiting_disbursement') {
      approvedOrLiveCount += 1;
      approvedOrLiveAmount = round2(approvedOrLiveAmount + loan.amount);
      approvedOrLiveTenure += loan.installmentMonths;

      const channel =
        loan.accountsDisbursement?.settlementChannel ??
        loan.accountsDecision?.settlementChannel ??
        'central_account';
      if (channel === 'p2p') {
        p2pCount += 1;
        p2pAmount = round2(p2pAmount + loan.amount);
      } else {
        centralCount += 1;
        centralAmount = round2(centralAmount + loan.amount);
      }

      const breakdown =
        loan.accountsDisbursement?.fundingBreakdown ??
        loan.accountsDecision?.fundingBreakdown;
      const explicitSource =
        loan.accountsDisbursement?.fundingSource ?? loan.accountsDecision?.fundingSource;
      if (breakdown) {
        fromMonthlyContributions = round2(
          fromMonthlyContributions + (breakdown.fromMonthlyContributions || 0)
        );
        fromInstallmentRefunds = round2(
          fromInstallmentRefunds + (breakdown.fromInstallmentRefunds || 0)
        );
        fromCentralOwnFund = round2(fromCentralOwnFund + (breakdown.fromCentralOwnFund || 0));
      } else if (loan.status === 'active' || loan.status === 'repaid') {
        if (explicitSource === 'installment_refunds') {
          fromInstallmentRefunds = round2(fromInstallmentRefunds + loan.amount);
        } else if (explicitSource === 'central_own_fund') {
          fromCentralOwnFund = round2(fromCentralOwnFund + loan.amount);
        } else {
          fromMonthlyContributions = round2(fromMonthlyContributions + loan.amount);
        }
      }
    }

    if (loan.status === 'active' || loan.status === 'repaid') {
      (loan.installments || []).forEach((inst) => {
        const remaining = Math.max(0, round2(inst.amount - (inst.paidAmount || 0)));
        const rawPending =
          typeof inst.pendingAmount === 'number' && Number.isFinite(inst.pendingAmount)
            ? Math.max(0, round2(inst.pendingAmount))
            : 0;
        const clampedPending = Math.min(remaining, rawPending);

        if (inst.status === 'paid') {
          paidCount += 1;
          paidAmount = round2(paidAmount + (inst.paidAmount || inst.amount));
        } else if (inst.status === 'overdue') {
          overdueCount += 1;
          if (clampedPending > 0) {
            inVerificationAmount = round2(inVerificationAmount + clampedPending);
            overdueAmount = round2(overdueAmount + round2(remaining - clampedPending));
          } else {
            overdueAmount = round2(overdueAmount + remaining);
          }
        } else if (
          inst.status === 'pending_verification' ||
          inst.status === 'awaiting_recipient_ack'
        ) {
          inVerificationCount += 1;
          const verifAmt = clampedPending > 0 ? clampedPending : remaining;
          inVerificationAmount = round2(inVerificationAmount + verifAmt);
          if (verifAmt < remaining) {
            scheduledAmount = round2(scheduledAmount + round2(remaining - verifAmt));
          }
        } else {
          scheduledCount += 1;
          scheduledAmount = round2(scheduledAmount + remaining);
        }
      });
    }
  });

  const totalRequests = scopedLoans.length;
  const stageOrder: LoanStageBucketKey[] = [
    'active',
    'repaid',
    'awaiting_disbursement',
    'in_review',
    'deferred',
    'declined',
  ];

  const stages: LoanStageStat[] = stageOrder.map((key) => ({
    key,
    count: stageMap[key].count,
    amount: stageMap[key].amount,
    sharePct: safePct(stageMap[key].count, totalRequests),
  }));

  const settlementTotalAmount = round2(centralAmount + p2pAmount);
  const centralPct = safePct(centralAmount, settlementTotalAmount);
  const p2pPct = settlementTotalAmount > 0 ? Math.max(0, 100 - centralPct) : 0;

  const urgencyTotalCount =
    urgencyMap.emergency.count + urgencyMap.high.count + urgencyMap.normal.count;
  const urgencyOrder: LoanUrgencyLevel[] = ['emergency', 'high', 'normal'];
  const urgencyMix: UrgencyMixStat[] = urgencyOrder.map((level) => ({
    level,
    count: urgencyMap[level].count,
    amount: urgencyMap[level].amount,
    sharePct: safePct(urgencyMap[level].count, urgencyTotalCount),
  }));

  const totalInstallments = paidCount + scheduledCount + inVerificationCount + overdueCount;
  const maturedInstallments = paidCount + overdueCount + inVerificationCount;
  const onTimePaidPct = maturedInstallments > 0 ? safePct(paidCount, maturedInstallments) : 100;
  const overdueRatePct = maturedInstallments > 0 ? safePct(overdueCount, maturedInstallments) : 0;

  return {
    totalRequests,
    activeCount: stageMap.active.count,
    repaidCount: stageMap.repaid.count,
    deferredCount: stageMap.deferred.count,
    declinedCount: stageMap.declined.count,
    avgLoanAmount:
      approvedOrLiveCount > 0 ? round2(approvedOrLiveAmount / approvedOrLiveCount) : 0,
    avgTenureMonths:
      approvedOrLiveCount > 0 ? Math.round((approvedOrLiveTenure / approvedOrLiveCount) * 10) / 10 : 0,
    stages,
    settlementMix: {
      centralCount,
      centralAmount,
      p2pCount,
      p2pAmount,
      centralPct,
      p2pPct,
    },
    urgencyMix,
    installmentHealth: {
      totalCount: totalInstallments,
      paidCount,
      scheduledCount,
      inVerificationCount,
      overdueCount,
      paidAmount,
      scheduledAmount,
      inVerificationAmount,
      overdueAmount,
      onTimePaidPct,
      overdueRatePct,
    },
    sourceAllocationTotals: {
      fromMonthlyContributions,
      fromInstallmentRefunds,
      fromCentralOwnFund,
      totalAllocated: round2(
        fromMonthlyContributions + fromInstallmentRefunds + fromCentralOwnFund
      ),
    },
  };
}

export interface CoopCollectionMonthPoint {
  month: string;
  monthLabel: string;
  collected: number;
  target: number;
  attainmentPct: number;
}

export interface CollectionClearanceStats {
  monthlyTargetPoints: CoopCollectionMonthPoint[];
  avgAttainmentPct: number;
  monthsMetTargetCount: number;
  clearedCount: number;
  pendingCount: number;
  dueCount: number;
  totalMembers: number;
  clearedPct: number;
  pendingPct: number;
  duePct: number;
}

function getRecentMonthKeys(count: number, anchorMonthKey?: string): string[] {
  const dhakaNow = getDhakaCurrentYearMonth();
  let year = dhakaNow.year;
  let month = dhakaNow.month;
  if (anchorMonthKey && /^\d{4}-\d{2}$/.test(anchorMonthKey)) {
    const [y, m] = anchorMonthKey.split('-').map(Number);
    if (y && m) {
      year = y;
      month = m;
    }
  }
  const result: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    result.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return result;
}

/**
 * Computes cooperative-wide collection-vs-target progress from `overview.monthlySeries`
 * (never from role-filtered `contributions`), so both members and reviewers see accurate pool totals.
 */
export function computeCollectionClearanceStats(
  overview: DashboardOverview | null,
  monthsWindow: number = 6
): CollectionClearanceStats {
  const config = overview?.config ?? null;
  const treasury = overview?.treasury;
  const monthlySeries: MonthlyCashflowPoint[] = overview?.monthlySeries ?? [];
  const effectiveStartDate = resolveProjectStartDate(config);
  const effectiveStartYm = effectiveStartDate.slice(0, 7);

  const contributingCount = Math.max(
    0,
    treasury?.contributingMembersCount ?? treasury?.thisMonthClearanceTotalMembers ?? 0
  );

  const seriesByMonth = new Map<string, number>();
  monthlySeries.forEach((pt) => {
    if (pt.month >= effectiveStartYm) {
      seriesByMonth.set(pt.month, round2(pt.contributions));
    }
  });
  if (treasury?.thisMonthKey && treasury.thisMonthKey >= effectiveStartYm) {
    seriesByMonth.set(treasury.thisMonthKey, round2(treasury.thisMonthContributionCollected));
  }

  const recentKeys = getRecentMonthKeys(monthsWindow, treasury?.thisMonthKey).filter(
    (ym) => ym >= effectiveStartYm
  );
  const mergedKeys = Array.from(
    new Set([...recentKeys, ...Array.from(seriesByMonth.keys())])
  )
    .sort((a, b) => a.localeCompare(b))
    .slice(-monthsWindow);

  const monthlyTargetPoints: CoopCollectionMonthPoint[] = mergedKeys.map((month) => {
    const collected = round2(seriesByMonth.get(month) ?? 0);
    const isAnchorMonth = treasury?.thisMonthKey === month && treasury.thisMonthContributionTarget > 0;
    const target = isAnchorMonth
      ? round2(treasury!.thisMonthContributionTarget)
      : round2(resolveMonthlyContributionTarget(config, month) * contributingCount);
    return {
      month,
      monthLabel: formatBillingMonth(month),
      collected,
      target,
      attainmentPct: safePct(collected, target, false),
    };
  });

  const activeTargetPoints = monthlyTargetPoints.filter((p) => p.target > 0);
  const avgAttainmentPct =
    activeTargetPoints.length > 0
      ? Math.round(
          activeTargetPoints.reduce((sum, p) => sum + Math.min(100, p.attainmentPct), 0) /
            activeTargetPoints.length
        )
      : 0;
  const monthsMetTargetCount = activeTargetPoints.filter((p) => p.collected >= p.target).length;

  const entries: MonthClearanceEntry[] = treasury?.thisMonthMemberClearance ?? [];
  const clearedCount = entries.filter((e) => e.status === 'cleared').length;
  const pendingCount = entries.filter((e) => e.status === 'pending').length;
  const dueCount = entries.filter((e) => e.status !== 'cleared' && e.status !== 'pending').length;
  const totalMembers = entries.length;

  return {
    monthlyTargetPoints,
    avgAttainmentPct,
    monthsMetTargetCount,
    clearedCount,
    pendingCount,
    dueCount,
    totalMembers,
    clearedPct: safePct(clearedCount, totalMembers),
    pendingPct: safePct(pendingCount, totalMembers),
    duePct: safePct(dueCount, totalMembers),
  };
}
