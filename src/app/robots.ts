import type { MetadataRoute } from 'next';
import { buildAbsoluteUrl, resolveSiteUrl } from '../utils/siteUrl.ts';

export default function robots(): MetadataRoute.Robots {
  const host = resolveSiteUrl();

  return {
    rules: [
      {
        userAgent: '*',
        allow: [
          '/',
          '/about',
          '/how-it-works',
          '/rules',
          '/login',
          '/signup-and-agreement',
          '/verify',
          '/documents/',
        ],
        disallow: ['/dashboard', '/dashboard/', '/api/'],
      },
    ],
    sitemap: buildAbsoluteUrl('/sitemap.xml'),
    host,
  };
}
