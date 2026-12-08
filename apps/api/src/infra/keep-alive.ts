import type { Logger } from './logger.js';

/**
 * Periodically requests this service's own public health URL.
 *
 * Render's free tier sleeps a web service after ~15 minutes without inbound traffic.
 * Requests that go out through the public URL come back in through Render's proxy and
 * count as traffic, which keeps a running instance awake. It cannot wake an instance that
 * is already asleep. The GitHub Actions `keep-alive` workflow covers that case.
 */
export function startKeepAlive(options: {
  url: string;
  intervalMs: number;
  logger: Logger;
}): () => void {
  const log = options.logger.child({ component: 'keep-alive' });

  const ping = async () => {
    const started = Date.now();
    try {
      const response = await fetch(options.url, {
        signal: AbortSignal.timeout(10_000),
        headers: { 'user-agent': 'zevora-keepalive' },
      });
      log.debug({ status: response.status, ms: Date.now() - started }, 'keep-alive ping');
      if (!response.ok) log.warn({ status: response.status }, 'keep-alive ping returned non-2xx');
    } catch (error) {
      log.warn({ err: error }, 'keep-alive ping failed');
    }
  };

  const timer = setInterval(() => void ping(), options.intervalMs);
  timer.unref();
  log.info({ url: options.url, intervalMs: options.intervalMs }, 'keep-alive started');
  return () => clearInterval(timer);
}
