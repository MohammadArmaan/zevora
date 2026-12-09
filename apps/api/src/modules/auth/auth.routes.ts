import {
  changePasswordInputSchema,
  emailInputSchema,
  loginInputSchema,
  registerInputSchema,
  resetPasswordInputSchema,
  tokenInputSchema,
  verifyEmailCodeInputSchema,
  type AuthTokenResponse,
} from '@zevora/contracts';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Env } from '../../config/env.js';
import { isProduction } from '../../config/env.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { AppError } from '../../lib/app-error.js';
import { clientIp } from '../../lib/client-ip.js';
import { readCookie } from '../../lib/cookies.js';
import { sha256 } from '../../lib/crypto.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { requireCsrf } from '../../middleware/csrf.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { AuthService, RequestMeta } from './auth.service.js';
import {
  clearOAuthStateCookie,
  clearRefreshCookie,
  OAUTH_STATE_COOKIE,
  REFRESH_COOKIE,
  setOAuthStateCookie,
  setRefreshCookie,
} from './auth.cookies.js';
import type { GoogleAuthService } from './google.service.js';
import type { SessionGrant, SessionService } from './session.service.js';
import type { TokenService } from './token.service.js';

export interface AuthRouteDeps {
  env: Env;
  auth: AuthService;
  google: GoogleAuthService;
  sessions: SessionService;
  tokens: TokenService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
  allowedOrigins: string[];
}

/** Hashing keeps raw emails out of Redis keys. */
const emailKey = (req: Request) => {
  const email = (req.body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' ? sha256(email.trim().toLowerCase()) : undefined;
};

export function authRouter(deps: AuthRouteDeps): Router {
  const { env, auth, google, sessions, tokens, limiter } = deps;
  const router = Router();
  const secure = isProduction(env);
  const csrf = requireCsrf(deps.allowedOrigins);
  const ipKey = (req: Request) => clientIp(req, env);
  const meta = (req: Request): RequestMeta => ({
    ip: clientIp(req, env),
    userAgent: req.headers['user-agent'],
  });

  const issue = async (res: Response, grant: SessionGrant): Promise<AuthTokenResponse> => {
    setRefreshCookie(res, grant.refreshToken, grant.refreshExpiresAt, secure);
    const accessToken = await tokens.sign({
      userId: grant.userId,
      sessionId: grant.familyId,
      deviceId: grant.deviceId,
    });
    return { accessToken, expiresIn: tokens.ttlSeconds };
  };

  router.post('/register', rateLimit(limiter, RULES.register, ipKey), async (req, res) => {
    await auth.register(parse(registerInputSchema, req.body), meta(req));
    res.status(202).json({ status: 'verification_sent' });
  });

  router.post(
    '/resend-verification',
    rateLimit(limiter, RULES.emailSendIp, ipKey),
    rateLimit(limiter, RULES.emailSendAccount, emailKey),
    async (req, res) => {
      await auth.resendVerification(parse(emailInputSchema, req.body).email);
      res.status(202).json({ status: 'verification_sent' });
    },
  );

  router.post('/verify-email', rateLimit(limiter, RULES.tokenRedeem, ipKey), async (req, res) => {
    await auth.verifyEmail(parse(tokenInputSchema, req.body).token, meta(req));
    res.json({ status: 'verified' });
  });

  router.post(
    '/verify-email-code',
    rateLimit(limiter, RULES.tokenRedeem, ipKey),
    rateLimit(limiter, RULES.otpVerify, emailKey),
    async (req, res) => {
      const { email, code } = parse(verifyEmailCodeInputSchema, req.body);
      await auth.verifyEmailCode(email, code, meta(req));
      res.json({ status: 'verified' });
    },
  );

  router.post(
    '/login',
    rateLimit(limiter, RULES.loginIp, ipKey),
    rateLimit(limiter, RULES.loginAccount, emailKey),
    async (req, res) => {
      const grant = await auth.login(parse(loginInputSchema, req.body), meta(req));
      res.json(await issue(res, grant));
    },
  );

  router.post('/refresh', csrf, rateLimit(limiter, RULES.refresh, ipKey), async (req, res) => {
    const token = readCookie(req, REFRESH_COOKIE);
    if (!token) throw new AppError('UNAUTHENTICATED', 'No session');
    try {
      res.json(await issue(res, await auth.refresh(token, meta(req))));
    } catch (error) {
      // A dead session's cookie is useless; drop it so the client stops retrying.
      if (error instanceof AppError && error.code === 'UNAUTHENTICATED')
        clearRefreshCookie(res, secure);
      throw error;
    }
  });

  router.post('/logout', csrf, async (req, res) => {
    await auth.logout(readCookie(req, REFRESH_COOKIE), meta(req));
    clearRefreshCookie(res, secure);
    res.status(204).end();
  });

  router.post(
    '/password/forgot',
    rateLimit(limiter, RULES.emailSendIp, ipKey),
    rateLimit(limiter, RULES.emailSendAccount, emailKey),
    async (req, res) => {
      await auth.forgotPassword(parse(emailInputSchema, req.body).email, meta(req));
      res.status(202).json({ status: 'reset_sent' });
    },
  );

  router.post('/password/reset', rateLimit(limiter, RULES.tokenRedeem, ipKey), async (req, res) => {
    await auth.resetPassword(parse(resetPasswordInputSchema, req.body), meta(req));
    clearRefreshCookie(res, secure);
    res.json({ status: 'password_reset' });
  });

  router.post(
    '/password/change',
    deps.requireAuth,
    rateLimit(limiter, RULES.passwordChange, (req) => authOf(req).userId),
    async (req, res) => {
      const { userId, sessionId } = authOf(req);
      await auth.changePassword(
        userId,
        sessionId,
        parse(changePasswordInputSchema, req.body),
        meta(req),
      );
      res.json({ status: 'password_changed' });
    },
  );

  // ── Sessions & devices ──────────────────────────────────────────────────
  router.get('/sessions', deps.requireAuth, async (req, res) => {
    const { userId, sessionId } = authOf(req);
    res.json({ items: await sessions.list(userId, sessionId) });
  });

  router.delete('/sessions/:id', deps.requireAuth, async (req, res) => {
    const { userId } = authOf(req);
    await sessions.revokeForUser(userId, String(req.params.id));
    res.status(204).end();
  });

  router.delete('/sessions', deps.requireAuth, async (req, res) => {
    const { userId, sessionId } = authOf(req);
    const revoked = await sessions.revokeAllForUser(userId, 'REVOKED_BY_USER', sessionId);
    res.json({ revoked });
  });

  // ── Google OAuth (browser navigations, not XHR) ─────────────────────────
  router.get('/google/start', rateLimit(limiter, RULES.oauthStart, ipKey), async (req, res) => {
    const { url, state } = await google.start(req.query.next);
    setOAuthStateCookie(res, state, secure);
    res.redirect(302, url);
  });

  router.get('/google/callback', async (req, res) => {
    const result = await google.callback(
      {
        code: req.query.code,
        state: req.query.state,
        error: req.query.error,
        cookieState: readCookie(req, OAUTH_STATE_COOKIE),
      },
      meta(req),
    );
    clearOAuthStateCookie(res, secure);
    const target = new URL('/auth/complete', env.FRONTEND_URL);
    if (!result.ok) {
      target.searchParams.set('error', result.reason);
      return res.redirect(302, target.toString());
    }
    setRefreshCookie(res, result.grant.refreshToken, result.grant.refreshExpiresAt, secure);
    target.searchParams.set('next', result.isNewUser ? '/onboarding' : result.next);
    res.redirect(302, target.toString());
  });

  router.get('/providers', (_req, res) => {
    res.json({ google: google.enabled });
  });

  return router;
}
