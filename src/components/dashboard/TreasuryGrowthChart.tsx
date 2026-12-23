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
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, TrendingUp } from 'lucide-react';
import Skeleton from 'react-loading-skeleton';
import { useTranslations } from 'next-intl';
import { useCoopSession } from '../layout/AppProviders.tsx';
import type {
  Contribution,
  FundConfig,
  LoanRequest,
  MonthlyCashflowPoint,
} from '../../types/cooperative.ts';
import {
  formatBillingMonth,
  formatMoney,
  getDhakaCurrentYearMonth,
  round2,
} from '../../utils/format.ts';
import {
  isContributionOnOrAfterProjectStart,
  isIsoRecordOnOrAfterProjectStart,
  isLoanOnOrAfterProjectStart,
  resolveProjectStartDate,
} from '../../utils/projectDates.ts';

interface TreasuryGrowthChartProps {
  contributions: Contribution[];
  loans: LoanRequest[];
  monthlySeries: MonthlyCashflowPoint[];
  currency: FundConfig['currency'];
  currentUserId: string;
  isReviewer?: boolean;
  centralBalance: number;
  projectStartDate?: string;
  loading?: boolean;
  onSubmitContribution?: () => void;
}

interface TreasuryPoint {
  month: string;
  monthLabel: string;
  approvedContributions: number;
  pendingContributions: number;
  myContributions: number;
  disbursed: number;
  repaid: number;
  cumulativePool: number;
  treasuryBalance: number;
}

interface CustomTooltipProps {
  active?: boolean;
  label?: string;
  currency: FundConfig['currency'];
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
  }>;
}

function TreasuryChartTooltip({ active, payload, label, currency }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="bg-white/94 dark:bg-[#021923]/96 backdrop-blur-xl border border-slate-200/85 dark:border-[#163948] rounded-xl px-3.5 py-2.5 shadow-lg text-xs space-y-1.5">
      <div className="font-semibold text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-800 pb-1">
        {label}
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
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}k`;
  return String(value);
}

export function TreasuryGrowthChart({
  contributions,
  loans,
  monthlySeries,
  currency,
  currentUserId,
  isReviewer = true,
  centralBalance,
  projectStartDate,
  loading = false,
  onSubmitContribution,
}: TreasuryGrowthChartProps) {
  const t = useTranslations('Charts');
  const { darkMode, theme } = useCoopSession();
  const isClassic = theme === 'classic';
  const primaryStroke = isClassic ? '#e04800' : '#059669';
  const primaryBar = isClassic ? '#f85606' : '#10b981';
  const [viewMode, setViewMode] = useState<'combined' | 'contributions' | 'treasury'>('combined');
  const [range, setRange] = useState<'6m' | '12m' | 'all'>('12m');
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

  const fullSeries = useMemo<TreasuryPoint[]>(() => {
    const effectiveStartDate = resolveProjectStartDate({ projectStartDate });
    const effectiveStartYm = effectiveStartDate.slice(0, 7);

    const buckets = new Map<
      string,
      {
        approvedContributions: number;
        pendingContributions: number;
        myContributions: number;
        loanOutflow: number;
        repaid: number;
      }
    >();

    const ensureBucket = (ym: string) => {
      if (!buckets.has(ym)) {
        buckets.set(ym, {
          approvedContributions: 0,
          pendingContributions: 0,
          myContributions: 0,
          loanOutflow: 0,
          repaid: 0,
        });
      }
      return buckets.get(ym)!;
    };

    monthlySeries.forEach((pt) => {
      if (pt.month < effectiveStartYm) return;
      const b = ensureBucket(pt.month);
      b.approvedContributions = pt.contributions;
      b.loanOutflow = pt.disbursed;
      b.repaid = pt.repaid;
    });

    if (contributions.length > 0) {
      const canRebuildCoopContributions = isReviewer || monthlySeries.length === 0;
      buckets.forEach((b) => {
        if (canRebuildCoopContributions) {
          b.approvedContributions = 0;
        }
        b.pendingContributions = 0;
        b.myContributions = 0;
      });
      contributions.forEach((c) => {
        if (!isContributionOnOrAfterProjectStart(c, effectiveStartDate)) return;
        const ym = c.billingMonth || c.submittedAt.slice(0, 7);
        const b = ensureBucket(ym);
        if (c.status === 'approved') {
          if (canRebuildCoopContributions) {
            b.approvedContributions = round2(b.approvedContributions + c.amount);
          }
          if (c.userId === currentUserId) {
            b.myContributions = round2(b.myContributions + c.amount);
          }
        } else if (c.status === 'pending') {
          b.pendingContributions = round2(b.pendingContributions + c.amount);
        }
      });
    }

    if (loans.length > 0) {
      buckets.forEach((b) => {
        b.loanOutflow = 0;
        b.repaid = 0;
      });
      loans.forEach((l) => {
        if (
          (l.status === 'active' || l.status === 'repaid') &&
          isLoanOnOrAfterProjectStart(l, effectiveStartDate)
        ) {
          const ym = (l.disbursedAt || l.approvedAt || l.requestedAt).slice(0, 7);
          const b = ensureBucket(ym);
          b.loanOutflow = round2(b.loanOutflow + l.amount);
        }
        l.installments.forEach((inst) => {
          if (
            inst.status === 'paid' &&
            inst.paidAt &&
            isIsoRecordOnOrAfterProjectStart(inst.paidAt, effectiveStartDate)
          ) {
            const b = ensureBucket(inst.paidAt.slice(0, 7));
            b.repaid = round2(b.repaid + inst.paidAmount);
          }
        });
      });
    }

    const sortedMonths = Array.from(buckets.keys()).sort((a, b) => a.localeCompare(b));
    let runningPool = 0;
    let runningTreasury = 0;

    return sortedMonths.map((month) => {
      const b = buckets.get(month)!;
      runningPool = round2(runningPool + b.approvedContributions);
      runningTreasury = round2(runningTreasury + b.approvedContributions - b.loanOutflow + b.repaid);

      return {
        month,
        monthLabel: formatBillingMonth(month),
        approvedContributions: round2(b.approvedContributions),
        pendingContributions: round2(b.pendingContributions),
        myContributions: round2(b.myContributions),
        disbursed: round2(b.loanOutflow),
        repaid: round2(b.repaid),
        cumulativePool: runningPool,
        treasuryBalance: runningTreasury,
      };
    });
  }, [contributions, loans, monthlySeries, currentUserId, isReviewer, projectStartDate]);

  const visibleSeries = useMemo(() => {
    if (range === '6m') return fullSeries.slice(-6);
    if (range === '12m') return fullSeries.slice(-12);
    return fullSeries;
  }, [fullSeries, range]);

  const metrics = useMemo(() => {
    const { monthKey: currentMonthKey } = getDhakaCurrentYearMonth();
    const upToCurrent = fullSeries.filter((pt) => pt.month <= currentMonthKey);
    const activeSeries = upToCurrent.length > 0 ? upToCurrent : fullSeries;
    const latestActive = activeSeries[activeSeries.length - 1];
    const previousActive =
      activeSeries.length > 1 ? activeSeries[activeSeries.length - 2] : undefined;

    const endPoint = fullSeries[fullSeries.length - 1];
    const prevEndPoint = fullSeries.length > 1 ? fullSeries[fullSeries.length - 2] : undefined;

    const latestMonthContrib = latestActive?.approvedContributions ?? 0;
    const prevMonthContrib = previousActive?.approvedContributions ?? 0;

    let contribDeltaPct: number | null = null;
    if (previousActive && prevMonthContrib > 0) {
      contribDeltaPct = Math.round(((latestMonthContrib - prevMonthContrib) / prevMonthContrib) * 100);
    }

    const totalPool = endPoint?.cumulativePool ?? 0;
    const latestTreasury = endPoint ? endPoint.treasuryBalance : centralBalance;
    const prevTreasury = prevEndPoint?.treasuryBalance ?? 0;
    const treasuryGrowthDelta = round2(latestTreasury - prevTreasury);
    const memberTotal = round2(fullSeries.reduce((sum, pt) => sum + pt.myContributions, 0));

    return {
      latestMonthLabel: latestActive?.monthLabel || t('currentFallback'),
      latestMonthContrib,
      contribDeltaPct,
      totalPool,
      latestTreasury,
      treasuryGrowthDelta,
      memberTotal,
    };
  }, [fullSeries, centralBalance, t]);

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="amanah-card-emerald backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 space-y-4 sm:space-y-5 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] transition-all duration-200"
    >
      {/* Header & Interactive Chart Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <TrendingUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            </span>
            <span>{t('treasuryAnalyticsBadge')}</span>
          </div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            {t('treasuryAnalyticsTitle')}
          </h3>
        </div>

        <div className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar max-w-full pb-0.5 shrink-0">
          <div
            role="group"
            aria-label={t('datasetViewAria')}
            className="flex items-center gap-1 p-1 bg-slate-100/90 dark:bg-[#01141C]/90 rounded-xl border border-slate-200/75 dark:border-[#123342]/90 shrink-0"
          >
            {(
              [
                { id: 'combined', label: t('tabOverview') },
                { id: 'contributions', label: t('tabContributions') },
                { id: 'treasury', label: t('tabTreasuryGrowth') },
              ] as const
            ).map((tab) => {
              const active = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewMode(tab.id)}
                  className={`relative min-h-[36px] sm:min-h-0 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="treasury-view-mode-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-lg bg-white dark:bg-[#052735] shadow-xs ring-1 ring-emerald-500/25"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div
            role="group"
            aria-label={t('timeframeAria')}
            className="flex items-center gap-1 p-1 bg-slate-100/90 dark:bg-[#01141C]/90 rounded-xl border border-slate-200/75 dark:border-[#123342]/90 shrink-0"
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
                  className={`relative min-h-[36px] sm:min-h-0 px-2.5 py-1.5 text-xs font-mono font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="treasury-range-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-lg bg-white dark:bg-[#052735] shadow-xs ring-1 ring-emerald-500/25"
                    />
                  )}
                  <span className="relative z-10">{r.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Summary Strip */}
      {loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="space-y-1.5">
              <Skeleton width="65%" height={12} />
              <Skeleton width="80%" height={22} />
              <Skeleton width="55%" height={11} />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div>
            <div className="text-[13px] text-slate-500 dark:text-slate-400">{t('netTreasuryBalance')}</div>
            <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {formatMoney(metrics.latestTreasury, currency)}
            </div>
            <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {t('lastPeriodDelta', {
                sign: metrics.treasuryGrowthDelta >= 0 ? '+' : '',
                amount: formatMoney(metrics.treasuryGrowthDelta, currency),
              })}
            </div>
          </div>

          <div>
            <div className="text-[13px] text-slate-500 dark:text-slate-400">
              {t('latestMonthLabel', { month: metrics.latestMonthLabel })}
            </div>
            <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-teal-700 dark:text-teal-400">
              {formatMoney(metrics.latestMonthContrib, currency)}
            </div>
            <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {metrics.contribDeltaPct !== null
                ? t('vsPriorMonth', {
                    sign: metrics.contribDeltaPct >= 0 ? '+' : '',
                    pct: metrics.contribDeltaPct,
                  })
                : t('monthlyInflow')}
            </div>
          </div>

          <div>
            <div className="text-[13px] text-slate-500 dark:text-slate-400">{t('cumulativePoolGrowth')}</div>
            <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-teal-700 dark:text-teal-400">
              {formatMoney(metrics.totalPool, currency)}
            </div>
            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t('allTimeApprovedDeposits')}
            </div>
          </div>

          <div>
            <div className="text-[13px] text-slate-500 dark:text-slate-400">{t('yourApprovedDeposits')}</div>
            <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
              {formatMoney(metrics.memberTotal, currency)}
            </div>
            <div className="mt-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {metrics.totalPool > 0
                ? t('percentOfFundPool', {
                    pct: Math.round((metrics.memberTotal / metrics.totalPool) * 100),
                  })
                : t('memberPoolShare')}
            </div>
          </div>
        </div>
      )}

      {/* Recharts Canvas */}
      {loading ? (
        <Skeleton height={272} borderRadius={10} />
      ) : visibleSeries.length === 0 ? (
        <div className="h-64 flex flex-col items-center justify-center text-center px-4 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl bg-white/40 dark:bg-slate-950/25 space-y-3">
          <div className="space-y-1">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              {t('noTreasuryActivity')}
            </p>
          </div>
          {onSubmitContribution && (
            <button
              type="button"
              onClick={onSubmitContribution}
              className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-all shadow-sm shadow-emerald-700/20 hover:shadow-md active:scale-[0.98]"
            >
              <span>{t('submitFirstContribution')}</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      ) : (
        <div className="h-56 sm:h-72 w-full min-w-0">
          {chartMounted ? (
            <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={visibleSeries}
              margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id="treasuryGrowthAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={primaryStroke} stopOpacity={0.24} />
                  <stop offset="95%" stopColor={primaryStroke} stopOpacity={0.01} />
                </linearGradient>
                <linearGradient id="contribPoolAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0f766e" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#6366f1" stopOpacity={0.01} />
                </linearGradient>
              </defs>

              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke={gridStroke}
              />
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
                width={48}
              />
              <Tooltip
                cursor={hoverCursor}
                content={<TreasuryChartTooltip currency={currency} />}
              />
              <Legend
                wrapperStyle={{
                  fontSize: '12px',
                  paddingTop: '10px',
                  color: darkMode ? '#cbd5e1' : '#334155',
                }}
              />

              {viewMode === 'combined' && (
                <>
                  <Area
                    type="monotone"
                    dataKey="treasuryBalance"
                    name={t('seriesTreasuryBalance')}
                    stroke={primaryStroke}
                    strokeWidth={2}
                    fill="url(#treasuryGrowthAreaGrad)"
                  />
                  <Line
                    type="monotone"
                    dataKey="cumulativePool"
                    name={t('seriesCumulativeContributions')}
                    stroke="#6366f1"
                    strokeWidth={2}
                    dot={{ r: 3, fill: '#6366f1' }}
                    activeDot={{ r: 5 }}
                  />
                  <Bar
                    dataKey="approvedContributions"
                    name={t('seriesMonthlyContributions')}
                    fill={primaryBar}
                    radius={[4, 4, 0, 0]}
                    barSize={18}
                  />
                  <Bar
                    dataKey="repaid"
                    name={t('seriesRepaymentsReturned')}
                    fill="#0d9488"
                    radius={[4, 4, 0, 0]}
                    barSize={12}
                  />
                </>
              )}

              {viewMode === 'contributions' && (
                <>
                  <Bar
                    dataKey="approvedContributions"
                    name={t('seriesPoolApprovedMonthly')}
                    fill={primaryStroke}
                    radius={[4, 4, 0, 0]}
                    barSize={20}
                  />
                  <Bar
                    dataKey="myContributions"
                    name={t('seriesYourApprovedMonthly')}
                    fill="#6366f1"
                    radius={[4, 4, 0, 0]}
                    barSize={16}
                  />
                  <Bar
                    dataKey="pendingContributions"
                    name={t('seriesPendingVerification')}
                    fill="#d97706"
                    radius={[4, 4, 0, 0]}
                    barSize={14}
                  />
                </>
              )}

              {viewMode === 'treasury' && (
                <>
                  <Area
                    type="monotone"
                    dataKey="treasuryBalance"
                    name={t('seriesNetCentralTreasury')}
                    stroke={primaryStroke}
                    strokeWidth={2.5}
                    fill="url(#treasuryGrowthAreaGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="cumulativePool"
                    name={t('seriesCumulativeContributions')}
                    stroke="#6366f1"
                    strokeWidth={2}
                    fill="url(#contribPoolAreaGrad)"
                  />
                  <Bar
                    dataKey="disbursed"
                    name={t('seriesLoansDisbursed')}
                    fill="#d97706"
                    radius={[4, 4, 0, 0]}
                    barSize={14}
                  />
                  <Bar
                    dataKey="repaid"
                    name={t('seriesRepaymentsReturned')}
                    fill="#0d9488"
                    radius={[4, 4, 0, 0]}
                    barSize={14}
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
