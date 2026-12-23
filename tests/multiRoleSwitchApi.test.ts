import http from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseState } from '../src/server/database.ts';
import type { CoopMeeting, QardHasanRequest, PreApprovedPhoneRecord, PublicUser } from '../src/types/cooperative.ts';
import { encryptSensitiveObject } from '../src/server/crypto.ts';

function buildMultiRoleVaultState(): DatabaseState {
  const passwordHash = bcrypt.hashSync('Password123!', 10);
  const joinedAt = '2026-01-01T00:00:00.000Z';

  return {
    fundConfig: {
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
      updatedAt: joinedAt,
      updatedBy: 'Admin',
    },
    users: [
      {
        id: 'u-multi',
        name: 'Multi Role Member',
        email: 'multi@amanah.test',
        role: 'admin',
        roles: ['admin', 'member'],
        memberCode: 'AC-101',
        status: 'active',
        joinedAt,
        phoneMasked: '••••1101',
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
      {
        id: 'u-borrower',
        name: 'Applicant Member',
        email: 'applicant@amanah.test',
        role: 'member',
        roles: ['member'],
        memberCode: 'AC-102',
        status: 'active',
        joinedAt,
        phoneMasked: '••••1102',
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
      {
        id: 'u-bank-plain',
        name: 'Second Bank Holder',
        email: 'bank2@amanah.test',
        role: 'member',
        roles: ['member'],
        memberCode: 'AC-103',
        status: 'active',
        joinedAt,
        phoneMasked: '••••1103',
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
    ],
    preApprovedPhones: [] as PreApprovedPhoneRecord[],
    savings: [
      {
        id: 'saving-pending-1',
        userId: 'u-borrower',
        memberName: 'Applicant Member',
        memberCode: 'AC-102',
        billingMonth: '2026-04',
        amount: 3000,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••••8899',
        encryptedDetails: encryptSensitiveObject({
          senderAccount: '2050123456',
          referenceId: 'TXN-8899',
        }),
        status: 'pending',
        settlementChannel: 'central_account',
        submittedAt: '2026-04-05T10:00:00.000Z',
        entryHash: 'h-saving-1',
      },
      {
        id: 'saving-p2p-1',
        userId: 'u-borrower',
        memberName: 'Applicant Member',
        memberCode: 'AC-102',
        billingMonth: '2026-05',
        amount: 2000,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••••7766',
        encryptedDetails: encryptSensitiveObject({
          senderAccount: '2050999888',
          referenceId: 'P2P-7766',
        }),
        status: 'awaiting_recipient_ack',
        settlementChannel: 'p2p',
        p2pRecipientUserId: 'u-bank-plain',
        submittedAt: '2026-04-06T10:00:00.000Z',
        entryHash: 'h-saving-p2p-1',
      },
    ],
    qardHasans: [
      {
        id: 'qard-hasan-shura-test',
        applicationId: 'APP-SHURA-1',
        borrowerId: 'u-borrower',
        borrowerName: 'Applicant Member',
        borrowerCode: 'AC-102',
        amount: 15000,
        installmentMonths: 3,
        monthlyInstallment: 5000,
        purpose: 'Medical necessity',
        urgencyLevel: 'normal',
        priorityScore: 2000,
        encryptedSensitiveNotes: encryptSensitiveObject({
          channel: 'bank',
          provider: 'Islami Bank',
          disbursementAccount: '2050123456',
        }),
        status: 'pending_shura_review',
        requestedAt: '2026-04-01T00:00:00.000Z',
        votes: [],
        requiredApprovals: 5,
        totalEligibleVoters: 5,
        shuraReviews: [],
        installments: [],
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
        entryHash: 'h-shura-1',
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
        id: 'term-active',
        termNumber: 1,
        title: 'Year 1 Committees',
        startDate: '2026-01-01',
        endDate: '2027-12-31',
        status: 'active',
        createdAt: joinedAt,
        updatedAt: joinedAt,
        createdBy: 'Admin',
        shuraMembers: [
          {
            memberId: 'u-multi',
            memberName: 'Multi Role Member',
            memberCode: 'AC-101',
            role: 'member',
            assignedAt: joinedAt,
          },
        ],
        accountsMembers: [
          {
            memberId: 'u-multi',
            memberName: 'Multi Role Member',
            memberCode: 'AC-101',
            role: 'member',
            assignedAt: joinedAt,
          },
        ],
        bankHolderMembers: [
          {
            memberId: 'u-multi',
            memberName: 'Multi Role Member',
            memberCode: 'AC-101',
            role: 'member',
            assignedAt: joinedAt,
            isSmsReceiver: true,
          },
          {
            memberId: 'u-bank-plain',
            memberName: 'Second Bank Holder',
            memberCode: 'AC-103',
            role: 'member',
            assignedAt: joinedAt,
            isSmsReceiver: false,
          },
        ],
      },
    ],
    revokedTokens: [],
  };
}

let mockState: DatabaseState = buildMultiRoleVaultState();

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
  revokeSessionTokens: async (tokens: Array<{ id: string; userId: string; expiresAt: string }>) => {
    const existing = mockState.revokedTokens || [];
    const seen = new Set(existing.map((t) => t.id));
    for (const tok of tokens) {
      if (!seen.has(tok.id)) {
        existing.push({ ...tok, revokedAt: new Date().toISOString() });
        seen.add(tok.id);
      }
    }
    mockState.revokedTokens = existing;
  },
  findRevokedTokenIds: async (ids: string[]) => {
    const revoked = new Set((mockState.revokedTokens || []).map((t) => t.id));
    const matches = new Set<string>();
    for (const id of ids) {
      if (revoked.has(id)) matches.add(id);
    }
    return matches;
  },
}));

const { apiRouter } = await import('../src/server/routes.ts');
const { signAuthToken } = await import('../src/server/auth.ts');

describe('Multi-role switching & RBAC isolation API across admin, shura_member, accounts_committee, bank_holder, sms_receiver, and member', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = express();
    app.use(express.json({ limit: '4mb' }));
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
    mockState = buildMultiRoleVaultState();
  });

  it('locks initial login session role and isolates committee/SMS receiver powers across every role switch', async () => {
    const multiUser = mockState.users[0];
    const borrowerUser = mockState.users[1];
    const secondBankHolder = mockState.users[2];

    // 1. Real password login locks initial session role on server
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: multiUser.email,
        password: 'Password123!',
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as { sessionToken: string; user: PublicUser };
    expect(loginBody.user.sessionRoleLocked).toBe(true);
    expect(loginBody.user.activeSessionRole).toBe('admin');
    expect(loginBody.user.availableSessionRoles).toEqual([
      'admin',
      'shura_member',
      'accounts_committee',
      'bank_holder',
      'member',
    ]);
    const originalAdminToken = loginBody.sessionToken;
    let currentToken = originalAdminToken;

    // 2. Switch to accounts_committee -> only isAccountsMember is true on overview; blocked from Shura & SMS-receiver-only central deposits
    const switchAccountsRes = await fetch(`${baseUrl}/api/auth/switch-role`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-amanah-session': currentToken,
      },
      body: JSON.stringify({ role: 'accounts_committee' }),
    });
    expect(switchAccountsRes.status).toBe(200);
    const accountsBody = (await switchAccountsRes.json()) as {
      sessionToken: string;
      user: PublicUser;
    };
    expect(accountsBody.user.role).toBe('member');
    expect(accountsBody.user.activeSessionRole).toBe('accounts_committee');
    expect(accountsBody.user.sessionRoleLocked).toBe(true);
    expect(accountsBody.user.availableSessionRoles).toEqual([
      'admin',
      'shura_member',
      'accounts_committee',
      'bank_holder',
      'member',
    ]);
    currentToken = accountsBody.sessionToken;

    // Replaying the pre-switch admin token must fail with 401
    const replayAdminPendingRes = await fetch(`${baseUrl}/api/admin/registrations/pending`, {
      headers: { 'x-amanah-session': originalAdminToken },
    });
    expect(replayAdminPendingRes.status).toBe(401);

    const replayAdminMeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'x-amanah-session': originalAdminToken },
    });
    expect(replayAdminMeRes.status).toBe(401);

    // Switched non-admin session must be blocked from all admin-only endpoints with 403
    const switchedAdminPendingRes = await fetch(`${baseUrl}/api/admin/registrations/pending`, {
      headers: { 'x-amanah-session': currentToken },
    });
    expect(switchedAdminPendingRes.status).toBe(403);

    const switchedSystemStatusRes = await fetch(`${baseUrl}/api/admin/system-status`, {
      headers: { 'x-amanah-session': currentToken },
    });
    expect(switchedSystemStatusRes.status).toBe(403);

    const switchedAdminConfigRes = await fetch(`${baseUrl}/api/admin/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({ monthlySavingAmount: 9999 }),
    });
    expect(switchedAdminConfigRes.status).toBe(403);

    const switchedCreateMemberRes = await fetch(`${baseUrl}/api/admin/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({ name: 'Unauthorized', email: 'unauth@example.com' }),
    });
    expect(switchedCreateMemberRes.status).toBe(403);

    const accountsOverviewRes = await fetch(`${baseUrl}/api/dashboard`, {
      headers: { 'x-amanah-session': currentToken },
    });
    expect(accountsOverviewRes.status).toBe(200);
    const accountsOverview = (await accountsOverviewRes.json()) as {
      personal: {
        isShuraMember: boolean;
        isAccountsMember: boolean;
        isBankHolderMember: boolean;
        isSmsReceiver: boolean;
        availableSessionRoles?: string[];
      };
    };
    expect(accountsOverview.personal.isAccountsMember).toBe(true);
    expect(accountsOverview.personal.isShuraMember).toBe(false);
    expect(accountsOverview.personal.isBankHolderMember).toBe(false);
    expect(accountsOverview.personal.isSmsReceiver).toBe(false);
    expect(accountsOverview.personal.availableSessionRoles).toEqual([
      'admin',
      'shura_member',
      'accounts_committee',
      'bank_holder',
      'member',
    ]);

    // Blocked on Shura review, Shura priority change, and SMS-receiver-only central contribution verification
    const blockedShuraRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-shura-test/shura-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({ decision: 'approve' }),
    });
    expect(blockedShuraRes.status).toBe(403);

    const blockedPriorityRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-shura-test/priority`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({ urgencyLevel: 'emergency' }),
    });
    expect(blockedPriorityRes.status).toBe(403);

    const blockedSavingVerifyByAccounts = await fetch(
      `${baseUrl}/api/savings/saving-pending-1/review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
        body: JSON.stringify({ decision: 'approved' }),
      }
    );
    expect(blockedSavingVerifyByAccounts.status).toBe(403);

    const blockedPollByAccounts = await fetch(`${baseUrl}/api/polls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({
        title: 'Accounts Poll Attempt',
        category: 'general',
        options: ['Yes', 'No'],
      }),
    });
    expect(blockedPollByAccounts.status).toBe(403);

    // 3. Switch to shura_member -> can sign loan, adjust priority, and call Shura-only meeting; blocked on Accounts decision
    const switchShuraRes = await fetch(`${baseUrl}/api/auth/switch-role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({ role: 'shura_member' }),
    });
    expect(switchShuraRes.status).toBe(200);
    const shuraBody = (await switchShuraRes.json()) as { sessionToken: string; user: PublicUser };
    expect(shuraBody.user.activeSessionRole).toBe('shura_member');
    currentToken = shuraBody.sessionToken;

    const allowedPriorityRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-shura-test/priority`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({ urgencyLevel: 'emergency', note: 'Urgent medical care' }),
    });
    expect(allowedPriorityRes.status).toBe(200);
    const prioritizedQardHasan = (await allowedPriorityRes.json()) as { qardHasan: QardHasanRequest };
    expect(prioritizedQardHasan.qardHasan.urgencyLevel).toBe('emergency');

    const allowedShuraRes = await fetch(`${baseUrl}/api/qard-hasan/qard-hasan-shura-test/shura-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({ decision: 'approve' }),
    });
    expect(allowedShuraRes.status).toBe(200);

    const shuraMeetingRes = await fetch(`${baseUrl}/api/meetings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({
        title: 'Shura Private Deliberation',
        scheduledFor: '2026-05-01T19:00',
        locationOrLink: 'Room 1',
        audience: 'shura_committee',
      }),
    });
    expect(shuraMeetingRes.status).toBe(201);
    const shuraMeetingBody = (await shuraMeetingRes.json()) as { meeting: CoopMeeting };
    expect(shuraMeetingBody.meeting.audience).toBe('shura_committee');

    const shuraMeetingsListRes = await fetch(`${baseUrl}/api/meetings`, {
      headers: { 'x-amanah-session': currentToken },
    });
    expect(shuraMeetingsListRes.status).toBe(200);
    const shuraMeetingsList = (await shuraMeetingsListRes.json()) as { meetings: CoopMeeting[] };
    expect(shuraMeetingsList.meetings).toHaveLength(1);

    const blockedAccountsDecision = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-shura-test/accounts-decision`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
        body: JSON.stringify({ action: 'approve_allocate' }),
      }
    );
    expect(blockedAccountsDecision.status).toBe(403);

    const allowedPollByShura = await fetch(`${baseUrl}/api/polls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({
        title: 'Shura Initiated Poll',
        category: 'policy',
        options: ['Approve', 'Decline'],
      }),
    });
    expect(allowedPollByShura.status).toBe(201);

    const adminToken = signAuthToken(multiUser, 'admin', 'admin');
    const blockedPollByAdmin = await fetch(`${baseUrl}/api/polls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': adminToken },
      body: JSON.stringify({
        title: 'Admin Poll Attempt',
        category: 'general',
        options: ['Yes', 'No'],
      }),
    });
    expect(blockedPollByAdmin.status).toBe(403);

    // 4. Switch to bank_holder (as designated SMS receiver u-multi) -> can verify central deposit, denied governance routes
    const switchBankRes = await fetch(`${baseUrl}/api/auth/switch-role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({ role: 'bank_holder' }),
    });
    expect(switchBankRes.status).toBe(200);
    const bankBody = (await switchBankRes.json()) as { sessionToken: string; user: PublicUser };
    expect(bankBody.user.activeSessionRole).toBe('bank_holder');
    currentToken = bankBody.sessionToken;

    const bankOverviewRes = await fetch(`${baseUrl}/api/dashboard`, {
      headers: { 'x-amanah-session': currentToken },
    });
    expect(bankOverviewRes.status).toBe(200);
    const bankOverview = (await bankOverviewRes.json()) as {
      personal: {
        isShuraMember: boolean;
        isAccountsMember: boolean;
        isBankHolderMember: boolean;
        isSmsReceiver: boolean;
      };
    };
    expect(bankOverview.personal.isBankHolderMember).toBe(true);
    expect(bankOverview.personal.isSmsReceiver).toBe(true);
    expect(bankOverview.personal.isShuraMember).toBe(false);
    expect(bankOverview.personal.isAccountsMember).toBe(false);

    // Bank holder only sees central cooperative account contributions (P2P transfers excluded)
    const bankSavingsRes = await fetch(`${baseUrl}/api/savings`, {
      headers: { 'x-amanah-session': currentToken },
    });
    expect(bankSavingsRes.status).toBe(200);
    const bankSavingsBody = (await bankSavingsRes.json()) as {
      savings: Array<{ id: string; settlementChannel?: string }>;
    };
    expect(bankSavingsBody.savings.map((c) => c.id)).toEqual(['saving-pending-1']);

    // SMS receiver CAN verify central contribution
    const allowedSmsVerifyRes = await fetch(
      `${baseUrl}/api/savings/saving-pending-1/review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
        body: JSON.stringify({ decision: 'approved' }),
      }
    );
    expect(allowedSmsVerifyRes.status).toBe(200);

    // Bank holder is BLOCKED from governance endpoints & Shura-only meetings
    const blockedMembersRes = await fetch(`${baseUrl}/api/admin/members`, {
      headers: { 'x-amanah-session': currentToken },
    });
    expect(blockedMembersRes.status).toBe(403);

    const blockedAuditRes = await fetch(`${baseUrl}/api/audit-logs`, {
      headers: { 'x-amanah-session': currentToken },
    });
    expect(blockedAuditRes.status).toBe(403);

    const blockedPollCreateRes = await fetch(`${baseUrl}/api/polls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({
        title: 'Unauthorized Poll',
        category: 'general',
        options: ['Yes', 'No'],
      }),
    });
    expect(blockedPollCreateRes.status).toBe(403);

    // Shura member switched to bank_holder STILL sees meetings targeting their actual Shura committee
    const bankMeetingsRes = await fetch(`${baseUrl}/api/meetings`, {
      headers: { 'x-amanah-session': currentToken },
    });
    expect(bankMeetingsRes.status).toBe(200);
    const bankMeetingsBody = (await bankMeetingsRes.json()) as { meetings: CoopMeeting[] };
    expect(bankMeetingsBody.meetings).toHaveLength(1);
    expect(bankMeetingsBody.meetings[0]?.audience).toBe('shura_committee');

    // Non-SMS-receiver Bank Account Holder cannot verify central deposits & also only sees central account deposits
    const secondBankToken = signAuthToken(secondBankHolder, 'member', 'bank_holder');
    const secondBankSavingsRes = await fetch(`${baseUrl}/api/savings`, {
      headers: { 'x-amanah-session': secondBankToken },
    });
    expect(secondBankSavingsRes.status).toBe(200);
    const secondBankSavingsBody = (await secondBankSavingsRes.json()) as {
      savings: Array<{ id: string }>;
    };
    expect(secondBankSavingsBody.savings.map((c) => c.id)).toEqual(['saving-pending-1']);

    mockState.savings[0].status = 'pending';
    const nonSmsVerifyRes = await fetch(
      `${baseUrl}/api/savings/saving-pending-1/review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': secondBankToken },
        body: JSON.stringify({ decision: 'approved' }),
      }
    );
    expect(nonSmsVerifyRes.status).toBe(403);

    // 5. Switch to plain member -> all committee flags disabled, availableSessionRoles retained, Shura meetings hidden
    const switchMemberRes = await fetch(`${baseUrl}/api/auth/switch-role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': currentToken },
      body: JSON.stringify({ role: 'member' }),
    });
    expect(switchMemberRes.status).toBe(200);
    const memberBody = (await switchMemberRes.json()) as { sessionToken: string; user: PublicUser };
    expect(memberBody.user.activeSessionRole).toBe('member');
    expect(memberBody.user.availableSessionRoles).toEqual([
      'admin',
      'shura_member',
      'accounts_committee',
      'bank_holder',
      'member',
    ]);

    const memberMeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'x-amanah-session': memberBody.sessionToken },
    });
    expect(memberMeRes.status).toBe(200);
    const memberMeBody = (await memberMeRes.json()) as { user: PublicUser };
    expect(memberMeBody.user.activeSessionRole).toBe('member');
    expect(memberMeBody.user.availableSessionRoles).toEqual([
      'admin',
      'shura_member',
      'accounts_committee',
      'bank_holder',
      'member',
    ]);

    const memberDashboardRes = await fetch(`${baseUrl}/api/dashboard`, {
      headers: { 'x-amanah-session': memberBody.sessionToken },
    });
    expect(memberDashboardRes.status).toBe(200);
    const memberDashboard = (await memberDashboardRes.json()) as {
      personal: {
        isShuraMember: boolean;
        isAccountsMember: boolean;
        isBankHolderMember: boolean;
        isSmsReceiver: boolean;
        availableSessionRoles?: string[];
      };
    };
    expect(memberDashboard.personal.isShuraMember).toBe(false);
    expect(memberDashboard.personal.isAccountsMember).toBe(false);
    expect(memberDashboard.personal.isBankHolderMember).toBe(false);
    expect(memberDashboard.personal.isSmsReceiver).toBe(false);
    expect(memberDashboard.personal.availableSessionRoles).toEqual([
      'admin',
      'shura_member',
      'accounts_committee',
      'bank_holder',
      'member',
    ]);

    // Shura member switched to plain member STILL sees meetings targeting their actual Shura committee
    const memberMeetingsRes = await fetch(`${baseUrl}/api/meetings`, {
      headers: { 'x-amanah-session': memberBody.sessionToken },
    });
    expect(memberMeetingsRes.status).toBe(200);
    const memberMeetingsBody = (await memberMeetingsRes.json()) as { meetings: CoopMeeting[] };
    expect(memberMeetingsBody.meetings).toHaveLength(1);
    expect(memberMeetingsBody.meetings[0]?.audience).toBe('shura_committee');

    const deniedSavingByMember = await fetch(
      `${baseUrl}/api/savings/saving-pending-1/review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': memberBody.sessionToken },
        body: JSON.stringify({ decision: 'approved' }),
      }
    );
    expect(deniedSavingByMember.status).toBe(403);

    // 6. Ordinary member without committee/admin rights gets 403 when trying to switch to shura_member
    //    AND cannot see Shura-only meetings
    const borrowerToken = signAuthToken(borrowerUser, 'member', 'member');
    const borrowerMeetingsRes = await fetch(`${baseUrl}/api/meetings`, {
      headers: { 'x-amanah-session': borrowerToken },
    });
    expect(borrowerMeetingsRes.status).toBe(200);
    const borrowerMeetingsBody = (await borrowerMeetingsRes.json()) as { meetings: CoopMeeting[] };
    expect(borrowerMeetingsBody.meetings).toHaveLength(0);

    const deniedSwitchRes = await fetch(`${baseUrl}/api/auth/switch-role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': borrowerToken },
      body: JSON.stringify({ role: 'shura_member' }),
    });
    expect(deniedSwitchRes.status).toBe(403);
  });

  it('enforces the Accounts return-to-Shura, Shura waitlist/cheque, and Bank Holder cheque disbursement workflow', async () => {
    const multiUser = mockState.users[0];
    const borrowerUser = mockState.users[1];
    const secondBankHolder = mockState.users[2];
    const joinedAt = '2026-04-01T00:00:00.000Z';

    // Ensure enough approved central liquidity for cheque disbursement
    mockState.savings.push({
      id: 'saving-liquidity-seed',
      userId: 'u-multi',
      memberName: 'Multi Role Member',
      memberCode: 'AC-101',
      billingMonth: '2026-04',
      amount: 50000,
      channel: 'bank',
      providerName: 'Islami Bank',
      maskedReference: '••••5000',
      encryptedDetails: encryptSensitiveObject({
        senderAccount: '2050001111',
        referenceId: 'TXN-SEED-50K',
      }),
      status: 'approved',
      settlementChannel: 'central_account',
      submittedAt: joinedAt,
      reviewedAt: joinedAt,
      reviewedBy: 'Multi Role Member',
      entryHash: 'h-saving-seed',
    });

    const qardHasanCheque: QardHasanRequest = {
      ...mockState.qardHasans[0],
      id: 'qard-hasan-cheque-flow',
      applicationId: 'APP-CHEQUE-1',
      amount: 12000,
      installmentMonths: 3,
      monthlyInstallment: 4000,
      remainingBalance: 12000,
      status: 'pending_accounts_decision',
      shuraReviews: [
        {
          memberId: 'u-multi',
          memberName: 'Multi Role Member',
          memberCode: 'AC-101',
          decision: 'approve',
          reviewedAt: joinedAt,
          round: 1,
          signatureHash: 'sig-cheque-1',
        },
      ],
    };
    const qardHasanWaitlist: QardHasanRequest = {
      ...mockState.qardHasans[0],
      id: 'qard-hasan-waitlist-flow',
      applicationId: 'APP-WAIT-1',
      amount: 9000,
      installmentMonths: 3,
      monthlyInstallment: 3000,
      remainingBalance: 9000,
      status: 'pending_accounts_decision',
      shuraReviews: [
        {
          memberId: 'u-multi',
          memberName: 'Multi Role Member',
          memberCode: 'AC-101',
          decision: 'approve',
          reviewedAt: joinedAt,
          round: 1,
          signatureHash: 'sig-waitlist-1',
        },
      ],
    };
    mockState.qardHasans.push(qardHasanCheque, qardHasanWaitlist);

    const accountsToken = signAuthToken(multiUser, 'member', 'accounts_committee');
    const shuraToken = signAuthToken(multiUser, 'member', 'shura_member');
    const plainBankToken = signAuthToken(secondBankHolder, 'member', 'bank_holder');
    const borrowerToken = signAuthToken(borrowerUser, 'member', 'member');

    // 1. Only Accounts Committee can return applications to Shura for priority re-ordering
    const shuraReturnBlocked = await fetch(`${baseUrl}/api/qard-hasan/accounts-return-to-shura`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': shuraToken },
      body: JSON.stringify({
        qardHasanIds: ['qard-hasan-cheque-flow', 'qard-hasan-waitlist-flow'],
        reason: 'Total exceeds goal',
      }),
    });
    expect(shuraReturnBlocked.status).toBe(403);

    const bankReturnBlocked = await fetch(`${baseUrl}/api/qard-hasan/accounts-return-to-shura`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': plainBankToken },
      body: JSON.stringify({
        qardHasanIds: ['qard-hasan-cheque-flow', 'qard-hasan-waitlist-flow'],
        reason: 'Total exceeds goal',
      }),
    });
    expect(bankReturnBlocked.status).toBe(403);

    const returnRes = await fetch(`${baseUrl}/api/qard-hasan/accounts-return-to-shura`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
      body: JSON.stringify({
        qardHasanIds: ['qard-hasan-cheque-flow', 'qard-hasan-waitlist-flow'],
        reason: 'Monthly demand exceeds collection target',
        totalDemand: 21000,
        collectionGoal: 15000,
      }),
    });
    expect(returnRes.status).toBe(200);
    const returnedChequeQardHasan = mockState.qardHasans.find((l) => l.id === 'qard-hasan-cheque-flow');
    const returnedWaitlistQardHasan = mockState.qardHasans.find((l) => l.id === 'qard-hasan-waitlist-flow');
    expect(returnedChequeQardHasan?.status).toBe('pending_accounts_decision');
    expect(returnedChequeQardHasan?.shuraPriorityReview?.reason).toContain('collection goal');
    expect(returnedChequeQardHasan?.shuraReviews).toHaveLength(1);
    expect(returnedWaitlistQardHasan?.shuraPriorityReview).toBeTruthy();

    // 2. Only Shura members can waitlist for next month or mark for central cheque disbursement
    const accountsShuraActionBlocked = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-waitlist-flow/shura-priority-action`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
        body: JSON.stringify({ action: 'waitlist_next_month' }),
      }
    );
    expect(accountsShuraActionBlocked.status).toBe(403);

    const bankShuraActionBlocked = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-cheque-flow/shura-priority-action`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': plainBankToken },
        body: JSON.stringify({ action: 'mark_central_cheque' }),
      }
    );
    expect(bankShuraActionBlocked.status).toBe(403);

    const waitlistRes = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-waitlist-flow/shura-priority-action`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': shuraToken },
        body: JSON.stringify({ action: 'waitlist_next_month', note: 'Move to next cycle' }),
      }
    );
    expect(waitlistRes.status).toBe(200);
    const waitlistedBody = (await waitlistRes.json()) as { qardHasan: QardHasanRequest };
    expect(waitlistedBody.qardHasan.status).toBe('deferred_next_month');

    const markChequeRes = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-cheque-flow/shura-priority-action`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': shuraToken },
        body: JSON.stringify({ action: 'mark_central_cheque', note: 'Pay via cheque from central fund' }),
      }
    );
    expect(markChequeRes.status).toBe(200);
    const markedChequeBody = (await markChequeRes.json()) as { qardHasan: QardHasanRequest };
    expect(markedChequeBody.qardHasan.status).toBe('approved_pending_disbursement');
    expect(markedChequeBody.qardHasan.centralChequeDisbursement?.status).toBe('pending_bank_entry');
    expect(markedChequeBody.qardHasan.accountsDecision?.settlementChannel).toBe('central_account');

    // 3. Only Bank Account Holders (ANY, not just SMS receiver) can enter cheque & initiate Qard Hasan
    const accountsChequeBlocked = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-cheque-flow/bank-cheque-disburse`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': accountsToken },
        body: JSON.stringify({ chequeNumber: 'CHQ-1001' }),
      }
    );
    expect(accountsChequeBlocked.status).toBe(403);

    const shuraChequeBlocked = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-cheque-flow/bank-cheque-disburse`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': shuraToken },
        body: JSON.stringify({ chequeNumber: 'CHQ-1001' }),
      }
    );
    expect(shuraChequeBlocked.status).toBe(403);

    const memberChequeBlocked = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-cheque-flow/bank-cheque-disburse`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': borrowerToken },
        body: JSON.stringify({ chequeNumber: 'CHQ-1001' }),
      }
    );
    expect(memberChequeBlocked.status).toBe(403);

    // Non-SMS-receiver Bank Account Holder succeeds in recording cheque and activating the Qard Hasan
    const bankChequeRes = await fetch(
      `${baseUrl}/api/qard-hasan/qard-hasan-cheque-flow/bank-cheque-disburse`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-amanah-session': plainBankToken },
        body: JSON.stringify({
          chequeNumber: 'CHQ-2026-0042',
          bankName: 'Islami Bank PLC',
          chequeDate: '2026-04-12',
          notes: 'Handed to borrower in person',
        }),
      }
    );
    expect(bankChequeRes.status).toBe(200);
    const disbursedBody = (await bankChequeRes.json()) as { qardHasan: QardHasanRequest };
    expect(disbursedBody.qardHasan.status).toBe('active');
    expect(disbursedBody.qardHasan.centralChequeDisbursement?.status).toBe('disbursed');
    expect(disbursedBody.qardHasan.centralChequeDisbursement?.chequeNumber).toBe('CHQ-2026-0042');
    expect(disbursedBody.qardHasan.centralChequeDisbursement?.enteredById).toBe(secondBankHolder.id);
    expect(disbursedBody.qardHasan.installments).toHaveLength(3);
  });
});

