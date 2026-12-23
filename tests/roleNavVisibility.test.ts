import { describe, expect, it } from 'vitest';
import type { CommitteeDeskTab } from '../src/components/governance/CommitteeDeskView.tsx';
import { buildDashboardOverview } from '../src/server/cooperativeService.ts';
import type { DatabaseState } from '../src/server/database.ts';
import type {
  DashboardSectionId,
  EmailNotification,
  NotificationType,
  PublicUser,
  SessionRole,
} from '../src/types/cooperative.ts';
import {
  filterMobileTileCatalog,
  resolveMemberMobileOverviewIcons,
} from '../src/utils/mobileOverviewTiles.ts';
import {
  ALL_COMMITTEE_DESK_TABS,
  canAccessCommitteeDeskTab,
  canAccessDashboardSection,
  canActiveRoleOpenDeskSlug,
  canActiveRoleOpenSection,
  getAllowedCommitteeDeskTabs,
  getAllowedSessionRolesForDeskSlug,
  getAllowedSessionRolesForDeskTab,
  getAllowedSessionRolesForSection,
  getCommitteeDeskUrlSlug,
  getDashboardSectionLabel,
  getDeskLabel,
  getRoleSidebarSections,
  normalizeRequestedDashboardSection,
  resolveCommitteeDeskSlugToRole,
  resolveDashboardRoleAccess,
  resolveRoleAccessForSessionRole,
  resolveSectionAlias,
} from '../src/utils/navigation.ts';
import { buildBellAlerts } from '../src/utils/notificationAlerts.ts';

const ALL_SECTIONS: readonly DashboardSectionId[] = [
  'fund-overview',
  'my-amanah',
  'monthly-contribution',
  'qard-hasan',
  'transaction-history',
  'statistics',
  'voting',
  'meetings',
  'members',
  'balance-sheet',
  'monthly-payment-orders',
  'committees',
  'notifications',
  'my-profile',
  'member-profile',
  'committee-desk',
  'member-registry',
  'site-settings',
  'site-activity',
];

const ALL_NOTIFICATION_TYPES: readonly NotificationType[] = [
  'signup_pending_admin',
  'signup_activation_issued',
  'signup_approved',
  'contribution_placed_manager',
  'contribution_accepted',
  'contribution_rejected',
  'loan_vote_requested',
  'loan_shura_review_requested',
  'loan_shura_declined',
  'loan_shura_all_signed',
  'loan_accounts_handover',
  'loan_approved_confirmation',
  'loan_disbursed_active',
  'loan_rejected_notice',
  'loan_repayment_notice',
  'loan_repayment_rejected',
  'monthly_contribution_reminder',
  'profit_distribution_notice',
  'meeting_scheduled',
  'decision_vote_requested',
  'profile_update_requested',
  'profile_update_reviewed',
  'cooperative_notice',
];

const mockTranslate = Object.assign((key: string) => key, {
  has: (key: string) => key.startsWith('types.'),
});

function createTestUser(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: 'usr-multi',
    name: 'Tariqul Islam',
    email: 'tariqul@example.com',
    memberCode: 'AC-005',
    role: 'member',
    roles: ['admin', 'member'],
    status: 'active',
    joinedAt: '2026-01-01T00:00:00.000Z',
    availableSessionRoles: [
      'admin',
      'shura_member',
      'accounts_committee',
      'bank_holder',
      'member',
    ],
    activeSessionRole: 'member',
    sessionRoleLocked: true,
    ...overrides,
  };
}

function createVaultForUser(user: PublicUser): DatabaseState {
  return {
    users: [
      {
        ...user,
        registeredDevices: undefined,
        passwordHash: 'hashed',
      },
    ],
    fundConfig: {
      id: 'default-config',
      fundName: 'Amanah',
      currency: 'BDT',
      monthlyContributionAmount: 5000,
      maxLoanAmount: 50000,
      maxInstallmentMonths: 10,
      voteThresholdNumerator: 2,
      voteThresholdDenominator: 3,
      maturityDate: '2036-12-31',
      halalInvestmentThesis: 'Vision 36',
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'System',
    },
    contributions: [],
    loans: [],
    halalProjects: [],
    emailNotifications: [],
    auditLogs: [],
    fcmTokens: [],
  };
}

describe('Role-based dashboard section, URL & Committee Desk visibility', () => {
  it('enforces exact dashboard section visibility across all 5 session roles when locked/switched', () => {
    const personalEverySeat = {
      isAccountsMember: true,
      isShuraMember: true,
      isBankHolderMember: true,
      isSmsReceiver: true,
      availableSessionRoles: [
        'admin',
        'shura_member',
        'accounts_committee',
        'bank_holder',
        'member',
      ] as SessionRole[],
    };

    const cases: Array<{
      role: SessionRole;
      expectedAllowed: DashboardSectionId[];
      expectedDenied: DashboardSectionId[];
    }> = [
      {
        role: 'admin',
        expectedAllowed: [
          'fund-overview',
          'committee-desk',
          'member-registry',
          'site-settings',
          'site-activity',
          'voting',
          'transaction-history',
        ],
        expectedDenied: ['my-amanah', 'monthly-contribution', 'qard-hasan'],
      },
      {
        role: 'shura_member',
        expectedAllowed: [
          'fund-overview',
          'my-amanah',
          'monthly-contribution',
          'qard-hasan',
          'committee-desk',
          'member-registry',
          'voting',
        ],
        expectedDenied: ['site-settings', 'site-activity'],
      },
      {
        role: 'accounts_committee',
        expectedAllowed: [
          'fund-overview',
          'my-amanah',
          'monthly-contribution',
          'qard-hasan',
          'committee-desk',
          'member-registry',
          'voting',
        ],
        expectedDenied: ['site-settings', 'site-activity'],
      },
      {
        role: 'bank_holder',
        expectedAllowed: [
          'fund-overview',
          'my-amanah',
          'monthly-contribution',
          'qard-hasan',
          'committee-desk',
          'voting',
        ],
        expectedDenied: ['member-registry', 'site-settings', 'site-activity'],
      },
      {
        role: 'member',
        expectedAllowed: [
          'fund-overview',
          'my-amanah',
          'monthly-contribution',
          'qard-hasan',
          'voting',
        ],
        expectedDenied: [
          'committee-desk',
          'member-registry',
          'site-settings',
          'site-activity',
        ],
      },
    ];

    for (const c of cases) {
      const user = createTestUser({
        role: c.role === 'admin' ? 'admin' : 'member',
        activeSessionRole: c.role,
        sessionRoleLocked: true,
      });
      const access = resolveDashboardRoleAccess(user, personalEverySeat);

      expect(access.activeSessionRole).toBe(c.role);
      for (const sec of c.expectedAllowed) {
        expect(canAccessDashboardSection(sec, access)).toBe(true);
      }
      for (const sec of c.expectedDenied) {
        expect(canAccessDashboardSection(sec, access)).toBe(false);
      }
    }
  });

  it('normalizes URL parameters and redirects forbidden ?page= targets to fund-overview', () => {
    const memberAccess = resolveRoleAccessForSessionRole('member');
    const bankHolderAccess = resolveRoleAccessForSessionRole('bank_holder', {
      isSmsReceiver: true,
    });
    const shuraAccess = resolveRoleAccessForSessionRole('shura_member');
    const adminAccess = resolveRoleAccessForSessionRole('admin');

    expect(
      normalizeRequestedDashboardSection('member-registry', null, memberAccess)
    ).toMatchObject({ section: 'fund-overview', wasRedirected: true });
    expect(
      normalizeRequestedDashboardSection('committee-desk', null, memberAccess)
    ).toMatchObject({ section: 'fund-overview', wasRedirected: true });
    expect(
      normalizeRequestedDashboardSection('manager-desk', null, memberAccess)
    ).toMatchObject({ section: 'fund-overview', wasRedirected: true });
    expect(
      normalizeRequestedDashboardSection('site-settings', null, shuraAccess)
    ).toMatchObject({ section: 'fund-overview', wasRedirected: true });
    expect(
      normalizeRequestedDashboardSection('email-queue', null, bankHolderAccess)
    ).toMatchObject({ section: 'fund-overview', wasRedirected: true });
    expect(
      normalizeRequestedDashboardSection('member-registry', null, bankHolderAccess)
    ).toMatchObject({ section: 'fund-overview', wasRedirected: true });
    expect(
      normalizeRequestedDashboardSection('committee-desk', null, bankHolderAccess)
    ).toMatchObject({ section: 'committee-desk', wasRedirected: false });

    expect(
      normalizeRequestedDashboardSection('my-amanah', null, adminAccess)
    ).toMatchObject({ section: 'fund-overview', wasRedirected: true });
    expect(
      normalizeRequestedDashboardSection('monthly-contribution', null, adminAccess)
    ).toMatchObject({ section: 'fund-overview', wasRedirected: true });
    expect(
      normalizeRequestedDashboardSection('qard-hasan', null, adminAccess)
    ).toMatchObject({ section: 'fund-overview', wasRedirected: true });
    expect(
      normalizeRequestedDashboardSection('email-queue', null, adminAccess)
    ).toMatchObject({
      section: 'site-settings',
      settingsTab: 'email',
      wasRedirected: false,
    });

    expect(
      normalizeRequestedDashboardSection('monthly-contribution', null, memberAccess)
    ).toMatchObject({
      section: 'my-amanah',
      myAmanahTab: 'contributions',
      wasRedirected: false,
    });
    expect(
      normalizeRequestedDashboardSection('quard-hasan', null, memberAccess)
    ).toMatchObject({
      section: 'my-amanah',
      myAmanahTab: 'qard-hasan',
      wasRedirected: false,
    });
  });

  it('scopes Committee Desk tabs per active session role', () => {
    expect(getAllowedCommitteeDeskTabs(resolveRoleAccessForSessionRole('admin'))).toEqual([
      ...ALL_COMMITTEE_DESK_TABS,
    ]);
    expect(
      getAllowedCommitteeDeskTabs(resolveRoleAccessForSessionRole('accounts_committee'))
    ).toEqual([...ALL_COMMITTEE_DESK_TABS]);

    const shuraTabs = getAllowedCommitteeDeskTabs(
      resolveRoleAccessForSessionRole('shura_member')
    );
    expect(shuraTabs).toEqual(['qard-hasan', 'ballots', 'meetings-profiles']);
    expect(
      canAccessCommitteeDeskTab('contributions', resolveRoleAccessForSessionRole('shura_member'))
    ).toBe(false);

    const bankTabs = getAllowedCommitteeDeskTabs(
      resolveRoleAccessForSessionRole('bank_holder')
    );
    expect(bankTabs).toEqual(['contributions', 'installments']);
    expect(
      canAccessCommitteeDeskTab('qard-hasan', resolveRoleAccessForSessionRole('bank_holder'))
    ).toBe(false);
    expect(
      canAccessCommitteeDeskTab('p2p-routing', resolveRoleAccessForSessionRole('bank_holder'))
    ).toBe(false);

    expect(getAllowedCommitteeDeskTabs(resolveRoleAccessForSessionRole('member'))).toEqual([]);
  });

  it('filters mobile overview tiles strictly by active committee role', () => {
    const bankOnlyIds = filterMobileTileCatalog({
      allowManagerTiles: true,
      allowAdminTiles: false,
      isGovernanceCommittee: false,
      isAccountsMember: false,
      isShuraMember: false,
      isBankHolderMember: true,
      isSmsReceiver: false,
    }).map((t) => t.id);

    expect(bankOnlyIds).toContain('committee-desk');
    expect(bankOnlyIds).not.toContain('verify-contributions');
    expect(bankOnlyIds).not.toContain('verify-installments');
    expect(bankOnlyIds).not.toContain('member-registry');
    expect(bankOnlyIds).not.toContain('review-qard-hasan');
    expect(bankOnlyIds).not.toContain('approval-queues');
    expect(bankOnlyIds).not.toContain('site-settings');

    const bankSmsIds = filterMobileTileCatalog({
      allowManagerTiles: true,
      allowAdminTiles: false,
      isGovernanceCommittee: false,
      isAccountsMember: false,
      isShuraMember: false,
      isBankHolderMember: true,
      isSmsReceiver: true,
    }).map((t) => t.id);

    expect(bankSmsIds).toContain('committee-desk');
    expect(bankSmsIds).toContain('verify-contributions');
    expect(bankSmsIds).toContain('verify-installments');
    expect(bankSmsIds).not.toContain('member-registry');
    expect(bankSmsIds).not.toContain('review-qard-hasan');
    expect(bankSmsIds).toContain('approval-queues');
    expect(bankSmsIds).not.toContain('site-settings');

    const shuraIds = filterMobileTileCatalog({
      allowManagerTiles: true,
      allowAdminTiles: false,
      isGovernanceCommittee: true,
      isAccountsMember: false,
      isShuraMember: true,
      isBankHolderMember: false,
      isSmsReceiver: false,
    }).map((t) => t.id);

    expect(shuraIds).toContain('committee-desk');
    expect(shuraIds).toContain('member-registry');
    expect(shuraIds).toContain('review-qard-hasan');
    expect(shuraIds).toContain('approval-queues');
    expect(shuraIds).not.toContain('verify-contributions');
    expect(shuraIds).not.toContain('verify-installments');

    const resolvedBank = resolveMemberMobileOverviewIcons({
      userIcons: null,
      coopIcons: {
        services: ['member-registry', 'committee-desk', 'approval-queues', 'my-amanah'],
        more: ['review-qard-hasan', 'verify-contributions', 'site-settings'],
      },
      isManager: true,
      isAdmin: false,
      isGovernanceCommittee: false,
      isAccountsMember: false,
      isShuraMember: false,
      isBankHolderMember: true,
      isSmsReceiver: false,
    });
    const combinedBank = [...resolvedBank.services, ...resolvedBank.more];
    expect(combinedBank).toContain('committee-desk');
    expect(combinedBank).not.toContain('member-registry');
    expect(combinedBank).not.toContain('approval-queues');
    expect(combinedBank).not.toContain('review-qard-hasan');
    expect(combinedBank).not.toContain('site-settings');
  });

  it('never emits inaccessible targetTab or managerDeskTab from buildBellAlerts for any session role', () => {
    const roles: Array<{ sessionRole: SessionRole; isSmsReceiver?: boolean }> = [
      { sessionRole: 'admin' },
      { sessionRole: 'accounts_committee' },
      { sessionRole: 'shura_member' },
      { sessionRole: 'bank_holder', isSmsReceiver: false },
      { sessionRole: 'bank_holder', isSmsReceiver: true },
      { sessionRole: 'member' },
    ];

    for (const cfg of roles) {
      const baseRole = cfg.sessionRole === 'admin' ? 'admin' : 'member';
      const user = createTestUser({
        role: baseRole,
        activeSessionRole: cfg.sessionRole,
        sessionRoleLocked: true,
        availableSessionRoles: [cfg.sessionRole],
      });
      const vault = createVaultForUser(user);
      const overview = buildDashboardOverview(vault, user);
      overview.personal.isAccountsMember = cfg.sessionRole === 'accounts_committee';
      overview.personal.isShuraMember = cfg.sessionRole === 'shura_member';
      overview.personal.isBankHolderMember = cfg.sessionRole === 'bank_holder';
      overview.personal.isSmsReceiver = Boolean(cfg.isSmsReceiver);
      overview.treasury.pendingContributionsCount = 2;
      overview.treasury.pendingLoansReviewCount = 1;
      overview.treasury.pendingShuraReviewCount = 1;

      const access = resolveDashboardRoleAccess(user, overview.personal);

      const unread: EmailNotification[] = ALL_NOTIFICATION_TYPES.map((type, idx) => ({
        id: `n-${cfg.sessionRole}-${idx}`,
        type,
        recipientEmail: user.email,
        recipientName: user.name,
        recipientUserId: user.id,
        subject:
          type === 'loan_vote_requested'
            ? 'Ready to initiate vote for LN-01'
            : `Subject for ${type}`,
        body: `Body for ${type}`,
        deliveryChannel: 'in_app_outbox',
        deliveryStatus: 'queued',
        createdAt: '2026-11-20T08:00:00.000Z',
        readByRecipient: false,
      }));

      const alerts = buildBellAlerts({
        user,
        userUnread: unread,
        overview,
        contributions: [],
        loans: [],
        tNotif: mockTranslate,
        now: new Date('2026-11-20T10:00:00.000Z'),
      });

      expect(alerts.length).toBeGreaterThanOrEqual(unread.length);

      for (const alert of alerts) {
        expect(ALL_SECTIONS).toContain(alert.targetTab);
        expect(
          canAccessDashboardSection(alert.targetTab, access),
          `role=${cfg.sessionRole} should access targetTab=${alert.targetTab} for alert=${alert.id}`
        ).toBe(true);

        if (alert.managerDeskTab) {
          expect(
            canAccessCommitteeDeskTab(alert.managerDeskTab as CommitteeDeskTab, access),
            `role=${cfg.sessionRole} (sms=${Boolean(cfg.isSmsReceiver)}) should access managerDeskTab=${alert.managerDeskTab} for alert=${alert.id}`
          ).toBe(true);
        }
      }
    }
  });

  it('scopes sidebar links and desk labels for shura_member and accounts_committee', () => {
    const expectedShuraSections: readonly DashboardSectionId[] = [
      'fund-overview',
      'balance-sheet',
      'statistics',
      'voting',
      'meetings',
      'committee-desk',
      'notifications',
    ];
    const expectedAccountsSections: readonly DashboardSectionId[] = [
      'fund-overview',
      'balance-sheet',
      'statistics',
      'meetings',
      'committee-desk',
      'notifications',
    ];

    const expectedBankHolderSections: readonly DashboardSectionId[] = [
      'fund-overview',
      'balance-sheet',
      'statistics',
      'meetings',
      'committee-desk',
      'notifications',
    ];

    expect(getRoleSidebarSections('shura_member')).toEqual(expectedShuraSections);
    expect(getRoleSidebarSections('accounts_committee')).toEqual(expectedAccountsSections);
    expect(getRoleSidebarSections('bank_holder')).toEqual(expectedBankHolderSections);
    expect(getRoleSidebarSections('member')).toBeNull();
    expect(getRoleSidebarSections('admin')).toBeNull();

    expect(getDeskLabel('member', 'en', 'shura_member')).toBe('Shura Desk');
    expect(getDeskLabel('member', 'bn', 'shura_member')).toBe('শূরা ডেস্ক');
    expect(getDeskLabel('member', 'en', 'accounts_committee')).toBe('Accounts Desk');
    expect(getDeskLabel('member', 'bn', 'accounts_committee')).toBe('হিসাব ডেস্ক');
    expect(getDeskLabel('member', 'en', 'bank_holder')).toBe('Bank Desk');
    expect(getDeskLabel('member', 'bn', 'bank_holder')).toBe('ব্যাংক ডেস্ক');

    expect(
      expectedShuraSections.map((id) =>
        getDashboardSectionLabel(id, 'member', 'en', 'shura_member')
      )
    ).toEqual([
      'Overview',
      'Balance Sheet',
      'Analytics',
      'Poll',
      'Meetings',
      'Shura Desk',
      'Notifications',
    ]);

    expect(
      expectedAccountsSections.map((id) =>
        getDashboardSectionLabel(id, 'member', 'en', 'accounts_committee')
      )
    ).toEqual([
      'Overview',
      'Balance Sheet',
      'Analytics',
      'Meetings',
      'Accounts Desk',
      'Notifications',
    ]);

    expect(
      expectedBankHolderSections.map((id) =>
        getDashboardSectionLabel(id, 'member', 'en', 'bank_holder')
      )
    ).toEqual([
      'Overview',
      'Balance Sheet',
      'Analytics',
      'Meetings',
      'Bank Desk',
      'Notifications',
    ]);
  });

  it('resolves aliases and reports exact allowed roles for cross-role access denial', () => {
    expect(resolveSectionAlias('manager-desk', { isAdmin: false })).toBe('committee-desk');
    expect(resolveSectionAlias('monthly-sheet', { isAdmin: false })).toBe('balance-sheet');
    expect(resolveSectionAlias('analytics', { isAdmin: false })).toBe('statistics');
    expect(resolveSectionAlias('payment-orders', { isAdmin: false })).toBe('monthly-payment-orders');
    expect(resolveSectionAlias('monthly-payment-order', { isAdmin: false })).toBe('monthly-payment-orders');
    expect(resolveSectionAlias('system-audit-logs', { isAdmin: true })).toBe('site-activity');
    expect(resolveSectionAlias('email-queue', { isAdmin: true })).toBe('site-settings');
    expect(resolveSectionAlias('ballot', { isAdmin: false })).toBe('voting');
    expect(resolveSectionAlias('notification', { isAdmin: false })).toBe('notifications');
    expect(resolveSectionAlias('qard-hasan', { isAdmin: false })).toBe('my-amanah');
    expect(resolveSectionAlias('qard-hasan', { isAdmin: true })).toBe('qard-hasan');
    expect(resolveSectionAlias('quard-hasan', { isAdmin: false })).toBe('my-amanah');
    expect(resolveSectionAlias('nonexistent-page', { isAdmin: false })).toBeNull();
    expect(resolveSectionAlias(null, { isAdmin: false })).toBeNull();

    const memberAccess = resolveRoleAccessForSessionRole('member');
    const shuraAccess = resolveRoleAccessForSessionRole('shura_member');
    const accountsAccess = resolveRoleAccessForSessionRole('accounts_committee');
    const bankAccess = resolveRoleAccessForSessionRole('bank_holder');
    const adminAccess = resolveRoleAccessForSessionRole('admin');

    expect(canActiveRoleOpenSection('my-amanah', memberAccess)).toBe(true);
    expect(canActiveRoleOpenSection('my-amanah', shuraAccess)).toBe(false);
    expect(canActiveRoleOpenSection('my-amanah', accountsAccess)).toBe(false);
    expect(canActiveRoleOpenSection('my-amanah', bankAccess)).toBe(false);
    expect(canActiveRoleOpenSection('my-amanah', adminAccess)).toBe(false);

    expect(canActiveRoleOpenSection('voting', shuraAccess)).toBe(true);
    expect(canActiveRoleOpenSection('voting', accountsAccess)).toBe(false);
    expect(canActiveRoleOpenSection('voting', bankAccess)).toBe(false);
    expect(canActiveRoleOpenSection('transaction-history', bankAccess)).toBe(false);
    expect(canActiveRoleOpenSection('transaction-history', accountsAccess)).toBe(true);
    expect(canActiveRoleOpenSection('site-settings', adminAccess)).toBe(true);
    expect(canActiveRoleOpenSection('site-settings', shuraAccess)).toBe(false);
    expect(canActiveRoleOpenSection('member-profile', bankAccess)).toBe(true);

    expect(canActiveRoleOpenSection('committees', memberAccess)).toBe(true);
    expect(canActiveRoleOpenSection('committees', adminAccess)).toBe(true);
    expect(canActiveRoleOpenSection('committees', shuraAccess)).toBe(false);
    expect(canActiveRoleOpenSection('committees', accountsAccess)).toBe(false);
    expect(canActiveRoleOpenSection('committees', bankAccess)).toBe(false);
    expect(getAllowedSessionRolesForSection('committees')).toEqual(['admin', 'member']);

    expect(getAllowedSessionRolesForSection('my-amanah')).toEqual(['member']);
    expect(getAllowedSessionRolesForSection('site-settings')).toEqual(['admin']);
    expect(getAllowedSessionRolesForSection('site-activity')).toEqual(['admin']);
    expect(getAllowedSessionRolesForSection('member-registry')).toEqual(['admin']);
    expect(getAllowedSessionRolesForSection('committee-desk')).toEqual([
      'admin',
      'shura_member',
      'accounts_committee',
      'bank_holder',
    ]);
    expect(getAllowedSessionRolesForSection('voting')).toEqual([
      'admin',
      'shura_member',
      'member',
    ]);

    expect(getAllowedSessionRolesForDeskTab('p2p-routing')).toEqual([
      'admin',
      'accounts_committee',
    ]);
    expect(getAllowedSessionRolesForDeskTab('qard-hasan')).toEqual([
      'admin',
      'shura_member',
      'accounts_committee',
    ]);
    expect(getAllowedSessionRolesForDeskTab('ballots')).toEqual([
      'admin',
      'shura_member',
      'accounts_committee',
    ]);
    expect(getAllowedSessionRolesForDeskTab('contributions')).toEqual([
      'admin',
      'accounts_committee',
      'bank_holder',
    ]);
    expect(getAllowedSessionRolesForDeskTab('installments')).toEqual([
      'admin',
      'accounts_committee',
      'bank_holder',
    ]);
  });

  it('maps each committee desk to a distinct semantic URL slug with legacy alias support', () => {
    expect(getCommitteeDeskUrlSlug('shura_member')).toBe('shura-desk');
    expect(getCommitteeDeskUrlSlug('accounts_committee')).toBe('accounts-desk');
    expect(getCommitteeDeskUrlSlug('bank_holder')).toBe('bank-desk');
    expect(getCommitteeDeskUrlSlug('admin')).toBe('governance-desk');

    expect(resolveCommitteeDeskSlugToRole('shura-desk')).toBe('shura_member');
    expect(resolveCommitteeDeskSlugToRole('accounts-desk')).toBe('accounts_committee');
    expect(resolveCommitteeDeskSlugToRole('bank-desk')).toBe('bank_holder');
    expect(resolveCommitteeDeskSlugToRole('governance-desk')).toBe('admin');
    expect(resolveCommitteeDeskSlugToRole('committee-desk')).toBeNull();
    expect(resolveCommitteeDeskSlugToRole('unknown-desk')).toBeNull();

    expect(resolveSectionAlias('shura-desk', { isAdmin: false })).toBe('committee-desk');
    expect(resolveSectionAlias('accounts-desk', { isAdmin: false })).toBe('committee-desk');
    expect(resolveSectionAlias('bank-desk', { isAdmin: false })).toBe('committee-desk');
    expect(resolveSectionAlias('governance-desk', { isAdmin: true })).toBe('committee-desk');

    const shuraAccess = resolveRoleAccessForSessionRole('shura_member');
    const accountsAccess = resolveRoleAccessForSessionRole('accounts_committee');
    const bankAccess = resolveRoleAccessForSessionRole('bank_holder');
    const adminAccess = resolveRoleAccessForSessionRole('admin');

    expect(canActiveRoleOpenDeskSlug('shura-desk', shuraAccess)).toBe(true);
    expect(canActiveRoleOpenDeskSlug('accounts-desk', shuraAccess)).toBe(false);
    expect(canActiveRoleOpenDeskSlug('accounts-desk', accountsAccess)).toBe(true);
    expect(canActiveRoleOpenDeskSlug('bank-desk', bankAccess)).toBe(true);
    expect(canActiveRoleOpenDeskSlug('shura-desk', bankAccess)).toBe(false);
    expect(canActiveRoleOpenDeskSlug('governance-desk', accountsAccess)).toBe(false);
    expect(canActiveRoleOpenDeskSlug('shura-desk', adminAccess)).toBe(true);
    expect(canActiveRoleOpenDeskSlug('governance-desk', adminAccess)).toBe(true);

    expect(getAllowedSessionRolesForDeskSlug('shura-desk')).toEqual(['admin', 'shura_member']);
    expect(getAllowedSessionRolesForDeskSlug('accounts-desk')).toEqual([
      'admin',
      'accounts_committee',
    ]);
    expect(getAllowedSessionRolesForDeskSlug('bank-desk')).toEqual(['admin', 'bank_holder']);
    expect(getAllowedSessionRolesForDeskSlug('governance-desk')).toEqual(['admin']);
  });
});
