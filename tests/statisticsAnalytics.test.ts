import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DashboardOverview, LoanRequest, PublicUser } from '../src/types/cooperative.ts';
import {
  computeCharterProgressPct,
  computeCollectionClearanceStats,
  computeExecutiveStats,
  computeLoanPortfolioStats,
  safePct,
} from '../src/utils/statisticsAnalytics.ts';

function makeUser(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: 'u1',
    name: 'Test Member',
    email: 'test@example.com',
    role: 'member',
    memberCode: 'AC001',
    status: 'active',
    joinedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeLoan(overrides: Partial<LoanRequest> = {}): LoanRequest {
  return {
    id: 'loan-1',
    borrowerId: 'u1',
    borrowerName: 'Member One',
    borrowerCode: 'AC001',
    amount: 10000,
    installmentMonths: 5,
    monthlyInstallment: 2000,
    purpose: 'Medical',
    urgencyLevel: 'normal',
    encryptedSensitiveNotes: { iv: 'a', tag: 'b', ciphertext: 'c', keyVersion: '1' },
    status: 'active',
    eligibilitySnapshot: {
      noActiveLoan: true,
      noOverdueInstallments: true,
      beforeMaturityDate: true,
      eligible: true,
      reasons: [],
    },
    votes: [],
    requiredApprovals: 1,
    totalEligibleVoters: 1,
    installments: [],
    totalRepaid: 0,
    remainingBalance: 10000,
    requestedAt: '2026-05-01T00:00:00.000Z',
    disbursedAt: '2026-05-02T00:00:00.000Z',
    entryHash: 'hash',
    ...overrides,
  };
}

function makeOverview(overrides: Partial<DashboardOverview> = {}): DashboardOverview {
  return {
    config: {
      id: 'cfg-1',
      fundName: 'Amanah',
      currency: 'BDT',
      monthlyContributionAmount: 2000,
      maxLoanAmount: 50000,
      maxInstallmentMonths: 10,
      voteThresholdNumerator: 2,
      voteThresholdDenominator: 3,
      projectStartDate: '2026-01-01',
      maturityDate: '2028-01-01',
      halalInvestmentThesis: 'Halal',
      updatedAt: '2026-05-01T00:00:00.000Z',
      updatedBy: 'Admin',
    },
    phase: 'qard_hasan',
    daysUntilMaturity: 365,
    treasury: {
      totalContributionsPool: 100000,
      amanahHeight: 100000,
      currentBalance: 75000,
      qardHasanTotalCurrent: 25000,
      totalLoansDisbursed: 40000,
      approvedLoansDeducted: 40000,
      totalRepaid: 15000,
      activeLoansOutstanding: 25000,
      centralBalance: 75000,
      availableLiquidity: 75000,
      pendingContributionsAmount: 2000,
      pendingContributionsCount: 1,
      pendingLoansReviewCount: 0,
      pendingShuraReviewCount: 0,
      pendingVotesCount: 0,
      pendingDisbursementsCount: 0,
      deferredLoansCount: 1,
      pendingRepaymentsCount: 0,
      overdueInstallmentsCount: 1,
      totalProfitDistributedPool: 0,
      activeMembersCount: 4,
      contributingMembersCount: 4,
      pendingMembersCount: 0,
      pendingProfileRequestsCount: 0,
      openDecisionPollsCount: 0,
      upcomingMeetingsCount: 0,
      unreadNotificationsCount: 0,
      thisMonthKey: '2026-05',
      thisMonthContributionTarget: 8000,
      thisMonthContributionCollected: 6000,
      thisMonthDueTarget: 2000,
      thisMonthDueRemaining: 2000,
      thisMonthHasanInstallmentNeed: 4000,
      thisMonthHasanInstallmentCollected: 2000,
      thisMonthClearanceTotalMembers: 4,
      thisMonthClearanceClearedMembers: 2,
      activeBorrowers: [],
      thisMonthMemberClearance: [
        { userId: 'u1', memberName: 'A', memberCode: 'AC001', role: 'member', cleared: true, contributedAmount: 2000, targetAmount: 2000, status: 'cleared' },
        { userId: 'u2', memberName: 'B', memberCode: 'AC002', role: 'member', cleared: true, contributedAmount: 2000, targetAmount: 2000, status: 'cleared' },
        { userId: 'u3', memberName: 'C', memberCode: 'AC003', role: 'member', cleared: false, contributedAmount: 0, targetAmount: 2000, status: 'pending' },
        { userId: 'u4', memberName: 'D', memberCode: 'AC004', role: 'member', cleared: false, contributedAmount: 0, targetAmount: 2000, status: 'due' },
      ],
      fundSources: {
        monthlyContributionsInflow: 100000,
        monthlyContributionsDisbursed: 25000,
        monthlyContributionsAvailable: 75000,
        installmentRefundsInflow: 15000,
        installmentRefundsDisbursed: 10000,
        installmentRefundsAvailable: 5000,
        centralOwnReserveDisbursed: 5000,
        centralAccountCashBalance: 75000,
        p2pDirectSettledTotal: 12000,
        p2pPendingAckCount: 1,
        p2pPendingAckAmount: 2000,
      },
      monthlyLiquidityPlan: {
        monthKey: '2026-05',
        monthlyContributionsCollected: 6000,
        monthlyInstallmentRefundsCollected: 2000,
        monthlyTotalCollection: 8000,
        monthlyDisbursedSoFar: 3000,
        monthlyRemainingCapacity: 5000,
        queuedApprovedDemand: 9000,
        shortfallAmount: 4000,
        deferredLoansCount: 1,
      },
    },
    personal: {
      totalContributed: 30000,
      approvedContributionsCount: 10,
      pendingContributionsCount: 0,
      lastContribution: null,
      nextContributionDeadline: '2026-06-10',
      dueContributionMonths: 0,
      dueContributionAmount: 0,
      activeLoanBalance: 0,
      activeLoanMainAmount: 0,
      activeLoanDueAmount: 0,
      totalRepaidPersonal: 0,
      lastHasanInstallment: null,
      missedInstallmentsCount: 0,
      missedInstallmentsAmount: 0,
      nextLoanDeadline: null,
      nextOverallDeadline: '2026-06-10',
      totalProfitDistributed: 0,
      eligibility: {
        noActiveLoan: true,
        noOverdueInstallments: true,
        beforeMaturityDate: true,
        eligible: true,
        reasons: [],
      },
    },
    monthlySeries: [
      { month: '2026-03', contributions: 8000, disbursed: 0, repaid: 0 },
      { month: '2026-04', contributions: 6000, disbursed: 10000, repaid: 2000 },
      { month: '2026-05', contributions: 6000, disbursed: 0, repaid: 2000 },
    ],
    leaderboard: [
      {
        userId: 'u1',
        memberName: 'A',
        memberCode: 'AC001',
        totalContributed: 30000,
        approvedContributionsCount: 10,
        approvedMonthsCount: 5,
        currentStreakMonths: 5,
        consistencyScore: 100,
        currentMonthPaid: true,
        isSelf: true,
      },
      {
        userId: 'u2',
        memberName: 'B',
        memberCode: 'AC002',
        totalContributed: 10000,
        approvedContributionsCount: 5,
        approvedMonthsCount: 3,
        currentStreakMonths: 2,
        consistencyScore: 60,
        currentMonthPaid: true,
        isSelf: false,
      },
    ],
    storageEngine: 'encrypted_local_vault',
    ...overrides,
  };
}

describe('statisticsAnalytics', () => {
  it('computes safe percentages and charter progress cleanly', () => {
    expect(safePct(50, 0)).toBe(0);
    expect(safePct(120, 100)).toBe(100);
    expect(safePct(120, 100, false)).toBe(120);
    expect(computeCharterProgressPct('2026-01-01', '2027-01-01', Date.parse('2026-07-02'))).toBe(50);
    expect(computeCharterProgressPct('2026-01-01', '2027-01-01', Date.parse('2025-01-01'))).toBe(0);
  });

  it('computes executive KPIs and personal standing for members (hides personal standing for admins)', () => {
    const overview = makeOverview();
    const memberStats = computeExecutiveStats(overview, makeUser({ role: 'member', id: 'u1' }), Date.parse('2027-01-01'));
    expect(memberStats.thisMonthContribPct).toBe(75);
    expect(memberStats.thisMonthInstallmentPct).toBe(50);
    expect(memberStats.thisMonthCombinedPct).toBe(67);
    expect(memberStats.loanRecoveryPct).toBe(38);
    expect(memberStats.avgConsistencyPct).toBe(80);
    expect(memberStats.avgMemberSavings).toBe(20000);
    expect(memberStats.personalStanding?.rank).toBe(1);
    expect(memberStats.personalStanding?.vsAvgSavingsDelta).toBe(10000);
    expect(memberStats.personalStanding?.poolSharePct).toBe(30);

    const adminStats = computeExecutiveStats(overview, makeUser({ role: 'admin', id: 'admin-1' }));
    expect(adminStats.personalStanding).toBeNull();
  });

  it('handles empty overview gracefully without NaN', () => {
    const stats = computeExecutiveStats(null, makeUser());
    expect(stats.availableLiquidity).toBe(0);
    expect(stats.loanRecoveryPct).toBe(100);
    expect(stats.thisMonthCombinedPct).toBe(0);
    expect(stats.personalStanding).toBeNull();
  });

  it('computes loan portfolio pipeline, settlement mix, source split, urgency, and installment health', () => {
    const config = makeOverview().config;
    const loans: LoanRequest[] = [
      makeLoan({
        id: 'l1',
        amount: 20000,
        installmentMonths: 4,
        urgencyLevel: 'emergency',
        status: 'active',
        accountsDecision: {
          decidedById: 'a1',
          decidedByName: 'Acc',
          decidedAt: '2026-05-01T00:00:00.000Z',
          action: 'approve_allocate',
          settlementChannel: 'p2p',
          fundingSource: 'mixed',
          fundingBreakdown: {
            fromMonthlyContributions: 12000,
            fromInstallmentRefunds: 5000,
            fromCentralOwnFund: 3000,
          },
          signatureHash: 'sig',
        },
        installments: [
          { installmentNumber: 1, dueDate: '2026-04-01', amount: 5000, paidAmount: 5000, status: 'paid' },
          { installmentNumber: 2, dueDate: '2026-05-01', amount: 5000, paidAmount: 0, status: 'overdue' },
          { installmentNumber: 3, dueDate: '2026-06-01', amount: 5000, paidAmount: 0, status: 'awaiting_recipient_ack' },
          { installmentNumber: 4, dueDate: '2026-07-01', amount: 5000, paidAmount: 0, status: 'scheduled' },
        ],
      }),
      makeLoan({
        id: 'l2',
        amount: 10000,
        installmentMonths: 2,
        urgencyLevel: 'high',
        status: 'repaid',
        installments: [
          { installmentNumber: 1, dueDate: '2026-03-01', amount: 5000, paidAmount: 5000, status: 'paid' },
          { installmentNumber: 2, dueDate: '2026-04-01', amount: 5000, paidAmount: 5000, status: 'paid' },
        ],
      }),
      makeLoan({ id: 'l3', amount: 8000, status: 'deferred_next_month', urgencyLevel: 'normal' }),
      makeLoan({ id: 'l4', amount: 5000, status: 'shura_declined', urgencyLevel: 'normal' }),
    ];

    const portfolio = computeLoanPortfolioStats(loans, config);
    expect(portfolio.totalRequests).toBe(4);
    expect(portfolio.activeCount).toBe(1);
    expect(portfolio.repaidCount).toBe(1);
    expect(portfolio.deferredCount).toBe(1);
    expect(portfolio.declinedCount).toBe(1);
    expect(portfolio.avgLoanAmount).toBe(15000);
    expect(portfolio.avgTenureMonths).toBe(3);

    expect(portfolio.settlementMix.p2pAmount).toBe(20000);
    expect(portfolio.settlementMix.centralAmount).toBe(10000);
    expect(portfolio.settlementMix.p2pPct).toBe(67);
    expect(portfolio.settlementMix.centralPct).toBe(33);

    expect(portfolio.sourceAllocationTotals.fromMonthlyContributions).toBe(22000);
    expect(portfolio.sourceAllocationTotals.fromInstallmentRefunds).toBe(5000);
    expect(portfolio.sourceAllocationTotals.fromCentralOwnFund).toBe(3000);

    expect(portfolio.installmentHealth.paidCount).toBe(3);
    expect(portfolio.installmentHealth.overdueCount).toBe(1);
    expect(portfolio.installmentHealth.inVerificationCount).toBe(1);
    expect(portfolio.installmentHealth.scheduledCount).toBe(1);
    expect(portfolio.installmentHealth.onTimePaidPct).toBe(60);
    expect(portfolio.installmentHealth.overdueRatePct).toBe(20);
  });

  it('conserves total installment value when pending_verification or overdue is partially submitted', () => {
    const config = makeOverview().config;
    const loans: LoanRequest[] = [
      makeLoan({
        id: 'l-partial',
        amount: 10000,
        status: 'active',
        installments: [
          {
            installmentNumber: 1,
            dueDate: '2026-04-01',
            amount: 5000,
            paidAmount: 1000,
            pendingAmount: 1500,
            status: 'pending_verification',
          },
          {
            installmentNumber: 2,
            dueDate: '2026-03-01',
            amount: 5000,
            paidAmount: 500,
            pendingAmount: 1000,
            status: 'overdue',
          },
        ],
      }),
    ];

    const portfolio = computeLoanPortfolioStats(loans, config);
    expect(portfolio.installmentHealth.inVerificationAmount).toBe(2500);
    expect(portfolio.installmentHealth.scheduledAmount).toBe(2500);
    expect(portfolio.installmentHealth.overdueAmount).toBe(3500);
    // 1000 + 500 already paid + 2500 pending + 2500 scheduled + 3500 overdue = 10000
    expect(
      1500 +
        portfolio.installmentHealth.inVerificationAmount +
        portfolio.installmentHealth.scheduledAmount +
        portfolio.installmentHealth.overdueAmount
    ).toBe(10000);
  });

  it('computes cooperative collection target stats from overview monthlySeries', () => {
    const overview = makeOverview();
    const collection = computeCollectionClearanceStats(overview, 3);
    expect(collection.monthlyTargetPoints.length).toBe(3);
    expect(collection.monthsMetTargetCount).toBe(1);
    expect(collection.clearedCount).toBe(2);
    expect(collection.pendingCount).toBe(1);
    expect(collection.dueCount).toBe(1);
    expect(collection.clearedPct).toBe(50);
  });

  it('keeps English and Bangla Statistics translation keys in full parity', () => {
    const flattenKeys = (obj: Record<string, unknown>, prefix = ''): string[] => {
      const keys: string[] = [];
      for (const [k, v] of Object.entries(obj)) {
        const next = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          keys.push(...flattenKeys(v as Record<string, unknown>, next));
        } else {
          keys.push(next);
        }
      }
      return keys.sort();
    };

    const en = JSON.parse(readFileSync(resolve('src/i18n/messages/en.json'), 'utf8'));
    const bn = JSON.parse(readFileSync(resolve('src/i18n/messages/bn.json'), 'utf8'));
    expect(flattenKeys(bn.Statistics)).toEqual(flattenKeys(en.Statistics));
  });
});
