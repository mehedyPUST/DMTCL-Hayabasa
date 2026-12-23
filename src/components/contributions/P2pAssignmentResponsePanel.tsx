'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CreditCard,
  MessageSquare,
  PencilLine,
  Send,
  Smartphone,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { queryKeys } from '../../lib/queryKeys.ts';
import type {
  FundConfig,
  P2pAssigneeResponseStatus,
  P2pPaymentAssignment,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import {
  BANK_PROVIDERS,
  MFS_PROVIDERS,
  formatDateTime,
  formatMoney,
} from '../../utils/format.ts';
import { ProviderSelect } from '../forms/ProviderSelect.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

interface P2pAssignmentResponsePanelProps {
  assignment: P2pPaymentAssignment;
  currency: FundConfig['currency'];
  batchSiblingCount?: number;
  batchTotalAmount?: number;
  onSubmitted?: () => Promise<void>;
}

export function P2pAssignmentResponsePanel({
  assignment,
  currency,
  batchSiblingCount = 1,
  batchTotalAmount,
  onSubmitted,
}: P2pAssignmentResponsePanelProps) {
  const t = useTranslations('Notifications.p2pResponse');
  const queryClient = useQueryClient();
  const toast = useToast();

  const hasSavedResponse = Boolean(assignment.assigneeResponseStatus);
  const canEdit = assignment.status === 'assigned';

  const [editing, setEditing] = useState(!hasSavedResponse && canEdit);
  const [responseStatus, setResponseStatus] = useState<P2pAssigneeResponseStatus>(
    assignment.assigneeResponseStatus || 'will_pay'
  );
  const [customMessage, setCustomMessage] = useState(
    assignment.assigneeResponseStatus === 'custom'
      ? assignment.assigneeResponseMessage || ''
      : ''
  );
  const [needsReassignment, setNeedsReassignment] = useState(
    Boolean(assignment.assigneeNeedsReassignment)
  );
  const [channel, setChannel] = useState<'mfs' | 'bank'>(
    assignment.assigneePaymentDetails?.channel || 'mfs'
  );
  const [providerName, setProviderName] = useState(
    assignment.assigneePaymentDetails?.providerName || MFS_PROVIDERS[0]
  );
  const [senderAccount, setSenderAccount] = useState(
    assignment.assigneePaymentDetails?.senderAccount || ''
  );
  const [referenceId, setReferenceId] = useState(
    assignment.assigneePaymentDetails?.referenceId || ''
  );
  const [plannedDate, setPlannedDate] = useState(
    assignment.assigneePaymentDetails?.plannedDate || ''
  );
  const [note, setNote] = useState(assignment.assigneePaymentDetails?.note || '');
  const [applyToBatch, setApplyToBatch] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveNeedsReassignment =
    responseStatus === 'unable_to_pay'
      ? true
      : responseStatus === 'custom'
        ? needsReassignment
        : false;

  const showPaymentDetailsForm = !effectiveNeedsReassignment;
  const paymentDetailsRequired = responseStatus === 'will_pay';
  const displayAmount =
    batchSiblingCount > 1 && applyToBatch && typeof batchTotalAmount === 'number'
      ? batchTotalAmount
      : assignment.assignedAmount;

  function handleChannelChange(next: 'mfs' | 'bank') {
    setChannel(next);
    const list: readonly string[] = next === 'mfs' ? MFS_PROVIDERS : BANK_PROVIDERS;
    if (!list.includes(providerName)) {
      setProviderName(list[0]);
    }
    setError(null);
  }

  function handleStartEdit() {
    setResponseStatus(assignment.assigneeResponseStatus || 'will_pay');
    setCustomMessage(
      assignment.assigneeResponseStatus === 'custom'
        ? assignment.assigneeResponseMessage || ''
        : ''
    );
    setNeedsReassignment(Boolean(assignment.assigneeNeedsReassignment));
    const nextChannel = assignment.assigneePaymentDetails?.channel || 'mfs';
    setChannel(nextChannel);
    const list: readonly string[] = nextChannel === 'mfs' ? MFS_PROVIDERS : BANK_PROVIDERS;
    setProviderName(assignment.assigneePaymentDetails?.providerName || list[0]);
    setSenderAccount(assignment.assigneePaymentDetails?.senderAccount || '');
    setReferenceId(assignment.assigneePaymentDetails?.referenceId || '');
    setPlannedDate(assignment.assigneePaymentDetails?.plannedDate || '');
    setNote(assignment.assigneePaymentDetails?.note || '');
    setError(null);
    setEditing(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (responseStatus === 'custom' && !customMessage.trim()) {
      setError(t('errCustomRequired'));
      return;
    }

    const trimmedAccount = senderAccount.trim();
    const trimmedRef = referenceId.trim();
    const trimmedDate = plannedDate.trim();
    const trimmedNote = note.trim();
    const hasAnyDetailInput =
      trimmedAccount.length > 0 ||
      trimmedRef.length > 0 ||
      trimmedDate.length > 0 ||
      trimmedNote.length > 0;

    let paymentDetailsPayload:
      | {
          channel: 'mfs' | 'bank';
          providerName: string;
          senderAccount: string;
          referenceId?: string;
          plannedDate?: string;
          note?: string;
        }
      | undefined;

    if (showPaymentDetailsForm && (paymentDetailsRequired || hasAnyDetailInput)) {
      if (!providerName.trim()) {
        setError(t('errProviderRequired'));
        return;
      }
      if (trimmedAccount.length < 4) {
        setError(t('errAccountRequired'));
        return;
      }
      paymentDetailsPayload = {
        channel,
        providerName: providerName.trim(),
        senderAccount: trimmedAccount,
        ...(trimmedRef ? { referenceId: trimmedRef } : {}),
        ...(trimmedDate ? { plannedDate: trimmedDate } : {}),
        ...(trimmedNote ? { note: trimmedNote } : {}),
      };
    }

    setSubmitting(true);
    try {
      await api.respondToP2pAssignment(assignment.id, {
        responseStatus,
        ...(responseStatus === 'custom' ? { message: customMessage.trim() } : {}),
        ...(responseStatus === 'custom' ? { needsReassignment } : {}),
        ...(batchSiblingCount > 1 ? { applyToBatch } : {}),
        ...(paymentDetailsPayload ? { paymentDetails: paymentDetailsPayload } : {}),
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.p2pAssignments() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.overview() }),
      ]);
      if (onSubmitted) {
        await onSubmitted();
      }
      setEditing(false);
      toast.success(
        t('successTitle'),
        effectiveNeedsReassignment
          ? t('successReassign')
          : paymentDetailsPayload
            ? t('successApplicant')
            : t('successCustom')
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errSubmitFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  const savedStatus = assignment.assigneeResponseStatus;
  const savedDetails = assignment.assigneePaymentDetails;

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="mt-3 rounded-xl border border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/45 dark:bg-emerald-950/20 p-3.5 sm:p-4 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
            <CreditCard className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>{t('panelTitle')}</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {t('panelSubtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono text-slate-700 dark:text-slate-200">
          <span className="font-semibold text-emerald-800 dark:text-emerald-300">
            {formatMoney(displayAmount, currency)}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          <span>{assignment.recipientName}</span>
          {(assignment.targetApplicationId || assignment.targetQardHasanId) && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-slate-500 dark:text-slate-400">
                {assignment.targetApplicationId || assignment.targetQardHasanId}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Saved Response Summary */}
      {hasSavedResponse && !editing && (
        <div
          className={`rounded-xl border p-3 space-y-2 ${
            assignment.assigneeNeedsReassignment
              ? 'border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/25'
              : savedStatus === 'will_pay'
                ? 'border-emerald-200 dark:border-emerald-800/70 bg-white/85 dark:bg-slate-900/70'
                : 'border-sky-200 dark:border-sky-800/70 bg-sky-50/60 dark:bg-sky-950/25'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                assignment.assigneeNeedsReassignment
                  ? 'text-rose-700 dark:text-rose-300'
                  : savedStatus === 'will_pay'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-sky-700 dark:text-sky-300'
              }`}
            >
              {assignment.assigneeNeedsReassignment ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : savedStatus === 'will_pay' ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {assignment.assigneeNeedsReassignment
                  ? t('savedBadgeUnable')
                  : savedStatus === 'will_pay'
                    ? t('savedBadgeWillPay')
                    : t('savedBadgeCustom')}
              </span>
            </span>
            {assignment.assigneeRespondedAt && (
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {formatDateTime(assignment.assigneeRespondedAt)}
              </span>
            )}
          </div>

          {assignment.assigneeResponseMessage && (
            <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
              &ldquo;{assignment.assigneeResponseMessage}&rdquo;
            </p>
          )}

          {savedDetails && (
            <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/70 space-y-1">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t('savedDetailsTitle')}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-700 dark:text-slate-200">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">{t('channelLabel')}: </span>
                  <span className="font-medium uppercase">{savedDetails.channel}</span>
                  {' · '}
                  <span className="font-medium">{savedDetails.providerName}</span>
                </div>
                <div className="font-mono">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">
                    {t('senderAccountLabel')}:{' '}
                  </span>
                  {savedDetails.senderAccount}
                </div>
                {savedDetails.referenceId && (
                  <div className="font-mono">
                    <span className="text-slate-500 dark:text-slate-400 font-sans">
                      {t('refShort')}:{' '}
                    </span>
                    {savedDetails.referenceId}
                  </div>
                )}
                {savedDetails.plannedDate && (
                  <div className="font-mono">
                    <span className="text-slate-500 dark:text-slate-400 font-sans">
                      {t('plannedDateShort')}:{' '}
                    </span>
                    {savedDetails.plannedDate}
                  </div>
                )}
                {savedDetails.note && (
                  <div className="sm:col-span-2 text-slate-600 dark:text-slate-300">
                    {savedDetails.note}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {assignment.assigneeNeedsReassignment
                ? t('reassignmentSentNote')
                : savedDetails
                  ? t('applicantNotifiedNote')
                  : null}
            </span>
            {canEdit && (
              <button
                type="button"
                onClick={handleStartEdit}
                className="min-h-[36px] sm:min-h-0 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <PencilLine className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('updateBtn')}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {!canEdit && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {t('lockedNote', { status: assignment.status })}
        </p>
      )}

      {/* Interactive Response Form */}
      {canEdit && editing && (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="space-y-2">
            {(
              [
                {
                  id: 'will_pay' as const,
                  label: t('optionWillPay'),
                  accent:
                    'border-emerald-400 dark:border-emerald-600 bg-emerald-50/90 dark:bg-emerald-950/40',
                },
                {
                  id: 'unable_to_pay' as const,
                  label: t('optionUnable'),
                  accent:
                    'border-rose-400 dark:border-rose-600 bg-rose-50/90 dark:bg-rose-950/35',
                },
                {
                  id: 'custom' as const,
                  label: t('optionCustom'),
                  accent:
                    'border-sky-400 dark:border-sky-600 bg-sky-50/90 dark:bg-sky-950/35',
                },
              ]
            ).map((opt) => {
              const selected = responseStatus === opt.id;
              return (
                <label
                  key={opt.id}
                  className={`min-h-[44px] flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
                    selected
                      ? opt.accent
                      : 'border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/80 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <input
                    type="radio"
                    name={`p2p-response-${assignment.id}`}
                    checked={selected}
                    onChange={() => {
                      setResponseStatus(opt.id);
                      setError(null);
                    }}
                    className="mt-0.5 w-4 h-4 accent-emerald-600 shrink-0"
                  />
                  <span className="font-medium text-slate-800 dark:text-slate-100 leading-relaxed">
                    {opt.label}
                  </span>
                </label>
              );
            })}
          </div>

          {responseStatus === 'custom' && (
            <div className="space-y-2">
              <textarea
                rows={3}
                maxLength={500}
                value={customMessage}
                onChange={(e) => setCustomMessage(e.target.value)}
                placeholder={t('customPlaceholder')}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500/30"
              />
              <label className="min-h-[40px] sm:min-h-0 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={needsReassignment}
                  onChange={(e) => setNeedsReassignment(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 accent-rose-600 shrink-0"
                />
                <span>{t('requestReassignCheckbox')}</span>
              </label>
            </div>
          )}

          {effectiveNeedsReassignment && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/90 dark:bg-rose-950/35 px-3 py-2.5 flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{t('unableAlert')}</span>
            </div>
          )}

          {showPaymentDetailsForm && (
            <div className="rounded-xl border border-slate-200/85 dark:border-slate-700/85 bg-white/90 dark:bg-slate-900/75 p-3 space-y-2.5">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                {paymentDetailsRequired
                  ? t('paymentDetailsHeading')
                  : t('paymentDetailsOptionalHeading')}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    {t('channelLabel')}
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleChannelChange('mfs')}
                      className={`min-h-[40px] sm:min-h-0 px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        channel === 'mfs'
                          ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Smartphone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{t('channelMfs')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChannelChange('bank')}
                      className={`min-h-[40px] sm:min-h-0 px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        channel === 'bank'
                          ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Banknote className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{t('channelBank')}</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`p2p-provider-${assignment.id}`}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    {t('providerLabel')}
                  </label>
                  <ProviderSelect
                    id={`p2p-provider-${assignment.id}`}
                    options={channel === 'mfs' ? MFS_PROVIDERS : BANK_PROVIDERS}
                    value={providerName}
                    onChange={setProviderName}
                    compact
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`p2p-sender-${assignment.id}`}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    {t('senderAccountLabel')}
                  </label>
                  <input
                    id={`p2p-sender-${assignment.id}`}
                    type="text"
                    maxLength={64}
                    required={paymentDetailsRequired}
                    value={senderAccount}
                    onChange={(e) => setSenderAccount(e.target.value)}
                    placeholder={t('senderAccountPlaceholder')}
                    className="w-full min-h-[40px] sm:min-h-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`p2p-ref-${assignment.id}`}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    {t('referenceLabel')}
                  </label>
                  <input
                    id={`p2p-ref-${assignment.id}`}
                    type="text"
                    maxLength={80}
                    value={referenceId}
                    onChange={(e) => setReferenceId(e.target.value)}
                    placeholder={t('referencePlaceholder')}
                    className="w-full min-h-[40px] sm:min-h-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`p2p-date-${assignment.id}`}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    {t('plannedDateLabel')}
                  </label>
                  <input
                    id={`p2p-date-${assignment.id}`}
                    type="date"
                    value={plannedDate}
                    onChange={(e) => setPlannedDate(e.target.value)}
                    className="w-full min-h-[40px] sm:min-h-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`p2p-note-${assignment.id}`}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    {t('noteLabel')}
                  </label>
                  <input
                    id={`p2p-note-${assignment.id}`}
                    type="text"
                    maxLength={300}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={t('notePlaceholder')}
                    className="w-full min-h-[40px] sm:min-h-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                  />
                </div>
              </div>
            </div>
          )}

          {batchSiblingCount > 1 && (
            <label className="min-h-[38px] sm:min-h-0 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={applyToBatch}
                onChange={(e) => setApplyToBatch(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 accent-emerald-600 shrink-0"
              />
              <span>{t('applyToBatchLabel')}</span>
            </label>
          )}

          {error && (
            <p role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-300">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={submitting}
              className={`min-h-[42px] sm:min-h-0 px-3.5 py-2 rounded-xl text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors ${
                effectiveNeedsReassignment
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500'
              }`}
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{submitting ? t('savingBtn') : t('submitBtn')}</span>
            </button>
            {hasSavedResponse && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setEditing(false);
                  setError(null);
                }}
                className="min-h-[42px] sm:min-h-0 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors"
              >
                {t('cancelEditBtn')}
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
