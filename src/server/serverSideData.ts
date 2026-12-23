import { dehydrate, type DehydratedState } from '@tanstack/react-query';
import { cookies } from 'next/headers';
import { makeQueryClient } from '../lib/queryClient.ts';
import { queryKeys } from '../lib/queryKeys.ts';
import type {
  ConstitutionDocumentInfo,
  Contribution,
  CoopMeeting,
  CoopNotice,
  DashboardOverview,
  DecisionPoll,
  EmailNotification,
  FaqItem,
  HalalProject,
  LoanRequest,
  ProfileChangeRequest,
  PublicAgreementVerification,
  PublicUser,
} from '../types/cooperative.ts';
import { sortFaqItems } from '../utils/faqDefaults.ts';
import { SESSION_COOKIE_NAME, verifySessionTokensToUser } from './auth.ts';
import {
  buildDashboardOverview,
  buildMonthlySheetData,
  canUserViewPoll,
  filterNotificationsForViewer,
  hydrateContributionForViewer,
  hydrateDecisionPollForViewer,
  hydrateHalalProjectForViewer,
  hydrateLoanForViewer,
  hydrateProfileChangeRequestsForViewer,
  verifyDigitalAgreementByToken,
} from './cooperativeService.ts';
import {
  getStorageEngine,
  loadFaqsOnly,
  loadFundConfigOnly,
  loadNoticesOnly,
  loadUserBootstrapSummary,
  loadDatabaseState,
  type StorageEngine,
  type DatabaseState,
} from './database.ts';
import {
  resolveAvailableSessionRoles,
  resolveEffectiveActiveSessionRole,
  sessionRoleToBaseRole,
} from '../utils/roles.ts';
import { getEffectiveMemberCommitteeAccess, getMemberCommitteeAccess } from './loanWorkflowService.ts';

export async function getServerSessionUser(): Promise<PublicUser | null> {
  try {
    const cookieStore = await cookies();
    const tokens = cookieStore
      .getAll(SESSION_COOKIE_NAME)
      .map((entry) => entry.value)
      .filter((val) => Boolean(val && val.trim()));
    if (tokens.length === 0) return null;
    return await verifySessionTokensToUser(tokens);
  } catch {
    return null;
  }
}

export function buildConstitutionFromState(state: DatabaseState): ConstitutionDocumentInfo {
  const cfg = state.fundConfig;
  return {
    constitutionPdfUrl: cfg.constitutionPdfUrl || null,
    constitutionPdfName: cfg.constitutionPdfName || null,
    constitutionUploadedAt: cfg.constitutionUploadedAt || null,
    constitutionUploadedBy: cfg.constitutionUploadedBy || null,
    fundName: cfg.fundName,
  };
}

export function buildFaqsFromState(state: DatabaseState): { faqs: FaqItem[] } {
  return {
    faqs: sortFaqItems(Array.isArray(state.faqs) ? state.faqs : []),
  };
}

export function buildNoticesFromState(state: DatabaseState): { notices: CoopNotice[] } {
  const notices = [...(state.notices || [])].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return b.createdAt.localeCompare(a.createdAt);
  });
  return { notices };
}

export function buildBootstrapStatusFromState(state: DatabaseState): {
  hasMembers: boolean;
  activeMembersCount: number;
  storageEngine: StorageEngine;
} {
  return {
    hasMembers: state.users.length > 0,
    activeMembersCount: state.users.filter((u) => u.status === 'active').length,
    storageEngine: getStorageEngine(),
  };
}

export function buildReferencesFromState(state: DatabaseState): {
  members: Array<{ name: string; memberCode: string }>;
  hasMembers: boolean;
} {
  return {
    members: state.users
      .filter((u) => u.status === 'active')
      .map((u) => ({ name: u.name, memberCode: u.memberCode })),
    hasMembers: state.users.length > 0,
  };
}

export function buildDashboardBundleFromState(
  state: DatabaseState,
  viewer: PublicUser
): {
  overview: DashboardOverview;
  contributions: { contributions: Contribution[] };
  loans: { loans: LoanRequest[] };
  halalProjects: { projects: HalalProject[] };
  notifications: { notifications: EmailNotification[] };
  polls: { polls: DecisionPoll[] };
  meetings: { meetings: CoopMeeting[] };
  profileChangeRequests: { requests: ProfileChangeRequest[] };
} {
  const committeeAccess = getEffectiveMemberCommitteeAccess(state, viewer);
  const isContributionReviewer =
    viewer.role === 'admin' ||
    committeeAccess.isAccountsMember ||
    committeeAccess.isShuraMember ||
    committeeAccess.isBankHolderMember ||
    committeeAccess.isSmsReceiver;
  const notificationsList = filterNotificationsForViewer(state, viewer);

  const meetingsList = [...(state.meetings || [])]
    .filter((m) => {
      if (m.audience === 'shura_committee') {
        return viewer.role === 'admin' || committeeAccess.isShuraMember;
      }
      if (m.audience === 'accounts_committee') {
        return viewer.role === 'admin' || committeeAccess.isAccountsMember;
      }
      return true;
    })
    .sort((a, b) => b.scheduledFor.localeCompare(a.scheduledFor));

  const contributionsList = isContributionReviewer
    ? state.contributions
    : state.contributions.filter(
        (c) =>
          c.userId === viewer.id ||
          (c.settlementChannel === 'p2p' && c.p2pRecipientUserId === viewer.id)
      );

  const profileRequestsList = hydrateProfileChangeRequestsForViewer(state, viewer);

  return {
    overview: buildDashboardOverview(state, viewer),
    contributions: {
      contributions: contributionsList.map((c) => hydrateContributionForViewer(c, viewer, state)),
    },
    loans: {
      loans: state.loans.map((l) => hydrateLoanForViewer(l, viewer, state)),
    },
    halalProjects: {
      projects: state.halalProjects.map((p) => hydrateHalalProjectForViewer(p, viewer)),
    },
    notifications: {
      notifications: notificationsList,
    },
    polls: {
      polls: (state.decisionPolls || [])
        .filter((p) => canUserViewPoll(p, state, viewer))
        .map((p) => hydrateDecisionPollForViewer(p, viewer, state)),
    },
    meetings: {
      meetings: meetingsList,
    },
    profileChangeRequests: {
      requests: profileRequestsList,
    },
  };
}

export async function prefetchHomePageState(): Promise<DehydratedState> {
  const queryClient = makeQueryClient();
  try {
    const [faqs, fundConfig, user] = await Promise.all([
      loadFaqsOnly(),
      loadFundConfigOnly(),
      getServerSessionUser(),
    ]);
    const constitution: ConstitutionDocumentInfo = {
      constitutionPdfUrl: fundConfig.constitutionPdfUrl || null,
      constitutionPdfName: fundConfig.constitutionPdfName || null,
      constitutionUploadedAt: fundConfig.constitutionUploadedAt || null,
      constitutionUploadedBy: fundConfig.constitutionUploadedBy || null,
      fundName: fundConfig.fundName,
    };

    const notices =
      user && user.status === 'active'
        ? [...(await loadNoticesOnly())].sort((a, b) => {
            const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
            if (pinDiff !== 0) return pinDiff;
            return b.createdAt.localeCompare(a.createdAt);
          })
        : null;

    await Promise.all([
      queryClient.prefetchQuery({
        queryKey: queryKeys.public.faqs(),
        queryFn: async () => ({ faqs }),
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.public.constitution(),
        queryFn: async () => constitution,
      }),
      ...(user && user.status === 'active' && notices
        ? [
            queryClient.prefetchQuery({
              queryKey: queryKeys.auth.me(),
              queryFn: async () => ({ user }),
            }),
            queryClient.prefetchQuery({
              queryKey: queryKeys.public.notices(),
              queryFn: async () => ({ notices }),
            }),
          ]
        : []),
    ]);
  } catch (err) {
    console.warn('[SSR] Home page prefetch skipped:', err);
  }
  return dehydrate(queryClient);
}

export async function prefetchRulesPageState(): Promise<DehydratedState> {
  const queryClient = makeQueryClient();
  try {
    const [fundConfig, faqs] = await Promise.all([loadFundConfigOnly(), loadFaqsOnly()]);
    const constitution: ConstitutionDocumentInfo = {
      constitutionPdfUrl: fundConfig.constitutionPdfUrl || null,
      constitutionPdfName: fundConfig.constitutionPdfName || null,
      constitutionUploadedAt: fundConfig.constitutionUploadedAt || null,
      constitutionUploadedBy: fundConfig.constitutionUploadedBy || null,
      fundName: fundConfig.fundName,
    };
    await Promise.all([
      queryClient.prefetchQuery({
        queryKey: queryKeys.public.constitution(),
        queryFn: async () => constitution,
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.public.faqs(),
        queryFn: async () => ({ faqs }),
      }),
    ]);
  } catch (err) {
    console.warn('[SSR] Rules page prefetch skipped:', err);
  }
  return dehydrate(queryClient);
}

export async function prefetchSignUpPageState(): Promise<DehydratedState> {
  const queryClient = makeQueryClient();
  try {
    const [summary, fundConfig] = await Promise.all([
      loadUserBootstrapSummary(),
      loadFundConfigOnly(),
    ]);
    const constitution: ConstitutionDocumentInfo = {
      constitutionPdfUrl: fundConfig.constitutionPdfUrl || null,
      constitutionPdfName: fundConfig.constitutionPdfName || null,
      constitutionUploadedAt: fundConfig.constitutionUploadedAt || null,
      constitutionUploadedBy: fundConfig.constitutionUploadedBy || null,
      fundName: fundConfig.fundName,
    };
    await Promise.all([
      queryClient.prefetchQuery({
        queryKey: queryKeys.auth.references(),
        queryFn: async () => ({
          members: summary.activeReferences,
          hasMembers: summary.hasMembers,
        }),
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.auth.bootstrapStatus(),
        queryFn: async () => ({
          hasMembers: summary.hasMembers,
          activeMembersCount: summary.activeMembersCount,
          storageEngine: getStorageEngine(),
        }),
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.public.constitution(),
        queryFn: async () => constitution,
      }),
    ]);
  } catch (err) {
    console.warn('[SSR] SignUp page prefetch skipped:', err);
  }
  return dehydrate(queryClient);
}

export async function prefetchLoginPageState(): Promise<DehydratedState> {
  const queryClient = makeQueryClient();
  try {
    const summary = await loadUserBootstrapSummary();
    await queryClient.prefetchQuery({
      queryKey: queryKeys.auth.bootstrapStatus(),
      queryFn: async () => ({
        hasMembers: summary.hasMembers,
        activeMembersCount: summary.activeMembersCount,
        storageEngine: getStorageEngine(),
      }),
    });
  } catch (err) {
    console.warn('[SSR] Login page prefetch skipped:', err);
  }
  return dehydrate(queryClient);
}

export async function prefetchDashboardPageState(): Promise<DehydratedState> {
  const queryClient = makeQueryClient();
  try {
    const user = await getServerSessionUser();
    if (!user || user.status !== 'active') {
      return dehydrate(queryClient);
    }

    const state = await loadDatabaseState();
    const rawAccess = getMemberCommitteeAccess(state, user.id);
    const availableSessionRoles = resolveAvailableSessionRoles(user, rawAccess);
    const activeSessionRole = resolveEffectiveActiveSessionRole(
      availableSessionRoles,
      user.activeSessionRole,
      user.role
    );
    const enrichedUser: PublicUser = {
      ...user,
      role: user.sessionRoleLocked ? sessionRoleToBaseRole(activeSessionRole) : user.role,
      activeSessionRole,
      availableSessionRoles,
      ...(user.sessionRoleLocked ? { sessionRoleLocked: true } : {}),
    };
    const bundle = buildDashboardBundleFromState(state, enrichedUser);
    const now = new Date();
    const currentMonthKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
    }).format(now);
    const currentMonthlySheet = buildMonthlySheetData(state, currentMonthKey);

    await Promise.all([
      queryClient.prefetchQuery({
        queryKey: queryKeys.auth.me(),
        queryFn: async () => ({ user: enrichedUser }),
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.dashboard.overview(),
        queryFn: async () => bundle.overview,
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.dashboard.contributions(),
        queryFn: async () => bundle.contributions,
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.dashboard.loans(),
        queryFn: async () => bundle.loans,
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.dashboard.halalProjects(),
        queryFn: async () => bundle.halalProjects,
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.dashboard.notifications(),
        queryFn: async () => bundle.notifications,
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.dashboard.polls(),
        queryFn: async () => bundle.polls,
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.dashboard.meetings(),
        queryFn: async () => bundle.meetings,
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.dashboard.profileChangeRequests(),
        queryFn: async () => bundle.profileChangeRequests,
      }),
      queryClient.prefetchQuery({
        queryKey: queryKeys.dashboard.balanceSheet(currentMonthKey),
        queryFn: async () => currentMonthlySheet,
      }),
    ]);
  } catch (err) {
    console.warn('[SSR] Dashboard prefetch skipped:', err);
  }
  return dehydrate(queryClient);
}

export async function getPublicAgreementVerification(
  token: string
): Promise<{ verification: PublicAgreementVerification | null; projectHeading: string }> {
  try {
    const state = await loadDatabaseState();
    const projectHeading = state.fundConfig?.fundName?.trim() || 'Hayabasa Housing Fund';
    const verification = verifyDigitalAgreementByToken(state, token);
    return { verification, projectHeading };
  } catch (err) {
    console.warn('[SSR] Public agreement verification lookup failed:', err);
    return { verification: null, projectHeading: 'Hayabasa Housing Fund' };
  }
}

export async function getPublicFundHeading(): Promise<string> {
  try {
    const cfg = await loadFundConfigOnly();
    return cfg.fundName?.trim() || 'Hayabasa Housing Fund';
  } catch {
    return 'Hayabasa Housing Fund';
  }
}

