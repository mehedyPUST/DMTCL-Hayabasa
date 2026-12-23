'use client';

import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Target } from 'lucide-react';
import Skeleton from 'react-loading-skeleton';
import { useTranslations } from 'next-intl';
import { useCoopSession } from '../layout/AppProviders.tsx';
import type { Contribution, DashboardOverview, FundConfig } from '../../types/cooperative.ts';
import { resolveMonthlyContributionTarget } from '../../utils/contributionSchedule.ts';
import {
  formatBillingMonth,
  formatMoney,
  getDhakaCurrentYearMonth,
  round2,
} from '../../utils/format.ts';
import {
  isContributionOnOrAfterProjectStart,
  resolveProjectStartDate,
} from '../../utils/projectDates.ts';

interface CollectionGoalChartProps {
  contributions: Contribution[];
  config: FundConfig | null;
  treasury: DashboardOverview['treasury'] | null;
  loading?: boolean;
}

interface MonthlyGoalPoint {
  month: string;
  monthLabel: string;
  approvedCollected: number;
  pendingReview: number;
  targetGoal: number;
  cumulativeCollected: number;
  cumulativeTarget: number;
  attainmentPct: number;
}

interface GoalTooltipProps {
  active?: boolean;
  label?: string;
  currency: FundConfig['currency'];
  formatGoalPct: (pct: number) => string;
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
    payload?: MonthlyGoalPoint;
  }>;
}

function CollectionGoalTooltip({ active, payload, label, currency, formatGoalPct }: GoalTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;

  return (
    <div className="bg-white/94 dark:bg-slate-900/94 backdrop-blur-xl border border-slate-200/85 dark:border-slate-700/85 ring-1 ring-inset ring-white/75 dark:ring-white/10 rounded-xl px-3.5 py-2.5 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.2)] text-xs space-y-1.5">
      <div className="flex items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-1">
        <span className="font-semibold text-slate-900 dark:text-white">{label}</span>
        {point && (
          <span
            className={`font-mono tabular-nums font-semibold ${
              point.attainmentPct >= 100
                ? 'text-emerald-700 dark:text-emerald-400'
                : point.attainmentPct >= 60
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-rose-700 dark:text-rose-400'
            }`}
          >
            {formatGoalPct(point.attainmentPct)}
          </span>
        )}
      </div>
      <div className="space-y-1">
        {payload.map((entry) => (
          <div key={entry.name} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <span
                className="w-2 h-2 rounded-xs shrink-0"
                style={{ backgroundColor: entry.color || '#059669' }}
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

function formatAxisCompact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${Math.round(value / 1_000)}k`;
  return String(value);
}

function getRecentMonthKeys(count: number, anchorMonthKey?: string): string[] {
  const dhakaNow = getDhakaCurrentYearMonth();
  let year = dhakaNow.year;
  let month = dhakaNow.month;
  if (anchorMonthKey && /^\d{4}-\d{2}$/.test(anchorMonthKey)) {
    const [y, m] = anchorMonthKey.split('-').map(Number);
    if (y && m) {
      year = y;
      month = m;
    }
  }
  const result: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    result.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return result;
}

export function CollectionGoalChart({
  contributions,
  config,
  treasury,
  loading = false,
}: CollectionGoalChartProps) {
  const t = useTranslations('Charts');
  const { darkMode, theme } = useCoopSession();
  const isClassic = theme === 'classic';
  const primaryBar = isClassic ? '#f85606' : '#059669';
  const primaryStroke = isClassic ? '#e04800' : '#059669';
  const ccy = config?.currency || 'BDT';
  const [range, setRange] = useState<'6m' | '12m' | 'all'>('6m');
  const [mode, setMode] = useState<'monthly' | 'cumulative'>('monthly');
  const [chartMounted, setChartMounted] = useState(false);

  useEffect(() => {
    setChartMounted(true);
  }, []);
  const axisFill = darkMode ? '#94a3b8' : isClassic ? '#5c6370' : '#475569';
  const gridStroke = darkMode ? 'rgba(148, 163, 184, 0.16)' : 'rgba(100, 116, 139, 0.16)';
  const hoverCursor = {
    fill: darkMode
      ? 'rgba(148, 163, 184, 0.12)'
      : isClassic
        ? 'rgba(248, 86, 6, 0.05)'
        : 'rgba(15, 23, 42, 0.05)',
  };

  const contributingMemberCount = treasury
    ? Math.max(0, treasury.contributingMembersCount)
    : 1;
  const monthlyTarget = useMemo(() => {
    if (treasury && treasury.thisMonthContributionTarget >= 0) {
      return round2(treasury.thisMonthContributionTarget);
    }
    const perMember = resolveMonthlyContributionTarget(config, treasury?.thisMonthKey);
    return round2(perMember * contributingMemberCount);
  }, [treasury, config, contributingMemberCount]);

  const series = useMemo<MonthlyGoalPoint[]>(() => {
    const effectiveStartDate = resolveProjectStartDate(config);
    const effectiveStartYm = effectiveStartDate.slice(0, 7);
    const bucketMap = new Map<string, { approved: number; pending: number }>();

    const seedCount = range === '12m' ? 12 : 6;
    const seedMonths = getRecentMonthKeys(seedCount, treasury?.thisMonthKey).filter(
      (ym) => ym >= effectiveStartYm
    );
    seedMonths.forEach((ym) => {
      bucketMap.set(ym, { approved: 0, pending: 0 });
    });

    contributions.forEach((c) => {
      if (c.status !== 'approved' && c.status !== 'pending') return;
      if (!isContributionOnOrAfterProjectStart(c, effectiveStartDate)) return;
      const ym = c.billingMonth || c.submittedAt.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym)) return;
      if (!bucketMap.has(ym)) {
        bucketMap.set(ym, { approved: 0, pending: 0 });
      }
      const b = bucketMap.get(ym)!;
      if (c.status === 'approved') {
        b.approved = round2(b.approved + c.amount);
      } else {
        b.pending = round2(b.pending + c.amount);
      }
    });

    const sortedMonths = Array.from(bucketMap.keys()).sort((a, b) => a.localeCompare(b));
    let runningCollected = 0;
    let runningTarget = 0;

    return sortedMonths.map((month) => {
      const b = bucketMap.get(month)!;
      const monthTargetGoal =
        month < effectiveStartYm
          ? 0
          : round2(resolveMonthlyContributionTarget(config, month) * contributingMemberCount);
      runningCollected = round2(runningCollected + b.approved);
      runningTarget = round2(runningTarget + monthTargetGoal);
      const attainmentPct =
        monthTargetGoal > 0 ? Math.round((b.approved / monthTargetGoal) * 100) : 0;

      return {
        month,
        monthLabel: formatBillingMonth(month),
        approvedCollected: round2(b.approved),
        pendingReview: round2(b.pending),
        targetGoal: monthTargetGoal,
        cumulativeCollected: runningCollected,
        cumulativeTarget: runningTarget,
        attainmentPct,
      };
    });
  }, [contributions, config, contributingMemberCount, treasury?.thisMonthKey, range]);

  const visibleSeries = useMemo(() => {
    if (range === '6m') return series.slice(-6);
    if (range === '12m') return series.slice(-12);
    return series;
  }, [series, range]);

  const summary = useMemo(() => {
    const windowCollected = round2(visibleSeries.reduce((s, p) => s + p.approvedCollected, 0));
    const windowPending = round2(visibleSeries.reduce((s, p) => s + p.pendingReview, 0));
    const windowTarget = round2(visibleSeries.reduce((s, p) => s + p.targetGoal, 0));
    const windowAttainmentPct =
      windowTarget > 0 ? Math.round((windowCollected / windowTarget) * 100) : 0;

    const activeMonthKey = treasury?.thisMonthKey || getDhakaCurrentYearMonth().monthKey;
    const currentMonthCollected = round2(
      treasury?.thisMonthContributionCollected ??
        series.find((p) => p.month === activeMonthKey)?.approvedCollected ??
        0
    );
    const currentMonthPct =
      monthlyTarget > 0 ? Math.round((currentMonthCollected / monthlyTarget) * 100) : 0;

    const monthsMetCount = visibleSeries.filter(
      (p) => p.targetGoal > 0 && p.approvedCollected >= p.targetGoal
    ).length;

    return {
      windowCollected,
      windowPending,
      windowTarget,
      windowAttainmentPct,
      currentMonthCollected,
      currentMonthPct,
      monthsMetCount,
    };
  }, [visibleSeries, series, treasury?.thisMonthContributionCollected, treasury?.thisMonthKey, monthlyTarget]);

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      aria-label={t('collectionGoalAria')}
      className="amanah-card-teal backdrop-blur-xl border border-teal-200/85 dark:border-teal-800/60 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] flex flex-col justify-between gap-5 transition-all duration-200"
    >
      {/* Header & Controls */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-teal-500/10 text-teal-600 dark:text-teal-400">
                <Target className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </span>
              <span>{t('collectionAnalyticsBadge')}</span>
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {t('collectionAnalyticsTitle')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {t('goalPerMonth', { amount: formatMoney(monthlyTarget, ccy) })}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label={t('comparisonModeAria')}
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-teal-50/75 dark:bg-teal-950/35 border border-teal-200/70 dark:border-teal-800/55"
            >
              {(
                [
                  { id: 'monthly', label: t('modeMonthly') },
                  { id: 'cumulative', label: t('modeCumulative') },
                ] as const
              ).map((tab) => {
                const active = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMode(tab.id)}
                    className={`relative px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="mgr-collection-mode-pill"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-xs ring-1 ring-teal-500/20"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label={t('chartRangeAria')}
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-teal-50/75 dark:bg-teal-950/35 border border-teal-200/70 dark:border-teal-800/55"
            >
              {(
                [
                  { id: '6m', label: t('range6m') },
                  { id: '12m', label: t('range12m') },
                  { id: 'all', label: t('rangeAll') },
                ] as const
              ).map((r) => {
                const active = range === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setRange(r.id)}
                    className={`relative px-2 py-1 rounded-lg text-xs font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="mgr-collection-range-pill"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-xs ring-1 ring-teal-500/20"
                      />
                    )}
                    <span className="relative z-10">{r.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Summary Metrics Strip */}
        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="space-y-1.5">
                <Skeleton width="70%" height={11} />
                <Skeleton width="80%" height={20} />
                <Skeleton width="55%" height={10} />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('currentMonthProgress')}
              </div>
              <div className="mt-0.5 text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatMoney(summary.currentMonthCollected, ccy)}
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {t('percentOfTarget', { pct: summary.currentMonthPct })}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('monthlyGoalTarget')}
              </div>
              <div className="mt-0.5 text-sm sm:text-base font-bold font-mono tabular-nums text-teal-700 dark:text-teal-400">
                {formatMoney(monthlyTarget, ccy)}
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {t('membersCleared', {
                  cleared: treasury?.thisMonthClearanceClearedMembers ?? 0,
                  total:
                    treasury?.thisMonthClearanceTotalMembers ??
                    treasury?.contributingMembersCount ??
                    0,
                })}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('periodGoalAttainment')}
              </div>
              <div className="mt-0.5 text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {summary.windowAttainmentPct}%
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {t('monthsMet', { met: summary.monthsMetCount, total: visibleSeries.length })}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('pendingInPeriod')}
              </div>
              <div className="mt-0.5 text-sm sm:text-base font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                {formatMoney(summary.windowPending, ccy)}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('awaitingManagerCheck')}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Recharts Canvas */}
      {loading ? (
        <Skeleton height={270} borderRadius={10} />
      ) : (
        <div className="h-72 w-full min-w-0">
          {chartMounted ? (
            <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={visibleSeries}
              margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id="mgrCollectedAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={primaryStroke} stopOpacity={0.22} />
                  <stop offset="95%" stopColor={primaryStroke} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke={gridStroke}
              />
              <XAxis
                dataKey="monthLabel"
                tick={{ fontSize: 11, fill: axisFill }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={formatAxisCompact}
                tick={{ fontSize: 11, fill: axisFill }}
                axisLine={false}
                tickLine={false}
                width={46}
              />
              <Tooltip
                cursor={hoverCursor}
                content={
                  <CollectionGoalTooltip
                    currency={ccy}
                    formatGoalPct={(pct) => t('percentOfGoal', { pct })}
                  />
                }
              />
              <Legend
                wrapperStyle={{
                  fontSize: '12px',
                  paddingTop: '8px',
                  color: darkMode ? '#cbd5e1' : '#334155',
                }}
              />

              {mode === 'monthly' ? (
                <>
                  <Bar
                    dataKey="approvedCollected"
                    name={t('seriesApprovedCollected')}
                    stackId="collection"
                    fill={primaryBar}
                    radius={[0, 0, 0, 0]}
                    barSize={24}
                  />
                  <Bar
                    dataKey="pendingReview"
                    name={t('seriesPendingVerification')}
                    stackId="collection"
                    fill="#f59e0b"
                    radius={[4, 4, 0, 0]}
                    barSize={24}
                  />
                  <Line
                    type="monotone"
                    dataKey="targetGoal"
                    name={t('seriesCooperativeTargetGoal')}
                    stroke="#0f766e"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    dot={false}
                  />
                  <ReferenceLine
                    y={monthlyTarget}
                    stroke="#0f766e"
                    strokeOpacity={0.35}
                    strokeDasharray="3 3"
                  />
                </>
              ) : (
                <>
                  <Area
                    type="monotone"
                    dataKey="cumulativeCollected"
                    name={t('seriesCumulativeCollected')}
                    stroke={primaryStroke}
                    strokeWidth={2.25}
                    fill="url(#mgrCollectedAreaGrad)"
                  />
                  <Line
                    type="monotone"
                    dataKey="cumulativeTarget"
                    name={t('seriesCumulativeTargetGoal')}
                    stroke="#0f766e"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    dot={{ r: 3, fill: '#0f766e' }}
                  />
                </>
              )}
            </ComposedChart>
          </ResponsiveContainer>
          ) : (
            <Skeleton height="100%" borderRadius={10} />
          )}
        </div>
      )}
    </motion.section>
  );
}
