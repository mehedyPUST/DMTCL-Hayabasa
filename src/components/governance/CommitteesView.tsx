'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArrowRight,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  History,
  Landmark,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import type {
  CommitteeEligibleMember,
  CommitteeEndDateMode,
  CommitteeKey,
  CommitteeMemberSeat,
  CommitteesOverviewPayload,
  CommitteeTerm,
  PublicUser,
} from '../../types/cooperative.ts';
import {
  areAllCommitteeSeatsFilled,
  COMMITTEE_SEAT_LIMITS,
  getTotalCommitteeSeats,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { formatDateTime, formatShortDate, getDhakaTodayYmd } from '../../utils/format.ts';
import { triggerHaptic } from '../../utils/haptics.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';
import { subscribeRealtimeEvents } from '../../utils/realtimeClient.ts';
import { ActionModal } from '../forms/ActionModal.tsx';
import { DateInput } from '../forms/DateInput.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

interface CommitteesViewProps {
  user: PublicUser;
  onViewMemberProfile?: (memberId: string) => void;
  onRefresh?: () => Promise<void>;
}

type CommitteeViewTab = 'active' | 'history';
type CommitteeEditorMode = 'create' | 'edit' | 'renew';

function addOneYearMinusOneDayClient(startYmd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startYmd)) return startYmd;
  const [yStr, mStr, dStr] = startYmd.split('-');
  const y = Number(yStr) || 2026;
  const m = (Number(mStr) || 1) - 1;
  const d = Number(dStr) || 1;
  const targetMonthTotal = m + 12;
  const targetYear = y + Math.floor(targetMonthTotal / 12);
  const targetMonth = ((targetMonthTotal % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const anniversary = new Date(Date.UTC(targetYear, targetMonth, Math.min(d, daysInTargetMonth)));
  const endObj = new Date(anniversary.getTime() - 24 * 60 * 60 * 1000);
  return endObj.toISOString().slice(0, 10);
}

function addOneDayClient(ymd: string): string {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return getDhakaTodayYmd();
  return new Date(ms + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'AM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

function MemberSeatAvatar({ name, photoUrl }: { name: string; photoUrl?: string }) {
  if (photoUrl) {
    return (
      <img
        src={photoUrl}
        alt={name}
        className="w-9 h-9 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
      />
    );
  }
  return (
    <span className="w-9 h-9 rounded-full bg-emerald-100/90 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center justify-center shrink-0">
      {getInitials(name)}
    </span>
  );
}

const COMMITTEE_KEYS: readonly CommitteeKey[] = ['shura', 'accounts', 'bank_holders'];

export function CommitteesView({
  user,
  onViewMemberProfile,
  onRefresh,
}: CommitteesViewProps) {
  const t = useTranslations('Committees');
  const tCommon = useTranslations('Common');
  const toast = useToast();

  const isAdmin = user.role === 'admin';
  const [data, setData] = useState<CommitteesOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CommitteeViewTab>('active');
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  // Editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<CommitteeEditorMode>('create');
  const [editorCommitteeTab, setEditorCommitteeTab] = useState<CommitteeKey>('shura');
  const [termTitleInput, setTermTitleInput] = useState('');
  const [startDateInput, setStartDateInput] = useState('');
  const [endDateInput, setEndDateInput] = useState('');
  const [endDateManual, setEndDateManual] = useState(false);
  const [notesInput, setNotesInput] = useState('');
  const [shuraIds, setShuraIds] = useState<string[]>([]);
  const [accountsIds, setAccountsIds] = useState<string[]>([]);
  const [bankHolderIds, setBankHolderIds] = useState<string[]>([]);
  const [smsReceiverId, setSmsReceiverId] = useState<string>('');
  const [memberSearch, setMemberSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [seatActionBusyId, setSeatActionBusyId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<{
    termId: string;
    committeeKey: CommitteeKey;
    seat: CommitteeMemberSeat;
  } | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  // Inline effective period controls (when active committee seats are 100% filled)
  const [inlineStartDate, setInlineStartDate] = useState('');
  const [inlineEndDate, setInlineEndDate] = useState('');
  const [inlineEndMode, setInlineEndMode] = useState<CommitteeEndDateMode>('auto');
  const [inlineSaving, setInlineSaving] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const loadCommittees = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const res = await api.getCommittees();
      setData(res.committees);
      setExpandedHistoryId((prev) => {
        if (prev && res.committees.historyTerms.some((h) => h.id === prev)) return prev;
        return res.committees.historyTerms[0]?.id ?? null;
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : t('loadFailed'));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadCommittees(false);
    const handleRefresh = () => {
      void loadCommittees(true);
    };
    window.addEventListener('jiran:refresh', handleRefresh);
    const unsubscribe = subscribeRealtimeEvents({
      'committee:updated': handleRefresh,
      'config:updated': handleRefresh,
      'members:updated': handleRefresh,
    });
    return () => {
      window.removeEventListener('jiran:refresh', handleRefresh);
      unsubscribe();
    };
  }, [loadCommittees]);

  const openEditorModal = useCallback(
    (mode: CommitteeEditorMode, initialCommitteeTab: CommitteeKey = 'shura') => {
      triggerHaptic('nav');
      setFormError(null);
      setMemberSearch('');
      setEditorMode(mode);
      setEditorCommitteeTab(initialCommitteeTab);

      const active = data?.activeTerm ?? null;
      const todayYmd = getDhakaTodayYmd();

      if (mode === 'edit' && active) {
        setTermTitleInput(active.title);
        setStartDateInput(active.startDate);
        setEndDateInput(active.endDate);
        setEndDateManual(active.endDate !== addOneYearMinusOneDayClient(active.startDate));
        setNotesInput(active.notes || '');
        setShuraIds(active.shuraMembers.map((m) => m.memberId));
        setAccountsIds(active.accountsMembers.map((m) => m.memberId));
        const bankIds = active.bankHolderMembers.map((m) => m.memberId);
        setBankHolderIds(bankIds);
        const currentSmsId =
          active.smsReceiverMemberId ||
          active.bankHolderMembers.find((m) => m.isSmsReceiver)?.memberId ||
          '';
        setSmsReceiverId(currentSmsId && bankIds.includes(currentSmsId) ? currentSmsId : '');
      } else if (mode === 'renew' && active) {
        const nextNum = (active.termNumber || 1) + 1;
        const nextStart = active.endDate ? addOneDayClient(active.endDate) : todayYmd;
        const nextEnd = addOneYearMinusOneDayClient(nextStart);
        setTermTitleInput(
          t('defaultTermTitle', {
            num: nextNum,
            startYear: nextStart.slice(0, 4),
            endYear: nextEnd.slice(0, 4),
          })
        );
        setStartDateInput(nextStart);
        setEndDateInput(nextEnd);
        setEndDateManual(false);
        setNotesInput('');
        setShuraIds([]);
        setAccountsIds([]);
        setBankHolderIds([]);
        setSmsReceiverId('');
      } else {
        const nextNum = (data?.historyTerms.reduce((m, h) => Math.max(m, h.termNumber || 0), 0) ?? 0) + 1;
        const start = todayYmd;
        const end = addOneYearMinusOneDayClient(start);
        setTermTitleInput(
          t('defaultTermTitle', {
            num: nextNum,
            startYear: start.slice(0, 4),
            endYear: end.slice(0, 4),
          })
        );
        setStartDateInput(start);
        setEndDateInput(end);
        setEndDateManual(false);
        setNotesInput('');
        setShuraIds([]);
        setAccountsIds([]);
        setBankHolderIds([]);
        setSmsReceiverId('');
      }

      setEditorOpen(true);
    },
    [data, t]
  );

  function handleStartDateChange(nextStart: string) {
    setStartDateInput(nextStart);
    if (!endDateManual && /^\d{4}-\d{2}-\d{2}$/.test(nextStart)) {
      setEndDateInput(addOneYearMinusOneDayClient(nextStart));
    }
  }

  function getSelectedIds(key: CommitteeKey): string[] {
    if (key === 'shura') return shuraIds;
    if (key === 'accounts') return accountsIds;
    return bankHolderIds;
  }

  function setSelectedIds(key: CommitteeKey, next: string[]) {
    if (key === 'shura') setShuraIds(next);
    else if (key === 'accounts') setAccountsIds(next);
    else setBankHolderIds(next);
  }

  const seatLimits = data?.seatLimits ?? COMMITTEE_SEAT_LIMITS;
  const totalCommitteeSeats = getTotalCommitteeSeats(seatLimits);

  function toggleMemberForCommittee(key: CommitteeKey, memberId: string) {
    const current = getSelectedIds(key);
    const limit = seatLimits[key];
    if (current.includes(memberId)) {
      triggerHaptic('selection');
      setSelectedIds(
        key,
        current.filter((id) => id !== memberId)
      );
      if (key === 'bank_holders' && smsReceiverId === memberId) {
        setSmsReceiverId('');
      }
      setFormError(null);
      return;
    }
    if (current.length >= limit) {
      triggerHaptic('error');
      setFormError(t('seatLimitReached', { limit }));
      return;
    }
    triggerHaptic('selection');
    setSelectedIds(key, [...current, memberId]);
    setFormError(null);
  }

  function handleCopyOutgoingRoster() {
    const active = data?.activeTerm;
    if (!active) return;
    const eligibleSet = new Set((data?.eligibleMembers || []).map((m) => m.id));
    setShuraIds(
      active.shuraMembers
        .map((m) => m.memberId)
        .filter((id) => eligibleSet.has(id))
        .slice(0, seatLimits.shura)
    );
    setAccountsIds(
      active.accountsMembers
        .map((m) => m.memberId)
        .filter((id) => eligibleSet.has(id))
        .slice(0, seatLimits.accounts)
    );
    const copiedBankIds = active.bankHolderMembers
      .map((m) => m.memberId)
      .filter((id) => eligibleSet.has(id))
      .slice(0, seatLimits.bank_holders);
    setBankHolderIds(copiedBankIds);
    const prevSmsId =
      active.smsReceiverMemberId ||
      active.bankHolderMembers.find((m) => m.isSmsReceiver)?.memberId ||
      '';
    setSmsReceiverId(prevSmsId && copiedBankIds.includes(prevSmsId) ? prevSmsId : '');
    triggerHaptic('selection');
  }

  async function handleSaveCommitteeTerm(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDateInput) || !/^\d{4}-\d{2}-\d{2}$/.test(endDateInput)) {
      setFormError(t('invalidDateRange'));
      return;
    }
    if (endDateInput < startDateInput) {
      setFormError(t('endBeforeStart'));
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const normalizedSmsId =
        smsReceiverId && bankHolderIds.includes(smsReceiverId) ? smsReceiverId : null;
      const modalSeatsFull = areAllCommitteeSeatsFilled(
        {
          shuraCount: shuraIds.length,
          accountsCount: accountsIds.length,
          bankHolderCount: bankHolderIds.length,
        },
        seatLimits
      );
      const resolvedEndDate =
        modalSeatsFull && !endDateManual
          ? addOneYearMinusOneDayClient(startDateInput)
          : endDateInput;
      const payload = {
        title: termTitleInput.trim() || undefined,
        startDate: startDateInput,
        endDate: resolvedEndDate,
        ...(modalSeatsFull
          ? { endDateMode: (endDateManual ? 'custom' : 'auto') as CommitteeEndDateMode }
          : {}),
        notes: notesInput.trim(),
        shuraMemberIds: shuraIds,
        accountsMemberIds: accountsIds,
        bankHolderMemberIds: bankHolderIds,
        smsReceiverMemberId: normalizedSmsId,
      };

      let res: { committees: CommitteesOverviewPayload };
      if (editorMode === 'edit' && data?.activeTerm) {
        res = await api.updateCommitteeTerm(data.activeTerm.id, payload);
        toast.success(t('toastUpdatedTitle'), t('toastUpdatedDesc'));
      } else if (editorMode === 'renew' && data?.activeTerm) {
        res = await api.renewCommitteeTerm(data.activeTerm.id, payload);
        toast.success(t('toastRenewedTitle'), t('toastRenewedDesc'));
      } else {
        res = await api.createCommitteeTerm(payload);
        toast.success(t('toastCreatedTitle'), t('toastCreatedDesc'));
      }

      triggerHaptic('success');
      setData(res.committees);
      setEditorOpen(false);
      if (onRefresh) {
        await onRefresh();
      }
    } catch (err) {
      triggerHaptic('error');
      setFormError(err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleSmsReceiver(term: CommitteeTerm, memberId: string, currentlyMarked: boolean) {
    setSeatActionBusyId(memberId);
    try {
      const res = await api.updateCommitteeTerm(term.id, {
        smsReceiverMemberId: currentlyMarked ? null : memberId,
      });
      triggerHaptic('success');
      setData(res.committees);
      toast.success(
        currentlyMarked ? t('smsReceiverClearedTitle') : t('smsReceiverUpdatedTitle'),
        currentlyMarked ? t('smsReceiverClearedDesc') : t('smsReceiverUpdatedDesc')
      );
      if (onRefresh) {
        await onRefresh();
      }
    } catch (err) {
      triggerHaptic('error');
      toast.error(t('saveFailed'), err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setSeatActionBusyId(null);
    }
  }

  async function handleConfirmRemoveSeat() {
    if (!removeTarget) return;
    setRemoveBusy(true);
    try {
      const res = await api.removeCommitteeMember(
        removeTarget.termId,
        removeTarget.committeeKey,
        removeTarget.seat.memberId
      );
      triggerHaptic('success');
      setData(res.committees);
      setRemoveTarget(null);
      toast.success(
        t('memberRemovedTitle'),
        t('memberRemovedDesc', {
          name: removeTarget.seat.memberName,
          committee: committeeTitle(removeTarget.committeeKey),
        })
      );
      if (onRefresh) {
        await onRefresh();
      }
    } catch (err) {
      triggerHaptic('error');
      toast.error(t('saveFailed'), err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setRemoveBusy(false);
    }
  }

  const eligibleMap = useMemo(() => {
    const map = new Map<string, CommitteeEligibleMember>();
    for (const m of data?.eligibleMembers || []) {
      map.set(m.id, m);
    }
    return map;
  }, [data?.eligibleMembers]);

  const filteredEligibleMembers = useMemo(() => {
    const list = data?.eligibleMembers || [];
    const q = memberSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.memberCode.toLowerCase().includes(q)
    );
  }, [data?.eligibleMembers, memberSearch]);

  const activeTerm = data?.activeTerm ?? null;
  const historyTerms = data?.historyTerms ?? [];

  useEffect(() => {
    if (!activeTerm) {
      setInlineStartDate('');
      setInlineEndDate('');
      setInlineEndMode('auto');
      setInlineError(null);
      return;
    }
    setInlineStartDate(activeTerm.startDate);
    setInlineEndDate(activeTerm.endDate);
    const autoEnd = addOneYearMinusOneDayClient(activeTerm.startDate);
    setInlineEndMode(activeTerm.endDate === autoEnd ? 'auto' : 'custom');
    setInlineError(null);
  }, [activeTerm]);

  const activeSeatStatus = useMemo(() => {
    if (!activeTerm) {
      return {
        filledTotal: 0,
        isFull: false,
        firstOpenKey: 'shura' as CommitteeKey,
      };
    }
    const shuraCount = activeTerm.shuraMembers.length;
    const accountsCount = activeTerm.accountsMembers.length;
    const bankHolderCount = activeTerm.bankHolderMembers.length;
    const filledTotal = shuraCount + accountsCount + bankHolderCount;
    const isFull = areAllCommitteeSeatsFilled(
      {
        shuraCount,
        accountsCount,
        bankHolderCount,
      },
      seatLimits
    );
    const firstOpenKey: CommitteeKey =
      shuraCount < seatLimits.shura
        ? 'shura'
        : accountsCount < seatLimits.accounts
          ? 'accounts'
          : 'bank_holders';
    return {
      filledTotal,
      isFull,
      firstOpenKey,
    };
  }, [activeTerm, seatLimits]);

  function handleInlineStartDateChange(nextStart: string) {
    setInlineStartDate(nextStart);
    setInlineError(null);
    if (inlineEndMode === 'auto' && /^\d{4}-\d{2}-\d{2}$/.test(nextStart)) {
      setInlineEndDate(addOneYearMinusOneDayClient(nextStart));
    }
  }

  function handleInlineEndModeChange(mode: CommitteeEndDateMode) {
    triggerHaptic('selection');
    setInlineEndMode(mode);
    setInlineError(null);
    if (mode === 'auto' && /^\d{4}-\d{2}-\d{2}$/.test(inlineStartDate)) {
      setInlineEndDate(addOneYearMinusOneDayClient(inlineStartDate));
    }
  }

  async function handleSaveInlineEffectivePeriod(e: FormEvent) {
    e.preventDefault();
    if (!activeTerm || !activeSeatStatus.isFull) return;

    const targetEnd =
      inlineEndMode === 'auto'
        ? addOneYearMinusOneDayClient(inlineStartDate)
        : inlineEndDate;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(inlineStartDate) || !/^\d{4}-\d{2}-\d{2}$/.test(targetEnd)) {
      setInlineError(t('invalidDateRange'));
      return;
    }
    if (targetEnd < inlineStartDate) {
      setInlineError(t('endBeforeStart'));
      return;
    }

    setInlineSaving(true);
    setInlineError(null);
    try {
      const res = await api.updateCommitteeTerm(activeTerm.id, {
        startDate: inlineStartDate,
        endDate: targetEnd,
        endDateMode: inlineEndMode,
      });
      triggerHaptic('success');
      setData(res.committees);
      toast.success(
        t('toastEffectivePeriodTitle'),
        t('toastEffectivePeriodDesc', {
          start: formatShortDate(inlineStartDate),
          end: formatShortDate(targetEnd),
        })
      );
      if (onRefresh) {
        await onRefresh();
      }
    } catch (err) {
      triggerHaptic('error');
      setInlineError(err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setInlineSaving(false);
    }
  }

  function committeeTitle(key: CommitteeKey): string {
    const count = seatLimits[key];
    if (key === 'shura') return t('committees.shura.title', { count });
    if (key === 'accounts') return t('committees.accounts.title', { count });
    return t('committees.bankHolders.title', { count });
  }

  function committeeSubtitle(key: CommitteeKey): string {
    const count = seatLimits[key];
    if (key === 'shura') return t('committees.shura.subtitle', { count });
    if (key === 'accounts') return t('committees.accounts.subtitle', { count });
    return t('committees.bankHolders.subtitle', { count });
  }

  function seatsForTerm(term: CommitteeTerm, key: CommitteeKey): CommitteeMemberSeat[] {
    if (key === 'shura') return term.shuraMembers || [];
    if (key === 'accounts') return term.accountsMembers || [];
    return term.bankHolderMembers || [];
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28 }}
      className="space-y-6"
    >
      {/* Hero Banner */}
      <section className="jiran-card-emerald backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <Landmark className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('eyebrow')}</span>
            </div>
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
              {t('heading')}
            </h2>
            <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
              {t('subtitle')}
            </p>
          </div>

          <div className="pt-3 lg:pt-0 lg:pl-6 border-t lg:border-t-0 lg:border-l border-slate-200/70 dark:border-[#123342]/80 grid grid-cols-2 sm:grid-cols-3 gap-x-5 gap-y-3 shrink-0 text-xs">
            <div>
              <div className="text-xs text-emerald-700 dark:text-emerald-400">{t('termLengthLabel')}</div>
              <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {t('oneYearValue')}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">{t('activeWindowLabel')}</div>
              <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {activeTerm
                  ? `${formatShortDate(activeTerm.startDate)} – ${formatShortDate(activeTerm.endDate)}`
                  : t('notFormedShort')}
              </div>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">{t('historyCountLabel')}</div>
              <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {t('archivedTermsCount', { count: historyTerms.length })}
              </div>
            </div>
          </div>
        </div>

        {/* Admin Actions Row */}
        {isAdmin && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200/70 dark:border-[#123342]/80">
            <div className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span>{t('adminControlHint')}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {activeTerm ? (
                <>
                  <button
                    type="button"
                    onClick={() => openEditorModal('edit')}
                    className="min-h-[42px] sm:min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#01141C] hover:bg-slate-50 dark:hover:bg-[#052735] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('editRosterBtn')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditorModal('renew')}
                    className="min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium shadow-sm shadow-emerald-600/20 inline-flex items-center gap-1.5 cursor-pointer active:scale-[0.98] transition-all"
                  >
                    <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('archiveAndRenewBtn')}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => openEditorModal('create')}
                  className="min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium shadow-sm shadow-emerald-600/20 inline-flex items-center gap-1.5 cursor-pointer active:scale-[0.98] transition-all"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('createFirstTermBtn')}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Organizational Structure Blueprint */}
      <section className="jiran-card-slate border rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Building2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>{t('orgStructureTitle')}</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('orgStructureDesc')}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2.5">
          {/* Site Admin */}
          <div className="p-3 rounded-xl border border-slate-200/85 dark:border-[#123342]/80 bg-slate-50/90 dark:bg-[#01141C]/75">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t('tiers.siteAdmin')}
            </div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
              {data ? data.orgSummary.siteAdmins.length : '—'}
            </div>
            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
              {data && data.orgSummary.siteAdmins.length > 0
                ? data.orgSummary.siteAdmins.map((a) => a.name).join(' · ')
                : t('tiers.siteAdminSub')}
            </div>
          </div>

          {/* General Members */}
          <div className="p-3 rounded-xl border border-slate-200/85 dark:border-[#123342]/80 bg-slate-50/90 dark:bg-[#01141C]/75">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t('tiers.generalMember')}
            </div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
              {data ? data.orgSummary.generalMembersCount : '—'}
            </div>
            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
              {t('tiers.generalMemberSub')}
            </div>
          </div>

          {/* Shura Committee */}
          <div className="p-3 rounded-xl border border-emerald-200/90 dark:border-emerald-800/50 bg-emerald-50/85 dark:bg-emerald-950/25">
            <div className="text-xs font-medium text-emerald-800 dark:text-emerald-300 truncate">
              {t('committees.shura.shortTitle')}
            </div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
              {activeTerm
                ? `${activeTerm.shuraMembers.length} / ${seatLimits.shura}`
                : `0 / ${seatLimits.shura}`}
            </div>
            <div className="mt-0.5 text-xs text-emerald-700/90 dark:text-emerald-400 truncate">
              {t('tiers.alsoGeneralMember')}
            </div>
          </div>

          {/* Accounts Committee */}
          <div className="p-3 rounded-xl border border-teal-200/90 dark:border-teal-800/50 bg-teal-50/85 dark:bg-teal-950/25">
            <div className="text-xs font-medium text-teal-800 dark:text-teal-300 truncate">
              {t('committees.accounts.shortTitle')}
            </div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
              {activeTerm
                ? `${activeTerm.accountsMembers.length} / ${seatLimits.accounts}`
                : `0 / ${seatLimits.accounts}`}
            </div>
            <div className="mt-0.5 text-xs text-teal-700/90 dark:text-teal-400 truncate">
              {t('tiers.alsoGeneralMember')}
            </div>
          </div>

          {/* Bank Account Holders */}
          <div className="p-3 rounded-xl border border-sky-200/90 dark:border-sky-800/50 bg-sky-50/85 dark:bg-sky-950/25">
            <div className="text-xs font-medium text-sky-800 dark:text-sky-300 truncate">
              {t('committees.bankHolders.shortTitle')}
            </div>
            <div className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
              {activeTerm
                ? `${activeTerm.bankHolderMembers.length} / ${seatLimits.bank_holders}`
                : `0 / ${seatLimits.bank_holders}`}
            </div>
            <div className="mt-0.5 text-xs text-sky-700/90 dark:text-sky-400 truncate">
              {t('tiers.alsoGeneralMember')}
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          {t('rolesPendingNote')}
        </p>
      </section>

      {/* Segmented Switcher: Active Committee vs Committee History */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label={t('viewSwitcherAria')}
          className="inline-flex items-center p-1 rounded-xl bg-slate-100/90 dark:bg-[#01141C]/80 border border-slate-200/85 dark:border-[#123342]/80"
        >
          {(
            [
              {
                id: 'active' as const,
                label: t('tabs.active'),
                Icon: Users,
              },
              {
                id: 'history' as const,
                label: t('tabs.history', { count: historyTerms.length }),
                Icon: History,
              },
            ] as const
          ).map(({ id, label, Icon }) => {
            const selected = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  triggerHaptic('selection');
                  setActiveTab(id);
                }}
                className={`relative min-h-[40px] sm:min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  selected
                    ? 'text-slate-900 dark:text-white font-semibold'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {selected && (
                  <motion.span
                    layoutId="committees-view-tab"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-lg bg-white dark:bg-[#052735] shadow-sm border border-slate-200/70 dark:border-emerald-500/25"
                    aria-hidden="true"
                  />
                )}
                <Icon className="relative z-10 w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void loadCommittees(false)}
          disabled={loading}
          className="min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#021923] hover:bg-slate-50 dark:hover:bg-[#052735] text-xs font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{tCommon('refresh')}</span>
        </button>
      </div>

      {/* Main Tab Content */}
      {loading && !data ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Skeleton height={280} />
          <Skeleton height={280} />
          <Skeleton height={280} />
        </div>
      ) : loadError ? (
        <section className="bg-white/95 dark:bg-[#021923]/94 border border-red-200 dark:border-red-900/60 rounded-2xl p-5 text-sm text-red-700 dark:text-red-300">
          {loadError}
        </section>
      ) : activeTab === 'active' ? (
        activeTerm ? (
          <div className="space-y-5">
            {/* Active Term Meta Header */}
            <section className="jiran-card-slate border rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('activeTermTag', { num: activeTerm.termNumber })}</span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {formatShortDate(activeTerm.startDate)} – {formatShortDate(activeTerm.endDate)}
                  </span>
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {activeTerm.title}
                </h3>
                {activeTerm.notes && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">{activeTerm.notes}</p>
                )}
              </div>

              <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                {data?.isActiveTermExpired ? (
                  <span className="text-amber-700 dark:text-amber-300 font-semibold inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('termExpiredNotice')}</span>
                  </span>
                ) : data?.daysRemaining !== null && data?.daysRemaining !== undefined ? (
                  <span>
                    {data.daysRemaining >= 0
                      ? t('daysRemaining', { days: data.daysRemaining })
                      : t('termExpiredNotice')}
                  </span>
                ) : null}
              </div>
            </section>

            {/* Admin Effective Period Card: unlocked when all 12 committee seats are filled */}
            {isAdmin && (
              activeSeatStatus.isFull ? (
                <section className="jiran-card-emerald border rounded-2xl p-4 sm:p-5 space-y-3.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Calendar className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                          {t('effectivePeriodTitle')}
                        </h4>
                        <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                          · {t('seatsFilledBadge', {
                            filled: activeSeatStatus.filledTotal,
                            total: totalCommitteeSeats,
                          })}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        {t('effectivePeriodReadyHint', { total: totalCommitteeSeats })}
                      </p>
                    </div>
                  </div>

                  <form
                    onSubmit={(e) => void handleSaveInlineEffectivePeriod(e)}
                    className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-12 gap-3 items-end"
                  >
                    <div className="xl:col-span-3">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('effectiveFromLabel')}
                      </label>
                      <DateInput
                        required
                        value={inlineStartDate}
                        onChange={handleInlineStartDateChange}
                        className="w-full min-h-[42px] px-3 py-2 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#01141C] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                      />
                    </div>

                    <div className="xl:col-span-4">
                      <div className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('effectiveEndModeLabel')}
                      </div>
                      <div
                        role="group"
                        aria-label={t('effectiveEndModeLabel')}
                        className="grid grid-cols-2 p-1 rounded-xl bg-slate-100/90 dark:bg-[#01141C] border border-slate-200/85 dark:border-slate-700 min-h-[42px]"
                      >
                        <button
                          type="button"
                          onClick={() => handleInlineEndModeChange('auto')}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                            inlineEndMode === 'auto'
                              ? 'bg-emerald-700 text-white dark:bg-emerald-600'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {t('effectiveEndModeAuto')}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleInlineEndModeChange('custom')}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                            inlineEndMode === 'custom'
                              ? 'bg-emerald-700 text-white dark:bg-emerald-600'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {t('effectiveEndModeCustom')}
                        </button>
                      </div>
                    </div>

                    <div className="xl:col-span-3">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('effectiveToLabel')}
                      </label>
                      <DateInput
                        required
                        min={inlineStartDate || undefined}
                        disabled={inlineEndMode === 'auto'}
                        value={
                          inlineEndMode === 'auto' && /^\d{4}-\d{2}-\d{2}$/.test(inlineStartDate)
                            ? addOneYearMinusOneDayClient(inlineStartDate)
                            : inlineEndDate
                        }
                        onChange={(val) => {
                          setInlineError(null);
                          setInlineEndDate(val);
                        }}
                        className={`w-full min-h-[42px] px-3 py-2 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#01141C] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${
                          inlineEndMode === 'auto' ? 'opacity-75 cursor-not-allowed' : ''
                        }`}
                      />
                    </div>

                    <div className="xl:col-span-2">
                      <button
                        type="submit"
                        disabled={
                          inlineSaving ||
                          (inlineStartDate === activeTerm.startDate &&
                            (inlineEndMode === 'auto'
                              ? addOneYearMinusOneDayClient(inlineStartDate)
                              : inlineEndDate) === activeTerm.endDate)
                        }
                        className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium shadow-sm shadow-emerald-600/20 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                      >
                        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{inlineSaving ? tCommon('saving') : t('saveEffectivePeriodBtn')}</span>
                      </button>
                    </div>
                  </form>

                  {inlineEndMode === 'auto' && /^\d{4}-\d{2}-\d{2}$/.test(inlineStartDate) && (
                    <p className="text-xs text-emerald-800/85 dark:text-emerald-300/85">
                      {t('effectiveAutoHint')} ({formatShortDate(inlineStartDate)} –{' '}
                      {formatShortDate(addOneYearMinusOneDayClient(inlineStartDate))})
                    </p>
                  )}

                  {inlineError && (
                    <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
                      {inlineError}
                    </div>
                  )}
                </section>
              ) : (
                <section className="jiran-card-slate border rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Lock className="w-4 h-4 text-slate-400 dark:text-slate-500 mt-0.5 shrink-0" aria-hidden="true" />
                    <div className="space-y-0.5">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {t('effectivePeriodLockedTitle', {
                          filled: activeSeatStatus.filledTotal,
                          total: totalCommitteeSeats,
                        })}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t('effectivePeriodLockedHint', {
                          shura: seatLimits.shura,
                          accounts: seatLimits.accounts,
                          bank: seatLimits.bank_holders,
                        })}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditorModal('edit', activeSeatStatus.firstOpenKey)}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#01141C] hover:bg-slate-50 dark:hover:bg-[#052735] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('assignOpenSeatsBtn')}</span>
                  </button>
                </section>
              )
            )}

            {/* 3 Committee Panels: dynamic limits from Site Settings */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {COMMITTEE_KEYS.map((key) => {
                const limit = seatLimits[key];
                const seats = seatsForTerm(activeTerm, key);
                const fillPct = Math.min(100, Math.round((seats.length / Math.max(1, limit)) * 100));
                const committeeCardClass =
                  key === 'shura'
                    ? 'jiran-card-emerald'
                    : key === 'accounts'
                      ? 'jiran-card-teal'
                      : 'jiran-card-sky';
                const committeeCountTone =
                  key === 'shura'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : key === 'accounts'
                      ? 'text-teal-700 dark:text-teal-300'
                      : 'text-sky-700 dark:text-sky-300';
                const committeeBarTone =
                  key === 'shura'
                    ? 'bg-emerald-600 dark:bg-emerald-400'
                    : key === 'accounts'
                      ? 'bg-teal-600 dark:bg-teal-400'
                      : 'bg-sky-600 dark:bg-sky-400';

                return (
                  <section
                    key={key}
                    className={`${committeeCardClass} border rounded-2xl p-4 sm:p-5 flex flex-col justify-between space-y-4`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h4 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                            {committeeTitle(key)}
                          </h4>
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                            {committeeSubtitle(key)}
                          </p>
                        </div>
                        <span className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${committeeCountTone}`}>
                          {seats.length} / {limit}
                        </span>
                      </div>

                      <div className="h-1.5 w-full rounded-full bg-white/80 dark:bg-[#01141C] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${committeeBarTone}`}
                          style={{ width: `${fillPct}%` }}
                        />
                      </div>

                      <div className="divide-y divide-slate-200/75 dark:divide-[#123342]/70">
                        {Array.from({ length: limit }, (_, idx) => {
                          const seat = seats[idx];
                          if (!seat) {
                            return (
                              <div
                                key={`${key}-empty-${idx}`}
                                className="py-2.5 flex items-center justify-between gap-2 text-xs text-slate-400 dark:text-slate-500"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span className="w-9 h-9 rounded-full border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center font-mono text-xs shrink-0">
                                    #{idx + 1}
                                  </span>
                                  <span className="truncate">{t('openSeatLabel')}</span>
                                </div>
                                {isAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => openEditorModal('edit', key)}
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#052735] cursor-pointer transition-colors"
                                  >
                                    {t('assignBtn')}
                                  </button>
                                )}
                              </div>
                            );
                          }

                          const isSeatSmsReceiver =
                            key === 'bank_holders' &&
                            (Boolean(seat.isSmsReceiver) ||
                              activeTerm.smsReceiverMemberId === seat.memberId);
                          const isBusy = seatActionBusyId === seat.memberId;

                          return (
                            <div
                              key={`${key}-${seat.memberId}`}
                              className="py-2.5 flex items-center justify-between gap-2"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <MemberSeatAvatar name={seat.memberName} photoUrl={seat.photoUrl} />
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                                    <span className="truncate">{seat.memberName}</span>
                                    {isSeatSmsReceiver && (
                                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 text-[11px] font-semibold shrink-0">
                                        <Smartphone className="w-3 h-3" aria-hidden="true" />
                                        <span>{t('smsReceiverBadge')}</span>
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                    {seat.memberCode && (
                                      <>
                                        <span className="font-mono tabular-nums">{seat.memberCode}</span>
                                        {' · '}
                                      </>
                                    )}
                                    <span>{t('generalMemberTag')}</span>
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500">
                                  #{idx + 1}
                                </span>
                                {isAdmin && key === 'bank_holders' && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleToggleSmsReceiver(
                                        activeTerm,
                                        seat.memberId,
                                        isSeatSmsReceiver
                                      )
                                    }
                                    title={
                                      isSeatSmsReceiver
                                        ? t('unmarkSmsReceiverTooltip')
                                        : t('markSmsReceiverTooltip')
                                    }
                                    aria-label={
                                      isSeatSmsReceiver
                                        ? t('unmarkSmsReceiverAria', { name: seat.memberName })
                                        : t('markSmsReceiverAria', { name: seat.memberName })
                                    }
                                    className={`min-h-[32px] px-2 rounded-lg border text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50 ${
                                      isSeatSmsReceiver
                                        ? 'border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/45 text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50'
                                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#052735]'
                                    }`}
                                  >
                                    <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span className="hidden sm:inline">
                                      {isSeatSmsReceiver ? t('smsShortActive') : t('markSmsShort')}
                                    </span>
                                  </button>
                                )}
                                {isAdmin && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRemoveTarget({
                                        termId: activeTerm.id,
                                        committeeKey: key,
                                        seat,
                                      })
                                    }
                                    title={t('removeMemberTooltip', { name: seat.memberName })}
                                    aria-label={t('removeMemberAria', { name: seat.memberName })}
                                    className="min-h-[34px] min-w-[34px] rounded-lg border border-red-200/80 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/25 hover:bg-red-600 hover:text-white hover:border-red-600 text-red-700 dark:text-red-400 flex items-center justify-center cursor-pointer transition-colors"
                                  >
                                    <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                )}
                                {onViewMemberProfile && (
                                  <button
                                    type="button"
                                    onClick={() => onViewMemberProfile(seat.memberId)}
                                    aria-label={t('viewProfileAria', { name: seat.memberName })}
                                    className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-[#052735] text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer transition-colors"
                                  >
                                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {key === 'bank_holders' && (
                        <p className="text-xs text-sky-800/90 dark:text-sky-300/90 pt-2 border-t border-slate-100 dark:border-[#123342]/70 leading-relaxed">
                          {t('smsReceiverRuleHint')}
                        </p>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        ) : (
          <section className="bg-white/95 dark:bg-[#021923]/94 border border-slate-200/85 dark:border-[#123342]/90 rounded-2xl p-6 sm:p-8 text-center space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300 mx-auto flex items-center justify-center">
              <Users className="w-5 h-5" aria-hidden="true" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {t('emptyActiveTitle')}
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
              {t('emptyActiveDesc', {
                shura: seatLimits.shura,
                accounts: seatLimits.accounts,
                bank: seatLimits.bank_holders,
              })}
            </p>
            {isAdmin && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => openEditorModal('create')}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>{t('createFirstTermBtn')}</span>
                </button>
              </div>
            )}
          </section>
        )
      ) : historyTerms.length === 0 ? (
        <section className="bg-white/95 dark:bg-[#021923]/94 border border-slate-200/85 dark:border-[#123342]/90 rounded-2xl p-6 sm:p-8 text-center space-y-2.5">
          <div className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-[#01141C] border border-slate-200 dark:border-[#123342] text-slate-600 dark:text-slate-300 mx-auto flex items-center justify-center">
            <History className="w-5 h-5" aria-hidden="true" />
          </div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            {t('emptyHistoryTitle')}
          </h3>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
            {t('emptyHistoryDesc')}
          </p>
        </section>
      ) : (
        <div className="space-y-4">
          {historyTerms.map((term) => {
            const expanded = expandedHistoryId === term.id;
            return (
              <section
                key={term.id}
                className="bg-white/95 dark:bg-[#021923]/94 border border-slate-200/85 dark:border-[#123342]/90 rounded-2xl shadow-[0_6px_28px_-14px_rgba(15,23,42,0.08)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setExpandedHistoryId(expanded ? null : term.id);
                  }}
                  aria-expanded={expanded}
                  className="w-full p-4 sm:p-5 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-[#01141C]/50 cursor-pointer transition-colors"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {t('archivedTermTag', { num: term.termNumber })}
                      </span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        {formatShortDate(term.startDate)} – {formatShortDate(term.endDate)}
                      </span>
                      {term.archivedAt && (
                        <>
                          <span>·</span>
                          <span>
                            {t('archivedOnBy', {
                              date: formatDateTime(term.archivedAt),
                              name: term.archivedBy || tCommon('roles.admin'),
                            })}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                      {term.title}
                    </div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0">
                    <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {t('historyTermSummaryCounts', {
                        shura: term.shuraMembers.length,
                        shuraLimit: Math.max(seatLimits.shura, term.shuraMembers.length),
                        accounts: term.accountsMembers.length,
                        accountsLimit: Math.max(seatLimits.accounts, term.accountsMembers.length),
                        bank: term.bankHolderMembers.length,
                        bankLimit: Math.max(seatLimits.bank_holders, term.bankHolderMembers.length),
                      })}
                    </div>
                    {expanded ? (
                      <ChevronUp className="w-4 h-4 text-slate-400" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400" aria-hidden="true" />
                    )}
                  </div>
                </button>

                {expanded && (
                  <div className="px-4 sm:px-5 pb-5 pt-2 border-t border-slate-100 dark:border-[#123342]/80 space-y-4">
                    {term.notes && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">{term.notes}</p>
                    )}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                      {COMMITTEE_KEYS.map((key) => {
                        const seats = seatsForTerm(term, key);
                        const limit = Math.max(seatLimits[key], seats.length);
                        return (
                          <div
                            key={`${term.id}-${key}`}
                            className="p-3.5 rounded-xl bg-slate-50/85 dark:bg-[#01141C]/75 space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                                {committeeTitle(key)}
                              </span>
                              <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                                {seats.length} / {limit}
                              </span>
                            </div>
                            {seats.length === 0 ? (
                              <p className="text-xs text-slate-400 dark:text-slate-500">
                                {t('noMembersRecorded')}
                              </p>
                            ) : (
                              <ul className="divide-y divide-slate-200/70 dark:divide-[#123342]/70">
                                {seats.map((seat, idx) => (
                                  <li
                                    key={`${term.id}-${key}-${seat.memberId}`}
                                    className="py-2 flex items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="font-mono text-xs tabular-nums text-slate-400 shrink-0">
                                        #{idx + 1}
                                      </span>
                                      <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                                        {seat.memberName}
                                      </span>
                                      {key === 'bank_holders' &&
                                        (Boolean(seat.isSmsReceiver) ||
                                          term.smsReceiverMemberId === seat.memberId) && (
                                          <span className="text-[11px] font-semibold text-sky-700 dark:text-sky-400 shrink-0">
                                            · {t('smsReceiverBadge')}
                                          </span>
                                        )}
                                      {seat.memberCode && (
                                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400 shrink-0">
                                          {seat.memberCode}
                                        </span>
                                      )}
                                    </div>
                                    {onViewMemberProfile && (
                                      <button
                                        type="button"
                                        onClick={() => onViewMemberProfile(seat.memberId)}
                                        aria-label={t('viewProfileAria', { name: seat.memberName })}
                                        className="p-1 rounded-md text-slate-500 hover:text-emerald-700 dark:text-slate-400 dark:hover:text-emerald-300 cursor-pointer"
                                      >
                                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                                      </button>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Create / Edit / Renew 1-Year Committee Modal */}
      <CommitteeEditorModal
        open={editorOpen}
        mode={editorMode}
        saving={saving}
        formError={formError}
        activeTerm={activeTerm}
        seatLimits={seatLimits}
        editorCommitteeTab={editorCommitteeTab}
        onChangeCommitteeTab={setEditorCommitteeTab}
        termTitleInput={termTitleInput}
        onChangeTermTitle={setTermTitleInput}
        startDateInput={startDateInput}
        onChangeStartDate={handleStartDateChange}
        endDateInput={endDateInput}
        endDateManual={endDateManual}
        onChangeEndDateMode={(manual) => {
          triggerHaptic('selection');
          setEndDateManual(manual);
          if (!manual && /^\d{4}-\d{2}-\d{2}$/.test(startDateInput)) {
            setEndDateInput(addOneYearMinusOneDayClient(startDateInput));
          }
        }}
        onChangeEndDate={(val) => {
          setEndDateManual(true);
          setEndDateInput(val);
        }}
        notesInput={notesInput}
        onChangeNotes={setNotesInput}
        shuraIds={shuraIds}
        accountsIds={accountsIds}
        bankHolderIds={bankHolderIds}
        smsReceiverId={smsReceiverId}
        onChangeSmsReceiver={setSmsReceiverId}
        eligibleMembers={filteredEligibleMembers}
        eligibleMap={eligibleMap}
        memberSearch={memberSearch}
        onChangeSearch={setMemberSearch}
        onToggleMember={toggleMemberForCommittee}
        onCopyOutgoing={handleCopyOutgoingRoster}
        onSubmit={handleSaveCommitteeTerm}
        onClose={() => {
          if (!saving) setEditorOpen(false);
        }}
      />

      <ActionModal
        open={Boolean(removeTarget)}
        mode="confirm"
        tone="red"
        title={
          removeTarget
            ? t('removeConfirmTitle', { name: removeTarget.seat.memberName })
            : ''
        }
        description={
          removeTarget
            ? t('removeConfirmDesc', {
                name: removeTarget.seat.memberName,
                committee: committeeTitle(removeTarget.committeeKey),
              })
            : ''
        }
        details={
          removeTarget
            ? [
                {
                  label: t('removeDetailMember'),
                  value: `${removeTarget.seat.memberName} (${removeTarget.seat.memberCode})`,
                },
                {
                  label: t('removeDetailCommittee'),
                  value: committeeTitle(removeTarget.committeeKey),
                },
              ]
            : undefined
        }
        confirmLabel={t('removeConfirmBtn')}
        busy={removeBusy}
        onConfirm={() => void handleConfirmRemoveSeat()}
        onClose={() => {
          if (!removeBusy) setRemoveTarget(null);
        }}
      />
    </motion.div>
  );
}

interface CommitteeEditorModalProps {
  open: boolean;
  mode: CommitteeEditorMode;
  saving: boolean;
  formError: string | null;
  activeTerm: CommitteeTerm | null;
  seatLimits: Record<CommitteeKey, number>;
  editorCommitteeTab: CommitteeKey;
  onChangeCommitteeTab: (tab: CommitteeKey) => void;
  termTitleInput: string;
  onChangeTermTitle: (val: string) => void;
  startDateInput: string;
  onChangeStartDate: (val: string) => void;
  endDateInput: string;
  endDateManual: boolean;
  onChangeEndDateMode: (manual: boolean) => void;
  onChangeEndDate: (val: string) => void;
  notesInput: string;
  onChangeNotes: (val: string) => void;
  shuraIds: string[];
  accountsIds: string[];
  bankHolderIds: string[];
  smsReceiverId: string;
  onChangeSmsReceiver: (id: string) => void;
  eligibleMembers: CommitteeEligibleMember[];
  eligibleMap: Map<string, CommitteeEligibleMember>;
  memberSearch: string;
  onChangeSearch: (val: string) => void;
  onToggleMember: (key: CommitteeKey, memberId: string) => void;
  onCopyOutgoing: () => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}

function CommitteeEditorModal({
  open,
  mode,
  saving,
  formError,
  activeTerm,
  seatLimits,
  editorCommitteeTab,
  onChangeCommitteeTab,
  termTitleInput,
  onChangeTermTitle,
  startDateInput,
  onChangeStartDate,
  endDateInput,
  endDateManual,
  onChangeEndDateMode,
  onChangeEndDate,
  notesInput,
  onChangeNotes,
  shuraIds,
  accountsIds,
  bankHolderIds,
  smsReceiverId,
  onChangeSmsReceiver,
  eligibleMembers,
  eligibleMap,
  memberSearch,
  onChangeSearch,
  onToggleMember,
  onCopyOutgoing,
  onSubmit,
  onClose,
}: CommitteeEditorModalProps) {
  const t = useTranslations('Committees');
  const tCommon = useTranslations('Common');
  const [mounted, setMounted] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const modalTokenRef = useRef<symbol | null>(null);
  if (!modalTokenRef.current) {
    modalTokenRef.current = Symbol('committee-editor-modal');
  }

  useEffect(() => {
    setMounted(true);
  }, []);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open || !modalTokenRef.current) return;
    const token = modalTokenRef.current;
    const unregister = registerTopModal(token);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token) && !saving) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      unregister();
    };
  }, [open, saving, onClose]);

  if (!mounted) return null;

  const selectedIdsForActiveTab =
    editorCommitteeTab === 'shura'
      ? shuraIds
      : editorCommitteeTab === 'accounts'
        ? accountsIds
        : bankHolderIds;
  const activeTabLimit = seatLimits[editorCommitteeTab];
  const totalCommitteeSeats = getTotalCommitteeSeats(seatLimits);

  const modalHeading =
    mode === 'renew'
      ? t('modal.renewTitle')
      : mode === 'edit'
        ? t('modal.editTitle')
        : t('modal.createTitle');

  const submitLabel =
    mode === 'renew'
      ? t('modal.renewSubmitBtn')
      : mode === 'edit'
        ? t('modal.editSubmitBtn')
        : t('modal.createSubmitBtn');

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          ref={modalRef}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[70] bg-slate-950/65 backdrop-blur-sm flex items-center justify-center pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:pt-[max(1rem,env(safe-area-inset-top))] sm:pb-[max(1rem,env(safe-area-inset-bottom))] sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))] overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) onClose();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={modalHeading}
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 10 }}
            transition={{ duration: 0.2 }}
            className="w-full max-w-3xl bg-white dark:bg-[#001E2B] border border-slate-200 dark:border-[#163948] rounded-2xl shadow-2xl overflow-hidden my-auto"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#163948] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {modalHeading}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t('modal.subtitle', {
                    shura: seatLimits.shura,
                    accounts: seatLimits.accounts,
                    bank: seatLimits.bank_holders,
                  })}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                aria-label={tCommon('close')}
                className="w-9 h-9 rounded-xl border border-slate-200 dark:border-[#1c4b5e] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={onSubmit} className="p-5 space-y-5 max-h-[82vh] overflow-y-auto">
              {mode === 'renew' && activeTerm && (
                <div className="p-3.5 rounded-xl bg-amber-50/85 dark:bg-amber-950/30 border border-amber-200/85 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div>
                    <div className="font-semibold">{t('modal.renewNoticeTitle')}</div>
                    <div className="text-amber-800/90 dark:text-amber-200/85 mt-0.5">
                      {t('modal.renewNoticeDesc', { title: activeTerm.title })}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onCopyOutgoing}
                    className="px-3 py-1.5 rounded-lg bg-white/80 dark:bg-[#01141C] border border-amber-300 dark:border-amber-700/70 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-white cursor-pointer shrink-0 transition-colors"
                  >
                    {t('modal.copyPreviousBtn')}
                  </button>
                </div>
              )}

              {/* Term Metadata (Title & Notes) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('modal.termTitleLabel')}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={termTitleInput}
                    onChange={(e) => onChangeTermTitle(e.target.value)}
                    placeholder={t('modal.termTitlePlaceholder')}
                    className="w-full min-h-[42px] px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#01141C] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('modal.notesLabel')}
                  </label>
                  <input
                    type="text"
                    maxLength={600}
                    value={notesInput}
                    onChange={(e) => onChangeNotes(e.target.value)}
                    placeholder={t('modal.notesPlaceholder')}
                    className="w-full min-h-[42px] px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#01141C] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                  />
                </div>
              </div>

              {/* Committee Roster Tabs */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      {
                        key: 'shura' as const,
                        label: t('committees.shura.shortTitle'),
                        count: shuraIds.length,
                        limit: seatLimits.shura,
                      },
                      {
                        key: 'accounts' as const,
                        label: t('committees.accounts.shortTitle'),
                        count: accountsIds.length,
                        limit: seatLimits.accounts,
                      },
                      {
                        key: 'bank_holders' as const,
                        label: t('committees.bankHolders.shortTitle'),
                        count: bankHolderIds.length,
                        limit: seatLimits.bank_holders,
                      },
                    ] as const
                  ).map((item) => {
                    const active = editorCommitteeTab === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          onChangeCommitteeTab(item.key);
                        }}
                        className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-medium border inline-flex items-center gap-2 cursor-pointer transition-colors ${
                          active
                            ? 'bg-emerald-700 text-white border-emerald-700 dark:bg-emerald-600 dark:border-emerald-500'
                            : 'bg-slate-50 dark:bg-[#01141C] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-[#052735]'
                        }`}
                      >
                        <span>{item.label}</span>
                        <span className="font-mono tabular-nums opacity-90">
                          {item.count}/{item.limit}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Selected Members Preview */}
                <div className="p-3 rounded-xl bg-slate-50/90 dark:bg-[#01141C]/80 border border-slate-200/80 dark:border-[#123342]/80 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                    <span>{t('modal.selectedSeatsLabel')}</span>
                    <span className="font-mono tabular-nums font-semibold">
                      {selectedIdsForActiveTab.length} / {activeTabLimit}
                    </span>
                  </div>
                  {selectedIdsForActiveTab.length === 0 ? (
                    <div className="text-xs text-slate-400 dark:text-slate-500">
                      {t('modal.noSeatsSelected')}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {selectedIdsForActiveTab.map((memberId, idx) => {
                        const member = eligibleMap.get(memberId);
                        const isMarkedSms =
                          editorCommitteeTab === 'bank_holders' && smsReceiverId === memberId;
                        return (
                          <button
                            key={memberId}
                            type="button"
                            onClick={() => onToggleMember(editorCommitteeTab, memberId)}
                            className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#052735] border border-emerald-200 dark:border-emerald-700/60 text-xs text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer hover:border-red-300 dark:hover:border-red-500/60 transition-colors"
                          >
                            <span className="font-mono text-xs text-emerald-700 dark:text-emerald-300">
                              #{idx + 1}
                            </span>
                            <span>{member ? member.name : memberId}</span>
                            {isMarkedSms && (
                              <span className="text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                                · {t('smsReceiverBadge')}
                              </span>
                            )}
                            <X className="w-3 h-3 text-slate-400" aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {editorCommitteeTab === 'bank_holders' && bankHolderIds.length > 0 && (
                    <div className="pt-2.5 mt-2 border-t border-slate-200/80 dark:border-[#123342]/80 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-sky-800 dark:text-sky-300 inline-flex items-center gap-1.5">
                          <Smartphone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{t('modal.smsReceiverSelectLabel')}</span>
                        </span>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {t('modal.smsReceiverOnePersonHint')}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {bankHolderIds.map((memberId) => {
                          const member = eligibleMap.get(memberId);
                          const isSelected = smsReceiverId === memberId;
                          return (
                            <button
                              key={`sms-${memberId}`}
                              type="button"
                              onClick={() => {
                                triggerHaptic('selection');
                                onChangeSmsReceiver(isSelected ? '' : memberId);
                              }}
                              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-sky-600 border-sky-600 text-white'
                                  : 'bg-white dark:bg-[#021923] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-sky-400'
                              }`}
                            >
                              <span
                                className={`w-3 h-3 rounded-full border flex items-center justify-center ${
                                  isSelected
                                    ? 'border-white bg-white'
                                    : 'border-slate-400 dark:border-slate-500'
                                }`}
                              >
                                {isSelected && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-sky-600" />
                                )}
                              </span>
                              <span>{member ? member.name : memberId}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Member Picker Search & Checklist */}
                <div className="relative">
                  <Search
                    className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={memberSearch}
                    onChange={(e) => onChangeSearch(e.target.value)}
                    placeholder={t('modal.searchPlaceholder')}
                    className="w-full min-h-[40px] pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#01141C] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                  />
                </div>

                <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-[#123342] divide-y divide-slate-100 dark:divide-[#123342]/70">
                  {eligibleMembers.length === 0 ? (
                    <div className="p-4 text-xs text-center text-slate-500 dark:text-slate-400">
                      {t('modal.noMatchingMembers')}
                    </div>
                  ) : (
                    eligibleMembers.map((member) => {
                      const isSelected = selectedIdsForActiveTab.includes(member.id);
                      const atCap = !isSelected && selectedIdsForActiveTab.length >= activeTabLimit;
                      return (
                        <button
                          key={member.id}
                          type="button"
                          disabled={atCap}
                          onClick={() => onToggleMember(editorCommitteeTab, member.id)}
                          className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors ${
                            isSelected
                              ? 'bg-emerald-50/75 dark:bg-emerald-950/35'
                              : atCap
                                ? 'opacity-50 cursor-not-allowed'
                                : 'hover:bg-slate-50 dark:hover:bg-[#01141C]/70 cursor-pointer'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <MemberSeatAvatar name={member.name} photoUrl={member.photoUrl} />
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-medium text-slate-900 dark:text-white truncate">
                                {member.name}
                              </div>
                              <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                                {member.memberCode} · {t('generalMemberTag')}
                              </div>
                            </div>
                          </div>

                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                              isSelected
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {isSelected && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Committee Effective Period: unlocked when all configured seats are filled */}
              {(() => {
                const totalSelectedSeats =
                  shuraIds.length + accountsIds.length + bankHolderIds.length;
                const allSeatsFilled = areAllCommitteeSeatsFilled(
                  {
                    shuraCount: shuraIds.length,
                    accountsCount: accountsIds.length,
                    bankHolderCount: bankHolderIds.length,
                  },
                  seatLimits
                );
                const displayedEndDate = !endDateManual && /^\d{4}-\d{2}-\d{2}$/.test(startDateInput)
                  ? addOneYearMinusOneDayClient(startDateInput)
                  : endDateInput;

                return (
                  <div
                    className={`rounded-xl border p-3.5 space-y-3 transition-colors ${
                      allSeatsFilled
                        ? 'border-emerald-200/90 dark:border-emerald-800/60 bg-emerald-50/45 dark:bg-emerald-950/20'
                        : 'border-slate-200/85 dark:border-[#123342] bg-slate-50/80 dark:bg-[#01141C]/65'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                        {allSeatsFilled ? (
                          <Calendar
                            className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <Lock
                            className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span>{t('modal.effectivePeriodSectionTitle')}</span>
                      </div>
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          allSeatsFilled
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {t('seatsFilledBadge', {
                          filled: totalSelectedSeats,
                          total: totalCommitteeSeats,
                        })}
                      </span>
                    </div>

                    <p
                      className={`text-xs leading-relaxed ${
                        allSeatsFilled
                          ? 'text-emerald-800/90 dark:text-emerald-200/85'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {allSeatsFilled
                        ? t('modal.effectivePeriodUnlockedNote', { total: totalCommitteeSeats })
                        : t('modal.effectivePeriodLockedNote', {
                            filled: totalSelectedSeats,
                            total: totalCommitteeSeats,
                          })}
                    </p>

                    <div
                      className={`grid grid-cols-1 sm:grid-cols-12 gap-3 items-end ${
                        allSeatsFilled ? '' : 'opacity-55 pointer-events-none'
                      }`}
                    >
                      <div className="sm:col-span-4">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {t('modal.startDateLabel')}
                        </label>
                        <DateInput
                          required
                          disabled={!allSeatsFilled}
                          value={startDateInput}
                          onChange={onChangeStartDate}
                          className="w-full min-h-[42px] px-3 py-2 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#01141C] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                        />
                      </div>

                      <div className="sm:col-span-4">
                        <div className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {t('effectiveEndModeLabel')}
                        </div>
                        <div
                          role="group"
                          aria-label={t('effectiveEndModeLabel')}
                          className="grid grid-cols-2 p-1 rounded-xl bg-slate-100/90 dark:bg-[#01141C] border border-slate-200/85 dark:border-slate-700 min-h-[42px]"
                        >
                          <button
                            type="button"
                            disabled={!allSeatsFilled}
                            onClick={() => onChangeEndDateMode(false)}
                            className={`px-2 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                              !endDateManual
                                ? 'bg-emerald-700 text-white dark:bg-emerald-600'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {t('effectiveEndModeAuto')}
                          </button>
                          <button
                            type="button"
                            disabled={!allSeatsFilled}
                            onClick={() => onChangeEndDateMode(true)}
                            className={`px-2 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                              endDateManual
                                ? 'bg-emerald-700 text-white dark:bg-emerald-600'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {t('effectiveEndModeCustom')}
                          </button>
                        </div>
                      </div>

                      <div className="sm:col-span-4">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {t('modal.endDateLabel')}
                        </label>
                        <DateInput
                          required
                          min={startDateInput || undefined}
                          disabled={!allSeatsFilled || !endDateManual}
                          value={displayedEndDate}
                          onChange={onChangeEndDate}
                          className={`w-full min-h-[42px] px-3 py-2 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#01141C] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${
                            !allSeatsFilled || !endDateManual ? 'opacity-75 cursor-not-allowed' : ''
                          }`}
                        />
                      </div>
                    </div>
                  </div>
                );
              })()}

              {formError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200 dark:border-[#123342]">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={saving}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#052735] cursor-pointer"
                >
                  {tCommon('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium shadow-sm shadow-emerald-600/20 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>{saving ? tCommon('saving') : submitLabel}</span>
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
