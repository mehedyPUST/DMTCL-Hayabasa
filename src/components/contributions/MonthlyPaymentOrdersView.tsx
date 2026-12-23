'use client';

import { Fragment, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowUpRight,
  Bell,
  Building2,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Copy,
  FileDown,
  Landmark,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  UsersRound,
  Wallet,
  X,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import { queryKeys } from '../../lib/queryKeys.ts';
import type {
  FundConfig,
  MonthlyPaymentOrderKind,
  MonthlyPaymentOrderRow,
  MonthlyPaymentOrderStatus,
  PublicUser,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import {
  formatBillingMonth,
  formatDateTime,
  formatMoney,
  formatShortDate,
  getDhakaCurrentYearMonth,
  round2,
} from '../../utils/format.ts';
import { exportMonthlyPaymentOrdersPdf } from '../../utils/monthlyPaymentOrdersPdf.ts';
import { useToast } from '../layout/ToastProvider.tsx';

export interface MonthlyPaymentOrdersViewProps {
  user: PublicUser;
  config: FundConfig | null;
  isGovernanceCommittee?: boolean;
  embedded?: boolean;
  controlledMonth?: string;
  onMonthChange?: (month: string) => void;
  showBottomIssueBar?: boolean;
  onNavigateToMyPayment?: () => void;
  onNavigateToCommittees?: () => void;
  onNavigateToNotifications?: () => void;
  onNavigateToP2pDesk?: () => void;
  onViewMemberProfile?: (memberId: string) => void;
}

type StatusFilter = 'all' | MonthlyPaymentOrderStatus;
type KindFilter = 'all' | MonthlyPaymentOrderKind;

const STATUS_TABS: readonly StatusFilter[] = [
  'all',
  'central_due',
  'p2p_assigned',
  'split',
  'in_review',
  'settled',
] as const;

async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function formatMonthDisplay(ym: string, locale: string): string {
  const match = ym.match(/^(\d{4})-(\d{2})$/);
  if (!match) return formatBillingMonth(ym);
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return new Intl.DateTimeFormat(locale === 'bn' ? 'bn-BD' : 'en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function statusTextClasses(status: MonthlyPaymentOrderStatus): {
  text: string;
  dot: string;
} {
  switch (status) {
    case 'settled':
      return {
        text: 'text-emerald-700 dark:text-emerald-400',
        dot: 'bg-emerald-500',
      };
    case 'in_review':
      return {
        text: 'text-indigo-700 dark:text-indigo-300',
        dot: 'bg-indigo-500',
      };
    case 'p2p_assigned':
      return {
        text: 'text-sky-700 dark:text-sky-300',
        dot: 'bg-sky-500',
      };
    case 'split':
      return {
        text: 'text-amber-700 dark:text-amber-300',
        dot: 'bg-amber-500',
      };
    case 'central_due':
    default:
      return {
        text: 'text-rose-700 dark:text-rose-300',
        dot: 'bg-rose-500',
      };
  }
}

export function MonthlyPaymentOrdersView({
  user,
  config,
  isGovernanceCommittee = false,
  embedded = false,
  controlledMonth,
  onMonthChange,
  showBottomIssueBar = false,
  onNavigateToMyPayment,
  onNavigateToCommittees,
  onNavigateToNotifications,
  onNavigateToP2pDesk,
  onViewMemberProfile,
}: MonthlyPaymentOrdersViewProps) {
  const t = useTranslations('MonthlyPaymentOrders');
  const locale = useLocale();
  const toast = useToast();
  const queryClient = useQueryClient();

  const initialMonth = useMemo(() => getDhakaCurrentYearMonth().monthKey, []);
  const [internalMonth, setInternalMonth] = useState<string>(initialMonth);
  const selectedMonth = controlledMonth || internalMonth;
  const setSelectedMonth = (next: string) => {
    setInternalMonth(next);
    onMonthChange?.(next);
  };
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [expandedMemberIds, setExpandedMemberIds] = useState<Record<string, boolean>>({});
  const [copiedAccount, setCopiedAccount] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [issueDialogOpen, setIssueDialogOpen] = useState(false);
  const [issueNote, setIssueNote] = useState('');
  const [notifyMembers, setNotifyMembers] = useState(true);

  const query = useQuery({
    queryKey: queryKeys.dashboard.monthlyPaymentOrders(selectedMonth),
    queryFn: () => api.getMonthlyPaymentOrders(selectedMonth),
    staleTime: 30_000,
  });

  const issueMutation = useMutation({
    mutationFn: () =>
      api.issueMonthlyPaymentOrders({
        month: selectedMonth,
        note: issueNote.trim() || undefined,
        notifyMembers,
      }),
    onSuccess: (res) => {
      queryClient.setQueryData(queryKeys.dashboard.monthlyPaymentOrders(selectedMonth), {
        report: res.report,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.notifications() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.overview() });
      setIssueDialogOpen(false);
      setIssueNote('');
      toast.success(
        res.report.issuedMeta && res.report.issuedMeta.version > 1
          ? t('issuance.reissueSuccessTitle')
          : t('issuance.successTitle'),
        t('issuance.successDesc', {
          month: formatMonthDisplay(selectedMonth, locale),
          count: res.notifiedCount,
        })
      );
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : t('issuance.errorFallback');
      toast.error(t('issuance.errorTitle'), msg);
    },
  });

  const report = query.data?.report ?? null;
  const currency = report?.currency || config?.currency || 'BDT';
  const currentMonthKey = report?.currentMonthKey || initialMonth;
  const availableMonths = report?.availableMonths || [selectedMonth];

  const earliestMonth = availableMonths[availableMonths.length - 1] || selectedMonth;
  const canGoPrev = selectedMonth > earliestMonth;
  const canGoNext = selectedMonth < currentMonthKey;

  const canShowSchedule = Boolean(report && (report.issued || report.isDraftPreview));
  const latestIssuedMonth = report?.issuedMonths?.[0] ?? null;

  const statusLabel = (status: MonthlyPaymentOrderStatus): string => {
    switch (status) {
      case 'settled':
        return t('status.settled');
      case 'in_review':
        return t('status.inReview');
      case 'p2p_assigned':
        return t('status.p2pAssigned');
      case 'split':
        return t('status.split');
      case 'central_due':
      default:
        return t('status.centralDue');
    }
  };

  const routeLabel = (row: MonthlyPaymentOrderRow): string => {
    const p2pCodes = Array.from(new Set(row.p2pDestinations.map((d) => d.recipientCode)));
    if (row.route === 'none') {
      return row.totalInFlightSubmitted > 0 ? t('route.verifyingP2p') : t('route.none');
    }
    if (row.route === 'central') {
      return t('route.centralBank');
    }
    if (row.route === 'p2p') {
      return p2pCodes.length > 0
        ? t('route.p2pDirect', { codes: p2pCodes.join(', ') })
        : t('route.p2pLabel');
    }
    return p2pCodes.length > 0
      ? t('route.splitWithCodes', { codes: p2pCodes.join(', ') })
      : t('route.splitLabel');
  };

  const filteredRows = useMemo(() => {
    const allRows = report?.rows ?? [];
    const q = searchQuery.trim().toLowerCase();
    return allRows.filter((row) => {
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (kindFilter !== 'all' && row.orderKind !== kindFilter) return false;
      if (!q) return true;
      const haystacks = [
        row.orderRef,
        row.memberCode,
        row.memberName || '',
        ...row.p2pDestinations.map((d) => d.recipientCode),
        ...row.p2pDestinations.map((d) => d.recipientName || ''),
      ];
      return haystacks.some((h) => h.toLowerCase().includes(q));
    });
  }, [report?.rows, searchQuery, statusFilter, kindFilter]);

  const statusCounts = useMemo(() => {
    const counts: Record<StatusFilter, number> = {
      all: 0,
      central_due: 0,
      p2p_assigned: 0,
      split: 0,
      in_review: 0,
      settled: 0,
    };
    for (const row of report?.rows ?? []) {
      counts.all += 1;
      counts[row.status] += 1;
    }
    return counts;
  }, [report?.rows]);

  const filteredTotals = useMemo(
    () =>
      filteredRows.reduce(
        (acc, r) => ({
          savingsDue: round2(acc.savingsDue + r.savingsDueBeforeP2p),
          kistiDue: round2(acc.kistiDue + r.kistiDueBeforeP2p),
          totalOrder: round2(acc.totalOrder + r.totalOrderBeforeP2p),
          p2pAssigned: round2(acc.p2pAssigned + r.totalP2pAssigned),
          centralDue: round2(acc.centralDue + r.totalCentralDue),
        }),
        { savingsDue: 0, kistiDue: 0, totalOrder: 0, p2pAssigned: 0, centralDue: 0 }
      ),
    [filteredRows]
  );

  const isFiltered =
    statusFilter !== 'all' || kindFilter !== 'all' || searchQuery.trim().length > 0;

  const activeFilterLabel = useMemo(() => {
    const parts: string[] = [];
    if (statusFilter !== 'all') parts.push(statusLabel(statusFilter));
    if (kindFilter !== 'all') parts.push(t(`kind.${kindFilter}`));
    if (searchQuery.trim()) parts.push(`"${searchQuery.trim()}"`);
    return parts.join(' · ');
  }, [statusFilter, kindFilter, searchQuery, t]);

  const toggleExpand = (memberId: string) => {
    setExpandedMemberIds((prev) => ({
      ...prev,
      [memberId]: !prev[memberId],
    }));
  };

  const handleCopyCentralAccount = async () => {
    const num = report?.centralAccount?.accountNumber?.trim();
    if (!num) return;
    const ok = await copyTextSafe(num);
    if (ok) {
      setCopiedAccount(true);
      toast.success(t('centralBar.copiedTitle'), t('centralBar.copiedDesc', { number: num }));
      setTimeout(() => setCopiedAccount(false), 2000);
    } else {
      toast.error(t('centralBar.copyFailed'));
    }
  };

  const handleDownloadPdf = async () => {
    if (!report || !canShowSchedule) return;
    try {
      setExportingPdf(true);
      await exportMonthlyPaymentOrdersPdf({
        report,
        rows: filteredRows,
        isFiltered,
        filterLabel: activeFilterLabel || undefined,
        preparedBy: user,
      });
      toast.success(
        t('pdf.successTitle'),
        t('pdf.successDesc', {
          month: formatMonthDisplay(report.month, locale),
          count: filteredRows.length,
        })
      );
    } catch (err) {
      console.error('Monthly payment orders PDF error:', err);
      toast.error(t('pdf.errorTitle'));
    } finally {
      setExportingPdf(false);
    }
  };

  const shiftMonth = (direction: -1 | 1) => {
    setIssueDialogOpen(false);
    if (!report) {
      const idx = availableMonths.indexOf(selectedMonth);
      const next = availableMonths[idx - direction];
      if (next) setSelectedMonth(next);
      return;
    }
    const target = direction === -1 ? report.previousMonth : report.nextMonth;
    if (direction === -1 && canGoPrev) {
      setSelectedMonth(target >= earliestMonth ? target : earliestMonth);
    } else if (direction === 1 && canGoNext) {
      setSelectedMonth(target <= currentMonthKey ? target : currentMonthKey);
    }
  };

  const centralAccount = report?.centralAccount ?? config?.centralAccount ?? null;

  return (
    <div className={embedded ? 'space-y-4 p-4 sm:p-6' : 'space-y-4'}>
      {/* Header Toolbar */}
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="text-xs text-slate-600 dark:text-slate-300 font-medium">
            {report?.issued && report.issuedMeta ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <Check className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {t('issuance.issuedLine', {
                    month: formatMonthDisplay(report.month, locale),
                    version: report.issuedMeta.version,
                  })}
                </span>
              </span>
            ) : report?.isDraftPreview ? (
              <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                <span>{t('issuance.draftTitle')}</span>
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => query.refetch()}
              disabled={query.isFetching}
              aria-label={t('controls.refresh')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#234556] bg-white dark:bg-[#071A24] px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#113142] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${query.isFetching ? 'animate-spin' : ''}`} />
              <span>{t('controls.refresh')}</span>
            </button>

            {canShowSchedule && (
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={!report || query.isLoading || exportingPdf}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#234556] bg-white dark:bg-[#071A24] px-3 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#113142] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileDown className="h-3.5 w-3.5" />
                <span>{exportingPdf ? t('controls.generatingPdf') : t('controls.downloadPdf')}</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200/85 dark:border-[#1E3B4A] bg-white dark:bg-[#0B2330] p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 dark:bg-[#113142] text-slate-700 dark:text-sky-300 border border-slate-200/70 dark:border-[#244A5C]">
                  <ClipboardList className="h-4.5 w-4.5" />
                </div>
                <div className="min-w-0">
                  <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 truncate">
                    {t('title')}
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                    {t('subtitle')}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Month Switcher */}
              <div className="flex items-center rounded-lg border border-slate-200 dark:border-[#234556] bg-slate-50 dark:bg-[#071A24] overflow-hidden">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  disabled={!canGoPrev || query.isFetching}
                  aria-label={t('controls.prevMonth')}
                  className="flex h-10 w-10 items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-[#113142] disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <select
                  value={selectedMonth}
                  onChange={(e) => {
                    setIssueDialogOpen(false);
                    setSelectedMonth(e.target.value);
                  }}
                  aria-label={t('controls.selectMonth')}
                  className="h-10 bg-transparent px-2 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none cursor-pointer"
                >
                  {availableMonths.map((ym) => (
                    <option
                      key={ym}
                      value={ym}
                      className="bg-white text-slate-900 dark:bg-[#0B2330] dark:text-slate-100"
                    >
                      {formatMonthDisplay(ym, locale)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  disabled={!canGoNext || query.isFetching}
                  aria-label={t('controls.nextMonth')}
                  className="flex h-10 w-10 items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-[#113142] disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => query.refetch()}
                disabled={query.isFetching}
                aria-label={t('controls.refresh')}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#234556] bg-white dark:bg-[#071A24] px-3 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#113142] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{t('controls.refresh')}</span>
              </button>

              {canShowSchedule && (
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={!report || query.isLoading || exportingPdf}
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-500 px-3.5 text-sm font-medium text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-emerald-400 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                >
                  <FileDown className="h-4 w-4" />
                  <span>{exportingPdf ? t('controls.generatingPdf') : t('controls.downloadPdf')}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Loading Skeleton */}
      {query.isLoading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="rounded-xl border border-slate-200/80 dark:border-[#1E3B4A] bg-white dark:bg-[#0B2330] p-4"
              >
                <Skeleton height={12} width="55%" />
                <Skeleton height={24} width="72%" className="mt-2" />
                <Skeleton height={11} width="65%" className="mt-2" />
              </div>
            ))}
          </div>
          <div className="rounded-xl border border-slate-200/80 dark:border-[#1E3B4A] bg-white dark:bg-[#0B2330] p-4">
            <Skeleton count={6} height={36} className="mb-2" />
          </div>
        </div>
      ) : query.isError ? (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-[#0B2330] p-6 text-center space-y-3">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400">
            <AlertCircle className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {t('error.title')}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {t('error.description')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => query.refetch()}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 text-sm font-medium text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
          >
            <RefreshCw className="h-4 w-4" />
            <span>{t('error.retry')}</span>
          </button>
        </div>
      ) : report && !report.issued && !report.isDraftPreview ? (
        /* Unissued State for Non-Issuers (General Members, Shura, Bank Holders) */
        <div className="rounded-xl border border-slate-200/85 dark:border-[#1E3B4A] bg-white dark:bg-[#0B2330] px-6 py-12 sm:px-10 sm:py-16">
          <div className="mx-auto max-w-xl text-center space-y-5">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/80 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300">
              <CalendarClock className="h-6 w-6" />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {formatMonthDisplay(report.month, locale)} · {t('pendingState.kicker')}
              </p>
              <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
                {t('pendingState.title')}
              </h2>
              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {t('pendingState.description', {
                  month: formatMonthDisplay(report.month, locale),
                })}
              </p>
            </div>

            <div className="mx-auto max-w-md border-t border-b border-slate-200/80 dark:border-[#1A3544] py-3 text-xs text-slate-600 dark:text-slate-300 flex items-center justify-center gap-2">
              <Bell className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
              <span>{t('pendingState.notifyHint')}</span>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => query.refetch()}
                disabled={query.isFetching}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-500 px-4 text-sm font-medium text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-emerald-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-4 w-4 ${query.isFetching ? 'animate-spin' : ''}`} />
                <span>{t('pendingState.checkAgain')}</span>
              </button>

              {latestIssuedMonth && latestIssuedMonth !== report.month && (
                <button
                  type="button"
                  onClick={() => setSelectedMonth(latestIssuedMonth)}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 dark:border-[#234556] bg-white dark:bg-[#071A24] px-4 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#113142] transition-colors whitespace-nowrap shrink-0"
                >
                  <span>
                    {t('pendingState.viewLatestIssued', {
                      month: formatMonthDisplay(latestIssuedMonth, locale),
                    })}
                  </span>
                </button>
              )}

              {(onNavigateToCommittees || onNavigateToNotifications) && (
                <button
                  type="button"
                  onClick={onNavigateToCommittees || onNavigateToNotifications}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 dark:border-[#234556] bg-white dark:bg-[#071A24] px-4 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#113142] transition-colors whitespace-nowrap shrink-0"
                >
                  <UsersRound className="h-4 w-4" />
                  <span>{t('pendingState.contactAccounts')}</span>
                </button>
              )}
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('pendingState.revisitHint')}
            </p>
          </div>
        </div>
      ) : report ? (
        <>
          {/* Draft Preview / Official Issued Governance Bar (hidden at top when bottom issue bar is active) */}
          {!showBottomIssueBar && report.isDraftPreview && report.canIssue ? (
            <div className="rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/75 dark:bg-[#231B0B] p-4 space-y-3">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    <CalendarClock className="h-4 w-4 shrink-0" />
                    <span>{t('issuance.draftTitle')}</span>
                    <span className="font-normal text-amber-700/90 dark:text-amber-200/80">
                      · {formatMonthDisplay(report.month, locale)}
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-amber-900/90 dark:text-amber-100/90">
                    {t('issuance.draftDesc')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onNavigateToP2pDesk && (
                    <button
                      type="button"
                      onClick={onNavigateToP2pDesk}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-[#171208] px-3.5 text-sm font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-[#2B220F] transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>{t('issuance.manageP2pBtn')}</span>
                      <ArrowUpRight className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIssueNote('');
                      setNotifyMembers(true);
                      setIssueDialogOpen((prev) => !prev);
                    }}
                    className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-500 px-4 text-sm font-medium text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Send className="h-4 w-4" />
                    <span>{t('issuance.issueBtn')}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : !showBottomIssueBar && report.issued && report.issuedMeta ? (
            <div className="rounded-xl border border-emerald-200/85 dark:border-emerald-800/60 bg-emerald-50/55 dark:bg-[#08241E] px-4 py-3">
              <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
                <div className="space-y-0.5 text-xs sm:text-sm">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-medium text-emerald-900 dark:text-emerald-200">
                    <Check className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                    <span>
                      {t('issuance.issuedLine', {
                        month: formatMonthDisplay(report.month, locale),
                        version: report.issuedMeta.version,
                      })}
                    </span>
                    <span aria-hidden="true" className="text-emerald-600/60">
                      ·
                    </span>
                    <span className="font-mono text-xs tabular-nums text-emerald-800 dark:text-emerald-300">
                      {formatDateTime(report.issuedMeta.updatedAt || report.issuedMeta.issuedAt)}
                    </span>
                    <span aria-hidden="true" className="text-emerald-600/60">
                      ·
                    </span>
                    <span className="font-mono text-xs text-emerald-800 dark:text-emerald-300">
                      {report.issuedMeta.issuedByCode}
                    </span>
                  </div>
                  {report.issuedMeta.note && (
                    <p className="text-xs text-emerald-800/90 dark:text-emerald-200/85 pl-6">
                      “{report.issuedMeta.note}”
                    </p>
                  )}
                </div>

                {report.canIssue && (
                  <button
                    type="button"
                    onClick={() => {
                      setIssueNote(report.issuedMeta?.note || '');
                      setNotifyMembers(true);
                      setIssueDialogOpen((prev) => !prev);
                    }}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-300/90 dark:border-emerald-700 bg-white dark:bg-[#0B3229] px-3 text-xs font-medium text-emerald-900 dark:text-emerald-200 hover:bg-emerald-50 dark:hover:bg-[#0F4035] transition-colors whitespace-nowrap"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{t('issuance.reissueBtn')}</span>
                  </button>
                )}
              </div>
            </div>
          ) : null}

          {/* Confirmation Drawer for Issue / Re-issue (top position when standalone) */}
          {!showBottomIssueBar && report.canIssue && issueDialogOpen && (
            <div className="rounded-xl border border-slate-300 dark:border-[#244A5C] bg-white dark:bg-[#0B2330] p-4 sm:p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                    {report.issued ? t('issuance.modalReissueTitle') : t('issuance.modalTitle')}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                    {t('issuance.modalSubtitle', {
                      month: formatMonthDisplay(report.month, locale),
                      count: report.summary.totalMembers,
                    })}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIssueDialogOpen(false)}
                  aria-label={t('issuance.cancelBtn')}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#113142]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-y border-slate-200/80 dark:border-[#1A3544] py-3 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">
                    {t('kpi.totalOrderVolume')}
                  </span>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatMoney(report.summary.totalOrderBeforeP2p, currency)}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">
                    {t('kpi.p2pAssigned')}
                  </span>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-sky-700 dark:text-sky-400">
                    {formatMoney(report.summary.totalP2pAssigned, currency)}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">
                    {t('kpi.centralPayable')}
                  </span>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-rose-700 dark:text-rose-400">
                    {formatMoney(report.summary.totalCentralDue, currency)}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="mpo-issue-note"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {t('issuance.noteLabel')}
                </label>
                <textarea
                  id="mpo-issue-note"
                  rows={2}
                  maxLength={400}
                  value={issueNote}
                  onChange={(e) => setIssueNote(e.target.value)}
                  placeholder={t('issuance.notePlaceholder')}
                  className="w-full rounded-lg border border-slate-200 dark:border-[#234556] bg-slate-50/70 dark:bg-[#071A24] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-slate-400 dark:focus:border-sky-500 focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={notifyMembers}
                  onChange={(e) => setNotifyMembers(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                />
                <span>
                  {t('issuance.notifyCheckbox', { count: report.summary.totalMembers })}
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIssueDialogOpen(false)}
                  disabled={issueMutation.isPending}
                  className="h-10 rounded-lg border border-slate-200 dark:border-[#234556] px-4 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#113142] transition-colors"
                >
                  {t('issuance.cancelBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => issueMutation.mutate()}
                  disabled={issueMutation.isPending}
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-500 px-4 text-sm font-medium text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-emerald-400 disabled:opacity-50 transition-colors"
                >
                  <Send className="h-4 w-4" />
                  <span>
                    {issueMutation.isPending
                      ? t('issuance.issuingBtn')
                      : report.issued
                        ? t('issuance.confirmReissueBtn')
                        : t('issuance.confirmIssueBtn')}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* 4-Column Summary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200/85 dark:border-[#1E3B4A] bg-white dark:bg-[#0B2330] p-4">
              <div className="text-[11px] font-medium tracking-wide text-slate-500 dark:text-slate-400">
                {t('kpi.totalOrderVolume')}
              </div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {formatMoney(report.summary.totalOrderBeforeP2p, currency)}
              </div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                {t('kpi.totalOrderSub', {
                  savings: formatMoney(report.summary.totalSavingsDueBeforeP2p, currency),
                  kisti: formatMoney(report.summary.totalKistiDueBeforeP2p, currency),
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/85 dark:border-[#1E3B4A] bg-white dark:bg-[#0B2330] p-4">
              <div className="text-[11px] font-medium tracking-wide text-slate-500 dark:text-slate-400">
                {t('kpi.centralPayable')}
              </div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-rose-700 dark:text-rose-400">
                {formatMoney(report.summary.totalCentralDue, currency)}
              </div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                {t('kpi.centralSub', {
                  centralCount: report.summary.membersCentralDue,
                  splitCount: report.summary.membersSplit,
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/85 dark:border-[#1E3B4A] bg-white dark:bg-[#0B2330] p-4">
              <div className="text-[11px] font-medium tracking-wide text-slate-500 dark:text-slate-400">
                {t('kpi.p2pAssigned')}
              </div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-sky-700 dark:text-sky-400">
                {formatMoney(report.summary.totalP2pAssigned, currency)}
              </div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                {t('kpi.p2pSub', {
                  p2pCount: report.summary.membersP2pAssigned,
                  reviewCount: report.summary.membersInReview,
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/85 dark:border-[#1E3B4A] bg-white dark:bg-[#0B2330] p-4">
              <div className="text-[11px] font-medium tracking-wide text-slate-500 dark:text-slate-400">
                {t('kpi.settlementProgress')}
              </div>
              <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {report.summary.membersSettled} / {report.summary.totalMembers}
              </div>
              <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                {t('kpi.settlementSub', {
                  openCount:
                    report.summary.membersCentralDue +
                    report.summary.membersP2pAssigned +
                    report.summary.membersSplit,
                  inReview: report.summary.membersInReview,
                })}
              </div>
            </div>
          </div>

          {/* Central Bank Account Reference Bar */}
          {centralAccount && centralAccount.accountNumber && (
            <div className="rounded-xl border border-teal-200/85 dark:border-teal-800/60 bg-teal-50/70 dark:bg-[#072629] px-4 py-3">
              <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-800 dark:text-slate-100">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-teal-800 dark:text-teal-300">
                    <Landmark className="h-4 w-4 shrink-0" />
                    {t('centralBar.label')}
                  </span>
                  <span className="font-medium">
                    {centralAccount.bankOrProvider || t('centralBar.defaultBank')}
                  </span>
                  {centralAccount.accountName && (
                    <span className="text-slate-600 dark:text-slate-300">
                      {centralAccount.accountName}
                    </span>
                  )}
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    {centralAccount.accountNumber}
                  </span>
                  {centralAccount.branch && (
                    <span className="text-slate-600 dark:text-slate-300">
                      {t('centralBar.branch', { branch: centralAccount.branch })}
                    </span>
                  )}
                  {centralAccount.routingNumber && (
                    <span className="font-mono text-xs text-slate-600 dark:text-slate-300">
                      {t('centralBar.routing', { routing: centralAccount.routingNumber })}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleCopyCentralAccount}
                  className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-teal-300/90 dark:border-teal-700 bg-white dark:bg-[#0B3236] px-3 text-xs font-medium text-teal-800 dark:text-teal-200 hover:bg-teal-50 dark:hover:bg-[#0E3E43] transition-colors whitespace-nowrap"
                >
                  {copiedAccount ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>{t('centralBar.copiedBtn')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>{t('centralBar.copyBtn')}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Filter & Search Toolbar + Table */}
          <div className="rounded-xl border border-slate-200/85 dark:border-[#1E3B4A] bg-white dark:bg-[#0B2330] overflow-hidden">
            <div className="border-b border-slate-200/80 dark:border-[#1A3544] p-3.5 space-y-3">
              <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
                <div className="relative flex-1 max-w-md">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      report.privacyScoped
                        ? t('filters.searchPlaceholderScoped')
                        : t('filters.searchPlaceholderStaff')
                    }
                    className="h-10 w-full rounded-lg border border-slate-200 dark:border-[#234556] bg-slate-50/70 dark:bg-[#071A24] pl-9 pr-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-slate-400 dark:focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={kindFilter}
                    onChange={(e) => setKindFilter(e.target.value as KindFilter)}
                    aria-label={t('filters.kindLabel')}
                    className="h-10 rounded-lg border border-slate-200 dark:border-[#234556] bg-slate-50/70 dark:bg-[#071A24] px-3 text-sm text-slate-800 dark:text-slate-100 focus:outline-none"
                  >
                    <option value="all">{t('kind.all')}</option>
                    <option value="both">{t('kind.both')}</option>
                    <option value="savings">{t('kind.savings')}</option>
                    <option value="installment">{t('kind.installment')}</option>
                    <option value="none">{t('kind.none')}</option>
                  </select>

                  {isFiltered && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setStatusFilter('all');
                        setKindFilter('all');
                      }}
                      className="h-10 rounded-lg border border-slate-200 dark:border-[#234556] px-3 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#113142] transition-colors"
                    >
                      {t('filters.reset')}
                    </button>
                  )}
                </div>
              </div>

              {/* Segmented Status Filter Tabs */}
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                {STATUS_TABS.map((tab) => {
                  const active = statusFilter === tab;
                  const label = tab === 'all' ? t('filters.allStatuses') : statusLabel(tab);
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setStatusFilter(tab)}
                      className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white dark:bg-sky-500/20 dark:text-sky-200 border border-slate-900 dark:border-sky-400/50'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#113142] border border-transparent'
                      }`}
                    >
                      <span>{label}</span>
                      <span
                        className={`font-mono tabular-nums text-[11px] ${
                          active ? 'opacity-90' : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {statusCounts[tab]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {report.privacyScoped && (
              <div className="flex items-center gap-2 border-b border-slate-200/70 dark:border-[#1A3544] bg-slate-50/60 dark:bg-[#081C26] px-4 py-2 text-xs text-slate-600 dark:text-slate-300">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                <span>{t('privacyNotice')}</span>
              </div>
            )}

            {filteredRows.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {t('empty.title')}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isFiltered ? t('empty.filteredDesc') : t('empty.monthDesc')}
                </p>
              </div>
            ) : (
              <>
                {/* Desktop Ledger Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-[#1E3B4A] bg-slate-50/90 dark:bg-[#081D28] text-[11px] font-semibold tracking-wide text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 pl-4 pr-2 w-10 text-right">#</th>
                        <th className="py-2.5 px-2.5">{t('table.orderRef')}</th>
                        <th className="py-2.5 px-2.5">{t('table.member')}</th>
                        <th className="py-2.5 px-2.5 text-right">{t('table.savingsDue')}</th>
                        <th className="py-2.5 px-2.5 text-right">{t('table.kistiDue')}</th>
                        <th className="py-2.5 px-2.5 text-right">{t('table.totalOrder')}</th>
                        <th className="py-2.5 px-2.5 text-right">{t('table.p2pAssigned')}</th>
                        <th className="py-2.5 px-2.5 text-right">{t('table.centralDue')}</th>
                        <th className="py-2.5 px-2.5">{t('table.destination')}</th>
                        <th className="py-2.5 px-2.5">{t('table.status')}</th>
                        <th className="py-2.5 pl-2 pr-4 w-10 text-right">
                          <span className="sr-only">{t('table.details')}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/75 dark:divide-[#17313F] text-sm">
                      {filteredRows.map((row, idx) => {
                        const expanded = Boolean(expandedMemberIds[row.memberId]);
                        const st = statusTextClasses(row.status);
                        return (
                          <Fragment key={row.memberId}>
                            <tr
                              onClick={() => toggleExpand(row.memberId)}
                              className={`cursor-pointer transition-colors ${
                                row.isCurrentUser
                                  ? 'bg-emerald-50/35 dark:bg-emerald-950/15 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/25'
                                  : 'hover:bg-slate-50/90 dark:hover:bg-[#0F2C3B]'
                              }`}
                            >
                              <td className="py-3 pl-4 pr-2 text-right font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500">
                                {idx + 1}
                              </td>
                              <td className="py-3 px-2.5 whitespace-nowrap">
                                <div className="font-mono text-xs font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                                  {row.orderRef}
                                </div>
                                {row.isConsolidatedOrder && (
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                    {t('table.consolidated')}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-2.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                                    {row.memberCode}
                                  </span>
                                  {row.isCurrentUser && (
                                    <span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                                      ({t('table.you')})
                                    </span>
                                  )}
                                </div>
                                {row.memberName && (
                                  <div className="text-xs text-slate-600 dark:text-slate-300 truncate max-w-[160px]">
                                    {row.memberName}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-2.5 text-right whitespace-nowrap">
                                <div
                                  className={`font-mono text-xs tabular-nums ${
                                    row.savingsDueBeforeP2p > 0
                                      ? 'font-medium text-slate-900 dark:text-slate-100'
                                      : 'text-slate-400 dark:text-slate-500'
                                  }`}
                                >
                                  {row.savingsDueBeforeP2p > 0
                                    ? formatMoney(row.savingsDueBeforeP2p, currency)
                                    : '—'}
                                </div>
                                {row.savingsDueMonthsCount > 0 && (
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                    {t('table.monthsCount', { count: row.savingsDueMonthsCount })}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-2.5 text-right whitespace-nowrap">
                                <div
                                  className={`font-mono text-xs tabular-nums ${
                                    row.kistiDueBeforeP2p > 0
                                      ? 'font-medium text-slate-900 dark:text-slate-100'
                                      : 'text-slate-400 dark:text-slate-500'
                                  }`}
                                >
                                  {row.kistiDueBeforeP2p > 0
                                    ? formatMoney(row.kistiDueBeforeP2p, currency)
                                    : '—'}
                                </div>
                                {row.kistiDueCount > 0 && (
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                    {t('table.kistiCount', { count: row.kistiDueCount })}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-2.5 text-right whitespace-nowrap font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                                {row.totalOrderBeforeP2p > 0
                                  ? formatMoney(row.totalOrderBeforeP2p, currency)
                                  : '—'}
                              </td>
                              <td
                                className={`py-3 px-2.5 text-right whitespace-nowrap font-mono text-xs tabular-nums ${
                                  row.totalP2pAssigned > 0
                                    ? 'font-semibold text-sky-700 dark:text-sky-400'
                                    : 'text-slate-400 dark:text-slate-500'
                                }`}
                              >
                                {row.totalP2pAssigned > 0
                                  ? formatMoney(row.totalP2pAssigned, currency)
                                  : '—'}
                              </td>
                              <td
                                className={`py-3 px-2.5 text-right whitespace-nowrap font-mono text-xs tabular-nums ${
                                  row.totalCentralDue > 0
                                    ? 'font-semibold text-rose-700 dark:text-rose-400'
                                    : 'text-slate-400 dark:text-slate-500'
                                }`}
                              >
                                {row.totalCentralDue > 0
                                  ? formatMoney(row.totalCentralDue, currency)
                                  : '—'}
                              </td>
                              <td className="py-3 px-2.5 text-xs text-slate-700 dark:text-slate-200 max-w-[190px]">
                                <div className="truncate">{routeLabel(row)}</div>
                                {row.totalInFlightSubmitted > 0 && (
                                  <div className="text-[10px] font-mono tabular-nums text-indigo-600 dark:text-indigo-300">
                                    {t('table.inFlight', {
                                      amount: formatMoney(row.totalInFlightSubmitted, currency),
                                    })}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-2.5 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1.5 text-xs font-medium ${st.text}`}
                                >
                                  <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
                                  {statusLabel(row.status)}
                                </span>
                              </td>
                              <td className="py-3 pl-2 pr-4 text-right text-slate-400">
                                {expanded ? (
                                  <ChevronUp className="ml-auto h-4 w-4" />
                                ) : (
                                  <ChevronDown className="ml-auto h-4 w-4" />
                                )}
                              </td>
                            </tr>

                            {expanded && (
                              <tr className="bg-slate-50/75 dark:bg-[#071A24]">
                                <td colSpan={11} className="px-4 py-4">
                                  <ExpandedOrderDetails
                                    row={row}
                                    currency={currency}
                                    locale={locale}
                                    isGovernanceCommittee={isGovernanceCommittee}
                                    onNavigateToMyPayment={onNavigateToMyPayment}
                                    onViewMemberProfile={onViewMemberProfile}
                                    t={t}
                                  />
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-300 dark:border-[#244A5C] bg-slate-100/80 dark:bg-[#081D28] text-xs font-semibold text-slate-900 dark:text-slate-100">
                        <td colSpan={3} className="py-3 pl-4 pr-2.5">
                          {t('table.totalsLabel', { count: filteredRows.length })}
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatMoney(filteredTotals.savingsDue, currency)}
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatMoney(filteredTotals.kistiDue, currency)}
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatMoney(filteredTotals.totalOrder, currency)}
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-sky-700 dark:text-sky-400">
                          {formatMoney(filteredTotals.p2pAssigned, currency)}
                        </td>
                        <td className="py-3 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-rose-700 dark:text-rose-400">
                          {formatMoney(filteredTotals.centralDue, currency)}
                        </td>
                        <td
                          colSpan={3}
                          className="py-3 pl-2.5 pr-4 text-right font-normal text-slate-600 dark:text-slate-300"
                        >
                          {t('table.noAdvanceNote')}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Mobile Stacked Cards */}
                <div className="md:hidden divide-y divide-slate-200/80 dark:divide-[#17313F]">
                  {filteredRows.map((row) => {
                    const expanded = Boolean(expandedMemberIds[row.memberId]);
                    const st = statusTextClasses(row.status);
                    return (
                      <div
                        key={row.memberId}
                        className={`p-4 space-y-2.5 ${
                          row.isCurrentUser ? 'bg-emerald-50/35 dark:bg-emerald-950/15' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleExpand(row.memberId)}
                          className="w-full text-left space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                                  {row.memberCode}
                                </span>
                                {row.isCurrentUser && (
                                  <span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                                    ({t('table.you')})
                                  </span>
                                )}
                              </div>
                              {row.memberName && (
                                <div className="text-sm font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {row.memberName}
                                </div>
                              )}
                              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {row.orderRef}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                                {formatMoney(row.totalOrderBeforeP2p, currency)}
                              </div>
                              <span
                                className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${st.text}`}
                              >
                                <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
                                {statusLabel(row.status)}
                              </span>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                            <div>
                              <span className="text-slate-500 dark:text-slate-400">
                                {t('table.savingsDue')}:{' '}
                              </span>
                              <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                                {formatMoney(row.savingsDueBeforeP2p, currency)}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-500 dark:text-slate-400">
                                {t('table.kistiDue')}:{' '}
                              </span>
                              <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                                {formatMoney(row.kistiDueBeforeP2p, currency)}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-500 dark:text-slate-400">
                                {t('table.p2pAssigned')}:{' '}
                              </span>
                              <span className="font-mono tabular-nums font-medium text-sky-700 dark:text-sky-400">
                                {formatMoney(row.totalP2pAssigned, currency)}
                              </span>
                            </div>
                            <div>
                              <span className="text-slate-500 dark:text-slate-400">
                                {t('table.centralDue')}:{' '}
                              </span>
                              <span className="font-mono tabular-nums font-medium text-rose-700 dark:text-rose-400">
                                {formatMoney(row.totalCentralDue, currency)}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-1 text-xs text-slate-600 dark:text-slate-300">
                            <span className="truncate">{routeLabel(row)}</span>
                            <span className="inline-flex items-center gap-1 text-slate-500 shrink-0">
                              {expanded ? (
                                <>
                                  <span>{t('table.hideDetails')}</span>
                                  <ChevronUp className="h-3.5 w-3.5" />
                                </>
                              ) : (
                                <>
                                  <span>{t('table.details')}</span>
                                  <ChevronDown className="h-3.5 w-3.5" />
                                </>
                              )}
                            </span>
                          </div>
                        </button>

                        {expanded && (
                          <div className="pt-2 border-t border-slate-200/70 dark:border-[#1A3544]">
                            <ExpandedOrderDetails
                              row={row}
                              currency={currency}
                              locale={locale}
                              isGovernanceCommittee={isGovernanceCommittee}
                              onNavigateToMyPayment={onNavigateToMyPayment}
                              onViewMemberProfile={onViewMemberProfile}
                              t={t}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <div className="bg-slate-100/80 dark:bg-[#081D28] p-4 space-y-1.5 text-xs">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {t('table.totalsLabel', { count: filteredRows.length })}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 font-mono tabular-nums">
                      <span className="text-slate-600 dark:text-slate-300">
                        {t('table.totalOrder')}: {formatMoney(filteredTotals.totalOrder, currency)}
                      </span>
                      <span className="text-rose-700 dark:text-rose-400">
                        {t('table.centralDue')}: {formatMoney(filteredTotals.centralDue, currency)}
                      </span>
                      <span className="text-sky-700 dark:text-sky-400">
                        {t('table.p2pAssigned')}: {formatMoney(filteredTotals.p2pAssigned, currency)}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {t('table.savingsDue')}: {formatMoney(filteredTotals.savingsDue, currency)}
                      </span>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Bottom-of-list Issue Monthly Payment Order Action Bar (Accounts Desk workflow) */}
          {showBottomIssueBar && report.canIssue && (
            <div className="rounded-xl border border-slate-200 dark:border-[#244A5C] bg-slate-50/90 dark:bg-[#081D28] p-4 sm:p-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                    {report.issued && report.issuedMeta ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                        <Check className="h-4 w-4 shrink-0" />
                        <span>
                          {t('issuance.issuedLine', {
                            month: formatMonthDisplay(report.month, locale),
                            version: report.issuedMeta.version,
                          })}
                        </span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                        <CalendarClock className="h-4 w-4 shrink-0" />
                        <span>{t('issuance.draftTitle')}</span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    <span>
                      {t('kpi.totalOrderVolume')}:{' '}
                      <strong className="text-slate-900 dark:text-white">
                        {formatMoney(report.summary.totalOrderBeforeP2p, currency)}
                      </strong>
                    </span>
                    <span className="text-sky-700 dark:text-sky-400">
                      {t('kpi.p2pAssigned')}:{' '}
                      <strong>{formatMoney(report.summary.totalP2pAssigned, currency)}</strong>
                    </span>
                    <span className="text-rose-700 dark:text-rose-400">
                      {t('kpi.centralPayable')}:{' '}
                      <strong>{formatMoney(report.summary.totalCentralDue, currency)}</strong>
                    </span>
                  </div>
                </div>

                {!issueDialogOpen && (
                  <button
                    type="button"
                    onClick={() => {
                      setIssueNote(report.issuedMeta?.note || '');
                      setNotifyMembers(true);
                      setIssueDialogOpen(true);
                    }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-5 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Send className="h-4 w-4" />
                    <span>
                      {report.issued ? t('issuance.reissueBtn') : t('issuance.issueBtn')}
                    </span>
                  </button>
                )}
              </div>

              {issueDialogOpen && (
                <div className="border-t border-slate-200 dark:border-[#1E3B4A] pt-4 space-y-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="mpo-bottom-issue-note"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      {t('issuance.noteLabel')}
                    </label>
                    <textarea
                      id="mpo-bottom-issue-note"
                      rows={2}
                      maxLength={400}
                      value={issueNote}
                      onChange={(e) => setIssueNote(e.target.value)}
                      placeholder={t('issuance.notePlaceholder')}
                      className="w-full rounded-lg border border-slate-200 dark:border-[#234556] bg-white dark:bg-[#071A24] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/25"
                    />
                  </div>

                  <label className="flex items-center gap-2.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={notifyMembers}
                      onChange={(e) => setNotifyMembers(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>
                      {t('issuance.notifyCheckbox', { count: report.summary.totalMembers })}
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setIssueDialogOpen(false)}
                      disabled={issueMutation.isPending}
                      className="min-h-[40px] rounded-lg border border-slate-200 dark:border-[#234556] bg-white dark:bg-[#071A24] px-4 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#113142] transition-colors cursor-pointer"
                    >
                      {t('issuance.cancelBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => issueMutation.mutate()}
                      disabled={issueMutation.isPending}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-5 text-sm font-semibold text-white disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <Send className="h-4 w-4" />
                      <span>
                        {issueMutation.isPending
                          ? t('issuance.issuingBtn')
                          : report.issued
                            ? t('issuance.confirmReissueBtn')
                            : t('issuance.confirmIssueBtn')}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

interface ExpandedOrderDetailsProps {
  row: MonthlyPaymentOrderRow;
  currency: FundConfig['currency'];
  locale: string;
  isGovernanceCommittee: boolean;
  onNavigateToMyPayment?: () => void;
  onViewMemberProfile?: (memberId: string) => void;
  t: ReturnType<typeof useTranslations>;
}

function ExpandedOrderDetails({
  row,
  currency,
  locale,
  isGovernanceCommittee,
  onNavigateToMyPayment,
  onViewMemberProfile,
  t,
}: ExpandedOrderDetailsProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
      <div className="rounded-lg border border-slate-200/80 dark:border-[#1E3B4A] bg-white dark:bg-[#0B2330] p-3 space-y-2">
        <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
          <Wallet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>{t('details.savingsBreakdown')}</span>
        </div>
        {row.unpaidMonths.length === 0 ? (
          <p className="text-slate-500 dark:text-slate-400">{t('details.noSavingsDue')}</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-[#17313F]">
            {row.unpaidMonths.map((m) => (
              <li key={m.billingMonth} className="py-1.5 flex items-center justify-between gap-2">
                <span className="text-slate-700 dark:text-slate-200">
                  {formatMonthDisplay(m.billingMonth, locale)}
                </span>
                <div className="text-right font-mono tabular-nums">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {formatMoney(m.remainingDueBeforeP2p, currency)}
                  </div>
                  {m.openP2pAssigned > 0 && (
                    <div className="text-[10px] text-sky-700 dark:text-sky-400">
                      P2P {formatMoney(m.openP2pAssigned, currency)} · {t('details.centralShort')}{' '}
                      {formatMoney(m.remainingCentralPayable, currency)}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-lg border border-slate-200/80 dark:border-[#1E3B4A] bg-white dark:bg-[#0B2330] p-3 space-y-2">
        <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
          <Building2 className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          <span>{t('details.kistiBreakdown')}</span>
        </div>
        {row.dueInstallments.length === 0 ? (
          <p className="text-slate-500 dark:text-slate-400">{t('details.noKistiDue')}</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-[#17313F]">
            {row.dueInstallments.map((inst) => (
              <li
                key={inst.installmentNumber}
                className="py-1.5 flex items-center justify-between gap-2"
              >
                <div>
                  <span className="font-medium text-slate-800 dark:text-slate-100">
                    {t('details.installmentNo', { num: inst.installmentNumber })}
                  </span>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    {formatShortDate(inst.dueDate)}
                    {inst.isOverdue && (
                      <span className="ml-1.5 font-medium text-rose-600 dark:text-rose-400">
                        {t('details.overdue')}
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {formatMoney(inst.remainingDueBeforeP2p, currency)}
                  </div>
                  {inst.openP2pAssigned > 0 && (
                    <div className="text-[10px] text-sky-700 dark:text-sky-400">
                      P2P {formatMoney(inst.openP2pAssigned, currency)} · {t('details.centralShort')}{' '}
                      {formatMoney(inst.remainingCentralPayable, currency)}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-lg border border-slate-200/80 dark:border-[#1E3B4A] bg-white dark:bg-[#0B2330] p-3 space-y-2.5">
        <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
          <Send className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
          <span>{t('details.routingBreakdown')}</span>
        </div>

        {row.p2pDestinations.length === 0 ? (
          <p className="text-slate-500 dark:text-slate-400">
            {row.totalCentralDue > 0 ? t('details.sendAllCentral') : t('details.noOpenRouting')}
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-[#17313F]">
            {row.p2pDestinations.map((dest) => (
              <li key={dest.assignmentId} className="py-1.5 space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800 dark:text-slate-100">
                    {dest.recipientCode}
                    {dest.recipientName ? ` · ${dest.recipientName}` : ''}
                    {dest.isPartial ? ` (${t('details.partialSplit')})` : ''}
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-sky-700 dark:text-sky-400">
                    {formatMoney(dest.amount, currency)}
                  </span>
                </div>
                {(dest.provider || dest.accountMasked) && (
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {[dest.provider, dest.accountMasked].filter(Boolean).join(' · ')}
                  </div>
                )}
                {dest.note && (
                  <div className="text-[11px] italic text-slate-600 dark:text-slate-300">
                    “{dest.note}”
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {row.totalCentralDue > 0 && (
          <div className="flex items-center justify-between border-t border-slate-100 dark:border-[#17313F] pt-2 text-xs">
            <span className="text-slate-600 dark:text-slate-300">
              {t('details.centralRemainder')}
            </span>
            <span className="font-mono font-semibold tabular-nums text-rose-700 dark:text-rose-400">
              {formatMoney(row.totalCentralDue, currency)}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {row.isCurrentUser && onNavigateToMyPayment && (
            <button
              type="button"
              onClick={onNavigateToMyPayment}
              className="inline-flex h-8 items-center gap-1 rounded-md bg-slate-900 dark:bg-emerald-500 px-2.5 text-[11px] font-medium text-white dark:text-slate-950 hover:opacity-90 transition-opacity"
            >
              <span>{t('details.openMyAmanah')}</span>
              <ArrowUpRight className="h-3 w-3" />
            </button>
          )}
          {isGovernanceCommittee && onViewMemberProfile && (
            <button
              type="button"
              onClick={() => onViewMemberProfile(row.memberId)}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 dark:border-[#234556] px-2.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#113142] transition-colors"
            >
              <span>{t('details.viewProfile')}</span>
              <ArrowUpRight className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
