import { describe, expect, it } from 'vitest';
import {
  applyOverdueChecksToState,
  buildDashboardOverview,
  buildGoogleSheetsBlueprint,
  buildMemberPublicProfile,
  buildMonthlySheetData,
  evaluateLoanEligibility,
  validateAndNormalizeNominees,
} from '../src/server/cooperativeService.ts';
import { encryptSensitiveObject } from '../src/server/crypto.ts';
import type { DatabaseState } from '../src/server/database.ts';
import { computeSeparatedFundPools } from '../src/server/loanWorkflowService.ts';
import {
  buildMonthlyFundSummaryData,
  getPreviousMonthKey,
  isMonthlyPdfScheduleDue,
} from '../src/server/monthlyReportService.ts';
import type { PublicUser } from '../src/types/cooperative.ts';
import { computeAnnualContributionGoalSummary } from '../src/utils/contributionSchedule.ts';
import {
  computeInstallmentDueDate,
  getDhakaCurrentYearMonth,
  getDhakaTodayYmd,
  getDhakaYearMonthFromIso,
  round2,
} from '../src/utils/format.ts';
import { allocateContributionAmountFifo } from '../src/utils/p2pDues.ts';

function makeCalculationState(): DatabaseState {
  return {
    users: [
      {
        id: 'u-admin',
        name: 'Pure Admin',
        email: 'admin@amanahcoop.org',
        passwordHash: 'h1',
        role: 'admin',
        roles: ['admin'],
        memberCode: 'AC-000',
        status: 'active',
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'u-dual',
        name: 'Dual Role Member',
        email: 'dual@amanahcoop.org',
        passwordHash: 'h2',
        role: 'admin',
        roles: ['admin', 'member'],
        memberCode: 'AC-001',
        status: 'active',
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'u-m2',
        name: 'Bilal Hasan',
        email: 'bilal@amanahcoop.org',
        passwordHash: 'h3',
        role: 'member',
        roles: ['member'],
        memberCode: 'AC-002',
        status: 'active',
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    fundConfig: {
      id: 'default-config',
      fundName: 'Amanah',
      currency: 'BDT',
      projectStartDate: '2026-01-01',
      monthlyContributionAmount: 5000,
      monthlyDueDay: 15,
      maxLoanAmount: 50000,
      maxInstallmentMonths: 10,
      voteThresholdNumerator: 2,
      voteThresholdDenominator: 3,
      maturityDate: '2026-12-31',
      halalInvestmentThesis: 'Halal post-maturity ventures.',
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'Pure Admin',
    },
    contributions: [],
    loans: [],
    halalProjects: [],
    emailNotifications: [],
    auditLogs: [],
    decisionPolls: [],
    meetings: [],
    profileChangeRequests: [],
  };
}

function toPublic(u: DatabaseState['users'][number]): PublicUser {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    roles: u.roles,
    memberCode: u.memberCode,
    status: u.status,
    joinedAt: u.joinedAt,
  };
}

describe('Calculation fixes & financial precision', () => {
  it('round2 normalizes non-finite values, -0, and eliminates floating-point drift', () => {
    expect(round2(0.1 + 0.2)).toBe(0.3);
    expect(Object.is(round2(-0.0001), 0)).toBe(true);
    expect(Object.is(round2(-0), 0)).toBe(true);
    expect(round2(Number.NaN)).toBe(0);
    expect(round2(Number.POSITIVE_INFINITY)).toBe(0);
    expect(round2(1234.567)).toBe(1234.57);
  });

  it('computeInstallmentDueDate honors custom dueDay and clamps days > 28 across February', () => {
    const anchor = new Date('2026-01-10T10:00:00.000Z');
    expect(computeInstallmentDueDate(anchor, 1, 15)).toBe('2026-02-15');
    expect(computeInstallmentDueDate(anchor, 1, 31)).toBe('2026-02-28');
    expect(computeInstallmentDueDate(anchor, 1, 0)).toBe('2026-02-01');
  });

  it('evaluateLoanEligibility caps effectiveMaxInstallmentMonths to 1 in the maturity calendar month', () => {
    const state = makeCalculationState();
    state.contributions.push({
      id: 'c-1',
      userId: 'u-m2',
      memberName: 'Bilal Hasan',
      memberCode: 'AC-002',
      billingMonth: '2026-11',
      amount: 40000,
      channel: 'bank',
      providerName: 'Islami Bank',
      maskedReference: '••1111',
      encryptedDetails: encryptSensitiveObject({ referenceId: 'R1', senderAccount: '001' }),
      status: 'approved',
      submittedAt: '2026-11-05T00:00:00.000Z',
      entryHash: 'h-c1',
    });

    // Reference date is in 2026-12 before maturityDate 2026-12-31
    const res = evaluateLoanEligibility(
      state,
      'u-m2',
      new Date('2026-12-10T00:00:00.000Z'),
      'member'
    );
    expect(res.beforeMaturityDate).toBe(true);
    expect(res.effectiveMaxInstallmentMonths).toBe(1);
  });

  it('buildGoogleSheetsBlueprint does not deduct approved_pending_disbursement loans from Central Fund Balance', () => {
    const state = makeCalculationState();
    state.contributions.push({
      id: 'c-1',
      userId: 'u-m2',
      memberName: 'Bilal Hasan',
      memberCode: 'AC-002',
      billingMonth: '2026-05',
      amount: 30000.12,
      channel: 'bank',
      providerName: 'Islami Bank',
      maskedReference: '••1111',
      encryptedDetails: encryptSensitiveObject({ referenceId: 'R1', senderAccount: '001' }),
      status: 'approved',
      submittedAt: '2026-05-05T00:00:00.000Z',
      entryHash: 'h-c1',
    });
    state.loans.push(
      {
        id: 'loan-pending-disb',
        borrowerId: 'u-m2',
        borrowerName: 'Bilal Hasan',
        borrowerCode: 'AC-002',
        amount: 20000,
        installmentMonths: 4,
        monthlyInstallment: 5000,
        purpose: 'Medical',
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'bank',
          provider: 'Islami Bank',
          disbursementAccount: '001',
        }),
        status: 'approved_pending_disbursement',
        requestedAt: '2026-05-10T00:00:00.000Z',
        approvedAt: '2026-05-12T00:00:00.000Z',
        votes: [],
        requiredApprovals: 2,
        totalEligibleVoters: 3,
        installments: [],
        totalRepaid: 0,
        remainingBalance: 20000,
        eligibilitySnapshot: {
          noActiveLoan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        entryHash: 'h-l1',
      },
      {
        id: 'loan-active',
        borrowerId: 'u-dual',
        borrowerName: 'Dual Role Member',
        borrowerCode: 'AC-001',
        amount: 10000,
        installmentMonths: 2,
        monthlyInstallment: 5000,
        purpose: 'Equipment',
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'bank',
          provider: 'Islami Bank',
          disbursementAccount: '002',
        }),
        status: 'active',
        requestedAt: '2026-05-06T00:00:00.000Z',
        approvedAt: '2026-05-07T00:00:00.000Z',
        disbursedAt: '2026-05-08T00:00:00.000Z',
        votes: [],
        requiredApprovals: 2,
        totalEligibleVoters: 3,
        installments: [
          {
            installmentNumber: 1,
            dueDate: '2026-06-15',
            amount: 5000,
            status: 'paid',
            paidAmount: 5000,
            paidAt: '2026-06-14T00:00:00.000Z',
          },
          {
            installmentNumber: 2,
            dueDate: '2026-07-15',
            amount: 5000,
            status: 'scheduled',
            paidAmount: 0,
          },
        ],
        totalRepaid: 5000,
        remainingBalance: 5000,
        eligibilitySnapshot: {
          noActiveLoan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        entryHash: 'h-l2',
      }
    );

    const tabs = buildGoogleSheetsBlueprint(state, '2026-05');
    const summary = tabs.find((t) => t.sheetName === 'Fund_Summary');
    expect(summary).toBeDefined();
    const rows = summary!.rows;
    const findMetric = (label: string) => rows.find((r) => r[0] === label)?.[1];

    expect(findMetric('Approved Contributions (+)')).toBe(30000.12);
    expect(findMetric('Approved Loans Deducted (-)')).toBe(10000);
    expect(findMetric('Verified Repayments (+)')).toBe(5000);
    expect(findMetric('Central Fund Balance (=)')).toBe(25000.12);
  });

  it('buildDashboardOverview aligns installment collected vs need, dual-role personal dues, and monthlySeries fallback', () => {
    const state = makeCalculationState();
    const now = new Date();
    const currentYm = now.toISOString().slice(0, 7);
    const prevDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const prevYm = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`;
    state.fundConfig.projectStartDate = `${prevYm}-01`;
    state.fundConfig.maturityDate = `${now.getUTCFullYear() + 2}-12-31`;

    state.contributions.push(
      {
        id: 'c-1',
        userId: 'u-m2',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        billingMonth: prevYm,
        amount: 20000.1,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••11',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'R1', senderAccount: '1' }),
        status: 'approved',
        submittedAt: `${prevYm}-05T00:00:00.000Z`,
        entryHash: 'h1',
      },
      {
        id: 'c-2',
        userId: 'u-m2',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        billingMonth: currentYm,
        amount: 5000.2,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••12',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'R2', senderAccount: '1' }),
        status: 'approved',
        submittedAt: `${currentYm}-05T00:00:00.000Z`,
        entryHash: 'h2',
      }
    );

    // Active loan missing disbursedAt (uses approvedAt fallback in monthlySeries)
    // and has a prior-month overdue installment paid in currentYm
    state.loans.push({
      id: 'loan-1',
      borrowerId: 'u-m2',
      borrowerName: 'Bilal Hasan',
      borrowerCode: 'AC-002',
      amount: 10000,
      installmentMonths: 2,
      monthlyInstallment: 5000,
      purpose: 'Tuition',
      encryptedSensitiveNotes: encryptSensitiveObject({
        channel: 'bank',
        provider: 'Islami Bank',
        disbursementAccount: '1',
      }),
      status: 'active',
      requestedAt: `${prevYm}-06T00:00:00.000Z`,
      approvedAt: `${prevYm}-07T00:00:00.000Z`,
      votes: [],
      requiredApprovals: 2,
      totalEligibleVoters: 3,
      installments: [
        {
          installmentNumber: 1,
          dueDate: `${prevYm}-15`,
          amount: 5000,
          status: 'paid',
          paidAmount: 5000,
          paidAt: `${currentYm}-02T10:00:00.000Z`,
        },
        {
          installmentNumber: 2,
          dueDate: `${currentYm}-15`,
          amount: 5000,
          status: 'scheduled',
          paidAmount: 0,
        },
      ],
      totalRepaid: 5000,
      remainingBalance: 5000,
      eligibilitySnapshot: {
        noActiveLoan: true,
        noOverdueInstallments: true,
        overdueCount: 0,
        beforeMaturityDate: true,
        eligible: true,
        reasons: [],
      },
      entryHash: 'hl1',
    });

    const dualUser = toPublic(state.users[1]);
    const overview = buildDashboardOverview(state, dualUser);

    expect(overview.treasury.totalContributionsPool).toBe(25000.3);
    expect(overview.treasury.thisMonthHasanInstallmentCollected).toBe(5000);
    expect(overview.treasury.thisMonthHasanInstallmentNeed).toBe(10000);
    expect(overview.treasury.thisMonthHasanInstallmentCollected).toBeLessThanOrEqual(
      overview.treasury.thisMonthHasanInstallmentNeed
    );

    // Dual-role user (`role: 'admin', roles: ['admin', 'member']`) should still have personal contribution dues computed
    expect(overview.treasury.contributingMembersCount).toBe(2);
    expect(overview.personal.dueContributionMonths).toBeGreaterThanOrEqual(1);
    expect(overview.personal.dueContributionAmount).toBe(
      overview.personal.dueContributionMonths * 5000
    );

    // monthlySeries disbursed total should reconcile with treasury.totalLoansDisbursed even without disbursedAt
    const seriesDisbursed = round2(
      overview.monthlySeries.reduce((sum, pt) => sum + pt.disbursed, 0)
    );
    expect(seriesDisbursed).toBe(overview.treasury.totalLoansDisbursed);
  });

  it('buildMonthlyFundSummaryData includes dual-role members and requires full target for clearedMembersCount', () => {
    const state = makeCalculationState();
    state.contributions.push(
      // Dual-role member makes two partial deposits in 2026-04 totaling 5000 (cleared)
      {
        id: 'c-dual-1',
        userId: 'u-dual',
        memberName: 'Dual Role Member',
        memberCode: 'AC-001',
        billingMonth: '2026-04',
        amount: 2000,
        channel: 'mfs',
        providerName: 'bKash',
        maskedReference: '••21',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'D1', senderAccount: '2' }),
        status: 'approved',
        submittedAt: '2026-04-03T00:00:00.000Z',
        entryHash: 'hc1',
      },
      {
        id: 'c-dual-2',
        userId: 'u-dual',
        memberName: 'Dual Role Member',
        memberCode: 'AC-001',
        billingMonth: '2026-04',
        amount: 3000,
        channel: 'mfs',
        providerName: 'bKash',
        maskedReference: '••22',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'D2', senderAccount: '2' }),
        status: 'approved',
        submittedAt: '2026-04-06T00:00:00.000Z',
        entryHash: 'hc2',
      },
      // Member 2 only deposits 1500 (< 5000 target, NOT cleared)
      {
        id: 'c-m2-partial',
        userId: 'u-m2',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        billingMonth: '2026-04',
        amount: 1500,
        channel: 'mfs',
        providerName: 'Nagad',
        maskedReference: '••23',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'D3', senderAccount: '3' }),
        status: 'approved',
        submittedAt: '2026-04-08T00:00:00.000Z',
        entryHash: 'hc3',
      }
    );

    const summary = buildMonthlyFundSummaryData(state, '2026-04');
    expect(summary.contributingMembersCount).toBe(2);
    expect(summary.monthContributionsTarget).toBe(10000);
    expect(summary.monthContributionsCollected).toBe(6500);
    expect(summary.clearedMembersCount).toBe(1);
  });

  it('buildMemberPublicProfile only counts active and repaid loans in takenLoans', () => {
    const state = makeCalculationState();
    state.loans.push(
      {
        id: 'loan-pending',
        borrowerId: 'u-m2',
        borrowerName: 'Bilal Hasan',
        borrowerCode: 'AC-002',
        amount: 15000,
        installmentMonths: 3,
        monthlyInstallment: 5000,
        purpose: 'Pending',
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'bank',
          provider: 'Islami Bank',
          disbursementAccount: '1',
        }),
        status: 'approved_pending_disbursement',
        requestedAt: '2026-04-01T00:00:00.000Z',
        votes: [],
        requiredApprovals: 2,
        totalEligibleVoters: 3,
        installments: [],
        totalRepaid: 0,
        remainingBalance: 15000,
        eligibilitySnapshot: {
          noActiveLoan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        entryHash: 'hp1',
      },
      {
        id: 'loan-repaid',
        borrowerId: 'u-m2',
        borrowerName: 'Bilal Hasan',
        borrowerCode: 'AC-002',
        amount: 12000,
        installmentMonths: 3,
        monthlyInstallment: 4000,
        purpose: 'Repaid',
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'bank',
          provider: 'Islami Bank',
          disbursementAccount: '1',
        }),
        status: 'repaid',
        requestedAt: '2026-02-01T00:00:00.000Z',
        disbursedAt: '2026-02-05T00:00:00.000Z',
        votes: [],
        requiredApprovals: 2,
        totalEligibleVoters: 3,
        installments: [],
        totalRepaid: 12000,
        remainingBalance: 0,
        eligibilitySnapshot: {
          noActiveLoan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        entryHash: 'hr1',
      }
    );

    const profile = buildMemberPublicProfile(state, 'u-m2', toPublic(state.users[0]));
    expect(profile).not.toBeNull();
    expect(profile!.fundSummary.totalLoansTakenCount).toBe(1);
    expect(profile!.fundSummary.loansRepaidCount).toBe(1);
    expect(profile!.fundSummary.totalRepaid).toBe(12000);
  });

  it('enforces single nominee when maxCount is 1', () => {
    const res = validateAndNormalizeNominees(
      [
        {
          name: 'Nusrat Jahan',
          dateOfBirth: '1994-03-10',
          gender: 'female',
          occupation: 'Doctor',
          relation: 'Spouse',
          sharePercentage: 50,
          nidOrBirthReg: '19941122334455',
          address: 'Uttara, Dhaka',
        },
        {
          name: 'Tariq Hasan',
          dateOfBirth: '2018-09-01',
          gender: 'male',
          occupation: 'Student',
          relation: 'Son',
          sharePercentage: 50,
          nidOrBirthReg: 'BR-201899887766',
          address: 'Uttara, Dhaka',
          photoUrl: 'https://i.ibb.co/example/tariq.jpg',
        },
      ],
      { maxCount: 1 }
    );
    expect(res.ok).toBe(false);
    if (res.ok === false) {
      expect(res.error).toContain('Only 1 nominee');
    }
  });

  it('prevents overpayments from masking unpaid monthly dues and keeps deadline unadvanced on partial deposits', () => {
    const state = makeCalculationState();
    state.fundConfig.projectStartDate = '2026-03-01';
    state.fundConfig.maturityDate = '2027-12-31';

    // Reference date in 2026-04 (Asia/Dhaka)
    const refDate = new Date('2026-04-05T10:00:00.000Z');

    state.contributions.push(
      // Dual-role member overpays in 2026-03 (15,000 vs 5,000 target), pays nothing in 2026-04
      {
        id: 'c-over-1',
        userId: 'u-dual',
        memberName: 'Dual Role Member',
        memberCode: 'AC-001',
        billingMonth: '2026-03',
        amount: 15000,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••01',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'O1', senderAccount: '1' }),
        status: 'approved',
        submittedAt: '2026-03-04T00:00:00.000Z',
        entryHash: 'ho1',
      },
      // Member 2 clears 2026-03 (5,000) and submits only a partial payment (2,000) for 2026-04
      {
        id: 'c-part-1',
        userId: 'u-m2',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        billingMonth: '2026-03',
        amount: 5000,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••02',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'O2', senderAccount: '2' }),
        status: 'approved',
        submittedAt: '2026-03-04T00:00:00.000Z',
        entryHash: 'ho2',
      },
      {
        id: 'c-part-2',
        userId: 'u-m2',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        billingMonth: '2026-04',
        amount: 2000,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••03',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'O3', senderAccount: '2' }),
        status: 'approved',
        submittedAt: '2026-04-02T00:00:00.000Z',
        entryHash: 'ho3',
      }
    );

    const overviewM2 = buildDashboardOverview(state, toPublic(state.users[2]), refDate);
    // Unpaid dues: Dual owes 5,000 in 2026-04 + Bilal owes 3,000 in 2026-04 = 8,000
    expect(overviewM2.treasury.thisMonthDueRemaining).toBe(8000);
    // Partial deposit must NOT advance deadline to May
    expect(overviewM2.personal.nextContributionDeadline).toBe('2026-04-15');

    // Once Bilal finishes 2026-04 (+3,000 pending), deadline advances to May
    state.contributions.push({
      id: 'c-part-3',
      userId: 'u-m2',
      memberName: 'Bilal Hasan',
      memberCode: 'AC-002',
      billingMonth: '2026-04',
      amount: 3000,
      channel: 'bank',
      providerName: 'Islami Bank',
      maskedReference: '••04',
      encryptedDetails: encryptSensitiveObject({ referenceId: 'O4', senderAccount: '2' }),
      status: 'pending',
      submittedAt: '2026-04-03T00:00:00.000Z',
      entryHash: 'ho4',
    });

    const overviewM2After = buildDashboardOverview(state, toPublic(state.users[2]), refDate);
    expect(overviewM2After.personal.nextContributionDeadline).toBe('2026-05-15');
  });

  it('uses each billing month own due day (Nov -> Nov 10, Dec -> Dec 10) instead of shifting Nov to Dec 10', () => {
    const state = makeCalculationState();
    state.fundConfig.projectStartDate = '2026-11-01';
    state.fundConfig.maturityDate = '2027-12-31';
    state.fundConfig.monthlyDueDay = 10;

    const refDate = new Date('2026-12-22T06:00:00.000Z');
    const member = toPublic(state.users[2]);

    // Case 1: Both Nov & Dec unpaid -> earliest unpaid is Nov (deadline Nov 10, not Dec 10)
    const bothUnpaid = buildDashboardOverview(state, member, refDate);
    expect(bothUnpaid.personal.nextContributionDeadline).toBe('2026-11-10');

    // Case 2: Nov unpaid, Dec paid -> earliest unpaid is still Nov (Nov 10, not Dec 10 or Jan 10)
    state.contributions.push({
      id: 'c-dec-only',
      userId: member.id,
      memberName: member.name,
      memberCode: member.memberCode,
      billingMonth: '2026-12',
      amount: 5000,
      channel: 'bank',
      providerName: 'Islami Bank',
      maskedReference: '••12',
      encryptedDetails: encryptSensitiveObject({ referenceId: 'DEC12', senderAccount: '2' }),
      status: 'approved',
      submittedAt: '2026-12-05T00:00:00.000Z',
      entryHash: 'hd12',
    });
    const novUnpaidDecPaid = buildDashboardOverview(state, member, refDate);
    expect(novUnpaidDecPaid.personal.nextContributionDeadline).toBe('2026-11-10');

    // Case 3: Nov paid, Dec unpaid -> Dec deadline is Dec 10
    state.contributions = [
      {
        id: 'c-nov-only',
        userId: member.id,
        memberName: member.name,
        memberCode: member.memberCode,
        billingMonth: '2026-11',
        amount: 5000,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••11',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'NOV11', senderAccount: '2' }),
        status: 'approved',
        submittedAt: '2026-11-05T00:00:00.000Z',
        entryHash: 'hn11',
      },
    ];
    const novPaidDecUnpaid = buildDashboardOverview(state, member, refDate);
    expect(novPaidDecUnpaid.personal.nextContributionDeadline).toBe('2026-12-10');

    // Case 4: Both Nov & Dec paid -> next deadline is Jan 10
    state.contributions.push({
      id: 'c-dec-too',
      userId: member.id,
      memberName: member.name,
      memberCode: member.memberCode,
      billingMonth: '2026-12',
      amount: 5000,
      channel: 'bank',
      providerName: 'Islami Bank',
      maskedReference: '••13',
      encryptedDetails: encryptSensitiveObject({ referenceId: 'DEC13', senderAccount: '2' }),
      status: 'approved',
      submittedAt: '2026-12-06T00:00:00.000Z',
      entryHash: 'hd13',
    });
    const bothPaid = buildDashboardOverview(state, member, refDate);
    expect(bothPaid.personal.nextContributionDeadline).toBe('2027-01-10');
  });

  it('buildMonthlySheetData aggregates multiple loans, zeroes pre-start targets, and preserves float precision', () => {
    const state = makeCalculationState();
    state.fundConfig.projectStartDate = '2026-03-01';
    state.fundConfig.maturityDate = '2027-12-31';

    state.contributions.push(
      {
        id: 'c-pre',
        userId: 'u-m2',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        billingMonth: '2026-02',
        amount: 5000,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••10',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'P0', senderAccount: '1' }),
        status: 'approved',
        submittedAt: '2026-02-05T00:00:00.000Z',
        entryHash: 'hp0',
      },
      {
        id: 'c-frac-1',
        userId: 'u-m2',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        billingMonth: '2026-04',
        amount: 2500.1,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••11',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'P1', senderAccount: '1' }),
        status: 'approved',
        submittedAt: '2026-04-05T00:00:00.000Z',
        entryHash: 'hp1',
      },
      {
        id: 'c-frac-2',
        userId: 'u-m2',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        billingMonth: '2026-04',
        amount: 2499.9,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••12',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'P2', senderAccount: '1' }),
        status: 'approved',
        submittedAt: '2026-04-06T00:00:00.000Z',
        entryHash: 'hp2',
      }
    );

    state.loans.push(
      {
        id: 'loan-a',
        borrowerId: 'u-m2',
        borrowerName: 'Bilal Hasan',
        borrowerCode: 'AC-002',
        amount: 6000,
        installmentMonths: 1,
        monthlyInstallment: 6000,
        purpose: 'Completed in April',
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'bank',
          provider: 'Islami Bank',
          disbursementAccount: '1',
        }),
        status: 'repaid',
        requestedAt: '2026-03-02T00:00:00.000Z',
        disbursedAt: '2026-03-03T00:00:00.000Z',
        completedAt: '2026-04-04T00:00:00.000Z',
        votes: [],
        requiredApprovals: 2,
        totalEligibleVoters: 3,
        installments: [
          {
            installmentNumber: 1,
            dueDate: '2026-03-15',
            amount: 6000,
            status: 'paid',
            paidAmount: 6000,
            paidAt: '2026-04-04T00:00:00.000Z',
          },
        ],
        totalRepaid: 6000,
        remainingBalance: 0,
        eligibilitySnapshot: {
          noActiveLoan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        entryHash: 'hla',
      },
      {
        id: 'loan-b',
        borrowerId: 'u-m2',
        borrowerName: 'Bilal Hasan',
        borrowerCode: 'AC-002',
        amount: 10000,
        installmentMonths: 2,
        monthlyInstallment: 5000,
        purpose: 'Active in April',
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'bank',
          provider: 'Islami Bank',
          disbursementAccount: '1',
        }),
        status: 'active',
        requestedAt: '2026-04-05T00:00:00.000Z',
        disbursedAt: '2026-04-06T00:00:00.000Z',
        votes: [],
        requiredApprovals: 2,
        totalEligibleVoters: 3,
        installments: [
          {
            installmentNumber: 1,
            dueDate: '2026-05-15',
            amount: 5000,
            status: 'scheduled',
            paidAmount: 0,
          },
          {
            installmentNumber: 2,
            dueDate: '2026-06-15',
            amount: 5000,
            status: 'scheduled',
            paidAmount: 0,
          },
        ],
        totalRepaid: 0,
        remainingBalance: 10000,
        eligibilitySnapshot: {
          noActiveLoan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        entryHash: 'hlb',
      }
    );

    const preSheet = buildMonthlySheetData(state, '2026-02');
    expect(preSheet.rows[1].contributionTarget).toBe(0);

    const aprilSheet = buildMonthlySheetData(state, '2026-04');
    const bilalRow = aprilSheet.rows.find((r) => r.userId === 'u-m2')!;
    expect(bilalRow.contributionAmount).toBe(5000);
    expect(bilalRow.contributionStatus).toBe('paid');
    expect(bilalRow.hasQardHasan).toBe(true);
    // Sum of both completed-in-month (6,000) and active (10,000) loans
    expect(bilalRow.qardHasanAmount).toBe(16000);
  });

  it('uses Asia/Dhaka date boundaries across overdue checks, dashboard overview, and monthly sheet defaults', () => {
    // 2026-04-30T20:00:00.000Z is 2026-05-01 02:00:00 +06:00 in Asia/Dhaka
    const dhakaMidnightBoundary = new Date('2026-04-30T20:00:00.000Z');
    expect(getDhakaCurrentYearMonth(dhakaMidnightBoundary).monthKey).toBe('2026-05');
    expect(getDhakaTodayYmd(dhakaMidnightBoundary)).toBe('2026-05-01');

    const state = makeCalculationState();
    state.fundConfig.projectStartDate = '2026-01-01';
    state.loans.push({
      id: 'loan-tz',
      borrowerId: 'u-m2',
      borrowerName: 'Bilal Hasan',
      borrowerCode: 'AC-002',
      amount: 5000,
      installmentMonths: 1,
      monthlyInstallment: 5000,
      purpose: 'TZ check',
      encryptedSensitiveNotes: encryptSensitiveObject({
        channel: 'bank',
        provider: 'Islami Bank',
        disbursementAccount: '1',
      }),
      status: 'active',
      requestedAt: '2026-04-01T00:00:00.000Z',
      disbursedAt: '2026-04-02T00:00:00.000Z',
      votes: [],
      requiredApprovals: 2,
      totalEligibleVoters: 3,
      installments: [
        {
          installmentNumber: 1,
          dueDate: '2026-04-30',
          amount: 5000,
          status: 'scheduled',
          paidAmount: 0,
        },
      ],
      totalRepaid: 0,
      remainingBalance: 5000,
      eligibilitySnapshot: {
        noActiveLoan: true,
        noOverdueInstallments: true,
        overdueCount: 0,
        beforeMaturityDate: true,
        eligible: true,
        reasons: [],
      },
      entryHash: 'htz',
    });

    const overdueRes = applyOverdueChecksToState(state, dhakaMidnightBoundary);
    expect(overdueRes.changed).toBe(true);
    expect(state.loans[0].installments[0].status).toBe('overdue');

    const overview = buildDashboardOverview(state, toPublic(state.users[2]), dhakaMidnightBoundary);
    expect(overview.treasury.thisMonthKey).toBe('2026-05');

    const sheetDefault = buildMonthlySheetData(state, undefined, dhakaMidnightBoundary);
    expect(sheetDefault.month).toBe('2026-05');
  });

  it('buildMonthlyFundSummaryData handles fractional totals and pre-project-start zero targets', () => {
    const state = makeCalculationState();
    state.fundConfig.projectStartDate = '2026-03-01';
    state.contributions.push(
      {
        id: 'c-frac-a',
        userId: 'u-dual',
        memberName: 'Dual Role Member',
        memberCode: 'AC-001',
        billingMonth: '2026-04',
        amount: 2500.1,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••98',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'A98', senderAccount: '1' }),
        status: 'approved',
        submittedAt: '2026-04-02T00:00:00.000Z',
        entryHash: 'ha98',
      },
      {
        id: 'c-frac-b',
        userId: 'u-m2',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        billingMonth: '2026-04',
        amount: 1499.9,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••99',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'A99', senderAccount: '2' }),
        status: 'approved',
        submittedAt: '2026-04-02T00:00:00.000Z',
        entryHash: 'ha99',
      }
    );

    const aprilSummary = buildMonthlyFundSummaryData(state, '2026-04');
    expect(aprilSummary.contributingMembersCount).toBe(2);
    expect(aprilSummary.monthContributionsTarget).toBe(10000);
    expect(aprilSummary.monthContributionsCollected).toBe(4000);
    expect(aprilSummary.monthDueRemaining).toBe(6000);
    expect(aprilSummary.clearedMembersCount).toBe(0);

    const febSummary = buildMonthlyFundSummaryData(state, '2026-02');
    expect(febSummary.monthContributionsTarget).toBe(0);
    expect(febSummary.monthDueRemaining).toBe(0);
  });

  it('computeAnnualContributionGoalSummary excludes pre-project-start months and anchors all members to projectStartDate', () => {
    const state = makeCalculationState();
    state.fundConfig.monthlyContributionAmount = 3000;
    state.fundConfig.monthlyContributionSchedule = [
      { effectiveFromMonth: '2026-01', amount: 5000 },
      { effectiveFromMonth: '2026-12', amount: 3000 },
    ];

    // Case 1: Project starts in Jan 2027, viewing Dec 2026 -> 0 goal, 0 current month target, 0% complete
    state.fundConfig.projectStartDate = '2027-01-01';
    const preStartSummary = computeAnnualContributionGoalSummary({
      user: { id: 'u-m2', joinedAt: '2026-12-15T00:00:00.000Z' },
      contributions: [],
      config: state.fundConfig,
      selectedYear: 2026,
      currentYear: 2026,
      currentMonthIndex: 11,
      nowBillingMonth: '2026-12',
    });
    expect(preStartSummary.defaultYearlyGoal).toBe(0);
    expect(preStartSummary.yearlyGoal).toBe(0);
    expect(preStartSummary.activeMonthsCount).toBe(0);
    expect(preStartSummary.currentMonthTarget).toBe(0);
    expect(preStartSummary.isCurrentMonthBeforeStart).toBe(true);
    expect(preStartSummary.approvedPct).toBe(0);
    expect(preStartSummary.monthsMetCount).toBe(0);
    expect(preStartSummary.elapsedMonths).toBe(0);
    expect(preStartSummary.monthlyBuckets.every((b) => b.targetAmount === 0 && !b.isActiveMonth)).toBe(true);

    // Case 2: Project starts Jan 2026, member joins Dec 2026 -> full project year (11 * 5000 + 3000 = 58000) still applies
    state.fundConfig.projectStartDate = '2026-01-01';
    const lateJoinSummary = computeAnnualContributionGoalSummary({
      user: { id: 'u-m2', joinedAt: '2026-12-15T00:00:00.000Z' },
      contributions: [],
      config: state.fundConfig,
      selectedYear: 2026,
      currentYear: 2026,
      currentMonthIndex: 11,
      nowBillingMonth: '2026-12',
    });
    expect(lateJoinSummary.defaultYearlyGoal).toBe(58000);
    expect(lateJoinSummary.yearlyGoal).toBe(58000);
    expect(lateJoinSummary.activeMonthsCount).toBe(12);
    expect(lateJoinSummary.monthlyPaceTarget).toBeCloseTo(58000 / 12, 2);
    expect(lateJoinSummary.currentMonthTarget).toBe(3000);
    expect(lateJoinSummary.isCurrentMonthBeforeStart).toBe(false);
    expect(lateJoinSummary.elapsedMonths).toBe(12);
    expect(lateJoinSummary.expectedToDate).toBe(58000);
    expect(lateJoinSummary.monthlyBuckets.slice(0, 11).every((b) => b.targetAmount === 5000)).toBe(true);
    expect(lateJoinSummary.monthlyBuckets[11].targetAmount).toBe(3000);

    // Case 3: Full-year member since Jan 2026 with tiered schedule (11 * 5000 + 3000 = 58000)
    const fullYearSummary = computeAnnualContributionGoalSummary({
      user: { id: 'u-m2', joinedAt: '2026-01-01T00:00:00.000Z' },
      contributions: [],
      config: state.fundConfig,
      selectedYear: 2026,
      currentYear: 2026,
      currentMonthIndex: 11,
      nowBillingMonth: '2026-12',
    });
    expect(fullYearSummary.defaultYearlyGoal).toBe(58000);
    expect(fullYearSummary.activeMonthsCount).toBe(12);
    expect(fullYearSummary.currentMonthTarget).toBe(3000);
    expect(fullYearSummary.elapsedMonths).toBe(12);
    expect(fullYearSummary.expectedToDate).toBe(58000);
  });

  it('converts UTC boundary timestamps to Asia/Dhaka YYYY-MM keys consistently', () => {
    expect(getDhakaYearMonthFromIso('2026-04-30T20:00:00.000Z')).toBe('2026-05');
    expect(getDhakaYearMonthFromIso('2026-04-30T17:59:59.000Z')).toBe('2026-04');
    expect(getDhakaYearMonthFromIso('2026-04-15')).toBe('2026-04');
    expect(getDhakaYearMonthFromIso('2026-04')).toBe('2026-04');
    expect(isMonthlyPdfScheduleDue(new Date('2026-04-14T20:00:00.000Z'))).toBe(true);
    expect(isMonthlyPdfScheduleDue(new Date('2026-04-14T17:00:00.000Z'))).toBe(false);
    expect(getPreviousMonthKey(new Date('2026-04-30T20:00:00.000Z'))).toBe('2026-04');
  });

  it('tracks P2P pre-funded central balance, partial overdue amount, and full-target leaderboard streaks', () => {
    const state = makeCalculationState();
    const { monthKey: currentYm } = getDhakaCurrentYearMonth();
    const prevDate = new Date(Date.UTC(Number(currentYm.slice(0, 4)), Number(currentYm.slice(5, 7)) - 2, 1));
    const prevYm = prevDate.toISOString().slice(0, 7);
    const nextDate = new Date(Date.UTC(Number(currentYm.slice(0, 4)), Number(currentYm.slice(5, 7)), 1));
    const nextYm = nextDate.toISOString().slice(0, 7);
    state.fundConfig.projectStartDate = `${prevYm}-01`;

    // Pure admin somehow has a deposit — must not count in clearedMembersCount
    state.contributions.push(
      {
        id: 'c-admin-test',
        userId: 'u-admin',
        memberName: 'Pure Admin',
        memberCode: 'AC-000',
        billingMonth: currentYm,
        amount: 5000,
        channel: 'bank',
        providerName: 'Bank',
        maskedReference: '••00',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'A0', senderAccount: '1' }),
        status: 'approved',
        submittedAt: `${currentYm}-02T00:00:00.000Z`,
        entryHash: 'ha0',
      },
      // Dual-role member pays partial amount (< 5000) in currentYm -> must NOT earn paidMonths streak
      {
        id: 'c-dual-part',
        userId: 'u-dual',
        memberName: 'Dual Role Member',
        memberCode: 'AC-001',
        billingMonth: currentYm,
        amount: 2000,
        channel: 'mfs',
        providerName: 'bKash',
        maskedReference: '••11',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'D1', senderAccount: '1' }),
        status: 'approved',
        settlementChannel: 'p2p',
        submittedAt: `${currentYm}-03T00:00:00.000Z`,
        entryHash: 'hd1',
      }
    );

    // Undisbursed loan with 2000 pre-funded P2P already recorded in approved contributions
    state.loans.push({
      id: 'loan-prefund',
      borrowerId: 'u-m2',
      borrowerName: 'Bilal Hasan',
      borrowerCode: 'AC-002',
      amount: 10000,
      installmentMonths: 2,
      monthlyInstallment: 5000,
      purpose: 'Medical',
      encryptedSensitiveNotes: encryptSensitiveObject({
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '1',
      }),
      status: 'approved_pending_disbursement',
      p2pFundedAmount: 2000,
      requestedAt: `${currentYm}-01T00:00:00.000Z`,
      votes: [],
      requiredApprovals: 1,
      totalEligibleVoters: 2,
      installments: [],
      totalRepaid: 0,
      remainingBalance: 0,
      eligibilitySnapshot: {
        noActiveLoan: true,
        noOverdueInstallments: true,
        overdueCount: 0,
        beforeMaturityDate: true,
        eligible: true,
        reasons: [],
      },
      entryHash: 'hlp',
    });

    // Active loan with:
    // - inst #1 overdue partially paid (1500 of 5000 paid) -> missedInstallmentsAmount should be 3500
    // - inst #2 due nextYm paid early in prevYm -> must NOT appear in currentYm or nextYm double-counted
    state.loans.push({
      id: 'loan-active-math',
      borrowerId: 'u-dual',
      borrowerName: 'Dual Role Member',
      borrowerCode: 'AC-001',
      amount: 10000,
      installmentMonths: 2,
      monthlyInstallment: 5000,
      purpose: 'Education',
      encryptedSensitiveNotes: encryptSensitiveObject({
        channel: 'bank',
        provider: 'Bank',
        disbursementAccount: '1',
      }),
      status: 'active',
      requestedAt: `${prevYm}-01T00:00:00.000Z`,
      disbursedAt: `${prevYm}-02T00:00:00.000Z`,
      votes: [],
      requiredApprovals: 1,
      totalEligibleVoters: 2,
      installments: [
        {
          installmentNumber: 1,
          dueDate: `${prevYm}-15`,
          amount: 5000,
          status: 'overdue',
          paidAmount: 1500,
          paidAt: `${prevYm}-20T00:00:00.000Z`,
        },
        {
          installmentNumber: 2,
          dueDate: `${nextYm}-15`,
          amount: 5000,
          status: 'paid',
          paidAmount: 5000,
          paidAt: `${prevYm}-25T00:00:00.000Z`,
        },
      ],
      totalRepaid: 6500,
      remainingBalance: 3500,
      eligibilitySnapshot: {
        noActiveLoan: true,
        noOverdueInstallments: true,
        overdueCount: 0,
        beforeMaturityDate: true,
        eligible: true,
        reasons: [],
      },
      entryHash: 'hla',
    });

    const dualUser = toPublic(state.users[1]);
    const overview = buildDashboardOverview(state, dualUser);
    // totalContributionsPool = 7000, disbursed = 10000, repaid = 6500, preFundedNotDisbursedP2p = 2000 => 1500
    expect(overview.treasury.currentBalance).toBe(1500);
    expect(overview.personal.missedInstallmentsAmount).toBe(3500);
    expect(overview.treasury.thisMonthHasanInstallmentNeed).toBe(3500);
    expect(overview.treasury.thisMonthHasanInstallmentCollected).toBe(0);

    const dualBoard = overview.leaderboard.find((e) => e.userId === 'u-dual');
    expect(dualBoard?.approvedMonthsCount).toBe(0);

    const pdf = buildMonthlyFundSummaryData(state, currentYm);
    expect(pdf.clearedMembersCount).toBe(0);
  });

  it('reconciles partialSubmissions across pools, deficits, and monthly balance sheets', () => {
    const state = makeCalculationState();
    state.fundConfig.projectStartDate = '2026-01-01';
    state.users[2].joinedAt = '2026-03-01T00:00:00.000Z';

    state.contributions.push({
      id: 'c-1',
      userId: 'u-dual',
      memberName: 'Dual Role Member',
      memberCode: 'AC-001',
      billingMonth: '2026-01',
      amount: 5000,
      channel: 'bank',
      providerName: 'Bank',
      maskedReference: '••01',
      encryptedDetails: encryptSensitiveObject({ referenceId: 'R1', senderAccount: '1' }),
      status: 'approved',
      submittedAt: '2026-01-05T00:00:00.000Z',
      entryHash: 'h1',
    });

    // Loan funded 10,000 from monthly_contributions (creates 5,000 deficit on monthly pool)
    // and repaid with mixed partialSubmissions (2,000 central in Jan, 3,000 p2p in Feb)
    state.loans.push({
      id: 'l-split',
      borrowerId: 'u-dual',
      borrowerName: 'Dual Role Member',
      borrowerCode: 'AC-001',
      amount: 10000,
      installmentMonths: 2,
      monthlyInstallment: 5000,
      purpose: 'Business',
      encryptedSensitiveNotes: encryptSensitiveObject({
        channel: 'bank',
        provider: 'Bank',
        disbursementAccount: '1',
      }),
      status: 'active',
      requestedAt: '2026-01-06T00:00:00.000Z',
      disbursedAt: '2026-01-07T00:00:00.000Z',
      accountsDisbursement: {
        disbursedById: 'u-admin',
        disbursedByName: 'Admin',
        disbursedAt: '2026-01-07T00:00:00.000Z',
        channel: 'bank',
        provider: 'Bank',
        transactionNumber: 'TXN-1',
        signatureHash: 'sig-1',
        settlementChannel: 'central_account',
        fundingSource: 'monthly_contributions',
      },
      votes: [],
      requiredApprovals: 1,
      totalEligibleVoters: 2,
      installments: [
        {
          installmentNumber: 1,
          dueDate: '2026-02-15',
          amount: 5000,
          status: 'paid',
          paidAmount: 5000,
          paidAt: '2026-02-10T00:00:00.000Z',
          settlementChannel: 'central_account',
          partialSubmissions: [
            {
              id: 'sub-1',
              amount: 2000,
              status: 'paid',
              settlementChannel: 'central_account',
              repaymentChannel: 'bank',
              repaymentProvider: 'Bank',
              maskedReference: '••1',
              submittedAt: '2026-01-20T00:00:00.000Z',
              paidAt: '2026-01-20T00:00:00.000Z',
            },
            {
              id: 'sub-2',
              amount: 3000,
              status: 'paid',
              settlementChannel: 'p2p',
              repaymentChannel: 'mfs',
              repaymentProvider: 'bKash',
              maskedReference: '••2',
              submittedAt: '2026-02-10T00:00:00.000Z',
              paidAt: '2026-02-10T00:00:00.000Z',
            },
          ],
        },
        {
          installmentNumber: 2,
          dueDate: '2026-03-15',
          amount: 5000,
          status: 'scheduled',
          paidAmount: 0,
        },
      ],
      totalRepaid: 5000,
      remainingBalance: 5000,
      eligibilitySnapshot: {
        noActiveLoan: true,
        noOverdueInstallments: true,
        overdueCount: 0,
        beforeMaturityDate: true,
        eligible: true,
        reasons: [],
      },
      entryHash: 'hls',
    });

    const pools = computeSeparatedFundPools(state);
    expect(pools.p2pDirectSettledTotal).toBe(3000);
    // Monthly net = 5000 - 10000 = -5000, refund net = 5000 - 0 = +5000 => combined available = 0
    expect(pools.monthlyContributionsAvailable).toBe(0);
    expect(pools.installmentRefundsAvailable).toBe(0);

    const janSheet = buildMonthlySheetData(state, '2026-01');
    const janDual = janSheet.rows.find((r) => r.userId === 'u-dual');
    const janLateJoiner = janSheet.rows.find((r) => r.userId === 'u-m2');
    expect(janDual?.thisMonth.repaidAmount).toBe(2000);
    expect(janDual?.dueHasanaAmount).toBe(8000);
    expect(janLateJoiner?.contributionStatus).toBe('due');
  });

  it('skips already-settled months in FIFO allocation and sums custom annual goal buckets exactly', () => {
    const allocs = allocateContributionAmountFifo(
      5000,
      ['2026-01', '2026-02', '2026-03'],
      new Map([
        ['2026-01', 0],
        ['2026-02', 3000],
        ['2026-03', 5000],
      ])
    );
    expect(allocs).toEqual([
      { billingMonth: '2026-02', amount: 3000 },
      { billingMonth: '2026-03', amount: 2000 },
    ]);

    const state = makeCalculationState();
    state.fundConfig.projectStartDate = '2026-01-01';
    const customGoalSummary = computeAnnualContributionGoalSummary({
      user: { id: 'u-m2', joinedAt: '2026-01-01T00:00:00.000Z' },
      contributions: [],
      config: state.fundConfig,
      customGoal: 10000,
      selectedYear: 2026,
      currentYear: 2026,
      currentMonthIndex: 5,
      nowBillingMonth: '2026-06',
    });
    const bucketSum = round2(
      customGoalSummary.monthlyBuckets.reduce((sum, b) => sum + b.targetAmount, 0)
    );
    expect(bucketSum).toBe(10000);
    expect(customGoalSummary.monthlyBuckets[11].targetAmount).toBe(833.37);
  });
});



