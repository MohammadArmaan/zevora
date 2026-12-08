import { describe, expect, it } from 'vitest';
import { apiErrorBodySchema } from './errors';

describe('apiErrorBodySchema', () => {
  it('accepts a known error code', () => {
    const parsed = apiErrorBodySchema.safeParse({
      error: { code: 'NOT_FOUND', message: 'Missing', requestId: 'abc' },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects unknown error codes', () => {
    const parsed = apiErrorBodySchema.safeParse({ error: { code: 'WHATEVER', message: 'x' } });
    expect(parsed.success).toBe(false);
  });
});
