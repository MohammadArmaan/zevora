'use client';

import { healthLiveSchema, type HealthLive } from '@zevora/contracts';
import { useEffect, useState } from 'react';

type Status = { state: 'checking' } | { state: 'up'; health: HealthLive } | { state: 'down' };

/** Shows whether the backend is reachable through the /api proxy (useful on preview deploys). */
export function BackendStatus() {
  const [status, setStatus] = useState<Status>({ state: 'checking' });

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/health/live', { signal: controller.signal, cache: 'no-store' })
      .then(async (res) => {
        const parsed = healthLiveSchema.safeParse(await res.json());
        setStatus(
          res.ok && parsed.success ? { state: 'up', health: parsed.data } : { state: 'down' },
        );
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Backend health check failed', error);
          setStatus({ state: 'down' });
        }
      });
    return () => controller.abort();
  }, []);

  const dot =
    status.state === 'up'
      ? 'bg-emerald-500'
      : status.state === 'down'
        ? 'bg-red-500'
        : 'bg-amber-400 animate-pulse';
  const label =
    status.state === 'up'
      ? `Backend online · v${status.health.version}`
      : status.state === 'down'
        ? 'Backend unreachable'
        : 'Checking backend…';

  return (
    <p
      role="status"
      className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs text-muted-foreground"
    >
      <span aria-hidden className={`size-2 rounded-full ${dot}`} />
      {label}
    </p>
  );
}
