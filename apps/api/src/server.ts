import { createServer } from 'node:http';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import { startKeepAlive } from './infra/keep-alive.js';
import { createRedis } from './infra/redis.js';
import { createShutdown } from './infra/shutdown.js';
import { startWorkers } from './jobs/workers.js';
import { queuePrefix } from './modules/mail/email-queue.js';
import { attachGateway } from './sockets/gateway.js';

const container = await createContainer();
const { env, logger, health } = container;
const shutdown = createShutdown(logger, env.SHUTDOWN_TIMEOUT_MS);

const app = createApp(container);
const server = createServer(app);

// Must exceed the idle timeout of the proxy in front of us (Render / ingress) to avoid 502s.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const gateway = attachGateway(server, container);

server.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'api listening');
});

const stopKeepAlive = env.KEEPALIVE_URL
  ? startKeepAlive({ url: env.KEEPALIVE_URL, intervalMs: env.KEEPALIVE_INTERVAL_MS, logger })
  : () => undefined;

// Free tier: no separate worker service, so run job processors in this process.
const queueConnection = env.RUN_WORKER_IN_PROCESS
  ? createRedis(env.REDIS_URL, 'queue', logger)
  : undefined;
const workers = queueConnection
  ? startWorkers({
      connection: queueConnection,
      logger,
      registry: container.processors,
      prefix: queuePrefix(env.FRONTEND_URL),
    })
  : undefined;

// Holds that ran out give their stock back; buyers who paid and left are found here too.
const sweeper = setInterval(() => void container.orders.sweep(), 60_000);
shutdown.register('stop-order-sweeper', () => clearInterval(sweeper));
// Disappearing chats: messages whose time is up are wiped for everyone.
const expirer = setInterval(
  () => void container.messages.expireDue().catch(() => undefined),
  30_000,
);
shutdown.register('stop-message-expirer', () => clearInterval(expirer));
shutdown.register('mark-not-ready', () => health.markShuttingDown());
shutdown.register('stop-keep-alive', stopKeepAlive);
// Closing Socket.IO also closes the HTTP server; clients reconnect to a healthy instance
// and recover missed messages through /sync.
shutdown.register('close-http-and-sockets', gateway.close);
shutdown.register('close-workers', async () => {
  await workers?.close();
  await queueConnection?.quit();
});
shutdown.register('dispose-container', container.dispose);
shutdown.listen();

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'unhandled promise rejection');
});
