'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

interface MeetingDateTimePickerProps {
  /** Local datetime string in `YYYY-MM-DDTHH:mm` format */
  value: string;
  onChange: (nextLocalValue: string) => void;
  disabled?: boolean;
  id?: string;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const QUICK_TIMES: ReadonlyArray<{ label: string; hour24: number; minute: number }> = [
  { label: '10:00 AM', hour24: 10, minute: 0 },
  { label: '3:00 PM', hour24: 15, minute: 0 },
  { label: '7:30 PM', hour24: 19, minute: 30 },
  { label: '8:00 PM', hour24: 20, minute: 0 },
  { label: '9:00 PM', hour24: 21, minute: 0 },
  { label: '10:00 PM', hour24: 22, minute: 0 },
];

const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55] as const;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function toLocalValue(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parseLocalValue(value: string): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
  if (!match) {
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const d = new Date(year, month, day, hour, minute, 0, 0);
  return Number.isFinite(d.getTime()) ? d : null;
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function getRelativeDayLabel(target: Date): string {
  const today = startOfDay(new Date());
  const dayDiff = Math.round(
    (startOfDay(target).getTime() - today.getTime()) / (24 * 60 * 60 * 1000)
  );
  if (dayDiff === 0) return 'Today';
  if (dayDiff === 1) return 'Tomorrow';
  if (dayDiff === -1) return 'Yesterday';
  if (dayDiff > 1 && dayDiff <= 14) return `In ${dayDiff} days`;
  if (dayDiff < -1) return 'Past date';
  return '';
}

function formatReadableDate(d: Date): string {
  return d.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatReadableTime(d: Date): string {
  return d.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function getTimezoneLabel(): string {
  try {
    const parts = Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(
      new Date()
    );
    return parts.find((p) => p.type === 'timeZoneName')?.value || '';
  } catch {
    return '';
  }
}

export function MeetingDateTimePicker({
  value,
  onChange,
  disabled = false,
  id,
}: MeetingDateTimePickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const selectedDate = useMemo(() => {
    const parsed = parseLocalValue(value);
    if (parsed) return parsed;
    const def = new Date(Date.now() + 24 * 60 * 60 * 1000);
    def.setMinutes(0, 0, 0);
    return def;
  }, [value]);

  const [viewYear, setViewYear] = useState(selectedDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(selectedDate.getMonth());

  useEffect(() => {
    if (open) {
      setViewYear(selectedDate.getFullYear());
      setViewMonth(selectedDate.getMonth());
    }
  }, [open, selectedDate]);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc, true);
    };
  }, [open]);

  const today = useMemo(() => startOfDay(new Date()), []);
  const tzLabel = useMemo(() => getTimezoneLabel(), []);
  const relativeLabel = getRelativeDayLabel(selectedDate);

  const calendarDays = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const startWeekday = firstOfMonth.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate();

    const cells: Array<{ date: Date; inCurrentMonth: boolean }> = [];
    for (let i = startWeekday - 1; i >= 0; i--) {
      cells.push({
        date: new Date(viewYear, viewMonth - 1, daysInPrevMonth - i),
        inCurrentMonth: false,
      });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        date: new Date(viewYear, viewMonth, d),
        inCurrentMonth: true,
      });
    }
    const remaining = cells.length % 7 === 0 ? 0 : 7 - (cells.length % 7);
    for (let i = 1; i <= remaining; i++) {
      cells.push({
        date: new Date(viewYear, viewMonth + 1, i),
        inCurrentMonth: false,
      });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const hour24 = selectedDate.getHours();
  const minute = selectedDate.getMinutes();
  const isPm = hour24 >= 12;
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;

  function emitDate(next: Date) {
    onChange(toLocalValue(next));
  }

  function handleSelectDay(day: Date) {
    const next = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate(),
      selectedDate.getHours(),
      selectedDate.getMinutes(),
      0,
      0
    );
    emitDate(next);
    setViewYear(day.getFullYear());
    setViewMonth(day.getMonth());
  }

  function handlePreset(daysFromToday: number, fallbackHour?: number) {
    const base = new Date();
    base.setDate(base.getDate() + daysFromToday);
    const h =
      fallbackHour !== undefined && daysFromToday === 0 && base.getHours() >= selectedDate.getHours()
        ? fallbackHour
        : selectedDate.getHours();
    const next = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate(),
      Math.min(23, Math.max(0, h)),
      daysFromToday === 0 && h === fallbackHour ? 0 : selectedDate.getMinutes(),
      0,
      0
    );
    emitDate(next);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  }

  function handleSetHour12(nextHour12: number) {
    let nextHour24 = nextHour12 % 12;
    if (isPm) nextHour24 += 12;
    const next = new Date(selectedDate);
    next.setHours(nextHour24);
    emitDate(next);
  }

  function handleSetMinute(nextMin: number) {
    const next = new Date(selectedDate);
    next.setMinutes(nextMin, 0, 0);
    emitDate(next);
  }

  function handleSetPeriod(nextPm: boolean) {
    if (nextPm === isPm) return;
    const next = new Date(selectedDate);
    next.setHours(nextPm ? hour24 + 12 : hour24 - 12);
    emitDate(next);
  }

  function handleQuickTime(h24: number, min: number) {
    const next = new Date(selectedDate);
    next.setHours(h24, min, 0, 0);
    emitDate(next);
  }

  function prevMonth() {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function nextMonth() {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  // Next Friday/Saturday (or upcoming weekend day)
  const daysUntilWeekend = (() => {
    const day = today.getDay(); // 0=Sun..6=Sat
    if (day === 5) return 0; // Friday
    if (day === 6) return 0; // Saturday
    return 5 - day;
  })();

  const hasValue = Boolean(parseLocalValue(value));

  return (
    <div ref={containerRef} className="relative">
      {/* Hidden input keeps form serialization intact; validated explicitly on submit */}
      <input type="hidden" name="scheduledFor" value={value} />

      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full min-h-[48px] rounded-xl border px-3.5 py-2 flex items-center justify-between gap-3 text-left transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
          open
            ? 'border-emerald-600 bg-white dark:bg-slate-900 ring-2 ring-emerald-500/25'
            : 'border-slate-200 dark:border-slate-700 bg-slate-50/75 dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-600'
        }`}
      >
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            <Calendar
              className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0"
              aria-hidden="true"
            />
            {hasValue ? formatReadableDate(selectedDate) : 'Select date'}
          </span>
          <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
            |
          </span>
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-300 tabular-nums">
            <Clock
              className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0"
              aria-hidden="true"
            />
            {hasValue ? formatReadableTime(selectedDate) : '--:--'}
            {tzLabel && (
              <span className="text-xs font-normal text-slate-400 dark:text-slate-500">
                {tzLabel}
              </span>
            )}
          </span>
        </span>
        <span className="flex items-center gap-2 shrink-0">
          {relativeLabel && hasValue && (
            <span className="hidden xs:inline-flex sm:inline-flex text-xs font-medium px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/70">
              {relativeLabel}
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
              open ? 'rotate-180 text-emerald-600' : ''
            }`}
            aria-hidden="true"
          />
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.99 }}
            transition={{ duration: 0.16 }}
            role="dialog"
            aria-label="Choose meeting date and time"
            className="mt-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-xl overflow-hidden"
          >
            {/* Quick Day Presets */}
            <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-900/50 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handlePreset(0, Math.min(23, new Date().getHours() + 1))}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  isSameDay(selectedDate, today)
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => handlePreset(1)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  relativeLabel === 'Tomorrow'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                }`}
              >
                Tomorrow
              </button>
              <button
                type="button"
                onClick={() => handlePreset(daysUntilWeekend)}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold border bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400 transition-colors cursor-pointer"
              >
                Weekend
              </button>
              <button
                type="button"
                onClick={() => handlePreset(7)}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold border bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400 transition-colors cursor-pointer"
              >
                Next Week
              </button>
            </div>

            {/* Main Grid: Calendar + Time Picker */}
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_13.5rem] divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-slate-800">
              {/* Calendar Side */}
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={prevMonth}
                    aria-label="Previous month"
                    className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <div className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-white tabular-nums">
                    {MONTH_NAMES[viewMonth]} {viewYear}
                  </div>
                  <button
                    type="button"
                    onClick={nextMonth}
                    aria-label="Next month"
                    className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="grid grid-cols-7 text-center">
                  {WEEKDAYS.map((wd) => (
                    <div
                      key={wd}
                      className="text-xs font-semibold text-slate-400 dark:text-slate-500 py-1"
                    >
                      {wd}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-0.5">
                  {calendarDays.map(({ date, inCurrentMonth }) => {
                    const isSelected = isSameDay(date, selectedDate);
                    const isToday = isSameDay(date, today);
                    const isPast = startOfDay(date).getTime() < today.getTime();
                    return (
                      <button
                        key={date.toISOString()}
                        type="button"
                        disabled={isPast}
                        onClick={() => handleSelectDay(date)}
                        className={`h-9 w-full rounded-lg text-[13px] tabular-nums transition-colors ${
                          isSelected
                            ? 'bg-emerald-700 text-white font-bold shadow-sm'
                            : isPast
                              ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                              : isToday
                                ? 'font-bold text-emerald-700 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/60 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer'
                                : inCurrentMonth
                                  ? 'text-slate-800 dark:text-slate-200 font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer'
                                  : 'text-slate-400 dark:text-slate-600 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer'
                        }`}
                      >
                        {date.getDate()}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Time Side */}
              <div className="p-3.5 space-y-3.5 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="text-xs font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                    Time
                  </div>

                  {/* Hour : Minute + AM/PM */}
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Hour"
                      value={hour12}
                      onChange={(e) => handleSetHour12(Number(e.target.value))}
                      className="flex-1 min-w-0 h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900 px-2 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                    >
                      {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                        <option key={h} value={h}>
                          {pad(h)}
                        </option>
                      ))}
                    </select>
                    <span className="text-sm font-bold text-slate-400">:</span>
                    <select
                      aria-label="Minute"
                      value={MINUTES.includes(minute as (typeof MINUTES)[number]) ? minute : Math.floor(minute / 5) * 5}
                      onChange={(e) => handleSetMinute(Number(e.target.value))}
                      className="flex-1 min-w-0 h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900 px-2 text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                    >
                      {MINUTES.map((m) => (
                        <option key={m} value={m}>
                          {pad(m)}
                        </option>
                      ))}
                    </select>
                    <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0">
                      <button
                        type="button"
                        onClick={() => handleSetPeriod(false)}
                        className={`px-2 h-10 text-xs font-bold transition-colors cursor-pointer ${
                          !isPm
                            ? 'bg-emerald-700 text-white'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-50'
                        }`}
                      >
                        AM
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetPeriod(true)}
                        className={`px-2 h-10 text-xs font-bold transition-colors cursor-pointer ${
                          isPm
                            ? 'bg-emerald-700 text-white'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-50'
                        }`}
                      >
                        PM
                      </button>
                    </div>
                  </div>

                  {/* Quick Time Slots */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Popular times
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {QUICK_TIMES.map((slot) => {
                        const active = hour24 === slot.hour24 && minute === slot.minute;
                        return (
                          <button
                            key={slot.label}
                            type="button"
                            onClick={() => handleQuickTime(slot.hour24, slot.minute)}
                            className={`px-2 py-1.5 rounded-lg text-xs font-semibold tabular-nums border transition-colors cursor-pointer ${
                              active
                                ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-500'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-emerald-300'
                            }`}
                          >
                            {slot.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="w-full min-h-[38px] rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-[13px] font-semibold transition-colors cursor-pointer"
                >
                  Apply Date &amp; Time
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
