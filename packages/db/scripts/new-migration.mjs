// Creates a migration from schema changes without an interactive TTY:
//   pnpm db:new <name>
// Diffs the LOCAL development database (docker compose) against schema.prisma.
// Never point this at Neon; production only ever receives `prisma migrate deploy`.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const name = process.argv[2];
if (!name || !/^[a-z0-9_]+$/.test(name)) {
  console.error('usage: pnpm db:new <snake_case_name>');
  process.exit(1);
}
const localUrl =
  process.env.LOCAL_DATABASE_URL ?? 'postgresql://zevora:zevora@localhost:5433/zevora';
const env = { ...process.env, DIRECT_DATABASE_URL: localUrl, DATABASE_URL: localUrl };
const prisma = (args) => execFileSync('pnpm', ['-s', 'prisma', ...args], { env, encoding: 'utf8' });

prisma(['migrate', 'deploy']); // bring local DB up to date first
const sql = prisma([
  'migrate',
  'diff',
  '--from-config-datasource',
  '--to-schema',
  'prisma/schema.prisma',
  '--script',
]);
if (!sql.trim() || /^-- This is an empty migration/m.test(sql)) {
  console.log('No schema changes.');
  process.exit(0);
}
const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const dir = `prisma/migrations/${stamp}_${name}`;
mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}/migration.sql`, sql);
prisma(['migrate', 'deploy']);
console.log(`Created and applied locally: ${dir}/migration.sql — review it before committing.`);
