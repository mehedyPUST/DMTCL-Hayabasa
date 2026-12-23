'use client';

import { useMemo, useState } from 'react';
import { ArrowRight, Award, CheckCircle2, Flame, Trophy } from 'lucide-react';
import { motion } from 'motion/react';
import Skeleton from 'react-loading-skeleton';
import { useTranslations } from 'next-intl';
import type { DashboardSectionId, FundConfig, LeaderboardEntry } from '../../types/cooperative.ts';
import { formatMoney } from '../../utils/format.ts';
import { MotionCard } from '../layout/MotionCard.tsx';

interface ContributionLeaderboardProps {
  entries: LeaderboardEntry[];
  config: FundConfig | null;
  loading?: boolean;
  onNavigate?: (section: DashboardSectionId) => void;
  onViewMemberProfile?: (userId: string) => void;
}

function MemberInitials({ name, photoUrl }: { name: string; photoUrl?: string }) {
  const [imgFailed, setImgFailed] = useState(false);
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  if (photoUrl && !imgFailed) {
    return (
      <img
        src={photoUrl}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="w-8 h-8 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center justify-center shrink-0"
    >
      {initials || 'AM'}
    </div>
  );
}

export function ContributionLeaderboard({
  entries,
  config,
  loading = false,
  onNavigate,
  onViewMemberProfile,
}: ContributionLeaderboardProps) {
  const t = useTranslations('Contributions.leaderboard');
  const ccy = config?.currency || 'BDT';
  const [mode, setMode] = useState<'top' | 'consistent'>('top');

  const ranked = useMemo(() => {
    const copy = [...entries];
    if (mode === 'top') {
      return copy.sort((a, b) => {
        if (b.totalContributed !== a.totalContributed) {
          return b.totalContributed - a.totalContributed;
        }
        if (b.approvedMonthsCount !== a.approvedMonthsCount) {
          return b.approvedMonthsCount - a.approvedMonthsCount;
        }
        return b.currentStreakMonths - a.currentStreakMonths;
      });
    }
    return copy.sort((a, b) => {
      if (b.currentStreakMonths !== a.currentStreakMonths) {
        return b.currentStreakMonths - a.currentStreakMonths;
      }
      if (b.consistencyScore !== a.consistencyScore) {
        return b.consistencyScore - a.consistencyScore;
      }
      if (b.approvedMonthsCount !== a.approvedMonthsCount) {
        return b.approvedMonthsCount - a.approvedMonthsCount;
      }
      return b.totalContributed - a.totalContributed;
    });
  }, [entries, mode]);

  const maxContributed = useMemo(
    () => Math.max(1, ...entries.map((e) => e.totalContributed)),
    [entries]
  );

  const selfRankIndex = ranked.findIndex((e) => e.isSelf);
  const selfEntry = selfRankIndex >= 0 ? ranked[selfRankIndex] : null;
  const hasAnyContribution = entries.some((e) => e.totalContributed > 0);

  if (loading) {
    return (
      <section className="amanah-card-amber backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-5 sm:p-6 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5">
            <Skeleton width={180} height={12} />
            <Skeleton width={200} height={20} />
          </div>
          <Skeleton width={190} height={28} borderRadius={8} />
        </div>
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="p-3 rounded-lg border border-slate-100 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 flex-1">
                  <Skeleton width={24} height={24} borderRadius={6} />
                  <Skeleton width={32} height={32} borderRadius={8} />
                  <div className="space-y-1 flex-1">
                    <Skeleton width="45%" height={13} />
                    <Skeleton width="35%" height={10} />
                  </div>
                </div>
                <Skeleton width={70} height={16} />
              </div>
              <Skeleton height={6} borderRadius={999} />
            </div>
          ))}
        </div>
      </section>
    );
  }

  return (
    <MotionCard
      as="section"
      hue="amber"
      aria-label={t('title')}
      className="backdrop-blur-xl ring-1 ring-inset ring-white/75 dark:ring-white/5 border rounded-2xl p-5 sm:p-6 flex flex-col justify-between space-y-5 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] transition-all duration-200"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
              <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('eyebrow')}</span>
            </div>
            <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">
              {t('title')}
            </h3>
          </div>

          <div
            role="tablist"
            aria-label={t('modeAria')}
            className="inline-flex items-center p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/75 dark:border-slate-700/75"
          >
            {(
              [
                { id: 'top', label: t('topContributors') },
                { id: 'consistent', label: t('consistentPayers') },
              ] as const
            ).map((tab) => {
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMode(tab.id)}
                  className={`relative px-3 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="leaderboard-mode-pill"
                      transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                      className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-xs ring-1 ring-amber-500/20"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {!hasAnyContribution ? (
          <div className="rounded-xl bg-slate-50/70 dark:bg-slate-950/45 p-5 text-center space-y-3">
            <Award className="w-8 h-8 text-amber-600 dark:text-amber-400 mx-auto" />
            <div className="space-y-1">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                {t('noApprovedYet')}
              </h4>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('monthly-contribution')}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer shadow-sm shadow-emerald-700/20 active:scale-[0.98] transition-all"
              >
                {t('submitMonthlyBtn')}
              </button>
            )}
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto scrollbar-subtle divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 -mx-5 sm:-mx-6">
            {ranked.map((entry, idx) => {
              const rank = idx + 1;
              const barPct =
                mode === 'top'
                  ? Math.round((entry.totalContributed / maxContributed) * 100)
                  : entry.consistencyScore;

              return (
                <div
                  key={entry.userId}
                  className={`px-5 sm:px-6 py-3 space-y-2 transition-colors ${
                    entry.isSelf
                      ? 'bg-emerald-50/50 dark:bg-emerald-950/25'
                      : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-md font-mono tabular-nums text-xs font-semibold flex items-center justify-center shrink-0 ${
                          rank === 1
                            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                            : rank === 2
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                              : rank === 3
                                ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
                                : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        #{rank}
                      </span>

                      <MemberInitials name={entry.memberName} photoUrl={entry.photoUrl} />

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[13px]">
                          {onViewMemberProfile ? (
                            <button
                              type="button"
                              onClick={() => onViewMemberProfile(entry.userId)}
                              title={t('viewProfileTitle', { name: entry.memberName })}
                              className="font-semibold text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline truncate cursor-pointer text-left"
                            >
                              {entry.memberName}
                            </button>
                          ) : (
                            <span className="font-semibold text-slate-900 dark:text-white truncate">
                              {entry.memberName}
                            </span>
                          )}
                          {entry.isSelf && (
                            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                              {t('youTag')}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                          <span className="font-mono">{entry.memberCode}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {entry.approvedMonthsCount}{' '}
                            {entry.approvedMonthsCount === 1 ? t('monthSingular') : t('monthPlural')}
                          </span>
                          {entry.currentStreakMonths > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-400 font-medium tabular-nums">
                                <Flame className="w-3 h-3" aria-hidden="true" />
                                {t('streakMonths', { count: entry.currentStreakMonths })}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      {mode === 'top' ? (
                        <>
                          <div className="text-[13px] sm:text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                            {formatMoney(entry.totalContributed, ccy)}
                          </div>
                          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {t('consistencyPct', { pct: entry.consistencyScore })}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="text-[13px] sm:text-sm font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                            {t('onTimePct', { pct: entry.consistencyScore })}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-end gap-1">
                            {entry.currentMonthPaid ? (
                              <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                {t('currentMonthPaid')}
                              </span>
                            ) : (
                              <span className="font-mono tabular-nums">
                                {formatMoney(entry.totalContributed, ccy)}
                              </span>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Proportional Progress Bar */}
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                      className={`h-full rounded-full ${
                        rank === 1
                          ? 'bg-amber-500'
                          : entry.isSelf
                            ? 'bg-emerald-600'
                            : 'bg-emerald-500/85'
                      }`}
                      style={{ originX: 0, width: `${Math.max(4, Math.min(100, barPct))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer: Personal Rank & Participation CTA */}
      <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800">
        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          {selfEntry
            ? t('yourRankFooter', {
                rank: selfRankIndex + 1,
                total: ranked.length,
                streak: selfEntry.currentStreakMonths,
              })
            : t('activeMembersCount', { count: ranked.length })}
        </span>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('monthly-contribution')}
            className="group text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <span>{t('contributeThisMonth')}</span>
            <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
          </button>
        )}
      </div>
    </MotionCard>
  );
}
