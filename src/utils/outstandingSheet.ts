import type { P2pMemberDuesSummary } from '../types/cooperative.ts';
import { escapeCsvCell, round2 } from './format.ts';

export type OutstandingSheetFilter =
  | 'all'
  | 'has_due'
  | 'overdue'
  | 'active_qard_hasan'
  | 'has_p2p'
  | 'cleared';

export type OutstandingSheetSortKey =
  | 'memberCode'
  | 'memberName'
  | 'savingsTotalDue'
  | 'kistiTotalDue'
  | 'activeQardHasanBalance'
  | 'totalOutstanding'
  | 'openP2pAssigned'
  | 'inFlightP2pSubmitted'
  | 'netRemainingPayable'
  | 'status';

export type OutstandingSheetSortDir = 'asc' | 'desc';

export type OutstandingRowStatus =
  | 'overdue'
  | 'due'
  | 'assigned'
  | 'awaiting_ack'
  | 'cleared';

export interface OutstandingSheetRow {
  memberId: string;
  memberName: string;
  memberCode: string;
  memberCodeNum: number;
  savingsCurrentMonthDue: number;
  savingsArrearsDue: number;
  savingsTotalDue: number;
  unpaidSavingsMonthsCount: number;
  kistiTotalDue: number;
  overdueKistiCount: number;
  dueInstallmentsCount: number;
  hasActiveQardHasan: boolean;
  activeQardHasanApplicationId: string;
  activeQardHasanBalance: number;
  totalOutstanding: number;
  openP2pAssigned: number;
  inFlightP2pSubmitted: number;
  netRemainingPayable: number;
  status: OutstandingRowStatus;
  summary: P2pMemberDuesSummary;
}

export interface OutstandingSheetTotals {
  memberCount: number;
  withDueCount: number;
  overdueCount: number;
  activeQardHasanCount: number;
  clearedCount: number;
  savingsTotalDue: number;
  kistiTotalDue: number;
  activeQardHasanBalance: number;
  totalOutstanding: number;
  openP2pAssigned: number;
  inFlightP2pSubmitted: number;
  netRemainingPayable: number;
}

export const OUTSTANDING_STATUS_ORDER: Record<OutstandingRowStatus, number> = {
  overdue: 0,
  due: 1,
  assigned: 2,
  awaiting_ack: 3,
  cleared: 4,
};

function parseMemberCodeNumber(code: string): number {
  const match = code.match(/(\d+)\s*$/);
  if (match) {
    const n = Number(match[1]);
    if (Number.isFinite(n)) return n;
  }
  return Number.MAX_SAFE_INTEGER;
}

export function sanitizeCsvFormula(raw: string): string {
  if (!raw) return '';
  return /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
}

export function deriveOutstandingStatus(params: {
  overdueKistiCount: number;
  savingsArrearsDue: number;
  netRemainingPayable: number;
  openP2pAssigned: number;
  inFlightP2pSubmitted: number;
}): OutstandingRowStatus {
  if (
    params.netRemainingPayable > 0 &&
    (params.overdueKistiCount > 0 || params.savingsArrearsDue > 0)
  ) {
    return 'overdue';
  }
  if (params.netRemainingPayable > 0) {
    return 'due';
  }
  if (params.openP2pAssigned > 0) {
    return 'assigned';
  }
  if (params.inFlightP2pSubmitted > 0) {
    return 'awaiting_ack';
  }
  return 'cleared';
}

export function buildOutstandingSheetRows(
  duesList: ReadonlyArray<P2pMemberDuesSummary>
): OutstandingSheetRow[] {
  return duesList.map((m) => {
    const memberCode = (m.memberCode || '').trim();
    const savingsTotalDue = round2(Math.max(0, m.totalSavingDueBeforeP2p || 0));
    const savingsCurrentMonthDue = round2(
      Math.max(0, m.currentMonthSavingRemainingDue || 0)
    );
    const savingsArrearsDue = round2(Math.max(0, savingsTotalDue - savingsCurrentMonthDue));
    const kistiTotalDue = round2(Math.max(0, m.totalKistiDueBeforeP2p || 0));
    const dueInstallments = m.dueInstallments || [];
    const overdueKistiCount = dueInstallments.filter((d) => d.isOverdue).length;
    const activeQardHasanBalance = round2(Math.max(0, m.activeQardHasanTotalRemainingBalance || 0));
    const totalOutstanding = round2(
      Math.max(0, m.totalDueBeforeP2p ?? savingsTotalDue + kistiTotalDue)
    );
    const openP2pAssigned = round2(Math.max(0, m.totalOpenP2pAssignedAmount || 0));
    const inFlightP2pSubmitted = round2(Math.max(0, m.totalInFlightP2pSubmittedAmount || 0));
    const netRemainingPayable = round2(Math.max(0, m.remainingAssignableTotalDue || 0));

    return {
      memberId: m.memberId,
      memberName: m.memberName || '',
      memberCode,
      memberCodeNum: parseMemberCodeNumber(memberCode),
      savingsCurrentMonthDue,
      savingsArrearsDue,
      savingsTotalDue,
      unpaidSavingsMonthsCount: (m.unpaidSavingMonths || []).length,
      kistiTotalDue,
      overdueKistiCount,
      dueInstallmentsCount: dueInstallments.length,
      hasActiveQardHasan: Boolean(m.hasActiveQardHasan),
      activeQardHasanApplicationId: m.activeQardHasanApplicationId || '',
      activeQardHasanBalance,
      totalOutstanding,
      openP2pAssigned,
      inFlightP2pSubmitted,
      netRemainingPayable,
      status: deriveOutstandingStatus({
        overdueKistiCount,
        savingsArrearsDue,
        netRemainingPayable,
        openP2pAssigned,
        inFlightP2pSubmitted,
      }),
      summary: m,
    };
  });
}

export function filterAndSortOutstandingRows(
  rows: ReadonlyArray<OutstandingSheetRow>,
  options: {
    search?: string;
    filter?: OutstandingSheetFilter;
    sortKey?: OutstandingSheetSortKey;
    sortDir?: OutstandingSheetSortDir;
  } = {}
): OutstandingSheetRow[] {
  const q = (options.search || '').trim().toLowerCase();
  const filter = options.filter || 'all';
  const sortKey = options.sortKey || 'totalOutstanding';
  const sortDir = options.sortDir || 'desc';
  const factor = sortDir === 'asc' ? 1 : -1;

  const filtered = rows.filter((row) => {
    if (q) {
      const hit =
        row.memberName.toLowerCase().includes(q) ||
        row.memberCode.toLowerCase().includes(q) ||
        row.activeQardHasanApplicationId.toLowerCase().includes(q);
      if (!hit) return false;
    }

    switch (filter) {
      case 'has_due':
        return row.totalOutstanding > 0 || row.netRemainingPayable > 0;
      case 'overdue':
        return row.status === 'overdue';
      case 'active_qard_hasan':
        return row.hasActiveQardHasan;
      case 'has_p2p':
        return row.openP2pAssigned > 0 || row.inFlightP2pSubmitted > 0;
      case 'cleared':
        return row.status === 'cleared';
      default:
        return true;
    }
  });

  return [...filtered].sort((a, b) => {
    let cmp = 0;
    switch (sortKey) {
      case 'memberCode':
        cmp =
          a.memberCodeNum !== b.memberCodeNum
            ? a.memberCodeNum - b.memberCodeNum
            : a.memberCode.localeCompare(b.memberCode, undefined, { numeric: true });
        break;
      case 'memberName':
        cmp = a.memberName.localeCompare(b.memberName);
        break;
      case 'savingsTotalDue':
        cmp = a.savingsTotalDue - b.savingsTotalDue;
        break;
      case 'kistiTotalDue':
        cmp = a.kistiTotalDue - b.kistiTotalDue;
        break;
      case 'activeQardHasanBalance':
        cmp = a.activeQardHasanBalance - b.activeQardHasanBalance;
        break;
      case 'totalOutstanding':
        cmp = a.totalOutstanding - b.totalOutstanding;
        break;
      case 'openP2pAssigned':
        cmp = a.openP2pAssigned - b.openP2pAssigned;
        break;
      case 'inFlightP2pSubmitted':
        cmp = a.inFlightP2pSubmitted - b.inFlightP2pSubmitted;
        break;
      case 'netRemainingPayable':
        cmp = a.netRemainingPayable - b.netRemainingPayable;
        break;
      case 'status':
        cmp = OUTSTANDING_STATUS_ORDER[a.status] - OUTSTANDING_STATUS_ORDER[b.status];
        break;
    }
    if (cmp !== 0) return cmp * factor;
    if (a.memberCodeNum !== b.memberCodeNum) return a.memberCodeNum - b.memberCodeNum;
    return a.memberCode.localeCompare(b.memberCode, undefined, { numeric: true });
  });
}

export function computeOutstandingSheetTotals(
  rows: ReadonlyArray<OutstandingSheetRow>
): OutstandingSheetTotals {
  let withDueCount = 0;
  let overdueCount = 0;
  let activeQardHasanCount = 0;
  let clearedCount = 0;
  let savingsTotalDue = 0;
  let kistiTotalDue = 0;
  let activeQardHasanBalance = 0;
  let totalOutstanding = 0;
  let openP2pAssigned = 0;
  let inFlightP2pSubmitted = 0;
  let netRemainingPayable = 0;

  for (const row of rows) {
    if (row.totalOutstanding > 0 || row.netRemainingPayable > 0) withDueCount += 1;
    if (row.status === 'overdue') overdueCount += 1;
    if (row.hasActiveQardHasan) activeQardHasanCount += 1;
    if (row.status === 'cleared') clearedCount += 1;

    savingsTotalDue = round2(savingsTotalDue + row.savingsTotalDue);
    kistiTotalDue = round2(kistiTotalDue + row.kistiTotalDue);
    activeQardHasanBalance = round2(activeQardHasanBalance + row.activeQardHasanBalance);
    totalOutstanding = round2(totalOutstanding + row.totalOutstanding);
    openP2pAssigned = round2(openP2pAssigned + row.openP2pAssigned);
    inFlightP2pSubmitted = round2(inFlightP2pSubmitted + row.inFlightP2pSubmitted);
    netRemainingPayable = round2(netRemainingPayable + row.netRemainingPayable);
  }

  return {
    memberCount: rows.length,
    withDueCount,
    overdueCount,
    activeQardHasanCount,
    clearedCount,
    savingsTotalDue,
    kistiTotalDue,
    activeQardHasanBalance,
    totalOutstanding,
    openP2pAssigned,
    inFlightP2pSubmitted,
    netRemainingPayable,
  };
}

export interface OutstandingSheetExportLabels {
  sn: string;
  memberId: string;
  memberName: string;
  savingsDue: string;
  unpaidMonths: string;
  kistiDue: string;
  qardHasanId: string;
  qardHasanBalance: string;
  totalOutstanding: string;
  p2pAssigned: string;
  inFlightSent: string;
  netPayable: string;
  status: string;
  totalsRow: string;
  statusLabels: Record<OutstandingRowStatus, string>;
}

export function buildOutstandingSheetMatrix(
  rows: ReadonlyArray<OutstandingSheetRow>,
  totals: OutstandingSheetTotals,
  labels: OutstandingSheetExportLabels
): string[][] {
  const header = [
    labels.sn,
    labels.memberId,
    labels.memberName,
    labels.savingsDue,
    labels.unpaidMonths,
    labels.kistiDue,
    labels.qardHasanId,
    labels.qardHasanBalance,
    labels.totalOutstanding,
    labels.p2pAssigned,
    labels.inFlightSent,
    labels.netPayable,
    labels.status,
  ];

  const body = rows.map((row, idx) => [
    String(idx + 1),
    sanitizeCsvFormula(row.memberCode),
    sanitizeCsvFormula(row.memberName),
    String(round2(row.savingsTotalDue)),
    String(row.unpaidSavingsMonthsCount),
    String(round2(row.kistiTotalDue)),
    sanitizeCsvFormula(row.activeQardHasanApplicationId),
    String(round2(row.activeQardHasanBalance)),
    String(round2(row.totalOutstanding)),
    String(round2(row.openP2pAssigned)),
    String(round2(row.inFlightP2pSubmitted)),
    String(round2(row.netRemainingPayable)),
    sanitizeCsvFormula(labels.statusLabels[row.status]),
  ]);

  const footer = [
    '',
    '',
    sanitizeCsvFormula(labels.totalsRow),
    String(round2(totals.savingsTotalDue)),
    '',
    String(round2(totals.kistiTotalDue)),
    '',
    String(round2(totals.activeQardHasanBalance)),
    String(round2(totals.totalOutstanding)),
    String(round2(totals.openP2pAssigned)),
    String(round2(totals.inFlightP2pSubmitted)),
    String(round2(totals.netRemainingPayable)),
    '',
  ];

  return [header, ...body, footer];
}

export function serializeOutstandingSheetCsv(matrix: ReadonlyArray<ReadonlyArray<string>>): string {
  return `\uFEFF${matrix
    .map((line) => line.map((cell) => escapeCsvCell(cell)).join(','))
    .join('\r\n')}`;
}

export function serializeOutstandingSheetTsv(matrix: ReadonlyArray<ReadonlyArray<string>>): string {
  return matrix
    .map((line) => line.map((cell) => cell.replace(/\t|\r|\n/g, ' ')).join('\t'))
    .join('\n');
}
