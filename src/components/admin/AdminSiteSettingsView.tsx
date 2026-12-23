'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import { queryKeys } from '../../lib/queryKeys.ts';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileArchive,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Landmark,
  Lock,
  Mail,
  RefreshCw,
  RotateCcw,
  Send,
  Server,
  Settings,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  Vote,
} from 'lucide-react';
import {
  getTotalCommitteeSeats,
  MAX_COMMITTEE_SEAT_LIMIT,
  MIN_COMMITTEE_SEAT_LIMIT,
  resolveCommitteeSeatLimits,
  type CentralAccountConfig,
  type DashboardOverview,
  type DashboardSectionId,
  type FundConfig,
  type HalalProject,
  type QardHasanRequest,
  type MonthlySavingRateEntry,
  type PublicUser,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { subscribeRealtimeEvents } from '../../utils/realtimeClient.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';
import {
  computeSavingRateReviewStatus,
  isValidYearMonth,
  normalizeSavingScheduleEntries,
  resolveSavingReviewIntervalMonths,
  resolveMonthlySavingTarget,
  shiftYearMonth,
} from '../../utils/contributionSchedule.ts';
import {
  formatBillingMonth,
  formatDateTime,
  formatMoney,
  formatShortDate,
  getDhakaCurrentYearMonth,
} from '../../utils/format.ts';
import type { WorkspaceSessionInfo } from '../../utils/googleWorkspace.ts';
import {
  areCentralAccountsEqual,
  formatCentralAccountSummary,
  isCentralAccountConfigured,
  sanitizeCentralAccountConfig,
} from '../../utils/centralAccount.ts';
import {
  DEFAULT_PROJECT_START_DATE,
  isValidIsoDateYmd,
  resolveProjectStartDate,
} from '../../utils/projectDates.ts';
import { ActionModal, type ActionModalDetailItem } from '../forms/ActionModal.tsx';
import { AdminEmailQueueView } from './AdminEmailQueueView.tsx';
import { AdminEmailTemplatesEditor } from './AdminEmailTemplatesEditor.tsx';
import { AdminFaqManager } from './AdminFaqManager.tsx';
import { DateInput } from '../forms/DateInput.tsx';
import { GoogleSheetSyncCard } from './GoogleSheetSyncCard.tsx';
import { HalalProjectsView } from '../loans/HalalProjectsView.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

export type SettingsTabId = 'policy' | 'charter' | 'faqs' | 'email' | 'integrations' | 'ventures';

interface AdminSiteSettingsViewProps {
  overview: DashboardOverview | null;
  config: FundConfig | null;
  user: PublicUser;
  qardHasans?: QardHasanRequest[];
  projects: HalalProject[];
  loading: boolean;
  workspace: WorkspaceSessionInfo;
  connectingGoogle: boolean;
  onConnectGoogle: () => Promise<void>;
  onDisconnectGoogle: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onNavigateSection?: (section: DashboardSectionId) => void;
  requestedTab?: { tab: SettingsTabId; focus?: 'monthly-savings'; key: number } | null;
}

type SettingsModalState =
  | {
      mode: 'confirm';
      tone: 'emerald' | 'amber' | 'red';
      title: string;
      description: string;
      details?: ActionModalDetailItem[];
      confirmLabel: string;
      run: () => Promise<void>;
    }
  | {
      mode: 'notice';
      tone: 'emerald' | 'amber' | 'red';
      title: string;
      description: string;
      details?: ActionModalDetailItem[];
    };

export function AdminSiteSettingsView({
  overview,
  config,
  user,
  projects,
  loading,
  workspace,
  connectingGoogle,
  onConnectGoogle,
  onDisconnectGoogle,
  onRefresh,
  onNavigateSection,
  requestedTab,
}: AdminSiteSettingsViewProps) {
  const t = useTranslations('Admin.siteSettings');
  const tCommon = useTranslations('Common');
  const toast = useToast();
  const isAdmin = user.role === 'admin';
  const ccy = config?.currency || 'BDT';

  const [activeTab, setActiveTab] = useState<SettingsTabId>('policy');
  const [activePolicyAnchor, setActivePolicyAnchor] = useState<
    'identity' | 'savings' | 'lending' | 'central'
  >('identity');
  const identityGroupRef = useRef<HTMLDivElement | null>(null);
  const monthlyGroupRef = useRef<HTMLDivElement | null>(null);
  const lendingGroupRef = useRef<HTMLDivElement | null>(null);
  const centralGroupRef = useRef<HTMLDivElement | null>(null);
  const monthlyRateInputRef = useRef<HTMLInputElement | null>(null);

  const scrollToPolicyAnchor = useCallback(
    (anchor: 'identity' | 'savings' | 'lending' | 'central') => {
      setActivePolicyAnchor(anchor);
      setActiveTab('policy');
      const refMap = {
        identity: identityGroupRef,
        savings: monthlyGroupRef,
        lending: lendingGroupRef,
        central: centralGroupRef,
      };
      window.setTimeout(() => {
        refMap[anchor].current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
    },
    []
  );

  useEffect(() => {
    if (requestedTab?.tab) {
      setActiveTab(requestedTab.tab === 'faqs' ? 'charter' : requestedTab.tab);
      if (requestedTab.tab === 'policy' && requestedTab.focus === 'monthly-savings') {
        setActivePolicyAnchor('savings');
        const timer = window.setTimeout(() => {
          monthlyGroupRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          monthlyRateInputRef.current?.focus();
        }, 120);
        return () => window.clearTimeout(timer);
      }
    }
    return undefined;
  }, [requestedTab]);

  // Policy form fields
  const [fundName, setFundName] = useState(
    config?.fundName || t('defaultFundName')
  );
  const [currency, setCurrency] = useState<FundConfig['currency']>(config?.currency || 'BDT');
  const [projectStartDate, setProjectStartDate] = useState(
    config?.projectStartDate || DEFAULT_PROJECT_START_DATE
  );
  const [maturityDate, setMaturityDate] = useState(config?.maturityDate || '2031-12-31');
  const [membershipIntakeDeadline, setMembershipIntakeDeadline] = useState(
    config?.membershipIntakeDeadline || '2027-07-31'
  );
  const currentMonthYm = useMemo(() => getDhakaCurrentYearMonth().monthKey, []);
  const nextMonthYm = useMemo(() => shiftYearMonth(currentMonthYm, 1), [currentMonthYm]);
  const [monthlySavingAmount, setMonthlySavingAmount] = useState(
    String(config?.monthlySavingAmount ?? 3000)
  );
  const [monthlySavingEffectiveMonth, setMonthlySavingEffectiveMonth] = useState(
    () => getDhakaCurrentYearMonth().monthKey
  );
  const [monthlySavingSchedule, setMonthlySavingSchedule] = useState<
    MonthlySavingRateEntry[]
  >(() => normalizeSavingScheduleEntries(config?.monthlySavingSchedule));
  const [savingReviewIntervalMonths, setSavingReviewIntervalMonths] = useState(
    String(resolveSavingReviewIntervalMonths(config))
  );
  const [reviewDecisionMode, setReviewDecisionMode] = useState<'kept' | 'changed'>('kept');
  const [reviewDraftAmount, setReviewDraftAmount] = useState(
    String(config?.monthlySavingAmount ?? 3000)
  );
  const [reviewDraftEffectiveMonth, setReviewDraftEffectiveMonth] = useState(
    () => getDhakaCurrentYearMonth().monthKey
  );
  const [reviewDraftNote, setReviewDraftNote] = useState('');
  const [reviewNotifyMembers, setReviewNotifyMembers] = useState(true);
  const [maxQardHasanAmount, setMaxQardHasanAmount] = useState(String(config?.maxQardHasanAmount ?? 50000));
  const [maxInstallmentMonths, setMaxInstallmentMonths] = useState(
    String(config?.maxInstallmentMonths ?? 10)
  );
  const [qardHasanSavingsCapPct, setQardHasanSavingsCapPct] = useState(
    String(config?.qardHasanSavingsCapPct ?? 75)
  );
  const [maxMembersCap, setMaxMembersCap] = useState(String(config?.maxMembersCap ?? 20));
  const [monthlyDueDay, setMonthlyDueDay] = useState(String(config?.monthlyDueDay ?? 10));
  const [registrationFeeAmount, setRegistrationFeeAmount] = useState(
    String(config?.registrationFeeAmount ?? 200)
  );
  const [voteThresholdNumerator, setVoteThresholdNumerator] = useState(
    String(config?.voteThresholdNumerator ?? 3)
  );
  const [voteThresholdDenominator, setVoteThresholdDenominator] = useState(
    String(config?.voteThresholdDenominator ?? 4)
  );
  const initialSeatLimits = resolveCommitteeSeatLimits(config);
  const [shuraSeats, setShuraSeats] = useState(String(initialSeatLimits.shura));
  const [accountsSeats, setAccountsSeats] = useState(String(initialSeatLimits.accounts));
  const [bankHolderSeats, setBankHolderSeats] = useState(String(initialSeatLimits.bank_holders));
  const [monthlyReportAutoEmail, setMonthlyReportAutoEmail] = useState<boolean>(
    config?.monthlyReportAutoEmail ?? true
  );
  const [halalThesis, setHalalThesis] = useState(config?.halalInvestmentThesis || '');
  const [centralAccountDraft, setCentralAccountDraft] = useState<CentralAccountConfig>(() => ({
    channel: config?.centralAccount?.channel || 'bank',
    bankOrProvider: config?.centralAccount?.bankOrProvider || '',
    accountName: config?.centralAccount?.accountName || '',
    accountNumber: config?.centralAccount?.accountNumber || '',
    branch: config?.centralAccount?.branch || '',
    routingNumber: config?.centralAccount?.routingNumber || '',
    instructions: config?.centralAccount?.instructions || '',
  }));

  // Charter & Compliance state
  const [constitutionTitle, setConstitutionTitle] = useState(() => t('defaultConstitutionTitle'));
  const [constitutionBusy, setConstitutionBusy] = useState(false);
  const [showConstitutionPreview, setShowConstitutionPreview] = useState(false);
  const constitutionFileInputRef = useRef<HTMLInputElement>(null);
  const [rewritingThesis, setRewritingThesis] = useState(false);
  const [reportMonth, setReportMonth] = useState(() => getDhakaCurrentYearMonth().monthKey);

  const queryClient = useQueryClient();

  // System Health Diagnostics (TanStack Query CSR)
  const systemStatusQuery = useQuery({
    queryKey: queryKeys.admin.systemStatus(),
    queryFn: () => api.getAdminSystemStatus(),
    enabled: isAdmin,
    staleTime: 30_000,
  });
  const systemStatus = systemStatusQuery.data ?? null;
  const loadingStatus = systemStatusQuery.isFetching;

  const [syncingMedia, setSyncingMedia] = useState(false);
  const [modal, setModal] = useState<SettingsModalState | null>(null);
  const [modalBusy, setModalBusy] = useState(false);

  const tRef = useRef(t);
  tRef.current = t;

  const syncFormFromConfig = useCallback((cfg: FundConfig) => {
    const activeYm = getDhakaCurrentYearMonth().monthKey;
    const resolvedCurrentRate = resolveMonthlySavingTarget(cfg, activeYm);
    setFundName(cfg.fundName || tRef.current('defaultFundName'));
    setCurrency(cfg.currency);
    setProjectStartDate(resolveProjectStartDate(cfg));
    setMaturityDate(cfg.maturityDate);
    setMembershipIntakeDeadline(cfg.membershipIntakeDeadline || '2027-07-31');
    setMonthlySavingAmount(String(resolvedCurrentRate));
    setMonthlySavingEffectiveMonth(activeYm);
    setMonthlySavingSchedule(normalizeSavingScheduleEntries(cfg.monthlySavingSchedule));
    setSavingReviewIntervalMonths(String(resolveSavingReviewIntervalMonths(cfg)));
    setReviewDraftAmount(String(resolvedCurrentRate));
    setReviewDraftEffectiveMonth(activeYm);
    setMaxQardHasanAmount(String(cfg.maxQardHasanAmount));
    setMaxInstallmentMonths(String(cfg.maxInstallmentMonths));
    setQardHasanSavingsCapPct(String(cfg.qardHasanSavingsCapPct ?? 75));
    setMaxMembersCap(String(cfg.maxMembersCap ?? 20));
    setMonthlyDueDay(String(cfg.monthlyDueDay ?? 10));
    setRegistrationFeeAmount(String(cfg.registrationFeeAmount ?? 200));
    setVoteThresholdNumerator(String(cfg.voteThresholdNumerator ?? 3));
    setVoteThresholdDenominator(String(cfg.voteThresholdDenominator ?? 4));
    const nextSeatLimits = resolveCommitteeSeatLimits(cfg);
    setShuraSeats(String(nextSeatLimits.shura));
    setAccountsSeats(String(nextSeatLimits.accounts));
    setBankHolderSeats(String(nextSeatLimits.bank_holders));
    setMonthlyReportAutoEmail(cfg.monthlyReportAutoEmail ?? true);
    setHalalThesis(cfg.halalInvestmentThesis);
    setCentralAccountDraft({
      channel: cfg.centralAccount?.channel || 'bank',
      bankOrProvider: cfg.centralAccount?.bankOrProvider || '',
      accountName: cfg.centralAccount?.accountName || '',
      accountNumber: cfg.centralAccount?.accountNumber || '',
      branch: cfg.centralAccount?.branch || '',
      routingNumber: cfg.centralAccount?.routingNumber || '',
      instructions: cfg.centralAccount?.instructions || '',
    });
  }, []);

  useEffect(() => {
    if (config) {
      syncFormFromConfig(config);
    }
  }, [config, syncFormFromConfig]);

  const fetchSystemStatus = useCallback(async () => {
    if (!isAdmin) return;
    await systemStatusQuery.refetch();
  }, [isAdmin, systemStatusQuery]);

  const handleSyncMedia = useCallback(async () => {
    if (!isAdmin || syncingMedia) return;
    setSyncingMedia(true);
    try {
      const report = await api.syncImageKitMedia({ purgeOrphans: false });
      await Promise.all([systemStatusQuery.refetch(), onRefresh()]);
      const details: ActionModalDetailItem[] = [
        { label: t('mediaSyncDetailStatus'), value: report.imageKitStatus.toUpperCase() },
        {
          label: t('mediaSyncDetailRefs'),
          value: t('mediaSyncDetailRefsValue', {
            total: report.totalReferences,
            imagekit: report.imagekitReferences,
            local: report.localVaultReferences,
            imgbb: report.imgbbReferences,
          }),
        },
        { label: t('mediaSyncDetailMigrated'), value: String(report.migratedLocalCount) },
        { label: t('mediaSyncDetailPhotoDrift'), value: String(report.repairedPhotoDriftCount) },
        { label: t('mediaSyncDetailRemoteFiles'), value: String(report.imagekitFilesCount) },
        { label: t('mediaSyncDetailOrphans'), value: String(report.orphanedFilesCount) },
      ];
      if (report.missingLocalCount > 0) {
        details.push({
          label: t('mediaSyncDetailMissingLocal'),
          value: String(report.missingLocalCount),
        });
      }

      if (report.orphanedFilesCount > 0 && report.imageKitStatus === 'connected') {
        setModal({
          mode: 'confirm',
          tone: 'amber',
          title: t('mediaSyncReportTitle'),
          description: t('mediaSyncOrphansConfirmDesc', { orphans: report.orphanedFilesCount }),
          details,
          confirmLabel: t('mediaSyncPurgeOrphansBtn', { count: report.orphanedFilesCount }),
          run: async () => {
            const purgeReport = await api.syncImageKitMedia({ purgeOrphans: true });
            await Promise.all([systemStatusQuery.refetch(), onRefresh()]);
            toast.success(t('mediaSyncToastSuccess'));
            setModal({
              mode: 'notice',
              tone: 'emerald',
              title: t('mediaSyncReportTitle'),
              description: t('mediaSyncReportDesc'),
              details: [
                { label: t('mediaSyncDetailStatus'), value: purgeReport.imageKitStatus.toUpperCase() },
                {
                  label: t('mediaSyncDetailRefs'),
                  value: t('mediaSyncDetailRefsValue', {
                    total: purgeReport.totalReferences,
                    imagekit: purgeReport.imagekitReferences,
                    local: purgeReport.localVaultReferences,
                    imgbb: purgeReport.imgbbReferences,
                  }),
                },
                { label: t('mediaSyncDetailMigrated'), value: String(purgeReport.migratedLocalCount) },
                { label: t('mediaSyncDetailPhotoDrift'), value: String(purgeReport.repairedPhotoDriftCount) },
                { label: t('mediaSyncDetailRemoteFiles'), value: String(purgeReport.imagekitFilesCount) },
                { label: t('mediaSyncDetailPurged'), value: String(purgeReport.purgedOrphansCount) },
                { label: t('mediaSyncDetailOrphans'), value: String(purgeReport.orphanedFilesCount) },
              ],
            });
          },
        });
      } else {
        toast.success(t('mediaSyncToastSuccess'));
        setModal({
          mode: 'notice',
          tone: report.imageKitStatus === 'connected' ? 'emerald' : 'amber',
          title: t('mediaSyncReportTitle'),
          description: report.imageKitError || t('mediaSyncReportDesc'),
          details,
        });
      }
    } catch (err) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('actionFailed'),
        description: err instanceof Error ? err.message : t('unexpectedError'),
      });
    } finally {
      setSyncingMedia(false);
    }
  }, [isAdmin, onRefresh, syncingMedia, systemStatusQuery, t, toast]);

  useEffect(() => {
    if (!isAdmin) return;
    const handleSync = () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.systemStatus() });
    };
    window.addEventListener('jiran:refresh', handleSync);
    const unsubscribe = subscribeRealtimeEvents({
      'config:updated': handleSync,
      'members:updated': handleSync,
    });
    return () => {
      window.removeEventListener('jiran:refresh', handleSync);
      unsubscribe();
    };
  }, [isAdmin, queryClient]);

  const savedScheduleNormalized = useMemo(
    () => normalizeSavingScheduleEntries(config?.monthlySavingSchedule),
    [config?.monthlySavingSchedule]
  );

  const isDirty = useMemo(() => {
    if (!config) return false;
    const savedActiveRate = resolveMonthlySavingTarget(config, currentMonthYm);
    const scheduleChanged =
      JSON.stringify(monthlySavingSchedule) !== JSON.stringify(savedScheduleNormalized);
    return (
      fundName.trim() !== (config.fundName || '').trim() ||
      currency !== config.currency ||
      projectStartDate !== resolveProjectStartDate(config) ||
      maturityDate !== config.maturityDate ||
      membershipIntakeDeadline !== (config.membershipIntakeDeadline || '2027-07-31') ||
      Number(monthlySavingAmount) !== savedActiveRate ||
      scheduleChanged ||
      Number(savingReviewIntervalMonths) !== resolveSavingReviewIntervalMonths(config) ||
      Number(maxQardHasanAmount) !== config.maxQardHasanAmount ||
      Number(maxInstallmentMonths) !== config.maxInstallmentMonths ||
      Number(qardHasanSavingsCapPct) !== (config.qardHasanSavingsCapPct ?? 75) ||
      Number(maxMembersCap) !== (config.maxMembersCap ?? 20) ||
      Number(monthlyDueDay) !== (config.monthlyDueDay ?? 10) ||
      Number(registrationFeeAmount) !== (config.registrationFeeAmount ?? 200) ||
      Number(voteThresholdNumerator) !== (config.voteThresholdNumerator ?? 3) ||
      Number(voteThresholdDenominator) !== (config.voteThresholdDenominator ?? 4) ||
      (() => {
        const savedLimits = resolveCommitteeSeatLimits(config);
        return (
          Number(shuraSeats) !== savedLimits.shura ||
          Number(accountsSeats) !== savedLimits.accounts ||
          Number(bankHolderSeats) !== savedLimits.bank_holders
        );
      })() ||
      monthlyReportAutoEmail !== (config.monthlyReportAutoEmail ?? true) ||
      halalThesis.trim() !== (config.halalInvestmentThesis || '').trim() ||
      !areCentralAccountsEqual(centralAccountDraft, config.centralAccount)
    );
  }, [
    config,
    currentMonthYm,
    fundName,
    currency,
    projectStartDate,
    maturityDate,
    membershipIntakeDeadline,
    monthlySavingAmount,
    monthlySavingSchedule,
    savedScheduleNormalized,
    savingReviewIntervalMonths,
    maxQardHasanAmount,
    maxInstallmentMonths,
    qardHasanSavingsCapPct,
    maxMembersCap,
    monthlyDueDay,
    registrationFeeAmount,
    voteThresholdNumerator,
    voteThresholdDenominator,
    shuraSeats,
    accountsSeats,
    bankHolderSeats,
    monthlyReportAutoEmail,
    halalThesis,
    centralAccountDraft,
  ]);

  const activeMembersCount =
    overview?.treasury.activeMembersCount ?? systemStatus?.totals.activeMembers ?? 0;
  const previewQuorumNum = Math.max(1, Math.min(10, Math.floor(Number(voteThresholdNumerator) || 3)));
  const previewQuorumDen = Math.max(
    previewQuorumNum,
    Math.min(10, Math.floor(Number(voteThresholdDenominator) || 4))
  );
  const previewRequiredVotes =
    activeMembersCount > 0
      ? Math.max(1, Math.ceil((activeMembersCount * previewQuorumNum) / previewQuorumDen))
      : 1;
  const previewShuraSeats = Math.max(
    MIN_COMMITTEE_SEAT_LIMIT,
    Math.min(MAX_COMMITTEE_SEAT_LIMIT, Math.floor(Number(shuraSeats) || 5))
  );
  const previewAccountsSeats = Math.max(
    MIN_COMMITTEE_SEAT_LIMIT,
    Math.min(MAX_COMMITTEE_SEAT_LIMIT, Math.floor(Number(accountsSeats) || 4))
  );
  const previewBankHolderSeats = Math.max(
    MIN_COMMITTEE_SEAT_LIMIT,
    Math.min(MAX_COMMITTEE_SEAT_LIMIT, Math.floor(Number(bankHolderSeats) || 3))
  );
  const previewTotalCommitteeSeats = getTotalCommitteeSeats({
    shura: previewShuraSeats,
    accounts: previewAccountsSeats,
    bank_holders: previewBankHolderSeats,
  });

  async function runConfirmedModal() {
    if (!modal || modal.mode !== 'confirm') return;
    setModalBusy(true);
    try {
      await modal.run();
    } catch (err) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('actionFailed'),
        description: err instanceof Error ? err.message : t('unexpectedError'),
      });
    } finally {
      setModalBusy(false);
    }
  }

  function handleSavePolicy(e: FormEvent) {
    e.preventDefault();
    const quorumNum = Math.floor(Number(voteThresholdNumerator));
    const quorumDen = Math.floor(Number(voteThresholdDenominator));

    if (
      !Number.isInteger(quorumNum) ||
      !Number.isInteger(quorumDen) ||
      quorumNum < 1 ||
      quorumDen < 1 ||
      quorumNum > quorumDen ||
      quorumDen > 10
    ) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('invalidQuorumTitle'),
        description: t('invalidQuorumDesc'),
      });
      return;
    }

    const nextShuraSeats = Number(shuraSeats);
    const nextAccountsSeats = Number(accountsSeats);
    const nextBankHolderSeats = Number(bankHolderSeats);
    const isValidSeat = (val: number) =>
      Number.isInteger(val) &&
      val >= MIN_COMMITTEE_SEAT_LIMIT &&
      val <= MAX_COMMITTEE_SEAT_LIMIT;
    if (
      !isValidSeat(nextShuraSeats) ||
      !isValidSeat(nextAccountsSeats) ||
      !isValidSeat(nextBankHolderSeats)
    ) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('invalidCommitteeSeatsTitle'),
        description: t('invalidCommitteeSeatsDesc'),
      });
      return;
    }

    if (!isValidIsoDateYmd(projectStartDate) || !isValidIsoDateYmd(maturityDate) || projectStartDate > maturityDate) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('invalidProjectStartTitle'),
        description: t('invalidProjectStartDesc'),
      });
      return;
    }

    const nextMonthlyNum = Number(monthlySavingAmount);
    if (!Number.isFinite(nextMonthlyNum) || nextMonthlyNum < 100) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('invalidMonthlyRateTitle'),
        description: t('invalidMonthlyRateDesc'),
      });
      return;
    }

    const reviewIntervalNum = Math.floor(Number(savingReviewIntervalMonths));
    if (!Number.isInteger(reviewIntervalNum) || reviewIntervalNum < 1 || reviewIntervalNum > 24) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('invalidReviewIntervalTitle'),
        description: t('invalidReviewIntervalDesc'),
      });
      return;
    }

    const effectiveYmClean = isValidYearMonth(monthlySavingEffectiveMonth)
      ? monthlySavingEffectiveMonth.trim()
      : currentMonthYm;
    const savedRateAtCurrent = config
      ? resolveMonthlySavingTarget(config, currentMonthYm)
      : 3000;
    const rateWasEdited = nextMonthlyNum !== savedRateAtCurrent;

    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('confirmPolicyTitle'),
      description: t('confirmPolicyDesc'),
      details: [
        { label: t('detailCoopName'), value: fundName.trim() },
        {
          label: t('detailCurrencyTarget'),
          value: rateWasEdited
            ? `${monthlySavingAmount} ${currency} (${t('effectiveFromBadge', {
                month: formatBillingMonth(effectiveYmClean),
              })})`
            : `${monthlySavingAmount} ${currency}`,
        },
        ...(rateWasEdited
          ? [
              {
                label: t('detailHistoricalProtection'),
                value: t('historicalProtectionDetail', {
                  month: formatBillingMonth(effectiveYmClean),
                }),
              },
            ]
          : []),
        {
          label: t('detailMaxQardHasanCap'),
          value: t('maxQardHasanMonthsValue', {
            amount: maxQardHasanAmount,
            currency,
            months: maxInstallmentMonths,
          }),
        },
        {
          label: t('detailQuorumRule'),
          value: t('quorumMembersValue', {
            num: quorumNum,
            den: quorumDen,
            req: previewRequiredVotes,
            total: Math.max(1, activeMembersCount),
          }),
        },
        {
          label: t('detailCommitteeSeats'),
          value: t('committeeSeatsDetailValue', {
            shura: nextShuraSeats,
            accounts: nextAccountsSeats,
            bank: nextBankHolderSeats,
            total: nextShuraSeats + nextAccountsSeats + nextBankHolderSeats,
          }),
        },
        { label: t('detailProjectStartDate'), value: formatShortDate(projectStartDate) },
        {
          label: t('detailIntakeMaturity'),
          value: `${formatShortDate(membershipIntakeDeadline)} → ${formatShortDate(maturityDate)}`,
        },
        {
          label: t('detailMonthlyAutoEmail'),
          value: monthlyReportAutoEmail ? t('enabled') : t('disabled'),
        },
        {
          label: t('detailCentralAccount'),
          value:
            formatCentralAccountSummary(sanitizeCentralAccountConfig(centralAccountDraft)) ||
            t('centralAccountNotSetBadge'),
        },
      ],
      confirmLabel: t('confirmSavePolicyBtn'),
      run: async () => {
        const sanitizedCentral = sanitizeCentralAccountConfig(centralAccountDraft);
        await api.updateConfig({
          fundName,
          currency,
          projectStartDate,
          maturityDate,
          membershipIntakeDeadline,
          monthlySavingAmount: nextMonthlyNum,
          ...(rateWasEdited
            ? { monthlySavingEffectiveMonth: effectiveYmClean }
            : {}),
          monthlySavingSchedule,
          savingReviewIntervalMonths: reviewIntervalNum,
          maxQardHasanAmount: Number(maxQardHasanAmount),
          maxInstallmentMonths: Number(maxInstallmentMonths),
          qardHasanSavingsCapPct: Number(qardHasanSavingsCapPct),
          maxMembersCap: Number(maxMembersCap),
          committeeSeatLimits: {
            shura: nextShuraSeats,
            accounts: nextAccountsSeats,
            bank_holders: nextBankHolderSeats,
          },
          monthlyDueDay: Number(monthlyDueDay),
          registrationFeeAmount: Number(registrationFeeAmount),
          voteThresholdNumerator: quorumNum,
          voteThresholdDenominator: quorumDen,
          monthlyReportAutoEmail,
          halalInvestmentThesis: halalThesis,
          centralAccount: sanitizedCentral ?? null,
        });
        setModal(null);
        await Promise.all([onRefresh(), fetchSystemStatus()]);
        toast.success(
          t('policySavedTitle'),
          t('policySavedDesc', {
            name: fundName.trim(),
            num: quorumNum,
            den: quorumDen,
          })
        );
      },
    });
  }

  const rateReviewStatus = useMemo(
    () => computeSavingRateReviewStatus(config),
    [config]
  );

  function handleRecordRateReview() {
    const activeRate = rateReviewStatus.currentMonthlyRate;
    const effYmClean = isValidYearMonth(reviewDraftEffectiveMonth)
      ? reviewDraftEffectiveMonth.trim()
      : currentMonthYm;
    const targetCycleMonth = rateReviewStatus.activeCycleMonth;
    const cleanNote = reviewDraftNote.trim() || undefined;

    if (reviewDecisionMode === 'changed') {
      const nextAmt = Number(reviewDraftAmount);
      if (!Number.isFinite(nextAmt) || nextAmt < 100 || nextAmt > 10_000_000) {
        setModal({
          mode: 'notice',
          tone: 'red',
          title: t('invalidMonthlyRateTitle'),
          description: t('invalidMonthlyRateDesc'),
        });
        return;
      }
      const baselineAtEffective = config
        ? resolveMonthlySavingTarget(config, effYmClean)
        : activeRate;
      if (Math.round(nextAmt * 100) / 100 === baselineAtEffective) {
        setModal({
          mode: 'notice',
          tone: 'amber',
          title: t('rateReviewSameAmountTitle'),
          description: t('rateReviewSameAmountDesc'),
        });
        return;
      }

      setModal({
        mode: 'confirm',
        tone: 'emerald',
        title: t('rateReviewConfirmChangeTitle', {
          month: formatBillingMonth(targetCycleMonth),
        }),
        description: t('rateReviewConfirmChangeDesc', {
          from: formatMoney(activeRate, ccy),
          to: formatMoney(nextAmt, ccy),
          effectiveMonth: formatBillingMonth(effYmClean),
        }),
        details: [
          {
            label: t('rateReviewDetailCycle'),
            value: `${formatBillingMonth(rateReviewStatus.periodStartMonth)} – ${formatBillingMonth(rateReviewStatus.periodEndMonth)}`,
          },
          {
            label: t('rateReviewDetailDecision'),
            value: t('rateReviewOutcomeChangedValue', {
              from: formatMoney(activeRate, ccy),
              to: formatMoney(nextAmt, ccy),
            }),
          },
          {
            label: t('labelEffectiveFromMonth'),
            value: formatBillingMonth(effYmClean),
          },
          {
            label: t('detailHistoricalProtection'),
            value: t('historicalProtectionDetail', {
              month: formatBillingMonth(effYmClean),
            }),
          },
          {
            label: t('rateReviewDetailNotify'),
            value: reviewNotifyMembers ? t('enabled') : t('disabled'),
          },
        ],
        confirmLabel: t('rateReviewConfirmBtn'),
        run: async () => {
          await api.recordSavingRateReview({
            decision: 'changed',
            cycleMonth: targetCycleMonth,
            newAmount: nextAmt,
            effectiveFromMonth: effYmClean,
            note: cleanNote,
            notifyMembers: reviewNotifyMembers,
          });
          setReviewDraftNote('');
          setModal(null);
          await Promise.all([onRefresh(), fetchSystemStatus()]);
          toast.success(
            t('rateReviewRecordedTitle'),
            t('rateReviewRecordedChangedDesc', {
              month: formatBillingMonth(targetCycleMonth),
              amount: formatMoney(nextAmt, ccy),
              effectiveMonth: formatBillingMonth(effYmClean),
            })
          );
        },
      });
      return;
    }

    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('rateReviewConfirmKeepTitle', {
        month: formatBillingMonth(targetCycleMonth),
      }),
      description: t('rateReviewConfirmKeepDesc', {
        amount: formatMoney(activeRate, ccy),
      }),
      details: [
        {
          label: t('rateReviewDetailCycle'),
          value: `${formatBillingMonth(rateReviewStatus.periodStartMonth)} – ${formatBillingMonth(rateReviewStatus.periodEndMonth)}`,
        },
        {
          label: t('rateReviewDetailDecision'),
          value: t('rateReviewOutcomeKeptValue', {
            amount: formatMoney(activeRate, ccy),
          }),
        },
        {
          label: t('rateReviewDetailNext'),
          value: formatBillingMonth(
            shiftYearMonth(targetCycleMonth, rateReviewStatus.intervalMonths)
          ),
        },
        {
          label: t('rateReviewDetailNotify'),
          value: reviewNotifyMembers ? t('enabled') : t('disabled'),
        },
      ],
      confirmLabel: t('rateReviewConfirmBtn'),
      run: async () => {
        await api.recordSavingRateReview({
          decision: 'kept',
          cycleMonth: targetCycleMonth,
          note: cleanNote,
          notifyMembers: reviewNotifyMembers,
        });
        setReviewDraftNote('');
        setModal(null);
        await Promise.all([onRefresh(), fetchSystemStatus()]);
        toast.success(
          t('rateReviewRecordedTitle'),
          t('rateReviewRecordedKeptDesc', {
            month: formatBillingMonth(targetCycleMonth),
            amount: formatMoney(activeRate, ccy),
          })
        );
      },
    });
  }

  function downloadCsvReport(type: 'savings' | 'qardHasans' | 'members' | 'audit') {
    window.location.assign(api.getCsvReportExportUrl(type));
  }

  function handleDownloadMonthlyPdf() {
    window.location.assign(api.getMonthlyPdfDownloadUrl(reportMonth));
  }

  function handleConfirmEmailMonthlyPdf() {
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('confirmEmailPdfTitle', { month: reportMonth }),
      description: t('confirmEmailPdfDesc'),
      details: [
        { label: t('detailBillingMonth'), value: reportMonth },
        { label: t('detailActiveRecipients'), value: t('memberCount', { count: activeMembersCount }) },
        {
          label: t('detailSmtpStatus'),
          value: systemStatus?.smtp.configured
            ? t('smtpReady', { host: systemStatus.smtp.host || '' })
            : t('smtpNotConfigured'),
        },
      ],
      confirmLabel: t('confirmSendEmailPdfBtn'),
      run: async () => {
        const res = await api.emailMonthlyPdfSummary(reportMonth);
        await Promise.all([onRefresh(), fetchSystemStatus()]);
        setModal({
          mode: 'notice',
          tone: res.ok ? 'emerald' : res.skipped ? 'amber' : 'red',
          title: res.ok
            ? t('pdfDispatchedTitle')
            : res.skipped
              ? t('pdfSkippedTitle')
              : t('pdfPartialTitle'),
          description: res.ok
            ? t('pdfDispatchedDesc', {
                month: reportMonth,
                sent: res.sentCount,
                total: res.totalRecipients ?? res.totalMembers,
              })
            : res.reason ||
              t('pdfPartialDesc', {
                sent: res.sentCount,
                failed: res.failedCount,
              }),
        });
      },
    });
  }

  function handleConfirmSendReminders() {
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('confirmRemindersTitle', { month: reportMonth }),
      description: t('confirmRemindersDesc'),
      details: [
        { label: t('detailTargetMonth'), value: reportMonth },
        { label: t('detailDueDayRule'), value: t('dueDayRuleValue', { day: config?.monthlyDueDay ?? 10 }) },
      ],
      confirmLabel: t('confirmRemindersBtn'),
      run: async () => {
        const res = await api.sendReminders(reportMonth);
        setModal(null);
        await onRefresh();
        toast.success(
          t('remindersDoneTitle'),
          res.createdCount > 0
            ? t('remindersCreatedDesc', { count: res.createdCount, month: reportMonth })
            : t('remindersUpToDateDesc', { month: reportMonth })
        );
      },
    });
  }

  function handleConstitutionFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('invalidFileTypeTitle'),
        description: t('invalidFileTypeDesc'),
      });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('fileTooLargeTitle'),
        description: t('fileTooLargeDesc'),
      });
      return;
    }

    const sizeLabel =
      file.size >= 1024 * 1024
        ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
        : `${Math.max(1, Math.round(file.size / 1024))} KB`;

    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: config?.constitutionPdfUrl
        ? t('confirmReplaceConstitution')
        : t('confirmPublishConstitution'),
      description: t('confirmConstitutionDesc'),
      details: [
        { label: t('detailSelectedFile'), value: file.name },
        { label: t('detailFileSize'), value: sizeLabel },
        { label: t('detailSemanticTitle'), value: constitutionTitle.trim() || file.name },
      ],
      confirmLabel: t('confirmUploadPdfBtn'),
      run: async () => {
        setConstitutionBusy(true);
        try {
          const uploaded = await api.uploadConstitutionPdf(
            file,
            constitutionTitle.trim() || file.name
          );
          setModal(null);
          await Promise.all([
            onRefresh(),
            queryClient.invalidateQueries({ queryKey: queryKeys.public.constitution() }),
          ]);
          toast.success(
            t('constitutionPublishedTitle'),
            t('constitutionPublishedDesc', {
              name: uploaded.constitutionPdfName || '',
              provider: uploaded.provider,
            })
          );
        } finally {
          setConstitutionBusy(false);
        }
      },
    });
  }

  function confirmRemoveConstitutionPdf() {
    if (!config?.constitutionPdfUrl) return;
    setModal({
      mode: 'confirm',
      tone: 'red',
      title: t('confirmRemoveConstitutionTitle'),
      description: t('confirmRemoveConstitutionDesc'),
      details: [
        { label: t('detailCurrentFile'), value: config.constitutionPdfName || 'cooperative-constitution.pdf' },
      ],
      confirmLabel: t('confirmRemoveConstitutionBtn'),
      run: async () => {
        setConstitutionBusy(true);
        try {
          await api.removeConstitutionPdf();
          setShowConstitutionPreview(false);
          setModal(null);
          await Promise.all([
            onRefresh(),
            queryClient.invalidateQueries({ queryKey: queryKeys.public.constitution() }),
          ]);
          toast.warning(
            t('constitutionRemovedTitle'),
            t('constitutionRemovedDesc')
          );
        } finally {
          setConstitutionBusy(false);
        }
      },
    });
  }

  const queueAttentionCount =
    (systemStatus?.smtp.queueStats.pending ?? 0) +
    (systemStatus?.smtp.queueStats.retrying ?? 0) +
    (systemStatus?.smtp.queueStats.failed ?? 0);

  const tabs: Array<{
    id: SettingsTabId;
    label: string;
    Icon: typeof Settings;
    badge?: string | number;
    isUnsaved?: boolean;
  }> = [
    {
      id: 'policy',
      label: t('tabs.policy'),
      Icon: Settings,
      badge: isDirty ? t('unsavedBadge') : undefined,
      isUnsaved: isDirty,
    },
    { id: 'charter', label: t('tabs.charter'), Icon: FileText },
    {
      id: 'email',
      label: t('tabs.email'),
      Icon: Mail,
      badge: queueAttentionCount > 0 ? queueAttentionCount : undefined,
    },
    { id: 'integrations', label: t('tabs.integrations'), Icon: Server },
    {
      id: 'ventures',
      label: t('tabs.ventures'),
      Icon: Briefcase,
      badge: projects.length > 0 ? projects.length : undefined,
    },
  ];

  const policyAnchors = [
    { id: 'identity' as const, label: t('group1Title') },
    { id: 'savings' as const, label: t('group2Title') },
    { id: 'lending' as const, label: t('group3Title') },
    { id: 'central' as const, label: t('centralAccountGroupTitle') },
  ];

  const inputCls =
    'w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-600 dark:focus:border-emerald-500 focus:ring-2 focus:ring-emerald-600/20 transition-colors';
  const inputMonoCls = `${inputCls} font-mono tabular-nums`;
  const labelCls =
    'block text-[13px] font-medium text-slate-700 dark:text-slate-200 mb-1.5';
  const surfaceCardCls =
    'rounded-2xl border border-slate-200/85 dark:border-[#163948] bg-white dark:bg-[#02232d] shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-18px_rgba(15,23,42,0.16)] dark:shadow-[0_10px_28px_-16px_rgba(0,0,0,0.45)]';

  const parsedMonthlyPreview = Number(monthlySavingAmount);
  const parsedMaxQardHasanPreview = Number(maxQardHasanAmount);
  const snapshotMonthly =
    Number.isFinite(parsedMonthlyPreview) && parsedMonthlyPreview > 0
      ? formatMoney(parsedMonthlyPreview, currency)
      : '—';
  const snapshotMaxQardHasan =
    Number.isFinite(parsedMaxQardHasanPreview) && parsedMaxQardHasanPreview > 0
      ? formatMoney(parsedMaxQardHasanPreview, currency)
      : '—';

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className="space-y-6 pb-4"
    >
      {/* Clean Editorial Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-[#163948]">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
              {t('headerEyebrow')}
            </span>
            {config?.updatedAt && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span className="tabular-nums">
                  {t('updatedMeta', {
                    date: formatDateTime(config.updatedAt),
                    by: config.updatedBy,
                  })}
                </span>
              </>
            )}
          </div>
          <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white truncate">
            {config?.fundName || t('headingFallback')}
          </h2>
        </div>

        {onNavigateSection && (
          <div className="flex flex-nowrap sm:flex-wrap items-center gap-4 overflow-x-auto no-scrollbar max-w-full shrink-0 pb-0.5">
            <button
              type="button"
              onClick={() => onNavigateSection('committee-desk')}
              className="group inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ClipboardCheck className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors" aria-hidden="true" />
              <span>{t('navGovernanceDesk')}</span>
              <ArrowUpRight className="w-3 h-3 opacity-60" aria-hidden="true" />
            </button>
            <span aria-hidden="true" className="h-3.5 w-px bg-slate-200 dark:bg-[#163948] shrink-0" />
            <button
              type="button"
              onClick={() => onNavigateSection('site-activity')}
              className="group inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Activity className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors" aria-hidden="true" />
              <span>{t('navSiteActivity')}</span>
              <ArrowUpRight className="w-3 h-3 opacity-60" aria-hidden="true" />
            </button>
          </div>
        )}
      </header>

      {/* Mobile / Tablet Segmented Tab Bar */}
      <div className="lg:hidden flex flex-nowrap gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-[#01141C] border border-slate-200/80 dark:border-[#163948] overflow-x-auto no-scrollbar max-w-full">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`relative min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'text-emerald-800 dark:text-emerald-200'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="site-settings-mobile-tab"
                  transition={{ type: 'spring', bounce: 0.18, duration: 0.3 }}
                  className="absolute inset-0 rounded-lg bg-white dark:bg-[#02232d] ring-1 ring-slate-200/80 dark:ring-emerald-500/30 shadow-xs"
                />
              )}
              <tab.Icon className="w-3.5 h-3.5 relative z-10 shrink-0" aria-hidden="true" />
              <span className="relative z-10">{tab.label}</span>
              {tab.badge !== undefined && (
                <span
                  className={`relative z-10 text-[11px] font-mono tabular-nums ${
                    tab.isUnsaved
                      ? 'text-amber-600 dark:text-amber-400 font-semibold'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {tab.isUnsaved ? '•' : tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Desktop Split-Rail Console */}
      <div className="lg:grid lg:grid-cols-[232px_minmax(0,1fr)] lg:gap-8 items-start">
        {/* Sticky Left Navigation Rail (Desktop) */}
        <aside className="hidden lg:block sticky top-6 self-start">
          <nav aria-label={t('headerEyebrow')} className="space-y-1">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <div key={tab.id}>
                  <button
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`w-full relative px-3 py-2.5 rounded-xl text-[13px] font-medium inline-flex items-center justify-between gap-2 transition-colors cursor-pointer text-left ${
                      active
                        ? 'bg-emerald-50/90 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-[#02232d] hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <tab.Icon
                        className={`w-4 h-4 shrink-0 ${
                          active
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{tab.label}</span>
                    </span>
                    {tab.badge !== undefined && (
                      <span
                        className={`text-[11px] font-mono tabular-nums shrink-0 ${
                          tab.isUnsaved
                            ? 'text-amber-700 dark:text-amber-300 font-semibold'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {tab.isUnsaved ? t('unsavedBadge') : tab.badge}
                      </span>
                    )}
                  </button>

                  {tab.id === 'policy' && activeTab === 'policy' && (
                    <div className="mt-1 ml-5 pl-3 border-l border-slate-200 dark:border-[#163948] space-y-0.5 mb-2">
                      {policyAnchors.map((anchor) => {
                        const isCurrent = activePolicyAnchor === anchor.id;
                        return (
                          <button
                            key={anchor.id}
                            type="button"
                            onClick={() => scrollToPolicyAnchor(anchor.id)}
                            className={`w-full text-left px-2 py-1.5 rounded-lg text-xs transition-colors cursor-pointer truncate ${
                              isCurrent
                                ? 'text-emerald-700 dark:text-emerald-400 font-semibold bg-emerald-50/50 dark:bg-emerald-950/20'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            {anchor.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          {/* Compact Policy Snapshot in Rail */}
          {config && (
            <div className="mt-6 pt-5 border-t border-slate-200/80 dark:border-[#163948] px-3 space-y-2.5 text-xs">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {t('tabs.policy')}
              </div>
              <dl className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400 truncate">
                    {t('labelDueDay')}
                  </dt>
                  <dd className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                    {monthlyDueDay}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400 truncate">
                    {t('labelQuorumRatio')}
                  </dt>
                  <dd className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                    {previewQuorumNum}/{previewQuorumDen}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400 truncate">
                    {t('labelMaxMembers')}
                  </dt>
                  <dd className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                    {maxMembersCap}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-500 dark:text-slate-400 truncate">
                    {t('labelCommitteeSeatsShort')}
                  </dt>
                  <dd className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                    {previewShuraSeats}/{previewAccountsSeats}/{previewBankHolderSeats}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </aside>

        {/* Main Content Column */}
        <div className="min-w-0">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            >
              {/* TAB 1: POLICY & LIMITS */}
              {isAdmin && activeTab === 'policy' && (
                <div>
                  {loading && !config ? (
                    <div className={`${surfaceCardCls} p-5 sm:p-6`}>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {Array.from({ length: 9 }).map((_, idx) => (
                          <div key={idx} className="space-y-1.5">
                            <Skeleton width={120} height={12} />
                            <Skeleton height={38} borderRadius={10} />
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <form onSubmit={handleSavePolicy} className="space-y-5">
                      {/* Calm Live Rules Readout Strip */}
                      <div className={`${surfaceCardCls} px-5 py-4`}>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-y-4 gap-x-6 divide-x-0 sm:divide-x divide-slate-200/75 dark:divide-[#163948]">
                          <div className="space-y-0.5 min-w-0">
                            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                              {t('labelMonthlyTarget', { currency })}
                            </div>
                            <div className="font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white truncate">
                              {snapshotMonthly}
                            </div>
                          </div>
                          <div className="sm:pl-6 space-y-0.5 min-w-0">
                            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                              {t('labelDueDay')}
                            </div>
                            <div className="font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white truncate">
                              {monthlyDueDay}
                            </div>
                          </div>
                          <div className="sm:pl-6 space-y-0.5 min-w-0">
                            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                              {t('labelMaxQardHasanCap', { currency })}
                            </div>
                            <div className="font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white truncate">
                              {snapshotMaxQardHasan}
                            </div>
                          </div>
                          <div className="sm:pl-6 space-y-0.5 min-w-0">
                            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                              {t('labelQuorumRatio')}
                            </div>
                            <div className="font-mono tabular-nums text-base font-bold text-emerald-700 dark:text-emerald-400 truncate">
                              {previewQuorumNum}/{previewQuorumDen}
                              <span className="ml-1.5 text-xs font-normal text-slate-500 dark:text-slate-400">
                                ({previewRequiredVotes}/{Math.max(1, activeMembersCount)})
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Unified Editorial Settings Card */}
                      <div className={`${surfaceCardCls} divide-y divide-slate-200/80 dark:divide-[#163948]`}>
                        {/* 01. Identity, Timeline & Capacity */}
                        <section
                          ref={identityGroupRef}
                          className="p-5 sm:p-7 scroll-mt-24 grid grid-cols-1 xl:grid-cols-[240px_minmax(0,1fr)] gap-5 xl:gap-8"
                        >
                          <div className="space-y-1">
                            <div className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                              01
                            </div>
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                              {t('group1Title')}
                            </h3>
                            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                              {t('group1Desc')}
                            </p>
                          </div>

                          <div className="space-y-4 min-w-0">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                              <div className="sm:col-span-2">
                                <label className={labelCls}>{t('labelFundName')}</label>
                                <input
                                  type="text"
                                  required
                                  value={fundName}
                                  onChange={(e) => setFundName(e.target.value)}
                                  className={inputCls}
                                />
                              </div>

                              <div>
                                <label className={labelCls}>{t('labelCurrency')}</label>
                                <select
                                  value={currency}
                                  onChange={(e) => setCurrency(e.target.value as FundConfig['currency'])}
                                  className={inputCls}
                                >
                                  <option value="BDT">{t('currencyOptions.BDT')}</option>
                                  <option value="USD">{t('currencyOptions.USD')}</option>
                                  <option value="MYR">{t('currencyOptions.MYR')}</option>
                                  <option value="GBP">{t('currencyOptions.GBP')}</option>
                                </select>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                              <div>
                                <label className={labelCls}>{t('labelProjectStartDate')}</label>
                                <DateInput
                                  required
                                  value={projectStartDate}
                                  onChange={setProjectStartDate}
                                  className={inputMonoCls}
                                />
                                <p className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                                  {t('helperProjectStartDate')}
                                </p>
                              </div>

                              <div>
                                <label className={labelCls}>{t('labelIntakeDeadline')}</label>
                                <DateInput
                                  required
                                  value={membershipIntakeDeadline}
                                  onChange={setMembershipIntakeDeadline}
                                  className={inputMonoCls}
                                />
                              </div>

                              <div>
                                <label className={labelCls}>{t('labelMaturityDate')}</label>
                                <DateInput
                                  required
                                  value={maturityDate}
                                  onChange={setMaturityDate}
                                  className={inputMonoCls}
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              <div>
                                <label className={labelCls}>{t('labelMaxMembers')}</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={500}
                                  required
                                  value={maxMembersCap}
                                  onChange={(e) => setMaxMembersCap(e.target.value)}
                                  className={inputMonoCls}
                                />
                              </div>

                              <div>
                                <label className={labelCls}>
                                  {t('labelJoinFee', { currency: ccy })}
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  required
                                  value={registrationFeeAmount}
                                  onChange={(e) => setRegistrationFeeAmount(e.target.value)}
                                  className={inputMonoCls}
                                />
                              </div>
                            </div>

                            <div>
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <label className="block text-[13px] font-medium text-slate-700 dark:text-slate-200">
                                  {t('labelInvestmentMandate')}
                                </label>
                                <button
                                  type="button"
                                  disabled={rewritingThesis || !halalThesis.trim()}
                                  onClick={async () => {
                                    setRewritingThesis(true);
                                    try {
                                      const res = await api.rewriteWithAi({
                                        context: 'investment_thesis',
                                        text: halalThesis,
                                        tone: 'formal',
                                      });
                                      if (res.result.rewrittenText) {
                                        setHalalThesis(res.result.rewrittenText);
                                      }
                                    } catch (err) {
                                      setModal({
                                        mode: 'notice',
                                        tone: 'red',
                                        title: t('aiRewriteUnavailableTitle'),
                                        description:
                                          err instanceof Error
                                            ? err.message
                                            : t('aiRewriteUnavailableDesc'),
                                      });
                                    } finally {
                                      setRewritingThesis(false);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer disabled:opacity-45"
                                >
                                  <Sparkles className="w-3 h-3" aria-hidden="true" />
                                  <span>{rewritingThesis ? t('polishing') : t('aiPolish')}</span>
                                </button>
                              </div>
                              <textarea
                                rows={3}
                                value={halalThesis}
                                onChange={(e) => setHalalThesis(e.target.value)}
                                className={inputCls}
                              />
                            </div>
                          </div>
                        </section>

                        {/* 02. Monthly Contributions & Reporting Schedule */}
                        <section
                          ref={monthlyGroupRef}
                          className="p-5 sm:p-7 scroll-mt-24 grid grid-cols-1 xl:grid-cols-[240px_minmax(0,1fr)] gap-5 xl:gap-8"
                        >
                          <div className="space-y-1">
                            <div className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                              02
                            </div>
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                              {t('group2Title')}
                            </h3>
                            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                              {t('group2Desc')}
                            </p>
                          </div>

                          <div className="space-y-5 min-w-0">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              <div>
                                <label className={labelCls}>
                                  {t('labelMonthlyTarget', { currency: ccy })}
                                </label>
                                <input
                                  ref={monthlyRateInputRef}
                                  type="number"
                                  min={100}
                                  required
                                  value={monthlySavingAmount}
                                  onChange={(e) => setMonthlySavingAmount(e.target.value)}
                                  className={inputMonoCls}
                                />
                              </div>

                              <div>
                                <div className="flex items-center justify-between gap-2 mb-1.5">
                                  <label className="block text-[13px] font-medium text-slate-700 dark:text-slate-200">
                                    {t('labelEffectiveFromMonth')}
                                  </label>
                                  <div className="inline-flex rounded-lg p-0.5 bg-slate-100 dark:bg-[#01141C] border border-slate-200/80 dark:border-[#163948]">
                                    <button
                                      type="button"
                                      onClick={() => setMonthlySavingEffectiveMonth(currentMonthYm)}
                                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                                        monthlySavingEffectiveMonth === currentMonthYm
                                          ? 'bg-white dark:bg-[#02232d] text-emerald-700 dark:text-emerald-300 shadow-xs'
                                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                      }`}
                                    >
                                      {t('presetThisMonth')}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setMonthlySavingEffectiveMonth(nextMonthYm)}
                                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                                        monthlySavingEffectiveMonth === nextMonthYm
                                          ? 'bg-white dark:bg-[#02232d] text-emerald-700 dark:text-emerald-300 shadow-xs'
                                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                      }`}
                                    >
                                      {t('presetNextMonth')}
                                    </button>
                                  </div>
                                </div>
                                <input
                                  type="month"
                                  value={monthlySavingEffectiveMonth}
                                  onChange={(e) => setMonthlySavingEffectiveMonth(e.target.value)}
                                  aria-label={t('labelEffectiveFromMonth')}
                                  className={inputMonoCls}
                                />
                              </div>

                              <div>
                                <label className={labelCls}>{t('labelDueDay')}</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={28}
                                  required
                                  value={monthlyDueDay}
                                  onChange={(e) => setMonthlyDueDay(e.target.value)}
                                  className={inputMonoCls}
                                />
                              </div>

                              <div>
                                <label className={labelCls}>{t('labelReviewIntervalMonths')}</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={24}
                                  required
                                  value={savingReviewIntervalMonths}
                                  onChange={(e) =>
                                    setSavingReviewIntervalMonths(e.target.value)
                                  }
                                  className={inputMonoCls}
                                />
                              </div>
                            </div>

                            {/* Non-retroactive protection notice + Schedule history */}
                            {(() => {
                              const activeSavedRate = config
                                ? resolveMonthlySavingTarget(config, currentMonthYm)
                                : 3000;
                              const typedRateNum = Number(monthlySavingAmount);
                              const hasRateDraft =
                                Number.isFinite(typedRateNum) &&
                                typedRateNum > 0 &&
                                typedRateNum !== activeSavedRate;
                              const effYm = isValidYearMonth(monthlySavingEffectiveMonth)
                                ? monthlySavingEffectiveMonth
                                : currentMonthYm;
                              return (
                                <div className="rounded-xl bg-slate-50/90 dark:bg-[#01141C]/80 border border-slate-200/75 dark:border-[#163948] p-4 space-y-3 text-xs">
                                  <div className="flex items-start gap-2.5">
                                    <Calendar
                                      className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700 dark:text-emerald-400"
                                      aria-hidden="true"
                                    />
                                    <div className="space-y-0.5 min-w-0">
                                      <div className="font-semibold text-slate-900 dark:text-white">
                                        {hasRateDraft
                                          ? t('rateChangePreviewTitle', {
                                              from: formatMoney(activeSavedRate, ccy),
                                              to: formatMoney(typedRateNum, ccy),
                                              month: formatBillingMonth(effYm),
                                            })
                                          : t('historicalProtectionTitle')}
                                      </div>
                                      <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                                        {t('historicalProtectionBody', {
                                          month: formatBillingMonth(effYm),
                                          prevRate: formatMoney(activeSavedRate, ccy),
                                        })}
                                      </p>
                                    </div>
                                  </div>

                                  {monthlySavingSchedule.length > 0 && (
                                    <div className="pt-3 border-t border-slate-200/75 dark:border-[#163948] space-y-1.5">
                                      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                        {t('rateScheduleHeading')}
                                      </div>
                                      <div className="divide-y divide-slate-200/60 dark:divide-[#163948]/80">
                                        {monthlySavingSchedule.map((entry, idx) => {
                                          const isFuture = entry.effectiveFromMonth > currentMonthYm;
                                          const isCurrentActive =
                                            !isFuture &&
                                            !monthlySavingSchedule.some(
                                              (other) =>
                                                other.effectiveFromMonth > entry.effectiveFromMonth &&
                                                other.effectiveFromMonth <= currentMonthYm
                                            );
                                          const statusText = isFuture
                                            ? t('rateTierScheduled')
                                            : isCurrentActive
                                              ? t('rateTierActive')
                                              : t('rateTierHistorical');
                                          return (
                                            <div
                                              key={entry.effectiveFromMonth}
                                              className="py-1.5 flex flex-wrap items-center justify-between gap-2"
                                            >
                                              <div className="flex items-center gap-2 min-w-0">
                                                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                                                  {formatBillingMonth(entry.effectiveFromMonth)}
                                                </span>
                                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                                  →
                                                </span>
                                                <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                                                  {formatMoney(entry.amount, ccy)}
                                                </span>
                                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                                  ·
                                                </span>
                                                <span
                                                  className={`font-medium ${
                                                    isFuture
                                                      ? 'text-amber-700 dark:text-amber-300'
                                                      : isCurrentActive
                                                        ? 'text-emerald-700 dark:text-emerald-400'
                                                        : 'text-slate-500 dark:text-slate-400'
                                                  }`}
                                                >
                                                  {statusText}
                                                </span>
                                              </div>
                                              {monthlySavingSchedule.length > 1 && idx > 0 && (
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    const remaining = monthlySavingSchedule.filter(
                                                      (item) =>
                                                        item.effectiveFromMonth !==
                                                        entry.effectiveFromMonth
                                                    );
                                                    setMonthlySavingSchedule(remaining);
                                                    const nextActive = resolveMonthlySavingTarget(
                                                      {
                                                        monthlySavingAmount:
                                                          remaining[0]?.amount ?? activeSavedRate,
                                                        monthlySavingSchedule: remaining,
                                                      },
                                                      currentMonthYm
                                                    );
                                                    setMonthlySavingAmount(String(nextActive));
                                                  }}
                                                  className="text-xs font-medium text-rose-700 dark:text-rose-400 hover:underline cursor-pointer whitespace-nowrap"
                                                >
                                                  {t('removeScheduleTier')}
                                                </button>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                            {/* Periodic Rate Review */}
                            <div className="pt-5 border-t border-slate-200/70 dark:border-[#163948] space-y-3.5">
                              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                                <div className="space-y-0.5 min-w-0">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                    <h4 className="text-[13px] font-semibold text-slate-900 dark:text-white">
                                      {t('rateReviewHeading', {
                                        months: rateReviewStatus.intervalMonths,
                                      })}
                                    </h4>
                                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 text-xs">
                                      ·
                                    </span>
                                    <span
                                      className={`text-xs font-semibold ${
                                        rateReviewStatus.status === 'due'
                                          ? 'text-amber-700 dark:text-amber-300'
                                          : rateReviewStatus.status === 'reviewed'
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : 'text-teal-700 dark:text-teal-400'
                                      }`}
                                    >
                                      {rateReviewStatus.status === 'due'
                                        ? t('rateReviewStatusDue', {
                                            month: formatBillingMonth(
                                              rateReviewStatus.activeCycleMonth
                                            ),
                                          })
                                        : rateReviewStatus.status === 'reviewed'
                                          ? rateReviewStatus.currentCycleReview?.decision ===
                                            'changed'
                                            ? t('rateReviewStatusReviewedChanged', {
                                                month: formatBillingMonth(
                                                  rateReviewStatus.activeCycleMonth
                                                ),
                                                amount: formatMoney(
                                                  rateReviewStatus.currentCycleReview.newAmount,
                                                  ccy
                                                ),
                                              })
                                            : t('rateReviewStatusReviewedKept', {
                                                month: formatBillingMonth(
                                                  rateReviewStatus.activeCycleMonth
                                                ),
                                                amount: formatMoney(
                                                  rateReviewStatus.currentMonthlyRate,
                                                  ccy
                                                ),
                                              })
                                          : t('rateReviewStatusUpcoming', {
                                              month: formatBillingMonth(
                                                rateReviewStatus.nextReviewMonth
                                              ),
                                            })}
                                    </span>
                                  </div>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">
                                    {t('rateReviewSubline', {
                                      start: formatBillingMonth(rateReviewStatus.periodStartMonth),
                                      end: formatBillingMonth(rateReviewStatus.periodEndMonth),
                                      next: formatBillingMonth(rateReviewStatus.nextReviewMonth),
                                    })}
                                  </p>
                                </div>

                                <div className="inline-flex rounded-xl p-1 bg-slate-100 dark:bg-[#01141C] border border-slate-200/80 dark:border-[#163948] self-start shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setReviewDecisionMode('kept')}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                                      reviewDecisionMode === 'kept'
                                        ? 'bg-white dark:bg-[#02232d] text-emerald-700 dark:text-emerald-300 shadow-xs'
                                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                    }`}
                                  >
                                    {t('rateReviewOptionKeep', {
                                      amount: formatMoney(rateReviewStatus.currentMonthlyRate, ccy),
                                    })}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setReviewDecisionMode('changed')}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                                      reviewDecisionMode === 'changed'
                                        ? 'bg-white dark:bg-[#02232d] text-emerald-700 dark:text-emerald-300 shadow-xs'
                                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                    }`}
                                  >
                                    {t('rateReviewOptionChange')}
                                  </button>
                                </div>
                              </div>

                              {reviewDecisionMode === 'changed' && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                  <div>
                                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                                      {t('rateReviewNewRateLabel', { currency: ccy })}
                                    </label>
                                    <input
                                      type="number"
                                      min={100}
                                      value={reviewDraftAmount}
                                      onChange={(e) => setReviewDraftAmount(e.target.value)}
                                      className={inputMonoCls}
                                    />
                                  </div>

                                  <div>
                                    <div className="flex items-center justify-between gap-2 mb-1.5">
                                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                                        {t('labelEffectiveFromMonth')}
                                      </label>
                                      <div className="inline-flex rounded-lg p-0.5 bg-slate-100 dark:bg-[#01141C] border border-slate-200/80 dark:border-[#163948]">
                                        <button
                                          type="button"
                                          onClick={() => setReviewDraftEffectiveMonth(currentMonthYm)}
                                          className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                                            reviewDraftEffectiveMonth === currentMonthYm
                                              ? 'bg-white dark:bg-[#02232d] text-emerald-700 dark:text-emerald-300 shadow-xs'
                                              : 'text-slate-500 dark:text-slate-400'
                                          }`}
                                        >
                                          {t('presetThisMonth')}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setReviewDraftEffectiveMonth(nextMonthYm)}
                                          className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                                            reviewDraftEffectiveMonth === nextMonthYm
                                              ? 'bg-white dark:bg-[#02232d] text-emerald-700 dark:text-emerald-300 shadow-xs'
                                              : 'text-slate-500 dark:text-slate-400'
                                          }`}
                                        >
                                          {t('presetNextMonth')}
                                        </button>
                                      </div>
                                    </div>
                                    <input
                                      type="month"
                                      value={reviewDraftEffectiveMonth}
                                      onChange={(e) => setReviewDraftEffectiveMonth(e.target.value)}
                                      className={inputMonoCls}
                                    />
                                  </div>
                                </div>
                              )}

                              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                                <input
                                  type="text"
                                  maxLength={500}
                                  value={reviewDraftNote}
                                  onChange={(e) => setReviewDraftNote(e.target.value)}
                                  placeholder={t('rateReviewNotePlaceholder')}
                                  aria-label={t('rateReviewNoteLabel')}
                                  className={`flex-1 min-w-0 ${inputCls} text-xs`}
                                />
                                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer shrink-0">
                                  <input
                                    type="checkbox"
                                    checked={reviewNotifyMembers}
                                    onChange={(e) => setReviewNotifyMembers(e.target.checked)}
                                    className="rounded border-slate-300 dark:border-slate-600 dark:bg-[#001E2B] text-emerald-600 focus:ring-emerald-600"
                                  />
                                  <span>{t('rateReviewNotifyCheckbox')}</span>
                                </label>
                                <button
                                  type="button"
                                  onClick={handleRecordRateReview}
                                  className="min-h-[38px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  {reviewDecisionMode === 'kept'
                                    ? t('rateReviewRecordKeepBtn')
                                    : t('rateReviewRecordChangeBtn')}
                                </button>
                              </div>

                              {rateReviewStatus.reviews.length > 0 && (
                                <div className="pt-2 divide-y divide-slate-100 dark:divide-[#163948] text-xs">
                                  {rateReviewStatus.reviews.map((rev) => (
                                    <div
                                      key={rev.id}
                                      className="py-2 flex flex-wrap items-center justify-between gap-2"
                                    >
                                      <div className="space-y-0.5 min-w-0">
                                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                          <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                            {formatBillingMonth(rev.cycleMonth)}
                                          </span>
                                          <span
                                            className={`font-medium ${
                                              rev.decision === 'changed'
                                                ? 'text-teal-700 dark:text-teal-400'
                                                : 'text-emerald-700 dark:text-emerald-400'
                                            }`}
                                          >
                                            {rev.decision === 'changed'
                                              ? t('rateReviewHistoryChanged', {
                                                  from: formatMoney(rev.previousAmount, ccy),
                                                  to: formatMoney(rev.newAmount, ccy),
                                                  effective: formatBillingMonth(
                                                    rev.effectiveFromMonth
                                                  ),
                                                })
                                              : t('rateReviewHistoryKept', {
                                                  amount: formatMoney(rev.previousAmount, ccy),
                                                })}
                                          </span>
                                        </div>
                                        {rev.note && (
                                          <p className="text-slate-500 dark:text-slate-400 truncate max-w-xl">
                                            {rev.note}
                                          </p>
                                        )}
                                      </div>
                                      <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                                        {rev.reviewedByName} · {formatShortDate(rev.reviewedAt)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="pt-4 border-t border-slate-200/70 dark:border-[#163948] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                              <label className="inline-flex items-center gap-2.5 font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={monthlyReportAutoEmail}
                                  onChange={(e) => setMonthlyReportAutoEmail(e.target.checked)}
                                  className="rounded border-slate-300 dark:border-slate-600 dark:bg-[#001E2B] text-emerald-600 focus:ring-emerald-600"
                                />
                                <span>{t('autoEmailCheckbox')}</span>
                              </label>
                              <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                                {t('lastEmailed', {
                                  month: config?.lastMonthlyPdfSentMonth || t('noneYet'),
                                })}
                              </span>
                            </div>
                          </div>
                        </section>

                        {/* 03. Qard Hasan Lending & Governance Voting */}
                        <section
                          ref={lendingGroupRef}
                          className="p-5 sm:p-7 scroll-mt-24 grid grid-cols-1 xl:grid-cols-[240px_minmax(0,1fr)] gap-5 xl:gap-8"
                        >
                          <div className="space-y-1">
                            <div className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                              03
                            </div>
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                              {t('group3Title')}
                            </h3>
                          </div>

                          <div className="space-y-4 min-w-0">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                              <div>
                                <label className={labelCls}>
                                  {t('labelMaxQardHasanCap', { currency: ccy })}
                                </label>
                                <input
                                  type="number"
                                  min={500}
                                  required
                                  value={maxQardHasanAmount}
                                  onChange={(e) => setMaxQardHasanAmount(e.target.value)}
                                  className={inputMonoCls}
                                />
                              </div>

                              <div>
                                <label className={labelCls}>{t('labelMaxMonths')}</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={36}
                                  required
                                  value={maxInstallmentMonths}
                                  onChange={(e) => setMaxInstallmentMonths(e.target.value)}
                                  className={inputMonoCls}
                                />
                              </div>

                              <div>
                                <label className={labelCls}>{t('labelQardHasanSavingsCapPct')}</label>
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  required
                                  value={qardHasanSavingsCapPct}
                                  onChange={(e) => setQardHasanSavingsCapPct(e.target.value)}
                                  className={inputMonoCls}
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,220px)_1fr] gap-4 items-end">
                              <div>
                                <div className="flex items-center justify-between gap-2 mb-1.5">
                                  <label className="block text-[13px] font-medium text-slate-700 dark:text-slate-200">
                                    {t('labelQuorumRatio')}
                                  </label>
                                  <div className="inline-flex rounded-lg p-0.5 bg-slate-100 dark:bg-[#01141C] border border-slate-200/80 dark:border-[#163948]">
                                    {(
                                      [
                                        [1, 2],
                                        [2, 3],
                                        [3, 4],
                                      ] as const
                                    ).map(([num, den]) => (
                                      <button
                                        key={`${num}/${den}`}
                                        type="button"
                                        onClick={() => {
                                          setVoteThresholdNumerator(String(num));
                                          setVoteThresholdDenominator(String(den));
                                        }}
                                        className={`px-2 py-0.5 rounded-md text-[11px] font-mono cursor-pointer transition-colors ${
                                          Number(voteThresholdNumerator) === num &&
                                          Number(voteThresholdDenominator) === den
                                            ? 'bg-white dark:bg-[#02232d] text-emerald-700 dark:text-emerald-300 font-semibold shadow-xs'
                                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                        }`}
                                      >
                                        {num}/{den}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <input
                                    type="number"
                                    min={1}
                                    max={10}
                                    required
                                    aria-label={t('quorumNumeratorAria')}
                                    value={voteThresholdNumerator}
                                    onChange={(e) => setVoteThresholdNumerator(e.target.value)}
                                    className={`${inputMonoCls} text-center`}
                                  />
                                  <span className="text-slate-400 dark:text-slate-600 font-mono text-sm">
                                    /
                                  </span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={10}
                                    required
                                    aria-label={t('quorumDenominatorAria')}
                                    value={voteThresholdDenominator}
                                    onChange={(e) => setVoteThresholdDenominator(e.target.value)}
                                    className={`${inputMonoCls} text-center`}
                                  />
                                </div>
                              </div>

                              <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-900/50 flex items-center gap-2.5 text-xs text-emerald-900 dark:text-emerald-200">
                                <Vote
                                  className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400"
                                  aria-hidden="true"
                                />
                                <span>
                                  {t('quorumSummary', {
                                    ratio: `${previewQuorumNum}/${previewQuorumDen}`,
                                    active: activeMembersCount,
                                    required: previewRequiredVotes,
                                  })}
                                </span>
                              </div>
                            </div>

                            <div className="pt-5 border-t border-slate-100 dark:border-[#123342]/70 space-y-3">
                              <div className="space-y-0.5">
                                <h4 className="text-[13px] font-semibold text-slate-900 dark:text-white">
                                  {t('committeeSeatsHeading')}
                                </h4>
                                <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                                  {t('committeeSeatsDesc')}
                                </p>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                                <div>
                                  <label className={labelCls}>{t('labelShuraSeats')}</label>
                                  <input
                                    type="number"
                                    min={MIN_COMMITTEE_SEAT_LIMIT}
                                    max={MAX_COMMITTEE_SEAT_LIMIT}
                                    required
                                    value={shuraSeats}
                                    onChange={(e) => setShuraSeats(e.target.value)}
                                    className={inputMonoCls}
                                  />
                                </div>
                                <div>
                                  <label className={labelCls}>{t('labelAccountsSeats')}</label>
                                  <input
                                    type="number"
                                    min={MIN_COMMITTEE_SEAT_LIMIT}
                                    max={MAX_COMMITTEE_SEAT_LIMIT}
                                    required
                                    value={accountsSeats}
                                    onChange={(e) => setAccountsSeats(e.target.value)}
                                    className={inputMonoCls}
                                  />
                                </div>
                                <div>
                                  <label className={labelCls}>{t('labelBankHolderSeats')}</label>
                                  <input
                                    type="number"
                                    min={MIN_COMMITTEE_SEAT_LIMIT}
                                    max={MAX_COMMITTEE_SEAT_LIMIT}
                                    required
                                    value={bankHolderSeats}
                                    onChange={(e) => setBankHolderSeats(e.target.value)}
                                    className={inputMonoCls}
                                  />
                                </div>
                              </div>
                              <div className="px-3.5 py-2.5 rounded-xl bg-slate-50/90 dark:bg-[#01141C]/65 border border-slate-200/80 dark:border-[#123342] text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                {t('committeeSeatsTotalSummary', {
                                  total: previewTotalCommitteeSeats,
                                  shura: previewShuraSeats,
                                  accounts: previewAccountsSeats,
                                  bank: previewBankHolderSeats,
                                })}
                              </div>
                            </div>
                          </div>
                        </section>

                        {/* 04. Central Account Payment Details */}
                        <section
                          ref={centralGroupRef}
                          className="p-5 sm:p-7 scroll-mt-24 grid grid-cols-1 xl:grid-cols-[240px_minmax(0,1fr)] gap-5 xl:gap-8"
                        >
                          <div className="space-y-2">
                            <div className="space-y-1">
                              <div className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                                04
                              </div>
                              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                                {t('centralAccountGroupTitle')}
                              </h3>
                              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                                {t('centralAccountGroupDesc')}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs pt-1">
                              <span
                                className={`font-semibold ${
                                  isCentralAccountConfigured(centralAccountDraft)
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                {isCentralAccountConfigured(centralAccountDraft)
                                  ? t('centralAccountConfiguredBadge')
                                  : t('centralAccountNotSetBadge')}
                              </span>
                              {isCentralAccountConfigured(centralAccountDraft) && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                    ·
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCentralAccountDraft({
                                        channel: 'bank',
                                        bankOrProvider: '',
                                        accountName: '',
                                        accountNumber: '',
                                        branch: '',
                                        routingNumber: '',
                                        instructions: '',
                                      })
                                    }
                                    className="font-medium text-rose-700 dark:text-rose-400 hover:underline cursor-pointer"
                                  >
                                    {t('centralAccountClearBtn')}
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="space-y-4 min-w-0">
                            {!isCentralAccountConfigured(centralAccountDraft) && (
                              <div className="px-3.5 py-2.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/75 dark:bg-amber-950/25 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                                <span>{t('centralAccountNotSetNotice')}</span>
                              </div>
                            )}

                            {/* Channel Segmented Selector */}
                            <div>
                              <span className={labelCls}>{t('centralAccountChannelLabel')}</span>
                              <div className="inline-flex rounded-xl p-1 bg-slate-100 dark:bg-[#01141C] border border-slate-200/80 dark:border-[#163948]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCentralAccountDraft((prev) => ({
                                      ...prev,
                                      channel: 'bank',
                                    }))
                                  }
                                  className={`px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                    (centralAccountDraft.channel || 'bank') === 'bank'
                                      ? 'bg-white dark:bg-[#02232d] text-emerald-700 dark:text-emerald-300 shadow-xs'
                                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                  }`}
                                >
                                  <Landmark className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>{t('centralAccountChannelBank')}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCentralAccountDraft((prev) => ({
                                      ...prev,
                                      channel: 'mfs',
                                    }))
                                  }
                                  className={`px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                    centralAccountDraft.channel === 'mfs'
                                      ? 'bg-white dark:bg-[#02232d] text-emerald-700 dark:text-emerald-300 shadow-xs'
                                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                  }`}
                                >
                                  <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>{t('centralAccountChannelMfs')}</span>
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              <div>
                                <label className={labelCls}>{t('centralAccountProviderLabel')}</label>
                                <input
                                  type="text"
                                  maxLength={120}
                                  placeholder={t('centralAccountProviderPlaceholder')}
                                  value={centralAccountDraft.bankOrProvider || ''}
                                  onChange={(e) =>
                                    setCentralAccountDraft((prev) => ({
                                      ...prev,
                                      bankOrProvider: e.target.value,
                                    }))
                                  }
                                  className={inputCls}
                                />
                              </div>

                              <div>
                                <label className={labelCls}>{t('centralAccountNameLabel')}</label>
                                <input
                                  type="text"
                                  maxLength={120}
                                  placeholder={t('centralAccountNamePlaceholder')}
                                  value={centralAccountDraft.accountName || ''}
                                  onChange={(e) =>
                                    setCentralAccountDraft((prev) => ({
                                      ...prev,
                                      accountName: e.target.value,
                                    }))
                                  }
                                  className={inputCls}
                                />
                              </div>

                              <div>
                                <label className={labelCls}>{t('centralAccountNumberLabel')}</label>
                                <input
                                  type="text"
                                  maxLength={80}
                                  placeholder={t('centralAccountNumberPlaceholder')}
                                  value={centralAccountDraft.accountNumber || ''}
                                  onChange={(e) =>
                                    setCentralAccountDraft((prev) => ({
                                      ...prev,
                                      accountNumber: e.target.value,
                                    }))
                                  }
                                  className={inputMonoCls}
                                />
                              </div>

                              <div>
                                <label className={labelCls}>{t('centralAccountBranchLabel')}</label>
                                <input
                                  type="text"
                                  maxLength={120}
                                  placeholder={t('centralAccountBranchPlaceholder')}
                                  value={centralAccountDraft.branch || ''}
                                  onChange={(e) =>
                                    setCentralAccountDraft((prev) => ({
                                      ...prev,
                                      branch: e.target.value,
                                    }))
                                  }
                                  className={inputCls}
                                />
                              </div>

                              <div className="sm:col-span-2">
                                <label className={labelCls}>{t('centralAccountRoutingLabel')}</label>
                                <input
                                  type="text"
                                  maxLength={40}
                                  placeholder={t('centralAccountRoutingPlaceholder')}
                                  value={centralAccountDraft.routingNumber || ''}
                                  onChange={(e) =>
                                    setCentralAccountDraft((prev) => ({
                                      ...prev,
                                      routingNumber: e.target.value,
                                    }))
                                  }
                                  className={inputMonoCls}
                                />
                              </div>

                              <div className="sm:col-span-2">
                                <label className={labelCls}>
                                  {t('centralAccountInstructionsLabel')}
                                </label>
                                <textarea
                                  rows={2}
                                  maxLength={500}
                                  placeholder={t('centralAccountInstructionsPlaceholder')}
                                  value={centralAccountDraft.instructions || ''}
                                  onChange={(e) =>
                                    setCentralAccountDraft((prev) => ({
                                      ...prev,
                                      instructions: e.target.value,
                                    }))
                                  }
                                  className={inputCls}
                                />
                              </div>
                            </div>

                            {isCentralAccountConfigured(centralAccountDraft) && (
                              <div className="px-3.5 py-2.5 rounded-xl bg-slate-50/90 dark:bg-[#01141C]/80 border border-slate-200/75 dark:border-[#163948] flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                                <Building2
                                  className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0"
                                  aria-hidden="true"
                                />
                                <span className="truncate font-mono tabular-nums">
                                  {formatCentralAccountSummary(
                                    sanitizeCentralAccountConfig(centralAccountDraft)
                                  )}
                                </span>
                              </div>
                            )}
                          </div>
                        </section>
                      </div>

                      {/* Sticky Save / Discard Action Bar */}
                      <div
                        className={`rounded-2xl border px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all ${
                          isDirty
                            ? 'sticky bottom-4 z-20 border-amber-300/80 dark:border-amber-700/60 bg-white/95 dark:bg-[#02232d]/95 backdrop-blur-md shadow-[0_14px_34px_-12px_rgba(15,23,42,0.22)] dark:shadow-[0_16px_38px_-12px_rgba(0,0,0,0.65)]'
                            : 'border-slate-200/80 dark:border-[#163948] bg-white dark:bg-[#02232d]'
                        }`}
                      >
                        <div className="text-xs">
                          {isDirty ? (
                            <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>{t('unsavedChangesNotice')}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                              <CheckCircle2
                                className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                                aria-hidden="true"
                              />
                              <span>{t('allMatchedNotice')}</span>
                            </span>
                          )}
                        </div>

                        <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2">
                          {isDirty && config && (
                            <button
                              type="button"
                              onClick={() => syncFormFromConfig(config)}
                              className="min-h-[40px] justify-center px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#082B39] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t('discardChanges')}</span>
                            </button>
                          )}
                          <button
                            type="submit"
                            disabled={modalBusy}
                            className="min-h-[40px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm shadow-emerald-700/20 transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            {t('savePolicyBtn')}
                          </button>
                        </div>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* TAB 2: CHARTER, STATEMENTS & EXPORTS */}
              {isAdmin && activeTab === 'charter' && (
                <div className="space-y-5">
                  <div className={`${surfaceCardCls} divide-y divide-slate-200/80 dark:divide-[#163948]`}>
                    {/* Constitution PDF */}
                    <section className="p-5 sm:p-7 space-y-4">
                      <div className="space-y-1">
                        <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          {t('charterEyebrow')}
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                          {t('charterHeading')}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl">
                          {t('charterDesc')}
                        </p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3 items-end">
                        <div>
                          <label htmlFor="constitution-semantic-title" className={labelCls}>
                            {t('labelDocTitle')}
                          </label>
                          <input
                            id="constitution-semantic-title"
                            type="text"
                            value={constitutionTitle}
                            onChange={(e) => setConstitutionTitle(e.target.value)}
                            placeholder={t('placeholderDocTitle')}
                            className={inputCls}
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            ref={constitutionFileInputRef}
                            type="file"
                            accept="application/pdf,.pdf"
                            onChange={handleConstitutionFileSelected}
                            className="hidden"
                          />
                          <button
                            type="button"
                            disabled={constitutionBusy || modalBusy}
                            onClick={() => constitutionFileInputRef.current?.click()}
                            className="flex-1 sm:flex-none min-h-[40px] justify-center px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {config?.constitutionPdfUrl
                                ? t('uploadReplacementPdf')
                                : t('uploadConstitutionPdf')}
                            </span>
                          </button>
                          {config?.constitutionPdfUrl && (
                            <button
                              type="button"
                              disabled={constitutionBusy || modalBusy}
                              onClick={confirmRemoveConstitutionPdf}
                              className="min-h-[40px] justify-center px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/25 text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{tCommon('remove')}</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {config?.constitutionPdfUrl ? (
                        <div className="rounded-xl bg-slate-50/90 dark:bg-[#01141C]/80 border border-slate-200/75 dark:border-[#163948] p-4 space-y-3">
                          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <FileText
                                className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5"
                                aria-hidden="true"
                              />
                              <div className="space-y-0.5 min-w-0">
                                <div className="text-xs font-semibold text-slate-900 dark:text-white truncate font-mono">
                                  {config.constitutionPdfName || 'cooperative-constitution.pdf'}
                                </div>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                  {config.constitutionUploadedAt
                                    ? t('publishedDate', {
                                        date: formatShortDate(config.constitutionUploadedAt),
                                      })
                                    : t('publishedOnly')}
                                  {config.constitutionUploadedBy
                                    ? t('publishedBy', { name: config.constitutionUploadedBy })
                                    : ''}
                                </p>
                              </div>
                            </div>

                            <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full md:w-auto">
                              <button
                                type="button"
                                onClick={() => setShowConstitutionPreview((v) => !v)}
                                className="min-h-[38px] justify-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#02232d] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#082B39] cursor-pointer whitespace-nowrap transition-colors"
                              >
                                {showConstitutionPreview ? (
                                  <>
                                    <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>{t('hidePreview')}</span>
                                  </>
                                ) : (
                                  <>
                                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>{t('preview')}</span>
                                  </>
                                )}
                              </button>
                              <a
                                href={toSafeHref(config.constitutionPdfUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[38px] justify-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#02232d] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-emerald-300 dark:hover:border-emerald-700 hover:text-emerald-700 dark:hover:text-emerald-300 whitespace-nowrap transition-colors"
                              >
                                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{t('open')}</span>
                              </a>
                              <a
                                href={toSafeHref(config.constitutionPdfUrl)}
                                download={config.constitutionPdfName || 'cooperative-constitution.pdf'}
                                className="min-h-[38px] justify-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/35 text-xs font-medium text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/40 whitespace-nowrap transition-colors"
                              >
                                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{tCommon('download')}</span>
                              </a>
                            </div>
                          </div>

                          <AnimatePresence>
                            {showConstitutionPreview && toSafeHref(config.constitutionPdfUrl) && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                exit={{ opacity: 0, height: 0 }}
                                transition={{ duration: 0.2 }}
                                className="overflow-hidden rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B]"
                              >
                                <iframe
                                  src={toSafeHref(config.constitutionPdfUrl)}
                                  title={t('iframePreviewTitle')}
                                  className="w-full h-72 sm:h-[460px]"
                                />
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      ) : (
                        <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-[#163948] bg-slate-50/50 dark:bg-[#01141C]/40 text-xs text-slate-500 dark:text-slate-400">
                          {t('noConstitutionPdf')}
                        </div>
                      )}
                    </section>

                    {/* Monthly Statements & Billing Reminders */}
                    <section className="p-5 sm:p-7 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                        <div className="space-y-0.5">
                          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                            {t('monthlyStatementsTitle')}
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {t('monthlyStatementsDesc')}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <label
                            htmlFor="report-month-picker"
                            className="text-xs font-medium text-slate-600 dark:text-slate-400"
                          >
                            {t('monthLabel')}
                          </label>
                          <input
                            id="report-month-picker"
                            type="month"
                            value={reportMonth}
                            onChange={(e) => setReportMonth(e.target.value)}
                            className="px-3 py-1.5 text-xs font-mono tabular-nums rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B] text-slate-900 dark:text-white focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <button
                          type="button"
                          onClick={handleDownloadMonthlyPdf}
                          className="min-h-[48px] px-4 py-3 rounded-xl border border-slate-200 dark:border-[#163948] bg-slate-50/60 dark:bg-[#01141C]/60 hover:border-emerald-300 dark:hover:border-emerald-700 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20 flex items-center justify-between gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer transition-colors text-left"
                        >
                          <span className="truncate">
                            {t('downloadMonthlyPdf', { month: reportMonth })}
                          </span>
                          <Download
                            className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0"
                            aria-hidden="true"
                          />
                        </button>

                        <button
                          type="button"
                          disabled={modalBusy}
                          onClick={handleConfirmEmailMonthlyPdf}
                          className="min-h-[48px] px-4 py-3 rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/25 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/35 flex items-center justify-between gap-2 text-xs font-medium text-emerald-900 dark:text-emerald-200 cursor-pointer transition-colors disabled:opacity-50 text-left"
                        >
                          <span className="truncate">{t('emailPdfMembers')}</span>
                          <Send
                            className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0"
                            aria-hidden="true"
                          />
                        </button>

                        <button
                          type="button"
                          disabled={modalBusy}
                          onClick={handleConfirmSendReminders}
                          className="min-h-[48px] px-4 py-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/55 dark:bg-amber-950/20 hover:bg-amber-100/70 dark:hover:bg-amber-900/30 flex items-center justify-between gap-2 text-xs font-medium text-amber-900 dark:text-amber-200 cursor-pointer transition-colors disabled:opacity-50 text-left"
                        >
                          <span className="truncate">{t('dispatchBillingReminders')}</span>
                          <BellRing
                            className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0"
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    </section>

                    {/* Regulatory CSV Exports & Full JSON Vault Backup */}
                    <section className="p-5 sm:p-7 space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-0.5">
                          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                            {t('csvBackupTitle')}
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {t('csvBackupDesc')}
                          </p>
                        </div>
                        <FileSpreadsheet
                          className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                        {(
                          [
                            { id: 'savings', label: t('csvSavings') },
                            { id: 'qardHasans', label: t('csvQardHasans') },
                            { id: 'members', label: t('csvMembers') },
                            { id: 'audit', label: t('csvAudit') },
                          ] as const
                        ).map((rep) => (
                          <button
                            key={rep.id}
                            type="button"
                            onClick={() => downloadCsvReport(rep.id)}
                            className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#163948] bg-slate-50/60 dark:bg-[#01141C]/60 hover:border-emerald-300 dark:hover:border-emerald-700 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20 transition-colors flex items-center justify-between gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer text-left"
                          >
                            <span className="truncate">{rep.label}</span>
                            <Download
                              className="w-3.5 h-3.5 text-slate-400 shrink-0"
                              aria-hidden="true"
                            />
                          </button>
                        ))}

                        <a
                          href={api.getBackupJsonUrl()}
                          download
                          className="col-span-2 sm:col-span-1 min-h-[44px] px-3.5 py-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800/75 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/40 transition-colors flex items-center justify-between gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300"
                        >
                          <span className="truncate">{t('fullJsonBackup')}</span>
                          <FileArchive className="w-4 h-4 shrink-0" aria-hidden="true" />
                        </a>
                      </div>
                    </section>
                  </div>

                  <AdminFaqManager />
                </div>
              )}

              {/* TAB 3: EMAIL & TEMPLATES */}
              {isAdmin && activeTab === 'email' && (
                <div className="space-y-5">
                  <div className={`${surfaceCardCls} px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                          systemStatus?.smtp.configured
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200/80 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-400'
                            : 'bg-amber-50 dark:bg-amber-950/35 border-amber-200/80 dark:border-amber-900/60 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        <Mail className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <div className="space-y-0.5 min-w-0">
                        <div className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                          {systemStatus?.smtp.configured
                            ? t('smtpDeliveryActive', {
                                host: systemStatus.smtp.host || '',
                                port: systemStatus.smtp.port || '',
                              })
                            : t('smtpDeliveryUnconfigured')}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {systemStatus
                            ? t('emailQueueStats', {
                                sent: systemStatus.smtp.queueStats.sent,
                                pending:
                                  systemStatus.smtp.queueStats.pending +
                                  systemStatus.smtp.queueStats.retrying,
                                failed: systemStatus.smtp.queueStats.failed,
                              })
                            : t('emailTemplatesHint')}
                        </p>
                      </div>
                    </div>
                  </div>

                  <AdminEmailQueueView onRefreshWorkspace={onRefresh} />

                  <AdminEmailTemplatesEditor
                    config={config}
                    adminEmail={user.email}
                    onRefresh={onRefresh}
                  />
                </div>
              )}

              {/* TAB 4: INTEGRATIONS & SYSTEM HEALTH */}
              {isAdmin && activeTab === 'integrations' && (
                <div className="space-y-5">
                  <section className={`${surfaceCardCls} overflow-hidden`}>
                    <div className="px-5 sm:px-6 py-4 border-b border-slate-200/80 dark:border-[#163948] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                          {t('integrationsTitle')}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {t('integrationsDesc')}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={loadingStatus}
                        onClick={() => void fetchSystemStatus()}
                        className="self-start sm:self-auto min-h-[36px] px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-[#163948] bg-slate-50/70 dark:bg-[#001E2B] hover:bg-slate-100 dark:hover:bg-[#082B39] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{t('refreshStatus')}</span>
                      </button>
                    </div>

                    {!systemStatus ? (
                      <div className="p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {Array.from({ length: 4 }).map((_, i) => (
                          <Skeleton key={i} height={92} borderRadius={12} />
                        ))}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 divide-slate-200/75 dark:divide-[#163948]">
                        {/* Storage Engine */}
                        <div className="p-5 sm:p-6 md:border-r md:border-b border-slate-200/75 dark:border-[#163948] space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-2 font-medium text-slate-600 dark:text-slate-400">
                              <Database
                                className={`w-4 h-4 ${
                                  systemStatus.storageEngine === 'mongodb_atlas'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : systemStatus.storageReason === 'connection_failed'
                                      ? 'text-red-600 dark:text-red-400'
                                      : 'text-amber-600 dark:text-amber-400'
                                }`}
                                aria-hidden="true"
                              />
                              <span>{t('cardVaultTitle')}</span>
                            </span>
                            <span
                              className={`text-xs font-semibold ${
                                systemStatus.storageEngine === 'mongodb_atlas'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : systemStatus.storageReason === 'connection_failed'
                                    ? 'text-red-700 dark:text-red-400'
                                    : 'text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {systemStatus.storageEngine === 'mongodb_atlas'
                                ? t('statusOnline')
                                : systemStatus.storageReason === 'connection_failed'
                                  ? t('statusConnectionError')
                                  : t('statusLocalFallback')}
                            </span>
                          </div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-white">
                            {systemStatus.storageEngine === 'mongodb_atlas'
                              ? t('storageMongo')
                              : t('storageLocal')}
                          </div>
                          {systemStatus.storageEngine !== 'mongodb_atlas' && (
                            <div
                              className={`text-xs leading-snug ${
                                systemStatus.storageReason === 'connection_failed'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {systemStatus.storageReason === 'connection_failed'
                                ? t('storageConnectionFailedHint', {
                                    code: systemStatus.connectionErrorCode || 'CONNECTION_ERROR',
                                  })
                                : t('storageLocalHint')}
                            </div>
                          )}
                          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 pt-0.5">
                            {t('storageTotals', {
                              savings: systemStatus.totals.savingsCount,
                              qardHasans: systemStatus.totals.qardHasansCount,
                              audits: systemStatus.totals.auditLogsCount,
                            })}
                          </div>
                        </div>

                        {/* Encryption */}
                        <div className="p-5 sm:p-6 md:border-b border-slate-200/75 dark:border-[#163948] space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-2 font-medium text-slate-600 dark:text-slate-400">
                              <Lock
                                className="w-4 h-4 text-emerald-700 dark:text-emerald-400"
                                aria-hidden="true"
                              />
                              <span>{t('cardEncryptionTitle')}</span>
                            </span>
                            <span
                              className={`text-xs font-semibold ${
                                systemStatus.encryption.mode === 'custom_aes256'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : systemStatus.encryption.mode === 'jwt_derived'
                                    ? 'text-teal-700 dark:text-teal-400'
                                    : 'text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {systemStatus.encryption.mode === 'custom_aes256'
                                ? t('encDedicated')
                                : systemStatus.encryption.mode === 'jwt_derived'
                                  ? t('encJwt')
                                  : t('encDev')}
                            </span>
                          </div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-white">
                            {systemStatus.encryption.configured
                              ? t('encProdConfigured')
                              : t('encSetKey')}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                            {t('encDesc')}
                          </div>
                        </div>

                        {/* SMTP Email */}
                        <div className="p-5 sm:p-6 md:border-r border-slate-200/75 dark:border-[#163948] space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-2 font-medium text-slate-600 dark:text-slate-400">
                              <Mail
                                className="w-4 h-4 text-emerald-700 dark:text-emerald-400"
                                aria-hidden="true"
                              />
                              <span>{t('cardSmtpTitle')}</span>
                            </span>
                            <span
                              className={`text-xs font-semibold ${
                                systemStatus.smtp.configured
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {systemStatus.smtp.configured
                                ? t('statusConfigured')
                                : t('statusUnconfigured')}
                            </span>
                          </div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-white truncate font-mono">
                            {systemStatus.smtp.host
                              ? `${systemStatus.smtp.host}:${systemStatus.smtp.port}`
                              : t('noSmtpHost')}
                          </div>
                          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                            {t('smtpQueueMeta', {
                              sent: systemStatus.smtp.queueStats.sent,
                              failed: systemStatus.smtp.queueStats.failed,
                            })}
                          </div>
                        </div>

                        {/* Media Storage */}
                        {(() => {
                          const media = systemStatus.mediaStorage;
                          const ikStatus = media.imageKitStatus;
                          const statusColor =
                            ikStatus === 'connected'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : ikStatus === 'auth_failed' || ikStatus === 'unreachable'
                                ? 'text-red-700 dark:text-red-400'
                                : ikStatus === 'partial_config' || media.provider === 'local_vault'
                                  ? 'text-amber-700 dark:text-amber-300'
                                  : 'text-teal-700 dark:text-teal-400';
                          const statusLabel =
                            ikStatus === 'connected'
                              ? t('mediaStatusConnected')
                              : ikStatus === 'auth_failed'
                                ? t('mediaStatusAuthFailed')
                                : ikStatus === 'partial_config'
                                  ? t('mediaStatusPartialConfig')
                                  : ikStatus === 'unreachable'
                                    ? t('mediaStatusUnreachable')
                                    : media.provider.toUpperCase();
                          return (
                            <div className="p-5 sm:p-6 space-y-2">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="inline-flex items-center gap-2 font-medium text-slate-600 dark:text-slate-400">
                                  <HardDrive
                                    className="w-4 h-4 text-emerald-700 dark:text-emerald-400"
                                    aria-hidden="true"
                                  />
                                  <span>{t('cardMediaTitle')}</span>
                                </span>
                                <span className={`text-xs font-semibold ${statusColor}`}>
                                  {statusLabel}
                                </span>
                              </div>
                              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                                {media.provider === 'imagekit'
                                  ? t('mediaImageKit')
                                  : media.provider === 'imgbb'
                                    ? t('mediaImgbb')
                                    : t('mediaLocal')}
                              </div>
                              {(ikStatus === 'auth_failed' || ikStatus === 'unreachable') && (
                                <div className="text-xs leading-snug text-red-600 dark:text-red-400">
                                  {media.imageKitError || t('mediaAuthFailedHint')}
                                </div>
                              )}
                              {ikStatus === 'partial_config' && (
                                <div className="text-xs leading-snug text-amber-700 dark:text-amber-300">
                                  {t('mediaPartialConfigHint')}
                                </div>
                              )}
                              {media.endpointMismatch && (
                                <div className="text-xs leading-snug text-amber-700 dark:text-amber-300">
                                  {t('mediaEndpointMismatchHint', {
                                    expected: media.detectedEndpointOrigin || '',
                                  })}
                                </div>
                              )}
                              {ikStatus === 'connected' &&
                                (media.mediaAudit?.localVaultCount || 0) > 0 && (
                                  <div className="text-xs leading-snug text-amber-700 dark:text-amber-300">
                                    {t('mediaLocalPendingSyncHint', {
                                      count: media.mediaAudit?.localVaultCount || 0,
                                    })}
                                  </div>
                                )}
                              {media.mediaAudit && (
                                <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                                  {t('mediaAuditCounts', {
                                    imagekit: media.mediaAudit.imagekitCount,
                                    local: media.mediaAudit.localVaultCount,
                                    imgbb: media.mediaAudit.imgbbCount,
                                  })}
                                </div>
                              )}
                              <div className="flex items-center justify-between gap-2 pt-1">
                                <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                                  {media.folder
                                    ? t('mediaFolder', { folder: media.folder })
                                    : t('mediaFolderUnset')}
                                </div>
                                <button
                                  type="button"
                                  onClick={handleSyncMedia}
                                  disabled={syncingMedia}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/35 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/45 disabled:opacity-50 shrink-0 transition-colors cursor-pointer"
                                >
                                  <RefreshCw
                                    className={`w-3.5 h-3.5 ${syncingMedia ? 'animate-spin' : ''}`}
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {syncingMedia ? t('mediaSyncingButton') : t('mediaSyncButton')}
                                  </span>
                                </button>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </section>

                  <GoogleSheetSyncCard
                    config={config}
                    workspace={workspace}
                    connectingGoogle={connectingGoogle}
                    onConnectGoogle={onConnectGoogle}
                    onDisconnectGoogle={onDisconnectGoogle}
                    onSynced={onRefresh}
                  />
                </div>
              )}

              {/* TAB 5: HALAL VENTURES */}
              {isAdmin && activeTab === 'ventures' && (
                <HalalProjectsView
                  projects={projects}
                  overview={overview}
                  user={user}
                  loading={loading}
                  onRefresh={onRefresh}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      <ActionModal
        open={Boolean(modal)}
        mode={modal?.mode || 'notice'}
        tone={modal?.tone || 'emerald'}
        title={modal?.title || ''}
        description={modal?.description || ''}
        details={modal?.details}
        confirmLabel={modal?.mode === 'confirm' ? modal.confirmLabel : tCommon('okGotIt')}
        busy={modalBusy}
        onConfirm={modal?.mode === 'confirm' ? runConfirmedModal : undefined}
        onClose={() => {
          if (!modalBusy) setModal(null);
        }}
      />
    </motion.div>
  );
}
