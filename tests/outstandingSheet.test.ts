import { describe, expect, it } from 'vitest';
import type { P2pMemberDuesSummary } from '../src/types/cooperative.ts';
import {
  buildOutstandingSheetMatrix,
  buildOutstandingSheetRows,
  computeOutstandingSheetTotals,
  filterAndSortOutstandingRows,
  serializeOutstandingSheetCsv,
} from '../src/utils/outstandingSheet.ts';

function makeSummary(overrides: Partial<P2pMemberDuesSummary> = {}): P2pMemberDuesSummary {
  return {
    memberId: 'u-1',
    memberName: 'Rahim Uddin',
    memberCode: 'AC001',
    relevantMonth: '2026-12',
    currentMonthContributionTarget: 3000,
    currentMonthContributionPaidOrPending: 0,
    currentMonthContributionOpenAssigned: 0,
    currentMonthContributionRemainingDue: 3000,
    unpaidContributionMonths: [
      {
        billingMonth: '2026-12',
        targetAmount: 3000,
        approvedAmount: 0,
        pendingAmount: 0,
        openAssignedAmount: 0,
        remainingDueBeforeP2p: 3000,
        remainingAssignableAmount: 3000,
      },
    ],
    totalContributionDueBeforeP2p: 3000,
    openAssignedContributionAmount: 0,
    availableContributionAssignableDue: 3000,
    remainingCentralContributionPayable: 3000,
    hasActiveLoan: false,
    activeLoanTotalRemainingBalance: 0,
    currentRelevantKistiDueBeforeP2p: 0,
    currentRelevantKistiOpenAssigned: 0,
    availableCurrentRelevantKistiAssignableDue: 0,
    totalKistiDueBeforeP2p: 0,
    openAssignedKistiAmount: 0,
    availableKistiAssignableDue: 0,
    remainingCentralKistiPayable: 0,
    dueInstallments: [],
    relevantMonthTotalDueBeforeP2p: 3000,
    totalDueBeforeP2p: 3000,
    totalOpenP2pAssignedAmount: 0,
    totalInFlightP2pSubmittedAmount: 0,
    remainingAssignableTotalDue: 3000,
    remainingCentralTotalPayable: 3000,
    openCommitments: [],
    ...overrides,
  };
}

describe('Accounts Desk member outstanding sheet helpers', () => {
  const sampleDues: P2pMemberDuesSummary[] = [
    makeSummary({
      memberId: 'u-10',
      memberCode: 'AC010',
      memberName: 'Karim Hasan',
      totalContributionDueBeforeP2p: 6000,
      currentMonthContributionRemainingDue: 3000,
      unpaidContributionMonths: [
        {
          billingMonth: '2026-11',
          targetAmount: 3000,
          approvedAmount: 0,
          pendingAmount: 0,
          openAssignedAmount: 0,
          remainingDueBeforeP2p: 3000,
          remainingAssignableAmount: 3000,
        },
        {
          billingMonth: '2026-12',
          targetAmount: 3000,
          approvedAmount: 0,
          pendingAmount: 0,
          openAssignedAmount: 0,
          remainingDueBeforeP2p: 3000,
          remainingAssignableAmount: 3000,
        },
      ],
      hasActiveLoan: true,
      activeLoanApplicationId: 'QH-2026-004',
      activeLoanTotalRemainingBalance: 18000,
      totalKistiDueBeforeP2p: 2000,
      dueInstallments: [
        {
          loanId: 'l-1',
          applicationId: 'QH-2026-004',
          installmentNumber: 1,
          dueDate: '2026-11-15',
          dueMonth: '2026-11',
          isOverdue: true,
          isDueInRelevantMonth: false,
          amount: 2000,
          paidAmount: 0,
          pendingAmount: 0,
          openAssignedAmount: 0,
          remainingDueBeforeP2p: 2000,
          remainingAssignableAmount: 2000,
        },
      ],
      totalDueBeforeP2p: 8000,
      remainingAssignableTotalDue: 8000,
    }),
    makeSummary({
      memberId: 'u-2',
      memberCode: 'AC002',
      memberName: 'Nadia Islam',
      totalContributionDueBeforeP2p: 3000,
      currentMonthContributionRemainingDue: 3000,
      totalDueBeforeP2p: 3000,
      totalOpenP2pAssignedAmount: 3000,
      remainingAssignableTotalDue: 0,
    }),
    makeSummary({
      memberId: 'u-3',
      memberCode: 'AC003',
      memberName: 'Tariq Ali',
      totalContributionDueBeforeP2p: 0,
      currentMonthContributionRemainingDue: 0,
      unpaidContributionMonths: [],
      totalDueBeforeP2p: 0,
      totalInFlightP2pSubmittedAmount: 0,
      remainingAssignableTotalDue: 0,
    }),
    makeSummary({
      memberId: 'u-4',
      memberCode: 'AC004',
      memberName: '=FORMULA_NAME',
      totalContributionDueBeforeP2p: 0,
      currentMonthContributionRemainingDue: 0,
      unpaidContributionMonths: [],
      totalDueBeforeP2p: 0,
      totalInFlightP2pSubmittedAmount: 3000,
      remainingAssignableTotalDue: 0,
    }),
  ];

  it('derives accurate statuses and column aggregates', () => {
    const rows = buildOutstandingSheetRows(sampleDues);
    const byId = new Map(rows.map((r) => [r.memberId, r]));

    expect(byId.get('u-10')?.status).toBe('overdue');
    expect(byId.get('u-10')?.savingsArrearsDue).toBe(3000);
    expect(byId.get('u-10')?.overdueKistiCount).toBe(1);
    expect(byId.get('u-2')?.status).toBe('assigned');
    expect(byId.get('u-3')?.status).toBe('cleared');
    expect(byId.get('u-4')?.status).toBe('awaiting_ack');

    const totals = computeOutstandingSheetTotals(rows);
    expect(totals).toEqual({
      memberCount: 4,
      withDueCount: 2,
      overdueCount: 1,
      activeLoanCount: 1,
      clearedCount: 1,
      savingsTotalDue: 9000,
      kistiTotalDue: 2000,
      activeLoanBalance: 18000,
      totalOutstanding: 11000,
      openP2pAssigned: 3000,
      inFlightP2pSubmitted: 3000,
      netRemainingPayable: 8000,
    });
  });

  it('filters and sorts numerically by member code and outstanding balance', () => {
    const rows = buildOutstandingSheetRows(sampleDues);

    const byCodeAsc = filterAndSortOutstandingRows(rows, {
      sortKey: 'memberCode',
      sortDir: 'asc',
    });
    expect(byCodeAsc.map((r) => r.memberCode)).toEqual(['AC002', 'AC003', 'AC004', 'AC010']);

    const overdueOnly = filterAndSortOutstandingRows(rows, { filter: 'overdue' });
    expect(overdueOnly.map((r) => r.memberId)).toEqual(['u-10']);

    const loanSearch = filterAndSortOutstandingRows(rows, { search: 'qh-2026-004' });
    expect(loanSearch.map((r) => r.memberId)).toEqual(['u-10']);

    const withP2p = filterAndSortOutstandingRows(rows, { filter: 'has_p2p' });
    expect(withP2p.map((r) => r.memberId).sort()).toEqual(['u-2', 'u-4']);
  });

  it('sanitizes formula-like CSV cells and includes totals row', () => {
    const rows = buildOutstandingSheetRows(sampleDues);
    const totals = computeOutstandingSheetTotals(rows);
    const matrix = buildOutstandingSheetMatrix(rows, totals, {
      sn: 'S.N',
      memberId: 'Member ID',
      memberName: 'Member',
      savingsDue: 'Savings Due',
      unpaidMonths: 'Unpaid Mo',
      kistiDue: 'Kisti Due',
      loanId: 'Loan ID',
      loanBalance: 'Loan Balance',
      totalOutstanding: 'Total Outstanding',
      p2pAssigned: 'P2P Assigned',
      inFlightSent: 'Sent',
      netPayable: 'Net Payable',
      status: 'Status',
      totalsRow: 'Total',
      statusLabels: {
        overdue: 'Overdue',
        due: 'Due',
        assigned: 'Assigned',
        awaiting_ack: 'Awaiting Ack',
        cleared: 'Cleared',
      },
    });

    const csv = serializeOutstandingSheetCsv(matrix);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain("'=FORMULA_NAME");
    expect(csv).toContain('Total,9000,,2000,,18000,11000,3000,3000,8000');
  });
});
