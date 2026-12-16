import { Worker, type Processor } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from '../infra/logger.js';

/** Queue names from docs/ARCHITECTURE.md §9. Processors are registered as modules land. */
export const QUEUE_NAMES = [
  'media',
  'ai',
  'embeddings',
  'events',
  'reminders',
  'push',
  'email',
  'billing',
  'retention',
] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

export type ProcessorRegistry = Partial<
  Record<QueueName, { processor: Processor; concurrency?: number }>
>;

export interface RunningWorkers {
  count: number;
  close: () => Promise<void>;
}

/**
 * Longest an idle worker waits before asking Redis again. A new job still wakes it at once, and
 * a scheduled one runs on time. Upstash bills per command, and left alone BullMQ asks every
 * 10 seconds for as long as anything is scheduled.
 */
const IDLE_WAIT_SECONDS = 5 * 60;
const ERROR_LOG_GAP_MS = 60_000;

class QuietWorker extends Worker {
  override get maximumBlockTimeout(): number {
    return IDLE_WAIT_SECONDS;
  }
}

export function startWorkers(options: {
  connection: Redis;
  logger: Logger;
  registry: ProcessorRegistry;
  prefix: string;
}): RunningWorkers {
  const { registry } = options;
  const log = options.logger.child({ component: 'workers' });
  const workers: Worker[] = [];

  for (const name of QUEUE_NAMES) {
    const entry = registry[name];
    if (!entry) continue;
    const worker = new QuietWorker(name, entry.processor, {
      connection: options.connection,
      prefix: options.prefix,
      concurrency: entry.concurrency ?? 4,
      drainDelay: IDLE_WAIT_SECONDS,
      stalledInterval: 5 * 60_000,
    });
    worker.on('failed', (job, error) =>
      log.warn({ queue: name, jobId: job?.id, err: error }, 'job failed'),
    );
    // When Redis refuses commands the worker keeps retrying: say so once a minute, not each time.
    let loggedAt = 0;
    worker.on('error', (error) => {
      if (Date.now() - loggedAt < ERROR_LOG_GAP_MS) return;
      loggedAt = Date.now();
      log.error({ queue: name, reason: error.message }, 'worker error');
    });
    workers.push(worker);
  }

  log.info({ queues: workers.map((w) => w.name) }, `started ${workers.length} worker(s)`);

  return {
    count: workers.length,
    close: async () => {
      await Promise.all(workers.map((worker) => worker.close()));
    },
  };
}
