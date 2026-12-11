/**
 * Standalone BullMQ worker process (Render background worker / k8s Deployment).
 * Uses the same image as the API with a different command: `node dist/worker.js`.
 */
import { createContainer } from './container.js';
import { createRedis } from './infra/redis.js';
import { createShutdown } from './infra/shutdown.js';
import { startWorkers } from './jobs/workers.js';
import { queuePrefix } from './modules/mail/email-queue.js';

const container = await createContainer();
const { env, logger } = container;
const shutdown = createShutdown(logger, env.SHUTDOWN_TIMEOUT_MS);

const queueConnection = createRedis(env.REDIS_URL, 'queue', logger);
const workers = startWorkers({
  connection: queueConnection,
  logger,
  registry: container.processors,
  prefix: queuePrefix(env.FRONTEND_URL),
});

shutdown.register('close-workers', async () => {
  await workers.close();
  await queueConnection.quit();
});
shutdown.register('dispose-container', container.dispose);
shutdown.listen();

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'unhandled promise rejection');
});
