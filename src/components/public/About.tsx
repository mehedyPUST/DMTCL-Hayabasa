'use client';

import Link from 'next/link';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Compass,
  KeyRound,
  Landmark,
  Lock,
  Scale,
  ScrollText,
  ShieldCheck,
  Users,
  Vote,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import { useCoopSession } from '../layout/AppProviders.tsx';
import { MotionCard, type CardHue } from '../layout/MotionCard.tsx';

export function About({ embedded = false }: { embedded?: boolean }) {
  const { user } = useCoopSession();
  const t = useTranslations('Public.about');
  const tNav = useTranslations('Navigation');
  const HeadingTag = embedded ? 'h2' : 'h1';

  const pillars: Array<{
    key: string;
    index: string;
    Icon: typeof ShieldCheck;
    title: string;
    description: string;
    hue: CardHue;
    iconBoxClass: string;
  }> = [
    {
      key: 'p1',
      index: '01.',
      Icon: ShieldCheck,
      title: t('p1Title'),
      description: t('p1Desc'),
      hue: 'emerald',
      iconBoxClass:
        'bg-emerald-100/85 dark:bg-emerald-950/60 border border-emerald-300/80 dark:border-[#00ED64]/30 text-emerald-700 dark:text-[#00ED64]',
    },
    {
      key: 'p2',
      index: '02.',
      Icon: Users,
      title: t('p2Title'),
      description: t('p2Desc'),
      hue: 'sky',
      iconBoxClass:
        'bg-sky-100/85 dark:bg-sky-950/60 border border-sky-300/80 dark:border-sky-500/30 text-sky-700 dark:text-sky-300',
    },
    {
      key: 'p3',
      index: '03.',
      Icon: Lock,
      title: t('p3Title'),
      description: t('p3Desc'),
      hue: 'violet',
      iconBoxClass:
        'bg-violet-100/85 dark:bg-violet-950/60 border border-violet-300/80 dark:border-violet-500/30 text-violet-700 dark:text-violet-300',
    },
    {
      key: 'p4',
      index: '04.',
      Icon: Vote,
      title: t('p4Title'),
      description: t('p4Desc'),
      hue: 'amber',
      iconBoxClass:
        'bg-amber-100/85 dark:bg-amber-950/60 border border-amber-300/80 dark:border-amber-500/30 text-amber-700 dark:text-amber-300',
    },
    {
      key: 'p5',
      index: '05.',
      Icon: KeyRound,
      title: t('p5Title'),
      description: t('p5Desc'),
      hue: 'teal',
      iconBoxClass:
        'bg-teal-100/85 dark:bg-teal-950/60 border border-teal-300/80 dark:border-teal-500/30 text-teal-700 dark:text-teal-300',
    },
  ];

  const quickFacts = [
    {
      key: 'f1',
      label: t('quickFacts.f1Label'),
      value: t('quickFacts.f1Value'),
      note: t('quickFacts.f1Note'),
      accentClass: 'text-emerald-700 dark:text-[#00ED64]',
    },
    {
      key: 'f2',
      label: t('quickFacts.f2Label'),
      value: t('quickFacts.f2Value'),
      note: t('quickFacts.f2Note'),
      accentClass: 'text-blue-700 dark:text-blue-400',
    },
    {
      key: 'f3',
      label: t('quickFacts.f3Label'),
      value: t('quickFacts.f3Value'),
      note: t('quickFacts.f3Note'),
      accentClass: 'text-purple-700 dark:text-purple-400',
    },
    {
      key: 'f4',
      label: t('quickFacts.f4Label'),
      value: t('quickFacts.f4Value'),
      note: t('quickFacts.f4Note'),
      accentClass: 'text-amber-700 dark:text-amber-400',
    },
  ];

  const governanceUnits: Array<{
    key: string;
    code: string;
    title: string;
    desc: string;
    hue: CardHue;
    Icon: typeof Landmark;
    iconBoxClass: string;
  }> = [
    {
      key: 'g1',
      code: t('governance.g1Code'),
      title: t('governance.g1Title'),
      desc: t('governance.g1Desc'),
      hue: 'emerald',
      Icon: Vote,
      iconBoxClass:
        'bg-emerald-100/85 dark:bg-emerald-950/60 border border-emerald-300/80 dark:border-[#00ED64]/30 text-emerald-700 dark:text-[#00ED64]',
    },
    {
      key: 'g2',
      code: t('governance.g2Code'),
      title: t('governance.g2Title'),
      desc: t('governance.g2Desc'),
      hue: 'sky',
      Icon: Users,
      iconBoxClass:
        'bg-sky-100/85 dark:bg-sky-950/60 border border-sky-300/80 dark:border-sky-500/30 text-sky-700 dark:text-sky-300',
    },
    {
      key: 'g3',
      code: t('governance.g3Code'),
      title: t('governance.g3Title'),
      desc: t('governance.g3Desc'),
      hue: 'violet',
      Icon: Scale,
      iconBoxClass:
        'bg-violet-100/85 dark:bg-violet-950/60 border border-violet-300/80 dark:border-violet-500/30 text-violet-700 dark:text-violet-300',
    },
    {
      key: 'g4',
      code: t('governance.g4Code'),
      title: t('governance.g4Title'),
      desc: t('governance.g4Desc'),
      hue: 'amber',
      iconBoxClass:
        'bg-amber-100/85 dark:bg-amber-950/60 border border-amber-300/80 dark:border-amber-500/30 text-amber-700 dark:text-amber-300',
      Icon: Landmark,
    },
  ];

  const policyRules = [
    {
      key: 'r1',
      code: t('policies.r1Code'),
      title: t('policies.r1Title'),
      desc: t('policies.r1Desc'),
    },
    {
      key: 'r2',
      code: t('policies.r2Code'),
      title: t('policies.r2Title'),
      desc: t('policies.r2Desc'),
    },
    {
      key: 'r3',
      code: t('policies.r3Code'),
      title: t('policies.r3Title'),
      desc: t('policies.r3Desc'),
    },
    {
      key: 'r4',
      code: t('policies.r4Code'),
      title: t('policies.r4Title'),
      desc: t('policies.r4Desc'),
    },
    {
      key: 'r5',
      code: t('policies.r5Code'),
      title: t('policies.r5Title'),
      desc: t('policies.r5Desc'),
    },
    {
      key: 'r6',
      code: t('policies.r6Code'),
      title: t('policies.r6Title'),
      desc: t('policies.r6Desc'),
    },
  ];

  const objectives = [
    t('covenant.obj1'),
    t('covenant.obj2'),
    t('covenant.obj3'),
    t('covenant.obj4'),
  ];

  const eligibilities = [
    t('covenant.elig1'),
    t('covenant.elig2'),
    t('covenant.elig3'),
    t('covenant.elig4'),
  ];

  const aspirations = [
    t('vision.asp1'),
    t('vision.asp2'),
    t('vision.asp3'),
  ];

  if (embedded) {
    return (
      <div className="w-full text-slate-900 dark:text-slate-100">
        <section className="space-y-5 sm:space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200/75 dark:border-[#163948]">
            <div className="max-w-3xl space-y-2">
              <div className="text-[13px] font-semibold text-emerald-700 dark:text-[#00ED64]">
                {t('eyebrow')}
              </div>
              <HeadingTag className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                {t('heading')}
              </HeadingTag>
            </div>
            <span className="font-mono text-[13px] text-slate-600 dark:text-slate-300 shrink-0">
              {t('safeguardsBadge')}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-4">
            {pillars.map((pillar, idx) => {
              const Icon = pillar.Icon;
              const spanClass = idx < 3 ? 'xl:col-span-2' : 'xl:col-span-3';
              return (
                <MotionCard
                  key={pillar.key}
                  hue={pillar.hue}
                  delay={idx * 0.03}
                  inView
                  className={`${spanClass} backdrop-blur-xl rounded-2xl border p-5 space-y-3 transition-all duration-200`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center ${pillar.iconBoxClass}`}
                    >
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <span className="font-mono text-[13px] font-semibold text-slate-500 dark:text-slate-400">
                      {pillar.index}
                    </span>
                  </div>
                  <h3 className="text-base sm:text-[17px] font-semibold text-slate-900 dark:text-white">
                    {pillar.title}
                  </h3>
                  <p className="text-sm sm:text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed">
                    {pillar.description}
                  </p>
                </MotionCard>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="w-full space-y-8 sm:space-y-10 text-slate-900 dark:text-slate-100">
      {/* Hero / Official Charter Identity Banner */}
      <MotionCard
        as="section"
        hue="emerald"
        className="backdrop-blur-xl border rounded-2xl p-5 sm:p-8 lg:p-10 space-y-6"
      >
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-6 border-b border-slate-200/80 dark:border-[#163948]">
          <div className="max-w-3xl space-y-3">
            <div className="text-[13px] font-semibold text-emerald-700 dark:text-[#00ED64]">
              {t('eyebrow')}
            </div>
            <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              {t('officialTitle')}
            </div>
            <HeadingTag className="text-2xl sm:text-3xl lg:text-4xl font-bold tracking-[-0.02em] text-slate-900 dark:text-white leading-[1.15] text-balance">
              {t('heading')}
            </HeadingTag>
            {t('subheading') ? (
              <p className="text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed max-w-2xl">
                {t('subheading')}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link
              href="/rules"
              className="group min-h-[42px] px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 dark:from-[#00684A] dark:to-[#05875C] dark:hover:from-[#05875C] dark:hover:to-[#13AA52] text-white text-[13px] font-semibold shadow-sm shadow-emerald-600/20 active:scale-[0.98] transition-all inline-flex items-center gap-2 whitespace-nowrap"
            >
              <ScrollText className="w-4 h-4" aria-hidden="true" />
              <span>{t('readCharterBtn')}</span>
            </Link>
            <Link
              href="/how-it-works"
              className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300/90 dark:border-[#1c4b5e] bg-white/95 dark:bg-[#02232D] hover:bg-slate-50 dark:hover:bg-[#082B39] text-slate-800 dark:text-slate-100 text-[13px] font-medium transition-colors inline-flex items-center gap-2 whitespace-nowrap"
            >
              <Compass className="w-4 h-4" aria-hidden="true" />
              <span>{t('howItWorksBtn')}</span>
            </Link>
          </div>
        </div>

        {/* 4-Column Constitutional Quick Facts Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {quickFacts.map((fact, idx) => {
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
                key={fact.key}
                className={`${cellLayoutClass} border-slate-200/80 dark:border-[#163948] space-y-1.5`}
              >
                <div className={`text-xs font-semibold ${fact.accentClass}`}>
                  {fact.label}
                </div>
                <div className="font-mono text-lg sm:text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                  {fact.value}
                </div>
                <p className="text-xs sm:text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed">
                  {fact.note}
                </p>
              </div>
            );
          })}
        </div>
      </MotionCard>

      {/* Section 1: Founding Covenant (Articles 01–04) */}
      <section className="amanah-card-slate backdrop-blur-xl border rounded-2xl p-5 sm:p-8 space-y-6">
        <div className="space-y-1.5 pb-4 border-b border-slate-200/75 dark:border-[#163948]">
          <div className="text-[13px] font-semibold text-emerald-700 dark:text-[#00ED64]">
            {t('covenant.eyebrow')}
          </div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            {t('covenant.heading')}
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8">
          <div className="space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                {t('covenant.objTitle')}
              </h3>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {t('covenant.objIntro')}
              </p>
            </div>
            <ul className="space-y-2.5">
              {objectives.map((item, idx) => (
                <li
                  key={item}
                  className="flex items-start gap-3 text-sm sm:text-[15px] text-slate-800 dark:text-slate-200 leading-relaxed"
                >
                  <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-[#00ED64] pt-1 shrink-0 tabular-nums">
                    {`0${idx + 1}.`}
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-4 lg:border-l lg:border-slate-200/80 lg:dark:border-[#163948] lg:pl-8">
            <div className="space-y-1.5">
              <h3 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                {t('covenant.eligTitle')}
              </h3>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {t('covenant.eligIntro')}
              </p>
            </div>
            <ul className="space-y-2.5">
              {eligibilities.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-2.5 text-sm sm:text-[15px] text-slate-800 dark:text-slate-200 leading-relaxed"
                >
                  <CheckCircle2
                    className="w-4 h-4 text-emerald-600 dark:text-[#00ED64] mt-1 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Section 2: Dual-Committee Governance & Chequebook Custody (Articles 6, 13–16) */}
      <section className="space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 pb-4 border-b border-slate-200/75 dark:border-[#163948]">
          <div className="space-y-1.5">
            <div className="text-[13px] font-semibold text-emerald-700 dark:text-[#00ED64]">
              {t('governance.eyebrow')}
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
              {t('governance.heading')}
            </h2>
          </div>
          <p className="text-xs sm:text-[13px] font-medium text-slate-600 dark:text-slate-300 max-w-md lg:text-right">
            {t('governance.ruleNote')}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {governanceUnits.map((unit, idx) => {
            const Icon = unit.Icon;
            return (
              <MotionCard
                key={unit.key}
                hue={unit.hue}
                delay={idx * 0.03}
                inView
                className="backdrop-blur-xl rounded-2xl border p-5 sm:p-6 space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center ${unit.iconBoxClass}`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {unit.code}
                  </span>
                </div>
                <h3 className="text-base sm:text-[17px] font-semibold text-slate-900 dark:text-white">
                  {unit.title}
                </h3>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {unit.desc}
                </p>
              </MotionCard>
            );
          })}
        </div>
      </section>

      {/* Section 3: Statutory Member Protections (Articles 05–12, 17–18, 21–22) */}
      <section className="amanah-card-slate backdrop-blur-xl border rounded-2xl p-5 sm:p-8 space-y-6">
        <div className="space-y-1.5 pb-4 border-b border-slate-200/75 dark:border-[#163948]">
          <div className="text-[13px] font-semibold text-emerald-700 dark:text-[#00ED64]">
            {t('policies.eyebrow')}
          </div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            {t('policies.heading')}
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6">
          {policyRules.map((rule) => (
            <div
              key={rule.key}
              className="pb-5 border-b border-slate-200/75 dark:border-[#163948] last:border-b-0 md:nth-last-2:border-b-0 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {rule.title}
                </h3>
                <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-[#00ED64] shrink-0">
                  {rule.code}
                </span>
              </div>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {rule.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Section 4: VISION-36 & Long-Term Ummah Aspirations (Articles 19–20) */}
      <section className="space-y-5">
        <div className="space-y-1.5 pb-4 border-b border-slate-200/75 dark:border-[#163948]">
          <div className="text-[13px] font-semibold text-emerald-700 dark:text-[#00ED64]">
            {t('vision.eyebrow')}
          </div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            {t('vision.heading')}
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <MotionCard
            hue="deep-emerald"
            inView
            className="lg:col-span-5 backdrop-blur-xl rounded-2xl border p-5 sm:p-6 flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="w-9 h-9 rounded-xl bg-emerald-100/85 dark:bg-emerald-950/60 border border-emerald-300/80 dark:border-[#00ED64]/30 text-emerald-700 dark:text-[#00ED64] flex items-center justify-center">
                  <Building2 className="w-4 h-4" aria-hidden="true" />
                </div>
                <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-[#00ED64]">
                  {t('vision.visionBadge')}
                </span>
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {t('vision.visionTitle')}
              </h3>
              <p className="text-sm sm:text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed">
                {t('vision.visionBody')}
              </p>
            </div>
          </MotionCard>

          <MotionCard
            hue="teal"
            inView
            className="lg:col-span-7 backdrop-blur-xl rounded-2xl border p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                {t('vision.aspTitle')}
              </h3>
              <span className="font-mono text-xs font-semibold text-teal-700 dark:text-teal-300">
                {t('vision.aspBadge')}
              </span>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-300">
              {t('vision.aspNote')}
            </p>
            <ul className="space-y-2.5">
              {aspirations.map((asp, idx) => (
                <li
                  key={asp}
                  className="flex items-start gap-3 text-sm text-slate-800 dark:text-slate-200 leading-relaxed"
                >
                  <span className="font-mono text-xs font-semibold text-teal-700 dark:text-teal-300 pt-0.5 shrink-0 tabular-nums">
                    {`0${idx + 1}.`}
                  </span>
                  <span>{asp}</span>
                </li>
              ))}
            </ul>
          </MotionCard>
        </div>
      </section>

      {/* Section 5: Digital Platform Safeguards (5 Core Safeguards) */}
      <section className="space-y-6">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.1 }}
          transition={{ duration: 0.2 }}
          className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-slate-200/75 dark:border-[#163948]"
        >
          <div className="max-w-3xl space-y-1.5">
            <div className="text-[13px] font-semibold text-emerald-700 dark:text-[#00ED64]">
              {t('digitalEyebrow')}
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
              {t('digitalHeading')}
            </h2>
          </div>
          <span className="font-mono text-[13px] text-slate-600 dark:text-slate-300 shrink-0">
            {t('safeguardsBadge')}
          </span>
        </motion.div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-4">
          {pillars.map((pillar, idx) => {
            const Icon = pillar.Icon;
            const spanClass = idx < 3 ? 'xl:col-span-2' : 'xl:col-span-3';
            return (
              <MotionCard
                key={pillar.key}
                hue={pillar.hue}
                delay={idx * 0.03}
                inView
                className={`${spanClass} backdrop-blur-xl rounded-2xl border p-5 space-y-3 transition-all duration-200`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center ${pillar.iconBoxClass}`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <span className="font-mono text-[13px] font-semibold text-slate-500 dark:text-slate-400">
                    {pillar.index}
                  </span>
                </div>
                <h3 className="text-base sm:text-[17px] font-semibold text-slate-900 dark:text-white">
                  {pillar.title}
                </h3>
                <p className="text-sm sm:text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed">
                  {pillar.description}
                </p>
              </MotionCard>
            );
          })}
        </div>
      </section>

      {/* Bottom Constitutional CTA */}
      <MotionCard
        hue="emerald"
        inView
        className="backdrop-blur-xl rounded-2xl border p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-5"
      >
        <div className="space-y-1.5 max-w-2xl">
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white text-balance">
            {t('ctaHeading')}
          </h2>
          <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            {t('ctaDesc')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link
            href="/rules"
            className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300/90 dark:border-[#1c4b5e] bg-white/95 dark:bg-[#02232D] hover:bg-slate-50 dark:hover:bg-[#082B39] text-[13px] font-semibold text-slate-800 dark:text-slate-100 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
          >
            <ScrollText className="w-4 h-4" aria-hidden="true" />
            <span>{t('ctaSecondary')}</span>
          </Link>
          <Link
            href={user ? '/dashboard' : '/signup-and-agreement'}
            className="group min-h-[42px] px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 dark:from-[#00684A] dark:to-[#05875C] dark:hover:from-[#05875C] dark:hover:to-[#13AA52] text-white text-[13px] font-semibold inline-flex items-center gap-2 shadow-sm shadow-emerald-600/20 active:scale-[0.98] transition-all whitespace-nowrap"
          >
            <span>{user ? tNav('dashboard') : t('ctaPrimary')}</span>
            <ArrowRight
              className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
        </div>
      </MotionCard>
    </div>
  );
}
