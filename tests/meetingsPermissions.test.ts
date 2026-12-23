import { describe, expect, it } from 'vitest';
import type { CoopMeeting, MeetingMinutesEntry } from '../src/types/cooperative.ts';
import {
  buildLegacyMinutesSummaryFromEntries,
  canRoleScheduleMeetings,
  canUserFinalizeMeetingMinutes,
  canUserViewMeeting,
  canUserWriteMeetingMinutes,
  getAllowedMeetingAudiences,
  getDefaultMeetingAudience,
  getMeetingMinutesEntries,
  hasUserAttendedMeeting,
  isMeetingAudienceAllowed,
} from '../src/utils/meetings.ts';

const ADMIN = { isAdmin: true, isShuraMember: false, isAccountsMember: false };
const SHURA_ONLY = { isAdmin: false, isShuraMember: true, isAccountsMember: false };
const ACCOUNTS_ONLY = { isAdmin: false, isShuraMember: false, isAccountsMember: true };
const DUAL_COMMITTEE = { isAdmin: false, isShuraMember: true, isAccountsMember: true };
const REGULAR_MEMBER = { isAdmin: false, isShuraMember: false, isAccountsMember: false };

function makeMeeting(overrides: Partial<CoopMeeting> = {}): CoopMeeting {
  return {
    id: 'mtg-1',
    title: 'Monthly Review',
    agenda: 'Review monthly fund balance',
    scheduledFor: '2026-12-25T14:00:00.000Z',
    locationOrLink: 'https://meet.google.com/abc-defg-hij',
    status: 'scheduled',
    audience: 'all_members',
    createdById: 'creator-1',
    createdByName: 'Creator',
    createdAt: '2026-12-19T10:00:00.000Z',
    rsvps: [],
    ...overrides,
  };
}

describe('meeting scheduling permissions & audience scoping', () => {
  it('allows only admin, shura_member, and accounts_committee to schedule meetings', () => {
    expect(canRoleScheduleMeetings(ADMIN)).toBe(true);
    expect(canRoleScheduleMeetings(SHURA_ONLY)).toBe(true);
    expect(canRoleScheduleMeetings(ACCOUNTS_ONLY)).toBe(true);
    expect(canRoleScheduleMeetings(DUAL_COMMITTEE)).toBe(true);
    expect(canRoleScheduleMeetings(REGULAR_MEMBER)).toBe(false);
  });

  it('scopes allowed audiences accurately per role', () => {
    expect(getAllowedMeetingAudiences(ADMIN)).toEqual([
      'all_members',
      'shura_committee',
      'accounts_committee',
      'accounts_and_shura',
    ]);

    expect(getAllowedMeetingAudiences(ACCOUNTS_ONLY)).toEqual([
      'accounts_committee',
      'accounts_and_shura',
    ]);

    expect(getAllowedMeetingAudiences(SHURA_ONLY)).toEqual([
      'all_members',
      'shura_committee',
      'accounts_and_shura',
    ]);

    expect(getAllowedMeetingAudiences(DUAL_COMMITTEE)).toEqual([
      'all_members',
      'shura_committee',
      'accounts_committee',
      'accounts_and_shura',
    ]);

    expect(getAllowedMeetingAudiences(REGULAR_MEMBER)).toEqual([]);
  });

  it('enforces isMeetingAudienceAllowed and defaults properly', () => {
    expect(isMeetingAudienceAllowed('selected_members', ADMIN)).toBe(false);
    expect(isMeetingAudienceAllowed('selected_members', DUAL_COMMITTEE)).toBe(false);
    expect(isMeetingAudienceAllowed('selected_members', REGULAR_MEMBER)).toBe(false);
    expect(isMeetingAudienceAllowed('all_members', ACCOUNTS_ONLY)).toBe(false);
    expect(isMeetingAudienceAllowed('shura_committee', ACCOUNTS_ONLY)).toBe(false);
    expect(isMeetingAudienceAllowed('selected_members', ACCOUNTS_ONLY)).toBe(false);
    expect(isMeetingAudienceAllowed('accounts_committee', ACCOUNTS_ONLY)).toBe(true);
    expect(isMeetingAudienceAllowed('accounts_and_shura', ACCOUNTS_ONLY)).toBe(true);

    expect(isMeetingAudienceAllowed('accounts_committee', SHURA_ONLY)).toBe(false);
    expect(isMeetingAudienceAllowed('selected_members', SHURA_ONLY)).toBe(false);
    expect(isMeetingAudienceAllowed('all_members', SHURA_ONLY)).toBe(true);
    expect(isMeetingAudienceAllowed('shura_committee', SHURA_ONLY)).toBe(true);
    expect(isMeetingAudienceAllowed('accounts_and_shura', SHURA_ONLY)).toBe(true);

    expect(getDefaultMeetingAudience(ADMIN)).toBe('all_members');
    expect(getDefaultMeetingAudience(ACCOUNTS_ONLY)).toBe('accounts_committee');
    expect(getDefaultMeetingAudience(SHURA_ONLY)).toBe('shura_committee');
    expect(getDefaultMeetingAudience(DUAL_COMMITTEE)).toBe('shura_committee');
  });
});

describe('meeting visibility', () => {
  it('controls visibility across all five audience types, creator, and assignee', () => {
    const allMtg = makeMeeting({ audience: 'all_members' });
    expect(canUserViewMeeting(allMtg, 'm1', REGULAR_MEMBER)).toBe(true);

    const shuraMtg = makeMeeting({ audience: 'shura_committee' });
    expect(canUserViewMeeting(shuraMtg, 'm1', SHURA_ONLY)).toBe(true);
    expect(canUserViewMeeting(shuraMtg, 'm1', ACCOUNTS_ONLY)).toBe(false);
    expect(canUserViewMeeting(shuraMtg, 'm1', REGULAR_MEMBER)).toBe(false);

    const accountsMtg = makeMeeting({ audience: 'accounts_committee' });
    expect(canUserViewMeeting(accountsMtg, 'm1', ACCOUNTS_ONLY)).toBe(true);
    expect(canUserViewMeeting(accountsMtg, 'm1', SHURA_ONLY)).toBe(false);
    expect(canUserViewMeeting(accountsMtg, 'm1', REGULAR_MEMBER)).toBe(false);

    const jointMtg = makeMeeting({ audience: 'accounts_and_shura' });
    expect(canUserViewMeeting(jointMtg, 'm1', ACCOUNTS_ONLY)).toBe(true);
    expect(canUserViewMeeting(jointMtg, 'm1', SHURA_ONLY)).toBe(true);
    expect(canUserViewMeeting(jointMtg, 'm1', ADMIN)).toBe(true);
    expect(canUserViewMeeting(jointMtg, 'm1', REGULAR_MEMBER)).toBe(false);

    const selectedMtg = makeMeeting({
      audience: 'selected_members',
      audienceMemberIds: ['m2'],
      minutesAssigneeId: 'assignee-1',
    });
    expect(canUserViewMeeting(selectedMtg, 'm1', REGULAR_MEMBER)).toBe(false);
    expect(canUserViewMeeting(selectedMtg, 'm2', REGULAR_MEMBER)).toBe(true);
    expect(canUserViewMeeting(selectedMtg, 'assignee-1', REGULAR_MEMBER)).toBe(true);
    expect(canUserViewMeeting(selectedMtg, 'creator-1', REGULAR_MEMBER)).toBe(true);
    expect(canUserViewMeeting(selectedMtg, 'any-admin', ADMIN)).toBe(true);
  });
});

describe('meeting attendance & multi-author minutes', () => {
  it('allows attended members (list or will_join RSVP), scheduler, assignee, and admin to write minutes', () => {
    const mtg = makeMeeting({
      minutesAssigneeId: 'assignee-1',
      attendedMemberIds: ['att-1'],
      rsvps: [
        {
          memberId: 'rsvp-yes',
          memberName: 'Yes Member',
          memberCode: 'M-10',
          decision: 'will_join',
          respondedAt: '2026-12-19T11:00:00.000Z',
        },
        {
          memberId: 'rsvp-no',
          memberName: 'No Member',
          memberCode: 'M-11',
          decision: 'busy_respect',
          respondedAt: '2026-12-19T11:05:00.000Z',
        },
      ],
    });

    expect(hasUserAttendedMeeting(mtg, 'att-1')).toBe(true);
    expect(hasUserAttendedMeeting(mtg, 'rsvp-yes')).toBe(true);
    expect(hasUserAttendedMeeting(mtg, 'rsvp-no')).toBe(false);
    expect(hasUserAttendedMeeting(mtg, 'random')).toBe(false);

    expect(canUserWriteMeetingMinutes(mtg, 'admin-1', true)).toBe(true);
    expect(canUserWriteMeetingMinutes(mtg, 'creator-1', false)).toBe(true);
    expect(canUserWriteMeetingMinutes(mtg, 'assignee-1', false)).toBe(true);
    expect(canUserWriteMeetingMinutes(mtg, 'att-1', false)).toBe(true);
    expect(canUserWriteMeetingMinutes(mtg, 'rsvp-yes', false)).toBe(true);
    expect(canUserWriteMeetingMinutes(mtg, 'rsvp-no', false)).toBe(false);
    expect(canUserWriteMeetingMinutes(mtg, 'random', false)).toBe(false);

    expect(canUserFinalizeMeetingMinutes(mtg, 'admin-1', true)).toBe(true);
    expect(canUserFinalizeMeetingMinutes(mtg, 'creator-1', false)).toBe(true);
    expect(canUserFinalizeMeetingMinutes(mtg, 'assignee-1', false)).toBe(true);
    expect(canUserFinalizeMeetingMinutes(mtg, 'att-1', false)).toBe(false);
    expect(canUserFinalizeMeetingMinutes(mtg, 'rsvp-yes', false)).toBe(false);

    const cancelled = makeMeeting({ status: 'cancelled', attendedMemberIds: ['att-1'] });
    expect(canUserWriteMeetingMinutes(cancelled, 'att-1', false)).toBe(false);
    expect(canUserWriteMeetingMinutes(cancelled, 'admin-1', true)).toBe(false);
  });

  it('normalizes multi-author minutes sorted by time and preserves legacy minutes fallback', () => {
    const entries: MeetingMinutesEntry[] = [
      {
        id: 'e2',
        authorId: 'u2',
        authorName: 'Karim',
        authorCode: 'M-02',
        minutes: 'Second note on budget.',
        recordedAt: '2026-12-20T12:00:00.000Z',
      },
      {
        id: 'e1',
        authorId: 'u1',
        authorName: 'Rahim',
        authorCode: 'M-01',
        minutes: 'First note on attendance.',
        recordedAt: '2026-12-20T11:00:00.000Z',
      },
    ];

    const mtg = makeMeeting({ minutesEntries: entries });
    const sorted = getMeetingMinutesEntries(mtg);
    expect(sorted.map((e) => e.authorId)).toEqual(['u1', 'u2']);

    expect(buildLegacyMinutesSummaryFromEntries(sorted)).toBe(
      '=== Rahim (M-01) ===\nFirst note on attendance.\n\n=== Karim (M-02) ===\nSecond note on budget.'
    );
    expect(buildLegacyMinutesSummaryFromEntries([sorted[0]])).toBe(
      'First note on attendance.'
    );

    const legacyMtg = makeMeeting({
      id: 'legacy-1',
      minutes: 'Old single string note.',
      minutesRecordedById: 'u9',
      minutesRecordedByName: 'Legacy Recorder',
      minutesRecordedAt: '2026-12-18T10:00:00.000Z',
    });
    const legacyEntries = getMeetingMinutesEntries(legacyMtg);
    expect(legacyEntries).toHaveLength(1);
    expect(legacyEntries[0]).toMatchObject({
      authorId: 'u9',
      authorName: 'Legacy Recorder',
      minutes: 'Old single string note.',
    });
  });
});
