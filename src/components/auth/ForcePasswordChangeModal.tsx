'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  ShieldAlert,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { PublicUser } from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { useBodyScrollLock } from '../../utils/modalLock.ts';

interface ForcePasswordChangeModalProps {
  open: boolean;
  userEmail?: string;
  onSuccess: (updatedUser: PublicUser) => void;
  onLogout: () => Promise<void>;
}

function getUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function ForcePasswordChangeModal({
  open,
  userEmail,
  onSuccess,
  onLogout,
}: ForcePasswordChangeModalProps) {
  const t = useTranslations('Auth.forcePasswordChange');
  const [mounted, setMounted] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrent(false);
      setShowNew(false);
      setShowConfirm(false);
      setSubmitting(false);
      setSigningOut(false);
      setError(null);
    }
  }, [open]);

  useBodyScrollLock(open);

  // Prevent closing via Escape key while password change is mandatory
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open]);

  if (!mounted) return null;

  const hasMinLen = newPassword.length >= 8;
  const withinMaxBytes = getUtf8ByteLength(newPassword) <= 72;
  const isDifferent = Boolean(currentPassword && newPassword && currentPassword !== newPassword);
  const passwordsMatch = Boolean(newPassword && confirmPassword && newPassword === confirmPassword);
  const canSubmit =
    !submitting &&
    !signingOut &&
    Boolean(currentPassword) &&
    hasMinLen &&
    withinMaxBytes &&
    isDifferent &&
    passwordsMatch;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting || signingOut) return;
    if (!currentPassword || !newPassword || !confirmPassword) {
      setError(t('errorRequired'));
      return;
    }
    if (!withinMaxBytes) {
      setError(t('ruleMaxBytes'));
      return;
    }
    if (!hasMinLen || !isDifferent || !passwordsMatch) {
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const res = await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errorRequired'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogoutClick() {
    if (submitting || signingOut) return;
    setSigningOut(true);
    try {
      await onLogout();
    } finally {
      setSigningOut(false);
    }
  }

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center overflow-y-auto pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="force-password-change-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B] shadow-2xl"
          >
            <div className="h-1.5 w-full bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600" />

            <div className="p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                  <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                    {t('badge')}
                  </div>
                  <h2
                    id="force-password-change-title"
                    className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white leading-snug"
                  >
                    {t('title')}
                  </h2>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {t('description')}
                  </p>
                  {userEmail && (
                    <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {userEmail}
                    </p>
                  )}
                </div>
              </div>

              <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
                {/* Temporary Password */}
                <div className="space-y-1">
                  <label
                    htmlFor="force-pw-current"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {t('currentTempLabel')}
                  </label>
                  <div className="relative">
                    <input
                      id="force-pw-current"
                      type={showCurrent ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => {
                        setCurrentPassword(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder={t('currentTempPlaceholder')}
                      disabled={submitting || signingOut}
                      required
                      className="w-full rounded-xl border border-slate-300 dark:border-[#163948] bg-white dark:bg-[#00151F] px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-emerald-600 dark:focus:border-[#00ED64] focus:ring-2 focus:ring-emerald-600/20 dark:focus:ring-[#00ED64]/20 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrent((v) => !v)}
                      aria-label={showCurrent ? t('hidePassword') : t('showPassword')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showCurrent ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {/* New Password */}
                <div className="space-y-1">
                  <label
                    htmlFor="force-pw-new"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {t('newPasswordLabel')}
                  </label>
                  <div className="relative">
                    <input
                      id="force-pw-new"
                      type={showNew ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => {
                        setNewPassword(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder={t('newPasswordPlaceholder')}
                      disabled={submitting || signingOut}
                      required
                      className="w-full rounded-xl border border-slate-300 dark:border-[#163948] bg-white dark:bg-[#00151F] px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-emerald-600 dark:focus:border-[#00ED64] focus:ring-2 focus:ring-emerald-600/20 dark:focus:ring-[#00ED64]/20 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNew((v) => !v)}
                      aria-label={showNew ? t('hidePassword') : t('showPassword')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showNew ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Confirm New Password */}
                <div className="space-y-1">
                  <label
                    htmlFor="force-pw-confirm"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {t('confirmPasswordLabel')}
                  </label>
                  <div className="relative">
                    <input
                      id="force-pw-confirm"
                      type={showConfirm ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder={t('confirmPasswordPlaceholder')}
                      disabled={submitting || signingOut}
                      required
                      className="w-full rounded-xl border border-slate-300 dark:border-[#163948] bg-white dark:bg-[#00151F] px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-emerald-600 dark:focus:border-[#00ED64] focus:ring-2 focus:ring-emerald-600/20 dark:focus:ring-[#00ED64]/20 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirm((v) => !v)}
                      aria-label={showConfirm ? t('hidePassword') : t('showPassword')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showConfirm ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Live Rules Checklist */}
                <div className="rounded-xl border border-slate-200/80 dark:border-[#163948] bg-slate-50/70 dark:bg-[#00151F]/60 p-3 space-y-1.5">
                  {[
                    { ok: hasMinLen, label: t('ruleMinLength') },
                    { ok: isDifferent, label: t('ruleDifferent') },
                    { ok: passwordsMatch, label: t('ruleMatch') },
                  ].map((rule) => (
                    <div
                      key={rule.label}
                      className={`flex items-center gap-2 text-xs transition-colors ${
                        rule.ok
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Check
                        className={`h-3.5 w-3.5 shrink-0 ${
                          rule.ok ? 'opacity-100' : 'opacity-30'
                        }`}
                        aria-hidden="true"
                      />
                      <span>{rule.label}</span>
                    </div>
                  ))}
                  {!withinMaxBytes && (
                    <p className="pt-0.5 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                      {t('ruleMaxBytes')}
                    </p>
                  )}
                </div>

                {error && (
                  <div className="flex items-start gap-2 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/35 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-[#00684A] dark:hover:bg-[#05875C] px-4 py-2.5 text-xs font-semibold text-white shadow-xs cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>{t('savingBtn')}</span>
                    </>
                  ) : (
                    <>
                      <KeyRound className="h-4 w-4" aria-hidden="true" />
                      <span>{t('submitBtn')}</span>
                    </>
                  )}
                </button>

                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => void handleLogoutClick()}
                    disabled={submitting || signingOut}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('signOutInstead')}</span>
                  </button>
                </div>
              </form>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
