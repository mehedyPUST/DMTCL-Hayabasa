'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useCoopSession } from './AppProviders.tsx';

const MIN_SPLASH_MS = 380;
const MAX_SPLASH_MS = 1600;
const EXIT_DURATION_MS = 280;
const BOOTED_STORAGE_KEY = 'jiran_pwa_booted';

export function PwaBootSplash() {
  const tCommon = useTranslations('Common');
  const { authChecking } = useCoopSession();
  const [exiting, setExiting] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const mountTimeRef = useRef<number>(Date.now());
  const startedExitRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || dismissed) return;

    const root = document.documentElement;
    const isPwaLaunch = root.getAttribute('data-pwa-launch') === '1';
    if (!isPwaLaunch) {
      setDismissed(true);
      return;
    }

    const beginExit = () => {
      if (startedExitRef.current) return;
      startedExitRef.current = true;
      try {
        window.sessionStorage.setItem(BOOTED_STORAGE_KEY, '1');
      } catch {
        // ignore storage restrictions
      }
      setExiting(true);
      window.setTimeout(() => {
        root.removeAttribute('data-pwa-launch');
        root.setAttribute('data-pwa-entered', '1');
        setDismissed(true);
        window.setTimeout(() => {
          root.removeAttribute('data-pwa-entered');
        }, 320);
      }, EXIT_DURATION_MS);
    };

    const elapsed = Date.now() - mountTimeRef.current;
    const hardTimeoutId = window.setTimeout(
      beginExit,
      Math.max(0, MAX_SPLASH_MS - elapsed)
    );

    let readyTimerId: number | null = null;
    if (!authChecking) {
      const remaining = Math.max(0, MIN_SPLASH_MS - elapsed);
      readyTimerId = window.setTimeout(beginExit, remaining);
    }

    return () => {
      window.clearTimeout(hardTimeoutId);
      if (readyTimerId !== null) {
        window.clearTimeout(readyTimerId);
      }
    };
  }, [authChecking, dismissed]);

  if (dismissed) {
    return null;
  }

  return (
    <div
      id="jiran-boot-splash"
      role="status"
      aria-live="polite"
      aria-label={tCommon('loadingAppAria')}
      className={exiting ? 'is-exiting' : undefined}
    >
      <div className="jiran-boot-splash-inner">
        <div className="jiran-boot-emblem-wrap">
          <span aria-hidden="true" className="jiran-boot-ring jiran-boot-ring-outer" />
          <span aria-hidden="true" className="jiran-boot-ring jiran-boot-ring-inner" />
          <div className="jiran-boot-emblem">
            <img
              src="/brand-logo.png"
              alt=""
              aria-hidden="true"
              width={88}
              height={88}
              decoding="sync"
              fetchPriority="high"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
        </div>

        <div className="jiran-boot-copy">
          <p className="jiran-boot-title">{tCommon('brandName')}</p>
          <p className="jiran-boot-subtitle">{tCommon('loadingHeroSubtitle')}</p>
        </div>

        <div className="jiran-boot-progress" aria-hidden="true">
          <span className="jiran-boot-progress-bar" />
        </div>
      </div>

      <p className="jiran-boot-footer">{tCommon('loadingWorkspace')}</p>
    </div>
  );
}
