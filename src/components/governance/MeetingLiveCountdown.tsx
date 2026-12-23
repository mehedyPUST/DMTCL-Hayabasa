'use client';

import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import {
  computeMeetingCountdownBar,
  formatMeetingCountdown,
} from '../../utils/meetings.ts';

interface MeetingLiveCountdownProps {
  scheduledFor: string;
  createdAt?: string;
  title: string;
  countdownLabel?: string;
  reachedLabel?: string;
  pastValueLabel?: string;
}

export function MeetingLiveCountdown({
  scheduledFor,
  createdAt,
  title,
  countdownLabel = 'Countdown',
  reachedLabel = 'Schedule time reached',
  pastValueLabel = 'Started / past',
}: MeetingLiveCountdownProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const targetMs = new Date(scheduledFor).getTime();
    if (!Number.isFinite(targetMs)) return;
    const diff = targetMs - Date.now();
    if (diff <= 0) return;
    // Tick every 60s when >1 day away (seconds aren't shown), every 1s inside 24h
    const intervalMs = diff > 86_400_000 ? 60_000 : 1000;
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [scheduledFor]);

  const countdown = formatMeetingCountdown(scheduledFor, nowMs, pastValueLabel);
  const countdownBar = computeMeetingCountdownBar(scheduledFor, createdAt, nowMs);

  return (
    <>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
          <Clock
            className={`w-3.5 h-3.5 shrink-0 ${
              countdownBar.isPast
                ? 'text-slate-500 dark:text-slate-400'
                : countdownBar.isImminent
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
            }`}
            aria-hidden="true"
          />
          <span>{countdownBar.isPast ? reachedLabel : countdownLabel}</span>
        </span>
        <span
          className={`font-mono tabular-nums text-[13px] font-bold whitespace-nowrap ${
            countdownBar.isPast
              ? 'text-slate-600 dark:text-slate-300'
              : countdownBar.isImminent
                ? 'text-amber-700 dark:text-amber-300'
                : 'text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {countdown}
        </span>
      </div>

      <div
        role="progressbar"
        aria-valuenow={countdownBar.pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Time progress toward ${title}`}
        className="h-2 w-full rounded-full bg-slate-200/90 dark:bg-slate-800 overflow-hidden"
      >
        <div
          className={`h-full rounded-full transition-all duration-500 ${
            countdownBar.isPast
              ? 'bg-slate-400 dark:bg-slate-600'
              : countdownBar.isImminent
                ? 'bg-gradient-to-r from-amber-400 to-amber-600'
                : 'bg-gradient-to-r from-emerald-500 to-emerald-700'
          }`}
          style={{ width: `${countdownBar.pct}%` }}
        />
      </div>
    </>
  );
}
