import { HydrationBoundary } from '@tanstack/react-query';
import type { Metadata } from 'next';
import { SignInForm } from '../../../components/auth/SignInForm.tsx';
import { prefetchLoginPageState } from '../../../server/serverSideData.ts';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Sign In — Jiran',
  description: 'Securely sign in to the Jiran Housing Fund Group member dashboard.',
  alternates: { canonical: '/login' },
  openGraph: {
    title: 'Sign In — Jiran',
    description: 'Securely sign in to the Jiran Housing Fund Group member dashboard.',
    url: '/login',
    type: 'website',
  },
};

export default async function LoginPage() {
  const dehydratedState = await prefetchLoginPageState();

  return (
    <HydrationBoundary state={dehydratedState}>
      <SignInForm />
    </HydrationBoundary>
  );
}
