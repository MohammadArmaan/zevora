import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AppError } from '../lib/app-error.js';
import { defineHandler } from './handler.js';

const logger = pino({ level: 'silent' });
const schema = z.object({ n: z.number() });

describe('defineHandler', () => {
  it('runs the handler even when the client sent no ack (fire-and-forget events)', async () => {
    const run = vi.fn(() => Promise.resolve('done'));
    await defineHandler(schema, logger, run)({ n: 1 });
    expect(run).toHaveBeenCalledWith({ n: 1 });
  });

  it('acks data on success', async () => {
    const ack = vi.fn();
    await defineHandler(schema, logger, ({ n }) => Promise.resolve(n * 2))({ n: 2 }, ack);
    expect(ack).toHaveBeenCalledWith({ ok: true, data: 4 });
  });

  it('acks VALIDATION_FAILED without running the handler on bad input', async () => {
    const run = vi.fn();
    const ack = vi.fn();
    await defineHandler(schema, logger, run)({ n: 'x' }, ack);
    expect(run).not.toHaveBeenCalled();
    expect(ack).toHaveBeenCalledWith({
      ok: false,
      error: { code: 'VALIDATION_FAILED', message: 'Invalid request', retryable: false },
    });
  });

  it('maps AppError to a typed ack and hides unexpected errors', async () => {
    const ack = vi.fn();
    await defineHandler(schema, logger, () => Promise.reject(new AppError('NOT_FOUND', 'nope')))(
      { n: 1 },
      ack,
    );
    expect(ack).toHaveBeenLastCalledWith({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'nope', retryable: false },
    });
    await defineHandler(schema, logger, () => Promise.reject(new Error('db password is hunter2')))(
      { n: 1 },
      ack,
    );
    expect(ack).toHaveBeenLastCalledWith({
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong', retryable: true },
    });
  });

  it('never throws, even when the handler fails and nobody is waiting for an ack', async () => {
    await expect(
      defineHandler(schema, logger, () => Promise.reject(new Error('boom')))({ n: 1 }),
    ).resolves.toBeUndefined();
  });
});
