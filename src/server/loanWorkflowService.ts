import bcrypt from 'bcryptjs';
import {
  resolveCommitteeSeatLimits,
  type AccountsDisbursementRecord,
  type CommitteeMemberSeat,
  type CommitteeTerm,
  type FundConfig,
  type FundSourceAllocationBreakdown,
  type FundSourceKey,
  type FundSourcePoolsSummary,
  type QardHasanApplicantSignature,
  type QardHasanRequest,
  type QardHasanSensitiveDetails,
  type QardHasanUrgencyLevel,
  type MonthlyLiquidityPlanSummary,
  type MonthlyPriorityQueueItem,
  type PublicUser,
  type SignedQardHasanApplicationDocument,
  type UserRegistrationDetails,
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
  isSavingOnOrAfterProjectStart,
  isQardHasanOnOrAfterProjectStart,
  resolveProjectStartDate,
} from '../utils/projectDates.ts';
import {
  backfillLegacyQardHasanApplicationIds,
  generateUniqueQardHasanApplicationId,
  normalizeQardHasanApplicantCode,
} from '../utils/loanApplicationId.ts';

export {
  backfillLegacyQardHasanApplicationIds,
  generateUniqueQardHasanApplicationId,
  normalizeQardHasanApplicantCode,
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

export function canUserViewQardHasanDossier(
  state: DatabaseState,
  viewer: Pick<PublicUser, 'id' | 'role' | 'activeSessionRole' | 'sessionRoleLocked'>,
  qardHasan: QardHasanRequest
): boolean {
  if (viewer.role === 'admin' || viewer.id === qardHasan.borrowerId) {
    return true;
  }
  const access = getEffectiveMemberCommitteeAccess(state, viewer);
  if (access.isShuraMember || access.isAccountsMember) {
    return true;
  }
  const signedInShura = (qardHasan.shuraReviews || []).some((r) => r.memberId === viewer.id);
  if (signedInShura) return true;
  if (qardHasan.accountsDisbursement?.disbursedById === viewer.id) return true;
  if (qardHasan.accountsDecision?.decidedById === viewer.id) return true;
  return false;
}

export function normalizeUrgencyLevel(raw?: unknown): QardHasanUrgencyLevel {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'emergency' || val === 'urgent' || val === 'critical') return 'emergency';
  if (val === 'high' || val === 'priority') return 'high';
  return 'normal';
}

export function computeQardHasanPriorityScore(
  urgencyLevel: QardHasanUrgencyLevel,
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
  qardHasanAmount: number;
  requestedSource?: unknown;
  requestedBreakdown?: Partial<FundSourceAllocationBreakdown> | null;
}):
  | {
      ok: true;
      fundingSource: FundSourceKey;
      fundingBreakdown: FundSourceAllocationBreakdown;
    }
  | { ok: false; error: string } {
  const amount = round2(params.qardHasanAmount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'Loan amount must be positive.' };
  }

  const rawSrc = String(params.requestedSource || '').trim().toLowerCase();
  const validSource: FundSourceKey =
    rawSrc === 'monthly_savings' ||
    rawSrc === 'installment_refunds' ||
    rawSrc === 'central_own_fund' ||
    rawSrc === 'mixed'
      ? (rawSrc as FundSourceKey)
      : 'monthly_savings';

  const rb = params.requestedBreakdown;
  const hasExplicitBreakdown =
    rb &&
    (rb.fromMonthlySavings !== undefined ||
      rb.fromInstallmentRefunds !== undefined ||
      rb.fromCentralOwnFund !== undefined);

  let fromMonthlySavings = 0;
  let fromInstallmentRefunds = 0;
  let fromCentralOwnFund = 0;

  if (hasExplicitBreakdown) {
    const mc = Number(rb?.fromMonthlySavings ?? 0);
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
    fromMonthlySavings = round2(mc);
    fromInstallmentRefunds = round2(ir);
    fromCentralOwnFund = round2(cf);
    const total = round2(
      fromMonthlySavings + fromInstallmentRefunds + fromCentralOwnFund
    );
    if (Math.abs(total - amount) > 0.05) {
      return {
        ok: false,
        error: `Fund source breakdown (${total}) must equal the loan amount (${amount}).`,
      };
    }
    const delta = round2(amount - total);
    if (delta !== 0) {
      if (fromMonthlySavings >= fromInstallmentRefunds && fromMonthlySavings >= fromCentralOwnFund) {
        fromMonthlySavings = round2(fromMonthlySavings + delta);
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
    fromMonthlySavings = amount;
  }

  const activeBuckets = [
    fromMonthlySavings > 0 ? 'monthly_savings' : null,
    fromInstallmentRefunds > 0 ? 'installment_refunds' : null,
    fromCentralOwnFund > 0 ? 'central_own_fund' : null,
  ].filter(Boolean) as FundSourceKey[];

  const fundingSource: FundSourceKey =
    activeBuckets.length > 1 ? 'mixed' : activeBuckets[0] || validSource;

  return {
    ok: true,
    fundingSource,
    fundingBreakdown: {
      fromMonthlySavings,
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

  const approvedSavings = state.savings.filter(
    (c) => c.status === 'approved' && isSavingOnOrAfterProjectStart(c, projectStartDate)
  );
  const monthlySavingsInflow = round2(
    approvedSavings.reduce((s, c) => s + c.amount, 0)
  );

  const projectQardHasans = state.qardHasans.filter((l) =>
    isQardHasanOnOrAfterProjectStart(l, projectStartDate)
  );
  const disbursedQardHasans = projectQardHasans.filter(
    (l) => l.status === 'active' || l.status === 'repaid'
  );

  const installmentRefundsInflow = round2(
    disbursedQardHasans.reduce((s, l) => s + (l.totalRepaid || 0), 0)
  );

  let monthlySavingsDisbursed = 0;
  let installmentRefundsDisbursed = 0;
  let centralOwnReserveDisbursed = 0;
  let centralDisbursedOutflow = 0;
  let centralRepaidInflow = 0;
  let p2pRepaidInflow = 0;
  let p2pPendingAckCount = 0;
  let p2pPendingAckAmount = 0;

  for (const qardHasan of disbursedQardHasans) {
    const explicitBreakdown =
      qardHasan.accountsDisbursement?.fundingBreakdown || qardHasan.accountsDecision?.fundingBreakdown;
    const explicitSource =
      qardHasan.accountsDisbursement?.fundingSource || qardHasan.accountsDecision?.fundingSource;

    if (explicitBreakdown) {
      monthlySavingsDisbursed = round2(
        monthlySavingsDisbursed + (explicitBreakdown.fromMonthlySavings || 0)
      );
      installmentRefundsDisbursed = round2(
        installmentRefundsDisbursed + (explicitBreakdown.fromInstallmentRefunds || 0)
      );
      centralOwnReserveDisbursed = round2(
        centralOwnReserveDisbursed + (explicitBreakdown.fromCentralOwnFund || 0)
      );
    } else if (explicitSource === 'installment_refunds') {
      installmentRefundsDisbursed = round2(installmentRefundsDisbursed + qardHasan.amount);
    } else if (explicitSource === 'central_own_fund') {
      centralOwnReserveDisbursed = round2(centralOwnReserveDisbursed + qardHasan.amount);
    } else {
      monthlySavingsDisbursed = round2(monthlySavingsDisbursed + qardHasan.amount);
    }

    const qardHasanChannel =
      qardHasan.accountsDisbursement?.settlementChannel ||
      qardHasan.accountsDecision?.settlementChannel ||
      'central_account';
    if (qardHasanChannel !== 'p2p') {
      centralDisbursedOutflow = round2(centralDisbursedOutflow + qardHasan.amount);
    }

    let instPaidCentral = 0;
    let instPaidP2p = 0;
    for (const inst of qardHasan.installments || []) {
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
    const untaggedDiff = round2(Math.max(0, (qardHasan.totalRepaid || 0) - instTotal));
    centralRepaidInflow = round2(centralRepaidInflow + instPaidCentral + untaggedDiff);
    p2pRepaidInflow = round2(p2pRepaidInflow + instPaidP2p);
  }

  let centralSavingInflow = 0;
  let p2pSavingInflow = 0;
  for (const c of approvedSavings) {
    if (c.settlementChannel === 'p2p') {
      p2pSavingInflow = round2(p2pSavingInflow + c.amount);
    } else {
      centralSavingInflow = round2(centralSavingInflow + c.amount);
    }
  }

  for (const c of state.savings) {
    if (
      c.status === 'awaiting_recipient_ack' &&
      isSavingOnOrAfterProjectStart(c, projectStartDate)
    ) {
      p2pPendingAckCount += 1;
      p2pPendingAckAmount = round2(p2pPendingAckAmount + c.amount);
    }
  }

  const rawMonthlyNet = round2(monthlySavingsInflow - monthlySavingsDisbursed);
  const rawRefundNet = round2(installmentRefundsInflow - installmentRefundsDisbursed);
  const monthlyDeficit = Math.max(0, round2(-rawMonthlyNet));
  const refundDeficit = Math.max(0, round2(-rawRefundNet));
  const monthlySavingsAvailable = round2(Math.max(0, rawMonthlyNet - refundDeficit));
  const installmentRefundsAvailable = round2(Math.max(0, rawRefundNet - monthlyDeficit));
  const centralAccountCashBalance = round2(
    centralSavingInflow + centralRepaidInflow - centralDisbursedOutflow
  );
  const p2pDirectSettledTotal = round2(p2pSavingInflow + p2pRepaidInflow);

  return {
    monthlySavingsInflow,
    monthlySavingsDisbursed,
    monthlySavingsAvailable,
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

  const monthlySavingsCollected = round2(
    state.savings
      .filter(
        (c) =>
          c.status === 'approved' &&
          c.billingMonth === monthKey &&
          isSavingOnOrAfterProjectStart(c, projectStartDate)
      )
      .reduce((sum, c) => sum + c.amount, 0)
  );

  const projectQardHasans = state.qardHasans.filter((l) =>
    isQardHasanOnOrAfterProjectStart(l, projectStartDate)
  );

  let monthlyInstallmentRefundsCollected = 0;
  for (const qardHasan of projectQardHasans) {
    if (qardHasan.status !== 'active' && qardHasan.status !== 'repaid') continue;
    for (const inst of qardHasan.installments || []) {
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
    monthlySavingsCollected + monthlyInstallmentRefundsCollected
  );

  const monthlyDisbursedSoFar = round2(
    projectQardHasans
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

  const queuedQardHasans = projectQardHasans
    .filter(
      (l) =>
        l.status === 'pending_accounts_decision' || l.status === 'approved_pending_disbursement'
    )
    .map((l) => {
      const urgencyLevel = normalizeUrgencyLevel(l.urgencyLevel);
      const priorityScore =
        typeof l.priorityScore === 'number' && Number.isFinite(l.priorityScore)
          ? l.priorityScore
          : computeQardHasanPriorityScore(urgencyLevel, l.requestedAt);
      return { qardHasan: l, urgencyLevel, priorityScore };
    })
    .sort(
      (a, b) =>
        b.priorityScore - a.priorityScore ||
        a.qardHasan.requestedAt.localeCompare(b.qardHasan.requestedAt) ||
        a.qardHasan.id.localeCompare(b.qardHasan.id)
    );

  let runningUsage = 0;
  const priorityQueue: MonthlyPriorityQueueItem[] = queuedQardHasans.map(
    ({ qardHasan, urgencyLevel, priorityScore }) => {
      const nextUsage = round2(runningUsage + qardHasan.amount);
      const fitsInMonthly = nextUsage <= monthlyRemainingCapacity;
      if (fitsInMonthly) {
        runningUsage = nextUsage;
      }
      return {
        qardHasanId: qardHasan.id,
        applicationId: qardHasan.applicationId,
        borrowerId: qardHasan.borrowerId,
        borrowerName: qardHasan.borrowerName,
        borrowerCode: qardHasan.borrowerCode,
        amount: qardHasan.amount,
        urgencyLevel,
        priorityScore,
        requestedAt: qardHasan.requestedAt,
        status: qardHasan.status,
        recommendedAction: fitsInMonthly ? 'allocate_this_month' : 'defer_next_month',
        projectedCumulativeUsage: fitsInMonthly ? runningUsage : nextUsage,
      };
    }
  );

  const queuedApprovedDemand = round2(
    queuedQardHasans.reduce((sum, item) => sum + item.qardHasan.amount, 0)
  );
  const shortfallAmount = round2(Math.max(0, queuedApprovedDemand - monthlyRemainingCapacity));
  const deferredQardHasansCount = projectQardHasans.filter(
    (l) => l.status === 'deferred_next_month'
  ).length;

  return {
    monthKey,
    monthlySavingsCollected,
    monthlyInstallmentRefundsCollected,
    monthlyTotalCollection,
    monthlyDisbursedSoFar,
    monthlyRemainingCapacity,
    queuedApprovedDemand,
    shortfallAmount,
    deferredQardHasansCount,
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
  qardHasanId: string;
  amount: number;
  installmentMonths: number;
  authMethod: 'pin' | 'password';
  signedAt: string;
  signatureImageUrl?: string;
}): QardHasanApplicantSignature {
  const statement = `I, ${params.user.name} (${params.user.memberCode}), attest that this Qard Hasan application (${params.applicationId}) for ${params.amount} across ${params.installmentMonths} months is truthful and verified via my ${params.authMethod === 'pin' ? '4-digit Mobile PIN' : 'account password'}.`;
  return {
    signedById: params.user.id,
    signedByName: params.user.name,
    signedByCode: params.user.memberCode,
    authMethod: params.authMethod,
    signedAt: params.signedAt,
    statement,
    signatureHash: computeSha256Hash({
      kind: 'qard_hasan_applicant_signature',
      applicationId: params.applicationId,
      qardHasanId: params.qardHasanId,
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

export function getShuraRequiredSignatures(
  config?: Pick<FundConfig, 'committeeSeatLimits'> | null
): number {
  return resolveCommitteeSeatLimits(config).shura;
}

export function countShuraApprovalsInRound(
  qardHasan: Pick<QardHasanRequest, 'shuraReviews' | 'shuraReviewRound'>
): { round: number; approveCount: number; hasDecline: boolean } {
  const round = qardHasan.shuraReviewRound || 1;
  const reviews = Array.isArray(qardHasan.shuraReviews) ? qardHasan.shuraReviews : [];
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
  qardHasan: Pick<
    QardHasanRequest,
    'status' | 'shuraReviews' | 'shuraReviewRound' | 'shuraRequiredSignatures' | 'shuraDeclineSummary'
  >
): boolean {
  if (qardHasan.status === 'shura_declined' || qardHasan.shuraDeclineSummary) return false;
  const postShuraStatuses: QardHasanRequest['status'][] = [
    'approved_pending_disbursement',
    'pending_accounts_decision',
    'deferred_next_month',
    'active',
    'repaid',
  ];
  if (!postShuraStatuses.includes(qardHasan.status)) return false;
  const required = Math.max(1, qardHasan.shuraRequiredSignatures || SHURA_REQUIRED_SIGNATURES);
  const { approveCount, hasDecline } = countShuraApprovalsInRound(qardHasan);
  return !hasDecline && approveCount >= required;
}

export function redactShuraDeclineSummary(
  summary?: QardHasanRequest['shuraDeclineSummary']
): QardHasanRequest['shuraDeclineSummary'] {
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
  reviews?: QardHasanRequest['shuraReviews'];
  round: number;
  viewerId: string;
  revealApprovedIdentities: boolean;
}): NonNullable<QardHasanRequest['shuraReviews']> {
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

export function sanitizeSignedQardHasanDocumentForViewer(
  doc: SignedQardHasanApplicationDocument,
  qardHasan: QardHasanRequest,
  viewerId: string
): SignedQardHasanApplicationDocument {
  const round = doc.shuraReviewRound || qardHasan.shuraReviewRound || 1;
  const finalApproved = isShuraRoundFinalApproved(qardHasan);
  const rawReviews =
    Array.isArray(qardHasan.shuraReviews) && qardHasan.shuraReviews.length > 0
      ? qardHasan.shuraReviews
      : doc.shuraReviews || [];
  const roundCount = rawReviews.filter((r) => (r.round || 1) === round).length;
  const sanitizedReviews = sanitizeShuraReviewsForViewer({
    reviews: rawReviews,
    round,
    viewerId,
    revealApprovedIdentities: finalApproved,
  });
  const sanitizedDecline = redactShuraDeclineSummary(
    qardHasan.shuraDeclineSummary || doc.shuraDeclineSummary
  );

  return {
    ...doc,
    status: qardHasan.status,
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

export function buildSignedQardHasanApplicationJson(params: {
  state: DatabaseState;
  qardHasan: QardHasanRequest;
  sensitiveNotes?: QardHasanSensitiveDetails;
  nowIso?: string;
}): SignedQardHasanApplicationDocument {
  const { state, qardHasan } = params;
  const generatedAt = params.nowIso || new Date().toISOString();
  const applicantUser = state.users.find((u) => u.id === qardHasan.borrowerId);
  const profileExtras = extractApplicantProfileForDossier(applicantUser);
  const committeeAccess = getMemberCommitteeAccess(state, qardHasan.borrowerId);

  let sensitive = params.sensitiveNotes;
  if (!sensitive && qardHasan.encryptedSensitiveNotes) {
    try {
      sensitive = decryptSensitiveObject<QardHasanSensitiveDetails>(qardHasan.encryptedSensitiveNotes);
    } catch {
      sensitive = undefined;
    }
  }

  const savingsCapPct =
    typeof state.fundConfig.qardHasanSavingsCapPct === 'number' && state.fundConfig.qardHasanSavingsCapPct > 0
      ? state.fundConfig.qardHasanSavingsCapPct
      : 75;
  const hardCap = Math.min(state.fundConfig.maxQardHasanAmount || 50000, 50000);
  const memberSavings = qardHasan.eligibilitySnapshot?.memberTotalSavings ?? 0;
  const effectiveMax =
    qardHasan.eligibilitySnapshot?.effectiveMaxQardHasanAmount ??
    Math.min(Math.floor((memberSavings * savingsCapPct) / 100), hardCap);

  const firstInstallmentDueDate =
    qardHasan.installments?.[0]?.dueDate ||
    computeInstallmentDueDate(
      qardHasan.disbursedAt || qardHasan.requestedAt,
      1,
      state.fundConfig.monthlyDueDay ?? 10
    );

  const applicationId = qardHasan.applicationId || qardHasan.id;
  const applicantSignature: QardHasanApplicantSignature = qardHasan.applicantSignature || {
    signedById: qardHasan.borrowerId,
    signedByName: qardHasan.borrowerName,
    signedByCode: qardHasan.borrowerCode,
    authMethod: 'password',
    signedAt: qardHasan.requestedAt,
    statement: `Attested by ${qardHasan.borrowerName} (${qardHasan.borrowerCode}) for application ${applicationId}.`,
    signatureHash: qardHasan.entryHash,
    ...(profileExtras.signatureUrl ? { signatureImageUrl: profileExtras.signatureUrl } : {}),
  };

  const accountsDisbursement: AccountsDisbursementRecord | undefined =
    qardHasan.accountsDisbursement ||
    (qardHasan.disbursementSignature
      ? {
          disbursedById: qardHasan.disbursementSignature.signedById,
          disbursedByName: qardHasan.disbursementSignature.signedByName,
          disbursedByRole: qardHasan.disbursementSignature.signedByRole,
          disbursedAt: qardHasan.disbursementSignature.signedAt,
          channel: sensitive?.channel || 'bank',
          provider: sensitive?.provider || 'Cooperative Treasury',
          transactionNumber: qardHasan.disbursementSignature.transactionNumber || qardHasan.id,
          signatureHash: qardHasan.disbursementSignature.signatureHash,
        }
      : undefined);

  const shuraAssignedMembers =
    qardHasan.shuraAssignedMembers && qardHasan.shuraAssignedMembers.length > 0
      ? qardHasan.shuraAssignedMembers.map((seat) => ({
          memberId: seat.memberId,
          memberName: seat.memberName,
          memberCode: seat.memberCode,
        }))
      : committeeAccess.shuraMembers.map((seat) => ({
          memberId: seat.memberId,
          memberName: seat.memberName,
          memberCode: seat.memberCode,
        }));

  const payloadWithoutHash: Omit<SignedQardHasanApplicationDocument, 'documentSha256'> = {
    schemaVersion: '1.0',
    fundName: state.fundConfig.fundName,
    applicationId,
    qardHasanId: qardHasan.id,
    generatedAt,
    status: qardHasan.status,
    applicant: {
      userId: qardHasan.borrowerId,
      name: qardHasan.borrowerName,
      memberCode: qardHasan.borrowerCode,
      ...(applicantUser?.email ? { email: applicantUser.email } : {}),
      ...(profileExtras.mobile ? { mobile: profileExtras.mobile } : {}),
      ...(profileExtras.occupation ? { occupation: profileExtras.occupation } : {}),
      ...(profileExtras.district ? { district: profileExtras.district } : {}),
      ...(profileExtras.signatureUrl ? { signatureUrl: profileExtras.signatureUrl } : {}),
    },
    request: {
      amount: qardHasan.amount,
      currency: state.fundConfig.currency || 'BDT',
      installmentMonths: qardHasan.installmentMonths,
      monthlyInstallment: qardHasan.monthlyInstallment,
      purpose: qardHasan.purpose,
      ...(qardHasan.urgencyLevel ? { urgencyLevel: qardHasan.urgencyLevel } : {}),
      ...(sensitive?.emergencyContext ? { emergencyContext: sensitive.emergencyContext } : {}),
      ...(sensitive?.channel ? { channel: sensitive.channel } : {}),
      ...(sensitive?.provider ? { provider: sensitive.provider } : {}),
      ...(sensitive?.disbursementAccount
        ? { disbursementAccountMasked: maskPayoutAccount(sensitive.disbursementAccount) }
        : {}),
      firstInstallmentDueDate,
      requestedAt: qardHasan.requestedAt,
    },
    eligibilitySnapshot: {
      memberTotalSavings: memberSavings,
      savingsCapPct,
      effectiveMaxQardHasanAmount: effectiveMax,
      capRule: `min(${savingsCapPct}% of own savings, ${hardCap.toLocaleString('en-US')})`,
      noActiveQardHasan: Boolean(qardHasan.eligibilitySnapshot?.noActiveQardHasan ?? true),
      eligible: Boolean(qardHasan.eligibilitySnapshot?.eligible ?? true),
    },
    applicantSignature,
    shuraReviewRound: qardHasan.shuraReviewRound || 1,
    ...(shuraAssignedMembers.length > 0 ? { shuraAssignedMembers } : {}),
    shuraReviews: [...(qardHasan.shuraReviews || [])],
    shuraRequiredSignatures: Math.max(
      1,
      qardHasan.shuraRequiredSignatures || getShuraRequiredSignatures(state.fundConfig)
    ),
    ...(qardHasan.shuraDeclineSummary ? { shuraDeclineSummary: qardHasan.shuraDeclineSummary } : {}),
    ...(qardHasan.shuraCompletedAt ? { shuraCompletedAt: qardHasan.shuraCompletedAt } : {}),
    ...(qardHasan.installments && qardHasan.installments.length > 0
      ? {
          installments: qardHasan.installments.map((inst) => ({
            installmentNumber: inst.installmentNumber,
            dueDate: inst.dueDate,
            amount: inst.amount,
            paidAmount: inst.paidAmount,
            status: inst.status,
          })),
        }
      : {}),
    ...(qardHasan.accountsDecision ? { accountsDecision: qardHasan.accountsDecision } : {}),
    ...(accountsDisbursement ? { accountsDisbursement } : {}),
  };

  const documentSha256 = computeSha256Hash(payloadWithoutHash);
  return {
    ...payloadWithoutHash,
    documentSha256,
  };
}
