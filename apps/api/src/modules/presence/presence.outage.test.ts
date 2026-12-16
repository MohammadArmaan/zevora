import type { PrismaClient } from '@zevora/db';
import type { Redis } from 'ioredis';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { PresenceService } from './presence.service.js';

describe('presence while Redis refuses commands', () => {
  it('reports nothing changed instead of failing the connection', async () => {
    const refuse = () => Promise.reject(new Error('ERR max requests limit exceeded'));
    const redis = { eval: refuse, set: refuse } as unknown as Redis;
    const presence = new PresenceService(redis, {} as PrismaClient, pino({ level: 'silent' }));
    const unchanged = { userId: 'u', before: 'offline', after: 'offline' };
    await expect(presence.set('u', 's', 'online')).resolves.toEqual(unchanged);
    await expect(presence.remove('u', 's')).resolves.toEqual(unchanged);
  });
});
