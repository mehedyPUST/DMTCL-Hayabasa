'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  MessageSquareText,
  MinusCircle,
  Search,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type {
  CoopMeeting,
  MeetingRsvp,
  MeetingRsvpDecision,
} from '../../types/cooperative.ts';
import { formatDateTime } from '../../utils/format.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';

export interface RsvpDirectoryEntry {
  id: string;
  name: string;
  memberCode?: string;
  photoUrl?: string;
}

interface MeetingRsvpsModalProps {
  meeting: CoopMeeting | null;
  currentUserId?: string;
  directory?: RsvpDirectoryEntry[];
  isBn: boolean;
  onClose: () => void;
  onViewMemberProfile?: (memberId: string) => void;
}

type RsvpFilterTab = 'all' | MeetingRsvpDecision | 'pending';

const DECISION_ORDER: Record<MeetingRsvpDecision, number> = {
  will_join: 0,
  request_reschedule: 1,
  other: 2,
  busy_respect: 3,
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getDecisionMeta(decision: MeetingRsvpDecision, isBn: boolean) {
  switch (decision) {
    case 'will_join':
      return {
        label: isBn ? 'উপস্থিত থাকবেন' : 'Will attend',
        shortLabel: isBn ? 'থাকবেন' : 'Joining',
        textClass: 'text-emerald-700 dark:text-[#00ED64]',
        barClass: 'bg-emerald-600 dark:bg-[#00ED64]',
        avatarRingClass:
          'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/70',
        Icon: CheckCircle2,
      };
    case 'busy_respect':
      return {
        label: isBn ? 'উপস্থিত থাকতে পারবেন না' : 'Unable to attend',
        shortLabel: isBn ? 'পারবেন না' : 'Unable',
        textClass: 'text-slate-600 dark:text-slate-300',
        barClass: 'bg-slate-400 dark:bg-slate-500',
        avatarRingClass:
          'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700/70',
        Icon: MinusCircle,
      };
    case 'request_reschedule':
      return {
        label: isBn ? 'সময় পরিবর্তনের অনুরোধ' : 'Requested reschedule',
        shortLabel: isBn ? 'সময় পরিবর্তন' : 'Reschedule',
        textClass: 'text-amber-700 dark:text-amber-300',
        barClass: 'bg-amber-500 dark:bg-amber-400',
        avatarRingClass:
          'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/70',
        Icon: CalendarClock,
      };
    default:
      return {
        label: isBn ? 'অন্যান্য / নোট' : 'Other',
        shortLabel: isBn ? 'অন্যান্য' : 'Other',
        textClass: 'text-sky-700 dark:text-sky-300',
        barClass: 'bg-sky-500 dark:bg-sky-400',
        avatarRingClass:
          'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-800/70',
        Icon: MessageSquareText,
      };
  }
}

export function MeetingRsvpsModal({
  meeting,
  currentUserId,
  directory = [],
  isBn,
  onClose,
  onViewMemberProfile,
}: MeetingRsvpsModalProps) {
  const [mounted, setMounted] = useState(false);
  const [filter, setFilter] = useState<RsvpFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [failedPhotos, setFailedPhotos] = useState<Record<string, boolean>>({});
  const modalTokenRef = useRef<symbol | null>(null);

  useBodyScrollLock(Boolean(meeting));

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!meeting) return;
    setFilter('all');
    setSearchQuery('');
  }, [meeting?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!meeting) return;
    const token = Symbol('MeetingRsvpsModal');
    modalTokenRef.current = token;
    const unregister = registerTopModal(token);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token)) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unregister();
      modalTokenRef.current = null;
    };
  }, [meeting, onClose]);

  const directoryById = useMemo(() => {
    const map = new Map<string, RsvpDirectoryEntry>();
    for (const m of directory) {
      map.set(m.id, m);
    }
    return map;
  }, [directory]);

  const safeRsvps: MeetingRsvp[] = useMemo(() => {
    if (!meeting || !Array.isArray(meeting.rsvps)) return [];
    return [...meeting.rsvps].sort((a, b) => {
      const orderDiff = (DECISION_ORDER[a.decision] ?? 9) - (DECISION_ORDER[b.decision] ?? 9);
      if (orderDiff !== 0) return orderDiff;
      const tA = new Date(a.respondedAt).getTime() || 0;
      const tB = new Date(b.respondedAt).getTime() || 0;
      return tB - tA;
    });
  }, [meeting]);

  const counts = useMemo(() => {
    const map: Record<MeetingRsvpDecision, number> = {
      will_join: 0,
      busy_respect: 0,
      request_reschedule: 0,
      other: 0,
    };
    for (const r of safeRsvps) {
      if (r.decision in map) map[r.decision] += 1;
    }
    return map;
  }, [safeRsvps]);

  // Exact pending invitees only when audience is explicitly selected_members
  const pendingMembers = useMemo(() => {
    if (!meeting || meeting.audience !== 'selected_members') return [];
    const invitedIds = Array.isArray(meeting.audienceMemberIds) ? meeting.audienceMemberIds : [];
    if (invitedIds.length === 0 || directory.length === 0) return [];
    const respondedIds = new Set(safeRsvps.map((r) => r.memberId));
    return invitedIds
      .filter((id) => !respondedIds.has(id))
      .map((id) => directoryById.get(id))
      .filter((entry): entry is RsvpDirectoryEntry => Boolean(entry));
  }, [meeting, directory.length, safeRsvps, directoryById]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredRsvps = useMemo(() => {
    if (filter === 'pending') return [];
    return safeRsvps.filter((r) => {
      if (filter !== 'all' && r.decision !== filter) return false;
      if (!normalizedQuery) return true;
      const hay = [r.memberName, r.memberCode, r.note].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [safeRsvps, filter, normalizedQuery]);

  const filteredPending = useMemo(() => {
    if (filter !== 'all' && filter !== 'pending') return [];
    if (!normalizedQuery) return pendingMembers;
    return pendingMembers.filter((m) =>
      [m.name, m.memberCode].filter(Boolean).join(' ').toLowerCase().includes(normalizedQuery)
    );
  }, [pendingMembers, filter, normalizedQuery]);

  const totalCountForSearch = safeRsvps.length + pendingMembers.length;
  const totalResponded = safeRsvps.length;

  const tabs: Array<{ id: RsvpFilterTab; label: string; count: number }> = [
    { id: 'all', label: isBn ? 'সবাই' : 'All', count: totalResponded },
    {
      id: 'will_join',
      label: getDecisionMeta('will_join', isBn).shortLabel,
      count: counts.will_join,
    },
    {
      id: 'request_reschedule',
      label: getDecisionMeta('request_reschedule', isBn).shortLabel,
      count: counts.request_reschedule,
    },
    {
      id: 'busy_respect',
      label: getDecisionMeta('busy_respect', isBn).shortLabel,
      count: counts.busy_respect,
    },
    {
      id: 'other',
      label: getDecisionMeta('other', isBn).shortLabel,
      count: counts.other,
    },
    ...(pendingMembers.length > 0
      ? [
          {
            id: 'pending' as const,
            label: isBn ? 'অপেক্ষমাণ' : 'Pending',
            count: pendingMembers.length,
          },
        ]
      : []),
  ];

  const renderAvatar = (
    memberId: string,
    name: string,
    ringClass: string
  ) => {
    const photoUrl = directoryById.get(memberId)?.photoUrl;
    const showPhoto = Boolean(photoUrl && !failedPhotos[memberId]);
    if (showPhoto) {
      return (
        <img
          src={photoUrl}
          alt={name}
          onError={() =>
            setFailedPhotos((prev) => ({
              ...prev,
              [memberId]: true,
            }))
          }
          className="w-9 h-9 rounded-full object-cover border border-slate-200 dark:border-[#163948] shrink-0"
        />
      );
    }
    return (
      <div
        aria-hidden="true"
        className={`w-9 h-9 rounded-full border flex items-center justify-center text-xs font-bold shrink-0 ${ringClass}`}
      >
        {getInitials(name)}
      </div>
    );
  };

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {meeting && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="meeting-rsvps-modal-title"
          className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          onClick={onClose}
        >
          <motion.div
            initial={{ scale: 0.96, opacity: 0, y: 8 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.96, opacity: 0, y: 6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#02232d] shadow-2xl overflow-hidden flex flex-col max-h-[86vh]"
          >
            {/* Header */}
            <div className="px-5 pt-5 pb-4 sm:px-6 border-b border-slate-100 dark:border-[#163948] flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl border border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/55 text-emerald-700 dark:text-[#00ED64] flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <h3
                    id="meeting-rsvps-modal-title"
                    className="font-display text-base sm:text-[17px] font-bold tracking-tight text-slate-900 dark:text-white leading-snug"
                  >
                    {isBn ? 'RSVP উত্তরসমূহ' : 'RSVP Responses'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                    {meeting.title} · {formatDateTime(meeting.scheduledFor)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={isBn ? 'বন্ধ করুন' : 'Close'}
                className="w-9 h-9 rounded-xl inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#082B39] transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Proportional Breakdown Bar & Interactive Filter Tabs */}
            <div className="px-5 pt-3.5 pb-3 sm:px-6 border-b border-slate-100 dark:border-[#163948] space-y-3 shrink-0 bg-slate-50/50 dark:bg-[#01141C]/50">
              {totalResponded > 0 && (
                <div className="space-y-1.5">
                  <div
                    className="h-1.5 w-full rounded-full overflow-hidden bg-slate-200/80 dark:bg-[#082B39] flex"
                    aria-hidden="true"
                  >
                    {(['will_join', 'request_reschedule', 'other', 'busy_respect'] as const).map(
                      (decision) => {
                        const val = counts[decision];
                        if (!val) return null;
                        const pct = (val / totalResponded) * 100;
                        return (
                          <div
                            key={decision}
                            style={{ width: `${pct}%` }}
                            className={`h-full transition-all duration-300 ${getDecisionMeta(decision, isBn).barClass}`}
                          />
                        );
                      }
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span className="font-medium text-emerald-700 dark:text-[#00ED64]">
                      {counts.will_join} {isBn ? 'উপস্থিত থাকবেন' : 'joining'}
                    </span>
                    {counts.request_reschedule > 0 && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span className="font-medium text-amber-700 dark:text-amber-300">
                          {counts.request_reschedule}{' '}
                          {isBn ? 'সময় পরিবর্তন চান' : 'reschedule'}
                        </span>
                      </>
                    )}
                    {counts.busy_respect > 0 && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span>
                          {counts.busy_respect} {isBn ? 'পারবেন না' : 'unable'}
                        </span>
                      </>
                    )}
                    {counts.other > 0 && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span className="text-sky-700 dark:text-sky-300">
                          {counts.other} {isBn ? 'অন্যান্য' : 'other'}
                        </span>
                      </>
                    )}
                    {pendingMembers.length > 0 && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span>
                          {pendingMembers.length}{' '}
                          {isBn ? 'জন উত্তর দেননি' : 'awaiting response'}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Filter Tabs */}
              <div
                role="tablist"
                aria-label={isBn ? 'RSVP ফিল্টার' : 'Filter RSVPs'}
                className="flex flex-nowrap overflow-x-auto no-scrollbar scroll-smooth items-center gap-1 p-0.5 rounded-xl bg-slate-200/60 dark:bg-[#01141C] w-full sm:w-fit max-w-full"
              >
                {tabs.map((tab) => {
                  const active = filter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setFilter(tab.id)}
                      className={`relative px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 ${
                        active
                          ? 'text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="rsvp-modal-filter-pill"
                          transition={{ type: 'spring', stiffness: 400, damping: 34 }}
                          className="absolute inset-0 rounded-lg bg-emerald-700 dark:bg-emerald-600"
                        />
                      )}
                      <span className="relative z-10 inline-flex items-center gap-1.5">
                        <span>{tab.label}</span>
                        <span
                          className={`font-mono text-[11px] ${
                            active ? 'text-emerald-100' : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {tab.count}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Search (shown when 5+ members) */}
              {totalCountForSearch >= 5 && (
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={isBn ? 'সদস্যের নাম বা কোড খুঁজুন…' : 'Search member name or code…'}
                    aria-label={isBn ? 'সদস্য খুঁজুন' : 'Search members'}
                    className="w-full h-9 pl-9 pr-8 rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label={isBn ? 'খোঁজ মুছুন' : 'Clear search'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-md inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Member List */}
            <div className="flex-1 overflow-y-auto scrollbar-subtle min-h-[180px]">
              {filteredRsvps.length === 0 && filteredPending.length === 0 ? (
                <div className="px-6 py-12 text-center space-y-2">
                  <div className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-[#082B39] text-slate-400 dark:text-slate-500 flex items-center justify-center mx-auto">
                    <Users className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {safeRsvps.length === 0
                      ? isBn
                        ? 'এখনো কেউ RSVP দেননি'
                        : 'No RSVPs yet'
                      : isBn
                        ? 'এই ফিল্টারে কোনো সদস্য নেই'
                        : 'No matching responses'}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                    {safeRsvps.length === 0
                      ? isBn
                        ? 'সদস্যরা মিটিংয়ে সাড়া দিলে এখানে তাদের তালিকা দেখা যাবে।'
                        : 'Member responses will appear here as soon as they mark their RSVP.'
                      : isBn
                        ? 'অন্য ফিল্টার বা নাম দিয়ে চেষ্টা করুন।'
                        : 'Try another filter tab or clear the search.'}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-[#163948]/75">
                  {filteredRsvps.map((rsvp) => {
                    const meta = getDecisionMeta(rsvp.decision, isBn);
                    const DecisionIcon = meta.Icon;
                    const isSelf = Boolean(currentUserId && rsvp.memberId === currentUserId);
                    return (
                      <div
                        key={rsvp.memberId}
                        className={`px-5 py-3.5 sm:px-6 flex items-start gap-3 transition-colors ${
                          isSelf
                            ? 'bg-emerald-50/35 dark:bg-emerald-950/15'
                            : 'hover:bg-slate-50/75 dark:hover:bg-[#04232E]/70'
                        }`}
                      >
                        {renderAvatar(rsvp.memberId, rsvp.memberName, meta.avatarRingClass)}

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
                              {onViewMemberProfile ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onViewMemberProfile(rsvp.memberId);
                                  }}
                                  className="text-sm font-semibold text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-[#00ED64] hover:underline truncate cursor-pointer text-left"
                                >
                                  {rsvp.memberName}
                                </button>
                              ) : (
                                <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                  {rsvp.memberName}
                                </span>
                              )}
                              {isSelf && (
                                <span className="text-[11px] font-medium text-emerald-700 dark:text-[#00ED64]">
                                  ({isBn ? 'আপনি' : 'You'})
                                </span>
                              )}
                              {rsvp.memberCode && (
                                <span className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500">
                                  {rsvp.memberCode}
                                </span>
                              )}
                            </div>

                            <span
                              className={`inline-flex items-center gap-1 text-xs font-semibold whitespace-nowrap shrink-0 ${meta.textClass}`}
                            >
                              <DecisionIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>{meta.label}</span>
                            </span>
                          </div>

                          {rsvp.note && (
                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                              {rsvp.note}
                            </p>
                          )}

                          {rsvp.respondedAt && (
                            <div className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500">
                              {formatDateTime(rsvp.respondedAt)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {filteredPending.length > 0 && (
                    <>
                      {filter === 'all' && filteredRsvps.length > 0 && (
                        <div className="px-5 py-2 sm:px-6 bg-slate-50/90 dark:bg-[#01141C]/80 border-y border-slate-100 dark:border-[#163948]/75">
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                            {isBn
                              ? `এখনো উত্তর দেননি (${filteredPending.length})`
                              : `Awaiting response (${filteredPending.length})`}
                          </span>
                        </div>
                      )}
                      {filteredPending.map((member) => (
                        <div
                          key={`pending-${member.id}`}
                          className="px-5 py-3 sm:px-6 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-[#04232E]/60 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {renderAvatar(
                              member.id,
                              member.name,
                              'bg-slate-100 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400 border-slate-200/70 dark:border-slate-700/60'
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {onViewMemberProfile ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onViewMemberProfile(member.id);
                                    }}
                                    className="text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-[#00ED64] hover:underline truncate cursor-pointer text-left"
                                  >
                                    {member.name}
                                  </button>
                                ) : (
                                  <span className="text-sm font-medium text-slate-700 dark:text-slate-200 truncate">
                                    {member.name}
                                  </span>
                                )}
                                {member.memberCode && (
                                  <span className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                                    {member.memberCode}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
                            <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{isBn ? 'উত্তর বাকি' : 'Pending'}</span>
                          </span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 sm:px-6 border-t border-slate-100 dark:border-[#163948] bg-slate-50/60 dark:bg-[#01141C]/60 flex items-center justify-between gap-3 shrink-0">
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {isBn
                  ? `মোট ${totalResponded} জন উত্তর দিয়েছেন`
                  : `${totalResponded} responded`}
                {counts.will_join > 0
                  ? isBn
                    ? ` · ${counts.will_join} জন উপস্থিত থাকবেন`
                    : ` · ${counts.will_join} joining`
                  : ''}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] sm:h-9 px-4 rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#082B39] transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
              >
                {isBn ? 'বন্ধ করুন' : 'Close'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
