/** Public facts about the site, shared by metadata, the sitemap and the share image. */
const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;

export const SITE = {
  name: 'Zevora',
  url:
    process.env.NEXT_PUBLIC_APP_URL ??
    (vercelHost ? `https://${vercelHost}` : 'http://localhost:3000'),
  title: 'Zevora: chat, voice and video calls in one place',
  tagline: 'Chats, calls and stories in one place.',
  description:
    'Zevora is a messaging app with realtime chat, voice and video calls, screen sharing, stories and an AI assistant, for personal and work conversations.',
};
