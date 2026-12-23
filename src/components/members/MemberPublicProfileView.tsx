'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Flame,
  HandCoins,
  Lock,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useLocale, useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import type { AppLocale } from '../../i18n/config.ts';
import { translateRoleLabel, translateStatusLabel } from '../../i18n/messages.ts';
import type {
  MemberPublicProfile,
  PublicUser,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import {
  formatMoney,
  formatShortDate,
  getDhakaTodayYmd,
} from '../../utils/format.ts';
import { subscribeRealtimeEvents } from '../../utils/realtimeClient.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';

interface MemberPublicProfileViewProps {
  memberId: string;
  currentUser: PublicUser;
  onBack: () => void;
  onOpenOwnProfile: () => void;
  onViewMemberProfile: (memberId: string) => void;
}

type ProfileSectionTab = 'all' | 'about' | 'fund';

function formatTenure(
  joinedAtIso: string,
  t: (key: string, values?: Record<string, string | number>) => string
): string {
  const joined = new Date(joinedAtIso);
  if (Number.isNaN(joined.getTime())) return t('tenureActiveMember');
  const now = new Date();
  const diffDays = Math.max(0, Math.floor((now.getTime() - joined.getTime()) / (1000 * 60 * 60 * 24)));
  const [ny, nm, nd] = getDhakaTodayYmd(now).split('-').map(Number);
  const [jy, jm, jd] = getDhakaTodayYmd(joined).split('-').map(Number);
  let totalMonths = (ny - jy) * 12 + (nm - jm);
  if (nd < jd) totalMonths -= 1;
  totalMonths = Math.max(0, totalMonths);

  if (diffDays < 1) return t('tenureJoinedToday');
  if (diffDays < 30) return t('tenureDays', { count: diffDays });
  const years = Math.floor(totalMonths / 12);
  const remMonths = totalMonths % 12;
  if (years > 0 && remMonths > 0) {
    return t('tenureYrsMos', { years, months: remMonths });
  }
  if (years > 0) return t('tenureYrs', { count: years });
  return t('tenureMos', { count: Math.max(1, totalMonths) });
}

export function MemberPublicProfileView({
  memberId,
  onBack,
  onOpenOwnProfile,
}: MemberPublicProfileViewProps) {
  const t = useTranslations('PublicProfile');
  const tCommon = useTranslations('Common');
  const locale = useLocale() as AppLocale;
  const [profile, setProfile] = useState<MemberPublicProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ProfileSectionTab>('all');
  const [photoBroken, setPhotoBroken] = useState(false);

  const tRef = useRef(t);
  tRef.current = t;

  const loadMemberProfile = useCallback(
    async (silent = false) => {
      if (!memberId) return;
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);
      try {
        const res = await api.getMemberProfile(memberId);
        setProfile(res.profile);
        setPhotoBroken(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : tRef.current('failedLoad'));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [memberId]
  );

  useEffect(() => {
    setActiveTab('all');
    void loadMemberProfile(false);
    const handleGlobalRefresh = () => {
      void loadMemberProfile(true);
    };
    window.addEventListener('jiran:refresh', handleGlobalRefresh);
    return () => {
      window.removeEventListener('jiran:refresh', handleGlobalRefresh);
    };
  }, [loadMemberProfile]);

  useEffect(() => {
    const handleSync = () => {
      void loadMemberProfile(true);
    };
    return subscribeRealtimeEvents({
      'members:updated': handleSync,
      'saving:reviewed': handleSync,
      'qardHasan:reviewed': handleSync,
      'repayment:verified': handleSync,
      'investment:distributed': handleSync,
    });
  }, [loadMemberProfile]);

  const tenureLabel = useMemo(
    () => (profile ? formatTenure(profile.joinedAt, t) : ''),
    [profile, t]
  );

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <Skeleton width={130} height={36} />
          <Skeleton width={150} height={36} />
        </div>
        <section className="bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800/85 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-6 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)]">
          <div className="flex items-center gap-4">
            <Skeleton width={72} height={72} borderRadius={12} />
            <div className="space-y-2">
              <Skeleton width={220} height={22} />
              <Skeleton width={280} height={14} />
            </div>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-3">
            {[1, 2, 3, 4].map((k) => (
              <Skeleton key={k} height={68} />
            ))}
          </div>
        </section>
        <section className="bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800/85 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-6 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)]">
          <Skeleton height={220} />
        </section>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <section className="bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800/85 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-6 sm:p-8 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)]">
        <button
          type="button"
          onClick={onBack}
          className="hidden lg:inline-flex px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{tCommon('back')}</span>
        </button>
        <div className="flex items-start gap-3 p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30">
          <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-red-900 dark:text-red-200">
              {t('unableToOpen')}
            </h2>
            <p className="text-xs text-red-800 dark:text-red-300">
              {error || t('notFoundFallback')}
            </p>
          </div>
        </div>
      </section>
    );
  }

  const { about, fundSummary } = profile;
  const ccy = fundSummary.currency;
  const showFund = activeTab === 'all' || activeTab === 'fund';
  const showAbout = activeTab === 'all' || activeTab === 'about';

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28 }}
      className="space-y-6 pb-8"
    >
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-end lg:justify-between gap-2.5">
        <button
          type="button"
          onClick={onBack}
          className="hidden lg:inline-flex min-h-[44px] sm:min-h-0 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 items-center gap-1.5 cursor-pointer transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{tCommon('back')}</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadMemberProfile(true)}
            disabled={refreshing}
            className="min-h-[44px] sm:min-h-0 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{tCommon('refresh')}</span>
          </button>

          {profile.isSelf && (
            <button
              type="button"
              onClick={onOpenOwnProfile}
              className="min-h-[44px] sm:min-h-0 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium shadow-sm shadow-emerald-700/20 hover:shadow-md active:scale-[0.98] inline-flex items-center gap-1.5 cursor-pointer transition-all duration-150"
            >
              <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('editMyProfile')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Member Identity & Quick Metrics Banner */}
      <section className="bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800/85 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 space-y-5 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            {profile.photoUrl && !photoBroken ? (
              <img
                src={profile.photoUrl}
                alt={t('portraitAlt', { name: profile.name })}
                referrerPolicy="no-referrer"
                onError={() => setPhotoBroken(true)}
                className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shrink-0"
              />
            ) : (
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 flex items-center justify-center text-lg font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                {profile.name.slice(0, 2).toUpperCase()}
              </div>
            )}

            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {profile.status === 'active'
                      ? t('verifiedActiveMember')
                      : translateStatusLabel(profile.status, locale)}
                  </span>
                </span>
                {profile.isSelf && (
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {t('yourPublicView')}
                  </span>
                )}
              </div>

              <h2 className="text-xl font-bold text-slate-900 dark:text-white truncate">
                {profile.name}
              </h2>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                {profile.memberCode && (
                  <>
                    <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                      {profile.memberCode}
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>{translateRoleLabel(profile.role, locale)}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {t('memberForPrefix')} <strong className="font-semibold text-slate-800 dark:text-slate-200">{tenureLabel}</strong>
                </span>
                {(about.occupation || about.companyOrganization) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {about.occupation && about.companyOrganization
                        ? t('occupationAt', {
                            occupation: about.occupation,
                            company: about.companyOrganization,
                          })
                        : about.occupation || about.companyOrganization}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Section Switcher Tabs */}
          <div
            role="tablist"
            aria-label={t('sectionsAria')}
            className="flex flex-nowrap overflow-x-auto no-scrollbar max-w-full w-full md:w-auto items-center gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/75 dark:border-slate-700/75 self-start md:self-center shrink-0"
          >
            {(
              [
                { id: 'all', label: t('tabAll') },
                { id: 'about', label: t('tabAbout') },
                { id: 'fund', label: t('tabFund') },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="member-public-profile-pill"
                      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                      className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-xs ring-1 ring-emerald-500/20"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Top Highlight Metrics Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <div>
            <div className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400">{t('kpiApprovedSavings')}</div>
            <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {formatMoney(fundSummary.totalSaved, ccy)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {t('kpiPoolSharePct', { pct: fundSummary.fundSharePct })}
            </div>
          </div>

          <div>
            <div className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400">{t('kpiConsistency')}</div>
            <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 flex items-center gap-2">
              <span>{fundSummary.consistencyScore}%</span>
              {fundSummary.currentStreakMonths > 0 && (
                <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
                  <Flame className="w-3.5 h-3.5" aria-hidden="true" />
                  {t('streakMonthsShort', { count: fundSummary.currentStreakMonths })}
                </span>
              )}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {t('monthsSaved', { count: fundSummary.approvedMonthsCount })}
            </div>
          </div>
        </div>
      </section>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -3 }}
          transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-6"
        >
      {/* FUND SUMMARY & ABOUT GRID */}
      {(showFund || showAbout) && (
        <div
          className={`grid grid-cols-1 ${
            showFund && showAbout ? 'xl:grid-cols-12' : ''
          } gap-6 items-start`}
        >
          {/* FUND SUMMARY */}
          {showFund && (
            <section
              aria-label={t('fundSectionAria')}
              className={`${
                showAbout ? 'xl:col-span-7' : ''
              } bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800/85 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 space-y-5 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <Wallet className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('fundEyebrow')}</span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                    {t('fundTitle')}
                  </h3>
                </div>
                <span
                  className={`inline-flex items-center gap-1 text-xs font-medium ${
                    fundSummary.currentMonthPaid
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {fundSummary.currentMonthPaid ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('currentMonthPaid')}</span>
                    </>
                  ) : (
                    <>
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('currentMonthPending')}</span>
                    </>
                  )}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5">
                <div className="p-3 sm:p-4 rounded-xl bg-slate-50/85 dark:bg-slate-950/65 space-y-1">
                  <div className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400">
                    {t('approvedDeposits', { count: fundSummary.approvedSavingsCount })}
                  </div>
                  <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatMoney(fundSummary.totalSaved, ccy)}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {t('monthlyTarget', { amount: formatMoney(fundSummary.monthlyTarget, ccy) })}
                    {fundSummary.pendingSavingsCount > 0
                      ? ` · ${t('pendingReview', { count: fundSummary.pendingSavingsCount })}`
                      : ''}
                  </div>
                </div>

                <div className="p-3 sm:p-4 rounded-xl bg-slate-50/85 dark:bg-slate-950/65 space-y-1">
                  <div className="text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <HandCoins className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="truncate">{t('qardBalanceLabel')}</span>
                  </div>
                  <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {formatMoney(fundSummary.activeQardHasanBalance, ccy)}{' '}
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400 block sm:inline">
                      {t('activeBalance')}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {t('qardHasanSummaryLine', {
                      taken: fundSummary.totalQardHasansTakenCount,
                      repaid: fundSummary.qardHasansRepaidCount,
                      amount: formatMoney(fundSummary.totalRepaid, ccy),
                    })}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600 dark:text-slate-400 pt-1">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    {t('poolShare')} <strong className="font-mono text-slate-900 dark:text-white">{fundSummary.fundSharePct}%</strong>
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>
                    {t('halalDividends')}{' '}
                    <strong className="font-mono text-slate-900 dark:text-white">
                      {formatMoney(fundSummary.totalProfitDistributed, ccy)}
                    </strong>
                  </span>
                </span>
              </div>

              {/* Approved Contribution Months History */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {t('recentDepositsTitle')}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {t('trxEncryptedNote')}
                  </span>
                </div>

                {fundSummary.recentSavings.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/40 dark:bg-slate-950/25 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    {t('noApprovedDeposits')}
                  </div>
                ) : (
                  <>
                    {/* Mobile Compact Rows (< lg) */}
                    <div className="lg:hidden -mx-4 sm:-mx-6 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                      {fundSummary.recentSavings.map((item) => (
                        <div
                          key={item.id}
                          className="px-4 sm:px-6 py-3 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="font-mono font-semibold text-slate-900 dark:text-white">
                              {item.billingMonth}{' '}
                              <span className="uppercase text-xs font-normal text-slate-500 dark:text-slate-400">
                                · {item.channel}
                              </span>
                            </div>
                            <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {formatShortDate(item.submittedAt)}
                            </div>
                          </div>
                          <div className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400 shrink-0">
                            {formatMoney(item.amount, ccy)}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="hidden lg:block overflow-x-auto border border-slate-200/85 dark:border-slate-800/85 rounded-xl bg-white/55 dark:bg-slate-950/35">
                      <table className="w-full text-left border-collapse text-[13px]">
                        <thead>
                          <tr className="bg-slate-50/90 dark:bg-slate-950/75 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                            <th className="py-2.5 px-3">{t('colBillingMonth')}</th>
                            <th className="py-2.5 px-3">{t('colChannel')}</th>
                            <th className="py-2.5 px-3">{t('colSubmitted')}</th>
                            <th className="py-2.5 px-3 text-right">{t('colAmount')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {fundSummary.recentSavings.map((item) => (
                            <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900 dark:text-white">
                                {item.billingMonth}
                              </td>
                              <td className="py-2 px-3 uppercase font-mono text-slate-600 dark:text-slate-300">
                                {item.channel}
                              </td>
                              <td className="py-2 px-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                {formatShortDate(item.submittedAt)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                                {formatMoney(item.amount, ccy)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            </section>
          )}

          {/* ABOUT */}
          {showAbout && (
            <section
              aria-label={t('aboutSectionAria')}
              className={`${
                showFund ? 'xl:col-span-5' : ''
              } bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800/85 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 space-y-5 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]`}
            >
              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-teal-700 dark:text-teal-400">
                  <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('aboutEyebrow')}</span>
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                  {t('aboutTitle', { name: profile.name })}
                </h3>
              </div>

              <dl className="divide-y divide-slate-100 dark:divide-slate-800 text-xs sm:text-[13px]">
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>{t('fieldMemberCode')}</span>
                  </dt>
                  <dd className="font-mono font-semibold text-slate-900 dark:text-white">
                    {profile.memberCode}
                  </dd>
                </div>

                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 shrink-0" />
                    <span>{t('fieldMemberSince')}</span>
                  </dt>
                  <dd className="font-mono text-slate-900 dark:text-white text-right">
                    {formatShortDate(about.joinedAt)} ({tenureLabel})
                  </dd>
                </div>

                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 shrink-0" />
                    <span>{t('fieldEmail')}</span>
                  </dt>
                  <dd className="font-mono text-slate-900 dark:text-white truncate max-w-[210px]">
                    <a
                      href={toSafeHref(`mailto:${about.email}`, { allowMailtoTel: true })}
                      className="hover:underline"
                    >
                      {about.email}
                    </a>
                  </dd>
                </div>

                {about.mobile && (
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 shrink-0" />
                      <span>{t('fieldMobile')}</span>
                    </dt>
                    <dd className="font-mono tabular-nums text-slate-900 dark:text-white">
                      {about.mobile}
                    </dd>
                  </div>
                )}

                {about.occupation && (
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Briefcase className="w-3.5 h-3.5 shrink-0" />
                      <span>{t('fieldOccupation')}</span>
                    </dt>
                    <dd className="font-medium text-slate-900 dark:text-white text-right">
                      {about.occupation}
                    </dd>
                  </div>
                )}

                {about.companyOrganization && (
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{t('fieldOrganization')}</span>
                    </dt>
                    <dd className="font-medium text-slate-900 dark:text-white text-right">
                      {about.companyOrganization}
                    </dd>
                  </div>
                )}

                {about.presentAddress && (
                  <div className="py-2.5 flex items-start justify-between gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5 shrink-0">
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      <span>{t('fieldPresentLocation')}</span>
                    </dt>
                    <dd className="text-slate-900 dark:text-white text-right leading-relaxed">
                      {about.presentAddress}
                    </dd>
                  </div>
                )}

                {about.referenceMemberName && (
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 shrink-0" />
                      <span>{t('fieldReferredBy')}</span>
                    </dt>
                    <dd className="font-medium text-slate-900 dark:text-white text-right">
                      {about.referenceMemberName}
                    </dd>
                  </div>
                )}
              </dl>

              <div className="rounded-xl bg-teal-50/60 dark:bg-teal-950/25 p-3.5 flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                <span>{t('kycPrivacyNotice')}</span>
              </div>
            </section>
          )}
        </div>
      )}

        </motion.div>
      </AnimatePresence>
    </motion.div>
  );
}
