'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FileJson,
  KeyRound,
  Landmark,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  EligibilityCheck,
  FundConfig,
  QardHasanRequest,
  QardHasanUrgencyLevel,
  MemberPrimaryBankInfo,
  PublicUser,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import {
  MFS_PROVIDERS,
  computeInstallmentDueDate,
  formatMoney,
  formatShortDate,
} from '../../utils/format.ts';
import { downloadQardHasanSignedJson } from '../../utils/loanDossierPdf.ts';
import { BangladeshBankBranchFields } from '../forms/BangladeshBankBranchFields.tsx';
import { ProviderSelect } from '../forms/ProviderSelect.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

interface RequestQardHasanQardHasanFormProps {
  user: PublicUser;
  eligibility: EligibilityCheck | null;
  config: FundConfig | null;
  availableLiquidity: number;
  variant?: 'card' | 'modal';
  resubmitQardHasan?: QardHasanRequest | null;
  onClose?: () => void;
  onSubmitted: (qardHasan: QardHasanRequest) => Promise<void> | void;
}

type QardHasanSubmitPayload = {
  amount: number;
  installmentMonths: number;
  purpose: string;
  urgencyLevel: QardHasanUrgencyLevel;
  emergencyContext?: string;
  channel: 'bank' | 'mfs';
  provider: string;
  disbursementAccount: string;
  bankBranch?: string;
  bankAccountName?: string;
  authMethod: 'pin' | 'password';
  authSecret: string;
};

/** Inline banner state — no nested ActionModal (nested portals were breaking submit). */
type FormFeedback =
  | { kind: 'error'; title: string; message: string }
  | { kind: 'success'; title: string; message: string; qardHasanId: string; qardHasan?: QardHasanRequest };

export function RequestQardHasanQardHasanForm({
  user,
  eligibility: eligibilityProp,
  config,
  availableLiquidity,
  variant = 'card',
  resubmitQardHasan = null,
  onClose,
  onSubmitted,
}: RequestQardHasanQardHasanFormProps) {
  const t = useTranslations('QardHasans.form');
  const tQardHasans = useTranslations('QardHasans');
  const toast = useToast();
  const ccy = config?.currency || 'BDT';
  const configMaxQardHasanAmount = Math.min(config?.maxQardHasanAmount || 50000, 50000);
  const configMaxInstallmentMonths = config?.maxInstallmentMonths || 10;

  const [localEligibility, setLocalEligibility] = useState<EligibilityCheck | null>(null);
  const [eligibilityChecking, setEligibilityChecking] = useState(false);
  const [eligibilityError, setEligibilityError] = useState<string | null>(null);
  const [eligibilityRetryKey, setEligibilityRetryKey] = useState(0);

  const eligibility = eligibilityProp ?? localEligibility;
  const maxQardHasanAmount =
    typeof eligibility?.effectiveMaxQardHasanAmount === 'number'
      ? Math.max(0, Math.min(configMaxQardHasanAmount, eligibility.effectiveMaxQardHasanAmount))
      : configMaxQardHasanAmount;
  const maxInstallmentMonths =
    typeof eligibility?.effectiveMaxInstallmentMonths === 'number' &&
    eligibility.effectiveMaxInstallmentMonths >= 1
      ? Math.min(configMaxInstallmentMonths, eligibility.effectiveMaxInstallmentMonths)
      : configMaxInstallmentMonths;

  useEffect(() => {
    if (eligibilityProp || user.role === 'admin' || user.status !== 'active') return;
    let cancelled = false;
    setEligibilityChecking(true);
    setEligibilityError(null);
    api
      .getEligibility()
      .then((res) => {
        if (!cancelled) {
          setLocalEligibility(res.eligibility);
          setEligibilityError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setEligibilityError(
            err instanceof Error ? err.message : t('eligibilityLoadError')
          );
        }
      })
      .finally(() => {
        if (!cancelled) setEligibilityChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [eligibilityProp, user.role, user.status, eligibilityRetryKey]);

  const isVerifiedMember = user.status === 'active';
  const [fetchedBankInfo, setFetchedBankInfo] = useState<MemberPrimaryBankInfo | null>(
    () => user.registrationDetails?.primaryBankInfo || null
  );
  const [loadingBankInfo, setLoadingBankInfo] = useState(false);

  const defaultBankInfo = useMemo<MemberPrimaryBankInfo | null>(() => {
    const raw = user.registrationDetails?.primaryBankInfo ?? fetchedBankInfo;
    if (!raw || !raw.bankName?.trim() || !raw.accountNo?.trim()) return null;
    return {
      bankName: raw.bankName.trim(),
      branchName: (raw.branchName || '').trim(),
      accountName: (raw.accountName || '').trim(),
      accountNo: raw.accountNo.trim(),
    };
  }, [user.registrationDetails?.primaryBankInfo, fetchedBankInfo]);

  useEffect(() => {
    if (user.registrationDetails?.primaryBankInfo) {
      setFetchedBankInfo(user.registrationDetails.primaryBankInfo);
      return;
    }
    if (!isVerifiedMember || user.role === 'admin') return;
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
        // Keep silent; user can still select "Other" bank or MFS
      })
      .finally(() => {
        if (!cancelled) setLoadingBankInfo(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user.id, user.role, user.registrationDetails?.primaryBankInfo, isVerifiedMember]);

  const initialChannel: 'bank' | 'mfs' =
    resubmitQardHasan?.decryptedSensitiveNotes?.channel === 'mfs' ? 'mfs' : 'bank';

  const [amount, setAmount] = useState(
    resubmitQardHasan ? String(resubmitQardHasan.amount) : String(Math.min(20000, maxQardHasanAmount))
  );
  const [installmentMonths, setInstallmentMonths] = useState(
    resubmitQardHasan ? String(resubmitQardHasan.installmentMonths) : String(Math.min(6, maxInstallmentMonths))
  );
  const [purpose, setPurpose] = useState(resubmitQardHasan?.purpose || '');
  const [urgencyLevel, setUrgencyLevel] = useState<QardHasanUrgencyLevel>(
    resubmitQardHasan?.urgencyLevel || 'normal'
  );
  const [emergencyContext, setEmergencyContext] = useState(
    resubmitQardHasan?.decryptedSensitiveNotes?.emergencyContext || ''
  );
  const [resubmissionNote, setResubmissionNote] = useState('');
  const [rewritingField, setRewritingField] = useState<'purpose' | 'context' | null>(null);
  const [channel, setChannel] = useState<'bank' | 'mfs'>(initialChannel);
  const [bankSource, setBankSource] = useState<'default' | 'other'>(() => {
    if (resubmitQardHasan?.decryptedSensitiveNotes?.channel === 'bank') {
      const prevProvider = (resubmitQardHasan.decryptedSensitiveNotes.provider || '').trim();
      const prevAcct = (resubmitQardHasan.decryptedSensitiveNotes.disbursementAccount || '').trim();
      const saved = user.registrationDetails?.primaryBankInfo;
      if (saved && prevProvider === saved.bankName?.trim() && prevAcct === saved.accountNo?.trim()) {
        return 'default';
      }
      return 'other';
    }
    return defaultBankInfo ? 'default' : 'other';
  });
  const [otherBankName, setOtherBankName] = useState<string>(() =>
    resubmitQardHasan?.decryptedSensitiveNotes?.channel === 'bank'
      ? resubmitQardHasan.decryptedSensitiveNotes.provider || ''
      : ''
  );
  const [otherBranchName, setOtherBranchName] = useState<string>(() =>
    resubmitQardHasan?.decryptedSensitiveNotes?.channel === 'bank'
      ? resubmitQardHasan.decryptedSensitiveNotes.bankBranch || ''
      : ''
  );
  const [otherAccountName, setOtherAccountName] = useState<string>(() =>
    resubmitQardHasan?.decryptedSensitiveNotes?.channel === 'bank'
      ? resubmitQardHasan.decryptedSensitiveNotes.bankAccountName || user.name || ''
      : user.name || ''
  );
  const [otherAccountNo, setOtherAccountNo] = useState<string>(() =>
    resubmitQardHasan?.decryptedSensitiveNotes?.channel === 'bank'
      ? resubmitQardHasan.decryptedSensitiveNotes.disbursementAccount || ''
      : ''
  );
  const [otherBankResetTrigger, setOtherBankResetTrigger] = useState(0);
  const [mfsProvider, setMfsProvider] = useState<string>(() =>
    resubmitQardHasan?.decryptedSensitiveNotes?.channel === 'mfs'
      ? resubmitQardHasan.decryptedSensitiveNotes.provider || MFS_PROVIDERS[0]
      : MFS_PROVIDERS[0]
  );
  const [mfsAccount, setMfsAccount] = useState<string>(() =>
    resubmitQardHasan?.decryptedSensitiveNotes?.channel === 'mfs'
      ? resubmitQardHasan.decryptedSensitiveNotes.disbursementAccount || ''
      : ''
  );
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [termsHighlight, setTermsHighlight] = useState(false);
  const [authMethod, setAuthMethod] = useState<'password' | 'pin'>('password');
  const [authSecret, setAuthSecret] = useState('');
  const [showAuthSecret, setShowAuthSecret] = useState(false);
  const [showSchedulePreview, setShowSchedulePreview] = useState(false);

  const amountEditedRef = useRef(Boolean(resubmitQardHasan));
  const monthsEditedRef = useRef(Boolean(resubmitQardHasan));
  const bankSourceTouchedRef = useRef(false);
  const submittingRef = useRef(false);

  // When profile primaryBankInfo hydrates asynchronously, pre-select "My default bank"
  // unless the user already interacted with the bank selector.
  useEffect(() => {
    if (!defaultBankInfo || bankSourceTouchedRef.current) return;
    if (resubmitQardHasan?.decryptedSensitiveNotes?.channel === 'bank') {
      const prevProvider = (resubmitQardHasan.decryptedSensitiveNotes.provider || '').trim();
      const prevAcct = (resubmitQardHasan.decryptedSensitiveNotes.disbursementAccount || '').trim();
      const matchesDefault =
        prevProvider === defaultBankInfo.bankName && prevAcct === defaultBankInfo.accountNo;
      setBankSource(matchesDefault ? 'default' : 'other');
      return;
    }
    if (!resubmitQardHasan) {
      setBankSource('default');
    }
  }, [defaultBankInfo, resubmitQardHasan]);

  useEffect(() => {
    if (!resubmitQardHasan) return;
    amountEditedRef.current = true;
    monthsEditedRef.current = true;
    bankSourceTouchedRef.current = false;
    setAmount(String(resubmitQardHasan.amount));
    setInstallmentMonths(String(resubmitQardHasan.installmentMonths));
    setPurpose(resubmitQardHasan.purpose || '');
    setUrgencyLevel(resubmitQardHasan.urgencyLevel || 'normal');
    setEmergencyContext(resubmitQardHasan.decryptedSensitiveNotes?.emergencyContext || '');
    const ch: 'bank' | 'mfs' =
      resubmitQardHasan.decryptedSensitiveNotes?.channel === 'mfs' ? 'mfs' : 'bank';
    setChannel(ch);
    if (ch === 'mfs') {
      setMfsProvider(resubmitQardHasan.decryptedSensitiveNotes?.provider || MFS_PROVIDERS[0]);
      setMfsAccount(resubmitQardHasan.decryptedSensitiveNotes?.disbursementAccount || '');
    } else {
      const prevProvider = (resubmitQardHasan.decryptedSensitiveNotes?.provider || '').trim();
      const prevAcct = (resubmitQardHasan.decryptedSensitiveNotes?.disbursementAccount || '').trim();
      const matchesDefault =
        Boolean(defaultBankInfo) &&
        prevProvider === defaultBankInfo!.bankName &&
        prevAcct === defaultBankInfo!.accountNo;
      setBankSource(matchesDefault ? 'default' : 'other');
      if (!matchesDefault) {
        setOtherBankName(prevProvider);
        setOtherBranchName(resubmitQardHasan.decryptedSensitiveNotes?.bankBranch || '');
        setOtherAccountName(
          resubmitQardHasan.decryptedSensitiveNotes?.bankAccountName || user.name || ''
        );
        setOtherAccountNo(prevAcct);
        setOtherBankResetTrigger((n) => n + 1);
      }
    }
    setResubmissionNote('');
    setAgreedToTerms(false);
  }, [resubmitQardHasan, defaultBankInfo, user.name]);

  useEffect(() => {
    if (!config || resubmitQardHasan) return;
    if (!amountEditedRef.current) {
      setAmount(String(Math.min(20000, maxQardHasanAmount)));
    }
    if (!monthsEditedRef.current) {
      setInstallmentMonths(String(Math.max(1, Math.min(6, maxInstallmentMonths))));
    }
  }, [config, maxQardHasanAmount, maxInstallmentMonths, resubmitQardHasan]);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<FormFeedback | null>(null);

  /** Only lock inputs for unverified accounts or while an API call is in flight.
   *  Eligibility must NOT freeze the form — users need to fill fields while the
   *  check runs, and the server is the source of truth on submit. */
  const fieldsLocked = !isVerifiedMember || submitting;
  const canAttemptSubmit = isVerifiedMember && !submitting;

  const rawAmount = Number(amount);
  const parsedAmount = Number.isFinite(rawAmount)
    ? Math.max(0, Math.round(rawAmount * 100) / 100)
    : 0;
  const rawMonths = Number(installmentMonths);
  const parsedMonths = Math.min(
    maxInstallmentMonths,
    Math.max(1, Math.floor(Number.isFinite(rawMonths) ? rawMonths : 1))
  );

  const schedulePreview = useMemo(() => {
    if (parsedAmount <= 0 || parsedMonths < 1) return [];
    const base = Math.floor((parsedAmount / parsedMonths) * 100) / 100;
    const anchor = new Date();
    return Array.from({ length: parsedMonths }, (_, idx) => {
      const isLast = idx === parsedMonths - 1;
      const instAmount = isLast
        ? Math.round((parsedAmount - base * (parsedMonths - 1)) * 100) / 100
        : base;
      return {
        installmentNumber: idx + 1,
        dueDate: computeInstallmentDueDate(anchor, idx + 1, config?.monthlyDueDay ?? 10),
        amount: instAmount,
      };
    });
  }, [parsedAmount, parsedMonths, config?.monthlyDueDay]);

  const monthlyInstallmentPreview =
    schedulePreview.length > 0 ? schedulePreview[0].amount : 0;
  const firstDueDate = schedulePreview[0]?.dueDate;
  const finalDueDate =
    schedulePreview.length > 0 ? schedulePreview[schedulePreview.length - 1].dueDate : undefined;

  const presetAmounts = useMemo(() => {
    const candidates = [10000, 25000, 50000, maxQardHasanAmount];
    return Array.from(
      new Set(candidates.filter((v) => v >= 500 && v <= maxQardHasanAmount))
    ).slice(0, 4);
  }, [maxQardHasanAmount]);

  const durationPresets = useMemo(() => {
    const candidates = [3, 6, 8, 10, maxInstallmentMonths];
    return Array.from(
      new Set(candidates.filter((m) => m >= 1 && m <= maxInstallmentMonths))
    ).slice(0, 4);
  }, [maxInstallmentMonths]);

  function showError(title: string, message: string) {
    setFeedback({ kind: 'error', title, message });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (submittingRef.current) return;

    setFeedback(null);

    if (!isVerifiedMember) {
      showError(t('verificationRequiredTitle'), t('verificationRequiredDesc'));
      return;
    }
    // Eligibility is gated when the application modal opens — do not re-block here.
    // Server still enforces eligibility on POST /api/loans.
    if (!Number.isFinite(rawAmount) || parsedAmount < 100 || parsedAmount > maxQardHasanAmount) {
      showError(
        t('invalidAmountTitle'),
        t('invalidAmountDesc', {
          min: formatMoney(100, ccy),
          max: formatMoney(maxQardHasanAmount, ccy),
        })
      );
      return;
    }
    const months = Math.trunc(Number(installmentMonths));
    if (
      !Number.isFinite(months) ||
      months < 1 ||
      months > maxInstallmentMonths
    ) {
      showError(
        t('invalidDurationTitle'),
        t('invalidDurationDesc', { max: maxInstallmentMonths })
      );
      return;
    }
    let resolvedProvider = '';
    let resolvedAccount = '';
    let resolvedBranch: string | undefined;
    let resolvedAccountName: string | undefined;

    if (channel === 'bank') {
      if (bankSource === 'default') {
        if (!defaultBankInfo) {
          showError(t('missingFieldsTitle'), t('defaultBankMissingHint'));
          return;
        }
        resolvedProvider = defaultBankInfo.bankName;
        resolvedAccount = defaultBankInfo.accountNo;
        resolvedBranch = defaultBankInfo.branchName || undefined;
        resolvedAccountName = defaultBankInfo.accountName || undefined;
      } else {
        if (!otherBankName.trim() || !otherBranchName.trim() || !otherAccountNo.trim()) {
          showError(t('missingFieldsTitle'), t('missingOtherBankFieldsDesc'));
          return;
        }
        resolvedProvider = otherBankName.trim();
        resolvedAccount = otherAccountNo.trim();
        resolvedBranch = otherBranchName.trim();
        resolvedAccountName = otherAccountName.trim() || undefined;
      }
    } else {
      resolvedProvider = mfsProvider.trim();
      resolvedAccount = mfsAccount.trim();
    }

    if (!purpose.trim() || !resolvedAccount || !resolvedProvider) {
      showError(t('missingFieldsTitle'), t('missingFieldsDesc'));
      return;
    }
    if (!agreedToTerms) {
      setTermsHighlight(true);
      showError(t('commitmentRequiredTitle'), t('commitmentRequiredDesc'));
      return;
    }
    if (!authSecret.trim()) {
      showError(t('authRequiredTitle'), t('authRequiredDesc'));
      return;
    }
    if (authMethod === 'pin' && !/^\d{4}$/.test(authSecret.trim())) {
      showError(t('invalidPinTitle'), t('invalidPinDesc'));
      return;
    }

    const payload: QardHasanSubmitPayload = {
      amount: parsedAmount,
      installmentMonths: months,
      purpose: purpose.trim(),
      urgencyLevel,
      emergencyContext: emergencyContext.trim() || undefined,
      channel,
      provider: resolvedProvider,
      disbursementAccount: resolvedAccount,
      ...(resolvedBranch ? { bankBranch: resolvedBranch } : {}),
      ...(resolvedAccountName ? { bankAccountName: resolvedAccountName } : {}),
      authMethod,
      authSecret: authSecret.trim(),
    };

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = resubmitQardHasan
        ? await api.resubmitQardHasan(resubmitQardHasan.id, {
            amount: payload.amount,
            installmentMonths: payload.installmentMonths,
            purpose: payload.purpose,
            urgencyLevel: payload.urgencyLevel,
            emergencyContext: payload.emergencyContext,
            channel: payload.channel,
            provider: payload.provider,
            disbursementAccount: payload.disbursementAccount,
            bankBranch: payload.bankBranch,
            bankAccountName: payload.bankAccountName,
            resubmissionNote: resubmissionNote.trim() || undefined,
            authMethod: payload.authMethod,
            authSecret: payload.authSecret,
          })
        : await api.requestQardHasan(payload);
      const created = res.qardHasan;
      const appId = created.applicationId || created.id;
      setPurpose('');
      setUrgencyLevel('normal');
      setEmergencyContext('');
      setOtherAccountNo('');
      setMfsAccount('');
      setResubmissionNote('');
      setAuthSecret('');
      setAgreedToTerms(false);
      setTermsHighlight(false);
      setShowSchedulePreview(false);

      const feedbackTitle = resubmitQardHasan
        ? t('resubmittedTitle', { id: appId })
        : t('submittedTitle', { id: appId });
      const feedbackDesc = resubmitQardHasan ? t('resubmittedDesc') : t('submittedDesc');

      setFeedback({
        kind: 'success',
        title: feedbackTitle,
        message: feedbackDesc,
        qardHasanId: appId,
        qardHasan: created,
      });
      toast.success(feedbackTitle, feedbackDesc);

      try {
        await onSubmitted(created);
      } catch (refreshErr) {
        console.error('Loan created but dashboard refresh failed:', refreshErr);
      }

      if (variant === 'modal' && onClose) {
        window.setTimeout(() => onClose(), 220);
      }
    } catch (err) {
      showError(
        t('submitFailedTitle'),
        err instanceof Error ? err.message : t('submitFailedDesc')
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const wrapperClass =
    variant === 'modal'
      ? 'space-y-4'
      : 'bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border border-slate-200/80 dark:border-slate-800/80 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 space-y-5 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] hover:shadow-md transition-all duration-200';

  return (
    <section aria-label={t('ariaLabel')} className={wrapperClass}>
      {variant === 'card' && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {isVerifiedMember
                  ? t('verifiedMember', { code: user.memberCode })
                  : t('pendingVerification')}
              </span>
            </span>
            <span className="font-mono text-slate-500 dark:text-slate-400">{t('zeroInterest')}</span>
          </div>

          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            {tQardHasans('requestNew')}
          </h3>

          <p className="text-[13px] text-slate-500 dark:text-slate-400">
            {t('yourLimitPrefix', { limit: formatMoney(maxQardHasanAmount, ccy) })}
            {config?.qardHasanSavingsCapPct
              ? t('savingsCapNote', {
                  pct: config.qardHasanSavingsCapPct,
                  cap: formatMoney(configMaxQardHasanAmount, ccy),
                })
              : ''}{' '}
            · {t('liquidPoolPrefix')}{' '}
            <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
              {formatMoney(availableLiquidity, ccy)}
            </span>
          </p>
        </div>
      )}

      <AnimatePresence initial={false}>
        {eligibilityError && !eligibility && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            role="alert"
            className="p-3 rounded-xl border border-rose-200 dark:border-rose-800/75 bg-rose-50/80 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-300 flex items-center justify-between gap-3"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{eligibilityError}</span>
            </span>
            <button
              type="button"
              onClick={() => setEligibilityRetryKey((k) => k + 1)}
              className="inline-flex items-center gap-1 font-medium underline shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
              <span>{t('retry')}</span>
            </button>
          </motion.div>
        )}

        {feedback?.kind === 'error' && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            role="alert"
            className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-800/75 bg-rose-50/80 dark:bg-rose-950/30 text-xs text-rose-900 dark:text-rose-200 space-y-1"
          >
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
              <span>{feedback.title}</span>
            </div>
            <p className="text-rose-800 dark:text-rose-300 leading-relaxed">{feedback.message}</p>
          </motion.div>
        )}

        {feedback?.kind === 'success' && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            role="status"
            className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800/75 bg-emerald-50/80 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200 space-y-2"
          >
            <div className="font-semibold flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>{feedback.title}</span>
            </div>
            <p className="text-emerald-800 dark:text-emerald-300 leading-relaxed">{feedback.message}</p>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <p className="font-mono text-xs text-emerald-700 dark:text-emerald-400">
                {t('applicationIdPrefix', { id: feedback.qardHasanId })}
              </p>
              {feedback.qardHasan?.signedApplicationJson && (
                <button
                  type="button"
                  onClick={() =>
                    downloadQardHasanSignedJson(feedback.qardHasan!, feedback.qardHasan!.signedApplicationJson!)
                  }
                  className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <FileJson className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('downloadSignedJson')}</span>
                </button>
              )}
            </div>
          </motion.div>
        )}

        {resubmitQardHasan?.shuraDeclineSummary && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            role="alert"
            className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-800/75 bg-rose-50/80 dark:bg-rose-950/30 text-xs text-rose-900 dark:text-rose-200 space-y-1"
          >
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
              <span>
                {t('returnedByShuraTitle', {
                  name: 'Shura Committee',
                })}
              </span>
            </div>
            <p className="text-rose-800 dark:text-rose-300 leading-relaxed">
              “{resubmitQardHasan.shuraDeclineSummary.reason}”
            </p>
          </motion.div>
        )}

        {variant === 'card' && eligibility && !eligibility.eligible && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            role="alert"
            className="p-3 rounded-xl border border-amber-200 dark:border-amber-800/75 bg-amber-50/80 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 space-y-1"
          >
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
              <span>{t('placementLockedTitle')}</span>
            </div>
            <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
              {eligibility.reasons[0] || t('placementLockedDefault')}
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`qard-qard-hasan-amount-${variant}`}
              className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              {t('requestedAmountLabel', { ccy })}
            </label>
            <div className="flex items-center gap-1">
              {presetAmounts.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={fieldsLocked}
                  onClick={() => {
                    amountEditedRef.current = true;
                    setAmount(String(preset));
                  }}
                  className={`px-2 py-0.5 rounded-lg text-xs font-mono tabular-nums border transition-colors cursor-pointer disabled:opacity-50 ${
                    parsedAmount === preset
                      ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {preset >= 1000 ? `${preset / 1000}k` : preset}
                </button>
              ))}
            </div>
          </div>
          <input
            id={`qard-qard-hasan-amount-${variant}`}
            type="number"
            min={100}
            max={maxQardHasanAmount}
            step="any"
            required
            disabled={fieldsLocked}
            value={amount}
            onChange={(e) => {
              amountEditedRef.current = true;
              setAmount(e.target.value);
            }}
            className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:opacity-50"
          />
          {parsedAmount > availableLiquidity && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {t('exceedsPoolNote', { pool: formatMoney(availableLiquidity, ccy) })}
            </p>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor={`qard-qard-hasan-purpose-${variant}`}
              className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              {t('purposeLabel')}
            </label>
            <button
              type="button"
              disabled={fieldsLocked || rewritingField !== null || !purpose.trim()}
              onClick={async () => {
                setRewritingField('purpose');
                try {
                  const res = await api.rewriteWithAi({
                    context: 'qard_hasan_purpose',
                    text: purpose,
                    tone: 'clear',
                  });
                  if (res.result.rewrittenText) {
                    setPurpose(res.result.rewrittenText);
                  }
                } catch {
                  // Ignore if unconfigured; leave existing user text intact
                } finally {
                  setRewritingField(null);
                }
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-300 hover:underline cursor-pointer disabled:opacity-45"
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              <span>{rewritingField === 'purpose' ? t('polishing') : t('aiPolish')}</span>
            </button>
          </div>
          <input
            id={`qard-qard-hasan-purpose-${variant}`}
            type="text"
            required
            disabled={fieldsLocked}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder={t('purposePlaceholder')}
            className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:opacity-50"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300">
              {t('urgencyLabel')}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {t('urgencyHint')}
            </span>
          </div>
          <div
            role="radiogroup"
            aria-label={t('urgencyLabel')}
            className="grid grid-cols-3 gap-2"
          >
            {(
              [
                { value: 'normal', label: t('urgencyNormal'), activeCls: 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300' },
                { value: 'high', label: t('urgencyHigh'), activeCls: 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300' },
                { value: 'emergency', label: t('urgencyEmergency'), activeCls: 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={urgencyLevel === opt.value}
                disabled={fieldsLocked}
                onClick={() => setUrgencyLevel(opt.value)}
                className={`px-3 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  urgencyLevel === opt.value
                    ? opt.activeCls
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`qard-qard-hasan-months-${variant}`}
              className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              {t('timelineLabel')}
            </label>
            <div className="flex items-center gap-1">
              {durationPresets.map((m) => (
                <button
                  key={m}
                  type="button"
                  disabled={fieldsLocked}
                  onClick={() => {
                    monthsEditedRef.current = true;
                    setInstallmentMonths(String(m));
                  }}
                  className={`px-2 py-0.5 rounded-lg text-xs font-mono tabular-nums border transition-colors cursor-pointer disabled:opacity-50 ${
                    parsedMonths === m
                      ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {m}m
                </button>
              ))}
            </div>
          </div>

          <input
            id={`qard-qard-hasan-months-${variant}`}
            type="number"
            min={1}
            max={maxInstallmentMonths}
            step={1}
            required
            disabled={fieldsLocked}
            value={installmentMonths}
            onChange={(e) => {
              monthsEditedRef.current = true;
              setInstallmentMonths(e.target.value);
            }}
            className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:opacity-50"
          />
          {installmentMonths.trim() !== '' &&
            (!Number.isInteger(rawMonths) || rawMonths < 1 || rawMonths > maxInstallmentMonths) && (
              <p className="text-xs text-red-600 dark:text-red-400">
                {t('durationError', { max: maxInstallmentMonths })}
              </p>
            )}

          <div className="p-3.5 rounded-xl bg-slate-50/90 dark:bg-slate-950/60 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-400">{t('monthlyInstallmentLabel')}</span>
              <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatMoney(monthlyInstallmentPreview, ccy)} {t('perMonthSuffix')}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>{t('totalRepayableLabel', { months: parsedMonths })}</span>
              <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                {formatMoney(parsedAmount, ccy)}
              </span>
            </div>
            {firstDueDate && finalDueDate && (
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>{t('projectedTimeline')}</span>
                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {formatShortDate(firstDueDate)} → {formatShortDate(finalDueDate)}
                </span>
              </div>
            )}

            {schedulePreview.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSchedulePreview((prev) => !prev)}
                className="w-full pt-1.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3 h-3" aria-hidden="true" />
                  <span>
                    {showSchedulePreview
                      ? t('hidePreview')
                      : t('previewSchedule', { count: schedulePreview.length })}
                  </span>
                </span>
                {showSchedulePreview ? (
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            )}

            <AnimatePresence initial={false}>
              {showSchedulePreview && schedulePreview.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden pt-2 space-y-1 max-h-40 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800 font-mono text-xs tabular-nums"
                >
                  {schedulePreview.map((item) => (
                    <div key={item.installmentNumber} className="py-1 flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">
                        #{item.installmentNumber} · {formatShortDate(item.dueDate)}
                      </span>
                      <span className="font-medium text-emerald-700 dark:text-emerald-300">
                        {formatMoney(item.amount, ccy)}
                      </span>
                    </div>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-slate-200/85 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300">
                {t('payoutChannelLabel')}
              </span>
              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {channel === 'bank' ? t('channelBankDefaultBadge') : t('channelMfsSelectedBadge')}
              </span>
            </div>
            <div
              role="radiogroup"
              aria-label={t('payoutChannelLabel')}
              className="grid grid-cols-1 sm:grid-cols-2 gap-2"
            >
              <button
                type="button"
                role="radio"
                aria-checked={channel === 'bank'}
                disabled={fieldsLocked}
                onClick={() => {
                  setChannel('bank');
                }}
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer disabled:opacity-50 ${
                  channel === 'bank'
                    ? 'border-emerald-500/80 dark:border-emerald-500/60 bg-emerald-50/90 dark:bg-emerald-950/45 text-emerald-950 dark:text-emerald-100 ring-1 ring-emerald-500/30 shadow-2xs'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    channel === 'bank'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Landmark className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-semibold truncate">{t('channelBank')}</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                    {t('channelBankSubtitle')}
                  </span>
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={channel === 'mfs'}
                disabled={fieldsLocked}
                onClick={() => {
                  setChannel('mfs');
                }}
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer disabled:opacity-50 ${
                  channel === 'mfs'
                    ? 'border-teal-500/80 dark:border-teal-500/60 bg-teal-50/90 dark:bg-teal-950/45 text-teal-950 dark:text-teal-100 ring-1 ring-teal-500/30 shadow-2xs'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    channel === 'mfs'
                      ? 'bg-teal-700 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Smartphone className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-semibold truncate">{t('channelMfs')}</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                    {t('channelMfsActionHint')}
                  </span>
                </span>
              </button>
            </div>
          </div>

          {channel === 'bank' ? (
            <div className="space-y-3 pt-1 border-t border-slate-200/70 dark:border-slate-800">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {t('bankChoiceHeading')}
                  </span>
                  {loadingBankInfo && !defaultBankInfo && (
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {t('loadingSavedBank')}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={fieldsLocked || !defaultBankInfo}
                    onClick={() => {
                      bankSourceTouchedRef.current = true;
                      setBankSource('default');
                    }}
                    className={`min-h-[42px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                      bankSource === 'default' && defaultBankInfo
                        ? 'border-emerald-500/80 dark:border-emerald-500/60 bg-white dark:bg-slate-900 text-emerald-900 dark:text-emerald-100 ring-1 ring-emerald-500/30'
                        : 'border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <CheckCircle2
                        className={`w-4 h-4 shrink-0 ${
                          bankSource === 'default' && defaultBankInfo
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-semibold truncate">{t('myDefaultBankOption')}</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={fieldsLocked}
                    onClick={() => {
                      bankSourceTouchedRef.current = true;
                      setBankSource('other');
                    }}
                    className={`min-h-[42px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer disabled:opacity-50 ${
                      bankSource === 'other' || !defaultBankInfo
                        ? 'border-emerald-500/80 dark:border-emerald-500/60 bg-white dark:bg-slate-900 text-emerald-900 dark:text-emerald-100 ring-1 ring-emerald-500/30'
                        : 'border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Building2
                        className={`w-4 h-4 shrink-0 ${
                          bankSource === 'other' || !defaultBankInfo
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-semibold truncate">{t('otherBankTransactionOption')}</span>
                    </span>
                  </button>
                </div>
              </div>

              {bankSource === 'default' && defaultBankInfo ? (
                <div className="rounded-xl border border-emerald-200/85 dark:border-emerald-900/60 bg-white/95 dark:bg-slate-900/90 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-emerald-800 dark:text-emerald-300">
                      {t('prefilledDefaultBankTitle')}
                    </span>
                    <button
                      type="button"
                      disabled={fieldsLocked}
                      onClick={() => {
                        bankSourceTouchedRef.current = true;
                        setBankSource('other');
                      }}
                      className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      {t('useAnotherBankLink')}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">
                        {t('bankProviderLabel')}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {defaultBankInfo.bankName}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">
                        {t('bankBranchLabel')}
                      </span>
                      <span className="font-medium text-slate-900 dark:text-white">
                        {defaultBankInfo.branchName || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">
                        {t('bankAccountHolderLabel')}
                      </span>
                      <span className="font-medium text-slate-900 dark:text-white">
                        {defaultBankInfo.accountName || user.name}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">
                        {t('bankAccountNumberLabel')}
                      </span>
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {defaultBankInfo.accountNo}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-900/90 p-3 space-y-3">
                  {!defaultBankInfo && !loadingBankInfo && (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      {t('noSavedBankProfileHint')}
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <BangladeshBankBranchFields
                      bankName={otherBankName}
                      branchName={otherBranchName}
                      onBankNameChange={setOtherBankName}
                      onBranchNameChange={setOtherBranchName}
                      required
                      idPrefix={`qard-other-bank-${variant}`}
                      compact
                      resetTrigger={otherBankResetTrigger}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor={`qard-other-account-name-${variant}`}
                        className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        {t('bankAccountHolderLabel')}
                      </label>
                      <input
                        id={`qard-other-account-name-${variant}`}
                        type="text"
                        disabled={fieldsLocked}
                        value={otherAccountName}
                        onChange={(e) => setOtherAccountName(e.target.value)}
                        placeholder={t('bankAccountHolderPlaceholder')}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:opacity-50"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`qard-qard-hasan-account-${variant}`}
                        className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        {t('bankAccountNumberLabel')} <span className="text-red-500">*</span>
                      </label>
                      <input
                        id={`qard-qard-hasan-account-${variant}`}
                        type="text"
                        required
                        disabled={fieldsLocked}
                        value={otherAccountNo}
                        onChange={(e) => setOtherAccountNo(e.target.value)}
                        placeholder={t('bankAccountPlaceholder')}
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:opacity-50"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-200/70 dark:border-slate-800">
              <div>
                <label
                  htmlFor={`qard-qard-hasan-provider-${variant}`}
                  className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  {t('mfsProviderLabel')}
                </label>
                <ProviderSelect
                  id={`qard-qard-hasan-provider-${variant}`}
                  options={MFS_PROVIDERS}
                  value={mfsProvider}
                  onChange={setMfsProvider}
                  disabled={fieldsLocked}
                  placeholder={t('searchMfs')}
                />
              </div>
              <div>
                <label
                  htmlFor={`qard-qard-hasan-account-${variant}`}
                  className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  {t('mfsWalletAccountLabel')} <span className="text-red-500">*</span>
                </label>
                <input
                  id={`qard-qard-hasan-account-${variant}`}
                  type="text"
                  required
                  disabled={fieldsLocked}
                  value={mfsAccount}
                  onChange={(e) => setMfsAccount(e.target.value)}
                  placeholder="017XX-XXXXXX"
                  className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:opacity-50"
                />
              </div>
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor={`qard-qard-hasan-context-${variant}`}
              className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              {t('confidentialNotesLabel')}
            </label>
            <button
              type="button"
              disabled={fieldsLocked || rewritingField !== null || !emergencyContext.trim()}
              onClick={async () => {
                setRewritingField('context');
                try {
                  const res = await api.rewriteWithAi({
                    context: 'qard_hasan_purpose',
                    text: emergencyContext,
                    tone: 'formal',
                  });
                  if (res.result.rewrittenText) {
                    setEmergencyContext(res.result.rewrittenText);
                  }
                } catch {
                  // Ignore if unconfigured; keep user draft
                } finally {
                  setRewritingField(null);
                }
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-300 hover:underline cursor-pointer disabled:opacity-45"
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              <span>{rewritingField === 'context' ? t('polishing') : t('aiPolish')}</span>
            </button>
          </div>
          <textarea
            id={`qard-qard-hasan-context-${variant}`}
            rows={2}
            disabled={fieldsLocked}
            value={emergencyContext}
            onChange={(e) => setEmergencyContext(e.target.value)}
            placeholder={t('confidentialNotesPlaceholder')}
            className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:opacity-50"
          />
        </div>

        {resubmitQardHasan && (
          <div>
            <label
              htmlFor={`qard-resubmit-note-${variant}`}
              className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1"
            >
              {t('resubmissionNoteLabel')}
            </label>
            <input
              id={`qard-resubmit-note-${variant}`}
              type="text"
              disabled={fieldsLocked}
              value={resubmissionNote}
              onChange={(e) => setResubmissionNote(e.target.value)}
              placeholder={t('resubmissionNotePlaceholder')}
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:opacity-50"
            />
          </div>
        )}

        <label
          className={`flex items-start gap-2.5 p-3 rounded-xl border transition-colors cursor-pointer ${
            termsHighlight && !agreedToTerms
              ? 'border-rose-400 dark:border-rose-700 bg-rose-50/70 dark:bg-rose-950/30'
              : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60'
          }`}
        >
          <input
            type="checkbox"
            disabled={fieldsLocked}
            checked={agreedToTerms}
            onChange={(e) => {
              setAgreedToTerms(e.target.checked);
              if (e.target.checked) setTermsHighlight(false);
            }}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 dark:bg-slate-900 text-emerald-600 focus:ring-emerald-600/30 disabled:opacity-50 cursor-pointer"
          />
          <span className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {t('termsCheckbox', { months: parsedMonths })}
          </span>
        </label>

        {/* Member PIN or Password Digital Signature Verification */}
        <div className="p-3.5 rounded-xl bg-emerald-50/55 dark:bg-emerald-950/25 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-300">
              <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t('signatureVerifyTitle')}</span>
            </span>
            <div className="inline-flex rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-0.5">
              <button
                type="button"
                disabled={fieldsLocked}
                onClick={() => {
                  setAuthMethod('password');
                  setAuthSecret('');
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  authMethod === 'password'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                {t('usePassword')}
              </button>
              <button
                type="button"
                disabled={fieldsLocked}
                onClick={() => {
                  setAuthMethod('pin');
                  setAuthSecret('');
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  authMethod === 'pin'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                {t('usePin')}
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {t('signatureVerifyHint')}
          </p>
          <div className="relative">
            <input
              id={`qard-auth-secret-${variant}`}
              type={showAuthSecret ? 'text' : 'password'}
              inputMode={authMethod === 'pin' ? 'numeric' : 'text'}
              maxLength={authMethod === 'pin' ? 4 : 128}
              autoComplete="current-password"
              required
              disabled={fieldsLocked}
              value={authSecret}
              onChange={(e) =>
                setAuthSecret(
                  authMethod === 'pin'
                    ? e.target.value.replace(/\D/g, '').slice(0, 4)
                    : e.target.value
                )
              }
              placeholder={authMethod === 'pin' ? '•••• (4-digit PIN)' : t('passwordPlaceholder')}
              className="w-full pl-3 pr-10 py-2 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:opacity-50"
            />
            <button
              type="button"
              onClick={() => setShowAuthSecret((v) => !v)}
              aria-label={showAuthSecret ? t('hideSecret') : t('showSecret')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer p-1"
            >
              {showAuthSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {variant === 'modal' && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {t('cancel')}
            </button>
          )}
          <button
            type="submit"
            disabled={!canAttemptSubmit}
            className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-sm font-semibold shadow-sm shadow-emerald-700/20 hover:shadow-md transition-all duration-150 active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
          >
            <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {!isVerifiedMember
                ? t('memberVerificationRequired')
                : submitting
                  ? t('encryptingSubmitting')
                  : eligibilityChecking && !eligibility
                    ? t('checkingEligibility')
                    : resubmitQardHasan
                      ? t('resubmitBtn')
                      : t('submitBtn')}
            </span>
          </button>
        </div>
      </form>
    </section>
  );
}
