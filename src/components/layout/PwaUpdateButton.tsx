'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import { triggerHaptic } from '../../utils/haptics.ts';
import { isTopModal, registerTopModal } from '../../utils/modalLock.ts';
import { useCoopSession } from './AppProviders.tsx';

interface PwaUpdateButtonProps {
  compact?: boolean;
  fullWidth?: boolean;
  align?: 'center' | 'start';
  popoverAlign?: 'stretch' | 'left' | 'right';
  popoverPlacement?: 'top' | 'bottom';
  className?: string;
}

interface PopoverCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

function formatLastCheckedLabel(timestampMs: number | null, fallback: string): string {
  if (!timestampMs) return fallback;
  try {
    return new Date(timestampMs).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'Asia/Dhaka',
    });
  } catch {
    return fallback;
  }
}

export function PwaUpdateButton({
  compact = false,
  fullWidth = false,
  align = 'center',
  popoverAlign = 'stretch',
  popoverPlacement,
  className = '',
}: PwaUpdateButtonProps) {
  const tPwa = useTranslations('PWA');
  const tCommon = useTranslations('Common');
  const { pwaUpdate } = useCoopSession();
  const {
    updateAvailable,
    checkingUpdate,
    applyingUpdate,
    lastCheckedAt,
    statusMessage,
    checkForUpdates,
    applyUpdate,
  } = pwaUpdate;

  const [mounted, setMounted] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const modalTokenRef = useRef<symbol | null>(null);
  if (!modalTokenRef.current) {
    modalTokenRef.current = Symbol('PWAUpdatePopover');
  }

  useEffect(() => {
    setMounted(true);
  }, []);

  const resolvedPlacement = popoverPlacement ?? (fullWidth ? 'top' : 'bottom');

  const updateCoords = useCallback(() => {
    if (!triggerRef.current || typeof window === 'undefined') return;
    const rect = triggerRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width =
      fullWidth && popoverAlign === 'stretch'
        ? Math.max(240, Math.min(rect.width, vw - 24))
        : Math.min(288, vw - 24);
    const rawLeft =
      popoverAlign === 'left' || (fullWidth && popoverAlign === 'stretch')
        ? rect.left
        : rect.right - width;
    const left = Math.max(12, Math.min(rawLeft, vw - width - 12));

    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const preferTop = resolvedPlacement === 'top';
    const openAbove = preferTop
      ? !(spaceAbove < 200 && spaceBelow > spaceAbove)
      : spaceBelow < 220 && spaceAbove > spaceBelow;
    const availableSpace = openAbove ? spaceAbove : spaceBelow;

    setCoords({
      left,
      width,
      ...(openAbove ? { bottom: vh - rect.top + 8 } : { top: rect.bottom + 8 }),
      maxHeight: Math.max(180, availableSpace),
    });
  }, [fullWidth, popoverAlign, resolvedPlacement]);

  useEffect(() => {
    if (!panelOpen || !modalTokenRef.current) return;
    const token = modalTokenRef.current;
    const unregister = registerTopModal(token);
    updateCoords();

    const handleOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (!triggerRef.current?.contains(target) && !popoverRef.current?.contains(target)) {
        setPanelOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTopModal(token)) {
        event.preventDefault();
        event.stopPropagation();
        setPanelOpen(false);
      }
    };
    const handleReposition = () => updateCoords();

    document.addEventListener('pointerdown', handleOutside, true);
    window.addEventListener('keydown', handleEsc, true);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      unregister();
      document.removeEventListener('pointerdown', handleOutside, true);
      window.removeEventListener('keydown', handleEsc, true);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [panelOpen, updateCoords]);

  async function handlePrimaryClick() {
    if (updateAvailable) {
      triggerHaptic('selection');
      await applyUpdate();
      return;
    }
    triggerHaptic('tap');
    setPanelOpen(true);
    await checkForUpdates(true);
    triggerHaptic('success');
  }

  const hasCustomDisplay = /\b(hidden|flex|inline-flex|block|inline-block|grid)\b/.test(className);

  const iconOnly = compact && !fullWidth;

  return (
    <div
      className={`relative ${fullWidth ? 'w-full' : hasCustomDisplay ? '' : 'inline-flex'} ${className}`}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => void handlePrimaryClick()}
        disabled={checkingUpdate || applyingUpdate}
        title={
          updateAvailable
            ? tPwa('updateReadyMessage')
            : `${tPwa('updateApp')} — ${tPwa('autoCheckDesc')}`
        }
        aria-label={tPwa('updateApp')}
        aria-expanded={panelOpen}
        className={`relative inline-flex items-center ${
          iconOnly
            ? 'justify-center w-9 h-9 rounded-xl'
            : align === 'start'
              ? fullWidth && compact
                ? 'justify-start gap-1.5'
                : 'justify-start gap-2'
              : 'justify-center gap-1.5'
        } border font-medium transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-70 ${
          iconOnly
            ? ''
            : fullWidth
              ? compact
                ? 'w-full min-h-[34px] py-1.5 px-2 rounded-xl text-xs'
                : 'w-full min-h-[40px] py-2 px-2.5 rounded-xl text-[13.5px]'
              : 'h-9 px-3 rounded-xl text-xs'
        } ${
          updateAvailable
            ? 'border-emerald-600 dark:border-emerald-500 bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white shadow-xs'
            : 'border-teal-200 dark:border-teal-800/70 bg-teal-50/80 dark:bg-teal-950/40 hover:bg-teal-100/85 dark:hover:bg-teal-900/50 text-teal-700 dark:text-teal-300'
        }`}
      >
        {applyingUpdate || checkingUpdate ? (
          <Loader2
            className={`${iconOnly || (fullWidth && !compact) ? 'w-4 h-4' : 'w-3.5 h-3.5'} animate-spin shrink-0`}
            aria-hidden="true"
          />
        ) : (
          <ArrowUpCircle
            className={`${iconOnly || (fullWidth && !compact) ? 'w-4 h-4' : 'w-3.5 h-3.5'} shrink-0`}
            aria-hidden="true"
          />
        )}
        {!iconOnly && (
          <span className="truncate">
            {applyingUpdate
              ? tPwa('updating')
              : checkingUpdate
                ? tPwa('checking')
                : tPwa('updateApp')}
          </span>
        )}
        {updateAvailable && !applyingUpdate && (
          <span
            className={
              iconOnly
                ? 'absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#00ED64] ring-2 ring-[#00ED64]/40 shrink-0'
                : 'w-2 h-2 rounded-full bg-[#00ED64] ring-2 ring-[#00ED64]/35 shrink-0'
            }
            aria-hidden="true"
          />
        )}
      </button>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {panelOpen && coords && (
              <motion.div
                ref={popoverRef}
                data-portal-popover="true"
                initial={{ opacity: 0, y: coords.bottom !== undefined ? 6 : -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: coords.bottom !== undefined ? 4 : -4, scale: 0.98 }}
                transition={{ duration: 0.15 }}
                role="dialog"
                aria-label={tPwa('versionStatusTitle')}
                style={{
                  position: 'fixed',
                  left: coords.left,
                  width: coords.width,
                  maxHeight: coords.maxHeight,
                  ...(coords.top !== undefined ? { top: coords.top } : {}),
                  ...(coords.bottom !== undefined ? { bottom: coords.bottom } : {}),
                }}
                className="z-[80] overflow-y-auto bg-white/95 dark:bg-[#001E2B]/96 backdrop-blur-xl border border-slate-200/85 dark:border-[#163948] ring-1 ring-inset ring-white/75 dark:ring-[#00ED64]/10 rounded-2xl p-3.5 shadow-[0_18px_44px_-14px_rgba(15,23,42,0.22)] space-y-2.5 text-left"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {updateAvailable ? (
                      <ArrowUpCircle
                        className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <CheckCircle2
                        className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {updateAvailable ? tPwa('updateReadyTitle') : tPwa('versionStatusTitle')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPanelOpen(false)}
                    aria-label={tCommon('closeDialog')}
                    className="p-1 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <p className="text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  {statusMessage ||
                    (updateAvailable ? tPwa('updateReadyDesc') : tPwa('autoCheckDesc'))}
                </p>

                <div className="text-xs font-mono text-slate-500 dark:text-slate-400 border-t border-slate-200/75 dark:border-slate-800 pt-2 flex flex-col gap-0.5">
                  <span>{tPwa('autoCheckInterval')}</span>
                  <span>
                    {tPwa('lastChecked', {
                      time: formatLastCheckedLabel(lastCheckedAt, tPwa('notCheckedYet')),
                    })}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      triggerHaptic('tap');
                      await checkForUpdates(true);
                      triggerHaptic('success');
                    }}
                    disabled={checkingUpdate || applyingUpdate}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${checkingUpdate ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{tPwa('checkNow')}</span>
                  </button>
                  {updateAvailable && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('selection');
                        void applyUpdate();
                      }}
                      disabled={applyingUpdate}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm shadow-emerald-700/20 transition-all cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      <ArrowUpCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{applyingUpdate ? tPwa('updating') : tPwa('applyUpdate')}</span>
                    </button>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
