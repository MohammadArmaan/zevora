import { apiErrorBodySchema, CSRF_HEADER } from '@zevora/contracts';
import type { z } from 'zod';
import { refreshSession } from '@/lib/auth/session';
import { useAuthStore } from '@/stores/auth-store';
import { ApiError } from './errors';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

interface RequestOptions<T extends z.ZodType> {
  method?: Method;
  body?: unknown;
  /** Validates the response; omit for 204 responses. */
  schema?: T;
  /** Send the access token (default true). */
  auth?: boolean;
  csrf?: boolean;
  signal?: AbortSignal;
  /** Return the response body as a file instead of parsing JSON. */
  blob?: boolean;
}

async function toApiError(res: Response): Promise<ApiError> {
  const parsed = apiErrorBodySchema.safeParse(await res.json().catch(() => null));
  if (parsed.success) {
    const { code, message, details } = parsed.data.error;
    return new ApiError(res.status, code, message, details);
  }
  return new ApiError(res.status, 'INTERNAL_ERROR', `Request failed (${res.status})`);
}

/**
 * Typed fetch to the backend via this app's /api/v1 proxy.
 * On an expired/invalid access token it refreshes once and retries.
 */
export async function api<T extends z.ZodType = z.ZodUnknown>(
  path: string,
  options: RequestOptions<T> = {},
): Promise<z.infer<T>> {
  const { method = 'GET', body, schema, auth = true, csrf = false, signal, blob } = options;

  const send = (token: string | null) => {
    const headers = new Headers();
    if (auth && token) headers.set('Authorization', `Bearer ${token}`);
    if (csrf) headers.set(CSRF_HEADER, '1');
    let payload: BodyInit | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers.set('Content-Type', 'application/json');
      payload = JSON.stringify(body);
    }
    return fetch(`/api/v1${path}`, {
      method,
      headers,
      body: payload,
      credentials: 'same-origin',
      signal,
    });
  };

  let res: Response;
  try {
    res = await send(useAuthStore.getState().accessToken);
    if (auth && res.status === 401) {
      const fresh = await refreshSession();
      if (fresh) res = await send(fresh);
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach Zevora. Check your connection.');
  }

  if (!res.ok) throw await toApiError(res);
  if (blob) return (await res.blob()) as z.infer<T>;
  if (res.status === 204 || !schema) return undefined as z.infer<T>;
  return schema.parse(await res.json());
}

/** An authenticated download, e.g. a meme template we need to draw on. */
export const apiBlob = (path: string) => api(path, { blob: true }) as Promise<Blob>;
