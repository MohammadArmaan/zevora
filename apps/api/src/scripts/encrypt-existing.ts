// One-off: encrypts text stored before message encryption existed.
//   pnpm --filter @zevora/api exec tsx --env-file ../../.env src/scripts/encrypt-existing.ts          (dry run)
//   pnpm --filter @zevora/api exec tsx --env-file ../../.env src/scripts/encrypt-existing.ts --apply  (writes)
// See docs/END-TO-END-ENCRYTED-MESSAGES.md before running it against a real database.
import { countPlaintext, encryptExistingData } from '@zevora/db';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const apply = process.argv.includes('--apply');
const say = (line: string) => process.stdout.write(`${line}\n`);
say(apply ? 'APPLYING' : 'DRY RUN (nothing is written; pass --apply to encrypt)');
await encryptExistingData({
  connectionString: url,
  keys: process.env.MESSAGE_ENCRYPTION_KEYS,
  apply,
  log: say,
});
const left = await countPlaintext(url);
say(`plain-text rows remaining: ${JSON.stringify(left)}`);
