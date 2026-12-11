import { AppError } from '../../lib/app-error.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { RULES } from '../../middleware/rate-limit.js';
import type { EntitlementsService } from './entitlements.service.js';

/** Every model call passes here: first the burst limit, then the plan's daily allowance. */
export class AiGate {
  constructor(
    private readonly limiter: RateLimiter,
    private readonly entitlements: EntitlementsService,
  ) {}

  async take(userId: string): Promise<'ok' | 'busy' | 'spent'> {
    if (!(await this.limiter.consume(RULES.aiRequest, userId)).allowed) return 'busy';
    return (await this.entitlements.takeAiRequest(userId)) ? 'ok' : 'spent';
  }

  /** For requests someone is waiting on: says why they were turned away. */
  async require(userId: string, busyMessage: string): Promise<void> {
    const result = await this.take(userId);
    if (result === 'busy') throw new AppError('RATE_LIMITED', busyMessage);
    if (result === 'spent') {
      throw new AppError(
        'PLAN_LIMIT_REACHED',
        "You've used today's AI allowance. It resets at midnight UTC, or you can upgrade your plan.",
      );
    }
  }
}
