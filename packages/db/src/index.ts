import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export * from './generated/prisma/client.js';

export interface CreatePrismaClientOptions {
  /** Pooled connection string (Neon `-pooler` host in production). */
  connectionString: string;
  /** Max connections held by this process. Keep small: Neon pooler multiplexes. */
  maxConnections?: number;
  log?: boolean;
}

export function createPrismaClient(options: CreatePrismaClientOptions): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: options.connectionString,
    max: options.maxConnections ?? 10,
  });
  return new PrismaClient({
    adapter,
    log: options.log ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });
}
