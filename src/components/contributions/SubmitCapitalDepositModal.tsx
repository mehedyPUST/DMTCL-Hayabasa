'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRightLeft,
  Building2,
  Check,
  Copy,
  ExternalLink,
  FileImage,
  FileText,
  Lock,
  MessageSquare,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  FundConfig,
  MemberPrimaryBankInfo,
  P2pPaymentAssignment,
  P2pTargetQardHasanOption,
  PublicUser,
  ReceiptAiExtraction,
  SettlementChannel,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { isCentralAccountConfigured } from '../../utils/centralAccount.ts';
import {
  BANK_PROVIDERS,
  MFS_PROVIDERS,
  formatBillingMonth,
  formatMoney,
  isPdfFileUrl,
  round2,
} from '../../utils/format.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';
import { allocateSavingAmountFifo } from '../../utils/p2pDues.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';
import { ProviderSelect } from '../forms/ProviderSelect.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

export interface DepositMonthDueStat {
  billingMonth: string;
  target: number;
  settledOrPending: number;
  remainingBeforeP2p: number;
  openP2p: number;
  remainingCentralPayable: number;
}

export interface SubmitCapitalDepositModalProps {
  open: boolean;
  onClose: () => void;
  user: PublicUser;
  config: FundConfig | null;
  modalBusy: boolean;
  prefillBanner: string | null;

  // Verifier role context (system architecture)
  hasDesignatedSmsReceiver: boolean;
  smsReceiverMemberName?: string;

  // Billing period & dues
  billingMonth: string;
  maxBillingMonth?: string;
  onBillingMonthChange: (next: string) => void;
  advanceMode: boolean;
  onToggleAdvanceMode: (checked: boolean) => void;
  effectiveBillingMonths: string[];
  selectableAdvanceMonthOptions: string[];
  onToggleAdvanceMonth: (month: string) => void;
  unpaidDueMonths: DepositMonthDueStat[];
  onSelectAllUnpaidMonths: () => void;
  getMonthDueStats: (ym: string) => DepositMonthDueStat;
  selectionDueStats: {
    perMonth: DepositMonthDueStat[];
    targetSum: number;
    totalRemainingBeforeP2p: number;
    totalOpenP2p: number;
    totalRemainingCentral: number;
  };
  amount: string;
  onAmountChange: (value: string) => void;
  amountEdited: boolean;
  expectedAmountForSelection: number;
  onResetExpectedAmount: () => void;

  // Settlement channel & P2P
  settlementChannel: SettlementChannel;
  onSelectSettlementChannel: (next: SettlementChannel) => void;
  myAssignedP2pSavings: P2pPaymentAssignment[];
  activeP2pAssignment: P2pPaymentAssignment | null;
  onSelectP2pDirective: (directive: P2pPaymentAssignment) => void;
  onDetachP2pDirective: () => void;
  p2pTargets: P2pTargetQardHasanOption[];
  loadingP2pTargets: boolean;
  p2pTargetQardHasanId: string;
  onSelectP2pTargetQardHasanId: (qardHasanId: string) => void;

  // Transfer proof & receipt
  channel: 'bank' | 'mfs';
  onSelectChannel: (next: 'bank' | 'mfs') => void;
  providerName: string;
  onProviderNameChange: (next: string) => void;
  senderAccountHolder: string;
  onSenderAccountHolderChange: (next: string) => void;
  senderAccount: string;
  onSenderAccountChange: (next: string) => void;
  referenceId: string;
  onReferenceIdChange: (next: string) => void;
  notes: string;
  onNotesChange: (next: string) => void;
  receiptPhotoUrl: string;
  receiptAiResult: ReceiptAiExtraction | null;
  receiptNotice: string | null;
  scanningReceipt: boolean;
  onUploadReceipt: (file: File) => void;
  onClearReceipt: () => void;

  // Focus & submit
  senderInputRef: React.RefObject<HTMLInputElement | null>;
  onSubmit: (e: FormEvent) => void;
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

function matchBankProviderOption(rawBank: string): string {
  const needle = rawBank.trim().toLowerCase();
  if (!needle) return BANK_PROVIDERS[0];
  const exact = BANK_PROVIDERS.find((p) => p.toLowerCase() === needle);
  if (exact) return exact;
  const partial = BANK_PROVIDERS.find(
    (p) => p.toLowerCase().includes(needle) || needle.includes(p.toLowerCase())
  );
  return partial || rawBank.trim();
}

function maskPreviewAccount(value: string): string {
  const clean = value.trim();
  if (clean.length <= 4) return clean;
  return `••••${clean.slice(-4)}`;
}

export function SubmitCapitalDepositModal({
  open,
  onClose,
  user,
  config,
  modalBusy,
  prefillBanner,
  hasDesignatedSmsReceiver: _hasDesignatedSmsReceiver,
  smsReceiverMemberName,
  billingMonth,
  maxBillingMonth,
  onBillingMonthChange,
  advanceMode,
  onToggleAdvanceMode,
  effectiveBillingMonths,
  selectableAdvanceMonthOptions,
  onToggleAdvanceMonth,
  unpaidDueMonths,
  onSelectAllUnpaidMonths,
  getMonthDueStats,
  selectionDueStats,
  amount,
  onAmountChange,
  amountEdited,
  expectedAmountForSelection,
  onResetExpectedAmount,
  settlementChannel,
  onSelectSettlementChannel,
  myAssignedP2pSavings,
  activeP2pAssignment,
  onSelectP2pDirective,
  onDetachP2pDirective,
  p2pTargets,
  loadingP2pTargets,
  p2pTargetQardHasanId,
  onSelectP2pTargetQardHasanId,
  channel,
  onSelectChannel,
  providerName,
  onProviderNameChange,
  senderAccountHolder,
  onSenderAccountHolderChange,
  senderAccount,
  onSenderAccountChange,
  referenceId,
  onReferenceIdChange,
  notes,
  onNotesChange,
  receiptPhotoUrl,
  receiptAiResult,
  receiptNotice,
  scanningReceipt,
  onUploadReceipt,
  onClearReceipt,
  senderInputRef,
  onSubmit,
}: SubmitCapitalDepositModalProps) {
  const t = useTranslations('Savings');
  const tm = useTranslations('Savings.depositModal');
  const tCommon = useTranslations('Common');
  const toast = useToast();

  const ccy = config?.currency || 'BDT';
  const centralAccount = config?.centralAccount;
  const centralConfigured = isCentralAccountConfigured(centralAccount);

  const [mounted, setMounted] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [fetchedBankInfo, setFetchedBankInfo] = useState<MemberPrimaryBankInfo | null>(
    () => user.registrationDetails?.primaryBankInfo || null
  );
  const [loadingBankInfo, setLoadingBankInfo] = useState(false);
  const [useDefaultBank, setUseDefaultBank] = useState(false);
  const modalTokenRef = useRef<symbol | null>(null);
  if (!modalTokenRef.current) {
    modalTokenRef.current = Symbol('SubmitCapitalDepositModal');
  }

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) {
      setUseDefaultBank(false);
      return;
    }
    if (user.registrationDetails?.primaryBankInfo) {
      setFetchedBankInfo(user.registrationDetails.primaryBankInfo);
      return;
    }
    if (user.role === 'admin' || user.status !== 'active') return;
    let cancelled = false;
    setLoadingBankInfo(true);
    api
      .getProfile()
      .then((res) => {
        if (!cancelled) {
          setFetchedBankInfo(res.user.registrationDetails?.primaryBankInfo || null);
        }
      })
      .catch(() => {
        // Silent fallback: member can still fill bank fields manually.
      })
      .finally(() => {
        if (!cancelled) setLoadingBankInfo(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, user.id, user.role, user.status, user.registrationDetails?.primaryBankInfo]);

  const defaultBankInfo = useMemo<MemberPrimaryBankInfo | null>(() => {
    const raw = user.registrationDetails?.primaryBankInfo ?? fetchedBankInfo;
    if (!raw || (!raw.bankName?.trim() && !raw.accountNo?.trim())) return null;
    return {
      bankName: (raw.bankName || '').trim(),
      branchName: (raw.branchName || '').trim(),
      accountName: (raw.accountName || '').trim(),
      accountNo: (raw.accountNo || '').trim(),
    };
  }, [user.registrationDetails?.primaryBankInfo, fetchedBankInfo]);

  function handleToggleDefaultBank(checked: boolean) {
    setUseDefaultBank(checked);
    if (checked && defaultBankInfo) {
      if (defaultBankInfo.bankName) {
        onProviderNameChange(matchBankProviderOption(defaultBankInfo.bankName));
      }
      onSenderAccountHolderChange(defaultBankInfo.accountName || user.name || '');
      onSenderAccountChange(defaultBankInfo.accountNo || '');
    } else if (!checked) {
      onProviderNameChange(BANK_PROVIDERS[0]);
      onSenderAccountHolderChange('');
      onSenderAccountChange('');
    }
  }

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open || !modalTokenRef.current) return;
    const token = modalTokenRef.current;
    const unregister = registerTopModal(token);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      unregister();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, onClose]);

  async function handleCopy(text: string, key: string, title: string) {
    if (!text) return;
    await copyTextSafely(text);
    setCopiedKey(key);
    toast.success(title, text);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2000);
  }

  const numericAmount = round2(Number(amount) || 0);

  const selectedP2pTarget = useMemo(
    () =>
      settlementChannel === 'p2p'
        ? p2pTargets.find((item) => item.qardHasanId === p2pTargetQardHasanId) || null
        : null,
    [settlementChannel, p2pTargets, p2pTargetQardHasanId]
  );

  const fifoSplit = useMemo(() => {
    const remMap = new Map<string, number>();
    for (const m of selectionDueStats.perMonth) {
      const cap =
        settlementChannel === 'central_account' && selectionDueStats.totalOpenP2p > 0
          ? m.remainingCentralPayable
          : m.remainingBeforeP2p > 0
            ? m.remainingBeforeP2p
            : m.target;
      remMap.set(m.billingMonth, cap);
    }
    return allocateSavingAmountFifo(
      numericAmount,
      effectiveBillingMonths,
      remMap
    );
  }, [numericAmount, effectiveBillingMonths, selectionDueStats, settlementChannel]);

  const verifierLabel = useMemo(() => {
    if (settlementChannel === 'p2p') {
      return tm('verifierRecipientBorrower');
    }
    return smsReceiverMemberName
      ? tm('verifierSmsReceiver', { name: smsReceiverMemberName })
      : tm('verifierSmsReceiverGeneric');
  }, [settlementChannel, smsReceiverMemberName, tm]);

  const destinationSummary = useMemo(() => {
    if (settlementChannel === 'p2p') {
      if (activeP2pAssignment) {
        return `${activeP2pAssignment.recipientName} (${activeP2pAssignment.recipientCode})`;
      }
      if (selectedP2pTarget) {
        return `${selectedP2pTarget.borrowerName} (${selectedP2pTarget.borrowerCode})`;
      }
      return t('settlementP2pLabel');
    }
    return t('settlementCentralLabel');
  }, [settlementChannel, activeP2pAssignment, selectedP2pTarget, t]);

  const assignedMatchingDirective = useMemo(() => {
    if (activeP2pAssignment) return activeP2pAssignment;
    return (
      myAssignedP2pSavings.find((dir) => {
        const covered =
          Array.isArray(dir.billingMonths) && dir.billingMonths.length > 0
            ? dir.billingMonths
            : dir.billingMonth
              ? [dir.billingMonth]
              : [];
        return covered.some((m) => effectiveBillingMonths.includes(m));
      }) || myAssignedP2pSavings[0] || null
    );
  }, [activeP2pAssignment, myAssignedP2pSavings, effectiveBillingMonths]);

  const centralBlockedByP2p =
    settlementChannel === 'central_account' &&
    selectionDueStats.totalOpenP2p > 0 &&
    selectionDueStats.totalRemainingCentral <= 0;

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-2.5 sm:p-5 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-capital-deposit-modal-title"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs"
            aria-hidden="true"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.98, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 w-full max-w-4xl bg-white dark:bg-[#001E2B] border border-slate-200 dark:border-[#163948] rounded-2xl shadow-[0_28px_70px_-20px_rgba(15,23,42,0.35)] dark:shadow-[0_28px_70px_-20px_rgba(0,0,0,0.8)] overflow-hidden my-auto max-h-[92dvh] flex flex-col"
          >
            {/* Pinned Header */}
            <header className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-[#163948] bg-slate-50/80 dark:bg-[#01141C] flex items-start justify-between gap-4 shrink-0">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                    <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>{t('aesEnvelope')}</span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{user.memberCode}</span>
                  <span aria-hidden="true">·</span>
                  <span>{tm('stepCountMeta')}</span>
                </div>
                <h2
                  id="submit-capital-deposit-modal-title"
                  className="text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-white"
                >
                  {t('submitCapitalDeposit')}
                </h2>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label={tCommon('closeDialog')}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-[#082B39] transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </header>

            {/* Scrollable Body — Two-Column Architecture */}
            <form
              id="submit-capital-deposit-form"
              onSubmit={onSubmit}
              className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 min-h-0"
            >
              {/* Left Main Workflow Column (Steps 01 → 02 → 03) */}
              <div className="lg:col-span-7 divide-y divide-slate-200 dark:divide-[#163948]">
                {prefillBanner && (
                  <div className="px-5 sm:px-6 py-3.5 bg-amber-50/90 dark:bg-amber-950/35 text-xs sm:text-[13px] text-amber-950 dark:text-amber-100 space-y-0.5">
                    <div className="font-semibold">{t('prefilledTitle')}</div>
                    <p className="text-amber-800 dark:text-amber-200 leading-relaxed">
                      {prefillBanner}
                    </p>
                  </div>
                )}

                {/* STEP 01: Settlement Route */}
                <section className="px-5 sm:px-6 py-5 space-y-4">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {tm('step1Title')}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {tm('step1Subtitle')}
                    </p>
                  </div>

                  {/* Segmented Settlement Switcher */}
                  <div
                    role="radiogroup"
                    aria-label={t('settlementChannelLabel')}
                    className="grid grid-cols-1 sm:grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-[#01141C] rounded-xl border border-slate-200/80 dark:border-[#163948]"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={settlementChannel === 'central_account'}
                      onClick={() => onSelectSettlementChannel('central_account')}
                      className={`min-h-[44px] px-3 py-2 rounded-lg text-left transition-colors cursor-pointer flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                        settlementChannel === 'central_account'
                          ? 'bg-white dark:bg-[#082B39] text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Building2
                        className={`w-4 h-4 shrink-0 ${
                          settlementChannel === 'central_account'
                            ? 'text-emerald-700 dark:text-[#00ED64]'
                            : 'text-slate-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex flex-col">
                        <span className="text-xs font-semibold truncate">
                          {t('settlementCentralLabel')}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {tm('centralShortHint')}
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      role="radio"
                      aria-checked={settlementChannel === 'p2p'}
                      onClick={() => onSelectSettlementChannel('p2p')}
                      className={`min-h-[44px] px-3 py-2 rounded-lg text-left transition-colors cursor-pointer flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                        settlementChannel === 'p2p'
                          ? 'bg-white dark:bg-[#082B39] text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <ArrowRightLeft
                        className={`w-4 h-4 shrink-0 ${
                          settlementChannel === 'p2p'
                            ? 'text-sky-700 dark:text-sky-400'
                            : 'text-slate-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex flex-col">
                        <span className="text-xs font-semibold truncate">
                          {t('settlementP2pLabel')}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {tm('p2pShortHint')}
                        </span>
                      </span>
                    </button>
                  </div>

                  {/* Destination Details Surface */}
                  {settlementChannel === 'central_account' && (
                    <div className="space-y-3">
                      <div className="rounded-xl bg-emerald-50/60 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/60 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs font-semibold text-emerald-950 dark:text-emerald-200">
                            {t('centralAccountHeading')}
                          </div>
                          {centralConfigured && centralAccount?.accountNumber && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopy(
                                  centralAccount.accountNumber || '',
                                  'central-account',
                                  t('centralAccountCopiedTitle')
                                )
                              }
                              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white dark:bg-[#001E2B] border border-emerald-300 dark:border-emerald-800 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/60 dark:hover:bg-emerald-950/60 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                            >
                              {copiedKey === 'central-account' ? (
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>
                                {copiedKey === 'central-account'
                                  ? t('copiedShort')
                                  : t('centralAccountCopyBtn')}
                              </span>
                            </button>
                          )}
                        </div>

                        {centralConfigured && centralAccount ? (
                          <div className="space-y-2 text-xs">
                            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {(centralAccount.channel || 'bank').toUpperCase()}
                                {centralAccount.bankOrProvider
                                  ? ` · ${centralAccount.bankOrProvider}`
                                  : ''}
                              </span>
                              {centralAccount.accountName && (
                                <span className="text-slate-600 dark:text-slate-300">
                                  {centralAccount.accountName}
                                </span>
                              )}
                            </div>

                            {centralAccount.accountNumber && (
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-emerald-200/70 dark:border-emerald-900/50">
                                <span className="text-slate-600 dark:text-slate-400">
                                  {t('centralAccountNumberLabel')}
                                </span>
                                <span className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-white select-all">
                                  {centralAccount.accountNumber}
                                </span>
                              </div>
                            )}

                            {(centralAccount.branch || centralAccount.routingNumber) && (
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                                <span className="font-mono tabular-nums">
                                  {centralAccount.branch
                                    ? `${t('centralAccountBranchLabel')}: ${centralAccount.branch}`
                                    : ''}
                                  {centralAccount.branch && centralAccount.routingNumber
                                    ? ' · '
                                    : ''}
                                  {centralAccount.routingNumber
                                    ? `${t('centralAccountRoutingLabel')}: ${centralAccount.routingNumber}`
                                    : ''}
                                </span>
                                {centralAccount.routingNumber && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleCopy(
                                        centralAccount.routingNumber || '',
                                        'central-routing',
                                        tm('routingCopiedTitle')
                                      )
                                    }
                                    className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
                                  >
                                    {copiedKey === 'central-routing'
                                      ? t('copiedShort')
                                      : tm('copyRoutingBtn')}
                                  </button>
                                )}
                              </div>
                            )}

                            {centralAccount.instructions && (
                              <p className="text-xs text-slate-600 dark:text-slate-300 pt-1 whitespace-pre-line break-words leading-relaxed">
                                {centralAccount.instructions}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="text-xs text-amber-800 dark:text-amber-300 space-y-0.5">
                            <div className="font-semibold">{t('centralAccountNotSet')}</div>
                            <p className="leading-relaxed opacity-90">
                              {t('centralAccountNotSetHint')}
                            </p>
                          </div>
                        )}
                      </div>

                      {selectionDueStats.totalOpenP2p > 0 && (
                        <div
                          className={`rounded-xl p-3.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 border ${
                            centralBlockedByP2p
                              ? 'border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/35 text-amber-950 dark:text-amber-100'
                              : 'border-sky-200 dark:border-sky-900/70 bg-sky-50/75 dark:bg-sky-950/25 text-sky-950 dark:text-sky-100'
                          }`}
                        >
                          <p className="leading-relaxed">
                            {centralBlockedByP2p
                              ? t('p2pReservedMonthDesc')
                              : t('p2pPartialCentralMonthInfo', {
                                  assigned: formatMoney(selectionDueStats.totalOpenP2p, ccy),
                                  central: formatMoney(
                                    selectionDueStats.totalRemainingCentral,
                                    ccy
                                  ),
                                })}
                          </p>
                          {assignedMatchingDirective && (
                            <button
                              type="button"
                              onClick={() => onSelectP2pDirective(assignedMatchingDirective)}
                              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white dark:bg-[#001E2B] border border-current/25 text-xs font-semibold hover:bg-white/70 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {tm('switchToAssignmentBtn')}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {settlementChannel === 'p2p' && (
                    <div className="space-y-3">
                      {activeP2pAssignment ? (
                        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/55 dark:bg-emerald-950/25 p-4 space-y-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-emerald-950 dark:text-emerald-200">
                              {tm('lockedAssignmentBadge')}
                            </span>
                            <button
                              type="button"
                              onClick={onDetachP2pDirective}
                              className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:underline cursor-pointer whitespace-nowrap"
                            >
                              {t('detachDirectiveBtn')}
                            </button>
                          </div>

                          <div className="space-y-1.5 pt-2 border-t border-emerald-200/70 dark:border-emerald-900/50">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {activeP2pAssignment.recipientName} (
                                <span className="font-mono">
                                  {activeP2pAssignment.recipientCode}
                                </span>
                                )
                              </span>
                              <span className="font-mono text-sky-700 dark:text-sky-400">
                                {activeP2pAssignment.targetApplicationId ||
                                  activeP2pAssignment.targetQardHasanId}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                {(activeP2pAssignment.recipientChannel || 'mfs').toUpperCase()} ·{' '}
                                {activeP2pAssignment.recipientProvider || '—'} ·{' '}
                                <strong className="select-all">
                                  {activeP2pAssignment.recipientAccountFull ||
                                    activeP2pAssignment.recipientAccountMasked ||
                                    '—'}
                                </strong>
                              </span>
                              {(activeP2pAssignment.recipientAccountFull ||
                                activeP2pAssignment.recipientAccountMasked) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopy(
                                      activeP2pAssignment.recipientAccountFull ||
                                        activeP2pAssignment.recipientAccountMasked ||
                                        '',
                                      `directive-${activeP2pAssignment.id}`,
                                      t('p2pAccountCopiedTitle')
                                    )
                                  }
                                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white dark:bg-[#001E2B] border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                >
                                  {copiedKey === `directive-${activeP2pAssignment.id}` ? (
                                    <Check className="w-3 h-3" aria-hidden="true" />
                                  ) : (
                                    <Copy className="w-3 h-3" aria-hidden="true" />
                                  )}
                                  <span>
                                    {copiedKey === `directive-${activeP2pAssignment.id}`
                                      ? t('copiedShort')
                                      : t('copyAccountBtn')}
                                  </span>
                                </button>
                              )}
                            </div>

                            {activeP2pAssignment.note && (
                              <div className="mt-2 pt-2 border-t border-emerald-200/70 dark:border-emerald-900/50 flex items-start gap-2 text-slate-800 dark:text-slate-200">
                                <MessageSquare
                                  className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5"
                                  aria-hidden="true"
                                />
                                <p className="whitespace-pre-line break-words leading-relaxed">
                                  <span className="font-semibold text-emerald-900 dark:text-emerald-300">
                                    {t('committeeNoteLabel')}:
                                  </span>{' '}
                                  {activeP2pAssignment.note}
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <>
                          {myAssignedP2pSavings.length > 0 && (
                            <div className="space-y-2">
                              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                                {tm('selectOneAssignmentHint')}
                              </p>
                              <div className="divide-y divide-slate-200 dark:divide-[#163948] border border-slate-200 dark:border-[#163948] rounded-xl overflow-hidden bg-slate-50/60 dark:bg-[#01141C]/60">
                                {myAssignedP2pSavings.map((dir) => (
                                  <button
                                    key={dir.id}
                                    type="button"
                                    onClick={() => onSelectP2pDirective(dir)}
                                    className="w-full px-3.5 py-3 text-left hover:bg-emerald-50/70 dark:hover:bg-emerald-950/25 transition-colors cursor-pointer flex items-center justify-between gap-3"
                                  >
                                    <div className="min-w-0 space-y-0.5">
                                      <div className="text-xs font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                                        <span>
                                          {dir.recipientName} ({dir.recipientCode})
                                        </span>
                                        {dir.isPartial && (
                                          <span className="font-normal text-amber-700 dark:text-amber-400">
                                            · {t('partialBadge')}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                        {(dir.recipientChannel || 'mfs').toUpperCase()} ·{' '}
                                        {dir.recipientProvider || '—'} ·{' '}
                                        {dir.billingMonths && dir.billingMonths.length > 1
                                          ? dir.billingMonths.map(formatBillingMonth).join(', ')
                                          : dir.billingMonth
                                            ? formatBillingMonth(dir.billingMonth)
                                            : '—'}
                                      </div>
                                      {dir.note && (
                                        <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                                          {t('committeeNoteLabel')}: {dir.note}
                                        </p>
                                      )}
                                    </div>
                                    <span className="font-mono tabular-nums text-xs font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                                      {formatMoney(dir.assignedAmount, ccy)}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="space-y-2">
                            <label
                              htmlFor="capital-deposit-p2p-target"
                              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                            >
                              {myAssignedP2pSavings.length > 0
                                ? tm('voluntaryTargetLabel')
                                : t('p2pTargetSelectLabel')}
                            </label>
                            {loadingP2pTargets ? (
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                {t('loadingP2pTargets')}
                              </p>
                            ) : p2pTargets.length === 0 ? (
                              <p className="text-xs text-amber-800 dark:text-amber-300">
                                {t('noP2pTargetsAvailable')}
                              </p>
                            ) : (
                              <>
                                <select
                                  id="capital-deposit-p2p-target"
                                  value={p2pTargetQardHasanId}
                                  onChange={(e) => onSelectP2pTargetQardHasanId(e.target.value)}
                                  className="w-full min-h-[42px] px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] text-slate-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                                >
                                  {p2pTargets.map((target) => {
                                    const rem =
                                      target.remainingAssignableAmount ?? target.remainingToFund;
                                    return (
                                      <option
                                        key={target.qardHasanId}
                                        value={target.qardHasanId}
                                        disabled={rem <= 0}
                                      >
                                        {target.borrowerName} ({target.borrowerCode}) ·{' '}
                                        {target.applicationId || target.qardHasanId} ·{' '}
                                        {t('remainingShort')} {formatMoney(rem, ccy)}
                                      </option>
                                    );
                                  })}
                                </select>
                                {selectedP2pTarget && (
                                  <div className="rounded-xl bg-sky-50/70 dark:bg-sky-950/25 border border-sky-200/80 dark:border-sky-900/60 p-3 text-xs space-y-1.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-mono tabular-nums text-sky-950 dark:text-sky-100">
                                        {selectedP2pTarget.payoutChannel.toUpperCase()} ·{' '}
                                        {selectedP2pTarget.provider} ·{' '}
                                        <strong className="select-all">
                                          {selectedP2pTarget.disbursementAccount ||
                                            selectedP2pTarget.accountMasked}
                                        </strong>
                                      </span>
                                      {(selectedP2pTarget.disbursementAccount ||
                                        selectedP2pTarget.accountMasked) && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void handleCopy(
                                              selectedP2pTarget.disbursementAccount ||
                                                selectedP2pTarget.accountMasked ||
                                                '',
                                              `target-${selectedP2pTarget.qardHasanId}`,
                                              t('p2pAccountCopiedTitle')
                                            )
                                          }
                                          className="inline-flex items-center gap-1 font-semibold text-sky-800 dark:text-sky-300 hover:underline cursor-pointer whitespace-nowrap"
                                        >
                                          {copiedKey === `target-${selectedP2pTarget.qardHasanId}` ? (
                                            <Check className="w-3 h-3" aria-hidden="true" />
                                          ) : (
                                            <Copy className="w-3 h-3" aria-hidden="true" />
                                          )}
                                          <span>
                                            {copiedKey === `target-${selectedP2pTarget.qardHasanId}`
                                              ? t('copiedShort')
                                              : t('copyAccountBtn')}
                                          </span>
                                        </button>
                                      )}
                                    </div>
                                    <p className="text-sky-800 dark:text-sky-300 leading-relaxed">
                                      {t('p2pAckDelayHint')}
                                    </p>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </section>

                {/* STEP 02: Billing Period & Amount */}
                <section className="px-5 sm:px-6 py-5 space-y-4">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {tm('step2Title')}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {activeP2pAssignment ? tm('p2pLockedNote') : tm('step2Subtitle')}
                    </p>
                  </div>

                  {activeP2pAssignment ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-slate-50/80 dark:bg-[#01141C] border border-slate-200 dark:border-[#163948] p-4">
                      <div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {tm('assignedMonthsLabel')}
                        </div>
                        <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                          {effectiveBillingMonths.map(formatBillingMonth).join(', ')}
                        </div>
                      </div>
                      <div className="sm:text-right">
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {tm('assignedAmountLabel')}
                        </div>
                        <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatMoney(activeP2pAssignment.assignedAmount, ccy)}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="capital-deposit-primary-month"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            {t('primaryMonth')}
                          </label>
                          <input
                            id="capital-deposit-primary-month"
                            type="month"
                            required
                            max={maxBillingMonth}
                            value={billingMonth}
                            onChange={(e) => onBillingMonthChange(e.target.value)}
                            className="w-full min-h-[42px] px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] text-slate-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <label
                              htmlFor="capital-deposit-amount"
                              className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate"
                            >
                              {effectiveBillingMonths.length > 1
                                ? t('totalMonthsAmount', {
                                    count: effectiveBillingMonths.length,
                                    ccy,
                                  })
                                : t('amountWithCcy', { ccy })}
                            </label>
                            {amountEdited && expectedAmountForSelection > 0 && (
                              <button
                                type="button"
                                onClick={onResetExpectedAmount}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                <span>
                                  {tm('resetExpectedAmountBtn', {
                                    amount: formatMoney(expectedAmountForSelection, ccy),
                                  })}
                                </span>
                              </button>
                            )}
                          </div>
                          <input
                            id="capital-deposit-amount"
                            type="number"
                            min={1}
                            step="any"
                            required
                            value={amount}
                            onChange={(e) => onAmountChange(e.target.value)}
                            className="w-full min-h-[42px] px-3 py-2 text-sm font-semibold font-mono tabular-nums rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] text-slate-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                          />
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        {selectableAdvanceMonthOptions.length > 1 ? (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2.5 min-h-[36px] text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={advanceMode}
                                onChange={(e) => onToggleAdvanceMode(e.target.checked)}
                                className="h-4 w-4 rounded border-slate-300 dark:border-[#163948] dark:bg-[#01131B] text-emerald-700 focus:ring-emerald-600 cursor-pointer"
                              />
                              <span>{t('payMultipleAdvance')}</span>
                            </label>

                            {unpaidDueMonths.length > 1 && (
                              <button
                                type="button"
                                onClick={onSelectAllUnpaidMonths}
                                className="min-h-[36px] px-3 py-1 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100/70 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                {t('selectAllDueMonthsBtn', {
                                  count: unpaidDueMonths.length,
                                })}
                              </button>
                            )}
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {tm('noAdvanceMonthsHint')}
                          </p>
                        )}
                        {unpaidDueMonths.length > 1 && effectiveBillingMonths.length > 1 && (
                          <p className="text-[11px] text-emerald-800 dark:text-emerald-300 leading-relaxed">
                            {tm('singleOrderDueMonthsHint', { count: effectiveBillingMonths.length })}
                          </p>
                        )}

                        <AnimatePresence initial={false}>
                          {advanceMode && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.18 }}
                              className="overflow-hidden"
                            >
                              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                                {selectableAdvanceMonthOptions.map((m) => {
                                  const stats = getMonthDueStats(m);
                                  const active = effectiveBillingMonths.includes(m);
                                  const isPrimary = m === billingMonth;
                                  return (
                                    <button
                                      key={m}
                                      type="button"
                                      disabled={isPrimary}
                                      onClick={() => onToggleAdvanceMonth(m)}
                                      className={`min-h-[44px] px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer disabled:cursor-default ${
                                        active
                                          ? 'border-emerald-700 dark:border-emerald-500 bg-emerald-700 dark:bg-emerald-600 text-white'
                                          : 'border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01141C] text-slate-800 dark:text-slate-200 hover:border-emerald-400'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="text-xs font-semibold font-mono tabular-nums">
                                          {m}
                                        </span>
                                        <span
                                          className={`text-[10px] font-medium ${
                                            active
                                              ? 'text-emerald-100'
                                              : stats.remainingBeforeP2p > 0
                                                ? 'text-amber-700 dark:text-amber-400'
                                                : 'text-emerald-700 dark:text-emerald-400'
                                          }`}
                                        >
                                          {stats.remainingBeforeP2p > 0
                                            ? tm('dueBadgeText')
                                            : tm('paidBadgeText')}
                                        </span>
                                      </div>
                                      <div
                                        className={`text-[11px] font-mono tabular-nums mt-0.5 ${
                                          active
                                            ? 'text-emerald-50/90'
                                            : 'text-slate-500 dark:text-slate-400'
                                        }`}
                                      >
                                        {formatMoney(stats.target, ccy)}
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </>
                  )}
                </section>

                {/* STEP 03: Transfer Proof & Receipt */}
                <section className="px-5 sm:px-6 py-5 space-y-4">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {tm('step3Title')}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {tm('step3Subtitle')}
                    </p>
                  </div>

                  {/* Receipt Upload & AI Auto-fill */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                        <Sparkles
                          className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{t('slipProofLabel')}</span>
                      </span>
                      {receiptPhotoUrl && (
                        <button
                          type="button"
                          onClick={onClearReceipt}
                          className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                        >
                          {t('clear')}
                        </button>
                      )}
                    </div>

                    <label className="w-full min-h-[48px] px-4 py-3 rounded-xl border border-dashed border-slate-300 dark:border-[#1F4A5C] bg-slate-50/70 dark:bg-[#01141C] hover:border-emerald-600 dark:hover:border-emerald-500 text-xs sm:text-[13px] font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-2 cursor-pointer transition-colors">
                      {receiptPhotoUrl ? (
                        <FileImage
                          className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <Upload
                          className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span className="truncate">
                        {scanningReceipt
                          ? t('uploadingScanning')
                          : receiptPhotoUrl
                            ? t('replaceReceipt')
                            : t('uploadAutoFill')}
                      </span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
                        disabled={scanningReceipt}
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) onUploadReceipt(file);
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>

                    {receiptNotice && (
                      <p className="text-xs text-emerald-700 dark:text-emerald-400 leading-relaxed">
                        {receiptNotice}
                      </p>
                    )}

                    {activeP2pAssignment &&
                      receiptAiResult?.amount &&
                      round2(receiptAiResult.amount) !== round2(activeP2pAssignment.assignedAmount) && (
                        <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                          {tm('aiAmountLockedNote', {
                            slipAmount: formatMoney(receiptAiResult.amount, ccy),
                            assignedAmount: formatMoney(activeP2pAssignment.assignedAmount, ccy),
                          })}
                        </p>
                      )}

                    {toSafeHref(receiptPhotoUrl) && (
                      <a
                        href={toSafeHref(receiptPhotoUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        {isPdfFileUrl(receiptPhotoUrl) ? (
                          <>
                            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('viewSlipPdf')}</span>
                          </>
                        ) : (
                          <span>{t('viewSlipImage')}</span>
                        )}
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>

                  {/* Payment Channel */}
                  <div className="space-y-2">
                    <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t('paymentChannel')}
                    </span>
                    <div
                      role="radiogroup"
                      aria-label={t('paymentChannel')}
                      className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-[#01141C] rounded-xl border border-slate-200/80 dark:border-[#163948]"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={channel === 'bank'}
                        onClick={() => onSelectChannel('bank')}
                        className={`min-h-[42px] px-3 py-1.5 rounded-lg text-left transition-colors cursor-pointer flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                          channel === 'bank'
                            ? 'bg-white dark:bg-[#082B39] text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <Building2
                          className={`w-4 h-4 shrink-0 ${
                            channel === 'bank'
                              ? 'text-emerald-700 dark:text-[#00ED64]'
                              : 'text-slate-400'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex flex-col">
                          <span className="text-xs font-semibold truncate">
                            {t('bdBankTransfer')}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate hidden sm:block">
                            {tm('channelBankHint')}
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        role="radio"
                        aria-checked={channel === 'mfs'}
                        onClick={() => onSelectChannel('mfs')}
                        className={`min-h-[42px] px-3 py-1.5 rounded-lg text-left transition-colors cursor-pointer flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                          channel === 'mfs'
                            ? 'bg-white dark:bg-[#082B39] text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <Smartphone
                          className={`w-4 h-4 shrink-0 ${
                            channel === 'mfs'
                              ? 'text-emerald-700 dark:text-[#00ED64]'
                              : 'text-slate-400'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex flex-col">
                          <span className="text-xs font-semibold truncate">{t('mfsWallet')}</span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate hidden sm:block">
                            {tm('channelMfsHint')}
                          </span>
                        </span>
                      </button>
                    </div>
                  </div>

                  {channel === 'bank' ? (
                    <div className="space-y-3.5 rounded-2xl border border-slate-200/80 dark:border-[#163948] bg-slate-50/50 dark:bg-[#01141C]/60 p-4">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                        <Building2
                          className="w-3.5 h-3.5 text-emerald-700 dark:text-[#00ED64] shrink-0"
                          aria-hidden="true"
                        />
                        <span>{tm('bankTransferSectionTitle')}</span>
                      </div>

                      {/* From My Default Bank Toggle */}
                      {loadingBankInfo ? (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {tm('defaultBankLoadingHint')}
                        </p>
                      ) : defaultBankInfo ? (
                        <label
                          htmlFor="capital-deposit-use-default-bank"
                          className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                            useDefaultBank
                              ? 'border-emerald-500/70 dark:border-emerald-500/60 bg-emerald-50/70 dark:bg-emerald-950/30'
                              : 'border-slate-200 dark:border-[#163948] bg-white/80 dark:bg-[#01131B] hover:border-emerald-400/70'
                          }`}
                        >
                          <input
                            id="capital-deposit-use-default-bank"
                            type="checkbox"
                            checked={useDefaultBank}
                            onChange={(e) => handleToggleDefaultBank(e.target.checked)}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-[#163948] dark:bg-[#01131B] text-emerald-700 focus:ring-emerald-600 cursor-pointer shrink-0"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <span className="block text-xs font-semibold text-slate-900 dark:text-white">
                              {tm('useDefaultBankLabel')}
                            </span>
                            <span className="block text-[11px] text-slate-600 dark:text-slate-300 break-words">
                              {tm('useDefaultBankHint', {
                                bank: defaultBankInfo.bankName || '—',
                                holder: defaultBankInfo.accountName || user.name || '—',
                                account: defaultBankInfo.accountNo
                                  ? maskPreviewAccount(defaultBankInfo.accountNo)
                                  : '—',
                              })}
                            </span>
                            {!useDefaultBank && (
                              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                                {tm('useDefaultBankManualHint')}
                              </span>
                            )}
                          </div>
                        </label>
                      ) : (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 rounded-xl border border-dashed border-slate-200 dark:border-[#163948] bg-white/60 dark:bg-[#01131B]/60 px-3 py-2">
                          {tm('noDefaultBankSavedHint')}
                        </p>
                      )}

                      {/* Bank Name (Sent From) */}
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                          {tm('bankNamePrompt')}
                        </label>
                        <ProviderSelect
                          options={BANK_PROVIDERS}
                          value={providerName}
                          onChange={(next) => {
                            if (useDefaultBank) setUseDefaultBank(false);
                            onProviderNameChange(next);
                          }}
                          placeholder={t('searchAllBdBanks', { count: BANK_PROVIDERS.length })}
                        />
                      </div>

                      {/* Account Holder Name & Account Number */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="capital-deposit-account-holder"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            {t('accountHolderLabel')}
                          </label>
                          <input
                            id="capital-deposit-account-holder"
                            type="text"
                            required
                            value={senderAccountHolder}
                            onChange={(e) => {
                              if (useDefaultBank) setUseDefaultBank(false);
                              onSenderAccountHolderChange(e.target.value);
                            }}
                            placeholder={t('accountHolderPlaceholder')}
                            className="w-full min-h-[42px] px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] text-slate-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="capital-deposit-sender"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            {t('senderAccountRouting')}
                          </label>
                          <input
                            id="capital-deposit-sender"
                            ref={senderInputRef}
                            type="text"
                            required
                            value={senderAccount}
                            onChange={(e) => {
                              if (useDefaultBank) setUseDefaultBank(false);
                              onSenderAccountChange(e.target.value);
                            }}
                            placeholder="2050-XXXX-XXXX"
                            className="w-full min-h-[42px] px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] text-slate-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                          />
                        </div>
                      </div>

                      {/* Transaction ID & Amount (synced with Step 02) */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="capital-deposit-reference"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            {t('txNumberBank')}
                          </label>
                          <input
                            id="capital-deposit-reference"
                            type="text"
                            required
                            value={referenceId}
                            onChange={(e) => onReferenceIdChange(e.target.value)}
                            placeholder="e.g. IBBL-BEFTN-8821"
                            className="w-full min-h-[42px] px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] text-slate-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="capital-deposit-bank-amount"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            {tm('bankAmountLabel', { ccy })}
                          </label>
                          <input
                            id="capital-deposit-bank-amount"
                            type="number"
                            min={1}
                            step="any"
                            required
                            readOnly={Boolean(activeP2pAssignment)}
                            value={amount}
                            onChange={(e) => {
                              if (!activeP2pAssignment) onAmountChange(e.target.value);
                            }}
                            className={`w-full min-h-[42px] px-3 py-2 text-sm font-semibold font-mono tabular-nums rounded-xl border border-slate-200 dark:border-[#163948] text-slate-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                              activeP2pAssignment
                                ? 'bg-slate-100 dark:bg-[#082B39]/60 cursor-not-allowed'
                                : 'bg-white dark:bg-[#01131B]'
                            }`}
                          />
                          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            {tm('bankAmountSyncedHint')}
                          </p>
                        </div>
                      </div>

                      {/* Note */}
                      <div>
                        <label
                          htmlFor="capital-deposit-notes"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          {t('optionalNote')}
                        </label>
                        <textarea
                          id="capital-deposit-notes"
                          rows={2}
                          value={notes}
                          onChange={(e) => onNotesChange(e.target.value)}
                          placeholder={t('optionalNotePlaceholder')}
                          className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] text-slate-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 resize-none"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3.5 rounded-2xl border border-slate-200/80 dark:border-[#163948] bg-slate-50/50 dark:bg-[#01141C]/60 p-4">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                        <Smartphone
                          className="w-3.5 h-3.5 text-emerald-700 dark:text-[#00ED64] shrink-0"
                          aria-hidden="true"
                        />
                        <span>{tm('mfsTransferSectionTitle')}</span>
                      </div>

                      {/* Provider Select */}
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                          {t('mfsWalletProvider')}
                        </label>
                        <ProviderSelect
                          options={MFS_PROVIDERS}
                          value={providerName}
                          onChange={onProviderNameChange}
                          placeholder={t('searchMfsWallet')}
                        />
                      </div>

                      {/* Sender Mobile & TrxID */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="capital-deposit-sender"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            {t('senderMobileLabel')}
                          </label>
                          <input
                            id="capital-deposit-sender"
                            ref={senderInputRef}
                            type="text"
                            required
                            value={senderAccount}
                            onChange={(e) => onSenderAccountChange(e.target.value)}
                            placeholder="017XX-XXXXXX"
                            className="w-full min-h-[42px] px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] text-slate-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="capital-deposit-reference"
                            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                          >
                            {t('txNumberMfs')}
                          </label>
                          <input
                            id="capital-deposit-reference"
                            type="text"
                            required
                            value={referenceId}
                            onChange={(e) => onReferenceIdChange(e.target.value)}
                            placeholder="e.g. BKX9984120A"
                            className="w-full min-h-[42px] px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] text-slate-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                          />
                        </div>
                      </div>

                      {/* Optional Note */}
                      <div>
                        <label
                          htmlFor="capital-deposit-notes"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          {t('optionalNote')}
                        </label>
                        <textarea
                          id="capital-deposit-notes"
                          rows={2}
                          value={notes}
                          onChange={(e) => onNotesChange(e.target.value)}
                          placeholder={t('optionalNotePlaceholder')}
                          className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] text-slate-900 dark:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 resize-none"
                        />
                      </div>
                    </div>
                  )}
                </section>
              </div>

              {/* Right Summary Rail (Single-Elevation Tonal Panel) */}
              <aside className="lg:col-span-5 bg-slate-50/85 dark:bg-[#01141C] border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-[#163948] p-5 sm:p-6 flex flex-col gap-5">
                <div className="space-y-1">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {tm('summaryHeading')}
                  </h3>
                  <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white">
                    {formatMoney(Math.max(0, numericAmount), ccy)}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {tm('totalPayableLabel')}
                    {effectiveBillingMonths.length > 1
                      ? ` · ${effectiveBillingMonths.length} ${t('colMonth').toLowerCase()}`
                      : ''}
                  </p>
                </div>

                <dl className="divide-y divide-slate-200/80 dark:divide-[#163948] border-y border-slate-200/80 dark:border-[#163948] text-xs">
                  <div className="py-3 flex items-start justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                      {tm('routeLabel')}
                    </dt>
                    <dd className="text-right font-semibold text-slate-900 dark:text-white break-words">
                      {destinationSummary}
                    </dd>
                  </div>

                  <div className="py-3 flex items-start justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                      {tm('verifiedByLabel')}
                    </dt>
                    <dd className="text-right font-medium text-emerald-800 dark:text-emerald-300 flex items-center justify-end gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{verifierLabel}</span>
                    </dd>
                  </div>

                  <div className="py-3 flex items-start justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                      {tm('paymentMethodLabel')}
                    </dt>
                    <dd className="text-right font-mono text-slate-800 dark:text-slate-200">
                      {channel.toUpperCase()} · {providerName}
                    </dd>
                  </div>

                  {channel === 'bank' && (
                    <>
                      <div className="py-3 flex items-start justify-between gap-3">
                        <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                          {tm('accountHolderPreviewLabel')}
                        </dt>
                        <dd className="text-right font-medium text-slate-800 dark:text-slate-200 break-words">
                          {senderAccountHolder.trim() || (
                            <span className="text-slate-400 dark:text-slate-500">
                              {tm('notEnteredYet')}
                            </span>
                          )}
                        </dd>
                      </div>
                      <div className="py-3 flex items-start justify-between gap-3">
                        <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                          {tm('accountNumberPreviewLabel')}
                        </dt>
                        <dd className="text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 break-all">
                          {senderAccount.trim() || (
                            <span className="font-sans text-slate-400 dark:text-slate-500">
                              {tm('notEnteredYet')}
                            </span>
                          )}
                        </dd>
                      </div>
                    </>
                  )}

                  <div className="py-3 flex items-start justify-between gap-3">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                      {tm('referencePreviewLabel')}
                    </dt>
                    <dd className="text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 break-all">
                      {referenceId.trim() || (
                        <span className="font-sans text-slate-400 dark:text-slate-500">
                          {tm('notEnteredYet')}
                        </span>
                      )}
                    </dd>
                  </div>
                </dl>

                {/* Months FIFO Breakdown */}
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {tm('monthsCoveredLabel')}
                  </div>
                  <div className="divide-y divide-slate-200/70 dark:divide-[#163948]/80 text-xs">
                    {fifoSplit.map((entry) => {
                      const stats = getMonthDueStats(entry.billingMonth);
                      return (
                        <div
                          key={entry.billingMonth}
                          className="py-2 flex items-baseline justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-white">
                              {formatBillingMonth(entry.billingMonth)}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {tm('perMonthTargetHint', {
                                amount: formatMoney(stats.target, ccy),
                              })}
                            </div>
                          </div>
                          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                            {formatMoney(entry.amount, ccy)}
                          </span>
                        </div>
                      );
                    })}

                    {settlementChannel === 'central_account' &&
                      selectionDueStats.totalOpenP2p > 0 && (
                        <>
                          <div className="py-2 flex items-baseline justify-between gap-3 text-sky-800 dark:text-sky-300">
                            <span>{tm('p2pReservedLineLabel')}</span>
                            <span className="font-mono tabular-nums font-semibold shrink-0">
                              {formatMoney(selectionDueStats.totalOpenP2p, ccy)}
                            </span>
                          </div>
                          <div className="py-2 flex items-baseline justify-between gap-3 text-emerald-800 dark:text-emerald-300">
                            <span>{tm('centralRemainderLineLabel')}</span>
                            <span className="font-mono tabular-nums font-semibold shrink-0">
                              {formatMoney(selectionDueStats.totalRemainingCentral, ccy)}
                            </span>
                          </div>
                        </>
                      )}
                  </div>
                </div>

                {/* Security Note */}
                <div className="mt-auto pt-4 border-t border-slate-200/80 dark:border-[#163948] flex items-start gap-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  <Lock className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <p>{tm('securityCaption')}</p>
                </div>
              </aside>
            </form>

            {/* Pinned Footer */}
            <footer className="px-5 sm:px-6 py-3.5 border-t border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B] flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 shrink-0">
              <div className="hidden sm:flex items-baseline gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span>{tm('totalDueCaption')}</span>
                <span className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-white">
                  {formatMoney(Math.max(0, numericAmount), ccy)}
                </span>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2 sm:gap-2.5 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-[#163948] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#082B39] transition-colors cursor-pointer whitespace-nowrap"
                >
                  {tCommon('cancel')}
                </button>
                <button
                  type="submit"
                  form="submit-capital-deposit-form"
                  disabled={modalBusy || scanningReceipt}
                  className="min-h-[44px] sm:min-h-[40px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-[#00684A] dark:hover:bg-[#00543C] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold shadow-sm transition-colors inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#001E2B]"
                >
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('reviewSubmitBtn')}</span>
                </button>
              </div>
            </footer>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
