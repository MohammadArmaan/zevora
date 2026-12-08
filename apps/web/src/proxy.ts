import { NextResponse, type NextRequest } from 'next/server';

/**
 * Forwards REST calls (/api/v1/*) and health checks (/api/health/*) to the Express backend.
 *
 * Why a proxy instead of calling Render directly:
 *  - The refresh-token cookie stays first-party on this origin (vercel.app and onrender.com
 *    are different sites; Safari and others block third-party cookies).
 *  - We attach the real client IP plus a shared secret, so the backend's rate limits and
 *    audit logs see users, not Vercel's egress IPs (see apps/api/src/lib/client-ip.ts).
 *
 * WebSockets can't go through here; Socket.IO connects to NEXT_PUBLIC_SOCKET_URL directly.
 */
const API_ORIGIN = (process.env.API_ORIGIN ?? 'http://localhost:4000').replace(/\/$/, '');
const PROXY_SECRET = process.env.PROXY_SHARED_SECRET;

function clientIp(request: NextRequest): string | undefined {
  // On Vercel, x-forwarded-for is set by the platform (client-supplied values are overwritten).
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('x-real-ip') || undefined;
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const backendPath = pathname.startsWith('/api/health/')
    ? pathname.replace('/api/health', '/health')
    : pathname;

  const headers = new Headers(request.headers);
  // Never let a browser supply these itself.
  headers.delete('x-zevora-proxy-secret');
  headers.delete('x-zevora-client-ip');
  const ip = clientIp(request);
  if (PROXY_SECRET && ip) {
    headers.set('x-zevora-proxy-secret', PROXY_SECRET);
    headers.set('x-zevora-client-ip', ip);
  }

  return NextResponse.rewrite(new URL(`${backendPath}${search}`, API_ORIGIN), {
    request: { headers },
  });
}

export const config = {
  matcher: ['/api/v1/:path*', '/api/health/:path*'],
};
