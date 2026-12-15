// One-off: encrypts text stored before message encryption existed.
//   pnpm --filter @zevora/api exec tsx --env-file ../../.env src/scripts/encrypt-existing.ts          (dry run)
//   pnpm --filter @zevora/api exec tsx --env-file ../../.env src/scripts/encrypt-existing.ts --apply  (writes)
// See docs/END-TO-END-ENCRYTED-MESSAGES.md before running it against a real database.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { countPlaintext, encryptExistingData } from '@zevora/db';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const apply = process.argv.includes('--apply');
const say = (line: string) => process.stdout.write(`${line}\n`);
say(apply ? 'APPLYING' : 'DRY RUN (nothing is written; pass --apply to encrypt)');
// Outside the repository, readable only by you. It is encrypted with the same key.
const backupFile =
  process.env.BACKUP_FILE ?? join(homedir(), `zevora-encryption-backup-${Date.now()}.enc`);
await encryptExistingData({
  connectionString: url,
  keys: process.env.MESSAGE_ENCRYPTION_KEYS,
  apply,
  backupFile,
  log: say,
});
const left = await countPlaintext(url);
say(`plain-text rows remaining: ${JSON.stringify(left)}`);
