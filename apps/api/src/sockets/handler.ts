import type { AckCallback } from '@zevora/contracts';
import type { ZodType } from 'zod';
import { AppError } from '../lib/app-error.js';
import type { Logger } from '../infra/logger.js';

const RETRYABLE = new Set(['RATE_LIMITED', 'SERVICE_UNAVAILABLE', 'INTERNAL_ERROR']);

/**
 * Wraps a socket handler so that every event: validates its payload with Zod, runs the
 * business logic, and ALWAYS answers the ack, with data or a typed error. Handlers
 * never trust identity in the payload; they receive the authenticated user from the closure.
 */
export function defineHandler<T, R>(
  schema: ZodType<T>,
  logger: Logger,
  run: (payload: T) => Promise<R>,
): (raw: unknown, ack?: unknown) => Promise<void> {
  return async (raw, ack) => {
    const reply = typeof ack === 'function' ? (ack as AckCallback<R>) : undefined;
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      reply?.({
        ok: false,
        error: { code: 'VALIDATION_FAILED', message: 'Invalid request', retryable: false },
      });
      return;
    }
    try {
      // Run first, reply after: `reply?.(await run())` would skip the work entirely for
      // fire-and-forget events that send no ack callback.
      const data = await run(parsed.data);
      reply?.({ ok: true, data });
    } catch (error) {
      if (error instanceof AppError) {
        reply?.({
          ok: false,
          error: { code: error.code, message: error.message, retryable: RETRYABLE.has(error.code) },
        });
        return;
      }
      logger.error({ err: error }, 'socket handler failed');
      reply?.({
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: 'Something went wrong', retryable: true },
      });
    }
  };
}
