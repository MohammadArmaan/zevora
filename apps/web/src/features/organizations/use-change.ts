'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { keys } from '@/features/chat/cache';
import { errorMessage } from '@/lib/api/errors';
import { workspacesKey } from '@/features/workspaces/api';
import { organizationsKey } from './api';

/** Runs a change, then reloads what it may have affected (plan page and chat list included). */
export function useChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: () => Promise<unknown>) => change(),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: organizationsKey }),
        queryClient.invalidateQueries({ queryKey: ['billing'] }),
        queryClient.invalidateQueries({ queryKey: workspacesKey }),
        queryClient.invalidateQueries({ queryKey: keys.conversations }),
      ]),
    onError: (error) => toast.error(errorMessage(error)),
  });
}
