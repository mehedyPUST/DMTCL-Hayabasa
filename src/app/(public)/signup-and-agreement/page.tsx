import { HydrationBoundary } from '@tanstack/react-query';
import type { Metadata } from 'next';
import { SignUpForm } from '../../../components/auth/SignUpForm.tsx';
import { prefetchSignUpPageState } from '../../../server/serverSideData.ts';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Join Jiran & Agreement — Jiran',
  description:
    'Apply for membership in the Jiran Joint Capital & Housing Fund Group and complete the digital membership agreement.',
  alternates: { canonical: '/signup-and-agreement' },
  openGraph: {
    title: 'Join Jiran & Agreement — Jiran',
    description:
      'Apply for membership in the Jiran Joint Capital & Housing Fund Group and complete the digital membership agreement.',
    url: '/signup-and-agreement',
    type: 'website',
  },
};

export default async function SignUpAndAgreementPage() {
  const dehydratedState = await prefetchSignUpPageState();

  return (
    <HydrationBoundary state={dehydratedState}>
      <SignUpForm />
    </HydrationBoundary>
  );
}
