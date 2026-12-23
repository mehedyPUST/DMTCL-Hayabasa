import http from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseState } from '../src/server/database.ts';
import type { Saving, FundConfig, QardHasanRequest, P2pPaymentAssignment, PreApprovedPhoneRecord } from '../src/types/cooperative.ts';
import { decryptSensitiveObject, encryptSensitiveObject } from '../src/server/crypto.ts';
import { buildDashboardOverview } from '../src/server/cooperativeService.ts';
import { collectIncomingP2pAckItems, countPendingP2pInstallmentAcks } from '../src/utils/p2pAckItems.ts';
import { isUserRole, normalizeUserRoles } from '../src/utils/roles.ts';

function buildFundConfig(): FundConfig {
  return {
    id: 'default-config',
    fundName: 'Amanah Cooperative Society',
    currency: 'BDT',
    projectStartDate: '2026-01-01',
    monthlySavingAmount: 3000,
    monthlyDueDay: 10,
    maxQardHasanAmount: 50000,
    qardHasanSavingsCapPct: 75,
    maxInstallmentMonths: 10,
    voteThresholdNumerator: 2,
    voteThresholdDenominator: 3,
    maturityDate: '2035-12-31',
    halalInvestmentThesis: 'Vision-36 Halal Ventures',
    updatedAt: '2026-01-01T00:00:00.000Z',
    updatedBy: 'Admin',
  };
}

function makeP2pAssignmentVaultState(): DatabaseState {
  const passwordHash = bcrypt.hashSync('Password123!', 10);
  const joinedAt = '2026-01-01T00:00:00.000Z';

  return {
    fundConfig: buildFundConfig(),
    users: [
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
        id: 'u-recipient',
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
        id: 'u-payer-saving',
        name: 'Bilal Saver',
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
        id: 'u-payer-kisti',
        name: 'Zayd Repayer',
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
      {
        id: 'u-bystander',
        name: 'Tariq Observer',
        email: 'tariq@amanah.test',
        role: 'member',
        roles: ['member'],
        memberCode: 'AC-005',
        status: 'active',
        joinedAt,
        phoneMasked: '••••0005',
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
    ],
    preApprovedPhones: [] as PreApprovedPhoneRecord[],
    savings: [],
    qardHasans: [
      {
        id: 'qard-hasan-p2p-target',
        applicationId: 'APP-P2P-1',
        borrowerId: 'u-recipient',
        borrowerName: 'Amina Borrower',
        borrowerCode: 'AC-002',
        amount: 20000,
        installmentMonths: 4,
        monthlyInstallment: 5000,
        purpose: 'Medical necessity',
        urgencyLevel: 'emergency',
        priorityScore: 1000,
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'mfs',
          provider: 'bKash',
          disbursementAccount: '01711223344',
        }),
        status: 'approved_pending_disbursement',
        requestedAt: '2026-04-01T00:00:00.000Z',
        votes: [],
        requiredApprovals: 5,
        totalEligibleVoters: 5,
        shuraReviews: [],
        accountsDecision: {
          decidedById: 'u-accounts',
          decidedByName: 'Accounts Committee Rep',
          decidedByCode: 'AC-001',
          decidedAt: '2026-04-02T00:00:00.000Z',
          action: 'approve_allocate',
          settlementChannel: 'p2p',
          fundingSource: 'monthly_savings',
          fundingBreakdown: {
            fromMonthlySavings: 20000,
            fromInstallmentRefunds: 0,
            fromCentralOwnFund: 0,
          },
          signatureHash: 'sig-p2p-target',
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
        ],
        totalRepaid: 0,
        remainingBalance: 20000,
        eligibilitySnapshot: {
          noActiveQardHasan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        entryHash: 'h-qard-hasan-target',
      },
      {
        id: 'qard-hasan-zayd-active',
        applicationId: 'APP-ACT-4',
        borrowerId: 'u-payer-kisti',
        borrowerName: 'Zayd Repayer',
        borrowerCode: 'AC-004',
        amount: 10000,
        installmentMonths: 2,
        monthlyInstallment: 5000,
        purpose: 'Family support',
        urgencyLevel: 'normal',
        priorityScore: 2000,
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'bank',
          provider: 'Islami Bank',
          disbursementAccount: '2050123456',
        }),
        status: 'active',
        requestedAt: '2026-03-01T00:00:00.000Z',
        disbursedAt: '2026-03-05T00:00:00.000Z',
        votes: [],
        requiredApprovals: 5,
        totalEligibleVoters: 5,
        shuraReviews: [],
        installments: [
          {
            installmentNumber: 1,
            dueDate: '2026-04-10',
            amount: 5000,
            status: 'scheduled',
            paidAmount: 0,
          },
          {
            installmentNumber: 2,
            dueDate: '2026-05-10',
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
        entryHash: 'h-qard-hasan-zayd',
      },
    ],
    p2pAssignments: [],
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
        createdAt: joinedAt,
        updatedAt: joinedAt,
        createdBy: 'Admin',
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
      },
    ],
    revokedTokens: [],
  };
}

let mockState: DatabaseState = makeP2pAssignmentVaultState();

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

describe('Accounts Committee P2P routing assignments (masik chada & kisti)', () => {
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
    mockState = makeP2pAssignmentVaultState();
  });

  it('eliminates the legacy manager role and coerces legacy manager strings to member', () => {
    expect(isUserRole('manager')).toBe(false);
    expect(isUserRole('admin')).toBe(true);
    expect(isUserRole('member')).toBe(true);
    expect(normalizeUserRoles('manager')).toEqual(['member']);
    expect(normalizeUserRoles('admin')).toEqual(['admin']);
    expect(normalizeUserRoles('unknown')).toEqual(['member']);
  });

  it('restricts P2P assignment creation & cancellation to seated Accounts Committee members', async () => {
    const bystanderToken = signAuthToken(mockState.users[4], 'member');
    const createRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': bystanderToken,
      },
      body: JSON.stringify({
        paymentType: 'saving',
        payerUserId: 'u-payer-saving',
        targetQardHasanId: 'qard-hasan-p2p-target',
        assignedAmount: 3000,
      }),
    });
    expect(createRes.status).toBe(403);
  });

  it('completes end-to-end Accounts assignment -> payer payment -> recipient confirmation -> cancellation lifecycle', async () => {
    const accountsToken = signAuthToken(mockState.users[0], 'member');
    const recipientToken = signAuthToken(mockState.users[1], 'member');
    const savingPayerToken = signAuthToken(mockState.users[2], 'member');
    const kistiPayerToken = signAuthToken(mockState.users[3], 'member');
    const bystanderToken = signAuthToken(mockState.users[4], 'member');

    // 1. Accounts Committee assigns monthly contribution (masik chada) to Bilal -> Amina
    const assignSavingRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': accountsToken,
      },
      body: JSON.stringify({
        paymentType: 'saving',
        payerUserId: 'u-payer-saving',
        targetQardHasanId: 'qard-hasan-p2p-target',
        assignedAmount: 3000,
        note: 'Send monthly savings directly via bKash',
      }),
    });
    expect(assignSavingRes.status).toBe(201);
    const assignSavingBody = (await assignSavingRes.json()) as { assignment: P2pPaymentAssignment };
    expect(assignSavingBody.assignment.status).toBe('assigned');
    expect(assignSavingBody.assignment.paymentType).toBe('saving');
    expect(assignSavingBody.assignment.recipientAccountFull).toBe('01711223344');
    expect(assignSavingBody.assignment.note).toBe('Send monthly savings directly via bKash');
    expect(
      (assignSavingBody as { payerDues?: { openCommitments?: Array<{ note?: string }> } })
        .payerDues?.openCommitments?.[0]?.note
    ).toBe('Send monthly savings directly via bKash');

    // Verify notification & audit trail created
    const assignedNotification = mockState.emailNotifications.find(
      (n) => n.recipientUserId === 'u-payer-saving' && n.type === 'p2p_payment_assigned'
    );
    expect(assignedNotification).toBeDefined();
    expect(assignedNotification?.body).toContain('Send monthly savings directly via bKash');
    const assignedAudit = mockState.auditLogs.find((a) => a.action === 'P2P_PAYMENT_ASSIGNED');
    expect(assignedAudit).toBeDefined();
    expect(
      decryptSensitiveObject<Record<string, unknown>>(assignedAudit!.encryptedPayload).note
    ).toBe('Send monthly savings directly via bKash');

    // 2. Payer visibility: Bilal sees full recipient account; unrelated bystander sees neither assignment nor unmasked account
    const bilalListRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      headers: { 'x-amanah-session': savingPayerToken },
    });
    expect(bilalListRes.status).toBe(200);
    const bilalList = (await bilalListRes.json()) as { assignments: P2pPaymentAssignment[] };
    expect(bilalList.assignments).toHaveLength(1);
    expect(bilalList.assignments[0].recipientAccountFull).toBe('01711223344');

    const bystanderListRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      headers: { 'x-amanah-session': bystanderToken },
    });
    const bystanderList = (await bystanderListRes.json()) as { assignments: P2pPaymentAssignment[] };
    expect(bystanderList.assignments).toHaveLength(0);

    // 3. Bilal submits monthly contribution linked to p2pAssignmentId
    const submitSavingRes = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': savingPayerToken,
      },
      body: JSON.stringify({
        billingMonths: ['2026-05'],
        amount: 3000,
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-P2P-CHADA-1',
        senderAccount: '01811002233',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target',
        p2pAssignmentId: assignSavingBody.assignment.id,
      }),
    });
    expect(submitSavingRes.status).toBe(201);
    const savingCreated = (await submitSavingRes.json()) as { saving: { id: string } };
    expect(mockState.p2pAssignments?.find((a) => a.id === assignSavingBody.assignment.id)?.status).toBe(
      'submitted'
    );

    // 4. Recipient Amina confirms receipt -> assignment completes
    const ackSavingRes = await fetch(
      `${baseUrl}/api/savings/${savingCreated.saving.id}/p2p-acknowledge`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': recipientToken,
        },
        body: JSON.stringify({ decision: 'acknowledge', note: 'Received in bKash' }),
      }
    );
    expect(ackSavingRes.status).toBe(200);
    expect(mockState.p2pAssignments?.find((a) => a.id === assignSavingBody.assignment.id)?.status).toBe(
      'completed'
    );

    // 5. Accounts Committee assigns loan installment (kistir tk) to Zayd -> Amina
    const assignKistiRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': accountsToken,
      },
      body: JSON.stringify({
        paymentType: 'installment',
        payerUserId: 'u-payer-kisti',
        payerQardHasanId: 'qard-hasan-zayd-active',
        installmentNumber: 1,
        targetQardHasanId: 'qard-hasan-p2p-target',
        assignedAmount: 5000,
      }),
    });
    expect(assignKistiRes.status).toBe(201);
    const kistiAssignment = ((await assignKistiRes.json()) as { assignment: P2pPaymentAssignment })
      .assignment;
    expect(kistiAssignment.paymentType).toBe('installment');
    expect(kistiAssignment.installmentNumber).toBe(1);

    // 6. Zayd pays installment #1 linked to kistiAssignment.id
    const submitKistiRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/1/submit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': kistiPayerToken,
      },
      body: JSON.stringify({
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-KISTI-1',
        senderAccount: '01911223344',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target',
        p2pAssignmentId: kistiAssignment.id,
      }),
    });
    expect(submitKistiRes.status).toBe(200);
    expect(mockState.p2pAssignments?.find((a) => a.id === kistiAssignment.id)?.status).toBe('submitted');

    // 7. Recipient Amina disputes kisti receipt -> assignment reverts to 'assigned' so Zayd can resubmit
    const disputeKistiRes = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/1/p2p-acknowledge`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': recipientToken,
        },
        body: JSON.stringify({ decision: 'dispute', note: 'TrxID not matched yet' }),
      }
    );
    expect(disputeKistiRes.status).toBe(200);
    expect(mockState.p2pAssignments?.find((a) => a.id === kistiAssignment.id)?.status).toBe('assigned');

    // 8. Accounts Committee cancels reassigned kisti directive cleanly
    const cancelRes = await fetch(`${baseUrl}/api/p2p-assignments/${kistiAssignment.id}/cancel`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': accountsToken,
      },
      body: JSON.stringify({ reason: 'Routing to central pool instead' }),
    });
    expect(cancelRes.status).toBe(200);
    expect(mockState.p2pAssignments?.find((a) => a.id === kistiAssignment.id)?.status).toBe('cancelled');
  });

  function setupMultiBorrowerState() {
    const passwordHash = mockState.users[0].passwordHash!;
    mockState.users.push({
      id: 'u-recipient-2',
      name: 'Hasan Borrower Two',
      email: 'hasan@amanah.test',
      role: 'member',
      roles: ['member'],
      memberCode: 'AC-006',
      status: 'active',
      joinedAt: '2026-01-01T00:00:00.000Z',
      phoneMasked: '••••0006',
      authProvider: 'password',
      passwordHash,
      tokenVersion: 0,
    });
    mockState.qardHasans.push({
      id: 'qard-hasan-p2p-target-2',
      applicationId: 'APP-P2P-2',
      borrowerId: 'u-recipient-2',
      borrowerName: 'Hasan Borrower Two',
      borrowerCode: 'AC-006',
      amount: 15000,
      installmentMonths: 3,
      monthlyInstallment: 5000,
      purpose: 'Small shop inventory',
      urgencyLevel: 'high',
      priorityScore: 900,
      encryptedSensitiveNotes: encryptSensitiveObject({
        channel: 'mfs',
        provider: 'Nagad',
        disbursementAccount: '01855667788',
      }),
      status: 'approved_pending_disbursement',
      requestedAt: '2026-04-05T00:00:00.000Z',
      votes: [],
      requiredApprovals: 5,
      totalEligibleVoters: 5,
      shuraReviews: [],
      accountsDecision: {
        decidedById: 'u-accounts',
        decidedByName: 'Accounts Committee Rep',
        decidedByCode: 'AC-001',
        decidedAt: '2026-04-06T00:00:00.000Z',
        action: 'approve_allocate',
        settlementChannel: 'p2p',
        fundingSource: 'monthly_savings',
        fundingBreakdown: {
          fromMonthlySavings: 15000,
          fromInstallmentRefunds: 0,
          fromCentralOwnFund: 0,
        },
        signatureHash: 'sig-p2p-target-2',
      },
      p2pFundedAmount: 0,
      installments: [
        {
          installmentNumber: 1,
          dueDate: '2026-06-10',
          amount: 5000,
          status: 'scheduled',
          paidAmount: 0,
        },
      ],
      totalRepaid: 0,
      remainingBalance: 15000,
      eligibilitySnapshot: {
        noActiveQardHasan: true,
        noOverdueInstallments: true,
        overdueCount: 0,
        beforeMaturityDate: true,
        eligible: true,
        reasons: [],
      },
      entryHash: 'h-qard-hasan-target-2',
    });
    // Add a future #3 installment (2099-06-10) on Zayd's active loan to test relevantMonth filtering
    const zaydQardHasan = mockState.qardHasans.find((l) => l.id === 'qard-hasan-zayd-active')!;
    zaydQardHasan.installments.push({
      installmentNumber: 3,
      dueDate: '2099-06-10',
      amount: 5000,
      status: 'scheduled',
      paidAmount: 0,
    });
    zaydQardHasan.remainingBalance = 15000;
  }

  it('computes instant payer dues breakdown and enforces multi-borrower cumulative & partial caps', async () => {
    setupMultiBorrowerState();
    const accountsToken = signAuthToken(mockState.users[0], 'member');
    const bystanderToken = signAuthToken(mockState.users[4], 'member');

    // Non-committee member cannot inspect payer dues
    const forbiddenRes = await fetch(`${baseUrl}/api/p2p-assignments/payer-dues?month=2026-05`, {
      headers: { 'x-amanah-session': bystanderToken },
    });
    expect(forbiddenRes.status).toBe(403);

    // Accounts Committee fetches dues breakdown for 2026-05
    const duesRes = await fetch(`${baseUrl}/api/p2p-assignments/payer-dues?month=2026-05`, {
      headers: { 'x-amanah-session': accountsToken },
    });
    expect(duesRes.status).toBe(200);
    const duesBody = (await duesRes.json()) as {
      relevantMonth: string;
      members: Array<{
        memberId: string;
        unpaidSavingMonths: Array<{ billingMonth: string; remainingAssignableAmount: number }>;
        totalSavingDueBeforeP2p: number;
        dueInstallments: Array<{ installmentNumber: number; remainingAssignableAmount: number }>;
        nextUpcomingInstallment?: { installmentNumber: number; dueDate: string };
        totalKistiDueBeforeP2p: number;
        remainingAssignableTotalDue: number;
      }>;
    };
    expect(duesBody.relevantMonth).toBe('2026-05');

    const zaydDues = duesBody.members.find((m) => m.memberId === 'u-payer-kisti')!;
    expect(zaydDues.unpaidSavingMonths.map((m) => m.billingMonth)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
    ]);
    expect(zaydDues.totalSavingDueBeforeP2p).toBe(15000);
    expect(zaydDues.dueInstallments.map((i) => i.installmentNumber)).toEqual([1, 2]);
    expect(zaydDues.nextUpcomingInstallment?.installmentNumber).toBe(3);
    expect(zaydDues.totalKistiDueBeforeP2p).toBe(10000);
    expect(zaydDues.remainingAssignableTotalDue).toBe(25000);

    // 1. Assign BOTH partial contribution (1500 of 3000 for 2026-05) + partial kisti (2500 of 5000 on #1) to Borrower 1
    const assignBothRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': accountsToken,
      },
      body: JSON.stringify({
        mode: 'both',
        payerUserId: 'u-payer-kisti',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        billingMonth: '2026-05',
        savingAmount: 1500,
        installmentNumber: 1,
        installmentAmount: 2500,
      }),
    });
    expect(assignBothRes.status).toBe(201);
    const assignBothBody = (await assignBothRes.json()) as {
      assignments: P2pPaymentAssignment[];
      payerDues: { remainingAssignableTotalDue: number; openCommitments: Array<{ assignedAmount: number }> };
    };
    expect(assignBothBody.assignments).toHaveLength(2);
    expect(assignBothBody.assignments.every((a) => a.isPartial)).toBe(true);
    expect(assignBothBody.assignments[0].batchGroupId).toBeTruthy();
    expect(assignBothBody.assignments[0].batchGroupId).toBe(assignBothBody.assignments[1].batchGroupId);
    expect(assignBothBody.payerDues.remainingAssignableTotalDue).toBe(21000);

    // 2. Assign remaining partial contribution (1500) + remaining kisti #1 (2500) to SECOND borrower (Hasan)
    const assignSecondBorrowerRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': accountsToken,
      },
      body: JSON.stringify({
        mode: 'both',
        payerUserId: 'u-payer-kisti',
        targetQardHasanId: 'qard-hasan-p2p-target-2',
        relevantMonth: '2026-05',
        billingMonth: '2026-05',
        savingAmount: 1500,
        installmentNumber: 1,
        installmentAmount: 2500,
      }),
    });
    expect(assignSecondBorrowerRes.status).toBe(201);

    // 3. Reject assigning 2026-05 again (0 remaining for 2026-05)
    const overMonthRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': accountsToken,
      },
      body: JSON.stringify({
        paymentType: 'saving',
        payerUserId: 'u-payer-kisti',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        billingMonth: '2026-05',
        assignedAmount: 500,
      }),
    });
    expect(overMonthRes.status).toBe(400);

    // 4. Reject assigning future month (2026-06) or future installment (#3) ahead of relevantMonth 2026-05
    const futureMonthRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': accountsToken,
      },
      body: JSON.stringify({
        paymentType: 'saving',
        payerUserId: 'u-payer-kisti',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        billingMonth: '2026-06',
        assignedAmount: 3000,
      }),
    });
    expect(futureMonthRes.status).toBe(400);

    const futureKistiRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': accountsToken,
      },
      body: JSON.stringify({
        paymentType: 'installment',
        payerUserId: 'u-payer-kisti',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        installmentNumber: 3,
        assignedAmount: 5000,
      }),
    });
    expect(futureKistiRes.status).toBe(400);

    // 5. Reject assigning more than remaining assignable kisti on #2 (5000 max)
    const overKistiRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': accountsToken,
      },
      body: JSON.stringify({
        paymentType: 'installment',
        payerUserId: 'u-payer-kisti',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        installmentNumber: 2,
        assignedAmount: 5001,
      }),
    });
    expect(overKistiRes.status).toBe(400);
  });

  it('supports split partial P2P monthly contributions and split partial P2P kisti settlements across two borrowers', async () => {
    setupMultiBorrowerState();
    const accountsToken = signAuthToken(mockState.users[0], 'member');
    const recipient1Token = signAuthToken(mockState.users[1], 'member');
    const recipient2Token = signAuthToken(
      mockState.users.find((u) => u.id === 'u-recipient-2')!,
      'member'
    );
    const savingPayerToken = signAuthToken(mockState.users[2], 'member');
    const kistiPayerToken = signAuthToken(mockState.users[3], 'member');

    // A. Split Bilal's 2026-05 contribution (3000) into 1500 -> Borrower 1 and 1500 -> Borrower 2
    const cAssign1 = (await (
      await fetch(`${baseUrl}/api/p2p-assignments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
        body: JSON.stringify({
          paymentType: 'saving',
          payerUserId: 'u-payer-saving',
          targetQardHasanId: 'qard-hasan-p2p-target',
          relevantMonth: '2026-05',
          billingMonth: '2026-05',
          assignedAmount: 1500,
        }),
      })
    ).json()) as { assignment: P2pPaymentAssignment };
    const cAssign2 = (await (
      await fetch(`${baseUrl}/api/p2p-assignments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
        body: JSON.stringify({
          paymentType: 'saving',
          payerUserId: 'u-payer-saving',
          targetQardHasanId: 'qard-hasan-p2p-target-2',
          relevantMonth: '2026-05',
          billingMonth: '2026-05',
          assignedAmount: 1500,
        }),
      })
    ).json()) as { assignment: P2pPaymentAssignment };
    expect(cAssign1.assignment.isPartial).toBe(true);
    expect(cAssign2.assignment.isPartial).toBe(true);

    // Bilal pays first partial 1500 to Borrower 1
    const cSub1Res = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': savingPayerToken },
      body: JSON.stringify({
        billingMonths: ['2026-05'],
        amount: 1500,
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-PARTIAL-C1',
        senderAccount: '01811002233',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target',
        p2pAssignmentId: cAssign1.assignment.id,
      }),
    });
    expect(cSub1Res.status).toBe(201);
    const cSub1 = (await cSub1Res.json()) as { saving: { id: string } };

    // Bilal pays second partial 1500 to Borrower 2 (same billingMonth 2026-05 allowed up to 3000!)
    const cSub2Res = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': savingPayerToken },
      body: JSON.stringify({
        billingMonths: ['2026-05'],
        amount: 1500,
        channel: 'mfs',
        providerName: 'Nagad',
        referenceId: 'TRX-PARTIAL-C2',
        senderAccount: '01811002233',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target-2',
        p2pAssignmentId: cAssign2.assignment.id,
      }),
    });
    expect(cSub2Res.status).toBe(201);
    const cSub2 = (await cSub2Res.json()) as { saving: { id: string } };

    // Both recipients acknowledge independently
    expect(
      (
        await fetch(`${baseUrl}/api/savings/${cSub1.saving.id}/p2p-acknowledge`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-amanah-session': recipient1Token },
          body: JSON.stringify({ decision: 'acknowledge' }),
        })
      ).status
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/savings/${cSub2.saving.id}/p2p-acknowledge`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-amanah-session': recipient2Token },
          body: JSON.stringify({ decision: 'acknowledge' }),
        })
      ).status
    ).toBe(200);

    // B. Split Zayd's Installment #1 (5000) into 2000 -> Borrower 1 and 3000 -> Borrower 2
    const kAssign1 = (await (
      await fetch(`${baseUrl}/api/p2p-assignments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
        body: JSON.stringify({
          paymentType: 'installment',
          payerUserId: 'u-payer-kisti',
          targetQardHasanId: 'qard-hasan-p2p-target',
          relevantMonth: '2026-05',
          installmentNumber: 1,
          assignedAmount: 2000,
        }),
      })
    ).json()) as { assignment: P2pPaymentAssignment };
    const kAssign2 = (await (
      await fetch(`${baseUrl}/api/p2p-assignments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
        body: JSON.stringify({
          paymentType: 'installment',
          payerUserId: 'u-payer-kisti',
          targetQardHasanId: 'qard-hasan-p2p-target-2',
          relevantMonth: '2026-05',
          installmentNumber: 1,
          assignedAmount: 3000,
        }),
      })
    ).json()) as { assignment: P2pPaymentAssignment };

    // Zayd submits both partial installments
    const kSub1Res = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/1/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': kistiPayerToken },
      body: JSON.stringify({
        amount: 2000,
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-PARTIAL-K1',
        senderAccount: '01911223344',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target',
        p2pAssignmentId: kAssign1.assignment.id,
      }),
    });
    expect(kSub1Res.status).toBe(200);

    const kSub2Res = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/1/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': kistiPayerToken },
      body: JSON.stringify({
        amount: 3000,
        channel: 'mfs',
        providerName: 'Nagad',
        referenceId: 'TRX-PARTIAL-K2',
        senderAccount: '01911223344',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target-2',
        p2pAssignmentId: kAssign2.assignment.id,
      }),
    });
    expect(kSub2Res.status).toBe(200);

    const zaydInst1 = mockState.qardHasans
      .find((l) => l.id === 'qard-hasan-zayd-active')!
      .installments.find((i) => i.installmentNumber === 1)!;
    expect(zaydInst1.partialSubmissions).toHaveLength(2);
    const subId1 = zaydInst1.partialSubmissions!.find((s) => s.amount === 2000)!.id;
    const subId2 = zaydInst1.partialSubmissions!.find((s) => s.amount === 3000)!.id;

    // Recipient 1 & 2 dashboards and acknowledgement window both surface 2 incoming items (contrib + partial kisti)
    const recipient2User = mockState.users.find((u) => u.id === 'u-recipient-2')!;
    expect(countPendingP2pInstallmentAcks(mockState.qardHasans, 'u-recipient')).toBe(1);
    expect(countPendingP2pInstallmentAcks(mockState.qardHasans, 'u-recipient-2')).toBe(1);
    expect(buildDashboardOverview(mockState, mockState.users[1]).personal.pendingP2pAckCount).toBe(1);
    expect(buildDashboardOverview(mockState, recipient2User).personal.pendingP2pAckCount).toBe(1);

    const [rec1SavingsRes, rec1QardHasansRes] = await Promise.all([
      fetch(`${baseUrl}/api/savings`, { headers: { 'x-amanah-session': recipient1Token } }),
      fetch(`${baseUrl}/api/qard-hasan`, { headers: { 'x-amanah-session': recipient1Token } }),
    ]);
    const rec1Savings = ((await rec1SavingsRes.json()) as { savings: Saving[] }).savings;
    const rec1QardHasans = ((await rec1QardHasansRes.json()) as { qardHasans: QardHasanRequest[] }).qardHasans;
    const rec1AckItems = collectIncomingP2pAckItems({
      savings: rec1Savings,
      qardHasans: rec1QardHasans,
      recipientUserId: 'u-recipient',
    });
    expect(rec1AckItems).toHaveLength(1);
    expect(rec1AckItems[0]).toMatchObject({
      kind: 'installment',
      amount: 2000,
      txNo: 'TRX-PARTIAL-K1',
      submissionId: subId1,
      isPartial: true,
    });

    // Recipient 1 acknowledges their 2000 share
    const ackK1 = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/1/p2p-acknowledge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': recipient1Token },
        body: JSON.stringify({ decision: 'acknowledge', submissionId: subId1 }),
      }
    );
    expect(ackK1.status).toBe(200);
    expect(buildDashboardOverview(mockState, mockState.users[1]).personal.pendingP2pAckCount).toBe(0);
    expect(buildDashboardOverview(mockState, recipient2User).personal.pendingP2pAckCount).toBe(1);
    const instAfterFirstAck = mockState.qardHasans
      .find((l) => l.id === 'qard-hasan-zayd-active')!
      .installments.find((i) => i.installmentNumber === 1)!;
    expect(instAfterFirstAck.paidAmount).toBe(2000);
    expect(instAfterFirstAck.status).toBe('awaiting_recipient_ack');
    expect(mockState.p2pAssignments?.find((a) => a.id === kAssign1.assignment.id)?.status).toBe(
      'completed'
    );

    // Recipient 2 acknowledges their 3000 share -> installment #1 becomes paid
    const ackK2 = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/1/p2p-acknowledge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': recipient2Token },
        body: JSON.stringify({ decision: 'acknowledge', submissionId: subId2 }),
      }
    );
    expect(ackK2.status).toBe(200);
    const zaydQardHasanFinal = mockState.qardHasans.find((l) => l.id === 'qard-hasan-zayd-active')!;
    const instAfterSecondAck = zaydQardHasanFinal.installments.find((i) => i.installmentNumber === 1)!;
    expect(instAfterSecondAck.paidAmount).toBe(5000);
    expect(instAfterSecondAck.status).toBe('paid');
    expect(zaydQardHasanFinal.totalRepaid).toBe(5000);
    expect(mockState.p2pAssignments?.find((a) => a.id === kAssign2.assignment.id)?.status).toBe(
      'completed'
    );
  });

  it('blocks cancelling a P2P assignment once the payer has submitted payment, and unlocks only if disputed', async () => {
    const accountsToken = signAuthToken(mockState.users[0], 'member');
    const recipientToken = signAuthToken(mockState.users[1], 'member');
    const savingPayerToken = signAuthToken(mockState.users[2], 'member');
    const kistiPayerToken = signAuthToken(mockState.users[3], 'member');

    // A. Contribution assignment -> submitted -> cancel must fail 409 CANNOT_CANCEL_PAID
    const cAssignRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({
        paymentType: 'saving',
        payerUserId: 'u-payer-saving',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        billingMonth: '2026-05',
        assignedAmount: 3000,
      }),
    });
    expect(cAssignRes.status).toBe(201);
    const cAssign = ((await cAssignRes.json()) as { assignment: P2pPaymentAssignment }).assignment;

    const cPayRes = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': savingPayerToken },
      body: JSON.stringify({
        billingMonths: ['2026-05'],
        amount: 3000,
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-LOCK-SAVING-1',
        senderAccount: '01811002233',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target',
        p2pAssignmentId: cAssign.id,
      }),
    });
    expect(cPayRes.status).toBe(201);

    const cancelPaidSavingRes = await fetch(`${baseUrl}/api/p2p-assignments/${cAssign.id}/cancel`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({ reason: 'Should be blocked' }),
    });
    expect(cancelPaidSavingRes.status).toBe(409);
    const cancelPaidSavingBody = (await cancelPaidSavingRes.json()) as { code?: string };
    expect(cancelPaidSavingBody.code).toBe('CANNOT_CANCEL_PAID');
    expect(mockState.p2pAssignments?.find((a) => a.id === cAssign.id)?.status).toBe('submitted');

    // B. Kisti assignment -> submitted -> cancel must fail 409 CANNOT_CANCEL_PAID; after dispute it reverts to assigned and can cancel
    const kAssignRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({
        paymentType: 'installment',
        payerUserId: 'u-payer-kisti',
        payerQardHasanId: 'qard-hasan-zayd-active',
        installmentNumber: 1,
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        assignedAmount: 5000,
      }),
    });
    expect(kAssignRes.status).toBe(201);
    const kAssign = ((await kAssignRes.json()) as { assignment: P2pPaymentAssignment }).assignment;

    const kPayRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/1/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': kistiPayerToken },
      body: JSON.stringify({
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-LOCK-KISTI-1',
        senderAccount: '01911223344',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target',
        p2pAssignmentId: kAssign.id,
      }),
    });
    expect(kPayRes.status).toBe(200);

    const cancelPaidKistiRes = await fetch(`${baseUrl}/api/p2p-assignments/${kAssign.id}/cancel`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({ reason: 'Should also be blocked' }),
    });
    expect(cancelPaidKistiRes.status).toBe(409);
    const cancelPaidKistiBody = (await cancelPaidKistiRes.json()) as { code?: string };
    expect(cancelPaidKistiBody.code).toBe('CANNOT_CANCEL_PAID');

    // Recipient disputes -> status reverts to 'assigned' and non-rejected submission is cleared/rejected -> now cancellable
    const disputeRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/1/p2p-acknowledge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': recipientToken },
      body: JSON.stringify({ decision: 'dispute', note: 'Funds did not arrive' }),
    });
    expect(disputeRes.status).toBe(200);

    const cancelAfterDisputeRes = await fetch(`${baseUrl}/api/p2p-assignments/${kAssign.id}/cancel`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({ reason: 'Disputed by recipient' }),
    });
    expect(cancelAfterDisputeRes.status).toBe(200);
    expect(mockState.p2pAssignments?.find((a) => a.id === kAssign.id)?.status).toBe('cancelled');
  });

  it('caps P2P assignments and voluntary P2P payments at the borrower demanded loan amount', async () => {
    const accountsToken = signAuthToken(mockState.users[0], 'member');
    const savingPayerToken = signAuthToken(mockState.users[2], 'member');
    const kistiPayerToken = signAuthToken(mockState.users[3], 'member');

    // loan-p2p-target has demanded amount = 20000
    // 1. Assign 12000 consolidated contribution from Bilal (4 months: 2026-02..2026-05) -> 8000 remaining
    const a1Res = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({
        paymentType: 'saving',
        consolidated: true,
        payerUserId: 'u-payer-saving',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        billingMonths: ['2026-02', '2026-03', '2026-04', '2026-05'],
        assignedAmount: 12000,
      }),
    });
    expect(a1Res.status).toBe(201);

    // Check /api/p2p/targets capacity breakdown
    const targets1Res = await fetch(`${baseUrl}/api/p2p/targets`, {
      headers: { 'x-amanah-session': accountsToken },
    });
    expect(targets1Res.status).toBe(200);
    const targets1 = (await targets1Res.json()) as {
      targets: Array<{
        qardHasanId: string;
        amount: number;
        p2pOpenAssignedAmount?: number;
        p2pInFlightSubmittedAmount?: number;
        remainingAssignableAmount?: number;
      }>;
    };
    const t1 = targets1.targets.find((t) => t.qardHasanId === 'qard-hasan-p2p-target')!;
    expect(t1.p2pOpenAssignedAmount).toBe(12000);
    expect(t1.p2pInFlightSubmittedAmount).toBe(0);
    expect(t1.remainingAssignableAmount).toBe(8000);

    // 2. Trying to assign 9000 from Zayd (> 8000 remaining demand) must be rejected with 400
    const overAssignRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({
        paymentType: 'installment',
        consolidated: true,
        payerUserId: 'u-payer-kisti',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        installmentNumbers: [1, 2],
        assignedAmount: 9000,
      }),
    });
    expect(overAssignRes.status).toBe(400);

    // 3. Assign exact remaining 8000 from Zayd -> remainingAssignableAmount drops to 0
    const exactAssignRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({
        paymentType: 'installment',
        consolidated: true,
        payerUserId: 'u-payer-kisti',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        installmentNumbers: [1, 2],
        assignedAmount: 8000,
      }),
    });
    expect(exactAssignRes.status).toBe(201);

    const targets2Res = await fetch(`${baseUrl}/api/p2p/targets`, {
      headers: { 'x-amanah-session': accountsToken },
    });
    const targets2 = (await targets2Res.json()) as typeof targets1;
    const t2 = targets2.targets.find((t) => t.qardHasanId === 'qard-hasan-p2p-target')!;
    expect(t2.p2pOpenAssignedAmount).toBe(20000);
    expect(t2.remainingAssignableAmount).toBe(0);

    // 4. Unlinked voluntary P2P payment from Tariq toward loan-p2p-target is also blocked once 20000 is fully assigned
    const tariqToken = signAuthToken(mockState.users[4], 'member');
    const voluntaryOverSaving = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': tariqToken },
      body: JSON.stringify({
        billingMonths: ['2026-05'],
        amount: 3000,
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-VOL-OVER-1',
        senderAccount: '01611223344',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target',
      }),
    });
    expect(voluntaryOverSaving.status).toBe(400);

    // 5. Zayd submits his assigned 8000 -> moves from openAssigned to inFlightSubmitted, still capping at 20000 total
    const zaydAssignment = ((await exactAssignRes.json()) as { assignment: P2pPaymentAssignment }).assignment;
    const payZaydRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/submit-consolidated`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': kistiPayerToken },
      body: JSON.stringify({
        installmentNumbers: [1, 2],
        amount: 8000,
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-CAP-ZAYD-8000',
        senderAccount: '01911223344',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target',
        p2pAssignmentId: zaydAssignment.id,
      }),
    });
    expect(payZaydRes.status).toBe(200);

    const targets3Res = await fetch(`${baseUrl}/api/p2p/targets`, {
      headers: { 'x-amanah-session': savingPayerToken },
    });
    const targets3 = (await targets3Res.json()) as typeof targets1;
    const t3 = targets3.targets.find((t) => t.qardHasanId === 'qard-hasan-p2p-target')!;
    expect(t3.p2pOpenAssignedAmount).toBe(12000);
    expect(t3.p2pInFlightSubmittedAmount).toBe(8000);
    expect(t3.remainingAssignableAmount).toBe(0);
  });

  it('settles multiple due contributions and multiple due kisti via single consolidated selection, payment, and atomic recipient acknowledgement', async () => {
    const accountsToken = signAuthToken(mockState.users[0], 'member');
    const recipientToken = signAuthToken(mockState.users[1], 'member');
    const savingPayerToken = signAuthToken(mockState.users[2], 'member');
    const kistiPayerToken = signAuthToken(mockState.users[3], 'member');

    // A. Multiple due contributions (2026-04 + 2026-05) assigned as ONE consolidated directive (5000 partial across 2 months)
    const cAssignRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({
        paymentType: 'saving',
        consolidated: true,
        payerUserId: 'u-payer-saving',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        billingMonths: ['2026-04', '2026-05'],
        assignedAmount: 5000,
      }),
    });
    expect(cAssignRes.status).toBe(201);
    const cAssign = ((await cAssignRes.json()) as { assignment: P2pPaymentAssignment }).assignment;
    expect(cAssign.billingMonths).toEqual(['2026-04', '2026-05']);
    expect(cAssign.savingAllocations).toEqual([
      { billingMonth: '2026-04', amount: 3000 },
      { billingMonth: '2026-05', amount: 2000 },
    ]);
    expect(cAssign.isPartial).toBe(true);

    // Bilal settles BOTH months in a SINGLE payment submission
    const cPayRes = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': savingPayerToken },
      body: JSON.stringify({
        billingMonths: ['2026-04', '2026-05'],
        amount: 5000,
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-CONSOL-SAVING-5000',
        senderAccount: '01811002233',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target',
        p2pAssignmentId: cAssign.id,
      }),
    });
    expect(cPayRes.status).toBe(201);
    const cPayBody = (await cPayRes.json()) as { savings: Saving[] };
    expect(cPayBody.savings).toHaveLength(2);
    expect(cPayBody.savings.find((c) => c.billingMonth === '2026-04')?.amount).toBe(3000);
    expect(cPayBody.savings.find((c) => c.billingMonth === '2026-05')?.amount).toBe(2000);
    expect(cPayBody.savings[0].batchGroupId).toBeTruthy();
    expect(cPayBody.savings[0].batchGroupId).toBe(cPayBody.savings[1].batchGroupId);

    // Recipient Amina sees ONE grouped incoming item (5000 across Apr + May)
    const ackItemsBeforeC = collectIncomingP2pAckItems({
      savings: mockState.savings,
      qardHasans: mockState.qardHasans,
      recipientUserId: 'u-recipient',
    });
    expect(ackItemsBeforeC).toHaveLength(1);
    expect(ackItemsBeforeC[0].amount).toBe(5000);
    expect(ackItemsBeforeC[0].billingMonths).toEqual(['2026-04', '2026-05']);

    // Recipient acknowledges ONCE -> both month records approve atomically & single assignment completes
    const ackCRes = await fetch(
      `${baseUrl}/api/savings/${cPayBody.savings[0].id}/p2p-acknowledge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': recipientToken },
        body: JSON.stringify({ decision: 'acknowledge', note: 'Received combined transfer' }),
      }
    );
    expect(ackCRes.status).toBe(200);
    expect(mockState.savings.every((c) => c.status === 'approved')).toBe(true);
    expect(mockState.p2pAssignments?.find((a) => a.id === cAssign.id)?.status).toBe('completed');

    // B. Multiple due kisti (#1 + #2 = 10000) assigned as ONE consolidated directive (7500 partial -> FIFO #1: 5000, #2: 2500)
    const kAssignRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({
        paymentType: 'installment',
        consolidated: true,
        payerUserId: 'u-payer-kisti',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        installmentNumbers: [1, 2],
        assignedAmount: 7500,
      }),
    });
    expect(kAssignRes.status).toBe(201);
    const kAssign = ((await kAssignRes.json()) as { assignment: P2pPaymentAssignment }).assignment;
    expect(kAssign.installmentNumbers).toEqual([1, 2]);
    expect(kAssign.installmentAllocations).toEqual([
      { installmentNumber: 1, dueDate: '2026-04-10', amount: 5000 },
      { installmentNumber: 2, dueDate: '2026-05-10', amount: 2500 },
    ]);

    // Zayd settles BOTH kisti in ONE consolidated payment
    const kPayRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/submit-consolidated`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': kistiPayerToken },
      body: JSON.stringify({
        installmentNumbers: [1, 2],
        amount: 7500,
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-CONSOL-KISTI-7500',
        senderAccount: '01911223344',
        settlementChannel: 'p2p',
        p2pTargetQardHasanId: 'qard-hasan-p2p-target',
        p2pAssignmentId: kAssign.id,
      }),
    });
    expect(kPayRes.status).toBe(200);
    expect(countPendingP2pInstallmentAcks(mockState.qardHasans, 'u-recipient')).toBe(1);

    const ackItemsK = collectIncomingP2pAckItems({
      savings: [],
      qardHasans: mockState.qardHasans,
      recipientUserId: 'u-recipient',
    });
    expect(ackItemsK).toHaveLength(1);
    expect(ackItemsK[0].amount).toBe(7500);
    expect(ackItemsK[0].installmentNumbers).toEqual([1, 2]);

    // Recipient confirms ONCE -> Inst #1 paid 5000, Inst #2 partial paid 2500, loan totalRepaid = 7500, assignment completed
    const ackKRes = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/${ackItemsK[0].installmentNumber}/p2p-acknowledge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': recipientToken },
        body: JSON.stringify({
          decision: 'acknowledge',
          submissionId: ackItemsK[0].submissionId,
          note: 'Confirmed consolidated kisti',
        }),
      }
    );
    expect(ackKRes.status).toBe(200);
    const zaydQardHasan = mockState.qardHasans.find((l) => l.id === 'qard-hasan-zayd-active')!;
    const inst1 = zaydQardHasan.installments.find((i) => i.installmentNumber === 1)!;
    const inst2 = zaydQardHasan.installments.find((i) => i.installmentNumber === 2)!;
    expect(inst1.status).toBe('paid');
    expect(inst1.paidAmount).toBe(5000);
    expect(inst2.paidAmount).toBe(2500);
    expect(zaydQardHasan.totalRepaid).toBe(7500);
    expect(mockState.p2pAssignments?.find((a) => a.id === kAssign.id)?.status).toBe('completed');
    expect(mockState.qardHasans.find((l) => l.id === 'qard-hasan-p2p-target')?.p2pFundedAmount).toBe(12500);
  });

  it('routes partial assignment remainders cleanly to either a second borrower or by default to the Central Account while protecting open P2P commitments', async () => {
    setupMultiBorrowerState();
    const accountsToken = signAuthToken(mockState.users[0], 'member');
    const savingPayerToken = signAuthToken(mockState.users[2], 'member');
    const kistiPayerToken = signAuthToken(mockState.users[3], 'member');

    // 1. Accounts Committee assigns partial 1200 of Bilal's 3000 (2026-05) contribution to Borrower 1
    // Remaining 1800 is unassigned -> payable to Central Account by default (or assignable to Borrower 2)
    const partialCRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({
        paymentType: 'saving',
        payerUserId: 'u-payer-saving',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        billingMonth: '2026-05',
        assignedAmount: 1200,
      }),
    });
    expect(partialCRes.status).toBe(201);

    // Check payer-dues remainder summary reflects 1800 unassigned for 2026-05
    const duesRes = await fetch(`${baseUrl}/api/p2p-assignments/payer-dues?month=2026-05`, {
      headers: { 'x-amanah-session': accountsToken },
    });
    const duesJson = (await duesRes.json()) as {
      members: Array<{
        memberId: string;
        remainingCentralSavingPayable: number;
        unpaidSavingMonths: Array<{ billingMonth: string; remainingAssignableAmount: number }>;
      }>;
    };
    const bilalDues = duesJson.members.find((m) => m.memberId === 'u-payer-saving')!;
    expect(
      bilalDues.unpaidSavingMonths.find((m) => m.billingMonth === '2026-05')?.remainingAssignableAmount
    ).toBe(1800);

    // Bilal tries to pay 2000 of 2026-05 to Central Account (would encroach on 1200 reserved for P2P) -> blocked 409
    const overCentralCRes = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': savingPayerToken },
      body: JSON.stringify({
        billingMonths: ['2026-05'],
        amount: 2000,
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-CENT-OVER-1',
        senderAccount: '01811002233',
        settlementChannel: 'central_account',
      }),
    });
    expect(overCentralCRes.status).toBe(409);

    // Bilal pays the unassigned remainder (1800) to the Central Account -> 201 succeeds!
    const okCentralCRes = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': savingPayerToken },
      body: JSON.stringify({
        billingMonths: ['2026-05'],
        amount: 1800,
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-CENT-REM-1800',
        senderAccount: '01811002233',
        settlementChannel: 'central_account',
      }),
    });
    expect(okCentralCRes.status).toBe(201);

    // 2. Accounts Committee assigns partial 2000 of Zayd's Installment #1 (5000) to Borrower 1
    const partialKRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({
        paymentType: 'installment',
        payerUserId: 'u-payer-kisti',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        installmentNumber: 1,
        assignedAmount: 2000,
      }),
    });
    expect(partialKRes.status).toBe(201);

    // Paying 3500 to Central Account on Installment #1 (encroaches on 2000 P2P reservation) -> blocked 409
    const overCentralKRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/1/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': kistiPayerToken },
      body: JSON.stringify({
        amount: 3500,
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-CENT-KOVER-1',
        senderAccount: '01911223344',
        settlementChannel: 'central_account',
      }),
    });
    expect(overCentralKRes.status).toBe(409);

    // Paying exact unassigned remainder (3000) of #1 to Central Account -> 200 succeeds!
    const okCentralKRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/1/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': kistiPayerToken },
      body: JSON.stringify({
        amount: 3000,
        channel: 'mfs',
        providerName: 'bKash',
        referenceId: 'TRX-CENT-KREM-3000',
        senderAccount: '01911223344',
        settlementChannel: 'central_account',
      }),
    });
    expect(okCentralKRes.status).toBe(200);
  });

  it('handles P2P assignee responses: will_pay details to applicant, unable_to_pay alert to accounts desk, custom replies, and security guards', async () => {
    const accountsToken = signAuthToken(mockState.users[0], 'member');
    const recipientToken = signAuthToken(mockState.users[1], 'member');
    const payerToken = signAuthToken(mockState.users[2], 'member');
    const bystanderToken = signAuthToken(mockState.users[4], 'member');

    // Assign Bilal to pay 3000 monthly savings to Amina's loan
    const createRes = await fetch(`${baseUrl}/api/p2p-assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({
        paymentType: 'saving',
        payerUserId: 'u-payer-saving',
        targetQardHasanId: 'qard-hasan-p2p-target',
        relevantMonth: '2026-05',
        billingMonth: '2026-05',
        assignedAmount: 3000,
      }),
    });
    expect(createRes.status).toBe(201);
    const { assignment } = (await createRes.json()) as { assignment: P2pPaymentAssignment };

    // Security: bystander cannot respond to Bilal's assignment -> 403
    const forbidRes = await fetch(`${baseUrl}/api/p2p-assignments/${assignment.id}/respond`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': bystanderToken },
      body: JSON.stringify({
        responseStatus: 'will_pay',
        paymentDetails: {
          channel: 'mfs',
          providerName: 'bKash',
          senderAccount: '01700112233',
        },
      }),
    });
    expect(forbidRes.status).toBe(403);

    // Validation: invalid status -> 400
    const badStatusRes = await fetch(`${baseUrl}/api/p2p-assignments/${assignment.id}/respond`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': payerToken },
      body: JSON.stringify({ responseStatus: 'maybe' }),
    });
    expect(badStatusRes.status).toBe(400);

    // Validation: will_pay requires payment details -> 400
    const missingDetailsRes = await fetch(`${baseUrl}/api/p2p-assignments/${assignment.id}/respond`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': payerToken },
      body: JSON.stringify({ responseStatus: 'will_pay' }),
    });
    expect(missingDetailsRes.status).toBe(400);

    // Validation: bad plannedDate format -> 400
    const badDateRes = await fetch(`${baseUrl}/api/p2p-assignments/${assignment.id}/respond`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': payerToken },
      body: JSON.stringify({
        responseStatus: 'will_pay',
        paymentDetails: {
          channel: 'mfs',
          providerName: 'bKash',
          senderAccount: '01811002233',
          plannedDate: '20-05-2026',
        },
      }),
    });
    expect(badDateRes.status).toBe(400);

    // Validation: custom requires non-empty message -> 400
    const emptyCustomRes = await fetch(`${baseUrl}/api/p2p-assignments/${assignment.id}/respond`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': payerToken },
      body: JSON.stringify({ responseStatus: 'custom', message: '   ' }),
    });
    expect(emptyCustomRes.status).toBe(400);

    // 1. Bilal marks "I will pay in time inshahAllah" with payment details -> notifies applicant
    const willPayRes = await fetch(`${baseUrl}/api/p2p-assignments/${assignment.id}/respond`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': payerToken },
      body: JSON.stringify({
        responseStatus: 'will_pay',
        paymentDetails: {
          channel: 'mfs',
          providerName: 'bKash',
          senderAccount: '01811002233',
          referenceId: 'PLAN-REF-77',
          plannedDate: '2026-05-08',
          note: 'Sending after Asr inshahAllah',
        },
      }),
    });
    expect(willPayRes.status).toBe(200);
    const willPayJson = (await willPayRes.json()) as { assignment: P2pPaymentAssignment };
    expect(willPayJson.assignment.assigneeResponseStatus).toBe('will_pay');
    expect(willPayJson.assignment.assigneeNeedsReassignment).toBe(false);
    expect(willPayJson.assignment.assigneePaymentDetails?.senderAccount).toBe('01811002233');

    // Payer's original assignment notification is marked read
    const payerAssignedNotif = mockState.emailNotifications.find(
      (n) => n.type === 'p2p_payment_assigned' && n.relatedId === assignment.id
    );
    expect(payerAssignedNotif?.readByRecipient).toBe(true);

    // Borrower (applicant) receives p2p_assignment_payment_details notification with details
    const applicantNotif = mockState.emailNotifications.find(
      (n) => n.type === 'p2p_assignment_payment_details' && n.recipientUserId === 'u-recipient'
    );
    expect(applicantNotif).toBeTruthy();
    expect(applicantNotif?.body).toContain('01811002233');
    expect(applicantNotif?.body).toContain('bKash');

    // Privacy: applicant and accounts committee see payment details, bystander does NOT
    const recipientList = await fetch(`${baseUrl}/api/p2p-assignments`, {
      headers: { 'x-amanah-session': recipientToken },
    });
    const recipientJson = (await recipientList.json()) as { assignments: P2pPaymentAssignment[] };
    expect(
      recipientJson.assignments.find((a) => a.id === assignment.id)?.assigneePaymentDetails?.senderAccount
    ).toBe('01811002233');

    const bystanderList = await fetch(`${baseUrl}/api/p2p-assignments`, {
      headers: { 'x-amanah-session': bystanderToken },
    });
    const bystanderJson = (await bystanderList.json()) as { assignments: P2pPaymentAssignment[] };
    expect(bystanderJson.assignments.find((a) => a.id === assignment.id)).toBeUndefined();

    // 2. Bilal updates to "unable_to_pay" -> clears stale details & immediately notifies Accounts Desk
    const unableRes = await fetch(`${baseUrl}/api/p2p-assignments/${assignment.id}/respond`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': payerToken },
      body: JSON.stringify({ responseStatus: 'unable_to_pay' }),
    });
    expect(unableRes.status).toBe(200);
    const unableJson = (await unableRes.json()) as { assignment: P2pPaymentAssignment };
    expect(unableJson.assignment.assigneeResponseStatus).toBe('unable_to_pay');
    expect(unableJson.assignment.assigneeNeedsReassignment).toBe(true);
    expect(unableJson.assignment.assigneePaymentDetails).toBeUndefined();

    const reassignNotif = mockState.emailNotifications.find(
      (n) =>
        n.type === 'p2p_assignment_reassignment_needed' &&
        n.recipientUserId === 'u-accounts' &&
        n.subject.startsWith('P2P Reassignment Required:')
    );
    expect(reassignNotif).toBeTruthy();

    // 3. Custom message with payment details notifies applicant
    const customRes = await fetch(`${baseUrl}/api/p2p-assignments/${assignment.id}/respond`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': payerToken },
      body: JSON.stringify({
        responseStatus: 'custom',
        message: 'Will transfer tomorrow morning',
        needsReassignment: false,
        paymentDetails: {
          channel: 'bank',
          providerName: 'Islami Bank Bangladesh',
          senderAccount: '205099887766',
        },
      }),
    });
    expect(customRes.status).toBe(200);
    const customJson = (await customRes.json()) as { assignment: P2pPaymentAssignment };
    expect(customJson.assignment.assigneeResponseStatus).toBe('custom');
    expect(customJson.assignment.assigneeNeedsReassignment).toBe(false);
    expect(customJson.assignment.assigneePaymentDetails?.providerName).toBe('Islami Bank Bangladesh');

    // 4. After cancellation, responding is blocked with 409
    const cancelRes = await fetch(`${baseUrl}/api/p2p-assignments/${assignment.id}/cancel`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({ reason: 'Reassigning' }),
    });
    expect(cancelRes.status).toBe(200);

    const lockedRes = await fetch(`${baseUrl}/api/p2p-assignments/${assignment.id}/respond`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': payerToken },
      body: JSON.stringify({ responseStatus: 'unable_to_pay' }),
    });
    expect(lockedRes.status).toBe(409);
  });

  it('blocks advance future-month savings deposits while still allowing advance Qard Hasan installment payments', async () => {
    const payerToken = signAuthToken(mockState.users[2], 'member');
    const kistiPayerToken = signAuthToken(mockState.users[3], 'member');

    // 1. Future single month savings -> rejected 400
    const futureSingleRes = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': payerToken },
      body: JSON.stringify({
        billingMonth: '2099-01',
        amount: 3000,
        channel: 'mfs',
        providerName: 'bKash',
        senderAccount: '01811002233',
        referenceId: 'TRX-FUTURE-SINGLE-1',
        settlementChannel: 'central_account',
      }),
    });
    expect(futureSingleRes.status).toBe(400);
    const futureSingleJson = (await futureSingleRes.json()) as { code?: string };
    expect(futureSingleJson.code).toBe('FUTURE_BILLING_MONTHS');

    // 2. Consolidated savings including a future month -> rejected 400
    const futureMultiRes = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': payerToken },
      body: JSON.stringify({
        billingMonth: '2026-05',
        billingMonths: ['2026-05', '2099-02'],
        amount: 6000,
        channel: 'mfs',
        providerName: 'bKash',
        senderAccount: '01811002233',
        referenceId: 'TRX-FUTURE-MULTI-1',
        settlementChannel: 'central_account',
      }),
    });
    expect(futureMultiRes.status).toBe(400);
    const futureMultiJson = (await futureMultiRes.json()) as { code?: string };
    expect(futureMultiJson.code).toBe('FUTURE_BILLING_MONTHS');

    // 3. Future scheduled Qard Hasan installment (#2) -> allowed 200 in advance
    const zaydQardHasan = mockState.qardHasans.find((l) => l.id === 'qard-hasan-zayd-active')!;
    const futureInst = zaydQardHasan.installments.find((i) => i.installmentNumber === 2)!;
    futureInst.dueDate = '2099-06-15';
    futureInst.status = 'scheduled';

    const advanceKistiRes = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-zayd-active/installments/2/submit`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': kistiPayerToken },
        body: JSON.stringify({
          amount: futureInst.amount,
          channel: 'mfs',
          providerName: 'bKash',
          senderAccount: '01911223344',
          referenceId: 'TRX-ADV-KISTI-2',
          settlementChannel: 'central_account',
        }),
      }
    );
    expect(advanceKistiRes.status).toBe(200);
  });
});

