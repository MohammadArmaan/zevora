import { authTokenResponseSchema, CSRF_HEADER } from '@zevora/contracts';
import { clearAllDrafts } from '@/features/chat/drafts';
import { queryPersister } from '@/lib/query-persist';
import { useAuthStore } from '@/stores/auth-store';

const CHANNEL = 'zevora-auth';
let inFlight: Promise<string | null> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type RefreshResult =
  | { kind: 'ok'; token: string; expiresIn: number }
  /** The server said this session is over (401). The only case that may sign the user out. */
  | { kind: 'invalid' }
  /** Network drop, API restarting, 5xx or rate limit: the session may well still be valid. */
  | { kind: 'transient' };

async function requestRefresh(): Promise<RefreshResult> {
  for (let attempt = 0; attempt < 3; attempt++) {
    let res: Response;
    try {
      res = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { [CSRF_HEADER]: '1' },
        credentials: 'same-origin',
      });
    } catch {
      return { kind: 'transient' };
    }
    if (res.ok) {
      const body = authTokenResponseSchema.parse(await res.json());
      return { kind: 'ok', token: body.accessToken, expiresIn: body.expiresIn };
    }
    // 409 = another tab rotated the cookie a moment ago; the browser now holds the new one.
    if (res.status === 409) {
      await sleep(400 * (attempt + 1));
      continue;
    }
    return res.status === 401 || res.status === 403 ? { kind: 'invalid' } : { kind: 'transient' };
  }
  return { kind: 'transient' };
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
      if (result.kind === 'ok') {
        useAuthStore.getState().setSession(result.token);
        scheduleRefresh(result.expiresIn);
        return result.token;
      }
      if (result.kind === 'invalid') {
        void queryPersister.removeClient();
        clearAllDrafts();
        useAuthStore.getState().clearSession();
        return null;
      }
      // Transient trouble must not log anyone out: keep the session and try again shortly.
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void refreshSession(), 8000);
      return null;
    } catch {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void refreshSession(), 8000);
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
  // Nothing of this account may outlive it on a shared device.
  void queryPersister.removeClient();
  clearAllDrafts();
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
