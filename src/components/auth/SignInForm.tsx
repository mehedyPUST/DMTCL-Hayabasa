'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Smartphone,
  UserPlus,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import Skeleton from 'react-loading-skeleton';
import { translateRoleLabel } from '../../i18n/messages.ts';
import { queryKeys } from '../../lib/queryKeys.ts';
import type { PublicUser, SessionRole } from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import {
  getDhakaMultiCalendarDate,
  type MultiCalendarDate,
} from '../../utils/calendarDates.ts';
import {
  signInWithGoogleForMemberLogin,
  signOutFirebaseAuthOnly,
} from '../../utils/googleWorkspace.ts';
import { triggerHaptic } from '../../utils/haptics.ts';
import {
  getMobileAutoLogoutNotice,
  getRegisteredMobileAccounts,
  setMobileAutoLogoutNotice,
  setSelectedPinAccountId,
} from '../../utils/mobileDeviceAuth.ts';
import {
  isMobileViewport,
  navigateWithHardFallback,
  setMobileBrowseMode,
} from '../../utils/mobileSession.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';
import {
  resolveAvailableSessionRoles,
  resolveEffectiveActiveSessionRole,
} from '../../utils/roles.ts';
import { ActionModal } from '../forms/ActionModal.tsx';
import { AmanahLogo } from '../layout/AmanahLogo.tsx';
import { useCoopSession } from '../layout/AppProviders.tsx';
import { LoginSuccessModal } from './LoginSuccessModal.tsx';
import { LoginUtilityBar } from './LoginUtilityBar.tsx';
import { MobilePinLoginPanel } from './MobilePinLoginPanel.tsx';

interface ActivationChallengeState {
  activationToken: string;
  applicant: {
    id: string;
    name: string;
    email: string;
    fundName: string;
  };
  message: string;
}

function GoogleLogoMark({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export function SignInForm() {
  const router = useRouter();
  const { user, authChecking, setUser, switchSessionRole, locale } = useCoopSession();
  const tAuth = useTranslations('Auth');
  const tCommon = useTranslations('Common');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const redirectingRef = useRef(false);
  const redirectCleanupRef = useRef<(() => void) | null>(null);
  const [todayCalendar, setTodayCalendar] = useState<MultiCalendarDate | null>(null);

  useEffect(() => {
    const syncCalendar = () => {
      setTodayCalendar(getDhakaMultiCalendarDate(new Date(), locale));
    };
    syncCalendar();
    const timer = window.setInterval(syncCalendar, 60_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncCalendar();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [locale]);

  useEffect(() => {
    return () => {
      redirectCleanupRef.current?.();
      redirectCleanupRef.current = null;
    };
  }, []);

  const [activationChallenge, setActivationChallenge] =
    useState<ActivationChallengeState | null>(null);
  const [activationMemberId, setActivationMemberId] = useState('');
  const [activationOtp, setActivationOtp] = useState('');
  const [activationAgreed, setActivationAgreed] = useState(false);
  const [activating, setActivating] = useState(false);
  const [activationError, setActivationError] = useState<string | null>(null);

  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotStep, setForgotStep] = useState<'email' | 'otp'>('email');
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotOtp, setForgotOtp] = useState('');
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState('');
  const [forgotShowPassword, setForgotShowPassword] = useState(false);
  const [forgotResendCooldown, setForgotResendCooldown] = useState(0);
  const [forgotInfo, setForgotInfo] = useState<string | null>(null);
  const [forgotSubmitting, setForgotSubmitting] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [portalMounted, setPortalMounted] = useState(false);
  const forgotModalTokenRef = useRef<symbol | null>(null);
  if (!forgotModalTokenRef.current) {
    forgotModalTokenRef.current = Symbol('ForgotPasswordModal');
  }

  useEffect(() => {
    setPortalMounted(true);
  }, []);

  useEffect(() => {
    if (!forgotOpen || forgotResendCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setForgotResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [forgotOpen, forgotResendCooldown]);

  useBodyScrollLock(forgotOpen);

  useEffect(() => {
    if (!forgotOpen || !forgotModalTokenRef.current) return;
    const token = forgotModalTokenRef.current;
    const unregister = registerTopModal(token);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token) && !forgotSubmitting) {
        e.preventDefault();
        e.stopPropagation();
        setForgotOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      unregister();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [forgotOpen, forgotSubmitting]);

  const bootstrapQuery = useQuery({
    queryKey: queryKeys.auth.bootstrapStatus(),
    queryFn: () => api.getBootstrapStatus(),
  });
  const vaultHasMembers =
    bootstrapQuery.data !== undefined ? bootstrapQuery.data.hasMembers : null;

  const [hasRegisteredPinAccount, setHasRegisteredPinAccount] = useState(false);
  const [usePasswordMode, setUsePasswordMode] = useState<boolean>(
    () => bootstrapQuery.data?.hasMembers === false
  );
  const [autoLogoutNotice, setAutoLogoutNotice] = useState<string | null>(null);

  const [noticeModal, setNoticeModal] = useState<{
    tone: 'emerald' | 'red';
    title: string;
    description: string;
    memberName?: string;
    memberCode?: string;
    details?: Array<{ label: string; value: string; mono?: boolean }>;
    confirmLabel?: string;
    redirectHomeOnClose?: boolean;
    availableRoles?: SessionRole[];
    initialRole?: SessionRole;
  } | null>(null);
  const [selectedLoginRole, setSelectedLoginRole] = useState<SessionRole>('member');
  const [roleSwitchBusy, setRoleSwitchBusy] = useState(false);

  function getPostLoginTarget(): string {
    return isMobileViewport() ? '/' : '/dashboard';
  }

  function openLoginSuccessModal(
    loggedInUser: PublicUser,
    custom?: {
      title?: string;
      description?: string;
      details?: Array<{ label: string; value: string; mono?: boolean }>;
      confirmLabel?: string;
    }
  ) {
    const roles = resolveAvailableSessionRoles(loggedInUser);
    const initialSessionRole = resolveEffectiveActiveSessionRole(
      roles,
      loggedInUser.activeSessionRole,
      loggedInUser.role
    );
    setSelectedLoginRole(initialSessionRole);
    setNoticeModal({
      tone: 'emerald',
      title: custom?.title || tAuth('signedInSuccess'),
      description: custom?.description || tAuth('signedInDesc', { name: loggedInUser.name }),
      memberName: loggedInUser.name,
      memberCode: loggedInUser.memberCode,
      details: custom?.details,
      confirmLabel:
        custom?.confirmLabel ||
        (isMobileViewport() ? tAuth('signInPage.homeLabel') : tAuth('signInPage.openDashboardNow')),
      redirectHomeOnClose: true,
      availableRoles: roles,
      initialRole: initialSessionRole,
    });
  }

  async function finalizeLoginNotice() {
    const modal = noticeModal;
    if (!modal) return;
    if (
      modal.availableRoles &&
      modal.availableRoles.length > 1 &&
      selectedLoginRole !== modal.initialRole
    ) {
      setRoleSwitchBusy(true);
      try {
        await switchSessionRole(selectedLoginRole);
      } catch (err) {
        setError(err instanceof Error ? err.message : tCommon('roleSwitchFailed'));
        setRoleSwitchBusy(false);
        return;
      }
      setRoleSwitchBusy(false);
    }

    const shouldGoHome = Boolean(modal.redirectHomeOnClose);
    if (shouldGoHome) {
      redirectingRef.current = true;
      setMobileBrowseMode(false);
    }
    setNoticeModal(null);
    if (shouldGoHome) {
      redirectCleanupRef.current?.();
      redirectCleanupRef.current = navigateWithHardFallback(router, getPostLoginTarget());
    }
  }

  useEffect(() => {
    if (vaultHasMembers === false) {
      setUsePasswordMode(true);
    }
  }, [vaultHasMembers]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('forgot') === '1') {
      setForgotOpen(true);
    }
    const syncRegistered = () => {
      const accounts = getRegisteredMobileAccounts();
      setHasRegisteredPinAccount(accounts.length > 0);
      setAutoLogoutNotice(getMobileAutoLogoutNotice());
      if (accounts.length === 0) {
        setUsePasswordMode(false);
      } else if (!isMobileViewport()) {
        // On desktop, always default to the email/password form instead of trapping users on a mobile PIN pad.
        setUsePasswordMode(true);
      }
    };
    syncRegistered();
    window.addEventListener('amanah:mobile-devices-updated', syncRegistered);
    return () => {
      window.removeEventListener('amanah:mobile-devices-updated', syncRegistered);
    };
  }, []);

  useEffect(() => {
    if (
      !authChecking &&
      user &&
      !user.mustChangePassword &&
      !noticeModal?.redirectHomeOnClose &&
      !redirectingRef.current
    ) {
      redirectingRef.current = true;
      setMobileBrowseMode(false);
      return navigateWithHardFallback(router, getPostLoginTarget());
    }
    return undefined;
  }, [authChecking, user, router, noticeModal]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login(email.trim(), password);
      if (!('user' in res)) {
        setActivationChallenge({
          activationToken: res.activationToken,
          applicant: res.applicant,
          message: res.message,
        });
        setActivationMemberId('');
        setActivationOtp('');
        setActivationAgreed(false);
        setActivationError(null);
        return;
      }

      setMobileAutoLogoutNotice(null);
      setAutoLogoutNotice(null);
      setSelectedPinAccountId(res.user.id);
      setMobileBrowseMode(false);
      if (!res.user.mustChangePassword) {
        openLoginSuccessModal(res.user);
      }
      setUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : tAuth('signInPage.signInFailed'));
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleSignIn() {
    if (loading || googleLoading) return;
    setError(null);
    setGoogleLoading(true);
    let signedInWithFirebase = false;
    try {
      const { idToken } = await signInWithGoogleForMemberLogin();
      signedInWithFirebase = true;
      const res = await api.loginWithGoogle(idToken);
      if (!('user' in res)) {
        setActivationChallenge({
          activationToken: res.activationToken,
          applicant: res.applicant,
          message: res.message,
        });
        setActivationMemberId('');
        setActivationOtp('');
        setActivationAgreed(false);
        setActivationError(null);
        return;
      }

      setMobileAutoLogoutNotice(null);
      setAutoLogoutNotice(null);
      setSelectedPinAccountId(res.user.id);
      setMobileBrowseMode(false);
      if (!res.user.mustChangePassword) {
        openLoginSuccessModal(res.user);
      }
      setUser(res.user);
    } catch (err) {
      if (signedInWithFirebase) {
        void signOutFirebaseAuthOnly();
      }
      setError(err instanceof Error ? err.message : tAuth('googleSignInFailed'));
    } finally {
      setGoogleLoading(false);
    }
  }

  async function handleActivateSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activationChallenge) return;
    setActivationError(null);

    const trimmedCode = activationMemberId.trim().toUpperCase();
    const cleanedOtp = activationOtp.replace(/\D/g, '').trim();

    if (!trimmedCode) {
      setActivationError(tAuth('activation.errorMemberIdRequired'));
      return;
    }
    if (!/^\d{6}$/.test(cleanedOtp)) {
      setActivationError(tAuth('activation.errorOtpInvalid'));
      return;
    }
    if (!activationAgreed) {
      setActivationError(tAuth('activation.errorAgreementRequired'));
      return;
    }

    setActivating(true);
    try {
      const res = await api.activateMembership({
        activationToken: activationChallenge.activationToken,
        memberCode: trimmedCode,
        otp: cleanedOtp,
        agreedToTerms: true,
      });

      setMobileAutoLogoutNotice(null);
      setAutoLogoutNotice(null);
      setSelectedPinAccountId(res.user.id);
      setMobileBrowseMode(false);
      setActivationChallenge(null);
      openLoginSuccessModal(res.user, {
        title: tAuth('activation.confirmedTitle'),
        description: tAuth('activation.confirmedDesc', {
          name: res.user.name,
          fundName: activationChallenge.applicant.fundName,
        }),
        details: [
          { label: tAuth('activation.memberName'), value: res.user.name },
          { label: tAuth('activation.officialMemberId'), value: res.user.memberCode, mono: true },
          { label: tAuth('activation.accountStatus'), value: tAuth('activation.activeVerified') },
          { label: tAuth('activation.finalAgreement'), value: tAuth('activation.confirmedViaOtp') },
          {
            label: tAuth('activation.confirmationEmail'),
            value: res.confirmationEmailSent
              ? tAuth('activation.emailSentTo', { email: res.user.email })
              : tAuth('activation.emailQueued'),
          },
        ],
        confirmLabel: isMobileViewport()
          ? tAuth('signInPage.homeLabel')
          : tAuth('signInPage.openDashboardNow'),
      });
      setUser(res.user);
    } catch (err) {
      const errObj = err as Error & { code?: string };
      if (errObj?.code === 'ACTIVATION_SESSION_EXPIRED') {
        setActivationChallenge(null);
        setError(errObj.message);
      } else {
        setActivationError(errObj?.message || tAuth('signInPage.activationFailed'));
      }
    } finally {
      setActivating(false);
    }
  }

  function handleOpenForgotModal() {
    setForgotStep('email');
    setForgotEmail(email.trim());
    setForgotOtp('');
    setForgotNewPassword('');
    setForgotConfirmPassword('');
    setForgotShowPassword(false);
    setForgotResendCooldown(0);
    setForgotInfo(null);
    setForgotError(null);
    setForgotOpen(true);
  }

  async function requestForgotOtp(targetEmail: string) {
    setForgotSubmitting(true);
    setForgotError(null);
    try {
      const res = await api.forgotPassword(targetEmail);
      setForgotStep('otp');
      setForgotInfo(res.message || tAuth('forgot.otpSentNotice'));
      setForgotResendCooldown(res.cooldownSeconds || 60);
    } catch (err) {
      setForgotError(
        err instanceof Error ? err.message : tAuth('forgot.invalidEmail')
      );
    } finally {
      setForgotSubmitting(false);
    }
  }

  async function handleForgotSubmit(e: FormEvent) {
    e.preventDefault();
    setForgotError(null);
    const trimmedEmail = forgotEmail.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setForgotError(tAuth('forgot.invalidEmail'));
      return;
    }
    await requestForgotOtp(trimmedEmail);
  }

  async function handleForgotResend() {
    if (forgotResendCooldown > 0 || forgotSubmitting) return;
    const trimmedEmail = forgotEmail.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setForgotStep('email');
      setForgotError(tAuth('forgot.invalidEmail'));
      return;
    }
    await requestForgotOtp(trimmedEmail);
  }

  async function handleForgotResetSubmit(e: FormEvent) {
    e.preventDefault();
    setForgotError(null);
    const trimmedEmail = forgotEmail.trim();
    const cleanedOtp = forgotOtp.replace(/\D/g, '').trim();

    if (!/^\d{6}$/.test(cleanedOtp)) {
      setForgotError(tAuth('forgot.invalidOtp'));
      return;
    }
    if (forgotNewPassword.length < 6) {
      setForgotError(tAuth('forgot.passwordTooShort'));
      return;
    }
    if (forgotNewPassword !== forgotConfirmPassword) {
      setForgotError(tAuth('forgot.passwordMismatch'));
      return;
    }

    setForgotSubmitting(true);
    try {
      const res = await api.resetPasswordWithOtp({
        email: trimmedEmail,
        otp: cleanedOtp,
        newPassword: forgotNewPassword,
      });
      setForgotOpen(false);
      setEmail(trimmedEmail);
      setPassword('');
      setNoticeModal({
        tone: 'emerald',
        title: tAuth('forgot.sentTitle'),
        description: res.message || tAuth('forgot.sentDesc'),
        details: [
          { label: tAuth('forgot.registeredEmail'), value: trimmedEmail },
          { label: tAuth('activation.accountStatus'), value: tAuth('forgot.statusResetDone') },
        ],
        confirmLabel: tCommon('okGotIt'),
        redirectHomeOnClose: false,
      });
    } catch (err) {
      setForgotError(
        err instanceof Error ? err.message : tAuth('forgot.invalidOtp')
      );
    } finally {
      setForgotSubmitting(false);
    }
  }

  if (authChecking || (user && !noticeModal?.redirectHomeOnClose)) {
    return (
      <div className="w-full py-2 sm:py-4">
        <div className="lg:hidden w-full max-w-sm mx-auto rounded-3xl bg-white/95 dark:bg-[#001E2B]/96 border border-slate-200/80 dark:border-[#163948] overflow-hidden shadow-[0_16px_44px_-16px_rgba(15,23,42,0.14)]">
          <div className="bg-gradient-to-br from-emerald-700 via-emerald-800 to-emerald-900 classic:bg-none classic:bg-[#f85606] px-5 py-4">
            <Skeleton width={160} height={22} baseColor="rgba(255,255,255,0.2)" highlightColor="rgba(255,255,255,0.35)" />
          </div>
          <div className="p-5 space-y-4">
            <Skeleton height={44} borderRadius={12} />
            <Skeleton height={44} borderRadius={12} />
            <Skeleton height={48} borderRadius={16} />
          </div>
        </div>
        <div className="hidden lg:grid grid-cols-12 gap-6 items-stretch bg-white/92 dark:bg-[#001E2B]/94 backdrop-blur-xl border border-slate-200/85 dark:border-[#163948] rounded-2xl p-6 sm:p-8 shadow-[0_8px_28px_-14px_rgba(15,23,42,0.1)]">
          <div className="lg:col-span-6 flex flex-col items-center justify-center text-center space-y-4 py-6">
            <Skeleton width={64} height={64} borderRadius={16} />
            <Skeleton width={190} height={14} />
            <Skeleton width="70%" height={34} />
            <Skeleton width="82%" height={16} count={2} />
          </div>
          <div className="lg:col-span-6 space-y-4">
            <Skeleton height={44} borderRadius={12} />
            <Skeleton height={44} borderRadius={12} />
            <Skeleton height={44} borderRadius={12} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full py-2 sm:py-4 text-slate-900 dark:text-slate-100">
      {/* Mobile-Only Sign In Card */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        className="lg:hidden w-full max-w-sm mx-auto rounded-3xl bg-white/96 dark:bg-[#001E2B]/96 backdrop-blur-xl border border-slate-200/85 dark:border-[#163948] shadow-[0_16px_44px_-16px_rgba(15,23,42,0.14)] dark:shadow-[0_20px_50px_-16px_rgba(0,10,15,0.65)] overflow-hidden"
      >
        {/* Brand Header */}
        <div className="bg-gradient-to-br from-emerald-700 via-emerald-800 to-emerald-900 classic:bg-none classic:bg-[#f85606] text-white px-4 sm:px-5 py-3.5 sm:py-4">
          <div className="min-w-0">
            <h1 className="font-display text-base sm:text-lg font-bold tracking-tight truncate">
              {tCommon('brandName')}
            </h1>
            <p className="text-xs sm:text-[13px] text-emerald-100/85 classic:text-white/90 truncate">
              {tAuth('mobileGate.tagline')}
            </p>
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-3.5 sm:space-y-4">
          {activationChallenge ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold tracking-tight text-emerald-700 dark:text-emerald-400">
                  {tAuth('mobileGate.activateMembership')}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setActivationChallenge(null);
                    setActivationError(null);
                  }}
                  className="min-h-[36px] px-2 -mr-2 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{tCommon('back')}</span>
                </button>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {tAuth('mobileGate.enterCodesSentTo', {
                  email: activationChallenge.applicant.email,
                })}
              </p>
              {activationError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300"
                >
                  {activationError}
                </div>
              )}
              <form onSubmit={handleActivateSubmit} className="space-y-3">
                <div>
                  <label
                    htmlFor="mobile-signin-act-code"
                    className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    {tAuth('activation.memberIdLabel')}
                  </label>
                  <input
                    id="mobile-signin-act-code"
                    type="text"
                    required
                    autoCapitalize="characters"
                    value={activationMemberId}
                    onChange={(e) => setActivationMemberId(e.target.value.toUpperCase())}
                    placeholder="AC002"
                    className="w-full min-h-[44px] px-3.5 py-2.5 text-sm font-mono uppercase rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                  />
                </div>
                <div>
                  <label
                    htmlFor="mobile-signin-act-otp"
                    className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    {tAuth('activation.otpLabel')}
                  </label>
                  <input
                    id="mobile-signin-act-otp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={activationOtp}
                    onChange={(e) =>
                      setActivationOtp(e.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder={tAuth('activation.otpPlaceholder')}
                    className="w-full min-h-[44px] px-3.5 py-2.5 text-base font-mono tabular-nums tracking-[0.25em] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                  />
                </div>
                <label className="flex items-start gap-2 p-2.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/25 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  <input
                    type="checkbox"
                    checked={activationAgreed}
                    onChange={(e) => setActivationAgreed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-700"
                  />
                  <span>{tAuth('mobileGate.agreementShort')}</span>
                </label>
                <button
                  type="submit"
                  disabled={activating}
                  className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold shadow-sm shadow-emerald-900/15 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {activating
                      ? tAuth('mobileGate.activating')
                      : tAuth('mobileGate.confirmActivate')}
                  </span>
                </button>
              </form>
              <div className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Mail className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{tAuth('mobileGate.phoneHelpShort')}</span>
              </div>
            </div>
          ) : hasRegisteredPinAccount && !usePasswordMode ? (
            <MobilePinLoginPanel
              compact
              onSuccess={(loggedInUser) => {
                const roles = resolveAvailableSessionRoles(loggedInUser);
                setMobileAutoLogoutNotice(null);
                setAutoLogoutNotice(null);
                setMobileBrowseMode(false);
                if (roles.length > 1) {
                  openLoginSuccessModal(loggedInUser);
                  setUser(loggedInUser);
                  return;
                }
                redirectingRef.current = true;
                setUser(loggedInUser);
                redirectCleanupRef.current?.();
                redirectCleanupRef.current = navigateWithHardFallback(router, '/');
              }}
              onUsePassword={() => setUsePasswordMode(true)}
            />
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold tracking-tight text-emerald-700 dark:text-emerald-400">
                  {tAuth('mobileGate.registeredMember')}
                </span>
                <button
                  type="button"
                  onClick={handleOpenForgotModal}
                  className="min-h-[40px] px-1 -mr-1 inline-flex items-center text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {tAuth('forgotPassword')}
                </button>
              </div>

              {autoLogoutNotice && (
                <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/90 dark:bg-amber-950/35 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                  <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    {autoLogoutNotice === '__AUTO_LOGOUT_1M__'
                      ? tCommon('autoLogoutNotice')
                      : autoLogoutNotice}
                  </span>
                </div>
              )}

              {vaultHasMembers === false && (
                <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/90 dark:bg-amber-950/35 space-y-2">
                  <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                    {tAuth('signInPage.emptyVaultTitle')}
                  </p>
                  <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                    {tAuth('signInPage.emptyVaultDesc')}
                  </p>
                  <Link
                    href="/signup-and-agreement"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold shadow-xs"
                  >
                    <span>{tAuth('signInPage.createFirstAdmin')}</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
              )}

              <AnimatePresence>
                {error && (
                  <motion.div
                    role="alert"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    className="p-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 leading-relaxed space-y-1.5"
                  >
                    <p>{error}</p>
                    {error.includes('Join Hayabasa') && (
                      <Link
                        href="/signup-and-agreement"
                        className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        <span>{tAuth('signInPage.createFirstAdmin')}</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              <form onSubmit={handleSubmit} className="space-y-3">
                <div>
                  <label
                    htmlFor="mobile-signin-email"
                    className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    {tAuth('email')}
                  </label>
                  <input
                    id="mobile-signin-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={tAuth('emailPlaceholder')}
                    className="w-full min-h-[44px] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl border border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F] focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                  />
                </div>

                <div>
                  <label
                    htmlFor="mobile-signin-password"
                    className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    {tAuth('password')}
                  </label>
                  <div className="relative">
                    <input
                      id="mobile-signin-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder={tAuth('passwordPlaceholder')}
                      className="w-full min-h-[44px] pl-3.5 pr-11 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl border border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F] focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('selection');
                        setShowPassword((v) => !v);
                      }}
                      aria-label={
                        showPassword
                          ? tAuth('mobileGate.hidePassword')
                          : tAuth('mobileGate.showPassword')
                      }
                      className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 flex items-center justify-center cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading || googleLoading}
                  className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold shadow-sm shadow-emerald-900/15 flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
                >
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  <span>{loading ? tAuth('signingIn') : tAuth('signIn')}</span>
                </button>
              </form>

              <div className="flex items-center gap-3" aria-hidden="true">
                <div className="h-px flex-1 bg-slate-200/90 dark:bg-[#163948]" />
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {tAuth('orContinueWith')}
                </span>
                <div className="h-px flex-1 bg-slate-200/90 dark:bg-[#163948]" />
              </div>

              <button
                type="button"
                disabled={loading || googleLoading}
                onClick={() => {
                  triggerHaptic('selection');
                  void handleGoogleSignIn();
                }}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl border border-slate-300/90 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F] hover:bg-slate-50 dark:hover:bg-[#082B39] disabled:opacity-60 text-slate-800 dark:text-slate-100 text-sm font-semibold shadow-xs flex items-center justify-center gap-2.5 active:scale-[0.99] transition-all cursor-pointer whitespace-nowrap"
              >
                <GoogleLogoMark className="w-4.5 h-4.5 shrink-0" />
                <span>
                  {googleLoading ? tAuth('signingInWithGoogle') : tAuth('continueWithGoogle')}
                </span>
              </button>

              {hasRegisteredPinAccount && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setError(null);
                    setUsePasswordMode(false);
                  }}
                  className="w-full min-h-[44px] px-3 py-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/50 dark:bg-emerald-950/30 text-xs font-medium text-emerald-700 dark:text-emerald-300 flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.99] transition-all whitespace-nowrap"
                >
                  <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{tAuth('useDevicePin')}</span>
                </button>
              )}
            </div>
          )}

          <div className="h-px bg-slate-200/80 dark:bg-[#163948]" aria-hidden="true" />

          {/* New to Amanah Section */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold tracking-tight text-slate-600 dark:text-slate-300">
              {tAuth('mobileGate.newToAmanah')}
            </div>

            <div className="space-y-2">
              <Link
                href="/rules"
                onClick={() => triggerHaptic('nav')}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl border border-slate-200 dark:border-[#1c4b5e] bg-slate-50/80 dark:bg-[#02232D] hover:bg-slate-100 dark:hover:bg-[#082B39] text-slate-800 dark:text-slate-100 text-sm font-medium flex items-center justify-between gap-3 active:scale-[0.99] transition-all"
              >
                <span className="inline-flex items-center gap-2.5">
                  <BookOpen
                    className="w-4.5 h-4.5 text-emerald-700 dark:text-[#00ED64]"
                    aria-hidden="true"
                  />
                  <span>{tAuth('mobileGate.browseRules')}</span>
                </span>
                <ArrowRight className="w-4 h-4 text-slate-400" aria-hidden="true" />
              </Link>

              <Link
                href="/signup-and-agreement"
                onClick={() => triggerHaptic('nav')}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-2xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/55 text-emerald-800 dark:text-emerald-300 text-sm font-semibold flex items-center justify-between gap-3 active:scale-[0.99] transition-all"
              >
                <span className="inline-flex items-center gap-2.5">
                  <UserPlus className="w-4.5 h-4.5" aria-hidden="true" />
                  <span>{tAuth('mobileGate.applyJoin')}</span>
                </span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </motion.div>

      {/* Desktop-Only Institutional Sign In Layout */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="hidden lg:grid amanah-card-emerald backdrop-blur-xl border rounded-2xl p-6 sm:p-9 grid-cols-12 gap-8 lg:gap-12 items-center"
      >
        {/* Left Welcome Column */}
        <div className="lg:col-span-6 self-stretch flex flex-col items-center justify-between text-center pt-6 pb-1 px-4 animate__animated animate__fadeIn">
          <div className="my-auto flex flex-col items-center space-y-5">
            <AmanahLogo
              size="lg"
              decorative
              className="shadow-md shadow-emerald-900/15"
            />

            <div className="space-y-2.5 max-w-md">
              <p className="text-[13px] font-medium tracking-wide text-emerald-700 dark:text-[#00ED64]">
                {activationChallenge
                  ? tAuth('signInPage.badgeActivation')
                  : tAuth('signInPage.badge')}
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                {activationChallenge
                  ? tAuth('signInPage.headingActivation')
                  : tAuth('signInPage.heading')}
              </h1>
            </div>

            <div
              className="w-12 h-px bg-emerald-600/35 dark:bg-emerald-400/35"
              aria-hidden="true"
            />

            <p className="text-[15px] text-slate-600 dark:text-slate-300 leading-relaxed max-w-md text-balance">
              {activationChallenge
                ? tAuth('signInPage.subtitleActivation')
                : tAuth('signInPage.subtitle')}
            </p>

            <div className="pt-4 mt-1 border-t border-slate-200/80 dark:border-[#163948] w-full max-w-sm flex flex-col items-center space-y-2.5 min-h-[104px]">
              {todayCalendar ? (
                <>
                  <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white border-b-2 border-emerald-600/75 dark:border-[#00ED64]/75 pb-0.5 px-2">
                    {todayCalendar.todayLabel}
                  </h2>
                  <div className="space-y-0.5 text-center tabular-nums">
                    <p className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">
                      {todayCalendar.headline}
                    </p>
                    {todayCalendar.hijri ? (
                      <p className="text-[13px] font-medium text-emerald-700 dark:text-[#00ED64]">
                        {todayCalendar.hijri}
                      </p>
                    ) : null}
                    <p className="text-[13px] text-slate-500 dark:text-slate-400">
                      {todayCalendar.bangla}
                    </p>
                  </div>
                </>
              ) : null}
            </div>
          </div>

          <div className="pt-5">
            <LoginUtilityBar embedded />
          </div>
        </div>

        {/* Right Sign-In / Activation Column */}
        <div className="lg:col-span-6 lg:border-l lg:border-slate-200/75 lg:dark:border-[#163948] lg:pl-10 space-y-5">
          {activationChallenge ? (
            <div className="space-y-4 animate__animated animate__fadeInUp animate__faster">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    {tAuth('signInPage.activationTitle')}
                  </h2>
                  <p className="text-[13px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {tAuth('signInPage.accountVerifiedFor')}{' '}
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {activationChallenge.applicant.name}
                    </span>{' '}
                    <span className="font-mono">({activationChallenge.applicant.email})</span>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setActivationChallenge(null);
                    setActivationError(null);
                  }}
                  className="text-[13px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{tCommon('back')}</span>
                </button>
              </div>

              <AnimatePresence>
                {activationError && (
                  <motion.div
                    role="alert"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-[13px] text-rose-700 dark:text-rose-300 leading-relaxed"
                  >
                    {activationError}
                  </motion.div>
                )}
              </AnimatePresence>

              <form onSubmit={handleActivateSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="activation-member-id"
                    className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {tAuth('activation.memberIdLabel')} <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="activation-member-id"
                    type="text"
                    required
                    autoCapitalize="characters"
                    autoComplete="off"
                    spellCheck={false}
                    value={activationMemberId}
                    onChange={(e) => setActivationMemberId(e.target.value.toUpperCase())}
                    placeholder="AC002"
                    className="w-full px-3.5 py-2.5 text-sm font-mono uppercase tracking-wider text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 rounded-xl border border-slate-300/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600 transition-colors"
                  />
                </div>

                <div>
                  <label
                    htmlFor="activation-otp"
                    className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {tAuth('activation.otpLabel')} <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="activation-otp"
                    type="text"
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    required
                    autoComplete="one-time-code"
                    value={activationOtp}
                    onChange={(e) =>
                      setActivationOtp(e.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder={tAuth('activation.otpPlaceholder')}
                    className="w-full px-3.5 py-2.5 text-base font-mono tabular-nums tracking-[0.28em] text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 rounded-xl border border-slate-300/90 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600 transition-colors"
                  />
                </div>

                <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/25 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activationAgreed}
                    onChange={(e) => setActivationAgreed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-emerald-700 focus:ring-emerald-600"
                  />
                  <span className="text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    <strong className="font-semibold text-slate-900 dark:text-white">
                      {tAuth('signInPage.finalAgreementTitle')}
                    </strong>{' '}
                    {tAuth('signInPage.finalAgreementBody', {
                      fundName: activationChallenge.applicant.fundName,
                    })}
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={activating}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 disabled:opacity-60 text-white text-sm font-semibold shadow-sm shadow-emerald-600/20 active:scale-[0.99] transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {activating ? tAuth('activation.verifying') : tAuth('activation.submitButton')}
                  </span>
                </button>
              </form>

              <div className="p-3 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/45 flex items-start gap-2.5 text-[13px] text-slate-700 dark:text-slate-300">
                <Mail className="w-4 h-4 text-slate-600 dark:text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="leading-relaxed">{tAuth('activation.phoneHelp')}</p>
              </div>
            </div>
          ) : hasRegisteredPinAccount && !usePasswordMode ? (
            <div className="animate__animated animate__fadeInUp animate__faster">
              <MobilePinLoginPanel
                onSuccess={(loggedInUser) => {
                  const roles = resolveAvailableSessionRoles(loggedInUser);
                  setMobileBrowseMode(false);
                  if (roles.length > 1) {
                    openLoginSuccessModal(loggedInUser);
                    setUser(loggedInUser);
                    return;
                  }
                  redirectingRef.current = true;
                  setUser(loggedInUser);
                  redirectCleanupRef.current?.();
                  redirectCleanupRef.current = navigateWithHardFallback(router, getPostLoginTarget());
                }}
                onUsePassword={() => setUsePasswordMode(true)}
              />
            </div>
          ) : (
            <div className="space-y-5 animate__animated animate__fadeInUp animate__faster">
              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                  {tAuth('signInPage.credentialsTitle')}
                </h2>
                <p className="text-[13px] text-slate-600 dark:text-slate-300">
                  {tAuth('signInPage.credentialsSub')}
                </p>
              </div>

              {vaultHasMembers === false && (
                <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/85 dark:bg-amber-950/35 space-y-2.5">
                  <div className="space-y-1">
                    <p className="text-[13px] font-semibold text-amber-900 dark:text-amber-200">
                      {tAuth('signInPage.emptyVaultTitle')}
                    </p>
                    <p className="text-[13px] text-amber-800 dark:text-amber-300 leading-relaxed">
                      {tAuth('signInPage.emptyVaultDesc')}
                    </p>
                  </div>
                  <Link
                    href="/signup-and-agreement"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 text-white text-[13px] font-semibold shadow-xs transition-all whitespace-nowrap"
                  >
                    <span>{tAuth('signInPage.createFirstAdmin')}</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
              )}

              <AnimatePresence>
                {error && (
                  <motion.div
                    role="alert"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-[13px] text-rose-700 dark:text-rose-300 leading-relaxed space-y-2"
                  >
                    <p>{error}</p>
                    {error.includes('Join Hayabasa') && (
                      <Link
                        href="/signup-and-agreement"
                        className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        <span>{tAuth('signInPage.createFirstAdmin')}</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="signin-email"
                    className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {tAuth('email')}
                  </label>
                  <input
                    id="signin-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={tAuth('emailPlaceholder')}
                    className="w-full px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 rounded-xl border border-slate-300/90 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F] focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600 transition-colors"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="signin-password"
                      className="block text-[13px] sm:text-sm font-medium text-slate-700 dark:text-slate-300"
                    >
                      {tAuth('password')}
                    </label>
                    <button
                      type="button"
                      onClick={handleOpenForgotModal}
                      className="text-[13px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer inline-flex items-center gap-1"
                    >
                      <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{tAuth('forgotPassword')}</span>
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="signin-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder={tAuth('passwordPlaceholder')}
                      className="w-full pl-3.5 pr-11 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 rounded-xl border border-slate-300/90 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F] focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-600 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={
                        showPassword
                          ? tAuth('mobileGate.hidePassword')
                          : tAuth('mobileGate.showPassword')
                      }
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 flex items-center justify-center cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading || googleLoading}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 disabled:opacity-60 text-white text-sm font-semibold shadow-sm shadow-emerald-600/20 active:scale-[0.99] transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  <span>{loading ? tAuth('signingIn') : tAuth('signIn')}</span>
                </button>
              </form>

              <div className="flex items-center gap-3" aria-hidden="true">
                <div className="h-px flex-1 bg-slate-200/90 dark:bg-[#163948]" />
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {tAuth('orContinueWith')}
                </span>
                <div className="h-px flex-1 bg-slate-200/90 dark:bg-[#163948]" />
              </div>

              <button
                type="button"
                disabled={loading || googleLoading}
                onClick={() => void handleGoogleSignIn()}
                className="w-full py-2.5 px-4 rounded-xl border border-slate-300/90 dark:border-[#1c4b5e] bg-white dark:bg-[#00151F] hover:bg-slate-50 dark:hover:bg-[#082B39] disabled:opacity-60 text-slate-800 dark:text-slate-100 text-sm font-semibold shadow-xs active:scale-[0.99] transition-all duration-150 flex items-center justify-center gap-2.5 cursor-pointer whitespace-nowrap"
              >
                <GoogleLogoMark className="w-4 h-4 shrink-0" />
                <span>
                  {googleLoading ? tAuth('signingInWithGoogle') : tAuth('continueWithGoogle')}
                </span>
              </button>

              {hasRegisteredPinAccount && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setUsePasswordMode(false);
                  }}
                  className="w-full py-2.5 px-3 rounded-xl border border-emerald-200/90 dark:border-emerald-800/80 bg-emerald-50/55 dark:bg-emerald-950/30 hover:bg-emerald-50 dark:hover:bg-emerald-950/45 text-[13px] font-medium text-emerald-700 dark:text-emerald-300 flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <Smartphone className="w-4 h-4" aria-hidden="true" />
                  <span>{tAuth('useDevicePin')}</span>
                </button>
              )}
            </div>
          )}

          <div className="pt-4 border-t border-slate-200/80 dark:border-[#163948] text-[13px] text-slate-600 dark:text-slate-300 flex items-center justify-between gap-2">
            <span>{tAuth('signInPage.applyPrompt')}</span>
            <Link
              href="/signup-and-agreement"
              className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
            >
              <span>{tAuth('signUp')}</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </motion.div>

      {portalMounted &&
        createPortal(
          <AnimatePresence>
            {forgotOpen && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => !forgotSubmitting && setForgotOpen(false)}
                className="fixed inset-0 z-[70] flex items-center justify-center pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] bg-slate-950/60 backdrop-blur-xs"
                role="dialog"
                aria-modal="true"
                aria-labelledby="forgot-password-modal-title"
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 8 }}
                  transition={{ duration: 0.16 }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-md rounded-2xl border border-slate-200/85 dark:border-[#163948] bg-white/98 dark:bg-[#001E2B]/98 backdrop-blur-xl p-6 shadow-[0_20px_50px_-14px_rgba(15,23,42,0.26)] dark:shadow-[0_24px_56px_-14px_rgba(0,10,15,0.72)] space-y-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <KeyRound className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <div>
                        <h2
                          id="forgot-password-modal-title"
                          className="text-base font-semibold text-slate-900 dark:text-white"
                        >
                          {tAuth('forgot.title')}
                        </h2>
                        <p className="text-[13px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {forgotStep === 'email'
                            ? tAuth('forgot.subtitle')
                            : tAuth('forgot.otpSubtitle', { email: forgotEmail.trim() })}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => !forgotSubmitting && setForgotOpen(false)}
                      aria-label={tCommon('closeDialog')}
                      className="p-1.5 rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {forgotError && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-[13px] text-rose-700 dark:text-rose-300 animate__animated animate__headShake animate__faster"
                    >
                      {forgotError}
                    </div>
                  )}

                  {forgotStep === 'email' ? (
                    <form onSubmit={handleForgotSubmit} className="space-y-3.5 text-[13px]">
                      <div>
                        <label
                          htmlFor="forgot-email"
                          className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          {tAuth('forgot.registeredEmail')} <span className="text-red-500">*</span>
                        </label>
                        <input
                          id="forgot-email"
                          type="email"
                          required
                          autoFocus
                          value={forgotEmail}
                          onChange={(e) => setForgotEmail(e.target.value)}
                          placeholder={tAuth('emailPlaceholder')}
                          className="w-full px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                        />
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <button
                          type="button"
                          disabled={forgotSubmitting}
                          onClick={() => setForgotOpen(false)}
                          className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          {tCommon('cancel')}
                        </button>
                        <button
                          type="submit"
                          disabled={forgotSubmitting}
                          className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold shadow-xs shadow-emerald-900/15 active:scale-[0.98] transition-all cursor-pointer"
                        >
                          {forgotSubmitting ? tAuth('forgot.submitting') : tAuth('forgot.submit')}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <form onSubmit={handleForgotResetSubmit} className="space-y-3.5 text-[13px]">
                      {forgotInfo && (
                        <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/35 text-[12.5px] text-emerald-800 dark:text-emerald-200 leading-relaxed">
                          {forgotInfo}
                        </div>
                      )}

                      <div>
                        <label
                          htmlFor="forgot-otp"
                          className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          {tAuth('forgot.otpLabel')} <span className="text-red-500">*</span>
                        </label>
                        <input
                          id="forgot-otp"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={6}
                          required
                          autoFocus
                          value={forgotOtp}
                          onChange={(e) => setForgotOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder={tAuth('forgot.otpPlaceholder')}
                          className="w-full px-3.5 py-2.5 text-center tracking-[0.25em] font-semibold tabular-nums text-base text-slate-900 dark:text-slate-100 placeholder:text-slate-400 placeholder:tracking-normal placeholder:font-normal placeholder:text-sm dark:placeholder:text-slate-500 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="forgot-new-password"
                          className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          {tAuth('forgot.newPasswordLabel')} <span className="text-red-500">*</span>
                        </label>
                        <div className="relative">
                          <input
                            id="forgot-new-password"
                            type={forgotShowPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            minLength={6}
                            required
                            value={forgotNewPassword}
                            onChange={(e) => setForgotNewPassword(e.target.value)}
                            placeholder={tAuth('forgot.newPasswordPlaceholder')}
                            className="w-full pl-3.5 pr-10 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                          />
                          <button
                            type="button"
                            onClick={() => setForgotShowPassword((prev) => !prev)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                            aria-label={forgotShowPassword ? 'Hide password' : 'Show password'}
                          >
                            {forgotShowPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="forgot-confirm-password"
                          className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                        >
                          {tAuth('forgot.confirmPasswordLabel')} <span className="text-red-500">*</span>
                        </label>
                        <input
                          id="forgot-confirm-password"
                          type={forgotShowPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          minLength={6}
                          required
                          value={forgotConfirmPassword}
                          onChange={(e) => setForgotConfirmPassword(e.target.value)}
                          placeholder={tAuth('forgot.confirmPasswordPlaceholder')}
                          className="w-full px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600 transition-colors"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[12px] pt-1">
                        <button
                          type="button"
                          disabled={forgotSubmitting}
                          onClick={() => {
                            setForgotStep('email');
                            setForgotError(null);
                            setForgotInfo(null);
                          }}
                          className="font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer disabled:opacity-50"
                        >
                          {tAuth('forgot.changeEmail')}
                        </button>
                        <button
                          type="button"
                          disabled={forgotSubmitting || forgotResendCooldown > 0}
                          onClick={handleForgotResend}
                          className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer disabled:opacity-50 disabled:no-underline"
                        >
                          {forgotResendCooldown > 0
                            ? tAuth('forgot.resendIn', { seconds: forgotResendCooldown })
                            : tAuth('forgot.resendOtp')}
                        </button>
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <button
                          type="button"
                          disabled={forgotSubmitting}
                          onClick={() => setForgotOpen(false)}
                          className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          {tCommon('cancel')}
                        </button>
                        <button
                          type="submit"
                          disabled={forgotSubmitting}
                          className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold shadow-xs shadow-emerald-900/15 active:scale-[0.98] transition-all cursor-pointer"
                        >
                          {forgotSubmitting
                            ? tAuth('forgot.resetting')
                            : tAuth('forgot.verifyAndReset')}
                        </button>
                      </div>
                    </form>
                  )}
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      <LoginSuccessModal
        open={Boolean(noticeModal?.redirectHomeOnClose)}
        title={noticeModal?.title || ''}
        description={noticeModal?.description || ''}
        memberName={noticeModal?.memberName}
        memberCode={noticeModal?.memberCode}
        roleLabel={translateRoleLabel(selectedLoginRole, locale)}
        details={noticeModal?.details}
        availableRoles={noticeModal?.availableRoles}
        selectedRole={selectedLoginRole}
        onSelectRole={setSelectedLoginRole}
        busy={roleSwitchBusy}
        confirmLabel={
          noticeModal?.availableRoles && noticeModal.availableRoles.length > 1
            ? tAuth('continueAsRole', { role: translateRoleLabel(selectedLoginRole, locale) })
            : noticeModal?.confirmLabel || tAuth('signInPage.openDashboardNow')
        }
        onConfirm={finalizeLoginNotice}
        onClose={() => {
          void finalizeLoginNotice();
        }}
      />

      <ActionModal
        open={noticeModal !== null && !noticeModal.redirectHomeOnClose}
        mode="notice"
        tone={noticeModal?.tone || 'emerald'}
        title={noticeModal?.title || ''}
        description={noticeModal?.description || ''}
        details={noticeModal?.details}
        confirmLabel={noticeModal?.confirmLabel || tCommon('okGotIt')}
        onConfirm={finalizeLoginNotice}
        onClose={() => {
          void finalizeLoginNotice();
        }}
      />
    </div>
  );
}
