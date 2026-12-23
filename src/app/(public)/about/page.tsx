import type { Metadata } from 'next';
import { About } from '../../../components/public/About.tsx';

export const metadata: Metadata = {
  title: 'About & Governance Charter — Hayabasa',
  description:
    'Explore the Hayabasa Joint Capital & Housing Fund Group (2027–2031) constitution: Management, Accounts & Bank Holder committees, 75% General Council rules, Faraiz inheritance, and Dhaka community housing goals.',
  alternates: { canonical: '/about' },
  openGraph: {
    title: 'About & Governance Charter — Hayabasa',
    description:
      'Explore the Hayabasa Joint Capital & Housing Fund Group (2027–2031) constitution: Management, Accounts & Bank Holder committees, 75% General Council rules, Faraiz inheritance, and Dhaka community housing goals.',
    url: '/about',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'About & Governance Charter — Hayabasa',
    description:
      'Explore the Hayabasa Joint Capital & Housing Fund Group (2027–2031) constitution and governance framework.',
  },
};

export default function AboutPage() {
  return <About />;
}
