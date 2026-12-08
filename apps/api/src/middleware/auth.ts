import type { RequestHandler } from 'express';
import { AppError } from '../lib/app-error.js';
import type { SessionService } from '../modules/auth/session.service.js';
import type { TokenService } from '../modules/auth/token.service.js';
import type { AuthContext } from '../types/auth.js';

/**
 * Authenticates `Authorization: Bearer <jwt>`. Identity comes ONLY from the verified token;
 * user ids in bodies/params are never trusted for authorization.
 */
export function requireAuth(tokens: TokenService, sessions: SessionService): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new AppError('UNAUTHENTICATED', 'Sign in required');
    const context = await tokens.verify(header.slice('Bearer '.length).trim());
    if (!(await sessions.isActive(context.sessionId))) {
      throw new AppError('UNAUTHENTICATED', 'Session has been signed out');
    }
    req.auth = context;
    next();
  };
}

/** Narrowing helper for handlers mounted behind requireAuth. */
export function authOf(req: { auth?: AuthContext | undefined }): AuthContext {
  if (!req.auth) throw new AppError('UNAUTHENTICATED', 'Sign in required');
  return req.auth;
}
