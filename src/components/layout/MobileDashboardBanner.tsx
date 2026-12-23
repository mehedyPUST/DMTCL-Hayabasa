'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { motion } from 'motion/react';
import { useLocale, useTranslations } from 'next-intl';
import type {
  DashboardOverview,
  DashboardSectionId,
  LoanRequest,
  PublicUser,
} from '../../types/cooperative.ts';
import {
  getDhakaMultiCalendarDate,
  type MultiCalendarDate,
} from '../../utils/calendarDates.ts';
import { formatMoney, formatShortDate } from '../../utils/format.ts';
import { triggerHaptic } from '../../utils/haptics.ts';
import { resolveDashboardRoleAccess } from '../../utils/navigation.ts';
import {
  AboutSecurityIcon,
  ActiveBorrowersIcon,
  CharterIcon,
  ContributionIcon,
  ManagerDeskIcon,
  MeetingsIcon,
  QardHasanIcon,
  VotingIcon,
  type TileIconComponent,
} from '../dashboard/MobileTileIcons.tsx';

type BannerHue = 'emerald' | 'teal' | 'amber' | 'sky';

type SlideVisual =
  | { kind: 'brand' }
  | { kind: 'ring'; pct: number; strokeClass: string; textClass: string }
  | { kind: 'icon'; Icon: TileIconComponent; boxClass: string; iconClass: string };

interface BannerSlide {
  id: string;
  hue: BannerHue;
  isToday?: boolean;
  kicker: string;
  kickerClass: string;
  title: string;
  isNumericTitle?: boolean;
  titleSuffix?: string;
  subtitle: string;
  subtitleParts?: Array<{ text: string; className?: string; mono?: boolean }>;
  isProseSubtitle?: boolean;
  visual: SlideVisual;
  onClick: () => void;
}

interface MobileDashboardBannerProps {
  config: DashboardOverview['config'];
  treasury: DashboardOverview['treasury'];
  personal: DashboardOverview['personal'];
  phase: DashboardOverview['phase'];
  daysUntilMaturity: number;
  user: PublicUser;
  totalQueueCount: number;
  thisMonthContribPct: number;
  loanProgress: {
    loan: LoanRequest;
    progressPct: number;
    stageCaption: string;
  } | null;
  onOpenSheet: (sheet: 'pulse' | 'queues' | 'borrowers') => void;
  onNavigate: (section: DashboardSectionId) => void;
}

const CARD_SURFACE_CLASS: Record<BannerHue, string> = {
  emerald: 'amanah-card-emerald',
  teal: 'amanah-card-teal',
  amber: 'amanah-card-amber',
  sky: 'amanah-card-sky',
};

const ACTIVE_BAR_CLASS: Record<BannerHue, string> = {
  emerald: 'bg-emerald-600 dark:bg-emerald-400 classic:bg-[#f85606]',
  teal: 'bg-teal-600 dark:bg-teal-400 classic:bg-[#f85606]',
  amber: 'bg-amber-600 dark:bg-amber-400 classic:bg-[#f85606]',
  sky: 'bg-sky-600 dark:bg-sky-400 classic:bg-[#f85606]',
};

const CHEVRON_CLASS: Record<BannerHue, string> = {
  emerald: 'text-emerald-700 dark:text-emerald-400 classic:text-[#f85606]',
  teal: 'text-teal-700 dark:text-teal-400 classic:text-[#f85606]',
  amber: 'text-amber-700 dark:text-amber-400 classic:text-[#f85606]',
  sky: 'text-sky-700 dark:text-sky-400 classic:text-[#f85606]',
};

const CORNER_GLOW_CLASS: Record<BannerHue, string> = {
  emerald:
    'from-emerald-500/14 via-emerald-400/6 to-transparent dark:from-emerald-500/14 dark:via-emerald-400/6 classic:hidden',
  teal: 'from-teal-500/14 via-teal-400/6 to-transparent dark:from-teal-500/14 dark:via-teal-400/6 classic:hidden',
  amber:
    'from-amber-500/14 via-amber-400/6 to-transparent dark:from-amber-500/14 dark:via-amber-400/6 classic:hidden',
  sky: 'from-sky-500/14 via-sky-400/6 to-transparent dark:from-sky-500/14 dark:via-sky-400/6 classic:hidden',
};

const ICON_BOX_EMERALD =
  'bg-emerald-50/90 dark:bg-[#023430] border-emerald-700/18 dark:border-[#0B5340] classic:bg-[#fff5ef] classic:border-[#ffc6a6]';
const ICON_CLASS_EMERALD =
  'text-emerald-700 dark:text-emerald-300 classic:text-[#f85606]';

const ICON_BOX_TEAL =
  'bg-teal-50/90 dark:bg-[#042E38] border-teal-700/18 dark:border-[#114B59] classic:bg-[#fff5ef] classic:border-[#ffc6a6]';
const ICON_CLASS_TEAL =
  'text-teal-700 dark:text-teal-300 classic:text-[#f85606]';

const ICON_BOX_AMBER =
  'bg-amber-50/90 dark:bg-[#291F05] border-amber-700/20 dark:border-[#5C4408] classic:bg-[#fff5ef] classic:border-[#ffc6a6]';
const ICON_CLASS_AMBER =
  'text-amber-700 dark:text-amber-300 classic:text-[#c43c00]';

const ICON_BOX_SKY =
  'bg-sky-50/90 dark:bg-[#06293B] border-sky-700/20 dark:border-[#144B66] classic:bg-[#fff5ef] classic:border-[#ffc6a6]';
const ICON_CLASS_SKY =
  'text-sky-700 dark:text-sky-300 classic:text-[#f85606]';

function SlideProgressRing({
  pct,
  strokeClass,
  textClass,
}: {
  pct: number;
  strokeClass: string;
  textClass: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const radius = 19;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative w-12 h-12 sm:w-[52px] sm:h-[52px] flex items-center justify-center shrink-0">
      <svg
        viewBox="0 0 48 48"
        className="w-full h-full -rotate-90"
        aria-hidden="true"
      >
        <circle
          cx="24"
          cy="24"
          r={radius}
          fill="none"
          strokeWidth="4"
          className="stroke-slate-200/80 dark:stroke-slate-700/70"
        />
        <circle
          cx="24"
          cy="24"
          r={radius}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className={`transition-[stroke-dashoffset] duration-500 ease-out ${strokeClass}`}
        />
      </svg>
      <span
        className={`absolute font-mono text-xs font-bold tabular-nums tracking-tight ${textClass}`}
      >
        {clamped}%
      </span>
    </div>
  );
}

export function MobileDashboardBanner({
  config,
  treasury,
  personal,
  phase,
  daysUntilMaturity,
  user,
  totalQueueCount,
  thisMonthContribPct,
  loanProgress,
  onOpenSheet,
  onNavigate,
}: MobileDashboardBannerProps) {
  const locale = useLocale();
  const tCommon = useTranslations('Common');
  const tDash = useTranslations('Dashboard');
  const tLife = useTranslations('Public.hero.lifecycle');

  const [activeIndex, setActiveIndex] = useState(0);
  const [mouseHovered, setMouseHovered] = useState(false);
  const [touchInteracting, setTouchInteracting] = useState(false);
  const [bannerImgFailed, setBannerImgFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [isPageHidden, setIsPageHidden] = useState(false);
  const [todayCalendar, setTodayCalendar] = useState<MultiCalendarDate | null>(null);

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const resumeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const syncCalendar = () => {
      setTodayCalendar(getDhakaMultiCalendarDate(new Date(), locale));
    };
    syncCalendar();
    const timer = window.setInterval(syncCalendar, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncCalendar();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [locale]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibilityChange = () => setIsPageHidden(document.hidden);
    onVisibilityChange();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  useEffect(() => {
    return () => {
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
      }
    };
  }, []);

  const scheduleInteractionResume = (delayMs = 2000) => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
    }
    setTouchInteracting(true);
    resumeTimerRef.current = window.setTimeout(() => {
      setTouchInteracting(false);
      resumeTimerRef.current = null;
    }, delayMs);
  };

  const isAdmin = resolveDashboardRoleAccess(user, personal).isAdmin;
  const ccy = config.currency || 'BDT';

  const slides: BannerSlide[] = useMemo(() => {
    const list: BannerSlide[] = [
      // Slide 1: Dynamic Today's Date (Asia/Dhaka + Bangladesh Hijri & Bangabda)
      {
        id: 'today-date',
        hue: 'emerald',
        isToday: true,
        kicker: todayCalendar?.todayLabel ?? (locale === 'bn' ? 'আজ' : 'Today'),
        kickerClass: 'text-emerald-700 dark:text-[#00ED64]',
        title: todayCalendar?.headline ?? '',
        subtitle: todayCalendar?.secondaryLine ?? '',
        subtitleParts: todayCalendar
          ? [
              ...(todayCalendar.hijri
                ? [
                    {
                      text: todayCalendar.hijri,
                      className: 'font-medium text-emerald-700 dark:text-[#00ED64] classic:text-[#f85606]',
                    },
                  ]
                : []),
              {
                text: todayCalendar.bangla,
                className: 'text-slate-600 dark:text-slate-300',
              },
            ]
          : undefined,
        visual: {
          kind: 'icon',
          Icon: CalendarDays as unknown as TileIconComponent,
          boxClass: ICON_BOX_EMERALD,
          iconClass: ICON_CLASS_EMERALD,
        },
        onClick: () => onOpenSheet('pulse'),
      },

      // Slide 2: Brand Charter & Fund Maturity
      {
        id: 'brand-charter',
        hue: 'emerald',
        kicker: phase === 'qard_hasan' ? tDash('phase1Title') : tDash('phase2Title'),
        kickerClass: 'text-emerald-700 dark:text-emerald-400 classic:text-[#c43c00]',
        title: config.fundName,
        subtitle: `${tDash('targetMaturity', { date: formatShortDate(config.maturityDate) })} · ${tCommon('daysRemaining', { days: daysUntilMaturity })}`,
        subtitleParts: [
          {
            text: tDash('targetMaturity', { date: formatShortDate(config.maturityDate) }),
            className: 'text-slate-600 dark:text-slate-300',
            mono: true,
          },
          {
            text: tCommon('daysRemaining', { days: daysUntilMaturity }),
            className: 'text-amber-700 dark:text-amber-400 classic:text-[#c43c00] font-semibold',
            mono: true,
          },
        ],
        visual: { kind: 'brand' },
        onClick: () => onOpenSheet('pulse'),
      },

      // Slide 3: Monthly Savings Collection Pulse
      {
        id: 'monthly-pulse',
        hue: 'teal',
        kicker: tDash('sheets.pulseTitle', { month: treasury.thisMonthKey }),
        kickerClass: 'text-teal-700 dark:text-teal-400 classic:text-[#c43c00]',
        title: formatMoney(treasury.thisMonthContributionCollected, ccy),
        isNumericTitle: true,
        titleSuffix: `/ ${formatMoney(treasury.thisMonthContributionTarget, ccy)}`,
        subtitle: `${tDash('mobile.banner.clearedShort', {
          cleared: treasury.thisMonthClearanceClearedMembers,
          total: treasury.thisMonthClearanceTotalMembers,
        })} · ${tDash('mobile.banner.dueShort', {
          amount: formatMoney(treasury.thisMonthDueRemaining, ccy),
        })}`,
        visual: {
          kind: 'ring',
          pct: thisMonthContribPct,
          strokeClass: 'stroke-teal-600 dark:stroke-teal-400 classic:stroke-[#f85606]',
          textClass: 'text-teal-800 dark:text-teal-300 classic:text-[#c43c00]',
        },
        onClick: () => onOpenSheet('pulse'),
      },

      // Slide 4: Halal Investment & Cooperative Roadmap (local icon, zero fragile external URL)
      {
        id: 'halal-investment',
        hue: 'sky',
        kicker: tLife('stage2Index'),
        kickerClass: 'text-sky-700 dark:text-sky-400 classic:text-[#c43c00]',
        title: tLife('stage2Title'),
        subtitle: config.halalInvestmentThesis || tLife('caption'),
        isProseSubtitle: true,
        visual: {
          kind: 'icon',
          Icon: QardHasanIcon,
          boxClass: ICON_BOX_SKY,
          iconClass: ICON_CLASS_SKY,
        },
        onClick: () => onOpenSheet('pulse'),
      },
    ];

    // Slide 5: Role-Aware Operational Desk / Member Personal Standing
    if (isAdmin) {
      list.push({
        id: 'admin-queues',
        hue: totalQueueCount > 0 ? 'amber' : 'emerald',
        kicker: tDash('mobile.banner.governanceStatus'),
        kickerClass:
          totalQueueCount > 0
            ? 'text-amber-700 dark:text-amber-400 classic:text-[#c43c00]'
            : 'text-emerald-700 dark:text-emerald-400 classic:text-[#c43c00]',
        title:
          totalQueueCount > 0
            ? tDash('mobile.banner.pendingApprovalsCount', { count: totalQueueCount })
            : tDash('mobile.banner.allQueuesCleared'),
        subtitle: tDash('mobile.banner.queuesBreakdown', {
          deposits: treasury.pendingContributionsCount,
          loans: treasury.pendingLoansReviewCount + treasury.pendingVotesCount,
          kyc: treasury.pendingMembersCount,
        }),
        visual: {
          kind: 'icon',
          Icon: ManagerDeskIcon,
          boxClass: totalQueueCount > 0 ? ICON_BOX_AMBER : ICON_BOX_EMERALD,
          iconClass: totalQueueCount > 0 ? ICON_CLASS_AMBER : ICON_CLASS_EMERALD,
        },
        onClick: () =>
          totalQueueCount > 0 ? onOpenSheet('queues') : onNavigate('committee-desk'),
      });
    } else if (personal.dueContributionAmount > 0) {
      list.push({
        id: 'member-due-reminder',
        hue: 'amber',
        kicker: tDash('mobile.banner.monthlyDuesReminder'),
        kickerClass: 'text-amber-700 dark:text-amber-400 classic:text-[#c43c00]',
        title: formatMoney(personal.dueContributionAmount, ccy),
        isNumericTitle: true,
        titleSuffix: tDash('mobile.banner.dueNowSuffix'),
        subtitle: tDash('mobile.banner.monthsDeadlineMeta', {
          months: personal.dueContributionMonths,
          date: formatShortDate(personal.nextContributionDeadline),
        }),
        visual: {
          kind: 'icon',
          Icon: ContributionIcon,
          boxClass: ICON_BOX_AMBER,
          iconClass: ICON_CLASS_AMBER,
        },
        onClick: () => onNavigate('monthly-contribution'),
      });
    } else if (loanProgress) {
      list.push({
        id: 'member-loan-progress',
        hue: 'sky',
        kicker: `${tDash('alerts.activeLoanRequest')} · ${loanProgress.loan.id}`,
        kickerClass: 'text-sky-700 dark:text-sky-400 classic:text-[#c43c00]',
        title: formatMoney(loanProgress.loan.amount, ccy),
        isNumericTitle: true,
        subtitle: loanProgress.stageCaption,
        isProseSubtitle: true,
        visual: {
          kind: 'ring',
          pct: loanProgress.progressPct,
          strokeClass: 'stroke-sky-600 dark:stroke-sky-400 classic:stroke-[#f85606]',
          textClass: 'text-sky-800 dark:text-sky-300 classic:text-[#c43c00]',
        },
        onClick: () =>
          onNavigate(
            loanProgress.loan.status === 'pending_vote' ? 'voting' : 'qard-hasan'
          ),
      });
    } else {
      list.push({
        id: 'member-standing',
        hue: 'teal',
        kicker: `${tDash('mobile.banner.yourStanding')} · ${user.memberCode}`,
        kickerClass: 'text-teal-700 dark:text-teal-400 classic:text-[#c43c00]',
        title: formatMoney(personal.totalContributed, ccy),
        isNumericTitle: true,
        subtitle: tDash('mobile.banner.depositsVerifiedZeroDue', {
          count: personal.approvedContributionsCount,
        }),
        visual: {
          kind: 'icon',
          Icon: AboutSecurityIcon,
          boxClass: ICON_BOX_TEAL,
          iconClass: ICON_CLASS_TEAL,
        },
        onClick: () => onNavigate('my-amanah'),
      });
    }

    // Slide 6: Governance Ballots / Upcoming Meetings / Qard Hasan Liquidity Reserve
    const totalOpenBallots = treasury.pendingVotesCount + treasury.openDecisionPollsCount;
    if (totalOpenBallots > 0) {
      list.push({
        id: 'open-ballots',
        hue: 'amber',
        kicker: tDash('mobile.banner.shuraBallotsOpen'),
        kickerClass: 'text-amber-700 dark:text-amber-400 classic:text-[#c43c00]',
        title: tDash('mobile.banner.activeBallotsCount', { count: totalOpenBallots }),
        subtitle: tDash('mobile.banner.ballotsBreakdown', {
          loans: treasury.pendingVotesCount,
          polls: treasury.openDecisionPollsCount,
        }),
        visual: {
          kind: 'icon',
          Icon: VotingIcon,
          boxClass: ICON_BOX_AMBER,
          iconClass: ICON_CLASS_AMBER,
        },
        onClick: () => onNavigate('voting'),
      });
    } else if (treasury.upcomingMeetingsCount > 0) {
      list.push({
        id: 'upcoming-meetings',
        hue: 'sky',
        kicker: tDash('mobile.banner.upcomingMeetingKicker'),
        kickerClass: 'text-sky-700 dark:text-sky-400 classic:text-[#c43c00]',
        title: tDash('mobile.banner.scheduledMeetingsCount', {
          count: treasury.upcomingMeetingsCount,
        }),
        subtitle: tDash('mobile.banner.meetingsLiquidityMeta', {
          amount: formatMoney(treasury.availableLiquidity, ccy),
          members: treasury.activeMembersCount,
        }),
        visual: {
          kind: 'icon',
          Icon: MeetingsIcon,
          boxClass: ICON_BOX_SKY,
          iconClass: ICON_CLASS_SKY,
        },
        onClick: () => onNavigate('meetings'),
      });
    } else {
      list.push({
        id: 'liquidity-reserve',
        hue: 'emerald',
        kicker: `${tDash('kpi.liquidityReserve')} · ${tDash('quickCards.zeroInterest')}`,
        kickerClass: 'text-emerald-700 dark:text-emerald-400 classic:text-[#c43c00]',
        title: formatMoney(treasury.availableLiquidity, ccy),
        isNumericTitle: true,
        subtitle: tDash('mobile.banner.liquidityStatsMeta', {
          borrowers: treasury.activeBorrowers.length,
          members: treasury.activeMembersCount,
        }),
        visual: {
          kind: 'icon',
          Icon: ActiveBorrowersIcon,
          boxClass: ICON_BOX_EMERALD,
          iconClass: ICON_CLASS_EMERALD,
        },
        onClick: () =>
          treasury.activeBorrowers.length > 0
            ? onOpenSheet('borrowers')
            : onNavigate('statistics'),
      });
    }

    return list;
  }, [
    ccy,
    config.fundName,
    config.halalInvestmentThesis,
    config.maturityDate,
    daysUntilMaturity,
    isAdmin,
    loanProgress,
    locale,
    onNavigate,
    onOpenSheet,
    personal.approvedContributionsCount,
    personal.dueContributionAmount,
    personal.dueContributionMonths,
    personal.nextContributionDeadline,
    personal.totalContributed,
    phase,
    tCommon,
    tDash,
    tLife,
    thisMonthContribPct,
    todayCalendar,
    totalQueueCount,
    treasury.activeBorrowers.length,
    treasury.activeMembersCount,
    treasury.availableLiquidity,
    treasury.openDecisionPollsCount,
    treasury.pendingContributionsCount,
    treasury.pendingLoansReviewCount,
    treasury.pendingMembersCount,
    treasury.pendingVotesCount,
    treasury.thisMonthClearanceClearedMembers,
    treasury.thisMonthClearanceTotalMembers,
    treasury.thisMonthContributionCollected,
    treasury.thisMonthContributionTarget,
    treasury.thisMonthDueRemaining,
    treasury.thisMonthKey,
    treasury.upcomingMeetingsCount,
    user.memberCode,
  ]);

  const safeIndex = activeIndex < slides.length ? activeIndex : 0;
  const currentSlide = slides[safeIndex];
  const isPaused = mouseHovered || touchInteracting || isPageHidden;

  useEffect(() => {
    if (slides.length <= 1 || isPaused) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [slides.length, isPaused]);

  const goToSlide = (nextIdx: number) => {
    if (slides.length <= 1) return;
    const normalized = ((nextIdx % slides.length) + slides.length) % slides.length;
    if (normalized === safeIndex) return;
    triggerHaptic('selection');
    setActiveIndex(normalized);
    scheduleInteractionResume(3000);
  };

  const stepSlide = (delta: -1 | 1) => {
    if (slides.length <= 1) return;
    triggerHaptic('selection');
    setActiveIndex((prev) => (prev + delta + slides.length) % slides.length);
    scheduleInteractionResume(3000);
  };

  return (
    <motion.section
      aria-roledescription="carousel"
      aria-label={tDash('mobile.banner.carouselLabel')}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setMouseHovered(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') setMouseHovered(false);
      }}
      onTouchStart={(e) => {
        if (resumeTimerRef.current !== null) {
          window.clearTimeout(resumeTimerRef.current);
          resumeTimerRef.current = null;
        }
        setTouchInteracting(true);
        const touch = e.touches[0];
        if (touch) {
          touchStartRef.current = { x: touch.clientX, y: touch.clientY };
        }
      }}
      onTouchEnd={(e) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        if (start && e.changedTouches[0]) {
          const dx = e.changedTouches[0].clientX - start.x;
          const dy = e.changedTouches[0].clientY - start.y;
          if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy) * 1.2) {
            stepSlide(dx < 0 ? 1 : -1);
            return;
          }
        }
        scheduleInteractionResume(1600);
      }}
      onTouchCancel={() => scheduleInteractionResume(1200)}
      className={`relative w-full min-h-[126px] sm:min-h-[132px] overflow-hidden rounded-2xl border ring-1 ring-inset ring-white/80 dark:ring-white/[0.06] classic:ring-0 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.12)] dark:shadow-[0_14px_30px_-12px_rgba(0,0,0,0.56)] transition-colors duration-300 select-none ${CARD_SURFACE_CLASS[currentSlide.hue]}`}
    >
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -top-10 -right-10 w-44 h-44 rounded-full bg-gradient-to-br blur-2xl transition-colors duration-300 ${CORNER_GLOW_CLASS[currentSlide.hue]}`}
      />

      <motion.div
        animate={{ x: `-${safeIndex * 100}%` }}
        transition={
          reducedMotion
            ? { duration: 0.01 }
            : { duration: 0.32, ease: [0.22, 1, 0.36, 1] }
        }
        className="relative z-10 flex items-stretch w-full min-h-[126px] sm:min-h-[132px] will-change-transform"
      >
        {slides.map((slide, idx) => {
          const isActive = idx === safeIndex;
          return (
            <button
              key={slide.id}
              type="button"
              onClick={() => {
                triggerHaptic('nav');
                slide.onClick();
              }}
              tabIndex={isActive ? 0 : -1}
              aria-hidden={!isActive}
              aria-label={slide.title ? `${slide.kicker} · ${slide.title}` : slide.kicker}
              className={`w-full min-h-[126px] sm:min-h-[132px] shrink-0 px-4 pt-3 pb-7 sm:px-5 sm:pt-3.5 sm:pb-7 flex items-center justify-between gap-2.5 text-left cursor-pointer active:opacity-95 transition-opacity ${
                isActive ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              {/* Content Column */}
              <div className="flex-1 min-w-0 space-y-1">
                {slide.isToday ? (
                  todayCalendar ? (
                    <>
                      <div>
                        <span className="inline-block font-display text-[15px] font-bold tracking-tight text-slate-900 dark:text-white border-b-2 border-emerald-600/75 dark:border-[#00ED64]/75 classic:border-[#f85606] pb-0.5 leading-none">
                          {slide.kicker}
                        </span>
                      </div>
                      <h2 className="text-[15px] sm:text-base font-bold tracking-tight text-slate-900 dark:text-white leading-snug truncate tabular-nums">
                        {slide.title}
                      </h2>
                    </>
                  ) : (
                    <div className="space-y-1.5" aria-hidden="true">
                      <div className="h-4 w-10 rounded bg-slate-200/70 dark:bg-slate-700/60" />
                      <div className="h-5 w-44 rounded bg-slate-200/70 dark:bg-slate-700/60" />
                      <div className="h-3.5 w-52 rounded bg-slate-200/60 dark:bg-slate-700/50" />
                    </div>
                  )
                ) : (
                  <>
                    <div
                      className={`text-xs font-semibold leading-snug truncate ${slide.kickerClass}`}
                    >
                      {slide.kicker}
                    </div>
                    <div className="flex items-baseline gap-1.5 min-w-0">
                      <h2
                        className={`text-[15.5px] sm:text-base font-bold tracking-tight text-slate-900 dark:text-white leading-tight truncate ${
                          slide.isNumericTitle ? 'font-mono tabular-nums' : ''
                        }`}
                      >
                        {slide.title}
                      </h2>
                      {slide.titleSuffix && (
                        <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                          {slide.titleSuffix}
                        </span>
                      )}
                    </div>
                  </>
                )}

                {(!slide.isToday || todayCalendar) &&
                  (slide.subtitleParts && slide.subtitleParts.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-snug tabular-nums">
                      {slide.subtitleParts.map((part, pIdx) => (
                        <span key={`${slide.id}-p-${pIdx}`} className="inline-flex items-center gap-1.5">
                          {pIdx > 0 && (
                            <span
                              aria-hidden="true"
                              className="text-slate-400 dark:text-slate-600"
                            >
                              ·
                            </span>
                          )}
                          <span
                            className={`${part.mono ? 'font-mono' : ''} ${
                              part.className || 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {part.text}
                          </span>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div
                      className={`text-xs text-slate-600 dark:text-slate-300 leading-snug truncate ${
                        slide.isProseSubtitle ? '' : 'font-mono tabular-nums'
                      }`}
                    >
                      {slide.subtitle}
                    </div>
                  ))}
              </div>

              {/* Right Visual Anchor */}
              <div className="flex items-center gap-1.5 shrink-0">
                {slide.visual.kind === 'brand' &&
                  (!bannerImgFailed ? (
                    <div className="w-[116px] sm:w-[152px] h-[72px] sm:h-[84px] overflow-hidden flex items-center justify-center pointer-events-none select-none">
                      <img
                        src="/images/amanah-dashboard-banner.png"
                        alt=""
                        aria-hidden="true"
                        onError={() => setBannerImgFailed(true)}
                        className="w-full h-full object-contain scale-[1.52] mix-blend-multiply dark:invert dark:hue-rotate-180 dark:mix-blend-screen dark:opacity-90"
                      />
                    </div>
                  ) : (
                    <span
                      className={`w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0 ${ICON_BOX_EMERALD}`}
                    >
                      <CharterIcon
                        className={`w-[22px] h-[22px] ${ICON_CLASS_EMERALD}`}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    </span>
                  ))}

                {slide.visual.kind === 'ring' && (
                  <SlideProgressRing
                    pct={slide.visual.pct}
                    strokeClass={slide.visual.strokeClass}
                    textClass={slide.visual.textClass}
                  />
                )}

                {slide.visual.kind === 'icon' && (
                  <span
                    className={`w-12 h-12 rounded-2xl border shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_3px_10px_-5px_rgba(0,104,74,0.12)] dark:shadow-none classic:shadow-none flex items-center justify-center shrink-0 ${slide.visual.boxClass}`}
                  >
                    <slide.visual.Icon
                      className={`w-[22px] h-[22px] ${slide.visual.iconClass}`}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  </span>
                )}

                <ChevronRight
                  className={`w-4 h-4 shrink-0 ${CHEVRON_CLASS[slide.hue]}`}
                  aria-hidden="true"
                />
              </div>
            </button>
          );
        })}
      </motion.div>

      {/* Compact Bottom Slide Controls */}
      <div className="absolute inset-x-0 bottom-0 z-20 px-3.5 sm:px-4 pb-1.5 flex items-center justify-between gap-2 pointer-events-none">
        <div
          className="flex items-center gap-1 pointer-events-auto"
          role="tablist"
          aria-label={tDash('mobile.banner.carouselLabel')}
        >
          {slides.map((slide, idx) => {
            const active = idx === safeIndex;
            return (
              <button
                key={slide.id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={tDash('mobile.banner.goToSlide', { index: idx + 1 })}
                onClick={() => goToSlide(idx)}
                className="h-5 flex items-center justify-center px-0.5 cursor-pointer focus-visible:rounded-sm"
              >
                <span
                  className={`block h-1.5 rounded-full transition-all duration-200 ${
                    active
                      ? `w-5 ${ACTIVE_BAR_CLASS[currentSlide.hue]}`
                      : 'w-2 bg-slate-400/45 dark:bg-slate-600/70 hover:bg-slate-500/70'
                  }`}
                />
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-0.5 pointer-events-auto">
          <button
            type="button"
            onClick={() => stepSlide(-1)}
            aria-label={tDash('mobile.banner.prevSlide')}
            className="w-6 h-5 rounded-md flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <span className="font-mono text-xs font-medium tabular-nums text-slate-500 dark:text-slate-400 px-0.5">
            {tDash('mobile.banner.slideOf', {
              current: safeIndex + 1,
              total: slides.length,
            })}
          </span>
          <button
            type="button"
            onClick={() => stepSlide(1)}
            aria-label={tDash('mobile.banner.nextSlide')}
            className="w-6 h-5 rounded-md flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </motion.section>
  );
}
