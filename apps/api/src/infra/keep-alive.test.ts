import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startKeepAlive } from './keep-alive.js';

describe('startKeepAlive', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('pings the URL on every interval until stopped', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const stop = startKeepAlive({
      url: 'https://api.example.com/health/live',
      intervalMs: 240_000,
      logger: pino({ level: 'silent' }),
    });

    await vi.advanceTimersByTimeAsync(240_000 * 3);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.com/health/live',
      expect.any(Object),
    );

    stop();
    await vi.advanceTimersByTimeAsync(240_000 * 2);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('survives network failures', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    vi.stubGlobal('fetch', fetchMock);

    const stop = startKeepAlive({
      url: 'https://x.test/health/live',
      intervalMs: 60_000,
      logger: pino({ level: 'silent' }),
    });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    stop();
  });
});
