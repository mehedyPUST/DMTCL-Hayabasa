/**
 * Canonical public site URL resolution for metadataBase, OpenGraph URLs,
 * sitemaps, robots.txt, and shareable verification links.
 */

const FALLBACK_SITE_URL = 'https://amanah-coop.app';

export function resolveSiteUrl(): string {
  const candidates = [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
  ];

  for (const raw of candidates) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    try {
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const parsed = new URL(normalized);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // Ignore invalid environment URL and fall back to next candidate
    }
  }

  return FALLBACK_SITE_URL;
}

export function buildAbsoluteUrl(pathname: string): string {
  const origin = resolveSiteUrl();
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return `${origin}${cleanPath}`;
}
