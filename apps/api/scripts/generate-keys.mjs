#!/usr/bin/env node
/**
 * Prints fresh secrets in .env format (one line each, PEM newlines escaped as \n):
 *   - an Ed25519 key pair for signing access tokens (JWT_PRIVATE_KEY / JWT_PUBLIC_KEY)
 *   - a key id that changes with every pair (JWT_KID)
 *   - PROXY_SHARED_SECRET for the Next.js → API proxy
 *
 *   pnpm --filter @zevora/api keys:generate
 *
 * Output goes to stdout only; nothing is written to disk. Paste the lines into .env
 * or the Render / Vercel dashboards. Rotating the key pair signs everyone out within
 * one access-token lifetime (refresh tokens are unaffected).
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const oneLine = (pem) => JSON.stringify(pem.trim()).slice(1, -1);
const kid = `zv-${new Date().toISOString().slice(0, 10)}-${randomBytes(3).toString('hex')}`;

process.stdout.write(
  [
    `JWT_PRIVATE_KEY="${oneLine(privateKey)}"`,
    `JWT_PUBLIC_KEY="${oneLine(publicKey)}"`,
    `JWT_KID=${kid}`,
    `PROXY_SHARED_SECRET=${randomBytes(32).toString('base64url')}`,
    '',
  ].join('\n'),
);
