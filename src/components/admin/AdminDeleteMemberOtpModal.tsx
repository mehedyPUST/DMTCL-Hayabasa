'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Loader2,
  Mail,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useLocale } from 'next-intl';
import type { MemberSummary } from '../../types/cooperative.ts';
import { api } from '../../utils/api.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';

export interface DeleteMemberOtpTarget {
  id: string;
  name: string;
  memberCode: string;
  email: string;
  subtitle?: string;
  details?: Array<{ label: string; value: string }>;
  title?: string;
  description?: string;
  confirmLabel?: string;
  isPending?: boolean;
}

interface AdminDeleteMemberOtpModalProps {
  target: DeleteMemberOtpTarget | null;
  adminEmail: string;
  onClose: () => void;
  onDeleted: (members: MemberSummary[], target: DeleteMemberOtpTarget) => Promise<void> | void;
}

export function AdminDeleteMemberOtpModal({
  target,
  adminEmail,
  onClose,
  onDeleted,
}: AdminDeleteMemberOtpModalProps) {
  const locale = useLocale();
  const isBn = locale === 'bn';

  const [mounted, setMounted] = useState(false);
  const [step, setStep] = useState<'request' | 'verify'>('request');
  const [otp, setOtp] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [expiresMinutes, setExpiresMinutes] = useState(10);
  const [cooldown, setCooldown] = useState(0);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const otpInputRef = useRef<HTMLInputElement | null>(null);
  const busy = sending || verifying;

  useBodyScrollLock(Boolean(target));

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!target) return;
    setStep('request');
    setOtp('');
    setMaskedEmail('');
    setExpiresMinutes(10);
    setCooldown(0);
    setError(null);
  }, [target?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (step !== 'verify') return;
    const tId = window.setTimeout(() => otpInputRef.current?.focus(), 60);
    return () => window.clearTimeout(tId);
  }, [step]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldown]);

  useEffect(() => {
    if (!target) return;
    const token = Symbol('AdminDeleteMemberOtpModal');
    const unregister = registerTopModal(token);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token) && !busy) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unregister();
    };
  }, [target, busy, onClose]);

  async function handleSendOtp() {
    if (!target || sending || cooldown > 0) return;
    setSending(true);
    setError(null);
    try {
      const res = await api.requestDeleteMemberOtp(target.id);
      setMaskedEmail(res.maskedEmail || adminEmail);
      setExpiresMinutes(res.expiresMinutes || 10);
      setCooldown(res.cooldownSeconds || 45);
      setOtp('');
      setStep('verify');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isBn
            ? 'ভেরিফিকেশন কোড পাঠানো যায়নি। আবার চেষ্টা করুন।'
            : 'Could not send verification code. Please try again.'
      );
    } finally {
      setSending(false);
    }
  }

  async function handleVerifyAndDelete(e: FormEvent) {
    e.preventDefault();
    if (!target || verifying) return;
    const cleanOtp = otp.replace(/\D/g, '').slice(0, 6);
    if (cleanOtp.length !== 6) {
      setError(
        isBn
          ? 'অনুগ্রহ করে ৬ সংখ্যার ভেরিফিকেশন কোড লিখুন।'
          : 'Please enter the 6-digit verification code sent to your email.'
      );
      return;
    }

    setVerifying(true);
    setError(null);
    try {
      const res = target.isPending
        ? await api.declinePendingMember(target.id, cleanOtp)
        : await api.deleteMember(target.id, cleanOtp);
      const snapshot = target;
      onClose();
      await onDeleted(res.members, snapshot);
    } catch (err) {
      const errCode = (err as { code?: string })?.code;
      setError(
        err instanceof Error
          ? err.message
          : isBn
            ? 'অ্যাকাউন্ট মুছে ফেলা যায়নি।'
            : 'Failed to remove user account.'
      );
      if (errCode === 'EMAIL_OTP_EXPIRED' || errCode === 'EMAIL_OTP_LOCKED') {
        setOtp('');
      }
    } finally {
      setVerifying(false);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {target && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-member-otp-title"
          className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          onClick={() => !busy && onClose()}
        >
          <motion.div
            initial={{ scale: 0.96, opacity: 0, y: 8 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.96, opacity: 0, y: 6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#02232d] shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 pt-5 pb-4 border-b border-slate-100 dark:border-[#163948] flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl border border-red-200/80 dark:border-red-900/70 bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="delete-member-otp-title"
                    className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white leading-snug"
                  >
                    {target.title ||
                      (isBn ? 'অ্যাডমিন পরিচয় যাচাই ও অ্যাকাউন্ট মুছুন' : 'Verify Identity to Remove User')}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    {target.description ||
                      (isBn
                        ? 'নিরাপত্তার জন্য এই সদস্যকে স্থায়ীভাবে মুছে ফেলার আগে আপনার ইমেইলে পাঠানো ৬ সংখ্যার OTP কোড দিয়ে পরিচয় নিশ্চিত করুন।'
                        : 'For security, verify your identity with a 6-digit email OTP before permanently removing this account.')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                aria-label={isBn ? 'বন্ধ করুন' : 'Close'}
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#082B39] cursor-pointer disabled:opacity-50 shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Target Account Summary */}
              <div className="rounded-xl border border-red-200/75 dark:border-red-900/60 bg-red-50/45 dark:bg-red-950/20 px-3.5 py-3 space-y-1.5 text-xs">
                <div className="font-semibold text-slate-900 dark:text-white">
                  {target.name}
                  {target.memberCode ? (
                    <span className="font-mono font-normal text-slate-500 dark:text-slate-400 ml-1.5">
                      ({target.memberCode})
                    </span>
                  ) : null}
                </div>
                <div className="text-slate-600 dark:text-slate-300 break-all">{target.email}</div>
                {target.details && target.details.length > 0 && (
                  <div className="pt-1.5 mt-1.5 border-t border-red-200/60 dark:border-red-900/40 space-y-1">
                    {target.details.map((item) => (
                      <div key={item.label} className="flex items-center justify-between gap-2">
                        <span className="text-slate-500 dark:text-slate-400">{item.label}</span>
                        <span className="font-medium text-slate-800 dark:text-slate-200 text-right">
                          {item.value}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 dark:border-red-800/80 bg-red-50/80 dark:bg-red-950/40 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-800 dark:text-red-200"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="leading-relaxed">{error}</span>
                </div>
              )}

              {step === 'request' ? (
                <div className="space-y-4">
                  <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                    <Mail
                      className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <p className="leading-relaxed">
                      {isBn ? (
                        <>
                          একটি ৬ সংখ্যার ভেরিফিকেশন কোড আপনার অ্যাডমিন ইমেইলে (
                          <strong className="text-slate-900 dark:text-white">{adminEmail}</strong>)
                          পাঠানো হবে।
                        </>
                      ) : (
                        <>
                          A 6-digit verification code will be sent to your admin email (
                          <strong className="text-slate-900 dark:text-white">{adminEmail}</strong>).
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-100 dark:border-[#163948]">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onClose}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#082B39] cursor-pointer disabled:opacity-50"
                    >
                      {isBn ? 'বাতিল' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleSendOtp()}
                      className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
                    >
                      {sending ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {sending
                          ? isBn
                            ? 'কোড পাঠানো হচ্ছে…'
                            : 'Sending Code…'
                          : isBn
                            ? 'ইমেইলে OTP পাঠান'
                            : 'Send Verification Code'}
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={(e) => void handleVerifyAndDelete(e)} className="space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <label
                        htmlFor="delete-member-otp-input"
                        className="font-semibold text-slate-700 dark:text-slate-200"
                      >
                        {isBn ? '৬ সংখ্যার OTP কোড' : '6-Digit Verification Code'}
                      </label>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {isBn
                          ? `মেয়াদ ${expiresMinutes} মিনিট`
                          : `Expires in ${expiresMinutes} min`}
                      </span>
                    </div>

                    <input
                      ref={otpInputRef}
                      id="delete-member-otp-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      disabled={verifying}
                      value={otp}
                      onChange={(e) => {
                        setOtp(e.target.value.replace(/\D/g, '').slice(0, 6));
                        if (error) setError(null);
                      }}
                      placeholder="••••••"
                      className="w-full h-12 px-4 rounded-xl border border-slate-200 dark:border-[#163948] bg-slate-50/80 dark:bg-[#01141C] text-center font-mono tabular-nums text-xl font-bold tracking-[0.35em] text-slate-900 dark:text-white placeholder:text-slate-400 placeholder:tracking-[0.35em] focus:outline-none focus:border-red-500 focus:ring-2 focus:ring-red-500/20"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="truncate">
                        {isBn
                          ? `${maskedEmail || adminEmail}-এ পাঠানো হয়েছে`
                          : `Sent to ${maskedEmail || adminEmail}`}
                      </span>
                      <button
                        type="button"
                        disabled={sending || verifying || cooldown > 0}
                        onClick={() => void handleSendOtp()}
                        className="inline-flex items-center gap-1 font-semibold text-teal-700 dark:text-teal-300 hover:underline disabled:opacity-50 disabled:no-underline cursor-pointer whitespace-nowrap tabular-nums"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${sending ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        {cooldown > 0
                          ? isBn
                            ? `আবার পাঠান (${cooldown}s)`
                            : `Resend (${cooldown}s)`
                          : isBn
                            ? 'কোড আবার পাঠান'
                            : 'Resend code'}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-[#163948]">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onClose}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-[#163948] bg-white dark:bg-[#001E2B] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#082B39] cursor-pointer disabled:opacity-50"
                    >
                      {isBn ? 'বাতিল' : 'Cancel'}
                    </button>
                    <button
                      type="submit"
                      disabled={verifying || otp.length !== 6}
                      className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      {verifying ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {verifying
                          ? isBn
                            ? 'যাচাই ও মুছে ফেলা হচ্ছে…'
                            : 'Verifying & Removing…'
                          : target.confirmLabel ||
                            (isBn ? 'যাচাই করে মুছুন' : 'Verify & Remove')}
                      </span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
