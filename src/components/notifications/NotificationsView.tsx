'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  Check,
  CheckCheck,
  ChevronDown,
  HandCoins,
  Inbox,
  Mail,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Smartphone,
  UserCheck,
  Users,
  Volume2,
  Vote,
  Wallet,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useLocale, useTranslations } from 'next-intl';
import type { AppLocale } from '../../i18n/config.ts';
import { translateRoleLabel } from '../../i18n/messages.ts';
import Skeleton from 'react-loading-skeleton';
import { queryKeys } from '../../lib/queryKeys.ts';
import type {
  CoopMeeting,
  DashboardOverview,
  DashboardSectionId,
  EmailNotification,
  NotificationPreferences,
  NotificationType,
  P2pPaymentAssignment,
  PublicUser,
  PushNotificationStatusResponse,
  SessionRole,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import {
  getPushClientCapabilities,
  syncFcmPushSubscription,
  unregisterFcmPushSubscription,
  type PushClientCapabilities,
} from '../../utils/pushNotificationClient.ts';
import { formatDateTime, formatMoney } from '../../utils/format.ts';
import { getWorkspaceToken, type WorkspaceSessionInfo } from '../../utils/googleWorkspace.ts';
import {
  getMeetingTimestampMs,
  normalizeMeetingStatus,
} from '../../utils/meetings.ts';
import {
  canAccessCommitteeDeskTab,
  canAccessDashboardSection,
  getDeskLabel,
  resolveDashboardRoleAccess,
  resolveRoleAccessForSessionRole,
} from '../../utils/navigation.ts';
import { scrollFilterButtonWithNeighbors } from '../../utils/scrollFilterBar.ts';
import { ActionModal, type ActionModalDetailItem } from '../forms/ActionModal.tsx';
import { useCoopSession } from '../layout/AppProviders.tsx';
import { GoogleSignInButton } from '../auth/GoogleSignInButton.tsx';
import type { CommitteeDeskTab } from '../governance/CommitteeDeskView.tsx';
import {
  NotificationBlinkMarker,
  isMeetingOrNoticeBoardNotification,
  isNotificationForUser,
} from './NotificationBlinkMarker.tsx';
import {
  groupNotificationsForView,
  type NotificationGroup,
} from '../../utils/notificationGroups.ts';
import { P2pAssignmentResponsePanel } from '../contributions/P2pAssignmentResponsePanel.tsx';
import {
  filterNotificationsByRoleScope,
  resolvePrimaryNotificationRoleForUser,
  type NotificationRoleScope,
} from '../../utils/notificationRoles.ts';
import { useToast } from '../layout/ToastProvider.tsx';
import { MeetingRsvpsModal } from '../governance/MeetingRsvpsModal.tsx';
import { UpcomingMeetingNotificationCard } from './UpcomingMeetingNotificationCard.tsx';

interface NotificationsViewProps {
  user: PublicUser;
  isCommitteeStaff?: boolean;
  isAccountsMember?: boolean;
  isShuraMember?: boolean;
  isBankHolderMember?: boolean;
  isSmsReceiver?: boolean;
  workspace: WorkspaceSessionInfo;
  meetings?: CoopMeeting[];
  connectingGoogle: boolean;
  onConnectGoogle: () => Promise<void>;
  onDisconnectGoogle: () => Promise<void>;
  onNavigate?: (section: DashboardSectionId) => void;
  onOpenManagerDeskTab?: (tab: CommitteeDeskTab) => void;
  onRefresh: () => Promise<void>;
}

const TYPE_LABELS: Record<NotificationType, string> = {
  signup_pending_admin: 'Signup Approval Request',
  signup_activation_issued: 'Activation Codes Issued',
  signup_approved: 'Account Approved',
  saving_placed_manager: 'Savings Placed',
  saving_accepted: 'Savings Accepted',
  saving_rejected: 'Savings Correction Needed',
  qard_hasan_vote_requested: 'Qard Hasan Vote Open',
  qard_hasan_shura_review_requested: 'Shura Verification Needed',
  qard_hasan_shura_declined: 'Shura Committee Returned Application',
  qard_hasan_shura_all_signed: 'All 5 Shura Signatures Verified',
  qard_hasan_accounts_handover: 'Forwarded to Accounts Committee',
  qard_hasan_accounts_decision_needed: 'Accounts Committee Decision Needed',
  qard_hasan_deferred_next_month: 'Qard Hasan Deferred to Next Month',
  qard_hasan_disbursed_active: 'Qard Hasan Disbursed & Active',
  qard_hasan_approved_confirmation: 'Qard Hasan Approved',
  qard_hasan_rejected_notice: 'Qard Hasan Declined',
  qard_hasan_repayment_notice: 'Qard Hasan Installment Notice',
  qard_hasan_repayment_rejected: 'Installment Correction Needed',
  p2p_payment_assigned: 'Accounts Committee P2P Payment Directive',
  p2p_assignment_reassignment_needed: 'P2P Reassignment Required',
  p2p_assignment_payment_details: 'P2P Payment Details Submitted',
  p2p_transfer_ack_requested: 'P2P Receipt Confirmation Requested',
  p2p_transfer_acknowledged: 'P2P Transfer Confirmed',
  p2p_transfer_disputed: 'P2P Transfer Disputed',
  monthly_saving_reminder: 'Monthly Savings Reminder',
  monthly_payment_order_issued: 'Monthly Payment Order Issued',
  profit_distribution_notice: 'Halal Profit Distribution',
  meeting_scheduled: 'Cooperative Meeting Notice',
  decision_vote_requested: 'Decision Poll Open',
  profile_update_requested: 'Profile Update Request',
  profile_update_reviewed: 'Profile Update Decision',
  member_code_updated: 'Member Account ID Updated',
  cooperative_notice: 'Cooperative Notice',
};

type CategoryFilter = 'all' | 'savings' | 'qardHasans' | 'meetings' | 'voting' | 'community_profile';
type StatusFilter = 'all' | 'unread' | 'queued' | 'sent';

function getNotificationCategory(type: NotificationType): Exclude<CategoryFilter, 'all'> {
  if (
    type === 'saving_placed_manager' ||
    type === 'saving_accepted' ||
    type === 'saving_rejected' ||
    type === 'monthly_saving_reminder' ||
    type === 'monthly_payment_order_issued'
  ) {
    return 'savings';
  }
  if (type === 'qard_hasan_vote_requested' || type === 'decision_vote_requested') {
    return 'voting';
  }
  if (type === 'meeting_scheduled') {
    return 'meetings';
  }
  if (
    type === 'qard_hasan_shura_review_requested' ||
    type === 'qard_hasan_shura_declined' ||
    type === 'qard_hasan_shura_all_signed' ||
    type === 'qard_hasan_accounts_handover' ||
    type === 'qard_hasan_accounts_decision_needed' ||
    type === 'qard_hasan_deferred_next_month' ||
    type === 'qard_hasan_disbursed_active' ||
    type === 'qard_hasan_approved_confirmation' ||
    type === 'qard_hasan_rejected_notice' ||
    type === 'qard_hasan_repayment_notice' ||
    type === 'qard_hasan_repayment_rejected' ||
    type === 'p2p_payment_assigned' ||
    type === 'p2p_assignment_reassignment_needed' ||
    type === 'p2p_assignment_payment_details' ||
    type === 'p2p_transfer_ack_requested' ||
    type === 'p2p_transfer_acknowledged' ||
    type === 'p2p_transfer_disputed'
  ) {
    return 'qardHasans';
  }
  return 'community_profile';
}

function getCategoryVisual(type: NotificationType, isUnread: boolean, isPriorityAlert: boolean) {
  if (isUnread && isPriorityAlert) {
    return {
      Icon: type === 'meeting_scheduled' ? CalendarClock : BellRing,
      tileClass:
        'bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 border-red-200/80 dark:border-red-900/70',
      labelClass: 'text-red-600 dark:text-red-400',
    };
  }
  if (type.startsWith('p2p_')) {
    return {
      Icon: ArrowLeftRight,
      tileClass:
        'bg-sky-50 dark:bg-sky-950/45 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-900/60',
      labelClass: 'text-sky-700 dark:text-sky-400',
    };
  }
  const cat = getNotificationCategory(type);
  switch (cat) {
    case 'savings':
      return {
        Icon: Wallet,
        tileClass:
          'bg-emerald-50 dark:bg-emerald-950/45 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-900/60',
        labelClass: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'qardHasans':
      return {
        Icon: HandCoins,
        tileClass:
          'bg-teal-50 dark:bg-teal-950/45 text-teal-700 dark:text-teal-300 border-teal-200/80 dark:border-teal-900/60',
        labelClass: 'text-teal-700 dark:text-teal-400',
      };
    case 'voting':
      return {
        Icon: Vote,
        tileClass:
          'bg-amber-50 dark:bg-amber-950/45 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-900/60',
        labelClass: 'text-amber-700 dark:text-amber-400',
      };
    case 'meetings':
      return {
        Icon: CalendarClock,
        tileClass:
          'bg-teal-50 dark:bg-teal-950/45 text-teal-700 dark:text-teal-300 border-teal-200/80 dark:border-teal-900/60',
        labelClass: 'text-teal-700 dark:text-teal-400',
      };
    default:
      return {
        Icon:
          type === 'signup_pending_admin' ||
          type === 'signup_approved' ||
          type === 'profile_update_requested' ||
          type === 'profile_update_reviewed'
            ? UserCheck
            : Bell,
        tileClass:
          'bg-slate-100 dark:bg-slate-800/75 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700/70',
        labelClass: 'text-slate-600 dark:text-slate-400',
      };
  }
}

const DEFAULT_PREFS: NotificationPreferences = {
  inAppAlerts: true,
  soundEnabled: false,
  emailBallots: true,
  emailRepayments: true,
  pushAlerts: true,
};

export function NotificationsView({
  user,
  isCommitteeStaff = false,
  isAccountsMember,
  isShuraMember,
  isBankHolderMember,
  isSmsReceiver = false,
  workspace,
  meetings = [],
  connectingGoogle,
  onConnectGoogle,
  onDisconnectGoogle,
  onNavigate,
  onOpenManagerDeskTab,
  onRefresh,
}: NotificationsViewProps) {
  const locale = useLocale() as AppLocale;
  const tNotif = useTranslations('Notifications');
  const t = useTranslations('Notifications.view');
  const { setUser, switchSessionRole } = useCoopSession();
  const toast = useToast();
  const roleAccess = useMemo(
    () =>
      resolveDashboardRoleAccess(user, {
        isAccountsMember: isAccountsMember ?? isCommitteeStaff,
        isShuraMember: isShuraMember ?? isCommitteeStaff,
        isBankHolderMember,
        isSmsReceiver,
        availableSessionRoles: user.availableSessionRoles,
      }),
    [user, isAccountsMember, isShuraMember, isBankHolderMember, isCommitteeStaff, isSmsReceiver]
  );
  const availableRoles = roleAccess.availableSessionRoles;
  const isMultiRoleUser = availableRoles.length > 1;
  const isStaff = roleAccess.isStaff;

  const getTypeLabel = useCallback(
    (type: NotificationType) => {
      const key = `types.${type}`;
      return tNotif.has(key) ? tNotif(key) : TYPE_LABELS[type] || type;
    },
    [tNotif]
  );

  const [notifications, setNotifications] = useState<EmailNotification[]>([]);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [roleScope, setRoleScope] = useState<NotificationRoleScope>(roleAccess.activeSessionRole);
  const [filterType, setFilterType] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [generatingReminders, setGeneratingReminders] = useState(false);
  const [sendingGmail, setSendingGmail] = useState(false);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [rsvpModalMeetingId, setRsvpModalMeetingId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [prefs, setPrefs] = useState<NotificationPreferences>(
    user.notificationPreferences || DEFAULT_PREFS
  );
  const [pushStatus, setPushStatus] = useState<PushNotificationStatusResponse | null>(null);
  const [pushCaps, setPushCaps] = useState<PushClientCapabilities>(() =>
    getPushClientCapabilities()
  );
  const [pushBusy, setPushBusy] = useState(false);
  const [pushTestBusy, setPushTestBusy] = useState(false);
  const [modal, setModal] = useState<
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
        tone: 'emerald' | 'amber' | 'red' | 'slate';
        title: string;
        description: string;
        details?: ActionModalDetailItem[];
      }
    | null
  >(null);
  const [modalBusy, setModalBusy] = useState(false);

  // Refresh imminent meeting surface state once a minute
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (user.notificationPreferences) {
      setPrefs(user.notificationPreferences);
    }
  }, [user.notificationPreferences]);

  useEffect(() => {
    setRoleScope(roleAccess.activeSessionRole);
  }, [roleAccess.activeSessionRole]);

  const effectiveRoleScope: NotificationRoleScope = useMemo(() => {
    if (!isMultiRoleUser) return roleAccess.activeSessionRole;
    if (roleScope === 'all_my_roles') return 'all_my_roles';
    return availableRoles.includes(roleScope) ? roleScope : roleAccess.activeSessionRole;
  }, [isMultiRoleUser, roleScope, availableRoles, roleAccess.activeSessionRole]);

  const runWithNotificationRole = useCallback(
    async (targetRole: SessionRole | null, action: () => void) => {
      if (
        targetRole &&
        isMultiRoleUser &&
        availableRoles.includes(targetRole) &&
        targetRole !== roleAccess.activeSessionRole
      ) {
        try {
          await switchSessionRole(targetRole);
          toast.info(
            t('roleSwitchedForAction', { role: translateRoleLabel(targetRole, locale) })
          );
        } catch {
          // Proceed with current session role if switching fails
        }
      }
      action();
    },
    [isMultiRoleUser, availableRoles, roleAccess.activeSessionRole, switchSessionRole, toast, t, locale]
  );

  const queryClient = useQueryClient();
  const { data: p2pAssignmentsData } = useQuery({
    queryKey: queryKeys.dashboard.p2pAssignments(),
    queryFn: () => api.getP2pAssignments(),
    staleTime: 30_000,
  });
  const p2pAssignments = p2pAssignmentsData?.assignments || [];
  const p2pAssignmentById = useMemo(() => {
    const map = new Map<string, P2pPaymentAssignment>();
    for (const a of p2pAssignments) {
      map.set(a.id, a);
    }
    return map;
  }, [p2pAssignments]);
  const overviewCurrency =
    queryClient.getQueryData<DashboardOverview>(queryKeys.dashboard.overview())?.config.currency ||
    'BDT';
  const tRef = useRef(t);
  tRef.current = t;

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.getNotifications();
      setNotifications(res.notifications);
    } catch (err) {
      const message = err instanceof Error ? err.message : tRef.current('loadFailedDesc');
      setLoadError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPushStatus = useCallback(async () => {
    setPushCaps(getPushClientCapabilities());
    try {
      const status = await api.getPushStatus();
      setPushStatus(status);
    } catch {
      // ignore push diagnostics load errors silently
    }
  }, []);

  useEffect(() => {
    void loadNotifications();
    void loadPushStatus();
    const handleReadSync = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readByRecipient: true } : n))
      );
    };
    window.addEventListener('amanah:notification-read', handleReadSync);
    return () => {
      window.removeEventListener('amanah:notification-read', handleReadSync);
    };
  }, [loadNotifications, loadPushStatus]);

  function handleGenerateReminders() {
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('triggerRemindersTitle'),
      description: t('triggerRemindersDesc'),
      confirmLabel: t('generateRemindersBtn'),
      run: async () => {
        setGeneratingReminders(true);
        try {
          const res = await api.sendReminders();
          setNotifications(res.notifications);
          setModal(null);
          await onRefresh();
          toast.success(
            t('remindersGeneratedTitle'),
            t('remindersGeneratedDesc', { count: res.createdCount })
          );
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('remindersFailedTitle'),
            description: err instanceof Error ? err.message : t('remindersFailedDesc'),
          });
        } finally {
          setGeneratingReminders(false);
        }
      },
    });
  }

  async function handleMarkRead(id: string) {
    let wasUnreadInView = false;
    let wasUnreadForUser = false;
    setNotifications((prev) =>
      prev.map((n) => {
        if (n.id !== id) return n;
        if (!n.readByRecipient) {
          wasUnreadInView = true;
          if (isNotificationForUser(n, user, isCommitteeStaff)) {
            wasUnreadForUser = true;
          }
        }
        return { ...n, readByRecipient: true };
      })
    );
    queryClient.setQueryData<{ notifications: EmailNotification[] }>(
      queryKeys.dashboard.notifications(),
      (prev) => {
        if (!prev) return prev;
        return {
          notifications: prev.notifications.map((n) => {
            if (n.id !== id) return n;
            if (!n.readByRecipient && isNotificationForUser(n, user, isCommitteeStaff)) {
              wasUnreadForUser = true;
            }
            return { ...n, readByRecipient: true };
          }),
        };
      }
    );
    if (wasUnreadForUser) {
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
    try {
      await api.markNotificationRead(id);
    } catch {
      if (wasUnreadInView) {
        setNotifications((prev) =>
          prev.map((n) => (n.id === id ? { ...n, readByRecipient: false } : n))
        );
        void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.notifications() });
        void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.overview() });
      }
    }
  }

  async function handleMarkGroupRead(ids: string[]) {
    if (ids.length === 0) return;
    await Promise.allSettled(ids.map((id) => handleMarkRead(id)));
  }

  async function handleTogglePreference(key: keyof NotificationPreferences) {
    const currentVal = key === 'pushAlerts' ? prefs.pushAlerts !== false : Boolean(prefs[key]);
    const nextVal = !currentVal;
    const next = { ...prefs, [key]: nextVal };
    setPrefs(next);
    setSavingPrefs(true);
    try {
      const res = await api.updatePreferences({ [key]: nextVal });
      setUser(res.user);
      setPrefs(res.user.notificationPreferences || next);
      if (key === 'pushAlerts') {
        if (nextVal) {
          await handleEnablePushAlerts(true);
        } else {
          await unregisterFcmPushSubscription(pushStatus?.firebaseConfig);
          await loadPushStatus();
        }
      }
    } catch (err) {
      setPrefs(prefs);
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('prefUpdateFailedTitle'),
        description: err instanceof Error ? err.message : t('prefUpdateFailedDesc'),
      });
    } finally {
      setSavingPrefs(false);
    }
  }

  async function handleEnablePushAlerts(skipPrefSave = false) {
    setPushBusy(true);
    try {
      if (!skipPrefSave && prefs.pushAlerts === false) {
        const prefRes = await api.updatePreferences({ pushAlerts: true });
        setUser(prefRes.user);
        setPrefs(prefRes.user.notificationPreferences || { ...prefs, pushAlerts: true });
      }
      const result = await syncFcmPushSubscription({ requestPermission: true });
      setPushCaps(getPushClientCapabilities());
      await loadPushStatus();
      if (result.ok) {
        toast.success(
          t('push.enabledTitle'),
          result.status?.configuredServer
            ? t('push.enabledDesc')
            : t('push.enabledClientPendingServerDesc')
        );
      } else {
        setModal({
          mode: 'notice',
          tone: result.reason === 'permission_denied' ? 'red' : 'amber',
          title: t('push.setupNoticeTitle'),
          description:
            result.reason === 'ios_install_required'
              ? t('push.iosInstallRequired')
              : result.reason === 'permission_denied'
                ? t('push.permissionDenied')
                : result.reason === 'not_configured_client'
                  ? t('push.vapidMissing')
                  : result.message || t('push.enableFailed'),
        });
      }
    } finally {
      setPushBusy(false);
    }
  }

  async function handleDisablePushOnDevice() {
    setPushBusy(true);
    try {
      await unregisterFcmPushSubscription(pushStatus?.firebaseConfig);
      await loadPushStatus();
      toast.info(t('push.deviceRemovedTitle'), t('push.deviceRemovedDesc'));
    } finally {
      setPushBusy(false);
    }
  }

  async function handleSendTestPush() {
    setPushTestBusy(true);
    try {
      const res = await api.sendTestPushNotification();
      await loadPushStatus();
      if (res.ok) {
        toast.success(
          t('push.testSuccessTitle'),
          t('push.testSuccessDesc', { count: res.deliveredCount })
        );
      } else {
        setModal({
          mode: 'notice',
          tone: res.configuredServer ? 'red' : 'amber',
          title: t('push.testFailedTitle'),
          description: res.reason || t('push.testFailedDesc'),
        });
      }
    } catch (err) {
      setModal({
        mode: 'notice',
        tone: 'red',
        title: t('push.testFailedTitle'),
        description: err instanceof Error ? err.message : t('push.testFailedDesc'),
      });
    } finally {
      setPushTestBusy(false);
    }
  }

  function requestGmailSend(ids?: string[]) {
    const targets = ids
      ? notifications.filter((n) => ids.includes(n.id))
      : notifications.filter((n) => n.deliveryStatus === 'queued').slice(0, 15);

    const previewDetails: ActionModalDetailItem[] = [
      { label: t('senderAccount'), value: workspace.email || t('connectedGoogleWorkspace') },
      { label: t('queuedRecipients'), value: t('emailsCount', { count: targets.length }) },
      ...targets.slice(0, 4).map((item) => ({
        label: item.recipientEmail,
        value: item.subject.slice(0, 48),
      })),
    ];

    setModal({
      mode: 'confirm',
      tone: 'amber',
      title: t('sendGmailTitle'),
      description: t('sendGmailDesc', { count: targets.length }),
      details: previewDetails,
      confirmLabel: t('confirmSendEmails'),
      run: async () => {
        const token = getWorkspaceToken();
        if (!token) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('googleAuthRequiredTitle'),
            description: t('googleAuthRequiredDesc'),
          });
          return;
        }
        setSendingGmail(true);
        try {
          const res = await api.sendViaGmail(token, ids);
          setNotifications(res.notifications);
          setModal(null);
          await onRefresh();
          if (res.failedCount > 0) {
            setModal({
              mode: 'notice',
              tone: res.sentCount === 0 ? 'red' : 'amber',
              title: t('gmailDispatchErrorsTitle'),
              description: t('gmailDispatchPartialDesc', {
                sent: res.sentCount,
                failed: res.failedCount,
                error: res.errors[0] || '',
              }),
            });
          } else {
            toast.success(
              t('emailsSentTitle'),
              t('gmailDispatchSuccessDesc', { sent: res.sentCount })
            );
          }
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('gmailDispatchFailedTitle'),
            description: err instanceof Error ? err.message : t('gmailDispatchFailedDesc'),
          });
        } finally {
          setSendingGmail(false);
        }
      },
    });
  }

  const roleScopedNotifications = useMemo(
    () =>
      filterNotificationsByRoleScope(
        notifications,
        effectiveRoleScope,
        user,
        availableRoles
      ),
    [notifications, effectiveRoleScope, user, availableRoles]
  );

  const roleUnreadCounts = useMemo(() => {
    const counts: Partial<Record<NotificationRoleScope, number>> = {};
    if (!isMultiRoleUser) return counts;
    for (const role of availableRoles) {
      const scoped = filterNotificationsByRoleScope(notifications, role, user, availableRoles);
      const roleIsStaff = role !== 'member';
      counts[role] = groupNotificationsForView(scoped, user, roleIsStaff).filter(
        (g) => g.isUnread
      ).length;
    }
    const allScoped = filterNotificationsByRoleScope(
      notifications,
      'all_my_roles',
      user,
      availableRoles
    );
    counts.all_my_roles = groupNotificationsForView(
      allScoped,
      user,
      availableRoles.some((r) => r !== 'member')
    ).filter((g) => g.isUnread).length;
    return counts;
  }, [notifications, user, availableRoles, isMultiRoleUser]);

  const queuedItems = useMemo(
    () => roleScopedNotifications.filter((n) => n.deliveryStatus === 'queued'),
    [roleScopedNotifications]
  );

  const groupedNotifications = useMemo(
    () =>
      groupNotificationsForView(
        roleScopedNotifications,
        user,
        effectiveRoleScope === 'all_my_roles'
          ? isCommitteeStaff || availableRoles.some((r) => r !== 'member')
          : effectiveRoleScope !== 'member'
      ),
    [roleScopedNotifications, user, effectiveRoleScope, isCommitteeStaff, availableRoles]
  );

  const unreadViewerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const g of groupedNotifications) {
      for (const id of g.viewerUnreadIds) ids.add(id);
    }
    return Array.from(ids);
  }, [groupedNotifications]);

  const unreadGroupsCount = useMemo(
    () => groupedNotifications.filter((g) => g.isUnread).length,
    [groupedNotifications]
  );
  const queuedGroupsCount = useMemo(
    () => groupedNotifications.filter((g) => g.queuedIds.length > 0).length,
    [groupedNotifications]
  );
  const sentGroupsCount = useMemo(
    () => groupedNotifications.filter((g) => g.sentItems.length > 0).length,
    [groupedNotifications]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleGroups = useMemo(
    () =>
      groupedNotifications.filter((g) => {
        if (filterType === 'unread' && !g.isUnread) return false;
        if (filterType === 'queued' && g.queuedIds.length === 0) return false;
        if (filterType === 'sent' && g.sentItems.length === 0) return false;
        if (categoryFilter !== 'all' && getNotificationCategory(g.type) !== categoryFilter) {
          return false;
        }
        if (normalizedQuery) {
          const hay = [
            g.title,
            g.body,
            getTypeLabel(g.type),
            g.primary.recipientName,
            g.primary.recipientEmail,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(normalizedQuery)) return false;
        }
        return true;
      }),
    [groupedNotifications, filterType, categoryFilter, normalizedQuery, getTypeLabel]
  );

  const unreadVisibleGroups = useMemo(
    () => visibleGroups.filter((g) => g.isUnread),
    [visibleGroups]
  );
  const readVisibleGroups = useMemo(
    () => visibleGroups.filter((g) => !g.isUnread),
    [visibleGroups]
  );

  const upcomingMeetings = useMemo(
    () =>
      meetings
        .filter((m) => normalizeMeetingStatus(m.status) === 'scheduled')
        .sort(
          (a, b) =>
            getMeetingTimestampMs(a.scheduledFor) - getMeetingTimestampMs(b.scheduledFor)
        ),
    [meetings]
  );

  const filteredUpcomingMeetings = useMemo(() => {
    if (categoryFilter !== 'all' && categoryFilter !== 'meetings') return [];
    if (!normalizedQuery) return upcomingMeetings;
    return upcomingMeetings.filter((m) => {
      const hay = [m.title, m.agenda, m.createdByName, m.platform, m.locationOrLink]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [upcomingMeetings, categoryFilter, normalizedQuery]);

  const handleOpenMeetingCard = useCallback(
    (meeting: CoopMeeting) => {
      const idsToMark = new Set<string>();
      for (const n of notifications) {
        if (
          !n.readByRecipient &&
          n.type === 'meeting_scheduled' &&
          n.relatedId === meeting.id &&
          isNotificationForUser(n, user, isCommitteeStaff)
        ) {
          idsToMark.add(n.id);
        }
      }
      for (const g of groupedNotifications) {
        if (g.type === 'meeting_scheduled' && g.primary.relatedId === meeting.id) {
          for (const id of g.viewerUnreadIds) idsToMark.add(id);
        }
      }
      if (idsToMark.size > 0) {
        void handleMarkGroupRead(Array.from(idsToMark));
      }
      onNavigate?.('meetings');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notifications, groupedNotifications, user, isCommitteeStaff, onNavigate]
  );

  async function handleMarkAllRead() {
    if (unreadViewerIds.length === 0 || markingAllRead) return;
    setMarkingAllRead(true);
    try {
      await handleMarkGroupRead(unreadViewerIds);
      toast.success(
        t('markAllReadSuccessTitle'),
        t('markAllReadSuccessDesc', { count: unreadViewerIds.length })
      );
    } finally {
      setMarkingAllRead(false);
    }
  }

  const hasActiveFilters =
    filterType !== 'all' || categoryFilter !== 'all' || normalizedQuery.length > 0;

  function clearFilters() {
    setFilterType('all');
    setCategoryFilter('all');
    setSearchQuery('');
  }

  const pushReady = pushCaps.permission === 'granted' && (pushStatus?.devicesCount || 0) > 0;

  const shouldSplitUnreadSections =
    filterType === 'all' &&
    !normalizedQuery &&
    unreadVisibleGroups.length > 0 &&
    readVisibleGroups.length > 0;

  const activeDesktopGroup = useMemo(
    () =>
      visibleGroups.find((g) => g.id === selectedGroupId) ??
      visibleGroups[0] ??
      null,
    [visibleGroups, selectedGroupId]
  );

  const renderRoleBadge = (item: EmailNotification) => {
    if (!isMultiRoleUser || effectiveRoleScope !== 'all_my_roles') return null;
    const targetRole = resolvePrimaryNotificationRoleForUser(
      item,
      user,
      availableRoles,
      roleAccess.activeSessionRole
    );
    if (!targetRole) return null;
    return (
      <>
        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
          ·
        </span>
        <span className="font-medium text-teal-700 dark:text-teal-400">
          {translateRoleLabel(targetRole, locale)}
        </span>
      </>
    );
  };

  const renderActionButtons = (
    group: NotificationGroup,
    layout: 'inline' | 'pane' = 'inline'
  ) => {
    const item = group.primary;
    const canOpenMeeting = group.type === 'meeting_scheduled' && Boolean(onNavigate);
    const subjLower = group.title.toLowerCase();
    const targetRoleForAction: SessionRole =
      (effectiveRoleScope !== 'all_my_roles'
        ? effectiveRoleScope
        : resolvePrimaryNotificationRoleForUser(
            item,
            user,
            availableRoles,
            roleAccess.activeSessionRole
          )) || roleAccess.activeSessionRole;
    const actionRoleAccess = resolveRoleAccessForSessionRole(targetRoleForAction, {
      isSmsReceiver,
      availableSessionRoles: availableRoles,
    });
    const actionCanDeskQard = canAccessCommitteeDeskTab('qard-hasan', actionRoleAccess);
    const actionCanDeskSavings = canAccessCommitteeDeskTab(
      'savings',
      actionRoleAccess
    );
    const actionCanAccessMemberQard = canAccessDashboardSection(
      'qard-hasan',
      actionRoleAccess
    );
    const actionCanAccessVoting = canAccessDashboardSection('voting', actionRoleAccess);
    const deskLabel = getDeskLabel(
      actionRoleAccess.baseRole,
      locale,
      actionRoleAccess.activeSessionRole
    );

    const primaryCta = (() => {
      if (canOpenMeeting) {
        return (
          <button
            type="button"
            onClick={() => {
              if (group.viewerUnreadIds.length > 0) {
                void handleMarkGroupRead(group.viewerUnreadIds);
              }
              void runWithNotificationRole(targetRoleForAction, () =>
                onNavigate?.('meetings')
              );
            }}
            className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60"
          >
            <span>{t('openMeetings')}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        );
      }
      if (
        actionCanDeskQard &&
        group.type === 'qard_hasan_vote_requested' &&
        (subjLower.includes('initiate vote') || subjLower.includes('ready to initiate')) &&
        onOpenManagerDeskTab
      ) {
        return (
          <button
            type="button"
            onClick={() => {
              if (group.viewerUnreadIds.length > 0) {
                void handleMarkGroupRead(group.viewerUnreadIds);
              }
              void runWithNotificationRole(targetRoleForAction, () =>
                onOpenManagerDeskTab('qard-hasan')
              );
            }}
            className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
          >
            <span>{t('reviewInDesk', { desk: deskLabel })}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        );
      }
      if (
        actionCanDeskSavings &&
        group.type === 'saving_placed_manager' &&
        onOpenManagerDeskTab
      ) {
        return (
          <button
            type="button"
            onClick={() => {
              if (group.viewerUnreadIds.length > 0) {
                void handleMarkGroupRead(group.viewerUnreadIds);
              }
              void runWithNotificationRole(targetRoleForAction, () =>
                onOpenManagerDeskTab('savings')
              );
            }}
            className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
          >
            <span>{t('openDesk', { desk: deskLabel })}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        );
      }
      if (
        (group.type === 'qard_hasan_vote_requested' || group.type === 'decision_vote_requested') &&
        actionCanAccessVoting &&
        onNavigate
      ) {
        return (
          <button
            type="button"
            onClick={() => {
              if (group.viewerUnreadIds.length > 0) {
                void handleMarkGroupRead(group.viewerUnreadIds);
              }
              void runWithNotificationRole(targetRoleForAction, () => onNavigate('voting'));
            }}
            className="px-4 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50"
          >
            <span>{t('openVoting')}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        );
      }
      if (
        group.type === 'p2p_assignment_reassignment_needed' &&
        canAccessCommitteeDeskTab('p2p-routing', actionRoleAccess) &&
        onOpenManagerDeskTab
      ) {
        return (
          <button
            type="button"
            onClick={() => {
              if (group.viewerUnreadIds.length > 0) {
                void handleMarkGroupRead(group.viewerUnreadIds);
              }
              void runWithNotificationRole(targetRoleForAction, () =>
                onOpenManagerDeskTab('p2p-routing')
              );
            }}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60"
          >
            <span>{tNotif('p2pResponse.assignAnotherBtn')}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        );
      }
      if (
        (group.type === 'qard_hasan_shura_review_requested' ||
          group.type === 'qard_hasan_shura_declined' ||
          group.type === 'qard_hasan_shura_all_signed' ||
          group.type === 'qard_hasan_accounts_handover' ||
          group.type === 'qard_hasan_disbursed_active' ||
          group.type === 'qard_hasan_approved_confirmation' ||
          group.type === 'qard_hasan_rejected_notice' ||
          group.type === 'qard_hasan_repayment_notice' ||
          group.type === 'qard_hasan_repayment_rejected' ||
          group.type === 'p2p_assignment_payment_details') &&
        actionCanAccessMemberQard &&
        onNavigate
      ) {
        return (
          <button
            type="button"
            onClick={() => {
              if (group.viewerUnreadIds.length > 0) {
                void handleMarkGroupRead(group.viewerUnreadIds);
              }
              void runWithNotificationRole(targetRoleForAction, () =>
                onNavigate('qard-hasan')
              );
            }}
            className="px-4 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
          >
            <span>{t('openQardHasan')}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        );
      }
      return null;
    })();

    return (
      <div
        className={
          layout === 'pane'
            ? 'flex flex-wrap items-center gap-2.5'
            : 'flex flex-wrap items-center gap-2 w-full shrink-0 [&>button]:flex-1 sm:[&>button]:flex-none [&>button]:justify-center [&>button]:min-h-[44px] sm:[&>button]:min-h-0'
        }
      >
        {primaryCta}
        {group.viewerUnreadIds.length > 0 && (
          <button
            type="button"
            onClick={() => void handleMarkGroupRead(group.viewerUnreadIds)}
            className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#082B39] inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
          >
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('markRead')}</span>
          </button>
        )}
        {isStaff && group.queuedIds.length > 0 && workspace.connected && (
          <button
            type="button"
            onClick={() => requestGmailSend(group.queuedIds.slice(0, 15))}
            className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {group.queuedIds.length > 1
                ? t('sendGmailBatch', {
                    count: Math.min(group.queuedIds.length, 15),
                  })
                : t('sendGmail')}
            </span>
          </button>
        )}
      </div>
    );
  };

  const renderSupplementalPanels = (group: NotificationGroup, isDesktopPane = false) => {
    const item = group.primary;
    const matchedAssignment = item.relatedId
      ? p2pAssignmentById.get(item.relatedId)
      : undefined;

    const p2pPanel = (() => {
      if (
        group.type === 'p2p_payment_assigned' &&
        matchedAssignment &&
        matchedAssignment.payerUserId === user.id
      ) {
        const pendingSiblings = matchedAssignment.batchGroupId
          ? p2pAssignments.filter(
              (a) =>
                a.batchGroupId === matchedAssignment.batchGroupId &&
                a.payerUserId === user.id &&
                a.status === 'assigned'
            )
          : [matchedAssignment];
        const siblingTotal = pendingSiblings.reduce(
          (sum, a) => sum + (a.assignedAmount || 0),
          0
        );
        return (
          <P2pAssignmentResponsePanel
            assignment={matchedAssignment}
            currency={overviewCurrency}
            batchSiblingCount={pendingSiblings.length}
            batchTotalAmount={siblingTotal}
            onSubmitted={async () => {
              await loadNotifications();
              await onRefresh();
            }}
          />
        );
      }
      if (
        group.type === 'p2p_assignment_payment_details' &&
        matchedAssignment?.assigneePaymentDetails
      ) {
        const d = matchedAssignment.assigneePaymentDetails;
        return (
          <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-800/60 bg-emerald-50/55 dark:bg-emerald-950/25 p-3.5 space-y-2 text-xs">
            <div className="font-semibold text-emerald-800 dark:text-emerald-300 tabular-nums">
              {tNotif('p2pResponse.sharedDetailsTitle')} ·{' '}
              {formatMoney(matchedAssignment.assignedAmount, overviewCurrency)}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-slate-700 dark:text-slate-200">
              <div>
                <span className="text-slate-500 dark:text-slate-400">
                  {tNotif('p2pResponse.channelShort')}:{' '}
                </span>
                <span className="font-medium uppercase">{d.channel}</span> ·{' '}
                <span className="font-medium">{d.providerName}</span>
              </div>
              <div className="font-mono tabular-nums">
                <span className="text-slate-500 dark:text-slate-400 font-sans">
                  {tNotif('p2pResponse.accountShort')}:{' '}
                </span>
                {d.senderAccount}
              </div>
              {d.referenceId && (
                <div className="font-mono tabular-nums">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">
                    {tNotif('p2pResponse.refShort')}:{' '}
                  </span>
                  {d.referenceId}
                </div>
              )}
              {d.plannedDate && (
                <div className="font-mono tabular-nums">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">
                    {tNotif('p2pResponse.plannedDateShort')}:{' '}
                  </span>
                  {d.plannedDate}
                </div>
              )}
              {d.note && (
                <div className="sm:col-span-2 text-slate-600 dark:text-slate-300">{d.note}</div>
              )}
            </div>
          </div>
        );
      }
      return null;
    })();

    const recipientsBlock =
      group.isBroadcast && isStaff ? (
        <div className="pt-2 space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
            {t('recipientsBreakdown', { count: group.items.length })}
          </div>
          <div
            className={`border border-slate-200/75 dark:border-[#163948] rounded-xl bg-white/80 dark:bg-[#001E2B]/70 divide-y divide-slate-100 dark:divide-[#163948]/70 overflow-y-auto scrollbar-subtle ${
              isDesktopPane ? 'max-h-56' : 'max-h-44'
            }`}
          >
            {group.items.map((rec) => (
              <div
                key={rec.id}
                className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs min-w-0"
              >
                <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                  {rec.recipientName || rec.recipientEmail}
                </span>
                <span className="font-mono tabular-nums shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
                  <span
                    className={
                      rec.deliveryStatus === 'sent_via_gmail'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }
                  >
                    {rec.deliveryStatus === 'sent_via_gmail'
                      ? t('statusSent')
                      : t('statusQueued')}
                  </span>
                  {' · '}
                  {rec.readByRecipient ? t('statusRead') : t('statusUnread')}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null;

    if (!p2pPanel && !recipientsBlock) return null;
    return (
      <div className="space-y-3">
        {p2pPanel}
        {recipientsBlock}
      </div>
    );
  };

  /* Mobile inline accordion row (< lg) */
  const renderMobileNotificationRow = (group: NotificationGroup) => {
    const item = group.primary;
    const isExpanded = Boolean(expandedIds[group.id]);
    const isUnread = group.isUnread;
    const isPriorityAlert = isMeetingOrNoticeBoardNotification(item);
    const visual = getCategoryVisual(group.type, isUnread, isPriorityAlert);
    const CategoryIcon = visual.Icon;

    const rowBgClass =
      isUnread && isPriorityAlert
        ? 'bg-red-50/40 dark:bg-red-950/15'
        : isUnread
          ? 'bg-emerald-50/35 dark:bg-emerald-950/15'
          : 'bg-transparent';

    return (
      <div key={group.id} className={`transition-colors ${rowBgClass}`}>
        <div
          role="button"
          tabIndex={0}
          onClick={() =>
            setExpandedIds((prev) => ({
              ...prev,
              [group.id]: !prev[group.id],
            }))
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setExpandedIds((prev) => ({
                ...prev,
                [group.id]: !prev[group.id],
              }));
            }
          }}
          aria-expanded={isExpanded}
          className={`group/notif w-full px-3.5 py-3.5 sm:px-5 sm:py-4 flex items-start gap-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/50 ${
            isPriorityAlert && isUnread
              ? 'hover:bg-red-50/75 dark:hover:bg-red-950/25'
              : 'hover:bg-slate-50/90 dark:hover:bg-[#082B39]/60'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${visual.tileClass}`}
            aria-hidden="true"
          >
            <CategoryIcon className="w-4 h-4" />
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {isUnread && isPriorityAlert && (
                  <NotificationBlinkMarker
                    variant="red"
                    size="sm"
                    label="Unread meeting or notice board notification"
                  />
                )}
                <h3
                  className={`text-sm leading-snug truncate sm:whitespace-normal ${
                    isUnread
                      ? 'font-semibold text-slate-900 dark:text-white'
                      : 'font-medium text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {group.title}
                </h3>
              </div>

              <ChevronDown
                aria-hidden="true"
                className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                  isExpanded
                    ? 'rotate-180 text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              />
            </div>

            {!isExpanded && group.body && (
              <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                {group.body}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
              <span className={`font-medium ${visual.labelClass}`}>
                {getTypeLabel(group.type)}
              </span>
              {isUnread && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    ·
                  </span>
                  <span
                    className={`font-semibold ${
                      isPriorityAlert
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {tNotif('bell.newLabel')}
                  </span>
                </>
              )}
              {renderRoleBadge(item)}
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 min-w-0">
                {group.isBroadcast ? (
                  <>
                    <Users className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>{t('broadcastToCount', { count: group.items.length })}</span>
                  </>
                ) : (
                  <span className="truncate max-w-[220px]">
                    {item.recipientName || item.recipientEmail}
                  </span>
                )}
              </span>
              {group.queuedIds.length > 0 && isStaff && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    ·
                  </span>
                  <span className="font-medium text-amber-700 dark:text-amber-400">
                    {t('statusQueued')}
                  </span>
                </>
              )}
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                {formatDateTime(group.createdAt)}
              </span>
            </div>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {isExpanded && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="px-3.5 pb-4 pt-3 sm:px-5 sm:pb-5 space-y-3.5 border-t border-slate-100 dark:border-[#163948]/80">
                <p className="text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                  {group.body}
                </p>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {!group.isBroadcast && (
                    <>
                      <span className="break-all">
                        {t('toPrefix', { name: item.recipientName, email: item.recipientEmail })}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                        ·
                      </span>
                    </>
                  )}
                  <span>
                    {t('deliveryPrefix')}{' '}
                    {group.isBroadcast
                      ? t('broadcastDeliverySummary', {
                          sent: group.sentItems.length,
                          queued: group.queuedIds.length,
                          read: group.readCount,
                          total: group.items.length,
                        })
                      : item.deliveryStatus === 'sent_via_gmail'
                        ? t('sentViaGmailAt', { date: formatDateTime(item.sentAt) })
                        : t('queuedOutbox')}
                  </span>
                </div>

                {renderSupplementalPanels(group, false)}
                {renderActionButtons(group, 'inline')}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  };

  /* Desktop master-list row (lg+) */
  const renderDesktopListRow = (group: NotificationGroup) => {
    const item = group.primary;
    const isSelected = activeDesktopGroup?.id === group.id;
    const isUnread = group.isUnread;
    const isPriorityAlert = isMeetingOrNoticeBoardNotification(item);
    const visual = getCategoryVisual(group.type, isUnread, isPriorityAlert);
    const CategoryIcon = visual.Icon;

    const rowStateClass = isSelected
      ? 'bg-emerald-50/85 dark:bg-[#082B39]'
      : isUnread && isPriorityAlert
        ? 'bg-red-50/35 dark:bg-red-950/15 hover:bg-red-50/70 dark:hover:bg-red-950/25'
        : isUnread
          ? 'bg-emerald-50/25 dark:bg-emerald-950/10 hover:bg-slate-50/90 dark:hover:bg-[#04232E]'
          : 'bg-transparent hover:bg-slate-50/90 dark:hover:bg-[#04232E]';

    return (
      <div
        key={group.id}
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        onClick={() => setSelectedGroupId(group.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setSelectedGroupId(group.id);
          }
        }}
        className={`group/row w-full px-4 py-3.5 flex items-start gap-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/50 ${rowStateClass}`}
      >
        <div
          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${visual.tileClass}`}
          aria-hidden="true"
        >
          <CategoryIcon className="w-4 h-4" />
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {isUnread &&
                (isPriorityAlert ? (
                  <NotificationBlinkMarker
                    variant="red"
                    size="sm"
                    label="Unread meeting or notice board notification"
                  />
                ) : (
                  <span
                    className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-[#00ED64] shrink-0"
                    aria-hidden="true"
                  />
                ))}
              <h3
                className={`text-[13px] leading-snug line-clamp-1 ${
                  isUnread
                    ? 'font-semibold text-slate-900 dark:text-white'
                    : isSelected
                      ? 'font-semibold text-slate-900 dark:text-slate-100'
                      : 'font-medium text-slate-700 dark:text-slate-300'
                }`}
              >
                {group.title}
              </h3>
            </div>

            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 mt-0.5">
              {formatDateTime(group.createdAt)}
            </span>
          </div>

          {group.body && (
            <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
              {group.body}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-x-1.5 text-[11px] min-w-0 truncate">
              <span className={`font-medium truncate ${visual.labelClass}`}>
                {getTypeLabel(group.type)}
              </span>
              {group.isBroadcast && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    ·
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 shrink-0 tabular-nums">
                    <Users className="w-3 h-3" aria-hidden="true" />
                    {group.items.length}
                  </span>
                </>
              )}
              {group.queuedIds.length > 0 && isStaff && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    ·
                  </span>
                  <span className="font-medium text-amber-700 dark:text-amber-400 shrink-0">
                    {t('statusQueued')}
                  </span>
                </>
              )}
            </div>

            {group.viewerUnreadIds.length > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleMarkGroupRead(group.viewerUnreadIds);
                }}
                title={t('markRead')}
                aria-label={t('markRead')}
                className="opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 inline-flex items-center justify-center w-6 h-6 rounded-md text-slate-400 hover:text-emerald-700 dark:hover:text-[#00ED64] hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60 transition-all cursor-pointer shrink-0"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  /* Desktop right reading pane (lg+) */
  const renderDesktopReadingPane = () => {
    if (!activeDesktopGroup) {
      return (
        <div className="h-full flex flex-col items-center justify-center text-center p-10 space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-[#082B39] text-slate-400 dark:text-slate-500 flex items-center justify-center">
            <Inbox className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              {t('selectNotificationTitle')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
              {t('selectNotificationDesc')}
            </p>
          </div>
        </div>
      );
    }

    const group = activeDesktopGroup;
    const item = group.primary;
    const isUnread = group.isUnread;
    const isPriorityAlert = isMeetingOrNoticeBoardNotification(item);
    const visual = getCategoryVisual(group.type, isUnread, isPriorityAlert);
    const CategoryIcon = visual.Icon;

    return (
      <AnimatePresence mode="wait" initial={false}>
        <motion.article
          key={group.id}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
          className="flex flex-col h-full min-h-[480px]"
        >
          {/* Reading Content */}
          <div className="flex-1 p-6 xl:p-8 space-y-5 overflow-y-auto scrollbar-subtle">
            <div className="max-w-2xl xl:max-w-3xl space-y-5">
              {/* Reading Header */}
              <div className="flex items-start gap-4">
                <div
                  className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 mt-0.5 ${visual.tileClass}`}
                  aria-hidden="true"
                >
                  <CategoryIcon className="w-5 h-5" />
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className={`font-semibold ${visual.labelClass}`}>
                      {getTypeLabel(group.type)}
                    </span>
                    {isUnread && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span
                          className={`font-semibold ${
                            isPriorityAlert
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-emerald-700 dark:text-[#00ED64]'
                          }`}
                        >
                          {tNotif('bell.newLabel')}
                        </span>
                      </>
                    )}
                    {renderRoleBadge(item)}
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                      ·
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {formatDateTime(group.createdAt)}
                    </span>
                  </div>

                  <h3 className="font-display text-lg xl:text-[21px] font-bold tracking-tight text-slate-900 dark:text-white leading-snug">
                    {group.title}
                  </h3>
                </div>
              </div>

              {/* Quiet Recipient & Delivery Metadata Strip */}
              <div className="py-3 border-y border-slate-200/75 dark:border-[#163948] flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                <div className="inline-flex items-center gap-1.5 min-w-0">
                  {group.isBroadcast ? (
                    <>
                      <Users className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
                      <span className="font-medium tabular-nums">
                        {t('broadcastToCount', { count: group.items.length })}
                      </span>
                    </>
                  ) : (
                    <span className="break-all">
                      {t('toPrefix', {
                        name: item.recipientName,
                        email: item.recipientEmail,
                      })}
                    </span>
                  )}
                </div>

                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 hidden sm:inline">
                  ·
                </span>

                <div className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                  {t('deliveryPrefix')}{' '}
                  <span
                    className={
                      group.queuedIds.length > 0 && isStaff
                        ? 'text-amber-700 dark:text-amber-400 font-medium'
                        : 'text-emerald-700 dark:text-emerald-400 font-medium'
                    }
                  >
                    {group.isBroadcast
                      ? t('broadcastDeliverySummary', {
                          sent: group.sentItems.length,
                          queued: group.queuedIds.length,
                          read: group.readCount,
                          total: group.items.length,
                        })
                      : item.deliveryStatus === 'sent_via_gmail'
                        ? t('sentViaGmailAt', { date: formatDateTime(item.sentAt) })
                        : t('queuedOutbox')}
                  </span>
                </div>
              </div>

              {/* Message Body */}
              <div className="text-[14px] text-slate-700 dark:text-slate-200 leading-[1.75] whitespace-pre-line">
                {group.body}
              </div>

              {/* P2P / Broadcast Recipients */}
              {renderSupplementalPanels(group, true)}
            </div>
          </div>

          {/* Sticky Bottom Action Bar */}
          <div className="px-6 xl:px-8 py-4 border-t border-slate-200/75 dark:border-[#163948] bg-white/75 dark:bg-[#001E2B]/80 backdrop-blur-sm flex items-center justify-between gap-3">
            {renderActionButtons(group, 'pane')}
          </div>
        </motion.article>
      </AnimatePresence>
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="space-y-4 sm:space-y-5"
    >
      {/* Clean Executive Header */}
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-3 px-0.5">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-teal-700 dark:text-teal-400">
            <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('eyebrow')}</span>
          </div>
          <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
            {t('heading')}
          </h2>
          {/* Unboxed inline summary strip */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span
              className={
                unreadGroupsCount > 0
                  ? 'font-semibold text-emerald-700 dark:text-[#00ED64]'
                  : undefined
              }
            >
              {t('summaryUnread', { count: unreadGroupsCount })}
            </span>
            {upcomingMeetings.length > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                <span className="font-medium text-teal-700 dark:text-teal-400">
                  {t('summaryUpcoming', { count: upcomingMeetings.length })}
                </span>
              </>
            )}
            {isStaff && queuedGroupsCount > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                <span className="font-medium text-amber-700 dark:text-amber-400">
                  {t('summaryQueued', { count: queuedGroupsCount })}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Focused Header Utility Actions (staff manual Gmail tools live cleanly in the inbox footer) */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {unreadViewerIds.length > 0 && (
            <button
              type="button"
              disabled={markingAllRead}
              onClick={() => void handleMarkAllRead()}
              className="min-h-[40px] sm:h-9 px-3.5 rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#02232d] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-emerald-300 dark:hover:border-emerald-700 hover:bg-emerald-50/50 dark:hover:bg-[#082B39] disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
            >
              <CheckCheck
                className="w-3.5 h-3.5 text-emerald-600 dark:text-[#00ED64] shrink-0"
                aria-hidden="true"
              />
              <span>{t('markAllRead')}</span>
            </button>
          )}

          {pushCaps.supported && (
            <button
              type="button"
              disabled={pushBusy || pushTestBusy}
              onClick={() =>
                pushReady ? void handleSendTestPush() : void handleEnablePushAlerts(false)
              }
              className={`min-h-[40px] sm:h-9 px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 ${
                pushReady
                  ? 'border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/80 dark:bg-emerald-950/35 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/55'
                  : 'border-amber-300 dark:border-amber-800 bg-amber-50/85 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200 hover:bg-amber-100/85 dark:hover:bg-amber-950/55'
              }`}
            >
              <BellRing className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {pushBusy || pushTestBusy
                  ? t('push.working')
                  : pushReady
                    ? t('push.testPushBtn')
                    : t('push.enableBtn')}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowSettings((prev) => !prev)}
            aria-expanded={showSettings}
            aria-controls="notification-settings-panel"
            className={`min-h-[40px] sm:h-9 px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/50 ${
              showSettings
                ? 'border-teal-400 dark:border-teal-600 bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-200'
                : 'border-slate-200 dark:border-[#163948] bg-white dark:bg-[#02232d] text-slate-700 dark:text-slate-200 hover:border-teal-300 dark:hover:border-teal-700 hover:bg-teal-50/40 dark:hover:bg-[#082B39]'
            }`}
          >
            <SlidersHorizontal
              className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0"
              aria-hidden="true"
            />
            <span>{t('notificationSettings')}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-200 shrink-0 ${
                showSettings ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>
        </div>
      </header>

      {/* Collapsible Settings & Push Device Panel — 2-Column on Desktop */}
      <AnimatePresence initial={false}>
        {showSettings && (
          <motion.section
            id="notification-settings-panel"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="amanah-card-slate border rounded-2xl p-4 sm:p-6"
          >
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8">
              {/* Alert Preferences */}
              <div className="lg:col-span-6 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                    <Volume2 className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                    <span>{t('prefsHeading')}</span>
                  </div>
                  {savingPrefs && (
                    <span className="text-xs font-mono text-teal-600 dark:text-teal-400">
                      {t('saving')}
                    </span>
                  )}
                </div>

                <div className="divide-y divide-slate-100 dark:divide-[#163948] border-y border-slate-100 dark:border-[#163948]">
                  {(
                    [
                      { key: 'pushAlerts', label: t('prefPushAlerts') },
                      { key: 'inAppAlerts', label: t('prefInAppAlerts') },
                      { key: 'soundEnabled', label: t('prefSoundEnabled') },
                      { key: 'emailBallots', label: t('prefEmailBallots') },
                      { key: 'emailRepayments', label: t('prefEmailRepayments') },
                    ] as const
                  ).map((item) => (
                    <label
                      key={item.key}
                      className="min-h-[44px] flex items-center justify-between gap-3 py-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors"
                    >
                      <span className="font-medium">{item.label}</span>
                      <input
                        type="checkbox"
                        checked={
                          item.key === 'pushAlerts'
                            ? prefs.pushAlerts !== false
                            : Boolean(prefs[item.key])
                        }
                        onChange={() => void handleTogglePreference(item.key)}
                        className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 dark:bg-[#001E2B] text-emerald-600 focus:ring-emerald-600 shrink-0 cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Firebase Cloud Messaging Device & Push Controls */}
              <div className="lg:col-span-6 lg:border-l lg:border-slate-200/75 dark:lg:border-[#163948] lg:pl-8 flex flex-col justify-between gap-4">
                <div className="flex items-start gap-3 text-xs min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200/70 dark:border-teal-900/60 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{t('push.cardTitle')}</span>
                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono tabular-nums text-xs font-medium text-emerald-700 dark:text-[#00ED64]">
                        {t('push.devicesRegistered', { count: pushStatus?.devicesCount || 0 })}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-lg">
                      {pushCaps.isIosSafariNeedsInstall
                        ? t('push.iosInstallRequired')
                        : !pushCaps.supported
                          ? t('push.browserUnsupported')
                          : pushCaps.permission === 'denied'
                            ? t('push.permissionDenied')
                            : pushStatus && !pushStatus.configuredClient
                              ? t('push.vapidMissing')
                              : pushStatus && !pushStatus.configuredServer
                                ? t('push.serverCredsMissing')
                                : t('push.cardDesc')}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={pushBusy || !pushCaps.supported}
                    onClick={() => void handleEnablePushAlerts(false)}
                    className="min-h-[40px] sm:h-9 px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <BellRing className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{pushBusy ? t('push.working') : t('push.syncDeviceBtn')}</span>
                  </button>
                  {(pushStatus?.devicesCount || 0) > 0 && (
                    <>
                      <button
                        type="button"
                        disabled={pushTestBusy}
                        onClick={() => void handleSendTestPush()}
                        className="min-h-[40px] sm:h-9 px-3.5 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{pushTestBusy ? t('push.working') : t('push.testPushBtn')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={pushBusy}
                        onClick={() => void handleDisablePushOnDevice()}
                        className="min-h-[40px] sm:h-9 px-3.5 rounded-xl border border-slate-200 dark:border-[#163948] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#082B39] disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                      >
                        <BellOff className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('push.removeDeviceBtn')}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Upcoming Meetings — Full-width single card or balanced 2-column grid */}
      {filteredUpcomingMeetings.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-teal-800 dark:text-teal-300 min-w-0">
              <CalendarClock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {t('upcomingMeetingsTitle', { count: filteredUpcomingMeetings.length })}
              </span>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('meetings')}
                className="text-xs font-semibold text-teal-700 dark:text-teal-300 hover:text-emerald-700 dark:hover:text-[#00ED64] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{t('viewAllMeetings')}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          <div
            className={`grid grid-cols-1 gap-3.5 ${
              filteredUpcomingMeetings.length >= 2 ? 'lg:grid-cols-2' : ''
            }`}
          >
            {filteredUpcomingMeetings.map((m) => {
              const hasUnreadMeetingAlert =
                notifications.some(
                  (n) =>
                    !n.readByRecipient &&
                    n.type === 'meeting_scheduled' &&
                    n.relatedId === m.id &&
                    isNotificationForUser(n, user, isCommitteeStaff)
                ) ||
                groupedNotifications.some(
                  (g) =>
                    g.type === 'meeting_scheduled' &&
                    g.primary.relatedId === m.id &&
                    g.viewerUnreadIds.length > 0
                );
              return (
                <UpcomingMeetingNotificationCard
                  key={m.id}
                  meeting={m}
                  nowMs={nowTick}
                  hasUnreadAlert={hasUnreadMeetingAlert}
                  onOpen={handleOpenMeetingCard}
                  onViewRsvps={(targetMeeting) => setRsvpModalMeetingId(targetMeeting.id)}
                  labels={{
                    upcomingStatus: t('meetingUpcomingStatus'),
                    agendaPdf: t('meetingAgendaPdf'),
                    hostedBy: t('meetingHostedBy'),
                    newAlert: tNotif('bell.newLabel'),
                    countdown: t('meetingCountdown'),
                    reached: t('meetingTimeReached'),
                    pastValue: t('meetingPastValue'),
                    rsvpSummary: (count) => t('meetingRsvpSummary', { count }),
                    joiningSummary: (count) => t('meetingJoiningSummary', { count }),
                    openMeetings: t('openMeetings'),
                  }}
                />
              );
            })}
          </div>
        </section>
      )}

      {/* Unified Single-Elevation Inbox Workspace (Master-Detail Split on lg+, Accordion on < lg) */}
      <section
        aria-label={t('eyebrow')}
        className="amanah-card-slate border rounded-2xl overflow-hidden"
      >
        {/* Optional Multi-Role Scope Strip */}
        {isMultiRoleUser && (
          <div className="px-3.5 pt-3 pb-2.5 sm:px-5 border-b border-slate-100 dark:border-[#163948]/80 flex items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label={t('roleFilterAria')}
              className="flex flex-nowrap overflow-x-auto no-scrollbar scroll-smooth items-center gap-1 p-0.5 rounded-xl bg-slate-100/90 dark:bg-[#01141C] w-full sm:w-fit max-w-full"
            >
              {availableRoles.map((roleOpt) => {
                const active = effectiveRoleScope === roleOpt;
                const unread = roleUnreadCounts[roleOpt] || 0;
                return (
                  <button
                    key={roleOpt}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={(e) => {
                      setRoleScope(roleOpt);
                      scrollFilterButtonWithNeighbors(e.currentTarget);
                    }}
                    className={`relative px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="notif-role-pill"
                        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-teal-700 dark:bg-teal-600"
                      />
                    )}
                    <span className="relative z-10 inline-flex items-center gap-1.5">
                      <span>{translateRoleLabel(roleOpt, locale)}</span>
                      {unread > 0 && (
                        <span
                          className={`font-mono tabular-nums text-[11px] font-semibold ${
                            active
                              ? 'text-teal-50'
                              : 'text-emerald-700 dark:text-[#00ED64]'
                          }`}
                        >
                          {unread}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                role="tab"
                aria-selected={effectiveRoleScope === 'all_my_roles'}
                onClick={(e) => {
                  setRoleScope('all_my_roles');
                  scrollFilterButtonWithNeighbors(e.currentTarget);
                }}
                className={`relative px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  effectiveRoleScope === 'all_my_roles'
                    ? 'text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {effectiveRoleScope === 'all_my_roles' && (
                  <motion.span
                    layoutId="notif-role-pill"
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                    className="absolute inset-0 rounded-lg bg-teal-700 dark:bg-teal-600"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <span>{t('roleFilterAll')}</span>
                  {(roleUnreadCounts.all_my_roles || 0) > 0 && (
                    <span
                      className={`font-mono tabular-nums text-[11px] font-semibold ${
                        effectiveRoleScope === 'all_my_roles'
                          ? 'text-teal-50'
                          : 'text-emerald-700 dark:text-[#00ED64]'
                      }`}
                    >
                      {roleUnreadCounts.all_my_roles}
                    </span>
                  )}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Toolbar: Search + Status Filter + Topic Underline Tabs */}
        <div className="px-3.5 pt-3.5 pb-0 sm:px-5 sm:pt-4 border-b border-slate-200/80 dark:border-[#163948] space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-0 lg:max-w-sm">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('searchPlaceholder')}
                aria-label={t('searchPlaceholder')}
                className="w-full h-10 sm:h-9 pl-9 pr-9 rounded-xl border border-slate-200 dark:border-[#163948] bg-slate-50/75 dark:bg-[#01141C] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 transition-all"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label={t('clearSearch')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md inline-flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-[#082B39] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2">
              <div className="flex flex-nowrap overflow-x-auto no-scrollbar scroll-smooth items-center gap-1 p-0.5 rounded-xl bg-slate-100/90 dark:bg-[#01141C] w-full sm:w-fit max-w-full">
                {(
                  [
                    { id: 'all', label: t('filterAll', { count: groupedNotifications.length }) },
                    { id: 'unread', label: t('filterUnread', { count: unreadGroupsCount }) },
                    { id: 'queued', label: t('filterQueued', { count: queuedGroupsCount }) },
                    { id: 'sent', label: t('filterSent', { count: sentGroupsCount }) },
                  ] as const
                ).map((tab) => {
                  const active = filterType === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={(e) => {
                        setFilterType(tab.id);
                        scrollFilterButtonWithNeighbors(e.currentTarget);
                      }}
                      className={`relative px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                        active
                          ? 'text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="notif-status-pill"
                          transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                          className="absolute inset-0 rounded-lg bg-emerald-700 dark:bg-emerald-600"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="hidden lg:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#082B39] transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('clearFilters')}</span>
                </button>
              )}
            </div>
          </div>

          {/* Horizontal Underline Topic Tabs */}
          <div className="flex flex-nowrap overflow-x-auto no-scrollbar scroll-smooth items-center gap-5 pt-0.5">
            {(
              [
                { id: 'all', label: t('topicAll') },
                { id: 'savings', label: t('topicSavings') },
                { id: 'qardHasans', label: t('topicQardHasans') },
                { id: 'voting', label: t('topicVoting') },
                { id: 'meetings', label: t('topicMeetings') },
                { id: 'community_profile', label: t('topicCommunityProfile') },
              ] as const
            ).map((cat) => {
              const active = categoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={(e) => {
                    setCategoryFilter(cat.id);
                    scrollFilterButtonWithNeighbors(e.currentTarget);
                  }}
                  className={`relative pb-2.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-emerald-700 dark:text-[#00ED64]'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>{cat.label}</span>
                  {active && (
                    <motion.span
                      layoutId="notif-topic-underline"
                      transition={{ type: 'spring', stiffness: 400, damping: 34 }}
                      className="absolute left-0 right-0 bottom-0 h-0.5 rounded-full bg-emerald-600 dark:bg-[#00ED64]"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Inbox Body */}
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 lg:min-h-[420px]">
            <div className="lg:col-span-5 xl:col-span-4 divide-y divide-slate-100 dark:divide-[#163948]/80 lg:border-r lg:border-slate-200/80 dark:lg:border-[#163948]">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="p-4 flex items-start gap-3">
                  <Skeleton width={36} height={36} borderRadius={12} />
                  <div className="flex-1 space-y-2 min-w-0">
                    <Skeleton width="62%" height={14} />
                    <Skeleton width="88%" height={11} />
                    <Skeleton width={140} height={10} />
                  </div>
                </div>
              ))}
            </div>
            <div className="hidden lg:block lg:col-span-7 xl:col-span-8 p-8 space-y-5 bg-slate-50/45 dark:bg-[#01141C]/50">
              <div className="flex items-start gap-4">
                <Skeleton width={44} height={44} borderRadius={16} />
                <div className="flex-1 space-y-2">
                  <Skeleton width={180} height={12} />
                  <Skeleton width="70%" height={22} />
                </div>
              </div>
              <Skeleton width="100%" height={14} count={4} />
            </div>
          </div>
        ) : loadError ? (
          <div className="p-10 text-center space-y-3">
            <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
              <AlertCircle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {t('loadFailedTitle')}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {loadError}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadNotifications()}
              className="min-h-[40px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('retryLoad')}</span>
            </button>
          </div>
        ) : visibleGroups.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-[#082B39] text-slate-400 dark:text-slate-500 flex items-center justify-center mx-auto">
              <Inbox className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {hasActiveFilters ? t('emptySearchTitle') : t('emptyCaughtUpTitle')}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                {hasActiveFilters ? t('emptyFiltered') : t('emptyCaughtUpDesc')}
              </p>
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#082B39] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('clearFilters')}</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Two-Pane Split Inbox (lg+) */}
            <div className="hidden lg:grid lg:grid-cols-12 h-[min(68vh,740px)] min-h-[500px]">
              {/* Left Scrollable List */}
              <div className="lg:col-span-5 xl:col-span-4 border-r border-slate-200/80 dark:border-[#163948] overflow-y-auto scrollbar-subtle">
                {shouldSplitUnreadSections ? (
                  <>
                    <div className="sticky top-0 z-10 px-4 py-2 border-b border-slate-200/70 dark:border-[#163948] bg-emerald-50/90 dark:bg-[#062925]/95 backdrop-blur-sm">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-[#00ED64] tabular-nums">
                        {t('sectionUnread', { count: unreadVisibleGroups.length })}
                      </span>
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-[#163948]/70">
                      {unreadVisibleGroups.map(renderDesktopListRow)}
                    </div>

                    <div className="sticky top-0 z-10 px-4 py-2 border-y border-slate-200/70 dark:border-[#163948] bg-slate-50/95 dark:bg-[#01141C]/95 backdrop-blur-sm">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400 tabular-nums">
                        {t('sectionEarlier', { count: readVisibleGroups.length })}
                      </span>
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-[#163948]/70">
                      {readVisibleGroups.map(renderDesktopListRow)}
                    </div>
                  </>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-[#163948]/70">
                    {visibleGroups.map(renderDesktopListRow)}
                  </div>
                )}
              </div>

              {/* Right Spacious Reading Pane */}
              <div className="lg:col-span-7 xl:col-span-8 min-w-0 bg-slate-50/45 dark:bg-[#01141C]/50 overflow-hidden">
                {renderDesktopReadingPane()}
              </div>
            </div>

            {/* Mobile Inline Accordion List (< lg) */}
            <div className="lg:hidden">
              {shouldSplitUnreadSections ? (
                <>
                  <div className="px-4 py-2.5 border-b border-slate-100 dark:border-[#163948]/80 bg-emerald-50/40 dark:bg-[#062925]/60">
                    <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 tabular-nums">
                      {t('sectionUnread', { count: unreadVisibleGroups.length })}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-[#163948]/80">
                    {unreadVisibleGroups.map(renderMobileNotificationRow)}
                  </div>

                  <div className="px-4 py-2.5 border-y border-slate-100 dark:border-[#163948]/80 bg-slate-50/80 dark:bg-[#01141C]/60">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 tabular-nums">
                      {t('sectionEarlier', { count: readVisibleGroups.length })}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-[#163948]/80">
                    {readVisibleGroups.map(renderMobileNotificationRow)}
                  </div>
                </>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-[#163948]/80">
                  {visibleGroups.map(renderMobileNotificationRow)}
                </div>
              )}
            </div>
          </>
        )}

        {/* Quiet Staff Manual Email Dispatch Footer Bar */}
        {isStaff && (
          <div className="px-4 py-3 sm:px-5 border-t border-slate-200/80 dark:border-[#163948] bg-slate-50/75 dark:bg-[#01141C]/75 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Mail className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
              <span className="font-medium text-slate-700 dark:text-slate-300">
                {t('staffDispatchLabel')}
              </span>
              {queuedItems.length > 0 && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    ·
                  </span>
                  <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                    {t('summaryQueued', { count: queuedGroupsCount })}
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={generatingReminders}
                onClick={handleGenerateReminders}
                title={t('triggerRemindersBtn')}
                className="min-h-[38px] sm:h-8 px-3 rounded-lg border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#02232d] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-amber-300 dark:hover:border-amber-700 hover:bg-amber-50/50 dark:hover:bg-[#082B39] disabled:opacity-50 transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Bell className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                <span>
                  {generatingReminders ? t('generatingReminders') : t('triggerRemindersBtn')}
                </span>
              </button>

              <button
                type="button"
                disabled={!workspace.connected || queuedItems.length === 0 || sendingGmail}
                onClick={() => requestGmailSend(undefined)}
                title={t('sendQueuedGmail', { count: Math.min(queuedItems.length, 15) })}
                className="min-h-[38px] sm:h-8 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-medium transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {t('sendQueuedGmail', { count: Math.min(queuedItems.length, 15) })}
                </span>
              </button>

              <GoogleSignInButton
                compact
                workspace={workspace}
                connecting={connectingGoogle}
                onConnect={() => void onConnectGoogle()}
                onDisconnect={() => void onDisconnectGoogle()}
              />
            </div>
          </div>
        )}
      </section>

      <ActionModal
        open={modal !== null}
        mode={modal?.mode || 'notice'}
        tone={modal?.tone || 'emerald'}
        title={modal?.title || ''}
        description={modal?.description || ''}
        details={modal?.details}
        confirmLabel={modal?.mode === 'confirm' ? modal.confirmLabel : t('okGotIt')}
        busy={modalBusy || sendingGmail || generatingReminders}
        onConfirm={
          modal?.mode === 'confirm'
            ? async () => {
                setModalBusy(true);
                try {
                  await modal.run();
                } finally {
                  setModalBusy(false);
                }
              }
            : undefined
        }
        onClose={() => {
          if (!modalBusy && !sendingGmail && !generatingReminders) setModal(null);
        }}
      />

      <MeetingRsvpsModal
        meeting={
          rsvpModalMeetingId
            ? meetings.find((m) => m.id === rsvpModalMeetingId) ?? null
            : null
        }
        currentUserId={user.id}
        isBn={locale === 'bn'}
        onClose={() => setRsvpModalMeetingId(null)}
      />
    </motion.div>
  );
}
