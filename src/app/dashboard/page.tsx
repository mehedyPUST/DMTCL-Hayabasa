import { HydrationBoundary } from '@tanstack/react-query';
import type { Metadata } from 'next';
import { DashboardShell } from '../../components/layout/DashboardShell.tsx';
import { prefetchDashboardPageState } from '../../server/serverSideData.ts';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Members Dashboard — Hayabasa',
  robots: {
    index: false,
    follow: false,
  },
};

export default async function DashboardPage() {
  const dehydratedState = await prefetchDashboardPageState();

  return (
    <HydrationBoundary state={dehydratedState}>
      <DashboardShell />
    </HydrationBoundary>
  );
}
