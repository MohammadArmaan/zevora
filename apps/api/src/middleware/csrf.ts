import { CSRF_HEADER } from '@zevora/contracts';
import type { RequestHandler } from 'express';
import { AppError } from '../lib/app-error.js';

/**
 * For endpoints authenticated by the refresh cookie. A cross-site form/navigation can't set
 * custom headers, and browsers always send Origin on cross-origin POSTs, so requiring both
 * blocks CSRF even if SameSite were bypassed.
 */
export function requireCsrf(allowedOrigins: string[]): RequestHandler {
  return (req, _res, next) => {
    if (req.headers[CSRF_HEADER] !== '1') throw new AppError('FORBIDDEN', 'Missing CSRF header');
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.includes(origin))
      throw new AppError('FORBIDDEN', 'Origin not allowed');
    next();
  };
}
