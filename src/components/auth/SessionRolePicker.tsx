'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import {
  ArrowLeftRight,
  Building2,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Scale,
  ShieldCheck,
  User,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { translateRoleLabel } from '../../i18n/messages.ts';
import type { SessionRole } from '../../types/cooperative.ts';
import { resolveAvailableSessionRoles, sanitizeSessionRoleArray } from '../../utils/roles.ts';
import { isTopModal, registerTopModal } from '../../utils/modalLock.ts';
import { useCoopSession } from '../layout/AppProviders.tsx';

function RoleIcon({ role, className = 'w-4 h-4' }: { role: SessionRole; className?: string }) {
  switch (role) {
    case 'admin':
      return <ShieldCheck className={className} aria-hidden="true" />;
    case 'shura_member':
      return <Scale className={className} aria-hidden="true" />;
    case 'accounts_committee':
      return <Calculator className={className} aria-hidden="true" />;
    case 'bank_holder':
      return <Building2 className={className} aria-hidden="true" />;
    case 'member':
    default:
      return <User className={className} aria-hidden="true" />;
  }
}

const ROLE_ICON_TONE: Record<SessionRole, string> = {
  admin:
    'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-700/50',
  shura_member:
    'bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300 border-amber-200/80 dark:border-amber-700/50',
  accounts_committee:
    'bg-teal-500/12 text-teal-700 dark:bg-teal-400/15 dark:text-teal-300 border-teal-200/80 dark:border-teal-700/50',
  bank_holder:
    'bg-indigo-500/12 text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-700/50',
  member:
    'bg-sky-500/12 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300 border-sky-200/80 dark:border-sky-700/50',
};

function normalizeRoleList(selectedRole: SessionRole, roles?: SessionRole[]): SessionRole[] {
  const sanitized = sanitizeSessionRoleArray(roles);
  if (sanitized.length > 0) {
    return sanitized.includes(selectedRole)
      ? sanitized
      : sanitizeSessionRoleArray([...sanitized, selectedRole]);
  }
  return resolveAvailableSessionRoles({ role: selectedRole === 'admin' ? 'admin' : 'member', availableSessionRoles: [selectedRole] });
}

export function SessionRolePicker({
  roles,
  selectedRole,
  onSelect,
  disabled = false,
}: {
  roles: SessionRole[];
  selectedRole: SessionRole;
  onSelect: (role: SessionRole) => void;
  disabled?: boolean;
}) {
  const { locale } = useCoopSession();
  const tAuth = useTranslations('Auth');
  const normalized = normalizeRoleList(selectedRole, roles);

  return (
    <div className="space-y-2.5 text-left">
      <div className="space-y-0.5">
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-emerald-700 dark:text-emerald-400">
          {tAuth('selectSessionRoleTitle')}
        </p>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          {tAuth('selectSessionRoleHint')}
        </p>
      </div>

      <div
        role="radiogroup"
        aria-label={tAuth('selectSessionRoleTitle')}
        className="grid grid-cols-1 gap-2"
      >
        {normalized.map((roleOption) => {
          const isSelected = selectedRole === roleOption;
          return (
            <button
              key={roleOption}
              type="button"
              role="radio"
              aria-checked={isSelected}
              disabled={disabled}
              onClick={() => onSelect(roleOption)}
              className={`w-full text-left rounded-xl border px-3 py-2.5 flex items-center gap-3 transition-all duration-150 cursor-pointer disabled:opacity-60 ${
                isSelected
                  ? 'border-emerald-500/80 dark:border-[#00ED64]/65 bg-emerald-50/75 dark:bg-[#00684A]/25 ring-2 ring-emerald-500/20 dark:ring-[#00ED64]/20 shadow-xs'
                  : 'border-slate-200/90 dark:border-[#163948] bg-slate-50/70 dark:bg-[#00151F]/70 hover:border-emerald-300/80 dark:hover:border-emerald-700/60 hover:bg-white dark:hover:bg-[#02232D]'
              }`}
            >
              <span
                className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${ROLE_ICON_TONE[roleOption]}`}
              >
                <RoleIcon role={roleOption} className="w-4 h-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold text-slate-900 dark:text-white leading-snug">
                  {translateRoleLabel(roleOption, locale)}
                </span>
                <span className="block text-xs text-slate-600 dark:text-slate-400 leading-snug mt-0.5">
                  {tAuth(`roleDescriptions.${roleOption}`)}
                </span>
              </span>
              <span className="shrink-0 flex items-center justify-center w-5 h-5">
                {isSelected ? (
                  <CheckCircle2
                    className="w-5 h-5 text-emerald-600 dark:text-[#00ED64]"
                    aria-hidden="true"
                  />
                ) : (
                  <span
                    className="w-4 h-4 rounded-full border-2 border-slate-300 dark:border-slate-600"
                    aria-hidden="true"
                  />
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface RoleMenuCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

export function DashboardRoleSwitcher({
  activeRole,
  roles,
  onSwitchRole,
  switching = false,
  compact = false,
  fullWidth = false,
  collapsed = false,
  className = '',
}: {
  activeRole: SessionRole;
  roles?: SessionRole[];
  onSwitchRole: (nextRole: SessionRole) => void | Promise<void>;
  switching?: boolean;
  compact?: boolean;
  fullWidth?: boolean;
  collapsed?: boolean;
  className?: string;
}) {
  const { locale } = useCoopSession();
  const tCommon = useTranslations('Common');
  const tAuth = useTranslations('Auth');
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<RoleMenuCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const modalTokenRef = useRef<symbol | null>(null);
  if (!modalTokenRef.current) {
    modalTokenRef.current = Symbol('DashboardRoleSwitcherMenu');
  }
  const grantedRoles = normalizeRoleList(activeRole, roles);

  useEffect(() => {
    setMounted(true);
  }, []);

  const updateCoords = useCallback(() => {
    if (!triggerRef.current || typeof window === 'undefined') return;
    const rect = triggerRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width =
      fullWidth && !collapsed
        ? Math.max(220, Math.min(rect.width, vw - 24))
        : Math.min(250, vw - 24);
    const rawLeft = fullWidth ? rect.left : rect.right - width;
    const left = Math.max(12, Math.min(rawLeft, vw - width - 12));

    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
    const availableSpace = openUpward ? spaceAbove : spaceBelow;

    setCoords({
      left,
      width,
      ...(openUpward ? { bottom: vh - rect.top + 6 } : { top: rect.bottom + 6 }),
      maxHeight: Math.max(160, availableSpace),
    });
  }, [collapsed, fullWidth]);

  useEffect(() => {
    if (!open || !modalTokenRef.current) return;
    const token = modalTokenRef.current;
    const unregister = registerTopModal(token);
    updateCoords();

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token)) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    const handleReposition = () => updateCoords();

    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      unregister();
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, updateCoords]);

  if (grantedRoles.length <= 1) return null;

  return (
    <div className={`relative ${fullWidth ? 'w-full' : 'shrink-0'} ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={switching}
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${tCommon('switchRole')} (${translateRoleLabel(activeRole, locale)})`}
        title={tCommon('switchRole')}
        className={`${
          fullWidth ? 'w-full justify-between' : ''
        } inline-flex items-center gap-2.5 h-9 ${
          collapsed ? 'px-3 overflow-hidden' : compact ? 'px-2.5' : 'px-3'
        } rounded-xl border border-emerald-200/90 dark:border-[#00684A]/70 bg-emerald-50/75 dark:bg-[#00684A]/20 text-xs font-semibold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100/80 dark:hover:bg-[#00684A]/35 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap disabled:opacity-60`}
      >
        <span className="inline-flex items-center gap-2 min-w-0 flex-1">
          <span
            className={
              collapsed
                ? 'w-7 h-7 flex items-center justify-center shrink-0'
                : 'inline-flex items-center justify-center shrink-0'
            }
          >
            {switching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
          </span>
          <span
            aria-hidden={collapsed || undefined}
            className={`truncate transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              collapsed
                ? 'opacity-0 -translate-x-2 pointer-events-none'
                : 'opacity-100 translate-x-0 delay-75'
            }`}
          >
            {switching ? tCommon('switchingRole') : translateRoleLabel(activeRole, locale)}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-[transform,opacity] duration-150 ${
            open ? 'rotate-180' : ''
          } ${collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
          aria-hidden="true"
        />
      </button>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && coords && (
              <motion.div
                ref={menuRef}
                data-portal-popover="true"
                role="menu"
                aria-label={tCommon('switchRole')}
                initial={{ opacity: 0, y: coords.bottom !== undefined ? 6 : -6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: coords.bottom !== undefined ? 4 : -4, scale: 0.97 }}
                transition={{ duration: 0.14 }}
                style={{
                  position: 'fixed',
                  left: coords.left,
                  width: coords.width,
                  maxHeight: coords.maxHeight,
                  ...(coords.top !== undefined ? { top: coords.top } : {}),
                  ...(coords.bottom !== undefined ? { bottom: coords.bottom } : {}),
                }}
                className="z-[80] overflow-y-auto rounded-2xl border border-slate-200/90 dark:border-[#163948] bg-white/98 dark:bg-[#001E2B]/98 backdrop-blur-xl shadow-xl p-1.5 space-y-1"
              >
                <div className="px-2.5 py-1 text-xs font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
                  {tCommon('switchRole')}
                </div>
                {grantedRoles.map((roleOption) => {
                  const isCurrent = roleOption === activeRole;
                  return (
                    <button
                      key={roleOption}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isCurrent}
                      disabled={switching}
                      onClick={() => {
                        setOpen(false);
                        if (!isCurrent) {
                          void onSwitchRole(roleOption);
                        }
                      }}
                      className={`w-full text-left rounded-xl px-2.5 py-2 flex items-center gap-2.5 transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-emerald-50 dark:bg-[#00684A]/30 text-emerald-900 dark:text-emerald-100'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${ROLE_ICON_TONE[roleOption]}`}
                      >
                        <RoleIcon role={roleOption} className="w-3.5 h-3.5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold leading-snug">
                          {translateRoleLabel(roleOption, locale)}
                        </span>
                        <span className="block text-xs text-slate-500 dark:text-slate-400 leading-tight truncate">
                          {tAuth(`roleDescriptions.${roleOption}`)}
                        </span>
                      </span>
                      {isCurrent && (
                        <Check
                          className="w-4 h-4 text-emerald-600 dark:text-[#00ED64] shrink-0"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
