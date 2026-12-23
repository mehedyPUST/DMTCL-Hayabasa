'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowRight,
  BadgeCheck,
  LayoutDashboard,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import { useCoopSession } from './AppProviders.tsx';
import { AmanahLogo } from './AmanahLogo.tsx';
import { LanguageSwitcher } from './LanguageSwitcher.tsx';
import { translateRoleLabel } from '../../i18n/messages.ts';
import { triggerHaptic } from '../../utils/haptics.ts';
import { setMobileBrowseMode } from '../../utils/mobileSession.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';
import { PwaUpdateButton } from './PwaUpdateButton.tsx';
import { ThemeSwitcher } from './ThemeSwitcher.tsx';

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const tCommon = useTranslations('Common');
  const tNav = useTranslations('Navigation');
  const { user, authChecking, logout, locale } = useCoopSession();
  const [mounted, setMounted] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [drawerTop, setDrawerTop] = useState(68);
  const [failedMenuPhotoUrl, setFailedMenuPhotoUrl] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const toggleButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerModalTokenRef = useRef<symbol | null>(null);
  if (!drawerModalTokenRef.current) {
    drawerModalTokenRef.current = Symbol('PublicNavbarMobileDrawer');
  }

  const isAuthenticated = !authChecking && Boolean(user);
  const isLoginPage = pathname === '/login';

  useEffect(() => {
    setMounted(true);
  }, []);

  useBodyScrollLock(mobileOpen);

  // Close mobile drawer when clicking outside (including header blank space) or pressing Escape
  useEffect(() => {
    if (!mobileOpen || typeof document === 'undefined' || !drawerModalTokenRef.current) return;
    const token = drawerModalTokenRef.current;
    const unregister = registerTopModal(token);

    const updateDrawerTop = () => {
      const rect = headerRef.current?.getBoundingClientRect();
      if (rect) {
        setDrawerTop(Math.max(58, Math.round(rect.bottom + 8)));
      }
    };
    updateDrawerTop();

    const handlePointerDownOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (
        drawerRef.current?.contains(target) ||
        toggleButtonRef.current?.contains(target) ||
        (target instanceof Element && Boolean(target.closest('[data-portal-popover="true"]')))
      ) {
        return;
      }
      triggerHaptic('drawer');
      setMobileOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTopModal(token)) {
        event.preventDefault();
        event.stopPropagation();
        triggerHaptic('drawer');
        setMobileOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDownOutside, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', updateDrawerTop);
    return () => {
      unregister();
      document.removeEventListener('pointerdown', handlePointerDownOutside, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', updateDrawerTop);
    };
  }, [mobileOpen]);

  // Close drawer on route change
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // Close drawer when resizing to desktop viewport so body scroll lock never gets stuck
  useEffect(() => {
    if (typeof window === 'undefined' || !mobileOpen) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const handleChange = () => {
      if (mq.matches) {
        setMobileOpen(false);
      }
    };
    handleChange();
    mq.addEventListener('change', handleChange);
    return () => {
      mq.removeEventListener('change', handleChange);
    };
  }, [mobileOpen]);

  // Allow mobile users to slide left-to-right to open the hamburger menu (and right-to-left to close)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let startX = 0;
    let startY = 0;
    let tracking: 'open' | 'close' | null = null;
    let isEdgeStart = false;
    let triggered = false;

    const isInsideBlockedOrHorizontalScroller = (target: EventTarget | null): boolean => {
      let el = target instanceof HTMLElement ? target : null;
      while (el && el !== document.body) {
        const tag = el.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION') {
          return true;
        }
        if (el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true') {
          return true;
        }
        const style = window.getComputedStyle(el);
        const overflowX = style.overflowX;
        if (
          (overflowX === 'auto' || overflowX === 'scroll') &&
          el.scrollWidth > el.clientWidth + 4
        ) {
          return true;
        }
        el = el.parentElement;
      }
      return false;
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (window.innerWidth >= 1024 || e.touches.length !== 1) {
        tracking = null;
        return;
      }
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      triggered = false;

      if (mobileOpen) {
        tracking = 'close';
        return;
      }

      const vw = window.innerWidth;
      isEdgeStart = startX <= 36;
      if (isEdgeStart) {
        tracking = 'open';
        return;
      }

      if (startX <= vw * 0.5 && !isInsideBlockedOrHorizontalScroller(e.target)) {
        tracking = 'open';
        return;
      }

      tracking = null;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!tracking || triggered || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx) * 0.85) {
        tracking = null;
        return;
      }

      if (tracking === 'open') {
        const minDistance = isEdgeStart ? 32 : 52;
        const horizontalRatio = isEdgeStart ? 1.25 : 1.5;
        if (dx >= minDistance && Math.abs(dx) > Math.abs(dy) * horizontalRatio) {
          triggered = true;
          tracking = null;
          triggerHaptic('drawer');
          setMobileOpen(true);
        }
      } else if (tracking === 'close') {
        if (dx <= -40 && Math.abs(dx) > Math.abs(dy) * 1.25) {
          triggered = true;
          tracking = null;
          triggerHaptic('drawer');
          setMobileOpen(false);
        }
      }
    };

    const handleTouchEnd = () => {
      tracking = null;
      triggered = false;
    };

    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [mobileOpen]);

  const navLinks = [
    { href: '/', label: tNav('home') },
    { href: '/about', label: tNav('about') },
    { href: '/rules', label: tNav('rules') },
  ];

  function isLinkActive(href: string): boolean {
    if (href === '/') return pathname === '/';
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  async function handleSignOut() {
    if (signingOut) return;
    triggerHaptic('warning');
    setSigningOut(true);
    try {
      setMobileBrowseMode(false);
      await logout();
    } catch {
      // Always continue redirecting to login even if teardown reported an error
    } finally {
      setMobileOpen(false);
      if (typeof window !== 'undefined') {
        window.location.replace('/login');
      } else {
        router.replace('/login');
      }
      setSigningOut(false);
    }
  }

  return (
    <header ref={headerRef} className="relative shrink-0 z-40 w-full">
      <div className="relative z-[45] w-full min-h-[54px] sm:min-h-[58px] bg-white/95 dark:bg-[#001E2B]/94 classic:bg-white backdrop-blur-xl rounded-2xl border border-slate-200/80 dark:border-[#163948] classic:border-[#e5e7eb] shadow-[0_4px_20px_-12px_rgba(15,23,42,0.08)] dark:shadow-[0_8px_28px_-12px_rgba(0,10,15,0.68)] px-3 sm:px-5 lg:px-6 xl:px-7 py-2 flex items-center justify-between xl:grid xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-2 sm:gap-3 lg:gap-4 animate__animated animate__fadeInDown animate__faster">
        {/* Mobile/Tablet Left Hamburger + Brand Cluster (< lg), Zone 1 Brand on >= lg */}
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 xl:justify-self-start">
          <button
            ref={toggleButtonRef}
            type="button"
            onClick={() => {
              triggerHaptic('drawer');
              setMobileOpen((o) => !o);
            }}
            aria-label={tCommon('toggleNavigationMenu')}
            aria-expanded={mobileOpen}
            className="lg:hidden w-9 h-9 sm:w-10 sm:h-10 rounded-xl border border-slate-200/85 dark:border-[#163948] bg-white dark:bg-[#02232D] text-slate-700 dark:text-slate-200 hover:bg-emerald-50/70 dark:hover:bg-[#082B39] active:scale-95 transition-all flex items-center justify-center cursor-pointer shrink-0 shadow-2xs"
          >
            {mobileOpen ? <X className="w-[18px] h-[18px]" /> : <Menu className="w-[18px] h-[18px]" />}
          </button>

          {/* Zone 1: Desktop Brand Logo + Wordmark, Mobile Wordmark Only */}
          <Link
            href="/"
            onClick={() => setMobileOpen(false)}
            className="inline-flex items-center gap-2.5 min-w-0 group"
          >
            <AmanahLogo
              size="sm"
              decorative
              className="hidden lg:inline-flex shrink-0"
            />
            <span className="font-display font-bold text-[15px] sm:text-base tracking-tight text-slate-900 dark:text-white truncate">
              {tCommon('brandName')}
            </span>
          </Link>
        </div>

        {/* Zone 2: Centered typographic nav links with subtle highlight */}
        <nav
          className="hidden lg:flex items-center justify-center gap-1 xl:gap-1.5 xl:justify-self-center shrink-0"
          aria-label={tNav('primaryNav')}
        >
          {navLinks.map((link) => {
            const active = isLinkActive(link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? 'page' : undefined}
                className={`relative px-3.5 py-1.5 rounded-lg text-sm font-medium transition-all duration-150 whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-emerald-800 dark:text-[#00ED64] font-semibold bg-emerald-50/90 dark:bg-[#00684A]/25'
                    : 'text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-[#00ED64] hover:bg-slate-100/75 dark:hover:bg-[#082B39]/75'
                }`}
              >
                <span>{link.label}</span>
                {active && (
                  <motion.span
                    layoutId="public-navbar-underline"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="absolute left-3.5 right-3.5 -bottom-0.5 h-[2px] rounded-full bg-emerald-600 dark:bg-[#00ED64]"
                    aria-hidden="true"
                  />
                )}
              </Link>
            );
          })}
        </nav>

        {/* Zone 3: Language, PWA Update, Theme & Primary Action */}
        <div
          className="flex items-center gap-1.5 sm:gap-2 shrink-0 xl:justify-self-end"
        >
          <LanguageSwitcher
            variant="compact"
            className="hidden lg:inline-flex"
          />

          <PwaUpdateButton compact className="hidden lg:inline-flex" />

          <ThemeSwitcher
            variant="icon"
            className="hidden lg:inline-flex"
          />

          {isAuthenticated ? (
            <>
              <Link
                href="/dashboard"
                onClick={() => {
                  setMobileBrowseMode(false);
                  setMobileOpen(false);
                }}
                aria-label={tNav('dashboard')}
                title={tNav('dashboard')}
                className="relative inline-flex items-center justify-center lg:justify-start gap-1.5 w-9 sm:w-10 lg:w-auto h-9 sm:h-10 lg:h-9 px-0 lg:px-3.5 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 dark:from-[#00ED64] dark:to-[#05875C] dark:hover:from-[#7DFFB3] dark:hover:to-[#13AA52] text-white dark:text-[#00151F] text-[13px] font-bold shadow-sm shadow-emerald-600/20 active:scale-[0.98] transition-all duration-150 whitespace-nowrap shrink-0"
              >
                <LayoutDashboard className="w-4 h-4 lg:w-3.5 lg:h-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden lg:inline">{tNav('dashboard')}</span>
              </Link>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                disabled={signingOut}
                title={tNav('signOut')}
                aria-label={tNav('signOut')}
                className="hidden sm:inline-flex items-center justify-center w-9 h-9 rounded-xl border border-slate-200/85 dark:border-[#163948] bg-white dark:bg-[#02232D] text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800 transition-colors duration-150 shrink-0 cursor-pointer disabled:opacity-60 shadow-2xs"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              {!isLoginPage && (
                <Link
                  href="/login"
                  className="inline-flex items-center justify-center h-9 px-3 rounded-xl border border-emerald-200/90 dark:border-[#163948] bg-emerald-50/85 dark:bg-[#02232D] text-[13px] font-semibold text-emerald-800 dark:text-[#00ED64] sm:border-transparent sm:bg-transparent sm:dark:bg-transparent sm:font-medium sm:text-slate-600 sm:dark:text-slate-300 hover:text-emerald-700 dark:hover:text-[#00ED64] hover:bg-emerald-100/70 sm:hover:bg-slate-100/75 dark:hover:bg-[#082B39]/75 active:scale-[0.98] transition-all duration-150 whitespace-nowrap shrink-0"
                >
                  {tNav('signIn')}
                </Link>
              )}
              <Link
                href="/signup-and-agreement"
                className="group hidden sm:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 dark:from-[#00684A] dark:to-[#05875C] dark:hover:from-[#05875C] dark:hover:to-[#13AA52] text-white text-[13px] font-semibold shadow-sm shadow-emerald-600/20 active:scale-[0.98] transition-all duration-150 whitespace-nowrap shrink-0"
              >
                <span>{tNav('joinAmanah')}</span>
                <ArrowRight
                  className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
                  aria-hidden="true"
                />
              </Link>
            </>
          )}

        </div>
      </div>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {mobileOpen && (
              <motion.div
                key="mobile-nav-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                onClick={() => {
                  triggerHaptic('drawer');
                  setMobileOpen(false);
                }}
                aria-hidden="true"
                className="lg:hidden fixed inset-0 z-40 bg-slate-950/20 dark:bg-slate-950/45 backdrop-blur-xs"
              />
            )}
            {mobileOpen && (
              <motion.div
                key="mobile-nav-drawer"
                ref={drawerRef}
                initial={{ opacity: 0, x: -24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -24 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                style={{
                  top: drawerTop,
                  maxHeight: `calc(100dvh - ${drawerTop + 12}px - env(safe-area-inset-bottom))`,
                }}
                className="lg:hidden fixed left-[max(0.625rem,env(safe-area-inset-left))] sm:left-[max(0.875rem,env(safe-area-inset-left))] w-[min(84vw,300px)] overflow-y-auto z-[50] amanah-card-emerald backdrop-blur-xl rounded-2xl border p-3 space-y-2 shadow-xl"
              >
            {isAuthenticated && user && (
              <Link
                href="/dashboard"
                onClick={() => {
                  setMobileBrowseMode(false);
                  setMobileOpen(false);
                }}
                className="flex items-center gap-2 pb-2 border-b border-slate-200/80 dark:border-[#163948] min-w-0"
              >
                {(() => {
                  const menuPhotoUrl = user.registrationDetails?.photoUrl || user.photoUrl;
                  const showPhoto = Boolean(menuPhotoUrl && failedMenuPhotoUrl !== menuPhotoUrl);
                  return showPhoto ? (
                    <img
                      src={menuPhotoUrl}
                      alt={user.name}
                      referrerPolicy="no-referrer"
                      onError={() => setFailedMenuPhotoUrl(menuPhotoUrl || null)}
                      className="w-9 h-9 rounded-full object-cover ring-2 ring-emerald-500/30 shrink-0"
                    />
                  ) : (
                    <span className="w-9 h-9 rounded-full bg-gradient-to-br from-emerald-500 via-emerald-600 to-emerald-800 classic:from-[#F85606] classic:via-[#FF702E] classic:to-[#C43C00] text-white text-xs font-semibold flex items-center justify-center shrink-0">
                      {(user.name || 'AM')
                        .split(/\s+/)
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((p) => p[0]?.toUpperCase() || '')
                        .join('')}
                    </span>
                  );
                })()}
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-semibold text-slate-900 dark:text-white truncate leading-snug">
                    {user.name}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 min-w-0 text-[13px] text-slate-600 dark:text-slate-400">
                    <span className="truncate">
                      {translateRoleLabel(user.activeSessionRole || user.role, locale)}
                    </span>
                    {user.status === 'active' && (
                      <BadgeCheck
                        className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                        aria-label={tCommon('verified')}
                      />
                    )}
                  </div>
                </div>
              </Link>
            )}

            <div className="flex flex-col gap-0.5">
              {navLinks.map((link) => {
                const active = isLinkActive(link.href);
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => {
                      triggerHaptic('nav');
                      setMobileOpen(false);
                    }}
                    className={`flex items-center w-full min-h-[44px] text-left px-3 py-2 rounded-xl text-[15px] font-medium transition-colors truncate ${
                      active
                        ? 'bg-emerald-50/90 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    {link.label}
                  </Link>
                );
              })}
            </div>

              <div className="pt-1.5 border-t border-slate-200/80 dark:border-[#163948] flex flex-col gap-1.5">
                <PwaUpdateButton
                  fullWidth
                  align="start"
                  popoverPlacement="bottom"
                  popoverAlign="left"
                />

                {isAuthenticated ? (
                  <>
                    <Link
                      href="/dashboard"
                      onClick={() => {
                        triggerHaptic('nav');
                        setMobileBrowseMode(false);
                        setMobileOpen(false);
                      }}
                      className="relative w-full min-h-[46px] py-2.5 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 dark:from-[#00ED64] dark:to-[#05875C] text-white dark:text-[#00151F] text-[15px] font-bold shadow-sm shadow-emerald-600/20 flex items-center justify-start gap-2 active:scale-[0.99] transition-all whitespace-nowrap"
                    >
                      <LayoutDashboard className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{tNav('dashboard')}</span>
                    </Link>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    disabled={signingOut}
                    className="w-full min-h-[44px] py-2 px-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 text-sm font-medium flex items-center justify-start gap-2 cursor-pointer disabled:opacity-60 active:scale-[0.99] transition-all whitespace-nowrap"
                  >
                    <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{signingOut ? tNav('signingOut') : tNav('signOut')}</span>
                  </button>
                </>
              ) : (
                <>
                  {!isLoginPage && (
                    <Link
                      href="/login"
                      onClick={() => {
                        triggerHaptic('nav');
                        setMobileOpen(false);
                      }}
                      className="w-full min-h-[44px] py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-start"
                    >
                      {tNav('signIn')}
                    </Link>
                  )}
                  <Link
                    href="/signup-and-agreement"
                    onClick={() => {
                      triggerHaptic('nav');
                      setMobileOpen(false);
                    }}
                    className="w-full min-h-[44px] py-2 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-semibold shadow-xs flex items-center justify-start gap-2"
                  >
                    <span className="truncate">{tNav('joinAmanah')}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                  </Link>
                </>
              )}

              <div className="pt-2 mt-0.5 border-t border-slate-200/75 dark:border-[#163948] flex items-center gap-1.5">
                <LanguageSwitcher variant="compact" className="h-9 px-2.5 text-[13px] gap-1.5" />
                <ThemeSwitcher variant="labeled" className="flex-1 min-w-0 h-9 text-[13px]" />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>,
      document.body
    )}
    </header>
  );
}
