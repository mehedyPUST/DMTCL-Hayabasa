import type {
  CoopMeeting,
  MeetingAudience,
  PublicUser,
} from '../types/cooperative.ts';
import type { DatabaseState } from './database.ts';
import { toSafeHref } from '../utils/safeUrl.ts';
import { queueEmailNotification } from './cooperativeService.ts';
import { EMAIL_BRAND_TAG } from './emailService.ts';
import { getMemberCommitteeAccess } from './loanWorkflowService.ts';

export const MEETING_REMINDER_WINDOW_MS = 30 * 60 * 1000;

export interface MeetingReminderEmailItem {
  to: string;
  recipientName: string;
  subject: string;
  text: string;
  html: string;
  meetingId: string;
}

export interface MeetingReminderSweepResult {
  meetingsNotified: number;
  notificationCount: number;
  emails: MeetingReminderEmailItem[];
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDhakaMeetingTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Dhaka',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function getMeetingAudienceLabel(audience?: MeetingAudience): string {
  if (audience === 'shura_committee') return 'Shura Committee';
  if (audience === 'accounts_committee') return 'Accounts Committee';
  if (audience === 'accounts_and_shura') return 'Accounts & Shura Committees';
  if (audience === 'selected_members') return 'Selected Members';
  return 'Cooperative';
}

export function resolveSafeMeetingPlatformHref(
  platform?: string,
  rawLink?: string
): string | undefined {
  const link = String(rawLink || '').trim();
  if (!link) return undefined;
  const platformLower = String(platform || '').trim().toLowerCase();
  const isInPerson = platformLower === 'in person';
  if (isInPerson) return undefined;

  const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(link);
  if (platformLower === 'phone call' && !hasExplicitScheme) {
    return toSafeHref(`tel:${link}`, { allowRelative: false, allowMailtoTel: true });
  }
  if (hasExplicitScheme) {
    return toSafeHref(link, {
      allowRelative: false,
      allowMailtoTel: platformLower === 'phone call',
    });
  }
  if (/^[\w-]+\.[\w.-]+/.test(link)) {
    return toSafeHref(`https://${link}`, { allowRelative: false });
  }
  return undefined;
}

/**
 * Resolves the exact list of active members targeted ("mentioned") by a meeting,
 * strictly enforcing audience isolation across committees and selected members.
 */
export function resolveMeetingRecipients(
  state: DatabaseState,
  meeting: Pick<
    CoopMeeting,
    'audience' | 'audienceMemberIds' | 'createdById' | 'minutesAssigneeId'
  >,
  actorId?: string
): PublicUser[] {
  const activeUsers = (state.users || []).filter((u) => u.status === 'active');
  const effectiveAudience = meeting.audience || 'all_members';
  const selectedIds = Array.isArray(meeting.audienceMemberIds)
    ? meeting.audienceMemberIds
    : [];
  const access = getMemberCommitteeAccess(state, actorId || meeting.createdById || '');

  const isFixedParticipant = (userId: string): boolean =>
    Boolean(
      (actorId && userId === actorId) ||
        (meeting.createdById && userId === meeting.createdById) ||
        (meeting.minutesAssigneeId && userId === meeting.minutesAssigneeId)
    );

  let matched: PublicUser[];
  if (effectiveAudience === 'selected_members') {
    matched = activeUsers.filter(
      (u) => isFixedParticipant(u.id) || selectedIds.includes(u.id)
    );
  } else if (effectiveAudience === 'shura_committee') {
    matched = activeUsers.filter(
      (u) =>
        isFixedParticipant(u.id) ||
        access.shuraMembers.some((seat) => seat.memberId === u.id)
    );
  } else if (effectiveAudience === 'accounts_committee') {
    matched = activeUsers.filter(
      (u) =>
        isFixedParticipant(u.id) ||
        access.accountsMembers.some((seat) => seat.memberId === u.id)
    );
  } else if (effectiveAudience === 'accounts_and_shura') {
    matched = activeUsers.filter(
      (u) =>
        isFixedParticipant(u.id) ||
        access.accountsMembers.some((seat) => seat.memberId === u.id) ||
        access.shuraMembers.some((seat) => seat.memberId === u.id)
    );
  } else {
    matched = activeUsers;
  }

  const seen = new Set<string>();
  return matched.filter((user) => {
    if (seen.has(user.id)) return false;
    seen.add(user.id);
    return true;
  });
}

export function isMeetingDueFor30MinReminder(
  meeting: CoopMeeting,
  nowMs = Date.now()
): boolean {
  if (meeting.status !== 'scheduled') return false;
  if (!meeting.scheduledFor) return false;
  if (meeting.reminder30ForScheduledFor === meeting.scheduledFor) return false;

  const scheduledMs = Date.parse(meeting.scheduledFor);
  if (!Number.isFinite(scheduledMs)) return false;

  const diffMs = scheduledMs - nowMs;
  return diffMs > 0 && diffMs <= MEETING_REMINDER_WINDOW_MS;
}

export function buildMeetingReminderHtml(params: {
  fundName: string;
  memberName: string;
  title: string;
  audienceLabel: string;
  minutesUntil: number;
  formattedWhen: string;
  platform?: string;
  rawLink?: string;
  safeHref?: string;
  agenda?: string;
  agendaPdfHref?: string;
}): string {
  const platformLabel = params.platform || 'Meeting Platform';
  const whereText = [params.platform, params.rawLink].filter(Boolean).join(' · ') || '—';
  const ctaHtml = params.safeHref
    ? `<p style="margin:20px 0 12px 0;">
        <a href="${escapeHtml(params.safeHref)}" target="_blank" rel="noopener noreferrer"
           style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-weight:600;padding:11px 20px;border-radius:10px;font-size:14px;">
          Open ${escapeHtml(platformLabel)}
        </a>
      </p>`
    : '';
  const agendaPdfHtml = params.agendaPdfHref
    ? `<p style="margin:8px 0 0 0;font-size:13px;color:#334155;">
        Agenda PDF: <a href="${escapeHtml(params.agendaPdfHref)}" target="_blank" rel="noopener noreferrer" style="color:#059669;font-weight:600;">View PDF</a>
      </p>`
    : '';
  const agendaHtml = params.agenda
    ? `<div style="margin-top:14px;padding:12px 14px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:13px;color:#334155;line-height:1.6;">
        <strong style="color:#0f172a;">Agenda:</strong><br/>${escapeHtml(params.agenda).replace(/\r?\n/g, '<br/>')}
      </div>`
    : '';

  return `<div style="font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;color:#0f172a;">
    <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#059669;">
      ${escapeHtml(params.fundName)} · Meeting Reminder
    </div>
    <h2 style="margin:8px 0 6px 0;font-size:20px;line-height:1.3;color:#0f172a;">
      ${escapeHtml(params.title)}
    </h2>
    <p style="margin:0 0 16px 0;font-size:14px;color:#475569;line-height:1.5;">
      Assalamu Alaikum ${escapeHtml(params.memberName)}, your scheduled ${escapeHtml(params.audienceLabel)} meeting starts in about <strong>${params.minutesUntil} minute${params.minutesUntil === 1 ? '' : 's'}</strong>.
    </p>
    <div style="padding:12px 14px;border-radius:10px;background:#ecfdf5;border:1px solid #a7f3d0;font-size:13px;color:#065f46;line-height:1.6;">
      <div><strong>Time (BDT):</strong> ${escapeHtml(params.formattedWhen)}</div>
      <div><strong>Platform:</strong> ${escapeHtml(whereText)}</div>
    </div>
    ${ctaHtml}
    ${agendaHtml}
    ${agendaPdfHtml}
    <p style="margin:20px 0 0 0;font-size:12px;color:#64748b;">
      Please join on time. Open the Meetings section in your dashboard for full details and RSVP status.
    </p>
  </div>`;
}

/**
 * Finds scheduled meetings starting within 30 minutes that have not yet had
 * their reminder sent for their current scheduledFor timestamp, marks them
 * idempotently, queues in-app + FCM push notifications, and returns the email
 * payloads for SMTP delivery.
 */
export function applyMeetingRemindersToState(
  state: DatabaseState,
  nowMs = Date.now()
): MeetingReminderSweepResult {
  const meetings = Array.isArray(state.meetings) ? state.meetings : [];
  const fundName = state.fundConfig?.fundName || 'Jiran Housing Fund';
  const nowIso = new Date(nowMs).toISOString();

  let meetingsNotified = 0;
  let notificationCount = 0;
  const emails: MeetingReminderEmailItem[] = [];

  for (const meeting of meetings) {
    if (!isMeetingDueFor30MinReminder(meeting, nowMs)) continue;

    const scheduledMs = Date.parse(meeting.scheduledFor);
    const minutesUntil = Math.max(1, Math.round((scheduledMs - nowMs) / 60000));
    const audienceLabel = getMeetingAudienceLabel(meeting.audience);
    const formattedWhen = formatDhakaMeetingTime(meeting.scheduledFor);
    const rawLink = (meeting.platformLink || meeting.locationOrLink || '').trim();
    const safeHref = resolveSafeMeetingPlatformHref(meeting.platform, rawLink);
    const whereLabel = [meeting.platform, rawLink].filter(Boolean).join(' · ') || '—';
    const agendaPdfHref = meeting.agendaPdfUrl
      ? toSafeHref(meeting.agendaPdfUrl, { allowRelative: false })
      : undefined;
    const agendaPdfLine = meeting.agendaPdfUrl ? `\nAgenda PDF: ${meeting.agendaPdfUrl}` : '';

    const recipients = resolveMeetingRecipients(state, meeting);

    // Stamp before queueing so concurrent/repeated sweeps remain strictly idempotent
    meeting.reminder30SentAt = nowIso;
    meeting.reminder30ForScheduledFor = meeting.scheduledFor;
    meetingsNotified += 1;

    const subject = `Reminder (${minutesUntil} min): ${meeting.title}`;
    for (const member of recipients) {
      const text =
        `Assalamu Alaikum ${member.name},\n\n` +
        `Reminder: Your scheduled ${audienceLabel} meeting starts in about ${minutesUntil} minute${minutesUntil === 1 ? '' : 's'}.\n\n` +
        `Title: ${meeting.title}\n` +
        `When (BDT): ${formattedWhen}\n` +
        `Platform: ${whereLabel}` +
        (safeHref ? `\nJoin Link: ${safeHref}` : '') +
        (meeting.agenda ? `\nAgenda: ${meeting.agenda}` : '') +
        agendaPdfLine +
        `\n\nPlease open Meetings in your dashboard to join on time.`;

      queueEmailNotification(state, {
        type: 'meeting_scheduled',
        recipientEmail: member.email,
        recipientName: member.name,
        recipientUserId: member.id,
        subject,
        body: text,
        relatedId: meeting.id,
      });
      notificationCount += 1;

      if (member.email) {
        emails.push({
          to: member.email,
          recipientName: member.name,
          subject: `${EMAIL_BRAND_TAG} — ${subject}`,
          text,
          html: buildMeetingReminderHtml({
            fundName,
            memberName: member.name,
            title: meeting.title,
            audienceLabel,
            minutesUntil,
            formattedWhen,
            platform: meeting.platform,
            rawLink,
            safeHref,
            agenda: meeting.agenda,
            agendaPdfHref,
          }),
          meetingId: meeting.id,
        });
      }
    }
  }

  return { meetingsNotified, notificationCount, emails };
}
