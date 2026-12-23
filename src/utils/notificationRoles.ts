import type {
  EmailNotification,
  NotificationType,
  PublicUser,
  SessionRole,
} from '../types/cooperative.ts';
import { isMeetingOrNoticeBoardNotification } from './notificationAlerts.ts';
import { resolveAvailableSessionRoles, sanitizeSessionRoleArray } from './roles.ts';

export type NotificationRoleScope = SessionRole | 'all_my_roles';

/**
 * Mirrors server ADMIN_OUTBOX_BROADCAST_TYPES so admins can still manage
 * and dispatch queued cooperative outbox emails for other members when
 * viewing the Admin role tab.
 */
const ADMIN_OUTBOX_BROADCAST_TYPES = new Set<NotificationType>([
  'meeting_scheduled',
  'cooperative_notice',
  'decision_vote_requested',
  'qard_hasan_vote_requested',
  'monthly_saving_reminder',
  'monthly_payment_order_issued',
  'profit_distribution_notice',
  'signup_pending_admin',
  'profile_update_requested',
  'saving_placed_manager',
  'qard_hasan_repayment_notice',
]);

const ALL_ROLE_AUDIENCE: readonly SessionRole[] = [
  'admin',
  'shura_member',
  'accounts_committee',
  'bank_holder',
  'member',
] as const;

export function isDirectNotificationRecipient(
  n: Pick<EmailNotification, 'recipientUserId' | 'recipientEmail'>,
  user: Pick<PublicUser, 'id' | 'email'>
): boolean {
  if (n.recipientUserId && n.recipientUserId === user.id) {
    return true;
  }
  const notifEmail = (n.recipientEmail || '').trim().toLowerCase();
  const userEmail = (user.email || '').trim().toLowerCase();
  return Boolean(notifEmail && userEmail && notifEmail === userEmail);
}

/**
 * Determines which session role(s) a notification is functionally relevant to.
 * Aligns with push-routing semantics in `src/server/pushNotificationService.ts` and server
 * dispatch subjects in `src/server/routes.ts`.
 */
export function getNotificationTargetRoles(
  n: Pick<EmailNotification, 'type' | 'subject' | 'relatedId'>
): SessionRole[] {
  const lower = (n.subject || '').toLowerCase();

  switch (n.type) {
    // Admin governance & registry actions
    case 'signup_pending_admin':
    case 'profile_update_requested':
      return ['admin'];

    // Shura committee review actions
    case 'qard_hasan_shura_review_requested':
      return ['shura_member', 'admin'];

    // Deposit & bank SMS verification queues
    case 'saving_placed_manager':
      return ['accounts_committee', 'bank_holder', 'admin'];

    // Accounts committee decisions
    case 'qard_hasan_accounts_decision_needed':
    case 'p2p_assignment_reassignment_needed':
      return ['accounts_committee', 'admin'];

    // Dual-purpose loan handover alerts (borrower update vs accounts/bank action)
    case 'qard_hasan_accounts_handover': {
      if (lower.includes('cheque disbursement ready')) {
        return ['bank_holder', 'accounts_committee', 'admin'];
      }
      if (lower.includes('accounts disbursement required')) {
        return ['accounts_committee', 'bank_holder', 'admin'];
      }
      if (
        lower.includes('forwarded to accounts committee') ||
        lower.includes('funding plan decided')
      ) {
        return ['member'];
      }
      return ['accounts_committee', 'admin'];
    }

    // Dual-purpose vote notifications (initiate vote vs open ballot)
    case 'qard_hasan_vote_requested': {
      if (lower.includes('initiate vote') || lower.includes('ready to initiate')) {
        return ['shura_member', 'accounts_committee', 'admin'];
      }
      return ['shura_member', 'member', 'admin'];
    }

    // Decision ballots (hidden in accounts_committee & bank_holder views)
    case 'decision_vote_requested':
      return ['shura_member', 'member', 'admin'];

    // Dual-purpose installment notices (verification/reschedule vs borrower notice)
    case 'qard_hasan_repayment_notice': {
      if (
        lower.includes('installment verification') ||
        lower.includes('kisti verification') ||
        lower.includes('repayment verification')
      ) {
        return ['accounts_committee', 'bank_holder', 'admin'];
      }
      if (lower.includes('reschedule request')) {
        return ['accounts_committee', 'admin'];
      }
      return ['member'];
    }

    // Disputes can involve accounts committee, admin oversight, and member parties
    case 'p2p_transfer_disputed':
      return ['accounts_committee', 'admin', 'member'];

    // Meetings are visible across every role (matching Meetings page visibility rule)
    case 'meeting_scheduled':
      return [...ALL_ROLE_AUDIENCE];

    // Notice board items reach all roles; password reset notices target account holder/admin
    case 'cooperative_notice':
      if (isMeetingOrNoticeBoardNotification(n)) {
        return [...ALL_ROLE_AUDIENCE];
      }
      return ['member', 'admin'];

    // Strictly personal member-side notifications
    case 'signup_activation_issued':
    case 'signup_approved':
    case 'saving_accepted':
    case 'saving_rejected':
    case 'monthly_saving_reminder':
    case 'monthly_payment_order_issued':
    case 'profit_distribution_notice':
    case 'qard_hasan_shura_declined':
    case 'qard_hasan_shura_all_signed':
    case 'qard_hasan_deferred_next_month':
    case 'qard_hasan_disbursed_active':
    case 'qard_hasan_approved_confirmation':
    case 'qard_hasan_rejected_notice':
    case 'qard_hasan_repayment_rejected':
    case 'p2p_payment_assigned':
    case 'p2p_assignment_payment_details':
    case 'p2p_transfer_ack_requested':
    case 'p2p_transfer_acknowledged':
    case 'profile_update_reviewed':
    case 'member_code_updated':
      return ['member'];

    default:
      return [...ALL_ROLE_AUDIENCE];
  }
}

export function resolveEffectiveUserRoles(
  user: Pick<PublicUser, 'role' | 'roles' | 'availableSessionRoles'>,
  availableRoles?: readonly SessionRole[]
): SessionRole[] {
  const sanitized = availableRoles ? sanitizeSessionRoleArray(availableRoles) : [];
  if (sanitized.length > 0) return sanitized;
  return resolveAvailableSessionRoles(user);
}

/**
 * Checks whether a single notification should be shown under a specific session role tab.
 *
 * Key rules:
 * - Outbox broadcasts for *other* members only appear in the `admin` role tab.
 * - Direct notifications match strictly by `getNotificationTargetRoles(n)`.
 * - Safety net: if a direct notification matches none of the user's granted roles
 *   (e.g., an admin-only account receiving a personal receipt), keep it visible
 *   under the user's primary/active fallback role so it is never silently orphaned.
 */
export function doesNotificationMatchSessionRole(
  n: Pick<EmailNotification, 'type' | 'subject' | 'relatedId' | 'recipientUserId' | 'recipientEmail'>,
  sessionRole: SessionRole,
  user: Pick<PublicUser, 'id' | 'email' | 'role' | 'roles' | 'availableSessionRoles'>,
  availableRoles?: readonly SessionRole[]
): boolean {
  const isDirect = isDirectNotificationRecipient(n, user);
  const isUnaddressed = !n.recipientUserId && !n.recipientEmail;
  const targetRoles = getNotificationTargetRoles(n);
  const grantedRoles = resolveEffectiveUserRoles(user, availableRoles);

  if (!grantedRoles.includes(sessionRole)) {
    return false;
  }

  // Admin outbox items addressed to other members belong exclusively to the Admin view
  if (!isDirect && !isUnaddressed) {
    if (sessionRole !== 'admin') return false;
    if (!ADMIN_OUTBOX_BROADCAST_TYPES.has(n.type)) return false;
    if (n.type === 'cooperative_notice' && !isMeetingOrNoticeBoardNotification(n)) {
      return false;
    }
    return true;
  }

  if (targetRoles.includes(sessionRole)) {
    return true;
  }

  // Safety net ONLY for pure-admin accounts (single role 'admin') receiving a direct
  // account/member-side notification so they never miss a personal notice sent to them.
  // Never leak admin/committee operational alerts down to a general member role.
  if (
    isDirect &&
    sessionRole === 'admin' &&
    grantedRoles.length === 1 &&
    grantedRoles[0] === 'admin' &&
    !targetRoles.includes('admin')
  ) {
    return true;
  }

  return false;
}

export function filterNotificationsByRoleScope(
  notifications: EmailNotification[],
  roleScope: NotificationRoleScope,
  user: Pick<PublicUser, 'id' | 'email' | 'role' | 'roles' | 'availableSessionRoles'>,
  availableRoles?: readonly SessionRole[]
): EmailNotification[] {
  const grantedRoles = resolveEffectiveUserRoles(user, availableRoles);

  if (roleScope === 'all_my_roles') {
    return notifications.filter((n) =>
      grantedRoles.some((role) => doesNotificationMatchSessionRole(n, role, user, grantedRoles))
    );
  }

  if (!grantedRoles.includes(roleScope)) {
    return [];
  }

  return notifications.filter((n) =>
    doesNotificationMatchSessionRole(n, roleScope, user, grantedRoles)
  );
}

/**
 * Picks the best session role among the user's granted roles for viewing or acting
 * on a notification (preferring the current active session role if it already matches).
 */
export function resolvePrimaryNotificationRoleForUser(
  n: Pick<EmailNotification, 'type' | 'subject' | 'relatedId' | 'recipientUserId' | 'recipientEmail'>,
  user: Pick<PublicUser, 'id' | 'email' | 'role' | 'roles' | 'availableSessionRoles'>,
  availableRoles?: readonly SessionRole[],
  preferredActiveRole?: SessionRole
): SessionRole | null {
  const grantedRoles = resolveEffectiveUserRoles(user, availableRoles);
  if (
    preferredActiveRole &&
    grantedRoles.includes(preferredActiveRole) &&
    doesNotificationMatchSessionRole(n, preferredActiveRole, user, grantedRoles)
  ) {
    return preferredActiveRole;
  }
  const matching = grantedRoles.filter((role) =>
    doesNotificationMatchSessionRole(n, role, user, grantedRoles)
  );
  if (matching.length === 0) return null;
  // Prefer the most specific role first (non-member before member for action alerts)
  const priorityOrder: readonly SessionRole[] = [
    'shura_member',
    'accounts_committee',
    'bank_holder',
    'admin',
    'member',
  ];
  for (const r of priorityOrder) {
    if (matching.includes(r)) return r;
  }
  return matching[0];
}
