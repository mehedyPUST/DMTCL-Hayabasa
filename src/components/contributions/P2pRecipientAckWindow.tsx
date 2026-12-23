'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  Landmark,
  Smartphone,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { FundConfig } from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import {
  formatBillingMonth,
  formatDateTime,
  formatMoney,
  formatShortDate,
  isPdfFileUrl,
} from '../../utils/format.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';
import type { IncomingP2pAckItem } from '../../utils/p2pAckItems.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';
import { useToast } from '../layout/ToastProvider.tsx';

interface P2pRecipientAckDashboardCardProps {
  items: ReadonlyArray<IncomingP2pAckItem>;
  pendingCount: number;
  currency: FundConfig['currency'];
  compact?: boolean;
  onOpenWindow: (focusedKey?: string) => void;
  onNavigateContributions?: () => void;
  onNavigateLoans?: () => void;
}

export function P2pRecipientAckDashboardCard({
  items,
  pendingCount,
  currency,
  compact = false,
  onOpenWindow,
  onNavigateContributions,
  onNavigateLoans,
}: P2pRecipientAckDashboardCardProps) {
  const t = useTranslations('Dashboard.p2pAckWindow');
  const effectiveCount = items.length > 0 ? items.length : pendingCount;
  if (effectiveCount <= 0) return null;

  const totalAmount = items.reduce((sum, item) => sum + item.amount, 0);
  const previewItems = items.slice(0, compact ? 2 : 3);
  const extraCount = Math.max(0, items.length - previewItems.length);

  return (
    <section
      aria-label={t('cardTitle', { count: effectiveCount })}
      className={`border border-sky-200/90 dark:border-sky-800/70 bg-gradient-to-br from-sky-100/70 via-sky-50/60 to-white/95 dark:from-sky-950/55 dark:via-[#02232D] dark:to-sky-950/25 backdrop-blur-md ring-1 ring-inset ring-white/80 dark:ring-white/5 shadow-sm ${
        compact ? 'rounded-2xl p-3.5 space-y-3' : 'rounded-xl sm:rounded-2xl p-4 sm:p-5 space-y-3.5'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-sky-600/15 dark:bg-sky-400/15 border border-sky-300/60 dark:border-sky-500/30 flex items-center justify-center shrink-0">
            <ArrowRightLeft
              className="w-4 h-4 text-sky-700 dark:text-sky-300"
              aria-hidden="true"
            />
          </span>
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[13px] sm:text-sm font-semibold text-sky-950 dark:text-sky-100">
                {t('cardTitle', { count: effectiveCount })}
              </h3>
              {totalAmount > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-emerald-100/90 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 font-mono text-xs font-semibold tabular-nums">
                  {formatMoney(totalAmount, currency)}
                </span>
              )}
            </div>
            <p className="text-xs text-sky-800 dark:text-sky-300 leading-relaxed">
              {t('cardDesc')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {items.length > 0 ? (
            <button
              type="button"
              onClick={() => onOpenWindow(items[0]?.key)}
              className="min-h-[40px] sm:min-h-0 px-3.5 py-2 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs cursor-pointer active:scale-[0.98] transition-all whitespace-nowrap"
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('openWindowBtn')}</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          ) : (
            <>
              {onNavigateContributions && (
                <button
                  type="button"
                  onClick={onNavigateContributions}
                  className="min-h-[40px] sm:min-h-0 px-3 py-2 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-medium cursor-pointer"
                >
                  {t('checkContributionsBtn')}
                </button>
              )}
              {onNavigateLoans && (
                <button
                  type="button"
                  onClick={onNavigateLoans}
                  className="min-h-[40px] sm:min-h-0 px-3 py-2 rounded-xl border border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-200 text-xs font-medium cursor-pointer"
                >
                  {t('checkLoansBtn')}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {previewItems.length > 0 && (
        <div className="divide-y divide-sky-200/70 dark:divide-sky-900/50 rounded-xl border border-sky-200/70 dark:border-sky-800/50 bg-white/85 dark:bg-[#001E2B]/80 overflow-hidden">
          {previewItems.map((item) => (
            <div
              key={item.key}
              className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                  <span className="truncate">
                    {item.payerName} ({item.payerCode})
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                    ·
                  </span>
                  <span className="font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {formatMoney(item.amount, currency)}
                  </span>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                    ·
                  </span>
                  <span className="text-sky-700 dark:text-sky-300 font-medium">
                    {item.kind === 'contribution'
                      ? item.billingMonths && item.billingMonths.length > 1
                        ? t('typeContributionMultiShort', {
                            months: item.billingMonths.map(formatBillingMonth).join(', '),
                          })
                        : t('typeContributionShort', {
                            month: item.billingMonth
                              ? formatBillingMonth(item.billingMonth)
                              : '—',
                          })
                      : item.installmentNumbers && item.installmentNumbers.length > 1
                        ? t('typeInstallmentMultiShort', {
                            nums: item.installmentNumbers.map((n) => `#${n}`).join(', '),
                          })
                        : t('typeInstallmentShort', {
                            num: item.installmentNumber ?? 1,
                          })}
                  </span>
                  {item.isPartial && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                      {t('partialTag')}
                    </span>
                  )}
                </div>
                <div className="font-mono text-slate-500 dark:text-slate-400 truncate">
                  {item.channel.toUpperCase()} · {item.providerName} · Tx #{item.txNo}
                  {item.targetApplicationId ? ` · ${item.targetApplicationId}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenWindow(item.key)}
                className="self-start sm:self-center min-h-[36px] px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-700 hover:text-white font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('reviewAndAckBtn')}</span>
              </button>
            </div>
          ))}
          {extraCount > 0 && (
            <button
              type="button"
              onClick={() => onOpenWindow()}
              className="w-full px-3 py-2 text-center text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-50/80 dark:hover:bg-sky-950/40 cursor-pointer"
            >
              {t('morePendingItemsBtn', { count: extraCount })}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

interface P2pRecipientAckModalProps {
  open: boolean;
  items: ReadonlyArray<IncomingP2pAckItem>;
  focusedItemKey?: string | null;
  currency: FundConfig['currency'];
  onDismiss: (keys: string[]) => void;
  onRefresh: () => Promise<void>;
}

export function P2pRecipientAckModal({
  open,
  items,
  focusedItemKey,
  currency,
  onDismiss,
  onRefresh,
}: P2pRecipientAckModalProps) {
  const t = useTranslations('Dashboard.p2pAckWindow');
  const toast = useToast();

  const [mounted, setMounted] = useState(false);
  const [activeAction, setActiveAction] = useState<{
    key: string;
    mode: 'acknowledge' | 'dispute';
  } | null>(null);
  const [noteText, setNoteText] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const modalTokenRef = useRef<symbol | null>(null);
  if (!modalTokenRef.current) {
    modalTokenRef.current = Symbol('P2pRecipientAckModal');
  }

  useEffect(() => {
    setMounted(true);
  }, []);

  const visible = open && items.length > 0;
  useBodyScrollLock(visible);

  const orderedItems = useMemo(() => {
    if (!focusedItemKey) return [...items];
    const focused = items.find((i) => i.key === focusedItemKey);
    if (!focused) return [...items];
    return [focused, ...items.filter((i) => i.key !== focusedItemKey)];
  }, [items, focusedItemKey]);

  useEffect(() => {
    if (!visible) return;
    const token = modalTokenRef.current!;
    const unregister = registerTopModal(token);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyKey && isTopModal(token)) {
        onDismiss(items.map((i) => i.key));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      unregister();
      window.removeEventListener('keydown', onKey);
    };
  }, [visible, busyKey, items, onDismiss]);

  useEffect(() => {
    if (!visible) {
      setActiveAction(null);
      setNoteText('');
      setLocalError(null);
    }
  }, [visible]);

  useEffect(() => {
    if (activeAction && !items.some((i) => i.key === activeAction.key)) {
      setActiveAction(null);
      setNoteText('');
      setLocalError(null);
    }
  }, [items, activeAction]);

  if (!mounted || !visible) return null;

  const totalAmount = items.reduce((sum, item) => sum + item.amount, 0);

  async function submitDecision(
    item: IncomingP2pAckItem,
    decision: 'acknowledge' | 'dispute'
  ) {
    if (busyKey) return;
    const trimmedNote = noteText.trim();
    if (decision === 'dispute' && trimmedNote.length < 4) {
      setLocalError(t('disputeReasonRequired'));
      return;
    }

    setLocalError(null);
    setBusyKey(item.key);
    try {
      if (item.kind === 'contribution' && item.contributionId) {
        await api.acknowledgeP2pContribution(
          item.contributionId,
          decision,
          trimmedNote || undefined
        );
      } else if (
        item.kind === 'installment' &&
        item.loanId &&
        typeof item.installmentNumber === 'number'
      ) {
        await api.acknowledgeP2pInstallment(
          item.loanId,
          item.installmentNumber,
          decision,
          trimmedNote || undefined,
          item.submissionId
        );
      } else {
        throw new Error(t('invalidItemError'));
      }

      setActiveAction(null);
      setNoteText('');
      await onRefresh();

      if (decision === 'acknowledge') {
        toast.success(
          t('ackSuccessTitle'),
          t('ackSuccessDesc', {
            payer: item.payerName,
            amount: formatMoney(item.amount, currency),
          })
        );
      } else {
        toast.warning(
          t('disputeSuccessTitle'),
          t('disputeSuccessDesc', {
            payer: item.payerName,
            amount: formatMoney(item.amount, currency),
          })
        );
      }
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : t('actionFailedFallback')
      );
    } finally {
      setBusyKey(null);
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center pt-[env(safe-area-inset-top)] sm:p-4 bg-slate-950/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="p2p-recipient-ack-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busyKey) {
          onDismiss(items.map((i) => i.key));
        }
      }}
    >
      <div className="w-full sm:max-w-2xl max-h-[min(92dvh,calc(100dvh-env(safe-area-inset-top)-0.5rem))] flex flex-col rounded-t-2xl sm:rounded-2xl border border-sky-200/90 dark:border-sky-800/70 bg-white dark:bg-[#021923] shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-sky-100/65 via-sky-50/50 to-white dark:from-sky-950/50 dark:via-[#021923] dark:to-sky-950/20 shrink-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-sky-700 text-white flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
              <ArrowRightLeft className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="p2p-recipient-ack-modal-title"
                  className="text-sm sm:text-base font-bold text-slate-900 dark:text-white"
                >
                  {t('modalTitle', { count: items.length })}
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-900/45 text-emerald-800 dark:text-emerald-300 font-mono text-xs font-semibold tabular-nums">
                  {formatMoney(totalAmount, currency)}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {t('modalSubtitle')}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={Boolean(busyKey)}
            onClick={() => onDismiss(items.map((i) => i.key))}
            aria-label={t('closeWindowAria')}
            className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
          {localError && (
            <div
              role="alert"
              className="p-3 rounded-xl border border-rose-200 dark:border-rose-800/75 bg-rose-50 dark:bg-rose-950/35 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{localError}</span>
            </div>
          )}

          {orderedItems.map((item) => {
            const isActionSelected = activeAction?.key === item.key;
            const actionMode = isActionSelected ? activeAction.mode : null;
            const safeReceiptUrl = toSafeHref(item.receiptPhotoUrl);
            const receiptIsPdf = Boolean(
              item.receiptPhotoUrl && isPdfFileUrl(item.receiptPhotoUrl)
            );
            const isBusy = busyKey === item.key;

            return (
              <article
                key={item.key}
                className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-900/60 p-3.5 sm:p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-200 text-xs font-semibold">
                        {item.kind === 'contribution'
                          ? item.billingMonths && item.billingMonths.length > 1
                            ? t('typeContributionMultiBadge', {
                                months: item.billingMonths.map(formatBillingMonth).join(', '),
                              })
                            : t('typeContributionBadge', {
                                month: item.billingMonth
                                  ? formatBillingMonth(item.billingMonth)
                                  : '—',
                              })
                          : item.installmentNumbers && item.installmentNumbers.length > 1
                            ? t('typeInstallmentMultiBadge', {
                                nums: item.installmentNumbers.map((n) => `#${n}`).join(', '),
                              })
                            : t('typeInstallmentBadge', {
                                num: item.installmentNumber ?? 1,
                              })}
                      </span>
                      {item.isPartial && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-900/45 text-amber-800 dark:text-amber-300 text-xs font-semibold">
                          {t('partialTag')}
                        </span>
                      )}
                      {item.targetApplicationId && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-xs">
                          {item.targetApplicationId}
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {item.payerName}{' '}
                      <span className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400">
                        ({item.payerCode})
                      </span>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="font-mono text-base sm:text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatMoney(item.amount, currency)}
                    </div>
                    {item.submittedAt && (
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {formatDateTime(item.submittedAt)}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-xl bg-white/95 dark:bg-slate-950/75 border border-slate-200/75 dark:border-slate-800 p-3 text-xs">
                  <div className="space-y-0.5">
                    <span className="text-slate-500 dark:text-slate-400 block">
                      {t('channelProviderLabel')}
                    </span>
                    <span className="font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
                      {item.channel === 'bank' ? (
                        <Landmark className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                      ) : (
                        <Smartphone className="w-3.5 h-3.5 text-teal-600 shrink-0" aria-hidden="true" />
                      )}
                      <span>
                        {item.channel.toUpperCase()} · {item.providerName}
                      </span>
                    </span>
                  </div>

                  <div className="space-y-0.5">
                    <span className="text-slate-500 dark:text-slate-400 block">
                      {t('txNumberLabel')}
                    </span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white break-all">
                      {item.txNo}
                    </span>
                  </div>

                  {item.senderAccount && (
                    <div className="space-y-0.5">
                      <span className="text-slate-500 dark:text-slate-400 block">
                        {t('senderAccountLabel')}
                      </span>
                      <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                        {item.senderAccount}
                      </span>
                    </div>
                  )}

                  {item.kind === 'installment' && item.dueDate && (
                    <div className="space-y-0.5">
                      <span className="text-slate-500 dark:text-slate-400 block">
                        {t('installmentDueLabel')}
                      </span>
                      <span className="font-mono text-slate-800 dark:text-slate-200">
                        {formatShortDate(item.dueDate)}
                      </span>
                    </div>
                  )}

                  {item.notes && (
                    <div className="sm:col-span-2 space-y-0.5">
                      <span className="text-slate-500 dark:text-slate-400 block">
                        {t('payerNoteLabel')}
                      </span>
                      <span className="text-slate-700 dark:text-slate-300">
                        {item.notes}
                      </span>
                    </div>
                  )}

                  {safeReceiptUrl && (
                    <div className="sm:col-span-2 pt-1 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">
                        {t('receiptProofLabel')}
                      </span>
                      <a
                        href={safeReceiptUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:underline"
                      >
                        <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {receiptIsPdf ? t('viewReceiptPdf') : t('viewReceiptImage')}
                        </span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    </div>
                  )}
                </div>

                {!isActionSelected ? (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => {
                        setLocalError(null);
                        setNoteText('');
                        setActiveAction({ key: item.key, mode: 'dispute' });
                      }}
                      className="min-h-[42px] sm:min-h-0 px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-600 hover:text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('disputeBtn')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => {
                        setLocalError(null);
                        setNoteText('');
                        setActiveAction({ key: item.key, mode: 'acknowledge' });
                      }}
                      className="min-h-[42px] sm:min-h-0 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('confirmReceiptBtn')}</span>
                    </button>
                  </div>
                ) : (
                  <div
                    className={`rounded-xl border p-3 space-y-2.5 ${
                      actionMode === 'acknowledge'
                        ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {actionMode === 'acknowledge'
                        ? t('confirmStepHeading', {
                            amount: formatMoney(item.amount, currency),
                          })
                        : t('disputeStepHeading')}
                    </div>
                    <div>
                      <label
                        htmlFor={`p2p-ack-note-${item.key}`}
                        className="block text-xs text-slate-600 dark:text-slate-300 mb-1"
                      >
                        {actionMode === 'acknowledge'
                          ? t('optionalAckNoteLabel')
                          : t('disputeReasonLabel')}
                      </label>
                      <textarea
                        id={`p2p-ack-note-${item.key}`}
                        rows={2}
                        disabled={isBusy}
                        value={noteText}
                        onChange={(e) => setNoteText(e.target.value)}
                        placeholder={
                          actionMode === 'acknowledge'
                            ? t('optionalAckNotePlaceholder')
                            : t('disputeReasonPlaceholder')
                        }
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-sky-500/30 disabled:opacity-50"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setActiveAction(null);
                          setNoteText('');
                          setLocalError(null);
                        }}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        {t('cancelActionBtn')}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void submitDecision(item, actionMode!)}
                        className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                          actionMode === 'acknowledge'
                            ? 'bg-emerald-700 hover:bg-emerald-800'
                            : 'bg-rose-600 hover:bg-rose-700'
                        }`}
                      >
                        {actionMode === 'acknowledge' ? (
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {isBusy
                            ? t('submittingAction')
                            : actionMode === 'acknowledge'
                              ? t('submitConfirmBtn')
                              : t('submitDisputeBtn')}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>

        <div className="pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] sm:px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {t('footerReminder')}
          </p>
          <button
            type="button"
            disabled={Boolean(busyKey)}
            onClick={() => onDismiss(items.map((i) => i.key))}
            className="min-h-[40px] sm:min-h-0 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
          >
            {t('reviewLaterBtn')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
