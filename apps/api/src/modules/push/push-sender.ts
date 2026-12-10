import { sendNotification } from 'web-push';

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushSender {
  readonly publicKey: string;
  /** Resolves 'gone' when the browser has dropped the subscription for good. */
  send(target: PushTarget, payload: string): Promise<'sent' | 'gone'>;
}

const DAY_SECONDS = 24 * 3600;

export class WebPushSender implements PushSender {
  constructor(
    readonly publicKey: string,
    private readonly privateKey: string,
    private readonly subject: string,
  ) {}

  async send({ endpoint, p256dh, auth }: PushTarget, payload: string): Promise<'sent' | 'gone'> {
    try {
      await sendNotification({ endpoint, keys: { p256dh, auth } }, payload, {
        TTL: DAY_SECONDS,
        timeout: 10_000,
        vapidDetails: {
          subject: this.subject,
          publicKey: this.publicKey,
          privateKey: this.privateKey,
        },
      });
      return 'sent';
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) return 'gone';
      throw error;
    }
  }
}
