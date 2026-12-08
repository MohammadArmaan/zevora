import type { z } from 'zod';

/** Parses untrusted input; a ZodError becomes a 400 VALIDATION_FAILED in the error handler. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  return schema.parse(input);
}
