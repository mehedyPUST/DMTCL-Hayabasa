'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import Skeleton from 'react-loading-skeleton';
import { AmanahLoadingLogo } from '../components/layout/AmanahLogo.tsx';
import { useCoopSession } from '../components/layout/AppProviders.tsx';

export default function AppLoading() {
  const tCommon = useTranslations('Common');
  const { hasVisitedBefore } = useCoopSession();
  const [isFirstVisitLoad] = useState<boolean>(() => !hasVisitedBefore);

  const logoSplashContent = (
    <div className="relative flex flex-col items-center animate__animated animate__fadeIn">
      <div className="mb-6">
        <AmanahLoadingLogo variant="mark" size="xl" />
      </div>

      <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
        {tCommon('brandName')}
      </h1>
      <p className="mt-1.5 max-w-xs text-[13px] sm:text-sm font-medium leading-relaxed text-slate-600 dark:text-slate-300 text-balance">
        {tCommon('loadingHeroSubtitle')}
      </p>

      <div className="mt-6 w-36 amanah-progress-track" aria-hidden="true">
        <span className="amanah-progress-indicator" />
      </div>
      <p className="mt-3 text-xs font-medium tracking-wide text-emerald-700/90 dark:text-[#00ED64]/90">
        {tCommon('loadingWorkspace')}
      </p>
    </div>
  );

  if (isFirstVisitLoad) {
    return (
      <div
        className="min-h-dvh w-full amanah-ambient-canvas flex flex-col items-center justify-center pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(1.5rem,env(safe-area-inset-left))] pr-[max(1.5rem,env(safe-area-inset-right))] text-center"
        role="status"
        aria-live="polite"
        aria-label={tCommon('loadingAppAria')}
      >
        <div className="amanah-route-progress" aria-hidden="true" />
        {logoSplashContent}
      </div>
    );
  }

  return (
    <div
      className="min-h-dvh w-full amanah-ambient-canvas"
      role="status"
      aria-live="polite"
      aria-label={tCommon('loadingAppAria')}
    >
      <div className="amanah-route-progress" aria-hidden="true" />

      {/* Mobile keeps branded loading screen */}
      <div className="lg:hidden min-h-dvh w-full flex flex-col items-center justify-center pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(1.5rem,env(safe-area-inset-left))] pr-[max(1.5rem,env(safe-area-inset-right))] text-center">
        {logoSplashContent}
      </div>

      {/* Desktop repeat visits & reloads render a clean workspace skeleton without logo splash */}
      <div className="hidden lg:flex max-w-[1380px] mx-auto w-full flex-col gap-3 p-3">
        <div className="h-[58px] w-full rounded-2xl border border-slate-200/80 dark:border-slate-800/80 bg-white/95 dark:bg-slate-900/90 shadow-2xs px-6 flex items-center justify-between">
          <Skeleton width={120} height={22} />
          <div className="flex items-center gap-6">
            <Skeleton width={56} height={14} />
            <Skeleton width={56} height={14} />
            <Skeleton width={56} height={14} />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton width={76} height={34} borderRadius={8} />
            <Skeleton width={112} height={34} borderRadius={8} />
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800/80 bg-white/95 dark:bg-slate-900/90 shadow-2xs p-6 space-y-4">
          <Skeleton width={180} height={16} />
          <Skeleton width="55%" height={36} />
          <Skeleton width="72%" height={18} />
          <div className="grid grid-cols-4 gap-3 pt-2">
            {[1, 2, 3, 4].map((item) => (
              <Skeleton key={item} height={92} borderRadius={12} />
            ))}
          </div>
        </div>

        <div className="grid grid-cols-12 gap-3">
          <div className="col-span-7 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 bg-white/95 dark:bg-slate-900/90 shadow-2xs p-5 space-y-3">
            <Skeleton width={210} height={20} />
            <Skeleton height={180} borderRadius={12} />
          </div>
          <div className="col-span-5 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 bg-white/95 dark:bg-slate-900/90 shadow-2xs p-5 space-y-3">
            <Skeleton width={180} height={20} />
            <Skeleton height={180} borderRadius={12} />
          </div>
        </div>
      </div>
    </div>
  );
}
