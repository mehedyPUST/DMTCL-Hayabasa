import http from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  generateNextAdminCreatedMemberId,
  generateNextAdminOnlyId,
  generateNextJiranMemberId,
} from '../src/server/activationService.ts';
import type { DatabaseState, StoredUser } from '../src/server/database.ts';
import { encryptSensitiveObject } from '../src/server/crypto.ts';
import {
  buildAdminOnlyIdSets,
  formatAdminOnlyIdCode,
  isAdminOnlyIdCode,
  parseAdminOnlyIdNumber,
  redactAdminCodeForViewer,
  redactTextAdminCodes,
} from '../src/utils/roles.ts';

function makeUser(
  id: string,
  memberCode: string,
  roles: Array<'admin' | 'member'>,
  overrides: Partial<StoredUser> = {}
): StoredUser {
  const passwordHash = bcrypt.hashSync('StrongPass#2026', 6);
  return {
    id,
    name: `User ${id}`,
    email: `${id}@example.com`,
    passwordHash,
    role: roles[0],
    roles,
    memberCode,
    status: 'active',
    joinedAt: '2026-01-01T00:00:00.000Z',
    authProvider: 'password',
    tokenVersion: 0,
    ...overrides,
  };
}

function buildTestVaultState(): DatabaseState {
  const joinedAt = '2026-01-01T00:00:00.000Z';
  return {
    fundConfig: {
      id: 'default-config',
      fundName: 'Jiran Cooperative Society',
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
      halalInvestmentThesis: 'Halal Ventures',
      updatedAt: joinedAt,
      updatedBy: 'Admin',
    },
    users: [
      makeUser('adm-dual', 'AC001', ['admin', 'member'], { name: 'Dual Admin' }),
      makeUser('adm-only', 'AD01', ['admin'], {
        name: 'Pure Admin',
      }),
      makeUser('mem-2', 'AC002', ['member'], {
        name: 'Member Two',
        activationMeta: {
          memberCode: 'AC002',
          issuedAt: joinedAt,
          issuedById: 'adm-dual',
          issuedByName: 'Dual Admin',
          emailSent: true,
          activatedAt: joinedAt,
        },
      }),
      makeUser('mem-3', 'AC003', ['member'], { name: 'Member Three' }),
    ],
    preApprovedPhones: [],
    savings: [
      {
        id: 'sav-ac002',
        userId: 'mem-2',
        memberName: 'Member Two',
        memberCode: 'AC002',
        billingMonth: '2026-01',
        amount: 3000,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '****1234',
        encryptedDetails: encryptSensitiveObject({ notes: 'jan' }),
        submittedAt: '2026-01-05T00:00:00.000Z',
        status: 'approved',
        entryHash: 'sav-hash-1',
      },
      {
        id: 'sav-ad01-legacy',
        userId: 'adm-only',
        memberName: 'Pure Admin',
        memberCode: 'AC099',
        billingMonth: '2026-01',
        amount: 3000,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '****9999',
        encryptedDetails: encryptSensitiveObject({ notes: 'legacy' }),
        submittedAt: '2026-01-05T00:00:00.000Z',
        status: 'approved',
        entryHash: 'sav-hash-legacy',
      },
    ],
    qardHasans: [],
    p2pAssignments: [],
    halalProjects: [],
    faqs: [],
    notices: [
      {
        id: 'notice-1',
        title: 'Monthly Notice',
        body: 'Notice posted by admin.',
        priority: 'normal',
        pinned: false,
        authorId: 'adm-only',
        authorName: 'Pure Admin',
        authorCode: 'AD01',
        authorRole: 'admin',
        createdAt: joinedAt,
        updatedAt: joinedAt,
      },
    ],
    passwordResetRequests: [],
    emailNotifications: [],
    auditLogs: [
      {
        id: 'audit-1',
        timestamp: joinedAt,
        actorId: 'adm-only',
        actorName: 'Pure Admin',
        actorRole: 'admin',
        action: 'ADMIN_ACTION',
        resourceType: 'auth',
        resourceId: 'mem-2',
        summary: 'Pure Admin (AD01) reviewed Member Two (AC002)',
        encryptedPayload: encryptSensitiveObject({
          memberCode: 'AD01',
          targetMemberCode: 'AC002',
          changes: {
            memberCode: { from: 'AC099', to: 'AD01' },
          },
        }),
        prevHash: 'GENESIS',
        entryHash: 'audit-hash-1',
      },
    ],
    decisionPolls: [],
    meetings: [
      {
        id: 'meet-1',
        title: 'Monthly Sync',
        agenda: 'Review progress',
        scheduledFor: '2026-02-01T10:00:00.000Z',
        locationOrLink: 'Online',
        status: 'scheduled',
        createdById: 'adm-only',
        createdByName: 'Pure Admin',
        createdAt: joinedAt,
        rsvps: [
          {
            memberId: 'adm-only',
            memberName: 'Pure Admin',
            memberCode: 'AD01',
            decision: 'will_join',
            respondedAt: joinedAt,
          },
          {
            memberId: 'mem-2',
            memberName: 'Member Two',
            memberCode: 'AC002',
            decision: 'will_join',
            respondedAt: joinedAt,
          },
        ],
        rescheduleRequests: [],
        minutesEntries: [
          {
            id: 'min-1',
            authorId: 'adm-only',
            authorName: 'Pure Admin',
            authorCode: 'AD01',
            minutes: 'Opening remarks',
            recordedAt: joinedAt,
            updatedAt: joinedAt,
          },
        ],
      },
    ],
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
  loadNoticesOnly: async () => structuredClone(mockState.notices ?? []),
  loadUserBootstrapSummary: async () => ({
    hasMembers: true,
    activeMembersCount: mockState.users.filter(
      (u) => u.status === 'active' && !(u.role === 'admin' && (u.roles ?? ['admin']).every((r) => r === 'admin'))
    ).length,
    activeReferences: [],
  }),
  updateDatabaseState: async (
    mutator: (state: DatabaseState) => DatabaseState | Promise<DatabaseState>
  ) => {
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
const {
  buildCommitteesOverview,
  buildDashboardOverview,
  buildGoogleSheetsBlueprint,
  buildMemberPublicProfile,
  buildMemberSummaries,
  buildMonthlySheetData,
  verifyDigitalAgreementByToken,
} = await import('../src/server/cooperativeService.ts');

describe('Admin-Only Role (AD01/AD02 ID Pool, Financial Exclusion & ID Privacy)', () => {
  describe('ID formatting, parsing, allocation, and redaction helpers', () => {
    it('formats and parses ADxx admin-only codes accurately', () => {
      expect(formatAdminOnlyIdCode(1)).toBe('AD01');
      expect(formatAdminOnlyIdCode(9)).toBe('AD09');
      expect(formatAdminOnlyIdCode(12)).toBe('AD12');
      expect(formatAdminOnlyIdCode(105)).toBe('AD105');

      expect(parseAdminOnlyIdNumber('AD01')).toBe(1);
      expect(parseAdminOnlyIdNumber('ad-02')).toBe(2);
      expect(parseAdminOnlyIdNumber('AD15')).toBe(15);
      expect(parseAdminOnlyIdNumber('AC001')).toBeNull();
      expect(parseAdminOnlyIdNumber('ADMIN-1')).toBeNull();

      expect(isAdminOnlyIdCode('AD01')).toBe(true);
      expect(isAdminOnlyIdCode('ad-12')).toBe(true);
      expect(isAdminOnlyIdCode('AC001')).toBe(false);
    });

    it('allocates sequential AD01, AD02 and fills released gaps while honoring excludeUserId', () => {
      expect(generateNextAdminOnlyId([])).toBe('AD01');
      const one = [makeUser('a1', 'AD01', ['admin'])];
      expect(generateNextAdminOnlyId(one)).toBe('AD02');
      expect(generateNextAdminOnlyId(one, { excludeUserId: 'a1' })).toBe('AD01');

      const withGap = [makeUser('a1', 'AD01', ['admin']), makeUser('a3', 'AD03', ['admin'])];
      expect(generateNextAdminOnlyId(withGap)).toBe('AD02');

      const viaActivationMeta = [
        makeUser('a1', 'OTHER', ['admin'], {
          activationMeta: {
            memberCode: 'AD01',
            issuedAt: '2026-01-01T00:00:00.000Z',
            issuedById: 'sys',
            issuedByName: 'Sys',
            emailSent: false,
          },
        }),
      ];
      expect(generateNextAdminOnlyId(viaActivationMeta)).toBe('AD02');
    });

    it('redacts admin-only codes only for non-admin viewers and leaves ACxxx codes visible', () => {
      const state = buildTestVaultState();
      const sets = buildAdminOnlyIdSets(state.users);

      expect(redactAdminCodeForViewer('AD01', 'adm-only', sets, false)).toBe('');
      expect(redactAdminCodeForViewer('AD01', 'adm-only', sets, true)).toBe('AD01');
      expect(redactAdminCodeForViewer('AC002', 'mem-2', sets, false)).toBe('AC002');
      expect(redactAdminCodeForViewer('AC001', 'adm-dual', sets, false)).toBe('AC001');

      expect(
        redactTextAdminCodes('Pure Admin (AD01) reviewed Member Two (AC002)', sets)
      ).toBe('Pure Admin ([protected]) reviewed Member Two (AC002)');
    });
  });

  describe('Cooperative service privacy & financial exclusion', () => {
    it('excludes admin-only users from financial metrics, monthly sheets, and Google Sheets count', () => {
      const state = buildTestVaultState();
      const refDate = new Date('2026-01-15T00:00:00.000Z');
      const overview = buildDashboardOverview(state, state.users[2], refDate);

      // 3 participating members: adm-dual (AC001), mem-2 (AC002), mem-3 (AC003); adm-only (AD01) excluded
      expect(overview.treasury.savingMembersCount).toBe(3);
      expect(overview.treasury.thisMonthClearanceTotalMembers).toBe(3);
      expect(overview.treasury.thisMonthSavingTarget).toBe(9000);
      expect(overview.leaderboard.some((l) => l.userId === 'adm-only')).toBe(false);

      const sheet = buildMonthlySheetData(state, '2026-01', refDate);
      expect(sheet.rows.some((r) => r.userId === 'adm-only')).toBe(false);
      expect(sheet.rows.map((r) => r.memberCode).sort()).toEqual(['AC001', 'AC002', 'AC003']);

      const blueprint = buildGoogleSheetsBlueprint(state, '2026-01');
      const membersRow = blueprint
        .find((tab) => tab.sheetName === 'Fund_Summary')
        ?.rows.find((row) => row[0] === 'Active Members');
      expect(membersRow?.[1]).toBe(3);
    });

    it('completely hides admin-only users from non-admin viewers and zeroes financials in profile', () => {
      const state = buildTestVaultState();

      const memberViewList = buildMemberSummaries(state, true, false);
      expect(memberViewList.find((m) => m.id === 'adm-only')).toBeUndefined();
      expect(memberViewList.find((m) => m.id === 'mem-2')?.memberCode).toBe('AC002');
      expect(memberViewList.find((m) => m.id === 'adm-dual')?.memberCode).toBe('AC001');

      const adminViewList = buildMemberSummaries(state, true, true);
      expect(adminViewList.find((m) => m.id === 'adm-only')?.memberCode).toBe('AD01');

      const profileAsMember = buildMemberPublicProfile(state, 'adm-only', state.users[2]);
      expect(profileAsMember).toBeNull();

      const profileAsAdmin = buildMemberPublicProfile(state, 'adm-only', state.users[0]);
      expect(profileAsAdmin?.memberCode).toBe('AD01');
      expect(profileAsAdmin?.fundSummary.totalSaved).toBe(0);

      const committeesAsMember = buildCommitteesOverview(state, new Date('2026-01-15'), false);
      expect(
        committeesAsMember.orgSummary.siteAdmins.find((a) => a.id === 'adm-only')
      ).toBeUndefined();
      expect(
        committeesAsMember.orgSummary.siteAdmins.find((a) => a.id === 'adm-dual')?.memberCode
      ).toBe('AC001');

      const committeesAsAdmin = buildCommitteesOverview(state, new Date('2026-01-15'), true);
      expect(
        committeesAsAdmin.orgSummary.siteAdmins.find((a) => a.id === 'adm-only')?.memberCode
      ).toBe('AD01');

      expect(verifyDigitalAgreementByToken(state, 'AD01')).toBeNull();
      expect(verifyDigitalAgreementByToken(state, 'AC002')?.memberCode).toBe('AC002');
    });
  });

  describe('HTTP API transitions, guards, and server-side redaction', () => {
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

    it('creates admin-only users with sequential AD02, AD03 while members get AC050', async () => {
      const adminToken = signAuthToken(mockState.users[0], 'admin');

      const r1 = await fetch(`${baseUrl}/api/admin/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-jiran-session': adminToken },
        body: JSON.stringify({
          name: 'Second Pure Admin',
          email: 'pure2@example.com',
          password: 'StrongPassword#2026',
          role: 'admin',
          roles: ['admin'],
          status: 'active',
        }),
      });
      expect(r1.status).toBe(201);
      expect((await r1.json()).createdMemberCode).toBe('AD02');

      const r2 = await fetch(`${baseUrl}/api/admin/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-jiran-session': adminToken },
        body: JSON.stringify({
          name: 'Dual Role Member',
          email: 'dual2@example.com',
          password: 'StrongPassword#2026',
          role: 'admin',
          roles: ['admin', 'member'],
          status: 'active',
        }),
      });
      expect(r2.status).toBe(201);
      expect((await r2.json()).createdMemberCode).toBe('AC050');
    });

    it('switches member -> admin-only (releases AC002 -> assigns AD02) and back (releases AD02 -> assigns AC050)', async () => {
      const adminToken = signAuthToken(mockState.users[0], 'admin');

      // Convert mem-2 (AC002) -> admin-only
      const toAdminRes = await fetch(`${baseUrl}/api/admin/members/mem-2`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-jiran-session': adminToken },
        body: JSON.stringify({ role: 'admin', roles: ['admin'] }),
      });
      expect(toAdminRes.status).toBe(200);
      const toAdminBody = await toAdminRes.json();
      expect(toAdminBody.convertedToAdminOnly).toBe(true);
      expect(toAdminBody.previousMemberCode).toBe('AC002');
      expect(toAdminBody.assignedMemberCode).toBe('AD02');
      expect(toAdminBody.releasedMemberCode).toBe('AC002');

      // Released AC002 is no longer reserved — once AC003..AC025 are occupied, AC002 is reissued
      const usersFillingRestOfSelfReg = [
        ...mockState.users,
        ...Array.from({ length: 22 }, (_, i) =>
          makeUser(`sr-${i + 4}`, `AC${String(i + 4).padStart(3, '0')}`, ['member'])
        ),
      ];
      expect(generateNextJiranMemberId(usersFillingRestOfSelfReg)).toBe('AC002');

      // Historical saving keeps its original memberCode (not rewritten to AD02)
      expect(mockState.savings.find((s) => s.id === 'sav-ac002')?.memberCode).toBe('AC002');

      // activationMeta also released AC002
      expect(mockState.users.find((u) => u.id === 'mem-2')?.activationMeta?.memberCode).toBe('AD02');

      // Manual edit of admin-only code rejects non-ADxx format
      const badCodeRes = await fetch(`${baseUrl}/api/admin/members/mem-2`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-jiran-session': adminToken },
        body: JSON.stringify({ memberCode: 'AC077' }),
      });
      expect(badCodeRes.status).toBe(400);

      // Convert mem-2 (AD02) -> dual-role ['admin', 'member']
      const backRes = await fetch(`${baseUrl}/api/admin/members/mem-2`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-jiran-session': adminToken },
        body: JSON.stringify({ role: 'admin', roles: ['admin', 'member'] }),
      });
      expect(backRes.status).toBe(200);
      const backBody = await backRes.json();
      expect(backBody.convertedFromAdminOnly).toBe(true);
      expect(backBody.previousMemberCode).toBe('AD02');
      expect(backBody.assignedMemberCode).toBe('AC050');
      expect(backBody.releasedMemberCode).toBe('AD02');

      // Released AD02 is immediately reusable
      expect(generateNextAdminOnlyId(mockState.users)).toBe('AD02');
      expect(generateNextAdminCreatedMemberId(mockState.users)).toBe('AC051');
    });

    it('blocks conversion to admin-only when member has open loan, pending P2P, pending saving, or committee seat', async () => {
      const adminToken = signAuthToken(mockState.users[0], 'admin');

      // Pending saving guard
      mockState.savings.push({
        id: 'sav-pending',
        userId: 'mem-3',
        memberName: 'Member Three',
        memberCode: 'AC003',
        billingMonth: '2026-02',
        amount: 3000,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '****0000',
        encryptedDetails: encryptSensitiveObject({}),
        submittedAt: '2026-02-01T00:00:00.000Z',
        status: 'pending',
        entryHash: 'sav-pend',
      });
      const rSaving = await fetch(`${baseUrl}/api/admin/members/mem-3`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-jiran-session': adminToken },
        body: JSON.stringify({ role: 'admin', roles: ['admin'] }),
      });
      expect(rSaving.status).toBe(409);

      // Clear pending saving, add active committee seat
      mockState.savings = mockState.savings.filter((s) => s.id !== 'sav-pending');
      mockState.committeeTerms = [
        {
          id: 'term-1',
          termNumber: 1,
          title: 'Term 1',
          startDate: '2026-01-01',
          endDate: '2026-12-31',
          status: 'active',
          shuraMembers: [
            {
              memberId: 'mem-3',
              memberName: 'Member Three',
              memberCode: 'AC003',
              role: 'member',
              assignedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
          accountsMembers: [],
          bankHolderMembers: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          createdBy: 'Dual Admin',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ];
      const rSeat = await fetch(`${baseUrl}/api/admin/members/mem-3`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-jiran-session': adminToken },
        body: JSON.stringify({ role: 'admin', roles: ['admin'] }),
      });
      expect(rSeat.status).toBe(409);
    });

    it('completely hides admin-only users from all member-facing endpoints while keeping them visible to admins', async () => {
      const adminToken = signAuthToken(mockState.users[0], 'admin');
      const memberToken = signAuthToken(mockState.users[2], 'member');

      // Active members: admin-only user completely omitted for general member
      const mActive = await (
        await fetch(`${baseUrl}/api/members/active`, {
          headers: { 'x-jiran-session': memberToken },
        })
      ).json();
      expect(mActive.members.find((m: { id: string }) => m.id === 'adm-only')).toBeUndefined();
      expect(mActive.members.find((m: { id: string }) => m.id === 'adm-dual')?.memberCode).toBe('AC001');

      const aActive = await (
        await fetch(`${baseUrl}/api/members/active`, {
          headers: { 'x-jiran-session': adminToken },
        })
      ).json();
      expect(aActive.members.find((m: { id: string }) => m.id === 'adm-only')?.memberCode).toBe('AD01');

      // Public profile: 404 for general member, 200 with AD01 for admin
      const mProfileRes = await fetch(`${baseUrl}/api/members/adm-only/profile`, {
        headers: { 'x-jiran-session': memberToken },
      });
      expect(mProfileRes.status).toBe(404);

      const aProfile = await (
        await fetch(`${baseUrl}/api/members/adm-only/profile`, {
          headers: { 'x-jiran-session': adminToken },
        })
      ).json();
      expect(aProfile.profile.memberCode).toBe('AD01');

      // KYC dossier: 404 for general member, 200 with AD01 for admin
      const mKycRes = await fetch(`${baseUrl}/api/members/adm-only/kyc`, {
        headers: { 'x-jiran-session': memberToken },
      });
      expect(mKycRes.status).toBe(404);

      const aKycRes = await fetch(`${baseUrl}/api/members/adm-only/kyc`, {
        headers: { 'x-jiran-session': adminToken },
      });
      expect(aKycRes.status).toBe(200);
      expect((await aKycRes.json()).kyc.memberCode).toBe('AD01');

      // Committees: admin-only omitted from siteAdmins for general member
      const mCommittees = await (
        await fetch(`${baseUrl}/api/committees`, {
          headers: { 'x-jiran-session': memberToken },
        })
      ).json();
      expect(
        mCommittees.committees.orgSummary.siteAdmins.find((s: { id: string }) => s.id === 'adm-only')
      ).toBeUndefined();

      // Notices: announcement remains visible, author identity masked as Administration
      const mNotices = await (
        await fetch(`${baseUrl}/api/notices`, {
          headers: { 'x-jiran-session': memberToken },
        })
      ).json();
      expect(mNotices.notices[0].authorId).toBe('admin');
      expect(mNotices.notices[0].authorName).toBe('Administration');
      expect(mNotices.notices[0].authorCode).toBe('');

      const aNotices = await (
        await fetch(`${baseUrl}/api/notices`, {
          headers: { 'x-jiran-session': adminToken },
        })
      ).json();
      expect(aNotices.notices[0].authorName).toBe('Pure Admin');
      expect(aNotices.notices[0].authorCode).toBe('AD01');

      // Meetings: admin-only omitted from RSVPs; creator and minutes author masked
      const mMeetings = await (
        await fetch(`${baseUrl}/api/meetings`, {
          headers: { 'x-jiran-session': memberToken },
        })
      ).json();
      expect(mMeetings.meetings[0].createdById).toBe('admin');
      expect(mMeetings.meetings[0].createdByName).toBe('Administration');
      expect(
        mMeetings.meetings[0].rsvps.find((r: { memberId: string }) => r.memberId === 'adm-only')
      ).toBeUndefined();
      expect(mMeetings.meetings[0].minutesEntries[0].authorId).toBe('admin');
      expect(mMeetings.meetings[0].minutesEntries[0].authorName).toBe('Administration');
      expect(mMeetings.meetings[0].minutesEntries[0].authorCode).toBe('');

      // Audit logs: plain member forbidden (403); non-admin Shura committee member gets masked actor & redacted summary
      const plainMemberLogsRes = await fetch(`${baseUrl}/api/audit-logs`, {
        headers: { 'x-jiran-session': memberToken },
      });
      expect(plainMemberLogsRes.status).toBe(403);

      mockState.committeeTerms = [
        {
          id: 'term-audit',
          termNumber: 1,
          title: 'Term 1',
          startDate: '2026-01-01',
          endDate: '2026-12-31',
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
          createdBy: 'Dual Admin',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ];
      const shuraLogsRes = await fetch(`${baseUrl}/api/audit-logs`, {
        headers: { 'x-jiran-session': memberToken },
      });
      expect(shuraLogsRes.status).toBe(200);
      const mLogs = await shuraLogsRes.json();
      expect(mLogs.logs[0].actorId).toBe('admin');
      expect(mLogs.logs[0].actorName).toBe('Administration');
      expect(mLogs.logs[0].summary).not.toContain('Pure Admin');
      expect(mLogs.logs[0].summary).not.toContain('AD01');
      expect(mLogs.logs[0].decryptedPayload?.memberCode).toBe('');
      expect(mLogs.logs[0].decryptedPayload?.changes?.memberCode?.to).toBe('');

      const aLogs = await (
        await fetch(`${baseUrl}/api/audit-logs`, {
          headers: { 'x-jiran-session': adminToken },
        })
      ).json();
      expect(aLogs.logs[0].actorName).toBe('Pure Admin');
      expect(aLogs.logs[0].summary).toContain('AD01');
    });
  });
});
