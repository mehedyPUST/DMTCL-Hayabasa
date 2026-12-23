'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Ban, CalendarClock, Loader2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { CoopMeeting, MeetingRescheduleRequest } from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { formatDateTime } from '../../utils/format.ts';
import { useBodyScrollLock } from '../../utils/modalLock.ts';
import { MeetingDateTimePicker } from './MeetingDateTimePicker.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

export interface RescheduleRespondTarget {
  meeting: CoopMeeting;
  request: MeetingRescheduleRequest;
  mode: 'reschedule' | 'decline';
}

function toLocalDateTimeInput(isoString: string): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function MeetingRescheduleRespondModal({
  target,
  isBn,
  onClose,
  onResolved,
}: {
  target: RescheduleRespondTarget | null;
  isBn: boolean;
  onClose: () => void;
  onResolved: () => void | Promise<void>;
}) {
  const toast = useToast();
  const [mounted, setMounted] = useState(false);
  const [newLocalDateTime, setNewLocalDateTime] = useState('');
  const [resolutionNote, setResolutionNote] = useState('');
  const [busy, setBusy] = useState(false);

  useBodyScrollLock(Boolean(target));

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!target) return;
    setNewLocalDateTime(toLocalDateTimeInput(target.meeting.scheduledFor));
    setResolutionNote('');
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, busy, onClose]);

  async function handleSubmit() {
    if (!target) return;
    const trimmedNote = resolutionNote.trim();

    let newScheduledForIso: string | undefined;
    if (target.mode === 'reschedule') {
      const parsed = new Date(newLocalDateTime);
      if (!newLocalDateTime || Number.isNaN(parsed.getTime())) {
        toast.error(
          isBn ? 'নতুন সময় দিন' : 'Invalid date/time',
          isBn
            ? 'অনুগ্রহ করে মিটিংয়ের নতুন তারিখ ও সময় নির্বাচন করুন।'
            : 'Please pick a valid new date and time for the meeting.'
        );
        return;
      }
      newScheduledForIso = parsed.toISOString();
    }

    setBusy(true);
    try {
      await api.respondMeetingRescheduleRequest(target.meeting.id, target.request.id, {
        action: target.mode,
        ...(newScheduledForIso ? { newScheduledFor: newScheduledForIso } : {}),
        ...(trimmedNote ? { resolutionNote: trimmedNote } : {}),
      });
      if (target.mode === 'reschedule') {
        toast.success(
          isBn ? 'মিটিংয়ের সময় পরিবর্তন হয়েছে' : 'Meeting rescheduled',
          isBn
            ? 'নতুন সময় সংরক্ষণ করে সংশ্লিষ্ট সদস্যদের জানানো হয়েছে।'
            : 'The new time is saved and invited members have been notified.'
        );
      } else {
        toast.success(
          isBn ? 'উত্তর পাঠানো হয়েছে' : 'Response sent',
          isBn
            ? 'আবেদনকারীকে বিনীতভাবে জানানো হয়েছে যে সময় পরিবর্তন সম্ভব নয়।'
            : `${target.request.requesterName} has been notified that rescheduling is not possible.`
        );
      }
      onClose();
      await onResolved();
    } catch (err) {
      toast.error(
        isBn ? 'সম্পন্ন করা যায়নি' : 'Action failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setBusy(false);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {target && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="reschedule-respond-title"
          className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-[2px]"
          onClick={() => !busy && onClose()}
        >
          <motion.div
            initial={{ scale: 0.96, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.96, opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                    target.mode === 'reschedule'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200/80 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400'
                      : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200/80 dark:border-rose-800 text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {target.mode === 'reschedule' ? (
                    <CalendarClock className="w-5 h-5" aria-hidden="true" />
                  ) : (
                    <Ban className="w-5 h-5" aria-hidden="true" />
                  )}
                </div>
                <div className="min-w-0">
                  <h3
                    id="reschedule-respond-title"
                    className="font-display text-base font-bold text-slate-900 dark:text-white"
                  >
                    {target.mode === 'reschedule'
                      ? isBn
                        ? 'মিটিংয়ের নতুন সময় নির্ধারণ করুন'
                        : 'Reschedule Meeting'
                      : isBn
                        ? 'দুঃখিত, সময় পরিবর্তন সম্ভব নয়'
                        : "Mark \"Sorry, it's not possible\""}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {target.meeting.title} · {formatDateTime(target.meeting.scheduledFor)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                aria-label="Close"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25 px-3.5 py-2.5 text-xs space-y-1">
              <div className="font-semibold text-amber-900 dark:text-amber-200">
                {target.request.requesterName}
                {target.request.requesterCode ? ` (${target.request.requesterCode})` : ''}
              </div>
              <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                {target.request.reason}
              </p>
            </div>

            {target.mode === 'reschedule' && (
              <div className="space-y-1.5">
                <label
                  htmlFor="reschedule-new-datetime"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  {isBn ? 'নতুন তারিখ ও সময়' : 'New Date & Time'}
                </label>
                <MeetingDateTimePicker
                  id="reschedule-new-datetime"
                  value={newLocalDateTime}
                  onChange={setNewLocalDateTime}
                  disabled={busy}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="reschedule-host-note"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {target.mode === 'reschedule'
                  ? isBn
                    ? 'সদস্যদের জন্য সংক্ষিপ্ত নোট (ঐচ্ছিক)'
                    : 'Note for members (optional)'
                  : isBn
                    ? 'আবেদনকারীর জন্য উত্তর (ঐচ্ছিক)'
                    : 'Reply to requester (optional)'}
              </label>
              <textarea
                id="reschedule-host-note"
                rows={3}
                maxLength={500}
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                disabled={busy}
                placeholder={
                  target.mode === 'reschedule'
                    ? isBn
                      ? 'যেমন: অনেকের সুবিধার্থে সময় পরিবর্তন করা হলো।'
                      : 'e.g., Moved to a better slot so more members can join.'
                    : isBn
                      ? 'দুঃখিত, এই সভার সময় পরিবর্তন করা সম্ভব নয়।'
                      : "Sorry, it's not possible to reschedule this meeting."
                }
                className="w-full text-[13.5px] leading-relaxed rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900 px-3.5 py-2.5 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSubmit()}
                className={`min-h-[40px] px-4 rounded-xl text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors ${
                  target.mode === 'reschedule'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                {target.mode === 'reschedule'
                  ? isBn
                    ? 'সময় পরিবর্তন ও নোটিফাই করুন'
                    : 'Reschedule & Notify'
                  : isBn
                    ? 'সম্ভব নয় চিহ্নিত করুন'
                    : "Sorry, It's Not Possible"}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
