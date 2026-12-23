import { HydrationBoundary } from '@tanstack/react-query';
import type { Metadata } from 'next';
import { FaqSection } from '../../../components/public/FaqSection.tsx';
import { HowItWorks } from '../../../components/public/HowItWorks.tsx';
import { Rules } from '../../../components/public/Rules.tsx';
import { RulesMobileActionStrip } from '../../../components/public/RulesMobileActionStrip.tsx';
import { prefetchRulesPageState } from '../../../server/serverSideData.ts';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Constitution & Rules — Hayabasa',
  description:
    'Read the complete Hayabasa Joint Capital & Housing Fund Group Constitution (2027–2031), Shariah governance rules, Qard Hasan loan policy, and official constitution PDF.',
  alternates: { canonical: '/rules' },
  openGraph: {
    title: 'Constitution & Rules — Hayabasa',
    description:
      'Read the complete Hayabasa Joint Capital & Housing Fund Group Constitution (2027–2031), Shariah governance rules, Qard Hasan loan policy, and official constitution PDF.',
    url: '/rules',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Constitution & Rules — Hayabasa',
    description:
      'Complete Hayabasa Joint Capital & Housing Fund Group Constitution (2027–2031) and Shariah governance rules.',
  },
};

export default async function RulesPage() {
  const dehydratedState = await prefetchRulesPageState();

  return (
    <HydrationBoundary state={dehydratedState}>
      <div className="space-y-6 sm:space-y-10">
        <RulesMobileActionStrip />

        <div id="rules-charter" className="scroll-mt-4">
          <Rules />
        </div>

        <div id="rules-faq" className="scroll-mt-4">
          <FaqSection embedded />
        </div>

        <div id="rules-how-it-works" className="scroll-mt-4">
          <HowItWorks embedded />
        </div>
      </div>
    </HydrationBoundary>
  );
}
