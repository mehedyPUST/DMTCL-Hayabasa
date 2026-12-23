import type {
  CoopMeeting,
  MeetingAudience,
  MeetingMinutesEntry,
} from '../types/cooperative.ts';

export interface MeetingActorRoleFlags {
  isAdmin: boolean;
  isShuraMember: boolean;
  isAccountsMember: boolean;
}

export const ALL_MEETING_AUDIENCES: readonly MeetingAudience[] = [
  'all_members',
  'shura_committee',
  'accounts_committee',
  'accounts_and_shura',
  'selected_members',
] as const;

export const SCHEDULABLE_MEETING_AUDIENCES: readonly MeetingAudience[] = [
  'all_members',
  'shura_committee',
  'accounts_committee',
  'accounts_and_shura',
] as const;

export function canRoleScheduleMeetings(flags: MeetingActorRoleFlags): boolean {
  return Boolean(flags.isAdmin || flags.isShuraMember || flags.isAccountsMember);
}

/**
 * Returns the exact audience scopes the caller is allowed to target when scheduling a meeting.
 * Custom member selection (`selected_members`) is disabled for all roles.
 * - Admin: All Members, Shura Committee only, Accounts Committee only, Accounts & Shura
 * - Shura member (only): All Members, Shura Committee only, Shura + Accounts
 * - Accounts committee (only): Accounts Committee only, Accounts + Shura
 * - Dual Shura + Accounts (unlocked): union of both committees' allowed scopes
 */
export function getAllowedMeetingAudiences(
  flags: MeetingActorRoleFlags
): MeetingAudience[] {
  if (flags.isAdmin) {
    return [...SCHEDULABLE_MEETING_AUDIENCES];
  }
  const allowed = new Set<MeetingAudience>();
  if (flags.isAccountsMember) {
    allowed.add('accounts_committee');
    allowed.add('accounts_and_shura');
  }
  if (flags.isShuraMember) {
    allowed.add('all_members');
    allowed.add('shura_committee');
    allowed.add('accounts_and_shura');
  }
  return SCHEDULABLE_MEETING_AUDIENCES.filter((a) => allowed.has(a));
}

export function getDefaultMeetingAudience(
  flags: MeetingActorRoleFlags
): MeetingAudience {
  if (flags.isAdmin) return 'all_members';
  if (flags.isAccountsMember && !flags.isShuraMember) return 'accounts_committee';
  if (flags.isShuraMember) return 'shura_committee';
  return 'all_members';
}

export function isMeetingAudienceAllowed(
  audience: MeetingAudience,
  flags: MeetingActorRoleFlags
): boolean {
  return getAllowedMeetingAudiences(flags).includes(audience);
}

export function canUserViewMeeting(
  meeting: Pick<
    CoopMeeting,
    'audience' | 'audienceMemberIds' | 'createdById' | 'minutesAssigneeId'
  >,
  userId: string,
  access: MeetingActorRoleFlags
): boolean {
  if (access.isAdmin) return true;
  if (meeting.createdById === userId) return true;
  if (meeting.minutesAssigneeId && meeting.minutesAssigneeId === userId) return true;

  const selected = Array.isArray(meeting.audienceMemberIds)
    ? meeting.audienceMemberIds
    : [];
  if (meeting.audience === 'selected_members' || selected.length > 0) {
    return selected.includes(userId);
  }
  if (meeting.audience === 'shura_committee') {
    return access.isShuraMember;
  }
  if (meeting.audience === 'accounts_committee') {
    return access.isAccountsMember;
  }
  if (meeting.audience === 'accounts_and_shura') {
    return access.isAccountsMember || access.isShuraMember;
  }
  return true;
}

export function hasUserAttendedMeeting(
  meeting: Pick<CoopMeeting, 'attendedMemberIds' | 'rsvps'>,
  userId: string
): boolean {
  if (Array.isArray(meeting.attendedMemberIds) && meeting.attendedMemberIds.includes(userId)) {
    return true;
  }
  if (
    Array.isArray(meeting.rsvps) &&
    meeting.rsvps.some((r) => r.memberId === userId && r.decision === 'will_join')
  ) {
    return true;
  }
  return false;
}

export function canUserFinalizeMeetingMinutes(
  meeting: Pick<CoopMeeting, 'createdById' | 'minutesAssigneeId'>,
  userId: string,
  isAdmin: boolean
): boolean {
  return (
    isAdmin ||
    meeting.createdById === userId ||
    Boolean(meeting.minutesAssigneeId && meeting.minutesAssigneeId === userId)
  );
}

export function canUserWriteMeetingMinutes(
  meeting: Pick<
    CoopMeeting,
    'status' | 'createdById' | 'minutesAssigneeId' | 'attendedMemberIds' | 'rsvps'
  >,
  userId: string,
  isAdmin: boolean
): boolean {
  if (meeting.status === 'cancelled') return false;
  if (canUserFinalizeMeetingMinutes(meeting, userId, isAdmin)) return true;
  return hasUserAttendedMeeting(meeting, userId);
}

/**
 * Returns normalized minutes entries with author headers.
 * Falls back cleanly to legacy single-string `meeting.minutes` when `minutesEntries` is empty.
 */
export function getMeetingMinutesEntries(
  meeting: Pick<
    CoopMeeting,
    | 'id'
    | 'minutesEntries'
    | 'minutes'
    | 'keyDecisions'
    | 'actionItems'
    | 'minutesRecordedById'
    | 'minutesRecordedByName'
    | 'minutesRecordedAt'
    | 'createdAt'
  >
): MeetingMinutesEntry[] {
  if (Array.isArray(meeting.minutesEntries) && meeting.minutesEntries.length > 0) {
    return [...meeting.minutesEntries].sort((a, b) =>
      String(a.recordedAt || '').localeCompare(String(b.recordedAt || ''))
    );
  }
  if (meeting.minutes && meeting.minutes.trim()) {
    return [
      {
        id: `legacy-${meeting.id}`,
        authorId: meeting.minutesRecordedById || 'legacy',
        authorName: meeting.minutesRecordedByName || 'Meeting Recorder',
        minutes: meeting.minutes.trim(),
        ...(meeting.keyDecisions ? { keyDecisions: meeting.keyDecisions } : {}),
        ...(meeting.actionItems ? { actionItems: meeting.actionItems } : {}),
        recordedAt: meeting.minutesRecordedAt || meeting.createdAt,
      },
    ];
  }
  return [];
}

/**
 * Builds the canonical flattened summary text from multi-author minutes entries,
 * adding clear author headers whenever more than one contributor has written minutes.
 */
export function buildLegacyMinutesSummaryFromEntries(
  entries: readonly MeetingMinutesEntry[]
): string {
  if (entries.length === 0) return '';
  if (entries.length === 1) {
    return entries[0].minutes.trim();
  }
  return entries
    .map((entry) => {
      const tag = entry.authorCode
        ? `${entry.authorName} (${entry.authorCode})`
        : entry.authorName;
      return `=== ${tag} ===\n${entry.minutes.trim()}`;
    })
    .join('\n\n');
}

export function getMeetingAudienceLabelText(
  audience: MeetingAudience | undefined,
  locale: 'en' | 'bn' = 'en'
): string {
  if (locale === 'bn') {
    switch (audience) {
      case 'shura_committee':
        return 'শুধুমাত্র শূরা কমিটি';
      case 'accounts_committee':
        return 'শুধুমাত্র হিসাব কমিটি';
      case 'accounts_and_shura':
        return 'হিসাব ও শূরা কমিটি (যৌথ)';
      case 'selected_members':
        return 'নির্বাচিত সদস্যবৃন্দ';
      default:
        return 'সকল সক্রিয় সদস্য';
    }
  }
  switch (audience) {
    case 'shura_committee':
      return 'Shura Committee Only';
    case 'accounts_committee':
      return 'Accounts Committee Only';
    case 'accounts_and_shura':
      return 'Accounts & Shura Committees';
    case 'selected_members':
      return 'Selected Members';
    default:
      return 'All Active Members';
  }
}

export function normalizeMeetingStatus(status: unknown): CoopMeeting['status'] {
  const s = typeof status === 'string' ? status.trim().toLowerCase() : 'scheduled';
  if (s === 'completed' || s === 'cancelled') return s;
  return 'scheduled';
}

export function getMeetingTimestampMs(val: unknown): number {
  if (val instanceof Date && Number.isFinite(val.getTime())) return val.getTime();
  const ms = Date.parse(String(val ?? ''));
  return Number.isFinite(ms) ? ms : 0;
}

export function formatMeetingCountdown(
  targetIso: string,
  nowMs: number,
  pastLabel = 'Started / past'
): string {
  const target = new Date(targetIso).getTime();
  if (!Number.isFinite(target)) return '—';
  const diff = target - nowMs;
  if (diff <= 0) return pastLabel;
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
  return `${mins}m ${secs}s`;
}

export function computeMeetingCountdownBar(
  scheduledIso: string,
  createdIso: string | undefined,
  nowMs: number
): { pct: number; isImminent: boolean; isPast: boolean } {
  const targetMs = new Date(scheduledIso).getTime();
  if (!Number.isFinite(targetMs)) {
    return { pct: 0, isImminent: false, isPast: false };
  }
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { pct: 100, isImminent: false, isPast: true };
  }
  const createdMs = createdIso ? new Date(createdIso).getTime() : NaN;
  const fallbackStart = targetMs - 7 * 24 * 60 * 60 * 1000;
  const windowStart =
    Number.isFinite(createdMs) && createdMs < targetMs - 60_000 ? createdMs : fallbackStart;
  const totalSpan = Math.max(60_000, targetMs - windowStart);
  const elapsed = Math.max(0, nowMs - windowStart);
  const pct = Math.max(6, Math.min(99, Math.round((elapsed / totalSpan) * 100)));
  const isImminent = diff <= 24 * 60 * 60 * 1000;
  return { pct, isImminent, isPast: false };
}

