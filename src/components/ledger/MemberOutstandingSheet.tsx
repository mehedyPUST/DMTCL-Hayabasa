'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Copy,
  Download,
  RefreshCw,
  RotateCcw,
  Search,
  Sheet,
  UserPlus,
} from 'lucide-react';
import Skeleton from 'react-loading-skeleton';
import { useTranslations } from 'next-intl';
import type { FundConfig, P2pMemberDuesSummary } from '../../types/cooperative.ts';
import { formatBillingMonth, formatMoney } from '../../utils/format.ts';
import {
  buildOutstandingSheetMatrix,
  buildOutstandingSheetRows,
  computeOutstandingSheetTotals,
  filterAndSortOutstandingRows,
  serializeOutstandingSheetCsv,
  serializeOutstandingSheetTsv,
  type OutstandingRowStatus,
  type OutstandingSheetFilter,
  type OutstandingSheetSortDir,
  type OutstandingSheetSortKey,
} from '../../utils/outstandingSheet.ts';

interface MemberOutstandingSheetProps {
  ccy: FundConfig['currency'];
  relevantMonth: string;
  payerDuesList: P2pMemberDuesSummary[];
  loading: boolean;
  error?: boolean;
  onRetry?: () => void;
  canActAsAccountsCommittee: boolean;
  hasOpenTargetQardHasan: boolean;
  onViewMemberProfile?: (memberId: string) => void;
  onAssignForMember?: (memberId: string) => void;
}

function getStatusCellClasses(status: OutstandingRowStatus): string {
  switch (status) {
    case 'overdue':
      return 'bg-rose-50/85 text-rose-800 dark:bg-rose-950/45 dark:text-rose-300';
    case 'due':
      return 'bg-amber-50/80 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300';
    case 'assigned':
      return 'bg-sky-50/80 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300';
    case 'awaiting_ack':
      return 'bg-indigo-50/80 text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300';
    case 'cleared':
      return 'bg-emerald-50/85 text-emerald-800 dark:bg-emerald-950/45 dark:text-emerald-300';
  }
}

export function MemberOutstandingSheet({
  ccy,
  relevantMonth,
  payerDuesList,
  loading,
  error = false,
  onRetry,
  canActAsAccountsCommittee,
  hasOpenTargetQardHasan,
  onViewMemberProfile,
  onAssignForMember,
}: MemberOutstandingSheetProps) {
  const t = useTranslations('ManagerDesk.hisabDesk.outstandingSheet');

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<OutstandingSheetFilter>('all');
  const [sortKey, setSortKey] = useState<OutstandingSheetSortKey>('totalOutstanding');
  const [sortDir, setSortDir] = useState<OutstandingSheetSortDir>('desc');
  const [copiedTsv, setCopiedTsv] = useState(false);

  const showActionCol = Boolean(canActAsAccountsCommittee && hasOpenTargetQardHasan && onAssignForMember);

  const allRows = useMemo(
    () => buildOutstandingSheetRows(payerDuesList),
    [payerDuesList]
  );

  const filteredRows = useMemo(
    () => filterAndSortOutstandingRows(allRows, { search, filter, sortKey, sortDir }),
    [allRows, search, filter, sortKey, sortDir]
  );

  const visibleTotals = useMemo(
    () => computeOutstandingSheetTotals(filteredRows),
    [filteredRows]
  );

  const overallTotals = useMemo(
    () => computeOutstandingSheetTotals(allRows),
    [allRows]
  );

  const statusLabels: Record<OutstandingRowStatus, string> = useMemo(
    () => ({
      overdue: t('statusOverdue'),
      due: t('statusDue'),
      assigned: t('statusAssigned'),
      awaiting_ack: t('statusAwaitingAck'),
      cleared: t('statusCleared'),
    }),
    [t]
  );

  const hasFilters = Boolean(search.trim()) || filter !== 'all';

  function handleSort(nextKey: OutstandingSheetSortKey) {
    if (sortKey === nextKey) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortKey(nextKey);
    setSortDir(
      nextKey === 'memberCode' || nextKey === 'memberName' || nextKey === 'status'
        ? 'asc'
        : 'desc'
    );
  }

  function renderSortIcon(colKey: OutstandingSheetSortKey) {
    if (sortKey !== colKey) {
      return (
        <ArrowUpDown
          className="w-3 h-3 shrink-0 opacity-60 group-hover:opacity-100 transition-opacity"
          aria-hidden="true"
        />
      );
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 shrink-0 opacity-100" aria-hidden="true" />
    ) : (
      <ArrowDown className="w-3 h-3 shrink-0 opacity-100" aria-hidden="true" />
    );
  }

  function buildExportMatrix() {
    return buildOutstandingSheetMatrix(filteredRows, visibleTotals, {
      sn: t('colSn'),
      memberId: t('colMemberId'),
      memberName: t('colMember'),
      savingsDue: t('colSavingsDue'),
      unpaidMonths: t('colUnpaidMonths'),
      kistiDue: t('colKistiDue'),
      qardHasanId: t('colQardHasanId'),
      qardHasanBalance: t('colQardHasanBalance'),
      totalOutstanding: t('colTotalOutstanding'),
      p2pAssigned: t('colP2pAssigned'),
      inFlightSent: t('colInFlight'),
      netPayable: t('colNetPayable'),
      status: t('colStatus'),
      totalsRow: t('totalsRow'),
      statusLabels,
    });
  }

  function handleExportCsv() {
    const csvContent = serializeOutstandingSheetCsv(buildExportMatrix());
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `amanah-member-outstanding-${relevantMonth}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleCopyTsv() {
    const tsv = serializeOutstandingSheetTsv(buildExportMatrix());
    try {
      await navigator.clipboard.writeText(tsv);
      setCopiedTsv(true);
      window.setTimeout(() => setCopiedTsv(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }

  const filterOptions: Array<{ id: OutstandingSheetFilter; label: string; count?: number }> = [
    { id: 'all', label: t('filterAll'), count: overallTotals.memberCount },
    { id: 'has_due', label: t('filterHasDue'), count: overallTotals.withDueCount },
    { id: 'overdue', label: t('filterOverdue'), count: overallTotals.overdueCount },
    { id: 'active_qard_hasan', label: t('filterActiveQardHasan'), count: overallTotals.activeQardHasanCount },
    { id: 'has_p2p', label: t('filterHasP2p') },
    { id: 'cleared', label: t('filterCleared'), count: overallTotals.clearedCount },
  ];

  const colCount = showActionCol ? 12 : 11;

  return (
    <div aria-label={t('title')}>
      {/* Sheet Toolbar */}
      <div className="px-4 py-3.5 sm:px-6 border-b border-slate-200/80 dark:border-slate-800 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <Sheet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t('title')}</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('subtitle', { month: formatBillingMonth(relevantMonth) })}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading || error || filteredRows.length === 0}
              onClick={() => void handleCopyTsv()}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {copiedTsv ? (
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{copiedTsv ? t('copiedTsv') : t('copyTsv')}</span>
            </button>

            <button
              type="button"
              disabled={loading || error || filteredRows.length === 0}
              onClick={handleExportCsv}
              className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#065f46] hover:bg-[#047857] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('exportCsv')}</span>
            </button>
          </div>
        </div>

        {/* Search & Filter Row */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="relative w-full lg:w-72 shrink-0">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchPlaceholder')}
              className="w-full min-h-[38px] sm:min-h-[34px] pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/75 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 overflow-x-auto no-scrollbar max-w-full">
              {filterOptions.map((opt) => {
                const active = filter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFilter(opt.id)}
                    className={`min-h-[30px] sm:min-h-[26px] px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {typeof opt.count === 'number' && (
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          active
                            ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {opt.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setFilter('all');
                }}
                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>{t('clearFilters')}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="px-6 py-10 text-center space-y-3 bg-rose-50/40 dark:bg-rose-950/20">
          <AlertTriangle
            className="w-6 h-6 text-rose-600 dark:text-rose-400 mx-auto"
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-rose-800 dark:text-rose-200">
            {t('errorTitle')}
          </p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('retryBtn')}</span>
            </button>
          )}
        </div>
      )}

      {/* Spreadsheet Grid */}
      {!error && (
        <div className="overflow-x-auto max-h-[68vh] scrollbar-subtle">
          <table className="w-full border-collapse text-left text-[13px] tabular-nums">
            <thead className="sticky top-0 z-20">
              <tr className="bg-[#065f46] dark:bg-[#024735] text-white">
                <th
                  scope="col"
                  className="sticky left-0 z-30 bg-[#065f46] dark:bg-[#024735] border-r border-b border-emerald-700/70 dark:border-emerald-800/80 px-2 py-2.5 text-center text-xs font-semibold whitespace-nowrap w-[48px] min-w-[48px]"
                >
                  {t('colSn')}
                </th>

                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'memberCode' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                  }
                  className="border-r border-b border-emerald-700/70 dark:border-emerald-800/80 p-0 text-xs font-semibold whitespace-nowrap min-w-[92px]"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('memberCode')}
                    className="group w-full px-2.5 py-2.5 flex items-center justify-center gap-1 cursor-pointer hover:bg-emerald-800/45 transition-colors"
                  >
                    <span>{t('colMemberId')}</span>
                    {renderSortIcon('memberCode')}
                  </button>
                </th>

                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'memberName' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                  }
                  className="lg:sticky lg:left-[48px] lg:z-30 bg-[#065f46] dark:bg-[#024735] border-r border-b border-emerald-700/70 dark:border-emerald-800/80 p-0 text-xs font-semibold whitespace-nowrap min-w-[180px]"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('memberName')}
                    className="group w-full px-3 py-2.5 flex items-center justify-between gap-1.5 cursor-pointer hover:bg-emerald-800/45 transition-colors"
                  >
                    <span>{t('colMember')}</span>
                    {renderSortIcon('memberName')}
                  </button>
                </th>

                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'savingsTotalDue' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                  }
                  className="border-r border-b border-emerald-700/70 dark:border-emerald-800/80 p-0 text-xs font-semibold whitespace-nowrap min-w-[126px]"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('savingsTotalDue')}
                    className="group w-full px-3 py-2.5 flex items-center justify-end gap-1 cursor-pointer hover:bg-emerald-800/45 transition-colors"
                  >
                    <span>{t('colSavingsDue')}</span>
                    {renderSortIcon('savingsTotalDue')}
                  </button>
                </th>

                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'kistiTotalDue' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                  }
                  className="border-r border-b border-emerald-700/70 dark:border-emerald-800/80 p-0 text-xs font-semibold whitespace-nowrap min-w-[116px]"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('kistiTotalDue')}
                    className="group w-full px-3 py-2.5 flex items-center justify-end gap-1 cursor-pointer hover:bg-emerald-800/45 transition-colors"
                  >
                    <span>{t('colKistiDue')}</span>
                    {renderSortIcon('kistiTotalDue')}
                  </button>
                </th>

                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'activeQardHasanBalance' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                  }
                  className="border-r border-b border-emerald-700/70 dark:border-emerald-800/80 p-0 text-xs font-semibold whitespace-nowrap min-w-[122px]"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('activeQardHasanBalance')}
                    className="group w-full px-3 py-2.5 flex items-center justify-end gap-1 cursor-pointer hover:bg-emerald-800/45 transition-colors"
                  >
                    <span>{t('colQardHasanBalance')}</span>
                    {renderSortIcon('activeQardHasanBalance')}
                  </button>
                </th>

                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'totalOutstanding' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                  }
                  className="border-r border-b border-emerald-700/70 dark:border-emerald-800/80 p-0 text-xs font-semibold whitespace-nowrap min-w-[132px] bg-[#044e3a] dark:bg-[#01392b]"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('totalOutstanding')}
                    className="group w-full px-3 py-2.5 flex items-center justify-end gap-1 cursor-pointer hover:bg-emerald-900/50 transition-colors"
                  >
                    <span>{t('colTotalOutstanding')}</span>
                    {renderSortIcon('totalOutstanding')}
                  </button>
                </th>

                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'openP2pAssigned' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                  }
                  className="border-r border-b border-emerald-700/70 dark:border-emerald-800/80 p-0 text-xs font-semibold whitespace-nowrap min-w-[116px]"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('openP2pAssigned')}
                    className="group w-full px-3 py-2.5 flex items-center justify-end gap-1 cursor-pointer hover:bg-emerald-800/45 transition-colors"
                  >
                    <span>{t('colP2pAssigned')}</span>
                    {renderSortIcon('openP2pAssigned')}
                  </button>
                </th>

                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'inFlightP2pSubmitted' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                  }
                  className="border-r border-b border-emerald-700/70 dark:border-emerald-800/80 p-0 text-xs font-semibold whitespace-nowrap min-w-[116px]"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('inFlightP2pSubmitted')}
                    className="group w-full px-3 py-2.5 flex items-center justify-end gap-1 cursor-pointer hover:bg-emerald-800/45 transition-colors"
                  >
                    <span>{t('colInFlight')}</span>
                    {renderSortIcon('inFlightP2pSubmitted')}
                  </button>
                </th>

                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'netRemainingPayable' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                  }
                  className="border-r border-b border-emerald-700/70 dark:border-emerald-800/80 p-0 text-xs font-semibold whitespace-nowrap min-w-[126px] bg-[#044e3a] dark:bg-[#01392b]"
                >
                  <button
                    type="button"
                    onClick={() => handleSort('netRemainingPayable')}
                    className="group w-full px-3 py-2.5 flex items-center justify-end gap-1 cursor-pointer hover:bg-emerald-900/50 transition-colors"
                  >
                    <span>{t('colNetPayable')}</span>
                    {renderSortIcon('netRemainingPayable')}
                  </button>
                </th>

                <th
                  scope="col"
                  aria-sort={
                    sortKey === 'status' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                  }
                  className={`${
                    showActionCol ? 'border-r' : ''
                  } border-b border-emerald-700/70 dark:border-emerald-800/80 p-0 text-xs font-semibold whitespace-nowrap min-w-[118px]`}
                >
                  <button
                    type="button"
                    onClick={() => handleSort('status')}
                    className="group w-full px-3 py-2.5 flex items-center justify-center gap-1 cursor-pointer hover:bg-emerald-800/45 transition-colors"
                  >
                    <span>{t('colStatus')}</span>
                    {renderSortIcon('status')}
                  </button>
                </th>

                {showActionCol && (
                  <th
                    scope="col"
                    className="border-b border-emerald-700/70 dark:border-emerald-800/80 px-2.5 py-2.5 text-center text-xs font-semibold whitespace-nowrap min-w-[88px]"
                  >
                    {t('colAction')}
                  </th>
                )}
              </tr>
            </thead>

            <tbody>
              {loading && payerDuesList.length === 0 ? (
                Array.from({ length: 8 }).map((_, idx) => (
                  <tr key={idx} className="bg-white dark:bg-slate-900">
                    {Array.from({ length: colCount }).map((__, colIdx) => (
                      <td
                        key={colIdx}
                        className="border-r border-b border-slate-200/80 dark:border-slate-800 px-3 py-2.5"
                      >
                        <Skeleton height={15} />
                      </td>
                    ))}
                  </tr>
                ))
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={colCount}
                    className="px-6 py-12 text-center bg-slate-50/40 dark:bg-slate-950/40"
                  >
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                      {t('emptyTitle')}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {t('emptyDesc')}
                    </p>
                    {hasFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch('');
                          setFilter('all');
                        }}
                        className="mt-3 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        {t('clearFilters')}
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row, idx) => {
                  const isEven = idx % 2 === 1;
                  const rowBg = isEven
                    ? 'bg-slate-50/55 dark:bg-slate-900/75'
                    : 'bg-white dark:bg-slate-900';
                  const stickyBg = isEven
                    ? 'bg-slate-50 dark:bg-slate-900'
                    : 'bg-white dark:bg-slate-900';

                  return (
                    <tr
                      key={row.memberId}
                      className={`${rowBg} hover:bg-emerald-50/50 dark:hover:bg-slate-800/70 transition-colors group/row`}
                    >
                      {/* S.N */}
                      <td
                        className={`sticky left-0 z-10 ${stickyBg} group-hover/row:bg-emerald-50/90 dark:group-hover/row:bg-slate-800 border-r border-b border-slate-200/85 dark:border-slate-800 px-2 py-2 text-center font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap`}
                      >
                        {idx + 1}
                      </td>

                      {/* Member ID */}
                      <td className="border-r border-b border-slate-200/85 dark:border-slate-800 px-2.5 py-2 text-center font-mono text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {row.memberCode || '—'}
                      </td>

                      {/* Member Name */}
                      <td
                        className={`lg:sticky lg:left-[48px] lg:z-10 ${stickyBg} group-hover/row:bg-emerald-50/90 dark:group-hover/row:bg-slate-800 border-r border-b border-slate-200/85 dark:border-slate-800 px-3 py-2 whitespace-nowrap`}
                      >
                        <div className="font-medium text-slate-900 dark:text-slate-100 leading-tight">
                          {onViewMemberProfile ? (
                            <button
                              type="button"
                              onClick={() => onViewMemberProfile(row.memberId)}
                              className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer text-left"
                            >
                              {row.memberName}
                            </button>
                          ) : (
                            row.memberName
                          )}
                        </div>
                        {row.hasActiveQardHasan && row.activeQardHasanApplicationId && (
                          <div className="mt-0.5 font-mono text-[11px] text-teal-700 dark:text-teal-400">
                            {row.activeQardHasanApplicationId}
                          </div>
                        )}
                      </td>

                      {/* Savings Due */}
                      <td className="border-r border-b border-slate-200/85 dark:border-slate-800 px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        <div
                          className={
                            row.savingsTotalDue > 0
                              ? 'font-medium text-slate-900 dark:text-slate-100'
                              : 'text-slate-300 dark:text-slate-600'
                          }
                        >
                          {row.savingsTotalDue > 0 ? formatMoney(row.savingsTotalDue, ccy) : '—'}
                        </div>
                        {row.unpaidSavingsMonthsCount > 1 && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-300">
                            {t('monthsCountHint', { count: row.unpaidSavingsMonthsCount })}
                          </div>
                        )}
                      </td>

                      {/* Kisti Due */}
                      <td className="border-r border-b border-slate-200/85 dark:border-slate-800 px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        <div
                          className={
                            row.kistiTotalDue > 0
                              ? 'font-medium text-slate-900 dark:text-slate-100'
                              : 'text-slate-300 dark:text-slate-600'
                          }
                        >
                          {row.kistiTotalDue > 0 ? formatMoney(row.kistiTotalDue, ccy) : '—'}
                        </div>
                        {row.overdueKistiCount > 0 && (
                          <div className="text-[11px] text-rose-700 dark:text-rose-400">
                            {t('overdueCountHint', { count: row.overdueKistiCount })}
                          </div>
                        )}
                      </td>

                      {/* Active Loan Balance */}
                      <td className="border-r border-b border-slate-200/85 dark:border-slate-800 px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        <span
                          className={
                            row.activeQardHasanBalance > 0
                              ? 'text-teal-800 dark:text-teal-300 font-medium'
                              : 'text-slate-300 dark:text-slate-600'
                          }
                        >
                          {row.activeQardHasanBalance > 0 ? formatMoney(row.activeQardHasanBalance, ccy) : '—'}
                        </span>
                      </td>

                      {/* Total Outstanding (Before P2P) */}
                      <td className="border-r border-b border-slate-200/85 dark:border-slate-800 px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap bg-slate-50/70 dark:bg-slate-950/35">
                        <span
                          className={
                            row.totalOutstanding > 0
                              ? 'font-bold text-slate-900 dark:text-white'
                              : 'text-slate-300 dark:text-slate-600'
                          }
                        >
                          {row.totalOutstanding > 0 ? formatMoney(row.totalOutstanding, ccy) : '—'}
                        </span>
                      </td>

                      {/* P2P Assigned (Open) */}
                      <td className="border-r border-b border-slate-200/85 dark:border-slate-800 px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        <span
                          className={
                            row.openP2pAssigned > 0
                              ? 'font-medium text-amber-700 dark:text-amber-300'
                              : 'text-slate-300 dark:text-slate-600'
                          }
                        >
                          {row.openP2pAssigned > 0 ? formatMoney(row.openP2pAssigned, ccy) : '—'}
                        </span>
                      </td>

                      {/* In-Flight Submitted (Awaiting Ack) */}
                      <td className="border-r border-b border-slate-200/85 dark:border-slate-800 px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        <span
                          className={
                            row.inFlightP2pSubmitted > 0
                              ? 'font-medium text-sky-700 dark:text-sky-400'
                              : 'text-slate-300 dark:text-slate-600'
                          }
                        >
                          {row.inFlightP2pSubmitted > 0
                            ? formatMoney(row.inFlightP2pSubmitted, ccy)
                            : '—'}
                        </span>
                      </td>

                      {/* Net Remaining Payable */}
                      <td className="border-r border-b border-slate-200/85 dark:border-slate-800 px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap bg-slate-50/70 dark:bg-slate-950/35">
                        <span
                          className={
                            row.netRemainingPayable > 0
                              ? row.status === 'overdue'
                                ? 'font-bold text-rose-700 dark:text-rose-400'
                                : 'font-bold text-slate-900 dark:text-white'
                              : 'font-semibold text-emerald-700 dark:text-emerald-400'
                          }
                        >
                          {formatMoney(row.netRemainingPayable, ccy)}
                        </span>
                      </td>

                      {/* Status */}
                      <td
                        className={`${
                          showActionCol ? 'border-r' : ''
                        } border-b border-slate-200/85 dark:border-slate-800 px-3 py-2 text-center text-xs font-semibold whitespace-nowrap ${getStatusCellClasses(
                          row.status
                        )}`}
                      >
                        {statusLabels[row.status]}
                      </td>

                      {/* Optional Quick Assign Action */}
                      {showActionCol && (
                        <td className="border-b border-slate-200/85 dark:border-slate-800 px-2 py-1.5 text-center whitespace-nowrap">
                          {row.netRemainingPayable > 0 ? (
                            <button
                              type="button"
                              onClick={() => onAssignForMember?.(row.memberId)}
                              className="px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <UserPlus className="w-3 h-3" aria-hidden="true" />
                              <span>{t('assignBtn')}</span>
                            </button>
                          ) : (
                            <span className="text-xs text-slate-300 dark:text-slate-600">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* Sticky Totals Footer Row */}
            {filteredRows.length > 0 && (
              <tfoot className="sticky bottom-0 z-20">
                <tr className="bg-slate-100 dark:bg-slate-800 font-bold text-xs text-slate-900 dark:text-white border-t-2 border-slate-300 dark:border-slate-600">
                  <td className="sticky left-0 z-30 bg-slate-100 dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700 px-2 py-2.5 text-center">
                    —
                  </td>
                  <td className="border-r border-slate-200 dark:border-slate-700 px-2.5 py-2.5 text-center font-mono">
                    {visibleTotals.memberCount}
                  </td>
                  <td className="lg:sticky lg:left-[48px] lg:z-30 bg-slate-100 dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700 px-3 py-2.5 whitespace-nowrap">
                    {t('totalsRow')}
                  </td>
                  <td className="border-r border-slate-200 dark:border-slate-700 px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatMoney(visibleTotals.savingsTotalDue, ccy)}
                  </td>
                  <td className="border-r border-slate-200 dark:border-slate-700 px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatMoney(visibleTotals.kistiTotalDue, ccy)}
                  </td>
                  <td className="border-r border-slate-200 dark:border-slate-700 px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-teal-800 dark:text-teal-300">
                    {formatMoney(visibleTotals.activeQardHasanBalance, ccy)}
                  </td>
                  <td className="border-r border-slate-200 dark:border-slate-700 px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap bg-slate-200/70 dark:bg-slate-700/60">
                    {formatMoney(visibleTotals.totalOutstanding, ccy)}
                  </td>
                  <td className="border-r border-slate-200 dark:border-slate-700 px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-amber-800 dark:text-amber-300">
                    {formatMoney(visibleTotals.openP2pAssigned, ccy)}
                  </td>
                  <td className="border-r border-slate-200 dark:border-slate-700 px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-sky-800 dark:text-sky-300">
                    {formatMoney(visibleTotals.inFlightP2pSubmitted, ccy)}
                  </td>
                  <td className="border-r border-slate-200 dark:border-slate-700 px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap bg-slate-200/70 dark:bg-slate-700/60">
                    {formatMoney(visibleTotals.netRemainingPayable, ccy)}
                  </td>
                  <td
                    colSpan={showActionCol ? 2 : 1}
                    className="px-3 py-2.5 text-center font-medium text-slate-500 dark:text-slate-400"
                  >
                    —
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {/* Footer Summary Strip */}
      <div className="px-4 sm:px-6 py-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <span className="font-medium text-slate-700 dark:text-slate-300 tabular-nums">
          {t('showingCount', {
            shown: filteredRows.length,
            total: allRows.length,
          })}
        </span>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
          <span className="font-medium text-slate-700 dark:text-slate-300">
            {t('summaryWithDue', { count: visibleTotals.withDueCount })}
          </span>
          {visibleTotals.overdueCount > 0 && (
            <span className="font-medium text-rose-700 dark:text-rose-400">
              {t('summaryOverdue', { count: visibleTotals.overdueCount })}
            </span>
          )}
          <span className="font-medium text-teal-700 dark:text-teal-400">
            {t('summaryActiveQardHasan', { count: visibleTotals.activeQardHasanCount })}
          </span>
          <span className="font-medium text-emerald-700 dark:text-emerald-400">
            {t('summaryCleared', { count: visibleTotals.clearedCount })}
          </span>
        </div>
      </div>
    </div>
  );
}
