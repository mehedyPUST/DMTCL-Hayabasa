import type {
  CentralAccountConfig,
  MonthlyPaymentOrderBatch,
  MonthlyPaymentOrderDestination,
  MonthlyPaymentOrderIssuedMeta,
  MonthlyPaymentOrderKind,
  MonthlyPaymentOrderRoute,
  MonthlyPaymentOrderRow,
  MonthlyPaymentOrderStatus,
  MonthlyPaymentOrdersReport,
  MonthlyPaymentOrdersSummary,
  P2pPaymentAssignment,
} from '../types/cooperative.ts';
import { getDhakaCurrentYearMonth, round2 } from './format.ts';
import {
  computeMemberP2pDuesSummary,
  listBillingMonthsBetweenInclusive,
  type P2pDuesCalculationSource,
} from './p2pDues.ts';
import { resolveProjectStartMonth } from './projectDates.ts';
import { isAdminOnlyUser } from './roles.ts';

function shiftYearMonth(ym: string, delta: number): string {
  const match = ym.match(/^(\d{4})-(\d{2})$/);
  if (!match) return ym;
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const d = new Date(Date.UTC(year, monthIdx + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function buildMonthlyOrderRef(month: string, memberCode: string): string {
  const compactMonth = month.replace('-', '');
  const compactCode = memberCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return `PO-${compactMonth}-${compactCode || 'MEM'}`;
}

function resolveOrderKind(savingsDue: number, kistiDue: number): MonthlyPaymentOrderKind {
  if (savingsDue > 0 && kistiDue > 0) return 'both';
  if (savingsDue > 0) return 'savings';
  if (kistiDue > 0) return 'installment';
  return 'none';
}

function resolveOrderRouteAndStatus(params: {
  totalDueBeforeP2p: number;
  totalP2pAssigned: number;
  totalCentralDue: number;
  totalInFlightSubmitted: number;
}): { route: MonthlyPaymentOrderRoute; status: MonthlyPaymentOrderStatus } {
  const { totalDueBeforeP2p, totalP2pAssigned, totalCentralDue, totalInFlightSubmitted } = params;

  if (totalDueBeforeP2p <= 0) {
    if (totalInFlightSubmitted > 0) {
      return { route: 'p2p', status: 'in_review' };
    }
    return { route: 'none', status: 'settled' };
  }

  if (totalP2pAssigned > 0 && totalCentralDue > 0) {
    return { route: 'split', status: 'split' };
  }

  if (totalP2pAssigned > 0 && totalCentralDue <= 0) {
    return { route: 'p2p', status: 'p2p_assigned' };
  }

  if (totalCentralDue > 0) {
    return { route: 'central', status: 'central_due' };
  }

  if (totalInFlightSubmitted > 0) {
    return { route: 'p2p', status: 'in_review' };
  }

  return { route: 'none', status: 'settled' };
}

function sanitizeCentralAccount(raw?: CentralAccountConfig | null): CentralAccountConfig | null {
  if (!raw) return null;
  return {
    channel: raw.channel,
    bankOrProvider: raw.bankOrProvider,
    accountName: raw.accountName,
    accountNumber: raw.accountNumber,
    branch: raw.branch,
    routingNumber: raw.routingNumber,
    instructions: raw.instructions,
  };
}

export interface BuildMonthlyPaymentOrdersOptions {
  requestedMonth?: string;
  viewerUserId?: string;
  includeDetails?: boolean;
  canIssue?: boolean;
  issuedBatches?: MonthlyPaymentOrderBatch[];
  referenceDate?: Date;
}

function createEmptySummary(): MonthlyPaymentOrdersSummary {
  return {
    totalMembers: 0,
    membersSettled: 0,
    membersInReview: 0,
    membersCentralDue: 0,
    membersP2pAssigned: 0,
    membersSplit: 0,
    totalSavingsTargetCurrentMonth: 0,
    totalSavingsDueBeforeP2p: 0,
    totalKistiDueBeforeP2p: 0,
    totalOrderBeforeP2p: 0,
    totalP2pAssigned: 0,
    totalCentralDue: 0,
    totalInFlightSubmitted: 0,
  };
}

function toIssuedMeta(
  batch: MonthlyPaymentOrderBatch,
  includeDetails: boolean
): MonthlyPaymentOrderIssuedMeta {
  return {
    id: batch.id,
    month: batch.month,
    version: batch.version,
    issuedAt: batch.issuedAt,
    issuedById: batch.issuedById,
    issuedByCode: batch.issuedByCode,
    ...(includeDetails ? { issuedByName: batch.issuedByName } : {}),
    ...(batch.note ? { note: batch.note } : {}),
    notifiedMemberCount: batch.notifiedMemberCount,
    updatedAt: batch.updatedAt,
    updatedByCode: batch.updatedByCode,
  };
}

export function buildMonthlyPaymentOrdersReport(
  source: P2pDuesCalculationSource,
  options: BuildMonthlyPaymentOrdersOptions = {}
): MonthlyPaymentOrdersReport {
  const {
    requestedMonth,
    viewerUserId,
    includeDetails = false,
    canIssue = false,
    issuedBatches = [],
    referenceDate = new Date(),
  } = options;

  const currentMonthKey = getDhakaCurrentYearMonth(referenceDate).monthKey;
  const projectStartMonth = resolveProjectStartMonth(source.fundConfig);
  const startMonth = projectStartMonth <= currentMonthKey ? projectStartMonth : currentMonthKey;

  const requestedClean =
    requestedMonth && /^\d{4}-\d{2}$/.test(requestedMonth.trim())
      ? requestedMonth.trim()
      : '';
  const selectedMonth =
    requestedClean && requestedClean <= currentMonthKey ? requestedClean : currentMonthKey;

  const availableSet = new Set<string>(
    listBillingMonthsBetweenInclusive(startMonth, currentMonthKey)
  );
  availableSet.add(selectedMonth);
  const availableMonths = Array.from(availableSet).sort().reverse();

  const issuedByMonth = new Map<string, MonthlyPaymentOrderBatch>();
  for (const b of issuedBatches) {
    if (b && b.status === 'issued' && /^\d{4}-\d{2}$/.test(b.month)) {
      issuedByMonth.set(b.month, b);
    }
  }
  const issuedMonths = Array.from(issuedByMonth.keys()).sort().reverse();
  const matchedBatch = issuedByMonth.get(selectedMonth) ?? null;
  const isIssued = Boolean(matchedBatch);
  const isDraftPreview = !isIssued && canIssue;

  if (!isIssued && !canIssue) {
    return {
      month: selectedMonth,
      currentMonthKey,
      previousMonth: shiftYearMonth(selectedMonth, -1),
      nextMonth: shiftYearMonth(selectedMonth, 1),
      availableMonths,
      issuedMonths,
      issued: false,
      isDraftPreview: false,
      canIssue: false,
      issuedMeta: null,
      currency: source.fundConfig.currency || 'BDT',
      fundName: source.fundConfig.fundName || 'Hayabasa Housing Fund',
      generatedAt: new Date().toISOString(),
      privacyScoped: !includeDetails,
      centralAccount: sanitizeCentralAccount(source.fundConfig.centralAccount),
      summary: createEmptySummary(),
      rows: [],
    };
  }

  const assignmentById = new Map<string, P2pPaymentAssignment>();
  for (const a of source.p2pAssignments || []) {
    assignmentById.set(a.id, a);
  }

  const activeMembers = source.users
    .filter((u) => u.status === 'active' && !isAdminOnlyUser(u))
    .slice()
    .sort((a, b) => a.memberCode.localeCompare(b.memberCode));

  const rows: MonthlyPaymentOrderRow[] = [];

  let totalSavingsTargetCurrentMonth = 0;
  let totalSavingsDueBeforeP2p = 0;
  let totalKistiDueBeforeP2p = 0;
  let totalOrderBeforeP2p = 0;
  let totalP2pAssigned = 0;
  let totalCentralDue = 0;
  let totalInFlightSubmitted = 0;

  let membersSettled = 0;
  let membersInReview = 0;
  let membersCentralDue = 0;
  let membersP2pAssigned = 0;
  let membersSplit = 0;

  activeMembers.forEach((member, idx) => {
    const dues = computeMemberP2pDuesSummary(source, member.id, {
      relevantMonth: selectedMonth,
      referenceDate,
    });
    if (!dues) return;

    const isCurrentUser = Boolean(viewerUserId && member.id === viewerUserId);
    const canSeeMemberDetails = includeDetails || isCurrentUser;

    const savingsDueBeforeP2p = round2(dues.totalContributionDueBeforeP2p);
    const savingsP2pAssigned = round2(dues.openAssignedContributionAmount);
    const savingsCentralDue = round2(dues.remainingCentralContributionPayable);

    const kistiDueBeforeP2p = round2(dues.totalKistiDueBeforeP2p);
    const kistiP2pAssigned = round2(dues.openAssignedKistiAmount);
    const kistiCentralDue = round2(dues.remainingCentralKistiPayable);

    const memberTotalOrder = round2(savingsDueBeforeP2p + kistiDueBeforeP2p);
    const memberTotalP2p = round2(savingsP2pAssigned + kistiP2pAssigned);
    const memberTotalCentral = round2(savingsCentralDue + kistiCentralDue);
    const memberInFlight = round2(dues.totalInFlightP2pSubmittedAmount);

    const { route, status } = resolveOrderRouteAndStatus({
      totalDueBeforeP2p: memberTotalOrder,
      totalP2pAssigned: memberTotalP2p,
      totalCentralDue: memberTotalCentral,
      totalInFlightSubmitted: memberInFlight,
    });

    if (status === 'settled') membersSettled += 1;
    else if (status === 'in_review') membersInReview += 1;
    else if (status === 'split') membersSplit += 1;
    else if (status === 'p2p_assigned') membersP2pAssigned += 1;
    else membersCentralDue += 1;

    totalSavingsTargetCurrentMonth = round2(
      totalSavingsTargetCurrentMonth + dues.currentMonthContributionTarget
    );
    totalSavingsDueBeforeP2p = round2(totalSavingsDueBeforeP2p + savingsDueBeforeP2p);
    totalKistiDueBeforeP2p = round2(totalKistiDueBeforeP2p + kistiDueBeforeP2p);
    totalOrderBeforeP2p = round2(totalOrderBeforeP2p + memberTotalOrder);
    totalP2pAssigned = round2(totalP2pAssigned + memberTotalP2p);
    totalCentralDue = round2(totalCentralDue + memberTotalCentral);
    totalInFlightSubmitted = round2(totalInFlightSubmitted + memberInFlight);

    const p2pDestinations: MonthlyPaymentOrderDestination[] = dues.openCommitments.map((comm) => {
      const fullAssign = assignmentById.get(comm.assignmentId);
      const dest: MonthlyPaymentOrderDestination = {
        assignmentId: comm.assignmentId,
        paymentType: comm.paymentType,
        amount: round2(comm.assignedAmount),
        status: comm.status,
        recipientCode: comm.recipientCode,
        isPartial: Boolean(comm.isPartial),
        batchGroupId: comm.batchGroupId,
        billingMonths: comm.billingMonths || (comm.billingMonth ? [comm.billingMonth] : undefined),
        installmentNumbers:
          comm.installmentNumbers ||
          (comm.installmentNumber ? [comm.installmentNumber] : undefined),
        targetApplicationId: comm.targetApplicationId,
      };
      if (canSeeMemberDetails) {
        dest.recipientName = comm.recipientName;
        dest.channel = fullAssign?.recipientChannel;
        dest.provider = fullAssign?.recipientProvider;
        dest.accountMasked = fullAssign?.recipientAccountMasked;
        dest.note = comm.note || fullAssign?.note;
      }
      return dest;
    });

    const isConsolidatedOrder =
      (dues.unpaidContributionMonths.length > 1 || dues.dueInstallments.length > 1) &&
      !p2pDestinations.some((d) => d.isPartial);

    rows.push({
      serialNo: idx + 1,
      orderRef: buildMonthlyOrderRef(selectedMonth, member.memberCode),
      memberId: member.id,
      memberCode: member.memberCode,
      ...(canSeeMemberDetails ? { memberName: member.name } : {}),
      isCurrentUser,
      month: selectedMonth,
      orderKind: resolveOrderKind(savingsDueBeforeP2p, kistiDueBeforeP2p),
      route,
      status,
      currentMonthTarget: round2(dues.currentMonthContributionTarget),
      currentMonthPaidOrPending: round2(dues.currentMonthContributionPaidOrPending),
      savingsDueMonthsCount: dues.unpaidContributionMonths.length,
      savingsDueBeforeP2p,
      savingsP2pAssigned,
      savingsCentralDue,
      hasActiveLoan: dues.hasActiveLoan,
      activeLoanApplicationId: dues.activeLoanApplicationId,
      kistiDueCount: dues.dueInstallments.length,
      kistiDueBeforeP2p,
      kistiP2pAssigned,
      kistiCentralDue,
      totalOrderBeforeP2p: memberTotalOrder,
      totalP2pAssigned: memberTotalP2p,
      totalCentralDue: memberTotalCentral,
      totalInFlightSubmitted: memberInFlight,
      isConsolidatedOrder,
      unpaidMonths: dues.unpaidContributionMonths.map((m) => ({
        billingMonth: m.billingMonth,
        targetAmount: round2(m.targetAmount),
        remainingDueBeforeP2p: round2(m.remainingDueBeforeP2p),
        openP2pAssigned: round2(m.openAssignedAmount),
        remainingCentralPayable: round2(
          Math.max(0, m.remainingDueBeforeP2p - m.openAssignedAmount)
        ),
      })),
      dueInstallments: dues.dueInstallments.map((inst) => ({
        installmentNumber: inst.installmentNumber,
        dueDate: inst.dueDate,
        amount: round2(inst.amount),
        remainingDueBeforeP2p: round2(inst.remainingDueBeforeP2p),
        openP2pAssigned: round2(inst.openAssignedAmount),
        remainingCentralPayable: round2(
          Math.max(0, inst.remainingDueBeforeP2p - inst.openAssignedAmount)
        ),
        isOverdue: Boolean(inst.isOverdue),
      })),
      p2pDestinations,
    });
  });

  const summary: MonthlyPaymentOrdersSummary = {
    totalMembers: rows.length,
    membersSettled,
    membersInReview,
    membersCentralDue,
    membersP2pAssigned,
    membersSplit,
    totalSavingsTargetCurrentMonth,
    totalSavingsDueBeforeP2p,
    totalKistiDueBeforeP2p,
    totalOrderBeforeP2p,
    totalP2pAssigned,
    totalCentralDue,
    totalInFlightSubmitted,
  };

  return {
    month: selectedMonth,
    currentMonthKey,
    previousMonth: shiftYearMonth(selectedMonth, -1),
    nextMonth: shiftYearMonth(selectedMonth, 1),
    availableMonths,
    issuedMonths,
    issued: isIssued,
    isDraftPreview,
    canIssue,
    issuedMeta: matchedBatch ? toIssuedMeta(matchedBatch, includeDetails) : null,
    currency: source.fundConfig.currency || 'BDT',
    fundName: source.fundConfig.fundName || 'Hayabasa Housing Fund',
    generatedAt: new Date().toISOString(),
    privacyScoped: !includeDetails,
    centralAccount: sanitizeCentralAccount(source.fundConfig.centralAccount),
    summary,
    rows,
  };
}
