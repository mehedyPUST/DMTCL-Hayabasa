'use client';

import { Flame, Moon, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ThemePreference } from '../../types/cooperative.ts';
import { useCoopSession } from './AppProviders.tsx';

interface ThemeSwitcherProps {
  /** 'icon' renders a compact square button; 'labeled' renders a single button showing the active theme label. Tapping cycles Light -> Dark -> Classic. */
  variant?: 'icon' | 'labeled';
  /** Stretch labeled button across full container width (used in desktop sidebar) */
  fullWidth?: boolean;
  /** Show subtle 3-dot cycle indicator inside wide labeled buttons */
  showDots?: boolean;
  className?: string;
}

const THEME_ORDER: ThemePreference[] = ['light', 'dark', 'classic'];

export function ThemeSwitcher({
  variant = 'icon',
  fullWidth = false,
  showDots = false,
  className = '',
}: ThemeSwitcherProps) {
  const { theme, setTheme } = useCoopSession();
  const tCommon = useTranslations('Common');
  const hasBaseDisplayClass = /(?:^|\s)(hidden|flex|inline-flex|block|inline-block|grid)(?:\s|$)/.test(
    className
  );
  const baseDisplayClass = hasBaseDisplayClass ? '' : 'inline-flex';

  const meta: Record<
    ThemePreference,
    {
      fullLabel: string;
      switchLabel: string;
      Icon: typeof Sun;
      iconClass: string;
    }
  > = {
    light: {
      fullLabel: tCommon('lightMode'),
      switchLabel: tCommon('switchToLight'),
      Icon: Sun,
      iconClass: 'text-amber-500',
    },
    dark: {
      fullLabel: tCommon('darkMode'),
      switchLabel: tCommon('switchToDark'),
      Icon: Moon,
      iconClass: 'text-[#00ED64]',
    },
    classic: {
      fullLabel: tCommon('classicMode'),
      switchLabel: tCommon('switchToClassic'),
      Icon: Flame,
      iconClass: 'text-[#F85606]',
    },
  };

  const currentIndex = THEME_ORDER.indexOf(theme);
  const nextTheme = THEME_ORDER[(currentIndex + 1) % THEME_ORDER.length];
  const currentMeta = meta[theme] || meta.light;
  const nextMeta = meta[nextTheme] || meta.dark;
  const CurrentIcon = currentMeta.Icon;

  if (variant === 'icon') {
    return (
      <button
        type="button"
        onClick={() => setTheme(nextTheme)}
        title={`${currentMeta.fullLabel} · ${nextMeta.switchLabel}`}
        aria-label={`${currentMeta.fullLabel}. ${nextMeta.switchLabel}`}
        className={`${baseDisplayClass} w-9 h-9 rounded-xl border border-slate-200/85 dark:border-[#163948] classic:border-[#e5e7eb] bg-white/90 dark:bg-[#001E2B] classic:bg-white text-slate-700 dark:text-slate-200 hover:bg-emerald-50/75 dark:hover:bg-[#023430] classic:hover:bg-[#fff3eb] hover:border-emerald-300/80 dark:hover:border-[#00ED64]/45 classic:hover:border-[#f85606]/55 active:scale-95 shadow-2xs dark:shadow-none transition-all items-center justify-center cursor-pointer shrink-0 ${className}`}
      >
        <CurrentIcon className={`w-4 h-4 shrink-0 ${currentMeta.iconClass}`} aria-hidden="true" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setTheme(nextTheme)}
      title={`${currentMeta.fullLabel} · ${nextMeta.switchLabel}`}
      aria-label={`${currentMeta.fullLabel}. ${nextMeta.switchLabel}`}
      className={`${
        fullWidth ? 'w-full justify-between px-3' : 'justify-center px-3'
      } ${baseDisplayClass} items-center gap-2 h-9 rounded-xl border border-slate-200/85 dark:border-[#163948] classic:border-[#e5e7eb] bg-white/90 dark:bg-[#001E2B] classic:bg-white text-slate-700 dark:text-slate-200 classic:text-[#212121] hover:bg-emerald-50/75 dark:hover:bg-[#023430] classic:hover:bg-[#fff3eb] hover:border-emerald-300/80 dark:hover:border-[#00ED64]/45 classic:hover:border-[#f85606]/55 active:scale-[0.98] shadow-2xs dark:shadow-none transition-all text-xs font-medium cursor-pointer whitespace-nowrap ${className}`}
    >
      <span className="inline-flex items-center gap-2 min-w-0">
        <CurrentIcon className={`w-3.5 h-3.5 shrink-0 ${currentMeta.iconClass}`} aria-hidden="true" />
        <span className="truncate">{currentMeta.fullLabel}</span>
      </span>

      {showDots && (
        <span className="inline-flex items-center gap-1 shrink-0" aria-hidden="true">
          {THEME_ORDER.map((id) => {
            const active = id === theme;
            const dotClass = active
              ? id === 'classic'
                ? 'bg-[#F85606] scale-110'
                : id === 'dark'
                  ? 'bg-[#00ED64] scale-110'
                  : 'bg-emerald-600 scale-110'
              : 'bg-slate-300 dark:bg-slate-600 classic:bg-slate-300';
            return (
              <span
                key={id}
                className={`w-1.5 h-1.5 rounded-full transition-all duration-150 ${dotClass}`}
              />
            );
          })}
        </span>
      )}
    </button>
  );
}
