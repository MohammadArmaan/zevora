import type { HealthLive, HealthReady } from '@zevora/contracts';

export interface DependencyCheck {
  name: string;
  /** Resolves when the dependency is reachable; rejects otherwise. */
  check: () => Promise<unknown>;
}

const CHECK_TIMEOUT_MS = 3_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export class HealthService {
  private shuttingDown = false;

  constructor(
    private readonly checks: DependencyCheck[],
    private readonly version: string,
  ) {}

  /** Called on SIGTERM so load balancers / k8s stop routing new traffic here. */
  markShuttingDown(): void {
    this.shuttingDown = true;
  }

  live(): HealthLive {
    return { status: 'ok', uptimeSeconds: Math.round(process.uptime()), version: this.version };
  }

  async ready(): Promise<HealthReady> {
    type CheckResult = HealthReady['checks'][string];
    const results = await Promise.all(
      this.checks.map(async ({ check }): Promise<CheckResult> => {
        const started = performance.now();
        try {
          await withTimeout(check(), CHECK_TIMEOUT_MS);
          return { status: 'up', latencyMs: Math.round(performance.now() - started) };
        } catch (error) {
          return {
            status: 'down',
            error: error instanceof Error ? error.message : 'unknown error',
          };
        }
      }),
    );
    const checks: HealthReady['checks'] = {};
    this.checks.forEach(({ name }, index) => {
      checks[name] = results[index]!;
    });
    if (this.shuttingDown) {
      checks.process = { status: 'down', error: 'shutting down' };
    }
    const allUp = Object.values(checks).every((result) => result.status === 'up');
    return { status: allUp ? 'ready' : 'not_ready', checks };
  }
}
