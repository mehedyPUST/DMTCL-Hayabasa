'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  Clock,
  Eye,
  EyeOff,
  Lock,
  PlusCircle,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Vote,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import Skeleton from 'react-loading-skeleton';
import { useTranslations } from 'next-intl';
import type {
  DecisionPoll,
  FundConfig,
  HalalProject,
  QardHasanRequest,
  PollAudience,
  PollBallotMode,
  PublicUser,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { formatDateTime, formatMoney, shortHash } from '../../utils/format.ts';
import { ActionModal, type ActionModalDetailItem } from '../forms/ActionModal.tsx';
import {
  PollAudienceControls,
  type VoterAudienceSelection,
} from './PollAudienceControls.tsx';
import { StatusText } from '../layout/StatusText.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

interface VotingViewProps {
  qardHasans: QardHasanRequest[];
  projects: HalalProject[];
  polls?: DecisionPoll[];
  availableLiquidity?: number;
  config: FundConfig | null;
  user: PublicUser;
  loading: boolean;
  isCommitteeStaff?: boolean;
  isShuraMember?: boolean;
  onRefresh: () => Promise<void>;
  onViewMemberProfile?: (userId: string) => void;
}

type CategoryFilter = 'all' | 'qardHasans' | 'polls' | 'investments';
type StatusView = 'active' | 'needs_vote' | 'completed';

interface CountdownProps {
  deadlineIso?: string;
}

/** Isolated timer component so second-by-second ticks never re-render the full ballot desk. */
function VoteDeadlineCountdown({ deadlineIso }: CountdownProps) {
  const t = useTranslations('Voting');
  const [tick, setTick] = useState<number>(0);

  useEffect(() => {
    if (!deadlineIso) return undefined;
    const targetMs = new Date(deadlineIso).getTime();
    if (!Number.isFinite(targetMs)) return undefined;
    setTick(Date.now());
    if (targetMs <= Date.now()) return undefined;
    const id = window.setInterval(() => {
      const now = Date.now();
      setTick(now);
      if (now >= targetMs) window.clearInterval(id);
    }, 1000);
    return () => window.clearInterval(id);
  }, [deadlineIso]);

  if (!deadlineIso) return <>{t('noDeadline')}</>;
  if (!tick) return <>{t('loading')}</>;
  const ms = new Date(deadlineIso).getTime() - tick;
  if (ms <= 0) return <>{t('deadlinePassed')}</>;
  const totalSec = Math.floor(ms / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return <>{t('countdownDHMS', { d, h, m, s })}</>;
  if (h > 0) return <>{t('countdownHMS', { h, m, s })}</>;
  return <>{t('countdownMS', { m, s })}</>;
}

const SURFACE_CARD =
  'amanah-card-slate backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/[0.04] rounded-2xl transition-all duration-200';
const INPUT_BASE =
  'w-full min-h-[44px] sm:min-h-[38px] px-3 py-2 text-[13px] rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#01131B] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600/60 transition-colors';

export function VotingView({
  qardHasans,
  projects,
  polls = [],
  availableLiquidity,
  config,
  user,
  loading,
  isCommitteeStaff = false,
  isShuraMember = false,
  onRefresh,
  onViewMemberProfile,
}: VotingViewProps) {
  const t = useTranslations('Voting');
  const tCommon = useTranslations('Common');
  const tStatus = useTranslations('Status');
  const toast = useToast();

  const ccy = config?.currency || 'BDT';
  const isAdmin = user.role === 'admin';
  const isStaff = isAdmin || isCommitteeStaff;
  const isVerifiedMember = user.status === 'active';
  const canCastBallot = isVerifiedMember && !isAdmin;
  const canCastQardHasanBallot = isVerifiedMember && !isAdmin && isShuraMember;
  const canCreatePoll = isVerifiedMember && !isAdmin && isShuraMember;
  const canSeeQardHasanSection = isShuraMember || isAdmin;

  const formatCategory = (cat: DecisionPoll['category']) => {
    if (cat === 'policy') return t('catPolicy');
    if (cat === 'qard_hasan') return t('catQardHasan');
    if (cat === 'project') return t('catProject');
    return t('catGeneral');
  };

  const formatPollAudience = (aud: PollAudience | undefined, count?: number) => {
    if (aud === 'shura_committee') return t('pollAudienceShura');
    if (aud === 'accounts_committee') return t('pollAudienceAccounts');
    if (aud === 'selected_members') {
      return typeof count === 'number'
        ? t('audienceSelectedCount', { count })
        : t('pollAudienceSelected');
    }
    return t('pollAudienceAllMembers');
  };

  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [statusView, setStatusView] = useState<StatusView>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [comments, setComments] = useState<Record<string, string>>({});
  const [pollChoices, setPollChoices] = useState<Record<string, string>>({});
  const [expandedAdminLedgers, setExpandedAdminLedgers] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [modal, setModal] = useState<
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
        run: (inputValue: string) => Promise<void>;
      }
    | {
        mode: 'notice';
        tone: 'emerald' | 'amber' | 'red' | 'slate';
        title: string;
        description: string;
        details?: ActionModalDetailItem[];
      }
    | null
  >(null);
  const [modalBusy, setModalBusy] = useState(false);

  const [nowTick, setNowTick] = useState<number>(0);
  useEffect(() => {
    setNowTick(Date.now());
    const intervalId = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(intervalId);
  }, []);

  // Poll composer state (Shura members)
  const [showCreatePoll, setShowCreatePoll] = useState(false);
  const [pollTitle, setPollTitle] = useState('');
  const [pollDescription, setPollDescription] = useState('');
  const [pollCategory, setPollCategory] = useState<DecisionPoll['category']>('general');
  const [pollOptionsText, setPollOptionsText] = useState('Approve\nReject\nAbstain');
  const [pollClosesAt, setPollClosesAt] = useState('');
  const [pollBallotMode, setPollBallotMode] = useState<PollBallotMode>('secret');
  const [pollVisibilityAudience, setPollVisibilityAudience] =
    useState<PollAudience>('all_members');
  const [pollVisibilityMemberIds, setPollVisibilityMemberIds] = useState<string[]>([]);
  const [pollVoterSelection, setPollVoterSelection] =
    useState<VoterAudienceSelection>('same_as_viewers');
  const [pollVoterMemberIds, setPollVoterMemberIds] = useState<string[]>([]);
  const [creatingPoll, setCreatingPoll] = useState(false);
  const [rewritingPoll, setRewritingPoll] = useState(false);

  function toggleAdminLedger(id: string) {
    setExpandedAdminLedgers((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function handleQardHasanVote(qardHasanId: string, decision: 'upvote' | 'downvote') {
    if (isAdmin) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('adminRestrictedTitle'),
        description: t('adminRestrictedDesc'),
      });
      return;
    }
    if (!isVerifiedMember) {
      setModal({
        mode: 'notice',
        tone: 'amber',
        title: t('verifiedRequiredTitle'),
        description: t('verifiedRequiredDesc'),
      });
      return;
    }
    const qardHasan = qardHasans.find((l) => l.id === qardHasanId);
    if (qardHasan?.voteDeadlineAt && new Date(qardHasan.voteDeadlineAt).getTime() < Date.now()) {
      setModal({
        mode: 'notice',
        tone: 'amber',
        title: t('deadlinePassedTitle'),
        description: t('deadlinePassedDesc'),
      });
      return;
    }
    const isChange = Boolean(qardHasan?.votes.some((v) => v.isSelf || v.voterId === user.id));
    const choiceLabel = decision === 'upvote' ? t('upvote') : t('downvote');
    setModal({
      mode: 'confirm',
      tone: decision === 'upvote' ? 'emerald' : 'red',
      title: isChange
        ? t('changeBallotTitle', { choice: choiceLabel })
        : t('castSecretBallotTitle', { choice: choiceLabel }),
      description: isChange ? t('changeBallotDesc') : t('castBallotDesc'),
      details: [
        { label: t('detailQardHasanId'), value: qardHasanId },
        ...(qardHasan
          ? [
              { label: t('detailApplicant'), value: `${qardHasan.borrowerName} (${qardHasan.borrowerCode})` },
              { label: t('detailAmount'), value: formatMoney(qardHasan.amount, ccy) },
              { label: t('detailPurpose'), value: qardHasan.purpose },
              {
                label: t('detailRepayment'),
                value: `${qardHasan.installmentMonths} × ${formatMoney(qardHasan.monthlyInstallment, ccy)}`,
              },
            ]
          : []),
        { label: t('detailBallotChoice'), value: choiceLabel },
      ],
      confirmLabel: isChange
        ? decision === 'upvote'
          ? t('changeToUpvote')
          : t('changeToDownvote')
        : decision === 'upvote'
          ? t('confirmUpvote')
          : t('confirmDownvote'),
      run: async () => {
        setBusyId(qardHasanId);
        try {
          await api.voteQardHasan(qardHasanId, decision, comments[qardHasanId]);
          setModal(null);
          await onRefresh();
          toast.success(
            isChange ? t('ballotUpdatedTitle') : t('secretBallotRecordedTitle'),
            isChange
              ? t('ballotUpdatedDesc', { qardHasanId, choice: choiceLabel })
              : t('ballotRecordedDesc', { qardHasanId, choice: choiceLabel })
          );
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('voteFailedTitle'),
            description: err instanceof Error ? err.message : t('voteFailedDesc'),
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function handleExtendDeadline(qardHasanId: string) {
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('extendDeadlineTitle'),
      description: t('extendDeadlineDesc'),
      details: [{ label: t('detailQardHasanId'), value: qardHasanId }],
      inputLabel: t('additionalHoursLabel'),
      inputPlaceholder: t('additionalHoursPlaceholder'),
      inputRequired: true,
      confirmLabel: t('extendDeadlineBtn'),
      run: async (hoursInput) => {
        const hours = Math.min(720, Math.max(1, Math.round(Number(hoursInput) || 24)));
        setBusyId(`extend-${qardHasanId}`);
        try {
          await api.extendQardHasanVoteDeadline(qardHasanId, hours);
          setModal(null);
          await onRefresh();
          toast.success(
            t('deadlineExtendedTitle'),
            t('deadlineExtendedDesc', { qardHasanId, hours })
          );
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('extendFailedTitle'),
            description: err instanceof Error ? err.message : t('extendFailedDesc'),
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function handleRevealQardHasanVote(qardHasanId: string) {
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('revealQardHasanTitle'),
      description: t('revealQardHasanDesc'),
      details: [{ label: t('detailQardHasanId'), value: qardHasanId }],
      confirmLabel: t('stopRevealBtn'),
      run: async () => {
        setBusyId(`reveal-${qardHasanId}`);
        try {
          const res = await api.revealQardHasanVote(qardHasanId);
          setModal(null);
          await onRefresh();
          const statusDisplay = tStatus.has(res.qardHasan.status as never)
            ? tStatus(res.qardHasan.status as never)
            : res.qardHasan.status.replace(/_/g, ' ');
          toast.success(
            t('ballotRevealedTitle'),
            t('ballotRevealedDesc', { qardHasanId, status: statusDisplay })
          );
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('revealFailedTitle'),
            description: err instanceof Error ? err.message : t('revealQardHasanFailedDesc'),
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function handleProjectVote(projectId: string, decision: 'yes' | 'no') {
    if (isAdmin) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('adminRestrictedTitle'),
        description: t('adminRestrictedDesc'),
      });
      return;
    }
    const proj = projects.find((p) => p.id === projectId);
    const choiceLabel = decision === 'yes' ? t('yesLabel') : t('noLabel');
    setModal({
      mode: 'confirm',
      tone: decision === 'yes' ? 'emerald' : 'red',
      title: t('sealInvestmentTitle', { choice: choiceLabel }),
      description: t('sealInvestmentDesc'),
      details: [
        ...(proj ? [{ label: t('detailProject'), value: proj.title }] : []),
        { label: t('detailDecision'), value: choiceLabel },
      ],
      confirmLabel: decision === 'yes' ? t('confirmVoteYes') : t('confirmVoteNo'),
      run: async () => {
        setBusyId(projectId);
        try {
          const res = await api.voteHalalProject(projectId, decision, comments[projectId]);
          setModal(null);
          await onRefresh();
          toast.success(
            t('investmentSealedTitle'),
            t('investmentSealedDesc', { choice: choiceLabel, title: res.project.title })
          );
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('ballotFailedTitle'),
            description: err instanceof Error ? err.message : t('placementVoteFailedDesc'),
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function handleRevealProjectVote(projectId: string) {
    const proj = projects.find((p) => p.id === projectId);
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('revealProjectTitle'),
      description: t('revealProjectDesc'),
      details: [{ label: t('detailProposal'), value: proj?.title || projectId }],
      confirmLabel: t('stopRevealBtn'),
      run: async () => {
        setBusyId(`reveal-proj-${projectId}`);
        try {
          const res = await api.revealHalalProjectVote(projectId);
          setModal(null);
          await onRefresh();
          toast.success(
            t('investmentRevealedTitle'),
            t('investmentRevealedDesc', { title: res.project.title })
          );
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('revealFailedTitle'),
            description: err instanceof Error ? err.message : t('revealProjectFailedDesc'),
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function handlePollVote(pollId: string) {
    const optionId = pollChoices[pollId];
    if (!optionId) {
      setModal({
        mode: 'notice',
        tone: 'amber',
        title: t('selectOptionTitle'),
        description: t('selectOptionDesc'),
      });
      return;
    }
    const poll = polls.find((p) => p.id === pollId);
    const isOpenPoll = poll?.ballotMode === 'open';
    const optionLabel = poll?.options.find((o) => o.id === optionId)?.label || optionId;
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('submitDecisionBallotTitle'),
      description: isOpenPoll ? t('submitOpenBallotDesc') : t('submitDecisionBallotDesc'),
      details: [
        { label: t('detailPoll'), value: poll?.title || pollId },
        {
          label: t('pollPrivacyDetailLabel'),
          value: isOpenPoll ? t('openPollBadge') : t('secretPollBadge'),
        },
        { label: t('detailSelectedOption'), value: optionLabel },
      ],
      confirmLabel: isOpenPoll ? t('castOpenVoteBtn') : t('castSecretVoteBtn'),
      run: async () => {
        setBusyId(`poll-${pollId}`);
        try {
          await api.votePoll(pollId, optionId, comments[pollId]);
          setModal(null);
          await onRefresh();
          toast.success(t('decisionRecordedTitle'), t('decisionRecordedDesc'));
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('pollVoteFailedTitle'),
            description: err instanceof Error ? err.message : t('pollVoteFailedDesc'),
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function handleRevealPoll(pollId: string) {
    const poll = polls.find((p) => p.id === pollId);
    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('revealPollTitle'),
      description: t('revealPollDesc'),
      details: [{ label: t('detailPoll'), value: poll?.title || pollId }],
      confirmLabel: t('closeRevealPollBtn'),
      run: async () => {
        setBusyId(`reveal-poll-${pollId}`);
        try {
          await api.revealPoll(pollId);
          setModal(null);
          await onRefresh();
          toast.success(t('pollRevealedTitle'), t('pollRevealedDesc'));
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('revealFailedTitle'),
            description: err instanceof Error ? err.message : t('revealPollFailedDesc'),
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function handleCreatePoll(e: FormEvent) {
    e.preventDefault();
    if (!canCreatePoll) return;
    const parsedOptions = pollOptionsText
      .split(/\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (pollTitle.trim().length < 3 || parsedOptions.length < 2) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('invalidPollTitle'),
        description: t('invalidPollDesc'),
      });
      return;
    }
    if (pollVisibilityAudience === 'selected_members' && pollVisibilityMemberIds.length === 0) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('selectViewersErrorTitle'),
        description: t('selectViewersErrorDesc'),
      });
      return;
    }
    const resolvedVoterAudience: PollAudience =
      pollVoterSelection === 'same_as_viewers' ? pollVisibilityAudience : pollVoterSelection;
    const resolvedVoterMemberIds =
      pollVoterSelection === 'same_as_viewers' ? pollVisibilityMemberIds : pollVoterMemberIds;
    if (resolvedVoterAudience === 'selected_members' && resolvedVoterMemberIds.length === 0) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('selectVotersErrorTitle'),
        description: t('selectVotersErrorDesc'),
      });
      return;
    }
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('launchPollTitle'),
      description: t('launchPollDesc'),
      details: [
        { label: t('detailTitle'), value: pollTitle.trim() },
        { label: t('detailCategory'), value: formatCategory(pollCategory) },
        {
          label: t('pollPrivacyDetailLabel'),
          value: pollBallotMode === 'open' ? t('openPollBadge') : t('secretPollBadge'),
        },
        {
          label: t('whoCanSeePollLabel'),
          value: formatPollAudience(pollVisibilityAudience, pollVisibilityMemberIds.length),
        },
        {
          label: t('whoCanVotePollLabel'),
          value: formatPollAudience(resolvedVoterAudience, resolvedVoterMemberIds.length),
        },
        { label: t('detailOptions'), value: parsedOptions.join(' / ') },
      ],
      confirmLabel: t('launchPollBtn'),
      run: async () => {
        setCreatingPoll(true);
        try {
          await api.createPoll({
            title: pollTitle.trim(),
            description: pollDescription.trim(),
            category: pollCategory,
            options: parsedOptions,
            closesAt: pollClosesAt ? new Date(pollClosesAt).toISOString() : undefined,
            ballotMode: pollBallotMode,
            visibilityAudience: pollVisibilityAudience,
            visibilityMemberIds:
              pollVisibilityAudience === 'selected_members' ? pollVisibilityMemberIds : undefined,
            voterAudience: resolvedVoterAudience,
            voterMemberIds:
              resolvedVoterAudience === 'selected_members' ? resolvedVoterMemberIds : undefined,
          });
          setPollTitle('');
          setPollDescription('');
          setPollClosesAt('');
          setPollBallotMode('secret');
          setPollVisibilityAudience('all_members');
          setPollVisibilityMemberIds([]);
          setPollVoterSelection('same_as_viewers');
          setPollVoterMemberIds([]);
          setShowCreatePoll(false);
          setModal(null);
          await onRefresh();
          toast.success(t('pollLaunchedTitle'), t('pollLaunchedDesc'));
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('pollCreateFailedTitle'),
            description: err instanceof Error ? err.message : t('pollCreateFailedDesc'),
          });
        } finally {
          setCreatingPoll(false);
        }
      },
    });
  }

  function handleDisburse(qardHasanId: string) {
    const qardHasan = qardHasans.find((l) => l.id === qardHasanId);
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('disburseTitle'),
      description: t('disburseDesc'),
      details: [
        { label: t('detailQardHasanId'), value: qardHasanId },
        ...(qardHasan
          ? [
              { label: t('detailBorrower'), value: `${qardHasan.borrowerName} (${qardHasan.borrowerCode})` },
              { label: t('detailPrincipal'), value: formatMoney(qardHasan.amount, ccy) },
            ]
          : []),
      ],
      confirmLabel: t('confirmDisburseBtn'),
      inputLabel: t('disburseTxLabel'),
      inputPlaceholder: t('disburseTxPlaceholder'),
      inputRequired: false,
      run: async (txInput) => {
        setBusyId(qardHasanId);
        try {
          await api.disburseQardHasan(
            qardHasanId,
            txInput.trim() ? { transactionNumber: txInput.trim() } : undefined
          );
          await onRefresh();
          setModal({
            mode: 'notice',
            tone: 'emerald',
            title: t('disbursedTitle'),
            description: t('disbursedDesc', { qardHasanId }),
          });
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('disburseFailedTitle'),
            description: err instanceof Error ? err.message : t('disburseFailedDesc'),
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const {
    allOpenQardHasans,
    allOpenPolls,
    allOpenProjects,
    closedQardHasans,
    closedPolls,
    closedProjects,
    filteredOpenQardHasans,
    filteredOpenPolls,
    filteredOpenProjects,
    filteredClosedQardHasans,
    filteredClosedPolls,
    filteredClosedProjects,
    totalOpenCount,
    totalCompletedCount,
    actionNeededCount,
    totalVotesCastOpen,
  } = useMemo(() => {
    const matches = (parts: Array<string | undefined | null>) => {
      if (!normalizedQuery) return true;
      return parts.some((p) => (p ? p.toLowerCase().includes(normalizedQuery) : false));
    };

    const openQardHasansRaw = canSeeQardHasanSection
      ? qardHasans.filter(
          (l) => l.status === 'pending_vote' || l.status === 'approved_pending_disbursement'
        )
      : [];
    const openPollsRaw = polls.filter((p) => p.status === 'open');
    const openProjectsRaw = projects.filter((p) => p.votingStatus === 'open');

    const closedQardHasansRaw = canSeeQardHasanSection
      ? qardHasans.filter(
          (l) =>
            l.status !== 'pending_vote' &&
            l.status !== 'approved_pending_disbursement' &&
            l.status !== 'pending_manager_review'
        )
      : [];
    const closedPollsRaw = polls.filter((p) => p.status !== 'open');
    const closedProjectsRaw = projects.filter((p) => p.votingStatus !== 'open');

    const needsVoteQardHasan = (l: QardHasanRequest) => {
      if (isAdmin) return l.status === 'pending_vote' && !l.voteResultRevealed;
      if (!canCastQardHasanBallot) return false;
      const expired = Boolean(l.voteDeadlineAt && new Date(l.voteDeadlineAt).getTime() < nowTick);
      const voted = l.votes.some((v) => v.isSelf || v.voterId === user.id);
      return l.status === 'pending_vote' && !l.voteResultRevealed && !expired && !voted;
    };

    const needsVotePoll = (p: DecisionPoll) => {
      if (isAdmin) return !p.voteResultRevealed;
      const eligible = canCastBallot && (p.canViewerVote ?? true);
      const voted = p.votes.some((v) => v.isSelf || v.voterId === user.id);
      return p.status === 'open' && !p.voteResultRevealed && eligible && !voted;
    };

    const needsVoteProject = (p: HalalProject) => {
      if (isAdmin) return !p.voteResultRevealed;
      const voted = p.votes.some((v) => v.isSelf || v.voterId === user.id);
      return p.votingStatus === 'open' && !p.voteResultRevealed && canCastBallot && !voted;
    };

    const fOpenQardHasans = openQardHasansRaw.filter(
      (l) =>
        matches([l.applicationId, l.id, l.borrowerName, l.borrowerCode, l.purpose]) &&
        (statusView !== 'needs_vote' || needsVoteQardHasan(l))
    );
    const fOpenPolls = openPollsRaw.filter(
      (p) =>
        matches([p.id, p.title, p.description, p.createdByName, p.category]) &&
        (statusView !== 'needs_vote' || needsVotePoll(p))
    );
    const fOpenProjects = openProjectsRaw.filter(
      (p) =>
        matches([p.id, p.title, p.sector, p.shariahStructure, p.shariahScholarNote]) &&
        (statusView !== 'needs_vote' || needsVoteProject(p))
    );

    const fClosedQardHasans = closedQardHasansRaw.filter((l) =>
      matches([l.applicationId, l.id, l.borrowerName, l.borrowerCode, l.purpose])
    );
    const fClosedPolls = closedPollsRaw.filter((p) =>
      matches([p.id, p.title, p.description, p.createdByName, p.category])
    );
    const fClosedProjects = closedProjectsRaw.filter((p) =>
      matches([p.id, p.title, p.sector, p.shariahStructure, p.shariahScholarNote])
    );

    const actionCount =
      openQardHasansRaw.filter(needsVoteQardHasan).length +
      openPollsRaw.filter(needsVotePoll).length +
      openProjectsRaw.filter(needsVoteProject).length;

    const votesSum =
      openQardHasansRaw.reduce((acc, l) => acc + (l.totalVotesCast ?? l.votes.length), 0) +
      openPollsRaw.reduce((acc, p) => acc + (p.totalVotesCast ?? p.votes.length), 0) +
      openProjectsRaw.reduce((acc, p) => acc + (p.totalVotesCast ?? p.votes.length), 0);

    return {
      allOpenQardHasans: openQardHasansRaw,
      allOpenPolls: openPollsRaw,
      allOpenProjects: openProjectsRaw,
      closedQardHasans: closedQardHasansRaw,
      closedPolls: closedPollsRaw,
      closedProjects: closedProjectsRaw,
      filteredOpenQardHasans: fOpenQardHasans,
      filteredOpenPolls: fOpenPolls,
      filteredOpenProjects: fOpenProjects,
      filteredClosedQardHasans: fClosedQardHasans,
      filteredClosedPolls: fClosedPolls,
      filteredClosedProjects: fClosedProjects,
      totalOpenCount: openQardHasansRaw.length + openPollsRaw.length + openProjectsRaw.length,
      totalCompletedCount:
        closedQardHasansRaw.length + closedPollsRaw.length + closedProjectsRaw.length,
      actionNeededCount: actionCount,
      totalVotesCastOpen: votesSum,
    };
  }, [
    qardHasans,
    polls,
    projects,
    canSeeQardHasanSection,
    canCastBallot,
    canCastQardHasanBallot,
    isAdmin,
    normalizedQuery,
    statusView,
    nowTick,
    user.id,
  ]);

  const showQardHasans =
    canSeeQardHasanSection && (categoryFilter === 'all' || categoryFilter === 'qardHasans');
  const showPolls = categoryFilter === 'all' || categoryFilter === 'polls';
  const showInvestments = categoryFilter === 'all' || categoryFilter === 'investments';

  const visibleActiveCount =
    (showQardHasans ? filteredOpenQardHasans.length : 0) +
    (showPolls ? filteredOpenPolls.length : 0) +
    (showInvestments ? filteredOpenProjects.length : 0);

  const visibleArchiveCount =
    (showQardHasans ? filteredClosedQardHasans.length : 0) +
    (showPolls ? filteredClosedPolls.length : 0) +
    (showInvestments ? filteredClosedProjects.length : 0);

  const roleContextLabel = isAdmin
    ? t('roleAdminAudit')
    : !isVerifiedMember
      ? t('roleReadOnly')
      : isShuraMember
        ? t('roleShuraVoter')
        : t('roleMemberVoter');

  const categoryTabs: Array<{ id: CategoryFilter; label: string }> = [
    { id: 'all', label: t('tabAll') },
    ...(canSeeQardHasanSection
      ? [
          {
            id: 'qardHasans' as const,
            label: t('tabQardHasansCount', { count: allOpenQardHasans.length }),
          },
        ]
      : []),
    { id: 'polls', label: t('tabPollsCount', { count: allOpenPolls.length }) },
    { id: 'investments', label: t('tabInvestmentsCount', { count: allOpenProjects.length }) },
  ];

  const statusTabs: Array<{ id: StatusView; label: string }> = [
    { id: 'active', label: t('statusAll') },
    { id: 'needs_vote', label: t('statusNeedsVote') },
    { id: 'completed', label: t('statusArchive') },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22 }}
      className="space-y-5"
    >
      {/* Unified Header + Executive Governance KPI Strip */}
      <section className="amanah-card-emerald backdrop-blur-xl border ring-1 ring-inset ring-white/80 dark:ring-white/5 rounded-2xl overflow-hidden transition-all duration-200">
        <div className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                {roleContextLabel}
              </span>
              {isAdmin && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-sky-700 dark:text-sky-400 font-medium">
                    {t('adminAuditBannerTitle')}
                  </span>
                </>
              )}
            </div>
            <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
              {t('mainHeading')}
            </h2>
            <p className="text-[13px] text-slate-600 dark:text-slate-300/90 max-w-2xl leading-relaxed">
              {t('mainSubtitle')}
            </p>
          </div>

          {canCreatePoll && (
            <button
              type="button"
              onClick={() => setShowCreatePoll((v) => !v)}
              className="w-full sm:w-auto justify-center min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-800 hover:from-emerald-700 hover:to-emerald-900 dark:from-emerald-600 dark:to-emerald-700 dark:hover:from-emerald-500 dark:hover:to-emerald-600 text-white text-xs font-medium shadow-sm shadow-emerald-700/25 inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 transition-all active:scale-[0.98]"
            >
              {showCreatePoll ? (
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{showCreatePoll ? t('closePollForm') : t('initiateDecisionPoll')}</span>
            </button>
          )}
        </div>

        {/* Hairline-divided 4-column semantic KPI strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-emerald-200/70 dark:border-emerald-900/50 bg-white/60 dark:bg-[#01141C]/45">
          {[
            {
              label: t('kpiOpenBallots'),
              value: totalOpenCount,
              valueClass: 'text-sky-700 dark:text-sky-300',
              labelClass: 'text-sky-800/80 dark:text-sky-300/80',
            },
            {
              label: isAdmin ? t('kpiAwaitingReveal') : t('kpiActionNeeded'),
              value: actionNeededCount,
              valueClass:
                actionNeededCount > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-700 dark:text-slate-300',
              labelClass: 'text-amber-800/80 dark:text-amber-300/80',
            },
            {
              label: t('kpiVotesCast'),
              value: totalVotesCastOpen,
              valueClass: 'text-violet-700 dark:text-violet-300',
              labelClass: 'text-violet-800/80 dark:text-violet-300/80',
            },
            {
              label: t('kpiCompleted'),
              value: totalCompletedCount,
              valueClass: 'text-emerald-700 dark:text-emerald-400',
              labelClass: 'text-emerald-800/80 dark:text-emerald-300/80',
            },
          ].map((stat, idx) => (
            <div
              key={stat.label}
              className={`px-5 py-3.5 ${
                idx % 2 === 1
                  ? 'border-l border-emerald-200/60 dark:border-[#123342]/80'
                  : ''
              } ${
                idx >= 2
                  ? 'border-t lg:border-t-0 lg:border-l border-emerald-200/60 dark:border-[#123342]/80'
                  : ''
              }`}
            >
              <div className={`text-xs font-medium truncate ${stat.labelClass}`}>
                {stat.label}
              </div>
              <div
                className={`mt-1 text-2xl font-semibold font-mono tabular-nums tracking-tight ${stat.valueClass}`}
              >
                {loading ? '—' : stat.value}
              </div>
            </div>
          ))}
        </div>

        {/* Collapsible Poll Composer Drawer */}
        <AnimatePresence initial={false}>
          {canCreatePoll && showCreatePoll && (
            <motion.form
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.22 }}
              onSubmit={handleCreatePoll}
              className="border-t border-slate-200/80 dark:border-[#123342]/80 bg-slate-50/70 dark:bg-[#01141C]/65 overflow-hidden"
            >
              <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="poll-title"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {t('pollTitleLabel')}
                  </label>
                  <input
                    id="poll-title"
                    type="text"
                    required
                    value={pollTitle}
                    onChange={(e) => setPollTitle(e.target.value)}
                    placeholder={t('pollTitlePlaceholder')}
                    className={INPUT_BASE}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="poll-category"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {t('pollCategoryLabel')}
                    </label>
                    <select
                      id="poll-category"
                      value={pollCategory}
                      onChange={(e) => setPollCategory(e.target.value as DecisionPoll['category'])}
                      className={INPUT_BASE}
                    >
                      <option value="general">{t('catGeneral')}</option>
                      <option value="policy">{t('catPolicy')}</option>
                      <option value="qard_hasan">{t('catQardHasan')}</option>
                      <option value="project">{t('catProject')}</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="poll-closes"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {t('pollClosingLabel')}
                    </label>
                    <input
                      id="poll-closes"
                      type="datetime-local"
                      value={pollClosesAt}
                      onChange={(e) => setPollClosesAt(e.target.value)}
                      className={INPUT_BASE}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="poll-desc"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {t('pollContextLabel')}
                  </label>
                  <textarea
                    id="poll-desc"
                    rows={3}
                    value={pollDescription}
                    onChange={(e) => setPollDescription(e.target.value)}
                    placeholder={t('pollContextPlaceholder')}
                    className={`${INPUT_BASE} min-h-[84px]`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="poll-opts"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {t('pollOptionsLabel')}
                  </label>
                  <textarea
                    id="poll-opts"
                    rows={3}
                    required
                    value={pollOptionsText}
                    onChange={(e) => setPollOptionsText(e.target.value)}
                    className={`${INPUT_BASE} min-h-[84px] font-mono`}
                  />
                </div>

                <PollAudienceControls
                  idPrefix="voting-poll"
                  ballotMode={pollBallotMode}
                  onBallotModeChange={setPollBallotMode}
                  visibilityAudience={pollVisibilityAudience}
                  onVisibilityAudienceChange={setPollVisibilityAudience}
                  visibilityMemberIds={pollVisibilityMemberIds}
                  onVisibilityMemberIdsChange={setPollVisibilityMemberIds}
                  voterSelection={pollVoterSelection}
                  onVoterSelectionChange={setPollVoterSelection}
                  voterMemberIds={pollVoterMemberIds}
                  onVoterMemberIdsChange={setPollVoterMemberIds}
                />

                <div className="md:col-span-2 pt-2 border-t border-slate-200/70 dark:border-[#123342]/70 grid grid-cols-2 sm:flex sm:flex-wrap justify-end gap-2 [&>button]:min-h-[44px] sm:[&>button]:min-h-[38px] [&>button]:justify-center">
                  <button
                    type="button"
                    disabled={creatingPoll || rewritingPoll}
                    onClick={async () => {
                      if (!pollTitle.trim() && !pollDescription.trim()) {
                        setModal({
                          mode: 'notice',
                          tone: 'amber',
                          title: t('enterDraftFirstTitle'),
                          description: t('enterDraftFirstDesc'),
                        });
                        return;
                      }
                      setRewritingPoll(true);
                      try {
                        const res = await api.rewriteWithAi({
                          context: 'poll',
                          title: pollTitle.trim() ? pollTitle : undefined,
                          text: pollDescription.trim() || pollTitle.trim(),
                          tone: 'clear',
                        });
                        if (res.result.rewrittenTitle && pollTitle.trim()) {
                          setPollTitle(res.result.rewrittenTitle);
                        }
                        if (pollDescription.trim()) {
                          setPollDescription(res.result.rewrittenText);
                        }
                      } catch (err) {
                        setModal({
                          mode: 'notice',
                          tone: 'red',
                          title: t('aiRewriteUnavailableTitle'),
                          description:
                            err instanceof Error ? err.message : t('aiRewriteUnavailableDesc'),
                        });
                      } finally {
                        setRewritingPoll(false);
                      }
                    }}
                    className="col-span-2 sm:col-span-1 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#021923] hover:bg-slate-50 dark:hover:bg-[#052735] text-xs font-medium text-emerald-700 dark:text-emerald-400 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{rewritingPoll ? t('rewriting') : t('aiRewrite')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCreatePoll(false)}
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-[#163948] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#052735] cursor-pointer whitespace-nowrap"
                  >
                    {tCommon('cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={creatingPoll}
                    className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors"
                  >
                    {creatingPoll
                      ? t('launching')
                      : pollBallotMode === 'open'
                        ? t('launchOpenPoll')
                        : t('launchSecretPoll')}
                  </button>
                </div>
              </div>
            </motion.form>
          )}
        </AnimatePresence>
      </section>

      {/* Role / Restriction Notices */}
      {isAdmin && (
        <div
          role="note"
          className="amanah-card-sky backdrop-blur-xl px-4 py-3 rounded-xl border text-xs text-sky-900 dark:text-sky-100 flex items-center gap-2.5"
        >
          <Lock className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
          <span>
            <strong className="font-semibold">{t('adminAuditBannerTitle')}</strong>{' '}
            {t('adminAuditBannerDesc')}
          </span>
        </div>
      )}

      {!isVerifiedMember && !isAdmin && (
        <div
          role="alert"
          className="amanah-card-amber backdrop-blur-xl px-4 py-3 rounded-xl border text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2.5"
        >
          <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
          <span>
            {t('restrictedAccountPrefix')}{' '}
            <strong>
              {tStatus.has(user.status as never)
                ? tStatus(user.status as never)
                : user.status.replace(/_/g, ' ')}
            </strong>
            .
          </span>
        </div>
      )}

      {/* Workspace Filter & Search Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 min-w-0">
          {/* Status View Segmented Control */}
          <div
            role="tablist"
            aria-label={t('mainHeading')}
            className="flex flex-nowrap overflow-x-auto no-scrollbar items-center gap-1 p-1 rounded-xl bg-slate-100/95 dark:bg-[#01141C] border border-slate-200/80 dark:border-[#123342]"
          >
            {statusTabs.map((tab) => {
              const active = statusView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStatusView(tab.id)}
                  className={`relative px-3 py-1.5 min-h-[36px] sm:min-h-[32px] text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-emerald-800 dark:text-emerald-300'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="voting-status-tab"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded-lg bg-white dark:bg-[#052735] shadow-xs ring-1 ring-emerald-500/25"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Category Filter Segmented Control */}
          <div className="flex flex-nowrap overflow-x-auto no-scrollbar items-center gap-1 p-1 rounded-xl bg-slate-100/95 dark:bg-[#01141C] border border-slate-200/80 dark:border-[#123342]">
            {categoryTabs.map((tab) => {
              const active = categoryFilter === tab.id;
              const activeTextClass =
                tab.id === 'qardHasans'
                  ? 'text-amber-700 dark:text-amber-300'
                  : tab.id === 'polls'
                    ? 'text-violet-700 dark:text-violet-300'
                    : tab.id === 'investments'
                      ? 'text-teal-700 dark:text-teal-300'
                      : 'text-emerald-800 dark:text-emerald-300';
              const activeRingClass =
                tab.id === 'qardHasans'
                  ? 'ring-amber-500/30'
                  : tab.id === 'polls'
                    ? 'ring-violet-500/30'
                    : tab.id === 'investments'
                      ? 'ring-teal-500/30'
                      : 'ring-emerald-500/25';
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategoryFilter(tab.id)}
                  className={`relative px-3 py-1.5 min-h-[36px] sm:min-h-[32px] text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? activeTextClass
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="voting-category-tab"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className={`absolute inset-0 rounded-lg bg-white dark:bg-[#052735] shadow-xs ring-1 ${activeRingClass}`}
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Search Input */}
        <div className="relative w-full xl:w-72 shrink-0">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            className="w-full min-h-[42px] sm:min-h-[38px] pl-9 pr-8 py-2 text-xs rounded-xl border border-slate-200/90 dark:border-[#163948] bg-white dark:bg-[#021923] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600/60"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label={t('clearSearch')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      {loading ? (
        <div className="space-y-4">
          {[1, 2].map((i) => (
            <div key={i} className={`${SURFACE_CARD} p-5 sm:p-6`}>
              <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-6">
                <div className="space-y-3">
                  <Skeleton width={220} height={12} />
                  <Skeleton width="60%" height={22} />
                  <Skeleton width="90%" height={14} />
                  <Skeleton width="75%" height={14} />
                </div>
                <div className="lg:border-l lg:border-slate-200/70 dark:lg:border-[#123342]/70 lg:pl-6 space-y-3">
                  <Skeleton height={16} width="55%" />
                  <Skeleton height={8} />
                  <Skeleton height={38} />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : statusView !== 'completed' ? (
        <>
          {visibleActiveCount === 0 && (normalizedQuery || statusView === 'needs_vote') ? (
            <div className={`${SURFACE_CARD} px-6 py-12 text-center space-y-2`}>
              <div className="w-10 h-10 mx-auto rounded-full bg-slate-100 dark:bg-[#052735] flex items-center justify-center text-slate-500 dark:text-slate-400">
                {statusView === 'needs_vote' ? (
                  <ShieldCheck className="w-5 h-5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                ) : (
                  <Search className="w-5 h-5" aria-hidden="true" />
                )}
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {statusView === 'needs_vote' && !normalizedQuery
                  ? t('emptyNeedsVoteTitle')
                  : t('emptySearchTitle')}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {statusView === 'needs_vote' && !normalizedQuery
                  ? t('emptyNeedsVoteDesc')
                  : t('emptySearchDesc')}
              </p>
              {(normalizedQuery || statusView === 'needs_vote') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusView('active');
                  }}
                  className="mt-2 inline-flex items-center justify-center px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#163948] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#052735] cursor-pointer"
                >
                  {t('statusAll')}
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-7">
              {/* Section 1: Qard Hasan Loan Ballots (Shura & Admin) */}
              {showQardHasans && (statusView === 'active' || filteredOpenQardHasans.length > 0) && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between border-b border-amber-200/70 dark:border-amber-900/40 pb-2">
                    <h3 className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                      {t('qardHasanVotingHeading')}
                    </h3>
                    <span className="text-xs text-amber-700/80 dark:text-amber-300/80 font-mono tabular-nums font-medium">
                      {t('activeCount', { count: filteredOpenQardHasans.length })}
                    </span>
                  </div>

                  {filteredOpenQardHasans.length === 0 ? (
                    <div className={`${SURFACE_CARD} p-8 text-center text-xs text-slate-500 dark:text-slate-400`}>
                      {t('emptyQardHasans')}
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {filteredOpenQardHasans.map((qardHasan) => {
                        const isRevealed = Boolean(qardHasan.voteResultRevealed);
                        const canSeeTally = isRevealed || isAdmin;
                        const approveCount =
                          qardHasan.approveCount ??
                          qardHasan.votes.filter((v) => v.decision === 'approve').length;
                        const rejectCount =
                          qardHasan.rejectCount ??
                          qardHasan.votes.filter((v) => v.decision === 'reject').length;
                        const totalCast = qardHasan.totalVotesCast ?? qardHasan.votes.length;
                        const remainingNeeded = Math.max(0, qardHasan.requiredApprovals - approveCount);
                        const progressPct = Math.min(
                          100,
                          Math.round((approveCount / Math.max(1, qardHasan.requiredApprovals)) * 100)
                        );
                        const castProgressPct = Math.min(
                          100,
                          Math.round((totalCast / Math.max(1, qardHasan.totalEligibleVoters)) * 100)
                        );
                        const myVote = qardHasan.votes.find((v) => v.isSelf || v.voterId === user.id);
                        const adminLedger = qardHasan.adminVoteLedger || [];
                        const ledgerExpanded = Boolean(expandedAdminLedgers[qardHasan.id]);
                        const deadlinePassed = Boolean(
                          qardHasan.voteDeadlineAt && new Date(qardHasan.voteDeadlineAt).getTime() < nowTick
                        );
                        const votingOpen =
                          qardHasan.status === 'pending_vote' && !isRevealed && !deadlinePassed;

                        return (
                          <article
                            key={qardHasan.id}
                            className={`${
                              votingOpen
                                ? 'amanah-card-amber'
                                : isRevealed || qardHasan.status === 'approved_pending_disbursement'
                                  ? 'amanah-card-emerald'
                                  : 'amanah-card-slate'
                            } backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/[0.04] rounded-2xl p-5 sm:p-6 space-y-5 transition-all duration-200`}
                          >
                            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_312px] gap-6 items-start">
                              {/* Left: Proposal Brief */}
                              <div className="space-y-3 min-w-0">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                                    {qardHasan.applicationId || qardHasan.id}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{t('requestedAt', { date: formatDateTime(qardHasan.requestedAt) })}</span>
                                  <span aria-hidden="true">·</span>
                                  <StatusText status={qardHasan.status} />
                                  {!isRevealed && qardHasan.status === 'pending_vote' && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span
                                        className={`inline-flex items-center gap-1 font-medium ${
                                          deadlinePassed
                                            ? 'text-rose-700 dark:text-rose-400'
                                            : 'text-amber-700 dark:text-amber-300'
                                        }`}
                                      >
                                        <Lock className="w-3 h-3" aria-hidden="true" />
                                        <span>
                                          {deadlinePassed
                                            ? t('deadlinePassedBadge')
                                            : t('pollOngoingBadge')}
                                        </span>
                                      </span>
                                    </>
                                  )}
                                </div>

                                <h4 className="text-lg font-semibold text-slate-900 dark:text-white leading-snug text-balance">
                                  {onViewMemberProfile ? (
                                    <button
                                      type="button"
                                      onClick={() => onViewMemberProfile(qardHasan.borrowerId)}
                                      className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer text-left"
                                    >
                                      {qardHasan.borrowerName}
                                    </button>
                                  ) : (
                                    qardHasan.borrowerName
                                  )}{' '}
                                  <span className="text-slate-500 dark:text-slate-400 font-normal">
                                    ({qardHasan.borrowerCode})
                                  </span>
                                  <span className="mx-2 text-slate-300 dark:text-slate-600">·</span>
                                  <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                                    {formatMoney(qardHasan.amount, ccy)}
                                  </span>
                                </h4>

                                <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed max-w-2xl">
                                  {qardHasan.purpose}
                                </p>

                                {/* Compact Hairline Key-Value Brief */}
                                <dl className="pt-2 border-t border-slate-100 dark:border-[#123342]/70 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
                                  <div className="flex items-center justify-between gap-3 py-1 border-b border-slate-100/80 dark:border-[#123342]/50">
                                    <dt className="text-slate-500 dark:text-slate-400">
                                      {t('scheduleLabel')}
                                    </dt>
                                    <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                      {qardHasan.installmentMonths} × {formatMoney(qardHasan.monthlyInstallment, ccy)}
                                    </dd>
                                  </div>
                                  <div className="flex items-center justify-between gap-3 py-1 border-b border-slate-100/80 dark:border-[#123342]/50">
                                    <dt className="text-slate-500 dark:text-slate-400">
                                      {t('eligibilitySnapshotLabel')}
                                    </dt>
                                    <dd className="text-right font-medium text-slate-900 dark:text-slate-100 truncate">
                                      {qardHasan.eligibilitySnapshot?.eligible
                                        ? t('eligibleAtApplication')
                                        : qardHasan.eligibilitySnapshot?.reasons?.[0] || t('recordedFallback')}
                                    </dd>
                                  </div>
                                </dl>
                              </div>

                              {/* Right: Tally & Staff Action Rail */}
                              <aside className="lg:border-l border-t lg:border-t-0 border-slate-200/80 dark:border-[#123342]/80 pt-4 lg:pt-0 lg:pl-6 space-y-3">
                                {qardHasan.status === 'pending_vote' && !isRevealed && (
                                  <div className="flex items-center justify-between gap-2 text-xs pb-2.5 border-b border-slate-100 dark:border-[#123342]/70">
                                    <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                                      <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                                      <span>{t('deadlineLabel')}</span>
                                    </span>
                                    <span
                                      className={`font-mono tabular-nums font-semibold ${
                                        deadlinePassed
                                          ? 'text-rose-600 dark:text-rose-400'
                                          : 'text-slate-900 dark:text-white'
                                      }`}
                                    >
                                      <VoteDeadlineCountdown deadlineIso={qardHasan.voteDeadlineAt} />
                                    </span>
                                  </div>
                                )}

                                {canSeeTally ? (
                                  <div className="space-y-2">
                                    <div className="flex items-center justify-between text-xs">
                                      <span className="font-medium text-slate-700 dark:text-slate-300">
                                        {isRevealed ? t('revealedVoteResult') : t('adminConfidentialTally')}
                                      </span>
                                      <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                                        {t('upvotesProgress', {
                                          count: approveCount,
                                          required: qardHasan.requiredApprovals,
                                        })}
                                      </span>
                                    </div>
                                    <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-[#01141C] overflow-hidden">
                                      <motion.div
                                        initial={{ scaleX: 0 }}
                                        animate={{ scaleX: 1 }}
                                        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                                        className="h-full rounded-full bg-gradient-to-r from-emerald-700 to-emerald-500"
                                        style={{ width: `${progressPct}%`, originX: 0 }}
                                      />
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                                      <span className="text-emerald-700 dark:text-emerald-400">
                                        {t('upvotesCount', { count: approveCount })}
                                      </span>
                                      <span className="text-rose-700 dark:text-rose-400">
                                        {t('downvotesCount', { count: rejectCount })}
                                      </span>
                                      <span className="text-slate-500 dark:text-slate-400">
                                        {remainingNeeded > 0
                                          ? t('castOfActive', {
                                              cast: totalCast,
                                              eligible: qardHasan.totalEligibleVoters,
                                            })
                                          : t('quorumMetActive', {
                                              eligible: qardHasan.totalEligibleVoters,
                                            })}
                                      </span>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="space-y-2 text-xs">
                                    <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                                      <EyeOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                                      <span>{t('secretBallotHidden')}</span>
                                    </div>
                                    <div className="flex items-center justify-between">
                                      <span className="text-slate-500 dark:text-slate-400">
                                        {t('ballotsCastLabel')}
                                      </span>
                                      <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                                        {totalCast} / {qardHasan.totalEligibleVoters}
                                      </span>
                                    </div>
                                    <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-[#01141C] overflow-hidden">
                                      <motion.div
                                        initial={{ scaleX: 0 }}
                                        animate={{ scaleX: 1 }}
                                        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                                        className="h-full rounded-full bg-amber-500"
                                        style={{ width: `${castProgressPct}%`, originX: 0 }}
                                      />
                                    </div>
                                  </div>
                                )}

                                {isStaff && qardHasan.status === 'pending_vote' && !isRevealed && (
                                  <div className="space-y-2 pt-1">
                                    <button
                                      type="button"
                                      disabled={busyId === `extend-${qardHasan.id}`}
                                      onClick={() => handleExtendDeadline(qardHasan.id)}
                                      className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-2 rounded-xl border border-slate-200 dark:border-[#163948] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#052735] text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                                    >
                                      <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                                      <span>
                                        {busyId === `extend-${qardHasan.id}`
                                          ? t('extending')
                                          : t('extendDeadlineBtn')}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyId === `reveal-${qardHasan.id}`}
                                      onClick={() => void handleRevealQardHasanVote(qardHasan.id)}
                                      className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-2 rounded-xl bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                                    >
                                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>
                                        {busyId === `reveal-${qardHasan.id}`
                                          ? t('revealingResult')
                                          : t('stopVotingRevealResult')}
                                      </span>
                                    </button>
                                  </div>
                                )}
                              </aside>
                            </div>

                            {/* Admin-only Individual Audit Ledger */}
                            {isAdmin && adminLedger.length > 0 && (
                              <div className="pt-3 border-t border-slate-100 dark:border-[#123342]/70 space-y-2.5">
                                <button
                                  type="button"
                                  onClick={() => toggleAdminLedger(qardHasan.id)}
                                  className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>
                                    {ledgerExpanded
                                      ? t('hideAdminVoteLedger', { count: adminLedger.length })
                                      : t('inspectAdminVoteLedger', { count: adminLedger.length })}
                                  </span>
                                </button>
                                {ledgerExpanded && (
                                  <div className="divide-y divide-slate-100 dark:divide-[#123342]/70 bg-slate-50/75 dark:bg-[#01141C]/65 rounded-xl px-4">
                                    {adminLedger.map((v) => {
                                      const isUp = v.decision === 'approve';
                                      return (
                                        <div
                                          key={`${qardHasan.id}-${v.voterId}`}
                                          className="py-2.5 flex items-start justify-between gap-3 text-xs"
                                        >
                                          <div className="min-w-0 space-y-0.5">
                                            <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-white">
                                              {isUp ? (
                                                <ThumbsUp className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                                              ) : (
                                                <ThumbsDown className="w-3.5 h-3.5 text-rose-600 shrink-0" aria-hidden="true" />
                                              )}
                                              <span className="truncate">{v.voterName}</span>
                                              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                                {v.voterRole}
                                              </span>
                                            </div>
                                            {v.comment && (
                                              <p className="text-xs text-slate-600 dark:text-slate-400">
                                                &ldquo;{v.comment}&rdquo;
                                              </p>
                                            )}
                                          </div>
                                          <div className="text-right shrink-0">
                                            <div
                                              className={`font-semibold ${
                                                isUp
                                                  ? 'text-emerald-700 dark:text-emerald-400'
                                                  : 'text-rose-700 dark:text-rose-400'
                                              }`}
                                            >
                                              {isUp ? t('upvotedLabel') : t('downvotedLabel')}
                                            </div>
                                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                              {shortHash(v.signatureHash)}
                                            </div>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Non-Shura info strip */}
                            {qardHasan.status === 'pending_vote' &&
                              !isRevealed &&
                              !isAdmin &&
                              !canCastQardHasanBallot && (
                                <div className="pt-4 border-t border-slate-100 dark:border-[#123342]/70 text-xs text-slate-600 dark:text-slate-300">
                                  {t('qardHasanShuraOnlyNote')}
                                </div>
                              )}

                            {/* Shura Ballot Action Dock */}
                            {qardHasan.status === 'pending_vote' &&
                              !isRevealed &&
                              !isAdmin &&
                              canCastQardHasanBallot && (
                                <div className="pt-4 border-t border-slate-100 dark:border-[#123342]/70 space-y-3">
                                  {myVote && (
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-700 dark:text-slate-300">
                                      <Vote className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                                      <span>
                                        {t('yourBallotPrefix')}{' '}
                                        <strong className="text-slate-900 dark:text-white">
                                          {myVote.decision === 'approve'
                                            ? t('upvote')
                                            : t('downvote')}
                                        </strong>
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span>{formatDateTime(myVote.castAt)}</span>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono text-slate-500 dark:text-slate-400">
                                        {t('sigPrefix', { hash: shortHash(myVote.signatureHash) })}
                                      </span>
                                    </div>
                                  )}

                                  {votingOpen ? (
                                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                                      <input
                                        type="text"
                                        disabled={!canCastBallot}
                                        value={comments[qardHasan.id] || ''}
                                        onChange={(e) =>
                                          setComments((prev) => ({
                                            ...prev,
                                            [qardHasan.id]: e.target.value,
                                          }))
                                        }
                                        placeholder={t('optionalRationalePlaceholder')}
                                        className={`${INPUT_BASE} flex-1`}
                                      />
                                      <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0 [&>button]:min-h-[44px] sm:[&>button]:min-h-[38px] [&>button]:justify-center">
                                        <button
                                          type="button"
                                          disabled={!canCastBallot || busyId === qardHasan.id}
                                          onClick={() => void handleQardHasanVote(qardHasan.id, 'upvote')}
                                          className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors active:scale-[0.98]"
                                        >
                                          <ThumbsUp className="w-3.5 h-3.5" aria-hidden="true" />
                                          <span>{myVote ? t('changeToUpvote') : t('upvote')}</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={!canCastBallot || busyId === qardHasan.id}
                                          onClick={() => void handleQardHasanVote(qardHasan.id, 'downvote')}
                                          className="px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-900/70 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white hover:border-rose-600 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors active:scale-[0.98]"
                                        >
                                          <ThumbsDown className="w-3.5 h-3.5" aria-hidden="true" />
                                          <span>{myVote ? t('changeToDownvote') : t('downvote')}</span>
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    !myVote && (
                                      <p className="text-xs text-slate-500 dark:text-slate-400">
                                        {t('votingClosedAwaitingReveal')}
                                      </p>
                                    )
                                  )}
                                </div>
                              )}

                            {/* Disbursement Footer */}
                            {qardHasan.status === 'approved_pending_disbursement' && (
                              <div className="pt-4 border-t border-slate-100 dark:border-[#123342]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium inline-flex items-center gap-1.5">
                                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                                  <span>
                                    {t('approvedForDisbursementMsg', {
                                      approve: approveCount,
                                      total: qardHasan.totalEligibleVoters,
                                      amount: formatMoney(qardHasan.amount, ccy),
                                      name: qardHasan.borrowerName,
                                    })}
                                  </span>
                                </div>
                                {isStaff &&
                                  (isAdmin || qardHasan.borrowerId !== user.id ? (
                                    <button
                                      type="button"
                                      disabled={
                                        busyId === qardHasan.id ||
                                        (typeof availableLiquidity === 'number' &&
                                          qardHasan.amount > availableLiquidity)
                                      }
                                      onClick={() => handleDisburse(qardHasan.id)}
                                      className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors"
                                    >
                                      {busyId === qardHasan.id
                                        ? t('disbursing')
                                        : t('confirmDeductFromFund')}
                                    </button>
                                  ) : (
                                    <span className="text-xs font-medium text-amber-700 dark:text-amber-300 whitespace-nowrap">
                                      {t('peerAdminDisburseRequired')}
                                    </span>
                                  ))}
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* Section 2: General & Policy Decision Polls */}
              {showPolls && (statusView === 'active' || filteredOpenPolls.length > 0) && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between border-b border-violet-200/70 dark:border-violet-900/40 pb-2">
                    <h3 className="text-sm font-semibold text-violet-800 dark:text-violet-300">
                      {t('decisionPollsHeading')}
                    </h3>
                    <span className="text-xs text-violet-700/80 dark:text-violet-300/80 font-mono tabular-nums font-medium">
                      {t('ongoingCount', { count: filteredOpenPolls.length })}
                    </span>
                  </div>

                  {filteredOpenPolls.length === 0 ? (
                    <div className={`${SURFACE_CARD} p-8 text-center text-xs text-slate-500 dark:text-slate-400`}>
                      {t('emptyPolls')}
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {filteredOpenPolls.map((poll) => {
                        const isRevealed = Boolean(poll.voteResultRevealed);
                        const isOpenBallot = poll.ballotMode === 'open';
                        const canSeeTally = isRevealed || isAdmin || isOpenBallot;
                        const canVoteThisPoll = canCastBallot && (poll.canViewerVote ?? true);
                        const totalCast = poll.totalVotesCast ?? poll.votes.length;
                        const myVote = poll.votes.find((v) => v.isSelf || v.voterId === user.id);
                        const myOptionLabel = myVote
                          ? poll.options.find((o) => o.id === myVote.optionId)?.label ||
                            myVote.optionId
                          : null;
                        const adminLedger = poll.adminVoteLedger || [];
                        const ledgerExpanded = Boolean(expandedAdminLedgers[poll.id]);

                        return (
                          <article
                            key={poll.id}
                            className="amanah-card-violet backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/[0.04] rounded-2xl p-5 sm:p-6 space-y-5 transition-all duration-200"
                          >
                            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_312px] gap-6 items-start">
                              {/* Left: Poll Context */}
                              <div className="space-y-2.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                                  <span className="font-semibold text-violet-700 dark:text-violet-400">
                                    {formatCategory(poll.category)}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{t('initiatedBy', { name: poll.createdByName })}</span>
                                  <span aria-hidden="true">·</span>
                                  <StatusText status={poll.status} />
                                  <span aria-hidden="true">·</span>
                                  <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                                    {isOpenBallot ? (
                                      <Eye className="w-3 h-3 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                                    ) : (
                                      <Lock className="w-3 h-3 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                                    )}
                                    <span>
                                      {isOpenBallot ? t('openPollBadge') : t('secretPollBadge')}
                                    </span>
                                  </span>
                                </div>

                                <h4 className="text-lg font-semibold text-slate-900 dark:text-white leading-snug text-balance">
                                  {poll.title}
                                </h4>

                                {poll.description && (
                                  <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed max-w-2xl">
                                    {poll.description}
                                  </p>
                                )}

                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 pt-1">
                                  <span>
                                    {t('audienceViewersLabel', {
                                      audience: formatPollAudience(
                                        poll.visibilityAudience,
                                        poll.visibilityMemberCount
                                      ),
                                    })}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    {t('audienceVotersLabel', {
                                      audience: formatPollAudience(
                                        poll.voterAudience,
                                        poll.voterMemberCount
                                      ),
                                    })}
                                  </span>
                                </div>
                              </div>

                              {/* Right: Participation Rail */}
                              <aside className="lg:border-l border-t lg:border-t-0 border-slate-200/80 dark:border-[#123342]/80 pt-4 lg:pt-0 lg:pl-6 space-y-3">
                                <div className="flex items-center justify-between text-xs">
                                  <span className="text-slate-500 dark:text-slate-400">
                                    {t('ballotsCastHeading')}
                                  </span>
                                  <span className="font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-white">
                                    {totalCast}
                                  </span>
                                </div>

                                {!canSeeTally && (
                                  <p className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                                    <EyeOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                    <span>{t('resultsHiddenOngoing')}</span>
                                  </p>
                                )}

                                {poll.closesAt && (
                                  <div className="flex items-center justify-between gap-2 text-xs pt-2 border-t border-slate-100 dark:border-[#123342]/70">
                                    <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                                      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                      <span>{t('deadlineLabel')}</span>
                                    </span>
                                    <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                                      <VoteDeadlineCountdown deadlineIso={poll.closesAt} />
                                    </span>
                                  </div>
                                )}

                                {isStaff && !isRevealed && (
                                  <button
                                    type="button"
                                    disabled={busyId === `reveal-poll-${poll.id}`}
                                    onClick={() => void handleRevealPoll(poll.id)}
                                    className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-2 rounded-xl bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                                  >
                                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>
                                      {busyId === `reveal-poll-${poll.id}`
                                        ? t('revealing')
                                        : t('stopVotingRevealResults')}
                                    </span>
                                  </button>
                                )}
                              </aside>
                            </div>

                            {/* Live Tally Results (when revealed, open, or admin) */}
                            {canSeeTally && (
                              <div className="pt-4 border-t border-slate-100 dark:border-[#123342]/70 space-y-2.5">
                                {poll.options.map((opt) => {
                                  const count = opt.voteCount ?? 0;
                                  const pct =
                                    totalCast > 0 ? Math.round((count / totalCast) * 100) : 0;
                                  return (
                                    <div key={opt.id} className="space-y-1 text-xs">
                                      <div className="flex items-center justify-between gap-3">
                                        <span className="font-medium text-slate-900 dark:text-slate-100">
                                          {opt.label}
                                        </span>
                                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                          <strong className="text-slate-900 dark:text-white">
                                            {count}
                                          </strong>{' '}
                                          ({pct}%)
                                        </span>
                                      </div>
                                      <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-[#01141C] overflow-hidden">
                                        <motion.div
                                          initial={{ scaleX: 0 }}
                                          animate={{ scaleX: 1 }}
                                          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                                          className="h-full rounded-full bg-gradient-to-r from-violet-700 to-violet-500"
                                          style={{ width: `${pct}%`, originX: 0 }}
                                        />
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* Institutional Radio-Style Ballot Options */}
                            {!isAdmin && poll.status === 'open' && !isRevealed && (
                              <div className="pt-4 border-t border-slate-100 dark:border-[#123342]/70">
                                {myVote ? (
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-700 dark:text-slate-300">
                                    <Vote className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                                    <span>
                                      {t('pollBallotRecorded', {
                                        option: myOptionLabel || '',
                                        date: formatDateTime(myVote.castAt),
                                        hash: shortHash(myVote.signatureHash),
                                      })}
                                    </span>
                                  </div>
                                ) : !canVoteThisPoll ? (
                                  <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                                    <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                    <span>{t('viewOnlyPollNotice')}</span>
                                  </p>
                                ) : (
                                  <div className="space-y-3">
                                    {isOpenBallot && (
                                      <p className="text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                                        <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                        <span>{t('openBallotNotice')}</span>
                                      </p>
                                    )}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                      {poll.options.map((opt) => {
                                        const selected = pollChoices[poll.id] === opt.id;
                                        return (
                                          <button
                                            key={opt.id}
                                            type="button"
                                            disabled={!canVoteThisPoll}
                                            onClick={() =>
                                              setPollChoices((prev) => ({
                                                ...prev,
                                                [poll.id]: opt.id,
                                              }))
                                            }
                                            className={`min-h-[44px] px-3.5 py-2.5 rounded-xl border text-xs font-medium text-left flex items-center gap-2.5 cursor-pointer transition-colors disabled:opacity-50 ${
                                              selected
                                                ? 'border-violet-600 bg-violet-100/80 dark:bg-violet-950/50 text-violet-950 dark:text-violet-100'
                                                : 'border-slate-200/90 dark:border-[#163948] bg-white/90 dark:bg-[#01131B] text-slate-700 dark:text-slate-300 hover:bg-violet-50/70 dark:hover:bg-[#052735]'
                                            }`}
                                          >
                                            <span
                                              aria-hidden="true"
                                              className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                                selected
                                                  ? 'border-violet-700 bg-violet-700 dark:border-violet-500 dark:bg-violet-500 text-white'
                                                  : 'border-slate-300 dark:border-slate-600'
                                              }`}
                                            >
                                              {selected && <Check className="w-2.5 h-2.5" />}
                                            </span>
                                            <span className="min-w-0 truncate">{opt.label}</span>
                                          </button>
                                        );
                                      })}
                                    </div>
                                    <div className="flex flex-col sm:flex-row gap-2.5">
                                      <input
                                        type="text"
                                        disabled={!canVoteThisPoll}
                                        value={comments[poll.id] || ''}
                                        onChange={(e) =>
                                          setComments((prev) => ({
                                            ...prev,
                                            [poll.id]: e.target.value,
                                          }))
                                        }
                                        placeholder={t('optionalNotePlaceholder')}
                                        className={`${INPUT_BASE} flex-1`}
                                      />
                                      <button
                                        type="button"
                                        disabled={!canVoteThisPoll || busyId === `poll-${poll.id}`}
                                        onClick={() => void handlePollVote(poll.id)}
                                        className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-5 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-violet-800 hover:from-violet-700 hover:to-violet-900 dark:from-violet-500 dark:to-violet-700 text-white text-xs font-medium shadow-sm shadow-violet-700/20 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-all active:scale-[0.98]"
                                      >
                                        {isOpenBallot ? t('submitOpenVote') : t('submitSecretVote')}
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Open Poll Public Voter List */}
                            {isOpenBallot && poll.votes.length > 0 && (
                              <div className="pt-3 border-t border-slate-100 dark:border-[#123342]/70 space-y-2">
                                <div className="text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                                  <Eye className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                                  <span>{t('openBallotListHeading', { count: poll.votes.length })}</span>
                                </div>
                                <div className="divide-y divide-slate-100 dark:divide-[#123342]/70 bg-slate-50/75 dark:bg-[#01141C]/65 rounded-xl px-4">
                                  {poll.votes.map((v) => {
                                    const lbl =
                                      poll.options.find((o) => o.id === v.optionId)?.label ||
                                      v.optionId;
                                    return (
                                      <div
                                        key={`${poll.id}-open-${v.voterId}`}
                                        className="py-2.5 flex items-start justify-between gap-3 text-xs"
                                      >
                                        <div className="min-w-0">
                                          <div className="font-medium text-slate-900 dark:text-white truncate">
                                            {v.voterName}
                                          </div>
                                          {v.comment && (
                                            <p className="text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                                              {v.comment}
                                            </p>
                                          )}
                                        </div>
                                        <span className="font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                                          {lbl}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Admin Secret Poll Audit Ledger */}
                            {isAdmin && !isOpenBallot && adminLedger.length > 0 && (
                              <div className="pt-3 border-t border-slate-100 dark:border-[#123342]/70 space-y-2.5">
                                <button
                                  type="button"
                                  onClick={() => toggleAdminLedger(poll.id)}
                                  className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>
                                    {ledgerExpanded
                                      ? t('hidePollAdminLedger', { count: adminLedger.length })
                                      : t('inspectPollAdminLedger', { count: adminLedger.length })}
                                  </span>
                                </button>
                                {ledgerExpanded && (
                                  <div className="divide-y divide-slate-100 dark:divide-[#123342]/70 bg-slate-50/75 dark:bg-[#01141C]/65 rounded-xl px-4">
                                    {adminLedger.map((v) => {
                                      const lbl =
                                        poll.options.find((o) => o.id === v.optionId)?.label ||
                                        v.optionId;
                                      return (
                                        <div
                                          key={`${poll.id}-${v.voterId}`}
                                          className="py-2.5 flex items-center justify-between gap-3 text-xs"
                                        >
                                          <div className="min-w-0 truncate">
                                            <span className="font-medium text-slate-900 dark:text-white">
                                              {v.voterName}
                                            </span>{' '}
                                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                              {v.voterRole}
                                            </span>
                                          </div>
                                          <span className="font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                                            {lbl}
                                          </span>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* Section 3: Halal Investment Placement Ballots */}
              {showInvestments &&
                (statusView === 'active' || filteredOpenProjects.length > 0) && (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between border-b border-teal-200/70 dark:border-teal-900/40 pb-2">
                      <h3 className="text-sm font-semibold text-teal-800 dark:text-teal-300">
                        {t('investmentsHeading')}
                      </h3>
                      <span className="text-xs text-teal-700/80 dark:text-teal-300/80 font-mono tabular-nums font-medium">
                        {t('openForVoteCount', { count: filteredOpenProjects.length })}
                      </span>
                    </div>

                    {filteredOpenProjects.length === 0 ? (
                      <div className={`${SURFACE_CARD} p-8 text-center text-xs text-slate-500 dark:text-slate-400`}>
                        {t('emptyInvestments')}
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {filteredOpenProjects.map((proj) => {
                          const isRevealed = Boolean(proj.voteResultRevealed);
                          const canSeeTally = isRevealed || isAdmin;
                          const yesVotes =
                            proj.yesCount ?? proj.votes.filter((v) => v.decision === 'yes').length;
                          const noVotes =
                            proj.noCount ?? proj.votes.filter((v) => v.decision === 'no').length;
                          const totalCast = proj.totalVotesCast ?? proj.votes.length;
                          const totalEligible = Math.max(1, proj.totalEligibleVoters || 1);
                          const reqApprovals = Math.max(
                            1,
                            proj.requiredApprovals || Math.ceil((totalEligible * 2) / 3)
                          );
                          const progressPct = Math.min(
                            100,
                            Math.round((yesVotes / reqApprovals) * 100)
                          );
                          const yesPct = Math.round((yesVotes / totalEligible) * 100);
                          const myVote = proj.votes.find(
                            (v) => v.isSelf || v.voterId === user.id
                          );
                          const adminLedger = proj.adminVoteLedger || [];
                          const ledgerExpanded = Boolean(expandedAdminLedgers[proj.id]);

                          return (
                            <article
                              key={proj.id}
                              className="amanah-card-teal backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/[0.04] rounded-2xl p-5 sm:p-6 space-y-5 transition-all duration-200"
                            >
                              <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_312px] gap-6 items-start">
                                <div className="space-y-3 min-w-0">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                                    <span className="font-semibold text-teal-700 dark:text-teal-400">
                                      {proj.shariahStructure}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span>{proj.sector}</span>
                                    <span aria-hidden="true">·</span>
                                    <StatusText status="pending" />
                                    {!isRevealed && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-medium">
                                          <Lock className="w-3 h-3" aria-hidden="true" />
                                          <span>{t('pollOngoingBadge')}</span>
                                        </span>
                                      </>
                                    )}
                                  </div>

                                  <h4 className="text-lg font-semibold text-slate-900 dark:text-white leading-snug text-balance">
                                    {proj.title}
                                    <span className="mx-2 text-slate-300 dark:text-slate-600">
                                      ·
                                    </span>
                                    <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                                      {formatMoney(proj.targetAllocation, ccy)}
                                    </span>
                                  </h4>

                                  <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed max-w-2xl">
                                    {proj.shariahScholarNote}
                                  </p>

                                  <dl className="pt-2 border-t border-slate-100 dark:border-[#123342]/70 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
                                    <div className="flex items-center justify-between gap-3 py-1 border-b border-slate-100/80 dark:border-[#123342]/50">
                                      <dt className="text-slate-500 dark:text-slate-400">
                                        {t('proposalReturnLabel')}
                                      </dt>
                                      <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                        {proj.projectedAnnualReturn}
                                      </dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-3 py-1 border-b border-slate-100/80 dark:border-[#123342]/50">
                                      <dt className="text-slate-500 dark:text-slate-400">
                                        {t('proposalRiskLabel')}
                                      </dt>
                                      <dd className="font-medium text-slate-900 dark:text-slate-100">
                                        {proj.riskTier}
                                      </dd>
                                    </div>
                                  </dl>
                                </div>

                                <aside className="lg:border-l border-t lg:border-t-0 border-slate-200/80 dark:border-[#123342]/80 pt-4 lg:pt-0 lg:pl-6 space-y-3">
                                  {canSeeTally ? (
                                    <div className="space-y-2">
                                      <div className="flex items-center justify-between text-xs">
                                        <span className="font-medium text-slate-700 dark:text-slate-300">
                                          {isRevealed ? t('revealedTally') : t('adminTally')}
                                        </span>
                                        <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                                          {t('yesTallyProgress', {
                                            yes: yesVotes,
                                            req: reqApprovals,
                                            pct: yesPct,
                                          })}
                                        </span>
                                      </div>
                                      <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-[#01141C] overflow-hidden">
                                        <motion.div
                                          initial={{ scaleX: 0 }}
                                          animate={{ scaleX: 1 }}
                                          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                                          className="h-full rounded-full bg-gradient-to-r from-teal-700 to-teal-500"
                                          style={{ width: `${progressPct}%`, originX: 0 }}
                                        />
                                      </div>
                                      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                        <span>{t('yesCount', { count: yesVotes })}</span>
                                        <span>{t('noCount', { count: noVotes })}</span>
                                        <span>{t('activeVotersCount', { count: totalEligible })}</span>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="space-y-1.5 text-xs">
                                      <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                                        <EyeOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                                        <span>{t('pollOngoingBadge')}</span>
                                      </div>
                                      <p className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                        {t('secretBallotsSubmitted', { count: totalCast })}
                                      </p>
                                    </div>
                                  )}

                                  {isStaff && !isRevealed && (
                                    <button
                                      type="button"
                                      disabled={busyId === `reveal-proj-${proj.id}`}
                                      onClick={() => void handleRevealProjectVote(proj.id)}
                                      className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-2 rounded-xl bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                                    >
                                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>
                                        {busyId === `reveal-proj-${proj.id}`
                                          ? t('revealing')
                                          : t('stopVotingRevealResult')}
                                      </span>
                                    </button>
                                  )}
                                </aside>
                              </div>

                              {isAdmin && adminLedger.length > 0 && (
                                <div className="pt-3 border-t border-slate-100 dark:border-[#123342]/70 space-y-2.5">
                                  <button
                                    type="button"
                                    onClick={() => toggleAdminLedger(proj.id)}
                                    className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1.5 cursor-pointer"
                                  >
                                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>
                                      {ledgerExpanded
                                        ? t('hideProjectAdminLedger', { count: adminLedger.length })
                                        : t('inspectProjectAdminLedger', {
                                            count: adminLedger.length,
                                          })}
                                    </span>
                                  </button>
                                  {ledgerExpanded && (
                                    <div className="divide-y divide-slate-100 dark:divide-[#123342]/70 bg-slate-50/75 dark:bg-[#01141C]/65 rounded-xl px-4">
                                      {adminLedger.map((v) => (
                                        <div
                                          key={`${proj.id}-${v.voterId}`}
                                          className="py-2.5 flex items-center justify-between gap-3 text-xs"
                                        >
                                          <span className="font-medium text-slate-900 dark:text-white">
                                            {v.voterName}
                                          </span>
                                          <span
                                            className={`font-semibold ${
                                              v.decision === 'yes'
                                                ? 'text-emerald-700 dark:text-emerald-400'
                                                : 'text-rose-700 dark:text-rose-400'
                                            }`}
                                          >
                                            {v.decision === 'yes' ? t('yesLabel') : t('noLabel')}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}

                              {!isAdmin && !isRevealed && (
                                <div className="pt-4 border-t border-slate-100 dark:border-[#123342]/70">
                                  {myVote ? (
                                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                                      <Vote className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                                      <span>
                                        {t('youVotedProject', {
                                          decision:
                                            myVote.decision === 'yes' ? t('yesLabel') : t('noLabel'),
                                          date: formatDateTime(myVote.castAt),
                                          hash: shortHash(myVote.signatureHash),
                                        })}
                                      </span>
                                    </div>
                                  ) : (
                                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                                      <input
                                        type="text"
                                        disabled={!canCastBallot}
                                        value={comments[proj.id] || ''}
                                        onChange={(e) =>
                                          setComments((prev) => ({
                                            ...prev,
                                            [proj.id]: e.target.value,
                                          }))
                                        }
                                        placeholder={t('optionalConfidentialRationale')}
                                        className={`${INPUT_BASE} flex-1`}
                                      />
                                      <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0 [&>button]:min-h-[44px] sm:[&>button]:min-h-[38px] [&>button]:justify-center">
                                        <button
                                          type="button"
                                          disabled={!canCastBallot || busyId === proj.id}
                                          onClick={() => void handleProjectVote(proj.id, 'yes')}
                                          className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors active:scale-[0.98]"
                                        >
                                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                          <span>{t('voteYes')}</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={!canCastBallot || busyId === proj.id}
                                          onClick={() => void handleProjectVote(proj.id, 'no')}
                                          className="px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-900/70 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white hover:border-rose-600 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap transition-colors active:scale-[0.98]"
                                        >
                                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                                          <span>{t('voteNo')}</span>
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
            </div>
          )}

          {/* Subtle Archive Preview when viewing Active & Open */}
          {statusView === 'active' &&
            (closedPolls.length > 0 || closedProjects.length > 0 || closedQardHasans.length > 0) && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setStatusView('completed')}
                  className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer inline-flex items-center gap-1.5"
                >
                  <span>
                    {t('completedOutcomesHeading')} ({totalCompletedCount})
                  </span>
                  <span aria-hidden="true">→</span>
                </button>
              </div>
            )}
        </>
      ) : (
        /* Completed Outcomes Ledger View */
        <section className={`${SURFACE_CARD} overflow-hidden`}>
          <div className="px-5 py-4 border-b border-slate-200/80 dark:border-[#123342]/80 flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {t('completedOutcomesHeading')}
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {t('archiveCount', { count: visibleArchiveCount })}
            </span>
          </div>

          {visibleArchiveCount === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
              {t('archiveEmpty')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/80 dark:border-[#123342]/80 text-slate-600 dark:text-slate-300 font-medium bg-emerald-50/55 dark:bg-[#01141C]/80">
                    <th className="py-2.5 px-5 whitespace-nowrap">{t('archiveColType')}</th>
                    <th className="py-2.5 px-4">{t('archiveColProposal')}</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">
                      {t('archiveColTally')}
                    </th>
                    <th className="py-2.5 px-5 text-right whitespace-nowrap">
                      {t('archiveColStatus')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#123342]/70">
                  {showPolls &&
                    filteredClosedPolls.map((poll) => {
                      const totalCast = poll.totalVotesCast ?? poll.votes.length;
                      const isOpenBallot = poll.ballotMode === 'open';
                      return (
                        <tr
                          key={poll.id}
                          className="hover:bg-violet-50/40 dark:hover:bg-[#052735]/40 transition-colors"
                        >
                          <td className="py-3 px-5 whitespace-nowrap font-semibold text-violet-700 dark:text-violet-400">
                            {t('outcomeDecisionPoll')}
                          </td>
                          <td className="py-3 px-4 min-w-[200px]">
                            <div className="font-medium text-slate-900 dark:text-white">
                              {poll.title}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {isOpenBallot ? t('openPollBadge') : t('secretPollBadge')}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {poll.voteResultRevealed || isAdmin || isOpenBallot
                              ? `${poll.options
                                  .map((o) => `${o.label}: ${o.voteCount ?? 0}`)
                                  .join(' / ')} ${t('castCountParen', { count: totalCast })}`
                              : '—'}
                          </td>
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            <StatusText status={poll.status} />
                          </td>
                        </tr>
                      );
                    })}

                  {showInvestments &&
                    filteredClosedProjects.map((proj) => {
                      const canSee = Boolean(proj.voteResultRevealed) || isAdmin;
                      const yesVotes =
                        proj.yesCount ?? proj.votes.filter((v) => v.decision === 'yes').length;
                      return (
                        <tr
                          key={proj.id}
                          className="hover:bg-teal-50/40 dark:hover:bg-[#052735]/40 transition-colors"
                        >
                          <td className="py-3 px-5 whitespace-nowrap font-semibold text-teal-700 dark:text-teal-400">
                            {t('outcomePlacement')}
                          </td>
                          <td className="py-3 px-4 min-w-[200px]">
                            <div className="font-medium text-slate-900 dark:text-white">
                              {proj.title}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                              {formatMoney(proj.targetAllocation, ccy)}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {canSee
                              ? t('votedYesRatio', {
                                  yes: yesVotes,
                                  total: proj.totalEligibleVoters,
                                })
                              : '—'}
                          </td>
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            <StatusText
                              status={proj.votingStatus === 'approved' ? 'approved' : 'rejected'}
                            />
                          </td>
                        </tr>
                      );
                    })}

                  {showQardHasans &&
                    filteredClosedQardHasans.map((qardHasan) => {
                      const canSee = Boolean(qardHasan.voteResultRevealed) || isAdmin;
                      const approvals =
                        qardHasan.approveCount ??
                        qardHasan.votes.filter((v) => v.decision === 'approve').length;
                      return (
                        <tr
                          key={qardHasan.id}
                          className="hover:bg-amber-50/40 dark:hover:bg-[#052735]/40 transition-colors"
                        >
                          <td className="py-3 px-5 whitespace-nowrap font-mono font-semibold text-amber-700 dark:text-amber-400">
                            {qardHasan.applicationId || qardHasan.id}
                          </td>
                          <td className="py-3 px-4 min-w-[200px]">
                            <div className="font-medium text-slate-900 dark:text-white">
                              {onViewMemberProfile ? (
                                <button
                                  type="button"
                                  onClick={() => onViewMemberProfile(qardHasan.borrowerId)}
                                  className="hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline cursor-pointer text-left"
                                >
                                  {qardHasan.borrowerName}
                                </button>
                              ) : (
                                qardHasan.borrowerName
                              )}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                              {formatMoney(qardHasan.amount, ccy)}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {canSee
                              ? t('approvedRatio', {
                                  approved: approvals,
                                  total: qardHasan.totalEligibleVoters,
                                })
                              : '—'}
                          </td>
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            <StatusText status={qardHasan.status} />
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <ActionModal
        open={modal !== null}
        mode={modal?.mode || 'notice'}
        tone={modal?.tone || 'emerald'}
        title={modal?.title || ''}
        description={modal?.description || ''}
        details={modal?.details}
        confirmLabel={modal?.mode === 'confirm' ? modal.confirmLabel : t('okGotIt')}
        inputLabel={modal?.mode === 'confirm' ? modal.inputLabel : undefined}
        inputPlaceholder={modal?.mode === 'confirm' ? modal.inputPlaceholder : undefined}
        inputRequired={modal?.mode === 'confirm' ? modal.inputRequired : undefined}
        busy={modalBusy}
        onConfirm={
          modal?.mode === 'confirm'
            ? async (val) => {
                setModalBusy(true);
                try {
                  await modal.run(val);
                } finally {
                  setModalBusy(false);
                }
              }
            : undefined
        }
        onClose={() => {
          if (!modalBusy) setModal(null);
        }}
      />
    </motion.div>
  );
}
