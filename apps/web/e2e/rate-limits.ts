import { connect } from 'node:net';
import { e2eEnv } from '../playwright.config';

const CLEAR_LUA =
  "for _, k in ipairs(redis.call('keys', 'rl:*')) do redis.call('del', k) end return 1";

/**
 * Every e2e user comes from the same IP, so per-IP limits (e.g. 5 registrations an hour)
 * would trip long before real traffic could. Clears only the `rl:*` counters in the e2e
 * Redis db; sessions and presence are left alone. Limits themselves stay covered by API tests.
 */
export function clearRateLimits(): Promise<void> {
  const { hostname, port, pathname } = new URL(e2eEnv.REDIS_URL);
  const db = pathname.slice(1) || '0';
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port || 6379), hostname, () => {
      socket.write(`SELECT ${db}\r\nEVAL "${CLEAR_LUA}" 0\r\n`);
    });
    let reply = '';
    socket.on('data', (chunk) => {
      reply += chunk.toString();
      if (reply.split('\r\n').filter(Boolean).length >= 2) {
        socket.end();
        if (reply.includes('-ERR')) reject(new Error(`Redis clear failed: ${reply}`));
        else resolve();
      }
    });
    socket.on('error', reject);
  });
}
