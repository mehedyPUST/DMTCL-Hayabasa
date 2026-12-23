'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import Skeleton from 'react-loading-skeleton';
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  Ban,
  CalendarPlus,
  Check,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  ExternalLink,
  Eye,
  FileText,
  HandCoins,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  UserCheck,
  Vote,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ActiveMemberDirectoryItem,
  Contribution,
  CoopMeeting,
  DashboardOverview,
  DecisionPoll,
  FundConfig,
  HalalProject,
  InstallmentSubmissionEntry,
  LoanRequest,
  P2pAssignmentPaymentType,
  P2pAssignmentStatus,
  P2pMemberDuesSummary,
  P2pPaymentAssignment,
  ProfileChangeRequest,
  PublicUser,
} from '../../types/cooperative.ts';
import { queryKeys } from '../../lib/queryKeys.ts';
import { api } from '../../utils/api.ts';
import {
  formatBillingMonth,
  formatDateTime,
  formatMoney,
  formatShortDate,
  getDhakaCurrentYearMonth,
  round2,
} from '../../utils/format.ts';
import { computeTargetLoanP2pFundingSummary } from '../../utils/p2pDues.ts';
import { formatProfileChangeEntries } from '../../utils/profileChanges.ts';
import { getAllowedCommitteeDeskTabs } from '../../utils/navigation.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';
import { useLocale, useTranslations } from 'next-intl';
import { ActionModal, type ActionModalDetailItem } from '../forms/ActionModal.tsx';
import {
  MeetingRescheduleRespondModal,
  type RescheduleRespondTarget,
} from './MeetingRescheduleRespondModal.tsx';
import { CollectionGoalChart } from '../dashboard/CollectionGoalChart.tsx';
import { HisabDeskDuesPanel, type HisabSubTab } from '../contributions/HisabDeskDuesPanel.tsx';
import { MonthlyPaymentOrdersView } from '../contributions/MonthlyPaymentOrdersView.tsx';
import { MultiMemberP2pAssignModal } from '../contributions/MultiMemberP2pAssignModal.tsx';
import { ProfileChangeDiffPreview } from '../members/ProfileChangeDiffPreview.tsx';
import { SignedLoanDossierModal } from '../loans/SignedLoanDossierModal.tsx';
import { StatusText } from '../layout/StatusText.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

export type CommitteeDeskTab =
  | 'contributions'
  | 'qard-hasan'
  | 'p2p-routing'
  | 'installments'
  | 'ballots'
  | 'meetings-profiles';

type DeskModalState =
  | {
      mode: 'confirm';
      tone: 'emerald' | 'amber' | 'red';
      title: string;
      description: string;
      details?: ActionModalDetailItem[];
      customContent?: ReactNode;
      maxWidthClass?: string;
      confirmLabel: string;
      inputLabel?: string;
      inputPlaceholder?: string;
      inputRequired?: boolean;
      inputMultiline?: boolean;
      initialInputValue?: string;
      run: (inputValue: string) => Promise<void>;
    }
  | {
      mode: 'notice';
      tone: 'emerald' | 'amber' | 'red' | 'slate';
      title: string;
      description: string;
      details?: ActionModalDetailItem[];
    };

interface CommitteeDeskViewProps {
  user: PublicUser;
  config: FundConfig | null;
  treasury?: DashboardOverview['treasury'] | null;
  isAccountsMember?: boolean;
  isShuraMember?: boolean;
  isBankHolderMember?: boolean;
  isSmsReceiver?: boolean;
  hasDesignatedSmsReceiver?: boolean;
  smsReceiverMemberName?: string;
  smsReceiverMemberCode?: string;
  isCommitteeStaff?: boolean;
  hasSeatedAccountsCommittee?: boolean;
  loading?: boolean;
  availableLiquidity: number;
  contributions: Contribution[];
  loans: LoanRequest[];
  halalProjects: HalalProject[];
  polls: DecisionPoll[];
  meetings: CoopMeeting[];
  profileChangeRequests: ProfileChangeRequest[];
  requestedTab?: { tab: CommitteeDeskTab; key: number } | null;
  onTabChange?: (tab: CommitteeDeskTab) => void;
  onViewMemberProfile?: (memberId: string) => void;
  onNavigateToMeetings?: () => void;
  onNavigateToVoting?: () => void;
  onRefresh: () => Promise<void>;
}

export function CommitteeDeskView({
  user,
  config,
  treasury = null,
  isAccountsMember = false,
  isShuraMember = false,
  isBankHolderMember = false,
  isSmsReceiver = false,
  hasDesignatedSmsReceiver = false,
  smsReceiverMemberName,
  smsReceiverMemberCode,
  hasSeatedAccountsCommittee = false,
  loading = false,
  availableLiquidity,
  contributions,
  loans,
  halalProjects,
  polls,
  meetings,
  profileChangeRequests,
  requestedTab = null,
  onTabChange,
  onViewMemberProfile,
  onNavigateToMeetings,
  onNavigateToVoting,
  onRefresh,
}: CommitteeDeskViewProps) {
  const t = useTranslations('ManagerDesk');
  const tVoting = useTranslations('Voting');
  const tCommon = useTranslations('Common');
  const tRoles = useTranslations('Common.roles');
  const tP2pResp = useTranslations('Notifications.p2pResponse');
  const toast = useToast();
  const queryClient = useQueryClient();
  const ccy = config?.currency || 'BDT';
  const canConfirmCentral = hasDesignatedSmsReceiver
    ? Boolean(isSmsReceiver)
    : isAccountsMember || (!hasSeatedAccountsCommittee && user.role === 'admin');
  const canVerifyOwnAsSmsReceiver = hasDesignatedSmsReceiver && Boolean(isSmsReceiver);
  const canActAsAccountsCommittee =
    isAccountsMember || (!hasSeatedAccountsCommittee && user.role === 'admin');
  const canCreatePoll = user.role !== 'admin' && isShuraMember;
  const centralVerifierOnlyNote = hasDesignatedSmsReceiver
    ? smsReceiverMemberName
      ? t('smsReceiverOnlyNote', {
          name: smsReceiverMemberCode
            ? `${smsReceiverMemberName} (${smsReceiverMemberCode})`
            : smsReceiverMemberName,
        })
      : t('smsReceiverOnlyFallbackNote')
    : t('accountsOnlyNote');
  const roleLabel = (role: string) => (tRoles.has(role) ? tRoles(role) : role);
  const locale = useLocale();
  const isBn = locale === 'bn';
  const [rescheduleRespondTarget, setRescheduleRespondTarget] =
    useState<RescheduleRespondTarget | null>(null);
  const [activeTab, setActiveTab] = useState<CommitteeDeskTab>(
    requestedTab?.tab || 'p2p-routing'
  );
  const hasUserSelectedTabRef = useRef(Boolean(requestedTab));
  const [contribSearch, setContribSearch] = useState('');
  const [modal, setModal] = useState<DeskModalState | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [priorityUpdatingId, setPriorityUpdatingId] = useState<string | null>(null);
  const [dossierLoan, setDossierLoan] = useState<LoanRequest | null>(null);
  const [chequeModalLoan, setChequeModalLoan] = useState<LoanRequest | null>(null);
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeBankName, setChequeBankName] = useState('');
  const [chequeDate, setChequeDate] = useState('');
  const [chequeNotes, setChequeNotes] = useState('');
  const [chequeBusy, setChequeBusy] = useState(false);

  const activeRoleKey = `${user.role}:${user.activeSessionRole || ''}:${isAccountsMember}:${isShuraMember}:${isBankHolderMember}:${isSmsReceiver}`;
  const prevRoleKeyRef = useRef(activeRoleKey);

  // P2P Routing & Payment Assignment state
  const ALL_DUE_OPTION = '__ALL_DUE__';
  const currentMonthKey = getDhakaCurrentYearMonth().monthKey;
  const [p2pRelevantMonth, setP2pRelevantMonth] = useState(currentMonthKey);
  const [p2pMode, setP2pMode] = useState<'contribution' | 'installment' | 'both'>('contribution');
  const [p2pPayerUserId, setP2pPayerUserId] = useState('');
  const [p2pTargetLoanId, setP2pTargetLoanId] = useState('');
  const [p2pContribAmountMode, setP2pContribAmountMode] = useState<'full' | 'partial'>('full');
  const [p2pContribAmount, setP2pContribAmount] = useState<string>(
    config?.monthlyContributionAmount ? String(config.monthlyContributionAmount) : ''
  );
  const [p2pBillingMonth, setP2pBillingMonth] = useState(ALL_DUE_OPTION);
  const [p2pInstallmentNumber, setP2pInstallmentNumber] = useState<string>(ALL_DUE_OPTION);
  const [p2pKistiAmountMode, setP2pKistiAmountMode] = useState<'full' | 'partial'>('full');
  const [p2pKistiAmount, setP2pKistiAmount] = useState<string>('');
  const [p2pNote, setP2pNote] = useState('');
  const [p2pSubmitting, setP2pSubmitting] = useState(false);
  const [p2pStatusFilter, setP2pStatusFilter] = useState<'all' | P2pAssignmentStatus>('all');
  const [p2pTypeFilter, setP2pTypeFilter] = useState<'all' | P2pAssignmentPaymentType>('all');
  const [hisabSubTab, setHisabSubTab] = useState<HisabSubTab>('applications');
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [multiAssignLoanId, setMultiAssignLoanId] = useState<string | null>(null);

  const p2pAssignmentsQuery = useQuery({
    queryKey: queryKeys.dashboard.p2pAssignments(),
    queryFn: () => api.getP2pAssignments(),
    refetchInterval: activeTab === 'p2p-routing' ? 30_000 : false,
    refetchIntervalInBackground: false,
  });
  const p2pTargetsQuery = useQuery({
    queryKey: ['dashboard', 'p2p-targets'] as const,
    queryFn: () => api.getP2pTargets(),
    enabled: activeTab === 'p2p-routing',
  });
  const p2pPayerDuesQuery = useQuery({
    queryKey: queryKeys.dashboard.p2pPayerDues(p2pRelevantMonth),
    queryFn: () => api.getP2pPayerDues(p2pRelevantMonth),
    enabled: activeTab === 'p2p-routing',
    refetchInterval: activeTab === 'p2p-routing' ? 30_000 : false,
    refetchIntervalInBackground: false,
  });
  const activeMembersQuery = useQuery({
    queryKey: queryKeys.members.active(),
    queryFn: () => api.getActiveMembers(),
    enabled: activeTab === 'p2p-routing',
  });

  const p2pAssignments: P2pPaymentAssignment[] = p2pAssignmentsQuery.data?.assignments ?? [];
  const activeP2pAssignmentsCount = p2pAssignments.filter(
    (a) => a.status === 'assigned' || a.status === 'submitted'
  ).length;
  const eligibleP2pTargets = useMemo(() => {
    const apiTargets = p2pTargetsQuery.data?.targets ?? [];
    const seen = new Set(apiTargets.map((tItem) => tItem.loanId));
    const fallbackLoans = loans
      .filter(
        (l) =>
          !seen.has(l.id) &&
          (l.status === 'approved_pending_disbursement' || l.status === 'pending_accounts_decision') &&
          l.accountsDecision?.settlementChannel !== 'central_account'
      )
      .map((l) => {
        const funding = computeTargetLoanP2pFundingSummary(
          { contributions, loans, p2pAssignments },
          l.id
        );
        return {
          loanId: l.id,
          applicationId: l.applicationId || l.id,
          borrowerId: l.borrowerId,
          borrowerName: l.borrowerName,
          borrowerCode: l.borrowerCode,
          amount: l.amount,
          p2pFundedAmount: funding.settledAmount,
          p2pInFlightSubmittedAmount: funding.inFlightSubmittedAmount,
          p2pOpenAssignedAmount: funding.openAssignedAmount,
          remainingAssignableAmount: funding.remainingAssignableAmount,
          remainingToFund: funding.remainingAssignableAmount,
          urgencyLevel: l.urgencyLevel || ('normal' as const),
          priorityScore: l.priorityScore || 0,
          isDesignatedP2p: l.accountsDecision?.settlementChannel === 'p2p',
          fundingSource: l.accountsDecision?.fundingSource || ('monthly_contributions' as const),
          payoutChannel: l.decryptedSensitiveNotes?.channel || ('mfs' as const),
          provider: l.decryptedSensitiveNotes?.provider || '—',
          disbursementAccount: l.decryptedSensitiveNotes?.disbursementAccount || '',
          accountMasked: l.decryptedSensitiveNotes?.disbursementAccount || '—',
        };
      });
    return [...apiTargets, ...fallbackLoans];
  }, [p2pTargetsQuery.data?.targets, loans, contributions, p2pAssignments]);

  const activeMemberOptions: ActiveMemberDirectoryItem[] = useMemo(
    () => activeMembersQuery.data?.members ?? [],
    [activeMembersQuery.data?.members]
  );

  const payerDuesList: P2pMemberDuesSummary[] = useMemo(
    () => p2pPayerDuesQuery.data?.members ?? [],
    [p2pPayerDuesQuery.data?.members]
  );

  const payerDuesById = useMemo(
    () => new Map(payerDuesList.map((m) => [m.memberId, m])),
    [payerDuesList]
  );

  const selectedTargetLoan = useMemo(
    () => eligibleP2pTargets.find((target) => target.loanId === p2pTargetLoanId) || null,
    [eligibleP2pTargets, p2pTargetLoanId]
  );

  const selectedTargetRemainingAssignable = useMemo(
    () =>
      selectedTargetLoan
        ? round2(
            Math.max(
              0,
              selectedTargetLoan.remainingAssignableAmount ?? selectedTargetLoan.remainingToFund
            )
          )
        : 0,
    [selectedTargetLoan]
  );

  const selectedPayerDues = useMemo(
    () => (p2pPayerUserId ? payerDuesById.get(p2pPayerUserId) || null : null),
    [payerDuesById, p2pPayerUserId]
  );

  const selectableContribMonths = useMemo(
    () =>
      (selectedPayerDues?.unpaidContributionMonths ?? []).filter(
        (m) => m.remainingAssignableAmount > 0
      ),
    [selectedPayerDues]
  );

  const selectableDueInstallments = useMemo(
    () =>
      (selectedPayerDues?.dueInstallments ?? []).filter(
        (inst) => inst.remainingAssignableAmount > 0
      ),
    [selectedPayerDues]
  );

  const canPayerPayContrib =
    (selectedPayerDues?.availableContributionAssignableDue ?? 0) > 0 &&
    selectableContribMonths.length > 0;
  const canPayerPayKisti =
    (selectedPayerDues?.availableKistiAssignableDue ?? 0) > 0 &&
    selectableDueInstallments.length > 0;
  const canPayerPayBoth = canPayerPayContrib && canPayerPayKisti;

  const isConsolidatedContrib =
    selectableContribMonths.length > 1 && p2pBillingMonth === ALL_DUE_OPTION;
  const isConsolidatedKisti =
    selectableDueInstallments.length > 1 && p2pInstallmentNumber === ALL_DUE_OPTION;

  const selectedContribMonthItem = useMemo(
    () =>
      isConsolidatedContrib
        ? null
        : selectableContribMonths.find((m) => m.billingMonth === p2pBillingMonth) ||
          selectableContribMonths[0] ||
          null,
    [isConsolidatedContrib, selectableContribMonths, p2pBillingMonth]
  );

  const selectedKistiDueItem = useMemo(
    () =>
      isConsolidatedKisti
        ? null
        : selectableDueInstallments.find(
            (inst) => String(inst.installmentNumber) === p2pInstallmentNumber
          ) ||
          selectableDueInstallments[0] ||
          null,
    [isConsolidatedKisti, selectableDueInstallments, p2pInstallmentNumber]
  );

  const contribScopeMaxAmount = useMemo(() => {
    if (!selectedPayerDues) return 0;
    if (isConsolidatedContrib) {
      return round2(Math.max(0, selectedPayerDues.availableContributionAssignableDue));
    }
    return round2(Math.max(0, selectedContribMonthItem?.remainingAssignableAmount ?? 0));
  }, [selectedPayerDues, isConsolidatedContrib, selectedContribMonthItem]);

  const kistiScopeMaxAmount = useMemo(() => {
    if (!selectedPayerDues) return 0;
    if (isConsolidatedKisti) {
      return round2(Math.max(0, selectedPayerDues.availableKistiAssignableDue));
    }
    return round2(Math.max(0, selectedKistiDueItem?.remainingAssignableAmount ?? 0));
  }, [selectedPayerDues, isConsolidatedKisti, selectedKistiDueItem]);

  useEffect(() => {
    if (!p2pTargetLoanId && eligibleP2pTargets.length > 0) {
      const firstOpen =
        eligibleP2pTargets.find(
          (tItem) => (tItem.remainingAssignableAmount ?? tItem.remainingToFund) > 0
        ) || eligibleP2pTargets[0];
      setP2pTargetLoanId(firstOpen.loanId);
    }
  }, [eligibleP2pTargets, p2pTargetLoanId]);

  useEffect(() => {
    if (selectedTargetLoan && p2pPayerUserId === selectedTargetLoan.borrowerId) {
      setP2pPayerUserId('');
    }
  }, [selectedTargetLoan, p2pPayerUserId]);

  // Synchronize mode, unpaid billing month, due installment, and full defaults whenever payer or dues change
  useEffect(() => {
    if (!selectedPayerDues) return;

    if (p2pMode === 'both' && !canPayerPayBoth) {
      if (canPayerPayContrib) setP2pMode('contribution');
      else if (canPayerPayKisti) setP2pMode('installment');
    } else if (p2pMode === 'contribution' && !canPayerPayContrib && canPayerPayKisti) {
      setP2pMode('installment');
    } else if (p2pMode === 'installment' && !canPayerPayKisti && canPayerPayContrib) {
      setP2pMode('contribution');
    }

    if (selectableContribMonths.length > 1) {
      if (p2pContribAmountMode === 'full') {
        if (p2pBillingMonth !== ALL_DUE_OPTION) {
          setP2pBillingMonth(ALL_DUE_OPTION);
        }
        setP2pContribAmount(String(selectedPayerDues.availableContributionAssignableDue));
      } else {
        const matched =
          p2pBillingMonth === ALL_DUE_OPTION ||
          selectableContribMonths.some((m) => m.billingMonth === p2pBillingMonth);
        if (!matched) {
          setP2pBillingMonth(ALL_DUE_OPTION);
        }
      }
    } else if (selectableContribMonths.length === 1) {
      const onlyMonth = selectableContribMonths[0];
      if (p2pBillingMonth !== onlyMonth.billingMonth) {
        setP2pBillingMonth(onlyMonth.billingMonth);
      }
      if (p2pContribAmountMode === 'full') {
        setP2pContribAmount(String(onlyMonth.remainingAssignableAmount));
      }
    } else {
      setP2pContribAmount('0');
    }

    if (selectableDueInstallments.length > 1) {
      if (p2pKistiAmountMode === 'full') {
        if (p2pInstallmentNumber !== ALL_DUE_OPTION) {
          setP2pInstallmentNumber(ALL_DUE_OPTION);
        }
        setP2pKistiAmount(String(selectedPayerDues.availableKistiAssignableDue));
      } else {
        const matched =
          p2pInstallmentNumber === ALL_DUE_OPTION ||
          selectableDueInstallments.some(
            (inst) => String(inst.installmentNumber) === p2pInstallmentNumber
          );
        if (!matched) {
          setP2pInstallmentNumber(ALL_DUE_OPTION);
        }
      }
    } else if (selectableDueInstallments.length === 1) {
      const onlyInst = selectableDueInstallments[0];
      if (p2pInstallmentNumber !== String(onlyInst.installmentNumber)) {
        setP2pInstallmentNumber(String(onlyInst.installmentNumber));
      }
      if (p2pKistiAmountMode === 'full') {
        setP2pKistiAmount(String(onlyInst.remainingAssignableAmount));
      }
    } else {
      setP2pInstallmentNumber('');
      setP2pKistiAmount('0');
    }
  }, [
    selectedPayerDues,
    p2pMode,
    canPayerPayBoth,
    canPayerPayContrib,
    canPayerPayKisti,
    selectableContribMonths,
    selectableDueInstallments,
    p2pBillingMonth,
    p2pRelevantMonth,
    p2pInstallmentNumber,
    p2pContribAmountMode,
    p2pKistiAmountMode,
  ]);

  const includeContribInForm = p2pMode === 'contribution' || p2pMode === 'both';
  const includeKistiInForm = p2pMode === 'installment' || p2pMode === 'both';

  const plannedContribAmount = includeContribInForm
    ? p2pContribAmountMode === 'full'
      ? contribScopeMaxAmount
      : round2(Number(p2pContribAmount) || 0)
    : 0;
  const plannedKistiAmount = includeKistiInForm
    ? p2pKistiAmountMode === 'full'
      ? kistiScopeMaxAmount
      : round2(Number(p2pKistiAmount) || 0)
    : 0;
  const plannedTotalAmount = round2(plannedContribAmount + plannedKistiAmount);

  const p2pValidationError = useMemo(() => {
    if (!selectedTargetLoan) return t('p2pSelectRequiredError');
    if (selectedTargetRemainingAssignable <= 0) {
      return t('p2pTargetFullyAssignedError', {
        name: selectedTargetLoan.borrowerName,
        amount: formatMoney(selectedTargetLoan.amount, ccy),
      });
    }
    if (!p2pPayerUserId) return null;
    if (!selectedPayerDues) return null;
    if (selectedPayerDues.remainingAssignableTotalDue <= 0) {
      return t('p2pNoRemainingDueError', { name: selectedPayerDues.memberName });
    }
    if (includeContribInForm) {
      if (!canPayerPayContrib || (!isConsolidatedContrib && !selectedContribMonthItem)) {
        return t('p2pNoContribDueError', { name: selectedPayerDues.memberName });
      }
      if (!Number.isFinite(plannedContribAmount) || plannedContribAmount <= 0) {
        return t('p2pInvalidAmountError');
      }
      if (plannedContribAmount > contribScopeMaxAmount) {
        return t('p2pContribExceedsCapError', {
          cap: formatMoney(contribScopeMaxAmount, ccy),
          month: isConsolidatedContrib
            ? t('p2pAllUnpaidMonthsShort', { count: selectableContribMonths.length })
            : formatBillingMonth(selectedContribMonthItem?.billingMonth || p2pRelevantMonth),
        });
      }
    }
    if (includeKistiInForm) {
      if (!selectedPayerDues.hasActiveLoan) {
        return t('p2pPayerNoActiveLoanHint');
      }
      if (!canPayerPayKisti || (!isConsolidatedKisti && !selectedKistiDueItem)) {
        return t('p2pNoKistiDueError', { name: selectedPayerDues.memberName });
      }
      if (!Number.isFinite(plannedKistiAmount) || plannedKistiAmount <= 0) {
        return t('p2pInvalidAmountError');
      }
      if (plannedKistiAmount > kistiScopeMaxAmount) {
        return t('p2pKistiExceedsCapError', {
          cap: formatMoney(kistiScopeMaxAmount, ccy),
          num: isConsolidatedKisti
            ? selectableDueInstallments.map((i) => i.installmentNumber).join(', ')
            : String(selectedKistiDueItem?.installmentNumber || ''),
        });
      }
    }
    if (plannedTotalAmount <= 0) {
      return t('p2pInvalidAmountError');
    }
    if (plannedTotalAmount > selectedPayerDues.remainingAssignableTotalDue) {
      return t('p2pTotalExceedsHeadroomError', {
        total: formatMoney(plannedTotalAmount, ccy),
        headroom: formatMoney(selectedPayerDues.remainingAssignableTotalDue, ccy),
      });
    }
    if (plannedTotalAmount > selectedTargetRemainingAssignable) {
      return t('p2pExceedsTargetLoanHardError', {
        planned: formatMoney(plannedTotalAmount, ccy),
        remaining: formatMoney(selectedTargetRemainingAssignable, ccy),
        demanded: formatMoney(selectedTargetLoan.amount, ccy),
      });
    }
    return null;
  }, [
    selectedTargetLoan,
    selectedTargetRemainingAssignable,
    p2pPayerUserId,
    selectedPayerDues,
    includeContribInForm,
    includeKistiInForm,
    canPayerPayContrib,
    canPayerPayKisti,
    isConsolidatedContrib,
    isConsolidatedKisti,
    selectedContribMonthItem,
    selectedKistiDueItem,
    contribScopeMaxAmount,
    kistiScopeMaxAmount,
    selectableContribMonths,
    selectableDueInstallments,
    p2pRelevantMonth,
    plannedContribAmount,
    plannedKistiAmount,
    plannedTotalAmount,
    ccy,
    t,
  ]);

  const remainingHeadroomAfterPlan = selectedPayerDues
    ? Math.max(0, round2(selectedPayerDues.remainingAssignableTotalDue - plannedTotalAmount))
    : 0;

  useEffect(() => {
    if (requestedTab?.tab) {
      setActiveTab(requestedTab.tab);
      hasUserSelectedTabRef.current = true;
    }
  }, [requestedTab]);

  useEffect(() => {
    if (prevRoleKeyRef.current !== activeRoleKey) {
      prevRoleKeyRef.current = activeRoleKey;
      if (!requestedTab?.tab) {
        hasUserSelectedTabRef.current = false;
      }
    }
  }, [activeRoleKey, requestedTab?.tab]);

  const pendingContributions = contributions.filter(
    (c) => c.status === 'pending' && c.settlementChannel !== 'p2p'
  );
  const filteredPendingContributions = pendingContributions.filter((c) => {
    const q = contribSearch.trim().toLowerCase();
    if (!q) return true;
    const txNo = (c.decryptedDetails?.referenceId || c.maskedReference).toLowerCase();
    return (
      c.memberName.toLowerCase().includes(q) ||
      c.memberCode.toLowerCase().includes(q) ||
      c.providerName.toLowerCase().includes(q) ||
      txNo.includes(q) ||
      c.billingMonth.includes(q)
    );
  });

  const byPriorityDesc = (a: LoanRequest, b: LoanRequest) => {
    const scoreDiff = (b.priorityScore ?? 0) - (a.priorityScore ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    return String(a.requestedAt || '').localeCompare(String(b.requestedAt || ''));
  };

  const shuraPendingLoans = loans
    .filter((l) => l.status === 'pending_shura_review')
    .sort(byPriorityDesc);
  const pendingReviewLoans = loans
    .filter((l) => l.status === 'pending_manager_review')
    .sort(byPriorityDesc);
  const pendingDisbursementLoans = loans
    .filter(
      (l) =>
        l.status === 'pending_accounts_decision' ||
        l.status === 'approved_pending_disbursement' ||
        l.status === 'deferred_next_month'
    )
    .sort(byPriorityDesc);
  const votingLoans = loans.filter((l) => l.status === 'pending_vote');
  const openPolls = polls.filter((p) => p.status === 'open');
  const openProjects = halalProjects.filter((p) => p.votingStatus === 'open');
  const pendingInstallments = loans.flatMap((loan) =>
    loan.installments.flatMap((inst) => {
      const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
      if (subs.length > 0) {
        return subs
          .filter((s) => s.status === 'pending_verification' && s.settlementChannel !== 'p2p')
          .map((sub) => ({ loan, inst, submission: sub }));
      }
      if (inst.status === 'pending_verification' && inst.settlementChannel !== 'p2p') {
        return [{ loan, inst, submission: undefined as InstallmentSubmissionEntry | undefined }];
      }
      return [];
    })
  );
  const pendingProfileRequests =
    user.role === 'admin'
      ? profileChangeRequests.filter((r) => r.status === 'pending')
      : [];
  const scheduledMeetings = meetings.filter((m) => m.status === 'scheduled');

  const isBankDeskRole =
    user.role !== 'admin' &&
    !isAccountsMember &&
    !isShuraMember &&
    (isBankHolderMember || isSmsReceiver);
  const shuraAcceptedThisMonthLoans = useMemo(
    () =>
      loans
        .filter(
          (l) =>
            l.status === 'pending_accounts_decision' ||
            l.status === 'approved_pending_disbursement'
        )
        .sort(byPriorityDesc),
    [loans]
  );
  const returnedToShuraLoans = useMemo(
    () =>
      shuraAcceptedThisMonthLoans.filter((l) => Boolean(l.shuraPriorityReview)),
    [shuraAcceptedThisMonthLoans]
  );
  const returnableToShuraLoans = useMemo(
    () =>
      shuraAcceptedThisMonthLoans.filter(
        (l) => l.centralChequeDisbursement?.status !== 'pending_bank_entry'
      ),
    [shuraAcceptedThisMonthLoans]
  );
  const chequePendingLoans = useMemo(
    () =>
      loans
        .filter(
          (l) =>
            l.centralChequeDisbursement?.status === 'pending_bank_entry' &&
            (l.status === 'approved_pending_disbursement' ||
              l.status === 'pending_accounts_decision')
        )
        .sort(byPriorityDesc),
    [loans]
  );
  const chequeDisbursedLoans = useMemo(
    () =>
      loans
        .filter((l) => l.centralChequeDisbursement?.status === 'disbursed')
        .sort((a, b) =>
          String(b.centralChequeDisbursement?.enteredAt || b.disbursedAt || '').localeCompare(
            String(a.centralChequeDisbursement?.enteredAt || a.disbursedAt || '')
          )
        ),
    [loans]
  );
  const thisMonthSavingsTarget = treasury?.thisMonthContributionTarget ?? 0;
  const thisMonthKistiTarget = treasury?.thisMonthHasanInstallmentNeed ?? 0;
  const thisMonthCollectionGoal = Math.round((thisMonthSavingsTarget + thisMonthKistiTarget) * 100) / 100;
  const shuraAcceptedTotalDemand = Math.round(
    shuraAcceptedThisMonthLoans.reduce((sum, l) => sum + l.amount, 0) * 100
  ) / 100;
  const collectionGoalOverage = Math.round(
    Math.max(0, shuraAcceptedTotalDemand - thisMonthCollectionGoal) * 100
  ) / 100;
  const collectionGoalRemaining = Math.round(
    Math.max(0, thisMonthCollectionGoal - shuraAcceptedTotalDemand) * 100
  ) / 100;
  const collectionGoalUsagePct =
    thisMonthCollectionGoal > 0
      ? Math.min(100, Math.round((shuraAcceptedTotalDemand / thisMonthCollectionGoal) * 100))
      : shuraAcceptedTotalDemand > 0
        ? 100
        : 0;
  const processedCentralContributions = useMemo(
    () =>
      contributions
        .filter((c) => c.settlementChannel !== 'p2p' && c.status !== 'pending')
        .sort((a, b) =>
          String(b.reviewedAt || b.submittedAt || '').localeCompare(
            String(a.reviewedAt || a.submittedAt || '')
          )
        ),
    [contributions]
  );
  const filteredProcessedCentralContributions = processedCentralContributions.filter((c) => {
    const q = contribSearch.trim().toLowerCase();
    if (!q) return true;
    const txNo = (c.decryptedDetails?.referenceId || c.maskedReference).toLowerCase();
    return (
      c.memberName.toLowerCase().includes(q) ||
      c.memberCode.toLowerCase().includes(q) ||
      c.providerName.toLowerCase().includes(q) ||
      txNo.includes(q) ||
      c.billingMonth.includes(q)
    );
  });
  const processedCentralInstallments = useMemo(
    () =>
      loans
        .flatMap((loan) =>
          loan.installments.flatMap((inst) => {
            const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
            if (subs.length > 0) {
              return subs
                .filter(
                  (s) =>
                    s.settlementChannel !== 'p2p' &&
                    (s.status === 'paid' || s.status === 'rejected')
                )
                .map((sub) => ({ loan, inst, submission: sub }));
            }
            if (
              inst.settlementChannel !== 'p2p' &&
              inst.status === 'paid' &&
              Boolean(inst.paidAt || inst.submittedAt)
            ) {
              return [{ loan, inst, submission: undefined as InstallmentSubmissionEntry | undefined }];
            }
            return [];
          })
        )
        .sort((a, b) => {
          const dateA = String(
            a.submission?.rejectedAt ||
              a.submission?.paidAt ||
              a.submission?.submittedAt ||
              a.inst.paidAt ||
              a.inst.submittedAt ||
              ''
          );
          const dateB = String(
            b.submission?.rejectedAt ||
              b.submission?.paidAt ||
              b.submission?.submittedAt ||
              b.inst.paidAt ||
              b.inst.submittedAt ||
              ''
          );
          return dateB.localeCompare(dateA);
        }),
    [loans]
  );
  const isGovernanceStaffRole =
    user.role === 'admin' || isAccountsMember || isShuraMember;
  const qardHasanActionCount =
    user.role === 'admin'
      ? shuraPendingLoans.length +
        pendingReviewLoans.length +
        pendingDisbursementLoans.length +
        votingLoans.length
      : isShuraMember
        ? shuraPendingLoans.length + pendingReviewLoans.length + votingLoans.length
        : isAccountsMember
          ? pendingReviewLoans.length + pendingDisbursementLoans.length + votingLoans.length
          : 0;
  const pendingRescheduleRequests = useMemo(() => {
    const items: Array<{
      meeting: CoopMeeting;
      request: NonNullable<CoopMeeting['rescheduleRequests']>[number];
    }> = [];
    for (const meeting of meetings) {
      if (meeting.status !== 'scheduled') continue;
      if (user.role !== 'admin' && meeting.createdById !== user.id) continue;
      for (const reqItem of meeting.rescheduleRequests || []) {
        if (reqItem.status === 'pending') {
          items.push({ meeting, request: reqItem });
        }
      }
    }
    return items.sort(
      (a, b) => Date.parse(b.request.requestedAt) - Date.parse(a.request.requestedAt)
    );
  }, [meetings, user.id, user.role]);
  const ballotsCount = votingLoans.length + openPolls.length + openProjects.length;
  const meetingsProfilesCount =
    scheduledMeetings.length +
    pendingProfileRequests.length +
    pendingRescheduleRequests.length;

  useEffect(() => {
    if (loading || hasUserSelectedTabRef.current) return;
    if (isShuraMember && !canConfirmCentral) {
      setActiveTab('qard-hasan');
      return;
    }
    if (!isGovernanceStaffRole) {
      if (pendingContributions.length > 0) {
        setActiveTab('contributions');
      } else if (pendingInstallments.length > 0) {
        setActiveTab('installments');
      }
      return;
    }
    if (
      (user.activeSessionRole === 'accounts_committee' && canActAsAccountsCommittee) ||
      (canActAsAccountsCommittee && !isShuraMember)
    ) {
      setActiveTab('p2p-routing');
      return;
    }
    if (canConfirmCentral && pendingContributions.length > 0) {
      setActiveTab('contributions');
      return;
    }
    if (qardHasanActionCount > 0) {
      setActiveTab('qard-hasan');
    } else if (pendingInstallments.length > 0 && (canConfirmCentral || user.role === 'admin')) {
      setActiveTab('installments');
    } else if (ballotsCount > 0) {
      setActiveTab('ballots');
    } else if (meetingsProfilesCount > 0) {
      setActiveTab('meetings-profiles');
    }
  }, [
    loading,
    activeRoleKey,
    user.role,
    isShuraMember,
    isGovernanceStaffRole,
    canConfirmCentral,
    canActAsAccountsCommittee,
    shuraPendingLoans.length,
    pendingContributions.length,
    qardHasanActionCount,
    pendingInstallments.length,
    ballotsCount,
    meetingsProfilesCount,
  ]);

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
        t('actionFailedTitle'),
        err instanceof Error ? err.message : t('unexpectedError')
      );
    } finally {
      setModalBusy(false);
    }
  }

  function confirmContributionDecision(c: Contribution, decision: 'approved' | 'rejected') {
    const txNo = c.decryptedDetails?.referenceId || c.maskedReference;
    if (decision === 'approved') {
      setModal({
        mode: 'confirm',
        tone: 'emerald',
        title: t('approveContribTitle', { name: c.memberName }),
        description: t('approveContribDesc'),
        details: [
          { label: t('member'), value: `${c.memberName} (${c.memberCode})` },
          { label: t('billingMonth'), value: formatBillingMonth(c.billingMonth) },
          { label: t('amount'), value: formatMoney(c.amount, ccy) },
          { label: t('channelProvider'), value: `${c.channel.toUpperCase()} · ${c.providerName}` },
          { label: t('txNumber'), value: txNo },
          { label: t('senderAccount'), value: c.decryptedDetails?.senderAccount || '—' },
        ],
        inputLabel: t('optionalRemarkLabel'),
        inputPlaceholder: t('optionalRemarkPlaceholder'),
        inputRequired: false,
        confirmLabel: t('approveCreditBtn'),
        run: async (note) => {
          await api.reviewContribution(c.id, 'approved', note || undefined);
          setModal(null);
          await onRefresh();
          toast.success(
            t('contribApprovedTitle'),
            t('contribApprovedDesc', {
              amount: formatMoney(c.amount, ccy),
              name: c.memberName,
              txNo,
            })
          );
        },
      });
    } else {
      setModal({
        mode: 'confirm',
        tone: 'red',
        title: t('denyContribTitle', { name: c.memberName }),
        description: t('denyContribDesc'),
        details: [
          { label: t('member'), value: `${c.memberName} (${c.memberCode})` },
          { label: t('amount'), value: formatMoney(c.amount, ccy) },
          { label: t('txNumber'), value: txNo },
        ],
        inputLabel: t('mandatoryNoteLabel'),
        inputPlaceholder: t('denyContribNotePlaceholder'),
        inputRequired: true,
        inputMultiline: true,
        confirmLabel: t('denyNotifyBtn'),
        run: async (note) => {
          await api.reviewContribution(c.id, 'rejected', note);
          setModal(null);
          await onRefresh();
          toast.warning(
            t('contribDeniedTitle'),
            t('contribDeniedDesc', { name: c.memberName, code: c.memberCode })
          );
        },
      });
    }
  }

  function confirmInitiateLoanVote(loan: LoanRequest) {
    const appId = loan.applicationId || loan.id;
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('initiateVoteTitle', { id: appId }),
      description: t('initiateVoteDesc'),
      details: [
        { label: t('borrower'), value: `${loan.borrowerName} (${loan.borrowerCode})` },
        { label: t('principal'), value: formatMoney(loan.amount, ccy) },
        {
          label: t('repaymentPlan'),
          value: t('repaymentPlanValue', { months: loan.installmentMonths }),
        },
        { label: t('purpose'), value: loan.purpose },
      ],
      inputLabel: t('votingWindowLabel'),
      inputPlaceholder: t('votingWindowPlaceholder'),
      inputRequired: true,
      initialInputValue: '48',
      confirmLabel: t('openSecretBallotBtn'),
      run: async (hoursInput) => {
        const hours = Math.min(720, Math.max(1, Math.round(Number(hoursInput) || 48)));
        await api.initiateLoanVote(loan.id, { durationHours: hours });
        setModal(null);
        await onRefresh();
        toast.success(
          t('votingOpenedTitle'),
          t('votingOpenedDesc', { id: appId, hours })
        );
      },
    });
  }

  function confirmDeclineLoanReview(loan: LoanRequest) {
    const appId = loan.applicationId || loan.id;
    setModal({
      mode: 'confirm',
      tone: 'red',
      title: t('declineLoanTitle', { id: appId }),
      description: t('declineLoanDesc'),
      details: [
        { label: t('borrower'), value: `${loan.borrowerName} (${loan.borrowerCode})` },
        { label: t('requestedAmount'), value: formatMoney(loan.amount, ccy) },
      ],
      inputLabel: t('reasonDecliningLabel'),
      inputPlaceholder: t('reasonDecliningLoanPlaceholder'),
      inputRequired: true,
      inputMultiline: true,
      confirmLabel: t('declineRequestBtn'),
      run: async (note) => {
        await api.adminReviewLoan(loan.id, 'reject', note);
        setModal(null);
        await onRefresh();
        toast.warning(
          t('loanDeclinedTitle'),
          t('loanDeclinedDesc', { id: appId, name: loan.borrowerName })
        );
      },
    });
  }

  function confirmShuraReview(loan: LoanRequest, decision: 'approve' | 'decline') {
    const appId = loan.applicationId || loan.id;
    const round = loan.shuraReviewRound || 1;
    const signedCount = (loan.shuraReviews || []).filter(
      (r) => r.decision === 'approve' && (r.round || 1) === round
    ).length;
    const requiredCount = Math.max(5, loan.shuraRequiredSignatures || 5);
    if (decision === 'approve') {
      setModal({
        mode: 'confirm',
        tone: 'emerald',
        title: t('shuraApproveTitle', { id: appId }),
        description: t('shuraApproveDesc', {
          name: loan.borrowerName,
          count: signedCount + 1,
          total: requiredCount,
        }),
        details: [
          { label: t('borrower'), value: `${loan.borrowerName} (${loan.borrowerCode})` },
          { label: t('requestedAmount'), value: formatMoney(loan.amount, ccy) },
          {
            label: t('shuraSignaturesLabel'),
            value: t('shuraSignaturesProgress', { count: signedCount, total: requiredCount }),
          },
          { label: t('purpose'), value: loan.purpose },
        ],
        inputLabel: t('shuraOptionalNoteLabel'),
        inputPlaceholder: t('shuraOptionalNotePlaceholder'),
        inputRequired: false,
        confirmLabel: t('shuraConfirmSignBtn'),
        run: async (note) => {
          await api.shuraReviewLoan(loan.id, {
            decision: 'approve',
            reason: note.trim() || undefined,
          });
          setModal(null);
          await onRefresh();
          toast.success(
            t('shuraSignedToastTitle'),
            t('shuraSignedToastDesc', { id: appId })
          );
        },
      });
    } else {
      setModal({
        mode: 'confirm',
        tone: 'red',
        title: t('shuraDeclineTitle', { id: appId }),
        description: t('shuraDeclineDesc', { name: loan.borrowerName }),
        details: [
          { label: t('borrower'), value: `${loan.borrowerName} (${loan.borrowerCode})` },
          { label: t('requestedAmount'), value: formatMoney(loan.amount, ccy) },
          { label: t('purpose'), value: loan.purpose },
        ],
        inputLabel: t('shuraDeclineReasonLabel'),
        inputPlaceholder: t('shuraDeclineReasonPlaceholder'),
        inputRequired: true,
        inputMultiline: true,
        confirmLabel: t('shuraConfirmDeclineBtn'),
        run: async (reason) => {
          await api.shuraReviewLoan(loan.id, {
            decision: 'decline',
            reason: reason.trim(),
          });
          setModal(null);
          await onRefresh();
          toast.warning(
            t('shuraDeclinedToastTitle'),
            t('shuraDeclinedToastDesc', { id: appId })
          );
        },
      });
    }
  }

  async function handleUpdateLoanPriority(
    loan: LoanRequest,
    urgencyLevel: 'normal' | 'high' | 'emergency'
  ) {
    if (priorityUpdatingId === loan.id) return;
    const appId = loan.applicationId || loan.id;
    setPriorityUpdatingId(loan.id);
    try {
      await api.updateLoanPriority(loan.id, { urgencyLevel });
      await onRefresh();
      toast.success(
        t('priorityUpdatedTitle'),
        t('priorityUpdatedDesc', {
          id: appId,
          priority: t(`urgencyLabel_${urgencyLevel}`),
        })
      );
    } catch (err) {
      showNotice(
        'red',
        t('actionFailedTitle'),
        err instanceof Error ? err.message : t('unexpectedError')
      );
    } finally {
      setPriorityUpdatingId(null);
    }
  }

  function confirmDisbursement(loan: LoanRequest) {
    const appId = loan.applicationId || loan.id;
    const insufficient = loan.amount > availableLiquidity;
    setModal({
      mode: 'confirm',
      tone: insufficient ? 'amber' : 'emerald',
      title: t('disburseTitle', { id: appId }),
      description: insufficient
        ? t('disburseWarnDesc', {
            amount: formatMoney(loan.amount, ccy),
            balance: formatMoney(availableLiquidity, ccy),
          })
        : t('disburseOkDesc', { amount: formatMoney(loan.amount, ccy) }),
      details: [
        { label: t('borrower'), value: `${loan.borrowerName} (${loan.borrowerCode})` },
        { label: t('disbursementAmount'), value: formatMoney(loan.amount, ccy) },
        { label: t('currentFundBalance'), value: formatMoney(availableLiquidity, ccy) },
        {
          label: t('payoutDestination'),
          value: loan.decryptedSensitiveNotes
            ? `${loan.decryptedSensitiveNotes.channel.toUpperCase()} · ${loan.decryptedSensitiveNotes.provider} (${loan.decryptedSensitiveNotes.disbursementAccount})`
            : t('encryptedPayoutFallback'),
        },
      ],
      inputLabel: t('disburseTxLabel'),
      inputPlaceholder: t('disburseTxPlaceholder'),
      inputRequired: false,
      confirmLabel: t('confirmDisburseBtn'),
      run: async (txNo) => {
        await api.disburseLoan(loan.id, txNo ? { transactionNumber: txNo } : undefined);
        setModal(null);
        await onRefresh();
        toast.success(
          t('loanDisbursedTitle'),
          t('loanDisbursedDesc', {
            amount: formatMoney(loan.amount, ccy),
            id: appId,
            txPart: txNo ? ` (Tx #${txNo})` : '',
          })
        );
      },
    });
  }

  function confirmBatchPriorityDefer() {
    const plan = treasury?.monthlyLiquidityPlan;
    if (!plan || plan.shortfallAmount <= 0) return;
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('batchDeferTitle'),
      description: t('batchDeferDesc', {
        shortfall: formatMoney(plan.shortfallAmount, ccy),
      }),
      confirmLabel: t('batchDeferConfirmBtn'),
      run: async () => {
        const res = await api.accountsPriorityDeferLoans();
        setModal(null);
        await onRefresh();
        toast.warning(
          t('batchDeferredTitle'),
          t('batchDeferredDesc', { count: res.deferredLoans.length })
        );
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
        toast.success(
          t('loanReactivatedToastTitle'),
          t('loanReactivatedToastDesc', { id: appId })
        );
      },
    });
  }

  function confirmReturnLoansToShura(targetLoans: LoanRequest[]) {
    if (targetLoans.length === 0) return;
    const targetDemand = Math.round(
      targetLoans.reduce((sum, l) => sum + l.amount, 0) * 100
    ) / 100;
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('returnToShuraTitle'),
      description: t('returnToShuraDesc', {
        count: targetLoans.length,
        demand: formatMoney(targetDemand, ccy),
        goal: formatMoney(thisMonthCollectionGoal, ccy),
      }),
      inputLabel: t('returnToShuraInputLabel'),
      inputPlaceholder: t('returnToShuraPlaceholder'),
      inputRequired: false,
      inputMultiline: true,
      confirmLabel: t('returnToShuraConfirmBtn'),
      run: async (note) => {
        const res = await api.accountsReturnLoansToShura({
          loanIds: targetLoans.map((l) => l.id),
          note: note?.trim() || undefined,
        });
        setModal(null);
        await onRefresh();
        toast.warning(
          t('returnToShuraSuccessTitle'),
          t('returnToShuraSuccessDesc', { count: res.returnedLoans.length })
        );
      },
    });
  }

  function confirmShuraPriorityAction(
    loan: LoanRequest,
    action: 'waitlist_next_month' | 'mark_central_cheque'
  ) {
    const appId = loan.applicationId || loan.id;
    const isWaitlist = action === 'waitlist_next_month';
    setModal({
      mode: 'confirm',
      tone: isWaitlist ? 'amber' : 'emerald',
      title: isWaitlist
        ? t('waitlistNextMonthTitle', { id: appId })
        : t('markChequeTitle', { id: appId }),
      description: isWaitlist
        ? t('waitlistNextMonthDesc', {
            name: loan.borrowerName,
            amount: formatMoney(loan.amount, ccy),
          })
        : t('markChequeDesc', {
            name: loan.borrowerName,
            amount: formatMoney(loan.amount, ccy),
          }),
      inputLabel: isWaitlist ? t('waitlistNoteLabel') : t('markChequeNoteLabel'),
      inputPlaceholder: isWaitlist
        ? t('waitlistNotePlaceholder')
        : t('markChequeNotePlaceholder'),
      inputRequired: false,
      inputMultiline: true,
      confirmLabel: isWaitlist ? t('waitlistNextMonthBtn') : t('markCentralChequeBtn'),
      run: async (note) => {
        await api.shuraPriorityActionLoan(loan.id, {
          action,
          note: note?.trim() || undefined,
        });
        setModal(null);
        await onRefresh();
        toast.success(
          isWaitlist ? t('waitlistedSuccessTitle') : t('markedChequeSuccessTitle'),
          isWaitlist
            ? t('waitlistedSuccessDesc', { id: appId })
            : t('markedChequeSuccessDesc', { id: appId })
        );
      },
    });
  }

  function openChequeEntryModal(loan: LoanRequest) {
    setChequeModalLoan(loan);
    setChequeNumber('');
    setChequeBankName(loan.decryptedSensitiveNotes?.provider || '');
    setChequeDate('');
    setChequeNotes('');
  }

  async function handleSubmitChequeDisbursement() {
    if (!chequeModalLoan) return;
    const cleanCheque = chequeNumber.trim();
    if (cleanCheque.length < 3) {
      toast.error(t('chequeNumberRequired'));
      return;
    }
    setChequeBusy(true);
    try {
      const appId = chequeModalLoan.applicationId || chequeModalLoan.id;
      await api.bankChequeDisburseLoan(chequeModalLoan.id, {
        chequeNumber: cleanCheque,
        bankName: chequeBankName.trim() || undefined,
        chequeDate: chequeDate.trim() || undefined,
        notes: chequeNotes.trim() || undefined,
      });
      setChequeModalLoan(null);
      await onRefresh();
      toast.success(
        t('chequeDisbursedTitle'),
        t('chequeDisbursedDesc', { cheque: cleanCheque, id: appId })
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tCommon('error'));
    } finally {
      setChequeBusy(false);
    }
  }

  function confirmInstallmentDecision(
    loan: LoanRequest,
    installmentNumber: number,
    decision: 'approve' | 'reject',
    submission?: InstallmentSubmissionEntry
  ) {
    const appId = loan.applicationId || loan.id;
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
        title: t('acceptInstTitle', { num: installmentNumber, id: appId }),
        description: t('acceptInstDesc'),
        details: [
          { label: t('borrower'), value: `${loan.borrowerName} (${loan.borrowerCode})` },
          { label: t('installmentAmount'), value: formatMoney(amountValue, ccy) },
          { label: t('provider'), value: providerLabel },
          { label: t('txNumber'), value: txNo },
        ],
        confirmLabel: t('acceptRestoreBtn'),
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
            t('instAcceptedTitle'),
            t('instAcceptedDesc', { num: installmentNumber, id: appId, txNo })
          );
        },
      });
    } else {
      setModal({
        mode: 'confirm',
        tone: 'red',
        title: t('denyInstTitle', { num: installmentNumber, id: appId }),
        description: t('denyInstDesc'),
        details: [
          { label: t('borrower'), value: `${loan.borrowerName} (${loan.borrowerCode})` },
          { label: t('txNumber'), value: txNo },
        ],
        inputLabel: t('mandatoryNoteLabel'),
        inputPlaceholder: t('denyInstPlaceholder'),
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
            t('instDeniedTitle'),
            t('instDeniedDesc', { name: loan.borrowerName, num: installmentNumber })
          );
        },
      });
    }
  }

  function confirmRevealBallot(
    type: 'loan' | 'poll' | 'project',
    id: string,
    title: string,
    castCount: number
  ) {
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('revealBallotTitle'),
      description: t('revealBallotDesc'),
      details: [
        { label: t('ballotItem'), value: title },
        { label: t('secretBallotsCast'), value: String(castCount) },
      ],
      confirmLabel: t('stopRevealBtn'),
      run: async () => {
        if (type === 'loan') {
          await api.revealLoanVote(id);
        } else if (type === 'poll') {
          await api.revealPoll(id);
        } else {
          await api.revealHalalProjectVote(id);
        }
        setModal(null);
        await onRefresh();
        toast.success(t('voteRevealedTitle'), t('voteRevealedDesc', { title }));
      },
    });
  }

  function confirmProfileReqReview(req: ProfileChangeRequest, decision: 'approved' | 'rejected') {
    if (decision === 'approved') {
      setModal({
        mode: 'confirm',
        tone: 'emerald',
        maxWidthClass: 'max-w-3xl',
        title: t('approveProfileTitle', { name: req.memberName }),
        description: t('approveProfileDesc'),
        customContent: <ProfileChangeDiffPreview request={req} />,
        confirmLabel: t('approveProfileBtn'),
        run: async () => {
          await api.reviewProfileChangeRequest(req.id, 'approved');
          setModal(null);
          await onRefresh();
          toast.success(
            t('profileApprovedTitle'),
            t('profileApprovedDesc', { name: req.memberName })
          );
        },
      });
    } else {
      setModal({
        mode: 'confirm',
        tone: 'red',
        maxWidthClass: 'max-w-3xl',
        title: t('declineProfileTitle', { name: req.memberName }),
        description: t('declineProfileDesc'),
        customContent: <ProfileChangeDiffPreview request={req} />,
        inputLabel: t('reasonDecliningLabel'),
        inputPlaceholder: t('declineProfilePlaceholder'),
        inputRequired: true,
        inputMultiline: true,
        confirmLabel: t('declineRequestBtn'),
        run: async (note) => {
          await api.reviewProfileChangeRequest(req.id, 'rejected', note);
          setModal(null);
          await onRefresh();
          toast.warning(
            t('profileDeclinedTitle'),
            t('profileDeclinedDesc', { name: req.memberName })
          );
        },
      });
    }
  }

  async function handleCreateP2pAssignment(e: FormEvent) {
    e.preventDefault();
    if (!canActAsAccountsCommittee) return;
    if (!p2pPayerUserId || !p2pTargetLoanId) {
      showNotice('red', t('actionFailedTitle'), t('p2pSelectRequiredError'));
      return;
    }
    if (p2pValidationError) {
      showNotice('red', t('actionFailedTitle'), p2pValidationError);
      return;
    }
    setP2pSubmitting(true);
    try {
      const noteTrimmed = p2pNote.trim() || undefined;
      const contribMonthsPayload = isConsolidatedContrib
        ? {
            consolidated: true,
            billingMonths: selectableContribMonths.map((m) => m.billingMonth),
          }
        : {
            billingMonth: selectedContribMonthItem?.billingMonth || undefined,
          };
      const kistiInstsPayload = isConsolidatedKisti
        ? {
            consolidated: true,
            installmentNumbers: selectableDueInstallments.map((i) => i.installmentNumber),
            dueDate: selectableDueInstallments[0]?.dueDate,
          }
        : {
            installmentNumber: selectedKistiDueItem?.installmentNumber,
            dueDate: selectedKistiDueItem?.dueDate,
          };

      if (p2pMode === 'both') {
        await api.createP2pAssignment({
          mode: 'both',
          payerUserId: p2pPayerUserId,
          targetLoanId: p2pTargetLoanId,
          contributionAmount: plannedContribAmount,
          ...(isConsolidatedContrib
            ? {
                contributionConsolidated: true,
                billingMonths: contribMonthsPayload.billingMonths,
              }
            : {
                billingMonth: contribMonthsPayload.billingMonth,
              }),
          installmentAmount: plannedKistiAmount,
          ...(isConsolidatedKisti
            ? {
                installmentConsolidated: true,
                installmentNumbers: kistiInstsPayload.installmentNumbers,
              }
            : {
                installmentNumber: kistiInstsPayload.installmentNumber,
              }),
          dueDate: kistiInstsPayload.dueDate,
          relevantMonth: p2pRelevantMonth,
          note: noteTrimmed,
        });
      } else if (p2pMode === 'contribution') {
        await api.createP2pAssignment({
          paymentType: 'contribution',
          payerUserId: p2pPayerUserId,
          targetLoanId: p2pTargetLoanId,
          assignedAmount: plannedContribAmount,
          ...contribMonthsPayload,
          relevantMonth: p2pRelevantMonth,
          note: noteTrimmed,
        });
      } else {
        await api.createP2pAssignment({
          paymentType: 'installment',
          payerUserId: p2pPayerUserId,
          targetLoanId: p2pTargetLoanId,
          assignedAmount: plannedKistiAmount,
          ...kistiInstsPayload,
          relevantMonth: p2pRelevantMonth,
          note: noteTrimmed,
        });
      }
      setP2pNote('');
      setP2pContribAmountMode('full');
      setP2pKistiAmountMode('full');
      setP2pBillingMonth(ALL_DUE_OPTION);
      setP2pInstallmentNumber(ALL_DUE_OPTION);
      setAssignModalOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.p2pAssignments() }),
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'p2p-targets'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'p2p-payer-dues'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard', 'monthly-payment-orders'] }),
        onRefresh(),
      ]);
      toast.success(t('p2pAssignedToastTitle'), t('p2pAssignedToastDesc'));
    } catch (err) {
      showNotice(
        'red',
        t('actionFailedTitle'),
        err instanceof Error ? err.message : t('unexpectedError')
      );
    } finally {
      setP2pSubmitting(false);
    }
  }

  function confirmCancelP2pAssignment(item: P2pPaymentAssignment) {
    setModal({
      mode: 'confirm',
      tone: 'red',
      title: t('p2pCancelConfirmTitle'),
      description: t('p2pCancelConfirmDesc', {
        payer: `${item.payerName} (${item.payerCode})`,
        recipient: `${item.recipientName} (${item.recipientCode})`,
        amount: formatMoney(item.assignedAmount, ccy),
      }),
      inputLabel: t('optionalRemarkLabel'),
      inputPlaceholder: t('p2pCancelReasonPlaceholder'),
      inputRequired: false,
      confirmLabel: t('p2pCancelConfirmBtn'),
      run: async (reason) => {
        await api.cancelP2pAssignment(item.id, reason.trim() || undefined);
        setModal(null);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.p2pAssignments() }),
          queryClient.invalidateQueries({ queryKey: ['dashboard', 'p2p-targets'] }),
          queryClient.invalidateQueries({ queryKey: ['dashboard', 'p2p-payer-dues'] }),
          queryClient.invalidateQueries({ queryKey: ['dashboard', 'monthly-payment-orders'] }),
          onRefresh(),
        ]);
        toast.info(t('p2pCancelledToastTitle'), t('p2pCancelledToastDesc'));
      },
    });
  }

  function confirmReassignP2pAssignment(item: P2pPaymentAssignment) {
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: tP2pResp('reassignModalTitle'),
      description: tP2pResp('reassignModalDesc', {
        payer: `${item.payerName} (${item.payerCode})`,
        recipient: `${item.recipientName} (${item.recipientCode})`,
        amount: formatMoney(item.assignedAmount, ccy),
      }),
      inputLabel: t('optionalRemarkLabel'),
      inputPlaceholder:
        item.assigneeResponseMessage || tP2pResp('reassignModalReasonPlaceholder'),
      inputRequired: false,
      confirmLabel: tP2pResp('reassignModalConfirmBtn'),
      run: async (reason) => {
        const finalReason =
          reason.trim() ||
          item.assigneeResponseMessage ||
          tP2pResp('reassignModalDefaultReason');
        await api.cancelP2pAssignment(item.id, finalReason);
        setModal(null);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.p2pAssignments() }),
          queryClient.invalidateQueries({ queryKey: ['dashboard', 'p2p-targets'] }),
          queryClient.invalidateQueries({ queryKey: ['dashboard', 'p2p-payer-dues'] }),
          queryClient.invalidateQueries({ queryKey: ['dashboard', 'monthly-payment-orders'] }),
          onRefresh(),
        ]);
        toast.info(t('p2pCancelledToastTitle'), tP2pResp('reassignModalToastDesc'));
        setP2pTargetLoanId(item.targetLoanId);
        setP2pPayerUserId('');
        setP2pBillingMonth(ALL_DUE_OPTION);
        setP2pInstallmentNumber(ALL_DUE_OPTION);
        setP2pContribAmountMode('full');
        setP2pKistiAmountMode('full');
        setP2pNote(item.note || '');
        setAssignModalOpen(true);
      },
    });
  }

  const filteredP2pAssignments = useMemo(() => {
    return p2pAssignments.filter((item) => {
      if (p2pStatusFilter !== 'all' && item.status !== p2pStatusFilter) return false;
      if (p2pTypeFilter !== 'all' && item.paymentType !== p2pTypeFilter) return false;
      return true;
    });
  }, [p2pAssignments, p2pStatusFilter, p2pTypeFilter]);

  const otherLoanApplications = useMemo(() => {
    const eligibleIds = new Set(eligibleP2pTargets.map((target) => target.loanId));
    return loans
      .filter(
        (l) =>
          !eligibleIds.has(l.id) &&
          (l.status === 'pending_shura_review' ||
            l.status === 'pending_manager_review' ||
            l.status === 'pending_vote' ||
            l.status === 'deferred_next_month' ||
            l.status === 'pending_accounts_decision' ||
            l.status === 'approved_pending_disbursement')
      )
      .sort(byPriorityDesc);
  }, [loans, eligibleP2pTargets]);

  const tabs: Array<{
    id: CommitteeDeskTab;
    label: string;
    count: number;
    Icon: typeof CreditCard;
    activeClass: string;
    idleClass: string;
    activeTextClass: string;
    activeIconClass: string;
    hoverClass: string;
  }> = [
    {
      id: 'p2p-routing',
      label: t('tabs.p2pRouting'),
      count: activeP2pAssignmentsCount,
      Icon: ArrowRightLeft,
      activeClass: 'border-sky-500 dark:border-sky-500/80 bg-sky-50/85 dark:bg-sky-950/40 shadow-xs',
      idleClass: 'amanah-card-sky border-sky-200/85 dark:border-sky-800/60',
      activeTextClass: 'text-sky-800 dark:text-sky-300',
      activeIconClass: 'text-sky-600 dark:text-sky-400',
      hoverClass: 'hover:border-sky-400 dark:hover:border-sky-700',
    },
    {
      id: 'contributions',
      label: t('tabs.contributions'),
      count: pendingContributions.length,
      Icon: CreditCard,
      activeClass: 'border-emerald-500 dark:border-emerald-500/80 bg-emerald-50/85 dark:bg-emerald-950/40 shadow-xs',
      idleClass: 'amanah-card-emerald border-emerald-200/85 dark:border-emerald-800/60',
      activeTextClass: 'text-emerald-800 dark:text-emerald-300',
      activeIconClass: 'text-emerald-600 dark:text-emerald-400',
      hoverClass: 'hover:border-emerald-400 dark:hover:border-emerald-700',
    },
    {
      id: 'qard-hasan',
      label: t('tabs.qardHasan'),
      count: qardHasanActionCount,
      Icon: HandCoins,
      activeClass: 'border-teal-500 dark:border-teal-500/80 bg-teal-50/85 dark:bg-teal-950/40 shadow-xs',
      idleClass: 'amanah-card-teal border-teal-200/85 dark:border-teal-800/60',
      activeTextClass: 'text-teal-800 dark:text-teal-300',
      activeIconClass: 'text-teal-600 dark:text-teal-400',
      hoverClass: 'hover:border-teal-400 dark:hover:border-teal-700',
    },
    {
      id: 'installments',
      label: t('tabs.installments'),
      count: pendingInstallments.length,
      Icon: ShieldCheck,
      activeClass: 'border-emerald-500 dark:border-emerald-500/80 bg-emerald-50/85 dark:bg-emerald-950/40 shadow-xs',
      idleClass: 'amanah-card-emerald border-emerald-200/85 dark:border-emerald-800/60',
      activeTextClass: 'text-emerald-800 dark:text-emerald-300',
      activeIconClass: 'text-emerald-600 dark:text-emerald-400',
      hoverClass: 'hover:border-emerald-400 dark:hover:border-emerald-700',
    },
    {
      id: 'ballots',
      label: t('tabs.ballots'),
      count: ballotsCount,
      Icon: Vote,
      activeClass: 'border-amber-500 dark:border-amber-500/80 bg-amber-50/85 dark:bg-amber-950/40 shadow-xs',
      idleClass: 'amanah-card-amber border-amber-200/85 dark:border-amber-800/60',
      activeTextClass: 'text-amber-800 dark:text-amber-300',
      activeIconClass: 'text-amber-600 dark:text-amber-400',
      hoverClass: 'hover:border-amber-400 dark:hover:border-amber-700',
    },
    {
      id: 'meetings-profiles',
      label: t('tabs.meetingsProfiles'),
      count: meetingsProfilesCount,
      Icon: CalendarPlus,
      activeClass: 'border-sky-500 dark:border-sky-500/80 bg-sky-50/85 dark:bg-sky-950/40 shadow-xs',
      idleClass: 'amanah-card-sky border-sky-200/85 dark:border-sky-800/60',
      activeTextClass: 'text-sky-800 dark:text-sky-300',
      activeIconClass: 'text-sky-600 dark:text-sky-400',
      hoverClass: 'hover:border-sky-400 dark:hover:border-sky-700',
    },
  ];

  const visibleTabs = useMemo(() => {
    const allowedSet = new Set<CommitteeDeskTab>(
      getAllowedCommitteeDeskTabs({
        isAdmin: user.role === 'admin',
        isAccountsMember,
        isShuraMember,
        isBankHolderMember,
        isSmsReceiver,
      })
    );
    return allowedSet.size > 0
      ? tabs.filter((tabItem) => allowedSet.has(tabItem.id))
      : tabs;
  }, [tabs, user.role, isAccountsMember, isShuraMember, isBankHolderMember, isSmsReceiver]);

  useEffect(() => {
    if (visibleTabs.length > 0 && !visibleTabs.some((tabItem) => tabItem.id === activeTab)) {
      setActiveTab(visibleTabs[0].id);
    }
  }, [visibleTabs, activeTab]);

  const deskTitle =
    user.role === 'admin'
      ? t('governanceTitle')
      : isShuraMember
        ? t('shuraTitle')
        : isAccountsMember
          ? t('accountsTitle')
          : isBankHolderMember || isSmsReceiver
            ? t('bankTitle')
            : t('title');
  const deskSubtitle =
    user.role === 'admin'
      ? t('headerSubtitle')
      : isShuraMember
        ? t('shuraHeaderSubtitle')
        : isAccountsMember
          ? t('accountsHeaderSubtitle')
          : isBankHolderMember || isSmsReceiver
            ? t('bankHeaderSubtitle')
            : t('headerSubtitle');

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      className="space-y-5 sm:space-y-6"
    >
      {/* Editorial Treasury Header + Underline Queue Navigation */}
      <header className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-6">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <ClipboardCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{deskTitle}</span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
              {deskSubtitle}
            </h2>
          </div>

          <div className="shrink-0 self-start sm:self-end text-left sm:text-right">
            <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums tracking-tight text-emerald-700 dark:text-emerald-400">
              {loading ? (
                <Skeleton width={120} height={28} />
              ) : (
                t('availableFundBalanceLabel', {
                  amount: formatMoney(availableLiquidity, ccy),
                })
              )}
            </div>
          </div>
        </div>

        {/* Clean Hairline Underline Tab Rail */}
        <nav
          role="tablist"
          aria-label={deskTitle}
          className="border-b border-slate-200 dark:border-slate-800 flex items-center gap-5 sm:gap-7 overflow-x-auto no-scrollbar"
        >
          {visibleTabs.map((tab) => {
            const active = activeTab === tab.id;
            const Icon = tab.Icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  hasUserSelectedTabRef.current = true;
                  setActiveTab(tab.id);
                  onTabChange?.(tab.id);
                }}
                className={`relative min-h-[44px] py-2.5 text-xs sm:text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 rounded-t ${
                  active
                    ? 'text-slate-900 dark:text-white font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    active
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                  aria-hidden="true"
                />
                <span>{tab.label}</span>
                <span
                  className={`font-mono text-xs tabular-nums ${
                    active
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : tab.count > 0
                        ? 'text-slate-700 dark:text-slate-300 font-medium'
                        : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {loading ? '—' : tab.count}
                </span>
                {active && (
                  <motion.span
                    layoutId="committee-desk-tab-line"
                    transition={{ type: 'spring', bounce: 0.15, duration: 0.28 }}
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-emerald-600 dark:bg-emerald-400"
                  />
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Urgent over-target alert only when outside Qard Hasan tab */}
      {canActAsAccountsCommittee &&
        activeTab !== 'qard-hasan' &&
        collectionGoalOverage > 0 &&
        returnableToShuraLoans.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/85 dark:bg-amber-950/35 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span className="leading-snug">
                {t('goalOverTargetWarning', { amount: formatMoney(collectionGoalOverage, ccy) })}
              </span>
            </div>
            <button
              type="button"
              disabled={modalBusy}
              onClick={() => confirmReturnLoansToShura(returnableToShuraLoans)}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
            >
              {t('returnAllToShuraBtn')}
            </button>
          </div>
        )}

      {/* Collection Goal vs Shura Demand (shown on Qard Hasan tab where loan decisions happen) */}
      {canActAsAccountsCommittee && activeTab === 'qard-hasan' && (
        <section className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-4 py-4 sm:px-6 border-b border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="space-y-0.5">
              <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                {t('monthCollectionGoalTitle', {
                  month: formatBillingMonth(treasury?.thisMonthKey || currentMonthKey),
                })}
              </h3>
              <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {t('goalCollectedSoFar', {
                  savings: formatMoney(treasury?.thisMonthContributionCollected ?? 0, ccy),
                  kisti: formatMoney(treasury?.thisMonthHasanInstallmentCollected ?? 0, ccy),
                })}
              </p>
            </div>
            {returnableToShuraLoans.length > 0 && collectionGoalOverage > 0 && (
              <button
                type="button"
                disabled={modalBusy}
                onClick={() => confirmReturnLoansToShura(returnableToShuraLoans)}
                className="min-h-[38px] sm:min-h-[34px] px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors whitespace-nowrap"
              >
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('returnAllToShuraBtn')}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 border-b border-slate-200/80 dark:border-slate-800 divide-y lg:divide-y-0 divide-slate-200/80 dark:divide-slate-800">
            <div className="px-4 py-3.5 sm:px-6 border-r border-slate-200/80 dark:border-slate-800">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('goalMonthlySavingsLabel')}
              </div>
              <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {loading ? <Skeleton width={76} height={22} /> : formatMoney(thisMonthSavingsTarget, ccy)}
              </div>
            </div>
            <div className="px-4 py-3.5 sm:px-6 lg:border-r border-slate-200/80 dark:border-slate-800">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('goalQardInstallmentsLabel')}
              </div>
              <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {loading ? <Skeleton width={76} height={22} /> : formatMoney(thisMonthKistiTarget, ccy)}
              </div>
            </div>
            <div className="px-4 py-3.5 sm:px-6 border-r border-slate-200/80 dark:border-slate-800">
              <div className="text-xs text-emerald-700 dark:text-emerald-400">
                {t('goalTotalTargetLabel')}
              </div>
              <div className="mt-1 text-base sm:text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {loading ? <Skeleton width={76} height={22} /> : formatMoney(thisMonthCollectionGoal, ccy)}
              </div>
            </div>
            <div className="px-4 py-3.5 sm:px-6">
              <div
                className={`text-xs ${
                  collectionGoalOverage > 0
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-teal-700 dark:text-teal-400'
                }`}
              >
                {t('goalShuraAcceptedLabel', { count: shuraAcceptedThisMonthLoans.length })}
              </div>
              <div
                className={`mt-1 text-base sm:text-lg font-bold font-mono tabular-nums ${
                  collectionGoalOverage > 0
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-teal-700 dark:text-teal-400'
                }`}
              >
                {loading ? <Skeleton width={76} height={22} /> : formatMoney(shuraAcceptedTotalDemand, ccy)}
              </div>
            </div>
          </div>

          <div className="px-4 py-3.5 sm:px-6 space-y-2 bg-slate-50/40 dark:bg-slate-950/30">
            <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  collectionGoalOverage > 0 ? 'bg-rose-500' : 'bg-emerald-600 dark:bg-emerald-500'
                }`}
                style={{ width: `${collectionGoalUsagePct}%` }}
              />
            </div>
            <p
              className={`text-xs ${
                collectionGoalOverage > 0
                  ? 'text-amber-800 dark:text-amber-300 font-medium'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {collectionGoalOverage > 0
                ? t('goalOverTargetWarning', { amount: formatMoney(collectionGoalOverage, ccy) })
                : t('goalWithinTargetNote', { remaining: formatMoney(collectionGoalRemaining, ccy) })}
            </p>
          </div>
        </section>
      )}

      {/* Bank Desk: Central Fund Cheque Disbursements (ANY Bank Account Holder can enter & initiate) */}
      {isBankDeskRole && (
        <section className="amanah-card-teal backdrop-blur-xl border border-teal-200/85 dark:border-teal-800/60 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
          <div className="space-y-0.5">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <HandCoins className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" aria-hidden="true" />
              <span>{t('chequeSectionTitle', { count: chequePendingLoans.length })}</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {t('chequeSectionSubtitle')}
            </p>
          </div>

          {chequePendingLoans.length === 0 ? (
            <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-center text-slate-500 dark:text-slate-400">
              {t('chequeSectionEmpty')}
            </div>
          ) : (
            <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              {chequePendingLoans.map((loan) => {
                const isSelf = loan.borrowerId === user.id;
                const chequeMeta = loan.centralChequeDisbursement;
                return (
                  <div
                    key={`cheque-pending-${loan.id}`}
                    className="px-4 py-3.5 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 text-xs min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                        <span className="font-mono">{loan.applicationId || loan.id}</span>
                        <span>·</span>
                        <span>{loan.borrowerName}</span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          ({loan.borrowerCode})
                        </span>
                        <span>·</span>
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">
                          {formatMoney(loan.amount, ccy)}
                        </span>
                      </div>
                      {chequeMeta && (
                        <div className="text-slate-600 dark:text-slate-400">
                          {t('chequeMarkedByPrefix', { name: chequeMeta.markedByName })}
                          {chequeMeta.note ? ` · ${chequeMeta.note}` : ''}
                        </div>
                      )}
                    </div>
                    <div className="shrink-0">
                      {isBankHolderMember && !isSelf ? (
                        <button
                          type="button"
                          disabled={chequeBusy}
                          onClick={() => openChequeEntryModal(loan)}
                          className="min-h-[42px] sm:min-h-0 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('enterChequeBtn')}</span>
                        </button>
                      ) : (
                        <span className="px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-xs font-medium text-amber-700 dark:text-amber-300">
                          {t('selfSubmittedPayoutNote')}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {chequeDisbursedLoans.length > 0 && (
            <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('chequeHistoryHeading', { count: chequeDisbursedLoans.length })}
              </h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {chequeDisbursedLoans.map((loan) => {
                  const meta = loan.centralChequeDisbursement!;
                  return (
                    <div
                      key={`cheque-done-${loan.id}`}
                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                          <span className="font-mono">{loan.applicationId || loan.id}</span>
                          <span>·</span>
                          <span>{loan.borrowerName}</span>
                          <span>·</span>
                          <span className="font-mono text-emerald-700 dark:text-emerald-400">
                            {formatMoney(loan.amount, ccy)}
                          </span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-400 font-mono">
                          {t('chequeEnteredByPrefix', {
                            cheque: meta.chequeNumber || '—',
                            bank: meta.bankName || 'Cooperative Bank',
                            name: meta.enteredByName || '—',
                          })}
                        </div>
                      </div>
                      <StatusText status={loan.status} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      <AnimatePresence mode="wait" initial={false}>
      {/* TAB 1: Pending Monthly Contributions */}
      {activeTab === 'contributions' && (
        <motion.section
          key="tab-contributions"
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -3 }}
          transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
          className="border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold tracking-tight text-slate-900 dark:text-white">
                {t('pendingContribHeading', { count: pendingContributions.length })}
              </h3>
            </div>
            <div className="relative w-full sm:w-64">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={contribSearch}
                onChange={(e) => setContribSearch(e.target.value)}
                placeholder={t('searchContribPlaceholder')}
                className="w-full min-h-[44px] sm:min-h-0 pl-8 pr-3 py-1.5 text-sm sm:text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 transition-colors"
              />
            </div>
          </div>

          {isBankDeskRole && (
            <div className="p-3 rounded-xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/75 dark:bg-sky-950/30 text-xs text-sky-900 dark:text-sky-200 leading-relaxed">
              {t('centralAccountOnlyNotice')}
            </div>
          )}

          {isBankHolderMember && !isSmsReceiver && (
            <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/75 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <div className="font-semibold">{t('bankHolderOfflineTitle')}</div>
              <p className="text-amber-800 dark:text-amber-300 leading-relaxed">
                {t('bankHolderOfflineDesc')}
              </p>
            </div>
          )}

          {loading ? (
            <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              {[1, 2, 3].map((row) => (
                <div
                  key={row}
                  className="px-4 py-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 flex-1">
                    <Skeleton width={260} height={14} />
                    <Skeleton width={340} height={12} />
                  </div>
                  <div className="flex items-center gap-2">
                    <Skeleton width={90} height={32} borderRadius={8} />
                    <Skeleton width={116} height={32} borderRadius={8} />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredPendingContributions.length === 0 ? (
            <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-center text-slate-500 dark:text-slate-400">
              {pendingContributions.length === 0
                ? t('allContribProcessed')
                : t('noContribMatch')}
            </div>
          ) : (
            <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              {filteredPendingContributions.map((c) => {
                const txNo = c.decryptedDetails?.referenceId || c.maskedReference;
                return (
                  <div
                    key={c.id}
                    className="px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 hover:bg-emerald-50/20 dark:hover:bg-slate-800/30 transition-colors"
                  >
                    <div className="space-y-1 text-xs min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                        {onViewMemberProfile ? (
                          <button
                            type="button"
                            onClick={() => onViewMemberProfile(c.userId)}
                            className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {c.memberName}
                          </button>
                        ) : (
                          <span>{c.memberName}</span>
                        )}
                        <span className="font-mono text-slate-500 dark:text-slate-400">({c.memberCode})</span>
                        <span>·</span>
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">
                          {formatMoney(c.amount, ccy)}
                        </span>
                        <span>·</span>
                        <span className="font-mono text-teal-700 dark:text-teal-400">
                          {formatBillingMonth(c.billingMonth)}
                        </span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-400 font-mono">
                        {c.channel.toUpperCase()} · {c.providerName} · Tx #{txNo} ·{' '}
                        {t('senderPrefix', { account: c.decryptedDetails?.senderAccount || '—' })}
                      </div>
                      {c.decryptedDetails?.notes && (
                        <div className="text-slate-500 dark:text-slate-400">
                          {t('memberNotePrefix', { note: c.decryptedDetails.notes })}
                        </div>
                      )}
                      {toSafeHref(c.receiptPhotoUrl) && (
                        <a
                          href={toSafeHref(c.receiptPhotoUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 hover:underline font-medium"
                        >
                          <span>{t('inspectReceiptSlip')}</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0 w-full lg:w-auto">
                      {!canConfirmCentral ? (
                        <span className="col-span-2 text-xs font-medium text-amber-700 dark:text-amber-400 px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-center">
                          {centralVerifierOnlyNote}
                        </span>
                      ) : user.role === 'admin' || canVerifyOwnAsSmsReceiver || c.userId !== user.id ? (
                        <>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmContributionDecision(c, 'approved')}
                            className="min-h-[44px] sm:min-h-0 justify-center px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 shadow-sm shadow-emerald-600/20 hover:shadow-md transition-all duration-150 active:scale-[0.98]"
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('approve')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmContributionDecision(c, 'rejected')}
                            className="min-h-[44px] sm:min-h-0 justify-center px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white hover:border-rose-600 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-all active:scale-[0.98]"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('denyWithNote')}</span>
                          </button>
                        </>
                      ) : (
                        <span className="col-span-2 text-xs font-medium text-amber-700 dark:text-amber-400 px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-center">
                          {t('peerAdminRequired')}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {isBankDeskRole && (
            <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-3">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                {t('centralContribHistoryHeading', {
                  count: filteredProcessedCentralContributions.length,
                })}
              </h4>
              {filteredProcessedCentralContributions.length === 0 ? (
                <div className="p-5 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-center text-slate-500 dark:text-slate-400">
                  {t('centralContribHistoryEmpty')}
                </div>
              ) : (
                <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredProcessedCentralContributions.map((c) => {
                    const txNo = c.decryptedDetails?.referenceId || c.maskedReference;
                    return (
                      <div
                        key={`hist-${c.id}`}
                        className="px-4 py-3 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                            <span>{c.memberName}</span>
                            <span className="font-mono text-slate-500 dark:text-slate-400">
                              ({c.memberCode})
                            </span>
                            <span>·</span>
                            <span className="font-mono text-emerald-700 dark:text-emerald-400">
                              {formatMoney(c.amount, ccy)}
                            </span>
                            <span>·</span>
                            <span className="font-mono text-teal-700 dark:text-teal-400">
                              {formatBillingMonth(c.billingMonth)}
                            </span>
                          </div>
                          <div className="text-slate-600 dark:text-slate-400 font-mono">
                            {c.channel.toUpperCase()} · {c.providerName} · Tx #{txNo}
                          </div>
                          {(c.reviewedAt || c.submittedAt) && (
                            <div className="text-slate-500 dark:text-slate-400">
                              {formatDateTime(c.reviewedAt || c.submittedAt)}
                              {c.reviewerName ? ` · ${c.reviewerName}` : ''}
                            </div>
                          )}
                        </div>
                        <div className="shrink-0">
                          <StatusText status={c.status} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </motion.section>
      )}

      {/* TAB 2: Qard Hasan 3-Stage Workflow */}
      {activeTab === 'qard-hasan' && (
        <motion.div
          key="tab-qard-hasan"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16 }}
          className="space-y-6"
        >
          {/* Shura Committee 5-Signature Verification Queue */}
          <section className="border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="space-y-1">
              <h3 className="text-base font-semibold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <span>{t('shuraQueueHeading', { count: shuraPendingLoans.length })}</span>
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {t('shuraFiveSignaturesHint')}
              </p>
            </div>

            {shuraPendingLoans.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                {t('shuraQueueEmpty')}
              </div>
            ) : (
              <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {shuraPendingLoans.map((loan) => {
                  const round = loan.shuraReviewRound || 1;
                  const approvals = (loan.shuraReviews || []).filter(
                    (r) => r.decision === 'approve' && (r.round || 1) === round
                  );
                  const votesCastCount = loan.shuraVotesCount ?? approvals.length;
                  const requiredCount = Math.max(5, loan.shuraRequiredSignatures || 5);
                  const alreadySigned =
                    Boolean(loan.hasCurrentUserShuraReviewed) ||
                    (loan.shuraReviews || []).some(
                      (r) => (r.isSelf || r.memberId === user.id) && (r.round || 1) === round
                    );
                  const isSelfBorrower = loan.borrowerId === user.id && user.role !== 'admin';
                  const urgency = loan.urgencyLevel || 'normal';
                  return (
                    <div
                      key={loan.id}
                      className="px-4 py-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-amber-50/25 dark:bg-amber-950/10"
                    >
                      <div className="space-y-1.5 text-xs min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">
                            {loan.applicationId || loan.id}
                          </span>
                          <StatusText status={loan.status} />
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-semibold ${
                              urgency === 'emergency'
                                ? 'text-rose-700 dark:text-rose-400'
                                : urgency === 'high'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-500 dark:text-slate-400 font-medium'
                            }`}
                          >
                            <span aria-hidden="true">·</span>
                            <span>{t(`urgencyLabel_${urgency}`)}</span>
                          </span>
                          <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
                            {t('shuraSignaturesProgress', {
                              count: votesCastCount,
                              total: requiredCount,
                            })}
                          </span>
                        </div>
                        <div className="font-semibold text-slate-900 dark:text-white text-sm">
                          {onViewMemberProfile ? (
                            <button
                              type="button"
                              onClick={() => onViewMemberProfile(loan.borrowerId)}
                              className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                            >
                              {loan.borrowerName}
                            </button>
                          ) : (
                            loan.borrowerName
                          )}{' '}
                          ({loan.borrowerCode}) ·{' '}
                          <span className="font-mono">{formatMoney(loan.amount, ccy)}</span>{' '}
                          {t('monthsInline', { months: loan.installmentMonths })}
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{loan.purpose}</p>
                        {loan.appealNote && (
                          <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-100/70 dark:bg-amber-950/45 border border-amber-200/80 dark:border-amber-800/60 rounded-lg px-2.5 py-1.5 leading-relaxed">
                            <strong className="font-semibold">Appeal Note (Round {round}):</strong>{' '}
                            “{loan.appealNote}”
                          </p>
                        )}
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                          <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                          <span>
                            {t('shuraSignaturesProgress', {
                              count: votesCastCount,
                              total: requiredCount,
                            })}{' '}
                            · Round {round}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
                        {(isShuraMember || user.role === 'admin') && !isSelfBorrower && (
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            <span>{t('priorityControlLabel')}:</span>
                            <select
                              aria-label={t('priorityControlLabel')}
                              disabled={priorityUpdatingId === loan.id}
                              value={urgency}
                              onChange={(e) =>
                                void handleUpdateLoanPriority(
                                  loan,
                                  e.target.value as 'normal' | 'high' | 'emergency'
                                )
                              }
                              className="min-h-[38px] sm:min-h-0 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer disabled:opacity-50"
                            >
                              <option value="normal">{t('urgencyLabel_normal')}</option>
                              <option value="high">{t('urgencyLabel_high')}</option>
                              <option value="emergency">{t('urgencyLabel_emergency')}</option>
                            </select>
                          </label>
                        )}
                        <button
                          type="button"
                          onClick={() => setDossierLoan(loan)}
                          className="min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                          <span>{t('shuraPreviewDossierBtn')}</span>
                        </button>

                        {isSelfBorrower ? (
                          <span className="text-xs font-medium text-amber-700 dark:text-amber-400 px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30">
                            {t('shuraSelfSubmittedNote')}
                          </span>
                        ) : isShuraMember ? (
                          alreadySigned ? (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 px-2.5 py-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30">
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t('shuraYouSigned')}</span>
                            </span>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={modalBusy}
                                onClick={() => confirmShuraReview(loan, 'approve')}
                                className="min-h-[40px] sm:min-h-0 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 shadow-sm shadow-emerald-600/20 transition-colors"
                              >
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('shuraSignApproveBtn')}</span>
                              </button>
                              <button
                                type="button"
                                disabled={modalBusy}
                                onClick={() => confirmShuraReview(loan, 'decline')}
                                className="min-h-[40px] sm:min-h-0 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
                              >
                                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('shuraDeclineBtn')}</span>
                              </button>
                            </>
                          )
                        ) : (
                          <span className="text-xs font-medium text-amber-700 dark:text-amber-400 px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30">
                            {t('shuraMemberRequiredNote')}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Stage 1: Awaiting Vote Initiation */}
          <section className="amanah-card-sky border border-sky-200/85 dark:border-sky-800/60 backdrop-blur-xl ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {t('stage1Heading', { count: pendingReviewLoans.length })}
              </h3>
            </div>

            {pendingReviewLoans.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                {t('stage1Empty')}
              </div>
            ) : (
              <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {pendingReviewLoans.map((loan) => (
                  <div
                    key={loan.id}
                    className="px-4 py-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          {loan.applicationId || loan.id}
                        </span>
                        <StatusText status={loan.status} />
                      </div>
                      <div className="font-semibold text-slate-900 dark:text-white text-sm">
                        {onViewMemberProfile ? (
                          <button
                            type="button"
                            onClick={() => onViewMemberProfile(loan.borrowerId)}
                            className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {loan.borrowerName}
                          </button>
                        ) : (
                          loan.borrowerName
                        )}{' '}
                        ({loan.borrowerCode}) ·{' '}
                        <span className="font-mono">{formatMoney(loan.amount, ccy)}</span>{' '}
                        {t('monthsInline', { months: loan.installmentMonths })}
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{loan.purpose}</p>
                      {loan.decryptedSensitiveNotes && (
                        <div className="font-mono text-slate-500 dark:text-slate-400">
                          {t('payoutPrefix', {
                            details: `${loan.decryptedSensitiveNotes.channel.toUpperCase()} · ${loan.decryptedSensitiveNotes.provider} · ${loan.decryptedSensitiveNotes.disbursementAccount}`,
                          })}
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
                      {user.role === 'admin' || loan.borrowerId !== user.id ? (
                        <>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmInitiateLoanVote(loan)}
                            className="min-h-[44px] sm:min-h-0 justify-center px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
                          >
                            <Vote className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('initiateVote')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmDeclineLoanReview(loan)}
                            className="min-h-[44px] sm:min-h-0 justify-center px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
                          >
                            {t('decline')}
                          </button>
                        </>
                      ) : (
                        <span className="col-span-2 text-xs font-medium text-amber-700 dark:text-amber-400 px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30">
                          {t('selfSubmittedVoteNote')}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
          {/* Stage 2: Ongoing Ballots */}
          <section className="amanah-card-teal backdrop-blur-xl border border-teal-200/85 dark:border-teal-800/60 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {t('stage2Heading', { count: votingLoans.length })}
              </h3>
            </div>

            {votingLoans.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                {t('stage2Empty')}
              </div>
            ) : (
              <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {votingLoans.map((loan) => (
                  <div
                    key={loan.id}
                    className="px-4 py-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="text-xs space-y-1">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {loan.applicationId || loan.id} ·{' '}
                        {onViewMemberProfile ? (
                          <button
                            type="button"
                            onClick={() => onViewMemberProfile(loan.borrowerId)}
                            className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {loan.borrowerName}
                          </button>
                        ) : (
                          loan.borrowerName
                        )}{' '}
                        ({loan.borrowerCode}) ·{' '}
                        <span className="font-mono">{formatMoney(loan.amount, ccy)}</span>
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono">
                        {t('pollOngoingLoanCount', {
                          cast: loan.totalVotesCast ?? loan.votes.length,
                          eligible: loan.totalEligibleVoters,
                        })}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() =>
                        confirmRevealBallot(
                          'loan',
                          loan.id,
                          t('qardHasanBallotTitle', {
                            id: loan.applicationId || loan.id,
                            name: loan.borrowerName,
                          }),
                          loan.totalVotesCast ?? loan.votes.length
                        )
                      }
                      className="min-h-[44px] sm:min-h-0 w-full sm:w-auto justify-center px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('stopRevealBtn')}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

      {/* Shura Desk: Applications Returned by Accounts for Priority Re-Order */}
          {isShuraMember && returnedToShuraLoans.length > 0 && (
            <section className="amanah-card-amber border border-amber-300/90 dark:border-amber-700/70 backdrop-blur-xl ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)]">
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('returnedByAccountsHeading', { count: returnedToShuraLoans.length })}</span>
                </h3>
                <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                  {t('returnedByAccountsDesc')}
                </p>
              </div>
              <div className="-mx-4 sm:-mx-5 border-t border-amber-200/70 dark:border-amber-800/60 divide-y divide-amber-200/60 dark:divide-amber-800/50">
                {returnedToShuraLoans.map((loan) => {
                  const isSelf = loan.borrowerId === user.id;
                  return (
                    <div
                      key={`returned-shura-${loan.id}`}
                      className="px-4 py-3.5 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                          <span className="font-mono">{loan.applicationId || loan.id}</span>
                          <span>·</span>
                          <span>{loan.borrowerName} ({loan.borrowerCode})</span>
                          <span>·</span>
                          <span className="font-mono text-emerald-700 dark:text-emerald-400">
                            {formatMoney(loan.amount, ccy)}
                          </span>
                        </div>
                        {loan.shuraPriorityReview?.reason && (
                          <div className="text-amber-900 dark:text-amber-200">
                            {loan.shuraPriorityReview.reason}
                          </div>
                        )}
                      </div>
                      {!isSelf && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmShuraPriorityAction(loan, 'waitlist_next_month')}
                            className="min-h-[40px] sm:min-h-0 px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {t('waitlistNextMonthBtn')}
                          </button>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmShuraPriorityAction(loan, 'mark_central_cheque')}
                            className="min-h-[40px] sm:min-h-0 px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {t('markCentralChequeBtn')}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Stage 3: Accounts Committee Allocation & Disbursement Confirmation */}
          <section className="amanah-card-emerald backdrop-blur-xl border border-emerald-200/85 dark:border-emerald-800/60 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {t('stage3Heading', { count: pendingDisbursementLoans.length })}
              </h3>
              {canActAsAccountsCommittee && (treasury?.monthlyLiquidityPlan?.shortfallAmount ?? 0) > 0 && (
                <button
                  type="button"
                  disabled={modalBusy}
                  onClick={confirmBatchPriorityDefer}
                  className="px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {t('deferShortfallByPriorityBtn')}
                </button>
              )}
            </div>

            {(treasury?.fundSources || treasury?.monthlyLiquidityPlan) && (
              <div className="space-y-1.5 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300 pb-3 border-b border-slate-100 dark:border-slate-800">
                {treasury?.fundSources && (
                  <p>
                    {t('poolBreakdownRow', {
                      savings: formatMoney(treasury.fundSources.monthlyContributionsAvailable, ccy),
                      refunds: formatMoney(treasury.fundSources.installmentRefundsAvailable, ccy),
                      central: formatMoney(treasury.fundSources.centralAccountCashBalance, ccy),
                      p2p: formatMoney(treasury.fundSources.p2pDirectSettledTotal, ccy),
                    })}
                  </p>
                )}
                {treasury?.monthlyLiquidityPlan && (
                  <p className="text-slate-600 dark:text-slate-400">
                    {t('monthlyCapacityRow', {
                      collection: formatMoney(treasury.monthlyLiquidityPlan.monthlyTotalCollection, ccy),
                      disbursed: formatMoney(treasury.monthlyLiquidityPlan.monthlyDisbursedSoFar, ccy),
                      remaining: formatMoney(treasury.monthlyLiquidityPlan.monthlyRemainingCapacity, ccy),
                      shortfall: formatMoney(treasury.monthlyLiquidityPlan.shortfallAmount, ccy),
                    })}
                  </p>
                )}
              </div>
            )}

            {pendingDisbursementLoans.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                {t('stage3Empty')}
              </div>
            ) : (
              <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {pendingDisbursementLoans.map((loan) => {
                  const shortLiquidity = loan.amount > availableLiquidity;
                  const isDeferred = loan.status === 'deferred_next_month';
                  const urgency = loan.urgencyLevel || 'normal';
                  const canAdjustPriority =
                    (isShuraMember || user.role === 'admin') &&
                    (user.role === 'admin' || loan.borrowerId !== user.id);
                  return (
                    <div
                      key={loan.id}
                      className="px-4 py-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-emerald-50/30 dark:bg-emerald-950/10"
                    >
                      <div className="space-y-1 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">
                            {loan.applicationId || loan.id}
                          </span>
                          <StatusText status={loan.status} />
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-semibold ${
                              urgency === 'emergency'
                                ? 'text-rose-700 dark:text-rose-400'
                                : urgency === 'high'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-500 dark:text-slate-400 font-medium'
                            }`}
                          >
                            <span aria-hidden="true">·</span>
                            <span>{t(`urgencyLabel_${urgency}`)}</span>
                          </span>
                          {isDeferred && (
                            <span className="font-mono text-amber-700 dark:text-amber-400 font-medium">
                              {t('deferredToMonthBadge', {
                                month: loan.deferredToMonth
                                  ? formatBillingMonth(loan.deferredToMonth)
                                  : t('nextMonthFallback'),
                              })}
                            </span>
                          )}
                          {loan.shuraPriorityReview && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold">
                              <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                              <span>{t('returnedToShuraBadge')}</span>
                            </span>
                          )}
                          {loan.centralChequeDisbursement?.status === 'pending_bank_entry' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-teal-300 dark:border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 text-[11px] font-semibold">
                              <span>{t('markedCentralChequeBadge')}</span>
                            </span>
                          )}
                          {shortLiquidity && !isDeferred && (
                            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t('exceedsBalance')}</span>
                            </span>
                          )}
                        </div>
                        <div className="font-semibold text-slate-900 dark:text-white text-sm">
                          {onViewMemberProfile ? (
                            <button
                              type="button"
                              onClick={() => onViewMemberProfile(loan.borrowerId)}
                              className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                            >
                              {loan.borrowerName}
                            </button>
                          ) : (
                            loan.borrowerName
                          )}{' '}
                          ({loan.borrowerCode}) ·{' '}
                          <span className="font-mono tabular-nums">{formatMoney(loan.amount, ccy)}</span>
                        </div>
                        {loan.decryptedSensitiveNotes && (
                          <div className="font-mono text-slate-600 dark:text-slate-400">
                            {t('payoutPrefix', {
                              details: `${loan.decryptedSensitiveNotes.channel.toUpperCase()} · ${loan.decryptedSensitiveNotes.provider} · ${loan.decryptedSensitiveNotes.disbursementAccount}`,
                            })}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
                      {isShuraMember && !isDeferred && loan.borrowerId !== user.id && (
                        <>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmShuraPriorityAction(loan, 'waitlist_next_month')}
                            className="min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 text-xs font-medium cursor-pointer disabled:opacity-50"
                          >
                            {t('waitlistNextMonthBtn')}
                          </button>
                          {loan.centralChequeDisbursement?.status !== 'pending_bank_entry' && (
                            <button
                              type="button"
                              disabled={modalBusy}
                              onClick={() => confirmShuraPriorityAction(loan, 'mark_central_cheque')}
                              className="min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-xl border border-teal-300 dark:border-teal-700 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 hover:bg-teal-100 text-xs font-medium cursor-pointer disabled:opacity-50"
                            >
                              {t('markCentralChequeBtn')}
                            </button>
                          )}
                        </>
                      )}
                      {canActAsAccountsCommittee &&
                        !isDeferred &&
                        loan.centralChequeDisbursement?.status !== 'pending_bank_entry' && (
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmReturnLoansToShura([loan])}
                            className="min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 text-xs font-medium cursor-pointer disabled:opacity-50"
                          >
                            {t('returnOneToShuraBtn')}
                          </button>
                        )}
                      {canAdjustPriority && (
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          <span>{t('priorityControlLabel')}:</span>
                          <select
                            aria-label={t('priorityControlLabel')}
                            disabled={priorityUpdatingId === loan.id}
                            value={urgency}
                            onChange={(e) =>
                              void handleUpdateLoanPriority(
                                loan,
                                e.target.value as 'normal' | 'high' | 'emergency'
                              )
                            }
                            className="min-h-[38px] sm:min-h-0 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer disabled:opacity-50"
                          >
                            <option value="normal">{t('urgencyLabel_normal')}</option>
                            <option value="high">{t('urgencyLabel_high')}</option>
                            <option value="emergency">{t('urgencyLabel_emergency')}</option>
                          </select>
                        </label>
                      )}
                      {!canActAsAccountsCommittee ? (
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-400 px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 shrink-0">
                          {t('accountsCommitteeOnlyNote')}
                        </span>
                      ) : user.role !== 'admin' && loan.borrowerId === user.id ? (
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-400 px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 shrink-0">
                          {t('selfSubmittedPayoutNote')}
                        </span>
                      ) : isDeferred ? (
                        <button
                          type="button"
                          disabled={modalBusy}
                          onClick={() => confirmReactivateDeferred(loan)}
                          className="min-h-[44px] sm:min-h-0 w-full lg:w-auto justify-center px-4 py-2 rounded-xl border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                        >
                          <span>{t('reactivateDeferredBtn')}</span>
                        </button>
                      ) : (
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0 w-full lg:w-auto">
                          {loan.accountsDecision?.settlementChannel !== 'central_account' && (
                            <button
                              type="button"
                              disabled={modalBusy}
                              onClick={() => {
                                hasUserSelectedTabRef.current = true;
                                setP2pTargetLoanId(loan.id);
                                setActiveTab('p2p-routing');
                                onTabChange?.('p2p-routing');
                              }}
                              className="min-h-[44px] sm:min-h-0 justify-center px-3.5 py-2 rounded-xl border border-sky-300 dark:border-sky-700 bg-sky-50/80 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/40 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t('assignP2pPayersBtn')}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmDisbursement(loan)}
                            className="min-h-[44px] sm:min-h-0 justify-center px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 shadow-sm shadow-emerald-600/20 hover:shadow-md transition-all duration-150 active:scale-[0.98]"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('confirmDisburseBtn')}</span>
                          </button>
                        </div>
                      )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </motion.div>
      )}

      {/* TAB: Accounts Committee Hisab Desk (Member Dues + Qard Hasan Assignment + Ledger) */}
      {activeTab === 'p2p-routing' && (
        <motion.div
          key="tab-p2p-routing"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16 }}
        >
          <HisabDeskDuesPanel
            ccy={ccy}
            centralAccount={config?.centralAccount}
            currentMonthKey={currentMonthKey}
            relevantMonth={p2pRelevantMonth}
            onRelevantMonthChange={setP2pRelevantMonth}
            subTab={hisabSubTab}
            onSubTabChange={setHisabSubTab}
            payerDuesList={payerDuesList}
            loadingDues={p2pPayerDuesQuery.isPending}
            duesError={p2pPayerDuesQuery.isError}
            onRetryDues={() => void p2pPayerDuesQuery.refetch()}
            eligibleTargets={eligibleP2pTargets}
            otherLoanApplications={otherLoanApplications}
            assignments={p2pAssignments}
            canActAsAccountsCommittee={canActAsAccountsCommittee}
            modalBusy={modalBusy}
            onViewMemberProfile={onViewMemberProfile}
            onAssignForMember={(memberId) => {
              setP2pPayerUserId(memberId);
              const firstOpen =
                eligibleP2pTargets.find(
                  (target) =>
                    target.borrowerId !== memberId &&
                    (target.remainingAssignableAmount ?? target.remainingToFund) > 0
                ) || eligibleP2pTargets.find((target) => target.borrowerId !== memberId);
              if (firstOpen) setP2pTargetLoanId(firstOpen.loanId);
              setP2pBillingMonth(ALL_DUE_OPTION);
              setP2pInstallmentNumber(ALL_DUE_OPTION);
              setP2pContribAmountMode('full');
              setP2pKistiAmountMode('full');
              setAssignModalOpen(true);
            }}
            onAssignForLoan={(loanId) => {
              setMultiAssignLoanId(loanId);
            }}
            onCancelAssignment={confirmCancelP2pAssignment}
            onReassignAssignment={confirmReassignP2pAssignment}
            paymentOrderContent={
              <MonthlyPaymentOrdersView
                user={user}
                config={config}
                isGovernanceCommittee
                embedded
                controlledMonth={p2pRelevantMonth}
                onMonthChange={setP2pRelevantMonth}
                showBottomIssueBar
                onViewMemberProfile={onViewMemberProfile}
              />
            }
            ledgerContent={
              <div>
                <div className="px-4 py-4 sm:px-6 border-b border-slate-200/75 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                      {t('p2pLedgerHeading', { count: filteredP2pAssignments.length })}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {t('p2pLedgerDesc')}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={t('p2pFilterTypeAria')}
                      value={p2pTypeFilter}
                      onChange={(e) =>
                        setP2pTypeFilter(e.target.value as 'all' | P2pAssignmentPaymentType)
                      }
                      className="min-h-[36px] sm:min-h-[32px] px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="all">{t('p2pFilterAllTypes')}</option>
                      <option value="contribution">{t('p2pTypeContribution')}</option>
                      <option value="installment">{t('p2pTypeInstallment')}</option>
                    </select>
                    <select
                      aria-label={t('p2pFilterStatusAria')}
                      value={p2pStatusFilter}
                      onChange={(e) =>
                        setP2pStatusFilter(e.target.value as 'all' | P2pAssignmentStatus)
                      }
                      className="min-h-[36px] sm:min-h-[32px] px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="all">{t('p2pFilterAllStatuses')}</option>
                      <option value="assigned">{t('p2pStatusAssigned')}</option>
                      <option value="submitted">{t('p2pStatusSubmitted')}</option>
                      <option value="completed">{t('p2pStatusCompleted')}</option>
                      <option value="cancelled">{t('p2pStatusCancelled')}</option>
                    </select>
                  </div>
                </div>

                {p2pAssignmentsQuery.isPending ? (
                  <div className="p-4 sm:p-6 space-y-2.5">
                    <Skeleton height={60} borderRadius={8} />
                    <Skeleton height={60} borderRadius={8} />
                  </div>
                ) : filteredP2pAssignments.length === 0 ? (
                  <div className="px-6 py-12 text-xs text-center text-slate-500 dark:text-slate-400">
                    {t('p2pNoAssignments')}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {filteredP2pAssignments.map((item) => {
                      const statusTextClass =
                        item.status === 'completed'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : item.status === 'submitted'
                            ? 'text-sky-700 dark:text-sky-400'
                            : item.status === 'cancelled'
                              ? 'text-slate-500 dark:text-slate-400'
                              : 'text-amber-700 dark:text-amber-300';
                      const statusText =
                        item.status === 'completed'
                          ? t('p2pStatusCompleted')
                          : item.status === 'submitted'
                            ? t('p2pStatusSubmitted')
                            : item.status === 'cancelled'
                              ? t('p2pStatusCancelled')
                              : t('p2pStatusAssigned');

                      return (
                        <div
                          key={item.id}
                          className="px-4 py-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                        >
                          <div className="space-y-1 text-xs min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span
                                className={`font-medium ${
                                  item.paymentType === 'contribution'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-teal-700 dark:text-teal-400'
                                }`}
                              >
                                {item.paymentType === 'contribution'
                                  ? t('p2pTypeContribution')
                                  : t('p2pTypeInstallment')}
                              </span>
                              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                                ·
                              </span>
                              <span className={`font-medium ${statusTextClass}`}>
                                {statusText}
                              </span>
                              {item.isPartial && (
                                <>
                                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                                    ·
                                  </span>
                                  <span className="text-amber-700 dark:text-amber-300 font-medium">
                                    {t('p2pPartialBadge')}
                                  </span>
                                </>
                              )}
                              {item.batchGroupId && (
                                <>
                                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                                    ·
                                  </span>
                                  <span className="text-sky-700 dark:text-sky-400 font-medium">
                                    {t('p2pBatchBadge')}
                                  </span>
                                </>
                              )}
                              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                                ·
                              </span>
                              <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                                {formatMoney(item.assignedAmount, ccy)}
                              </span>
                            </div>

                            <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                              {onViewMemberProfile ? (
                                <button
                                  type="button"
                                  onClick={() => onViewMemberProfile(item.payerUserId)}
                                  className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                                >
                                  {item.payerName}
                                </button>
                              ) : (
                                <span>{item.payerName}</span>
                              )}
                              <span className="font-mono text-slate-500 dark:text-slate-400">
                                ({item.payerCode})
                              </span>
                              <ArrowRight className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                              {onViewMemberProfile ? (
                                <button
                                  type="button"
                                  onClick={() => onViewMemberProfile(item.recipientUserId)}
                                  className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                                >
                                  {item.recipientName}
                                </button>
                              ) : (
                                <span>{item.recipientName}</span>
                              )}
                              <span className="font-mono text-slate-500 dark:text-slate-400">
                                ({item.recipientCode})
                              </span>
                            </div>

                            <div className="font-mono text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span>{item.targetApplicationId || item.targetLoanId}</span>
                              {item.billingMonths && item.billingMonths.length > 1 ? (
                                <span>
                                  · {item.billingMonths.map((bm) => formatBillingMonth(bm)).join(', ')}
                                </span>
                              ) : item.billingMonth ? (
                                <span>· {formatBillingMonth(item.billingMonth)}</span>
                              ) : null}
                              {item.installmentNumbers && item.installmentNumbers.length > 1 ? (
                                <span>
                                  · Installment {item.installmentNumbers.map((n) => `#${n}`).join(', ')}
                                </span>
                              ) : item.installmentNumber ? (
                                <span>
                                  · {t('p2pInstallmentNumInline', { num: item.installmentNumber })}
                                </span>
                              ) : null}
                              <span>
                                · {(item.recipientChannel || 'mfs').toUpperCase()} · {item.recipientProvider}{' '}
                                ({item.recipientAccountFull || item.recipientAccountMasked || '—'})
                              </span>
                            </div>

                            {item.note && (
                              <div className="mt-1 flex items-start gap-1.5 text-slate-700 dark:text-slate-300">
                                <MessageSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
                                <span className="whitespace-pre-line break-words">
                                  <span className="font-semibold text-slate-900 dark:text-white">
                                    {t('p2pNoteDisplayLabel')}:
                                  </span>{' '}
                                  {item.note}
                                </span>
                              </div>
                            )}

                            {item.assigneeResponseStatus && (
                              <div
                                className={`mt-2 rounded-xl border p-2.5 space-y-1 text-xs ${
                                  item.assigneeNeedsReassignment
                                    ? 'border-rose-200 dark:border-rose-800/70 bg-rose-50/75 dark:bg-rose-950/30 text-rose-900 dark:text-rose-100'
                                    : item.assigneeResponseStatus === 'will_pay'
                                      ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/25 text-emerald-900 dark:text-emerald-100'
                                      : 'border-sky-200 dark:border-sky-800/70 bg-sky-50/60 dark:bg-sky-950/25 text-sky-900 dark:text-sky-100'
                                }`}
                              >
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold">
                                  {item.assigneeNeedsReassignment ? (
                                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
                                  ) : item.assigneeResponseStatus === 'will_pay' ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                                  ) : (
                                    <MessageSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                                  )}
                                  <span>
                                    {item.assigneeNeedsReassignment
                                      ? tP2pResp('ledgerBadgeReassign')
                                      : item.assigneeResponseStatus === 'will_pay'
                                        ? tP2pResp('ledgerBadgeConfirmed')
                                        : tP2pResp('ledgerBadgeCustom')}
                                  </span>
                                  {item.assigneeRespondedAt && (
                                    <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                                      · {formatDateTime(item.assigneeRespondedAt)}
                                    </span>
                                  )}
                                </div>
                                {item.assigneeResponseMessage && (
                                  <p className="text-slate-700 dark:text-slate-200">
                                    &ldquo;{item.assigneeResponseMessage}&rdquo;
                                  </p>
                                )}
                                {item.assigneePaymentDetails && (
                                  <div className="font-mono text-slate-700 dark:text-slate-200 flex flex-wrap gap-x-2 gap-y-0.5 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
                                    <span className="uppercase font-semibold">
                                      {item.assigneePaymentDetails.channel}
                                    </span>
                                    <span>· {item.assigneePaymentDetails.providerName}</span>
                                    <span>· {item.assigneePaymentDetails.senderAccount}</span>
                                    {item.assigneePaymentDetails.referenceId && (
                                      <span>
                                        · {tP2pResp('refShort')}:{' '}
                                        {item.assigneePaymentDetails.referenceId}
                                      </span>
                                    )}
                                    {item.assigneePaymentDetails.plannedDate && (
                                      <span>
                                        · {tP2pResp('plannedDateShort')}:{' '}
                                        {item.assigneePaymentDetails.plannedDate}
                                      </span>
                                    )}
                                    {item.assigneePaymentDetails.note && (
                                      <span className="font-sans text-slate-600 dark:text-slate-300">
                                        · {item.assigneePaymentDetails.note}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          {canActAsAccountsCommittee && item.status === 'assigned' && (
                            <div className="flex flex-wrap sm:flex-col items-stretch sm:items-end gap-1.5 shrink-0">
                              {item.assigneeNeedsReassignment && (
                                <button
                                  type="button"
                                  disabled={modalBusy}
                                  onClick={() => confirmReassignP2pAssignment(item)}
                                  className="min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
                                >
                                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>{tP2pResp('ledgerReassignBtn')}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={modalBusy}
                                onClick={() => confirmCancelP2pAssignment(item)}
                                className="min-h-[40px] sm:min-h-0 px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                              >
                                <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{tCommon('cancel')}</span>
                              </button>
                            </div>
                          )}
                          {canActAsAccountsCommittee && item.status === 'submitted' && (
                            <span className="px-2.5 py-1 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 text-[11px] font-medium shrink-0">
                              {t('p2pPaidCancelLockedBadge')}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            }
          />

          {/* Assignment Modal (Full or Partial Payment Routing) */}
          {typeof document !== 'undefined' &&
            createPortal(
              <AnimatePresence>
                {assignModalOpen && (
                  <div
                    className="fixed inset-0 z-[75] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="hisab-assign-modal-title"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.16 }}
                      onClick={() => setAssignModalOpen(false)}
                      className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
                      aria-hidden="true"
                    />
                    <motion.div
                      initial={{ opacity: 0, scale: 0.97, y: 10 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.97, y: 10 }}
                      transition={{ duration: 0.18 }}
                      className="relative z-10 w-full max-w-2xl bg-white dark:bg-slate-900 border border-sky-200/85 dark:border-sky-800/70 rounded-2xl shadow-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col"
                    >
                      <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 bg-sky-50/70 dark:bg-sky-950/40 flex items-start justify-between gap-3 shrink-0">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2 text-xs font-medium text-sky-700 dark:text-sky-400">
                            <ArrowRightLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{t('p2pFormEyebrow')}</span>
                          </div>
                          <h3
                            id="hisab-assign-modal-title"
                            className="text-base font-semibold text-slate-900 dark:text-white"
                          >
                            {t('hisabDesk.assignModalTitle')}
                          </h3>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {t('hisabDesk.assignModalDesc')}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setAssignModalOpen(false)}
                          aria-label={t('hisabDesk.assignCloseBtn')}
                          className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="px-5 py-4 overflow-y-auto">
                        {!canActAsAccountsCommittee ? (
                          <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-xs font-medium text-amber-800 dark:text-amber-300">
                {t('accountsCommitteeOnlyNote')}
              </div>
            ) : eligibleP2pTargets.length === 0 ? (
              <div className="p-5 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-center text-slate-500 dark:text-slate-400">
                {t('p2pNoTargets')}
              </div>
            ) : (
              <form onSubmit={handleCreateP2pAssignment} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-8">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('p2pTargetLoanLabel')}
                    </label>
                    <select
                      required
                      value={p2pTargetLoanId}
                      onChange={(e) => setP2pTargetLoanId(e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-sky-500/35"
                    >
                      <option value="">{t('p2pSelectTargetPlaceholder')}</option>
                      {eligibleP2pTargets.map((target) => {
                        const rem = target.remainingAssignableAmount ?? target.remainingToFund;
                        return (
                          <option key={target.loanId} value={target.loanId} disabled={rem <= 0}>
                            {target.borrowerName} ({target.borrowerCode}) · {target.applicationId || target.loanId} ·{' '}
                            {rem <= 0
                              ? t('p2pTargetFullyAssignedBadge')
                              : t('p2pRemainingInline', {
                                  amount: formatMoney(rem, ccy),
                                })}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div className="sm:col-span-4">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('p2pRelevantMonthLabel')}
                    </label>
                    <input
                      type="month"
                      max={currentMonthKey}
                      value={p2pRelevantMonth}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val || val <= currentMonthKey) {
                          setP2pRelevantMonth(val || currentMonthKey);
                        } else {
                          setP2pRelevantMonth(currentMonthKey);
                        }
                      }}
                      className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-sky-500/35"
                    />
                  </div>
                </div>

                {selectedTargetLoan && (
                  <div className="p-2.5 rounded-xl bg-slate-50/90 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 text-xs space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-2">
                      <span>
                        {selectedTargetLoan.borrowerName} ({selectedTargetLoan.borrowerCode}) ·{' '}
                        <span className="font-mono text-sky-700 dark:text-sky-400">
                          {selectedTargetLoan.applicationId || selectedTargetLoan.loanId}
                        </span>
                      </span>
                      <span className="font-mono text-emerald-700 dark:text-emerald-400">
                        {formatMoney(selectedTargetRemainingAssignable, ccy)} /{' '}
                        {formatMoney(selectedTargetLoan.amount, ccy)}
                      </span>
                    </div>
                    <div className="font-mono text-slate-600 dark:text-slate-400">
                      {selectedTargetLoan.payoutChannel.toUpperCase()} · {selectedTargetLoan.provider} ·{' '}
                      {selectedTargetLoan.disbursementAccount || selectedTargetLoan.accountMasked}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-400 pt-0.5">
                      <span>
                        {t('p2pTargetSettledLabel')}: {formatMoney(selectedTargetLoan.p2pFundedAmount, ccy)}
                      </span>
                      {(selectedTargetLoan.p2pInFlightSubmittedAmount ?? 0) > 0 && (
                        <span className="text-sky-700 dark:text-sky-400">
                          {t('p2pTargetSubmittedLabel')}:{' '}
                          {formatMoney(selectedTargetLoan.p2pInFlightSubmittedAmount ?? 0, ccy)}
                        </span>
                      )}
                      {(selectedTargetLoan.p2pOpenAssignedAmount ?? 0) > 0 && (
                        <span className="text-amber-700 dark:text-amber-300">
                          {t('p2pTargetOpenAssignedLabel')}:{' '}
                          {formatMoney(selectedTargetLoan.p2pOpenAssignedAmount ?? 0, ccy)}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('p2pPayerLabel')}
                  </label>
                  <select
                    required
                    value={p2pPayerUserId}
                    onChange={(e) => {
                      setP2pPayerUserId(e.target.value);
                      setP2pBillingMonth(ALL_DUE_OPTION);
                      setP2pInstallmentNumber(ALL_DUE_OPTION);
                      setP2pContribAmountMode('full');
                      setP2pKistiAmountMode('full');
                    }}
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-sky-500/35"
                  >
                    <option value="">{t('p2pSelectPayerPlaceholder')}</option>
                    {payerDuesList.length > 0
                      ? payerDuesList
                          .filter((m) => m.memberId !== selectedTargetLoan?.borrowerId)
                          .map((memberDues) => {
                            const noDueLeft = memberDues.remainingAssignableTotalDue <= 0;
                            return (
                              <option
                                key={memberDues.memberId}
                                value={memberDues.memberId}
                                disabled={noDueLeft}
                              >
                                {memberDues.memberName} ({memberDues.memberCode}) ·{' '}
                                {noDueLeft
                                  ? t('p2pOptionCoveredLabel')
                                  : t('p2pOptionDueLabel', {
                                      amount: formatMoney(memberDues.remainingAssignableTotalDue, ccy),
                                    })}
                                {memberDues.hasActiveLoan ? ` · ${t('p2pActiveBorrowerTag')}` : ''}
                              </option>
                            );
                          })
                      : activeMemberOptions
                          .filter(
                            (m) =>
                              m.id !== selectedTargetLoan?.borrowerId &&
                              m.role !== 'admin'
                          )
                          .map((member) => {
                            const hasActiveLoan = loans.some(
                              (l) => l.borrowerId === member.id && l.status === 'active'
                            );
                            return (
                              <option key={member.id} value={member.id}>
                                {member.name} ({member.memberCode})
                                {hasActiveLoan ? ` · ${t('p2pActiveBorrowerTag')}` : ''}
                              </option>
                            );
                          })}
                  </select>
                </div>

                {/* Instant Payer Dues & Multi-Assignment Headroom Breakdown */}
                {p2pPayerUserId && p2pPayerDuesQuery.isPending && !selectedPayerDues && (
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-950/60">
                    <Skeleton height={86} />
                  </div>
                )}

                {selectedPayerDues && (
                  <div className="p-3.5 rounded-2xl border border-sky-200/90 dark:border-sky-800/70 bg-white/85 dark:bg-slate-950/75 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                          <span>
                            {t('p2pDuesPanelTitle', {
                              name: selectedPayerDues.memberName,
                              month: formatBillingMonth(selectedPayerDues.relevantMonth),
                            })}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {t('p2pDuesPanelSub')}
                        </p>
                      </div>
                      <div className="text-right font-mono">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {t('p2pAssignableHeadroomLabel')}
                        </div>
                        <div
                          className={`text-sm font-bold ${
                            selectedPayerDues.remainingAssignableTotalDue > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatMoney(selectedPayerDues.remainingAssignableTotalDue, ccy)}
                        </div>
                      </div>
                    </div>

                    {/* Utilization Progress Bar across Borrowers */}
                    {selectedPayerDues.totalDueBeforeP2p > 0 && (() => {
                      const totalDue = selectedPayerDues.totalDueBeforeP2p;
                      const assignedPct = Math.min(
                        100,
                        (selectedPayerDues.totalOpenP2pAssignedAmount / totalDue) * 100
                      );
                      const plannedPct = Math.min(
                        Math.max(0, 100 - assignedPct),
                        (plannedTotalAmount / totalDue) * 100
                      );
                      return (
                        <div className="space-y-1">
                          <div className="h-2 w-full rounded-full bg-slate-200/90 dark:bg-slate-800 overflow-hidden flex">
                            {assignedPct > 0 && (
                              <div
                                style={{ width: `${assignedPct}%` }}
                                className="h-full bg-amber-500 dark:bg-amber-400"
                              />
                            )}
                            {plannedPct > 0 && !p2pValidationError && (
                              <div
                                style={{ width: `${plannedPct}%` }}
                                className="h-full bg-sky-600 dark:bg-sky-400"
                              />
                            )}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                            <span>
                              {t('p2pTotalDueInline', {
                                amount: formatMoney(totalDue, ccy),
                              })}
                            </span>
                            <span>
                              {t('p2pOpenAssignedInline', {
                                amount: formatMoney(selectedPayerDues.totalOpenP2pAssignedAmount, ccy),
                              })}
                            </span>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Two-card breakdown: Monthly Contribution + Loan Kisti */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <div className="p-2.5 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/45 dark:bg-emerald-950/20 space-y-1">
                        <div className="flex items-center justify-between gap-2 font-semibold text-emerald-900 dark:text-emerald-200">
                          <span>{t('p2pTypeContribution')}</span>
                          <span className="font-mono">
                            {formatMoney(selectedPayerDues.availableContributionAssignableDue, ccy)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5 font-mono">
                          <div className="flex justify-between gap-2">
                            <span>{t('p2pMonthTargetShort')}:</span>
                            <span>{formatMoney(selectedPayerDues.currentMonthContributionTarget, ccy)}</span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span>{t('p2pUnpaidMonthsCountShort')}:</span>
                            <span>{selectedPayerDues.unpaidContributionMonths.length}</span>
                          </div>
                          {selectedPayerDues.openAssignedContributionAmount > 0 && (
                            <div className="flex justify-between gap-2 text-amber-700 dark:text-amber-300">
                              <span>{t('p2pAlreadyAssignedShort')}:</span>
                              <span>
                                -{formatMoney(selectedPayerDues.openAssignedContributionAmount, ccy)}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="p-2.5 rounded-xl border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/45 dark:bg-teal-950/20 space-y-1">
                        <div className="flex items-center justify-between gap-2 font-semibold text-teal-900 dark:text-teal-200">
                          <span>{t('p2pTypeInstallment')}</span>
                          <span className="font-mono">
                            {formatMoney(selectedPayerDues.availableKistiAssignableDue, ccy)}
                          </span>
                        </div>
                        {selectedPayerDues.hasActiveLoan ? (
                          <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5 font-mono">
                            <div className="flex justify-between gap-2">
                              <span>{selectedPayerDues.activeLoanApplicationId || selectedPayerDues.activeLoanId}:</span>
                              <span>{t('p2pDueKistiCountShort', { count: selectedPayerDues.dueInstallments.length })}</span>
                            </div>
                            {selectedPayerDues.dueInstallments.length === 0 &&
                              selectedPayerDues.nextUpcomingInstallment && (
                                <div className="text-slate-500 dark:text-slate-400 font-sans">
                                  {t('p2pNextKistiHint', {
                                    num: selectedPayerDues.nextUpcomingInstallment.installmentNumber,
                                    date: formatShortDate(selectedPayerDues.nextUpcomingInstallment.dueDate),
                                  })}
                                </div>
                              )}
                            {selectedPayerDues.openAssignedKistiAmount > 0 && (
                              <div className="flex justify-between gap-2 text-amber-700 dark:text-amber-300">
                                <span>{t('p2pAlreadyAssignedShort')}:</span>
                                <span>
                                  -{formatMoney(selectedPayerDues.openAssignedKistiAmount, ccy)}
                                </span>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {t('p2pNoActiveLoanBadge')}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Open Multi-Borrower Commitments List */}
                    {selectedPayerDues.openCommitments.length > 0 && (
                      <div className="pt-2 border-t border-slate-200/75 dark:border-slate-800 space-y-1.5">
                        <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                          {t('p2pExistingCommitmentsTitle', {
                            count: selectedPayerDues.openCommitments.length,
                          })}
                        </div>
                        <div className="space-y-1 max-h-28 overflow-y-auto pr-1">
                          {selectedPayerDues.openCommitments.map((c) => (
                            <div
                              key={c.assignmentId}
                              className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 rounded-lg bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/70 dark:border-amber-900/50 text-[11px]"
                            >
                              <span className="text-slate-700 dark:text-slate-300 truncate">
                                → {c.recipientName} ({c.targetApplicationId || c.targetLoanId}) ·{' '}
                                {c.paymentType === 'contribution'
                                  ? c.billingMonths && c.billingMonths.length > 1
                                    ? c.billingMonths.map((bm) => formatBillingMonth(bm)).join(', ')
                                    : c.billingMonth
                                      ? formatBillingMonth(c.billingMonth)
                                      : t('p2pTypeContribution')
                                  : c.installmentNumbers && c.installmentNumbers.length > 1
                                    ? c.installmentNumbers.map((n) => `#${n}`).join(', ')
                                    : t('p2pInstallmentNumInline', { num: c.installmentNumber || 1 })}
                                {c.isPartial ? ` (${t('p2pPartialBadge')})` : ''}
                              </span>
                              <span className="font-mono font-semibold text-slate-900 dark:text-white shrink-0">
                                {formatMoney(c.assignedAmount, ccy)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Decision Mode: Contribution Only vs Loan Kisti Only vs Both */}
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {t('p2pDecisionModeLabel')}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={Boolean(selectedPayerDues && !canPayerPayContrib)}
                      onClick={() => setP2pMode('contribution')}
                      className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        p2pMode === 'contribution'
                          ? 'border-emerald-600 bg-emerald-600 text-white shadow-xs'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-emerald-400'
                      }`}
                    >
                      {t('p2pModeContribOnly')}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(selectedPayerDues && !canPayerPayKisti)}
                      onClick={() => setP2pMode('installment')}
                      className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        p2pMode === 'installment'
                          ? 'border-teal-600 bg-teal-600 text-white shadow-xs'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-teal-400'
                      }`}
                    >
                      {t('p2pModeKistiOnly')}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(!selectedPayerDues || !canPayerPayBoth)}
                      onClick={() => setP2pMode('both')}
                      className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        p2pMode === 'both'
                          ? 'border-sky-600 bg-sky-600 text-white shadow-xs'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-sky-400'
                      }`}
                    >
                      {t('p2pModeBoth')}
                    </button>
                  </div>
                </div>

                {/* Contribution Component Section */}
                {includeContribInForm && (
                  <div className="p-3 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/35 dark:bg-emerald-950/15 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                        {t('p2pContribSectionTitle')}
                      </span>
                      <div className="inline-flex rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white/90 dark:bg-slate-950 p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            setP2pContribAmountMode('full');
                            if (selectableContribMonths.length > 1 && selectedPayerDues) {
                              setP2pBillingMonth(ALL_DUE_OPTION);
                              setP2pContribAmount(
                                String(selectedPayerDues.availableContributionAssignableDue)
                              );
                            } else {
                              setP2pContribAmount(String(contribScopeMaxAmount));
                            }
                          }}
                          className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                            p2pContribAmountMode === 'full'
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {t('p2pFullDueToggle')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setP2pContribAmountMode('partial');
                            if (
                              contribScopeMaxAmount > 0 &&
                              (!Number(p2pContribAmount) ||
                                Number(p2pContribAmount) >= contribScopeMaxAmount)
                            ) {
                              const suggested =
                                selectedTargetLoan &&
                                selectedTargetRemainingAssignable > 0 &&
                                selectedTargetRemainingAssignable < contribScopeMaxAmount
                                  ? selectedTargetRemainingAssignable
                                  : Math.max(1, Math.round(contribScopeMaxAmount / 2));
                              setP2pContribAmount(String(suggested));
                            }
                          }}
                          className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                            p2pContribAmountMode === 'partial'
                              ? 'bg-amber-600 text-white'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {t('p2pPartialToggle')}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          {t('billingMonth')}
                        </label>
                        {selectableContribMonths.length > 0 ? (
                          <select
                            disabled={
                              p2pContribAmountMode === 'full' &&
                              selectableContribMonths.length > 1
                            }
                            value={
                              isConsolidatedContrib ||
                              (p2pContribAmountMode === 'full' &&
                                selectableContribMonths.length > 1)
                                ? ALL_DUE_OPTION
                                : selectedContribMonthItem?.billingMonth || ''
                            }
                            onChange={(e) => {
                              const bm = e.target.value;
                              setP2pBillingMonth(bm);
                              if (p2pContribAmountMode === 'full') {
                                if (bm === ALL_DUE_OPTION && selectedPayerDues) {
                                  setP2pContribAmount(
                                    String(selectedPayerDues.availableContributionAssignableDue)
                                  );
                                } else {
                                  const matched = selectableContribMonths.find(
                                    (m) => m.billingMonth === bm
                                  );
                                  if (matched) {
                                    setP2pContribAmount(String(matched.remainingAssignableAmount));
                                  }
                                }
                              }
                            }}
                            className="w-full min-h-[40px] sm:min-h-0 px-2.5 py-1.5 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:bg-slate-100/80 disabled:dark:bg-slate-900/70 disabled:text-slate-700 disabled:dark:text-slate-300 disabled:cursor-not-allowed"
                          >
                            {selectableContribMonths.length > 1 && selectedPayerDues && (
                              <option value={ALL_DUE_OPTION}>
                                {t('p2pAllUnpaidMonthsOption', {
                                  count: selectableContribMonths.length,
                                  amount: formatMoney(
                                    selectedPayerDues.availableContributionAssignableDue,
                                    ccy
                                  ),
                                })}
                              </option>
                            )}
                            {selectableContribMonths.map((m) => (
                              <option key={m.billingMonth} value={m.billingMonth}>
                                {formatBillingMonth(m.billingMonth)} ·{' '}
                                {t('p2pDueShortInline', {
                                  amount: formatMoney(m.remainingAssignableAmount, ccy),
                                })}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="px-2.5 py-2 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                            {t('p2pNoUnpaidMonthsHint')}
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            {t('p2pAmountLabel', { currency: ccy })}
                          </label>
                          {contribScopeMaxAmount > 0 && (
                            <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                              {t('p2pMaxCapShort', {
                                amount: formatMoney(contribScopeMaxAmount, ccy),
                              })}
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          min={1}
                          max={contribScopeMaxAmount || undefined}
                          step="any"
                          readOnly={p2pContribAmountMode === 'full'}
                          value={
                            p2pContribAmountMode === 'full'
                              ? String(contribScopeMaxAmount || '')
                              : p2pContribAmount
                          }
                          onChange={(e) => {
                            setP2pContribAmountMode('partial');
                            setP2pContribAmount(e.target.value);
                          }}
                          className={`w-full min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 ${
                            p2pContribAmountMode === 'full'
                              ? 'bg-slate-100/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-300'
                              : 'bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/35'
                          }`}
                        />
                      </div>
                    </div>

                    {isConsolidatedContrib && (
                      <div className="text-[11px] text-emerald-800 dark:text-emerald-300 font-medium space-y-0.5">
                        <div>
                          {t('p2pConsolidatedMonthsHint', {
                            months: selectableContribMonths
                              .map((m) => formatBillingMonth(m.billingMonth))
                              .join(', '),
                          })}
                        </div>
                        {p2pContribAmountMode === 'full' && (
                          <div className="text-slate-600 dark:text-slate-400 font-normal">
                            {t('p2pSingleOrderFullDueHint')}
                          </div>
                        )}
                      </div>
                    )}

                    {selectedTargetLoan &&
                      selectedTargetRemainingAssignable > 0 &&
                      selectedTargetRemainingAssignable < contribScopeMaxAmount &&
                      plannedContribAmount > selectedTargetRemainingAssignable && (
                        <button
                          type="button"
                          onClick={() => {
                            setP2pContribAmountMode('partial');
                            setP2pContribAmount(String(selectedTargetRemainingAssignable));
                          }}
                          className="text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                        >
                          {t('p2pFitTargetRemainingBtn', {
                            amount: formatMoney(selectedTargetRemainingAssignable, ccy),
                          })}
                        </button>
                      )}
                  </div>
                )}

                {/* Loan Kisti Component Section */}
                {includeKistiInForm && (
                  <div className="p-3 rounded-xl border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/35 dark:bg-teal-950/15 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-teal-900 dark:text-teal-200">
                        {t('p2pKistiSectionTitle')}
                      </span>
                      <div className="inline-flex rounded-lg border border-teal-200 dark:border-teal-800 bg-white/90 dark:bg-slate-950 p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            setP2pKistiAmountMode('full');
                            if (selectableDueInstallments.length > 1 && selectedPayerDues) {
                              setP2pInstallmentNumber(ALL_DUE_OPTION);
                              setP2pKistiAmount(
                                String(selectedPayerDues.availableKistiAssignableDue)
                              );
                            } else {
                              setP2pKistiAmount(String(kistiScopeMaxAmount));
                            }
                          }}
                          className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                            p2pKistiAmountMode === 'full'
                              ? 'bg-teal-600 text-white'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {t('p2pFullDueToggle')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setP2pKistiAmountMode('partial');
                            if (
                              kistiScopeMaxAmount > 0 &&
                              (!Number(p2pKistiAmount) ||
                                Number(p2pKistiAmount) >= kistiScopeMaxAmount)
                            ) {
                              const suggested =
                                selectedTargetLoan &&
                                selectedTargetRemainingAssignable > 0 &&
                                selectedTargetRemainingAssignable < kistiScopeMaxAmount
                                  ? selectedTargetRemainingAssignable
                                  : Math.max(1, Math.round(kistiScopeMaxAmount / 2));
                              setP2pKistiAmount(String(suggested));
                            }
                          }}
                          className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                            p2pKistiAmountMode === 'partial'
                              ? 'bg-amber-600 text-white'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {t('p2pPartialToggle')}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          {t('p2pInstallmentNumLabel')}
                        </label>
                        {selectableDueInstallments.length > 0 ? (
                          <select
                            disabled={
                              p2pKistiAmountMode === 'full' &&
                              selectableDueInstallments.length > 1
                            }
                            value={
                              isConsolidatedKisti ||
                              (p2pKistiAmountMode === 'full' &&
                                selectableDueInstallments.length > 1)
                                ? ALL_DUE_OPTION
                                : String(selectedKistiDueItem?.installmentNumber || '')
                            }
                            onChange={(e) => {
                              const val = e.target.value;
                              setP2pInstallmentNumber(val);
                              if (p2pKistiAmountMode === 'full') {
                                if (val === ALL_DUE_OPTION && selectedPayerDues) {
                                  setP2pKistiAmount(
                                    String(selectedPayerDues.availableKistiAssignableDue)
                                  );
                                } else {
                                  const matched = selectableDueInstallments.find(
                                    (i) => String(i.installmentNumber) === val
                                  );
                                  if (matched) {
                                    setP2pKistiAmount(String(matched.remainingAssignableAmount));
                                  }
                                }
                              }
                            }}
                            className="w-full min-h-[40px] sm:min-h-0 px-2.5 py-1.5 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:bg-slate-100/80 disabled:dark:bg-slate-900/70 disabled:text-slate-700 disabled:dark:text-slate-300 disabled:cursor-not-allowed"
                          >
                            {selectableDueInstallments.length > 1 && selectedPayerDues && (
                              <option value={ALL_DUE_OPTION}>
                                {t('p2pAllDueKistiOption', {
                                  count: selectableDueInstallments.length,
                                  amount: formatMoney(
                                    selectedPayerDues.availableKistiAssignableDue,
                                    ccy
                                  ),
                                })}
                              </option>
                            )}
                            {selectableDueInstallments.map((inst) => (
                              <option key={inst.installmentNumber} value={inst.installmentNumber}>
                                #{inst.installmentNumber} · {formatShortDate(inst.dueDate)} ·{' '}
                                {formatMoney(inst.remainingAssignableAmount, ccy)}
                                {inst.isOverdue ? ` (${t('p2pOverdueTag')})` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="px-2.5 py-2 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                            {selectedPayerDues?.hasActiveLoan
                              ? t('p2pNoDueKistiNowHint')
                              : t('p2pPayerNoActiveLoanHint')}
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            {t('p2pAmountLabel', { currency: ccy })}
                          </label>
                          {kistiScopeMaxAmount > 0 && (
                            <span className="text-[11px] font-mono text-teal-700 dark:text-teal-400">
                              {t('p2pMaxCapShort', {
                                amount: formatMoney(kistiScopeMaxAmount, ccy),
                              })}
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          min={1}
                          max={kistiScopeMaxAmount || undefined}
                          step="any"
                          readOnly={p2pKistiAmountMode === 'full'}
                          value={
                            p2pKistiAmountMode === 'full'
                              ? String(kistiScopeMaxAmount || '')
                              : p2pKistiAmount
                          }
                          onChange={(e) => {
                            setP2pKistiAmountMode('partial');
                            setP2pKistiAmount(e.target.value);
                          }}
                          className={`w-full min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 ${
                            p2pKistiAmountMode === 'full'
                              ? 'bg-slate-100/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-300'
                              : 'bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-teal-500/35'
                          }`}
                        />
                      </div>
                    </div>

                    {isConsolidatedKisti && (
                      <div className="text-[11px] text-teal-800 dark:text-teal-300 font-medium space-y-0.5">
                        <div>
                          {t('p2pConsolidatedKistiHint', {
                            nums: selectableDueInstallments
                              .map((i) => `#${i.installmentNumber}`)
                              .join(', '),
                          })}
                        </div>
                        {p2pKistiAmountMode === 'full' && (
                          <div className="text-slate-600 dark:text-slate-400 font-normal">
                            {t('p2pSingleOrderFullDueHint')}
                          </div>
                        )}
                      </div>
                    )}

                    {selectedTargetLoan &&
                      selectedTargetRemainingAssignable > 0 &&
                      selectedTargetRemainingAssignable < kistiScopeMaxAmount &&
                      plannedKistiAmount > selectedTargetRemainingAssignable && (
                        <button
                          type="button"
                          onClick={() => {
                            setP2pKistiAmountMode('partial');
                            setP2pKistiAmount(String(selectedTargetRemainingAssignable));
                          }}
                          className="text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                        >
                          {t('p2pFitTargetRemainingBtn', {
                            amount: formatMoney(selectedTargetRemainingAssignable, ccy),
                          })}
                        </button>
                      )}
                  </div>
                )}

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="p2p-assignment-note-input"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      {t('p2pNoteLabel')}
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                      {p2pNote.length}/500
                    </span>
                  </div>
                  <textarea
                    id="p2p-assignment-note-input"
                    rows={3}
                    maxLength={500}
                    value={p2pNote}
                    onChange={(e) => setP2pNote(e.target.value)}
                    placeholder={t('p2pNotePlaceholder')}
                    className="w-full min-h-[76px] px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-sky-500/35 resize-y leading-relaxed"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    {t('p2pNoteHint')}
                  </p>
                </div>

                {/* Live Summary & Guard Feedback */}
                {selectedPayerDues && (
                  <div className="p-2.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/85 dark:bg-slate-950/60 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                      <span className="text-slate-600 dark:text-slate-400">
                        {t('p2pPlannedTransferSummary')}:
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {formatMoney(plannedTotalAmount, ccy)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                      <span className="text-slate-500 dark:text-slate-400">
                        {t('p2pRemainingAfterPlan')}:
                      </span>
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        {formatMoney(remainingHeadroomAfterPlan, ccy)}
                      </span>
                    </div>
                    {remainingHeadroomAfterPlan > 0 && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 pt-0.5">
                        {t('p2pRemainderRoutingHint', {
                          amount: formatMoney(remainingHeadroomAfterPlan, ccy),
                        })}
                      </div>
                    )}
                  </div>
                )}

                {p2pValidationError && (p2pPayerUserId || selectedTargetRemainingAssignable <= 0) && (
                  <div className="p-2.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/85 dark:bg-rose-950/35 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{p2pValidationError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={
                    p2pSubmitting ||
                    !p2pPayerUserId ||
                    !p2pTargetLoanId ||
                    Boolean(p2pValidationError)
                  }
                  className="w-full min-h-[44px] sm:min-h-0 py-2.5 px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-sm shadow-sky-600/20 hover:shadow-md transition-all duration-150 active:scale-[0.98]"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {p2pSubmitting
                      ? t('saving')
                      : p2pMode === 'both'
                        ? t('p2pSubmitBothBtn')
                        : t('p2pSubmitBtn')}
                  </span>
                </button>
              </form>
            )}
                      </div>
                    </motion.div>
                  </div>
                )}
              </AnimatePresence>,
              document.body
            )}
        </motion.div>
      )}

      {/* TAB 3: Pending Hasan Installments */}
      {activeTab === 'installments' && (
        <motion.section
          key="tab-installments"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
          className="border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 space-y-4"
        >
          <div>
            <h3 className="text-base font-semibold tracking-tight text-slate-900 dark:text-white">
              {t('installmentsHeading', { count: pendingInstallments.length })}
            </h3>
          </div>

          {isBankDeskRole && (
            <div className="p-3 rounded-xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/75 dark:bg-sky-950/30 text-xs text-sky-900 dark:text-sky-200 leading-relaxed">
              {t('centralAccountOnlyNotice')}
            </div>
          )}

          {isBankHolderMember && !isSmsReceiver && (
            <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/75 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <div className="font-semibold">{t('bankHolderOfflineTitle')}</div>
              <p className="text-amber-800 dark:text-amber-300 leading-relaxed">
                {t('bankHolderOfflineDesc')}
              </p>
            </div>
          )}

          {pendingInstallments.length === 0 ? (
            <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-center text-slate-500 dark:text-slate-400">
              {t('installmentsEmpty')}
            </div>
          ) : (
            <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              {pendingInstallments.map(({ loan, inst, submission }) => {
                const key = `${loan.id}#${inst.installmentNumber}#${submission?.id || 'main'}`;
                const txNo =
                  submission?.decryptedReceipt?.referenceId ||
                  submission?.maskedReference ||
                  inst.decryptedReceipt?.referenceId ||
                  inst.maskedReference;
                const providerLabel = submission?.repaymentProvider || inst.repaymentProvider;
                const channelLabel = submission?.repaymentChannel || inst.repaymentChannel;
                const receiptUrl = submission?.receiptPhotoUrl || inst.receiptPhotoUrl;
                const amountValue = submission?.amount ?? inst.amount;
                const isPartialEntry = Boolean(submission && submission.amount < inst.amount);
                return (
                  <div
                    key={key}
                    className="px-4 py-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 text-xs">
                      <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                        {onViewMemberProfile ? (
                          <button
                            type="button"
                            onClick={() => onViewMemberProfile(loan.borrowerId)}
                            className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {loan.borrowerName}
                          </button>
                        ) : (
                          <span>{loan.borrowerName}</span>
                        )}{' '}
                        <span>({loan.borrowerCode})</span> ·{' '}
                        <span>
                          {t('installmentRowLabel', {
                            id: loan.applicationId || loan.id,
                            num: inst.installmentNumber,
                          })}
                        </span>{' '}
                        ·{' '}
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">
                          {formatMoney(amountValue, ccy)}
                          {isPartialEntry ? ` / ${formatMoney(inst.amount, ccy)}` : ''}
                        </span>
                        {isPartialEntry && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                            {t('p2pPartialBadge')}
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-slate-600 dark:text-slate-400">
                        {channelLabel?.toUpperCase()} · {providerLabel} · Tx #{txNo}
                      </div>
                      {toSafeHref(receiptUrl) && (
                        <a
                          href={toSafeHref(receiptUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline font-medium"
                        >
                          <span>{t('viewRepaymentSlip')}</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0 w-full lg:w-auto">
                      {!canConfirmCentral ? (
                        <span className="col-span-2 text-xs font-medium text-amber-700 dark:text-amber-400 px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-center">
                          {centralVerifierOnlyNote}
                        </span>
                      ) : user.role === 'admin' || canVerifyOwnAsSmsReceiver || loan.borrowerId !== user.id ? (
                        <>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() =>
                              confirmInstallmentDecision(
                                loan,
                                inst.installmentNumber,
                                'approve',
                                submission
                              )
                            }
                            className="min-h-[44px] sm:min-h-0 justify-center px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 shadow-sm shadow-emerald-600/20 hover:shadow-md transition-all duration-150 active:scale-[0.98]"
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('accept')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() =>
                              confirmInstallmentDecision(
                                loan,
                                inst.installmentNumber,
                                'reject',
                                submission
                              )
                            }
                            className="min-h-[44px] sm:min-h-0 justify-center px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('denyWithNote')}</span>
                          </button>
                        </>
                      ) : (
                        <span className="col-span-2 text-xs font-medium text-amber-700 dark:text-amber-400 px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-center">
                          {t('peerAdminRequired')}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {isBankDeskRole && (
            <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-3">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                {t('centralInstallmentHistoryHeading', {
                  count: processedCentralInstallments.length,
                })}
              </h4>
              {processedCentralInstallments.length === 0 ? (
                <div className="p-5 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-center text-slate-500 dark:text-slate-400">
                  {t('centralInstallmentHistoryEmpty')}
                </div>
              ) : (
                <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                  {processedCentralInstallments.map(({ loan, inst, submission }) => {
                    const key = `hist-${loan.id}#${inst.installmentNumber}#${submission?.id || 'main'}`;
                    const txNo =
                      submission?.decryptedReceipt?.referenceId ||
                      submission?.maskedReference ||
                      inst.decryptedReceipt?.referenceId ||
                      inst.maskedReference ||
                      '—';
                    const providerLabel = submission?.repaymentProvider || inst.repaymentProvider || '—';
                    const channelLabel = submission?.repaymentChannel || inst.repaymentChannel || 'bank';
                    const amountValue = submission?.amount ?? inst.amount;
                    const displayStatus = submission?.status || inst.status;
                    const timestamp =
                      submission?.rejectedAt ||
                      submission?.paidAt ||
                      submission?.submittedAt ||
                      inst.paidAt ||
                      inst.submittedAt;
                    const reviewer = submission?.verifierName || inst.verifierName;
                    return (
                      <div
                        key={key}
                        className="px-4 py-3 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                            <span>{loan.borrowerName}</span>
                            <span className="font-mono text-slate-500 dark:text-slate-400">
                              ({loan.borrowerCode})
                            </span>
                            <span>·</span>
                            <span className="font-mono text-teal-700 dark:text-teal-400">
                              #{inst.installmentNumber}
                            </span>
                            <span>·</span>
                            <span className="font-mono text-emerald-700 dark:text-emerald-400">
                              {formatMoney(amountValue, ccy)}
                            </span>
                          </div>
                          <div className="font-mono text-slate-600 dark:text-slate-400">
                            {channelLabel.toUpperCase()} · {providerLabel} · Tx #{txNo}
                          </div>
                          {timestamp && (
                            <div className="text-slate-500 dark:text-slate-400">
                              {formatDateTime(timestamp)}
                              {reviewer ? ` · ${reviewer}` : ''}
                            </div>
                          )}
                        </div>
                        <div className="shrink-0">
                          <StatusText status={displayStatus} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </motion.section>
      )}

      {/* TAB 4: Decision Polls & Secret Ballots */}
      {activeTab === 'ballots' && (
        <motion.div
          key="tab-ballots"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16 }}
          className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start"
        >
          {canCreatePoll && (
            <section className="xl:col-span-5 amanah-card-teal border border-teal-200/85 dark:border-teal-800/60 backdrop-blur-xl ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
              <div className="flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400">
                <Vote className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t('initiatePollEyebrow')}</span>
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {t('managePollsTitle')}
              </h3>
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {t('managePollsDesc', { count: ballotsCount })}
              </p>
              {onNavigateToVoting && (
                <button
                  type="button"
                  onClick={onNavigateToVoting}
                  className="min-h-[44px] sm:min-h-0 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-sm shadow-teal-600/20 hover:shadow-md transition-all duration-150 active:scale-[0.98]"
                >
                  <span>{t('openVotingPageBtn')}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </section>
          )}

          <section className={`${canCreatePoll ? 'xl:col-span-7' : 'xl:col-span-12'} amanah-card-emerald backdrop-blur-xl border border-emerald-200/85 dark:border-emerald-800/60 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]`}>
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {t('ongoingBallotsHeading', { count: ballotsCount })}
              </h3>
            </div>

            {ballotsCount === 0 ? (
              <div className="p-5 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                {t('noActiveBallots')}
              </div>
            ) : (
              <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {votingLoans.map((loan) => (
                  <div
                    key={loan.id}
                    className="px-4 py-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="text-xs space-y-1">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {t('qardHasanBallotPrefix', {
                          name: loan.borrowerName,
                          id: loan.applicationId || loan.id,
                        })}{' '}
                        ·{' '}
                        <span className="font-mono">{formatMoney(loan.amount, ccy)}</span>
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono">
                        {t('ballotsCastSecret', { cast: loan.totalVotesCast ?? loan.votes.length })}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() =>
                        confirmRevealBallot(
                          'loan',
                          loan.id,
                          t('qardHasanBallotTitle', {
                            id: loan.applicationId || loan.id,
                            name: loan.borrowerName,
                          }),
                          loan.totalVotesCast ?? loan.votes.length
                        )
                      }
                      className="min-h-[44px] sm:min-h-0 w-full sm:w-auto justify-center px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('stopRevealBtn')}</span>
                    </button>
                  </div>
                ))}

                {openPolls.map((poll) => (
                  <div
                    key={poll.id}
                    className="px-4 py-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="text-xs space-y-1">
                      <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                        <span>{t('decisionPollPrefix', { title: poll.title })}</span>
                        <span
                          className={`text-[11px] font-medium px-1.5 py-0.5 rounded ${
                            poll.ballotMode === 'open'
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {poll.ballotMode === 'open'
                            ? tVoting('openPollBadge')
                            : tVoting('secretPollBadge')}
                        </span>
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono">
                        {t('ballotsCastCount', { cast: poll.totalVotesCast ?? poll.votes.length })}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() =>
                        confirmRevealBallot(
                          'poll',
                          poll.id,
                          poll.title,
                          poll.totalVotesCast ?? poll.votes.length
                        )
                      }
                      className="min-h-[44px] sm:min-h-0 w-full sm:w-auto justify-center px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('stopRevealBtn')}</span>
                    </button>
                  </div>
                ))}

                {openProjects.map((proj) => (
                  <div
                    key={proj.id}
                    className="px-4 py-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="text-xs space-y-1">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {t('ventureProposalPrefix', {
                          title: proj.title,
                          amount: formatMoney(proj.targetAllocation, ccy),
                        })}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono">
                        {t('ballotsCastCount', { cast: proj.totalVotesCast ?? proj.votes.length })}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() =>
                        confirmRevealBallot(
                          'project',
                          proj.id,
                          proj.title,
                          proj.totalVotesCast ?? proj.votes.length
                        )
                      }
                      className="min-h-[44px] sm:min-h-0 w-full sm:w-auto justify-center px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('stopRevealBtn')}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </motion.div>
      )}

      {/* TAB 5: Meetings & Profile Change Requests */}
      {activeTab === 'meetings-profiles' && (
        <motion.div
          key="tab-meetings-profiles"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16 }}
          className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start"
        >
          <section
            className={`${
              user.role === 'admin' ? 'xl:col-span-6' : 'xl:col-span-12'
            } amanah-card-teal backdrop-blur-xl border border-teal-200/85 dark:border-teal-800/60 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]`}
          >
            <div className="flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400">
              <CalendarPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('meetingSchedulerEyebrow')}</span>
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {t('manageMeetingsTitle')}
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {t('manageMeetingsDesc', { count: meetings.filter((m) => m.status === 'scheduled').length })}
            </p>
            {onNavigateToMeetings && (
              <button
                type="button"
                onClick={onNavigateToMeetings}
                className="min-h-[44px] sm:min-h-0 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-sm shadow-teal-600/20 hover:shadow-md transition-all duration-150 active:scale-[0.98]"
              >
                <span>{t('openMeetingsPageBtn')}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </section>

          {/* Meeting Reschedule Requests Queue (Scheduler / Admin) */}
          {pendingRescheduleRequests.length > 0 && (
            <section className="xl:col-span-12 amanah-card-amber border border-amber-200/85 dark:border-amber-800/60 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-300">
                    <CalendarPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{isBn ? 'মিটিং সময় পরিবর্তনের অনুরোধ' : 'Meeting Reschedule Requests'}</span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white mt-0.5">
                    {isBn
                      ? `${pendingRescheduleRequests.length} টি অপেক্ষমাণ অনুরোধ`
                      : `${pendingRescheduleRequests.length} Pending Request${pendingRescheduleRequests.length === 1 ? '' : 's'}`}
                  </h3>
                </div>
              </div>
              <div className="-mx-4 sm:-mx-5 border-t border-amber-200/60 dark:border-amber-900/60 divide-y divide-amber-200/60 dark:divide-amber-900/60 text-xs">
                {pendingRescheduleRequests.map(({ meeting, request }) => (
                  <div key={request.id} className="px-4 py-4 sm:px-5 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {meeting.title}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                          {isBn ? 'আবেদনকারী:' : 'Requested by:'}{' '}
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {request.requesterName}
                            {request.requesterCode ? ` (${request.requesterCode})` : ''}
                          </span>{' '}
                          · {formatDateTime(meeting.scheduledFor)}
                        </div>
                      </div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatDateTime(request.requestedAt)}
                      </span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap rounded-xl bg-white/75 dark:bg-slate-900/60 border border-amber-200/70 dark:border-amber-900/50 px-3 py-2">
                      {request.reason}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setRescheduleRespondTarget({
                            meeting,
                            request,
                            mode: 'reschedule',
                          })
                        }
                        className="min-h-[36px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isBn ? 'সময় পরিবর্তন করুন' : 'Reschedule'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRescheduleRespondTarget({
                            meeting,
                            request,
                            mode: 'decline',
                          })
                        }
                        className="min-h-[36px] px-3.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-950 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isBn ? 'দুঃখিত, সম্ভব নয়' : "Sorry, it's not possible"}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {user.role === 'admin' && (
            <section className="xl:col-span-6 amanah-card-amber border border-amber-200/85 dark:border-amber-800/60 backdrop-blur-xl ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
              <div className="flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400">
                <UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t('profileRequestsEyebrow')}</span>
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {t('pendingProfileHeading', { count: pendingProfileRequests.length })}
              </h3>

              {pendingProfileRequests.length === 0 ? (
                <div className="p-5 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  {t('noProfileRequests')}
                </div>
              ) : (
                <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {pendingProfileRequests.map((req) => (
                    <div key={req.id} className="px-4 py-4 sm:px-5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {onViewMemberProfile ? (
                            <button
                              type="button"
                              onClick={() => onViewMemberProfile(req.userId)}
                              className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                            >
                              {req.memberName}
                            </button>
                          ) : (
                            req.memberName
                          )}{' '}
                          ({req.memberCode}) ·{' '}
                          <span className="font-normal text-slate-500 dark:text-slate-400">
                            {roleLabel(req.memberRole)}
                          </span>
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          {formatShortDate(req.requestedAt)}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50/90 dark:bg-slate-950/70 font-mono text-xs space-y-0.5 text-slate-700 dark:text-slate-300">
                        {formatProfileChangeEntries(req.requestedChanges).map((item) => (
                          <div key={item.key}>
                            <span className="text-slate-500 dark:text-slate-400">{item.label}:</span>{' '}
                            {item.value}
                          </div>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 sm:flex items-center gap-2">
                        <button
                          type="button"
                          disabled={modalBusy}
                          onClick={() => confirmProfileReqReview(req, 'approved')}
                          className="min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white font-medium inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 shadow-sm shadow-emerald-600/20 hover:shadow-md transition-all duration-150 active:scale-[0.98]"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('approve')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={modalBusy}
                          onClick={() => confirmProfileReqReview(req, 'rejected')}
                          className="min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white font-medium inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('decline')}</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </motion.div>
      )}
      </AnimatePresence>

      {/* Monthly Collection Progress shown only on Contributions tab where savings collection is verified */}
      {activeTab === 'contributions' && (
        <CollectionGoalChart
          contributions={contributions}
          config={config}
          treasury={treasury}
          loading={loading}
        />
      )}

      <ActionModal
        open={Boolean(modal)}
        mode={modal?.mode || 'notice'}
        tone={modal?.tone || 'emerald'}
        title={modal?.title || ''}
        description={modal?.description || ''}
        details={modal?.details}
        customContent={modal?.mode === 'confirm' ? modal.customContent : undefined}
        maxWidthClass={modal?.mode === 'confirm' ? modal.maxWidthClass : undefined}
        confirmLabel={modal?.mode === 'confirm' ? modal.confirmLabel : t('okGotIt')}
        inputLabel={modal?.mode === 'confirm' ? modal.inputLabel : undefined}
        inputPlaceholder={modal?.mode === 'confirm' ? modal.inputPlaceholder : undefined}
        inputRequired={modal?.mode === 'confirm' ? modal.inputRequired : false}
        inputMultiline={modal?.mode === 'confirm' ? modal.inputMultiline : false}
        initialInputValue={modal?.mode === 'confirm' ? modal.initialInputValue || '' : ''}
        busy={modalBusy}
        onConfirm={modal?.mode === 'confirm' ? runConfirmedModal : undefined}
        onClose={() => {
          if (!modalBusy) setModal(null);
        }}
      />

      <ActionModal
        open={Boolean(chequeModalLoan)}
        mode="confirm"
        tone="emerald"
        title={
          chequeModalLoan
            ? t('chequeModalTitle', {
                id: chequeModalLoan.applicationId || chequeModalLoan.id,
              })
            : ''
        }
        description={
          chequeModalLoan
            ? t('chequeModalDesc', {
                name: chequeModalLoan.borrowerName,
                amount: formatMoney(chequeModalLoan.amount, ccy),
              })
            : ''
        }
        confirmLabel={t('chequeConfirmBtn')}
        busy={chequeBusy}
        customContent={
          <div className="space-y-3 text-left">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {t('chequeNumberLabel')} *
              </span>
              <input
                type="text"
                value={chequeNumber}
                onChange={(e) => setChequeNumber(e.target.value)}
                placeholder={t('chequeNumberPlaceholder')}
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {t('chequeBankLabel')}
              </span>
              <input
                type="text"
                value={chequeBankName}
                onChange={(e) => setChequeBankName(e.target.value)}
                placeholder={t('chequeBankPlaceholder')}
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {t('chequeDateLabel')}
              </span>
              <input
                type="date"
                value={chequeDate}
                onChange={(e) => setChequeDate(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {t('chequeNotesLabel')}
              </span>
              <textarea
                rows={2}
                value={chequeNotes}
                onChange={(e) => setChequeNotes(e.target.value)}
                placeholder={t('chequeNotesPlaceholder')}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              />
            </label>
          </div>
        }
        onConfirm={() => {
          void handleSubmitChequeDisbursement();
        }}
        onClose={() => {
          if (!chequeBusy) setChequeModalLoan(null);
        }}
      />

      <SignedLoanDossierModal
        open={Boolean(dossierLoan)}
        loan={dossierLoan}
        fundName={config?.fundName}
        onClose={() => setDossierLoan(null)}
      />

      <MultiMemberP2pAssignModal
        open={Boolean(multiAssignLoanId)}
        targetLoan={
          multiAssignLoanId
            ? eligibleP2pTargets.find((item) => item.loanId === multiAssignLoanId) || null
            : null
        }
        payerDuesList={payerDuesList}
        loadingDues={p2pPayerDuesQuery.isPending}
        relevantMonth={p2pRelevantMonth}
        ccy={ccy}
        onClose={() => setMultiAssignLoanId(null)}
        onAssigned={async (summary) => {
          setMultiAssignLoanId(null);
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.p2pAssignments() }),
            queryClient.invalidateQueries({ queryKey: ['dashboard', 'p2p-targets'] }),
            queryClient.invalidateQueries({ queryKey: ['dashboard', 'p2p-payer-dues'] }),
            queryClient.invalidateQueries({ queryKey: ['dashboard', 'monthly-payment-orders'] }),
            onRefresh(),
          ]);
          if (summary.failedCount > 0) {
            toast.info(
              t('hisabDesk.multiModal.partialSuccessTitle'),
              t('hisabDesk.multiModal.partialSuccessDesc', {
                ok: summary.assignedCount,
                failed: summary.failedCount,
                error: summary.firstError || t('unexpectedError'),
              })
            );
          } else if (summary.remainingAfter <= 0.005) {
            toast.success(
              t('hisabDesk.p2pAssignCompleteLabel'),
              t('hisabDesk.multiModal.completeToastDesc', {
                count: summary.assignedCount,
                amount: formatMoney(summary.assignedTotal, ccy),
              })
            );
          } else {
            toast.success(
              t('p2pAssignedToastTitle'),
              t('hisabDesk.multiModal.assignedToastDesc', {
                count: summary.assignedCount,
                amount: formatMoney(summary.assignedTotal, ccy),
              })
            );
          }
        }}
      />

      <MeetingRescheduleRespondModal
        target={rescheduleRespondTarget}
        isBn={isBn}
        onClose={() => setRescheduleRespondTarget(null)}
        onResolved={async () => {
          await queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.meetings() });
          await queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.notifications() });
          onRefresh();
        }}
      />
    </motion.div>
  );
}
