import type { Metadata, Viewport } from 'next';
import { Anek_Bangla, Baloo_Da_2, Manrope } from 'next/font/google';
import { cookies } from 'next/headers';
import { getLocale } from 'next-intl/server';
import type { ReactNode } from 'react';
import { AppProviders } from '../components/layout/AppProviders.tsx';
import { normalizeLocale } from '../i18n/config.ts';
import { getServerSessionUser } from '../server/serverSideData.ts';
import { resolveSiteUrl } from '../utils/siteUrl.ts';
import 'animate.css/animate.min.css';
import 'react-loading-skeleton/dist/skeleton.css';
import './globals.css';

const manrope = Manrope({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-manrope',
  display: 'swap',
});

const anekBangla = Anek_Bangla({
  subsets: ['bengali'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-bangla',
  display: 'swap',
});

const balooDa2 = Baloo_Da_2({
  subsets: ['bengali'],
  weight: ['500', '600', '700', '800'],
  variable: '--font-bangla-display',
  display: 'swap',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#047857' },
    { media: '(prefers-color-scheme: dark)', color: '#001E2B' },
  ],
};

const SITE_URL = resolveSiteUrl();
const SITE_TITLE = 'Amanah — Qard Hasan & Halal Fund Management';
const SITE_DESCRIPTION =
  'Encrypted Savings, Investment and Interest-Free Loan Fund platform (2027–2036) for monthly savings, 75% member-voted Qard Hasan interest-free loans, and Halal investments.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: SITE_TITLE,
    template: '%s',
  },
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: '/',
  },
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
    ],
    shortcut: '/favicon-32x32.png',
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Amanah',
  },
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: '/',
    siteName: 'Amanah Co-op Treasury',
    type: 'website',
    locale: 'en_US',
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Amanah — Qard Hasan & Halal Cooperative Fund',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: ['/og-image.png'],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [rawLocale, initialUser, cookieStore] = await Promise.all([
    getLocale(),
    getServerSessionUser(),
    cookies(),
  ]);
  const locale = normalizeLocale(rawLocale);
  const hasVisitedBefore = cookieStore.get('amanah_visited')?.value === '1';
  const themeCookie = cookieStore.get('amanah_theme')?.value;
  const isValidTheme = (val: unknown): val is 'light' | 'dark' | 'classic' =>
    val === 'light' || val === 'dark' || val === 'classic';
  const initialTheme = isValidTheme(themeCookie)
    ? themeCookie
    : isValidTheme(initialUser?.themePreference)
      ? initialUser.themePreference
      : null;

  return (
    <html
      lang={locale}
      suppressHydrationWarning
      className={`${manrope.variable} ${anekBangla.variable} ${balooDa2.variable}${
        initialTheme === 'dark' ? ' dark' : initialTheme === 'classic' ? ' classic' : ''
      }`}
    >
      <head>
        <link rel="preload" as="image" href="/brand-logo.png" />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var d=document.documentElement;var m=document.cookie.match(/(?:^|; )amanah_theme=([^;]+)/);var c=m?decodeURIComponent(m[1]):null;var s=null;try{s=localStorage.getItem('amanah_theme');}catch(e){}var v=function(x){return x==='dark'||x==='light'||x==='classic';};var t=v(c)?c:v(s)?s:null;if(!t&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches){t='dark';}if(t){d.classList.toggle('dark',t==='dark');d.classList.toggle('classic',t==='classic');}var sa=(window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches)||window.navigator.standalone===true;var booted=false;try{booted=sessionStorage.getItem('amanah_pwa_booted')==='1';}catch(e){}if(sa&&!booted){d.setAttribute('data-pwa-launch','1');}}catch(e){}})();`,
          }}
        />
      </head>
      <body
        suppressHydrationWarning
        className="amanah-ambient-canvas text-slate-900 dark:text-slate-100 antialiased selection:bg-emerald-600 selection:text-white"
      >
        <AppProviders
          initialLocale={locale}
          initialUser={initialUser}
          initialVisited={hasVisitedBefore}
          initialTheme={initialTheme}
        >
          {children}
        </AppProviders>
      </body>
    </html>
  );
}
