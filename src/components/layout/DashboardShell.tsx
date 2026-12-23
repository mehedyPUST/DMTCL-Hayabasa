'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  BadgeCheck,
  BellRing,
  CalendarClock,
  ChartColumn,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleUserRound,
  ClipboardCheck,
  FileSpreadsheet,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  Settings2,
  ShieldCheck,
  UserCheck,
  UserCog,
  UsersRound,
  Vote,
  X,
  XCircle,
  Wallet,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import { AuditLogView } from '../ledger/AuditLogView.tsx';
import { AdminSiteSettingsView, type SettingsTabId } from '../admin/AdminSiteSettingsView.tsx';
import { AmanahLogo } from './AmanahLogo.tsx';
import { useCoopSession } from './AppProviders.tsx';
import { DirectoryView, type DirectoryTab } from '../public/DirectoryView.tsx';
import { FinancialLedgerView, type FinancialLedgerTab } from '../ledger/FinancialLedgerView.tsx';
import { MeetingsView } from '../governance/MeetingsView.tsx';
import { MobileDashboardShellSkeleton } from './DashboardSkeletons.tsx';
import { HeaderNotificationBell } from '../notifications/HeaderNotificationBell.tsx';
import { LanguageSwitcher } from './LanguageSwitcher.tsx';
import { NavbarTodayDate } from './NavbarTodayDate.tsx';
import { CommitteeDeskView, type CommitteeDeskTab } from '../governance/CommitteeDeskView.tsx';
import { AccountProfileView } from '../members/AccountProfileView.tsx';
import { MemberPublicProfileView } from '../members/MemberPublicProfileView.tsx';
import { MemberRegistrySection } from '../members/MemberRegistrySection.tsx';
import { MobileDashboardHome } from './MobileDashboardHome.tsx';
import {
  BalanceSheetIcon,
  HomeTabIcon,
  MyAmanahIcon,
  NotificationBellIcon,
  TransactionHistoryIcon,
} from '../dashboard/MobileTileIcons.tsx';
import { MyAmanahView, type MyAmanahTab } from '../dashboard/MyAmanahView.tsx';
import {
  NotificationBlinkMarker,
  isMeetingOrNoticeBoardNotification,
  isNotificationForUser,
} from '../notifications/NotificationBlinkMarker.tsx';
import { NotificationsView } from '../notifications/NotificationsView.tsx';
import { OverviewView } from '../dashboard/OverviewView.tsx';
import { PullToRefreshIndicator, usePullToRefresh } from './PullToRefresh.tsx';
import { ActionModal } from '../forms/ActionModal.tsx';
import { PwaUpdateButton } from './PwaUpdateButton.tsx';
import { RequestQardHasanModal } from '../loans/RequestQardHasanModal.tsx';
import { DashboardRoleSwitcher } from '../auth/SessionRolePicker.tsx';
import { ThemeSwitcher } from './ThemeSwitcher.tsx';
import { StatisticsView } from '../dashboard/StatisticsView.tsx';
import { useToast } from './ToastProvider.tsx';
import { VotingView } from '../governance/VotingView.tsx';
import { translateRoleLabel } from '../../i18n/messages.ts';
import { queryKeys } from '../../lib/queryKeys.ts';
import { api } from '../../utils/api.ts';
import type {
  Saving,
  CoopMeeting,
  DashboardOverview,
  DashboardSectionId,
  DecisionPoll,
  EmailNotification,
  HalalProject,
  QardHasanRequest,
  P2pPaymentAssignment,
  ProfileChangeRequest,
  SessionRole,
} from '../../types/cooperative.ts';
import { formatDateTime, formatMoney } from '../../utils/format.ts';
import { getWorkspaceToken } from '../../utils/googleWorkspace.ts';
import { triggerHaptic } from '../../utils/haptics.ts';
import {
  isMobileViewport,
  navigateWithHardFallback,
  setMobileBrowseMode,
} from '../../utils/mobileSession.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';
import {
  ALL_COMMITTEE_DESK_TABS,
  type CommitteeDeskUrlSlug,
  canAccessCommitteeDeskTab,
  canAccessDashboardSection,
  canActiveRoleOpenDeskSlug,
  canActiveRoleOpenSection,
  getAllowedSessionRolesForDeskSlug,
  getAllowedSessionRolesForDeskTab,
  getAllowedSessionRolesForSection,
  getCommitteeDeskSlugLabel,
  getCommitteeDeskUrlSlug,
  getDashboardSectionLabel,
  getDeskLabel,
  getRoleSidebarSections,
  normalizeRequestedDashboardSection,
  resolveCommitteeDeskSlugToRole,
  resolveDashboardRoleAccess,
  resolveRoleAccessForSessionRole,
  resolveSectionAlias,
} from '../../utils/navigation.ts';
import { isSessionRole, sessionRoleToBaseRole } from '../../utils/roles.ts';
import { collectIncomingP2pAckItems } from '../../utils/p2pAckItems.ts';
import { resolveProjectStartDate } from '../../utils/projectDates.ts';
import { subscribeRealtimeEvents, type RealtimeStreamStatus } from '../../utils/realtimeClient.ts';
import { AccessDeniedModal } from '../auth/AccessDeniedModal.tsx';
import { P2pRecipientAckModal } from '../contributions/P2pRecipientAckWindow.tsx';

const EMPTY_SAVINGS: Saving[] = [];
const EMPTY_QARD_HASANS: QardHasanRequest[] = [];
const EMPTY_HALAL_PROJECTS: HalalProject[] = [];
const EMPTY_POLLS: DecisionPoll[] = [];
const EMPTY_MEETINGS: CoopMeeting[] = [];
const EMPTY_PROFILE_REQUESTS: ProfileChangeRequest[] = [];
const EMPTY_NOTIFICATIONS: EmailNotification[] = [];
const EMPTY_P2P_ASSIGNMENTS: P2pPaymentAssignment[] = [];

type NavIconColor = 'emerald' | 'teal' | 'amber' | 'sky' | 'violet' | 'rose' | 'slate';
type NavGroupKey = 'moneyTreasury' | 'cooperativeShura' | 'manager' | 'admin' | 'accountApp';

interface NavItemConfig {
  id: DashboardSectionId;
  label: string;
  Icon: typeof ChartColumn;
  group: NavGroupKey;
  iconColor: NavIconColor;
}

const MEMBER_NAV_ITEMS: NavItemConfig[] = [
  { id: 'fund-overview', label: 'Overview', Icon: LayoutDashboard, group: 'moneyTreasury', iconColor: 'emerald' },
  { id: 'my-amanah', label: 'My Jiran', Icon: Wallet, group: 'moneyTreasury', iconColor: 'teal' },
  { id: 'balance-sheet', label: 'Balance Sheet', Icon: FileSpreadsheet, group: 'moneyTreasury', iconColor: 'teal' },
  { id: 'statistics', label: 'Analytics', Icon: ChartColumn, group: 'moneyTreasury', iconColor: 'emerald' },
  { id: 'voting', label: 'Voting', Icon: Vote, group: 'cooperativeShura', iconColor: 'amber' },
  { id: 'meetings', label: 'Meetings', Icon: CalendarClock, group: 'cooperativeShura', iconColor: 'teal' },
  { id: 'members', label: 'Members', Icon: UsersRound, group: 'cooperativeShura', iconColor: 'sky' },
  { id: 'notifications', label: 'Notifications', Icon: BellRing, group: 'accountApp', iconColor: 'amber' },
  { id: 'my-profile', label: 'Profile', Icon: CircleUserRound, group: 'accountApp', iconColor: 'slate' },
];

const COMMITTEE_NAV_ITEMS: NavItemConfig[] = [
  { id: 'committee-desk', label: 'Accounts & Governance Desk', Icon: ClipboardCheck, group: 'manager', iconColor: 'amber' },
  { id: 'member-registry', label: 'Member Registry', Icon: UserCheck, group: 'manager', iconColor: 'sky' },
];

const ADMIN_PRIMARY_ITEMS: NavItemConfig[] = [
  { id: 'fund-overview', label: 'Overview', Icon: LayoutDashboard, group: 'moneyTreasury', iconColor: 'emerald' },
  { id: 'balance-sheet', label: 'Balance Sheet', Icon: FileSpreadsheet, group: 'moneyTreasury', iconColor: 'teal' },
  { id: 'statistics', label: 'Analytics', Icon: ChartColumn, group: 'moneyTreasury', iconColor: 'emerald' },
  { id: 'voting', label: 'Voting', Icon: Vote, group: 'cooperativeShura', iconColor: 'amber' },
  { id: 'meetings', label: 'Meetings', Icon: CalendarClock, group: 'cooperativeShura', iconColor: 'teal' },
  { id: 'members', label: 'Members', Icon: UsersRound, group: 'cooperativeShura', iconColor: 'sky' },
  { id: 'notifications', label: 'Notifications', Icon: BellRing, group: 'accountApp', iconColor: 'amber' },
  { id: 'my-profile', label: 'Profile', Icon: CircleUserRound, group: 'accountApp', iconColor: 'slate' },
];

const ADMIN_NAV_ITEMS: NavItemConfig[] = [
  { id: 'member-registry', label: 'Users & Roles', Icon: UserCog, group: 'admin', iconColor: 'sky' },
  { id: 'committee-desk', label: 'Governance Desk', Icon: ShieldCheck, group: 'admin', iconColor: 'amber' },
  { id: 'site-settings', label: 'Site Settings', Icon: Settings2, group: 'admin', iconColor: 'slate' },
  { id: 'site-activity', label: 'Site Activity', Icon: Activity, group: 'admin', iconColor: 'rose' },
];

const NAV_ITEM_BY_ID: Partial<Record<DashboardSectionId, NavItemConfig>> = Object.fromEntries(
  [...MEMBER_NAV_ITEMS, ...COMMITTEE_NAV_ITEMS].map((item) => [item.id, item])
);

const SECTION_ICON_COLOR_MAP: Partial<Record<DashboardSectionId, NavIconColor>> = {
  'fund-overview': 'emerald',
  'monthly-savings': 'emerald',
  'qard-hasan': 'amber',
  'my-amanah': 'teal',
  'transaction-history': 'violet',
  'balance-sheet': 'teal',
  'monthly-payment-orders': 'sky',
  voting: 'amber',
  meetings: 'teal',
  members: 'sky',
  committees: 'emerald',
  statistics: 'emerald',
  'committee-desk': 'amber',
  'member-registry': 'sky',
  'site-settings': 'slate',
  'site-activity': 'rose',
  notifications: 'amber',
  'my-profile': 'slate',
};

const NAV_ICON_CHIP_STYLES: Record<NavIconColor, { box: string; icon: string }> = {
  emerald: {
    box: 'bg-emerald-50/90 dark:bg-[#023430] border-emerald-200/80 dark:border-[#0B5340] group-hover:bg-emerald-100/90 dark:group-hover:bg-[#033F3A] group-hover:border-emerald-300/90 dark:group-hover:border-[#00ED64]/45',
    icon: 'text-emerald-700 dark:text-[#00ED64]',
  },
  teal: {
    box: 'bg-teal-50/90 dark:bg-[#042E38] border-teal-200/80 dark:border-[#114B59] group-hover:bg-teal-100/90 dark:group-hover:bg-[#063844] group-hover:border-teal-300/90 dark:group-hover:border-[#2DD4BF]/45',
    icon: 'text-teal-700 dark:text-[#2DD4BF]',
  },
  amber: {
    box: 'bg-amber-50/95 dark:bg-[#291F05] border-amber-200/85 dark:border-[#5C4408] group-hover:bg-amber-100/90 dark:group-hover:bg-[#332707] group-hover:border-amber-300/90 dark:group-hover:border-[#FFC010]/45',
    icon: 'text-amber-700 dark:text-[#FFC010]',
  },
  sky: {
    box: 'bg-sky-50/95 dark:bg-[#06293B] border-sky-200/85 dark:border-[#134C6B] group-hover:bg-sky-100/90 dark:group-hover:bg-[#09344A] group-hover:border-sky-300/90 dark:group-hover:border-[#38BDF8]/45',
    icon: 'text-sky-700 dark:text-[#38BDF8]',
  },
  violet: {
    box: 'bg-violet-50/95 dark:bg-[#1F163D] border-violet-200/85 dark:border-[#3E2C73] group-hover:bg-violet-100/90 dark:group-hover:bg-[#271C4B] group-hover:border-violet-300/90 dark:group-hover:border-[#C4B5FD]/45',
    icon: 'text-violet-700 dark:text-[#C4B5FD]',
  },
  rose: {
    box: 'bg-rose-50/95 dark:bg-[#360E14] border-rose-200/85 dark:border-[#6B1D28] group-hover:bg-rose-100/90 dark:group-hover:bg-[#42121A] group-hover:border-rose-300/90 dark:group-hover:border-[#FF6960]/45',
    icon: 'text-rose-700 dark:text-[#FF6960]',
  },
  slate: {
    box: 'bg-slate-100/90 dark:bg-[#112733] border-slate-200/85 dark:border-[#214152] group-hover:bg-slate-200/75 dark:group-hover:bg-[#163140] group-hover:border-slate-300/90 dark:group-hover:border-[#889397]/45',
    icon: 'text-slate-600 dark:text-[#C1C7C6]',
  },
};

type SectionAccentTone = 'emerald' | 'amber';

const SECTION_TONE_MAP: Record<DashboardSectionId, SectionAccentTone> = {
  'fund-overview': 'emerald',
  'monthly-savings': 'emerald',
  'my-amanah': 'emerald',
  'qard-hasan': 'emerald',
  statistics: 'emerald',
  'transaction-history': 'emerald',
  voting: 'amber',
  notifications: 'amber',
  committees: 'emerald',
  'committee-desk': 'amber',
  'my-profile': 'emerald',
  members: 'emerald',
  'balance-sheet': 'emerald',
  'monthly-payment-orders': 'emerald',
  'member-profile': 'emerald',
  meetings: 'emerald',
  'member-registry': 'emerald',
  'site-settings': 'emerald',
  'site-activity': 'emerald',
};

const SIDEBAR_TONE_STYLES: Record<
  SectionAccentTone,
  {
    pillBg: string;
    activeText: string;
    activeIcon: string;
    activeIconBox: string;
  }
> = {
  emerald: {
    pillBg:
      'bg-emerald-500/12 dark:bg-[#023430]/75 border border-emerald-500/25 dark:border-[#0B5340]',
    activeText: 'text-emerald-800 dark:text-[#E3FCF7] font-semibold',
    activeIcon: 'text-emerald-600 dark:text-[#00ED64]',
    activeIconBox:
      'bg-emerald-500/15 dark:bg-[#033F3A] border-emerald-500/30 dark:border-[#00ED64]/45',
  },
  amber: {
    pillBg:
      'bg-amber-500/12 dark:bg-[#291F05]/75 border border-amber-500/25 dark:border-[#5C4408]',
    activeText: 'text-amber-800 dark:text-[#FEF7DB] font-semibold',
    activeIcon: 'text-amber-600 dark:text-[#FFC010]',
    activeIconBox:
      'bg-amber-500/15 dark:bg-[#332707] border-amber-500/30 dark:border-[#FFC010]/45',
  },
};

function playSubtleAlertChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    [587.33, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      gain.gain.setValueAtTime(0.001, now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.26);
    });

    window.setTimeout(() => {
      void ctx.close().catch(() => { });
    }, 500);
  } catch {
    // Web Audio may be blocked prior to user gesture
  }
}

const DASHBOARD_VIEW_VARIANTS = {
  enter: (dir: number) => ({
    opacity: 0,
    x: dir !== 0 ? dir * 14 : 0,
    y: dir === 0 ? 8 : 0,
    scale: 0.992,
  }),
  center: {
    opacity: 1,
    x: 0,
    y: 0,
    scale: 1,
    transition: {
      duration: 0.22,
      ease: [0.16, 1, 0.3, 1] as const,
    },
  },
  exit: (dir: number) => ({
    opacity: 0,
    x: dir !== 0 ? dir * -10 : 0,
    y: dir === 0 ? -4 : 0,
    scale: 0.995,
    transition: {
      duration: 0.13,
      ease: [0.4, 0, 1, 1] as const,
    },
  }),
};

const DASHBOARD_HEADER_TITLE_VARIANTS = {
  enter: (dir: number) => ({
    opacity: 0,
    y: dir >= 0 ? 5 : -5,
  }),
  center: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.15,
      ease: [0.16, 1, 0.3, 1] as const,
    },
  },
  exit: (dir: number) => ({
    opacity: 0,
    y: dir >= 0 ? -4 : 4,
    transition: {
      duration: 0.09,
      ease: [0.4, 0, 1, 1] as const,
    },
  }),
};

export function DashboardShell() {
  const router = useRouter();
  const tCommon = useTranslations('Common');
  const tNav = useTranslations('Navigation');
  const tDash = useTranslations('Dashboard');
  const toast = useToast();
  const {
    user,
    authChecking,
    refreshUser,
    switchSessionRole,
    logout,
    locale,
    workspace,
    connectingGoogle,
    googleAuthError,
    clearGoogleAuthError,
    handleConnectGoogle,
    handleDisconnectGoogle,
  } = useCoopSession();
  const [switchingRole, setSwitchingRole] = useState(false);

  const [activeSection, setActiveSection] = useState<DashboardSectionId>('fund-overview');
  const [navDirection, setNavDirection] = useState(0);
  const activeSectionRef = useRef<DashboardSectionId>('fund-overview');
  activeSectionRef.current = activeSection;
  const [notificationModalOpen, setNotificationModalOpen] = useState(false);
  const [viewingMemberId, setViewingMemberId] = useState<string | null>(null);
  const [profileReturnSection, setProfileReturnSection] =
    useState<DashboardSectionId>('fund-overview');
  const [preselectedBillingMonth, setPreselectedBillingMonth] = useState<string | null>(null);
  const [myAmanahTabRequest, setMyAmanahTabRequest] = useState<{
    tab: MyAmanahTab;
    key: number;
  } | null>(null);
  const [ledgerTabRequest, setLedgerTabRequest] = useState<{
    tab: FinancialLedgerTab;
    key: number;
  } | null>(null);
  const [activeLedgerTab, setActiveLedgerTab] = useState<FinancialLedgerTab>('sheet');
  const [directoryTabRequest, setDirectoryTabRequest] = useState<{
    tab: DirectoryTab;
    key: number;
  } | null>(null);
  const [managerDeskTabRequest, setManagerDeskTabRequest] = useState<{
    tab: CommitteeDeskTab;
    key: number;
  } | null>(null);
  const [settingsTabRequest, setSettingsTabRequest] = useState<{
    tab: SettingsTabId;
    focus?: 'monthly-savings';
    key: number;
  } | null>(null);
  const [accessDeniedState, setAccessDeniedState] = useState<{
    targetSection: DashboardSectionId;
    deskSlug?: CommitteeDeskUrlSlug;
    deskTab?: CommitteeDeskTab;
    myAmanahTab?: MyAmanahTab;
    targetLabel: string;
    allowedRoles: SessionRole[];
    switchableRoles: SessionRole[];
  } | null>(null);
  const [portalMounted, setPortalMounted] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileTabTap, setMobileTabTap] = useState<{ id: string; seq: number } | null>(null);
  const mobileTabTapTimerRef = useRef<number | null>(null);
  const [failedDrawerPhotoUrl, setFailedDrawerPhotoUrl] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const drawerHistoryPushedRef = useRef(false);
  const pushRoleSwitchInFlightRef = useRef(false);
  const drawerModalTokenRef = useRef<symbol | null>(null);
  if (!drawerModalTokenRef.current) {
    drawerModalTokenRef.current = Symbol('DashboardMobileDrawer');
  }

  const triggerMobileTabTap = useCallback((id: string) => {
    setMobileTabTap((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
    if (mobileTabTapTimerRef.current !== null) {
      window.clearTimeout(mobileTabTapTimerRef.current);
    }
    mobileTabTapTimerRef.current = window.setTimeout(() => {
      setMobileTabTap(null);
      mobileTabTapTimerRef.current = null;
    }, 440);
  }, []);

  useEffect(() => {
    return () => {
      if (mobileTabTapTimerRef.current !== null) {
        window.clearTimeout(mobileTabTapTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setPortalMounted(true);
  }, []);

  useBodyScrollLock(mobileNavOpen);

  useEffect(() => {
    try {
      if (window.localStorage.getItem('amanah.dashboard.sidebarCollapsed') === '1') {
        setSidebarCollapsed(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('amanah.dashboard.sidebarCollapsed', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const openMobileDrawer = useCallback(() => {
    triggerHaptic('drawer');
    setMobileNavOpen(true);
    if (typeof window !== 'undefined' && !drawerHistoryPushedRef.current) {
      window.history.pushState(
        { ...(window.history.state || {}), mobileDrawer: true },
        '',
        window.location.href
      );
      drawerHistoryPushedRef.current = true;
    }
  }, []);

  const closeMobileDrawer = useCallback(() => {
    triggerHaptic('drawer');
    setMobileNavOpen(false);
    if (typeof window !== 'undefined' && drawerHistoryPushedRef.current) {
      drawerHistoryPushedRef.current = false;
      window.history.back();
    }
  }, []);

  useEffect(() => {
    if (!mobileNavOpen || !drawerModalTokenRef.current) return;
    const token = drawerModalTokenRef.current;
    const unregister = registerTopModal(token);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token)) {
        e.preventDefault();
        e.stopPropagation();
        closeMobileDrawer();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      unregister();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [mobileNavOpen, closeMobileDrawer]);

  // Allow mobile users to open the hamburger menu by sliding left-to-right (and close right-to-left)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let startX = 0;
    let startY = 0;
    let tracking: 'open' | 'close' | null = null;
    let isEdgeStart = false;
    let triggered = false;

    const isInsideBlockedOrHorizontalScroller = (target: EventTarget | null): boolean => {
      let el = target instanceof HTMLElement ? target : null;
      while (el && el !== document.body) {
        const tag = el.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION') {
          return true;
        }
        if (
          el.getAttribute('role') === 'dialog' ||
          el.getAttribute('aria-modal') === 'true' ||
          el.hasAttribute('data-no-drawer-swipe')
        ) {
          return true;
        }
        const style = window.getComputedStyle(el);
        const overflowX = style.overflowX;
        if (
          (overflowX === 'auto' || overflowX === 'scroll') &&
          el.scrollWidth > el.clientWidth + 4
        ) {
          return true;
        }
        el = el.parentElement;
      }
      return false;
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (window.innerWidth >= 1024 || e.touches.length !== 1) {
        tracking = null;
        return;
      }
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      triggered = false;

      if (mobileNavOpen) {
        tracking = 'close';
        return;
      }

      if (document.querySelector('[data-no-drawer-swipe], [role="dialog"]')) {
        tracking = null;
        return;
      }

      const vw = window.innerWidth;
      isEdgeStart = startX <= 36;
      if (isEdgeStart) {
        tracking = 'open';
        return;
      }

      if (startX <= vw * 0.5 && !isInsideBlockedOrHorizontalScroller(e.target)) {
        tracking = 'open';
        return;
      }

      tracking = null;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!tracking || triggered || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      // Abort gesture if user is scrolling vertically
      if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx) * 0.85) {
        tracking = null;
        return;
      }

      if (tracking === 'open') {
        const minDistance = isEdgeStart ? 32 : 52;
        const horizontalRatio = isEdgeStart ? 1.25 : 1.5;
        if (dx >= minDistance && Math.abs(dx) > Math.abs(dy) * horizontalRatio) {
          triggered = true;
          tracking = null;
          openMobileDrawer();
        }
      } else if (tracking === 'close') {
        if (dx <= -40 && Math.abs(dx) > Math.abs(dy) * 1.25) {
          triggered = true;
          tracking = null;
          closeMobileDrawer();
        }
      }
    };

    const handleTouchEnd = () => {
      tracking = null;
      triggered = false;
    };

    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [mobileNavOpen, openMobileDrawer, closeMobileDrawer]);

  const queryClient = useQueryClient();
  const activeUserId = user?.id ?? null;
  const workspaceEnabled = Boolean(activeUserId);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStreamStatus>('connecting');
  const serverlessPollingMode =
    realtimeStatus === 'disabled' || realtimeStatus === 'reconnecting';
  const activeSectionPollMs = serverlessPollingMode ? 45_000 : 120_000;
  const passivePollMs = serverlessPollingMode ? 90_000 : 180_000;

  const overviewQuery = useQuery({
    queryKey: queryKeys.dashboard.overview(),
    queryFn: () => api.getDashboard(),
    enabled: workspaceEnabled,
    refetchInterval: serverlessPollingMode ? 45_000 : 120_000,
    refetchIntervalInBackground: false,
  });
  const savingsQuery = useQuery({
    queryKey: queryKeys.dashboard.savings(),
    queryFn: () => api.getSavings(),
    enabled: workspaceEnabled,
    refetchInterval:
      activeSection === 'monthly-savings' ||
      activeSection === 'my-amanah' ||
      activeSection === 'committee-desk' ||
      activeSection === 'balance-sheet' ||
      activeSection === 'transaction-history' ||
      activeSection === 'fund-overview'
        ? activeSectionPollMs
        : false,
    refetchIntervalInBackground: false,
  });
  const qardHasansQuery = useQuery({
    queryKey: queryKeys.dashboard.qardHasans(),
    queryFn: () => api.getQardHasans(),
    enabled: workspaceEnabled,
    refetchInterval:
      activeSection === 'qard-hasan' ||
      activeSection === 'voting' ||
      activeSection === 'committee-desk' ||
      activeSection === 'balance-sheet' ||
      activeSection === 'my-amanah' ||
      activeSection === 'fund-overview'
        ? activeSectionPollMs
        : false,
    refetchIntervalInBackground: false,
  });
  const halalProjectsQuery = useQuery({
    queryKey: queryKeys.dashboard.halalProjects(),
    queryFn: () => api.getHalalProjects(),
    enabled: workspaceEnabled,
    refetchInterval:
      activeSection === 'voting' ||
      activeSection === 'committee-desk' ||
      activeSection === 'fund-overview'
        ? passivePollMs
        : false,
    refetchIntervalInBackground: false,
  });
  const notificationsQuery = useQuery({
    queryKey: queryKeys.dashboard.notifications(),
    queryFn: () => api.getNotifications(),
    enabled: workspaceEnabled,
    refetchInterval:
      activeSection === 'notifications'
        ? serverlessPollingMode
          ? 45_000
          : 90_000
        : passivePollMs,
    refetchIntervalInBackground: false,
  });
  const pollsQuery = useQuery({
    queryKey: queryKeys.dashboard.polls(),
    queryFn: () => api.getPolls(),
    enabled: workspaceEnabled,
    refetchInterval:
      activeSection === 'voting' || activeSection === 'committee-desk'
        ? activeSectionPollMs
        : false,
    refetchIntervalInBackground: false,
  });
  const meetingsQuery = useQuery({
    queryKey: queryKeys.dashboard.meetings(),
    queryFn: () => api.getMeetings(),
    enabled: workspaceEnabled,
    refetchInterval:
      activeSection === 'meetings' ||
      activeSection === 'committee-desk' ||
      activeSection === 'notifications'
        ? passivePollMs
        : false,
    refetchIntervalInBackground: false,
  });
  const profileChangeRequestsQuery = useQuery({
    queryKey: queryKeys.dashboard.profileChangeRequests(),
    queryFn: () => api.getProfileChangeRequests(),
    enabled: workspaceEnabled,
    refetchInterval:
      activeSection === 'my-profile' ||
      activeSection === 'committee-desk' ||
      activeSection === 'member-registry'
        ? activeSectionPollMs
        : false,
    refetchIntervalInBackground: false,
  });
  const p2pAssignmentsQuery = useQuery({
    queryKey: queryKeys.dashboard.p2pAssignments(),
    queryFn: () => api.getP2pAssignments(),
    enabled: workspaceEnabled,
    refetchInterval:
      activeSection === 'committee-desk' ||
      activeSection === 'my-amanah' ||
      activeSection === 'monthly-savings' ||
      activeSection === 'qard-hasan' ||
      activeSection === 'fund-overview'
        ? activeSectionPollMs
        : false,
    refetchIntervalInBackground: false,
  });

  const overview = overviewQuery.data ?? null;
  const roleAccess = useMemo(
    () => resolveDashboardRoleAccess(user, overview?.personal),
    [user, overview?.personal]
  );
  const {
    availableSessionRoles: grantedRoles,
    activeSessionRole,
    isAdmin,
    isAccountsMember,
    isShuraMember,
    isBankHolderMember,
    isSmsReceiver,
    isGovernanceCommittee,
    isCommitteeMember,
    isStaff,
  } = roleAccess;
  const savings = savingsQuery.data?.savings ?? EMPTY_SAVINGS;
  const qardHasans = qardHasansQuery.data?.qardHasans ?? EMPTY_QARD_HASANS;
  const halalProjects = halalProjectsQuery.data?.projects ?? EMPTY_HALAL_PROJECTS;
  const polls = pollsQuery.data?.polls ?? EMPTY_POLLS;
  const meetings = meetingsQuery.data?.meetings ?? EMPTY_MEETINGS;
  const profileChangeRequests =
    profileChangeRequestsQuery.data?.requests ?? EMPTY_PROFILE_REQUESTS;
  const p2pAssignments = p2pAssignmentsQuery.data?.assignments ?? EMPTY_P2P_ASSIGNMENTS;
  const notifications = notificationsQuery.data?.notifications ?? EMPTY_NOTIFICATIONS;
  const notificationsLoaded = notificationsQuery.data !== undefined;
  const notificationsLoading = workspaceEnabled && notificationsQuery.isPending && !notificationsLoaded;
  const userUnreadCount = useMemo(() => {
    if (!user) return 0;
    return notifications.filter(
      (n) => !n.readByRecipient && isNotificationForUser(n, user, isCommitteeMember)
    ).length;
  }, [notifications, user, isCommitteeMember]);
  const hasUnreadPriorityNotification = useMemo(() => {
    if (!user) return false;
    return notifications.some(
      (n) =>
        !n.readByRecipient &&
        isNotificationForUser(n, user, isCommitteeMember) &&
        isMeetingOrNoticeBoardNotification(n)
    );
  }, [notifications, user, isCommitteeMember]);

  const overviewLoading = workspaceEnabled && overviewQuery.isPending && !overview;
  const savingsLoading =
    workspaceEnabled && savingsQuery.isPending && savingsQuery.data === undefined;
  const qardHasansLoading = workspaceEnabled && qardHasansQuery.isPending && qardHasansQuery.data === undefined;
  const halalProjectsLoading =
    workspaceEnabled && halalProjectsQuery.isPending && halalProjectsQuery.data === undefined;
  const pollsLoading = workspaceEnabled && pollsQuery.isPending && pollsQuery.data === undefined;
  const meetingsLoading =
    workspaceEnabled && meetingsQuery.isPending && meetingsQuery.data === undefined;
  const profileChangeRequestsLoading =
    workspaceEnabled &&
    profileChangeRequestsQuery.isPending &&
    profileChangeRequestsQuery.data === undefined;

  const [manualRefreshing, setManualRefreshing] = useState(false);
  const dataLoading =
    manualRefreshing || overviewLoading || savingsLoading || qardHasansLoading;

  const [qardHasanModalOpen, setQardHasanModalOpen] = useState(false);
  const [resubmitQardHasanTarget, setResubmitQardHasanTarget] = useState<QardHasanRequest | null>(null);
  const [qardHasanGateNotice, setQardHasanGateNotice] = useState<{
    title: string;
    description: string;
    /** When set, confirm button withdraws this pending loan then opens the form */
    withdrawQardHasanId?: string;
  } | null>(null);
  const [qardHasanGateChecking, setQardHasanGateChecking] = useState(false);
  const [qardHasanGateBusy, setQardHasanGateBusy] = useState(false);
  const [dismissedQardHasanAlertIds, setDismissedQardHasanAlertIds] = useState<string[]>([]);
  const [liveQardHasanPulseId, setLiveQardHasanPulseId] = useState<string | null>(null);
  const [p2pAckModalOpen, setP2pAckModalOpen] = useState(false);
  const [focusedP2pAckKey, setFocusedP2pAckKey] = useState<string | null>(null);
  const [dismissedP2pAckKeys, setDismissedP2pAckKeys] = useState<string[]>([]);
  const dismissedP2pAckKeySet = useMemo(
    () => new Set(dismissedP2pAckKeys),
    [dismissedP2pAckKeys]
  );
  const projectStartDate = resolveProjectStartDate(overview?.config);
  const incomingP2pAckItems = useMemo(() => {
    if (!user || isAdmin || user.status !== 'active') return [];
    return collectIncomingP2pAckItems({
      savings,
      qardHasans,
      recipientUserId: user.id,
      projectStartDate,
      p2pAssignments,
    });
  }, [user, isAdmin, savings, qardHasans, projectStartDate, p2pAssignments]);
  const hasUndismissedP2pAck = useMemo(
    () => incomingP2pAckItems.some((item) => !dismissedP2pAckKeySet.has(item.key)),
    [incomingP2pAckItems, dismissedP2pAckKeySet]
  );
  const p2pAckWindowVisible =
    !isAdmin &&
    incomingP2pAckItems.length > 0 &&
    (p2pAckModalOpen || (hasUndismissedP2pAck && !qardHasanModalOpen && !qardHasanGateNotice));
  const handleOpenP2pAckWindow = useCallback((focusedKey?: string) => {
    setFocusedP2pAckKey(focusedKey ?? null);
    setP2pAckModalOpen(true);
  }, []);
  const handleDismissP2pAckWindow = useCallback((keys: string[]) => {
    setP2pAckModalOpen(false);
    setFocusedP2pAckKey(null);
    setDismissedP2pAckKeys((prev) => Array.from(new Set([...prev, ...keys])));
  }, []);
  useEffect(() => {
    if (incomingP2pAckItems.length === 0) {
      setP2pAckModalOpen(false);
      setFocusedP2pAckKey(null);
    }
  }, [incomingP2pAckItems.length]);
  const autoSyncBusyRef = useRef(false);
  const signingOutRef = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const soundEnabledRef = useRef(false);
  soundEnabledRef.current = Boolean(user?.notificationPreferences?.soundEnabled);

  useEffect(() => {
    if (signingOutRef.current) return;
    if (!authChecking && !user) {
      setMobileBrowseMode(false);
      const target = isMobileViewport() ? '/' : '/login';
      return navigateWithHardFallback(router, target);
    } else if (!authChecking && user) {
      setMobileBrowseMode(false);
    }
    return undefined;
  }, [authChecking, user, router]);

  const refreshWorkspace = useCallback(
    async (silent = false): Promise<DashboardOverview | null> => {
      if (!silent) setManualRefreshing(true);
      try {
        await queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.all });
        const freshOverview = await queryClient.fetchQuery({
          queryKey: queryKeys.dashboard.overview(),
          queryFn: () => api.getDashboard(),
          staleTime: 0,
        });
        return freshOverview;
      } catch (err) {
        console.error('Workspace sync error:', err);
        return queryClient.getQueryData<DashboardOverview>(queryKeys.dashboard.overview()) ?? null;
      } finally {
        if (!silent) setManualRefreshing(false);
      }
    },
    [queryClient]
  );

  const triggerAutoSheetSyncIfEnabled = useCallback(
    async (ov: DashboardOverview | null) => {
      if (autoSyncBusyRef.current) return;
      if (!ov?.config.autoSyncSheet || !ov.config.googleSheetId) return;
      if (!user || (!isAdmin && !isAccountsMember && !isShuraMember)) {
        return;
      }
      const token = getWorkspaceToken();
      if (!token) return;

      autoSyncBusyRef.current = true;
      try {
        await api.syncGoogleSheet(token);
      } catch {
        // fail silently on background auto-sync; manual sync reports explicit errors
      } finally {
        autoSyncBusyRef.current = false;
      }
    },
    [user, isAdmin, isAccountsMember, isShuraMember]
  );

  useEffect(() => {
    if (!activeUserId) return;

    const invalidateDashboardKeys = (keys: ReadonlyArray<readonly unknown[]>) => {
      for (const queryKey of keys) {
        void queryClient.invalidateQueries({ queryKey });
      }
    };
    const handleSyncAll = () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.members.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.public.all });
    };
    const handleMembersSync = () => {
      handleSyncAll();
      void refreshUser();
    };
    const handleQardHasanSync = () => {
      invalidateDashboardKeys([
        queryKeys.dashboard.overview(),
        queryKeys.dashboard.qardHasans(),
        queryKeys.dashboard.p2pAssignments(),
        queryKeys.dashboard.notifications(),
      ]);
    };
    const handleSavingSync = () => {
      invalidateDashboardKeys([
        queryKeys.dashboard.overview(),
        queryKeys.dashboard.savings(),
        queryKeys.dashboard.p2pAssignments(),
        queryKeys.dashboard.notifications(),
      ]);
    };
    const handleP2pAssignmentSync = () => {
      invalidateDashboardKeys([
        queryKeys.dashboard.p2pAssignments(),
        queryKeys.dashboard.savings(),
        queryKeys.dashboard.qardHasans(),
        queryKeys.dashboard.overview(),
        queryKeys.dashboard.notifications(),
      ]);
    };
    const handleInvestmentSync = () => {
      invalidateDashboardKeys([
        queryKeys.dashboard.overview(),
        queryKeys.dashboard.halalProjects(),
        queryKeys.dashboard.notifications(),
      ]);
    };
    const handlePollSync = () => {
      invalidateDashboardKeys([queryKeys.dashboard.polls(), queryKeys.dashboard.overview()]);
    };
    const handleMeetingSync = () => {
      invalidateDashboardKeys([queryKeys.dashboard.meetings(), queryKeys.dashboard.notifications()]);
    };
    const handleProfileRequestSync = () => {
      invalidateDashboardKeys([
        queryKeys.dashboard.profileChangeRequests(),
        queryKeys.dashboard.overview(),
        queryKeys.members.all,
      ]);
      void refreshUser();
    };
    const handleNoticeSync = () => {
      invalidateDashboardKeys([
        queryKeys.public.notices(),
        queryKeys.dashboard.notifications(),
        queryKeys.dashboard.overview(),
      ]);
    };
    const handleFaqSync = () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.public.faqs() });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('amanah:faq-updated'));
      }
    };
    const handlePreApprovedPhonesSync = () => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('amanah:preapproved-phones-updated'));
      }
    };
    const handleQardHasanCreated = (evt: MessageEvent) => {
      try {
        const data = JSON.parse(evt.data) as { qardHasanId?: string; borrowerId?: string };
        if (data.qardHasanId && data.borrowerId !== activeUserId) {
          setLiveQardHasanPulseId(data.qardHasanId);
          setDismissedQardHasanAlertIds((prev) => prev.filter((id) => id !== data.qardHasanId));
        }
      } catch {
        // ignore malformed payload
      }
      handleQardHasanSync();
    };
    const playAlertIfEnabled = (evt: MessageEvent) => {
      if (soundEnabledRef.current) {
        try {
          const payload = JSON.parse(evt.data || '{}') as { senderId?: string };
          if (!payload.senderId || payload.senderId !== activeUserId) {
            playSubtleAlertChime();
          }
        } catch {
          playSubtleAlertChime();
        }
      }
    };
    const handleMeetingAlert = (evt: MessageEvent) => {
      playAlertIfEnabled(evt);
      handleMeetingSync();
    };
    const handleNotificationAlert = (evt: MessageEvent) => {
      playAlertIfEnabled(evt);
      invalidateDashboardKeys([
        queryKeys.dashboard.notifications(),
        queryKeys.dashboard.overview(),
      ]);
    };

    let hiddenSince: number | null = null;
    const handleVisibilitySync = () => {
      if (typeof document === 'undefined') return;
      if (document.hidden) {
        hiddenSince = Date.now();
        return;
      }
      const awayMs = hiddenSince !== null ? Date.now() - hiddenSince : 0;
      hiddenSince = null;
      if (awayMs >= 45_000) {
        handleSyncAll();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('amanah:refresh'));
        }
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilitySync);
    }

    const unsubscribeRealtime = subscribeRealtimeEvents(
      {
        'investment:voted': handleInvestmentSync,
        'investment:created': handleInvestmentSync,
        'investment:distributed': handleInvestmentSync,
        'investment:revealed': handleInvestmentSync,
        'qardHasan:created': handleQardHasanCreated,
        'qardHasan:updated': handleQardHasanSync,
        'qardHasan:reviewed': handleQardHasanSync,
        'qardHasan:accounts_decision': handleQardHasanSync,
        'qardHasan:voted': handleQardHasanSync,
        'qardHasan:vote_initiated': handleQardHasanSync,
        'qardHasan:vote_revealed': handleQardHasanSync,
        'poll:created': handlePollSync,
        'poll:voted': handlePollSync,
        'poll:revealed': handlePollSync,
        'poll:updated': handlePollSync,
        'meeting:scheduled': handleMeetingAlert,
        'meeting:updated': handleMeetingSync,
        'notice:updated': handleNoticeSync,
        'faq:updated': handleFaqSync,
        'preapproved-phones:updated': handlePreApprovedPhonesSync,
        'profile:updated': handleProfileRequestSync,
        'profile:update_requested': handleProfileRequestSync,
        'profile:update_reviewed': handleProfileRequestSync,
        'saving:submitted': handleSavingSync,
        'saving:reviewed': handleSavingSync,
        'saving:p2p_acknowledged': handleSavingSync,
        'repayment:submitted': handleQardHasanSync,
        'repayment:p2p_acknowledged': handleQardHasanSync,
        'repayment:verified': handleQardHasanSync,
        'repayment:overdue': handleQardHasanSync,
        'p2p:assignment-updated': handleP2pAssignmentSync,
        'payment-order:issued': () => {
          invalidateDashboardKeys([
            ['dashboard', 'monthly-payment-orders'],
            queryKeys.dashboard.notifications(),
            queryKeys.dashboard.overview(),
          ]);
        },
        'config:updated': handleSyncAll,
        'notification:created': handleNotificationAlert,
        'email-queue:updated': handleSyncAll,
        'members:updated': handleMembersSync,
        'committee:updated': () => {
          invalidateDashboardKeys([
            queryKeys.members.committees(),
            queryKeys.dashboard.overview(),
          ]);
          void refreshUser();
        },
        'sheet:synced': handleSyncAll,
      },
      setRealtimeStatus
    );

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilitySync);
      }
      unsubscribeRealtime();
    };
  }, [activeUserId, queryClient, refreshUser]);

  const roleSidebarSections = useMemo(
    () => getRoleSidebarSections(activeSessionRole),
    [activeSessionRole]
  );

  const visibleNav = useMemo(() => {
    if (roleSidebarSections) {
      return roleSidebarSections
        .map((id) => NAV_ITEM_BY_ID[id])
        .filter((item): item is NavItemConfig =>
          Boolean(item && canAccessDashboardSection(item.id, roleAccess))
        );
    }
    const rawItems = isAdmin
      ? [...ADMIN_PRIMARY_ITEMS, ...ADMIN_NAV_ITEMS]
      : isCommitteeMember
        ? [...MEMBER_NAV_ITEMS, ...COMMITTEE_NAV_ITEMS]
        : MEMBER_NAV_ITEMS;
    return rawItems.filter((item) => canAccessDashboardSection(item.id, roleAccess));
  }, [isAdmin, isCommitteeMember, roleAccess, roleSidebarSections]);

  const resolveNavDirection = useCallback(
    (fromId: DashboardSectionId, toId: DashboardSectionId): number => {
      if (fromId === toId) return 0;
      if (toId === 'member-profile') return 1;
      if (fromId === 'member-profile') return -1;

      const mobileOrder: DashboardSectionId[] = [
        'fund-overview',
        !isAdmin && !roleSidebarSections
          ? 'my-amanah'
          : activeSessionRole === 'bank_holder'
            ? 'committee-desk'
            : 'balance-sheet',
        'balance-sheet',
        'notifications',
      ];
      const fromMobileIdx = mobileOrder.indexOf(fromId);
      const toMobileIdx = mobileOrder.indexOf(toId);
      if (isMobileViewport() && fromMobileIdx !== -1 && toMobileIdx !== -1) {
        return toMobileIdx > fromMobileIdx ? 1 : -1;
      }

      const fromIdx = visibleNav.findIndex((item) => item.id === fromId);
      const toIdx = visibleNav.findIndex((item) => item.id === toId);
      if (fromIdx !== -1 && toIdx !== -1) {
        return toIdx > fromIdx ? 1 : -1;
      }
      return 0;
    },
    [activeSessionRole, isAdmin, roleSidebarSections, visibleNav]
  );

  const openAccessDeniedModal = useCallback(
    (
      targetSection: DashboardSectionId,
      options?: {
        deskSlug?: CommitteeDeskUrlSlug;
        deskTab?: CommitteeDeskTab;
        myAmanahTab?: MyAmanahTab;
      }
    ) => {
      const deskTab = options?.deskTab;
      const deskSlug = options?.deskSlug;
      const isDeskTabDenied = Boolean(deskTab);
      const allowedRoles = deskSlug
        ? isDeskTabDenied && deskTab
          ? getAllowedSessionRolesForDeskSlug(deskSlug).filter((role) =>
              getAllowedSessionRolesForDeskTab(deskTab).includes(role)
            )
          : getAllowedSessionRolesForDeskSlug(deskSlug)
        : isDeskTabDenied && deskTab
          ? getAllowedSessionRolesForDeskTab(deskTab)
          : getAllowedSessionRolesForSection(targetSection);
      const effectiveAllowedRoles =
        allowedRoles.length > 0
          ? allowedRoles
          : isDeskTabDenied && deskTab
            ? getAllowedSessionRolesForDeskTab(deskTab)
            : getAllowedSessionRolesForSection(targetSection);
      const switchableRoles = effectiveAllowedRoles.filter(
        (role) => role !== activeSessionRole && grantedRoles.includes(role)
      );
      const deskDisplayLabel = deskSlug
        ? getCommitteeDeskSlugLabel(deskSlug, locale)
        : canActiveRoleOpenSection('committee-desk', roleAccess)
          ? getDeskLabel(roleAccess.baseRole, locale, activeSessionRole)
          : getDashboardSectionLabel('committee-desk', 'member', locale, null);
      const targetLabel =
        isDeskTabDenied && deskTab
          ? `${deskDisplayLabel} · ${tDash(`accessDenied.deskTabs.${deskTab}`)}`
          : deskSlug
            ? deskDisplayLabel
            : getDashboardSectionLabel(
                targetSection,
                sessionRoleToBaseRole(effectiveAllowedRoles[0] ?? 'member'),
                locale,
                effectiveAllowedRoles[0]
              );

      triggerHaptic('warning');
      drawerHistoryPushedRef.current = false;
      setMobileNavOpen(false);
      setAccessDeniedState({
        targetSection,
        deskSlug,
        deskTab,
        myAmanahTab: options?.myAmanahTab,
        targetLabel,
        allowedRoles: effectiveAllowedRoles,
        switchableRoles,
      });
    },
    [activeSessionRole, grantedRoles, locale, roleAccess, tDash]
  );

  const navigateToPage = useCallback(
    (
      sectionId: DashboardSectionId,
      closeMobile = true,
      pushHistory = true,
      preserveBillingMonth = false,
      deskTabOverride?: CommitteeDeskTab
    ) => {
      const requestedAmanahTab: MyAmanahTab | null =
        !isAdmin && sectionId === 'monthly-savings'
          ? 'savings'
          : !isAdmin && sectionId === 'qard-hasan'
            ? 'qard-hasan'
            : !isAdmin && sectionId === 'my-amanah'
              ? 'payment-assignment'
              : null;
      const requestedLedgerTab: FinancialLedgerTab | null =
        sectionId === 'transaction-history'
          ? 'transactions'
          : sectionId === 'monthly-payment-orders'
            ? 'payment-orders'
            : sectionId === 'balance-sheet'
              ? 'sheet'
              : null;
      const requestedDirectoryTab: DirectoryTab | null =
        sectionId === 'committees'
          ? 'committees'
          : sectionId === 'members'
            ? 'members'
            : null;

      if (!canActiveRoleOpenSection(sectionId, roleAccess)) {
        openAccessDeniedModal(sectionId, {
          myAmanahTab: requestedAmanahTab ?? undefined,
        });
        return;
      }

      const mappedSectionId: DashboardSectionId = requestedAmanahTab
        ? 'my-amanah'
        : requestedLedgerTab
          ? 'balance-sheet'
          : requestedDirectoryTab
            ? 'members'
            : sectionId;
      const targetId = visibleNav.some((item) => item.id === mappedSectionId)
        ? mappedSectionId
        : 'fund-overview';

      triggerHaptic('nav');
      setNavDirection(resolveNavDirection(activeSectionRef.current, targetId));
      setActiveSection(targetId);
      if (targetId === 'my-amanah' && requestedAmanahTab) {
        setMyAmanahTabRequest({ tab: requestedAmanahTab, key: Date.now() });
      }
      if (targetId === 'balance-sheet' && requestedLedgerTab) {
        setActiveLedgerTab(requestedLedgerTab);
        setLedgerTabRequest({ tab: requestedLedgerTab, key: Date.now() });
      }
      if (targetId === 'members' && requestedDirectoryTab) {
        setDirectoryTabRequest({ tab: requestedDirectoryTab, key: Date.now() });
      }
      if (!preserveBillingMonth || requestedAmanahTab !== 'savings') {
        setPreselectedBillingMonth(null);
      }
      if (closeMobile) {
        setMobileNavOpen(false);
      }
      if (pushHistory && typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        const pageParam =
          targetId === 'committee-desk'
            ? getCommitteeDeskUrlSlug(roleAccess.activeSessionRole, roleAccess.baseRole)
            : targetId;
        const expectedTabParam =
          targetId === 'committee-desk' && deskTabOverride
            ? deskTabOverride
            : targetId === 'my-amanah' &&
                requestedAmanahTab &&
                requestedAmanahTab !== 'payment-assignment'
              ? requestedAmanahTab
              : targetId === 'balance-sheet' &&
                  requestedLedgerTab &&
                  requestedLedgerTab !== 'sheet'
                ? requestedLedgerTab
                : targetId === 'members' &&
                    requestedDirectoryTab &&
                    requestedDirectoryTab !== 'members'
                  ? requestedDirectoryTab
                  : null;
        const alreadyOnTarget =
          url.searchParams.get('page') === pageParam &&
          (url.searchParams.get('tab') || null) === expectedTabParam &&
          !url.searchParams.has('memberId') &&
          !url.searchParams.has('dm');

        if (drawerHistoryPushedRef.current) {
          drawerHistoryPushedRef.current = false;
          if (alreadyOnTarget || (targetId === 'fund-overview' && !expectedTabParam && !url.searchParams.get('page') && !url.searchParams.has('memberId') && !url.searchParams.has('dm'))) {
            window.history.back();
          } else {
            url.searchParams.set('page', pageParam);
            if (expectedTabParam) {
              url.searchParams.set('tab', expectedTabParam);
            } else {
              url.searchParams.delete('tab');
            }
            url.searchParams.delete('memberId');
            url.searchParams.delete('dm');
            window.history.replaceState({ page: pageParam, tab: expectedTabParam }, '', url);
          }
        } else if (!alreadyOnTarget) {
          url.searchParams.set('page', pageParam);
          if (expectedTabParam) {
            url.searchParams.set('tab', expectedTabParam);
          } else {
            url.searchParams.delete('tab');
          }
          url.searchParams.delete('memberId');
          url.searchParams.delete('dm');
          window.history.pushState({ page: pageParam, tab: expectedTabParam }, '', url);
        }
      } else if (closeMobile && drawerHistoryPushedRef.current && typeof window !== 'undefined') {
        drawerHistoryPushedRef.current = false;
        window.history.back();
      }
      if (typeof window !== 'undefined') {
        mainScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [isAdmin, roleAccess, visibleNav, resolveNavDirection, openAccessDeniedModal]
  );

  /** Gate the loan application modal on eligibility BEFORE open.
   *  Once open, the form submits without re-checking eligibility client-side. */
  const openQardHasanRequestModal = useCallback(async () => {
    if (qardHasanGateChecking) return;
    if (!user || user.role === 'admin') {
      setQardHasanGateNotice({
        title: tDash('alerts.adminsCannotBorrow'),
        description: tDash('alerts.adminsCannotBorrowDesc'),
      });
      return;
    }
    if (user.status !== 'active') {
      setQardHasanGateNotice({
        title: tDash('alerts.verificationRequired'),
        description: tDash('alerts.verificationRequiredDesc'),
      });
      return;
    }

    setQardHasanGateChecking(true);
    try {
      const returnedQardHasan = qardHasans.find(
        (l) =>
          (l.borrowerId === user.id || (Boolean(user.memberCode) && l.borrowerCode === user.memberCode)) &&
          l.status === 'shura_declined'
      );
      if (returnedQardHasan) {
        setResubmitQardHasanTarget(returnedQardHasan);
        setQardHasanModalOpen(true);
        return;
      }

      let eligibility = overview?.personal.eligibility ?? null;
      if (!eligibility) {
        const res = await api.getEligibility();
        eligibility = res.eligibility;
      }
      if (!eligibility.eligible) {
        const reason =
          eligibility.reasons?.[0] || tDash('alerts.eligibilityDefaultReason');
        const pendingQardHasan =
          qardHasans.find(
            (l) =>
              (l.borrowerId === user.id || (Boolean(user.memberCode) && l.borrowerCode === user.memberCode)) &&
              (l.status === 'pending_shura_review' ||
                l.status === 'pending_accounts_decision' ||
                l.status === 'deferred_next_month' ||
                l.status === 'pending_manager_review')
          ) || null;
        const withdrawId =
          pendingQardHasan?.id ||
          eligibility.activeQardHasanId ||
          undefined;
        const canWithdraw =
          Boolean(withdrawId) &&
          (!eligibility.noActiveQardHasan ||
            /existing loan/i.test(reason) ||
            /pending/i.test(reason));

        setQardHasanGateNotice({
          title: tDash('alerts.eligibilityNotMet'),
          description: canWithdraw
            ? tDash('alerts.withdrawHint', { reason })
            : reason,
          withdrawQardHasanId: canWithdraw ? withdrawId : undefined,
        });
        return;
      }
      setResubmitQardHasanTarget(null);
      setQardHasanModalOpen(true);
    } catch (err) {
      setQardHasanGateNotice({
        title: tDash('alerts.eligibilityFailed'),
        description:
          err instanceof Error
            ? err.message
            : tDash('alerts.eligibilityFailed'),
      });
    } finally {
      setQardHasanGateChecking(false);
    }
  }, [qardHasanGateChecking, user, overview, qardHasans, tDash]);

  const openManagerDeskTab = useCallback(
    (tab: CommitteeDeskTab) => {
      if (
        !canAccessDashboardSection('committee-desk', roleAccess) ||
        !canActiveRoleOpenSection('committee-desk', roleAccess) ||
        !canAccessCommitteeDeskTab(tab, roleAccess)
      ) {
        openAccessDeniedModal('committee-desk', { deskTab: tab });
        return;
      }
      setManagerDeskTabRequest({ tab, key: Date.now() });
      navigateToPage('committee-desk', true, true, false, tab);
    },
    [navigateToPage, openAccessDeniedModal, roleAccess]
  );

  const handleViewMemberProfile = useCallback(
    (memberId: string) => {
      if (!memberId) return;
      setProfileReturnSection((prev) =>
        activeSection !== 'member-profile' ? activeSection : prev
      );
      setNavDirection(
        activeSectionRef.current === 'member-profile' && viewingMemberId !== memberId
          ? 1
          : resolveNavDirection(activeSectionRef.current, 'member-profile')
      );
      setViewingMemberId(memberId);
      setActiveSection('member-profile');
      setMobileNavOpen(false);
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        if (
          url.searchParams.get('page') !== 'member-profile' ||
          url.searchParams.get('memberId') !== memberId
        ) {
          url.searchParams.set('page', 'member-profile');
          url.searchParams.set('memberId', memberId);
          url.searchParams.delete('dm');
          if (drawerHistoryPushedRef.current) {
            drawerHistoryPushedRef.current = false;
            window.history.replaceState({ page: 'member-profile', memberId }, '', url);
          } else {
            window.history.pushState({ page: 'member-profile', memberId }, '', url);
          }
        }
        mainScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [activeSection, viewingMemberId, resolveNavDirection]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncFromUrl = () => {
      const isDrawerState = Boolean(
        (window.history.state as { mobileDrawer?: boolean } | null)?.mobileDrawer
      );
      if (!isDrawerState) {
        drawerHistoryPushedRef.current = false;
        setMobileNavOpen(false);
      }

      const params = new URLSearchParams(window.location.search);
      const rawRequested = params.get('page');
      const rawTab = params.get('tab');
      const rawRequestedRole = params.get('role');
      const requestedMemberId = params.get('memberId');
      const roleReady = !authChecking && !overviewLoading && Boolean(user);

      // Avoid interrupting an active push-triggered role switch or flashing Access Denied
      if (pushRoleSwitchInFlightRef.current) {
        return;
      }

      // Handle explicit ?role= from push notifications safely (only against server-granted roles)
      if (rawRequestedRole) {
        if (!roleReady) {
          return;
        }
        const stripRoleFromUrl = () => {
          const nextUrl = new URL(window.location.href);
          nextUrl.searchParams.delete('role');
          window.history.replaceState(window.history.state, '', nextUrl);
        };

        if (
          isSessionRole(rawRequestedRole) &&
          grantedRoles.includes(rawRequestedRole) &&
          rawRequestedRole !== activeSessionRole
        ) {
          pushRoleSwitchInFlightRef.current = true;
          stripRoleFromUrl();
          setSwitchingRole(true);
          void (async () => {
            try {
              await switchSessionRole(rawRequestedRole);
              const nextAccess = resolveRoleAccessForSessionRole(rawRequestedRole, {
                isSmsReceiver: Boolean(overview?.personal.isSmsReceiver),
                availableSessionRoles: grantedRoles,
              });
              const normalizedForNextRole = normalizeRequestedDashboardSection(
                rawRequested,
                rawTab,
                nextAccess
              );
              const nextDeskTab =
                normalizedForNextRole.section === 'committee-desk' &&
                rawTab &&
                ALL_COMMITTEE_DESK_TABS.includes(rawTab as CommitteeDeskTab) &&
                canAccessCommitteeDeskTab(rawTab as CommitteeDeskTab, nextAccess)
                  ? (rawTab as CommitteeDeskTab)
                  : null;
              const rawNormalizedSection = normalizedForNextRole.section;
              const nextLedgerTab: FinancialLedgerTab | null =
                rawNormalizedSection === 'transaction-history' &&
                canActiveRoleOpenSection('transaction-history', nextAccess)
                  ? 'transactions'
                  : rawNormalizedSection === 'monthly-payment-orders'
                    ? 'payment-orders'
                    : rawNormalizedSection === 'balance-sheet' &&
                        (rawTab === 'transactions' || rawTab === 'payment-orders') &&
                        (rawTab !== 'transactions' ||
                          canActiveRoleOpenSection('transaction-history', nextAccess))
                      ? rawTab
                      : rawNormalizedSection === 'balance-sheet'
                        ? 'sheet'
                        : null;
              const nextDirectoryTab: DirectoryTab | null =
                rawNormalizedSection === 'committees' &&
                canAccessDashboardSection('committees', nextAccess)
                  ? 'committees'
                  : rawNormalizedSection === 'members' &&
                      rawTab === 'committees' &&
                      canAccessDashboardSection('committees', nextAccess)
                    ? 'committees'
                    : rawNormalizedSection === 'members'
                      ? 'members'
                      : null;
              const mappedNextSection: DashboardSectionId =
                nextLedgerTab
                  ? 'balance-sheet'
                  : nextDirectoryTab
                    ? 'members'
                    : rawNormalizedSection;
              const targetSection: DashboardSectionId =
                mappedNextSection === 'member-profile' && requestedMemberId
                  ? 'member-profile'
                  : canActiveRoleOpenSection(mappedNextSection, nextAccess)
                    ? mappedNextSection
                    : 'fund-overview';
              const nextMyAmanahTab: MyAmanahTab | null =
                targetSection === 'my-amanah' ? normalizedForNextRole.myAmanahTab : null;
              const canonicalTab =
                nextDeskTab ??
                (nextMyAmanahTab && nextMyAmanahTab !== 'payment-assignment'
                  ? nextMyAmanahTab
                  : targetSection === 'balance-sheet' &&
                      nextLedgerTab &&
                      nextLedgerTab !== 'sheet'
                    ? nextLedgerTab
                    : targetSection === 'members' &&
                        nextDirectoryTab &&
                        nextDirectoryTab !== 'members'
                      ? nextDirectoryTab
                      : null);

              const canonicalPageParam =
                targetSection === 'committee-desk'
                  ? getCommitteeDeskUrlSlug(nextAccess.activeSessionRole, nextAccess.baseRole)
                  : targetSection;
              const canonicalUrl = new URL(window.location.href);
              canonicalUrl.searchParams.set('page', canonicalPageParam);
              if (canonicalTab) {
                canonicalUrl.searchParams.set('tab', canonicalTab);
              } else {
                canonicalUrl.searchParams.delete('tab');
              }
              if (targetSection === 'member-profile' && requestedMemberId) {
                canonicalUrl.searchParams.set('memberId', requestedMemberId);
              } else {
                canonicalUrl.searchParams.delete('memberId');
              }
              canonicalUrl.searchParams.delete('role');
              canonicalUrl.searchParams.delete('dm');
              window.history.replaceState(
                { page: canonicalPageParam, tab: canonicalTab },
                '',
                canonicalUrl
              );

              setAccessDeniedState(null);
              setViewingMemberId(targetSection === 'member-profile' ? requestedMemberId : null);
              setManagerDeskTabRequest(nextDeskTab ? { tab: nextDeskTab, key: Date.now() } : null);
              setMyAmanahTabRequest(
                nextMyAmanahTab ? { tab: nextMyAmanahTab, key: Date.now() } : null
              );
              setLedgerTabRequest(
                targetSection === 'balance-sheet' && nextLedgerTab
                  ? { tab: nextLedgerTab, key: Date.now() }
                  : null
              );
              if (targetSection === 'balance-sheet' && nextLedgerTab) {
                setActiveLedgerTab(nextLedgerTab);
              }
              setDirectoryTabRequest(
                targetSection === 'members' && nextDirectoryTab
                  ? { tab: nextDirectoryTab, key: Date.now() }
                  : null
              );
              if (
                normalizedForNextRole.settingsTab === 'email' &&
                targetSection === 'site-settings'
              ) {
                setSettingsTabRequest({ tab: 'email', key: Date.now() });
              }
              if (targetSection !== 'my-amanah' || nextMyAmanahTab !== 'savings') {
                setPreselectedBillingMonth(null);
              }
              setNavDirection(resolveNavDirection(activeSectionRef.current, targetSection));
              setActiveSection(targetSection);
              setMobileNavOpen(false);
              drawerHistoryPushedRef.current = false;
              toast.success(
                tCommon('roleSwitchedTo', {
                  role: translateRoleLabel(rawRequestedRole, locale),
                })
              );
            } catch (err) {
              toast.error(err instanceof Error ? err.message : tCommon('roleSwitchFailed'));
            } finally {
              pushRoleSwitchInFlightRef.current = false;
              setSwitchingRole(false);
            }
          })();
          return;
        }

        // Role already active, invalid, or no longer granted — strip param and continue normal sync
        stripRoleFromUrl();
      }

      const aliasedSection = resolveSectionAlias(rawRequested, roleAccess);
      const requestedDeskSlug: CommitteeDeskUrlSlug | null =
        rawRequested && resolveCommitteeDeskSlugToRole(rawRequested) !== null
          ? (rawRequested as CommitteeDeskUrlSlug)
          : null;
      const activeDeskSlug = getCommitteeDeskUrlSlug(
        roleAccess.activeSessionRole,
        roleAccess.baseRole
      );

      // Defer access checks until session and committee overview finish loading so
      // committee members do not get a false Access Denied flash on hard reload.
      if (
        !roleReady &&
        aliasedSection &&
        (!canActiveRoleOpenSection(aliasedSection, roleAccess) ||
          (requestedDeskSlug && !canActiveRoleOpenDeskSlug(requestedDeskSlug, roleAccess)))
      ) {
        return;
      }

      if (
        roleReady &&
        aliasedSection &&
        !(aliasedSection === 'member-profile' && !requestedMemberId) &&
        (!canActiveRoleOpenSection(aliasedSection, roleAccess) ||
          (requestedDeskSlug && !canActiveRoleOpenDeskSlug(requestedDeskSlug, roleAccess)))
      ) {
        const safeSection: DashboardSectionId = canActiveRoleOpenSection(
          activeSectionRef.current,
          roleAccess
        )
          ? activeSectionRef.current
          : 'fund-overview';
        const safePageParam = safeSection === 'committee-desk' ? activeDeskSlug : safeSection;
        const canonicalUrl = new URL(window.location.href);
        canonicalUrl.searchParams.set('page', safePageParam);
        canonicalUrl.searchParams.delete('tab');
        canonicalUrl.searchParams.delete('memberId');
        canonicalUrl.searchParams.delete('dm');
        window.history.replaceState({ page: safePageParam }, '', canonicalUrl);

        const deniedDeskTab =
          aliasedSection === 'committee-desk' &&
          rawTab &&
          ALL_COMMITTEE_DESK_TABS.includes(rawTab as CommitteeDeskTab)
            ? (rawTab as CommitteeDeskTab)
            : undefined;
        const deniedAmanahTab: MyAmanahTab | undefined =
          aliasedSection === 'my-amanah'
            ? rawRequested === 'monthly-savings' || rawTab === 'savings'
              ? 'savings'
              : rawRequested === 'qard-hasan' ||
                  rawRequested === 'quard-hasan' ||
                  rawTab === 'qard-hasan'
                ? 'qard-hasan'
                : rawTab === 'overview'
                  ? 'overview'
                  : 'payment-assignment'
            : undefined;

        setActiveSection(safeSection);
        openAccessDeniedModal(aliasedSection, {
          deskSlug: requestedDeskSlug ?? undefined,
          deskTab: deniedDeskTab,
          myAmanahTab: deniedAmanahTab,
        });
        return;
      }

      const requestedDeskTab =
        aliasedSection === 'committee-desk' &&
        rawTab &&
        ALL_COMMITTEE_DESK_TABS.includes(rawTab as CommitteeDeskTab)
          ? (rawTab as CommitteeDeskTab)
          : null;

      if (
        roleReady &&
        requestedDeskTab &&
        !canAccessCommitteeDeskTab(requestedDeskTab, roleAccess)
      ) {
        const resolvedDeskPage =
          requestedDeskSlug && roleAccess.isAdmin ? requestedDeskSlug : activeDeskSlug;
        const canonicalUrl = new URL(window.location.href);
        canonicalUrl.searchParams.set('page', resolvedDeskPage);
        canonicalUrl.searchParams.delete('tab');
        canonicalUrl.searchParams.delete('memberId');
        canonicalUrl.searchParams.delete('dm');
        window.history.replaceState({ page: resolvedDeskPage }, '', canonicalUrl);

        setViewingMemberId(null);
        setNavDirection(resolveNavDirection(activeSectionRef.current, 'committee-desk'));
        setActiveSection('committee-desk');
        openAccessDeniedModal('committee-desk', {
          deskSlug: requestedDeskSlug ?? undefined,
          deskTab: requestedDeskTab,
        });
        return;
      }

      const normalizedTarget = normalizeRequestedDashboardSection(rawRequested, rawTab, roleAccess);

      if (normalizedTarget.section === 'member-profile' && requestedMemberId) {
        setNavDirection(resolveNavDirection(activeSectionRef.current, 'member-profile'));
        setViewingMemberId(requestedMemberId);
        setActiveSection('member-profile');
        setPreselectedBillingMonth(null);
        return;
      }

      setViewingMemberId(null);
      const canOpenTransactions = canActiveRoleOpenSection('transaction-history', roleAccess);
      const canOpenCommittees = canAccessDashboardSection('committees', roleAccess);

      const urlLedgerTab: FinancialLedgerTab | null =
        normalizedTarget.section === 'transaction-history' && canOpenTransactions
          ? 'transactions'
          : normalizedTarget.section === 'monthly-payment-orders'
            ? 'payment-orders'
            : normalizedTarget.section === 'balance-sheet'
              ? rawTab === 'transactions' && canOpenTransactions
                ? 'transactions'
                : rawTab === 'payment-orders'
                  ? 'payment-orders'
                  : 'sheet'
              : null;
      const urlDirectoryTab: DirectoryTab | null =
        normalizedTarget.section === 'committees' && canOpenCommittees
          ? 'committees'
          : normalizedTarget.section === 'members'
            ? rawTab === 'committees' && canOpenCommittees
              ? 'committees'
              : 'members'
            : null;
      const mappedCandidate: DashboardSectionId = urlLedgerTab
        ? 'balance-sheet'
        : urlDirectoryTab
          ? 'members'
          : normalizedTarget.section;

      const valid: DashboardSectionId =
        mappedCandidate !== 'member-profile' &&
        visibleNav.some((item) => item.id === mappedCandidate)
          ? mappedCandidate
          : 'fund-overview';

      const keepDeskTabParam = Boolean(
        valid === 'committee-desk' &&
          requestedDeskTab &&
          canAccessCommitteeDeskTab(requestedDeskTab, roleAccess)
      );

      const canonicalSubTab: string | null =
        valid === 'my-amanah' &&
        normalizedTarget.myAmanahTab &&
        normalizedTarget.myAmanahTab !== 'payment-assignment'
          ? normalizedTarget.myAmanahTab
          : keepDeskTabParam && requestedDeskTab
            ? requestedDeskTab
            : valid === 'balance-sheet' && urlLedgerTab && urlLedgerTab !== 'sheet'
              ? urlLedgerTab
              : valid === 'members' && urlDirectoryTab && urlDirectoryTab !== 'members'
                ? urlDirectoryTab
                : null;

      const canonicalPageSlug =
        valid === 'committee-desk'
          ? requestedDeskSlug && roleAccess.isAdmin
            ? requestedDeskSlug
            : activeDeskSlug
          : valid;

      if (
        (rawRequested && rawRequested !== canonicalPageSlug) ||
        normalizedTarget.wasRedirected ||
        (normalizedTarget.section === 'member-profile' && !requestedMemberId) ||
        (valid === 'committee-desk' && rawTab && !keepDeskTabParam) ||
        (valid === 'balance-sheet' && rawTab && rawTab !== canonicalSubTab) ||
        (valid === 'members' && rawTab && rawTab !== canonicalSubTab) ||
        (valid === 'statistics' && rawTab)
      ) {
        const canonicalUrl = new URL(window.location.href);
        canonicalUrl.searchParams.set('page', canonicalPageSlug);
        if (canonicalSubTab) {
          canonicalUrl.searchParams.set('tab', canonicalSubTab);
        } else {
          canonicalUrl.searchParams.delete('tab');
        }
        canonicalUrl.searchParams.delete('memberId');
        canonicalUrl.searchParams.delete('dm');
        window.history.replaceState(
          {
            page: canonicalPageSlug,
            tab: canonicalSubTab,
          },
          '',
          canonicalUrl
        );
      }

      setNavDirection(resolveNavDirection(activeSectionRef.current, valid));
      setActiveSection(valid);
      if (valid === 'my-amanah' && normalizedTarget.myAmanahTab) {
        setMyAmanahTabRequest({ tab: normalizedTarget.myAmanahTab, key: Date.now() });
      }
      if (valid === 'balance-sheet' && urlLedgerTab) {
        setActiveLedgerTab(urlLedgerTab);
        setLedgerTabRequest({ tab: urlLedgerTab, key: Date.now() });
      }
      if (valid === 'members' && urlDirectoryTab) {
        setDirectoryTabRequest({ tab: urlDirectoryTab, key: Date.now() });
      }
      if (keepDeskTabParam && requestedDeskTab) {
        setManagerDeskTabRequest({ tab: requestedDeskTab, key: Date.now() });
      }
      if (normalizedTarget.settingsTab === 'email' && valid === 'site-settings') {
        setSettingsTabRequest({ tab: 'email', key: Date.now() });
      }
      if (valid !== 'my-amanah' || normalizedTarget.myAmanahTab !== 'savings') {
        setPreselectedBillingMonth(null);
      }
    };

    syncFromUrl();
    const handlePushNavigate = (event: Event) => {
      const detail = (event as CustomEvent<{ url?: string }>).detail;
      if (!detail?.url) return;
      try {
        const parsed = new URL(detail.url, window.location.origin);
        if (parsed.origin !== window.location.origin || !parsed.pathname.startsWith('/dashboard')) {
          return;
        }
        const currentUrl = new URL(window.location.href);
        if (currentUrl.pathname + currentUrl.search !== parsed.pathname + parsed.search) {
          window.history.pushState(
            { page: parsed.searchParams.get('page') || 'fund-overview' },
            '',
            parsed.pathname + parsed.search + parsed.hash
          );
        }
        syncFromUrl();
      } catch {
        // ignore malformed push URL
      }
    };
    window.addEventListener('popstate', syncFromUrl);
    window.addEventListener('amanah:push-navigate', handlePushNavigate);
    return () => {
      window.removeEventListener('popstate', syncFromUrl);
      window.removeEventListener('amanah:push-navigate', handlePushNavigate);
    };
  }, [
    activeSessionRole,
    grantedRoles,
    locale,
    overview?.personal.isSmsReceiver,
    roleAccess,
    visibleNav,
    resolveNavDirection,
    authChecking,
    overviewLoading,
    user,
    openAccessDeniedModal,
    switchSessionRole,
    tCommon,
    toast,
  ]);

  const handleSwitchSessionRole = useCallback(
    async (nextRole: SessionRole) => {
      if (!user || nextRole === activeSessionRole || switchingRole) return;
      setSwitchingRole(true);
      try {
        await switchSessionRole(nextRole);
        setManagerDeskTabRequest(null);
        setMyAmanahTabRequest(null);
        setLedgerTabRequest(null);
        setActiveLedgerTab('sheet');
        setDirectoryTabRequest(null);
        const nextAccess = resolveRoleAccessForSessionRole(nextRole, {
          isSmsReceiver: Boolean(overview?.personal.isSmsReceiver),
          availableSessionRoles: grantedRoles,
        });
        const nextSidebarSections = getRoleSidebarSections(nextRole);
        if (
          activeSectionRef.current !== 'member-profile' &&
          (!canAccessDashboardSection(activeSectionRef.current, nextAccess) ||
            (nextSidebarSections && !nextSidebarSections.includes(activeSectionRef.current)))
        ) {
          setNavDirection(-1);
          setActiveSection('fund-overview');
          if (typeof window !== 'undefined') {
            const url = new URL(window.location.href);
            url.searchParams.set('page', 'fund-overview');
            url.searchParams.delete('tab');
            url.searchParams.delete('memberId');
            url.searchParams.delete('dm');
            window.history.replaceState({ page: 'fund-overview' }, '', url);
          }
        } else if (
          activeSectionRef.current === 'committee-desk' &&
          typeof window !== 'undefined'
        ) {
          const nextDeskSlug = getCommitteeDeskUrlSlug(nextAccess.activeSessionRole, nextAccess.baseRole);
          const url = new URL(window.location.href);
          url.searchParams.set('page', nextDeskSlug);
          url.searchParams.delete('tab');
          url.searchParams.delete('memberId');
          url.searchParams.delete('dm');
          window.history.replaceState({ page: nextDeskSlug }, '', url);
        } else if (
          activeSectionRef.current === 'balance-sheet' &&
          nextRole === 'bank_holder' &&
          typeof window !== 'undefined'
        ) {
          const url = new URL(window.location.href);
          if (url.searchParams.get('tab') === 'transactions') {
            url.searchParams.delete('tab');
            window.history.replaceState({ page: 'balance-sheet' }, '', url);
          }
        }
        setMobileNavOpen(false);
        if (drawerHistoryPushedRef.current && typeof window !== 'undefined') {
          drawerHistoryPushedRef.current = false;
          window.history.back();
        }
        toast.success(
          tCommon('roleSwitchedTo', { role: translateRoleLabel(nextRole, locale) })
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : tCommon('roleSwitchFailed'));
      } finally {
        setSwitchingRole(false);
      }
    },
    [
      user,
      activeSessionRole,
      switchingRole,
      switchSessionRole,
      overview?.personal.isSmsReceiver,
      grantedRoles,
      toast,
      tCommon,
      locale,
    ]
  );

  const handleSwitchRoleAndOpenTarget = useCallback(
    async (nextRole: SessionRole) => {
      const target = accessDeniedState;
      if (!user || !target || switchingRole || nextRole === activeSessionRole) return;
      setSwitchingRole(true);
      try {
        await switchSessionRole(nextRole);
        const nextIsAdmin = sessionRoleToBaseRole(nextRole) === 'admin';
        const effectiveTarget: DashboardSectionId =
          !nextIsAdmin &&
          (target.targetSection === 'monthly-savings' || target.targetSection === 'qard-hasan')
            ? 'my-amanah'
            : target.targetSection === 'transaction-history' ||
                target.targetSection === 'monthly-payment-orders'
              ? 'balance-sheet'
              : target.targetSection === 'committees'
                ? 'members'
                : target.targetSection;
        const nextMyAmanahTab: MyAmanahTab | null =
          effectiveTarget === 'my-amanah'
            ? target.myAmanahTab ??
              (target.targetSection === 'monthly-savings'
                ? 'savings'
                : target.targetSection === 'qard-hasan'
                  ? 'qard-hasan'
                  : 'payment-assignment')
            : null;
        const nextLedgerTab: FinancialLedgerTab | null =
          target.targetSection === 'transaction-history'
            ? 'transactions'
            : target.targetSection === 'monthly-payment-orders'
              ? 'payment-orders'
              : null;
        const nextDirectoryTab: DirectoryTab | null =
          target.targetSection === 'committees' ? 'committees' : null;
        const nextDeskTab: CommitteeDeskTab | null =
          effectiveTarget === 'committee-desk' && target.deskTab ? target.deskTab : null;
        const expectedTabParam =
          nextDeskTab ??
          (nextMyAmanahTab && nextMyAmanahTab !== 'payment-assignment'
            ? nextMyAmanahTab
            : nextLedgerTab ?? nextDirectoryTab);

        const effectivePageParam =
          effectiveTarget === 'committee-desk'
            ? getCommitteeDeskUrlSlug(nextRole, sessionRoleToBaseRole(nextRole))
            : effectiveTarget;
        if (typeof window !== 'undefined') {
          const url = new URL(window.location.href);
          url.searchParams.set('page', effectivePageParam);
          if (expectedTabParam) {
            url.searchParams.set('tab', expectedTabParam);
          } else {
            url.searchParams.delete('tab');
          }
          url.searchParams.delete('memberId');
          url.searchParams.delete('dm');
          window.history.replaceState(
            { page: effectivePageParam, tab: expectedTabParam },
            '',
            url
          );
        }

        setAccessDeniedState(null);
        setViewingMemberId(null);
        setManagerDeskTabRequest(nextDeskTab ? { tab: nextDeskTab, key: Date.now() } : null);
        setMyAmanahTabRequest(nextMyAmanahTab ? { tab: nextMyAmanahTab, key: Date.now() } : null);
        setLedgerTabRequest(nextLedgerTab ? { tab: nextLedgerTab, key: Date.now() } : null);
        if (nextLedgerTab) {
          setActiveLedgerTab(nextLedgerTab);
        }
        setDirectoryTabRequest(
          nextDirectoryTab ? { tab: nextDirectoryTab, key: Date.now() } : null
        );
        setNavDirection(resolveNavDirection(activeSectionRef.current, effectiveTarget));
        setActiveSection(effectiveTarget);
        setMobileNavOpen(false);
        drawerHistoryPushedRef.current = false;
        toast.success(
          tCommon('roleSwitchedTo', { role: translateRoleLabel(nextRole, locale) })
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : tCommon('roleSwitchFailed'));
      } finally {
        setSwitchingRole(false);
      }
    },
    [
      accessDeniedState,
      activeSessionRole,
      locale,
      resolveNavDirection,
      switchingRole,
      switchSessionRole,
      tCommon,
      toast,
      user,
    ]
  );

  const handleGoToActiveRoleDesk = useCallback(() => {
    if (switchingRole) return;
    setAccessDeniedState(null);
    setViewingMemberId(null);
    setManagerDeskTabRequest(null);
    const deskSection: DashboardSectionId =
      activeSessionRole === 'member'
        ? canActiveRoleOpenSection('my-amanah', roleAccess)
          ? 'my-amanah'
          : 'fund-overview'
        : canActiveRoleOpenSection('committee-desk', roleAccess)
          ? 'committee-desk'
          : 'fund-overview';
    navigateToPage(deskSection, true, true);
  }, [activeSessionRole, navigateToPage, roleAccess, switchingRole]);

  async function handleSignOut() {
    if (signingOutRef.current) return;
    triggerHaptic('warning');
    signingOutRef.current = true;
    setSigningOut(true);
    drawerHistoryPushedRef.current = false;
    setMobileNavOpen(false);
    setMobileBrowseMode(false);
    try {
      await logout();
    } catch {
      // Always continue redirecting to login even if teardown reported a client error
    } finally {
      if (typeof window !== 'undefined') {
        window.location.replace('/login');
      } else {
        router.replace('/login');
      }
      window.setTimeout(() => {
        signingOutRef.current = false;
        setSigningOut(false);
      }, 1500);
    }
  }

  const handleRefreshWithAutoSync = useCallback(async () => {
    const [, freshOverview] = await Promise.all([
      refreshUser(),
      refreshWorkspace(false),
    ]);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.members.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.admin.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.public.all }),
    ]);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('amanah:refresh'));
    }
    await triggerAutoSheetSyncIfEnabled(freshOverview);
  }, [queryClient, refreshUser, refreshWorkspace, triggerAutoSheetSyncIfEnabled]);

  const pullToRefresh = usePullToRefresh({
    scrollRef: mainScrollRef,
    onRefresh: handleRefreshWithAutoSync,
  });

  const handleQardHasanCreatedOptimistic = useCallback(
    (createdQardHasan: QardHasanRequest) => {
      queryClient.setQueryData<{ qardHasans: QardHasanRequest[] }>(queryKeys.dashboard.qardHasans(), (prev) => {
        const list = prev?.qardHasans ?? [];
        const idx = list.findIndex((l) => l.id === createdQardHasan.id);
        if (idx >= 0) {
          const next = [...list];
          next[idx] = createdQardHasan;
          return { qardHasans: next };
        }
        return { qardHasans: [createdQardHasan, ...list] };
      });
      queryClient.setQueryData<DashboardOverview>(queryKeys.dashboard.overview(), (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          personal: {
            ...prev.personal,
            eligibility: {
              ...prev.personal.eligibility,
              eligible: false,
              noActiveQardHasan: false,
              activeQardHasanId: createdQardHasan.id,
              activeApplicationId: createdQardHasan.applicationId || createdQardHasan.id,
              returnedQardHasanId: undefined,
              returnedApplicationId: undefined,
              reasons: [
                `Existing loan (${createdQardHasan.applicationId || createdQardHasan.id}) is currently "${createdQardHasan.status.replace(/_/g, ' ')}". Only one active or pending Qard Hasan loan is permitted at a time.`,
                ...(prev.personal.eligibility.reasons || []).filter(
                  (r) => !r.startsWith('Existing loan') && !r.startsWith('No active')
                ),
              ],
            },
          },
          treasury: {
            ...prev.treasury,
            pendingShuraReviewCount:
              createdQardHasan.status === 'pending_shura_review'
                ? (prev.treasury.pendingShuraReviewCount || 0) + 1
                : prev.treasury.pendingShuraReviewCount,
            pendingQardHasansReviewCount:
              createdQardHasan.status === 'pending_manager_review'
                ? (prev.treasury.pendingQardHasansReviewCount || 0) + 1
                : prev.treasury.pendingQardHasansReviewCount,
          },
        };
      });
    },
    [queryClient]
  );

  async function handleDismissQardHasanDecisionAlert(notificationId: string) {
    let wasUnread = false;
    queryClient.setQueryData<{ notifications: EmailNotification[] }>(
      queryKeys.dashboard.notifications(),
      (prev) => {
        const list = prev?.notifications ?? [];
        const target = list.find((n) => n.id === notificationId);
        wasUnread = Boolean(target && !target.readByRecipient);
        return {
          notifications: list.map((n) =>
            n.id === notificationId ? { ...n, readByRecipient: true } : n
          ),
        };
      }
    );
    if (wasUnread) {
      queryClient.setQueryData<DashboardOverview>(queryKeys.dashboard.overview(), (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          treasury: {
            ...prev.treasury,
            unreadNotificationsCount: Math.max(0, (prev.treasury.unreadNotificationsCount || 0) - 1),
          },
        };
      });
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('amanah:notification-read', { detail: { id: notificationId } })
      );
    }
    try {
      await api.markNotificationRead(notificationId);
    } catch {
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.notifications() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.overview() });
    }
  }

  async function handleOpenQardHasanFromDecisionAlert(notificationId: string) {
    navigateToPage('qard-hasan');
    await handleDismissQardHasanDecisionAlert(notificationId);
  }

  if (authChecking || !user) {
    return (
      <div
        className="h-dvh overflow-hidden w-full amanah-ambient-canvas p-0 lg:p-3 flex flex-col gap-0 lg:grid lg:grid-cols-[252px_minmax(0,1fr)] lg:grid-rows-[60px_minmax(0,1fr)] lg:gap-3"
        role="status"
        aria-live="polite"
        aria-label={authChecking ? tCommon('verifyingSession') : tCommon('redirectingSignIn')}
      >
        <div className="amanah-route-progress" aria-hidden="true" />
        <MobileDashboardShellSkeleton />

        <div className="hidden lg:flex lg:col-start-1 lg:row-start-1 h-[60px] shrink-0 px-4 items-center gap-2.5 bg-white/95 dark:bg-slate-900/95 rounded-2xl border border-slate-200/85 dark:border-slate-800/85 shadow-2xs">
          <AmanahLogo size="sm" decorative />
          <div className="min-w-0 flex-1 space-y-1">
            <Skeleton width={96} height={14} />
            <Skeleton width={72} height={10} />
          </div>
        </div>
        <div className="hidden lg:flex lg:col-start-2 lg:row-start-1 h-[60px] shrink-0 bg-white/95 dark:bg-slate-900/95 rounded-2xl border border-slate-200/85 dark:border-slate-800/85 shadow-2xs px-4 sm:px-6 items-center justify-between gap-4">
          <Skeleton width={190} height={20} />
          <div className="flex items-center gap-2">
            <Skeleton width={76} height={32} borderRadius={8} />
            <Skeleton width={32} height={32} borderRadius={8} />
            <Skeleton width={32} height={32} borderRadius={8} />
            <Skeleton width={140} height={34} borderRadius={8} />
          </div>
        </div>
        <aside className="hidden lg:flex lg:col-start-1 lg:row-start-2 lg:flex-col justify-between min-h-0 overflow-hidden bg-white/95 dark:bg-slate-900/95 rounded-2xl border border-slate-200/85 dark:border-slate-800/85 shadow-2xs p-3.5">
          <div className="space-y-2">
            {Array.from({ length: 10 }).map((_, idx) => (
              <Skeleton key={idx} height={34} borderRadius={8} />
            ))}
          </div>
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <Skeleton width="75%" height={16} />
            <Skeleton width="60%" height={12} />
            <Skeleton height={34} borderRadius={8} />
          </div>
        </aside>
        <main className="hidden lg:block lg:col-start-2 lg:row-start-2 flex-1 min-h-0 overflow-hidden bg-white/95 dark:bg-slate-900/95 rounded-2xl border border-slate-200/85 dark:border-slate-800/85 shadow-2xs p-4 space-y-3">
          <Skeleton height={82} borderRadius={12} />
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} height={112} borderRadius={12} />
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            <Skeleton height={220} borderRadius={12} />
            <Skeleton height={220} borderRadius={12} />
          </div>
          <Skeleton height={240} borderRadius={12} />
        </main>
      </div>
    );
  }

  const pendingBadgeCount = (sectionId: DashboardSectionId): number => {
    if (!overview) return 0;
    const openPlacementVotes = halalProjects.filter((p) => p.votingStatus === 'open').length;
    const openPollsCount = polls.filter((p) => p.status === 'open').length;
    const hasDesignatedSmsReceiver = Boolean(overview.personal.hasDesignatedSmsReceiver);
    if (sectionId === 'voting') {
      const staffDisbursements =
        isAdmin || isAccountsMember ? overview.treasury.pendingDisbursementsCount : 0;
      return (
        overview.treasury.pendingVotesCount +
        staffDisbursements +
        openPlacementVotes +
        openPollsCount
      );
    }
    if (sectionId === 'committee-desk' && isStaff) {
      if (isAdmin) {
        return (
          overview.treasury.pendingSavingsCount +
          overview.treasury.pendingShuraReviewCount +
          overview.treasury.pendingQardHasansReviewCount +
          overview.treasury.pendingDisbursementsCount +
          overview.treasury.pendingRepaymentsCount +
          overview.treasury.pendingProfileRequestsCount
        );
      }
      if (isShuraMember) {
        return (
          overview.treasury.pendingShuraReviewCount +
          overview.treasury.pendingQardHasansReviewCount
        );
      }
      if (isAccountsMember) {
        return (
          overview.treasury.pendingQardHasansReviewCount +
          overview.treasury.pendingDisbursementsCount +
          (!hasDesignatedSmsReceiver
            ? overview.treasury.pendingSavingsCount +
              overview.treasury.pendingRepaymentsCount
            : 0)
        );
      }
      if (isSmsReceiver) {
        return (
          overview.treasury.pendingSavingsCount +
          overview.treasury.pendingRepaymentsCount
        );
      }
      return 0;
    }
    if ((sectionId === 'monthly-savings' || sectionId === 'my-amanah') && !isAdmin) {
      const assignedP2pCount = p2pAssignments.filter(
        (a) => a.payerUserId === user?.id && a.status === 'assigned'
      ).length;
      return assignedP2pCount + (overview.personal.pendingP2pAckCount || 0);
    }
    if (sectionId === 'notifications') {
      return notificationsLoaded
        ? userUnreadCount
        : overview.treasury.unreadNotificationsCount;
    }
    if (sectionId === 'member-registry' && (isAdmin || isGovernanceCommittee)) {
      return (
        (isAdmin ? overview.treasury.pendingMembersCount : 0) +
        (isAdmin ? overview.treasury.pendingProfileRequestsCount : 0)
      );
    }
    if (sectionId === 'site-settings' && isAdmin) {
      return overview.treasury.emailQueueAttentionCount || 0;
    }
    return 0;
  };

  function renderNavButton(item: NavItemConfig, isMobile = false) {
    const Icon = item.Icon;
    const active = activeSection === item.id;
    const count = pendingBadgeCount(item.id);
    const toneStyle = SIDEBAR_TONE_STYLES[SECTION_TONE_MAP[item.id] || 'emerald'];
    const chipTone = NAV_ICON_CHIP_STYLES[item.iconColor || 'emerald'];
    const collapsed = !isMobile && sidebarCollapsed;
    const label = getDashboardSectionLabel(item.id, roleAccess.baseRole, locale, activeSessionRole);
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => navigateToPage(item.id, isMobile)}
        aria-current={active ? 'page' : undefined}
        title={collapsed ? label : undefined}
        aria-label={collapsed ? label : undefined}
        className={`relative group w-full rounded-xl flex items-center overflow-hidden transition-colors duration-150 cursor-pointer whitespace-nowrap ${
          isMobile
            ? 'px-2.5 py-1.5 justify-between gap-2.5 text-left'
            : 'px-[13px] py-[7px] justify-between gap-2.5 text-left'
        } text-[13.5px] ${active
          ? toneStyle.activeText
          : 'text-slate-600 dark:text-slate-300 font-medium hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/75 dark:hover:bg-slate-800/45'
          }`}
      >
        {active && (
          <motion.span
            layoutId={isMobile ? 'sidebar-active-mobile' : 'sidebar-active-desktop'}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className={`absolute inset-0 rounded-xl ${toneStyle.pillBg}`}
            aria-hidden="true"
          />
        )}
        <span className="relative z-10 flex items-center gap-2.5 min-w-0 flex-1">
          <span
            className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 transition-all duration-150 ${active
              ? toneStyle.activeIconBox
              : `${chipTone.box} shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] dark:shadow-none group-hover:scale-[1.03]`
              }`}
          >
            <Icon
              className={`w-[15px] h-[15px] shrink-0 transition-colors ${active
                ? toneStyle.activeIcon
                : chipTone.icon
                }`}
              strokeWidth={active ? 2 : 1.75}
              aria-hidden="true"
            />
          </span>
          {isMobile ? (
            <span className="truncate">{label}</span>
          ) : (
            <span
              aria-hidden={collapsed || undefined}
              className={`truncate transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                collapsed
                  ? 'opacity-0 -translate-x-2 pointer-events-none'
                  : 'opacity-100 translate-x-0 delay-75'
              }`}
            >
              {label}
            </span>
          )}
        </span>
        {count > 0 && (
          isMobile ? (
            item.id === 'notifications' ? (
              <span className="relative z-10 inline-flex items-center gap-1.5 shrink-0">
                <NotificationBlinkMarker
                  variant={hasUnreadPriorityNotification ? 'red' : 'amber'}
                  size="sm"
                />
                <span
                  className={`font-mono text-xs tabular-nums font-semibold ${
                    hasUnreadPriorityNotification
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {count}
                </span>
              </span>
            ) : (
              <span className="relative z-10 font-mono text-xs tabular-nums text-amber-700 dark:text-amber-400 font-semibold">
                {count}
              </span>
            )
          ) : (
            <>
              {item.id === 'notifications' ? (
                <NotificationBlinkMarker
                  variant={hasUnreadPriorityNotification ? 'red' : 'amber'}
                  size="sm"
                  className={`absolute top-1.5 right-2 z-10 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    collapsed
                      ? 'opacity-100 scale-100 delay-75'
                      : 'opacity-0 scale-75 pointer-events-none'
                  }`}
                />
              ) : (
                <span
                  aria-hidden="true"
                  className={`absolute top-1.5 right-2 z-10 w-2 h-2 rounded-full bg-amber-500 ring-2 ring-white dark:ring-slate-900 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    collapsed
                      ? 'opacity-100 scale-100 delay-75'
                      : 'opacity-0 scale-75 pointer-events-none'
                  }`}
                />
              )}
              {item.id === 'notifications' ? (
                <span
                  aria-hidden={collapsed || undefined}
                  className={`relative z-10 inline-flex items-center gap-1.5 shrink-0 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    collapsed
                      ? 'opacity-0 translate-x-1 pointer-events-none'
                      : 'opacity-100 translate-x-0 delay-75'
                  }`}
                >
                  <NotificationBlinkMarker
                    variant={hasUnreadPriorityNotification ? 'red' : 'amber'}
                    size="sm"
                  />
                  <span
                    className={`font-mono text-xs tabular-nums font-semibold ${
                      hasUnreadPriorityNotification
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {count}
                  </span>
                </span>
              ) : (
                <span
                  aria-hidden={collapsed || undefined}
                  className={`relative z-10 font-mono text-xs tabular-nums text-amber-700 dark:text-amber-400 font-semibold shrink-0 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    collapsed
                      ? 'opacity-0 translate-x-1 pointer-events-none'
                      : 'opacity-100 translate-x-0 delay-75'
                  }`}
                >
                  {count}
                </span>
              )}
            </>
          )
        )}
      </button>
    );
  }

  function renderDashboardNavItems(isMobile = false) {
    const collapsed = !isMobile && sidebarCollapsed;
    const managerGroupLabel =
      activeSessionRole === 'shura_member'
        ? tNav('groups.shuraOperations')
        : activeSessionRole === 'accounts_committee'
          ? tNav('groups.accountsOperations')
          : activeSessionRole === 'bank_holder'
            ? tNav('groups.bankOperations')
            : tNav('groups.managerOperations');
    const primaryItems = roleSidebarSections
      ? visibleNav
      : isAdmin
        ? ADMIN_PRIMARY_ITEMS
        : MEMBER_NAV_ITEMS;
    const moneyItems = primaryItems.filter((item) => item.group === 'moneyTreasury');
    const shuraItems = primaryItems.filter((item) => item.group === 'cooperativeShura');
    const accountItems = primaryItems.filter((item) => item.group === 'accountApp');

    const renderGroup = (
      groupTitle: string,
      items: NavItemConfig[],
      withTopBorder: boolean
    ) => {
      if (items.length === 0) return null;
      return (
        <div
          key={groupTitle}
          className={`${withTopBorder ? 'pt-2.5 border-t border-slate-200/75 dark:border-slate-800/80' : ''}`}
        >
          {isMobile ? (
            <div className="px-2.5 pb-1 text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 truncate">
              {groupTitle}
            </div>
          ) : (
            <div
              aria-hidden={collapsed || undefined}
              className={`grid transition-[grid-template-rows,opacity,margin] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                collapsed
                  ? 'grid-rows-[0fr] opacity-0 mb-0 pointer-events-none'
                  : 'grid-rows-[1fr] opacity-100 mb-1 delay-[40ms]'
              }`}
            >
              <div className="overflow-hidden">
                <div className="px-2.5 pb-0.5 text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 truncate whitespace-nowrap">
                  {groupTitle}
                </div>
              </div>
            </div>
          )}
          <div className="space-y-0.5">
            {items.map((item) => renderNavButton(item, isMobile))}
          </div>
        </div>
      );
    };

    const visibleCommitteeItems = roleSidebarSections
      ? visibleNav.filter((item) => item.group === 'manager')
      : COMMITTEE_NAV_ITEMS.filter((item) =>
          canAccessDashboardSection(item.id, roleAccess)
        );
    const visibleAdminItems = roleSidebarSections
      ? []
      : ADMIN_NAV_ITEMS.filter((item) =>
          canAccessDashboardSection(item.id, roleAccess)
        );

    const sections: Array<{ title: string; items: NavItemConfig[] }> = [
      { title: tNav('groups.moneyTreasury'), items: moneyItems },
      { title: tNav('groups.cooperativeShura'), items: shuraItems },
      ...(isCommitteeMember || roleSidebarSections
        ? [{ title: managerGroupLabel, items: visibleCommitteeItems }]
        : []),
      ...(isAdmin
        ? [{ title: tNav('groups.administration'), items: visibleAdminItems }]
        : []),
      { title: tNav('groups.accountApp'), items: accountItems },
    ].filter((section) => section.items.length > 0);

    return (
      <div className="space-y-2.5">
        {sections.map((section, idx) =>
          renderGroup(section.title, section.items, idx > 0)
        )}
      </div>
    );
  }

  function renderMobileDrawerSection(
    title: string,
    items: Array<{
      id: string;
      label: string;
      Icon: typeof LayoutDashboard;
      iconColor?: NavIconColor;
      badge?: number;
      blink?: 'amber' | 'red';
      active?: boolean;
      accent?: 'emerald' | 'amber';
      onClick: () => void;
    }>
  ) {
    return (
      <div className="space-y-1">
        <div className="px-2.5 pb-0.5 text-xs font-semibold tracking-tight text-slate-500 dark:text-slate-400 truncate">
          {title}
        </div>
        <div className="space-y-0.5">
          {items.map((item) => {
            const Icon = item.Icon;
            const toneStyle = SIDEBAR_TONE_STYLES[item.accent || 'emerald'];
            const chipTone =
              NAV_ICON_CHIP_STYLES[
                item.iconColor ||
                  SECTION_ICON_COLOR_MAP[item.id as DashboardSectionId] ||
                  'emerald'
              ];
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                aria-current={item.active ? 'page' : undefined}
                className={`relative group w-full min-h-[40px] px-2.5 py-2 text-[14px] leading-snug rounded-xl flex items-center justify-between gap-2 transition-colors cursor-pointer text-left ${
                  item.active
                    ? toneStyle.activeText
                    : 'text-slate-700 dark:text-slate-300 font-medium hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
                }`}
              >
                {item.active && (
                  <motion.span
                    layoutId="mobile-drawer-active-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className={`absolute inset-0 rounded-xl ${toneStyle.pillBg}`}
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                      item.active
                        ? toneStyle.activeIconBox
                        : `${chipTone.box} shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-none`
                    }`}
                  >
                    <Icon
                      className={`w-[15px] h-[15px] shrink-0 ${
                        item.active ? toneStyle.activeIcon : chipTone.icon
                      }`}
                      strokeWidth={item.active ? 2 : 1.75}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  item.blink ? (
                    <span className="relative z-10 inline-flex items-center gap-1.5 shrink-0">
                      <NotificationBlinkMarker variant={item.blink} size="sm" />
                      <span
                        className={`font-mono text-xs tabular-nums font-semibold ${
                          item.blink === 'red'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {item.badge}
                      </span>
                    </span>
                  ) : (
                    <span className="relative z-10 font-mono text-xs tabular-nums text-amber-700 dark:text-amber-400 font-semibold shrink-0">
                      {item.badge}
                    </span>
                  )
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  function renderMobileDrawerNav() {
    if (roleSidebarSections) {
      const toDrawerItem = (item: NavItemConfig) => {
        const count = pendingBadgeCount(item.id);
        return {
          id: item.id,
          label: getDashboardSectionLabel(item.id, roleAccess.baseRole, locale, activeSessionRole),
          Icon: item.Icon,
          iconColor: item.iconColor,
          badge: count,
          blink:
            item.id === 'notifications' && count > 0
              ? hasUnreadPriorityNotification
                ? ('red' as const)
                : ('amber' as const)
              : undefined,
          active: activeSection === item.id,
          accent: SECTION_TONE_MAP[item.id] || 'emerald',
          onClick: () => navigateToPage(item.id, true),
        };
      };
      const managerGroupLabel =
        activeSessionRole === 'shura_member'
          ? tNav('groups.shuraOperations')
          : activeSessionRole === 'accounts_committee'
            ? tNav('groups.accountsOperations')
            : activeSessionRole === 'bank_holder'
              ? tNav('groups.bankOperations')
              : tNav('groups.managerOperations');
      const sections = [
        {
          title: tNav('groups.moneyTreasury'),
          items: visibleNav.filter((item) => item.group === 'moneyTreasury').map(toDrawerItem),
        },
        {
          title: tNav('groups.cooperativeShura'),
          items: visibleNav.filter((item) => item.group === 'cooperativeShura').map(toDrawerItem),
        },
        {
          title: managerGroupLabel,
          items: visibleNav.filter((item) => item.group === 'manager').map(toDrawerItem),
        },
        {
          title: tNav('groups.accountApp'),
          items: visibleNav.filter((item) => item.group === 'accountApp').map(toDrawerItem),
        },
      ].filter((section) => section.items.length > 0);

      return (
        <div className="space-y-2.5">
          {sections.map((section, idx) => (
            <div
              key={section.title}
              className={
                idx > 0
                  ? 'pt-2 border-t border-slate-200/80 dark:border-slate-800/80'
                  : undefined
              }
            >
              {renderMobileDrawerSection(section.title, section.items)}
            </div>
          ))}
        </div>
      );
    }

    const moneyItems = isAdmin
      ? [
          {
            id: 'fund-overview',
            label: tNav('overview'),
            Icon: LayoutDashboard,
            iconColor: 'emerald' as NavIconColor,
            active: activeSection === 'fund-overview',
            onClick: () => navigateToPage('fund-overview', true),
          },
          {
            id: 'balance-sheet',
            label: tNav('balanceSheet'),
            Icon: FileSpreadsheet,
            iconColor: 'teal' as NavIconColor,
            active: activeSection === 'balance-sheet',
            onClick: () => navigateToPage('balance-sheet', true),
          },
          {
            id: 'statistics',
            label: tNav('statistics'),
            Icon: ChartColumn,
            iconColor: 'emerald' as NavIconColor,
            active: activeSection === 'statistics',
            onClick: () => navigateToPage('statistics', true),
          },
        ]
      : [
          {
            id: 'fund-overview',
            label: tNav('overview'),
            Icon: LayoutDashboard,
            iconColor: 'emerald' as NavIconColor,
            active: activeSection === 'fund-overview',
            onClick: () => navigateToPage('fund-overview', true),
          },
          {
            id: 'my-amanah',
            label: tNav('myAmanah'),
            Icon: Wallet,
            iconColor: 'teal' as NavIconColor,
            badge: pendingBadgeCount('my-amanah'),
            active: activeSection === 'my-amanah',
            onClick: () => navigateToPage('my-amanah', true),
          },
          {
            id: 'balance-sheet',
            label: tNav('balanceSheet'),
            Icon: FileSpreadsheet,
            iconColor: 'teal' as NavIconColor,
            active: activeSection === 'balance-sheet',
            onClick: () => navigateToPage('balance-sheet', true),
          },
          {
            id: 'statistics',
            label: tNav('statistics'),
            Icon: ChartColumn,
            iconColor: 'emerald' as NavIconColor,
            active: activeSection === 'statistics',
            onClick: () => navigateToPage('statistics', true),
          },
        ];

    const cooperativeShuraItems = [
      {
        id: 'voting',
        label: tNav('voting'),
        Icon: Vote,
        iconColor: 'amber' as NavIconColor,
        badge: pendingBadgeCount('voting'),
        active: activeSection === 'voting',
        accent: 'amber' as const,
        onClick: () => navigateToPage('voting', true),
      },
      {
        id: 'meetings',
        label: tNav('meetings'),
        Icon: CalendarClock,
        iconColor: 'teal' as NavIconColor,
        active: activeSection === 'meetings',
        onClick: () => navigateToPage('meetings', true),
      },
      {
        id: 'members',
        label: tNav('members'),
        Icon: UsersRound,
        iconColor: 'sky' as NavIconColor,
        active: activeSection === 'members',
        onClick: () => navigateToPage('members', true),
      },
    ];

    const roleStaffItems = isAdmin
      ? ADMIN_NAV_ITEMS.filter((item) => canAccessDashboardSection(item.id, roleAccess)).map(
          (item) => ({
            id: item.id,
            label: getDashboardSectionLabel(item.id, roleAccess.baseRole, locale, activeSessionRole),
            Icon: item.Icon,
            iconColor: item.iconColor,
            badge: pendingBadgeCount(item.id),
            active: activeSection === item.id,
            accent: SECTION_TONE_MAP[item.id] || 'emerald',
            onClick: () => navigateToPage(item.id, true),
          })
        )
      : isCommitteeMember
        ? COMMITTEE_NAV_ITEMS.filter((item) => canAccessDashboardSection(item.id, roleAccess)).map(
            (item) => ({
              id: item.id,
              label: getDashboardSectionLabel(item.id, roleAccess.baseRole, locale, activeSessionRole),
              Icon: item.Icon,
              iconColor: item.iconColor,
              badge: pendingBadgeCount(item.id),
              active: activeSection === item.id,
              accent: SECTION_TONE_MAP[item.id] || 'amber',
              onClick: () => navigateToPage(item.id, true),
            })
          )
        : [];

    const accountItems = [
      {
        id: 'notifications',
        label: tNav('notifications'),
        Icon: BellRing,
        iconColor: 'amber' as NavIconColor,
        badge: pendingBadgeCount('notifications'),
        blink:
          pendingBadgeCount('notifications') > 0
            ? hasUnreadPriorityNotification
              ? ('red' as const)
              : ('amber' as const)
            : undefined,
        active: activeSection === 'notifications',
        accent: 'amber' as const,
        onClick: () => navigateToPage('notifications', true),
      },
      {
        id: 'my-profile',
        label: tNav('profile'),
        Icon: CircleUserRound,
        iconColor: 'slate' as NavIconColor,
        active: activeSection === 'my-profile',
        onClick: () => navigateToPage('my-profile', true),
      },
    ];

    return (
      <div className="space-y-2.5">
        {renderMobileDrawerSection(tNav('groups.moneyTreasury'), moneyItems)}
        <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
          {renderMobileDrawerSection(tNav('groups.cooperativeShura'), cooperativeShuraItems)}
        </div>
        {roleStaffItems.length > 0 && (
          <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
            {renderMobileDrawerSection(
              isAdmin ? tNav('groups.administration') : tNav('groups.managerOperations'),
              roleStaffItems
            )}
          </div>
        )}
        <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
          {renderMobileDrawerSection(tNav('groups.accountApp'), accountItems)}
        </div>
      </div>
    );
  }

  return (
    <div
      inert={notificationModalOpen}
      aria-hidden={notificationModalOpen || undefined}
      className={`h-dvh overflow-hidden amanah-ambient-canvas text-slate-900 dark:text-slate-100 p-0 lg:p-3 flex flex-col lg:grid ${
        sidebarCollapsed
          ? 'lg:grid-cols-[76px_minmax(0,1fr)]'
          : 'lg:grid-cols-[252px_minmax(0,1fr)]'
      } lg:grid-rows-[60px_minmax(0,1fr)] lg:gap-3 lg:transition-[grid-template-columns] lg:duration-[260ms] lg:ease-[cubic-bezier(0.22,1,0.36,1)] ${
        notificationModalOpen ? 'pointer-events-none select-none' : ''
      }`}
    >
      {/* GRID 1 */}
      <div className="hidden lg:flex lg:col-start-1 lg:row-start-1 h-[60px] shrink-0 items-center justify-start gap-2.5 px-[21px] overflow-hidden bg-white/98 dark:bg-[#001E2B]/96 classic:bg-white rounded-2xl border border-slate-300/80 dark:border-[#163948] classic:border-[#e5e7eb] shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)] dark:shadow-[0_8px_24px_-12px_rgba(0,10,15,0.62)] z-30">
        <AmanahLogo size="sm" decorative />
        <div
          aria-hidden={sidebarCollapsed || undefined}
          className={`min-w-0 flex-1 transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            sidebarCollapsed
              ? 'opacity-0 -translate-x-2 pointer-events-none'
              : 'opacity-100 translate-x-0 delay-75'
          }`}
        >
          <div className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-white truncate whitespace-nowrap">
            {tCommon('brandName')}
          </div>
          <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium truncate whitespace-nowrap">
            {tCommon('dashboard')}
          </div>
        </div>
      </div>

      {/* GRID 2 */}
      <header className="lg:col-start-2 lg:row-start-1 h-[calc(54px+env(safe-area-inset-top))] sm:h-[calc(56px+env(safe-area-inset-top))] lg:h-[60px] pt-[env(safe-area-inset-top)] lg:pt-0 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))] lg:px-5 shrink-0 bg-white/98 dark:bg-[#001E2B]/96 classic:bg-white lg:rounded-2xl border-b lg:border border-slate-300/80 dark:border-[#163948] classic:border-[#e5e7eb] shadow-[0_4px_16px_-10px_rgba(15,23,42,0.08)] dark:shadow-[0_8px_24px_-12px_rgba(0,10,15,0.62)] flex items-center justify-between gap-2 sm:gap-4 z-[45] lg:z-30 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => (mobileNavOpen ? closeMobileDrawer() : openMobileDrawer())}
            aria-label={mobileNavOpen ? tCommon('closeNavigationMenu') : tCommon('openNavigationMenu')}
            aria-expanded={mobileNavOpen}
            className="lg:hidden w-9 h-9 sm:w-10 sm:h-10 rounded-xl border border-slate-200/85 dark:border-[#1c4b5e] bg-white/90 dark:bg-[#02232D] text-slate-700 dark:text-slate-200 hover:bg-emerald-50/70 dark:hover:bg-[#082B39] active:scale-95 flex items-center justify-center transition-all cursor-pointer shrink-0 shadow-2xs"
          >
            {mobileNavOpen ? (
              <X className="w-[18px] h-[18px]" aria-hidden="true" />
            ) : (
              <Menu className="w-[18px] h-[18px]" aria-hidden="true" />
            )}
          </button>
          <div className="flex flex-col lg:flex-row lg:items-center lg:gap-2 min-w-0">
            <span className="text-slate-500 dark:text-slate-400 hidden lg:inline text-sm">
              {tCommon('brandName')}
            </span>
            <span className="text-slate-300 dark:text-slate-700 hidden lg:inline">/</span>
            <div className="relative overflow-hidden min-w-0">
              <AnimatePresence mode="wait" initial={false} custom={navDirection}>
                <motion.h1
                  key={activeSection}
                  custom={navDirection}
                  variants={DASHBOARD_HEADER_TITLE_VARIANTS}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="font-display font-bold lg:font-semibold text-slate-900 dark:text-white truncate text-[15px] sm:text-base lg:text-sm tracking-tight"
                >
                  {getDashboardSectionLabel(activeSection, roleAccess.baseRole, locale, activeSessionRole)}
                </motion.h1>
              </AnimatePresence>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <NavbarTodayDate className="hidden lg:inline-flex" />

          <Link
            href="/"
            onClick={() => {
              if (isMobileViewport()) setMobileBrowseMode(true);
            }}
            title={tNav('publicWebsite')}
            className="hidden lg:inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-200/85 dark:border-[#1c4b5e] bg-white/85 dark:bg-[#02232D] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-[#082B39] hover:text-slate-900 dark:hover:text-white shadow-2xs transition-colors whitespace-nowrap shrink-0"
          >
            <Home className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{tNav('home')}</span>
          </Link>

          <LanguageSwitcher
            variant="segmented"
            layoutId="dash-header-lang-pill"
            className="hidden xl:inline-flex"
          />
          <LanguageSwitcher variant="compact" className="hidden lg:inline-flex xl:hidden" />

          <div className="hidden lg:block">
            <HeaderNotificationBell
              user={user}
              overview={overview}
              savings={savings}
              qardHasans={qardHasans}
              notifications={notifications}
              notificationsLoading={notificationsLoading}
              onNavigate={(section) => navigateToPage(section, false)}
              onOpenManagerDeskTab={openManagerDeskTab}
              onOpenSavingMonth={(month) => {
                setPreselectedBillingMonth(month);
                navigateToPage('monthly-savings', false, true, true);
              }}
              onOpenMonthlyRateSettings={() => {
                setSettingsTabRequest({
                  tab: 'policy',
                  focus: 'monthly-savings',
                  key: Date.now(),
                });
                navigateToPage('site-settings', false);
              }}
              onMarkRead={handleDismissQardHasanDecisionAlert}
              onOpenChange={(open) => {
                setNotificationModalOpen(open);
                if (open && mobileNavOpen) closeMobileDrawer();
              }}
            />
          </div>

          <PwaUpdateButton compact className="hidden lg:inline-flex" />

          <ThemeSwitcher
            variant="icon"
            className="sm:w-10 sm:h-10 lg:w-9 lg:h-9"
          />

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              void handleRefreshWithAutoSync();
            }}
            disabled={dataLoading}
            title={tCommon('refreshDashboardTitle')}
            aria-label={tCommon('refreshDashboard')}
            className="hidden lg:flex w-9 h-9 rounded-xl border border-slate-200/85 dark:border-[#1c4b5e] bg-white/85 dark:bg-[#02232D] text-slate-600 dark:text-slate-300 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30 hover:border-emerald-300 dark:hover:border-emerald-800 hover:text-emerald-700 dark:hover:text-emerald-300 active:scale-95 shadow-2xs transition-all items-center justify-center cursor-pointer shrink-0 disabled:opacity-70"
          >
            <RefreshCw
              className={`w-4 h-4 shrink-0 ${dataLoading ? 'animate-spin text-emerald-600 dark:text-emerald-400' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </header>

      {/* GRID 3 */}
      <div className="group/sidebar relative hidden lg:flex lg:col-start-1 lg:row-start-2 min-h-0 h-full z-30">
        <aside
          id="dashboard-desktop-sidebar"
          className="w-full h-full flex flex-col min-h-0 overflow-hidden bg-white/98 dark:bg-[#001E2B]/96 classic:bg-white rounded-2xl border border-slate-300/80 dark:border-[#163948] classic:border-[#e5e7eb] shadow-[0_6px_22px_-12px_rgba(15,23,42,0.12)] dark:shadow-[0_10px_28px_-14px_rgba(0,10,15,0.68)]"
        >
          <nav
            className="flex-1 min-h-0 px-2.5 py-3.5 overflow-y-auto overflow-x-hidden scrollbar-subtle"
            aria-label={tNav('primaryNav')}
          >
            {renderDashboardNavItems(false)}
          </nav>

          <div className="border-t border-slate-200/75 dark:border-[#163948] p-2.5 space-y-2">
            <button
              type="button"
              onClick={() => navigateToPage('my-profile', false)}
              title={sidebarCollapsed ? `${user.name} · ${user.memberCode}` : undefined}
              aria-label={sidebarCollapsed ? user.name : undefined}
              className={`w-full text-left min-w-0 rounded-xl border px-[10px] py-2 flex items-center gap-2.5 overflow-hidden transition-[background-color,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                sidebarCollapsed
                  ? 'border-transparent bg-transparent hover:bg-slate-100/80 dark:hover:bg-[#082B39]'
                  : 'border-slate-200/75 dark:border-[#163948] bg-slate-50/80 dark:bg-[#00151F]/65 hover:bg-slate-100/80 dark:hover:bg-[#082B39]'
              }`}
            >
              <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-600 to-emerald-800 dark:from-emerald-500 dark:to-emerald-700 classic:from-[#F85606] classic:to-[#C43C00] text-white text-xs font-bold flex items-center justify-center shadow-2xs shrink-0">
                {(user.name || 'AM')
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((p) => p[0]?.toUpperCase() || '')
                  .join('')}
              </span>
              <div
                aria-hidden={sidebarCollapsed || undefined}
                className={`min-w-0 flex-1 transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  sidebarCollapsed
                    ? 'opacity-0 -translate-x-2 pointer-events-none'
                    : 'opacity-100 translate-x-0 delay-75'
                }`}
              >
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-[13px] font-semibold text-slate-900 dark:text-white truncate whitespace-nowrap">
                    {user.name}
                  </span>
                  {user.status === 'active' && (
                    <BadgeCheck
                      className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                      aria-label={tCommon('verified')}
                    />
                  )}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate whitespace-nowrap">
                  {translateRoleLabel(activeSessionRole, locale)} · <span className="font-mono">{user.memberCode}</span>
                </div>
              </div>
            </button>

            {grantedRoles.length > 1 && (
              <DashboardRoleSwitcher
                activeRole={activeSessionRole}
                roles={grantedRoles}
                switching={switchingRole}
                onSwitchRole={handleSwitchSessionRole}
                fullWidth
                collapsed={sidebarCollapsed}
              />
            )}

            {sidebarCollapsed ? (
              <div className="flex justify-center">
                <ThemeSwitcher variant="icon" />
              </div>
            ) : (
              <ThemeSwitcher variant="labeled" fullWidth showDots />
            )}

            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={signingOut}
              title={sidebarCollapsed ? tNav('signOut') : undefined}
              aria-label={sidebarCollapsed ? tNav('signOut') : undefined}
              className="w-full h-9 px-3 rounded-xl border border-red-200/90 dark:border-red-900/70 bg-red-50/75 dark:bg-red-950/30 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-600 hover:text-white hover:border-red-600 dark:hover:bg-red-600 dark:hover:text-white disabled:opacity-60 transition-colors duration-200 flex items-center justify-start gap-2.5 overflow-hidden cursor-pointer whitespace-nowrap"
            >
              <span className="w-7 h-7 flex items-center justify-center shrink-0">
                <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
              </span>
              <span
                aria-hidden={sidebarCollapsed || undefined}
                className={`truncate transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  sidebarCollapsed
                    ? 'opacity-0 -translate-x-2 pointer-events-none'
                    : 'opacity-100 translate-x-0 delay-75'
                }`}
              >
                {signingOut ? tNav('signingOut') : tNav('signOut')}
              </span>
            </button>
          </div>
        </aside>

        {/* Sidebar Scrollbar-Edge Seam Guide & Collapse/Expand Handle */}
        <div className="group/seam absolute -right-3.5 inset-y-4 w-7 z-30 flex items-center justify-center pointer-events-none">
          <div
            aria-hidden="true"
            className="w-[1.5px] h-20 rounded-full bg-gradient-to-b from-transparent via-emerald-500/45 to-transparent dark:via-emerald-400/40 opacity-0 group-hover/seam:opacity-100 transition-opacity duration-200"
          />
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            aria-expanded={!sidebarCollapsed}
            aria-controls="dashboard-desktop-sidebar"
            aria-label={
              sidebarCollapsed
                ? locale === 'bn'
                  ? 'সাইডবার প্রসারিত করুন'
                  : 'Expand sidebar'
                : locale === 'bn'
                  ? 'সাইডবার সংকুচিত করুন (শুধু আইকন)'
                  : 'Collapse sidebar (icons only)'
            }
            className="peer pointer-events-none group-hover/sidebar:pointer-events-auto focus-visible:pointer-events-auto opacity-0 scale-90 group-hover/sidebar:opacity-100 group-hover/sidebar:scale-100 focus-visible:opacity-100 focus-visible:scale-100 absolute top-1/2 -translate-y-1/2 w-7 h-7 rounded-full border border-slate-200/95 dark:border-[#1c4657] bg-white dark:bg-[#02232D] ring-1 ring-inset ring-white/80 dark:ring-white/5 text-slate-500 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-300 hover:border-emerald-400/75 dark:hover:border-emerald-400/50 hover:bg-emerald-50/95 dark:hover:bg-[#03323e] hover:scale-105 active:scale-95 transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] flex items-center justify-center cursor-pointer shadow-[0_2px_8px_-2px_rgba(15,23,42,0.14),0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-[0_4px_12px_-2px_rgba(0,0,0,0.65)] hover:shadow-[0_4px_14px_-3px_rgba(5,150,105,0.28)]"
          >
            <ChevronLeft
              strokeWidth={2.1}
              className={`w-3.5 h-3.5 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                sidebarCollapsed ? 'rotate-180' : 'rotate-0'
              }`}
              aria-hidden="true"
            />
          </button>
          <span
            role="tooltip"
            className="pointer-events-none invisible opacity-0 peer-hover:visible peer-hover:opacity-100 -translate-x-1.5 peer-hover:translate-x-0 absolute left-full ml-1.5 top-1/2 -translate-y-1/2 z-50 px-2.5 py-1 rounded-lg bg-slate-900/95 dark:bg-[#041f2a]/95 backdrop-blur-md text-white text-xs font-medium tracking-tight whitespace-nowrap shadow-lg shadow-slate-950/25 border border-slate-700/80 dark:border-[#1b4658] transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]"
          >
            {sidebarCollapsed
              ? locale === 'bn'
                ? 'সাইডবার প্রসারিত করুন'
                : 'Expand sidebar'
              : locale === 'bn'
                ? 'সাইডবার সংকুচিত করুন'
                : 'Collapse sidebar'}
          </span>
        </div>
      </div>

      {/* Mobile Floating Navigation Drawer (matches homepage glassmorphic emerald menu card) */}
      {portalMounted &&
        createPortal(
          <AnimatePresence>
            {mobileNavOpen && (
              <motion.div
                key="dashboard-mobile-drawer-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="fixed inset-0 z-40 lg:hidden bg-slate-950/25 dark:bg-slate-950/45 backdrop-blur-xs"
                onClick={closeMobileDrawer}
                aria-hidden="true"
              />
            )}
            {mobileNavOpen && (
              <motion.aside
                key="dashboard-mobile-drawer"
                initial={{ opacity: 0, x: -24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -24 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                aria-label={tCommon('dashboardMenuAria')}
                className="fixed left-[max(0.75rem,env(safe-area-inset-left))] sm:left-[max(1rem,env(safe-area-inset-left))] top-[calc(60px+env(safe-area-inset-top))] sm:top-[calc(64px+env(safe-area-inset-top))] w-[72vw] max-w-[300px] max-h-[calc(100dvh-70px-env(safe-area-inset-top)-env(safe-area-inset-bottom))] sm:max-h-[calc(100dvh-76px-env(safe-area-inset-top)-env(safe-area-inset-bottom))] z-[50] lg:hidden amanah-card-emerald backdrop-blur-xl rounded-2xl border p-2.5 flex flex-col gap-1.5 shadow-xl"
              >
              {/* Compact User Profile Header */}
              <button
                type="button"
                onClick={() => navigateToPage('my-profile', true)}
                className="w-full text-left flex items-center gap-2.5 px-1.5 pb-2.5 pt-0.5 border-b border-slate-200/80 dark:border-[#163948] min-w-0 shrink-0 hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer"
              >
                {(() => {
                  const drawerPhotoUrl = user.registrationDetails?.photoUrl || user.photoUrl;
                  const showPhoto = Boolean(
                    drawerPhotoUrl && failedDrawerPhotoUrl !== drawerPhotoUrl
                  );
                  return showPhoto ? (
                    <img
                      src={drawerPhotoUrl}
                      alt={user.name}
                      referrerPolicy="no-referrer"
                      onError={() => setFailedDrawerPhotoUrl(drawerPhotoUrl || null)}
                      className="w-9 h-9 rounded-full object-cover ring-2 ring-emerald-500/30 shrink-0"
                    />
                  ) : (
                    <span className="w-9 h-9 rounded-full bg-gradient-to-br from-emerald-600 to-emerald-800 dark:from-emerald-500 dark:to-emerald-700 classic:from-[#F85606] classic:to-[#C43C00] text-white text-xs font-semibold flex items-center justify-center shrink-0">
                      {(user.name || 'AM')
                        .split(/\s+/)
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((p) => p[0]?.toUpperCase() || '')
                        .join('')}
                    </span>
                  );
                })()}
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-semibold text-slate-900 dark:text-white truncate leading-snug">
                    {user.name}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 min-w-0 text-xs text-slate-600 dark:text-slate-400">
                    <span className="truncate">{translateRoleLabel(activeSessionRole, locale)}</span>
                    {user.status === 'active' ? (
                      <BadgeCheck
                        className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                        aria-label={tCommon('verified')}
                      />
                    ) : (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-600 dark:text-amber-400 font-medium shrink-0">
                          {tCommon('pending')}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <ChevronRight
                  className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0"
                  aria-hidden="true"
                />
              </button>

              {grantedRoles.length > 1 && (
                <div className="px-0.5 pt-0.5 pb-1 shrink-0">
                  <DashboardRoleSwitcher
                    activeRole={activeSessionRole}
                    roles={grantedRoles}
                    switching={switchingRole}
                    onSwitchRole={handleSwitchSessionRole}
                    fullWidth
                  />
                </div>
              )}

              <nav
                className="flex-1 min-h-0 py-0.5 pr-1 -mr-1 overflow-y-auto overscroll-contain scrollbar-subtle"
                aria-label={tNav('primaryNav')}
              >
                {renderMobileDrawerNav()}
              </nav>

              <div className="pt-1.5 border-t border-slate-200/80 dark:border-[#163948] flex flex-col gap-1.5 shrink-0">
                <Link
                  href="/?browse=1"
                  onClick={() => {
                    triggerHaptic('nav');
                    drawerHistoryPushedRef.current = false;
                    setMobileBrowseMode(true);
                    setMobileNavOpen(false);
                  }}
                  className="w-full min-h-[40px] py-2 px-2.5 rounded-xl border border-slate-200 dark:border-[#1c4b5e] bg-white/80 dark:bg-[#02232D] text-[13.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#082B39] transition-colors flex items-center justify-start gap-2 whitespace-nowrap"
                >
                  <Home className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                  <span className="truncate">{tNav('home')}</span>
                </Link>
                <PwaUpdateButton
                  fullWidth
                  align="start"
                  popoverPlacement="top"
                  popoverAlign="left"
                />
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  disabled={signingOut}
                  className="w-full min-h-[40px] py-2 px-2.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white disabled:opacity-60 transition-colors text-[13.5px] font-medium flex items-center justify-start gap-2 cursor-pointer whitespace-nowrap"
                >
                  <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{signingOut ? tNav('signingOut') : tNav('signOut')}</span>
                </button>
                <div className="pt-2 mt-0.5 border-t border-slate-200/75 dark:border-[#163948] flex items-center gap-1.5">
                  <LanguageSwitcher variant="compact" className="h-9 px-2.5 text-[12.5px] gap-1.5" />
                  <ThemeSwitcher variant="labeled" className="flex-1 min-w-0 h-9 text-[12.5px]" />
                </div>
              </div>
            </motion.aside>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* GRID 4: Multi-Page Dashboard Content */}
      <main
        data-surface="app"
        className="lg:col-start-2 lg:row-start-2 min-w-0 min-h-0 w-full flex-1 flex flex-col lg:pl-4 lg:pr-2.5 lg:bg-[#eaf0f6]/96 lg:dark:bg-[#001E2B]/96 classic:lg:bg-[#eff0f5] lg:rounded-2xl lg:border lg:border-slate-300/80 lg:dark:border-[#163948] classic:lg:border-[#e5e7eb] lg:shadow-[0_8px_26px_-14px_rgba(15,23,42,0.09)] dark:lg:shadow-[0_10px_28px_-14px_rgba(0,10,15,0.68)] overflow-hidden"
      >
        <div
          ref={mainScrollRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain scrollbar-subtle pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-3 pb-6 sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))] sm:pt-4 sm:pb-6 lg:px-0 lg:pr-1.5 lg:pt-4 lg:pb-5"
        >
          <PullToRefreshIndicator {...pullToRefresh} />
          <div className="w-full space-y-3 sm:space-y-4 overflow-x-clip">
          {/* Top Alerts: Loan Decisions & Live Pending Ballots */}
          {(() => {
            const qardHasanDecisionAlerts = notifications.filter(
              (n) =>
                !n.readByRecipient &&
                (n.type === 'qard_hasan_approved_confirmation' ||
                  n.type === 'qard_hasan_rejected_notice' ||
                  n.type === 'qard_hasan_shura_declined' ||
                  n.type === 'qard_hasan_shura_all_signed' ||
                  n.type === 'qard_hasan_accounts_handover' ||
                  n.type === 'qard_hasan_disbursed_active') &&
                (n.recipientUserId === user.id ||
                  n.recipientEmail.toLowerCase() === user.email.toLowerCase())
            );
            if (qardHasanDecisionAlerts.length === 0) return null;

            return (
              <div className="space-y-3" aria-live="polite">
                {qardHasanDecisionAlerts.map((alert) => {
                  const isApproved =
                    alert.type === 'qard_hasan_approved_confirmation' ||
                    alert.type === 'qard_hasan_shura_all_signed' ||
                    alert.type === 'qard_hasan_accounts_handover' ||
                    alert.type === 'qard_hasan_disbursed_active';
                  return (
                    <motion.section
                      key={alert.id}
                      role="alert"
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.18 }}
                      className={`rounded-xl border backdrop-blur-md p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs transition-colors duration-200 ${isApproved
                        ? 'bg-emerald-50/75 dark:bg-emerald-950/40 border-emerald-200/80 dark:border-emerald-900/60'
                        : 'bg-red-50/75 dark:bg-red-950/40 border-red-200/80 dark:border-red-900/60'
                        }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${isApproved
                            ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-400'
                            : 'bg-red-600/15 text-red-700 dark:text-red-400'
                            }`}
                        >
                          {isApproved ? (
                            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <XCircle className="w-4 h-4" aria-hidden="true" />
                          )}
                        </div>
                        <div className="space-y-1 min-w-0">
                          <div
                            className={`flex flex-wrap items-center gap-2 text-xs font-semibold ${isApproved
                              ? 'text-emerald-900 dark:text-emerald-200'
                              : 'text-red-900 dark:text-red-200'
                              }`}
                          >
                            <span>
                              {alert.type === 'qard_hasan_shura_all_signed'
                                ? tDash('alerts.qardHasanShuraAllSigned')
                                : alert.type === 'qard_hasan_accounts_handover'
                                  ? tDash('alerts.qardHasanAccountsHandover')
                                  : alert.type === 'qard_hasan_disbursed_active'
                                    ? tDash('alerts.qardHasanDisbursedActive')
                                    : alert.type === 'qard_hasan_shura_declined'
                                      ? tDash('alerts.qardHasanShuraDeclined')
                                      : isApproved
                                        ? tDash('alerts.qardHasanApproved')
                                        : tDash('alerts.qardHasanDeclined')}
                            </span>
                            <span aria-hidden="true" className="opacity-50">
                              ·
                            </span>
                            <span className="font-mono font-normal">
                              {formatDateTime(alert.createdAt)}
                            </span>
                          </div>
                          <p
                            className={`text-xs font-medium ${isApproved
                              ? 'text-emerald-900 dark:text-emerald-100'
                              : 'text-red-900 dark:text-red-100'
                              }`}
                          >
                            {alert.subject}
                          </p>
                          <p
                            className={`text-xs leading-relaxed ${isApproved
                              ? 'text-emerald-800 dark:text-emerald-300'
                              : 'text-red-800 dark:text-red-300'
                              }`}
                          >
                            {alert.body}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canAccessDashboardSection('qard-hasan', roleAccess) && (
                          <button
                            type="button"
                            onClick={() => void handleOpenQardHasanFromDecisionAlert(alert.id)}
                            className={`px-3.5 py-2 rounded-lg text-white text-xs font-medium transition-all duration-200 hover:shadow-sm inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${isApproved
                              ? 'bg-emerald-600 hover:bg-emerald-700'
                              : 'bg-red-600 hover:bg-red-700'
                              }`}
                          >
                            <span>{tDash('alerts.openQardHasan')}</span>
                            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => navigateToPage('notifications', false)}
                          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-[#1c4b5e] bg-white/80 dark:bg-[#02232D] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-[#082B39] transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {tNav('notifications')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDismissQardHasanDecisionAlert(alert.id)}
                          aria-label={tDash('alerts.markReadDismiss')}
                          title={tDash('alerts.markReadDismiss')}
                          className="p-2 rounded-lg border border-slate-200 dark:border-[#1c4b5e] bg-white/80 dark:bg-[#02232D] text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-[#082B39] transition-colors cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </motion.section>
                  );
                })}
              </div>
            );
          })()}

          {(() => {
            if (isAdmin || !isShuraMember) return null;
            const unvotedQardHasanProposals = qardHasans.filter(
              (l) =>
                l.status === 'pending_vote' &&
                !l.voteResultRevealed &&
                !l.votes.some((v) => v.isSelf || v.voterId === user.id) &&
                !dismissedQardHasanAlertIds.includes(l.id)
            );
            if (activeSection === 'voting' || unvotedQardHasanProposals.length === 0) {
              return null;
            }
            const featuredQardHasan =
              unvotedQardHasanProposals.find((l) => l.id === liveQardHasanPulseId) || unvotedQardHasanProposals[0];
            const totalBallotsCast = featuredQardHasan.totalVotesCast ?? featuredQardHasan.votes.length;
            const ccy = overview?.config.currency || 'BDT';

            return (
              <motion.section
                role="status"
                aria-live="polite"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18 }}
                className="bg-amber-50/75 dark:bg-amber-950/40 backdrop-blur-md border border-amber-200/80 dark:border-amber-900/60 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs transition-colors duration-200"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-amber-600/15 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
                    <Vote className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                      <span>
                        {unvotedQardHasanProposals.length === 1
                          ? tDash('alerts.singleProposalOpen')
                          : tDash('alerts.multiProposalsOpen', { count: unvotedQardHasanProposals.length })}
                      </span>
                      <span aria-hidden="true" className="text-amber-400 dark:text-amber-700">
                        ·
                      </span>
                      <span className="font-mono tabular-nums">
                        {tDash('alerts.pollOngoing', { count: totalBallotsCast })}
                      </span>
                    </div>
                    <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                      <strong className="font-semibold">{featuredQardHasan.borrowerName}</strong> (
                      <span className="font-mono">{featuredQardHasan.id}</span>) ·{' '}
                      <strong className="font-mono tabular-nums">
                        {formatMoney(featuredQardHasan.amount, ccy)}
                      </strong>{' '}
                      / {featuredQardHasan.installmentMonths} {tCommon('monthsShort')} — &ldquo;{featuredQardHasan.purpose}&rdquo;
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      navigateToPage('voting', false);
                      setLiveQardHasanPulseId(null);
                    }}
                    className="group px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium shadow-xs hover:shadow-sm transition-all duration-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <span>{tDash('alerts.openVoting')}</span>
                    <ArrowRight
                      className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDismissedQardHasanAlertIds((prev) => [
                        ...prev,
                        ...unvotedQardHasanProposals.map((l) => l.id),
                      ])
                    }
                    aria-label={tDash('alerts.dismissVoteAlert')}
                    title={tDash('alerts.dismissVoteAlert')}
                    className="p-2 rounded-lg border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </motion.section>
            );
          })()}

          <AnimatePresence mode="wait" initial={false} custom={navDirection}>
            <motion.div
              key={
                activeSection === 'member-profile' && viewingMemberId
                  ? `member-profile:${viewingMemberId}`
                  : activeSection
              }
              custom={navDirection}
              variants={DASHBOARD_VIEW_VARIANTS}
              initial="enter"
              animate="center"
              exit="exit"
              className="w-full"
            >
              {activeSection === 'fund-overview' && (
                <section id="fund-overview" className="space-y-4">
                  <div className="lg:hidden">
                    <MobileDashboardHome
                      overview={overview}
                      savings={savings}
                      qardHasans={qardHasans}
                      user={user}
                      activeSessionRole={activeSessionRole}
                      availableSessionRoles={grantedRoles}
                      switchingRole={switchingRole}
                      onSwitchRole={handleSwitchSessionRole}
                      loading={overviewLoading}
                      overviewError={overviewQuery.isError && !overview}
                      overviewErrorMessage={
                        overviewQuery.error instanceof Error ? overviewQuery.error.message : undefined
                      }
                      onRetryOverview={() => void refreshWorkspace(false)}
                      activityLoading={savingsLoading || qardHasansLoading}
                      pendingBadgeCount={pendingBadgeCount}
                      hasUnreadPriorityNotification={hasUnreadPriorityNotification}
                      onNavigate={(sec) => navigateToPage(sec, false)}
                      onOpenManagerDeskTab={openManagerDeskTab}
                      onOpenQardHasanModal={() => void openQardHasanRequestModal()}
                      onViewMemberProfile={handleViewMemberProfile}
                      onOpenP2pAckWindow={handleOpenP2pAckWindow}
                      onRefresh={handleRefreshWithAutoSync}
                    />
                  </div>
                  <div className="hidden lg:block space-y-4">
                    <OverviewView
                      overview={overview}
                      savings={savings}
                      qardHasans={qardHasans}
                      user={user}
                      loading={overviewLoading}
                      overviewError={overviewQuery.isError && !overview}
                      overviewErrorMessage={
                        overviewQuery.error instanceof Error ? overviewQuery.error.message : undefined
                      }
                      onRetryOverview={() => void refreshWorkspace(false)}
                      onNavigate={(sec) => navigateToPage(sec, false)}
                      onOpenManagerDeskTab={openManagerDeskTab}
                      onOpenMonthlyRateSettings={() => {
                        setSettingsTabRequest({
                          tab: 'policy',
                          focus: 'monthly-savings',
                          key: Date.now(),
                        });
                        navigateToPage('site-settings', false);
                      }}
                      onViewMemberProfile={handleViewMemberProfile}
                      onOpenP2pAckWindow={handleOpenP2pAckWindow}
                    />
                  </div>
                </section>
              )}

              {activeSection === 'statistics' && (
                <section id="statistics" className="space-y-4">
                  <StatisticsView
                    overview={overview}
                    savings={savings}
                    qardHasans={qardHasans}
                    user={user}
                    loading={overviewLoading || savingsLoading || qardHasansLoading}
                    onNavigate={(sec) => navigateToPage(sec, false)}
                    onViewMemberProfile={handleViewMemberProfile}
                  />
                </section>
              )}

              {!isAdmin && activeSection === 'my-amanah' && (
                <section id="my-amanah" className="space-y-4">
                  <MyAmanahView
                    overview={overview}
                    savings={savings}
                    qardHasans={qardHasans}
                    user={user}
                    loading={overviewLoading || qardHasansLoading}
                    savingsLoading={savingsLoading}
                    qardHasansLoading={qardHasansLoading || overviewLoading}
                    initialBillingMonth={preselectedBillingMonth}
                    requestedTab={myAmanahTabRequest}
                    onTabChange={(tab) => {
                      if (tab !== 'savings') {
                        setPreselectedBillingMonth(null);
                      }
                      if (typeof window !== 'undefined') {
                        const url = new URL(window.location.href);
                        url.searchParams.set('page', 'my-amanah');
                        if (tab === 'payment-assignment') {
                          url.searchParams.delete('tab');
                        } else {
                          url.searchParams.set('tab', tab);
                        }
                        window.history.replaceState({ page: 'my-amanah', tab }, '', url);
                      }
                    }}
                    onOpenQardHasanModal={() => void openQardHasanRequestModal()}
                    onResubmitQardHasan={(qardHasan) => {
                      setResubmitQardHasanTarget(qardHasan);
                      setQardHasanModalOpen(true);
                    }}
                    onViewMemberProfile={handleViewMemberProfile}
                    onRefresh={handleRefreshWithAutoSync}
                  />
                </section>
              )}

              {activeSection === 'my-profile' && (
                <section id="my-profile" className="space-y-4">
                  <AccountProfileView user={user} onRefresh={handleRefreshWithAutoSync} />
                </section>
              )}

              {activeSection === 'notifications' && (
                <section id="notifications" className="space-y-4">
                  <NotificationsView
                    user={user}
                    isCommitteeStaff={isGovernanceCommittee}
                    isAccountsMember={isAccountsMember}
                    isShuraMember={isShuraMember}
                    isBankHolderMember={isBankHolderMember}
                    isSmsReceiver={isSmsReceiver}
                    workspace={workspace}
                    meetings={meetings}
                    connectingGoogle={connectingGoogle}
                    onConnectGoogle={handleConnectGoogle}
                    onDisconnectGoogle={handleDisconnectGoogle}
                    onNavigate={(sec) => navigateToPage(sec, false)}
                    onOpenManagerDeskTab={openManagerDeskTab}
                    onRefresh={handleRefreshWithAutoSync}
                  />
                </section>
              )}

              {activeSection === 'voting' && (
                <section id="voting" className="space-y-4">
                  <VotingView
                    qardHasans={qardHasans}
                    projects={halalProjects}
                    polls={polls}
                    availableLiquidity={overview?.treasury.availableLiquidity || 0}
                    config={overview?.config || null}
                    user={user}
                    isCommitteeStaff={isGovernanceCommittee}
                    isShuraMember={isShuraMember}
                    loading={qardHasansLoading || halalProjectsLoading || pollsLoading}
                    onRefresh={handleRefreshWithAutoSync}
                    onViewMemberProfile={handleViewMemberProfile}
                  />
                </section>
              )}

              {activeSection === 'members' && (
                <section id="members" className="space-y-4 pb-8">
                  <DirectoryView
                    user={user}
                    config={overview?.config || null}
                    canViewCommittees={canAccessDashboardSection('committees', roleAccess)}
                    requestedTab={directoryTabRequest}
                    onTabChange={(tab) => {
                      if (typeof window !== 'undefined') {
                        const url = new URL(window.location.href);
                        url.searchParams.set('page', 'members');
                        if (tab === 'members') {
                          url.searchParams.delete('tab');
                        } else {
                          url.searchParams.set('tab', tab);
                        }
                        window.history.replaceState({ page: 'members', tab }, '', url);
                      }
                    }}
                    onViewMemberProfile={handleViewMemberProfile}
                    onNavigate={(sec) => navigateToPage(sec, false)}
                    onRefresh={handleRefreshWithAutoSync}
                  />
                </section>
              )}

              {activeSection === 'balance-sheet' && (
                <section id="balance-sheet" className="space-y-4 pb-8">
                  <FinancialLedgerView
                    user={user}
                    savings={savings}
                    qardHasans={qardHasans}
                    config={overview?.config || null}
                    fundSources={overview?.treasury.fundSources || null}
                    monthlyLiquidityPlan={overview?.treasury.monthlyLiquidityPlan || null}
                    savingsLoading={savingsLoading}
                    qardHasansLoading={qardHasansLoading}
                    isCommitteeStaff={isCommitteeMember}
                    isGovernanceCommittee={isAdmin || isGovernanceCommittee}
                    canViewTransactions={canActiveRoleOpenSection(
                      'transaction-history',
                      roleAccess
                    )}
                    canNavigateToCommittees={canAccessDashboardSection('committees', roleAccess)}
                    canNavigateToP2pDesk={canAccessCommitteeDeskTab('p2p-routing', roleAccess)}
                    requestedTab={ledgerTabRequest}
                    onTabChange={(tab) => {
                      setActiveLedgerTab(tab);
                      if (typeof window !== 'undefined') {
                        const url = new URL(window.location.href);
                        url.searchParams.set('page', 'balance-sheet');
                        if (tab === 'sheet') {
                          url.searchParams.delete('tab');
                        } else {
                          url.searchParams.set('tab', tab);
                        }
                        window.history.replaceState({ page: 'balance-sheet', tab }, '', url);
                      }
                    }}
                    onNavigate={(sec) => navigateToPage(sec, false)}
                    onNavigateToMyPayment={
                      !isAdmin ? () => navigateToPage('my-amanah', false) : undefined
                    }
                    onNavigateToCommittees={
                      canAccessDashboardSection('committees', roleAccess)
                        ? () => navigateToPage('committees', false)
                        : undefined
                    }
                    onNavigateToNotifications={() => navigateToPage('notifications', false)}
                    onNavigateToP2pDesk={
                      canAccessCommitteeDeskTab('p2p-routing', roleAccess)
                        ? () => openManagerDeskTab('p2p-routing')
                        : undefined
                    }
                    onViewMemberProfile={handleViewMemberProfile}
                    workspace={workspace}
                    connectingGoogle={connectingGoogle}
                    googleAuthError={googleAuthError}
                    onClearGoogleAuthError={clearGoogleAuthError}
                    onConnectGoogle={handleConnectGoogle}
                    onDisconnectGoogle={handleDisconnectGoogle}
                    onConfigUpdated={async () => {
                      await refreshWorkspace(true);
                    }}
                  />
                </section>
              )}

              {activeSection === 'meetings' && (
                <section id="meetings" className="space-y-4 pb-8">
                  <MeetingsView
                    user={user}
                    isShuraMember={isShuraMember}
                    isAccountsMember={isAccountsMember}
                    meetings={meetings}
                    loading={meetingsLoading}
                    error={
                      meetingsQuery.isError
                        ? meetingsQuery.error instanceof Error
                          ? meetingsQuery.error.message
                          : 'Failed to load scheduled meetings.'
                        : null
                    }
                    onRefreshMeetings={() => {
                      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.meetings() });
                      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.overview() });
                      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.notifications() });
                    }}
                    onViewMemberProfile={handleViewMemberProfile}
                  />
                </section>
              )}

              {activeSection === 'member-profile' && viewingMemberId && (
                <section id="member-profile" className="space-y-4 pb-8">
                  <MemberPublicProfileView
                    memberId={viewingMemberId}
                    currentUser={user}
                    onBack={() => navigateToPage(profileReturnSection, false)}
                    onOpenOwnProfile={() => navigateToPage('my-profile', false)}
                    onViewMemberProfile={handleViewMemberProfile}
                  />
                </section>
              )}

              {isStaff && activeSection === 'committee-desk' && (
                <section id="committee-desk" className="space-y-4 pb-8">
                  <CommitteeDeskView
                    user={user}
                    config={overview?.config || null}
                    treasury={overview?.treasury || null}
                    isAccountsMember={isAccountsMember}
                    isShuraMember={isShuraMember}
                    isBankHolderMember={isBankHolderMember}
                    isSmsReceiver={isSmsReceiver}
                    hasDesignatedSmsReceiver={Boolean(overview?.personal.hasDesignatedSmsReceiver)}
                    smsReceiverMemberName={overview?.personal.smsReceiverMemberName}
                    smsReceiverMemberCode={overview?.personal.smsReceiverMemberCode}
                    isCommitteeStaff={isCommitteeMember}
                    hasSeatedAccountsCommittee={Boolean(overview?.personal.hasSeatedAccountsCommittee)}
                    loading={
                      overviewLoading ||
                      savingsLoading ||
                      qardHasansLoading ||
                      halalProjectsLoading ||
                      pollsLoading ||
                      meetingsLoading ||
                      profileChangeRequestsLoading
                    }
                    availableLiquidity={overview?.treasury.availableLiquidity || 0}
                    savings={savings}
                    qardHasans={qardHasans}
                    halalProjects={halalProjects}
                    polls={polls}
                    meetings={meetings}
                    profileChangeRequests={profileChangeRequests}
                    requestedTab={managerDeskTabRequest}
                    onTabChange={(tab) => {
                      setManagerDeskTabRequest({ tab, key: Date.now() });
                      if (typeof window !== 'undefined') {
                        const url = new URL(window.location.href);
                        const currentPage = url.searchParams.get('page');
                        const deskSlug =
                          roleAccess.isAdmin &&
                          currentPage &&
                          resolveCommitteeDeskSlugToRole(currentPage) !== null
                            ? currentPage
                            : getCommitteeDeskUrlSlug(
                                roleAccess.activeSessionRole,
                                roleAccess.baseRole
                              );
                        url.searchParams.set('page', deskSlug);
                        url.searchParams.set('tab', tab);
                        window.history.replaceState({ page: deskSlug, tab }, '', url);
                      }
                    }}
                    onViewMemberProfile={handleViewMemberProfile}
                    onNavigateToMeetings={() => navigateToPage('meetings', false)}
                    onNavigateToVoting={() => navigateToPage('voting', false)}
                    onRefresh={handleRefreshWithAutoSync}
                  />
                </section>
              )}

              {isAdmin && activeSection === 'site-activity' && (
                <section id="site-activity" className="space-y-4">
                  <AuditLogView user={user} isCommitteeStaff={isCommitteeMember} />
                </section>
              )}

              {(isAdmin || isGovernanceCommittee) && activeSection === 'member-registry' && (
                <section id="member-registry" className="space-y-4">
                  <MemberRegistrySection
                    user={user}
                    isCommitteeStaff={isGovernanceCommittee}
                    config={overview?.config || null}
                    onViewMemberProfile={handleViewMemberProfile}
                    onRefresh={handleRefreshWithAutoSync}
                  />
                </section>
              )}

              {isAdmin && activeSection === 'site-settings' && (
                <section id="site-settings" className="space-y-4 pb-8">
                  <AdminSiteSettingsView
                    overview={overview}
                    config={overview?.config || null}
                    user={user}
                    qardHasans={qardHasans}
                    projects={halalProjects}
                    loading={overviewLoading || halalProjectsLoading}
                    workspace={workspace}
                    connectingGoogle={connectingGoogle}
                    onConnectGoogle={handleConnectGoogle}
                    onDisconnectGoogle={handleDisconnectGoogle}
                    onRefresh={handleRefreshWithAutoSync}
                    onNavigateSection={(sectionId) => navigateToPage(sectionId, false)}
                    requestedTab={settingsTabRequest}
                  />
                </section>
              )}
            </motion.div>
          </AnimatePresence>
          </div>
        </div>
      </main>

      {/* Sticky Mobile Footer Navigation Bar */}
      <nav
        aria-label={tNav('primaryNav')}
        className="lg:hidden shrink-0 z-30 bg-white/98 dark:bg-[#001E2B]/98 border-t border-slate-200/85 dark:border-[#163948] shadow-[0_-8px_24px_-12px_rgba(15,23,42,0.12)] dark:shadow-[0_-10px_28px_-12px_rgba(0,10,15,0.65)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
      >
        <div className="grid grid-cols-4 h-[60px] items-stretch px-1">
          {(
            [
              {
                id: 'overview',
                label: tNav('overview'),
                Icon: HomeTabIcon,
                target: 'fund-overview' as DashboardSectionId,
                active: activeSection === 'fund-overview',
                badge: 0,
                priorityBlink: false,
              },
              !isAdmin && !roleSidebarSections
                ? {
                    id: 'my-amanah',
                    label: tNav('myAmanah'),
                    Icon: MyAmanahIcon,
                    target: 'my-amanah' as DashboardSectionId,
                    active: activeSection === 'my-amanah',
                    badge: 0,
                    priorityBlink: false,
                  }
                : activeSessionRole === 'bank_holder'
                  ? {
                      id: 'bank-desk',
                      label: getDeskLabel(roleAccess.baseRole, locale, activeSessionRole),
                      Icon: TransactionHistoryIcon,
                      target: 'committee-desk' as DashboardSectionId,
                      active: activeSection === 'committee-desk',
                      badge: pendingBadgeCount('committee-desk'),
                      priorityBlink: false,
                    }
                  : {
                      id: 'transactions',
                      label: tNav('transactions'),
                      Icon: TransactionHistoryIcon,
                      target: 'transaction-history' as DashboardSectionId,
                      active: activeSection === 'balance-sheet' && activeLedgerTab === 'transactions',
                      badge: 0,
                      priorityBlink: false,
                    },
              {
                id: 'balance-sheet',
                label: tNav('balanceSheet'),
                Icon: BalanceSheetIcon,
                target: 'balance-sheet' as DashboardSectionId,
                active:
                  activeSection === 'balance-sheet' &&
                  (isAdmin || Boolean(roleSidebarSections)
                    ? activeSessionRole === 'bank_holder' || activeLedgerTab !== 'transactions'
                    : true),
                badge: 0,
                priorityBlink: false,
              },
              {
                id: 'notifications',
                label: tNav('notifications'),
                Icon: NotificationBellIcon,
                target: 'notifications' as DashboardSectionId,
                active: activeSection === 'notifications',
                badge: pendingBadgeCount('notifications'),
                priorityBlink:
                  pendingBadgeCount('notifications') > 0 && hasUnreadPriorityNotification,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.Icon;
            const isTapActive = mobileTabTap?.id === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onPointerDown={() => triggerMobileTabTap(tab.id)}
                onClick={(e) => {
                  if (e.detail === 0) {
                    triggerMobileTabTap(tab.id);
                  }
                  navigateToPage(tab.target, false);
                }}
                aria-label={tab.badge > 0 ? `${tab.label} (${tab.badge})` : tab.label}
                aria-current={tab.active ? 'page' : undefined}
                className={`relative overflow-hidden min-h-[44px] h-full flex items-center justify-center px-1.5 transition-[color,background-color,transform] duration-150 cursor-pointer select-none active:scale-[0.95] active:bg-slate-900/[0.06] dark:active:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/60 ${
                  tab.active
                    ? 'text-emerald-700 dark:text-[#00ED64] [--amanah-icon-accent:#059669] dark:[--amanah-icon-accent:#13AA52]'
                    : 'text-slate-500 dark:text-[#9FB3C0] hover:text-slate-700 dark:hover:text-[#E3FCF7] [--amanah-icon-accent:currentColor]'
                }`}
              >
                <AnimatePresence>
                  {isTapActive && mobileTabTap && (
                    <motion.span
                      key={mobileTabTap.seq}
                      aria-hidden="true"
                      initial={{ opacity: 0.65, scale: 0.35 }}
                      animate={{ opacity: 0, scale: 1.45 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
                      className="pointer-events-none absolute inset-0 m-auto w-20 h-20 rounded-full bg-[radial-gradient(circle,rgba(5,150,105,0.28)_0%,rgba(5,150,105,0.1)_48%,transparent_72%)] dark:bg-[radial-gradient(circle,rgba(0,237,100,0.2)_0%,rgba(19,170,82,0.06)_48%,transparent_72%)]"
                    />
                  )}
                </AnimatePresence>
                {tab.active && (
                  <motion.span
                    layoutId="mobile-footer-active-line"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 left-3 right-3 sm:left-5 sm:right-5 h-[2.5px] rounded-b-full bg-emerald-600 dark:bg-[#00ED64] shadow-[0_1px_6px_rgba(5,150,105,0.35)] dark:shadow-none"
                  />
                )}
                <span className="relative z-10 h-full max-w-full inline-flex flex-col items-center justify-center gap-1 pt-1.5 pb-1">
                  <span className="relative inline-flex items-center justify-center w-6 h-6 transition-transform duration-150">
                    <Icon
                      strokeWidth={tab.active ? 1.95 : 1.65}
                      className={`w-[20px] h-[20px] transition-transform duration-150 ${
                        tab.active ? 'scale-[1.04]' : ''
                      }`}
                      aria-hidden="true"
                    />
                    {tab.badge > 0 && (
                      <span className="absolute -top-1 -right-2 flex items-center justify-center">
                        {tab.id === 'notifications' && (
                          <span
                            aria-hidden="true"
                            className={`absolute inset-0 rounded-full pointer-events-none ${
                              tab.priorityBlink
                                ? 'bg-red-500 amanah-blink-ring-urgent'
                                : 'bg-amber-500 amanah-blink-ring'
                            }`}
                          />
                        )}
                        <span
                          className={`relative min-w-[16px] h-[16px] px-1 rounded-full font-mono text-[10px] font-bold tabular-nums flex items-center justify-center ring-2 ring-white dark:ring-[#001E2B] shadow-xs ${
                            tab.priorityBlink
                              ? 'bg-red-600 dark:bg-red-500 text-white'
                              : 'bg-amber-600 dark:bg-amber-500 text-white dark:text-slate-950'
                          }`}
                        >
                          {tab.badge > 99 ? '99+' : tab.badge}
                        </span>
                      </span>
                    )}
                  </span>
                  <span
                    className={`max-w-full truncate text-xs leading-tight tracking-tight whitespace-nowrap ${
                      tab.active ? 'font-semibold' : 'font-medium'
                    }`}
                  >
                    {tab.label}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {!isAdmin && (
        <ActionModal
          open={Boolean(qardHasanGateNotice)}
          mode={qardHasanGateNotice?.withdrawQardHasanId ? 'confirm' : 'notice'}
          tone="amber"
          title={qardHasanGateNotice?.title || ''}
          description={qardHasanGateNotice?.description || ''}
          confirmLabel={
            qardHasanGateNotice?.withdrawQardHasanId
              ? tDash('alerts.withdrawPendingApp')
              : tDash('alerts.understood')
          }
          cancelLabel={tCommon('close')}
          busy={qardHasanGateBusy}
          onConfirm={
            qardHasanGateNotice?.withdrawQardHasanId
              ? async () => {
                  const id = qardHasanGateNotice.withdrawQardHasanId!;
                  setQardHasanGateBusy(true);
                  try {
                    await api.withdrawQardHasan(id);
                    queryClient.setQueryData<{ qardHasans: QardHasanRequest[] }>(
                      queryKeys.dashboard.qardHasans(),
                      (prev) => ({
                        qardHasans: (prev?.qardHasans ?? []).map((l) =>
                          l.id === id
                            ? {
                                ...l,
                                status: 'rejected',
                                adminReviewNote:
                                  'Withdrawn by borrower before vote initiation.',
                              }
                            : l
                        ),
                      })
                    );
                    queryClient.setQueryData<DashboardOverview>(
                      queryKeys.dashboard.overview(),
                      (prev) => {
                        if (!prev) return prev;
                        return {
                          ...prev,
                          personal: {
                            ...prev.personal,
                            eligibility: {
                              ...prev.personal.eligibility,
                              eligible: true,
                              noActiveQardHasan: true,
                              activeQardHasanId: undefined,
                              activeApplicationId: undefined,
                              reasons: [
                                'No active or pending Qard Hasan loan.',
                                ...(prev.personal.eligibility.reasons || []).filter(
                                  (r) => !r.startsWith('Existing loan')
                                ),
                              ],
                            },
                          },
                        };
                      }
                    );
                    setQardHasanGateNotice(null);
                    setQardHasanModalOpen(true);
                    try {
                      await handleRefreshWithAutoSync();
                    } catch {
                      /* optimistic state already applied */
                    }
                  } catch (err) {
                    setQardHasanGateNotice({
                      title: tDash('alerts.couldNotWithdraw'),
                      description:
                        err instanceof Error
                          ? err.message
                          : tDash('alerts.withdrawFailed'),
                    });
                  } finally {
                    setQardHasanGateBusy(false);
                  }
                }
              : undefined
          }
          onClose={() => {
            if (!qardHasanGateBusy) setQardHasanGateNotice(null);
          }}
        />
      )}

      {!isAdmin && (
        <RequestQardHasanModal
          open={qardHasanModalOpen}
          onClose={() => {
            setQardHasanModalOpen(false);
            setResubmitQardHasanTarget(null);
          }}
          user={user}
          eligibility={overview?.personal.eligibility || null}
          config={overview?.config || null}
          availableLiquidity={overview?.treasury.availableLiquidity || 0}
          resubmitQardHasan={resubmitQardHasanTarget}
          onSubmitted={async (createdQardHasan) => {
            setResubmitQardHasanTarget(null);
            handleQardHasanCreatedOptimistic(createdQardHasan);
            navigateToPage('qard-hasan');
            try {
              await handleRefreshWithAutoSync();
            } catch (err) {
              console.error('Post-loan workspace refresh failed:', err);
            }
          }}
        />
      )}

      {!isAdmin && (
        <P2pRecipientAckModal
          open={p2pAckWindowVisible}
          items={incomingP2pAckItems}
          focusedItemKey={focusedP2pAckKey}
          currency={overview?.config.currency || 'BDT'}
          onDismiss={handleDismissP2pAckWindow}
          onRefresh={handleRefreshWithAutoSync}
        />
      )}

      <AccessDeniedModal
        open={Boolean(accessDeniedState)}
        targetLabel={accessDeniedState?.targetLabel || ''}
        currentRole={activeSessionRole}
        allowedRoles={accessDeniedState?.allowedRoles || []}
        switchableRoles={accessDeniedState?.switchableRoles || []}
        switching={switchingRole}
        onSwitchAndOpen={handleSwitchRoleAndOpenTarget}
        onGoToRoleDesk={handleGoToActiveRoleDesk}
        onClose={() => {
          if (!switchingRole) setAccessDeniedState(null);
        }}
      />

    </div>
  );
}
