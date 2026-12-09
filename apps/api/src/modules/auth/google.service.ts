import { createHash } from 'node:crypto';
import type { PrismaClient } from '@zevora/db';
import type { Redis } from 'ioredis';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';
import { randomToken, safeEqual } from '../../lib/crypto.js';
import type { AuditService } from '../audit/audit.service.js';
import type { RequestMeta } from './auth.service.js';
import type { GoogleOAuthClient } from './google.client.js';
import type { SessionGrant, SessionService } from './session.service.js';

const STATE_TTL_SECONDS = 600;

interface PendingLogin {
  codeVerifier: string;
  nonce: string;
  next: string;
}

/** Only same-site relative paths, so the callback can't be turned into an open redirect. */
export function safeNextPath(next: unknown): string {
  if (
    typeof next !== 'string' ||
    !next.startsWith('/') ||
    next.startsWith('//') ||
    next.includes('\\')
  ) {
    return '/app';
  }
  return next.slice(0, 512);
}

/** Copies a provider photo into the user's profile when they have none (UsersService). */
export interface AvatarImporter {
  importAvatarIfMissing(userId: string, pictureUrl: string | undefined): Promise<boolean>;
}

export type GoogleCallbackResult =
  | { ok: true; grant: SessionGrant; next: string; isNewUser: boolean }
  | { ok: false; reason: 'cancelled' | 'invalid_state' | 'email_unverified' | 'failed' };

export class GoogleAuthService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly redis: Redis,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    private readonly client: GoogleOAuthClient | undefined,
    private readonly avatars?: AvatarImporter,
    private readonly lifecycle?: { onUserVerified(userId: string): Promise<void> },
  ) {}

  get enabled(): boolean {
    return this.client !== undefined;
  }

  private requireClient(): GoogleOAuthClient {
    if (!this.client) throw new AppError('SERVICE_UNAVAILABLE', 'Google sign-in is not configured');
    return this.client;
  }

  /** Returns the Google URL and the state value to bind to the browser (cookie). */
  async start(next: unknown): Promise<{ url: string; state: string }> {
    const client = this.requireClient();
    const state = randomToken();
    const pending: PendingLogin = {
      codeVerifier: randomToken(48),
      nonce: randomToken(),
      next: safeNextPath(next),
    };
    await this.redis.set(`oauth:google:${state}`, JSON.stringify(pending), 'EX', STATE_TTL_SECONDS);
    const codeChallenge = createHash('sha256').update(pending.codeVerifier).digest('base64url');
    return { url: client.authorizationUrl({ state, nonce: pending.nonce, codeChallenge }), state };
  }

  async callback(
    params: { code?: unknown; state?: unknown; error?: unknown; cookieState?: string | undefined },
    meta: RequestMeta,
  ): Promise<GoogleCallbackResult> {
    const client = this.requireClient();
    if (params.error) return { ok: false, reason: 'cancelled' };
    const { code, state, cookieState } = params;
    // The state must match the cookie set on THIS browser (stops login-CSRF) and exist in Redis.
    if (
      typeof code !== 'string' ||
      typeof state !== 'string' ||
      !cookieState ||
      !safeEqual(state, cookieState)
    ) {
      return { ok: false, reason: 'invalid_state' };
    }
    const raw = await this.redis.getdel(`oauth:google:${state}`);
    if (!raw) return { ok: false, reason: 'invalid_state' };
    const pending = JSON.parse(raw) as PendingLogin;

    let identity;
    try {
      identity = await client.exchangeCode({
        code,
        codeVerifier: pending.codeVerifier,
        nonce: pending.nonce,
      });
    } catch (error) {
      this.logger.warn({ err: error }, 'google code exchange failed');
      return { ok: false, reason: 'failed' };
    }
    if (!identity.emailVerified) return { ok: false, reason: 'email_unverified' };

    const { userId, isNewUser, linked } = await this.findOrCreateUser(identity);
    // Only when the Google account is first connected: a user who later removes or
    // changes their photo must not get the Google one back on every sign-in.
    if ((isNewUser || linked) && identity.picture) {
      await this.avatars?.importAvatarIfMissing(userId, identity.picture);
    }
    if (isNewUser || linked) {
      await this.lifecycle
        ?.onUserVerified(userId)
        .catch((error: unknown) => this.logger.warn({ err: error }, 'welcome email failed'));
    }
    const grant = await this.sessions.create({
      userId,
      device: { platform: 'WEB' },
      userAgent: meta.userAgent,
      ip: meta.ip,
    });
    if (linked) {
      await this.audit.record({
        action: 'auth.oauth_linked',
        actorId: userId,
        ip: meta.ip,
        metadata: { provider: 'google' },
      });
    }
    await this.audit.record({
      action: 'auth.login_google',
      actorId: userId,
      targetType: 'session',
      targetId: grant.familyId,
      ip: meta.ip,
    });
    return { ok: true, grant, next: pending.next, isNewUser };
  }

  private async findOrCreateUser(identity: {
    sub: string;
    email: string;
    name?: string | undefined;
  }) {
    const account = await this.prisma.oAuthAccount.findUnique({
      where: {
        provider_providerAccountId: { provider: 'google', providerAccountId: identity.sub },
      },
    });
    if (account) return { userId: account.userId, isNewUser: false, linked: false };

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({ where: { email: identity.email } });
      if (existing) {
        // Google verified this address, so linking to the account with the same email is safe.
        await tx.oAuthAccount.create({
          data: {
            userId: existing.id,
            provider: 'google',
            providerAccountId: identity.sub,
            email: identity.email,
          },
        });
        if (!existing.emailVerifiedAt) {
          await tx.user.update({
            where: { id: existing.id },
            data: { emailVerifiedAt: new Date() },
          });
        }
        return { userId: existing.id, isNewUser: false, linked: true };
      }
      const user = await tx.user.create({
        data: {
          email: identity.email,
          emailVerifiedAt: new Date(),
          profile: {
            create: { displayName: identity.name?.slice(0, 64) || identity.email.split('@')[0]! },
          },
          oauthAccounts: {
            create: { provider: 'google', providerAccountId: identity.sub, email: identity.email },
          },
        },
      });
      return { userId: user.id, isNewUser: true, linked: false };
    });
  }
}
