import { describe, expect, it } from 'vitest';
import {
  appendAuditLog,
  applyOverdueChecksToState,
  buildDashboardOverview,
  buildGoogleSheetsBlueprint,
  buildMemberPublicProfile,
  buildMemberSummaries,
  buildMonthlySheetData,
  computeRequiredApprovals,
  evaluateQardHasanEligibility,
  extractGoogleSpreadsheetId,
  hydrateQardHasanForViewer,
  hydrateProfileChangeRequestsForViewer,
  validateAndNormalizeNominees,
} from '../src/server/cooperativeService.ts';
import {
  buildDigitalAgreementRecord,
  decryptActivationOtpForEmailDelivery,
  decryptAdminActivationView,
  generateNextAmanahMemberId,
  generateUniqueSixDigitOtp,
  issueMemberActivationInState,
  verifyMemberActivationInState,
} from '../src/server/activationService.ts';
import {
  computeSha256Hash,
  decryptSensitiveObject,
  encryptSensitiveObject,
} from '../src/server/crypto.ts';
import type { DatabaseState } from '../src/server/database.ts';
import jwt from 'jsonwebtoken';
import {
  clearAuthCookie,
  computeTokenRevocationId,
  extractSessionToken,
  extractSessionTokenCandidates,
  getJwtSecret,
  isHttpsRequest,
  requireAuth,
  revokeRequestSessions,
  sanitizeUser,
  setAuthCookie,
  signActivationChallengeToken,
  signAuthToken,
  verifyActivationChallengeToken,
  verifySessionTokenToUser,
} from '../src/server/auth.ts';
import { findRevokedTokenIds } from '../src/server/database.ts';
import {
  isValidFourDigitPin,
  registerDeviceOnUser,
  revokeDeviceOnUser,
  verifyRegisteredDevicePinLogin,
} from '../src/server/deviceAuthService.ts';
import {
  buildImageKitAuthHeader,
  buildImageKitTargetFolder,
  buildSemanticFileName,
  getImageKitConfig,
  uploadToImageKit,
  validateAndDecodeUpload,
} from '../src/server/mediaStorageService.ts';
import {
  buildOtpAuthUri,
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode,
} from '../src/server/totp.ts';
import {
  buildEmailTemplatePreview,
  buildMemberActivationCodesEmailPayload,
  buildMembershipActivatedConfirmationEmailPayload,
  buildTransactionSummaryEmailPayload,
  formatSmtpErrorMessage,
  isFatalSmtpError,
  isSmtpAuthError,
  isSmtpConfigured,
  normalizeSmtpPass,
  resetSmtpAuthCooldown,
  sendRegistrationApprovedEmail,
  sendRegistrationPendingAdminEmail,
} from '../src/server/emailService.ts';
import {
  computeEmailQueueStats,
  computeRetryBackoffMs,
  enqueueEmailFailureInState,
  markQueueItemRetryFailedInState,
  markQueueItemSuccessInState,
  sanitizeQueueItemForMonitor,
  scheduleManualRetryInState,
} from '../src/server/emailQueueService.ts';
import {
  buildMonthlyFundSummaryData,
  generateMonthlyFundSummaryPdfBuffer,
  getPreviousMonthKey,
  isMonthlyPdfScheduleDue,
} from '../src/server/monthlyReportService.ts';
import {
  callGroqJson,
  extractJsonObjectFromText,
  getGroqModel,
  DEFAULT_GROQ_MODEL,
} from '../src/server/textRewriteService.ts';
import {
  EMAIL_TEMPLATE_KEYS,
  mergeEmailTemplateCollections,
  resolveEmailTemplate,
  sanitizeEmailHeaderColor,
} from '../src/utils/emailTemplates.ts';
import { BANK_PROVIDERS } from '../src/utils/format.ts';
import { sortFaqItems } from '../src/utils/faqDefaults.ts';
import {
  areBdAddressesEqual,
  extractBdDistrict,
  hydrateStructuredBdAddress,
} from '../src/utils/bangladeshLocations.ts';
import {
  buildProfileDiffEntries,
  formatProfileChangeEntries,
} from '../src/utils/profileChanges.ts';
import {
  api,
  clearClientSessionToken,
  getClientSessionToken,
  SESSION_TOKEN_STORAGE_KEY,
  setClientSessionToken,
  syncClientSessionTokenFromStorage,
} from '../src/utils/api.ts';
import type { QardHasanRequest, PublicUser } from '../src/types/cooperative.ts';

function makeBaseState(): DatabaseState {
  const nowYear = new Date().getUTCFullYear();
  return {
    users: [
      {
        id: 'u-1',
        name: 'Amina Rahman',
        email: 'amina@amanahcoop.org',
        passwordHash: 'hash1',
        role: 'admin',
        memberCode: 'AC-001',
        status: 'active',
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'u-2',
        name: 'Bilal Hasan',
        email: 'bilal@amanahcoop.org',
        passwordHash: 'hash2',
        role: 'member',
        memberCode: 'AC-002',
        status: 'active',
        joinedAt: '2026-01-05T00:00:00.000Z',
      },
      {
        id: 'u-3',
        name: 'Fatima Zahra',
        email: 'fatima@amanahcoop.org',
        passwordHash: 'hash3',
        role: 'member',
        memberCode: 'AC-003',
        status: 'active',
        joinedAt: '2026-01-10T00:00:00.000Z',
      },
      {
        id: 'u-pending',
        name: 'Pending User',
        email: 'pending@amanahcoop.org',
        passwordHash: 'hash4',
        role: 'member',
        memberCode: 'AC-004',
        status: 'pending_approval',
        joinedAt: '2026-02-01T00:00:00.000Z',
      },
    ],
    fundConfig: {
      id: 'default-config',
      fundName: 'Amanah',
      currency: 'BDT',
      monthlySavingAmount: 5000,
      maxQardHasanAmount: 75000,
      maxInstallmentMonths: 12,
      voteThresholdNumerator: 2,
      voteThresholdDenominator: 3,
      maturityDate: `${nowYear + 2}-12-31`,
      halalInvestmentThesis: 'Halal asset-backed ventures post maturity.',
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'Amina Rahman',
    },
    savings: [
      {
        id: 'c-1',
        userId: 'u-1',
        memberName: 'Amina Rahman',
        memberCode: 'AC-001',
        billingMonth: `${nowYear}-01`,
        amount: 10000,
        channel: 'bank',
        providerName: 'Islami Bank',
        maskedReference: '••••1234',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'TRX1234', senderAccount: '00112233' }),
        status: 'approved',
        submittedAt: '2026-01-15T10:00:00.000Z',
        entryHash: 'hash-c1',
      },
      {
        id: 'c-2',
        userId: 'u-2',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        billingMonth: `${nowYear}-01`,
        amount: 5000,
        channel: 'mfs',
        providerName: 'bKash',
        maskedReference: '••••5678',
        encryptedDetails: encryptSensitiveObject({ referenceId: 'BK5678', senderAccount: '01700005678' }),
        status: 'approved',
        submittedAt: '2026-01-16T10:00:00.000Z',
        entryHash: 'hash-c2',
      },
    ],
    qardHasans: [],
    halalProjects: [
      {
        id: 'proj-1',
        title: 'Solar Irrigation',
        sector: 'Clean Energy',
        shariahStructure: 'Musharakah',
        targetAllocation: 50000,
        projectedAnnualReturn: '12%',
        riskTier: 'Balanced',
        shariahScholarNote: 'Asset-backed lease.',
        proposedBy: 'Amina Rahman',
        createdAt: '2026-01-20T00:00:00.000Z',
        status: 'active_post_maturity',
        votingStatus: 'approved',
        votes: [],
        requiredApprovals: 2,
        totalEligibleVoters: 3,
        distributions: [
          {
            id: 'dist-1',
            periodLabel: 'FY26 Q1',
            realizedProfit: 3000,
            coopSharePct: 100,
            distributablePool: 3000,
            distributedAt: '2026-03-01T00:00:00.000Z',
            distributedBy: 'Amina Rahman',
            allocations: [
              {
                userId: 'u-1',
                memberName: 'Amina Rahman',
                memberCode: 'AC-001',
                savingWeightPct: 66.67,
                payoutAmount: 2000,
              },
              {
                userId: 'u-2',
                memberName: 'Bilal Hasan',
                memberCode: 'AC-002',
                savingWeightPct: 33.33,
                payoutAmount: 1000,
              },
            ],
          },
        ],
      },
    ],
    emailNotifications: [],
    auditLogs: [],
    decisionPolls: [],
    meetings: [],
    profileChangeRequests: [],
  };
}

describe('AES-256-GCM cryptography & SHA-256 integrity', () => {
  it('encrypts and decrypts sensitive objects accurately', () => {
    const secretPayload = { referenceId: 'IBBL-998877', senderAccount: '01711223344', notes: 'Advance' };
    const envelope = encryptSensitiveObject(secretPayload);
    expect(envelope.keyVersion).toBe('aes-256-gcm-v1');
    expect(envelope.ciphertext).not.toContain('IBBL-998877');
    const decrypted = decryptSensitiveObject<typeof secretPayload>(envelope);
    expect(decrypted).toEqual(secretPayload);
  });

  it('produces deterministic SHA-256 hashes for identical structures', () => {
    const h1 = computeSha256Hash({ id: 'qard-hasan-1', amount: 15000 });
    const h2 = computeSha256Hash({ id: 'qard-hasan-1', amount: 15000 });
    const h3 = computeSha256Hash({ id: 'qard-hasan-1', amount: 15001 });
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});

describe('TOTP Two-Factor Authentication helpers', () => {
  it('generates valid Base32 secrets, otpauth URIs, and verifies 6-digit codes', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    const uri = buildOtpAuthUri({ secret, accountEmail: 'admin@amanahcoop.org' });
    expect(uri).toContain('otpauth://totp/');
    expect(uri).toContain(secret);

    const nowMs = 1_760_000_000_000;
    const code = generateTotpCode(secret, nowMs);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code, nowMs)).toBe(true);
    expect(verifyTotpCode(secret, code, nowMs + 30_000)).toBe(true);
    expect(verifyTotpCode(secret, '000000', nowMs + 600_000)).toBe(false);
  });
});

describe('Cooperative accounting, 2/3 quorum & vote anonymization', () => {
  it('computes 2/3 supermajority quorum strictly from active members', () => {
    const state = makeBaseState();
    const { activeVoters, requiredApprovals } = computeRequiredApprovals(state);
    expect(activeVoters).toBe(2); // excludes admin-only u-1 and pending_approval u-pending
    expect(requiredApprovals).toBe(2); // ceil(2 * 2 / 3) = 2
  });

  it('computes Central Fund Balance and Personal Profit Distribution accurately', () => {
    const state = makeBaseState();
    const qardHasan: QardHasanRequest = {
      id: 'qard-hasan-1',
      borrowerId: 'u-2',
      borrowerName: 'Bilal Hasan',
      borrowerCode: 'AC-002',
      amount: 6000,
      installmentMonths: 3,
      monthlyInstallment: 2000,
      purpose: 'Medical expense',
      encryptedSensitiveNotes: encryptSensitiveObject({
        emergencyContext: 'Clinic bill',
        disbursementAccount: '01700005678',
        channel: 'mfs',
        provider: 'bKash',
      }),
      status: 'active',
      eligibilitySnapshot: evaluateQardHasanEligibility(state, 'u-2'),
      votes: [],
      requiredApprovals: 2,
      totalEligibleVoters: 3,
      installments: [
        { installmentNumber: 1, dueDate: '2026-02-15', amount: 2000, paidAmount: 2000, status: 'paid' },
        { installmentNumber: 2, dueDate: '2026-03-15', amount: 2000, paidAmount: 0, status: 'scheduled' },
        { installmentNumber: 3, dueDate: '2026-04-15', amount: 2000, paidAmount: 0, status: 'scheduled' },
      ],
      totalRepaid: 2000,
      remainingBalance: 4000,
      requestedAt: '2026-01-20T00:00:00.000Z',
      entryHash: 'hash-l1',
    };
    state.qardHasans.push(qardHasan);

    const viewerBilal: PublicUser = {
      id: 'u-2',
      name: 'Bilal Hasan',
      email: 'bilal@amanahcoop.org',
      role: 'member',
      memberCode: 'AC-002',
      status: 'active',
      joinedAt: '2026-01-05T00:00:00.000Z',
    };

    const overview = buildDashboardOverview(state, viewerBilal);
    // + 15000 approved contributions - 6000 approved loan + 2000 repaid = 11000
    expect(overview.treasury.centralBalance).toBe(11000);
    expect(overview.personal.totalProfitDistributed).toBe(1000);
  });

  it('anonymizes other voters while keeping self ballot identifiable', () => {
    const state = makeBaseState();
    const qardHasan: QardHasanRequest = {
      id: 'qard-hasan-anon',
      borrowerId: 'u-3',
      borrowerName: 'Fatima Zahra',
      borrowerCode: 'AC-003',
      amount: 3000,
      installmentMonths: 3,
      monthlyInstallment: 1000,
      purpose: 'Tuition',
      encryptedSensitiveNotes: encryptSensitiveObject({
        emergencyContext: 'Semester fee',
        disbursementAccount: '01800001111',
        channel: 'mfs',
        provider: 'Nagad',
      }),
      status: 'pending_vote',
      eligibilitySnapshot: evaluateQardHasanEligibility(state, 'u-3'),
      votes: [
        {
          voterId: 'u-1',
          voterName: 'Amina Rahman',
          voterRole: 'admin',
          decision: 'approve',
          castAt: '2026-02-01T00:00:00.000Z',
          signatureHash: 'sig-aaaa1111bbbb2222',
        },
        {
          voterId: 'u-2',
          voterName: 'Bilal Hasan',
          voterRole: 'member',
          decision: 'approve',
          castAt: '2026-02-01T01:00:00.000Z',
          signatureHash: 'sig-cccc3333dddd4444',
        },
      ],
      requiredApprovals: 2,
      totalEligibleVoters: 3,
      installments: [],
      totalRepaid: 0,
      remainingBalance: 3000,
      requestedAt: '2026-02-01T00:00:00.000Z',
      entryHash: 'hash-la',
    };

    const viewerAdmin: PublicUser = {
      id: 'u-1',
      name: 'Amina Rahman',
      email: 'amina@amanahcoop.org',
      role: 'admin',
      memberCode: 'AC-001',
      status: 'active',
      joinedAt: '2026-01-01T00:00:00.000Z',
    };
    const viewerBilal: PublicUser = {
      id: 'u-2',
      name: 'Bilal Hasan',
      email: 'bilal@amanahcoop.org',
      role: 'member',
      memberCode: 'AC-002',
      status: 'active',
      joinedAt: '2026-01-05T00:00:00.000Z',
    };
    const viewerFatima: PublicUser = {
      id: 'u-3',
      name: 'Fatima Zahra',
      email: 'fatima@amanahcoop.org',
      role: 'member',
      memberCode: 'AC-003',
      status: 'active',
      joinedAt: '2026-01-10T00:00:00.000Z',
    };

    // Unrevealed ongoing vote: Admin gets full adminVoteLedger + tallies
    const hydratedAdmin = hydrateQardHasanForViewer(qardHasan, viewerAdmin);
    expect(hydratedAdmin.adminVoteLedger).toHaveLength(2);
    expect(hydratedAdmin.approveCount).toBe(2);
    expect(hydratedAdmin.totalVotesCast).toBe(2);

    // Unrevealed ongoing vote: Regular member only sees own ballot + totalVotesCast, NOT live tallies or others' votes
    const hydratedMember = hydrateQardHasanForViewer(qardHasan, viewerBilal);
    expect(hydratedMember.adminVoteLedger).toBeUndefined();
    expect(hydratedMember.approveCount).toBeUndefined();
    expect(hydratedMember.rejectCount).toBeUndefined();
    expect(hydratedMember.totalVotesCast).toBe(2);
    expect(hydratedMember.votes).toHaveLength(1);
    expect(hydratedMember.votes[0].isSelf).toBe(true);
    expect(hydratedMember.votes[0].voterId).toBe('u-2');

    const hydratedNonVoter = hydrateQardHasanForViewer(qardHasan, viewerFatima);
    expect(hydratedNonVoter.votes).toHaveLength(0);
    expect(hydratedNonVoter.approveCount).toBeUndefined();
  });

  it('excludes un-disbursed loans from fund balance and excludes Admin from contribution/loan rules', () => {
    const state = makeBaseState();
    state.qardHasans.push({
      id: 'qard-hasan-pending-disb',
      borrowerId: 'u-2',
      borrowerName: 'Bilal Hasan',
      borrowerCode: 'AC-002',
      amount: 4000,
      installmentMonths: 2,
      monthlyInstallment: 2000,
      purpose: 'Pending disbursement test',
      encryptedSensitiveNotes: encryptSensitiveObject({
        emergencyContext: 'Test',
        disbursementAccount: '01700005678',
        channel: 'mfs',
        provider: 'bKash',
      }),
      status: 'approved_pending_disbursement',
      eligibilitySnapshot: evaluateQardHasanEligibility(state, 'u-2'),
      votes: [],
      requiredApprovals: 2,
      totalEligibleVoters: 2,
      installments: [],
      totalRepaid: 0,
      remainingBalance: 4000,
      requestedAt: '2026-02-01T00:00:00.000Z',
      entryHash: 'hash-lpd',
    });

    const viewerBilal: PublicUser = {
      id: 'u-2',
      name: 'Bilal Hasan',
      email: 'bilal@amanahcoop.org',
      role: 'member',
      memberCode: 'AC-002',
      status: 'active',
      joinedAt: '2026-01-05T00:00:00.000Z',
    };
    const overview = buildDashboardOverview(state, viewerBilal);
    // Un-disbursed approved_pending_disbursement loan must NOT deduct from centralBalance
    expect(overview.treasury.centralBalance).toBe(15000);
    expect(overview.treasury.currentBalance).toBe(15000);
    // Admin u-1 is excluded from contributingMembersCount (only u-2 and u-3 contribute)
    expect(overview.treasury.savingMembersCount).toBe(2);
    expect(overview.treasury.thisMonthClearanceTotalMembers).toBe(2);
    expect(overview.treasury.thisMonthSavingTarget).toBe(10000);
    // Admin is ineligible to borrow Qard Hasan
    const adminElig = evaluateQardHasanEligibility(state, 'u-1');
    expect(adminElig.eligible).toBe(false);
  });

  it('allows any number of loans over a year when prior loans are repaid and eligibility holds', () => {
    const state = makeBaseState();
    const currentYear = new Date().getUTCFullYear();
    for (let i = 1; i <= 4; i++) {
      state.qardHasans.push({
        id: `qard-hasan-repaid-${i}`,
        borrowerId: 'u-2',
        borrowerName: 'Bilal Hasan',
        borrowerCode: 'AC-002',
        amount: 2000,
        installmentMonths: 1,
        monthlyInstallment: 2000,
        purpose: `Repaid emergency loan #${i}`,
        encryptedSensitiveNotes: encryptSensitiveObject({
          emergencyContext: 'Settled',
          disbursementAccount: '01700005678',
          channel: 'mfs',
          provider: 'bKash',
        }),
        status: 'repaid',
        eligibilitySnapshot: {
          noActiveQardHasan: true,
          noOverdueInstallments: true,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        votes: [],
        requiredApprovals: 2,
        totalEligibleVoters: 2,
        installments: [
          {
            installmentNumber: 1,
            dueDate: `${currentYear}-0${i}-10`,
            amount: 2000,
            paidAmount: 2000,
            status: 'paid',
            paidAt: `${currentYear}-0${i}-09T10:00:00.000Z`,
          },
        ],
        totalRepaid: 2000,
        remainingBalance: 0,
        requestedAt: `${currentYear}-0${i}-01T00:00:00.000Z`,
        disbursedAt: `${currentYear}-0${i}-02T00:00:00.000Z`,
        entryHash: `hash-repaid-${i}`,
      });
    }
    const elig = evaluateQardHasanEligibility(state, 'u-2', new Date(`${currentYear}-06-15T00:00:00.000Z`));
    expect(elig.eligible).toBe(true);
    expect(elig.noActiveQardHasan).toBe(true);
    expect(elig.noOverdueInstallments).toBe(true);
  });
});

describe('Overdue detection scheduler & loan eligibility blocking', () => {
  it('marks past-due scheduled installments overdue once and blocks new loans', () => {
    const state = makeBaseState();
    const pastDate = '2025-01-10';
    state.qardHasans.push({
      id: 'qard-hasan-past',
      borrowerId: 'u-3',
      borrowerName: 'Fatima Zahra',
      borrowerCode: 'AC-003',
      amount: 4000,
      installmentMonths: 2,
      monthlyInstallment: 2000,
      purpose: 'Equipment',
      encryptedSensitiveNotes: encryptSensitiveObject({
        emergencyContext: 'Repair',
        disbursementAccount: '01900001234',
        channel: 'bank',
        provider: 'DBBL',
      }),
      status: 'active',
      eligibilitySnapshot: evaluateQardHasanEligibility(state, 'u-3'),
      votes: [],
      requiredApprovals: 2,
      totalEligibleVoters: 3,
      installments: [
        { installmentNumber: 1, dueDate: pastDate, amount: 2000, paidAmount: 0, status: 'scheduled' },
        { installmentNumber: 2, dueDate: '2099-01-10', amount: 2000, paidAmount: 0, status: 'scheduled' },
      ],
      totalRepaid: 0,
      remainingBalance: 4000,
      requestedAt: '2024-12-01T00:00:00.000Z',
      entryHash: 'hash-lp',
    });

    const firstRun = applyOverdueChecksToState(state, new Date('2026-05-01T12:00:00.000Z'));
    expect(firstRun.changed).toBe(true);
    expect(firstRun.newlyOverdue).toHaveLength(1);
    expect(state.qardHasans[0].installments[0].status).toBe('overdue');
    expect(state.emailNotifications).toHaveLength(1);

    // Second pass should not duplicate notifications
    const secondRun = applyOverdueChecksToState(state, new Date('2026-05-02T12:00:00.000Z'));
    expect(secondRun.changed).toBe(false);
    expect(state.emailNotifications).toHaveLength(1);

    const elig = evaluateQardHasanEligibility(state, 'u-3');
    expect(elig.noOverdueInstallments).toBe(false);
    expect(elig.overdueCount).toBe(1);
    expect(elig.eligible).toBe(false);
  });
});

describe('System Audit Logs immutability & hash chaining', () => {
  it('appends timestamped, AES-256-GCM encrypted, SHA-256 hash-chained administrative actions', () => {
    const state = makeBaseState();
    const adminUser: PublicUser = {
      id: 'u-1',
      name: 'Amina Rahman',
      email: 'amina@amanahcoop.org',
      role: 'admin',
      memberCode: 'AC-001',
      status: 'active',
      joinedAt: '2026-01-01T00:00:00.000Z',
    };

    appendAuditLog(state, {
      actor: adminUser,
      action: 'MEMBER_SIGNUP_APPROVED',
      resourceType: 'auth',
      resourceId: 'u-pending',
      summary: 'Amina Rahman approved Pending User (AC-004)',
      payload: {
        targetUserId: 'u-pending',
        changes: { status: { from: 'pending_approval', to: 'active' } },
      },
    });

    appendAuditLog(state, {
      actor: adminUser,
      action: 'FUND_POLICY_UPDATED',
      resourceType: 'config',
      resourceId: 'default-config',
      summary: 'Amina Rahman updated cooperative policy',
      payload: {
        changes: { maxQardHasanAmount: { from: 50000, to: 60000 } },
      },
    });

    expect(state.auditLogs).toHaveLength(2);
    const [latest, older] = state.auditLogs;
    expect(latest.prevHash).toBe(older.entryHash);
    expect(latest.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const decryptedLatest = decryptSensitiveObject<Record<string, unknown>>(latest.encryptedPayload);
    const recomputedHash = computeSha256Hash({
      id: latest.id,
      timestamp: latest.timestamp,
      actorId: latest.actorId,
      action: latest.action,
      resourceId: latest.resourceId,
      prevHash: latest.prevHash,
      payload: decryptedLatest,
    });
    expect(recomputedHash).toBe(latest.entryHash);
  });
});

describe('Member public profile builder', () => {
  it('returns about info and fund summary while protecting sensitive KYC fields and pending accounts', () => {
    const state = makeBaseState();
    const bilal = state.users.find((u) => u.id === 'u-2')!;
    bilal.encryptedRegistrationDetails = encryptSensitiveObject({
      mobile: '+8801700005678',
      occupation: 'Software Engineer',
      companyOrganization: 'Amanah Tech',
      presentAddress: 'Dhaka, Bangladesh',
      referenceMemberName: 'Amina Rahman',
      nid: '1999123456789',
      dateOfBirth: '1999-01-01',
      permanentAddress: 'Secret Village Address',
      photoUrl: '',
    });

    state.qardHasans.push({
      id: 'qard-hasan-profile-1',
      borrowerId: 'u-2',
      borrowerName: 'Bilal Hasan',
      borrowerCode: 'AC-002',
      amount: 6000,
      installmentMonths: 3,
      monthlyInstallment: 2000,
      purpose: 'Medical support',
      encryptedSensitiveNotes: encryptSensitiveObject({
        emergencyContext: 'Clinic bill',
        disbursementAccount: '01700005678',
        channel: 'mfs',
        provider: 'bKash',
      }),
      status: 'active',
      eligibilitySnapshot: evaluateQardHasanEligibility(state, 'u-2'),
      votes: [],
      requiredApprovals: 2,
      totalEligibleVoters: 3,
      installments: [
        { installmentNumber: 1, dueDate: '2026-02-15', amount: 2000, paidAmount: 2000, status: 'paid' },
        { installmentNumber: 2, dueDate: '2026-03-15', amount: 2000, paidAmount: 0, status: 'scheduled' },
        { installmentNumber: 3, dueDate: '2026-04-15', amount: 2000, paidAmount: 0, status: 'scheduled' },
      ],
      totalRepaid: 2000,
      remainingBalance: 4000,
      requestedAt: '2026-01-20T00:00:00.000Z',
      entryHash: 'hash-lp1',
    });

    const viewerFatima: PublicUser = {
      id: 'u-3',
      name: 'Fatima Zahra',
      email: 'fatima@amanahcoop.org',
      role: 'member',
      memberCode: 'AC-003',
      status: 'active',
      joinedAt: '2026-01-10T00:00:00.000Z',
    };

    const profile = buildMemberPublicProfile(state, 'u-2', viewerFatima);
    expect(profile).not.toBeNull();
    expect(profile?.isSelf).toBe(false);
    expect(profile?.about.occupation).toBe('Software Engineer');
    expect(profile?.about.companyOrganization).toBe('Amanah Tech');

    // Ensure private KYC & transaction IDs are never exposed
    const serialized = JSON.stringify(profile);
    expect(serialized).not.toContain('1999123456789');
    expect(serialized).not.toContain('Secret Village Address');
    expect(serialized).not.toContain('BK5678');

    // Fund summary assertions
    expect(profile?.fundSummary.totalSaved).toBe(5000);
    expect(profile?.fundSummary.totalProfitDistributed).toBe(1000);
    expect(profile?.fundSummary.activeQardHasanBalance).toBe(4000);
    expect(profile?.fundSummary.recentSavings).toHaveLength(1);

    // Pending account is hidden from regular members
    expect(buildMemberPublicProfile(state, 'u-pending', viewerFatima)).toBeNull();
  });
});

describe('Nominee registration validation', () => {
  it('allows a single female nominee without photo and defaults share to 100%', () => {
    const res = validateAndNormalizeNominees([
      {
        name: 'Fatema Begum',
        dateOfBirth: '1975-04-12',
        gender: 'female',
        occupation: 'Homemaker',
        relation: 'Mother',
        nidOrBirthReg: '19751234567890123',
        address: 'House 12, Dhanmondi, Dhaka',
      },
    ]);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.nominees).toHaveLength(1);
      expect(res.nominees[0].sharePercentage).toBe(100);
      expect(res.nominees[0].photoUrl).toBeUndefined();
      expect(res.nominees[0].mobile).toBeUndefined();
    }
  });

  it('requires a photo when nominee gender is male or other', () => {
    const missingPhoto = validateAndNormalizeNominees([
      {
        name: 'Karim Uddin',
        dateOfBirth: '1990-06-20',
        gender: 'male',
        occupation: 'Engineer',
        relation: 'Brother',
        nidOrBirthReg: '19901234567890123',
        mobile: '01711223344',
        address: 'Banani, Dhaka',
      },
    ]);

    expect(missingPhoto.ok).toBe(false);

    const withPhoto = validateAndNormalizeNominees([
      {
        name: 'Karim Uddin',
        dateOfBirth: '1990-06-20',
        gender: 'male',
        occupation: 'Engineer',
        relation: 'Brother',
        nidOrBirthReg: '19901234567890123',
        mobile: '01711223344',
        address: 'Banani, Dhaka',
        photoUrl: 'https://i.ibb.co/example/karim.jpg',
      },
    ]);

    expect(withPhoto.ok).toBe(true);
    if (withPhoto.ok) {
      expect(withPhoto.nominees[0].mobile).toBe('01711223344');
      expect(withPhoto.nominees[0].photoUrl).toBe('https://i.ibb.co/example/karim.jpg');
    }
  });

  it('requires share percentages summing to 100% when multiple nominees are provided', () => {
    const badTotal = validateAndNormalizeNominees([
      {
        name: 'Nusrat Jahan',
        dateOfBirth: '1994-03-10',
        gender: 'female',
        occupation: 'Doctor',
        relation: 'Spouse',
        sharePercentage: 60,
        nidOrBirthReg: '19941122334455',
        address: 'Uttara, Dhaka',
      },
      {
        name: 'Tariq Hasan',
        dateOfBirth: '2018-09-01',
        gender: 'male',
        occupation: 'Student',
        relation: 'Son',
        sharePercentage: 30,
        nidOrBirthReg: 'BR-201899887766',
        address: 'Uttara, Dhaka',
        photoUrl: 'https://i.ibb.co/example/tariq.jpg',
      },
    ]);

    expect(badTotal.ok).toBe(false);

    const validTotal = validateAndNormalizeNominees([
      {
        name: 'Nusrat Jahan',
        dateOfBirth: '1994-03-10',
        gender: 'female',
        occupation: 'Doctor',
        relation: 'Spouse',
        sharePercentage: 60,
        nidOrBirthReg: '19941122334455',
        address: 'Uttara, Dhaka',
      },
      {
        name: 'Tariq Hasan',
        dateOfBirth: '2018-09-01',
        gender: 'male',
        occupation: 'Student',
        relation: 'Son',
        sharePercentage: 40,
        nidOrBirthReg: 'BR-201899887766',
        address: 'Uttara, Dhaka',
        photoUrl: 'https://i.ibb.co/example/tariq.jpg',
      },
    ]);

    expect(validTotal.ok).toBe(true);
    if (validTotal.ok) {
      expect(validTotal.nominees.map((n) => n.sharePercentage)).toEqual([60, 40]);
    }
  });
});

describe('ImageKit.io media storage, semantic naming & PDF/photo validation', () => {
  it('detects ImageKit.io config, formats Basic auth headers, and routes semantic subfolders', async () => {
    const cfg = getImageKitConfig({
      NODE_ENV: 'test',
      IMAGEKIT_PRIVATE_KEY: 'private_test_key_123',
      IMAGEKIT_PUBLIC_KEY: 'public_test_key_123',
      IMAGEKIT_URL_ENDPOINT: 'https://ik.imagekit.io/amanah/',
      IMAGEKIT_FOLDER: 'coop-docs/',
    });
    expect(cfg).toEqual({
      privateKey: 'private_test_key_123',
      publicKey: 'public_test_key_123',
      urlEndpoint: 'https://ik.imagekit.io/amanah',
      folder: '/coop-docs',
    });

    expect(buildImageKitTargetFolder('/coop-docs', 'cooperative-constitution')).toBe(
      '/coop-docs/governance'
    );
    expect(buildImageKitTargetFolder('/coop-docs', 'member-signed-agreement')).toBe(
      '/coop-docs/kyc'
    );
    expect(buildImageKitTargetFolder('/coop-docs', 'saving-receipt')).toBe(
      '/coop-docs/receipts'
    );

    expect(buildImageKitAuthHeader('private_test_key_123')).toBe(
      `Basic ${Buffer.from('private_test_key_123:', 'utf8').toString('base64')}`
    );

    const calls: Array<{
      url: string;
      auth: string | null;
      fileName: string | null;
      folder: string | null;
      useUniqueFileName: string | null;
    }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const form = init?.body as FormData;
      const headers = init?.headers as Record<string, string>;
      calls.push({
        url: String(input),
        auth: headers.Authorization || null,
        fileName: String(form.get('fileName') || ''),
        folder: String(form.get('folder') || ''),
        useUniqueFileName: String(form.get('useUniqueFileName') || ''),
      });
      return new Response(
        JSON.stringify({
          fileId: 'ik_file_1',
          filePath: '/coop-docs/kyc/member-signed-agreement-bilal-hasan-2026-11-16-abc123.pdf',
          url: 'https://ik.imagekit.io/amanah/coop-docs/kyc/member-signed-agreement-bilal-hasan-2026-11-16-abc123.pdf',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const res = await uploadToImageKit({
      fileName: 'member-signed-agreement-bilal-hasan-2026-11-16-abc123.pdf',
      base64Payload: Buffer.from('%PDF-1.4\n%%EOF', 'utf8').toString('base64'),
      mimeType: 'application/pdf',
      category: 'member-signed-agreement',
      config: cfg!,
      fetchImpl: mockFetch,
    });

    expect(res).toEqual({
      fileId: 'ik_file_1',
      filePath: '/coop-docs/kyc/member-signed-agreement-bilal-hasan-2026-11-16-abc123.pdf',
      url: 'https://ik.imagekit.io/amanah/coop-docs/kyc/member-signed-agreement-bilal-hasan-2026-11-16-abc123.pdf',
      provider: 'imagekit',
      contentType: 'application/pdf',
    });
    expect(calls[0]).toEqual({
      url: 'https://upload.imagekit.io/api/v1/files/upload',
      auth: buildImageKitAuthHeader('private_test_key_123'),
      fileName: 'member-signed-agreement-bilal-hasan-2026-11-16-abc123.pdf',
      folder: '/coop-docs/kyc',
      useUniqueFileName: 'false',
    });
  });

  it('generates clean semantic filenames for documents and photos and validates genuine PDF/image headers', () => {
    expect(
      buildSemanticFileName({
        category: 'cooperative-constitution',
        subject: 'Cooperative Charter 2027-2036',
        ext: 'pdf',
        isPdf: true,
        dateStr: '2026-11-16',
        uniqueSuffix: 'a1b2c3',
      })
    ).toBe('cooperative-constitution-cooperative-charter-2027-2036-2026-11-16-a1b2c3.pdf');

    const validPdfBase64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'utf8').toString(
      'base64'
    );
    const decodedPdf = validateAndDecodeUpload({
      rawData: `data:application/pdf;base64,${validPdfBase64}`,
      rawName: 'IMG_00492.pdf',
      category: 'member-signed-agreement',
      subject: 'Bilal Hasan',
    });
    expect(decodedPdf.isPdf).toBe(true);
    expect(decodedPdf.mimeType).toBe('application/pdf');
    expect(decodedPdf.ext).toBe('pdf');
    expect(decodedPdf.category).toBe('member-signed-agreement');
    expect(decodedPdf.filename).toMatch(
      /^member-signed-agreement-bilal-hasan-\d{4}-\d{2}-\d{2}-[a-f0-9]+\.pdf$/
    );

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const decodedPng = validateAndDecodeUpload({
      rawData: `data:image/png;base64,${pngBytes.toString('base64')}`,
      rawName: 'DSC_8812.png',
      category: 'saving-receipt',
      subject: 'AC-002-2026-11',
    });
    expect(decodedPng.isPdf).toBe(false);
    expect(decodedPng.mimeType).toBe('image/png');
    expect(decodedPng.ext).toBe('png');
    expect(decodedPng.category).toBe('saving-receipt');
    expect(decodedPng.filename).toMatch(
      /^saving-receipt-ac-002-2026-11-\d{4}-\d{2}-\d{2}-[a-f0-9]+\.png$/
    );

    const spoofedPdf = Buffer.from('NOT_A_REAL_PDF_FILE', 'utf8').toString('base64');
    expect(() =>
      validateAndDecodeUpload({
        rawData: `data:application/pdf;base64,${spoofedPdf}`,
        rawName: 'fake',
      })
    ).toThrow(/Invalid PDF file signature/);
  });

  it('generates monthly fund summary PDF buffer with accurate totals and previous-month rollover key', () => {
    const state = makeBaseState();
    const nowYear = new Date().getUTCFullYear();
    const monthKey = `${nowYear}-01`;

    const summary = buildMonthlyFundSummaryData(state, monthKey);
    expect(summary.monthKey).toBe(monthKey);
    expect(summary.amanahHeight).toBe(15000);
    expect(summary.monthSavingsCollected).toBe(15000);
    expect(summary.clearedMembersCount).toBe(1); // u-2 cleared; u-1 is admin-only and u-3 has not paid

    const { buffer, filename } = generateMonthlyFundSummaryPdfBuffer(state, monthKey);
    expect(filename).toBe(`amanah-monthly-summary-${monthKey}.pdf`);
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.length).toBeGreaterThan(1000);
    expect(buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    expect(getPreviousMonthKey(new Date('2027-01-02T00:00:00.000Z'))).toBe('2026-12');
    expect(getPreviousMonthKey(new Date('2027-03-15T12:00:00.000Z'))).toBe('2027-02');

    expect(isMonthlyPdfScheduleDue(new Date('2027-03-01T00:00:00.000Z'))).toBe(false);
    // 2027-03-14T17:59:59Z === 2027-03-14 23:59:59 +06:00 (Asia/Dhaka)
    expect(isMonthlyPdfScheduleDue(new Date('2027-03-14T17:59:59.000Z'))).toBe(false);
    // 2027-03-14T18:00:00Z === 2027-03-15 00:00:00 +06:00 (Asia/Dhaka)
    expect(isMonthlyPdfScheduleDue(new Date('2027-03-14T18:00:00.000Z'))).toBe(true);
    expect(isMonthlyPdfScheduleDue(new Date('2027-03-20T12:00:00.000Z'))).toBe(true);
  });

  it('formats transaction email summary payloads cleanly and checks SMTP env configuration', () => {
    expect(isSmtpConfigured({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isSmtpConfigured({ SMTP_HOST: 'smtp.example.org' } as unknown as NodeJS.ProcessEnv)).toBe(
      true
    );
    expect(normalizeSmtpPass(' abcd efgh ijkl mnop ', 'smtp.gmail.com')).toBe('abcdefghijklmnop');
    expect(normalizeSmtpPass('custom pass with spaces', 'smtp.custom.org')).toBe(
      'custom pass with spaces'
    );

    const gmailErrMsg = formatSmtpErrorMessage(
      new Error(
        'Invalid login: 534-5.7.9 Please log in with your web browser and then try again. For more information, go to https://support.google.com/mail/?p=InvalidSignIn'
      )
    );
    expect(gmailErrMsg).toContain('534-5.7.9');
    expect(gmailErrMsg).toContain('App Password');
    expect(isSmtpAuthError(gmailErrMsg)).toBe(true);
    expect(isFatalSmtpError(gmailErrMsg)).toBe(true);
    expect(isSmtpAuthError('535-5.7.8 Username and Password not accepted')).toBe(true);
    expect(isFatalSmtpError('ETIMEDOUT')).toBe(true);
    resetSmtpAuthCooldown();

    const payload = buildTransactionSummaryEmailPayload({
      to: 'bilal@amanahcoop.org',
      recipientName: 'Bilal Hasan',
      fundName: 'Amanah',
      currency: 'BDT',
      eventTitle: 'Monthly Contribution Approved',
      transactionType: 'Contribution Approval',
      referenceId: 'C-2026-01',
      amount: 5000,
      statusLabel: 'Approved',
      summaryText: 'Your monthly cooperative deposit has been credited.',
      details: [{ label: 'Billing Month', value: '2026-11' }],
      timestampIso: '2026-11-16T08:00:00.000Z',
    });

    expect(payload.subject).toContain('Monthly Contribution Approved');
    expect(payload.subject).toContain('5,000 BDT');
    expect(payload.subject).toContain('C-2026-01');
    expect(payload.text).toContain('Assalamu Alaikum Bilal Hasan');
    expect(payload.text).toContain('Billing Month: 2026-11');
    expect(payload.html).toContain('5,000 BDT');
  });

  it('exposes the full Bangladesh scheduled banks catalog and evaluates blocking loan eligibility checks', () => {
    expect(BANK_PROVIDERS.length).toBeGreaterThanOrEqual(60);
    expect(BANK_PROVIDERS).toContain('Islami Bank Bangladesh');
    expect(BANK_PROVIDERS).toContain('Sonali Bank');
    expect(BANK_PROVIDERS).toContain('BRAC Bank');

    const state = makeBaseState();
    const elig = evaluateQardHasanEligibility(state, state.users[1].id);
    expect(elig.eligible).toBe(true);
    expect(elig.reasons.length).toBeGreaterThan(0);
  });

  it('handles registration alert and approval emails safely without throwing when SMTP is unconfigured', async () => {
    const adminAlert = await sendRegistrationPendingAdminEmail({
      adminEmails: ['admin@amanahcoop.org'],
      applicantName: 'Nadia Karim',
      applicantCode: 'MEM-008',
      applicantEmail: 'nadia@amanahcoop.org',
      mobile: '01700000008',
      referenceMemberName: 'Ayesha Rahman',
      fundName: 'Amanah Cooperative',
    });
    expect(adminAlert.sent).toBe(false);
    expect(adminAlert.reason).toBe('SMTP_NOT_CONFIGURED');

    const welcomeRes = await sendRegistrationApprovedEmail({
      to: 'nadia@amanahcoop.org',
      memberName: 'Nadia Karim',
      memberCode: 'MEM-008',
      adminName: 'Root Admin',
      fundName: 'Amanah Cooperative',
    });
    expect(welcomeRes.sent).toBe(false);
    expect(welcomeRes.reason).toBe('SMTP_NOT_CONFIGURED');
  });

  it('resolves, merges, resets, and applies custom Nodemailer email formats safely across templates', () => {
    expect(EMAIL_TEMPLATE_KEYS).toHaveLength(6);
    expect(sanitizeEmailHeaderColor('red; background:url(x)', '#059669')).toBe('#059669');
    expect(sanitizeEmailHeaderColor('#4F46E5', '#059669')).toBe('#4f46e5');

    const merged = mergeEmailTemplateCollections(undefined, {
      transactionSummary: {
        subject: 'Receipt {{referenceId}} ({{amount}})',
        greeting: 'Salam {{recipientName}}!',
        introBody: 'Ledger notice: {{summaryText}}',
        footerNote: 'Custom cooperative footer note.',
        headerColor: '#4f46e5',
      },
    });
    expect(merged?.transactionSummary?.headerColor).toBe('#4f46e5');

    const resolved = resolveEmailTemplate('transactionSummary', merged);
    expect(resolved.subject).toBe('Receipt {{referenceId}} ({{amount}})');

    const customPayload = buildTransactionSummaryEmailPayload(
      {
        to: 'bilal@amanahcoop.org',
        recipientName: 'Bilal <Admin>',
        fundName: 'Amanah Cooperative',
        currency: 'BDT',
        eventTitle: 'Contribution Verified',
        transactionType: 'Deposit',
        referenceId: 'TXN-901',
        amount: 7500,
        statusLabel: 'Approved',
        summaryText: 'Deposit credited cleanly.',
      },
      merged
    );

    expect(customPayload.subject).toBe('Receipt TXN-901 (7,500 BDT)');
    expect(customPayload.text).toContain('Salam Bilal <Admin>!');
    expect(customPayload.text).toContain('Custom cooperative footer note.');
    expect(customPayload.html).toContain('#4f46e5');
    expect(customPayload.html).toContain('Bilal &lt;Admin&gt;');
    expect(customPayload.html).not.toContain('Bilal <Admin>');

    const previewAll = EMAIL_TEMPLATE_KEYS.map((key) =>
      buildEmailTemplatePreview({
        key,
        templateOverrides: merged,
        fundName: 'Amanah Cooperative',
        currency: 'BDT',
      })
    );
    expect(previewAll.every((p) => p.subject.length > 0 && p.html.includes('Amanah Cooperative'))).toBe(
      true
    );

    // Passing null for a template key resets it cleanly back to default
    const afterReset = mergeEmailTemplateCollections(merged, {
      transactionSummary: null,
    });
    expect(afterReset).toBeUndefined();
  });

  it('tracks failed emails in persistent retry queue with exponential backoff, manual retry, and monitor redaction', () => {
    expect(computeRetryBackoffMs(1)).toBe(15 * 60_000);
    expect(computeRetryBackoffMs(2)).toBe(60 * 60_000);
    expect(computeRetryBackoffMs(3)).toBe(3 * 60 * 60_000);
    expect(computeRetryBackoffMs(4)).toBe(6 * 60 * 60_000);

    const state = makeBaseState();
    const t0 = new Date('2026-11-16T10:00:00.000Z');
    const item = enqueueEmailFailureInState(
      state,
      {
        to: ['bilal@amanahcoop.org'],
        subject: '[Amanah] Temporary Password Reset (AC-002)',
        text: 'Assalamu Alaikum Bilal,\nTemporary Password: Amn-SECRET99\nSign in soon.',
        category: 'password_reset',
        attachments: [
          {
            filename: 'summary.pdf',
            content: Buffer.from('%PDF-1.4 sample', 'utf8'),
            contentType: 'application/pdf',
          },
        ],
        maxAttempts: 3,
      },
      'ETIMEDOUT: SMTP timeout',
      t0
    );

    expect(item.status).toBe('retrying');
    expect(item.attempts).toBe(1);
    expect(item.nextAttemptAt).toBe('2026-11-16T10:15:00.000Z');

    // Monitor view must redact temp password & omit heavy base64 payload while keeping filename
    const monitorView = sanitizeQueueItemForMonitor(item);
    expect(monitorView.text).not.toContain('Amn-SECRET99');
    expect(monitorView.text).toContain('Temporary Password: ••••••••');
    expect(monitorView.attachmentFilenames).toEqual(['summary.pdf']);
    expect('attachments' in monitorView).toBe(false);

    // Attempt 2 fails -> still retrying with 1h backoff
    markQueueItemRetryFailedInState(
      state,
      item.id,
      'ECONNREFUSED',
      new Date('2026-11-16T10:15:00.000Z')
    );
    expect(item.status).toBe('retrying');
    expect(item.attempts).toBe(2);
    expect(item.nextAttemptAt).toBe('2026-11-16T11:15:00.000Z');

    // Attempt 3 fails (reaches maxAttempts=3) -> transitions to terminal 'failed'
    markQueueItemRetryFailedInState(
      state,
      item.id,
      '535 Authentication failed',
      new Date('2026-11-16T11:15:00.000Z')
    );
    expect(item.status).toBe('failed');
    expect(item.attempts).toBe(3);

    expect(computeEmailQueueStats(state.emailQueue)).toEqual({
      total: 1,
      pending: 0,
      retrying: 0,
      failed: 1,
      sent: 0,
    });

    // Admin schedules manual retry -> resets to pending, then succeeds
    scheduleManualRetryInState(state, item.id, new Date('2026-11-16T10:10:00.000Z'));
    expect(item.status).toBe('pending');
    expect(item.attempts).toBe(0);

    markQueueItemSuccessInState(
      state,
      item.id,
      '<msg-123@amanahcoop.org>',
      new Date('2026-11-16T10:10:05.000Z')
    );
    expect(item.status).toBe('sent');
    expect(item.lastError).toBeUndefined();
    expect(item.messageId).toBe('<msg-123@amanahcoop.org>');
    expect(computeEmailQueueStats(state.emailQueue)).toEqual({
      total: 1,
      pending: 0,
      retrying: 0,
      failed: 0,
      sent: 1,
    });
  });
});

describe('FAQ Sorting', () => {
  it('sorts FAQs in ascending sortOrder and preserves createdAt tiebreak stability', () => {
    const items = [
      {
        id: 'faq-c',
        category: 'qardHasans' as const,
        articleRef: 'Article 09',
        question: 'Loan terms?',
        answer: 'Zero percent Qard Hasan.',
        sortOrder: 6,
        createdAt: '2026-11-16T00:00:00.000Z',
      },
      {
        id: 'faq-b',
        category: 'membership' as const,
        articleRef: 'Article 04',
        question: 'Member cap?',
        answer: 'Max 20 members.',
        sortOrder: 2,
        createdAt: '2026-11-16T00:00:00.000Z',
      },
      {
        id: 'faq-a',
        category: 'membership' as const,
        articleRef: 'Article 03',
        question: 'How to apply?',
        answer: 'Submit KYC application.',
        sortOrder: 1,
        createdAt: '2026-11-16T00:00:00.000Z',
      },
    ];
    const sorted = sortFaqItems(items);
    expect(sorted.map((f) => f.id)).toEqual(['faq-a', 'faq-b', 'faq-c']);
  });
});

describe('Groq AI Resilient Completion Handling', () => {
  it('resolves default Groq model and extracts JSON safely, retrying without response_format when Groq returns 400 json_validate_failed', async () => {
    expect(getGroqModel()).toBe(process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL);
    const fenced = extractJsonObjectFromText<{ ok: boolean; text: string }>(
      '```json\n{"ok":true,"text":"Line 1\nLine 2"}\n```'
    );
    expect(fenced.ok).toBe(true);
    expect(fenced.text).toContain('Line 1');

    const prevKey = process.env.GROQ_API_KEY;
    process.env.GROQ_API_KEY = 'gsk_test_mock_key';
    try {
      const requestBodies: Array<Record<string, unknown>> = [];
      let attempt = 0;
      const retryFetch: typeof fetch = async (_input, init) => {
        attempt += 1;
        requestBodies.push(JSON.parse(String(init?.body || '{}')));
        if (attempt === 1) {
          return new Response(
            JSON.stringify({
              error: {
                message: "Failed to validate JSON. Please adjust your prompt. See 'failed_generation' for more details.",
                code: 'json_validate_failed',
                failed_generation: '{"incomplete": ',
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            model: DEFAULT_GROQ_MODEL,
            choices: [
              {
                message: {
                  content: '```json\n{"rewrittenText":"Polished text","improvements":["Clarity"]}\n```',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const retried = await callGroqJson<{ rewrittenText: string; improvements: string[] }>({
        messages: [{ role: 'user', content: 'Polish this' }],
        fetchImpl: retryFetch,
      });

      expect(attempt).toBe(2);
      expect(requestBodies[0].response_format).toEqual({ type: 'json_object' });
      expect(requestBodies[1].response_format).toBeUndefined();
      expect(retried.parsed.rewrittenText).toBe('Polished text');

      // Also recovers directly if Groq's failed_generation actually contains valid JSON inside fences
      const recoverFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            error: {
              message: 'Failed to validate JSON.',
              code: 'json_validate_failed',
              failed_generation: '```json\n{"isSpam":false,"riskLevel":"safe","reason":"Looks clean"}\n```',
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );

      const recovered = await callGroqJson<{ isSpam: boolean; riskLevel: string }>({
        messages: [{ role: 'user', content: 'Check spam' }],
        fetchImpl: recoverFetch,
      });
      expect(recovered.parsed).toMatchObject({ isSpam: false, riskLevel: 'safe' });
    } finally {
      if (prevKey === undefined) {
        delete process.env.GROQ_API_KEY;
      } else {
        process.env.GROQ_API_KEY = prevKey;
      }
    }
  });

  it('retries automatically when Groq returns an empty completion and strips reasoning tags', async () => {
    const prevKey = process.env.GROQ_API_KEY;
    const prevModel = process.env.GROQ_MODEL;
    process.env.GROQ_API_KEY = 'gsk_test_mock_key';
    process.env.GROQ_MODEL = 'qwen/qwen3-32b';
    try {
      const seenBodies: Array<Record<string, unknown>> = [];
      let callCount = 0;
      const emptyThenSuccessFetch: typeof fetch = async (_input, init) => {
        callCount += 1;
        seenBodies.push(JSON.parse(String(init?.body || '{}')));
        if (callCount === 1) {
          return new Response(
            JSON.stringify({
              model: 'qwen/qwen3-32b',
              choices: [
                {
                  finish_reason: 'length',
                  message: { content: '<think>reasoning truncated before output' },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            model: 'qwen/qwen3-32b',
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: '<think>done</think>{"rewrittenText":"Clean cooperative update","improvements":["Clarified"]}',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const res = await callGroqJson<{ rewrittenText: string; improvements: string[] }>({
        messages: [{ role: 'user', content: 'Rewrite' }],
        maxTokens: 700,
        fetchImpl: emptyThenSuccessFetch,
      });

      expect(callCount).toBe(2);
      expect(seenBodies[0].reasoning_effort).toBe('none');
      expect(seenBodies[0].response_format).toEqual({ type: 'json_object' });
      expect(seenBodies[1].response_format).toBeUndefined();
      expect(Number(seenBodies[1].max_tokens)).toBeGreaterThanOrEqual(4096);
      expect(res.parsed.rewrittenText).toBe('Clean cooperative update');
    } finally {
      if (prevKey === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = prevKey;
      if (prevModel === undefined) delete process.env.GROQ_MODEL;
      else process.env.GROQ_MODEL = prevModel;
    }
  });
});

describe('Mobile Device Registration & 4-Digit PIN Login', () => {
  it('validates 4-digit numeric PIN format strictly', () => {
    expect(isValidFourDigitPin('1234')).toBe(true);
    expect(isValidFourDigitPin('0007')).toBe(true);
    expect(isValidFourDigitPin('123')).toBe(false);
    expect(isValidFourDigitPin('12345')).toBe(false);
    expect(isValidFourDigitPin('12ab')).toBe(false);
    expect(isValidFourDigitPin('')).toBe(false);
  });

  it('registers a mobile device, sanitizes hashes from PublicUser, and verifies 4-digit PIN login', () => {
    const state = makeBaseState();
    const member = state.users[1];

    const reg = registerDeviceOnUser(
      member,
      { pin: '4829', deviceName: 'Pixel 8 Pro' },
      '2026-04-10T10:00:00.000Z'
    );

    expect(reg.isUpdate).toBe(false);
    expect(reg.device.deviceName).toBe('Pixel 8 Pro');
    expect(reg.deviceSecret.length).toBeGreaterThan(20);

    const sanitized = sanitizeUser(member);
    expect(sanitized.registeredDevices).toHaveLength(1);
    expect(sanitized.registeredDevices?.[0]).toEqual({
      deviceId: reg.device.deviceId,
      deviceName: 'Pixel 8 Pro',
      createdAt: '2026-04-10T10:00:00.000Z',
      lastUsedAt: '2026-04-10T10:00:00.000Z',
    });
    expect(JSON.stringify(sanitized)).not.toContain('pinHash');
    expect(JSON.stringify(sanitized)).not.toContain('deviceSecretHash');

    const badSecret = verifyRegisteredDevicePinLogin(member, {
      deviceId: reg.device.deviceId,
      deviceSecret: 'wrong-secret',
      pin: '4829',
    });
    expect(badSecret.ok).toBe(false);
    if ('code' in badSecret) {
      expect(badSecret.code).toBe('DEVICE_NOT_REGISTERED');
    }

    const okLogin = verifyRegisteredDevicePinLogin(
      member,
      {
        deviceId: reg.device.deviceId,
        deviceSecret: reg.deviceSecret,
        pin: '4829',
      },
      Date.parse('2026-04-10T12:00:00.000Z')
    );
    expect(okLogin.ok).toBe(true);
    if ('device' in okLogin) {
      expect(okLogin.device.lastUsedAt).toBe('2026-04-10T12:00:00.000Z');
      expect(okLogin.device.failedAttempts).toBe(0);
    }
  });

  it('locks device PIN after 5 failed attempts and supports revocation & re-registration update', () => {
    const state = makeBaseState();
    const member = state.users[1];
    const now = Date.parse('2026-04-10T10:00:00.000Z');

    const reg = registerDeviceOnUser(member, { pin: '9012', deviceName: 'iPhone 15' });

    for (let i = 0; i < 4; i++) {
      const attempt = verifyRegisteredDevicePinLogin(
        member,
        { deviceId: reg.device.deviceId, deviceSecret: reg.deviceSecret, pin: '0000' },
        now + i * 1000
      );
      expect(attempt.ok).toBe(false);
      if ('code' in attempt) {
        expect(attempt.code).toBe('INVALID_PIN');
        expect(attempt.remainingAttempts).toBe(4 - i);
      }
    }

    const fifthAttempt = verifyRegisteredDevicePinLogin(
      member,
      { deviceId: reg.device.deviceId, deviceSecret: reg.deviceSecret, pin: '0000' },
      now + 5000
    );
    expect(fifthAttempt.ok).toBe(false);
    if ('code' in fifthAttempt) {
      expect(fifthAttempt.code).toBe('PIN_LOCKED');
    }

    // Correct PIN while locked is rejected cleanly
    const whileLocked = verifyRegisteredDevicePinLogin(
      member,
      { deviceId: reg.device.deviceId, deviceSecret: reg.deviceSecret, pin: '9012' },
      now + 60_000
    );
    expect(whileLocked.ok).toBe(false);
    if ('code' in whileLocked) {
      expect(whileLocked.code).toBe('PIN_LOCKED');
    }

    // Updating PIN clears lockout & issues a fresh secret
    const updated = registerDeviceOnUser(member, {
      pin: '3456',
      deviceName: 'iPhone 15',
      existingDeviceId: reg.device.deviceId,
    });
    expect(updated.isUpdate).toBe(true);
    expect(updated.device.deviceId).toBe(reg.device.deviceId);
    const unlocked = verifyRegisteredDevicePinLogin(member, {
      deviceId: updated.device.deviceId,
      deviceSecret: updated.deviceSecret,
      pin: '3456',
    });
    expect(unlocked.ok).toBe(true);

    // Revoking device removes it immediately
    const removed = revokeDeviceOnUser(member, reg.device.deviceId);
    expect(removed?.deviceId).toBe(reg.device.deviceId);
    const afterRevoke = verifyRegisteredDevicePinLogin(member, {
      deviceId: updated.device.deviceId,
      deviceSecret: updated.deviceSecret,
      pin: '3456',
    });
    expect(afterRevoke.ok).toBe(false);
    if ('code' in afterRevoke) {
      expect(afterRevoke.code).toBe('DEVICE_NOT_REGISTERED');
    }
  });

  it('issues unique AC001/AC002 Member ID & never-reused 6-digit OTP, exposes admin lookup only, and activates on final agreement', () => {
    const state = makeBaseState();
    const admin = sanitizeUser(state.users[0]);

    // Empty vault starts at AC001
    expect(generateNextAmanahMemberId([])).toBe('AC001');

    // Add two pending applicants
    state.users.push(
      {
        id: 'usr-pending-1',
        name: 'Tariq Hassan',
        email: 'tariq@amanahcoop.org',
        passwordHash: 'hash-1',
        role: 'member',
        memberCode: 'AC005',
        status: 'pending_approval',
        joinedAt: '2026-11-17T08:00:00.000Z',
        encryptedRegistrationDetails: (() => {
          const baseDetails = {
            dateOfBirth: '1990-05-12',
            nid: '19902612345678901',
            mobile: '+8801711000001',
            occupation: 'Software Engineer',
            companyOrganization: 'Amanah Tech Ltd.',
            presentAddress: 'Dhaka',
            permanentAddress: 'Dhaka',
            photoUrl: '/uploads/tariq-photo.jpg',
            referenceMemberName: 'Amina Rahman',
            nominees: [
              {
                name: 'Salma Hassan',
                relation: 'Spouse',
                dateOfBirth: '1992-08-15',
                gender: 'female' as const,
                occupation: 'Teacher',
                address: 'Dhaka',
                nidOrBirthReg: '19922612345678902',
                sharePercentage: 100,
              },
            ],
          };
          const digitalAgreement = buildDigitalAgreementRecord({
            applicantName: 'Tariq Hassan',
            email: 'tariq@amanahcoop.org',
            fundName: state.fundConfig.fundName,
            registrationDetails: baseDetails,
            signedAt: '2026-11-17T08:00:00.000Z',
          });
          return encryptSensitiveObject({
            ...baseDetails,
            digitalAgreement,
          });
        })(),
      },
      {
        id: 'usr-pending-2',
        name: 'Zainab Noor',
        email: 'zainab@amanahcoop.org',
        passwordHash: 'hash-2',
        role: 'member',
        memberCode: 'AC006',
        status: 'pending_approval',
        joinedAt: '2026-11-17T08:05:00.000Z',
      }
    );

    // Pre-populate a previously used OTP to verify permanent non-reuse
    state.usedActivationOtps = [
      {
        id: 'aotp-historic-1',
        otp: '123456',
        userId: 'usr-legacy',
        memberCode: 'AC001',
        issuedAt: '2026-01-01T00:00:00.000Z',
        activatedAt: '2026-01-01T00:10:00.000Z',
      },
    ];

    // Sequential Member ID generation (base state has AC-001..AC-004 + AC005/AC006 pending)
    const suggested = generateNextAmanahMemberId(state.users, { excludeUserId: 'usr-pending-1' });
    expect(suggested).toMatch(/^AC\d{3,}$/);
    expect(suggested).toBe('AC007');

    // Issue custom AC010 for applicant 1 (case-insensitive normalization)
    const issued1 = issueMemberActivationInState(state, {
      targetUserId: 'usr-pending-1',
      admin,
      customMemberCode: 'ac010',
      nowIso: '2026-11-17T09:00:00.000Z',
    });

    expect(issued1.memberCode).toBe('AC010');
    expect(issued1.otp).toMatch(/^\d{6}$/);
    expect(issued1.otp).not.toBe('123456');
    expect(issued1.user.status).toBe('pending_activation');
    expect(issued1.user.encryptedActivationOtp).toBeDefined();

    // Duplicate Member ID rejected for applicant 2
    expect(() =>
      issueMemberActivationInState(state, {
        targetUserId: 'usr-pending-2',
        admin,
        customMemberCode: 'AC010',
      })
    ).toThrow('MEMBER_CODE_IN_USE');

    // Issue auto-generated ID for applicant 2 and confirm sequential AC011 + distinct 6-digit OTP
    const issued2 = issueMemberActivationInState(state, {
      targetUserId: 'usr-pending-2',
      admin,
      nowIso: '2026-11-17T09:05:00.000Z',
    });
    expect(issued2.memberCode).toBe('AC011');
    expect(issued2.otp).toMatch(/^\d{6}$/);
    expect(issued2.otp).not.toBe(issued1.otp);
    expect(issued2.otp).not.toBe('123456');

    // Admin views NEVER expose the plaintext 6-digit OTP; server-side email resend helper can still dispatch it
    const adminView = decryptAdminActivationView(issued1.user);
    expect(adminView?.memberCode).toBe('AC010');
    expect(adminView?.hasActiveOtp).toBe(true);
    expect('otp' in (adminView || {})).toBe(false);
    expect(decryptActivationOtpForEmailDelivery(issued1.user)).toBe(issued1.otp);

    const adminSummaries = buildMemberSummaries(state, true);
    const nonAdminSummaries = buildMemberSummaries(state, false);
    const pending1Admin = adminSummaries.find((m) => m.id === 'usr-pending-1');
    const pending1NonAdmin = nonAdminSummaries.find((m) => m.id === 'usr-pending-1');
    expect(pending1Admin?.activationCredentials?.memberCode).toBe('AC010');
    expect(pending1Admin?.activationCredentials?.hasActiveOtp).toBe(true);
    expect('otp' in (pending1Admin?.activationCredentials || {})).toBe(false);
    expect(pending1NonAdmin?.activationCredentials).toBeUndefined();

    // Activation challenge token round-trip
    const challengeToken = signActivationChallengeToken(issued1.user);
    const decodedChallenge = verifyActivationChallengeToken(challengeToken);
    expect(decodedChallenge?.sub).toBe('usr-pending-1');
    expect(decodedChallenge?.email).toBe('tariq@amanahcoop.org');

    // Email #1 payload includes both Member ID and 6-digit OTP
    const codesEmail = buildMemberActivationCodesEmailPayload({
      memberName: issued1.user.name,
      memberCode: issued1.memberCode,
      otp: issued1.otp,
      adminName: admin.name,
      fundName: state.fundConfig.fundName,
    });
    expect(codesEmail.text).toContain('AC010');
    expect(codesEmail.text).toContain(issued1.otp);
    expect(codesEmail.html).toContain('AC010');
    expect(codesEmail.html).toContain(issued1.otp);

    // Verification rejects missing agreement confirmation
    const missingAgreement = verifyMemberActivationInState(state, {
      userId: 'usr-pending-1',
      memberCode: 'AC010',
      otp: issued1.otp,
      agreedToTerms: false,
    });
    expect(missingAgreement.ok).toBe(false);
    if ('code' in missingAgreement) expect(missingAgreement.code).toBe('AGREEMENT_REQUIRED');

    // Verification rejects wrong OTP and increments failedAttempts
    const wrongOtp = verifyMemberActivationInState(state, {
      userId: 'usr-pending-1',
      memberCode: 'AC010',
      otp: issued1.otp === '999999' ? '888888' : '999999',
      agreedToTerms: true,
    });
    expect(wrongOtp.ok).toBe(false);
    if ('code' in wrongOtp) expect(wrongOtp.code).toBe('INVALID_ACTIVATION_CODES');
    expect(issued1.user.activationMeta?.failedAttempts).toBe(1);

    // Verification rejects wrong Member ID
    const wrongCode = verifyMemberActivationInState(state, {
      userId: 'usr-pending-1',
      memberCode: 'AC099',
      otp: issued1.otp,
      agreedToTerms: true,
    });
    expect(wrongCode.ok).toBe(false);
    if ('code' in wrongCode) expect(wrongCode.code).toBe('INVALID_ACTIVATION_CODES');

    // Verification succeeds with case-insensitive Member ID + exact 6-digit OTP + agreement
    const activated = verifyMemberActivationInState(state, {
      userId: 'usr-pending-1',
      memberCode: 'ac010',
      otp: issued1.otp,
      agreedToTerms: true,
      nowIso: '2026-11-17T09:15:00.000Z',
    });
    expect(activated.ok).toBe(true);
    if ('user' in activated) {
      expect(activated.user.status).toBe('active');
      expect(activated.user.memberCode).toBe('AC010');
      expect(activated.user.encryptedActivationOtp).toBeUndefined();
      expect(decryptActivationOtpForEmailDelivery(activated.user)).toBeNull();
      expect(activated.user.activationMeta?.agreementAcceptedAt).toBe('2026-11-17T09:15:00.000Z');
      expect(activated.user.encryptedRegistrationDetails).toBeDefined();
      const decryptedReg = decryptSensitiveObject<{
        digitalAgreement?: {
          agreementId: string;
          sha256Hash: string;
          storageFormat: string;
          signedAt: string;
          activatedAt?: string;
        };
      }>(activated.user.encryptedRegistrationDetails!);
      expect(decryptedReg?.digitalAgreement?.agreementId).toMatch(/^AGR-\d{8}-[A-F0-9]{8}$/);
      expect(decryptedReg?.digitalAgreement?.sha256Hash).toMatch(/^[a-f0-9]{64}$/);
      expect(decryptedReg?.digitalAgreement?.storageFormat).toBe('encrypted_json');
      expect(decryptedReg?.digitalAgreement?.signedAt).toBe('2026-11-17T08:00:00.000Z');
      expect(decryptedReg?.digitalAgreement?.activatedAt).toBe('2026-11-17T09:15:00.000Z');
    }

    // OTP remains permanently recorded in usedActivationOtps and cannot be generated again
    const ledgerMatch = (state.usedActivationOtps || []).find((r) => r.otp === issued1.otp);
    expect(ledgerMatch?.activatedAt).toBe('2026-11-17T09:15:00.000Z');
    for (let i = 0; i < 20; i += 1) {
      const nextOtp = generateUniqueSixDigitOtp(state);
      expect(nextOtp).not.toBe(issued1.otp);
      expect(nextOtp).not.toBe(issued2.otp);
      expect(nextOtp).not.toBe('123456');
    }

    // Re-attempting activation on already active account fails cleanly
    const replay = verifyMemberActivationInState(state, {
      userId: 'usr-pending-1',
      memberCode: 'AC010',
      otp: issued1.otp,
      agreedToTerms: true,
    });
    expect(replay.ok).toBe(false);
    if ('code' in replay) expect(replay.code).toBe('ALREADY_ACTIVATED');

    // Email #2 final confirmation payload contains official Member ID and confirmation timestamp
    const confirmEmail = buildMembershipActivatedConfirmationEmailPayload({
      memberName: issued1.user.name,
      memberCode: 'AC010',
      adminName: admin.name,
      fundName: state.fundConfig.fundName,
      activatedAtIso: '2026-11-17T09:15:00.000Z',
    });
    expect(confirmEmail.subject).toContain('AC010');
    expect(confirmEmail.text).toContain('AC010');
    expect(confirmEmail.text).toContain('final membership agreement');
    expect(confirmEmail.html).toContain('AC010');
  });
});

describe('Cross-Site Iframe Auth Cookie & Session Token Fallback', () => {
  it('detects HTTPS across proxy headers and https origins', () => {
    expect(isHttpsRequest({ secure: true, headers: {} } as never)).toBe(true);
    expect(
      isHttpsRequest({
        secure: false,
        headers: { 'x-forwarded-proto': 'HTTPS, http' },
      } as never)
    ).toBe(true);
    expect(
      isHttpsRequest({
        secure: false,
        headers: { origin: 'https://ais-dev-example.run.app' },
      } as never)
    ).toBe(true);
    expect(
      isHttpsRequest({
        secure: false,
        headers: { host: 'localhost:3000' },
      } as never)
    ).toBe(false);
  });

  it('sets and clears partitioned SameSite=None cookies on HTTPS requests', () => {
    const cookieCalls: Array<{ name: string; value?: string; options: Record<string, unknown> }> =
      [];
    const fakeRes = {
      cookie: (name: string, value: string, options: Record<string, unknown>) => {
        cookieCalls.push({ name, value, options });
      },
      clearCookie: (name: string, options: Record<string, unknown>) => {
        cookieCalls.push({ name, options });
      },
    };
    const httpsReq = {
      secure: false,
      headers: { 'x-forwarded-proto': 'https, http' },
    };

    setAuthCookie(httpsReq as never, fakeRes as never, 'jwt-token-123');
    expect(cookieCalls[0].options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
    });

    clearAuthCookie(httpsReq as never, fakeRes as never);
    expect(cookieCalls[1].options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
    });
  });

  it('extracts session token from HttpOnly cookie, X-Amanah-Session header, or SSE query fallback', () => {
    expect(
      extractSessionToken({
        cookies: { amanah_session: 'cookie-jwt' },
        headers: { 'x-amanah-session': 'header-jwt' },
        path: '/dashboard',
        query: {},
      } as never)
    ).toBe('cookie-jwt');

    expect(
      extractSessionToken({
        cookies: {},
        headers: { 'x-amanah-session': 'header-jwt' },
        path: '/dashboard',
        query: {},
      } as never)
    ).toBe('header-jwt');

    expect(
      extractSessionToken({
        cookies: {},
        headers: {},
        path: '/events',
        query: { sessionToken: 'sse-jwt' },
      } as never)
    ).toBe('sse-jwt');

    expect(
      extractSessionToken({
        cookies: {},
        headers: {},
        path: '/dashboard',
        query: { sessionToken: 'should-ignore-on-regular-api' },
      } as never)
    ).toBeNull();
  });

  it('collects ordered session token candidates preferring X-Amanah-Session over stale or duplicate cookies', () => {
    expect(
      extractSessionTokenCandidates({
        cookies: { amanah_session: 'stale-cookie-jwt' },
        headers: {
          'x-amanah-session': 'fresh-header-jwt',
          cookie: 'amanah_session=stale-cookie-jwt; other=1; amanah_session=newer-partitioned-cookie-jwt',
        },
        path: '/dashboard',
        query: {},
      } as never)
    ).toEqual([
      'fresh-header-jwt',
      'stale-cookie-jwt',
      'newer-partitioned-cookie-jwt',
    ]);

    expect(
      extractSessionTokenCandidates({
        cookies: {},
        headers: {},
        path: '/reports/monthly-sheet',
        query: { sessionToken: 'report-query-jwt' },
      } as never)
    ).toEqual(['report-query-jwt']);

    expect(
      extractSessionTokenCandidates({
        cookies: {},
        headers: {},
        path: '/reports/balance-sheet',
        query: { sessionToken: 'balance-sheet-jwt' },
      } as never)
    ).toEqual(['balance-sheet-jwt']);
  });
});

describe('Monthly Sheet Report builder', () => {
  it('computes previous month cumulative, this month summary, member rows, and fund summary accurately', () => {
    const state = makeBaseState();
    const nowYear = new Date().getUTCFullYear();
    const prevMonth = `${nowYear}-01`;
    const targetMonth = `${nowYear}-02`;

    // Add February approved contribution for Bilal (u-2); Fatima (u-3) remains due
    state.savings.push({
      id: 'c-feb-2',
      userId: 'u-2',
      memberName: 'Bilal Hasan',
      memberCode: 'AC-002',
      billingMonth: targetMonth,
      amount: 5000,
      channel: 'mfs',
      providerName: 'bKash',
      maskedReference: '••••9012',
      encryptedDetails: encryptSensitiveObject({ referenceId: 'BK9012', senderAccount: '01700005678' }),
      status: 'approved',
      submittedAt: `${targetMonth}-10T10:00:00.000Z`,
      entryHash: 'hash-cfeb2',
    });

    // Active loan for Bilal disbursed in January, installment 1 paid in February
    state.qardHasans.push({
      id: 'qard-hasan-sheet-1',
      borrowerId: 'u-2',
      borrowerName: 'Bilal Hasan',
      borrowerCode: 'AC-002',
      amount: 6000,
      installmentMonths: 3,
      monthlyInstallment: 2000,
      purpose: 'Medical bill',
      encryptedSensitiveNotes: encryptSensitiveObject({
        emergencyContext: 'Clinic',
        disbursementAccount: '01700005678',
        channel: 'mfs',
        provider: 'bKash',
      }),
      status: 'active',
      eligibilitySnapshot: evaluateQardHasanEligibility(state, 'u-2'),
      votes: [],
      requiredApprovals: 2,
      totalEligibleVoters: 2,
      disbursedAt: `${prevMonth}-20T00:00:00.000Z`,
      installments: [
        {
          installmentNumber: 1,
          dueDate: `${targetMonth}-15`,
          amount: 2000,
          paidAmount: 2000,
          paidAt: `${targetMonth}-14T00:00:00.000Z`,
          status: 'paid',
        },
        {
          installmentNumber: 2,
          dueDate: `${nowYear}-03-15`,
          amount: 2000,
          paidAmount: 0,
          status: 'scheduled',
        },
        {
          installmentNumber: 3,
          dueDate: `${nowYear}-04-15`,
          amount: 2000,
          paidAmount: 0,
          status: 'scheduled',
        },
      ],
      totalRepaid: 2000,
      remainingBalance: 4000,
      requestedAt: `${prevMonth}-18T00:00:00.000Z`,
      entryHash: 'hash-ls1',
    });

    const nextMonth = `${nowYear}-03`;

    const sheetJan = buildMonthlySheetData(state, prevMonth);
    const sheet = buildMonthlySheetData(state, targetMonth);
    const sheetMar = buildMonthlySheetData(state, nextMonth);

    expect(sheet.month).toBe(targetMonth);
    expect(sheet.previousMonth).toBe(prevMonth);
    expect(sheet.nextMonth).toBe(nextMonth);
    expect(sheet.monthlyTarget).toBe(5000);

    // Previous month (Jan): contributions = 10000 (u-1) + 5000 (u-2) = 15000; Qard Hasan = 6000; Due = 6000
    expect(sheet.previousMonthSummary).toEqual({
      savingAmount: 15000,
      qardHasanAmount: 6000,
      dueHasanaAmount: 6000,
    });

    // This month only (Feb): contribution = 5000; new loan = 0; net due change = -2000; repaid = 2000
    expect(sheet.thisMonthOnly).toEqual({
      savingAmount: 5000,
      qardHasanAmount: 0,
      dueHasanaAmount: -2000,
    });
    expect(sheet.thisMonthRepaidAmount).toBe(2000);

    // This month cumulative summary: 20000 contrib, 6000 loan, 4000 remaining due
    expect(sheet.thisMonthSummary).toEqual({
      savingAmount: 20000,
      qardHasanAmount: 6000,
      dueHasanaAmount: 4000,
    });

    // Fund summary totals
    expect(sheet.fundSummary).toEqual({
      fundHeight: 20000,
      totalQardHasan: 6000,
      totalDueHasana: 4000,
    });

    // Member rows exclude admin (u-1) and pending (u-pending), keep Bilal & Fatima in memberCode order
    expect(sheet.rows).toHaveLength(2);
    expect(sheet.rows[0]).toMatchObject({
      serialNo: 1,
      memberCode: 'AC-002',
      savingStatus: 'paid',
      savingAmount: 5000,
      hasQardHasan: true,
      qardHasanAmount: 6000,
      dueHasanaAmount: 4000,
      previousSummary: {
        savingAmount: 5000,
        qardHasanAmount: 6000,
        dueHasanaAmount: 6000,
      },
      thisMonth: {
        savingAmount: 5000,
        qardHasanAmount: 0,
        repaidAmount: 2000,
        dueChangeAmount: -2000,
        dueHasanaAmount: -2000,
      },
      thisMonthSummary: {
        savingAmount: 10000,
        qardHasanAmount: 6000,
        dueHasanaAmount: 4000,
      },
    });
    expect(sheet.rows[1]).toMatchObject({
      serialNo: 2,
      memberCode: 'AC-003',
      savingStatus: 'due',
      savingAmount: 0,
      hasQardHasan: false,
      qardHasanAmount: 0,
      dueHasanaAmount: 0,
      previousSummary: {
        savingAmount: 0,
        qardHasanAmount: 0,
        dueHasanaAmount: 0,
      },
      thisMonth: {
        savingAmount: 0,
        qardHasanAmount: 0,
        repaidAmount: 0,
        dueChangeAmount: 0,
        dueHasanaAmount: 0,
      },
      thisMonthSummary: {
        savingAmount: 0,
        qardHasanAmount: 0,
        dueHasanaAmount: 0,
      },
    });

    // Rollover guarantee: every member's closing summary in month M equals their previousSummary in month M+1
    expect(sheetJan.thisMonthSummary).toEqual(sheet.previousMonthSummary);
    expect(sheet.thisMonthSummary).toEqual(sheetMar.previousMonthSummary);
    for (let i = 0; i < sheet.rows.length; i += 1) {
      expect(sheetJan.rows[i].thisMonthSummary).toEqual(sheet.rows[i].previousSummary);
      expect(sheet.rows[i].thisMonthSummary).toEqual(sheetMar.rows[i].previousSummary);
    }
  });
});

describe('Client session token persistence & 401 guard', () => {
  function createMockStorage() {
    const store = new Map<string, string>();
    return {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, val: string) => {
        store.set(key, String(val));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    };
  }

  it('prefers localStorage over stale sessionStorage, builds tokenized SSE/CSV URLs, and verifies 401 before clearing live sessions', async () => {
    const origWindow = (globalThis as { window?: unknown }).window;
    const origDocument = (globalThis as { document?: unknown }).document;
    const origFetch = globalThis.fetch;

    const localStorage = createMockStorage();
    const sessionStorage = createMockStorage();
    const dispatchedEvents: string[] = [];

    (globalThis as { window: unknown }).window = {
      localStorage,
      sessionStorage,
      dispatchEvent: (evt: { type?: string }) => {
        if (evt?.type) dispatchedEvents.push(evt.type);
        return true;
      },
    };
    (globalThis as { document: unknown }).document = {
      documentElement: { lang: 'en' },
    };

    try {
      // 1. localStorage wins over stale per-tab sessionStorage
      sessionStorage.setItem(SESSION_TOKEN_STORAGE_KEY, 'stale-tab-token');
      localStorage.setItem(SESSION_TOKEN_STORAGE_KEY, 'fresh-shared-token');
      expect(getClientSessionToken()).toBe('fresh-shared-token');
      expect(sessionStorage.getItem(SESSION_TOKEN_STORAGE_KEY)).toBe('fresh-shared-token');

      // 2. SSE and CSV export URLs carry sessionToken for iframe compatibility
      expect(api.getEventsStreamUrl()).toBe('/api/events?sessionToken=fresh-shared-token');
      expect(api.getCsvReportExportUrl('audit', 'admin')).toBe(
        '/api/reports/export?type=audit&scope=admin&sessionToken=fresh-shared-token'
      );

      // 3. Cross-tab storage sync updates memory/sessionStorage without mutating localStorage
      syncClientSessionTokenFromStorage('cross-tab-token');
      expect(sessionStorage.getItem(SESSION_TOKEN_STORAGE_KEY)).toBe('cross-tab-token');
      setClientSessionToken('live-session-jwt');

      // 4. Stray 401 on a data route does NOT wipe session if /api/auth/me confirms valid session
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/savings') {
          return new Response(JSON.stringify({ error: 'Temporary 401' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/auth/me') {
          return new Response(JSON.stringify({ user: { id: 'u-1' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch;

      await expect(api.getSavings()).rejects.toThrow('Temporary 401');
      expect(getClientSessionToken()).toBe('live-session-jwt');
      expect(dispatchedEvents).toEqual([]);

      // 5. Genuine expired session (both data route and /api/auth/me return 401) clears token & emits amanah:unauthorized
      globalThis.fetch = (async () => {
        return new Response(JSON.stringify({ error: 'Session expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      await expect(api.getSavings()).rejects.toThrow('Session expired');
      expect(getClientSessionToken()).toBeNull();
      expect(dispatchedEvents).toEqual(['amanah:unauthorized']);
    } finally {
      clearClientSessionToken();
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = origWindow;
      }
      if (origDocument === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = origDocument;
      }
      globalThis.fetch = origFetch;
    }
  });
});

describe('Member credentials editing helpers & Admin-only approval visibility', () => {
  it('hydrates structured Bangladesh addresses from saved details or formatted legacy strings', () => {
    const legacy = hydrateStructuredBdAddress(
      undefined,
      'C/O: Md. Karim, House 14, Road 5, P.O: Jigatola (1209), P.S/Upazila: Dhanmondi, Dist: Dhaka, Div: Dhaka'
    );
    expect(legacy.careOf).toBe('Md. Karim');
    expect(legacy.villageRoadHouse).toBe('House 14, Road 5');
    expect(legacy.postOffice).toBe('Jigatola');
    expect(legacy.postCode).toBe('1209');
    expect(legacy.upazila).toBe('Dhanmondi');
    expect(legacy.district).toBe('Dhaka');
    expect(legacy.division).toBe('Dhaka');

    const cloned = hydrateStructuredBdAddress(legacy);
    expect(areBdAddressesEqual(legacy, cloned)).toBe(true);
    expect(areBdAddressesEqual(legacy, { ...cloned, postCode: '1205' })).toBe(false);
  });

  it('formats complex requestedChanges fields cleanly for admin review queues', () => {
    const entries = formatProfileChangeEntries({
      name: 'Bilal Hasan',
      presentAddress: 'House 14, Road 5, Dhaka',
      presentAddressDetails: {
        careOf: 'Karim',
        villageRoadHouse: 'House 14, Road 5',
        division: 'Dhaka',
        district: 'Dhaka',
        upazila: 'Dhanmondi',
        postOffice: 'Jigatola',
        postCode: '1209',
      },
      socialMedia: {
        whatsapp: '+8801700000000',
        facebook: 'https://facebook.com/bilal',
      },
      nominees: [
        {
          name: 'Nusrat Jahan',
          dateOfBirth: '1994-03-10',
          gender: 'female',
          occupation: 'Doctor',
          relation: 'Wife',
          sharePercentage: 100,
          nidOrBirthReg: '19941122334455',
          address: 'Dhaka',
        },
      ],
      photoUrl: 'https://ik.imagekit.io/amanah/photo.jpg',
    });

    const map = Object.fromEntries(entries.map((e) => [e.key, e.value]));
    expect(map.name).toBe('Bilal Hasan');
    expect(map.presentAddress).toBe('House 14, Road 5, Dhaka');
    expect(map.presentAddressDetails).toBeUndefined();
    expect(map.socialMedia).toContain('WhatsApp: +8801700000000');
    expect(map.nominees).toContain('1 nominee(s): Nusrat Jahan (Wife)');
    expect(map.photoUrl).toBe('New image uploaded');
  });

  it('exposes pendingProfileRequestsCount in overview only to admin users', () => {
    const state = makeBaseState();
    state.profileChangeRequests = [
      {
        id: 'pcr-1',
        userId: 'u-2',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        memberRole: 'member',
        requestedAt: '2026-11-18T10:00:00.000Z',
        status: 'pending',
        requestedChanges: { mobile: '01799999999' },
      },
    ];

    const adminOverview = buildDashboardOverview(state, sanitizeUser(state.users[0]));
    const memberOverview = buildDashboardOverview(state, sanitizeUser(state.users[1]));

    expect(adminOverview.treasury.pendingProfileRequestsCount).toBe(1);
    expect(memberOverview.treasury.pendingProfileRequestsCount).toBe(0);
  });

  it('hydrates previousValues on pending requests for admin and builds previous vs updated diff entries', () => {
    const state = makeBaseState();
    state.users[1].encryptedRegistrationDetails = encryptSensitiveObject({
      dateOfBirth: '1992-05-15',
      referenceMemberName: 'Amina Rahman',
      mobile: '01711111111',
      occupation: 'Teacher',
      companyOrganization: 'City College',
      nid: '1992123456789',
      presentAddress: 'Old Road, Dhaka',
      permanentAddress: 'Old Village, Bogura',
      photoUrl: 'https://ik.imagekit.io/amanah/old-photo.jpg',
    });
    state.profileChangeRequests = [
      {
        id: 'pcr-diff-1',
        userId: 'u-2',
        memberName: 'Bilal Hasan',
        memberCode: 'AC-002',
        memberRole: 'member',
        requestedAt: '2026-11-19T08:00:00.000Z',
        status: 'pending',
        requestedChanges: {
          mobile: '01799999999',
          occupation: 'Senior Lecturer',
          photoUrl: 'https://ik.imagekit.io/amanah/new-photo.jpg',
        },
      },
    ];

    const hydratedForAdmin = hydrateProfileChangeRequestsForViewer(state, {
      id: state.users[0].id,
      role: 'admin',
    });
    expect(hydratedForAdmin).toHaveLength(1);
    expect(hydratedForAdmin[0].previousValues).toEqual({
      mobile: '01711111111',
      occupation: 'Teacher',
      photoUrl: 'https://ik.imagekit.io/amanah/old-photo.jpg',
    });

    const diff = buildProfileDiffEntries(
      hydratedForAdmin[0].requestedChanges,
      hydratedForAdmin[0].previousValues
    );
    expect(diff).toEqual([
      {
        key: 'mobile',
        label: 'Mobile Number',
        previousValue: '01711111111',
        updatedValue: '01799999999',
        kind: 'text',
      },
      {
        key: 'occupation',
        label: 'Occupation',
        previousValue: 'Teacher',
        updatedValue: 'Senior Lecturer',
        kind: 'text',
      },
      {
        key: 'photoUrl',
        label: 'Member Photo',
        previousValue: 'Previous image',
        updatedValue: 'New image uploaded',
        kind: 'image',
        previousImageUrl: 'https://ik.imagekit.io/amanah/old-photo.jpg',
        updatedImageUrl: 'https://ik.imagekit.io/amanah/new-photo.jpg',
      },
    ]);
  });

  it('clears partitioned, unpartitioned, SameSite=None, and SameSite=Lax session cookies on logout', () => {
    const clearCalls: Array<{ name: string; options: Record<string, unknown> }> = [];
    const fakeRes = {
      clearCookie: (name: string, options: Record<string, unknown>) => {
        clearCalls.push({ name, options });
      },
    };
    const httpsReq = {
      secure: true,
      headers: { 'x-forwarded-proto': 'https' },
    };

    clearAuthCookie(httpsReq as never, fakeRes as never);

    expect(clearCalls.length).toBeGreaterThanOrEqual(4);
    expect(clearCalls[0].options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
      maxAge: 0,
    });
    expect(
      clearCalls.some(
        (c) =>
          c.options.sameSite === 'none' &&
          c.options.secure === true &&
          c.options.partitioned === undefined &&
          c.options.maxAge === 0
      )
    ).toBe(true);
    expect(
      clearCalls.some(
        (c) =>
          c.options.sameSite === 'lax' &&
          c.options.secure === true &&
          c.options.maxAge === 0
      )
    ).toBe(true);
    expect(
      clearCalls.some(
        (c) =>
          c.options.sameSite === 'lax' &&
          c.options.secure === false &&
          c.options.maxAge === 0
      )
    ).toBe(true);
  });

  it('issues unique jti claims and revokes signed-out JWTs (including legacy tokens without jti)', async () => {
    const baseState = makeBaseState();
    const member = baseState.users[1];

    const token1 = signAuthToken(member);
    const token2 = signAuthToken(member);
    const decoded1 = jwt.decode(token1) as { jti?: string; sub?: string };
    const decoded2 = jwt.decode(token2) as { jti?: string; sub?: string };

    expect(decoded1?.jti).toBeTruthy();
    expect(decoded2?.jti).toBeTruthy();
    expect(decoded1?.jti).not.toBe(decoded2?.jti);

    // Build a legacy JWT (no jti) signed with the same dev/env secret
    const legacySecret = getJwtSecret();
    const legacyToken = jwt.sign(
      { sub: member.id, email: member.email, role: member.role },
      legacySecret,
      { expiresIn: '2m' }
    );

    // Revoke both token1 (via header) and legacyToken (via duplicate Cookie + body)
    const logoutReq = {
      path: '/auth/logout',
      headers: {
        'x-amanah-session': token1,
        cookie: `amanah_session=${encodeURIComponent(legacyToken)}; amanah_session=${encodeURIComponent(token1)}`,
      },
      cookies: { amanah_session: legacyToken },
      query: {},
    };

    const revokedCount = await revokeRequestSessions(logoutReq as never, [token1]);
    expect(revokedCount).toBe(2);

    const token1Id = computeTokenRevocationId(token1, decoded1.jti);
    const token2Id = computeTokenRevocationId(token2, decoded2.jti);
    const legacyId = computeTokenRevocationId(legacyToken);

    const revokedSet = await findRevokedTokenIds([token1Id, token2Id, legacyId]);
    expect(revokedSet.has(token1Id)).toBe(true);
    expect(revokedSet.has(legacyId)).toBe(true);
    expect(revokedSet.has(token2Id)).toBe(false);

    // SSR helper must reject the revoked token immediately
    expect(await verifySessionTokenToUser(token1)).toBeNull();
    expect(await verifySessionTokenToUser(legacyToken)).toBeNull();

    // requireAuth middleware must respond 401 when a signed-out token is replayed
    const capture: {
      statusCode: number;
      bodyPayload: Record<string, unknown> | null;
      nextCalled: boolean;
    } = {
      statusCode: 0,
      bodyPayload: null,
      nextCalled: false,
    };
    const replayRes = {
      status(code: number) {
        capture.statusCode = code;
        return this;
      },
      json(payload: Record<string, unknown>) {
        capture.bodyPayload = payload;
        return this;
      },
    };
    const replayReq = {
      path: '/auth/me',
      headers: {
        'x-amanah-session': token1,
        cookie: `amanah_session=${encodeURIComponent(legacyToken)}`,
      },
      cookies: { amanah_session: legacyToken },
      query: {},
    };

    await requireAuth(replayReq as never, replayRes as never, () => {
      capture.nextCalled = true;
    });

    expect(capture.nextCalled).toBe(false);
    expect(capture.statusCode).toBe(401);
    expect(capture.bodyPayload?.error).toMatch(/expired or invalid/i);
  });
});

describe('Google Sheets Blueprint & Spreadsheet ID parsing', () => {
  it('extracts valid Google Spreadsheet IDs from URLs and raw IDs and rejects invalid input', () => {
    expect(
      extractGoogleSpreadsheetId(
        'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0'
      )
    ).toBe('1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms');
    expect(extractGoogleSpreadsheetId('  1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms  ')).toBe(
      '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'
    );
    expect(extractGoogleSpreadsheetId('short')).toBe('');
    expect(extractGoogleSpreadsheetId('https://example.com/not-a-sheet')).toBe('');
  });

  it('generates 8 blueprint tabs with live Balance_Sheet first for the requested month', () => {
    const state = makeBaseState();
    const nowYear = new Date().getUTCFullYear();
    const targetMonth = `${nowYear}-01`;
    const tabs = buildGoogleSheetsBlueprint(state, targetMonth);

    expect(tabs).toHaveLength(8);
    expect(tabs[0].sheetName).toBe('Balance_Sheet');
    expect(tabs[1].sheetName).toBe('Fund_Summary');

    const balanceRows = tabs[0].rows;
    // Header + 2 active non-admin members (u-2, u-3) + TOTAL row
    expect(balanceRows).toHaveLength(4);
    expect(balanceRows[0][1]).toBe('Member Name');
    expect(balanceRows[0][2]).toBe('Member ID');
    expect(balanceRows[0][7]).toContain(targetMonth);

    const bilalRow = balanceRows.find((r) => r[2] === 'AC-002');
    expect(bilalRow).toBeDefined();
    expect(bilalRow?.[7]).toBe(5000);
    expect(bilalRow?.[10]).toBe(5000);

    const totalRow = balanceRows[balanceRows.length - 1];
    expect(totalRow[0]).toBe('TOTAL');
    expect(totalRow[2]).toBe(targetMonth);
    expect(totalRow[13]).toBe('BALANCED');

    const periodRow = tabs[1].rows.find((r) => r[0] === 'Balance Sheet Period');
    expect(periodRow?.[1]).toBe(targetMonth);
  });
});

describe('Theme preference persistence sanitization', () => {
  it('preserves valid light/dark/classic themePreference and omits invalid values', () => {
    const state = makeBaseState();
    const baseUser = state.users[0];

    expect(sanitizeUser({ ...baseUser, themePreference: 'dark' }).themePreference).toBe('dark');
    expect(sanitizeUser({ ...baseUser, themePreference: 'light' }).themePreference).toBe('light');
    expect(sanitizeUser({ ...baseUser, themePreference: 'classic' }).themePreference).toBe(
      'classic'
    );
    expect(sanitizeUser({ ...baseUser }).themePreference).toBeUndefined();
    expect(
      sanitizeUser({ ...baseUser, themePreference: 'sepia' as unknown as 'dark' }).themePreference
    ).toBeUndefined();
  });
});

describe('Applicant NID & Nominee Identity Document (2 MB) KYC validation', () => {
  const validPngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );

  it('allows PNG/JPEG identity scans up to 2 MB, routes to /kyc, and rejects oversized or non-raster files', () => {
    expect(buildImageKitTargetFolder('/coop-docs', 'member-nid-front')).toBe('/coop-docs/kyc');
    expect(buildImageKitTargetFolder('/coop-docs', 'member-nid-back')).toBe('/coop-docs/kyc');
    expect(buildImageKitTargetFolder('/coop-docs', 'nominee-identity-front')).toBe('/coop-docs/kyc');
    expect(buildImageKitTargetFolder('/coop-docs', 'nominee-identity-back')).toBe('/coop-docs/kyc');

    const decodedFront = validateAndDecodeUpload({
      rawData: `data:image/png;base64,${validPngBytes.toString('base64')}`,
      rawName: 'nid-front.png',
      category: 'member-nid-front',
      subject: 'Bilal Hasan',
    });
    expect(decodedFront.isPdf).toBe(false);
    expect(decodedFront.mimeType).toBe('image/png');
    expect(decodedFront.category).toBe('member-nid-front');

    // Reject identity doc larger than 2 MB (even with valid PNG header)
    const oversizedPng = Buffer.concat([
      validPngBytes,
      Buffer.alloc(2 * 1024 * 1024 + 64, 0),
    ]).toString('base64');
    expect(() =>
      validateAndDecodeUpload({
        rawData: `data:image/png;base64,${oversizedPng}`,
        category: 'nominee-identity-front',
      })
    ).toThrow(/2 MB/);

    // Reject PDF for NID/Birth Reg category
    const validPdfBase64 = Buffer.from('%PDF-1.4\n%%EOF', 'utf8').toString('base64');
    expect(() =>
      validateAndDecodeUpload({
        rawData: `data:application/pdf;base64,${validPdfBase64}`,
        category: 'member-nid-back',
      })
    ).toThrow(/PNG, JPG, or WEBP/i);

    // Reject spoofed PNG header bytes
    const spoofedPng = Buffer.from('NOT_A_PNG_IMAGE_PAYLOAD', 'utf8').toString('base64');
    expect(() =>
      validateAndDecodeUpload({
        rawData: `data:image/png;base64,${spoofedPng}`,
        category: 'nominee-identity-back',
      })
    ).toThrow(/Invalid image file signature/);
  });

  it('requires front & back for NID, makes back optional for Birth Registration, and blocks unsafe URLs', () => {
    const nidValid = validateAndNormalizeNominees(
      [
        {
          name: 'Fatema Begum',
          dateOfBirth: '1975-04-12',
          gender: 'female',
          occupation: 'Homemaker',
          relation: 'Mother',
          nidOrBirthReg: '19751234567890123',
          identityDocType: 'nid',
          identityFrontUrl: '/api/uploads/kyc-nid-front.png',
          identityBackUrl: '/api/uploads/kyc-nid-back.png',
          address: 'Dhanmondi, Dhaka',
        },
      ],
      { requireIdentityDocs: true }
    );
    expect(nidValid.ok).toBe(true);
    if (nidValid.ok) {
      expect(nidValid.nominees[0].identityDocType).toBe('nid');
      expect(nidValid.nominees[0].identityFrontUrl).toBe('/api/uploads/kyc-nid-front.png');
      expect(nidValid.nominees[0].identityBackUrl).toBe('/api/uploads/kyc-nid-back.png');
    }

    const nidMissingBack = validateAndNormalizeNominees(
      [
        {
          name: 'Fatema Begum',
          dateOfBirth: '1975-04-12',
          gender: 'female',
          occupation: 'Homemaker',
          relation: 'Mother',
          nidOrBirthReg: '19751234567890123',
          identityDocType: 'nid',
          identityFrontUrl: '/api/uploads/kyc-nid-front.png',
          address: 'Dhanmondi, Dhaka',
        },
      ],
      { requireIdentityDocs: true }
    );
    expect(nidMissingBack.ok).toBe(false);

    const birthRegOptionalBack = validateAndNormalizeNominees(
      [
        {
          name: 'Zayd Hasan',
          dateOfBirth: '2020-05-01',
          gender: 'male',
          occupation: 'Student',
          relation: 'Son',
          nidOrBirthReg: 'BR-202099887766',
          identityDocType: 'birth_reg',
          identityFrontUrl: '/api/uploads/kyc-birth-front.jpg',
          photoUrl: '/api/uploads/zayd-portrait.jpg',
          address: 'Dhanmondi, Dhaka',
        },
      ],
      { requireIdentityDocs: true }
    );
    expect(birthRegOptionalBack.ok).toBe(true);
    if (birthRegOptionalBack.ok) {
      expect(birthRegOptionalBack.nominees[0].identityDocType).toBe('birth_reg');
      expect(birthRegOptionalBack.nominees[0].identityBackUrl).toBeUndefined();
    }

    const unsafeDocUrl = validateAndNormalizeNominees(
      [
        {
          name: 'Fatema Begum',
          dateOfBirth: '1975-04-12',
          gender: 'female',
          occupation: 'Homemaker',
          relation: 'Mother',
          nidOrBirthReg: '19751234567890123',
          identityDocType: 'birth_reg',
          identityFrontUrl: 'javascript:alert(1)',
          address: 'Dhanmondi, Dhaka',
        },
      ],
      { requireIdentityDocs: true }
    );
    expect(unsafeDocUrl.ok).toBe(false);
  });

  it('extracts Bangladesh district names for member directory without exposing full street addresses', () => {
    expect(
      extractBdDistrict(
        {
          careOf: 'Karim',
          villageRoadHouse: 'House 14, Road 5',
          division: 'Rajshahi',
          district: 'Bogura',
          upazila: 'Bogura Sadar',
          postOffice: 'Bogura',
          postCode: '5800',
        },
        'House 14, Road 5, Bogura'
      )
    ).toBe('Bogura');

    expect(
      extractBdDistrict(
        undefined,
        'C/O: Karim, House 14, Road 5, P.O: Jigatola (1209), P.S/Upazila: Dhanmondi, Dist: Dhaka, Div: Dhaka'
      )
    ).toBe('Dhaka');

    expect(extractBdDistrict(undefined, 'Road 9, Nasirabad, Chittagong')).toBe('Chattogram');
    expect(extractBdDistrict(undefined, 'Sector 7, Uttara, Dhaka')).toBe('Dhaka');
    expect(extractBdDistrict(undefined, 'House 12, Flat 4B')).toBeUndefined();
  });
});







