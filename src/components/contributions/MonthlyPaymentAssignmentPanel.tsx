'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import {
  ArrowRight,
  ArrowRightLeft,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  HandCoins,
  Info,
  Send,
} from 'lucide-react';
import type {
  Contribution,
  DashboardOverview,
  LoanRequest,
  P2pPaymentAssignment,
  PublicUser,
} from '../../types/cooperative.ts';
import { isCentralAccountConfigured } from '../../utils/centralAccount.ts';
import { formatBillingMonth, formatMoney, formatShortDate } from '../../utils/format.ts';
import { buildMemberPaymentAssignmentSummary } from '../../utils/paymentAssignmentSummary.ts';
import { P2pAssignmentResponsePanel } from './P2pAssignmentResponsePanel.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

interface MonthlyPaymentAssignmentPanelProps {
  overview: DashboardOverview | null;
  contributions: Contribution[];
  loans: LoanRequest[];
  p2pAssignments: P2pPaymentAssignment[];
  user: PublicUser;
  loading: boolean;
  p2pLoading?: boolean;
  onPayP2pAssignment: (assignment: P2pPaymentAssignment) => void;
  onPayCentralSavings: (billingMonth?: string) => void;
  onPayCentralInstallment: () => void;
  onOpenSavingsTab: () => void;
  onRefresh: () => Promise<void>;
}

async function copyTextSafely(value: string): Promise<boolean> {
  if (!value) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* fallback below */
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function MonthlyPaymentAssignmentPanel({
  overview,
  contributions,
  loans,
  p2pAssignments,
  user,
  loading,
  p2pLoading = false,
  onPayP2pAssignment,
  onPayCentralSavings,
  onPayCentralInstallment,
  onOpenSavingsTab,
  onRefresh,
}: MonthlyPaymentAssignmentPanelProps) {
  const t = useTranslations('MyAmanah.paymentAssignment');
  const tContrib = useTranslations('Contributions');
  const toast = useToast();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const ccy = overview?.config.currency || 'BDT';
  const centralAccount = overview?.config.centralAccount;
  const centralConfigured = isCentralAccountConfigured(centralAccount);

  const summary = useMemo(
    () =>
      buildMemberPaymentAssignmentSummary({
        user,
        config: overview?.config || null,
        contributions,
        loans,
        p2pAssignments,
      }),
    [user, overview?.config, contributions, loans, p2pAssignments]
  );

  async function handleCopy(text: string, key: string, toastTitle: string) {
    if (!text) return;
    await copyTextSafely(text);
    setCopiedKey(key);
    toast.success(toastTitle, text);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2200);
  }

  if ((loading && !overview) || (p2pLoading && p2pAssignments.length === 0 && !overview)) {
    return (
      <div className="space-y-4 sm:space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="bg-white/90 dark:bg-[#021923]/90 border border-slate-200/80 dark:border-[#123342]/85 rounded-xl sm:rounded-2xl p-4 space-y-2"
            >
              <Skeleton width="55%" height={12} />
              <Skeleton width="70%" height={26} />
              <Skeleton width="65%" height={12} />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5">
          <div className="xl:col-span-7">
            <Skeleton height={260} borderRadius={16} />
          </div>
          <div className="xl:col-span-5">
            <Skeleton height={260} borderRadius={16} />
          </div>
        </div>
      </div>
    );
  }

  const nextDeadlineLabel = overview?.personal.nextContributionDeadline
    ? formatShortDate(overview.personal.nextContributionDeadline)
    : '—';

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Monthly Payment Standing KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="amanah-card-emerald border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-xl sm:rounded-2xl p-3.5 sm:p-4 transition-all duration-200">
          <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium text-emerald-700 dark:text-emerald-400">
            <span className="truncate">{t('kpiAssignedP2pTitle')}</span>
            <ArrowRightLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {formatMoney(summary.totalOpenP2pAssignedAmount, ccy)}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-snug">
            {summary.activeAssignedP2p.length > 0
              ? t('kpiAssignedP2pSub', { count: summary.activeAssignedP2p.length })
              : t('kpiAssignedP2pEmpty')}
          </div>
        </div>

        <div
          className={`${
            summary.totalRemainingCentralPayable > 0 ? 'amanah-card-amber' : 'amanah-card-teal'
          } border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-xl sm:rounded-2xl p-3.5 sm:p-4 transition-all duration-200`}
        >
          <div
            className={`flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium ${
              summary.totalRemainingCentralPayable > 0
                ? 'text-amber-800 dark:text-amber-300'
                : 'text-teal-700 dark:text-teal-400'
            }`}
          >
            <span className="truncate">{t('kpiCentralPayableTitle')}</span>
            <Building2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          </div>
          <div
            className={`mt-1.5 text-lg sm:text-2xl font-bold font-mono tabular-nums ${
              summary.totalRemainingCentralPayable > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-teal-700 dark:text-teal-400'
            }`}
          >
            {formatMoney(summary.totalRemainingCentralPayable, ccy)}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-snug tabular-nums">
            {summary.totalRemainingCentralPayable > 0
              ? summary.remainingCentralKistiPayable > 0
                ? t('kpiCentralBreakdown', {
                    savings: formatMoney(summary.remainingCentralSavingsPayable, ccy),
                    kisti: formatMoney(summary.remainingCentralKistiPayable, ccy),
                  })
                : t('kpiCentralSavingsUnpaid', {
                    months: summary.unpaidSavingsMonthsCount || 1,
                  })
              : summary.totalOpenP2pAssignedAmount > 0
                ? t('kpiCentralCoveredByP2p')
                : t('kpiCentralAllClear')}
          </div>
        </div>

        <div className="amanah-card-sky border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-xl sm:rounded-2xl p-3.5 sm:p-4 transition-all duration-200">
          <div className="flex items-center justify-between gap-2 text-xs sm:text-[13px] font-medium text-sky-700 dark:text-sky-400">
            <span className="truncate">
              {t('kpiMonthTargetTitle', {
                month: formatBillingMonth(summary.currentBillingMonth),
              })}
            </span>
            <CalendarClock className="w-4 h-4 shrink-0" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {formatMoney(summary.currentMonthTarget, ccy)}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-snug font-mono tabular-nums">
            {t('kpiDeadlineSuffix', { date: nextDeadlineLabel })}
          </div>
        </div>
      </section>

      {/* Main Split Workspace: Accounts Committee Assignments (Left) + Central Bank Account (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* Left: Accounts Committee Payment Assignments */}
        <section className="xl:col-span-7 amanah-card-slate backdrop-blur-xl border ring-1 ring-inset ring-white/80 dark:ring-white/[0.06] rounded-xl sm:rounded-2xl overflow-hidden">
          <header className="px-4 sm:px-5 py-4 border-b border-slate-200/75 dark:border-[#123342]/85 flex flex-wrap items-start justify-between gap-2.5">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2">
                <ArrowRightLeft
                  className="w-4 h-4 text-emerald-600 dark:text-[#00ED64] shrink-0"
                  aria-hidden="true"
                />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {t('sectionTitle')}
                </h3>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {t('sectionSubtitle')}
              </p>
            </div>
            {summary.activeAssignedP2p.length > 0 && (
              <span className="text-xs font-mono font-semibold text-emerald-700 dark:text-[#00ED64] shrink-0">
                {t('activeCountLabel', { count: summary.activeAssignedP2p.length })}
              </span>
            )}
          </header>

          {summary.activeAssignedP2p.length > 0 ? (
            <div className="divide-y divide-slate-200/75 dark:divide-[#123342]/85">
              {summary.activeAssignedP2p.map(({ assignment, batchSiblingCount, batchTotalAmount }) => {
                const accountText =
                  assignment.recipientAccountFull || assignment.recipientAccountMasked || '';
                const copyKey = `assign-acct-${assignment.id}`;
                const isContribution = assignment.paymentType === 'contribution';
                const periodLabel = isContribution
                  ? Array.isArray(assignment.billingMonths) && assignment.billingMonths.length > 0
                    ? assignment.billingMonths.map(formatBillingMonth).join(', ')
                    : assignment.billingMonth
                      ? formatBillingMonth(assignment.billingMonth)
                      : formatBillingMonth(summary.currentBillingMonth)
                  : Array.isArray(assignment.installmentNumbers) &&
                      assignment.installmentNumbers.length > 0
                    ? t('installmentNumbersLabel', {
                        nums: assignment.installmentNumbers.map((n) => `#${n}`).join(', '),
                      })
                    : assignment.installmentNumber
                      ? t('installmentNumbersLabel', { nums: `#${assignment.installmentNumber}` })
                      : t('installmentTypeLabel');

                return (
                  <div key={assignment.id} className="p-4 sm:p-5 space-y-3.5">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                            {isContribution ? (
                              <CreditCard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            ) : (
                              <HandCoins className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            )}
                            <span>
                              {isContribution ? t('savingsTypeLabel') : t('installmentTypeLabel')}
                            </span>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-slate-700 dark:text-slate-200">
                            {periodLabel}
                          </span>
                          {assignment.isPartial && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-amber-700 dark:text-amber-300 font-semibold">
                                {t('partialNote')}
                              </span>
                            </>
                          )}
                          {batchSiblingCount > 1 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-sky-700 dark:text-sky-300 font-medium">
                                {t('splitP2pBatchTag', { count: batchSiblingCount })}
                              </span>
                            </>
                          )}
                        </div>

                        <div className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                          {t('sendToRecipient', {
                            name: assignment.recipientName,
                            code: assignment.recipientCode,
                          })}
                        </div>

                        {(assignment.targetApplicationId || assignment.targetLoanId) && (
                          <div className="text-xs font-mono text-sky-700 dark:text-sky-400">
                            {t('targetApplicationRef', {
                              id: assignment.targetApplicationId || assignment.targetLoanId,
                            })}
                          </div>
                        )}
                      </div>

                      <div className="sm:text-right shrink-0 space-y-1">
                        <div className="text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-[#00ED64]">
                          {formatMoney(assignment.assignedAmount, ccy)}
                        </div>
                        {assignment.dueDate && (
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {t('dueByDate', { date: formatShortDate(assignment.dueDate) })}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Recipient Bank / MFS Account Details + One-Tap Copy */}
                    <div className="rounded-xl bg-slate-50/90 dark:bg-[#01141C]/85 border border-slate-200/80 dark:border-[#123342]/85 p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="space-y-0.5 min-w-0">
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {t('recipientAccountLabel')} ·{' '}
                          <span className="font-semibold uppercase text-slate-700 dark:text-slate-200">
                            {assignment.recipientChannel || 'mfs'}
                          </span>
                          {assignment.recipientProvider ? ` · ${assignment.recipientProvider}` : ''}
                        </div>
                        <div className="font-mono text-sm font-bold text-slate-900 dark:text-white tracking-tight break-all">
                          {accountText || '—'}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {accountText && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy(accountText, copyKey, tContrib('p2pAccountCopiedTitle'))
                            }
                            className="min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#02232D] hover:bg-slate-100 dark:hover:bg-[#082B39] text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                          >
                            {copiedKey === copyKey ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-[#00ED64]" aria-hidden="true" />
                                <span>{t('copiedBtn')}</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('copyRecipientBtn')}</span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onPayP2pAssignment(assignment)}
                          className="min-h-[40px] sm:min-h-[34px] px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs active:scale-[0.98]"
                        >
                          <Send className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('payAssignmentBtn')}</span>
                        </button>
                      </div>
                    </div>

                    {assignment.note && (
                      <div className="rounded-xl border border-teal-200/75 dark:border-teal-900/60 bg-teal-50/60 dark:bg-teal-950/20 px-3 py-2.5 text-xs text-slate-700 dark:text-slate-200 leading-relaxed flex items-start gap-2">
                        <Info className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-semibold text-teal-900 dark:text-teal-300">
                            {t('committeeNoteLabel')}
                          </div>
                          <p className="whitespace-pre-line break-words">{assignment.note}</p>
                        </div>
                      </div>
                    )}

                    {/* Inline Response & Transfer Details Panel */}
                    <P2pAssignmentResponsePanel
                      assignment={assignment}
                      currency={ccy}
                      batchSiblingCount={batchSiblingCount}
                      batchTotalAmount={batchTotalAmount}
                      onSubmitted={onRefresh}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-5 sm:p-6 space-y-4">
              <div className="rounded-xl border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/25 p-4 sm:p-5 flex items-start gap-3">
                <span className="w-9 h-9 rounded-lg bg-white dark:bg-[#02232D] border border-teal-200/80 dark:border-teal-800/70 flex items-center justify-center shrink-0">
                  <Building2
                    className="w-4 h-4 text-teal-700 dark:text-teal-300"
                    aria-hidden="true"
                  />
                </span>
                <div className="space-y-1.5 min-w-0">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {t('noP2pTitle')}
                  </h4>
                  <p className="text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    {t('noP2pMessage')}
                  </p>
                </div>
              </div>

              {summary.totalRemainingCentralPayable > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 pt-1">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                    <span>
                      {t('dueForCentralSummary', {
                        amount: formatMoney(summary.totalRemainingCentralPayable, ccy),
                        month: formatBillingMonth(summary.currentBillingMonth),
                      })}
                    </span>
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Already-submitted P2P awaiting borrower acknowledgement */}
          {summary.submittedInFlightP2p.length > 0 && (
            <div className="px-4 sm:px-5 py-3.5 border-t border-slate-200/75 dark:border-[#123342]/85 bg-sky-50/55 dark:bg-sky-950/20 space-y-2">
              <div className="text-xs font-semibold text-sky-900 dark:text-sky-200 inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                <span>
                  {t('submittedInFlightHeading', { count: summary.submittedInFlightP2p.length })}
                </span>
              </div>
              <div className="space-y-1.5">
                {summary.submittedInFlightP2p.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300"
                  >
                    <span className="truncate">
                      {item.recipientName} ({item.recipientCode}) ·{' '}
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {formatMoney(item.assignedAmount, ccy)}
                      </span>
                    </span>
                    <span className="text-sky-700 dark:text-sky-400 font-medium">
                      {t('awaitingRecipientAck')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Right: Central Bank Account Details + One-Tap Copy + Direct Payment CTAs */}
        <section className="xl:col-span-5 amanah-card-emerald backdrop-blur-xl border ring-1 ring-inset ring-white/80 dark:ring-white/[0.06] rounded-xl sm:rounded-2xl overflow-hidden">
          <header className="px-4 sm:px-5 py-4 border-b border-emerald-200/70 dark:border-[#123342]/85 flex items-start justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2">
                <Building2
                  className="w-4 h-4 text-emerald-700 dark:text-[#00ED64] shrink-0"
                  aria-hidden="true"
                />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {t('centralAccountTitle')}
                </h3>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {summary.hasNoActiveP2pAssignments
                  ? t('centralAccountSubtitlePrimary')
                  : summary.remainingCentralSavingsPayable > 0 ||
                      summary.remainingCentralKistiPayable > 0
                    ? t('centralAccountSubtitleRemainder')
                    : t('centralAccountSubtitleReference')}
              </p>
            </div>
          </header>

          <div className="p-4 sm:p-5 space-y-4">
            {centralConfigured && centralAccount ? (
              <>
                {/* Prominent Bank Account Number Bar with One-Tap Copy */}
                {centralAccount.accountNumber && (
                  <div className="rounded-xl bg-white/95 dark:bg-[#01141C]/90 border border-emerald-200/90 dark:border-[#12453A] p-3.5 sm:p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {tContrib('centralAccountNumberLabel')}
                      </span>
                      <span className="text-xs font-semibold uppercase font-mono text-emerald-700 dark:text-[#00ED64]">
                        {(centralAccount.channel || 'bank').toUpperCase()}
                        {centralAccount.bankOrProvider
                          ? ` · ${centralAccount.bankOrProvider}`
                          : ''}
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="font-mono text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white break-all select-all">
                        {centralAccount.accountNumber}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(
                            centralAccount.accountNumber || '',
                            'central-bank-account-number',
                            tContrib('centralAccountCopiedTitle')
                          )
                        }
                        className="min-h-[42px] sm:min-h-[36px] px-3.5 py-2 sm:py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0 shadow-xs active:scale-[0.98]"
                      >
                        {copiedKey === 'central-bank-account-number' ? (
                          <>
                            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{t('copiedBtn')}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{t('copyCentralNumberBtn')}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {/* Bank Metadata Table */}
                <dl className="divide-y divide-slate-200/70 dark:divide-[#123342]/80 text-[13px]">
                  {centralAccount.bankOrProvider && (
                    <div className="py-2 flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                        {t('bankProviderLabel')}
                      </dt>
                      <dd className="font-semibold text-slate-900 dark:text-white text-right">
                        {centralAccount.bankOrProvider}
                      </dd>
                    </div>
                  )}
                  {centralAccount.accountName && (
                    <div className="py-2 flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                        {tContrib('centralAccountNameLabel')}
                      </dt>
                      <dd className="font-semibold text-slate-900 dark:text-white text-right">
                        {centralAccount.accountName}
                      </dd>
                    </div>
                  )}
                  {centralAccount.branch && (
                    <div className="py-2 flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                        {tContrib('centralAccountBranchLabel')}
                      </dt>
                      <dd className="font-mono text-slate-800 dark:text-slate-200 text-right">
                        {centralAccount.branch}
                      </dd>
                    </div>
                  )}
                  {centralAccount.routingNumber && (
                    <div className="py-2 flex items-start justify-between gap-3">
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                        {tContrib('centralAccountRoutingLabel')}
                      </dt>
                      <dd className="font-mono font-semibold text-slate-800 dark:text-slate-200 text-right flex items-center gap-2">
                        <span>{centralAccount.routingNumber}</span>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopy(
                              centralAccount.routingNumber || '',
                              'central-routing-number',
                              t('routingCopiedTitle')
                            )
                          }
                          aria-label={t('copyRoutingAria')}
                          className="p-1 rounded-md text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60 cursor-pointer"
                        >
                          {copiedKey === 'central-routing-number' ? (
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </dd>
                    </div>
                  )}
                </dl>

                {centralAccount.instructions && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed p-3 rounded-xl bg-white/75 dark:bg-[#01141C]/65 border border-slate-200/70 dark:border-[#123342]/80">
                    {centralAccount.instructions}
                  </p>
                )}
              </>
            ) : (
              <div className="p-4 rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/75 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <div className="font-semibold">{tContrib('centralAccountNotSet')}</div>
                <p className="opacity-90 leading-relaxed">{tContrib('centralAccountNotSetHint')}</p>
              </div>
            )}

            {/* Relevant Payment Logic Notice & Direct Submission Actions */}
            {summary.openAssignedSavingsP2p > 0 && summary.remainingCentralSavingsPayable <= 0 && (
              <p className="text-xs text-teal-800 dark:text-teal-300 leading-relaxed">
                {t('p2pReservedNotice', {
                  amount: formatMoney(summary.openAssignedSavingsP2p, ccy),
                })}
              </p>
            )}

            {summary.openAssignedSavingsP2p > 0 && summary.remainingCentralSavingsPayable > 0 && (
              <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                {t('partialP2pRemainderNotice', {
                  p2p: formatMoney(summary.openAssignedSavingsP2p, ccy),
                  central: formatMoney(summary.remainingCentralSavingsPayable, ccy),
                })}
              </p>
            )}

            {summary.unpaidSavingsMonthsCount > 1 &&
              summary.remainingCentralSavingsPayable > 0 &&
              summary.openAssignedSavingsP2p === 0 && (
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('singleOrderCentralNotice', {
                    count: summary.unpaidSavingsMonthsCount,
                  })}
                </p>
              )}

            <div className="pt-1 flex flex-col gap-2">
              {summary.remainingCentralSavingsPayable > 0 || summary.hasNoActiveP2pAssignments ? (
                <button
                  type="button"
                  onClick={() =>
                    onPayCentralSavings(
                      summary.dues?.unpaidContributionMonths[0]?.billingMonth ||
                        summary.currentBillingMonth
                    )
                  }
                  className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-[#00ED64] dark:hover:bg-[#19f473] text-white dark:text-[#001E2B] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-xs active:scale-[0.98]"
                >
                  <CreditCard className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {summary.remainingCentralSavingsPayable > 0
                      ? t('submitCentralPaymentAmountBtn', {
                          amount: formatMoney(summary.remainingCentralSavingsPayable, ccy),
                        })
                      : t('submitCentralPaymentBtn')}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenSavingsTab}
                  className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-[#1c4b5e] bg-white/90 dark:bg-[#02232D] hover:bg-slate-50 dark:hover:bg-[#082B39] text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <span>{t('viewSavingsTabBtn')}</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </button>
              )}

              {summary.remainingCentralKistiPayable > 0 && (
                <button
                  type="button"
                  onClick={onPayCentralInstallment}
                  className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white/90 dark:bg-[#02232D] hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <HandCoins className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {t('payCentralKistiBtn', {
                      amount: formatMoney(summary.remainingCentralKistiPayable, ccy),
                      loanId: summary.activeLoanApplicationId || '',
                    })}
                  </span>
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
