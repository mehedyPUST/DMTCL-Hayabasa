import type { Metadata } from 'next';
import { About } from '../../../components/public/About.tsx';

export const metadata: Metadata = {
  title: 'About & Governance Charter — Amanah',
  description:
    'Explore the Amanah 2027–2036 Shariah cooperative constitution: dual Shura & Savings committees, chequebook banking custody, 75% governance rules, Faraiz inheritance, and VISION-36 goals.',
  alternates: { canonical: '/about' },
  openGraph: {
    title: 'About & Governance Charter — Amanah',
    description:
      'Explore the Amanah 2027–2036 Shariah cooperative constitution: dual Shura & Savings committees, chequebook banking custody, 75% governance rules, Faraiz inheritance, and VISION-36 goals.',
    url: '/about',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'About & Governance Charter — Amanah',
    description:
      'Explore the Amanah 2027–2036 Shariah cooperative constitution and governance framework.',
  },
};

export default function AboutPage() {
  return <About />;
}
