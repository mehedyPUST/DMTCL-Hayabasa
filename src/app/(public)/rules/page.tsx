import { HydrationBoundary } from '@tanstack/react-query';
import type { Metadata } from 'next';
import { FaqSection } from '../../../components/public/FaqSection.tsx';
import { HowItWorks } from '../../../components/public/HowItWorks.tsx';
import { Rules } from '../../../components/public/Rules.tsx';
import { RulesMobileActionStrip } from '../../../components/public/RulesMobileActionStrip.tsx';
import { prefetchRulesPageState } from '../../../server/serverSideData.ts';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Cooperative Rules & Shariah Charter — Amanah',
  description:
    'Read the complete Amanah Cooperative Constitution (2027–2036), Shariah governance rules, loan policy, and official constitution PDF.',
  alternates: { canonical: '/rules' },
  openGraph: {
    title: 'Cooperative Rules & Shariah Charter — Amanah',
    description:
      'Read the complete Amanah Cooperative Constitution (2027–2036), Shariah governance rules, loan policy, and official constitution PDF.',
    url: '/rules',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Cooperative Rules & Shariah Charter — Amanah',
    description:
      'Complete Amanah Cooperative Constitution (2027–2036) and Shariah governance rules.',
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
