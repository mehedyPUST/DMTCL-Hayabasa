import { describe, expect, it } from 'vitest';
import {
  canUserViewPoll,
  canUserVoteOnPoll,
  hydrateDecisionPollForViewer,
  shouldNotifyMemberForPoll,
} from '../src/server/cooperativeService.ts';
import { createEmptyDatabaseState, type StoredUser, type DatabaseState } from '../src/server/database.ts';
import type { DecisionPoll, PublicUser } from '../src/types/cooperative.ts';

function makeStoredUser(id: string, name: string, role: StoredUser['role'] = 'member'): StoredUser {
  return {
    id,
    name,
    email: `${id}@example.com`,
    passwordHash: 'hash',
    role,
    roles: [role],
    memberCode: `M-${id.toUpperCase()}`,
    status: 'active',
    joinedAt: '2027-01-01T00:00:00.000Z',
  };
}

function toPublicUser(u: StoredUser): PublicUser {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    roles: u.roles,
    memberCode: u.memberCode,
    status: u.status,
    joinedAt: u.joinedAt,
  };
}

function buildTestState(): {
  state: DatabaseState;
  admin: StoredUser;
  shura: StoredUser;
  accounts: StoredUser;
  alice: StoredUser;
  bob: StoredUser;
} {
  const state = createEmptyDatabaseState();
  const admin = makeStoredUser('admin', 'Admin User', 'admin');
  const shura = makeStoredUser('shura', 'Shura Lead', 'member');
  const accounts = makeStoredUser('accounts', 'Accounts Lead', 'member');
  const alice = makeStoredUser('alice', 'Alice', 'member');
  const bob = makeStoredUser('bob', 'Bob', 'member');
  state.users = [admin, shura, accounts, alice, bob];
  state.committeeTerms = [
    {
      id: 'term-1',
      termNumber: 1,
      title: 'Term 1',
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      status: 'active',
      createdAt: '2027-01-01T00:00:00.000Z',
      createdBy: 'Admin User',
      updatedAt: '2027-01-01T00:00:00.000Z',
      shuraMembers: [
        {
          memberId: shura.id,
          memberName: shura.name,
          memberCode: shura.memberCode,
          role: shura.role,
          roles: shura.roles,
          assignedAt: '2027-01-01T00:00:00.000Z',
        },
      ],
      accountsMembers: [
        {
          memberId: accounts.id,
          memberName: accounts.name,
          memberCode: accounts.memberCode,
          role: accounts.role,
          roles: accounts.roles,
          assignedAt: '2027-01-01T00:00:00.000Z',
        },
      ],
      bankHolderMembers: [],
    },
  ];
  return { state, admin, shura, accounts, alice, bob };
}

function makeBasePoll(overrides: Partial<DecisionPoll> = {}): DecisionPoll {
  return {
    id: 'poll-1',
    title: 'Test Poll',
    description: 'Testing poll permissions',
    category: 'general',
    options: [
      { id: 'opt-1', label: 'Yes' },
      { id: 'opt-2', label: 'No' },
    ],
    status: 'open',
    voteResultRevealed: false,
    createdById: 'shura',
    createdByName: 'Shura Lead',
    createdAt: '2027-02-01T00:00:00.000Z',
    votes: [
      {
        voterId: 'alice',
        voterName: 'Alice',
        voterRole: 'member',
        optionId: 'opt-1',
        comment: 'Support this',
        castAt: '2027-02-01T01:00:00.000Z',
        signatureHash: 'abcdef1234567890',
      },
      {
        voterId: 'bob',
        voterName: 'Bob',
        voterRole: 'member',
        optionId: 'opt-2',
        comment: 'Need more info',
        castAt: '2027-02-01T02:00:00.000Z',
        signatureHash: '1234567890abcdef',
      },
    ],
    ...overrides,
  };
}

describe('Decision poll privacy and audience permissions', () => {
  it('defaults omitted ballotMode to secret and hides other votes and tallies from members', () => {
    const { state, alice, admin } = buildTestState();
    const poll = makeBasePoll();

    const aliceView = hydrateDecisionPollForViewer(poll, toPublicUser(alice), state);
    expect(aliceView.ballotMode).toBe('secret');
    expect(aliceView.votes).toHaveLength(1);
    expect(aliceView.votes[0].isSelf).toBe(true);
    expect(aliceView.options.every((o) => o.voteCount === undefined)).toBe(true);
    expect(aliceView.adminVoteLedger).toBeUndefined();

    const adminView = hydrateDecisionPollForViewer(poll, toPublicUser(admin), state);
    expect(adminView.options[0].voteCount).toBe(1);
    expect(adminView.adminVoteLedger).toHaveLength(2);
  });

  it('reveals voter names, choices, comments, and live tallies for open polls', () => {
    const { state, alice } = buildTestState();
    const poll = makeBasePoll({ ballotMode: 'open' });

    const aliceView = hydrateDecisionPollForViewer(poll, toPublicUser(alice), state);
    expect(aliceView.ballotMode).toBe('open');
    expect(aliceView.votes).toHaveLength(2);
    expect(aliceView.votes.map((v) => v.voterName)).toEqual(['Alice', 'Bob']);
    expect(aliceView.votes[1].comment).toBe('Need more info');
    expect(aliceView.options.map((o) => o.voteCount)).toEqual([1, 1]);
  });

  it('separates viewer and voter permissions cleanly across committees and selected members', () => {
    const { state, admin, shura, accounts, alice, bob } = buildTestState();
    const poll = makeBasePoll({
      visibilityAudience: 'selected_members',
      visibilityMemberIds: [alice.id],
      voterAudience: 'accounts_committee',
    });

    // View permissions: admin, creator (shura), selected viewer (alice), and eligible voter (accounts)
    expect(canUserViewPoll(poll, state, toPublicUser(admin))).toBe(true);
    expect(canUserViewPoll(poll, state, toPublicUser(shura))).toBe(true);
    expect(canUserViewPoll(poll, state, toPublicUser(alice))).toBe(true);
    expect(canUserViewPoll(poll, state, toPublicUser(accounts))).toBe(true);
    expect(canUserViewPoll(poll, state, toPublicUser(bob))).toBe(false);

    // Vote permissions: only accounts committee can vote
    expect(canUserVoteOnPoll(poll, state, toPublicUser(accounts))).toBe(true);
    expect(canUserVoteOnPoll(poll, state, toPublicUser(alice))).toBe(false);
    expect(canUserVoteOnPoll(poll, state, toPublicUser(shura))).toBe(false);
    expect(canUserVoteOnPoll(poll, state, toPublicUser(bob))).toBe(false);
    expect(canUserVoteOnPoll(poll, state, toPublicUser(admin))).toBe(false);

    // Notification scoping matches viewers + voters + creator
    expect(shouldNotifyMemberForPoll(poll, state, alice)).toBe(true);
    expect(shouldNotifyMemberForPoll(poll, state, accounts)).toBe(true);
    expect(shouldNotifyMemberForPoll(poll, state, shura)).toBe(true);
    expect(shouldNotifyMemberForPoll(poll, state, bob)).toBe(false);

    // Non-creator viewer does not receive raw member ID allowlist
    const aliceView = hydrateDecisionPollForViewer(poll, toPublicUser(alice), state);
    expect(aliceView.visibilityMemberIds).toBeUndefined();
    expect(aliceView.visibilityMemberCount).toBe(1);
    expect(aliceView.canViewerVote).toBe(false);

    const creatorView = hydrateDecisionPollForViewer(poll, toPublicUser(shura), state);
    expect(creatorView.visibilityMemberIds).toEqual([alice.id]);
  });
});
