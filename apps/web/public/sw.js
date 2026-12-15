// Shows push notifications. Nothing is cached: this worker only handles alerts.
self.addEventListener('install', () => self.skipWaiting());

const ICON = '/icons/icon-192.png';
// Long buzz, pause, repeat: reads as a ringing phone on Android (iPhones ignore it).
const RING_VIBRATION = [700, 300, 700, 300, 700, 300, 700];

/** Someone is looking at the app right now, which already rings or shows the call itself. */
async function appIsVisible() {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return windows.some((w) => w.visibilityState === 'visible' && w.focused);
}

/** An incoming call: loud, stays until acted on, and re-alerts every time the server nudges. */
async function showCall(data) {
  if (data.expiresAt && Date.now() > data.expiresAt) return;
  if (await appIsVisible()) return;
  await self.registration.showNotification(data.title, {
    body: data.body,
    tag: `call-${data.callId}`,
    // Same tag every nudge, so it is one notification that buzzes again, not a pile.
    renotify: true,
    requireInteraction: true,
    vibrate: RING_VIBRATION,
    icon: ICON,
    badge: ICON,
    data: { path: `/app/c/${data.conversationId}`, callId: data.callId },
  });
}

/** The call is over: clear the ringing alert, or leave a "missed call" behind. */
async function endCall(data) {
  const ringing = await self.registration.getNotifications({ tag: `call-${data.callId}` });
  for (const n of ringing) n.close();
  if (data.reason === 'MISSED' || data.reason === 'CANCELLED') {
    await self.registration.showNotification(
      data.kind === 'VIDEO' ? 'Missed video call' : 'Missed call',
      {
        body: data.title ? `from ${data.title}` : undefined,
        tag: `missed-${data.callId}`,
        icon: ICON,
        badge: ICON,
        data: { path: `/app/c/${data.conversationId}` },
      },
    );
    return;
  }
  if (await appIsVisible()) return;
  // Browsers want every push to show something, so show a silent note and remove it at once.
  await self.registration.showNotification('Call ended', {
    tag: `call-${data.callId}`,
    silent: true,
    icon: ICON,
    data: { path: `/app/c/${data.conversationId}` },
  });
  for (const n of await self.registration.getNotifications({ tag: `call-${data.callId}` })) {
    n.close();
  }
}

self.addEventListener('push', (event) => {
  const data = event.data?.json();
  if (!data) return;
  if (data.type === 'call') return event.waitUntil(showCall(data));
  if (data.type === 'call-end') return event.waitUntil(endCall(data));
  const path = `/app/c/${data.conversationId}`;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Already reading this chat: nothing to announce.
      if (windows.some((w) => w.focused && new URL(w.url).pathname === path)) return;
      await self.registration.showNotification(data.title, {
        body: data.body,
        // Same tag as the in-page alert, so one chat never stacks two.
        tag: data.conversationId,
        icon: '/icons/icon-192.png',
        data: { path },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = event.notification.data?.path ?? '/app';
  event.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (!open) return self.clients.openWindow(path);
      await open.focus();
      return open.navigate(path).catch(() => self.clients.openWindow(path));
    })(),
  );
});
