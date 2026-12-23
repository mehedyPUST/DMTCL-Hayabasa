'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  X,
} from 'lucide-react';
import { AnimatePresence, motion, useDragControls } from 'motion/react';
import { useLocale, useTranslations } from 'next-intl';
import type { AppLocale } from '../../i18n/config.ts';
import {
  MobileActivityRowsSkeleton,
  MobileDashboardHomeSkeleton,
} from './DashboardSkeletons.tsx';
import type {
  Saving,
  DashboardOverview,
  DashboardSectionId,
  QardHasanRequest,
  MobileMemberTileId,
  PublicUser,
  SessionRole,
} from '../../types/cooperative.ts';
import { formatBillingMonth, formatMoney, formatShortDate } from '../../utils/format.ts';
import { triggerHaptic } from '../../utils/haptics.ts';
import { setMobileBrowseMode } from '../../utils/mobileSession.ts';
import {
  MOBILE_MEMBER_TILE_MAP,
  resolveMemberMobileOverviewIcons,
} from '../../utils/mobileOverviewTiles.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';
import {
  canAccessCommitteeDeskTab,
  getDeskLabel,
  resolveDashboardRoleAccess,
} from '../../utils/navigation.ts';
import { collectIncomingP2pAckItems } from '../../utils/p2pAckItems.ts';
import { resolveProjectStartDate } from '../../utils/projectDates.ts';
import { useCoopSession } from './AppProviders.tsx';
import type { CommitteeDeskTab } from '../governance/CommitteeDeskView.tsx';
import { MobileDashboardBanner } from './MobileDashboardBanner.tsx';
import { P2pRecipientAckDashboardCard } from '../contributions/P2pRecipientAckWindow.tsx';
import { DashboardRoleSwitcher } from '../auth/SessionRolePicker.tsx';
import { MOBILE_MEMBER_TILE_ICONS } from '../dashboard/MobileOverviewIconCustomizer.tsx';
import {
  AboutSecurityIcon,
  ActiveBorrowersIcon,
  AlertNoticeIcon,
  ClockQueueIcon,
  SavingIcon,
  MembersIcon,
  MonthlyPulseIcon,
  QardHasanIcon,
  VerifiedCheckIcon,
  VotingIcon,
  type TileIconComponent,
} from '../dashboard/MobileTileIcons.tsx';
import { StatusText } from './StatusText.tsx';

interface DashboardIconTile {
  id: string;
  label: string;
  Icon: TileIconComponent;
  iconBgClass: string;
  iconColorClass: string;
  badge?: number;
  badgeBlink?: 'amber' | 'red';
  onClick: () => void;
}

type MobileSheetId =
  | 'pulse'
  | 'queues'
  | 'borrowers'
  | null;

interface MobileDashboardHomeProps {
  overview: DashboardOverview | null;
  savings: Saving[];
  qardHasans: QardHasanRequest[];
  user: PublicUser;
  activeSessionRole?: SessionRole;
  availableSessionRoles?: SessionRole[];
  switchingRole?: boolean;
  onSwitchRole?: (nextRole: SessionRole) => void | Promise<void>;
  loading: boolean;
  overviewError?: boolean;
  overviewErrorMessage?: string;
  onRetryOverview?: () => void;
  activityLoading?: boolean;
  pendingBadgeCount: (sectionId: DashboardSectionId) => number;
  hasUnreadPriorityNotification?: boolean;
  onNavigate: (section: DashboardSectionId) => void;
  onOpenManagerDeskTab?: (tab: CommitteeDeskTab) => void;
  onOpenQardHasanModal?: () => void;
  onViewMemberProfile?: (userId: string) => void;
  onOpenP2pAckWindow?: (focusedKey?: string) => void;
  onRefresh: () => Promise<void>;
}

function MobileBottomSheet({
  open,
  title,
  subtitle,
  onClose,
  footer,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const tCommon = useTranslations('Common');
  const dragControls = useDragControls();
  const [mounted, setMounted] = useState(false);
  const modalTokenRef = useRef<symbol | null>(null);
  if (!modalTokenRef.current) {
    modalTokenRef.current = Symbol('MobileBottomSheet');
  }

  useEffect(() => {
    setMounted(true);
  }, []);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open || !modalTokenRef.current) return;
    const token = modalTokenRef.current;
    const unregister = registerTopModal(token);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      unregister();
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onClose]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[70] lg:hidden flex flex-col justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => {
              triggerHaptic('sheet');
              onClose();
            }}
            className="fixed inset-0 bg-slate-950/55 backdrop-blur-xs"
            aria-hidden="true"
          />

          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            drag="y"
            dragControls={dragControls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.04, bottom: 0.5 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 85 || info.velocity.y > 420) {
                triggerHaptic('sheet');
                onClose();
              }
            }}
            className="relative z-10 w-full max-h-[88dvh] bg-white/98 dark:bg-[#001E2B]/98 backdrop-blur-xl rounded-t-3xl border-t border-slate-200/90 dark:border-[#163948] shadow-2xl flex flex-col overflow-hidden"
          >
            <div
              onPointerDown={(e) => dragControls.start(e)}
              className="touch-none cursor-grab active:cursor-grabbing shrink-0"
            >
              <div className="pt-2.5 pb-1">
                <div
                  className="w-10 h-1 rounded-full bg-slate-300 dark:bg-[#1c4b5e] mx-auto"
                  aria-hidden="true"
                />
              </div>

              <div className="px-4 py-2 border-b border-slate-100 dark:border-[#163948] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {title}
                  </h2>
                  {subtitle && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {subtitle}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('sheet');
                    onClose();
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  aria-label={tCommon('closeItem', { title })}
                  className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#082B39] flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div
              className={`flex-1 min-h-0 overflow-y-auto overscroll-contain scrollbar-subtle pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-4 space-y-4 ${
                footer ? 'pb-6' : 'pb-[max(1.5rem,calc(env(safe-area-inset-bottom)+1rem))]'
              }`}
            >
              {children}
            </div>

            {footer && (
              <div className="pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-3 pb-[max(0.85rem,env(safe-area-inset-bottom))] border-t border-slate-200/80 dark:border-[#163948] bg-white/95 dark:bg-[#001E2B]/95 backdrop-blur-md shrink-0">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}

const MFS_TAP_SPRING = {
  type: 'spring' as const,
  stiffness: 540,
  damping: 28,
  mass: 0.6,
};

const TILE_SURFACE_CLASS =
  'border-slate-300/80 dark:border-[#163948] bg-gradient-to-b from-white via-white to-slate-50/90 dark:bg-none dark:bg-[#001E2B] hover:border-emerald-400/85 dark:hover:border-[#00ED64]/45 dark:hover:bg-[#042634] active:bg-emerald-50/60 dark:active:bg-[#082B39]';

function MfsGridTileButton({
  tile,
  compact = false,
  labelWeight = 'medium',
  singleLine = false,
}: {
  tile: DashboardIconTile;
  compact?: boolean;
  labelWeight?: 'medium' | 'semibold';
  singleLine?: boolean;
}) {
  const Icon = tile.Icon;

  return (
    <motion.button
      type="button"
      onClick={() => {
        triggerHaptic('tap');
        tile.onClick();
      }}
      whileTap={{ scale: 0.94, y: 1.5 }}
      transition={MFS_TAP_SPRING}
      className={`group relative ${
        compact ? 'mfs-tile-compact gap-1.5 rounded-2xl' : 'mfs-tile gap-2 rounded-2xl'
      } border shadow-[0_4px_14px_-6px_rgba(15,23,42,0.12)] dark:shadow-[0_6px_18px_-8px_rgba(0,10,15,0.58)] hover:shadow-[0_8px_20px_-8px_rgba(15,23,42,0.18)] flex flex-col items-center justify-center transition-all cursor-pointer ${TILE_SURFACE_CLASS}`}
    >
      {typeof tile.badge === 'number' && tile.badge > 0 && (
        <span className="absolute top-1.5 right-1.5 z-10 flex items-center justify-center">
          {tile.badgeBlink && (
            <span
              aria-hidden="true"
              className={`absolute inset-0 rounded-full pointer-events-none ${
                tile.badgeBlink === 'red'
                  ? 'bg-red-500 amanah-blink-ring-urgent'
                  : 'bg-amber-500 amanah-blink-ring'
              }`}
            />
          )}
          <span
            className={`relative min-w-[18px] h-[18px] px-1 rounded-full ring-2 ring-white dark:ring-slate-900 font-mono text-[10px] font-bold tabular-nums flex items-center justify-center shadow-xs ${
              tile.badgeBlink === 'red'
                ? 'bg-red-600 dark:bg-red-500 text-white'
                : 'bg-amber-600 text-white'
            }`}
          >
            {tile.badge > 99 ? '99+' : tile.badge}
          </span>
        </span>
      )}

      <span
        className={`mfs-tile-icon-box border flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:-translate-y-0.5 ${tile.iconBgClass}`}
      >
        <Icon
          className={`mfs-tile-icon ${tile.iconColorClass}`}
          strokeWidth={1.75}
          aria-hidden="true"
        />
      </span>

      <span
        className={`mfs-tile-label w-full px-0.5 ${
          labelWeight === 'semibold'
            ? 'font-semibold text-slate-800 dark:text-slate-100'
            : 'font-medium text-slate-700 dark:text-slate-200'
        } text-center ${singleLine ? 'line-clamp-1' : 'line-clamp-2'}`}
      >
        {tile.label}
      </span>
    </motion.button>
  );
}

export function MobileDashboardHome({
  overview,
  savings,
  qardHasans,
  user,
  activeSessionRole,
  availableSessionRoles,
  switchingRole = false,
  onSwitchRole,
  loading,
  overviewError = false,
  overviewErrorMessage,
  onRetryOverview,
  activityLoading = false,
  pendingBadgeCount,
  hasUnreadPriorityNotification = false,
  onNavigate,
  onOpenManagerDeskTab,
  onOpenQardHasanModal,
  onViewMemberProfile,
  onOpenP2pAckWindow,
  onRefresh,
}: MobileDashboardHomeProps) {
  const router = useRouter();
  const { switchSessionRole } = useCoopSession();
  const locale = useLocale() as AppLocale;
  const tCommon = useTranslations('Common');
  const tNav = useTranslations('Navigation');
  const tDash = useTranslations('Dashboard');
  const tIconEditor = useTranslations('MobileIconEditor');
  const [activeSheet, setActiveSheet] = useState<MobileSheetId>(null);
  const [moreExpanded, setMoreExpanded] = useState(false);
  const roleAccess = resolveDashboardRoleAccess(
    {
      ...user,
      activeSessionRole: activeSessionRole ?? user.activeSessionRole,
      availableSessionRoles:
        availableSessionRoles ??
        overview?.personal.availableSessionRoles ??
        user.availableSessionRoles,
    },
    overview?.personal
  );
  const {
    availableSessionRoles: resolvedAvailableRoles,
    activeSessionRole: resolvedActiveRole,
    isAdmin,
    isAccountsMember,
    isShuraMember,
    isBankHolderMember,
    isSmsReceiver,
    isGovernanceCommittee,
    isCommitteeMember,
  } = roleAccess;
  const activeDeskLabel = getDeskLabel(
    roleAccess.baseRole,
    locale,
    resolvedActiveRole
  );
  const canDeskQard = canAccessCommitteeDeskTab('qard-hasan', roleAccess);
  const canDeskSavings = canAccessCommitteeDeskTab('savings', roleAccess);
  const canDeskInstallments = canAccessCommitteeDeskTab('installments', roleAccess);
  const handleRoleSwitch = async (nextRole: SessionRole): Promise<void> => {
    if (onSwitchRole) {
      await onSwitchRole(nextRole);
      return;
    }
    await switchSessionRole(nextRole);
  };
  const openPublicRoute = (path: string) => {
    setMobileBrowseMode(true);
    router.push(path);
  };
  const openCharterPage = () => openPublicRoute('/rules');

  const ccy = overview?.config.currency || 'BDT';
  const projectStartDate = resolveProjectStartDate(overview?.config);
  const incomingP2pAckItems = useMemo(() => {
    if (isAdmin || user.status !== 'active') return [];
    return collectIncomingP2pAckItems({
      savings,
      qardHasans,
      recipientUserId: user.id,
      projectStartDate,
    });
  }, [isAdmin, user.status, user.id, savings, qardHasans, projectStartDate]);

  const recentActivity = useMemo(() => {
    const list: Array<{
      id: string;
      kind: 'saving' | 'qardHasan';
      title: string;
      subtitle: string;
      amount: number;
      status: string;
      dateIso: string;
      target: DashboardSectionId;
    }> = [];

    savings
      .filter((c) => (isAdmin ? true : c.userId === user.id))
      .slice(0, 8)
      .forEach((c) => {
        list.push({
          id: `c-${c.id}`,
          kind: 'saving',
          title: isAdmin
            ? `${c.memberName} · ${formatBillingMonth(c.billingMonth)}`
            : `${tDash('mobile.monthlySavingsLabel')} · ${formatBillingMonth(c.billingMonth)}`,
          subtitle: `${c.channel.toUpperCase()} · ${c.providerName}`,
          amount: c.amount,
          status: c.status,
          dateIso: c.reviewedAt || c.submittedAt,
          target: isAdmin ? 'transaction-history' : 'monthly-savings',
        });
      });

    qardHasans
      .filter((l) =>
        isAdmin
          ? true
          : l.borrowerId === user.id ||
            (Boolean(user.memberCode) && l.borrowerCode === user.memberCode)
      )
      .slice(0, 6)
      .forEach((l) => {
        list.push({
          id: `l-${l.id}`,
          kind: 'qardHasan',
          title: isAdmin
            ? `${l.borrowerName} · ${l.id}`
            : `${tDash('mobile.qardHasanLabel')} · ${l.id}`,
          subtitle: `${l.installmentMonths} ${tCommon('monthsShort')} · ${l.purpose}`,
          amount: l.amount,
          status: l.status,
          dateIso: l.approvedAt || l.requestedAt,
          target: isAdmin ? 'transaction-history' : 'qard-hasan',
        });
      });

    list.sort((a, b) => b.dateIso.localeCompare(a.dateIso));
    return list.slice(0, 5);
  }, [savings, qardHasans, isAdmin, user.id, user.memberCode, tDash, tCommon]);

  const resolvedMemberIcons = resolveMemberMobileOverviewIcons({
    userIcons: user.mobileOverviewIcons,
    coopIcons: overview?.config.mobileMemberOverviewIcons,
    isManager: isCommitteeMember,
    isAdmin,
    isGovernanceCommittee,
    isAccountsMember,
    isShuraMember,
    isBankHolderMember,
    isSmsReceiver,
  });

  if (loading && !overviewError) {
    return <MobileDashboardHomeSkeleton />;
  }

  if (!overview) {
    return (
      <div className="space-y-3.5">
        {resolvedAvailableRoles.length > 1 && (
          <div className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-2xl border border-emerald-200/80 dark:border-[#163948] bg-white/95 dark:bg-[#001E2B]/92 shadow-[0_3px_14px_-8px_rgba(15,23,42,0.08)]">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
              {tCommon('activeRole')}
            </span>
            <DashboardRoleSwitcher
              activeRole={resolvedActiveRole}
              roles={resolvedAvailableRoles}
              switching={switchingRole}
              onSwitchRole={handleRoleSwitch}
              compact
            />
          </div>
        )}
        <div
          role="alert"
          className="rounded-2xl border border-amber-200/90 dark:border-amber-900/60 bg-white/95 dark:bg-[#001E2B]/95 p-5 text-center space-y-3.5 shadow-sm"
        >
          <div className="w-11 h-11 mx-auto rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {tDash('overviewView.loadErrorTitle')}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {overviewErrorMessage || tDash('overviewView.loadErrorDesc')}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                if (onRetryOverview) {
                  onRetryOverview();
                } else {
                  void onRefresh();
                }
              }}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{tCommon('retry')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined') {
                  window.location.reload();
                }
              }}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
            >
              {tCommon('refreshPage')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { config, treasury, personal, phase, daysUntilMaturity } = overview;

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

  const totalQueueCount =
    treasury.pendingShuraReviewCount +
    treasury.pendingQardHasansReviewCount +
    treasury.pendingVotesCount +
    treasury.pendingSavingsCount +
    treasury.pendingDisbursementsCount +
    treasury.pendingRepaymentsCount;

  const thisMonthSavingPct =
    treasury.thisMonthSavingTarget > 0
      ? Math.min(
          100,
          Math.round(
            (treasury.thisMonthSavingCollected /
              treasury.thisMonthSavingTarget) *
              100
          )
        )
      : 0;

  const thisMonthClearancePct =
    treasury.thisMonthClearanceTotalMembers > 0
      ? Math.round(
          (treasury.thisMonthClearanceClearedMembers /
            treasury.thisMonthClearanceTotalMembers) *
            100
        )
      : 0;

  const qardHasanProgress = (() => {
    if (!myActiveOrPendingQardHasan) return null;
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
      const requiredCount = Math.max(5, qardHasan.shuraRequiredSignatures || 5);
      progressPct = Math.max(20, Math.min(75, 20 + Math.round((signedCount / requiredCount) * 55)));
      stageCaption = tDash('overviewView.stageShuraReview', {
        signed: signedCount,
        total: requiredCount,
      });
    } else if (qardHasan.status === 'shura_declined') {
      progressPct = 25;
      barColor = 'bg-rose-500';
      stageCaption = tDash('overviewView.stageShuraReturned', {
        reason: qardHasan.shuraDeclineSummary?.reason || tDash('overviewView.stageShuraReturnedFallback'),
      });
    } else if (qardHasan.status === 'pending_manager_review') {
      progressPct = 35;
      stageCaption = tDash('mobile.queuedInDesk', {
        desk: activeDeskLabel,
      });
    } else if (qardHasan.status === 'pending_vote') {
      progressPct = 60;
      const cast = qardHasan.totalVotesCast ?? qardHasan.votes.length;
      stageCaption = tDash('mobile.secretBallotOpen', {
        cast,
        total: qardHasan.totalEligibleVoters,
      });
    } else if (qardHasan.status === 'pending_accounts_decision') {
      progressPct = 78;
      stageCaption = tDash('overviewView.stageAccountsDecision');
      barColor = 'bg-teal-600 dark:bg-teal-500';
    } else if (qardHasan.status === 'deferred_next_month') {
      progressPct = 65;
      stageCaption = tDash('overviewView.stageDeferredNextMonth', {
        month: qardHasan.deferredToMonth || '—',
      });
      barColor = 'bg-amber-500';
    } else if (qardHasan.status === 'approved_pending_disbursement') {
      progressPct = 85;
      stageCaption = tDash('mobile.quorumApprovedPayout');
      barColor = 'bg-teal-600 dark:bg-teal-500';
    } else if (qardHasan.status === 'active') {
      progressPct =
        qardHasan.amount > 0
          ? Math.min(100, Math.round((qardHasan.totalRepaid / qardHasan.amount) * 100))
          : 0;
      stageCaption = tDash('mobile.repaidOfTotal', {
        repaid: formatMoney(qardHasan.totalRepaid, ccy),
        total: formatMoney(qardHasan.amount, ccy),
      });
      barColor = 'bg-emerald-600';
    }
    return { qardHasan, progressPct, stageCaption, barColor };
  })();

  const openSheetWithHaptic = (sheet: Exclude<MobileSheetId, null>) => {
    triggerHaptic('sheet');
    setActiveSheet(sheet);
  };

  const notifBadgeCount = pendingBadgeCount('notifications');

  const makeTile = (
    id: MobileMemberTileId,
    label: string,
    onClick: () => void,
    extras?: { badge?: number; badgeBlink?: 'amber' | 'red' }
  ): DashboardIconTile => {
    const meta = MOBILE_MEMBER_TILE_MAP[id];
    return {
      id,
      label,
      Icon: MOBILE_MEMBER_TILE_ICONS[id],
      iconBgClass: meta.iconBgClass,
      iconColorClass: meta.iconColorClass,
      badge: extras?.badge,
      badgeBlink: extras?.badgeBlink,
      onClick,
    };
  };

  const memberTileById: Record<MobileMemberTileId, DashboardIconTile> = {
    'pay-monthly-savings': makeTile(
      'pay-monthly-savings',
      tNav('savings'),
      () => onNavigate('monthly-savings'),
      { badge: isCommitteeMember ? pendingBadgeCount('monthly-savings') : 0 }
    ),
    'qard-hasan': makeTile('qard-hasan', tNav('qardHasan'), () =>
      onNavigate('qard-hasan')
    ),
    'request-qard-hasan': makeTile('request-qard-hasan', tNav('requestQardHasan'), () =>
      onOpenQardHasanModal ? onOpenQardHasanModal() : onNavigate('qard-hasan')
    ),
    'my-amanah': makeTile('my-amanah', tNav('myAmanah'), () => onNavigate('my-amanah'), {
      badge: isCommitteeMember ? pendingBadgeCount('my-amanah') : 0,
    }),
    members: makeTile('members', tNav('members'), () => onNavigate('members')),
    'balance-sheet': makeTile('balance-sheet', tNav('balanceSheet'), () =>
      onNavigate('balance-sheet')
    ),
    'transaction-history': makeTile('transaction-history', tNav('transactions'), () =>
      onNavigate('transaction-history')
    ),
    statistics: makeTile('statistics', tNav('statistics'), () => onNavigate('statistics')),
    committees: makeTile('committees', tNav('committees'), () =>
      onNavigate('committees')
    ),
    meetings: makeTile('meetings', tNav('meetings'), () => onNavigate('meetings'), {
      badge: pendingBadgeCount('meetings'),
    }),
    voting: makeTile('voting', tNav('voting'), () => onNavigate('voting'), {
      badge: pendingBadgeCount('voting'),
    }),
    'monthly-pulse': makeTile('monthly-pulse', tIconEditor('tiles.monthlyPulse'), () =>
      openSheetWithHaptic('pulse')
    ),
    'active-borrowers': makeTile(
      'active-borrowers',
      tIconEditor('tiles.activeBorrowers'),
      () => openSheetWithHaptic('borrowers'),
      { badge: treasury.activeBorrowers.length }
    ),
    'approval-queues': makeTile(
      'approval-queues',
      tIconEditor('tiles.approvalQueues'),
      () => openSheetWithHaptic('queues'),
      { badge: totalQueueCount }
    ),
    charter: makeTile('charter', tNav('charter'), openCharterPage),
    'how-it-works': makeTile('how-it-works', tNav('howItWorks'), () =>
      openPublicRoute('/how-it-works')
    ),
    about: makeTile('about', tNav('about'), () => openPublicRoute('/about')),
    faq: makeTile('faq', tNav('faq'), () => openPublicRoute('/#faq')),
    'public-website': makeTile('public-website', tNav('publicWebsite'), () =>
      openPublicRoute('/')
    ),
    notifications: makeTile(
      'notifications',
      tNav('notifications'),
      () => onNavigate('notifications'),
      {
        badge: notifBadgeCount,
        badgeBlink:
          notifBadgeCount > 0
            ? hasUnreadPriorityNotification
              ? 'red'
              : 'amber'
            : undefined,
      }
    ),
    'my-profile': makeTile('my-profile', tNav('profile'), () =>
      onNavigate('my-profile')
    ),
    'committee-desk': makeTile(
      'committee-desk',
      activeDeskLabel,
      () => onNavigate('committee-desk'),
      { badge: pendingBadgeCount('committee-desk') }
    ),
    'member-registry': makeTile(
      'member-registry',
      isAdmin ? tNav('usersAndRoles') : tNav('memberRegistry'),
      () => onNavigate('member-registry'),
      { badge: pendingBadgeCount('member-registry') }
    ),
    'verify-savings': makeTile(
      'verify-savings',
      tIconEditor('tiles.managerSavings'),
      () =>
        onOpenManagerDeskTab
          ? onOpenManagerDeskTab('savings')
          : onNavigate('committee-desk'),
      { badge: treasury.pendingSavingsCount }
    ),
    'review-qard-hasan': makeTile(
      'review-qard-hasan',
      tIconEditor('tiles.managerQardHasans'),
      () =>
        onOpenManagerDeskTab
          ? onOpenManagerDeskTab('qard-hasan')
          : onNavigate('committee-desk'),
      {
        badge:
          treasury.pendingShuraReviewCount +
          treasury.pendingQardHasansReviewCount +
          treasury.pendingDisbursementsCount,
      }
    ),
    'verify-installments': makeTile(
      'verify-installments',
      tIconEditor('tiles.managerInstallments'),
      () =>
        onOpenManagerDeskTab
          ? onOpenManagerDeskTab('installments')
          : onNavigate('committee-desk'),
      { badge: treasury.pendingRepaymentsCount }
    ),
    'site-settings': makeTile('site-settings', tNav('siteSettings'), () =>
      onNavigate('site-settings'),
      { badge: pendingBadgeCount('site-settings') }
    ),
    'site-activity': makeTile('site-activity', tNav('siteActivity'), () =>
      onNavigate('site-activity')
    ),
  };

  // 1. Primary Services (4-col quick-action icon grid)
  const coreActionTiles: DashboardIconTile[] = resolvedMemberIcons.services
    .map((id) => memberTileById[id])
    .filter(Boolean);

  // 2. More Section (4-col iconic grid)
  const functionalPageTiles: DashboardIconTile[] = resolvedMemberIcons.more
    .map((id) => memberTileById[id])
    .filter(Boolean);

  return (
    <div className="space-y-3.5">
      {/* Architecture-Aligned 6-Slide Mobile Dashboard Banner */}
      <MobileDashboardBanner
        config={config}
        treasury={treasury}
        personal={personal}
        phase={phase}
        daysUntilMaturity={daysUntilMaturity}
        user={user}
        totalQueueCount={totalQueueCount}
        thisMonthSavingPct={thisMonthSavingPct}
        qardHasanProgress={qardHasanProgress}
        onOpenSheet={(sheet) => openSheetWithHaptic(sheet)}
        onNavigate={onNavigate}
      />

      {resolvedAvailableRoles.length > 1 && (
        <div className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-2xl border border-emerald-200/80 dark:border-[#163948] bg-white/95 dark:bg-[#001E2B]/92 shadow-[0_3px_14px_-8px_rgba(15,23,42,0.08)]">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
            {tCommon('activeRole')}
          </span>
          <DashboardRoleSwitcher
            activeRole={resolvedActiveRole}
            roles={resolvedAvailableRoles}
            switching={switchingRole}
            onSwitchRole={handleRoleSwitch}
            compact
          />
        </div>
      )}

      {/* Personal Member Standing Quick Wallet Bar */}
      {!isAdmin && (
        <motion.button
          type="button"
          whileTap={{ scale: 0.985 }}
          transition={MFS_TAP_SPRING}
          onClick={() =>
            onNavigate(personal.dueSavingAmount > 0 ? 'monthly-savings' : 'my-amanah')
          }
          className={`w-full min-h-[50px] px-3.5 py-2.5 rounded-2xl border ring-1 ring-inset ring-white/80 dark:ring-white/[0.04] shadow-[0_3px_14px_-8px_rgba(15,23,42,0.08)] dark:shadow-[0_6px_18px_-8px_rgba(0,0,0,0.45)] flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer ${
            personal.dueSavingAmount > 0
              ? 'border-amber-200/85 dark:border-amber-800/60 bg-amber-50/75 dark:bg-amber-950/25'
              : 'border-emerald-200/80 dark:border-emerald-900/50 bg-white/95 dark:bg-slate-900/90'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-emerald-500/12 dark:bg-emerald-400/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <SavingIcon className="w-4 h-4" strokeWidth={1.85} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                {tDash('mobile.mySavings')} · <span className="font-mono">{user.memberCode}</span>
              </div>
              <div className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white truncate">
                {formatMoney(personal.totalSaved, ccy)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {personal.dueSavingAmount > 0 ? (
              <span className="text-right">
                <span className="block text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                  {tDash('mobile.banner.dueNowSuffix')}
                </span>
                <span className="block font-mono text-[13px] font-bold tabular-nums text-amber-800 dark:text-amber-300">
                  {formatMoney(personal.dueSavingAmount, ccy)}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{tDash('mobile.duesClear')}</span>
              </span>
            )}
            <ChevronRight className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" aria-hidden="true" />
          </div>
        </motion.button>
      )}

      {/* 1. Actionable Alerts & Active Loan Stage Tracker */}
      {(incomingP2pAckItems.length > 0 ||
        (!isAdmin && (personal.pendingP2pAckCount || 0) > 0) ||
        (!isAdmin && !personal.eligibility.noOverdueInstallments) ||
        (isAdmin && treasury.overdueInstallmentsCount > 0) ||
        (isAdmin && treasury.pendingMembersCount > 0) ||
        qardHasanProgress) && (
        <div className="space-y-2">
          {!isAdmin &&
            (incomingP2pAckItems.length > 0 || (personal.pendingP2pAckCount || 0) > 0) && (
              <P2pRecipientAckDashboardCard
                compact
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

          {((!isAdmin && !personal.eligibility.noOverdueInstallments) ||
            (isAdmin && treasury.overdueInstallmentsCount > 0)) && (
            <button
              type="button"
              onClick={() =>
                isAdmin ? setActiveSheet('borrowers') : onNavigate('qard-hasan')
              }
              className="w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-gradient-to-r from-rose-50/95 to-rose-50/40 dark:from-rose-950/40 dark:to-[#02232D] flex items-center justify-between gap-3 text-left active:scale-[0.99] transition-transform cursor-pointer animate__animated animate__fadeIn"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl border border-rose-700/20 dark:border-[#6B1D28] bg-gradient-to-br from-rose-50 to-rose-100/90 dark:bg-none dark:bg-[#360E14] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-none flex items-center justify-center shrink-0">
                  <AlertNoticeIcon className="w-[18px] h-[18px] text-red-600 mdb-icon-rose" strokeWidth={1.7} />
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-red-900 dark:text-red-200 truncate">
                    {isAdmin
                      ? tDash('alerts.overdueCoopInstallments', { count: treasury.overdueInstallmentsCount })
                      : tDash('alerts.overdueInstallments', { count: personal.eligibility.overdueCount ?? 0 })}
                  </div>
                  <div className="text-xs text-red-800 dark:text-red-300 truncate">
                    {isAdmin ? tDash('alerts.tapInspectBorrowers') : tDash('alerts.tapSettleQardHasan')}
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            </button>
          )}

          {isAdmin && treasury.pendingMembersCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('member-registry')}
              className="w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl border border-amber-200 dark:border-amber-500/30 bg-gradient-to-r from-amber-50/95 to-amber-50/40 dark:from-amber-950/40 dark:to-[#02232D] flex items-center justify-between gap-3 text-left active:scale-[0.99] transition-transform cursor-pointer animate__animated animate__fadeIn"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl border border-amber-700/20 dark:border-[#5C4408] bg-gradient-to-br from-amber-50 via-amber-50/90 to-amber-100/90 dark:bg-none dark:bg-[#291F05] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-none flex items-center justify-center shrink-0">
                  <VerifiedCheckIcon className="w-[18px] h-[18px] text-amber-700 mdb-icon-gold" strokeWidth={1.7} />
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-amber-900 dark:text-amber-200 truncate">
                    {tDash('alerts.pendingMemberApprovals', { count: treasury.pendingMembersCount })}
                  </div>
                  <div className="text-xs text-amber-800 dark:text-amber-300 truncate">
                    {tDash('alerts.tapReviewKyc')}
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
            </button>
          )}

          {qardHasanProgress && (() => {
            const stageIdx =
              qardHasanProgress.qardHasan.status === 'pending_shura_review' ||
              qardHasanProgress.qardHasan.status === 'shura_declined' ||
              qardHasanProgress.qardHasan.status === 'pending_manager_review'
                ? 0
                : qardHasanProgress.qardHasan.status === 'pending_vote'
                  ? 1
                  : qardHasanProgress.qardHasan.status === 'pending_accounts_decision' ||
                      qardHasanProgress.qardHasan.status === 'deferred_next_month' ||
                      qardHasanProgress.qardHasan.status === 'approved_pending_disbursement'
                    ? 2
                    : 3;
            const stageLabels = [
              tDash('mobile.qardHasanStepShura'),
              tDash('mobile.qardHasanStepBallot'),
              tDash('mobile.qardHasanStepPayout'),
              tDash('mobile.qardHasanStepRepay'),
            ];
            return (
              <div className="rounded-2xl border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/65 dark:bg-teal-950/25 p-3.5 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900 dark:text-white">
                      <QardHasanIcon className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                      <span className="font-mono">{qardHasanProgress.qardHasan.applicationId || qardHasanProgress.qardHasan.id}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(qardHasanProgress.qardHasan.amount, ccy)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 flex flex-wrap items-center gap-1.5">
                      <StatusText status={qardHasanProgress.qardHasan.status} />
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {qardHasanProgress.qardHasan.installmentMonths} {tCommon('monthsShort')}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onNavigate(
                        qardHasanProgress.qardHasan.status === 'pending_vote' ? 'voting' : 'qard-hasan'
                      )
                    }
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 text-white text-xs font-semibold shadow-xs inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer active:scale-95 transition-all"
                  >
                    <span>
                      {qardHasanProgress.qardHasan.status === 'pending_vote'
                        ? tDash('alerts.openVoting')
                        : tDash('alerts.openQardHasan')}
                    </span>
                    <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>

                {/* 4-Stage Visual Stepper */}
                <div className="grid grid-cols-4 gap-1 pt-0.5">
                  {stageLabels.map((lbl, idx) => {
                    const done = stageIdx > idx || (stageIdx === 3 && idx === 3 && qardHasanProgress.progressPct === 100);
                    const active = stageIdx === idx;
                    return (
                      <div key={lbl} className="space-y-1">
                        <div
                          className={`h-1 rounded-full transition-colors ${
                            done
                              ? 'bg-emerald-600 dark:bg-emerald-400'
                              : active
                                ? 'bg-teal-600 dark:bg-teal-400'
                                : 'bg-slate-200 dark:bg-[#163948]'
                          }`}
                        />
                        <div
                          className={`text-xs text-center truncate ${
                            active || done
                              ? 'font-semibold text-slate-800 dark:text-slate-100'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {lbl}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-1">
                  <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${qardHasanProgress.barColor}`}
                      style={{ width: `${qardHasanProgress.progressPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <span className="truncate">{qardHasanProgress.stageCaption}</span>
                    <span className="font-mono tabular-nums shrink-0 font-semibold">
                      {qardHasanProgress.progressPct}%
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* 3. Treasury Headline KPI Strip (2-col clean grid) */}
      <section aria-label={tDash('fundOverview')} className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="text-[13px] font-semibold text-slate-700 dark:text-slate-300">
            {tDash('fundOverview')}
          </h2>
          <div className="flex items-center gap-3 shrink-0">
            {totalQueueCount > 0 && (
              <button
                type="button"
                onClick={() => openSheetWithHaptic('queues')}
                className="text-xs font-medium text-amber-700 dark:text-amber-400 inline-flex items-center gap-1 cursor-pointer min-h-[32px] px-1"
              >
                <span>{tDash('approvalQueues')} ({totalQueueCount})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => openSheetWithHaptic('pulse')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 cursor-pointer min-h-[32px] px-1"
            >
              <span>{tDash('sheets.pulseTitle', { month: treasury.thisMonthKey })}</span>
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <motion.button
            type="button"
            onClick={() => onNavigate('balance-sheet')}
            whileTap={{ scale: 0.96, y: 1.5 }}
            transition={MFS_TAP_SPRING}
            className="min-h-[104px] p-3.5 rounded-2xl amanah-card-emerald border shadow-[0_4px_16px_-10px_rgba(15,23,42,0.1)] dark:shadow-[0_6px_18px_-10px_rgba(0,10,15,0.6)] active:shadow-inner flex flex-col justify-between text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 w-full">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {tDash('fundHeight')}
              </span>
              <span className="w-9 h-9 rounded-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.88),0_3px_10px_-5px_rgba(16,185,129,0.14)] dark:shadow-none bg-gradient-to-br from-emerald-50 via-emerald-50/90 to-emerald-100/95 dark:bg-none dark:bg-[#023430] border border-emerald-700/20 dark:border-[#0B5340] flex items-center justify-center shrink-0">
                <ActiveBorrowersIcon className="w-[18px] h-[18px] text-emerald-700 mdb-icon-emerald" strokeWidth={1.7} />
              </span>
            </div>
            <div className="space-y-1 w-full">
              <div className="font-mono text-[15px] font-bold tabular-nums text-emerald-700 dark:text-[#00ED64]">
                {formatMoney(treasury.amanahHeight, ccy)}
              </div>
              <div className="h-1 w-full rounded-full bg-slate-100 dark:bg-[#082B39] overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-700 dark:from-[#00ED64] dark:to-[#13AA52]"
                  style={{ width: `${thisMonthSavingPct}%` }}
                />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {tDash('kpi.membersMonthPct', {
                  count: treasury.savingMembersCount,
                  pct: thisMonthSavingPct,
                })}
              </div>
            </div>
          </motion.button>

          <motion.button
            type="button"
            onClick={() => onNavigate('transaction-history')}
            whileTap={{ scale: 0.96, y: 1.5 }}
            transition={MFS_TAP_SPRING}
            className="min-h-[104px] p-3.5 rounded-2xl amanah-card-sky border shadow-[0_4px_16px_-10px_rgba(15,23,42,0.1)] dark:shadow-[0_6px_18px_-10px_rgba(0,10,15,0.6)] active:shadow-inner flex flex-col justify-between text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 w-full">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {tDash('kpi.currentBalance')}
              </span>
              <span className="w-9 h-9 rounded-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.88),0_3px_10px_-5px_rgba(16,185,129,0.14)] dark:shadow-none bg-gradient-to-br from-teal-50 via-teal-50/85 to-teal-100/90 dark:bg-none dark:bg-[#042E38] border border-teal-700/20 dark:border-[#114B59] flex items-center justify-center shrink-0">
                <AboutSecurityIcon className="w-[18px] h-[18px] text-teal-700 mdb-icon-teal" strokeWidth={1.7} />
              </span>
            </div>
            <div className="space-y-1 w-full">
              <div className="font-mono text-[15px] font-bold tabular-nums text-slate-900 dark:text-white">
                {formatMoney(treasury.currentBalance, ccy)}
              </div>
              <div className="flex items-center justify-between gap-1 text-xs text-slate-500 dark:text-slate-400">
                <span className="truncate">{tDash('kpi.liquidReserveTapLedger')}</span>
                <ChevronRight className="w-3 h-3 shrink-0 opacity-70" aria-hidden="true" />
              </div>
            </div>
          </motion.button>
        </div>
      </section>

      {/* 4. Core Services Grid */}
      <section aria-label={tDash('mobile.services')} className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="text-[13px] font-semibold text-slate-700 dark:text-slate-300">
            {tDash('mobile.services')}
          </h2>
        </div>

        {coreActionTiles.length > 0 && (
          <div className="mfs-icon-grid-4">
            {coreActionTiles.map((tile) => (
              <MfsGridTileButton key={tile.id} tile={tile} labelWeight="semibold" />
            ))}
          </div>
        )}
      </section>

      {/* 5. More Section (4-col iconic grid, primarily collapsed) */}
      {functionalPageTiles.length > 0 && (() => {
        const morePendingCount = functionalPageTiles.reduce(
          (sum, tile) => sum + (typeof tile.badge === 'number' && tile.badge > 0 ? tile.badge : 0),
          0
        );
        const hasUrgentMoreBadge = functionalPageTiles.some(
          (tile) => tile.badgeBlink === 'red' && typeof tile.badge === 'number' && tile.badge > 0
        );

        return (
          <section aria-label={tDash('mobile.more')} className="space-y-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setMoreExpanded((prev) => !prev);
              }}
              aria-expanded={moreExpanded}
              aria-controls="mfs-more-grid"
              className="w-full min-h-[46px] px-3.5 py-2.5 rounded-2xl bg-white/95 dark:bg-[#001E2B]/94 border border-slate-200/80 dark:border-[#163948] shadow-[0_2px_10px_-6px_rgba(15,23,42,0.08)] dark:shadow-[0_4px_14px_-8px_rgba(0,10,15,0.55)] hover:bg-slate-50 dark:hover:bg-[#02232D] active:scale-[0.99] flex items-center justify-between gap-2 transition-all cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[13px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                  {isAdmin ? tDash('mobile.governanceLedgerPages') : tDash('mobile.more')}
                </span>
                <span className="font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500">
                  ({functionalPageTiles.length})
                </span>
                {morePendingCount > 0 && (
                  <span
                    className={`min-w-[18px] h-[18px] px-1.5 rounded-full font-mono text-[10px] font-bold tabular-nums text-white inline-flex items-center justify-center ${
                      hasUrgentMoreBadge
                        ? 'bg-red-600 dark:bg-red-500'
                        : 'bg-amber-600'
                    }`}
                  >
                    {morePendingCount > 99 ? '99+' : morePendingCount}
                  </span>
                )}
              </div>
              <ChevronDown
                className={`w-4 h-4 text-slate-500 dark:text-slate-400 transition-transform duration-200 shrink-0 ${
                  moreExpanded ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            <AnimatePresence initial={false}>
              {moreExpanded && (
                <motion.div
                  id="mfs-more-grid"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="mfs-icon-grid-4 pt-1">
                    {functionalPageTiles.map((tile) => (
                      <MfsGridTileButton key={tile.id} tile={tile} compact />
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        );
      })()}

      {/* 6. Recent Activity Tap-List */}
      <section aria-label={tDash('mobile.recentActivity')} className="space-y-2">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="text-[13px] font-semibold text-slate-700 dark:text-slate-300">
            {tDash('mobile.recentActivity')}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('transaction-history')}
            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 cursor-pointer min-h-[40px] px-1.5"
          >
            <span>{tDash('mobile.seeAll')}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="rounded-2xl bg-white/95 dark:bg-[#001E2B]/94 border border-slate-200/80 dark:border-[#163948] shadow-[0_4px_16px_-12px_rgba(15,23,42,0.08)] dark:shadow-[0_6px_20px_-10px_rgba(0,10,15,0.55)] divide-y divide-slate-100 dark:divide-[#163948] overflow-hidden">
          {activityLoading && recentActivity.length === 0 ? (
            <MobileActivityRowsSkeleton rows={3} />
          ) : recentActivity.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
              {tDash('mobile.noRecentActivity')}
            </div>
          ) : (
            recentActivity.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.target)}
                className="w-full min-h-[60px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-[#02232D] active:bg-slate-100 dark:active:bg-[#082B39] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-10 h-10 rounded-xl border shadow-[inset_0_1px_0_rgba(255,255,255,0.88),0_3px_8px_-4px_rgba(16,185,129,0.12)] dark:shadow-none flex items-center justify-center shrink-0 ${
                      item.kind === 'saving'
                        ? 'border-emerald-700/20 dark:border-[#0B5340] bg-gradient-to-br from-emerald-50 via-emerald-50/90 to-emerald-100/95 dark:bg-none dark:bg-[#023430] text-emerald-700 mdb-icon-emerald'
                        : 'border-amber-700/20 dark:border-[#5C4408] bg-gradient-to-br from-amber-50 via-amber-50/90 to-amber-100/90 dark:bg-none dark:bg-[#291F05] text-amber-700 mdb-icon-gold'
                    }`}
                  >
                    {item.kind === 'saving' ? (
                      <SavingIcon className="w-[19px] h-[19px]" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <QardHasanIcon className="w-[19px] h-[19px]" strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                      {item.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {formatShortDate(item.dateIso)} · {item.subtitle}
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-[13px] font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    {formatMoney(item.amount, ccy)}
                  </div>
                  <div className="text-xs mt-0.5 flex justify-end">
                    <StatusText status={item.status} />
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </section>

      {/* ==================== DRILL-DOWN BOTTOM SHEETS ==================== */}

      {/* Sheet 1: Monthly Treasury Pulse & Clearance */}
      <MobileBottomSheet
        open={activeSheet === 'pulse'}
        onClose={() => setActiveSheet(null)}
        title={tDash('sheets.pulseTitle', { month: treasury.thisMonthKey })}
        subtitle={tDash('sheets.pulseSubtitle', {
          cleared: treasury.thisMonthClearanceClearedMembers,
          total: treasury.thisMonthClearanceTotalMembers,
          date: formatShortDate(config.maturityDate),
        })}
      >
        <div className="rounded-xl bg-emerald-50/65 dark:bg-emerald-950/25 p-3.5 space-y-1.5">
          <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
            {phase === 'qard_hasan'
              ? tDash('phase1Title')
              : tDash('phase2Title')}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {config.halalInvestmentThesis}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl bg-slate-50/85 dark:bg-slate-950/45 p-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 font-medium">
              <span className="truncate">{tDash('sheets.thisMonthSaving')}</span>
              <MonthlyPulseIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {formatMoney(treasury.thisMonthSavingCollected, ccy)}{' '}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400 block sm:inline">
                / {formatMoney(treasury.thisMonthSavingTarget, ccy)}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-500 to-emerald-700 rounded-full"
                style={{ width: `${thisMonthSavingPct}%` }}
              />
            </div>
          </div>

          <div className="rounded-xl bg-slate-50/85 dark:bg-slate-950/45 p-3 space-y-1.5">
            <div className="text-xs text-slate-600 dark:text-slate-400 font-medium">
              {tDash('sheets.thisMonthDue')}
            </div>
            <div
              className={`text-sm font-bold font-mono tabular-nums ${
                treasury.thisMonthDueRemaining > 0
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {formatMoney(treasury.thisMonthDueRemaining, ccy)}{' '}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400 block sm:inline">
                / {formatMoney(treasury.thisMonthDueTarget, ccy)}
              </span>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
              {treasury.thisMonthDueRemaining === 0
                ? tDash('sheets.allTargetsCollected')
                : tDash('sheets.pendingCollectionCycle')}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50/85 dark:bg-slate-950/45 p-3 space-y-1.5">
            <div className="text-xs text-slate-600 dark:text-slate-400 font-medium">
              {tDash('sheets.thisMonthHasanInstallment')}
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {formatMoney(treasury.thisMonthHasanInstallmentCollected, ccy)}{' '}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400 block sm:inline">
                / {formatMoney(treasury.thisMonthHasanInstallmentNeed, ccy)}
              </span>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
              {treasury.thisMonthHasanInstallmentNeed > 0
                ? tDash('sheets.installmentsDueCollected')
                : tDash('sheets.noInstallmentsDue')}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50/85 dark:bg-slate-950/45 p-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 font-medium">
              <span className="truncate">{tDash('sheets.thisMonthClearance')}</span>
              <MembersIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={1.75} />
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {treasury.thisMonthClearanceClearedMembers}{' '}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                / {treasury.thisMonthClearanceTotalMembers} {tDash('sheets.clearedSuffix')}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-500 to-emerald-700 rounded-full"
                style={{ width: `${thisMonthClearancePct}%` }}
              />
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between pb-1">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {tDash('sheets.thisMonthMemberClearance')}
            </h3>
            <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400 font-semibold tabular-nums">
              {treasury.thisMonthClearanceClearedMembers}/{treasury.thisMonthClearanceTotalMembers}
            </span>
          </div>

          {treasury.thisMonthMemberClearance.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              {tDash('sheets.noActiveSavers')}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
              {treasury.thisMonthMemberClearance.map((entry) => (
                <button
                  key={entry.userId}
                  type="button"
                  onClick={() => {
                    if (onViewMemberProfile) {
                      setActiveSheet(null);
                      onViewMemberProfile(entry.userId);
                    }
                  }}
                  className="w-full min-h-[54px] py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-slate-900 dark:text-white truncate">
                      {entry.memberName}{' '}
                      <span className="font-mono text-slate-500 dark:text-slate-400 font-normal">
                        ({entry.memberCode})
                      </span>
                    </div>
                    <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {formatMoney(entry.savedAmount, ccy)} /{' '}
                      {formatMoney(entry.targetAmount, ccy)}
                    </div>
                  </div>

                  <span
                    className={`font-semibold text-xs uppercase tracking-wide shrink-0 ${
                      entry.status === 'cleared'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : entry.status === 'pending'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-red-700 dark:text-red-400'
                    }`}
                  >
                    {entry.status === 'cleared'
                      ? tDash('sheets.clearedBadge')
                      : entry.status === 'pending'
                        ? tDash('sheets.pendingReviewBadge')
                        : tDash('sheets.dueBadge')}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </MobileBottomSheet>

      {/* Sheet 2: Active Governance & Approval Queues */}
      <MobileBottomSheet
        open={activeSheet === 'queues'}
        onClose={() => setActiveSheet(null)}
        title={tDash('sheets.queuesTitle')}
        subtitle={tDash('sheets.queuesSubtitle')}
      >
        <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setActiveSheet(null);
              if (canDeskQard && onOpenManagerDeskTab) onOpenManagerDeskTab('qard-hasan');
              else onNavigate(canDeskQard ? 'committee-desk' : 'qard-hasan');
            }}
            className="w-full min-h-[64px] py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/35 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl border border-amber-700/20 dark:border-[#5C4408] bg-gradient-to-br from-amber-50 via-amber-50/90 to-amber-100/90 dark:bg-none dark:bg-[#291F05] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-none flex items-center justify-center shrink-0">
                <ClockQueueIcon className="w-[19px] h-[19px] text-amber-700 mdb-icon-gold" strokeWidth={1.7} />
              </span>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
                  {tDash('sheets.pendingQardHasanReviews')}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                  {canDeskQard
                    ? tDash('sheets.initiateBallotInDesk', {
                        desk: activeDeskLabel,
                      })
                    : tDash('sheets.inspectQardHasanQueue')}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {treasury.pendingShuraReviewCount + treasury.pendingQardHasansReviewCount}
              </span>
              <ChevronRight className="w-4 h-4 text-slate-400" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveSheet(null);
              onNavigate('voting');
            }}
            className="w-full min-h-[64px] py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/35 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl border border-amber-700/20 dark:border-[#5C4408] bg-gradient-to-br from-amber-50 via-amber-50/90 to-amber-100/90 dark:bg-none dark:bg-[#291F05] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-none flex items-center justify-center shrink-0">
                <VotingIcon className="w-[19px] h-[19px] text-amber-700 mdb-icon-gold" strokeWidth={1.7} />
              </span>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
                  {tDash('sheets.openTwoThirdsBallots')}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                  {tDash('sheets.castSecretVote')}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {treasury.pendingVotesCount}
              </span>
              <ChevronRight className="w-4 h-4 text-slate-400" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveSheet(null);
              if (canDeskSavings && onOpenManagerDeskTab) onOpenManagerDeskTab('savings');
              else
                onNavigate(
                  canDeskSavings
                    ? 'committee-desk'
                    : isAdmin || isGovernanceCommittee
                      ? 'transaction-history'
                      : 'monthly-savings'
                );
            }}
            className="w-full min-h-[64px] py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/35 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl border border-emerald-700/20 dark:border-[#0B5340] bg-gradient-to-br from-emerald-50 via-emerald-50/90 to-emerald-100/95 dark:bg-none dark:bg-[#023430] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-none flex items-center justify-center shrink-0">
                <SavingIcon className="w-[19px] h-[19px] text-emerald-700 mdb-icon-emerald" strokeWidth={1.7} />
              </span>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
                  {tDash('sheets.pendingDeposits')}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                  {canDeskSavings
                    ? tDash('sheets.reviewInDesk', {
                        desk: activeDeskLabel,
                      })
                    : tDash('sheets.viewSavingStatus')}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {treasury.pendingSavingsCount}
              </span>
              <ChevronRight className="w-4 h-4 text-slate-400" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveSheet(null);
              if (canDeskQard && onOpenManagerDeskTab) onOpenManagerDeskTab('qard-hasan');
              else onNavigate(canDeskQard ? 'committee-desk' : 'qard-hasan');
            }}
            className="w-full min-h-[64px] py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/35 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl border border-teal-700/20 dark:border-[#114B59] bg-gradient-to-br from-teal-50 via-teal-50/85 to-teal-100/95 dark:bg-none dark:bg-[#042E38] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-none flex items-center justify-center shrink-0">
                <AboutSecurityIcon className="w-[19px] h-[19px] text-teal-700 mdb-icon-teal" strokeWidth={1.7} />
              </span>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
                  {tDash('sheets.awaitingDisbursement')}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                  {canDeskQard
                    ? tDash('sheets.confirmPayoutInDesk', {
                        desk: activeDeskLabel,
                      })
                    : tDash('sheets.multiSigRelease')}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {treasury.pendingDisbursementsCount}
              </span>
              <ChevronRight className="w-4 h-4 text-slate-400" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveSheet(null);
              if (canDeskInstallments && onOpenManagerDeskTab) onOpenManagerDeskTab('installments');
              else
                onNavigate(
                  canDeskInstallments
                    ? 'committee-desk'
                    : isAdmin || isGovernanceCommittee
                      ? 'transaction-history'
                      : 'qard-hasan'
                );
            }}
            className="w-full min-h-[64px] py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/35 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl border border-emerald-700/20 dark:border-[#0B5340] bg-gradient-to-br from-emerald-50 via-emerald-50/90 to-emerald-100/95 dark:bg-none dark:bg-[#023430] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-none flex items-center justify-center shrink-0">
                <VerifiedCheckIcon className="w-[19px] h-[19px] text-emerald-700 mdb-icon-emerald" strokeWidth={1.7} />
              </span>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
                  {tDash('sheets.pendingRepayments')}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                  {canDeskInstallments
                    ? tDash('sheets.verifyInstallmentsInDesk', {
                        desk: activeDeskLabel,
                      })
                    : tDash('sheets.inspectInstallmentReceipts')}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {treasury.pendingRepaymentsCount}
              </span>
              <ChevronRight className="w-4 h-4 text-slate-400" />
            </div>
          </button>
        </div>
      </MobileBottomSheet>

      {/* Sheet 3: Active Qard Hasan Borrowers */}
      <MobileBottomSheet
        open={activeSheet === 'borrowers'}
        onClose={() => setActiveSheet(null)}
        title={tDash('sheets.activeBorrowersTitle')}
        subtitle={tDash('sheets.activeBorrowersSubtitle', {
          count: treasury.activeBorrowers.length,
          amount: formatMoney(treasury.totalQardHasansDisbursed, ccy),
        })}
      >
        {treasury.activeBorrowers.length === 0 ? (
          <div className="py-10 text-center text-[13px] text-slate-500 dark:text-slate-400">
            {tDash('sheets.noActiveBorrowers')}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
            {treasury.activeBorrowers.map((b) => (
              <button
                key={b.qardHasanId}
                type="button"
                onClick={() => {
                  if (onViewMemberProfile) {
                    setActiveSheet(null);
                    onViewMemberProfile(b.borrowerId);
                  }
                }}
                className="w-full min-h-[64px] px-3.5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                    {b.borrowerName}{' '}
                    <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                      ({b.borrowerCode})
                    </span>
                  </div>
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {b.qardHasanId}
                    {b.nextDueDate ? ` · ${tDash('sheets.duePrefix', { date: formatShortDate(b.nextDueDate) })}` : ''}
                    {b.missedInstallmentsCount > 0 && (
                      <span className="text-red-600 dark:text-red-400 ml-1">
                        · {tDash('sheets.overdueCount', { count: b.missedInstallmentsCount })}
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums shrink-0 text-[13px]">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {formatMoney(b.dueAmount, ccy)}{' '}
                    <span className="text-xs font-normal text-amber-700 dark:text-amber-400">
                      {tDash('sheets.dueLower')}
                    </span>
                  </div>
                  <div className="text-xs text-emerald-700 dark:text-emerald-400">
                    {tDash('sheets.repaidAmount', { amount: formatMoney(b.totalRepaid, ccy) })}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            setActiveSheet(null);
            onNavigate(isAdmin ? 'voting' : 'qard-hasan');
          }}
          className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <span>{isAdmin ? tDash('alerts.openVoting') : tDash('alerts.openQardHasan')}</span>
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </MobileBottomSheet>
    </div>
  );
}
