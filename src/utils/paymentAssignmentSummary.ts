import type {
  Contribution,
  FundConfig,
  LoanRequest,
  P2pInstallmentDueItem,
  P2pMemberDuesSummary,
  P2pPaymentAssignment,
  PublicUser,
} from '../types/cooperative.ts';
import { resolveMonthlyContributionTarget } from './contributionSchedule.ts';
import { getDhakaCurrentYearMonth, round2 } from './format.ts';
import { computeMemberP2pDuesSummary } from './p2pDues.ts';
import { resolveProjectStartMonth } from './projectDates.ts';

export interface ActiveP2pAssignmentViewItem {
  assignment: P2pPaymentAssignment;
  batchSiblingCount: number;
  batchTotalAmount: number;
}

export interface MemberPaymentAssignmentSummary {
  currentBillingMonth: string;
  dues: P2pMemberDuesSummary | null;
  activeAssignedP2p: ActiveP2pAssignmentViewItem[];
  submittedInFlightP2p: P2pPaymentAssignment[];
  currentMonthTarget: number;
  currentMonthSettledOrPending: number;
  currentMonthOpenP2p: number;
  currentMonthRemainingBeforeP2p: number;
  currentMonthRemainingCentral: number;
  unpaidSavingsMonthsCount: number;
  totalSavingsDueBeforeP2p: number;
  openAssignedSavingsP2p: number;
  remainingCentralSavingsPayable: number;
  hasActiveLoan: boolean;
  activeLoanApplicationId?: string;
  dueInstallmentsCount: number;
  nextDueInstallment: P2pInstallmentDueItem | null;
  totalKistiDueBeforeP2p: number;
  openAssignedKistiP2p: number;
  remainingCentralKistiPayable: number;
  totalOpenP2pAssignedAmount: number;
  totalInFlightP2pSubmittedAmount: number;
  totalOverallDueBeforeP2p: number;
  totalRemainingCentralPayable: number;
  hasNoActiveP2pAssignments: boolean;
  hasCentralObligation: boolean;
  isPreLaunchMonth: boolean;
}

export function buildMemberPaymentAssignmentSummary(params: {
  user: Pick<PublicUser, 'id' | 'name' | 'memberCode' | 'role' | 'roles' | 'status' | 'joinedAt'>;
  config: FundConfig | null;
  contributions: Contribution[];
  loans: LoanRequest[];
  p2pAssignments: P2pPaymentAssignment[];
  referenceDate?: Date;
}): MemberPaymentAssignmentSummary {
  const { user, config, contributions, loans, p2pAssignments, referenceDate = new Date() } = params;
  const calendarCurrentMonth = getDhakaCurrentYearMonth(referenceDate).monthKey;
  const projectStartMonth = config ? resolveProjectStartMonth(config) : calendarCurrentMonth;
  const isPreLaunchMonth = calendarCurrentMonth < projectStartMonth;
  const currentBillingMonth = isPreLaunchMonth ? projectStartMonth : calendarCurrentMonth;

  const dues = config
    ? computeMemberP2pDuesSummary(
        {
          fundConfig: config,
          users: [
            {
              id: user.id,
              name: user.name,
              memberCode: user.memberCode,
              role: user.role,
              roles: user.roles,
              status: user.status,
              joinedAt: user.joinedAt,
            },
          ],
          contributions,
          loans,
          p2pAssignments,
        },
        user.id,
        {
          relevantMonth: calendarCurrentMonth,
          referenceDate,
        }
      )
    : null;

  const rawActiveAssigned = p2pAssignments
    .filter((a) => a.payerUserId === user.id && a.status === 'assigned')
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const batchGroups = new Map<string, P2pPaymentAssignment[]>();
  for (const item of rawActiveAssigned) {
    if (!item.batchGroupId) continue;
    const list = batchGroups.get(item.batchGroupId) || [];
    list.push(item);
    batchGroups.set(item.batchGroupId, list);
  }

  const activeAssignedP2p: ActiveP2pAssignmentViewItem[] = rawActiveAssigned.map((assignment) => {
    const siblings = assignment.batchGroupId
      ? batchGroups.get(assignment.batchGroupId) || [assignment]
      : [assignment];
    return {
      assignment,
      batchSiblingCount: siblings.length,
      batchTotalAmount: round2(siblings.reduce((sum, s) => sum + (Number(s.assignedAmount) || 0), 0)),
    };
  });

  const submittedInFlightP2p = p2pAssignments
    .filter((a) => a.payerUserId === user.id && a.status === 'submitted')
    .slice()
    .sort((a, b) => (b.submittedAt || b.createdAt).localeCompare(a.submittedAt || a.createdAt));

  const fallbackTarget = config
    ? round2(resolveMonthlyContributionTarget(config, currentBillingMonth, referenceDate))
    : 0;
  const currentMonthTarget = dues
    ? dues.currentMonthContributionTarget || fallbackTarget
    : fallbackTarget;
  const currentMonthSettledOrPending = dues ? dues.currentMonthContributionPaidOrPending : 0;
  const currentMonthOpenP2p = dues ? dues.currentMonthContributionOpenAssigned : 0;
  const currentMonthRemainingBeforeP2p = dues ? dues.currentMonthContributionRemainingDue : 0;
  const currentMonthRemainingCentral = round2(
    Math.max(0, currentMonthRemainingBeforeP2p - currentMonthOpenP2p)
  );

  const unpaidSavingsMonthsCount = dues ? dues.unpaidContributionMonths.length : 0;
  const totalSavingsDueBeforeP2p = dues ? dues.totalContributionDueBeforeP2p : 0;
  const openAssignedSavingsP2p = dues
    ? dues.openAssignedContributionAmount
    : round2(
        rawActiveAssigned
          .filter((a) => a.paymentType === 'contribution')
          .reduce((sum, a) => sum + (Number(a.assignedAmount) || 0), 0)
      );
  const remainingCentralSavingsPayable = dues ? dues.remainingCentralContributionPayable : 0;

  const hasActiveLoan = dues ? dues.hasActiveLoan : false;
  const activeLoanApplicationId = dues?.activeLoanApplicationId;
  const dueInstallmentsCount = dues ? dues.dueInstallments.length : 0;
  const nextDueInstallment = dues?.dueInstallments[0] ?? null;
  const totalKistiDueBeforeP2p = dues ? dues.totalKistiDueBeforeP2p : 0;
  const openAssignedKistiP2p = dues
    ? dues.openAssignedKistiAmount
    : round2(
        rawActiveAssigned
          .filter((a) => a.paymentType === 'installment')
          .reduce((sum, a) => sum + (Number(a.assignedAmount) || 0), 0)
      );
  const remainingCentralKistiPayable = dues ? dues.remainingCentralKistiPayable : 0;

  const totalOpenP2pAssignedAmount = round2(openAssignedSavingsP2p + openAssignedKistiP2p);
  const totalInFlightP2pSubmittedAmount = dues
    ? dues.totalInFlightP2pSubmittedAmount
    : round2(submittedInFlightP2p.reduce((sum, a) => sum + (Number(a.assignedAmount) || 0), 0));
  const totalOverallDueBeforeP2p = round2(totalSavingsDueBeforeP2p + totalKistiDueBeforeP2p);
  const totalRemainingCentralPayable = round2(
    remainingCentralSavingsPayable + remainingCentralKistiPayable
  );

  return {
    currentBillingMonth,
    dues,
    activeAssignedP2p,
    submittedInFlightP2p,
    currentMonthTarget,
    currentMonthSettledOrPending,
    currentMonthOpenP2p,
    currentMonthRemainingBeforeP2p,
    currentMonthRemainingCentral,
    unpaidSavingsMonthsCount,
    totalSavingsDueBeforeP2p,
    openAssignedSavingsP2p,
    remainingCentralSavingsPayable,
    hasActiveLoan,
    activeLoanApplicationId,
    dueInstallmentsCount,
    nextDueInstallment,
    totalKistiDueBeforeP2p,
    openAssignedKistiP2p,
    remainingCentralKistiPayable,
    totalOpenP2pAssignedAmount,
    totalInFlightP2pSubmittedAmount,
    totalOverallDueBeforeP2p,
    totalRemainingCentralPayable,
    hasNoActiveP2pAssignments: activeAssignedP2p.length === 0,
    hasCentralObligation: totalRemainingCentralPayable > 0,
    isPreLaunchMonth,
  };
}
