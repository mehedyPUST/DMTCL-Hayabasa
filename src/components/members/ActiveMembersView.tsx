'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  ArrowRight,
  ArrowUpDown,
  Briefcase,
  CheckCircle2,
  FileText,
  Landmark,
  LayoutGrid,
  Loader2,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Table2,
  User as UserIcon,
  UsersRound,
} from 'lucide-react';
import { motion } from 'motion/react';
import Skeleton from 'react-loading-skeleton';
import { translateRoleLabel } from '../../i18n/messages.ts';
import type {
  ActiveMemberDirectoryItem,
  CommitteesOverviewPayload,
  DashboardSectionId,
  FundConfig,
  MemberKycDossier,
  PublicUser,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { downloadMembershipApplicationPdf } from '../../utils/applicationFormPdf.ts';
import { formatMoney, formatShortDate } from '../../utils/format.ts';
import {
  canAccessDashboardSection,
  resolveDashboardRoleAccess,
} from '../../utils/navigation.ts';
import { subscribeRealtimeEvents } from '../../utils/realtimeClient.ts';
import { isAdminOnlyUser, normalizeUserRoles } from '../../utils/roles.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';
import { ActionModal } from '../forms/ActionModal.tsx';
import { useCoopSession } from '../layout/AppProviders.tsx';
import { MemberAgreementPaperPreview } from './MemberAgreementPaperPreview.tsx';

interface ActiveMembersViewProps {
  user: PublicUser | null;
  config: FundConfig | null;
  onViewMemberProfile?: (userId: string) => void;
  onNavigate?: (section: DashboardSectionId) => void;
}

type DirectoryFilter = 'all' | 'shura' | 'accounts' | 'bank_holders' | 'admin' | 'member';
type DirectorySort = 'code' | 'name' | 'saved' | 'tenure' | 'newest';
type DirectoryViewMode = 'cards' | 'table';

interface CommitteeSeatMembership {
  isShura: boolean;
  isAccounts: boolean;
  isBankHolder: boolean;
  isSmsReceiver: boolean;
  hasAnySeat: boolean;
}

interface EnrichedDirectoryMember extends ActiveMemberDirectoryItem {
  duration: { label: string; monthsTotal: number };
  joinedMs: number;
  isAdminRole: boolean;
  isMemberRole: boolean;
  isAdminOnly: boolean;
  roleDisplay: string;
  seats: CommitteeSeatMembership;
}

function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'AM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

export function ActiveMembersView({
  user,
  config,
  onViewMemberProfile,
  onNavigate,
}: ActiveMembersViewProps) {
  const { locale } = useCoopSession();
  const t = useTranslations('Members');
  const tCommon = useTranslations('Common');
  const ccy = config?.currency || 'BDT';

  const [members, setMembers] = useState<ActiveMemberDirectoryItem[]>([]);
  const [committees, setCommittees] = useState<CommitteesOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<DirectoryFilter>('all');
  const [sortBy, setSortBy] = useState<DirectorySort>('code');
  const [viewMode, setViewMode] = useState<DirectoryViewMode>('cards');
  const [brokenPhotos, setBrokenPhotos] = useState<Record<string, boolean>>({});
  const [loadingKycMemberId, setLoadingKycMemberId] = useState<string | null>(null);
  const [kycPreview, setKycPreview] = useState<MemberKycDossier | null>(null);
  const [downloadingKycPdf, setDownloadingKycPdf] = useState(false);

  const getMembershipDuration = useCallback(
    (joinedAtIso: string): { label: string; monthsTotal: number } => {
      const joined = new Date(joinedAtIso);
      if (Number.isNaN(joined.getTime())) {
        return { label: t('newMember'), monthsTotal: 0 };
      }
      const now = new Date();
      const diffMs = Math.max(0, now.getTime() - joined.getTime());
      const totalDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      let totalMonths =
        (now.getUTCFullYear() - joined.getUTCFullYear()) * 12 +
        (now.getUTCMonth() - joined.getUTCMonth());
      if (now.getUTCDate() < joined.getUTCDate()) {
        totalMonths -= 1;
      }
      totalMonths = Math.max(0, totalMonths);

      if (totalDays < 1) return { label: t('joinedToday'), monthsTotal: 0 };
      if (totalDays < 30) {
        return {
          label: t('daysCount', {
            count: totalDays,
            unit: totalDays === 1 ? t('daySingular') : t('dayPlural'),
          }),
          monthsTotal: 0,
        };
      }
      const years = Math.floor(totalMonths / 12);
      const remMonths = totalMonths % 12;
      if (years > 0 && remMonths > 0) {
        return {
          label: t('yrMo', {
            years,
            yearUnit: years === 1 ? t('yrSingular') : t('yrPlural'),
            months: remMonths,
            monthUnit: remMonths === 1 ? t('moSingular') : t('moPlural'),
          }),
          monthsTotal: totalMonths,
        };
      }
      if (years > 0) {
        return {
          label: t('yrOnly', {
            years,
            yearUnit: years === 1 ? t('yrSingular') : t('yrPlural'),
          }),
          monthsTotal: totalMonths,
        };
      }
      return {
        label: t('moOnly', {
          months: Math.max(1, totalMonths),
          monthUnit: totalMonths === 1 ? t('moSingular') : t('moPlural'),
        }),
        monthsTotal: Math.max(1, totalMonths),
      };
    },
    [t]
  );

  const hasUser = Boolean(user);
  const tRef = useRef(t);
  tRef.current = t;

  const loadDirectory = useCallback(
    async (silent = false) => {
      if (!hasUser) {
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      setError(null);
      try {
        const [membersRes, committeesRes] = await Promise.all([
          api.getActiveMembers(),
          api.getCommittees().catch(() => null),
        ]);
        setMembers(membersRes.members || []);
        if (committeesRes?.committees) {
          setCommittees(committeesRes.committees);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : tRef.current('loadFailed'));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [hasUser]
  );

  useEffect(() => {
    void loadDirectory(false);
    const handleGlobalRefresh = () => {
      void loadDirectory(true);
    };
    window.addEventListener('jiran:refresh', handleGlobalRefresh);
    const unsubscribe = subscribeRealtimeEvents({
      'members:updated': handleGlobalRefresh,
      'committee:updated': handleGlobalRefresh,
    });
    return () => {
      window.removeEventListener('jiran:refresh', handleGlobalRefresh);
      unsubscribe();
    };
  }, [loadDirectory]);

  const handleOpenKycPreview = useCallback(async (memberId: string) => {
    setLoadingKycMemberId(memberId);
    setError(null);
    try {
      const res = await api.getMemberKyc(memberId);
      setKycPreview(res.kyc);
    } catch (err) {
      setError(err instanceof Error ? err.message : tRef.current('kycLoadFailed'));
    } finally {
      setLoadingKycMemberId(null);
    }
  }, []);

  const handleDownloadKycPdf = useCallback(async () => {
    if (!kycPreview?.registrationDetails || downloadingKycPdf) return;
    setDownloadingKycPdf(true);
    try {
      await downloadMembershipApplicationPdf({
        applicantName: kycPreview.applicantName,
        email: kycPreview.email,
        memberCode: kycPreview.memberCode,
        status: kycPreview.status,
        submittedAt: kycPreview.submittedAt,
        fundName: kycPreview.fundName || 'Jiran Housing Fund',
        registrationDetails: kycPreview.registrationDetails,
        locale,
      });
    } finally {
      setDownloadingKycPdf(false);
    }
  }, [kycPreview, downloadingKycPdf, locale]);

  const seatSets = useMemo(() => {
    const activeTerm = committees?.activeTerm;
    const shura = new Set((activeTerm?.shuraMembers || []).map((s) => s.memberId));
    const accounts = new Set((activeTerm?.accountsMembers || []).map((s) => s.memberId));
    const bankHolders = new Set((activeTerm?.bankHolderMembers || []).map((s) => s.memberId));
    const smsReceivers = new Set(
      (activeTerm?.bankHolderMembers || [])
        .filter((s) => Boolean(s.isSmsReceiver))
        .map((s) => s.memberId)
    );
    return { shura, accounts, bankHolders, smsReceivers };
  }, [committees]);

  const enriched = useMemo<EnrichedDirectoryMember[]>(() => {
    return members.map((m) => {
      const duration = getMembershipDuration(m.joinedAt);
      const parsedJoined = Date.parse(m.joinedAt);
      const joinedMs = Number.isFinite(parsedJoined) ? parsedJoined : 0;
      const normalizedRoles = normalizeUserRoles(m.role, m.roles);
      const isAdminRole = normalizedRoles.includes('admin');
      const isMemberRole = normalizedRoles.includes('member');
      const isAdminOnly = isAdminOnlyUser({ role: m.role, roles: m.roles });
      const roleDisplay =
        isAdminRole && isMemberRole
          ? t('roleDualAdminMember')
          : translateRoleLabel(isAdminRole ? 'admin' : 'member', locale);

      const isShura = seatSets.shura.has(m.id);
      const isAccounts = seatSets.accounts.has(m.id);
      const isBankHolder = seatSets.bankHolders.has(m.id);
      const isSmsReceiver = seatSets.smsReceivers.has(m.id);

      return {
        ...m,
        duration,
        joinedMs,
        isAdminRole,
        isMemberRole,
        isAdminOnly,
        roleDisplay,
        seats: {
          isShura,
          isAccounts,
          isBankHolder,
          isSmsReceiver,
          hasAnySeat: isShura || isAccounts || isBankHolder,
        },
      };
    });
  }, [members, getMembershipDuration, seatSets, t, locale]);

  const rosterStats = useMemo(() => {
    const participating = enriched.filter((m) => !m.isAdminOnly);
    const committeeSeatedCount = enriched.filter((m) => m.seats.hasAnySeat).length;
    const totalSavedPool = enriched.reduce(
      (sum, m) => sum + (Number(m.totalSaved) || 0),
      0
    );
    const totalApprovedDeposits = enriched.reduce(
      (sum, m) => sum + (Number(m.approvedSavingsCount) || 0),
      0
    );
    const validJoined = participating.filter((m) => m.joinedMs > 0);
    let avgTenureLabel = '—';
    if (validJoined.length > 0) {
      const avgJoinedMs = Math.round(
        validJoined.reduce((sum, m) => sum + m.joinedMs, 0) / validJoined.length
      );
      avgTenureLabel = getMembershipDuration(new Date(avgJoinedMs).toISOString()).label;
    }

    return {
      totalActive: enriched.length,
      participatingCount: participating.length,
      committeeSeatedCount,
      totalSavedPool,
      totalApprovedDeposits,
      avgTenureLabel,
      shuraCount: enriched.filter((m) => m.seats.isShura).length,
      accountsCount: enriched.filter((m) => m.seats.isAccounts).length,
      bankHoldersCount: enriched.filter((m) => m.seats.isBankHolder).length,
      adminsCount: enriched.filter((m) => m.isAdminRole).length,
      membersCount: enriched.filter((m) => m.isMemberRole).length,
    };
  }, [enriched, getMembershipDuration]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = enriched.filter((m) => {
      if (roleFilter === 'shura' && !m.seats.isShura) return false;
      if (roleFilter === 'accounts' && !m.seats.isAccounts) return false;
      if (roleFilter === 'bank_holders' && !m.seats.isBankHolder) return false;
      if (roleFilter === 'admin' && !m.isAdminRole) return false;
      if (roleFilter === 'member' && !m.isMemberRole) return false;
      if (!q) return true;

      const committeeKeywords = [
        m.seats.isShura ? `${t('seatShura')} shura` : '',
        m.seats.isAccounts ? `${t('seatAccounts')} accounts` : '',
        m.seats.isBankHolder ? `${t('seatBankHolder')} bank holder` : '',
        m.seats.isSmsReceiver ? `${t('seatSmsReceiver')} sms` : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return (
        m.name.toLowerCase().includes(q) ||
        m.memberCode.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        m.mobile.toLowerCase().includes(q) ||
        m.roleDisplay.toLowerCase().includes(q) ||
        (m.occupation || '').toLowerCase().includes(q) ||
        (m.companyOrganization || '').toLowerCase().includes(q) ||
        (m.presentDistrict || '').toLowerCase().includes(q) ||
        committeeKeywords.includes(q)
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'name') {
        return a.name.localeCompare(b.name);
      }
      if (sortBy === 'saved') {
        return (
          b.totalSaved - a.totalSaved ||
          a.memberCode.localeCompare(b.memberCode)
        );
      }
      if (sortBy === 'tenure') {
        return (
          (a.joinedMs || Number.MAX_SAFE_INTEGER) - (b.joinedMs || Number.MAX_SAFE_INTEGER) ||
          a.memberCode.localeCompare(b.memberCode)
        );
      }
      if (sortBy === 'newest') {
        return b.joinedMs - a.joinedMs || a.memberCode.localeCompare(b.memberCode);
      }
      return a.memberCode.localeCompare(b.memberCode);
    });
    return sorted;
  }, [enriched, search, roleFilter, sortBy, t]);

  const activeTerm = committees?.activeTerm ?? null;
  const viewerRoleAccess = resolveDashboardRoleAccess(user);
  const isViewerAdmin = viewerRoleAccess.isAdmin;
  const canViewCommittees = canAccessDashboardSection('committees', viewerRoleAccess);

  if (!user) {
    return (
      <section className="rounded-2xl border border-slate-200/85 dark:border-[#123342]/90 bg-white/95 dark:bg-[#021923]/94 p-6 sm:p-8 shadow-xs">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {t('authRequiredTitle')}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {t('authRequiredDesc')}
            </p>
          </div>
        </div>
      </section>
    );
  }

  const filterTabs: ReadonlyArray<{ id: DirectoryFilter; label: string; count: number }> = [
    { id: 'all', label: t('tabAllRoles'), count: rosterStats.totalActive },
    { id: 'shura', label: t('tabShura'), count: rosterStats.shuraCount },
    { id: 'accounts', label: t('tabAccounts'), count: rosterStats.accountsCount },
    { id: 'bank_holders', label: t('tabBankHolders'), count: rosterStats.bankHoldersCount },
    { id: 'admin', label: t('tabAdmins'), count: rosterStats.adminsCount },
    { id: 'member', label: t('tabMembers'), count: rosterStats.membersCount },
  ];

  const renderCommitteeSeatsInline = (m: EnrichedDirectoryMember) => {
    const items: Array<{ label: string; tone: string; isSms?: boolean }> = [];
    if (m.seats.isShura) {
      items.push({
        label: t('seatShura'),
        tone: 'text-emerald-700 dark:text-emerald-300',
      });
    }
    if (m.seats.isAccounts) {
      items.push({
        label: t('seatAccounts'),
        tone: 'text-teal-700 dark:text-teal-300',
      });
    }
    if (m.seats.isBankHolder) {
      items.push({
        label: t('seatBankHolder'),
        tone: 'text-sky-700 dark:text-sky-300',
      });
    }
    if (m.seats.isSmsReceiver) {
      items.push({
        label: t('seatSmsReceiver'),
        tone: 'text-amber-700 dark:text-amber-300',
        isSms: true,
      });
    }
    if (items.length === 0) return null;

    return (
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-medium leading-snug">
        {items.map((item, idx) => (
          <span key={item.label} className={`inline-flex items-center gap-1 ${item.tone}`}>
            {idx > 0 && (
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 mr-0.5">
                ·
              </span>
            )}
            {item.isSms ? (
              <Smartphone className="w-3 h-3 shrink-0" aria-hidden="true" />
            ) : idx === 0 ? (
              <Landmark className="w-3 h-3 shrink-0" aria-hidden="true" />
            ) : null}
            <span>{item.label}</span>
          </span>
        ))}
      </div>
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
      className="space-y-5"
    >
      {/* 1. Directory Header & Cooperative Roster Summary */}
      <section className="jiran-card-sky backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2 text-xs font-medium text-sky-700 dark:text-sky-300">
              <UsersRound className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('eyebrow')}</span>
            </div>
            <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white leading-snug">
              {t('heading')}
            </h2>
            <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
              {activeTerm
                ? t('subtitleWithTerm', {
                    termTitle: activeTerm.title,
                    window: `${formatShortDate(activeTerm.startDate)} – ${formatShortDate(activeTerm.endDate)}`,
                  })
                : t('subtitleDefault')}
            </p>
          </div>

          {onNavigate && (canViewCommittees || isViewerAdmin) && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canViewCommittees && (
                <button
                  type="button"
                  onClick={() => onNavigate('committees')}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white/95 dark:bg-[#01141C] hover:bg-slate-50 dark:hover:bg-[#052735] text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Landmark className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span>{t('openCommittees')}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                </button>
              )}
              {isViewerAdmin && (
                <button
                  type="button"
                  onClick={() => onNavigate('member-registry')}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/80 dark:bg-sky-950/35 hover:bg-sky-100/80 dark:hover:bg-sky-900/45 text-xs font-semibold text-sky-800 dark:text-sky-300 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <span>{t('manageRegistry')}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Integrated 4-Column Roster Summary Strip (Unboxed, Tabular Numerals) */}
        <div className="pt-4 border-t border-slate-200/75 dark:border-[#123342]/80 grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-3.5">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t('kpiVerifiedActive')}
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-bold tabular-nums text-slate-900 dark:text-white">
              {loading && members.length === 0 ? <Skeleton width={48} height={22} /> : rosterStats.totalActive}
            </div>
            <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              {t('kpiKycStanding', { participating: rosterStats.participatingCount })}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t('kpiCommitteeSeated')}
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-bold tabular-nums text-slate-900 dark:text-white">
              {loading && members.length === 0 ? (
                <Skeleton width={48} height={22} />
              ) : (
                rosterStats.committeeSeatedCount
              )}
            </div>
            <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 truncate">
              {activeTerm
                ? t('kpiCommitteeTermDesc', { term: activeTerm.title })
                : t('kpiNoActiveTerm')}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t('kpiTotalSaved')}
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {loading && members.length === 0 ? (
                <Skeleton width={110} height={22} />
              ) : (
                formatMoney(rosterStats.totalSavedPool, ccy)
              )}
            </div>
            <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              {t('kpiApprovedDepositsDesc', { count: rosterStats.totalApprovedDeposits })}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t('kpiAvgMembership')}
            </div>
            <div className="mt-1 font-mono text-lg sm:text-xl font-bold tabular-nums text-slate-900 dark:text-white">
              {loading && members.length === 0 ? (
                <Skeleton width={90} height={22} />
              ) : (
                rosterStats.avgTenureLabel
              )}
            </div>
            <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              {t('kpiVerifiedTenure')}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Search, Governance Filters, Sort & View Controls */}
      <section className="jiran-card-slate rounded-2xl border p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 lg:max-w-sm">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchAria')}
              className="pl-10 pr-3.5 py-2 min-h-[44px] sm:min-h-[40px] text-sm sm:text-[13px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/75 dark:bg-[#01141C] w-full focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5">
            {!loading && members.length > 0 && (
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mr-1">
                {t('showingCount', { shown: filteredMembers.length, total: members.length })}
              </span>
            )}

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              <span className="sr-only">{t('sortLabel')}</span>
              <select
                aria-label={t('sortLabel')}
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as DirectorySort)}
                className="min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/75 dark:bg-[#01141C] px-3 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 cursor-pointer"
              >
                <option value="code">{t('sortCode')}</option>
                <option value="name">{t('sortName')}</option>
                <option value="saved">{t('sortSaved')}</option>
                <option value="tenure">{t('sortTenure')}</option>
                <option value="newest">{t('sortNewest')}</option>
              </select>
            </label>

            {/* Desktop View Mode Toggle */}
            <div
              role="group"
              aria-label="Directory layout"
              className="hidden lg:inline-flex items-center gap-1 p-1 rounded-xl border border-slate-200/85 dark:border-slate-700/80 bg-slate-100/80 dark:bg-[#01141C]"
            >
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                aria-pressed={viewMode === 'cards'}
                className={`inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  viewMode === 'cards'
                    ? 'bg-white dark:bg-[#082b39] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('viewCards')}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-pressed={viewMode === 'table'}
                className={`inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-white dark:bg-[#082b39] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('viewTable')}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Governance & Role Filter Tabs */}
        <div
          role="tablist"
          aria-label="Filter members by governance committee or role"
          className="flex flex-nowrap overflow-x-auto no-scrollbar items-center gap-1 p-1 bg-slate-100/85 dark:bg-[#01141C] border border-slate-200/75 dark:border-[#123342]/80 rounded-xl w-full lg:w-fit"
        >
          {filterTabs.map((tab) => {
            const active = roleFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setRoleFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] sm:min-h-[34px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-[#082b39] text-slate-900 dark:text-white shadow-xs ring-1 ring-emerald-500/20'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    active
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-300 flex flex-wrap items-center justify-between gap-2"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadDirectory(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{tCommon('retry')}</span>
            </button>
          </div>
        )}
      </section>

      {/* 3. Directory Content: Loading / Empty / Cards / Table */}
      {loading ? (
        viewMode === 'table' ? (
          <section className="hidden lg:block jiran-card-slate rounded-2xl border p-5 space-y-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="grid grid-cols-12 gap-4 items-center py-2">
                <div className="col-span-4 flex items-center gap-3">
                  <Skeleton width={40} height={40} borderRadius={10} />
                  <div className="flex-1 space-y-1">
                    <Skeleton width="68%" height={14} />
                    <Skeleton width="44%" height={12} />
                  </div>
                </div>
                <div className="col-span-3">
                  <Skeleton height={16} />
                </div>
                <div className="col-span-3">
                  <Skeleton height={16} />
                </div>
                <div className="col-span-2">
                  <Skeleton height={16} />
                </div>
              </div>
            ))}
          </section>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className="jiran-card-slate rounded-2xl border p-4 sm:p-5 space-y-4"
              >
                <div className="flex items-start gap-3">
                  <Skeleton width={44} height={44} borderRadius={12} />
                  <div className="flex-1 space-y-1.5">
                    <Skeleton width="68%" height={16} />
                    <Skeleton width="52%" height={12} />
                  </div>
                </div>
                <div className="space-y-2 pt-2 border-t border-slate-200/80 dark:border-[#123342]/70">
                  <Skeleton width="82%" height={13} />
                  <Skeleton width="58%" height={13} />
                </div>
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/80 dark:border-[#123342]/70">
                  <Skeleton height={38} borderRadius={12} />
                  <Skeleton height={38} borderRadius={12} />
                </div>
              </div>
            ))}
          </div>
        )
      ) : filteredMembers.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 dark:border-[#123342] bg-white/90 dark:bg-[#021923]/80 p-8 sm:p-10 text-center space-y-2.5">
          <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-[#01141C] border border-slate-200/80 dark:border-[#123342] inline-flex items-center justify-center mx-auto">
            <UsersRound className="w-5 h-5 text-slate-400 dark:text-slate-500" aria-hidden="true" />
          </div>
          <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
            {t('emptyTitle')}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {t('emptyDesc')}
          </p>
          {(search || roleFilter !== 'all') && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setRoleFilter('all');
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#01141C] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#052735] cursor-pointer transition-colors"
              >
                {tCommon('resetFilters')}
              </button>
            </div>
          )}
        </section>
      ) : (
        <>
          {/* Cards Grid (Always used < lg, and on lg+ when viewMode === 'cards') */}
          <div
            className={`${
              viewMode === 'table' ? 'lg:hidden' : ''
            } grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5`}
          >
            {filteredMembers.map((m) => {
              const photoBroken = brokenPhotos[m.id];
              const isKycLoading = loadingKycMemberId === m.id;
              const professionLine = [m.occupation, m.companyOrganization]
                .filter(Boolean)
                .join(' · ');
              const memberCardSurfaceClass = m.seats.isShura
                ? 'jiran-card-emerald'
                : m.seats.isAccounts
                  ? 'jiran-card-teal'
                  : m.seats.isBankHolder
                    ? 'jiran-card-sky'
                    : m.isAdminRole
                      ? 'jiran-card-violet'
                      : 'jiran-card-slate';

              return (
                <article
                  key={m.id}
                  className={`${memberCardSurfaceClass} rounded-2xl border p-4 sm:p-5 flex flex-col justify-between gap-4 transition-all duration-150`}
                >
                  <div className="space-y-3">
                    {/* Member Identity Row */}
                    <div className="flex items-start gap-3">
                      {m.photoUrl && !photoBroken ? (
                        <img
                          src={m.photoUrl}
                          alt={m.name}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setBrokenPhotos((prev) => ({ ...prev, [m.id]: true }))
                          }
                          className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/70 flex items-center justify-center text-xs font-bold text-emerald-700 dark:text-emerald-300 shrink-0">
                          {getInitials(m.name)}
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {onViewMemberProfile ? (
                            <button
                              type="button"
                              onClick={() => onViewMemberProfile(m.id)}
                              className="font-display text-[15px] font-bold text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-300 text-left truncate transition-colors cursor-pointer"
                            >
                              {m.name}
                            </button>
                          ) : (
                            <h3 className="font-display text-[15px] font-bold text-slate-900 dark:text-white truncate">
                              {m.name}
                            </h3>
                          )}
                          {m.id === user.id && (
                            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
                              {t('youBadge')}
                            </span>
                          )}
                        </div>

                        {/* Unboxed Metadata Line */}
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {m.memberCode && (
                            <>
                              <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                                {m.memberCode}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span>{m.roleDisplay}</span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{t('verifiedBadge')}</span>
                          </span>
                        </div>

                        {/* Active Committee Seats */}
                        {renderCommitteeSeatsInline(m)}
                      </div>
                    </div>

                    {/* Profession, District & Contact */}
                    <div className="pt-3 border-t border-slate-200/75 dark:border-[#123342]/75 space-y-1.5 text-xs">
                      {professionLine && (
                        <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 truncate">
                          <Briefcase className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                          <span className="truncate">{professionLine}</span>
                        </div>
                      )}
                      {m.presentDistrict && (
                        <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300 truncate">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                          <span className="truncate">{m.presentDistrict}</span>
                        </div>
                      )}
                      <a
                        href={toSafeHref(`mailto:${m.email}`, { allowMailtoTel: true })}
                        className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-mono truncate hover:text-emerald-700 dark:hover:text-emerald-300 hover:underline"
                      >
                        <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span className="truncate">{m.email}</span>
                      </a>
                      <a
                        href={toSafeHref(`tel:${m.mobile}`, { allowMailtoTel: true })}
                        className="flex items-center gap-2 text-slate-600 dark:text-slate-400 font-mono tabular-nums hover:text-emerald-700 dark:hover:text-emerald-300 hover:underline"
                      >
                        <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span>{m.mobile}</span>
                      </a>
                    </div>
                  </div>

                  {/* Financial & Tenure Summary + Card Actions */}
                  <div className="space-y-3 pt-3 border-t border-slate-200/75 dark:border-[#123342]/75">
                    <div className="flex items-end justify-between gap-3">
                      <div>
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          {t('colTotalSaved')}
                        </div>
                        {m.isAdminOnly ? (
                          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                            {t('governanceAccount')}
                          </div>
                        ) : (
                          <>
                            <div className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400 text-sm sm:text-[15px]">
                              {formatMoney(m.totalSaved, ccy)}
                            </div>
                            <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {t('depositsCount', {
                                count: m.approvedSavingsCount,
                                label:
                                  m.approvedSavingsCount === 1
                                    ? t('depositSingular')
                                    : t('depositPlural'),
                              })}
                            </div>
                          </>
                        )}
                      </div>

                      <div className="text-right shrink-0">
                        <div className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                          {m.duration.label}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          {t('sinceDate', { date: formatShortDate(m.joinedAt) })}
                        </div>
                      </div>
                    </div>

                    <div
                      className={`grid gap-2 ${
                        onViewMemberProfile ? 'grid-cols-2' : 'grid-cols-1'
                      }`}
                    >
                      {onViewMemberProfile && (
                        <button
                          type="button"
                          onClick={() => onViewMemberProfile(m.id)}
                          className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#01141C] text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#052735] hover:border-teal-300 dark:hover:border-teal-700 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                        >
                          <UserIcon className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
                          <span>{t('viewProfile')}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isKycLoading}
                        onClick={() => void handleOpenKycPreview(m.id)}
                        className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-emerald-950/35 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/45 hover:border-emerald-300 dark:hover:border-emerald-700 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60 transition-colors"
                      >
                        {isKycLoading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span>{t('viewKyc')}</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Desktop Ledger Table View (lg+ when viewMode === 'table') */}
          {viewMode === 'table' && (
            <section className="hidden lg:block jiran-card-slate rounded-2xl border overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-[#123342]/90 bg-slate-50/90 dark:bg-[#01141C] text-xs font-semibold text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">{t('colVerifiedMember')}</th>
                      <th className="py-3 px-4">{t('colRoleCommittees')}</th>
                      <th className="py-3 px-4">{t('colContactDetails')}</th>
                      <th className="py-3 px-4">{t('colMembershipDuration')}</th>
                      <th className="py-3 px-4 text-right">{t('colTotalSaved')}</th>
                      <th className="py-3 px-4 text-right">{t('colActions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-[#123342]/75">
                    {filteredMembers.map((m) => {
                      const photoBroken = brokenPhotos[m.id];
                      const isKycLoading = loadingKycMemberId === m.id;
                      const professionLine = [m.occupation, m.companyOrganization]
                        .filter(Boolean)
                        .join(' · ');

                      return (
                        <tr
                          key={m.id}
                          className="hover:bg-emerald-50/45 dark:hover:bg-emerald-950/25 transition-colors"
                        >
                          <td className="py-3 px-4 align-top">
                            <div className="flex items-start gap-3">
                              {m.photoUrl && !photoBroken ? (
                                <img
                                  src={m.photoUrl}
                                  alt={m.name}
                                  referrerPolicy="no-referrer"
                                  onError={() =>
                                    setBrokenPhotos((prev) => ({ ...prev, [m.id]: true }))
                                  }
                                  className="w-9 h-9 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800"
                                />
                              ) : (
                                <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 flex items-center justify-center text-xs font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                                  {getInitials(m.name)}
                                </div>
                              )}
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex items-center gap-1.5">
                                  {onViewMemberProfile ? (
                                    <button
                                      type="button"
                                      onClick={() => onViewMemberProfile(m.id)}
                                      className="font-semibold text-sm text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer transition-colors"
                                    >
                                      {m.name}
                                    </button>
                                  ) : (
                                    <span className="font-semibold text-sm text-slate-900 dark:text-white">
                                      {m.name}
                                    </span>
                                  )}
                                  {m.id === user.id && (
                                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                                      {t('youBadge')}
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                                  {m.memberCode && (
                                    <>
                                      <span className="font-mono font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                                        {m.memberCode}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                    </>
                                  )}
                                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                    <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                    <span>{t('verifiedBadge')}</span>
                                  </span>
                                </div>
                                {professionLine && (
                                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                                    {professionLine}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-4 align-top space-y-1">
                            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                              {m.roleDisplay}
                            </div>
                            {renderCommitteeSeatsInline(m)}
                          </td>

                          <td className="py-3 px-4 align-top space-y-1 text-xs">
                            <a
                              href={toSafeHref(`mailto:${m.email}`, { allowMailtoTel: true })}
                              className="flex items-center gap-1.5 text-slate-800 dark:text-slate-200 font-mono hover:underline"
                            >
                              <Mail className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                              <span className="truncate max-w-[210px]">{m.email}</span>
                            </a>
                            <a
                              href={toSafeHref(`tel:${m.mobile}`, { allowMailtoTel: true })}
                              className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400 font-mono tabular-nums hover:underline"
                            >
                              <Phone className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                              <span>{m.mobile}</span>
                            </a>
                            {m.presentDistrict && (
                              <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                                <MapPin className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                                <span>{m.presentDistrict}</span>
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-4 align-top whitespace-nowrap">
                            <div className="font-semibold text-slate-900 dark:text-white font-mono tabular-nums">
                              {m.duration.label}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                              {t('sinceDate', { date: formatShortDate(m.joinedAt) })}
                            </div>
                          </td>

                          <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                            {m.isAdminOnly ? (
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                {t('governanceAccount')}
                              </span>
                            ) : (
                              <>
                                <div className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400 text-sm">
                                  {formatMoney(m.totalSaved, ccy)}
                                </div>
                                <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                                  {t('depositsCount', {
                                    count: m.approvedSavingsCount,
                                    label:
                                      m.approvedSavingsCount === 1
                                        ? t('depositSingular')
                                        : t('depositPlural'),
                                  })}
                                </div>
                              </>
                            )}
                          </td>

                          <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {onViewMemberProfile && (
                                <button
                                  type="button"
                                  onClick={() => onViewMemberProfile(m.id)}
                                  className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#01141C] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#052735] hover:border-teal-300 dark:hover:border-teal-700 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                                >
                                  <UserIcon className="w-3 h-3 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                                  <span>{t('viewProfile')}</span>
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={isKycLoading}
                                onClick={() => void handleOpenKycPreview(m.id)}
                                className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-emerald-950/35 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/45 hover:border-emerald-300 dark:hover:border-emerald-700 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-60 transition-colors"
                              >
                                {isKycLoading ? (
                                  <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                ) : (
                                  <FileText className="w-3 h-3" aria-hidden="true" />
                                )}
                                <span>{t('viewKyc')}</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {/* KYC & Digital Agreement Preview Modal */}
      <ActionModal
        open={Boolean(kycPreview)}
        mode="notice"
        tone="slate"
        maxWidthClass="max-w-4xl"
        title={kycPreview ? t('kycPreviewTitle', { name: kycPreview.applicantName }) : ''}
        description={t('kycPreviewDesc')}
        customContent={
          kycPreview ? (
            kycPreview.registrationDetails ? (
              <MemberAgreementPaperPreview
                applicantName={kycPreview.applicantName}
                email={kycPreview.email}
                memberCode={kycPreview.memberCode}
                status={kycPreview.status}
                submittedAt={kycPreview.submittedAt}
                fundName={kycPreview.fundName || 'Jiran Housing Fund'}
                registrationDetails={kycPreview.registrationDetails}
                footerRightText={t('a4FormatFooter')}
              />
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 p-6 text-center space-y-1.5">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {t('kycUnavailableTitle')}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {t('kycUnavailableDesc')}
                </p>
              </div>
            )
          ) : undefined
        }
        secondaryAction={
          kycPreview?.registrationDetails
            ? {
                label: t('downloadKycPdf'),
                loading: downloadingKycPdf,
                onClick: () => {
                  void handleDownloadKycPdf();
                },
              }
            : undefined
        }
        confirmLabel={tCommon('close')}
        onClose={() => setKycPreview(null)}
      />
    </motion.div>
  );
}
