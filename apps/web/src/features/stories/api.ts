'use client';

import { storyFeedSchema, storyViewersSchema, type StoryReplyInput } from '@zevora/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { useAuthStore } from '@/stores/auth-store';

export const storiesKey = ['stories'] as const;

export const storiesApi = {
  feed: () => api('/stories', { schema: storyFeedSchema }),
  create: (form: FormData) => api('/stories', { method: 'POST', body: form }),
  remove: (id: string) => api(`/stories/${id}`, { method: 'DELETE' }),
  reply: (id: string, input: StoryReplyInput) =>
    api(`/stories/${id}/reply`, { method: 'POST', body: input }),
  view: (id: string) => api(`/stories/${id}/view`, { method: 'POST' }),
  viewers: (id: string) => api(`/stories/${id}/viewers`, { schema: storyViewersSchema }),
};

export function useStories() {
  const status = useAuthStore((s) => s.status);
  return useQuery({
    queryKey: storiesKey,
    queryFn: storiesApi.feed,
    enabled: status === 'authenticated',
    refetchInterval: 60_000,
    staleTime: 20_000,
  });
}

export const trackUrl = (id: string) => `/music/${id}.m4a`;
