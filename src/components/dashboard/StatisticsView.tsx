'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { BarChart3 } from 'lucide-react';
import { motion } from 'motion/react';
import Skeleton from 'react-loading-skeleton';
import type {
  Saving,
  DashboardOverview,
  DashboardSectionId,
  QardHasanRequest,
  PublicUser,
} from '../../types/cooperative.ts';
import { formatBillingMonth, getDhakaCurrentYearMonth } from '../../utils/format.ts';
import { resolveDashboardRoleAccess } from '../../utils/navigation.ts';
import {
  computeCollectionClearanceStats,
  computeExecutiveStats,
  computeQardHasanPortfolioStats,
} from '../../utils/statisticsAnalytics.ts';
import { AuditTrendsCharts } from './AuditTrendsCharts.tsx';
import { SavingLeaderboard } from '../contributions/ContributionLeaderboard.tsx';
import {
  CollectionAndClearanceSection,
  FundSourcesAndCapacitySection,
  QardHasanPortfolioAnalyticsSection,
  MembersAnalyticsChartSection,
  StatisticsExecutiveKpis,
} from './StatisticsPanels.tsx';
import { TreasuryGrowthChart } from './TreasuryGrowthChart.tsx';

type StatisticsTab = 'all' | 'treasury' | 'qardHasans' | 'members';

interface StatisticsViewProps {
  overview: DashboardOverview | null;
  savings: Saving[];
  qardHasans: QardHasanRequest[];
  user: PublicUser;
  loading: boolean;
  onNavigate: (section: DashboardSectionId) => void;
  onViewMemberProfile?: (userId: string) => void;
}

export function StatisticsView({
  overview,
  savings,
  qardHasans,
  user,
  loading,
  onNavigate,
  onViewMemberProfile,
}: StatisticsViewProps) {
  const t = useTranslations('Statistics');
  const [activeTab, setActiveTab] = useState<StatisticsTab>('all');

  const ccy = overview?.config.currency || 'BDT';
  const monthlySeries = overview?.monthlySeries || [];
  const activeMonthKey = overview?.treasury.thisMonthKey || getDhakaCurrentYearMonth().monthKey;
  const monthLabel = formatBillingMonth(activeMonthKey);

  const roleAccess = resolveDashboardRoleAccess(user, overview?.personal);
  const isReviewer =
    roleAccess.isAdmin || roleAccess.isAccountsMember || roleAccess.isShuraMember;
  const memberNavigate = roleAccess.isAdmin ? undefined : onNavigate;

  const executiveStats = useMemo(
    () => computeExecutiveStats(overview, user),
    [overview, user]
  );

  const qardHasanPortfolio = useMemo(
    () => computeQardHasanPortfolioStats(qardHasans, overview?.config ?? null),
    [qardHasans, overview?.config]
  );

  const collectionStats = useMemo(
    () => computeCollectionClearanceStats(overview, 6),
    [overview]
  );

  const tabs: Array<{ id: StatisticsTab; label: string }> = [
    { id: 'all', label: t('tabAll') },
    { id: 'treasury', label: t('tabTreasury') },
    { id: 'qardHasans', label: t('tabQardHasans') },
    { id: 'members', label: t('tabMembers') },
  ];

  const showTreasury = activeTab === 'all' || activeTab === 'treasury';
  const showQardHasans = activeTab === 'all' || activeTab === 'qardHasans';
  const showMembers = activeTab === 'all' || activeTab === 'members';

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Compact Header & Chart Filter Tabs */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="amanah-card-emerald backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            {loading && !overview ? (
              <>
                <Skeleton width={180} height={13} />
                <Skeleton width={250} height={24} />
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-[#00ED64]">
                  <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('eyebrow')}</span>
                </div>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    {t('heading')}
                  </h2>
                  {overview && (
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {overview.phase === 'halal_investment'
                        ? t('phaseInvestment')
                        : t('phaseQard')}{' '}
                      · {t('daysRemaining', { days: Math.max(0, overview.daysUntilMaturity) })}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>

          <div
            role="tablist"
            aria-label={t('tabsAria')}
            className="flex flex-nowrap items-center gap-1 p-1 bg-slate-100/90 dark:bg-[#01141C]/90 rounded-xl border border-slate-200/75 dark:border-[#123342]/90 overflow-x-auto no-scrollbar max-w-full shrink-0"
          >
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative min-h-[36px] sm:min-h-0 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="statistics-section-tab-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-lg bg-white dark:bg-[#052735] shadow-xs ring-1 ring-emerald-500/25"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </motion.div>

      {/* Compact Directive Numbers Strip */}
      <StatisticsExecutiveKpis
        stats={executiveStats}
        monthLabel={monthLabel}
        currency={ccy}
        loading={loading && !overview}
      />

      {/* Hero Chart: Treasury Growth & Cashflow ComposedChart */}
      {showTreasury && (
        <TreasuryGrowthChart
          savings={savings}
          qardHasans={qardHasans}
          monthlySeries={monthlySeries}
          currency={ccy}
          currentUserId={user.id}
          isReviewer={isReviewer}
          centralBalance={overview?.treasury.centralBalance || 0}
          projectStartDate={overview?.config.projectStartDate}
          loading={loading}
          onSubmitSaving={
            memberNavigate ? () => memberNavigate('monthly-savings') : undefined
          }
        />
      )}

      {/* Separated Fund Sources Bar Chart + Monthly Capacity Bar Chart */}
      {(showTreasury || showQardHasans) && (
        <FundSourcesAndCapacitySection
          overview={overview}
          currency={ccy}
          isReviewer={isReviewer}
          loading={loading}
          onNavigate={onNavigate}
        />
      )}

      {/* Loan Portfolio Visual Suite: Pipeline Donut + Repayment Health Donut + Channel/Urgency Bars */}
      {showQardHasans && (
        <QardHasanPortfolioAnalyticsSection
          portfolio={qardHasanPortfolio}
          currency={ccy}
          loading={loading && qardHasans.length === 0}
        />
      )}

      {/* Collection vs Target ComposedChart + Member Clearance Donut Chart */}
      {showMembers && (
        <CollectionAndClearanceSection
          stats={collectionStats}
          monthLabel={monthLabel}
          currency={ccy}
          loading={loading && !overview}
          onSubmitSavings={
            memberNavigate ? () => memberNavigate('monthly-savings') : undefined
          }
        />
      )}

      {/* Dual Contributions vs Loans Trend Charts */}
      {(activeTab === 'all' || activeTab === 'treasury') && (
        <AuditTrendsCharts
          savings={savings}
          qardHasans={qardHasans}
          monthlySeries={monthlySeries}
          currency={ccy}
          isReviewer={isReviewer}
          projectStartDate={overview?.config.projectStartDate}
          loading={loading && monthlySeries.length === 0}
        />
      )}

      {/* Member Distribution Bar Chart + Personal Benchmark Comparison Chart */}
      {showMembers && (
        <MembersAnalyticsChartSection
          entries={overview?.leaderboard || []}
          stats={executiveStats}
          currency={ccy}
          isAdmin={roleAccess.isAdmin}
          loading={loading && !overview}
          onOpenLeaderboardTab={
            activeTab !== 'members' ? () => setActiveTab('members') : undefined
          }
          onOpenMyAmanah={() => onNavigate('my-amanah')}
        />
      )}

      {/* Full Leaderboard Table only inside Members & Goals tab (keeps All Charts pure graph-first) */}
      {activeTab === 'members' && (
        <SavingLeaderboard
          entries={overview?.leaderboard || []}
          config={overview?.config || null}
          loading={loading && !overview}
          onNavigate={memberNavigate}
          onViewMemberProfile={onViewMemberProfile}
        />
      )}
    </div>
  );
}
