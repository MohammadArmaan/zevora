import { execFileSync } from 'node:child_process';
import { connect } from 'node:net';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { e2eEnv } from '../playwright.config';

/** Empties the e2e Redis database (rate-limit counters, sessions) with a raw RESP call. */
function flushRedis(url: string): Promise<void> {
  const { hostname, port, pathname } = new URL(url);
  const db = pathname.slice(1) || '0';
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port || 6379), hostname, () => {
      socket.write(`SELECT ${db}\r\nFLUSHDB\r\n`);
    });
    let reply = '';
    socket.on('data', (chunk) => {
      reply += chunk.toString();
      if (reply.split('\r\n').filter(Boolean).length >= 2) {
        socket.end();
        if (reply.includes('-ERR')) reject(new Error(`Redis flush failed: ${reply}`));
        else resolve();
      }
    });
    socket.on('error', reject);
  });
}

/** Fresh schema, empty tables, empty Redis db and empty inbox before the run. */
export default async function globalSetup() {
  execFileSync('pnpm', ['-s', 'prisma', 'migrate', 'deploy'], {
    cwd: resolve(import.meta.dirname, '../../../packages/db'),
    env: { ...process.env, DIRECT_DATABASE_URL: e2eEnv.DIRECT_DATABASE_URL },
    stdio: 'inherit',
  });
  const db = new Client({ connectionString: e2eEnv.DATABASE_URL });
  await db.connect();
  await db.query(
    'TRUNCATE users, user_profiles, oauth_accounts, devices, auth_sessions, verification_tokens, audit_logs, media_assets CASCADE',
  );
  await db.end();
  await flushRedis(e2eEnv.REDIS_URL);
  await fetch('http://localhost:8025/api/v1/messages', { method: 'DELETE' });
}
