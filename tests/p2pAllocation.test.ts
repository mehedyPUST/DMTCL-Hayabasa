import { describe, expect, it } from 'vitest';
import type { P2pMemberDuesSummary } from '../src/types/cooperative.ts';
import {
  buildMemberAssignmentPayload,
  computeSuggestedSelectionAmount,
  sortAssignableMembers,
  splitAmountAcrossDues,
} from '../src/utils/p2pAllocation.ts';

function makeMember(
  overrides: Partial<P2pMemberDuesSummary>
): P2pMemberDuesSummary {
  return {
    memberId: 'm1',
    memberName: 'Tariq Hasan',
    memberCode: 'AM-001',
    relevantMonth: '2026-12',
    currentMonthSavingTarget: 5000,
    currentMonthSavingPaidOrPending: 0,
    currentMonthSavingOpenAssigned: 0,
    currentMonthSavingRemainingDue: 5000,
    unpaidSavingMonths: [
      {
        billingMonth: '2026-12',
        targetAmount: 5000,
        approvedAmount: 0,
        pendingAmount: 0,
        openAssignedAmount: 0,
        remainingDueBeforeP2p: 5000,
        remainingAssignableAmount: 5000,
      },
    ],
    totalSavingDueBeforeP2p: 5000,
    openAssignedSavingAmount: 0,
    availableSavingAssignableDue: 5000,
    remainingCentralSavingPayable: 5000,
    hasActiveQardHasan: false,
    activeQardHasanTotalRemainingBalance: 0,
    currentRelevantKistiDueBeforeP2p: 0,
    currentRelevantKistiOpenAssigned: 0,
    availableCurrentRelevantKistiAssignableDue: 0,
    totalKistiDueBeforeP2p: 0,
    openAssignedKistiAmount: 0,
    availableKistiAssignableDue: 0,
    remainingCentralKistiPayable: 0,
    dueInstallments: [],
    relevantMonthTotalDueBeforeP2p: 5000,
    totalDueBeforeP2p: 5000,
    totalOpenP2pAssignedAmount: 0,
    totalInFlightP2pSubmittedAmount: 0,
    remainingAssignableTotalDue: 5000,
    remainingCentralTotalPayable: 5000,
    openCommitments: [],
    ...overrides,
  };
}

describe('p2pAllocation helper', () => {
  it('excludes borrower and sorts fresh, partially assigned, and unavailable members', () => {
    const borrower = makeMember({ memberId: 'b1', memberName: 'Borrower' });
    const fresh = makeMember({ memberId: 'm-fresh', memberName: 'Fresh', remainingAssignableTotalDue: 4000, availableSavingAssignableDue: 4000 });
    const partial = makeMember({
      memberId: 'm-partial',
      memberName: 'Partial',
      remainingAssignableTotalDue: 6000,
      availableSavingAssignableDue: 6000,
      totalOpenP2pAssignedAmount: 2000,
    });
    const full = makeMember({
      memberId: 'm-full',
      memberName: 'Full',
      remainingAssignableTotalDue: 0,
      availableSavingAssignableDue: 0,
      totalOpenP2pAssignedAmount: 5000,
    });

    const sorted = sortAssignableMembers([borrower, full, partial, fresh], 'b1');
    expect(sorted.freshAvailable.map((m) => m.memberId)).toEqual(['m-fresh']);
    expect(sorted.partiallyAssignedAvailable.map((m) => m.memberId)).toEqual(['m-partial']);
    expect(sorted.unavailable.map((m) => m.memberId)).toEqual(['m-full']);
  });

  it('caps suggested selection amount to remaining loan demand', () => {
    const m = makeMember({ remainingAssignableTotalDue: 5000, availableSavingAssignableDue: 5000 });
    expect(computeSuggestedSelectionAmount(m, 'saving', 3200)).toBe(3200);
    expect(computeSuggestedSelectionAmount(m, 'saving', 8000)).toBe(5000);
    expect(computeSuggestedSelectionAmount(m, 'saving', 0)).toBe(0);
  });

  it('auto-splits combined savings and kisti dues and builds mode=both payload', () => {
    const m = makeMember({
      memberId: 'm-both',
      hasActiveQardHasan: true,
      availableSavingAssignableDue: 3000,
      availableKistiAssignableDue: 4000,
      remainingAssignableTotalDue: 7000,
      unpaidSavingMonths: [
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
      dueInstallments: [
        {
          qardHasanId: 'qard-hasan-active-1',
          applicationId: 'QH-2026-001',
          installmentNumber: 2,
          dueDate: '2026-12-10',
          dueMonth: '2026-12',
          isOverdue: false,
          isDueInRelevantMonth: true,
          amount: 4000,
          paidAmount: 0,
          pendingAmount: 0,
          openAssignedAmount: 0,
          remainingDueBeforeP2p: 4000,
          remainingAssignableAmount: 4000,
        },
      ],
    });

    expect(splitAmountAcrossDues(m, 5500, 'auto')).toEqual({
      savingAmount: 3000,
      installmentAmount: 2500,
    });

    const payload = buildMemberAssignmentPayload({
      member: m,
      targetQardHasanId: 'qard-hasan-9',
      relevantMonth: '2026-12',
      amount: 5500,
      mode: 'auto',
      note: 'Send before 10th',
    });

    expect(payload).toEqual({
      mode: 'both',
      payerUserId: 'm-both',
      targetQardHasanId: 'qard-hasan-9',
      savingAmount: 3000,
      billingMonth: '2026-12',
      installmentAmount: 2500,
      installmentNumber: 2,
      dueDate: '2026-12-10',
      relevantMonth: '2026-12',
      note: 'Send before 10th',
    });
  });
});
