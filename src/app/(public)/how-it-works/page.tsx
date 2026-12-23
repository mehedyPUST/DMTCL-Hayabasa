import type { Metadata } from 'next';
import { FaqSection } from '../../../components/public/FaqSection.tsx';
import { HowItWorks } from '../../../components/public/HowItWorks.tsx';

export const metadata: Metadata = {
  title: 'How It Works — Hayabasa',
  description:
    'Learn how Hayabasa manages monthly savings (৳10,000/share), 4-step interest-free Qard Hasan loans, and 75% member-approved Dhaka community housing.',
  alternates: { canonical: '/how-it-works' },
  openGraph: {
    title: 'How It Works — Hayabasa',
    description:
      'Learn how Hayabasa manages monthly savings (৳10,000/share), 4-step interest-free Qard Hasan loans, and 75% member-approved Dhaka community housing.',
    url: '/how-it-works',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'How It Works — Hayabasa',
    description:
      'Monthly savings, 4-step interest-free Qard Hasan loans, and Dhaka community housing.',
  },
};

export default function HowItWorksPage() {
  return (
    <div className="space-y-8 sm:space-y-10">
      <HowItWorks embedded={false} />
      <FaqSection embedded={false} />
    </div>
  );
}
