'use client';

import {
  CalendarClock,
  ChevronRight,
  FileText,
  MapPin,
  Phone,
  Users,
  Video,
} from 'lucide-react';
import type { CoopMeeting } from '../../types/cooperative.ts';
import { formatDateTime } from '../../utils/format.ts';
import { computeMeetingCountdownBar } from '../../utils/meetings.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';
import { MeetingLiveCountdown } from '../governance/MeetingLiveCountdown.tsx';
import { NotificationBlinkMarker } from './NotificationBlinkMarker.tsx';

interface UpcomingMeetingNotificationCardProps {
  meeting: CoopMeeting;
  nowMs: number;
  hasUnreadAlert?: boolean;
  onOpen: (meeting: CoopMeeting) => void;
  onViewRsvps?: (meeting: CoopMeeting) => void;
  labels: {
    upcomingStatus: string;
    agendaPdf: string;
    hostedBy: string;
    newAlert: string;
    countdown: string;
    reached: string;
    pastValue: string;
    rsvpSummary: (count: number) => string;
    joiningSummary: (count: number) => string;
    openMeetings: string;
  };
}

export function UpcomingMeetingNotificationCard({
  meeting,
  nowMs,
  hasUnreadAlert = false,
  onOpen,
  onViewRsvps,
  labels,
}: UpcomingMeetingNotificationCardProps) {
  const countdownBar = computeMeetingCountdownBar(
    meeting.scheduledFor,
    meeting.createdAt,
    nowMs
  );
  const safeRsvps = Array.isArray(meeting.rsvps) ? meeting.rsvps : [];
  const joiningCount = safeRsvps.filter((r) => r.decision === 'will_join').length;
  const platformLower = (meeting.platform || '').trim().toLowerCase();
  const isInPerson = platformLower === 'in person';
  const isPhoneCall = platformLower === 'phone call';
  const hasAgendaPdf = Boolean(meeting.agendaPdfUrl && toSafeHref(meeting.agendaPdfUrl));
  const isImminent = countdownBar.isImminent && !countdownBar.isPast;

  const cardSurface = isImminent ? 'amanah-card-amber' : 'amanah-card-emerald';

  return (
    <article
      role="button"
      tabIndex={0}
      onClick={() => onOpen(meeting)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(meeting);
        }
      }}
      aria-label={`${meeting.title} — ${labels.openMeetings}`}
      className={`${cardSurface} group/meeting rounded-2xl border overflow-hidden transition-all duration-150 cursor-pointer hover:border-emerald-300/90 dark:hover:border-emerald-700/80 hover:bg-white/40 dark:hover:bg-slate-900/40 active:scale-[0.995] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60`}
    >
      <div className="p-4 sm:p-5 space-y-3">
        {/* Title, Status & Action Cue */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-start gap-2 min-w-0">
              {hasUnreadAlert && (
                <span className="mt-1.5 shrink-0">
                  <NotificationBlinkMarker
                    variant="red"
                    size="sm"
                    label={labels.newAlert}
                  />
                </span>
              )}
              <h4 className="font-display text-base sm:text-[17px] font-bold tracking-tight text-slate-900 dark:text-white leading-snug line-clamp-2">
                {meeting.title}
              </h4>
            </div>

            {/* Unboxed metadata row with middot separators */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              <span
                className={`font-semibold ${
                  isImminent
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {labels.upcomingStatus}
              </span>
              {hasUnreadAlert && (
                <>
                  <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-semibold text-red-600 dark:text-red-400">
                    {labels.newAlert}
                  </span>
                </>
              )}
              {hasAgendaPdf && (
                <>
                  <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 font-medium text-teal-700 dark:text-teal-300">
                    <FileText className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>{labels.agendaPdf}</span>
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              <span>
                {labels.hostedBy}{' '}
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {meeting.createdByName}
                </span>
              </span>
              {meeting.platform && (
                <>
                  <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1">
                    {isInPerson ? (
                      <MapPin
                        className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0"
                        aria-hidden="true"
                      />
                    ) : isPhoneCall ? (
                      <Phone
                        className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <Video
                        className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span>{meeting.platform}</span>
                  </span>
                </>
              )}
            </div>
          </div>

          <span className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200/90 dark:border-slate-700/80 bg-white/90 dark:bg-slate-900/80 text-slate-500 dark:text-slate-400 group-hover/meeting:text-emerald-700 dark:group-hover/meeting:text-emerald-300 group-hover/meeting:border-emerald-300 dark:group-hover/meeting:border-emerald-700 transition-colors">
            <ChevronRight
              className="w-4 h-4 transition-transform duration-150 group-hover/meeting:translate-x-0.5"
              aria-hidden="true"
            />
          </span>
        </div>

        {/* Countdown Progress Box (matches Meetings page card) */}
        <div className="rounded-xl border border-slate-200/85 dark:border-slate-800 bg-white/85 dark:bg-slate-900/55 px-3.5 py-2.5 space-y-2">
          <MeetingLiveCountdown
            scheduledFor={meeting.scheduledFor}
            createdAt={meeting.createdAt}
            title={meeting.title}
            countdownLabel={labels.countdown}
            reachedLabel={labels.reached}
            pastValueLabel={labels.pastValue}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <CalendarClock
                className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0"
                aria-hidden="true"
              />
              <span>{formatDateTime(meeting.scheduledFor)}</span>
            </span>
            {onViewRsvps ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onViewRsvps(meeting);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.stopPropagation();
                  }
                }}
                className="inline-flex items-center gap-1.5 font-medium text-teal-700 dark:text-teal-300 hover:text-emerald-700 dark:hover:text-[#00ED64] hover:underline underline-offset-2 rounded-md px-1.5 py-0.5 -mx-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
              >
                <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {labels.rsvpSummary(safeRsvps.length)}
                  {joiningCount > 0 ? ` · ${labels.joiningSummary(joiningCount)}` : ''}
                </span>
              </button>
            ) : (
              <span className="text-slate-500 dark:text-slate-400">
                {labels.rsvpSummary(safeRsvps.length)}
                {joiningCount > 0 ? ` · ${labels.joiningSummary(joiningCount)}` : ''}
              </span>
            )}
          </div>
        </div>

        {/* Subtle Footer Agenda Preview + Navigation Cue */}
        <div className="flex items-center justify-between gap-3 pt-0.5">
          <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1 min-w-0">
            {meeting.agenda ? meeting.agenda : labels.openMeetings}
          </p>
          <span className="text-xs font-semibold text-teal-700 dark:text-teal-300 group-hover/meeting:text-emerald-700 dark:group-hover/meeting:text-emerald-200 whitespace-nowrap shrink-0">
            {labels.openMeetings}
          </span>
        </div>
      </div>
    </article>
  );
}
