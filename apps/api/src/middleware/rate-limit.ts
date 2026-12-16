import type { Request, RequestHandler } from 'express';
import type { RateLimiter, RateLimitRule } from '../infra/rate-limit.js';
import { AppError } from '../lib/app-error.js';

/**
 * Applies a rule keyed by `subject(req)`. Returning undefined skips the check
 * (e.g. when the body is invalid and validation will reject it anyway).
 */
export function rateLimit(
  limiter: RateLimiter,
  rule: RateLimitRule,
  subject: (req: Request) => string | undefined,
): RequestHandler {
  return async (req, res, next) => {
    const key = subject(req);
    if (key === undefined) return next();
    const result = await limiter.consume(rule, key);
    if (!result.allowed) {
      res.setHeader('Retry-After', Math.ceil(result.retryAfterMs / 1000).toString());
      throw new AppError('RATE_LIMITED', 'Too many attempts. Please wait and try again.', {
        details: { retryAfterSeconds: Math.ceil(result.retryAfterMs / 1000) },
      });
    }
    next();
  };
}

export const RULES = {
  /** A door scanning a queue: many a minute, but not a guessing game. */
  checkIn: { name: 'check-in', limit: 120, windowMs: 60_000 },
  orderCreate: { name: 'order-create', limit: 30, windowMs: 3_600_000 },
  /** Each one emails somebody. */
  orgInvite: { name: 'org-invite', limit: 60, windowMs: 3_600_000 },
  /** Compiling happens on a free public service: go gently. */
  codeRun: { name: 'code-run', limit: 10, windowMs: 60_000 },
  workspaceCreate: { name: 'workspace-create', limit: 30, windowMs: 3_600_000 },
  workspaceJoin: { name: 'workspace-join', limit: 60, windowMs: 60_000 },
  billingChange: { name: 'billing-change', limit: 10, windowMs: 3_600_000 },
  report: { name: 'report', limit: 10, windowMs: 3_600_000 },
  storyPost: { name: 'story-post', limit: 30, windowMs: 3_600_000 },
  groupChange: { name: 'group-change', limit: 60, windowMs: 10 * 60_000 },
  stickerUpload: { name: 'sticker-upload', limit: 60, windowMs: 3_600_000 },
  funBrowse: { name: 'fun-browse', limit: 200, windowMs: 10 * 60_000 },
  /** Model calls are the scarce resource on the free tier. */
  aiRequest: { name: 'ai-request', limit: 20, windowMs: 10 * 60_000 },
  /** Speech-to-text: per person, and for the whole server (Groq's free tier allows 20/min). */
  notesAudio: { name: 'notes-audio', limit: 6, windowMs: 60_000 },
  notesAudioAll: { name: 'notes-audio-all', limit: 18, windowMs: 60_000 },
  register: { name: 'register', limit: 5, windowMs: 3_600_000 },
  loginIp: { name: 'login-ip', limit: 20, windowMs: 900_000 },
  loginAccount: { name: 'login-acct', limit: 8, windowMs: 900_000 },
  emailSendIp: { name: 'email-ip', limit: 10, windowMs: 3_600_000 },
  otpVerify: { name: 'otp-verify', limit: 15, windowMs: 900_000 },
  emailSendAccount: { name: 'email-acct', limit: 3, windowMs: 3_600_000 },
  tokenRedeem: { name: 'token-redeem', limit: 20, windowMs: 3_600_000 },
  refresh: { name: 'refresh', limit: 60, windowMs: 60_000 },
  oauthStart: { name: 'oauth-start', limit: 20, windowMs: 600_000 },
  passwordChange: { name: 'pw-change', limit: 5, windowMs: 900_000 },
  usernameCheck: { name: 'username-check', limit: 60, windowMs: 60_000 },
  callInvite: { name: 'call-invite', limit: 20, windowMs: 600_000 },
  callSignal: { name: 'call-signal', limit: 1_200, windowMs: 60_000 },
  avatarUpload: { name: 'avatar', limit: 10, windowMs: 3_600_000 },
  userSearch: { name: 'user-search', limit: 30, windowMs: 60_000 },
  botSearch: { name: 'bot-search', limit: 60, windowMs: 60_000 },
  conversationCreate: { name: 'conv-create', limit: 20, windowMs: 3_600_000 },
  // Realtime (docs/SOCKET_EVENTS.md §8)
  socketConnectIp: { name: 'ws-connect-ip', limit: 20, windowMs: 60_000 },
  socketConnectUser: { name: 'ws-connect-user', limit: 10, windowMs: 60_000 },
  messageSend: { name: 'msg-send', limit: 30, windowMs: 10_000 },
  messageSendConversation: { name: 'msg-send-conv', limit: 5, windowMs: 1_000 },
  presenceSubscribe: { name: 'presence-sub', limit: 10, windowMs: 60_000 },
  markRead: { name: 'mark-read', limit: 60, windowMs: 10_000 },
  attachmentUpload: { name: 'attach-upload', limit: 40, windowMs: 600_000 },
  messageMutate: { name: 'msg-mutate', limit: 30, windowMs: 10_000 },
  messageForward: { name: 'msg-forward', limit: 10, windowMs: 60_000 },
} satisfies Record<string, RateLimitRule>;
