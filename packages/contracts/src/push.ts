import { z } from 'zod';

export const pushKeySchema = z.object({
  /** The server's VAPID public key; null when notifications are not configured. */
  publicKey: z.string().nullable(),
});

/** What the browser's `PushSubscription.toJSON()` gives us. */
export const pushSubscriptionSchema = z.object({
  endpoint: z.url().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;
