import { WORKSPACE_STATE_MAX_BYTES } from '@zevora/contracts';
import type { PrismaClient } from '@zevora/db';
import * as Y from 'yjs';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';

const SAVE_AFTER_MS = 1_500;
const IDLE_MS = 5 * 60_000;
/** A full board still takes changes this small, so things can be removed from it. */
const SMALL_UPDATE = 4_000;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

interface Entry {
  doc: Y.Doc;
  /** Roughly how big the document is; recounted when it nears the limit. */
  size: number;
  dirty: boolean;
  usedAt: number;
  timer?: NodeJS.Timeout;
  saving: Promise<void>;
}

/** Adds what is stored to the document. Merging is safe in any order, any number of times. */
function merge(doc: Y.Doc, stored: string): void {
  if (!stored) return;
  // Ciphertext we cannot open must never be saved over.
  if (!BASE64.test(stored)) throw new Error('stored document cannot be read');
  Y.applyUpdate(doc, Buffer.from(stored, 'base64'));
}

/**
 * The shared documents open on this server. Changes are passed on at once and written to the
 * database a moment later, merged under a row lock so two servers cannot undo each other.
 */
export class WorkspaceDocs {
  private readonly open = new Map<string, Entry>();
  private readonly sweeper: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly logger: Logger,
  ) {
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref();
  }

  /** The whole document, as one update. */
  async load(id: string): Promise<Uint8Array> {
    const row = await this.prisma.workspace.findUnique({ where: { id }, select: { state: true } });
    if (!row) throw new AppError('NOT_FOUND', 'Not found');
    const entry = this.entry(id);
    merge(entry.doc, row.state);
    const state = Y.encodeStateAsUpdate(entry.doc);
    entry.size = state.byteLength;
    return state;
  }

  apply(id: string, update: Uint8Array): void {
    const entry = this.entry(id);
    try {
      Y.decodeUpdate(update);
    } catch {
      throw new AppError('VALIDATION_FAILED', 'Invalid change');
    }
    if (entry.size + update.byteLength > WORKSPACE_STATE_MAX_BYTES) {
      entry.size = Y.encodeStateAsUpdate(entry.doc).byteLength;
      if (
        entry.size + update.byteLength > WORKSPACE_STATE_MAX_BYTES &&
        update.byteLength > SMALL_UPDATE
      ) {
        throw new AppError('CONFLICT', 'This one is full. Remove something or start a new one.');
      }
    }
    Y.applyUpdate(entry.doc, update);
    entry.size += update.byteLength;
    entry.dirty = true;
    this.schedule(id, entry);
  }

  forget(id: string): void {
    const entry = this.open.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.open.delete(id);
  }

  async flushAll(): Promise<void> {
    await Promise.all([...this.open].map(([id, entry]) => this.save(id, entry)));
  }

  async close(): Promise<void> {
    clearInterval(this.sweeper);
    await this.flushAll();
    this.open.clear();
  }

  private entry(id: string): Entry {
    let entry = this.open.get(id);
    if (!entry) {
      entry = { doc: new Y.Doc(), size: 0, dirty: false, usedAt: 0, saving: Promise.resolve() };
      this.open.set(id, entry);
    }
    entry.usedAt = Date.now();
    return entry;
  }

  private schedule(id: string, entry: Entry): void {
    if (entry.timer) return;
    entry.timer = setTimeout(() => void this.save(id, entry), SAVE_AFTER_MS);
    entry.timer.unref();
  }

  private save(id: string, entry: Entry): Promise<void> {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.saving = entry.saving.then(async () => {
      if (!entry.dirty) return;
      entry.dirty = false;
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "workspaces" WHERE "id" = ${id}::uuid FOR UPDATE`;
          const row = await tx.workspace.findUnique({ where: { id }, select: { state: true } });
          if (!row) return;
          merge(entry.doc, row.state);
          const state = Y.encodeStateAsUpdate(entry.doc);
          entry.size = state.byteLength;
          await tx.workspace.update({
            where: { id },
            data: { state: Buffer.from(state).toString('base64') },
            select: { id: true },
          });
        });
      } catch (error) {
        entry.dirty = true;
        this.schedule(id, entry);
        this.logger.error({ err: error, workspaceId: id }, 'could not save a shared document');
      }
    });
    return entry.saving;
  }

  private sweep(): void {
    const before = Date.now() - IDLE_MS;
    for (const [id, entry] of this.open) {
      if (!entry.dirty && entry.usedAt < before) this.open.delete(id);
    }
  }
}
