import { blockedListSchema, type ReportInput } from '@zevora/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api } from '@/lib/api/client';
import { keys } from './cache';

export const safetyApi = {
  setAlias: (userId: string, name: string | null) =>
    api(`/users/${userId}/alias`, { method: 'PUT', body: { name } }),
  block: (userId: string) => api(`/users/${userId}/block`, { method: 'PUT' }),
  unblock: (userId: string) => api(`/users/${userId}/block`, { method: 'DELETE' }),
  report: (userId: string, input: ReportInput) =>
    api(`/users/${userId}/report`, { method: 'POST', body: input }),
};

export const useBlocked = () =>
  useQuery({
    queryKey: ['blocks'],
    queryFn: () => api('/blocks', { schema: blockedListSchema }).then((r) => r.items),
  });

/** A nickname or block changes names and visibility all over the app, so refetch them. */
export function useRefreshPeople() {
  const queryClient = useQueryClient();
  return useCallback(
    () =>
      Promise.all(
        [keys.conversations, ['blocks'], ['stories']].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
    [queryClient],
  );
}
