'use client';

import { useEffect, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { useLocale } from 'next-intl';
import {
  getDhakaMultiCalendarDate,
  type MultiCalendarDate,
} from '../../utils/calendarDates.ts';

interface NavbarTodayDateProps {
  className?: string;
}

export function NavbarTodayDate({ className = '' }: NavbarTodayDateProps) {
  const locale = useLocale();
  const [todayCalendar, setTodayCalendar] = useState<MultiCalendarDate | null>(null);

  useEffect(() => {
    const syncCalendar = () => {
      setTodayCalendar(getDhakaMultiCalendarDate(new Date(), locale));
    };
    syncCalendar();
    const timer = window.setInterval(syncCalendar, 60_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') syncCalendar();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [locale]);

  if (!todayCalendar) return null;

  const fullTitle = [
    todayCalendar.headline,
    todayCalendar.hijri,
    todayCalendar.bangla,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div
      className={`items-center gap-2 text-xs whitespace-nowrap shrink-0 tabular-nums select-none ${className}`}
      title={fullTitle}
      aria-label={fullTitle}
    >
      <CalendarDays
        className="w-3.5 h-3.5 text-emerald-600 dark:text-[#00ED64] shrink-0"
        aria-hidden="true"
      />
      <span className="font-semibold text-slate-800 dark:text-slate-100">
        {todayCalendar.headline}
      </span>
      {todayCalendar.hijri ? (
        <span className="hidden xl:inline-flex items-center gap-2">
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="font-medium text-emerald-700 dark:text-[#00ED64]">
            {todayCalendar.hijri}
          </span>
        </span>
      ) : null}
      <span className="hidden xl:inline-flex items-center gap-2">
        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
          ·
        </span>
        <span className="font-medium text-slate-500 dark:text-slate-400">
          {todayCalendar.bangla}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="ml-1 h-4 w-px bg-slate-200 dark:bg-[#1c4b5e]"
      />
    </div>
  );
}
