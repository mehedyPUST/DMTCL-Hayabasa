import http from 'node:http';
import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptSensitiveObject } from '../src/server/crypto.ts';
import type { DatabaseState } from '../src/server/database.ts';
import { computeInstallmentDueDate } from '../src/utils/format.ts';
import {
  buildQardHasanSignedDossierPdf,
  buildOfficialShuraSeatRows,
} from '../src/utils/loanDossierPdf.ts';
import {
  backfillLegacyQardHasanApplicationIds,
  generateUniqueQardHasanApplicationId,
} from '../src/server/loanWorkflowService.ts';
import type {
  CommitteeMemberSeat,
  DashboardOverview,
  QardHasanRequest,
  SignedQardHasanApplicationDocument,
} from '../src/types/cooperative.ts';

let mockState: DatabaseState;

const TEST_PASSWORD = 'MemberPass123!';
const TEST_PASSWORD_HASH = bcrypt.hashSync(TEST_PASSWORD, 4);
const TEST_PIN = '1357';
const TEST_PIN_HASH = bcrypt.hashSync(TEST_PIN, 4);

function makeSeat(
  id: string,
  name: string,
  memberCode: string,
  role: 'member' | 'admin' = 'member'
): CommitteeMemberSeat {
  return {
    memberId: id,
    memberName: name,
    memberCode,
    role,
    roles: [role],
    assignedAt: '2026-01-01T00:00:00.000Z',
  };
}

function createTestVault(): DatabaseState {
  const shuraUsers = Array.from({ length: 5 }, (_, idx) => ({
    id: `u-shura-${idx + 1}`,
    name: `Shura Member ${idx + 1}`,
    email: `shura${idx + 1}@amanahcoop.org`,
    passwordHash: TEST_PASSWORD_HASH,
    role: 'member' as const,
    memberCode: `AC-S0${idx + 1}`,
    status: 'active' as const,
    joinedAt: '2026-01-02T00:00:00.000Z',
  }));

  const acctUsers = Array.from({ length: 4 }, (_, idx) => ({
    id: `u-acct-${idx + 1}`,
    name: `Accounts Member ${idx + 1}`,
    email: `acct${idx + 1}@amanahcoop.org`,
    passwordHash: TEST_PASSWORD_HASH,
    role: 'member' as const,
    memberCode: `AC-A0${idx + 1}`,
    status: 'active' as const,
    joinedAt: '2026-01-03T00:00:00.000Z',
  }));

  return {
    users: [
      {
        id: 'u-admin',
        name: 'Amina Rahman',
        email: 'amina@amanahcoop.org',
        passwordHash: TEST_PASSWORD_HASH,
        role: 'admin',
        memberCode: 'AC-001',
        status: 'active',
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'u-member-1',
        name: 'Bilal Hasan',
        email: 'bilal@amanahcoop.org',
        passwordHash: TEST_PASSWORD_HASH,
        role: 'member',
        memberCode: 'AC-002',
        status: 'active',
        joinedAt: '2026-01-05T00:00:00.000Z',
        registeredDevices: [
          {
            deviceId: 'dev-bilal-1',
            deviceName: 'Bilal Phone',
            pinHash: TEST_PIN_HASH,
            deviceSecretHash: TEST_PIN_HASH,
            failedAttempts: 0,
            createdAt: '2026-01-06T00:00:00.000Z',
            lastUsedAt: '2026-01-06T00:00:00.000Z',
          },
        ],
      },
      {
        id: 'u-member-2',
        name: 'Fatima Zahra',
        email: 'fatima@amanahcoop.org',
        passwordHash: TEST_PASSWORD_HASH,
        role: 'member',
        memberCode: 'AC-003',
        status: 'active',
        joinedAt: '2026-01-10T00:00:00.000Z',
      },
      {
        id: 'u-manager-1',
        name: 'Tariq Karim',
        email: 'tariq@amanahcoop.org',
        passwordHash: TEST_PASSWORD_HASH,
        role: 'member',
        memberCode: 'AC-004',
        status: 'active',
        joinedAt: '2026-01-12T00:00:00.000Z',
      },
      ...shuraUsers,
      ...acctUsers,
    ],
    fundConfig: {
      id: 'default-config',
      fundName: 'Amanah',
      currency: 'BDT',
      monthlySavingAmount: 5000,
      maxQardHasanAmount: 50000,
      qardHasanSavingsCapPct: 75,
      monthlyDueDay: 10,
      maxInstallmentMonths: 12,
      voteThresholdNumerator: 2,
      voteThresholdDenominator: 3,
      maturityDate: '2029-12-31',
      halalInvestmentThesis: 'Post-maturity Halal investments.',
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'Amina Rahman',
    },
    savings: [
      {
        id: 'c-1',
        userId: 'u-member-1',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        billingMonth: '2026-01',
        amount: 70000,
        channel: 'mfs',
        providerName: 'bKash',
        maskedReference: '••••1001',
        encryptedDetails: encryptSensitiveObject({
          referenceId: 'BK1001',
          senderAccount: '01700001111',
        }),
        status: 'approved',
        submittedAt: '2026-01-10T00:00:00.000Z',
        entryHash: 'hash-c1',
      },
      {
        id: 'c-2',
        userId: 'u-member-2',
        memberName: 'Fatima Zahra',
        memberCode: 'AC-003',
        billingMonth: '2026-01',
        amount: 80000,
        channel: 'bank',
        providerName: 'Islami Bank Bangladesh',
        maskedReference: '••••2002',
        encryptedDetails: encryptSensitiveObject({
          referenceId: 'IB2002',
          senderAccount: '20500002222',
        }),
        status: 'approved',
        submittedAt: '2026-01-11T00:00:00.000Z',
        entryHash: 'hash-c2',
      },
    ],
    committeeTerms: [
      {
        id: 'term-1',
        termNumber: 1,
        title: 'First Annual Governance Committee',
        startDate: '2026-01-01',
        endDate: '2027-01-01',
        status: 'active',
        shuraMembers: shuraUsers.map((u) => makeSeat(u.id, u.name, u.memberCode)),
        accountsMembers: acctUsers.map((u) => makeSeat(u.id, u.name, u.memberCode)),
        bankHolderMembers: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        createdBy: 'Amina Rahman',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    qardHasans: [],
    halalProjects: [],
    emailNotifications: [],
    auditLogs: [],
    decisionPolls: [],
    meetings: [],
    profileChangeRequests: [],
  };
}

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
  loadNoticesOnly: async () => structuredClone(mockState.notices || []),
  loadUserBootstrapSummary: async () => {
    const active = mockState.users.filter((u) => u.status === 'active');
    return {
      hasMembers: mockState.users.length > 0,
      activeMembersCount: active.length,
      activeReferences: active.map((u) => ({ name: u.name, memberCode: u.memberCode })),
    };
  },
  updateDatabaseState: async (mutator: (state: DatabaseState) => DatabaseState | Promise<DatabaseState>) => {
    const next = await mutator(structuredClone(mockState));
    mockState = next;
    return structuredClone(mockState);
  },
  registerNotificationCommitHook: () => undefined,
  revokeSessionTokens: async (
    entries: Array<{ id: string; userId?: string; expiresAt: string }>
  ) => {
    const existing = Array.isArray(mockState.revokedTokens) ? mockState.revokedTokens : [];
    const byId = new Map(existing.map((e) => [e.id, e]));
    const nowIso = new Date().toISOString();
    for (const entry of entries) {
      byId.set(entry.id, {
        id: entry.id,
        userId: entry.userId,
        revokedAt: nowIso,
        expiresAt: entry.expiresAt,
      });
    }
    mockState.revokedTokens = Array.from(byId.values());
  },
  findRevokedTokenIds: async (tokenIds: string[]) => {
    const nowMs = Date.now();
    const revoked = new Set<string>();
    for (const entry of mockState.revokedTokens || []) {
      if (tokenIds.includes(entry.id) && Date.parse(entry.expiresAt) > nowMs) {
        revoked.add(entry.id);
      }
    }
    return revoked;
  },
}));

const { apiRouter } = await import('../src/server/routes.ts');
const { SESSION_COOKIE_NAME, signAuthToken } = await import('../src/server/auth.ts');

describe('Qard Hasan Shura & Accounts Committee Workflow Integration', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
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
    mockState = createTestVault();
  });

  function authHeaders(userId: string) {
    const user = mockState.users.find((u) => u.id === userId)!;
    const token = signAuthToken(user);
    return {
      'Content-Type': 'application/json',
      Cookie: `${SESSION_COOKIE_NAME}=${token}`,
    };
  }

  it('places a password-signed Qard Hasan application with unique Application ID, signed JSON, and 10th-of-month schedule', async () => {
    const res = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 15000.456,
        installmentMonths: 6,
        purpose: 'Urgent medical surgery support',
        emergencyContext: 'Hospital admission advance',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01711223344',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });

    expect(res.status).toBe(201);
    const data = (await res.json()) as { qardHasan: QardHasanRequest };
    expect(data.qardHasan.amount).toBe(15000.46);
    expect(data.qardHasan.installmentMonths).toBe(6);
    expect(data.qardHasan.status).toBe('pending_shura_review');
    expect(data.qardHasan.applicationId).toMatch(/^QH002-\d{2}[A-L]-001$/);
    expect(data.qardHasan.applicantSignature?.authMethod).toBe('password');
    expect(data.qardHasan.signedApplicationJson?.applicationId).toBe(data.qardHasan.applicationId);
    expect(data.qardHasan.signedApplicationJson?.documentSha256).toBeTruthy();
    expect(data.qardHasan.installments).toHaveLength(6);
    expect(data.qardHasan.installments[0].dueDate.endsWith('-10')).toBe(true);
    const scheduleSum = data.qardHasan.installments.reduce((s, item) => s + item.amount, 0);
    expect(Math.round(scheduleSum * 100) / 100).toBe(15000.46);
    expect(data.qardHasan.decryptedSensitiveNotes?.provider).toBe('bKash');
    expect(data.qardHasan.decryptedSensitiveNotes?.disbursementAccount).toBe('01711223344');
  });

  it('verifies 4-digit Mobile PIN signing and supports 25 to 36 month schedules when admin config permits', async () => {
    mockState.fundConfig.maxInstallmentMonths = 36;

    const res = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 30000,
        installmentMonths: 30,
        purpose: 'Longer family education support',
        channel: 'bank',
        provider: 'Islami Bank Bangladesh',
        disbursementAccount: '2050123456789',
        authMethod: 'pin',
        authSecret: TEST_PIN,
      }),
    });

    expect(res.status).toBe(201);
    const data = (await res.json()) as { qardHasan: QardHasanRequest };
    expect(data.qardHasan.status).toBe('pending_shura_review');
    expect(data.qardHasan.applicantSignature?.authMethod).toBe('pin');
    expect(data.qardHasan.installmentMonths).toBe(30);
    expect(data.qardHasan.installments).toHaveLength(30);
    expect(data.qardHasan.monthlyInstallment).toBe(1000);
  });

  it('allows high-amount Qard Hasan requests without requiring guarantors and queues them in Shura Committee', async () => {
    const validRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 50000,
        installmentMonths: 10,
        purpose: 'Home structural repair',
        channel: 'mfs',
        provider: 'Nagad',
        disbursementAccount: '01811223344',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });

    expect(validRes.status).toBe(201);
    const data = (await validRes.json()) as { qardHasan: QardHasanRequest };
    expect(data.qardHasan.status).toBe('pending_shura_review');
    expect('guarantors' in (data.qardHasan as unknown as Record<string, unknown>)).toBe(false);
  });

  it('rejects missing/wrong password or PIN, duplicate concurrent loans, invalid amounts, and admin loan requests', async () => {
    const adminRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-admin'),
      body: JSON.stringify({
        amount: 5000,
        installmentMonths: 3,
        purpose: 'Test',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01700000000',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });
    expect(adminRes.status).toBe(403);

    const missingSecretRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 10000,
        installmentMonths: 4,
        purpose: 'Missing secret',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01700000000',
      }),
    });
    expect(missingSecretRes.status).toBe(400);

    const wrongPasswordRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 10000,
        installmentMonths: 4,
        purpose: 'Wrong password',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01700000000',
        authMethod: 'password',
        authSecret: 'WrongPassword!',
      }),
    });
    expect(wrongPasswordRes.status).toBe(401);

    const wrongPinRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 10000,
        installmentMonths: 4,
        purpose: 'Wrong pin',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01700000000',
        authMethod: 'pin',
        authSecret: '9999',
      }),
    });
    expect(wrongPinRes.status).toBe(401);

    const lowAmountRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 50,
        installmentMonths: 3,
        purpose: 'Too small',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01700000000',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });
    expect(lowAmountRes.status).toBe(400);

    const firstRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 10000,
        installmentMonths: 4,
        purpose: 'First valid loan',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01700000000',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });
    expect(firstRes.status).toBe(201);

    const secondRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 5000,
        installmentMonths: 2,
        purpose: 'Second concurrent loan',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01700000000',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });
    expect(secondRes.status).toBe(400);
  });

  it('surfaces submitted application immediately in borrower overview and all Shura Committee dashboards', async () => {
    const createRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 20000,
        installmentMonths: 5,
        purpose: 'Medical diagnostic checkup',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01711223344',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });
    expect(createRes.status).toBe(201);
    const { qardHasan } = (await createRes.json()) as { qardHasan: QardHasanRequest };

    const memberOvRes = await fetch(`${baseUrl}/api/dashboard`, {
      headers: authHeaders('u-member-1'),
    });
    expect(memberOvRes.status).toBe(200);
    expect(memberOvRes.headers.get('cache-control')).toContain('no-store');
    const memberOv = (await memberOvRes.json()) as DashboardOverview;
    expect(memberOv.personal.eligibility.noActiveQardHasan).toBe(false);
    expect(memberOv.personal.eligibility.activeQardHasanId).toBe(qardHasan.id);
    expect(memberOv.personal.eligibility.activeApplicationId).toBe(qardHasan.applicationId);
    expect(memberOv.personal.eligibility.activeApplicationId).toMatch(/^QH002-\d{2}[A-L]-001$/);
    expect(memberOv.treasury.pendingShuraReviewCount).toBe(1);

    const borrowerQardHasansRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      headers: authHeaders('u-member-1'),
    });
    expect(borrowerQardHasansRes.status).toBe(200);
    const borrowerQardHasansData = (await borrowerQardHasansRes.json()) as { qardHasans: QardHasanRequest[] };
    expect(
      borrowerQardHasansData.qardHasans.some(
        (l) => l.id === qardHasan.id && l.borrowerId === 'u-member-1' && l.status === 'pending_shura_review'
      )
    ).toBe(true);

    // Every active Shura Committee member sees the pending request on their dashboard
    const shuraOvRes = await fetch(`${baseUrl}/api/dashboard`, {
      headers: authHeaders('u-shura-1'),
    });
    expect(shuraOvRes.status).toBe(200);
    const shuraOv = (await shuraOvRes.json()) as DashboardOverview;
    expect(shuraOv.personal.isShuraMember).toBe(true);
    expect(shuraOv.personal.pendingMyShuraSignatureCount).toBe(1);

    const shuraQardHasansRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      headers: authHeaders('u-shura-5'),
    });
    expect(shuraQardHasansRes.status).toBe(200);
    const shuraQardHasansData = (await shuraQardHasansRes.json()) as { qardHasans: QardHasanRequest[] };
    expect(
      shuraQardHasansData.qardHasans.some((l) => l.id === qardHasan.id && l.status === 'pending_shura_review')
    ).toBe(true);
  });

  it('enforces the min(75% own savings, 50,000) borrowing cap and 10-month ceiling', async () => {
    mockState.fundConfig.maxQardHasanAmount = 75000;
    mockState.fundConfig.maxInstallmentMonths = 10;
    mockState.fundConfig.qardHasanSavingsCapPct = 75;
    mockState.savings[0].amount = 60000; // 75% = 45,000 (< 50,000)

    const overSavingsCapRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 48000,
        installmentMonths: 8,
        purpose: 'Exceeds 75% savings limit',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01711223344',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });
    expect(overSavingsCapRes.status).toBe(400);

    const withinCapRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 45000,
        installmentMonths: 10,
        purpose: 'Within 75% savings limit',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01711223344',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });
    expect(withinCapRes.status).toBe(201);

    // Even if member has 100,000 savings (75% = 75,000), hard ceiling remains 50,000
    mockState.qardHasans = [];
    mockState.savings[0].amount = 100000;

    const overHardCapRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 55000,
        installmentMonths: 10,
        purpose: 'Exceeds 50,000 ceiling',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01711223344',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });
    expect(overHardCapRes.status).toBe(400);
  });

  it('requires a reason on Shura decline, blocks Accounts handover, returns to applicant, and supports PIN re-submission', async () => {
    const createRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 25000,
        installmentMonths: 5,
        purpose: 'Small business inventory support',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01711223344',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });
    expect(createRes.status).toBe(201);
    const { qardHasan } = (await createRes.json()) as { qardHasan: QardHasanRequest };

    // Shura #1 approves first -> peer/applicant only see count, never voter identity
    const approve1Res = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/shura-review`, {
      method: 'POST',
      headers: authHeaders('u-shura-1'),
      body: JSON.stringify({ decision: 'approve' }),
    });
    expect(approve1Res.status).toBe(200);

    const peerQardHasansRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      headers: authHeaders('u-shura-2'),
    });
    const peerQardHasansBody = (await peerQardHasansRes.json()) as { qardHasans: QardHasanRequest[] };
    const peerView = peerQardHasansBody.qardHasans.find((l) => l.id === qardHasan.id)!;
    expect(peerView.shuraVotesCount).toBe(1);
    expect(peerView.hasCurrentUserShuraReviewed).toBe(false);
    expect(peerView.shuraReviews?.some((r) => r.memberId === 'u-shura-1')).toBe(false);
    expect(peerView.shuraReviews?.every((r) => r.memberCode === 'CONFIDENTIAL')).toBe(true);

    // Shura #2 attempts decline without reason -> rejected (400)
    const emptyDeclineRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/shura-review`, {
      method: 'POST',
      headers: authHeaders('u-shura-2'),
      body: JSON.stringify({ decision: 'decline', reason: '' }),
    });
    expect(emptyDeclineRes.status).toBe(400);

    // Shura #2 declines with mandatory reason -> returns to applicant anonymously, NOT forwarded to Accounts
    const declineRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/shura-review`, {
      method: 'POST',
      headers: authHeaders('u-shura-2'),
      body: JSON.stringify({
        decision: 'decline',
        reason: 'Please attach invoice estimate and clarify repayment plan.',
      }),
    });
    expect(declineRes.status).toBe(200);
    const declinedData = (await declineRes.json()) as { qardHasan: QardHasanRequest };
    expect(declinedData.qardHasan.status).toBe('shura_declined');
    expect(declinedData.qardHasan.shuraDeclineSummary?.declinedById).toBe('shura-confidential');
    expect(declinedData.qardHasan.shuraDeclineSummary?.declinedByName).toBe('Shura Committee');
    expect(declinedData.qardHasan.shuraDeclineSummary?.declinedByCode).toBe('SHURA');
    expect(declinedData.qardHasan.shuraDeclineSummary?.reason).toContain('invoice estimate');

    // Borrower received declined notification with reason and NO decliner identity; Accounts got NO handover
    const declineNotification = mockState.emailNotifications.find(
      (n) =>
        n.recipientUserId === 'u-member-1' &&
        n.type === 'qard_hasan_shura_declined' &&
        n.relatedId === qardHasan.id
    );
    expect(declineNotification).toBeDefined();
    expect(declineNotification?.body).toContain('invoice estimate');
    expect(declineNotification?.body).not.toContain('Shura Member 2');
    expect(declineNotification?.body).not.toContain('AC-S02');
    expect(
      mockState.emailNotifications.some((n) => n.type === 'qard_hasan_accounts_handover')
    ).toBe(false);

    // Audit logs must also hide Shura voter & decliner identities
    const auditRes = await fetch(`${baseUrl}/api/audit-logs`, {
      headers: authHeaders('u-shura-3'),
    });
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as {
      logs: Array<{ action: string; actorId: string; actorName: string; summary: string }>;
    };
    const shuraLogs = auditBody.logs.filter(
      (l) => l.action === 'QARD_HASAN_SHURA_SIGNED' || l.action === 'QARD_HASAN_SHURA_DECLINED'
    );
    expect(shuraLogs.length).toBeGreaterThanOrEqual(2);
    for (const log of shuraLogs) {
      expect(log.actorId).toBe('shura-confidential');
      expect(log.actorName).toBe('Shura Committee (Confidential)');
      expect(log.summary).not.toContain('Shura Member 1');
      expect(log.summary).not.toContain('Shura Member 2');
    }

    // Accounts Committee cannot disburse a Shura-declined application
    const blockedDisburseRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/accounts-disburse`, {
      method: 'POST',
      headers: authHeaders('u-acct-1'),
      body: JSON.stringify({
        channel: 'mfs',
        provider: 'bKash',
        transactionNumber: 'TRX-BLOCKED-1',
      }),
    });
    expect(blockedDisburseRes.status).toBe(409);

    // Another member cannot resubmit someone else's loan
    const forbiddenResubmitRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/resubmit`, {
      method: 'POST',
      headers: authHeaders('u-member-2'),
      body: JSON.stringify({
        amount: 20000,
        installmentMonths: 5,
        purpose: 'Hijack attempt',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01711223344',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });
    expect(forbiddenResubmitRes.status).toBe(403);

    // Applicant revises & re-submits using 4-digit PIN
    const resubmitRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/resubmit`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 20000,
        installmentMonths: 4,
        purpose: 'Small business inventory support with vendor invoice attached',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01711223344',
        resubmissionNote: 'Reduced amount to 20,000 and clarified 4-month plan.',
        authMethod: 'pin',
        authSecret: TEST_PIN,
      }),
    });
    expect(resubmitRes.status).toBe(200);
    const resubmitted = (await resubmitRes.json()) as { qardHasan: QardHasanRequest };
    expect(resubmitted.qardHasan.status).toBe('pending_shura_review');
    expect(resubmitted.qardHasan.amount).toBe(20000);
    expect(resubmitted.qardHasan.shuraReviewRound).toBe(2);
    expect(resubmitted.qardHasan.shuraReviews).toHaveLength(0);
    expect(resubmitted.qardHasan.shuraReviewHistory).toHaveLength(2);
    expect(resubmitted.qardHasan.shuraDeclineSummary).toBeUndefined();
    expect(resubmitted.qardHasan.applicantSignature?.authMethod).toBe('pin');
  });

  it('completes 5-of-5 Shura signatures with before/after applicant push notifications, then Bank/MFS disbursement adjusts Available Balance without altering Total Balance and sets 1st installment to 10th of next month', async () => {
    const createRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 20000,
        installmentMonths: 5,
        purpose: 'Medical treatment and pharmacy support',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01711223344',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });
    expect(createRes.status).toBe(201);
    const { qardHasan } = (await createRes.json()) as { qardHasan: QardHasanRequest };

    // Non-Shura member blocked from Shura signing
    const nonShuraRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/shura-review`, {
      method: 'POST',
      headers: authHeaders('u-acct-1'),
      body: JSON.stringify({ decision: 'approve' }),
    });
    expect(nonShuraRes.status).toBe(403);

    // First 4 Shura members sign
    for (const shuraId of ['u-shura-1', 'u-shura-2', 'u-shura-3', 'u-shura-4']) {
      const signRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/shura-review`, {
        method: 'POST',
        headers: authHeaders(shuraId),
        body: JSON.stringify({ decision: 'approve' }),
      });
      expect(signRes.status).toBe(200);
      const partial = (await signRes.json()) as { qardHasan: QardHasanRequest };
      expect(partial.qardHasan.status).toBe('pending_shura_review');
    }

    // 5th Shura member signs -> advances to Accounts Committee & emits before + after applicant notifications
    const fifthSignRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/shura-review`, {
      method: 'POST',
      headers: authHeaders('u-shura-5'),
      body: JSON.stringify({ decision: 'approve' }),
    });
    expect(fifthSignRes.status).toBe(200);
    const handedOver = (await fifthSignRes.json()) as { qardHasan: QardHasanRequest };
    expect(handedOver.qardHasan.status).toBe('approved_pending_disbursement');
    expect(handedOver.qardHasan.shuraReviews).toHaveLength(5);

    // queueEmailNotification prepends (newest-first), so handover is inserted after all_signed (lower index)
    const borrowerNotifications = mockState.emailNotifications.filter(
      (n) => n.recipientUserId === 'u-member-1' && n.relatedId === qardHasan.id
    );
    const allSignedIdx = borrowerNotifications.findIndex((n) => n.type === 'qard_hasan_shura_all_signed');
    const handoverIdx = borrowerNotifications.findIndex((n) => n.type === 'qard_hasan_accounts_handover');
    expect(handoverIdx).toBeGreaterThanOrEqual(0);
    expect(allSignedIdx).toBeGreaterThan(handoverIdx);

    // Accounts Committee members also notified
    for (const acctId of ['u-acct-1', 'u-acct-2', 'u-acct-3', 'u-acct-4']) {
      expect(
        mockState.emailNotifications.some(
          (n) =>
            n.recipientUserId === acctId &&
            n.type === 'qard_hasan_accounts_handover' &&
            n.relatedId === qardHasan.id
        )
      ).toBe(true);
    }

    // Non-Accounts member blocked from disbursing
    const nonAcctDisburseRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/accounts-disburse`, {
      method: 'POST',
      headers: authHeaders('u-shura-1'),
      body: JSON.stringify({
        channel: 'mfs',
        provider: 'bKash',
        transactionNumber: 'TXN-UNAUTHORIZED',
      }),
    });
    expect(nonAcctDisburseRes.status).toBe(403);

    // Missing transaction reference rejected
    const missingTrxRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/accounts-disburse`, {
      method: 'POST',
      headers: authHeaders('u-acct-1'),
      body: JSON.stringify({
        channel: 'mfs',
        provider: 'bKash',
        transactionNumber: '',
      }),
    });
    expect(missingTrxRes.status).toBe(400);

    // Accounts Committee disburses via MFS bKash
    const disburseRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/accounts-disburse`, {
      method: 'POST',
      headers: authHeaders('u-acct-1'),
      body: JSON.stringify({
        channel: 'mfs',
        provider: 'bKash',
        transactionNumber: 'TRX-BKASH-998877',
      }),
    });
    expect(disburseRes.status).toBe(200);
    const disbursed = (await disburseRes.json()) as { qardHasan: QardHasanRequest };
    expect(disbursed.qardHasan.status).toBe('active');
    expect(disbursed.qardHasan.accountsDisbursement?.disbursedById).toBe('u-acct-1');
    expect(disbursed.qardHasan.accountsDisbursement?.transactionNumber).toBe('TRX-BKASH-998877');

    // First installment is strictly the 10th of the next month relative to disbursement
    const expectedFirstDue = computeInstallmentDueDate(disbursed.qardHasan.disbursedAt!, 1, 10);
    expect(expectedFirstDue.endsWith('-10')).toBe(true);
    expect(disbursed.qardHasan.installments[0].dueDate).toBe(expectedFirstDue);

    // Total Balance (150,000) stays unchanged while Available Balance drops by 20,000 -> 130,000
    const ovAfterRes = await fetch(`${baseUrl}/api/dashboard`, {
      headers: authHeaders('u-member-1'),
    });
    expect(ovAfterRes.status).toBe(200);
    const ovAfter = (await ovAfterRes.json()) as DashboardOverview;
    expect(ovAfter.treasury.totalSavingsPool).toBe(150000);
    expect(ovAfter.treasury.availableLiquidity).toBe(130000);

    // Signed JSON dossier endpoint returns full signatures and denies unrelated general member
    const forbiddenDocRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/signed-document`, {
      headers: authHeaders('u-member-2'),
    });
    expect(forbiddenDocRes.status).toBe(403);

    const docRes = await fetch(`${baseUrl}/api/qard-hasan/${qardHasan.id}/signed-document`, {
      headers: authHeaders('u-member-1'),
    });
    expect(docRes.status).toBe(200);
    const docData = (await docRes.json()) as { document: SignedQardHasanApplicationDocument };
    expect(docData.document.applicationId).toBe(qardHasan.applicationId);
    expect(docData.document.applicantSignature.signedById).toBe('u-member-1');
    expect(docData.document.shuraReviews).toHaveLength(5);
    expect(docData.document.accountsDisbursement?.transactionNumber).toBe('TRX-BKASH-998877');
    expect(docData.document.documentSha256).toBeTruthy();
  });

  it('revokes session token and clears cookies completely on POST /api/auth/logout', async () => {
    const member = mockState.users.find((u) => u.id === 'u-member-1')!;
    const activeToken = signAuthToken(member);

    // Token works before sign-out
    const beforeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${activeToken}`,
        'X-Amanah-Session': activeToken,
      },
    });
    expect(beforeRes.status).toBe(200);
    expect(beforeRes.headers.get('cache-control')).toContain('no-store');

    // Sign out
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=${activeToken}`,
        'X-Amanah-Session': activeToken,
      },
      body: JSON.stringify({ sessionToken: activeToken }),
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('cache-control')).toContain('no-store');
    const setCookies = logoutRes.headers.getSetCookie?.() || [];
    expect(setCookies.length).toBeGreaterThanOrEqual(3);
    expect(
      setCookies.some(
        (c) =>
          c.startsWith(`${SESSION_COOKIE_NAME}=;`) &&
          (c.includes('Expires=Thu, 01 Jan 1970 00:00:00 GMT') || c.includes('Max-Age=0'))
      )
    ).toBe(true);

    // Replaying the signed-out token via Cookie or X-Amanah-Session must return 401
    const replayCookieRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${activeToken}` },
    });
    expect(replayCookieRes.status).toBe(401);

    const replayHeaderRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'X-Amanah-Session': activeToken },
    });
    expect(replayHeaderRes.status).toBe(401);

    // A fresh login issues a distinct jti that authenticates cleanly
    const freshToken = signAuthToken(member);
    const freshRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'X-Amanah-Session': freshToken },
    });
    expect(freshRes.status).toBe(200);
  });

  it('strictly enforces 5-of-5 Shura signatures even when fewer than 5 Shura seats exist and blocks Accounts handover on a single decline after 4 approvals', async () => {
    // Scenario A: Only 4 Shura Committee seats exist -> still requires 5 of 5 signatures
    mockState.committeeTerms![0].shuraMembers = mockState.committeeTerms![0].shuraMembers.slice(0, 4);

    const createRes = await fetch(`${baseUrl}/api/qard-hasan`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        amount: 15000,
        installmentMonths: 5,
        purpose: 'Tuition fee bridge support',
        channel: 'mfs',
        provider: 'bKash',
        disbursementAccount: '01711223344',
        authMethod: 'password',
        authSecret: TEST_PASSWORD,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { qardHasan: QardHasanRequest };
    expect(created.qardHasan.shuraRequiredSignatures).toBe(5);

    for (const shuraId of ['u-shura-1', 'u-shura-2', 'u-shura-3', 'u-shura-4']) {
      const signRes = await fetch(`${baseUrl}/api/qard-hasan/${created.qardHasan.id}/shura-review`, {
        method: 'POST',
        headers: authHeaders(shuraId),
        body: JSON.stringify({ decision: 'approve' }),
      });
      expect(signRes.status).toBe(200);
      const partial = (await signRes.json()) as { qardHasan: QardHasanRequest };
      expect(partial.qardHasan.status).toBe('pending_shura_review');
      expect(partial.qardHasan.shuraRequiredSignatures).toBe(5);
    }

    // Accounts Committee decision/disbursement must be blocked while only 4/5 have signed
    const blockedDecisionRes = await fetch(`${baseUrl}/api/qard-hasan/${created.qardHasan.id}/accounts-decision`, {
      method: 'POST',
      headers: authHeaders('u-acct-1'),
      body: JSON.stringify({
        action: 'approve_allocate',
        settlementChannel: 'central_account',
        fundingSource: 'monthly_savings',
      }),
    });
    expect(blockedDecisionRes.status).toBe(409);

    // Scenario B: Restore 5th Shura seat; even after 4 approvals, 1 decline declines the application
    mockState.committeeTerms![0].shuraMembers.push(
      makeSeat('u-shura-5', 'Shura Member 5', 'AC-S05')
    );

    const fifthDeclineRes = await fetch(`${baseUrl}/api/qard-hasan/${created.qardHasan.id}/shura-review`, {
      method: 'POST',
      headers: authHeaders('u-shura-5'),
      body: JSON.stringify({
        decision: 'decline',
        reason: 'Supporting university tuition invoice is missing.',
      }),
    });
    expect(fifthDeclineRes.status).toBe(200);
    const declined = (await fifthDeclineRes.json()) as { qardHasan: QardHasanRequest };
    expect(declined.qardHasan.status).toBe('shura_declined');
    expect(declined.qardHasan.shuraDeclineSummary?.declinedById).toBe('shura-confidential');
    expect(declined.qardHasan.shuraDeclineSummary?.declinedByName).toBe('Shura Committee');
    expect(declined.qardHasan.shuraReviews).toHaveLength(5);

    // Accounts Committee remains blocked after the 1 decline
    const blockedDisburseRes = await fetch(`${baseUrl}/api/qard-hasan/${created.qardHasan.id}/accounts-disburse`, {
      method: 'POST',
      headers: authHeaders('u-acct-1'),
      body: JSON.stringify({
        channel: 'mfs',
        provider: 'bKash',
        transactionNumber: 'TRX-BLOCKED-AFTER-4-PLUS-1',
      }),
    });
    expect(blockedDisburseRes.status).toBe(409);

    // Official signed document & PDF generation work for declined and approved states without exposing decliner identity
    const docRes = await fetch(`${baseUrl}/api/qard-hasan/${created.qardHasan.id}/signed-document`, {
      headers: authHeaders('u-member-1'),
    });
    expect(docRes.status).toBe(200);
    const { document } = (await docRes.json()) as { document: SignedQardHasanApplicationDocument };
    expect(document.shuraRequiredSignatures).toBe(5);
    expect(document.shuraDeclineSummary?.declinedById).toBe('shura-confidential');
    expect(document.shuraDeclineSummary?.declinedByName).toBe('Shura Committee');
    expect(document.shuraAssignedMembers).toBeUndefined();
    expect(document.shuraReviews.every((r) => r.memberCode === 'CONFIDENTIAL')).toBe(true);
    expect(document.installments).toHaveLength(5);

    const seatRows = buildOfficialShuraSeatRows(document, declined.qardHasan);
    expect(seatRows).toHaveLength(5);
    expect(seatRows.every((r) => r.memberCode === 'CONFIDENTIAL')).toBe(true);
    expect(seatRows.filter((r) => r.status === 'approve')).toHaveLength(4);
    expect(seatRows.filter((r) => r.status === 'decline')).toHaveLength(1);

    // Non-borrower cannot appeal or dismiss
    const blockedAppeal = await fetch(`${baseUrl}/api/qard-hasan/${created.qardHasan.id}/appeal`, {
      method: 'POST',
      headers: authHeaders('u-member-2'),
      body: JSON.stringify({ appealNote: 'Unauthorized appeal attempt' }),
    });
    expect(blockedAppeal.status).toBe(403);

    const blockedDismiss = await fetch(`${baseUrl}/api/qard-hasan/${created.qardHasan.id}/acknowledge-dismiss`, {
      method: 'POST',
      headers: authHeaders('u-member-2'),
    });
    expect(blockedDismiss.status).toBe(403);

    // Applicant appeals for reconsideration -> Round 2 pending_shura_review with appealNote preserved
    const appealRes = await fetch(`${baseUrl}/api/qard-hasan/${created.qardHasan.id}/appeal`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({
        appealNote: 'University tuition invoice is now ready for verification.',
      }),
    });
    expect(appealRes.status).toBe(200);
    const appealed = (await appealRes.json()) as { qardHasan: QardHasanRequest };
    expect(appealed.qardHasan.status).toBe('pending_shura_review');
    expect(appealed.qardHasan.shuraReviewRound).toBe(2);
    expect(appealed.qardHasan.appealNote).toContain('tuition invoice');
    expect(appealed.qardHasan.applicantDeclineResponse).toBe('appealed');

    // Second decline -> applicant acknowledges & dismisses -> closed as rejected
    const secondDeclineRes = await fetch(`${baseUrl}/api/qard-hasan/${created.qardHasan.id}/shura-review`, {
      method: 'POST',
      headers: authHeaders('u-shura-1'),
      body: JSON.stringify({
        decision: 'decline',
        reason: 'Please reapply next semester with updated fee slip.',
      }),
    });
    expect(secondDeclineRes.status).toBe(200);

    const dismissRes = await fetch(`${baseUrl}/api/qard-hasan/${created.qardHasan.id}/acknowledge-dismiss`, {
      method: 'POST',
      headers: authHeaders('u-member-1'),
      body: JSON.stringify({ note: 'Understood, will reapply next month.' }),
    });
    expect(dismissRes.status).toBe(200);
    const dismissed = (await dismissRes.json()) as { qardHasan: QardHasanRequest };
    expect(dismissed.qardHasan.status).toBe('rejected');
    expect(dismissed.qardHasan.applicantDeclineResponse).toBe('acknowledged_dismissed');

    const { pdf, filename, totalPages } = await buildQardHasanSignedDossierPdf({
      qardHasan: declined.qardHasan,
      docData: document,
      fundName: 'Amanah',
    });
    expect(totalPages).toBeGreaterThanOrEqual(1);
    expect(filename.endsWith('.pdf')).toBe(true);
    const bytes = new Uint8Array(pdf.output('arraybuffer'));
    const header = Buffer.from(bytes.slice(0, 5)).toString('ascii');
    expect(header).toBe('%PDF-');
  });

  it('generates Qard Hasan application IDs in QH{memberNumber}-{YY}{MonthLetter}-{serial} format with cumulative project serial', () => {
    const dec2026 = new Date('2026-12-15T10:00:00.000Z');
    const jan2027 = new Date('2027-01-10T10:00:00.000Z');

    const first = generateUniqueQardHasanApplicationId([], dec2026, {
      memberCode: 'AC001',
      projectStartDate: '2026-01-01',
    });
    expect(first).toBe('QH001-26L-001');

    const existingWithPreProject = [
      {
        id: 'legacy-2025-1',
        applicationId: 'APP-QH-OLD',
        requestedAt: '2025-11-01T00:00:00.000Z',
      },
      {
        id: 'qh-2026-001',
        applicationId: 'QH001-26L-001',
        requestedAt: '2026-12-15T10:00:00.000Z',
      },
    ] as QardHasanRequest[];

    const second = generateUniqueQardHasanApplicationId(existingWithPreProject, dec2026, {
      memberCode: 'AC-002',
      projectStartDate: '2026-01-01',
    });
    expect(second).toBe('QH002-26L-002');

    const thirdNextYear = generateUniqueQardHasanApplicationId(
      [
        ...existingWithPreProject,
        {
          id: 'qh-2026-002',
          applicationId: second,
          requestedAt: '2026-12-20T10:00:00.000Z',
        } as QardHasanRequest,
      ],
      jan2027,
      {
        memberCode: 'AC001',
        projectStartDate: '2026-01-01',
      }
    );
    expect(thirdNextYear).toBe('QH001-27A-003');

    // Keeps serial continuity when older QH{serial}Y{YYYY}M{MM}{code} records exist
    const afterLegacyQh = generateUniqueQardHasanApplicationId(
      [
        {
          id: 'qh-old-fmt',
          applicationId: 'QH007Y2026M12AC005',
          requestedAt: '2026-12-15T10:00:00.000Z',
        } as QardHasanRequest,
      ],
      dec2026,
      {
        memberCode: 'AC003',
        projectStartDate: '2026-01-01',
      }
    );
    expect(afterLegacyQh).toBe('QH003-26L-008');
  });

  it('backfills legacy or missing loan application IDs while preserving valid QH and custom fixture IDs', () => {
    const users = [
      { id: 'u1', memberCode: 'AC-001' },
      { id: 'u2', memberCode: 'AC-002' },
    ];
    const qardHasans = [
      {
        id: 'qh-2026-003',
        borrowerId: 'u1',
        borrowerCode: 'AC-001',
        applicationId: 'APP-QH-20261210-ABC123',
        requestedAt: '2026-12-10T10:00:00.000Z',
        signedApplicationJson: {
          applicationId: 'APP-QH-20261210-ABC123',
          qardHasanId: 'qh-2026-003',
        } as SignedQardHasanApplicationDocument,
      },
      {
        id: 'qh-2026-001',
        borrowerId: 'u1',
        borrowerCode: 'AC-001',
        applicationId: 'QH001Y2026M12AC001',
        requestedAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'qh-2026-002',
        borrowerId: 'u2',
        borrowerCode: 'AC-002',
        requestedAt: '2026-12-05T10:00:00.000Z',
      },
      {
        id: 'qard-hasan-fixture-1',
        borrowerId: 'u2',
        borrowerCode: 'AC-002',
        applicationId: 'APP-QH-P2P-1',
        requestedAt: '2026-12-06T10:00:00.000Z',
      },
    ] as QardHasanRequest[];

    const migrated = backfillLegacyQardHasanApplicationIds(qardHasans, users, '2026-01-01');
    expect(migrated[1].applicationId).toBe('QH001Y2026M12AC001');
    expect(migrated[2].applicationId).toMatch(/^QH002-26L-\d{3}$/);
    expect(migrated[0].applicationId).toMatch(/^QH001-26L-\d{3}$/);
    expect(migrated[0].applicationId).not.toBe(migrated[2].applicationId);
    expect(migrated[0].signedApplicationJson?.applicationId).toBe(migrated[0].applicationId);
    expect(migrated[3].applicationId).toBe('APP-QH-P2P-1');
  });
});
