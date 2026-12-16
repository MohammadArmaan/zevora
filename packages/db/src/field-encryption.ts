import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Encrypts message text (and other private text) before it reaches Postgres, and decrypts it
 * when it comes back, so a copy of the database alone shows only ciphertext.
 * See docs/END-TO-END-ENCRYTED-MESSAGES.md.
 *
 * Stored form: `zv1:<keyId>:<nonce>:<ciphertext>:<tag>` (base64url parts), AES-256-GCM.
 * JSON values become `{ "_enc": "<same form of the JSON text>" }`.
 */

const AAD = Buffer.from('zevora/fields/v1');
const SALT = Buffer.from('zevora-fields-salt-v1');
/** Shown instead of scrambled text when a value cannot be decrypted (wrong or missing key). */
export const UNREADABLE = "Message can't be displayed";

const FORMAT =
  /^zv1:([A-Za-z0-9_-]{1,16}):([A-Za-z0-9_-]{16}):([A-Za-z0-9_-]*):([A-Za-z0-9_-]{22})$/;

/** Fields that hold private text, per model. Everything else stays plain. */
const TEXT_FIELDS: Record<string, readonly string[]> = {
  Message: ['body'],
  LinkPreview: ['url', 'title', 'description', 'siteName'],
  Story: ['caption'],
  UserReport: ['details'],
  MediaAsset: ['fileName'],
  Conversation: ['title', 'description'],
  Workspace: ['title', 'state'],
};
/** Message.metadata keys that carry content; the rest (ai, requestedBy, callKind…) is not. */
const MESSAGE_METADATA_KEYS = ['poll', 'location', 'contact', 'calendarEvent'] as const;
const WRITES = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
]);

export interface KeyEntry {
  id: string;
  key: Buffer;
}

/** `k2:<base64 32 bytes>,k1:<base64 32 bytes>`: the first key encrypts, all of them decrypt. */
export function parseEncryptionKeys(raw: string | undefined): KeyEntry[] {
  if (!raw?.trim()) return [];
  return raw.split(',').map((part) => {
    const [id, encoded, ...rest] = part.trim().split(':');
    const key = encoded ? Buffer.from(encoded, 'base64') : Buffer.alloc(0);
    if (!id || !/^[A-Za-z0-9_-]{1,16}$/.test(id) || rest.length || key.length !== 32) {
      throw new Error(
        'MESSAGE_ENCRYPTION_KEYS must be "id:<base64 of 32 bytes>" entries, comma separated',
      );
    }
    // Never use the raw secret: derive the working key from it.
    return { id, key: Buffer.from(hkdfSync('sha256', key, SALT, 'zevora-fields', 32)) };
  });
}

const b64 = (buffer: Buffer) => buffer.toString('base64url');
const plain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

export class FieldCipher {
  private readonly byId: Map<string, Buffer>;

  constructor(private readonly keys: KeyEntry[]) {
    this.byId = new Map(keys.map((k) => [k.id, k.key]));
  }

  get enabled(): boolean {
    return this.keys.length > 0;
  }

  encrypt(text: string): string {
    const current = this.keys[0];
    if (!current) return text;
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', current.key, nonce);
    cipher.setAAD(AAD);
    const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return `zv1:${current.id}:${b64(nonce)}:${b64(data)}:${b64(cipher.getAuthTag())}`;
  }

  /** The text, or `undefined` when `value` is not ours or cannot be opened with the keys we have. */
  decrypt(value: string): string | undefined {
    const match = FORMAT.exec(value);
    const key = match && this.byId.get(match[1]!);
    if (!match || !key) return undefined;
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(match[2]!, 'base64url'));
      decipher.setAAD(AAD);
      decipher.setAuthTag(Buffer.from(match[4]!, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(match[3]!, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      return undefined;
    }
  }

  static looksEncrypted(value: string): boolean {
    return FORMAT.test(value);
  }

  // ── Writing ─────────────────────────────────────────────────────────────

  private seal(value: unknown): unknown {
    return { _enc: this.encrypt(JSON.stringify(value)) };
  }

  private sealText(value: unknown): unknown {
    if (typeof value === 'string') return value === '' ? value : this.encrypt(value);
    // `{ set: "text" }` is how Prisma writes an update.
    if (plain(value) && typeof value.set === 'string')
      return { ...value, set: this.sealText(value.set) };
    return value;
  }

  private sealData(model: string, data: unknown): unknown {
    if (Array.isArray(data)) return data.map((row) => this.sealData(model, row));
    if (!plain(data)) return data;
    const out: Record<string, unknown> = { ...data };
    for (const field of TEXT_FIELDS[model] ?? []) {
      if (field in out) out[field] = this.sealText(out[field]);
    }
    if (model === 'Message' && plain(out.metadata)) {
      const metadata = { ...out.metadata };
      for (const key of MESSAGE_METADATA_KEYS) {
        if (metadata[key] !== undefined && metadata[key] !== null)
          metadata[key] = this.seal(metadata[key]);
      }
      out.metadata = metadata;
    }
    if (model === 'UserReport' && Array.isArray(out.evidence) && out.evidence.length > 0) {
      out.evidence = this.seal(out.evidence);
    }
    return out;
  }

  /** Encrypts the private fields of a create/update call's arguments. */
  sealArgs(
    model: string,
    operation: string,
    args: Record<string, unknown>,
  ): Record<string, unknown> {
    if (!this.enabled || !(model in TEXT_FIELDS) || !WRITES.has(operation)) return args;
    const next = { ...args };
    if ('data' in next) next.data = this.sealData(model, next.data);
    if (operation === 'upsert') {
      next.create = this.sealData(model, next.create);
      next.update = this.sealData(model, next.update);
    }
    return next;
  }

  // ── Reading ─────────────────────────────────────────────────────────────

  /** Opens every encrypted value in a query result, however deeply nested (included relations). */
  open<T>(result: T): T {
    return this.openValue(result) as T;
  }

  private openValue(value: unknown): unknown {
    if (typeof value === 'string') {
      if (!FieldCipher.looksEncrypted(value)) return value;
      return this.decrypt(value) ?? UNREADABLE;
    }
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) value[i] = this.openValue(value[i]);
      return value;
    }
    if (!plain(value)) return value;
    if (typeof value._enc === 'string' && Object.keys(value).length === 1) {
      const json = FieldCipher.looksEncrypted(value._enc) ? this.decrypt(value._enc) : undefined;
      if (json === undefined) return null;
      try {
        return JSON.parse(json) as unknown;
      } catch {
        return null;
      }
    }
    for (const key of Object.keys(value)) value[key] = this.openValue(value[key]);
    return value;
  }
}
