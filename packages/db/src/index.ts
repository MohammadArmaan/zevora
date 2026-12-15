import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';
import { FieldCipher, parseEncryptionKeys } from './field-encryption.js';

export * from './generated/prisma/client.js';
export { encryptExistingData, countPlaintext } from './backfill.js';
export { FieldCipher, parseEncryptionKeys, UNREADABLE } from './field-encryption.js';

export interface CreatePrismaClientOptions {
  /** Pooled connection string (Neon `-pooler` host in production). */
  connectionString: string;
  /** Max connections held by this process. Keep small: Neon pooler multiplexes. */
  maxConnections?: number;
  log?: boolean;
  /**
   * `id:<base64 32 bytes>` entries, comma separated; the first one encrypts new writes.
   * Without keys nothing is encrypted, and any encrypted value reads as unavailable.
   */
  encryptionKeys?: string | undefined;
}

export function createPrismaClient(options: CreatePrismaClientOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: options.connectionString,
    max: options.maxConnections ?? 10,
  });
  const client = new PrismaClient({
    adapter,
    log: options.log ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });
  const cipher = new FieldCipher(parseEncryptionKeys(options.encryptionKeys));
  // Every model operation passes through here, so no read or write path can skip encryption.
  // The extended client has the same API; it is only typed differently.
  return client.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const result = await query(cipher.sealArgs(model, operation, args));
          return cipher.open(result);
        },
      },
    },
  }) as unknown as PrismaClient;
}
