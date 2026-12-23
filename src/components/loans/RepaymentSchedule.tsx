'use client';

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  HandCoins,
  ShieldCheck,
} from 'lucide-react';
import { motion } from 'motion/react';
import Skeleton from 'react-loading-skeleton';
import { useTranslations } from 'next-intl';
import type {
  DashboardSectionId,
  FundConfig,
  InstallmentItem,
  QardHasanRequest,
  PublicUser,
} from '../../types/cooperative.ts';
import { formatMoney, formatShortDate, getDhakaTodayYmd } from '../../utils/format.ts';
import { MotionCard } from '../layout/MotionCard.tsx';

interface RepaymentScheduleProps {
  qardHasans: QardHasanRequest[];
  config: FundConfig | null;
  user: PublicUser;
  loading?: boolean;
  isCommitteeStaff?: boolean;
  onNavigate?: (section: DashboardSectionId) => void;
  onOpenQardHasanModal?: () => void;
  hideFooterLink?: boolean;
}

function getDaysUntil(dateStr: string): number {
  const [y, m, d] = getDhakaTodayYmd().split('-').map(Number);
  const dhakaToday = Date.UTC(y, (m || 1) - 1, d || 1);
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return 0;
  return Math.round((parsed.getTime() - dhakaToday) / (1000 * 60 * 60 * 24));
}

function describeDueTiming(
  inst: InstallmentItem,
  t: (key: string, values?: Record<string, string | number>) => string
): {
  label: string;
  tone: 'paid' | 'pending' | 'overdue' | 'soon' | 'upcoming';
} {
  if (inst.status === 'paid') {
    return {
      label: inst.paidAt ? t('paidDate', { date: formatShortDate(inst.paidAt) }) : t('paid'),
      tone: 'paid',
    };
  }
  if (inst.status === 'pending_verification') {
    return {
      label: t('awaitingVerification'),
      tone: 'pending',
    };
  }
  const days = getDaysUntil(inst.dueDate);
  if (inst.status === 'overdue' || days < 0) {
    const overdueDays = Math.abs(days);
    return {
      label: overdueDays === 0 ? t('overdue') : t('overdueByDays', { days: overdueDays }),
      tone: 'overdue',
    };
  }
  if (days === 0) {
    return { label: t('dueToday'), tone: 'soon' };
  }
  if (days <= 7) {
    return { label: t('dueInDays', { days }), tone: 'soon' };
  }
  return { label: t('inDays', { days }), tone: 'upcoming' };
}

export function RepaymentSchedule({
  qardHasans,
  config,
  user,
  loading = false,
  isCommitteeStaff = false,
  onNavigate,
  onOpenQardHasanModal,
  hideFooterLink = false,
}: RepaymentScheduleProps) {
  const t = useTranslations('QardHasans.schedule');
  const ccy = config?.currency || 'BDT';
  const isStaff = user.role === 'admin' || isCommitteeStaff;

  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [viewFilter, setViewFilter] = useState<'upcoming' | 'all'>('upcoming');
  const [selectedQardHasanId, setSelectedQardHasanId] = useState<string | null>(null);

  const myActiveQardHasans = useMemo(
    () =>
      qardHasans.filter(
        (l) =>
          (l.borrowerId === user.id ||
            (Boolean(user.memberCode) && l.borrowerCode === user.memberCode)) &&
          (l.status === 'active' || l.status === 'approved_pending_disbursement')
      ),
    [qardHasans, user.id, user.memberCode]
  );

  const allActiveQardHasans = useMemo(
    () =>
      qardHasans.filter(
        (l) => l.status === 'active' || l.status === 'approved_pending_disbursement'
      ),
    [qardHasans]
  );

  const scopedQardHasans = scope === 'all' && isStaff ? allActiveQardHasans : myActiveQardHasans;
  const activeQardHasan =
    scopedQardHasans.find((l) => l.id === selectedQardHasanId) || scopedQardHasans[0] || null;

  const myRepaidCount = useMemo(
    () =>
      qardHasans.filter(
        (l) =>
          (l.borrowerId === user.id ||
            (Boolean(user.memberCode) && l.borrowerCode === user.memberCode)) &&
          l.status === 'repaid'
      ).length,
    [qardHasans, user.id, user.memberCode]
  );

  if (loading) {
    return (
      <section className="amanah-card-teal border rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5">
            <Skeleton width={170} height={12} />
            <Skeleton width={190} height={20} />
          </div>
          <Skeleton width={140} height={28} borderRadius={8} />
        </div>
        <Skeleton height={100} borderRadius={12} />
        <Skeleton height={44} borderRadius={8} />
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} height={44} borderRadius={8} />
          ))}
        </div>
      </section>
    );
  }

  const paidCount = activeQardHasan
    ? activeQardHasan.installments.filter((i) => i.status === 'paid').length
    : 0;
  const totalCount = activeQardHasan ? activeQardHasan.installments.length : 0;
  const paidPct =
    activeQardHasan && activeQardHasan.amount > 0
      ? Math.min(100, Math.round((activeQardHasan.totalRepaid / activeQardHasan.amount) * 100))
      : 0;

  const nextDueInstallment = activeQardHasan
    ? activeQardHasan.installments.find((i) => i.status !== 'paid') || null
    : null;
  const nextDueTiming = nextDueInstallment ? describeDueTiming(nextDueInstallment, t) : null;

  const visibleInstallments = activeQardHasan
    ? viewFilter === 'upcoming'
      ? activeQardHasan.installments.filter((i) => i.status !== 'paid')
      : activeQardHasan.installments
    : [];

  return (
    <MotionCard
      as="section"
      hue="teal"
      aria-label={t('title')}
      className="backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-5 sm:p-6 flex flex-col justify-between space-y-5 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] hover:shadow-md transition-all duration-200"
    >
      <div className="space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('eyebrow')}</span>
            </div>
            <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">
              {t('title')}
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isStaff && allActiveQardHasans.length > 0 && (
              <div className="inline-flex items-center p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/75 dark:border-slate-700/75">
                {(
                  [
                    { id: 'mine', label: t('myQardHasan') },
                    { id: 'all', label: t('allActive', { count: allActiveQardHasans.length }) },
                  ] as const
                ).map((tab) => {
                  const active = scope === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setScope(tab.id);
                        setSelectedQardHasanId(null);
                      }}
                      className={`relative px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'text-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="repayment-scope-pill"
                          transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                          className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-xs ring-1 ring-emerald-500/20"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {activeQardHasan && (
              <div className="inline-flex items-center p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/75 dark:border-slate-700/75">
                {(
                  [
                    { id: 'upcoming', label: t('upcoming') },
                    { id: 'all', label: t('allCount', { count: totalCount }) },
                  ] as const
                ).map((tab) => {
                  const active = viewFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setViewFilter(tab.id)}
                      className={`relative px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'text-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="repayment-view-pill"
                          transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                          className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-xs ring-1 ring-emerald-500/20"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Selector when viewing All Active Loans as staff */}
        {scope === 'all' && isStaff && scopedQardHasans.length > 1 && activeQardHasan && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-subtle">
            {scopedQardHasans.map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => setSelectedQardHasanId(l.id)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  activeQardHasan.id === l.id
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                {l.borrowerName} · <span className="font-mono">{l.id}</span>
              </button>
            ))}
          </div>
        )}

        {!activeQardHasan ? (
          <div className="rounded-xl bg-slate-50/75 dark:bg-slate-950/45 p-5 text-center space-y-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center mx-auto">
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                {t('noDeadlinesTitle')}
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {myRepaidCount > 0
                  ? myRepaidCount === 1
                    ? t('zeroBalanceRepaidSingle', { count: myRepaidCount })
                    : t('zeroBalanceRepaidMulti', { count: myRepaidCount })
                  : t('zeroBalance')}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {onOpenQardHasanModal && (
                <button
                  type="button"
                  onClick={onOpenQardHasanModal}
                  className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm shadow-emerald-600/20 active:scale-[0.98] cursor-pointer transition-all"
                >
                  {t('requestQardHasan')}
                </button>
              )}
              {!hideFooterLink && onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('qard-hasan')}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                >
                  {t('openQardHasan')}
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Remaining Balance & Payoff Progress Block */}
            <div className="pt-3.5 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                      {activeQardHasan.id}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{activeQardHasan.borrowerName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                      {activeQardHasan.status === 'approved_pending_disbursement'
                        ? t('approvedAwaiting')
                        : t('activeRepayment')}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatMoney(activeQardHasan.remainingBalance, ccy)}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {t('remainingOf')}{' '}
                      <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
                        {formatMoney(activeQardHasan.amount, ccy)}
                      </span>
                    </span>
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-xs text-slate-500 dark:text-slate-400">{t('totalRepaid')}</div>
                  <div className="text-sm font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {formatMoney(activeQardHasan.totalRepaid, ccy)} ({paidPct}%)
                  </div>
                </div>
              </div>

              {/* Segmented Installment Visual Progress Track */}
              <div className="space-y-1.5">
                <div
                  className="grid gap-1"
                  style={{
                    gridTemplateColumns: `repeat(${Math.max(1, totalCount)}, minmax(0, 1fr))`,
                  }}
                  role="img"
                  aria-label={t('paidOfTotalAria', { paid: paidCount, total: totalCount })}
                >
                  {activeQardHasan.installments.map((inst) => {
                    const timing = describeDueTiming(inst, t);
                    const colorClass =
                      timing.tone === 'paid'
                        ? 'bg-emerald-600 dark:bg-emerald-500'
                        : timing.tone === 'pending'
                          ? 'bg-amber-500'
                          : timing.tone === 'overdue'
                            ? 'bg-red-600 dark:bg-red-500'
                            : timing.tone === 'soon'
                              ? 'bg-amber-400'
                              : 'bg-slate-200 dark:bg-slate-800';
                    return (
                      <div
                        key={inst.installmentNumber}
                        title={`#${inst.installmentNumber} · ${formatShortDate(inst.dueDate)} · ${timing.label}`}
                        className={`h-2 rounded-sm transition-colors ${colorClass}`}
                      />
                    );
                  })}
                </div>
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  <span>
                    {t('settledCount', { paid: paidCount, total: totalCount })}
                  </span>
                  <span>
                    {t('remainingCount', { count: totalCount - paidCount })}
                  </span>
                </div>
              </div>
            </div>

            {/* Next Deadline Spotlight */}
            {nextDueInstallment && nextDueTiming && (
              <div
                className={`rounded-xl px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                  nextDueTiming.tone === 'overdue'
                    ? 'bg-red-50/80 dark:bg-red-950/35'
                    : nextDueTiming.tone === 'pending' || nextDueTiming.tone === 'soon'
                      ? 'bg-amber-50/80 dark:bg-amber-950/35'
                      : 'bg-emerald-50/70 dark:bg-emerald-950/30'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {nextDueTiming.tone === 'overdue' ? (
                    <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                  ) : (
                    <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  )}
                  <div className="text-[13px] min-w-0">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {t('nextDeadline', { num: nextDueInstallment.installmentNumber })}
                    </span>
                    <span className="text-slate-600 dark:text-slate-400 ml-1.5">
                      · {formatShortDate(nextDueInstallment.dueDate)} ({nextDueTiming.label})
                    </span>
                  </div>
                </div>
                <span className="font-mono text-[13px] font-semibold tabular-nums text-slate-900 dark:text-white shrink-0">
                  {formatMoney(nextDueInstallment.amount, ccy)}
                </span>
              </div>
            )}

            {/* Installment Deadlines Timeline */}
            <div className="max-h-60 overflow-y-auto scrollbar-subtle divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 -mx-5 sm:-mx-6 px-1 sm:px-2">
              {visibleInstallments.length === 0 ? (
                <div className="p-5 text-center text-[13px] text-slate-500 dark:text-slate-400">
                  {t('allSettled')}
                </div>
              ) : (
                visibleInstallments.map((inst) => {
                  const timing = describeDueTiming(inst, t);
                  return (
                    <div
                      key={inst.installmentNumber}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 text-[13px] hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-md font-mono tabular-nums text-xs font-semibold flex items-center justify-center shrink-0 ${
                            timing.tone === 'paid'
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                              : timing.tone === 'overdue'
                                ? 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-400'
                                : timing.tone === 'pending' || timing.tone === 'soon'
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          #{inst.installmentNumber}
                        </span>
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-white font-mono tabular-nums">
                            {formatShortDate(inst.dueDate)}
                          </div>
                          <div
                            className={`text-xs flex items-center gap-1 ${
                              timing.tone === 'paid'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : timing.tone === 'overdue'
                                  ? 'text-red-700 dark:text-red-400 font-medium'
                                  : timing.tone === 'pending' || timing.tone === 'soon'
                                    ? 'text-amber-700 dark:text-amber-400 font-medium'
                                    : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {timing.tone === 'paid' && <CheckCircle2 className="w-3 h-3" />}
                            <span>{timing.label}</span>
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                          {formatMoney(inst.amount, ccy)}
                        </div>
                        {inst.paidAmount > 0 && inst.status !== 'paid' && (
                          <div className="text-xs font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                            {t('paidPartial', { amount: formatMoney(inst.paidAmount, ccy) })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>

      {activeQardHasan && !hideFooterLink && onNavigate && (
        <div className="pt-1 flex items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800">
          <span className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <HandCoins className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>{t('footerHint')}</span>
          </span>
          <button
            type="button"
            onClick={() => onNavigate('qard-hasan')}
            className="group text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <span>{t('openQardHasan')}</span>
            <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
          </button>
        </div>
      )}
    </MotionCard>
  );
}
