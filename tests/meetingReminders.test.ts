import { describe, expect, it } from 'vitest';
import type { CoopMeeting } from '../src/types/cooperative.ts';
import type { StoredUser, DatabaseState } from '../src/server/database.ts';
import {
  MEETING_REMINDER_WINDOW_MS,
  applyMeetingRemindersToState,
  isMeetingDueFor30MinReminder,
  resolveMeetingRecipients,
  resolveSafeMeetingPlatformHref,
} from '../src/server/meetingReminderService.ts';

function makeUser(overrides: Partial<StoredUser> & { id: string; email: string; name: string }): StoredUser {
  return {
    role: 'member',
    status: 'active',
    memberCode: `AC-${overrides.id}`,
    joinedAt: '2026-01-01T00:00:00.000Z',
    passwordHash: 'hash',
    ...overrides,
  } as StoredUser;
}

function makeMeeting(overrides: Partial<CoopMeeting> = {}): CoopMeeting {
  return {
    id: 'mtg-1',
    title: 'Monthly Shura Session',
    agenda: 'Review Qard Hasan applications',
    scheduledFor: '2026-12-21T15:30:00.000Z',
    locationOrLink: 'https://meet.google.com/abc-defg-hij',
    platform: 'Google Meet',
    platformLink: 'https://meet.google.com/abc-defg-hij',
    audience: 'all_members',
    status: 'scheduled',
    createdById: 'u-admin',
    createdByName: 'Admin',
    createdAt: '2026-12-20T10:00:00.000Z',
    rsvps: [],
    ...overrides,
  };
}

function makeState(meetings: CoopMeeting[] = []): DatabaseState {
  const joinedAt = '2026-01-01T00:00:00.000Z';
  return {
    users: [
      makeUser({ id: 'u-admin', email: 'admin@amanah.test', name: 'Admin', role: 'admin' }),
      makeUser({ id: 'u-shura', email: 'shura@amanah.test', name: 'Shura Member' }),
      makeUser({ id: 'u-accounts', email: 'accounts@amanah.test', name: 'Accounts Member' }),
      makeUser({ id: 'u-member', email: 'member@amanah.test', name: 'Regular Member' }),
      makeUser({ id: 'u-assignee', email: 'assignee@amanah.test', name: 'Minutes Taker' }),
      makeUser({ id: 'u-inactive', email: 'inactive@amanah.test', name: 'Inactive Member', status: 'suspended' }),
    ],
    contributions: [],
    loans: [],
    decisionPolls: [],
    meetings,
    emailNotifications: [],
    auditLogs: [],
    profileChangeRequests: [],
    committeeTerms: [
      {
        id: 'term-1',
        termNumber: 1,
        title: 'Active Term',
        startDate: '2026-01-01',
        endDate: '2027-12-31',
        status: 'active',
        createdAt: joinedAt,
        updatedAt: joinedAt,
        createdBy: 'Admin',
        shuraMembers: [
          {
            memberId: 'u-shura',
            memberName: 'Shura Member',
            memberCode: 'AC-u-shura',
            role: 'member',
            assignedAt: joinedAt,
          },
        ],
        accountsMembers: [
          {
            memberId: 'u-accounts',
            memberName: 'Accounts Member',
            memberCode: 'AC-u-accounts',
            role: 'member',
            assignedAt: joinedAt,
          },
        ],
        bankHolderMembers: [],
      },
    ],
    fundConfig: {
      fundName: 'Amanah Co-op',
      currency: 'BDT',
    },
  } as unknown as DatabaseState;
}

describe('resolveSafeMeetingPlatformHref', () => {
  it('allows safe https links, bare domains, and tel links for Phone call', () => {
    expect(resolveSafeMeetingPlatformHref('Google Meet', 'https://meet.google.com/xyz')).toBe(
      'https://meet.google.com/xyz'
    );
    expect(resolveSafeMeetingPlatformHref('Zoom', 'zoom.us/j/123456')).toBe(
      'https://zoom.us/j/123456'
    );
    expect(resolveSafeMeetingPlatformHref('Phone call', '+880 1711-000000')).toBe(
      'tel:+8801711-000000'
    );
    expect(resolveSafeMeetingPlatformHref('In person', 'Head Office Room 2')).toBeUndefined();
  });

  it('blocks unsafe URL schemes', () => {
    expect(resolveSafeMeetingPlatformHref('Zoom', 'javascript:alert(1)')).toBeUndefined();
    expect(resolveSafeMeetingPlatformHref('Google Meet', 'data:text/html,hi')).toBeUndefined();
    expect(resolveSafeMeetingPlatformHref('Other', 'vbscript:msgbox(1)')).toBeUndefined();
    expect(resolveSafeMeetingPlatformHref('Other', 'file:///etc/passwd')).toBeUndefined();
  });
});

describe('resolveMeetingRecipients', () => {
  it('strictly scopes recipients by audience and excludes inactive users', () => {
    const state = makeState();

    const allIds = resolveMeetingRecipients(state, makeMeeting({ audience: 'all_members' })).map((u) => u.id);
    expect(allIds).toEqual(
      expect.arrayContaining(['u-admin', 'u-shura', 'u-accounts', 'u-member', 'u-assignee'])
    );
    expect(allIds).not.toContain('u-inactive');

    const shuraIds = resolveMeetingRecipients(
      state,
      makeMeeting({ audience: 'shura_committee', createdById: 'u-admin' })
    ).map((u) => u.id);
    expect(shuraIds.sort()).toEqual(['u-admin', 'u-shura']);

    const accountsIds = resolveMeetingRecipients(
      state,
      makeMeeting({ audience: 'accounts_committee', createdById: 'u-admin' })
    ).map((u) => u.id);
    expect(accountsIds.sort()).toEqual(['u-accounts', 'u-admin']);

    const jointIds = resolveMeetingRecipients(
      state,
      makeMeeting({ audience: 'accounts_and_shura', createdById: 'u-admin' })
    ).map((u) => u.id);
    expect(jointIds.sort()).toEqual(['u-accounts', 'u-admin', 'u-shura']);

    const selectedIds = resolveMeetingRecipients(
      state,
      makeMeeting({
        audience: 'selected_members',
        audienceMemberIds: ['u-member'],
        minutesAssigneeId: 'u-assignee',
        createdById: 'u-admin',
      })
    ).map((u) => u.id);
    expect(selectedIds.sort()).toEqual(['u-admin', 'u-assignee', 'u-member']);

    // Empty selected_members must never leak to everyone
    const emptySelectedIds = resolveMeetingRecipients(
      state,
      makeMeeting({
        audience: 'selected_members',
        audienceMemberIds: [],
        createdById: 'u-admin',
      })
    ).map((u) => u.id);
    expect(emptySelectedIds).toEqual(['u-admin']);
  });
});

describe('30-minute automatic meeting reminders', () => {
  it('triggers only within the 30-minute window before a scheduled meeting', () => {
    const scheduledMs = Date.parse('2026-12-21T15:30:00.000Z');
    const meeting = makeMeeting({ scheduledFor: new Date(scheduledMs).toISOString() });

    expect(isMeetingDueFor30MinReminder(meeting, scheduledMs - MEETING_REMINDER_WINDOW_MS - 1000)).toBe(false);
    expect(isMeetingDueFor30MinReminder(meeting, scheduledMs - MEETING_REMINDER_WINDOW_MS)).toBe(true);
    expect(isMeetingDueFor30MinReminder(meeting, scheduledMs - 10 * 60 * 1000)).toBe(true);
    expect(isMeetingDueFor30MinReminder(meeting, scheduledMs)).toBe(false);
    expect(isMeetingDueFor30MinReminder(meeting, scheduledMs + 60 * 1000)).toBe(false);

    expect(
      isMeetingDueFor30MinReminder({ ...meeting, status: 'cancelled' }, scheduledMs - 15 * 60 * 1000)
    ).toBe(false);
    expect(
      isMeetingDueFor30MinReminder({ ...meeting, status: 'completed' }, scheduledMs - 15 * 60 * 1000)
    ).toBe(false);
  });

  it('queues in-app + push notifications and email payloads idempotently per scheduled time', () => {
    const scheduledIso = '2026-12-21T15:30:00.000Z';
    const scheduledMs = Date.parse(scheduledIso);
    const meeting = makeMeeting({
      id: 'mtg-shura',
      audience: 'shura_committee',
      scheduledFor: scheduledIso,
      createdById: 'u-admin',
      platform: 'Google Meet',
      platformLink: 'https://meet.google.com/shura-room',
    });
    const state = makeState([meeting]);

    const first = applyMeetingRemindersToState(state, scheduledMs - 25 * 60 * 1000);
    expect(first.meetingsNotified).toBe(1);
    expect(first.notificationCount).toBe(2); // u-admin + u-shura only
    expect(state.emailNotifications.map((n) => n.recipientUserId).sort()).toEqual([
      'u-admin',
      'u-shura',
    ]);
    expect(first.emails.map((e) => e.to).sort()).toEqual([
      'admin@amanah.test',
      'shura@amanah.test',
    ]);
    expect(first.emails[0].html).toContain('https://meet.google.com/shura-room');
    expect(first.emails[0].subject).toContain('Reminder (25 min)');
    expect(meeting.reminder30ForScheduledFor).toBe(scheduledIso);
    expect(meeting.reminder30SentAt).toBeTruthy();

    // Repeated sweep for the exact same scheduled time must NOT resend
    const second = applyMeetingRemindersToState(state, scheduledMs - 20 * 60 * 1000);
    expect(second.meetingsNotified).toBe(0);
    expect(second.notificationCount).toBe(0);
    expect(second.emails).toHaveLength(0);
    expect(state.emailNotifications).toHaveLength(2);

    // Rescheduling to a new time fires a fresh reminder inside the new 30-min window
    const newScheduledIso = '2026-12-22T15:30:00.000Z';
    meeting.scheduledFor = newScheduledIso;
    const third = applyMeetingRemindersToState(state, Date.parse(newScheduledIso) - 30 * 60 * 1000);
    expect(third.meetingsNotified).toBe(1);
    expect(third.notificationCount).toBe(2);
    expect(meeting.reminder30ForScheduledFor).toBe(newScheduledIso);
  });
});
