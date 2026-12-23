import { describe, expect, it } from 'vitest';
import type { EmailNotification, NotificationType, PublicUser } from '../src/types/cooperative.ts';
import {
  doesNotificationMatchSessionRole,
  filterNotificationsByRoleScope,
  getNotificationTargetRoles,
  resolvePrimaryNotificationRoleForUser,
} from '../src/utils/notificationRoles.ts';

function makeUser(overrides: Partial<PublicUser>): PublicUser {
  return {
    id: 'usr-1',
    name: 'Test User',
    email: 'test@amanah.org',
    memberCode: 'AC-001',
    role: 'member',
    status: 'active',
    joinedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeNotif(
  id: string,
  type: NotificationType,
  overrides?: Partial<EmailNotification>
): EmailNotification {
  return {
    id,
    type,
    recipientEmail: 'test@amanah.org',
    recipientName: 'Test User',
    recipientUserId: 'usr-1',
    subject: `Subject for ${type}`,
    body: `Body for ${type}`,
    deliveryChannel: 'in_app_outbox',
    deliveryStatus: 'queued',
    createdAt: '2026-11-20T08:00:00.000Z',
    readByRecipient: false,
    ...overrides,
  };
}

describe('Role-based notification classification & filtering', () => {
  it('classifies dual-purpose notification types accurately by subject', () => {
    expect(
      getNotificationTargetRoles({
        type: 'qard_hasan_vote_requested',
        subject: 'Shura Approved — Ready to Initiate Vote: Rahim (LN-1)',
      })
    ).toEqual(['shura_member', 'accounts_committee', 'admin']);

    expect(
      getNotificationTargetRoles({
        type: 'qard_hasan_vote_requested',
        subject: 'Opinion Ballot Open — Qard Hasan Vote: Rahim (LN-1)',
      })
    ).toEqual(['shura_member', 'member', 'admin']);

    expect(
      getNotificationTargetRoles({
        type: 'qard_hasan_accounts_handover',
        subject: 'Cheque Disbursement Ready: LN-1 (10000 BDT)',
      })
    ).toEqual(['bank_holder', 'accounts_committee', 'admin']);

    expect(
      getNotificationTargetRoles({
        type: 'qard_hasan_accounts_handover',
        subject: 'Forwarded to Accounts Committee (LN-1)',
      })
    ).toEqual(['member']);

    expect(
      getNotificationTargetRoles({
        type: 'qard_hasan_repayment_notice',
        subject: 'Central Account Kisti Verification: LN-1 Installment #2',
      })
    ).toEqual(['accounts_committee', 'bank_holder', 'admin']);

    expect(
      getNotificationTargetRoles({
        type: 'qard_hasan_repayment_notice',
        subject: 'Loan Reschedule Request: LN-1 (Rahim)',
      })
    ).toEqual(['accounts_committee', 'admin']);

    expect(
      getNotificationTargetRoles({
        type: 'qard_hasan_repayment_notice',
        subject: 'Repayment Verified: LN-1 Installment #2',
      })
    ).toEqual(['member']);

    expect(
      getNotificationTargetRoles({
        type: 'cooperative_notice',
        subject: 'Password Reset Request Approved',
      })
    ).toEqual(['member', 'admin']);

    expect(
      getNotificationTargetRoles({
        type: 'cooperative_notice',
        subject: 'AGM Notice Board Update',
        relatedId: 'notice-42',
      })
    ).toEqual(['admin', 'shura_member', 'accounts_committee', 'bank_holder', 'member']);

    expect(
      getNotificationTargetRoles({
        type: 'p2p_assignment_reassignment_needed',
        subject: 'P2P Reassignment Needed: Bilal (AC-003) → Amina (APP-P2P-1)',
      })
    ).toEqual(['accounts_committee', 'admin']);

    expect(
      getNotificationTargetRoles({
        type: 'p2p_assignment_payment_details',
        subject: 'P2P Payment Details from Bilal (AC-003) · 3000 BDT (APP-P2P-1)',
      })
    ).toEqual(['member']);
  });

  it('shows a single-role general member only member-relevant notifications', () => {
    const member = makeUser({ id: 'm1', email: 'm1@amanah.org', role: 'member' });
    const list: EmailNotification[] = [
      makeNotif('signup-admin', 'signup_pending_admin', {
        recipientUserId: 'm1',
        recipientEmail: 'm1@amanah.org',
      }),
      makeNotif('shura-review', 'qard_hasan_shura_review_requested', {
        recipientUserId: 'm1',
        recipientEmail: 'm1@amanah.org',
      }),
      makeNotif('deposit-verify', 'saving_placed_manager', {
        recipientUserId: 'm1',
        recipientEmail: 'm1@amanah.org',
      }),
      makeNotif('saving-ok', 'saving_accepted', {
        recipientUserId: 'm1',
        recipientEmail: 'm1@amanah.org',
      }),
      makeNotif('meeting', 'meeting_scheduled', {
        recipientUserId: 'm1',
        recipientEmail: 'm1@amanah.org',
      }),
      makeNotif('poll', 'decision_vote_requested', {
        recipientUserId: 'm1',
        recipientEmail: 'm1@amanah.org',
      }),
      makeNotif('other-outbox', 'monthly_saving_reminder', {
        recipientUserId: 'm2',
        recipientEmail: 'm2@amanah.org',
      }),
    ];

    const filtered = filterNotificationsByRoleScope(list, 'member', member, ['member']);
    expect(filtered.map((n) => n.id)).toEqual(['saving-ok', 'meeting', 'poll']);
  });

  it('isolates notifications per role for a multi-role user and combines them in all_my_roles', () => {
    const multiUser = makeUser({
      id: 'u-multi',
      email: 'multi@amanah.org',
      role: 'admin',
      roles: ['admin', 'member'],
      availableSessionRoles: ['admin', 'shura_member', 'accounts_committee', 'bank_holder', 'member'],
    });

    const list: EmailNotification[] = [
      makeNotif('n-signup-admin', 'signup_pending_admin', {
        recipientUserId: 'u-multi',
        recipientEmail: 'multi@amanah.org',
      }),
      makeNotif('n-shura', 'qard_hasan_shura_review_requested', {
        recipientUserId: 'u-multi',
        recipientEmail: 'multi@amanah.org',
      }),
      makeNotif('n-saving-verify', 'saving_placed_manager', {
        recipientUserId: 'u-multi',
        recipientEmail: 'multi@amanah.org',
      }),
      makeNotif('n-cheque', 'qard_hasan_accounts_handover', {
        recipientUserId: 'u-multi',
        recipientEmail: 'multi@amanah.org',
        subject: 'Cheque Disbursement Ready: LN-1 (5000 BDT)',
      }),
      makeNotif('n-personal-rem', 'monthly_saving_reminder', {
        recipientUserId: 'u-multi',
        recipientEmail: 'multi@amanah.org',
      }),
      makeNotif('n-other-rem', 'monthly_saving_reminder', {
        recipientUserId: 'u-other',
        recipientEmail: 'other@amanah.org',
      }),
      makeNotif('n-meeting', 'meeting_scheduled', {
        recipientUserId: 'u-multi',
        recipientEmail: 'multi@amanah.org',
      }),
      makeNotif('n-decision-poll', 'decision_vote_requested', {
        recipientUserId: 'u-multi',
        recipientEmail: 'multi@amanah.org',
      }),
    ];

    const available = multiUser.availableSessionRoles!;

    expect(
      filterNotificationsByRoleScope(list, 'member', multiUser, available).map((n) => n.id)
    ).toEqual(['n-personal-rem', 'n-meeting', 'n-decision-poll']);

    expect(
      filterNotificationsByRoleScope(list, 'shura_member', multiUser, available).map((n) => n.id)
    ).toEqual(['n-shura', 'n-meeting', 'n-decision-poll']);

    expect(
      filterNotificationsByRoleScope(list, 'accounts_committee', multiUser, available).map((n) => n.id)
    ).toEqual(['n-saving-verify', 'n-cheque', 'n-meeting']);

    expect(
      filterNotificationsByRoleScope(list, 'bank_holder', multiUser, available).map((n) => n.id)
    ).toEqual(['n-saving-verify', 'n-cheque', 'n-meeting']);

    expect(
      filterNotificationsByRoleScope(list, 'admin', multiUser, available).map((n) => n.id)
    ).toEqual([
      'n-signup-admin',
      'n-shura',
      'n-saving-verify',
      'n-cheque',
      'n-other-rem',
      'n-meeting',
      'n-decision-poll',
    ]);

    expect(
      filterNotificationsByRoleScope(list, 'all_my_roles', multiUser, available)
    ).toHaveLength(list.length);
  });

  it('never allows filtering to a role the user does not hold', () => {
    const member = makeUser({ id: 'm1', email: 'm1@amanah.org', role: 'member' });
    const notif = makeNotif('n1', 'signup_pending_admin', {
      recipientUserId: 'm1',
      recipientEmail: 'm1@amanah.org',
    });

    expect(doesNotificationMatchSessionRole(notif, 'admin', member, ['member'])).toBe(false);
    expect(filterNotificationsByRoleScope([notif], 'admin', member, ['member'])).toEqual([]);
  });

  it('keeps direct personal notices visible as a safety net for pure-admin accounts', () => {
    const pureAdmin = makeUser({
      id: 'adm-only',
      email: 'admin@amanah.org',
      role: 'admin',
      roles: ['admin'],
      availableSessionRoles: ['admin'],
    });
    const directNotice = makeNotif('n-direct', 'member_code_updated', {
      recipientUserId: 'adm-only',
      recipientEmail: 'admin@amanah.org',
    });

    expect(
      filterNotificationsByRoleScope([directNotice], 'admin', pureAdmin, ['admin']).map(
        (n) => n.id
      )
    ).toEqual(['n-direct']);
  });

  it('resolves primary action role favoring active role when it matches or most specific granted role', () => {
    const multiUser = makeUser({
      id: 'u-shura',
      email: 'shura@amanah.org',
      role: 'member',
      availableSessionRoles: ['shura_member', 'member'],
    });

    const shuraNotif = makeNotif('n-shura', 'qard_hasan_shura_review_requested', {
      recipientUserId: 'u-shura',
      recipientEmail: 'shura@amanah.org',
    });
    expect(
      resolvePrimaryNotificationRoleForUser(shuraNotif, multiUser, ['shura_member', 'member'], 'member')
    ).toBe('shura_member');

    const meetingNotif = makeNotif('n-mtg', 'meeting_scheduled', {
      recipientUserId: 'u-shura',
      recipientEmail: 'shura@amanah.org',
    });
    expect(
      resolvePrimaryNotificationRoleForUser(meetingNotif, multiUser, ['shura_member', 'member'], 'member')
    ).toBe('member');
  });
});
