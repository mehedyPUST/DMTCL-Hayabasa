'use client';

import Link from 'next/link';
import {
  CalendarClock,
  ChevronRight,
  Compass,
  Landmark,
  ScrollText,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { MotionCard, type CardHue } from '../layout/MotionCard.tsx';

export function HomeHighlights() {
  const t = useTranslations('Public.highlights');
  const tCadence = useTranslations('Public.hero.cadence');

  const cadenceDates = [
    {
      date: tCadence('d1Date'),
      title: tCadence('d1Title'),
      desc: tCadence('d1Desc'),
      accentClass: 'text-emerald-700 dark:text-[#00ED64]',
    },
    {
      date: tCadence('d2Date'),
      title: tCadence('d2Title'),
      desc: tCadence('d2Desc'),
      accentClass: 'text-teal-700 dark:text-teal-300',
    },
    {
      date: tCadence('d3Date'),
      title: tCadence('d3Title'),
      desc: tCadence('d3Desc'),
      accentClass: 'text-emerald-700 dark:text-[#00ED64]',
    },
    {
      date: tCadence('d4Date'),
      title: tCadence('d4Title'),
      desc: tCadence('d4Desc'),
      accentClass: 'text-slate-700 dark:text-slate-200',
    },
  ];

  const explorePages: Array<{
    href: string;
    index: string;
    label: string;
    eyebrow: string;
    description: string;
    cta: string;
    Icon: typeof Landmark;
    hue: CardHue;
    iconBoxClass: string;
    ctaClass: string;
  }> = [
    {
      href: '/about',
      index: '01.',
      label: t('card1Label'),
      eyebrow: t('card1Eyebrow'),
      description: t('card1Desc'),
      cta: t('card1Cta'),
      Icon: Landmark,
      hue: 'emerald',
      iconBoxClass:
        'bg-emerald-100/85 dark:bg-emerald-950/60 border border-emerald-300/80 dark:border-[#00ED64]/30 text-emerald-700 dark:text-[#00ED64]',
      ctaClass: 'text-emerald-700 dark:text-[#00ED64]',
    },
    {
      href: '/#how-it-works',
      index: '02.',
      label: t('card2Label'),
      eyebrow: t('card2Eyebrow'),
      description: t('card2Desc'),
      cta: t('card2Cta'),
      Icon: Compass,
      hue: 'teal',
      iconBoxClass:
        'bg-teal-100/85 dark:bg-teal-950/60 border border-teal-300/80 dark:border-teal-500/30 text-teal-700 dark:text-teal-300',
      ctaClass: 'text-teal-700 dark:text-teal-300',
    },
    {
      href: '/rules',
      index: '03.',
      label: t('card3Label'),
      eyebrow: t('card3Eyebrow'),
      description: t('card3Desc'),
      cta: t('card3Cta'),
      Icon: ScrollText,
      hue: 'sky',
      iconBoxClass:
        'bg-sky-100/85 dark:bg-sky-950/60 border border-sky-300/80 dark:border-sky-500/30 text-sky-700 dark:text-sky-300',
      ctaClass: 'text-sky-700 dark:text-sky-300',
    },
  ];

  return (
    <div className="w-full space-y-8 sm:space-y-10">
      {/* Monthly Constitutional Cadence (Articles 5, 13–16) */}
      <section className="amanah-card-slate backdrop-blur-xl border rounded-2xl p-5 sm:p-7 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-200/75 dark:border-[#163948]">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-emerald-700 dark:text-[#00ED64]">
              <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{tCadence('eyebrow')}</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
              {tCadence('heading')}
            </h2>
          </div>
          <span className="font-mono text-xs sm:text-[13px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
            {tCadence('meta')}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {cadenceDates.map((item, idx) => {
            const cellLayoutClass =
              idx === 0
                ? 'pb-3.5 sm:pb-5 sm:pr-5 lg:py-1 lg:pl-0 lg:pr-5 border-b sm:border-r lg:border-b-0'
                : idx === 1
                  ? 'py-3.5 sm:pt-0 sm:pb-5 sm:pl-5 lg:py-1 lg:px-5 border-b lg:border-r lg:border-b-0'
                  : idx === 2
                    ? 'py-3.5 sm:pt-5 sm:pb-0 sm:pr-5 lg:py-1 lg:px-5 border-b sm:border-b-0 sm:border-r'
                    : 'pt-3.5 sm:pt-5 sm:pl-5 lg:py-1 lg:pl-5 lg:pr-0';
            return (
              <div
                key={item.date}
                className={`${cellLayoutClass} border-slate-200/80 dark:border-[#163948] space-y-2`}
              >
                <div className={`font-mono text-xs font-semibold tabular-nums ${item.accentClass}`}>
                  {item.date}
                </div>
                <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white">
                  {item.title}
                </h3>
                <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  {item.desc}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3-Column Guide to About, Workflows, and Full Constitution */}
      <section className="w-full space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-3 border-b border-slate-200/75 dark:border-[#163948]">
          <div className="space-y-1">
            <div className="text-[13px] font-semibold text-emerald-700 dark:text-[#00ED64]">
              {t('eyebrow')}
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
              {t('heading')}
            </h2>
          </div>
          <span className="font-mono text-xs sm:text-[13px] tabular-nums text-slate-500 dark:text-slate-400 self-start sm:self-auto">
            {t('meta')}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {explorePages.map((item, idx) => {
            const Icon = item.Icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={(e) => {
                  if (item.href === '/#how-it-works') {
                    const target = document.getElementById('how-it-works');
                    if (target) {
                      e.preventDefault();
                      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }
                  }
                }}
                className="group flex"
              >
                <MotionCard
                  hue={item.hue}
                  delay={idx * 0.04}
                  inView
                  interactive
                  className="w-full rounded-2xl backdrop-blur-xl border p-5 sm:p-6 hover:shadow-[0_8px_22px_-12px_rgba(15,23,42,0.1)] flex flex-col justify-between gap-5 transition-all duration-200"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${item.iconBoxClass}`}
                        >
                          <Icon className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                            {item.label}
                          </h3>
                          <div className="font-mono text-xs text-slate-500 dark:text-slate-400 truncate">
                            {item.eyebrow}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono text-[13px] font-semibold text-slate-400 dark:text-slate-500 shrink-0">
                        {item.index}
                      </span>
                    </div>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                      {item.description}
                    </p>
                  </div>

                  <div
                    className={`pt-3 border-t border-slate-200/75 dark:border-[#163948] inline-flex items-center justify-between text-xs font-semibold ${item.ctaClass}`}
                  >
                    <span>{item.cta}</span>
                    <ChevronRight
                      className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </div>
                </MotionCard>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
