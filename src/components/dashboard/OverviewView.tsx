'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CalendarCheck,
  CheckCircle2,
  ChevronRight,
  Clock,
  HandCoins,
  MailWarning,
  RefreshCw,
  ShieldCheck,
  Users,
  Vote,
  Wallet,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useLocale, useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import type { AppLocale } from '../../i18n/config.ts';
import type {
  Saving,
  DashboardOverview,
  DashboardSectionId,
  QardHasanRequest,
  PublicUser,
} from '../../types/cooperative.ts';
import { computeSavingRateReviewStatus } from '../../utils/contributionSchedule.ts';
import { formatBillingMonth, formatMoney, formatShortDate } from '../../utils/format.ts';
import {
  canAccessCommitteeDeskTab,
  getDeskLabel,
  resolveDashboardRoleAccess,
} from '../../utils/navigation.ts';
import { collectIncomingP2pAckItems } from '../../utils/p2pAckItems.ts';
import { resolveProjectStartDate } from '../../utils/projectDates.ts';
import { computeCharterProgressPct } from '../../utils/statisticsAnalytics.ts';
import type { CommitteeDeskTab } from '../governance/CommitteeDeskView.tsx';
import { P2pRecipientAckDashboardCard } from '../contributions/P2pRecipientAckWindow.tsx';
import { StatusText } from '../layout/StatusText.tsx';

interface OverviewViewProps {
  overview: DashboardOverview | null;
  savings?: Saving[];
  qardHasans: QardHasanRequest[];
  user: PublicUser;
  loading: boolean;
  overviewError?: boolean;
  overviewErrorMessage?: string;
  onRetryOverview?: () => void;
  onNavigate: (section: DashboardSectionId) => void;
  onOpenManagerDeskTab?: (tab: CommitteeDeskTab) => void;
  onOpenMonthlyRateSettings?: () => void;
  onViewMemberProfile?: (userId: string) => void;
  onOpenP2pAckWindow?: (focusedKey?: string) => void;
}

type ClearanceFilter = 'all' | 'cleared' | 'pending' | 'due';

const SURFACE_CLASS =
  'bg-white/95 dark:bg-[#001E2B]/92 backdrop-blur-xl border border-slate-200/85 dark:border-[#163948] rounded-2xl';

export function OverviewView({
  overview,
  savings = [],
  qardHasans,
  user,
  loading,
  overviewError = false,
  overviewErrorMessage,
  onRetryOverview,
  onNavigate,
  onOpenManagerDeskTab,
  onOpenMonthlyRateSettings,
  onViewMemberProfile,
  onOpenP2pAckWindow,
}: OverviewViewProps) {
  const locale = useLocale() as AppLocale;
  const t = useTranslations('Dashboard');
  const tOv = useTranslations('Dashboard.overviewView');
  const tNav = useTranslations('Navigation');
  const tCommon = useTranslations('Common');
  const [clearanceFilter, setClearanceFilter] = useState<ClearanceFilter>('all');

  const isAdminUser = user.role === 'admin';
  const overviewProjectStartDate = resolveProjectStartDate(overview?.config);
  const incomingP2pAckItems = useMemo(() => {
    if (isAdminUser || user.status !== 'active') return [];
    return collectIncomingP2pAckItems({
      savings,
      qardHasans,
      recipientUserId: user.id,
      projectStartDate: overviewProjectStartDate,
    });
  }, [isAdminUser, user.status, user.id, savings, qardHasans, overviewProjectStartDate]);

  if (loading && !overviewError) {
    return (
      <div className="space-y-4">
        <div className={`${SURFACE_CLASS} p-5 flex items-center justify-between gap-4`}>
          <div className="space-y-2 flex-1">
            <Skeleton width={260} height={13} />
            <Skeleton width={340} height={24} />
          </div>
          <div className="flex gap-2">
            <Skeleton width={132} height={40} borderRadius={12} />
            <Skeleton width={116} height={40} borderRadius={12} />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[1, 2, 3].map((k) => (
            <div key={k} className={`${SURFACE_CLASS} p-4 sm:p-5 space-y-2.5`}>
              <Skeleton width="55%" height={13} />
              <Skeleton width="72%" height={28} />
              <Skeleton width="68%" height={12} />
            </div>
          ))}
        </div>
        <div className={`${SURFACE_CLASS} p-5 space-y-4`}>
          <Skeleton width={220} height={16} />
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((k) => (
              <div key={k} className="space-y-2">
                <Skeleton width="60%" height={12} />
                <Skeleton width="75%" height={20} />
                <Skeleton height={6} borderRadius={999} />
              </div>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className={`xl:col-span-7 ${SURFACE_CLASS} p-5 space-y-3`}>
            <Skeleton width={210} height={18} />
            {[1, 2, 3, 4].map((k) => (
              <Skeleton key={k} height={44} borderRadius={10} />
            ))}
          </div>
          <div className={`xl:col-span-5 ${SURFACE_CLASS} p-5 space-y-3`}>
            <Skeleton width={190} height={18} />
            {[1, 2, 3, 4].map((k) => (
              <Skeleton key={k} height={36} borderRadius={8} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!overview) {
    return (
      <div
        role="alert"
        className="rounded-2xl border border-amber-200/90 dark:border-amber-900/60 bg-white/95 dark:bg-[#001E2B]/95 p-6 text-center space-y-3"
      >
        <div className="w-11 h-11 mx-auto rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
          <AlertTriangle className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            {tOv('loadErrorTitle')}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            {overviewErrorMessage || tOv('loadErrorDesc')}
          </p>
        </div>
        <div className="flex items-center justify-center gap-2.5 pt-1">
          {onRetryOverview && (
            <button
              type="button"
              onClick={onRetryOverview}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>{tCommon('retry')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined') {
                window.location.reload();
              }
            }}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-sm font-medium cursor-pointer"
          >
            {tCommon('refreshPage')}
          </button>
        </div>
      </div>
    );
  }

  const { config, treasury, personal, phase, daysUntilMaturity } = overview;
  const ccy = config.currency;
  const projectStartDate = resolveProjectStartDate(config);
  const charterProgressPct = computeCharterProgressPct(projectStartDate, config.maturityDate);
  const roleAccess = resolveDashboardRoleAccess(user, personal);
  const { isAdmin, isAccountsMember, isShuraMember, isGovernanceCommittee } = roleAccess;
  const activeDeskLabel = getDeskLabel(
    roleAccess.baseRole,
    locale,
    roleAccess.activeSessionRole
  );
  const canDeskQard = canAccessCommitteeDeskTab('qard-hasan', roleAccess);
  const canDeskSavings = canAccessCommitteeDeskTab('savings', roleAccess);
  const canDeskInstallments = canAccessCommitteeDeskTab('installments', roleAccess);

  const myActiveOrPendingQardHasan = !isAdmin
    ? qardHasans.find(
        (l) =>
          (l.borrowerId === user.id ||
            (Boolean(user.memberCode) && l.borrowerCode === user.memberCode)) &&
          [
            'pending_shura_review',
            'shura_declined',
            'pending_accounts_decision',
            'deferred_next_month',
            'pending_manager_review',
            'pending_vote',
            'approved_pending_disbursement',
            'active',
          ].includes(l.status)
      ) ||
      (personal.eligibility?.activeQardHasanId
        ? qardHasans.find(
            (l) =>
              l.id === personal.eligibility.activeQardHasanId &&
              l.status !== 'rejected' &&
              l.status !== 'repaid'
          ) || null
        : null)
    : null;

  const pendingAccountsDecisionCount = qardHasans.filter(
    (l) => l.status === 'pending_accounts_decision'
  ).length;
  const readyForDisbursementCount = qardHasans.filter(
    (l) => l.status === 'approved_pending_disbursement'
  ).length;
  const payoutBreakdownMatches =
    pendingAccountsDecisionCount + readyForDisbursementCount === treasury.pendingDisbursementsCount &&
    (pendingAccountsDecisionCount > 0 || readyForDisbursementCount > 0);
  const pendingQardHasanReviewTotal =
    treasury.pendingQardHasansReviewCount + treasury.pendingShuraReviewCount;
  const totalQueueCount =
    pendingQardHasanReviewTotal +
    treasury.pendingVotesCount +
    treasury.pendingSavingsCount +
    treasury.pendingDisbursementsCount +
    treasury.pendingRepaymentsCount;

  const thisMonthSavingPct =
    treasury.thisMonthSavingTarget > 0
      ? Math.min(
          100,
          Math.round(
            (treasury.thisMonthSavingCollected / treasury.thisMonthSavingTarget) * 100
          )
        )
      : 0;
  const thisMonthInstallmentPct =
    treasury.thisMonthHasanInstallmentNeed > 0
      ? Math.min(
          100,
          Math.round(
            (treasury.thisMonthHasanInstallmentCollected / treasury.thisMonthHasanInstallmentNeed) *
              100
          )
        )
      : 0;
  const thisMonthClearancePct =
    treasury.thisMonthClearanceTotalMembers > 0
      ? Math.round(
          (treasury.thisMonthClearanceClearedMembers / treasury.thisMonthClearanceTotalMembers) * 100
        )
      : 0;

  const clearanceCounts = {
    all: treasury.thisMonthMemberClearance.length,
    cleared: treasury.thisMonthMemberClearance.filter((e) => e.status === 'cleared').length,
    pending: treasury.thisMonthMemberClearance.filter((e) => e.status === 'pending').length,
    due: treasury.thisMonthMemberClearance.filter(
      (e) => e.status !== 'cleared' && e.status !== 'pending'
    ).length,
  };
  const filteredClearance = treasury.thisMonthMemberClearance.filter((entry) => {
    if (clearanceFilter === 'all') return true;
    if (clearanceFilter === 'cleared') return entry.status === 'cleared';
    if (clearanceFilter === 'pending') return entry.status === 'pending';
    return entry.status !== 'cleared' && entry.status !== 'pending';
  });

  // Collect priority action items into a single calm, structured list instead of stacked rainbow banners
  const actionAlerts: Array<{
    id: string;
    tone: 'amber' | 'teal' | 'red';
    Icon: typeof ShieldCheck;
    title: string;
    description?: string;
    actionLabel?: string;
    onAction?: () => void;
  }> = [];

  if (!isAdmin && isShuraMember && (personal.pendingMyShuraSignatureCount || 0) > 0) {
    actionAlerts.push({
      id: 'shura-signature',
      tone: 'amber',
      Icon: ShieldCheck,
      title: tOv('shuraPendingActionTitle', { count: personal.pendingMyShuraSignatureCount || 0 }),
      description: tOv('shuraPendingActionDesc'),
      actionLabel: t('alerts.openQardHasan'),
      onAction: () =>
        onOpenManagerDeskTab ? onOpenManagerDeskTab('qard-hasan') : onNavigate('qard-hasan'),
    });
  }
  if (!isAdmin && isAccountsMember && (personal.pendingAccountsDisbursementCount || 0) > 0) {
    actionAlerts.push({
      id: 'accounts-disburse',
      tone: 'teal',
      Icon: HandCoins,
      title: tOv('accountsDisburseActionTitle', {
        count: personal.pendingAccountsDisbursementCount || 0,
      }),
      description: tOv('accountsDisburseActionDesc'),
      actionLabel: t('alerts.openQardHasan'),
      onAction: () =>
        canDeskQard && onOpenManagerDeskTab
          ? onOpenManagerDeskTab('qard-hasan')
          : onNavigate('qard-hasan'),
    });
  }
  if (treasury.overdueInstallmentsCount > 0) {
    actionAlerts.push({
      id: 'overdue-installments',
      tone: 'red',
      Icon: AlertTriangle,
      title: `${treasury.overdueInstallmentsCount} ${
        treasury.overdueInstallmentsCount === 1 ? tOv('overdueSingle') : tOv('overdueMulti')
      }`,
      description:
        !isAdmin && !personal.eligibility.noOverdueInstallments
          ? tOv('overdueMemberNotice', { count: personal.eligibility.overdueCount ?? 0 })
          : tOv('overdueCoopNotice'),
      actionLabel: !isAdmin ? t('alerts.inspectRepayments') : undefined,
      onAction: !isAdmin ? () => onNavigate('qard-hasan') : undefined,
    });
  }
  if (isAdmin && treasury.pendingMembersCount > 0) {
    actionAlerts.push({
      id: 'admin-pending-members',
      tone: 'amber',
      Icon: Users,
      title: `${treasury.pendingMembersCount} ${
        treasury.pendingMembersCount === 1 ? tOv('pendingAppSingle') : tOv('pendingAppMulti')
      }`,
      actionLabel: t('alerts.reviewUsersRoles'),
      onAction: () => onNavigate('member-registry'),
    });
  }
  if (isAdmin && (treasury.emailQueueAttentionCount || 0) > 0) {
    actionAlerts.push({
      id: 'admin-email-queue',
      tone: 'teal',
      Icon: MailWarning,
      title: tOv('emailQueueAlertTitle', { count: treasury.emailQueueAttentionCount || 0 }),
      description: tOv('emailQueueAlertDesc'),
      actionLabel: tOv('openSiteSettingsBtn'),
      onAction: () => onNavigate('site-settings'),
    });
  }

  interface QueueRowItem {
    id: string;
    step?: number;
    label: string;
    owner: string;
    hint: string;
    count: number;
    tone: 'amber' | 'emerald' | 'teal';
    Icon: typeof Clock;
    isMyAction: boolean;
    onClick: () => void;
  }

  const qardPipelineRows: QueueRowItem[] = [
    {
      id: 'qard-hasan-reviews',
      step: 1,
      label: tOv('queueShuraReviewTitle'),
      owner: tOv('queueShuraReviewOwner'),
      hint: canDeskQard
        ? tOv('queueShuraReviewDeskHint', { desk: activeDeskLabel })
        : tOv('queueShuraReviewViewHint'),
      count: pendingQardHasanReviewTotal,
      tone: 'amber',
      Icon: Clock,
      isMyAction:
        isAdmin ||
        isShuraMember ||
        (treasury.pendingQardHasansReviewCount > 0 && isAccountsMember),
      onClick: () =>
        canDeskQard && onOpenManagerDeskTab
          ? onOpenManagerDeskTab('qard-hasan')
          : onNavigate(canDeskQard ? 'committee-desk' : 'qard-hasan'),
    },
    {
      id: 'votes',
      step: 2,
      label: tOv('queueBallotTitle'),
      owner: tOv('queueBallotOwner'),
      hint: tOv('queueBallotHint'),
      count: treasury.pendingVotesCount,
      tone: 'amber',
      Icon: Vote,
      isMyAction: !isAdmin,
      onClick: () => onNavigate('voting'),
    },
    {
      id: 'disbursements',
      step: 3,
      label: tOv('queuePayoutTitle'),
      owner: tOv('queuePayoutOwner'),
      hint: payoutBreakdownMatches
        ? tOv('queuePayoutBreakdownHint', {
            decision: pendingAccountsDecisionCount,
            payout: readyForDisbursementCount,
          })
        : canDeskQard
          ? tOv('queuePayoutDeskHint', { desk: activeDeskLabel })
          : tOv('queuePayoutViewHint'),
      count: treasury.pendingDisbursementsCount,
      tone: 'teal',
      Icon: ShieldCheck,
      isMyAction: isAdmin || isAccountsMember,
      onClick: () => {
        if (canDeskQard && onOpenManagerDeskTab) {
          onOpenManagerDeskTab('qard-hasan');
        } else {
          onNavigate(canDeskQard ? 'committee-desk' : 'qard-hasan');
        }
      },
    },
  ];

  const paymentVerificationRows: QueueRowItem[] = [
    {
      id: 'deposits',
      label: tOv('queueSavingsTitle'),
      owner: tOv('queueSavingsOwner'),
      hint: canDeskSavings
        ? tOv('queueSavingsDeskHint', { desk: activeDeskLabel })
        : tOv('queueSavingsViewHint'),
      count: treasury.pendingSavingsCount,
      tone: 'emerald',
      Icon: Wallet,
      isMyAction: canDeskSavings,
      onClick: () => {
        if (canDeskSavings && onOpenManagerDeskTab) {
          onOpenManagerDeskTab('savings');
        } else {
          onNavigate(
            canDeskSavings
              ? 'committee-desk'
              : isAdmin || isGovernanceCommittee
                ? 'transaction-history'
                : 'monthly-savings'
          );
        }
      },
    },
    {
      id: 'repayments',
      label: tOv('queueInstallmentsTitle'),
      owner: tOv('queueInstallmentsOwner'),
      hint: canDeskInstallments
        ? tOv('queueInstallmentsDeskHint', { desk: activeDeskLabel })
        : tOv('queueInstallmentsViewHint'),
      count: treasury.pendingRepaymentsCount,
      tone: 'teal',
      Icon: CheckCircle2,
      isMyAction: canDeskInstallments,
      onClick: () => {
        if (canDeskInstallments && onOpenManagerDeskTab) {
          onOpenManagerDeskTab('installments');
        } else {
          onNavigate(
            canDeskInstallments
              ? 'committee-desk'
              : isAdmin || isGovernanceCommittee
                ? 'transaction-history'
                : 'qard-hasan'
          );
        }
      },
    },
  ];

  const rateReviewStatus = isAdmin ? computeSavingRateReviewStatus(config) : null;
  const maxEligibleQardHasan = personal.eligibility?.effectiveMaxQardHasanAmount ?? config.maxQardHasanAmount;
  const savingRemaining = Math.max(
    0,
    treasury.thisMonthSavingTarget - treasury.thisMonthSavingCollected
  );
  const installmentRemaining = Math.max(
    0,
    treasury.thisMonthHasanInstallmentNeed - treasury.thisMonthHasanInstallmentCollected
  );
  const deferredQardHasansCount =
    treasury.deferredQardHasansCount ?? treasury.monthlyLiquidityPlan?.deferredQardHasansCount ?? 0;
  const monthlyShortfall = treasury.monthlyLiquidityPlan?.shortfallAmount ?? 0;
  const canDeskMeetings = canAccessCommitteeDeskTab('meetings-profiles', roleAccess);

  const personalRankIndex = !isAdmin
    ? overview.leaderboard.findIndex((e) => e.isSelf || e.userId === user.id)
    : -1;
  const personalRankEntry =
    personalRankIndex >= 0 ? overview.leaderboard[personalRankIndex] : null;

  return (
    <div className="space-y-4">
      {/* TIER 1: Executive Command Header */}
      <motion.section
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="amanah-card-emerald backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-5 lg:p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-5 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]"
      >
        <div className="space-y-3 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-[13px] text-slate-600 dark:text-slate-400">
            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
              {phase === 'qard_hasan' ? t('phase1Title') : t('phase2Title')}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-mono tabular-nums">
              {t('projectStart', { date: formatShortDate(projectStartDate) })}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-mono tabular-nums">
              {t('targetMaturity', { date: formatShortDate(config.maturityDate) })}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-mono tabular-nums font-medium text-amber-700 dark:text-amber-400">
              {tCommon('daysRemaining', { days: daysUntilMaturity })}
            </span>
          </div>

          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white leading-snug text-balance">
            {config.fundName}
          </h2>

          <div className="flex items-center gap-3 max-w-md pt-0.5">
            <div className="h-1.5 flex-1 rounded-full bg-slate-100 dark:bg-[#082B39] overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-600 dark:bg-[#00ED64] transition-all duration-300"
                style={{ width: `${charterProgressPct}%` }}
              />
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
              {tOv('charterProgressLabel')} · {charterProgressPct}%
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isAdmin ? (
            <>
              <button
                type="button"
                onClick={() => onNavigate('member-registry')}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap active:scale-[0.98] transition-all"
              >
                <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{tNav('usersAndRoles')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('site-settings')}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200/90 dark:border-[#1c4b5e] bg-slate-50/70 dark:bg-[#02232D] hover:bg-slate-100 dark:hover:bg-[#082B39] text-slate-800 dark:text-slate-100 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap active:scale-[0.98] transition-all"
              >
                <span>{tNav('siteSettings')}</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() =>
                  onNavigate(
                    personal.dueSavingAmount > 0 ? 'monthly-savings' : 'my-amanah'
                  )
                }
                className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap active:scale-[0.98] transition-all"
              >
                <Wallet className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {personal.dueSavingAmount > 0
                    ? tOv('paySavingBtn')
                    : tOv('openMyAmanahBtn')}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('qard-hasan')}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200/90 dark:border-[#1c4b5e] bg-slate-50/70 dark:bg-[#02232D] hover:bg-slate-100 dark:hover:bg-[#082B39] text-slate-800 dark:text-slate-100 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap active:scale-[0.98] transition-all"
              >
                <span>{tNav('qardHasan')}</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </motion.section>

      {/* TIER 2: Priority Action Center (Active Loan Stepper + P2P Ack + Unified Alerts) */}
      {myActiveOrPendingQardHasan && (() => {
        const qardHasan = myActiveOrPendingQardHasan;
        let progressPct = 20;
        let stageCaption = '';
        let barColor = 'bg-amber-500';
        if (qardHasan.status === 'pending_shura_review') {
          const activeRound = qardHasan.shuraReviewRound || 1;
          const signedCount =
            qardHasan.shuraVotesCount ??
            (qardHasan.shuraReviews || []).filter(
              (r) => r.decision === 'approve' && (r.round || 1) === activeRound
            ).length;
          const requiredCount = Math.max(1, qardHasan.shuraRequiredSignatures || 5);
          progressPct = Math.max(20, Math.min(75, 20 + Math.round((signedCount / requiredCount) * 55)));
          stageCaption = tOv('stageShuraReview', { signed: signedCount, total: requiredCount });
        } else if (qardHasan.status === 'shura_declined') {
          progressPct = 25;
          barColor = 'bg-rose-500';
          stageCaption = tOv('stageShuraReturned', {
            reason: qardHasan.shuraDeclineSummary?.reason || tOv('stageShuraReturnedFallback'),
          });
        } else if (qardHasan.status === 'pending_manager_review') {
          progressPct = 35;
          stageCaption = tOv('stageManagerReview', { desk: activeDeskLabel });
        } else if (qardHasan.status === 'pending_vote') {
          progressPct = 60;
          const cast = qardHasan.totalVotesCast ?? qardHasan.votes.length;
          stageCaption = tOv('stageVotingOpen', { cast, total: qardHasan.totalEligibleVoters });
        } else if (qardHasan.status === 'pending_accounts_decision') {
          progressPct = 78;
          stageCaption = tOv('stageAccountsDecision');
          barColor = 'bg-teal-600 dark:bg-teal-500';
        } else if (qardHasan.status === 'deferred_next_month') {
          progressPct = 65;
          stageCaption = tOv('stageDeferredNextMonth', { month: qardHasan.deferredToMonth || '—' });
          barColor = 'bg-amber-500';
        } else if (qardHasan.status === 'approved_pending_disbursement') {
          progressPct = 85;
          stageCaption = tOv('stageAwaitingAccountsDisbursement');
          barColor = 'bg-teal-600 dark:bg-teal-500';
        } else if (qardHasan.status === 'active') {
          progressPct =
            qardHasan.amount > 0 ? Math.min(100, Math.round((qardHasan.totalRepaid / qardHasan.amount) * 100)) : 0;
          stageCaption = tOv('stageActiveDisbursed', {
            repaid: formatMoney(qardHasan.totalRepaid, ccy),
            total: formatMoney(qardHasan.amount, ccy),
            remaining: formatMoney(qardHasan.remainingBalance, ccy),
          });
          barColor = 'bg-emerald-600 dark:bg-emerald-400';
        }

        const stageIdx =
          qardHasan.status === 'pending_shura_review' ||
          qardHasan.status === 'shura_declined' ||
          qardHasan.status === 'pending_manager_review'
            ? 0
            : qardHasan.status === 'pending_vote'
              ? 1
              : qardHasan.status === 'pending_accounts_decision' ||
                  qardHasan.status === 'deferred_next_month' ||
                  qardHasan.status === 'approved_pending_disbursement'
                ? 2
                : 3;
        const stageLabels = [
          t('mobile.qardHasanStepShura'),
          t('mobile.qardHasanStepBallot'),
          t('mobile.qardHasanStepPayout'),
          t('mobile.qardHasanStepRepay'),
        ];

        return (
          <section
            aria-label={t('alerts.activeQardHasanRequest')}
            className={`${SURFACE_CLASS} p-5 space-y-4`}
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                    <HandCoins className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('alerts.activeQardHasanRequest')}</span>
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {qardHasan.applicationId || qardHasan.id}
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                  <StatusText status={qardHasan.status} />
                </div>

                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h3 className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {formatMoney(qardHasan.amount, ccy)}
                  </h3>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {tOv('installmentsSummary', {
                      months: qardHasan.installmentMonths,
                      amount: formatMoney(qardHasan.monthlyInstallment, ccy),
                    })}
                  </span>
                </div>

                <p className="text-[13px] text-slate-600 dark:text-slate-300 truncate max-w-3xl">
                  {t('alerts.purposeLabel', { purpose: qardHasan.purpose })}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {qardHasan.status === 'pending_vote' && (
                  <button
                    type="button"
                    onClick={() => onNavigate('voting')}
                    className="min-h-[38px] px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    <Vote className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('alerts.openVoting')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('qard-hasan')}
                  className="min-h-[38px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                >
                  <span>{t('alerts.openQardHasan')}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="space-y-3 pt-1 border-t border-slate-100 dark:border-[#163948]">
              <div className="grid grid-cols-4 gap-2.5 pt-2">
                {stageLabels.map((lbl, idx) => {
                  const done = stageIdx > idx || (stageIdx === 3 && idx === 3 && progressPct === 100);
                  const active = stageIdx === idx;
                  return (
                    <div key={lbl} className="space-y-1.5">
                      <div
                        className={`h-1.5 rounded-full transition-colors ${
                          done
                            ? 'bg-emerald-600 dark:bg-emerald-400'
                            : active
                              ? barColor
                              : 'bg-slate-200 dark:bg-[#082B39]'
                        }`}
                      />
                      <div
                        className={`text-xs truncate ${
                          active || done
                            ? 'font-semibold text-slate-900 dark:text-slate-100'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {lbl}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
                <span>{stageCaption}</span>
                <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                  {progressPct}%
                </span>
              </div>
            </div>
          </section>
        );
      })()}

      {!isAdmin &&
        (incomingP2pAckItems.length > 0 || (personal.pendingP2pAckCount || 0) > 0) && (
          <P2pRecipientAckDashboardCard
            items={incomingP2pAckItems}
            pendingCount={personal.pendingP2pAckCount || 0}
            currency={ccy}
            onOpenWindow={(focusedKey) => {
              if (onOpenP2pAckWindow) {
                onOpenP2pAckWindow(focusedKey);
              } else {
                onNavigate('monthly-savings');
              }
            }}
            onNavigateSavings={() => onNavigate('monthly-savings')}
            onNavigateQardHasans={() => onNavigate('qard-hasan')}
          />
        )}

      {actionAlerts.length > 0 && (
        <section
          aria-label={tOv('actionRequiredTitle')}
          className={`${SURFACE_CLASS} overflow-hidden divide-y divide-slate-100 dark:divide-[#163948]`}
        >
          {actionAlerts.map((item) => {
            const Icon = item.Icon;
            const iconWrap =
              item.tone === 'red'
                ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border-rose-200/80 dark:border-rose-900/60'
                : item.tone === 'teal'
                  ? 'bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-400 border-teal-200/80 dark:border-teal-900/60'
                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-200/80 dark:border-amber-900/60';
            const btnClass =
              item.tone === 'red'
                ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 hover:bg-rose-100/80 dark:hover:bg-rose-950/50'
                : item.tone === 'teal'
                  ? 'border-teal-200 dark:border-teal-900/70 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 hover:bg-teal-100/80 dark:hover:bg-teal-950/50'
                  : 'border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-950/50';

            return (
              <div
                key={item.id}
                className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${iconWrap}`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
                      {item.title}
                    </div>
                    {item.description && (
                      <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-400 leading-snug">
                        {item.description}
                      </p>
                    )}
                  </div>
                </div>
                {item.actionLabel && item.onAction && (
                  <button
                    type="button"
                    onClick={item.onAction}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${btnClass}`}
                  >
                    <span>{item.actionLabel}</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* TIER 3: Core Treasury KPIs (Single-Elevation Semantic Cards, Tabular Figures) */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('balance-sheet')}
          className="amanah-card-emerald backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 text-left hover:border-emerald-400/70 dark:hover:border-[#00ED64]/45 transition-all cursor-pointer flex flex-col justify-between gap-3 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.42)]"
        >
          <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium text-emerald-800 dark:text-emerald-300">
            <span className="truncate">{tOv('amanahHeightTitle')}</span>
            <Wallet className="w-4 h-4 text-emerald-700 dark:text-[#00ED64] shrink-0" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold tracking-tight font-mono tabular-nums text-emerald-700 dark:text-[#00ED64]">
            {formatMoney(treasury.amanahHeight, ccy)}
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums truncate">
            {tOv('savingMembersPending', {
              count: treasury.savingMembersCount,
              amount: formatMoney(treasury.pendingSavingsAmount, ccy),
            })}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('transaction-history')}
          className="amanah-card-teal backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 text-left hover:border-teal-400/70 dark:hover:border-teal-500/45 transition-all cursor-pointer flex flex-col justify-between gap-3 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.42)]"
        >
          <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium text-teal-800 dark:text-teal-300">
            <span className="truncate">{t('kpi.currentBalance')}</span>
            <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold tracking-tight font-mono tabular-nums text-slate-900 dark:text-white">
            {formatMoney(treasury.currentBalance, ccy)}
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-400 truncate">
            {tOv('currentBalanceFormula')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('qard-hasan')}
          className="amanah-card-amber backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 text-left hover:border-amber-400/70 dark:hover:border-amber-500/45 transition-all cursor-pointer flex flex-col justify-between gap-3 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.42)]"
        >
          <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium text-amber-800 dark:text-amber-300">
            <span className="truncate">{tOv('qardHasanTotalCurrent')}</span>
            <HandCoins className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold tracking-tight font-mono tabular-nums text-slate-900 dark:text-white">
            {formatMoney(treasury.qardHasanTotalCurrent, ccy)}
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums truncate">
            {tOv('activeBorrowersDisbursed', {
              count: treasury.activeBorrowers.length,
              label:
                treasury.activeBorrowers.length === 1
                  ? t('kpi.borrowerSingular')
                  : t('kpi.borrowerPlural'),
              amount: formatMoney(treasury.totalQardHasansDisbursed, ccy),
            })}
          </div>
        </button>
      </section>

      {/* TIER 4: Monthly Pulse Card */}
      <section className={`${SURFACE_CLASS} overflow-hidden`}>
        <div className="px-4 sm:px-5 py-3 border-b border-slate-100 dark:border-[#163948] flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white whitespace-nowrap">
            {tOv('tabMonthlyPulse')} · <span className="font-mono tabular-nums">{treasury.thisMonthKey}</span>
          </h3>

          <div className="flex items-center gap-3 text-xs shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('statistics')}
              className="font-semibold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{tNav('statistics')}</span>
            </button>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <button
              type="button"
              onClick={() => onNavigate('balance-sheet')}
              className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>{tNav('balanceSheet')}</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-[#163948]">
            <div className="p-4 sm:p-5 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 font-medium">
                <span className="truncate">{t('sheets.thisMonthSaving')}</span>
                <CalendarCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              </div>
              <div className="space-y-0.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {tOv('targetCollectionHint')}
                </div>
                <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  <span className="text-emerald-700 dark:text-[#00ED64]">
                    {formatMoney(treasury.thisMonthSavingCollected, ccy)}
                  </span>{' '}
                  <span className="text-slate-400 dark:text-slate-500 font-normal">/</span>{' '}
                  <span>{formatMoney(treasury.thisMonthSavingTarget, ccy)}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="h-1.5 flex-1 rounded-full bg-slate-100 dark:bg-[#082B39] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-600 dark:bg-[#00ED64] transition-all duration-300"
                    style={{ width: `${thisMonthSavingPct}%` }}
                  />
                </div>
                <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {thisMonthSavingPct}%
                </span>
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {savingRemaining > 0
                  ? tOv('remainingToTarget', { amount: formatMoney(savingRemaining, ccy) })
                  : tOv('targetMetLabel')}
              </div>
            </div>

            <div className="p-4 sm:p-5 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 font-medium">
                <span className="truncate">{t('sheets.thisMonthHasanInstallment')}</span>
                <HandCoins className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              </div>
              <div className="space-y-0.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {tOv('targetCollectionHint')}
                </div>
                <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  <span className="text-emerald-700 dark:text-[#00ED64]">
                    {formatMoney(treasury.thisMonthHasanInstallmentCollected, ccy)}
                  </span>{' '}
                  <span className="text-slate-400 dark:text-slate-500 font-normal">/</span>{' '}
                  <span>{formatMoney(treasury.thisMonthHasanInstallmentNeed, ccy)}</span>
                </div>
              </div>
              {treasury.thisMonthHasanInstallmentNeed > 0 ? (
                <div className="flex items-center gap-2">
                  <div className="h-1.5 flex-1 rounded-full bg-slate-100 dark:bg-[#082B39] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-amber-500 dark:bg-amber-400 transition-all duration-300"
                      style={{ width: `${thisMonthInstallmentPct}%` }}
                    />
                  </div>
                  <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {thisMonthInstallmentPct}%
                  </span>
                </div>
              ) : (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {t('sheets.noInstallmentsDue')}
                </div>
              )}
              {treasury.thisMonthHasanInstallmentNeed > 0 && (
                <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {installmentRemaining > 0
                    ? tOv('remainingToTarget', { amount: formatMoney(installmentRemaining, ccy) })
                    : tOv('allDueCollected')}
                </div>
              )}
            </div>

            <div className="p-4 sm:p-5 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 font-medium">
                <span className="truncate">{t('sheets.thisMonthClearance')}</span>
                <Users className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              </div>
              <div className="space-y-0.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {tOv('clearedTargetHint')}
                </div>
                <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  <span className="text-emerald-700 dark:text-[#00ED64]">
                    {treasury.thisMonthClearanceClearedMembers}
                  </span>{' '}
                  <span className="text-slate-400 dark:text-slate-500 font-normal">/</span>{' '}
                  <span>{treasury.thisMonthClearanceTotalMembers}</span>{' '}
                  <span className="text-xs font-normal font-sans text-slate-500 dark:text-slate-400">
                    {tOv('clearedMembersSuffix')}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="h-1.5 flex-1 rounded-full bg-slate-100 dark:bg-[#082B39] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-600 dark:bg-[#00ED64] transition-all duration-300"
                    style={{ width: `${thisMonthClearancePct}%` }}
                  />
                </div>
                <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {thisMonthClearancePct}%
                </span>
              </div>
            </div>
        </div>
        {(deferredQardHasansCount > 0 || monthlyShortfall > 0) && (
          <div className="px-4 sm:px-5 py-2.5 border-t border-slate-100 dark:border-[#163948] bg-amber-50/55 dark:bg-amber-950/20 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono tabular-nums text-amber-800 dark:text-amber-300 font-medium">
              {monthlyShortfall > 0 && (
                <span>
                  {tOv('shortfallFooterNotice', { amount: formatMoney(monthlyShortfall, ccy) })}
                </span>
              )}
              {monthlyShortfall > 0 && deferredQardHasansCount > 0 && <span aria-hidden="true">·</span>}
              {deferredQardHasansCount > 0 && (
                <span>{tOv('deferredFooterNotice', { count: deferredQardHasansCount })}</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('statistics')}
              className="font-semibold text-amber-900 dark:text-amber-300 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>{tNav('statistics')}</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </section>

      {/* TIER 5A: Operational Queues (7) + Role Context Panel (5) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <section className={`xl:col-span-7 ${SURFACE_CLASS} overflow-hidden flex flex-col`}>
          <div className="px-5 py-4 border-b border-slate-100 dark:border-[#163948] flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white leading-snug">
                {tOv('workflowQueuesTitle')}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                {tOv('workflowQueuesSubtitle')}
              </p>
            </div>
            <span
              role="status"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                totalQueueCount > 0
                  ? 'border-amber-200/90 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                  : 'border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/80 dark:bg-emerald-950/35 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {totalQueueCount > 0 ? (
                <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {totalQueueCount > 0
                  ? tOv('totalActiveQueueItems', { count: totalQueueCount })
                  : tOv('allQueuesClear')}
              </span>
            </span>
          </div>

          <div className="flex-1 flex flex-col">
            {/* Group 1: Qard Hasan Multi-Stage Approval Pipeline */}
            <div className="px-5 pt-3.5 pb-1.5 flex items-center justify-between gap-2 bg-slate-50/60 dark:bg-[#02232D]/55 border-b border-slate-100 dark:border-[#163948]">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {tOv('queueGroupQardPipeline')}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {deferredQardHasansCount > 0 && (
                  <span className="text-xs font-medium text-amber-700 dark:text-amber-400 tabular-nums">
                    {tOv('queueDeferredBadge', { count: deferredQardHasansCount })}
                  </span>
                )}
                <span className="font-mono text-[11px] font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap">
                  {tOv('queueStepRange')}
                </span>
              </div>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-[#163948]">
              {qardPipelineRows.map((row) => {
                const Icon = row.Icon;
                const isHot = row.count > 0;
                const countClass = !isHot
                  ? 'text-slate-400 dark:text-slate-600'
                  : row.tone === 'amber'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-teal-700 dark:text-teal-400';

                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={row.onClick}
                    className={`w-full px-5 py-3.5 flex items-center justify-between gap-3.5 text-left transition-colors cursor-pointer ${
                      isHot
                        ? row.tone === 'amber'
                          ? 'bg-amber-50/35 dark:bg-amber-950/15 hover:bg-amber-50/70 dark:hover:bg-amber-950/25'
                          : 'bg-teal-50/35 dark:bg-teal-950/15 hover:bg-teal-50/70 dark:hover:bg-teal-950/25'
                        : 'hover:bg-slate-50/80 dark:hover:bg-[#042634]/70'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`relative w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                          isHot
                            ? row.tone === 'amber'
                              ? 'bg-amber-100/80 dark:bg-amber-950/60 border-amber-300/80 dark:border-amber-700/70 text-amber-800 dark:text-amber-300'
                              : 'bg-teal-100/80 dark:bg-teal-950/60 border-teal-300/80 dark:border-teal-700/70 text-teal-800 dark:text-teal-300'
                            : 'bg-slate-50 dark:bg-[#02232D] border-slate-200/80 dark:border-[#163948] text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <Icon className="w-4 h-4" aria-hidden="true" />
                        {typeof row.step === 'number' && (
                          <span
                            aria-hidden="true"
                            className={`absolute -top-1.5 -left-1.5 w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center tabular-nums ring-2 ring-white dark:ring-[#001E2B] ${
                              isHot
                                ? row.tone === 'amber'
                                  ? 'bg-amber-600 text-white'
                                  : 'bg-teal-600 text-white'
                                : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {row.step}
                          </span>
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-[13.5px] font-semibold text-slate-900 dark:text-white leading-snug">
                            {row.label}
                          </span>
                          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            · {row.owner}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {row.hint}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      {isHot && row.isMyAction && (
                        <span className="hidden sm:inline text-xs font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                          {tOv('queueYourAction')}
                        </span>
                      )}
                      <span className={`font-mono text-lg font-bold tabular-nums min-w-[1.25rem] text-right ${countClass}`}>
                        {row.count}
                      </span>
                      <ChevronRight className="w-4 h-4 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Group 2: Monthly Payment & Receipt Verification */}
            <div className="px-5 pt-3.5 pb-1.5 flex items-center justify-between gap-2 bg-slate-50/60 dark:bg-[#02232D]/55 border-y border-slate-100 dark:border-[#163948]">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {tOv('queueGroupPaymentChecks')}
              </span>
              <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap">
                {tOv('queueSavingsOwner')}
              </span>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-[#163948] flex-1">
              {paymentVerificationRows.map((row) => {
                const Icon = row.Icon;
                const isHot = row.count > 0;
                const countClass = !isHot
                  ? 'text-slate-400 dark:text-slate-600'
                  : row.tone === 'emerald'
                    ? 'text-emerald-700 dark:text-[#00ED64]'
                    : 'text-teal-700 dark:text-teal-400';

                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={row.onClick}
                    className={`w-full px-5 py-3.5 flex items-center justify-between gap-3.5 text-left transition-colors cursor-pointer ${
                      isHot
                        ? 'bg-emerald-50/35 dark:bg-[#023430]/35 hover:bg-emerald-50/70 dark:hover:bg-[#023430]/55'
                        : 'hover:bg-slate-50/80 dark:hover:bg-[#042634]/70'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                          isHot
                            ? 'bg-emerald-100/80 dark:bg-[#023430] border-emerald-300/80 dark:border-[#0B5340] text-emerald-800 dark:text-[#00ED64]'
                            : 'bg-slate-50 dark:bg-[#02232D] border-slate-200/80 dark:border-[#163948] text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <Icon className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-[13.5px] font-semibold text-slate-900 dark:text-white leading-snug">
                            {row.label}
                          </span>
                          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            · {row.owner}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {row.hint}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      {isHot && row.isMyAction && (
                        <span className="hidden sm:inline text-xs font-semibold text-emerald-700 dark:text-[#00ED64] whitespace-nowrap">
                          {tOv('queueYourAction')}
                        </span>
                      )}
                      <span className={`font-mono text-lg font-bold tabular-nums min-w-[1.25rem] text-right ${countClass}`}>
                        {row.count}
                      </span>
                      <ChevronRight className="w-4 h-4 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Right Context Panel: Admin Oversight OR Member Personal Standing */}
        {isAdmin ? (
          <section className={`xl:col-span-5 ${SURFACE_CLASS} p-5 flex flex-col justify-between gap-4`}>
            <div className="space-y-3">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  {tOv('adminNonSavingBadge')}
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {tOv('platformOversightTitle')}
                </h3>
              </div>

              <dl className="divide-y divide-slate-100 dark:divide-[#163948] text-[13px]">
                <div className="py-2.5 flex items-center justify-between gap-2">
                  <dt className="text-slate-600 dark:text-slate-300">{tOv('monthlyRateLabel')}</dt>
                  <dd className="flex items-center gap-2.5 font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                    <span>{formatMoney(config.monthlySavingAmount, ccy || 'BDT')}</span>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenMonthlyRateSettings
                          ? onOpenMonthlyRateSettings()
                          : onNavigate('site-settings')
                      }
                      className="font-sans text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      {tOv('changeRateBtn')}
                    </button>
                  </dd>
                </div>
                {rateReviewStatus && (
                  <div className="py-2.5 flex items-center justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-300">
                      {tOv('rateReviewCycleLabel', { months: rateReviewStatus.intervalMonths })}
                    </dt>
                    <dd className="flex items-center gap-2.5 font-mono tabular-nums text-xs font-semibold">
                      <span
                        className={
                          rateReviewStatus.isDue
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }
                      >
                        {rateReviewStatus.isDue
                          ? tOv('rateReviewDueShort', {
                              month: formatBillingMonth(rateReviewStatus.activeCycleMonth),
                            })
                          : tOv('rateReviewNextShort', {
                              month: formatBillingMonth(rateReviewStatus.nextReviewMonth),
                            })}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenMonthlyRateSettings
                            ? onOpenMonthlyRateSettings()
                            : onNavigate('site-settings')
                        }
                        className="font-sans text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
                      >
                        {rateReviewStatus.isDue ? tOv('reviewNowBtn') : tOv('manageBtn')}
                      </button>
                    </dd>
                  </div>
                )}
                <div className="py-2.5 flex items-center justify-between">
                  <dt className="text-slate-600 dark:text-slate-300">
                    {t('sheets.pendingProfileEdits')}
                  </dt>
                  <dd>
                    <button
                      type="button"
                      onClick={() =>
                        canDeskMeetings && onOpenManagerDeskTab
                          ? onOpenManagerDeskTab('meetings-profiles')
                          : onNavigate('member-registry')
                      }
                      className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                    >
                      {treasury.pendingProfileRequestsCount}
                    </button>
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between">
                  <dt className="text-slate-600 dark:text-slate-300">
                    {t('sheets.openDecisionPolls')}
                  </dt>
                  <dd>
                    <button
                      type="button"
                      onClick={() => onNavigate('voting')}
                      className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                    >
                      {treasury.openDecisionPollsCount}
                    </button>
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between">
                  <dt className="text-slate-600 dark:text-slate-300">
                    {t('sheets.upcomingMeetings')}
                  </dt>
                  <dd>
                    <button
                      type="button"
                      onClick={() => onNavigate('meetings')}
                      className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                    >
                      {treasury.upcomingMeetingsCount}
                    </button>
                  </dd>
                </div>
              </dl>
            </div>

            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => onNavigate('site-settings')}
                className="flex-1 min-h-[40px] py-2 px-3.5 rounded-xl border border-slate-200/90 dark:border-[#1c4b5e] bg-slate-50/70 dark:bg-[#02232D] hover:bg-slate-100 dark:hover:bg-[#082B39] text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>{tNav('siteSettings')}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('site-activity')}
                className="flex-1 min-h-[40px] py-2 px-3.5 rounded-xl border border-slate-200/90 dark:border-[#1c4b5e] bg-slate-50/70 dark:bg-[#02232D] hover:bg-slate-100 dark:hover:bg-[#082B39] text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>{tNav('siteActivity')}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </section>
        ) : (
          <section className={`xl:col-span-5 ${SURFACE_CLASS} p-5 flex flex-col justify-between gap-4`}>
            <div className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {t('mobile.mySavings')} · <span className="font-mono">{user.memberCode}</span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                    {tOv('myStandingTitle')}
                  </h3>
                </div>
                <span
                  className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                    personal.dueSavingAmount > 0
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {personal.dueSavingAmount > 0
                    ? formatMoney(personal.dueSavingAmount, ccy)
                    : t('mobile.duesClear')}
                </span>
              </div>

              <div className="py-3 border-y border-slate-100 dark:border-[#163948]">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {t('mobile.mySavings')}
                </div>
                <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-[#00ED64] mt-0.5">
                  {formatMoney(personal.totalSaved, ccy)}
                </div>
              </div>

              <dl className="divide-y divide-slate-100 dark:divide-[#163948] text-[13px]">
                <div className="py-2 flex items-center justify-between gap-2">
                  <dt className="text-slate-600 dark:text-slate-400">
                    {tOv('approvedDepositsCount')}
                  </dt>
                  <dd className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    {personal.approvedSavingsCount}
                    {personal.pendingSavingsCount > 0 && (
                      <span className="text-xs font-normal text-amber-700 dark:text-amber-400 ml-1.5">
                        (+{personal.pendingSavingsCount} {tOv('pendingDepositsMine')})
                      </span>
                    )}
                  </dd>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <dt className="text-slate-600 dark:text-slate-400">{tOv('eligibleLimitLabel')}</dt>
                  <dd className="flex items-center gap-2 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    <span>{formatMoney(maxEligibleQardHasan, ccy)}</span>
                    <span
                      className={`font-sans text-xs font-medium ${
                        personal.eligibility?.eligible
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      ·{' '}
                      {personal.eligibility?.eligible
                        ? tOv('qardHasanStatusEligible')
                        : tOv('qardHasanStatusIneligible')}
                    </span>
                  </dd>
                </div>
                {personal.activeQardHasanDueAmount > 0 && (
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      {tOv('activeQardHasanBalanceLabel')}
                    </dt>
                    <dd className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                      {formatMoney(personal.activeQardHasanDueAmount, ccy)}
                    </dd>
                  </div>
                )}
                {personal.missedInstallmentsCount > 0 && (
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-rose-700 dark:text-rose-400 font-medium">
                      {tOv('missedInstallmentRow')}
                    </dt>
                    <dd className="font-mono font-semibold tabular-nums text-rose-700 dark:text-rose-300">
                      {tOv('missedInstallmentValue', {
                        count: personal.missedInstallmentsCount,
                        amount: formatMoney(personal.missedInstallmentsAmount, ccy),
                      })}
                    </dd>
                  </div>
                )}
                {personal.nextQardHasanDeadline && (
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">
                      {tOv('nextQardHasanDueLabel')}
                    </dt>
                    <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-white">
                      {formatShortDate(personal.nextQardHasanDeadline)}
                    </dd>
                  </div>
                )}
                {personalRankEntry && (
                  <div className="py-2 flex items-center justify-between gap-2">
                    <dt className="text-slate-600 dark:text-slate-400">{tOv('coopRankLabel')}</dt>
                    <dd>
                      <button
                        type="button"
                        onClick={() => onNavigate('statistics')}
                        className="font-mono font-semibold tabular-nums text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        {tOv('coopRankValue', {
                          rank: personalRankIndex + 1,
                          total: overview.leaderboard.length,
                          streak: personalRankEntry.currentStreakMonths,
                        })}
                      </button>
                    </dd>
                  </div>
                )}
                <div className="py-2 flex items-center justify-between gap-2">
                  <dt className="text-slate-600 dark:text-slate-400">{tOv('nextDueLabel')}</dt>
                  <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-white">
                    {formatShortDate(personal.nextSavingDeadline)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => onNavigate('monthly-savings')}
                className="flex-1 min-h-[40px] py-2 px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>{tOv('paySavingBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('my-amanah')}
                className="flex-1 min-h-[40px] py-2 px-3.5 rounded-xl border border-slate-200/90 dark:border-[#1c4b5e] bg-slate-50/70 dark:bg-[#02232D] hover:bg-slate-100 dark:hover:bg-[#082B39] text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>{tOv('openMyAmanahBtn')}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </section>
        )}
      </div>

      {/* TIER 5B: Active Qard Hasan Borrowers + Filterable Member Clearance */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <section className={`xl:col-span-6 ${SURFACE_CLASS} overflow-hidden flex flex-col`}>
          <div className="px-5 py-4 border-b border-slate-100 dark:border-[#163948] flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2.5 min-w-0">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                {tOv('activeQardHasanMembers')}
              </h3>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 shrink-0">
                {tOv('activeCountLabel', { count: treasury.activeBorrowers.length })}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('qard-hasan')}
              className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              {tOv('viewAllBtn')} →
            </button>
          </div>

          <div className="p-5 flex-1">
            {treasury.activeBorrowers.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-[#163948] rounded-xl">
                {t('sheets.noActiveBorrowers')}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-[#163948]">
                {treasury.activeBorrowers.map((b) => {
                  const pct =
                    b.mainAmount > 0
                      ? Math.min(100, Math.round((b.totalRepaid / b.mainAmount) * 100))
                      : 0;
                  return (
                    <div key={b.qardHasanId} className="py-3 first:pt-0 last:pb-0 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]">
                        <div className="min-w-0">
                          {onViewMemberProfile ? (
                            <button
                              type="button"
                              onClick={() => onViewMemberProfile(b.borrowerId)}
                              className="font-semibold text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer text-left"
                            >
                              {b.borrowerName}{' '}
                              <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                                ({b.borrowerCode})
                              </span>
                            </button>
                          ) : (
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {b.borrowerName}{' '}
                              <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                                ({b.borrowerCode})
                              </span>
                            </div>
                          )}
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                            {b.qardHasanId}
                            {b.nextDueDate
                              ? ` · ${tOv('nextDuePrefix', { date: formatShortDate(b.nextDueDate) })}`
                              : ''}
                            {b.missedInstallmentsCount > 0 && (
                              <span className="text-rose-600 dark:text-rose-400 ml-1.5 font-sans font-semibold">
                                · {t('sheets.overdueCount', { count: b.missedInstallmentsCount })}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {formatMoney(b.mainAmount, ccy)}{' '}
                            <span className="text-slate-300 dark:text-slate-700 font-normal">/</span>{' '}
                            <span className="text-amber-700 dark:text-amber-400">
                              {formatMoney(b.dueAmount, ccy)} {t('sheets.dueLower')}
                            </span>
                          </div>
                          <div className="text-xs text-emerald-700 dark:text-emerald-400">
                            {t('sheets.repaidAmount', { amount: formatMoney(b.totalRepaid, ccy) })}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="h-1 flex-1 rounded-full bg-slate-100 dark:bg-[#082B39] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-600 dark:bg-emerald-400 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                          {tOv('repaidProgressPct', { pct })}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <section className={`xl:col-span-6 ${SURFACE_CLASS} overflow-hidden flex flex-col`}>
          <div className="px-5 py-4 border-b border-slate-100 dark:border-[#163948] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-2.5 min-w-0">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                  {tOv('thisMonthClearanceWithMonth', { month: treasury.thisMonthKey })}
                </h3>
              </div>
              <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400 shrink-0">
                {treasury.thisMonthClearanceClearedMembers}/{treasury.thisMonthClearanceTotalMembers}
              </span>
            </div>

            {treasury.thisMonthMemberClearance.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-[#02232D] w-fit">
                {(
                  [
                    { id: 'all', label: tOv('filterAll'), count: clearanceCounts.all },
                    {
                      id: 'cleared',
                      label: t('sheets.clearedBadge'),
                      count: clearanceCounts.cleared,
                    },
                    {
                      id: 'pending',
                      label: t('sheets.pendingReviewBadge'),
                      count: clearanceCounts.pending,
                    },
                    { id: 'due', label: t('sheets.dueBadge'), count: clearanceCounts.due },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setClearanceFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                      clearanceFilter === tab.id
                        ? 'bg-white dark:bg-[#082B39] text-slate-900 dark:text-white font-semibold shadow-2xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label} ({tab.count})
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="p-5 flex-1">
            {treasury.thisMonthMemberClearance.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-[#163948] rounded-xl">
                {t('sheets.noActiveSavers')}
              </div>
            ) : filteredClearance.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-[#163948] rounded-xl">
                {tOv('noFilterMatches')}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-[#163948] max-h-72 overflow-y-auto pr-1 scrollbar-subtle">
                {filteredClearance.map((entry) => (
                  <div
                    key={entry.userId}
                    className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-[13px]"
                  >
                    <div className="min-w-0">
                      {onViewMemberProfile ? (
                        <button
                          type="button"
                          onClick={() => onViewMemberProfile(entry.userId)}
                          className="font-medium text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer text-left truncate"
                        >
                          {entry.memberName}{' '}
                          <span className="font-mono text-slate-500 dark:text-slate-400 font-normal">
                            ({entry.memberCode})
                          </span>
                        </button>
                      ) : (
                        <span className="font-medium text-slate-900 dark:text-white">
                          {entry.memberName} ({entry.memberCode})
                        </span>
                      )}
                      <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatMoney(entry.savedAmount, ccy)} /{' '}
                        {formatMoney(entry.targetAmount, ccy)}
                      </div>
                    </div>

                    <span
                      className={`font-semibold text-xs shrink-0 ${
                        entry.status === 'cleared'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : entry.status === 'pending'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {entry.status === 'cleared'
                        ? t('sheets.clearedBadge')
                        : entry.status === 'pending'
                          ? t('sheets.pendingReviewBadge')
                          : t('sheets.dueBadge')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
