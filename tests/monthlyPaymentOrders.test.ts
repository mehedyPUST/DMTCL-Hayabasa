import { describe, expect, it } from 'vitest';
import type {
  Saving,
  EncryptedEnvelope,
  FundConfig,
  QardHasanRequest,
  P2pPaymentAssignment,
  PublicUser,
} from '../src/types/cooperative.ts';
import type { P2pDuesCalculationSource } from '../src/utils/p2pDues.ts';
import {
  buildMonthlyOrderRef,
  buildMonthlyPaymentOrdersReport,
} from '../src/utils/monthlyPaymentOrders.ts';

const DUMMY_ENVELOPE: EncryptedEnvelope = {
  iv: '0000000000000000',
  tag: '0000000000000000',
  ciphertext: 'dummy',
  keyVersion: 'v1',
};

function makeConfig(): FundConfig {
  return {
    id: 'default-config',
    fundName: 'Amanah Cooperative',
    currency: 'BDT',
    projectStartDate: '2026-10-01',
    monthlySavingAmount: 3000,
    monthlyDueDay: 10,
    maxQardHasanAmount: 50000,
    qardHasanSavingsCapPct: 75,
    maxInstallmentMonths: 10,
    voteThresholdNumerator: 2,
    voteThresholdDenominator: 3,
    maturityDate: '2035-12-31',
    halalInvestmentThesis: 'Vision-36',
    centralAccount: {
      channel: 'bank',
      bankOrProvider: 'Islami Bank Bangladesh PLC',
      accountName: 'Amanah Cooperative Fund',
      accountNumber: '20501122334455',
      branch: 'Motijheel',
      routingNumber: '125271234',
    },
    updatedAt: '2026-10-01T00:00:00.000Z',
    updatedBy: 'Admin',
  };
}

function makeUser(
  id: string,
  memberCode: string,
  name: string,
  role: 'admin' | 'member' = 'member'
): PublicUser {
  return {
    id,
    name,
    email: `${memberCode.toLowerCase()}@example.com`,
    memberCode,
    role,
    roles: [role],
    status: 'active',
    joinedAt: '2026-10-01T00:00:00.000Z',
  };
}

function makeApprovedSaving(
  id: string,
  userId: string,
  memberCode: string,
  billingMonth: string,
  amount = 3000
): Saving {
  return {
    id,
    userId,
    memberName: memberCode,
    memberCode,
    amount,
    billingMonth,
    channel: 'bank',
    providerName: 'Islami Bank',
    maskedReference: `••••${id}`,
    encryptedDetails: DUMMY_ENVELOPE,
    status: 'approved',
    submittedAt: `${billingMonth}-05T08:00:00.000Z`,
    entryHash: `hash-${id}`,
  };
}

describe('monthlyPaymentOrders', () => {
  const referenceDate = new Date('2026-12-15T06:00:00.000Z');

  it('builds deterministic order references', () => {
    expect(buildMonthlyOrderRef('2026-12', 'AC-007')).toBe('PO-202612-AC007');
    expect(buildMonthlyOrderRef('2026-11', 'AC052')).toBe('PO-202611-AC052');
  });

  it('computes settled, central_due, p2p_assigned, split, and in_review rows accurately', () => {
    const admin = makeUser('u-admin', 'AC-000', 'System Admin', 'admin');
    const settled = makeUser('u-1', 'AC-001', 'Amina Settled');
    const centralDue = makeUser('u-2', 'AC-002', 'Bilal Central');
    const p2pFull = makeUser('u-3', 'AC-003', 'Karim P2P');
    const splitUser = makeUser('u-4', 'AC-004', 'Zayd Split');
    const reviewUser = makeUser('u-5', 'AC-005', 'Nadia Review');

    const savings: Saving[] = [
      // AC-001 paid all 3 months (Oct, Nov, Dec)
      makeApprovedSaving('c1', settled.id, settled.memberCode, '2026-10'),
      makeApprovedSaving('c2', settled.id, settled.memberCode, '2026-11'),
      makeApprovedSaving('c3', settled.id, settled.memberCode, '2026-12'),
      // AC-002 paid Oct, Nov (owes Dec = 3000 central)
      makeApprovedSaving('c4', centralDue.id, centralDue.memberCode, '2026-10'),
      makeApprovedSaving('c5', centralDue.id, centralDue.memberCode, '2026-11'),
      // AC-003 paid Oct, Nov (owes Dec = 3000, fully assigned via P2P)
      makeApprovedSaving('c6', p2pFull.id, p2pFull.memberCode, '2026-10'),
      makeApprovedSaving('c7', p2pFull.id, p2pFull.memberCode, '2026-11'),
      // AC-004 paid Oct, Nov (owes Dec = 3000 savings + 2000 kisti = 5000; 1500 P2P assigned => split)
      makeApprovedSaving('c8', splitUser.id, splitUser.memberCode, '2026-10'),
      makeApprovedSaving('c9', splitUser.id, splitUser.memberCode, '2026-11'),
      // AC-005 paid Oct, Nov, and Dec is awaiting recipient acknowledgement (in_review)
      makeApprovedSaving('c10', reviewUser.id, reviewUser.memberCode, '2026-10'),
      makeApprovedSaving('c11', reviewUser.id, reviewUser.memberCode, '2026-11'),
      {
        ...makeApprovedSaving('c12', reviewUser.id, reviewUser.memberCode, '2026-12'),
        status: 'awaiting_recipient_ack',
        settlementChannel: 'p2p',
        p2pAssignmentId: 'p2p-3',
      },
    ];

    const qardHasans: QardHasanRequest[] = [
      {
        id: 'qard-hasan-zayd',
        applicationId: 'APP-ACT-4',
        borrowerId: splitUser.id,
        borrowerName: splitUser.name,
        borrowerCode: splitUser.memberCode,
        amount: 4000,
        installmentMonths: 2,
        monthlyInstallment: 2000,
        purpose: 'Medical support',
        urgencyLevel: 'normal',
        priorityScore: 2000,
        encryptedSensitiveNotes: DUMMY_ENVELOPE,
        status: 'active',
        requestedAt: '2026-11-01T00:00:00.000Z',
        disbursedAt: '2026-11-05T00:00:00.000Z',
        votes: [],
        requiredApprovals: 1,
        totalEligibleVoters: 1,
        shuraReviews: [],
        installments: [
          {
            installmentNumber: 1,
            dueDate: '2026-12-10',
            amount: 2000,
            status: 'overdue',
            paidAmount: 0,
          },
          {
            installmentNumber: 2,
            dueDate: '2027-01-10',
            amount: 2000,
            status: 'scheduled',
            paidAmount: 0,
          },
        ],
        totalRepaid: 0,
        remainingBalance: 4000,
        eligibilitySnapshot: {
          noActiveQardHasan: true,
          noOverdueInstallments: true,
          overdueCount: 0,
          beforeMaturityDate: true,
          eligible: true,
          reasons: [],
        },
        entryHash: 'h-qard-hasan-zayd',
      },
    ];

    const p2pAssignments: P2pPaymentAssignment[] = [
      {
        id: 'p2p-1',
        paymentType: 'saving',
        payerUserId: p2pFull.id,
        payerName: p2pFull.name,
        payerCode: p2pFull.memberCode,
        targetQardHasanId: 'qard-hasan-target-1',
        recipientUserId: settled.id,
        recipientName: settled.name,
        recipientCode: settled.memberCode,
        recipientChannel: 'mfs',
        recipientProvider: 'bKash',
        recipientAccountMasked: '••••7890',
        assignedAmount: 3000,
        billingMonth: '2026-12',
        billingMonths: ['2026-12'],
        status: 'assigned',
        note: 'Direct payout to Amina',
        assignedById: admin.id,
        assignedByName: admin.name,
        assignedByCode: admin.memberCode,
        createdAt: '2026-12-02T08:00:00.000Z',
        updatedAt: '2026-12-02T08:00:00.000Z',
      },
      {
        id: 'p2p-2',
        paymentType: 'saving',
        payerUserId: splitUser.id,
        payerName: splitUser.name,
        payerCode: splitUser.memberCode,
        targetQardHasanId: 'qard-hasan-target-1',
        recipientUserId: settled.id,
        recipientName: settled.name,
        recipientCode: settled.memberCode,
        recipientChannel: 'bank',
        recipientProvider: 'Dutch-Bangla Bank',
        recipientAccountMasked: '••••4321',
        assignedAmount: 1500,
        isPartial: true,
        billingMonth: '2026-12',
        billingMonths: ['2026-12'],
        status: 'assigned',
        note: 'Partial P2P split for December',
        assignedById: admin.id,
        assignedByName: admin.name,
        assignedByCode: admin.memberCode,
        createdAt: '2026-12-03T08:00:00.000Z',
        updatedAt: '2026-12-03T08:00:00.000Z',
      },
      {
        id: 'p2p-3',
        paymentType: 'saving',
        payerUserId: reviewUser.id,
        payerName: reviewUser.name,
        payerCode: reviewUser.memberCode,
        targetQardHasanId: 'qard-hasan-target-1',
        recipientUserId: settled.id,
        recipientName: settled.name,
        recipientCode: settled.memberCode,
        recipientChannel: 'mfs',
        recipientProvider: 'Nagad',
        recipientAccountMasked: '••••9911',
        assignedAmount: 3000,
        billingMonth: '2026-12',
        billingMonths: ['2026-12'],
        status: 'submitted',
        assignedById: admin.id,
        assignedByName: admin.name,
        assignedByCode: admin.memberCode,
        createdAt: '2026-12-03T08:00:00.000Z',
        updatedAt: '2026-12-04T08:00:00.000Z',
      },
    ];

    const source: P2pDuesCalculationSource = {
      fundConfig: makeConfig(),
      users: [admin, settled, centralDue, p2pFull, splitUser, reviewUser],
      savings,
      qardHasans,
      p2pAssignments,
    };

    // 1. Unissued month for regular member: strictly hidden (rows empty, zero summary)
    const unissuedMemberReport = buildMonthlyPaymentOrdersReport(source, {
      requestedMonth: '2026-12',
      viewerUserId: splitUser.id,
      includeDetails: false,
      canIssue: false,
      issuedBatches: [],
      referenceDate,
    });
    expect(unissuedMemberReport.issued).toBe(false);
    expect(unissuedMemberReport.isDraftPreview).toBe(false);
    expect(unissuedMemberReport.canIssue).toBe(false);
    expect(unissuedMemberReport.issuedMeta).toBeNull();
    expect(unissuedMemberReport.rows).toHaveLength(0);
    expect(unissuedMemberReport.summary.totalOrderBeforeP2p).toBe(0);

    // 2. Unissued month for Accounts Committee / Admin: shows draft preview
    const draftStaffReport = buildMonthlyPaymentOrdersReport(source, {
      requestedMonth: '2026-12',
      viewerUserId: admin.id,
      includeDetails: true,
      canIssue: true,
      issuedBatches: [],
      referenceDate,
    });
    expect(draftStaffReport.issued).toBe(false);
    expect(draftStaffReport.isDraftPreview).toBe(true);
    expect(draftStaffReport.canIssue).toBe(true);
    expect(draftStaffReport.rows).toHaveLength(5);

    const issuedBatch = {
      id: 'mpo-2026-12',
      month: '2026-12',
      version: 1,
      status: 'issued' as const,
      issuedAt: '2026-12-05T08:00:00.000Z',
      issuedById: admin.id,
      issuedByName: admin.name,
      issuedByCode: admin.memberCode,
      note: 'Complete transfers by Dec 10.',
      notifiedMemberCount: 5,
      updatedAt: '2026-12-05T08:00:00.000Z',
      updatedById: admin.id,
      updatedByName: admin.name,
      updatedByCode: admin.memberCode,
      snapshotSummary: draftStaffReport.summary,
    };

    const staffReport = buildMonthlyPaymentOrdersReport(source, {
      requestedMonth: '2026-12',
      viewerUserId: admin.id,
      includeDetails: true,
      canIssue: true,
      issuedBatches: [issuedBatch],
      referenceDate,
    });

    // Admin-only account is excluded from member payment order rows
    expect(staffReport.issued).toBe(true);
    expect(staffReport.isDraftPreview).toBe(false);
    expect(staffReport.issuedMonths).toEqual(['2026-12']);
    expect(staffReport.issuedMeta?.issuedByName).toBe('System Admin');
    expect(staffReport.issuedMeta?.note).toBe('Complete transfers by Dec 10.');
    expect(staffReport.rows).toHaveLength(5);
    expect(staffReport.privacyScoped).toBe(false);
    expect(staffReport.centralAccount?.accountNumber).toBe('20501122334455');

    const byCode = new Map(staffReport.rows.map((r) => [r.memberCode, r]));

    expect(byCode.get('AC-001')?.status).toBe('settled');
    expect(byCode.get('AC-001')?.totalOrderBeforeP2p).toBe(0);

    expect(byCode.get('AC-002')?.status).toBe('central_due');
    expect(byCode.get('AC-002')?.route).toBe('central');
    expect(byCode.get('AC-002')?.totalCentralDue).toBe(3000);

    expect(byCode.get('AC-003')?.status).toBe('p2p_assigned');
    expect(byCode.get('AC-003')?.route).toBe('p2p');
    expect(byCode.get('AC-003')?.totalP2pAssigned).toBe(3000);
    expect(byCode.get('AC-003')?.totalCentralDue).toBe(0);
    expect(byCode.get('AC-003')?.p2pDestinations[0]?.note).toBe('Direct payout to Amina');
    expect(byCode.get('AC-003')?.p2pDestinations[0]?.accountMasked).toBe('••••7890');

    expect(byCode.get('AC-004')?.status).toBe('split');
    expect(byCode.get('AC-004')?.route).toBe('split');
    expect(byCode.get('AC-004')?.orderKind).toBe('both');
    expect(byCode.get('AC-004')?.savingsDueBeforeP2p).toBe(3000);
    expect(byCode.get('AC-004')?.kistiDueBeforeP2p).toBe(2000);
    expect(byCode.get('AC-004')?.totalOrderBeforeP2p).toBe(5000);
    expect(byCode.get('AC-004')?.totalP2pAssigned).toBe(1500);
    expect(byCode.get('AC-004')?.totalCentralDue).toBe(3500);

    expect(byCode.get('AC-005')?.status).toBe('in_review');
    expect(byCode.get('AC-005')?.totalInFlightSubmitted).toBe(3000);

    expect(staffReport.summary).toMatchObject({
      totalMembers: 5,
      membersSettled: 1,
      membersInReview: 1,
      membersCentralDue: 1,
      membersP2pAssigned: 1,
      membersSplit: 1,
      totalSavingsDueBeforeP2p: 9000,
      totalKistiDueBeforeP2p: 2000,
      totalOrderBeforeP2p: 11000,
      totalP2pAssigned: 4500,
      totalCentralDue: 6500,
      totalInFlightSubmitted: 3000,
    });

    // Privacy-scoped member view on issued month: sees own details only, strips other members' PII/notes/accounts
    const memberReport = buildMonthlyPaymentOrdersReport(source, {
      requestedMonth: '2026-12',
      viewerUserId: splitUser.id,
      includeDetails: false,
      canIssue: false,
      issuedBatches: [issuedBatch],
      referenceDate,
    });

    expect(memberReport.issued).toBe(true);
    expect(memberReport.privacyScoped).toBe(true);
    expect(memberReport.issuedMeta?.issuedByCode).toBe('AC-000');
    expect(memberReport.issuedMeta?.issuedByName).toBeUndefined();
    const mByCode = new Map(memberReport.rows.map((r) => [r.memberCode, r]));

    expect(mByCode.get('AC-004')?.isCurrentUser).toBe(true);
    expect(mByCode.get('AC-004')?.memberName).toBe('Zayd Split');
    expect(mByCode.get('AC-004')?.p2pDestinations[0]?.note).toBe('Partial P2P split for December');

    expect(mByCode.get('AC-003')?.isCurrentUser).toBe(false);
    expect(mByCode.get('AC-003')?.memberName).toBeUndefined();
    expect(mByCode.get('AC-003')?.p2pDestinations[0]?.recipientName).toBeUndefined();
    expect(mByCode.get('AC-003')?.p2pDestinations[0]?.accountMasked).toBeUndefined();
    expect(mByCode.get('AC-003')?.p2pDestinations[0]?.note).toBeUndefined();
    expect(mByCode.get('AC-003')?.p2pDestinations[0]?.recipientCode).toBe('AC-001');
  });

  it('clamps future month requests to the current Dhaka month', () => {
    const member = makeUser('u-1', 'AC-001', 'Amina');
    const source: P2pDuesCalculationSource = {
      fundConfig: makeConfig(),
      users: [member],
      savings: [],
      qardHasans: [],
      p2pAssignments: [],
    };

    const report = buildMonthlyPaymentOrdersReport(source, {
      requestedMonth: '2099-05',
      referenceDate,
    });

    expect(report.month).toBe('2026-12');
    expect(report.currentMonthKey).toBe('2026-12');
    expect(report.availableMonths).toEqual(['2026-12', '2026-11', '2026-10']);
  });
});
