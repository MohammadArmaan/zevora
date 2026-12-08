import { isIP } from 'node:net';
import type { Request } from 'express';
import type { Env } from '../config/env.js';
import { safeEqual } from './crypto.js';

export const PROXY_SECRET_HEADER = 'x-zevora-proxy-secret';
export const CLIENT_IP_HEADER = 'x-zevora-client-ip';

/**
 * Real client IP for rate limiting and audit logs.
 *
 * Browser REST calls arrive via the Next.js proxy (Vercel → Render), so `req.ip` would be
 * Vercel's egress address. The proxy forwards the real IP in `x-zevora-client-ip` together
 * with a shared secret. We trust that header ONLY when the secret matches; otherwise
 * anyone calling Render directly could spoof their IP.
 */
export function clientIp(req: Request, env: Pick<Env, 'PROXY_SHARED_SECRET'>): string {
  const secret = req.headers[PROXY_SECRET_HEADER];
  if (
    env.PROXY_SHARED_SECRET &&
    typeof secret === 'string' &&
    safeEqual(secret, env.PROXY_SHARED_SECRET)
  ) {
    const forwarded = req.headers[CLIENT_IP_HEADER];
    if (typeof forwarded === 'string' && isIP(forwarded)) return forwarded;
  }
  return req.ip ?? 'unknown';
}
