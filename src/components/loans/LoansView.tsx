'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileImage,
  FileJson,
  FileText,
  Landmark,
  Layers,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import { queryKeys } from '../../lib/queryKeys.ts';
import type {
  EligibilityCheck,
  FundConfig,
  FundSourceAllocationBreakdown,
  FundSourceKey,
  FundSourcePoolsSummary,
  InstallmentItem,
  InstallmentSubmissionEntry,
  LoanRequest,
  MonthlyLiquidityPlanSummary,
  P2pPaymentAssignment,
  P2pTargetLoanOption,
  PublicUser,
  SettlementChannel,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import {
  BANK_PROVIDERS,
  MFS_PROVIDERS,
  computeInstallmentDueDate,
  formatBillingMonth,
  formatMoney,
  formatShortDate,
  getDhakaCurrentYearMonth,
  isPdfFileUrl,
  round2,
} from '../../utils/format.ts';
import { downloadLoanSignedJson } from '../../utils/loanDossierPdf.ts';
import {
  allocateInstallmentAmountFifo,
  getInstallmentPendingAmount,
  getInstallmentRemainingDueBeforeP2p,
  getMemberOpenP2pAssignedByInstallment,
} from '../../utils/p2pDues.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';
import { ActionModal, type ActionModalDetailItem } from '../forms/ActionModal.tsx';
import { ProviderSelect } from '../forms/ProviderSelect.tsx';
import { RepaymentSchedule } from './RepaymentSchedule.tsx';
import { SignedLoanDossierModal } from './SignedLoanDossierModal.tsx';
import { StatusText } from '../layout/StatusText.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

interface LoansViewProps {
  loans: LoanRequest[];
  eligibility: EligibilityCheck | null;
  config: FundConfig | null;
  user: PublicUser;
  loading: boolean;
  isShuraMember?: boolean;
  isAccountsMember?: boolean;
  isSmsReceiver?: boolean;
  hasDesignatedSmsReceiver?: boolean;
  smsReceiverMemberName?: string;
  hasSeatedAccountsCommittee?: boolean;
  availableLiquidity?: number;
  totalPoolAmount?: number;
  fundSources?: FundSourcePoolsSummary | null;
  monthlyLiquidityPlan?: MonthlyLiquidityPlanSummary | null;
  initialP2pRequest?: { assignmentId: string; key: number } | null;
  initialOpenCentralRepayRequest?: { key: number } | null;
  onOpenLoanModal?: () => void;
  onResubmitLoan?: (loan: LoanRequest) => void;
  onViewMemberProfile?: (memberId: string) => void;
  onRefresh: () => Promise<void>;
}

type LoanActionModalState =
  | {
      mode: 'confirm';
      tone: 'emerald' | 'amber' | 'red';
      title: string;
      description: string;
      details?: ActionModalDetailItem[];
      confirmLabel: string;
      inputLabel?: string;
      inputPlaceholder?: string;
      inputRequired?: boolean;
      inputMultiline?: boolean;
      run: (inputValue: string) => Promise<void>;
    }
  | {
      mode: 'notice';
      tone: 'emerald' | 'amber' | 'red' | 'slate';
      title: string;
      description: string;
      details?: ActionModalDetailItem[];
    };

export function LoansView({
  loans,
  eligibility,
  config,
  user,
  loading,
  isShuraMember = false,
  isAccountsMember = false,
  isSmsReceiver = false,
  hasDesignatedSmsReceiver = false,
  smsReceiverMemberName,
  hasSeatedAccountsCommittee = false,
  availableLiquidity = 0,
  totalPoolAmount = 0,
  fundSources = null,
  monthlyLiquidityPlan = null,
  initialP2pRequest = null,
  initialOpenCentralRepayRequest = null,
  onOpenLoanModal,
  onResubmitLoan,
  onViewMemberProfile,
  onRefresh,
}: LoansViewProps) {
  const t = useTranslations('Loans');
  const tCommon = useTranslations('Common');
  const tP2pResp = useTranslations('Notifications.p2pResponse');
  const tDepositModal = useTranslations('Contributions.depositModal');
  const toast = useToast();
  const queryClient = useQueryClient();
  const ccy = config?.currency || 'BDT';
  const isAdmin = user.role === 'admin';
  const isStaff = isAdmin || isShuraMember || isAccountsMember || isSmsReceiver;
  const canActAsAccounts = isAccountsMember || (!hasSeatedAccountsCommittee && isAdmin);
  const canVerifyCentralInstallments = hasDesignatedSmsReceiver
    ? isSmsReceiver
    : canActAsAccounts;
  const canVerifyOwnAsSmsReceiver = hasDesignatedSmsReceiver && isSmsReceiver;
  const centralVerifierLabel = smsReceiverMemberName
    ? tDepositModal('verifierSmsReceiver', { name: smsReceiverMemberName })
    : tDepositModal('verifierSmsReceiverGeneric');

  const [modal, setModal] = useState<LoanActionModalState | null>(null);
  const [modalBusy, setModalBusy] = useState(false);

  const [scope, setScope] = useState<'mine' | 'all'>(
    isAdmin || isShuraMember || canActAsAccounts ? 'all' : 'mine'
  );
  const [selectedLoanId, setSelectedLoanId] = useState<string | null>(null);
  const [optimisticLoan, setOptimisticLoan] = useState<LoanRequest | null>(null);
  const [dossierLoan, setDossierLoan] = useState<LoanRequest | null>(null);

  const [disbursingLoanId, setDisbursingLoanId] = useState<string | null>(null);
  const [disbChannel, setDisbChannel] = useState<'bank' | 'mfs'>('mfs');
  const [disbProvider, setDisbProvider] = useState<string>(MFS_PROVIDERS[0]);
  const [disbTrxId, setDisbTrxId] = useState('');
  const [disbNotes, setDisbNotes] = useState('');
  const [disbSettlementChannel, setDisbSettlementChannel] =
    useState<SettlementChannel>('central_account');
  const [disbFundingSource, setDisbFundingSource] =
    useState<FundSourceKey>('monthly_contributions');
  const [disbSplitSavings, setDisbSplitSavings] = useState('');
  const [disbSplitRefunds, setDisbSplitRefunds] = useState('');
  const [disbSplitCentral, setDisbSplitCentral] = useState('');
  const [decisionBusyId, setDecisionBusyId] = useState<string | null>(null);
  const [batchDeferBusy, setBatchDeferBusy] = useState(false);
  const [disbBusy, setDisbBusy] = useState(false);

  useEffect(() => {
    if (optimisticLoan && loans.some((l) => l.id === optimisticLoan.id)) {
      setOptimisticLoan(null);
    }
  }, [loans, optimisticLoan]);

  const effectiveLoans = useMemo(() => {
    if (!optimisticLoan) return loans;
    if (loans.some((l) => l.id === optimisticLoan.id)) return loans;
    return [optimisticLoan, ...loans];
  }, [loans, optimisticLoan]);

  const [payingInstallment, setPayingInstallment] = useState<{
    loanId: string;
    installmentNumber: number;
    installmentNumbers?: number[];
    amount: number;
    maxAmount: number;
    centralMaxAmount: number;
    openP2pAmount: number;
    installmentEntries?: Array<{
      installmentNumber: number;
      remainingAmount: number;
      centralRemainingAmount: number;
      dueDate: string;
    }>;
  } | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [repayChannel, setRepayChannel] = useState<'bank' | 'mfs'>('mfs');
  const [repayProvider, setRepayProvider] = useState<string>(MFS_PROVIDERS[0]);
  const [repayAccount, setRepayAccount] = useState('');
  const [repayRef, setRepayRef] = useState('');
  const [repayReceiptUrl, setRepayReceiptUrl] = useState('');
  const [repaySettlementChannel, setRepaySettlementChannel] =
    useState<SettlementChannel>('central_account');
  const [repayP2pTargetLoanId, setRepayP2pTargetLoanId] = useState('');
  const [activeRepayP2pAssignmentId, setActiveRepayP2pAssignmentId] = useState<string | null>(null);
  const [copiedAccountKey, setCopiedAccountKey] = useState<string | null>(null);
  const [p2pTargets, setP2pTargets] = useState<P2pTargetLoanOption[]>([]);
  const [loadingP2pTargets, setLoadingP2pTargets] = useState(false);
  const [scanningRepaySlip, setScanningRepaySlip] = useState(false);

  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleMonths, setRescheduleMonths] = useState('6');
  const [rescheduleReason, setRescheduleReason] = useState('');

  const p2pAssignmentsQuery = useQuery({
    queryKey: queryKeys.dashboard.p2pAssignments(),
    queryFn: () => api.getP2pAssignments(),
    enabled: !isAdmin,
  });

  const allP2pAssignments = useMemo(
    () => p2pAssignmentsQuery.data?.assignments || [],
    [p2pAssignmentsQuery.data]
  );

  const myAssignedP2pInstallments = useMemo(
    () =>
      allP2pAssignments.filter(
        (a) =>
          a.payerUserId === user.id &&
          a.paymentType === 'installment' &&
          a.status === 'assigned'
      ),
    [allP2pAssignments, user.id]
  );

  const myOpenP2pByInst = useMemo(
    () => getMemberOpenP2pAssignedByInstallment(allP2pAssignments, user.id),
    [allP2pAssignments, user.id]
  );

  const activeRepayP2pAssignment = useMemo(
    () =>
      myAssignedP2pInstallments.find((a) => a.id === activeRepayP2pAssignmentId) || null,
    [myAssignedP2pInstallments, activeRepayP2pAssignmentId]
  );

  function copyP2pAccount(accountText: string, key: string) {
    if (!accountText) return;
    navigator.clipboard?.writeText(accountText).catch(() => {});
    setCopiedAccountKey(key);
    toast.success(t('p2pAccountCopiedTitle'), accountText);
    window.setTimeout(() => {
      setCopiedAccountKey((prev) => (prev === key ? null : prev));
    }, 2000);
  }

  async function loadRepayP2pTargets(excludeLoanId?: string) {
    setLoadingP2pTargets(true);
    try {
      const res = await api.getP2pTargets();
      const filtered = (res.targets || []).filter(
        (item) => item.borrowerId !== user.id && item.loanId !== excludeLoanId
      );
      setP2pTargets(filtered);
      const firstEligible = filtered.find(
        (item) => (item.remainingAssignableAmount ?? item.remainingToFund) > 0
      );
      setRepayP2pTargetLoanId((prev) =>
        filtered.some(
          (item) =>
            item.loanId === prev &&
            (item.remainingAssignableAmount ?? item.remainingToFund) > 0
        )
          ? prev
          : firstEligible?.loanId || filtered[0]?.loanId || ''
      );
    } catch {
      setP2pTargets([]);
    } finally {
      setLoadingP2pTargets(false);
    }
  }

  function openRepayInstallmentForm(
    loanId: string,
    installmentNumber: number,
    remainingAmount: number,
    openP2pForInst = 0
  ) {
    const cleanRem = round2(Math.max(0, remainingAmount));
    const cleanOpenP2p = round2(Math.max(0, openP2pForInst));
    const centralMax = round2(Math.max(0, cleanRem - cleanOpenP2p));
    const initialChannel: SettlementChannel =
      cleanOpenP2p > 0 && centralMax <= 0 ? 'p2p' : 'central_account';
    const initialAmount = initialChannel === 'central_account' ? centralMax : cleanRem;
    setPayingInstallment({
      loanId,
      installmentNumber,
      amount: initialAmount,
      maxAmount: cleanRem,
      centralMaxAmount: centralMax,
      openP2pAmount: cleanOpenP2p,
    });
    setRepayAmount(String(initialAmount));
    setActiveRepayP2pAssignmentId(null);
    setRepaySettlementChannel(initialChannel);
    setRepayP2pTargetLoanId('');
    void loadRepayP2pTargets(loanId);
  }

  function openConsolidatedRepayForm(loan: LoanRequest, dueInsts: InstallmentItem[]) {
    if (dueInsts.length === 0) return;
    const openMap = getMemberOpenP2pAssignedByInstallment(allP2pAssignments, loan.borrowerId);
    const entries = dueInsts
      .slice()
      .sort((a, b) => a.installmentNumber - b.installmentNumber)
      .map((inst) => {
        const rem = getInstallmentRemainingDueBeforeP2p(inst);
        const openP2p = round2(openMap.get(inst.installmentNumber) || 0);
        const centralRem = round2(Math.max(0, rem - openP2p));
        return {
          installmentNumber: inst.installmentNumber,
          remainingAmount: rem,
          centralRemainingAmount: centralRem,
          dueDate: inst.dueDate,
        };
      })
      .filter((e) => e.remainingAmount > 0);
    if (entries.length === 0) return;

    const totalMax = round2(entries.reduce((s, e) => s + e.remainingAmount, 0));
    const totalCentralMax = round2(entries.reduce((s, e) => s + e.centralRemainingAmount, 0));
    const totalOpenP2p = round2(Math.max(0, totalMax - totalCentralMax));
    const initialChannel: SettlementChannel =
      totalOpenP2p > 0 && totalCentralMax <= 0 ? 'p2p' : 'central_account';
    const initialAmount = initialChannel === 'central_account' ? totalCentralMax : totalMax;

    setPayingInstallment({
      loanId: loan.id,
      installmentNumber: entries[0].installmentNumber,
      installmentNumbers: entries.map((e) => e.installmentNumber),
      amount: initialAmount,
      maxAmount: totalMax,
      centralMaxAmount: totalCentralMax,
      openP2pAmount: totalOpenP2p,
      installmentEntries: entries,
    });
    setRepayAmount(String(initialAmount));
    setActiveRepayP2pAssignmentId(null);
    setRepaySettlementChannel(initialChannel);
    setRepayP2pTargetLoanId('');
    void loadRepayP2pTargets(loan.id);
  }

  function openRepayForP2pDirective(directive: P2pPaymentAssignment) {
    const borrowerLoan = effectiveLoans.find(
      (l) => l.borrowerId === user.id && l.status === 'active'
    );
    if (!borrowerLoan) {
      showNotice('amber', t('noActiveLoanForDirectiveTitle'), t('noActiveLoanForDirectiveDesc'));
      return;
    }
    const unpaidInstallments = borrowerLoan.installments.filter(
      (inst) => getInstallmentRemainingDueBeforeP2p(inst) > 0
    );
    const targetNums =
      Array.isArray(directive.installmentNumbers) && directive.installmentNumbers.length > 0
        ? directive.installmentNumbers
        : Array.isArray(directive.installmentAllocations) &&
            directive.installmentAllocations.length > 0
          ? directive.installmentAllocations.map((a) => a.installmentNumber)
          : directive.installmentNumber
            ? [directive.installmentNumber]
            : unpaidInstallments[0]
              ? [unpaidInstallments[0].installmentNumber]
              : [];

    const matchedInsts = targetNums
      .map((num) => unpaidInstallments.find((inst) => inst.installmentNumber === num))
      .filter((inst): inst is InstallmentItem => Boolean(inst))
      .sort((a, b) => a.installmentNumber - b.installmentNumber);

    if (matchedInsts.length === 0) {
      showNotice('amber', t('noUnpaidInstForDirectiveTitle'), t('noUnpaidInstForDirectiveDesc'));
      return;
    }

    const entries = matchedInsts.map((inst) => {
      const rem = getInstallmentRemainingDueBeforeP2p(inst);
      const openP2p = round2(myOpenP2pByInst.get(inst.installmentNumber) || 0);
      return {
        installmentNumber: inst.installmentNumber,
        remainingAmount: rem,
        centralRemainingAmount: round2(Math.max(0, rem - openP2p)),
        dueDate: inst.dueDate,
      };
    });
    const remainingUnsettled = round2(entries.reduce((s, e) => s + e.remainingAmount, 0));
    const centralMax = round2(entries.reduce((s, e) => s + e.centralRemainingAmount, 0));
    const suggestedAmt = round2(
      Math.min(remainingUnsettled, directive.assignedAmount || remainingUnsettled)
    );

    setSelectedLoanId(borrowerLoan.id);
    setPayingInstallment({
      loanId: borrowerLoan.id,
      installmentNumber: entries[0].installmentNumber,
      installmentNumbers: entries.length > 1 ? entries.map((e) => e.installmentNumber) : undefined,
      amount: suggestedAmt,
      maxAmount: remainingUnsettled,
      centralMaxAmount: centralMax,
      openP2pAmount: round2(Math.max(0, remainingUnsettled - centralMax)),
      installmentEntries: entries,
    });
    setRepayAmount(String(suggestedAmt));
    setActiveRepayP2pAssignmentId(directive.id);
    setRepaySettlementChannel('p2p');
    setRepayP2pTargetLoanId(directive.targetLoanId);
    if (directive.recipientChannel) {
      const ch = directive.recipientChannel;
      setRepayChannel(ch);
      if (directive.recipientProvider) {
        const list = ch === 'mfs' ? MFS_PROVIDERS : BANK_PROVIDERS;
        const norm = directive.recipientProvider.trim().toLowerCase();
        const matchedProvider =
          list.find((p) => p.toLowerCase().includes(norm) || norm.includes(p.toLowerCase())) ||
          list[0];
        setRepayProvider(matchedProvider);
      }
    }
    void loadRepayP2pTargets(borrowerLoan.id);
  }

  const lastHandledP2pRequestKeyRef = useRef<number | null>(null);
  useEffect(() => {
    if (!initialP2pRequest || isAdmin) return;
    if (lastHandledP2pRequestKeyRef.current === initialP2pRequest.key) return;
    const match = myAssignedP2pInstallments.find(
      (item) => item.id === initialP2pRequest.assignmentId
    );
    if (!match) return;
    lastHandledP2pRequestKeyRef.current = initialP2pRequest.key;
    openRepayForP2pDirective(match);
  });

  const lastHandledCentralRepayKeyRef = useRef<number | null>(null);
  useEffect(() => {
    if (!initialOpenCentralRepayRequest || isAdmin) return;
    if (lastHandledCentralRepayKeyRef.current === initialOpenCentralRepayRequest.key) return;
    const borrowerLoan = effectiveLoans.find(
      (l) => l.borrowerId === user.id && l.status === 'active'
    );
    if (!borrowerLoan) return;
    const dueInsts = borrowerLoan.installments.filter(
      (inst) => getInstallmentRemainingDueBeforeP2p(inst) > 0
    );
    if (dueInsts.length === 0) return;
    lastHandledCentralRepayKeyRef.current = initialOpenCentralRepayRequest.key;
    setSelectedLoanId(borrowerLoan.id);
    openConsolidatedRepayForm(borrowerLoan, dueInsts);
  });

  function showNotice(
    tone: 'emerald' | 'amber' | 'red' | 'slate',
    title: string,
    description: string,
    details?: ActionModalDetailItem[]
  ) {
    setModal({ mode: 'notice', tone, title, description, details });
  }

  async function runConfirmedModal(inputValue: string) {
    if (!modal || modal.mode !== 'confirm') return;
    setModalBusy(true);
    try {
      await modal.run(inputValue);
    } catch (err) {
      showNotice(
        'red',
        t('actionFailed'),
        err instanceof Error ? err.message : t('unexpectedError')
      );
    } finally {
      setModalBusy(false);
    }
  }

  async function handleRepaySlipScan(file: File) {
    setScanningRepaySlip(true);
    try {
      const [uploadRes, aiRes] = await Promise.allSettled([
        api.uploadFile(file, {
          name: file.name,
          category: 'loan-repayment-slip',
          subject: payingInstallment
            ? `${user.memberCode}-${payingInstallment.loanId}-inst-${payingInstallment.installmentNumber}`
            : user.memberCode,
        }),
        api.verifyReceiptWithGemini(file),
      ]);
      if (uploadRes.status === 'fulfilled') {
        setRepayReceiptUrl(uploadRes.value.url);
      }
      if (aiRes.status === 'fulfilled' && aiRes.value.extraction) {
        const ext = aiRes.value.extraction;
        setRepayChannel(ext.channel);
        const list = ext.channel === 'mfs' ? MFS_PROVIDERS : BANK_PROVIDERS;
        const norm = ext.providerName.trim().toLowerCase();
        const matched =
          list.find((p) => p.toLowerCase().includes(norm) || norm.includes(p.toLowerCase())) ||
          list[0];
        setRepayProvider(matched);
        if (ext.referenceId) setRepayRef(ext.referenceId);
        if (ext.senderAccount) setRepayAccount(ext.senderAccount);
        toast.success(
          t('slipScannedTitle'),
          t('slipScannedDesc', { confidence: ext.confidence, summary: ext.summary })
        );
      } else if (uploadRes.status === 'fulfilled') {
        toast.info(t('receiptAttachedTitle'), t('receiptAttachedDesc'));
      } else {
        showNotice(
          'red',
          t('receiptUploadFailed'),
          t('receiptUploadFailedDesc')
        );
      }
    } finally {
      setScanningRepaySlip(false);
    }
  }

  function handleSubmitRepayment(e: FormEvent) {
    e.preventDefault();
    if (!payingInstallment) return;
    const target = payingInstallment;
    const numericRepayAmount = round2(Number(repayAmount));
    const isConsolidated =
      Boolean(target.installmentNumbers && target.installmentNumbers.length > 1);
    const effectiveMax =
      repaySettlementChannel === 'central_account' && !activeRepayP2pAssignment
        ? target.centralMaxAmount
        : target.maxAmount;

    if (repaySettlementChannel === 'central_account' && !activeRepayP2pAssignment && target.openP2pAmount > 0) {
      if (target.centralMaxAmount <= 0) {
        showNotice('amber', t('p2pReservedInstTitle'), t('p2pReservedInstDesc'));
        return;
      }
      if (numericRepayAmount > target.centralMaxAmount) {
        showNotice(
          'red',
          t('centralExceedsUnassignedInstTitle'),
          t('centralExceedsUnassignedInstDesc', {
            remaining: formatMoney(target.centralMaxAmount, ccy),
          })
        );
        return;
      }
    }

    if (
      !Number.isFinite(numericRepayAmount) ||
      numericRepayAmount <= 0 ||
      numericRepayAmount > effectiveMax
    ) {
      showNotice(
        'red',
        t('missingRepaymentTitle'),
        t('repayAmountRangeError', { max: formatMoney(effectiveMax, ccy) })
      );
      return;
    }
    if (!repayAccount.trim() || !repayRef.trim()) {
      showNotice(
        'red',
        t('missingRepaymentTitle'),
        t('missingRepaymentDesc')
      );
      return;
    }

    const selectedP2pTarget =
      repaySettlementChannel === 'p2p'
        ? p2pTargets.find((item) => item.loanId === repayP2pTargetLoanId) || null
        : null;
    if (repaySettlementChannel === 'p2p' && !selectedP2pTarget && !activeRepayP2pAssignment) {
      showNotice(
        'red',
        t('p2pTargetRequiredTitle'),
        t('p2pTargetRequiredDesc')
      );
      return;
    }
    if (repaySettlementChannel === 'p2p' && !activeRepayP2pAssignment && selectedP2pTarget) {
      const targetRemaining =
        selectedP2pTarget.remainingAssignableAmount ?? selectedP2pTarget.remainingToFund;
      if (targetRemaining <= 0 || numericRepayAmount > targetRemaining) {
        showNotice(
          'red',
          t('p2pExceedsTargetLoanTitle'),
          t('p2pExceedsTargetLoanDesc', {
            remaining: formatMoney(Math.max(0, targetRemaining), ccy),
          })
        );
        return;
      }
    }

    const p2pRecipientNameLabel =
      selectedP2pTarget?.borrowerName || activeRepayP2pAssignment?.recipientName || '';
    const p2pRecipientAppLabel =
      selectedP2pTarget?.applicationId ||
      selectedP2pTarget?.loanId ||
      activeRepayP2pAssignment?.targetApplicationId ||
      activeRepayP2pAssignment?.targetLoanId ||
      '';
    const p2pRecipientProviderLabel =
      selectedP2pTarget?.provider || activeRepayP2pAssignment?.recipientProvider || '—';
    const p2pRecipientAccountMaskedLabel =
      selectedP2pTarget?.accountMasked || activeRepayP2pAssignment?.recipientAccountMasked || '—';
    const p2pResolvedTargetLoanId =
      selectedP2pTarget?.loanId || activeRepayP2pAssignment?.targetLoanId || undefined;
    const installmentNumbersList = isConsolidated
      ? target.installmentNumbers!
      : [target.installmentNumber];
    const installmentLabel = installmentNumbersList.map((n) => `#${n}`).join(', ');

    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: isConsolidated
        ? t('confirmConsolidatedRepaymentTitle', { count: installmentNumbersList.length })
        : t('confirmRepaymentTitle', { num: target.installmentNumber }),
      description:
        repaySettlementChannel === 'p2p' && p2pRecipientNameLabel
          ? t('confirmP2pRepaymentDesc', { name: p2pRecipientNameLabel })
          : t('confirmRepaymentDesc', { verifier: centralVerifierLabel }),
      details: [
        { label: t('detailLoanId'), value: target.loanId },
        {
          label: t('detailInstallment'),
          value: `${installmentLabel} · ${formatMoney(numericRepayAmount, ccy)}`,
        },
        {
          label: t('detailSettlementChannel'),
          value:
            repaySettlementChannel === 'p2p'
              ? t('settlementP2pLabel')
              : t('settlementCentralLabel'),
        },
        ...(repaySettlementChannel === 'p2p' && p2pRecipientNameLabel
          ? [
              {
                label: t('detailP2pRecipient'),
                value: `${p2pRecipientNameLabel} (${p2pRecipientAppLabel}) · ${p2pRecipientProviderLabel} (${p2pRecipientAccountMaskedLabel})`,
              },
            ]
          : []),
        { label: t('detailChannelProvider'), value: `${repayChannel.toUpperCase()} · ${repayProvider}` },
        { label: t('detailSenderAccount'), value: repayAccount.trim() },
        { label: t('detailTxNumber'), value: repayRef.trim() },
      ],
      confirmLabel: t('submitRepaymentProofBtn'),
      run: async () => {
        const wasP2p = repaySettlementChannel === 'p2p';
        if (isConsolidated) {
          await api.submitConsolidatedInstallments(target.loanId, {
            installmentNumbers: installmentNumbersList,
            amount: numericRepayAmount,
            channel: repayChannel,
            providerName: repayProvider,
            senderAccount: repayAccount.trim(),
            referenceId: repayRef.trim(),
            receiptPhotoUrl: repayReceiptUrl || undefined,
            settlementChannel: repaySettlementChannel,
            p2pTargetLoanId: wasP2p ? p2pResolvedTargetLoanId : undefined,
            p2pAssignmentId:
              wasP2p && activeRepayP2pAssignmentId ? activeRepayP2pAssignmentId : undefined,
          });
        } else {
          await api.submitInstallmentRepayment(target.loanId, target.installmentNumber, {
            amount: numericRepayAmount,
            channel: repayChannel,
            providerName: repayProvider,
            senderAccount: repayAccount.trim(),
            referenceId: repayRef.trim(),
            receiptPhotoUrl: repayReceiptUrl || undefined,
            settlementChannel: repaySettlementChannel,
            p2pTargetLoanId: wasP2p ? p2pResolvedTargetLoanId : undefined,
            p2pAssignmentId:
              wasP2p && activeRepayP2pAssignmentId ? activeRepayP2pAssignmentId : undefined,
          });
        }
        setPayingInstallment(null);
        setRepayAmount('');
        setRepayAccount('');
        setRepayRef('');
        setRepayReceiptUrl('');
        setRepaySettlementChannel('central_account');
        setRepayP2pTargetLoanId('');
        setActiveRepayP2pAssignmentId(null);
        setModal(null);
        await Promise.all([
          onRefresh(),
          queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.p2pAssignments() }),
        ]);
        toast.success(
          t('repaymentSubmittedTitle'),
          wasP2p
            ? t('p2pRepaymentSubmittedDesc')
            : t('repaymentSubmittedDesc', { verifier: centralVerifierLabel })
        );
      },
    });
  }

  function confirmP2pInstallmentAck(
    loan: LoanRequest,
    inst: InstallmentItem,
    decision: 'acknowledge' | 'dispute',
    submission?: InstallmentSubmissionEntry
  ) {
    const txNo =
      submission?.decryptedReceipt?.referenceId ||
      submission?.maskedReference ||
      inst.decryptedReceipt?.referenceId ||
      inst.maskedReference ||
      '—';
    const providerLabel = submission?.repaymentProvider || inst.repaymentProvider || '—';
    const ackAmount = submission?.amount ?? inst.amount;
    if (decision === 'acknowledge') {
      setModal({
        mode: 'confirm',
        tone: 'emerald',
        title: t('p2pAckInstTitle', { num: inst.installmentNumber, name: loan.borrowerName }),
        description: t('p2pAckInstDesc'),
        details: [
          { label: t('detailLoanBorrower'), value: `${loan.id} · ${loan.borrowerName}` },
          { label: t('detailInstAmount'), value: formatMoney(ackAmount, ccy) },
          { label: t('detailProvider'), value: providerLabel },
          { label: t('detailTxNumber'), value: txNo },
        ],
        inputLabel: t('shuraOptionalNoteLabel'),
        inputPlaceholder: t('p2pAckRemarkPlaceholder'),
        inputRequired: false,
        confirmLabel: t('p2pConfirmReceiptBtn'),
        run: async (note) => {
          await api.acknowledgeP2pInstallment(
            loan.id,
            inst.installmentNumber,
            'acknowledge',
            note.trim() || undefined,
            submission?.id
          );
          setModal(null);
          await Promise.all([
            onRefresh(),
            queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.p2pAssignments() }),
          ]);
          toast.success(
            t('p2pAckSuccessTitle'),
            t('p2pAckSuccessDesc', {
              num: inst.installmentNumber,
              amount: formatMoney(ackAmount, ccy),
            })
          );
        },
      });
    } else {
      setModal({
        mode: 'confirm',
        tone: 'red',
        title: t('p2pDisputeInstTitle', { num: inst.installmentNumber, name: loan.borrowerName }),
        description: t('p2pDisputeInstDesc'),
        details: [
          { label: t('detailLoanBorrower'), value: `${loan.id} · ${loan.borrowerName}` },
          { label: t('detailTxNumber'), value: txNo },
        ],
        inputLabel: t('correctionNoteBorrower'),
        inputPlaceholder: t('p2pDisputePlaceholder'),
        inputRequired: true,
        inputMultiline: true,
        confirmLabel: t('p2pDisputeBtn'),
        run: async (note) => {
          await api.acknowledgeP2pInstallment(
            loan.id,
            inst.installmentNumber,
            'dispute',
            note.trim(),
            submission?.id
          );
          setModal(null);
          await Promise.all([
            onRefresh(),
            queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.p2pAssignments() }),
          ]);
          toast.warning(
            t('p2pDisputedTitle'),
            t('p2pDisputedDesc', { num: inst.installmentNumber, name: loan.borrowerName })
          );
        },
      });
    }
  }
  function handleRequestReschedule(loanId: string, e: FormEvent) {
    e.preventDefault();
    const months = Number(rescheduleMonths);
    const reason = rescheduleReason.trim();
    if (!reason || reason.length < 6) {
      showNotice(
        'red',
        t('reasonShortTitle'),
        t('reasonShortDesc')
      );
      return;
    }

    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('confirmRescheduleTitle', { id: loanId }),
      description: t('confirmRescheduleDesc'),
      details: [
        { label: t('detailLoanId'), value: loanId },
        { label: t('detailRequestedMonths'), value: t('monthsCount', { count: months }) },
        { label: t('detailReason'), value: reason },
      ],
      confirmLabel: t('submitRescheduleBtn'),
      run: async () => {
        await api.requestLoanReschedule(loanId, {
          requestedMonths: months,
          reason,
        });
        setRescheduleOpen(false);
        setRescheduleReason('');
        setModal(null);
        await onRefresh();
        toast.success(
          t('rescheduleSubmittedTitle'),
          t('rescheduleSubmittedDesc', { id: loanId })
        );
      },
    });
  }

  function confirmReviewReschedule(loanId: string, decision: 'approve' | 'reject') {
    setModal({
      mode: 'confirm',
      tone: decision === 'approve' ? 'emerald' : 'red',
      title:
        decision === 'approve'
          ? t('approveRescheduleTitle', { id: loanId })
          : t('declineRescheduleTitle', { id: loanId }),
      description:
        decision === 'approve'
          ? t('approveRescheduleDesc')
          : t('declineRescheduleDesc'),
      confirmLabel: decision === 'approve' ? t('approveRescheduleBtn') : t('declineRescheduleBtn'),
      run: async () => {
        await api.reviewLoanReschedule(loanId, decision);
        setModal(null);
        await onRefresh();
        if (decision === 'approve') {
          toast.success(
            t('rescheduleApprovedTitle'),
            t('rescheduleApprovedDesc', { id: loanId })
          );
        } else {
          toast.warning(
            t('rescheduleDeclinedTitle'),
            t('rescheduleDeclinedDesc', { id: loanId })
          );
        }
      },
    });
  }

  function confirmVerifyInstallment(
    loan: LoanRequest,
    installmentNumber: number,
    decision: 'approve' | 'reject',
    submission?: InstallmentSubmissionEntry
  ) {
    const inst = loan.installments.find((i) => i.installmentNumber === installmentNumber);
    const txNo =
      submission?.decryptedReceipt?.referenceId ||
      submission?.maskedReference ||
      inst?.decryptedReceipt?.referenceId ||
      inst?.maskedReference ||
      '—';
    const providerLabel = submission?.repaymentProvider || inst?.repaymentProvider || '—';
    const amountValue = submission?.amount ?? inst?.amount ?? 0;
    if (decision === 'approve') {
      setModal({
        mode: 'confirm',
        tone: 'emerald',
        title: t('acceptInstTitle', { num: installmentNumber }),
        description: t('acceptInstDesc'),
        details: [
          { label: t('detailLoanBorrower'), value: `${loan.id} · ${loan.borrowerName}` },
          { label: t('detailInstAmount'), value: formatMoney(amountValue, ccy) },
          { label: t('detailProvider'), value: providerLabel },
          { label: t('detailTxNumber'), value: txNo },
        ],
        confirmLabel: t('acceptCreditBtn'),
        run: async () => {
          await api.verifyInstallmentRepayment(
            loan.id,
            installmentNumber,
            'approve',
            undefined,
            submission?.id
          );
          setModal(null);
          await onRefresh();
          toast.success(
            t('instVerifiedTitle', { num: installmentNumber }),
            t('instVerifiedDesc', { num: installmentNumber, txNo })
          );
        },
      });
    } else {
      setModal({
        mode: 'confirm',
        tone: 'red',
        title: t('denyInstTitle', { num: installmentNumber }),
        description: t('denyInstDesc'),
        details: [
          { label: t('detailLoanBorrower'), value: `${loan.id} · ${loan.borrowerName}` },
          { label: t('detailTxNumber'), value: txNo },
        ],
        inputLabel: t('correctionNoteBorrower'),
        inputPlaceholder: t('correctionNotePlaceholder'),
        inputRequired: true,
        inputMultiline: true,
        confirmLabel: t('denySendNoteBtn'),
        run: async (note) => {
          await api.verifyInstallmentRepayment(
            loan.id,
            installmentNumber,
            'reject',
            note,
            submission?.id
          );
          setModal(null);
          await onRefresh();
          toast.warning(
            t('instDeniedTitle', { num: installmentNumber }),
            t('instDeniedDesc', { num: installmentNumber, name: loan.borrowerName })
          );
        },
      });
    }
  }

  function confirmQuickLoanVote(loan: LoanRequest, decision: 'upvote' | 'downvote') {
    setModal({
      mode: 'confirm',
      tone: decision === 'upvote' ? 'emerald' : 'red',
      title:
        decision === 'upvote'
          ? t('confirmUpvoteTitle', { id: loan.id })
          : t('confirmDownvoteTitle', { id: loan.id }),
      description: t('secretBallotDesc'),
      details: [
        { label: t('detailBorrower'), value: `${loan.borrowerName} (${loan.borrowerCode})` },
        { label: t('detailRequestedAmount'), value: formatMoney(loan.amount, ccy) },
        { label: t('detailPurpose'), value: loan.purpose },
      ],
      confirmLabel: decision === 'upvote' ? t('castSecretUpvote') : t('castSecretDownvote'),
      run: async () => {
        await api.voteLoan(loan.id, decision);
        setModal(null);
        await onRefresh();
        toast.success(
          t('ballotRecordedTitle'),
          decision === 'upvote'
            ? t('ballotRecordedUpvote', { id: loan.id })
            : t('ballotRecordedDownvote', { id: loan.id })
        );
      },
    });
  }

  function confirmShuraReview(loan: LoanRequest, decision: 'approve' | 'decline') {
    const appId = loan.applicationId || loan.id;
    const approvalsSoFar = (loan.shuraReviews || []).filter(
      (r) => r.decision === 'approve' && r.round === (loan.shuraReviewRound || 1)
    ).length;
    const reqSigs = Math.max(5, loan.shuraRequiredSignatures || 5);

    setModal({
      mode: 'confirm',
      tone: decision === 'approve' ? 'emerald' : 'red',
      title:
        decision === 'approve'
          ? t('shuraApproveTitle', { id: appId })
          : t('shuraDeclineTitle', { id: appId }),
      description:
        decision === 'approve'
          ? t('shuraApproveDesc', {
              name: loan.borrowerName,
              count: approvalsSoFar + 1,
              total: reqSigs,
            })
          : t('shuraDeclineDesc', { name: loan.borrowerName }),
      details: [
        { label: t('detailApplication'), value: appId },
        { label: t('detailBorrower'), value: `${loan.borrowerName} (${loan.borrowerCode})` },
        { label: t('detailAmount'), value: formatMoney(loan.amount, ccy) },
        { label: t('shuraSignaturesLabel'), value: `${approvalsSoFar} / ${reqSigs}` },
      ],
      confirmLabel:
        decision === 'approve' ? t('shuraConfirmSignBtn') : t('shuraConfirmDeclineBtn'),
      inputLabel: decision === 'decline' ? t('shuraDeclineReasonLabel') : t('shuraOptionalNoteLabel'),
      inputPlaceholder:
        decision === 'decline'
          ? t('shuraDeclineReasonPlaceholder')
          : t('shuraOptionalNotePlaceholder'),
      inputRequired: decision === 'decline',
      inputMultiline: true,
      run: async (inputValue) => {
        await api.shuraReviewLoan(loan.id, {
          decision,
          reason: inputValue.trim() || undefined,
        });
        setModal(null);
        await onRefresh();
        toast.success(
          decision === 'approve' ? t('shuraSignedToastTitle') : t('shuraDeclinedToastTitle'),
          decision === 'approve'
            ? t('shuraSignedToastDesc', { id: appId })
            : t('shuraDeclinedToastDesc', { id: appId })
        );
      },
    });
  }

  function buildAccountsBreakdown(loanAmount: number): {
    ok: boolean;
    breakdown?: Partial<FundSourceAllocationBreakdown>;
  } {
    if (disbFundingSource !== 'mixed') {
      return { ok: true, breakdown: undefined };
    }
    const s = Math.max(0, Number(disbSplitSavings) || 0);
    const r = Math.max(0, Number(disbSplitRefunds) || 0);
    const c = Math.max(0, Number(disbSplitCentral) || 0);
    if (Math.abs(s + r + c - loanAmount) > 0.05) {
      toast.error(
        t('mixedSplitInvalidTitle'),
        t('mixedSplitInvalidDesc', { total: formatMoney(loanAmount, ccy) })
      );
      return { ok: false };
    }
    return {
      ok: true,
      breakdown: {
        fromMonthlyContributions: s,
        fromInstallmentRefunds: r,
        fromCentralOwnFund: c,
      },
    };
  }

  async function handleSaveAccountsDecision(loan: LoanRequest) {
    const breakdownRes = buildAccountsBreakdown(loan.amount);
    if (!breakdownRes.ok) return;
    setDecisionBusyId(loan.id);
    try {
      await api.accountsDecisionLoan(loan.id, {
        action: 'approve_allocate',
        settlementChannel: disbSettlementChannel,
        fundingSource: disbFundingSource,
        fundingBreakdown: breakdownRes.breakdown,
        note: disbNotes.trim() || undefined,
      });
      await onRefresh();
      toast.success(
        t('accountsDecisionSavedTitle'),
        t('accountsDecisionSavedDesc', { id: loan.applicationId || loan.id })
      );
    } catch (err) {
      toast.error(
        t('actionFailed'),
        err instanceof Error ? err.message : t('unexpectedError')
      );
    } finally {
      setDecisionBusyId(null);
    }
  }

  function confirmDeferLoan(loan: LoanRequest) {
    const appId = loan.applicationId || loan.id;
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('deferLoanTitle', { id: appId }),
      description: t('deferLoanDesc', { name: loan.borrowerName, amount: formatMoney(loan.amount, ccy) }),
      details: [
        { label: t('detailBorrower'), value: `${loan.borrowerName} (${loan.borrowerCode})` },
        { label: t('detailAmount'), value: formatMoney(loan.amount, ccy) },
      ],
      inputLabel: t('deferReasonLabel'),
      inputPlaceholder: t('deferReasonPlaceholder'),
      inputRequired: false,
      inputMultiline: true,
      confirmLabel: t('deferConfirmBtn'),
      run: async (note) => {
        await api.accountsDecisionLoan(loan.id, {
          action: 'defer_next_month',
          note: note.trim() || undefined,
        });
        setDisbursingLoanId(null);
        setModal(null);
        await onRefresh();
        toast.warning(t('loanDeferredToastTitle'), t('loanDeferredToastDesc', { id: appId }));
      },
    });
  }

  function confirmReactivateDeferred(loan: LoanRequest) {
    const appId = loan.applicationId || loan.id;
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('reactivateDeferredTitle', { id: appId }),
      description: t('reactivateDeferredDesc', { name: loan.borrowerName }),
      confirmLabel: t('reactivateDeferredBtn'),
      run: async () => {
        await api.accountsDecisionLoan(loan.id, { action: 'reactivate_deferred' });
        setModal(null);
        await onRefresh();
        toast.success(t('loanReactivatedToastTitle'), t('loanReactivatedToastDesc', { id: appId }));
      },
    });
  }

  function confirmBatchPriorityDefer() {
    if (!monthlyLiquidityPlan) return;
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('batchDeferTitle'),
      description: t('batchDeferDesc', {
        shortfall: formatMoney(monthlyLiquidityPlan.shortfallAmount, ccy),
      }),
      confirmLabel: t('batchDeferConfirmBtn'),
      run: async () => {
        setBatchDeferBusy(true);
        try {
          const res = await api.accountsPriorityDeferLoans();
          setModal(null);
          await onRefresh();
          toast.warning(
            t('batchDeferredToastTitle'),
            t('batchDeferredToastDesc', { count: res.deferredLoans.length })
          );
        } finally {
          setBatchDeferBusy(false);
        }
      },
    });
  }

  async function submitAccountsDisbursement(e: FormEvent, loan: LoanRequest) {
    e.preventDefault();
    const isP2p = disbSettlementChannel === 'p2p';
    const hasP2pAckFunding = (loan.p2pFundedAmount || 0) > 0;
    if (!isP2p && (!disbTrxId.trim() || disbTrxId.trim().length < 3)) {
      toast.error(t('disburseTrxRequiredTitle'), t('disburseTrxRequiredDesc'));
      return;
    }
    if (isP2p && !hasP2pAckFunding && disbTrxId.trim().length < 3) {
      toast.error(t('disburseTrxRequiredTitle'), t('p2pDisburseRefRequiredDesc'));
      return;
    }
    const breakdownRes = buildAccountsBreakdown(loan.amount);
    if (!breakdownRes.ok) return;

    setDisbBusy(true);
    try {
      const res = await api.accountsDisburseLoan(loan.id, {
        channel: disbChannel,
        provider: disbProvider,
        transactionNumber: disbTrxId.trim() || undefined,
        notes: disbNotes.trim() || undefined,
        settlementChannel: disbSettlementChannel,
        fundingSource: disbFundingSource,
        fundingBreakdown: breakdownRes.breakdown,
      });
      setDisbursingLoanId(null);
      setDisbTrxId('');
      setDisbNotes('');
      await onRefresh();
      const firstDue =
        res.loan.installments[0]?.dueDate ||
        computeInstallmentDueDate(new Date(), 1, config?.monthlyDueDay ?? 10);
      toast.success(
        t('disbursedSuccessTitle', { id: res.loan.applicationId || res.loan.id }),
        t('disbursedSuccessDesc', { date: formatShortDate(firstDue) })
      );
    } catch (err) {
      toast.error(
        t('disburseFailedTitle'),
        err instanceof Error ? err.message : t('disburseFailedDesc')
      );
    } finally {
      setDisbBusy(false);
    }
  }

  const isBorrowerLoan = (l: LoanRequest) =>
    l.borrowerId === user.id || (Boolean(user.memberCode) && l.borrowerCode === user.memberCode);
  const myLoanIncomingP2pAssignments = useMemo(
    () =>
      allP2pAssignments.filter(
        (a) =>
          a.recipientUserId === user.id &&
          a.status !== 'cancelled' &&
          a.status !== 'completed'
      ),
    [allP2pAssignments, user.id]
  );

  const myIncomingP2pInstallments = (() => {
    const out: Array<{
      loan: LoanRequest;
      inst: InstallmentItem;
      submission?: InstallmentSubmissionEntry;
      installmentNumbers: number[];
      totalAmount: number;
    }> = [];
    const batchIdxMap = new Map<string, number>();

    for (const loan of effectiveLoans) {
      for (const inst of loan.installments) {
        const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
        if (subs.length > 0) {
          for (const sub of subs) {
            if (sub.status !== 'awaiting_recipient_ack' || sub.p2pRecipientUserId !== user.id) {
              continue;
            }
            if (sub.batchGroupId) {
              const key = `${loan.id}:${sub.batchGroupId}:${sub.p2pAssignmentId || sub.p2pTargetLoanId || ''}`;
              const existingIdx = batchIdxMap.get(key);
              if (existingIdx !== undefined) {
                out[existingIdx].totalAmount = round2(out[existingIdx].totalAmount + sub.amount);
                if (!out[existingIdx].installmentNumbers.includes(inst.installmentNumber)) {
                  out[existingIdx].installmentNumbers.push(inst.installmentNumber);
                  out[existingIdx].installmentNumbers.sort((a, b) => a - b);
                }
                continue;
              }
              batchIdxMap.set(key, out.length);
            }
            out.push({
              loan,
              inst,
              submission: sub,
              installmentNumbers: [inst.installmentNumber],
              totalAmount: sub.amount,
            });
          }
        } else if (inst.status === 'awaiting_recipient_ack' && inst.p2pRecipientUserId === user.id) {
          out.push({
            loan,
            inst,
            submission: undefined,
            installmentNumbers: [inst.installmentNumber],
            totalAmount: inst.amount,
          });
        }
      }
    }
    return out;
  })();

  const myReturnedShuraLoans = !isAdmin
    ? effectiveLoans.filter((l) => isBorrowerLoan(l) && l.status === 'shura_declined')
    : [];

  const shuraPendingLoans = isShuraMember
    ? effectiveLoans.filter((l) => l.status === 'pending_shura_review' && l.borrowerId !== user.id)
    : [];

  const accountsPendingLoans = canActAsAccounts
    ? effectiveLoans.filter(
        (l) =>
          (l.status === 'pending_accounts_decision' ||
            l.status === 'approved_pending_disbursement' ||
            l.status === 'deferred_next_month') &&
          (isAdmin || l.borrowerId !== user.id)
      )
    : [];

  const visibleLoans = scope === 'mine' ? effectiveLoans.filter(isBorrowerLoan) : effectiveLoans;
  const activeSelectedLoan =
    visibleLoans.find((l) => l.id === selectedLoanId) || visibleLoans[0] || null;

  const savingsCapPct =
    typeof config?.loanSavingsCapPct === 'number' && config.loanSavingsCapPct > 0
      ? config.loanSavingsCapPct
      : 75;
  const hardLoanCap = Math.min(config?.maxLoanAmount || 50000, 50000);
  const memberTotalSavings = eligibility?.memberTotalSavings ?? 0;
  const effectiveMaxLoanAmount = eligibility?.effectiveMaxLoanAmount ?? 0;
  const borrowingLimitPct =
    hardLoanCap > 0
      ? Math.min(100, Math.round((effectiveMaxLoanAmount / hardLoanCap) * 100))
      : 0;

  const myActiveOrPendingLoan =
    effectiveLoans.find(
      (l) =>
        isBorrowerLoan(l) &&
        [
          'pending_manager_review',
          'pending_shura_review',
          'pending_vote',
          'pending_accounts_decision',
          'approved_pending_disbursement',
          'deferred_next_month',
          'active',
        ].includes(l.status)
    ) ||
    (eligibility?.activeLoanId
      ? effectiveLoans.find(
          (l) => l.id === eligibility.activeLoanId && l.status !== 'rejected' && l.status !== 'repaid'
        ) || null
      : null);

  const hasSyncedEligibilityActive = Boolean(
    !myActiveOrPendingLoan && eligibility && !eligibility.noActiveLoan && eligibility.activeLoanId
  );

  let loanProgressPct = 0;
  let loanProgressCaption = t('progressNone');
  let loanBarColorClass = 'bg-slate-400 dark:bg-slate-600';

  if (myActiveOrPendingLoan) {
    if (myActiveOrPendingLoan.status === 'pending_shura_review') {
      const round = myActiveOrPendingLoan.shuraReviewRound || 1;
      const reqSigs = Math.max(5, myActiveOrPendingLoan.shuraRequiredSignatures || 5);
      const sigs =
        myActiveOrPendingLoan.shuraVotesCount ??
        (myActiveOrPendingLoan.shuraReviews || []).filter(
          (r) => r.decision === 'approve' && r.round === round
        ).length;
      loanProgressPct = Math.min(85, Math.max(15, Math.round((sigs / Math.max(1, reqSigs)) * 80)));
      loanProgressCaption = t('progressShuraReview', { count: sigs, total: reqSigs });
      loanBarColorClass = 'bg-amber-500';
    } else if (myActiveOrPendingLoan.status === 'pending_manager_review') {
      loanProgressPct = 30;
      loanProgressCaption = t('progressManager');
      loanBarColorClass = 'bg-amber-500';
    } else if (myActiveOrPendingLoan.status === 'pending_vote') {
      const revealed = Boolean(myActiveOrPendingLoan.voteResultRevealed);
      const approveCount =
        myActiveOrPendingLoan.approveCount ??
        myActiveOrPendingLoan.votes.filter((v) => v.decision === 'approve').length;
      if (revealed || isAdmin) {
        loanProgressPct = Math.min(
          100,
          Math.round((approveCount / Math.max(1, myActiveOrPendingLoan.requiredApprovals)) * 100)
        );
        loanProgressCaption = t('progressBallotRevealed', {
          approved: approveCount,
          required: myActiveOrPendingLoan.requiredApprovals,
          pct: loanProgressPct,
        });
      } else {
        const cast = myActiveOrPendingLoan.totalVotesCast ?? myActiveOrPendingLoan.votes.length;
        loanProgressPct = Math.min(
          95,
          Math.round((cast / Math.max(1, myActiveOrPendingLoan.totalEligibleVoters)) * 100)
        );
        loanProgressCaption = t('progressBallotSecret', { cast });
      }
      loanBarColorClass = 'bg-amber-500';
    } else if (myActiveOrPendingLoan.status === 'pending_accounts_decision') {
      loanProgressPct = 90;
      loanProgressCaption = t('progressAccountsDecision');
      loanBarColorClass = 'bg-amber-500';
    } else if (myActiveOrPendingLoan.status === 'deferred_next_month') {
      loanProgressPct = 85;
      loanProgressCaption = t('progressDeferredNextMonth', {
        month: myActiveOrPendingLoan.deferredToMonth
          ? formatBillingMonth(myActiveOrPendingLoan.deferredToMonth)
          : t('nextMonthFallback'),
      });
      loanBarColorClass = 'bg-amber-500';
    } else if (myActiveOrPendingLoan.status === 'approved_pending_disbursement') {
      loanProgressPct = 100;
      loanProgressCaption = t('progressApprovedDisburse');
      loanBarColorClass = 'bg-teal-600 dark:bg-teal-500';
    } else if (myActiveOrPendingLoan.status === 'active') {
      const paidInstallments = myActiveOrPendingLoan.installments.filter(
        (i) => i.status === 'paid'
      ).length;
      loanProgressPct =
        myActiveOrPendingLoan.amount > 0
          ? Math.min(
              100,
              Math.round((myActiveOrPendingLoan.totalRepaid / myActiveOrPendingLoan.amount) * 100)
            )
          : 0;
      loanProgressCaption = t('progressActiveRepaid', {
        repaid: formatMoney(myActiveOrPendingLoan.totalRepaid, ccy),
        total: formatMoney(myActiveOrPendingLoan.amount, ccy),
        paid: paidInstallments,
        count: myActiveOrPendingLoan.installments.length,
        pct: loanProgressPct,
      });
      loanBarColorClass = 'bg-emerald-600';
    }
  } else if (hasSyncedEligibilityActive && eligibility?.activeLoanId) {
    loanProgressPct = 30;
    loanProgressCaption = eligibility.reasons[0] || t('progressQueued');
    loanBarColorClass = 'bg-amber-500';
  }

  return (
    <div className="space-y-6">
      {myLoanIncomingP2pAssignments.length > 0 && (
        <section className="rounded-2xl border border-emerald-200/85 dark:border-emerald-800/65 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 sm:p-5 space-y-3 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span>
                {tP2pResp('applicantSectionTitle', { count: myLoanIncomingP2pAssignments.length })}
              </span>
            </div>
            <span className="text-xs text-slate-600 dark:text-slate-300">
              {tP2pResp('applicantSectionSubtitle')}
            </span>
          </div>
          <div className="divide-y divide-emerald-200/60 dark:divide-emerald-900/50">
            {myLoanIncomingP2pAssignments.map((a) => {
              const d = a.assigneePaymentDetails;
              return (
                <div key={a.id} className="py-3 first:pt-1 last:pb-1 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold text-slate-900 dark:text-white">
                      <span>{a.payerName}</span>
                      <span className="font-mono text-slate-500 dark:text-slate-400 font-normal">
                        ({a.payerCode})
                      </span>
                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                      <span className="font-mono text-emerald-800 dark:text-emerald-300">
                        {formatMoney(a.assignedAmount, ccy)}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                      <span className="font-normal text-slate-600 dark:text-slate-300">
                        {a.paymentType === 'contribution'
                          ? tP2pResp('savingsTypeLabel')
                          : tP2pResp('kistiTypeLabel')}
                      </span>
                      {(a.targetApplicationId || a.targetLoanId) && (
                        <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                          · {a.targetApplicationId || a.targetLoanId}
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-xs font-semibold ${
                        a.assigneeNeedsReassignment
                          ? 'text-rose-700 dark:text-rose-300'
                          : d
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : a.status === 'submitted'
                              ? 'text-sky-700 dark:text-sky-400'
                              : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {a.assigneeNeedsReassignment
                        ? tP2pResp('statusReassignRequested')
                        : d
                          ? tP2pResp('statusDetailsReceived')
                          : a.status === 'submitted'
                            ? tP2pResp('statusTransferSubmitted')
                            : tP2pResp('statusAwaitingResponse')}
                    </span>
                  </div>

                  {a.assigneeNeedsReassignment ? (
                    <p className="text-rose-700 dark:text-rose-300">
                      {tP2pResp('applicantReassignNotice')}
                      {a.assigneeResponseMessage ? ` “${a.assigneeResponseMessage}”` : ''}
                    </p>
                  ) : (
                    <>
                      {a.assigneeResponseMessage && (
                        <p className="text-slate-700 dark:text-slate-200">
                          “{a.assigneeResponseMessage}”
                        </p>
                      )}
                      {d && (
                        <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-800/70 bg-white/85 dark:bg-slate-900/70 p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-slate-700 dark:text-slate-200">
                          <div>
                            <span className="text-slate-500 dark:text-slate-400">
                              {tP2pResp('channelShort')}:{' '}
                            </span>
                            <span className="font-medium uppercase">{d.channel}</span> ·{' '}
                            <span className="font-medium">{d.providerName}</span>
                          </div>
                          <div className="font-mono">
                            <span className="text-slate-500 dark:text-slate-400 font-sans">
                              {tP2pResp('accountShort')}:{' '}
                            </span>
                            {d.senderAccount}
                          </div>
                          {d.referenceId && (
                            <div className="font-mono">
                              <span className="text-slate-500 dark:text-slate-400 font-sans">
                                {tP2pResp('refShort')}:{' '}
                              </span>
                              {d.referenceId}
                            </div>
                          )}
                          {d.plannedDate && (
                            <div className="font-mono">
                              <span className="text-slate-500 dark:text-slate-400 font-sans">
                                {tP2pResp('plannedDateShort')}:{' '}
                              </span>
                              {d.plannedDate}
                            </div>
                          )}
                          {d.note && (
                            <div className="sm:col-span-2 text-slate-600 dark:text-slate-300">
                              {d.note}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
      {myIncomingP2pInstallments.length > 0 && (
        <section className="amanah-card-sky border border-sky-200/85 dark:border-sky-800/60 backdrop-blur-xl ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 space-y-3 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-sky-900 dark:text-sky-200">
              <ArrowRightLeft className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
              <span>{t('incomingP2pHeading', { count: myIncomingP2pInstallments.length })}</span>
            </div>
            <span className="text-xs text-slate-600 dark:text-slate-300">
              {t('incomingP2pDesc')}
            </span>
          </div>
          <div className="divide-y divide-sky-200/60 dark:divide-sky-900/50">
            {myIncomingP2pInstallments.map(({ loan, inst, submission, installmentNumbers, totalAmount }) => {
              const txNo =
                submission?.decryptedReceipt?.referenceId ||
                submission?.maskedReference ||
                inst.decryptedReceipt?.referenceId ||
                inst.maskedReference ||
                '—';
              const entryAmount = totalAmount;
              const batchSubmission =
                submission && installmentNumbers.length > 1
                  ? { ...submission, amount: totalAmount }
                  : submission;
              const channelLabel = (submission?.repaymentChannel || inst.repaymentChannel || 'mfs').toUpperCase();
              const providerLabel = submission?.repaymentProvider || inst.repaymentProvider || '—';
              const targetAppLabel =
                submission?.p2pTargetApplicationId || inst.p2pTargetApplicationId;
              return (
                <div
                  key={`${loan.id}#${submission?.batchGroupId || inst.installmentNumber}#${submission?.id || 'main'}`}
                  className="py-3 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                      <span>{loan.borrowerName} ({loan.borrowerCode})</span>
                      <span>·</span>
                      <span className="font-mono text-emerald-700 dark:text-emerald-400">
                        {formatMoney(entryAmount, ccy)}
                      </span>
                      <span>·</span>
                      <span className="font-mono text-slate-600 dark:text-slate-300">
                        {installmentNumbers.length > 1
                          ? `${t('kistiGroupShort')} ${installmentNumbers.map((n) => `#${n}`).join(', ')}`
                          : t('installmentRowTitle', { num: inst.installmentNumber })}
                      </span>
                    </div>
                    <div className="font-mono text-slate-600 dark:text-slate-300">
                      {channelLabel} · {providerLabel} · Tx #{txNo}
                      {targetAppLabel ? ` · ${targetAppLabel}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() => confirmP2pInstallmentAck(loan, inst, 'acknowledge', batchSubmission)}
                      className="min-h-[40px] sm:min-h-0 px-3.5 py-2 sm:py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('p2pConfirmReceiptBtn')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() => confirmP2pInstallmentAck(loan, inst, 'dispute', batchSubmission)}
                      className="min-h-[40px] sm:min-h-0 px-3.5 py-2 sm:py-1.5 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-600 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('p2pDisputeShortBtn')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {!isAdmin && myAssignedP2pInstallments.length > 0 && (() => {
        const myActiveLoan = effectiveLoans.find(
          (l) => l.borrowerId === user.id && l.status === 'active'
        );
        const currentYm = getDhakaCurrentYearMonth().monthKey;
        const myDueInstsForCentral = myActiveLoan
          ? myActiveLoan.installments.filter(
              (inst) =>
                getInstallmentRemainingDueBeforeP2p(inst) > 0 &&
                (inst.status === 'overdue' || (inst.dueDate || '').slice(0, 7) <= currentYm)
            )
          : [];
        const totalCentralRemForKisti = round2(
          myDueInstsForCentral.reduce((s, inst) => {
            const rem = getInstallmentRemainingDueBeforeP2p(inst);
            const open = myOpenP2pByInst.get(inst.installmentNumber) || 0;
            return s + Math.max(0, rem - open);
          }, 0)
        );
        return (
        <section className="rounded-2xl border border-emerald-200/90 dark:border-emerald-900/60 bg-emerald-50/75 dark:bg-emerald-950/25 p-4 sm:p-5 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-emerald-950 dark:text-emerald-100">
                <ArrowRightLeft className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                <span>{t('assignedP2pHeading', { count: myAssignedP2pInstallments.length })}</span>
              </div>
              <p className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
                {t('assignedP2pDesc')}
              </p>
            </div>
          </div>
          <div className="divide-y divide-emerald-200/70 dark:divide-emerald-900/50 border-t border-emerald-200/70 dark:border-emerald-900/50 -mx-4 sm:-mx-5 px-4 sm:px-5">
            {myAssignedP2pInstallments.map((directive) => {
              const accountText =
                directive.recipientAccountFull || directive.recipientAccountMasked || '';
              const copyKey = `loan-dir-${directive.id}`;
              return (
                <div
                  key={directive.id}
                  className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                      <span>
                        {t('assignedP2pRecipientLine', {
                          name: directive.recipientName,
                          code: directive.recipientCode,
                        })}
                      </span>
                      <span>·</span>
                      <span className="font-mono text-emerald-700 dark:text-emerald-400">
                        {formatMoney(directive.assignedAmount, ccy)}
                      </span>
                      {directive.isPartial && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                          {t('partialBadge')}
                        </span>
                      )}
                      {directive.installmentNumbers && directive.installmentNumbers.length > 1 ? (
                        <>
                          <span>·</span>
                          <span className="font-mono text-slate-600 dark:text-slate-300">
                            {t('kistiGroupShort')} {directive.installmentNumbers.map((n) => `#${n}`).join(', ')}
                          </span>
                        </>
                      ) : directive.installmentNumber ? (
                        <>
                          <span>·</span>
                          <span className="font-mono text-slate-600 dark:text-slate-300">
                            {t('installmentRowTitle', { num: directive.installmentNumber })}
                          </span>
                        </>
                      ) : null}
                      <span>·</span>
                      <span className="font-mono text-sky-700 dark:text-sky-400">
                        {directive.targetApplicationId || directive.targetLoanId}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-slate-700 dark:text-slate-300">
                      <span>
                        {(directive.recipientChannel || 'mfs').toUpperCase()} ·{' '}
                        {directive.recipientProvider || '—'} ·{' '}
                        <strong>{accountText || '—'}</strong>
                      </span>
                      {accountText && (
                        <button
                          type="button"
                          onClick={() => copyP2pAccount(accountText, copyKey)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white/90 dark:bg-[#021923] text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60 font-sans text-xs font-medium cursor-pointer"
                        >
                          {copiedAccountKey === copyKey ? (
                            <>
                              <Check className="w-3 h-3" aria-hidden="true" />
                              <span>{t('copiedShort')}</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" aria-hidden="true" />
                              <span>{t('copyAccountBtn')}</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                    {directive.note && (
                      <p className="text-slate-700 dark:text-slate-200 whitespace-pre-line break-words">
                        <span className="font-semibold text-emerald-900 dark:text-emerald-300">
                          {t('committeeNoteLabel')}:
                        </span>{' '}
                        {directive.note}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openRepayForP2pDirective(directive)}
                      className="min-h-[40px] sm:min-h-0 px-3.5 py-2 sm:py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('payP2pDirectiveBtn')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {myActiveLoan && totalCentralRemForKisti > 0 && (
            <div className="pt-2 border-t border-emerald-200/75 dark:border-emerald-900/50 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900 dark:text-emerald-200">
              <span>
                {t('remainderCentralKistiNotice', {
                  amount: formatMoney(totalCentralRemForKisti, ccy),
                })}
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedLoanId(myActiveLoan.id);
                  if (myDueInstsForCentral.length > 1) {
                    openConsolidatedRepayForm(myActiveLoan, myDueInstsForCentral);
                  } else if (myDueInstsForCentral[0]) {
                    const inst = myDueInstsForCentral[0];
                    openRepayInstallmentForm(
                      myActiveLoan.id,
                      inst.installmentNumber,
                      getInstallmentRemainingDueBeforeP2p(inst),
                      myOpenP2pByInst.get(inst.installmentNumber) || 0
                    );
                  }
                }}
                className="px-3 py-1 rounded-lg border border-emerald-400/70 dark:border-emerald-700 bg-white/90 dark:bg-[#021923] text-emerald-800 dark:text-emerald-300 font-semibold hover:bg-emerald-100/70 cursor-pointer"
              >
                {t('payCentralKistiRemainderBtn')}
              </button>
            </div>
          )}
        </section>
        );
      })()}

      {myReturnedShuraLoans.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-rose-800 dark:text-rose-200 px-1">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
            <span>{t('shuraReturnedBannerTitle')}</span>
          </div>
          <div className="space-y-2.5">
            {myReturnedShuraLoans.map((loan) => {
              const appId = loan.applicationId || loan.id;
              return (
                <article
                  key={loan.id}
                  className="p-4 sm:p-5 rounded-2xl border border-rose-200/90 dark:border-rose-900/55 bg-rose-50/75 dark:bg-rose-950/30 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-2xs"
                >
                  <div className="space-y-1 text-xs min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                      <span className="font-mono text-rose-700 dark:text-rose-400">{appId}</span>
                      <span>·</span>
                      <span className="font-mono">{formatMoney(loan.amount, ccy)}</span>
                      <span>·</span>
                      <span>{loan.purpose}</span>
                    </div>
                    {loan.shuraDeclineSummary && (
                      <p className="text-rose-800 dark:text-rose-300 leading-relaxed">
                        <strong>{t('declinedByShuraLabel')}:</strong> “
                        {loan.shuraDeclineSummary.reason}”
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setDossierLoan(loan)}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('previewDossierBtn')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setModal({
                          mode: 'confirm',
                          tone: 'emerald',
                          title: t('appealModalTitle', { id: appId }),
                          description: t('appealModalDesc'),
                          details: [
                            { label: t('detailApplication'), value: appId },
                            { label: t('detailAmount'), value: formatMoney(loan.amount, ccy) },
                            ...(loan.shuraDeclineSummary?.reason
                              ? [
                                  {
                                    label: t('declinedByShuraLabel'),
                                    value: loan.shuraDeclineSummary.reason,
                                  },
                                ]
                              : []),
                          ],
                          inputLabel: t('appealNoteLabel'),
                          inputPlaceholder: t('appealNotePlaceholder'),
                          inputRequired: true,
                          inputMultiline: true,
                          confirmLabel: t('appealConfirmBtn'),
                          run: async (appealNote) => {
                            await api.appealLoan(loan.id, appealNote.trim());
                            setModal(null);
                            await onRefresh();
                            toast.success(
                              t('appealSentTitle'),
                              t('appealSentDesc', { id: appId })
                            );
                          },
                        })
                      }
                      className="px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('appealReconsiderBtn')}</span>
                    </button>
                    {onResubmitLoan && (
                      <button
                        type="button"
                        onClick={() => onResubmitLoan(loan)}
                        className="px-3 py-1.5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 text-xs font-medium hover:bg-emerald-50 dark:hover:bg-emerald-950/30 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <span>{t('reviseResubmitBtn')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setModal({
                          mode: 'confirm',
                          tone: 'amber',
                          title: t('ackDismissTitle', { id: appId }),
                          description: t('ackDismissDesc', { id: appId }),
                          confirmLabel: t('ackDismissConfirmBtn'),
                          run: async () => {
                            await api.acknowledgeDismissLoan(loan.id);
                            setModal(null);
                            await onRefresh();
                            toast.success(
                              t('ackDismissedTitle'),
                              t('ackDismissedDesc', { id: appId })
                            );
                          },
                        })
                      }
                      className="px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-medium hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                    >
                      {t('ackDismissBtn')}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {shuraPendingLoans.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200 uppercase tracking-wider">
              <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span>{t('shuraQueueTitle', { count: shuraPendingLoans.length })}</span>
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {t('shuraFiveSignaturesHint')}
            </span>
          </div>
          <div className="space-y-2.5">
            {shuraPendingLoans.map((loan) => {
              const appId = loan.applicationId || loan.id;
              const round = loan.shuraReviewRound || 1;
              const reqSigs = Math.max(5, loan.shuraRequiredSignatures || 5);
              const roundReviews = (loan.shuraReviews || []).filter((r) => (r.round || 1) === round);
              const votesCastCount =
                loan.shuraVotesCount ?? roundReviews.filter((r) => r.decision === 'approve').length;
              const alreadySigned =
                Boolean(loan.hasCurrentUserShuraReviewed) ||
                roundReviews.some((r) => r.isSelf || r.memberId === user.id);
              const urgency = loan.urgencyLevel || 'normal';

              return (
                <article
                  key={loan.id}
                  className="p-4 sm:p-5 rounded-2xl border border-amber-200/85 dark:border-amber-900/55 bg-white/95 dark:bg-[#021923]/94 space-y-3 shadow-2xs"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1 text-xs min-w-0">
                      <div className="font-semibold text-sm text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                        <span>{loan.borrowerName} ({loan.borrowerCode})</span>
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">
                          {formatMoney(loan.amount, ccy)}
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          · {appId}
                        </span>
                        <span
                          className={`text-xs font-semibold ${
                            urgency === 'emergency'
                              ? 'text-rose-700 dark:text-rose-400'
                              : urgency === 'high'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          · {t(`urgencyLabel_${urgency}`)}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">
                        {loan.purpose} · {loan.installmentMonths} mo ({formatMoney(loan.monthlyInstallment, ccy)}/mo) · Round {round}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs font-mono text-slate-600 dark:text-slate-300">
                        <span>
                          {t('shuraSignaturesProgress', { count: votesCastCount, total: reqSigs })}
                        </span>
                        <span className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                          · {t('shuraConfidentialHint')}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setDossierLoan(loan)}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        <span>{t('previewJsonBtn')}</span>
                      </button>
                      {!alreadySigned ? (
                        <>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmShuraReview(loan, 'approve')}
                            className="px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{t('shuraSignApproveBtn')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmShuraReview(loan, 'decline')}
                            className="px-3.5 py-1.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 hover:bg-rose-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>{t('shuraDeclineBtn')}</span>
                          </button>
                        </>
                      ) : (
                        <span className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 text-xs font-semibold inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{t('shuraYouSigned')}</span>
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {(accountsPendingLoans.length > 0 || (canActAsAccounts && (fundSources || monthlyLiquidityPlan))) && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-teal-800 dark:text-teal-200 uppercase tracking-wider">
              <Landmark className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
              <span>{t('accountsQueueTitle', { count: accountsPendingLoans.length })}</span>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {t('accountsLiquidityReadout', {
                available: formatMoney(availableLiquidity, ccy),
                total: formatMoney(totalPoolAmount, ccy),
              })}
            </div>
          </div>

          {canActAsAccounts && (fundSources || monthlyLiquidityPlan) && (
            <div className="p-4 sm:p-5 rounded-2xl border border-teal-200/85 dark:border-teal-900/55 bg-white/95 dark:bg-[#021923]/94 space-y-3 shadow-2xs">
              {fundSources && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">{t('poolSavingsLabel')}</div>
                    <div className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400 text-sm">
                      {formatMoney(fundSources.monthlyContributionsAvailable, ccy)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">{t('poolRefundsLabel')}</div>
                    <div className="font-mono font-bold tabular-nums text-teal-700 dark:text-teal-400 text-sm">
                      {formatMoney(fundSources.installmentRefundsAvailable, ccy)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">{t('poolCentralLabel')}</div>
                    <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-white text-sm">
                      {formatMoney(fundSources.centralAccountCashBalance, ccy)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">{t('poolP2pLabel')}</div>
                    <div className="font-mono font-bold tabular-nums text-sky-700 dark:text-sky-400 text-sm">
                      {formatMoney(fundSources.p2pDirectSettledTotal, ccy)}
                    </div>
                  </div>
                </div>
              )}

              {monthlyLiquidityPlan && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
                      <span>
                        {t('monthlyCapacityTitle', { month: formatBillingMonth(monthlyLiquidityPlan.monthKey) })}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {t('monthlyCapacitySummary', {
                        collection: formatMoney(monthlyLiquidityPlan.monthlyTotalCollection, ccy),
                        disbursed: formatMoney(monthlyLiquidityPlan.monthlyDisbursedSoFar, ccy),
                        remaining: formatMoney(monthlyLiquidityPlan.monthlyRemainingCapacity, ccy),
                        demand: formatMoney(monthlyLiquidityPlan.queuedApprovedDemand, ccy),
                      })}
                    </div>
                    {monthlyLiquidityPlan.shortfallAmount > 0 && (
                      <div className="font-mono tabular-nums font-medium text-amber-700 dark:text-amber-400">
                        {t('monthlyShortfallWarning', {
                          shortfall: formatMoney(monthlyLiquidityPlan.shortfallAmount, ccy),
                        })}
                      </div>
                    )}
                  </div>
                  {monthlyLiquidityPlan.shortfallAmount > 0 &&
                    (monthlyLiquidityPlan.priorityQueue || []).some(
                      (q) => q.recommendedAction === 'defer_next_month'
                    ) && (
                      <button
                        type="button"
                        disabled={modalBusy || batchDeferBusy}
                        onClick={confirmBatchPriorityDefer}
                        className="px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        <CalendarClock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{t('deferShortfallByPriorityBtn')}</span>
                      </button>
                    )}
                </div>
              )}
            </div>
          )}

          {accountsPendingLoans.length > 0 && (
          <div className="space-y-2.5">
            {accountsPendingLoans.map((loan) => {
              const appId = loan.applicationId || loan.id;
              const isOpen = disbursingLoanId === loan.id;
              const payoutChannel = loan.decryptedSensitiveNotes?.channel || 'mfs';
              const payoutProvider = loan.decryptedSensitiveNotes?.provider || '-';
              const payoutAcct = loan.decryptedSensitiveNotes?.disbursementAccount || '—';
              const urgency = loan.urgencyLevel || 'normal';
              const planMatch = monthlyLiquidityPlan?.priorityQueue?.find(
                (q) => q.loanId === loan.id
              );
              const isDeferred = loan.status === 'deferred_next_month';
              return (
                <article
                  key={loan.id}
                  className="p-4 sm:p-5 rounded-2xl border border-teal-200/85 dark:border-teal-900/55 bg-white/95 dark:bg-[#021923]/94 space-y-3 shadow-2xs"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1 text-xs min-w-0">
                      <div className="font-semibold text-sm text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                        <span>{loan.borrowerName} ({loan.borrowerCode})</span>
                        <span className="font-mono text-teal-700 dark:text-teal-400">
                          {formatMoney(loan.amount, ccy)}
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          · {appId}
                        </span>
                        <StatusText status={loan.status} />
                        <span
                          className={`text-xs font-semibold ${
                            urgency === 'emergency'
                              ? 'text-rose-700 dark:text-rose-400'
                              : urgency === 'high'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          · {t(`urgencyLabel_${urgency}`)}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">
                        {t('accountsPayoutTarget')}:{' '}
                        <strong className="font-mono">
                          {payoutChannel.toUpperCase()} · {payoutProvider} · {payoutAcct}
                        </strong>
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          {t('accountsShuraVerifiedBadge', {
                            count: (loan.shuraReviews || []).filter((r) => r.decision === 'approve').length,
                          })}
                        </span>
                        {loan.accountsDecision && (
                          <span className="font-mono text-teal-700 dark:text-teal-400">
                            · {loan.accountsDecision.settlementChannel === 'p2p' ? t('settlementP2pLabel') : t('settlementCentralLabel')} · {t(`fundSource_${loan.accountsDecision.fundingSource}`)}
                          </span>
                        )}
                        {(loan.p2pFundedAmount || 0) > 0 && (
                          <span className="font-mono text-sky-700 dark:text-sky-400">
                            · {t('p2pFundedProgress', {
                              funded: formatMoney(loan.p2pFundedAmount || 0, ccy),
                              total: formatMoney(loan.amount, ccy),
                            })}
                          </span>
                        )}
                        {planMatch && !isDeferred && (
                          <span
                            className={`font-medium ${
                              planMatch.recommendedAction === 'defer_next_month'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            ·{' '}
                            {planMatch.recommendedAction === 'defer_next_month'
                              ? t('recommendDeferNextMonth')
                              : t('recommendAllocateThisMonth')}
                          </span>
                        )}
                      </div>
                      {isDeferred && (
                        <p className="text-amber-700 dark:text-amber-300">
                          {t('deferredSummaryLine', {
                            month: loan.deferredToMonth
                              ? formatBillingMonth(loan.deferredToMonth)
                              : t('nextMonthFallback'),
                            reason: loan.deferralReason || '—',
                          })}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setDossierLoan(loan)}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>{t('previewDossierBtn')}</span>
                      </button>
                      {isDeferred ? (
                        <button
                          type="button"
                          disabled={modalBusy}
                          onClick={() => confirmReactivateDeferred(loan)}
                          className="px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>{t('reactivateDeferredBtn')}</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmDeferLoan(loan)}
                            className="px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                            <span>{t('deferNextMonthBtn')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (isOpen) {
                                setDisbursingLoanId(null);
                              } else {
                                setDisbursingLoanId(loan.id);
                                setDisbChannel(payoutChannel);
                                setDisbProvider(
                                  payoutProvider !== '-'
                                    ? payoutProvider
                                    : payoutChannel === 'mfs'
                                      ? MFS_PROVIDERS[0]
                                      : BANK_PROVIDERS[0]
                                );
                                setDisbSettlementChannel(
                                  loan.accountsDecision?.settlementChannel || 'central_account'
                                );
                                setDisbFundingSource(
                                  loan.accountsDecision?.fundingSource || 'monthly_contributions'
                                );
                                setDisbSplitSavings(
                                  String(
                                    loan.accountsDecision?.fundingBreakdown
                                      ?.fromMonthlyContributions ?? loan.amount
                                  )
                                );
                                setDisbSplitRefunds(
                                  String(
                                    loan.accountsDecision?.fundingBreakdown
                                      ?.fromInstallmentRefunds ?? 0
                                  )
                                );
                                setDisbSplitCentral(
                                  String(
                                    loan.accountsDecision?.fundingBreakdown
                                      ?.fromCentralOwnFund ?? 0
                                  )
                                );
                                setDisbTrxId('');
                                setDisbNotes('');
                              }
                            }}
                            className="px-3.5 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Landmark className="w-3.5 h-3.5" />
                            <span>{isOpen ? t('closeFormBtn') : t('accountsDecideDisburseBtn')}</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isOpen && !isDeferred && (
                    <form
                      onSubmit={(e) => void submitAccountsDisbursement(e, loan)}
                      className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <div>
                          <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                            {t('settlementChannelField')}
                          </label>
                          <select
                            value={disbSettlementChannel}
                            onChange={(e) =>
                              setDisbSettlementChannel(
                                e.target.value === 'p2p' ? 'p2p' : 'central_account'
                              )
                            }
                            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="central_account">{t('settlementCentralLabel')}</option>
                            <option value="p2p">{t('settlementP2pLabel')}</option>
                          </select>
                        </div>

                        <div>
                          <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                            {t('fundSourceField')}
                          </label>
                          <select
                            value={disbFundingSource}
                            onChange={(e) =>
                              setDisbFundingSource(e.target.value as FundSourceKey)
                            }
                            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="monthly_contributions">
                              {t('fundSource_monthly_contributions')}
                            </option>
                            <option value="installment_refunds">
                              {t('fundSource_installment_refunds')}
                            </option>
                            <option value="central_own_fund">
                              {t('fundSource_central_own_fund')}
                            </option>
                            <option value="mixed">{t('fundSource_mixed')}</option>
                          </select>
                        </div>

                        <div>
                          <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                            {t('channelLabel')}
                          </label>
                          <select
                            value={disbChannel}
                            onChange={(e) => {
                              const nextCh = e.target.value === 'bank' ? 'bank' : 'mfs';
                              setDisbChannel(nextCh);
                              setDisbProvider(
                                nextCh === 'mfs' ? MFS_PROVIDERS[0] : BANK_PROVIDERS[0]
                              );
                            }}
                            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="mfs">MFS (bKash / Nagad / Rocket)</option>
                            <option value="bank">Bank Transfer</option>
                          </select>
                        </div>

                        <div>
                          <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                            {t('providerLabel')}
                          </label>
                          <ProviderSelect
                            id={`disb-prov-${loan.id}`}
                            options={disbChannel === 'mfs' ? MFS_PROVIDERS : BANK_PROVIDERS}
                            value={disbProvider}
                            onChange={setDisbProvider}
                          />
                        </div>
                      </div>

                      {disbFundingSource === 'mixed' && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70">
                          <div>
                            <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                              {t('splitMonthlySavingsLabel', { ccy })}
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={disbSplitSavings}
                              onChange={(e) => setDisbSplitSavings(e.target.value)}
                              className="w-full px-3 py-1.5 font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                          <div>
                            <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                              {t('splitInstallmentRefundsLabel', { ccy })}
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={disbSplitRefunds}
                              onChange={(e) => setDisbSplitRefunds(e.target.value)}
                              className="w-full px-3 py-1.5 font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                          <div>
                            <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                              {t('splitCentralOwnLabel', { ccy })}
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={disbSplitCentral}
                              onChange={(e) => setDisbSplitCentral(e.target.value)}
                              className="w-full px-3 py-1.5 font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                        <div>
                          <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                            {disbSettlementChannel === 'p2p' ? t('p2pRefOptionalLabel') : t('trxIdLabel')}
                          </label>
                          <input
                            type="text"
                            required={disbSettlementChannel !== 'p2p' || (loan.p2pFundedAmount || 0) <= 0}
                            value={disbTrxId}
                            onChange={(e) => setDisbTrxId(e.target.value)}
                            placeholder="TRX-998877"
                            className="w-full px-3 py-2 font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                            {t('accountsNoteLabel')}
                          </label>
                          <input
                            type="text"
                            value={disbNotes}
                            onChange={(e) => setDisbNotes(e.target.value)}
                            placeholder={t('accountsNotePlaceholder')}
                            className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={decisionBusyId === loan.id || disbBusy}
                          onClick={() => void handleSaveAccountsDecision(loan)}
                          className="w-full py-2 px-3 rounded-xl border border-teal-300 dark:border-teal-700 text-teal-800 dark:text-teal-200 hover:bg-teal-50 dark:hover:bg-teal-950/40 font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {decisionBusyId === loan.id ? t('savingDecisionBtn') : t('saveDecisionBtn')}
                        </button>
                        <button
                          type="submit"
                          disabled={disbBusy}
                          className="w-full py-2 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {disbBusy ? t('confirmingDisburse') : t('confirmDisburseActivate')}
                        </button>
                      </div>

                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {disbSettlementChannel === 'p2p'
                          ? t('p2pChannelDisburseHint')
                          : t('accountsBalanceEffectHint', {
                              amount: formatMoney(loan.amount, ccy),
                              nextAvailable: formatMoney(
                                Math.max(0, availableLiquidity - loan.amount),
                                ccy
                              ),
                              firstDate: formatShortDate(
                                computeInstallmentDueDate(new Date(), 1, config?.monthlyDueDay ?? 10)
                              ),
                            })}
                      </div>
                    </form>
                  )}
                </article>
              );
            })}
          </div>
          )}
        </section>
      )}
      {!isAdmin && (
        <section
          aria-label={t('borrowingSummaryAria')}
          className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4"
        >
          {!eligibility && loading ? (
            <>
              <div className="amanah-card-emerald border rounded-2xl p-4 sm:p-5 space-y-3">
                <Skeleton width="45%" height={14} />
                <Skeleton width="35%" height={28} />
                <Skeleton height={10} borderRadius={999} />
                <Skeleton width="70%" height={12} />
              </div>
              <div className="amanah-card-teal border rounded-2xl p-4 sm:p-5 space-y-3">
                <Skeleton width="45%" height={14} />
                <Skeleton width="55%" height={28} />
                <Skeleton height={10} borderRadius={999} />
                <Skeleton width="75%" height={12} />
              </div>
            </>
          ) : (
            <>
              {/* Card 1: Borrowing Limit */}
              <div className="amanah-card-emerald backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-3.5 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] dark:shadow-[0_12px_30px_-14px_rgba(0,0,0,0.48)] transition-all duration-200">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-emerald-100/85 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/30 flex items-center justify-center shrink-0">
                      <Wallet
                        className="w-4 h-4 text-emerald-600 dark:text-[#00ED64]"
                        aria-hidden="true"
                      />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        {t('borrowingLimitHeading')}
                      </div>
                      <div className="text-2xl sm:text-[26px] font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-tight mt-0.5">
                        {formatMoney(effectiveMaxLoanAmount, ccy)}
                      </div>
                    </div>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 pt-0.5">
                    {t('capCeilingShort', { cap: formatMoney(hardLoanCap, ccy) })}
                  </span>
                </div>

                <div className="space-y-2">
                  <div
                    role="progressbar"
                    aria-label={t('borrowingLimitHeading')}
                    aria-valuenow={effectiveMaxLoanAmount}
                    aria-valuemin={0}
                    aria-valuemax={hardLoanCap}
                    className="h-2.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden"
                  >
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                      className={`h-full rounded-full ${
                        effectiveMaxLoanAmount < 100
                          ? 'bg-rose-600'
                          : borrowingLimitPct < 50
                            ? 'bg-amber-500'
                            : 'bg-emerald-600'
                      }`}
                      style={{ width: `${borrowingLimitPct}%`, originX: 0 }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <span className="leading-snug">
                      {t('savingsCapRuleDetail', {
                        pct: savingsCapPct,
                        savings: formatMoney(memberTotalSavings, ccy),
                      })}
                    </span>
                    <span className="font-mono font-medium tabular-nums text-emerald-700 dark:text-emerald-400 shrink-0">
                      {t('maxMonthsShort', {
                        months:
                          eligibility?.effectiveMaxInstallmentMonths ??
                          config?.maxInstallmentMonths ??
                          10,
                      })}
                    </span>
                  </div>
                </div>
              </div>

              {/* Card 2: Application & Loan Status */}
              <div
                className={`${
                  myActiveOrPendingLoan || hasSyncedEligibilityActive
                    ? myActiveOrPendingLoan?.status === 'active'
                      ? 'amanah-card-emerald'
                      : 'amanah-card-amber'
                    : 'amanah-card-teal'
                } backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-3.5 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] dark:shadow-[0_12px_30px_-14px_rgba(0,0,0,0.48)] transition-all duration-200`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                        myActiveOrPendingLoan || hasSyncedEligibilityActive
                          ? myActiveOrPendingLoan?.status === 'active'
                            ? 'bg-emerald-100/85 dark:bg-emerald-500/15 border-emerald-200/80 dark:border-emerald-500/30 text-emerald-600 dark:text-[#00ED64]'
                            : 'bg-amber-100/85 dark:bg-amber-500/15 border-amber-200/80 dark:border-amber-500/30 text-amber-600 dark:text-amber-400'
                          : 'bg-teal-100/85 dark:bg-teal-500/15 border-teal-200/80 dark:border-teal-500/30 text-teal-600 dark:text-teal-400'
                      }`}
                    >
                      {myActiveOrPendingLoan || hasSyncedEligibilityActive ? (
                        myActiveOrPendingLoan?.status === 'active' ? (
                          <Landmark className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Clock className="w-4 h-4" aria-hidden="true" />
                        )
                      ) : (
                        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-teal-700 dark:text-teal-400">
                        {t('appAndLoanStatus')}
                      </div>
                      <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-tight mt-0.5 truncate">
                        {myActiveOrPendingLoan
                          ? `${myActiveOrPendingLoan.applicationId || myActiveOrPendingLoan.id} · ${formatMoney(myActiveOrPendingLoan.amount, ccy)}`
                          : hasSyncedEligibilityActive && (eligibility?.activeApplicationId || eligibility?.activeLoanId)
                            ? t('activeRequestLabel', {
                                id: eligibility.activeApplicationId || eligibility.activeLoanId || '',
                              })
                            : t('noActiveRequest')}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 pt-0.5">
                    {myActiveOrPendingLoan ? (
                      <StatusText status={myActiveOrPendingLoan.status} />
                    ) : hasSyncedEligibilityActive ? (
                      <StatusText status="pending_manager_review" />
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{t('clearStanding')}</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <div
                    role="progressbar"
                    aria-label={t('appAndLoanStatus')}
                    aria-valuenow={loanProgressPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-2.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden"
                  >
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                      className={`h-full rounded-full ${loanBarColorClass}`}
                      style={{ width: `${loanProgressPct}%`, originX: 0 }}
                    />
                  </div>

                  <div className="flex items-start justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <span className="leading-relaxed">{loanProgressCaption}</span>
                    {(myActiveOrPendingLoan || hasSyncedEligibilityActive) && (
                      <span className="font-mono font-semibold tabular-nums shrink-0 text-teal-700 dark:text-teal-400">
                        {loanProgressPct}%
                      </span>
                    )}
                  </div>

                  {myActiveOrPendingLoan &&
                    (myActiveOrPendingLoan.status === 'pending_manager_review' ||
                      myActiveOrPendingLoan.status === 'pending_shura_review' ||
                      myActiveOrPendingLoan.status === 'shura_declined') && (
                      <div className="pt-2.5 border-t border-slate-200/75 dark:border-[#123342]/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {t('withdrawHint')}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            const loanId = myActiveOrPendingLoan.id;
                            setModal({
                              mode: 'confirm',
                              tone: 'amber',
                              title: t('withdrawTitle'),
                              description: t('withdrawDesc', { id: loanId }),
                              details: [
                                { label: t('detailApplication'), value: loanId },
                                {
                                  label: t('detailAmount'),
                                  value: formatMoney(myActiveOrPendingLoan.amount, ccy),
                                },
                                {
                                  label: t('detailStatus'),
                                  value: myActiveOrPendingLoan.status.replace(/_/g, ' '),
                                },
                              ],
                              confirmLabel: t('confirmWithdrawBtn'),
                              run: async () => {
                                await api.withdrawLoan(loanId);
                                if (optimisticLoan?.id === loanId) {
                                  setOptimisticLoan(null);
                                }
                                setModal(null);
                                await onRefresh();
                                toast.success(
                                  t('withdrawnTitle'),
                                  t('withdrawnDesc', { id: loanId })
                                );
                              },
                            });
                          }}
                          className="w-full sm:w-auto min-h-[44px] sm:min-h-[34px] px-3.5 py-2 sm:py-1.5 rounded-xl border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs font-medium hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                        >
                          {t('withdrawBtn')}
                        </button>
                      </div>
                    )}
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {!isAdmin && (
        <section className="space-y-3 sm:space-y-4">
          {/* Eligibility Header Action Card */}
          <div className="bg-white/95 dark:bg-[#021923]/94 backdrop-blur-xl border border-slate-200/85 dark:border-[#123342]/90 ring-1 ring-inset ring-white/80 dark:ring-white/[0.04] rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] dark:shadow-[0_12px_30px_-14px_rgba(0,0,0,0.48)]">
            <div className="space-y-1 min-w-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {t('eligibilityHeading')}
              </h2>
              {eligibility && (
                <div className="text-xs font-semibold">
                  {eligibility.eligible ? (
                    <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('eligibleToRequest')}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-400">
                      <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('currentlyNotEligible')}</span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {onOpenLoanModal && (
              <button
                type="button"
                onClick={onOpenLoanModal}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm shadow-emerald-700/20 hover:shadow-md active:scale-[0.98] transition-all duration-150 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t('openRequestModal')}</span>
              </button>
            )}
          </div>

          {/* 4 Single-Elevation Eligibility Check Cards */}
          {eligibility ? (
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-4">
              <div
                className={`${
                  eligibility.noActiveLoan ? 'amanah-card-emerald' : 'amanah-card-rose'
                } border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-2 transition-all duration-200`}
              >
                <div className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-snug">
                  {t('check1Title')}
                </div>
                <div
                  className={`inline-flex items-center gap-1.5 text-sm font-bold whitespace-nowrap ${
                    eligibility.noActiveLoan
                      ? 'text-emerald-700 dark:text-[#00ED64]'
                      : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {eligibility.noActiveLoan ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>{eligibility.noActiveLoan ? t('passed') : t('blocked')}</span>
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400 leading-snug">
                  {eligibility.noActiveLoan
                    ? t('noActiveOnAccount')
                    : t('activePendingId', {
                        id:
                          myActiveOrPendingLoan?.applicationId ||
                          eligibility.activeApplicationId ||
                          eligibility.activeLoanId ||
                          '',
                      })}
                </div>
              </div>

              <div
                className={`${
                  effectiveMaxLoanAmount >= 100 ? 'amanah-card-emerald' : 'amanah-card-rose'
                } border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-2 transition-all duration-200`}
              >
                <div className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-snug">
                  {t('check2SavingsTitle')}
                </div>
                <div
                  className={`inline-flex items-center gap-1.5 text-sm font-bold whitespace-nowrap ${
                    effectiveMaxLoanAmount >= 100
                      ? 'text-emerald-700 dark:text-[#00ED64]'
                      : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {effectiveMaxLoanAmount >= 100 ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {effectiveMaxLoanAmount >= 100 ? t('available') : t('belowMinimum')}
                  </span>
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 leading-snug">
                  {t('savingsCapLimitValue', {
                    amount: formatMoney(effectiveMaxLoanAmount, ccy),
                    pct: savingsCapPct,
                  })}
                </div>
              </div>

              <div
                className={`${
                  eligibility.beforeMaturityDate ? 'amanah-card-emerald' : 'amanah-card-amber'
                } border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-2 transition-all duration-200`}
              >
                <div className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-snug">
                  {t('check3Title')}
                </div>
                <div
                  className={`inline-flex items-center gap-1.5 text-sm font-bold whitespace-nowrap ${
                    eligibility.beforeMaturityDate
                      ? 'text-emerald-700 dark:text-[#00ED64]'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {eligibility.beforeMaturityDate ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <CalendarClock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {eligibility.beforeMaturityDate ? t('qardActiveWindow') : t('postMaturity')}
                  </span>
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 leading-snug">
                  {t('maturityPrefix', { date: formatShortDate(config?.maturityDate) })}
                </div>
              </div>

              <div
                className={`${
                  eligibility.noOverdueInstallments ? 'amanah-card-emerald' : 'amanah-card-rose'
                } border ring-1 ring-inset ring-white/75 dark:ring-white/[0.06] rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-2 transition-all duration-200`}
              >
                <div className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-snug">
                  {t('check4Title')}
                </div>
                <div
                  className={`inline-flex items-center gap-1.5 text-sm font-bold whitespace-nowrap ${
                    eligibility.noOverdueInstallments
                      ? 'text-emerald-700 dark:text-[#00ED64]'
                      : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {eligibility.noOverdueInstallments ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>{eligibility.noOverdueInstallments ? t('clear') : t('overdue')}</span>
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 leading-snug">
                  {eligibility.noOverdueInstallments
                    ? t('zeroOverdue')
                    : t('overdueCountLabel', { count: eligibility.overdueCount || 1 })}
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="bg-white/95 dark:bg-[#021923]/94 border border-slate-200/85 dark:border-[#123342]/90 rounded-2xl p-3.5 sm:p-4 space-y-2"
                >
                  <Skeleton width="65%" height={12} />
                  <Skeleton width="45%" height={18} />
                  <Skeleton width="80%" height={12} />
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="border-0 bg-transparent p-0 shadow-none ring-0 backdrop-blur-none rounded-none space-y-4 lg:bg-white/95 lg:dark:bg-[#021923]/94 lg:backdrop-blur-xl lg:border lg:border-slate-200/80 lg:dark:border-[#123342]/90 lg:ring-1 lg:ring-inset lg:ring-white/75 lg:dark:ring-white/[0.04] lg:rounded-2xl lg:p-6 lg:space-y-5 lg:shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] lg:dark:shadow-[0_12px_34px_-14px_rgba(0,0,0,0.5)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {t('portfolioHeading')}
            </h3>
          </div>

          {!isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100/90 dark:bg-[#01141C]/90 rounded-xl border border-slate-200/75 dark:border-[#123342]/90">
                {(
                  [
                    { id: 'mine', label: t('myLoans') },
                    { id: 'all', label: t('allLoans') },
                  ] as const
                ).map((tab) => {
                  const active = scope === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setScope(tab.id)}
                      className={`relative min-h-[36px] sm:min-h-0 px-3 py-1.5 sm:py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'text-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="loans-scope-pill"
                          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                          className="absolute inset-0 rounded-lg bg-white dark:bg-[#052735] shadow-xs ring-1 ring-emerald-500/25"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {onOpenLoanModal && (
                <button
                  type="button"
                  onClick={onOpenLoanModal}
                  className="hidden sm:inline-flex px-4 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm shadow-emerald-700/20 hover:shadow-md active:scale-[0.98] transition-all duration-150 items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('openRequestModal')}</span>
                </button>
              )}
            </div>
          )}
        </div>

          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="grid grid-cols-12 items-center gap-3 p-3 rounded-lg border border-slate-100 dark:border-slate-800/80"
                >
                  <div className="col-span-5 space-y-1">
                    <Skeleton width="70%" height={14} />
                    <Skeleton width="50%" height={11} />
                  </div>
                  <div className="col-span-2">
                    <Skeleton width="80%" height={14} />
                  </div>
                  <div className="col-span-2">
                    <Skeleton width="80%" height={14} />
                  </div>
                  <div className="col-span-3 flex justify-end">
                    <Skeleton width={76} height={22} borderRadius={6} />
                  </div>
                </div>
              ))}
            </div>
          ) : visibleLoans.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
              {scope === 'mine' ? t('emptyMine') : t('emptyAll')}
            </div>
          ) : (
            <>
              <div className="lg:hidden space-y-2.5">
                {visibleLoans.map((loan) => {
                  const isSelected = activeSelectedLoan?.id === loan.id;
                  return (
                    <div
                      key={loan.id}
                      onClick={() => setSelectedLoanId(loan.id)}
                      className={`rounded-2xl border p-3.5 sm:p-4 space-y-2.5 cursor-pointer transition-all ${
                        isSelected
                          ? 'border-emerald-400 dark:border-emerald-500/60 bg-emerald-50/70 dark:bg-emerald-950/35 shadow-xs'
                          : 'border-slate-200/85 dark:border-[#123342]/90 bg-white/95 dark:bg-[#021923]/94 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] dark:shadow-[0_10px_26px_-14px_rgba(0,0,0,0.45)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                            {onViewMemberProfile ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onViewMemberProfile(loan.borrowerId);
                                }}
                                className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer text-left"
                              >
                                {loan.borrowerName}
                              </button>
                            ) : (
                              <span>{loan.borrowerName}</span>
                            )}
                            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                              · {loan.borrowerCode}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {loan.applicationId || loan.id} · {loan.purpose}
                          </div>
                        </div>
                        <StatusText status={loan.status} />
                      </div>

                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs">
                        <div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">{t('principal')}</div>
                          <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                            {formatMoney(loan.amount, ccy)}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">{t('repaid')}</div>
                          <div className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                            {formatMoney(loan.totalRepaid, ccy)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs text-slate-500 dark:text-slate-400">{t('remaining')}</div>
                          <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                            {formatMoney(loan.remainingBalance, ccy)}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden lg:block overflow-x-auto border border-slate-200/85 dark:border-[#123342]/90 rounded-xl bg-white/55 dark:bg-[#01141C]/65">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#123342] bg-slate-50/90 dark:bg-[#011822]/90 text-xs font-semibold tracking-tight text-slate-600 dark:text-slate-300">
                      <th className="py-2.5 px-4">{t('colLoanBorrower')}</th>
                      <th className="py-2.5 px-4 text-right">{t('principal')}</th>
                      <th className="py-2.5 px-4 text-right">{t('repaid')}</th>
                      <th className="py-2.5 px-4 text-right">{t('remaining')}</th>
                      <th className="py-2.5 px-4">{t('colStatus')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#123342]/75">
                    {visibleLoans.map((loan) => {
                      const isSelected = activeSelectedLoan?.id === loan.id;
                      return (
                        <tr
                          key={loan.id}
                          onClick={() => setSelectedLoanId(loan.id)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-emerald-50/60 dark:bg-[#062C2B]/70'
                              : 'hover:bg-slate-50/80 dark:hover:bg-[#042331]/65'
                          }`}
                        >
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                              {onViewMemberProfile ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onViewMemberProfile(loan.borrowerId);
                                  }}
                                  className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer text-left"
                                >
                                  {loan.borrowerName}
                                </button>
                              ) : (
                                <span>{loan.borrowerName}</span>
                              )}
                              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                                · {loan.borrowerCode}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xs">
                              {loan.applicationId || loan.id} · {loan.purpose}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                            {formatMoney(loan.amount, ccy)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                            {formatMoney(loan.totalRepaid, ccy)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                            {formatMoney(loan.remainingBalance, ccy)}
                          </td>
                          <td className="py-3 px-4">
                            <StatusText status={loan.status} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {activeSelectedLoan && (
                <div className="rounded-2xl border border-slate-200/85 dark:border-[#123342]/90 bg-white/95 dark:bg-[#021923]/94 p-4 space-y-4 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0 lg:pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                        <span>
                          {t('installmentScheduleTitle', {
                            id: activeSelectedLoan.applicationId || activeSelectedLoan.id,
                          })}
                        </span>
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t('installmentsAtZero', {
                          months: activeSelectedLoan.installmentMonths,
                          amount: formatMoney(activeSelectedLoan.monthlyInstallment, ccy),
                        })}
                        {activeSelectedLoan.decryptedSensitiveNotes
                          ? ` · ${activeSelectedLoan.decryptedSensitiveNotes.channel.toUpperCase()} · ${activeSelectedLoan.decryptedSensitiveNotes.provider}`
                          : ''}
                      </p>
                      {activeSelectedLoan.status === 'active' &&
                        (activeSelectedLoan.borrowerId === user.id || isAccountsMember) &&
                        activeSelectedLoan.installments.some(
                          (inst) => getInstallmentRemainingDueBeforeP2p(inst) > 0
                        ) && (
                          <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
                            {t('advanceInstallmentAllowedHint')}
                          </p>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!isAdmin &&
                        activeSelectedLoan.status === 'active' &&
                        (activeSelectedLoan.borrowerId === user.id || isAccountsMember) &&
                        (() => {
                          const currentYm = getDhakaCurrentYearMonth().monthKey;
                          const allRemainingInsts = activeSelectedLoan.installments.filter(
                            (inst) => getInstallmentRemainingDueBeforeP2p(inst) > 0
                          );
                          const dueInsts = allRemainingInsts.filter(
                            (inst) =>
                              inst.status === 'overdue' ||
                              (inst.dueDate || '').slice(0, 7) <= currentYm
                          );
                          const showPayAllDue = dueInsts.length > 1;
                          const showPayAllAdvance =
                            allRemainingInsts.length > dueInsts.length &&
                            allRemainingInsts.length > 1;
                          if (!showPayAllDue && !showPayAllAdvance) return null;
                          const totalDueSum = round2(
                            dueInsts.reduce(
                              (s, i) => s + getInstallmentRemainingDueBeforeP2p(i),
                              0
                            )
                          );
                          const totalRemainingSum = round2(
                            allRemainingInsts.reduce(
                              (s, i) => s + getInstallmentRemainingDueBeforeP2p(i),
                              0
                            )
                          );
                          return (
                            <>
                              {showPayAllDue && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openConsolidatedRepayForm(activeSelectedLoan, dueInsts)
                                  }
                                  className="px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                                >
                                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>
                                    {t('payAllDueKistiBtn', {
                                      count: dueInsts.length,
                                      amount: formatMoney(totalDueSum, ccy),
                                    })}
                                  </span>
                                </button>
                              )}
                              {showPayAllAdvance && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openConsolidatedRepayForm(
                                      activeSelectedLoan,
                                      allRemainingInsts
                                    )
                                  }
                                  className="px-3.5 py-1.5 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/35 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>
                                    {t('payAllRemainingAdvanceBtn', {
                                      count: allRemainingInsts.length,
                                      amount: formatMoney(totalRemainingSum, ccy),
                                    })}
                                  </span>
                                </button>
                              )}
                            </>
                          );
                        })()}
                      {(activeSelectedLoan.signedApplicationJson ||
                        isBorrowerLoan(activeSelectedLoan) ||
                        isShuraMember ||
                        isAccountsMember ||
                        isStaff) && (
                        <>
                          <button
                            type="button"
                            onClick={() => setDossierLoan(activeSelectedLoan)}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span>{t('previewDossierBtn')}</span>
                          </button>
                          {activeSelectedLoan.signedApplicationJson && (
                            <button
                              type="button"
                              onClick={() =>
                                downloadLoanSignedJson(
                                  activeSelectedLoan,
                                  activeSelectedLoan.signedApplicationJson!
                                )
                              }
                              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <FileJson className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                              <span>JSON</span>
                            </button>
                          )}
                        </>
                      )}
                      {activeSelectedLoan.disbursementSignature && (
                        <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                          <span>
                            {t('disbursedBy', { name: activeSelectedLoan.disbursementSignature.signedByName })}
                            {activeSelectedLoan.disbursementSignature.transactionNumber
                              ? ` · Tx #${activeSelectedLoan.disbursementSignature.transactionNumber}`
                              : ''}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  {activeSelectedLoan.status === 'pending_vote' && (() => {
                    const revealed = Boolean(activeSelectedLoan.voteResultRevealed);
                    const upvotes =
                      activeSelectedLoan.approveCount ??
                      activeSelectedLoan.votes.filter((v) => v.decision === 'approve').length;
                    const downvotes =
                      activeSelectedLoan.rejectCount ??
                      activeSelectedLoan.votes.filter((v) => v.decision === 'reject').length;
                    const myVote = activeSelectedLoan.votes.find(
                      (v) => v.isSelf || v.voterId === user.id
                    );
                    const cast = activeSelectedLoan.totalVotesCast ?? activeSelectedLoan.votes.length;
                    const pct = revealed || isAdmin
                      ? Math.min(
                          100,
                          Math.round((upvotes / Math.max(1, activeSelectedLoan.requiredApprovals)) * 100)
                        )
                      : Math.min(95, Math.round((cast / Math.max(1, activeSelectedLoan.totalEligibleVoters)) * 100));

                    return (
                      <div className="p-3.5 rounded-xl bg-slate-50/85 dark:bg-[#01141C]/75 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {revealed || isAdmin ? t('twoThirdsVote') : t('pollOngoingSecret')}
                            </span>
                            <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
                              ·
                            </span>
                            {revealed || isAdmin ? (
                              <>
                                <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                                  {t('upvotesRatio', { upvotes, required: activeSelectedLoan.requiredApprovals })}
                                </span>
                                <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
                                  ·
                                </span>
                                <span className="font-mono tabular-nums text-red-700 dark:text-red-400">
                                  {t('downvotesCount', { count: downvotes })}
                                </span>
                              </>
                            ) : (
                              <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                                {t('ballotsCastRatio', { cast, total: activeSelectedLoan.totalEligibleVoters })}
                              </span>
                            )}
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <motion.div
                              initial={{ scaleX: 0 }}
                              animate={{ scaleX: 1 }}
                              transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                              className={`h-full rounded-full ${
                                revealed || isAdmin
                                  ? 'bg-emerald-600'
                                  : 'bg-amber-500'
                              }`}
                              style={{ width: `${pct}%`, originX: 0 }}
                            />
                          </div>
                        </div>

                        {!isAdmin && user.status === 'active' && isShuraMember && !myVote && (
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={modalBusy}
                              onClick={() => confirmQuickLoanVote(activeSelectedLoan, 'upvote')}
                              className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium shadow-xs hover:shadow-sm transition-all duration-150 active:scale-[0.98] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <ThumbsUp className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t('upvote')}</span>
                            </button>
                            <button
                              type="button"
                              disabled={modalBusy}
                              onClick={() => confirmQuickLoanVote(activeSelectedLoan, 'downvote')}
                              className="px-3.5 py-1.5 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50/80 dark:bg-red-950/30 text-red-700 dark:text-red-400 hover:bg-red-600 hover:text-white hover:border-red-600 dark:hover:bg-red-600 dark:hover:text-white transition-all duration-150 text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <ThumbsDown className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t('downvote')}</span>
                            </button>
                          </div>
                        )}
                        {myVote && (
                          <span className="text-xs font-medium text-slate-600 dark:text-slate-300 shrink-0">
                            {myVote.decision === 'approve' ? t('youUpvoted') : t('youDownvoted')}
                          </span>
                        )}
                      </div>
                    );
                  })()}
                  {activeSelectedLoan.status === 'active' && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                          <CalendarClock className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                          <span>{t('rescheduleHeading')}</span>
                        </span>
                        {(activeSelectedLoan.borrowerId === user.id || isStaff) &&
                          activeSelectedLoan.rescheduleRequest?.status !== 'pending' && (
                            <button
                              type="button"
                              onClick={() => setRescheduleOpen((prev) => !prev)}
                              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                            >
                              {rescheduleOpen ? t('closeForm') : t('requestExtension')}
                            </button>
                          )}
                      </div>

                      {activeSelectedLoan.rescheduleRequest && (
                        <div className="p-3 rounded-xl bg-slate-50/85 dark:bg-[#01141C]/75 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                          <div className="space-y-0.5">
                            <div className="font-medium text-slate-900 dark:text-white">
                              {t('rescheduleToMonths', { months: activeSelectedLoan.rescheduleRequest.requestedMonths })} ·{' '}
                              <span className="uppercase font-mono text-xs">
                                {activeSelectedLoan.rescheduleRequest.status}
                              </span>
                            </div>
                            <div className="text-slate-600 dark:text-slate-400">
                              {t('reasonPrefix', { reason: activeSelectedLoan.rescheduleRequest.reason })}
                            </div>
                          </div>
                          {isStaff && activeSelectedLoan.rescheduleRequest.status === 'pending' && (
                            isAdmin || activeSelectedLoan.borrowerId !== user.id ? (
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={modalBusy}
                                  onClick={() =>
                                    confirmReviewReschedule(activeSelectedLoan.id, 'approve')
                                  }
                                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                                >
                                  {t('approve')}
                                </button>
                                <button
                                  type="button"
                                  disabled={modalBusy}
                                  onClick={() =>
                                    confirmReviewReschedule(activeSelectedLoan.id, 'reject')
                                  }
                                  className="px-3 py-1.5 rounded-xl border border-red-200 dark:border-red-900/70 text-red-700 dark:text-red-400 hover:bg-red-50 text-xs font-medium cursor-pointer disabled:opacity-50"
                                >
                                  {t('reject')}
                                </button>
                              </div>
                            ) : (
                              <span className="text-xs font-medium text-amber-700 dark:text-amber-300 shrink-0">
                                {t('peerAdminReview')}
                              </span>
                            )
                          )}
                        </div>
                      )}

                      <AnimatePresence initial={false}>
                        {rescheduleOpen && (
                          <motion.form
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{ duration: 0.2 }}
                            onSubmit={(e) => handleRequestReschedule(activeSelectedLoan.id, e)}
                            className="overflow-hidden grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-1"
                          >
                            <div className="sm:col-span-3">
                              <input
                                type="number"
                                min={1}
                                max={36}
                                required
                                value={rescheduleMonths}
                                onChange={(e) => setRescheduleMonths(e.target.value)}
                                placeholder={t('monthsPlaceholder')}
                                className="w-full px-3 py-1.5 text-sm sm:text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                              />
                            </div>
                            <div className="sm:col-span-6">
                              <input
                                type="text"
                                required
                                minLength={6}
                                value={rescheduleReason}
                                onChange={(e) => setRescheduleReason(e.target.value)}
                                placeholder={t('rescheduleReasonPlaceholder')}
                                className="w-full px-3 py-1.5 text-sm sm:text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                              />
                            </div>
                            <div className="sm:col-span-3">
                              <button
                                type="submit"
                                disabled={modalBusy}
                                className="w-full py-1.5 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                              >
                                {t('submitRequest')}
                              </button>
                            </div>
                          </motion.form>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  <AnimatePresence initial={false}>
                    {payingInstallment && payingInstallment.loanId === activeSelectedLoan.id && (
                      <motion.form
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.2 }}
                        onSubmit={handleSubmitRepayment}
                        className="p-3.5 rounded-xl bg-teal-50/55 dark:bg-teal-950/25 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-white">
                            {payingInstallment.installmentNumbers &&
                            payingInstallment.installmentNumbers.length > 1
                              ? t('submitConsolidatedRepayHeading', {
                                  nums: payingInstallment.installmentNumbers
                                    .map((n) => `#${n}`)
                                    .join(', '),
                                  amount: formatMoney(Number(repayAmount) || payingInstallment.amount, ccy),
                                })
                              : t('submitRepayHeading', {
                                  num: payingInstallment.installmentNumber,
                                  amount: formatMoney(payingInstallment.amount, ccy),
                                })}
                          </span>
                          <div className="flex items-center gap-3">
                            <label className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-900 text-xs font-medium text-teal-700 dark:text-teal-400 cursor-pointer">
                              <Sparkles className="w-3 h-3" aria-hidden="true" />
                              <span>
                                {scanningRepaySlip ? t('scanning') : t('scanSlipAi')}
                              </span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
                                disabled={scanningRepaySlip}
                                className="hidden"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (file) void handleRepaySlipScan(file);
                                  e.currentTarget.value = '';
                                }}
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => setPayingInstallment(null)}
                              className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                            >
                              {t('cancel')}
                            </button>
                          </div>
                        </div>

                        {payingInstallment.installmentEntries &&
                          payingInstallment.installmentEntries.length > 1 && (
                            <div className="p-2 rounded-lg bg-white/80 dark:bg-[#01131B] border border-teal-200/70 dark:border-teal-800/50 text-xs font-mono text-teal-800 dark:text-teal-300">
                              {(() => {
                                const useCentralCaps =
                                  repaySettlementChannel === 'central_account' &&
                                  !activeRepayP2pAssignment &&
                                  payingInstallment.openP2pAmount > 0;
                                const allocs = allocateInstallmentAmountFifo(
                                  Number(repayAmount) || 0,
                                  payingInstallment.installmentEntries.map((entry) => ({
                                    installmentNumber: entry.installmentNumber,
                                    remainingAmount: useCentralCaps
                                      ? entry.centralRemainingAmount
                                      : entry.remainingAmount,
                                    dueDate: entry.dueDate,
                                  }))
                                );
                                return allocs
                                  .map((a) => `#${a.installmentNumber}: ${formatMoney(a.amount, ccy)}`)
                                  .join(' · ');
                              })()}
                            </div>
                          )}

                        {repaySettlementChannel === 'central_account' &&
                          !activeRepayP2pAssignment &&
                          payingInstallment.openP2pAmount > 0 && (
                            <div
                              className={`p-2.5 rounded-xl border text-xs ${
                                payingInstallment.centralMaxAmount <= 0
                                  ? 'border-amber-300 dark:border-amber-800 bg-amber-50/85 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200'
                                  : 'border-sky-200 dark:border-sky-800 bg-sky-50/75 dark:bg-sky-950/30 text-sky-900 dark:text-sky-200'
                              }`}
                            >
                              {payingInstallment.centralMaxAmount <= 0
                                ? t('p2pReservedInstDesc')
                                : t('p2pPartialCentralInstInfo', {
                                    assigned: formatMoney(payingInstallment.openP2pAmount, ccy),
                                    central: formatMoney(payingInstallment.centralMaxAmount, ccy),
                                  })}
                            </div>
                          )}

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                          <div>
                            <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                              {t('repayAmountLabel', { currency: ccy })}
                            </label>
                            {(() => {
                              const currentCap =
                                repaySettlementChannel === 'central_account' &&
                                !activeRepayP2pAssignment
                                  ? payingInstallment.centralMaxAmount
                                  : payingInstallment.maxAmount;
                              return (
                                <>
                                  <input
                                    type="number"
                                    min={1}
                                    max={Math.max(1, currentCap)}
                                    step="any"
                                    required
                                    value={repayAmount}
                                    onChange={(e) => setRepayAmount(e.target.value)}
                                    className="w-full px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-[13px] font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                                  />
                                  <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                    {t('repayMaxCapHint', {
                                      amount: formatMoney(currentCap, ccy),
                                    })}
                                  </div>
                                </>
                              );
                            })()}
                          </div>

                          <div>
                            <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                              {t('settlementChannelField')}
                            </label>
                            <select
                              value={repaySettlementChannel}
                              onChange={(e) => {
                                const next = e.target.value === 'p2p' ? 'p2p' : 'central_account';
                                setRepaySettlementChannel(next);
                                if (!activeRepayP2pAssignment) {
                                  setRepayAmount(
                                    String(
                                      next === 'central_account'
                                        ? payingInstallment.centralMaxAmount
                                        : payingInstallment.maxAmount
                                    )
                                  );
                                }
                                if (next === 'p2p' && p2pTargets.length === 0) {
                                  void loadRepayP2pTargets(activeSelectedLoan.id);
                                }
                              }}
                              className="w-full px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-[13px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            >
                              <option value="central_account">{t('settlementCentralLabel')}</option>
                              <option value="p2p">{t('settlementP2pLabel')}</option>
                            </select>
                          </div>

                          {repaySettlementChannel === 'p2p' && (
                            <div>
                              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                                {t('p2pTargetSelectLabel')}
                              </label>
                              {loadingP2pTargets && !activeRepayP2pAssignment ? (
                                <div className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
                                  {t('loadingP2pTargets')}
                                </div>
                              ) : p2pTargets.length === 0 && !activeRepayP2pAssignment ? (
                                <div className="px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                                  {t('noP2pTargetsAvailable')}
                                </div>
                              ) : (
                                <select
                                  required
                                  value={repayP2pTargetLoanId}
                                  onChange={(e) => {
                                    const nextLoanId = e.target.value;
                                    setRepayP2pTargetLoanId(nextLoanId);
                                    if (
                                      activeRepayP2pAssignment &&
                                      activeRepayP2pAssignment.targetLoanId !== nextLoanId
                                    ) {
                                      setActiveRepayP2pAssignmentId(null);
                                    }
                                  }}
                                  className="w-full px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-[13px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                                >
                                  {activeRepayP2pAssignment &&
                                    !p2pTargets.some(
                                      (item) => item.loanId === activeRepayP2pAssignment.targetLoanId
                                    ) && (
                                      <option value={activeRepayP2pAssignment.targetLoanId}>
                                        {activeRepayP2pAssignment.recipientName} ({activeRepayP2pAssignment.targetApplicationId || activeRepayP2pAssignment.targetLoanId}) · {formatMoney(activeRepayP2pAssignment.assignedAmount, ccy)}
                                      </option>
                                    )}
                                  {p2pTargets.map((targetOpt) => {
                                    const rem =
                                      targetOpt.remainingAssignableAmount ?? targetOpt.remainingToFund;
                                    return (
                                      <option
                                        key={targetOpt.loanId}
                                        value={targetOpt.loanId}
                                        disabled={!activeRepayP2pAssignment && rem <= 0}
                                      >
                                        {targetOpt.borrowerName} ({targetOpt.applicationId}) · {targetOpt.provider} ({targetOpt.accountMasked}) · {formatMoney(rem, ccy)}
                                      </option>
                                    );
                                  })}
                                </select>
                              )}
                            </div>
                          )}
                        </div>

                        {repaySettlementChannel === 'p2p' && activeRepayP2pAssignment && (
                          <div className="p-2.5 rounded-xl bg-emerald-50/85 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                                {t('activeDirectiveLinkedTitle')}
                              </span>
                              <button
                                type="button"
                                onClick={() => setActiveRepayP2pAssignmentId(null)}
                                className="text-xs font-medium text-emerald-800 dark:text-emerald-300 hover:underline cursor-pointer"
                              >
                                {t('detachDirectiveBtn')}
                              </button>
                            </div>
                            <div className="font-mono text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center gap-2">
                              <span>
                                {activeRepayP2pAssignment.recipientName} ({activeRepayP2pAssignment.recipientCode}) ·{' '}
                                {formatMoney(activeRepayP2pAssignment.assignedAmount, ccy)} ·{' '}
                                {activeRepayP2pAssignment.recipientProvider || '—'} ·{' '}
                                {activeRepayP2pAssignment.recipientAccountFull ||
                                  activeRepayP2pAssignment.recipientAccountMasked ||
                                  '—'}
                              </span>
                              {(activeRepayP2pAssignment.recipientAccountFull ||
                                activeRepayP2pAssignment.recipientAccountMasked) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyP2pAccount(
                                      activeRepayP2pAssignment.recipientAccountFull ||
                                        activeRepayP2pAssignment.recipientAccountMasked ||
                                        '',
                                      `modal-loan-${activeRepayP2pAssignment.id}`
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/90 dark:bg-[#021923] border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-sans cursor-pointer"
                                >
                                  <Copy className="w-3 h-3" aria-hidden="true" />
                                  <span>
                                    {copiedAccountKey === `modal-loan-${activeRepayP2pAssignment.id}`
                                      ? t('copiedShort')
                                      : t('copyAccountBtn')}
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {repaySettlementChannel === 'p2p' &&
                          !activeRepayP2pAssignment &&
                          myAssignedP2pInstallments.length > 0 && (
                            <div className="p-2.5 rounded-xl border border-emerald-200/80 dark:border-emerald-900/50 bg-white/80 dark:bg-[#01131B] text-xs space-y-1.5">
                              <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                                {t('attachAssignedDirectiveLabel')}
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {myAssignedP2pInstallments.map((dir) => (
                                  <button
                                    key={dir.id}
                                    type="button"
                                    onClick={() => openRepayForP2pDirective(dir)}
                                    className="px-2.5 py-1 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 font-medium hover:bg-emerald-100/70 cursor-pointer"
                                  >
                                    {dir.recipientName} · {formatMoney(dir.assignedAmount, ccy)}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                        {repaySettlementChannel === 'p2p' && (() => {
                          const targetOpt = p2pTargets.find((item) => item.loanId === repayP2pTargetLoanId);
                          if (!targetOpt) return null;
                          return (
                            <div className="p-2.5 rounded-xl bg-sky-50/80 dark:bg-sky-950/35 border border-sky-200/80 dark:border-sky-800/60 text-xs space-y-0.5 text-sky-900 dark:text-sky-200">
                              <div className="font-semibold">
                                {t('p2pSendToAccount', {
                                  name: targetOpt.borrowerName,
                                  provider: targetOpt.provider,
                                  account: targetOpt.disbursementAccount || targetOpt.accountMasked,
                                })}
                              </div>
                              <div className="text-sky-700 dark:text-sky-300">
                                {t('p2pAckDelayHint')}
                              </div>
                            </div>
                          );
                        })()}

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                              {t('channelLabel')}
                            </label>
                            <select
                              value={repayChannel}
                              onChange={(e) => {
                                const ch = e.target.value === 'bank' ? 'bank' : 'mfs';
                                setRepayChannel(ch);
                                setRepayProvider(ch === 'mfs' ? MFS_PROVIDERS[0] : BANK_PROVIDERS[0]);
                              }}
                              className="w-full px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-[13px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            >
                              <option value="mfs">{t('mfsWalletShort')}</option>
                              <option value="bank">{t('bdBankShort')}</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                              {repayChannel === 'mfs' ? t('mfsWalletShort') : t('bdBankLabel')}
                            </label>
                            <ProviderSelect
                              compact
                              options={repayChannel === 'mfs' ? MFS_PROVIDERS : BANK_PROVIDERS}
                              value={repayProvider}
                              onChange={setRepayProvider}
                              placeholder={
                                repayChannel === 'mfs'
                                  ? t('searchMfsShort')
                                  : t('searchBdBanksShort', { count: BANK_PROVIDERS.length })
                              }
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                              {t('senderAcctMobile')}
                            </label>
                            <input
                              type="text"
                              required
                              value={repayAccount}
                              onChange={(e) => setRepayAccount(e.target.value)}
                              placeholder={t('senderPlaceholder')}
                              className="w-full px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-[13px] font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                              {t('txNumberLabel')}
                            </label>
                            <input
                              type="text"
                              required
                              value={repayRef}
                              onChange={(e) => setRepayRef(e.target.value)}
                              placeholder={t('txPlaceholder')}
                              className="w-full px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-[13px] font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                        </div>
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          {toSafeHref(repayReceiptUrl) ? (
                            <a
                              href={toSafeHref(repayReceiptUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-teal-700 dark:text-teal-400 hover:underline"
                            >
                              <FileImage className="w-3 h-3" aria-hidden="true" />
                              <span>{t('slipAttached')}</span>
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="hidden sm:inline" />
                          )}
                          <button
                            type="submit"
                            disabled={modalBusy}
                            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-4 py-2 sm:py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm shadow-emerald-700/20 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
                          >
                            {t('reviewSubmitReceipt')}
                          </button>
                        </div>
                      </motion.form>
                    )}
                  </AnimatePresence>

                  <div className="lg:hidden border-t border-slate-100 dark:border-slate-800/80 divide-y divide-slate-100 dark:divide-slate-800/80 -mx-4 px-4">
                    {activeSelectedLoan.installments.map((inst) => {
                      const remainingUnsettled = getInstallmentRemainingDueBeforeP2p(inst);
                      const pendingAmt = getInstallmentPendingAmount(inst);
                      const openP2pForInst =
                        activeSelectedLoan.borrowerId === user.id
                          ? round2(myOpenP2pByInst.get(inst.installmentNumber) || 0)
                          : 0;
                      const centralRemainder = round2(
                        Math.max(0, remainingUnsettled - openP2pForInst)
                      );
                      const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
                      const centralVerifySub = subs.find(
                        (s) => s.status === 'pending_verification' && s.settlementChannel !== 'p2p'
                      );
                      const p2pAckSub = subs.find(
                        (s) => s.status === 'awaiting_recipient_ack' && s.p2pRecipientUserId === user.id
                      );
                      const canPay =
                        !isAdmin &&
                        activeSelectedLoan.status === 'active' &&
                        remainingUnsettled > 0 &&
                        (activeSelectedLoan.borrowerId === user.id || isAccountsMember);
                      const canVerify =
                        canVerifyCentralInstallments &&
                        (Boolean(centralVerifySub) ||
                          (inst.status === 'pending_verification' && inst.settlementChannel !== 'p2p')) &&
                        (isAdmin || canVerifyOwnAsSmsReceiver || activeSelectedLoan.borrowerId !== user.id);
                      const canAckP2pInst =
                        Boolean(p2pAckSub) ||
                        (inst.status === 'awaiting_recipient_ack' && inst.p2pRecipientUserId === user.id);
                      const txNumber =
                        inst.decryptedReceipt?.referenceId || inst.maskedReference;

                      return (
                        <div
                          key={inst.installmentNumber}
                          className="py-3 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="text-xs font-semibold text-slate-900 dark:text-white font-mono">
                                {t('installmentRowTitle', { num: inst.installmentNumber })} · {formatShortDate(inst.dueDate)}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                <StatusText status={inst.status} />
                                {(inst.paidAmount > 0 || pendingAmt > 0) && remainingUnsettled > 0 && (
                                  <span className="text-[11px] font-mono text-amber-700 dark:text-amber-300">
                                    {t('remainingShortInline', {
                                      amount: formatMoney(remainingUnsettled, ccy),
                                    })}
                                  </span>
                                )}
                                {openP2pForInst > 0 && (
                                  <span className="text-[11px] font-mono text-sky-700 dark:text-sky-300">
                                    {t('instOpenP2pCentralInline', {
                                      p2p: formatMoney(openP2pForInst, ccy),
                                      central: formatMoney(centralRemainder, ccy),
                                    })}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                              {formatMoney(inst.amount, ccy)}
                            </div>
                          </div>

                          {(inst.repaymentProvider || inst.rejectionNote || inst.verifierName || inst.settlementChannel === 'p2p') && (
                            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1 pt-1.5 border-t border-slate-100 dark:border-slate-800/80">
                              {inst.repaymentProvider && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span>{inst.repaymentProvider}</span>
                                  {txNumber && (
                                    <span className="font-mono font-medium text-slate-900 dark:text-slate-200">
                                      · Tx #{txNumber}
                                    </span>
                                  )}
                                  {toSafeHref(inst.receiptPhotoUrl) && (
                                    <a
                                      href={toSafeHref(inst.receiptPhotoUrl)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-0.5"
                                    >
                                      <span>{isPdfFileUrl(inst.receiptPhotoUrl) ? t('slipPdf') : t('slip')}</span>
                                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                    </a>
                                  )}
                                </div>
                              )}
                              {inst.settlementChannel === 'p2p' && (
                                <div className="font-medium text-sky-700 dark:text-sky-400">
                                  P2P → {inst.p2pRecipientName || '—'}
                                  {inst.p2pTargetApplicationId ? ` (${inst.p2pTargetApplicationId})` : ''}
                                </div>
                              )}
                              {inst.rejectionNote && (
                                <div className="text-red-700 dark:text-red-400">
                                  {t('correctionNotePrefix', { note: inst.rejectionNote })}
                                </div>
                              )}
                              {!canPay && !canVerify && !canAckP2pInst && inst.verifierName && (
                                <div>{t('verifiedBy', { name: inst.verifierName })}</div>
                              )}
                            </div>
                          )}

                          {canPay && (
                            <button
                              type="button"
                              onClick={() =>
                                openRepayInstallmentForm(
                                  activeSelectedLoan.id,
                                  inst.installmentNumber,
                                  remainingUnsettled,
                                  openP2pForInst
                                )
                              }
                              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-emerald-600 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-xs font-semibold cursor-pointer"
                            >
                              {inst.status === 'overdue' ? t('payOverdueInstallment') : t('payInstallment')}
                            </button>
                          )}

                          {canAckP2pInst && (
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                disabled={modalBusy}
                                onClick={() => confirmP2pInstallmentAck(activeSelectedLoan, inst, 'acknowledge', p2pAckSub)}
                                className="min-h-[44px] px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Check className="w-4 h-4" aria-hidden="true" />
                                <span>{t('p2pConfirmReceiptBtn')}</span>
                              </button>
                              <button
                                type="button"
                                disabled={modalBusy}
                                onClick={() => confirmP2pInstallmentAck(activeSelectedLoan, inst, 'dispute', p2pAckSub)}
                                className="min-h-[44px] px-3 py-2 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/80 dark:bg-red-950/30 text-red-700 dark:text-red-400 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <X className="w-4 h-4" aria-hidden="true" />
                                <span>{t('p2pDisputeShortBtn')}</span>
                              </button>
                            </div>
                          )}

                          {canVerify && (
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                disabled={modalBusy}
                                onClick={() =>
                                  confirmVerifyInstallment(
                                    activeSelectedLoan,
                                    inst.installmentNumber,
                                    'approve',
                                    centralVerifySub
                                  )
                                }
                                className="min-h-[44px] px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Check className="w-4 h-4" aria-hidden="true" />
                                <span>{t('verify')}</span>
                              </button>
                              <button
                                type="button"
                                disabled={modalBusy}
                                onClick={() =>
                                  confirmVerifyInstallment(
                                    activeSelectedLoan,
                                    inst.installmentNumber,
                                    'reject',
                                    centralVerifySub
                                  )
                                }
                                className="min-h-[44px] px-3 py-2 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/80 dark:bg-red-950/30 text-red-700 dark:text-red-400 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <X className="w-4 h-4" aria-hidden="true" />
                                <span>{t('deny')}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="hidden lg:block overflow-x-auto border border-slate-200/85 dark:border-[#123342]/90 rounded-xl bg-white/55 dark:bg-[#01141C]/65">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-[#123342] bg-slate-50/90 dark:bg-[#011822]/90 text-xs font-semibold tracking-tight text-slate-600 dark:text-slate-300">
                          <th className="py-2.5 px-3">#</th>
                          <th className="py-2.5 px-3">{t('colDueDate')}</th>
                          <th className="py-2.5 px-3 text-right">{t('colAmount')}</th>
                          <th className="py-2.5 px-3">{t('colBankTx')}</th>
                          <th className="py-2.5 px-3">{t('colStatus')}</th>
                          <th className="py-2.5 px-3 text-right">{t('colAction')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-[#123342]/75">
                        {activeSelectedLoan.installments.map((inst) => {
                          const remainingUnsettled = getInstallmentRemainingDueBeforeP2p(inst);
                          const pendingAmt = getInstallmentPendingAmount(inst);
                          const openP2pForInst =
                            activeSelectedLoan.borrowerId === user.id
                              ? round2(myOpenP2pByInst.get(inst.installmentNumber) || 0)
                              : 0;
                          const centralRemainder = round2(
                            Math.max(0, remainingUnsettled - openP2pForInst)
                          );
                          const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
                          const centralVerifySub = subs.find(
                            (s) => s.status === 'pending_verification' && s.settlementChannel !== 'p2p'
                          );
                          const p2pAckSub = subs.find(
                            (s) => s.status === 'awaiting_recipient_ack' && s.p2pRecipientUserId === user.id
                          );
                          const canPay =
                            !isAdmin &&
                            activeSelectedLoan.status === 'active' &&
                            remainingUnsettled > 0 &&
                            (activeSelectedLoan.borrowerId === user.id || isAccountsMember);
                          const canVerify =
                            canVerifyCentralInstallments &&
                            (Boolean(centralVerifySub) ||
                              (inst.status === 'pending_verification' && inst.settlementChannel !== 'p2p')) &&
                            (isAdmin || canVerifyOwnAsSmsReceiver || activeSelectedLoan.borrowerId !== user.id);
                          const canAckP2pInst =
                            Boolean(p2pAckSub) ||
                            (inst.status === 'awaiting_recipient_ack' && inst.p2pRecipientUserId === user.id);
                          const txNumber =
                            inst.decryptedReceipt?.referenceId || inst.maskedReference;

                          return (
                            <tr key={inst.installmentNumber}>
                              <td className="py-2.5 px-3 font-mono font-medium">
                                #{inst.installmentNumber}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-400">
                                {formatShortDate(inst.dueDate)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium">
                                <div>{formatMoney(inst.amount, ccy)}</div>
                                {(inst.paidAmount > 0 || pendingAmt > 0) && remainingUnsettled > 0 && (
                                  <div className="text-[11px] text-amber-700 dark:text-amber-300">
                                    {t('remainingShortInline', {
                                      amount: formatMoney(remainingUnsettled, ccy),
                                    })}
                                  </div>
                                )}
                                {openP2pForInst > 0 && (
                                  <div className="text-[11px] text-sky-700 dark:text-sky-300">
                                    {t('instOpenP2pCentralInline', {
                                      p2p: formatMoney(openP2pForInst, ccy),
                                      central: formatMoney(centralRemainder, ccy),
                                    })}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                                {inst.repaymentProvider ? (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span>{inst.repaymentProvider}</span>
                                    {txNumber && (
                                      <span className="font-mono font-medium text-slate-900 dark:text-slate-200">
                                        · Tx #{txNumber}
                                      </span>
                                    )}
                                    {toSafeHref(inst.receiptPhotoUrl) && (
                                      <a
                                        href={toSafeHref(inst.receiptPhotoUrl)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-0.5"
                                      >
                                        <span>{isPdfFileUrl(inst.receiptPhotoUrl) ? t('slipPdf') : t('slip')}</span>
                                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                      </a>
                                    )}
                                  </div>
                                ) : (
                                  '—'
                                )}
                                {inst.settlementChannel === 'p2p' && (
                                  <div className="mt-0.5 text-xs font-medium text-sky-700 dark:text-sky-400">
                                    P2P → {inst.p2pRecipientName || '—'}
                                    {inst.p2pTargetApplicationId ? ` (${inst.p2pTargetApplicationId})` : ''}
                                  </div>
                                )}
                                {inst.rejectionNote && (
                                  <div className="mt-1 text-xs text-red-700 dark:text-red-400">
                                    {t('correctionNotePrefix', { note: inst.rejectionNote })}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3">
                                <StatusText status={inst.status} />
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                                  {canPay && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openRepayInstallmentForm(
                                          activeSelectedLoan.id,
                                          inst.installmentNumber,
                                          remainingUnsettled,
                                          openP2pForInst
                                        )
                                      }
                                      className="px-2.5 py-1 rounded border border-emerald-600 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 font-medium cursor-pointer"
                                    >
                                      {inst.status === 'overdue' ? t('payOverdue') : t('payInstallment')}
                                    </button>
                                  )}
                                  {canAckP2pInst && (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={modalBusy}
                                        onClick={() => confirmP2pInstallmentAck(activeSelectedLoan, inst, 'acknowledge', p2pAckSub)}
                                        className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <Check className="w-3 h-3" />
                                        <span>{t('p2pConfirmReceiptBtn')}</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={modalBusy}
                                        onClick={() => confirmP2pInstallmentAck(activeSelectedLoan, inst, 'dispute', p2pAckSub)}
                                        className="px-2 py-1 rounded border border-red-200 dark:border-red-900/70 bg-red-50/80 dark:bg-red-950/30 text-red-700 dark:text-red-400 text-xs font-semibold cursor-pointer"
                                      >
                                        {t('p2pDisputeShortBtn')}
                                      </button>
                                    </div>
                                  )}
                                  {canVerify && (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={modalBusy}
                                        onClick={() =>
                                          confirmVerifyInstallment(
                                            activeSelectedLoan,
                                            inst.installmentNumber,
                                            'approve',
                                            centralVerifySub
                                          )
                                        }
                                        className="p-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                                        title={t('verifyTooltip')}
                                      >
                                        <Check className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={modalBusy}
                                        onClick={() =>
                                          confirmVerifyInstallment(
                                            activeSelectedLoan,
                                            inst.installmentNumber,
                                            'reject',
                                            centralVerifySub
                                          )
                                        }
                                        className="p-1 rounded border border-red-200 dark:border-red-900/70 bg-red-50/80 dark:bg-red-950/30 text-red-700 dark:text-red-400 hover:bg-red-600 hover:text-white hover:border-red-600 transition-all duration-200 cursor-pointer"
                                        title={t('denyTooltip')}
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  )}
                                  {!canPay && !canVerify && !canAckP2pInst && (
                                    <span className="text-slate-500 dark:text-slate-400">
                                      {inst.status === 'pending_verification' &&
                                      inst.settlementChannel !== 'p2p' &&
                                      !canVerifyCentralInstallments
                                        ? hasDesignatedSmsReceiver
                                          ? `${t('smsReceiverConfirmOnlyShort')}${smsReceiverMemberName ? ` (${smsReceiverMemberName})` : ''}`
                                          : t('accountsConfirmOnlyShort')
                                        : inst.verifierName
                                          ? t('verifiedBy', { name: inst.verifierName })
                                          : '—'}
                                    </span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </section>

      <RepaymentSchedule
        loans={loans}
        config={config}
        user={user}
        loading={loading}
        isCommitteeStaff={isAccountsMember || isShuraMember || isSmsReceiver}
        onOpenLoanModal={onOpenLoanModal}
        hideFooterLink
      />

      <ActionModal
        open={Boolean(modal)}
        mode={modal?.mode || 'notice'}
        tone={modal?.tone || 'emerald'}
        title={modal?.title || ''}
        description={modal?.description || ''}
        details={modal?.details}
        confirmLabel={modal?.mode === 'confirm' ? modal.confirmLabel : tCommon('okGotIt')}
        inputLabel={modal?.mode === 'confirm' ? modal.inputLabel : undefined}
        inputPlaceholder={modal?.mode === 'confirm' ? modal.inputPlaceholder : undefined}
        inputRequired={modal?.mode === 'confirm' ? modal.inputRequired : false}
        inputMultiline={modal?.mode === 'confirm' ? modal.inputMultiline : false}
        busy={modalBusy}
        onConfirm={modal?.mode === 'confirm' ? runConfirmedModal : undefined}
        onClose={() => {
          if (!modalBusy) setModal(null);
        }}
      />

      <SignedLoanDossierModal
        open={Boolean(dossierLoan)}
        loan={dossierLoan}
        fundName={config?.fundName}
        onClose={() => setDossierLoan(null)}
      />
    </div>
  );
}
