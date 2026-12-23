import {
  areAllCommitteeSeatsFilled,
  getTotalCommitteeSeats,
  resolveCommitteeSeatLimits,
  type ActiveBorrowerSummary,
  type AuditLogEntry,
  type CommitteeEligibleMember,
  type CommitteeEndDateMode,
  type CommitteeKey,
  type CommitteeMemberSeat,
  type CommitteesOverviewPayload,
  type CommitteeTerm,
  type Saving,
  type SavingSensitiveDetails,
  type DashboardOverview,
  DecisionPoll,
  EligibilityCheck,
  EmailNotification,
  type FcmDeviceTokenRecord,
  type FcmPushPlatform,
  HalalProject,
  LeaderboardEntry,
  QardHasanRequest,
  QardHasanSensitiveDetails,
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
  buildAdminOnlyIdSets,
  isAdminOnlyUser,
  normalizeUserRoles,
  redactAdminCodeForViewer,
  resolveAvailableSessionRoles,
  resolveEffectiveActiveSessionRole,
  userHasRole,
} from '../utils/roles.ts';
import { resolveMonthlySavingTarget, shiftYearMonth } from '../utils/contributionSchedule.ts';
import {
  getDhakaCurrentYearMonth,
  getDhakaTodayYmd,
  getDhakaYearMonthFromIso,
  round2,
} from '../utils/format.ts';
import { normalizeBdMobile } from '../utils/phoneWhitelist.ts';
import {
  computeEffectiveMemberStartMonth,
  isSavingOnOrAfterProjectStart,
  isIsoRecordOnOrAfterProjectStart,
  isQardHasanOnOrAfterProjectStart,
  resolveProjectStartDate,
} from '../utils/projectDates.ts';
import { canUserViewMeeting } from '../utils/meetings.ts';
import { countPendingP2pInstallmentAcks } from '../utils/p2pAckItems.ts';
import { getStorageEngine, type StoredUser, type DatabaseState } from './database.ts';
import {
  buildSignedQardHasanApplicationJson,
  canUserViewQardHasanDossier,
  computeSeparatedFundPools,
  evaluateMonthlyCollectionPriorityPlan,
  getActiveCommitteeTerm,
  getEffectiveMemberCommitteeAccess,
  getMemberCommitteeAccess,
  isShuraRoundFinalApproved,
  redactShuraDeclineSummary,
  sanitizeShuraReviewsForViewer,
  sanitizeSignedQardHasanDocumentForViewer,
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
  'qard_hasan_vote_requested',
  'monthly_saving_reminder',
  'profit_distribution_notice',
  'signup_pending_admin',
  'profile_update_requested',
  'saving_placed_manager',
  'qard_hasan_repayment_notice',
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
): { changed: boolean; newlyOverdue: Array<{ qardHasanId: string; borrowerId: string; installmentNumber: number }> } {
  const todayYmd = getDhakaTodayYmd(referenceDate);
  let changed = false;
  const newlyOverdue: Array<{ qardHasanId: string; borrowerId: string; installmentNumber: number }> = [];

  for (const qardHasan of state.qardHasans) {
    if (qardHasan.status !== 'active') continue;
    for (const inst of qardHasan.installments) {
      if (inst.status === 'scheduled' && inst.dueDate < todayYmd) {
        inst.status = 'overdue';
        changed = true;
        if (!inst.overdueNotifiedAt) {
          inst.overdueNotifiedAt = referenceDate.toISOString();
          newlyOverdue.push({
            qardHasanId: qardHasan.id,
            borrowerId: qardHasan.borrowerId,
            installmentNumber: inst.installmentNumber,
          });
          const borrower = state.users.find((u) => u.id === qardHasan.borrowerId);
          if (borrower) {
            queueEmailNotification(state, {
              type: 'qard_hasan_repayment_notice',
              recipientEmail: borrower.email,
              recipientName: borrower.name,
              recipientUserId: borrower.id,
              subject: `Overdue Installment Reminder: ${qardHasan.applicationId || qardHasan.id} Installment #${inst.installmentNumber}`,
              body: `Assalamu Alaikum ${borrower.name}, installment #${inst.installmentNumber} (${inst.amount} ${state.fundConfig.currency}) for Qard Hasan loan ${qardHasan.applicationId || qardHasan.id} passed its due date (${inst.dueDate}). Please submit your Bank/MFS repayment reference in the Qard Hasan tab.`,
              relatedId: `${qardHasan.id}#${inst.installmentNumber}`,
            });
          }
        }
      }
    }
  }

  return { changed, newlyOverdue };
}

export function evaluateQardHasanEligibility(
  state: DatabaseState,
  userId: string,
  referenceDate = new Date(),
  activeSessionRole?: UserRole
): EligibilityCheck {
  const projectStartDate = resolveProjectStartDate(state.fundConfig);
  const targetUser = state.users.find((u) => u.id === userId);

  if (isAdminOnlyUser(targetUser) || activeSessionRole === 'admin') {
    return {
      noActiveQardHasan: true,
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

  const allUserQardHasans = state.qardHasans.filter((l) => l.borrowerId === userId);
  const activeOrPendingQardHasan = allUserQardHasans.find((l) =>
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
  const returnedQardHasan = allUserQardHasans.find((l) => l.status === 'shura_declined');
  const noActiveQardHasan = !activeOrPendingQardHasan;

  const overdueCount = allUserQardHasans.reduce(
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
    state.savings
      .filter(
        (c) =>
          c.userId === userId &&
          c.status === 'approved' &&
          isSavingOnOrAfterProjectStart(c, projectStartDate)
      )
      .reduce((sum, c) => sum + c.amount, 0)
  );

  const savingsCapPct =
    typeof state.fundConfig.qardHasanSavingsCapPct === 'number' && state.fundConfig.qardHasanSavingsCapPct > 0
      ? state.fundConfig.qardHasanSavingsCapPct
      : 75;
  const configuredMax = state.fundConfig.maxQardHasanAmount > 0 ? state.fundConfig.maxQardHasanAmount : 50000;
  const hardCap = Math.min(configuredMax, 50000);
  const savingsBasedCap = Math.floor((memberTotalSavings * savingsCapPct) / 100);
  const effectiveMaxQardHasanAmount = Math.max(0, Math.min(hardCap, savingsBasedCap));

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
  if (!noActiveQardHasan && activeOrPendingQardHasan) {
    blockingReasons.push(
      `Existing loan (${activeOrPendingQardHasan.applicationId || activeOrPendingQardHasan.id}) is currently "${activeOrPendingQardHasan.status.replace(/_/g, ' ')}". Only one active or pending Qard Hasan loan is permitted at a time.`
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

  if (effectiveMaxQardHasanAmount < 100) {
    blockingReasons.push(
      `Approved savings (${memberTotalSavings}) yields ${savingsCapPct}% limit (${effectiveMaxQardHasanAmount}) below the minimum 100 loan threshold.`
    );
  } else {
    passingReasons.push(
      `Borrowing limit: up to ${effectiveMaxQardHasanAmount} (${savingsCapPct}% of own savings or ${hardCap.toLocaleString('en-US')} cap, whichever is lower).`
    );
  }

  const reasons = [...blockingReasons, ...passingReasons];
  const savingsCapOk = effectiveMaxQardHasanAmount >= 100;

  return {
    noActiveQardHasan,
    noOverdueInstallments,
    overdueCount,
    activeQardHasanId: activeOrPendingQardHasan?.id,
    activeApplicationId: activeOrPendingQardHasan?.applicationId || activeOrPendingQardHasan?.id,
    returnedQardHasanId: returnedQardHasan?.id,
    returnedApplicationId: returnedQardHasan?.applicationId || returnedQardHasan?.id,
    beforeMaturityDate,
    memberTotalSavings,
    effectiveMaxQardHasanAmount,
    effectiveMaxInstallmentMonths,
    eligible:
      noActiveQardHasan &&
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

  const approvedSavings = state.savings.filter(
    (c) => c.status === 'approved' && isSavingOnOrAfterProjectStart(c, projectStartDate)
  );
  const pendingSavings = state.savings.filter(
    (c) => c.status === 'pending' && isSavingOnOrAfterProjectStart(c, projectStartDate)
  );

  const totalSavingsPool = round2(
    approvedSavings.reduce((sum, c) => sum + c.amount, 0)
  );
  const pendingSavingsAmount = round2(
    pendingSavings.reduce((sum, c) => sum + c.amount, 0)
  );

  const projectQardHasans = state.qardHasans.filter((l) =>
    isQardHasanOnOrAfterProjectStart(l, projectStartDate)
  );

  // Only confirmed / disbursed loans ('active' or 'repaid') deduct from central fund balance
  const disbursedQardHasans = projectQardHasans.filter((l) => l.status === 'active' || l.status === 'repaid');
  const approvedQardHasansDeducted = round2(disbursedQardHasans.reduce((sum, l) => sum + l.amount, 0));
  const totalQardHasansDisbursed = approvedQardHasansDeducted;
  const totalRepaid = round2(disbursedQardHasans.reduce((sum, l) => sum + l.totalRepaid, 0));
  const activeQardHasansList = projectQardHasans.filter((l) => l.status === 'active');
  const activeQardHasansOutstanding = round2(
    activeQardHasansList.reduce((sum, l) => sum + l.remainingBalance, 0)
  );

  // Central balance: + Approved Contributions - Disbursed Loans + Verified Loan Repayments
  // Exclude confirmed P2P pre-funded amounts on not-yet-disbursed loans, since those approved
  // P2P inflows already bypassed central custody while being counted in totalContributionsPool / repayments.
  const preFundedNotDisbursedP2p = round2(
    projectQardHasans
      .filter((l) => l.status !== 'active' && l.status !== 'repaid')
      .reduce((sum, l) => sum + (l.p2pFundedAmount || 0), 0)
  );
  const centralBalance = round2(
    totalSavingsPool - approvedQardHasansDeducted + totalRepaid - preFundedNotDisbursedP2p
  );
  const availableLiquidity = round2(Math.max(0, centralBalance));
  const jiranHeight = totalSavingsPool;
  const qardHasanTotalCurrent = activeQardHasansOutstanding;

  const pendingQardHasansReviewCount = projectQardHasans.filter(
    (l) => l.status === 'pending_manager_review'
  ).length;
  const pendingShuraReviewCount = projectQardHasans.filter(
    (l) => l.status === 'pending_shura_review'
  ).length;
  const pendingVotesCount = projectQardHasans.filter((l) => l.status === 'pending_vote').length;
  const pendingDisbursementsCount = projectQardHasans.filter(
    (l) => l.status === 'approved_pending_disbursement' || l.status === 'pending_accounts_decision'
  ).length;
  const deferredQardHasansCount = projectQardHasans.filter(
    (l) => l.status === 'deferred_next_month'
  ).length;
  const pendingRepaymentsCount = projectQardHasans.reduce(
    (sum, l) => sum + l.installments.filter((i) => i.status === 'pending_verification').length,
    0
  );
  const overdueInstallmentsCount = projectQardHasans.reduce(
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
  const monthlyTarget = resolveMonthlySavingTarget(
    state.fundConfig,
    currentMonthKey,
    referenceDate
  );

  // Contributing members exclude Admin-only accounts (dual-role admins with member remain contributing)
  const savingActiveMembers = state.users.filter(
    (u) => u.status === 'active' && !isAdminOnlyUser(u)
  );

  const thisMonthMemberClearance: MonthClearanceEntry[] = savingActiveMembers.map((m) => {
    const memberMonthSavings = state.savings.filter(
      (c) =>
        c.userId === m.id &&
        c.billingMonth === currentMonthKey &&
        isSavingOnOrAfterProjectStart(c, projectStartDate)
    );
    const approvedAmt = round2(
      memberMonthSavings
        .filter((c) => c.status === 'approved')
        .reduce((s, c) => s + c.amount, 0)
    );
    const pendingAmt = round2(
      memberMonthSavings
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
      savedAmount: approvedAmt,
      targetAmount: targetForMonth,
      status: cleared ? 'cleared' : pendingAmt > 0 ? 'pending' : 'due',
    };
  });

  const thisMonthClearanceTotalMembers = savingActiveMembers.length;
  const thisMonthClearanceClearedMembers = thisMonthMemberClearance.filter((e) => e.cleared).length;
  const thisMonthSavingTarget = isProjectMonthActive
    ? round2(thisMonthClearanceTotalMembers * monthlyTarget)
    : 0;
  const thisMonthSavingCollected = round2(
    approvedSavings
      .filter((c) => c.billingMonth === currentMonthKey)
      .reduce((s, c) => s + c.amount, 0)
  );

  let cumulativeExpectedTarget = 0;
  let cumulativeUnpaidDue = 0;
  savingActiveMembers.forEach((m) => {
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
        resolveMonthlySavingTarget(state.fundConfig, ym, referenceDate)
      );
      cumulativeExpectedTarget = round2(cumulativeExpectedTarget + ymTarget);
      const ymPaid = round2(
        approvedSavings
          .filter((c) => c.userId === m.id && c.billingMonth === ym)
          .reduce((s, c) => s + c.amount, 0)
      );
      if (ymPaid < ymTarget) {
        cumulativeUnpaidDue = round2(cumulativeUnpaidDue + round2(ymTarget - ymPaid));
      }
    });
  });

  const thisMonthDueTarget = round2(Math.max(thisMonthSavingTarget, cumulativeExpectedTarget));
  const thisMonthDueRemaining = round2(cumulativeUnpaidDue);

  let thisMonthHasanInstallmentNeed = 0;
  let thisMonthHasanInstallmentCollected = 0;
  state.qardHasans
    .filter(
      (l) =>
        (l.status === 'active' || l.status === 'repaid') &&
        isQardHasanOnOrAfterProjectStart(l, projectStartDate)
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

  const activeBorrowers: ActiveBorrowerSummary[] = activeQardHasansList.map((l) => {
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
      qardHasanId: l.id,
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

  const personalSavings = state.savings.filter(
    (c) => c.userId === currentUser.id && isSavingOnOrAfterProjectStart(c, projectStartDate)
  );
  const personalApproved = personalSavings.filter((c) => c.status === 'approved');
  const personalPending = personalSavings.filter(
    (c) => c.status === 'pending' || c.status === 'awaiting_recipient_ack'
  );

  const sortedPersonalSavings = [...personalSavings].sort((a, b) =>
    b.submittedAt.localeCompare(a.submittedAt)
  );
  const sortedPersonalApproved = [...personalApproved].sort((a, b) =>
    b.submittedAt.localeCompare(a.submittedAt)
  );
  const latestSaving = sortedPersonalApproved[0] || sortedPersonalSavings[0] || null;
  const lastSaving = latestSaving
    ? {
        id: latestSaving.id,
        billingMonth: latestSaving.billingMonth,
        amount: latestSaving.amount,
        submittedAt: latestSaving.submittedAt,
        status: latestSaving.status,
      }
    : null;

  const currentMonthTarget = isProjectMonthActive ? round2(monthlyTarget) : 0;
  const currentMonthSubmittedTotal = round2(
    personalSavings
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

  let dueSavingMonths = 0;
  let dueSavingAmount = 0;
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
        resolveMonthlySavingTarget(state.fundConfig, ym, referenceDate)
      );
      const paidForMonth = round2(
        personalApproved
          .filter((c) => c.billingMonth === ym)
          .reduce((s, c) => s + c.amount, 0)
      );
      if (paidForMonth < monthTarget) {
        dueSavingMonths += 1;
        dueSavingAmount = round2(dueSavingAmount + round2(monthTarget - paidForMonth));
      }
      if (!earliestUnpaidSubmittedMonth && monthTarget > 0) {
        const submittedForMonth = round2(
          personalSavings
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
  let nextSavingDeadline: string;
  if (earliestUnpaidSubmittedMonth) {
    const [uy, um] = earliestUnpaidSubmittedMonth.split('-').map(Number);
    nextSavingDeadline = getMonthDueDate(uy, um - 1, configuredMonthlyDueDay);
  } else if (!isProjectMonthActive && /^\d{4}-\d{2}$/.test(projectStartYm)) {
    const [py, pm] = projectStartYm.split('-').map(Number);
    nextSavingDeadline = getMonthDueDate(py, pm - 1, configuredMonthlyDueDay);
  } else {
    nextSavingDeadline = hasCurrentMonthApprovedOrPending
      ? getMonthDueDate(dhakaYear, dhakaMonth, configuredMonthlyDueDay)
      : getMonthDueDate(dhakaYear, dhakaMonth - 1, configuredMonthlyDueDay);
  }

  const personalQardHasans = projectQardHasans.filter((l) => l.borrowerId === currentUser.id);
  const personalActiveQardHasans = personalQardHasans.filter((l) => l.status === 'active');
  const activeQardHasanBalance = round2(
    personalActiveQardHasans.reduce((sum, l) => sum + l.remainingBalance, 0)
  );
  const activeQardHasanMainAmount = round2(
    personalActiveQardHasans.reduce((sum, l) => sum + l.amount, 0)
  );
  const activeQardHasanDueAmount = activeQardHasanBalance;
  const totalRepaidPersonal = round2(personalQardHasans.reduce((sum, l) => sum + l.totalRepaid, 0));

  const allPersonalPaidInsts = personalQardHasans
    .flatMap((l) =>
      l.installments
        .filter((inst) => inst.status === 'paid' && inst.paidAt)
        .map((inst) => ({
          qardHasanId: l.id,
          applicationId: l.applicationId || l.id,
          installmentNumber: inst.installmentNumber,
          amount: inst.paidAmount,
          paidAt: inst.paidAt!,
        }))
    )
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt));
  const lastHasanInstallment = allPersonalPaidInsts[0] || null;

  const overduePersonalInsts = personalActiveQardHasans.flatMap((l) =>
    l.installments.filter((i) => i.status === 'overdue')
  );
  const missedInstallmentsCount = overduePersonalInsts.length;
  const missedInstallmentsAmount = round2(
    overduePersonalInsts.reduce((s, i) => s + Math.max(0, round2((i.amount || 0) - (i.paidAmount || 0))), 0)
  );

  const nextQardHasanInsts = personalActiveQardHasans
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
  const nextQardHasanDeadline = nextQardHasanInsts[0]?.dueDate || null;
  const nextOverallDeadline =
    nextQardHasanDeadline && nextQardHasanDeadline < nextSavingDeadline
      ? nextQardHasanDeadline
      : nextSavingDeadline;

  const personalTotalSaved = round2(personalApproved.reduce((s, c) => s + c.amount, 0));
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
      monthMap.set(m, { month: m, savings: 0, disbursed: 0, repaid: 0 });
    }
    return monthMap.get(m)!;
  };

  approvedSavings.forEach((c) => {
    const pt = ensureMonth(c.billingMonth);
    pt.savings = round2(pt.savings + c.amount);
  });
  disbursedQardHasans.forEach((l) => {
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

  const leaderboard: LeaderboardEntry[] = savingActiveMembers
    .map((member) => {
      const memberApproved = approvedSavings.filter((c) => c.userId === member.id);
      const totalSaved = round2(memberApproved.reduce((sum, c) => sum + c.amount, 0));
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
              resolveMonthlySavingTarget(state.fundConfig, ym, referenceDate)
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
        totalSaved,
        approvedSavingsCount: memberApproved.length,
        approvedMonthsCount,
        currentStreakMonths: streak,
        consistencyScore,
        currentMonthPaid,
        isSelf: member.id === currentUser.id,
      };
    })
    .sort((a, b) => {
      if (b.totalSaved !== a.totalSaved) {
        return b.totalSaved - a.totalSaved;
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
    ? projectQardHasans.filter((l) => {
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
    ? projectQardHasans.filter(
        (l) =>
          (l.status === 'approved_pending_disbursement' ||
            l.status === 'pending_accounts_decision') &&
          l.borrowerId !== currentUser.id
      ).length
    : 0;

  const pendingP2pSavingAckCount = state.savings.filter(
    (c) =>
      c.status === 'awaiting_recipient_ack' &&
      c.p2pRecipientUserId === currentUser.id &&
      isSavingOnOrAfterProjectStart(c, projectStartDate)
  ).length;
  const pendingP2pInstAckCount = countPendingP2pInstallmentAcks(
    projectQardHasans,
    currentUser.id
  );
  const pendingP2pAckCount = pendingP2pSavingAckCount + pendingP2pInstAckCount;

  const fundSources = computeSeparatedFundPools(state, projectStartDate);
  const monthlyLiquidityPlan = evaluateMonthlyCollectionPriorityPlan(state, now);

  return {
    config: {
      ...state.fundConfig,
      monthlySavingAmount: monthlyTarget,
    },
    phase,
    daysUntilMaturity,
    treasury: {
      totalSavingsPool,
      approvedSavingsCount: approvedSavings.length,
      jiranHeight,
      currentBalance: centralBalance,
      qardHasanTotalCurrent,
      totalQardHasansDisbursed,
      approvedQardHasansDeducted,
      totalRepaid,
      activeQardHasansOutstanding,
      centralBalance,
      availableLiquidity,
      pendingSavingsAmount,
      pendingSavingsCount: pendingSavings.length,
      pendingQardHasansReviewCount,
      pendingShuraReviewCount,
      pendingVotesCount,
      pendingDisbursementsCount,
      deferredQardHasansCount,
      pendingRepaymentsCount,
      overdueInstallmentsCount,
      totalProfitDistributedPool,
      activeMembersCount: state.users.filter((u) => u.status === 'active').length,
      savingMembersCount: savingActiveMembers.length,
      pendingMembersCount,
      pendingProfileRequestsCount,
      openDecisionPollsCount,
      upcomingMeetingsCount,
      unreadNotificationsCount,
      emailQueueAttentionCount,
      thisMonthKey: currentMonthKey,
      thisMonthSavingTarget,
      thisMonthSavingCollected,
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
      totalSaved: personalTotalSaved,
      approvedSavingsCount: personalApproved.length,
      pendingSavingsCount: personalPending.length,
      pendingP2pAckCount,
      lastSaving,
      nextSavingDeadline,
      dueSavingMonths,
      dueSavingAmount,
      activeQardHasanBalance,
      activeQardHasanMainAmount,
      activeQardHasanDueAmount,
      totalRepaidPersonal,
      lastHasanInstallment,
      missedInstallmentsCount,
      missedInstallmentsAmount,
      nextQardHasanDeadline,
      nextOverallDeadline,
      totalProfitDistributed,
      eligibility: evaluateQardHasanEligibility(state, currentUser.id, now, currentUser.role),
      isShuraMember: committeeAccess.isShuraMember,
      isAccountsMember: committeeAccess.isAccountsMember,
      hasSeatedAccountsCommittee: committeeAccess.accountsMembers.length > 0,
      isBankHolderMember: committeeAccess.isBankHolderMember,
      isSmsReceiver: committeeAccess.isSmsReceiver,
      hasDesignatedSmsReceiver: committeeAccess.hasDesignatedSmsReceiver,
      ...(committeeAccess.smsReceiverSeat &&
      (currentUser.role === 'admin' ||
        !buildAdminOnlyIdSets(state.users).userIds.has(
          committeeAccess.smsReceiverSeat.memberId
        ))
        ? {
            smsReceiverMemberName: committeeAccess.smsReceiverSeat.memberName,
            smsReceiverMemberCode:
              currentUser.role === 'admin'
                ? committeeAccess.smsReceiverSeat.memberCode
                : redactAdminCodeForViewer(
                    committeeAccess.smsReceiverSeat.memberCode,
                    committeeAccess.smsReceiverSeat.memberId,
                    buildAdminOnlyIdSets(state.users),
                    false
                  ),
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

export function hydrateSavingForViewer(
  saving: Saving,
  viewer: PublicUser,
  state?: DatabaseState
): Saving {
  const access = state ? getEffectiveMemberCommitteeAccess(state, viewer) : null;
  const isP2pRecipient =
    saving.settlementChannel === 'p2p' && saving.p2pRecipientUserId === viewer.id;
  const isCentralBankHolder =
    (Boolean(access?.isSmsReceiver) || Boolean(access?.isBankHolderMember)) &&
    saving.settlementChannel !== 'p2p';
  const canDecrypt =
    viewer.role === 'admin' ||
    Boolean(access?.isAccountsMember) ||
    isCentralBankHolder ||
    isP2pRecipient ||
    viewer.id === saving.userId;

  if (!canDecrypt) {
    return { ...saving, decryptedDetails: undefined };
  }
  try {
    const decryptedDetails = decryptSensitiveObject<SavingSensitiveDetails>(
      saving.encryptedDetails
    );
    return { ...saving, decryptedDetails };
  } catch {
    return saving;
  }
}

export function hydrateQardHasanForViewer(
  qardHasan: QardHasanRequest,
  viewer: PublicUser,
  state?: DatabaseState
): QardHasanRequest {
  const access = state ? getEffectiveMemberCommitteeAccess(state, viewer) : null;
  const canDecryptSensitive = state
    ? canUserViewQardHasanDossier(state, viewer, qardHasan)
    : viewer.role === 'admin' || viewer.id === qardHasan.borrowerId;

  let decryptedSensitiveNotes: QardHasanSensitiveDetails | undefined;
  if (canDecryptSensitive) {
    try {
      decryptedSensitiveNotes = decryptSensitiveObject<QardHasanSensitiveDetails>(
        qardHasan.encryptedSensitiveNotes
      );
    } catch {
      decryptedSensitiveNotes = undefined;
    }
  }

  const hydratedInstallments = (qardHasan.installments || []).map((inst) => {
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

  const safeVotes = qardHasan.votes || [];
  const isAdmin = viewer.role === 'admin';
  const approveCountRaw = safeVotes.filter((v) => v.decision === 'approve').length;
  const rejectCountRaw = safeVotes.filter((v) => v.decision === 'reject').length;
  // Historical/pre-existing decided loans without voteResultRevealed explicitly false are considered revealed
  const isRevealed =
    Boolean(qardHasan.voteResultRevealed) ||
    (qardHasan.voteResultRevealed !== false &&
      qardHasan.status !== 'pending_vote' &&
      qardHasan.status !== 'pending_manager_review' &&
      qardHasan.status !== 'pending_shura_review');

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
    ? qardHasan.signedApplicationJson ||
      (state
        ? buildSignedQardHasanApplicationJson({
            state,
            qardHasan,
            sensitiveNotes: decryptedSensitiveNotes,
          })
        : undefined)
    : undefined;

  const activeShuraRound = qardHasan.shuraReviewRound || 1;
  const rawShuraReviews = Array.isArray(qardHasan.shuraReviews) ? qardHasan.shuraReviews : [];
  const rawShuraHistory = Array.isArray(qardHasan.shuraReviewHistory) ? qardHasan.shuraReviewHistory : [];
  const shuraFinalApproved = isShuraRoundFinalApproved(qardHasan);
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
  const sanitizedShuraDeclineSummary = redactShuraDeclineSummary(qardHasan.shuraDeclineSummary);
  const signedApplicationJson = rawSignedApplicationJson
    ? sanitizeSignedQardHasanDocumentForViewer(rawSignedApplicationJson, qardHasan, viewer.id)
    : undefined;

  return {
    ...qardHasan,
    shuraVotesCount,
    hasCurrentUserShuraReviewed,
    shuraAssignedMembers: shuraFinalApproved ? qardHasan.shuraAssignedMembers : undefined,
    shuraReviews: sanitizedShuraReviews,
    shuraReviewHistory: sanitizedShuraHistory,
    shuraDeclineSummary: sanitizedShuraDeclineSummary,
    // Non-admins: only their own ballot (no peer identities). Admins get an audit ledger separately.
    votes: isAdmin ? [] : selfVotesOnly,
    voteResultRevealed: isRevealed,
    totalVotesCast: qardHasan.votes.length,
    approveCount: showTally ? approveCountRaw : undefined,
    rejectCount: showTally ? rejectCountRaw : undefined,
    // Admin-only full ledger for compliance audits — never sent to Shura or members.
    adminVoteLedger: isAdmin
      ? qardHasan.votes.map((v) => ({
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
  includeRegistrationDetails = false,
  viewerIsAdmin = includeRegistrationDetails
): MemberSummary[] {
  const projectStartDate = resolveProjectStartDate(state.fundConfig);
  const adminSets = viewerIsAdmin ? null : buildAdminOnlyIdSets(state.users);
  const fcmTokensByUserId = includeRegistrationDetails
    ? (state.fcmTokens || []).reduce((map, rec) => {
        if (!rec?.userId || !rec?.token) return map;
        const list = map.get(rec.userId);
        if (list) list.push(rec);
        else map.set(rec.userId, [rec]);
        return map;
      }, new Map<string, FcmDeviceTokenRecord[]>())
    : null;
  const visibleUsers = viewerIsAdmin
    ? state.users
    : state.users.filter((u) => !isAdminOnlyUser(u));
  return visibleUsers.map((u) => {
    const approvedSavings = state.savings.filter(
      (c) =>
        c.userId === u.id &&
        c.status === 'approved' &&
        isSavingOnOrAfterProjectStart(c, projectStartDate)
    );
    const totalSaved = round2(approvedSavings.reduce((s, c) => s + c.amount, 0));
    const userQardHasans = state.qardHasans.filter(
      (l) => l.borrowerId === u.id && isQardHasanOnOrAfterProjectStart(l, projectStartDate)
    );
    const activeQardHasanBalance = round2(
      userQardHasans
        .filter((l) => l.status === 'active')
        .reduce((s, l) => s + l.remainingBalance, 0)
    );
    const hasActiveQardHasan = userQardHasans.some((l) =>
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
      memberCode: viewerIsAdmin
        ? u.memberCode
        : redactAdminCodeForViewer(u.memberCode, u.id, adminSets!, false),
      status: u.status,
      joinedAt: u.joinedAt,
      phoneMasked: u.phoneMasked,
      photoUrl: u.photoUrl,
      registrationDetails,
      activationCredentials,
      pushNotifications,
      totalSaved,
      approvedSavingsCount: approvedSavings.length,
      activeQardHasanBalance,
      hasActiveQardHasan,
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
  if (isAdminOnlyUser(target) && viewer.role !== 'admin') return null;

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

  const allApprovedSavings = state.savings.filter(
    (c) => c.status === 'approved' && isSavingOnOrAfterProjectStart(c, projectStartDate)
  );
  const totalPool = round2(allApprovedSavings.reduce((sum, c) => sum + c.amount, 0));

  const memberSavings = state.savings.filter(
    (c) => c.userId === target.id && isSavingOnOrAfterProjectStart(c, projectStartDate)
  );
  const memberApproved = memberSavings.filter((c) => c.status === 'approved');
  const memberPending = memberSavings.filter((c) => c.status === 'pending');

  const totalSaved = round2(memberApproved.reduce((sum, c) => sum + c.amount, 0));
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
          resolveMonthlySavingTarget(state.fundConfig, ym, referenceDate)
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
    totalPool > 0 ? Math.round((totalSaved / totalPool) * 10000) / 100 : 0;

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

  const memberQardHasans = state.qardHasans.filter(
    (l) => l.borrowerId === target.id && isQardHasanOnOrAfterProjectStart(l, projectStartDate)
  );
  const takenQardHasans = memberQardHasans.filter((l) => l.status === 'active' || l.status === 'repaid');
  const activeQardHasanBalance = round2(
    memberQardHasans
      .filter((l) => l.status === 'active')
      .reduce((sum, l) => sum + l.remainingBalance, 0)
  );
  const totalRepaid = round2(takenQardHasans.reduce((sum, l) => sum + l.totalRepaid, 0));
  const qardHasansRepaidCount = memberQardHasans.filter((l) => l.status === 'repaid').length;

  const recentSavings = [...memberApproved]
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

  const targetIsAdminOnly = isAdminOnlyUser(target);
  const viewerIsAdmin = viewer.role === 'admin';
  const safeMemberCode =
    viewerIsAdmin || !targetIsAdminOnly ? target.memberCode : '';

  return {
    id: target.id,
    name: target.name,
    memberCode: safeMemberCode,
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
    fundSummary: targetIsAdminOnly
      ? {
          currency: state.fundConfig.currency,
          monthlyTarget: 0,
          totalSaved: 0,
          approvedSavingsCount: 0,
          pendingSavingsCount: 0,
          approvedMonthsCount: 0,
          currentStreakMonths: 0,
          consistencyScore: 0,
          currentMonthPaid: false,
          fundSharePct: 0,
          totalProfitDistributed: 0,
          activeQardHasanBalance: 0,
          totalRepaid: 0,
          totalQardHasansTakenCount: 0,
          qardHasansRepaidCount: 0,
          recentSavings: [],
        }
      : {
          currency: state.fundConfig.currency,
          monthlyTarget: resolveMonthlySavingTarget(state.fundConfig, currentMonthKey, now),
          totalSaved,
          approvedSavingsCount: memberApproved.length,
          pendingSavingsCount: memberPending.length,
          approvedMonthsCount,
          currentStreakMonths: streak,
          consistencyScore,
          currentMonthPaid,
          fundSharePct,
          totalProfitDistributed,
          activeQardHasanBalance,
          totalRepaid,
          totalQardHasansTakenCount: takenQardHasans.length,
          qardHasansRepaidCount,
          recentSavings,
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
  const approvedSavings = state.savings.filter(
    (c) => c.status === 'approved' && isSavingOnOrAfterProjectStart(c, projectStartDate)
  );
  const totalSaving = round2(approvedSavings.reduce((s, c) => s + c.amount, 0));
  // Only disbursed loans ('active' or 'repaid') deduct from central treasury balance
  const approvedQardHasans = state.qardHasans.filter(
    (l) =>
      isQardHasanOnOrAfterProjectStart(l, projectStartDate) &&
      (l.status === 'active' || l.status === 'repaid')
  );
  const totalQardHasansDeducted = round2(approvedQardHasans.reduce((s, l) => s + l.amount, 0));
  const totalRepaid = round2(approvedQardHasans.reduce((s, l) => s + l.totalRepaid, 0));
  const centralBalance = round2(totalSaving - totalQardHasansDeducted + totalRepaid);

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
      r.previousSummary.savingAmount,
      r.previousSummary.qardHasanAmount,
      r.previousSummary.dueHasanaAmount,
      r.thisMonth.savingAmount,
      r.thisMonth.qardHasanAmount,
      r.thisMonth.repaidAmount,
      r.thisMonthSummary.savingAmount,
      r.thisMonthSummary.qardHasanAmount,
      r.thisMonthSummary.dueHasanaAmount,
      r.savingStatus.toUpperCase(),
    ]),
    [
      'TOTAL',
      `${balanceSheet.rows.length} Active Members`,
      balanceSheet.month,
      balanceSheet.currency,
      balanceSheet.previousMonthSummary.savingAmount,
      balanceSheet.previousMonthSummary.qardHasanAmount,
      balanceSheet.previousMonthSummary.dueHasanaAmount,
      balanceSheet.thisMonthOnly.savingAmount,
      balanceSheet.thisMonthOnly.qardHasanAmount,
      balanceSheet.thisMonthRepaidAmount,
      balanceSheet.thisMonthSummary.savingAmount,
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
    ['Approved Contributions (+)', totalSaving, `${approvedSavings.length} approved deposits`],
    ['Approved Loans Deducted (-)', totalQardHasansDeducted, `${approvedQardHasans.length} approved/active/repaid loans`],
    ['Verified Repayments (+)', totalRepaid, 'Installments returned to fund'],
    ['Central Fund Balance (=)', centralBalance, 'Live available cooperative treasury'],
    ['Active Members', state.users.filter((u) => u.status === 'active' && !isAdminOnlyUser(u)).length, 'Eligible voters'],
    ['Last Blueprint Generated', new Date().toISOString(), 'Jiran'],
  ];

  const memberSummaries = buildMemberSummaries(state, false, true);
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
      m.totalSaved,
      m.activeQardHasanBalance,
      m.joinedAt,
    ]),
  ];

  const savingRows: (string | number)[][] = [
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
    ...state.savings
      .filter((c) => isSavingOnOrAfterProjectStart(c, projectStartDate))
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

  const scopedQardHasans = state.qardHasans.filter((l) => isQardHasanOnOrAfterProjectStart(l, projectStartDate));
  const qardHasanRows: (string | number)[][] = [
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
    ...scopedQardHasans.map((l) => [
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
    ...scopedQardHasans.flatMap((l) =>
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
    { sheetName: 'Savings', rows: savingRows },
    { sheetName: 'QardHasans', rows: qardHasanRows },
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
    resolveMonthlySavingTarget(state.fundConfig, month, referenceDate)
  );
  const scopedSavings = state.savings.filter((c) =>
    isSavingOnOrAfterProjectStart(c, projectStartDate)
  );
  const approvedSavings = scopedSavings.filter((c) => c.status === 'approved');
  const pendingSavings = scopedSavings.filter((c) => c.status === 'pending');

  const scopedQardHasans = state.qardHasans.filter((l) =>
    isQardHasanOnOrAfterProjectStart(l, projectStartDate)
  );
  const disbursedQardHasans = scopedQardHasans.filter(
    (l) => l.status === 'active' || l.status === 'repaid'
  );

  const getQardHasanMonth = (qardHasan: QardHasanRequest): string =>
    getDhakaYearMonthFromIso(qardHasan.disbursedAt || qardHasan.approvedAt || qardHasan.requestedAt || '');

  const getInstallmentPaidMonth = (
    inst: NonNullable<QardHasanRequest['installments']>[number],
    qardHasan: QardHasanRequest
  ): string =>
    getDhakaYearMonthFromIso(inst.paidAt || inst.submittedAt || qardHasan.completedAt || getQardHasanMonth(qardHasan) || '');

  const getInstallmentPaidInRange = (
    inst: NonNullable<QardHasanRequest['installments']>[number],
    qardHasan: QardHasanRequest,
    targetMonth: string,
    inclusive: boolean
  ): number => {
    const matches = (ym: string) => (!ym ? true : inclusive ? ym <= targetMonth : ym < targetMonth);
    const fallbackPaidMonth = getInstallmentPaidMonth(inst, qardHasan);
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

  const getPaidBeforeMonth = (qardHasan: QardHasanRequest, targetMonth: string): number => {
    let repaid = 0;
    for (const inst of qardHasan.installments || []) {
      repaid = round2(repaid + getInstallmentPaidInRange(inst, qardHasan, targetMonth, false));
    }
    return round2(repaid);
  };

  const getPaidThroughMonth = (qardHasan: QardHasanRequest, targetMonth: string): number => {
    let repaid = 0;
    for (const inst of qardHasan.installments || []) {
      repaid = round2(repaid + getInstallmentPaidInRange(inst, qardHasan, targetMonth, true));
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
  for (const c of scopedSavings) {
    if (/^\d{4}-\d{2}$/.test(c.billingMonth)) {
      monthSet.add(c.billingMonth);
    }
  }
  for (const l of disbursedQardHasans) {
    const lm = getQardHasanMonth(l);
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

    const memberApprovedSavings = approvedSavings.filter((c) => c.userId === member.id);
    const prevApprovedAmt = round2(
      memberApprovedSavings
        .filter((c) => c.billingMonth < month)
        .reduce((sum, c) => sum + c.amount, 0)
    );

    const memberMonthSavings = scopedSavings.filter(
      (c) => c.userId === member.id && c.billingMonth === month
    );
    const approvedAmt = round2(
      memberMonthSavings
        .filter((c) => c.status === 'approved')
        .reduce((sum, c) => sum + c.amount, 0)
    );
    const pendingAmt = round2(
      memberMonthSavings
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

    let savingStatus: MonthlySheetMemberRow['savingStatus'] = 'due';
    if (month < projectStartYm || month < effectiveStartYm) {
      savingStatus = 'paid';
    } else if (approvedAmt >= effectiveMonthTarget) {
      savingStatus = 'paid';
    } else if (approvedAmt > 0) {
      savingStatus = 'partial';
    } else if (pendingAmt > 0) {
      savingStatus = 'pending';
    }

    let overallSavingDueMonths = 0;
    let overallSavingDueAmount = 0;
    if (effectiveStartYm <= month) {
      const billingMonths = listBillingMonthsBetween(effectiveStartYm, month);
      for (const ym of billingMonths) {
        const ymTarget = round2(
          resolveMonthlySavingTarget(state.fundConfig, ym, referenceDate)
        );
        const ymPaid = round2(
          memberApprovedSavings
            .filter((c) => c.billingMonth === ym)
            .reduce((sum, c) => sum + c.amount, 0)
        );
        if (ymPaid < ymTarget) {
          overallSavingDueMonths += 1;
          overallSavingDueAmount = round2(
            overallSavingDueAmount + round2(ymTarget - ymPaid)
          );
        }
      }
    }

    // Loans for this member disbursed on or before `month`
    const memberQardHasansUpToMonth = disbursedQardHasans.filter((l) => {
      if (l.borrowerId !== member.id) return false;
      const lm = getQardHasanMonth(l);
      return lm ? lm <= month : true;
    });

    const relevantQardHasansForMonth: QardHasanRequest[] = [];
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

    for (const qardHasan of memberQardHasansUpToMonth) {
      const lm = getQardHasanMonth(qardHasan);
      const isPriorQardHasan = !lm || lm < month;
      const paidBefore = isPriorQardHasan ? getPaidBeforeMonth(qardHasan, month) : 0;
      const paidThrough = getPaidThroughMonth(qardHasan, month);

      const openingRemaining = isPriorQardHasan ? Math.max(0, round2(qardHasan.amount - paidBefore)) : 0;
      const closingRemaining = Math.max(0, round2(qardHasan.amount - paidThrough));

      if (isPriorQardHasan) {
        prevQardHasan = round2(prevQardHasan + qardHasan.amount);
        prevDueHasana = round2(prevDueHasana + openingRemaining);
        thisMonthRepaid = round2(
          thisMonthRepaid + Math.max(0, round2(openingRemaining - closingRemaining))
        );
      } else {
        thisMonthQardHasan = round2(thisMonthQardHasan + qardHasan.amount);
        thisMonthRepaid = round2(
          thisMonthRepaid + Math.max(0, round2(qardHasan.amount - closingRemaining))
        );
      }

      if (closingRemaining > 0) {
        totalDueAsOfMonth = round2(totalDueAsOfMonth + closingRemaining);
        relevantQardHasansForMonth.push(qardHasan);
      } else {
        const completedMonth = getDhakaYearMonthFromIso(qardHasan.completedAt || '');
        if (completedMonth === month) {
          relevantQardHasansForMonth.push(qardHasan);
        }
      }

      for (const inst of qardHasan.installments || []) {
        const dueYm = (inst.dueDate || '').slice(0, 7);
        const paidMonth = getInstallmentPaidMonth(inst, qardHasan);
        const isPaidByMonth = inst.status === 'paid' && (!paidMonth || paidMonth <= month);
        const partialPaid = !isPaidByMonth
          ? getInstallmentPaidInRange(inst, qardHasan, month, true)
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

    const activeQardHasanForMonth = relevantQardHasansForMonth[0];
    const hasQardHasan = relevantQardHasansForMonth.length > 0;
    const qardHasanAmount = round2(
      relevantQardHasansForMonth.reduce((sum, l) => sum + l.amount, 0)
    );

    const prevSavingRounded = round2(prevApprovedAmt);
    const thisSavingRounded = round2(approvedAmt);
    const closingSavingRounded = round2(prevSavingRounded + thisSavingRounded);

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

    const netJiranBalance = round2(closingSavingRounded - closingDueRounded);

    return {
      serialNo: index + 1,
      userId: member.id,
      name: member.name,
      memberCode: member.memberCode,
      photoUrl: reg?.photoUrl || member.photoUrl || undefined,
      role: member.role,
      mobile,
      email: member.email,
      savingStatus,
      savingAmount: thisSavingRounded,
      savingPendingAmount: round2(pendingAmt),
      savingTarget: effectiveMonthTarget,
      hasQardHasan,
      qardHasanAmount,
      activeQardHasanId: activeQardHasanForMonth?.id,
      activeApplicationId: activeQardHasanForMonth?.applicationId || activeQardHasanForMonth?.id,
      dueHasanaAmount: closingDueRounded,
      installmentDueThisMonth: round2(installmentDueThisMonth),
      thisMonthInstallmentStatus,
      thisMonthInstallmentTarget: finalInstTarget,
      thisMonthInstallmentPaid: finalInstPaid,
      thisMonthInstallmentDue: finalInstDue,
      overallQardDueMonths,
      overallSavingDueMonths,
      overallSavingDueAmount: round2(overallSavingDueAmount),
      netJiranBalance,
      previousSummary: {
        savingAmount: prevSavingRounded,
        qardHasanAmount: prevQardRounded,
        dueHasanaAmount: prevDueRounded,
      },
      thisMonth: {
        savingAmount: thisSavingRounded,
        qardHasanAmount: thisQardRounded,
        dueHasanaAmount: dueChangeRounded,
        repaidAmount: repaidRounded,
        dueChangeAmount: dueChangeRounded,
      },
      thisMonthSummary: {
        savingAmount: closingSavingRounded,
        qardHasanAmount: closingQardRounded,
        dueHasanaAmount: closingDueRounded,
      },
    };
  });

  // Previous month cumulative summary (strictly < month)
  const prevSavingAmount = round2(
    approvedSavings
      .filter((c) => c.billingMonth < month)
      .reduce((sum, c) => sum + c.amount, 0)
  );

  const thisMonthSavingAmount = round2(
    approvedSavings
      .filter((c) => c.billingMonth === month)
      .reduce((sum, c) => sum + c.amount, 0)
  );

  let prevQardHasanAmount = 0;
  let thisMonthQardHasanAmount = 0;
  let prevDueHasanaAmount = 0;
  let endOfMonthDueHasanaAmount = 0;
  let totalRepaidInMonth = 0;

  for (const qardHasan of disbursedQardHasans) {
    const lm = getQardHasanMonth(qardHasan);
    const isPriorQardHasan = !lm || lm < month;
    const isThisMonthQardHasan = lm === month;

    if (isPriorQardHasan) {
      prevQardHasanAmount = round2(prevQardHasanAmount + qardHasan.amount);
    } else if (isThisMonthQardHasan) {
      thisMonthQardHasanAmount = round2(thisMonthQardHasanAmount + qardHasan.amount);
    }

    if (isPriorQardHasan) {
      const paidBeforeMonth = getPaidBeforeMonth(qardHasan, month);
      const openingRemaining = Math.max(0, round2(qardHasan.amount - paidBeforeMonth));
      prevDueHasanaAmount = round2(prevDueHasanaAmount + openingRemaining);

      const paidThrough = getPaidThroughMonth(qardHasan, month);
      const closingRemaining = Math.max(0, round2(qardHasan.amount - paidThrough));
      endOfMonthDueHasanaAmount = round2(endOfMonthDueHasanaAmount + closingRemaining);
      totalRepaidInMonth = round2(
        totalRepaidInMonth + Math.max(0, round2(openingRemaining - closingRemaining))
      );
    } else if (isThisMonthQardHasan) {
      const paidThrough = getPaidThroughMonth(qardHasan, month);
      const closingRemaining = Math.max(0, round2(qardHasan.amount - paidThrough));
      endOfMonthDueHasanaAmount = round2(endOfMonthDueHasanaAmount + closingRemaining);
      totalRepaidInMonth = round2(
        totalRepaidInMonth + Math.max(0, round2(qardHasan.amount - closingRemaining))
      );
    }
  }

  // All-time fund totals from project start date matching DashboardOverview
  const fundHeight = round2(approvedSavings.reduce((sum, c) => sum + c.amount, 0));
  const totalQardHasan = round2(disbursedQardHasans.reduce((sum, l) => sum + l.amount, 0));
  const totalDueHasana = round2(
    scopedQardHasans
      .filter((l) => l.status === 'active')
      .reduce((sum, l) => sum + l.remainingBalance, 0)
  );

  // Include pending contributions in nothing misleading — keep all figures strictly verified
  void pendingSavings;

  return {
    month,
    previousMonth,
    nextMonth,
    currency: state.fundConfig.currency,
    monthlyTarget: month < projectStartYm ? 0 : monthlyTarget,
    availableMonths,
    previousMonthSummary: {
      savingAmount: round2(prevSavingAmount),
      qardHasanAmount: round2(prevQardHasanAmount),
      dueHasanaAmount: round2(prevDueHasanaAmount),
    },
    thisMonthOnly: {
      savingAmount: round2(thisMonthSavingAmount),
      qardHasanAmount: round2(thisMonthQardHasanAmount),
      dueHasanaAmount: round2(endOfMonthDueHasanaAmount - prevDueHasanaAmount),
    },
    thisMonthRepaidAmount: round2(totalRepaidInMonth),
    thisMonthSummary: {
      savingAmount: round2(prevSavingAmount + thisMonthSavingAmount),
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
  const projectHeading = state.fundConfig?.fundName?.trim() || 'Jiran Housing Fund';

  for (const user of state.users || []) {
    if (isAdminOnlyUser(user)) {
      continue;
    }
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
          fundName: 'Jiran Housing Fund',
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

  const limit = resolveCommitteeSeatLimits(state.fundConfig)[key];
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
  referenceDate = new Date(),
  viewerIsAdmin = true
): CommitteesOverviewPayload {
  const adminSets = viewerIsAdmin ? null : buildAdminOnlyIdSets(state.users);
  const redactCode = (code: string, userId?: string) =>
    viewerIsAdmin ? code : redactAdminCodeForViewer(code, userId, adminSets!, false);
  const redactSeat = (seat: CommitteeMemberSeat): CommitteeMemberSeat => ({
    ...seat,
    memberCode: redactCode(seat.memberCode, seat.memberId),
  });
  const isVisibleSeat = (seat: CommitteeMemberSeat): boolean =>
    viewerIsAdmin || !adminSets!.userIds.has(seat.memberId);
  const redactTerm = (term: CommitteeTerm): CommitteeTerm =>
    viewerIsAdmin
      ? term
      : {
          ...term,
          shuraMembers: (term.shuraMembers || []).filter(isVisibleSeat).map(redactSeat),
          accountsMembers: (term.accountsMembers || []).filter(isVisibleSeat).map(redactSeat),
          bankHolderMembers: (term.bankHolderMembers || []).filter(isVisibleSeat).map(redactSeat),
        };

  const activeUsers = (state.users || [])
    .filter((u) => u.status === 'active')
    .sort((a, b) => a.memberCode.localeCompare(b.memberCode) || a.name.localeCompare(b.name));

  const eligibleMembers = activeUsers
    .filter((u) => userHasRole(u, 'member'))
    .map(toCommitteeEligibleMember);

  const siteAdmins = activeUsers
    .filter((u) => userHasRole(u, 'admin') && (viewerIsAdmin || !isAdminOnlyUser(u)))
    .map((u) => {
      const entry = toCommitteeEligibleMember(u);
      return viewerIsAdmin
        ? entry
        : { ...entry, memberCode: redactCode(entry.memberCode, entry.id) };
    });

  const terms = [...(state.committeeTerms || [])].sort(
    (a, b) =>
      (b.termNumber || 0) - (a.termNumber || 0) ||
      (b.startDate || '').localeCompare(a.startDate || '') ||
      (b.createdAt || '').localeCompare(a.createdAt || '')
  );

  const rawActive = terms.find((t) => t.status === 'active') || null;
  const activeTerm = rawActive ? redactTerm(hydrateActiveTermSnapshots(state, rawActive)) : null;
  const historyTerms = terms.filter((t) => t.status === 'archived').map(redactTerm);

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
    seatLimits: resolveCommitteeSeatLimits(state.fundConfig),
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
  const seatLimits = resolveCommitteeSeatLimits(state.fundConfig);
  appendAuditLog(state, {
    actor,
    action: 'COMMITTEE_TERM_CREATED',
    resourceType: 'committee',
    resourceId: created.id,
    summary: `${actor.name} formed ${created.title} (${created.startDate} to ${created.endDate}): Shura ${shuraMembers.length}/${seatLimits.shura}, Accounts ${accountsMembers.length}/${seatLimits.accounts}, Bank Holders ${bankHolderMembers.length}/${seatLimits.bank_holders}`,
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

  const seatLimits = resolveCommitteeSeatLimits(state.fundConfig);
  const seatsAreFull = areAllCommitteeSeatsFilled(
    {
      shuraCount: nextShuraMembers.length,
      accountsCount: nextAccountsMembers.length,
      bankHolderCount: nextBankHolderRaw.length,
    },
    seatLimits
  );
  const effectiveDatesChanged = nextStartDate !== target.startDate || nextEndDate !== target.endDate;
  if ((effectiveDatesChanged || input.endDateMode !== undefined) && !seatsAreFull) {
    const totalSeats = getTotalCommitteeSeats(seatLimits);
    throw new Error(
      `All ${totalSeats} committee seats must be filled (Shura ${seatLimits.shura}/${seatLimits.shura}, Accounts ${seatLimits.accounts}/${seatLimits.accounts}, Bank Holders ${seatLimits.bank_holders}/${seatLimits.bank_holders}) before setting or updating the effective period.`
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
    summary: `${actor.name} updated ${target.title} (${target.startDate} to ${target.endDate}): Shura ${target.shuraMembers.length}/${seatLimits.shura}, Accounts ${target.accountsMembers.length}/${seatLimits.accounts}, Bank Holders ${target.bankHolderMembers.length}/${seatLimits.bank_holders}`,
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

