import bcrypt from 'bcryptjs';
import type {
  AccountsDisbursementRecord,
  CommitteeMemberSeat,
  CommitteeTerm,
  FundSourceAllocationBreakdown,
  FundSourceKey,
  FundSourcePoolsSummary,
  LoanApplicantSignature,
  LoanRequest,
  LoanSensitiveDetails,
  LoanUrgencyLevel,
  MonthlyLiquidityPlanSummary,
  MonthlyPriorityQueueItem,
  PublicUser,
  SignedLoanApplicationDocument,
  UserRegistrationDetails,
} from '../types/cooperative.ts';
import { computeSha256Hash, decryptSensitiveObject } from './crypto.ts';
import type { StoredUser, DatabaseState } from './database.ts';
import {
  isValidFourDigitPin,
  MAX_PIN_FAILED_ATTEMPTS,
  PIN_LOCKOUT_MS,
} from './deviceAuthService.ts';
import {
  computeInstallmentDueDate,
  getDhakaCurrentYearMonth,
  getDhakaYearMonthFromIso,
  round2,
} from '../utils/format.ts';
import {
  isContributionOnOrAfterProjectStart,
  isLoanOnOrAfterProjectStart,
  resolveProjectStartDate,
} from '../utils/projectDates.ts';
import {
  backfillLegacyLoanApplicationIds,
  generateUniqueLoanApplicationId,
  normalizeLoanApplicantCode,
} from '../utils/loanApplicationId.ts';

export {
  backfillLegacyLoanApplicationIds,
  generateUniqueLoanApplicationId,
  normalizeLoanApplicantCode,
};

export type SecretAuthMethod = 'pin' | 'password' | 'auto';

export type VerifyMemberSecretResult =
  | { ok: true; method: 'pin' | 'password'; deviceId?: string }
  | { ok: false; status: number; code: string; message: string };

export function verifyMemberSecretCredential(
  user: StoredUser,
  authMethod: SecretAuthMethod | undefined,
  authSecret: string,
  nowMs = Date.now()
): VerifyMemberSecretResult {
  const rawSecret = String(authSecret || '');
  const trimmedSecret = rawSecret.trim();
  if (!trimmedSecret) {
    return {
      ok: false,
      status: 400,
      code: 'AUTH_SECRET_REQUIRED',
      message: 'Please enter your account password or 4-digit Mobile PIN to sign and submit.',
    };
  }

  const hasPassword = Boolean(user.passwordHash && /^\$2[aby]\$/.test(user.passwordHash));
  const devices = Array.isArray(user.registeredDevices) ? user.registeredDevices : [];
  const activeDevices = devices.filter(
    (d) => !(d.lockedUntil && new Date(d.lockedUntil).getTime() > nowMs)
  );
  const method: SecretAuthMethod =
    authMethod === 'pin' || authMethod === 'password' ? authMethod : 'auto';

  const tryPinDevices = (): VerifyMemberSecretResult => {
    if (!isValidFourDigitPin(trimmedSecret)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_PIN_FORMAT',
        message: 'Enter a valid 4-digit numeric PIN.',
      };
    }
    if (devices.length === 0) {
      return {
        ok: false,
        status: 400,
        code: 'NO_PIN_REGISTERED',
        message:
          'No 4-digit Mobile PIN is registered on this account. Switch to Account Password or register a PIN in your Profile.',
      };
    }
    if (activeDevices.length === 0) {
      return {
        ok: false,
        status: 423,
        code: 'PIN_LOCKED',
        message:
          'Your 4-digit PIN is temporarily locked due to repeated failed attempts. Use your Account Password instead.',
      };
    }
    for (const dev of activeDevices) {
      if (bcrypt.compareSync(trimmedSecret, dev.pinHash)) {
        dev.failedAttempts = 0;
        dev.lockedUntil = undefined;
        dev.lastUsedAt = new Date(nowMs).toISOString();
        return { ok: true, method: 'pin', deviceId: dev.deviceId };
      }
    }
    for (const dev of activeDevices) {
      const nextFailed = (dev.failedAttempts || 0) + 1;
      dev.failedAttempts = nextFailed;
      if (nextFailed >= MAX_PIN_FAILED_ATTEMPTS) {
        dev.lockedUntil = new Date(nowMs + PIN_LOCKOUT_MS).toISOString();
      }
    }
    return {
      ok: false,
      status: 401,
      code: 'INVALID_PIN',
      message: 'Incorrect 4-digit PIN. Check your PIN or sign with your Account Password.',
    };
  };

  if (method === 'pin') {
    return tryPinDevices();
  }

  if (method === 'password') {
    if (!hasPassword) {
      return {
        ok: false,
        status: 400,
        code: 'NO_PASSWORD_SET',
        message:
          'No account password is configured on this account. Use your registered 4-digit PIN or set a password in your Profile.',
      };
    }
    if (bcrypt.compareSync(rawSecret, user.passwordHash)) {
      return { ok: true, method: 'password' };
    }
    return {
      ok: false,
      status: 401,
      code: 'INVALID_PASSWORD',
      message: 'Incorrect account password. Please verify and try again.',
    };
  }

  // Auto detection
  if (hasPassword && bcrypt.compareSync(rawSecret, user.passwordHash)) {
    return { ok: true, method: 'password' };
  }
  if (isValidFourDigitPin(trimmedSecret) && devices.length > 0) {
    return tryPinDevices();
  }
  if (!hasPassword && devices.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'NO_CREDENTIAL_SET',
      message:
        'Please set a password or register a 4-digit Mobile PIN in your Profile before signing a Qard Hasan application.',
    };
  }
  return {
    ok: false,
    status: 401,
    code: 'INVALID_CREDENTIAL',
    message: 'Incorrect password or 4-digit PIN. Please try again.',
  };
}



export function getActiveCommitteeTerm(state: DatabaseState): CommitteeTerm | null {
  const terms = [...(state.committeeTerms || [])].sort(
    (a, b) =>
      (b.termNumber || 0) - (a.termNumber || 0) ||
      (b.startDate || '').localeCompare(a.startDate || '') ||
      (b.createdAt || '').localeCompare(a.createdAt || '')
  );
  return terms.find((t) => t.status === 'active') || null;
}

export interface CommitteeAccessSummary {
  activeTerm: CommitteeTerm | null;
  shuraMembers: CommitteeMemberSeat[];
  accountsMembers: CommitteeMemberSeat[];
  bankHolderMembers: CommitteeMemberSeat[];
  isShuraMember: boolean;
  isAccountsMember: boolean;
  isBankHolderMember: boolean;
  hasDesignatedSmsReceiver: boolean;
  smsReceiverMemberId?: string;
  smsReceiverSeat: CommitteeMemberSeat | null;
  isSmsReceiver: boolean;
}

export function getMemberCommitteeAccess(
  state: DatabaseState,
  userId: string
): CommitteeAccessSummary {
  const activeTerm = getActiveCommitteeTerm(state);
  const shuraMembers = activeTerm?.shuraMembers || [];
  const accountsMembers = activeTerm?.accountsMembers || [];
  const bankHolderMembers = activeTerm?.bankHolderMembers || [];
  const explicitReceiverId =
    typeof activeTerm?.smsReceiverMemberId === 'string' && activeTerm.smsReceiverMemberId.trim()
      ? activeTerm.smsReceiverMemberId.trim()
      : undefined;
  const smsReceiverSeat =
    (explicitReceiverId
      ? bankHolderMembers.find((m) => m.memberId === explicitReceiverId)
      : undefined) ||
    bankHolderMembers.find((m) => m.isSmsReceiver) ||
    null;
  const smsReceiverMemberId = smsReceiverSeat?.memberId;
  return {
    activeTerm,
    shuraMembers,
    accountsMembers,
    bankHolderMembers,
    isShuraMember: shuraMembers.some((m) => m.memberId === userId),
    isAccountsMember: accountsMembers.some((m) => m.memberId === userId),
    isBankHolderMember: bankHolderMembers.some((m) => m.memberId === userId),
    hasDesignatedSmsReceiver: Boolean(smsReceiverSeat),
    smsReceiverMemberId,
    smsReceiverSeat,
    isSmsReceiver: Boolean(smsReceiverMemberId && smsReceiverMemberId === userId),
  };
}

export function getEffectiveMemberCommitteeAccess(
  state: DatabaseState,
  viewer: Pick<PublicUser, 'id' | 'role' | 'activeSessionRole' | 'sessionRoleLocked'>
): CommitteeAccessSummary {
  const raw = getMemberCommitteeAccess(state, viewer.id);
  if (!viewer.sessionRoleLocked || !viewer.activeSessionRole) {
    return raw;
  }

  switch (viewer.activeSessionRole) {
    case 'admin':
      return {
        ...raw,
        isShuraMember: false,
        isAccountsMember: false,
        isBankHolderMember: false,
        isSmsReceiver: false,
      };
    case 'shura_member':
      return {
        ...raw,
        isAccountsMember: false,
        isBankHolderMember: false,
        isSmsReceiver: false,
      };
    case 'accounts_committee':
      return {
        ...raw,
        isShuraMember: false,
        isBankHolderMember: false,
        isSmsReceiver: false,
      };
    case 'bank_holder':
      return {
        ...raw,
        isShuraMember: false,
        isAccountsMember: false,
      };
    case 'member':
    default:
      return {
        ...raw,
        isShuraMember: false,
        isAccountsMember: false,
        isBankHolderMember: false,
        isSmsReceiver: false,
      };
  }
}

export function canUserViewLoanDossier(
  state: DatabaseState,
  viewer: Pick<PublicUser, 'id' | 'role' | 'activeSessionRole' | 'sessionRoleLocked'>,
  loan: LoanRequest
): boolean {
  if (viewer.role === 'admin' || viewer.id === loan.borrowerId) {
    return true;
  }
  const access = getEffectiveMemberCommitteeAccess(state, viewer);
  if (access.isShuraMember || access.isAccountsMember) {
    return true;
  }
  const signedInShura = (loan.shuraReviews || []).some((r) => r.memberId === viewer.id);
  if (signedInShura) return true;
  if (loan.accountsDisbursement?.disbursedById === viewer.id) return true;
  if (loan.accountsDecision?.decidedById === viewer.id) return true;
  return false;
}

export function normalizeUrgencyLevel(raw?: unknown): LoanUrgencyLevel {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'emergency' || val === 'urgent' || val === 'critical') return 'emergency';
  if (val === 'high' || val === 'priority') return 'high';
  return 'normal';
}

export function computeLoanPriorityScore(
  urgencyLevel: LoanUrgencyLevel,
  requestedAt?: string
): number {
  const tier = urgencyLevel === 'emergency' ? 3 : urgencyLevel === 'high' ? 2 : 1;
  const parsedMs = requestedAt ? Date.parse(requestedAt) : Date.now();
  const epochSeconds = Number.isFinite(parsedMs)
    ? Math.max(0, Math.floor(parsedMs / 1000))
    : Math.floor(Date.now() / 1000);
  const ageBonus = Math.max(0, 100_000_000_000 - epochSeconds);
  return tier * 100_000_000_000 + ageBonus;
}

export function normalizeFundingBreakdown(params: {
  loanAmount: number;
  requestedSource?: unknown;
  requestedBreakdown?: Partial<FundSourceAllocationBreakdown> | null;
}):
  | {
      ok: true;
      fundingSource: FundSourceKey;
      fundingBreakdown: FundSourceAllocationBreakdown;
    }
  | { ok: false; error: string } {
  const amount = round2(params.loanAmount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'Loan amount must be positive.' };
  }

  const rawSrc = String(params.requestedSource || '').trim().toLowerCase();
  const validSource: FundSourceKey =
    rawSrc === 'monthly_contributions' ||
    rawSrc === 'installment_refunds' ||
    rawSrc === 'central_own_fund' ||
    rawSrc === 'mixed'
      ? (rawSrc as FundSourceKey)
      : 'monthly_contributions';

  const rb = params.requestedBreakdown;
  const hasExplicitBreakdown =
    rb &&
    (rb.fromMonthlyContributions !== undefined ||
      rb.fromInstallmentRefunds !== undefined ||
      rb.fromCentralOwnFund !== undefined);

  let fromMonthlyContributions = 0;
  let fromInstallmentRefunds = 0;
  let fromCentralOwnFund = 0;

  if (hasExplicitBreakdown) {
    const mc = Number(rb?.fromMonthlyContributions ?? 0);
    const ir = Number(rb?.fromInstallmentRefunds ?? 0);
    const cf = Number(rb?.fromCentralOwnFund ?? 0);
    if (
      !Number.isFinite(mc) ||
      !Number.isFinite(ir) ||
      !Number.isFinite(cf) ||
      mc < 0 ||
      ir < 0 ||
      cf < 0
    ) {
      return {
        ok: false,
        error: 'Fund source split amounts must be non-negative finite numbers.',
      };
    }
    fromMonthlyContributions = round2(mc);
    fromInstallmentRefunds = round2(ir);
    fromCentralOwnFund = round2(cf);
    const total = round2(
      fromMonthlyContributions + fromInstallmentRefunds + fromCentralOwnFund
    );
    if (Math.abs(total - amount) > 0.05) {
      return {
        ok: false,
        error: `Fund source breakdown (${total}) must equal the loan amount (${amount}).`,
      };
    }
    const delta = round2(amount - total);
    if (delta !== 0) {
      if (fromMonthlyContributions >= fromInstallmentRefunds && fromMonthlyContributions >= fromCentralOwnFund) {
        fromMonthlyContributions = round2(fromMonthlyContributions + delta);
      } else if (fromInstallmentRefunds >= fromCentralOwnFund) {
        fromInstallmentRefunds = round2(fromInstallmentRefunds + delta);
      } else {
        fromCentralOwnFund = round2(fromCentralOwnFund + delta);
      }
    }
  } else if (validSource === 'installment_refunds') {
    fromInstallmentRefunds = amount;
  } else if (validSource === 'central_own_fund') {
    fromCentralOwnFund = amount;
  } else {
    fromMonthlyContributions = amount;
  }

  const activeBuckets = [
    fromMonthlyContributions > 0 ? 'monthly_contributions' : null,
    fromInstallmentRefunds > 0 ? 'installment_refunds' : null,
    fromCentralOwnFund > 0 ? 'central_own_fund' : null,
  ].filter(Boolean) as FundSourceKey[];

  const fundingSource: FundSourceKey =
    activeBuckets.length > 1 ? 'mixed' : activeBuckets[0] || validSource;

  return {
    ok: true,
    fundingSource,
    fundingBreakdown: {
      fromMonthlyContributions,
      fromInstallmentRefunds,
      fromCentralOwnFund,
    },
  };
}

export function computeSeparatedFundPools(
  state: DatabaseState,
  explicitProjectStartDate?: string
): FundSourcePoolsSummary {
  const projectStartDate =
    explicitProjectStartDate || resolveProjectStartDate(state.fundConfig);

  const approvedContribs = state.contributions.filter(
    (c) => c.status === 'approved' && isContributionOnOrAfterProjectStart(c, projectStartDate)
  );
  const monthlyContributionsInflow = round2(
    approvedContribs.reduce((s, c) => s + c.amount, 0)
  );

  const projectLoans = state.loans.filter((l) =>
    isLoanOnOrAfterProjectStart(l, projectStartDate)
  );
  const disbursedLoans = projectLoans.filter(
    (l) => l.status === 'active' || l.status === 'repaid'
  );

  const installmentRefundsInflow = round2(
    disbursedLoans.reduce((s, l) => s + (l.totalRepaid || 0), 0)
  );

  let monthlyContributionsDisbursed = 0;
  let installmentRefundsDisbursed = 0;
  let centralOwnReserveDisbursed = 0;
  let centralDisbursedOutflow = 0;
  let centralRepaidInflow = 0;
  let p2pRepaidInflow = 0;
  let p2pPendingAckCount = 0;
  let p2pPendingAckAmount = 0;

  for (const loan of disbursedLoans) {
    const explicitBreakdown =
      loan.accountsDisbursement?.fundingBreakdown || loan.accountsDecision?.fundingBreakdown;
    const explicitSource =
      loan.accountsDisbursement?.fundingSource || loan.accountsDecision?.fundingSource;

    if (explicitBreakdown) {
      monthlyContributionsDisbursed = round2(
        monthlyContributionsDisbursed + (explicitBreakdown.fromMonthlyContributions || 0)
      );
      installmentRefundsDisbursed = round2(
        installmentRefundsDisbursed + (explicitBreakdown.fromInstallmentRefunds || 0)
      );
      centralOwnReserveDisbursed = round2(
        centralOwnReserveDisbursed + (explicitBreakdown.fromCentralOwnFund || 0)
      );
    } else if (explicitSource === 'installment_refunds') {
      installmentRefundsDisbursed = round2(installmentRefundsDisbursed + loan.amount);
    } else if (explicitSource === 'central_own_fund') {
      centralOwnReserveDisbursed = round2(centralOwnReserveDisbursed + loan.amount);
    } else {
      monthlyContributionsDisbursed = round2(monthlyContributionsDisbursed + loan.amount);
    }

    const loanChannel =
      loan.accountsDisbursement?.settlementChannel ||
      loan.accountsDecision?.settlementChannel ||
      'central_account';
    if (loanChannel !== 'p2p') {
      centralDisbursedOutflow = round2(centralDisbursedOutflow + loan.amount);
    }

    let instPaidCentral = 0;
    let instPaidP2p = 0;
    for (const inst of loan.installments || []) {
      const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
      if (subs.length > 0) {
        let subPaidSum = 0;
        for (const sub of subs) {
          if (sub.status === 'paid') {
            const subAmt = round2(Math.max(0, sub.amount || 0));
            subPaidSum = round2(subPaidSum + subAmt);
            if (sub.settlementChannel === 'p2p') {
              instPaidP2p = round2(instPaidP2p + subAmt);
            } else {
              instPaidCentral = round2(instPaidCentral + subAmt);
            }
          } else if (sub.status === 'awaiting_recipient_ack') {
            p2pPendingAckCount += 1;
            p2pPendingAckAmount = round2(p2pPendingAckAmount + (sub.amount || 0));
          }
        }
        const paidTarget = round2(inst.status === 'paid' ? inst.paidAmount || inst.amount || 0 : inst.paidAmount || 0);
        const residual = round2(Math.max(0, paidTarget - subPaidSum));
        if (residual > 0) {
          if (inst.settlementChannel === 'p2p') {
            instPaidP2p = round2(instPaidP2p + residual);
          } else {
            instPaidCentral = round2(instPaidCentral + residual);
          }
        }
      } else if (inst.status === 'paid') {
        const amt = inst.paidAmount || inst.amount || 0;
        if (inst.settlementChannel === 'p2p') {
          instPaidP2p = round2(instPaidP2p + amt);
        } else {
          instPaidCentral = round2(instPaidCentral + amt);
        }
      } else if ((inst.paidAmount || 0) > 0) {
        const amt = inst.paidAmount || 0;
        if (inst.settlementChannel === 'p2p') {
          instPaidP2p = round2(instPaidP2p + amt);
        } else {
          instPaidCentral = round2(instPaidCentral + amt);
        }
      } else if (inst.status === 'awaiting_recipient_ack') {
        p2pPendingAckCount += 1;
        p2pPendingAckAmount = round2(p2pPendingAckAmount + (inst.amount || 0));
      }
    }
    const instTotal = round2(instPaidCentral + instPaidP2p);
    const untaggedDiff = round2(Math.max(0, (loan.totalRepaid || 0) - instTotal));
    centralRepaidInflow = round2(centralRepaidInflow + instPaidCentral + untaggedDiff);
    p2pRepaidInflow = round2(p2pRepaidInflow + instPaidP2p);
  }

  let centralContribInflow = 0;
  let p2pContribInflow = 0;
  for (const c of approvedContribs) {
    if (c.settlementChannel === 'p2p') {
      p2pContribInflow = round2(p2pContribInflow + c.amount);
    } else {
      centralContribInflow = round2(centralContribInflow + c.amount);
    }
  }

  for (const c of state.contributions) {
    if (
      c.status === 'awaiting_recipient_ack' &&
      isContributionOnOrAfterProjectStart(c, projectStartDate)
    ) {
      p2pPendingAckCount += 1;
      p2pPendingAckAmount = round2(p2pPendingAckAmount + c.amount);
    }
  }

  const rawMonthlyNet = round2(monthlyContributionsInflow - monthlyContributionsDisbursed);
  const rawRefundNet = round2(installmentRefundsInflow - installmentRefundsDisbursed);
  const monthlyDeficit = Math.max(0, round2(-rawMonthlyNet));
  const refundDeficit = Math.max(0, round2(-rawRefundNet));
  const monthlyContributionsAvailable = round2(Math.max(0, rawMonthlyNet - refundDeficit));
  const installmentRefundsAvailable = round2(Math.max(0, rawRefundNet - monthlyDeficit));
  const centralAccountCashBalance = round2(
    centralContribInflow + centralRepaidInflow - centralDisbursedOutflow
  );
  const p2pDirectSettledTotal = round2(p2pContribInflow + p2pRepaidInflow);

  return {
    monthlyContributionsInflow,
    monthlyContributionsDisbursed,
    monthlyContributionsAvailable,
    installmentRefundsInflow,
    installmentRefundsDisbursed,
    installmentRefundsAvailable,
    centralOwnReserveDisbursed,
    centralAccountCashBalance,
    p2pDirectSettledTotal,
    p2pPendingAckCount,
    p2pPendingAckAmount,
  };
}

export function evaluateMonthlyCollectionPriorityPlan(
  state: DatabaseState,
  referenceDate = new Date()
): MonthlyLiquidityPlanSummary {
  const projectStartDate = resolveProjectStartDate(state.fundConfig);
  const { monthKey } = getDhakaCurrentYearMonth(referenceDate);

  const monthlyContributionsCollected = round2(
    state.contributions
      .filter(
        (c) =>
          c.status === 'approved' &&
          c.billingMonth === monthKey &&
          isContributionOnOrAfterProjectStart(c, projectStartDate)
      )
      .reduce((sum, c) => sum + c.amount, 0)
  );

  const projectLoans = state.loans.filter((l) =>
    isLoanOnOrAfterProjectStart(l, projectStartDate)
  );

  let monthlyInstallmentRefundsCollected = 0;
  for (const loan of projectLoans) {
    if (loan.status !== 'active' && loan.status !== 'repaid') continue;
    for (const inst of loan.installments || []) {
      const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
      if (subs.length > 0) {
        let subPaidSum = 0;
        for (const sub of subs) {
          if (sub.status !== 'paid') continue;
          const subAmt = round2(Math.max(0, sub.amount || 0));
          subPaidSum = round2(subPaidSum + subAmt);
          const subYm = sub.paidAt
            ? getDhakaYearMonthFromIso(sub.paidAt)
            : (inst.dueDate || '').slice(0, 7);
          if (subYm === monthKey) {
            monthlyInstallmentRefundsCollected = round2(
              monthlyInstallmentRefundsCollected + subAmt
            );
          }
        }
        const paidTotal = round2(
          inst.status === 'paid' ? inst.paidAmount || inst.amount || 0 : inst.paidAmount || 0
        );
        const residual = round2(Math.max(0, paidTotal - subPaidSum));
        if (residual > 0) {
          const fallbackYm = inst.paidAt
            ? getDhakaYearMonthFromIso(inst.paidAt)
            : (inst.dueDate || '').slice(0, 7);
          if (fallbackYm === monthKey) {
            monthlyInstallmentRefundsCollected = round2(
              monthlyInstallmentRefundsCollected + residual
            );
          }
        }
        continue;
      }

      if (inst.status === 'paid') {
        const effectiveYm = inst.paidAt
          ? getDhakaYearMonthFromIso(inst.paidAt)
          : (inst.dueDate || '').slice(0, 7);
        if (effectiveYm === monthKey) {
          monthlyInstallmentRefundsCollected = round2(
            monthlyInstallmentRefundsCollected + (inst.paidAmount || inst.amount || 0)
          );
        }
      }
    }
  }

  const monthlyTotalCollection = round2(
    monthlyContributionsCollected + monthlyInstallmentRefundsCollected
  );

  const monthlyDisbursedSoFar = round2(
    projectLoans
      .filter((l) => {
        if (l.status !== 'active' && l.status !== 'repaid') return false;
        const disbYm = getDhakaYearMonthFromIso(l.disbursedAt || l.approvedAt || l.requestedAt);
        return disbYm === monthKey;
      })
      .reduce((sum, l) => sum + l.amount, 0)
  );

  const monthlyRemainingCapacity = round2(
    Math.max(0, monthlyTotalCollection - monthlyDisbursedSoFar)
  );

  const queuedLoans = projectLoans
    .filter(
      (l) =>
        l.status === 'pending_accounts_decision' || l.status === 'approved_pending_disbursement'
    )
    .map((l) => {
      const urgencyLevel = normalizeUrgencyLevel(l.urgencyLevel);
      const priorityScore =
        typeof l.priorityScore === 'number' && Number.isFinite(l.priorityScore)
          ? l.priorityScore
          : computeLoanPriorityScore(urgencyLevel, l.requestedAt);
      return { loan: l, urgencyLevel, priorityScore };
    })
    .sort(
      (a, b) =>
        b.priorityScore - a.priorityScore ||
        a.loan.requestedAt.localeCompare(b.loan.requestedAt) ||
        a.loan.id.localeCompare(b.loan.id)
    );

  let runningUsage = 0;
  const priorityQueue: MonthlyPriorityQueueItem[] = queuedLoans.map(
    ({ loan, urgencyLevel, priorityScore }) => {
      const nextUsage = round2(runningUsage + loan.amount);
      const fitsInMonthly = nextUsage <= monthlyRemainingCapacity;
      if (fitsInMonthly) {
        runningUsage = nextUsage;
      }
      return {
        loanId: loan.id,
        applicationId: loan.applicationId,
        borrowerId: loan.borrowerId,
        borrowerName: loan.borrowerName,
        borrowerCode: loan.borrowerCode,
        amount: loan.amount,
        urgencyLevel,
        priorityScore,
        requestedAt: loan.requestedAt,
        status: loan.status,
        recommendedAction: fitsInMonthly ? 'allocate_this_month' : 'defer_next_month',
        projectedCumulativeUsage: fitsInMonthly ? runningUsage : nextUsage,
      };
    }
  );

  const queuedApprovedDemand = round2(
    queuedLoans.reduce((sum, item) => sum + item.loan.amount, 0)
  );
  const shortfallAmount = round2(Math.max(0, queuedApprovedDemand - monthlyRemainingCapacity));
  const deferredLoansCount = projectLoans.filter(
    (l) => l.status === 'deferred_next_month'
  ).length;

  return {
    monthKey,
    monthlyContributionsCollected,
    monthlyInstallmentRefundsCollected,
    monthlyTotalCollection,
    monthlyDisbursedSoFar,
    monthlyRemainingCapacity,
    queuedApprovedDemand,
    shortfallAmount,
    deferredLoansCount,
    priorityQueue,
  };
}

function maskPayoutAccount(raw?: string): string | undefined {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return undefined;
  if (cleaned.length <= 4) return cleaned;
  return `${'*'.repeat(Math.min(8, cleaned.length - 4))}${cleaned.slice(-4)}`;
}

export function buildApplicantSignatureRecord(params: {
  user: StoredUser;
  applicationId: string;
  loanId: string;
  amount: number;
  installmentMonths: number;
  authMethod: 'pin' | 'password';
  signedAt: string;
  signatureImageUrl?: string;
}): LoanApplicantSignature {
  const statement = `I, ${params.user.name} (${params.user.memberCode}), attest that this Qard Hasan application (${params.applicationId}) for ${params.amount} across ${params.installmentMonths} months is truthful and verified via my ${params.authMethod === 'pin' ? '4-digit Mobile PIN' : 'account password'}.`;
  return {
    signedById: params.user.id,
    signedByName: params.user.name,
    signedByCode: params.user.memberCode,
    authMethod: params.authMethod,
    signedAt: params.signedAt,
    statement,
    signatureHash: computeSha256Hash({
      kind: 'loan_applicant_signature',
      applicationId: params.applicationId,
      loanId: params.loanId,
      userId: params.user.id,
      amount: params.amount,
      installmentMonths: params.installmentMonths,
      authMethod: params.authMethod,
      signedAt: params.signedAt,
    }),
    ...(params.signatureImageUrl ? { signatureImageUrl: params.signatureImageUrl } : {}),
  };
}

export const SHURA_REQUIRED_SIGNATURES = 5;

export function countShuraApprovalsInRound(
  loan: Pick<LoanRequest, 'shuraReviews' | 'shuraReviewRound'>
): { round: number; approveCount: number; hasDecline: boolean } {
  const round = loan.shuraReviewRound || 1;
  const reviews = Array.isArray(loan.shuraReviews) ? loan.shuraReviews : [];
  const approvers = new Set<string>();
  let hasDecline = false;
  for (const rev of reviews) {
    if ((rev.round || 1) !== round) continue;
    if (rev.decision === 'decline') {
      hasDecline = true;
    } else if (rev.decision === 'approve' && rev.memberId) {
      approvers.add(rev.memberId);
    }
  }
  return { round, approveCount: approvers.size, hasDecline };
}

export const CONFIDENTIAL_SHURA_ID = 'shura-confidential';
export const CONFIDENTIAL_SHURA_NAME = 'Shura Committee';
export const CONFIDENTIAL_SHURA_CODE = 'SHURA';

export function isShuraRoundFinalApproved(
  loan: Pick<
    LoanRequest,
    'status' | 'shuraReviews' | 'shuraReviewRound' | 'shuraRequiredSignatures' | 'shuraDeclineSummary'
  >
): boolean {
  if (loan.status === 'shura_declined' || loan.shuraDeclineSummary) return false;
  const postShuraStatuses: LoanRequest['status'][] = [
    'approved_pending_disbursement',
    'pending_accounts_decision',
    'deferred_next_month',
    'active',
    'repaid',
  ];
  if (!postShuraStatuses.includes(loan.status)) return false;
  const required = Math.max(SHURA_REQUIRED_SIGNATURES, loan.shuraRequiredSignatures || SHURA_REQUIRED_SIGNATURES);
  const { approveCount, hasDecline } = countShuraApprovalsInRound(loan);
  return !hasDecline && approveCount >= required;
}

export function redactShuraDeclineSummary(
  summary?: LoanRequest['shuraDeclineSummary']
): LoanRequest['shuraDeclineSummary'] {
  if (!summary) return undefined;
  return {
    round: summary.round,
    declinedById: CONFIDENTIAL_SHURA_ID,
    declinedByName: CONFIDENTIAL_SHURA_NAME,
    declinedByCode: CONFIDENTIAL_SHURA_CODE,
    reason: summary.reason,
    declinedAt: summary.declinedAt,
  };
}

export function sanitizeShuraReviewsForViewer(params: {
  reviews?: LoanRequest['shuraReviews'];
  round: number;
  viewerId: string;
  revealApprovedIdentities: boolean;
}): NonNullable<LoanRequest['shuraReviews']> {
  const list = Array.isArray(params.reviews) ? params.reviews : [];
  if (list.length === 0) return [];
  const hasAnyDeclineInList = list.some(
    (r) => (r.round || 1) === params.round && r.decision === 'decline'
  );
  // Final unanimous approval reveals all approving signatures for the round;
  // any pending round or round with a decline keeps all peer identities strictly hidden.
  if (params.revealApprovedIdentities && !hasAnyDeclineInList) {
    return list.map((r) => ({
      ...r,
      isSelf: r.memberId === params.viewerId,
    }));
  }

  let anonSeq = 0;
  return list.map((r) => {
    const revRound = r.round || 1;
    const isSelf = r.memberId === params.viewerId;
    if (isSelf) {
      return {
        ...r,
        memberId: params.viewerId,
        memberName: 'You (Shura Member)',
        memberCode: 'YOU',
        photoUrl: undefined,
        isSelf: true,
      };
    }
    // Always redact decliner and peer voters in non-final or declined rounds.
    anonSeq += 1;
    const hideTiming = revRound === params.round && r.decision !== 'decline';
    return {
      memberId: `anon-shura-${revRound}-${anonSeq}`,
      memberName: `Shura Member #${anonSeq}`,
      memberCode: 'CONFIDENTIAL',
      photoUrl: undefined,
      decision: r.decision,
      ...(r.decision === 'decline' && r.reason ? { reason: r.reason } : {}),
      reviewedAt: hideTiming ? '' : r.reviewedAt,
      round: revRound,
      signatureHash: 'sealed',
      isSelf: false,
    };
  });
}

export function sanitizeSignedLoanDocumentForViewer(
  doc: SignedLoanApplicationDocument,
  loan: LoanRequest,
  viewerId: string
): SignedLoanApplicationDocument {
  const round = doc.shuraReviewRound || loan.shuraReviewRound || 1;
  const finalApproved = isShuraRoundFinalApproved(loan);
  const rawReviews =
    Array.isArray(loan.shuraReviews) && loan.shuraReviews.length > 0
      ? loan.shuraReviews
      : doc.shuraReviews || [];
  const roundCount = rawReviews.filter((r) => (r.round || 1) === round).length;
  const sanitizedReviews = sanitizeShuraReviewsForViewer({
    reviews: rawReviews,
    round,
    viewerId,
    revealApprovedIdentities: finalApproved,
  });
  const sanitizedDecline = redactShuraDeclineSummary(
    loan.shuraDeclineSummary || doc.shuraDeclineSummary
  );

  return {
    ...doc,
    status: loan.status,
    shuraReviewRound: round,
    shuraVotesCount: roundCount,
    shuraAssignedMembers: finalApproved ? doc.shuraAssignedMembers : undefined,
    shuraReviews: sanitizedReviews,
    ...(sanitizedDecline ? { shuraDeclineSummary: sanitizedDecline } : { shuraDeclineSummary: undefined }),
  };
}

export function extractApplicantProfileForDossier(user?: StoredUser): {
  mobile?: string;
  occupation?: string;
  district?: string;
  signatureUrl?: string;
} {
  if (!user) return {};
  let reg: UserRegistrationDetails | undefined;
  if (user.encryptedRegistrationDetails) {
    try {
      reg = decryptSensitiveObject<UserRegistrationDetails>(user.encryptedRegistrationDetails);
    } catch {
      reg = undefined;
    }
  }
  return {
    mobile: reg?.mobile || user.phoneMasked,
    occupation: reg?.occupation,
    district: reg?.presentAddressDetails?.district || reg?.permanentAddressDetails?.district,
    signatureUrl: reg?.signatureUrl,
  };
}

export function buildSignedLoanApplicationJson(params: {
  state: DatabaseState;
  loan: LoanRequest;
  sensitiveNotes?: LoanSensitiveDetails;
  nowIso?: string;
}): SignedLoanApplicationDocument {
  const { state, loan } = params;
  const generatedAt = params.nowIso || new Date().toISOString();
  const applicantUser = state.users.find((u) => u.id === loan.borrowerId);
  const profileExtras = extractApplicantProfileForDossier(applicantUser);
  const committeeAccess = getMemberCommitteeAccess(state, loan.borrowerId);

  let sensitive = params.sensitiveNotes;
  if (!sensitive && loan.encryptedSensitiveNotes) {
    try {
      sensitive = decryptSensitiveObject<LoanSensitiveDetails>(loan.encryptedSensitiveNotes);
    } catch {
      sensitive = undefined;
    }
  }

  const savingsCapPct =
    typeof state.fundConfig.loanSavingsCapPct === 'number' && state.fundConfig.loanSavingsCapPct > 0
      ? state.fundConfig.loanSavingsCapPct
      : 75;
  const hardCap = Math.min(state.fundConfig.maxLoanAmount || 50000, 50000);
  const memberSavings = loan.eligibilitySnapshot?.memberTotalSavings ?? 0;
  const effectiveMax =
    loan.eligibilitySnapshot?.effectiveMaxLoanAmount ??
    Math.min(Math.floor((memberSavings * savingsCapPct) / 100), hardCap);

  const firstInstallmentDueDate =
    loan.installments?.[0]?.dueDate ||
    computeInstallmentDueDate(
      loan.disbursedAt || loan.requestedAt,
      1,
      state.fundConfig.monthlyDueDay ?? 10
    );

  const applicationId = loan.applicationId || loan.id;
  const applicantSignature: LoanApplicantSignature = loan.applicantSignature || {
    signedById: loan.borrowerId,
    signedByName: loan.borrowerName,
    signedByCode: loan.borrowerCode,
    authMethod: 'password',
    signedAt: loan.requestedAt,
    statement: `Attested by ${loan.borrowerName} (${loan.borrowerCode}) for application ${applicationId}.`,
    signatureHash: loan.entryHash,
    ...(profileExtras.signatureUrl ? { signatureImageUrl: profileExtras.signatureUrl } : {}),
  };

  const accountsDisbursement: AccountsDisbursementRecord | undefined =
    loan.accountsDisbursement ||
    (loan.disbursementSignature
      ? {
          disbursedById: loan.disbursementSignature.signedById,
          disbursedByName: loan.disbursementSignature.signedByName,
          disbursedByRole: loan.disbursementSignature.signedByRole,
          disbursedAt: loan.disbursementSignature.signedAt,
          channel: sensitive?.channel || 'bank',
          provider: sensitive?.provider || 'Cooperative Treasury',
          transactionNumber: loan.disbursementSignature.transactionNumber || loan.id,
          signatureHash: loan.disbursementSignature.signatureHash,
        }
      : undefined);

  const shuraAssignedMembers =
    loan.shuraAssignedMembers && loan.shuraAssignedMembers.length > 0
      ? loan.shuraAssignedMembers.map((seat) => ({
          memberId: seat.memberId,
          memberName: seat.memberName,
          memberCode: seat.memberCode,
        }))
      : committeeAccess.shuraMembers.map((seat) => ({
          memberId: seat.memberId,
          memberName: seat.memberName,
          memberCode: seat.memberCode,
        }));

  const payloadWithoutHash: Omit<SignedLoanApplicationDocument, 'documentSha256'> = {
    schemaVersion: '1.0',
    fundName: state.fundConfig.fundName,
    applicationId,
    loanId: loan.id,
    generatedAt,
    status: loan.status,
    applicant: {
      userId: loan.borrowerId,
      name: loan.borrowerName,
      memberCode: loan.borrowerCode,
      ...(applicantUser?.email ? { email: applicantUser.email } : {}),
      ...(profileExtras.mobile ? { mobile: profileExtras.mobile } : {}),
      ...(profileExtras.occupation ? { occupation: profileExtras.occupation } : {}),
      ...(profileExtras.district ? { district: profileExtras.district } : {}),
      ...(profileExtras.signatureUrl ? { signatureUrl: profileExtras.signatureUrl } : {}),
    },
    request: {
      amount: loan.amount,
      currency: state.fundConfig.currency || 'BDT',
      installmentMonths: loan.installmentMonths,
      monthlyInstallment: loan.monthlyInstallment,
      purpose: loan.purpose,
      ...(loan.urgencyLevel ? { urgencyLevel: loan.urgencyLevel } : {}),
      ...(sensitive?.emergencyContext ? { emergencyContext: sensitive.emergencyContext } : {}),
      ...(sensitive?.channel ? { channel: sensitive.channel } : {}),
      ...(sensitive?.provider ? { provider: sensitive.provider } : {}),
      ...(sensitive?.disbursementAccount
        ? { disbursementAccountMasked: maskPayoutAccount(sensitive.disbursementAccount) }
        : {}),
      firstInstallmentDueDate,
      requestedAt: loan.requestedAt,
    },
    eligibilitySnapshot: {
      memberTotalSavings: memberSavings,
      savingsCapPct,
      effectiveMaxLoanAmount: effectiveMax,
      capRule: `min(${savingsCapPct}% of own savings, ${hardCap.toLocaleString('en-US')})`,
      noActiveLoan: Boolean(loan.eligibilitySnapshot?.noActiveLoan ?? true),
      eligible: Boolean(loan.eligibilitySnapshot?.eligible ?? true),
    },
    applicantSignature,
    shuraReviewRound: loan.shuraReviewRound || 1,
    ...(shuraAssignedMembers.length > 0 ? { shuraAssignedMembers } : {}),
    shuraReviews: [...(loan.shuraReviews || [])],
    shuraRequiredSignatures: Math.max(
      SHURA_REQUIRED_SIGNATURES,
      loan.shuraRequiredSignatures || SHURA_REQUIRED_SIGNATURES
    ),
    ...(loan.shuraDeclineSummary ? { shuraDeclineSummary: loan.shuraDeclineSummary } : {}),
    ...(loan.shuraCompletedAt ? { shuraCompletedAt: loan.shuraCompletedAt } : {}),
    ...(loan.installments && loan.installments.length > 0
      ? {
          installments: loan.installments.map((inst) => ({
            installmentNumber: inst.installmentNumber,
            dueDate: inst.dueDate,
            amount: inst.amount,
            paidAmount: inst.paidAmount,
            status: inst.status,
          })),
        }
      : {}),
    ...(loan.accountsDecision ? { accountsDecision: loan.accountsDecision } : {}),
    ...(accountsDisbursement ? { accountsDisbursement } : {}),
  };

  const documentSha256 = computeSha256Hash(payloadWithoutHash);
  return {
    ...payloadWithoutHash,
    documentSha256,
  };
}
