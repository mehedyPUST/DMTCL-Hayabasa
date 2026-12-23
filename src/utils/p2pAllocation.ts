import type { P2pMemberDuesSummary } from '../types/cooperative.ts';
import type { api } from './api.ts';
import { round2 } from './format.ts';

export type MemberAllocationMode = 'auto' | 'contribution' | 'installment';

export interface MemberAllocationDraft {
  mode: MemberAllocationMode;
  amount: string;
}

export type CreateP2pAssignmentPayload = Parameters<typeof api.createP2pAssignment>[0];

export function getMemberAssignableCaps(member: P2pMemberDuesSummary) {
  const contribCap = round2(Math.max(0, member.availableContributionAssignableDue || 0));
  const kistiCap = round2(Math.max(0, member.availableKistiAssignableDue || 0));
  const totalCap = round2(
    Math.min(
      Math.max(0, member.remainingAssignableTotalDue || 0),
      round2(contribCap + kistiCap)
    )
  );
  return { contribCap, kistiCap, totalCap };
}

export function getMemberModeMax(
  member: P2pMemberDuesSummary,
  mode: MemberAllocationMode
): number {
  const { contribCap, kistiCap, totalCap } = getMemberAssignableCaps(member);
  if (mode === 'contribution') return contribCap;
  if (mode === 'installment') return kistiCap;
  return totalCap;
}

export function resolveDefaultMemberMode(
  member: P2pMemberDuesSummary
): MemberAllocationMode {
  const { contribCap, kistiCap } = getMemberAssignableCaps(member);
  if (contribCap > 0 && kistiCap > 0) return 'auto';
  if (contribCap > 0) return 'contribution';
  return 'installment';
}

export function splitAmountAcrossDues(
  member: P2pMemberDuesSummary,
  amount: number,
  mode: MemberAllocationMode
): { contributionAmount: number; installmentAmount: number } {
  const cleanAmount = round2(Math.max(0, amount));
  const { contribCap, kistiCap } = getMemberAssignableCaps(member);
  if (cleanAmount <= 0) {
    return { contributionAmount: 0, installmentAmount: 0 };
  }
  if (mode === 'contribution') {
    return { contributionAmount: round2(Math.min(cleanAmount, contribCap)), installmentAmount: 0 };
  }
  if (mode === 'installment') {
    return { contributionAmount: 0, installmentAmount: round2(Math.min(cleanAmount, kistiCap)) };
  }
  // Auto mode allocates Savings first, then Loan Kisti.
  const contributionAmount = round2(Math.min(cleanAmount, contribCap));
  const remainder = round2(Math.max(0, cleanAmount - contributionAmount));
  const installmentAmount = round2(Math.min(remainder, kistiCap));
  return { contributionAmount, installmentAmount };
}

export function sortAssignableMembers(
  members: P2pMemberDuesSummary[],
  borrowerId: string
): {
  freshAvailable: P2pMemberDuesSummary[];
  partiallyAssignedAvailable: P2pMemberDuesSummary[];
  unavailable: P2pMemberDuesSummary[];
} {
  const freshAvailable: P2pMemberDuesSummary[] = [];
  const partiallyAssignedAvailable: P2pMemberDuesSummary[] = [];
  const unavailable: P2pMemberDuesSummary[] = [];

  for (const m of members) {
    if (m.memberId === borrowerId) continue;
    const { totalCap } = getMemberAssignableCaps(m);
    const hasOpen =
      (m.totalOpenP2pAssignedAmount || 0) > 0 ||
      (m.totalInFlightP2pSubmittedAmount || 0) > 0 ||
      (m.openCommitments && m.openCommitments.length > 0);
    if (totalCap <= 0) {
      unavailable.push(m);
    } else if (hasOpen) {
      partiallyAssignedAvailable.push(m);
    } else {
      freshAvailable.push(m);
    }
  }

  const byCapDesc = (a: P2pMemberDuesSummary, b: P2pMemberDuesSummary) => {
    const diff = getMemberAssignableCaps(b).totalCap - getMemberAssignableCaps(a).totalCap;
    if (diff !== 0) return diff;
    return a.memberName.localeCompare(b.memberName);
  };

  freshAvailable.sort(byCapDesc);
  partiallyAssignedAvailable.sort(byCapDesc);
  unavailable.sort((a, b) => a.memberName.localeCompare(b.memberName));

  return { freshAvailable, partiallyAssignedAvailable, unavailable };
}

export function computeSuggestedSelectionAmount(
  member: P2pMemberDuesSummary,
  mode: MemberAllocationMode,
  remainingLoanNeeded: number
): number {
  const cap = getMemberModeMax(member, mode);
  if (cap <= 0 || remainingLoanNeeded <= 0) return 0;
  return round2(Math.min(cap, remainingLoanNeeded));
}

export function buildMemberAssignmentPayload(params: {
  member: P2pMemberDuesSummary;
  targetLoanId: string;
  relevantMonth: string;
  amount: number;
  mode: MemberAllocationMode;
  note?: string;
}): CreateP2pAssignmentPayload | null {
  const { member, targetLoanId, relevantMonth, amount, mode, note } = params;
  const { contributionAmount, installmentAmount } = splitAmountAcrossDues(member, amount, mode);
  if (contributionAmount <= 0 && installmentAmount <= 0) return null;

  const selectableMonths = (member.unpaidContributionMonths || []).filter(
    (m) => (m.remainingAssignableAmount || 0) > 0
  );
  const selectableInstallments = (member.dueInstallments || []).filter(
    (i) => (i.remainingAssignableAmount || 0) > 0
  );

  const contribConsolidated = selectableMonths.length > 1;
  const kistiConsolidated = selectableInstallments.length > 1;
  const noteTrimmed = note?.trim() || undefined;

  if (contributionAmount > 0 && installmentAmount > 0) {
    return {
      mode: 'both',
      payerUserId: member.memberId,
      targetLoanId,
      contributionAmount,
      ...(contribConsolidated
        ? {
            contributionConsolidated: true,
            billingMonths: selectableMonths.map((m) => m.billingMonth),
          }
        : selectableMonths[0]?.billingMonth
          ? { billingMonth: selectableMonths[0].billingMonth }
          : {}),
      installmentAmount,
      ...(kistiConsolidated
        ? {
            installmentConsolidated: true,
            installmentNumbers: selectableInstallments.map((i) => i.installmentNumber),
          }
        : selectableInstallments[0]?.installmentNumber
          ? { installmentNumber: selectableInstallments[0].installmentNumber }
          : {}),
      ...(selectableInstallments[0]?.dueDate ? { dueDate: selectableInstallments[0].dueDate } : {}),
      relevantMonth,
      ...(noteTrimmed ? { note: noteTrimmed } : {}),
    };
  }

  if (contributionAmount > 0) {
    return {
      paymentType: 'contribution',
      payerUserId: member.memberId,
      targetLoanId,
      assignedAmount: contributionAmount,
      ...(contribConsolidated
        ? {
            consolidated: true,
            billingMonths: selectableMonths.map((m) => m.billingMonth),
          }
        : selectableMonths[0]?.billingMonth
          ? { billingMonth: selectableMonths[0].billingMonth }
          : {}),
      relevantMonth,
      ...(noteTrimmed ? { note: noteTrimmed } : {}),
    };
  }

  return {
    paymentType: 'installment',
    payerUserId: member.memberId,
    targetLoanId,
    assignedAmount: installmentAmount,
    ...(kistiConsolidated
      ? {
          consolidated: true,
          installmentNumbers: selectableInstallments.map((i) => i.installmentNumber),
        }
      : selectableInstallments[0]?.installmentNumber
        ? { installmentNumber: selectableInstallments[0].installmentNumber }
        : {}),
    ...(selectableInstallments[0]?.dueDate ? { dueDate: selectableInstallments[0].dueDate } : {}),
    relevantMonth,
    ...(noteTrimmed ? { note: noteTrimmed } : {}),
  };
}
