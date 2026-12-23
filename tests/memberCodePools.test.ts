import http from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_CREATED_MEMBER_CODE_MAX,
  ADMIN_CREATED_MEMBER_CODE_MIN,
  SELF_REG_MEMBER_CODE_MAX,
  SELF_REG_MEMBER_CODE_MIN,
  generateNextAdminCreatedMemberId,
  generateNextAmanahMemberId,
} from '../src/server/activationService.ts';
import type { StoredUser, DatabaseState } from '../src/server/database.ts';
import { decryptSensitiveObject, encryptSensitiveObject } from '../src/server/crypto.ts';

function makeStoredUser(id: string, memberCode: string, role: 'admin' | 'member' = 'member'): StoredUser {
  return {
    id,
    name: `User ${id}`,
    email: `${id}@gmail.com`,
    passwordHash: 'hash',
    role,
    roles: [role],
    memberCode,
    status: 'active',
    joinedAt: '2026-01-01T00:00:00.000Z',
  };
}

function buildTestVaultState(): DatabaseState {
  const passwordHash = bcrypt.hashSync('StrongPass#2026', 10);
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
        id: 'adm-main',
        name: 'Site Administrator',
        email: 'admin.pool@gmail.com',
        role: 'admin',
        roles: ['admin'],
        memberCode: 'AC001',
        status: 'active',
        joinedAt,
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
      {
        id: 'mem-2',
        name: 'Member Two',
        email: 'member2.pool@gmail.com',
        role: 'member',
        roles: ['member'],
        memberCode: 'AC002',
        status: 'active',
        joinedAt,
        authProvider: 'password',
        passwordHash,
        tokenVersion: 0,
      },
    ],
    preApprovedPhones: [],
    savings: [],
    qardHasans: [],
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
    committeeTerms: [],
    revokedTokens: [],
  };
}

let mockState: DatabaseState = buildTestVaultState();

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
  loadFaqsOnly: async () => [],
  loadPreApprovedPhonesOnly: async () => [],
  loadNoticesOnly: async () => [],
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
const emailService = await import('../src/server/emailService.ts');

describe('Reserved Member ID pools (self-reg AC001–AC025 & admin creation AC050–AC100)', () => {
  it('defines exact inclusive numeric bounds for both pools', () => {
    expect(SELF_REG_MEMBER_CODE_MIN).toBe(1);
    expect(SELF_REG_MEMBER_CODE_MAX).toBe(25);
    expect(ADMIN_CREATED_MEMBER_CODE_MIN).toBe(50);
    expect(ADMIN_CREATED_MEMBER_CODE_MAX).toBe(100);
  });

  it('allocates admin-created Member IDs starting at AC050 through AC100 independently of AC001–AC025', () => {
    const selfRegUsers = [
      makeStoredUser('u1', 'AC001'),
      makeStoredUser('u2', 'AC002'),
      makeStoredUser('u3', 'AC025'),
      makeStoredUser('u4', 'AC999'),
    ];

    expect(generateNextAdminCreatedMemberId(selfRegUsers)).toBe('AC050');

    const withOneAdminUser = [...selfRegUsers, makeStoredUser('a1', 'AC050')];
    expect(generateNextAdminCreatedMemberId(withOneAdminUser)).toBe('AC051');

    // Fills gap in AC050–AC100 if AC100 is already occupied
    const withCeiling = [...selfRegUsers, makeStoredUser('a1', 'AC050'), makeStoredUser('a2', 'AC100')];
    expect(generateNextAdminCreatedMemberId(withCeiling)).toBe('AC051');

    // Throws when all 51 admin IDs (AC050..AC100) are exhausted
    const fullAdminPool = [
      ...selfRegUsers,
      ...Array.from({ length: 51 }, (_, i) =>
        makeStoredUser(`adm-created-${i}`, `AC${String(50 + i).padStart(3, '0')}`)
      ),
    ];
    expect(() => generateNextAdminCreatedMemberId(fullAdminPool)).toThrow(
      'ADMIN_MEMBER_CODE_EXHAUSTED'
    );
  });

  it('keeps self-registration Member IDs within AC001–AC025 even when AC050–AC100 exist', () => {
    const mixedUsers = [
      makeStoredUser('u1', 'AC001'),
      makeStoredUser('u2', 'AC-002'),
      makeStoredUser('a1', 'AC050'),
      makeStoredUser('a2', 'AC051'),
      makeStoredUser('a3', 'AC100'),
      makeStoredUser('x1', 'ADMIN-TEST', 'admin'),
    ];

    expect(generateNextAmanahMemberId(mixedUsers)).toBe('AC003');

    // Fills gaps in AC001..AC025 when AC025 is assigned
    const withGap = [...mixedUsers, makeStoredUser('u25', 'AC025')];
    expect(generateNextAmanahMemberId(withGap)).toBe('AC003');

    // Throws when all 25 self-reg slots (AC001..AC025) are exhausted
    const fullSelfRegPool = Array.from({ length: 25 }, (_, i) =>
      makeStoredUser(`sr-${i + 1}`, `AC${String(i + 1).padStart(3, '0')}`)
    );
    expect(() => generateNextAmanahMemberId(fullSelfRegPool)).toThrow(
      'SELF_REG_MEMBER_CODE_EXHAUSTED'
    );
  });

  describe('HTTP API enforcement on POST /api/admin/members and POST /api/auth/register', () => {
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
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    beforeEach(() => {
      mockState = buildTestVaultState();
    });

    const baseRegPayload = {
      name: 'Self Reg Applicant',
      password: 'StrongPassword#2026',
      fatherName: 'Md. Karim',
      motherName: 'Fatema Begum',
      gender: 'male',
      maritalStatus: 'single',
      dateOfBirth: '1994-05-12',
      referenceMemberName: 'Site Administrator',
      mobile: '01711223344',
      occupation: 'Engineer',
      companyOrganization: 'Dhaka Tech',
      nid: '1994123456789',
      presentAddress: 'Dhaka, Bangladesh',
      permanentAddress: 'Rajshahi, Bangladesh',
      primaryBankInfo: {
        bankName: 'Islami Bank Bangladesh PLC',
        branchName: 'Dhanmondi',
        accountName: 'Self Reg Applicant',
        accountNo: '20501234567890',
      },
      photoUrl: 'https://example.com/photo.png',
      nidFrontUrl: 'https://example.com/nid-front.png',
      nidBackUrl: 'https://example.com/nid-back.png',
      nominees: [
        {
          name: 'Ayesha Islam',
          dateOfBirth: '1998-03-10',
          gender: 'female',
          occupation: 'Teacher',
          relation: 'Sister',
          sharePercentage: 100,
          nidOrBirthReg: '1998123456789',
          identityDocType: 'nid',
          identityFrontUrl: 'https://example.com/nom-front.png',
          identityBackUrl: 'https://example.com/nom-back.png',
          mobile: '01811223344',
          address: 'Rajshahi, Bangladesh',
        },
      ],
    };

    it('assigns AC050, AC051 via admin creation while keeping self-reg in AC001–AC025', async () => {
      const adminToken = signAuthToken(mockState.users[0]);

      const createRes1 = await fetch(`${baseUrl}/api/admin/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': adminToken,
        },
        body: JSON.stringify({
          name: 'Admin Provisioned One',
          email: 'provisioned1@gmail.com',
          password: 'StrongPassword#2026',
          role: 'member',
          roles: ['member'],
          status: 'active',
        }),
      });
      expect(createRes1.status).toBe(201);
      const body1 = await createRes1.json();
      expect(body1.createdMemberCode).toBe('AC050');

      const createRes2 = await fetch(`${baseUrl}/api/admin/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': adminToken,
        },
        body: JSON.stringify({
          name: 'Admin Provisioned Two',
          email: 'provisioned2@gmail.com',
          password: 'StrongPassword#2026',
          role: 'member',
          roles: ['member', 'shura_member'],
          status: 'active',
        }),
      });
      expect(createRes2.status).toBe(201);
      const body2 = await createRes2.json();
      expect(body2.createdMemberCode).toBe('AC051');

      // Now submit a self-registration — it must get AC003, NOT AC052!
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...baseRegPayload,
          email: 'selfreg3@gmail.com',
        }),
      });
      expect(regRes.status).toBe(201);
      const regBody = await regRes.json();
      expect(regBody.user.memberCode).toBe('AC003');
    });

    it('returns HTTP 409 when admin pool (AC050–AC100) or self-reg pool (AC001–AC025) is exhausted', async () => {
      const adminToken = signAuthToken(mockState.users[0]);

      // Fill all 25 self-reg slots and all 51 admin slots
      mockState.users = [
        mockState.users[0],
        ...Array.from({ length: 24 }, (_, idx) =>
          makeStoredUser(`sr-${idx + 2}`, `AC${String(idx + 2).padStart(3, '0')}`)
        ),
        ...Array.from({ length: 51 }, (_, idx) =>
          makeStoredUser(`adm-pool-${idx}`, `AC${String(50 + idx).padStart(3, '0')}`)
        ),
      ];

      const pendingRes = await fetch(`${baseUrl}/api/admin/registrations/pending`, {
        headers: { 'x-amanah-session': adminToken },
      });
      expect(pendingRes.status).toBe(200);
      const pendingJson = await pendingRes.json();
      expect(pendingJson.suggestedNextMemberCode).toBeUndefined();

      const adminExhaustedRes = await fetch(`${baseUrl}/api/admin/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': adminToken,
        },
        body: JSON.stringify({
          name: 'Overflow Admin User',
          email: 'overflow.admin@gmail.com',
          password: 'StrongPassword#2026',
          role: 'member',
          roles: ['member'],
          status: 'active',
        }),
      });
      expect(adminExhaustedRes.status).toBe(409);

      const selfRegExhaustedRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...baseRegPayload,
          email: 'overflow.selfreg@gmail.com',
        }),
      });
      expect(selfRegExhaustedRes.status).toBe(409);
    });

    it('allows admin to edit Member Account ID via PATCH /api/admin/members/:id, validates format/uniqueness, and propagates across records', async () => {
      const adminToken = signAuthToken(mockState.users[0]);

      mockState.users[1].activationMeta = {
        memberCode: 'AC002',
        issuedAt: '2026-01-01T00:00:00.000Z',
        issuedById: 'adm-main',
        issuedByName: 'Site Administrator',
        emailSent: true,
        activatedAt: '2026-01-01T01:00:00.000Z',
      };
      mockState.savings.push({
        id: 'c-1',
        userId: 'mem-2',
        memberName: 'Member Two',
        memberCode: 'AC002',
        billingMonth: '2026-01',
        amount: 3000,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '****1234',
        encryptedDetails: encryptSensitiveObject({ notes: 'test' }),
        submittedAt: '2026-01-05T00:00:00.000Z',
        status: 'approved',
        entryHash: 'saving-hash-1',
      });
      mockState.qardHasans.push({
        id: 'qard-hasan-1',
        borrowerId: 'mem-2',
        borrowerName: 'Member Two',
        borrowerCode: 'AC002',
        amount: 10000,
        installmentMonths: 5,
        monthlyInstallment: 2000,
        purpose: 'Medical',
        encryptedSensitiveNotes: encryptSensitiveObject({}),
        status: 'active',
        requestedAt: '2026-01-10T00:00:00.000Z',
        votes: [],
        requiredApprovals: 2,
        totalEligibleVoters: 2,
        installments: [],
        totalRepaid: 0,
        remainingBalance: 10000,
        entryHash: 'qard-hasan-hash-1',
        eligibilitySnapshot: {
          noActiveQardHasan: true,
          noOverdueInstallments: true,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        signedApplicationJson: {
          schemaVersion: '1.0',
          fundName: 'Amanah Cooperative Society',
          applicationId: 'QH-202601-0001',
          qardHasanId: 'qard-hasan-1',
          generatedAt: '2026-01-10T00:00:00.000Z',
          status: 'active',
          applicant: {
            userId: 'mem-2',
            name: 'Member Two',
            memberCode: 'AC002',
          },
          request: {
            amount: 10000,
            currency: 'BDT',
            installmentMonths: 5,
            monthlyInstallment: 2000,
            purpose: 'Medical',
            firstInstallmentDueDate: '2026-02-10',
            requestedAt: '2026-01-10T00:00:00.000Z',
          },
          eligibilitySnapshot: {
            memberTotalSavings: 15000,
            savingsCapPct: 75,
            effectiveMaxQardHasanAmount: 11250,
            capRule: 'min(75% of own savings, 50,000)',
            noActiveQardHasan: true,
            eligible: true,
          },
          applicantSignature: {
            signedById: 'mem-2',
            signedByName: 'Member Two',
            signedByCode: 'AC002',
            authMethod: 'password',
            signedAt: '2026-01-10T00:00:00.000Z',
            statement: 'Signed digitally',
            signatureHash: 'sig-hash-1',
          },
          shuraReviewRound: 1,
          shuraReviews: [],
          shuraRequiredSignatures: 3,
          documentSha256: 'immutable-sha256-digest',
        },
      });
      mockState.p2pAssignments = [
        {
          id: 'p2p-1',
          paymentType: 'saving',
          payerUserId: 'mem-2',
          payerName: 'Member Two',
          payerCode: 'AC002',
          targetQardHasanId: 'qard-hasan-x',
          recipientUserId: 'adm-main',
          recipientName: 'Site Administrator',
          recipientCode: 'AC001',
          assignedAmount: 3000,
          status: 'assigned',
          assignedById: 'adm-main',
          assignedByName: 'Site Administrator',
          createdAt: '2026-01-11T00:00:00.000Z',
          updatedAt: '2026-01-11T00:00:00.000Z',
        },
      ];
      mockState.committeeTerms = [
        {
          id: 'term-1',
          termNumber: 1,
          title: 'Term 1',
          startDate: '2026-01-01',
          endDate: '2027-01-01',
          status: 'active',
          shuraMembers: [
            {
              memberId: 'mem-2',
              memberName: 'Member Two',
              memberCode: 'AC002',
              role: 'member',
              assignedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
          accountsMembers: [],
          bankHolderMembers: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          createdBy: 'Admin',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ];

      mockState.preApprovedPhones = [
        {
          id: 'pre-mem2',
          phone: '01722222222',
          addedByName: 'Site Administrator',
          addedAt: '2026-01-01T00:00:00.000Z',
          joinedUserId: 'mem-2',
          joinedMemberName: 'Member Two',
          joinedMemberCode: 'AC002',
          joinedAt: '2026-01-01T00:00:00.000Z',
        },
      ];
      const emailSpy = vi
        .spyOn(emailService, 'sendMemberCodeUpdatedEmail')
        .mockResolvedValue({ sent: true, messageId: 'mock-id-change-msg' });

      // Invalid format returns 400
      const invalidRes = await fetch(`${baseUrl}/api/admin/members/mem-2`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': adminToken,
        },
        body: JSON.stringify({ memberCode: 'PENDING' }),
      });
      expect(invalidRes.status).toBe(400);

      // Duplicate code returns 409
      const dupRes = await fetch(`${baseUrl}/api/admin/members/mem-2`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': adminToken,
        },
        body: JSON.stringify({ memberCode: 'ac001' }),
      });
      expect(dupRes.status).toBe(409);

      // Valid update normalizes and propagates
      const okRes = await fetch(`${baseUrl}/api/admin/members/mem-2`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-amanah-session': adminToken,
        },
        body: JSON.stringify({ memberCode: ' ac-077 ' }),
      });
      expect(okRes.status).toBe(200);
      const okBody = await okRes.json();
      const updatedMember = okBody.members.find((m: { id: string }) => m.id === 'mem-2');
      expect(updatedMember?.memberCode).toBe('AC-077');
      expect(okBody.memberCodeChanged).toBe(true);

      expect(mockState.users[1].memberCode).toBe('AC-077');
      expect(mockState.users[1].activationMeta?.memberCode).toBe('AC-077');
      expect(mockState.savings[0].memberCode).toBe('AC-077');
      expect(mockState.qardHasans[0].borrowerCode).toBe('AC-077');
      // Signed application JSON retains its immutable digest
      expect(mockState.qardHasans[0].signedApplicationJson?.documentSha256).toBe(
        'immutable-sha256-digest'
      );
      expect(mockState.p2pAssignments?.[0].payerCode).toBe('AC-077');
      expect(mockState.committeeTerms?.[0].shuraMembers[0].memberCode).toBe('AC-077');
      expect(mockState.preApprovedPhones?.[0].joinedMemberCode).toBe('AC-077');

      // Notification queued (triggers push hook) + email triggered with old -> new ID
      const idNotif = mockState.emailNotifications.find(
        (n) => n.type === 'member_code_updated' && n.recipientUserId === 'mem-2'
      );
      expect(idNotif).toBeTruthy();
      expect(idNotif?.subject).toContain('AC002');
      expect(idNotif?.subject).toContain('AC-077');
      expect(emailSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'member2.pool@gmail.com',
          previousMemberCode: 'AC002',
          newMemberCode: 'AC-077',
        })
      );
      const emailPayload = emailService.buildMemberCodeUpdatedEmailPayload({
        memberName: 'Member Two',
        previousMemberCode: 'AC002',
        newMemberCode: 'AC-077',
        adminName: 'Site Administrator',
        fundName: 'Amanah Cooperative Society',
      });
      expect(emailPayload.subject).toContain('AC002');
      expect(emailPayload.subject).toContain('AC-077');
      expect(emailPayload.html).toContain('AC-077');
      emailSpy.mockRestore();

      const decryptedAuditPayload = mockState.auditLogs[0].encryptedPayload
        ? decryptSensitiveObject<{ changes?: Record<string, unknown> }>(
            mockState.auditLogs[0].encryptedPayload
          )
        : {};
      expect(decryptedAuditPayload.changes).toMatchObject({
        memberCode: { from: 'AC002', to: 'AC-077' },
      });
    });
  });
});
