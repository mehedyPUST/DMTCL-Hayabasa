'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  BellOff,
  BellRing,
  CheckCircle2,
  Eye,
  KeyRound,
  Mail,
  Pencil,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import Skeleton from 'react-loading-skeleton';
import type {
  FundConfig,
  MemberSummary,
  PasswordResetRequest,
  PublicUser,
  UserRole,
  UserStatus,
} from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { formatDateTime, formatShortDate } from '../../utils/format.ts';
import {
  ALL_USER_ROLES,
  isAdminOnlyUser,
  normalizeUserRoles,
  userHasRole,
} from '../../utils/roles.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';
import { useTranslations } from 'next-intl';
import { ActionModal, type ActionModalDetailItem } from '../forms/ActionModal.tsx';
import {
  AdminPasswordResetModal,
  type AdminPasswordResetTarget,
} from '../auth/AdminPasswordResetModal.tsx';
import {
  AdminDeleteMemberOtpModal,
  type DeleteMemberOtpTarget,
} from './AdminDeleteMemberOtpModal.tsx';
import { StatusText } from '../layout/StatusText.tsx';

interface AdminUserManagementPanelProps {
  members: MemberSummary[];
  currentUser: PublicUser;
  config: FundConfig | null;
  loading: boolean;
  onMembersUpdated: (nextMembers: MemberSummary[]) => void;
  onInspectMember: (member: MemberSummary) => void;
  onRefreshAll: () => Promise<void>;
}

type UserMgmtModalState =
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
      initialInputValue?: string;
      run: (inputValue: string) => Promise<void>;
    }
  | {
      mode: 'notice';
      tone: 'emerald' | 'amber' | 'red' | 'slate';
      title: string;
      description: string;
      details?: ActionModalDetailItem[];
      customContent?: ReactNode;
    };

function suggestNextJiranMemberId(list: MemberSummary[]): string {
  let maxNum = 0;
  for (const m of list) {
    if (m.status === 'pending_approval') continue;
    const code = m.activationCredentials?.memberCode || m.memberCode;
    const match = code.match(/(?:JIRAN-)?AC-?(\d+)$/i) || code.match(/(\d+)$/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `AC${String(Math.max(1, maxNum + 1)).padStart(3, '0')}`;
}

export function AdminUserManagementPanel({
  members,
  currentUser,
  loading,
  onMembersUpdated,
  onInspectMember,
  onRefreshAll,
}: AdminUserManagementPanelProps) {
  const t = useTranslations('Admin.users');
  const tCommon = useTranslations('Common');
  const tRoles = useTranslations('Common.roles');
  const tStatuses = useTranslations('Status');
  const isAdmin = currentUser.role === 'admin';

  const roleLabel = (role: string) =>
    tRoles.has(role) ? tRoles(role) : role;
  const rolesLabel = (rolesList: readonly UserRole[]) =>
    rolesList.map((r) => roleLabel(r)).join(' + ');
  const statusLabel = (status: string) =>
    tStatuses.has(status) ? tStatuses(status) : status.replace(/_/g, ' ');

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | UserStatus>('all');
  const [pushFilter, setPushFilter] = useState<'all' | 'on' | 'off'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [modal, setModal] = useState<UserMgmtModalState | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [resetTarget, setResetTarget] = useState<AdminPasswordResetTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteMemberOtpTarget | null>(null);
  const [resetRequests, setResetRequests] = useState<PasswordResetRequest[]>([]);

  const loadResetRequests = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await api.getPasswordResetRequests();
      setResetRequests(res.requests || []);
    } catch {
      // ignore initial permission errors for non-admins
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadResetRequests();
  }, [loadResetRequests]);

  const pendingResetRequests = useMemo(
    () => resetRequests.filter((r) => r.status === 'pending'),
    [resetRequests]
  );

  // Create User modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createSaving, setCreateSaving] = useState(false);
  const [createRoleError, setCreateRoleError] = useState<string | null>(null);
  const [createForm, setCreateForm] = useState({
    name: '',
    email: '',
    secondaryEmail: '',
    password: '',
    roles: ['member'] as UserRole[],
    status: 'active' as UserStatus,
    mobile: '',
    occupation: '',
    companyOrganization: '',
    presentAddress: '',
    permanentAddress: '',
  });

  // Edit User modal state
  const [editingMember, setEditingMember] = useState<MemberSummary | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editRoleError, setEditRoleError] = useState<string | null>(null);
  const [portalMounted, setPortalMounted] = useState(false);
  const createModalTokenRef = useRef<symbol | null>(null);
  if (!createModalTokenRef.current) {
    createModalTokenRef.current = Symbol('AdminCreateUserModal');
  }
  const editModalTokenRef = useRef<symbol | null>(null);
  if (!editModalTokenRef.current) {
    editModalTokenRef.current = Symbol('AdminEditUserModal');
  }

  useEffect(() => {
    setPortalMounted(true);
  }, []);

  useBodyScrollLock(createOpen);
  useBodyScrollLock(Boolean(editingMember));

  useEffect(() => {
    if (!createOpen || !createModalTokenRef.current) return;
    const token = createModalTokenRef.current;
    const unregister = registerTopModal(token);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token) && !createSaving) {
        e.preventDefault();
        e.stopPropagation();
        setCreateOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      unregister();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [createOpen, createSaving]);

  useEffect(() => {
    if (!editingMember || !editModalTokenRef.current) return;
    const token = editModalTokenRef.current;
    const unregister = registerTopModal(token);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token) && !editSaving) {
        e.preventDefault();
        e.stopPropagation();
        setEditingMember(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      unregister();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [editingMember, editSaving]);
  const [editMemberCodeError, setEditMemberCodeError] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    memberCode: '',
    email: '',
    secondaryEmail: '',
    roles: ['member'] as UserRole[],
    status: 'active' as UserStatus,
    mobile: '',
    occupation: '',
    companyOrganization: '',
    presentAddress: '',
    permanentAddress: '',
    password: '',
  });

  const stats = useMemo(() => {
    const activeMembers = members.filter((m) => m.status === 'active');
    return {
      total: members.length,
      active: activeMembers.length,
      pending: members.filter(
        (m) => m.status === 'pending_approval' || m.status === 'pending_activation'
      ).length,
      suspended: members.filter((m) => m.status === 'suspended').length,
      staff: members.filter((m) => userHasRole(m, 'admin')).length,
      pushEnabled: members.filter((m) => Boolean(m.pushNotifications?.enabled)).length,
      activePushEnabled: activeMembers.filter((m) => Boolean(m.pushNotifications?.enabled)).length,
    };
  }, [members]);

  const formatPushTooltip = useCallback(
    (m: MemberSummary) => {
      const push = m.pushNotifications;
      if (!push?.enabled) return t('pushNotEnabledTip');
      const parts: string[] = [t('pushDevicesCount', { count: push.deviceCount })];
      if (push.platforms.length > 0) {
        parts.push(push.platforms.map((p) => p.toUpperCase()).join(', '));
      }
      if (push.lastSuccessAt) {
        parts.push(t('pushLastDelivered', { date: formatDateTime(push.lastSuccessAt) }));
      } else if (push.lastUpdatedAt) {
        parts.push(t('pushLastRegistered', { date: formatDateTime(push.lastUpdatedAt) }));
      }
      return parts.join(' · ');
    },
    [t]
  );

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      if (roleFilter !== 'all' && !userHasRole(m, roleFilter)) return false;
      if (statusFilter !== 'all' && m.status !== statusFilter) return false;
      if (pushFilter === 'on' && !m.pushNotifications?.enabled) return false;
      if (pushFilter === 'off' && m.pushNotifications?.enabled) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        m.memberCode.toLowerCase().includes(q) ||
        (m.registrationDetails?.mobile || m.phoneMasked || '').toLowerCase().includes(q)
      );
    });
  }, [members, search, roleFilter, statusFilter, pushFilter]);

  function openEditModal(member: MemberSummary) {
    setEditingMember(member);
    setEditRoleError(null);
    setEditMemberCodeError(null);
    setEditForm({
      name: member.name,
      memberCode: member.memberCode,
      email: member.email,
      secondaryEmail: member.registrationDetails?.secondaryEmail || '',
      roles: normalizeUserRoles(member.role, member.roles),
      status: member.status,
      mobile: member.registrationDetails?.mobile || '',
      occupation: member.registrationDetails?.occupation || '',
      companyOrganization: member.registrationDetails?.companyOrganization || '',
      presentAddress: member.registrationDetails?.presentAddress || '',
      permanentAddress: member.registrationDetails?.permanentAddress || '',
      password: '',
    });
  }

  function requestIssueActivationCodes(member: MemberSummary) {
    const suggestedCode = suggestNextJiranMemberId(members);
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('issueCodesTitle', { name: member.name }),
      description: t('issueCodesDesc'),
      details: [
        { label: t('applicant'), value: member.name },
        { label: t('email'), value: member.email },
      ],
      inputLabel: t('memberIdInputLabel'),
      inputPlaceholder: t('memberIdInputPlaceholder'),
      inputRequired: true,
      initialInputValue: suggestedCode,
      confirmLabel: t('generateSendBtn'),
      run: async (memberCodeInput: string) => {
        setBusyId(member.id);
        try {
          const res = await api.issueMemberActivation(member.id, {
            memberCode: memberCodeInput.trim() || undefined,
          });
          onMembersUpdated(res.members);
          await onRefreshAll();
          setModal({
            mode: 'notice',
            tone: 'emerald',
            title: t('codesIssuedTitle'),
            description: res.emailSent
              ? t('codesIssuedEmailSent', {
                  code: res.memberCode,
                  name: member.name,
                  email: member.email,
                })
              : t('codesIssuedEmailFailed', {
                  code: res.memberCode,
                  name: member.name,
                  reason: res.emailReason ? ` (${res.emailReason})` : '',
                }),
            details: [
              { label: t('member'), value: member.name },
              { label: t('officialMemberId'), value: res.memberCode },
              { label: t('activationOtp'), value: t('otpPrivateEmailOnly') },
              {
                label: t('emailDispatch'),
                value: res.emailSent
                  ? t('sentToEmail', { email: member.email })
                  : t('notDeliveredPhone'),
              },
            ],
          });
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('issueFailedTitle'),
            description: err instanceof Error ? err.message : t('issueFailedDesc'),
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function showActivationCodesModal(member: MemberSummary) {
    const act = member.activationCredentials;
    if (!act) {
      requestIssueActivationCodes(member);
      return;
    }
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('viewCodesTitle', { name: member.name }),
      description: t('viewCodesDesc'),
      details: [
        { label: t('officialMemberId'), value: act.memberCode },
        { label: t('activationOtp'), value: t('otpPrivateEmailOnly') },
        {
          label: t('emailStatus'),
          value: act.emailSent
            ? t('sentToEmail', { email: member.email })
            : t('notDelivered'),
        },
        { label: t('issuedBy'), value: `${act.issuedByName} · ${formatDateTime(act.issuedAt)}` },
      ],
      confirmLabel: t('resendActivationEmailBtn'),
      run: async () => {
        setBusyId(member.id);
        try {
          const res = await api.resendActivationEmail(member.id);
          onMembersUpdated(res.members);
          await onRefreshAll();
          setModal({
            mode: 'notice',
            tone: res.emailSent ? 'emerald' : 'amber',
            title: res.emailSent ? t('emailResentTitle') : t('emailFailedTitle'),
            description: res.emailSent
              ? t('emailResentDesc', { code: res.memberCode, email: member.email })
              : t('emailResendFailedDesc', {
                  reason: res.emailReason ? ` (${res.emailReason})` : '',
                }),
            details: [
              { label: t('officialMemberId'), value: res.memberCode },
              { label: t('activationOtp'), value: t('otpPrivateEmailOnly') },
            ],
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function requestQuickRoleOrStatus(
    member: MemberSummary,
    payload: { role?: UserRole; roles?: UserRole[]; status?: UserStatus },
    successText: string
  ) {
    const currentRoles = normalizeUserRoles(member.role, member.roles);
    const nextRoles = payload.roles
      ? normalizeUserRoles(payload.role ?? payload.roles[0], payload.roles)
      : payload.role
        ? [payload.role]
        : null;
    const wasAdminOnly = isAdminOnlyUser({ role: member.role, roles: currentRoles });
    const willBeAdminOnly = Boolean(
      nextRoles && nextRoles.length === 1 && nextRoles[0] === 'admin'
    );
    const convertingToAdminOnly = Boolean(nextRoles && !wasAdminOnly && willBeAdminOnly);
    const convertingFromAdminOnly = Boolean(nextRoles && wasAdminOnly && !willBeAdminOnly);
    const isSuspend = payload.status === 'suspended';
    const actionLabel = nextRoles
      ? t('changeRoleTo', { role: rolesLabel(nextRoles) })
      : payload.status === 'active'
        ? member.status === 'pending_approval'
          ? t('approveMembership')
          : t('reactivateAccount')
        : t('suspendAccount');

    const confirmDescription = isSuspend
      ? t('suspendDesc')
      : convertingToAdminOnly
        ? t('adminOnlyConvertToDesc', { code: member.memberCode })
        : convertingFromAdminOnly
          ? t('adminOnlyConvertFromDesc', { code: member.memberCode })
          : t('updateConfirmDesc');

    setModal({
      mode: 'confirm',
      tone: isSuspend
        ? 'red'
        : convertingToAdminOnly || nextRoles?.includes('admin')
          ? 'amber'
          : 'emerald',
      title: t('confirmTitleQ', { action: actionLabel }),
      description: confirmDescription,
      details: [
        { label: t('member'), value: `${member.name} (${member.memberCode})` },
        { label: t('currentRole'), value: rolesLabel(currentRoles) },
        { label: t('currentStatus'), value: statusLabel(member.status) },
        ...(nextRoles ? [{ label: t('newRole'), value: rolesLabel(nextRoles) }] : []),
        ...(payload.status
          ? [{ label: t('newStatus'), value: statusLabel(payload.status) }]
          : []),
      ],
      confirmLabel: actionLabel,
      run: async () => {
        setBusyId(member.id);
        try {
          const res = await api.updateMember(member.id, payload);
          onMembersUpdated(res.members);
          await onRefreshAll();
          const finalCode = res.assignedMemberCode || member.memberCode;
          setModal({
            mode: 'notice',
            tone: 'emerald',
            title: res.approvedNow ? t('membershipApprovedTitle') : t('accountUpdatedTitle'),
            description: res.approvedNow
              ? res.emailSent
                ? t('approvedEmailSent', {
                    name: member.name,
                    code: finalCode,
                    email: member.email,
                  })
                : t('approvedEmailSkipped', {
                    name: member.name,
                    code: finalCode,
                    reason: res.emailReason
                      ? t('emailSkippedReason', { reason: res.emailReason })
                      : '',
                  })
              : successText,
            details: [
              { label: t('member'), value: `${member.name} (${finalCode})` },
              ...(res.memberCodeChanged && res.previousMemberCode && res.assignedMemberCode
                ? [
                    {
                      label: t('memberAccountIdLabel'),
                      value: `${res.previousMemberCode} → ${res.assignedMemberCode}`,
                    },
                  ]
                : []),
              ...(res.releasedMemberCode
                ? [{ label: t('adminOnlyIdReleasedLabel'), value: res.releasedMemberCode }]
                : []),
              ...(nextRoles ? [{ label: t('assignedRoles'), value: rolesLabel(nextRoles) }] : []),
              ...(payload.status
                ? [{ label: t('status'), value: statusLabel(payload.status) }]
                : []),
              ...(res.approvedNow
                ? [
                    {
                      label: t('welcomeEmail'),
                      value: res.emailSent
                        ? t('sentToEmail', { email: member.email })
                        : t('inAppOnly'),
                    },
                  ]
                : []),
            ],
          });
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('updateFailedTitle'),
            description: err instanceof Error ? err.message : t('updateFailedDesc'),
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function toggleMemberRoleInDirectory(member: MemberSummary, role: UserRole) {
    const isSelf = member.id === currentUser.id;
    const currentRoles = normalizeUserRoles(member.role, member.roles);
    const has = currentRoles.includes(role);
    if (isSelf && role === 'admin' && has) return;
    if (has && currentRoles.length <= 1) return;

    const nextRoles = has
      ? currentRoles.filter((r) => r !== role)
      : normalizeUserRoles(member.role, [...currentRoles, role]);
    const nextPrimaryRole = nextRoles.includes(member.role) ? member.role : nextRoles[0];
    requestQuickRoleOrStatus(
      member,
      { role: nextPrimaryRole, roles: nextRoles },
      t('updatedRoleMsg', { name: member.name, role: rolesLabel(nextRoles) })
    );
  }

  function requestDeleteUser(member: MemberSummary) {
    setDeleteTarget({
      id: member.id,
      name: member.name,
      memberCode: member.memberCode,
      email: member.email,
      title: t('deleteTitle'),
      description: t('deleteDesc'),
      details: [
        { label: t('member'), value: `${member.name} (${member.memberCode})` },
        { label: t('email'), value: member.email },
        { label: t('assignedRoles'), value: rolesLabel(normalizeUserRoles(member.role, member.roles)) },
      ],
      confirmLabel: t('deleteConfirmBtn'),
    });
  }

  function requestAdminPasswordReset(
    member: { id: string; name: string; memberCode: string; email: string },
    pendingReq?: PasswordResetRequest
  ) {
    setResetTarget({
      id: member.id,
      name: member.name,
      memberCode: member.memberCode,
      email: member.email,
      pendingRequest: pendingReq,
    });
  }

  function requestDeclinePasswordReset(req: PasswordResetRequest) {
    setModal({
      mode: 'confirm',
      tone: 'red',
      title: t('declineResetTitle'),
      description: t('declineResetDesc'),
      details: [
        { label: t('member'), value: `${req.memberName} (${req.memberCode})` },
        { label: t('email'), value: req.email },
      ],
      confirmLabel: t('declineRequestBtn'),
      run: async () => {
        setBusyId(req.userId);
        try {
          await api.declinePasswordResetRequest(req.id, 'Declined by administrator');
          await loadResetRequests();
          setModal({
            mode: 'notice',
            tone: 'emerald',
            title: t('resetDeclinedTitle'),
            description: t('resetDeclinedDesc', { id: req.id, name: req.memberName }),
          });
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('declineFailedTitle'),
            description: err instanceof Error ? err.message : t('declineFailedDesc'),
          });
        } finally {
          setBusyId(null);
        }
      },
    });
  }

  function handleCreateUserSubmit(e: FormEvent) {
    e.preventDefault();
    const createdRoles = normalizeUserRoles(createForm.roles[0], createForm.roles);
    if (createForm.roles.length === 0) {
      setCreateRoleError(t('selectAtLeastOneRole'));
      return;
    }
    setCreateRoleError(null);
    const createdName = createForm.name.trim();
    const createdEmail = createForm.email.trim();
    const createdPrimaryRole = createdRoles[0];
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('createConfirmTitle'),
      description: t('createConfirmDesc'),
      details: [
        { label: t('fullName'), value: createdName },
        { label: t('email'), value: createdEmail },
        { label: t('assignedRoles'), value: rolesLabel(createdRoles) },
        { label: t('initialStatus'), value: statusLabel(createForm.status) },
      ],
      confirmLabel: t('createAccountBtn'),
      run: async () => {
        setCreateSaving(true);
        try {
          const res = await api.createMember({
            name: createdName,
            email: createdEmail,
            secondaryEmail: createForm.secondaryEmail.trim() || undefined,
            password: createForm.password,
            role: createdPrimaryRole,
            roles: createdRoles,
            status: createForm.status,
            mobile: createForm.mobile.trim() || undefined,
            occupation: createForm.occupation.trim() || undefined,
            companyOrganization: createForm.companyOrganization.trim() || undefined,
            presentAddress: createForm.presentAddress.trim() || undefined,
            permanentAddress: createForm.permanentAddress.trim() || undefined,
          });
          onMembersUpdated(res.members);
          setCreateOpen(false);
          setCreateForm({
            name: '',
            email: '',
            secondaryEmail: '',
            password: '',
            roles: ['member'],
            status: 'active',
            mobile: '',
            occupation: '',
            companyOrganization: '',
            presentAddress: '',
            permanentAddress: '',
          });
          await onRefreshAll();
          setModal({
            mode: 'notice',
            tone: 'emerald',
            title: t('userCreatedTitle'),
            description: t('userCreatedDesc', {
              name: createdName,
              role: rolesLabel(createdRoles),
            }),
            details: [
              ...(res.createdMemberCode
                ? [{ label: t('memberCodeLabel'), value: res.createdMemberCode }]
                : []),
              { label: t('name'), value: createdName },
              { label: t('email'), value: createdEmail },
              { label: t('assignedRoles'), value: rolesLabel(createdRoles) },
            ],
          });
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('createFailedTitle'),
            description: err instanceof Error ? err.message : t('createFailedDesc'),
          });
        } finally {
          setCreateSaving(false);
        }
      },
    });
  }

  function handleEditUserSubmit(e: FormEvent) {
    e.preventDefault();
    if (!editingMember) return;
    if (editForm.roles.length === 0) {
      setEditRoleError(t('selectAtLeastOneRole'));
      return;
    }
    const targetMember = editingMember;
    const prevMemberCode = targetMember.memberCode.trim().toUpperCase();
    const nextRoles = normalizeUserRoles(targetMember.role, editForm.roles);
    const nextPrimaryRole = nextRoles.includes(targetMember.role)
      ? targetMember.role
      : nextRoles[0];
    const wasAdminOnly = isAdminOnlyUser({ role: targetMember.role, roles: targetMember.roles });
    const willBeAdminOnly = isAdminOnlyUser({ role: nextPrimaryRole, roles: nextRoles });
    const switchingPool = wasAdminOnly !== willBeAdminOnly;
    const typedMemberCode = editForm.memberCode.trim().replace(/\s+/g, '').toUpperCase();
    const shouldAutoAssign =
      switchingPool && (typedMemberCode === '' || typedMemberCode === prevMemberCode);
    const nextMemberCode = shouldAutoAssign ? '' : typedMemberCode;

    if (!shouldAutoAssign) {
      if (!/^[A-Z0-9-]{3,32}$/.test(nextMemberCode) || nextMemberCode === 'PENDING') {
        setEditMemberCodeError(t('memberAccountIdInvalid'));
        return;
      }
    }
    setEditRoleError(null);
    setEditMemberCodeError(null);
    const memberCodeChanged = !shouldAutoAssign && nextMemberCode !== prevMemberCode;
    const trimmedName = editForm.name.trim();
    const trimmedEmail = editForm.email.trim();
    const confirmDesc =
      !wasAdminOnly && willBeAdminOnly
        ? t('adminOnlyConvertToDesc', { code: targetMember.memberCode })
        : wasAdminOnly && !willBeAdminOnly
          ? t('adminOnlyConvertFromDesc', { code: targetMember.memberCode })
          : t('saveChangesDesc');
    const previewCode = shouldAutoAssign
      ? willBeAdminOnly
        ? t('adminOnlyAutoAssignedPlaceholder')
        : 'AC050–AC100'
      : nextMemberCode;

    setModal({
      mode: 'confirm',
      tone: !wasAdminOnly && willBeAdminOnly ? 'amber' : 'emerald',
      title: t('saveChangesTitle'),
      description: confirmDesc,
      details: [
        { label: t('member'), value: `${trimmedName} (${shouldAutoAssign ? targetMember.memberCode : nextMemberCode})` },
        ...(shouldAutoAssign || memberCodeChanged
          ? [
              {
                label: t('memberAccountIdLabel'),
                value: `${targetMember.memberCode} → ${previewCode}`,
              },
            ]
          : []),
        { label: t('email'), value: trimmedEmail },
        { label: t('assignedRoles'), value: rolesLabel(nextRoles) },
        { label: t('status'), value: statusLabel(editForm.status) },
        ...(editForm.password.trim()
          ? [{ label: t('passwordReset'), value: t('newPasswordApplied') }]
          : []),
      ],
      confirmLabel: t('saveChangesBtn'),
      run: async () => {
        setEditSaving(true);
        try {
          const res = await api.updateMember(targetMember.id, {
            name: trimmedName,
            ...(shouldAutoAssign ? {} : { memberCode: nextMemberCode }),
            email: trimmedEmail,
            secondaryEmail: editForm.secondaryEmail.trim(),
            role: nextPrimaryRole,
            roles: nextRoles,
            status: editForm.status,
            mobile: editForm.mobile.trim(),
            occupation: editForm.occupation.trim(),
            companyOrganization: editForm.companyOrganization.trim(),
            presentAddress: editForm.presentAddress.trim(),
            permanentAddress: editForm.permanentAddress.trim(),
            ...(editForm.password.trim() ? { password: editForm.password } : {}),
          });
          onMembersUpdated(res.members);
          setEditingMember(null);
          await onRefreshAll();
          const finalCode = res.assignedMemberCode || (shouldAutoAssign ? targetMember.memberCode : nextMemberCode);
          const previousCode = res.previousMemberCode || targetMember.memberCode;
          setModal({
            mode: 'notice',
            tone: 'emerald',
            title: t('profileUpdatedTitle'),
            description: res.memberCodeChanged
              ? t('profileUpdatedIdNotifiedDesc', {
                  name: trimmedName,
                  code: finalCode,
                })
              : t('profileUpdatedDesc', {
                  name: trimmedName,
                  code: finalCode,
                }),
            ...(res.memberCodeChanged
              ? {
                  details: [
                    {
                      label: t('memberAccountIdLabel'),
                      value: `${previousCode} → ${finalCode}`,
                    },
                    ...(res.releasedMemberCode
                      ? [
                          {
                            label: t('adminOnlyIdReleasedLabel'),
                            value: res.releasedMemberCode,
                          },
                        ]
                      : []),
                    {
                      label: t('memberIdNotifyLabel'),
                      value: res.memberCodeEmailSent
                        ? t('memberIdNotifyPushAndEmail', { email: trimmedEmail })
                        : t('memberIdNotifyPushOnly'),
                    },
                  ],
                }
              : {}),
          });
        } catch (err) {
          setModal({
            mode: 'notice',
            tone: 'red',
            title: t('saveFailedTitle'),
            description: err instanceof Error ? err.message : t('saveFailedDesc'),
          });
        } finally {
          setEditSaving(false);
        }
      },
    });
  }

  return (
    <section className="border-0 bg-transparent p-0 shadow-none ring-0 backdrop-blur-none rounded-none lg:jiran-card-emerald lg:backdrop-blur-xl lg:border lg:border-emerald-200/85 dark:lg:border-emerald-800/60 lg:ring-1 lg:ring-inset lg:ring-white/75 lg:dark:ring-white/5 lg:rounded-2xl lg:p-6 lg:shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] lg:dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] space-y-4 sm:space-y-5">
      {/* Header & Add User CTA */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-teal-700 dark:text-teal-400">
            <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('eyebrow')}</span>
          </div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            {t('heading', { count: members.length })}
          </h3>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 justify-center px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium shadow-sm shadow-emerald-600/20 hover:shadow-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start lg:self-center cursor-pointer transition-all duration-150 active:scale-[0.98]"
          >
            <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('addNewUser')}</span>
          </button>
        )}
      </div>

      {/* Pending Password Reset Requests Queue (Admin) */}
      {isAdmin && pendingResetRequests.length > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/75 dark:bg-amber-950/25 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
              <KeyRound className="w-4 h-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
              <span>{t('pendingResetsHeading', { count: pendingResetRequests.length })}</span>
            </div>
            <span className="text-xs font-mono text-amber-800 dark:text-amber-300">
              {t('stepUp2faNote')}
            </span>
          </div>

          <div className="-mx-4 border-t border-amber-200/70 dark:border-amber-900/40 divide-y divide-amber-200/70 dark:divide-amber-900/40">
            {pendingResetRequests.map((req) => (
              <div
                key={req.id}
                className="px-4 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {req.memberName}{' '}
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      ({req.memberCode})
                    </span>
                  </div>
                  <div className="font-mono text-slate-500 dark:text-slate-400">
                    {t('requestedAt', { email: req.email, date: formatDateTime(req.requestedAt) })}
                  </div>
                  {req.reason && (
                    <p className="text-slate-700 dark:text-slate-300 pt-0.5">
                      {t('notePrefix', { reason: req.reason })}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 shrink-0 w-full md:w-auto">
                  <button
                    type="button"
                    disabled={busyId === req.userId}
                    onClick={() => requestDeclinePasswordReset(req)}
                    className="min-h-[44px] sm:min-h-0 px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white font-medium cursor-pointer disabled:opacity-50"
                  >
                    {t('decline')}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === req.userId}
                    onClick={() =>
                      requestAdminPasswordReset(
                        {
                          id: req.userId,
                          name: req.memberName,
                          memberCode: req.memberCode,
                          email: req.email,
                        },
                        req
                      )
                    }
                    className="min-h-[44px] sm:min-h-0 justify-center px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs transition-colors whitespace-nowrap shrink-0"
                  >
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('resetAndEmailTempPw')}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Summary Counts Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-4 py-3 sm:py-3.5 border-y border-slate-100 dark:border-slate-800 text-xs">
        <div>
          <div className="text-slate-500 dark:text-slate-400">{t('statTotal')}</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {loading ? <Skeleton width={36} /> : stats.total}
          </div>
        </div>
        <div>
          <div className="text-slate-500 dark:text-slate-400">{t('statActive')}</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {loading ? <Skeleton width={36} /> : stats.active}
          </div>
        </div>
        <div>
          <div className="text-slate-500 dark:text-slate-400">{t('statPending')}</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {loading ? <Skeleton width={36} /> : stats.pending}
          </div>
        </div>
        <div>
          <div className="text-slate-500 dark:text-slate-400">{t('statSuspended')}</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-rose-700 dark:text-rose-400">
            {loading ? <Skeleton width={36} /> : stats.suspended}
          </div>
        </div>
        <div>
          <div className="text-slate-500 dark:text-slate-400">{t('statStaff')}</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-teal-700 dark:text-teal-400">
            {loading ? <Skeleton width={36} /> : stats.staff}
          </div>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setPushFilter((prev) => (prev === 'on' ? 'all' : 'on'))}
            className={`text-left rounded-lg transition-colors cursor-pointer ${
              pushFilter === 'on'
                ? 'ring-1 ring-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 -m-1.5 p-1.5'
                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40 -m-1.5 p-1.5'
            }`}
          >
            <div className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
              <BellRing className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span>{t('statPushEnabled')}</span>
            </div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {loading ? <Skeleton width={36} /> : stats.pushEnabled}
            </div>
            {!loading && stats.active > 0 && (
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {t('statPushOfActive', {
                  enabled: stats.activePushEnabled,
                  total: stats.active,
                })}
              </div>
            )}
          </button>
        )}
      </div>

      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
          <div className="flex flex-nowrap items-center gap-1 p-1 bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/75 dark:border-slate-700/75 rounded-xl overflow-x-auto no-scrollbar max-w-full w-full sm:w-fit">
            {(
              [
                { id: 'all', label: t('filterAllStatuses') },
                { id: 'active', label: t('filterActive') },
                { id: 'pending_approval', label: t('filterPendingReview') },
                { id: 'pending_activation', label: t('filterAwaitingActivation') },
                { id: 'suspended', label: t('filterSuspended') },
              ] as const
            ).map((s) => {
              const active = statusFilter === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStatusFilter(s.id)}
                  className={`relative min-h-[38px] sm:min-h-0 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="admin-user-status-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 bg-white dark:bg-slate-900 rounded-lg shadow-xs ring-1 ring-emerald-500/20"
                    />
                  )}
                  <span className="relative z-10">{s.label}</span>
                </button>
              );
            })}
          </div>

          <select
            aria-label={t('filterRoleAria')}
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'all' | UserRole)}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-3 py-1.5 text-sm sm:text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
          >
            <option value="all">{t('filterAllRoles')}</option>
            <option value="admin">{tRoles('admin')}</option>
            <option value="member">{tRoles('member')}</option>
          </select>

          {isAdmin && (
            <select
              aria-label={t('filterPushAria')}
              value={pushFilter}
              onChange={(e) => setPushFilter(e.target.value as 'all' | 'on' | 'off')}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-3 py-1.5 text-sm sm:text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
            >
              <option value="all">{t('filterAllPush')}</option>
              <option value="on">{t('filterPushOn')}</option>
              <option value="off">{t('filterPushOff')}</option>
            </select>
          )}
        </div>

        <div className="relative w-full sm:w-64">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchAria')}
            className="w-full min-h-[44px] sm:min-h-0 pl-8 pr-3 py-1.5 text-sm sm:text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
          />
        </div>
      </div>

      {/* Directory Table */}
      {loading ? (
        <div className="border border-emerald-200/75 dark:border-emerald-800/55 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
          {[1, 2, 3, 4, 5].map((row) => (
            <div key={row} className="p-3.5 grid grid-cols-12 gap-3 items-center">
              <div className="col-span-4 space-y-1">
                <Skeleton width={130} height={14} />
                <Skeleton width={200} height={11} />
              </div>
              <div className="col-span-2">
                <Skeleton width={76} height={24} />
              </div>
              <div className="col-span-2">
                <Skeleton width={80} height={14} />
              </div>
              <div className="col-span-2">
                <Skeleton width={68} height={14} />
              </div>
              <div className="col-span-2 flex justify-end gap-1.5">
                <Skeleton width={52} height={24} />
                <Skeleton width={52} height={24} />
              </div>
            </div>
          ))}
        </div>
      ) : filteredMembers.length === 0 ? (
        <div className="p-6 text-center rounded-lg border border-dashed border-emerald-300/75 dark:border-emerald-800/60 text-xs text-slate-500 dark:text-slate-400">
          {t('emptyFiltered')}
        </div>
      ) : (
        <>
        {/* Mobile User Management Cards (< lg) */}
        <div className="lg:hidden space-y-2.5">
          {filteredMembers.map((m) => {
            const isSelf = m.id === currentUser.id;
            const isBusy = busyId === m.id;
            const mobileBorderClass =
              m.status === 'suspended'
                ? 'border-rose-200/85 dark:border-rose-900/60'
                : m.status === 'active'
                  ? 'border-emerald-200/85 dark:border-emerald-800/60'
                  : 'border-amber-200/85 dark:border-amber-800/60';
            return (
              <div
                key={`mobile-user-${m.id}`}
                className={`p-3.5 rounded-xl border ${mobileBorderClass} bg-white/90 dark:bg-slate-900/75 space-y-2.5 text-xs`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                      {m.name}
                    </div>
                    <div className="font-mono text-xs text-slate-500 dark:text-slate-400 break-all">
                      {m.memberCode} · {m.email}
                    </div>
                    <div className="font-mono text-xs text-slate-400 dark:text-slate-500">
                      {t('joinedAt', { date: formatShortDate(m.joinedAt) })}
                    </div>
                  </div>
                  <div className="shrink-0">
                    <StatusText status={m.status} />
                  </div>
                </div>

                {isAdmin && (
                  <div className="space-y-2 pt-0.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-500 dark:text-slate-400">
                        {t('colPush')}
                      </span>
                      {m.pushNotifications?.enabled ? (
                        <span
                          title={formatPushTooltip(m)}
                          className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400"
                        >
                          <BellRing className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            {t('pushOn')} · {t('pushDevicesCount', { count: m.pushNotifications.deviceCount })}
                          </span>
                        </span>
                      ) : (
                        <span
                          title={formatPushTooltip(m)}
                          className="inline-flex items-center gap-1 font-medium text-slate-400 dark:text-slate-500"
                        >
                          <BellOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{t('pushOff')}</span>
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {t('assignedRoles')}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('roleForAria', { name: m.name })}>
                        {ALL_USER_ROLES.map((r) => {
                          const assignedRoles = normalizeUserRoles(m.role, m.roles);
                          const hasRole = assignedRoles.includes(r);
                          const locked = isBusy || (isSelf && r === 'admin' && hasRole) || (hasRole && assignedRoles.length <= 1);
                          return (
                            <button
                              key={r}
                              type="button"
                              aria-pressed={hasRole}
                              disabled={locked}
                              onClick={() => toggleMemberRoleInDirectory(m, r)}
                              className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${
                                hasRole
                                  ? r === 'admin'
                                    ? 'bg-emerald-700 text-white border-emerald-700 dark:bg-emerald-600 dark:border-emerald-600'
                                    : 'bg-slate-800 text-white border-slate-800 dark:bg-slate-200 dark:text-slate-900 dark:border-slate-200'
                                  : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                              }`}
                            >
                              {roleLabel(r)}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {m.registrationDetails && (
                        <button
                          type="button"
                          onClick={() => onInspectMember(m)}
                          className="min-h-[40px] flex-1 px-2.5 py-1.5 rounded-lg border border-teal-200 dark:border-teal-900/70 bg-teal-50/60 dark:bg-teal-950/30 text-teal-700 dark:text-teal-300 font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('kyc')}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openEditModal(m)}
                        className="min-h-[40px] flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('edit')}</span>
                      </button>
                      {!isSelf && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              requestAdminPasswordReset({
                                id: m.id,
                                name: m.name,
                                memberCode: m.memberCode,
                                email: m.email,
                              })
                            }
                            className="min-h-[40px] flex-1 px-2.5 py-1.5 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 font-medium inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('resetPwShort')}</span>
                          </button>
                          {m.status === 'pending_activation' ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => showActivationCodesModal(m)}
                              className="min-h-[40px] flex-1 px-2.5 py-1.5 rounded-lg border border-teal-200 dark:border-teal-900/70 bg-teal-50/70 dark:bg-teal-950/30 text-teal-700 dark:text-teal-300 font-medium inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                            >
                              <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t('viewCodes')}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                if (m.status === 'pending_approval') {
                                  requestIssueActivationCodes(m);
                                  return;
                                }
                                const nextStatus: UserStatus =
                                  m.status === 'active' ? 'suspended' : 'active';
                                requestQuickRoleOrStatus(
                                  m,
                                  { status: nextStatus },
                                  nextStatus === 'active'
                                    ? t('activatedMsg', { name: m.name, code: m.memberCode })
                                    : t('suspendedMsg', { name: m.name, code: m.memberCode })
                                );
                              }}
                              className={`min-h-[40px] flex-1 px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer disabled:opacity-50 ${
                                m.status === 'active'
                                  ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/80 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400'
                                  : 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {m.status === 'active'
                                ? t('suspend')
                                : m.status === 'pending_approval'
                                  ? t('issueCodes')
                                  : t('activate')}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => requestDeleteUser(m)}
                            aria-label={t('deleteAria', { name: m.name })}
                            className="min-w-[40px] min-h-[40px] px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/80 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </>
                      )}
                      {isSelf && (
                        <span className="text-xs text-slate-500 dark:text-slate-400 px-2">
                          {t('currentAdmin')}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Desktop Table (>= lg) */}
        <div className="hidden lg:block overflow-x-auto border border-emerald-200/80 dark:border-emerald-800/55 rounded-xl bg-white/55 dark:bg-slate-950/35">
          <table className="w-full text-left border-collapse text-xs sm:text-[13px]">
            <thead>
              <tr className="border-b border-emerald-200/70 dark:border-emerald-800/55 bg-slate-50/90 dark:bg-slate-950/75 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4">{t('colUser')}</th>
                <th className="py-2.5 px-4">{t('colRole')}</th>
                {isAdmin && <th className="py-2.5 px-4">{t('colPush')}</th>}
                <th className="py-2.5 px-4">{t('colStatus')}</th>
                {isAdmin && <th className="py-2.5 px-4 text-right">{t('colManageActions')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredMembers.map((m) => {
                const isSelf = m.id === currentUser.id;
                const isBusy = busyId === m.id;

                return (
                  <tr key={m.id} className="hover:bg-emerald-50/30 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-white text-sm">
                        {m.name}
                      </div>
                      <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {m.memberCode} · {m.email} · {t('joinedAt', { date: formatShortDate(m.joinedAt) })}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      {isAdmin ? (
                        <div
                          className="flex flex-wrap items-center gap-1"
                          role="group"
                          aria-label={t('roleForAria', { name: m.name })}
                        >
                          {ALL_USER_ROLES.map((r) => {
                            const assignedRoles = normalizeUserRoles(m.role, m.roles);
                            const hasRole = assignedRoles.includes(r);
                            const locked =
                              isBusy ||
                              (isSelf && r === 'admin' && hasRole) ||
                              (hasRole && assignedRoles.length <= 1);
                            return (
                              <button
                                key={r}
                                type="button"
                                aria-pressed={hasRole}
                                disabled={locked}
                                onClick={() => toggleMemberRoleInDirectory(m, r)}
                                className={`px-2 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${
                                  hasRole
                                    ? r === 'admin'
                                      ? 'bg-emerald-700 text-white border-emerald-700 dark:bg-emerald-600 dark:border-emerald-600'
                                      : 'bg-slate-800 text-white border-slate-800 dark:bg-slate-200 dark:text-slate-900 dark:border-slate-200'
                                    : 'bg-white dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:text-slate-900 dark:hover:text-white'
                                }`}
                              >
                                {roleLabel(r)}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="font-medium">
                          {rolesLabel(normalizeUserRoles(m.role, m.roles))}
                        </span>
                      )}
                    </td>

                    {isAdmin && (
                      <td className="py-3 px-4 whitespace-nowrap">
                        {m.pushNotifications?.enabled ? (
                          <div
                            title={formatPushTooltip(m)}
                            className="inline-flex flex-col gap-0.5"
                          >
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                              <BellRing className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>{t('pushOn')}</span>
                            </span>
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {t('pushDevicesCount', { count: m.pushNotifications.deviceCount })}
                              {m.pushNotifications.platforms.length > 0
                                ? ` · ${m.pushNotifications.platforms.map((p) => p.toUpperCase()).join(', ')}`
                                : ''}
                            </span>
                          </div>
                        ) : (
                          <span
                            title={formatPushTooltip(m)}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 dark:text-slate-500"
                          >
                            <BellOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{t('pushOff')}</span>
                          </span>
                        )}
                      </td>
                    )}

                    <td className="py-3 px-4">
                      <StatusText status={m.status} />
                    </td>

                    {isAdmin && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {m.registrationDetails && (
                            <button
                              type="button"
                              onClick={() => onInspectMember(m)}
                              title={t('inspectKycTitle')}
                              className="px-2.5 py-1 rounded border border-teal-200 dark:border-teal-900/70 bg-teal-50/60 dark:bg-teal-950/30 text-teal-700 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/40 inline-flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <Eye className="w-3 h-3" aria-hidden="true" />
                              <span>{t('kyc')}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openEditModal(m)}
                            title={t('editUserTitle')}
                            className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Pencil className="w-3 h-3" aria-hidden="true" />
                            <span>{t('edit')}</span>
                          </button>

                          {!isSelf && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                requestAdminPasswordReset({
                                  id: m.id,
                                  name: m.name,
                                  memberCode: m.memberCode,
                                  email: m.email,
                                })
                              }
                              title={t('resetPwTitleTooltip')}
                              className="px-2.5 py-1 rounded border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <KeyRound className="w-3 h-3" aria-hidden="true" />
                              <span>{t('resetPwShort')}</span>
                            </button>
                          )}

                          {!isSelf && (
                            <>
                              {m.status === 'pending_activation' ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => showActivationCodesModal(m)}
                                  title={t('viewCodesTitleTooltip')}
                                  className="px-2.5 py-1 rounded border border-teal-200 dark:border-teal-900/70 bg-teal-50/70 dark:bg-teal-950/30 text-teal-700 dark:text-teal-300 hover:bg-teal-700 hover:text-white font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-all duration-200"
                                >
                                  <KeyRound className="w-3 h-3" aria-hidden="true" />
                                  <span>{t('codes')}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    if (m.status === 'pending_approval') {
                                      requestIssueActivationCodes(m);
                                      return;
                                    }
                                    const nextStatus: UserStatus =
                                      m.status === 'active' ? 'suspended' : 'active';
                                    requestQuickRoleOrStatus(
                                      m,
                                      { status: nextStatus },
                                      nextStatus === 'active'
                                        ? t('activatedMsg', { name: m.name, code: m.memberCode })
                                        : t('suspendedMsg', { name: m.name, code: m.memberCode })
                                    );
                                  }}
                                  className={`px-2.5 py-1 rounded border font-medium cursor-pointer disabled:opacity-50 transition-all duration-200 ${
                                    m.status === 'active'
                                      ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/80 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white hover:border-rose-600 dark:hover:bg-rose-600 dark:hover:text-white'
                                      : 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white hover:border-emerald-600'
                                  }`}
                                >
                                  {m.status === 'active'
                                    ? t('suspend')
                                    : m.status === 'pending_approval'
                                      ? t('issueCodes')
                                      : t('activate')}
                                </button>
                              )}

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => requestDeleteUser(m)}
                                title={t('deleteUserTitleTooltip')}
                                aria-label={t('deleteAria', { name: m.name })}
                                className="p-1.5 rounded border border-rose-200 dark:border-rose-900/70 bg-rose-50/80 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white hover:border-rose-600 dark:hover:bg-rose-600 dark:hover:text-white transition-all duration-200 cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </>
                          )}

                          {isSelf && (
                            <span className="text-xs text-slate-500 dark:text-slate-400 px-1">
                              {t('currentAdmin')}
                            </span>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}

      {/* Modal: Add New User */}
      {portalMounted &&
        createPortal(
          <AnimatePresence>
            {createOpen && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => {
                  if (!createSaving) setCreateOpen(false);
                }}
                className="fixed inset-0 z-[70] flex items-center justify-center pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] bg-slate-950/60 backdrop-blur-xs"
                role="dialog"
                aria-modal="true"
                aria-labelledby="admin-create-user-title"
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.97, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97, y: 8 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  onClick={(e) => e.stopPropagation()}
                  className="bg-white/96 dark:bg-slate-900/96 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800/85 ring-1 ring-inset ring-white/80 dark:ring-white/10 rounded-2xl max-w-xl w-full max-h-[92dvh] overflow-y-auto shadow-[0_24px_60px_-16px_rgba(15,23,42,0.3)]"
                >
            <div className="sticky top-0 z-10 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h4
                  id="admin-create-user-title"
                  className="text-base font-semibold text-slate-900 dark:text-white"
                >
                  {t('createModalTitle')}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label={t('closeModalAria')}
                className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer inline-flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateUserSubmit} className="p-4 sm:p-6 space-y-4 text-xs sm:text-[13px]">
              {createForm.roles.length === 1 && createForm.roles[0] === 'admin' ? (
                <p className="rounded-xl border border-amber-200/85 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                  {t('adminOnlyAutoIdNote')}
                </p>
              ) : (
                <p className="rounded-xl border border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-900 dark:text-emerald-200">
                  {t('memberIdAutoRangeNote')}
                </p>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('fullName')}
                  </label>
                  <input
                    type="text"
                    required
                    value={createForm.name}
                    onChange={(e) => setCreateForm((p) => ({ ...p, name: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('emailAddress')}
                  </label>
                  <input
                    type="email"
                    dir="ltr"
                    required
                    value={createForm.email}
                    onChange={(e) => setCreateForm((p) => ({ ...p, email: e.target.value }))}
                    className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('secondaryEmailLabel')}
                  </label>
                  <input
                    type="email"
                    dir="ltr"
                    value={createForm.secondaryEmail}
                    onChange={(e) =>
                      setCreateForm((p) => ({ ...p, secondaryEmail: e.target.value }))
                    }
                    placeholder={t('secondaryEmailPlaceholder')}
                    className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('initialPassword')}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={createForm.password}
                    onChange={(e) => setCreateForm((p) => ({ ...p, password: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                  />
                </div>
                <div className="sm:col-span-2 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300">
                      {t('assignedRoles')}
                    </label>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {t('rolesAssignedCount', { count: createForm.roles.length })}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {ALL_USER_ROLES.map((r) => {
                      const checked = createForm.roles.includes(r);
                      return (
                        <label
                          key={r}
                          className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-medium flex items-center gap-2 cursor-pointer transition-colors ${
                            checked
                              ? 'border-emerald-600 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setCreateRoleError(null);
                              setCreateForm((p) => {
                                const exists = p.roles.includes(r);
                                const nextRoles = exists
                                  ? p.roles.filter((x) => x !== r)
                                  : normalizeUserRoles(r, [...p.roles, r]);
                                return { ...p, roles: nextRoles };
                              });
                            }}
                            className="w-4 h-4 accent-emerald-600 rounded"
                          />
                          <span className="truncate">{roleLabel(r)}</span>
                        </label>
                      );
                    })}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('multiRoleHint')}
                  </p>
                  {createRoleError && (
                    <p className="text-xs font-medium text-rose-600 dark:text-rose-400" role="alert">
                      {createRoleError}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('status')}
                  </label>
                  <select
                    value={createForm.status}
                    onChange={(e) =>
                      setCreateForm((p) => ({ ...p, status: e.target.value as UserStatus }))
                    }
                    className="w-full px-2.5 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                  >
                    <option value="active">{t('filterActive')}</option>
                    <option value="pending_approval">{t('statusPending')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('mobileNumber')}
                  </label>
                  <input
                    type="tel"
                    value={createForm.mobile}
                    onChange={(e) => setCreateForm((p) => ({ ...p, mobile: e.target.value }))}
                    className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('occupation')}
                  </label>
                  <input
                    type="text"
                    value={createForm.occupation}
                    onChange={(e) => setCreateForm((p) => ({ ...p, occupation: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('companyOrg')}
                </label>
                <input
                  type="text"
                  value={createForm.companyOrganization}
                  onChange={(e) =>
                    setCreateForm((p) => ({ ...p, companyOrganization: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('presentAddress')}
                </label>
                <input
                  type="text"
                  value={createForm.presentAddress}
                  onChange={(e) =>
                    setCreateForm((p) => ({ ...p, presentAddress: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                />
              </div>

              <div className="pt-2 grid grid-cols-2 sm:flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="min-h-[44px] sm:min-h-0 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                >
                  {tCommon('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={createSaving}
                  className="min-h-[44px] sm:min-h-0 justify-center px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 text-white font-medium shadow-sm shadow-emerald-600/20 hover:shadow-md transition-all duration-150 active:scale-[0.98] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{createSaving ? t('creatingUser') : t('createUserBtn')}</span>
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
          </AnimatePresence>,
          document.body
        )}

      {/* Modal: Edit Existing User */}
      {portalMounted &&
        createPortal(
          <AnimatePresence>
            {editingMember && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => {
                  if (!editSaving) setEditingMember(null);
                }}
                className="fixed inset-0 z-[70] flex items-center justify-center pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] bg-slate-950/60 backdrop-blur-xs"
                role="dialog"
                aria-modal="true"
                aria-labelledby="admin-edit-user-title"
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.97, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97, y: 8 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  onClick={(e) => e.stopPropagation()}
                  className="bg-white/96 dark:bg-slate-900/96 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800/85 ring-1 ring-inset ring-white/80 dark:ring-white/10 rounded-2xl max-w-xl w-full max-h-[92dvh] overflow-y-auto shadow-[0_24px_60px_-16px_rgba(15,23,42,0.3)]"
                >
            <div className="sticky top-0 z-10 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h4
                  id="admin-edit-user-title"
                  className="text-base font-semibold text-slate-900 dark:text-white truncate"
                >
                  {t('editModalTitle', {
                    name: editingMember.name,
                    code: editingMember.memberCode,
                  })}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                aria-label={t('closeModalAria')}
                className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer inline-flex items-center justify-center shrink-0 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleEditUserSubmit} className="p-4 sm:p-6 space-y-4 text-xs sm:text-[13px]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('fullName')}
                  </label>
                  <input
                    type="text"
                    required
                    value={editForm.name}
                    onChange={(e) => setEditForm((p) => ({ ...p, name: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                {(() => {
                  const editWasAdminOnly = isAdminOnlyUser({
                    role: editingMember.role,
                    roles: editingMember.roles,
                  });
                  const editWillBeAdminOnly =
                    editForm.roles.length === 1 && editForm.roles[0] === 'admin';
                  const editSwitchingPool = editWasAdminOnly !== editWillBeAdminOnly;
                  return (
                    <div>
                      <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {t('memberAccountIdLabel')}
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        required={!editSwitchingPool}
                        minLength={editSwitchingPool ? undefined : 3}
                        maxLength={32}
                        placeholder={
                          !editWasAdminOnly && editWillBeAdminOnly
                            ? t('adminOnlyAutoAssignedPlaceholder')
                            : t('memberAccountIdPlaceholder')
                        }
                        value={editForm.memberCode}
                        onChange={(e) => {
                          setEditMemberCodeError(null);
                          const nextValue = e.target.value.toUpperCase();
                          setEditForm((p) => ({ ...p, memberCode: nextValue }));
                        }}
                        className="w-full px-3 py-2 text-sm font-mono uppercase rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      {!editWasAdminOnly && editWillBeAdminOnly ? (
                        <p className="mt-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          {t('adminOnlyEditAutoHint', { code: editingMember.memberCode })}
                        </p>
                      ) : editWasAdminOnly && !editWillBeAdminOnly ? (
                        <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                          {t('adminOnlyFromEditHint', { code: editingMember.memberCode })}
                        </p>
                      ) : editWasAdminOnly && editWillBeAdminOnly ? (
                        <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                          {t('adminOnlyIdHiddenNote')}
                        </p>
                      ) : (
                        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          {t('memberAccountIdHint')}
                        </p>
                      )}
                      {editMemberCodeError && (
                        <p className="mt-1 text-xs font-medium text-rose-600 dark:text-rose-400" role="alert">
                          {editMemberCodeError}
                        </p>
                      )}
                    </div>
                  );
                })()}
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('emailAddress')}
                  </label>
                  <input
                    type="email"
                    dir="ltr"
                    required
                    value={editForm.email}
                    onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('secondaryEmailLabel')}
                  </label>
                  <input
                    type="email"
                    dir="ltr"
                    value={editForm.secondaryEmail}
                    onChange={(e) => setEditForm((p) => ({ ...p, secondaryEmail: e.target.value }))}
                    placeholder={t('secondaryEmailPlaceholder')}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="sm:col-span-2 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300">
                      {t('assignedRoles')}
                    </label>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {t('rolesAssignedCount', { count: editForm.roles.length })}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {ALL_USER_ROLES.map((r) => {
                      const checked = editForm.roles.includes(r);
                      const selfLockedAdmin =
                        editingMember.id === currentUser.id && r === 'admin' && checked;
                      return (
                        <label
                          key={r}
                          className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors ${
                            selfLockedAdmin ? 'opacity-75 cursor-not-allowed' : 'cursor-pointer'
                          } ${
                            checked
                              ? 'border-emerald-600 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={selfLockedAdmin}
                            checked={checked}
                            onChange={() => {
                              if (selfLockedAdmin) return;
                              setEditRoleError(null);
                              setEditMemberCodeError(null);
                              setEditForm((p) => {
                                const exists = p.roles.includes(r);
                                const nextRoles = exists
                                  ? p.roles.filter((x) => x !== r)
                                  : normalizeUserRoles(r, [...p.roles, r]);
                                const origAdminOnly = isAdminOnlyUser({
                                  role: editingMember.role,
                                  roles: editingMember.roles,
                                });
                                const nextAdminOnly =
                                  nextRoles.length === 1 && nextRoles[0] === 'admin';
                                const origCode = editingMember.memberCode.trim().toUpperCase();
                                const curCode = p.memberCode.trim().toUpperCase();
                                let nextMemberCode = p.memberCode;
                                if (origAdminOnly !== nextAdminOnly && curCode === origCode) {
                                  nextMemberCode = '';
                                } else if (origAdminOnly === nextAdminOnly && curCode === '') {
                                  nextMemberCode = editingMember.memberCode;
                                }
                                return { ...p, roles: nextRoles, memberCode: nextMemberCode };
                              });
                            }}
                            className="w-4 h-4 accent-emerald-600 rounded"
                          />
                          <span className="truncate">{roleLabel(r)}</span>
                        </label>
                      );
                    })}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('multiRoleHint')}
                  </p>
                  {editRoleError && (
                    <p className="text-xs font-medium text-rose-600 dark:text-rose-400" role="alert">
                      {editRoleError}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('accountStatus')}
                  </label>
                  <select
                    disabled={editingMember.id === currentUser.id}
                    value={editForm.status}
                    onChange={(e) =>
                      setEditForm((p) => ({ ...p, status: e.target.value as UserStatus }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                  >
                    <option value="active">{t('statusActiveVerified')}</option>
                    <option value="pending_approval">{t('statusPendingApproval')}</option>
                    <option value="pending_activation">{t('statusPendingActivation')}</option>
                    <option value="suspended">{t('filterSuspended')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('mobileNumber')}
                  </label>
                  <input
                    type="tel"
                    value={editForm.mobile}
                    onChange={(e) => setEditForm((p) => ({ ...p, mobile: e.target.value }))}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('occupation')}
                  </label>
                  <input
                    type="text"
                    value={editForm.occupation}
                    onChange={(e) => setEditForm((p) => ({ ...p, occupation: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('companyOrg')}
                </label>
                <input
                  type="text"
                  value={editForm.companyOrganization}
                  onChange={(e) =>
                    setEditForm((p) => ({ ...p, companyOrganization: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('presentAddress')}
                  </label>
                  <input
                    type="text"
                    value={editForm.presentAddress}
                    onChange={(e) => setEditForm((p) => ({ ...p, presentAddress: e.target.value }))}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t('permanentAddress')}
                  </label>
                  <input
                    type="text"
                    value={editForm.permanentAddress}
                    onChange={(e) =>
                      setEditForm((p) => ({ ...p, permanentAddress: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {t('resetPasswordOptional')}
                </label>
                <input
                  type="password"
                  minLength={6}
                  placeholder={t('keepExistingPasswordPlaceholder')}
                  value={editForm.password}
                  onChange={(e) => setEditForm((p) => ({ ...p, password: e.target.value }))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="pt-2 grid grid-cols-2 sm:flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  className="min-h-[44px] sm:min-h-0 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                >
                  {tCommon('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="min-h-[44px] sm:min-h-0 justify-center px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 text-white font-medium shadow-sm shadow-emerald-600/20 hover:shadow-md transition-all duration-150 active:scale-[0.98] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{editSaving ? t('savingChanges') : t('saveUserChangesBtn')}</span>
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
          </AnimatePresence>,
          document.body
        )}
      <ActionModal
        open={modal !== null}
        mode={modal?.mode || 'notice'}
        tone={modal?.tone || 'emerald'}
        title={modal?.title || ''}
        description={modal?.description || ''}
        details={modal?.details}
        customContent={modal?.mode === 'notice' ? modal.customContent : undefined}
        confirmLabel={modal?.mode === 'confirm' ? modal.confirmLabel : t('okGotIt')}
        inputLabel={modal?.mode === 'confirm' ? modal.inputLabel : undefined}
        inputPlaceholder={modal?.mode === 'confirm' ? modal.inputPlaceholder : undefined}
        inputRequired={modal?.mode === 'confirm' ? modal.inputRequired : false}
        initialInputValue={modal?.mode === 'confirm' ? modal.initialInputValue : ''}
        busy={modalBusy}
        onConfirm={
          modal?.mode === 'confirm'
            ? async (inputValue: string) => {
                setModalBusy(true);
                try {
                  await modal.run(inputValue);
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
      <AdminPasswordResetModal
        target={resetTarget}
        onClose={() => setResetTarget(null)}
        onCompleted={async () => {
          await Promise.all([loadResetRequests(), onRefreshAll()]);
        }}
      />
      <AdminDeleteMemberOtpModal
        target={deleteTarget}
        adminEmail={currentUser.email}
        onClose={() => setDeleteTarget(null)}
        onDeleted={async (nextMembers, target) => {
          onMembersUpdated(nextMembers);
          await onRefreshAll();
          setModal({
            mode: 'notice',
            tone: 'emerald',
            title: t('userRemovedTitle'),
            description: t('userRemovedDesc', { name: target.name, code: target.memberCode }),
          });
        }}
      />
    </section>
  );
}
