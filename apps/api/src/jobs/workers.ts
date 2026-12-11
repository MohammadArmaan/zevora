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
    const worker = new Worker(name, entry.processor, {
      connection: options.connection,
      prefix: options.prefix,
      concurrency: entry.concurrency ?? 4,
      // Upstash bills per command: idle workers should not poll aggressively.
      drainDelay: 30,
      stalledInterval: 60_000,
    });
    worker.on('failed', (job, error) =>
      log.warn({ queue: name, jobId: job?.id, err: error }, 'job failed'),
    );
    worker.on('error', (error) => log.error({ queue: name, err: error }, 'worker error'));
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
