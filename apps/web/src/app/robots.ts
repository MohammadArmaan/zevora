import type { MetadataRoute } from 'next';
import { SITE } from '@/lib/site';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      // Signed-in pages and single-use links have nothing for a search engine.
      disallow: ['/app', '/api/', '/auth/', '/onboarding', '/verify-email', '/reset-password'],
    },
    sitemap: `${SITE.url}/sitemap.xml`,
  };
}
