'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import type { AppLocale } from '../../i18n/config.ts';
import type { MemberSummary, PublicUser } from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { downloadMembershipApplicationPdf } from '../../utils/applicationFormPdf.ts';
import { formatDateTime, isPdfFileUrl } from '../../utils/format.ts';
import { toSafeHref } from '../../utils/safeUrl.ts';

import { ActionModal, type ActionModalDetailItem } from '../forms/ActionModal.tsx';
import {
  AdminDeleteMemberOtpModal,
  type DeleteMemberOtpTarget,
} from '../admin/AdminDeleteMemberOtpModal.tsx';
import { NomineeDetailsList } from './NomineeDetailsList.tsx';
import { useToast } from '../layout/ToastProvider.tsx';

type RegModalState =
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
    };

type QueueFilter = 'all' | 'pending_approval' | 'pending_activation';

interface PendingRegistrationsViewProps {
  user: PublicUser;
  onRefresh: () => Promise<void>;
}

export function PendingRegistrationsView({ user, onRefresh }: PendingRegistrationsViewProps) {
  const locale = useLocale() as AppLocale;
  const t = useTranslations('Admin.approving');
  const toast = useToast();
  const tAdmin = useTranslations('Admin');
  const tCommon = useTranslations('Common');
  const isAdmin = user.role === 'admin';

  const [registrations, setRegistrations] = useState<MemberSummary[]>([]);
  const [suggestedNextMemberCode, setSuggestedNextMemberCode] = useState('AC002');
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [busyAction, setBusyAction] = useState<{
    id: string;
    type: 'approve' | 'reject' | 'resend';
  } | null>(null);
  const [downloadingPdfId, setDownloadingPdfId] = useState<string | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [modal, setModal] = useState<RegModalState | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [deleteTargetMeta, setDeleteTargetMeta] = useState<{
    target: DeleteMemberOtpTarget;
    isAwaitingActivation: boolean;
  } | null>(null);

  async function handleDownloadApplicantPdf(applicant: MemberSummary) {
    if (!applicant.registrationDetails || downloadingPdfId) return;
    setDownloadingPdfId(applicant.id);
    try {
      await downloadMembershipApplicationPdf({
        applicantName: applicant.name,
        email: applicant.email,
        memberCode: applicant.activationCredentials?.memberCode || applicant.memberCode,
        status: applicant.status,
        submittedAt: applicant.joinedAt,
        registrationDetails: applicant.registrationDetails,
        locale,
      });
    } finally {
      setDownloadingPdfId(null);
    }
  }

  function showNotice(
    tone: 'emerald' | 'amber' | 'red' | 'slate',
    title: string,
    description: string,
    details?: ActionModalDetailItem[]
  ) {
    setModal({ mode: 'notice', tone, title, description, details });
  }

  async function handleCopyText(key: string, value: string) {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(value);
        setCopiedKey(key);
        setTimeout(() => {
          setCopiedKey((prev) => (prev === key ? null : prev));
        }, 2000);
      }
    } catch {
      // ignore clipboard restrictions
    }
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

  const tRef = useRef(t);
  tRef.current = t;

  const loadPendingRegistrations = useCallback(async () => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await api.getPendingRegistrations();
      setRegistrations(res.registrations);
      if (res.suggestedNextMemberCode) {
        setSuggestedNextMemberCode(res.suggestedNextMemberCode);
      }
    } catch (err) {
      showNotice(
        'red',
        tRef.current('loadFailedTitle'),
        err instanceof Error ? err.message : tRef.current('loadFailedDesc')
      );
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadPendingRegistrations();
  }, [loadPendingRegistrations]);

  function confirmApprove(member: MemberSummary) {
    const reg = member.registrationDetails;
    const defaultMemberCode = suggestedNextMemberCode || 'AC002';
    setModal({
      mode: 'confirm',
      tone: 'emerald',
      title: t('approveConfirmTitle', { name: member.name }),
      description: t('approveConfirmDesc'),
      details: [
        { label: t('applicant'), value: member.name },
        { label: t('email'), value: member.email },
        ...(reg?.nid ? [{ label: t('nid'), value: reg.nid }] : []),
        ...(reg?.mobile ? [{ label: t('mobile'), value: reg.mobile }] : []),
      ],
      inputLabel: t('memberIdInputLabel'),
      inputPlaceholder: t('memberIdInputPlaceholder'),
      inputRequired: true,
      initialInputValue: defaultMemberCode,
      confirmLabel: t('generateAndSend'),
      run: async (memberCodeInput: string) => {
        setBusyAction({ id: member.id, type: 'approve' });
        try {
          const res = await api.issueMemberActivation(member.id, {
            memberCode: memberCodeInput.trim() || undefined,
          });
          setRegistrations(res.registrations);
          if (res.suggestedNextMemberCode) {
            setSuggestedNextMemberCode(res.suggestedNextMemberCode);
          }
          await onRefresh();
          showNotice(
            'emerald',
            t('codesIssuedTitle'),
            res.emailSent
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
            [
              { label: t('applicant'), value: member.name },
              { label: tAdmin('officialMemberId'), value: res.memberCode },
              { label: tAdmin('activationOtp'), value: t('otpPrivateEmailOnly') },
              {
                label: t('emailDispatch'),
                value: res.emailSent
                  ? t('sentToEmail', { email: member.email })
                  : t('notDeliveredPhone'),
              },
            ]
          );
        } finally {
          setBusyAction(null);
        }
      },
    });
  }

  async function handleResendEmail(member: MemberSummary) {
    setBusyAction({ id: member.id, type: 'resend' });
    try {
      const res = await api.resendActivationEmail(member.id);
      setRegistrations(res.registrations);
      await onRefresh();
      showNotice(
        res.emailSent ? 'emerald' : 'amber',
        res.emailSent ? t('emailResentTitle') : t('emailDeliveryFailedTitle'),
        res.emailSent
          ? t('emailResentDesc', { code: res.memberCode, email: member.email })
          : t('emailResendFailedDesc', {
              email: member.email,
              reason: res.emailReason ? ` (${res.emailReason})` : '',
            }),
        [
          { label: tAdmin('officialMemberId'), value: res.memberCode },
          { label: tAdmin('activationOtp'), value: t('otpPrivateEmailOnly') },
        ]
      );
    } catch (err) {
      showNotice(
        'red',
        t('resendFailedTitle'),
        err instanceof Error ? err.message : t('resendFailedDesc')
      );
    } finally {
      setBusyAction(null);
    }
  }

  function confirmReject(member: MemberSummary) {
    const reg = member.registrationDetails;
    const isAwaitingActivation = member.status === 'pending_activation';
    setDeleteTargetMeta({
      isAwaitingActivation,
      target: {
        id: member.id,
        name: member.name,
        memberCode: member.memberCode,
        email: member.email,
        isPending: true,
        title: isAwaitingActivation
          ? t('cancelUnactivatedTitle', { name: member.name })
          : t('rejectAppTitle', { name: member.name }),
        description: isAwaitingActivation ? t('cancelUnactivatedDesc') : t('rejectAppDesc'),
        details: [
          { label: t('applicant'), value: `${member.name} (${member.memberCode})` },
          { label: t('email'), value: member.email },
          ...(reg?.nid ? [{ label: t('nid'), value: reg.nid }] : []),
        ],
        confirmLabel: isAwaitingActivation ? t('removeUnactivatedBtn') : t('rejectAppBtn'),
      },
    });
  }

  const pendingReviewCount = useMemo(
    () => registrations.filter((m) => m.status === 'pending_approval').length,
    [registrations]
  );
  const awaitingActivationCount = useMemo(
    () => registrations.filter((m) => m.status === 'pending_activation').length,
    [registrations]
  );

  const filteredRegistrations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return registrations.filter((m) => {
      if (queueFilter !== 'all' && m.status !== queueFilter) return false;
      if (!q) return true;
      const reg = m.registrationDetails;
      const act = m.activationCredentials;
      return (
        m.name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        m.memberCode.toLowerCase().includes(q) ||
        (act?.memberCode || '').toLowerCase().includes(q) ||
        (reg?.digitalAgreement?.agreementId || '').toLowerCase().includes(q) ||
        (reg?.nid || '').toLowerCase().includes(q) ||
        (reg?.mobile || '').toLowerCase().includes(q) ||
        (reg?.referenceMemberName || '').toLowerCase().includes(q) ||
        (reg?.occupation || '').toLowerCase().includes(q) ||
        (reg?.companyOrganization || '').toLowerCase().includes(q) ||
        (reg?.presentAddress || '').toLowerCase().includes(q) ||
        (reg?.permanentAddress || '').toLowerCase().includes(q) ||
        (reg?.nominees || []).some(
          (n) =>
            n.name.toLowerCase().includes(q) ||
            n.nidOrBirthReg.toLowerCase().includes(q) ||
            (n.mobile || '').toLowerCase().includes(q) ||
            n.relation.toLowerCase().includes(q)
        )
      );
    });
  }, [registrations, searchQuery, queueFilter]);

  if (!isAdmin) {
    return (
      <section className="bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border border-slate-200/85 dark:border-slate-800/85 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-6 sm:p-8 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {t('adminRequiredTitle')}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {t('adminRequiredDesc')}
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      className="space-y-6"
    >
      {/* Header & Controls */}
      <section className="amanah-card-amber backdrop-blur-xl border border-amber-200/85 dark:border-amber-800/60 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-4 sm:p-6 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] transition-all duration-200">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
              <UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('eyebrow')}</span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
              {t('heading')}{' '}
              <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                ({registrations.length})
              </span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {t('subtitle')}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 shrink-0 w-full lg:w-auto">
            <div className="relative flex-1 sm:flex-none">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('searchPlaceholder')}
                aria-label={t('searchAria')}
                className="w-full sm:w-64 min-h-[44px] sm:min-h-0 pl-8 pr-3 py-2 text-sm sm:text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
              />
            </div>

            <button
              type="button"
              onClick={() => void loadPendingRegistrations()}
              disabled={loading}
              className="min-h-[44px] sm:min-h-0 justify-center px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-950/80 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{t('refreshQueue')}</span>
            </button>
          </div>
        </div>

        {/* Segmented Queue Filter Bar */}
        <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-slate-200/70 dark:border-slate-800">
          {(
            [
              { id: 'all', label: t('filterAll'), count: registrations.length },
              { id: 'pending_approval', label: t('filterPending'), count: pendingReviewCount },
              {
                id: 'pending_activation',
                label: t('filterAwaiting'),
                count: awaitingActivationCount,
              },
            ] as const
          ).map((tab) => {
            const active = queueFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setQueueFilter(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-xs'
                    : 'bg-white/95 dark:bg-slate-900/90 text-slate-600 dark:text-slate-300 border border-slate-200/85 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono tabular-nums opacity-80">({tab.count})</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Loading / Empty / Registration Cards */}
      {loading ? (
        <div className="space-y-4">
          {[1, 2].map((item) => (
            <div key={item} className="bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border border-amber-200/75 dark:border-amber-800/55 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-6 space-y-4 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <Skeleton width={56} height={56} borderRadius={8} />
                  <div>
                    <Skeleton width={180} height={18} />
                    <Skeleton width={240} height={12} className="mt-1" />
                  </div>
                </div>
                <div className="flex gap-2">
                  <Skeleton width={90} height={34} borderRadius={8} />
                  <Skeleton width={90} height={34} borderRadius={8} />
                </div>
              </div>
              <Skeleton height={110} />
            </div>
          ))}
        </div>
      ) : registrations.length === 0 ? (
        <section className="amanah-card-emerald backdrop-blur-xl border border-emerald-200/85 dark:border-emerald-800/60 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-8 text-center space-y-2 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
          </div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            {t('emptyTitle')}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('emptyDesc')}
          </p>
        </section>
      ) : filteredRegistrations.length === 0 ? (
        <section className="bg-white/95 dark:bg-slate-900/92 backdrop-blur-xl border border-amber-200/80 dark:border-amber-800/60 ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl p-8 text-center space-y-2 shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)]">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            {t('noMatchTitle')}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('noMatchDesc')}
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setQueueFilter('all');
            }}
            className="mt-2 px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer transition-colors"
          >
            {t('resetFilters')}
          </button>
        </section>
      ) : (
        <div className="space-y-4">
          {filteredRegistrations.map((applicant, idx) => {
            const reg = applicant.registrationDetails;
            const act = applicant.activationCredentials;
            const isAwaitingActivation = applicant.status === 'pending_activation';
            const photoUrl = reg?.photoUrl || applicant.photoUrl;
            const nidFrontUrl = reg?.nidFrontUrl;
            const nidBackUrl = reg?.nidBackUrl;
            const signatureUrl = reg?.signatureUrl;
            const agreementUrl = reg?.agreementPhotoUrl;
            const social = reg?.socialMedia;
            const hasSocial = Boolean(social?.whatsapp || social?.facebook || social?.linkedin);
            const bank = reg?.primaryBankInfo;
            const hasBankInfo = Boolean(
              bank?.bankName || bank?.branchName || bank?.accountName || bank?.accountNo
            );
            const isBusy = busyAction?.id === applicant.id;
            const photoKey = `photo-${applicant.id}`;
            const nidFrontKey = `nid-front-${applicant.id}`;
            const nidBackKey = `nid-back-${applicant.id}`;
            const signatureKey = `signature-${applicant.id}`;
            const agreementKey = `agreement-${applicant.id}`;
            const cardHueClass = isAwaitingActivation
              ? 'bg-white/95 dark:bg-slate-900/92 border-teal-200/85 dark:border-teal-800/60'
              : idx % 2 === 0
                ? 'amanah-card-emerald border-emerald-200/85 dark:border-emerald-800/60'
                : 'amanah-card-amber border-amber-200/85 dark:border-amber-800/60';

            return (
              <article
                key={applicant.id}
                className={`${cardHueClass} backdrop-blur-xl border ring-1 ring-inset ring-white/75 dark:ring-white/5 rounded-2xl overflow-hidden shadow-[0_6px_28px_-14px_rgba(15,23,42,0.09)] dark:shadow-[0_10px_30px_-14px_rgba(0,0,0,0.45)] hover:-translate-y-0.5 hover:shadow-md transition-all duration-200`}
              >
                {/* Applicant Header & Primary Approve / Reject Actions */}
                <div className="p-3.5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-3.5 sm:gap-4 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-start gap-4 min-w-0">
                    {toSafeHref(photoUrl) && !brokenImages[photoKey] ? (
                      <a
                        href={toSafeHref(photoUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={t('openPhotoTitle')}
                        className="w-14 h-14 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800 block"
                      >
                        <img
                          src={photoUrl}
                          alt={t('portraitAlt', { name: applicant.name })}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setBrokenImages((prev) => ({ ...prev, [photoKey]: true }))
                          }
                          className="w-full h-full object-cover"
                        />
                      </a>
                    ) : (
                      <div className="w-14 h-14 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-sm font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                        {applicant.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}

                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                          {applicant.name}
                        </h3>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {act?.memberCode || applicant.memberCode}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        {isAwaitingActivation ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400">
                            <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t('awaitingMemberActivation')}</span>
                          </span>
                        ) : (
                          <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                            {t('pendingAdminReview')}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono">
                        <span>{applicant.email}</span>
                        {(applicant.authProvider === 'google' ||
                          applicant.authProvider === 'both') && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans font-medium text-emerald-700 dark:text-emerald-400">
                              {t('googleVerified')}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{t('appliedAt', { date: formatDateTime(applicant.joinedAt) })}</span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 shrink-0 w-full md:w-auto">
                    {reg && (
                      <button
                        type="button"
                        disabled={downloadingPdfId === applicant.id}
                        onClick={() => void handleDownloadApplicantPdf(applicant)}
                        className="col-span-2 sm:col-span-1 min-h-[44px] sm:min-h-0 justify-center px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        {downloadingPdfId === applicant.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {downloadingPdfId === applicant.id
                            ? t('generatingPdf')
                            : t('downloadApplicationPdf')}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy || modalBusy}
                      onClick={() => confirmReject(applicant)}
                      className="min-h-[44px] sm:min-h-0 justify-center px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/80 dark:bg-rose-950/30 text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-600 hover:text-white hover:border-rose-600 dark:hover:bg-rose-600 dark:hover:text-white shadow-xs hover:shadow-sm inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-all duration-150 active:scale-[0.98]"
                    >
                      <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {isBusy && busyAction?.type === 'reject'
                          ? t('removing')
                          : isAwaitingActivation
                            ? t('remove')
                            : t('reject')}
                      </span>
                    </button>

                    {isAwaitingActivation ? (
                      <button
                        type="button"
                        disabled={isBusy || modalBusy}
                        onClick={() => void handleResendEmail(applicant)}
                        className="min-h-[44px] sm:min-h-0 justify-center px-4 py-2 rounded-xl border border-teal-200 dark:border-teal-800/80 bg-teal-50/80 dark:bg-teal-950/40 text-xs font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-600 hover:text-white dark:hover:bg-teal-600 dark:hover:text-white shadow-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-all duration-150 active:scale-[0.98]"
                      >
                        <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {isBusy && busyAction?.type === 'resend' ? t('sending') : t('resendEmail')}
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy || modalBusy}
                        onClick={() => confirmApprove(applicant)}
                        className="min-h-[44px] sm:min-h-0 justify-center px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-medium shadow-sm shadow-emerald-700/20 hover:shadow-md inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-all duration-150 active:scale-[0.98]"
                      >
                        <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {isBusy && busyAction?.type === 'approve'
                            ? t('issuingCodes')
                            : t('approveIssueCodes')}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Activation Status & Manual Email Resend (OTP hidden from admins) */}
                {isAwaitingActivation && act && (
                  <div className="px-3.5 sm:px-6 py-4 bg-teal-50/60 dark:bg-teal-950/30 border-b border-teal-200/70 dark:border-teal-900/60 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-teal-800 dark:text-teal-300">
                        <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{t('codesLookupHeader')}</span>
                      </div>
                      <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {t('issuedBy', {
                          name: act.issuedByName,
                          date: formatDateTime(act.issuedAt),
                        })}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="rounded-lg bg-white/90 dark:bg-slate-950/75 px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
                            {tAdmin('officialMemberId')}
                          </div>
                          <div className="font-mono tabular-nums text-sm font-bold text-emerald-700 dark:text-emerald-400 mt-0.5 truncate">
                            {act.memberCode}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(`code-${applicant.id}`, act.memberCode)}
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                          title={tAdmin('copyMemberId')}
                        >
                          {copiedKey === `code-${applicant.id}` ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      <div className="rounded-lg bg-white/90 dark:bg-slate-950/75 px-3.5 py-2.5 flex items-center gap-2.5">
                        <Lock
                          className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="text-xs uppercase tracking-wider font-medium text-slate-500 dark:text-slate-400">
                            {tAdmin('activationOtp')}
                          </div>
                          <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-0.5">
                            {t('otpPrivateEmailOnly')}
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg bg-white/90 dark:bg-slate-950/75 px-3.5 py-2.5 flex flex-col justify-between gap-2">
                        <div className="text-xs text-slate-600 dark:text-slate-400">
                          {act.emailSent ? (
                            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                              {t('emailSentLabel')}
                              {act.emailSentAt ? ` · ${formatDateTime(act.emailSentAt)}` : ''}
                            </span>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400 font-medium">
                              {t('emailNotDelivered')}
                              {act.emailError ? ` (${act.emailError})` : ''}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleResendEmail(applicant)}
                          className="w-full py-1.5 px-2.5 rounded-md border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-xs font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-100/80 dark:hover:bg-teal-900/50 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                        >
                          <Mail className="w-3 h-3" aria-hidden="true" />
                          <span>
                            {isBusy && busyAction?.type === 'resend'
                              ? t('sending')
                              : t('resendEmail')}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Full KYC Details & Verification Attachments (Flat Grid, Hairline Dividers) */}
                <div className="p-3.5 sm:p-6 grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6">
                  {reg ? (
                    <dl className="xl:col-span-8 grid grid-cols-2 lg:grid-cols-3 gap-x-4 sm:gap-x-6 gap-y-3 sm:gap-y-4 text-xs sm:text-[13px]">
                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">{t('nid')}</dt>
                        <dd className="mt-1 font-mono font-semibold tabular-nums text-slate-900 dark:text-white break-all">
                          {reg.nid}
                        </dd>
                      </div>

                      <div>
                        <dt className="text-slate-600 dark:text-slate-400">{t('mobileNumber')}</dt>
                        <dd className="mt-1 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                          {reg.mobile}
                        </dd>
                      </div>

                      {reg.secondaryEmail && (
                        <div>
                          <dt className="text-slate-600 dark:text-slate-400">
                            {t('secondaryEmail')}
                          </dt>
                          <dd className="mt-1 font-mono font-semibold text-slate-900 dark:text-white break-all">
                            {reg.secondaryEmail}
                          </dd>
                        </div>
                      )}

                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">{t('dob')}</dt>
                        <dd className="mt-1 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                          {reg.dateOfBirth}
                        </dd>
                      </div>

                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">
                          {t('referenceMember')}
                        </dt>
                        <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                          {reg.referenceMemberName}
                        </dd>
                      </div>

                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">{t('occupation')}</dt>
                        <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                          {reg.occupation}
                        </dd>
                      </div>

                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">
                          {t('companyOrg')}
                        </dt>
                        <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                          {reg.companyOrganization}
                        </dd>
                      </div>

                      {reg.nameBn && (
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">নাম (বাংলা)</dt>
                          <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                            {reg.nameBn}
                          </dd>
                        </div>
                      )}

                      {reg.fatherName && (
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">{t('fatherName')}</dt>
                          <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                            <div>{reg.fatherName}</div>
                            {reg.fatherNameBn && (
                              <div className="text-xs font-normal text-slate-600 dark:text-slate-300">
                                {reg.fatherNameBn}
                              </div>
                            )}
                          </dd>
                        </div>
                      )}

                      {reg.motherName && (
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">{t('motherName')}</dt>
                          <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                            <div>{reg.motherName}</div>
                            {reg.motherNameBn && (
                              <div className="text-xs font-normal text-slate-600 dark:text-slate-300">
                                {reg.motherNameBn}
                              </div>
                            )}
                          </dd>
                        </div>
                      )}

                      {reg.gender && (
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">{t('gender')}</dt>
                          <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                            {reg.gender === 'male'
                              ? t('genderMale')
                              : reg.gender === 'female'
                                ? t('genderFemale')
                                : t('genderOther')}
                          </dd>
                        </div>
                      )}

                      {reg.maritalStatus && (
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">{t('maritalStatus')}</dt>
                          <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                            {reg.maritalStatus === 'single'
                              ? t('maritalSingle')
                              : reg.maritalStatus === 'married'
                                ? t('maritalMarried')
                                : reg.maritalStatus === 'widowed'
                                  ? t('maritalWidowed')
                                  : t('maritalDivorced')}
                          </dd>
                        </div>
                      )}

                      {(reg.spouseName || reg.spouseNameBn) && (
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">{t('spouseName')}</dt>
                          <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                            {reg.spouseName && <div>{reg.spouseName}</div>}
                            {reg.spouseNameBn && (
                              <div className="text-xs font-normal text-slate-600 dark:text-slate-300">
                                {reg.spouseNameBn}
                              </div>
                            )}
                          </dd>
                        </div>
                      )}

                      <div className="col-span-2 lg:col-span-3 pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">{t('presentAddress')}</dt>
                          <dd className="mt-1 text-slate-900 dark:text-slate-100 leading-relaxed">
                            {reg.presentAddress}
                          </dd>
                        </div>

                        <div>
                          <dt className="text-slate-500 dark:text-slate-400">{t('permanentAddress')}</dt>
                          <dd className="mt-1 text-slate-900 dark:text-slate-100 leading-relaxed">
                            {reg.permanentAddress}
                          </dd>
                        </div>
                      </div>

                      {hasBankInfo && (
                        <div className="col-span-2 lg:col-span-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                          <dt className="text-slate-500 dark:text-slate-400 font-medium">
                            {t('primaryBankInfo')}
                          </dt>
                          <dd className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-xl bg-slate-50/85 dark:bg-slate-950/55 p-3">
                            <div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {t('bankName')}
                              </div>
                              <div className="mt-0.5 font-semibold text-slate-900 dark:text-white break-words">
                                {bank?.bankName || '—'}
                              </div>
                            </div>
                            <div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {t('branchName')}
                              </div>
                              <div className="mt-0.5 font-semibold text-slate-900 dark:text-white break-words">
                                {bank?.branchName || '—'}
                              </div>
                            </div>
                            <div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {t('accountName')}
                              </div>
                              <div className="mt-0.5 font-semibold text-slate-900 dark:text-white break-words">
                                {bank?.accountName || '—'}
                              </div>
                            </div>
                            <div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {t('accountNo')}
                              </div>
                              <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white break-all">
                                {bank?.accountNo || '—'}
                              </div>
                            </div>
                          </dd>
                        </div>
                      )}

                      {hasSocial && (
                        <div className="col-span-2 lg:col-span-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                          <dt className="text-slate-500 dark:text-slate-400">
                            {t('socialProfiles')}
                          </dt>
                          <dd className="flex flex-wrap items-center gap-2">
                            {social?.whatsapp && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 font-mono text-xs font-medium text-emerald-800 dark:text-emerald-300">
                                {t('whatsapp')}: {social.whatsapp}
                              </span>
                            )}
                            {toSafeHref(social?.facebook) && (
                              <a
                                href={toSafeHref(social?.facebook)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
                              >
                                <span>{t('facebook')}</span>
                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              </a>
                            )}
                            {toSafeHref(social?.linkedin) && (
                              <a
                                href={toSafeHref(social?.linkedin)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline"
                              >
                                <span>{t('linkedin')}</span>
                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              </a>
                            )}
                          </dd>
                        </div>
                      )}

                      {reg.nominees && reg.nominees.length > 0 && (
                        <div className="col-span-2 lg:col-span-3">
                          <NomineeDetailsList nominees={reg.nominees} />
                        </div>
                      )}
                    </dl>
                  ) : (
                    <div className="xl:col-span-8 text-xs text-slate-500 dark:text-slate-400 flex items-center">
                      {t('noKycAttached')}
                    </div>
                  )}

                  {/* Document Verification Previews */}
                  <div className="xl:col-span-4 xl:border-l xl:border-slate-100 dark:xl:border-slate-800 xl:pl-6 grid grid-cols-2 gap-3 text-xs">
                    <div className="space-y-1.5">
                      <div className="text-slate-500 dark:text-slate-400 font-medium">
                        {t('applicantPhoto')}
                      </div>
                      {toSafeHref(photoUrl) && !brokenImages[photoKey] ? (
                        <a
                          href={toSafeHref(photoUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group relative block rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 aspect-[4/3]"
                        >
                          <img
                            src={photoUrl}
                            alt={t('verificationPortraitAlt', { name: applicant.name })}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setBrokenImages((prev) => ({ ...prev, [photoKey]: true }))
                            }
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute bottom-1.5 right-1.5 p-1 rounded bg-slate-900/75 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </span>
                        </a>
                      ) : (
                        <div className="aspect-[4/3] rounded-lg border border-dashed border-slate-200 dark:border-slate-700 flex items-center justify-center text-center p-2 text-xs text-slate-500 dark:text-slate-400">
                          {t('noPhoto')}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-slate-500 dark:text-slate-400 font-medium">
                        {t('agreementPaper')}
                      </div>
                      {reg ? (
                        <div className="rounded-lg bg-emerald-50/65 dark:bg-emerald-950/35 p-2.5 flex flex-col justify-between gap-2 min-h-[108px]">
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>{t('digitalAgreementSaved')}</span>
                            </div>
                            {reg.digitalAgreement ? (
                              <div className="font-mono text-xs text-slate-600 dark:text-slate-400 break-all">
                                {reg.digitalAgreement.agreementId}
                              </div>
                            ) : (
                              <div className="text-xs text-slate-600 dark:text-slate-400">
                                {t('digitalAgreementVaultNote')}
                              </div>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={downloadingPdfId === applicant.id}
                              onClick={() => void handleDownloadApplicantPdf(applicant)}
                              className="w-full py-1 px-2 rounded-md border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-55"
                            >
                              {downloadingPdfId === applicant.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <Download className="w-3 h-3" aria-hidden="true" />
                              )}
                              <span>{t('downloadApplicationPdf')}</span>
                            </button>
                            {toSafeHref(agreementUrl) && !brokenImages[agreementKey] && (
                              <a
                                href={toSafeHref(agreementUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="w-full text-center text-xs font-medium text-slate-600 dark:text-slate-400 hover:underline inline-flex items-center justify-center gap-1"
                              >
                                <FileText className="w-3 h-3" aria-hidden="true" />
                                <span>{isPdfFileUrl(agreementUrl) ? t('viewPdf') : t('legacyAttachment')}</span>
                                <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                              </a>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="aspect-[4/3] rounded-lg border border-dashed border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center text-center p-2 text-xs text-slate-500 dark:text-slate-400 gap-1">
                          <FileText
                            className="w-4 h-4 text-slate-400 dark:text-slate-500"
                            aria-hidden="true"
                          />
                          <span>{t('optionalNone')}</span>
                        </div>
                      )}
                    </div>

                    {(nidFrontUrl || nidBackUrl) && (
                      <>
                        <div className="space-y-1.5">
                          <div className="text-slate-500 dark:text-slate-400 font-medium">
                            {t('nidFront')}
                          </div>
                          {toSafeHref(nidFrontUrl) && !brokenImages[nidFrontKey] ? (
                            <a
                              href={toSafeHref(nidFrontUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group relative block rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 aspect-[4/3]"
                            >
                              <img
                                src={nidFrontUrl}
                                alt={`${applicant.name} ${t('nidFront')}`}
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  setBrokenImages((prev) => ({ ...prev, [nidFrontKey]: true }))
                                }
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute bottom-1.5 right-1.5 p-1 rounded bg-slate-900/75 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              </span>
                            </a>
                          ) : (
                            <div className="aspect-[4/3] rounded-lg border border-dashed border-slate-200 dark:border-slate-700 flex items-center justify-center text-center p-2 text-xs text-slate-500 dark:text-slate-400">
                              {t('notUploaded')}
                            </div>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <div className="text-slate-500 dark:text-slate-400 font-medium">
                            {t('nidBack')}
                          </div>
                          {toSafeHref(nidBackUrl) && !brokenImages[nidBackKey] ? (
                            <a
                              href={toSafeHref(nidBackUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group relative block rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 aspect-[4/3]"
                            >
                              <img
                                src={nidBackUrl}
                                alt={`${applicant.name} ${t('nidBack')}`}
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  setBrokenImages((prev) => ({ ...prev, [nidBackKey]: true }))
                                }
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute bottom-1.5 right-1.5 p-1 rounded bg-slate-900/75 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              </span>
                            </a>
                          ) : (
                            <div className="aspect-[4/3] rounded-lg border border-dashed border-slate-200 dark:border-slate-700 flex items-center justify-center text-center p-2 text-xs text-slate-500 dark:text-slate-400">
                              {t('notUploaded')}
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    {toSafeHref(signatureUrl) && !brokenImages[signatureKey] && (
                      <div className="col-span-2 space-y-1.5 pt-1">
                        <div className="text-slate-500 dark:text-slate-400 font-medium">
                          {t('applicantSignature')}
                        </div>
                        <a
                          href={toSafeHref(signatureUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group relative flex items-center justify-center rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-white h-[80px] max-w-[300px]"
                        >
                          <img
                            src={signatureUrl}
                            alt={t('signatureAlt', { name: applicant.name })}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setBrokenImages((prev) => ({ ...prev, [signatureKey]: true }))
                            }
                            className="w-full h-full object-contain"
                          />
                          <span className="absolute bottom-1 right-1 p-1 rounded bg-slate-900/75 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </span>
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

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
        initialInputValue={modal?.mode === 'confirm' ? modal.initialInputValue : ''}
        busy={modalBusy}
        onConfirm={modal?.mode === 'confirm' ? runConfirmedModal : undefined}
        onClose={() => {
          if (!modalBusy) setModal(null);
        }}
      />
      <AdminDeleteMemberOtpModal
        target={deleteTargetMeta?.target || null}
        adminEmail={user.email}
        onClose={() => setDeleteTargetMeta(null)}
        onDeleted={async (_nextMembers, target) => {
          const isAwaiting = deleteTargetMeta?.isAwaitingActivation ?? false;
          setRegistrations((prev) => prev.filter((item) => item.id !== target.id));
          await onRefresh();
          toast.warning(
            isAwaiting ? t('unactivatedRemovedTitle') : t('regRejectedTitle'),
            t('removedAccountDesc', { name: target.name, code: target.memberCode })
          );
        }}
      />
    </motion.div>
  );
}
