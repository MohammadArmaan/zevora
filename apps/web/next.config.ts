import type { NextConfig } from 'next';

/**
 * The browser only ever talks to this app's own origin for REST calls; Next.js proxies
 * them to the Express backend on Render. This keeps the refresh-token cookie first-party
 * on *.vercel.app (vercel.app and onrender.com are different sites, so a cookie set by
 * the backend directly would be blocked as third-party by Safari and others).
 *
 * WebSockets cannot be proxied through Vercel: Socket.IO connects straight to
 * NEXT_PUBLIC_SOCKET_URL and authenticates with the access token, not a cookie.
 */
const apiOrigin = (process.env.API_ORIGIN ?? 'http://localhost:4000').replace(/\/$/, '');

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  transpilePackages: ['@zevora/contracts'],
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  rewrites() {
    return [
      { source: '/api/v1/:path*', destination: `${apiOrigin}/api/v1/:path*` },
      { source: '/api/health/:path*', destination: `${apiOrigin}/health/:path*` },
    ];
  },
};

export default nextConfig;
