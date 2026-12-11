import {
  botSearchSchema,
  conversationDtoSchema,
  botDtoSchema,
  botListSchema,
  botTestDtoSchema,
  type BotInput,
} from '@zevora/contracts';
import { api } from '@/lib/api/client';

export const botKeys = ['bots'] as const;

export const botsApi = {
  search: (q: string) =>
    api(`/bots/search?q=${encodeURIComponent(q)}`, { schema: botSearchSchema }),
  openChat: (id: string) =>
    api(`/bots/${id}/chat`, { method: 'POST', schema: conversationDtoSchema }),
  setPublished: (id: string, published: boolean) =>
    api(`/bots/${id}/published`, { method: 'PUT', body: { published }, schema: botDtoSchema }),
  list: () => api('/bots', { schema: botListSchema }),
  draft: (description: string) =>
    api('/bots/draft', {
      method: 'POST',
      body: { description },
      schema: botDtoSchema.omit({ id: true, published: true }),
    }),
  create: (input: BotInput) => api('/bots', { method: 'POST', body: input, schema: botDtoSchema }),
  update: (id: string, input: BotInput) =>
    api(`/bots/${id}`, { method: 'PUT', body: input, schema: botDtoSchema }),
  remove: (id: string) => api(`/bots/${id}`, { method: 'DELETE' }),
  test: (id: string, message: string) =>
    api(`/bots/${id}/test`, { method: 'POST', body: { message }, schema: botTestDtoSchema }),
  addToChat: (conversationId: string, botId: string) =>
    api(`/conversations/${conversationId}/bots/${botId}`, { method: 'PUT' }),
  removeFromChat: (conversationId: string, botId: string) =>
    api(`/conversations/${conversationId}/bots/${botId}`, { method: 'DELETE' }),
};
