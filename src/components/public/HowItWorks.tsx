'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  HandCoins,
  HelpCircle,
  LockKeyhole,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
  Vote,
  Wallet,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCoopSession } from '../layout/AppProviders.tsx';

type RoleGuideKey = 'member' | 'manager' | 'admin';

interface GuideStep {
  number: string;
  title: string;
  summary: string;
  actionHint: string;
  Icon: LucideIcon;
}

interface RoleGuide {
  key: RoleGuideKey;
  label: string;
  headline: string;
  steps: GuideStep[];
}

export function HowItWorks({ embedded = true }: { embedded?: boolean }) {
  const { user } = useCoopSession();
  const t = useTranslations('Public.howItWorks');
  const tNav = useTranslations('Navigation');
  const [activeRole, setActiveRole] = useState<RoleGuideKey>('member');

  const roleGuides: RoleGuide[] = [
    {
      key: 'member',
      label: t('roles.member.label'),
      headline: t('roles.member.headline'),
      steps: [
        {
          number: '01.',
          title: t('roles.member.s1Title'),
          summary: t('roles.member.s1Summary'),
          actionHint: t('roles.member.s1Hint'),
          Icon: UserCheck,
        },
        {
          number: '02.',
          title: t('roles.member.s2Title'),
          summary: t('roles.member.s2Summary'),
          actionHint: t('roles.member.s2Hint'),
          Icon: Wallet,
        },
        {
          number: '03.',
          title: t('roles.member.s3Title'),
          summary: t('roles.member.s3Summary'),
          actionHint: t('roles.member.s3Hint'),
          Icon: HandCoins,
        },
        {
          number: '04.',
          title: t('roles.member.s4Title'),
          summary: t('roles.member.s4Summary'),
          actionHint: t('roles.member.s4Hint'),
          Icon: Vote,
        },
      ],
    },
    {
      key: 'manager',
      label: t('roles.manager.label'),
      headline: t('roles.manager.headline'),
      steps: [
        {
          number: '01.',
          title: t('roles.manager.s1Title'),
          summary: t('roles.manager.s1Summary'),
          actionHint: t('roles.manager.s1Hint'),
          Icon: ClipboardCheck,
        },
        {
          number: '02.',
          title: t('roles.manager.s2Title'),
          summary: t('roles.manager.s2Summary'),
          actionHint: t('roles.manager.s2Hint'),
          Icon: Vote,
        },
        {
          number: '03.',
          title: t('roles.manager.s3Title'),
          summary: t('roles.manager.s3Summary'),
          actionHint: t('roles.manager.s3Hint'),
          Icon: CheckCircle2,
        },
        {
          number: '04.',
          title: t('roles.manager.s4Title'),
          summary: t('roles.manager.s4Summary'),
          actionHint: t('roles.manager.s4Hint'),
          Icon: Building2,
        },
      ],
    },
    {
      key: 'admin',
      label: t('roles.admin.label'),
      headline: t('roles.admin.headline'),
      steps: [
        {
          number: '01.',
          title: t('roles.admin.s1Title'),
          summary: t('roles.admin.s1Summary'),
          actionHint: t('roles.admin.s1Hint'),
          Icon: ShieldCheck,
        },
        {
          number: '02.',
          title: t('roles.admin.s2Title'),
          summary: t('roles.admin.s2Summary'),
          actionHint: t('roles.admin.s2Hint'),
          Icon: Settings,
        },
        {
          number: '03.',
          title: t('roles.admin.s3Title'),
          summary: t('roles.admin.s3Summary'),
          actionHint: t('roles.admin.s3Hint'),
          Icon: FileCheck2,
        },
        {
          number: '04.',
          title: t('roles.admin.s4Title'),
          summary: t('roles.admin.s4Summary'),
          actionHint: t('roles.admin.s4Hint'),
          Icon: LockKeyhole,
        },
      ],
    },
  ];

  const currentGuide = roleGuides.find((g) => g.key === activeRole) || roleGuides[0];
  const HeadingTag = embedded ? 'h2' : 'h1';

  return (
    <div className="w-full text-slate-900 dark:text-slate-100">
      <section className="space-y-6 sm:space-y-7">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200/75 dark:border-[#163948]">
          <div className="max-w-2xl space-y-1.5 animate__animated animate__fadeInUp animate__faster">
            <div className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-emerald-700 dark:text-[#00ED64]">
              <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('eyebrow')}</span>
            </div>
            <HeadingTag
              className={
                embedded
                  ? 'text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance'
                  : 'text-2xl sm:text-3xl lg:text-4xl font-bold tracking-[-0.02em] text-slate-900 dark:text-white text-balance'
              }
            >
              {t('heading')}
            </HeadingTag>
            <p
              key={currentGuide.key}
              className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-300 leading-relaxed animate__animated animate__fadeIn animate__faster"
            >
              {currentGuide.headline}
            </p>
          </div>

          <div
            role="tablist"
            aria-label={t('selectRoleGuide')}
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl border border-slate-200/85 dark:border-[#163948] bg-slate-100/85 dark:bg-[#00151F]/80 self-start lg:self-auto"
          >
            {roleGuides.map((guide) => {
              const selected = guide.key === activeRole;
              return (
                <button
                  key={guide.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveRole(guide.key)}
                  className={`relative px-3.5 py-2 rounded-lg text-[13px] font-semibold transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 ${
                    selected
                      ? 'text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-[#00ED64]'
                  }`}
                >
                  {selected && (
                    <motion.span
                      layoutId="how-it-works-role-tab"
                      transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                      className="absolute inset-0 rounded-lg bg-emerald-700 dark:bg-[#00684A] shadow-xs border border-emerald-600/80 dark:border-[#00ED64]/40"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{guide.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={currentGuide.key}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4"
          >
            {currentGuide.steps.map((step, idx) => {
              const Icon = step.Icon;
              const isTeal = idx % 2 === 1;
              const iconBoxClass = isTeal
                ? 'bg-teal-50 dark:bg-teal-950/60 border border-teal-200/80 dark:border-teal-500/30 text-teal-700 dark:text-teal-300'
                : 'bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/80 dark:border-[#00ED64]/30 text-emerald-700 dark:text-[#00ED64]';
              const hintColorClass = isTeal
                ? 'text-teal-700 dark:text-teal-300'
                : 'text-emerald-700 dark:text-[#00ED64]';
              return (
                <div
                  key={step.number}
                  className="rounded-xl border border-slate-200/85 dark:border-[#163948] bg-white/95 dark:bg-[#02232D]/94 shadow-[0_2px_10px_-6px_rgba(15,23,42,0.06)] dark:shadow-[0_6px_20px_-12px_rgba(0,10,15,0.5)] p-5 flex flex-col justify-between gap-4 transition-colors duration-150 hover:border-emerald-400/70 dark:hover:border-[#00ED64]/42"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${iconBoxClass}`}>
                        <Icon className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <span className="font-mono text-[13px] font-semibold text-slate-400 dark:text-slate-500">
                        {step.number}
                      </span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      {step.title}
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      {step.summary}
                    </p>
                  </div>

                  <div className={`pt-3 border-t border-slate-200/75 dark:border-[#163948] text-xs font-medium ${hintColorClass}`}>
                    {step.actionHint}
                  </div>
                </div>
              );
            })}
          </motion.div>
        </AnimatePresence>

        <div className="pt-4 border-t border-slate-200/75 dark:border-[#163948] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-[13px] text-slate-700 dark:text-slate-300">
            <Users className="w-4 h-4 text-emerald-600 dark:text-[#00ED64] shrink-0" aria-hidden="true" />
            <span>
              <strong className="font-semibold text-slate-900 dark:text-white">
                {t('quickRuleLabel')}
              </strong>{' '}
              {t('quickRuleText')}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link
              href="/rules"
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300/90 dark:border-[#1c4b5e] bg-white/95 dark:bg-[#02232D] text-[13px] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#082B39] active:scale-[0.98] transition-all inline-flex items-center whitespace-nowrap"
            >
              {tNav('rules')}
            </Link>
            <Link
              href={user ? '/dashboard' : '/signup-and-agreement'}
              className="group min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 dark:from-[#00684A] dark:to-[#05875C] dark:hover:from-[#05875C] dark:hover:to-[#13AA52] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 shadow-sm shadow-emerald-600/20 active:scale-[0.98] transition-all whitespace-nowrap"
            >
              <span>{user ? tNav('dashboard') : tNav('joinAmanah')}</span>
              <ArrowRight
                className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
