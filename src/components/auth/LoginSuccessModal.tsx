'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, Loader2, ShieldCheck, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import type { SessionRole } from '../../types/cooperative.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';
import { SessionRolePicker } from './SessionRolePicker.tsx';

export interface LoginSuccessDetailItem {
  label: string;
  value: string;
  mono?: boolean;
}

export interface LoginSuccessModalProps {
  open: boolean;
  title: string;
  description: string;
  memberName?: string;
  memberCode?: string;
  roleLabel?: string;
  details?: LoginSuccessDetailItem[];
  availableRoles?: SessionRole[];
  selectedRole: SessionRole;
  onSelectRole: (role: SessionRole) => void;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}

export function LoginSuccessModal({
  open,
  title,
  description,
  memberName,
  memberCode,
  roleLabel,
  details,
  availableRoles,
  selectedRole,
  onSelectRole,
  confirmLabel,
  busy = false,
  onConfirm,
  onClose,
}: LoginSuccessModalProps) {
  const tAuth = useTranslations('Auth');
  const tCommon = useTranslations('Common');
  const [mounted, setMounted] = useState(false);

  const modalTokenRef = useRef<symbol | null>(null);
  if (!modalTokenRef.current) {
    modalTokenRef.current = Symbol('LoginSuccessModal');
  }

  const onCloseRef = useRef(onClose);
  const onConfirmRef = useRef(onConfirm);
  const busyRef = useRef(busy);
  onCloseRef.current = onClose;
  onConfirmRef.current = onConfirm;
  busyRef.current = busy;

  const primaryBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open || !modalTokenRef.current) return;
    const token = modalTokenRef.current;
    const unregister = registerTopModal(token);

    const focusTimer = window.setTimeout(() => {
      primaryBtnRef.current?.focus();
    }, 60);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopModal(token) || busyRef.current) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      unregister();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  if (!mounted) return null;

  const hasMultipleRoles = Boolean(availableRoles && availableRoles.length > 1);
  const hasExtendedDetails = Boolean(details && details.length > 0);
  const initials = (memberName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="login-success-modal-title"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => {
              if (!busyRef.current) onCloseRef.current();
            }}
            className="fixed inset-0 bg-slate-950/55 dark:bg-slate-950/75 backdrop-blur-xs"
            aria-hidden="true"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className={`relative z-10 w-full ${
              hasMultipleRoles ? 'max-w-[29rem]' : 'max-w-[25.5rem]'
            } my-auto flex flex-col max-h-[92dvh] overflow-hidden rounded-2xl bg-white dark:bg-[#001E2B] border border-slate-200 dark:border-[#163948] shadow-[0_24px_60px_-16px_rgba(15,23,42,0.28)] dark:shadow-[0_28px_64px_-16px_rgba(0,10,15,0.76)]`}
          >
            {/* Header */}
            <div className="relative px-6 pt-6 pb-5 border-b border-slate-100 dark:border-[#163948]">
              {!busy && (
                <button
                  type="button"
                  onClick={() => onCloseRef.current()}
                  aria-label={tCommon('closeDialog')}
                  className="absolute top-4 right-4 w-9 h-9 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#082B39] flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}

              <div className="flex items-start gap-4 pr-8">
                <div className="relative shrink-0">
                  <motion.div
                    initial={{ scale: 0.72, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: 'spring', stiffness: 420, damping: 24, delay: 0.04 }}
                    className="w-12 h-12 rounded-xl bg-emerald-700 dark:bg-emerald-600 text-white flex items-center justify-center"
                  >
                    <Check className="w-6 h-6 stroke-[2.5]" aria-hidden="true" />
                  </motion.div>
                </div>

                <div className="min-w-0 space-y-1">
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{tAuth('sessionActiveBadge')}</span>
                  </p>
                  <h2
                    id="login-success-modal-title"
                    className="text-lg font-bold tracking-tight text-slate-900 dark:text-white leading-snug text-balance"
                  >
                    {title}
                  </h2>
                  <p className="text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    {description}
                  </p>
                </div>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-5">
              {/* Compact Member Identity Strip */}
              {(memberName || memberCode || roleLabel) && !hasExtendedDetails && (
                <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-[#163948]">
                  <div className="flex items-center gap-3 min-w-0">
                    {initials && (
                      <div
                        aria-hidden="true"
                        className="w-10 h-10 rounded-full bg-slate-100 dark:bg-[#082B39] text-slate-800 dark:text-slate-100 font-semibold text-sm flex items-center justify-center shrink-0"
                      >
                        {initials}
                      </div>
                    )}
                    <div className="min-w-0">
                      {memberName && (
                        <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {memberName}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {memberCode && (
                          <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
                            {memberCode}
                          </span>
                        )}
                        {memberCode && roleLabel && (
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                            ·
                          </span>
                        )}
                        {roleLabel && <span className="truncate">{roleLabel}</span>}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Extended key/value rows (e.g. Membership Activation summary) */}
              {hasExtendedDetails && details && (
                <dl className="divide-y divide-slate-100 dark:divide-[#163948] border-y border-slate-100 dark:border-[#163948]">
                  {details.map((item) => (
                    <div
                      key={`${item.label}-${item.value}`}
                      className="py-2.5 flex items-start justify-between gap-4 text-[13px]"
                    >
                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                        {item.label}
                      </dt>
                      <dd
                        className={`text-slate-900 dark:text-white font-medium text-right break-words min-w-0 ${
                          item.mono ? 'font-mono tabular-nums' : ''
                        }`}
                      >
                        {item.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}

              {/* Multi-role picker when the account holds multiple session roles */}
              {hasMultipleRoles && availableRoles && (
                <div className="space-y-2.5">
                  <SessionRolePicker
                    roles={availableRoles}
                    selectedRole={selectedRole}
                    onSelect={onSelectRole}
                    disabled={busy}
                  />
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 bg-slate-50/75 dark:bg-[#00151F]/70 border-t border-slate-100 dark:border-[#163948] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0">
              <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {tAuth('sessionReadyLabel')}
              </span>
              <button
                ref={primaryBtnRef}
                type="button"
                disabled={busy}
                onClick={() => {
                  void onConfirmRef.current();
                }}
                className="min-h-[42px] px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors active:scale-[0.98] cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                {busy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>{tCommon('processing')}</span>
                  </>
                ) : (
                  <>
                    <span>{confirmLabel}</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
