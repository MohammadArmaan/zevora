import type { ErrorCode } from '../errors';

/** Every client→server socket mutation resolves its ack with this shape. */
export type Ack<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string; retryable: boolean } };

export type AckCallback<T> = (response: Ack<T>) => void;
