'use client';

import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  FundConfig,
  P2pMemberDuesSummary,
  P2pTargetQardHasanOption,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { formatMoney, round2 } from '../../utils/format.ts';
import {
  buildMemberAssignmentPayload,
  computeSuggestedSelectionAmount,
  getMemberAssignableCaps,
  getMemberModeMax,
  resolveDefaultMemberMode,
  sortAssignableMembers,
  splitAmountAcrossDues,
  type MemberAllocationDraft,
  type MemberAllocationMode,
} from '../../utils/p2pAllocation.ts';

interface MultiMemberP2pAssignModalProps {
  open: boolean;
  targetQardHasan: P2pTargetQardHasanOption | null;
  payerDuesList: P2pMemberDuesSummary[];
  loadingDues: boolean;
  relevantMonth: string;
  ccy: FundConfig['currency'];
  onClose: () => void;
  onAssigned: (summary: {
    assignedCount: number;
    assignedTotal: number;
    remainingAfter: number;
    failedCount: number;
    firstError?: string;
  }) => Promise<void> | void;
}

export function MultiMemberP2pAssignModal({
  open,
  targetQardHasan,
  payerDuesList,
  loadingDues,
  relevantMonth,
  ccy,
  onClose,
  onAssigned,
}: MultiMemberP2pAssignModalProps) {
  const th = useTranslations('ManagerDesk.hisabDesk');
  const [search, setSearch] = useState('');
  const [showUnavailable, setShowUnavailable] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, MemberAllocationDraft>>({});
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSearch('');
      setDrafts({});
      setNote('');
      setSubmitError(null);
      setSubmitting(false);
    }
  }, [open, targetQardHasan?.qardHasanId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  const qardHasanRemaining = useMemo(() => {
    if (!targetQardHasan) return 0;
    return round2(
      Math.max(0, targetQardHasan.remainingAssignableAmount ?? targetQardHasan.remainingToFund ?? 0)
    );
  }, [targetQardHasan]);

  const qardHasanAlreadyCovered = useMemo(() => {
    if (!targetQardHasan) return 0;
    return round2(
      Math.max(0, targetQardHasan.p2pFundedAmount || 0) +
        Math.max(0, targetQardHasan.p2pInFlightSubmittedAmount || 0) +
        Math.max(0, targetQardHasan.p2pOpenAssignedAmount || 0)
    );
  }, [targetQardHasan]);

  const memberById = useMemo(() => {
    const map = new Map<string, P2pMemberDuesSummary>();
    for (const m of payerDuesList) map.set(m.memberId, m);
    return map;
  }, [payerDuesList]);

  const sortedGroups = useMemo(() => {
    if (!targetQardHasan) {
      return { freshAvailable: [], partiallyAssignedAvailable: [], unavailable: [] };
    }
    const q = search.trim().toLowerCase();
    const filtered = q
      ? payerDuesList.filter(
          (m) =>
            m.memberName.toLowerCase().includes(q) || m.memberCode.toLowerCase().includes(q)
        )
      : payerDuesList;
    return sortAssignableMembers(filtered, targetQardHasan.borrowerId);
  }, [payerDuesList, targetQardHasan, search]);

  const selectedEntries = useMemo(() => {
    const entries: Array<{
      member: P2pMemberDuesSummary;
      mode: MemberAllocationMode;
      amount: number;
      maxForMode: number;
      invalidReason: string | null;
    }> = [];
    for (const [memberId, draft] of Object.entries(drafts)) {
      const member = memberById.get(memberId);
      if (!member) continue;
      const raw = Number(draft.amount);
      const amount = Number.isFinite(raw) ? round2(raw) : 0;
      const maxForMode = getMemberModeMax(member, draft.mode);
      let invalidReason: string | null = null;
      if (amount <= 0) {
        invalidReason = th('multiModal.invalidAmountMin');
      } else if (amount > maxForMode + 0.005) {
        invalidReason = th('multiModal.invalidAmountExceedsDue', {
          max: formatMoney(maxForMode, ccy),
        });
      }
      entries.push({ member, mode: draft.mode, amount, maxForMode, invalidReason });
    }
    return entries;
  }, [drafts, memberById, ccy, th]);

  const selectedTotal = useMemo(
    () =>
      round2(
        selectedEntries.reduce(
          (sum, e) => sum + (e.amount > 0 ? e.amount : 0),
          0
        )
      ),
    [selectedEntries]
  );

  const remainingAfterSelection = round2(qardHasanRemaining - selectedTotal);
  const exceedsQardHasanRemaining = selectedTotal > qardHasanRemaining + 0.005;
  const hasInvalidEntry = selectedEntries.some((e) => Boolean(e.invalidReason));
  const isCompletePreview =
    qardHasanRemaining > 0 && !exceedsQardHasanRemaining && Math.abs(remainingAfterSelection) <= 0.005;
  const canSubmit =
    !submitting &&
    selectedEntries.length > 0 &&
    !hasInvalidEntry &&
    !exceedsQardHasanRemaining &&
    qardHasanRemaining > 0;

  function toggleMember(member: P2pMemberDuesSummary) {
    if (submitting) return;
    setSubmitError(null);
    setDrafts((prev) => {
      if (prev[member.memberId]) {
        const next = { ...prev };
        delete next[member.memberId];
        return next;
      }
      const mode = resolveDefaultMemberMode(member);
      const otherSelected = round2(
        Object.entries(prev).reduce((sum, [, d]) => {
          const val = Number(d.amount);
          return sum + (Number.isFinite(val) && val > 0 ? val : 0);
        }, 0)
      );
      const availableQardHasanGap = round2(Math.max(0, qardHasanRemaining - otherSelected));
      const suggested =
        availableQardHasanGap > 0
          ? computeSuggestedSelectionAmount(member, mode, availableQardHasanGap)
          : getMemberModeMax(member, mode);
      return {
        ...prev,
        [member.memberId]: {
          mode,
          amount: suggested > 0 ? String(suggested) : '',
        },
      };
    });
  }

  function updateMemberAmount(memberId: string, value: string) {
    setSubmitError(null);
    setDrafts((prev) => {
      const current = prev[memberId];
      if (!current) return prev;
      return {
        ...prev,
        [memberId]: { ...current, amount: value },
      };
    });
  }

  function updateMemberMode(member: P2pMemberDuesSummary, nextMode: MemberAllocationMode) {
    setSubmitError(null);
    setDrafts((prev) => {
      const current = prev[member.memberId];
      if (!current) return prev;
      const maxForNext = getMemberModeMax(member, nextMode);
      const currentNum = Number(current.amount);
      const otherSelected = round2(
        Object.entries(prev).reduce((sum, [id, d]) => {
          if (id === member.memberId) return sum;
          const val = Number(d.amount);
          return sum + (Number.isFinite(val) && val > 0 ? val : 0);
        }, 0)
      );
      const availableGap = round2(Math.max(0, qardHasanRemaining - otherSelected));
      let nextAmount = Number.isFinite(currentNum) && currentNum > 0 ? currentNum : availableGap;
      if (nextAmount > maxForNext) nextAmount = maxForNext;
      if (availableGap > 0 && nextAmount > availableGap) nextAmount = availableGap;
      return {
        ...prev,
        [member.memberId]: {
          mode: nextMode,
          amount: nextAmount > 0 ? String(round2(nextAmount)) : '',
        },
      };
    });
  }

  function fillRemainingForMember(member: P2pMemberDuesSummary) {
    setSubmitError(null);
    setDrafts((prev) => {
      const current = prev[member.memberId];
      const mode = current?.mode || resolveDefaultMemberMode(member);
      const otherSelected = round2(
        Object.entries(prev).reduce((sum, [id, d]) => {
          if (id === member.memberId) return sum;
          const val = Number(d.amount);
          return sum + (Number.isFinite(val) && val > 0 ? val : 0);
        }, 0)
      );
      const gap = round2(Math.max(0, qardHasanRemaining - otherSelected));
      const suggested = computeSuggestedSelectionAmount(member, mode, gap);
      return {
        ...prev,
        [member.memberId]: {
          mode,
          amount: suggested > 0 ? String(suggested) : '',
        },
      };
    });
  }

  async function handleConfirm() {
    if (!targetQardHasan || !canSubmit) return;
    setSubmitting(true);
    setSubmitError(null);

    let assignedCount = 0;
    let assignedTotal = 0;
    let failedCount = 0;
    let firstError: string | undefined;

    for (const entry of selectedEntries) {
      const payload = buildMemberAssignmentPayload({
        member: entry.member,
        targetQardHasanId: targetQardHasan.qardHasanId,
        relevantMonth,
        amount: entry.amount,
        mode: entry.mode,
        note,
      });
      if (!payload) continue;
      try {
        await api.createP2pAssignment(payload);
        assignedCount += 1;
        assignedTotal = round2(assignedTotal + entry.amount);
      } catch (err) {
        failedCount += 1;
        if (!firstError) {
          firstError = err instanceof Error ? err.message : th('multiModal.assignErrorFallback');
        }
      }
    }

    const remainingAfter = round2(Math.max(0, qardHasanRemaining - assignedTotal));
    setSubmitting(false);

    if (assignedCount > 0) {
      await onAssigned({
        assignedCount,
        assignedTotal,
        remainingAfter,
        failedCount,
        firstError,
      });
    } else if (firstError) {
      setSubmitError(firstError);
    }
  }

  function renderMemberRow(
    member: P2pMemberDuesSummary,
    variant: 'fresh' | 'partial' | 'unavailable'
  ) {
    const { savingCap, kistiCap, totalCap } = getMemberAssignableCaps(member);
    const selectedDraft = drafts[member.memberId];
    const isSelected = Boolean(selectedDraft);
    const isDisabled = variant === 'unavailable' || submitting;
    const alreadyAssigned = round2(
      Math.max(0, member.totalOpenP2pAssignedAmount || 0) +
        Math.max(0, member.totalInFlightP2pSubmittedAmount || 0)
    );
    const hasBothDues = savingCap > 0 && kistiCap > 0;
    const modeMax = selectedDraft ? getMemberModeMax(member, selectedDraft.mode) : totalCap;
    const enteredNum = selectedDraft ? Number(selectedDraft.amount) : 0;
    const entryError =
      isSelected && (!Number.isFinite(enteredNum) || enteredNum <= 0)
        ? th('multiModal.invalidAmountMin')
        : isSelected && enteredNum > modeMax + 0.005
          ? th('multiModal.invalidAmountExceedsDue', { max: formatMoney(modeMax, ccy) })
          : null;
    const splitPreview =
      isSelected && selectedDraft && Number.isFinite(enteredNum) && enteredNum > 0 && !entryError
        ? splitAmountAcrossDues(member, enteredNum, selectedDraft.mode)
        : null;

    const rowBg = isSelected
      ? 'bg-emerald-50/55 dark:bg-emerald-950/25'
      : variant === 'partial'
        ? 'bg-slate-50/85 dark:bg-slate-800/35 hover:bg-slate-100/80 dark:hover:bg-slate-800/55'
        : variant === 'unavailable'
          ? 'bg-slate-50/50 dark:bg-slate-900/40 opacity-55'
          : 'hover:bg-slate-50/90 dark:hover:bg-slate-800/40';

    return (
      <div
        key={member.memberId}
        className={`px-4 py-3 sm:px-5 transition-colors ${rowBg}`}
      >
        <div className="flex items-start gap-3">
          <button
            type="button"
            role="checkbox"
            aria-checked={isSelected}
            disabled={isDisabled}
            onClick={() => toggleMember(member)}
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
              isDisabled
                ? 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 cursor-not-allowed'
                : isSelected
                  ? 'border-emerald-600 bg-emerald-600 text-white cursor-pointer'
                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 hover:border-emerald-500 cursor-pointer'
            }`}
          >
            {isSelected && <Check className="h-3.5 w-3.5 stroke-[2.5]" aria-hidden="true" />}
          </button>

          <div className="min-w-0 flex-1 space-y-2">
            <button
              type="button"
              disabled={isDisabled}
              onClick={() => toggleMember(member)}
              className={`w-full text-left flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 ${
                isDisabled ? 'cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span
                    className={`text-sm font-semibold truncate ${
                      variant === 'partial' && !isSelected
                        ? 'text-slate-700 dark:text-slate-300'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {member.memberName}
                  </span>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {member.memberCode}
                  </span>
                  {variant === 'partial' && (
                    <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                      · {th('multiModal.alreadyAssignedTag', { amount: formatMoney(alreadyAssigned, ccy) })}
                    </span>
                  )}
                  {variant === 'unavailable' && (
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      ·{' '}
                      {alreadyAssigned > 0
                        ? th('multiModal.fullyAssignedTag')
                        : th('multiModal.noDueTag')}
                    </span>
                  )}
                </div>

                {totalCap > 0 && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {savingCap > 0 && (
                      <span>
                        {th('savingsLabel')}: {formatMoney(savingCap, ccy)}
                      </span>
                    )}
                    {kistiCap > 0 && (
                      <span>
                        {th('kistiLabel')}: {formatMoney(kistiCap, ccy)}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="text-left sm:text-right shrink-0">
                <div
                  className={`font-mono text-sm font-bold tabular-nums ${
                    totalCap > 0
                      ? variant === 'partial' && !isSelected
                        ? 'text-slate-600 dark:text-slate-300'
                        : 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {formatMoney(totalCap, ccy)}
                </div>
                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                  {th('multiModal.availableDueShort')}
                </div>
              </div>
            </button>

            {isSelected && selectedDraft && (
              <div className="pt-2 border-t border-emerald-200/70 dark:border-emerald-900/50 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="flex-1">
                    <label className="sr-only" htmlFor={`p2p-multi-amt-${member.memberId}`}>
                      {th('multiModal.amountInputLabel', { name: member.memberName })}
                    </label>
                    <div className="relative">
                      <input
                        id={`p2p-multi-amt-${member.memberId}`}
                        type="number"
                        min={1}
                        max={modeMax}
                        step="any"
                        inputMode="decimal"
                        value={selectedDraft.amount}
                        onChange={(e) => updateMemberAmount(member.memberId, e.target.value)}
                        placeholder={String(modeMax)}
                        className={`w-full min-h-[40px] sm:min-h-[36px] rounded-lg border px-3 pr-20 text-sm font-mono tabular-nums bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 ${
                          entryError
                            ? 'border-rose-400 focus:ring-rose-500/30'
                            : 'border-emerald-300 dark:border-emerald-700 focus:ring-emerald-500/30 focus:border-emerald-500'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => fillRemainingForMember(member)}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2 py-1 rounded text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 cursor-pointer"
                      >
                        {th('multiModal.fillMaxBtn')}
                      </button>
                    </div>
                  </div>

                  {hasBothDues && (
                    <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-0.5 text-[11px] shrink-0 self-start sm:self-center">
                      {(['auto', 'saving', 'installment'] as const).map((m) => {
                        const active = selectedDraft.mode === m;
                        return (
                          <button
                            key={m}
                            type="button"
                            onClick={() => updateMemberMode(member, m)}
                            className={`px-2.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                              active
                                ? 'bg-slate-900 text-white dark:bg-emerald-600'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {m === 'auto'
                              ? th('multiModal.modeAuto')
                              : m === 'saving'
                                ? th('savingsLabel')
                                : th('kistiLabel')}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {entryError ? (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    {entryError}
                  </p>
                ) : splitPreview && splitPreview.savingAmount > 0 && splitPreview.installmentAmount > 0 ? (
                  <p className="text-[11px] font-mono tabular-nums text-emerald-800 dark:text-emerald-300">
                    {th('multiModal.splitPreview', {
                      savings: formatMoney(splitPreview.savingAmount, ccy),
                      kisti: formatMoney(splitPreview.installmentAmount, ccy),
                    })}
                  </p>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <AnimatePresence>
      {open && targetQardHasan && (
        <div
          className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="p2p-multi-assign-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => {
              if (!submitting) onClose();
            }}
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]"
          />

          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.985 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full sm:max-w-2xl max-h-[92vh] sm:max-h-[88vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-4 py-4 sm:px-5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="font-mono">{targetQardHasan.applicationId || targetQardHasan.qardHasanId}</span>
                </div>
                <h3
                  id="p2p-multi-assign-title"
                  className="text-base font-bold text-slate-900 dark:text-white truncate"
                >
                  {th('multiModal.title', { name: targetQardHasan.borrowerName })}
                </h3>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span>
                    {th('multiModal.qardHasanTotal')}: {formatMoney(targetQardHasan.amount, ccy)}
                  </span>
                  {qardHasanAlreadyCovered > 0 && (
                    <span>
                      {th('multiModal.alreadyCovered')}: {formatMoney(qardHasanAlreadyCovered, ccy)}
                    </span>
                  )}
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {th('remainingToAssign')}: {formatMoney(qardHasanRemaining, ccy)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                aria-label={th('assignCloseBtn')}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Search Toolbar */}
            <div className="px-4 py-2.5 sm:px-5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
              <div className="relative flex-1">
                <Search
                  className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={th('searchPlaceholder')}
                  className="w-full min-h-[38px] sm:min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 text-xs sm:text-[13px] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                />
              </div>

              {sortedGroups.unavailable.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowUnavailable((v) => !v)}
                  className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap self-start sm:self-center cursor-pointer"
                >
                  {showUnavailable
                    ? th('multiModal.hideUnavailable', { count: sortedGroups.unavailable.length })
                    : th('multiModal.showUnavailable', { count: sortedGroups.unavailable.length })}
                </button>
              )}
            </div>

            {/* Scrollable Member List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
              {loadingDues ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  {th('loadingDues')}
                </div>
              ) : sortedGroups.freshAvailable.length === 0 &&
                sortedGroups.partiallyAssignedAvailable.length === 0 &&
                (!showUnavailable || sortedGroups.unavailable.length === 0) ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  {th('multiModal.noAssignableMembers')}
                </div>
              ) : (
                <>
                  {sortedGroups.freshAvailable.map((member) => renderMemberRow(member, 'fresh'))}

                  {sortedGroups.partiallyAssignedAvailable.length > 0 && (
                    <>
                      <div className="px-4 py-1.5 sm:px-5 bg-slate-100/80 dark:bg-slate-800/60 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {th('multiModal.partialSectionLabel', {
                          count: sortedGroups.partiallyAssignedAvailable.length,
                        })}
                      </div>
                      {sortedGroups.partiallyAssignedAvailable.map((member) =>
                        renderMemberRow(member, 'partial')
                      )}
                    </>
                  )}

                  {showUnavailable && sortedGroups.unavailable.length > 0 && (
                    <>
                      <div className="px-4 py-1.5 sm:px-5 bg-slate-100/60 dark:bg-slate-900 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {th('multiModal.unavailableSectionLabel', {
                          count: sortedGroups.unavailable.length,
                        })}
                      </div>
                      {sortedGroups.unavailable.map((member) =>
                        renderMemberRow(member, 'unavailable')
                      )}
                    </>
                  )}
                </>
              )}
            </div>

            {/* Sticky Bottom Summary & Confirm */}
            <div className="px-4 py-3.5 sm:px-5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 space-y-3 shrink-0">
              {submitError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{submitError}</span>
                </div>
              )}

              {exceedsQardHasanRemaining && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    {th('multiModal.exceedsQardHasanRemaining', {
                      excess: formatMoney(round2(selectedTotal - qardHasanRemaining), ccy),
                    })}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 text-xs">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {th('multiModal.neededLabel')}
                  </div>
                  <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                    {formatMoney(qardHasanRemaining, ccy)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {th('multiModal.selectedLabel', { count: selectedEntries.length })}
                  </div>
                  <div
                    className={`font-mono text-sm font-bold tabular-nums ${
                      exceedsQardHasanRemaining
                        ? 'text-rose-600 dark:text-rose-400'
                        : selectedTotal > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {formatMoney(selectedTotal, ccy)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {th('multiModal.afterLabel')}
                  </div>
                  <div
                    className={`font-mono text-sm font-bold tabular-nums inline-flex items-center justify-end gap-1 ${
                      isCompletePreview
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : exceedsQardHasanRemaining
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {isCompletePreview && (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {exceedsQardHasanRemaining
                        ? `+${formatMoney(round2(selectedTotal - qardHasanRemaining), ccy)}`
                        : formatMoney(Math.max(0, remainingAfterSelection), ccy)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <input
                  type="text"
                  maxLength={240}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={th('multiModal.notePlaceholder')}
                  className="flex-1 min-h-[40px] sm:min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
                />

                <div className="flex items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={onClose}
                    className="min-h-[40px] sm:min-h-[38px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                  >
                    {th('assignCloseBtn')}
                  </button>
                  <button
                    type="button"
                    disabled={!canSubmit}
                    onClick={handleConfirm}
                    className="min-h-[40px] sm:min-h-[38px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>{th('multiModal.submittingBtn')}</span>
                      </>
                    ) : isCompletePreview ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {th('multiModal.confirmCompleteBtn', {
                            count: selectedEntries.length,
                          })}
                        </span>
                      </>
                    ) : (
                      <span>
                        {th('multiModal.confirmBtn', { count: selectedEntries.length })}
                      </span>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
