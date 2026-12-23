'use client';

import Link from 'next/link';
import { Flame, Home, Languages, Moon, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { AppLocale } from '../../i18n/config.ts';
import type { ThemePreference } from '../../types/cooperative.ts';
import { triggerHaptic } from '../../utils/haptics.ts';
import { useCoopSession } from '../layout/AppProviders.tsx';

const THEME_ORDER: ThemePreference[] = ['light', 'dark', 'classic'];

const BUTTON_BASE =
  'w-11 h-11 sm:w-10 sm:h-10 rounded-xl inline-flex items-center justify-center text-slate-600 dark:text-slate-300 classic:text-slate-600 hover:bg-emerald-50/80 dark:hover:bg-[#082B39] classic:hover:bg-[#fff3eb] hover:text-emerald-700 dark:hover:text-[#00ED64] classic:hover:text-[#F85606] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70 classic:focus-visible:ring-[#F85606]/70 transition-all duration-150 cursor-pointer shrink-0';

const DIVIDER_CLASS = 'w-px h-4 bg-slate-200/85 dark:bg-[#163948] classic:bg-[#e5e7eb] shrink-0';

interface LoginUtilityBarProps {
  /** Renders inline inside the desktop login card's left column instead of a standalone bottom footer dock */
  embedded?: boolean;
  className?: string;
}

export function LoginUtilityBar({ embedded = false, className = '' }: LoginUtilityBarProps) {
  const { theme, setTheme, locale, setLocale } = useCoopSession();
  const tCommon = useTranslations('Common');

  const themeMeta: Record<
    ThemePreference,
    { label: string; switchLabel: string; Icon: typeof Sun; iconClass: string }
  > = {
    light: {
      label: tCommon('lightMode'),
      switchLabel: tCommon('switchToLight'),
      Icon: Sun,
      iconClass: 'text-amber-500',
    },
    dark: {
      label: tCommon('darkMode'),
      switchLabel: tCommon('switchToDark'),
      Icon: Moon,
      iconClass: 'text-[#00ED64]',
    },
    classic: {
      label: tCommon('classicMode'),
      switchLabel: tCommon('switchToClassic'),
      Icon: Flame,
      iconClass: 'text-[#F85606]',
    },
  };

  const currentThemeIndex = THEME_ORDER.indexOf(theme);
  const nextTheme = THEME_ORDER[(currentThemeIndex + 1) % THEME_ORDER.length];
  const currentThemeMeta = themeMeta[theme] || themeMeta.light;
  const nextThemeMeta = themeMeta[nextTheme] || themeMeta.dark;
  const ThemeIcon = currentThemeMeta.Icon;

  const nextLocale: AppLocale = locale === 'en' ? 'bn' : 'en';
  const languageLabel =
    nextLocale === 'bn'
      ? `${tCommon('switchLanguage')} (বাংলা)`
      : `${tCommon('switchLanguage')} (English)`;

  const dock = (
    <div
      className={`inline-flex items-center gap-1 p-1 rounded-2xl border transition-colors ${
        embedded
          ? 'border-slate-200/80 dark:border-[#163948] classic:border-[#e5e7eb] bg-slate-50/85 dark:bg-[#00151F]/80 classic:bg-slate-50/90'
          : 'border-slate-200/85 dark:border-[#163948] classic:border-[#e5e7eb] bg-white/88 dark:bg-[#001E2B]/90 classic:bg-white/95 backdrop-blur-xl shadow-[0_8px_24px_-12px_rgba(15,23,42,0.16)] dark:shadow-[0_12px_30px_-12px_rgba(0,0,0,0.6)]'
      }`}
    >
      <Link
        href="/"
        onClick={() => triggerHaptic('nav')}
        aria-label={tCommon('home')}
        title={tCommon('home')}
        className={BUTTON_BASE}
      >
        <Home className="w-[18px] h-[18px] shrink-0" aria-hidden="true" />
      </Link>

      <span className={DIVIDER_CLASS} aria-hidden="true" />

      <button
        type="button"
        onClick={() => {
          triggerHaptic('selection');
          setTheme(nextTheme);
        }}
        aria-label={`${currentThemeMeta.label}. ${nextThemeMeta.switchLabel}`}
        title={`${currentThemeMeta.label} · ${nextThemeMeta.switchLabel}`}
        className={BUTTON_BASE}
      >
        <ThemeIcon
          className={`w-[18px] h-[18px] shrink-0 ${currentThemeMeta.iconClass}`}
          aria-hidden="true"
        />
      </button>

      <span className={DIVIDER_CLASS} aria-hidden="true" />

      <button
        type="button"
        onClick={() => {
          triggerHaptic('selection');
          setLocale(nextLocale);
        }}
        aria-label={languageLabel}
        title={languageLabel}
        className={BUTTON_BASE}
      >
        <Languages
          className="w-[18px] h-[18px] shrink-0 text-emerald-700 dark:text-[#00ED64] classic:text-[#F85606]"
          aria-hidden="true"
        />
      </button>
    </div>
  );

  if (embedded) {
    return (
      <div
        role="group"
        aria-label="Login utility actions"
        className={`flex items-center justify-center ${className}`}
      >
        {dock}
      </div>
    );
  }

  return (
    <footer
      aria-label="Login utility actions"
      className={`mt-auto pt-4 sm:pt-6 shrink-0 flex items-center justify-center ${className}`}
    >
      {dock}
    </footer>
  );
}
