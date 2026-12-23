'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import Skeleton from 'react-loading-skeleton';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Building2,
  CheckCircle2,
  ChevronDown,
  HandCoins,
  Search,
  UserPlus,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  CentralAccountConfig,
  FundConfig,
  QardHasanRequest,
  P2pMemberDuesSummary,
  P2pPaymentAssignment,
  P2pTargetQardHasanOption,
} from '../../types/cooperative.ts';
import {
  formatCentralAccountSummary,
  isCentralAccountConfigured,
} from '../../utils/centralAccount.ts';
import { formatMoney, round2 } from '../../utils/format.ts';
import { StatusText } from '../layout/StatusText.tsx';
import { MemberOutstandingSheet } from '../ledger/MemberOutstandingSheet.tsx';

export type HisabSubTab =
  | 'applications'
  | 'outstanding-sheet'
  | 'payment-order'
  | 'dues'
  | 'ledger';
type DuesFilter = 'all' | 'has_due' | 'assigned' | 'central' | 'cleared';

interface HisabDeskDuesPanelProps {
  ccy: FundConfig['currency'];
  centralAccount?: CentralAccountConfig | null;
  currentMonthKey: string;
  relevantMonth: string;
  onRelevantMonthChange: (month: string) => void;
  subTab: HisabSubTab;
  onSubTabChange: (tab: HisabSubTab) => void;
  payerDuesList: P2pMemberDuesSummary[];
  loadingDues: boolean;
  duesError?: boolean;
  onRetryDues?: () => void;
  eligibleTargets: P2pTargetQardHasanOption[];
  otherQardHasanApplications: QardHasanRequest[];
  assignments: P2pPaymentAssignment[];
  canActAsAccountsCommittee: boolean;
  modalBusy: boolean;
  onViewMemberProfile?: (memberId: string) => void;
  onAssignForMember: (memberId: string) => void;
  onAssignForQardHasan: (qardHasanId: string) => void;
  onCancelAssignment: (item: P2pPaymentAssignment) => void;
  onReassignAssignment?: (item: P2pPaymentAssignment) => void;
  paymentOrderContent?: ReactNode;
  ledgerContent: ReactNode;
}

export function HisabDeskDuesPanel({
  ccy,
  centralAccount,
  currentMonthKey,
  relevantMonth,
  onRelevantMonthChange,
  subTab,
  onSubTabChange,
  payerDuesList,
  loadingDues,
  duesError = false,
  onRetryDues,
  eligibleTargets,
  otherQardHasanApplications,
  assignments,
  canActAsAccountsCommittee,
  modalBusy,
  onViewMemberProfile,
  onAssignForMember,
  onAssignForQardHasan,
  onCancelAssignment,
  onReassignAssignment,
  paymentOrderContent,
  ledgerContent,
}: HisabDeskDuesPanelProps) {
  const t = useTranslations('ManagerDesk');
  const th = useTranslations('ManagerDesk.hisabDesk');
  const tP2pResp = useTranslations('Notifications.p2pResponse');
  const [search, setSearch] = useState('');
  const [duesFilter, setDuesFilter] = useState<DuesFilter>('all');

  const isCentralSet = isCentralAccountConfigured(centralAccount);
  const centralSummary = formatCentralAccountSummary(centralAccount);

  const reassignmentNeededAssignments = useMemo(
    () =>
      assignments.filter(
        (a) => a.status === 'assigned' && Boolean(a.assigneeNeedsReassignment)
      ),
    [assignments]
  );

  const hasOpenTargetQardHasan = useMemo(
    () =>
      eligibleTargets.some(
        (target) => (target.remainingAssignableAmount ?? target.remainingToFund) > 0
      ),
    [eligibleTargets]
  );

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payerDuesList.filter((m) => {
      if (q) {
        const hit =
          m.memberName.toLowerCase().includes(q) ||
          m.memberCode.toLowerCase().includes(q) ||
          (m.openCommitments || []).some(
            (c) =>
              c.recipientName.toLowerCase().includes(q) ||
              (c.targetApplicationId || '').toLowerCase().includes(q)
          );
        if (!hit) return false;
      }
      const hasCommitments = (m.openCommitments || []).length > 0;
      const hasDue = m.totalDueBeforeP2p > 0 || m.relevantMonthTotalDueBeforeP2p > 0;
      const hasCentralRemainder = m.remainingAssignableTotalDue > 0;
      switch (duesFilter) {
        case 'has_due':
          return hasDue;
        case 'assigned':
          return hasCommitments;
        case 'central':
          return hasCentralRemainder;
        case 'cleared':
          return !hasDue && !hasCommitments;
        default:
          return true;
      }
    });
  }, [payerDuesList, search, duesFilter]);

  const assignmentsByQardHasan = useMemo(() => {
    const map = new Map<string, P2pPaymentAssignment[]>();
    for (const a of assignments) {
      if (a.status === 'cancelled') continue;
      const existing = map.get(a.targetQardHasanId);
      if (existing) existing.push(a);
      else map.set(a.targetQardHasanId, [a]);
    }
    return map;
  }, [assignments]);

  const completedQardHasansCount = useMemo(
    () =>
      eligibleTargets.filter(
        (target) =>
          round2(
            Math.max(0, target.remainingAssignableAmount ?? target.remainingToFund ?? 0)
          ) <= 0
      ).length,
    [eligibleTargets]
  );

  const subTabs: Array<{
    id: HisabSubTab;
    label: string;
    count?: number;
  }> = [
    {
      id: 'applications',
      label: th('subTabApplications'),
      count: eligibleTargets.length,
    },
    {
      id: 'outstanding-sheet',
      label: th('subTabOutstandingSheet'),
      count: payerDuesList.length,
    },
    ...(paymentOrderContent
      ? [
          {
            id: 'payment-order' as const,
            label: th('subTabPaymentOrder'),
          },
        ]
      : []),
    {
      id: 'dues',
      label: th('subTabDues'),
      count: payerDuesList.length,
    },
    {
      id: 'ledger',
      label: th('subTabLedger'),
      count: assignments.length,
    },
  ];

  const filterOptions: Array<{ id: DuesFilter; label: string }> = [
    { id: 'all', label: th('filterAll') },
    { id: 'has_due', label: th('filterDue') },
    { id: 'assigned', label: th('filterAssigned') },
    { id: 'central', label: th('filterCentral') },
    { id: 'cleared', label: th('filterCleared') },
  ];

  function renderMemberInstructions(member: P2pMemberDuesSummary) {
    const commitments = member.openCommitments || [];
    const centralRemainder = round2(Math.max(0, member.remainingAssignableTotalDue || 0));
    const isCleared = member.totalDueBeforeP2p <= 0 && commitments.length === 0;

    if (isCleared) {
      return (
        <div className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium text-xs">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{th('clearedLabel')}</span>
        </div>
      );
    }

    return (
      <div className="space-y-1.5">
        {commitments.map((c) => (
          <div
            key={c.assignmentId}
            className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-relaxed"
          >
            <ArrowRight
              className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0"
              aria-hidden="true"
            />
            <span className="font-semibold text-sky-800 dark:text-sky-300">
              {th('assignedToLabel', {
                name: c.recipientName,
                code: c.recipientCode,
              })}
            </span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
              {formatMoney(c.assignedAmount, ccy)}
            </span>
            <span className="text-slate-400 dark:text-slate-500" aria-hidden="true">
              ·
            </span>
            <span className="text-slate-600 dark:text-slate-400">
              {c.paymentType === 'saving' ? th('savingsLabel') : th('kistiLabel')}
            </span>
            {c.isPartial && (
              <>
                <span className="text-slate-400 dark:text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span className="text-amber-700 dark:text-amber-300 font-medium">
                  {th('partialTag')}
                </span>
              </>
            )}
            <span className="text-slate-400 dark:text-slate-500" aria-hidden="true">
              ·
            </span>
            <span
              className={
                c.status === 'submitted'
                  ? 'text-sky-700 dark:text-sky-400 font-medium'
                  : 'text-amber-700 dark:text-amber-300 font-medium'
              }
            >
              {c.status === 'submitted' ? th('submittedTag') : th('openTag')}
            </span>
            {c.assigneeNeedsReassignment && (
              <>
                <span className="text-slate-400 dark:text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 font-semibold">
                  <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>{tP2pResp('deskTagReassign')}</span>
                </span>
              </>
            )}
            {!c.assigneeNeedsReassignment && c.assigneeResponseStatus === 'will_pay' && (
              <>
                <span className="text-slate-400 dark:text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                  {tP2pResp('deskTagWillPay')}
                </span>
              </>
            )}
            {!c.assigneeNeedsReassignment && c.assigneeResponseStatus === 'custom' && (
              <>
                <span className="text-slate-400 dark:text-slate-500" aria-hidden="true">
                  ·
                </span>
                <span className="text-sky-700 dark:text-sky-400 font-medium">
                  {tP2pResp('deskTagCustom')}
                </span>
              </>
            )}
            {c.note && (
              <div className="w-full pl-5 text-[11px] text-slate-600 dark:text-slate-400 whitespace-pre-line break-words">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  {t('p2pNoteDisplayLabel')}:
                </span>{' '}
                {c.note}
              </div>
            )}
          </div>
        ))}

        {centralRemainder > 0 && (
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-relaxed">
            <Building2
              className={`w-3.5 h-3.5 shrink-0 ${
                isCentralSet
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
              aria-hidden="true"
            />
            <span className="font-medium text-emerald-800 dark:text-emerald-300">
              {th('defaultCentralLabel')}
            </span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
              {formatMoney(centralRemainder, ccy)}
            </span>
            <span className="text-slate-400 dark:text-slate-500" aria-hidden="true">
              ·
            </span>
            <span
              className={
                isCentralSet
                  ? 'font-mono text-slate-600 dark:text-slate-400'
                  : 'font-medium text-amber-700 dark:text-amber-300'
              }
            >
              {isCentralSet ? centralSummary : th('centralNotSet')}
            </span>
          </div>
        )}
      </div>
    );
  }

  return (
    <section className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      {/* Unified Header Row */}
      <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h3 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate min-w-0">
          {th('heading')}
        </h3>

        <label className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400 shrink-0 self-start sm:self-center">
          <span className="whitespace-nowrap">{th('monthLabel')}</span>
          <input
            type="month"
            max={currentMonthKey}
            value={relevantMonth}
            onChange={(e) => {
              const val = e.target.value;
              if (!val || val <= currentMonthKey) {
                onRelevantMonthChange(val || currentMonthKey);
              } else {
                onRelevantMonthChange(currentMonthKey);
              }
            }}
            className="min-h-[40px] sm:min-h-[34px] px-2.5 py-1 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors"
          />
        </label>
      </div>

      {/* Reassignment Alert Strip when an assigned payer marks unable to pay */}
      {reassignmentNeededAssignments.length > 0 && (
        <div className="px-4 py-3 sm:px-6 border-b border-rose-200 dark:border-rose-900/70 bg-rose-50/85 dark:bg-rose-950/35 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start gap-2.5 text-xs text-rose-800 dark:text-rose-200 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold">
                {reassignmentNeededAssignments.length === 1
                  ? tP2pResp('deskBannerSingular')
                  : tP2pResp('deskBannerPlural', { count: reassignmentNeededAssignments.length })}
              </div>
              <div className="text-rose-700/90 dark:text-rose-300/90 truncate">
                {reassignmentNeededAssignments
                  .map(
                    (a) =>
                      `${a.payerName} (${formatMoney(a.assignedAmount, ccy)} → ${a.recipientName})`
                  )
                  .join(' · ')}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canActAsAccountsCommittee && onReassignAssignment && (
              <button
                type="button"
                disabled={modalBusy}
                onClick={() => onReassignAssignment(reassignmentNeededAssignments[0])}
                className="min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{tP2pResp('deskReassignNow')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onSubTabChange('ledger')}
              className="min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-rose-800 dark:text-rose-200 hover:bg-rose-100/70 dark:hover:bg-rose-950/60 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap"
            >
              {tP2pResp('deskViewLedger')}
            </button>
          </div>
        </div>
      )}

      {/* Sub-Tab Underline Bar */}
      <div
        role="tablist"
        aria-label={th('heading')}
        className="px-4 sm:px-6 border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-5 sm:gap-6 overflow-x-auto no-scrollbar bg-slate-50/50 dark:bg-slate-950/35"
      >
        {subTabs.map((item) => {
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSubTabChange(item.id)}
              className={`relative min-h-[44px] py-3 text-xs sm:text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 rounded-t ${
                active
                  ? 'text-slate-900 dark:text-white font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <span>{item.label}</span>
              {typeof item.count === 'number' && (
                <span
                  className={`font-mono text-xs tabular-nums ${
                    active
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {item.count}
                </span>
              )}
              {active && (
                <motion.span
                  layoutId="hisab-desk-subtab-line"
                  transition={{ type: 'spring', bounce: 0.15, duration: 0.28 }}
                  className="absolute inset-x-0 bottom-0 h-0.5 bg-emerald-600 dark:bg-emerald-400"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Sub-Tab Bodies */}
      <AnimatePresence mode="wait" initial={false}>
        {/* SUB-TAB 1: ALL MEMBERS & DUES */}
        {subTab === 'dues' && (
          <motion.div
            key="hisab-subtab-dues"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -2 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
          >
            {/* Search & Segmented Filter Toolbar */}
            <div className="px-4 py-3 sm:px-6 border-b border-slate-200/70 dark:border-slate-800/80 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative w-full md:w-72">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={th('searchPlaceholder')}
                  className="w-full min-h-[40px] sm:min-h-[36px] pl-8 pr-3 py-1.5 text-xs sm:text-[13px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors"
                />
              </div>

              <div className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 overflow-x-auto no-scrollbar max-w-full">
                {filterOptions.map((opt) => {
                  const active = duesFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDuesFilter(opt.id)}
                      className={`min-h-[32px] sm:min-h-[28px] px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {loadingDues ? (
              <div className="p-4 sm:p-6 space-y-3">
                {[1, 2, 3, 4].map((row) => (
                  <Skeleton key={row} height={48} borderRadius={8} />
                ))}
              </div>
            ) : filteredMembers.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  {th('noMembersMatch')}
                </p>
                {duesFilter !== 'all' || search.trim() ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDuesFilter('all');
                      setSearch('');
                    }}
                    className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    {th('filterAll')}
                  </button>
                ) : null}
              </div>
            ) : (
              <>
                {/* Mobile Stacked Ledger Rows (< md) */}
                <div className="md:hidden divide-y divide-slate-200/75 dark:divide-slate-800/80">
                  {filteredMembers.map((member) => {
                    const monthDue = round2(member.relevantMonthTotalDueBeforeP2p || 0);
                    const arrears = round2(Math.max(0, member.totalDueBeforeP2p - monthDue));
                    const centralRemainder = round2(
                      Math.max(0, member.remainingAssignableTotalDue || 0)
                    );
                    return (
                      <div key={`m-${member.memberId}`} className="p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 dark:text-white flex flex-wrap items-baseline gap-x-1.5">
                              {onViewMemberProfile ? (
                                <button
                                  type="button"
                                  onClick={() => onViewMemberProfile(member.memberId)}
                                  className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer text-left"
                                >
                                  {member.memberName}
                                </button>
                              ) : (
                                <span>{member.memberName}</span>
                              )}
                              <span className="font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                                {member.memberCode}
                              </span>
                            </div>
                            {member.hasActiveQardHasan && (
                              <div className="mt-0.5 text-xs text-teal-700 dark:text-teal-400">
                                {th('activeQardHasanTag')}
                                {member.activeQardHasanApplicationId
                                  ? ` · ${member.activeQardHasanApplicationId}`
                                  : ''}
                              </div>
                            )}
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono tabular-nums font-bold text-sm text-slate-900 dark:text-white">
                              {formatMoney(monthDue, ccy)}
                            </div>
                            <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {th('savingsLabel')}:{' '}
                              {formatMoney(member.currentMonthSavingRemainingDue, ccy)}
                            </div>
                          </div>
                        </div>

                        {(member.currentRelevantKistiDueBeforeP2p > 0 || arrears > 0) && (
                          <div className="text-xs font-mono tabular-nums flex flex-wrap gap-x-3 gap-y-0.5 text-slate-500 dark:text-slate-400">
                            {member.currentRelevantKistiDueBeforeP2p > 0 && (
                              <span>
                                {th('kistiLabel')}:{' '}
                                {formatMoney(member.currentRelevantKistiDueBeforeP2p, ccy)}
                              </span>
                            )}
                            {arrears > 0 && (
                              <span className="text-amber-700 dark:text-amber-300">
                                {th('arrearsInline', {
                                  amount: formatMoney(arrears, ccy),
                                  total: formatMoney(member.totalDueBeforeP2p, ccy),
                                })}
                              </span>
                            )}
                          </div>
                        )}

                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800/70">
                          {renderMemberInstructions(member)}
                        </div>

                        {canActAsAccountsCommittee && centralRemainder > 0 && hasOpenTargetQardHasan && (
                          <button
                            type="button"
                            onClick={() => onAssignForMember(member.memberId)}
                            className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                          >
                            <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{th('assignBtn')}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Desktop High-Density Ledger Table (md+) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 pl-6 pr-3 whitespace-nowrap">{th('colMember')}</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">
                          {th('colDue')}
                        </th>
                        <th className="py-2.5 px-4 whitespace-nowrap">{th('colInstruction')}</th>
                        {canActAsAccountsCommittee && (
                          <th className="py-2.5 pl-3 pr-6 text-right whitespace-nowrap">
                            {th('colAction')}
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {filteredMembers.map((member) => {
                        const monthDue = round2(member.relevantMonthTotalDueBeforeP2p || 0);
                        const arrears = round2(Math.max(0, member.totalDueBeforeP2p - monthDue));
                        const centralRemainder = round2(
                          Math.max(0, member.remainingAssignableTotalDue || 0)
                        );

                        return (
                          <tr
                            key={member.memberId}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/35 transition-colors align-top"
                          >
                            <td className="py-3.5 pl-6 pr-3 min-w-[200px]">
                              <div className="text-[13px] font-semibold text-slate-900 dark:text-white flex flex-wrap items-baseline gap-x-1.5">
                                {onViewMemberProfile ? (
                                  <button
                                    type="button"
                                    onClick={() => onViewMemberProfile(member.memberId)}
                                    className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer text-left"
                                  >
                                    {member.memberName}
                                  </button>
                                ) : (
                                  <span>{member.memberName}</span>
                                )}
                                <span className="font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                                  {member.memberCode}
                                </span>
                              </div>
                              {member.hasActiveQardHasan && (
                                <div className="mt-0.5 text-xs text-teal-700 dark:text-teal-400">
                                  {th('activeQardHasanTag')}
                                  {member.activeQardHasanApplicationId
                                    ? ` · ${member.activeQardHasanApplicationId}`
                                    : ''}
                                </div>
                              )}
                            </td>

                            <td className="py-3.5 px-3 text-right min-w-[180px]">
                              <div className="font-mono tabular-nums font-bold text-sm text-slate-900 dark:text-white">
                                {formatMoney(monthDue, ccy)}
                              </div>
                              <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 flex flex-wrap justify-end gap-x-1.5">
                                <span>
                                  {th('savingsLabel')}{' '}
                                  {formatMoney(member.currentMonthSavingRemainingDue, ccy)}
                                </span>
                                {member.currentRelevantKistiDueBeforeP2p > 0 && (
                                  <span>
                                    · {th('kistiLabel')}{' '}
                                    {formatMoney(member.currentRelevantKistiDueBeforeP2p, ccy)}
                                  </span>
                                )}
                              </div>
                              {arrears > 0 && (
                                <div className="mt-0.5 text-xs font-mono tabular-nums text-amber-700 dark:text-amber-300">
                                  {th('arrearsInline', {
                                    amount: formatMoney(arrears, ccy),
                                    total: formatMoney(member.totalDueBeforeP2p, ccy),
                                  })}
                                </div>
                              )}
                            </td>

                            <td className="py-3.5 px-4 min-w-[280px]">
                              {renderMemberInstructions(member)}
                            </td>

                            {canActAsAccountsCommittee && (
                              <td className="py-3.5 pl-3 pr-6 text-right whitespace-nowrap">
                                {centralRemainder > 0 && hasOpenTargetQardHasan ? (
                                  <button
                                    type="button"
                                    onClick={() => onAssignForMember(member.memberId)}
                                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                                  >
                                    <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>{th('assignBtn')}</span>
                                  </button>
                                ) : (
                                  <span className="text-xs text-slate-300 dark:text-slate-600">
                                    —
                                  </span>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </motion.div>
        )}

        {/* SUB-TAB 2: QARD HASAN P2P CARDS */}
        {subTab === 'applications' && (
          <motion.div
            key="hisab-subtab-applications"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -2 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
            className="p-4 sm:p-6 space-y-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h4 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                  {th('appsHeading', { count: eligibleTargets.length })}
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-2xl">
                  {th('appsDesc')}
                </p>
              </div>
              {eligibleTargets.length > 0 && (
                <div className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                  {th('cardsProgressInline', {
                    done: completedQardHasansCount,
                    total: eligibleTargets.length,
                  })}
                </div>
              )}
            </div>

            {eligibleTargets.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 px-6 py-12 text-center space-y-2">
                <HandCoins
                  className="w-6 h-6 text-slate-300 dark:text-slate-600 mx-auto"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  {th('appsEmpty')}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {eligibleTargets.map((target) => {
                  const settled = round2(Math.max(0, target.p2pFundedAmount || 0));
                  const submitted = round2(Math.max(0, target.p2pInFlightSubmittedAmount || 0));
                  const openAssigned = round2(Math.max(0, target.p2pOpenAssignedAmount || 0));
                  const remaining = round2(
                    Math.max(0, target.remainingAssignableAmount ?? target.remainingToFund ?? 0)
                  );
                  const isComplete = remaining <= 0;
                  const total = Math.max(1, target.amount);
                  const settledPct = Math.min(100, (settled / total) * 100);
                  const submittedPct = Math.min(100 - settledPct, (submitted / total) * 100);
                  const openPct = Math.min(
                    100 - settledPct - submittedPct,
                    (openAssigned / total) * 100
                  );
                  const qardHasanAssignments = assignmentsByQardHasan.get(target.qardHasanId) || [];

                  return (
                    <article
                      key={target.qardHasanId}
                      className={`rounded-xl border flex flex-col overflow-hidden transition-colors ${
                        isComplete
                          ? 'border-emerald-200 dark:border-emerald-800/70 bg-white dark:bg-slate-900'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                      }`}
                    >
                      <div className="p-4 sm:p-5 space-y-4 flex-1">
                        {/* Card Top Row */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                              <span className="font-mono font-semibold text-sky-700 dark:text-sky-400">
                                {target.applicationId || target.qardHasanId}
                              </span>
                              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                                ·
                              </span>
                              <span
                                className={`font-medium ${
                                  target.urgencyLevel === 'emergency'
                                    ? 'text-rose-700 dark:text-rose-400'
                                    : target.urgencyLevel === 'high'
                                      ? 'text-amber-700 dark:text-amber-300'
                                      : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {t(`urgencyLabel_${target.urgencyLevel}`)}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                              {onViewMemberProfile ? (
                                <button
                                  type="button"
                                  onClick={() => onViewMemberProfile(target.borrowerId)}
                                  className="text-base font-bold text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer text-left"
                                >
                                  {target.borrowerName}
                                </button>
                              ) : (
                                <span className="text-base font-bold text-slate-900 dark:text-white">
                                  {target.borrowerName}
                                </span>
                              )}
                              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                                {target.borrowerCode}
                              </span>
                            </div>

                            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                              {target.payoutChannel.toUpperCase()} · {target.provider} ·{' '}
                              {target.disbursementAccount || target.accountMasked}
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="font-mono tabular-nums text-lg font-bold text-slate-900 dark:text-white">
                              {formatMoney(target.amount, ccy)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {th('qardHasanAmountShort')}
                            </div>
                          </div>
                        </div>

                        {/* Proportional Allocation Bar */}
                        <div className="space-y-2">
                          <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                            {settledPct > 0 && (
                              <div
                                className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
                                style={{ width: `${settledPct}%` }}
                              />
                            )}
                            {submittedPct > 0 && (
                              <div
                                className="h-full bg-sky-500 transition-all duration-300"
                                style={{ width: `${submittedPct}%` }}
                              />
                            )}
                            {openPct > 0 && (
                              <div
                                className="h-full bg-amber-500 transition-all duration-300"
                                style={{ width: `${openPct}%` }}
                              />
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                              <span className="text-emerald-700 dark:text-emerald-400">
                                {th('settledLabel')}: {formatMoney(settled, ccy)}
                              </span>
                              {submitted > 0 && (
                                <span className="text-sky-700 dark:text-sky-400">
                                  {th('submittedShort')}: {formatMoney(submitted, ccy)}
                                </span>
                              )}
                              {openAssigned > 0 && (
                                <span className="text-amber-700 dark:text-amber-300">
                                  {th('assignedShort')}: {formatMoney(openAssigned, ccy)}
                                </span>
                              )}
                            </div>
                            <span
                              className={
                                remaining > 0
                                  ? 'font-bold text-slate-900 dark:text-white'
                                  : 'font-semibold text-emerald-700 dark:text-emerald-400'
                              }
                            >
                              {th('remainingToAssign')}: {formatMoney(remaining, ccy)}
                            </span>
                          </div>
                        </div>

                        {/* Assigned Members Compact Rows */}
                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-1.5">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {th('assignedMembersTitle', { count: qardHasanAssignments.length })}
                          </div>
                          {qardHasanAssignments.length === 0 ? (
                            <p className="text-xs text-slate-400 dark:text-slate-500">
                              {th('noMembersAssignedYetCard')}
                            </p>
                          ) : (
                            <div className="divide-y divide-slate-100 dark:divide-slate-800/60 max-h-40 overflow-y-auto pr-0.5">
                              {qardHasanAssignments.map((item) => (
                                <div
                                  key={item.id}
                                  className="py-1.5 flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                    <span className="font-medium text-slate-900 dark:text-white truncate">
                                      {item.payerName}
                                    </span>
                                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                      {item.payerCode}
                                    </span>
                                    <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                                      ·
                                    </span>
                                    <span className="text-slate-500 dark:text-slate-400">
                                      {item.paymentType === 'saving'
                                        ? th('savingsLabel')
                                        : th('kistiLabel')}
                                    </span>
                                    <span
                                      className={`text-[11px] font-medium ${
                                        item.status === 'completed'
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : item.status === 'submitted'
                                            ? 'text-sky-700 dark:text-sky-400'
                                            : 'text-amber-700 dark:text-amber-300'
                                      }`}
                                    >
                                      ·{' '}
                                      {item.status === 'completed'
                                        ? t('p2pStatusCompleted')
                                        : item.status === 'submitted'
                                          ? t('p2pStatusSubmitted')
                                          : t('p2pStatusAssigned')}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                                      {formatMoney(item.assignedAmount, ccy)}
                                    </span>
                                    {canActAsAccountsCommittee && item.status === 'assigned' && (
                                      <div className="flex items-center gap-1">
                                        {item.assigneeNeedsReassignment && onReassignAssignment && (
                                          <button
                                            type="button"
                                            disabled={modalBusy}
                                            onClick={() => onReassignAssignment(item)}
                                            className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                          >
                                            {tP2pResp('deskReassignBtn')}
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          disabled={modalBusy}
                                          onClick={() => onCancelAssignment(item)}
                                          aria-label={th('cancelAssignment')}
                                          title={th('cancelAssignment')}
                                          className="p-1 rounded text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer disabled:opacity-50"
                                        >
                                          <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Card Footer: Assign P2P Payment OR P2P Assign Complete */}
                      {isComplete ? (
                        <div className="px-4 py-3 sm:px-5 border-t border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/75 dark:bg-emerald-950/30 flex items-center justify-between gap-3">
                          <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{th('p2pAssignCompleteLabel')}</span>
                          </div>
                          <span className="font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-400">
                            {formatMoney(target.amount, ccy)}
                          </span>
                        </div>
                      ) : (
                        <div className="px-4 py-3 sm:px-5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/45 flex items-center justify-between gap-3">
                          <div className="text-xs text-slate-600 dark:text-slate-400">
                            <span>{th('remainingToAssign')}: </span>
                            <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                              {formatMoney(remaining, ccy)}
                            </span>
                          </div>
                          {canActAsAccountsCommittee && (
                            <button
                              type="button"
                              onClick={() => onAssignForQardHasan(target.qardHasanId)}
                              className="min-h-[40px] sm:min-h-[36px] px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors whitespace-nowrap"
                            >
                              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{th('assignP2pPaymentBtn')}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}

            {/* Next Step Strip → Monthly Payment Order Tab */}
            {paymentOrderContent && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/45 px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5 text-xs">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {th('nextStepOrderTitle')}
                  </div>
                  <p className="text-slate-500 dark:text-slate-400">
                    {th('nextStepOrderDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSubTabChange('payment-order')}
                  className="min-h-[40px] sm:min-h-[36px] px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors whitespace-nowrap"
                >
                  <span>{th('goToPaymentOrderBtn')}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Secondary Qard Hasan Applications (collapsed to reduce clutter) */}
            {otherQardHasanApplications.length > 0 && (
              <details className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 overflow-hidden group">
                <summary className="px-4 py-3 sm:px-5 flex items-center justify-between gap-2 cursor-pointer select-none text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/40">
                  <span>{th('otherAppsHeading', { count: otherQardHasanApplications.length })}</span>
                  <ChevronDown
                    className="w-4 h-4 text-slate-400 transition-transform group-open:rotate-180 shrink-0"
                    aria-hidden="true"
                  />
                </summary>
                <div className="divide-y divide-slate-200/60 dark:divide-slate-800/60 border-t border-slate-200/70 dark:border-slate-800/70">
                  {otherQardHasanApplications.map((qardHasan) => (
                    <div
                      key={qardHasan.id}
                      className="px-4 py-3 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                          {qardHasan.applicationId || qardHasan.id}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-medium text-slate-900 dark:text-white">
                          {qardHasan.borrowerName}
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          {qardHasan.borrowerCode}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {formatMoney(qardHasan.amount, ccy)}
                        </span>
                      </div>
                      <StatusText status={qardHasan.status} />
                    </div>
                  ))}
                </div>
              </details>
            )}
          </motion.div>
        )}

        {/* SUB-TAB: OVERALL MEMBER OUTSTANDING SHEET */}
        {subTab === 'outstanding-sheet' && (
          <motion.div
            key="hisab-subtab-outstanding-sheet"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -2 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
          >
            <MemberOutstandingSheet
              ccy={ccy}
              relevantMonth={relevantMonth}
              payerDuesList={payerDuesList}
              loading={loadingDues}
              error={duesError}
              onRetry={onRetryDues}
              canActAsAccountsCommittee={canActAsAccountsCommittee}
              hasOpenTargetQardHasan={hasOpenTargetQardHasan}
              onViewMemberProfile={onViewMemberProfile}
              onAssignForMember={onAssignForMember}
            />
          </motion.div>
        )}

        {/* SUB-TAB: MONTHLY PAYMENT ORDER (with bottom Issue Monthly Payment Order button) */}
        {subTab === 'payment-order' && paymentOrderContent && (
          <motion.div
            key="hisab-subtab-payment-order"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -2 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
          >
            {paymentOrderContent}
          </motion.div>
        )}

        {/* SUB-TAB: FULL ASSIGNMENT LEDGER */}
        {subTab === 'ledger' && (
          <motion.div
            key="hisab-subtab-ledger"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -2 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
          >
            {ledgerContent}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
