import { Queue, type Processor } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Mailer, MailMessage } from '../../infra/mailer.js';

/** Work that is decided later, when the job runs (so it always sees current state). */
export type MailJob = { kind: 'digest' | 'feedback'; userId: string };

/** Port used by services: "deliver this email eventually", or "do this mail task later". */
export interface EmailQueue {
  enqueue(message: MailMessage): Promise<void>;
  /** Runs `job` after `delayMs`. `jobId` must be unique per scheduling. */
  schedule(job: MailJob, delayMs: number, jobId: string): Promise<void>;
  /** Runs a scheduled job now instead of waiting. No-op if it already ran. */
  promote(jobId: string): Promise<void>;
  /** Drops a scheduled job. No-op if it already ran. */
  cancel(jobId: string): Promise<void>;
}

/** What a worker does for each kind of job. */
export interface MailJobHandlers {
  digest(userId: string): Promise<void>;
  feedback(userId: string): Promise<void>;
}

/**
 * Queue namespace for this deployment. Some jobs are only turned into an email when they run,
 * using the worker's own FRONTEND_URL, so a laptop sharing the live Redis must not take the
 * live site's jobs (it would mail people `localhost` links), nor the other way round.
 */
export function queuePrefix(frontendUrl: string): string {
  const host = new URL(frontendUrl).hostname;
  return host === 'localhost' || host === '127.0.0.1' ? 'zv-local' : 'zv';
}

/** Production: durable BullMQ queue with retries, processed by the worker. */
export class BullEmailQueue implements EmailQueue {
  private readonly queue: Queue<MailMessage | { userId: string }>;

  constructor(connection: Redis, prefix: string) {
    this.queue = new Queue('email', {
      connection,
      prefix,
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

  async schedule(job: MailJob, delayMs: number, jobId: string): Promise<void> {
    await this.queue.add(job.kind, { userId: job.userId }, { delay: delayMs, jobId });
  }

  async promote(jobId: string): Promise<void> {
    const job = await this.queue.getJob(jobId);
    await job?.promote().catch(() => undefined);
  }

  async cancel(jobId: string): Promise<void> {
    await this.queue.remove(jobId);
  }

  close(): Promise<void> {
    return this.queue.close();
  }
}

/** Sends immediately and records scheduled work for inspection (tests and scripts). */
export class InlineEmailQueue implements EmailQueue {
  readonly scheduled: Array<{ job: MailJob; delayMs: number; jobId: string }> = [];
  readonly promoted: string[] = [];
  readonly cancelled: string[] = [];

  constructor(private readonly mailer: Mailer) {}

  enqueue(message: MailMessage): Promise<void> {
    return this.mailer.send(message);
  }

  schedule(job: MailJob, delayMs: number, jobId: string): Promise<void> {
    // Same rule BullMQ enforces, so tests catch what production would reject.
    if (jobId.includes(':')) return Promise.reject(new Error('Custom Id cannot contain :'));
    this.scheduled.push({ job, delayMs, jobId });
    return Promise.resolve();
  }

  promote(jobId: string): Promise<void> {
    this.promoted.push(jobId);
    return Promise.resolve();
  }

  cancel(jobId: string): Promise<void> {
    this.cancelled.push(jobId);
    return Promise.resolve();
  }
}

export function emailProcessor(mailer: Mailer, handlers: MailJobHandlers): Processor {
  return async (job) => {
    if (job.name === 'digest') return handlers.digest((job.data as { userId: string }).userId);
    if (job.name === 'feedback') return handlers.feedback((job.data as { userId: string }).userId);
    await mailer.send(job.data as MailMessage);
  };
}
