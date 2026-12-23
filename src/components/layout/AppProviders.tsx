'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { BellRing, ShieldCheck, X } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { SkeletonTheme } from 'react-loading-skeleton';
import { getQueryClient } from '../../lib/queryClient.ts';
import { queryKeys } from '../../lib/queryKeys.ts';
import {
  defaultLocale,
  LOCALE_COOKIE_NAME,
  LOCALE_STORAGE_KEY,
  normalizeLocale,
  type AppLocale,
} from '../../i18n/config.ts';
import { getMessagesForLocale } from '../../i18n/messages.ts';
import type { PublicUser, SessionRole, ThemePreference } from '../../types/cooperative.ts';
import {
  api,
  AUTH_BROADCAST_CHANNEL,
  clearClientSessionToken,
  getClientSessionToken,
  isRoleSwitchTransitionActive,
  LOGOUT_MARKER_STORAGE_KEY,
  registerTotpChallengeHandler,
  SESSION_TOKEN_STORAGE_KEY,
  syncClientSessionTokenFromStorage,
} from '../../utils/api.ts';
import { setMobileBrowseMode } from '../../utils/mobileSession.ts';
import {
  isTopModal,
  registerTopModal,
  useBodyScrollLock,
} from '../../utils/modalLock.ts';
import {
  setMobileAutoLogoutNotice,
  setMobileBackgroundHiddenAt,
  syncLocalAccountsWithServerUser,
} from '../../utils/mobileDeviceAuth.ts';
import {
  connectGoogleWorkspace,
  disconnectGoogleWorkspace,
  getWorkspaceSessionInfo,
  subscribeWorkspaceAuth,
  type WorkspaceSessionInfo,
} from '../../utils/googleWorkspace.ts';
import { reconnectRealtimeClient, resetRealtimeClient } from '../../utils/realtimeClient.ts';
import {
  getCachedFcmToken,
  subscribeForegroundFcmMessages,
  syncFcmPushSubscription,
  type IncomingForegroundPush,
} from '../../utils/pushNotificationClient.ts';
import { installGlobalMobileHaptics, triggerHaptic } from '../../utils/haptics.ts';
import { ForcePasswordChangeModal } from '../auth/ForcePasswordChangeModal.tsx';
import { OfflineIndicator } from './OfflineIndicator.tsx';
import { PwaBootSplash } from './PwaBootSplash.tsx';
import { ToastProvider } from './ToastProvider.tsx';


const PWA_LAST_CHECK_KEY = 'amanah_pwa_last_update_check';
const PWA_DAILY_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface PwaUpdateContextState {
  updateAvailable: boolean;
  checkingUpdate: boolean;
  applyingUpdate: boolean;
  lastCheckedAt: number | null;
  statusMessage: string | null;
  checkForUpdates: (manual?: boolean) => Promise<'update-available' | 'up-to-date' | 'unsupported'>;
  applyUpdate: () => Promise<void>;
  dismissStatusMessage: () => void;
}

interface CoopSessionContextValue {
  user: PublicUser | null;
  authChecking: boolean;
  hasVisitedBefore: boolean;
  setUser: (user: PublicUser | null) => void;
  refreshUser: () => Promise<PublicUser | null>;
  switchSessionRole: (nextRole: SessionRole) => Promise<PublicUser>;
  logout: () => Promise<void>;
  darkMode: boolean;
  toggleDarkMode: () => void;
  theme: ThemePreference;
  setTheme: (next: ThemePreference) => void;
  locale: AppLocale;
  setLocale: (next: AppLocale) => void;
  workspace: WorkspaceSessionInfo;
  connectingGoogle: boolean;
  googleAuthError: string | null;
  clearGoogleAuthError: () => void;
  handleConnectGoogle: () => Promise<void>;
  handleDisconnectGoogle: () => Promise<void>;
  pwaUpdate: PwaUpdateContextState;
}

const CoopSessionContext = createContext<CoopSessionContextValue | null>(null);

export function useCoopSession(): CoopSessionContextValue {
  const ctx = useContext(CoopSessionContext);
  if (!ctx) {
    throw new Error('useCoopSession must be used inside AppProviders');
  }
  return ctx;
}

export function AppProviders({
  children,
  initialLocale = defaultLocale,
  initialUser = null,
  initialVisited = false,
  initialTheme = null,
}: {
  children: ReactNode;
  initialLocale?: AppLocale;
  initialUser?: PublicUser | null;
  initialVisited?: boolean;
  initialTheme?: ThemePreference | null;
}) {
  const queryClient = getQueryClient();
  const [user, setUserState] = useState<PublicUser | null>(initialUser);
  const userRef = useRef<PublicUser | null>(initialUser);
  userRef.current = user;
  const [authChecking, setAuthChecking] = useState<boolean>(() => !initialUser);
  const [hasVisitedBefore, setHasVisitedBefore] = useState<boolean>(initialVisited);
  const [theme, setThemeState] = useState<ThemePreference>(() =>
    initialTheme === 'dark' || initialTheme === 'light' || initialTheme === 'classic'
      ? initialTheme
      : 'light'
  );
  const themeRef = useRef<ThemePreference>(theme);
  themeRef.current = theme;
  const darkMode = theme === 'dark';
  const [locale, setLocaleState] = useState<AppLocale>(() => normalizeLocale(initialLocale));
  const localeRef = useRef<AppLocale>(locale);
  localeRef.current = locale;

  const [workspace, setWorkspace] = useState<WorkspaceSessionInfo>(() =>
    getWorkspaceSessionInfo()
  );
  const [motionMounted, setMotionMounted] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null);

  useEffect(() => {
    setMotionMounted(true);
    return installGlobalMobileHaptics();
  }, []);

  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const swRegRef = useRef<ServiceWorkerRegistration | null>(null);
  const reloadingRef = useRef(false);
  const manualUpdateRequestedRef = useRef(false);
  const lastAuthCheckRef = useRef<number>(initialUser ? Date.now() : 0);
  const sessionVersionRef = useRef(0);
  const roleSwitchQueueRef = useRef<{ role: SessionRole; promise: Promise<PublicUser> } | null>(null);
  const loggedOutClientSideRef = useRef(false);
  const tabSenderIdRef = useRef<string | null>(null);
  if (!tabSenderIdRef.current) {
    tabSenderIdRef.current =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
  const [pushToast, setPushToast] = useState<(IncomingForegroundPush & { id: number }) | null>(null);
  const lastPushDedupRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const pushToastTimerRef = useRef<number | null>(null);

  const clearCachedHtmlPages = useCallback(async () => {
    if (typeof window === 'undefined') return;
    try {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.controller?.postMessage({ type: 'CLEAR_HTML_CACHES' });
        swRegRef.current?.active?.postMessage({ type: 'CLEAR_HTML_CACHES' });
      }
    } catch {
      // ignore SW messaging errors
    }
    try {
      if (!('caches' in window)) return;
      const cacheNames = await window.caches.keys();
      await Promise.all(
        cacheNames.map(async (cacheName) => {
          const cache = await window.caches.open(cacheName);
          const requests = await cache.keys();
          await Promise.all(
            requests.map(async (req) => {
              try {
                const url = new URL(req.url);
                const isHtmlRoute =
                  url.pathname === '/' ||
                  url.pathname.startsWith('/dashboard') ||
                  url.pathname.startsWith('/login') ||
                  url.pathname.startsWith('/signup-and-agreement') ||
                  url.pathname.startsWith('/signup');
                if (isHtmlRoute) {
                  await cache.delete(req);
                  return;
                }
                const match = await cache.match(req);
                const ct = (match?.headers.get('content-type') || '').toLowerCase();
                if (ct.includes('text/html')) {
                  await cache.delete(req);
                }
              } catch {
                // ignore individual cache entry errors
              }
            })
          );
        })
      );
    } catch {
      // ignore Cache Storage errors
    }
  }, []);

  const clearPrivateQueryCaches = useCallback(() => {
    void queryClient.cancelQueries();
    queryClient.setQueryData(queryKeys.auth.me(), null);
    queryClient.removeQueries({ queryKey: queryKeys.auth.all });
    queryClient.removeQueries({ queryKey: queryKeys.dashboard.all });
    queryClient.removeQueries({ queryKey: queryKeys.members.all });
    queryClient.removeQueries({ queryKey: queryKeys.public.notices() });
    queryClient.removeQueries({ queryKey: queryKeys.admin.all });
  }, [queryClient]);

  const broadcastAuthEvent = useCallback((type: 'logout' | 'login') => {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
    try {
      const channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      channel.postMessage({ type, at: Date.now(), senderId: tabSenderIdRef.current });
      channel.close();
    } catch {
      // BroadcastChannel may be unavailable in restricted contexts
    }
  }, []);

  const setUser = useCallback(
    (nextUser: PublicUser | null) => {
      sessionVersionRef.current += 1;
      setUserState(nextUser);
      setAuthChecking(false);
      if (nextUser) {
        loggedOutClientSideRef.current = false;
        queryClient.setQueryData(queryKeys.auth.me(), { user: nextUser });
        syncLocalAccountsWithServerUser(nextUser);
        setMobileBackgroundHiddenAt(null);
        setMobileAutoLogoutNotice(null);
        broadcastAuthEvent('login');
      } else {
        loggedOutClientSideRef.current = true;
        resetRealtimeClient();
        clearPrivateQueryCaches();
      }
    },
    [queryClient, clearPrivateQueryCaches, broadcastAuthEvent]
  );

  const [totpPrompt, setTotpPrompt] = useState<{ message: string } | null>(null);
  const [totpCodeInput, setTotpCodeInput] = useState('');
  const totpResolverRef = useRef<((code: string | null) => void) | null>(null);
  const totpModalTokenRef = useRef<symbol | null>(null);
  if (!totpModalTokenRef.current) {
    totpModalTokenRef.current = Symbol('TotpChallengeModal');
  }

  useBodyScrollLock(Boolean(totpPrompt));

  useEffect(() => {
    registerTotpChallengeHandler((message: string) => {
      return new Promise<string | null>((resolve) => {
        totpResolverRef.current = resolve;
        setTotpCodeInput('');
        setTotpPrompt({ message });
      });
    });
    return () => {
      registerTotpChallengeHandler(null);
    };
  }, []);

  const submitTotpPrompt = (e: FormEvent) => {
    e.preventDefault();
    const clean = totpCodeInput.replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(clean)) return;
    const resolve = totpResolverRef.current;
    totpResolverRef.current = null;
    setTotpPrompt(null);
    resolve?.(clean);
  };

  const cancelTotpPrompt = useCallback(() => {
    const resolve = totpResolverRef.current;
    totpResolverRef.current = null;
    setTotpPrompt(null);
    resolve?.(null);
  }, []);

  useEffect(() => {
    if (!totpPrompt || !totpModalTokenRef.current) return;
    const token = totpModalTokenRef.current;
    const unregister = registerTopModal(token);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token)) {
        e.preventDefault();
        e.stopPropagation();
        cancelTotpPrompt();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      unregister();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [totpPrompt, cancelTotpPrompt]);

  useEffect(() => {
    try {
      window.localStorage.setItem('amanah_visited', '1');
    } catch {
      // ignore storage errors
    }
    document.cookie = 'amanah_visited=1; path=/; max-age=31536000; SameSite=Lax';
    setHasVisitedBefore(true);
  }, []);

  useEffect(() => {
    const isValid = (v: unknown): v is ThemePreference =>
      v === 'light' || v === 'dark' || v === 'classic';
    const applyThemeClasses = (next: ThemePreference) => {
      document.documentElement.classList.toggle('dark', next === 'dark');
      document.documentElement.classList.toggle('classic', next === 'classic');
    };
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem('amanah_theme');
    } catch {
      saved = null;
    }
    const resolvedTheme: ThemePreference = isValid(saved)
      ? saved
      : isValid(initialTheme)
        ? initialTheme
        : isValid(userRef.current?.themePreference)
          ? userRef.current.themePreference
          : window.matchMedia?.('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light';
    setThemeState(resolvedTheme);
    themeRef.current = resolvedTheme;
    applyThemeClasses(resolvedTheme);

    const handleThemeStorage = (event: StorageEvent) => {
      if (event.key !== 'amanah_theme') return;
      if (isValid(event.newValue)) {
        setThemeState(event.newValue);
        themeRef.current = event.newValue;
        applyThemeClasses(event.newValue);
      }
    };
    window.addEventListener('storage', handleThemeStorage);
    return () => window.removeEventListener('storage', handleThemeStorage);
  }, [initialTheme]);

  useEffect(() => {
    const serverPref = user?.themePreference;
    if (serverPref !== 'light' && serverPref !== 'dark' && serverPref !== 'classic') return;
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem('amanah_theme');
    } catch {
      saved = null;
    }
    if (saved === 'light' || saved === 'dark' || saved === 'classic') return;
    setThemeState(serverPref);
    themeRef.current = serverPref;
    document.documentElement.classList.toggle('dark', serverPref === 'dark');
    document.documentElement.classList.toggle('classic', serverPref === 'classic');
    try {
      window.localStorage.setItem('amanah_theme', serverPref);
    } catch {
      // ignore storage errors
    }
    document.cookie = `amanah_theme=${serverPref}; path=/; max-age=31536000; SameSite=Lax`;
  }, [user?.id, user?.themePreference]);

  useEffect(() => {
    const savedLocale = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (savedLocale === 'en' || savedLocale === 'bn') {
      setLocaleState(savedLocale);
      document.documentElement.lang = savedLocale;
      document.cookie = `${LOCALE_COOKIE_NAME}=${savedLocale}; path=/; max-age=31536000; SameSite=Lax`;
    } else {
      document.documentElement.lang = localeRef.current;
    }
  }, []);

  const setLocale = useCallback((next: AppLocale) => {
    const normalized = normalizeLocale(next);
    if (normalized === localeRef.current) return;
    triggerHaptic('selection');
    setLocaleState(normalized);
    localeRef.current = normalized;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, normalized);
      document.documentElement.lang = normalized;
      document.cookie = `${LOCALE_COOKIE_NAME}=${normalized}; path=/; max-age=31536000; SameSite=Lax`;
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.__amanahInstallPrompt = window.__amanahInstallPrompt ?? null;
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      window.__amanahInstallPrompt = e as unknown as typeof window.__amanahInstallPrompt;
      window.dispatchEvent(new CustomEvent('amanah:pwa-prompt-updated'));
    };
    const handleAppInstalled = () => {
      window.__amanahInstallPrompt = null;
      window.__amanahAppInstalled = true;
      window.dispatchEvent(new CustomEvent('amanah:pwa-prompt-updated'));
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const setTheme = useCallback(
    (nextTheme: ThemePreference) => {
      if (nextTheme === themeRef.current) return;
      triggerHaptic('selection');
      setThemeState(nextTheme);
      themeRef.current = nextTheme;
      document.documentElement.classList.toggle('dark', nextTheme === 'dark');
      document.documentElement.classList.toggle('classic', nextTheme === 'classic');
      try {
        window.localStorage.setItem('amanah_theme', nextTheme);
      } catch {
        // ignore storage errors
      }
      document.cookie = `amanah_theme=${nextTheme}; path=/; max-age=31536000; SameSite=Lax`;

      if (userRef.current) {
        setUserState((current) =>
          current ? { ...current, themePreference: nextTheme } : current
        );
        queryClient.setQueryData<{ user: PublicUser } | null>(queryKeys.auth.me(), (cached) =>
          cached?.user
            ? { user: { ...cached.user, themePreference: nextTheme } }
            : cached
        );
        void api
          .updatePreferences({ themePreference: nextTheme })
          .then((res) => {
            setUserState((current) =>
              current?.id === res.user.id
                ? {
                    ...current,
                    ...res.user,
                    availableSessionRoles:
                      res.user.availableSessionRoles ?? current.availableSessionRoles,
                  }
                : current
            );
            queryClient.setQueryData<{ user: PublicUser } | null>(queryKeys.auth.me(), (cached) => ({
              user: {
                ...res.user,
                availableSessionRoles:
                  res.user.availableSessionRoles ?? cached?.user?.availableSessionRoles,
              },
            }));
          })
          .catch(() => {
            // Local storage + cookie already preserved this selection
          });
      }
    },
    [queryClient]
  );

  const toggleDarkMode = useCallback(() => {
    const nextTheme: ThemePreference = themeRef.current === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
  }, [setTheme]);

  useEffect(() => {
    const unsub = subscribeWorkspaceAuth((info) => {
      setWorkspace(info);
    });
    return unsub;
  }, []);

  useEffect(() => {
    const handleWheel = (event: WheelEvent) => {
      const target = event.target;
      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement &&
        active.type === 'number' &&
        (target === active || (target instanceof Node && active.contains(target)))
      ) {
        active.blur();
      } else if (
        target instanceof HTMLInputElement &&
        target.type === 'number' &&
        document.activeElement === target
      ) {
        target.blur();
      }
    };

    document.addEventListener('wheel', handleWheel, { capture: true, passive: true });
    return () => {
      document.removeEventListener('wheel', handleWheel, { capture: true });
    };
  }, []);

  const refreshUser = useCallback(async (): Promise<PublicUser | null> => {
    const requestSeq = ++sessionVersionRef.current;
    lastAuthCheckRef.current = Date.now();
    try {
      const res = await queryClient.fetchQuery({
        queryKey: queryKeys.auth.me(),
        queryFn: () => api.getMe(),
        staleTime: 0,
      });
      if (requestSeq !== sessionVersionRef.current) {
        return userRef.current;
      }
      loggedOutClientSideRef.current = false;
      setUserState(res.user);
      syncLocalAccountsWithServerUser(res.user);
      setMobileBackgroundHiddenAt(null);
      return res.user;
    } catch (err) {
      if (requestSeq !== sessionVersionRef.current) {
        return userRef.current;
      }
      const status = (err as { status?: number } | null)?.status;
      if (isRoleSwitchTransitionActive()) {
        return userRef.current;
      }
      if (status === 401 || !userRef.current) {
        setUserState(null);
        clearPrivateQueryCaches();
      }
      return status === 401 ? null : userRef.current;
    } finally {
      if (requestSeq === sessionVersionRef.current) {
        setAuthChecking(false);
      }
    }
  }, [queryClient, clearPrivateQueryCaches]);

  useEffect(() => {
    if (loggedOutClientSideRef.current) return;
    if (typeof window !== 'undefined') {
      try {
        const hasLogoutMarker = Boolean(window.localStorage.getItem(LOGOUT_MARKER_STORAGE_KEY));
        const hasSessionToken = Boolean(window.localStorage.getItem(SESSION_TOKEN_STORAGE_KEY));
        if (hasLogoutMarker && !hasSessionToken) {
          clearClientSessionToken();
          setUserState(null);
          setAuthChecking(false);
          queryClient.setQueryData(queryKeys.auth.me(), null);
          if (initialUser) {
            void api.logout().catch(() => undefined);
          }
          return;
        }
      } catch {
        // ignore storage errors
      }
    }
    if (initialUser) {
      const existingMe = queryClient.getQueryData<{ user?: PublicUser }>(queryKeys.auth.me());
      const hydratedUser =
        existingMe?.user?.id === initialUser.id &&
        Array.isArray(existingMe.user.availableSessionRoles) &&
        existingMe.user.availableSessionRoles.length > 0
          ? existingMe.user
          : null;
      const resolvedInitial = hydratedUser ?? initialUser;
      if (hydratedUser) {
        setUserState(hydratedUser);
      } else {
        queryClient.setQueryData(queryKeys.auth.me(), { user: initialUser });
      }
      syncLocalAccountsWithServerUser(resolvedInitial);
      if (!resolvedInitial.availableSessionRoles?.length) {
        void refreshUser();
      }
      return;
    }
    void refreshUser();
  }, [initialUser, queryClient, refreshUser]);

  const switchSessionRole = useCallback(
    async (nextRole: SessionRole): Promise<PublicUser> => {
      // Deduplicate same-role concurrent switches and serialize different-role switches
      // so two requests can never race on the prior session token.
      const activeSwitch = roleSwitchQueueRef.current;
      if (activeSwitch) {
        if (activeSwitch.role === nextRole) {
          return activeSwitch.promise;
        }
        try {
          await activeSwitch.promise;
        } catch {
          // Proceed with the latest requested switch even if the prior attempt failed.
        }
      }

      const executeSwitch = async (): Promise<PublicUser> => {
        // Bump sessionVersionRef BEFORE sending the request so any in-flight refreshUser()
        // returning 401 with the old token is ignored instead of wiping user state.
        sessionVersionRef.current += 1;
        // Cancel background queries using the old token before the server revokes it.
        await queryClient.cancelQueries().catch(() => undefined);

        const res = await api.switchRole(nextRole);
        setUser(res.user);
        reconnectRealtimeClient();
        if (res.user.role !== 'admin') {
          queryClient.removeQueries({ queryKey: queryKeys.admin.all });
        }
        await Promise.allSettled([
          queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.all }),
          queryClient.invalidateQueries({ queryKey: queryKeys.members.all }),
          ...(res.user.role === 'admin'
            ? [queryClient.invalidateQueries({ queryKey: queryKeys.admin.all })]
            : []),
          queryClient.invalidateQueries({ queryKey: queryKeys.public.all }),
        ]);
        return res.user;
      };

      const switchPromise = executeSwitch();
      roleSwitchQueueRef.current = { role: nextRole, promise: switchPromise };
      try {
        return await switchPromise;
      } finally {
        if (roleSwitchQueueRef.current?.promise === switchPromise) {
          roleSwitchQueueRef.current = null;
        }
      }
    },
    [setUser, queryClient]
  );

  const clearLocalSessionState = useCallback(() => {
    loggedOutClientSideRef.current = true;
    sessionVersionRef.current += 1;
    resetRealtimeClient();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('amanah:logout'));
    }
    setMobileBackgroundHiddenAt(null);
    setMobileAutoLogoutNotice(null);
    setMobileBrowseMode(false);
    setUserState(null);
    setAuthChecking(false);
    clearPrivateQueryCaches();
  }, [clearPrivateQueryCaches]);

  const logout = useCallback(async () => {
    const tokenSnapshot = getClientSessionToken();
    const cachedFcmToken = getCachedFcmToken();

    // Immediately wipe local credentials & notify other tabs so reloads/back navigation
    // can never resurrect the signed-out session while network requests finish.
    clearClientSessionToken();
    clearLocalSessionState();
    broadcastAuthEvent('logout');
    void queryClient.cancelQueries().catch(() => undefined);

    const tasks: Array<Promise<unknown>> = [
      api.logout(tokenSnapshot).catch(() => undefined),
      disconnectGoogleWorkspace()
        .then((info) => setWorkspace(info))
        .catch(() => undefined),
      clearCachedHtmlPages().catch(() => undefined),
    ];

    if (cachedFcmToken && tokenSnapshot) {
      tasks.push(
        fetch('/api/notifications/push/subscribe', {
          method: 'DELETE',
          credentials: 'include',
          keepalive: true,
          headers: {
            'Content-Type': 'application/json',
            'X-Amanah-Session': tokenSnapshot,
          },
          body: JSON.stringify({ token: cachedFcmToken }),
        }).catch(() => undefined)
      );
    }

    await Promise.race([
      Promise.allSettled(tasks),
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, 3500);
      }),
    ]);

    clearClientSessionToken();
    clearPrivateQueryCaches();
  }, [
    clearLocalSessionState,
    queryClient,
    broadcastAuthEvent,
    clearCachedHtmlPages,
    clearPrivateQueryCaches,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Clear any legacy background-logout timestamps so sessions remain active across tab/app switches.
    setMobileBackgroundHiddenAt(null);
    setMobileAutoLogoutNotice(null);

    const handleRemoteSignOut = () => {
      syncClientSessionTokenFromStorage(null);
      clearLocalSessionState();
      void clearCachedHtmlPages();
      if (window.location.pathname.startsWith('/dashboard')) {
        window.location.replace('/login');
      }
    };

    const handleUnauthorized = () => {
      if (isRoleSwitchTransitionActive() || roleSwitchQueueRef.current) {
        return;
      }
      clearClientSessionToken();
      clearLocalSessionState();
      void clearCachedHtmlPages();
    };

    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      // If another tab signed out while this tab was hidden/frozen, tear down immediately
      try {
        if (
          userRef.current &&
          window.localStorage.getItem(LOGOUT_MARKER_STORAGE_KEY) &&
          !window.localStorage.getItem(SESSION_TOKEN_STORAGE_KEY)
        ) {
          handleRemoteSignOut();
          return;
        }
      } catch {
        // ignore storage errors
      }
      if (userRef.current && Date.now() - lastAuthCheckRef.current >= 5 * 60 * 1000) {
        void refreshUser();
      }
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      // Browser Back/Forward cache (bfcache) restore: always verify live session state
      if (event.persisted) {
        try {
          if (
            window.localStorage.getItem(LOGOUT_MARKER_STORAGE_KEY) &&
            !window.localStorage.getItem(SESSION_TOKEN_STORAGE_KEY)
          ) {
            handleRemoteSignOut();
            return;
          }
        } catch {
          // ignore storage errors
        }
        void refreshUser();
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === LOGOUT_MARKER_STORAGE_KEY && event.newValue) {
        handleRemoteSignOut();
        return;
      }
      if (event.key !== SESSION_TOKEN_STORAGE_KEY) return;
      const nextToken = event.newValue && event.newValue.trim() ? event.newValue.trim() : null;
      if (!nextToken) {
        if (event.oldValue) {
          handleRemoteSignOut();
        }
        return;
      }
      if (nextToken !== event.oldValue) {
        loggedOutClientSideRef.current = false;
        syncClientSessionTokenFromStorage(nextToken);
        void refreshUser();
      }
    };

    let authChannel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        authChannel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
        authChannel.onmessage = (event: MessageEvent<{ type?: string; senderId?: string }>) => {
          if (event.data?.senderId && event.data.senderId === tabSenderIdRef.current) {
            return;
          }
          const msgType = event.data?.type;
          if (msgType === 'logout') {
            handleRemoteSignOut();
          } else if (msgType === 'login') {
            loggedOutClientSideRef.current = false;
            const latestToken = getClientSessionToken();
            syncClientSessionTokenFromStorage(latestToken);
            void refreshUser();
          }
        };
      } catch {
        authChannel = null;
      }
    }

    window.addEventListener('amanah:unauthorized', handleUnauthorized);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('amanah:unauthorized', handleUnauthorized);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (authChannel) {
        try {
          authChannel.close();
        } catch {
          // ignore close errors
        }
      }
    };
  }, [refreshUser, clearLocalSessionState, clearCachedHtmlPages]);

  const attachRegistrationListeners = useCallback((reg: ServiceWorkerRegistration) => {
    swRegRef.current = reg;
    if (reg.waiting) {
      setUpdateAvailable(true);
      setStatusMessage(getMessagesForLocale(localeRef.current).PWA.updateReadyMessage);
    }

    const handleInstallingWorker = (worker: ServiceWorker | null) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          setUpdateAvailable(true);
          setStatusMessage(getMessagesForLocale(localeRef.current).PWA.updateReadyMessage);
        }
      });
    };

    if (reg.installing) {
      handleInstallingWorker(reg.installing);
    }

    reg.addEventListener('updatefound', () => {
      handleInstallingWorker(reg.installing);
    });
  }, []);

  const checkForUpdates = useCallback(
    async (manual = true): Promise<'update-available' | 'up-to-date' | 'unsupported'> => {
      const pwaCopy = getMessagesForLocale(localeRef.current).PWA;
      if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
        if (manual) {
          setStatusMessage(pwaCopy.swUnsupported);
        }
        return 'unsupported';
      }

      setCheckingUpdate(true);
      if (manual) {
        setStatusMessage(pwaCopy.checkingUpdates);
      }

      try {
        const reg =
          swRegRef.current ||
          (await navigator.serviceWorker.getRegistration('/')) ||
          (await navigator.serviceWorker.register('/sw.js', {
            scope: '/',
            updateViaCache: 'none',
          }));

        attachRegistrationListeners(reg);

        const now = Date.now();
        window.localStorage.setItem(PWA_LAST_CHECK_KEY, String(now));
        setLastCheckedAt(now);

        await reg.update();

        // Give an incoming installing worker a short window to reach waiting state
        if (reg.installing) {
          await new Promise<void>((resolve) => {
            const worker = reg.installing;
            if (!worker) {
              resolve();
              return;
            }
            const timer = window.setTimeout(resolve, 1400);
            worker.addEventListener('statechange', () => {
              if (worker.state === 'installed' || worker.state === 'redundant') {
                window.clearTimeout(timer);
                resolve();
              }
            });
          });
        }

        if (reg.waiting) {
          setUpdateAvailable(true);
          setStatusMessage(pwaCopy.updateReadyDesc);
          return 'update-available';
        }

        setUpdateAvailable(false);
        if (manual) {
          setStatusMessage(pwaCopy.upToDate);
        }
        return 'up-to-date';
      } catch {
        const now = Date.now();
        window.localStorage.setItem(PWA_LAST_CHECK_KEY, String(now));
        setLastCheckedAt(now);
        if (manual) {
          setStatusMessage(pwaCopy.checkFailed);
        }
        return 'up-to-date';
      } finally {
        setCheckingUpdate(false);
      }
    },
    [attachRegistrationListeners]
  );

  const applyUpdate = useCallback(async () => {
    if (typeof window === 'undefined') return;
    setApplyingUpdate(true);
    manualUpdateRequestedRef.current = true;
    try {
      if ('serviceWorker' in navigator) {
        const reg = swRegRef.current || (await navigator.serviceWorker.getRegistration('/'));
        if (reg?.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          window.setTimeout(() => {
            if (!reloadingRef.current) {
              reloadingRef.current = true;
              window.location.reload();
            }
          }, 1200);
          return;
        }
        if (reg?.active) {
          reg.active.postMessage({ type: 'CLEAR_CACHES' });
        }
      }
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      window.location.reload();
    } catch {
      window.location.reload();
    }
  }, []);

  const dismissStatusMessage = useCallback(() => {
    setStatusMessage(null);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    const rawLast = window.localStorage.getItem(PWA_LAST_CHECK_KEY);
    const parsedLast = rawLast ? Number(rawLast) : null;
    if (parsedLast && Number.isFinite(parsedLast)) {
      setLastCheckedAt(parsedLast);
    }

    const handleControllerChange = () => {
      if (manualUpdateRequestedRef.current && !reloadingRef.current) {
        reloadingRef.current = true;
        window.location.reload();
      }
    };
    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    const isDevPreviewHost =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname.startsWith('ais-dev-') ||
      window.location.hostname.startsWith('ais-pre-');

    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        attachRegistrationListeners(reg);
        if (isDevPreviewHost) {
          void reg.update().catch(() => undefined);
          return;
        }
        const now = Date.now();
        const isDailyDue =
          !parsedLast ||
          !Number.isFinite(parsedLast) ||
          now - parsedLast >= PWA_DAILY_CHECK_INTERVAL_MS;
        if (isDailyDue) {
          void checkForUpdates(false);
        }
      })
      .catch(() => {
        // Optional SW registration when browser restricts scope
      });

    // Periodic hourly check in case standalone PWA stays open across 24h boundary
    const intervalId = window.setInterval(() => {
      const stored = window.localStorage.getItem(PWA_LAST_CHECK_KEY);
      const last = stored ? Number(stored) : 0;
      if (!last || Date.now() - last >= PWA_DAILY_CHECK_INTERVAL_MS) {
        void checkForUpdates(false);
      }
    }, 60 * 60 * 1000);

    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      window.clearInterval(intervalId);
    };
  }, [attachRegistrationListeners, checkForUpdates]);

  const handleIncomingForegroundPush = useCallback(
    (push: IncomingForegroundPush) => {
      const dedupKey = `${push.tag}::${push.title}::${push.body}`;
      const now = Date.now();
      if (
        lastPushDedupRef.current.key === dedupKey &&
        now - lastPushDedupRef.current.at < 4000
      ) {
        return;
      }
      lastPushDedupRef.current = { key: dedupKey, at: now };

      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.notifications() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.overview() });
      if (push.data?.type?.startsWith('loan_')) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.loans() });
      }
      if (push.data?.type?.startsWith('contribution_')) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.contributions() });
      }
      if (push.data?.type === 'meeting_scheduled') {
        void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard.meetings() });
      }

      if (pushToastTimerRef.current) {
        window.clearTimeout(pushToastTimerRef.current);
      }
      setPushToast({ ...push, id: now });
      pushToastTimerRef.current = window.setTimeout(() => {
        setPushToast(null);
      }, 6500);
    },
    [queryClient]
  );

  const navigateFromPushUrl = useCallback((rawUrl: string) => {
    if (typeof window === 'undefined') return;
    const fallbackUrl = '/dashboard?page=notifications';
    let targetUrl = fallbackUrl;
    const candidate = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (candidate) {
      if (candidate.startsWith('/') && !candidate.startsWith('//')) {
        targetUrl = candidate;
      } else {
        try {
          const parsed = new URL(candidate);
          if (
            (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
            parsed.origin === window.location.origin
          ) {
            targetUrl = `${parsed.pathname}${parsed.search}${parsed.hash}`;
          }
        } catch {
          targetUrl = fallbackUrl;
        }
      }
    }
    if (window.location.pathname.startsWith('/dashboard')) {
      window.dispatchEvent(
        new CustomEvent('amanah:push-navigate', { detail: { url: targetUrl } })
      );
    } else {
      window.location.assign(targetUrl);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !user || user.status !== 'active') return;
    if (user.notificationPreferences?.pushAlerts === false) return;

    let cancelled = false;
    let unsubForeground: (() => void) | null = null;

    const setupPush = async () => {
      if ('Notification' in window && Notification.permission === 'granted') {
        const res = await syncFcmPushSubscription({ requestPermission: false });
        if (!cancelled && res.status?.firebaseConfig) {
          unsubForeground = await subscribeForegroundFcmMessages(
            res.status.firebaseConfig,
            handleIncomingForegroundPush
          );
        }
      }
    };

    void setupPush();

    const handleSwMessage = (event: MessageEvent) => {
      const msg = event.data as
        | {
            type?: string;
            url?: string;
            notification?: IncomingForegroundPush;
          }
        | undefined;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'AMANAH_PUSH_RECEIVED' && msg.notification) {
        handleIncomingForegroundPush(msg.notification);
      } else if (msg.type === 'AMANAH_PUSH_NAVIGATE' && msg.url) {
        navigateFromPushUrl(msg.url);
      } else if (msg.type === 'AMANAH_PUSH_RESUBSCRIBE') {
        if ('Notification' in window && Notification.permission === 'granted') {
          void syncFcmPushSubscription({ requestPermission: false });
        }
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    return () => {
      cancelled = true;
      unsubForeground?.();
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [
    user,
    user?.id,
    user?.status,
    user?.notificationPreferences?.pushAlerts,
    handleIncomingForegroundPush,
    navigateFromPushUrl,
  ]);

  const clearGoogleAuthError = useCallback(() => {
    setGoogleAuthError(null);
  }, []);

  const handleConnectGoogle = useCallback(async () => {
    setConnectingGoogle(true);
    setGoogleAuthError(null);
    try {
      const info = await connectGoogleWorkspace();
      setWorkspace(info);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not sign in with Google. Please try again.';
      setGoogleAuthError(msg);
    } finally {
      setConnectingGoogle(false);
    }
  }, []);

  const handleDisconnectGoogle = useCallback(async () => {
    setGoogleAuthError(null);
    const info = await disconnectGoogleWorkspace();
    setWorkspace(info);
  }, []);

  const activeMessages = useMemo(() => getMessagesForLocale(locale), [locale]);

  const getMessageFallback = useCallback(
    ({ namespace, key }: { namespace?: string; key: string }) => {
      const enMessages = getMessagesForLocale('en') as unknown as Record<string, unknown>;
      const path = namespace ? `${namespace}.${key}` : key;
      const resolved = path
        .split('.')
        .reduce<unknown>(
          (acc, part) =>
            acc && typeof acc === 'object' && part in (acc as Record<string, unknown>)
              ? (acc as Record<string, unknown>)[part]
              : undefined,
          enMessages
        );
      return typeof resolved === 'string' ? resolved : key;
    },
    []
  );

  const sessionContextValue = useMemo<CoopSessionContextValue>(
    () => ({
      user,
      authChecking,
      hasVisitedBefore,
      setUser,
      refreshUser,
      switchSessionRole,
      logout,
      darkMode,
      toggleDarkMode,
      theme,
      setTheme,
      locale,
      setLocale,
      workspace,
      connectingGoogle,
      googleAuthError,
      clearGoogleAuthError,
      handleConnectGoogle,
      handleDisconnectGoogle,
      pwaUpdate: {
        updateAvailable,
        checkingUpdate,
        applyingUpdate,
        lastCheckedAt,
        statusMessage,
        checkForUpdates,
        applyUpdate,
        dismissStatusMessage,
      },
    }),
    [
      user,
      authChecking,
      hasVisitedBefore,
      setUser,
      refreshUser,
      switchSessionRole,
      logout,
      darkMode,
      toggleDarkMode,
      theme,
      setTheme,
      locale,
      setLocale,
      workspace,
      connectingGoogle,
      googleAuthError,
      clearGoogleAuthError,
      handleConnectGoogle,
      handleDisconnectGoogle,
      updateAvailable,
      checkingUpdate,
      applyingUpdate,
      lastCheckedAt,
      statusMessage,
      checkForUpdates,
      applyUpdate,
      dismissStatusMessage,
    ]
  );

  return (
    <NextIntlClientProvider
      locale={locale}
      messages={activeMessages}
      timeZone="Asia/Dhaka"
      getMessageFallback={getMessageFallback}
    >
      <QueryClientProvider client={queryClient}>
        <CoopSessionContext.Provider value={sessionContextValue}>
          <MotionConfig
            reducedMotion={motionMounted ? 'user' : 'never'}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <SkeletonTheme
              baseColor={
                darkMode ? '#072734' : theme === 'classic' ? '#e6e8ec' : '#dde7e3'
              }
              highlightColor={
                darkMode ? '#133f50' : theme === 'classic' ? '#f8f9fb' : '#f3f8f6'
              }
              borderRadius={8}
            >
              <ToastProvider>
                {children}
                <ForcePasswordChangeModal
                  open={Boolean(user?.mustChangePassword)}
                  userEmail={user?.email}
                  onSuccess={(updatedUser) => {
                    setUser(updatedUser);
                    void queryClient.invalidateQueries();
                  }}
                  onLogout={async () => {
                    try {
                      await logout();
                    } finally {
                      if (typeof window !== 'undefined') {
                        window.location.replace('/login');
                      }
                    }
                  }}
                />
                <OfflineIndicator />
                <PwaBootSplash />
              </ToastProvider>
              <AnimatePresence>
                {pushToast && (
                  <motion.div
                    key={pushToast.id}
                    initial={{ opacity: 0, y: -12, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -10, scale: 0.96 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    className="fixed top-[max(1rem,env(safe-area-inset-top))] right-[max(1rem,env(safe-area-inset-right))] left-[max(1rem,env(safe-area-inset-left))] sm:left-auto sm:w-[360px] z-[140] rounded-xl border border-emerald-200/90 dark:border-[#00ED64]/35 bg-white/95 dark:bg-[#001E2B]/95 backdrop-blur-md shadow-xl p-3.5"
                    role="status"
                    aria-live="polite"
                  >
                    <div className="flex items-start gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          const target = pushToast.url;
                          setPushToast(null);
                          navigateFromPushUrl(target);
                        }}
                        className="flex-1 min-w-0 flex items-start gap-2.5 text-left cursor-pointer"
                      >
                        <span className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-[#00684A]/45 text-emerald-700 dark:text-[#00ED64] flex items-center justify-center shrink-0 mt-0.5">
                          <BellRing className="w-4 h-4" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] font-semibold text-slate-900 dark:text-white line-clamp-1">
                            {pushToast.title}
                          </span>
                          {pushToast.body && (
                            <span className="mt-0.5 block text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-snug">
                              {pushToast.body}
                            </span>
                          )}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPushToast(null)}
                        aria-label={activeMessages.Common.close}
                        className="w-6 h-6 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              <AnimatePresence>
                {totpPrompt && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.16 }}
                    role="dialog"
                    aria-modal="true"
                    aria-label={activeMessages.Auth.totp.title}
                    onClick={cancelTotpPrompt}
                    className="fixed inset-0 z-[105] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]"
                  >
                    <motion.div
                      initial={{ opacity: 0, scale: 0.96, y: 8 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.96, y: 8 }}
                      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                      onClick={(e) => e.stopPropagation()}
                      className="w-full max-w-sm rounded-xl border border-teal-200/80 dark:border-[#163948] bg-white/95 dark:bg-[#001E2B]/96 backdrop-blur-md p-5 shadow-xl"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2 text-teal-700 dark:text-[#00ED64]">
                          <ShieldCheck className="w-5 h-5 shrink-0" />
                          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                            {activeMessages.Auth.totp.title}
                          </h3>
                        </div>
                        <button
                          type="button"
                          onClick={cancelTotpPrompt}
                          className="text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          aria-label={activeMessages.Auth.totp.cancelAria}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="mt-2 text-[13px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        {totpPrompt.message}
                      </p>
                      <form onSubmit={submitTotpPrompt} className="mt-4 space-y-3">
                        <div>
                          <label className="block text-[13px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                            {activeMessages.Auth.totp.label}
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            autoFocus
                            value={totpCodeInput}
                            onChange={(e) => setTotpCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="000000"
                            className="w-full rounded-lg border border-teal-200 dark:border-[#163948] bg-teal-50/30 dark:bg-[#00151F] px-3 py-2 text-center font-mono text-lg tracking-widest tabular-nums text-slate-900 dark:text-slate-100 focus:border-emerald-600 dark:focus:border-[#00ED64] focus:ring-2 focus:ring-emerald-600/20 dark:focus:ring-[#00ED64]/20 focus:outline-none"
                          />
                        </div>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={cancelTotpPrompt}
                            className="rounded-lg border border-slate-300 dark:border-[#163948] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#082B39] cursor-pointer whitespace-nowrap"
                          >
                            {activeMessages.Common.cancel}
                          </button>
                          <button
                            type="submit"
                            disabled={totpCodeInput.length !== 6}
                            className="rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-[#00684A] dark:hover:bg-[#05875C] px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50 cursor-pointer whitespace-nowrap shadow-2xs transition-colors"
                          >
                            {activeMessages.Auth.totp.verifyContinue}
                          </button>
                        </div>
                      </form>
                    </motion.div>
                  </motion.div>
                )}
              </AnimatePresence>
            </SkeletonTheme>
          </MotionConfig>
        </CoopSessionContext.Provider>
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}
