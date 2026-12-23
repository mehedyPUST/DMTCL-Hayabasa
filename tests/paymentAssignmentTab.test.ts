import { describe, expect, it } from 'vitest';
import enMessages from '../src/i18n/messages/en.json';
import bnMessages from '../src/i18n/messages/bn.json';
import type {
  Saving,
  EncryptedEnvelope,
  FundConfig,
  QardHasanRequest,
  P2pPaymentAssignment,
  PublicUser,
} from '../src/types/cooperative.ts';
import {
  normalizeRequestedDashboardSection,
  resolveRoleAccessForSessionRole,
} from '../src/utils/navigation.ts';
import { buildMemberPaymentAssignmentSummary } from '../src/utils/paymentAssignmentSummary.ts';

const DUMMY_ENVELOPE: EncryptedEnvelope = {
  iv: '0000000000000000',
  tag: '0000000000000000',
  ciphertext: 'test-ciphertext',
  keyVersion: 'v1',
};

function makeFundConfig(): FundConfig {
  return {
    id: 'default-config',
    fundName: 'Amanah Co-op',
    currency: 'BDT',
    monthlySavingAmount: 3000,
    maxQardHasanAmount: 50000,
    maxInstallmentMonths: 10,
    voteThresholdNumerator: 3,
    voteThresholdDenominator: 4,
    maturityDate: '2036-12-31',
    halalInvestmentThesis: 'Halal capital',
    updatedAt: '2026-12-01T00:00:00.000Z',
    updatedBy: 'Admin',
    projectStartDate: '2026-11-01',
    centralAccount: {
      channel: 'bank',
      bankOrProvider: 'Islami Bank Bangladesh PLC',
      accountName: 'Amanah Co-op Central Fund',
      accountNumber: '205012345678901',
      branch: 'Dhanmondi',
      routingNumber: '125261183',
    },
  };
}

function makeMember(id = 'u-member-1'): PublicUser {
  return {
    id,
    memberCode: 'AC005',
    name: 'Tariq Rahman',
    email: 'tariq@example.com',
    role: 'member',
    roles: ['member'],
    status: 'active',
    joinedAt: '2026-11-01T00:00:00.000Z',
  };
}

describe('My Amanah Monthly Payment Assignment tab & defaults', () => {
  it('defaults ?page=my-amanah without ?tab= to payment-assignment while preserving explicit tabs', () => {
    const memberAccess = resolveRoleAccessForSessionRole('member');

    expect(
      normalizeRequestedDashboardSection('my-amanah', null, memberAccess)
    ).toMatchObject({
      section: 'my-amanah',
      myAmanahTab: 'payment-assignment',
      wasRedirected: false,
    });

    expect(
      normalizeRequestedDashboardSection('my-amanah', 'overview', memberAccess)
    ).toMatchObject({
      section: 'my-amanah',
      myAmanahTab: 'overview',
      wasRedirected: false,
    });

    expect(
      normalizeRequestedDashboardSection('my-amanah', 'savings', memberAccess)
    ).toMatchObject({
      section: 'my-amanah',
      myAmanahTab: 'savings',
      wasRedirected: false,
    });

    expect(
      normalizeRequestedDashboardSection('my-amanah', 'qard-hasan', memberAccess)
    ).toMatchObject({
      section: 'my-amanah',
      myAmanahTab: 'qard-hasan',
      wasRedirected: false,
    });
  });

  it('flags empty P2P assignments and computes full central payable due', () => {
    const user = makeMember();
    const config = makeFundConfig();
    const novPaid: Saving = {
      id: 'c-nov',
      userId: user.id,
      memberName: user.name,
      memberCode: user.memberCode,
      amount: 3000,
      billingMonth: '2026-11',
      channel: 'bank',
      providerName: 'Islami Bank Bangladesh PLC',
      maskedReference: 'TRX-1',
      encryptedDetails: DUMMY_ENVELOPE,
      status: 'approved',
      submittedAt: '2026-11-05T10:00:00.000Z',
      entryHash: 'hash-1',
    };

    const summary = buildMemberPaymentAssignmentSummary({
      user,
      config,
      savings: [novPaid],
      qardHasans: [],
      p2pAssignments: [],
      referenceDate: new Date('2026-12-15T06:00:00Z'),
    });

    expect(summary.hasNoActiveP2pAssignments).toBe(true);
    expect(summary.activeAssignedP2p).toEqual([]);
    expect(summary.currentBillingMonth).toBe('2026-12');
    expect(summary.currentMonthTarget).toBe(3000);
    expect(summary.remainingCentralSavingsPayable).toBe(3000);
    expect(summary.totalRemainingCentralPayable).toBe(3000);
    expect(summary.hasCentralObligation).toBe(true);
  });

  it('tracks active Accounts Committee P2P assignments, batches, and partial central remainder', () => {
    const user = makeMember('u-1');
    const config = makeFundConfig();
    const novPaid: Saving = {
      id: 'c-nov',
      userId: user.id,
      memberName: user.name,
      memberCode: user.memberCode,
      amount: 3000,
      billingMonth: '2026-11',
      channel: 'mfs',
      providerName: 'bKash',
      maskedReference: 'TRX-N',
      encryptedDetails: DUMMY_ENVELOPE,
      status: 'approved',
      submittedAt: '2026-11-06T10:00:00.000Z',
      entryHash: 'hash-2',
    };

    const qardHasan: QardHasanRequest = {
      id: 'qard-hasan-active-1',
      applicationId: 'QH-2026-001',
      borrowerId: user.id,
      borrowerName: user.name,
      borrowerCode: user.memberCode,
      amount: 10000,
      purpose: 'Medical',
      installmentMonths: 5,
      monthlyInstallment: 2000,
      encryptedSensitiveNotes: DUMMY_ENVELOPE,
      eligibilitySnapshot: {
        noActiveQardHasan: true,
        noOverdueInstallments: true,
        beforeMaturityDate: true,
        eligible: true,
        reasons: [],
      },
      status: 'active',
      requestedAt: '2026-11-02T00:00:00.000Z',
      votes: [],
      requiredApprovals: 5,
      totalEligibleVoters: 10,
      totalRepaid: 0,
      remainingBalance: 10000,
      entryHash: 'hash-qard-hasan-1',
      installments: [
        {
          installmentNumber: 1,
          dueDate: '2026-12-10',
          amount: 2000,
          paidAmount: 0,
          status: 'scheduled',
        },
      ],
    };

    const assignments: P2pPaymentAssignment[] = [
      {
        id: 'p2p-1',
        batchGroupId: 'batch-1',
        paymentType: 'saving',
        payerUserId: user.id,
        payerName: user.name,
        payerCode: user.memberCode,
        targetQardHasanId: 'qard-hasan-borrower-9',
        targetApplicationId: 'QH-2026-009',
        recipientUserId: 'u-9',
        recipientName: 'Sadia Khan',
        recipientCode: 'AC009',
        recipientChannel: 'mfs',
        recipientProvider: 'bKash',
        recipientAccountFull: '01755556666',
        assignedAmount: 2000,
        isPartial: true,
        billingMonth: '2026-12',
        billingMonths: ['2026-12'],
        savingAllocations: [{ billingMonth: '2026-12', amount: 2000 }],
        status: 'assigned',
        assignedById: 'u-accounts',
        assignedByName: 'Accounts Lead',
        createdAt: '2026-12-10T08:00:00.000Z',
        updatedAt: '2026-12-10T08:00:00.000Z',
      },
      {
        id: 'p2p-2',
        batchGroupId: 'batch-1',
        paymentType: 'installment',
        payerUserId: user.id,
        payerName: user.name,
        payerCode: user.memberCode,
        targetQardHasanId: 'qard-hasan-borrower-9',
        targetApplicationId: 'QH-2026-009',
        recipientUserId: 'u-9',
        recipientName: 'Sadia Khan',
        recipientCode: 'AC009',
        recipientChannel: 'mfs',
        recipientProvider: 'bKash',
        recipientAccountFull: '01755556666',
        assignedAmount: 2000,
        isPartial: false,
        installmentNumber: 1,
        installmentNumbers: [1],
        installmentAllocations: [{ installmentNumber: 1, amount: 2000, dueDate: '2026-12-10' }],
        status: 'assigned',
        assignedById: 'u-accounts',
        assignedByName: 'Accounts Lead',
        createdAt: '2026-12-10T08:01:00.000Z',
        updatedAt: '2026-12-10T08:01:00.000Z',
      },
      {
        id: 'p2p-other-user',
        paymentType: 'saving',
        payerUserId: 'u-2',
        payerName: 'Other Member',
        payerCode: 'AC006',
        targetQardHasanId: 'qard-hasan-borrower-9',
        recipientUserId: 'u-9',
        recipientName: 'Sadia Khan',
        recipientCode: 'AC009',
        assignedAmount: 3000,
        isPartial: false,
        billingMonth: '2026-12',
        status: 'assigned',
        assignedById: 'u-accounts',
        assignedByName: 'Accounts Lead',
        createdAt: '2026-12-10T08:02:00.000Z',
        updatedAt: '2026-12-10T08:02:00.000Z',
      },
    ];

    const summary = buildMemberPaymentAssignmentSummary({
      user,
      config,
      savings: [novPaid],
      qardHasans: [qardHasan],
      p2pAssignments: assignments,
      referenceDate: new Date('2026-12-15T06:00:00Z'),
    });

    expect(summary.hasNoActiveP2pAssignments).toBe(false);
    expect(summary.activeAssignedP2p).toHaveLength(2);
    expect(summary.activeAssignedP2p[0].batchSiblingCount).toBe(2);
    expect(summary.activeAssignedP2p[0].batchTotalAmount).toBe(4000);
    expect(summary.openAssignedSavingsP2p).toBe(2000);
    expect(summary.openAssignedKistiP2p).toBe(2000);
    expect(summary.totalOpenP2pAssignedAmount).toBe(4000);
    expect(summary.remainingCentralSavingsPayable).toBe(1000);
    expect(summary.remainingCentralKistiPayable).toBe(0);
    expect(summary.totalRemainingCentralPayable).toBe(1000);
  });

  it('keeps EN and BN translation keys in parity for MyAmanah and paymentAssignment', () => {
    const enRoot = Object.keys(enMessages.MyAmanah).sort();
    const bnRoot = Object.keys(bnMessages.MyAmanah).sort();
    expect(enRoot).toEqual(bnRoot);

    const enPanel = Object.keys(enMessages.MyAmanah.paymentAssignment).sort();
    const bnPanel = Object.keys(bnMessages.MyAmanah.paymentAssignment).sort();
    expect(enPanel).toEqual(bnPanel);
  });
});
