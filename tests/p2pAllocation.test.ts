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
    currentMonthContributionTarget: 5000,
    currentMonthContributionPaidOrPending: 0,
    currentMonthContributionOpenAssigned: 0,
    currentMonthContributionRemainingDue: 5000,
    unpaidContributionMonths: [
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
    totalContributionDueBeforeP2p: 5000,
    openAssignedContributionAmount: 0,
    availableContributionAssignableDue: 5000,
    remainingCentralContributionPayable: 5000,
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
    const fresh = makeMember({ memberId: 'm-fresh', memberName: 'Fresh', remainingAssignableTotalDue: 4000, availableContributionAssignableDue: 4000 });
    const partial = makeMember({
      memberId: 'm-partial',
      memberName: 'Partial',
      remainingAssignableTotalDue: 6000,
      availableContributionAssignableDue: 6000,
      totalOpenP2pAssignedAmount: 2000,
    });
    const full = makeMember({
      memberId: 'm-full',
      memberName: 'Full',
      remainingAssignableTotalDue: 0,
      availableContributionAssignableDue: 0,
      totalOpenP2pAssignedAmount: 5000,
    });

    const sorted = sortAssignableMembers([borrower, full, partial, fresh], 'b1');
    expect(sorted.freshAvailable.map((m) => m.memberId)).toEqual(['m-fresh']);
    expect(sorted.partiallyAssignedAvailable.map((m) => m.memberId)).toEqual(['m-partial']);
    expect(sorted.unavailable.map((m) => m.memberId)).toEqual(['m-full']);
  });

  it('caps suggested selection amount to remaining loan demand', () => {
    const m = makeMember({ remainingAssignableTotalDue: 5000, availableContributionAssignableDue: 5000 });
    expect(computeSuggestedSelectionAmount(m, 'contribution', 3200)).toBe(3200);
    expect(computeSuggestedSelectionAmount(m, 'contribution', 8000)).toBe(5000);
    expect(computeSuggestedSelectionAmount(m, 'contribution', 0)).toBe(0);
  });

  it('auto-splits combined savings and kisti dues and builds mode=both payload', () => {
    const m = makeMember({
      memberId: 'm-both',
      hasActiveLoan: true,
      availableContributionAssignableDue: 3000,
      availableKistiAssignableDue: 4000,
      remainingAssignableTotalDue: 7000,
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
      dueInstallments: [
        {
          loanId: 'loan-active-1',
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
      contributionAmount: 3000,
      installmentAmount: 2500,
    });

    const payload = buildMemberAssignmentPayload({
      member: m,
      targetLoanId: 'loan-9',
      relevantMonth: '2026-12',
      amount: 5500,
      mode: 'auto',
      note: 'Send before 10th',
    });

    expect(payload).toEqual({
      mode: 'both',
      payerUserId: 'm-both',
      targetLoanId: 'loan-9',
      contributionAmount: 3000,
      billingMonth: '2026-12',
      installmentAmount: 2500,
      installmentNumber: 2,
      dueDate: '2026-12-10',
      relevantMonth: '2026-12',
      note: 'Send before 10th',
    });
  });
});
