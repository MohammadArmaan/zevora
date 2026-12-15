import { pushKeySchema } from '@zevora/contracts';
import { api } from '@/lib/api/client';

const supported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;

const decodeKey = (value: string) => {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

/**
 * Registers this browser for alerts that arrive while Zevora is closed. Safe to call again:
 * it re-uses the existing subscription. Does nothing where push isn't available.
 */
export async function enablePush(): Promise<void> {
  if (!supported()) {
    throw new Error(
      'This device cannot get background alerts. On an iPhone, add Zevora to the Home Screen first.',
    );
  }
  if (Notification.permission !== 'granted') return;
  const { publicKey } = await api('/push/key', { schema: pushKeySchema });
  if (!publicKey) throw new Error('Background alerts are not set up on the server yet.');
  await navigator.serviceWorker.register('/sw.js');
  const registration = await navigator.serviceWorker.ready;
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeKey(publicKey),
    }));
  await api('/push/subscription', { method: 'PUT', body: subscription.toJSON() });
}

export async function disablePush(): Promise<void> {
  if (!supported()) return;
  const registration = await navigator.serviceWorker.getRegistration('/sw.js');
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  await api('/push/subscription', {
    method: 'DELETE',
    body: { endpoint: subscription.endpoint },
  });
  await subscription.unsubscribe();
}
