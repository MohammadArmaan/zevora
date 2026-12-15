import { writeFileSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from './generated/prisma/client.js';
import { FieldCipher, parseEncryptionKeys } from './field-encryption.js';

/**
 * One-off: encrypts private text that was stored before encryption existed.
 *
 * Safe by construction: it reads raw rows (no decrypting layer), skips anything already
 * encrypted (so it can run twice), checks every value decrypts back to the original before
 * writing, and does all the writing in one transaction, so any problem changes nothing.
 */

export interface BackfillOptions {
  connectionString: string;
  keys: string | undefined;
  /** Without this it only reports what it would change. */
  apply: boolean;
  /**
   * Where to save the original values (themselves encrypted) before anything is written, so a
   * change can always be reversed with the key. Required with `apply`.
   */
  backupFile?: string;
  log?: (line: string) => void;
}

export interface BackfillReport {
  table: string;
  rows: number;
  /** Rows that hold something to encrypt. */
  changed: number;
}

const META_KEYS = ['poll', 'location', 'contact', 'calendarEvent'] as const;
const PAGE = 500;

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export async function encryptExistingData(options: BackfillOptions): Promise<BackfillReport[]> {
  const log = options.log ?? (() => undefined);
  const cipher = new FieldCipher(parseEncryptionKeys(options.keys));
  if (!cipher.enabled)
    throw new Error('MESSAGE_ENCRYPTION_KEYS is not set; nothing to encrypt with');

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: options.connectionString, max: 2 }),
    log: ['warn', 'error'],
  });

  /** The encrypted form of `value`, proven to decrypt back to it; `undefined` = leave alone. */
  const sealText = (value: string | null): string | undefined => {
    if (!value || FieldCipher.looksEncrypted(value)) return undefined;
    const sealed = cipher.encrypt(value);
    if (cipher.decrypt(sealed) !== value) throw new Error('encryption did not round-trip');
    return sealed;
  };
  const sealJson = (value: unknown): Prisma.InputJsonValue | undefined => {
    if (value === null || value === undefined) return undefined;
    if (isPlain(value) && typeof value._enc === 'string') return undefined;
    const sealed = cipher.encrypt(JSON.stringify(value));
    if (cipher.decrypt(sealed) !== JSON.stringify(value))
      throw new Error('encryption did not round-trip');
    return { _enc: sealed };
  };

  /** Whether a stored value, once decrypted, equals what the row held before. */
  const matchesOriginal = (field: string, stored: unknown, original: unknown): boolean => {
    if (field === 'metadata') {
      if (!isPlain(stored) || !isPlain(original)) return false;
      const keys = new Set([...Object.keys(stored), ...Object.keys(original)]);
      for (const key of keys) {
        const was = original[key];
        const now = stored[key];
        const sealed = isPlain(now) && typeof now._enc === 'string' ? now._enc : undefined;
        if ((META_KEYS as readonly string[]).includes(key) && sealed !== undefined) {
          if (cipher.decrypt(sealed) !== JSON.stringify(was)) return false;
        } else if (JSON.stringify(now) !== JSON.stringify(was)) return false;
      }
      return true;
    }
    if (field === 'evidence') {
      const sealed = isPlain(stored) && typeof stored._enc === 'string' ? stored._enc : undefined;
      return sealed !== undefined && cipher.decrypt(sealed) === JSON.stringify(original);
    }
    return typeof stored === 'string' && cipher.decrypt(stored) === original;
  };

  const backup: Array<{ table: string; id: string; original: Record<string, unknown> }> = [];
  const reports: BackfillReport[] = [];
  if (options.apply && !options.backupFile) throw new Error('--apply needs a backup file');
  try {
    await prisma.$transaction(
      async (tx) => {
        const run = async <Row extends { id: string }>(
          table: string,
          read: (cursor: string | undefined) => Promise<Row[]>,
          plan: (row: Row) => Record<string, unknown> | null,
          write: (id: string, data: Record<string, unknown>) => Promise<unknown>,
        ) => {
          const report: BackfillReport = { table, rows: 0, changed: 0 };
          const originals = new Map<string, Record<string, unknown>>();
          let cursor: string | undefined;
          for (;;) {
            const rows = await read(cursor);
            if (rows.length === 0) break;
            for (const row of rows) {
              report.rows++;
              const data = plan(row);
              if (!data) continue;
              report.changed++;
              if (!options.apply) continue;
              const before: Record<string, unknown> = {};
              for (const key of Object.keys(data)) {
                if (key !== 'updatedAt') before[key] = (row as Record<string, unknown>)[key];
              }
              originals.set(row.id, before);
              backup.push({ table, id: row.id, original: before });
              await write(row.id, data);
            }
            cursor = rows[rows.length - 1]!.id;
          }
          if (options.apply) {
            // Read everything back inside the transaction: any difference rolls it all back.
            let again: string | undefined;
            let seen = 0;
            for (;;) {
              const rows = await read(again);
              if (rows.length === 0) break;
              for (const row of rows) {
                const before = originals.get(row.id);
                if (!before) continue;
                seen++;
                for (const [field, original] of Object.entries(before)) {
                  if (!matchesOriginal(field, (row as Record<string, unknown>)[field], original)) {
                    throw new Error(
                      `${table} ${row.id}: ${field} does not decrypt to the original`,
                    );
                  }
                }
              }
              again = rows[rows.length - 1]!.id;
            }
            if (seen !== originals.size)
              throw new Error(`${table}: rows went missing during the check`);
          }
          reports.push(report);
          log(
            `${table}: ${report.changed} of ${report.rows} rows ${options.apply ? 'encrypted' : 'would be encrypted'}`,
          );
        };
        const fields = (pairs: Array<[string, string | null]>) => {
          const data: Record<string, unknown> = {};
          for (const [name, value] of pairs) {
            const sealed = sealText(value);
            if (sealed !== undefined) data[name] = sealed;
          }
          return Object.keys(data).length ? data : null;
        };

        await run(
          'messages',
          (after) =>
            tx.message.findMany({
              ...(after ? { cursor: { id: after }, skip: 1 } : {}),
              orderBy: { id: 'asc' },
              take: PAGE,
              select: { id: true, body: true, metadata: true, updatedAt: true },
            }),
          (row) => {
            const data = fields([['body', row.body]]) ?? {};
            if (isPlain(row.metadata)) {
              const metadata: Record<string, unknown> = { ...row.metadata };
              let touched = false;
              for (const key of META_KEYS) {
                const sealed = sealJson(metadata[key]);
                if (sealed !== undefined) {
                  metadata[key] = sealed;
                  touched = true;
                }
              }
              if (touched) data.metadata = metadata;
            }
            // Keep the edit timestamp: this is a storage change, not an edit.
            return Object.keys(data).length ? { ...data, updatedAt: row.updatedAt } : null;
          },
          (id, data) => tx.message.update({ where: { id }, data: data }),
        );

        await run(
          'link_previews',
          (after) =>
            tx.linkPreview.findMany({
              ...(after ? { cursor: { id: after }, skip: 1 } : {}),
              orderBy: { id: 'asc' },
              take: PAGE,
              select: {
                id: true,
                url: true,
                title: true,
                description: true,
                siteName: true,
              },
            }),
          (r) =>
            fields([
              ['url', r.url],
              ['title', r.title],
              ['description', r.description],
              ['siteName', r.siteName],
            ]),
          (id, data) => tx.linkPreview.update({ where: { id }, data: data }),
        );

        await run(
          'stories',
          (after) =>
            tx.story.findMany({
              ...(after ? { cursor: { id: after }, skip: 1 } : {}),
              orderBy: { id: 'asc' },
              take: PAGE,
              select: { id: true, caption: true },
            }),
          (r) => fields([['caption', r.caption]]),
          (id, data) => tx.story.update({ where: { id }, data: data }),
        );

        await run(
          'user_reports',
          (after) =>
            tx.userReport.findMany({
              ...(after ? { cursor: { id: after }, skip: 1 } : {}),
              orderBy: { id: 'asc' },
              take: PAGE,
              select: { id: true, details: true, evidence: true },
            }),
          (r) => {
            const data = fields([['details', r.details]]) ?? {};
            if (Array.isArray(r.evidence) && r.evidence.length > 0) {
              const sealed = sealJson(r.evidence);
              if (sealed !== undefined) data.evidence = sealed;
            }
            return Object.keys(data).length ? data : null;
          },
          (id, data) => tx.userReport.update({ where: { id }, data: data }),
        );

        await run(
          'media_assets',
          (after) =>
            tx.mediaAsset.findMany({
              ...(after ? { cursor: { id: after }, skip: 1 } : {}),
              orderBy: { id: 'asc' },
              take: PAGE,
              select: { id: true, fileName: true },
            }),
          (r) => fields([['fileName', r.fileName]]),
          (id, data) => tx.mediaAsset.update({ where: { id }, data: data }),
        );

        await run(
          'conversations',
          (after) =>
            tx.conversation.findMany({
              ...(after ? { cursor: { id: after }, skip: 1 } : {}),
              orderBy: { id: 'asc' },
              take: PAGE,
              select: { id: true, title: true, description: true, updatedAt: true },
            }),
          (r) => {
            const data = fields([
              ['title', r.title],
              ['description', r.description],
            ]);
            return data ? { ...data, updatedAt: r.updatedAt } : null;
          },
          (id, data) => tx.conversation.update({ where: { id }, data: data }),
        );

        if (options.apply && options.backupFile) {
          // Saved (encrypted with the same key) before the transaction can commit: if this
          // fails nothing is changed, and if it succeeds every original value is recoverable.
          const sealed = cipher.encrypt(JSON.stringify({ at: new Date().toISOString(), backup }));
          writeFileSync(options.backupFile, `${sealed}\n`, { mode: 0o600, flag: 'wx' });
          log(`backup of ${backup.length} original rows saved to ${options.backupFile}`);
        }
      },
      { timeout: 120_000, maxWait: 20_000 },
    );
  } finally {
    await prisma.$disconnect();
  }
  return reports;
}

/** Counts values that are still plain text (should be zero after a backfill). */
export async function countPlaintext(connectionString: string): Promise<Record<string, number>> {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString, max: 2 }),
    log: ['warn', 'error'],
  });
  const plainText = (v: string | null) => !!v && !FieldCipher.looksEncrypted(v);
  const out: Record<string, number> = {};
  try {
    const messages = await prisma.message.findMany({ select: { body: true, metadata: true } });
    out.messageBodies = messages.filter((m) => plainText(m.body)).length;
    out.messageMetadata = messages.filter(
      (m) =>
        isPlain(m.metadata) &&
        META_KEYS.some(
          (k) =>
            m.metadata &&
            (m.metadata as Record<string, unknown>)[k] !== undefined &&
            !isEnc((m.metadata as Record<string, unknown>)[k]),
        ),
    ).length;
    out.linkPreviews = (
      await prisma.linkPreview.findMany({
        select: { url: true, title: true, description: true, siteName: true },
      })
    ).filter((r) => [r.url, r.title, r.description, r.siteName].some(plainText)).length;
    out.stories = (await prisma.story.findMany({ select: { caption: true } })).filter((r) =>
      plainText(r.caption),
    ).length;
    out.reports = (await prisma.userReport.findMany({ select: { details: true } })).filter((r) =>
      plainText(r.details),
    ).length;
    out.files = (await prisma.mediaAsset.findMany({ select: { fileName: true } })).filter((r) =>
      plainText(r.fileName),
    ).length;
    out.conversations = (
      await prisma.conversation.findMany({ select: { title: true, description: true } })
    ).filter((r) => plainText(r.title) || plainText(r.description)).length;
  } finally {
    await prisma.$disconnect();
  }
  return out;
}

const isEnc = (v: unknown) => isPlain(v) && typeof v._enc === 'string';
