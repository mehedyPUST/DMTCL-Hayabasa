'use client';

import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  HandCoins,
  Layers,
  Scale,
  Target,
  TrendingUp,
  UserCheck,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import Skeleton from 'react-loading-skeleton';
import { useTranslations } from 'next-intl';
import type {
  DashboardOverview,
  DashboardSectionId,
  FundConfig,
  LeaderboardEntry,
} from '../../types/cooperative.ts';
import { formatBillingMonth, formatMoney } from '../../utils/format.ts';
import {
  safePct,
  type CollectionClearanceStats,
  type ExecutiveStats,
  type QardHasanPortfolioStats,
} from '../../utils/statisticsAnalytics.ts';
import { useCoopSession } from '../layout/AppProviders.tsx';

function formatAxisCompact(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}k`;
  return String(value);
}

function useChartMounted() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  return mounted;
}

interface MoneyTooltipProps {
  active?: boolean;
  label?: string;
  currency: FundConfig['currency'];
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
    payload?: { color?: string };
  }>;
}

function MoneyChartTooltip({ active, payload, label, currency }: MoneyTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="bg-white/95 dark:bg-[#021923]/96 backdrop-blur-xl border border-slate-200/85 dark:border-[#163948] rounded-xl px-3.5 py-2.5 shadow-lg text-xs space-y-1.5">
      {label && (
        <div className="font-semibold text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-800 pb-1">
          {label}
        </div>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => (
          <div key={`${entry.name}-${idx}`} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <span
                className="w-2 h-2 rounded-xs shrink-0"
                style={{ backgroundColor: entry.color || entry.payload?.color || '#059669' }}
                aria-hidden="true"
              />
              <span>{entry.name}</span>
            </span>
            <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
              {formatMoney(Number(entry.value || 0), currency)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

interface CountTooltipProps {
  active?: boolean;
  suffix?: string;
  currency?: FundConfig['currency'];
  payload?: Array<{
    name?: string;
    value?: number;
    payload?: {
      color?: string;
      amount?: number;
      pct?: number;
    };
  }>;
}

function CountChartTooltip({ active, payload, suffix = '', currency }: CountTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0];
  return (
    <div className="bg-white/95 dark:bg-[#021923]/96 backdrop-blur-xl border border-slate-200/85 dark:border-[#163948] rounded-xl px-3.5 py-2.5 shadow-lg text-xs space-y-1">
      <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
        <span
          className="w-2 h-2 rounded-xs shrink-0"
          style={{ backgroundColor: item.payload?.color || '#059669' }}
          aria-hidden="true"
        />
        <span>{item.name}</span>
      </div>
      <div className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
        <strong>{Number(item.value || 0)}</strong>
        {suffix}
        {typeof item.payload?.pct === 'number' ? ` (${item.payload.pct}%)` : ''}
      </div>
      {currency && typeof item.payload?.amount === 'number' && (
        <div className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
          {formatMoney(item.payload.amount, currency)}
        </div>
      )}
    </div>
  );
}

export function StatisticsExecutiveKpis({
  stats,
  monthLabel,
  currency,
  loading,
}: {
  stats: ExecutiveStats;
  monthLabel: string;
  currency: FundConfig['currency'];
  loading: boolean;
}) {
  const t = useTranslations('Statistics.kpi');

  if (loading) {
    return (
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="amanah-card-slate border rounded-2xl p-3.5 sm:p-4 space-y-2">
            <Skeleton width="58%" height={11} />
            <Skeleton width="70%" height={24} />
            <Skeleton width="78%" height={10} />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
      <div className="amanah-card-emerald backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5">
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
          <span className="truncate">{t('liquidityLabel')}</span>
          <Wallet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </div>
        <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white tracking-tight">
          {formatMoney(stats.availableLiquidity, currency)}
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
          {t('liquiditySub', {
            central: formatMoney(stats.centralBalance, currency),
            pct: stats.liquidityUtilizationPct,
          })}
        </div>
      </div>

      <div className="amanah-card-teal backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5">
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-teal-800 dark:text-teal-300">
          <span className="truncate">{t('collectionLabel', { month: monthLabel })}</span>
          <TrendingUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </div>
        <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white tracking-tight">
          {stats.thisMonthCombinedPct}%
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
          {t('collectionSub', {
            savings: stats.thisMonthSavingPct,
            kisti: stats.thisMonthInstallmentPct,
          })}
        </div>
      </div>

      <div
        className={`${
          stats.overdueInstallmentsCount > 0 ? 'amanah-card-rose' : 'amanah-card-amber'
        } backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5`}
      >
        <div
          className={`flex items-center justify-between gap-2 text-xs font-medium ${
            stats.overdueInstallmentsCount > 0
              ? 'text-rose-800 dark:text-rose-300'
              : 'text-amber-800 dark:text-amber-300'
          }`}
        >
          <span className="truncate">{t('recoveryLabel')}</span>
          {stats.overdueInstallmentsCount > 0 ? (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <HandCoins className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white tracking-tight">
            {stats.qardHasanRecoveryPct}%
          </span>
          <span
            className={`text-xs font-medium font-mono tabular-nums truncate ${
              stats.overdueInstallmentsCount > 0
                ? 'text-rose-700 dark:text-rose-300'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {stats.overdueInstallmentsCount > 0
              ? t('overdueAlert', { count: stats.overdueInstallmentsCount })
              : t('allCurrent')}
          </span>
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
          {t('recoverySub', { amount: formatMoney(stats.activeQardHasansOutstanding, currency) })}
        </div>
      </div>

      <div className="amanah-card-sky backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5">
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-sky-800 dark:text-sky-300">
          <span className="truncate">{t('participationLabel')}</span>
          <UserCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </div>
        <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white tracking-tight">
          {stats.clearedMembersCount}/{stats.totalClearanceMembersCount}{' '}
          <span className="text-xs font-semibold text-sky-700 dark:text-sky-300">
            ({stats.clearancePct}%)
          </span>
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
          {stats.personalStanding
            ? t('yourRankSub', {
                rank: stats.personalStanding.rank,
                streak: stats.personalStanding.currentStreakMonths,
              })
            : t('participationSub', { pct: stats.avgConsistencyPct })}
        </div>
      </div>
    </div>
  );
}

/**
 * Chart-first Fund Sources & Monthly Capacity Section:
 * - Left: Grouped Bar Chart (Inflow / Disbursed / Available) across Savings, Refunds, Reserve & P2P
 * - Right: Bar Chart comparing Monthly Collection, Disbursed, Remaining, Demand & Shortfall
 */
export function FundSourcesAndCapacitySection({
  overview,
  currency,
  isReviewer,
  loading,
  onNavigate,
}: {
  overview: DashboardOverview | null;
  currency: FundConfig['currency'];
  isReviewer: boolean;
  loading: boolean;
  onNavigate: (section: DashboardSectionId) => void;
}) {
  const tPools = useTranslations('Statistics.pools');
  const tCap = useTranslations('Statistics.capacity');
  const tCharts = useTranslations('Statistics.charts');
  const { darkMode, theme } = useCoopSession();
  const isClassic = theme === 'classic';
  const chartMounted = useChartMounted();

  const axisFill = darkMode ? '#94a3b8' : isClassic ? '#5c6370' : '#475569';
  const gridStroke = darkMode ? 'rgba(148, 163, 184, 0.16)' : 'rgba(100, 116, 139, 0.16)';
  const hoverCursor = {
    fill: darkMode ? 'rgba(148, 163, 184, 0.10)' : 'rgba(15, 23, 42, 0.04)',
  };

  const fundSources = overview?.treasury.fundSources;
  const liquidityPlan = overview?.treasury.monthlyLiquidityPlan;
  const activeMonthKey = liquidityPlan?.monthKey || overview?.treasury.thisMonthKey || '';
  const monthLabel = activeMonthKey ? formatBillingMonth(activeMonthKey) : '—';

  const poolChartData = useMemo(
    () => [
      {
        name: tPools('savingsTitle'),
        inflow: fundSources?.monthlySavingsInflow ?? 0,
        disbursed: fundSources?.monthlySavingsDisbursed ?? 0,
        available: fundSources?.monthlySavingsAvailable ?? 0,
      },
      {
        name: tPools('refundTitle'),
        inflow: fundSources?.installmentRefundsInflow ?? 0,
        disbursed: fundSources?.installmentRefundsDisbursed ?? 0,
        available: fundSources?.installmentRefundsAvailable ?? 0,
      },
      {
        name: tPools('p2pTitle'),
        inflow:
          (fundSources?.p2pDirectSettledTotal ?? 0) + (fundSources?.p2pPendingAckAmount ?? 0),
        disbursed: fundSources?.p2pDirectSettledTotal ?? 0,
        available: fundSources?.p2pPendingAckAmount ?? 0,
      },
    ],
    [fundSources, tPools]
  );

  const hasPoolData = poolChartData.some((d) => d.inflow > 0 || d.disbursed > 0 || d.available > 0) ||
    (fundSources?.centralOwnReserveDisbursed ?? 0) > 0;

  const capacityChartData = useMemo(
    () => [
      {
        name: tCharts('barCollected'),
        amount: liquidityPlan?.monthlyTotalCollection ?? 0,
        color: isClassic ? '#f85606' : '#059669',
      },
      {
        name: tCharts('barDisbursed'),
        amount: liquidityPlan?.monthlyDisbursedSoFar ?? 0,
        color: '#0d9488',
      },
      {
        name: tCharts('barCapacity'),
        amount: liquidityPlan?.monthlyRemainingCapacity ?? 0,
        color: '#0ea5e9',
      },
      {
        name: tCharts('barDemand'),
        amount: liquidityPlan?.queuedApprovedDemand ?? 0,
        color: '#d97706',
      },
      {
        name: tCharts('barShortfall'),
        amount: liquidityPlan?.shortfallAmount ?? 0,
        color: '#e11d48',
      },
    ],
    [liquidityPlan, tCharts, isClassic]
  );

  const shortfall = liquidityPlan?.shortfallAmount ?? 0;
  const deferredCount =
    liquidityPlan?.deferredQardHasansCount ?? overview?.treasury.deferredQardHasansCount ?? 0;

  if (loading && !overview) {
    return (
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <div className="xl:col-span-7 amanah-card-emerald border rounded-2xl p-5 space-y-4">
          <Skeleton width={220} height={18} />
          <Skeleton height={250} borderRadius={12} />
        </div>
        <div className="xl:col-span-5 amanah-card-amber border rounded-2xl p-5 space-y-4">
          <Skeleton width={210} height={18} />
          <Skeleton height={250} borderRadius={12} />
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
      {/* Left: Separated Fund Sources Grouped Bar Chart */}
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="xl:col-span-7 amanah-card-emerald backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <Layers className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{tPools('eyebrow')}</span>
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {tPools('title')}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            <span>
              {tPools('centralCash')}:{' '}
              <strong className="text-emerald-700 dark:text-emerald-400">
                {formatMoney(fundSources?.centralAccountCashBalance ?? 0, currency)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {tPools('reserveDisbursed')}:{' '}
              <strong className="text-amber-700 dark:text-amber-400">
                {formatMoney(fundSources?.centralOwnReserveDisbursed ?? 0, currency)}
              </strong>
            </span>
          </div>
        </div>

        {!hasPoolData ? (
          <div className="h-64 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl px-4 text-center">
            {tPools('noPoolData')}
          </div>
        ) : (
          <div className="h-64 sm:h-72 w-full min-w-0">
            {chartMounted ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={poolChartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 12, fill: axisFill }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={formatAxisCompact}
                    tick={{ fontSize: 12, fill: axisFill }}
                    axisLine={false}
                    tickLine={false}
                    width={46}
                  />
                  <Tooltip cursor={hoverCursor} content={<MoneyChartTooltip currency={currency} />} />
                  <Legend
                    wrapperStyle={{
                      fontSize: '12px',
                      paddingTop: '8px',
                      color: darkMode ? '#cbd5e1' : '#334155',
                    }}
                  />
                  <Bar
                    dataKey="inflow"
                    name={tPools('inflowLabel')}
                    fill={isClassic ? '#f85606' : '#059669'}
                    radius={[4, 4, 0, 0]}
                    barSize={22}
                  />
                  <Bar
                    dataKey="disbursed"
                    name={tPools('disbursedLabel')}
                    fill="#d97706"
                    radius={[4, 4, 0, 0]}
                    barSize={22}
                  />
                  <Bar
                    dataKey="available"
                    name={tPools('availableLabel')}
                    fill="#0d9488"
                    radius={[4, 4, 0, 0]}
                    barSize={22}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <Skeleton height="100%" borderRadius={10} />
            )}
          </div>
        )}
      </motion.section>

      {/* Right: Monthly Capacity vs Queued Demand Bar Chart */}
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24 }}
        className="xl:col-span-5 amanah-card-amber backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
              <Scale className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{tCap('eyebrow')}</span>
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {tCap('title', { month: monthLabel })}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigate(isReviewer ? 'committee-desk' : 'qard-hasan')}
            className="text-xs font-medium text-amber-800 dark:text-amber-300 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{isReviewer ? tCap('openDesk') : tCap('openQardHasans')}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="h-56 sm:h-64 w-full min-w-0">
          {chartMounted ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={capacityChartData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11, fill: axisFill }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={formatAxisCompact}
                  tick={{ fontSize: 11, fill: axisFill }}
                  axisLine={false}
                  tickLine={false}
                  width={44}
                />
                <Tooltip cursor={hoverCursor} content={<MoneyChartTooltip currency={currency} />} />
                <Bar dataKey="amount" name={monthLabel} radius={[6, 6, 0, 0]} barSize={32}>
                  {capacityChartData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <Skeleton height="100%" borderRadius={10} />
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
          <span
            className={`font-semibold ${
              shortfall > 0
                ? 'text-rose-700 dark:text-rose-300'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {shortfall > 0
              ? tCap('shortfallLabel', { amount: formatMoney(shortfall, currency) })
              : tCap('surplusLabel')}
          </span>
          {deferredCount > 0 && (
            <span className="text-amber-800 dark:text-amber-300 font-medium">
              {tCap('deferredNotice', { count: deferredCount })}
            </span>
          )}
        </div>
      </motion.section>
    </div>
  );
}

/**
 * Chart-first Qard Hasan Portfolio Visual Suite:
 * - Donut Chart 1: Loan Pipeline by Stage
 * - Donut Chart 2: Installment Repayment Health
 * - Horizontal Bar Charts: Settlement Channel / Source Mix & Urgency Distribution
 */
export function QardHasanPortfolioAnalyticsSection({
  portfolio,
  currency,
  loading,
}: {
  portfolio: QardHasanPortfolioStats;
  currency: FundConfig['currency'];
  loading: boolean;
}) {
  const t = useTranslations('Statistics.qardHasans');
  const tCap = useTranslations('Statistics.capacity');
  const tCharts = useTranslations('Statistics.charts');
  const { darkMode, theme } = useCoopSession();
  const isClassic = theme === 'classic';
  const chartMounted = useChartMounted();

  const axisFill = darkMode ? '#94a3b8' : isClassic ? '#5c6370' : '#475569';
  const gridStroke = darkMode ? 'rgba(148, 163, 184, 0.16)' : 'rgba(100, 116, 139, 0.16)';

  const stageMeta: Record<string, { label: string; color: string }> = {
    active: { label: t('stageActive'), color: '#059669' },
    repaid: { label: t('stageRepaid'), color: '#0d9488' },
    awaiting_disbursement: { label: t('stageAwaiting'), color: '#0ea5e9' },
    in_review: { label: t('stageInReview'), color: '#d97706' },
    deferred: { label: t('stageDeferred'), color: '#f97316' },
    declined: { label: t('stageDeclined'), color: '#e11d48' },
  };

  const stagePieData = portfolio.stages
    .filter((s) => s.count > 0)
    .map((s) => ({
      name: stageMeta[s.key]?.label || s.key,
      value: s.count,
      amount: s.amount,
      pct: s.sharePct,
      color: stageMeta[s.key]?.color || '#059669',
    }));

  const instTotal = portfolio.installmentHealth.totalCount;
  const instPieData = [
    {
      name: t('instPaid'),
      value: portfolio.installmentHealth.paidCount,
      amount: portfolio.installmentHealth.paidAmount,
      pct: safePct(portfolio.installmentHealth.paidCount, instTotal),
      color: '#059669',
    },
    {
      name: t('instScheduled'),
      value: portfolio.installmentHealth.scheduledCount,
      amount: portfolio.installmentHealth.scheduledAmount,
      pct: safePct(portfolio.installmentHealth.scheduledCount, instTotal),
      color: '#64748b',
    },
    {
      name: t('instVerifying'),
      value: portfolio.installmentHealth.inVerificationCount,
      amount: portfolio.installmentHealth.inVerificationAmount,
      pct: safePct(portfolio.installmentHealth.inVerificationCount, instTotal),
      color: '#d97706',
    },
    {
      name: t('instOverdue'),
      value: portfolio.installmentHealth.overdueCount,
      amount: portfolio.installmentHealth.overdueAmount,
      pct: safePct(portfolio.installmentHealth.overdueCount, instTotal),
      color: '#e11d48',
    },
  ].filter((d) => d.value > 0);

  const channelSourceData = [
    {
      name: t('centralChannel'),
      value: portfolio.settlementMix.centralAmount,
      color: '#059669',
    },
    {
      name: t('p2pChannel'),
      value: portfolio.settlementMix.p2pAmount,
      color: '#0ea5e9',
    },
    {
      name: t('sourceSavings'),
      value: portfolio.sourceAllocationTotals.fromMonthlySavings,
      color: '#10b981',
    },
    {
      name: t('sourceRefunds'),
      value: portfolio.sourceAllocationTotals.fromInstallmentRefunds,
      color: '#0d9488',
    },
    {
      name: t('sourceReserve'),
      value: portfolio.sourceAllocationTotals.fromCentralOwnFund,
      color: '#d97706',
    },
  ];

  const urgencyData = portfolio.urgencyMix.map((u) => ({
    name:
      u.level === 'emergency'
        ? tCap('urgencyEmergency')
        : u.level === 'high'
          ? tCap('urgencyHigh')
          : tCap('urgencyNormal'),
    count: u.count,
    amount: u.amount,
    pct: u.sharePct,
    color: u.level === 'emergency' ? '#e11d48' : u.level === 'high' ? '#d97706' : '#0ea5e9',
  }));

  if (loading) {
    return (
      <section className="amanah-card-slate border rounded-2xl p-5 sm:p-6 space-y-4">
        <Skeleton width={230} height={18} />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Skeleton height={230} borderRadius={12} />
          <Skeleton height={230} borderRadius={12} />
          <Skeleton height={230} borderRadius={12} />
        </div>
      </section>
    );
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="amanah-card-slate backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 space-y-5 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400">
            <HandCoins className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('eyebrow')}</span>
          </div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">{t('title')}</h3>
        </div>

        {/* Directive one-line summary */}
        {portfolio.totalRequests > 0 && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            <span>
              {t('avgQardHasan')}:{' '}
              <strong className="text-slate-900 dark:text-white">
                {formatMoney(portfolio.avgQardHasanAmount, currency)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {t('avgTenure')}:{' '}
              <strong className="text-slate-900 dark:text-white">
                {t('monthsUnit', { count: portfolio.avgTenureMonths })}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {t('activeBorrowers')}:{' '}
              <strong className="text-emerald-700 dark:text-emerald-400">
                {portfolio.activeCount}
              </strong>
            </span>
          </div>
        )}
      </div>

      {portfolio.totalRequests === 0 ? (
        <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800">
          {t('emptyQardHasans')}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-4 border-t border-slate-100 dark:border-slate-800 items-start">
          {/* Donut 1: Application Pipeline */}
          <div className="lg:col-span-4 space-y-2 min-w-0">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white text-center">
              {t('stageTitle')}
            </h4>
            <div className="relative h-56 w-full min-w-0">
              {chartMounted ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={stagePieData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={2}
                      stroke="none"
                    >
                      {stagePieData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip content={<CountChartTooltip currency={currency} />} />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <Skeleton height="100%" borderRadius={999} />
              )}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {portfolio.totalRequests}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {tCharts('totalQardHasans')}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {stagePieData.map((d) => (
                <span key={d.name} className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-xs shrink-0"
                    style={{ backgroundColor: d.color }}
                    aria-hidden="true"
                  />
                  <span>
                    {d.name}: <strong>{d.value}</strong>
                  </span>
                </span>
              ))}
            </div>
          </div>

          {/* Donut 2: Installment Repayment Health */}
          <div className="lg:col-span-4 space-y-2 min-w-0 lg:border-l lg:border-slate-100 lg:dark:border-slate-800 lg:pl-4">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white text-center">
              {t('installmentTitle')}
            </h4>
            <div className="relative h-56 w-full min-w-0">
              {instPieData.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                  —
                </div>
              ) : chartMounted ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={instPieData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={2}
                      stroke="none"
                    >
                      {instPieData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip content={<CountChartTooltip currency={currency} />} />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <Skeleton height="100%" borderRadius={999} />
              )}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {portfolio.installmentHealth.onTimePaidPct}%
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {tCharts('settledLabel')}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {instPieData.map((d) => (
                <span key={d.name} className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-xs shrink-0"
                    style={{ backgroundColor: d.color }}
                    aria-hidden="true"
                  />
                  <span>
                    {d.name}: <strong>{d.value}</strong>
                  </span>
                </span>
              ))}
            </div>
          </div>

          {/* Horizontal Bar: Channel, Source Split & Urgency */}
          <div className="lg:col-span-4 space-y-4 min-w-0 lg:border-l lg:border-slate-100 lg:dark:border-slate-800 lg:pl-4">
            <div className="space-y-1.5">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                {t('settlementTitle')} · {t('sourceMixTitle')}
              </h4>
              <div className="h-44 w-full min-w-0">
                {chartMounted ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={channelSourceData}
                      layout="vertical"
                      margin={{ top: 4, right: 12, left: 4, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={gridStroke} />
                      <XAxis
                        type="number"
                        tickFormatter={formatAxisCompact}
                        tick={{ fontSize: 10, fill: axisFill }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        tick={{ fontSize: 11, fill: axisFill }}
                        axisLine={false}
                        tickLine={false}
                        width={92}
                      />
                      <Tooltip content={<MoneyChartTooltip currency={currency} />} />
                      <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={14}>
                        {channelSourceData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <Skeleton height="100%" borderRadius={10} />
                )}
              </div>
            </div>

            <div className="space-y-1.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t('urgencyTitle')}
              </h4>
              <div className="h-28 w-full min-w-0">
                {chartMounted ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={urgencyData} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 11, fill: axisFill }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 10, fill: axisFill }}
                        axisLine={false}
                        tickLine={false}
                        width={26}
                      />
                      <Tooltip content={<CountChartTooltip currency={currency} />} />
                      <Bar dataKey="count" radius={[4, 4, 0, 0]} barSize={28}>
                        {urgencyData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <Skeleton height="100%" borderRadius={10} />
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </motion.section>
  );
}

/**
 * Chart-first Cooperative Collection vs Target & Member Clearance Donut Chart
 */
export function CollectionAndClearanceSection({
  stats,
  monthLabel,
  currency,
  loading,
  onSubmitSavings,
}: {
  stats: CollectionClearanceStats;
  monthLabel: string;
  currency: FundConfig['currency'];
  loading: boolean;
  onSubmitSavings?: () => void;
}) {
  const t = useTranslations('Statistics.collection');
  const tCharts = useTranslations('Statistics.charts');
  const { darkMode, theme } = useCoopSession();
  const isClassic = theme === 'classic';
  const primaryBar = isClassic ? '#f85606' : '#059669';
  const axisFill = darkMode ? '#94a3b8' : isClassic ? '#5c6370' : '#475569';
  const gridStroke = darkMode ? 'rgba(148, 163, 184, 0.16)' : 'rgba(100, 116, 139, 0.16)';
  const chartMounted = useChartMounted();

  const clearancePieData = [
    {
      name: t('cleared'),
      value: stats.clearedCount,
      pct: stats.clearedPct,
      color: '#059669',
    },
    {
      name: t('pending'),
      value: stats.pendingCount,
      pct: stats.pendingPct,
      color: '#d97706',
    },
    {
      name: t('due'),
      value: stats.dueCount,
      pct: stats.duePct,
      color: '#e11d48',
    },
  ].filter((d) => d.value > 0);

  if (loading) {
    return (
      <section className="amanah-card-teal border rounded-2xl p-5 sm:p-6 space-y-4">
        <Skeleton width={240} height={18} />
        <Skeleton height={240} borderRadius={10} />
      </section>
    );
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="amanah-card-teal backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400">
            <Target className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('eyebrow')}</span>
          </div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">{t('title')}</h3>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
          <span>
            {t('avgAttainment')}:{' '}
            <strong className="text-teal-700 dark:text-teal-300">{stats.avgAttainmentPct}%</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {t('monthsMet', {
              met: stats.monthsMetTargetCount,
              total: stats.monthlyTargetPoints.length,
            })}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 pt-4 border-t border-slate-100 dark:border-slate-800 items-center">
        <div className="xl:col-span-8 min-w-0">
          {stats.monthlyTargetPoints.length === 0 ? (
            <div className="h-60 flex flex-col items-center justify-center text-center gap-3 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl px-4">
              <p className="text-sm text-slate-500 dark:text-slate-400">{t('noCollectionData')}</p>
              {onSubmitSavings && (
                <button
                  type="button"
                  onClick={onSubmitSavings}
                  className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>{t('openSavings')}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          ) : (
            <div className="h-60 sm:h-68 w-full min-w-0">
              {chartMounted ? (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={stats.monthlyTargetPoints}
                    margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
                    <XAxis
                      dataKey="monthLabel"
                      tick={{ fontSize: 12, fill: axisFill }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tickFormatter={formatAxisCompact}
                      tick={{ fontSize: 12, fill: axisFill }}
                      axisLine={false}
                      tickLine={false}
                      width={46}
                    />
                    <Tooltip content={<MoneyChartTooltip currency={currency} />} />
                    <Legend
                      wrapperStyle={{
                        fontSize: '12px',
                        paddingTop: '8px',
                        color: darkMode ? '#cbd5e1' : '#334155',
                      }}
                    />
                    <Bar
                      dataKey="collected"
                      name={t('seriesCollected')}
                      fill={primaryBar}
                      radius={[4, 4, 0, 0]}
                      barSize={26}
                    />
                    <Line
                      type="monotone"
                      dataKey="target"
                      name={t('seriesTarget')}
                      stroke="#0f766e"
                      strokeWidth={2}
                      strokeDasharray="5 4"
                      dot={{ r: 3, fill: '#0f766e' }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              ) : (
                <Skeleton height="100%" borderRadius={10} />
              )}
            </div>
          )}
        </div>

        {/* Right: Member Clearance Donut Chart */}
        <div className="xl:col-span-4 space-y-2 xl:border-l xl:border-slate-100 xl:dark:border-slate-800 xl:pl-6 min-w-0">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-white text-center">
            {t('clearanceTitle', { month: monthLabel })}
          </h4>
          <div className="relative h-52 w-full min-w-0">
            {clearancePieData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                {t('membersUnit', { count: 0 })}
              </div>
            ) : chartMounted ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={clearancePieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={76}
                    paddingAngle={2}
                    stroke="none"
                  >
                    {clearancePieData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip content={<CountChartTooltip />} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <Skeleton height="100%" borderRadius={999} />
            )}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {stats.clearedCount}/{stats.totalMembers}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {tCharts('clearedLabel')}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
            <span className="text-emerald-700 dark:text-emerald-400">
              {t('cleared')}: <strong>{stats.clearedCount}</strong>
            </span>
            <span className="text-amber-700 dark:text-amber-400">
              {t('pending')}: <strong>{stats.pendingCount}</strong>
            </span>
            <span className="text-rose-700 dark:text-rose-400">
              {t('due')}: <strong>{stats.dueCount}</strong>
            </span>
          </div>
        </div>
      </div>
    </motion.section>
  );
}

/**
 * Chart-first Member Distribution & Personal Benchmark Comparison Graphs
 */
export function MembersAnalyticsChartSection({
  entries,
  stats,
  currency,
  isAdmin,
  loading,
  onOpenLeaderboardTab,
  onOpenMyAmanah,
}: {
  entries: LeaderboardEntry[];
  stats: ExecutiveStats;
  currency: FundConfig['currency'];
  isAdmin: boolean;
  loading: boolean;
  onOpenLeaderboardTab?: () => void;
  onOpenMyAmanah?: () => void;
}) {
  const tCharts = useTranslations('Statistics.charts');
  const tBench = useTranslations('Statistics.benchmark');
  const { darkMode, theme } = useCoopSession();
  const isClassic = theme === 'classic';
  const [mode, setMode] = useState<'savings' | 'consistency'>('savings');
  const chartMounted = useChartMounted();

  const axisFill = darkMode ? '#94a3b8' : isClassic ? '#5c6370' : '#475569';
  const gridStroke = darkMode ? 'rgba(148, 163, 184, 0.16)' : 'rgba(100, 116, 139, 0.16)';

  const topData = useMemo(() => {
    const sorted = [...entries].sort((a, b) =>
      mode === 'savings'
        ? b.totalSaved - a.totalSaved
        : b.consistencyScore - a.consistencyScore || b.currentStreakMonths - a.currentStreakMonths
    );
    return sorted.slice(0, 8).map((e) => ({
      name: e.memberCode || e.memberName.split(' ')[0],
      fullName: e.memberName,
      value: mode === 'savings' ? e.totalSaved : e.consistencyScore,
      isSelf: e.isSelf,
    }));
  }, [entries, mode]);

  const hasMembers = entries.some((e) => e.totalSaved > 0 || e.consistencyScore > 0);
  const standing = stats.personalStanding;

  const benchmarkSavingsData = standing
    ? [
        {
          name: tCharts('savingsCompare'),
          you: standing.totalSaved,
          avg: stats.avgMemberSavings,
        },
      ]
    : [];

  const benchmarkConsistencyData = standing
    ? [
        {
          name: tCharts('consistencyCompare'),
          you: standing.consistencyScore,
          avg: stats.avgConsistencyPct,
        },
      ]
    : [];

  if (loading) {
    return (
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 amanah-card-amber border rounded-2xl p-5">
          <Skeleton height={240} borderRadius={12} />
        </div>
        <div className="xl:col-span-5 amanah-card-sky border rounded-2xl p-5">
          <Skeleton height={240} borderRadius={12} />
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className={`${
          !isAdmin && standing ? 'xl:col-span-7' : 'xl:col-span-12'
        } amanah-card-amber backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
              <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{tCharts('topEyebrow')}</span>
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {tCharts('topTitle')}
            </h3>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center p-1 rounded-xl bg-slate-100/90 dark:bg-[#01141C]/90 border border-slate-200/75 dark:border-[#123342]/90">
              {(
                [
                  { id: 'savings', label: tCharts('modeSavings') },
                  { id: 'consistency', label: tCharts('modeConsistency') },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    mode === opt.id
                      ? 'bg-white dark:bg-[#052735] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {onOpenLeaderboardTab && (
              <button
                type="button"
                onClick={onOpenLeaderboardTab}
                className="text-xs font-medium text-amber-800 dark:text-amber-300 hover:underline whitespace-nowrap cursor-pointer"
              >
                {tCharts('viewLeaderboard')} →
              </button>
            )}
          </div>
        </div>

        {!hasMembers ? (
          <div className="h-56 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl px-4 text-center">
            {tCharts('noMembersData')}
          </div>
        ) : (
          <div className="h-60 sm:h-64 w-full min-w-0">
            {chartMounted ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: axisFill }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) => (mode === 'savings' ? formatAxisCompact(v) : `${v}%`)}
                    domain={mode === 'consistency' ? [0, 100] : [0, 'auto']}
                    tick={{ fontSize: 11, fill: axisFill }}
                    axisLine={false}
                    tickLine={false}
                    width={46}
                  />
                  <Tooltip
                    formatter={(val) =>
                      mode === 'savings'
                        ? [formatMoney(Number(val || 0), currency), tCharts('modeSavings')]
                        : [`${Number(val || 0)}%`, tCharts('modeConsistency')]
                    }
                    labelFormatter={(_, payload) =>
                      payload?.[0]?.payload?.fullName || ''
                    }
                    contentStyle={{
                      backgroundColor: darkMode ? '#021923' : '#ffffff',
                      borderColor: darkMode ? '#163948' : '#e2e8f0',
                      borderRadius: '12px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="value"
                    radius={[5, 5, 0, 0]}
                    barSize={26}
                  >
                    {topData.map((entry) => (
                      <Cell
                        key={entry.name}
                        fill={
                          entry.isSelf
                            ? isClassic
                              ? '#f85606'
                              : '#059669'
                            : '#d97706'
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <Skeleton height="100%" borderRadius={10} />
            )}
          </div>
        )}
      </motion.section>

      {!isAdmin && standing && (
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24 }}
          className="xl:col-span-5 amanah-card-sky backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-medium text-sky-700 dark:text-sky-400">
                <UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{tBench('eyebrow')}</span>
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {tBench('title')}
              </h3>
            </div>
            {onOpenMyAmanah && (
              <button
                type="button"
                onClick={onOpenMyAmanah}
                className="text-xs font-medium text-sky-700 dark:text-sky-300 hover:underline whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1"
              >
                <span>{tBench('openMyAmanah')}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 h-52 min-w-0">
            <div className="min-w-0 h-full">
              {chartMounted ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={benchmarkSavingsData}
                    margin={{ top: 10, right: 4, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 10, fill: axisFill }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tickFormatter={formatAxisCompact}
                      tick={{ fontSize: 10, fill: axisFill }}
                      axisLine={false}
                      tickLine={false}
                      width={38}
                    />
                    <Tooltip content={<MoneyChartTooltip currency={currency} />} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar
                      dataKey="you"
                      name={tCharts('benchmarkYour')}
                      fill="#059669"
                      radius={[4, 4, 0, 0]}
                      barSize={26}
                    />
                    <Bar
                      dataKey="avg"
                      name={tCharts('benchmarkAvg')}
                      fill="#64748b"
                      radius={[4, 4, 0, 0]}
                      barSize={26}
                    />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <Skeleton height="100%" borderRadius={10} />
              )}
            </div>

            <div className="min-w-0 h-full">
              {chartMounted ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={benchmarkConsistencyData}
                    margin={{ top: 10, right: 4, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 10, fill: axisFill }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tickFormatter={(v) => `${v}%`}
                      tick={{ fontSize: 10, fill: axisFill }}
                      axisLine={false}
                      tickLine={false}
                      width={34}
                    />
                    <Tooltip
                      formatter={(val, name) => [`${Number(val || 0)}%`, String(name || '')]}
                      contentStyle={{
                        backgroundColor: darkMode ? '#021923' : '#ffffff',
                        borderColor: darkMode ? '#163948' : '#e2e8f0',
                        borderRadius: '12px',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar
                      dataKey="you"
                      name={tCharts('benchmarkYour')}
                      fill="#0ea5e9"
                      radius={[4, 4, 0, 0]}
                      barSize={26}
                    />
                    <Bar
                      dataKey="avg"
                      name={tCharts('benchmarkAvg')}
                      fill="#64748b"
                      radius={[4, 4, 0, 0]}
                      barSize={26}
                    />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <Skeleton height="100%" borderRadius={10} />
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
            <span>
              {tBench('rankOf', { rank: standing.rank, total: standing.totalMembers })}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {tBench('poolShare')}: <strong>{standing.poolSharePct}%</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {tBench('streakMonths', { count: standing.currentStreakMonths })}
            </span>
          </div>
        </motion.section>
      )}
    </div>
  );
}
