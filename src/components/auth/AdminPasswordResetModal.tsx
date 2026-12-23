'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  MailCheck,
  MessageSquareShare,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { PasswordResetRequest } from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';

export interface AdminPasswordResetTarget {
  id: string;
  name: string;
  memberCode: string;
  email: string;
  pendingRequest?: PasswordResetRequest;
}

interface ResetResultState {
  emailSent: boolean;
  emailError?: string;
  recipientEmail: string;
  memberName: string;
  memberCode: string;
  tempPassword?: string;
}

interface AdminPasswordResetModalProps {
  target: AdminPasswordResetTarget | null;
  onClose: () => void;
  onCompleted: () => Promise<void> | void;
}

function generateClientTempPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%*?';
  const all = upper + lower + digits + symbols;
  const bytes = new Uint32Array(12);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 0xffffffff);
    }
  }
  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
    ...Array.from({ length: 6 }, (_, idx) => all[bytes[idx + 4] % all.length]),
  ];
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = bytes[i % bytes.length] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return `Amn-${chars.join('')}`;
}

async function copyTextSafely(value: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Fallback below
    }
  }
  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
  }
}

function getUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'M';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function AdminPasswordResetModal({
  target,
  onClose,
  onCompleted,
}: AdminPasswordResetModalProps) {
  const t = useTranslations('Admin.users.resetModal');
  const open = target !== null;

  const [mounted, setMounted] = useState(false);
  const [mode, setMode] = useState<'auto' | 'custom'>('auto');
  const [customPassword, setCustomPassword] = useState('');
  const [showCustomPassword, setShowCustomPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ResetResultState | null>(null);
  const [revealTemp, setRevealTemp] = useState(false);
  const [copiedState, setCopiedState] = useState<'password' | 'message' | null>(null);

  const modalTokenRef = useRef<symbol | null>(null);
  if (!modalTokenRef.current) {
    modalTokenRef.current = Symbol('AdminPasswordResetModal');
  }
  const copyTimerRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  const submittingRef = useRef(submitting);
  onCloseRef.current = onClose;
  submittingRef.current = submitting;

  useEffect(() => {
    setMounted(true);
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Wipe sensitive password state whenever the modal opens for a new target or closes
  useEffect(() => {
    setMode('auto');
    setCustomPassword('');
    setShowCustomPassword(false);
    setSubmitting(false);
    setError(null);
    setResult(null);
    setRevealTemp(false);
    setCopiedState(null);
  }, [target?.id, open]);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open || !modalTokenRef.current) return;
    const token = modalTokenRef.current;
    const unregister = registerTopModal(token);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token) && !submittingRef.current) {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      unregister();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  if (!mounted) return null;

  const trimmedCustom = customPassword.trim();
  const customByteLen = getUtf8ByteLength(trimmedCustom);
  const customTooShort = mode === 'custom' && trimmedCustom.length > 0 && trimmedCustom.length < 8;
  const customTooLong = mode === 'custom' && customByteLen > 72;
  const canSubmit =
    !submitting && (mode === 'auto' || (trimmedCustom.length >= 8 && customByteLen <= 72));

  function handleSafeClose() {
    if (submitting) return;
    setCustomPassword('');
    setResult(null);
    setRevealTemp(false);
    setError(null);
    onClose();
  }

  async function handleCopy(kind: 'password' | 'message', text: string) {
    await copyTextSafely(text);
    setCopiedState(kind);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedState(null), 2200);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!target || submitting) return;
    if (mode === 'custom') {
      if (trimmedCustom.length < 8) {
        setError(t('customTooShort'));
        return;
      }
      if (customByteLen > 72) {
        setError(t('customTooLong'));
        return;
      }
    }

    setError(null);
    setSubmitting(true);
    try {
      const res = await api.adminResetMemberPassword(
        target.id,
        mode === 'custom' ? trimmedCustom : undefined
      );
      setResult({
        emailSent: res.emailSent,
        emailError: res.emailError,
        recipientEmail: res.recipientEmail,
        memberName: res.memberName,
        memberCode: res.memberCode,
        tempPassword: res.tempPassword,
      });
      setCustomPassword('');
      setRevealTemp(false);
      void Promise.resolve(onCompleted()).catch(() => {
        // Keep the result & temporary password visible even if background refresh fails
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('retryBtn'));
    } finally {
      setSubmitting(false);
    }
  }

  const isTimeoutReason = Boolean(result?.emailError && /TIMEOUT/i.test(result.emailError));
  const shareText =
    result && !result.emailSent && result.tempPassword
      ? t('shareMessageTemplate', {
          name: result.memberName,
          password: result.tempPassword,
        })
      : '';

  return createPortal(
    <AnimatePresence>
      {open && target && (
        <div
          className="fixed inset-0 z-[105] flex items-center justify-center overflow-y-auto pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-reset-pw-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={handleSafeClose}
            className="fixed inset-0 bg-slate-900/50 dark:bg-black/70 backdrop-blur-[2px]"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B] shadow-2xl"
          >
            {/* Top accent bar */}
            <div
              className={`h-1.5 w-full ${
                result
                  ? result.emailSent
                    ? 'bg-gradient-to-r from-emerald-500 via-emerald-600 to-emerald-700'
                    : 'bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600'
                  : 'bg-gradient-to-r from-emerald-700 via-emerald-600 to-emerald-500'
              }`}
            />

            <div className="p-5 sm:p-6">
              {/* Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`shrink-0 flex h-10 w-10 items-center justify-center rounded-xl ${
                      result
                        ? result.emailSent
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                        : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                    }`}
                  >
                    {result ? (
                      result.emailSent ? (
                        <MailCheck className="h-5 w-5" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                      )
                    ) : (
                      <KeyRound className="h-5 w-5" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h2
                      id="admin-reset-pw-title"
                      className="text-base font-bold text-slate-900 dark:text-white leading-snug"
                    >
                      {result
                        ? result.emailSent
                          ? t('sentTitle')
                          : t('manualTitle')
                        : t('title')}
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {result
                        ? result.emailSent
                          ? t('sentDesc', { email: result.recipientEmail })
                          : t('manualDesc', { name: result.memberName })
                        : t('subtitle')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSafeClose}
                  disabled={submitting}
                  aria-label={t('closeAria')}
                  className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#082B39] dark:hover:text-slate-200 transition-colors cursor-pointer disabled:opacity-40"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {/* Member Identity Strip */}
              <div className="mt-4 flex items-center gap-3 rounded-xl border border-slate-200/80 dark:border-[#163948] bg-slate-50/80 dark:bg-[#00151F]/70 p-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-700 dark:bg-[#00684A] text-xs font-bold text-white">
                  {getInitials(result ? result.memberName : target.name)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {result ? result.memberName : target.name}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {result ? result.memberCode : target.memberCode}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {result ? result.recipientEmail : target.email}
                  </div>
                </div>
                {!result && target.pendingRequest && (
                  <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                    {t('pendingRequestBadge')}
                  </span>
                )}
              </div>

              <AnimatePresence mode="wait" initial={false}>
                {!result ? (
                  <motion.form
                    key="configure"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.14 }}
                    onSubmit={handleSubmit}
                    className="mt-4 space-y-4"
                  >
                    {/* Segmented Mode Selector */}
                    <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-[#00151F] p-1 border border-slate-200/70 dark:border-[#163948]">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => {
                          setMode('auto');
                          setError(null);
                        }}
                        className={`rounded-lg px-3 py-2 text-xs font-semibold transition-all cursor-pointer ${
                          mode === 'auto'
                            ? 'bg-white dark:bg-[#082B39] text-emerald-800 dark:text-[#00ED64] shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <div>{t('modeAuto')}</div>
                        <div
                          className={`text-[10px] font-normal ${
                            mode === 'auto'
                              ? 'text-emerald-600 dark:text-emerald-300'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {t('modeAutoHint')}
                        </div>
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => {
                          setMode('custom');
                          setError(null);
                        }}
                        className={`rounded-lg px-3 py-2 text-xs font-semibold transition-all cursor-pointer ${
                          mode === 'custom'
                            ? 'bg-white dark:bg-[#082B39] text-emerald-800 dark:text-[#00ED64] shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <div>{t('modeCustom')}</div>
                      </button>
                    </div>

                    {mode === 'auto' ? (
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed px-0.5">
                        {t('autoInfo')}
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="admin-reset-custom-pw"
                            className="text-xs font-semibold text-slate-700 dark:text-slate-200"
                          >
                            {t('customLabel')}
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setCustomPassword(generateClientTempPassword());
                              setShowCustomPassword(true);
                              setError(null);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-[#00ED64] hover:underline cursor-pointer"
                          >
                            <RefreshCw className="h-3 w-3" aria-hidden="true" />
                            <span>{t('generateQuickBtn')}</span>
                          </button>
                        </div>
                        <div className="relative">
                          <input
                            id="admin-reset-custom-pw"
                            type={showCustomPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            value={customPassword}
                            onChange={(e) => {
                              setCustomPassword(e.target.value);
                              if (error) setError(null);
                            }}
                            placeholder={t('customPlaceholder')}
                            disabled={submitting}
                            className="w-full rounded-xl border border-slate-300 dark:border-[#163948] bg-white dark:bg-[#00151F] px-3.5 py-2.5 pr-10 font-mono text-sm text-slate-900 dark:text-white placeholder:font-sans placeholder:text-slate-400 focus:border-emerald-600 dark:focus:border-[#00ED64] focus:ring-2 focus:ring-emerald-600/20 dark:focus:ring-[#00ED64]/20 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowCustomPassword((v) => !v)}
                            aria-label={showCustomPassword ? t('hidePassword') : t('showPassword')}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          >
                            {showCustomPassword ? (
                              <EyeOff className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Eye className="h-4 w-4" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                        {(customTooShort || customTooLong) && (
                          <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                            {customTooLong ? t('customTooLong') : t('customTooShort')}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Security Guarantees */}
                    <div className="rounded-xl border border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/60 dark:bg-emerald-950/25 p-3 space-y-1.5">
                      <div className="flex items-start gap-2 text-xs text-emerald-900 dark:text-emerald-200">
                        <ShieldCheck
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                        <span>{t('securitySessions')}</span>
                      </div>
                      <div className="flex items-start gap-2 text-xs text-emerald-900 dark:text-emerald-200">
                        <ShieldCheck
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                        <span>{t('securityForceChange')}</span>
                      </div>
                    </div>

                    {error && (
                      <div className="flex items-start gap-2 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/35 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{error}</span>
                      </div>
                    )}

                    {/* Actions */}
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleSafeClose}
                        disabled={submitting}
                        className="min-h-[42px] sm:min-h-[38px] rounded-xl border border-slate-300 dark:border-[#163948] px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#082B39] cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        {t('cancelBtn')}
                      </button>
                      <button
                        type="submit"
                        disabled={!canSubmit}
                        className="min-h-[42px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-[#00684A] dark:hover:bg-[#05875C] px-4 py-2 text-xs font-semibold text-white shadow-xs cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            <span>{t('submittingBtn')}</span>
                          </>
                        ) : error ? (
                          <>
                            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t('retryBtn')}</span>
                          </>
                        ) : (
                          <>
                            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t('submitBtn')}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </motion.form>
                ) : (
                  <motion.div
                    key="result"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.16 }}
                    className="mt-4 space-y-4"
                  >
                    {!result.emailSent && result.tempPassword && (
                      <>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {isTimeoutReason
                            ? t('manualHintTimeout')
                            : t('manualHintUnconfigured')}
                        </p>

                        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 p-3.5 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                              {t('tempPasswordLabel')}
                            </span>
                            <button
                              type="button"
                              onClick={() => setRevealTemp((v) => !v)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-900 dark:text-amber-200 hover:underline cursor-pointer"
                            >
                              {revealTemp ? (
                                <>
                                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>{t('hidePassword')}</span>
                                </>
                              ) : (
                                <>
                                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>{t('showPassword')}</span>
                                </>
                              )}
                            </button>
                          </div>

                          <div
                            className={`rounded-lg border border-amber-200/80 dark:border-amber-900/50 bg-white dark:bg-[#00151F] px-3 py-2.5 font-mono text-base font-bold tracking-wider text-slate-900 dark:text-white break-all ${
                              revealTemp ? 'select-all' : 'select-none tracking-[0.22em]'
                            }`}
                          >
                            {revealTemp ? result.tempPassword : '••••••••••••'}
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => void handleCopy('password', result.tempPassword!)}
                              className="min-h-[40px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-[#001E2B] hover:bg-amber-100/70 dark:hover:bg-amber-900/40 px-3 py-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200 cursor-pointer transition-colors"
                            >
                              {copiedState === 'password' ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                                  <span>{t('copiedPassword')}</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>{t('copyPassword')}</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopy('message', shareText)}
                              className="min-h-[40px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-[#00684A] dark:hover:bg-[#05875C] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer transition-colors"
                            >
                              {copiedState === 'message' ? (
                                <>
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>{t('copiedShareMessage')}</span>
                                </>
                              ) : (
                                <>
                                  <MessageSquareShare className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>{t('copyShareMessage')}</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>

                        <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300 leading-relaxed">
                          {t('oneTimeNotice')}
                        </p>
                      </>
                    )}

                    {/* Security summary rows */}
                    <div className="rounded-xl border border-slate-200/80 dark:border-[#163948] bg-slate-50/70 dark:bg-[#00151F]/60 p-3 space-y-1.5">
                      <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        <span>{t('sessionsSignedOut')}</span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        <span>{t('forceChangeActive')}</span>
                      </div>
                    </div>

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={handleSafeClose}
                        className="min-h-[42px] sm:min-h-[38px] w-full sm:w-auto rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-[#00684A] dark:hover:bg-[#05875C] px-5 py-2 text-xs font-semibold text-white cursor-pointer transition-colors"
                      >
                        {t('doneBtn')}
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
