'use client';

import { useMemo, useState, type MouseEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  Link2,
  Lock,
  RotateCcw,
  Search,
  Sheet,
} from 'lucide-react';
import Skeleton from 'react-loading-skeleton';
import type { MemberSummary, PublicUser, UserStatus } from '../../types/cooperative.ts';
import { extractBdDistrict } from '../../utils/bangladeshLocations.ts';
import { escapeCsvCell } from '../../utils/format.ts';

type SheetSortKey =
  | 'memberCode'
  | 'name'
  | 'nid'
  | 'email'
  | 'phone'
  | 'district'
  | 'joinedAt'
  | 'status';

type SortDirection = 'asc' | 'desc';

interface SheetRow {
  member: MemberSummary;
  memberCode: string;
  memberCodeNum: number;
  name: string;
  nid: string;
  email: string;
  phone: string;
  district: string;
  joinedAtIso: string;
  joinedAtTs: number;
  joinedDateLabel: string;
  status: UserStatus;
  profilePath: string;
}

interface AdminMemberSheetTableProps {
  members: MemberSummary[];
  currentUser: PublicUser;
  loading: boolean;
  onViewMemberProfile?: (memberId: string) => void;
}

function parseMemberCodeNumber(code: string): number {
  const match = code.match(/(\d+)\s*$/);
  if (match) {
    const n = Number(match[1]);
    if (Number.isFinite(n)) return n;
  }
  return Number.MAX_SAFE_INTEGER;
}

function formatSheetJoinDate(iso?: string): string {
  if (!iso) return '—';
  const trimmed = iso.trim();
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
  const d = new Date(isDateOnly ? `${trimmed}T00:00:00Z` : trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: isDateOnly ? 'UTC' : 'Asia/Dhaka',
  }).formatToParts(d);
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  const year = parts.find((p) => p.type === 'year')?.value ?? '';
  if (!day || !month || !year) return trimmed;
  return `${day}-${month}-${year}`;
}

function sanitizeFormulaValue(raw: string): string {
  if (!raw) return '';
  return /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
}

function getStatusCellClasses(status: UserStatus): string {
  switch (status) {
    case 'active':
      return 'bg-emerald-50/85 text-emerald-800 dark:bg-emerald-950/45 dark:text-emerald-300';
    case 'pending_approval':
    case 'pending_activation':
      return 'bg-amber-50/85 text-amber-800 dark:bg-amber-950/45 dark:text-amber-300';
    case 'suspended':
      return 'bg-rose-50/85 text-rose-800 dark:bg-rose-950/45 dark:text-rose-300';
    default:
      return 'bg-slate-50/80 text-slate-700 dark:bg-slate-900/50 dark:text-slate-300';
  }
}

export function AdminMemberSheetTable({
  members,
  currentUser,
  loading,
  onViewMemberProfile,
}: AdminMemberSheetTableProps) {
  const t = useTranslations('Admin.memberRegistry.sheet');
  const tStatuses = useTranslations('Status');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | UserStatus>('all');
  const [districtFilter, setDistrictFilter] = useState<string>('all');
  const [sortKey, setSortKey] = useState<SheetSortKey>('memberCode');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [copiedTsv, setCopiedTsv] = useState(false);
  const [copiedMemberId, setCopiedMemberId] = useState<string | null>(null);

  const isAdmin = currentUser.role === 'admin';

  const statusLabel = (status: UserStatus): string =>
    tStatuses.has(status) ? tStatuses(status) : status.replace(/_/g, ' ');

  const allRows = useMemo<SheetRow[]>(() => {
    return members.map((m) => {
      const reg = m.registrationDetails;
      const memberCode = (m.activationCredentials?.memberCode || m.memberCode || '').trim();
      const district =
        extractBdDistrict(reg?.presentAddressDetails, reg?.presentAddress) || '';
      const joinedAtTs = m.joinedAt ? new Date(m.joinedAt).getTime() : 0;
      const profilePath = `/dashboard?page=member-profile&memberId=${encodeURIComponent(m.id)}`;

      return {
        member: m,
        memberCode,
        memberCodeNum: parseMemberCodeNumber(memberCode),
        name: m.name || '',
        nid: (reg?.nid || '').trim(),
        email: (m.email || '').trim(),
        phone: (reg?.mobile || '').trim(),
        district,
        joinedAtIso: m.joinedAt || '',
        joinedAtTs: Number.isNaN(joinedAtTs) ? 0 : joinedAtTs,
        joinedDateLabel: formatSheetJoinDate(m.joinedAt),
        status: m.status,
        profilePath,
      };
    });
  }, [members]);

  const districtOptions = useMemo(() => {
    const unique = new Set<string>();
    for (const row of allRows) {
      if (row.district) unique.add(row.district);
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [allRows]);

  const statusCounts = useMemo(() => {
    const counts = {
      active: 0,
      pending_approval: 0,
      pending_activation: 0,
      suspended: 0,
    };
    for (const row of allRows) {
      if (row.status in counts) {
        counts[row.status] += 1;
      }
    }
    return counts;
  }, [allRows]);

  const filteredAndSortedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = allRows.filter((row) => {
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (districtFilter !== 'all' && row.district !== districtFilter) return false;
      if (!q) return true;
      return (
        row.memberCode.toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q) ||
        row.nid.toLowerCase().includes(q) ||
        row.email.toLowerCase().includes(q) ||
        row.phone.toLowerCase().includes(q) ||
        row.district.toLowerCase().includes(q)
      );
    });

    const factor = sortDir === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'memberCode':
          cmp =
            a.memberCodeNum !== b.memberCodeNum
              ? a.memberCodeNum - b.memberCodeNum
              : a.memberCode.localeCompare(b.memberCode, undefined, { numeric: true });
          break;
        case 'name':
          cmp = a.name.localeCompare(b.name);
          break;
        case 'nid':
          cmp = a.nid.localeCompare(b.nid, undefined, { numeric: true });
          break;
        case 'email':
          cmp = a.email.localeCompare(b.email);
          break;
        case 'phone':
          cmp = a.phone.localeCompare(b.phone, undefined, { numeric: true });
          break;
        case 'district':
          cmp = a.district.localeCompare(b.district);
          break;
        case 'joinedAt':
          cmp = a.joinedAtTs - b.joinedAtTs;
          break;
        case 'status':
          cmp = a.status.localeCompare(b.status);
          break;
      }
      if (cmp !== 0) return cmp * factor;
      return a.memberCodeNum - b.memberCodeNum;
    });
  }, [allRows, search, statusFilter, districtFilter, sortKey, sortDir]);

  if (!isAdmin) {
    return null;
  }

  const hasFilters = Boolean(search.trim()) || statusFilter !== 'all' || districtFilter !== 'all';

  function handleSort(nextKey: SheetSortKey) {
    if (sortKey === nextKey) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(nextKey);
      setSortDir(nextKey === 'joinedAt' ? 'desc' : 'asc');
    }
  }

  function renderSortIcon(colKey: SheetSortKey) {
    if (sortKey !== colKey) {
      return (
        <ArrowUpDown
          className="w-3 h-3 shrink-0 opacity-65 group-hover:opacity-100 transition-opacity"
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

  function buildAbsoluteProfileUrl(profilePath: string): string {
    if (typeof window === 'undefined') return profilePath;
    return `${window.location.origin}${profilePath}`;
  }

  function buildSheetMatrix(): string[][] {
    const header = [
      t('colSn'),
      t('colMemberId'),
      t('colName'),
      t('colNid'),
      t('colEmail'),
      t('colPhone'),
      t('colDistrict'),
      t('colJoiningDate'),
      t('colStatus'),
      t('colProfileLink'),
    ];
    const body = filteredAndSortedRows.map((row, idx) => [
      String(idx + 1),
      sanitizeFormulaValue(row.memberCode),
      sanitizeFormulaValue(row.name),
      sanitizeFormulaValue(row.nid),
      sanitizeFormulaValue(row.email),
      sanitizeFormulaValue(row.phone),
      sanitizeFormulaValue(row.district),
      row.joinedDateLabel === '—' ? '' : row.joinedDateLabel,
      sanitizeFormulaValue(statusLabel(row.status)),
      buildAbsoluteProfileUrl(row.profilePath),
    ]);
    return [header, ...body];
  }

  function handleExportCsv() {
    const rows = buildSheetMatrix();
    const csvContent = `\uFEFF${rows
      .map((line) => line.map((cell) => escapeCsvCell(cell)).join(','))
      .join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `amanah-member-sheet-${dateStamp}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function handleDownloadJson() {
    const payload = {
      exportedAt: new Date().toISOString(),
      totalMembers: filteredAndSortedRows.length,
      members: filteredAndSortedRows.map((row, idx) => ({
        sn: idx + 1,
        memberId: row.memberCode,
        name: row.name,
        nid: row.nid,
        email: row.email,
        phone: row.phone,
        districtPresent: row.district,
        joiningDate: row.joinedDateLabel === '—' ? '' : row.joinedDateLabel,
        status: statusLabel(row.status),
        profileLink: buildAbsoluteProfileUrl(row.profilePath),
      })),
    };
    const jsonContent = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `amanah-members-${dateStamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleCopyTsv() {
    const rows = buildSheetMatrix();
    const tsv = rows
      .map((line) =>
        line.map((cell) => cell.replace(/\t|\r|\n/g, ' ')).join('\t')
      )
      .join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      setCopiedTsv(true);
      window.setTimeout(() => setCopiedTsv(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }

  async function handleCopyProfileLink(memberId: string, profilePath: string) {
    try {
      await navigator.clipboard.writeText(buildAbsoluteProfileUrl(profilePath));
      setCopiedMemberId(memberId);
      window.setTimeout(() => {
        setCopiedMemberId((prev) => (prev === memberId ? null : prev));
      }, 1600);
    } catch {
      // ignore clipboard restriction
    }
  }

  function handleProfileClick(event: MouseEvent<HTMLAnchorElement>, memberId: string) {
    if (!onViewMemberProfile) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    onViewMemberProfile(memberId);
  }

  const sortableColumns: Array<{
    key: SheetSortKey;
    label: string;
    align?: 'left' | 'center';
    className?: string;
  }> = [
    { key: 'memberCode', label: t('colMemberId'), align: 'center', className: 'min-w-[106px]' },
    { key: 'name', label: t('colName'), className: 'min-w-[190px]' },
    { key: 'nid', label: t('colNid'), className: 'min-w-[150px]' },
    { key: 'email', label: t('colEmail'), className: 'min-w-[220px]' },
    { key: 'phone', label: t('colPhone'), className: 'min-w-[136px]' },
    { key: 'district', label: t('colDistrict'), className: 'min-w-[140px]' },
    { key: 'joinedAt', label: t('colJoiningDate'), align: 'center', className: 'min-w-[126px]' },
    { key: 'status', label: t('colStatus'), align: 'center', className: 'min-w-[130px]' },
  ];

  return (
    <section
      className="rounded-2xl border border-slate-200/85 dark:border-[#163948] bg-white/95 dark:bg-[#001E2B]/92 backdrop-blur-xl shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)] dark:shadow-[0_12px_32px_-14px_rgba(0,0,0,0.5)] overflow-hidden"
      aria-label={t('title')}
    >
      {/* Toolbar Header */}
      <div className="p-4 sm:p-5 border-b border-slate-200/85 dark:border-[#163948] space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-[#00ED64]">
              <Sheet className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('eyebrow')}</span>
              <span className="inline-flex items-center gap-1 text-slate-400 dark:text-slate-500">
                <Lock className="w-3 h-3" aria-hidden="true" />
                <span>{t('adminOnlyNotice')}</span>
              </span>
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
              {t('title')}
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading || filteredAndSortedRows.length === 0}
              onClick={() => void handleCopyTsv()}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-[#1d4758] bg-white dark:bg-[#032432] hover:bg-slate-50 dark:hover:bg-[#08303e] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
            >
              {copiedTsv ? (
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-[#00ED64]" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{copiedTsv ? t('copiedTsv') : t('copyTsv')}</span>
            </button>

            <button
              type="button"
              disabled={loading || filteredAndSortedRows.length === 0}
              onClick={handleDownloadJson}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-emerald-200 dark:border-[#1d4758] bg-emerald-50/70 dark:bg-[#032432] hover:bg-emerald-100/80 dark:hover:bg-[#08303e] text-xs font-medium text-emerald-800 dark:text-[#00ED64] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
            >
              <FileJson className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('downloadJson')}</span>
            </button>

            <button
              type="button"
              disabled={loading || filteredAndSortedRows.length === 0}
              onClick={handleExportCsv}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#065f46] hover:bg-[#047857] dark:bg-[#00684A] dark:hover:bg-[#047857] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('exportCsv')}</span>
            </button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="flex flex-col md:flex-row md:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchPlaceholder')}
              className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 dark:border-[#1d4758] bg-slate-50/75 dark:bg-[#021923] text-xs sm:text-[13px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600 dark:focus:border-[#00ED64]/60"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | UserStatus)}
              aria-label={t('colStatus')}
              className="h-9 px-3 rounded-xl border border-slate-200 dark:border-[#1d4758] bg-slate-50/75 dark:bg-[#021923] text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600"
            >
              <option value="all">{t('allStatuses')}</option>
              <option value="active">{statusLabel('active')}</option>
              <option value="pending_approval">{statusLabel('pending_approval')}</option>
              <option value="pending_activation">{statusLabel('pending_activation')}</option>
              <option value="suspended">{statusLabel('suspended')}</option>
            </select>

            <select
              value={districtFilter}
              onChange={(e) => setDistrictFilter(e.target.value)}
              aria-label={t('colDistrict')}
              className="h-9 px-3 rounded-xl border border-slate-200 dark:border-[#1d4758] bg-slate-50/75 dark:bg-[#021923] text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600"
            >
              <option value="all">{t('allDistricts')}</option>
              {districtOptions.map((district) => (
                <option key={district} value={district}>
                  {district}
                </option>
              ))}
            </select>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('all');
                  setDistrictFilter('all');
                }}
                className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-[#1d4758] text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('clearFilters')}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Spreadsheet Grid */}
      <div className="overflow-x-auto max-h-[68vh] scrollbar-subtle">
        <table className="w-full border-collapse text-left text-[13px] tabular-nums">
          <thead className="sticky top-0 z-20">
            <tr className="bg-[#065f46] dark:bg-[#024735] text-white">
              <th
                scope="col"
                className="sticky left-0 z-30 bg-[#065f46] dark:bg-[#024735] border-r border-b border-emerald-700/70 dark:border-[#0b6149] px-3 py-2.5 text-center text-xs font-semibold tracking-wide whitespace-nowrap w-[58px] min-w-[58px]"
              >
                {t('colSn')}
              </th>

              {sortableColumns.map((col, idx) => {
                const isActive = sortKey === col.key;
                const isMemberIdCol = idx === 0;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={
                      isActive ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                    }
                    className={`${
                      isMemberIdCol
                        ? 'lg:sticky lg:left-[58px] lg:z-30 bg-[#065f46] dark:bg-[#024735]'
                        : ''
                    } border-r border-b border-emerald-700/70 dark:border-[#0b6149] p-0 text-xs font-semibold tracking-wide whitespace-nowrap ${
                      col.className || ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSort(col.key)}
                      className={`group w-full h-full px-3 py-2.5 flex items-center gap-1.5 cursor-pointer hover:bg-emerald-800/45 dark:hover:bg-emerald-900/45 transition-colors ${
                        col.align === 'center' ? 'justify-center' : 'justify-between'
                      }`}
                    >
                      <span>{col.label}</span>
                      {renderSortIcon(col.key)}
                    </button>
                  </th>
                );
              })}

              <th
                scope="col"
                className="border-b border-emerald-700/70 dark:border-[#0b6149] px-3 py-2.5 text-center text-xs font-semibold tracking-wide whitespace-nowrap min-w-[152px]"
              >
                {t('colProfileLink')}
              </th>
            </tr>
          </thead>

          <tbody>
            {loading && members.length === 0 ? (
              Array.from({ length: 8 }).map((_, idx) => (
                <tr
                  key={idx}
                  className="bg-white dark:bg-[#001E2B]"
                >
                  {Array.from({ length: 10 }).map((__, colIdx) => (
                    <td
                      key={colIdx}
                      className="border-r border-b border-slate-200/80 dark:border-[#163948] px-3 py-2"
                    >
                      <Skeleton height={16} />
                    </td>
                  ))}
                </tr>
              ))
            ) : filteredAndSortedRows.length === 0 ? (
              <tr>
                <td
                  colSpan={10}
                  className="px-6 py-12 text-center bg-slate-50/40 dark:bg-[#021923]/60"
                >
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {t('emptyTitle')}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {t('emptyDesc')}
                  </p>
                </td>
              </tr>
            ) : (
              filteredAndSortedRows.map((row, idx) => {
                const isEven = idx % 2 === 1;
                const rowBg = isEven
                  ? 'bg-slate-50/55 dark:bg-[#032432]/75'
                  : 'bg-white dark:bg-[#001E2B]';
                const stickyBg = isEven
                  ? 'bg-slate-50 dark:bg-[#032432]'
                  : 'bg-white dark:bg-[#001E2B]';

                return (
                  <tr
                    key={row.member.id}
                    className={`${rowBg} hover:bg-emerald-50/55 dark:hover:bg-[#08303e]/80 transition-colors group/row`}
                  >
                    {/* 1. S.N */}
                    <td
                      className={`sticky left-0 z-10 ${stickyBg} group-hover/row:bg-emerald-50/90 dark:group-hover/row:bg-[#08303e] border-r border-b border-slate-200/85 dark:border-[#163948] px-2.5 py-2 text-center font-mono text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap`}
                    >
                      {idx + 1}
                    </td>

                    {/* 2. Member ID */}
                    <td
                      className={`lg:sticky lg:left-[58px] lg:z-10 ${stickyBg} group-hover/row:bg-emerald-50/90 dark:group-hover/row:bg-[#08303e] border-r border-b border-slate-200/85 dark:border-[#163948] px-3 py-2 text-center font-mono text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap`}
                    >
                      {row.memberCode || '—'}
                    </td>

                    {/* 3. Name */}
                    <td className="border-r border-b border-slate-200/85 dark:border-[#163948] px-3 py-2 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {row.name || '—'}
                    </td>

                    {/* 4. NID */}
                    <td className="border-r border-b border-slate-200/85 dark:border-[#163948] px-3 py-2 font-mono text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.nid || <span className="text-slate-300 dark:text-slate-600">—</span>}
                    </td>

                    {/* 5. Email */}
                    <td className="border-r border-b border-slate-200/85 dark:border-[#163948] px-3 py-2 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.email ? (
                        <a
                          href={`mailto:${row.email}`}
                          className="hover:text-emerald-700 dark:hover:text-[#00ED64] hover:underline"
                        >
                          {row.email}
                        </a>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>

                    {/* 6. Phone */}
                    <td className="border-r border-b border-slate-200/85 dark:border-[#163948] px-3 py-2 font-mono text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.phone ? (
                        <a
                          href={`tel:${row.phone}`}
                          className="hover:text-emerald-700 dark:hover:text-[#00ED64] hover:underline"
                        >
                          {row.phone}
                        </a>
                      ) : (
                        <span className="text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>

                    {/* 7. District (Present) */}
                    <td className="border-r border-b border-slate-200/85 dark:border-[#163948] px-3 py-2 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.district || (
                        <span className="text-slate-300 dark:text-slate-600">—</span>
                      )}
                    </td>

                    {/* 8. Joining Date */}
                    <td className="border-r border-b border-slate-200/85 dark:border-[#163948] px-3 py-2 text-center font-mono text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.joinedDateLabel}
                    </td>

                    {/* 9. Status */}
                    <td
                      className={`border-r border-b border-slate-200/85 dark:border-[#163948] px-3 py-2 text-center text-xs font-semibold whitespace-nowrap ${getStatusCellClasses(
                        row.status
                      )}`}
                    >
                      {statusLabel(row.status)}
                    </td>

                    {/* 10. Profile Link */}
                    <td className="border-b border-slate-200/85 dark:border-[#163948] px-2.5 py-1.5 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <a
                          href={row.profilePath}
                          onClick={(e) => handleProfileClick(e, row.member.id)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-[#00ED64] hover:text-emerald-900 dark:hover:text-emerald-200 hover:underline px-1.5 py-1 rounded-md hover:bg-emerald-100/60 dark:hover:bg-emerald-950/50 transition-colors"
                        >
                          <Link2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{t('viewProfile')}</span>
                          <ExternalLink className="w-3 h-3 shrink-0 opacity-70" aria-hidden="true" />
                        </a>

                        <button
                          type="button"
                          onClick={() => void handleCopyProfileLink(row.member.id, row.profilePath)}
                          aria-label={t('copyLinkAria', { name: row.name })}
                          title={
                            copiedMemberId === row.member.id
                              ? t('linkCopied')
                              : t('copyLinkAria', { name: row.name })
                          }
                          className="w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-emerald-700 dark:hover:text-[#00ED64] hover:bg-slate-100 dark:hover:bg-[#0b3544] cursor-pointer transition-colors"
                        >
                          {copiedMemberId === row.member.id ? (
                            <Check
                              className="w-3.5 h-3.5 text-emerald-600 dark:text-[#00ED64]"
                              aria-hidden="true"
                            />
                          ) : (
                            <Copy className="w-3 h-3" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Footer Status Summary Bar */}
      <div className="px-4 sm:px-5 py-3 border-t border-slate-200/85 dark:border-[#163948] bg-slate-50/75 dark:bg-[#021b25] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <span className="font-medium text-slate-700 dark:text-slate-300 tabular-nums">
          {t('showingCount', {
            shown: filteredAndSortedRows.length,
            total: allRows.length,
          })}
        </span>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600 dark:text-slate-400 tabular-nums">
          <span className="font-medium text-emerald-700 dark:text-emerald-400">
            {t('summaryActive', { count: statusCounts.active })}
          </span>
          {statusCounts.pending_approval > 0 && (
            <span className="font-medium text-amber-700 dark:text-amber-400">
              {t('summaryPendingApproval', { count: statusCounts.pending_approval })}
            </span>
          )}
          {statusCounts.pending_activation > 0 && (
            <span className="font-medium text-amber-700 dark:text-amber-400">
              {t('summaryPendingActivation', { count: statusCounts.pending_activation })}
            </span>
          )}
          {statusCounts.suspended > 0 && (
            <span className="font-medium text-rose-700 dark:text-rose-400">
              {t('summarySuspended', { count: statusCounts.suspended })}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
