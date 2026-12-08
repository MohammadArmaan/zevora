import { Queue, type Processor } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Mailer, MailMessage } from '../../infra/mailer.js';

/** Port used by services: "deliver this email eventually". */
export interface EmailQueue {
  enqueue(message: MailMessage): Promise<void>;
}

/** Production: durable BullMQ queue with retries, processed by the worker. */
export class BullEmailQueue implements EmailQueue {
  private readonly queue: Queue<MailMessage>;

  constructor(connection: Redis) {
    this.queue = new Queue<MailMessage>('email', {
      connection,
      prefix: 'zv',
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: { age: 24 * 3600, count: 1000 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    });
  }

  async enqueue(message: MailMessage): Promise<void> {
    await this.queue.add('send', message);
  }

  close(): Promise<void> {
    return this.queue.close();
  }
}

/** Sends immediately (tests and scripts). */
export class InlineEmailQueue implements EmailQueue {
  constructor(private readonly mailer: Mailer) {}
  enqueue(message: MailMessage): Promise<void> {
    return this.mailer.send(message);
  }
}

export function emailProcessor(mailer: Mailer): Processor<MailMessage> {
  return async (job) => {
    await mailer.send(job.data);
  };
}
