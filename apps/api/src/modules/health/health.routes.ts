import { Router } from 'express';
import type { HealthService } from './health.service.js';

/**
 * Mounted at /health (outside /api/v1, unauthenticated).
 *  - /health/live:  process is up. Used by liveness probes and keep-alive pings; never touches dependencies.
 *  - /health/ready: database + Redis reachable. Used by Render's health check and k8s readiness.
 */
export function healthRouter(health: HealthService): Router {
  const router = Router();

  router.get('/live', (_req, res) => {
    res.set('Cache-Control', 'no-store').json(health.live());
  });

  router.get('/ready', async (_req, res) => {
    const result = await health.ready();
    res
      .status(result.status === 'ready' ? 200 : 503)
      .set('Cache-Control', 'no-store')
      .json(result);
  });

  return router;
}
