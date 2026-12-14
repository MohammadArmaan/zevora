import type { PersistedClient, Persister } from '@tanstack/react-query-persist-client';

const DB = 'zevora-cache';
const STORE = 'kv';
const KEY = 'query-client';

/** One day: long enough to open the app on a bad connection, short enough not to mislead. */
export const CACHE_MAX_AGE = 24 * 60 * 60 * 1000;

/** Only what the chat screens need to stay readable offline; never search results or GIFs. */
export const PERSISTED_KEYS = new Set(['me', 'conversations', 'messages']);

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = act(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/**
 * Keeps the chat list and loaded messages in IndexedDB (which, unlike localStorage, copes with
 * long histories), so a reload or a dropped connection still shows your chats.
 */
export const queryPersister: Persister = {
  persistClient: async (client: PersistedClient) => {
    try {
      await run('readwrite', (s) => s.put(client, KEY));
    } catch {
      // Private mode or a full disk: running without the offline copy is fine.
    }
  },
  restoreClient: async () => {
    try {
      return (await run<PersistedClient | undefined>('readonly', (s) => s.get(KEY))) ?? undefined;
    } catch {
      return undefined;
    }
  },
  removeClient: async () => {
    try {
      await run('readwrite', (s) => s.delete(KEY));
    } catch {
      // Nothing stored.
    }
  },
};
