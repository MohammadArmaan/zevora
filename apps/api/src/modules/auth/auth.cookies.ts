import type { Response } from 'express';

export const REFRESH_COOKIE = 'zv_rt';
export const OAUTH_STATE_COOKIE = 'zv_oauth_state';
const REFRESH_PATH = '/api/v1/auth';

/**
 * Host-only cookie on whatever origin the browser used: the web app's own domain when
 * requests come through the Next.js proxy, so it is first-party (docs/SECURITY.md §2).
 */
export function setRefreshCookie(
  res: Response,
  token: string,
  expires: Date,
  secure: boolean,
): void {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: REFRESH_PATH,
    expires,
  });
}

export function clearRefreshCookie(res: Response, secure: boolean): void {
  res.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure, sameSite: 'lax', path: REFRESH_PATH });
}

export function setOAuthStateCookie(res: Response, state: string, secure: boolean): void {
  // Lax is required: the callback is a top-level GET navigation coming back from Google.
  res.cookie(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: `${REFRESH_PATH}/google`,
    maxAge: 600_000,
  });
}

export function clearOAuthStateCookie(res: Response, secure: boolean): void {
  res.clearCookie(OAUTH_STATE_COOKIE, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: `${REFRESH_PATH}/google`,
  });
}
