import { authTokenResponseSchema, CSRF_HEADER } from '@zevora/contracts';
import { useAuthStore } from '@/stores/auth-store';

const CHANNEL = 'zevora-auth';
let inFlight: Promise<string | null> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestRefresh(): Promise<{ token: string; expiresIn: number } | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch('/api/v1/auth/refresh', {
      method: 'POST',
      headers: { [CSRF_HEADER]: '1' },
      credentials: 'same-origin',
    });
    if (res.ok) {
      const body = authTokenResponseSchema.parse(await res.json());
      return { token: body.accessToken, expiresIn: body.expiresIn };
    }
    // 409 = another tab rotated the cookie a moment ago; the browser now holds the new one.
    if (res.status === 409) {
      await sleep(400 * (attempt + 1));
      continue;
    }
    return null;
  }
  return null;
}

function scheduleRefresh(expiresInSeconds: number) {
  clearTimeout(refreshTimer);
  const delay = Math.max(10, expiresInSeconds - 60) * 1000;
  refreshTimer = setTimeout(() => void refreshSession(), delay);
}

/**
 * Obtains a fresh access token using the httpOnly refresh cookie.
 * - Single-flight within a tab.
 * - Serialized across tabs with the Web Locks API, so two tabs never present the same
 *   refresh token at once (which the server would treat as possible token theft).
 */
export function refreshSession(): Promise<string | null> {
  inFlight ??= (async () => {
    try {
      const run = () => requestRefresh();
      const result =
        typeof navigator !== 'undefined' && 'locks' in navigator
          ? await navigator.locks.request('zevora-refresh', run)
          : await run();
      if (result) {
        useAuthStore.getState().setSession(result.token);
        scheduleRefresh(result.expiresIn);
        return result.token;
      }
      useAuthStore.getState().clearSession();
      return null;
    } catch {
      useAuthStore.getState().clearSession();
      return null;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export function acceptLogin(accessToken: string, expiresIn: number) {
  useAuthStore.getState().setSession(accessToken);
  scheduleRefresh(expiresIn);
}

/** Ends the session locally and tells other tabs to do the same. */
export function endSessionLocally(broadcast = true) {
  clearTimeout(refreshTimer);
  useAuthStore.getState().clearSession();
  if (broadcast && typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage('logout');
    channel.close();
  }
}

export function listenForCrossTabLogout(onLogout: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event) => {
    if (event.data === 'logout') {
      endSessionLocally(false);
      onLogout();
    }
  };
  return () => channel.close();
}
