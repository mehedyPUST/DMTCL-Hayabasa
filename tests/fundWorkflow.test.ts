import http from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseState } from '../src/server/database.ts';
import type { FundConfig, QardHasanRequest, QardHasanSensitiveDetails, PreApprovedPhoneRecord } from '../src/types/cooperative.ts';
import { decryptSensitiveObject, encryptSensitiveObject } from '../src/server/crypto.ts';
import { buildDashboardOverview } from '../src/server/cooperativeService.ts';
import {
  computeSeparatedFundPools,
  evaluateMonthlyCollectionPriorityPlan,
  normalizeFundingBreakdown,
} from '../src/server/loanWorkflowService.ts';
import { getDhakaCurrentYearMonth } from '../src/utils/format.ts';

function buildFundConfig(): FundConfig {
  return {
    id: 'default-config',
    fundName: 'Amanah Cooperative Society',
    currency: 'BDT',
    projectStartDate: '2026-01-01',
    monthlySavingAmount: 5000,
    monthlyDueDay: 10,
    maxQardHasanAmount: 50000,
    qardHasanSavingsCapPct: 75,
    maxInstallmentMonths: 12,
    voteThresholdNumerator: 2,
    voteThresholdDenominator: 3,
    maturityDate: '2035-12-31',
    halalInvestmentThesis: 'Post-maturity Halal ventures.',
    updatedAt: '2026-01-01T00:00:00.000Z',
    updatedBy: 'Admin',
  };
}

function makeWorkflowVaultState(): DatabaseState {
  const passwordHash = bcrypt.hashSync('Password123!', 10);
  const joinedAt = '2026-01-01T00:00:00.000Z';
  const { monthKey } = getDhakaCurrentYearMonth();

  return {
    fundConfig: buildFundConfig(),
    users: [
      {
        id: 'u-admin',
        name: 'Treasury Admin',
        email: 'admin@amanah.test',
        role: 'admin',
        roles: ['admin', 'member'],
        memberCode: 'AC-000',
        status: 'active',
        joinedAt,
        phoneMasked: '••••0000',
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
      {
        id: 'u-accounts',
        name: 'Accounts Committee Rep',
        email: 'accounts@amanah.test',
        role: 'member',
        roles: ['member'],
        memberCode: 'AC-001',
        status: 'active',
        joinedAt,
        phoneMasked: '••••0001',
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
      {
        id: 'u-borrower-p2p',
        name: 'Amina Borrower',
        email: 'amina@amanah.test',
        role: 'member',
        roles: ['member'],
        memberCode: 'AC-002',
        status: 'active',
        joinedAt,
        phoneMasked: '••••0002',
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
      {
        id: 'u-sender',
        name: 'Bilal Payer',
        email: 'bilal@amanah.test',
        role: 'member',
        roles: ['member'],
        memberCode: 'AC-003',
        status: 'active',
        joinedAt,
        phoneMasked: '••••0003',
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
      {
        id: 'u-normal-borrower',
        name: 'Zayd Applicant',
        email: 'zayd@amanah.test',
        role: 'member',
        roles: ['member'],
        memberCode: 'AC-004',
        status: 'active',
        joinedAt,
        phoneMasked: '••••0004',
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
    ],
    preApprovedPhones: [] as PreApprovedPhoneRecord[],
    savings: [
      {
        id: 'c-seed-1',
        userId: 'u-accounts',
        memberName: 'Accounts Committee Rep',
        memberCode: 'AC-001',
        billingMonth: monthKey,
        amount: 20000,
        channel: 'bank',
        providerName: 'Islami Bank Bangladesh PLC',
        maskedReference: '••SEED',
        encryptedDetails: encryptSensitiveObject({
          referenceId: 'SEED-1001',
          senderAccount: '110022',
        }),
        status: 'approved',
        submittedAt: new Date().toISOString(),
        settlementChannel: 'central_account',
        entryHash: 'h-seed-1',
      },
    ],
    qardHasans: [
      {
        id: 'qard-hasan-p2p-target',
        applicationId: 'APP-QH-P2P-1',
        borrowerId: 'u-borrower-p2p',
        borrowerName: 'Amina Borrower',
        borrowerCode: 'AC-002',
        amount: 10000,
        installmentMonths: 2,
        monthlyInstallment: 5000,
        purpose: 'Emergency family medical care',
        urgencyLevel: 'emergency',
        priorityScore: 300_000_000_000,
        encryptedSensitiveNotes: encryptSensitiveObject({
          emergencyContext: 'Emergency family medical care',
          channel: 'mfs',
          provider: 'bKash',
          disbursementAccount: '01711223344',
        }),
        status: 'approved_pending_disbursement',
        requestedAt: '2026-04-01T00:00:00.000Z',
        approvedAt: '2026-04-02T00:00:00.000Z',
        votes: [],
        requiredApprovals: 5,
        totalEligibleVoters: 5,
        shuraReviews: [],
        accountsDecision: {
          decidedById: 'u-accounts',
          decidedByName: 'Accounts Committee Rep',
          decidedByCode: 'AC-001',
          decidedAt: '2026-04-02T01:00:00.000Z',
          action: 'approve_allocate',
          settlementChannel: 'p2p',
          fundingSource: 'monthly_savings',
          fundingBreakdown: {
            fromMonthlySavings: 10000,
            fromInstallmentRefunds: 0,
            fromCentralOwnFund: 0,
          },
          signatureHash: 'sig-p2p-1',
        },
        p2pFundedAmount: 0,
        installments: [
          {
            installmentNumber: 1,
            dueDate: '2026-05-10',
            amount: 5000,
            status: 'scheduled',
            paidAmount: 0,
          },
          {
            installmentNumber: 2,
            dueDate: '2026-06-10',
            amount: 5000,
            status: 'scheduled',
            paidAmount: 0,
          },
        ],
        totalRepaid: 0,
        remainingBalance: 10000,
        eligibilitySnapshot: {
          noActiveQardHasan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        entryHash: 'h-qard-hasan-p2p',
      },
      {
        id: 'qard-hasan-active-payer',
        applicationId: 'APP-QH-ACT-1',
        borrowerId: 'u-sender',
        borrowerName: 'Bilal Payer',
        borrowerCode: 'AC-003',
        amount: 6000,
        installmentMonths: 1,
        monthlyInstallment: 6000,
        purpose: 'Equipment support',
        urgencyLevel: 'normal',
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'bank',
          provider: 'Islami Bank',
          disbursementAccount: '998877',
        }),
        status: 'active',
        requestedAt: '2026-03-01T00:00:00.000Z',
        disbursedAt: '2026-03-02T00:00:00.000Z',
        votes: [],
        requiredApprovals: 5,
        totalEligibleVoters: 5,
        accountsDecision: {
          decidedById: 'u-accounts',
          decidedByName: 'Accounts Committee Rep',
          decidedByCode: 'AC-001',
          decidedAt: '2026-03-02T00:00:00.000Z',
          action: 'approve_allocate',
          settlementChannel: 'central_account',
          fundingSource: 'monthly_savings',
          fundingBreakdown: {
            fromMonthlySavings: 6000,
            fromInstallmentRefunds: 0,
            fromCentralOwnFund: 0,
          },
          signatureHash: 'sig-act-1',
        },
        installments: [
          {
            installmentNumber: 1,
            dueDate: `${monthKey}-10`,
            amount: 6000,
            status: 'scheduled',
            paidAmount: 0,
          },
        ],
        totalRepaid: 0,
        remainingBalance: 6000,
        eligibilitySnapshot: {
          noActiveQardHasan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        entryHash: 'h-qard-hasan-active',
      },
      {
        id: 'qard-hasan-low-priority',
        applicationId: 'APP-QH-LOW-1',
        borrowerId: 'u-normal-borrower',
        borrowerName: 'Zayd Applicant',
        borrowerCode: 'AC-004',
        amount: 25000,
        installmentMonths: 5,
        monthlyInstallment: 5000,
        purpose: 'General household need',
        urgencyLevel: 'normal',
        priorityScore: 100_000_000_000,
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'bank',
          provider: 'Islami Bank',
          disbursementAccount: '554433',
        }),
        status: 'pending_accounts_decision',
        requestedAt: '2026-04-03T00:00:00.000Z',
        votes: [],
        requiredApprovals: 5,
        totalEligibleVoters: 5,
        shuraReviews: [],
        installments: [
          {
            installmentNumber: 1,
            dueDate: '2026-05-10',
            amount: 5000,
            status: 'scheduled',
            paidAmount: 0,
          },
        ],
        totalRepaid: 0,
        remainingBalance: 25000,
        eligibilitySnapshot: {
          noActiveQardHasan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        entryHash: 'h-qard-hasan-low',
      },
    ],
    halalProjects: [],
    faqs: [],
    notices: [],
    passwordResetRequests: [],
    emailNotifications: [],
    auditLogs: [],
    decisionPolls: [],
    meetings: [],
    profileChangeRequests: [],
    committeeTerms: [
      {
        id: 'term-1',
        termNumber: 1,
        title: 'Year 1 Committees',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        status: 'active',
        shuraMembers: [],
        accountsMembers: [
          {
            memberId: 'u-accounts',
            memberName: 'Accounts Committee Rep',
            memberCode: 'AC-001',
            role: 'member',
            assignedAt: joinedAt,
          },
        ],
        bankHolderMembers: [],
        createdAt: joinedAt,
        updatedAt: joinedAt,
        createdBy: 'Treasury Admin',
      },
    ],
    revokedTokens: [],
  };
}

let mockState: DatabaseState = makeWorkflowVaultState();

vi.mock('../src/server/database.ts', () => ({
  initializeDatabase: async () => 'encrypted_local_vault' as const,
  getStorageEngine: () => 'encrypted_local_vault' as const,
  getStorageDiagnostic: () => ({
    storageEngine: 'encrypted_local_vault' as const,
    storageReason: 'missing_uri' as const,
    connectionErrorCode: null,
  }),
  loadDatabaseState: async () => structuredClone(mockState),
  findActiveUserByIds: async (ids: string[]) => {
    for (const id of ids) {
      const found = mockState.users.find((u) => u.id === id && u.status === 'active');
      if (found) return structuredClone(found);
    }
    return null;
  },
  loadFundConfigOnly: async () => structuredClone(mockState.fundConfig),
  loadFaqsOnly: async () => structuredClone(mockState.faqs || []),
  loadPreApprovedPhonesOnly: async () => structuredClone(mockState.preApprovedPhones || []),
  loadNoticesOnly: async () => structuredClone(mockState.notices || []),
  loadUserBootstrapSummary: async () => ({
    hasMembers: true,
    activeMembersCount: mockState.users.length,
    activeReferences: mockState.users.map((u) => ({ name: u.name, memberCode: u.memberCode })),
  }),
  updateDatabaseState: async (mutator: (state: DatabaseState) => DatabaseState | Promise<DatabaseState>) => {
    const next = await mutator(structuredClone(mockState));
    mockState = next;
    return structuredClone(mockState);
  },
  registerNotificationCommitHook: () => undefined,
  revokeSessionTokens: async () => undefined,
  findRevokedTokenIds: async () => new Set<string>(),
}));

const { apiRouter } = await import('../src/server/routes.ts');
const { signAuthToken } = await import('../src/server/auth.ts');

describe('Dual-channel P2P / Central accounting, separated fund pools & priority deferral', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = express();
    app.use(express.json({ limit: '16mb' }));
    app.use(cookieParser());
    app.use('/api', apiRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    mockState = makeWorkflowVaultState();
  });

  it('tracks separated monthly savings, installment refunds, central cash, and P2P settled pools accurately', () => {
    const breakdownCheck = normalizeFundingBreakdown({
      qardHasanAmount: 10000,
      requestedSource: 'mixed',
      requestedBreakdown: {
        fromMonthlySavings: 4000,
        fromInstallmentRefunds: 3500,
        fromCentralOwnFund: 2500,
      },
    });
    expect(breakdownCheck.ok).toBe(true);
    if (breakdownCheck.ok) {
      expect(breakdownCheck.fundingSource).toBe('mixed');
    }

    const badBreakdown = normalizeFundingBreakdown({
      qardHasanAmount: 10000,
      requestedSource: 'mixed',
      requestedBreakdown: {
        fromMonthlySavings: 5000,
        fromInstallmentRefunds: 1000,
        fromCentralOwnFund: 1000,
      },
    });
    expect(badBreakdown.ok).toBe(false);

    // Seed an active loan funded 4000 from monthly savings + 2000 from installment refunds via central
    // and one P2P approved contribution + one P2P installment paid
    const qardHasan = mockState.qardHasans[1];
    qardHasan.accountsDecision!.fundingSource = 'mixed';
    qardHasan.accountsDecision!.fundingBreakdown = {
      fromMonthlySavings: 4000,
      fromInstallmentRefunds: 2000,
      fromCentralOwnFund: 0,
    };
    qardHasan.installments[0].status = 'paid';
    qardHasan.installments[0].paidAmount = 6000;
    qardHasan.installments[0].settlementChannel = 'p2p';
    qardHasan.totalRepaid = 6000;

    mockState.savings.push({
      id: 'c-p2p-ack',
      userId: 'u-normal-borrower',
      memberName: 'Zayd Applicant',
      memberCode: 'AC-004',
      billingMonth: getDhakaCurrentYearMonth().monthKey,
      amount: 3000,
      channel: 'mfs',
      providerName: 'bKash',
      maskedReference: '••P2P',
      encryptedDetails: encryptSensitiveObject({ referenceId: 'P2P-1', senderAccount: '017' }),
      status: 'approved',
      submittedAt: new Date().toISOString(),
      settlementChannel: 'p2p',
      p2pRecipientUserId: 'u-borrower-p2p',
      entryHash: 'h-p2p-ack',
    });

    const pools = computeSeparatedFundPools(mockState);
    expect(pools.monthlySavingsInflow).toBe(23000);
    expect(pools.monthlySavingsDisbursed).toBe(4000);
    expect(pools.monthlySavingsAvailable).toBe(19000);
    expect(pools.installmentRefundsInflow).toBe(6000);
    expect(pools.installmentRefundsDisbursed).toBe(2000);
    expect(pools.installmentRefundsAvailable).toBe(4000);
    // Central cash = 20000 central contrib + 0 central repaid - 6000 central loan = 14000
    expect(pools.centralAccountCashBalance).toBe(14000);
    // P2P direct settled = 3000 P2P contrib + 6000 P2P installment = 9000
    expect(pools.p2pDirectSettledTotal).toBe(9000);
  });

  it('orders monthly liquidity queue by urgency priority and defers excess demand to next month', () => {
    const plan = evaluateMonthlyCollectionPriorityPlan(mockState);
    // Seed collection = 20000; no monthly loans disbursed yet -> remaining capacity = 20000
    // Emergency loan (10000) fits first; low priority normal loan (25000) exceeds remaining 10000
    expect(plan.monthlyTotalCollection).toBe(20000);
    expect(plan.monthlyRemainingCapacity).toBe(20000);
    expect(plan.queuedApprovedDemand).toBe(35000);
    expect(plan.shortfallAmount).toBe(15000);
    expect(plan.priorityQueue).toBeDefined();
    expect(plan.priorityQueue?.[0]).toMatchObject({
      qardHasanId: 'qard-hasan-p2p-target',
      urgencyLevel: 'emergency',
      recommendedAction: 'allocate_this_month',
    });
    expect(plan.priorityQueue?.[1]).toMatchObject({
      qardHasanId: 'qard-hasan-low-priority',
      urgencyLevel: 'normal',
      recommendedAction: 'defer_next_month',
    });
  });

  it('enforces P2P dual confirmation (excluded until recipient acknowledges, blocks Accounts Committee from central-approving P2P, and restricts recipient ack)', async () => {
    const senderToken = signAuthToken(mockState.users[3], 'member');
    const recipientToken = signAuthToken(mockState.users[2], 'member');
    const accountsToken = signAuthToken(mockState.users[1], 'member');
    const adminToken = signAuthToken(mockState.users[0], 'admin');
    const { monthKey } = getDhakaCurrentYearMonth();

    // 1. Bilal submits a P2P contribution to Amina's P2P target loan
    const submitRes = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': senderToken,
      },
      body: JSON.stringify({
        billingMonth: monthKey,
        amount: 5000,
        channel: 'mfs',
        providerName: 'bKash',
        senderAccount: '01799001122',
        referenceId: 'TRX-P2P-7788',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target',
      }),
    });
    expect(submitRes.status).toBe(201);
    const createdSaving = (await submitRes.json()).saving;
    expect(createdSaving.status).toBe('awaiting_recipient_ack');
    expect(createdSaving.p2pRecipientUserId).toBe('u-borrower-p2p');

    // Before acknowledgement, totals MUST NOT include the 5000 P2P transfer
    const beforeOverview = buildDashboardOverview(mockState, {
      ...mockState.users[0],
      roles: ['admin', 'member'],
    });
    expect(beforeOverview.treasury.totalSavingsPool).toBe(20000);
    expect(beforeOverview.treasury.fundSources?.p2pPendingAckCount).toBe(1);
    expect(beforeOverview.treasury.fundSources?.p2pPendingAckAmount).toBe(5000);

    // 2. Accounts Committee / Admin cannot central-review a P2P item (409)
    const centralTry = await fetch(`${baseUrl}/api/savings/${createdSaving.id}/review`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': accountsToken,
      },
      body: JSON.stringify({ decision: 'approved' }),
    });
    expect(centralTry.status).toBe(409);

    // 3. Wrong user (sender or accounts member) cannot P2P-acknowledge on behalf of recipient (403)
    const wrongAck = await fetch(`${baseUrl}/api/savings/${createdSaving.id}/p2p-acknowledge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': senderToken,
      },
      body: JSON.stringify({ decision: 'acknowledge' }),
    });
    expect(wrongAck.status).toBe(403);

    // 4. Designated recipient (Amina) acknowledges receipt -> status becomes approved, P2P totals & loan p2pFundedAmount update
    const ackRes = await fetch(`${baseUrl}/api/savings/${createdSaving.id}/p2p-acknowledge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': recipientToken,
      },
      body: JSON.stringify({ decision: 'acknowledge', note: 'Received in bKash' }),
    });
    expect(ackRes.status).toBe(200);
    const ackData = await ackRes.json();
    expect(ackData.saving.status).toBe('approved');

    const afterOverview = buildDashboardOverview(mockState, {
      ...mockState.users[0],
      roles: ['admin', 'member'],
    });
    expect(afterOverview.treasury.totalSavingsPool).toBe(25000);
    expect(afterOverview.treasury.fundSources?.p2pDirectSettledTotal).toBe(5000);
    expect(mockState.qardHasans[0].p2pFundedAmount).toBe(5000);

    // 5. Same P2P acknowledgment flow for kisti installment repayment + dispute path check
    const kistiRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-active-payer/installments/1/submit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': senderToken,
      },
      body: JSON.stringify({
        amount: 5000,
        channel: 'mfs',
        providerName: 'bKash',
        senderAccount: '01799001122',
        referenceId: 'KISTI-P2P-1',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target',
      }),
    });
    expect(kistiRes.status).toBe(200);
    const instAfterSubmit = mockState.qardHasans[1].installments[0];
    expect(instAfterSubmit.status).toBe('awaiting_recipient_ack');

    // Central verification blocked on P2P installment (409)
    const centralInstTry = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-active-payer/installments/1/verify`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': accountsToken,
        },
        body: JSON.stringify({ decision: 'approve' }),
      }
    );
    expect(centralInstTry.status).toBe(409);

    // Recipient Amina disputes kisti -> resets to scheduled with correction note, excluded from repaid
    const disputeInst = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-active-payer/installments/1/p2p-acknowledge`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': recipientToken,
        },
        body: JSON.stringify({ decision: 'dispute', note: 'TrxID not received' }),
      }
    );
    expect(disputeInst.status).toBe(200);
    expect(['scheduled', 'overdue']).toContain(mockState.qardHasans[1].installments[0].status);
    expect(mockState.qardHasans[1].installments[0].rejectionNote).toBe('TrxID not received');
    expect(mockState.qardHasans[1].totalRepaid).toBe(0);

    // Non-Accounts Admin is blocked from central accounts priority deferral when Accounts Committee is seated (403)
    const nonAccountsDefer = await fetch(`${baseUrl}/api/qard-hasan/accounts-priority-defer`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': adminToken,
      },
      body: JSON.stringify({}),
    });
    expect(nonAccountsDefer.status).toBe(403);

    // Seated Accounts Committee runs priority deferral -> low-priority loan deferred to next month
    const accountsDefer = await fetch(`${baseUrl}/api/qard-hasan/accounts-priority-defer`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': accountsToken,
      },
      body: JSON.stringify({}),
    });
    expect(accountsDefer.status).toBe(200);
    const deferBody = await accountsDefer.json();
    expect(deferBody.deferredQardHasans.map((l: QardHasanRequest) => l.id)).toEqual(['qard-hasan-low-priority']);
    expect(mockState.qardHasans[2].status).toBe('deferred_next_month');
    expect(mockState.qardHasans[0].status).toBe('approved_pending_disbursement');
  });

  it('routes central deposit & installment approvals to the 1-person SMS Receiver and queues Qard Hasan apps in Shura Desk', async () => {
    const adminToken = signAuthToken(mockState.users[0], 'admin');
    const accountsToken = signAuthToken(mockState.users[1], 'member');
    const receiverToken = signAuthToken(mockState.users[4], 'member'); // u-normal-borrower = Bank Holder SMS Receiver
    const otherHolderToken = signAuthToken(mockState.users[3], 'member'); // u-sender = Bank Holder (not SMS receiver)
    const borrowerToken = signAuthToken(mockState.users[2], 'member');
    const { monthKey } = getDhakaCurrentYearMonth();

    // Seat active committee term with 5 Shura members, 1 Accounts member, and 2 Bank Holders (u-normal-borrower as SMS receiver)
    const activeTerm = mockState.committeeTerms![0];
    activeTerm.shuraMembers = [
      { memberId: 'u-admin', memberName: 'Treasury Admin', memberCode: 'AC-000', role: 'admin', assignedAt: '2026-01-01T00:00:00.000Z' },
      { memberId: 'u-accounts', memberName: 'Accounts Committee Rep', memberCode: 'AC-001', role: 'member', assignedAt: '2026-01-01T00:00:00.000Z' },
      { memberId: 'u-borrower-p2p', memberName: 'Amina Borrower', memberCode: 'AC-002', role: 'member', assignedAt: '2026-01-01T00:00:00.000Z' },
      { memberId: 'u-sender', memberName: 'Bilal Payer', memberCode: 'AC-003', role: 'member', assignedAt: '2026-01-01T00:00:00.000Z' },
      { memberId: 'u-normal-borrower', memberName: 'Zayd Applicant', memberCode: 'AC-004', role: 'member', assignedAt: '2026-01-01T00:00:00.000Z' },
    ];
    activeTerm.bankHolderMembers = [
      {
        memberId: 'u-normal-borrower',
        memberName: 'Zayd Applicant',
        memberCode: 'AC-004',
        role: 'member',
        assignedAt: '2026-01-01T00:00:00.000Z',
        isSmsReceiver: true,
      },
      {
        memberId: 'u-sender',
        memberName: 'Bilal Payer',
        memberCode: 'AC-003',
        role: 'member',
        assignedAt: '2026-01-01T00:00:00.000Z',
        isSmsReceiver: false,
      },
    ];
    activeTerm.smsReceiverMemberId = 'u-normal-borrower';

    // 1. Bilal submits a central account contribution
    const savingRes = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': otherHolderToken,
      },
      body: JSON.stringify({
        billingMonth: monthKey,
        amount: 5000,
        channel: 'bank',
        providerName: 'Islami Bank Bangladesh PLC',
        senderAccount: '11223344',
        referenceId: 'CENTRAL-SMS-1',
        settlementChannel: 'central_account',
      }),
    });
    expect(savingRes.status).toBe(201);
    const centralSaving = (await savingRes.json()).saving;

    // Accounts Committee, Admin, and non-SMS Bank Holder are blocked (403)
    for (const token of [accountsToken, adminToken, otherHolderToken]) {
      const blocked = await fetch(`${baseUrl}/api/savings/${centralSaving.id}/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': token },
        body: JSON.stringify({ decision: 'approved' }),
      });
      expect(blocked.status).toBe(403);
    }

    // Designated 1-person SMS Receiver approves the central deposit (200)
    const approvedSaving = await fetch(`${baseUrl}/api/savings/${centralSaving.id}/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': receiverToken },
      body: JSON.stringify({ decision: 'approved' }),
    });
    expect(approvedSaving.status).toBe(200);
    expect((await approvedSaving.json()).saving.status).toBe('approved');

    // 2. Bilal submits a central installment repayment -> only SMS Receiver can verify
    const instSubmit = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-active-payer/installments/1/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': otherHolderToken },
      body: JSON.stringify({
        channel: 'bank',
        providerName: 'Islami Bank Bangladesh PLC',
        senderAccount: '11223344',
        referenceId: 'INST-SMS-1',
        settlementChannel: 'central_account',
      }),
    });
    expect(instSubmit.status).toBe(200);

    const blockedInstVerify = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-active-payer/installments/1/verify`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
        body: JSON.stringify({ decision: 'approve' }),
      }
    );
    expect(blockedInstVerify.status).toBe(403);

    const approvedInstVerify = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-active-payer/installments/1/verify`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': receiverToken },
        body: JSON.stringify({ decision: 'approve' }),
      }
    );
    expect(approvedInstVerify.status).toBe(200);

    // 2b. Special rule: Designated SMS Receiver CAN approve their own Central Account deposit
    const selfSavingRes = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': receiverToken,
      },
      body: JSON.stringify({
        billingMonth: monthKey,
        amount: 4000,
        channel: 'bank',
        providerName: 'Islami Bank Bangladesh PLC',
        senderAccount: '55667788',
        referenceId: 'CENTRAL-SMS-SELF-1',
        settlementChannel: 'central_account',
      }),
    });
    expect(selfSavingRes.status).toBe(201);
    const selfSaving = (await selfSavingRes.json()).saving;

    const selfApproveRes = await fetch(`${baseUrl}/api/savings/${selfSaving.id}/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': receiverToken },
      body: JSON.stringify({ decision: 'approved' }),
    });
    expect(selfApproveRes.status).toBe(200);
    const selfApprovedBody = await selfApproveRes.json();
    expect(selfApprovedBody.saving.status).toBe('approved');
    expect(selfApprovedBody.saving.reviewNote).toContain('Self-confirmed');
    const selfAuditEntry = mockState.auditLogs.find(
      (a) => a.action === 'SAVING_APPROVED' && a.resourceId === selfSaving.id
    );
    expect(selfAuditEntry).toBeDefined();

    // 3. Submit a fresh Qard Hasan application -> enters pending_shura_review, increments treasury.pendingShuraReviewCount, and Shura can sign
    mockState.savings.push({
      id: 'c-amina-savings',
      userId: 'u-borrower-p2p',
      memberName: 'Amina Borrower',
      memberCode: 'AC-002',
      billingMonth: monthKey,
      amount: 10000,
      channel: 'bank',
      providerName: 'Islami Bank Bangladesh PLC',
      maskedReference: '••AMNA',
      encryptedDetails: encryptSensitiveObject({ referenceId: 'AMNA-1', senderAccount: '2200' }),
      status: 'approved',
      submittedAt: new Date().toISOString(),
      settlementChannel: 'central_account',
      entryHash: 'h-amna-1',
    });
    // Mark Amina's earlier target loan repaid so she is eligible to submit a fresh Qard Hasan application
    mockState.qardHasans[0].status = 'repaid';

    const qardHasanApplyRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': borrowerToken },
      body: JSON.stringify({
        amount: 5000,
        installmentMonths: 2,
        purpose: 'Medical bill payment support',
        urgencyLevel: 'high',
        channel: 'bank',
        provider: 'Dutch-Bangla Bank PLC',
        disbursementAccount: '1011000223344',
        bankBranch: 'Motijheel Branch, Dhaka',
        bankAccountName: 'Amina Borrower',
        authMethod: 'password',
        authSecret: 'Password123!',
      }),
    });
    expect(qardHasanApplyRes.status).toBe(201);
    const submittedQardHasan = (await qardHasanApplyRes.json()).qardHasan as QardHasanRequest;
    expect(submittedQardHasan.status).toBe('pending_shura_review');
    const savedQardHasanRecord = mockState.qardHasans.find((l) => l.id === submittedQardHasan.id)!;
    const savedBankDetails = decryptSensitiveObject<QardHasanSensitiveDetails>(
      savedQardHasanRecord.encryptedSensitiveNotes
    );
    expect(savedBankDetails.channel).toBe('bank');
    expect(savedBankDetails.provider).toBe('Dutch-Bangla Bank PLC');
    expect(savedBankDetails.disbursementAccount).toBe('1011000223344');
    expect(savedBankDetails.bankBranch).toBe('Motijheel Branch, Dhaka');
    expect(savedBankDetails.bankAccountName).toBe('Amina Borrower');

    const overviewAfterQardHasan = buildDashboardOverview(mockState, {
      ...mockState.users[1],
      roles: ['member'],
    });
    expect(overviewAfterQardHasan.treasury.pendingShuraReviewCount).toBe(1);

    // Shura member can see it in GET /api/loans and sign it
    const qardHasansListRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      headers: { 'x-amanah-session': accountsToken },
    });
    expect(qardHasansListRes.status).toBe(200);
    const listedQardHasans = (await qardHasansListRes.json()).qardHasans as QardHasanRequest[];
    expect(listedQardHasans.some((l) => l.id === submittedQardHasan.id && l.status === 'pending_shura_review')).toBe(
      true
    );

    const shuraSignRes = await fetch(`${baseUrl}/api/qard-hasan/${submittedQardHasan.id}/shura-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({ decision: 'approve', reason: 'Verified savings cap' }),
    });
    expect(shuraSignRes.status).toBe(200);
    expect((await shuraSignRes.json()).qardHasan.shuraReviews).toHaveLength(1);
  });
});
