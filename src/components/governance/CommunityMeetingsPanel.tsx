'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Ban,
  BellRing,
  CalendarClock,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCopy,
  Clock,
  ExternalLink,
  FileText,
  History,
  Link2,
  ListChecks,
  Loader2,
  MapPin,
  PenLine,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  UserCheck,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useLocale } from 'next-intl';
import { AnimatePresence, motion } from 'motion/react';
import type {
  CoopMeeting,
  MeetingAudience,
  MeetingRsvpDecision,
  PublicUser,
  UserRole,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { formatDateTime } from '../../utils/format.ts';
import {
  canUserFinalizeMeetingMinutes,
  canUserWriteMeetingMinutes,
  computeMeetingCountdownBar,
  getAllowedMeetingAudiences,
  getDefaultMeetingAudience,
  getMeetingMinutesEntries,
  getMeetingTimestampMs,
  hasUserAttendedMeeting,
  normalizeMeetingStatus,
} from '../../utils/meetings.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';
import { subscribeRealtimeEvents } from '../../utils/realtimeClient.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';
import { MeetingDateTimePicker } from './MeetingDateTimePicker.tsx';
import { MeetingLiveCountdown } from './MeetingLiveCountdown.tsx';
import { MeetingRescheduleRespondModal, type RescheduleRespondTarget } from './MeetingRescheduleRespondModal.tsx';
import { MeetingRsvpsModal } from './MeetingRsvpsModal.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

interface DirectoryMember {
  id: string;
  name: string;
  role: UserRole;
  memberCode: string;
  photoUrl?: string;
}

interface CommunityMeetingsPanelProps {
  user: PublicUser;
  isShuraMember?: boolean;
  isAccountsMember?: boolean;
  directory: DirectoryMember[];
  initialMeetings?: CoopMeeting[];
  initialLoading?: boolean;
  initialError?: string | null;
  onRefreshMeetings?: () => void;
  onViewMemberProfile?: (memberId: string) => void;
}

const PLATFORMS = [
  'Zoom',
  'Google Meet',
  'Microsoft Teams',
  'In person',
  'Phone call',
  'Other',
] as const;

const RSVP_OPTIONS: Array<{
  id: MeetingRsvpDecision;
  label: string;
  labelBn: string;
  description: string;
  descriptionBn: string;
  tone: string;
}> = [
  {
    id: 'will_join',
    label: 'InshaAllah, I will attend',
    labelBn: 'ইনশাআল্লাহ, আমি উপস্থিত থাকবো',
    description: 'Count me in — I plan to join on time.',
    descriptionBn: 'যথাসময়ে সভায় অংশগ্রহণ করার চেষ্টা করবো।',
    tone: 'border-emerald-300 bg-emerald-50/80 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
  },
  {
    id: 'busy_respect',
    label: 'Unable to attend',
    labelBn: 'উপস্থিত থাকতে পারবো না',
    description: "Sorry I can't make it; I respect all decisions made by the group.",
    descriptionBn:
      'দুঃখিত, ব্যস্ততার কারণে থাকতে পারছি না; সভার সকল সিদ্ধান্তে আমার পূর্ণ শ্রদ্ধা থাকবে।',
    tone: 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300',
  },
  {
    id: 'request_reschedule',
    label: 'Request a different time',
    labelBn: 'সময় পরিবর্তনের অনুরোধ',
    description: "I'd really like to join — please consider rescheduling if possible.",
    descriptionBn:
      'আমি এই সভায় থাকতে আগ্রহী; সম্ভব হলে সময়টি পরিবর্তনের অনুরোধ করছি।',
    tone: 'border-amber-300 bg-amber-50/80 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  },
  {
    id: 'other',
    label: 'Other / Share a note',
    labelBn: 'অন্যান্য / সংক্ষিপ্ত বার্তা',
    description: 'Leave a brief update for the host and members.',
    descriptionBn: 'আয়োজক ও সদস্যদের জন্য আপনার সংক্ষিপ্ত বার্তা লিখুন।',
    tone: 'border-sky-300 bg-sky-50/80 text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300',
  },
];

function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parseLocalDateTimeInput(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (match) {
    const d = new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6] || 0),
      0
    );
    return Number.isFinite(d.getTime()) ? d : null;
  }
  const parsed = new Date(trimmed);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

const MAX_AGENDA_PDF_BYTES = 10 * 1024 * 1024;

function buildMinutesPlainText(meeting: CoopMeeting): string {
  const lines: string[] = [
    `AMANAH COOPERATIVE — OFFICIAL MEETING MINUTES`,
    `Title: ${meeting.title}`,
    `Date & Time: ${formatDateTime(meeting.scheduledFor)}`,
    `Hosted By: ${meeting.createdByName}`,
    `Platform: ${meeting.platform || '—'}`,
  ];
  if (typeof meeting.attendeesCount === 'number') {
    lines.push(`Attendance: ${meeting.attendeesCount}`);
  }
  if (meeting.agenda) {
    lines.push('', `AGENDA`, meeting.agenda);
  }
  if (meeting.agendaPdfUrl) {
    lines.push(`Agenda PDF: ${meeting.agendaPdfUrl}`);
  }
  const entries = getMeetingMinutesEntries(meeting);
  if (entries.length > 0) {
    lines.push('', `MEETING MINUTES (${entries.length} ${entries.length === 1 ? 'contributor' : 'contributors'})`);
    entries.forEach((entry, idx) => {
      const code = entry.authorCode ? ` (${entry.authorCode})` : '';
      const whenLabel = formatDateTime(entry.updatedAt || entry.recordedAt);
      lines.push(
        '',
        `--- ${idx + 1}. ${entry.authorName}${code} · ${whenLabel} ---`,
        entry.minutes
      );
      if (entry.keyDecisions) {
        lines.push('', `Key Decisions:`, entry.keyDecisions);
      }
      if (entry.actionItems) {
        lines.push('', `Action Items:`, entry.actionItems);
      }
    });
  }
  return lines.join('\n');
}

type MeetingGroupKey =
  | 'selected_members'
  | 'shura_committee'
  | 'accounts_committee'
  | 'accounts_and_shura'
  | 'all_members';

const MEETING_GROUP_ORDER: readonly MeetingGroupKey[] = [
  'selected_members',
  'accounts_and_shura',
  'shura_committee',
  'accounts_committee',
  'all_members',
] as const;

function resolveMeetingGroupKey(meeting: CoopMeeting): MeetingGroupKey {
  const selected = Array.isArray(meeting.audienceMemberIds) ? meeting.audienceMemberIds : [];
  if (meeting.audience === 'selected_members' || selected.length > 0) {
    return 'selected_members';
  }
  if (meeting.audience === 'accounts_and_shura') return 'accounts_and_shura';
  if (meeting.audience === 'shura_committee') return 'shura_committee';
  if (meeting.audience === 'accounts_committee') return 'accounts_committee';
  return 'all_members';
}

export function CommunityMeetingsPanel({
  user,
  isShuraMember = false,
  isAccountsMember = false,
  directory,
  initialMeetings,
  initialLoading,
  initialError,
  onRefreshMeetings,
  onViewMemberProfile,
}: CommunityMeetingsPanelProps) {
  const locale = useLocale();
  const isBn = locale === 'bn';
  const toast = useToast();
  const isAdmin = user.role === 'admin';
  const meetingRoleFlags = useMemo(
    () => ({
      isAdmin,
      isShuraMember: !isAdmin && Boolean(isShuraMember),
      isAccountsMember: !isAdmin && Boolean(isAccountsMember),
    }),
    [isAdmin, isShuraMember, isAccountsMember]
  );
  const allowedAudiences = useMemo(
    () => getAllowedMeetingAudiences(meetingRoleFlags),
    [meetingRoleFlags]
  );
  const defaultAudience = getDefaultMeetingAudience(meetingRoleFlags);
  const canSchedule = allowedAudiences.length > 0;

  const hasExternalMeetings = initialMeetings !== undefined;
  const [meetings, setMeetings] = useState<CoopMeeting[]>(() =>
    Array.isArray(initialMeetings) ? initialMeetings : []
  );
  const [loading, setLoading] = useState<boolean>(() =>
    hasExternalMeetings
      ? Boolean(initialLoading) && (!Array.isArray(initialMeetings) || initialMeetings.length === 0)
      : true
  );
  const [loadError, setLoadError] = useState<string | null>(initialError || null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [activeTab, setActiveTab] = useState<'upcoming' | 'history'>('upcoming');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [schedulerOpen, setSchedulerOpen] = useState(false);
  const [editingMeeting, setEditingMeeting] = useState<CoopMeeting | null>(null);
  const [resendNotificationOnEdit, setResendNotificationOnEdit] = useState(true);
  const [clearExistingAgendaPdf, setClearExistingAgendaPdf] = useState(false);
  const [cancelTargetMeeting, setCancelTargetMeeting] = useState<CoopMeeting | null>(null);
  const [notifyOnCancel, setNotifyOnCancel] = useState(true);
  const [deleteTargetMeeting, setDeleteTargetMeeting] = useState<CoopMeeting | null>(null);
  const [deletingMeetingId, setDeletingMeetingId] = useState<string | null>(null);
  const [portalMounted, setPortalMounted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [rsvpBusyId, setRsvpBusyId] = useState<string | null>(null);
  const [rsvpNote, setRsvpNote] = useState<Record<string, string>>({});
  const [rsvpDraftDecision, setRsvpDraftDecision] = useState<Record<string, MeetingRsvpDecision>>({});
  const rsvpNoteRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const [rescheduleConfirmTarget, setRescheduleConfirmTarget] = useState<{
    meeting: CoopMeeting;
    note: string;
  } | null>(null);
  const [rescheduleConfirmBusy, setRescheduleConfirmBusy] = useState(false);
  const [rescheduleRespondTarget, setRescheduleRespondTarget] =
    useState<RescheduleRespondTarget | null>(null);
  const [rsvpModalMeetingId, setRsvpModalMeetingId] = useState<string | null>(null);

  // Inline minutes editor state (saved per-author inside the meeting card)
  const [editingMinutesId, setEditingMinutesId] = useState<string | null>(null);
  const [minutesText, setMinutesText] = useState('');
  const [keyDecisionsText, setKeyDecisionsText] = useState('');
  const [actionItemsText, setActionItemsText] = useState('');
  const [attendeesInput, setAttendeesInput] = useState('');
  const [markCompletedCheck, setMarkCompletedCheck] = useState(true);
  const [savingMinutes, setSavingMinutes] = useState(false);

  // Attendance checklist state (managed by scheduler/admin/assigned taker)
  const [attendanceOpenId, setAttendanceOpenId] = useState<string | null>(null);
  const [attendanceDraft, setAttendanceDraft] = useState<string[]>([]);
  const [savingAttendance, setSavingAttendance] = useState(false);

  const modalTokenRef = useRef<symbol | null>(null);
  if (!modalTokenRef.current) {
    modalTokenRef.current = Symbol('CommunityMeetingSchedulerModal');
  }

  useEffect(() => {
    setPortalMounted(true);
  }, []);

  const anyModalOpen =
    (schedulerOpen && (canSchedule || Boolean(editingMeeting))) ||
    Boolean(cancelTargetMeeting) ||
    Boolean(deleteTargetMeeting) ||
    Boolean(rescheduleConfirmTarget);
  useBodyScrollLock(anyModalOpen);

  useEffect(() => {
    if (!anyModalOpen || !modalTokenRef.current) return;
    const token = modalTokenRef.current;
    const unregister = registerTopModal(token);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token)) {
        if (rescheduleConfirmTarget && !rescheduleConfirmBusy) {
          e.preventDefault();
          e.stopPropagation();
          setRescheduleConfirmTarget(null);
          return;
        }
        if (deleteTargetMeeting && !deletingMeetingId) {
          e.preventDefault();
          e.stopPropagation();
          setDeleteTargetMeeting(null);
          return;
        }
        if (cancelTargetMeeting && !statusBusyId) {
          e.preventDefault();
          e.stopPropagation();
          setCancelTargetMeeting(null);
          return;
        }
        if (schedulerOpen && !submitting) {
          e.preventDefault();
          e.stopPropagation();
          setSchedulerOpen(false);
          setEditingMeeting(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      unregister();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [anyModalOpen, schedulerOpen, submitting, cancelTargetMeeting, statusBusyId, deleteTargetMeeting, deletingMeetingId, rescheduleConfirmTarget, rescheduleConfirmBusy]);

  // Scheduler form
  const [title, setTitle] = useState('');
  const [agenda, setAgenda] = useState('');
  const [rewritingAgenda, setRewritingAgenda] = useState(false);
  const [previousAgenda, setPreviousAgenda] = useState<string | null>(null);
  const [agendaPdfUrl, setAgendaPdfUrl] = useState('');
  const [agendaPdfName, setAgendaPdfName] = useState('');
  const [agendaPdfFileId, setAgendaPdfFileId] = useState('');
  const [agendaPdfProvider, setAgendaPdfProvider] = useState('');
  const [uploadingAgendaPdf, setUploadingAgendaPdf] = useState(false);
  const [agendaPdfError, setAgendaPdfError] = useState<string | null>(null);
  const agendaFileInputRef = useRef<HTMLInputElement | null>(null);
  const [when, setWhen] = useState('');
  const [platform, setPlatform] = useState<string>('Zoom');
  const [platformLink, setPlatformLink] = useState('');
  const [audienceMode, setAudienceMode] = useState<MeetingAudience>(defaultAudience);
  const [minutesAssigneeId, setMinutesAssigneeId] = useState<string>('');
  const [assignBusyId, setAssignBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (allowedAudiences.length > 0 && !allowedAudiences.includes(audienceMode)) {
      setAudienceMode(defaultAudience);
    }
  }, [allowedAudiences, audienceMode, defaultAudience]);

  useEffect(() => {
    if (!hasExternalMeetings) return;
    if (Array.isArray(initialMeetings)) {
      setMeetings(initialMeetings);
    }
    if (!initialLoading) {
      setLoading(false);
    }
    if (initialError !== undefined) {
      setLoadError(initialError || null);
    }
  }, [hasExternalMeetings, initialMeetings, initialLoading, initialError]);

  const loadMeetings = useCallback(
    async (options?: { showSpinner?: boolean }) => {
      if (options?.showSpinner) setLoading(true);
      try {
        const res = await api.getMeetings();
        setMeetings(Array.isArray(res.meetings) ? res.meetings : []);
        setLoadError(null);
        onRefreshMeetings?.();
      } catch (err) {
        console.error(err);
        setLoadError(
          err instanceof Error ? err.message : 'Failed to load scheduled meetings.'
        );
      } finally {
        setLoading(false);
      }
    },
    [onRefreshMeetings]
  );

  useEffect(() => {
    if (!hasExternalMeetings) {
      void loadMeetings();
    }
    const handleRefresh = () => {
      void loadMeetings();
    };
    window.addEventListener('amanah:refresh', handleRefresh);
    const unsubscribe = subscribeRealtimeEvents({
      'meeting:scheduled': handleRefresh,
      'meeting:updated': handleRefresh,
    });
    return () => {
      window.removeEventListener('amanah:refresh', handleRefresh);
      unsubscribe();
    };
  }, [hasExternalMeetings, loadMeetings]);

  useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const upcoming = useMemo(
    () =>
      [...meetings]
        .filter((m) => normalizeMeetingStatus(m.status) === 'scheduled')
        .sort((a, b) => {
          const diff = getMeetingTimestampMs(a.scheduledFor) - getMeetingTimestampMs(b.scheduledFor);
          if (diff !== 0) return diff;
          return String(a.scheduledFor || '').localeCompare(String(b.scheduledFor || ''));
        }),
    [meetings]
  );

  const history = useMemo(
    () =>
      [...meetings]
        .filter((m) => {
          const status = normalizeMeetingStatus(m.status);
          return status === 'completed' || status === 'cancelled';
        })
        .sort((a, b) => {
          const aTime = a.completedAt || a.scheduledFor || '';
          const bTime = b.completedAt || b.scheduledFor || '';
          const diff = getMeetingTimestampMs(bTime) - getMeetingTimestampMs(aTime);
          if (diff !== 0) return diff;
          return String(bTime).localeCompare(String(aTime));
        }),
    [meetings]
  );

  const completedCount = useMemo(
    () => meetings.filter((m) => normalizeMeetingStatus(m.status) === 'completed').length,
    [meetings]
  );
  const minutesCount = useMemo(
    () => meetings.filter((m) => getMeetingMinutesEntries(m).length > 0).length,
    [meetings]
  );
  const cancelledCount = useMemo(
    () => meetings.filter((m) => normalizeMeetingStatus(m.status) === 'cancelled').length,
    [meetings]
  );

  function isSchedulerOrAdmin(meeting: CoopMeeting): boolean {
    return isAdmin || meeting.createdById === user.id;
  }

  function canFinalizeMeetingMinutes(meeting: CoopMeeting): boolean {
    return canUserFinalizeMeetingMinutes(meeting, user.id, isAdmin);
  }

  function canWriteMeetingMinutes(meeting: CoopMeeting): boolean {
    return canUserWriteMeetingMinutes(meeting, user.id, isAdmin);
  }

  async function handleAssignMinutesTaker(meeting: CoopMeeting, nextMemberId: string) {
    setAssignBusyId(meeting.id);
    try {
      await api.assignMeetingMinutesTaker(meeting.id, nextMemberId || null);
      toast.success(
        nextMemberId ? 'Minutes taker assigned' : 'Assignment cleared',
        nextMemberId
          ? 'The selected member can now record and update meeting minutes.'
          : 'Scheduler, admin, or attended members can record minutes.'
      );
      await loadMeetings();
    } catch (err) {
      toast.error(
        'Assignment failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setAssignBusyId(null);
    }
  }

  function openAttendanceEditor(meeting: CoopMeeting) {
    setExpandedIds((prev) => ({ ...prev, [meeting.id]: true }));
    if (attendanceOpenId === meeting.id) {
      setAttendanceOpenId(null);
      return;
    }
    const existing =
      Array.isArray(meeting.attendedMemberIds) && meeting.attendedMemberIds.length > 0
        ? meeting.attendedMemberIds
        : (meeting.rsvps || [])
            .filter((r) => r.decision === 'will_join')
            .map((r) => r.memberId);
    setAttendanceDraft(Array.from(new Set(existing)));
    setAttendanceOpenId(meeting.id);
  }

  async function handleSaveAttendance(meeting: CoopMeeting) {
    setSavingAttendance(true);
    try {
      await api.updateMeetingAttendance(meeting.id, attendanceDraft);
      toast.success(
        isBn ? 'উপস্থিতি সংরক্ষিত হয়েছে' : 'Attendance saved',
        isBn
          ? `${attendanceDraft.length} জন উপস্থিত সদস্য এখন মিনিটস লিখতে পারবেন।`
          : `${attendanceDraft.length} attended member${attendanceDraft.length === 1 ? '' : 's'} can now contribute minutes.`
      );
      setAttendanceOpenId(null);
      await loadMeetings();
    } catch (err) {
      toast.error(
        'Could not save attendance',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setSavingAttendance(false);
    }
  }

  function toggleCardExpanded(meetingId: string) {
    setExpandedIds((prev) => ({
      ...prev,
      [meetingId]: !prev[meetingId],
    }));
  }

  function startEditingMinutes(meeting: CoopMeeting) {
    setExpandedIds((prev) => ({ ...prev, [meeting.id]: true }));
    setEditingMinutesId(meeting.id);
    const entries = getMeetingMinutesEntries(meeting);
    const myEntry = entries.find((entry) => entry.authorId === user.id);
    setMinutesText(myEntry?.minutes || '');
    setKeyDecisionsText(myEntry?.keyDecisions || '');
    setActionItemsText(myEntry?.actionItems || '');
    const joiningCount = (meeting.rsvps || []).filter((r) => r.decision === 'will_join').length;
    setAttendeesInput(
      typeof meeting.attendeesCount === 'number'
        ? String(meeting.attendeesCount)
        : Array.isArray(meeting.attendedMemberIds) && meeting.attendedMemberIds.length > 0
          ? String(meeting.attendedMemberIds.length)
          : joiningCount > 0
            ? String(joiningCount)
            : ''
    );
    setMarkCompletedCheck(
      meeting.status === 'scheduled' && canFinalizeMeetingMinutes(meeting)
    );
  }

  function cancelEditingMinutes() {
    if (savingMinutes) return;
    setEditingMinutesId(null);
  }

  function handleClearAgendaPdf() {
    setAgendaPdfUrl('');
    setAgendaPdfName('');
    setAgendaPdfFileId('');
    setAgendaPdfProvider('');
    setAgendaPdfError(null);
    if (agendaFileInputRef.current) {
      agendaFileInputRef.current.value = '';
    }
  }

  async function handleAgendaPdfSelect(file: File | null) {
    if (!file) return;
    setAgendaPdfError(null);
    const isPdf =
      file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    if (!isPdf) {
      const msg = isBn
        ? 'শুধুমাত্র PDF ফাইল আপলোড করা যাবে।'
        : 'Only PDF files are supported for meeting agenda attachments.';
      setAgendaPdfError(msg);
      if (agendaFileInputRef.current) agendaFileInputRef.current.value = '';
      return;
    }
    if (file.size === 0 || file.size > MAX_AGENDA_PDF_BYTES) {
      const msg = isBn
        ? 'PDF ফাইলের আকার ১০ MB এর কম হতে হবে।'
        : 'Agenda PDF must be smaller than 10 MB.';
      setAgendaPdfError(msg);
      if (agendaFileInputRef.current) agendaFileInputRef.current.value = '';
      return;
    }

    setUploadingAgendaPdf(true);
    try {
      const uploaded = await api.uploadFile(file, {
        name: file.name,
        category: 'meeting-agenda',
        subject: title.trim() || 'meeting-agenda',
      });
      if (!uploaded?.url) {
        throw new Error('Upload succeeded without returning a file URL.');
      }
      setAgendaPdfUrl(uploaded.url);
      setAgendaPdfName(file.name || uploaded.filename || 'meeting-agenda.pdf');
      setAgendaPdfFileId(uploaded.fileId || '');
      setAgendaPdfProvider(uploaded.provider || '');
      toast.success(
        isBn ? 'এজেন্ডা PDF আপলোড হয়েছে' : 'Agenda PDF uploaded',
        uploaded.provider === 'imagekit'
          ? isBn
            ? 'ফাইলটি ImageKit-এ সংরক্ষিত হয়েছে।'
            : 'Saved to ImageKit CDN and ready to attach.'
          : isBn
            ? 'ফাইলটি মিটিংয়ে যুক্ত করার জন্য প্রস্তুত।'
            : 'Ready to attach to this meeting.'
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isBn
            ? 'PDF আপলোড করা যায়নি।'
            : 'Failed to upload agenda PDF.';
      setAgendaPdfError(msg);
      toast.error(isBn ? 'আপলোড ব্যর্থ হয়েছে' : 'Upload failed', msg);
    } finally {
      setUploadingAgendaPdf(false);
      if (agendaFileInputRef.current) {
        agendaFileInputRef.current.value = '';
      }
    }
  }

  function resetForm() {
    setTitle('');
    setAgenda('');
    setPreviousAgenda(null);
    setRewritingAgenda(false);
    handleClearAgendaPdf();
    setWhen('');
    setPlatform('Zoom');
    setPlatformLink('');
    setAudienceMode(defaultAudience);
    setMinutesAssigneeId('');
    setEditingMeeting(null);
    setResendNotificationOnEdit(true);
    setClearExistingAgendaPdf(false);
  }

  function openEditMeetingModal(meeting: CoopMeeting) {
    setEditingMeeting(meeting);
    setTitle(meeting.title || '');
    setAgenda(meeting.agenda || '');
    setPreviousAgenda(null);
    setRewritingAgenda(false);
    setAgendaPdfUrl(meeting.agendaPdfUrl || '');
    setAgendaPdfName(meeting.agendaPdfName || '');
    setAgendaPdfFileId(meeting.agendaPdfFileId || '');
    setAgendaPdfProvider('');
    setAgendaPdfError(null);
    setClearExistingAgendaPdf(false);
    const parsedDate = meeting.scheduledFor ? new Date(meeting.scheduledFor) : null;
    if (parsedDate && Number.isFinite(parsedDate.getTime())) {
      setWhen(toLocalInputValue(parsedDate));
    } else {
      const def = new Date(Date.now() + 24 * 60 * 60 * 1000);
      def.setMinutes(0, 0, 0);
      setWhen(toLocalInputValue(def));
    }
    setPlatform(meeting.platform || 'Zoom');
    setPlatformLink(meeting.platformLink || meeting.locationOrLink || '');
    const currentAud = meeting.audience || defaultAudience;
    setAudienceMode(
      allowedAudiences.includes(currentAud) ? currentAud : defaultAudience
    );
    setMinutesAssigneeId(meeting.minutesAssigneeId || '');
    setResendNotificationOnEdit(true);
    setSchedulerOpen(true);
  }

  async function handlePolishAgendaWithAi() {
    if (rewritingAgenda || submitting) return;
    const trimmedAgenda = agenda.trim();
    if (!trimmedAgenda) {
      toast.error(
        isBn ? 'আগে এজেন্ডা লিখুন' : 'Write your agenda first',
        isBn
          ? 'AI দিয়ে সাজানোর আগে মিটিং এজেন্ডা বক্সে কিছু লিখুন।'
          : 'Enter a draft meeting agenda before polishing it with AI.'
      );
      return;
    }

    setRewritingAgenda(true);
    try {
      const res = await api.rewriteWithAi({
        context: 'meeting_schedule',
        title: title.trim() || undefined,
        text: trimmedAgenda,
        tone: 'clear',
      });
      const polished = res.result?.rewrittenText?.trim();
      if (!polished) {
        throw new Error(
          isBn ? 'AI থেকে কোনো পরিমার্জিত লেখা পাওয়া যায়নি।' : 'AI returned an empty agenda.'
        );
      }
      if (polished !== agenda) {
        setPreviousAgenda(agenda);
        setAgenda(polished);
      }
      toast.success(
        isBn ? 'এজেন্ডা পরিমার্জিত হয়েছে' : 'Agenda polished',
        isBn
          ? 'Groq AI দিয়ে এজেন্ডা গুছিয়ে দেওয়া হয়েছে। চাইলে আগের লেখায় ফিরে যেতে পারেন।'
          : 'Polished using Groq AI. Click Undo anytime to restore your draft.'
      );
    } catch (err) {
      toast.error(
        isBn ? 'AI পলিশ করা যায়নি' : 'AI polish unavailable',
        err instanceof Error
          ? err.message
          : isBn
            ? 'এই মুহূর্তে Groq AI ব্যবহার করা যাচ্ছে না। অনুগ্রহ করে পরে আবার চেষ্টা করুন।'
            : 'Could not polish the agenda right now. Please try again.'
      );
    } finally {
      setRewritingAgenda(false);
    }
  }

  async function handleSchedule(e: FormEvent) {
    e.preventDefault();
    if ((!canSchedule && !editingMeeting) || uploadingAgendaPdf || rewritingAgenda) return;
    const trimmedTitle = title.trim();
    const trimmedAgenda = agenda.trim();
    const trimmedWhen = when.trim();
    const trimmedLink = platformLink.trim();
    if (!trimmedTitle || !trimmedWhen || !trimmedLink) {
      toast.error('Missing fields', 'Title, date/time, and platform link are required.');
      return;
    }

    const parsedWhen = parseLocalDateTimeInput(trimmedWhen);
    if (!parsedWhen) {
      toast.error('Invalid date/time', 'Please select a valid meeting date and time.');
      return;
    }

    if (/^(javascript|data|vbscript|file):/i.test(trimmedLink)) {
      toast.error('Invalid link', 'Please enter a valid meeting link or location.');
      return;
    }

    setSubmitting(true);
    try {
      const isoWhen = parsedWhen.toISOString();
      if (editingMeeting) {
        const res = await api.updateMeeting(editingMeeting.id, {
          title: trimmedTitle,
          agenda: trimmedAgenda,
          ...(clearExistingAgendaPdf && !agendaPdfUrl
            ? { clearAgendaPdf: true }
            : agendaPdfUrl
              ? {
                  agendaPdfUrl,
                  agendaPdfName: agendaPdfName || 'meeting-agenda.pdf',
                  ...(agendaPdfFileId ? { agendaPdfFileId } : {}),
                }
              : {}),
          scheduledFor: isoWhen,
          platform: platform.trim(),
          platformLink: trimmedLink,
          locationOrLink: trimmedLink,
          audience: audienceMode,
          minutesAssigneeId: minutesAssigneeId || null,
          notifyMembers: resendNotificationOnEdit,
        });
        toast.success(
          isBn ? 'মিটিং আপডেট হয়েছে' : 'Meeting updated',
          resendNotificationOnEdit
            ? isBn
              ? `${res.notifiedCount ?? 0} জন সদস্যকে পুনরায় নোটিফিকেশন পাঠানো হয়েছে।`
              : `Updated schedule saved and ${res.notifiedCount ?? 0} member(s) were notified.`
            : isBn
              ? 'পরিবর্তনসমূহ সংরক্ষিত হয়েছে।'
              : 'Changes saved without resending notifications.'
        );
        resetForm();
        setSchedulerOpen(false);
        await loadMeetings();
        return;
      }

      await api.createMeeting({
        title: trimmedTitle,
        agenda: trimmedAgenda,
        ...(agendaPdfUrl
          ? {
              agendaPdfUrl,
              agendaPdfName: agendaPdfName || 'meeting-agenda.pdf',
              ...(agendaPdfFileId ? { agendaPdfFileId } : {}),
            }
          : {}),
        scheduledFor: isoWhen,
        platform: platform.trim(),
        platformLink: trimmedLink,
        locationOrLink: trimmedLink,
        audience: audienceMode,
        ...(minutesAssigneeId ? { minutesAssigneeId } : {}),
      });
      toast.success('Meeting scheduled', 'Invited members received a desk & device notice.');
      resetForm();
      setSchedulerOpen(false);
      setActiveTab('upcoming');
      await loadMeetings();
    } catch (err) {
      toast.error(
        editingMeeting ? 'Could not update meeting' : 'Could not schedule',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveMinutes(e: FormEvent, targetMeeting: CoopMeeting) {
    e.preventDefault();
    const trimmedMinutes = minutesText.trim();
    if (!trimmedMinutes) {
      toast.error('Minutes required', 'Please enter the meeting discussion notes before saving.');
      return;
    }

    let parsedAttendees: number | undefined;
    if (attendeesInput.trim() !== '') {
      const n = Number(attendeesInput.trim());
      if (!Number.isInteger(n) || n < 0 || n > 10000) {
        toast.error('Invalid attendance', 'Enter a whole number between 0 and 10,000.');
        return;
      }
      parsedAttendees = n;
    }

    setSavingMinutes(true);
    try {
      const isFinalizer = canFinalizeMeetingMinutes(targetMeeting);
      const shouldComplete =
        isFinalizer && targetMeeting.status === 'scheduled' && markCompletedCheck;
      await api.saveMeetingMinutes(targetMeeting.id, {
        minutes: trimmedMinutes,
        keyDecisions: keyDecisionsText.trim() || undefined,
        actionItems: actionItemsText.trim() || undefined,
        ...(isFinalizer && parsedAttendees !== undefined
          ? { attendeesCount: parsedAttendees }
          : {}),
        ...(shouldComplete ? { markCompleted: true } : {}),
      });
      toast.success(
        isBn ? 'মিনিটস সংরক্ষিত হয়েছে' : 'Minutes saved',
        shouldComplete
          ? isBn
            ? 'আপনার নামসহ মিনিটস সংরক্ষিত হয়েছে এবং মিটিং সম্পন্ন হিসেবে ইতিহাস তালিকায় গেছে।'
            : 'Meeting moved to Meeting History with your attributed minutes saved.'
          : isBn
            ? 'আপনার নাম ও হেডারসহ মিটিং মিনিটস সংরক্ষিত হয়েছে।'
            : 'Your minutes entry was recorded under your name.'
      );
      if (shouldComplete) {
        setActiveTab('history');
      }
      setEditingMinutesId(null);
      setExpandedIds((prev) => ({ ...prev, [targetMeeting.id]: true }));
      await loadMeetings();
    } catch (err) {
      toast.error(
        'Could not save minutes',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setSavingMinutes(false);
    }
  }

  async function handleUpdateStatus(
    meeting: CoopMeeting,
    status: CoopMeeting['status'],
    notifyMembers = false
  ) {
    setStatusBusyId(meeting.id);
    try {
      const res = await api.updateMeetingStatus(meeting.id, status, { notifyMembers });
      toast.success(
        status === 'cancelled'
          ? isBn
            ? 'মিটিং বাতিল করা হয়েছে'
            : 'Meeting cancelled'
          : isBn
            ? 'স্ট্যাটাস আপডেট হয়েছে'
            : 'Status updated',
        status === 'cancelled'
          ? notifyMembers
            ? isBn
              ? `ইতিহাসে সরানো হয়েছে এবং ${res.notifiedCount ?? 0} জন সদস্যকে জানানো হয়েছে।`
              : `Moved to meeting history and notified ${res.notifiedCount ?? 0} member(s).`
            : 'Moved to meeting history.'
          : `Meeting marked as ${status}.`
      );
      if (status !== 'scheduled') {
        setActiveTab('history');
      }
      setCancelTargetMeeting(null);
      await loadMeetings();
    } catch (err) {
      toast.error(
        'Status update failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setStatusBusyId(null);
    }
  }

  async function handleConfirmDeleteMeeting() {
    if (!deleteTargetMeeting) return;
    setDeletingMeetingId(deleteTargetMeeting.id);
    try {
      await api.deleteMeeting(deleteTargetMeeting.id);
      toast.success(
        isBn ? 'মিটিং মুছে ফেলা হয়েছে' : 'Meeting deleted',
        isBn
          ? 'মিটিংটি স্থায়ীভাবে তালিকা থেকে সরানো হয়েছে।'
          : 'The meeting has been permanently removed.'
      );
      setDeleteTargetMeeting(null);
      await loadMeetings();
    } catch (err) {
      toast.error(
        isBn ? 'মুছে ফেলা যায়নি' : 'Delete failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setDeletingMeetingId(null);
    }
  }

  async function handleCopyMinutes(meeting: CoopMeeting) {
    try {
      await navigator.clipboard.writeText(buildMinutesPlainText(meeting));
      toast.success('Copied', 'Official meeting minutes copied to your clipboard.');
    } catch {
      toast.error('Copy failed', 'Please select and copy the text manually.');
    }
  }

  async function submitRsvp(
    meetingId: string,
    decision: MeetingRsvpDecision,
    fallbackNote?: string
  ) {
    const note = (rsvpNote[meetingId] ?? fallbackNote ?? '').trim();
    if ((decision === 'other' || decision === 'request_reschedule') && !note) {
      toast.error(
        isBn ? 'সংক্ষিপ্ত বার্তা প্রয়োজন' : 'Short note required',
        decision === 'other'
          ? isBn
            ? 'অনুগ্রহ করে আপনার সংক্ষিপ্ত বার্তাটি লিখুন।'
            : 'Please share a brief note for the host and members.'
          : isBn
            ? 'অনুগ্রহ করে জানান কোন সময়টি আপনার জন্য সুবিধাজনক হবে।'
            : 'Please share why another time would work better for you.'
      );
      rsvpNoteRefs.current[meetingId]?.focus();
      return;
    }
    setRsvpBusyId(meetingId);
    try {
      await api.rsvpMeeting(meetingId, { decision, note: note || undefined });
      setRsvpDraftDecision((prev) => {
        if (!(meetingId in prev)) return prev;
        const next = { ...prev };
        delete next[meetingId];
        return next;
      });
      toast.success('RSVP saved', 'Your response was recorded.');
      await loadMeetings();
    } catch (err) {
      toast.error('RSVP failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setRsvpBusyId(null);
    }
  }

  async function handleConfirmRescheduleRequest() {
    if (!rescheduleConfirmTarget) return;
    const trimmed = rescheduleConfirmTarget.note.trim();
    if (!trimmed) {
      toast.error(
        isBn ? 'সংক্ষিপ্ত বার্তা প্রয়োজন' : 'Detailed note required',
        isBn
          ? 'অনুগ্রহ করে কেন সময় পরিবর্তন প্রয়োজন তা লিখুন।'
          : 'Please explain why you need a different time before confirming.'
      );
      return;
    }
    setRescheduleConfirmBusy(true);
    try {
      await api.rsvpMeeting(rescheduleConfirmTarget.meeting.id, {
        decision: 'request_reschedule',
        note: trimmed,
      });
      setRsvpNote((prev) => ({
        ...prev,
        [rescheduleConfirmTarget.meeting.id]: trimmed,
      }));
      setRsvpDraftDecision((prev) => {
        if (!(rescheduleConfirmTarget.meeting.id in prev)) return prev;
        const next = { ...prev };
        delete next[rescheduleConfirmTarget.meeting.id];
        return next;
      });
      setRescheduleConfirmTarget(null);
      toast.success(
        isBn ? 'অনুরোধ পাঠানো হয়েছে' : 'Reschedule request sent',
        isBn
          ? 'মিটিংয়ের আয়োজককে জানানো হয়েছে এবং ডেস্কে অনুরোধটি তৈরি হয়েছে।'
          : 'The meeting host has been notified and a desk request was created.'
      );
      await loadMeetings();
    } catch (err) {
      toast.error(
        isBn ? 'অনুরোধ পাঠানো যায়নি' : 'Request failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setRescheduleConfirmBusy(false);
    }
  }

  const isInPerson = platform === 'In person';
  const isPhoneCall = platform === 'Phone call';
  const linkLabel = isInPerson
    ? 'Venue / Address'
    : isPhoneCall
      ? 'Dial-in Number / Details'
      : 'Meeting Link';
  const linkPlaceholder = isInPerson
    ? 'e.g. Community hall, Room 2B'
    : isPhoneCall
      ? 'e.g. +880 1XXX-XXXXXX'
      : 'https://meet.google.com/…';

  const allAudienceOptions: ReadonlyArray<{
    id: MeetingAudience;
    label: string;
    description: string;
  }> = [
    {
      id: 'all_members',
      label: isBn ? 'সকল সদস্য' : 'All Members',
      description: isBn ? 'সমবায়ের সকল সক্রিয় সদস্য' : 'Broadcast to all active members',
    },
    {
      id: 'shura_committee',
      label: isBn ? 'শুধুমাত্র শূরা কমিটি' : 'Shura Committee Only',
      description: isBn ? 'সকল সক্রিয় শূরা সদস্য' : 'All active Shura members',
    },
    {
      id: 'accounts_committee',
      label: isBn ? 'শুধুমাত্র হিসাব কমিটি' : 'Accounts Committee Only',
      description: isBn ? 'সকল সক্রিয় হিসাব কমিটির সদস্য' : 'All active Accounts members',
    },
    {
      id: 'accounts_and_shura',
      label: isBn ? 'হিসাব ও শূরা কমিটি' : 'Accounts & Shura',
      description: isBn ? 'হিসাব ও শূরা কমিটির যৌথ মিটিং' : 'Joint Accounts + Shura meeting',
    },
  ];
  const audienceOptions = allAudienceOptions.filter((opt) =>
    allowedAudiences.includes(opt.id)
  );

  const visibleList = activeTab === 'upcoming' ? upcoming : history;

  const groupedVisibleMeetings = useMemo(() => {
    const buckets: Record<MeetingGroupKey, CoopMeeting[]> = {
      selected_members: [],
      accounts_and_shura: [],
      shura_committee: [],
      accounts_committee: [],
      all_members: [],
    };
    for (const m of visibleList) {
      buckets[resolveMeetingGroupKey(m)].push(m);
    }
    const meta: Record<
      MeetingGroupKey,
      { label: string; Icon: typeof Users; accent: string; line: string }
    > = {
      selected_members: {
        label: isBn ? 'ব্যক্তিগত ও নির্বাচিত সদস্যদের মিটিং' : 'Direct & Selected Member Meetings',
        Icon: UserCheck,
        accent: 'text-sky-700 dark:text-sky-400',
        line: 'border-sky-200/80 dark:border-sky-900/60',
      },
      accounts_and_shura: {
        label: isBn ? 'হিসাব ও শূরা যৌথ মিটিং' : 'Accounts & Shura Joint Meetings',
        Icon: Users,
        accent: 'text-violet-700 dark:text-violet-400',
        line: 'border-violet-200/80 dark:border-violet-900/60',
      },
      shura_committee: {
        label: isBn ? 'শূরা কমিটির মিটিং' : 'Shura Committee Meetings',
        Icon: ShieldCheck,
        accent: 'text-amber-700 dark:text-amber-400',
        line: 'border-amber-200/80 dark:border-amber-900/60',
      },
      accounts_committee: {
        label: isBn ? 'হিসাব কমিটির মিটিং' : 'Accounts Committee Meetings',
        Icon: Calculator,
        accent: 'text-teal-700 dark:text-teal-400',
        line: 'border-teal-200/80 dark:border-teal-900/60',
      },
      all_members: {
        label: isBn ? 'সকল সদস্যের সাধারণ মিটিং' : 'All Members Meetings',
        Icon: Users,
        accent: 'text-emerald-700 dark:text-emerald-400',
        line: 'border-emerald-200/80 dark:border-emerald-900/60',
      },
    };
    return MEETING_GROUP_ORDER.filter((key) => buckets[key].length > 0).map((key) => ({
      key,
      ...meta[key],
      items: buckets[key],
    }));
  }, [visibleList, isBn]);

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/70 dark:border-emerald-800/70 flex items-center justify-center shrink-0 mt-0.5">
            <CalendarClock
              className="w-5 h-5 text-emerald-700 dark:text-emerald-400"
              aria-hidden="true"
            />
          </div>
          <div className="min-w-0">
            <h3 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white leading-snug">
              Cooperative Meetings
            </h3>
            <p className="text-[13px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
              Schedule sessions, track RSVPs, and maintain official meeting minutes &amp; history.
            </p>
          </div>
        </div>
        {canSchedule && (
          <button
            type="button"
            onClick={() => {
              if (editingMeeting) {
                resetForm();
              }
              if (!when || editingMeeting) {
                const def = new Date(Date.now() + 24 * 60 * 60 * 1000);
                def.setMinutes(0, 0, 0);
                setWhen(toLocalInputValue(def));
              }
              setSchedulerOpen(true);
            }}
            className="shrink-0 inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-[13.5px] font-semibold shadow-sm transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Schedule Meeting
          </button>
        )}
      </div>

      {/* Summary Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            label: 'Upcoming',
            value: upcoming.length,
            tone: 'text-emerald-700 dark:text-emerald-400',
            surface: 'amanah-card-emerald',
          },
          {
            label: 'Completed',
            value: completedCount,
            tone: 'text-teal-700 dark:text-teal-400',
            surface: 'amanah-card-teal',
          },
          {
            label: 'Minutes Recorded',
            value: minutesCount,
            tone: 'text-sky-700 dark:text-sky-400',
            surface: 'amanah-card-sky',
          },
          {
            label: 'Cancelled',
            value: cancelledCount,
            tone: 'text-slate-700 dark:text-slate-300',
            surface: 'amanah-card-slate',
          },
        ].map((stat) => (
          <div
            key={stat.label}
            className={`${stat.surface} rounded-xl border px-4 py-3 transition-all`}
          >
            <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
              {stat.label}
            </div>
            <div className={`font-display text-xl font-bold tabular-nums mt-0.5 ${stat.tone}`}>
              {stat.value}
            </div>
          </div>
        ))}
      </div>

      {/* Upcoming Meetings / Meeting History Segmented Tabs */}
      <div
        role="tablist"
        aria-label="Meeting views"
        className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-100/75 dark:bg-slate-900/60 w-full sm:w-fit"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'upcoming'}
          onClick={() => setActiveTab('upcoming')}
          className={`inline-flex items-center justify-center gap-2 min-h-[40px] px-3.5 sm:px-4 rounded-lg text-[13px] font-semibold transition-all cursor-pointer ${
            activeTab === 'upcoming'
              ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm ring-1 ring-slate-200/80 dark:ring-slate-800'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <CalendarClock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
          <span className="truncate">Upcoming Meetings</span>
          <span className="text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 shrink-0">
            {upcoming.length}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'history'}
          onClick={() => setActiveTab('history')}
          className={`inline-flex items-center justify-center gap-2 min-h-[40px] px-3.5 sm:px-4 rounded-lg text-[13px] font-semibold transition-all cursor-pointer ${
            activeTab === 'history'
              ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm ring-1 ring-slate-200/80 dark:ring-slate-800'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <History className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
          <span className="truncate">Meeting History</span>
          <span className="text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300 shrink-0">
            {history.length}
          </span>
        </button>
      </div>

      {/* Meetings Feed / Archive */}
      {loadError && meetings.length > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            {loadError}
          </span>
          <button
            type="button"
            onClick={() => void loadMeetings()}
            className="inline-flex items-center gap-1 font-semibold text-amber-900 dark:text-amber-200 hover:underline cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            {isBn ? 'আবার চেষ্টা করুন' : 'Retry'}
          </button>
        </div>
      )}
      {loading ? (
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-950/80 p-5 flex items-center gap-3 text-[13px] text-slate-500 dark:text-slate-400">
          <Loader2
            className="w-4 h-4 animate-spin text-emerald-600 dark:text-emerald-400 shrink-0"
            aria-hidden="true"
          />
          Loading cooperative meetings…
        </div>
      ) : loadError && meetings.length === 0 ? (
        <div className="amanah-card-rose rounded-2xl border px-5 py-8 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200/80 dark:border-rose-800 inline-flex items-center justify-center mx-auto">
            <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
          </div>
          <p className="font-display text-[15px] font-semibold text-slate-900 dark:text-white">
            {isBn ? 'মিটিং লোড করা যায়নি' : 'Could not load meetings'}
          </p>
          <p className="text-[13px] text-slate-600 dark:text-slate-300 max-w-sm mx-auto leading-relaxed">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => void loadMeetings({ showSpinner: true })}
            className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            {isBn ? 'আবার চেষ্টা করুন' : 'Retry'}
          </button>
        </div>
      ) : visibleList.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/75 dark:bg-slate-950/55 px-5 py-10 text-center space-y-2">
          <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 inline-flex items-center justify-center mx-auto">
            {activeTab === 'upcoming' ? (
              <CalendarClock className="w-5 h-5 text-slate-400 dark:text-slate-500" aria-hidden="true" />
            ) : (
              <History className="w-5 h-5 text-slate-400 dark:text-slate-500" aria-hidden="true" />
            )}
          </div>
          <p className="font-display text-[15px] font-semibold text-slate-800 dark:text-slate-100">
            {activeTab === 'upcoming' ? 'No upcoming meetings' : 'No past meetings yet'}
          </p>
          <p className="text-[13px] text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
            {activeTab === 'upcoming'
              ? canSchedule
                ? 'Schedule a session and choose exactly which members or committees should be invited.'
                : 'When governance schedules a meeting for you, it will appear here.'
              : 'Completed and cancelled meetings, along with official minutes, will be archived here.'}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groupedVisibleMeetings.map((group) => {
            const GroupIcon = group.Icon;
            return (
              <section key={group.key} className="space-y-3.5" aria-label={group.label}>
                <div className={`flex items-center justify-between gap-3 pb-2 border-b ${group.line}`}>
                  <h4 className={`inline-flex items-center gap-2 text-sm font-bold tracking-tight ${group.accent}`}>
                    <GroupIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{group.label}</span>
                  </h4>
                  <span className="text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                    {group.items.length}
                  </span>
                </div>
                <div className="space-y-3.5">
                  {group.items.map((meeting) => {
            const meetingStatus = normalizeMeetingStatus(meeting.status);
            const link = String(meeting.platformLink || meeting.locationOrLink || '').trim();
            const safeRsvps = Array.isArray(meeting.rsvps) ? meeting.rsvps : [];
            const myRsvp = safeRsvps.find((r) => r.memberId === user.id);
            const rsvpCounts = safeRsvps.reduce(
              (acc, r) => {
                acc[r.decision] = (acc[r.decision] || 0) + 1;
                return acc;
              },
              {} as Partial<Record<MeetingRsvpDecision, number>>
            );
            const countdownBar = computeMeetingCountdownBar(
              meeting.scheduledFor,
              meeting.createdAt,
              nowTick
            );
            const meetingPlatformLower = (meeting.platform || '').trim().toLowerCase();
            const meetingInPerson = meetingPlatformLower === 'in person';
            const meetingPhoneCall = meetingPlatformLower === 'phone call';
            const isHttpLink =
              Boolean(link) &&
              (/^https?:\/\//i.test(link) || (!meetingInPerson && !meetingPhoneCall && /^[\w-]+\.[\w.-]+/.test(link)));
            const canEditMinutes = canWriteMeetingMinutes({ ...meeting, status: meetingStatus });
            const canFinalizeMinutes = canFinalizeMeetingMinutes(meeting);
            const canManageMeeting = isSchedulerOrAdmin(meeting);
            const canAssignTaker = canManageMeeting;
            const minutesEntries = getMeetingMinutesEntries(meeting);
            const myMinutesEntry = minutesEntries.find((e) => e.authorId === user.id);
            const hasMinutes = minutesEntries.length > 0;
            const userAttended = hasUserAttendedMeeting(meeting, user.id);
            const hasExplicitScheme = Boolean(link) && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(link);
            const safeLinkHref = hasExplicitScheme
              ? toSafeHref(link, { allowRelative: false, allowMailtoTel: meetingPhoneCall })
              : isHttpLink
                ? toSafeHref(`https://${link}`, { allowRelative: false })
                : undefined;
            const platformHref =
              !meetingInPerson && link
                ? meetingPhoneCall && !hasExplicitScheme
                  ? toSafeHref(`tel:${link}`, { allowRelative: false, allowMailtoTel: true })
                  : safeLinkHref
                : undefined;
            const platformOpensExternal = Boolean(platformHref && /^https?:/i.test(platformHref));
            const safeAgendaPdfHref = meeting.agendaPdfUrl
              ? toSafeHref(meeting.agendaPdfUrl)
              : undefined;
            const isExpanded = Boolean(expandedIds[meeting.id]);
            const isEditingThisMinutes = editingMinutesId === meeting.id;

            const statusBadgeClass =
              meetingStatus === 'completed'
                ? 'bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300 border-teal-200/80 dark:border-teal-800'
                : meetingStatus === 'cancelled'
                  ? 'bg-slate-100 text-slate-600 dark:bg-slate-900 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                  : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800';

            const statusLabel =
              meetingStatus === 'scheduled'
                ? 'Upcoming'
                : meetingStatus === 'completed'
                  ? 'Completed'
                  : 'Cancelled';

            const meetingCardSurface =
              meetingStatus === 'scheduled'
                ? countdownBar.isImminent && !countdownBar.isPast
                  ? 'amanah-card-amber'
                  : 'amanah-card-emerald'
                : meetingStatus === 'completed'
                  ? 'amanah-card-teal'
                  : 'amanah-card-slate';

            return (
              <article
                key={meeting.id}
                className={`${meetingCardSurface} rounded-2xl border overflow-hidden transition-all`}
              >
                {/* Collapsed Card Header (Click to Expand / Collapse Details) */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleCardExpanded(meeting.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleCardExpanded(meeting.id);
                    }
                  }}
                  aria-expanded={isExpanded}
                  aria-controls={`meeting-details-${meeting.id}`}
                  className="block w-full text-left p-4 sm:p-5 space-y-3 hover:bg-white/40 dark:hover:bg-slate-900/40 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/50"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-display text-base sm:text-[17px] font-bold tracking-tight text-slate-900 dark:text-white leading-snug">
                          {meeting.title}
                        </h4>
                        <span
                          className={`text-xs font-semibold px-2.5 py-0.5 rounded-md border ${statusBadgeClass}`}
                        >
                          {statusLabel}
                        </span>
                        {(hasMinutes || meeting.status === 'completed') && (
                          <span
                            className={`text-xs font-semibold px-2.5 py-0.5 rounded-md border inline-flex items-center gap-1 ${
                              hasMinutes
                                ? 'bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300 border-sky-200/80 dark:border-sky-800'
                                : 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border-amber-200/80 dark:border-amber-800'
                            }`}
                          >
                            <FileText className="w-3 h-3" aria-hidden="true" />
                            {hasMinutes ? 'Minutes Saved' : 'Minutes Pending'}
                          </span>
                        )}
                        {safeAgendaPdfHref && (
                          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md border inline-flex items-center gap-1 bg-teal-50 text-teal-800 dark:bg-teal-950/50 dark:text-teal-300 border-teal-200/80 dark:border-teal-800">
                            <FileText className="w-3 h-3" aria-hidden="true" />
                            {isBn ? 'এজেন্ডা PDF' : 'Agenda PDF'}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span>
                          Hosted by{' '}
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            {meeting.createdByName}
                          </span>
                        </span>
                        {meeting.platform && (
                          <>
                            <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                              •
                            </span>
                            {meetingStatus === 'scheduled' && platformHref ? (
                              <a
                                href={platformHref}
                                target={platformOpensExternal ? '_blank' : undefined}
                                rel={platformOpensExternal ? 'noopener noreferrer' : undefined}
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => e.stopPropagation()}
                                aria-label={`Open ${meeting.platform} meeting link`}
                                className="inline-flex items-center gap-1 font-semibold text-teal-700 dark:text-teal-300 hover:text-emerald-700 dark:hover:text-emerald-200 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 rounded px-1 -mx-1"
                              >
                                {meetingPhoneCall ? (
                                  <Phone className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                                ) : (
                                  <Video className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                                )}
                                <span>{meeting.platform}</span>
                                <ExternalLink className="w-3 h-3 opacity-80" aria-hidden="true" />
                              </a>
                            ) : (
                              <span className="inline-flex items-center gap-1">
                                {meetingInPerson ? (
                                  <MapPin className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                                ) : meetingPhoneCall ? (
                                  <Phone className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                                ) : (
                                  <Video className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                                )}
                                {meeting.platform}
                              </span>
                            )}
                          </>
                        )}
                        {meeting.status === 'completed' && typeof meeting.attendeesCount === 'number' && (
                          <>
                            <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                              •
                            </span>
                            <span className="tabular-nums">{meeting.attendeesCount} attended</span>
                          </>
                        )}
                      </div>
                    </div>

                    <span
                      className={`shrink-0 inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                        isExpanded
                          ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <span className="hidden sm:inline">{isExpanded ? 'Hide' : 'Details'}</span>
                      <ChevronDown
                        className={`w-4 h-4 transition-transform duration-200 ${
                          isExpanded ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </span>
                  </div>

                  {/* Upcoming Meetings: Countdown Bar + Date & Time directly below the bar */}
                  {meetingStatus === 'scheduled' ? (
                    <div className="rounded-xl border border-slate-200/85 dark:border-slate-800 bg-white/85 dark:bg-slate-900/55 px-3.5 py-2.5 space-y-2">
                      <MeetingLiveCountdown
                        scheduledFor={meeting.scheduledFor}
                        createdAt={meeting.createdAt}
                        title={meeting.title}
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <CalendarClock
                            className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{formatDateTime(meeting.scheduledFor)}</span>
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRsvpModalMeetingId(meeting.id);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
                          }}
                          aria-label={
                            isBn ? 'কে কোন RSVP দিয়েছেন দেখুন' : 'View who marked which RSVP'
                          }
                          className="inline-flex items-center gap-1.5 font-medium text-teal-700 dark:text-teal-300 hover:text-emerald-700 dark:hover:text-[#00ED64] hover:underline underline-offset-2 rounded-md px-1.5 py-0.5 -mx-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
                        >
                          <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            {safeRsvps.length} RSVP
                            {safeRsvps.length === 1 ? '' : 's'}
                            {rsvpCounts.will_join ? ` · ${rsvpCounts.will_join} joining` : ''}
                          </span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums pt-0.5">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <CalendarClock
                          className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{formatDateTime(meeting.scheduledFor)}</span>
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRsvpModalMeetingId(meeting.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
                        }}
                        aria-label={
                          isBn ? 'কে কোন RSVP দিয়েছেন দেখুন' : 'View who marked which RSVP'
                        }
                        className="inline-flex items-center gap-1.5 font-medium text-teal-700 dark:text-teal-300 hover:text-emerald-700 dark:hover:text-[#00ED64] hover:underline underline-offset-2 rounded-md px-1.5 py-0.5 -mx-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
                      >
                        <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {safeRsvps.length} RSVP
                          {safeRsvps.length === 1 ? '' : 's'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Expanded Meeting Details & Inline Minutes */}
                <AnimatePresence initial={false}>
                  {isExpanded && (
                    <motion.div
                      id={`meeting-details-${meeting.id}`}
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden"
                    >
                      <div className="px-4 pb-5 pt-4 sm:px-6 sm:pb-6 space-y-4 border-t border-slate-100 dark:border-slate-800">
                        {/* Host Profile & Full Schedule Meta */}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>
                            Hosted by{' '}
                            {onViewMemberProfile ? (
                              <button
                                type="button"
                                onClick={() => onViewMemberProfile(meeting.createdById)}
                                className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                              >
                                {meeting.createdByName}
                              </button>
                            ) : (
                              <span className="font-semibold text-slate-700 dark:text-slate-200">
                                {meeting.createdByName}
                              </span>
                            )}
                          </span>
                          <span>{formatDateTime(meeting.scheduledFor)}</span>
                        </div>

                        {/* Agenda & Optional Agenda PDF */}
                        {(meeting.agenda || safeAgendaPdfHref) && (
                          <div className="rounded-xl bg-slate-50/90 dark:bg-[#00151F]/65 border border-emerald-200/80 dark:border-[#163948] px-4 py-3 space-y-2.5">
                            <div className="text-xs font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                              Agenda
                            </div>
                            {meeting.agenda && (
                              <p className="text-[13.5px] text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                                {meeting.agenda}
                              </p>
                            )}
                            {safeAgendaPdfHref && (
                              <a
                                href={safeAgendaPdfHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-2 min-h-[38px] max-w-full px-3.5 py-2 rounded-lg border border-teal-200 dark:border-teal-800/80 bg-white dark:bg-slate-950/80 text-teal-800 dark:text-teal-300 hover:bg-teal-50/70 dark:hover:bg-teal-950/40 text-xs font-semibold transition-colors"
                              >
                                <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                                <span className="truncate">
                                  {meeting.agendaPdfName || (isBn ? 'এজেন্ডা PDF দেখুন' : 'View Agenda PDF')}
                                </span>
                                <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-75" aria-hidden="true" />
                              </a>
                            )}
                          </div>
                        )}

                        {/* Logistics Row */}
                        <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
                          {meeting.status === 'scheduled' && platformHref ? (
                            <a
                              href={platformHref}
                              target={platformOpensExternal ? '_blank' : undefined}
                              rel={platformOpensExternal ? 'noopener noreferrer' : undefined}
                              aria-label={`Open ${meeting.platform || 'meeting'} platform`}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-300 dark:border-teal-700 bg-teal-600 hover:bg-teal-700 dark:bg-teal-600 dark:hover:bg-teal-500 font-semibold text-white transition-colors shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/50"
                            >
                              {meetingPhoneCall ? (
                                <Phone className="w-4 h-4 shrink-0" aria-hidden="true" />
                              ) : (
                                <Video className="w-4 h-4 shrink-0" aria-hidden="true" />
                              )}
                              <span>{meeting.platform || 'Join Platform'}</span>
                              <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-90" aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium text-slate-700 dark:text-slate-200">
                              {meetingInPerson ? (
                                <MapPin
                                  className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0"
                                  aria-hidden="true"
                                />
                              ) : meetingPhoneCall ? (
                                <Phone
                                  className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Video
                                  className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              {meeting.platform || 'Platform'}
                            </span>
                          )}
                          {link &&
                            meeting.status === 'scheduled' &&
                            (isHttpLink && safeLinkHref ? (
                              <a
                                href={safeLinkHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/75 dark:bg-emerald-950/35 font-medium text-emerald-800 dark:text-emerald-300 hover:underline max-w-full"
                              >
                                <Link2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                                <span className="truncate">{link}</span>
                              </a>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/75 dark:bg-emerald-950/35 font-medium text-emerald-800 dark:text-emerald-300 max-w-full">
                                <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
                                <span className="truncate">{link}</span>
                              </span>
                            ))}
                          <button
                            type="button"
                            onClick={() => setRsvpModalMeetingId(meeting.id)}
                            aria-label={
                              isBn ? 'কে কোন RSVP দিয়েছেন দেখুন' : 'View who marked which RSVP'
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-950/70 font-medium text-teal-700 dark:text-teal-300 hover:border-emerald-300 dark:hover:border-emerald-700 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/40 tabular-nums cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
                          >
                            <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>
                              {(meeting.rsvps || []).length} RSVP
                              {(meeting.rsvps || []).length === 1 ? '' : 's'}
                              {rsvpCounts.will_join ? ` · ${rsvpCounts.will_join} joining` : ''}
                            </span>
                          </button>
                          {meeting.minutesAssigneeName && (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-200 dark:border-sky-900/60 bg-sky-50/75 dark:bg-sky-950/35 font-medium text-sky-800 dark:text-sky-300">
                              <UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                              Minutes taker:{' '}
                              <span className="font-semibold">{meeting.minutesAssigneeName}</span>
                            </span>
                          )}
                        </div>

                        {/* Meeting Minutes — Multi-Author with Named Author Headers */}
                        {isEditingThisMinutes ? (
                          <form
                            onSubmit={(e) => void handleSaveMinutes(e, meeting)}
                            className="rounded-xl border border-teal-200/90 dark:border-teal-800/70 bg-teal-50/35 dark:bg-teal-950/20 p-4 sm:p-5 space-y-4"
                          >
                            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-teal-200/60 dark:border-teal-800/50">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <FileText
                                    className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <h5 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                                    {myMinutesEntry
                                      ? isBn
                                        ? 'আমার মিনিটস সম্পাদনা করুন'
                                        : 'Edit My Meeting Minutes'
                                      : hasMinutes
                                        ? isBn
                                          ? 'নতুন মিনিটস যুক্ত করুন'
                                          : 'Add Your Meeting Minutes'
                                        : isBn
                                          ? 'মিটিং মিনিটস লিখুন'
                                          : 'Record Meeting Minutes'}
                                  </h5>
                                </div>
                                <p className="text-[11px] text-teal-800/80 dark:text-teal-300/80 mt-0.5">
                                  {isBn
                                    ? `এই এন্ট্রিটি আপনার নাম (${user.name}) সহ আলাদা হেডার দিয়ে সংরক্ষিত হবে।`
                                    : `Saved under your name header: ${user.name}${user.memberCode ? ` (${user.memberCode})` : ''}. Other attendees' entries stay untouched.`}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={savingMinutes}
                                onClick={cancelEditingMinutes}
                                className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 inline-flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer shrink-0"
                                aria-label="Close minutes editor"
                              >
                                <X className="w-4 h-4" aria-hidden="true" />
                              </button>
                            </div>

                            <label className="block space-y-1.5">
                              <span className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                                {isBn ? 'আলোচনা ও মিনিটস' : 'Discussion Notes / Minutes'}{' '}
                                <span className="text-rose-600 dark:text-rose-400">*</span>
                              </span>
                              <textarea
                                required
                                rows={4}
                                maxLength={10000}
                                value={minutesText}
                                onChange={(e) => setMinutesText(e.target.value)}
                                placeholder={
                                  isBn
                                    ? 'মিটিংয়ে আলোচিত বিষয়, মতামত ও মূল সিদ্ধান্ত লিখুন…'
                                    : 'Summarize discussion points, member feedback, and key context…'
                                }
                                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors"
                              />
                            </label>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                              <label className="block space-y-1.5">
                                <span className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                                  {isBn ? 'মূল সিদ্ধান্ত' : 'Key Decisions'}{' '}
                                  <span className="font-normal text-slate-400 dark:text-slate-500">
                                    (optional)
                                  </span>
                                </span>
                                <textarea
                                  rows={3}
                                  maxLength={4000}
                                  value={keyDecisionsText}
                                  onChange={(e) => setKeyDecisionsText(e.target.value)}
                                  placeholder="List each resolution or decision approved…"
                                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors"
                                />
                              </label>

                              <label className="block space-y-1.5">
                                <span className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                                  {isBn ? 'করনীয় ও পরবর্তী পদক্ষেপ' : 'Action Items & Next Steps'}{' '}
                                  <span className="font-normal text-slate-400 dark:text-slate-500">
                                    (optional)
                                  </span>
                                </span>
                                <textarea
                                  rows={3}
                                  maxLength={4000}
                                  value={actionItemsText}
                                  onChange={(e) => setActionItemsText(e.target.value)}
                                  placeholder="Assign follow-up tasks, owners, and deadlines…"
                                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors"
                                />
                              </label>
                            </div>

                            {canFinalizeMinutes && (
                              <div className="flex flex-wrap items-end justify-between gap-3">
                                <label className="block space-y-1.5 w-full sm:max-w-[13rem]">
                                  <span className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                                    Total Attendees{' '}
                                    <span className="font-normal text-slate-400 dark:text-slate-500">
                                      (optional)
                                    </span>
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={10000}
                                    step={1}
                                    inputMode="numeric"
                                    value={attendeesInput}
                                    onChange={(e) => setAttendeesInput(e.target.value)}
                                    placeholder="e.g. 18"
                                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm tabular-nums text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors"
                                  />
                                </label>
                              </div>
                            )}

                            {canFinalizeMinutes && meeting.status === 'scheduled' && (
                              <label className="flex items-start gap-3 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-white/90 dark:bg-slate-950/80 px-4 py-3 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={markCompletedCheck}
                                  onChange={(e) => setMarkCompletedCheck(e.target.checked)}
                                  className="w-4 h-4 mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-500 shrink-0"
                                />
                                <span className="text-[13px] leading-snug">
                                  <span className="font-semibold text-emerald-900 dark:text-emerald-200 block">
                                    Mark meeting as completed
                                  </span>
                                  <span className="text-slate-600 dark:text-slate-400">
                                    Moves this meeting card to Meeting History with its saved minutes.
                                  </span>
                                </span>
                              </label>
                            )}

                            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                              <button
                                type="button"
                                disabled={savingMinutes}
                                onClick={cancelEditingMinutes}
                                className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900 text-[13px] font-semibold text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={savingMinutes}
                                className="min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-[13px] font-semibold inline-flex items-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
                              >
                                {savingMinutes ? (
                                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                                ) : (
                                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                                )}
                                {canFinalizeMinutes &&
                                meeting.status === 'scheduled' &&
                                markCompletedCheck
                                  ? 'Complete & Save Minutes'
                                  : myMinutesEntry
                                    ? 'Update My Minutes'
                                    : 'Save My Minutes'}
                              </button>
                            </div>
                          </form>
                        ) : hasMinutes ? (
                          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-4 sm:p-5 space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-slate-800">
                              <div className="flex items-center gap-2">
                                <FileText
                                  className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0"
                                  aria-hidden="true"
                                />
                                <h5 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                                  Meeting Minutes
                                </h5>
                                {minutesEntries.length > 1 && (
                                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                    · {minutesEntries.length} contributors
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handleCopyMinutes(meeting)}
                                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                                >
                                  <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
                                  Copy Minutes
                                </button>
                                {canEditMinutes && (
                                  <button
                                    type="button"
                                    onClick={() => startEditingMinutes(meeting)}
                                    className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/40 text-xs font-semibold text-emerald-800 dark:text-emerald-300 transition-colors cursor-pointer"
                                  >
                                    <PenLine className="w-3.5 h-3.5" aria-hidden="true" />
                                    {myMinutesEntry ? 'Edit My Minutes' : 'Add Minutes'}
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="space-y-3.5">
                              {minutesEntries.map((entry, idx) => (
                                <div
                                  key={entry.id}
                                  className="rounded-xl border border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-950/75 overflow-hidden"
                                >
                                  {/* Attributed Author Header */}
                                  <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="w-6 h-6 rounded-full bg-teal-100 dark:bg-teal-950/80 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 font-bold text-[11px] inline-flex items-center justify-center shrink-0">
                                        {String(entry.authorName || '').trim().slice(0, 1).toUpperCase() || idx + 1}
                                      </span>
                                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                                        {entry.authorName}
                                      </span>
                                      {entry.authorCode && (
                                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                          ({entry.authorCode})
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                      {formatDateTime(entry.updatedAt || entry.recordedAt)}
                                      {entry.updatedAt ? ' · edited' : ''}
                                    </span>
                                  </div>

                                  <div className="p-3.5 space-y-3">
                                    <p className="text-[13.5px] text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                                      {entry.minutes}
                                    </p>

                                    {entry.keyDecisions && (
                                      <div className="rounded-lg bg-emerald-50/60 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-900/50 px-3 py-2.5 space-y-1">
                                        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-emerald-800 dark:text-emerald-400 inline-flex items-center gap-1.5">
                                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                          Key Decisions
                                        </div>
                                        <p className="text-[13px] text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                                          {entry.keyDecisions}
                                        </p>
                                      </div>
                                    )}

                                    {entry.actionItems && (
                                      <div className="rounded-lg bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/50 px-3 py-2.5 space-y-1">
                                        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-amber-900 dark:text-amber-400 inline-flex items-center gap-1.5">
                                          <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />
                                          Action Items &amp; Next Steps
                                        </div>
                                        <p className="text-[13px] text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                                          {entry.actionItems}
                                        </p>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : (
                          meeting.status !== 'cancelled' && (
                            <div className="rounded-xl border border-dashed border-amber-300/80 dark:border-amber-900/70 bg-amber-50/50 dark:bg-amber-950/20 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                              <div className="text-[13px] text-amber-900 dark:text-amber-200">
                                <span className="font-semibold">Meeting minutes not saved yet.</span>{' '}
                                <span className="text-amber-800/90 dark:text-amber-300/80">
                                  {canEditMinutes
                                    ? userAttended && !canFinalizeMinutes
                                      ? 'As an attendee, you can add your minutes under your own name header.'
                                      : 'One or more attended members can add notes, decisions, and action items under their name.'
                                    : 'Notes from attended members will appear here once submitted.'}
                                </span>
                              </div>
                              {canEditMinutes && (
                                <button
                                  type="button"
                                  onClick={() => startEditingMinutes(meeting)}
                                  className="shrink-0 inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-[13px] font-semibold transition-colors cursor-pointer"
                                >
                                  <PenLine className="w-4 h-4" aria-hidden="true" />
                                  Record Minutes
                                </button>
                              )}
                            </div>
                          )
                        )}

                        {/* Attended Members Checklist (Scheduler / Admin / Assigned Minutes Taker) */}
                        {canFinalizeMinutes && meeting.status !== 'cancelled' && (
                          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                                <Users className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                                {isBn ? 'উপস্থিত সদস্যবৃন্দ' : 'Attended Members'}
                                <span className="font-mono text-slate-500 dark:text-slate-400">
                                  ({Array.isArray(meeting.attendedMemberIds) ? meeting.attendedMemberIds.length : 0})
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={() => openAttendanceEditor(meeting)}
                                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                              >
                                {attendanceOpenId === meeting.id
                                  ? isBn
                                    ? 'বন্ধ করুন'
                                    : 'Close'
                                  : isBn
                                    ? 'উপস্থিতি হালনাগাদ করুন'
                                    : 'Manage Attendance'}
                              </button>
                            </div>

                            {attendanceOpenId === meeting.id && (
                              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <span className="text-slate-500 dark:text-slate-400">
                                    {isBn
                                      ? 'যারা উপস্থিত থাকবেন চিহ্নিত করুন — তাঁরা নিজ নামে মিনিটস লিখতে পারবেন।'
                                      : 'Checked members can each submit meeting minutes with their own name header.'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const joining = (meeting.rsvps || [])
                                        .filter((r) => r.decision === 'will_join')
                                        .map((r) => r.memberId);
                                      setAttendanceDraft(Array.from(new Set(joining)));
                                    }}
                                    className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                                  >
                                    Use &ldquo;Will Join&rdquo; RSVPs
                                  </button>
                                </div>
                                <div className="max-h-44 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                  {directory.map((m) => {
                                    const checked = attendanceDraft.includes(m.id);
                                    return (
                                      <label
                                        key={m.id}
                                        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                                          checked
                                            ? 'border-teal-300 dark:border-teal-700 bg-teal-50/70 dark:bg-teal-950/35 text-teal-900 dark:text-teal-200'
                                            : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                                        }`}
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() =>
                                            setAttendanceDraft((prev) =>
                                              prev.includes(m.id)
                                                ? prev.filter((x) => x !== m.id)
                                                : [...prev, m.id]
                                            )
                                          }
                                          className="w-3.5 h-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500 shrink-0"
                                        />
                                        <span className="truncate font-medium">{m.name}</span>
                                        <span className="font-mono text-[10px] text-slate-400 ml-auto shrink-0">
                                          {m.memberCode}
                                        </span>
                                      </label>
                                    );
                                  })}
                                </div>
                                <div className="flex justify-end gap-2 pt-1">
                                  <button
                                    type="button"
                                    disabled={savingAttendance}
                                    onClick={() => setAttendanceOpenId(null)}
                                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingAttendance}
                                    onClick={() => void handleSaveAttendance(meeting)}
                                    className="px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                                  >
                                    {savingAttendance ? 'Saving…' : 'Save Attendance'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* RSVP Section (Scheduled Meetings Only) */}
                        {meeting.status === 'scheduled' && (() => {
                          const selectedDecision = rsvpDraftDecision[meeting.id] ?? myRsvp?.decision;
                          const currentNote = rsvpNote[meeting.id] ?? myRsvp?.note ?? '';
                          const needsNote =
                            selectedDecision === 'request_reschedule' || selectedDecision === 'other';
                          const hasUnsavedRsvp =
                            Boolean(selectedDecision) &&
                            (selectedDecision !== myRsvp?.decision ||
                              currentNote.trim() !== (myRsvp?.note || '').trim());
                          const isBusy = rsvpBusyId === meeting.id;
                          return (
                            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span
                                  id={`rsvp-label-${meeting.id}`}
                                  className="text-[13px] font-semibold text-slate-800 dark:text-slate-100"
                                >
                                  {isBn ? 'আপনার মতামত' : 'Your Response'}
                                </span>
                                {myRsvp && (
                                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                    {isBn ? 'আপনার মতামত সংরক্ষিত হয়েছে' : 'Response recorded'}
                                  </span>
                                )}
                              </div>
                              <div
                                role="radiogroup"
                                aria-labelledby={`rsvp-label-${meeting.id}`}
                                className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                              >
                                {RSVP_OPTIONS.map((opt) => {
                                  const active = selectedDecision === opt.id;
                                  const radioId = `rsvp-${meeting.id}-${opt.id}`;
                                  return (
                                    <label
                                      key={opt.id}
                                      htmlFor={radioId}
                                      className={`flex items-start gap-3 text-left rounded-xl border px-3.5 py-3 transition-all select-none ${
                                        isBusy ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                                      } ${
                                        active
                                          ? opt.tone + ' ring-2 ring-emerald-500/25'
                                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:border-emerald-300 dark:hover:border-emerald-700'
                                      }`}
                                    >
                                      <input
                                        id={radioId}
                                        type="radio"
                                        name={`meeting-rsvp-${meeting.id}`}
                                        value={opt.id}
                                        checked={active}
                                        disabled={isBusy}
                                        onChange={() => {
                                          if (opt.id === 'request_reschedule') {
                                            const existingNote = (
                                              rsvpNote[meeting.id] ??
                                              myRsvp?.note ??
                                              ''
                                            ).trim();
                                            setRescheduleConfirmTarget({
                                              meeting,
                                              note: existingNote,
                                            });
                                            return;
                                          }
                                          setRsvpDraftDecision((prev) => ({
                                            ...prev,
                                            [meeting.id]: opt.id,
                                          }));
                                          const noteText = (rsvpNote[meeting.id] ?? myRsvp?.note ?? '').trim();
                                          if (opt.id === 'other' && !noteText) {
                                            setTimeout(() => {
                                              rsvpNoteRefs.current[meeting.id]?.focus();
                                            }, 0);
                                            return;
                                          }
                                          void submitRsvp(meeting.id, opt.id, myRsvp?.note);
                                        }}
                                        className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600 cursor-pointer disabled:cursor-not-allowed"
                                      />
                                      <span className="min-w-0 flex-1">
                                        <span className="text-[13.5px] font-semibold text-slate-900 dark:text-slate-50 inline-flex items-center gap-1.5 leading-snug">
                                          {isBn ? opt.labelBn : opt.label}
                                        </span>
                                        <span className="block text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                                          {isBn ? opt.descriptionBn : opt.description}
                                        </span>
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>
                              <div className="space-y-2">
                                <textarea
                                  ref={(el) => {
                                    rsvpNoteRefs.current[meeting.id] = el;
                                  }}
                                  value={currentNote}
                                  onChange={(e) =>
                                    setRsvpNote((prev) => ({ ...prev, [meeting.id]: e.target.value }))
                                  }
                                  rows={2}
                                  placeholder={
                                    isBn
                                      ? 'ঐচ্ছিক বার্তা (সময় পরিবর্তনের অনুরোধ বা অন্যান্য অপশনের জন্য আবশ্যক)…'
                                      : 'Optional note (required when requesting a different time or sharing an update)…'
                                  }
                                  className={`w-full text-[13.5px] leading-relaxed rounded-xl border bg-slate-50/80 dark:bg-slate-900 px-3.5 py-2.5 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors ${
                                    needsNote && !currentNote.trim()
                                      ? 'border-amber-400 dark:border-amber-600'
                                      : 'border-slate-200 dark:border-slate-700'
                                  }`}
                                />
                                {selectedDecision && (needsNote || hasUnsavedRsvp) && (
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-xs text-slate-500 dark:text-slate-400">
                                      {needsNote && !currentNote.trim()
                                        ? isBn
                                          ? 'এই অপশনের জন্য সংক্ষিপ্ত নোট লিখুন এবং সেভ করুন।'
                                          : 'Add a short note and click Save Response.'
                                        : isBn
                                          ? 'আপনার উত্তর আপডেট করতে সেভ করুন।'
                                          : 'Save to record your response.'}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => {
                                        if (selectedDecision === 'request_reschedule') {
                                          setRescheduleConfirmTarget({
                                            meeting,
                                            note: currentNote,
                                          });
                                          return;
                                        }
                                        void submitRsvp(meeting.id, selectedDecision, myRsvp?.note);
                                      }}
                                      className="inline-flex items-center gap-1.5 min-h-[36px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                                    >
                                      {isBusy ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                      ) : (
                                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                      )}
                                      {selectedDecision === 'request_reschedule'
                                        ? isBn
                                          ? 'অনুরোধ নিশ্চিত করুন'
                                          : 'Confirm Request'
                                        : isBn
                                          ? 'উত্তর সেভ করুন'
                                          : 'Save Response'}
                                    </button>
                                  </div>
                                )}
                              </div>

                              {/* Requester's own reschedule request status */}
                              {(() => {
                                const myReq = (meeting.rescheduleRequests || []).find(
                                  (r) => r.requesterId === user.id
                                );
                                if (!myReq || canManageMeeting) return null;
                                const tone =
                                  myReq.status === 'pending'
                                    ? 'border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200'
                                    : myReq.status === 'rescheduled'
                                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/30 dark:text-emerald-200'
                                      : 'border-rose-200 bg-rose-50/70 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/30 dark:text-rose-200';
                                return (
                                  <div className={`rounded-xl border px-3.5 py-2.5 text-xs space-y-1 ${tone}`}>
                                    <div className="font-semibold">
                                      {myReq.status === 'pending'
                                        ? isBn
                                          ? 'আপনার সময় পরিবর্তনের অনুরোধ পর্যালোচনায় আছে'
                                          : 'Reschedule request pending host review'
                                        : myReq.status === 'rescheduled'
                                          ? isBn
                                            ? 'আপনার অনুরোধ অনুযায়ী মিটিংয়ের সময় পরিবর্তন করা হয়েছে'
                                            : 'Meeting rescheduled in response to your request'
                                          : isBn
                                            ? 'দুঃখিত, সময় পরিবর্তন সম্ভব নয়'
                                            : "Host response: Sorry, it's not possible"}
                                    </div>
                                    {myReq.resolutionNote && (
                                      <p className="opacity-90 leading-relaxed">{myReq.resolutionNote}</p>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          );
                        })()}

                        {/* Scheduler / Admin: Reschedule Requests Panel */}
                        {canManageMeeting && (meeting.rescheduleRequests || []).length > 0 && (
                          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 inline-flex items-center gap-1.5">
                                <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                                {isBn ? 'সময় পরিবর্তনের অনুরোধসমূহ' : 'Reschedule Requests'}
                              </span>
                              <span className="text-[11px] font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                                {(meeting.rescheduleRequests || []).filter((r) => r.status === 'pending').length}{' '}
                                {isBn ? 'টি অপেক্ষমাণ' : 'pending'}
                              </span>
                            </div>
                            <div className="space-y-2">
                              {(meeting.rescheduleRequests || []).map((reqItem) => (
                                <div
                                  key={reqItem.id}
                                  className="rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/45 dark:bg-amber-950/20 px-3.5 py-3 text-xs space-y-2"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-semibold text-slate-900 dark:text-white">
                                      {reqItem.requesterName}
                                      {reqItem.requesterCode ? ` (${reqItem.requesterCode})` : ''}
                                    </span>
                                    <span
                                      className={`font-semibold px-2 py-0.5 rounded-md border text-[11px] ${
                                        reqItem.status === 'pending'
                                          ? 'border-amber-300 bg-amber-100/80 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
                                          : reqItem.status === 'rescheduled'
                                            ? 'border-emerald-300 bg-emerald-100/80 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                                            : 'border-rose-300 bg-rose-100/80 text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200'
                                      }`}
                                    >
                                      {reqItem.status === 'pending'
                                        ? isBn
                                          ? 'অপেক্ষমাণ'
                                          : 'Pending'
                                        : reqItem.status === 'rescheduled'
                                          ? isBn
                                            ? 'সময় পরিবর্তিত'
                                            : 'Rescheduled'
                                          : isBn
                                            ? 'সম্ভব নয়'
                                            : 'Not possible'}
                                    </span>
                                  </div>
                                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                                    {reqItem.reason}
                                  </p>
                                  {reqItem.status === 'pending' ? (
                                    <div className="flex flex-wrap items-center gap-2 pt-1">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setRescheduleRespondTarget({
                                            meeting,
                                            request: reqItem,
                                            mode: 'reschedule',
                                          })
                                        }
                                        className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                      >
                                        <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                                        {isBn ? 'সময় পরিবর্তন করুন' : 'Reschedule'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setRescheduleRespondTarget({
                                            meeting,
                                            request: reqItem,
                                            mode: 'decline',
                                          })
                                        }
                                        className="min-h-[34px] px-3 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-950 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                      >
                                        <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                                        {isBn ? 'দুঃখিত, সম্ভব নয়' : "Sorry, it's not possible"}
                                      </button>
                                    </div>
                                  ) : (
                                    reqItem.resolutionNote && (
                                      <p className="text-[11px] text-slate-600 dark:text-slate-400 italic">
                                        {reqItem.resolutionNote}
                                      </p>
                                    )
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Scheduler / Admin / Assigned Minutes Taker Actions */}
                        {(canManageMeeting || (meetingStatus === 'scheduled' && canEditMinutes)) && (
                          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                            {canAssignTaker && meetingStatus !== 'cancelled' ? (
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 inline-flex items-center gap-1.5 shrink-0">
                                  <UserCheck className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                                  Minutes taker
                                </span>
                                <select
                                  aria-label="Assign member to record meeting minutes"
                                  disabled={assignBusyId === meeting.id}
                                  value={meeting.minutesAssigneeId || ''}
                                  onChange={(e) => void handleAssignMinutesTaker(meeting, e.target.value)}
                                  className="min-h-[36px] max-w-[14rem] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 disabled:opacity-60"
                                >
                                  <option value="">Host / Admin only</option>
                                  {directory.map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.name} ({m.memberCode})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            ) : (
                              <div />
                            )}

                            <div className="flex flex-wrap items-center gap-2">
                              {canManageMeeting && (
                                <button
                                  type="button"
                                  disabled={statusBusyId === meeting.id || deletingMeetingId === meeting.id}
                                  onClick={() => openEditMeetingModal(meeting)}
                                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-800 dark:hover:bg-emerald-950/30 dark:hover:text-emerald-300 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-60"
                                >
                                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                  {isBn ? 'এডিট' : 'Edit'}
                                </button>
                              )}
                              {canManageMeeting && meetingStatus === 'scheduled' && (
                                <button
                                  type="button"
                                  disabled={statusBusyId === meeting.id || deletingMeetingId === meeting.id}
                                  onClick={() => {
                                    setNotifyOnCancel(true);
                                    setCancelTargetMeeting(meeting);
                                  }}
                                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-amber-50 hover:border-amber-200 hover:text-amber-800 dark:hover:bg-amber-950/30 dark:hover:text-amber-300 text-xs font-semibold text-slate-600 dark:text-slate-300 transition-colors cursor-pointer disabled:opacity-60"
                                >
                                  <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                                  {isBn ? 'বাতিল' : 'Cancel'}
                                </button>
                              )}
                              {canManageMeeting && (
                                <button
                                  type="button"
                                  disabled={statusBusyId === meeting.id || deletingMeetingId === meeting.id}
                                  onClick={() => setDeleteTargetMeeting(meeting)}
                                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl border border-rose-200/90 dark:border-rose-900/70 bg-white dark:bg-slate-950 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/30 dark:hover:text-rose-300 text-xs font-semibold text-rose-600 dark:text-rose-400 transition-colors cursor-pointer disabled:opacity-60"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  {isBn ? 'ডিলিট' : 'Delete'}
                                </button>
                              )}
                              {meetingStatus === 'scheduled' && canEditMinutes && !isEditingThisMinutes && (
                                <button
                                  type="button"
                                  disabled={statusBusyId === meeting.id}
                                  onClick={() => startEditingMinutes(meeting)}
                                  className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer disabled:opacity-60"
                                >
                                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                                  Complete &amp; Record Minutes
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </article>
            );
          })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Scheduler modal (portaled to body so backdrop-blur parent never traps z-index) */}
      {portalMounted &&
        createPortal(
          <AnimatePresence>
            {schedulerOpen && (canSchedule || Boolean(editingMeeting)) && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                role="dialog"
                aria-modal="true"
                aria-labelledby="schedule-meeting-title"
                className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center pt-[env(safe-area-inset-top)] px-0 pb-0 sm:p-4 bg-slate-950/55 backdrop-blur-[2px]"
                onClick={() => {
                  if (!submitting) {
                    setSchedulerOpen(false);
                    setEditingMeeting(null);
                  }
                }}
              >
                <motion.div
                  initial={{ y: 24, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 16, opacity: 0 }}
                  transition={{ duration: 0.22 }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full sm:max-w-[36rem] max-h-[min(92dvh,calc(100dvh-env(safe-area-inset-top)-0.5rem))] flex flex-col rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl overflow-hidden"
                >
                  {/* Pinned Modal Header */}
                  <div className="shrink-0 flex items-center justify-between gap-3 px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-950">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/80 dark:border-emerald-800/70 flex items-center justify-center shrink-0">
                        <CalendarClock
                          className="w-5 h-5 text-emerald-700 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                      </div>
                      <div className="min-w-0">
                        <h3
                          id="schedule-meeting-title"
                          className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white leading-snug"
                        >
                          {editingMeeting
                            ? isBn
                              ? 'মিটিং সম্পাদনা করুন'
                              : 'Edit Meeting'
                            : isBn
                              ? 'নতুন মিটিং শিডিউল করুন'
                              : 'Schedule Cooperative Meeting'}
                        </h3>
                        <p className="text-[13px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                          {editingMeeting
                            ? isBn
                              ? 'সময়, লিংক বা এজেন্ডা পরিবর্তন করে চাইলে সদস্যদের আবার নোটিফিকেশন পাঠান।'
                              : 'Update details and optionally resend notifications to invited members.'
                            : 'Notifications are sent only to the audience you choose.'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (!submitting) {
                          setSchedulerOpen(false);
                          setEditingMeeting(null);
                        }
                      }}
                      className="h-9 w-9 shrink-0 rounded-xl border border-slate-200 dark:border-slate-700 inline-flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-50 dark:hover:text-slate-200 dark:hover:bg-slate-900 transition-colors cursor-pointer"
                      aria-label="Close scheduler"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  {/* Scrollable Form Body */}
                  <form
                    id="schedule-meeting-form"
                    onSubmit={(e) => void handleSchedule(e)}
                    className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6"
                  >
                    {/* Section 1: Meeting Details */}
                    <div className="space-y-4">
                      <h4 className="text-xs font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">
                        Meeting Details
                      </h4>
                      <label className="block space-y-1.5">
                        <span className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                          Meeting Title <span className="text-rose-600 dark:text-rose-400">*</span>
                        </span>
                        <input
                          required
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          maxLength={160}
                          placeholder="e.g. Monthly Shura Review"
                          className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/75 dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors"
                        />
                      </label>

                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor="meeting-agenda-input"
                            className="text-[13px] font-semibold text-slate-800 dark:text-slate-200"
                          >
                            {isBn ? 'এজেন্ডা' : 'Agenda'}{' '}
                            <span className="font-normal text-slate-400 dark:text-slate-500">
                              ({isBn ? 'ঐচ্ছিক' : 'optional'})
                            </span>
                          </label>
                          <div className="flex items-center gap-1.5">
                            {previousAgenda !== null && (
                              <button
                                type="button"
                                disabled={submitting || rewritingAgenda}
                                onClick={() => {
                                  setAgenda(previousAgenda);
                                  setPreviousAgenda(null);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11.5px] font-medium text-slate-600 dark:text-slate-300 transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <Undo2 className="w-3 h-3" aria-hidden="true" />
                                <span>{isBn ? 'আগের লেখা' : 'Undo'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={submitting || rewritingAgenda || !agenda.trim()}
                              onClick={() => void handlePolishAgendaWithAi()}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-teal-200 dark:border-teal-800/70 bg-teal-50/70 dark:bg-teal-950/30 hover:bg-teal-100/70 dark:hover:bg-teal-900/40 text-[11.5px] font-semibold text-teal-700 dark:text-teal-300 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                              title={
                                isBn
                                  ? 'Groq AI দিয়ে এজেন্ডা গুছিয়ে লিখুন'
                                  : 'Polish your draft agenda using Groq AI'
                              }
                            >
                              {rewritingAgenda ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>
                                {rewritingAgenda
                                  ? isBn
                                    ? 'সাজানো হচ্ছে…'
                                    : 'Polishing…'
                                  : isBn
                                    ? 'AI দিয়ে সুন্দর করুন'
                                    : 'Polish with AI'}
                              </span>
                            </button>
                          </div>
                        </div>
                        <textarea
                          id="meeting-agenda-input"
                          value={agenda}
                          onChange={(e) => setAgenda(e.target.value)}
                          disabled={submitting || rewritingAgenda}
                          rows={4}
                          placeholder={
                            isBn
                              ? 'মিটিংয়ের মূল আলোচ্য বিষয়, সিদ্ধান্ত বা আপডেট লিখুন…'
                              : 'Outline the key topics, decisions, or updates to cover…'
                          }
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/75 dark:bg-slate-900 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors disabled:opacity-60"
                        />
                      </div>

                      {/* Optional Agenda PDF Attachment (ImageKit) */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                            {isBn ? 'এজেন্ডা PDF সংযুক্তি' : 'Agenda PDF Attachment'}{' '}
                            <span className="font-normal text-slate-400 dark:text-slate-500">
                              ({isBn ? 'ঐচ্ছিক · সর্বোচ্চ ১০ MB' : 'optional · max 10 MB'})
                            </span>
                          </span>
                        </div>
                        <input
                          ref={agendaFileInputRef}
                          type="file"
                          accept=".pdf,application/pdf"
                          disabled={uploadingAgendaPdf || submitting}
                          onChange={(e) => void handleAgendaPdfSelect(e.target.files?.[0] || null)}
                          className="sr-only"
                          id="meeting-agenda-pdf-input"
                        />
                        {agendaPdfUrl ? (
                          <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200/90 dark:border-emerald-800/80 bg-emerald-50/60 dark:bg-emerald-950/35 px-3.5 py-2.5">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <FileText
                                className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0"
                                aria-hidden="true"
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 truncate">
                                  {agendaPdfName || 'meeting-agenda.pdf'}
                                </p>
                                <p className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                                  {agendaPdfProvider === 'imagekit'
                                    ? isBn
                                      ? 'ImageKit CDN-এ আপলোড সম্পন্ন'
                                      : 'Uploaded to ImageKit CDN'
                                    : isBn
                                      ? 'আপলোড সম্পন্ন'
                                      : 'Uploaded & ready'}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {toSafeHref(agendaPdfUrl) && (
                                <a
                                  href={toSafeHref(agendaPdfUrl)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-950 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 transition-colors"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                  {isBn ? 'দেখুন' : 'View'}
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  handleClearAgendaPdf();
                                  if (editingMeeting?.agendaPdfUrl) {
                                    setClearExistingAgendaPdf(true);
                                  }
                                }}
                                disabled={submitting}
                                aria-label={isBn ? 'এজেন্ডা PDF সরান' : 'Remove agenda PDF'}
                                className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-500 hover:text-rose-600 hover:border-rose-200 dark:hover:text-rose-400 inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <label
                            htmlFor="meeting-agenda-pdf-input"
                            className={`flex items-center justify-center gap-2.5 min-h-[46px] px-4 py-2.5 rounded-xl border border-dashed transition-colors ${
                              uploadingAgendaPdf || submitting
                                ? 'border-emerald-300 bg-emerald-50/40 dark:border-emerald-800 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300 cursor-wait'
                                : 'border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/60 hover:border-emerald-400 hover:bg-emerald-50/40 dark:hover:border-emerald-700 text-slate-600 dark:text-slate-300 cursor-pointer'
                            }`}
                          >
                            {uploadingAgendaPdf ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                                <span className="text-xs font-semibold">
                                  {isBn ? 'ImageKit-এ PDF আপলোড হচ্ছে…' : 'Uploading PDF to ImageKit…'}
                                </span>
                              </>
                            ) : (
                              <>
                                <Upload className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                                <span className="text-xs font-semibold">
                                  {isBn ? 'এজেন্ডা PDF নির্বাচন করুন' : 'Attach Agenda PDF'}
                                </span>
                              </>
                            )}
                          </label>
                        )}
                        {agendaPdfError && (
                          <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                            {agendaPdfError}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Section 2: Date, Time & Location */}
                    <div className="space-y-4 pt-5 border-t border-slate-100 dark:border-slate-800">
                      <h4 className="text-xs font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">
                        Date, Time &amp; Location
                      </h4>
                      <div className="space-y-1.5">
                        <label
                          htmlFor="meeting-datetime-picker"
                          className="block text-[13px] font-semibold text-slate-800 dark:text-slate-200"
                        >
                          Date &amp; Time <span className="text-rose-600 dark:text-rose-400">*</span>
                        </label>
                        <MeetingDateTimePicker
                          id="meeting-datetime-picker"
                          value={when}
                          onChange={setWhen}
                          disabled={submitting}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <label className="block space-y-1.5">
                          <span className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                            Platform
                          </span>
                          <select
                            value={platform}
                            onChange={(e) => setPlatform(e.target.value)}
                            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/75 dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors"
                          >
                            {PLATFORMS.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="block space-y-1.5">
                          <span className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                            {linkLabel} <span className="text-rose-600 dark:text-rose-400">*</span>
                          </span>
                          <input
                            required
                            value={platformLink}
                            onChange={(e) => setPlatformLink(e.target.value)}
                            placeholder={linkPlaceholder}
                            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/75 dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors"
                          />
                        </label>
                      </div>
                    </div>

                    {/* Section 3: Audience & Invitations */}
                    <div className="space-y-3.5 pt-5 border-t border-slate-100 dark:border-slate-800">
                      <div className="space-y-0.5">
                        <h4 className="text-xs font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">
                          Audience &amp; Invitations
                        </h4>
                        <p className="text-[13px] text-slate-500 dark:text-slate-400">
                          Choose who should see this meeting and receive a notification.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {audienceOptions.map((opt) => {
                          const active = audienceMode === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setAudienceMode(opt.id)}
                              className={`text-left rounded-xl border px-3.5 py-2.5 transition-all cursor-pointer ${
                                active
                                  ? 'border-emerald-600 bg-emerald-50/80 dark:bg-emerald-950/45 dark:border-emerald-500 ring-1 ring-emerald-500/30'
                                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:border-slate-300 dark:hover:border-slate-700'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`text-[13px] font-semibold ${
                                    active
                                      ? 'text-emerald-900 dark:text-emerald-200'
                                      : 'text-slate-800 dark:text-slate-100'
                                  }`}
                                >
                                  {opt.label}
                                </span>
                                {active && (
                                  <Check
                                    className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                              </div>
                              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                                {opt.description}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Section 4: Delegate Minutes Taker (Optional) */}
                    <div className="space-y-2.5 pt-5 border-t border-slate-100 dark:border-slate-800">
                      <div className="space-y-0.5">
                        <h4 className="text-xs font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-slate-400">
                          Minutes Taker{' '}
                          <span className="normal-case font-normal text-slate-400 dark:text-slate-500">
                            (optional)
                          </span>
                        </h4>
                        <p className="text-[13px] text-slate-500 dark:text-slate-400">
                          Assign another member to write and submit official meeting minutes after the session.
                        </p>
                      </div>
                      <select
                        value={minutesAssigneeId}
                        onChange={(e) => setMinutesAssigneeId(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/75 dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors"
                      >
                        <option value="">Myself (scheduler) / Admin</option>
                        {directory.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.memberCode})
                          </option>
                        ))}
                      </select>
                    </div>
                    {/* Section 5: Resend Notification Option (Edit Mode) */}
                    {editingMeeting && (
                      <div className="pt-5 border-t border-slate-100 dark:border-slate-800">
                        <label className="flex items-start gap-3 rounded-xl border border-emerald-200/85 dark:border-emerald-900/60 bg-emerald-50/55 dark:bg-emerald-950/25 px-4 py-3 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={resendNotificationOnEdit}
                            onChange={(e) => setResendNotificationOnEdit(e.target.checked)}
                            className="w-4 h-4 mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-500 shrink-0"
                          />
                          <span className="text-[13px] leading-snug">
                            <span className="font-semibold text-emerald-900 dark:text-emerald-200 inline-flex items-center gap-1.5">
                              <BellRing className="w-3.5 h-3.5" aria-hidden="true" />
                              {isBn
                                ? 'আমন্ত্রিত সদস্যদের পুনরায় নোটিফিকেশন পাঠান'
                                : 'Resend notification to invited members'}
                            </span>
                            <span className="block text-slate-600 dark:text-slate-400 mt-0.5">
                              {isBn
                                ? 'নতুন সময়, লিংক বা পরিবর্তনগুলোর কথা জানিয়ে সদস্যদের আবার ইন-অ্যাপ ও ইমেইল নোটিস পাঠানো হবে।'
                                : 'Send an updated schedule notice (in-app & email) to the selected audience.'}
                            </span>
                          </span>
                        </label>
                      </div>
                    )}
                  </form>

                  {/* Pinned Modal Footer */}
                  <div className="shrink-0 flex items-center justify-end gap-2.5 pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] sm:px-6 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        setSchedulerOpen(false);
                        setEditingMeeting(null);
                      }}
                      className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900 text-[13.5px] font-semibold text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      form="schedule-meeting-form"
                      disabled={submitting || uploadingAgendaPdf || rewritingAgenda}
                      className="min-h-[42px] px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-[13.5px] font-semibold inline-flex items-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {submitting || uploadingAgendaPdf ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <CalendarClock className="w-4 h-4" aria-hidden="true" />
                      )}
                      {uploadingAgendaPdf
                        ? isBn
                          ? 'PDF আপলোড হচ্ছে…'
                          : 'Uploading PDF…'
                        : editingMeeting
                          ? isBn
                            ? 'পরিবর্তন সংরক্ষণ করুন'
                            : 'Save Changes'
                          : isBn
                            ? 'মিটিং প্রকাশ করুন'
                            : 'Publish Meeting'}
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Cancel Meeting Confirmation Modal */}
      {portalMounted &&
        createPortal(
          <AnimatePresence>
            {cancelTargetMeeting && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                role="dialog"
                aria-modal="true"
                aria-labelledby="cancel-meeting-title"
                className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-[2px]"
                onClick={() => !statusBusyId && setCancelTargetMeeting(null)}
              >
                <motion.div
                  initial={{ scale: 0.96, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.96, opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl p-5 sm:p-6 space-y-4"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200/80 dark:border-amber-800 flex items-center justify-center shrink-0">
                      <Ban className="w-5 h-5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <h3
                        id="cancel-meeting-title"
                        className="font-display text-base font-bold text-slate-900 dark:text-white"
                      >
                        {isBn ? 'মিটিং বাতিল করবেন?' : 'Cancel Meeting?'}
                      </h3>
                      <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                        {isBn
                          ? `"${cancelTargetMeeting.title}" বাতিল হয়ে মিটিং ইতিহাসে চলে যাবে।`
                          : `"${cancelTargetMeeting.title}" will be moved to Meeting History as cancelled.`}
                      </p>
                    </div>
                  </div>

                  <label className="flex items-start gap-3 rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/55 dark:bg-amber-950/25 px-3.5 py-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={notifyOnCancel}
                      onChange={(e) => setNotifyOnCancel(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500 shrink-0"
                    />
                    <span className="text-[13px] leading-snug">
                      <span className="font-semibold text-amber-900 dark:text-amber-200 inline-flex items-center gap-1.5">
                        <BellRing className="w-3.5 h-3.5" aria-hidden="true" />
                        {isBn
                          ? 'সদস্যদের বাতিলের নোটিফিকেশন পাঠান'
                          : 'Notify invited members about cancellation'}
                      </span>
                      <span className="block text-slate-600 dark:text-slate-400 mt-0.5">
                        {isBn
                          ? 'নির্বাচিত অডিয়েন্সের সবাইকে বাতিলের আপডেট পাঠানো হবে।'
                          : 'Sends a cancellation notice (in-app & email) to the meeting audience.'}
                      </span>
                    </span>
                  </label>

                  <div className="flex items-center justify-end gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={Boolean(statusBusyId)}
                      onClick={() => setCancelTargetMeeting(null)}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      {isBn ? 'ফিরে যান' : 'Keep Meeting'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(statusBusyId)}
                      onClick={() =>
                        void handleUpdateStatus(cancelTargetMeeting, 'cancelled', notifyOnCancel)
                      }
                      className="min-h-[40px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {statusBusyId ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {isBn ? 'মিটিং বাতিল করুন' : 'Confirm Cancel'}
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Delete Meeting Confirmation Modal */}
      {portalMounted &&
        createPortal(
          <AnimatePresence>
            {deleteTargetMeeting && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                role="dialog"
                aria-modal="true"
                aria-labelledby="delete-meeting-title"
                className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-[2px]"
                onClick={() => !deletingMeetingId && setDeleteTargetMeeting(null)}
              >
                <motion.div
                  initial={{ scale: 0.96, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.96, opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl p-5 sm:p-6 space-y-4"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200/80 dark:border-rose-800 flex items-center justify-center shrink-0">
                      <Trash2 className="w-5 h-5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <h3
                        id="delete-meeting-title"
                        className="font-display text-base font-bold text-slate-900 dark:text-white"
                      >
                        {isBn ? 'মিটিং স্থায়ীভাবে ডিলিট করবেন?' : 'Delete Meeting Permanently?'}
                      </h3>
                      <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                        {isBn
                          ? `"${deleteTargetMeeting.title}" এবং এর সকল RSVP ও মিনিটস স্থায়ীভাবে মুছে ফেলা হবে। এই কাজটি ফেরানো যাবে না।`
                          : `"${deleteTargetMeeting.title}" along with its RSVPs and minutes will be permanently deleted. This action cannot be undone.`}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={Boolean(deletingMeetingId)}
                      onClick={() => setDeleteTargetMeeting(null)}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      {isBn ? 'বাতিল' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(deletingMeetingId)}
                      onClick={() => void handleConfirmDeleteMeeting()}
                      className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {deletingMeetingId ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {isBn ? 'স্থায়ীভাবে ডিলিট করুন' : 'Delete Meeting'}
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Confirm Reschedule Request Modal */}
      {portalMounted &&
        createPortal(
          <AnimatePresence>
            {rescheduleConfirmTarget && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                role="dialog"
                aria-modal="true"
                aria-labelledby="confirm-reschedule-title"
                className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-[2px]"
                onClick={() => !rescheduleConfirmBusy && setRescheduleConfirmTarget(null)}
              >
                <motion.div
                  initial={{ scale: 0.96, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.96, opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl p-5 sm:p-6 space-y-4"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200/80 dark:border-amber-800 flex items-center justify-center shrink-0">
                      <CalendarClock className="w-5 h-5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <h3
                        id="confirm-reschedule-title"
                        className="font-display text-base font-bold text-slate-900 dark:text-white"
                      >
                        {isBn ? 'সময় পরিবর্তনের অনুরোধ নিশ্চিত করুন' : 'Confirm Reschedule Request'}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                        {rescheduleConfirmTarget.meeting.title} ·{' '}
                        {formatDateTime(rescheduleConfirmTarget.meeting.scheduledFor)}
                      </p>
                    </div>
                  </div>

                  <p className="text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    {isBn
                      ? 'নিশ্চিত করলে মিটিংয়ের আয়োজকের কাছে সাথে সাথে নোটিফিকেশন যাবে এবং তার ডেস্কে একটি অনুরোধ তৈরি হবে।'
                      : 'Confirming will immediately notify the meeting host and create a request on their desk so they can reschedule or let you know if it is not possible.'}
                  </p>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="confirm-reschedule-note"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      {isBn ? 'বিস্তারিত কারণ / সুবিধাজনক সময়' : 'Detailed note / preferred time'}
                    </label>
                    <textarea
                      id="confirm-reschedule-note"
                      rows={4}
                      maxLength={500}
                      autoFocus
                      disabled={rescheduleConfirmBusy}
                      value={rescheduleConfirmTarget.note}
                      onChange={(e) =>
                        setRescheduleConfirmTarget((prev) =>
                          prev ? { ...prev, note: e.target.value } : null
                        )
                      }
                      placeholder={
                        isBn
                          ? 'কেন সময় পরিবর্তন প্রয়োজন এবং আপনার জন্য কোন সময়টি সুবিধাজনক হবে তা লিখুন…'
                          : 'Explain why you need a different time and suggest a time that works for you…'
                      }
                      className="w-full text-[13.5px] leading-relaxed rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900 px-3.5 py-2.5 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                    />
                    <div className="text-right text-[11px] text-slate-400 tabular-nums">
                      {rescheduleConfirmTarget.note.length}/500
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={rescheduleConfirmBusy}
                      onClick={() => setRescheduleConfirmTarget(null)}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer disabled:opacity-50"
                    >
                      {isBn ? 'বাতিল' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      disabled={rescheduleConfirmBusy || !rescheduleConfirmTarget.note.trim()}
                      onClick={() => void handleConfirmRescheduleRequest()}
                      className="min-h-[40px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {rescheduleConfirmBusy && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      )}
                      {isBn ? 'অনুরোধ নিশ্চিত করুন' : 'Confirm Request'}
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      <MeetingRescheduleRespondModal
        target={rescheduleRespondTarget}
        isBn={isBn}
        onClose={() => setRescheduleRespondTarget(null)}
        onResolved={loadMeetings}
      />

      <MeetingRsvpsModal
        meeting={
          rsvpModalMeetingId
            ? meetings.find((m) => m.id === rsvpModalMeetingId) ?? null
            : null
        }
        currentUserId={user.id}
        directory={directory}
        isBn={isBn}
        onClose={() => setRsvpModalMeetingId(null)}
        onViewMemberProfile={onViewMemberProfile}
      />

    </div>
  );
}
