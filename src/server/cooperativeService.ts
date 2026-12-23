import {
  areAllCommitteeSeatsFilled,
  COMMITTEE_SEAT_LIMITS,
  type ActiveBorrowerSummary,
  type AuditLogEntry,
  type CommitteeEligibleMember,
  type CommitteeEndDateMode,
  type CommitteeKey,
  type CommitteeMemberSeat,
  type CommitteesOverviewPayload,
  type CommitteeTerm,
  type Contribution,
  type ContributionSensitiveDetails,
  type DashboardOverview,
  DecisionPoll,
  EligibilityCheck,
  EmailNotification,
  type FcmDeviceTokenRecord,
  type FcmPushPlatform,
  HalalProject,
  LeaderboardEntry,
  LoanRequest,
  LoanSensitiveDetails,
  MemberActivationAdminView,
  MemberPublicProfile,
  type MemberPushNotificationStatus,
  MemberSummary,
  MonthClearanceEntry,
  MonthlyCashflowPoint,
  MonthlySheetData,
  MonthlySheetMemberRow,
  NomineeGender,
  NomineeInfo,
  NotificationType,
  PollAudience,
  PollBallotMode,
  PreApprovedPhoneRecord,
  ProfileChangePayload,
  ProfileChangeRequest,
  PublicAgreementVerification,
  PublicUser,
  RepaymentReceiptDetails,
  StructuredBdAddress,
  UserRegistrationDetails,
  UserRole,
} from '../types/cooperative.ts';
import { computeAgreementFallbackId } from '../utils/agreementQr.ts';
import { formatBdAddress } from '../utils/bangladeshLocations.ts';
import {
  containsBanglaScript,
  isValidBanglaName,
  normalizeRelationToEnglish,
} from '../utils/inputLanguage.ts';
import { computeSha256Hash, decryptSensitiveObject, encryptSensitiveObject } from './crypto.ts';
import {
  isMeetingOrNoticeBoardNotification,
  isNotificationForUser,
} from '../utils/notificationAlerts.ts';
import {
  isAdminOnlyUser,
  normalizeUserRoles,
  resolveAvailableSessionRoles,
  resolveEffectiveActiveSessionRole,
  userHasRole,
} from '../utils/roles.ts';
import { resolveMonthlyContributionTarget, shiftYearMonth } from '../utils/contributionSchedule.ts';
import {
  getDhakaCurrentYearMonth,
  getDhakaTodayYmd,
  getDhakaYearMonthFromIso,
  round2,
} from '../utils/format.ts';
import { normalizeBdMobile } from '../utils/phoneWhitelist.ts';
import {
  computeEffectiveMemberStartMonth,
  isContributionOnOrAfterProjectStart,
  isIsoRecordOnOrAfterProjectStart,
  isLoanOnOrAfterProjectStart,
  resolveProjectStartDate,
} from '../utils/projectDates.ts';
import { canUserViewMeeting } from '../utils/meetings.ts';
import { countPendingP2pInstallmentAcks } from '../utils/p2pAckItems.ts';
import { getStorageEngine, type StoredUser, type DatabaseState } from './database.ts';
import {
  buildSignedLoanApplicationJson,
  canUserViewLoanDossier,
  computeSeparatedFundPools,
  evaluateMonthlyCollectionPriorityPlan,
  getActiveCommitteeTerm,
  getEffectiveMemberCommitteeAccess,
  getMemberCommitteeAccess,
  isShuraRoundFinalApproved,
  redactShuraDeclineSummary,
  sanitizeShuraReviewsForViewer,
  sanitizeSignedLoanDocumentForViewer,
} from './loanWorkflowService.ts';

export function queueEmailNotification(
  state: DatabaseState,
  params: {
    type: NotificationType;
    recipientEmail: string;
    recipientName: string;
    recipientUserId?: string;
    subject: string;
    body: string;
    relatedId?: string;
  }
): EmailNotification {
  const notif: EmailNotification = {
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    type: params.type,
    recipientEmail: params.recipientEmail,
    recipientName: params.recipientName,
    recipientUserId: params.recipientUserId,
    subject: params.subject,
    body: params.body,
    deliveryChannel: 'in_app_outbox',
    deliveryStatus: 'queued',
    relatedId: params.relatedId,
    createdAt: new Date().toISOString(),
    readByRecipient: false,
  };
  state.emailNotifications.unshift(notif);
  return notif;
}

const ADMIN_OUTBOX_BROADCAST_TYPES = new Set<NotificationType>([
  'meeting_scheduled',
  'cooperative_notice',
  'decision_vote_requested',
  'loan_vote_requested',
  'monthly_contribution_reminder',
  'profit_distribution_notice',
  'signup_pending_admin',
  'profile_update_requested',
  'contribution_placed_manager',
  'loan_repayment_notice',
]);

export function filterNotificationsForViewer(
  state: DatabaseState,
  viewer: Pick<
    PublicUser,
    'id' | 'email' | 'role' | 'activeSessionRole' | 'sessionRoleLocked'
  >
): EmailNotification[] {
  const viewerEmail = (viewer.email || '').trim().toLowerCase();
  const isAdmin = viewer.role === 'admin';
  const access = getEffectiveMemberCommitteeAccess(state, viewer);
  const isGovernanceStaff = isAdmin || access.isAccountsMember || access.isShuraMember;

  return (state.emailNotifications || []).filter((n) => {
    const isDirectRecipient =
      n.recipientUserId === viewer.id ||
      (Boolean(n.recipientEmail) &&
        Boolean(viewerEmail) &&
        n.recipientEmail.trim().toLowerCase() === viewerEmail);
    if (isDirectRecipient) {
      return true;
    }

    const isUnaddressed = !n.recipientUserId && !n.recipientEmail;
    if (isGovernanceStaff && isUnaddressed) {
      return true;
    }

    if (isAdmin && ADMIN_OUTBOX_BROADCAST_TYPES.has(n.type)) {
      if (n.type === 'cooperative_notice' && !isMeetingOrNoticeBoardNotification(n)) {
        return false;
      }
      return true;
    }

    return false;
  });
}

export function appendAuditLog(
  state: DatabaseState,
  params: {
    actor: PublicUser;
    action: string;
    resourceType: AuditLogEntry['resourceType'];
    resourceId: string;
    summary: string;
    payload: Record<string, unknown>;
  }
): void {
  const prevHash =
    state.auditLogs.length > 0
      ? state.auditLogs[0].entryHash
      : '0000000000000000000000000000000000000000000000000000000000000000';

  const timestamp = new Date().toISOString();
  const id = `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const encryptedPayload = encryptSensitiveObject(params.payload);
  const entryHash = computeSha256Hash({
    id,
    timestamp,
    actorId: params.actor.id,
    action: params.action,
    resourceId: params.resourceId,
    prevHash,
    payload: params.payload,
  });

  state.auditLogs.unshift({
    id,
    timestamp,
    actorId: params.actor.id,
    actorName: params.actor.name,
    actorRole: params.actor.role,
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    summary: params.summary,
    encryptedPayload,
    prevHash,
    entryHash,
  });
}

export function applyOverdueChecksToState(
  state: DatabaseState,
  referenceDate = new Date()
): { changed: boolean; newlyOverdue: Array<{ loanId: string; borrowerId: string; installmentNumber: number }> } {
  const todayYmd = getDhakaTodayYmd(referenceDate);
  let changed = false;
  const newlyOverdue: Array<{ loanId: string; borrowerId: string; installmentNumber: number }> = [];

  for (const loan of state.loans) {
    if (loan.status !== 'active') continue;
    for (const inst of loan.installments) {
      if (inst.status === 'scheduled' && inst.dueDate < todayYmd) {
        inst.status = 'overdue';
        changed = true;
        if (!inst.overdueNotifiedAt) {
          inst.overdueNotifiedAt = referenceDate.toISOString();
          newlyOverdue.push({
            loanId: loan.id,
            borrowerId: loan.borrowerId,
            installmentNumber: inst.installmentNumber,
          });
          const borrower = state.users.find((u) => u.id === loan.borrowerId);
          if (borrower) {
            queueEmailNotification(state, {
              type: 'loan_repayment_notice',
              recipientEmail: borrower.email,
              recipientName: borrower.name,
              recipientUserId: borrower.id,
              subject: `Overdue Installment Reminder: ${loan.applicationId || loan.id} Installment #${inst.installmentNumber}`,
              body: `Assalamu Alaikum ${borrower.name}, installment #${inst.installmentNumber} (${inst.amount} ${state.fundConfig.currency}) for Qard Hasan loan ${loan.applicationId || loan.id} passed its due date (${inst.dueDate}). Please submit your Bank/MFS repayment reference in the Qard Hasan tab.`,
              relatedId: `${loan.id}#${inst.installmentNumber}`,
            });
          }
        }
      }
    }
  }

  return { changed, newlyOverdue };
}

export function evaluateLoanEligibility(
  state: DatabaseState,
  userId: string,
  referenceDate = new Date(),
  activeSessionRole?: UserRole
): EligibilityCheck {
  const projectStartDate = resolveProjectStartDate(state.fundConfig);
  const targetUser = state.users.find((u) => u.id === userId);

  if (isAdminOnlyUser(targetUser) || activeSessionRole === 'admin') {
    return {
      noActiveLoan: true,
      noOverdueInstallments: true,
      overdueCount: 0,
      beforeMaturityDate: true,
      eligible: false,
      reasons: [
        activeSessionRole === 'admin' && !isAdminOnlyUser(targetUser)
          ? 'Switch to your Member session role to check eligibility or borrow Qard Hasan — Administrator session views govern settings and audits only.'
          : 'Administrator accounts govern site settings, member roles, and audits only — Admins do not contribute or borrow Qard Hasan.',
      ],
    };
  }

  const allUserLoans = state.loans.filter((l) => l.borrowerId === userId);
  const activeOrPendingLoan = allUserLoans.find((l) =>
    [
      'pending_manager_review',
      'pending_shura_review',
      'pending_vote',
      'pending_accounts_decision',
      'approved_pending_disbursement',
      'deferred_next_month',
      'active',
    ].includes(l.status)
  );
  const returnedLoan = allUserLoans.find((l) => l.status === 'shura_declined');
  const noActiveLoan = !activeOrPendingLoan;

  const overdueCount = allUserLoans.reduce(
    (sum, l) =>
      sum +
      l.installments.filter(
        (inst) => inst.status === 'overdue'
      ).length,
    0
  );
  const noOverdueInstallments = overdueCount === 0;

  const now = referenceDate;
  const maturity = new Date(`${state.fundConfig.maturityDate}T23:59:59.999Z`);
  const beforeMaturityDate = now <= maturity;

  const memberTotalSavings = round2(
    state.contributions
      .filter(
        (c) =>
          c.userId === userId &&
          c.status === 'approved' &&
          isContributionOnOrAfterProjectStart(c, projectStartDate)
      )
      .reduce((sum, c) => sum + c.amount, 0)
  );

  const savingsCapPct =
    typeof state.fundConfig.loanSavingsCapPct === 'number' && state.fundConfig.loanSavingsCapPct > 0
      ? state.fundConfig.loanSavingsCapPct
      : 75;
  const configuredMax = state.fundConfig.maxLoanAmount > 0 ? state.fundConfig.maxLoanAmount : 50000;
  const hardCap = Math.min(configuredMax, 50000);
  const savingsBasedCap = Math.floor((memberTotalSavings * savingsCapPct) / 100);
  const effectiveMaxLoanAmount = Math.max(0, Math.min(hardCap, savingsBasedCap));

  const { year: dhakaYear, month: dhakaMonth } = getDhakaCurrentYearMonth(now);
  const monthsRemainingUntilMaturity =
    (maturity.getUTCFullYear() - dhakaYear) * 12 +
    (maturity.getUTCMonth() + 1 - dhakaMonth);
  const effectiveMonthsRemaining = beforeMaturityDate
    ? Math.max(1, monthsRemainingUntilMaturity)
    : 0;
  const effectiveMaxInstallmentMonths =
    beforeMaturityDate &&
    effectiveMonthsRemaining < state.fundConfig.maxInstallmentMonths
      ? effectiveMonthsRemaining
      : state.fundConfig.maxInstallmentMonths;

  const blockingReasons: string[] = [];
  const passingReasons: string[] = [];
  if (!noActiveLoan && activeOrPendingLoan) {
    blockingReasons.push(
      `Existing loan (${activeOrPendingLoan.applicationId || activeOrPendingLoan.id}) is currently "${activeOrPendingLoan.status.replace(/_/g, ' ')}". Only one active or pending Qard Hasan loan is permitted at a time.`
    );
  } else {
    passingReasons.push('No active or pending Qard Hasan loan.');
  }

  if (!noOverdueInstallments) {
    blockingReasons.push(
      `${overdueCount} overdue installment(s) detected. Settle overdue repayments before requesting new financing.`
    );
  } else {
    passingReasons.push('Zero overdue loan installments.');
  }

  if (!beforeMaturityDate) {
    blockingReasons.push(
      `Fund reached maturity (${state.fundConfig.maturityDate}) and has transitioned to Halal project investment phase.`
    );
  } else {
    passingReasons.push(`Qard Hasan lending window active until ${state.fundConfig.maturityDate}.`);
  }

  if (effectiveMaxLoanAmount < 100) {
    blockingReasons.push(
      `Approved savings (${memberTotalSavings}) yields ${savingsCapPct}% limit (${effectiveMaxLoanAmount}) below the minimum 100 loan threshold.`
    );
  } else {
    passingReasons.push(
      `Borrowing limit: up to ${effectiveMaxLoanAmount} (${savingsCapPct}% of own savings or ${hardCap.toLocaleString('en-US')} cap, whichever is lower).`
    );
  }

  const reasons = [...blockingReasons, ...passingReasons];
  const savingsCapOk = effectiveMaxLoanAmount >= 100;

  return {
    noActiveLoan,
    noOverdueInstallments,
    overdueCount,
    activeLoanId: activeOrPendingLoan?.id,
    activeApplicationId: activeOrPendingLoan?.applicationId || activeOrPendingLoan?.id,
    returnedLoanId: returnedLoan?.id,
    returnedApplicationId: returnedLoan?.applicationId || returnedLoan?.id,
    beforeMaturityDate,
    memberTotalSavings,
    effectiveMaxLoanAmount,
    effectiveMaxInstallmentMonths,
    eligible:
      noActiveLoan &&
      noOverdueInstallments &&
      beforeMaturityDate &&
      savingsCapOk,
    reasons,
  };
}

export function computeRequiredApprovals(state: DatabaseState): {
  activeVoters: number;
  requiredApprovals: number;
} {
  // Opinion ballots on Qard Hasan loans are cast only by seated Shura members when a Shura committee is active.
  const activeTerm = getActiveCommitteeTerm(state);
  const shuraIds = new Set((activeTerm?.shuraMembers || []).map((seat) => seat.memberId));
  const activeVoters =
    shuraIds.size > 0
      ? state.users.filter((u) => u.status === 'active' && shuraIds.has(u.id)).length
      : state.users.filter((u) => u.status === 'active' && !isAdminOnlyUser(u)).length;
  const requiredApprovals =
    activeVoters <= 0
      ? 0
      : Math.max(
          1,
          Math.ceil(
            (activeVoters * state.fundConfig.voteThresholdNumerator) /
              state.fundConfig.voteThresholdDenominator
          )
        );
  return { activeVoters, requiredApprovals };
}

function getMonthDueDate(year: number, monthIndexZero: number, dueDay = 10): string {
  const clampedDay = Math.min(28, Math.max(1, Math.floor(Number.isFinite(dueDay) ? dueDay : 10)));
  const date = new Date(Date.UTC(year, monthIndexZero, clampedDay));
  return date.toISOString().slice(0, 10);
}

function listBillingMonthsBetween(startYm: string, endYm: string): string[] {
  if (!/^\d{4}-\d{2}$/.test(startYm) || !/^\d{4}-\d{2}$/.test(endYm) || startYm > endYm) {
    return [endYm];
  }
  const [sy, sm] = startYm.split('-').map(Number);
  const [ey, em] = endYm.split('-').map(Number);
  const out: string[] = [];
  let y = sy;
  let m = sm;
  let guard = 0;
  while ((y < ey || (y === ey && m <= em)) && guard < 120) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    guard += 1;
  }
  return out;
}

export function buildDashboardOverview(
  state: DatabaseState,
  currentUser: PublicUser,
  referenceDate = new Date()
): DashboardOverview {
  const projectStartDate = resolveProjectStartDate(state.fundConfig);
  const projectStartYm = projectStartDate.slice(0, 7);

  const approvedContributions = state.contributions.filter(
    (c) => c.status === 'approved' && isContributionOnOrAfterProjectStart(c, projectStartDate)
  );
  const pendingContributions = state.contributions.filter(
    (c) => c.status === 'pending' && isContributionOnOrAfterProjectStart(c, projectStartDate)
  );

  const totalContributionsPool = round2(
    approvedContributions.reduce((sum, c) => sum + c.amount, 0)
  );
  const pendingContributionsAmount = round2(
    pendingContributions.reduce((sum, c) => sum + c.amount, 0)
  );

  const projectLoans = state.loans.filter((l) =>
    isLoanOnOrAfterProjectStart(l, projectStartDate)
  );

  // Only confirmed / disbursed loans ('active' or 'repaid') deduct from central fund balance
  const disbursedLoans = projectLoans.filter((l) => l.status === 'active' || l.status === 'repaid');
  const approvedLoansDeducted = round2(disbursedLoans.reduce((sum, l) => sum + l.amount, 0));
  const totalLoansDisbursed = approvedLoansDeducted;
  const totalRepaid = round2(disbursedLoans.reduce((sum, l) => sum + l.totalRepaid, 0));
  const activeLoansList = projectLoans.filter((l) => l.status === 'active');
  const activeLoansOutstanding = round2(
    activeLoansList.reduce((sum, l) => sum + l.remainingBalance, 0)
  );

  // Central balance: + Approved Contributions - Disbursed Loans + Verified Loan Repayments
  // Exclude confirmed P2P pre-funded amounts on not-yet-disbursed loans, since those approved
  // P2P inflows already bypassed central custody while being counted in totalContributionsPool / repayments.
  const preFundedNotDisbursedP2p = round2(
    projectLoans
      .filter((l) => l.status !== 'active' && l.status !== 'repaid')
      .reduce((sum, l) => sum + (l.p2pFundedAmount || 0), 0)
  );
  const centralBalance = round2(
    totalContributionsPool - approvedLoansDeducted + totalRepaid - preFundedNotDisbursedP2p
  );
  const availableLiquidity = round2(Math.max(0, centralBalance));
  const amanahHeight = totalContributionsPool;
  const qardHasanTotalCurrent = activeLoansOutstanding;

  const pendingLoansReviewCount = projectLoans.filter(
    (l) => l.status === 'pending_manager_review'
  ).length;
  const pendingShuraReviewCount = projectLoans.filter(
    (l) => l.status === 'pending_shura_review'
  ).length;
  const pendingVotesCount = projectLoans.filter((l) => l.status === 'pending_vote').length;
  const pendingDisbursementsCount = projectLoans.filter(
    (l) => l.status === 'approved_pending_disbursement' || l.status === 'pending_accounts_decision'
  ).length;
  const deferredLoansCount = projectLoans.filter(
    (l) => l.status === 'deferred_next_month'
  ).length;
  const pendingRepaymentsCount = projectLoans.reduce(
    (sum, l) => sum + l.installments.filter((i) => i.status === 'pending_verification').length,
    0
  );
  const overdueInstallmentsCount = projectLoans.reduce(
    (sum, l) =>
      sum + (l.status === 'active' ? l.installments.filter((i) => i.status === 'overdue').length : 0),
    0
  );

  const totalProfitDistributedPool =
    Math.round(
      state.halalProjects.reduce(
        (sum, proj) =>
          sum +
          (proj.distributions || [])
            .filter((dist) => isIsoRecordOnOrAfterProjectStart(dist.distributedAt, projectStartDate))
            .reduce((dSum, dist) => dSum + dist.distributablePool, 0),
        0
      ) * 100
    ) / 100;

  const now = referenceDate;
  const {
    year: dhakaYear,
    month: dhakaMonth,
    monthKey: currentMonthKey,
  } = getDhakaCurrentYearMonth(now);
  const isProjectMonthActive = currentMonthKey >= projectStartYm;
  const monthlyTarget = resolveMonthlyContributionTarget(
    state.fundConfig,
    currentMonthKey,
    referenceDate
  );

  // Contributing members exclude Admin-only accounts (dual-role admins with member remain contributing)
  const contributingActiveMembers = state.users.filter(
    (u) => u.status === 'active' && !isAdminOnlyUser(u)
  );

  const thisMonthMemberClearance: MonthClearanceEntry[] = contributingActiveMembers.map((m) => {
    const memberMonthContribs = state.contributions.filter(
      (c) =>
        c.userId === m.id &&
        c.billingMonth === currentMonthKey &&
        isContributionOnOrAfterProjectStart(c, projectStartDate)
    );
    const approvedAmt = round2(
      memberMonthContribs
        .filter((c) => c.status === 'approved')
        .reduce((s, c) => s + c.amount, 0)
    );
    const pendingAmt = round2(
      memberMonthContribs
        .filter((c) => c.status === 'pending' || c.status === 'awaiting_recipient_ack')
        .reduce((s, c) => s + c.amount, 0)
    );
    const targetForMonth = isProjectMonthActive ? round2(monthlyTarget) : 0;
    const cleared = isProjectMonthActive ? approvedAmt >= targetForMonth : true;
    return {
      userId: m.id,
      memberName: m.name,
      memberCode: m.memberCode,
      role: m.role,
      cleared,
      contributedAmount: approvedAmt,
      targetAmount: targetForMonth,
      status: cleared ? 'cleared' : pendingAmt > 0 ? 'pending' : 'due',
    };
  });

  const thisMonthClearanceTotalMembers = contributingActiveMembers.length;
  const thisMonthClearanceClearedMembers = thisMonthMemberClearance.filter((e) => e.cleared).length;
  const thisMonthContributionTarget = isProjectMonthActive
    ? round2(thisMonthClearanceTotalMembers * monthlyTarget)
    : 0;
  const thisMonthContributionCollected = round2(
    approvedContributions
      .filter((c) => c.billingMonth === currentMonthKey)
      .reduce((s, c) => s + c.amount, 0)
  );

  let cumulativeExpectedTarget = 0;
  let cumulativeUnpaidDue = 0;
  contributingActiveMembers.forEach((m) => {
    const effectiveStartYm = computeEffectiveMemberStartMonth(
      m.joinedAt,
      projectStartYm,
      currentMonthKey
    );
    const months =
      effectiveStartYm <= currentMonthKey
        ? listBillingMonthsBetween(effectiveStartYm, currentMonthKey)
        : [];
    months.forEach((ym) => {
      const ymTarget = round2(
        resolveMonthlyContributionTarget(state.fundConfig, ym, referenceDate)
      );
      cumulativeExpectedTarget = round2(cumulativeExpectedTarget + ymTarget);
      const ymPaid = round2(
        approvedContributions
          .filter((c) => c.userId === m.id && c.billingMonth === ym)
          .reduce((s, c) => s + c.amount, 0)
      );
      if (ymPaid < ymTarget) {
        cumulativeUnpaidDue = round2(cumulativeUnpaidDue + round2(ymTarget - ymPaid));
      }
    });
  });

  const thisMonthDueTarget = round2(Math.max(thisMonthContributionTarget, cumulativeExpectedTarget));
  const thisMonthDueRemaining = round2(cumulativeUnpaidDue);

  let thisMonthHasanInstallmentNeed = 0;
  let thisMonthHasanInstallmentCollected = 0;
  state.loans
    .filter(
      (l) =>
        (l.status === 'active' || l.status === 'repaid') &&
        isLoanOnOrAfterProjectStart(l, projectStartDate)
    )
    .forEach((l) => {
      l.installments.forEach((inst) => {
        const dueInCurrentMonth = inst.dueDate.slice(0, 7) === currentMonthKey;
        const paidYm = inst.paidAt
          ? getDhakaYearMonthFromIso(inst.paidAt)
          : inst.dueDate.slice(0, 7);
        const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];

        if (inst.status === 'paid') {
          if (subs.length > 0) {
            let subPaidTotal = 0;
            let paidThisMonth = 0;
            for (const sub of subs) {
              if (sub.status !== 'paid') continue;
              const subAmt = Math.max(0, sub.amount || 0);
              subPaidTotal += subAmt;
              const subYm = sub.paidAt ? getDhakaYearMonthFromIso(sub.paidAt) : paidYm;
              if (subYm === currentMonthKey) {
                paidThisMonth += subAmt;
              }
            }
            const totalPaid = inst.paidAmount || inst.amount || 0;
            const residual = Math.max(0, round2(totalPaid - subPaidTotal));
            if (residual > 0 && paidYm === currentMonthKey) {
              paidThisMonth += residual;
            }
            if (paidThisMonth > 0) {
              thisMonthHasanInstallmentNeed += paidThisMonth;
              thisMonthHasanInstallmentCollected += paidThisMonth;
            }
          } else if (paidYm === currentMonthKey) {
            const paidAmt = inst.paidAmount || inst.amount || 0;
            thisMonthHasanInstallmentNeed += Math.max(inst.amount || 0, paidAmt);
            thisMonthHasanInstallmentCollected += paidAmt;
          }
          return;
        }

        let paidThisMonth = 0;
        if (subs.length > 0) {
          let subPaidTotal = 0;
          for (const sub of subs) {
            if (sub.status !== 'paid') continue;
            const subAmt = Math.max(0, sub.amount || 0);
            subPaidTotal += subAmt;
            const subYm = sub.paidAt ? getDhakaYearMonthFromIso(sub.paidAt) : paidYm;
            if (subYm === currentMonthKey) {
              paidThisMonth += subAmt;
            }
          }
          const residual = Math.max(0, round2((inst.paidAmount || 0) - subPaidTotal));
          if (residual > 0 && paidYm === currentMonthKey) {
            paidThisMonth += residual;
          }
        } else if ((inst.paidAmount || 0) > 0 && paidYm === currentMonthKey) {
          paidThisMonth = inst.paidAmount || 0;
        }

        const remainingDue = Math.max(0, round2((inst.amount || 0) - (inst.paidAmount || 0)));
        thisMonthHasanInstallmentCollected += paidThisMonth;
        if (dueInCurrentMonth || inst.status === 'overdue') {
          thisMonthHasanInstallmentNeed += remainingDue + paidThisMonth;
        } else if (paidThisMonth > 0) {
          thisMonthHasanInstallmentNeed += paidThisMonth;
        }
      });
    });
  thisMonthHasanInstallmentNeed = round2(thisMonthHasanInstallmentNeed);
  thisMonthHasanInstallmentCollected = round2(thisMonthHasanInstallmentCollected);

  const activeBorrowers: ActiveBorrowerSummary[] = activeLoansList.map((l) => {
    const upcomingInsts = l.installments
      .filter(
        (inst) =>
          inst.status === 'scheduled' ||
          inst.status === 'overdue' ||
          inst.status === 'pending_verification' ||
          inst.status === 'awaiting_recipient_ack'
      )
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const missedInstallmentsCount = l.installments.filter((i) => i.status === 'overdue').length;
    return {
      loanId: l.id,
      borrowerId: l.borrowerId,
      borrowerName: l.borrowerName,
      borrowerCode: l.borrowerCode,
      mainAmount: l.amount,
      dueAmount: l.remainingBalance,
      totalRepaid: l.totalRepaid,
      nextDueDate: upcomingInsts[0]?.dueDate,
      missedInstallmentsCount,
    };
  });

  const personalContribs = state.contributions.filter(
    (c) => c.userId === currentUser.id && isContributionOnOrAfterProjectStart(c, projectStartDate)
  );
  const personalApproved = personalContribs.filter((c) => c.status === 'approved');
  const personalPending = personalContribs.filter(
    (c) => c.status === 'pending' || c.status === 'awaiting_recipient_ack'
  );

  const sortedPersonalContribs = [...personalContribs].sort((a, b) =>
    b.submittedAt.localeCompare(a.submittedAt)
  );
  const sortedPersonalApproved = [...personalApproved].sort((a, b) =>
    b.submittedAt.localeCompare(a.submittedAt)
  );
  const latestContrib = sortedPersonalApproved[0] || sortedPersonalContribs[0] || null;
  const lastContribution = latestContrib
    ? {
        id: latestContrib.id,
        billingMonth: latestContrib.billingMonth,
        amount: latestContrib.amount,
        submittedAt: latestContrib.submittedAt,
        status: latestContrib.status,
      }
    : null;

  const currentMonthTarget = isProjectMonthActive ? round2(monthlyTarget) : 0;
  const currentMonthSubmittedTotal = round2(
    personalContribs
      .filter(
        (c) =>
          c.billingMonth === currentMonthKey &&
          (c.status === 'approved' ||
            c.status === 'pending' ||
            c.status === 'awaiting_recipient_ack')
      )
      .reduce((sum, c) => sum + c.amount, 0)
  );
  const hasCurrentMonthApprovedOrPending =
    isProjectMonthActive &&
    currentMonthTarget > 0 &&
    currentMonthSubmittedTotal >= currentMonthTarget;
  const configuredMonthlyDueDay = state.fundConfig.monthlyDueDay ?? 10;

  let dueContributionMonths = 0;
  let dueContributionAmount = 0;
  let earliestUnpaidSubmittedMonth: string | null = null;
  if (!isAdminOnlyUser(currentUser)) {
    const effectiveStartYm = computeEffectiveMemberStartMonth(
      currentUser.joinedAt,
      projectStartYm,
      currentMonthKey
    );
    const months =
      effectiveStartYm <= currentMonthKey
        ? listBillingMonthsBetween(effectiveStartYm, currentMonthKey)
        : [];
    for (const ym of months) {
      const monthTarget = round2(
        resolveMonthlyContributionTarget(state.fundConfig, ym, referenceDate)
      );
      const paidForMonth = round2(
        personalApproved
          .filter((c) => c.billingMonth === ym)
          .reduce((s, c) => s + c.amount, 0)
      );
      if (paidForMonth < monthTarget) {
        dueContributionMonths += 1;
        dueContributionAmount = round2(dueContributionAmount + round2(monthTarget - paidForMonth));
      }
      if (!earliestUnpaidSubmittedMonth && monthTarget > 0) {
        const submittedForMonth = round2(
          personalContribs
            .filter(
              (c) =>
                c.billingMonth === ym &&
                (c.status === 'approved' ||
                  c.status === 'pending' ||
                  c.status === 'awaiting_recipient_ack')
            )
            .reduce((s, c) => s + c.amount, 0)
        );
        if (submittedForMonth < monthTarget) {
          earliestUnpaidSubmittedMonth = ym;
        }
      }
    }
  }

  // Each billing month's last payment date is the dueDay of THAT same month
  // (e.g. Nov -> Nov 10, Dec -> Dec 10). Never map Nov's due date to Dec 10.
  let nextContributionDeadline: string;
  if (earliestUnpaidSubmittedMonth) {
    const [uy, um] = earliestUnpaidSubmittedMonth.split('-').map(Number);
    nextContributionDeadline = getMonthDueDate(uy, um - 1, configuredMonthlyDueDay);
  } else if (!isProjectMonthActive && /^\d{4}-\d{2}$/.test(projectStartYm)) {
    const [py, pm] = projectStartYm.split('-').map(Number);
    nextContributionDeadline = getMonthDueDate(py, pm - 1, configuredMonthlyDueDay);
  } else {
    nextContributionDeadline = hasCurrentMonthApprovedOrPending
      ? getMonthDueDate(dhakaYear, dhakaMonth, configuredMonthlyDueDay)
      : getMonthDueDate(dhakaYear, dhakaMonth - 1, configuredMonthlyDueDay);
  }

  const personalLoans = projectLoans.filter((l) => l.borrowerId === currentUser.id);
  const personalActiveLoans = personalLoans.filter((l) => l.status === 'active');
  const activeLoanBalance = round2(
    personalActiveLoans.reduce((sum, l) => sum + l.remainingBalance, 0)
  );
  const activeLoanMainAmount = round2(
    personalActiveLoans.reduce((sum, l) => sum + l.amount, 0)
  );
  const activeLoanDueAmount = activeLoanBalance;
  const totalRepaidPersonal = round2(personalLoans.reduce((sum, l) => sum + l.totalRepaid, 0));

  const allPersonalPaidInsts = personalLoans
    .flatMap((l) =>
      l.installments
        .filter((inst) => inst.status === 'paid' && inst.paidAt)
        .map((inst) => ({
          loanId: l.id,
          applicationId: l.applicationId || l.id,
          installmentNumber: inst.installmentNumber,
          amount: inst.paidAmount,
          paidAt: inst.paidAt!,
        }))
    )
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt));
  const lastHasanInstallment = allPersonalPaidInsts[0] || null;

  const overduePersonalInsts = personalActiveLoans.flatMap((l) =>
    l.installments.filter((i) => i.status === 'overdue')
  );
  const missedInstallmentsCount = overduePersonalInsts.length;
  const missedInstallmentsAmount = round2(
    overduePersonalInsts.reduce((s, i) => s + Math.max(0, round2((i.amount || 0) - (i.paidAmount || 0))), 0)
  );

  const nextLoanInsts = personalActiveLoans
    .flatMap((l) =>
      l.installments.filter(
        (i) =>
          i.status === 'scheduled' ||
          i.status === 'overdue' ||
          i.status === 'pending_verification' ||
          i.status === 'awaiting_recipient_ack'
      )
    )
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const nextLoanDeadline = nextLoanInsts[0]?.dueDate || null;
  const nextOverallDeadline =
    nextLoanDeadline && nextLoanDeadline < nextContributionDeadline
      ? nextLoanDeadline
      : nextContributionDeadline;

  const personalTotalContributed = round2(personalApproved.reduce((s, c) => s + c.amount, 0));
  const totalProfitDistributed =
    Math.round(
      state.halalProjects.reduce(
        (sum, proj) =>
          sum +
          (proj.distributions || [])
            .filter((dist) => isIsoRecordOnOrAfterProjectStart(dist.distributedAt, projectStartDate))
            .reduce(
              (dSum, dist) =>
                dSum +
                dist.allocations
                  .filter((a) => a.userId === currentUser.id)
                  .reduce((aSum, a) => aSum + a.payoutAmount, 0),
              0
            ),
        0
      ) * 100
    ) / 100;

  const maturity = new Date(`${state.fundConfig.maturityDate}T23:59:59.999Z`);
  const diffMs = maturity.getTime() - now.getTime();
  const daysUntilMaturity = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  const phase = now <= maturity ? 'qard_hasan' : 'halal_investment';

  // Build monthly cashflow series from contributions + loans + repayments
  const monthMap = new Map<string, MonthlyCashflowPoint>();
  const ensureMonth = (m: string) => {
    if (!monthMap.has(m)) {
      monthMap.set(m, { month: m, contributions: 0, disbursed: 0, repaid: 0 });
    }
    return monthMap.get(m)!;
  };

  approvedContributions.forEach((c) => {
    const pt = ensureMonth(c.billingMonth);
    pt.contributions = round2(pt.contributions + c.amount);
  });
  disbursedLoans.forEach((l) => {
    const disbYm = getDhakaYearMonthFromIso(l.disbursedAt || l.approvedAt || l.requestedAt);
    if (disbYm) {
      const pt = ensureMonth(disbYm);
      pt.disbursed = round2(pt.disbursed + l.amount);
    }
    l.installments.forEach((inst) => {
      const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
      const fallbackPaidYm = getDhakaYearMonthFromIso(inst.paidAt || inst.dueDate);
      if (subs.length > 0) {
        let subPaidTotal = 0;
        for (const sub of subs) {
          if (sub.status !== 'paid') continue;
          const subAmt = round2(Math.max(0, sub.amount || 0));
          subPaidTotal = round2(subPaidTotal + subAmt);
          const subYm = getDhakaYearMonthFromIso(sub.paidAt) || fallbackPaidYm;
          if (subYm && subAmt > 0) {
            const pt = ensureMonth(subYm);
            pt.repaid = round2(pt.repaid + subAmt);
          }
        }
        const paidTarget = round2(
          inst.status === 'paid' ? inst.paidAmount || inst.amount || 0 : inst.paidAmount || 0
        );
        const residual = round2(Math.max(0, paidTarget - subPaidTotal));
        if (residual > 0 && fallbackPaidYm) {
          const pt = ensureMonth(fallbackPaidYm);
          pt.repaid = round2(pt.repaid + residual);
        }
      } else if (inst.status === 'paid' && inst.paidAt) {
        const pt = ensureMonth(getDhakaYearMonthFromIso(inst.paidAt));
        pt.repaid = round2(pt.repaid + (inst.paidAmount || inst.amount || 0));
      } else if ((inst.paidAmount || 0) > 0 && fallbackPaidYm) {
        const pt = ensureMonth(fallbackPaidYm);
        pt.repaid = round2(pt.repaid + (inst.paidAmount || 0));
      }
    });
  });

  const monthlySeries = Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month));

  const pendingMembersCount = state.users.filter(
    (u) => u.status === 'pending_approval' || u.status === 'pending_activation'
  ).length;
  const pendingProfileRequestsCount =
    currentUser.role === 'admin'
      ? (state.profileChangeRequests || []).filter((r) => r.status === 'pending').length
      : 0;
  const openDecisionPollsCount = (state.decisionPolls || []).filter(
    (p) => p.status === 'open' && canUserViewPoll(p, state, currentUser)
  ).length;
  const nowMs = now.getTime();

  const unreadNotificationsCount = state.emailNotifications.filter(
    (n) => !n.readByRecipient && isNotificationForUser(n, currentUser)
  ).length;

  const emailQueueAttentionCount =
    currentUser.role === 'admin'
      ? (state.emailQueue || []).filter(
          (q) => q.status === 'pending' || q.status === 'retrying' || q.status === 'failed'
        ).length
      : 0;

  const prevMonthKey = shiftYearMonth(currentMonthKey, -1);

  const shiftMonthBack = (ym: string): string => {
    const [yStr, mStr] = ym.split('-');
    const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 2, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  };

  const leaderboard: LeaderboardEntry[] = contributingActiveMembers
    .map((member) => {
      const memberApproved = approvedContributions.filter((c) => c.userId === member.id);
      const totalContributed = round2(memberApproved.reduce((sum, c) => sum + c.amount, 0));
      const approvedByMonth = new Map<string, number>();
      for (const c of memberApproved) {
        approvedByMonth.set(
          c.billingMonth,
          round2((approvedByMonth.get(c.billingMonth) || 0) + c.amount)
        );
      }
      const paidMonths = new Set(
        Array.from(approvedByMonth.entries())
          .filter(([ym, amt]) => {
            const target = round2(
              resolveMonthlyContributionTarget(state.fundConfig, ym, referenceDate)
            );
            return target <= 0 ? amt > 0 : amt >= target;
          })
          .map(([ym]) => ym)
      );
      const approvedMonthsCount = paidMonths.size;
      const currentMonthPaid = paidMonths.has(currentMonthKey);

      let streak = 0;
      let cursor = currentMonthPaid
        ? currentMonthKey
        : paidMonths.has(prevMonthKey)
          ? prevMonthKey
          : '';
      while (cursor && cursor >= projectStartYm && paidMonths.has(cursor) && streak < 120) {
        streak += 1;
        cursor = shiftMonthBack(cursor);
      }

      const effectiveStartYm = computeEffectiveMemberStartMonth(
        member.joinedAt,
        projectStartYm,
        currentMonthKey
      );
      let monthsSinceJoined = 0;
      if (effectiveStartYm <= currentMonthKey) {
        const [sy, sm] = effectiveStartYm.split('-').map(Number);
        monthsSinceJoined = Math.max(
          1,
          (dhakaYear - sy) * 12 + (dhakaMonth - sm) + 1
        );
      }
      const denominator = Math.max(monthsSinceJoined, approvedMonthsCount, 1);
      const consistencyScore = Math.min(
        100,
        Math.round((approvedMonthsCount / denominator) * 100)
      );

      return {
        userId: member.id,
        memberName: member.name,
        memberCode: member.memberCode,
        photoUrl: member.photoUrl,
        totalContributed,
        approvedContributionsCount: memberApproved.length,
        approvedMonthsCount,
        currentStreakMonths: streak,
        consistencyScore,
        currentMonthPaid,
        isSelf: member.id === currentUser.id,
      };
    })
    .sort((a, b) => {
      if (b.totalContributed !== a.totalContributed) {
        return b.totalContributed - a.totalContributed;
      }
      if (b.currentStreakMonths !== a.currentStreakMonths) {
        return b.currentStreakMonths - a.currentStreakMonths;
      }
      return b.approvedMonthsCount - a.approvedMonthsCount;
    });

  const rawCommitteeAccess = getMemberCommitteeAccess(state, currentUser.id);
  const upcomingMeetingsCount = (state.meetings || []).filter((m) => {
    if (m.status !== 'scheduled') return false;
    const ms = Date.parse(String(m.scheduledFor || ''));
    if (Number.isFinite(ms) && ms < nowMs) return false;
    return canUserViewMeeting(m, currentUser.id, {
      isAdmin: currentUser.role === 'admin',
      isShuraMember: rawCommitteeAccess.isShuraMember,
      isAccountsMember: rawCommitteeAccess.isAccountsMember,
    });
  }).length;
  const availableSessionRoles = resolveAvailableSessionRoles(currentUser, rawCommitteeAccess);
  const activeSessionRole = resolveEffectiveActiveSessionRole(
    availableSessionRoles,
    currentUser.activeSessionRole,
    currentUser.role
  );
  const committeeAccess = getEffectiveMemberCommitteeAccess(state, currentUser);
  const pendingMyShuraSignatureCount = committeeAccess.isShuraMember
    ? projectLoans.filter((l) => {
        if (l.status !== 'pending_shura_review' || l.borrowerId === currentUser.id) return false;
        const activeRound = l.shuraReviewRound || 1;
        return !(l.shuraReviews || []).some(
          (r) =>
            r.memberId === currentUser.id &&
            (r.round || 1) === activeRound
        );
      }).length
    : 0;
  const pendingAccountsDisbursementCount = committeeAccess.isAccountsMember
    ? projectLoans.filter(
        (l) =>
          (l.status === 'approved_pending_disbursement' ||
            l.status === 'pending_accounts_decision') &&
          l.borrowerId !== currentUser.id
      ).length
    : 0;

  const pendingP2pContribAckCount = state.contributions.filter(
    (c) =>
      c.status === 'awaiting_recipient_ack' &&
      c.p2pRecipientUserId === currentUser.id &&
      isContributionOnOrAfterProjectStart(c, projectStartDate)
  ).length;
  const pendingP2pInstAckCount = countPendingP2pInstallmentAcks(
    projectLoans,
    currentUser.id
  );
  const pendingP2pAckCount = pendingP2pContribAckCount + pendingP2pInstAckCount;

  const fundSources = computeSeparatedFundPools(state, projectStartDate);
  const monthlyLiquidityPlan = evaluateMonthlyCollectionPriorityPlan(state, now);

  return {
    config: {
      ...state.fundConfig,
      monthlyContributionAmount: monthlyTarget,
    },
    phase,
    daysUntilMaturity,
    treasury: {
      totalContributionsPool,
      approvedContributionsCount: approvedContributions.length,
      amanahHeight,
      currentBalance: centralBalance,
      qardHasanTotalCurrent,
      totalLoansDisbursed,
      approvedLoansDeducted,
      totalRepaid,
      activeLoansOutstanding,
      centralBalance,
      availableLiquidity,
      pendingContributionsAmount,
      pendingContributionsCount: pendingContributions.length,
      pendingLoansReviewCount,
      pendingShuraReviewCount,
      pendingVotesCount,
      pendingDisbursementsCount,
      deferredLoansCount,
      pendingRepaymentsCount,
      overdueInstallmentsCount,
      totalProfitDistributedPool,
      activeMembersCount: state.users.filter((u) => u.status === 'active').length,
      contributingMembersCount: contributingActiveMembers.length,
      pendingMembersCount,
      pendingProfileRequestsCount,
      openDecisionPollsCount,
      upcomingMeetingsCount,
      unreadNotificationsCount,
      emailQueueAttentionCount,
      thisMonthKey: currentMonthKey,
      thisMonthContributionTarget,
      thisMonthContributionCollected,
      thisMonthDueTarget,
      thisMonthDueRemaining,
      thisMonthHasanInstallmentNeed,
      thisMonthHasanInstallmentCollected,
      thisMonthClearanceTotalMembers,
      thisMonthClearanceClearedMembers,
      activeBorrowers,
      thisMonthMemberClearance,
      fundSources,
      monthlyLiquidityPlan,
    },
    personal: {
      totalContributed: personalTotalContributed,
      approvedContributionsCount: personalApproved.length,
      pendingContributionsCount: personalPending.length,
      pendingP2pAckCount,
      lastContribution,
      nextContributionDeadline,
      dueContributionMonths,
      dueContributionAmount,
      activeLoanBalance,
      activeLoanMainAmount,
      activeLoanDueAmount,
      totalRepaidPersonal,
      lastHasanInstallment,
      missedInstallmentsCount,
      missedInstallmentsAmount,
      nextLoanDeadline,
      nextOverallDeadline,
      totalProfitDistributed,
      eligibility: evaluateLoanEligibility(state, currentUser.id, now, currentUser.role),
      isShuraMember: committeeAccess.isShuraMember,
      isAccountsMember: committeeAccess.isAccountsMember,
      hasSeatedAccountsCommittee: committeeAccess.accountsMembers.length > 0,
      isBankHolderMember: committeeAccess.isBankHolderMember,
      isSmsReceiver: committeeAccess.isSmsReceiver,
      hasDesignatedSmsReceiver: committeeAccess.hasDesignatedSmsReceiver,
      ...(committeeAccess.smsReceiverSeat
        ? {
            smsReceiverMemberName: committeeAccess.smsReceiverSeat.memberName,
            smsReceiverMemberCode: committeeAccess.smsReceiverSeat.memberCode,
          }
        : {}),
      activeSessionRole,
      availableSessionRoles,
      pendingMyShuraSignatureCount,
      pendingAccountsDisbursementCount,
    },
    monthlySeries,
    leaderboard,
    storageEngine: getStorageEngine(),
  };
}

export function hydrateContributionForViewer(
  contribution: Contribution,
  viewer: PublicUser,
  state?: DatabaseState
): Contribution {
  const access = state ? getEffectiveMemberCommitteeAccess(state, viewer) : null;
  const isP2pRecipient =
    contribution.settlementChannel === 'p2p' && contribution.p2pRecipientUserId === viewer.id;
  const isCentralBankHolder =
    (Boolean(access?.isSmsReceiver) || Boolean(access?.isBankHolderMember)) &&
    contribution.settlementChannel !== 'p2p';
  const canDecrypt =
    viewer.role === 'admin' ||
    Boolean(access?.isAccountsMember) ||
    isCentralBankHolder ||
    isP2pRecipient ||
    viewer.id === contribution.userId;

  if (!canDecrypt) {
    return { ...contribution, decryptedDetails: undefined };
  }
  try {
    const decryptedDetails = decryptSensitiveObject<ContributionSensitiveDetails>(
      contribution.encryptedDetails
    );
    return { ...contribution, decryptedDetails };
  } catch {
    return contribution;
  }
}

export function hydrateLoanForViewer(
  loan: LoanRequest,
  viewer: PublicUser,
  state?: DatabaseState
): LoanRequest {
  const access = state ? getEffectiveMemberCommitteeAccess(state, viewer) : null;
  const canDecryptSensitive = state
    ? canUserViewLoanDossier(state, viewer, loan)
    : viewer.role === 'admin' || viewer.id === loan.borrowerId;

  let decryptedSensitiveNotes: LoanSensitiveDetails | undefined;
  if (canDecryptSensitive) {
    try {
      decryptedSensitiveNotes = decryptSensitiveObject<LoanSensitiveDetails>(
        loan.encryptedSensitiveNotes
      );
    } catch {
      decryptedSensitiveNotes = undefined;
    }
  }

  const hydratedInstallments = (loan.installments || []).map((inst) => {
    const isInstP2pRecipient =
      (inst.settlementChannel === 'p2p' && inst.p2pRecipientUserId === viewer.id) ||
      (Array.isArray(inst.partialSubmissions) &&
        inst.partialSubmissions.some(
          (sub) => sub.settlementChannel === 'p2p' && sub.p2pRecipientUserId === viewer.id
        ));
    const isCentralInst = inst.settlementChannel !== 'p2p';
    const canSeeReceipt =
      canDecryptSensitive ||
      isInstP2pRecipient ||
      Boolean(access?.isAccountsMember) ||
      (isCentralInst && (Boolean(access?.isSmsReceiver) || Boolean(access?.isBankHolderMember)));

    const hydratedPartialSubmissions = Array.isArray(inst.partialSubmissions)
      ? inst.partialSubmissions.map((sub) => {
          const isCentralSub = sub.settlementChannel !== 'p2p';
          const canSeeSubReceipt =
            canDecryptSensitive ||
            (sub.settlementChannel === 'p2p' && sub.p2pRecipientUserId === viewer.id) ||
            Boolean(access?.isAccountsMember) ||
            (isCentralSub &&
              (Boolean(access?.isSmsReceiver) || Boolean(access?.isBankHolderMember)));
          if (!sub.encryptedReceipt || !canSeeSubReceipt) {
            return { ...sub, decryptedReceipt: undefined };
          }
          try {
            const decryptedReceipt = decryptSensitiveObject<RepaymentReceiptDetails>(
              sub.encryptedReceipt
            );
            return { ...sub, decryptedReceipt };
          } catch {
            return sub;
          }
        })
      : undefined;

    if (!inst.encryptedReceipt || !canSeeReceipt) {
      return {
        ...inst,
        decryptedReceipt: undefined,
        ...(hydratedPartialSubmissions ? { partialSubmissions: hydratedPartialSubmissions } : {}),
      };
    }
    try {
      const decryptedReceipt = decryptSensitiveObject<RepaymentReceiptDetails>(
        inst.encryptedReceipt
      );
      return {
        ...inst,
        decryptedReceipt,
        ...(hydratedPartialSubmissions ? { partialSubmissions: hydratedPartialSubmissions } : {}),
      };
    } catch {
      return {
        ...inst,
        ...(hydratedPartialSubmissions ? { partialSubmissions: hydratedPartialSubmissions } : {}),
      };
    }
  });

  const safeVotes = loan.votes || [];
  const isAdmin = viewer.role === 'admin';
  const approveCountRaw = safeVotes.filter((v) => v.decision === 'approve').length;
  const rejectCountRaw = safeVotes.filter((v) => v.decision === 'reject').length;
  // Historical/pre-existing decided loans without voteResultRevealed explicitly false are considered revealed
  const isRevealed =
    Boolean(loan.voteResultRevealed) ||
    (loan.voteResultRevealed !== false &&
      loan.status !== 'pending_vote' &&
      loan.status !== 'pending_manager_review' &&
      loan.status !== 'pending_shura_review');

  // Before reveal: everyone sees only the number of ballots cast — not the tally.
  // After reveal (or admin audit): show approve/reject counts.
  // Voter identities are never exposed to Shura or general members — only a count.
  const showTally = isAdmin || isRevealed;

  const selfVote = safeVotes.find((v) => v.voterId === viewer.id);
  const selfVotesOnly = selfVote
    ? [
        {
          ...selfVote,
          isSelf: true,
          voterId: viewer.id,
          voterName: 'You (Shura Member)',
          voterRole: selfVote.voterRole,
        },
      ]
    : [];

  const rawSignedApplicationJson = canDecryptSensitive
    ? loan.signedApplicationJson ||
      (state
        ? buildSignedLoanApplicationJson({
            state,
            loan,
            sensitiveNotes: decryptedSensitiveNotes,
          })
        : undefined)
    : undefined;

  const activeShuraRound = loan.shuraReviewRound || 1;
  const rawShuraReviews = Array.isArray(loan.shuraReviews) ? loan.shuraReviews : [];
  const rawShuraHistory = Array.isArray(loan.shuraReviewHistory) ? loan.shuraReviewHistory : [];
  const shuraFinalApproved = isShuraRoundFinalApproved(loan);
  const shuraVotesCount = rawShuraReviews.filter(
    (r) => (r.round || 1) === activeShuraRound
  ).length;
  const hasCurrentUserShuraReviewed = rawShuraReviews.some(
    (r) => r.memberId === viewer.id && (r.round || 1) === activeShuraRound
  );
  const sanitizedShuraReviews = sanitizeShuraReviewsForViewer({
    reviews: rawShuraReviews,
    round: activeShuraRound,
    viewerId: viewer.id,
    revealApprovedIdentities: shuraFinalApproved,
  });
  // Never reveal peer voter or decliner identities in prior round history.
  const sanitizedShuraHistory = sanitizeShuraReviewsForViewer({
    reviews: rawShuraHistory,
    round: activeShuraRound,
    viewerId: viewer.id,
    revealApprovedIdentities: false,
  });
  const sanitizedShuraDeclineSummary = redactShuraDeclineSummary(loan.shuraDeclineSummary);
  const signedApplicationJson = rawSignedApplicationJson
    ? sanitizeSignedLoanDocumentForViewer(rawSignedApplicationJson, loan, viewer.id)
    : undefined;

  return {
    ...loan,
    shuraVotesCount,
    hasCurrentUserShuraReviewed,
    shuraAssignedMembers: shuraFinalApproved ? loan.shuraAssignedMembers : undefined,
    shuraReviews: sanitizedShuraReviews,
    shuraReviewHistory: sanitizedShuraHistory,
    shuraDeclineSummary: sanitizedShuraDeclineSummary,
    // Non-admins: only their own ballot (no peer identities). Admins get an audit ledger separately.
    votes: isAdmin ? [] : selfVotesOnly,
    voteResultRevealed: isRevealed,
    totalVotesCast: loan.votes.length,
    approveCount: showTally ? approveCountRaw : undefined,
    rejectCount: showTally ? rejectCountRaw : undefined,
    // Admin-only full ledger for compliance audits — never sent to Shura or members.
    adminVoteLedger: isAdmin
      ? loan.votes.map((v) => ({
          ...v,
          isSelf: v.voterId === viewer.id,
        }))
      : undefined,
    decryptedSensitiveNotes,
    signedApplicationJson,
    installments: hydratedInstallments,
  };
}

export function hydrateHalalProjectForViewer(
  project: HalalProject,
  viewer: PublicUser
): HalalProject {
  const anonymizedVotes = project.votes.map((v, idx) => {
    const isSelf = v.voterId === viewer.id;
    return {
      ...v,
      isSelf,
      voterId: isSelf ? viewer.id : `anon-${v.signatureHash.slice(0, 8)}-${idx + 1}`,
      voterName: isSelf ? 'You (Verified Member)' : `Anonymous Member #${idx + 1}`,
      voterRole: (isSelf ? v.voterRole : 'member') as UserRole,
    };
  });

  const isAdmin = viewer.role === 'admin';
  const yesCountRaw = project.votes.filter((v) => v.decision === 'yes').length;
  const noCountRaw = project.votes.filter((v) => v.decision === 'no').length;
  const isRevealed =
    Boolean(project.voteResultRevealed) ||
    (project.voteResultRevealed !== false && project.votingStatus !== 'open');

  return {
    ...project,
    votes: isAdmin ? anonymizedVotes : anonymizedVotes.filter((v) => v.isSelf),
    voteResultRevealed: isRevealed,
    totalVotesCast: project.votes.length,
    yesCount: isAdmin || isRevealed ? yesCountRaw : undefined,
    noCount: isAdmin || isRevealed ? noCountRaw : undefined,
    adminVoteLedger: isAdmin
      ? project.votes.map((v) => ({
          ...v,
          isSelf: v.voterId === viewer.id,
        }))
      : undefined,
  };
}

function matchesPollAudience(
  audience: PollAudience,
  memberIds: string[] | undefined,
  userId: string,
  access: { isShuraMember: boolean; isAccountsMember: boolean },
  isAdmin: boolean,
  isActive: boolean
): boolean {
  if (!isActive && !isAdmin) return false;
  if (audience === 'shura_committee') return access.isShuraMember;
  if (audience === 'accounts_committee') return access.isAccountsMember;
  if (audience === 'selected_members') {
    return Array.isArray(memberIds) && memberIds.includes(userId);
  }
  return isActive;
}

export function resolvePollEffectiveVisibility(poll: DecisionPoll): {
  audience: PollAudience;
  memberIds?: string[];
} {
  const audience: PollAudience =
    poll.visibilityAudience === 'shura_committee' ||
    poll.visibilityAudience === 'accounts_committee' ||
    poll.visibilityAudience === 'selected_members'
      ? poll.visibilityAudience
      : 'all_members';
  return {
    audience,
    memberIds:
      audience === 'selected_members' && Array.isArray(poll.visibilityMemberIds)
        ? poll.visibilityMemberIds
        : undefined,
  };
}

export function resolvePollEffectiveVoters(poll: DecisionPoll): {
  audience: PollAudience;
  memberIds?: string[];
} {
  if (
    poll.voterAudience === 'all_members' ||
    poll.voterAudience === 'shura_committee' ||
    poll.voterAudience === 'accounts_committee' ||
    poll.voterAudience === 'selected_members'
  ) {
    return {
      audience: poll.voterAudience,
      memberIds:
        poll.voterAudience === 'selected_members' && Array.isArray(poll.voterMemberIds)
          ? poll.voterMemberIds
          : undefined,
    };
  }
  // Default voters to match the visibility audience for legacy or omitted values.
  return resolvePollEffectiveVisibility(poll);
}

export function canUserViewPoll(
  poll: DecisionPoll,
  state: DatabaseState,
  viewer: Pick<PublicUser, 'id' | 'role' | 'status' | 'activeSessionRole' | 'sessionRoleLocked'>
): boolean {
  if (viewer.role === 'admin') return true;
  if (poll.createdById === viewer.id) return true;
  if (viewer.status !== 'active') return false;

  const access = getEffectiveMemberCommitteeAccess(state, viewer);
  const vis = resolvePollEffectiveVisibility(poll);
  if (matchesPollAudience(vis.audience, vis.memberIds, viewer.id, access, false, true)) {
    return true;
  }
  // Anyone explicitly permitted to vote can also view the poll so they can cast their ballot.
  const voters = resolvePollEffectiveVoters(poll);
  return matchesPollAudience(voters.audience, voters.memberIds, viewer.id, access, false, true);
}

export function canUserVoteOnPoll(
  poll: DecisionPoll,
  state: DatabaseState,
  viewer: Pick<PublicUser, 'id' | 'role' | 'status' | 'activeSessionRole' | 'sessionRoleLocked'>
): boolean {
  if (viewer.role === 'admin') return false;
  if (viewer.status !== 'active') return false;

  const access = getEffectiveMemberCommitteeAccess(state, viewer);
  const voters = resolvePollEffectiveVoters(poll);
  return matchesPollAudience(voters.audience, voters.memberIds, viewer.id, access, false, true);
}

export function shouldNotifyMemberForPoll(
  poll: DecisionPoll,
  state: DatabaseState,
  member: StoredUser
): boolean {
  if (member.status !== 'active') return false;
  if (poll.createdById === member.id) return true;
  const access = getMemberCommitteeAccess(state, member.id);
  const vis = resolvePollEffectiveVisibility(poll);
  if (matchesPollAudience(vis.audience, vis.memberIds, member.id, access, false, true)) {
    return true;
  }
  const voters = resolvePollEffectiveVoters(poll);
  return matchesPollAudience(voters.audience, voters.memberIds, member.id, access, false, true);
}

export function hydrateDecisionPollForViewer(
  poll: DecisionPoll,
  viewer: PublicUser,
  state?: DatabaseState
): DecisionPoll {
  const isAdmin = viewer.role === 'admin';
  const isCreator = poll.createdById === viewer.id;
  const isRevealed = Boolean(poll.voteResultRevealed);
  const ballotMode: PollBallotMode = poll.ballotMode === 'open' ? 'open' : 'secret';
  const isOpenBallot = ballotMode === 'open';

  const vis = resolvePollEffectiveVisibility(poll);
  const voters = resolvePollEffectiveVoters(poll);

  const hydratedVotes = isOpenBallot
    ? poll.votes.map((v) => ({
        ...v,
        isSelf: v.voterId === viewer.id,
      }))
    : poll.votes.map((v, idx) => {
        const isSelf = v.voterId === viewer.id;
        return {
          ...v,
          isSelf,
          voterId: isSelf ? viewer.id : `anon-${v.signatureHash.slice(0, 8)}-${idx + 1}`,
          voterName: isSelf ? 'You (Verified Member)' : `Anonymous Member #${idx + 1}`,
          voterRole: (isSelf ? v.voterRole : 'member') as UserRole,
        };
      });

  const canSeeTally = isAdmin || isRevealed || isOpenBallot;
  const options = poll.options.map((opt) => ({
    ...opt,
    voteCount: canSeeTally
      ? poll.votes.filter((v) => v.optionId === opt.id).length
      : undefined,
  }));

  const canViewerVote = state
    ? canUserVoteOnPoll(poll, state, viewer)
    : !isAdmin && viewer.status === 'active';

  return {
    ...poll,
    ballotMode,
    visibilityAudience: vis.audience,
    visibilityMemberIds: isAdmin || isCreator ? vis.memberIds : undefined,
    visibilityMemberCount:
      vis.audience === 'selected_members' ? (vis.memberIds?.length ?? 0) : undefined,
    voterAudience: voters.audience,
    voterMemberIds: isAdmin || isCreator ? voters.memberIds : undefined,
    voterMemberCount:
      voters.audience === 'selected_members' ? (voters.memberIds?.length ?? 0) : undefined,
    canViewerVote,
    options,
    votes: isOpenBallot || isAdmin ? hydratedVotes : hydratedVotes.filter((v) => v.isSelf),
    totalVotesCast: poll.votes.length,
    adminVoteLedger: isAdmin
      ? poll.votes.map((v) => ({
          ...v,
          isSelf: v.voterId === viewer.id,
        }))
      : undefined,
  };
}

export function buildMemberSummaries(
  state: DatabaseState,
  includeRegistrationDetails = false
): MemberSummary[] {
  const projectStartDate = resolveProjectStartDate(state.fundConfig);
  const fcmTokensByUserId = includeRegistrationDetails
    ? (state.fcmTokens || []).reduce((map, rec) => {
        if (!rec?.userId || !rec?.token) return map;
        const list = map.get(rec.userId);
        if (list) list.push(rec);
        else map.set(rec.userId, [rec]);
        return map;
      }, new Map<string, FcmDeviceTokenRecord[]>())
    : null;
  return state.users.map((u) => {
    const approvedContribs = state.contributions.filter(
      (c) =>
        c.userId === u.id &&
        c.status === 'approved' &&
        isContributionOnOrAfterProjectStart(c, projectStartDate)
    );
    const totalContributed = round2(approvedContribs.reduce((s, c) => s + c.amount, 0));
    const userLoans = state.loans.filter(
      (l) => l.borrowerId === u.id && isLoanOnOrAfterProjectStart(l, projectStartDate)
    );
    const activeLoanBalance = round2(
      userLoans
        .filter((l) => l.status === 'active')
        .reduce((s, l) => s + l.remainingBalance, 0)
    );
    const hasActiveLoan = userLoans.some((l) =>
      [
        'pending_manager_review',
        'pending_shura_review',
        'pending_vote',
        'pending_accounts_decision',
        'approved_pending_disbursement',
        'deferred_next_month',
        'active',
      ].includes(l.status)
    );

    let registrationDetails: UserRegistrationDetails | undefined;
    if (includeRegistrationDetails && u.encryptedRegistrationDetails) {
      try {
        registrationDetails = decryptSensitiveObject<UserRegistrationDetails>(
          u.encryptedRegistrationDetails
        );
      } catch {
        registrationDetails = undefined;
      }
    }

    let activationCredentials: MemberActivationAdminView | undefined;
    if (includeRegistrationDetails && u.activationMeta) {
      activationCredentials = {
        memberCode: u.activationMeta.memberCode || u.memberCode,
        hasActiveOtp: Boolean(u.encryptedActivationOtp),
        issuedAt: u.activationMeta.issuedAt,
        issuedByName: u.activationMeta.issuedByName,
        emailSent: Boolean(u.activationMeta.emailSent),
        emailSentAt: u.activationMeta.emailSentAt,
        emailError: u.activationMeta.emailError,
        activatedAt: u.activationMeta.activatedAt,
        agreementAcceptedAt: u.activationMeta.agreementAcceptedAt,
        failedAttempts: u.activationMeta.failedAttempts || 0,
      };
    }

    let pushNotifications: MemberPushNotificationStatus | undefined;
    if (fcmTokensByUserId) {
      const userTokens = fcmTokensByUserId.get(u.id) || [];
      const platformSet = new Set<FcmPushPlatform>();
      let lastUpdatedAt: string | undefined;
      let lastSuccessAt: string | undefined;
      for (const rec of userTokens) {
        if (rec.platform) platformSet.add(rec.platform);
        if (rec.updatedAt && (!lastUpdatedAt || rec.updatedAt > lastUpdatedAt)) {
          lastUpdatedAt = rec.updatedAt;
        }
        if (rec.lastSuccessAt && (!lastSuccessAt || rec.lastSuccessAt > lastSuccessAt)) {
          lastSuccessAt = rec.lastSuccessAt;
        }
      }
      pushNotifications = {
        enabled: userTokens.length > 0,
        deviceCount: userTokens.length,
        platforms: Array.from(platformSet),
        lastUpdatedAt,
        lastSuccessAt,
      };
    }

    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      roles: normalizeUserRoles(u.role, u.roles),
      memberCode: u.memberCode,
      status: u.status,
      joinedAt: u.joinedAt,
      phoneMasked: u.phoneMasked,
      photoUrl: u.photoUrl,
      registrationDetails,
      activationCredentials,
      pushNotifications,
      totalContributed,
      approvedContributionsCount: approvedContribs.length,
      activeLoanBalance,
      hasActiveLoan,
    };
  });
}

export function buildMemberPublicProfile(
  state: DatabaseState,
  targetUserId: string,
  viewer: PublicUser,
  referenceDate = new Date()
): MemberPublicProfile | null {
  const target = state.users.find((u) => u.id === targetUserId);
  if (!target) return null;
  if (target.status !== 'active' && viewer.role !== 'admin') return null;

  const projectStartDate = resolveProjectStartDate(state.fundConfig);
  const projectStartYm = projectStartDate.slice(0, 7);

  let reg: UserRegistrationDetails | undefined;
  if (target.encryptedRegistrationDetails) {
    try {
      reg = decryptSensitiveObject<UserRegistrationDetails>(target.encryptedRegistrationDetails);
    } catch {
      reg = undefined;
    }
  }

  const allApprovedContribs = state.contributions.filter(
    (c) => c.status === 'approved' && isContributionOnOrAfterProjectStart(c, projectStartDate)
  );
  const totalPool = round2(allApprovedContribs.reduce((sum, c) => sum + c.amount, 0));

  const memberContribs = state.contributions.filter(
    (c) => c.userId === target.id && isContributionOnOrAfterProjectStart(c, projectStartDate)
  );
  const memberApproved = memberContribs.filter((c) => c.status === 'approved');
  const memberPending = memberContribs.filter((c) => c.status === 'pending');

  const totalContributed = round2(memberApproved.reduce((sum, c) => sum + c.amount, 0));
  const memberApprovedByMonth = new Map<string, number>();
  for (const c of memberApproved) {
    memberApprovedByMonth.set(
      c.billingMonth,
      round2((memberApprovedByMonth.get(c.billingMonth) || 0) + c.amount)
    );
  }
  const paidMonths = new Set(
    Array.from(memberApprovedByMonth.entries())
      .filter(([ym, amt]) => {
        const ymTarget = round2(
          resolveMonthlyContributionTarget(state.fundConfig, ym, referenceDate)
        );
        return ymTarget <= 0 ? amt > 0 : amt >= ymTarget;
      })
      .map(([ym]) => ym)
  );
  const approvedMonthsCount = paidMonths.size;

  const now = referenceDate;
  const {
    year: dhakaYear,
    month: dhakaMonth,
    monthKey: currentMonthKey,
  } = getDhakaCurrentYearMonth(now);
  const prevMonthKey = shiftYearMonth(currentMonthKey, -1);

  const shiftMonthBack = (ym: string): string => {
    const [yStr, mStr] = ym.split('-');
    const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 2, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  };

  const currentMonthPaid = paidMonths.has(currentMonthKey);
  let streak = 0;
  let cursor = currentMonthPaid
    ? currentMonthKey
    : paidMonths.has(prevMonthKey)
      ? prevMonthKey
      : '';
  while (cursor && cursor >= projectStartYm && paidMonths.has(cursor) && streak < 120) {
    streak += 1;
    cursor = shiftMonthBack(cursor);
  }

  const effectiveStartYm = computeEffectiveMemberStartMonth(
    target.joinedAt,
    projectStartYm,
    currentMonthKey
  );
  let monthsSinceJoined = 0;
  if (effectiveStartYm <= currentMonthKey) {
    const [sy, sm] = effectiveStartYm.split('-').map(Number);
    monthsSinceJoined = Math.max(
      1,
      (dhakaYear - sy) * 12 + (dhakaMonth - sm) + 1
    );
  }
  const denominator = Math.max(monthsSinceJoined, approvedMonthsCount, 1);
  const consistencyScore = Math.min(100, Math.round((approvedMonthsCount / denominator) * 100));

  const fundSharePct =
    totalPool > 0 ? Math.round((totalContributed / totalPool) * 10000) / 100 : 0;

  const totalProfitDistributed =
    Math.round(
      state.halalProjects.reduce(
        (sum, proj) =>
          sum +
          (proj.distributions || [])
            .filter((dist) => isIsoRecordOnOrAfterProjectStart(dist.distributedAt, projectStartDate))
            .reduce(
              (dSum, dist) =>
                dSum +
                dist.allocations
                  .filter((a) => a.userId === target.id)
                  .reduce((aSum, a) => aSum + a.payoutAmount, 0),
              0
            ),
        0
      ) * 100
    ) / 100;

  const memberLoans = state.loans.filter(
    (l) => l.borrowerId === target.id && isLoanOnOrAfterProjectStart(l, projectStartDate)
  );
  const takenLoans = memberLoans.filter((l) => l.status === 'active' || l.status === 'repaid');
  const activeLoanBalance = round2(
    memberLoans
      .filter((l) => l.status === 'active')
      .reduce((sum, l) => sum + l.remainingBalance, 0)
  );
  const totalRepaid = round2(takenLoans.reduce((sum, l) => sum + l.totalRepaid, 0));
  const loansRepaidCount = memberLoans.filter((l) => l.status === 'repaid').length;

  const recentContributions = [...memberApproved]
    .sort((a, b) => b.billingMonth.localeCompare(a.billingMonth) || b.submittedAt.localeCompare(a.submittedAt))
    .slice(0, 12)
    .map((c) => ({
      id: c.id,
      billingMonth: c.billingMonth,
      amount: c.amount,
      channel: c.channel,
      submittedAt: c.submittedAt,
      status: 'approved' as const,
    }));

  return {
    id: target.id,
    name: target.name,
    memberCode: target.memberCode,
    role: target.role,
    status: target.status,
    joinedAt: target.joinedAt,
    photoUrl: reg?.photoUrl || target.photoUrl,
    isSelf: target.id === viewer.id,
    about: {
      email: target.email,
      mobile: reg?.mobile || target.phoneMasked || undefined,
      occupation: reg?.occupation || undefined,
      companyOrganization: reg?.companyOrganization || undefined,
      presentAddress: reg?.presentAddress || undefined,
      referenceMemberName: reg?.referenceMemberName || undefined,
      joinedAt: target.joinedAt,
    },
    fundSummary: {
      currency: state.fundConfig.currency,
      monthlyTarget: resolveMonthlyContributionTarget(state.fundConfig, currentMonthKey, now),
      totalContributed,
      approvedContributionsCount: memberApproved.length,
      pendingContributionsCount: memberPending.length,
      approvedMonthsCount,
      currentStreakMonths: streak,
      consistencyScore,
      currentMonthPaid,
      fundSharePct,
      totalProfitDistributed,
      activeLoanBalance,
      totalRepaid,
      totalLoansTakenCount: takenLoans.length,
      loansRepaidCount,
      recentContributions,
    },
  };
}

export function escapeCsvCell(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const raw = String(value);
  const safeFormula = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safeFormula)) {
    return `"${safeFormula.replace(/"/g, '""')}"`;
  }
  return safeFormula;
}

export interface SheetTabBlueprint {
  sheetName: string;
  rows: (string | number)[][];
}

export function extractGoogleSpreadsheetId(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  const candidate = urlMatch ? urlMatch[1] : trimmed;
  return /^[a-zA-Z0-9-_]{12,}$/.test(candidate) ? candidate : '';
}

export function buildGoogleSheetsBlueprint(
  state: DatabaseState,
  targetMonth?: string
): SheetTabBlueprint[] {
  const projectStartDate = resolveProjectStartDate(state.fundConfig);
  const balanceSheet = buildMonthlySheetData(state, targetMonth);
  const approvedContribs = state.contributions.filter(
    (c) => c.status === 'approved' && isContributionOnOrAfterProjectStart(c, projectStartDate)
  );
  const totalContrib = round2(approvedContribs.reduce((s, c) => s + c.amount, 0));
  // Only disbursed loans ('active' or 'repaid') deduct from central treasury balance
  const approvedLoans = state.loans.filter(
    (l) =>
      isLoanOnOrAfterProjectStart(l, projectStartDate) &&
      (l.status === 'active' || l.status === 'repaid')
  );
  const totalLoansDeducted = round2(approvedLoans.reduce((s, l) => s + l.amount, 0));
  const totalRepaid = round2(approvedLoans.reduce((s, l) => s + l.totalRepaid, 0));
  const centralBalance = round2(totalContrib - totalLoansDeducted + totalRepaid);

  const balanceSheetRows: (string | number)[][] = [
    [
      'SL',
      'Member Name',
      'Member ID',
      'Phone',
      `Prev Cumul Contrib (< ${balanceSheet.month})`,
      `Prev Cumul Qard (< ${balanceSheet.month})`,
      'Prev Qard Due',
      `Curr Month Contrib (${balanceSheet.month})`,
      `Curr Month Qard (${balanceSheet.month})`,
      `Curr Month Refund Qard (${balanceSheet.month})`,
      'Closing Cumul Contrib',
      'Closing Cumul Qard',
      'Closing Qard Due',
      'Status',
    ],
    ...balanceSheet.rows.map((r) => [
      r.serialNo,
      r.name,
      r.memberCode,
      r.mobile,
      r.previousSummary.contributionAmount,
      r.previousSummary.qardHasanAmount,
      r.previousSummary.dueHasanaAmount,
      r.thisMonth.contributionAmount,
      r.thisMonth.qardHasanAmount,
      r.thisMonth.repaidAmount,
      r.thisMonthSummary.contributionAmount,
      r.thisMonthSummary.qardHasanAmount,
      r.thisMonthSummary.dueHasanaAmount,
      r.contributionStatus.toUpperCase(),
    ]),
    [
      'TOTAL',
      `${balanceSheet.rows.length} Active Members`,
      balanceSheet.month,
      balanceSheet.currency,
      balanceSheet.previousMonthSummary.contributionAmount,
      balanceSheet.previousMonthSummary.qardHasanAmount,
      balanceSheet.previousMonthSummary.dueHasanaAmount,
      balanceSheet.thisMonthOnly.contributionAmount,
      balanceSheet.thisMonthOnly.qardHasanAmount,
      balanceSheet.thisMonthRepaidAmount,
      balanceSheet.thisMonthSummary.contributionAmount,
      balanceSheet.thisMonthSummary.qardHasanAmount,
      balanceSheet.thisMonthSummary.dueHasanaAmount,
      'BALANCED',
    ],
  ];

  const summaryRows: (string | number)[][] = [
    ['Metric', 'Value', 'Notes'],
    ['Fund Name', state.fundConfig.fundName, 'Cooperative entity'],
    ['Currency', state.fundConfig.currency, 'Active ledger currency'],
    ['Project Start Date', projectStartDate, 'Anchor date from which all calculations begin'],
    ['Balance Sheet Period', balanceSheet.month, 'Active monthly sheet period synced'],
    ['Maturity Date', state.fundConfig.maturityDate, 'Pre-specified Halal investment transition date'],
    ['Approved Contributions (+)', totalContrib, `${approvedContribs.length} approved deposits`],
    ['Approved Loans Deducted (-)', totalLoansDeducted, `${approvedLoans.length} approved/active/repaid loans`],
    ['Verified Repayments (+)', totalRepaid, 'Installments returned to fund'],
    ['Central Fund Balance (=)', centralBalance, 'Live available cooperative treasury'],
    ['Active Members', state.users.filter((u) => u.status === 'active').length, 'Eligible voters'],
    ['Last Blueprint Generated', new Date().toISOString(), 'Hayabasa'],
  ];

  const memberSummaries = buildMemberSummaries(state);
  const memberRows: (string | number)[][] = [
    [
      'Member Code',
      'Name',
      'Email',
      'Role',
      'Status',
      'Total Contributed',
      'Active Loan Balance',
      'Joined At',
    ],
    ...memberSummaries.map((m) => [
      m.memberCode,
      m.name,
      m.email,
      normalizeUserRoles(m.role, m.roles).join(' + '),
      m.status,
      m.totalContributed,
      m.activeLoanBalance,
      m.joinedAt,
    ]),
  ];

  const contribRows: (string | number)[][] = [
    [
      'Contribution ID',
      'Member Code',
      'Member Name',
      'Billing Month',
      'Amount',
      'Channel',
      'Provider',
      'Masked Ref',
      'Status',
      'Submitted At',
      'Reviewed By',
    ],
    ...state.contributions
      .filter((c) => isContributionOnOrAfterProjectStart(c, projectStartDate))
      .map((c) => [
        c.id,
        c.memberCode,
        c.memberName,
        c.billingMonth,
        c.amount,
        c.channel.toUpperCase(),
        c.providerName,
        c.maskedReference,
        c.status,
        c.submittedAt,
        c.reviewerName || '',
      ]),
  ];

  const scopedLoans = state.loans.filter((l) => isLoanOnOrAfterProjectStart(l, projectStartDate));
  const loanRows: (string | number)[][] = [
    [
      'Loan ID',
      'Borrower Code',
      'Borrower Name',
      'Principal',
      'Installments',
      'Monthly Installment',
      'Total Repaid',
      'Remaining Balance',
      'Approvals',
      'Required Quorum',
      'Status',
      'Requested At',
    ],
    ...scopedLoans.map((l) => [
      l.id,
      l.borrowerCode,
      l.borrowerName,
      l.amount,
      l.installmentMonths,
      l.monthlyInstallment,
      l.totalRepaid,
      l.remainingBalance,
      l.votes.filter((v) => v.decision === 'approve').length,
      l.requiredApprovals,
      l.status,
      l.requestedAt,
    ]),
  ];

  const installmentRows: (string | number)[][] = [
    [
      'Loan ID',
      'Borrower',
      'Installment #',
      'Due Date',
      'Amount',
      'Paid Amount',
      'Status',
      'Provider',
      'Paid At',
    ],
    ...scopedLoans.flatMap((l) =>
      l.installments.map((inst) => [
        l.id,
        l.borrowerName,
        inst.installmentNumber,
        inst.dueDate,
        inst.amount,
        inst.paidAmount,
        inst.status,
        inst.repaymentProvider || '',
        inst.paidAt || '',
      ])
    ),
  ];

  const placementRows: (string | number)[][] = [
    [
      'Project ID',
      'Title',
      'Sector',
      'Shariah Structure',
      'Target Allocation',
      'Yes Votes',
      'No Votes',
      'Required Quorum',
      'Voting Status',
      'Project Status',
    ],
    ...state.halalProjects.map((p) => [
      p.id,
      p.title,
      p.sector,
      p.shariahStructure,
      p.targetAllocation,
      p.votes.filter((v) => v.decision === 'yes').length,
      p.votes.filter((v) => v.decision === 'no').length,
      p.requiredApprovals,
      p.votingStatus,
      p.status,
    ]),
  ];

  const notificationRows: (string | number)[][] = [
    ['Notification ID', 'Type', 'Recipient Email', 'Subject', 'Status', 'Channel', 'Created At'],
    ...state.emailNotifications.map((n) => [
      n.id,
      n.type,
      n.recipientEmail,
      n.subject,
      n.deliveryStatus,
      n.deliveryChannel,
      n.createdAt,
    ]),
  ];

  return [
    { sheetName: 'Balance_Sheet', rows: balanceSheetRows },
    { sheetName: 'Fund_Summary', rows: summaryRows },
    { sheetName: 'Members', rows: memberRows },
    { sheetName: 'Contributions', rows: contribRows },
    { sheetName: 'Loans', rows: loanRows },
    { sheetName: 'Installments', rows: installmentRows },
    { sheetName: 'Investment_Placements', rows: placementRows },
    { sheetName: 'Email_Notifications', rows: notificationRows },
  ];
}

function addUtcMonthsKeepingDay(dateStr: string, monthsToAdd: number): Date {
  const [yStr, mStr, dStr] = dateStr.split('-');
  const y = Number(yStr) || 2026;
  const m = (Number(mStr) || 1) - 1;
  const d = Number(dStr) || 1;
  const targetMonthTotal = m + monthsToAdd;
  const targetYear = y + Math.floor(targetMonthTotal / 12);
  const targetMonth = ((targetMonthTotal % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(targetYear, targetMonth, Math.min(d, daysInTargetMonth)));
}

export function isSafeUploadedUrl(raw: unknown): boolean {
  const val = String(raw || '').trim();
  if (!val) return false;
  if (/^\/api\/uploads\/[a-zA-Z0-9._-]+$/.test(val)) return true;
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function validateAndNormalizeNominees(
  rawNominees: unknown,
  options?: { requireIdentityDocs?: boolean; maxCount?: number }
): { ok: true; nominees: NomineeInfo[] } | { ok: false; error: string } {
  const maxCount =
    typeof options?.maxCount === 'number' && options.maxCount >= 1
      ? Math.trunc(options.maxCount)
      : 10;
  if (!Array.isArray(rawNominees) || rawNominees.length === 0) {
    return { ok: false, error: 'At least one nominee is required for membership registration.' };
  }
  if (rawNominees.length > maxCount) {
    return {
      ok: false,
      error:
        maxCount === 1
          ? 'Only 1 nominee is permitted per member.'
          : `A maximum of ${maxCount} nominees may be registered per member.`,
    };
  }

  const normalized: NomineeInfo[] = [];
  const multiple = rawNominees.length > 1;
  let shareSum = 0;

  for (let idx = 0; idx < rawNominees.length; idx += 1) {
    const raw = (rawNominees[idx] || {}) as Record<string, unknown>;
    const label = multiple ? `Nominee #${idx + 1}` : 'Nominee';

    const name = String(raw.name || '').trim();
    const nameBn = String(raw.nameBn || '').trim() || undefined;
    const dateOfBirth = String(raw.dateOfBirth || '').trim();
    const genderRaw = String(raw.gender || '').trim().toLowerCase();
    const occupation = String(raw.occupation || '').trim();
    const relation = normalizeRelationToEnglish(String(raw.relation || '').trim());
    const nidOrBirthReg = String(raw.nidOrBirthReg || '').trim();
    const rawDocType = String(raw.identityDocType || '').trim().toLowerCase();
    const identityDocType = rawDocType === 'birth_reg' ? 'birth_reg' : 'nid';
    const identityFrontUrl = String(raw.identityFrontUrl || '').trim();
    const identityBackUrl = String(raw.identityBackUrl || '').trim();
    const mobile = String(raw.mobile || '').trim();
    const rawAddrDetails =
      raw.addressDetails && typeof raw.addressDetails === 'object'
        ? (raw.addressDetails as Record<string, unknown>)
        : null;
    const normalizedAddressDetails: StructuredBdAddress | undefined = rawAddrDetails
      ? (() => {
          const cleaned: StructuredBdAddress = {
            careOf: String(rawAddrDetails.careOf || '').trim(),
            villageRoadHouse: String(rawAddrDetails.villageRoadHouse || '').trim(),
            division: String(rawAddrDetails.division || '').trim(),
            district: String(rawAddrDetails.district || '').trim(),
            upazila: String(rawAddrDetails.upazila || '').trim(),
            postOffice: String(rawAddrDetails.postOffice || '').trim(),
            postCode: String(rawAddrDetails.postCode || '').trim(),
          };
          return Object.values(cleaned).some(Boolean) ? cleaned : undefined;
        })()
      : undefined;
    const address =
      String(raw.address || '').trim() ||
      (normalizedAddressDetails ? formatBdAddress(normalizedAddressDetails) : '');
    const photoUrl = String(raw.photoUrl || '').trim();

    if (!name) {
      return { ok: false, error: `${label}: Nominee name is required.` };
    }
    if (containsBanglaScript(name)) {
      return { ok: false, error: `${label}: Nominee Name (English) must be entered in English only.` };
    }
    if (nameBn && !isValidBanglaName(nameBn)) {
      return { ok: false, error: `${label}: Nominee Name (Bangla) must be entered in Bangla script.` };
    }
    if (!dateOfBirth) {
      return { ok: false, error: `${label}: Date of birth is required.` };
    }
    if (genderRaw !== 'male' && genderRaw !== 'female' && genderRaw !== 'other') {
      return { ok: false, error: `${label}: Gender must be Male, Female, or Other.` };
    }
    const gender = genderRaw as NomineeGender;

    if (!occupation) {
      return { ok: false, error: `${label}: Occupation is required.` };
    }
    if (containsBanglaScript(occupation)) {
      return { ok: false, error: `${label}: Occupation must be entered in English only.` };
    }
    if (!relation) {
      return { ok: false, error: `${label}: Relation to applicant is required.` };
    }
    if (containsBanglaScript(relation)) {
      return { ok: false, error: `${label}: Relation must be entered in English only.` };
    }
    if (!nidOrBirthReg) {
      return { ok: false, error: `${label}: NID or Birth Registration number is required.` };
    }
    if (containsBanglaScript(nidOrBirthReg)) {
      return { ok: false, error: `${label}: NID or Birth Registration number must be entered in English only.` };
    }
    if (mobile && containsBanglaScript(mobile)) {
      return { ok: false, error: `${label}: Mobile number must be entered in English only.` };
    }
    if (!address) {
      return { ok: false, error: `${label}: Address is required.` };
    }
    if (
      containsBanglaScript(address) ||
      (normalizedAddressDetails &&
        Object.values(normalizedAddressDetails).some((v) => v && containsBanglaScript(v)))
    ) {
      return { ok: false, error: `${label}: Address must be entered in English only.` };
    }
    if (photoUrl && !isSafeUploadedUrl(photoUrl)) {
      return { ok: false, error: `${label}: Invalid nominee photo URL.` };
    }
    if (gender !== 'female' && !photoUrl) {
      return {
        ok: false,
        error: `${label}: Nominee photo is required unless the nominee is female.`,
      };
    }

    if (identityFrontUrl && !isSafeUploadedUrl(identityFrontUrl)) {
      return { ok: false, error: `${label}: Invalid identity document front side URL.` };
    }
    if (identityBackUrl && !isSafeUploadedUrl(identityBackUrl)) {
      return { ok: false, error: `${label}: Invalid identity document back side URL.` };
    }

    const shouldValidateIdentityDocs =
      Boolean(options?.requireIdentityDocs) ||
      raw.identityDocType !== undefined ||
      Boolean(identityFrontUrl) ||
      Boolean(identityBackUrl);

    if (shouldValidateIdentityDocs) {
      if (!identityFrontUrl) {
        return {
          ok: false,
          error:
            identityDocType === 'birth_reg'
              ? `${label}: Front copy of Birth Registration certificate (max 2 MB) is required.`
              : `${label}: Front side of National ID (NID) (max 2 MB) is required.`,
        };
      }
      if (identityDocType === 'nid' && !identityBackUrl) {
        return {
          ok: false,
          error: `${label}: Back side of National ID (NID) (max 2 MB) is required.`,
        };
      }
    }

    let sharePercentage = 100;
    if (multiple) {
      const parsedShare = Number(raw.sharePercentage);
      if (!Number.isFinite(parsedShare) || parsedShare <= 0 || parsedShare > 100) {
        return {
          ok: false,
          error: `${label}: Share percentage must be between 0.01% and 100% when registering multiple nominees.`,
        };
      }
      sharePercentage = Math.round(parsedShare * 100) / 100;
      shareSum += sharePercentage;
    } else {
      shareSum = 100;
    }

    normalized.push({
      name,
      nameBn,
      dateOfBirth,
      gender,
      occupation,
      relation,
      sharePercentage,
      nidOrBirthReg,
      ...(shouldValidateIdentityDocs || identityFrontUrl || identityBackUrl
        ? {
            identityDocType,
            identityFrontUrl: identityFrontUrl || undefined,
            identityBackUrl: identityBackUrl || undefined,
          }
        : {}),
      mobile: mobile || undefined,
      address,
      ...(normalizedAddressDetails ? { addressDetails: normalizedAddressDetails } : {}),
      photoUrl: photoUrl || undefined,
    });
  }

  if (multiple && Math.abs(shareSum - 100) > 0.05) {
    return {
      ok: false,
      error: `Total nominee share percentage must equal 100% (currently ${Math.round(shareSum * 100) / 100}%).`,
    };
  }

  return { ok: true, nominees: normalized };
}

export function buildMonthlySheetData(
  state: DatabaseState,
  requestedMonth?: string,
  referenceDate = new Date()
): MonthlySheetData {
  const shiftYm = (ym: string, deltaMonths: number): string => {
    const match = ym.match(/^(\d{4})-(\d{2})$/);
    if (!match) return ym;
    const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 + deltaMonths, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  };

  const projectStartDate = resolveProjectStartDate(state.fundConfig);
  const projectStartYm = projectStartDate.slice(0, 7);

  const { monthKey: currentMonthKey } = getDhakaCurrentYearMonth(referenceDate);
  const defaultSheetMonth =
    currentMonthKey >= projectStartYm ? currentMonthKey : projectStartYm;
  const month =
    requestedMonth && /^\d{4}-\d{2}$/.test(requestedMonth.trim())
      ? requestedMonth.trim()
      : defaultSheetMonth;
  const previousMonth = shiftYm(month, -1);
  const nextMonth = shiftYm(month, 1);

  const monthlyTarget = round2(
    resolveMonthlyContributionTarget(state.fundConfig, month, referenceDate)
  );
  const scopedContributions = state.contributions.filter((c) =>
    isContributionOnOrAfterProjectStart(c, projectStartDate)
  );
  const approvedContribs = scopedContributions.filter((c) => c.status === 'approved');
  const pendingContribs = scopedContributions.filter((c) => c.status === 'pending');

  const scopedLoans = state.loans.filter((l) =>
    isLoanOnOrAfterProjectStart(l, projectStartDate)
  );
  const disbursedLoans = scopedLoans.filter(
    (l) => l.status === 'active' || l.status === 'repaid'
  );

  const getLoanMonth = (loan: LoanRequest): string =>
    getDhakaYearMonthFromIso(loan.disbursedAt || loan.approvedAt || loan.requestedAt || '');

  const getInstallmentPaidMonth = (
    inst: NonNullable<LoanRequest['installments']>[number],
    loan: LoanRequest
  ): string =>
    getDhakaYearMonthFromIso(inst.paidAt || inst.submittedAt || loan.completedAt || getLoanMonth(loan) || '');

  const getInstallmentPaidInRange = (
    inst: NonNullable<LoanRequest['installments']>[number],
    loan: LoanRequest,
    targetMonth: string,
    inclusive: boolean
  ): number => {
    const matches = (ym: string) => (!ym ? true : inclusive ? ym <= targetMonth : ym < targetMonth);
    const fallbackPaidMonth = getInstallmentPaidMonth(inst, loan);
    const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
    const totalPaid = round2(
      inst.status === 'paid' ? inst.paidAmount || inst.amount || 0 : inst.paidAmount || 0
    );
    if (totalPaid <= 0 && subs.length === 0) return 0;

    if (subs.length > 0) {
      let sum = 0;
      let subPaidTotal = 0;
      for (const sub of subs) {
        if (sub.status !== 'paid') continue;
        const subAmt = round2(Math.max(0, sub.amount || 0));
        subPaidTotal = round2(subPaidTotal + subAmt);
        const subYm = getDhakaYearMonthFromIso(sub.paidAt) || fallbackPaidMonth;
        if (matches(subYm)) {
          sum = round2(sum + subAmt);
        }
      }
      const residual = round2(Math.max(0, totalPaid - subPaidTotal));
      if (residual > 0 && matches(fallbackPaidMonth)) {
        sum = round2(sum + residual);
      }
      return sum;
    }

    return matches(fallbackPaidMonth) ? totalPaid : 0;
  };

  const getPaidBeforeMonth = (loan: LoanRequest, targetMonth: string): number => {
    let repaid = 0;
    for (const inst of loan.installments || []) {
      repaid = round2(repaid + getInstallmentPaidInRange(inst, loan, targetMonth, false));
    }
    return round2(repaid);
  };

  const getPaidThroughMonth = (loan: LoanRequest, targetMonth: string): number => {
    let repaid = 0;
    for (const inst of loan.installments || []) {
      repaid = round2(repaid + getInstallmentPaidInRange(inst, loan, targetMonth, true));
    }
    return round2(repaid);
  };

  // Collect all relevant months from projectStartYm onward so users can browse cleanly
  const monthSet = new Set<string>([
    projectStartYm,
    defaultSheetMonth,
    shiftYm(defaultSheetMonth, 1),
    month,
    nextMonth,
  ]);
  for (const c of scopedContributions) {
    if (/^\d{4}-\d{2}$/.test(c.billingMonth)) {
      monthSet.add(c.billingMonth);
    }
  }
  for (const l of disbursedLoans) {
    const lm = getLoanMonth(l);
    if (/^\d{4}-\d{2}$/.test(lm) && lm >= projectStartYm) {
      monthSet.add(lm);
    }
    for (const inst of l.installments || []) {
      const pm = getDhakaYearMonthFromIso(inst.paidAt || '');
      if (/^\d{4}-\d{2}$/.test(pm) && pm >= projectStartYm) {
        monthSet.add(pm);
      }
      for (const sub of inst.partialSubmissions || []) {
        if (sub.status !== 'paid') continue;
        const sm = getDhakaYearMonthFromIso(sub.paidAt || '');
        if (/^\d{4}-\d{2}$/.test(sm) && sm >= projectStartYm) {
          monthSet.add(sm);
        }
      }
    }
  }
  const availableMonths = Array.from(monthSet)
    .filter((m) => m >= projectStartYm || m === month)
    .sort((a, b) => b.localeCompare(a));

  // Contributing active members (non-admin-only), sorted by memberCode ascending
  const activeMembers = state.users
    .filter((u) => u.status === 'active' && !isAdminOnlyUser(u))
    .sort((a, b) => a.memberCode.localeCompare(b.memberCode));

  const rows: MonthlySheetMemberRow[] = activeMembers.map((member, index) => {
    let reg: UserRegistrationDetails | undefined;
    if (member.encryptedRegistrationDetails) {
      try {
        reg = decryptSensitiveObject<UserRegistrationDetails>(member.encryptedRegistrationDetails);
      } catch {
        reg = undefined;
      }
    }
    const mobile = reg?.mobile || member.phoneMasked || '—';

    const memberApprovedContribs = approvedContribs.filter((c) => c.userId === member.id);
    const prevApprovedAmt = round2(
      memberApprovedContribs
        .filter((c) => c.billingMonth < month)
        .reduce((sum, c) => sum + c.amount, 0)
    );

    const memberMonthContribs = scopedContributions.filter(
      (c) => c.userId === member.id && c.billingMonth === month
    );
    const approvedAmt = round2(
      memberMonthContribs
        .filter((c) => c.status === 'approved')
        .reduce((sum, c) => sum + c.amount, 0)
    );
    const pendingAmt = round2(
      memberMonthContribs
        .filter((c) => c.status === 'pending' || c.status === 'awaiting_recipient_ack')
        .reduce((sum, c) => sum + c.amount, 0)
    );
    const effectiveStartYm = computeEffectiveMemberStartMonth(
      member.joinedAt,
      projectStartYm,
      month
    );
    const effectiveMonthTarget =
      month < projectStartYm || month < effectiveStartYm ? 0 : monthlyTarget;

    let contributionStatus: MonthlySheetMemberRow['contributionStatus'] = 'due';
    if (month < projectStartYm || month < effectiveStartYm) {
      contributionStatus = 'paid';
    } else if (approvedAmt >= effectiveMonthTarget) {
      contributionStatus = 'paid';
    } else if (approvedAmt > 0) {
      contributionStatus = 'partial';
    } else if (pendingAmt > 0) {
      contributionStatus = 'pending';
    }

    let overallContributionDueMonths = 0;
    let overallContributionDueAmount = 0;
    if (effectiveStartYm <= month) {
      const billingMonths = listBillingMonthsBetween(effectiveStartYm, month);
      for (const ym of billingMonths) {
        const ymTarget = round2(
          resolveMonthlyContributionTarget(state.fundConfig, ym, referenceDate)
        );
        const ymPaid = round2(
          memberApprovedContribs
            .filter((c) => c.billingMonth === ym)
            .reduce((sum, c) => sum + c.amount, 0)
        );
        if (ymPaid < ymTarget) {
          overallContributionDueMonths += 1;
          overallContributionDueAmount = round2(
            overallContributionDueAmount + round2(ymTarget - ymPaid)
          );
        }
      }
    }

    // Loans for this member disbursed on or before `month`
    const memberLoansUpToMonth = disbursedLoans.filter((l) => {
      if (l.borrowerId !== member.id) return false;
      const lm = getLoanMonth(l);
      return lm ? lm <= month : true;
    });

    const relevantLoansForMonth: LoanRequest[] = [];
    let prevQardHasan = 0;
    let prevDueHasana = 0;
    let thisMonthQardHasan = 0;
    let thisMonthRepaid = 0;
    let totalDueAsOfMonth = 0;
    let installmentDueThisMonth = 0;
    let thisMonthInstTarget = 0;
    let thisMonthInstPaid = 0;
    let thisMonthInstUnpaid = 0;
    let thisMonthInstPending = false;
    let overallQardDueMonths = 0;

    for (const loan of memberLoansUpToMonth) {
      const lm = getLoanMonth(loan);
      const isPriorLoan = !lm || lm < month;
      const paidBefore = isPriorLoan ? getPaidBeforeMonth(loan, month) : 0;
      const paidThrough = getPaidThroughMonth(loan, month);

      const openingRemaining = isPriorLoan ? Math.max(0, round2(loan.amount - paidBefore)) : 0;
      const closingRemaining = Math.max(0, round2(loan.amount - paidThrough));

      if (isPriorLoan) {
        prevQardHasan = round2(prevQardHasan + loan.amount);
        prevDueHasana = round2(prevDueHasana + openingRemaining);
        thisMonthRepaid = round2(
          thisMonthRepaid + Math.max(0, round2(openingRemaining - closingRemaining))
        );
      } else {
        thisMonthQardHasan = round2(thisMonthQardHasan + loan.amount);
        thisMonthRepaid = round2(
          thisMonthRepaid + Math.max(0, round2(loan.amount - closingRemaining))
        );
      }

      if (closingRemaining > 0) {
        totalDueAsOfMonth = round2(totalDueAsOfMonth + closingRemaining);
        relevantLoansForMonth.push(loan);
      } else {
        const completedMonth = getDhakaYearMonthFromIso(loan.completedAt || '');
        if (completedMonth === month) {
          relevantLoansForMonth.push(loan);
        }
      }

      for (const inst of loan.installments || []) {
        const dueYm = (inst.dueDate || '').slice(0, 7);
        const paidMonth = getInstallmentPaidMonth(inst, loan);
        const isPaidByMonth = inst.status === 'paid' && (!paidMonth || paidMonth <= month);
        const partialPaid = !isPaidByMonth
          ? getInstallmentPaidInRange(inst, loan, month, true)
          : 0;
        const remainingForInst = isPaidByMonth
          ? 0
          : Math.max(0, round2((inst.amount || 0) - partialPaid));

        if (dueYm && dueYm <= month && !isPaidByMonth) {
          installmentDueThisMonth = round2(installmentDueThisMonth + remainingForInst);
          overallQardDueMonths += 1;
        }

        if (dueYm === month) {
          thisMonthInstTarget = round2(thisMonthInstTarget + (inst.amount || 0));
          if (isPaidByMonth) {
            thisMonthInstPaid = round2(thisMonthInstPaid + (inst.paidAmount || inst.amount || 0));
          } else {
            thisMonthInstUnpaid = round2(thisMonthInstUnpaid + remainingForInst);
            thisMonthInstPaid = round2(thisMonthInstPaid + partialPaid);
            if (inst.status === 'pending_verification' || inst.status === 'awaiting_recipient_ack') {
              thisMonthInstPending = true;
            }
          }
        }
      }
    }

    const activeLoanForMonth = relevantLoansForMonth[0];
    const hasQardHasan = relevantLoansForMonth.length > 0;
    const qardHasanAmount = round2(
      relevantLoansForMonth.reduce((sum, l) => sum + l.amount, 0)
    );

    const prevContribRounded = round2(prevApprovedAmt);
    const thisContribRounded = round2(approvedAmt);
    const closingContribRounded = round2(prevContribRounded + thisContribRounded);

    const prevQardRounded = round2(prevQardHasan);
    const thisQardRounded = round2(thisMonthQardHasan);
    const closingQardRounded = round2(prevQardRounded + thisQardRounded);

    const prevDueRounded = round2(prevDueHasana);
    const closingDueRounded = round2(totalDueAsOfMonth);
    const dueChangeRounded = round2(closingDueRounded - prevDueRounded);
    const repaidRounded = round2(thisMonthRepaid);

    let thisMonthInstallmentStatus: NonNullable<
      MonthlySheetMemberRow['thisMonthInstallmentStatus']
    > = 'none';
    let finalInstTarget = round2(thisMonthInstTarget);
    let finalInstPaid = round2(thisMonthInstPaid);
    let finalInstDue = round2(thisMonthInstUnpaid);

    if (thisMonthInstTarget > 0) {
      if (thisMonthInstUnpaid <= 0) {
        thisMonthInstallmentStatus = 'paid';
      } else if (thisMonthInstPending) {
        thisMonthInstallmentStatus = 'pending';
      } else if (thisMonthInstPaid > 0) {
        thisMonthInstallmentStatus = 'partial';
      } else {
        thisMonthInstallmentStatus = 'due';
      }
    } else if (installmentDueThisMonth > 0) {
      thisMonthInstallmentStatus = 'due';
      finalInstTarget = round2(installmentDueThisMonth + repaidRounded);
      finalInstDue = round2(installmentDueThisMonth);
      finalInstPaid = repaidRounded;
    } else if (repaidRounded > 0) {
      thisMonthInstallmentStatus = 'paid';
      finalInstTarget = repaidRounded;
      finalInstPaid = repaidRounded;
      finalInstDue = 0;
    }

    const netAmanahBalance = round2(closingContribRounded - closingDueRounded);

    return {
      serialNo: index + 1,
      userId: member.id,
      name: member.name,
      memberCode: member.memberCode,
      photoUrl: reg?.photoUrl || member.photoUrl || undefined,
      role: member.role,
      mobile,
      email: member.email,
      contributionStatus,
      contributionAmount: thisContribRounded,
      contributionPendingAmount: round2(pendingAmt),
      contributionTarget: effectiveMonthTarget,
      hasQardHasan,
      qardHasanAmount,
      activeLoanId: activeLoanForMonth?.id,
      activeApplicationId: activeLoanForMonth?.applicationId || activeLoanForMonth?.id,
      dueHasanaAmount: closingDueRounded,
      installmentDueThisMonth: round2(installmentDueThisMonth),
      thisMonthInstallmentStatus,
      thisMonthInstallmentTarget: finalInstTarget,
      thisMonthInstallmentPaid: finalInstPaid,
      thisMonthInstallmentDue: finalInstDue,
      overallQardDueMonths,
      overallContributionDueMonths,
      overallContributionDueAmount: round2(overallContributionDueAmount),
      netAmanahBalance,
      previousSummary: {
        contributionAmount: prevContribRounded,
        qardHasanAmount: prevQardRounded,
        dueHasanaAmount: prevDueRounded,
      },
      thisMonth: {
        contributionAmount: thisContribRounded,
        qardHasanAmount: thisQardRounded,
        dueHasanaAmount: dueChangeRounded,
        repaidAmount: repaidRounded,
        dueChangeAmount: dueChangeRounded,
      },
      thisMonthSummary: {
        contributionAmount: closingContribRounded,
        qardHasanAmount: closingQardRounded,
        dueHasanaAmount: closingDueRounded,
      },
    };
  });

  // Previous month cumulative summary (strictly < month)
  const prevContributionAmount = round2(
    approvedContribs
      .filter((c) => c.billingMonth < month)
      .reduce((sum, c) => sum + c.amount, 0)
  );

  const thisMonthContributionAmount = round2(
    approvedContribs
      .filter((c) => c.billingMonth === month)
      .reduce((sum, c) => sum + c.amount, 0)
  );

  let prevQardHasanAmount = 0;
  let thisMonthQardHasanAmount = 0;
  let prevDueHasanaAmount = 0;
  let endOfMonthDueHasanaAmount = 0;
  let totalRepaidInMonth = 0;

  for (const loan of disbursedLoans) {
    const lm = getLoanMonth(loan);
    const isPriorLoan = !lm || lm < month;
    const isThisMonthLoan = lm === month;

    if (isPriorLoan) {
      prevQardHasanAmount = round2(prevQardHasanAmount + loan.amount);
    } else if (isThisMonthLoan) {
      thisMonthQardHasanAmount = round2(thisMonthQardHasanAmount + loan.amount);
    }

    if (isPriorLoan) {
      const paidBeforeMonth = getPaidBeforeMonth(loan, month);
      const openingRemaining = Math.max(0, round2(loan.amount - paidBeforeMonth));
      prevDueHasanaAmount = round2(prevDueHasanaAmount + openingRemaining);

      const paidThrough = getPaidThroughMonth(loan, month);
      const closingRemaining = Math.max(0, round2(loan.amount - paidThrough));
      endOfMonthDueHasanaAmount = round2(endOfMonthDueHasanaAmount + closingRemaining);
      totalRepaidInMonth = round2(
        totalRepaidInMonth + Math.max(0, round2(openingRemaining - closingRemaining))
      );
    } else if (isThisMonthLoan) {
      const paidThrough = getPaidThroughMonth(loan, month);
      const closingRemaining = Math.max(0, round2(loan.amount - paidThrough));
      endOfMonthDueHasanaAmount = round2(endOfMonthDueHasanaAmount + closingRemaining);
      totalRepaidInMonth = round2(
        totalRepaidInMonth + Math.max(0, round2(loan.amount - closingRemaining))
      );
    }
  }

  // All-time fund totals from project start date matching DashboardOverview
  const fundHeight = round2(approvedContribs.reduce((sum, c) => sum + c.amount, 0));
  const totalQardHasan = round2(disbursedLoans.reduce((sum, l) => sum + l.amount, 0));
  const totalDueHasana = round2(
    scopedLoans
      .filter((l) => l.status === 'active')
      .reduce((sum, l) => sum + l.remainingBalance, 0)
  );

  // Include pending contributions in nothing misleading — keep all figures strictly verified
  void pendingContribs;

  return {
    month,
    previousMonth,
    nextMonth,
    currency: state.fundConfig.currency,
    monthlyTarget: month < projectStartYm ? 0 : monthlyTarget,
    availableMonths,
    previousMonthSummary: {
      contributionAmount: round2(prevContributionAmount),
      qardHasanAmount: round2(prevQardHasanAmount),
      dueHasanaAmount: round2(prevDueHasanaAmount),
    },
    thisMonthOnly: {
      contributionAmount: round2(thisMonthContributionAmount),
      qardHasanAmount: round2(thisMonthQardHasanAmount),
      dueHasanaAmount: round2(endOfMonthDueHasanaAmount - prevDueHasanaAmount),
    },
    thisMonthRepaidAmount: round2(totalRepaidInMonth),
    thisMonthSummary: {
      contributionAmount: round2(prevContributionAmount + thisMonthContributionAmount),
      qardHasanAmount: round2(prevQardHasanAmount + thisMonthQardHasanAmount),
      dueHasanaAmount: round2(endOfMonthDueHasanaAmount),
    },
    fundSummary: {
      fundHeight: round2(fundHeight),
      totalQardHasan: round2(totalQardHasan),
      totalDueHasana: round2(totalDueHasana),
    },
    rows,
  };
}

export function extractPreviousProfileValues(
  requestedChanges: ProfileChangePayload,
  member: Pick<StoredUser, 'name' | 'email' | 'photoUrl'>,
  regDetails?: UserRegistrationDetails
): ProfileChangePayload {
  const prev: ProfileChangePayload = {};

  if (requestedChanges.name !== undefined) prev.name = member.name || '';
  if (requestedChanges.nameBn !== undefined) prev.nameBn = regDetails?.nameBn || '';
  if (requestedChanges.email !== undefined) prev.email = member.email || '';
  if (requestedChanges.secondaryEmail !== undefined) {
    prev.secondaryEmail = regDetails?.secondaryEmail || '';
  }
  if (requestedChanges.fatherName !== undefined) prev.fatherName = regDetails?.fatherName || '';
  if (requestedChanges.fatherNameBn !== undefined) prev.fatherNameBn = regDetails?.fatherNameBn || '';
  if (requestedChanges.motherName !== undefined) prev.motherName = regDetails?.motherName || '';
  if (requestedChanges.motherNameBn !== undefined) prev.motherNameBn = regDetails?.motherNameBn || '';
  if (requestedChanges.gender !== undefined && regDetails?.gender) prev.gender = regDetails.gender;
  if (requestedChanges.maritalStatus !== undefined && regDetails?.maritalStatus) {
    prev.maritalStatus = regDetails.maritalStatus;
  }
  if (requestedChanges.spouseName !== undefined) prev.spouseName = regDetails?.spouseName || '';
  if (requestedChanges.spouseNameBn !== undefined) prev.spouseNameBn = regDetails?.spouseNameBn || '';
  if (requestedChanges.dateOfBirth !== undefined) prev.dateOfBirth = regDetails?.dateOfBirth || '';
  if (requestedChanges.referenceMemberName !== undefined) {
    prev.referenceMemberName = regDetails?.referenceMemberName || '';
  }
  if (requestedChanges.mobile !== undefined) prev.mobile = regDetails?.mobile || '';
  if (requestedChanges.occupation !== undefined) prev.occupation = regDetails?.occupation || '';
  if (requestedChanges.companyOrganization !== undefined) {
    prev.companyOrganization = regDetails?.companyOrganization || '';
  }
  if (requestedChanges.nid !== undefined) prev.nid = regDetails?.nid || '';
  if (requestedChanges.presentAddress !== undefined) {
    prev.presentAddress = regDetails?.presentAddress || '';
  }
  if (requestedChanges.permanentAddress !== undefined) {
    prev.permanentAddress = regDetails?.permanentAddress || '';
  }
  if (requestedChanges.presentAddressDetails !== undefined && regDetails?.presentAddressDetails) {
    prev.presentAddressDetails = regDetails.presentAddressDetails;
  }
  if (requestedChanges.permanentAddressDetails !== undefined && regDetails?.permanentAddressDetails) {
    prev.permanentAddressDetails = regDetails.permanentAddressDetails;
  }
  if (requestedChanges.socialMedia !== undefined) {
    prev.socialMedia = regDetails?.socialMedia || {};
  }
  if (requestedChanges.primaryBankInfo !== undefined) {
    prev.primaryBankInfo = regDetails?.primaryBankInfo;
  }
  if (requestedChanges.photoUrl !== undefined) {
    prev.photoUrl = regDetails?.photoUrl || member.photoUrl || '';
  }
  if (requestedChanges.nidFrontUrl !== undefined) {
    prev.nidFrontUrl = regDetails?.nidFrontUrl || '';
  }
  if (requestedChanges.nidBackUrl !== undefined) {
    prev.nidBackUrl = regDetails?.nidBackUrl || '';
  }
  if (requestedChanges.signatureUrl !== undefined) {
    prev.signatureUrl = regDetails?.signatureUrl || '';
  }
  if (requestedChanges.nominees !== undefined) {
    prev.nominees = regDetails?.nominees || [];
  }

  return prev;
}

export function hydrateProfileChangeRequestsForViewer(
  state: DatabaseState,
  viewer: { id: string; role: UserRole }
): ProfileChangeRequest[] {
  const isAdmin = viewer.role === 'admin';
  return (state.profileChangeRequests || [])
    .filter((r) => (isAdmin ? true : r.userId === viewer.id))
    .map((req) => {
      if (req.previousValues || req.status !== 'pending') {
        return req;
      }
      const member = state.users.find((u) => u.id === req.userId);
      if (!member) return req;
      let regDetails: UserRegistrationDetails | undefined;
      if (member.encryptedRegistrationDetails) {
        try {
          regDetails = decryptSensitiveObject<UserRegistrationDetails>(
            member.encryptedRegistrationDetails
          );
        } catch {
          regDetails = undefined;
        }
      }
      return {
        ...req,
        previousValues: extractPreviousProfileValues(req.requestedChanges, member, regDetails),
      };
    });
}

function safeDecodeToken(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function resolveMemberApprovalDate(
  state: DatabaseState,
  user: StoredUser,
  reg?: UserRegistrationDetails
): string | null {
  if (user.status === 'pending_approval') {
    return null;
  }

  if (user.activationMeta?.issuedAt) {
    return user.activationMeta.issuedAt;
  }

  const matchingAudit = (state.auditLogs || []).find(
    (entry) =>
      entry.resourceId === user.id &&
      (entry.action === 'MEMBER_ACTIVATION_CODES_ISSUED' ||
        entry.action === 'MEMBER_SIGNUP_APPROVED' ||
        entry.action === 'BOOTSTRAP_ADMIN_CREATED')
  );
  if (matchingAudit?.timestamp) {
    return matchingAudit.timestamp;
  }

  if (reg?.digitalAgreement?.activatedAt) {
    return reg.digitalAgreement.activatedAt;
  }

  return user.joinedAt || null;
}

/**
 * Resolves a public QR verification token (Digital Agreement ID, Member ID, or deterministic fallback seal ID)
 * to non-sensitive membership verification metadata suitable for public display.
 */
export function verifyDigitalAgreementByToken(
  state: DatabaseState,
  rawToken: string
): PublicAgreementVerification | null {
  const cleaned = safeDecodeToken(String(rawToken || '')).trim();
  if (!cleaned || cleaned.length > 128) {
    return null;
  }

  const needle = cleaned.toUpperCase();
  const projectHeading = state.fundConfig?.fundName?.trim() || 'Hayabasa Housing Fund';

  for (const user of state.users || []) {
    let reg: UserRegistrationDetails | undefined;
    if (user.encryptedRegistrationDetails) {
      try {
        reg = decryptSensitiveObject<UserRegistrationDetails>(user.encryptedRegistrationDetails);
      } catch {
        reg = undefined;
      }
    }

    const effectiveMemberCode = (user.activationMeta?.memberCode || user.memberCode || '').trim();
    const hasAssignedMemberCode =
      Boolean(effectiveMemberCode) && effectiveMemberCode.toUpperCase() !== 'PENDING';

    const candidates = new Set<string>();
    if (hasAssignedMemberCode) {
      candidates.add(effectiveMemberCode.toUpperCase());
    }
    if (user.memberCode && user.memberCode.trim().toUpperCase() !== 'PENDING') {
      candidates.add(user.memberCode.trim().toUpperCase());
    }
    if (reg?.digitalAgreement?.agreementId) {
      candidates.add(reg.digitalAgreement.agreementId.trim().toUpperCase());
    }

    if (reg) {
      candidates.add(
        computeAgreementFallbackId({
          applicantName: user.name,
          memberCode: user.memberCode,
          submittedAt: user.joinedAt,
          fundName: projectHeading,
          signedAt: reg.digitalAgreement?.signedAt,
        }).toUpperCase()
      );
      candidates.add(
        computeAgreementFallbackId({
          applicantName: user.name,
          memberCode: user.memberCode,
          submittedAt: user.joinedAt,
          fundName: 'Hayabasa Housing Fund',
          signedAt: reg.digitalAgreement?.signedAt,
        }).toUpperCase()
      );
    }

    if (!candidates.has(needle)) {
      continue;
    }

    const approvalDate = resolveMemberApprovalDate(state, user, reg);
    const activationDate =
      user.status === 'active' || user.status === 'suspended'
        ? user.activationMeta?.activatedAt ||
          reg?.digitalAgreement?.activatedAt ||
          (user.status === 'active' ? approvalDate || user.joinedAt : null)
        : null;
    const verified =
      user.status === 'active' ||
      (user.status === 'suspended' &&
        Boolean(user.activationMeta?.activatedAt || reg?.digitalAgreement?.activatedAt));
    const active = user.status === 'active';

    return {
      found: true,
      projectHeading,
      name: user.name,
      ...(reg?.nameBn ? { nameBn: reg.nameBn } : {}),
      memberCode: hasAssignedMemberCode ? effectiveMemberCode : 'Pending',
      ...(reg?.digitalAgreement?.agreementId
        ? { agreementId: reg.digitalAgreement.agreementId }
        : {}),
      joiningDate: user.joinedAt,
      approvalDate,
      activationDate,
      verified,
      active,
      status: user.status,
    };
  }

  return null;
}

export function calculateCommitteeEndDate(startDateYmd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDateYmd)) {
    throw new Error('Start date must use YYYY-MM-DD format.');
  }
  const anniversary = addUtcMonthsKeepingDay(startDateYmd, 12);
  const endObj = new Date(anniversary.getTime() - 24 * 60 * 60 * 1000);
  return endObj.toISOString().slice(0, 10);
}

function addUtcDaysYmd(ymd: string, days: number): string {
  const base = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(base)) {
    return new Date().toISOString().slice(0, 10);
  }
  return new Date(base + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function toCommitteeEligibleMember(u: StoredUser): CommitteeEligibleMember {
  const roles = normalizeUserRoles(u.role, u.roles);
  return {
    id: u.id,
    name: u.name,
    memberCode: u.memberCode,
    role: roles[0] || u.role,
    roles,
    ...(u.photoUrl ? { photoUrl: u.photoUrl } : {}),
    joinedAt: u.joinedAt,
  };
}

function resolveCommitteeSeats(
  state: DatabaseState,
  memberIdsRaw: unknown,
  key: CommitteeKey,
  nowIso: string,
  previousSeats: CommitteeMemberSeat[] = []
): CommitteeMemberSeat[] {
  if (memberIdsRaw === undefined || memberIdsRaw === null) {
    return [];
  }
  if (!Array.isArray(memberIdsRaw)) {
    throw new Error(`Invalid member list provided for ${key}.`);
  }

  const limit = COMMITTEE_SEAT_LIMITS[key];
  const cleanedIds = memberIdsRaw
    .map((id) => (typeof id === 'string' ? id.trim() : ''))
    .filter(Boolean);

  if (cleanedIds.length > limit) {
    throw new Error(
      `Seat limit exceeded for ${key}: maximum ${limit} general members allowed.`
    );
  }

  const seen = new Set<string>();
  for (const id of cleanedIds) {
    if (seen.has(id)) {
      throw new Error(`Duplicate member selected in ${key} committee.`);
    }
    seen.add(id);
  }

  const prevAssignedAtById = new Map(previousSeats.map((s) => [s.memberId, s.assignedAt]));
  const userById = new Map((state.users || []).map((u) => [u.id, u]));

  const seats: CommitteeMemberSeat[] = [];
  for (const memberId of cleanedIds) {
    const user = userById.get(memberId);
    if (!user || user.status !== 'active') {
      throw new Error(`Selected member (${memberId}) is not an active account.`);
    }
    if (!userHasRole(user, 'member')) {
      throw new Error(
        `${user.name} must hold the General Member role to serve on a cooperative committee.`
      );
    }
    const roles = normalizeUserRoles(user.role, user.roles);
    seats.push({
      memberId: user.id,
      memberName: user.name,
      memberCode: user.memberCode,
      ...(user.photoUrl ? { photoUrl: user.photoUrl } : {}),
      role: user.role,
      roles,
      assignedAt: prevAssignedAtById.get(user.id) || nowIso,
    });
  }
  return seats;
}

function syncBankHolderSmsReceiverFlag(
  seats: CommitteeMemberSeat[],
  smsReceiverMemberId?: string
): CommitteeMemberSeat[] {
  return seats.map((seat) => {
    if (smsReceiverMemberId && seat.memberId === smsReceiverMemberId) {
      return { ...seat, isSmsReceiver: true };
    }
    if ('isSmsReceiver' in seat) {
      const rest = { ...seat };
      delete rest.isSmsReceiver;
      return rest;
    }
    return seat;
  });
}

function resolveValidatedSmsReceiverId(
  bankHolderSeats: CommitteeMemberSeat[],
  requestedSmsReceiverId: string | null | undefined,
  requestedSmsReceiverIds?: unknown
): string | undefined {
  if (Array.isArray(requestedSmsReceiverIds)) {
    const cleaned = Array.from(
      new Set(
        requestedSmsReceiverIds
          .map((id) => (typeof id === 'string' ? id.trim() : ''))
          .filter(Boolean)
      )
    );
    if (cleaned.length > 1) {
      throw new Error('Only 1 Bank Account Holder member can be marked as the SMS Receiver.');
    }
    if (cleaned.length === 1 && !requestedSmsReceiverId) {
      requestedSmsReceiverId = cleaned[0];
    }
  }
  const trimmed = typeof requestedSmsReceiverId === 'string' ? requestedSmsReceiverId.trim() : '';
  if (!trimmed) {
    return undefined;
  }
  if (!bankHolderSeats.some((seat) => seat.memberId === trimmed)) {
    throw new Error(
      'SMS Receiver must be an assigned member of the Bank Account Holders committee (1 person only).'
    );
  }
  return trimmed;
}

function hydrateActiveTermSnapshots(state: DatabaseState, term: CommitteeTerm): CommitteeTerm {
  const userById = new Map((state.users || []).map((u) => [u.id, u]));
  const refreshSeat = (seat: CommitteeMemberSeat): CommitteeMemberSeat => {
    const liveUser = userById.get(seat.memberId);
    if (!liveUser) return seat;
    return {
      ...seat,
      memberName: liveUser.name,
      memberCode: liveUser.memberCode,
      photoUrl: liveUser.photoUrl,
      role: liveUser.role,
      roles: normalizeUserRoles(liveUser.role, liveUser.roles),
    };
  };

  const bankHolders = (term.bankHolderMembers || []).map(refreshSeat);
  const rawSmsId =
    typeof term.smsReceiverMemberId === 'string' && term.smsReceiverMemberId.trim()
      ? term.smsReceiverMemberId.trim()
      : bankHolders.find((m) => m.isSmsReceiver)?.memberId;
  const resolvedSmsId =
    rawSmsId && bankHolders.some((m) => m.memberId === rawSmsId) ? rawSmsId : undefined;

  return {
    ...term,
    shuraMembers: (term.shuraMembers || []).map(refreshSeat),
    accountsMembers: (term.accountsMembers || []).map(refreshSeat),
    bankHolderMembers: syncBankHolderSmsReceiverFlag(bankHolders, resolvedSmsId),
    ...(resolvedSmsId ? { smsReceiverMemberId: resolvedSmsId } : { smsReceiverMemberId: undefined }),
  };
}

export function buildCommitteesOverview(
  state: DatabaseState,
  referenceDate = new Date()
): CommitteesOverviewPayload {
  const activeUsers = (state.users || [])
    .filter((u) => u.status === 'active')
    .sort((a, b) => a.memberCode.localeCompare(b.memberCode) || a.name.localeCompare(b.name));

  const eligibleMembers = activeUsers
    .filter((u) => userHasRole(u, 'member'))
    .map(toCommitteeEligibleMember);

  const siteAdmins = activeUsers
    .filter((u) => userHasRole(u, 'admin'))
    .map(toCommitteeEligibleMember);

  const terms = [...(state.committeeTerms || [])].sort(
    (a, b) =>
      (b.termNumber || 0) - (a.termNumber || 0) ||
      (b.startDate || '').localeCompare(a.startDate || '') ||
      (b.createdAt || '').localeCompare(a.createdAt || '')
  );

  const rawActive = terms.find((t) => t.status === 'active') || null;
  const activeTerm = rawActive ? hydrateActiveTermSnapshots(state, rawActive) : null;
  const historyTerms = terms.filter((t) => t.status === 'archived');

  const todayYmd = getDhakaTodayYmd(referenceDate);
  let isActiveTermExpired = false;
  let daysRemaining: number | null = null;
  if (activeTerm && /^\d{4}-\d{2}-\d{2}$/.test(activeTerm.endDate)) {
    isActiveTermExpired = todayYmd > activeTerm.endDate;
    const todayMs = Date.parse(`${todayYmd}T00:00:00Z`);
    const endMs = Date.parse(`${activeTerm.endDate}T00:00:00Z`);
    if (Number.isFinite(todayMs) && Number.isFinite(endMs)) {
      daysRemaining = Math.ceil((endMs - todayMs) / (24 * 60 * 60 * 1000));
    }
  }

  return {
    activeTerm,
    historyTerms,
    eligibleMembers,
    orgSummary: {
      siteAdmins,
      generalMembersCount: eligibleMembers.length,
    },
    seatLimits: { ...COMMITTEE_SEAT_LIMITS },
    termLengthYears: 1,
    isActiveTermExpired,
    daysRemaining,
  };
}

export interface CommitteeTermMutationInput {
  title?: string;
  startDate?: string;
  endDate?: string;
  endDateMode?: CommitteeEndDateMode;
  notes?: string;
  shuraMemberIds?: string[];
  accountsMemberIds?: string[];
  bankHolderMemberIds?: string[];
  smsReceiverMemberId?: string | null;
  smsReceiverMemberIds?: unknown;
  archivePrevious?: boolean;
}

export function createCommitteeTermInState(
  state: DatabaseState,
  actor: PublicUser,
  input: CommitteeTermMutationInput,
  now = new Date()
): CommitteeTerm {
  state.committeeTerms = Array.isArray(state.committeeTerms) ? state.committeeTerms : [];
  const nowIso = now.toISOString();
  const activeTerms = state.committeeTerms.filter((t) => t.status === 'active');

  if (activeTerms.length > 0 && !input.archivePrevious) {
    throw new Error('An active committee term already exists. Archive and renew it instead.');
  }

  if (
    input.endDateMode !== undefined &&
    input.endDateMode !== 'auto' &&
    input.endDateMode !== 'custom'
  ) {
    throw new Error('Invalid end date mode.');
  }

  const startDate =
    typeof input.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.startDate.trim())
      ? input.startDate.trim()
      : nowIso.slice(0, 10);
  if (
    input.endDateMode === 'custom' &&
    !(typeof input.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.endDate.trim()))
  ) {
    throw new Error('Custom end date must use YYYY-MM-DD format.');
  }
  const endDate =
    input.endDateMode === 'auto'
      ? calculateCommitteeEndDate(startDate)
      : typeof input.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.endDate.trim())
        ? input.endDate.trim()
        : calculateCommitteeEndDate(startDate);

  if (endDate < startDate) {
    throw new Error('End date cannot be earlier than start date.');
  }

  const maxTermNumber = state.committeeTerms.reduce(
    (max, term) => Math.max(max, Number(term.termNumber) || 0),
    0
  );
  const nextTermNumber = maxTermNumber + 1;
  const title =
    typeof input.title === 'string' && input.title.trim()
      ? input.title.trim().slice(0, 120)
      : `Committee Term #${nextTermNumber} (${startDate.slice(0, 4)}–${endDate.slice(0, 4)})`;

  const shuraMembers = resolveCommitteeSeats(state, input.shuraMemberIds, 'shura', nowIso);
  const accountsMembers = resolveCommitteeSeats(state, input.accountsMemberIds, 'accounts', nowIso);
  const rawBankHolderMembers = resolveCommitteeSeats(
    state,
    input.bankHolderMemberIds,
    'bank_holders',
    nowIso
  );
  const smsReceiverMemberId = resolveValidatedSmsReceiverId(
    rawBankHolderMembers,
    input.smsReceiverMemberId,
    input.smsReceiverMemberIds
  );
  const bankHolderMembers = syncBankHolderSmsReceiverFlag(
    rawBankHolderMembers,
    smsReceiverMemberId
  );

  if (activeTerms.length > 0 && input.archivePrevious) {
    for (const prev of activeTerms) {
      prev.status = 'archived';
      prev.archivedAt = nowIso;
      prev.archivedBy = actor.name;
      prev.updatedAt = nowIso;
      prev.updatedBy = actor.name;
    }
  }

  const created: CommitteeTerm = {
    id: `cmterm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    termNumber: nextTermNumber,
    title,
    startDate,
    endDate,
    status: 'active',
    shuraMembers,
    accountsMembers,
    bankHolderMembers,
    ...(smsReceiverMemberId ? { smsReceiverMemberId } : {}),
    ...(typeof input.notes === 'string' && input.notes.trim()
      ? { notes: input.notes.trim().slice(0, 600) }
      : {}),
    createdAt: nowIso,
    createdBy: actor.name,
    updatedAt: nowIso,
    updatedBy: actor.name,
  };

  state.committeeTerms.unshift(created);
  appendAuditLog(state, {
    actor,
    action: 'COMMITTEE_TERM_CREATED',
    resourceType: 'committee',
    resourceId: created.id,
    summary: `${actor.name} formed ${created.title} (${created.startDate} to ${created.endDate}): Shura ${shuraMembers.length}/5, Accounts ${accountsMembers.length}/4, Bank Holders ${bankHolderMembers.length}/3`,
    payload: {
      termNumber: created.termNumber,
      title: created.title,
      startDate: created.startDate,
      endDate: created.endDate,
      shuraMemberIds: shuraMembers.map((m) => m.memberId),
      accountsMemberIds: accountsMembers.map((m) => m.memberId),
      bankHolderMemberIds: bankHolderMembers.map((m) => m.memberId),
      ...(smsReceiverMemberId ? { smsReceiverMemberId } : {}),
    },
  });

  return created;
}

export function updateCommitteeTermInState(
  state: DatabaseState,
  actor: PublicUser,
  termId: string,
  input: CommitteeTermMutationInput,
  now = new Date()
): CommitteeTerm {
  state.committeeTerms = Array.isArray(state.committeeTerms) ? state.committeeTerms : [];
  const target = state.committeeTerms.find((t) => t.id === termId);
  if (!target) {
    throw new Error('Committee term not found.');
  }
  if (target.status !== 'active') {
    throw new Error('Archived committee history records cannot be modified.');
  }

  if (
    input.endDateMode !== undefined &&
    input.endDateMode !== 'auto' &&
    input.endDateMode !== 'custom'
  ) {
    throw new Error('Invalid end date mode.');
  }

  const nowIso = now.toISOString();
  const nextStartDate =
    input.startDate !== undefined
      ? /^\d{4}-\d{2}-\d{2}$/.test(input.startDate.trim())
        ? input.startDate.trim()
        : (() => {
            throw new Error('Start date must use YYYY-MM-DD format.');
          })()
      : target.startDate;
  if (
    input.endDateMode === 'custom' &&
    !(typeof input.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.endDate.trim()))
  ) {
    throw new Error('Custom end date must use YYYY-MM-DD format.');
  }
  const nextEndDate =
    input.endDateMode === 'auto'
      ? calculateCommitteeEndDate(nextStartDate)
      : input.endDate !== undefined
        ? /^\d{4}-\d{2}-\d{2}$/.test(input.endDate.trim())
          ? input.endDate.trim()
          : (() => {
              throw new Error('End date must use YYYY-MM-DD format.');
            })()
        : target.endDate;

  if (nextEndDate < nextStartDate) {
    throw new Error('End date cannot be earlier than start date.');
  }

  const nextShuraMembers =
    input.shuraMemberIds !== undefined
      ? resolveCommitteeSeats(state, input.shuraMemberIds, 'shura', nowIso, target.shuraMembers)
      : target.shuraMembers;
  const nextAccountsMembers =
    input.accountsMemberIds !== undefined
      ? resolveCommitteeSeats(
          state,
          input.accountsMemberIds,
          'accounts',
          nowIso,
          target.accountsMembers
        )
      : target.accountsMembers;
  const nextBankHolderRaw =
    input.bankHolderMemberIds !== undefined
      ? resolveCommitteeSeats(
          state,
          input.bankHolderMemberIds,
          'bank_holders',
          nowIso,
          target.bankHolderMembers
        )
      : target.bankHolderMembers;

  const seatsAreFull = areAllCommitteeSeatsFilled({
    shuraCount: nextShuraMembers.length,
    accountsCount: nextAccountsMembers.length,
    bankHolderCount: nextBankHolderRaw.length,
  });
  const effectiveDatesChanged = nextStartDate !== target.startDate || nextEndDate !== target.endDate;
  if ((effectiveDatesChanged || input.endDateMode !== undefined) && !seatsAreFull) {
    throw new Error(
      'All 12 committee seats must be filled (Shura 5/5, Accounts 4/4, Bank Holders 3/3) before setting or updating the effective period.'
    );
  }

  let nextSmsReceiverId: string | undefined;
  if (input.smsReceiverMemberId !== undefined || input.smsReceiverMemberIds !== undefined) {
    nextSmsReceiverId = resolveValidatedSmsReceiverId(
      nextBankHolderRaw,
      input.smsReceiverMemberId,
      input.smsReceiverMemberIds
    );
  } else if (
    target.smsReceiverMemberId &&
    nextBankHolderRaw.some((seat) => seat.memberId === target.smsReceiverMemberId)
  ) {
    nextSmsReceiverId = target.smsReceiverMemberId;
  } else {
    nextSmsReceiverId = undefined;
  }

  target.shuraMembers = nextShuraMembers;
  target.accountsMembers = nextAccountsMembers;
  target.bankHolderMembers = syncBankHolderSmsReceiverFlag(nextBankHolderRaw, nextSmsReceiverId);
  if (nextSmsReceiverId) {
    target.smsReceiverMemberId = nextSmsReceiverId;
  } else {
    delete target.smsReceiverMemberId;
  }

  if (typeof input.title === 'string' && input.title.trim()) {
    target.title = input.title.trim().slice(0, 120);
  }
  if (input.notes !== undefined) {
    const trimmedNotes = typeof input.notes === 'string' ? input.notes.trim().slice(0, 600) : '';
    if (trimmedNotes) {
      target.notes = trimmedNotes;
    } else {
      delete target.notes;
    }
  }
  target.startDate = nextStartDate;
  target.endDate = nextEndDate;
  target.updatedAt = nowIso;
  target.updatedBy = actor.name;

  appendAuditLog(state, {
    actor,
    action: 'COMMITTEE_TERM_UPDATED',
    resourceType: 'committee',
    resourceId: target.id,
    summary: `${actor.name} updated ${target.title} (${target.startDate} to ${target.endDate}): Shura ${target.shuraMembers.length}/5, Accounts ${target.accountsMembers.length}/4, Bank Holders ${target.bankHolderMembers.length}/3`,
    payload: {
      termNumber: target.termNumber,
      title: target.title,
      startDate: target.startDate,
      endDate: target.endDate,
      shuraMemberIds: target.shuraMembers.map((m) => m.memberId),
      accountsMemberIds: target.accountsMembers.map((m) => m.memberId),
      bankHolderMemberIds: target.bankHolderMembers.map((m) => m.memberId),
      ...(nextSmsReceiverId ? { smsReceiverMemberId: nextSmsReceiverId } : {}),
    },
  });

  return target;
}

export function removeCommitteeMemberInState(
  state: DatabaseState,
  actor: PublicUser,
  termId: string,
  committeeKey: CommitteeKey,
  memberId: string,
  now = new Date()
): CommitteeTerm {
  state.committeeTerms = Array.isArray(state.committeeTerms) ? state.committeeTerms : [];
  const target = state.committeeTerms.find((t) => t.id === termId);
  if (!target) {
    throw new Error('Committee term not found.');
  }
  if (target.status !== 'active') {
    throw new Error('Archived committee history records cannot be modified.');
  }

  const trimmedMemberId = String(memberId || '').trim();
  if (!trimmedMemberId) {
    throw new Error('Invalid committee member identifier.');
  }

  const getSeatList = (): CommitteeMemberSeat[] => {
    if (committeeKey === 'shura') return target.shuraMembers || [];
    if (committeeKey === 'accounts') return target.accountsMembers || [];
    if (committeeKey === 'bank_holders') return target.bankHolderMembers || [];
    throw new Error('Invalid committee key.');
  };

  const currentSeats = getSeatList();
  const removedSeat = currentSeats.find((s) => s.memberId === trimmedMemberId);
  if (!removedSeat) {
    throw new Error('Member is not currently assigned to this committee.');
  }

  const filtered = currentSeats.filter((s) => s.memberId !== trimmedMemberId);
  const nowIso = now.toISOString();

  if (committeeKey === 'shura') {
    target.shuraMembers = filtered;
  } else if (committeeKey === 'accounts') {
    target.accountsMembers = filtered;
  } else {
    const nextSmsId =
      target.smsReceiverMemberId === trimmedMemberId ? undefined : target.smsReceiverMemberId;
    if (nextSmsId) {
      target.smsReceiverMemberId = nextSmsId;
    } else {
      delete target.smsReceiverMemberId;
    }
    target.bankHolderMembers = syncBankHolderSmsReceiverFlag(filtered, nextSmsId);
  }

  target.updatedAt = nowIso;
  target.updatedBy = actor.name;

  appendAuditLog(state, {
    actor,
    action: 'COMMITTEE_MEMBER_REMOVED',
    resourceType: 'committee',
    resourceId: target.id,
    summary: `${actor.name} removed ${removedSeat.memberName} (${removedSeat.memberCode}) from ${committeeKey} in ${target.title}`,
    payload: {
      termId: target.id,
      termNumber: target.termNumber,
      committeeKey,
      removedMemberId: removedSeat.memberId,
      removedMemberName: removedSeat.memberName,
      removedMemberCode: removedSeat.memberCode,
      wasSmsReceiver: Boolean(removedSeat.isSmsReceiver),
    },
  });

  return target;
}

export function archiveAndRenewCommitteeTermInState(
  state: DatabaseState,
  actor: PublicUser,
  termId: string,
  input: CommitteeTermMutationInput = {},
  now = new Date()
): { archivedTerm: CommitteeTerm; newTerm: CommitteeTerm } {
  state.committeeTerms = Array.isArray(state.committeeTerms) ? state.committeeTerms : [];
  const target = state.committeeTerms.find((t) => t.id === termId);
  if (!target) {
    throw new Error('Committee term not found.');
  }
  if (target.status !== 'active') {
    throw new Error('Only the active committee term can be archived and renewed.');
  }

  if (
    input.endDateMode !== undefined &&
    input.endDateMode !== 'auto' &&
    input.endDateMode !== 'custom'
  ) {
    throw new Error('Invalid end date mode.');
  }

  const nowIso = now.toISOString();
  const defaultNextStart = /^\d{4}-\d{2}-\d{2}$/.test(target.endDate)
    ? addUtcDaysYmd(target.endDate, 1)
    : nowIso.slice(0, 10);

  const nextStartDate =
    typeof input.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.startDate.trim())
      ? input.startDate.trim()
      : defaultNextStart;
  if (
    input.endDateMode === 'custom' &&
    !(typeof input.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.endDate.trim()))
  ) {
    throw new Error('Custom end date must use YYYY-MM-DD format.');
  }
  const nextEndDate =
    input.endDateMode === 'auto'
      ? calculateCommitteeEndDate(nextStartDate)
      : typeof input.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.endDate.trim())
        ? input.endDate.trim()
        : calculateCommitteeEndDate(nextStartDate);

  if (nextEndDate < nextStartDate) {
    throw new Error('New term end date cannot be earlier than start date.');
  }

  const shuraMembers = resolveCommitteeSeats(state, input.shuraMemberIds, 'shura', nowIso);
  const accountsMembers = resolveCommitteeSeats(state, input.accountsMemberIds, 'accounts', nowIso);
  const rawBankHolderMembers = resolveCommitteeSeats(
    state,
    input.bankHolderMemberIds,
    'bank_holders',
    nowIso
  );
  const smsReceiverMemberId = resolveValidatedSmsReceiverId(
    rawBankHolderMembers,
    input.smsReceiverMemberId,
    input.smsReceiverMemberIds
  );
  const bankHolderMembers = syncBankHolderSmsReceiverFlag(
    rawBankHolderMembers,
    smsReceiverMemberId
  );

  const maxTermNumber = state.committeeTerms.reduce(
    (max, term) => Math.max(max, Number(term.termNumber) || 0),
    0
  );
  const nextTermNumber = maxTermNumber + 1;
  const nextTitle =
    typeof input.title === 'string' && input.title.trim()
      ? input.title.trim().slice(0, 120)
      : `Committee Term #${nextTermNumber} (${nextStartDate.slice(0, 4)}–${nextEndDate.slice(0, 4)})`;

  // Archive target and any stray active terms cleanly into history
  for (const active of state.committeeTerms) {
    if (active.status === 'active') {
      active.status = 'archived';
      active.archivedAt = nowIso;
      active.archivedBy = actor.name;
      active.updatedAt = nowIso;
      active.updatedBy = actor.name;
    }
  }

  const newTerm: CommitteeTerm = {
    id: `cmterm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    termNumber: nextTermNumber,
    title: nextTitle,
    startDate: nextStartDate,
    endDate: nextEndDate,
    status: 'active',
    shuraMembers,
    accountsMembers,
    bankHolderMembers,
    ...(smsReceiverMemberId ? { smsReceiverMemberId } : {}),
    ...(typeof input.notes === 'string' && input.notes.trim()
      ? { notes: input.notes.trim().slice(0, 600) }
      : {}),
    createdAt: nowIso,
    createdBy: actor.name,
    updatedAt: nowIso,
    updatedBy: actor.name,
  };

  state.committeeTerms.unshift(newTerm);
  appendAuditLog(state, {
    actor,
    action: 'COMMITTEE_TERM_RENEWED',
    resourceType: 'committee',
    resourceId: newTerm.id,
    summary: `${actor.name} archived ${target.title} to history and formed ${newTerm.title} (${newTerm.startDate} to ${newTerm.endDate})`,
    payload: {
      archivedTermId: target.id,
      archivedTermNumber: target.termNumber,
      newTermId: newTerm.id,
      newTermNumber: newTerm.termNumber,
      startDate: newTerm.startDate,
      endDate: newTerm.endDate,
      shuraMemberIds: shuraMembers.map((m) => m.memberId),
      accountsMemberIds: accountsMembers.map((m) => m.memberId),
      bankHolderMemberIds: bankHolderMembers.map((m) => m.memberId),
      ...(smsReceiverMemberId ? { smsReceiverMemberId } : {}),
    },
  });

  return { archivedTerm: target, newTerm };
}

export function extractUserCanonicalMobile(user: StoredUser): string | null {
  if (!user.encryptedRegistrationDetails) return null;
  try {
    const details = decryptSensitiveObject<UserRegistrationDetails>(
      user.encryptedRegistrationDetails
    );
    return normalizeBdMobile(details?.mobile || '') || null;
  } catch {
    return null;
  }
}

export function isCanonicalMobileAlreadyRegistered(
  users: StoredUser[],
  preApprovedPhones: PreApprovedPhoneRecord[] | undefined,
  canonicalMobile: string
): boolean {
  const target = normalizeBdMobile(canonicalMobile);
  if (!target) return false;
  const userIds = new Set(users.map((u) => u.id));
  const matchedEntry = (preApprovedPhones || []).find(
    (entry) => normalizeBdMobile(entry.phone) === target
  );
  if (matchedEntry?.joinedUserId && userIds.has(matchedEntry.joinedUserId)) {
    return true;
  }
  return users.some((u) => extractUserCanonicalMobile(u) === target);
}

export function resolvePreApprovedPhonesWithJoinStatus(
  phones: PreApprovedPhoneRecord[] | undefined,
  users: StoredUser[]
): PreApprovedPhoneRecord[] {
  const list = Array.isArray(phones) ? phones : [];
  if (list.length === 0) return [];
  const userById = new Map(users.map((u) => [u.id, u]));
  const userByMobile = new Map<string, StoredUser>();
  for (const user of users) {
    const mobile = extractUserCanonicalMobile(user);
    if (mobile && !userByMobile.has(mobile)) {
      userByMobile.set(mobile, user);
    }
  }

  return list.map((entry) => {
    const canonical = normalizeBdMobile(entry.phone) || entry.phone;
    const explicitUser = entry.joinedUserId ? userById.get(entry.joinedUserId) : undefined;
    const matchedUser = explicitUser || userByMobile.get(canonical);

    if (matchedUser) {
      return {
        ...entry,
        phone: canonical,
        joinedUserId: matchedUser.id,
        joinedMemberName: matchedUser.name,
        joinedMemberCode: matchedUser.memberCode,
        joinedAt: entry.joinedAt || matchedUser.joinedAt,
      };
    }

    const {
      joinedUserId: _u,
      joinedMemberName: _n,
      joinedMemberCode: _c,
      joinedAt: _t,
      ...unjoined
    } = entry;
    return {
      ...unjoined,
      phone: canonical,
    };
  });
}

