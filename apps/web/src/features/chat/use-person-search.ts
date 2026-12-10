'use client';

import type { UserSummary } from '@zevora/contracts';
import { useEffect, useState } from 'react';
import { findPerson } from './api';

/** Looks people up by exact username, debounced, ignoring answers to outdated searches. */
export function usePersonSearch() {
  const [query, setQuery] = useState('');
  const [lookup, setLookup] = useState<{
    q: string;
    person: UserSummary | null;
    failed: boolean;
  } | null>(null);
  const q = query.trim().replace(/^@/, '');
  const enabled = q.length >= 2;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      findPerson(q)
        .then((person) => {
          if (!cancelled) setLookup({ q, person, failed: false });
        })
        .catch(() => {
          if (!cancelled) setLookup({ q, person: null, failed: true });
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [q, enabled]);

  // Everything below is derived: a lookup only counts if it answers the current query.
  const settled = enabled && lookup?.q === q ? lookup : null;
  const state: 'idle' | 'searching' | 'notFound' | 'error' = !enabled
    ? 'idle'
    : !settled
      ? 'searching'
      : settled.failed
        ? 'error'
        : settled.person
          ? 'idle'
          : 'notFound';

  return { query, setQuery, result: settled?.person ?? null, state, clear: () => setQuery('') };
}
