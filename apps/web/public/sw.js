// Shows push notifications. Nothing is cached: this worker only handles alerts.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('push', (event) => {
  const data = event.data?.json();
  if (!data) return;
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
