import { describe, expect, it } from 'vitest';
import { sanitizeUser } from '../src/server/auth.ts';
import { buildDashboardOverview, buildMonthlySheetData } from '../src/server/cooperativeService.ts';
import { encryptSensitiveObject } from '../src/server/crypto.ts';
import { createEmptyDatabaseState, normalizeDatabaseState, type DatabaseState } from '../src/server/database.ts';
import { buildMonthlyFundSummaryData } from '../src/server/monthlyReportService.ts';
import type { Contribution } from '../src/types/cooperative.ts';
import {
  applyMonthlyContributionRateChange,
  computeContributionRateReviewStatus,
  normalizeContributionRateReviews,
  resolveMonthlyContributionTarget,
} from '../src/utils/contributionSchedule.ts';

function createSixMonthFixture(opts?: { omitMonths?: string[]; includeJuly5k?: boolean }): DatabaseState {
  const state = createEmptyDatabaseState();
  state.fundConfig = {
    ...state.fundConfig,
    projectStartDate: '2026-01-01',
    maturityDate: '2036-12-31',
    monthlyContributionAmount: 3000,
  };

  state.users = [
    {
      id: 'mem-1',
      name: 'Tariq Mahmud',
      email: 'tariq@amanah.test',
      memberCode: 'AC001',
      role: 'member',
      status: 'active',
      joinedAt: '2026-01-01T00:00:00.000Z',
      passwordHash: 'hash',
    },
  ];

  const encContrib = encryptSensitiveObject({
    senderAccount: '01700000001',
    referenceId: 'TXN-001',
  });

  const omit = new Set(opts?.omitMonths || []);
  const contributions: Contribution[] = [];
  for (let m = 1; m <= 6; m += 1) {
    const ym = `2026-${String(m).padStart(2, '0')}`;
    if (omit.has(ym)) continue;
    contributions.push({
      id: `c-${ym}`,
      userId: 'mem-1',
      memberCode: 'AC001',
      memberName: 'Tariq Mahmud',
      billingMonth: ym,
      amount: 3000,
      channel: 'mfs',
      providerName: 'bKash',
      maskedReference: `***00${m}`,
      encryptedDetails: encContrib,
      status: 'approved',
      submittedAt: `${ym}-10T10:00:00.000Z`,
      entryHash: `hash-${ym}`,
    });
  }

  if (opts?.includeJuly5k) {
    contributions.push({
      id: 'c-2026-07',
      userId: 'mem-1',
      memberCode: 'AC001',
      memberName: 'Tariq Mahmud',
      billingMonth: '2026-07',
      amount: 5000,
      channel: 'mfs',
      providerName: 'bKash',
      maskedReference: '***007',
      encryptedDetails: encContrib,
      status: 'approved',
      submittedAt: '2026-07-08T10:00:00.000Z',
      entryHash: 'hash-2026-07',
    });
  }

  state.contributions = contributions;
  return state;
}

describe('Monthly contribution schedule & non-retroactive due calculation', () => {
  it('never adds retroactive 2000 due to prior 3000-paid months after raising rate to 5000', () => {
    const refJuly = new Date('2026-07-15T10:00:00.000Z');
    const state = createSixMonthFixture({ includeJuly5k: true });

    const applied = applyMonthlyContributionRateChange(state.fundConfig, {
      amount: 5000,
      effectiveFromMonth: '2026-07',
      actorName: 'System Admin',
      earliestAnchorMonth: '2026-01',
      referenceDate: refJuly,
    });
    state.fundConfig.monthlyContributionSchedule = applied.schedule;
    state.fundConfig.monthlyContributionEffectiveMonth = applied.effectiveFromMonth;
    state.fundConfig.monthlyContributionAmount = applied.activeAmount;

    expect(applied.activeAmount).toBe(5000);
    expect(applied.schedule).toHaveLength(2);
    expect(resolveMonthlyContributionTarget(state.fundConfig, '2026-01', refJuly)).toBe(3000);
    expect(resolveMonthlyContributionTarget(state.fundConfig, '2026-06', refJuly)).toBe(3000);
    expect(resolveMonthlyContributionTarget(state.fundConfig, '2026-07', refJuly)).toBe(5000);

    const overviewPaid = buildDashboardOverview(state, sanitizeUser(state.users[0]), refJuly);
    expect(overviewPaid.personal.dueContributionMonths).toBe(0);
    expect(overviewPaid.personal.dueContributionAmount).toBe(0);
    expect(overviewPaid.treasury.thisMonthDueTarget).toBe(23000); // 6*3000 + 5000
    expect(overviewPaid.treasury.thisMonthDueRemaining).toBe(0);

    // If July itself is unpaid, ONLY July (5000) is due — zero phantom 12000 from Jan..Jun
    const stateJulyUnpaid = createSixMonthFixture({ includeJuly5k: false });
    stateJulyUnpaid.fundConfig = { ...state.fundConfig };
    const overviewJulyDue = buildDashboardOverview(
      stateJulyUnpaid,
      sanitizeUser(stateJulyUnpaid.users[0]),
      refJuly
    );
    expect(overviewJulyDue.personal.dueContributionMonths).toBe(1);
    expect(overviewJulyDue.personal.dueContributionAmount).toBe(5000);
    expect(overviewJulyDue.treasury.thisMonthDueRemaining).toBe(5000);

    // If May (3000) and July (5000) were both unpaid, total due is exactly 8000 across 2 months
    const stateMayAndJulyUnpaid = createSixMonthFixture({
      omitMonths: ['2026-05'],
      includeJuly5k: false,
    });
    stateMayAndJulyUnpaid.fundConfig = { ...state.fundConfig };
    const overviewMixedDue = buildDashboardOverview(
      stateMayAndJulyUnpaid,
      sanitizeUser(stateMayAndJulyUnpaid.users[0]),
      refJuly
    );
    expect(overviewMixedDue.personal.dueContributionMonths).toBe(2);
    expect(overviewMixedDue.personal.dueContributionAmount).toBe(8000);
    expect(overviewMixedDue.treasury.thisMonthDueRemaining).toBe(8000);
  });

  it('preserves historical monthlyTarget and Paid status in Balance Sheet and Monthly PDF Summary', () => {
    const refJuly = new Date('2026-07-15T10:00:00.000Z');
    const state = createSixMonthFixture({ includeJuly5k: true });
    const applied = applyMonthlyContributionRateChange(state.fundConfig, {
      amount: 5000,
      effectiveFromMonth: '2026-07',
      actorName: 'System Admin',
      referenceDate: refJuly,
    });
    state.fundConfig.monthlyContributionSchedule = applied.schedule;
    state.fundConfig.monthlyContributionAmount = applied.activeAmount;

    const marchSheet = buildMonthlySheetData(state, '2026-03', refJuly);
    expect(marchSheet.monthlyTarget).toBe(3000);
    expect(marchSheet.rows[0]?.contributionTarget).toBe(3000);
    expect(marchSheet.rows[0]?.contributionStatus).toBe('paid');

    const julySheet = buildMonthlySheetData(state, '2026-07', refJuly);
    expect(julySheet.monthlyTarget).toBe(5000);
    expect(julySheet.rows[0]?.contributionTarget).toBe(5000);
    expect(julySheet.rows[0]?.contributionStatus).toBe('paid');

    const marchPdf = buildMonthlyFundSummaryData(state, '2026-03');
    expect(marchPdf.monthContributionsTarget).toBe(3000);
    expect(marchPdf.monthDueRemaining).toBe(0);

    const julyPdf = buildMonthlyFundSummaryData(state, '2026-07');
    expect(julyPdf.monthContributionsTarget).toBe(5000);
    expect(julyPdf.monthDueRemaining).toBe(0);
  });

  it('keeps active rate unchanged until a future-scheduled effective month arrives and sanitizes vault state', () => {
    const refJuly = new Date('2026-07-15T10:00:00.000Z');
    const refAugust = new Date('2026-08-02T10:00:00.000Z');
    const state = createSixMonthFixture();

    const scheduled = applyMonthlyContributionRateChange(state.fundConfig, {
      amount: 5000,
      effectiveFromMonth: '2026-08',
      actorName: 'System Admin',
      referenceDate: refJuly,
    });
    state.fundConfig.monthlyContributionSchedule = scheduled.schedule;
    state.fundConfig.monthlyContributionEffectiveMonth = scheduled.effectiveFromMonth;
    state.fundConfig.monthlyContributionAmount = scheduled.activeAmount;

    // During July, rate remains 3000
    expect(scheduled.activeAmount).toBe(3000);
    const julyOverview = buildDashboardOverview(state, sanitizeUser(state.users[0]), refJuly);
    expect(julyOverview.config.monthlyContributionAmount).toBe(3000);

    // Once August arrives, rate automatically becomes 5000 without touching July's 3000 target
    const augustOverview = buildDashboardOverview(state, sanitizeUser(state.users[0]), refAugust);
    expect(augustOverview.config.monthlyContributionAmount).toBe(5000);
    expect(resolveMonthlyContributionTarget(state.fundConfig, '2026-07', refAugust)).toBe(3000);

    // normalizeDatabaseState filters invalid entries safely
    state.fundConfig.monthlyContributionSchedule.push({
      effectiveFromMonth: 'bad-month',
      amount: -100,
    });
    const normalized = normalizeDatabaseState(state);
    expect(normalized.fundConfig.monthlyContributionSchedule).toHaveLength(2);
  });

  it('computes Balance Sheet member card metrics accurately (installment status, overall due/clear counts, net Amanah balance)', () => {
    const refJuly = new Date('2026-07-15T10:00:00.000Z');
    const state = createSixMonthFixture({ omitMonths: ['2026-05'], includeJuly5k: true });
    const applied = applyMonthlyContributionRateChange(state.fundConfig, {
      amount: 5000,
      effectiveFromMonth: '2026-07',
      actorName: 'System Admin',
      earliestAnchorMonth: '2026-01',
      referenceDate: refJuly,
    });
    state.fundConfig.monthlyContributionSchedule = applied.schedule;
    state.fundConfig.monthlyContributionAmount = applied.activeAmount;

    state.loans = [
      {
        id: 'loan-1',
        borrowerId: 'mem-1',
        borrowerName: 'Tariq Mahmud',
        borrowerCode: 'AC001',
        amount: 10000,
        purpose: 'Medical expense',
        installmentMonths: 4,
        monthlyInstallment: 2500,
        encryptedSensitiveNotes: encryptSensitiveObject({
          emergencyContext: 'Medical expense',
          disbursementAccount: '01700000001',
          channel: 'mfs',
          provider: 'bKash',
        }),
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
        status: 'active',
        requestedAt: '2026-04-05T10:00:00.000Z',
        approvedAt: '2026-04-10T10:00:00.000Z',
        disbursedAt: '2026-04-12T10:00:00.000Z',
        totalRepaid: 2500,
        remainingBalance: 7500,
        entryHash: 'loan-hash-1',
        installments: [
          {
            installmentNumber: 1,
            dueDate: '2026-05-15',
            amount: 2500,
            paidAmount: 2500,
            status: 'paid',
            paidAt: '2026-05-14T10:00:00.000Z',
          },
          {
            installmentNumber: 2,
            dueDate: '2026-06-15',
            amount: 2500,
            paidAmount: 0,
            status: 'overdue',
          },
          {
            installmentNumber: 3,
            dueDate: '2026-07-15',
            amount: 2500,
            paidAmount: 0,
            status: 'scheduled',
          },
          {
            installmentNumber: 4,
            dueDate: '2026-08-15',
            amount: 2500,
            paidAmount: 0,
            status: 'scheduled',
          },
        ],
      },
    ];

    const julySheet = buildMonthlySheetData(state, '2026-07', refJuly);
    const row = julySheet.rows[0];
    expect(row).toBeDefined();
    // 5 * 3000 (Jan-Apr, Jun) + 5000 (Jul) = 20000
    expect(row.thisMonthSummary.contributionAmount).toBe(20000);
    expect(row.thisMonthSummary.dueHasanaAmount).toBe(7500);
    expect(row.netAmanahBalance).toBe(12500);
    expect(row.contributionStatus).toBe('paid');
    expect(row.thisMonthInstallmentStatus).toBe('due');
    expect(row.thisMonthInstallmentDue).toBe(2500);
    // Only May (3000) is missed across Jan..Jul (Jan..Apr, Jun paid 3000; Jul paid 5000)
    expect(row.overallContributionDueMonths).toBe(1);
    expect(row.overallContributionDueAmount).toBe(3000);
    // June + July installments unpaid as of July
    expect(row.overallQardDueMonths).toBe(2);

    // If June + July installments are paid and May contribution is also paid -> both Overall fields are Clear (0)
    state.loans[0].installments[1] = {
      ...state.loans[0].installments[1],
      paidAmount: 2500,
      status: 'paid',
      paidAt: '2026-06-15T10:00:00.000Z',
    };
    state.loans[0].installments[2] = {
      ...state.loans[0].installments[2],
      paidAmount: 2500,
      status: 'paid',
      paidAt: '2026-07-14T10:00:00.000Z',
    };
    state.contributions.push({
      id: 'c-2026-05',
      userId: 'mem-1',
      memberCode: 'AC001',
      memberName: 'Tariq Mahmud',
      billingMonth: '2026-05',
      amount: 3000,
      channel: 'mfs',
      providerName: 'bKash',
      maskedReference: '***005',
      encryptedDetails: state.contributions[0].encryptedDetails,
      status: 'approved',
      submittedAt: '2026-05-10T10:00:00.000Z',
      entryHash: 'hash-2026-05',
    });

    const clearedSheet = buildMonthlySheetData(state, '2026-07', refJuly);
    const clearedRow = clearedSheet.rows[0];
    expect(clearedRow.thisMonthSummary.contributionAmount).toBe(23000);
    expect(clearedRow.thisMonthSummary.dueHasanaAmount).toBe(2500);
    expect(clearedRow.netAmanahBalance).toBe(20500);
    expect(clearedRow.thisMonthInstallmentStatus).toBe('paid');
    expect(clearedRow.overallContributionDueMonths).toBe(0);
    expect(clearedRow.overallQardDueMonths).toBe(0);
  });

  it('tracks 6-month contribution rate reviews whether kept unchanged or updated non-retroactively', () => {
    const state = createSixMonthFixture();
    // Before projectStartDate (2027-01-01): upcoming -> first review Jun 2027
    const futureConfig = {
      ...state.fundConfig,
      projectStartDate: '2027-01-01',
    };
    const preStart = computeContributionRateReviewStatus(
      futureConfig,
      new Date('2026-12-15T10:00:00.000Z')
    );
    expect(preStart.status).toBe('upcoming');
    expect(preStart.isDue).toBe(false);
    expect(preStart.nextReviewMonth).toBe('2027-06');

    // Month 5 (May 2026) when start is Jan 2026: upcoming Jun 2026
    const mayStatus = computeContributionRateReviewStatus(
      state.fundConfig,
      new Date('2026-05-15T10:00:00.000Z')
    );
    expect(mayStatus.status).toBe('upcoming');
    expect(mayStatus.isDue).toBe(false);
    expect(mayStatus.activeCycleMonth).toBe('2026-06');
    expect(mayStatus.nextReviewMonth).toBe('2026-06');

    // Month 6 (June 2026): review becomes due
    const juneDue = computeContributionRateReviewStatus(
      state.fundConfig,
      new Date('2026-06-15T10:00:00.000Z')
    );
    expect(juneDue.status).toBe('due');
    expect(juneDue.isDue).toBe(true);
    expect(juneDue.periodStartMonth).toBe('2026-01');
    expect(juneDue.periodEndMonth).toBe('2026-06');

    // Outcome A: 6-month review decides to KEEP current rate unchanged (3000)
    state.fundConfig.contributionRateReviews = [
      {
        id: 'rev-2026-06',
        cycleMonth: '2026-06',
        periodStartMonth: '2026-01',
        periodEndMonth: '2026-06',
        decision: 'kept',
        previousAmount: 3000,
        newAmount: 3000,
        effectiveFromMonth: '2026-06',
        reviewedAt: '2026-06-18T12:00:00.000Z',
        reviewedById: 'admin-1',
        reviewedByName: 'System Admin',
        note: 'June policy review: rate kept unchanged.',
      },
    ];
    state.fundConfig.lastContributionRateReviewMonth = '2026-06';
    state.fundConfig.lastContributionRateReviewOutcome = 'kept';

    const juneAfterKept = computeContributionRateReviewStatus(
      state.fundConfig,
      new Date('2026-06-20T10:00:00.000Z')
    );
    expect(juneAfterKept.status).toBe('reviewed');
    expect(juneAfterKept.isDue).toBe(false);
    expect(juneAfterKept.nextReviewMonth).toBe('2026-12');
    expect(juneAfterKept.currentCycleReview?.decision).toBe('kept');
    expect(resolveMonthlyContributionTarget(state.fundConfig, '2026-07')).toBe(3000);

    // Month 12 (Dec 2026): second 6-month review becomes due
    const decDue = computeContributionRateReviewStatus(
      state.fundConfig,
      new Date('2026-12-15T10:00:00.000Z')
    );
    expect(decDue.status).toBe('due');
    expect(decDue.isDue).toBe(true);
    expect(decDue.activeCycleMonth).toBe('2026-12');
    expect(decDue.periodStartMonth).toBe('2026-07');
    expect(decDue.periodEndMonth).toBe('2026-12');

    // Outcome B: Dec 2026 review updates rate from 3000 to 4000 starting Jan 2027 (non-retroactive)
    const applied = applyMonthlyContributionRateChange(state.fundConfig, {
      amount: 4000,
      effectiveFromMonth: '2027-01',
      actorName: 'System Admin',
      referenceDate: new Date('2026-12-18T10:00:00.000Z'),
    });
    state.fundConfig.monthlyContributionSchedule = applied.schedule;
    state.fundConfig.monthlyContributionAmount = applied.activeAmount;
    state.fundConfig.contributionRateReviews.push({
      id: 'rev-2026-12',
      cycleMonth: '2026-12',
      periodStartMonth: '2026-07',
      periodEndMonth: '2026-12',
      decision: 'changed',
      previousAmount: 3000,
      newAmount: 4000,
      effectiveFromMonth: '2027-01',
      reviewedAt: '2026-12-18T12:00:00.000Z',
      reviewedById: 'admin-1',
      reviewedByName: 'System Admin',
    });
    state.fundConfig.lastContributionRateReviewMonth = '2026-12';
    state.fundConfig.lastContributionRateReviewOutcome = 'changed';

    const decAfterChanged = computeContributionRateReviewStatus(
      state.fundConfig,
      new Date('2026-12-20T10:00:00.000Z')
    );
    expect(decAfterChanged.status).toBe('reviewed');
    expect(decAfterChanged.isDue).toBe(false);
    expect(decAfterChanged.nextReviewMonth).toBe('2027-06');
    expect(resolveMonthlyContributionTarget(state.fundConfig, '2026-12')).toBe(3000);
    expect(resolveMonthlyContributionTarget(state.fundConfig, '2027-01')).toBe(4000);

    // Sanitizing invalid review records preserves only valid ones
    const cleaned = normalizeContributionRateReviews([
      ...state.fundConfig.contributionRateReviews,
      {
        id: 'bad',
        cycleMonth: 'invalid',
        periodStartMonth: '2026-01',
        periodEndMonth: '2026-06',
        decision: 'kept',
        previousAmount: -10,
        newAmount: 0,
        effectiveFromMonth: '2026-06',
        reviewedAt: '2026-06-01T00:00:00.000Z',
        reviewedById: 'x',
        reviewedByName: 'Bad',
      },
    ]);
    expect(cleaned).toHaveLength(2);
  });
});

