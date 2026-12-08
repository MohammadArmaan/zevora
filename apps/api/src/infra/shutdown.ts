import type { Logger } from './logger.js';

type Step = { name: string; run: () => Promise<void> | void };

/**
 * Ordered graceful shutdown for SIGTERM (Render deploys, k8s pod termination) and SIGINT.
 * Steps run sequentially in registration order; a hard timeout guarantees exit.
 */
export function createShutdown(logger: Logger, timeoutMs: number) {
  const steps: Step[] = [];
  let started = false;
  const log = logger.child({ component: 'shutdown' });

  async function shutdown(signal: string): Promise<void> {
    if (started) return;
    started = true;
    log.info({ signal }, 'shutting down');

    const force = setTimeout(() => {
      log.error({ timeoutMs }, 'graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, timeoutMs);
    force.unref();

    let failed = false;
    for (const step of steps) {
      try {
        await step.run();
        log.info({ step: step.name }, 'shutdown step complete');
      } catch (error) {
        failed = true;
        log.error({ step: step.name, err: error }, 'shutdown step failed');
      }
    }
    clearTimeout(force);
    process.exit(failed ? 1 : 0);
  }

  return {
    register(name: string, run: Step['run']) {
      steps.push({ name, run });
    },
    listen() {
      for (const signal of ['SIGTERM', 'SIGINT'] as const) {
        process.once(signal, () => void shutdown(signal));
      }
    },
  };
}
