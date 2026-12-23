'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Loader2, Lock, ShieldBan, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useLocale, useTranslations } from 'next-intl';
import type { AppLocale } from '../../i18n/config.ts';
import { translateRoleLabel } from '../../i18n/messages.ts';
import type { SessionRole } from '../../types/cooperative.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';

export interface AccessDeniedModalProps {
  open: boolean;
  targetLabel: string;
  currentRole: SessionRole;
  allowedRoles: SessionRole[];
  switchableRoles: SessionRole[];
  switching?: boolean;
  onSwitchAndOpen?: (role: SessionRole) => Promise<void> | void;
  onGoToRoleDesk?: () => void;
  onClose: () => void;
}

export function AccessDeniedModal({
  open,
  targetLabel,
  currentRole,
  allowedRoles,
  switchableRoles,
  switching = false,
  onSwitchAndOpen,
  onGoToRoleDesk,
  onClose,
}: AccessDeniedModalProps) {
  const locale = useLocale() as AppLocale;
  const t = useTranslations('Dashboard.accessDenied');
  const tCommon = useTranslations('Common');
  const [mounted, setMounted] = useState(false);
  const [selectedSwitchRole, setSelectedSwitchRole] = useState<SessionRole | null>(
    switchableRoles[0] ?? null
  );

  const modalTokenRef = useRef<symbol | null>(null);
  if (!modalTokenRef.current) {
    modalTokenRef.current = Symbol('AccessDeniedModal');
  }

  const onCloseRef = useRef(onClose);
  const switchingRef = useRef(switching);
  onCloseRef.current = onClose;
  switchingRef.current = switching;

  const primaryActionRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (open) {
      setSelectedSwitchRole(switchableRoles[0] ?? null);
    }
  }, [open, switchableRoles]);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open || !modalTokenRef.current) return;
    const token = modalTokenRef.current;
    const unregister = registerTopModal(token);

    const focusTimer = window.setTimeout(() => {
      primaryActionRef.current?.focus();
    }, 60);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopModal(token) || switchingRef.current) return;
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

  const currentRoleLabel = translateRoleLabel(currentRole, locale);
  const allowedRoleNames = allowedRoles.map((r) => translateRoleLabel(r, locale)).join(', ');
  const canSwitch = Boolean(onSwitchAndOpen && switchableRoles.length > 0 && selectedSwitchRole);
  const goToDeskLabel = t(`goToDeskByRole.${currentRole}`);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="access-denied-modal-title"
          aria-describedby="access-denied-modal-desc"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => {
              if (!switchingRef.current) onCloseRef.current();
            }}
            className="fixed inset-0 bg-slate-950/55 dark:bg-slate-950/75 backdrop-blur-xs"
            aria-hidden="true"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 w-full max-w-[26.5rem] my-auto flex flex-col max-h-[92dvh] overflow-hidden rounded-2xl bg-white dark:bg-[#001E2B] border border-slate-200 dark:border-[#163948] shadow-[0_24px_60px_-16px_rgba(15,23,42,0.3)] dark:shadow-[0_28px_64px_-16px_rgba(0,10,15,0.78)]"
          >
            {/* Header */}
            <div className="relative px-6 pt-6 pb-5 border-b border-slate-100 dark:border-[#163948]">
              {!switching && (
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
                <motion.div
                  initial={{ scale: 0.78, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 24, delay: 0.03 }}
                  className="w-12 h-12 rounded-xl bg-rose-50 dark:bg-rose-950/45 border border-rose-200/85 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0"
                >
                  <ShieldBan className="w-6 h-6" aria-hidden="true" />
                </motion.div>

                <div className="min-w-0 space-y-1">
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400">
                    <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('kicker')}</span>
                  </p>
                  <h2
                    id="access-denied-modal-title"
                    className="text-lg font-bold tracking-tight text-slate-900 dark:text-white leading-snug text-balance"
                  >
                    {t('title')}
                  </h2>
                  <p
                    id="access-denied-modal-desc"
                    className="text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed"
                  >
                    {targetLabel
                      ? t('description', { page: targetLabel, role: currentRoleLabel })
                      : t('descriptionNoRole', { role: currentRoleLabel })}
                  </p>
                </div>
              </div>
            </div>

            {/* Details */}
            <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
              <dl className="divide-y divide-slate-100 dark:divide-[#163948] border-y border-slate-100 dark:border-[#163948] text-[13px]">
                {targetLabel && (
                  <div className="py-2.5 flex items-start justify-between gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                      {t('requestedPage')}
                    </dt>
                    <dd className="font-semibold text-slate-900 dark:text-white text-right break-words min-w-0">
                      {targetLabel}
                    </dd>
                  </div>
                )}
                <div className="py-2.5 flex items-start justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                    {t('currentRole')}
                  </dt>
                  <dd className="font-medium text-rose-700 dark:text-rose-400 text-right min-w-0">
                    {currentRoleLabel}
                  </dd>
                </div>
                {allowedRoleNames && (
                  <div className="py-2.5 flex items-start justify-between gap-4">
                    <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                      {t('allowedRoles')}
                    </dt>
                    <dd className="font-medium text-slate-800 dark:text-slate-200 text-right min-w-0">
                      {allowedRoleNames}
                    </dd>
                  </div>
                )}
              </dl>

              {canSwitch && switchableRoles.length > 1 && (
                <div className="space-y-2">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {t('switchRoleHint')}
                  </p>
                  <div className="grid grid-cols-1 gap-1.5">
                    {switchableRoles.map((role) => {
                      const active = selectedSwitchRole === role;
                      return (
                        <button
                          key={role}
                          type="button"
                          disabled={switching}
                          onClick={() => setSelectedSwitchRole(role)}
                          className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-left text-[13px] font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-55 ${
                            active
                              ? 'border-emerald-600 dark:border-emerald-500 bg-emerald-50/75 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200'
                              : 'border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#02232D] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#082B39]'
                          }`}
                        >
                          <span className="truncate">{translateRoleLabel(role, locale)}</span>
                          <span
                            aria-hidden="true"
                            className={`w-4 h-4 rounded-full border-2 shrink-0 flex items-center justify-center ${
                              active
                                ? 'border-emerald-600 dark:border-emerald-400'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {active && (
                              <span className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-emerald-400" />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 bg-slate-50/75 dark:bg-[#00151F]/70 border-t border-slate-100 dark:border-[#163948] flex flex-col-reverse sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-end gap-2.5 shrink-0">
              {canSwitch && selectedSwitchRole ? (
                <>
                  <button
                    type="button"
                    disabled={switching}
                    onClick={() => {
                      if (onGoToRoleDesk) {
                        onGoToRoleDesk();
                      } else {
                        onCloseRef.current();
                      }
                    }}
                    className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-[#1c4b5e] bg-white dark:bg-[#02232D] hover:bg-slate-50 dark:hover:bg-[#082B39] text-slate-700 dark:text-slate-200 text-sm font-medium inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-55 whitespace-nowrap"
                  >
                    {goToDeskLabel}
                  </button>
                  <button
                    ref={primaryActionRef}
                    type="button"
                    disabled={switching}
                    onClick={() => {
                      void onSwitchAndOpen?.(selectedSwitchRole);
                    }}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors active:scale-[0.98] cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    {switching ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>{tCommon('switchingRole')}</span>
                      </>
                    ) : (
                      <>
                        <span>
                          {t('switchAndOpen', {
                            role: translateRoleLabel(selectedSwitchRole, locale),
                          })}
                        </span>
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </>
                    )}
                  </button>
                </>
              ) : (
                <button
                  ref={primaryActionRef}
                  type="button"
                  onClick={() => {
                    if (onGoToRoleDesk) {
                      onGoToRoleDesk();
                    } else {
                      onCloseRef.current();
                    }
                  }}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors active:scale-[0.98] cursor-pointer whitespace-nowrap"
                >
                  <span>{goToDeskLabel}</span>
                </button>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
