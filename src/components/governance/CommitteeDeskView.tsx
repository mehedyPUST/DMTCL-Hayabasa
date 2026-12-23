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
  Saving,
  CoopMeeting,
  DashboardOverview,
  DecisionPoll,
  FundConfig,
  HalalProject,
  InstallmentSubmissionEntry,
  QardHasanRequest,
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
import { computeTargetQardHasanP2pFundingSummary } from '../../utils/p2pDues.ts';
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
import { SignedQardHasanDossierModal } from '../loans/SignedLoanDossierModal.tsx';
import { StatusText } from '../layout/StatusText.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

export type CommitteeDeskTab =
  | 'savings'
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
  savings: Saving[];
  qardHasans: QardHasanRequest[];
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
  savings,
  qardHasans,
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
  const [savingSearch, setSavingSearch] = useState('');
  const [modal, setModal] = useState<DeskModalState | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [priorityUpdatingId, setPriorityUpdatingId] = useState<string | null>(null);
  const [dossierQardHasan, setDossierQardHasan] = useState<QardHasanRequest | null>(null);
  const [chequeModalQardHasan, setChequeModalQardHasan] = useState<QardHasanRequest | null>(null);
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
  const [p2pMode, setP2pMode] = useState<'saving' | 'installment' | 'both'>('saving');
  const [p2pPayerUserId, setP2pPayerUserId] = useState('');
  const [p2pTargetQardHasanId, setP2pTargetQardHasanId] = useState('');
  const [p2pSavingAmountMode, setP2pSavingAmountMode] = useState<'full' | 'partial'>('full');
  const [p2pSavingAmount, setP2pSavingAmount] = useState<string>(
    config?.monthlySavingAmount ? String(config.monthlySavingAmount) : ''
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
  const [multiAssignQardHasanId, setMultiAssignQardHasanId] = useState<string | null>(null);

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
    const seen = new Set(apiTargets.map((tItem) => tItem.qardHasanId));
    const fallbackQardHasans = qardHasans
      .filter(
        (l) =>
          !seen.has(l.id) &&
          (l.status === 'approved_pending_disbursement' || l.status === 'pending_accounts_decision') &&
          l.accountsDecision?.settlementChannel !== 'central_account'
      )
      .map((l) => {
        const funding = computeTargetQardHasanP2pFundingSummary(
          { savings, qardHasans, p2pAssignments },
          l.id
        );
        return {
          qardHasanId: l.id,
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
          fundingSource: l.accountsDecision?.fundingSource || ('monthly_savings' as const),
          payoutChannel: l.decryptedSensitiveNotes?.channel || ('mfs' as const),
          provider: l.decryptedSensitiveNotes?.provider || '—',
          disbursementAccount: l.decryptedSensitiveNotes?.disbursementAccount || '',
          accountMasked: l.decryptedSensitiveNotes?.disbursementAccount || '—',
        };
      });
    return [...apiTargets, ...fallbackQardHasans];
  }, [p2pTargetsQuery.data?.targets, qardHasans, savings, p2pAssignments]);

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

  const selectedTargetQardHasan = useMemo(
    () => eligibleP2pTargets.find((target) => target.qardHasanId === p2pTargetQardHasanId) || null,
    [eligibleP2pTargets, p2pTargetQardHasanId]
  );

  const selectedTargetRemainingAssignable = useMemo(
    () =>
      selectedTargetQardHasan
        ? round2(
            Math.max(
              0,
              selectedTargetQardHasan.remainingAssignableAmount ?? selectedTargetQardHasan.remainingToFund
            )
          )
        : 0,
    [selectedTargetQardHasan]
  );

  const selectedPayerDues = useMemo(
    () => (p2pPayerUserId ? payerDuesById.get(p2pPayerUserId) || null : null),
    [payerDuesById, p2pPayerUserId]
  );

  const selectableSavingMonths = useMemo(
    () =>
      (selectedPayerDues?.unpaidSavingMonths ?? []).filter(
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

  const canPayerPaySaving =
    (selectedPayerDues?.availableSavingAssignableDue ?? 0) > 0 &&
    selectableSavingMonths.length > 0;
  const canPayerPayKisti =
    (selectedPayerDues?.availableKistiAssignableDue ?? 0) > 0 &&
    selectableDueInstallments.length > 0;
  const canPayerPayBoth = canPayerPaySaving && canPayerPayKisti;

  const isConsolidatedSaving =
    selectableSavingMonths.length > 1 && p2pBillingMonth === ALL_DUE_OPTION;
  const isConsolidatedKisti =
    selectableDueInstallments.length > 1 && p2pInstallmentNumber === ALL_DUE_OPTION;

  const selectedSavingMonthItem = useMemo(
    () =>
      isConsolidatedSaving
        ? null
        : selectableSavingMonths.find((m) => m.billingMonth === p2pBillingMonth) ||
          selectableSavingMonths[0] ||
          null,
    [isConsolidatedSaving, selectableSavingMonths, p2pBillingMonth]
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

  const savingScopeMaxAmount = useMemo(() => {
    if (!selectedPayerDues) return 0;
    if (isConsolidatedSaving) {
      return round2(Math.max(0, selectedPayerDues.availableSavingAssignableDue));
    }
    return round2(Math.max(0, selectedSavingMonthItem?.remainingAssignableAmount ?? 0));
  }, [selectedPayerDues, isConsolidatedSaving, selectedSavingMonthItem]);

  const kistiScopeMaxAmount = useMemo(() => {
    if (!selectedPayerDues) return 0;
    if (isConsolidatedKisti) {
      return round2(Math.max(0, selectedPayerDues.availableKistiAssignableDue));
    }
    return round2(Math.max(0, selectedKistiDueItem?.remainingAssignableAmount ?? 0));
  }, [selectedPayerDues, isConsolidatedKisti, selectedKistiDueItem]);

  useEffect(() => {
    if (!p2pTargetQardHasanId && eligibleP2pTargets.length > 0) {
      const firstOpen =
        eligibleP2pTargets.find(
          (tItem) => (tItem.remainingAssignableAmount ?? tItem.remainingToFund) > 0
        ) || eligibleP2pTargets[0];
      setP2pTargetQardHasanId(firstOpen.qardHasanId);
    }
  }, [eligibleP2pTargets, p2pTargetQardHasanId]);

  useEffect(() => {
    if (selectedTargetQardHasan && p2pPayerUserId === selectedTargetQardHasan.borrowerId) {
      setP2pPayerUserId('');
    }
  }, [selectedTargetQardHasan, p2pPayerUserId]);

  // Synchronize mode, unpaid billing month, due installment, and full defaults whenever payer or dues change
  useEffect(() => {
    if (!selectedPayerDues) return;

    if (p2pMode === 'both' && !canPayerPayBoth) {
      if (canPayerPaySaving) setP2pMode('saving');
      else if (canPayerPayKisti) setP2pMode('installment');
    } else if (p2pMode === 'saving' && !canPayerPaySaving && canPayerPayKisti) {
      setP2pMode('installment');
    } else if (p2pMode === 'installment' && !canPayerPayKisti && canPayerPaySaving) {
      setP2pMode('saving');
    }

    if (selectableSavingMonths.length > 1) {
      if (p2pSavingAmountMode === 'full') {
        if (p2pBillingMonth !== ALL_DUE_OPTION) {
          setP2pBillingMonth(ALL_DUE_OPTION);
        }
        setP2pSavingAmount(String(selectedPayerDues.availableSavingAssignableDue));
      } else {
        const matched =
          p2pBillingMonth === ALL_DUE_OPTION ||
          selectableSavingMonths.some((m) => m.billingMonth === p2pBillingMonth);
        if (!matched) {
          setP2pBillingMonth(ALL_DUE_OPTION);
        }
      }
    } else if (selectableSavingMonths.length === 1) {
      const onlyMonth = selectableSavingMonths[0];
      if (p2pBillingMonth !== onlyMonth.billingMonth) {
        setP2pBillingMonth(onlyMonth.billingMonth);
      }
      if (p2pSavingAmountMode === 'full') {
        setP2pSavingAmount(String(onlyMonth.remainingAssignableAmount));
      }
    } else {
      setP2pSavingAmount('0');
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
    canPayerPaySaving,
    canPayerPayKisti,
    selectableSavingMonths,
    selectableDueInstallments,
    p2pBillingMonth,
    p2pRelevantMonth,
    p2pInstallmentNumber,
    p2pSavingAmountMode,
    p2pKistiAmountMode,
  ]);

  const includeSavingInForm = p2pMode === 'saving' || p2pMode === 'both';
  const includeKistiInForm = p2pMode === 'installment' || p2pMode === 'both';

  const plannedSavingAmount = includeSavingInForm
    ? p2pSavingAmountMode === 'full'
      ? savingScopeMaxAmount
      : round2(Number(p2pSavingAmount) || 0)
    : 0;
  const plannedKistiAmount = includeKistiInForm
    ? p2pKistiAmountMode === 'full'
      ? kistiScopeMaxAmount
      : round2(Number(p2pKistiAmount) || 0)
    : 0;
  const plannedTotalAmount = round2(plannedSavingAmount + plannedKistiAmount);

  const p2pValidationError = useMemo(() => {
    if (!selectedTargetQardHasan) return t('p2pSelectRequiredError');
    if (selectedTargetRemainingAssignable <= 0) {
      return t('p2pTargetFullyAssignedError', {
        name: selectedTargetQardHasan.borrowerName,
        amount: formatMoney(selectedTargetQardHasan.amount, ccy),
      });
    }
    if (!p2pPayerUserId) return null;
    if (!selectedPayerDues) return null;
    if (selectedPayerDues.remainingAssignableTotalDue <= 0) {
      return t('p2pNoRemainingDueError', { name: selectedPayerDues.memberName });
    }
    if (includeSavingInForm) {
      if (!canPayerPaySaving || (!isConsolidatedSaving && !selectedSavingMonthItem)) {
        return t('p2pNoSavingDueError', { name: selectedPayerDues.memberName });
      }
      if (!Number.isFinite(plannedSavingAmount) || plannedSavingAmount <= 0) {
        return t('p2pInvalidAmountError');
      }
      if (plannedSavingAmount > savingScopeMaxAmount) {
        return t('p2pSavingExceedsCapError', {
          cap: formatMoney(savingScopeMaxAmount, ccy),
          month: isConsolidatedSaving
            ? t('p2pAllUnpaidMonthsShort', { count: selectableSavingMonths.length })
            : formatBillingMonth(selectedSavingMonthItem?.billingMonth || p2pRelevantMonth),
        });
      }
    }
    if (includeKistiInForm) {
      if (!selectedPayerDues.hasActiveQardHasan) {
        return t('p2pPayerNoActiveQardHasanHint');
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
      return t('p2pExceedsTargetQardHasanHardError', {
        planned: formatMoney(plannedTotalAmount, ccy),
        remaining: formatMoney(selectedTargetRemainingAssignable, ccy),
        demanded: formatMoney(selectedTargetQardHasan.amount, ccy),
      });
    }
    return null;
  }, [
    selectedTargetQardHasan,
    selectedTargetRemainingAssignable,
    p2pPayerUserId,
    selectedPayerDues,
    includeSavingInForm,
    includeKistiInForm,
    canPayerPaySaving,
    canPayerPayKisti,
    isConsolidatedSaving,
    isConsolidatedKisti,
    selectedSavingMonthItem,
    selectedKistiDueItem,
    savingScopeMaxAmount,
    kistiScopeMaxAmount,
    selectableSavingMonths,
    selectableDueInstallments,
    p2pRelevantMonth,
    plannedSavingAmount,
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

  const pendingSavings = savings.filter(
    (c) => c.status === 'pending' && c.settlementChannel !== 'p2p'
  );
  const filteredPendingSavings = pendingSavings.filter((c) => {
    const q = savingSearch.trim().toLowerCase();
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

  const byPriorityDesc = (a: QardHasanRequest, b: QardHasanRequest) => {
    const scoreDiff = (b.priorityScore ?? 0) - (a.priorityScore ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    return String(a.requestedAt || '').localeCompare(String(b.requestedAt || ''));
  };

  const shuraPendingQardHasans = qardHasans
    .filter((l) => l.status === 'pending_shura_review')
    .sort(byPriorityDesc);
  const pendingReviewQardHasans = qardHasans
    .filter((l) => l.status === 'pending_manager_review')
    .sort(byPriorityDesc);
  const pendingDisbursementQardHasans = qardHasans
    .filter(
      (l) =>
        l.status === 'pending_accounts_decision' ||
        l.status === 'approved_pending_disbursement' ||
        l.status === 'deferred_next_month'
    )
    .sort(byPriorityDesc);
  const votingQardHasans = qardHasans.filter((l) => l.status === 'pending_vote');
  const openPolls = polls.filter((p) => p.status === 'open');
  const openProjects = halalProjects.filter((p) => p.votingStatus === 'open');
  const pendingInstallments = qardHasans.flatMap((qardHasan) =>
    qardHasan.installments.flatMap((inst) => {
      const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
      if (subs.length > 0) {
        return subs
          .filter((s) => s.status === 'pending_verification' && s.settlementChannel !== 'p2p')
          .map((sub) => ({ qardHasan, inst, submission: sub }));
      }
      if (inst.status === 'pending_verification' && inst.settlementChannel !== 'p2p') {
        return [{ qardHasan, inst, submission: undefined as InstallmentSubmissionEntry | undefined }];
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
  const shuraAcceptedThisMonthQardHasans = useMemo(
    () =>
      qardHasans
        .filter(
          (l) =>
            l.status === 'pending_accounts_decision' ||
            l.status === 'approved_pending_disbursement'
        )
        .sort(byPriorityDesc),
    [qardHasans]
  );
  const returnedToShuraQardHasans = useMemo(
    () =>
      shuraAcceptedThisMonthQardHasans.filter((l) => Boolean(l.shuraPriorityReview)),
    [shuraAcceptedThisMonthQardHasans]
  );
  const returnableToShuraQardHasans = useMemo(
    () =>
      shuraAcceptedThisMonthQardHasans.filter(
        (l) => l.centralChequeDisbursement?.status !== 'pending_bank_entry'
      ),
    [shuraAcceptedThisMonthQardHasans]
  );
  const chequePendingQardHasans = useMemo(
    () =>
      qardHasans
        .filter(
          (l) =>
            l.centralChequeDisbursement?.status === 'pending_bank_entry' &&
            (l.status === 'approved_pending_disbursement' ||
              l.status === 'pending_accounts_decision')
        )
        .sort(byPriorityDesc),
    [qardHasans]
  );
  const chequeDisbursedQardHasans = useMemo(
    () =>
      qardHasans
        .filter((l) => l.centralChequeDisbursement?.status === 'disbursed')
        .sort((a, b) =>
          String(b.centralChequeDisbursement?.enteredAt || b.disbursedAt || '').localeCompare(
            String(a.centralChequeDisbursement?.enteredAt || a.disbursedAt || '')
          )
        ),
    [qardHasans]
  );
  const thisMonthSavingsTarget = treasury?.thisMonthSavingTarget ?? 0;
  const thisMonthKistiTarget = treasury?.thisMonthHasanInstallmentNeed ?? 0;
  const thisMonthCollectionGoal = Math.round((thisMonthSavingsTarget + thisMonthKistiTarget) * 100) / 100;
  const shuraAcceptedTotalDemand = Math.round(
    shuraAcceptedThisMonthQardHasans.reduce((sum, l) => sum + l.amount, 0) * 100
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
  const processedCentralSavings = useMemo(
    () =>
      savings
        .filter((c) => c.settlementChannel !== 'p2p' && c.status !== 'pending')
        .sort((a, b) =>
          String(b.reviewedAt || b.submittedAt || '').localeCompare(
            String(a.reviewedAt || a.submittedAt || '')
          )
        ),
    [savings]
  );
  const filteredProcessedCentralSavings = processedCentralSavings.filter((c) => {
    const q = savingSearch.trim().toLowerCase();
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
      qardHasans
        .flatMap((qardHasan) =>
          qardHasan.installments.flatMap((inst) => {
            const subs = Array.isArray(inst.partialSubmissions) ? inst.partialSubmissions : [];
            if (subs.length > 0) {
              return subs
                .filter(
                  (s) =>
                    s.settlementChannel !== 'p2p' &&
                    (s.status === 'paid' || s.status === 'rejected')
                )
                .map((sub) => ({ qardHasan, inst, submission: sub }));
            }
            if (
              inst.settlementChannel !== 'p2p' &&
              inst.status === 'paid' &&
              Boolean(inst.paidAt || inst.submittedAt)
            ) {
              return [{ qardHasan, inst, submission: undefined as InstallmentSubmissionEntry | undefined }];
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
    [qardHasans]
  );
  const isGovernanceStaffRole =
    user.role === 'admin' || isAccountsMember || isShuraMember;
  const qardHasanActionCount =
    user.role === 'admin'
      ? shuraPendingQardHasans.length +
        pendingReviewQardHasans.length +
        pendingDisbursementQardHasans.length +
        votingQardHasans.length
      : isShuraMember
        ? shuraPendingQardHasans.length + pendingReviewQardHasans.length + votingQardHasans.length
        : isAccountsMember
          ? pendingReviewQardHasans.length + pendingDisbursementQardHasans.length + votingQardHasans.length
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
  const ballotsCount = votingQardHasans.length + openPolls.length + openProjects.length;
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
      if (pendingSavings.length > 0) {
        setActiveTab('savings');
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
    if (canConfirmCentral && pendingSavings.length > 0) {
      setActiveTab('savings');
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
    shuraPendingQardHasans.length,
    pendingSavings.length,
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

  function confirmSavingDecision(c: Saving, decision: 'approved' | 'rejected') {
    const txNo = c.decryptedDetails?.referenceId || c.maskedReference;
    if (decision === 'approved') {
      setModal({
        mode: 'confirm',
        tone: 'emerald',
        title: t('approveSavingTitle', { name: c.memberName }),
        description: t('approveSavingDesc'),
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
          await api.reviewSaving(c.id, 'approved', note || undefined);
          setModal(null);
          await onRefresh();
          toast.success(
            t('savingApprovedTitle'),
            t('savingApprovedDesc', {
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
        title: t('denySavingTitle', { name: c.memberName }),
        description: t('denySavingDesc'),
        details: [
          { label: t('member'), value: `${c.memberName} (${c.memberCode})` },
          { label: t('amount'), value: formatMoney(c.amount, ccy) },
          { label: t('txNumber'), value: txNo },
        ],
        inputLabel: t('mandatoryNoteLabel'),
        inputPlaceholder: t('denySavingNotePlaceholder'),
        inputRequired: true,
        inputMultiline: true,
        confirmLabel: t('denyNotifyBtn'),
        run: async (note) => {
          await api.reviewSaving(c.id, 'rejected', note);
          setModal(null);
          await onRefresh();
          toast.warning(
            t('savingDeniedTitle'),
            t('savingDeniedDesc', { name: c.memberName, code: c.memberCode })
          );
        },
      });
    }
  }

  function confirmInitiateQardHasanVote(qardHasan: QardHasanRequest) {
    const appId = qardHasan.applicationId || qardHasan.id;
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('initiateVoteTitle', { id: appId }),
      description: t('initiateVoteDesc'),
      details: [
        { label: t('borrower'), value: `${qardHasan.borrowerName} (${qardHasan.borrowerCode})` },
        { label: t('principal'), value: formatMoney(qardHasan.amount, ccy) },
        {
          label: t('repaymentPlan'),
          value: t('repaymentPlanValue', { months: qardHasan.installmentMonths }),
        },
        { label: t('purpose'), value: qardHasan.purpose },
      ],
      inputLabel: t('votingWindowLabel'),
      inputPlaceholder: t('votingWindowPlaceholder'),
      inputRequired: true,
      initialInputValue: '48',
      confirmLabel: t('openSecretBallotBtn'),
      run: async (hoursInput) => {
        const hours = Math.min(720, Math.max(1, Math.round(Number(hoursInput) || 48)));
        await api.initiateQardHasanVote(qardHasan.id, { durationHours: hours });
        setModal(null);
        await onRefresh();
        toast.success(
          t('votingOpenedTitle'),
          t('votingOpenedDesc', { id: appId, hours })
        );
      },
    });
  }

  function confirmDeclineQardHasanReview(qardHasan: QardHasanRequest) {
    const appId = qardHasan.applicationId || qardHasan.id;
    setModal({
      mode: 'confirm',
      tone: 'red',
      title: t('declineQardHasanTitle', { id: appId }),
      description: t('declineQardHasanDesc'),
      details: [
        { label: t('borrower'), value: `${qardHasan.borrowerName} (${qardHasan.borrowerCode})` },
        { label: t('requestedAmount'), value: formatMoney(qardHasan.amount, ccy) },
      ],
      inputLabel: t('reasonDecliningLabel'),
      inputPlaceholder: t('reasonDecliningQardHasanPlaceholder'),
      inputRequired: true,
      inputMultiline: true,
      confirmLabel: t('declineRequestBtn'),
      run: async (note) => {
        await api.adminReviewQardHasan(qardHasan.id, 'reject', note);
        setModal(null);
        await onRefresh();
        toast.warning(
          t('qardHasanDeclinedTitle'),
          t('qardHasanDeclinedDesc', { id: appId, name: qardHasan.borrowerName })
        );
      },
    });
  }

  function confirmShuraReview(qardHasan: QardHasanRequest, decision: 'approve' | 'decline') {
    const appId = qardHasan.applicationId || qardHasan.id;
    const round = qardHasan.shuraReviewRound || 1;
    const signedCount = (qardHasan.shuraReviews || []).filter(
      (r) => r.decision === 'approve' && (r.round || 1) === round
    ).length;
    const requiredCount = Math.max(5, qardHasan.shuraRequiredSignatures || 5);
    if (decision === 'approve') {
      setModal({
        mode: 'confirm',
        tone: 'emerald',
        title: t('shuraApproveTitle', { id: appId }),
        description: t('shuraApproveDesc', {
          name: qardHasan.borrowerName,
          count: signedCount + 1,
          total: requiredCount,
        }),
        details: [
          { label: t('borrower'), value: `${qardHasan.borrowerName} (${qardHasan.borrowerCode})` },
          { label: t('requestedAmount'), value: formatMoney(qardHasan.amount, ccy) },
          {
            label: t('shuraSignaturesLabel'),
            value: t('shuraSignaturesProgress', { count: signedCount, total: requiredCount }),
          },
          { label: t('purpose'), value: qardHasan.purpose },
        ],
        inputLabel: t('shuraOptionalNoteLabel'),
        inputPlaceholder: t('shuraOptionalNotePlaceholder'),
        inputRequired: false,
        confirmLabel: t('shuraConfirmSignBtn'),
        run: async (note) => {
          await api.shuraReviewQardHasan(qardHasan.id, {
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
        description: t('shuraDeclineDesc', { name: qardHasan.borrowerName }),
        details: [
          { label: t('borrower'), value: `${qardHasan.borrowerName} (${qardHasan.borrowerCode})` },
          { label: t('requestedAmount'), value: formatMoney(qardHasan.amount, ccy) },
          { label: t('purpose'), value: qardHasan.purpose },
        ],
        inputLabel: t('shuraDeclineReasonLabel'),
        inputPlaceholder: t('shuraDeclineReasonPlaceholder'),
        inputRequired: true,
        inputMultiline: true,
        confirmLabel: t('shuraConfirmDeclineBtn'),
        run: async (reason) => {
          await api.shuraReviewQardHasan(qardHasan.id, {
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

  async function handleUpdateQardHasanPriority(
    qardHasan: QardHasanRequest,
    urgencyLevel: 'normal' | 'high' | 'emergency'
  ) {
    if (priorityUpdatingId === qardHasan.id) return;
    const appId = qardHasan.applicationId || qardHasan.id;
    setPriorityUpdatingId(qardHasan.id);
    try {
      await api.updateQardHasanPriority(qardHasan.id, { urgencyLevel });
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

  function confirmDisbursement(qardHasan: QardHasanRequest) {
    const appId = qardHasan.applicationId || qardHasan.id;
    const insufficient = qardHasan.amount > availableLiquidity;
    setModal({
      mode: 'confirm',
      tone: insufficient ? 'amber' : 'emerald',
      title: t('disburseTitle', { id: appId }),
      description: insufficient
        ? t('disburseWarnDesc', {
            amount: formatMoney(qardHasan.amount, ccy),
            balance: formatMoney(availableLiquidity, ccy),
          })
        : t('disburseOkDesc', { amount: formatMoney(qardHasan.amount, ccy) }),
      details: [
        { label: t('borrower'), value: `${qardHasan.borrowerName} (${qardHasan.borrowerCode})` },
        { label: t('disbursementAmount'), value: formatMoney(qardHasan.amount, ccy) },
        { label: t('currentFundBalance'), value: formatMoney(availableLiquidity, ccy) },
        {
          label: t('payoutDestination'),
          value: qardHasan.decryptedSensitiveNotes
            ? `${qardHasan.decryptedSensitiveNotes.channel.toUpperCase()} · ${qardHasan.decryptedSensitiveNotes.provider} (${qardHasan.decryptedSensitiveNotes.disbursementAccount})`
            : t('encryptedPayoutFallback'),
        },
      ],
      inputLabel: t('disburseTxLabel'),
      inputPlaceholder: t('disburseTxPlaceholder'),
      inputRequired: false,
      confirmLabel: t('confirmDisburseBtn'),
      run: async (txNo) => {
        await api.disburseQardHasan(qardHasan.id, txNo ? { transactionNumber: txNo } : undefined);
        setModal(null);
        await onRefresh();
        toast.success(
          t('qardHasanDisbursedTitle'),
          t('qardHasanDisbursedDesc', {
            amount: formatMoney(qardHasan.amount, ccy),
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
        const res = await api.accountsPriorityDeferQardHasans();
        setModal(null);
        await onRefresh();
        toast.warning(
          t('batchDeferredTitle'),
          t('batchDeferredDesc', { count: res.deferredQardHasans.length })
        );
      },
    });
  }

  function confirmReactivateDeferred(qardHasan: QardHasanRequest) {
    const appId = qardHasan.applicationId || qardHasan.id;
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('reactivateDeferredTitle', { id: appId }),
      description: t('reactivateDeferredDesc', { name: qardHasan.borrowerName }),
      confirmLabel: t('reactivateDeferredBtn'),
      run: async () => {
        await api.accountsDecisionQardHasan(qardHasan.id, { action: 'reactivate_deferred' });
        setModal(null);
        await onRefresh();
        toast.success(
          t('qardHasanReactivatedToastTitle'),
          t('qardHasanReactivatedToastDesc', { id: appId })
        );
      },
    });
  }

  function confirmReturnQardHasansToShura(targetQardHasans: QardHasanRequest[]) {
    if (targetQardHasans.length === 0) return;
    const targetDemand = Math.round(
      targetQardHasans.reduce((sum, l) => sum + l.amount, 0) * 100
    ) / 100;
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('returnToShuraTitle'),
      description: t('returnToShuraDesc', {
        count: targetQardHasans.length,
        demand: formatMoney(targetDemand, ccy),
        goal: formatMoney(thisMonthCollectionGoal, ccy),
      }),
      inputLabel: t('returnToShuraInputLabel'),
      inputPlaceholder: t('returnToShuraPlaceholder'),
      inputRequired: false,
      inputMultiline: true,
      confirmLabel: t('returnToShuraConfirmBtn'),
      run: async (note) => {
        const res = await api.accountsReturnQardHasansToShura({
          qardHasanIds: targetQardHasans.map((l) => l.id),
          note: note?.trim() || undefined,
        });
        setModal(null);
        await onRefresh();
        toast.warning(
          t('returnToShuraSuccessTitle'),
          t('returnToShuraSuccessDesc', { count: res.returnedQardHasans.length })
        );
      },
    });
  }

  function confirmShuraPriorityAction(
    qardHasan: QardHasanRequest,
    action: 'waitlist_next_month' | 'mark_central_cheque'
  ) {
    const appId = qardHasan.applicationId || qardHasan.id;
    const isWaitlist = action === 'waitlist_next_month';
    setModal({
      mode: 'confirm',
      tone: isWaitlist ? 'amber' : 'emerald',
      title: isWaitlist
        ? t('waitlistNextMonthTitle', { id: appId })
        : t('markChequeTitle', { id: appId }),
      description: isWaitlist
        ? t('waitlistNextMonthDesc', {
            name: qardHasan.borrowerName,
            amount: formatMoney(qardHasan.amount, ccy),
          })
        : t('markChequeDesc', {
            name: qardHasan.borrowerName,
            amount: formatMoney(qardHasan.amount, ccy),
          }),
      inputLabel: isWaitlist ? t('waitlistNoteLabel') : t('markChequeNoteLabel'),
      inputPlaceholder: isWaitlist
        ? t('waitlistNotePlaceholder')
        : t('markChequeNotePlaceholder'),
      inputRequired: false,
      inputMultiline: true,
      confirmLabel: isWaitlist ? t('waitlistNextMonthBtn') : t('markCentralChequeBtn'),
      run: async (note) => {
        await api.shuraPriorityActionQardHasan(qardHasan.id, {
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

  function openChequeEntryModal(qardHasan: QardHasanRequest) {
    setChequeModalQardHasan(qardHasan);
    setChequeNumber('');
    setChequeBankName(qardHasan.decryptedSensitiveNotes?.provider || '');
    setChequeDate('');
    setChequeNotes('');
  }

  async function handleSubmitChequeDisbursement() {
    if (!chequeModalQardHasan) return;
    const cleanCheque = chequeNumber.trim();
    if (cleanCheque.length < 3) {
      toast.error(t('chequeNumberRequired'));
      return;
    }
    setChequeBusy(true);
    try {
      const appId = chequeModalQardHasan.applicationId || chequeModalQardHasan.id;
      await api.bankChequeDisburseQardHasan(chequeModalQardHasan.id, {
        chequeNumber: cleanCheque,
        bankName: chequeBankName.trim() || undefined,
        chequeDate: chequeDate.trim() || undefined,
        notes: chequeNotes.trim() || undefined,
      });
      setChequeModalQardHasan(null);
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
    qardHasan: QardHasanRequest,
    installmentNumber: number,
    decision: 'approve' | 'reject',
    submission?: InstallmentSubmissionEntry
  ) {
    const appId = qardHasan.applicationId || qardHasan.id;
    const inst = qardHasan.installments.find((i) => i.installmentNumber === installmentNumber);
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
          { label: t('borrower'), value: `${qardHasan.borrowerName} (${qardHasan.borrowerCode})` },
          { label: t('installmentAmount'), value: formatMoney(amountValue, ccy) },
          { label: t('provider'), value: providerLabel },
          { label: t('txNumber'), value: txNo },
        ],
        confirmLabel: t('acceptRestoreBtn'),
        run: async () => {
          await api.verifyInstallmentRepayment(
            qardHasan.id,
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
          { label: t('borrower'), value: `${qardHasan.borrowerName} (${qardHasan.borrowerCode})` },
          { label: t('txNumber'), value: txNo },
        ],
        inputLabel: t('mandatoryNoteLabel'),
        inputPlaceholder: t('denyInstPlaceholder'),
        inputRequired: true,
        inputMultiline: true,
        confirmLabel: t('denySendNoteBtn'),
        run: async (note) => {
          await api.verifyInstallmentRepayment(
            qardHasan.id,
            installmentNumber,
            'reject',
            note,
            submission?.id
          );
          setModal(null);
          await onRefresh();
          toast.warning(
            t('instDeniedTitle'),
            t('instDeniedDesc', { name: qardHasan.borrowerName, num: installmentNumber })
          );
        },
      });
    }
  }

  function confirmRevealBallot(
    type: 'qardHasan' | 'poll' | 'project',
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
        if (type === 'qardHasan') {
          await api.revealQardHasanVote(id);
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
    if (!p2pPayerUserId || !p2pTargetQardHasanId) {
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
      const savingMonthsPayload = isConsolidatedSaving
        ? {
            consolidated: true,
            billingMonths: selectableSavingMonths.map((m) => m.billingMonth),
          }
        : {
            billingMonth: selectedSavingMonthItem?.billingMonth || undefined,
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
          targetQardHasanId: p2pTargetQardHasanId,
          savingAmount: plannedSavingAmount,
          ...(isConsolidatedSaving
            ? {
                savingConsolidated: true,
                billingMonths: savingMonthsPayload.billingMonths,
              }
            : {
                billingMonth: savingMonthsPayload.billingMonth,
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
      } else if (p2pMode === 'saving') {
        await api.createP2pAssignment({
          paymentType: 'saving',
          payerUserId: p2pPayerUserId,
          targetQardHasanId: p2pTargetQardHasanId,
          assignedAmount: plannedSavingAmount,
          ...savingMonthsPayload,
          relevantMonth: p2pRelevantMonth,
          note: noteTrimmed,
        });
      } else {
        await api.createP2pAssignment({
          paymentType: 'installment',
          payerUserId: p2pPayerUserId,
          targetQardHasanId: p2pTargetQardHasanId,
          assignedAmount: plannedKistiAmount,
          ...kistiInstsPayload,
          relevantMonth: p2pRelevantMonth,
          note: noteTrimmed,
        });
      }
      setP2pNote('');
      setP2pSavingAmountMode('full');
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
        setP2pTargetQardHasanId(item.targetQardHasanId);
        setP2pPayerUserId('');
        setP2pBillingMonth(ALL_DUE_OPTION);
        setP2pInstallmentNumber(ALL_DUE_OPTION);
        setP2pSavingAmountMode('full');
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

  const otherQardHasanApplications = useMemo(() => {
    const eligibleIds = new Set(eligibleP2pTargets.map((target) => target.qardHasanId));
    return qardHasans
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
  }, [qardHasans, eligibleP2pTargets]);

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
      id: 'savings',
      label: t('tabs.savings'),
      count: pendingSavings.length,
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
        returnableToShuraQardHasans.length > 0 && (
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
              onClick={() => confirmReturnQardHasansToShura(returnableToShuraQardHasans)}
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
                  savings: formatMoney(treasury?.thisMonthSavingCollected ?? 0, ccy),
                  kisti: formatMoney(treasury?.thisMonthHasanInstallmentCollected ?? 0, ccy),
                })}
              </p>
            </div>
            {returnableToShuraQardHasans.length > 0 && collectionGoalOverage > 0 && (
              <button
                type="button"
                disabled={modalBusy}
                onClick={() => confirmReturnQardHasansToShura(returnableToShuraQardHasans)}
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
                {t('goalShuraAcceptedLabel', { count: shuraAcceptedThisMonthQardHasans.length })}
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
              <span>{t('chequeSectionTitle', { count: chequePendingQardHasans.length })}</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {t('chequeSectionSubtitle')}
            </p>
          </div>

          {chequePendingQardHasans.length === 0 ? (
            <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-center text-slate-500 dark:text-slate-400">
              {t('chequeSectionEmpty')}
            </div>
          ) : (
            <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              {chequePendingQardHasans.map((qardHasan) => {
                const isSelf = qardHasan.borrowerId === user.id;
                const chequeMeta = qardHasan.centralChequeDisbursement;
                return (
                  <div
                    key={`cheque-pending-${qardHasan.id}`}
                    className="px-4 py-3.5 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 text-xs min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                        <span className="font-mono">{qardHasan.applicationId || qardHasan.id}</span>
                        <span>·</span>
                        <span>{qardHasan.borrowerName}</span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          ({qardHasan.borrowerCode})
                        </span>
                        <span>·</span>
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">
                          {formatMoney(qardHasan.amount, ccy)}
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
                          onClick={() => openChequeEntryModal(qardHasan)}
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

          {chequeDisbursedQardHasans.length > 0 && (
            <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('chequeHistoryHeading', { count: chequeDisbursedQardHasans.length })}
              </h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {chequeDisbursedQardHasans.map((qardHasan) => {
                  const meta = qardHasan.centralChequeDisbursement!;
                  return (
                    <div
                      key={`cheque-done-${qardHasan.id}`}
                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                          <span className="font-mono">{qardHasan.applicationId || qardHasan.id}</span>
                          <span>·</span>
                          <span>{qardHasan.borrowerName}</span>
                          <span>·</span>
                          <span className="font-mono text-emerald-700 dark:text-emerald-400">
                            {formatMoney(qardHasan.amount, ccy)}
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
                      <StatusText status={qardHasan.status} />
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
      {activeTab === 'savings' && (
        <motion.section
          key="tab-savings"
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -3 }}
          transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
          className="border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold tracking-tight text-slate-900 dark:text-white">
                {t('pendingSavingHeading', { count: pendingSavings.length })}
              </h3>
            </div>
            <div className="relative w-full sm:w-64">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={savingSearch}
                onChange={(e) => setSavingSearch(e.target.value)}
                placeholder={t('searchSavingPlaceholder')}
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
          ) : filteredPendingSavings.length === 0 ? (
            <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-center text-slate-500 dark:text-slate-400">
              {pendingSavings.length === 0
                ? t('allSavingProcessed')
                : t('noSavingMatch')}
            </div>
          ) : (
            <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              {filteredPendingSavings.map((c) => {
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
                            onClick={() => confirmSavingDecision(c, 'approved')}
                            className="min-h-[44px] sm:min-h-0 justify-center px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 shadow-sm shadow-emerald-600/20 hover:shadow-md transition-all duration-150 active:scale-[0.98]"
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('approve')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmSavingDecision(c, 'rejected')}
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
                {t('centralSavingHistoryHeading', {
                  count: filteredProcessedCentralSavings.length,
                })}
              </h4>
              {filteredProcessedCentralSavings.length === 0 ? (
                <div className="p-5 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-center text-slate-500 dark:text-slate-400">
                  {t('centralSavingHistoryEmpty')}
                </div>
              ) : (
                <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredProcessedCentralSavings.map((c) => {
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
                <span>{t('shuraQueueHeading', { count: shuraPendingQardHasans.length })}</span>
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {t('shuraFiveSignaturesHint')}
              </p>
            </div>

            {shuraPendingQardHasans.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                {t('shuraQueueEmpty')}
              </div>
            ) : (
              <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {shuraPendingQardHasans.map((qardHasan) => {
                  const round = qardHasan.shuraReviewRound || 1;
                  const approvals = (qardHasan.shuraReviews || []).filter(
                    (r) => r.decision === 'approve' && (r.round || 1) === round
                  );
                  const votesCastCount = qardHasan.shuraVotesCount ?? approvals.length;
                  const requiredCount = Math.max(5, qardHasan.shuraRequiredSignatures || 5);
                  const alreadySigned =
                    Boolean(qardHasan.hasCurrentUserShuraReviewed) ||
                    (qardHasan.shuraReviews || []).some(
                      (r) => (r.isSelf || r.memberId === user.id) && (r.round || 1) === round
                    );
                  const isSelfBorrower = qardHasan.borrowerId === user.id && user.role !== 'admin';
                  const urgency = qardHasan.urgencyLevel || 'normal';
                  return (
                    <div
                      key={qardHasan.id}
                      className="px-4 py-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-amber-50/25 dark:bg-amber-950/10"
                    >
                      <div className="space-y-1.5 text-xs min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">
                            {qardHasan.applicationId || qardHasan.id}
                          </span>
                          <StatusText status={qardHasan.status} />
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
                              onClick={() => onViewMemberProfile(qardHasan.borrowerId)}
                              className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                            >
                              {qardHasan.borrowerName}
                            </button>
                          ) : (
                            qardHasan.borrowerName
                          )}{' '}
                          ({qardHasan.borrowerCode}) ·{' '}
                          <span className="font-mono">{formatMoney(qardHasan.amount, ccy)}</span>{' '}
                          {t('monthsInline', { months: qardHasan.installmentMonths })}
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{qardHasan.purpose}</p>
                        {qardHasan.appealNote && (
                          <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-100/70 dark:bg-amber-950/45 border border-amber-200/80 dark:border-amber-800/60 rounded-lg px-2.5 py-1.5 leading-relaxed">
                            <strong className="font-semibold">Appeal Note (Round {round}):</strong>{' '}
                            “{qardHasan.appealNote}”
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
                              disabled={priorityUpdatingId === qardHasan.id}
                              value={urgency}
                              onChange={(e) =>
                                void handleUpdateQardHasanPriority(
                                  qardHasan,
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
                          onClick={() => setDossierQardHasan(qardHasan)}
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
                                onClick={() => confirmShuraReview(qardHasan, 'approve')}
                                className="min-h-[40px] sm:min-h-0 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 shadow-sm shadow-emerald-600/20 transition-colors"
                              >
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('shuraSignApproveBtn')}</span>
                              </button>
                              <button
                                type="button"
                                disabled={modalBusy}
                                onClick={() => confirmShuraReview(qardHasan, 'decline')}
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
                {t('stage1Heading', { count: pendingReviewQardHasans.length })}
              </h3>
            </div>

            {pendingReviewQardHasans.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                {t('stage1Empty')}
              </div>
            ) : (
              <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {pendingReviewQardHasans.map((qardHasan) => (
                  <div
                    key={qardHasan.id}
                    className="px-4 py-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          {qardHasan.applicationId || qardHasan.id}
                        </span>
                        <StatusText status={qardHasan.status} />
                      </div>
                      <div className="font-semibold text-slate-900 dark:text-white text-sm">
                        {onViewMemberProfile ? (
                          <button
                            type="button"
                            onClick={() => onViewMemberProfile(qardHasan.borrowerId)}
                            className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {qardHasan.borrowerName}
                          </button>
                        ) : (
                          qardHasan.borrowerName
                        )}{' '}
                        ({qardHasan.borrowerCode}) ·{' '}
                        <span className="font-mono">{formatMoney(qardHasan.amount, ccy)}</span>{' '}
                        {t('monthsInline', { months: qardHasan.installmentMonths })}
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{qardHasan.purpose}</p>
                      {qardHasan.decryptedSensitiveNotes && (
                        <div className="font-mono text-slate-500 dark:text-slate-400">
                          {t('payoutPrefix', {
                            details: `${qardHasan.decryptedSensitiveNotes.channel.toUpperCase()} · ${qardHasan.decryptedSensitiveNotes.provider} · ${qardHasan.decryptedSensitiveNotes.disbursementAccount}`,
                          })}
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
                      {user.role === 'admin' || qardHasan.borrowerId !== user.id ? (
                        <>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmInitiateQardHasanVote(qardHasan)}
                            className="min-h-[44px] sm:min-h-0 justify-center px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
                          >
                            <Vote className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('initiateVote')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmDeclineQardHasanReview(qardHasan)}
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
                {t('stage2Heading', { count: votingQardHasans.length })}
              </h3>
            </div>

            {votingQardHasans.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                {t('stage2Empty')}
              </div>
            ) : (
              <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {votingQardHasans.map((qardHasan) => (
                  <div
                    key={qardHasan.id}
                    className="px-4 py-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="text-xs space-y-1">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {qardHasan.applicationId || qardHasan.id} ·{' '}
                        {onViewMemberProfile ? (
                          <button
                            type="button"
                            onClick={() => onViewMemberProfile(qardHasan.borrowerId)}
                            className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {qardHasan.borrowerName}
                          </button>
                        ) : (
                          qardHasan.borrowerName
                        )}{' '}
                        ({qardHasan.borrowerCode}) ·{' '}
                        <span className="font-mono">{formatMoney(qardHasan.amount, ccy)}</span>
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono">
                        {t('pollOngoingQardHasanCount', {
                          cast: qardHasan.totalVotesCast ?? qardHasan.votes.length,
                          eligible: qardHasan.totalEligibleVoters,
                        })}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() =>
                        confirmRevealBallot(
                          'qardHasan',
                          qardHasan.id,
                          t('qardHasanBallotTitle', {
                            id: qardHasan.applicationId || qardHasan.id,
                            name: qardHasan.borrowerName,
                          }),
                          qardHasan.totalVotesCast ?? qardHasan.votes.length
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
          {isShuraMember && returnedToShuraQardHasans.length > 0 && (
            <section className="amanah-card-amber border border-amber-300/90 dark:border-amber-700/70 backdrop-blur-xl ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)]">
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{t('returnedByAccountsHeading', { count: returnedToShuraQardHasans.length })}</span>
                </h3>
                <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                  {t('returnedByAccountsDesc')}
                </p>
              </div>
              <div className="-mx-4 sm:-mx-5 border-t border-amber-200/70 dark:border-amber-800/60 divide-y divide-amber-200/60 dark:divide-amber-800/50">
                {returnedToShuraQardHasans.map((qardHasan) => {
                  const isSelf = qardHasan.borrowerId === user.id;
                  return (
                    <div
                      key={`returned-shura-${qardHasan.id}`}
                      className="px-4 py-3.5 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-1.5">
                          <span className="font-mono">{qardHasan.applicationId || qardHasan.id}</span>
                          <span>·</span>
                          <span>{qardHasan.borrowerName} ({qardHasan.borrowerCode})</span>
                          <span>·</span>
                          <span className="font-mono text-emerald-700 dark:text-emerald-400">
                            {formatMoney(qardHasan.amount, ccy)}
                          </span>
                        </div>
                        {qardHasan.shuraPriorityReview?.reason && (
                          <div className="text-amber-900 dark:text-amber-200">
                            {qardHasan.shuraPriorityReview.reason}
                          </div>
                        )}
                      </div>
                      {!isSelf && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmShuraPriorityAction(qardHasan, 'waitlist_next_month')}
                            className="min-h-[40px] sm:min-h-0 px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {t('waitlistNextMonthBtn')}
                          </button>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmShuraPriorityAction(qardHasan, 'mark_central_cheque')}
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
                {t('stage3Heading', { count: pendingDisbursementQardHasans.length })}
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
                      savings: formatMoney(treasury.fundSources.monthlySavingsAvailable, ccy),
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

            {pendingDisbursementQardHasans.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                {t('stage3Empty')}
              </div>
            ) : (
              <div className="-mx-4 sm:-mx-5 border-t border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {pendingDisbursementQardHasans.map((qardHasan) => {
                  const shortLiquidity = qardHasan.amount > availableLiquidity;
                  const isDeferred = qardHasan.status === 'deferred_next_month';
                  const urgency = qardHasan.urgencyLevel || 'normal';
                  const canAdjustPriority =
                    (isShuraMember || user.role === 'admin') &&
                    (user.role === 'admin' || qardHasan.borrowerId !== user.id);
                  return (
                    <div
                      key={qardHasan.id}
                      className="px-4 py-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-emerald-50/30 dark:bg-emerald-950/10"
                    >
                      <div className="space-y-1 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900 dark:text-white">
                            {qardHasan.applicationId || qardHasan.id}
                          </span>
                          <StatusText status={qardHasan.status} />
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
                                month: qardHasan.deferredToMonth
                                  ? formatBillingMonth(qardHasan.deferredToMonth)
                                  : t('nextMonthFallback'),
                              })}
                            </span>
                          )}
                          {qardHasan.shuraPriorityReview && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold">
                              <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                              <span>{t('returnedToShuraBadge')}</span>
                            </span>
                          )}
                          {qardHasan.centralChequeDisbursement?.status === 'pending_bank_entry' && (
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
                              onClick={() => onViewMemberProfile(qardHasan.borrowerId)}
                              className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                            >
                              {qardHasan.borrowerName}
                            </button>
                          ) : (
                            qardHasan.borrowerName
                          )}{' '}
                          ({qardHasan.borrowerCode}) ·{' '}
                          <span className="font-mono tabular-nums">{formatMoney(qardHasan.amount, ccy)}</span>
                        </div>
                        {qardHasan.decryptedSensitiveNotes && (
                          <div className="font-mono text-slate-600 dark:text-slate-400">
                            {t('payoutPrefix', {
                              details: `${qardHasan.decryptedSensitiveNotes.channel.toUpperCase()} · ${qardHasan.decryptedSensitiveNotes.provider} · ${qardHasan.decryptedSensitiveNotes.disbursementAccount}`,
                            })}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
                      {isShuraMember && !isDeferred && qardHasan.borrowerId !== user.id && (
                        <>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmShuraPriorityAction(qardHasan, 'waitlist_next_month')}
                            className="min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 text-xs font-medium cursor-pointer disabled:opacity-50"
                          >
                            {t('waitlistNextMonthBtn')}
                          </button>
                          {qardHasan.centralChequeDisbursement?.status !== 'pending_bank_entry' && (
                            <button
                              type="button"
                              disabled={modalBusy}
                              onClick={() => confirmShuraPriorityAction(qardHasan, 'mark_central_cheque')}
                              className="min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-xl border border-teal-300 dark:border-teal-700 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 hover:bg-teal-100 text-xs font-medium cursor-pointer disabled:opacity-50"
                            >
                              {t('markCentralChequeBtn')}
                            </button>
                          )}
                        </>
                      )}
                      {canActAsAccountsCommittee &&
                        !isDeferred &&
                        qardHasan.centralChequeDisbursement?.status !== 'pending_bank_entry' && (
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() => confirmReturnQardHasansToShura([qardHasan])}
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
                            disabled={priorityUpdatingId === qardHasan.id}
                            value={urgency}
                            onChange={(e) =>
                              void handleUpdateQardHasanPriority(
                                qardHasan,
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
                      ) : user.role !== 'admin' && qardHasan.borrowerId === user.id ? (
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-400 px-2.5 py-1.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 shrink-0">
                          {t('selfSubmittedPayoutNote')}
                        </span>
                      ) : isDeferred ? (
                        <button
                          type="button"
                          disabled={modalBusy}
                          onClick={() => confirmReactivateDeferred(qardHasan)}
                          className="min-h-[44px] sm:min-h-0 w-full lg:w-auto justify-center px-4 py-2 rounded-xl border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                        >
                          <span>{t('reactivateDeferredBtn')}</span>
                        </button>
                      ) : (
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0 w-full lg:w-auto">
                          {qardHasan.accountsDecision?.settlementChannel !== 'central_account' && (
                            <button
                              type="button"
                              disabled={modalBusy}
                              onClick={() => {
                                hasUserSelectedTabRef.current = true;
                                setP2pTargetQardHasanId(qardHasan.id);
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
                            onClick={() => confirmDisbursement(qardHasan)}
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
            otherQardHasanApplications={otherQardHasanApplications}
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
              if (firstOpen) setP2pTargetQardHasanId(firstOpen.qardHasanId);
              setP2pBillingMonth(ALL_DUE_OPTION);
              setP2pInstallmentNumber(ALL_DUE_OPTION);
              setP2pSavingAmountMode('full');
              setP2pKistiAmountMode('full');
              setAssignModalOpen(true);
            }}
            onAssignForQardHasan={(qardHasanId) => {
              setMultiAssignQardHasanId(qardHasanId);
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
                      <option value="saving">{t('p2pTypeSaving')}</option>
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
                                  item.paymentType === 'saving'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-teal-700 dark:text-teal-400'
                                }`}
                              >
                                {item.paymentType === 'saving'
                                  ? t('p2pTypeSaving')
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
                              <span>{item.targetApplicationId || item.targetQardHasanId}</span>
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
                      {t('p2pTargetQardHasanLabel')}
                    </label>
                    <select
                      required
                      value={p2pTargetQardHasanId}
                      onChange={(e) => setP2pTargetQardHasanId(e.target.value)}
                      className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-sky-500/35"
                    >
                      <option value="">{t('p2pSelectTargetPlaceholder')}</option>
                      {eligibleP2pTargets.map((target) => {
                        const rem = target.remainingAssignableAmount ?? target.remainingToFund;
                        return (
                          <option key={target.qardHasanId} value={target.qardHasanId} disabled={rem <= 0}>
                            {target.borrowerName} ({target.borrowerCode}) · {target.applicationId || target.qardHasanId} ·{' '}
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

                {selectedTargetQardHasan && (
                  <div className="p-2.5 rounded-xl bg-slate-50/90 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 text-xs space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-2">
                      <span>
                        {selectedTargetQardHasan.borrowerName} ({selectedTargetQardHasan.borrowerCode}) ·{' '}
                        <span className="font-mono text-sky-700 dark:text-sky-400">
                          {selectedTargetQardHasan.applicationId || selectedTargetQardHasan.qardHasanId}
                        </span>
                      </span>
                      <span className="font-mono text-emerald-700 dark:text-emerald-400">
                        {formatMoney(selectedTargetRemainingAssignable, ccy)} /{' '}
                        {formatMoney(selectedTargetQardHasan.amount, ccy)}
                      </span>
                    </div>
                    <div className="font-mono text-slate-600 dark:text-slate-400">
                      {selectedTargetQardHasan.payoutChannel.toUpperCase()} · {selectedTargetQardHasan.provider} ·{' '}
                      {selectedTargetQardHasan.disbursementAccount || selectedTargetQardHasan.accountMasked}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-400 pt-0.5">
                      <span>
                        {t('p2pTargetSettledLabel')}: {formatMoney(selectedTargetQardHasan.p2pFundedAmount, ccy)}
                      </span>
                      {(selectedTargetQardHasan.p2pInFlightSubmittedAmount ?? 0) > 0 && (
                        <span className="text-sky-700 dark:text-sky-400">
                          {t('p2pTargetSubmittedLabel')}:{' '}
                          {formatMoney(selectedTargetQardHasan.p2pInFlightSubmittedAmount ?? 0, ccy)}
                        </span>
                      )}
                      {(selectedTargetQardHasan.p2pOpenAssignedAmount ?? 0) > 0 && (
                        <span className="text-amber-700 dark:text-amber-300">
                          {t('p2pTargetOpenAssignedLabel')}:{' '}
                          {formatMoney(selectedTargetQardHasan.p2pOpenAssignedAmount ?? 0, ccy)}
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
                      setP2pSavingAmountMode('full');
                      setP2pKistiAmountMode('full');
                    }}
                    className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-sky-500/35"
                  >
                    <option value="">{t('p2pSelectPayerPlaceholder')}</option>
                    {payerDuesList.length > 0
                      ? payerDuesList
                          .filter((m) => m.memberId !== selectedTargetQardHasan?.borrowerId)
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
                                {memberDues.hasActiveQardHasan ? ` · ${t('p2pActiveBorrowerTag')}` : ''}
                              </option>
                            );
                          })
                      : activeMemberOptions
                          .filter(
                            (m) =>
                              m.id !== selectedTargetQardHasan?.borrowerId &&
                              m.role !== 'admin'
                          )
                          .map((member) => {
                            const hasActiveQardHasan = qardHasans.some(
                              (l) => l.borrowerId === member.id && l.status === 'active'
                            );
                            return (
                              <option key={member.id} value={member.id}>
                                {member.name} ({member.memberCode})
                                {hasActiveQardHasan ? ` · ${t('p2pActiveBorrowerTag')}` : ''}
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
                          <span>{t('p2pTypeSaving')}</span>
                          <span className="font-mono">
                            {formatMoney(selectedPayerDues.availableSavingAssignableDue, ccy)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5 font-mono">
                          <div className="flex justify-between gap-2">
                            <span>{t('p2pMonthTargetShort')}:</span>
                            <span>{formatMoney(selectedPayerDues.currentMonthSavingTarget, ccy)}</span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span>{t('p2pUnpaidMonthsCountShort')}:</span>
                            <span>{selectedPayerDues.unpaidSavingMonths.length}</span>
                          </div>
                          {selectedPayerDues.openAssignedSavingAmount > 0 && (
                            <div className="flex justify-between gap-2 text-amber-700 dark:text-amber-300">
                              <span>{t('p2pAlreadyAssignedShort')}:</span>
                              <span>
                                -{formatMoney(selectedPayerDues.openAssignedSavingAmount, ccy)}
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
                        {selectedPayerDues.hasActiveQardHasan ? (
                          <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5 font-mono">
                            <div className="flex justify-between gap-2">
                              <span>{selectedPayerDues.activeQardHasanApplicationId || selectedPayerDues.activeQardHasanId}:</span>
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
                            {t('p2pNoActiveQardHasanBadge')}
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
                                → {c.recipientName} ({c.targetApplicationId || c.targetQardHasanId}) ·{' '}
                                {c.paymentType === 'saving'
                                  ? c.billingMonths && c.billingMonths.length > 1
                                    ? c.billingMonths.map((bm) => formatBillingMonth(bm)).join(', ')
                                    : c.billingMonth
                                      ? formatBillingMonth(c.billingMonth)
                                      : t('p2pTypeSaving')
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
                      disabled={Boolean(selectedPayerDues && !canPayerPaySaving)}
                      onClick={() => setP2pMode('saving')}
                      className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        p2pMode === 'saving'
                          ? 'border-emerald-600 bg-emerald-600 text-white shadow-xs'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-emerald-400'
                      }`}
                    >
                      {t('p2pModeSavingOnly')}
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
                {includeSavingInForm && (
                  <div className="p-3 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/35 dark:bg-emerald-950/15 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                        {t('p2pSavingSectionTitle')}
                      </span>
                      <div className="inline-flex rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white/90 dark:bg-slate-950 p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            setP2pSavingAmountMode('full');
                            if (selectableSavingMonths.length > 1 && selectedPayerDues) {
                              setP2pBillingMonth(ALL_DUE_OPTION);
                              setP2pSavingAmount(
                                String(selectedPayerDues.availableSavingAssignableDue)
                              );
                            } else {
                              setP2pSavingAmount(String(savingScopeMaxAmount));
                            }
                          }}
                          className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                            p2pSavingAmountMode === 'full'
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {t('p2pFullDueToggle')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setP2pSavingAmountMode('partial');
                            if (
                              savingScopeMaxAmount > 0 &&
                              (!Number(p2pSavingAmount) ||
                                Number(p2pSavingAmount) >= savingScopeMaxAmount)
                            ) {
                              const suggested =
                                selectedTargetQardHasan &&
                                selectedTargetRemainingAssignable > 0 &&
                                selectedTargetRemainingAssignable < savingScopeMaxAmount
                                  ? selectedTargetRemainingAssignable
                                  : Math.max(1, Math.round(savingScopeMaxAmount / 2));
                              setP2pSavingAmount(String(suggested));
                            }
                          }}
                          className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                            p2pSavingAmountMode === 'partial'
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
                        {selectableSavingMonths.length > 0 ? (
                          <select
                            disabled={
                              p2pSavingAmountMode === 'full' &&
                              selectableSavingMonths.length > 1
                            }
                            value={
                              isConsolidatedSaving ||
                              (p2pSavingAmountMode === 'full' &&
                                selectableSavingMonths.length > 1)
                                ? ALL_DUE_OPTION
                                : selectedSavingMonthItem?.billingMonth || ''
                            }
                            onChange={(e) => {
                              const bm = e.target.value;
                              setP2pBillingMonth(bm);
                              if (p2pSavingAmountMode === 'full') {
                                if (bm === ALL_DUE_OPTION && selectedPayerDues) {
                                  setP2pSavingAmount(
                                    String(selectedPayerDues.availableSavingAssignableDue)
                                  );
                                } else {
                                  const matched = selectableSavingMonths.find(
                                    (m) => m.billingMonth === bm
                                  );
                                  if (matched) {
                                    setP2pSavingAmount(String(matched.remainingAssignableAmount));
                                  }
                                }
                              }
                            }}
                            className="w-full min-h-[40px] sm:min-h-0 px-2.5 py-1.5 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:bg-slate-100/80 disabled:dark:bg-slate-900/70 disabled:text-slate-700 disabled:dark:text-slate-300 disabled:cursor-not-allowed"
                          >
                            {selectableSavingMonths.length > 1 && selectedPayerDues && (
                              <option value={ALL_DUE_OPTION}>
                                {t('p2pAllUnpaidMonthsOption', {
                                  count: selectableSavingMonths.length,
                                  amount: formatMoney(
                                    selectedPayerDues.availableSavingAssignableDue,
                                    ccy
                                  ),
                                })}
                              </option>
                            )}
                            {selectableSavingMonths.map((m) => (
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
                          {savingScopeMaxAmount > 0 && (
                            <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                              {t('p2pMaxCapShort', {
                                amount: formatMoney(savingScopeMaxAmount, ccy),
                              })}
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          min={1}
                          max={savingScopeMaxAmount || undefined}
                          step="any"
                          readOnly={p2pSavingAmountMode === 'full'}
                          value={
                            p2pSavingAmountMode === 'full'
                              ? String(savingScopeMaxAmount || '')
                              : p2pSavingAmount
                          }
                          onChange={(e) => {
                            setP2pSavingAmountMode('partial');
                            setP2pSavingAmount(e.target.value);
                          }}
                          className={`w-full min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 ${
                            p2pSavingAmountMode === 'full'
                              ? 'bg-slate-100/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-300'
                              : 'bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/35'
                          }`}
                        />
                      </div>
                    </div>

                    {isConsolidatedSaving && (
                      <div className="text-[11px] text-emerald-800 dark:text-emerald-300 font-medium space-y-0.5">
                        <div>
                          {t('p2pConsolidatedMonthsHint', {
                            months: selectableSavingMonths
                              .map((m) => formatBillingMonth(m.billingMonth))
                              .join(', '),
                          })}
                        </div>
                        {p2pSavingAmountMode === 'full' && (
                          <div className="text-slate-600 dark:text-slate-400 font-normal">
                            {t('p2pSingleOrderFullDueHint')}
                          </div>
                        )}
                      </div>
                    )}

                    {selectedTargetQardHasan &&
                      selectedTargetRemainingAssignable > 0 &&
                      selectedTargetRemainingAssignable < savingScopeMaxAmount &&
                      plannedSavingAmount > selectedTargetRemainingAssignable && (
                        <button
                          type="button"
                          onClick={() => {
                            setP2pSavingAmountMode('partial');
                            setP2pSavingAmount(String(selectedTargetRemainingAssignable));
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
                                selectedTargetQardHasan &&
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
                            {selectedPayerDues?.hasActiveQardHasan
                              ? t('p2pNoDueKistiNowHint')
                              : t('p2pPayerNoActiveQardHasanHint')}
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

                    {selectedTargetQardHasan &&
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
                    !p2pTargetQardHasanId ||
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
              {pendingInstallments.map(({ qardHasan, inst, submission }) => {
                const key = `${qardHasan.id}#${inst.installmentNumber}#${submission?.id || 'main'}`;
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
                            onClick={() => onViewMemberProfile(qardHasan.borrowerId)}
                            className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {qardHasan.borrowerName}
                          </button>
                        ) : (
                          <span>{qardHasan.borrowerName}</span>
                        )}{' '}
                        <span>({qardHasan.borrowerCode})</span> ·{' '}
                        <span>
                          {t('installmentRowLabel', {
                            id: qardHasan.applicationId || qardHasan.id,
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
                      ) : user.role === 'admin' || canVerifyOwnAsSmsReceiver || qardHasan.borrowerId !== user.id ? (
                        <>
                          <button
                            type="button"
                            disabled={modalBusy}
                            onClick={() =>
                              confirmInstallmentDecision(
                                qardHasan,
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
                                qardHasan,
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
                  {processedCentralInstallments.map(({ qardHasan, inst, submission }) => {
                    const key = `hist-${qardHasan.id}#${inst.installmentNumber}#${submission?.id || 'main'}`;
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
                            <span>{qardHasan.borrowerName}</span>
                            <span className="font-mono text-slate-500 dark:text-slate-400">
                              ({qardHasan.borrowerCode})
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
                {votingQardHasans.map((qardHasan) => (
                  <div
                    key={qardHasan.id}
                    className="px-4 py-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="text-xs space-y-1">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {t('qardHasanBallotPrefix', {
                          name: qardHasan.borrowerName,
                          id: qardHasan.applicationId || qardHasan.id,
                        })}{' '}
                        ·{' '}
                        <span className="font-mono">{formatMoney(qardHasan.amount, ccy)}</span>
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono">
                        {t('ballotsCastSecret', { cast: qardHasan.totalVotesCast ?? qardHasan.votes.length })}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={modalBusy}
                      onClick={() =>
                        confirmRevealBallot(
                          'qardHasan',
                          qardHasan.id,
                          t('qardHasanBallotTitle', {
                            id: qardHasan.applicationId || qardHasan.id,
                            name: qardHasan.borrowerName,
                          }),
                          qardHasan.totalVotesCast ?? qardHasan.votes.length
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
      {activeTab === 'savings' && (
        <CollectionGoalChart
          savings={savings}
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
        open={Boolean(chequeModalQardHasan)}
        mode="confirm"
        tone="emerald"
        title={
          chequeModalQardHasan
            ? t('chequeModalTitle', {
                id: chequeModalQardHasan.applicationId || chequeModalQardHasan.id,
              })
            : ''
        }
        description={
          chequeModalQardHasan
            ? t('chequeModalDesc', {
                name: chequeModalQardHasan.borrowerName,
                amount: formatMoney(chequeModalQardHasan.amount, ccy),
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
          if (!chequeBusy) setChequeModalQardHasan(null);
        }}
      />

      <SignedQardHasanDossierModal
        open={Boolean(dossierQardHasan)}
        qardHasan={dossierQardHasan}
        fundName={config?.fundName}
        onClose={() => setDossierQardHasan(null)}
      />

      <MultiMemberP2pAssignModal
        open={Boolean(multiAssignQardHasanId)}
        targetQardHasan={
          multiAssignQardHasanId
            ? eligibleP2pTargets.find((item) => item.qardHasanId === multiAssignQardHasanId) || null
            : null
        }
        payerDuesList={payerDuesList}
        loadingDues={p2pPayerDuesQuery.isPending}
        relevantMonth={p2pRelevantMonth}
        ccy={ccy}
        onClose={() => setMultiAssignQardHasanId(null)}
        onAssigned={async (summary) => {
          setMultiAssignQardHasanId(null);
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
