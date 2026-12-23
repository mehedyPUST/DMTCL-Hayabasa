import type { CommitteeDeskTab } from '../components/governance/CommitteeDeskView.tsx';
import type {
  Contribution,
  DashboardOverview,
  DashboardSectionId,
  EmailNotification,
  LoanRequest,
  PublicUser,
} from '../types/cooperative.ts';
import {
  computeContributionRateReviewStatus,
  resolveMonthlyContributionTarget,
} from './contributionSchedule.ts';
import { formatBillingMonth, formatDateTime, formatMoney, getDhakaCurrentYearMonth } from './format.ts';
import {
  canAccessCommitteeDeskTab,
  canAccessDashboardSection,
  resolveDashboardRoleAccess,
} from './navigation.ts';
import { computeEffectiveMemberStartMonth, resolveProjectStartMonth } from './projectDates.ts';

export type AlertTone = 'emerald' | 'amber' | 'rose' | 'red' | 'sky' | 'slate';

export type AlertIconKey =
  | 'loan'
  | 'contribution'
  | 'poll'
  | 'meeting'
  | 'account'
  | 'queue'
  | 'notice'
  | 'alert';

export interface BellAlertItem {
  id: string;
  notificationId?: string;
  group: 'treasury' | 'governance';
  tone: AlertTone;
  iconKey: AlertIconKey;
  isPriorityBlink?: boolean;
  categoryLabel: string;
  title: string;
  detail: string;
  timestampLabel: string;
  targetTab: DashboardSectionId;
  managerDeskTab?: CommitteeDeskTab;
  billingMonth?: string;
  settingsFocus?: 'monthly-contribution';
}

export function isMeetingOrNoticeBoardNotification(
  n: Pick<EmailNotification, 'type' | 'relatedId' | 'subject'>
): boolean {
  if (n.type === 'meeting_scheduled') {
    return true;
  }
  if (n.type === 'cooperative_notice') {
    if (n.relatedId?.startsWith('notice-')) {
      return true;
    }
    const subj = (n.subject || '').toLowerCase();
    if (
      subj.startsWith('password reset request') ||
      subj.startsWith('temporary password issued')
    ) {
      return false;
    }
    return true;
  }
  return false;
}

export function isNotificationForUser(
  n: Pick<EmailNotification, 'recipientUserId' | 'recipientEmail'>,
  user: Pick<PublicUser, 'id' | 'email' | 'role'>,
  isCommitteeStaff = false
): boolean {
  if (
    (user.role === 'admin' || isCommitteeStaff) &&
    !n.recipientUserId &&
    !n.recipientEmail
  ) {
    return true;
  }
  return (
    n.recipientUserId === user.id ||
    (Boolean(n.recipientEmail) &&
      Boolean(user.email) &&
      n.recipientEmail.toLowerCase() === user.email.toLowerCase())
  );
}

export interface BuildBellAlertsTranslate {
  (key: string, values?: Record<string, string | number | Date>): string;
  has?: (key: string) => boolean;
}

export function buildBellAlerts({
  user,
  userUnread,
  overview,
  contributions,
  loans,
  tNotif,
  now = new Date(),
}: {
  user: Pick<PublicUser, 'id' | 'role'> & {
    roles?: PublicUser['roles'];
    joinedAt?: string;
    activeSessionRole?: PublicUser['activeSessionRole'];
    sessionRoleLocked?: boolean;
    availableSessionRoles?: PublicUser['availableSessionRoles'];
  };
  userUnread: EmailNotification[];
  overview: DashboardOverview | null;
  contributions: Contribution[];
  loans: LoanRequest[];
  tNotif: BuildBellAlertsTranslate;
  now?: Date;
}): BellAlertItem[] {
  const list: BellAlertItem[] = [];
  const ccy = overview?.config.currency || 'BDT';
  const roleAccess = resolveDashboardRoleAccess(user, overview?.personal);
  const {
    isAdmin,
    isAccountsMember,
    isShuraMember,
    isBankHolderMember,
    isSmsReceiver,
    isGovernanceCommittee,
  } = roleAccess;
  const hasDesignatedSmsReceiver = Boolean(overview?.personal.hasDesignatedSmsReceiver);
  const hasSeatedAccountsCommittee = Boolean(overview?.personal.hasSeatedAccountsCommittee);
  const canDeskQard = canAccessCommitteeDeskTab('qard-hasan', roleAccess);
  const canDeskContributions = canAccessCommitteeDeskTab('contributions', roleAccess);
  const canAccessRegistry = canAccessDashboardSection('member-registry', roleAccess);
  const canAccessMemberQard = canAccessDashboardSection('qard-hasan', roleAccess);
  const canAccessMemberContribs = canAccessDashboardSection('monthly-contribution', roleAccess);
  const canAccessMyAmanah = canAccessDashboardSection('my-amanah', roleAccess);
  const currentMonth = getDhakaCurrentYearMonth(now).monthKey;
  const currentMonthLabel = formatBillingMonth(currentMonth);
  const coveredLoanIds = new Set<string>();
  let hasReminderNotif = false;

  const resolveTypeTitle = (type: string, fallback: string) => {
    const key = `types.${type}`;
    if (tNotif.has) {
      return tNotif.has(key) ? tNotif(key) : fallback;
    }
    try {
      return tNotif(key);
    } catch {
      return fallback;
    }
  };

  userUnread.forEach((n) => {
    const timestampLabel = formatDateTime(n.createdAt);
    const subjLower = (n.subject || '').toLowerCase();

    if (n.type === 'loan_approved_confirmation' || n.type === 'loan_disbursed_active') {
      if (n.relatedId) coveredLoanIds.add(n.relatedId);
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: 'emerald',
        iconKey: 'loan',
        categoryLabel: tNotif('bell.categoryLoan'),
        title: resolveTypeTitle(n.type, tNotif('types.loan_approved_confirmation')),
        detail: n.subject,
        timestampLabel,
        targetTab: canAccessMemberQard ? 'qard-hasan' : 'voting',
      });
    } else if (n.type === 'loan_shura_review_requested') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'governance',
        tone: 'amber',
        iconKey: 'loan',
        categoryLabel: tNotif('bell.categoryLoan'),
        title: resolveTypeTitle('loan_shura_review_requested', n.subject),
        detail: n.subject,
        timestampLabel,
        targetTab: canDeskQard
          ? 'committee-desk'
          : canAccessMemberQard
            ? 'qard-hasan'
            : 'notifications',
        managerDeskTab: canDeskQard ? 'qard-hasan' : undefined,
      });
    } else if (n.type === 'loan_shura_declined') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: 'rose',
        iconKey: 'alert',
        categoryLabel: tNotif('bell.categoryLoan'),
        title: resolveTypeTitle('loan_shura_declined', n.subject),
        detail: n.subject,
        timestampLabel,
        targetTab: canAccessMemberQard
          ? 'qard-hasan'
          : canDeskQard
            ? 'committee-desk'
            : 'notifications',
        managerDeskTab: !canAccessMemberQard && canDeskQard ? 'qard-hasan' : undefined,
      });
    } else if (n.type === 'loan_shura_all_signed' || n.type === 'loan_accounts_handover') {
      if (n.relatedId) coveredLoanIds.add(n.relatedId);
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: 'emerald',
        iconKey: 'loan',
        categoryLabel: tNotif('bell.categoryLoan'),
        title: resolveTypeTitle(n.type, n.subject),
        detail: n.subject,
        timestampLabel,
        targetTab: canAccessMemberQard
          ? 'qard-hasan'
          : canDeskQard
            ? 'committee-desk'
            : 'notifications',
        managerDeskTab: !canAccessMemberQard && canDeskQard ? 'qard-hasan' : undefined,
      });
    } else if (n.type === 'loan_rejected_notice') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: 'rose',
        iconKey: 'alert',
        categoryLabel: tNotif('bell.categoryLoan'),
        title: tNotif('types.loan_rejected_notice'),
        detail: n.subject,
        timestampLabel,
        targetTab: canAccessMemberQard ? 'qard-hasan' : 'notifications',
      });
    } else if (n.type === 'contribution_placed_manager') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: 'amber',
        iconKey: 'contribution',
        categoryLabel: tNotif('bell.categoryContribution'),
        title: tNotif('types.contribution_placed_manager'),
        detail: n.subject,
        timestampLabel,
        targetTab: canDeskContributions
          ? 'committee-desk'
          : canAccessMemberContribs
            ? 'monthly-contribution'
            : 'notifications',
        managerDeskTab: canDeskContributions ? 'contributions' : undefined,
      });
    } else if (n.type === 'contribution_accepted' || n.type === 'contribution_rejected') {
      const isAccepted = n.type === 'contribution_accepted';
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: isAccepted ? 'emerald' : 'rose',
        iconKey: isAccepted ? 'contribution' : 'alert',
        categoryLabel: tNotif('bell.categoryContribution'),
        title: isAccepted
          ? tNotif('types.contribution_accepted')
          : tNotif('types.contribution_rejected'),
        detail: n.subject,
        timestampLabel,
        targetTab: canAccessMemberContribs ? 'monthly-contribution' : 'notifications',
      });
    } else if (n.type === 'monthly_contribution_reminder') {
      hasReminderNotif = true;
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: 'amber',
        iconKey: 'contribution',
        categoryLabel: tNotif('bell.categoryContribution'),
        title: tNotif('bell.pendingContributionReminder'),
        detail: n.subject,
        timestampLabel,
        targetTab: canAccessMemberContribs ? 'monthly-contribution' : 'notifications',
        billingMonth: canAccessMemberContribs ? currentMonth : undefined,
      });
    } else if (n.type === 'loan_repayment_rejected' || n.type === 'loan_repayment_notice') {
      const isRejected = n.type === 'loan_repayment_rejected';
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: isRejected ? 'rose' : 'emerald',
        iconKey: isRejected ? 'alert' : 'loan',
        categoryLabel: tNotif('bell.categoryLoan'),
        title: isRejected
          ? tNotif('types.loan_repayment_rejected')
          : tNotif('types.loan_repayment_notice'),
        detail: n.subject,
        timestampLabel,
        targetTab: canAccessMemberQard ? 'qard-hasan' : 'notifications',
      });
    } else if (n.type === 'p2p_payment_assigned') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: 'amber',
        iconKey: 'loan',
        categoryLabel: tNotif('bell.categoryLoan'),
        title: resolveTypeTitle('p2p_payment_assigned', n.subject),
        detail: n.subject,
        timestampLabel,
        targetTab: 'notifications',
      });
    } else if (n.type === 'monthly_payment_order_issued') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: 'emerald',
        iconKey: 'contribution',
        categoryLabel: tNotif('bell.categoryLoan'),
        title: resolveTypeTitle('monthly_payment_order_issued', n.subject),
        detail: n.subject,
        timestampLabel,
        targetTab: 'monthly-payment-orders',
      });
    } else if (n.type === 'p2p_assignment_reassignment_needed') {
      const canDeskP2p = canAccessCommitteeDeskTab('p2p-routing', roleAccess);
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: 'rose',
        iconKey: 'alert',
        categoryLabel: tNotif('bell.categoryLoan'),
        title: resolveTypeTitle('p2p_assignment_reassignment_needed', n.subject),
        detail: n.subject,
        timestampLabel,
        targetTab: canDeskP2p ? 'committee-desk' : 'notifications',
        managerDeskTab: canDeskP2p ? 'p2p-routing' : undefined,
      });
    } else if (n.type === 'p2p_assignment_payment_details') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: 'emerald',
        iconKey: 'loan',
        categoryLabel: tNotif('bell.categoryLoan'),
        title: resolveTypeTitle('p2p_assignment_payment_details', n.subject),
        detail: n.subject,
        timestampLabel,
        targetTab: canAccessMemberQard ? 'qard-hasan' : 'notifications',
      });
    } else if (n.type === 'profit_distribution_notice') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'treasury',
        tone: 'emerald',
        iconKey: 'loan',
        categoryLabel: tNotif('bell.categoryProfit'),
        title: tNotif('types.profit_distribution_notice'),
        detail: n.subject,
        timestampLabel,
        targetTab: canAccessMyAmanah ? 'my-amanah' : 'fund-overview',
      });
    } else if (n.type === 'meeting_scheduled') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'governance',
        tone: 'red',
        iconKey: 'meeting',
        isPriorityBlink: true,
        categoryLabel: tNotif('bell.categoryMeeting'),
        title: tNotif('types.meeting_scheduled'),
        detail: n.subject,
        timestampLabel,
        targetTab: 'notifications',
      });
    } else if (n.type === 'cooperative_notice') {
      const isNoticeBoardAlert = isMeetingOrNoticeBoardNotification(n);
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'governance',
        tone: isNoticeBoardAlert ? 'red' : 'slate',
        iconKey: 'notice',
        isPriorityBlink: isNoticeBoardAlert,
        categoryLabel: tNotif('bell.categoryNotice'),
        title: tNotif('types.cooperative_notice'),
        detail: n.subject,
        timestampLabel,
        targetTab: 'notifications',
      });
    } else if (n.type === 'loan_vote_requested' || n.type === 'decision_vote_requested') {
      const isManagerReviewNotice =
        canDeskQard &&
        n.type === 'loan_vote_requested' &&
        (subjLower.includes('initiate vote') || subjLower.includes('ready to initiate'));
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: isManagerReviewNotice ? 'treasury' : 'governance',
        tone: isManagerReviewNotice ? 'amber' : 'sky',
        iconKey: isManagerReviewNotice ? 'queue' : 'poll',
        categoryLabel: isManagerReviewNotice
          ? tNotif('bell.categoryQueue')
          : tNotif('bell.categoryPoll'),
        title:
          n.type === 'decision_vote_requested'
            ? tNotif('types.decision_vote_requested')
            : tNotif('types.loan_vote_requested'),
        detail: n.subject,
        timestampLabel,
        targetTab: isManagerReviewNotice ? 'committee-desk' : 'voting',
        managerDeskTab: isManagerReviewNotice ? 'qard-hasan' : undefined,
      });
    } else if (n.type === 'signup_pending_admin') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'governance',
        tone: 'amber',
        iconKey: 'account',
        categoryLabel: tNotif('bell.categoryAccount'),
        title: tNotif('types.signup_pending_admin'),
        detail: n.subject,
        timestampLabel,
        targetTab: canAccessRegistry ? 'member-registry' : 'notifications',
      });
    } else if (n.type === 'signup_activation_issued') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'governance',
        tone: 'sky',
        iconKey: 'account',
        categoryLabel: tNotif('bell.categoryAccount'),
        title: tNotif('types.signup_activation_issued'),
        detail: n.subject,
        timestampLabel,
        targetTab: 'notifications',
      });
    } else if (n.type === 'signup_approved') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'governance',
        tone: 'emerald',
        iconKey: 'account',
        categoryLabel: tNotif('bell.categoryAccount'),
        title: tNotif('types.signup_approved'),
        detail: n.subject,
        timestampLabel,
        targetTab: 'my-profile',
      });
    } else if (n.type === 'profile_update_requested') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'governance',
        tone: 'amber',
        iconKey: 'account',
        categoryLabel: tNotif('bell.categoryAccount'),
        title: tNotif('types.profile_update_requested'),
        detail: n.subject,
        timestampLabel,
        targetTab: canAccessRegistry ? 'member-registry' : 'notifications',
      });
    } else if (n.type === 'profile_update_reviewed') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'governance',
        tone: 'emerald',
        iconKey: 'account',
        categoryLabel: tNotif('bell.categoryAccount'),
        title: tNotif('types.profile_update_reviewed'),
        detail: n.subject,
        timestampLabel,
        targetTab: 'my-profile',
      });
    } else if (n.type === 'member_code_updated') {
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'governance',
        tone: 'sky',
        iconKey: 'account',
        categoryLabel: tNotif('bell.categoryAccount'),
        title: resolveTypeTitle('member_code_updated', n.subject),
        detail: n.subject,
        timestampLabel,
        targetTab: 'my-profile',
      });
    } else {
      // Exhaustive fallback: ensure no unread inbox notification can ever be silently dropped
      list.push({
        id: `notif-${n.id}`,
        notificationId: n.id,
        group: 'governance',
        tone: 'slate',
        iconKey: 'notice',
        categoryLabel: tNotif('bell.categoryNotice'),
        title: resolveTypeTitle(n.type, n.subject),
        detail: n.subject || n.body,
        timestampLabel,
        targetTab: 'notifications',
      });
    }
  });

  // Surface loans newly approved (awaiting disbursement) if not already represented by an unread alert
  loans
    .filter(
      (l) =>
        l.status === 'approved_pending_disbursement' &&
        !coveredLoanIds.has(l.id) &&
        (l.borrowerId === user.id || canDeskQard)
    )
    .forEach((l) => {
      list.push({
        id: `loan-approved-${l.id}`,
        group: 'treasury',
        tone: 'emerald',
        iconKey: 'loan',
        categoryLabel: tNotif('bell.categoryLoan'),
        title:
          l.borrowerId === user.id
            ? tNotif('bell.yourLoanApproved')
            : tNotif('bell.approvedLoanReadyDisburse'),
        detail: `${l.id} · ${l.borrowerName} · ${formatMoney(l.amount, ccy)}`,
        timestampLabel: formatDateTime(l.approvedAt || l.requestedAt),
        targetTab: canDeskQard
          ? 'committee-desk'
          : canAccessMemberQard
            ? 'qard-hasan'
            : 'notifications',
        managerDeskTab: canDeskQard ? 'qard-hasan' : undefined,
      });
    });

  // Admins do not contribute, so skip personal contribution due reminders for Admins
  if (!isAdmin) {
    const effectiveStartYm = resolveProjectStartMonth(overview?.config);
    const memberEffectiveStartYm = computeEffectiveMemberStartMonth(
      user.joinedAt,
      effectiveStartYm,
      currentMonth
    );
    const isCurrentMonthActive = currentMonth >= memberEffectiveStartYm;
    const myCurrentMonthContribs = contributions.filter(
      (c) => c.userId === user.id && c.billingMonth === currentMonth
    );
    const hasApprovedOrPendingCurrentMonth = myCurrentMonthContribs.some(
      (c) => c.status === 'approved' || c.status === 'pending'
    );
    const myPendingContribs = contributions.filter(
      (c) => c.userId === user.id && c.status === 'pending'
    );

    if (isCurrentMonthActive && !hasReminderNotif && !hasApprovedOrPendingCurrentMonth) {
      const targetAmount = resolveMonthlyContributionTarget(overview?.config, currentMonth);
      list.push({
        id: `due-contrib-${currentMonth}`,
        group: 'treasury',
        tone: 'amber',
        iconKey: 'contribution',
        categoryLabel: tNotif('bell.categoryContribution'),
        title: tNotif('bell.contributionDueTitle', { month: currentMonthLabel }),
        detail: tNotif('bell.contributionDueDetail', { amount: formatMoney(targetAmount, ccy) }),
        timestampLabel: tNotif('bell.currentBillingCycle'),
        targetTab: 'monthly-contribution',
        billingMonth: currentMonth,
      });
    } else if (myPendingContribs.length > 0) {
      list.push({
        id: `pending-contrib-${myPendingContribs[0].id}`,
        group: 'treasury',
        tone: 'amber',
        iconKey: 'contribution',
        categoryLabel: tNotif('bell.categoryContribution'),
        title: tNotif('bell.contributionPendingVerification'),
        detail: tNotif('bell.contributionPendingDetail', {
          month: formatBillingMonth(myPendingContribs[0].billingMonth),
          amount: formatMoney(myPendingContribs[0].amount, ccy),
        }),
        timestampLabel: formatDateTime(myPendingContribs[0].submittedAt),
        targetTab: 'monthly-contribution',
      });
    }
  }

  if ((isShuraMember || isAdmin) && (overview?.treasury.pendingShuraReviewCount || 0) > 0) {
    const count = overview?.treasury.pendingShuraReviewCount || 0;
    const deskLabel = isAdmin
      ? tNotif('view.governanceDesk')
      : isShuraMember
        ? tNotif('view.shuraDesk')
        : isAccountsMember
          ? tNotif('view.accountsDesk')
          : tNotif('view.managerDesk');
    list.push({
      id: 'staff-pending-shura-reviews',
      group: 'governance',
      tone: 'amber',
      iconKey: 'queue',
      categoryLabel: tNotif('bell.categoryQueue'),
      title: tNotif('bell.shuraReviewPendingTitle'),
      detail: tNotif('bell.shuraReviewPendingDetail', { count, desk: deskLabel }),
      timestampLabel: tNotif('bell.shuraDeskQueue'),
      targetTab: 'committee-desk',
      managerDeskTab: 'qard-hasan',
    });
  }

  if ((isGovernanceCommittee || isAdmin) && (overview?.treasury.pendingLoansReviewCount || 0) > 0) {
    const count = overview?.treasury.pendingLoansReviewCount || 0;
    const deskLabel = isAdmin
      ? tNotif('view.governanceDesk')
      : isShuraMember
        ? tNotif('view.shuraDesk')
        : isAccountsMember
          ? tNotif('view.accountsDesk')
          : tNotif('view.managerDesk');
    list.push({
      id: 'staff-pending-loan-reviews',
      group: 'treasury',
      tone: 'amber',
      iconKey: 'queue',
      categoryLabel: tNotif('bell.categoryQueue'),
      title: tNotif('bell.loansAwaitingVoteTitle'),
      detail: tNotif('bell.loansAwaitingVoteDetail', { count, desk: deskLabel }),
      timestampLabel: isAdmin
        ? tNotif('bell.governanceDeskQueue')
        : isShuraMember
          ? tNotif('bell.shuraDeskQueue')
          : isAccountsMember
            ? tNotif('bell.accountsDeskQueue')
            : tNotif('bell.managerDeskQueue'),
      targetTab: 'committee-desk',
      managerDeskTab: 'qard-hasan',
    });
  }

  const canVerifyCentral = hasDesignatedSmsReceiver
    ? isSmsReceiver
    : isAccountsMember || (!hasSeatedAccountsCommittee && isAdmin);
  if (canVerifyCentral && (overview?.treasury.pendingContributionsCount || 0) > 0) {
    const count = overview?.treasury.pendingContributionsCount || 0;
    list.push({
      id: 'staff-pending-contribs',
      group: 'treasury',
      tone: 'amber',
      iconKey: 'queue',
      categoryLabel: tNotif('bell.categoryQueue'),
      title: hasDesignatedSmsReceiver
        ? tNotif('bell.depositsSmsReceiverTitle')
        : tNotif('bell.depositsAwaitingVerificationTitle'),
      detail: tNotif('bell.depositsAwaitingVerificationDetail', { count }),
      timestampLabel: isAccountsMember
        ? tNotif('bell.accountsDeskQueue')
        : isAdmin
          ? tNotif('bell.governanceDeskQueue')
          : isBankHolderMember || isSmsReceiver
            ? tNotif('bell.bankDeskQueue')
            : tNotif('bell.managerDeskQueue'),
      targetTab: 'committee-desk',
      managerDeskTab: 'contributions',
    });
  }

  if (isAdmin && overview?.config) {
    const rateReviewStatus = computeContributionRateReviewStatus(overview.config, now);
    if (rateReviewStatus.isDue) {
      list.push({
        id: `admin-contrib-review-${rateReviewStatus.activeCycleMonth}`,
        group: 'governance',
        tone: 'amber',
        iconKey: 'contribution',
        categoryLabel: tNotif('bell.categoryContribution'),
        title: tNotif('bell.contribReviewDueTitle'),
        detail: tNotif('bell.contribReviewDueDetail', {
          month: formatBillingMonth(rateReviewStatus.activeCycleMonth),
          amount: formatMoney(rateReviewStatus.currentMonthlyRate, ccy),
        }),
        timestampLabel: tNotif('bell.contribReviewWindow', {
          months: rateReviewStatus.intervalMonths,
        }),
        targetTab: 'site-settings',
        settingsFocus: 'monthly-contribution',
      });
    }
  }

  return list;
}
