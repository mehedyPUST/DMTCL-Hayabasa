import type { Metadata } from 'next';
import { AgreementVerificationCard } from '../../components/public/AgreementVerificationCard.tsx';
import { getPublicFundHeading } from '../../server/serverSideData.ts';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Verify Digital Membership Agreement — Hayabasa',
  description:
    'Look up and verify a Hayabasa Housing Fund Group Digital Membership Agreement by Agreement ID or Member ID.',
  alternates: { canonical: '/verify' },
  openGraph: {
    title: 'Verify Digital Membership Agreement — Hayabasa',
    description:
      'Look up and verify a Hayabasa Housing Fund Group Digital Membership Agreement by Agreement ID or Member ID.',
    url: '/verify',
    type: 'website',
  },
};

export default async function VerifyIndexPage() {
  const projectHeading = await getPublicFundHeading();

  return <AgreementVerificationCard verification={null} projectHeading={projectHeading} />;
}
