import { randomInt, timingSafeEqual } from 'node:crypto';
import type { PrismaClient, VerificationPurpose } from '@zevora/db';
import type { Redis } from 'ioredis';
import type {
  ChangePasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
} from '@zevora/contracts';
import { timezoneSchema } from '@zevora/contracts';
import type { Env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import type { AuditService } from '../audit/audit.service.js';
import type { EmailAutomations } from '../mail/automations.service.js';
import type { EmailQueue } from '../mail/email-queue.js';
import {
  accountExistsMessage,
  passwordChangedMessage,
  passwordResetMessage,
  verifyEmailMessage,
} from '../mail/templates.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from './password.js';
import type { SessionGrant, SessionService } from './session.service.js';

const VERIFY_TTL_MS = 24 * 3600 * 1000;
const RESET_TTL_MS = 3600 * 1000;
const OTP_TTL_S = 600;
const OTP_MAX_ATTEMPTS = 5;
const otpKey = (userId: string) => `otp:verify:${userId}`;

export interface RequestMeta {
  ip: string;
  userAgent?: string | undefined;
}

export class AuthService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly sessions: SessionService,
    private readonly emails: EmailQueue,
    private readonly audit: AuditService,
    private readonly env: Pick<Env, 'FRONTEND_URL'>,
    private readonly redis: Redis,
    private readonly automations?: Pick<EmailAutomations, 'onUserVerified'>,
  ) {}

  private link(path: string, token?: string): string {
    const url = new URL(path, this.env.FRONTEND_URL);
    if (token) url.searchParams.set('token', token);
    return url.toString();
  }

  /** Creates a single-use token, invalidating older unused tokens of the same purpose. */
  private async issueToken(
    userId: string,
    purpose: VerificationPurpose,
    ttlMs: number,
  ): Promise<string> {
    const token = randomToken();
    await this.prisma.$transaction([
      this.prisma.verificationToken.updateMany({
        where: { userId, purpose, consumedAt: null },
        data: { consumedAt: new Date() },
      }),
      this.prisma.verificationToken.create({
        data: {
          userId,
          purpose,
          tokenHash: sha256(token),
          expiresAt: new Date(Date.now() + ttlMs),
        },
      }),
    ]);
    return token;
  }

  /** A fresh 6-digit code, valid for 10 minutes and 5 guesses; any older code stops working. */
  private async issueOtp(userId: string): Promise<string> {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.redis
      .multi()
      .hset(otpKey(userId), { hash: sha256(`${userId}:${code}`), attempts: 0 })
      .expire(otpKey(userId), OTP_TTL_S)
      .exec();
    return code;
  }

  private async markVerified(userId: string, meta: RequestMeta): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: new Date() },
    });
    await this.redis.del(otpKey(userId));
    await this.audit.record({ action: 'auth.email_verified', actorId: userId, ip: meta.ip });
    await this.automations?.onUserVerified(userId);
  }

  /** Atomically consumes a valid token and returns its user id. */
  private async consumeToken(token: string, purpose: VerificationPurpose): Promise<string> {
    const row = await this.prisma.verificationToken.findUnique({
      where: { tokenHash: sha256(token) },
    });
    const invalid = new AppError('VALIDATION_FAILED', 'This link is invalid or has expired');
    if (
      !row ||
      row.purpose !== purpose ||
      row.consumedAt ||
      row.expiresAt.getTime() <= Date.now()
    ) {
      throw invalid;
    }
    const { count } = await this.prisma.verificationToken.updateMany({
      where: { id: row.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (count === 0) throw invalid;
    return row.userId;
  }

  /**
   * Always answers the same way whether or not the email is registered (no account
   * enumeration). Existing owners get an "you already have an account" email instead.
   */
  async register(input: RegisterInput, meta: RequestMeta): Promise<void> {
    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing) {
      await this.emails.enqueue(
        accountExistsMessage(existing.email, this.link('/login'), this.link('/forgot-password')),
      );
      return;
    }

    const timezone =
      input.timezone && timezoneSchema.safeParse(input.timezone).success ? input.timezone : 'UTC';
    const passwordHash = await hashPassword(input.password);
    const user = await this.prisma.user.create({
      data: {
        email: input.email,
        passwordHash,
        timezone,
        profile: { create: { displayName: input.displayName } },
      },
    });
    const token = await this.issueToken(user.id, 'EMAIL_VERIFY', VERIFY_TTL_MS);
    const code = await this.issueOtp(user.id);
    await this.emails.enqueue(
      verifyEmailMessage(user.email, input.displayName, this.link('/verify-email', token), code),
    );
    await this.audit.record({ action: 'auth.register', actorId: user.id, ip: meta.ip });
  }

  async resendVerification(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { profile: true },
    });
    if (!user || user.emailVerifiedAt || !user.passwordHash) return;
    const token = await this.issueToken(user.id, 'EMAIL_VERIFY', VERIFY_TTL_MS);
    const code = await this.issueOtp(user.id);
    await this.emails.enqueue(
      verifyEmailMessage(
        user.email,
        user.profile?.displayName ?? 'there',
        this.link('/verify-email', token),
        code,
      ),
    );
  }

  async verifyEmail(token: string, meta: RequestMeta): Promise<void> {
    const userId = await this.consumeToken(token, 'EMAIL_VERIFY');
    await this.markVerified(userId, meta);
  }

  /**
   * Verifies the emailed 6-digit code. Every failure looks the same (unknown email, no code,
   * wrong code, too many tries) so it can't be used to probe which addresses have accounts.
   */
  async verifyEmailCode(email: string, code: string, meta: RequestMeta): Promise<void> {
    const invalid = new AppError('VALIDATION_FAILED', 'That code is wrong or has expired');
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.emailVerifiedAt) throw invalid;
    const key = otpKey(user.id);
    const stored = await this.redis.hgetall(key);
    if (!stored.hash) throw invalid;
    const attempts = await this.redis.hincrby(key, 'attempts', 1);
    if (attempts > OTP_MAX_ATTEMPTS) {
      await this.redis.del(key);
      throw invalid;
    }
    const given = Buffer.from(sha256(`${user.id}:${code}`));
    const wanted = Buffer.from(stored.hash);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw invalid;
    // Single use, even if two requests race with the right code.
    if ((await this.redis.del(key)) === 0) throw invalid;
    await this.markVerified(user.id, meta);
  }

  async login(input: LoginInput, meta: RequestMeta): Promise<SessionGrant> {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    const invalid = new AppError('INVALID_CREDENTIALS', 'Incorrect email or password');

    if (!user?.passwordHash) {
      await verifyAgainstDummy(input.password);
      throw invalid;
    }
    if (!(await verifyPassword(user.passwordHash, input.password)) || user.status !== 'ACTIVE') {
      throw invalid;
    }
    if (!user.emailVerifiedAt) {
      throw new AppError('EMAIL_NOT_VERIFIED', 'Verify your email address before signing in');
    }

    const grant = await this.sessions.create({
      userId: user.id,
      device: input.device,
      userAgent: meta.userAgent,
      ip: meta.ip,
    });
    await this.audit.record({
      action: 'auth.login',
      actorId: user.id,
      targetType: 'session',
      targetId: grant.familyId,
      ip: meta.ip,
    });
    return grant;
  }

  refresh(refreshToken: string, meta: RequestMeta): Promise<SessionGrant> {
    return this.sessions.rotate(refreshToken, meta.ip);
  }

  async logout(refreshToken: string | undefined, meta: RequestMeta): Promise<void> {
    if (!refreshToken) return;
    const family = await this.sessions.familyOf(refreshToken);
    if (!family) return;
    await this.sessions.revokeFamily(family.familyId, 'LOGOUT');
    await this.audit.record({
      action: 'auth.logout',
      actorId: family.userId,
      targetType: 'session',
      targetId: family.familyId,
      ip: meta.ip,
    });
  }

  /** Same response whether or not the account exists. */
  async forgotPassword(email: string, meta: RequestMeta): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.status !== 'ACTIVE') return;
    const token = await this.issueToken(user.id, 'PASSWORD_RESET', RESET_TTL_MS);
    await this.emails.enqueue(
      passwordResetMessage(user.email, this.link('/reset-password', token)),
    );
    await this.audit.record({
      action: 'auth.password_reset_requested',
      actorId: user.id,
      ip: meta.ip,
    });
  }

  async resetPassword(input: ResetPasswordInput, meta: RequestMeta): Promise<void> {
    const userId = await this.consumeToken(input.token, 'PASSWORD_RESET');
    const passwordHash = await hashPassword(input.newPassword);
    // Receiving the reset email proves ownership of the address.
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash, emailVerifiedAt: { set: new Date() } },
    });
    await this.sessions.revokeAllForUser(userId, 'PASSWORD_RESET');
    await this.emails.enqueue(passwordChangedMessage(user.email));
    await this.audit.record({ action: 'auth.password_reset', actorId: userId, ip: meta.ip });
  }

  async changePassword(
    userId: string,
    currentFamilyId: string,
    input: ChangePasswordInput,
    meta: RequestMeta,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.passwordHash || !(await verifyPassword(user.passwordHash, input.currentPassword))) {
      throw new AppError('INVALID_CREDENTIALS', 'Current password is incorrect');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await hashPassword(input.newPassword) },
    });
    // Keep this device signed in; sign out everything else.
    await this.sessions.revokeAllForUser(userId, 'PASSWORD_CHANGED', currentFamilyId);
    await this.emails.enqueue(passwordChangedMessage(user.email));
    await this.audit.record({ action: 'auth.password_changed', actorId: userId, ip: meta.ip });
  }
}
