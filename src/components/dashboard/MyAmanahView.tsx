'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  HandCoins,
  Lock,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import Skeleton from 'react-loading-skeleton';
import { queryKeys } from '../../lib/queryKeys.ts';
import type {
  Saving,
  DashboardOverview,
  QardHasanRequest,
  P2pPaymentAssignment,
  PublicUser,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { resolveMonthlySavingTarget } from '../../utils/contributionSchedule.ts';
import { formatBillingMonth, formatDateTime, formatMoney, formatShortDate } from '../../utils/format.ts';
import { SavingsView } from '../contributions/ContributionsView.tsx';
import { QardHasansView } from '../loans/LoansView.tsx';
import { MonthlyPaymentAssignmentPanel } from '../contributions/MonthlyPaymentAssignmentPanel.tsx';
import { StatusText } from '../layout/StatusText.tsx';

export type MyAmanahTab =
  | 'payment-assignment'
  | 'overview'
  | 'savings'
  | 'qard-hasan';

interface MyAmanahViewProps {
  overview: DashboardOverview | null;
  savings: Saving[];
  qardHasans: QardHasanRequest[];
  user: PublicUser;
  loading: boolean;
  savingsLoading?: boolean;
  qardHasansLoading?: boolean;
  initialBillingMonth?: string | null;
  requestedTab?: { tab: MyAmanahTab; key: number } | null;
  onTabChange?: (tab: MyAmanahTab) => void;
  onOpenQardHasanModal?: () => void;
  onResubmitQardHasan?: (qardHasan: QardHasanRequest) => void;
  onViewMemberProfile?: (memberId: string) => void;
  onRefresh: () => Promise<void>;
}

export function MyAmanahView({
  overview,
  savings,
  qardHasans,
  user,
  loading,
  savingsLoading = false,
  qardHasansLoading = false,
  initialBillingMonth = null,
  requestedTab = null,
  onTabChange,
  onOpenQardHasanModal,
  onResubmitQardHasan,
  onViewMemberProfile,
  onRefresh,
}: MyAmanahViewProps) {
  const t = useTranslations('MyAmanah');
  const [activeTab, setActiveTab] = useState<MyAmanahTab>(
    requestedTab?.tab || (initialBillingMonth ? 'savings' : 'payment-assignment')
  );
  const [savingP2pRequest, setSavingP2pRequest] = useState<{
    assignmentId: string;
    key: number;
  } | null>(null);
  const [savingCentralRequest, setSavingCentralRequest] = useState<{
    billingMonth?: string;
    key: number;
  } | null>(null);
  const [qardHasanP2pRequest, setQardHasanP2pRequest] = useState<{
    assignmentId: string;
    key: number;
  } | null>(null);
  const [qardHasanCentralRepayRequest, setQardHasanCentralRepayRequest] = useState<{
    key: number;
  } | null>(null);

  useEffect(() => {
    if (requestedTab?.tab) {
      setActiveTab(requestedTab.tab);
    }
  }, [requestedTab]);

  useEffect(() => {
    if (initialBillingMonth) {
      setActiveTab('savings');
    }
  }, [initialBillingMonth]);

  function handleSelectTab(tab: MyAmanahTab) {
    setActiveTab(tab);
    onTabChange?.(tab);
  }

  function handlePayP2pAssignment(assignment: P2pPaymentAssignment) {
    if (assignment.paymentType === 'installment') {
      setQardHasanP2pRequest({ assignmentId: assignment.id, key: Date.now() });
      handleSelectTab('qard-hasan');
      return;
    }
    setSavingP2pRequest({ assignmentId: assignment.id, key: Date.now() });
    handleSelectTab('savings');
  }

  function handlePayCentralSavings(targetBillingMonth?: string) {
    setSavingCentralRequest({ billingMonth: targetBillingMonth, key: Date.now() });
    handleSelectTab('savings');
  }

  function handlePayCentralInstallment() {
    setQardHasanCentralRepayRequest({ key: Date.now() });
    handleSelectTab('qard-hasan');
  }
  const lockedSessionRole = user.sessionRoleLocked ? user.activeSessionRole : undefined;
  const isAccountsMember = lockedSessionRole
    ? lockedSessionRole === 'accounts_committee'
    : Boolean(overview?.personal.isAccountsMember);
  const isShuraMember = lockedSessionRole
    ? lockedSessionRole === 'shura_member'
    : Boolean(overview?.personal.isShuraMember);
  const isSmsReceiver = lockedSessionRole
    ? lockedSessionRole === 'bank_holder' && Boolean(overview?.personal.isSmsReceiver)
    : Boolean(overview?.personal.isSmsReceiver);

  const savingsCount = useMemo(() => {
    if (!overview) return 0;
    const p2pAckCount = overview.personal.pendingP2pAckCount || 0;
    const isCentralVerifier = overview.personal.hasDesignatedSmsReceiver
      ? isSmsReceiver
      : isAccountsMember;
    if (isCentralVerifier) {
      return (overview.treasury.pendingSavingsCount || 0) + p2pAckCount;
    }
    return (overview.personal.dueSavingMonths || 0) + p2pAckCount;
  }, [overview, isSmsReceiver, isAccountsMember]);

  const qardHasanCount = useMemo(() => {
    if (!overview) return 0;
    return (
      (isShuraMember ? overview.personal.pendingMyShuraSignatureCount || 0 : 0) +
      (isAccountsMember
        ? overview.personal.pendingAccountsDisbursementCount || 0
        : 0) +
      (overview.personal.missedInstallmentsCount || 0)
    );
  }, [overview, isShuraMember, isAccountsMember]);

  const p2pAssignmentsQuery = useQuery({
    queryKey: queryKeys.dashboard.p2pAssignments(),
    queryFn: () => api.getP2pAssignments(),
    enabled: user.role !== 'admin',
  });

  const p2pAssignments = useMemo(
    () => p2pAssignmentsQuery.data?.assignments || [],
    [p2pAssignmentsQuery.data]
  );

  const assignedP2pForMeCount = useMemo(
    () =>
      p2pAssignments.filter(
        (a) => a.payerUserId === user.id && a.status === 'assigned'
      ).length,
    [p2pAssignments, user.id]
  );

  const tabs: Array<{
    id: MyAmanahTab;
    label: string;
    Icon: typeof Wallet;
    count: number;
  }> = [
    {
      id: 'payment-assignment',
      label: t('tabPaymentAssignment'),
      Icon: ArrowRightLeft,
      count: assignedP2pForMeCount,
    },
    { id: 'overview', label: t('tabOverview'), Icon: Wallet, count: 0 },
    { id: 'savings', label: t('tabSavings'), Icon: CreditCard, count: savingsCount },
    { id: 'qard-hasan', label: t('tabQardHasan'), Icon: HandCoins, count: qardHasanCount },
  ];

  const renderOverviewPanel = () => {
    if (loading || !overview) {
      return (
        <div className="space-y-4 sm:space-y-5">
          <div className="amanah-card-emerald border rounded-xl sm:rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-2 flex-1">
              <Skeleton width={240} height={16} />
              <Skeleton width="65%" height={12} />
            </div>
            <div className="flex gap-2.5">
              <Skeleton width={136} height={36} borderRadius={8} />
              <Skeleton width={150} height={36} borderRadius={8} />
            </div>
          </div>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="bg-white/90 dark:bg-[#021923]/90 backdrop-blur-md border border-slate-200/80 dark:border-[#123342]/85 rounded-xl sm:rounded-2xl p-4 sm:p-5 space-y-2"
              >
                <Skeleton width="55%" height={12} />
                <Skeleton width="75%" height={28} />
                <Skeleton width="65%" height={12} />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5">
            <div className="xl:col-span-7">
              <Skeleton height={270} borderRadius={16} />
            </div>
            <div className="xl:col-span-5">
              <Skeleton height={270} borderRadius={16} />
            </div>
          </div>
        </div>
      );
    }

    const ccy = overview.config.currency;
    const { personal } = overview;
    const { eligibility } = personal;

    const isMyQardHasan = (l: QardHasanRequest) =>
      l.borrowerId === user.id || (Boolean(user.memberCode) && l.borrowerCode === user.memberCode);

    const myActiveQardHasan = qardHasans.find((l) => isMyQardHasan(l) && l.status === 'active');
    const myPendingQardHasan = qardHasans.find(
      (l) =>
        isMyQardHasan(l) &&
        [
          'pending_shura_review',
          'shura_declined',
          'pending_accounts_decision',
          'deferred_next_month',
          'pending_manager_review',
          'pending_vote',
          'approved_pending_disbursement',
        ].includes(l.status)
    );

    const isEligible = eligibility.eligible;
    const hasActiveOrPending = !eligibility.noActiveQardHasan;

    return (
      <div className="space-y-4 sm:space-y-5">
        {/* Quick Standing Action Strip */}
        <section className="amanah-card-emerald border ring-1 ring-inset ring-white/80 dark:ring-white/[0.06] rounded-xl sm:rounded-2xl p-4 sm:p-5 transition-all duration-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4">
          <p className="text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
            {t('quickActionsSummary')}
          </p>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full lg:w-auto shrink-0">
            <button
              type="button"
              onClick={() => handleSelectTab('savings')}
              className={`min-h-[44px] sm:min-h-0 px-3 sm:px-4 py-2 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-950/75 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-teal-300 dark:hover:border-teal-700/70 text-xs font-medium text-slate-800 dark:text-slate-200 shadow-2xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${!(onOpenQardHasanModal && isEligible) ? 'col-span-2 sm:col-span-1' : ''}`}
            >
              <CreditCard className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
              <span className="truncate">{t('makeSaving')}</span>
            </button>
            {onOpenQardHasanModal && isEligible && (
              <button
                type="button"
                onClick={onOpenQardHasanModal}
                className="min-h-[44px] sm:min-h-0 px-3 sm:px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm shadow-emerald-700/20 transition-all active:scale-[0.98] inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <HandCoins className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{t('applyQardHasan')}</span>
              </button>
            )}
          </div>
        </section>

        {/* Primary KPI Grid */}
        <section className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
          <div className="amanah-card-emerald border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-xl sm:rounded-2xl p-3.5 sm:p-5 transition-all duration-200">
            <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium text-emerald-700 dark:text-emerald-400">
              <span className="truncate">{t('totalSaving')}</span>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-[10px] bg-emerald-100/85 dark:bg-[#023430] border border-emerald-200/80 dark:border-[#0B5340] flex items-center justify-center shrink-0">
                <Wallet className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-600 dark:text-[#00ED64]" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-2 text-lg sm:text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-[#00ED64]">
              {formatMoney(personal.totalSaved, ccy)}
            </div>
            <div className="mt-1 sm:mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums leading-snug">
              {t('approvedDepositsCount', {
                count: personal.approvedSavingsCount,
                label: personal.approvedSavingsCount === 1 ? t('depositSingular') : t('depositPlural'),
              })}
              {personal.pendingSavingsCount > 0
                ? t('pendingSuffix', { count: personal.pendingSavingsCount })
                : ''}
            </div>
          </div>

          <div className="amanah-card-teal border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-xl sm:rounded-2xl p-3.5 sm:p-5 transition-all duration-200">
            <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium text-teal-700 dark:text-teal-400">
              <span className="truncate">{t('lastSaving')}</span>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-[10px] bg-teal-100/85 dark:bg-[#042E38] border border-teal-200/80 dark:border-[#114B59] flex items-center justify-center shrink-0">
                <CreditCard className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-teal-600 dark:text-[#2DD4BF]" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-2 text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {personal.lastSaving ? formatMoney(personal.lastSaving.amount, ccy) : '—'}
            </div>
            <div className="mt-1 sm:mt-1.5 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-1.5">
              {personal.lastSaving ? (
                <>
                  <span className="font-mono">
                    {formatBillingMonth(personal.lastSaving.billingMonth)}
                  </span>
                  <StatusText status={personal.lastSaving.status} />
                </>
              ) : (
                <span>{t('noSavingYet')}</span>
              )}
            </div>
          </div>

          <div
            className={`${
              personal.dueSavingAmount > 0 ? 'amanah-card-amber' : 'amanah-card-teal'
            } rounded-xl sm:rounded-2xl p-3.5 sm:p-5 border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] transition-all duration-200`}
          >
            <div
              className={`flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium ${
                personal.dueSavingAmount > 0
                  ? 'text-amber-800 dark:text-amber-300'
                  : 'text-teal-700 dark:text-teal-400'
              }`}
            >
              <span className="truncate">{t('dueSaving')}</span>
              <span
                className={`w-7 h-7 sm:w-8 sm:h-8 rounded-[10px] border flex items-center justify-center shrink-0 ${
                  personal.dueSavingAmount > 0
                    ? 'bg-amber-100/85 dark:bg-[#291F05] border-amber-200/80 dark:border-[#5C4408] text-amber-600 dark:text-[#FFC010]'
                    : 'bg-teal-100/85 dark:bg-[#042E38] border-teal-200/80 dark:border-[#114B59] text-teal-600 dark:text-[#2DD4BF]'
                }`}
              >
                {personal.dueSavingAmount > 0 ? (
                  <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
                )}
              </span>
            </div>
            <div
              className={`mt-2 text-lg sm:text-2xl font-bold font-mono tabular-nums ${
                personal.dueSavingAmount > 0
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-teal-700 dark:text-teal-400'
              }`}
            >
              {formatMoney(personal.dueSavingAmount, ccy)}
            </div>
            <div className="mt-1 sm:mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-snug">
              {personal.dueSavingMonths > 0
                ? t('unpaidMonthsTarget', {
                    months: personal.dueSavingMonths,
                    amount: formatMoney(resolveMonthlySavingTarget(overview.config), ccy),
                  })
                : t('clearedCurrentMonth')}
            </div>
          </div>

          <div className="amanah-card-sky border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-xl sm:rounded-2xl p-3.5 sm:p-5 transition-all duration-200">
            <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium text-sky-700 dark:text-sky-400">
              <span className="truncate">{t('nextDeadline')}</span>
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-[10px] bg-sky-100/85 dark:bg-[#06293B] border border-sky-200/80 dark:border-[#134C6B] flex items-center justify-center shrink-0">
                <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-sky-600 dark:text-[#38BDF8]" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-2 text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {formatShortDate(personal.nextSavingDeadline)}
            </div>
            <div className="mt-1 sm:mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono leading-snug">
              {t('overallDeadline', { date: formatShortDate(personal.nextOverallDeadline) })}
            </div>
          </div>
        </section>

        {/* Qard Hasan Personal Summary & Eligibility */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5 items-stretch">
          <section className="xl:col-span-7 amanah-card-slate backdrop-blur-xl border ring-1 ring-inset ring-white/80 dark:ring-white/[0.06] rounded-xl sm:rounded-2xl p-4 sm:p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {t('activeQardSectionTitle')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => handleSelectTab('qard-hasan')}
                className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span>{t('manageRepayments')}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-px bg-slate-200/75 dark:bg-[#123342]/85 border-t border-slate-200/75 dark:border-[#123342]/85 -mx-4 sm:-mx-5 -mb-4 sm:-mb-5 rounded-b-xl sm:rounded-b-2xl overflow-hidden">
              <div className="bg-white/95 dark:bg-[#021A24]/92 p-3.5 sm:p-4">
                <div className="text-xs sm:text-[13px] text-emerald-700 dark:text-emerald-400 font-medium">
                  {personal.activeQardHasanMainAmount > 0
                    ? t('activeQardHasanMainDue')
                    : myPendingQardHasan
                      ? t('activeQardHasanRequest')
                      : t('activeQardHasan')}
                </div>
                <div className="mt-1.5 text-sm sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5 sm:gap-2">
                  {personal.activeQardHasanMainAmount > 0 ? (
                    `${formatMoney(personal.activeQardHasanMainAmount, ccy)} / ${formatMoney(personal.activeQardHasanDueAmount, ccy)}`
                  ) : myPendingQardHasan ? (
                    <>
                      <span>{formatMoney(myPendingQardHasan.amount, ccy)}</span>
                      <StatusText status={myPendingQardHasan.status} />
                    </>
                  ) : hasActiveOrPending && (eligibility.activeApplicationId || eligibility.activeQardHasanId) ? (
                    <>
                      <span>{eligibility.activeApplicationId || eligibility.activeQardHasanId}</span>
                      <StatusText status="pending_manager_review" />
                    </>
                  ) : (
                    t('noActiveQardHasan')
                  )}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-snug">
                  {myActiveQardHasan
                    ? t('repaidPrefix', {
                        id: myActiveQardHasan.applicationId || myActiveQardHasan.id,
                        amount: formatMoney(myActiveQardHasan.totalRepaid, ccy),
                      })
                    : myPendingQardHasan
                      ? t('monthsTerm', {
                          id: myPendingQardHasan.applicationId || myPendingQardHasan.id,
                          months: myPendingQardHasan.installmentMonths,
                          purpose: myPendingQardHasan.purpose,
                        })
                      : hasActiveOrPending && (eligibility.activeApplicationId || eligibility.activeQardHasanId)
                        ? t('activePendingOnAccount')
                        : t('lifetimeRepaid', {
                            amount: formatMoney(personal.totalRepaidPersonal, ccy),
                          })}
                </div>
              </div>

              <div className="bg-white/95 dark:bg-[#021A24]/92 p-3.5 sm:p-4">
                <div className="text-xs sm:text-[13px] text-teal-700 dark:text-teal-400 font-medium">
                  {t('lastHasanInstallment')}
                </div>
                <div className="mt-1.5 text-sm sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {personal.lastHasanInstallment
                    ? formatMoney(personal.lastHasanInstallment.amount, ccy)
                    : '—'}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono leading-snug">
                  {personal.lastHasanInstallment
                    ? `${personal.lastHasanInstallment.applicationId || personal.lastHasanInstallment.qardHasanId} #${personal.lastHasanInstallment.installmentNumber} · ${formatDateTime(personal.lastHasanInstallment.paidAt)}`
                    : t('noInstallmentRecorded')}
                </div>
              </div>

              <div className="bg-white/95 dark:bg-[#021A24]/92 p-3.5 sm:p-4">
                <div className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-400 font-medium">
                  {t('missedInstallment')}
                </div>
                <div
                  className={`mt-1.5 text-sm sm:text-lg font-bold font-mono tabular-nums ${
                    personal.missedInstallmentsCount > 0
                      ? 'text-rose-700 dark:text-rose-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {personal.missedInstallmentsCount > 0
                    ? t('missedCountAmount', {
                        count: personal.missedInstallmentsCount,
                        amount: formatMoney(personal.missedInstallmentsAmount, ccy),
                      })
                    : t('zeroMissed')}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-snug">
                  {personal.missedInstallmentsCount > 0
                    ? t('settleOverdueNote')
                    : t('allScheduleGood')}
                </div>
              </div>

              <div className="bg-white/95 dark:bg-[#021A24]/92 p-3.5 sm:p-4">
                <div className="text-xs sm:text-[13px] text-amber-700 dark:text-amber-400 font-medium">
                  {t('nextQardHasanDeadline')}
                </div>
                <div className="mt-1.5 text-sm sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {personal.nextQardHasanDeadline ? formatShortDate(personal.nextQardHasanDeadline) : '—'}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono leading-snug">
                  {t('overallDeadline', { date: formatShortDate(personal.nextOverallDeadline) })}
                </div>
              </div>
            </div>
          </section>

          {/* Qard Hasan Eligibility Card */}
          <section
            className={`xl:col-span-5 ${
              isEligible ? 'amanah-card-emerald' : 'amanah-card-amber'
            } backdrop-blur-xl border ring-1 ring-inset ring-white/80 dark:ring-white/[0.06] rounded-xl sm:rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-5`}
          >
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    {t('eligibilityTitle')}
                  </h3>
                  <p className="text-[13px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {t('eligibilitySub')}
                  </p>
                </div>
                {isEligible ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('eligibleBadge')}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400 shrink-0">
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('notEligibleBadge')}</span>
                  </span>
                )}
              </div>

              {!isEligible && (
                <div className="p-3.5 rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/75 dark:bg-amber-950/30 text-[13px] text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" aria-hidden="true" />
                  <div className="space-y-1">
                    <div className="font-semibold">
                      {hasActiveOrPending ? t('reasonActive') : t('reasonDefault')}
                    </div>
                    <p className="text-amber-800 dark:text-amber-300 leading-relaxed">
                      {eligibility.reasons[0]}
                    </p>
                  </div>
                </div>
              )}

              <dl className="divide-y divide-slate-100 dark:divide-slate-800 text-[13px]">
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-500 dark:text-slate-400 min-w-0">{t('activePendingQardHasanRow')}</dt>
                  <dd
                    className={`font-semibold text-right shrink-0 ${
                      eligibility.noActiveQardHasan
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {eligibility.noActiveQardHasan
                      ? t('noneClear')
                      : eligibility.activeApplicationId || eligibility.activeQardHasanId || t('presentFallback')}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-500 dark:text-slate-400 min-w-0">{t('borrowingLimitRow')}</dt>
                  <dd
                    className={`font-mono font-semibold text-right shrink-0 ${
                      (eligibility.effectiveMaxQardHasanAmount ?? 0) >= 100
                        ? 'text-teal-700 dark:text-teal-300'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {formatMoney(eligibility.effectiveMaxQardHasanAmount ?? 0, ccy)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-500 dark:text-slate-400 min-w-0">{t('overdueInstallmentsRow')}</dt>
                  <dd
                    className={`font-semibold text-right shrink-0 ${
                      eligibility.noOverdueInstallments
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {eligibility.noOverdueInstallments
                      ? t('clearZero')
                      : t('overdueCount', { count: eligibility.overdueCount || 1 })}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>{t('zeroRibaFooter')}</span>
              </span>
              <button
                type="button"
                onClick={() => handleSelectTab('qard-hasan')}
                className="font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap"
              >
                {t('openQardHasanArrow')}
              </button>
            </div>
          </section>
        </div>
      </div>
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22 }}
      className="space-y-4 sm:space-y-5"
    >
      {/* Unified My Amanah Header & Segmented Sub-Navigation */}
      <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-3.5 border-b border-slate-200/80 dark:border-[#123342]/85">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <Wallet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('eyebrow')}</span>
          </div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white truncate">
            {user.name} ·{' '}
            <span className="font-mono text-sm text-emerald-700 dark:text-emerald-300">
              {user.memberCode}
            </span>
          </h2>
        </div>

        <div
          role="tablist"
          aria-label={t('tablistAria')}
          className="flex items-center overflow-x-auto no-scrollbar sm:overflow-visible sm:inline-flex gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-[#01141C]/90 border border-slate-200/80 dark:border-[#123342]/90 w-full lg:w-auto shrink-0"
        >
          {tabs.map((tab) => {
            const Icon = tab.Icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`my-amanah-tab-${tab.id}`}
                aria-selected={active}
                aria-controls={`my-amanah-panel-${tab.id}`}
                onClick={() => handleSelectTab(tab.id)}
                className={`relative flex-1 sm:flex-initial min-h-[40px] sm:min-h-[34px] px-3 sm:px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-slate-900 dark:text-white font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="my-amanah-subtab-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-lg bg-white dark:bg-[#052735] shadow-xs ring-1 ring-emerald-500/25"
                    aria-hidden="true"
                  />
                )}
                <Icon
                  className={`relative z-10 w-3.5 h-3.5 shrink-0 ${
                    active ? 'text-emerald-600 dark:text-[#00ED64]' : ''
                  }`}
                  aria-hidden="true"
                />
                <span className="relative z-10 truncate">{tab.label}</span>
                {tab.count > 0 && (
                  <span
                    className={`relative z-10 font-mono text-xs tabular-nums font-semibold ${
                      active
                        ? 'text-emerald-700 dark:text-[#00ED64]'
                        : 'text-amber-700 dark:text-[#FFC010]'
                    }`}
                  >
                    ({tab.count})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      <div
        role="tabpanel"
        id={`my-amanah-panel-${activeTab}`}
        aria-labelledby={`my-amanah-tab-${activeTab}`}
      >
        {activeTab === 'payment-assignment' && (
          <MonthlyPaymentAssignmentPanel
            overview={overview}
            savings={savings}
            qardHasans={qardHasans}
            p2pAssignments={p2pAssignments}
            user={user}
            loading={loading || savingsLoading || qardHasansLoading}
            p2pLoading={p2pAssignmentsQuery.isLoading}
            onPayP2pAssignment={handlePayP2pAssignment}
            onPayCentralSavings={handlePayCentralSavings}
            onPayCentralInstallment={handlePayCentralInstallment}
            onOpenSavingsTab={() => handleSelectTab('savings')}
            onRefresh={onRefresh}
          />
        )}

        {activeTab === 'overview' && renderOverviewPanel()}

        {activeTab === 'savings' && (
          <SavingsView
            savings={savings}
            config={overview?.config || null}
            user={user}
            loading={savingsLoading}
            summaryLoading={loading}
            poolApprovedTotal={overview?.treasury.totalSavingsPool}
            poolApprovedCount={overview?.treasury.approvedSavingsCount}
            ownApprovedTotalFromServer={overview?.personal.totalSaved}
            ownApprovedCountFromServer={overview?.personal.approvedSavingsCount}
            initialBillingMonth={initialBillingMonth}
            initialP2pRequest={savingP2pRequest}
            initialOpenCentralRequest={savingCentralRequest}
            isAccountsMember={isAccountsMember}
            isSmsReceiver={isSmsReceiver}
            hasDesignatedSmsReceiver={Boolean(overview?.personal.hasDesignatedSmsReceiver)}
            smsReceiverMemberName={overview?.personal.smsReceiverMemberName}
            hasSeatedAccountsCommittee={Boolean(overview?.personal.hasSeatedAccountsCommittee)}
            onViewMemberProfile={onViewMemberProfile}
            onRefresh={onRefresh}
          />
        )}

        {activeTab === 'qard-hasan' && (
          <QardHasansView
            qardHasans={qardHasans}
            eligibility={overview?.personal.eligibility || null}
            config={overview?.config || null}
            user={user}
            loading={qardHasansLoading}
            isShuraMember={isShuraMember}
            isAccountsMember={isAccountsMember}
            isSmsReceiver={isSmsReceiver}
            hasDesignatedSmsReceiver={Boolean(overview?.personal.hasDesignatedSmsReceiver)}
            smsReceiverMemberName={overview?.personal.smsReceiverMemberName}
            hasSeatedAccountsCommittee={Boolean(overview?.personal.hasSeatedAccountsCommittee)}
            availableLiquidity={overview?.treasury.availableLiquidity || 0}
            totalPoolAmount={overview?.treasury.totalSavingsPool || 0}
            fundSources={overview?.treasury.fundSources || null}
            monthlyLiquidityPlan={overview?.treasury.monthlyLiquidityPlan || null}
            initialP2pRequest={qardHasanP2pRequest}
            initialOpenCentralRepayRequest={qardHasanCentralRepayRequest}
            onOpenQardHasanModal={onOpenQardHasanModal}
            onResubmitQardHasan={onResubmitQardHasan}
            onViewMemberProfile={onViewMemberProfile}
            onRefresh={onRefresh}
          />
        )}
      </div>
    </motion.div>
  );
}
