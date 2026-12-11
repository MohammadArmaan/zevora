import { aiSuggestDtoSchema, aiSummaryDtoSchema, conversationDtoSchema } from '@zevora/contracts';
import { api } from '@/lib/api/client';

export const aiApi = {
  openChat: () => api('/ai/chat', { method: 'POST', schema: conversationDtoSchema }),
  summary: (conversationId: string, afterSeq?: number) =>
    api(`/conversations/${conversationId}/ai/summary`, {
      method: 'POST',
      body: afterSeq === undefined ? {} : { afterSeq },
      schema: aiSummaryDtoSchema,
    }),
  suggest: (conversationId: string, draft: string) =>
    api(`/conversations/${conversationId}/ai/suggest`, {
      method: 'POST',
      body: { draft },
      schema: aiSuggestDtoSchema,
    }),
  setEnabled: (conversationId: string, enabled: boolean) =>
    api(`/conversations/${conversationId}/ai`, { method: 'PUT', body: { enabled } }),
};
