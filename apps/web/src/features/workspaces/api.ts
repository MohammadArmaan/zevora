'use client';

import {
  codeRunResultSchema,
  workspaceListSchema,
  workspaceSchema,
  type CodeRunInput,
  type WorkspaceCreateInput,
  type WorkspaceUpdateInput,
} from '@zevora/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { useAuthStore } from '@/stores/auth-store';

export const workspacesKey = ['workspaces'] as const;

export const workspacesApi = {
  list: () => api('/workspaces', { schema: workspaceListSchema }),
  get: (id: string) => api(`/workspaces/${id}`, { schema: workspaceSchema }),
  create: (input: WorkspaceCreateInput) =>
    api('/workspaces', { method: 'POST', body: input, schema: workspaceSchema }),
  update: (id: string, input: WorkspaceUpdateInput) =>
    api(`/workspaces/${id}`, { method: 'PATCH', body: input, schema: workspaceSchema }),
  remove: (id: string) => api(`/workspaces/${id}`, { method: 'DELETE' }),
  run: (id: string, input: CodeRunInput) =>
    api(`/workspaces/${id}/run`, { method: 'POST', body: input, schema: codeRunResultSchema }),
};

export function useWorkspaces() {
  const signedIn = useAuthStore((s) => s.status === 'authenticated');
  return useQuery({
    queryKey: workspacesKey,
    queryFn: workspacesApi.list,
    enabled: signedIn,
    staleTime: 60_000,
  });
}
