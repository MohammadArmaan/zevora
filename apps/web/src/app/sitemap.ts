import type { MetadataRoute } from 'next';
import { SITE } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE.url}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE.url}/register`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE.url}/login`, changeFrequency: 'monthly', priority: 0.5 },
  ];
}
