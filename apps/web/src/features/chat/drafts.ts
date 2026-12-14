import { useSyncExternalStore } from 'react';

/**
 * Unsent text per conversation, kept in this browser until it is sent or cleared (like
 * WhatsApp's "Draft:"). Keyed by account so one person's drafts never show for another.
 */
const PREFIX = 'zevora:draft:';
const listeners = new Set<() => void>();
const cache = new Map<string, string>();
let owner = '';

const keyOf = (conversationId: string) => `${PREFIX}${owner}:${conversationId}`;
const emit = () => listeners.forEach((l) => l());

/** Called once the signed-in user is known; drafts are only visible for that account. */
export function setDraftOwner(userId: string, notify = true) {
  if (owner === userId) return;
  owner = userId;
  cache.clear();
  try {
    const own = `${PREFIX}${userId}:`;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(own)) cache.set(key.slice(own.length), localStorage.getItem(key) ?? '');
    }
  } catch {
    // Storage blocked: drafts live only for this tab.
  }
  if (notify) emit();
}

export function getDraft(conversationId: string): string {
  return cache.get(conversationId) ?? '';
}

export function saveDraft(conversationId: string, text: string) {
  if (!owner) return;
  const value = text.trim() ? text : '';
  if (getDraft(conversationId) === value) return;
  try {
    if (value) localStorage.setItem(keyOf(conversationId), value);
    else localStorage.removeItem(keyOf(conversationId));
  } catch {
    // Quota or blocked storage: keep it in memory at least.
  }
  if (value) cache.set(conversationId, value);
  else cache.delete(conversationId);
  emit();
}

export function clearDraft(conversationId: string) {
  saveDraft(conversationId, '');
}

/** Signing out wipes every draft from this device. */
export function clearAllDrafts() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // Nothing to clear.
  }
  cache.clear();
  owner = '';
  emit();
}

/** Live draft for the chat list preview. */
export function useDraft(conversationId: string): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => getDraft(conversationId),
    () => '',
  );
}
