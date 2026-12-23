'use client';

import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { useTranslations } from 'next-intl';

export function OfflineIndicator() {
  const tPwa = useTranslations('PWA');
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncStatus = () => setIsOffline(!window.navigator.onLine);
    syncStatus();
    window.addEventListener('online', syncStatus);
    window.addEventListener('offline', syncStatus);
    return () => {
      window.removeEventListener('online', syncStatus);
      window.removeEventListener('offline', syncStatus);
    };
  }, []);

  if (!isOffline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 max-w-[calc(100vw-1.5rem-env(safe-area-inset-left)-env(safe-area-inset-right))] z-[120] px-4 py-2 rounded-full border border-amber-300/80 dark:border-amber-800/80 bg-amber-50/88 dark:bg-slate-900/88 backdrop-blur-md shadow-lg flex items-center gap-2 text-xs font-medium text-amber-900 dark:text-amber-300"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{tPwa('offlineBanner')}</span>
    </div>
  );
}
