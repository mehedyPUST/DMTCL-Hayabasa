import type { CommitteeDeskTab } from '../components/governance/CommitteeDeskView.tsx';
import type { AppLocale } from '../i18n/config.ts';
import { getMessagesForLocale } from '../i18n/messages.ts';
import type {
  DashboardOverview,
  DashboardSectionId,
  PublicUser,
  SessionRole,
  UserRole,
} from '../types/cooperative.ts';
import {
  ALL_SESSION_ROLES,
  resolveAvailableSessionRoles,
  resolveEffectiveActiveSessionRole,
  sessionRoleToBaseRole,
} from './roles.ts';

export type MyAmanahRequestedTab =
  | 'payment-assignment'
  | 'overview'
  | 'contributions'
  | 'qard-hasan';

export type CommitteeDeskUrlSlug =
  | 'shura-desk'
  | 'accounts-desk'
  | 'bank-desk'
  | 'governance-desk';

export function getCommitteeDeskUrlSlug(
  sessionRole?: SessionRole | null,
  baseRole?: UserRole | null
): CommitteeDeskUrlSlug {
  if (sessionRole === 'shura_member') return 'shura-desk';
  if (sessionRole === 'accounts_committee') return 'accounts-desk';
  if (sessionRole === 'bank_holder') return 'bank-desk';
  if (sessionRole === 'admin' || baseRole === 'admin') return 'governance-desk';
  return 'governance-desk';
}

export function resolveCommitteeDeskSlugToRole(
  rawPage: string | null | undefined
): SessionRole | null {
  switch (rawPage) {
    case 'shura-desk':
      return 'shura_member';
    case 'accounts-desk':
      return 'accounts_committee';
    case 'bank-desk':
      return 'bank_holder';
    case 'governance-desk':
      return 'admin';
    default:
      return null;
  }
}

export function getCommitteeDeskSlugLabel(
  slug: CommitteeDeskUrlSlug,
  locale: AppLocale = 'bn'
): string {
  const targetRole = resolveCommitteeDeskSlugToRole(slug);
  return getDeskLabel(targetRole === 'admin' ? 'admin' : 'member', locale, targetRole);
}

export function getAllowedSessionRolesForDeskSlug(slug: CommitteeDeskUrlSlug): SessionRole[] {
  switch (slug) {
    case 'shura-desk':
      return ['admin', 'shura_member'];
    case 'accounts-desk':
      return ['admin', 'accounts_committee'];
    case 'bank-desk':
      return ['admin', 'bank_holder'];
    case 'governance-desk':
      return ['admin'];
  }
}

export function canActiveRoleOpenDeskSlug(
  slug: CommitteeDeskUrlSlug,
  access: Pick<DashboardRoleAccess, 'isAdmin' | 'isShuraMember' | 'isAccountsMember' | 'isBankHolderMember'>
): boolean {
  if (access.isAdmin) return true;
  switch (slug) {
    case 'shura-desk':
      return access.isShuraMember;
    case 'accounts-desk':
      return access.isAccountsMember;
    case 'bank-desk':
      return access.isBankHolderMember;
    case 'governance-desk':
      return false;
  }
}

export type DashboardPersonalRoleContext = Partial<
  Pick<
    DashboardOverview['personal'],
    | 'isAccountsMember'
    | 'isShuraMember'
    | 'isBankHolderMember'
    | 'isSmsReceiver'
    | 'hasDesignatedSmsReceiver'
    | 'hasSeatedAccountsCommittee'
    | 'activeSessionRole'
    | 'availableSessionRoles'
  >
>;

export type DashboardRoleUserInput = Partial<
  Pick<
    PublicUser,
    'role' | 'roles' | 'activeSessionRole' | 'sessionRoleLocked' | 'availableSessionRoles'
  >
>;

export interface DashboardRoleAccess {
  availableSessionRoles: SessionRole[];
  activeSessionRole: SessionRole;
  baseRole: UserRole;
  isAdmin: boolean;
  isAccountsMember: boolean;
  isShuraMember: boolean;
  isBankHolderMember: boolean;
  isSmsReceiver: boolean;
  isGovernanceCommittee: boolean;
  isCommitteeMember: boolean;
  isStaff: boolean;
}

export const ALL_COMMITTEE_DESK_TABS: readonly CommitteeDeskTab[] = [
  'p2p-routing',
  'contributions',
  'qard-hasan',
  'installments',
  'ballots',
  'meetings-profiles',
] as const;

export function resolveRoleAccessForSessionRole(
  sessionRole: SessionRole,
  options?: {
    isSmsReceiver?: boolean;
    availableSessionRoles?: SessionRole[];
  }
): DashboardRoleAccess {
  const isAdmin = sessionRoleToBaseRole(sessionRole) === 'admin';
  const baseRole: UserRole = isAdmin ? 'admin' : 'member';
  const isAccountsMember = !isAdmin && sessionRole === 'accounts_committee';
  const isShuraMember = !isAdmin && sessionRole === 'shura_member';
  const isBankHolderMember = !isAdmin && sessionRole === 'bank_holder';
  const isSmsReceiver = !isAdmin && isBankHolderMember && Boolean(options?.isSmsReceiver);
  const isGovernanceCommittee = !isAdmin && (isAccountsMember || isShuraMember);
  const isCommitteeMember =
    !isAdmin && (isAccountsMember || isShuraMember || isBankHolderMember || isSmsReceiver);
  const isStaff = isAdmin || isCommitteeMember;

  return {
    availableSessionRoles: options?.availableSessionRoles ?? [sessionRole],
    activeSessionRole: sessionRole,
    baseRole,
    isAdmin,
    isAccountsMember,
    isShuraMember,
    isBankHolderMember,
    isSmsReceiver,
    isGovernanceCommittee,
    isCommitteeMember,
    isStaff,
  };
}

export function resolveDashboardRoleAccess(
  user?: DashboardRoleUserInput | null,
  personal?: DashboardPersonalRoleContext | null
): DashboardRoleAccess {
  if (!user) {
    return resolveRoleAccessForSessionRole('member');
  }

  const availableSessionRoles = resolveAvailableSessionRoles(
    {
      ...user,
      availableSessionRoles: personal?.availableSessionRoles ?? user.availableSessionRoles,
    },
    personal && !personal.availableSessionRoles ? personal : undefined
  );
  const activeSessionRole = resolveEffectiveActiveSessionRole(
    availableSessionRoles,
    user.activeSessionRole ?? personal?.activeSessionRole,
    user.role
  );
  const lockedSessionRole = user.sessionRoleLocked ? activeSessionRole : undefined;

  const isAdmin = lockedSessionRole
    ? sessionRoleToBaseRole(lockedSessionRole) === 'admin'
    : user.role === 'admin' || activeSessionRole === 'admin';
  const baseRole: UserRole = isAdmin ? 'admin' : 'member';

  const isAccountsMember =
    !isAdmin &&
    (lockedSessionRole
      ? lockedSessionRole === 'accounts_committee'
      : Boolean(personal?.isAccountsMember));
  const isShuraMember =
    !isAdmin &&
    (lockedSessionRole
      ? lockedSessionRole === 'shura_member'
      : Boolean(personal?.isShuraMember));
  const isBankHolderMember =
    !isAdmin &&
    (lockedSessionRole
      ? lockedSessionRole === 'bank_holder'
      : Boolean(personal?.isBankHolderMember));
  const isSmsReceiver =
    !isAdmin &&
    (lockedSessionRole
      ? lockedSessionRole === 'bank_holder' && Boolean(personal?.isSmsReceiver)
      : Boolean(personal?.isSmsReceiver));

  const isGovernanceCommittee = !isAdmin && (isAccountsMember || isShuraMember);
  const isCommitteeMember =
    !isAdmin && (isAccountsMember || isShuraMember || isBankHolderMember || isSmsReceiver);
  const isStaff = isAdmin || isCommitteeMember;

  return {
    availableSessionRoles,
    activeSessionRole,
    baseRole,
    isAdmin,
    isAccountsMember,
    isShuraMember,
    isBankHolderMember,
    isSmsReceiver,
    isGovernanceCommittee,
    isCommitteeMember,
    isStaff,
  };
}

export function getAllowedCommitteeDeskTabs(
  access: Pick<
    DashboardRoleAccess,
    'isAdmin' | 'isAccountsMember' | 'isShuraMember' | 'isBankHolderMember' | 'isSmsReceiver'
  >
): CommitteeDeskTab[] {
  if (access.isAdmin || access.isAccountsMember) {
    return [...ALL_COMMITTEE_DESK_TABS];
  }
  const allowed = new Set<CommitteeDeskTab>();
  if (access.isShuraMember) {
    allowed.add('qard-hasan');
    allowed.add('ballots');
    allowed.add('meetings-profiles');
  }
  if (access.isBankHolderMember || access.isSmsReceiver) {
    allowed.add('contributions');
    allowed.add('installments');
  }
  return ALL_COMMITTEE_DESK_TABS.filter((tab) => allowed.has(tab));
}

export function canAccessCommitteeDeskTab(
  tab: CommitteeDeskTab,
  access: Pick<
    DashboardRoleAccess,
    'isAdmin' | 'isAccountsMember' | 'isShuraMember' | 'isBankHolderMember' | 'isSmsReceiver'
  >
): boolean {
  return getAllowedCommitteeDeskTabs(access).includes(tab);
}

export function canAccessDashboardSection(
  sectionId: DashboardSectionId,
  access: Pick<DashboardRoleAccess, 'isAdmin' | 'isGovernanceCommittee' | 'isStaff'>
): boolean {
  switch (sectionId) {
    case 'my-amanah':
    case 'monthly-contribution':
    case 'qard-hasan':
      return !access.isAdmin;
    case 'committee-desk':
      return access.isStaff;
    case 'member-registry':
      return access.isAdmin || access.isGovernanceCommittee;
    case 'site-settings':
    case 'site-activity':
      return access.isAdmin;
    case 'fund-overview':
    case 'transaction-history':
    case 'statistics':
    case 'voting':
    case 'meetings':
    case 'members':
    case 'balance-sheet':
    case 'monthly-payment-orders':
    case 'notifications':
    case 'my-profile':
    case 'member-profile':
      return true;
    case 'committees':
      return access.isAdmin || !access.isStaff;
    default:
      return false;
  }
}

export interface NormalizedDashboardNavigationTarget {
  section: DashboardSectionId;
  myAmanahTab: MyAmanahRequestedTab | null;
  settingsTab: 'email' | null;
  wasRedirected: boolean;
}

const KNOWN_DASHBOARD_SECTIONS = new Set<DashboardSectionId>([
  'fund-overview',
  'monthly-contribution',
  'qard-hasan',
  'my-amanah',
  'my-profile',
  'notifications',
  'statistics',
  'voting',
  'transaction-history',
  'meetings',
  'committee-desk',
  'site-activity',
  'member-registry',
  'site-settings',
  'member-profile',
  'committees',
  'members',
  'balance-sheet',
  'monthly-payment-orders',
]);

export function normalizeRequestedDashboardSection(
  rawRequested: string | null | undefined,
  rawTab: string | null | undefined,
  access: Pick<DashboardRoleAccess, 'isAdmin' | 'isGovernanceCommittee' | 'isStaff'>
): NormalizedDashboardNavigationTarget {
  const aliased =
    rawRequested === 'monthly-sheet'
      ? 'balance-sheet'
      : rawRequested === 'analytics' ||
          (rawRequested === 'fund-overview' && rawTab === 'analytics')
        ? 'statistics'
        : rawRequested === 'payment-orders' || rawRequested === 'monthly-payment-order'
          ? 'monthly-payment-orders'
          : rawRequested === 'system-audit-logs'
          ? 'site-activity'
          : rawRequested === 'email-queue'
            ? 'site-settings'
            : rawRequested === 'manager-desk' || resolveCommitteeDeskSlugToRole(rawRequested) !== null
              ? 'committee-desk'
              : rawRequested === 'ballot'
                ? 'voting'
                : rawRequested === 'notification'
                  ? 'notifications'
                  : !access.isAdmin &&
                      (rawRequested === 'monthly-contribution' ||
                        rawRequested === 'qard-hasan' ||
                        rawRequested === 'quard-hasan')
                    ? 'my-amanah'
                    : rawRequested === 'quard-hasan'
                      ? 'qard-hasan'
                      : rawRequested;

  const myAmanahTab: MyAmanahRequestedTab | null =
    !access.isAdmin && rawRequested === 'monthly-contribution'
      ? 'contributions'
      : !access.isAdmin && (rawRequested === 'qard-hasan' || rawRequested === 'quard-hasan')
        ? 'qard-hasan'
        : aliased === 'my-amanah' &&
            (rawTab === 'payment-assignment' ||
              rawTab === 'contributions' ||
              rawTab === 'qard-hasan' ||
              rawTab === 'overview')
          ? rawTab
          : aliased === 'my-amanah'
            ? 'payment-assignment'
            : null;

  if (!aliased || !KNOWN_DASHBOARD_SECTIONS.has(aliased as DashboardSectionId)) {
    return {
      section: 'fund-overview',
      myAmanahTab: null,
      settingsTab: null,
      wasRedirected: Boolean(rawRequested),
    };
  }

  const candidate = aliased as DashboardSectionId;
  if (!canAccessDashboardSection(candidate, access)) {
    return {
      section: 'fund-overview',
      myAmanahTab: null,
      settingsTab: null,
      wasRedirected: true,
    };
  }

  return {
    section: candidate,
    myAmanahTab: candidate === 'my-amanah' ? myAmanahTab : null,
    settingsTab: rawRequested === 'email-queue' && candidate === 'site-settings' ? 'email' : null,
    wasRedirected: false,
  };
}

export const SHURA_SIDEBAR_SECTIONS: readonly DashboardSectionId[] = [
  'fund-overview',
  'balance-sheet',
  'statistics',
  'voting',
  'meetings',
  'committee-desk',
  'notifications',
] as const;

export const ACCOUNTS_SIDEBAR_SECTIONS: readonly DashboardSectionId[] = [
  'fund-overview',
  'balance-sheet',
  'statistics',
  'meetings',
  'committee-desk',
  'notifications',
] as const;

export const BANK_HOLDER_SIDEBAR_SECTIONS: readonly DashboardSectionId[] = [
  'fund-overview',
  'balance-sheet',
  'statistics',
  'meetings',
  'committee-desk',
  'notifications',
] as const;

export function getRoleSidebarSections(
  sessionRole?: SessionRole | null
): readonly DashboardSectionId[] | null {
  if (sessionRole === 'shura_member') return SHURA_SIDEBAR_SECTIONS;
  if (sessionRole === 'accounts_committee') return ACCOUNTS_SIDEBAR_SECTIONS;
  if (sessionRole === 'bank_holder') return BANK_HOLDER_SIDEBAR_SECTIONS;
  return null;
}

export function getDeskLabel(
  role?: UserRole | null,
  locale: AppLocale = 'bn',
  sessionRole?: SessionRole | null
): string {
  const nav = getMessagesForLocale(locale).Navigation;
  if (sessionRole === 'shura_member') return nav.shuraDesk || 'Shura Desk';
  if (sessionRole === 'accounts_committee') return nav.accountsDesk || 'Accounts Desk';
  if (sessionRole === 'bank_holder') return nav.bankDesk || 'Bank Desk';
  if (role === 'admin' || sessionRole === 'admin') return nav.governanceDesk;
  return nav.managerDesk;
}

export function getRegistryLabel(role?: UserRole | null, locale: AppLocale = 'bn'): string {
  const nav = getMessagesForLocale(locale).Navigation;
  return role === 'admin' ? nav.usersAndRoles : nav.memberRegistry;
}

export function getDashboardSectionLabel(
  sectionId: DashboardSectionId,
  role?: UserRole | null,
  locale: AppLocale = 'bn',
  sessionRole?: SessionRole | null
): string {
  const nav = getMessagesForLocale(locale).Navigation;
  switch (sectionId) {
    case 'fund-overview':
      return nav.overview;
    case 'my-amanah':
      return nav.myAmanah;
    case 'monthly-contribution':
      return nav.contributions;
    case 'qard-hasan':
      return nav.qardHasan;
    case 'transaction-history':
      return nav.transactions;
    case 'statistics':
      return nav.statistics;
    case 'voting':
      return nav.voting;
    case 'notifications':
      return nav.notifications;
    case 'meetings':
      return nav.meetings || 'Meetings';
    case 'members':
      return nav.members;
    case 'balance-sheet':
      return nav.balanceSheet || nav.monthlySheet;
    case 'monthly-payment-orders':
      return nav.monthlyPaymentOrders || 'Monthly Payment Orders';
    case 'committees':
      return nav.committees;
    case 'my-profile':
      return nav.profile;
    case 'member-profile':
      return nav.memberProfile;
    case 'committee-desk':
      return getDeskLabel(role, locale, sessionRole);
    case 'member-registry':
      return getRegistryLabel(role, locale);
    case 'site-settings':
      return nav.siteSettings;
    case 'site-activity':
      return nav.siteActivity;
    default:
      return nav.overview;
  }
}

export function resolveSectionAlias(
  rawRequested: string | null | undefined,
  access: Pick<DashboardRoleAccess, 'isAdmin'>
): DashboardSectionId | null {
  if (!rawRequested) return null;
  const aliased =
    rawRequested === 'monthly-sheet'
      ? 'balance-sheet'
      : rawRequested === 'analytics'
        ? 'statistics'
        : rawRequested === 'payment-orders' || rawRequested === 'monthly-payment-order'
          ? 'monthly-payment-orders'
          : rawRequested === 'system-audit-logs'
          ? 'site-activity'
          : rawRequested === 'email-queue'
            ? 'site-settings'
            : rawRequested === 'manager-desk' || resolveCommitteeDeskSlugToRole(rawRequested) !== null
              ? 'committee-desk'
              : rawRequested === 'ballot'
                ? 'voting'
                : rawRequested === 'notification'
                  ? 'notifications'
                  : !access.isAdmin &&
                      (rawRequested === 'monthly-contribution' ||
                        rawRequested === 'qard-hasan' ||
                        rawRequested === 'quard-hasan')
                    ? 'my-amanah'
                    : rawRequested === 'quard-hasan'
                      ? 'qard-hasan'
                      : rawRequested;

  return KNOWN_DASHBOARD_SECTIONS.has(aliased as DashboardSectionId)
    ? (aliased as DashboardSectionId)
    : null;
}

export function canActiveRoleOpenSection(
  sectionId: DashboardSectionId,
  access: DashboardRoleAccess
): boolean {
  if (!canAccessDashboardSection(sectionId, access)) {
    return false;
  }
  const sidebar = getRoleSidebarSections(access.activeSessionRole);
  if (!sidebar || sectionId === 'member-profile') {
    return true;
  }
  if (sidebar.includes(sectionId)) {
    return true;
  }
  // Sub-tabs merged into parent hubs keep their deep-link access gated by role.
  if (sectionId === 'monthly-payment-orders') {
    return sidebar.includes('balance-sheet');
  }
  if (sectionId === 'transaction-history') {
    return sidebar.includes('balance-sheet') && access.activeSessionRole !== 'bank_holder';
  }
  if (sectionId === 'statistics') {
    return sidebar.includes('fund-overview');
  }
  return false;
}

export function getAllowedSessionRolesForSection(sectionId: DashboardSectionId): SessionRole[] {
  return ALL_SESSION_ROLES.filter((role) =>
    canActiveRoleOpenSection(sectionId, resolveRoleAccessForSessionRole(role))
  );
}

export function getAllowedSessionRolesForDeskTab(tab: CommitteeDeskTab): SessionRole[] {
  return ALL_SESSION_ROLES.filter((role) =>
    canAccessCommitteeDeskTab(tab, resolveRoleAccessForSessionRole(role))
  );
}

