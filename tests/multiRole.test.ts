import { describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { sanitizeUser, signAuthToken } from '../src/server/auth.ts';
import { evaluateQardHasanEligibility } from '../src/server/cooperativeService.ts';
import type { StoredUser, DatabaseState } from '../src/server/database.ts';
import { getEffectiveMemberCommitteeAccess } from '../src/server/loanWorkflowService.ts';
import {
  ALL_SESSION_ROLES,
  isAdminOnlyUser,
  normalizeUserRoles,
  resolveAvailableSessionRoles,
  resolveEffectiveActiveSessionRole,
  resolveEffectiveSessionRole,
  sanitizeRoleArray,
  sessionRoleToBaseRole,
  userHasRole,
} from '../src/utils/roles.ts';

function makeUser(overrides: Partial<StoredUser> = {}): StoredUser {
  return {
    id: 'user-multi-1',
    name: 'Nadia Rahman',
    email: 'nadia@example.com',
    passwordHash: 'hashed-secret',
    role: 'admin',
    roles: ['admin', 'member'],
    memberCode: 'AC010',
    status: 'active',
    joinedAt: '2026-01-15T00:00:00.000Z',
    ...overrides,
  };
}

function makeMinimalVault(users: StoredUser[]): DatabaseState {
  return {
    users,
    fundConfig: {
      id: 'default',
      fundName: 'Amanah Shariah Cooperative (VISION-36)',
      currency: 'BDT',
      monthlySavingAmount: 5000,
      maxQardHasanAmount: 50000,
      maxInstallmentMonths: 10,
      voteThresholdNumerator: 2,
      voteThresholdDenominator: 3,
      maturityDate: '2036-12-31',
      projectStartDate: '2026-01-01',
      halalInvestmentThesis: 'Real economy halal ventures',
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'user-admin-only',
    },
    savings: [],
    qardHasans: [],
    halalProjects: [],
    emailNotifications: [],
    auditLogs: [],
  };
}

describe('Multi-role utilities & session role resolution', () => {
  it('coerces legacy manager role to member and deduplicates/sorts multi-role arrays', () => {
    expect(normalizeUserRoles('manager')).toEqual(['member']);
    expect(normalizeUserRoles('member', ['member', 'admin', 'invalid' as never, 'member'])).toEqual([
      'admin',
      'member',
    ]);
    expect(sanitizeRoleArray(['member', 'manager', 'admin', 'superuser'])).toEqual([
      'admin',
      'member',
    ]);
    expect(normalizeUserRoles(undefined, [])).toEqual(['member']);
  });

  it('never escalates to a role absent from granted roles', () => {
    const granted = ['admin', 'member'] as const;
    expect(resolveEffectiveSessionRole(granted, 'member', 'admin')).toBe('member');
    expect(resolveEffectiveSessionRole(granted, 'manager', 'admin')).toBe('member');
    expect(resolveEffectiveSessionRole(['member'], 'admin', 'member')).toBe('member');
    expect(resolveEffectiveSessionRole(['admin', 'member'], 'admin', 'member')).toBe('admin');
  });

  it('distinguishes pure admin governance accounts from dual-role members', () => {
    const pureAdmin = makeUser({ id: 'pure-admin', role: 'admin', roles: ['admin'] });
    const dualAdminMember = makeUser({ id: 'dual-1', role: 'admin', roles: ['admin', 'member'] });
    const legacyManager = makeUser({ id: 'dual-2', role: 'manager' as never, roles: ['admin', 'manager' as never] });

    expect(isAdminOnlyUser(pureAdmin)).toBe(true);
    expect(isAdminOnlyUser(dualAdminMember)).toBe(false);
    expect(isAdminOnlyUser(legacyManager)).toBe(false);

    expect(userHasRole(dualAdminMember, 'admin')).toBe(true);
    expect(userHasRole(dualAdminMember, 'member')).toBe(true);
    expect(userHasRole(legacyManager, 'member')).toBe(true);
  });
});

describe('Session tokens, sanitization, and cooperative business logic', () => {
  it('sanitizes PublicUser with the active session role while exposing all granted roles', () => {
    const user = makeUser({
      role: 'admin',
      roles: ['admin', 'member'],
      mobileOverviewIcons: {
        services: ['site-settings', 'committee-desk', 'meetings'],
        more: ['site-activity', 'pay-monthly-savings'],
      },
    });

    const asAdmin = sanitizeUser(user, 'admin');
    expect(asAdmin.role).toBe('admin');
    expect(asAdmin.roles).toEqual(['admin', 'member']);
    expect(asAdmin.mobileOverviewIcons?.services).toContain('site-settings');
    expect(asAdmin.mobileOverviewIcons?.services).toContain('committee-desk');

    const asMember = sanitizeUser(user, 'member');
    expect(asMember.role).toBe('member');
    expect(asMember.roles).toEqual(['admin', 'member']);
    expect(asMember.mobileOverviewIcons?.services).not.toContain('site-settings');
    expect(asMember.mobileOverviewIcons?.services).not.toContain('committee-desk');
    expect(asMember.mobileOverviewIcons?.services).toContain('meetings');
    expect(asMember.mobileOverviewIcons?.more).not.toContain('site-activity');
    expect(asMember.mobileOverviewIcons?.more).toContain('pay-monthly-savings');

    // Attempted privilege escalation falls back to granted primary role
    const tampered = sanitizeUser(makeUser({ role: 'member', roles: ['member'] }), 'admin');
    expect(tampered.role).toBe('member');
    expect(tampered.roles).toEqual(['member']);
  });

  it('embeds the selected activeRole claim in signed session JWTs and coerces legacy manager', () => {
    const user = makeUser({ role: 'admin', roles: ['admin', 'member'] });
    const adminToken = signAuthToken(user, 'admin');
    const decodedAdmin = jwt.decode(adminToken) as { sub?: string; role?: string; activeRole?: string } | null;
    expect(decodedAdmin?.sub).toBe(user.id);
    expect(decodedAdmin?.role).toBe('admin');
    expect(decodedAdmin?.activeRole).toBe('admin');

    const legacyToken = signAuthToken(user, 'manager' as never);
    const decodedLegacy = jwt.decode(legacyToken) as { role?: string; activeRole?: string } | null;
    expect(decodedLegacy?.role).toBe('member');
    expect(decodedLegacy?.activeRole).toBe('member');
  });

  it('enforces active session role in loan eligibility for dual-role users', () => {
    const pureAdmin = makeUser({ id: 'pure-admin', role: 'admin', roles: ['admin'], memberCode: 'AC001' });
    const dualUser = makeUser({
      id: 'dual-user',
      role: 'admin',
      roles: ['admin', 'member'],
      memberCode: 'AC002',
    });
    const regularMember = makeUser({
      id: 'mem-1',
      role: 'member',
      roles: ['member'],
      memberCode: 'AC003',
    });

    const state = makeMinimalVault([pureAdmin, dualUser, regularMember]);
    state.savings.push({
      id: 'c-dual-1',
      userId: dualUser.id,
      memberName: dualUser.name,
      memberCode: dualUser.memberCode,
      billingMonth: '2026-02',
      amount: 50000,
      channel: 'mfs',
      providerName: 'bKash',
      maskedReference: '••••1234',
      encryptedDetails: { iv: 'iv', tag: 'tag', ciphertext: 'ct', keyVersion: 'v1' },
      status: 'approved',
      submittedAt: '2026-02-05T00:00:00.000Z',
      entryHash: 'hash-dual-1',
    });
    const refDate = new Date('2026-06-15T00:00:00.000Z');

    // Pure admin can never borrow
    const pureAdminEligibility = evaluateQardHasanEligibility(state, pureAdmin.id, refDate, 'admin');
    expect(pureAdminEligibility.eligible).toBe(false);

    // Dual-role user in admin session mode must switch to member mode to apply
    const dualAsAdmin = evaluateQardHasanEligibility(state, dualUser.id, refDate, 'admin');
    expect(dualAsAdmin.eligible).toBe(false);
    expect(dualAsAdmin.reasons[0]).toContain('Switch to your Member session role');

    // Same user after switching session role to member passes role gate
    const dualAsMember = evaluateQardHasanEligibility(state, dualUser.id, refDate, 'member');
    expect(dualAsMember.eligible).toBe(true);
  });

  it('resolves all 5 switchable session roles and scopes committee permissions strictly when locked', () => {
    const multiSeatUser = makeUser({
      id: 'user-all-5',
      role: 'admin',
      roles: ['admin', 'member'],
      memberCode: 'AC099',
    });

    const availableAll5 = resolveAvailableSessionRoles(multiSeatUser, {
      isShuraMember: true,
      isAccountsMember: true,
      isBankHolderMember: true,
    });
    expect(availableAll5).toEqual(ALL_SESSION_ROLES);
    expect(availableAll5).toEqual([
      'admin',
      'shura_member',
      'accounts_committee',
      'bank_holder',
      'member',
    ]);

    // Masked overview.personal carries explicit availableSessionRoles while active booleans are false
    const unEnrichedSsrUser = sanitizeUser(
      makeUser({
        id: 'user-all-5',
        role: 'admin',
        roles: ['admin', 'member'],
      }),
      'member'
    );
    expect(
      resolveAvailableSessionRoles(unEnrichedSsrUser, {
        availableSessionRoles: ALL_SESSION_ROLES,
        isShuraMember: false,
        isAccountsMember: false,
        isBankHolderMember: false,
      })
    ).toEqual(ALL_SESSION_ROLES);

    // Enriched user retains all roles even when overview.personal masks inactive committee seats
    expect(
      resolveAvailableSessionRoles(
        { ...unEnrichedSsrUser, availableSessionRoles: ALL_SESSION_ROLES },
        {
          availableSessionRoles: ALL_SESSION_ROLES,
          isShuraMember: false,
          isAccountsMember: false,
          isBankHolderMember: false,
        }
      )
    ).toEqual(ALL_SESSION_ROLES);

    // Unmasked committeeAccess without availableSessionRoles reflects revoked committee seats
    expect(
      resolveAvailableSessionRoles(
        {
          ...unEnrichedSsrUser,
          availableSessionRoles: ['admin', 'shura_member', 'member'],
        },
        {
          isShuraMember: false,
          isAccountsMember: false,
          isBankHolderMember: false,
        }
      )
    ).toEqual(['admin', 'member']);

    expect(sessionRoleToBaseRole('admin')).toBe('admin');
    expect(sessionRoleToBaseRole('shura_member')).toBe('member');
    expect(sessionRoleToBaseRole('accounts_committee')).toBe('member');
    expect(sessionRoleToBaseRole('bank_holder')).toBe('member');
    expect(sessionRoleToBaseRole('member')).toBe('member');

    // Never escalates to unheld committee or admin roles
    const memberOnlyAvailable = resolveAvailableSessionRoles(
      makeUser({ id: 'mem-only', role: 'member', roles: ['member'] }),
      { isShuraMember: false, isAccountsMember: true, isBankHolderMember: false }
    );
    expect(memberOnlyAvailable).toEqual(['accounts_committee', 'member']);
    expect(resolveEffectiveActiveSessionRole(memberOnlyAvailable, 'admin', 'member')).toBe(
      'accounts_committee'
    );
    expect(resolveEffectiveActiveSessionRole(memberOnlyAvailable, 'shura_member', 'member')).toBe(
      'accounts_committee'
    );
    expect(resolveEffectiveActiveSessionRole(memberOnlyAvailable, 'member', 'member')).toBe(
      'member'
    );

    // JWT embeds explicit sessionRole when passed
    const shuraToken = signAuthToken(multiSeatUser, 'member', 'shura_member');
    const decodedShura = jwt.decode(shuraToken) as {
      role?: string;
      activeRole?: string;
      sessionRole?: string;
    } | null;
    expect(decodedShura?.role).toBe('member');
    expect(decodedShura?.activeRole).toBe('member');
    expect(decodedShura?.sessionRole).toBe('shura_member');

    // Legacy 2-arg token omits sessionRole claim so unlocked committee seats remain accessible
    const legacyMemberToken = signAuthToken(multiSeatUser, 'member');
    const decodedLegacy = jwt.decode(legacyMemberToken) as { sessionRole?: string } | null;
    expect(decodedLegacy?.sessionRole).toBeUndefined();

    // Committee permissions on DatabaseState strictly follow locked sessionRole
    const state = makeMinimalVault([multiSeatUser]);
    state.committeeTerms = [
      {
        id: 'term-1',
        termNumber: 1,
        title: '2026 Committee',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        status: 'active',
        smsReceiverMemberId: multiSeatUser.id,
        shuraMembers: [
          {
            memberId: multiSeatUser.id,
            memberCode: multiSeatUser.memberCode,
            memberName: multiSeatUser.name,
            role: 'admin',
            assignedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
        accountsMembers: [
          {
            memberId: multiSeatUser.id,
            memberCode: multiSeatUser.memberCode,
            memberName: multiSeatUser.name,
            role: 'admin',
            assignedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
        bankHolderMembers: [
          {
            memberId: multiSeatUser.id,
            memberCode: multiSeatUser.memberCode,
            memberName: multiSeatUser.name,
            role: 'admin',
            isSmsReceiver: true,
            assignedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
        createdAt: '2026-01-01T00:00:00.000Z',
        createdBy: multiSeatUser.id,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const unlocked = getEffectiveMemberCommitteeAccess(state, {
      id: multiSeatUser.id,
      role: 'member',
    });
    expect(unlocked.isShuraMember).toBe(true);
    expect(unlocked.isAccountsMember).toBe(true);
    expect(unlocked.isBankHolderMember).toBe(true);
    expect(unlocked.isSmsReceiver).toBe(true);

    const asShura = getEffectiveMemberCommitteeAccess(state, {
      id: multiSeatUser.id,
      role: 'member',
      activeSessionRole: 'shura_member',
      sessionRoleLocked: true,
    });
    expect(asShura.isShuraMember).toBe(true);
    expect(asShura.isAccountsMember).toBe(false);
    expect(asShura.isBankHolderMember).toBe(false);
    expect(asShura.isSmsReceiver).toBe(false);

    const asAccounts = getEffectiveMemberCommitteeAccess(state, {
      id: multiSeatUser.id,
      role: 'member',
      activeSessionRole: 'accounts_committee',
      sessionRoleLocked: true,
    });
    expect(asAccounts.isShuraMember).toBe(false);
    expect(asAccounts.isAccountsMember).toBe(true);
    expect(asAccounts.isBankHolderMember).toBe(false);
    expect(asAccounts.isSmsReceiver).toBe(false);

    const asBankHolder = getEffectiveMemberCommitteeAccess(state, {
      id: multiSeatUser.id,
      role: 'member',
      activeSessionRole: 'bank_holder',
      sessionRoleLocked: true,
    });
    expect(asBankHolder.isShuraMember).toBe(false);
    expect(asBankHolder.isAccountsMember).toBe(false);
    expect(asBankHolder.isBankHolderMember).toBe(true);
    expect(asBankHolder.isSmsReceiver).toBe(true);

    const asGeneralMember = getEffectiveMemberCommitteeAccess(state, {
      id: multiSeatUser.id,
      role: 'member',
      activeSessionRole: 'member',
      sessionRoleLocked: true,
    });
    expect(asGeneralMember.isShuraMember).toBe(false);
    expect(asGeneralMember.isAccountsMember).toBe(false);
    expect(asGeneralMember.isBankHolderMember).toBe(false);
    expect(asGeneralMember.isSmsReceiver).toBe(false);

    const asAdmin = getEffectiveMemberCommitteeAccess(state, {
      id: multiSeatUser.id,
      role: 'admin',
      activeSessionRole: 'admin',
      sessionRoleLocked: true,
    });
    expect(asAdmin.isShuraMember).toBe(false);
    expect(asAdmin.isAccountsMember).toBe(false);
    expect(asAdmin.isBankHolderMember).toBe(false);
    expect(asAdmin.isSmsReceiver).toBe(false);
  });
});
