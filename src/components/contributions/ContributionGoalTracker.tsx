'use client';

import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  History,
  Target,
  TrendingUp,
} from 'lucide-react';
import Skeleton from 'react-loading-skeleton';
import { useTranslations } from 'next-intl';
import type { Contribution, FundConfig, PublicUser } from '../../types/cooperative.ts';
import {
  formatBillingMonth,
  formatDateTime,
  formatMoney,
  getDhakaCurrentYearMonth,
  round2,
  shortHash,
} from '../../utils/format.ts';
import {
  computeAnnualContributionGoalSummary,
  computeContributionRateReviewStatus,
} from '../../utils/contributionSchedule.ts';
import { isContributionOnOrAfterProjectStart } from '../../utils/projectDates.ts';
import { StatusText } from '../layout/StatusText.tsx';

interface ContributionGoalTrackerProps {
  user: PublicUser;
  contributions: Contribution[];
  config: FundConfig | null;
  loading?: boolean;
  onSubmitContribution?: (billingMonth?: string) => void;
}

function getGoalStorageKey(userId: string, year: number): string {
  return `amanah_yearly_goal_${userId}_${year}`;
}

export function ContributionGoalTracker({
  user,
  contributions,
  config,
  loading = false,
  onSubmitContribution,
}: ContributionGoalTrackerProps) {
  const t = useTranslations('Contributions.goalTracker');
  const tCommon = useTranslations('Common');
  const monthLabels = [
    t('months.m0'),
    t('months.m1'),
    t('months.m2'),
    t('months.m3'),
    t('months.m4'),
    t('months.m5'),
    t('months.m6'),
    t('months.m7'),
    t('months.m8'),
    t('months.m9'),
    t('months.m10'),
    t('months.m11'),
  ];
  const ccy = config?.currency || 'BDT';
  const { year: currentYear, month: currentDhakaMonth } = getDhakaCurrentYearMonth();
  const currentMonthIndex = currentDhakaMonth - 1; // 0-11
  const selectedYear = currentYear;
  const nowBillingMonth = `${currentYear}-${String(currentMonthIndex + 1).padStart(2, '0')}`;

  const [customGoal, setCustomGoal] = useState<number | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(getGoalStorageKey(user.id, selectedYear));
      if (saved) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed > 0) {
          setCustomGoal(parsed);
          return;
        }
      }
    } catch {
      // ignore storage unavailability
    }
    setCustomGoal(null);
  }, [user.id, selectedYear]);

  const trackerData = useMemo(
    () =>
      computeAnnualContributionGoalSummary({
        user,
        contributions,
        config,
        selectedYear,
        currentYear,
        currentMonthIndex,
        nowBillingMonth,
        customGoal,
      }),
    [
      user,
      contributions,
      config,
      selectedYear,
      currentYear,
      currentMonthIndex,
      nowBillingMonth,
      customGoal,
    ]
  );

  const {
    yearlyGoal,
    monthlyPaceTarget,
    currentMonthTarget,
    effectiveStartDate,
    memberEffectiveStartYm,
    isCurrentMonthBeforeStart,
    activeMonthsCount,
  } = trackerData;

  const rateReviewStatus = useMemo(
    () => computeContributionRateReviewStatus(config),
    [config]
  );

  const currentMonthSummary = useMemo(() => {
    const entries = contributions
      .filter(
        (c) =>
          c.userId === user.id &&
          isContributionOnOrAfterProjectStart(c, effectiveStartDate) &&
          (c.billingMonth || c.submittedAt.slice(0, 7)) === nowBillingMonth
      )
      .slice()
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));

    const approvedAmount = round2(
      entries
        .filter((c) => c.status === 'approved')
        .reduce((sum, c) => sum + c.amount, 0)
    );
    const pendingAmount = round2(
      entries
        .filter((c) => c.status === 'pending' || c.status === 'awaiting_recipient_ack')
        .reduce((sum, c) => sum + c.amount, 0)
    );
    const latestEntry = entries[0] || null;

    let state: 'paid' | 'pending' | 'rejected' | 'due' | 'upcoming' = 'due';
    if (isCurrentMonthBeforeStart) {
      if (approvedAmount > 0) {
        state = 'paid';
      } else if (pendingAmount > 0) {
        state = 'pending';
      } else if (latestEntry?.status === 'rejected') {
        state = 'rejected';
      } else {
        state = 'upcoming';
      }
    } else if (approvedAmount >= currentMonthTarget) {
      state = 'paid';
    } else if (pendingAmount > 0) {
      state = 'pending';
    } else if (latestEntry?.status === 'rejected') {
      state = 'rejected';
    } else if (approvedAmount > 0) {
      state = 'due';
    }

    return {
      billingMonth: nowBillingMonth,
      monthLabel: formatBillingMonth(nowBillingMonth),
      entries,
      approvedAmount,
      pendingAmount,
      latestEntry,
      state,
      remainingAmount: Math.max(0, round2(currentMonthTarget - approvedAmount - pendingAmount)),
    };
  }, [
    contributions,
    user.id,
    nowBillingMonth,
    currentMonthTarget,
    effectiveStartDate,
    isCurrentMonthBeforeStart,
  ]);

  const personalPaymentHistory = useMemo(() => {
    return contributions
      .filter((c) => c.userId === user.id)
      .slice()
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  }, [contributions, user.id]);

  if (loading) {
    return (
      <div className="space-y-4 sm:space-y-5">
        <div className="amanah-card-teal border rounded-2xl p-4 sm:p-5 space-y-3">
          <Skeleton height={44} borderRadius={12} />
          <Skeleton height={36} borderRadius={12} />
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="bg-white/95 dark:bg-[#021923]/94 border border-slate-200/85 dark:border-[#123342]/90 rounded-2xl p-4 space-y-2"
            >
              <Skeleton width="55%" height={12} />
              <Skeleton width="70%" height={26} />
              <Skeleton width="80%" height={12} />
            </div>
          ))}
        </div>
        <div className="bg-white/95 dark:bg-[#021923]/94 border border-slate-200/85 dark:border-[#123342]/90 rounded-2xl p-4 sm:p-5 space-y-3">
          <Skeleton height={16} width="45%" />
          <Skeleton height={14} borderRadius={999} />
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 pt-2">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} height={72} borderRadius={12} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  const statusCardHue =
    currentMonthSummary.state === 'paid'
      ? 'amanah-card-emerald'
      : currentMonthSummary.state === 'pending'
        ? 'amanah-card-amber'
        : currentMonthSummary.state === 'rejected'
          ? 'amanah-card-rose'
          : 'amanah-card-teal';

  const statusIconTone =
    currentMonthSummary.state === 'paid'
      ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-400 border-emerald-200/80 dark:border-emerald-500/30'
      : currentMonthSummary.state === 'pending'
        ? 'bg-amber-600/15 text-amber-700 dark:text-amber-400 border-amber-200/80 dark:border-amber-500/30'
        : currentMonthSummary.state === 'rejected'
          ? 'bg-rose-600/15 text-rose-700 dark:text-rose-400 border-rose-200/80 dark:border-rose-500/30'
          : 'bg-teal-600/15 text-teal-700 dark:text-teal-400 border-teal-200/80 dark:border-teal-500/30';

  const remainingPct = Math.max(0, 100 - trackerData.approvedPct - trackerData.pendingPct);

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24 }}
      aria-label={t('eyebrow')}
      className="space-y-4 sm:space-y-5"
    >
      {/* Card 1: Current Month Action & Status Hero Card */}
      <section
        className={`${statusCardHue} backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-2xl p-4 sm:p-5 space-y-3.5 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] dark:shadow-[0_12px_30px_-14px_rgba(0,0,0,0.48)] transition-all duration-200`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${statusIconTone}`}
            >
              {currentMonthSummary.state === 'paid' ? (
                <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
              ) : currentMonthSummary.state === 'pending' ? (
                <Clock className="w-5 h-5" aria-hidden="true" />
              ) : currentMonthSummary.state === 'rejected' ? (
                <AlertCircle className="w-5 h-5" aria-hidden="true" />
              ) : currentMonthSummary.state === 'upcoming' ? (
                <Calendar className="w-5 h-5" aria-hidden="true" />
              ) : (
                <CreditCard className="w-5 h-5" aria-hidden="true" />
              )}
            </div>

            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {t('currentMonthStatus', { month: currentMonthSummary.monthLabel })}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                {currentMonthSummary.state === 'paid' ? (
                  <StatusText status="approved" />
                ) : currentMonthSummary.state === 'pending' ? (
                  <StatusText status="pending" />
                ) : currentMonthSummary.state === 'rejected' ? (
                  <StatusText status="rejected" />
                ) : currentMonthSummary.state === 'upcoming' ? (
                  <span className="font-semibold text-teal-700 dark:text-teal-400">
                    {t('upcomingCycleBadge')}
                  </span>
                ) : (
                  <span className="font-semibold text-amber-700 dark:text-amber-400">
                    {t('contributionDue')}
                  </span>
                )}
              </div>

              <p className="text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                {currentMonthSummary.state === 'paid' &&
                  t('verifiedStatusDesc', {
                    paid: formatMoney(currentMonthSummary.approvedAmount, ccy),
                    target: formatMoney(currentMonthTarget, ccy),
                  })}
                {currentMonthSummary.state === 'pending' &&
                  t('pendingStatusDesc', {
                    amount: formatMoney(currentMonthSummary.pendingAmount, ccy),
                    provider: currentMonthSummary.latestEntry?.providerName || '',
                    ref: currentMonthSummary.latestEntry?.maskedReference || '',
                  })}
                {currentMonthSummary.state === 'rejected' &&
                  t('rejectedStatusDesc', {
                    month: currentMonthSummary.monthLabel,
                    note: currentMonthSummary.latestEntry?.reviewNote
                      ? ` (${currentMonthSummary.latestEntry.reviewNote})`
                      : '',
                  })}
                {currentMonthSummary.state === 'due' &&
                  t('dueStatusDesc', {
                    amount: formatMoney(currentMonthSummary.remainingAmount, ccy),
                    month: currentMonthSummary.monthLabel,
                  })}
                {currentMonthSummary.state === 'upcoming' &&
                  t('upcomingStatusDesc', {
                    month: currentMonthSummary.monthLabel,
                    startMonth: formatBillingMonth(memberEffectiveStartYm),
                  })}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200/75 dark:border-[#123342]/80 lg:pt-0 lg:border-t-0 lg:justify-end lg:gap-4 shrink-0">
            <div className="text-left lg:text-right font-mono tabular-nums">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('monthlyTargetLabel')}
              </div>
              <div className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                {formatMoney(currentMonthTarget, ccy)}
              </div>
            </div>

            {onSubmitContribution &&
              currentMonthSummary.state !== 'paid' &&
              currentMonthSummary.state !== 'upcoming' && (
                <button
                  type="button"
                  onClick={() => onSubmitContribution(nowBillingMonth)}
                  className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm shadow-emerald-700/20 hover:shadow-md active:scale-[0.98] transition-all duration-150 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>
                    {currentMonthSummary.state === 'rejected'
                      ? t('resubmitMonth', { month: monthLabels[currentMonthIndex] })
                      : t('payMonthNow', { month: monthLabels[currentMonthIndex] })}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </button>
              )}
            {currentMonthSummary.state === 'upcoming' && (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {t('noAdvanceSavingsNote')}
              </span>
            )}
          </div>
        </div>

        <div className="pt-2.5 border-t border-slate-200/65 dark:border-[#123342]/75 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          <span>
            {rateReviewStatus.isDue
              ? t('rateReviewBannerDue', {
                  months: rateReviewStatus.intervalMonths,
                  cycle: formatBillingMonth(rateReviewStatus.activeCycleMonth),
                })
              : t('rateReviewBannerNext', {
                  months: rateReviewStatus.intervalMonths,
                  nextMonth: formatBillingMonth(rateReviewStatus.nextReviewMonth),
                })}
          </span>
          {rateReviewStatus.lastReview && (
            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
              {rateReviewStatus.lastReview.decision === 'changed'
                ? t('rateReviewBannerLastChanged', {
                    cycle: formatBillingMonth(rateReviewStatus.lastReview.cycleMonth),
                    from: formatMoney(rateReviewStatus.lastReview.previousAmount, ccy),
                    to: formatMoney(rateReviewStatus.lastReview.newAmount, ccy),
                    effective: formatBillingMonth(rateReviewStatus.lastReview.effectiveFromMonth),
                  })
                : t('rateReviewBannerLastKept', {
                    cycle: formatBillingMonth(rateReviewStatus.lastReview.cycleMonth),
                    amount: formatMoney(rateReviewStatus.lastReview.previousAmount, ccy),
                  })}
            </span>
          )}
        </div>
      </section>

      {/* Card Group 2: 4-Card Annual Goal Metrics */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="amanah-card-emerald border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-2xl p-3.5 sm:p-4.5 transition-all duration-200">
          <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium text-emerald-700 dark:text-emerald-400">
            <span className="truncate">{t('verifiedSavedYear', { year: selectedYear })}</span>
            <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-[10px] bg-emerald-100/85 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/30 flex items-center justify-center shrink-0">
              <CheckCircle2
                className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-600 dark:text-[#00ED64]"
                aria-hidden="true"
              />
            </span>
          </div>
          <div className="mt-2 text-lg sm:text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-[#00ED64]">
            {formatMoney(trackerData.approvedTotal, ccy)}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 leading-snug">
            {activeMonthsCount > 0
              ? t('targetsMetCount', {
                  count: trackerData.monthsMetCount,
                  total: activeMonthsCount,
                })
              : t('noActiveMonthsYear', {
                  startMonth: formatBillingMonth(memberEffectiveStartYm),
                })}
          </div>
        </div>

        <div className="amanah-card-sky border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-2xl p-3.5 sm:p-4.5 transition-all duration-200">
          <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium text-sky-700 dark:text-sky-400">
            <span className="truncate">{t('yearlySavingsGoal')}</span>
            <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-[10px] bg-sky-100/85 dark:bg-sky-500/15 border border-sky-200/80 dark:border-sky-500/30 flex items-center justify-center shrink-0">
              <Target className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-2 text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {formatMoney(yearlyGoal, ccy)}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 leading-snug">
            {t('verifiedCompletePct', { pct: trackerData.approvedPct })}
          </div>
        </div>

        <div className="amanah-card-amber border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-2xl p-3.5 sm:p-4.5 transition-all duration-200">
          <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium text-amber-800 dark:text-amber-300">
            <span className="truncate">{t('pendingReview')}</span>
            <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-[10px] bg-amber-100/85 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 flex items-center justify-center shrink-0">
              <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-2 text-lg sm:text-2xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {formatMoney(trackerData.pendingTotal, ccy)}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 leading-snug">
            {trackerData.pendingTotal > 0
              ? t('awaitingManagerPct', { pct: trackerData.pendingPct })
              : t('noPendingSubmissions')}
          </div>
        </div>

        <div className="amanah-card-teal border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-2xl p-3.5 sm:p-4.5 transition-all duration-200">
          <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium text-teal-700 dark:text-teal-400">
            <span className="truncate">
              {trackerData.surplusAmount > 0 ? t('goalExceededBy') : t('remainingToGoal')}
            </span>
            <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-[10px] bg-teal-100/85 dark:bg-teal-500/15 border border-teal-200/80 dark:border-teal-500/30 flex items-center justify-center shrink-0">
              <TrendingUp className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-2 text-lg sm:text-2xl font-bold font-mono tabular-nums text-teal-700 dark:text-teal-400">
            {trackerData.surplusAmount > 0
              ? `+${formatMoney(trackerData.surplusAmount, ccy)}`
              : formatMoney(trackerData.remainingToGoal, ccy)}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 leading-snug">
            {trackerData.elapsedMonths > 0
              ? trackerData.paceDelta >= 0
                ? t('aheadPace', {
                    amount: formatMoney(round2(trackerData.paceDelta), ccy),
                    months: trackerData.elapsedMonths,
                  })
                : t('behindPace', {
                    amount: formatMoney(round2(Math.abs(trackerData.paceDelta)), ccy),
                    months: trackerData.elapsedMonths,
                  })
              : t('upcomingSavingCycle')}
          </div>
        </div>
      </section>

      {/* Card 3: Annual Progress Card */}
      <section className="bg-white/95 dark:bg-[#021923]/94 backdrop-blur-xl border border-slate-200/85 dark:border-[#123342]/90 ring-1 ring-inset ring-white/80 dark:ring-white/[0.04] rounded-2xl p-4 sm:p-5 space-y-3 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] dark:shadow-[0_12px_30px_-14px_rgba(0,0,0,0.48)]">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs sm:text-[13px]">
          <span className="font-semibold text-slate-900 dark:text-white">
            {t('annualProgressBar', {
              count: trackerData.monthsMetCount,
              total: activeMonthsCount,
            })}
          </span>
          <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
            {formatMoney(trackerData.approvedTotal, ccy)}{' '}
            <span className="font-normal text-slate-500 dark:text-slate-400">
              / {formatMoney(yearlyGoal, ccy)} ({trackerData.approvedPct}%)
            </span>
          </span>
        </div>

        <div
          role="progressbar"
          aria-label={t('progressBarAria', { year: selectedYear })}
          aria-valuenow={Math.min(yearlyGoal, trackerData.approvedTotal)}
          aria-valuemin={0}
          aria-valuemax={yearlyGoal}
          className="relative w-full h-3.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex"
        >
          <motion.div
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="h-full bg-gradient-to-r from-emerald-700 via-emerald-500 to-emerald-400"
            style={{ width: `${trackerData.approvedPct}%`, originX: 0 }}
          />
          {trackerData.pendingPct > 0 && (
            <motion.div
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.45, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
              className="h-full bg-gradient-to-r from-amber-500 to-amber-400"
              style={{ width: `${trackerData.pendingPct}%`, originX: 0 }}
            />
          )}

          <div className="pointer-events-none absolute inset-0 grid grid-cols-12">
            {Array.from({ length: 12 }, (_, idx) => (
              <div
                key={idx}
                className={
                  idx < 11
                    ? 'border-r border-white/60 dark:border-slate-900/70 h-full'
                    : 'h-full'
                }
              />
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-slate-600 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 shrink-0" aria-hidden="true" />
            <span>{t('verifiedPct', { pct: trackerData.approvedPct })}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 rounded-xs bg-amber-500/85 dark:bg-amber-400/80 shrink-0"
              aria-hidden="true"
            />
            <span>{t('pendingPct', { pct: trackerData.pendingPct })}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 rounded-xs bg-slate-200 dark:bg-slate-700 shrink-0"
              aria-hidden="true"
            />
            <span>{t('remainingPct', { pct: remainingPct })}</span>
          </span>
          <span className="font-mono tabular-nums sm:ml-auto text-slate-500 dark:text-slate-400">
            {activeMonthsCount === 12
              ? t('twelveSegments')
              : t('activeMonthsSegments', { count: activeMonthsCount, year: selectedYear })}
          </span>
        </div>
      </section>

      {/* Card 4: 12-Month Breakdown Card */}
      <section className="bg-white/95 dark:bg-[#021923]/94 backdrop-blur-xl border border-slate-200/85 dark:border-[#123342]/90 ring-1 ring-inset ring-white/80 dark:ring-white/[0.04] rounded-2xl p-4 sm:p-5 space-y-3.5 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] dark:shadow-[0_12px_30px_-14px_rgba(0,0,0,0.48)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
            {activeMonthsCount > 0
              ? t('monthlyBreakdown', { amount: formatMoney(monthlyPaceTarget, ccy) })
              : t('monthlyBreakdownUpcoming', {
                  startMonth: formatBillingMonth(memberEffectiveStartYm),
                })}
          </h4>
          {onSubmitContribution && activeMonthsCount > 0 && (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {t('selectOpenMonthHint')}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-2.5 sm:gap-3">
          {trackerData.monthlyBuckets.map((month) => {
            const approvedMonthPct =
              month.targetAmount <= 0
                ? month.approvedAmount > 0
                  ? 100
                  : 0
                : month.approvedAmount >= month.targetAmount
                  ? 100
                  : Math.min(99, Math.round((month.approvedAmount / month.targetAmount) * 100));
            const pendingMonthPct =
              month.targetAmount <= 0 || month.pendingAmount <= 0
                ? 0
                : Math.min(
                    100 - approvedMonthPct,
                    Math.round((month.pendingAmount / month.targetAmount) * 100)
                  );
            const isVerifiedComplete =
              month.targetAmount > 0
                ? month.approvedAmount >= month.targetAmount
                : month.approvedAmount > 0;
            const hasPending = month.pendingAmount > 0;
            const isPreStartOrPreJoin = !month.isActiveMonth;
            const isBeforeProjectStart = month.isBeforeProjectStart;
            const isPastOrCurrent =
              month.isActiveMonth &&
              (selectedYear < currentYear ||
                (selectedYear === currentYear && month.index <= currentMonthIndex));
            const isCurrentMonth =
              selectedYear === currentYear && month.index === currentMonthIndex;

            const statusLabel = isVerifiedComplete
              ? t('statusMet')
              : hasPending
                ? t('statusPending')
                : isPreStartOrPreJoin
                  ? t('statusNotStarted')
                  : isPastOrCurrent
                    ? t('statusDue')
                    : t('statusUpcoming');

            const content = (
              <>
                <div className="flex items-center justify-between gap-1.5 text-xs">
                  <span
                    className={`font-semibold ${
                      isCurrentMonth
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : isPreStartOrPreJoin
                          ? 'text-slate-400 dark:text-slate-500'
                          : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {monthLabels[month.index] || month.label}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-medium ${
                      isVerifiedComplete
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : hasPending
                          ? 'text-amber-700 dark:text-amber-400'
                          : isPreStartOrPreJoin
                            ? 'text-slate-400 dark:text-slate-500'
                            : isPastOrCurrent
                              ? 'text-slate-600 dark:text-slate-300'
                              : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {isVerifiedComplete && (
                      <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                    )}
                    {!isVerifiedComplete && hasPending && (
                      <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                    )}
                    <span>{statusLabel}</span>
                  </span>
                </div>

                <div
                  className="w-full h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden flex"
                  aria-hidden="true"
                >
                  <div
                    className="h-full bg-gradient-to-r from-emerald-600 to-emerald-500 transition-all duration-300"
                    style={{ width: `${approvedMonthPct}%` }}
                  />
                  {pendingMonthPct > 0 && (
                    <div
                      className="h-full bg-gradient-to-r from-amber-500 to-amber-400 transition-all duration-300"
                      style={{ width: `${pendingMonthPct}%` }}
                    />
                  )}
                </div>

                <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span
                    className={`font-medium ${
                      isPreStartOrPreJoin && month.approvedAmount + month.pendingAmount === 0
                        ? 'text-slate-400 dark:text-slate-500'
                        : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {formatMoney(round2(month.approvedAmount + month.pendingAmount), ccy)}
                  </span>
                  <span>{approvedMonthPct}%</span>
                </div>
              </>
            );

            const tileTone = isCurrentMonth
              ? 'border-emerald-400/70 dark:border-emerald-500/45 bg-emerald-50/75 dark:bg-emerald-950/35'
              : isVerifiedComplete
                ? 'border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20'
                : hasPending
                  ? 'border-amber-200/80 dark:border-amber-900/50 bg-amber-50/45 dark:bg-amber-950/20'
                  : 'border-slate-200/80 dark:border-[#123342] bg-slate-50/70 dark:bg-[#01141C]/65';

            const isFutureMonth = month.billingMonth > nowBillingMonth;

            if (onSubmitContribution && !isBeforeProjectStart && !isFutureMonth) {
              return (
                <button
                  key={month.billingMonth}
                  type="button"
                  onClick={() => onSubmitContribution(month.billingMonth)}
                  className={`text-left min-h-[76px] p-3 rounded-xl border transition-colors duration-200 flex flex-col justify-between gap-2 cursor-pointer hover:border-emerald-400/80 dark:hover:border-emerald-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600/40 ${tileTone}`}
                >
                  {content}
                </button>
              );
            }

            return (
              <div
                key={month.billingMonth}
                className={`min-h-[76px] p-3 rounded-xl border flex flex-col justify-between gap-2 ${tileTone}`}
              >
                {content}
              </div>
            );
          })}
        </div>
      </section>

      {/* Card 5: Member Personal Payment History Card */}
      <section className="bg-white/95 dark:bg-[#021923]/94 backdrop-blur-xl border border-slate-200/85 dark:border-[#123342]/90 ring-1 ring-inset ring-white/80 dark:ring-white/[0.04] rounded-2xl p-4 sm:p-5 space-y-3.5 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] dark:shadow-[0_12px_30px_-14px_rgba(0,0,0,0.48)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              {t('yourPaymentHistory', { count: personalPaymentHistory.length })}
            </h4>
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            {t('chronologicalRecord', { code: user.memberCode })}
          </span>
        </div>

        {personalPaymentHistory.length === 0 ? (
          <div className="p-5 rounded-xl border border-dashed border-slate-200 dark:border-[#163948] bg-slate-50/70 dark:bg-[#01141C]/55 text-[13px] text-slate-500 dark:text-slate-400 text-center space-y-3">
            <p className="max-w-md mx-auto leading-relaxed">{t('noHistoryYet')}</p>
            {onSubmitContribution && currentMonthSummary.state !== 'upcoming' && (
              <button
                type="button"
                onClick={() => onSubmitContribution(nowBillingMonth)}
                className="min-h-[44px] sm:min-h-[36px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-[0.98]"
              >
                <span>{t('depositMonth')}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Card List (< md) */}
            <div className="md:hidden space-y-2.5">
              {personalPaymentHistory.map((item) => (
                <div
                  key={item.id}
                  className="p-3.5 rounded-xl border border-slate-200/85 dark:border-[#123342] bg-slate-50/65 dark:bg-[#01141C]/65 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white">
                        {formatBillingMonth(item.billingMonth)}
                      </div>
                      <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                        {formatDateTime(item.submittedAt)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-bold tabular-nums text-sm text-slate-900 dark:text-white">
                        {formatMoney(item.amount, ccy)}
                      </div>
                      <div className="mt-0.5">
                        <StatusText status={item.status} />
                      </div>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-200/70 dark:border-[#123342]/75 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                    <div className="truncate">
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {item.providerName}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span className="uppercase text-slate-500 dark:text-slate-400">
                        {item.channel}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono">
                        {item.decryptedDetails?.referenceId || item.maskedReference}
                      </span>
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 truncate">
                      {item.reviewNote
                        ? item.reviewNote
                        : item.reviewerName
                          ? t('verifiedBy', { name: item.reviewerName })
                          : tCommon('hashPrefix', { hash: shortHash(item.entryHash) })}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table (>= md) */}
            <div className="hidden md:block overflow-x-auto border-t border-slate-200/80 dark:border-[#123342] max-h-64 overflow-y-auto -mx-5 px-2 sm:px-3">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead className="sticky top-0 bg-slate-50/95 dark:bg-[#011822]/95 backdrop-blur-xs border-b border-slate-200 dark:border-[#123342] text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="py-2.5 px-3">{t('colBillingMonth')}</th>
                    <th className="py-2.5 px-3">{t('colSubmitted')}</th>
                    <th className="py-2.5 px-3">{t('colChannelRef')}</th>
                    <th className="py-2.5 px-3">{t('colStatus')}</th>
                    <th className="py-2.5 px-3 text-right">{t('colAmount')}</th>
                    <th className="py-2.5 px-3">{t('colVerificationNote')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#123342]/75">
                  {personalPaymentHistory.map((item) => (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-[#042331]/65 transition-colors"
                    >
                      <td className="py-2.5 px-3 font-mono font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        {formatBillingMonth(item.billingMonth)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatDateTime(item.submittedAt)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {item.providerName}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span className="uppercase text-slate-500 dark:text-slate-400">{item.channel}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono text-slate-600 dark:text-slate-400">
                          {item.decryptedDetails?.referenceId || item.maskedReference}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <StatusText status={item.status} />
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                        {formatMoney(item.amount, ccy)}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 dark:text-slate-400 max-w-xs truncate">
                        {item.reviewNote
                          ? item.reviewNote
                          : item.reviewerName
                            ? t('verifiedBy', { name: item.reviewerName })
                            : tCommon('hashPrefix', { hash: shortHash(item.entryHash) })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </motion.div>
  );
}
