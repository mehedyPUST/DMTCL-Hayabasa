import { describe, expect, it } from 'vitest';
import {
  archiveAndRenewCommitteeTermInState,
  buildCommitteesOverview,
  buildDashboardOverview,
  calculateCommitteeEndDate,
  createCommitteeTermInState,
  removeCommitteeMemberInState,
  updateCommitteeTermInState,
} from '../src/server/cooperativeService.ts';
import { getMemberCommitteeAccess } from '../src/server/loanWorkflowService.ts';
import type { StoredUser, DatabaseState } from '../src/server/database.ts';
import type { PublicUser } from '../src/types/cooperative.ts';

function makeUser(overrides: Partial<StoredUser> = {}): StoredUser {
  return {
    id: 'usr-1',
    name: 'General Member One',
    email: 'member1@example.com',
    passwordHash: 'hash',
    role: 'member',
    roles: ['member'],
    memberCode: 'AC001',
    status: 'active',
    joinedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeActor(): PublicUser {
  return {
    id: 'usr-admin',
    name: 'Site Admin',
    email: 'admin@example.com',
    role: 'admin',
    roles: ['admin', 'member'],
    memberCode: 'AC000',
    status: 'active',
    joinedAt: '2026-01-01T00:00:00.000Z',
    notificationPreferences: {
      inAppAlerts: true,
      emailBallots: true,
      emailRepayments: true,
      soundEnabled: false,
    },
  };
}

function makeVault(users: StoredUser[]): DatabaseState {
  return {
    users,
    fundConfig: {
      id: 'default-config',
      fundName: 'Amanah Cooperative',
      currency: 'BDT',
      monthlyContributionAmount: 3000,
      maxLoanAmount: 50000,
      maxInstallmentMonths: 10,
      voteThresholdNumerator: 3,
      voteThresholdDenominator: 4,
      maturityDate: '2036-12-31',
      projectStartDate: '2026-01-01',
      halalInvestmentThesis: 'Halal cooperative fund',
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'System',
    },
    contributions: [],
    loans: [],
    halalProjects: [],
    emailNotifications: [],
    auditLogs: [],
    committeeTerms: [],
  };
}

describe('Organizational structure & 1-year committees', () => {
  it('computes exact 1-year committee end dates', () => {
    expect(calculateCommitteeEndDate('2026-01-01')).toBe('2026-12-31');
    expect(calculateCommitteeEndDate('2026-05-15')).toBe('2027-05-14');
  });

  it('enforces General Member eligibility and seat caps (Shura 5, Accounts 4, Bank Holders 3)', () => {
    const pureAdmin = makeUser({
      id: 'pure-admin',
      name: 'Pure Site Admin',
      role: 'admin',
      roles: ['admin'],
      memberCode: 'AC000',
    });
    const dualManagerMember = makeUser({
      id: 'mgr-1',
      name: 'Committee Eligible Member',
      role: 'member',
      roles: ['member'],
      memberCode: 'AC001',
    });
    const dualAdminMember = makeUser({
      id: 'adm-mem',
      name: 'Admin Plus Member',
      role: 'admin',
      roles: ['admin', 'member'],
      memberCode: 'AC002',
    });
    const generalMembers = Array.from({ length: 6 }, (_, idx) =>
      makeUser({
        id: `mem-${idx + 3}`,
        name: `Member ${idx + 3}`,
        memberCode: `AC00${idx + 3}`,
      })
    );

    const state = makeVault([pureAdmin, dualManagerMember, dualAdminMember, ...generalMembers]);
    const actor = makeActor();

    // Pure admin without General Member role cannot sit on a committee
    expect(() =>
      createCommitteeTermInState(state, actor, {
        startDate: '2026-01-01',
        shuraMemberIds: ['pure-admin'],
      })
    ).toThrow(/General Member/i);

    // Seat limits enforced: Shura max 5, Accounts max 4, Bank Holders max 3
    expect(() =>
      createCommitteeTermInState(state, actor, {
        startDate: '2026-01-01',
        shuraMemberIds: ['mem-3', 'mem-4', 'mem-5', 'mem-6', 'mem-7', 'mem-8'],
      })
    ).toThrow(/maximum 5/i);

    expect(() =>
      createCommitteeTermInState(state, actor, {
        startDate: '2026-01-01',
        accountsMemberIds: ['mem-3', 'mem-4', 'mem-5', 'mem-6', 'mem-7'],
      })
    ).toThrow(/maximum 4/i);

    expect(() =>
      createCommitteeTermInState(state, actor, {
        startDate: '2026-01-01',
        bankHolderMemberIds: ['mem-3', 'mem-4', 'mem-5', 'mem-6'],
      })
    ).toThrow(/maximum 3/i);

    // Duplicate member inside same committee rejected
    expect(() =>
      createCommitteeTermInState(state, actor, {
        startDate: '2026-01-01',
        shuraMemberIds: ['mem-3', 'mem-3'],
      })
    ).toThrow(/Duplicate/i);

    // Valid formation with 5 Shura, 4 Accounts, 3 Bank Holders (including dual-role General Members)
    const created = createCommitteeTermInState(state, actor, {
      title: 'Year 1 Committee',
      startDate: '2026-01-01',
      shuraMemberIds: ['mgr-1', 'adm-mem', 'mem-3', 'mem-4', 'mem-5'],
      accountsMemberIds: ['mem-3', 'mem-4', 'mem-6', 'mem-7'],
      bankHolderMemberIds: ['mem-5', 'mem-6', 'mem-8'],
    });

    expect(created.termNumber).toBe(1);
    expect(created.endDate).toBe('2026-12-31');
    expect(created.shuraMembers).toHaveLength(5);
    expect(created.accountsMembers).toHaveLength(4);
    expect(created.bankHolderMembers).toHaveLength(3);
  });

  it('archives completed 1-year committees into History when forming a new committee', () => {
    const members = Array.from({ length: 8 }, (_, idx) =>
      makeUser({
        id: `m-${idx + 1}`,
        name: `Member ${idx + 1}`,
        memberCode: `AC00${idx + 1}`,
      })
    );
    const state = makeVault(members);
    const actor = makeActor();

    const term1 = createCommitteeTermInState(
      state,
      actor,
      {
        title: 'Term #1 (2026)',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        shuraMemberIds: ['m-1', 'm-2', 'm-3', 'm-4', 'm-5'],
        accountsMemberIds: ['m-2', 'm-3', 'm-4', 'm-6'],
        bankHolderMemberIds: ['m-1', 'm-7', 'm-8'],
      },
      new Date('2026-01-01T00:00:00.000Z')
    );

    // Before expiry
    const midYearOverview = buildCommitteesOverview(state, new Date('2026-06-15T00:00:00.000Z'));
    expect(midYearOverview.activeTerm?.id).toBe(term1.id);
    expect(midYearOverview.historyTerms).toHaveLength(0);
    expect(midYearOverview.isActiveTermExpired).toBe(false);

    // After 1 year completes
    const yearEndOverview = buildCommitteesOverview(state, new Date('2027-01-02T00:00:00.000Z'));
    expect(yearEndOverview.isActiveTermExpired).toBe(true);

    // Archive Term 1 and start Term 2
    const { archivedTerm, newTerm } = archiveAndRenewCommitteeTermInState(
      state,
      actor,
      term1.id,
      {
        shuraMemberIds: ['m-4', 'm-5', 'm-6', 'm-7', 'm-8'],
        accountsMemberIds: ['m-1', 'm-5', 'm-7', 'm-8'],
        bankHolderMemberIds: ['m-2', 'm-3', 'm-4'],
      },
      new Date('2027-01-02T00:00:00.000Z')
    );

    expect(archivedTerm.status).toBe('archived');
    expect(archivedTerm.archivedBy).toBe(actor.name);
    expect(newTerm.termNumber).toBe(2);
    expect(newTerm.startDate).toBe('2027-01-01');
    expect(newTerm.endDate).toBe('2027-12-31');

    // Archived history cannot be edited
    expect(() =>
      updateCommitteeTermInState(state, actor, archivedTerm.id, { title: 'Tampered' })
    ).toThrow(/Archived/i);

    const postRenewal = buildCommitteesOverview(state, new Date('2027-02-01T00:00:00.000Z'));
    expect(postRenewal.activeTerm?.id).toBe(newTerm.id);
    expect(postRenewal.historyTerms).toHaveLength(1);
    expect(postRenewal.historyTerms[0].id).toBe(term1.id);
    expect(postRenewal.historyTerms[0].shuraMembers.map((m) => m.memberId)).toEqual([
      'm-1',
      'm-2',
      'm-3',
      'm-4',
      'm-5',
    ]);
  });

  it('enforces 1-person Bank Holder SMS Receiver designation and allows admin removal of committee members', () => {
    const members = Array.from({ length: 8 }, (_, idx) =>
      makeUser({
        id: `m-${idx + 1}`,
        name: `Member ${idx + 1}`,
        memberCode: `AC00${idx + 1}`,
      })
    );
    const state = makeVault(members);
    const actor = makeActor();

    // SMS receiver must be seated inside bankHolderMemberIds
    expect(() =>
      createCommitteeTermInState(state, actor, {
        startDate: '2026-01-01',
        shuraMemberIds: ['m-1', 'm-2', 'm-3', 'm-4', 'm-5'],
        accountsMemberIds: ['m-2', 'm-3', 'm-4'],
        bankHolderMemberIds: ['m-5', 'm-6', 'm-7'],
        smsReceiverMemberId: 'm-8',
      })
    ).toThrow(/Bank Account Holders/i);

    const term = createCommitteeTermInState(state, actor, {
      title: 'Term #1',
      startDate: '2026-01-01',
      shuraMemberIds: ['m-1', 'm-2', 'm-3', 'm-4', 'm-5'],
      accountsMemberIds: ['m-2', 'm-3', 'm-4'],
      bankHolderMemberIds: ['m-5', 'm-6', 'm-7'],
      smsReceiverMemberId: 'm-6',
    });

    expect(term.smsReceiverMemberId).toBe('m-6');
    expect(term.bankHolderMembers.filter((m) => m.isSmsReceiver).map((m) => m.memberId)).toEqual([
      'm-6',
    ]);

    const smsAccess = getMemberCommitteeAccess(state, 'm-6');
    expect(smsAccess.hasDesignatedSmsReceiver).toBe(true);
    expect(smsAccess.isBankHolderMember).toBe(true);
    expect(smsAccess.isSmsReceiver).toBe(true);

    const otherBankHolderAccess = getMemberCommitteeAccess(state, 'm-5');
    expect(otherBankHolderAccess.hasDesignatedSmsReceiver).toBe(true);
    expect(otherBankHolderAccess.isBankHolderMember).toBe(true);
    expect(otherBankHolderAccess.isSmsReceiver).toBe(false);

    const receiverOverview = buildDashboardOverview(state, {
      ...members[5],
      notificationPreferences: makeActor().notificationPreferences,
    });
    expect(receiverOverview.personal.isSmsReceiver).toBe(true);
    expect(receiverOverview.personal.hasDesignatedSmsReceiver).toBe(true);
    expect(receiverOverview.personal.smsReceiverMemberName).toBe('Member 6');

    // Remove a member from Shura
    const afterShuraRemove = removeCommitteeMemberInState(state, actor, term.id, 'shura', 'm-1');
    expect(afterShuraRemove.shuraMembers.map((m) => m.memberId)).toEqual([
      'm-2',
      'm-3',
      'm-4',
      'm-5',
    ]);
    expect(state.auditLogs.some((log) => log.action === 'COMMITTEE_MEMBER_REMOVED')).toBe(true);

    // Removing the designated SMS Receiver from Bank Holders clears smsReceiverMemberId cleanly
    const afterSmsRemove = removeCommitteeMemberInState(
      state,
      actor,
      term.id,
      'bank_holders',
      'm-6'
    );
    expect(afterSmsRemove.bankHolderMembers.map((m) => m.memberId)).toEqual(['m-5', 'm-7']);
    expect(afterSmsRemove.smsReceiverMemberId).toBeUndefined();
    expect(getMemberCommitteeAccess(state, 'm-6').isSmsReceiver).toBe(false);
    expect(getMemberCommitteeAccess(state, 'm-5').hasDesignatedSmsReceiver).toBe(false);

    // Removing a non-seated member throws
    expect(() =>
      removeCommitteeMemberInState(state, actor, term.id, 'accounts', 'm-8')
    ).toThrow(/not currently assigned/i);
  });

  it('allows setting automatic 1-year or custom effective period only when all 12 committee seats are filled', () => {
    const members = Array.from({ length: 8 }, (_, idx) =>
      makeUser({
        id: `m-${idx + 1}`,
        name: `Member ${idx + 1}`,
        memberCode: `AC00${idx + 1}`,
      })
    );
    const state = makeVault(members);
    const actor = makeActor();

    // Create active term with 11/12 seats (Accounts has 3/4)
    const term = createCommitteeTermInState(state, actor, {
      title: 'Term #1',
      startDate: '2026-01-01',
      shuraMemberIds: ['m-1', 'm-2', 'm-3', 'm-4', 'm-5'],
      accountsMemberIds: ['m-2', 'm-3', 'm-4'],
      bankHolderMemberIds: ['m-5', 'm-6', 'm-7'],
    });

    // Partial roster cannot update effective period dates
    expect(() =>
      updateCommitteeTermInState(state, actor, term.id, {
        startDate: '2026-03-01',
        endDateMode: 'auto',
      })
    ).toThrow(/all 12 committee seats must be filled/i);

    // Updating title/notes without touching dates on a partial roster remains allowed
    const renamed = updateCommitteeTermInState(state, actor, term.id, {
      title: 'Term #1 Draft',
    });
    expect(renamed.title).toBe('Term #1 Draft');

    // Fill the 12th seat AND set automatic 1-year effective period in the same update
    const autoFull = updateCommitteeTermInState(state, actor, term.id, {
      accountsMemberIds: ['m-2', 'm-3', 'm-4', 'm-8'],
      startDate: '2026-04-01',
      endDateMode: 'auto',
    });
    expect(autoFull.accountsMembers).toHaveLength(4);
    expect(autoFull.startDate).toBe('2026-04-01');
    expect(autoFull.endDate).toBe('2027-03-31');

    // Full 12/12 committee can set a custom effective end date
    const customFull = updateCommitteeTermInState(state, actor, term.id, {
      startDate: '2026-04-01',
      endDate: '2027-06-30',
      endDateMode: 'custom',
    });
    expect(customFull.startDate).toBe('2026-04-01');
    expect(customFull.endDate).toBe('2027-06-30');

    // Custom end date earlier than start date is rejected
    expect(() =>
      updateCommitteeTermInState(state, actor, term.id, {
        startDate: '2026-04-01',
        endDate: '2026-03-15',
        endDateMode: 'custom',
      })
    ).toThrow(/earlier than start date/i);
  });
});
