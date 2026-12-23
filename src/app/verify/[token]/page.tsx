import type { Metadata } from 'next';
import { AgreementVerificationCard } from '../../../components/public/AgreementVerificationCard.tsx';
import { getPublicAgreementVerification } from '../../../server/serverSideData.ts';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Verify Digital Membership Agreement — Hayabasa',
  description:
    'Verify cooperative membership credentials, joining date, approval date, and active status.',
  openGraph: {
    title: 'Verify Digital Membership Agreement — Hayabasa',
    description:
      'Verify cooperative membership credentials, joining date, approval date, and active status.',
    type: 'website',
  },
  robots: {
    index: false,
    follow: false,
  },
};

export default async function VerifyAgreementPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const decodedToken = (() => {
    try {
      return decodeURIComponent(token);
    } catch {
      return token;
    }
  })();
  const { verification, projectHeading } = await getPublicAgreementVerification(decodedToken);

  return (
    <AgreementVerificationCard
      verification={verification}
      projectHeading={projectHeading}
      searchedToken={decodedToken}
    />
  );
}
